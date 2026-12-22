import { describe, it, expect } from "vitest";
import { normalizeQualityGate, describeGateCheck } from "./meshQualityGate";

const raw = (over: object = {}) => ({
  passed: false,
  numCells: 100n,
  numInverted: 0,
  numDegenerate: 0,
  summary: "s",
  checks: [
    { name: "scaled_jacobian >= 0.99", metric: "quality:scaled_jacobian", min: 0.99, max: null, maxFraction: 0, evaluated: 80, violations: 80, fraction: 1, worst: 0.2, worstCell: 18n, passed: false, ...over },
  ],
});

describe("normalizeQualityGate", () => {
  it("passes the caller's facts through and converts bigint counts", () => {
    const r = normalizeQualityGate(raw());
    expect(r.numCells).toBe(100);
    expect(r.passed).toBe(false);
    expect(r.checks[0]).toMatchObject({ min: 0.99, max: null, evaluated: 80, violations: 80, worst: 0.2, worstCell: 18, vacuous: false });
    expect(r.vacuousChecks).toBe(0);
  });

  it("flags a clause that evaluated no cell as vacuous and drops its meaningless worst value", () => {
    const r = normalizeQualityGate(raw({ evaluated: 0, violations: 0, fraction: 0, worst: 0, worstCell: -1, passed: true }));
    expect(r.checks[0]).toMatchObject({ vacuous: true, worst: null, worstCell: null });
    expect(r.vacuousChecks).toBe(1);
  });

  it("maps non-finite bounds to null and tolerates a malformed result", () => {
    expect(normalizeQualityGate(raw({ min: Infinity, max: NaN })).checks[0]).toMatchObject({ min: null, max: null });
    expect(normalizeQualityGate(undefined)).toMatchObject({ passed: false, checks: [], numCells: 0 });
  });
});

describe("describeGateCheck", () => {
  it("states violations, fraction and worst cell; names a vacuous clause", () => {
    const [c] = normalizeQualityGate(raw()).checks;
    expect(describeGateCheck(c)).toBe("scaled_jacobian >= 0.99: 80 of 80 cells violate (100.0%), worst 0.2 at cell 18");
    const [v] = normalizeQualityGate(raw({ evaluated: 0 })).checks;
    expect(describeGateCheck(v)).toMatch(/vacuous/);
  });
});

import { computePartQualityGates } from "./meshQualityGate";

describe("computePartQualityGates", () => {
  it("breaks down metrics, histogram, and inverted count per physical Part", () => {
    const [chk] = normalizeQualityGate(
      raw({ name: "scaled_jacobian >= 0.2", min: 0.2, max: null, maxFraction: 0 })
    ).checks;
    const parts = computePartQualityGates({
      fieldData: { GoodPart: [1, 3], BadPart: [2, 3] },
      physicalBlocks: [[1, 1, 2]],
      cellData: {
        "quality:scaled_jacobian": [[0.85, 0.72, -0.1]],
        "quality:inverted": [[0, 0, 1]],
        "quality:degenerate": [[0, 0, 0]],
      },
      checks: [chk],
      maxInverted: 0,
      maxDegenerate: 0,
    });
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({
      name: "GoodPart",
      numCells: 2,
      numInverted: 0,
      passed: true,
      worstScaledJacobian: 0.72,
      worstCell: 1,
    });
    expect(parts[0].histogram[7]).toBe(1);
    expect(parts[0].histogram[8]).toBe(1);
    expect(parts[1]).toMatchObject({
      name: "BadPart",
      numCells: 1,
      numInverted: 1,
      passed: false,
      worstScaledJacobian: -0.1,
      worstCell: 2,
    });
  });
});

import { applyQuadraticScaledJacobian } from "./meshQualityGate";

describe("applyQuadraticScaledJacobian", () => {
  it("fails a bent tetra10 whose corners look valid but whose mid-side node inverts a corner tangent", () => {
    const gate = normalizeQualityGate({
      passed: true,
      numCells: 1,
      numInverted: 0,
      numDegenerate: 0,
      summary: "ok",
      checks: [
        { name: "scaled_jacobian >= 0.2", metric: "quality:scaled_jacobian", min: 0.2, max: null, maxFraction: 0, evaluated: 1, violations: 0, fraction: 0, worst: Math.SQRT1_2, worstCell: 0, passed: true },
        { name: "inverted <= 0", metric: "inverted", min: null, max: 0, maxFraction: 0, evaluated: 1, violations: 0, fraction: 0, worst: 0, worstCell: -1, passed: true },
        { name: "degenerate <= 0", metric: "degenerate", min: null, max: 0, maxFraction: 0, evaluated: 1, violations: 0, fraction: 0, worst: 0, worstCell: -1, passed: true },
      ],
    });
    const points = [
      0, 0, 0,
      1, 0, 0,
      0, 1, 0,
      0, 0, 1,
      0.5, 0, 0,
      0.5, 0.5, 0,
      0, 0.5, 0,
      0, 0, 0.5,
      0.5, 0, 0.5,
      -0.2, -0.2, 0.5, // mid-side node (2,3) pushed past corner 3/0 tangent plane
    ];
    const adj = applyQuadraticScaledJacobian(gate, {
      dim: 3,
      points,
      cells: [{ type: "tetra10", data: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }],
    });
    expect(adj.newlyInverted).toBe(1);
    expect(gate.numInverted).toBe(1);
    expect(gate.passed).toBe(false);
    expect(gate.checks[0].violations).toBe(1);
    expect(gate.checks[0].passed).toBe(false);
    expect(gate.checks[0].worst).not.toBeNull();
    expect(gate.checks[0].worst!).toBeLessThan(0);
    expect(gate.checks[0].worstCell).toBe(0);
    expect(gate.checks[1].passed).toBe(false);
    expect(gate.checks[1].violations).toBe(1);
  });

  it("keeps a straight-sided tetra10 passing with identical scaled Jacobian", () => {
    const gate = normalizeQualityGate({
      passed: true,
      numCells: 1,
      numInverted: 0,
      numDegenerate: 0,
      summary: "ok",
      checks: [
        { name: "scaled_jacobian >= 0.2", metric: "quality:scaled_jacobian", min: 0.2, max: null, maxFraction: 0, evaluated: 1, violations: 0, fraction: 0, worst: Math.SQRT1_2, worstCell: 0, passed: true },
        { name: "inverted <= 0", metric: "inverted", min: null, max: 0, maxFraction: 0, evaluated: 1, violations: 0, fraction: 0, worst: 0, worstCell: -1, passed: true },
      ],
    });
    const points = [
      0, 0, 0,
      1, 0, 0,
      0, 1, 0,
      0, 0, 1,
      0.5, 0, 0,
      0.5, 0.5, 0,
      0, 0.5, 0,
      0, 0, 0.5,
      0.5, 0, 0.5,
      0, 0.5, 0.5,
    ];
    const adj = applyQuadraticScaledJacobian(gate, {
      dim: 3,
      points,
      cells: [{ type: "tetra10", data: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }],
    });
    expect(adj.newlyInverted).toBe(0);
    expect(gate.passed).toBe(true);
    expect(gate.checks[0].worst).toBeCloseTo(Math.SQRT1_2, 10);
  });
});
