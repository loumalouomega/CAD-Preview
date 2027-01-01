import type { CadFormat, FileRoute } from "./fileRouter";

const BREP_FORMATS: CadFormat[] = ["step", "iges", "brep"];
/** Written beside the true CAD formats, never saved in place: XAO (which would lose the values stored in the file) and legacy VRML 2.0. */
const BREP_EXPORT_ONLY_FORMATS: CadFormat[] = ["xao", "wrl"];

/** Target formats a B-rep source can be written to by `exportBRep`: the three true CAD writers, XAO with the Parts as groups, and legacy VRML 2.0. */
export type BRepExportFormat = "step" | "iges" | "brep" | "xao" | "wrl";

/** Type guard for {@link BRepExportFormat} — shared by the interactive and headless export paths so neither drifts. */
export function isBRepExportTarget(format: string): format is BRepExportFormat {
  return format === "step" || format === "iges" || format === "brep" || format === "xao" || format === "wrl";
}
const MESH_FORMATS: CadFormat[] = ["stl", "obj", "ply", "gltf", "3mf"];
/**
 * Mesh formats that can be saved back to their own file in place (Tier 0
 * Phase 3). STL/OBJ/PLY serialize through the webview's Three.js exporters
 * (`src/webview/meshExporters.ts`) — the same bytes the Export flow already
 * produces. glTF is deliberately excluded: `exportModel` always emits a
 * single binary `.glb`, so a `.gltf` could not be saved in place without
 * changing container behind the user's back.
 */
export const MESH_SAVE_IN_PLACE_FORMATS: ReadonlySet<CadFormat> = new Set(["stl", "obj", "ply"]);
/**
 * B-rep formats that can be saved back to their own file in place (Tier 0
 * Phase 1). Every one is re-emitted by OCCT through `exportBRep`; `csg`/`scad`
 * are import-only and have no writer for their own representation.
 */
export const BREP_SAVE_IN_PLACE_FORMATS: ReadonlySet<CadFormat> = new Set(["step", "iges", "brep"]);
/**
 * Every format with a same-format writer, and therefore every format a
 * save-in-place transaction can cover. Recovery gates on this one set so its
 * subjects cannot drift from the save paths' own gates.
 */
export const SAVE_IN_PLACE_FORMATS: ReadonlySet<CadFormat> = new Set([
  ...MESH_SAVE_IN_PLACE_FORMATS,
  ...BREP_SAVE_IN_PLACE_FORMATS,
]);
/**
 * The formats a loaded document can be exported to, excluding its own format
 * by default.
 *
 * B-rep sources can export to the other B-rep formats (true CAD writers), the
 * B-rep-only VRML 2.0 writer, plus any mesh format (from the already-tessellated
 * geometry). Mesh sources can only export to other mesh formats — there is no
 * path to promote a triangle soup into a B-rep.
 *
 * Tier 0 Phase 1 (save-in-place): pass `allowSameFormat: true` to also offer
 * the source's own B-rep format (STEP-from-STEP, …). Tier 0 Phase 3 extends
 * the same flag to STL/OBJ/PLY mesh sources (own format first); glTF keeps
 * the exclusion regardless (container would change to `.glb`).
 */
export function exportTargetsFor(route: FileRoute, allowSameFormat = false): CadFormat[] {
  if (route.strategy === "occt") {
    const breps =
      allowSameFormat && (BREP_FORMATS as readonly string[]).includes(route.format)
        ? [route.format, ...BREP_FORMATS.filter((f) => f !== route.format)]
        : BREP_FORMATS.filter((f) => f !== route.format);
    return [...breps, ...BREP_EXPORT_ONLY_FORMATS, ...MESH_FORMATS];
  }
  if (allowSameFormat && MESH_SAVE_IN_PLACE_FORMATS.has(route.format)) {
    return [route.format, ...MESH_FORMATS.filter((f) => f !== route.format)];
  }
  return MESH_FORMATS.filter((f) => f !== route.format);
}

/**
 * Formats whose export can honestly represent a converted, correctly-labeled
 * unit — now every B-rep/mesh export target this codebase produces.
 *
 * STEP and IGES were originally excluded: both declare a length unit in
 * their own header that MUST match the geometry's actual scale to mean
 * anything, and scaling geometry without also fixing the header would
 * silently mislabel the file (it reopens 25.4× too small/big in any correct
 * reader, including this extension's own). That's still true, but each
 * format now has a verified, working mechanism to fix the header too:
 * - **IGES**: `IGESControl_Writer`'s alternate unit-aware constructor
 *   (`IGESControl_Writer_2(unitName, modeCreation)`) genuinely works — it was
 *   only ever reported "unconfirmed" because the original probe fed it an
 *   11+ character MEMFS output path, silently hitting this OCCT WASM build's
 *   undocumented path-length limit (see `exportBRep`'s doc comment), not a
 *   real writer limitation. Re-probed with a correctly short path: it both
 *   scales the geometry AND declares the header unit correctly for all five
 *   `DisplayUnit`s, round-tripped through this codebase's own reader to
 *   recover the source model's exact bounding box in every case.
 * - **STEP**: still has no writer-level unit API at all in this build
 *   (`Interface_Static`'s `"write.step.unit"` parameter never registers, even
 *   via the full real-OCCT init sequence; no writer/actor class exposes a
 *   unit setter either) — so `stepUnitPatch.ts`'s `patchStepUnitDeclaration`
 *   does the labeling as a text-only rewrite of the writer's own always-mm
 *   header, applied AFTER the geometry has already been correctly scaled (so
 *   every raw number in the file is already correct — only the label needed
 *   fixing). See that module's doc comment for the full mechanism and the
 *   live-WASM round-trip verification.
 *
 * BREP and VRML have no unit metadata at all (nothing to mismatch); the mesh
 * formats (STL/OBJ/PLY/glTF) enforce no unit metadata either, so scaling their
 * raw numbers is complete and correct on its own.
 *
 * 3MF DOES declare a unit (`<model unit="…">`): its writer scales the
 * geometry AND writes the matching label, so the file keeps the same
 * real-world size under a correct label (the STEP/IGES rule) rather than
 * being a mislabelled-mm file.
 */
export const UNIT_CONVERTIBLE_FORMATS: ReadonlySet<CadFormat> = new Set(["step", "iges", "brep", "xao", "wrl", "stl", "obj", "ply", "gltf", "3mf"]);

/** File extension to use when saving an export of the given format. */
export const EXPORT_EXTENSION: Record<CadFormat, string> = {
  step: "step",
  iges: "iges",
  brep: "brep",
  // OpenSCAD CSG — import-only (like the meshio formats below): a .csg doc
  // exports TO step/iges/brep via exportTargetsFor, never back to .csg.
  csg: "csg",
  // OpenSCAD source — import-only, same as .csg above (a .scad doc converts
  // to .csg on open and exports from there, never back to .scad).
  scad: "scad",
  // FreeCAD document: import-only. Nothing here writes one.
  fcstd: "FCStd",
  xao: "xao",
  stl: "stl",
  obj: "obj",
  ply: "ply",
  // Export always produces a single-file binary glTF (.glb), not a text .gltf with
  // embedded base64 buffers — simpler and more portable for a one-shot Save As.
  gltf: "glb",
  // 3MF: hand-rolled zip+XML writer in `meshExporters.ts` (geometry only).
  "3mf": "3mf",
  // Import-only: never an export target (no Collada writer); present for Record exhaustiveness.
  dae: "dae",
  amf: "amf",
  usd: "usd",
  // Legacy VRML 2.0: a B-rep-only export target (OCCT VrmlAPI_Writer); a .wrl
  // mesh source is still import/display-only and never saves back in place.
  wrl: "wrl",
  fbx: "fbx",
  // meshio++-only formats (below) are never reachable via `exportTargetsFor` —
  // they're import-only document formats, not export targets — but every
  // `CadFormat` member needs an entry here for `Record<CadFormat, string>` to
  // stay exhaustive.
  vtk: "vtk",
  vtu: "vtu",
  med: "med",
  cgns: "cgns",
  exodus: "exo",
  xdmf: "xdmf",
  mdpa: "mdpa",
  openfoam: "foam",
  gmsh: "msh",
  abaqus: "inp",
  unv: "unv",
  su2: "su2",
  medit: "mesh",
  // Compound extension — the GiD geometry file. Never used as a save-dialog
  // extension from here (see the comment above); GiD export runs through the FE
  // Mesh panel's own registry (`meshExportFormats.ts`), which carries the
  // `.post.res` sibling handling this table has no way to express.
  gid: "post.msh",
  // Compound suffix — the same longest-suffix rule `fileRouter.ts` matches on.
  // Like GiD, libMesh's FE-mesh export runs through `meshExportFormats.ts`
  // (`.xda`, plain ASCII decks), never through this table.
  libmesh: "xda",
  // Compound suffix. Import-only document format: the refined NURBS model is
  // written by `iga_refine` (as .cad.json), never by this table's paths.
  cad_json: "cad.json",
  nastran: "bdf",
  // meshio++ 17.3.0's six writers (see meshExportFormats.ts, which owns their
  // FE-panel export path with the `.meshb`/`.plt`/... extensions; these entries
  // keep `Record<CadFormat, string>` exhaustive for a Ctrl+S save of a document
  // opened in one of the formats).
  tecplot: "plt",
  xplt: "xplt",
  marc_t19: "t19",
  abaqus_fil: "fil",
  ansys_rst: "rst",
  lsdyna_d3plot: "d3plot",
  nastran_op2: "op2",
};

/** Human-readable label for a format, used in the export quick-pick. */
export const EXPORT_LABEL: Record<CadFormat, string> = {
  step: "STEP",
  iges: "IGES",
  brep: "BREP",
  // Never offered by exportTargetsFor (see EXPORT_EXTENSION's comment) — present only for Record exhaustiveness.
  csg: "OpenSCAD CSG",
  scad: "OpenSCAD Source",
  fcstd: "FreeCAD Document",
  xao: "XAO (SALOME)",
  stl: "STL",
  obj: "OBJ",
  ply: "PLY",
  gltf: "glTF Binary",
  "3mf": "3MF",
  // Never offered by exportTargetsFor (import-only) — present only for Record exhaustiveness.
  dae: "Collada",
  amf: "AMF",
  usd: "USD",
  // B-rep-only export target (never a mesh source's target).
  wrl: "VRML",
  fbx: "FBX",
  // Never offered by exportTargetsFor (see EXPORT_EXTENSION's comment) — present only for Record exhaustiveness.
  vtk: "VTK",
  vtu: "VTU",
  med: "MED",
  cgns: "CGNS",
  exodus: "Exodus",
  xdmf: "XDMF",
  mdpa: "MDPA",
  openfoam: "OpenFOAM",
  gmsh: "Gmsh Mesh",
  abaqus: "Abaqus",
  unv: "I-DEAS Universal",
  su2: "SU2",
  medit: "INRIA Medit",
  gid: "GiD Postprocess",
  libmesh: "libMesh",
  cad_json: "Kratos CAD JSON",
  nastran: "Nastran Bulk Data",
  // meshio++ 17.3.0's six (labels follow EXPORT_EXTENSION's comment block; the
  // FE Mesh panel's picker gets the friendlier names from meshExportFormats.ts).
  tecplot: "Tecplot Binary",
  xplt: "FEBio Plot",
  marc_t19: "MSC Marc Post File",
  abaqus_fil: "Abaqus Results",
  ansys_rst: "Ansys MAPDL Results",
  lsdyna_d3plot: "LS-DYNA d3plot",
  nastran_op2: "Nastran OP2 Results",
};
