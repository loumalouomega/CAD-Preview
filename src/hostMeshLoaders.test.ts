import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseToWeldedMesh } from "./meshParse";
import { installHostDomShims, sceneToWeldedMesh } from "./hostMeshLoaders";
import type { HostThreeMeshFormat } from "./fileRouter";
import type { WeldedMesh } from "./meshComponents";

const EXAMPLES = path.join(__dirname, "..", "examples");

interface FixtureCase {
  file: string;
  format: HostThreeMeshFormat;
  triangles: number;
  size: [number, number, number];
  volume: number;
}

const CASES: FixtureCase[] = [
  { file: "Collada/cube.dae", format: "dae", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "Collada/cube-metre.dae", format: "dae", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "Collada/cube-inch.dae", format: "dae", triangles: 12, size: [25.4, 25.4, 25.4], volume: 25.4 ** 3 },
  { file: "Collada/cube-colour.dae", format: "dae", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "AMF/cube.amf", format: "amf", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "AMF/cube-inch.amf", format: "amf", triangles: 12, size: [25.4, 25.4, 25.4], volume: 25.4 ** 3 },
  { file: "AMF/cube-colour.amf", format: "amf", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "AMF/cube-zip.amf", format: "amf", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "USD/cube.usda", format: "usd", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "USD/cube.usdz", format: "usd", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "USD/cube-cm.usda", format: "usd", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "USD/cube-zup.usda", format: "usd", triangles: 12, size: [10, 10, 30], volume: 3000 },
  { file: "USD/cube-colour.usda", format: "usd", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "VRML/cube.wrl", format: "wrl", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "VRML/cube-colour.wrl", format: "wrl", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "VRML/cube-twice.wrl", format: "wrl", triangles: 24, size: [30, 10, 10], volume: 2000 },
  { file: "FBX/cube.fbx", format: "fbx", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "FBX/cube-cm.fbx", format: "fbx", triangles: 12, size: [10, 10, 10], volume: 1000 },
  { file: "FBX/cube-zup.fbx", format: "fbx", triangles: 12, size: [10, 10, 30], volume: 3000 },
  { file: "FBX/cube-colour.fbx", format: "fbx", triangles: 12, size: [10, 10, 10], volume: 1000 },
];

function bounds(mesh: WeldedMesh): { min: number[]; max: number[]; size: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], mesh.positions[i + a]);
      max[a] = Math.max(max[a], mesh.positions[i + a]);
    }
  }
  return { min, max, size: max.map((v, i) => v - min[i]) };
}

function signedVolume(mesh: WeldedMesh): number {
  let volume = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t] * 3;
    const b = mesh.indices[t + 1] * 3;
    const c = mesh.indices[t + 2] * 3;
    const [ax, ay, az] = [mesh.positions[a], mesh.positions[a + 1], mesh.positions[a + 2]];
    const [bx, by, bz] = [mesh.positions[b], mesh.positions[b + 1], mesh.positions[b + 2]];
    const [cx, cy, cz] = [mesh.positions[c], mesh.positions[c + 1], mesh.positions[c + 2]];
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return volume;
}

function expectSize(actual: number[], expected: number[]): void {
  for (let i = 0; i < 3; i++) expect(actual[i], `axis ${i}`).toBeCloseTo(expected[i], 4);
}

describe("host three.js-loader formats", () => {
  it("parse every committed fixture to the analytic triangle count, size and positive volume", () => {
    for (const c of CASES) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(EXAMPLES, c.file)));
      const mesh = parseToWeldedMesh(bytes, c.format);
      expect(mesh.indices.length / 3, c.file).toBe(c.triangles);
      expectSize(bounds(mesh).size, c.size);
      expect(Math.abs(signedVolume(mesh) - c.volume) / c.volume, c.file).toBeLessThan(1e-4);
    }
  });

  it("matches the webview loader's displayed triangle count and bounding box for every fixture", async () => {
    // Import lazily so the module-level browser probe runs with no DOM shim installed.
    const { loadMeshFromUrl } = await import("./webview/meshLoaders");
    for (const c of CASES) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(EXAMPLES, c.file)));
      const host = parseToWeldedMesh(bytes, c.format);
      const url = `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
      const restore = installHostDomShims();
      let displayed: WeldedMesh;
      try {
        const object = await loadMeshFromUrl(url, c.format);
        displayed = sceneToWeldedMesh(object);
      } finally {
        restore();
      }
      expect(host.indices.length, `${c.file} triangle count`).toBe(displayed.indices.length);
      expect(host.indices.length / 3).toBe(c.triangles);
      const hb = bounds(host);
      const db = bounds(displayed);
      expectSize(db.size, c.size);
      expectSize(hb.size, db.size);
      for (let a = 0; a < 3; a++) {
        expect(hb.min[a], `${c.file} min axis ${a}`).toBeCloseTo(db.min[a], 4);
        expect(hb.max[a], `${c.file} max axis ${a}`).toBeCloseTo(db.max[a], 4);
      }
    }
  });

  it("bakes a pending mesh edit headlessly for a host-loaded format", async () => {
    const { bakeMeshEdits } = await import("./meshEditBake");
    const bytes = new Uint8Array(fs.readFileSync(path.join(EXAMPLES, "Collada", "cube.dae")));
    const result = await bakeMeshEdits(
      bytes,
      "dae",
      [{ op: "translate", targets: ["node-0"], vec: [100, 0, 0] }],
      "stl"
    );
    expect(result.outcomes).toEqual([{ index: 0, kind: "translate", applied: true }]);
    const baked = parseToWeldedMesh(result.bytes, "stl");
    expect(baked.indices.length / 3).toBe(12);
    const b = bounds(baked);
    expectSize(b.size, [10, 10, 10]);
    expect(b.min[0]).toBeCloseTo(100, 3);
    expect(b.max[0]).toBeCloseTo(110, 3);
  });
});
