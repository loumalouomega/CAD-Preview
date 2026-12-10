/** meshio++ 21.0.1 bump probe: `export_mesh netgen` regression via `$Parametrizations`.
 * Run: npm run probe -- scripts/probe/examples/meshio-2100-netgen.ts --run
 * Diagnostics are JSON on stderr. Exit 0 means the probe completed, not that the gate passed.
 *
 * The smoke's meshio-only writer row `export_mesh netgen` regressed with the
 * 21.0.1 bump: `Netgen: name-table field 'gmsh:section:Parametrizations' must
 * hold [id, dimension]`. This probe reproduces the exact flow — Gmsh meshes a
 * tet STL through classifySurfaces + createGeometry (which gives the discrete
 * surfaces parametrizations, written as a `$Parametrizations` section), then
 * meshio++'s gmsh reader + netgen writer — and tests whether stripping that
 * section from the MSH text before `convert` avoids the error.
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

const STL_FILE = "examples/STL/cube.stl"; // 10 mm cube, ASCII, volume 1000

async function main(): Promise<void> {
  const facts: Record<string, unknown> = {};
  const gmsh = await getGmsh(process.cwd());
  gmsh.initialize();
  try {
    gmsh.option.setNumber("General.Terminal", 1);
    gmsh.option.setNumber("General.NumThreads", 1);
    gmsh.option.setNumber("Mesh.MaxNumThreads1D", 1);
    gmsh.option.setNumber("Mesh.MaxNumThreads2D", 1);
    gmsh.option.setNumber("Mesh.MaxNumThreads3D", 1);
    gmsh.clear();
    gmsh.FS.writeFile("/t.stl", fs.readFileSync(STL_FILE));
    gmsh.merge("/t.stl");
    gmsh.model.mesh.classifySurfaces(40 * (Math.PI / 180));
    gmsh.model.mesh.createGeometry();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 0.5);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3);
    gmsh.write("/o.msh");
    const msh = Buffer.from(gmsh.FS.readFile("/o.msh")).toString("utf8");
    try { gmsh.FS.unlink("/o.msh"); } catch { /* ignore */ }
    try { gmsh.FS.unlink("/t.stl"); } catch { /* ignore */ }
    facts.mshBytes = msh.length;
    facts.hasParametrizations = /\$Parametrizations/.test(msh);
    facts.sections = [...msh.matchAll(/^\$(\w+)$/gm)].map((m2) => m2[1]);

    const m = await getMeshio();
    const tryConvert = (inPath: string, outPath: string): string | undefined => {
      try {
        m.convert(inPath, outPath, { inFormat: "gmsh", outFormat: "netgen" });
        const bytes = m.FS.readFile(outPath);
        facts.netgenBytes = bytes.length;
        try { m.FS.unlink(outPath); } catch { /* ignore */ }
        return undefined;
      } catch (err) {
        return String((err as Error).message ?? err);
      }
    };
    m.FS.writeFile("/in.msh", Buffer.from(msh, "utf8"));
    facts.netgenWithParametrizations = tryConvert("/in.msh", "/a.vol");

    // Strip the section (match `$Parametrizations ... $EndParametrizations`),
    // then convert again.
    const stripped = msh.replace(/\$Parametrizations[\s\S]*?\$EndParametrizations\n?/, "");
    facts.strippedBytes = stripped.length;
    m.FS.writeFile("/in.msh", Buffer.from(stripped, "utf8"));
    facts.netgenStripped = tryConvert("/in.msh", "/a.vol");

    // Control: a meshio-only writer that also consumes the same MSH — MED —
    // on both the raw and stripped text, to see whether the section was ever
    // tolerated by other writers.
    m.FS.writeFile("/in.msh", Buffer.from(msh, "utf8"));
    try {
      m.convert("/in.msh", "/a.med", { inFormat: "gmsh", outFormat: "med" });
      facts.medWithParametrizations = "ok";
    } catch (err) {
      facts.medWithParametrizations = String((err as Error).message ?? err);
    }
    m.FS.writeFile("/in.msh", Buffer.from(stripped, "utf8"));
    try {
      m.convert("/in.msh", "/a.med", { inFormat: "gmsh", outFormat: "med" });
      facts.medStripped = "ok";
    } catch (err) {
      facts.medStripped = String((err as Error).message ?? err);
    }
    try { m.FS.unlink("/in.msh"); } catch { /* ignore */ }
  } finally {
    try { gmsh.finalize(); } catch { /* ignore */ }
  }
  console.log(JSON.stringify(facts, null, 1));
}

main().catch((err) => { console.error(String(err)); process.exit(1); });
