import { describe, it, expect } from "vitest";
import { formatPmiDimension } from "./xcafPmi";

describe("formatPmiDimension", () => {
  it("renders a symmetric plus/minus band", () => {
    expect(
      formatPmiDimension({ value: 60, typeValue: 3, typeName: "Size_LinearDistance", upperTol: 0.5, lowerTol: -0.5, plusMinus: true })
    ).toBe("60 ±0.5 mm");
  });

  it("renders an asymmetric band with signs as stored", () => {
    expect(
      formatPmiDimension({ value: 35, typeValue: 1, typeName: "Location_LinearDistance", upperTol: 0, lowerTol: -0.2, plusMinus: false })
    ).toBe("35 +0/-0.2 mm");
    expect(
      formatPmiDimension({ value: 20, typeValue: 3, typeName: "Size_LinearDistance", upperTol: 0.05, lowerTol: -0.1, plusMinus: false })
    ).toBe("20 +0.05/-0.1 mm");
  });

  it("renders a plain value for length types, bare for angular/unknown types", () => {
    expect(formatPmiDimension({ value: 12.5, typeValue: 1, typeName: "Location_LinearDistance", plusMinus: false })).toBe("12.5 mm");
    expect(formatPmiDimension({ value: 1.570796, typeValue: 2, typeName: "Location_AngularDistance", plusMinus: false })).toBe("1.5708");
    expect(formatPmiDimension({ value: 5, typeValue: 99, plusMinus: false })).toBe("5");
  });

  it("reports value-0/type-0 dimensions as unclassified, never dropped", () => {
    expect(formatPmiDimension({ value: 0, typeValue: 0, plusMinus: false })).toBe("unclassified dimension");
  });

  it("trims float noise in the rendered numbers", () => {
    expect(
      formatPmiDimension({ value: 60.0000001, typeValue: 3, typeName: "Size_LinearDistance", upperTol: 0.50000001, lowerTol: -0.5, plusMinus: true })
    ).toBe("60 ±0.5 mm");
  });
});
