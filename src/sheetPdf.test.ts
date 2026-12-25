import { describe, expect, it } from "vitest";
import { sheetPdf } from "./sheetPdf";
import { layoutSheet } from "./drawingSheet";
import { sheetSvg } from "./svgSilhouette";

const sheet = (title: string) =>
  sheetSvg(layoutSheet([{ name: "FRONT", direction: [0, 0, 1], visible: [[[0, 0], [100, 0]], [[100, 0], [100, 50]]], hidden: [[[0, 0], [100, 50]]] }], { paper: "A3", scale: 1, title, unit: "mm" }), { title });

describe("sheetPdf", () => {
  it("writes an A3 page at true size with a 100 mm edge 100 mm long", () => {
    const pdf = sheetPdf(sheet("Plate"));
    expect(pdf).toContain("/MediaBox [0 0 1190.5512 841.8898]");
    expect(pdf).toContain("(Plate) Tj");
    // Drawing coordinates stay in millimetres under one scale to points.
    expect(pdf).toContain("2.8346 0 0 -2.8346 0 841.8898 cm");
    const edge = /([\d.]+) ([\d.]+) m\n([\d.]+) \2 l/g;
    expect([...pdf.matchAll(edge)].map((m) => Math.abs(Number(m[3]) - Number(m[1])))).toContainEqual(expect.closeTo(100, 3));
    expect(pdf).toMatch(/\[[\d.]+ [\d.]+\] 0 d/);
  });

  it("is ASCII with correct object offsets, and identical when repeated", () => {
    const pdf = sheetPdf(sheet("Ø6 × 2 (a) 90°"));
    expect(pdf).toMatch(/^[\x00-\x7f]*$/);
    expect(pdf).toContain("(\\3306 \\327 2 \\(a\\) 90\\260) Tj");
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    [...pdf.matchAll(/^(\d{10}) 00000 n /gm)].forEach((m, i) => expect(pdf.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(sheetPdf(sheet("Ø6 × 2 (a) 90°"))).toBe(pdf);
  });

  it("draws the callout symbols and names characters it cannot show", () => {
    expect(sheetPdf(sheet("4× ⌴ Ø9 ↧3"))).toContain("1 J 1 j");
    expect(() => sheetPdf(sheet("Płyta 部"))).toThrow("ł (U+0142), 部 (U+90E8)");
  });

  it("refuses markup it does not read", () => {
    expect(() => sheetPdf('<svg viewBox="0 0 10 10"><circle r="1"/></svg>')).toThrow("<circle>");
    expect(() => sheetPdf('<svg viewBox="0 0 10 10"><path stroke="#000000" d="M 0 0 A 1 1 0 0 0 1 1"/></svg>')).toThrow('"A"');
  });
});
