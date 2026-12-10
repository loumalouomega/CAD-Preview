/** Quality-measure probe for the mixed prism+pyramid+tet volume behind the
 * prism layers (roadmap 4.11): does `getElementQualities(tags, "minSICN")`
 * accept prism6 (type 6), pyramid5 (type 7) and tetra4 (type 4), and do their
 * volumes read correctly?
 *
 * Run: npm run probe -- scripts/probe/examples/prism-quality.ts --run
 */
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));

// One unit wedge (volume 0.5), one unit tet (1/6) and one unit pyramid
// (base 1x1 at z=0, apex at z=1: volume 1/3), on disjoint node sets.
function mesh(): string {
  const nodes: Array<[number, number, number]> = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], // wedge
    [3, 0, 0], [4, 0, 0], [3, 1, 0], [3, 0, 1], // tet
    [6, 0, 0], [7, 0, 0], [7, 1, 0], [6, 1, 0], [6.5, 0.5, 1], // pyramid
  ];
  const lines = ["$MeshFormat", "4.1 0 8", "$EndMeshFormat", "$Nodes", `1 ${nodes.length} 1 ${nodes.length}`, `3 1 0 ${nodes.length}`];
  for (let i = 1; i <= nodes.length; i++) lines.push(String(i));
  for (const [x, y, z] of nodes) lines.push(`${x} ${y} ${z}`);
  lines.push("$EndNodes", "$Elements", "3 3 1 3");
  lines.push("3 1 6 1", "1 1 2 3 4 5 6");
  lines.push("3 1 4 1", "2 7 8 9 10");
  lines.push("3 1 7 1", "3 11 12 13 14 15");
  lines.push("$EndElements", "");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const g: any = await getGmsh(process.cwd());
  g.clear();
  g.model.add("q");
  g.option.setNumber("Mesh.SaveAll", 1);
  g.FS.writeFile("/pq.msh", mesh());
  g.merge("/pq.msh");
  const els = g.model.mesh.getElements(3) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
  out({ step: "elements", types: els.elementTypes, counts: els.elementTags.map((t) => t.length) });
  for (const [label, i] of [["all", -1], ...els.elementTypes.map((t, k) => [`type-${t}`, k] as [string, number])]) {
    try {
      const tags = i < 0 ? ([] as number[]).concat(...els.elementTags) : els.elementTags[i];
      const q = g.model.mesh.getElementQualities(tags, "minSICN") as { elementsQuality: number[] };
      out({ step: "minSICN", label, n: tags.length, values: q.elementsQuality.map((v) => +Number(v).toPrecision(6)) });
    } catch (e) {
      out({ step: "minSICN", label, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
  try {
    const tags = ([] as number[]).concat(...els.elementTags);
    const q = g.model.mesh.getElementQualities(tags, "volume") as { elementsQuality: number[] };
    out({ step: "volume", values: q.elementsQuality.map((v) => +Number(v).toPrecision(9)) });
  } catch (e) {
    out({ step: "volume", error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
  g.write("/pq-out.msh");
  const text = g.FS.readFile("/pq-out.msh", { encoding: "utf8" }) as string;
  out({ step: "write", bytes: text.length, wedge: / 6 \d+$/m.test(text), pyramid: / 7 \d+$/m.test(text), tet: / 4 \d+$/m.test(text) });
  g.FS.unlink("/pq.msh");
  try { g.FS.unlink("/pq-out.msh"); } catch { /* ignore */ }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
