/**
 * Maps a file to the pipeline used to render it.
 *
 * - `occt`: B-rep formats parsed + tessellated by OpenCascade.js in the extension host.
 * - `three`: already-triangulated mesh formats loaded by native Three.js loaders.
 * - `meshio`: formats meshio++ (`src/meshioService.ts`) reads that neither of the
 *   above can — the host converts them to an STL boundary surface
 *   (`convertToStlBoundary`) and the webview loads that via the same STL
 *   loader a native `.stl` open uses (see `protocol.ts`'s `loadMeshBytes`).
 */
export type RenderStrategy = "occt" | "three" | "meshio";

export type CadFormat =
  | "step" | "iges" | "brep" | "csg" | "scad" | "fcstd" | "xao" | "stl" | "obj" | "ply" | "gltf" | "3mf" | "dae" | "amf" | "usd" | "wrl" | "fbx"
  | "vtk" | "vtu" | "med" | "cgns" | "exodus" | "xdmf" | "mdpa"
  | "openfoam"
  | "gmsh" | "abaqus" | "unv" | "su2" | "medit"
  | "gid"
  | "libmesh"
  | "cad_json"
  | "nastran"
  | "tecplot" | "xplt" | "marc_t19" | "abaqus_fil" | "ansys_rst" | "lsdyna_d3plot" | "nastran_op2";

/** `CadFormat` members routed through meshio++ — kept as one list so every
 * place that needs to enumerate them (package.json's generation, docs) has a
 * single source of truth to check against.
 *
 * `openfoam` was added for the polyMesh case-directory reader (see
 * `EXTENSION_MAP`'s `foam` entry below). `gmsh`/`abaqus`/`unv`/`su2`/`medit`
 * were added alongside the original seven — closing a real export/import
 * asymmetry: CAD-Preview's own FE Mesh panel already WRITES
 * `.msh`/`.inp`/`.unv`/`.su2`/`.mesh` (via `gmsh.write()`, see
 * `meshExportFormats.ts`), but until now had no way to re-OPEN any of them.
 * Each was verified end-to-end against the live WASM, not just assumed from
 * meshio++'s format table: `gmsh.write()` a real tetrahedralized box to each
 * extension, then `meshioService.getMeshio()`'s `readMesh(path,
 * meshioFormat)` on the result — all five round-tripped with the correct
 * point/cell counts. `.off` was tried and REJECTED after the same live
 * check (`"Expected the first line to be 'OFF'"` — gmsh's writer output isn't
 * shaped the way meshio++'s OFF reader expects), so it is not claimed as an
 * import format. `.bdf` (Nastran) was rejected the same way until meshio++
 * 16.x, whose reader accepts any bulk-data deck — `nastran` is now routed,
 * with gmsh's missing `BEGIN BULK` line normalized at staging
 * (`nastranDeck.ts`).
 *
 * `gid` (GiD postprocess) came with the 10.20.2 bump and is the first entry
 * here whose extension is COMPOUND (`.post.msh`) — see `EXTENSION_MAP` and
 * `matchExtension` for why that forced longest-suffix-first resolution, and
 * `meshExportFormats.ts` for its export side (it is both an import format and
 * an export target, unlike `openfoam`).
 */
export const MESHIO_FORMATS: readonly CadFormat[] = [
  "vtk", "vtu", "med", "cgns", "exodus", "xdmf", "mdpa", "openfoam",
  "gmsh", "abaqus", "unv", "su2", "medit", "gid", "nastran", "libmesh", "cad_json",
  // meshio++ 17.3.0's new binary writers — each adopted only after the live
  // round-trip check below (see EXTENSION_MAP).
  "tecplot", "xplt", "marc_t19", "abaqus_fil", "ansys_rst", "lsdyna_d3plot",
  // meshio++ 17.4.0's Nastran OP2 result writer (PR #164), adopted with the
  // 17.7.0 bump: the same live round-trip check passed, and this build's
  // OP2 READER read the writer's own output back with every cell class
  // intact (see EXTENSION_MAP's `op2` entry).
  "nastran_op2",
];

/**
 * Extensions whose format cannot be determined from the extension alone,
 * mapped to a plain, human-readable caveat — `.msh` is Gmsh's own MSH format
 * (this codebase's own FE Mesh panel output, and `routeFile`'s preferred
 * default) but is also used by ANSYS and FreeFem meshes; `.inp` is Abaqus
 * (likewise this codebase's own output, likewise preferred) but also
 * ANSYS's APDL command-file `.inp`. `routeFile` stays synchronous and
 * unconditional (never blocking, never WASM-dependent, per its own
 * invariant) and always resolves to the PREFERRED format — there is
 * deliberately no content-sniffing disambiguation here: meshio++ can read
 * `ansys`/`freefem`/`ansysinp`, but this codebase has no real
 * ANSYS/FreeFem-authored fixture to verify that read against, so claiming
 * support for them would be an unverified promise, not a checked one (see
 * AGENTS.md's "verify against the live WASM, never assume" discipline). A
 * consumer holding the actual bytes (`provider.ts`'s `handleMeshio`,
 * `mcpTools.ts`'s `loadModel`) surfaces this map's caveat as a warning
 * rather than silently guessing — an ANSYS `.msh` still opens, but as a
 * (likely wrong) Gmsh parse, with the user told why.
 */
export const AMBIGUOUS_MESHIO_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ["msh", "Assumed to be a Gmsh mesh (this extension's own FE Mesh export format) — an ANSYS or FreeFem .msh file will not parse correctly."],
  ["inp", "Assumed to be an Abaqus input file (this extension's own FE Mesh export format) — an ANSYS APDL .inp file will not parse correctly."],
  ["bdf", "Assumed to be a Nastran bulk-data deck (this extension's own FE Mesh export format) — an X11 bitmap-font .bdf file will not parse."],
  ["rst", "Assumed to be an Ansys MAPDL results file — a ReStructuredText document will not open as a mesh."],
]);

/**
 * The five three.js-loader formats that are host-parseable through
 * `hostMeshLoaders.ts` (same loaders and unit/axis normalization as the
 * viewer) — roadmap "Triangles for display-only formats".
 */
export type HostThreeMeshFormat = "dae" | "amf" | "usd" | "wrl" | "fbx";
export const HOST_THREE_MESH_FORMATS: readonly HostThreeMeshFormat[] = ["dae", "amf", "usd", "wrl", "fbx"];

/** True for the five formats `hostMeshLoaders.ts` parses in Node. */
export function isHostThreeMeshFormat(format: string): format is HostThreeMeshFormat {
  return (HOST_THREE_MESH_FORMATS as readonly string[]).includes(format);
}

/** The mesh formats with a pure host-side triangle parser — STL/OBJ/PLY/glTF
 * (`stlParser.ts`, `objParser.ts`, `plyParser.ts`, `gltfParser.ts`) plus the
 * five three.js-loader formats (`hostMeshLoaders.ts`: Collada, AMF, USD, VRML
 * and FBX) — i.e. the ones whose geometry the host can derive on its own, with
 * no webview and no OCCT. */
export type MeshParseFormat = "stl" | "obj" | "ply" | "gltf" | HostThreeMeshFormat;

/**
 * The mesh formats every host-side geometry consumer accepts: `compare_models`
 * (centroid/volume signatures), `check_mesh_health`, and `promote_mesh_to_brep`.
 *
 * This used to be declared TWICE — once in `mcpTools.ts` and once in
 * `modelComparePanel.ts` — with a comment justifying the duplication as "the
 * two files don't otherwise share an import". That premise stopped being true
 * (both already import `routeFile` from this module), and the copies were a
 * live drift hazard: adding glTF meant widening two sets and nine separate
 * `as "stl" | "obj" | "ply"` casts, two of which were runtime string
 * comparisons TypeScript could not have flagged. One declaration here, with
 * `MeshParseFormat` as the matching type, removes both problems.
 */
export const COMPARABLE_MESH_FORMATS: ReadonlySet<CadFormat> = new Set<CadFormat>(["stl", "obj", "ply", "gltf", ...HOST_THREE_MESH_FORMATS]);

/**
 * `strategy: "three"` formats the host has no triangle-soup parser for. 3MF is
 * the sole remaining entry: the viewer loads it through three's `3MFLoader`,
 * and meshio++ reads it host-side for meshing, compare and boundary mass /
 * measure (declared-unit scaled, marked `surfaceDerived`), but the triangle-
 * soup consumers (Mesh Health, Promote, Repair, drawings, printability,
 * headless edit baking) still refuse it by name. Together with
 * {@link COMPARABLE_MESH_FORMATS} this must cover every `strategy: "three"`
 * entry in `EXTENSION_MAP` (pinned by a drift-guard test).
 */
export const DISPLAY_ONLY_MESH_FORMATS: ReadonlySet<CadFormat> = new Set<CadFormat>(["3mf"]);

/** Plain-language refusal naming a display-only format, for `what` the caller
 * cannot do with it. One builder so the host-side gates cannot drift. */
export function displayOnlyMeshMessage(format: CadFormat, what: string): string {
  return `${format.toUpperCase()} is a display-only mesh format (it opens and exports in the viewer, but the host has no triangle parser for it), so it cannot be used for ${what}. Export it to STL, OBJ, PLY or glTF first.`;
}

/** Whether the interactive panels can get triangles for this mesh format: parsed directly, or (3MF) through meshio++. */
export function hasPanelTriangles(format: CadFormat): boolean {
  return format === "3mf" || COMPARABLE_MESH_FORMATS.has(format);
}

export interface FileRoute {
  strategy: RenderStrategy;
  format: CadFormat;
}

const EXTENSION_MAP: Record<string, FileRoute> = {
  step: { strategy: "occt", format: "step" },
  stp: { strategy: "occt", format: "step" },
  iges: { strategy: "occt", format: "iges" },
  igs: { strategy: "occt", format: "iges" },
  brep: { strategy: "occt", format: "brep" },
  // OpenSCAD `.csg` (path (a) of the OpenSCAD support feature): the fully
  // evaluated model as text — parsed by `csgImport.ts` (pure) and built
  // kernel-side by `csgModel.ts` into an opaque base shape (like a STEP
  // import, not an op history). OCCT strategy, never a meshio format.
  csg: { strategy: "occt", format: "csg" },
  // OpenSCAD `.scad` (path (b) of the OpenSCAD support feature): evaluated by
  // a user-installed `openscad` binary into `.csg` text (`src/scadService.ts`,
  // host-side so relative use/include/import resolve), then the shipped
  // `.csg` pipeline takes over — downstream only ever sees format "csg".
  // OCCT strategy: nothing may treat it as mesh.
  scad: { strategy: "occt", format: "scad" },
  // FreeCAD document: a zip of B-rep files. `resolveEffectiveSource` hands its
  // bytes on as "brep", and `readShape` recognises the zip (`src/fcstdModel.ts`).
  fcstd: { strategy: "occt", format: "fcstd" },
  // SALOME's exchange file: a B-rep with named groups. Handed on as "brep" too (`src/xaoModel.ts`).
  xao: { strategy: "occt", format: "xao" },
  stl: { strategy: "three", format: "stl" },
  obj: { strategy: "three", format: "obj" },
  ply: { strategy: "three", format: "ply" },
  gltf: { strategy: "three", format: "gltf" },
  glb: { strategy: "three", format: "gltf" },
  // 3MF: loaded by three's `3MFLoader` in the webview (colours preserved);
  // ALSO host-readable via meshio++ since 21.0 (probe 4.17) — meshing,
  // compare and mass/measure convert it through the meshio boundary with
  // declared-unit scaling, while display-only refusals (health, drawings,
  // printability) still refuse it by name via DISPLAY_ONLY_MESH_FORMATS.
  "3mf": { strategy: "three", format: "3mf" },
  // Collada: loaded by three's `ColladaLoader` in the webview (colours/units)
  // and host-side by `hostMeshLoaders.ts` with the same normalization for
  // headless tools; import-only (no writer).
  dae: { strategy: "three", format: "dae" },
  // AMF: loaded by three's `AMFLoader` in the webview (plain/zipped) and
  // host-side by `hostMeshLoaders.ts`; import-only (no writer).
  amf: { strategy: "three", format: "amf" },
  // USD (`.usd/.usda/.usdc/.usdz`): loaded by three's `USDLoader` in the
  // webview and host-side by `hostMeshLoaders.ts`; import-only (no writer).
  usd: { strategy: "three", format: "usd" },
  usda: { strategy: "three", format: "usd" },
  usdc: { strategy: "three", format: "usd" },
  usdz: { strategy: "three", format: "usd" },
  // VRML97 (`.wrl`): loaded by three's `VRMLLoader` in the webview and
  // host-side by `hostMeshLoaders.ts`; import-only (no writer).
  wrl: { strategy: "three", format: "wrl" },
  // FBX (`.fbx`, ASCII or binary): loaded by three's `FBXLoader` in the
  // webview and host-side by `hostMeshLoaders.ts`; import-only (no writer).
  fbx: { strategy: "three", format: "fbx" },
  vtk: { strategy: "meshio", format: "vtk" },
  vtu: { strategy: "meshio", format: "vtu" },
  med: { strategy: "meshio", format: "med" },
  cgns: { strategy: "meshio", format: "cgns" },
  exo: { strategy: "meshio", format: "exodus" },
  e: { strategy: "meshio", format: "exodus" },
  xdmf: { strategy: "meshio", format: "xdmf" },
  mdpa: { strategy: "meshio", format: "mdpa" },
  // OpenFOAM polyMesh. A `.foam` file is an (usually empty) marker file — the
  // ParaView convention — whose sibling `<parent>/constant/polyMesh/` holds
  // the real mesh (`points`, `faces`, `owner`, `neighbour`, `boundary`).
  // meshio++'s reader resolves that directory itself, so the meshio route
  // stages the whole case into its MEMFS before reading (see
  // `meshioService.ts`'s foam staging).
  foam: { strategy: "meshio", format: "openfoam" },
  msh: { strategy: "meshio", format: "gmsh" },
  msh2: { strategy: "meshio", format: "gmsh" }, // meshio++'s gmsh reader auto-detects the MSH schema version (2.2 vs 4.1) from the file's own header — verified live, no separate format name needed.
  inp: { strategy: "meshio", format: "abaqus" },
  unv: { strategy: "meshio", format: "unv" },
  su2: { strategy: "meshio", format: "su2" },
  // Nastran bulk data (meshio++ 16.x reads any deck; Gmsh's own export lacks
  // `BEGIN BULK`, normalized at staging — see nastranDeck.ts).
  bdf: { strategy: "meshio", format: "nastran" },
  mesh: { strategy: "meshio", format: "medit" },
  // GiD postprocess (meshio++ 10.18.0 write / 10.19.0 read). A COMPOUND
  // extension, and the reason `routeFile` matches the longest suffix first —
  // `.post.msh` ends in `.msh`, which is registered to Gmsh two lines above, so
  // a last-dot-only lookup would silently resolve every GiD file to a Gmsh
  // parse. Only the geometry file is routed: the `.post.res` sibling holds
  // results, is discovered by stem convention (`meshioCompanions.ts`), and is
  // deliberately NOT independently openable. The `binary`/`hdf5` flavours
  // (`.post.bin`/`.post.h5`) are not registered — meshio++ reads them, but this
  // codebase has no fixture verifying either, and AGENTS.md's discipline is to
  // claim only what was actually checked.
  "post.msh": { strategy: "meshio", format: "gid" },
  // libMesh equation-system output (meshio++ 17.2.0 write/read). Four flavours
  // are routed: the ASCII `.xda` and XDR-binary `.xdr`, each optionally `.gz`
  // (zlib — every artifact) or `.xda.bz2` (bzip2 — FULL artifact only, like
  // every other bzip2 path). Verified against the 17.2.0 full artifact at
  // fixture-generation time (scripts/gen-libmesh-fixtures.mjs writes and reads
  // back every committed flavour) and pinned by `compat`/`mcp:smoke` on load.
  // `.xdr.gz`/`.xdr.bz2` are NOT routed — no fixture covers the binary+
  // compressed combination, and unclaimed-but-readable is this table's norm.
  xda: { strategy: "meshio", format: "libmesh" },
  xdr: { strategy: "meshio", format: "libmesh" },
  "xda.gz": { strategy: "meshio", format: "libmesh" },
  "xda.bz2": { strategy: "meshio", format: "libmesh" },
  // Kratos CAD JSON (meshio++ 17.2.0): a NURBS B-rep in JSON form — the
  // exact surfaces the IGA tools (`iga_sample`/`iga_refine`/`iga_evaluate`)
  // sample, refine and evaluate. A COMPOUND extension, like `.post.msh`:
  // it ends in `.json`, which is not registered anywhere, so longest-suffix
  // resolution is not strictly needed — registering the full `cad.json` keeps
  // the format table one-to-one with the file names users actually have.
  // The bridge's usual `convertSurface` path yields an empty boundary for it
  // (the cells ARE the surface), so `convertToStlBoundary` linearizes its
  // cells in place — see the cad_json branch there.
  "cad.json": { strategy: "meshio", format: "cad_json" },
  // meshio++ 17.3.0's new binary writers (PR #163, "write support for
  // multiple binary formats"). Each of the six below was verified live
  // against the 17.3.0 full artifact feeding it this pipeline's ACTUAL
  // generateMesh()-shaped MSH 4.1 (the Mesh.SaveAll vertex/line blocks
  // included) and reading the writer's own output back: every writer
  // finished and every read kept the tetra/triangle/line classes (the
  // results-file writers merge the previous blocks into one per cell type —
  // binout-style, documented in `doc/file-formats.md`; xplt/.plt/.meshb keep
  // the per-region block layout but drop the 0-D vertex blocks). Two shape
  // facts to keep straight:
  // - `tecplot`: the OLD exclusion note in `meshExportFormats.ts` killed
  //   Gmsh's own tecplot writer — meshio++'s binary `#!TDV112` writer
  //   accepts vertex cells fine, so the meshio route reclaims the format.
  // - `medit` binary (`.meshb`): the FIRST format routed on an id that was
  //   already routed (`.mesh` → medit's ASCII reader) — meshio++'s medit
  //   reader takes both variants under one format name, binary by content.
  // Deliberately NOT routed, with the reason each was rejected:
  // - `nastran_h5` (`.h5`): a ubiquitous extension (XDMF companions, generic
  //   HDF5), and `routeFile` is resolution-blind — a foreign .h5 would route
  //   to Nastran-table parsing. The writer works (the registry row in
  //   meshExportFormats skips it for the same reason).
  // - `szplt` / `vtx`: this published build has neither TecIO nor ADIOS2
  //   linked — `convert` refuses them by name.
  // - `neuroglancer`: round-trips vertex points only (its own conformance
  //   column), so an exported FE mesh would lose all connectivity.
  // `.rst` carries an ambiguity caveat (ReStructuredText) — see
  // AMBIGUOUS_MESHIO_EXTENSIONS.
  plt: { strategy: "meshio", format: "tecplot" },
  xplt: { strategy: "meshio", format: "xplt" },
  meshb: { strategy: "meshio", format: "medit" },
  "t19": { strategy: "meshio", format: "marc_t19" },
  "fil": { strategy: "meshio", format: "abaqus_fil" },
  rst: { strategy: "meshio", format: "ansys_rst" },
  d3plot: { strategy: "meshio", format: "lsdyna_d3plot" },
  // meshio++ 17.4.0's Nastran OP2 result writer (PR #164, CVISC dampers in
  // #165), adopted with the 17.7.0 bump — reversing the earlier triage's
  // "no consumer here" for `nastran_op2`. Verified live against the 17.8.0
  // FULL artifact to the same two-step bar as the results-file writers
  // above: the SaveAll-shaped pipeline mesh (vertex/line/triangle/tetra)
  // wrote and read back through this build's OWN OP2 reader with every cell
  // class intact — blocks merged per type like the others, plus `nastran:
  // card/eid/pid/c1/c2` cell data the reader attaches. Probed in
  // `scripts/probe/examples/op2-writer.ts`; fixture via
  // `scripts/gen-1740-fixtures.mjs`.
  op2: { strategy: "meshio", format: "nastran_op2" },
  // EnSight Gold is NOT routed, deliberately. The plumbing is all in place —
  // `meshioCompanions.ts` already carries `ensight: ["case", "geo"]` and
  // unit-tests it, and the format only became readable at all in meshio++
  // 16.17.0. But the foreign fixture in `examples/EnSight/` does not survive
  // this codebase's boundary conversion: meshio++ reads it correctly (9
  // points, 4 cells, extent 2x1x1) while `extractSurface` on that same mesh
  // returns 4 points at a unit box, and `convertSurface` throws outright — so
  // the `.case` would open and DISPLAY A UNIT CUBE instead of the deck. See
  // `examples/EnSight/README.md` for the measurements. A counts-only check
  // passes for this, which is the point.
};

/**
 * Returns the render route for a file path, or `undefined` if the extension is
 * unsupported.
 *
 * **Longest matching suffix wins**, which a single-extension lookup could not
 * express: GiD's `.post.msh` (see `EXTENSION_MAP`) ends in `.msh`, which is
 * registered to a DIFFERENT format (Gmsh), so a last-dot-only reader resolves
 * every GiD file to a Gmsh parse that then fails. This is precisely the bug
 * meshio++ itself had to fix in its own `resolve_format` in 10.18.0 ("`.post.msh`
 * previously resolved to `.msh`"), and the fix here is the same shape: walk the
 * basename's dots left to right, so the FIRST candidate tried is the longest
 * suffix and the last is the bare final extension.
 *
 * Behavior-preserving for every single-extension file, which is what every
 * other registered extension is: `model.stl` tries only `stl`; `my.backup.stl`
 * tries `backup.stl` (unregistered) then `stl`, landing exactly where the old
 * last-dot-only lookup did. The switch from scanning the whole path to scanning
 * the basename is a strict improvement on the same principle — a directory
 * component's dot (`/my.dir/model`) can no longer be mistaken for the file's own
 * extension.
 */
export function routeFile(filePath: string): FileRoute | undefined {
  const ext = matchExtension(filePath);
  return ext === undefined ? undefined : EXTENSION_MAP[ext];
}

/**
 * Every registered extension key (including the compound `post.msh`), for
 * callers that need the set rather than one lookup — the Models activity-bar
 * view builds its file-watcher glob from this instead of hand-copying the
 * table a second time (the open-file dialog's filter list in `provider.ts`
 * predates this and stays as-is).
 */
export const ROUTED_EXTENSIONS: readonly string[] = Object.keys(EXTENSION_MAP);

/**
 * Returns the `EXTENSION_MAP` key `routeFile` matches for `filePath` — the
 * longest registered suffix of its basename — or `undefined` if none is
 * registered. Exported so an extension-keyed lookup elsewhere resolves the
 * SAME key the route did, rather than re-deriving one with its own (last-dot-
 * only, and therefore compound-extension-blind) slicing.
 */
export function matchExtension(filePath: string): string | undefined {
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const basename = filePath.slice(slash + 1).toLowerCase();
  for (let dot = basename.indexOf("."); dot !== -1; dot = basename.indexOf(".", dot + 1)) {
    if (dot === basename.length - 1) break; // a trailing dot names no extension
    const candidate = basename.slice(dot + 1);
    if (EXTENSION_MAP[candidate]) return candidate;
  }
  return undefined;
}

/**
 * The plain-language caveat for a path whose format cannot be determined from
 * its extension alone, or `undefined` when there is none.
 *
 * Keyed off {@link matchExtension}, NOT a caller's own last-dot slice — that
 * distinction is load-bearing now that a compound extension exists: a
 * `.post.msh` routes to `gid`, so it must NOT inherit `.msh`'s "assumed to be a
 * Gmsh mesh" caveat, which a bare last-dot lookup would hand it.
 */
export function ambiguityCaveatFor(filePath: string): string | undefined {
  const ext = matchExtension(filePath);
  return ext === undefined ? undefined : AMBIGUOUS_MESHIO_EXTENSIONS.get(ext);
}
