/**
 * Pure HTML/script builder for the Export Drawing Sheet settings panel
 * (`drawingSheetForm.ts`). Kept vscode-free so the real panel markup and its
 * client script can be driven by a browser harness (`test:webview` fixture)
 * instead of being replaced wholesale by the integration Test seam.
 */
import { NAMED_VIEW_NAMES } from "./viewDirections";
import { PAPER_SIZES } from "./drawingSheet";
import { DIMENSION_CORNERS } from "./sheetHoleDimensions";
import { canonicalViewNames, DEFAULT_SHEET_VIEWS, STANDARD_SCALE_LABELS, type SheetSettingsInput } from "./sheetSettings";

export interface DrawingSheetFormHtmlOptions {
  defaultTitle: string;
  /** Pre-fill (the last settings used in this session). */
  initial?: SheetSettingsInput;
  /** Layers to offer as per-view filter checkboxes (id + name). Absent/empty = no Layers fieldset. */
  layers?: Array<{ id: string; name: string }>;
  /** Faces selected in the 3D view, offered as the holes to dimension. */
  selectedFaces?: string[];
  /** The exploded views of the model. */
  explodedViews?: Array<{ name: string; steps: number }>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function drawingSheetFormHtml(opts: DrawingSheetFormHtmlOptions, nonce: string): string {
  const initial = opts.initial ?? {};
  const views = new Set(canonicalViewNames(initial.views ?? DEFAULT_SHEET_VIEWS));
  const formLayers = opts.layers ?? [];
  // Checked by default (the export default: every layer unless told
  // otherwise); an unchecked layer is excluded. `initial.layers` pre-fills
  // from the last session or a template.
  const checkedLayers = new Set(initial.layers ?? formLayers.map((l) => l.id));
  const scaleOptions = ["auto", ...STANDARD_SCALE_LABELS, "custom"];
  const initialScale = initial.scale === undefined ? "auto" : typeof initial.scale === "string" && scaleOptions.includes(initial.scale) ? initial.scale : "custom";
  const f = initial.fields ?? {};
  return /* html */ `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'" />
<title>Export Drawing Sheet</title>
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 12px 20px; max-width: 560px; }
  fieldset { border: 1px solid var(--vscode-widget-border, #444); border-radius: 4px; margin: 0 0 10px; padding: 6px 10px; }
  legend { opacity: 0.8; }
  label { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
  .grid { display: grid; grid-template-columns: 120px 1fr; gap: 4px 8px; align-items: center; }
  .views { display: flex; flex-wrap: wrap; gap: 2px 12px; }
  input[type=text], select { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); padding: 2px 4px; font: inherit; }
  .row { display: flex; gap: 8px; margin-top: 10px; }
  button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; padding: 4px 12px; cursor: pointer; font: inherit; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  #hatchNames { opacity: 0.8; max-height: 4.5em; overflow-y: auto; }
  #warn { color: var(--vscode-errorForeground); min-height: 1.2em; }
</style></head><body>
<fieldset><legend>Template</legend>
  <label><select id="template"><option value="">(none — current settings)</option></select></label>
</fieldset>
<fieldset><legend>Views</legend><div class="views">
  ${NAMED_VIEW_NAMES.map((v) => `<label><input type="checkbox" class="view" value="${esc(v)}" ${views.has(v) ? "checked" : ""}/> ${esc(v)}</label>`).join("")}
</div></fieldset>
${formLayers.length > 0 ? `<fieldset><legend>Layers</legend><div class="views">
  ${formLayers.map((l) => `<label title="${esc(l.id)}"><input type="checkbox" class="layer" value="${esc(l.id)}" ${checkedLayers.has(l.id) || checkedLayers.has(l.name) ? "checked" : ""}/> ${esc(l.name)}</label>`).join("")}
</div></fieldset>` : ""}
<fieldset><legend>Sheet</legend><div class="grid">
  <span>Projection</span><select id="projection"><option value="first" ${initial.projection !== "third" ? "selected" : ""}>First-angle (ISO)</option><option value="third" ${initial.projection === "third" ? "selected" : ""}>Third-angle (ASME)</option></select>
  <span>Paper</span><select id="paper">${PAPER_SIZES.map((p) => `<option value="${p}" ${(initial.paper ?? "fit") === p ? "selected" : ""}>${p === "fit" ? "Fit to views" : p}</option>`).join("")}</select>
  <span>Scale</span><span><select id="scale">${scaleOptions.map((s) => `<option value="${esc(s)}" ${s === initialScale ? "selected" : ""}>${s === "auto" ? "Auto (largest standard that fits)" : s === "custom" ? "Custom…" : s}</option>`).join("")}</select>
    <input id="scaleCustom" type="text" size="6" placeholder="e.g. 3:4" value="${initialScale === "custom" ? esc(String(initial.scale)) : ""}" /></span>
  <span>Format</span><select id="format"><option value="svg" ${initial.format !== "dxf" ? "selected" : ""}>SVG</option><option value="dxf" ${initial.format === "dxf" ? "selected" : ""}>DXF</option><option value="pdf" ${initial.format === "pdf" ? "selected" : ""}>PDF</option></select>
  <span>Section</span><select id="cutAxis"><option value="">None</option><option value="x">Across X</option><option value="y">Across Y</option><option value="z">Across Z</option></select>
  <span>· cut at</span><input id="cutAt" type="text" size="8" placeholder="0" title="Where the plane crosses that axis, in model units" />
  <span>· marked in</span><select id="cutView">${NAMED_VIEW_NAMES.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("")}</select>
  <span>· letter</span><input id="cutLabel" type="text" size="4" placeholder="A" />
  <span>Hole callouts</span><label><input id="holeCallouts" type="checkbox" ${initial.holeCallouts ? "checked" : ""}/> Centre marks and Ø callouts (B-rep sources)</label>
  <span>Hole dimensions</span><select id="holeDimensions">${["", "chain", "baseline", "coordinate"].map((f) => `<option value="${f}">${f === "" ? "None" : f === "chain" ? "Chain" : f === "baseline" ? "Baseline" : "Coordinate"}</option>`).join("")}</select>
  <span>· of holes</span><span><input id="dimHoles" type="text" size="18" placeholder="all, or face-7, face-9" />${opts.selectedFaces?.length ? ` <button id="dimSelected" title="Use the faces selected in the 3D view">Selected (${opts.selectedFaces.length})</button>` : ""}</span>
  <span>· read from</span><input id="dimFrom" type="text" list="dimCorners" placeholder="bottom-left, face-7 or x, y, z" />
  <datalist id="dimCorners">${DIMENSION_CORNERS.map((c) => `<option value="${c}"></option>`).join("")}</datalist>
  <span>· direction</span><select id="dimAlong"><option value="">Both</option><option value="horizontal">Horizontal</option><option value="vertical">Vertical</option><option value="row">Along the row</option></select>
  <span>Parts list</span><label><input id="partsList" type="checkbox" ${initial.partsList ? "checked" : ""}/> List the Parts and number one balloon each (B-rep sources)</label>
  <span>Balloon view</span><input id="balloonView" type="text" size="10" placeholder="exploded or first view" value="${esc(initial.balloonView ?? "")}" />
  <span>Exploded view</span><select id="exploded" ${opts.explodedViews?.length ? "" : 'disabled title="Plan and save one in the Assembly Steps panel first (B-rep sources)"'}><option value="">None</option>${(opts.explodedViews ?? []).map((v) => `<option value="${esc(v.name)}">${esc(v.name)}</option>`).join("")}</select>
  <span>· drawn in</span><select id="explodedIn">${NAMED_VIEW_NAMES.map((v) => `<option value="${esc(v)}" ${v === "iso-ftr" ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
  <span>· up to step</span><input id="explodedStep" type="text" size="6" placeholder="last" />
  <span>Part hatching</span><label><input id="partHatching" type="checkbox" ${initial.partHatching ? "checked" : ""}/> Hatch each cut Part differently (B-rep sources)</label>
  <span>Hatch patterns</span><span><input id="hatchFile" type="text" size="22" placeholder="none, or a .pat file" /> <button id="hatchPick">Browse…</button></span>
  <span>· pattern</span><span><input id="hatchUse" type="text" size="30" placeholder="ANSI31; Bush = ANSI33" title="One pattern for every cut, and others by Part or material, separated by semicolons. Empty: the first pattern of the file." /><div id="hatchNames"></div></span>
  <span>· scale</span><input id="hatchScale" type="text" size="6" placeholder="1" title="25.4 for a file in inches" />
</div></fieldset>
<fieldset><legend>Title block</legend><div class="grid">
  <span>Title</span><input id="title" type="text" value="${esc(initial.title ?? opts.defaultTitle)}" />
  <span>Drawn by</span><input id="author" type="text" value="${esc(f.author ?? "")}" />
  <span>Drawing no.</span><input id="drawingNumber" type="text" value="${esc(f.drawingNumber ?? "")}" />
  <span>Revision</span><input id="revision" type="text" value="${esc(f.revision ?? "")}" />
  <span>Material</span><input id="material" type="text" value="${esc(f.material ?? "")}" />
</div></fieldset>
<fieldset><legend>More sections, breaks &amp; details (optional, JSON)</legend>
  <div class="grid">
  <span>Named sections</span><textarea id="sections" rows="3" cols="40" placeholder='[{"id":"A-A","view":"front","origin":[0,0,0],"normal":[0,1,0]},{"id":"B-B","view":"top","points":[[0,0,0],[50,0,0],[50,0,20],[90,0,20]]}]'></textarea>
  <span>In-place cuts</span><textarea id="viewSections" rows="2" cols="40" placeholder='{"front":{"origin":[0,0,0],"normal":[0,1,0]}}'>${esc(initial.viewSections !== undefined ? JSON.stringify(initial.viewSections) : "")}</textarea>
  <span>Breaks in long parts</span><textarea id="breaks" rows="2" cols="40" placeholder='[{"axis":"x","from":500,"to":5500}]'>${esc(initial.breaks !== undefined ? JSON.stringify(initial.breaks) : "")}</textarea>
  <span>More hole dimensions</span><textarea id="dimMore" rows="2" cols="40" placeholder='[{"form":"chain","view":"top","holes":["face-7","face-9"],"from":"face-7","along":"row"}]'></textarea>
  <span>Detail callouts</span><textarea id="detailViews" rows="2" cols="40" placeholder='[{"label":"B","view":"front","center":[0,0],"radius":5,"magnification":2}]'>${esc(initial.detailViews !== undefined ? JSON.stringify(initial.detailViews) : "")}</textarea>
  </div>
</fieldset>
<div id="warn"></div>
<div class="row"><button id="export" class="primary">Export…</button><button id="save">Save as template…</button><button id="cancel">Cancel</button></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  let templates = [];
  function read() {
    const views = [...document.querySelectorAll(".view")].filter((c) => c.checked).map((c) => c.value);
    const scaleSel = $("scale").value;
    const scale = scaleSel === "auto" ? undefined : scaleSel === "custom" ? $("scaleCustom").value.trim() : scaleSel;
    const fields = {};
    for (const k of ["author", "drawingNumber", "revision", "material"]) { const v = $(k).value.trim(); if (v) fields[k] = v; }
    const layerBoxes = [...document.querySelectorAll(".layer")];
    // All checked = the default (every layer); only a real restriction is
    // returned, so templates and settings stay minimal.
    const layers = layerBoxes.length > 0 && layerBoxes.some((c) => !c.checked)
      ? layerBoxes.filter((c) => c.checked).map((c) => c.value)
      : undefined;
    const parseJson = (id, what) => {
      const raw = $(id).value.trim();
      if (!raw) return undefined;
      try {
        return JSON.parse(raw);
      } catch (e) {
        $("warn").textContent = what + " is not valid JSON.";
        return null;
      }
    };
    const moreSections = parseJson("sections", "Sections");
    if (moreSections === null) return undefined;
    const cut = readCut();
    if (!cut) { $("warn").textContent = "Cut at needs a number."; return undefined; }
    const sections = [...cut, ...(moreSections === undefined ? [] : [moreSections].flat())];
    const viewSections = parseJson("viewSections", "In-place cuts");
    if (viewSections === null) return undefined;
    const breaks = parseJson("breaks", "Breaks");
    if (breaks === null) return undefined;
    const detailViews = parseJson("detailViews", "Detail callouts");
    if (detailViews === null) return undefined;
    const more = parseJson("dimMore", "More hole dimensions");
    if (more === null) return undefined;
    const holeDimensions = [...(readDimensions() ?? []), ...(more === undefined ? [] : [more].flat())];
    const exploded = readExploded();
    return { views, projection: $("projection").value, paper: $("paper").value, scale, format: $("format").value, title: $("title").value.trim(), fields, layers, ...(sections.length > 0 ? { sections } : {}), viewSections, breaks, detailViews, ...($("holeCallouts").checked ? { holeCallouts: true } : {}), ...(holeDimensions.length > 0 ? { holeDimensions: holeDimensions.length === 1 ? holeDimensions[0] : holeDimensions } : {}), ...($("partsList").checked ? { partsList: true } : {}), ...($("balloonView").value.trim() ? { balloonView: $("balloonView").value.trim() } : {}), ...($("partHatching").checked ? { partHatching: true } : {}), ...(readHatches() ? { hatchPatterns: readHatches() } : {}), ...(Object.keys(exploded).length > 0 ? { exploded } : {}) };
  }
  // One exploded view has its own fields. A template may hold more of them: they stay as they are.
  let moreExploded = {};
  function readExploded() {
    const name = $("exploded").value, step = Number($("explodedStep").value.trim());
    return name ? { ...moreExploded, [$("explodedIn").value]: step > 0 ? { name, step } : name } : moreExploded;
  }
  function applyExploded(given) {
    const all = Object.entries(given), known = [...$("exploded").options].map((o) => o.value);
    const first = all.find(([, v]) => known.includes(v.name ?? v));
    moreExploded = Object.fromEntries(all.filter((e) => e !== first));
    const view = first ? first[0] : "";
    $("exploded").value = first ? first[1].name ?? first[1] : "";
    if ([...$("explodedIn").options].some((o) => o.value === view)) $("explodedIn").value = view;
    $("explodedStep").value = first && first[1].step ? String(first[1].step) : "";
  }
  // A view that is not on the sheet cannot show anything.
  const tickExploded = () => { if ($("exploded").value) document.querySelector('.view[value="' + $("explodedIn").value + '"]').checked = true; };
  // One straight section across an axis has its own fields; the others are JSON.
  function readCut() {
    const axis = $("cutAxis").value;
    if (!axis) return [];
    const at = Number($("cutAt").value.trim().replace(",", "."));
    if (!Number.isFinite(at)) return undefined;
    const along = (n) => ["x", "y", "z"].map((a) => (a === axis ? n : 0));
    const id = $("cutLabel").value.trim() || "A";
    return [{ id, view: $("cutView").value, origin: along(at), normal: along(1) }];
  }
  function applySections(given) {
    const all = [given].flat();
    const plain = (s) => s && Object.keys(s).every((k) => ["id", "view", "origin", "normal"].includes(k)) && Array.isArray(s.origin) && Array.isArray(s.normal) &&
      s.normal.filter((n) => n === 1).length === 1 && s.normal.filter((n) => n === 0).length === 2 && s.origin.every((n, i) => n === 0 || s.normal[i] === 1);
    const first = plain(all[0]) ? all[0] : undefined, rest = first ? all.slice(1) : all;
    const at = first ? first.normal.indexOf(1) : -1;
    $("cutAxis").value = first ? "xyz"[at] : "";
    $("cutAt").value = first && first.origin[at] !== 0 ? String(first.origin[at]) : "";
    if (first) $("cutView").value = first.view;
    $("cutLabel").value = first ? first.id : "";
    $("sections").value = rest.length > 0 ? JSON.stringify(rest) : "";
  }
  // "ANSI31; Bush = ANSI33": a name alone is for every other cut.
  function readHatches() {
    const file = $("hatchFile").value.trim();
    if (!file) return undefined;
    const use = {};
    for (const entry of $("hatchUse").value.split(";")) {
      const at = entry.lastIndexOf("=");
      const name = entry.slice(at + 1).trim();
      if (name) use[at < 0 ? "*" : entry.slice(0, at).trim() || "*"] = name;
    }
    const scale = $("hatchScale").value.trim();
    return { file, ...(scale ? { scale: Number(scale.replace(",", ".")) } : {}), ...(Object.keys(use).length > 0 ? { use } : {}) };
  }
  function applyHatches(h) {
    $("hatchFile").value = h ? h.file : "";
    $("hatchScale").value = h && h.scale !== undefined ? String(h.scale) : "";
    $("hatchUse").value = Object.entries((h && h.use) || {}).map(([who, name]) => (who === "*" ? name : who + " = " + name)).join("; ");
  }
  // One set of hole dimensions has its own fields; further sets are JSON.
  function readDimensions() {
    const form = $("holeDimensions").value;
    if (!form) return undefined;
    const holes = $("dimHoles").value.split(/[\\s,]+/).filter(Boolean);
    const from = $("dimFrom").value.trim();
    const point = from.split(/[\\s,]+/).map(Number);
    const set = {
      ...(holes.length > 0 ? { holes } : {}),
      ...(from ? { from: point.length === 3 && point.every(Number.isFinite) ? point : from } : {}),
      ...($("dimAlong").value ? { along: $("dimAlong").value } : {}),
    };
    return [Object.keys(set).length > 0 ? { form, ...set } : form];
  }
  function applyDimensions(given) {
    const sets = given === undefined || given === "" ? [] : [given].flat();
    // A set tied to one view has no field for it here, so it stays in the JSON.
    const first = typeof sets[0] === "string" ? { form: sets[0] } : sets[0] && !sets[0].view ? sets[0] : undefined;
    const rest = first ? sets.slice(1) : sets;
    $("holeDimensions").value = first ? first.form : "";
    $("dimHoles").value = (first && first.holes ? first.holes : []).join(", ");
    $("dimFrom").value = first && first.from !== undefined ? [first.from].flat().join(", ") : "";
    $("dimAlong").value = first && first.along && first.along !== "both" ? first.along : "";
    $("dimMore").value = rest.length > 0 ? JSON.stringify(rest) : "";
  }
  function apply(t) {
    if (t.views) for (const c of document.querySelectorAll(".view")) c.checked = t.views.includes(c.value);
    if (t.layers) for (const c of document.querySelectorAll(".layer")) c.checked = t.layers.includes(c.value);
    if (t.projection) $("projection").value = t.projection;
    if (t.paper) $("paper").value = t.paper;
    if (t.format) $("format").value = t.format;
    if (t.scale !== undefined) {
      const opts = [...$("scale").options].map((o) => o.value);
      if (opts.includes(String(t.scale))) $("scale").value = String(t.scale);
      else { $("scale").value = "custom"; $("scaleCustom").value = String(t.scale); }
    }
    if (t.holeDimensions !== undefined) applyDimensions(t.holeDimensions);
    if (t.hatchPatterns !== undefined) applyHatches(t.hatchPatterns);
    if (t.balloonView !== undefined) $("balloonView").value = t.balloonView;
    if (t.exploded !== undefined) applyExploded(t.exploded);
    for (const k of ["holeCallouts", "partsList", "partHatching"]) if (t[k] !== undefined) $(k).checked = t[k] === true;
    if (t.title) $("title").value = t.title;
    for (const k of ["author", "drawingNumber", "revision", "material"]) if (t.fields && t.fields[k] !== undefined) $(k).value = t.fields[k];
    if (t.sections !== undefined) applySections(t.sections);
    if (t.viewSections !== undefined) $("viewSections").value = typeof t.viewSections === "string" ? t.viewSections : JSON.stringify(t.viewSections);
    if (t.breaks !== undefined) $("breaks").value = typeof t.breaks === "string" ? t.breaks : JSON.stringify(t.breaks);
    if (t.detailViews !== undefined) $("detailViews").value = typeof t.detailViews === "string" ? t.detailViews : JSON.stringify(t.detailViews);
  }
  applyDimensions(${JSON.stringify(initial.holeDimensions ?? "").replace(/</g, "\\u003c")});
  applySections(${JSON.stringify(initial.sections ?? []).replace(/</g, "\\u003c")});
  applyExploded(${JSON.stringify(initial.exploded ?? {}).replace(/</g, "\\u003c")});
  $("exploded").addEventListener("change", tickExploded);
  $("explodedIn").addEventListener("change", tickExploded);
  applyHatches(${JSON.stringify(initial.hatchPatterns ?? null).replace(/</g, "\\u003c")});
  $("hatchPick").addEventListener("click", () => vscode.postMessage({ type: "pickHatchFile" }));
  if ($("dimSelected")) $("dimSelected").addEventListener("click", () => { $("dimHoles").value = ${JSON.stringify((opts.selectedFaces ?? []).join(", ")).replace(/</g, "\\u003c")}; });
  $("template").addEventListener("change", () => { const t = templates.find((x) => x.name === $("template").value); if (t) apply(t); });
  $("export").addEventListener("click", () => {
    const s = read();
    if (!s) return;
    if (s.views.length === 0) { $("warn").textContent = "Pick at least one view."; return; }
    vscode.postMessage({ type: "export", settings: s });
  });
  $("save").addEventListener("click", () => vscode.postMessage({ type: "saveTemplate", settings: read() }));
  $("cancel").addEventListener("click", () => vscode.postMessage({ type: "cancel" }));
  window.addEventListener("message", (e) => {
    if (e.data?.type === "hatchFile") {
      if (e.data.problem) { $("warn").textContent = e.data.problem; return; }
      $("warn").textContent = e.data.skipped.length > 0 ? "Not drawn: " + e.data.skipped.join("; ") + "." : "";
      $("hatchFile").value = e.data.file;
      $("hatchNames").textContent = e.data.names.join(", ");
      return;
    }
    if (e.data?.type !== "templates") return;
    templates = e.data.templates;
    const sel = $("template"); const keep = sel.value;
    sel.innerHTML = '<option value="">(none — current settings)</option>' + templates.map((t) => '<option value="' + t.name.replace(/"/g, "&quot;") + '">' + t.name.replace(/</g, "&lt;") + (t.readOnly ? " (built-in)" : "") + "</option>").join("");
    sel.value = keep;
  });
  vscode.postMessage({ type: "ready" });
</script></body></html>`;
}
