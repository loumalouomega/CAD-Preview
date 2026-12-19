/** Kernel-blocked facts through meshio++'s OpenCASCADE (roadmap 3.7) —
 * probes whether meshio++ 21.2's full artifact exposes STEP/IGES entity names,
 * colours or layers through `readMeshSelective({info:true})`'s CadJsonInfo or
 * any module-level name/colour/layer function. Run:
 * `npm run probe -- scripts/probe/examples/meshio-occ-facts.ts --run` */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const api = Object.keys(m).filter((k) => /name|colou?r|layer|style/i.test(k));
  const report: Record<string, unknown> = { full: m.buildFlavour?.(), apiMatches: api, files: {} };
  for (const file of ["examples/STP/block.stp", "examples/STP/layered-material.stp", "examples/STP/boeing_part.stp", "examples/STP/as1_pe.stp"]) {
    const bytes = new Uint8Array(fs.readFileSync(file));
    m.FS.writeFile("/in.step", bytes);
    try {
      const r = m.readMeshSelective("/in.step", { format: "step", info: true });
      const info = r.info;
      const names = new Set<string>();
      for (const b of info?.breps ?? []) if (b.name) names.add(`brep:${b.name}`);
      for (const f of info?.faces ?? []) if (f.name) names.add(`face:${f.name}`);
      for (const e of info?.edges ?? []) if (e.name) names.add(`edge:${e.name}`);
      for (const v of info?.vertices ?? []) if (v.name) names.add(`vertex:${v.name}`);
      (report.files as Record<string, unknown>)[file] = {
        format: info?.format,
        breps: info?.breps?.length,
        faces: info?.faces?.length,
        edges: info?.edges?.length,
        vertices: info?.vertices?.length,
        infoKeys: info ? Object.keys(info) : [],
        nameCount: names.size,
        names: [...names].slice(0, 10),
        faceExtraSample: info?.faces?.[0]?.extra ?? null,
        brepExtraSample: info?.breps?.[0]?.extra ?? null,
        triangles: r.cells?.find((c: any) => c.type === "triangle")?.data?.length ?? 0,
      };
    } catch (e) {
      (report.files as Record<string, unknown>)[file] = { error: (e as Error)?.message ?? String(e) };
    } finally {
      try { m.FS.unlink("/in.step"); } catch { /* ignore */ }
    }
  }
  // cadRead.heal is present but returns only its own fix/sew counters through
  // the side channel's file extra — no entity names, colours or layers.
  try {
    const bytes = new Uint8Array(fs.readFileSync("examples/STP/block.stp"));
    m.FS.writeFile("/hl.step", bytes);
    const healed = m.readMeshSelective("/hl.step", { format: "step", info: true, cadRead: { heal: true, sewTolerance: 0 } });
    const extra = healed.info?.extra;
    let heal: unknown = null;
    try { heal = typeof extra === "string" && extra ? JSON.parse(extra).heal ?? null : null; } catch { heal = { unparsed: extra }; }
    report.heal = { format: healed.info?.format, extra, heal };
  } catch (e) {
    report.heal = { error: (e as Error)?.message ?? String(e) };
  } finally {
    try { m.FS.unlink("/hl.step"); } catch { /* ignore */ }
  }
  console.error(JSON.stringify(report, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
