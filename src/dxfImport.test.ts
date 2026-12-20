import { describe, it, expect } from "vitest";
import { parseDxf, parseDxfRawEntities } from "./dxfImport";

function dxf(...lines: string[]): string {
  return lines.join("\n");
}

function entitiesSection(...entityLines: string[]): string {
  return dxf(
    "0", "SECTION",
    "2", "ENTITIES",
    ...entityLines,
    "0", "ENDSEC",
    "0", "EOF"
  );
}

describe("dxfImport", () => {
  it("parses a LINE into addLine", () => {
    const text = entitiesSection("0","LINE","8","0","10","0","20","0","30","0","11","10","21","0","31","0");
    const { ops } = parseDxf(text);
    expect(ops).toEqual([{ op: "addLine", start: [0,0,0], end: [10,0,0] }]);
  });

  it("skips degenerate LINE (zero length)", () => {
    const text = entitiesSection("0","LINE","10","5","20","5","30","0","11","5","21","5","31","0");
    expect(parseDxf(text).ops).toEqual([]);
  });

  it("parses CIRCLE into addCircleProfile", () => {
    const text = entitiesSection("0","CIRCLE","10","2","20","3","30","0","40","5");
    const { ops } = parseDxf(text);
    expect(ops).toEqual([{ op:"addCircleProfile", center:[2,3,0], normal:[0,0,1], radius:5 }]);
  });

  it("parses ARC into addArc", () => {
    const text = entitiesSection("0","ARC","10","0","20","0","30","0","40","5","50","0","51","90");
    const { ops } = parseDxf(text);
    expect(ops).toEqual([{ op:"addArc", center:[0,0,0], normal:[0,0,1], radius:5, startAngleDeg:0, endAngleDeg:90 }]);
  });

  it("skips ARC with equal start/end angle", () => {
    const text = entitiesSection("0","ARC","10","0","20","0","40","5","50","30","51","30");
    expect(parseDxf(text).ops).toEqual([]);
  });

  it("parses a full ELLIPSE into addEllipseArc and honours rotation/trim params", () => {
    const full = entitiesSection("0","ELLIPSE","10","1","20","2","30","0","11","4","21","0","31","0","40","0.5");
    const parsed = parseDxf(full);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.ops[0]).toEqual({
      op: "addEllipseArc",
      center: [1, 2, 0],
      normal: [0, 0, 1],
      up: [1, 0, 0],
      radiusX: 4,
      radiusY: 2,
      startAngleDeg: 0,
      endAngleDeg: 360,
    });
    const rotated = entitiesSection("0","ELLIPSE","10","0","20","0","11","0","21","6","40","0.5","41","0","42",String(Math.PI / 2));
    const arc = parseDxf(rotated).ops[0] as { op: string; up: number[]; radiusX: number; radiusY: number; startAngleDeg: number; endAngleDeg: number };
    expect(arc.op).toBe("addEllipseArc");
    expect(arc.up[0]).toBeCloseTo(0, 12);
    expect(arc.up[1]).toBeCloseTo(1, 12);
    expect(arc.radiusX).toBe(6);
    expect(arc.radiusY).toBe(3);
    expect(arc.startAngleDeg).toBeCloseTo(0, 9);
    expect(arc.endAngleDeg).toBeCloseTo(90, 9);
  });

  it("skips ELLIPSE outside the XY plane and under a non-uniform INSERT scale", () => {
    const offPlane = entitiesSection("0","ELLIPSE","10","0","20","0","11","4","21","0","40","0.5","210","1","220","0","230","0");
    const r1 = parseDxf(offPlane);
    expect(r1.ops).toEqual([]);
    expect(r1.warnings.some((w) => /Skipped ELLIPSE.*only a \+Z extrusion normal/.test(w))).toBe(true);
    const skewed = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","E","10","0","20","0","0","ELLIPSE","10","0","20","0","11","4","21","0","40","0.5","0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","E","10","0","20","0","41","2","42","1",
      "0","ENDSEC","0","EOF"
    );
    const r2 = parseDxf(skewed);
    expect(r2.ops).toEqual([]);
    expect(r2.warnings.some((w) => /Skipped ELLIPSE.*non-uniformly scaled INSERT/.test(w))).toBe(true);
  });

  it("scales geometry from HEADER $INSUNITS to millimetres", () => {
    const inches = dxf(
      "0","SECTION","2","HEADER",
      "9","$INSUNITS","70","1",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","LINE","10","0","20","0","11","10","21","0",
      "0","CIRCLE","10","2","20","3","40","2",
      "0","ELLIPSE","10","0","20","0","11","4","21","0","40","0.5",
      "0","ENDSEC","0","EOF"
    );
    const parsed = parseDxf(inches);
    expect(parsed.ops[0]).toEqual({ op: "addLine", start: [0, 0, 0], end: [254, 0, 0] });
    const circle = parsed.ops[1] as { center: number[]; radius: number };
    expect(circle.center[0]).toBeCloseTo(50.8, 12);
    expect(circle.center[1]).toBeCloseTo(76.2, 12);
    expect(circle.center[2]).toBe(0);
    expect(circle.radius).toBeCloseTo(50.8, 12);
    const ellipse = parsed.ops[2] as { radiusX: number; radiusY: number };
    expect(ellipse.radiusX).toBeCloseTo(101.6, 12);
    expect(ellipse.radiusY).toBeCloseTo(50.8, 12);
    expect(parsed.warnings.some((w) => /\$INSUNITS=1 \(inches\) converted/.test(w))).toBe(true);

    const unitless = dxf(
      "0","SECTION","2","HEADER","9","$INSUNITS","70","0","0","ENDSEC",
      "0","SECTION","2","ENTITIES","0","LINE","10","0","20","0","11","10","21","0","0","ENDSEC","0","EOF"
    );
    expect(parseDxf(unitless).ops).toEqual([{ op: "addLine", start: [0, 0, 0], end: [10, 0, 0] }]);
    expect(parseDxf(unitless).warnings).toEqual([]);

    const unknown = dxf(
      "0","SECTION","2","HEADER","9","$INSUNITS","70","999","0","ENDSEC",
      "0","SECTION","2","ENTITIES","0","LINE","10","0","20","0","11","10","21","0","0","ENDSEC","0","EOF"
    );
    expect(parseDxf(unknown).ops).toEqual([{ op: "addLine", start: [0, 0, 0], end: [10, 0, 0] }]);
    expect(parseDxf(unknown).warnings.some((w) => /Unrecognized \$INSUNITS code 999/.test(w))).toBe(true);
  });

  it("parses LWPOLYLINE straight closed into one addPolyline", () => {
    const text = entitiesSection("0","LWPOLYLINE","70","1","10","0","20","0","10","10","20","0","10","10","20","10","10","0","20","10");
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
    expect(ops[0]).toMatchObject({ op:"addPolyline", closed:true });
    const poly = ops[0] as { op:"addPolyline"; points:[number,number,number][]; closed:boolean };
    expect(poly.points).toEqual([[0,0,0],[10,0,0],[10,10,0],[0,10,0]]);
  });

  it("parses LWPOLYLINE straight open into one addPolyline", () => {
    const text = entitiesSection("0","LWPOLYLINE","70","0","10","0","20","0","10","10","20","0","10","10","20","10");
    const { ops } = parseDxf(text);
    expect(ops).toEqual([{ op:"addPolyline", points:[[0,0,0],[10,0,0],[10,10,0]], closed:false }]);
  });

  it("parses LWPOLYLINE with bulge into addLine + addArc per segment", () => {
    // 4-vertex open polyline: segment 0-1 bulge 1 (semicircle), 1-2 straight, 2-3 bulge 0.5
    const text = entitiesSection(
      "0","LWPOLYLINE","70","0",
      "10","0","20","0","42","1",
      "10","10","20","0","42","0",
      "10","10","20","10","42","0.5",
      "10","20","20","10"
    );
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(3);
    expect(ops[0].op).toBe("addArc");
    expect(ops[1].op).toBe("addLine");
    expect(ops[2].op).toBe("addArc");
    const arc0 = ops[0] as { op:"addArc"; radius:number };
    expect(arc0.radius).toBeCloseTo(5, 5);
  });

  it("handles LWPOLYLINE bulge=1 semicircle radius = chord/2", () => {
    const text = entitiesSection("0","LWPOLYLINE","70","0","10","0","20","0","42","1","10","10","20","0");
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
    const arc = ops[0] as { op:"addArc"; radius:number; center:[number,number,number] };
    expect(arc.radius).toBeCloseTo(5, 5);
    expect(arc.center[0]).toBeCloseTo(5, 5);
  });

  it("skips degenerate LWPOLYLINE with <2 distinct vertices", () => {
    const text = entitiesSection("0","LWPOLYLINE","70","0","10","0","20","0","10","0","20","0");
    expect(parseDxf(text).ops).toEqual([]);
  });

  it("parses POLYLINE with VERTEX/SEQEND", () => {
    const text = entitiesSection(
      "0","POLYLINE","70","0",
      "0","VERTEX","10","0","20","0","30","0",
      "0","VERTEX","10","10","20","0","30","0",
      "0","VERTEX","10","5","20","8","30","0",
      "0","SEQEND"
    );
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
    expect(ops[0]).toMatchObject({ op:"addPolyline", closed:false });
  });

  it("parses POLYLINE with VERTEX bulge into arcs", () => {
    const text = entitiesSection(
      "0","POLYLINE","70","0",
      "0","VERTEX","10","0","20","0","42","1",
      "0","VERTEX","10","10","20","0","42","0",
      "0","SEQEND"
    );
    const { ops } = parseDxf(text);
    expect(ops[0].op).toBe("addArc");
  });

  it("parses SPLINE control points into addSpline", () => {
    const text = entitiesSection(
      "0","SPLINE","70","8","71","3","10","0","20","0","30","0","10","5","20","5","30","0","10","10","20","0","30","0"
    );
    const { ops } = parseDxf(text);
    expect(ops).toEqual([{ op:"addSpline", points:[[0,0,0],[5,5,0],[10,0,0]] }]);
  });

  it("skips SPLINE with <2 points", () => {
    const text = entitiesSection("0","SPLINE","10","0","20","0","30","0");
    expect(parseDxf(text).ops).toEqual([]);
  });

  it("skips an INSERT with no block definition (with a warning) and other unsupported entities", () => {
    const text = entitiesSection("0","INSERT","2","BLOCK1","10","0","20","0","0","TEXT","10","0","20","0","1","hello","0","LINE","10","0","20","0","11","1","21","0");
    const { ops, warnings } = parseDxf(text);
    expect(ops).toEqual([{ op:"addLine", start:[0,0,0], end:[1,0,0] }]);
    expect(warnings.some((w) => /INSERT "BLOCK1".*block definition not found/.test(w))).toBe(true);
  });

  it("expands a block INSERT with its base point, uniform scale and rotation", () => {
    const text = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","B","10","1","20","2","70","0",
      "0","LINE","10","1","20","2","11","11","21","2",
      "0","CIRCLE","10","1","20","2","40","2",
      "0","ARC","10","1","20","2","40","2","50","0","51","90",
      "0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","8","0","2","B","10","10","20","0","41","2","42","2","50","90",
      "0","ENDSEC","0","EOF"
    );
    const { ops, warnings } = parseDxf(text);
    expect(warnings).toEqual([]);
    expect(ops).toHaveLength(3);
    const line = ops[0] as { op: "addLine"; start: [number, number, number]; end: [number, number, number] };
    expect(line.op).toBe("addLine");
    expect(line.start[0]).toBeCloseTo(10, 9);
    expect(line.start[1]).toBeCloseTo(0, 9);
    expect(line.end[0]).toBeCloseTo(10, 9);
    expect(line.end[1]).toBeCloseTo(20, 9);
    expect(ops[1]).toMatchObject({ op: "addCircleProfile", radius: 4 });
    const circle = ops[1] as { center: [number, number, number] };
    expect(circle.center[0]).toBeCloseTo(10, 9);
    expect(circle.center[1]).toBeCloseTo(0, 9);
    const arc = ops[2] as { op: "addArc"; center: [number, number, number]; radius: number; startAngleDeg: number; endAngleDeg: number };
    expect(arc.op).toBe("addArc");
    expect(arc.center[0]).toBeCloseTo(10, 9);
    expect(arc.center[1]).toBeCloseTo(0, 9);
    expect(arc.radius).toBeCloseTo(4, 9);
    expect(arc.startAngleDeg).toBeCloseTo(90, 9);
    expect(arc.endAngleDeg).toBeCloseTo(180, 9);
  });

  it("composes nested block transforms and reflects arcs correctly under a negative scale", () => {
    const text = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","INNER","10","0","20","0","70","0",
      "0","LINE","10","0","20","0","11","1","21","0",
      "0","ARC","10","0","20","0","40","1","50","0","51","90",
      "0","ENDBLK",
      "0","BLOCK","2","OUTER","10","0","20","0","70","0",
      "0","INSERT","2","INNER","10","5","20","0",
      "0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","OUTER","10","0","20","0","41","-1","42","1","50","0",
      "0","ENDSEC","0","EOF"
    );
    const { ops, warnings } = parseDxf(text);
    expect(warnings).toEqual([]);
    const line = ops[0] as { op: "addLine"; start: [number, number, number]; end: [number, number, number] };
    expect(line.op).toBe("addLine");
    expect(line.start[0]).toBeCloseTo(-5, 9);
    expect(line.end[0]).toBeCloseTo(-6, 9);
    const arc = ops[1] as { op: "addArc"; center: [number, number, number]; radius: number; startAngleDeg: number; endAngleDeg: number };
    expect(arc.op).toBe("addArc");
    expect(arc.center[0]).toBeCloseTo(-5, 9);
    expect(arc.radius).toBeCloseTo(1, 9);
    expect(arc.startAngleDeg).toBeCloseTo(90, 9);
    expect(arc.endAngleDeg).toBeCloseTo(180, 9);
  });

  it("applies non-uniform INSERT scale to lines but skips circles with a warning", () => {
    const text = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","B","10","0","20","0","70","0",
      "0","LINE","10","0","20","0","11","2","21","1",
      "0","CIRCLE","10","1","20","1","40","1",
      "0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","B","10","0","20","0","41","2","42","1",
      "0","ENDSEC","0","EOF"
    );
    const { ops, warnings } = parseDxf(text);
    expect(ops).toEqual([{ op: "addLine", start: [0, 0, 0], end: [4, 1, 0] }]);
    expect(warnings.some((w) => /Skipped CIRCLE.*non-uniformly scaled INSERT.*ellipse/.test(w))).toBe(true);
  });

  it("warns on MINSERT arrays, cycles and missing blocks without hanging", () => {
    const arrayText = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","A","10","0","20","0","0","INSERT","2","B","10","0","20","0","0","ENDBLK",
      "0","BLOCK","2","B","10","0","20","0","0","INSERT","2","A","10","0","20","0","0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","A","10","0","20","0","70","2","71","1","10","0","20","0",
      "0","ENDSEC","0","EOF"
    );
    const r1 = parseDxf(arrayText);
    expect(r1.ops).toEqual([]);
    expect(r1.warnings.some((w) => /MINSERT arrays \(2 columns × 1 rows\)/.test(w))).toBe(true);
    const cycleText = dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","A","10","0","20","0","0","INSERT","2","B","10","0","20","0","0","ENDBLK",
      "0","BLOCK","2","B","10","0","20","0","0","INSERT","2","A","10","0","20","0","0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","A","10","0","20","0",
      "0","ENDSEC","0","EOF"
    );
    const r2 = parseDxf(cycleText);
    expect(r2.ops).toEqual([]);
    expect(r2.warnings.some((w) => /cyclic block reference/.test(w))).toBe(true);
  });

  it("transforms bulged polylines uniformly and skips them under a non-uniform scale", () => {
    const bulgeDxf = (sx: string, sy: string) => dxf(
      "0","SECTION","2","BLOCKS",
      "0","BLOCK","2","B","10","0","20","0","70","0",
      "0","LWPOLYLINE","70","0","10","0","20","0","42","1","10","2","20","0",
      "0","ENDBLK",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES",
      "0","INSERT","2","B","10","0","20","0","41",sx,"42",sy,
      "0","ENDSEC","0","EOF"
    );
    const uniform = parseDxf(bulgeDxf("2","2"));
    expect(uniform.warnings).toEqual([]);
    const arc = uniform.ops[0] as { op: "addArc"; center: [number, number, number]; radius: number };
    expect(arc.op).toBe("addArc");
    expect(arc.center[0]).toBeCloseTo(2, 9);
    expect(arc.center[1]).toBeCloseTo(0, 9);
    expect(arc.radius).toBeCloseTo(2, 9);
    const nonUniform = parseDxf(bulgeDxf("2","1"));
    expect(nonUniform.ops).toEqual([]);
    expect(nonUniform.warnings.some((w) => /Skipped LWPOLYLINE.*non-uniformly scaled INSERT.*ellipse/.test(w))).toBe(true);
  });

  it("handles HEADER before ENTITIES", () => {
    const text = dxf(
      "0","SECTION","2","HEADER","9","$ACADVER","1","AC1009",
      "0","ENDSEC",
      "0","SECTION","2","ENTITIES","0","LINE","10","0","20","0","11","1","21","1","0","ENDSEC","0","EOF"
    );
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
    expect(ops[0]).toMatchObject({ op:"addLine" });
  });

  it("returns no ops for empty ENTITIES", () => {
    const text = entitiesSection();
    expect(parseDxf(text).ops).toEqual([]);
  });

  it("handles bare entities without SECTION wrappers (minimal DXF)", () => {
    const text = dxf("0","LINE","10","0","20","0","11","2","21","2");
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
  });

  it("parses multiple entity types in one file", () => {
    const text = entitiesSection(
      "0","LINE","10","0","20","0","11","5","21","0",
      "0","CIRCLE","10","0","20","0","40","3",
      "0","ARC","10","1","20","1","40","2","50","0","51","180"
    );
    const { ops } = parseDxf(text);
    expect(ops.map(o=>o.op)).toEqual(["addLine","addCircleProfile","addArc"]);
  });

  it("handles LWPOLYLINE duplicate closing vertex when closed", () => {
    // Closed square where last vertex duplicates first — should still be 4 distinct points
    const text = entitiesSection(
      "0","LWPOLYLINE","70","1","10","0","20","0","10","10","20","0","10","10","20","10","10","0","20","10","10","0","20","0"
    );
    const { ops } = parseDxf(text);
    expect(ops.length).toBe(1);
    const poly = ops[0] as { points:[number,number,number][] };
    expect(poly.points.length).toBe(4);
  });

  it("parseDxfRawEntities returns raw entity list", () => {
    const text = entitiesSection("0","LINE","10","0","20","0","11","1","21","1");
    const raw = parseDxfRawEntities(text);
    expect(raw.some(r=>r.type==="LINE")).toBe(true);
  });

  it("Y coordinates are not negated (Y-up native, unlike SVG)", () => {
    const text = entitiesSection("0","LINE","10","0","20","5","11","10","21","5");
    const { ops } = parseDxf(text);
    const line = ops[0] as { op:"addLine"; start:[number,number,number] };
    expect(line.start[1]).toBe(5);
  });
});
