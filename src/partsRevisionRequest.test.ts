import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostToWebview } from "./protocol";
import { runCarryParts, type CarryPartsHost } from "./partsRevisionRequest";
import type { RevisionSource } from "./partsRevisionHost";

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "carry-parts-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(picked: string | undefined, more: Partial<CarryPartsHost> = {}): Promise<{ posted: HostToWebview[]; compared: RevisionSource[] }> {
  const posted: HostToWebview[] = [], compared: RevisionSource[] = [];
  await runCarryParts({
    modelPath: path.join(dir, "new.step"),
    pick: async () => picked && path.join(dir, picked),
    readSource: async (file, format) => ({ bytes: Buffer.from(path.basename(file)), format }),
    currentOps: () => [],
    compare: async (before, after) => { compared.push(before, after); return { frame: { kind: "same", scale: 1, rotation: [], translation: [0, 0, 0] }, parts: [] }; },
    post: (m) => posted.push(m),
    ...more,
  }, "r1");
  return { posted, compared };
}
const error = async (picked: string): Promise<string | undefined> => (((await run(picked)).posted[0]) as { message?: string }).message;
const sidecar = (name: string, suffix: string, value: unknown): void => writeFileSync(path.join(dir, name + suffix), JSON.stringify(value));
const PARTS = { version: 1, parts: [{ name: "Bolt", color: "#ff0000", volumes: [], surfaces: ["face-1"], lines: [], points: [] }] };

describe("runCarryParts", () => {
  it("says nothing when the dialog is dismissed", async () => {
    expect((await run(undefined)).posted).toEqual([{ type: "carryPartsError", requestId: "r1" }]);
  });

  it("explains a choice that cannot work", async () => {
    sidecar("old.stl", ".parts.json", PARTS);
    expect(await error("new.step")).toMatch(/open file/);
    expect(await error("old.step")).toMatch(/old\.step\.parts\.json/);
    expect(await error("old.stl")).toMatch(/no faces or edges/);
  });

  it("compares the old file with only the edits it does not hold yet", async () => {
    const box = (x: number): object => ({ op: "addBox", center: [x, 0, 0], size: [1, 1, 1] });
    sidecar("old.step", ".parts.json", PARTS);
    sidecar("old.step", ".edits.json", { version: 1, ops: [box(1), box(2)], bakedThrough: 1 });
    const { posted, compared } = await run("old.step");
    expect(posted[0]).toMatchObject({ type: "carryPartsResult", previousName: "old.step", parts: [{ name: "Bolt" }] });
    expect(compared.map((s) => Buffer.from(s.bytes).toString())).toEqual(["old.step", "new.step"]);
    expect(compared[0]!.ops).toMatchObject([{ op: "addBox", center: [2, 0, 0] }]);
  });
});
