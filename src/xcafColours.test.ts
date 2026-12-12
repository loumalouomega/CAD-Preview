import { describe, expect, it } from "vitest";
import { matchFaceColours, type FaceSig } from "./xcafColours";

const face = (x: number, area = 10): FaceSig => ({ centre: [x, 0, 0], area });
const faces = [face(0), face(10), face(20), face(30)];

describe("matchFaceColours", () => {
  it("maps a face-level colour onto the geometrically matching face id", () => {
    const r = matchFaceColours(faces, [{ ...face(10), rgb: 0xff0000 }], [], 100);
    expect(r.colours).toEqual([{ faceId: "face-1", rgb: 0xff0000 }]);
    expect(r.unmatched).toBe(0);
  });

  it("a body colour covers all its faces; a face colour beats it", () => {
    const r = matchFaceColours(
      faces,
      [{ ...face(20), rgb: 0x00ff00 }],
      [{ rgb: 0x0000ff, faces: [face(0), face(10), face(20)] }],
      100
    );
    expect(r.colours).toEqual([
      { faceId: "face-0", rgb: 0x0000ff },
      { faceId: "face-1", rgb: 0x0000ff },
      { faceId: "face-2", rgb: 0x00ff00 },
    ]);
  });

  it("never mis-colours: a shifted or differently-sized face stays unmatched and is counted", () => {
    const r = matchFaceColours(
      faces,
      [
        { ...face(10.5), rgb: 0xff0000 }, // beyond 1e-3 * 100 = 0.1
        { ...face(20, 11), rgb: 0xff0000 }, // area off by 10 %
      ],
      [],
      100
    );
    expect(r.colours).toEqual([]);
    expect(r.unmatched).toBe(2);
  });

  it("breaks a tie toward the nearer face", () => {
    const close = [face(0), face(0.05)];
    const r = matchFaceColours(close, [{ ...face(0.04), rgb: 0x123456 }], [], 100);
    expect(r.colours).toEqual([{ faceId: "face-1", rgb: 0x123456 }]);
  });

  it("several coloured shapes may land on one face (face and solid labels duplicate it)", () => {
    const r = matchFaceColours(faces, [{ ...face(0), rgb: 1 }, { ...face(0), rgb: 2 }], [], 100);
    expect(r.colours).toHaveLength(1);
    expect(r.unmatched).toBe(0);
  });
});
