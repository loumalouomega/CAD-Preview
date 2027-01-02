import { TOOLBAR_ICONS } from "./toolbarIcons";
import { glyph } from "./uiGlyphs";

/** `<span>` wrapping a generated, currentColor-based toolbar icon (see toolbarIcons.ts). */
function icon(id: keyof typeof TOOLBAR_ICONS): string {
  return `<span class="toolbar-icon">${TOOLBAR_ICONS[id]}</span>`;
}

/**
 * The static webview body markup (menubar, side panels, 3D `#app` mount,
 * toolbar, view-controls, status). This is the single source of truth for the
 * viewer DOM: `provider.ts` wraps it with the nonce/CSP/`asWebviewUri` script +
 * style tags for the real extension, and the docs screenshot harness
 * (`scripts/screenshots/`) reuses it verbatim so generated screenshots can
 * never drift from the shipped UI.
 *
 * It is deliberately **`vscode`-free** — it depends only on `toolbarIcons.ts`
 * (also `vscode`-free) — so the Node/browser screenshot toolchain can import it
 * without pulling in the extension host.
 */
export function viewerBodyHtml(): string {
  return /* html */ `<div id="menubar">
    <div id="file-menu-wrap" class="tb-menu-wrap">
      <button id="file-menu" class="tb-menu" title="File menu" aria-haspopup="true" aria-expanded="false">${glyph("home")} File ${glyph("chevronDown")}</button>
      <div id="file-dropdown" class="tb-dropdown hidden" role="menu">
        <button id="menu-new" role="menuitem" title="Start an empty model you can build from scratch with the Edits panel — writes a new .brep file, then opens it">${icon("add")} New Blank Model…</button>
        <div class="tb-sep"></div>
        <button id="menu-open" role="menuitem" title="Open a CAD/mesh file">${icon("open")} Open…</button>
        <button id="menu-save" role="menuitem" title="Save parts/edits/mesh sidecars now">${icon("save")} Save</button>
        <button id="menu-saveas" role="menuitem" title="Export the model to a new file/format">${icon("saveAs")} Save As…</button>
        <button id="menu-export" role="menuitem" title="Export the model to a new file/format">${icon("export")} Export…</button>
        <button id="menu-save-preprocess" role="menuitem" title="Bundle the CAD file + edits/parts/mesh sidecars into a single .zip">${icon("save")} Save Preprocess…</button>
        <button id="menu-load-preprocess" role="menuitem" title="Restore a CAD file + its sidecars from a .zip and open it">${icon("open")} Load Preprocess…</button>
        <div class="tb-sep"></div>
        <button id="menu-import-svg" role="menuitem" title="Import an SVG file's paths as standalone sketch polylines (Vol/Surf mode → Extrude to build a solid)">${icon("open")} Import SVG…</button>
        <button id="menu-import-dxf" role="menuitem" title="Import a DXF file's entities as standalone sketch primitives (lines, arcs, circles, polylines, splines — pick in Vol/Surf/Line mode, extrude to build a solid)">${icon("open")} Import DXF…</button>
        <button id="menu-naca" role="menuitem" title="Insert a NACA four-digit airfoil section as two sketch splines (closing line for a blunt trailing edge) — pick in Line mode, extrude or loft to build a solid">${icon("add")} NACA Section…</button>
        <button id="menu-wing" role="menuitem" title="Loft a tapered wing from NACA section stations (span, chord, twist, dihedral, code) and name its skins as Parts">${icon("add")} Wing from Sections…</button>
        <button id="menu-report-issue" role="menuitem" title="Draft a redacted GitHub issue for the first edit that did not apply (opens a draft for review first)">${icon("export")} Report Issue…</button>
        <button id="menu-export-svg" role="menuitem" title="Export a 2D outline (silhouette) of the model as an SVG drawing — outline only, no hidden-line removal">${icon("export")} Export Silhouette SVG…</button>
        <button id="menu-export-dxf" role="menuitem" title="Export a 2D outline (silhouette) of the model as a DXF drawing — chained polylines (LWPOLYLINE with bulges for arcs) plus singletons as LINEs, outline only">${icon("export")} Export Silhouette DXF…</button>
        <button id="menu-export-drawing" role="menuitem" title="Export a 2D technical drawing — feature edges with hidden-line removal, occluded runs dashed">${icon("export")} Export Technical Drawing…</button>
        <button id="menu-export-sheet" role="menuitem" title="Export a drafting sheet — front, top, right and iso views at one shared scale, with a title block (first-angle projection)">${icon("export")} Export Drawing Sheet…</button>
      </div>
    </div>
    <button id="ribbon-toggle" class="tb-menu" type="button" aria-pressed="true" title="Hide the command ribbon (Edits panel and Ctrl+K still reach every command)">Ribbon ${glyph("chevronDown")}</button>
    <!-- Document chip: which file this is, its format, and whether it carries
         unsaved edits. Fed by the documentInfo message (nothing else carried the
         name, format or dirty state to the webview). Hidden until the first one
         arrives, so an unrouted file shows no empty pill. The dot is a role=img
         span, not a button, so it is not part of the icon-only aria audit but
         still needs its own accessible name.
         NB: no backticks in this comment - the whole function is one template
         literal and a backtick ends the string. -->
    <div id="doc-chip" hidden>
      <span id="doc-chip-dirty" class="ui-dot" role="img" aria-label="Edits not yet saved into the source file" title="Edits not yet saved into the source file" hidden></span>
      <span id="doc-chip-name"></span>
      <span id="doc-chip-format" class="ui-badge"></span>
      <span id="doc-chip-unsaved"></span>
    </div>
  </div>
  <!-- Ribbon command strip (roadmap Ribbon command strip). Only the skeleton is
       static; ribbonStrip.ts fills the tabs and groups from ribbon.ts so the
       strip is generated from the op catalog and cannot list a button without a
       form. The more-wrap is hidden until something overflows. -->
  <div id="ribbon" role="region" aria-label="Command ribbon">
    <div id="ribbon-tabbar">
      <div id="ribbon-tabs" role="tablist" aria-label="Ribbon tabs"></div>
      <!-- The Select menu sits here while the ribbon replaces the toolbar: what a
           click picks changes in the middle of modelling, on any tab. -->
      <div id="ribbon-quick"></div>
      <button id="ribbon-compact" type="button" aria-pressed="false" title="Hide the button labels (icons only)">Compact</button>
    </div>
    <div id="ribbon-row" role="tabpanel" aria-label="Commands">
      <div id="ribbon-groups"></div>
      <div id="ribbon-more-wrap" class="tb-menu-wrap" hidden>
        <button id="ribbon-more" class="tb-menu" type="button" title="More commands" aria-label="More commands" aria-haspopup="true" aria-expanded="false">More ${glyph("chevronRight")}</button>
        <div id="ribbon-more-dropdown" class="tb-dropdown hidden" role="menu"></div>
      </div>
    </div>
    <div id="ribbon-menus"></div>
  </div>
  <div id="layout">
    <div id="side">
      <div id="browser-panel" class="browser-section" hidden>
        <div id="browser-header" class="panel-header">
          <span class="panel-icon" aria-hidden="true">${glyph("folder")}</span>
          <span id="browser-title" class="panel-title">Browser</span>
          <input id="browser-filter" type="search" placeholder="Filter…" title="Filter the Browser by name" hidden>
          <button id="browser-search" class="panel-icon-btn" type="button" aria-expanded="false" title="Filter the Browser by name">${glyph("search")}</button>
          <button id="browser-expand-all" class="panel-icon-btn" type="button" title="Expand all groups">${glyph("chevronDown")}</button>
          <button id="browser-collapse-all" class="panel-icon-btn" type="button" title="Collapse all groups">${glyph("chevronRight")}</button>
        </div>
        <div id="browser-body"></div>
      </div>
      <div id="repair-panel" class="side-section" hidden>
        <div id="repair-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("wrench")}</span>
          <span id="repair-title" class="panel-title">Repair Mesh</span>
          <div id="repair-actions">
            <button id="repair-recheck" class="panel-icon-btn" type="button" title="Check the mesh again" aria-label="Check the mesh again">${glyph("rotateCcw")}</button>
          </div>
        </div>
        <div id="repair-body"></div>
      </div>
      <div id="tree-panel" class="side-section">
        <div id="tree-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("listTree")}</span>
          <span id="tree-title" class="panel-title">Components</span>
          <input id="tree-filter" type="search" placeholder="Filter…" title="Filter components by name" hidden>
          <button id="tree-search" class="panel-icon-btn" type="button" aria-expanded="false" title="Filter components by name">${glyph("search")}</button>
          <button id="tree-close" title="Close panel">${icon("close")}</button>
        </div>
        <div id="tree-body"></div>
      </div>
      <div id="parts-panel" class="side-section">
        <div id="parts-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("tag")}</span>
          <span id="parts-title" class="panel-title">Parts</span>
          <div id="parts-header-actions">
            <button id="parts-isolate" class="panel-icon-btn" title="Isolate the selected part (show only it)">${glyph("target")}</button>
            <button id="parts-copy-bom" class="panel-icon-btn" title="Copy the bill of materials (one row per part) as tab-separated text">${glyph("copy")}</button>
            <button id="parts-copy-holes" class="panel-icon-btn" title="Copy the hole table (one row per hole size and axis) as tab-separated text">${glyph("holes")}</button>
            <button id="parts-carry" class="panel-icon-btn" title="Carry Parts from the previous revision of this file…">${glyph("history")}</button>
            <button id="parts-new" class="panel-primary-btn" title="New part">${glyph("plus")} New</button>
          </div>
        </div>
        <div id="parts-revision" role="group" aria-label="Parts from the previous revision" hidden></div>
        <div id="parts-body"></div>
        <div id="poses-box" hidden>
          <label class="ui-field" title="Preview a named pose stored in the parts sidecar — display-only, never writes geometry or an edit op">
            <span>Named pose</span>
            <select id="pose-select" aria-label="Named pose preview"></select>
          </label>
        </div>
        <div id="joints-box" hidden>
          <label class="ui-field" title="Preview a stored checking-only kinematic joint — display-only, never writes geometry or an edit op">
            <span>Joint</span>
            <select id="joint-select" aria-label="Joint preview"></select>
          </label>
          <label class="ui-field" title="Scrub the chosen joint across its resolved limits (degrees for revolute, model units along the axis for slider)">
            <span>Value</span>
            <input id="joint-value" type="range" min="0" max="100" step="1" value="0" disabled aria-label="Joint parameter">
            <span id="joint-value-label">—</span>
          </label>
        </div>
      </div>
      <div id="simulation-panel" class="side-section">
        <div id="simulation-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("target")}</span>
          <span class="panel-title">Simulation</span>
        </div>
        <div id="pt-section">
          <div class="sim-actions">
            <button type="button" class="panel-primary-btn" id="sim-save" disabled>Save simulation</button>
            <div id="sim-status" role="status"></div>
          </div>
          <fieldset id="sim-fields" disabled>
            <label>Problem type<select id="pt-select"></select></label>
            <div id="pt-body" class="hidden">
              <div id="pt-header"></div>
              <div id="pt-parts"></div>
              <div id="pt-materials"></div>
              <div id="pt-assignments"></div>
              <div id="pt-collections"></div>
              <div id="pt-forms"></div>
              <div id="pt-output"></div>
              <div id="pt-restart"></div>
              <div id="pt-parallel"></div>
              <div id="pt-contact"></div>
              <div id="pt-stages"></div>
              <div id="pt-status"></div>
              <div id="pt-estimate"></div>
              <div id="pt-preflight"></div>
            </div>
          </fieldset>
        </div>
      </div>
      <div id="layers-panel" class="side-section">
        <div id="layers-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("layersDim")}</span>
          <span id="layers-title" class="panel-title">Layers</span>
          <div id="layers-header-actions">
            <button id="layers-new" class="panel-primary-btn" title="New layer">${glyph("plus")} New</button>
          </div>
        </div>
        <div id="layers-body"></div>
      </div>
      <div id="edits-panel" class="side-section">
        <div id="edits-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("sliders")}</span>
          <span id="edits-title" class="panel-title">Edits <span id="edits-count" title="Operations in the edit history"></span></span>
          <div id="edits-actions">
            <button id="edits-grid-toggle" type="button" aria-pressed="false" title="Show the op button grid (the ribbon covers it)">${glyph("shapes")}</button>
            <button id="edits-dock-toggle" type="button" aria-pressed="false" title="Dock the operation form over the viewport (top right)">${glyph("maximize")}</button>
            <button id="edits-undo" title="Undo last edit" disabled>${glyph("undo")}</button>
            <button id="edits-redo" title="Redo edit" disabled>${glyph("redo")}</button>
            <button id="edits-clear" title="Clear all edits" disabled>${glyph("trash")}</button>
          </div>
        </div>
        <div id="edits-scroll">
          <div id="variables-section">
            <div id="variables-header">
              <span id="variables-title">Variables</span>
              <button id="variables-add" title="New variable">${icon("add")} New</button>
            </div>
            <div id="variables-tools">
              <input id="variables-filter" type="text" placeholder="Filter" spellcheck="false" title="Filter variables by name, expression or comment">
              <button id="variables-import" title="Import variables from a CSV or JSON file (Name, Expression or Value, Unit, Comment) or a FreeCAD document, after a preview">Import…</button>
              <input id="variables-import-file" type="file" accept=".csv,.json,.FCStd,.fcstd,text/csv,application/json" aria-label="Import variables file" hidden>
              <button id="variables-export-csv" title="Export variables as CSV">CSV…</button>
              <button id="variables-export-json" title="Export variables as JSON">JSON…</button>
            </div>
            <div id="variables-import-preview" role="group" aria-label="Import preview" hidden>
              <ul id="variables-import-list"></ul>
              <button id="variables-import-confirm">Import</button>
              <button id="variables-import-cancel">Cancel</button>
            </div>
            <div id="variables-defer">
              <label title="On: each change applies when you leave its field. Off: changes wait for Apply."><input id="variables-live" type="checkbox" checked> Apply each change as you leave its field</label>
              <span id="variables-defer-actions" hidden>
                <button id="variables-apply" title="Apply every pending change in one step">Apply</button>
                <button id="variables-revert" title="Drop pending changes">Revert</button>
              </span>
            </div>
            <div id="variables-body"></div>
            <div id="variables-sweep">
              <div id="variables-sweep-row">
                <span id="variables-sweep-title">Sweep</span>
                <select id="variables-sweep-var" aria-label="Sweep variable"></select>
                <input id="variables-sweep-min" type="text" inputmode="decimal" size="4" placeholder="min" aria-label="Sweep min" />
                <input id="variables-sweep-max" type="text" inputmode="decimal" size="4" placeholder="max" aria-label="Sweep max" />
                <input id="variables-sweep-steps" type="text" inputmode="numeric" size="3" value="5" placeholder="steps" aria-label="Sweep steps" />
                <button id="variables-sweep-run" title="Run parametric variable sweep">Run</button>
                <button id="variables-sweep-cancel" title="Cancel running sweep" hidden>Cancel</button>
              </div>
              <div id="variables-sweep-actions" hidden>
                <button id="variables-sweep-csv" title="Copy sweep table as CSV">CSV</button>
                <button id="variables-sweep-tsv" title="Copy sweep table as TSV">TSV</button>
              </div>
              <div id="variables-sweep-output"></div>
            </div>
            <div id="model-params-title">Model parameters</div>
            <div id="model-params-body"></div>
          </div>
          <div id="edits-compose"></div>
          <div id="edits-body"></div>
        </div>
      </div>
      <div id="scad-panel" class="side-section" hidden>
        <div id="scad-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("pencil")}</span>
          <span id="scad-title" class="panel-title">Customizer</span>
          <div id="scad-header-actions">
            <button id="scad-apply" class="panel-primary-btn" title="Re-evaluate the .scad file with these parameter values (the source file itself is never modified)">${glyph("play")} Apply</button>
            <button id="scad-reset" class="panel-icon-btn" title="Clear all overrides back to the file's authored defaults">${glyph("rotateCcw")}</button>
          </div>
        </div>
        <div id="scad-body"></div>
        <div id="scad-status"></div>
      </div>
      <div id="meshing-panel" class="side-section">
        <div id="meshing-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("grid3")}</span>
          <span id="meshing-title" class="panel-title">FE Mesh</span>
          <!-- Element count of the generated mesh, in the header so it reads while
               the section is collapsed. Fed from the same place as the status bar's
               mesh stat; hidden until a mesh exists. -->
          <span id="meshing-header-stat" class="ui-num" hidden><span class="ui-dot ui-dot-ok" aria-hidden="true"></span><span id="meshing-header-stat-text"></span></span>
        </div>
        <div id="meshing-progress"></div>
        <!-- The action rows sit in the BODY, not the header: Generate is the panel's
             primary action and wants a full-width button, which a header cannot
             hold. meshingPanel.ts relocates #meshing-export-row below the Part
             sizes; every id is unchanged. -->
        <div id="meshing-body">
          <div id="meshing-actions">
            <button id="meshing-generate" class="panel-primary-btn" title="Generate mesh">${glyph("play")} Generate</button>
            <button id="meshing-cancel" class="panel-icon-btn" title="Cancel meshing job" aria-label="Cancel meshing job" disabled hidden>×</button>
            <button id="meshing-worst-toggle" class="panel-icon-btn" title="Highlight worst-quality elements" hidden>${icon("warning")}</button>
            <button id="meshing-links-toggle" class="panel-icon-btn" title="Show hanging-node constraint links (slave to master)" aria-pressed="false" hidden>${glyph("link")}</button>
            <button id="meshing-deviation" class="panel-icon-btn" title="Measure how far the mesh boundary deviates from the CAD surface (generates with the current options)">${glyph("gap")}</button>
            <button id="meshing-clear" class="panel-icon-btn" title="Clear generated mesh">${glyph("trash")}</button>
          </div>
          <div id="meshing-export-row">
            <select id="meshing-export-format" class="meshing-export-select" title="Export format"></select>
            <select id="meshing-export-unit" class="meshing-export-select" title="Export unit (geometric scale — mm is native, no conversion)"></select>
            <button id="meshing-export" title="Export mesh">${glyph("download")} Export</button>
            <label id="meshing-export-manifest-label" title="Also write &lt;output&gt;.handoff.json: source and edit fingerprints, options, unit, engine and kernel versions, and how each Part landed in the mesh (one extra meshing pass)"><input type="checkbox" id="meshing-export-manifest" /> Handoff manifest</label>
          </div>
        </div>
        <div id="meshing-status"></div>
        <div id="meshing-quality"></div>
      </div>
      <!-- Advanced: the read-only analysis sections and the two library
           sections, folded behind one collapsible group so the sidebar's top
           level holds only what EDITS the document (Components, Parts, Edits,
           FE Mesh). That is the split rule — a section that merely reports on
           the model, or pulls from a catalog, belongs in here.

           Each child keeps its own chevron and its own collapsedPanels id;
           this group simply adds one more. Nesting them is why the collapse
           CSS had to stop using "#side > .collapsed" (a direct-child
           selector) and key off ".side-section" instead — see viewer.css.

           NB: no backticks anywhere in here. This whole function body is one
           template literal, so a backtick in a comment ends the string and
           surfaces as a bare TS1005 pointing at an unrelated line. -->
      <div id="advanced-group" class="side-section collapsed">
        <div id="advanced-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="false" title="Expand section">${glyph("chevronDown")}</button>
          <span id="advanced-icon" class="panel-icon" aria-hidden="true">${glyph("layers")}</span>
          <span id="advanced-title" class="panel-title">Advanced</span>
          <span id="advanced-count" title="Sections available for this document"></span>
        </div>
        <div id="advanced-body">
      <div class="advanced-subhead">Analysis</div>
      <div id="mass-panel" class="side-section">
        <div id="mass-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("scale")}</span>
          <span id="mass-title" class="panel-title">Mass Properties</span>
          <button id="mass-refresh" title="Compute for the current selection, or the whole model if nothing is selected">${icon("generate")} Compute</button>
        </div>
        <div id="mass-body"></div>
      </div>
      <div id="clash-panel" class="side-section" hidden>
        <div id="clash-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("intersect")}</span>
          <span id="clash-title" class="panel-title">Clash</span>
          <button id="clash-check-all" title="Check every Part against every other in one call">Check all</button>
        </div>
        <div id="clash-body">
          <div id="clash-form">
            <select id="clash-a" title="First part"></select>
            <span id="clash-vs">vs</span>
            <select id="clash-b" title="Second part"></select>
            <button id="clash-check" title="Check the two selected Parts for overlap">Check</button>
          </div>
          <div id="clash-clearance-row">
            <label for="clash-clearance">Clearance</label>
            <input id="clash-clearance" type="text" inputmode="decimal" autocomplete="off" placeholder="off" title="Optional, in mm: also report the exact gap and nearest points for pairs that do not overlap, and whether it is within this distance. Leave empty for overlap-only results." />
            <span class="clash-unit">mm</span>
          </div>
          <div id="clash-interface-row">
            <label for="clash-interface-tolerance">Interfaces ≤</label>
            <input id="clash-interface-tolerance" type="text" inputmode="decimal" autocomplete="off" value="0.5" title="Face-to-face gap in mm for interface detection: coincident contacts plus near pairs up to this distance" />
            <span class="clash-unit">mm</span>
            <button id="clash-find-interfaces" title="Classify contact/interface face pairs between Parts: coincident-area, line, point-graze and near — read-only">Find interfaces</button>
          </div>
          <div id="clash-results"></div>
          <div id="clash-interfaces"></div>
        </div>
      </div>
      <div id="assembly-panel" class="side-section" hidden>
        <div id="assembly-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("takeOut")}</span>
          <span id="assembly-title" class="panel-title">Assembly Steps</span>
        </div>
        <div id="assembly-body">
          <div id="assembly-form">
            <label>Part
              <input id="assembly-part" type="text" list="assembly-parts" autocomplete="off" spellcheck="false" placeholder="Part, or solid-3" title="A Part, or the id of a solid that is in no Part" />
            </label>
            <button id="assembly-pick" type="button" title="Take the part selected in the view">From selection</button>
            <button id="assembly-check" type="button" title="Try to pull this part out in straight lines, and show what it hits">Can it come out?</button>
            <label>Stays in place
              <input id="assembly-base" type="text" list="assembly-parts" autocomplete="off" spellcheck="false" placeholder="largest part" title="The part that the others are taken off" />
            </label>
            <label>Ignore overlap (mm)
              <input id="assembly-allowance" type="text" inputmode="decimal" autocomplete="off" placeholder="0" title="For threads and press fits that are modelled as overlapping bodies" />
            </label>
            <button id="assembly-plan" type="button" title="Find the order in which the parts come off. The model is not changed.">Plan all steps</button>
            <datalist id="assembly-parts"></datalist>
          </div>
          <div id="assembly-state" role="status" hidden></div>
          <div id="assembly-answer"></div>
          <div id="assembly-player" hidden>
            <div id="assembly-slide">
              <input id="assembly-slider" type="range" min="0" max="1" step="0.02" value="0" title="Play the steps" aria-label="Play the steps" />
              <span id="assembly-progress"></span>
            </div>
            <div id="assembly-steps"></div>
            <div id="assembly-keep">
              <input id="assembly-name" type="text" autocomplete="off" spellcheck="false" maxlength="128" placeholder="Name of the view" aria-label="Name of the view" />
              <button id="assembly-save" type="button" title="Save these steps with the model, for the view and for drawing sheets">Save view</button>
            </div>
          </div>
          <button id="assembly-add" type="button" title="Add a step that moves the part named above">Add a step by hand</button>
          <div id="assembly-views"></div>
        </div>
      </div>
      <div id="rules-panel" class="side-section" hidden>
        <div id="rules-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("listChecks")}</span>
          <span id="rules-title" class="panel-title">Design Rules</span>
          <button id="rules-check" title="Measure every rule again on the model as it is now">Check</button>
        </div>
        <div id="rules-body">
          <div id="rules-state" role="status"></div>
          <div id="rules-list"></div>
          <div id="rules-form">
            <label>Measure
              <select id="rules-quantity" title="What the rule limits">
                <option value="gap">Gap</option>
                <option value="distance">Distance</option>
                <option value="mass">Mass</option>
                <option value="volume">Volume</option>
              </select>
            </label>
            <label>First
              <input id="rules-a" type="text" list="rules-parts" autocomplete="off" spellcheck="false" placeholder="Part, or face-3" title="A Part, or the id of a solid, face, edge or point. Mass and volume of the whole model when empty." />
            </label>
            <label id="rules-b-row">Second
              <input id="rules-b" type="text" list="rules-parts" autocomplete="off" spellcheck="false" placeholder="Part, or face-7" title="The other Part or entity" />
            </label>
            <button id="rules-pick" type="button" title="Take the one or two entities selected in the view">From selection</button>
            <datalist id="rules-parts"></datalist>
            <label>At least
              <input id="rules-min" type="text" inputmode="decimal" autocomplete="off" placeholder="no limit" title="Lowest value allowed, in mm, mm³ or g" />
            </label>
            <label>At most
              <input id="rules-max" type="text" inputmode="decimal" autocomplete="off" placeholder="no limit" title="Highest value allowed, in mm, mm³ or g" />
            </label>
            <label>Name
              <input id="rules-name" type="text" autocomplete="off" spellcheck="false" maxlength="128" placeholder="optional" title="Saving under the name of an existing rule replaces it" />
            </label>
            <div id="rules-buttons">
              <button id="rules-save" type="button" title="Save these limits with the model and check them after each edit">Save rule</button>
              <button id="rules-analyse" type="button" title="How much this measurement varies with the tolerances of the variables. Limits are optional.">Analyse tolerances</button>
            </div>
          </div>
          <div id="rules-analysis"></div>
        </div>
      </div>
      <div id="brep-health-panel" class="side-section" hidden>
        <div id="brep-health-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("cube")}</span>
          <span id="brep-health-title" class="panel-title">B-rep Health</span>
          <div id="brep-health-actions">
            <button id="brep-health-check" title="Read-only diagnostic: run OCCT's validity checker (BRepCheck) on the edited model and list every flagged solid, shell, face and edge — repairs nothing">${icon("generate")} Check</button>
            <button id="brep-health-rebuild" title="Rebuild this B-rep as a new valid solid: tessellate it, heal the skin with fTetWild, refit it with meshio++ fitCad and save a brand-new STEP file — the source is never overwritten. Honest limitation: fTetWild re-triangulates without the source face boundaries, so the result is mostly faceted triangles + freeform B-splines, not analytic faces">${icon("fitCad")} Rebuild valid solid…</button>
            <label id="brep-health-selfx-label" title="Also run the sampled self-intersection check over the viewer-tolerance tessellation (meshio++ exact triangle-triangle tests): reports same-solid face pairs that cross, with cross-solid interference and coplanar contacts excluded. Sampled, never proof of absence."><input type="checkbox" id="brep-health-selfx"> Self-intersection</label>
          </div>
        </div>
        <div id="brep-health-body"></div>
      </div>
      <div id="small-features-panel" class="side-section" hidden>
        <div id="small-features-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("search")}</span>
          <span id="small-features-title" class="panel-title">Small features</span>
          <div id="small-features-actions">
            <label id="small-features-size-label" title="Requested mesh size for ranking (model units); leave empty to use bbox diagonal / 20"><input id="small-features-size" type="text" inputmode="decimal" autocomplete="off" placeholder="auto" size="4" /></label>
            <button id="small-features-check" title="Read-only report: rank small holes/cylinders, torus fillets, small faces and short edges against the requested size — repairs/removes nothing">${icon("generate")} Find</button>
          </div>
        </div>
        <div id="small-features-body"></div>
      </div>
      <div id="feature-sizes-panel" class="side-section" hidden>
        <div id="feature-sizes-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("activity")}</span>
          <span id="feature-sizes-title" class="panel-title">Feature sizes</span>
          <div id="feature-sizes-actions">
            <select id="feature-sizes-entity" title="What to measure" aria-label="What to measure"><option value="edge">Edges</option><option value="face">Faces</option><option value="solid">Solids</option></select>
            <button id="feature-sizes-show" title="Chart how large the edges, faces or solids are, before choosing a mesh size — changes nothing">${icon("generate")} Show</button>
          </div>
        </div>
        <div id="feature-sizes-body"></div>
      </div>
      <div id="mesh-health-panel" class="side-section" hidden>
        <div id="mesh-health-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("activity")}</span>
          <span id="mesh-health-title" class="panel-title">Mesh Health</span>
          <div id="mesh-health-actions">
            <label id="mesh-health-decimate-label" title="If the mesh exceeds the 50000-triangle ceiling, coarsen it first (mmgs surface remeshing with a Hausdorff bound, target ~1000 triangles) and check the coarsened mesh — the report says so, never silently"><input type="checkbox" id="mesh-health-decimate"> Auto-decimate</label>
            <label id="mesh-health-merge-label" title="When promoting, build one planar face per near-coplanar facet instead of one per triangle — far faster on a faceted CAD-like mesh (a 19 200-triangle cube: 50 s → about 1 s). Curved patches that are not flat stay per-triangle, so this never flattens a curved surface"><input type="checkbox" id="mesh-health-merge"> Merge facets</label>
            <button id="mesh-health-check" title="Read-only diagnostic: checks whether this mesh could be closed into a valid B-rep solid, and at what tolerance/cost — does not promote or change anything">${icon("generate")} Check Healability</button>
            <button id="mesh-health-promote" title="Sew this mesh into a solid and save it as a brand-new STEP/IGES/BREP file — the original mesh file is left untouched" disabled>${icon("export")} Promote to B-rep…</button>
            <button id="mesh-health-fit" title="Segment this mesh's surface, replace its patches with exact analytic faces (planes, spheres, cylinders, fillets…) and save the result as a brand-new STEP file — needs a closed, consistently wound mesh; the original mesh file is left untouched" disabled>${icon("fitCad")} Fit to CAD…</button>
            <button id="mesh-health-repair" title="Tetrahedralize this mesh with fTetWild and save its watertight boundary as a brand-new STL file — for a component that would not close above; the original mesh file is left untouched" disabled>Repair (robust)…</button>
          </div>
        </div>
        <div id="mesh-health-body"></div>
      </div>
      <div id="surface-tools-panel" class="side-section" hidden>
        <div id="surface-tools-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("layers")}</span>
          <span id="surface-tools-title" class="panel-title">Surface Tools</span>
        </div>
        <div id="surface-tools-body">
          <div class="surface-tool">
            <div class="surface-tool-title">Project a mesh onto this model</div>
            <div class="surface-tool-hint">Snaps a surface mesh that carries cad:face (a mesh_cad_surface .msh/.vtk/.vtu) onto this STEP/IGES file's exact faces and writes a new mesh. Reads the file as saved — pending edits are not baked.</div>
            <label class="ui-field">Max distance (mm) <input id="surface-project-maxdist" type="number" min="0" step="any" placeholder="no limit" title="A point farther than this from its face stays where it is; empty is no limit"></label>
            <button id="surface-project" title="Pick a surface mesh, then a new file to write the snapped mesh to — neither input is overwritten">Project mesh…</button>
          </div>
          <div class="surface-tool">
            <div class="surface-tool-title">Grow prism layers</div>
            <div class="surface-tool-hint">Meshes this model's exact surface, grows wedge layers over it and writes a new .vtu/.vtk/.msh (layers plus the base skin and outer cap; the interior is not meshed). Not the Gmsh Part boundary layer.</div>
            <label class="ui-field">Surface size (mm) <input id="surface-prism-size" type="number" min="0" step="any" value="1" title="Edge length of the surface the layers grow from"></label>
            <label class="ui-field">First height (mm) <input id="surface-prism-height" type="number" min="0" step="any" value="0.1" title="Thickness of the first layer"></label>
            <label class="ui-field">Layers <input id="surface-prism-layers" type="number" min="1" max="1000" step="1" value="3"></label>
            <label class="ui-field">Growth ratio <input id="surface-prism-growth" type="number" min="1" max="10" step="any" value="1.2" title="Each layer's thickness over the one before"></label>
            <label class="ui-field"><input id="surface-prism-reverse" type="checkbox"> Grow inward</label>
            <button id="surface-prism" title="Choose a new file to write the layered mesh to — the CAD file is never overwritten">Grow layers…</button>
          </div>
          <div id="surface-tools-result"></div>
        </div>
      </div>
      <div id="region-fit-panel" class="side-section" hidden>
        <div id="region-fit-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("crosshair")}</span>
          <span id="region-fit-title" class="panel-title">Region fit</span>
          <div id="region-fit-actions">
            <button id="region-fit-pick" title="Pick a point on the mesh to grow a region and fit a plane/cylinder/sphere">${icon("point")} Pick seed</button>
            <button id="region-fit-save-plane" title="Save the fitted plane as a construction plane" disabled>${icon("save")} Save plane</button>
            <button id="region-fit-add-cylinder" title="Add the fitted cylinder as a new body" disabled>${icon("add")} Add cylinder</button>
            <button id="region-fit-add-sphere" title="Add the fitted sphere as a new body" disabled>${icon("add")} Add sphere</button>
          </div>
        </div>
        <div id="region-fit-body"></div>
      </div>
      <div id="primitives-panel" class="side-section" hidden>
        <div id="primitives-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("shapes")}</span>
          <span id="primitives-title" class="panel-title">Primitives</span>
          <div id="primitives-actions">
            <button id="primitives-recognize" title="Read-only diagnostic: classify each solid as a box/sphere/cylinder/cone/torus with a fit residual — emits nothing, changes nothing">${icon("generate")} Recognize</button>
            <button id="primitives-apply" title="Push the recognized primitives as parametric creation ops (one per solid, dimensions bound to named variables) onto the edit history — undoable, removable op-by-op" disabled>${icon("add")} Apply as edits</button>
            <button id="primitives-export" title="Write the recognized primitives as a brand-new STEP/IGES/BREP file — the original file is left untouched" disabled>${icon("export")} Export…</button>
            <button id="primitives-save-macro" title="Save the recognized primitives as a reusable parameterized macro" disabled>${icon("save")} Save macro…</button>
          </div>
        </div>
        <div id="primitives-body"></div>
      </div>
      <div id="passages-panel" class="side-section" hidden>
        <div id="passages-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("gap")}</span>
          <span id="passages-title" class="panel-title">Passages</span>
          <div id="passages-actions">
            <label id="passages-cells-label" title="Cells wanted across a passage">cells <input id="passages-cells" type="text" inputmode="decimal" value="3" size="2" /></label>
            <button id="passages-analyze" title="Read-only preflight: measure annular gaps between coaxial cylinders and slots between facing planes, and compare each width with the mesh size requested there">${icon("generate")} Analyze</button>
          </div>
        </div>
        <div id="passages-body"></div>
      </div>
      <div id="printability-panel" class="side-section" hidden>
        <div id="printability-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("layersDim")}</span>
          <span id="printability-title" class="panel-title">Printability</span>
          <div id="printability-actions">
            <button id="printability-check" title="Measure overhang area, sampled wall thickness and build-plate fit. Facts only: no pass/fail verdict, and the rules it cannot measure are listed as not checked">${icon("generate")} Check</button>
            <button id="printability-clear" title="Remove the overhang colouring from the view">Clear</button>
          </div>
        </div>
        <div id="printability-options">
          <label title="Build direction: the face pointing away from the plate. The overhang colouring shows this direction">up <select id="printability-up"><option>+Z</option><option>-Z</option><option>+Y</option><option>-Y</option><option>+X</option><option>-X</option></select></label>
          <label title="Largest overhang angle from vertical (degrees); blank uses the process limit, else 45">limit° <input id="printability-limit" type="text" inputmode="decimal" size="3" placeholder="45" /></label>
          <label title="Bundled starter limits (a typical design-guide figure, not a standard); each row names its source">process <select id="printability-process"><option value="">none</option><option value="fdm">FDM</option><option value="sla">SLA</option><option value="sls">SLS</option><option value="mjf">MJF</option></select></label>
          <label title="Bundled build plate sizes">plate <select id="printability-plate"><option value="">none</option><option value="ender-3">Ender-3</option><option value="prusa-mk4">Prusa MK4</option><option value="bambu-x1">Bambu X1</option><option value="form-3">Form 3</option></select></label>
          <label title="Colour triangles by inward ray-cast wall thickness"><input id="printability-heatmap" type="checkbox" /> Show heatmap</label>
        </div>
        <div id="printability-heatmap-legend" class="heatmap-legend" hidden>
          <span class="heatmap-legend-bar"></span>
          <span id="printability-heatmap-range" class="heatmap-legend-range"></span>
        </div>
        <div id="printability-body"></div>
      </div>
      <div id="draft-panel" class="side-section" hidden>
        <div id="draft-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("layersDim")}</span>
          <span id="draft-title" class="panel-title">Draft</span>
          <div id="draft-actions">
            <button id="draft-check" title="Measure draft and undercuts along the pull direction. Facts only: no pass/fail verdict; undercuts are sampled">${icon("generate")} Check</button>
            <button id="draft-clear" title="Remove the draft colouring from the view">Clear</button>
          </div>
        </div>
        <div id="draft-options">
          <label title="Pull direction: the way the tool leaves the part. The colouring shows draft along this direction">pull <select id="draft-pull"><option>+Z</option><option>-Z</option><option>+Y</option><option>-Y</option><option>+X</option><option>-X</option></select></label>
          <label title="A wall with less draft than this (degrees) is listed; blank uses 1">min° <input id="draft-min" type="text" inputmode="decimal" size="3" placeholder="1" /></label>
          <label title="Judge each face against its own release side (+pull or -pull), as for a mould parted at the silhouette"><input id="draft-two-sided" type="checkbox" /> two-sided</label>
          <label title="Colour triangles by signed draft angle"><input id="draft-heatmap" type="checkbox" /> Show heatmap</label>
        </div>
        <div id="draft-heatmap-legend" class="heatmap-legend" hidden>
          <span class="heatmap-legend-bar"></span>
          <span id="draft-heatmap-range" class="heatmap-legend-range"></span>
        </div>
        <div id="draft-body"></div>
      </div>
      <div id="curvature-panel" class="side-section" hidden>
        <div id="curvature-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("target")}</span>
          <span id="curvature-title" class="panel-title">Curvature</span>
          <div id="curvature-actions">
            <button id="curvature-check" title="Measure per-vertex principal curvatures and per-face minimum radius. Facts only; signs follow each surface's own orientation">${icon("generate")} Check</button>
            <button id="curvature-clear" title="Remove the curvature colouring from the view">Clear</button>
          </div>
        </div>
        <div id="curvature-options">
          <label title="Curvature field shown as the colour overlay (undefined vertices are uncoloured)">field <select id="curvature-field"><option value="gaussian">Gaussian</option><option value="mean">Mean</option><option value="max">Max principal</option><option value="min">Min principal</option></select></label>
          <label title="Show UV iso-parameter lines sampled on each face"><input id="curvature-iso" type="checkbox" /> iso-lines</label>
        </div>
        <div id="curvature-body"></div>
      </div>
      <div id="sketch-panel" class="side-section" hidden>
        <div id="sketch-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("link")}</span>
          <span id="sketch-title" class="panel-title">Sketch</span>
          <div id="sketch-actions">
            <select id="sketch-end" title="Which end of the selected target curve to trim or extend" aria-label="Trim or extend the start or end of the target curve">
              <option value="start">Start</option>
              <option value="end">End</option>
            </select>
            <button id="sketch-trim" title="Trim the chosen end of the first-selected sketch line/arc to its nearest interior intersection with the other selected cutter curves (Line mode). Updates the target op's numeric fields.">Trim</button>
            <button id="sketch-extend" title="Extend the chosen end of the first-selected sketch line/arc to its nearest intersection with the other selected cutter curves beyond that end (Line mode). Updates the target op's numeric fields.">Extend</button>
            <button id="sketch-solve" title="Solve the sketch constraints (PlaneGCS). A clean solve writes the numbers back into the ops; conflicts are named and nothing is written.">Solve</button>
          </div>
        </div>
        <div id="sketch-draw-row">
          <label class="ui-field" title="Click-to-place sketch entities on the chosen plane: Point, Line, Circle or Rectangle (inferred constraints snap to existing points and near-horizontal/vertical axes); Drag point moves an existing sketch vertex in the viewport with a local preview and one solver commit on release">
            <span>Tool</span>
            <select id="sketch-draw-tool" aria-label="Sketch drawing tool">
              <option value="none">Off</option>
              <option value="drag">Drag point</option>
              <option value="point">Point</option>
              <option value="line">Line</option>
              <option value="circle">Circle</option>
              <option value="rectangle">Rectangle</option>
              <option value="threePointArc">3-Pt Arc</option>
              <option value="arc">Arc (C-S-E)</option>
              <option value="spline">Spline</option>
            </select>
          </label>
          <label class="ui-field" title="Plane the click-to-place tool and reference underlay use: world XY or a saved construction plane">
            <span>Plane</span>
            <select id="sketch-plane" aria-label="Sketch plane">
              <option value="xy">World XY</option>
            </select>
          </label>
        </div>
        <div id="sketch-face-row">
          <button id="sketch-edge" title="Add the selected straight or round edges of the model to the sketch as guide curves. Dimensions to them hold when the model changes.">Use edge</button>
          <button id="sketch-face" title="Redraw the selected flat face as lines, arcs and circles that you can change">From face</button>
          <label class="ui-field" title="Add the lengths, radii and positions as variables. Without them the curves keep only how they join and line up."><input id="sketch-face-dims" type="checkbox" checked /> With dimensions</label>
        </div>
        <div id="sketch-underlay-row">
          <button id="sketch-underlay-load" title="Choose a reference image (PNG/JPEG/WebP/SVG) to trace on the sketch plane — display-only, session-only">Reference image…</button>
          <button id="sketch-underlay-clear" title="Remove the reference image from the view" disabled>Clear image</button>
          <label class="ui-field" title="Reference image width on the sketch plane in model mm (calibration); height follows the image aspect ratio">
            <span>Width mm</span>
            <input id="sketch-underlay-width" type="text" inputmode="decimal" size="5" value="100" />
          </label>
          <label class="ui-field" title="Reference image centre offset along the sketch plane U axis in model mm">
            <span>U</span>
            <input id="sketch-underlay-u" type="text" inputmode="decimal" size="4" value="0" />
          </label>
          <label class="ui-field" title="Reference image centre offset along the sketch plane V axis in model mm">
            <span>V</span>
            <input id="sketch-underlay-v" type="text" inputmode="decimal" size="4" value="0" />
          </label>
          <label class="ui-field" title="Reference image opacity (0.05–1)">
            <span>Opacity</span>
            <input id="sketch-underlay-opacity" type="range" min="0.05" max="1" step="0.05" value="0.5" />
          </label>
        </div>
        <div id="sketch-underlay-status"></div>
        <div id="sketch-dim-row">
          <input id="sketch-dim-value" type="text" placeholder="value / expr" size="9" title="Dimension value (model mm, or degrees for angle) or an expression over document variables" aria-label="Dimension value or expression" />
          <input id="sketch-dim-variable" type="text" placeholder="variable (auto)" size="8" title="Document variable to create/update for this dimension; empty = next free D1, D2, …" aria-label="Dimension variable name" />
          <button id="sketch-dimension" title="Add a driving dimension over the selected sketch geometry, create/update its document variable and solve (one line = length, arc/circle = radius, two lines = angle, a line and an arc/circle = distance from its centre)">Dimension</button>
        </div>
        <div id="sketch-corner-row">
          <select id="sketch-corner-mode" title="Corner treatment for the two selected adjacent sketch edges" aria-label="Corner fillet or chamfer mode">
            <option value="fillet">Fillet</option>
            <option value="chamfer">Chamfer</option>
          </select>
          <input id="sketch-corner-size" type="text" inputmode="decimal" placeholder="size mm" size="6" value="2" title="Fillet radius or chamfer distance in model mm" aria-label="Corner fillet radius or chamfer distance" />
          <button id="sketch-corner-apply" title="Apply a fillet arc or chamfer bevel to the corner between the two selected adjacent sketch edges (Line mode)">Corner</button>
        </div>
        <div id="sketch-body"></div>
      </div>
      <div id="sheet-panel" class="side-section" hidden>
        <div id="sheet-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("layersDim")}</span>
          <span id="sheet-title" class="panel-title">Sheet metal</span>
          <div id="sheet-actions">
            <button id="sheet-check" title="Detect the bends of this folded part and develop its flat pattern at your K-factor">${icon("generate")} Check</button>
            <button id="sheet-clear" title="Remove the flat-pattern preview">Clear</button>
          </div>
        </div>
        <div id="sheet-options">
          <label title="Bend-allowance K factor (0 to 1): each bend strip is (r + K·t) per radian wide. The flat length is exact for your K, not detected from the part">K <input id="sheet-k" type="text" inputmode="decimal" size="4" value="0.5" /></label>
        </div>
        <div id="sheet-body"></div>
      </div>
      <div id="symmetry-panel" class="side-section" hidden>
        <div id="symmetry-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("scale")}</span>
          <span id="symmetry-title" class="panel-title">Symmetry</span>
          <div id="symmetry-actions">
            <button id="symmetry-check" title="Test the three principal planes through the centre of mass by reflection">Check</button>
            <button id="symmetry-clear" title="Clear the symmetry results">Clear</button>
          </div>
        </div>
        <div id="symmetry-body"></div>
      </div>
      <div class="advanced-subhead">Library</div>
      <div id="macros-panel" class="side-section">
        <div id="macros-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("braces")}</span>
          <span id="macros-title" class="panel-title">Macros</span>
          <button id="macros-save" title="Save the current edit history as a reusable, parameterized macro">${icon("save")} Save current</button>
        </div>
        <div id="macros-body"></div>
      </div>
      <div id="standard-parts-panel" class="side-section">
        <div id="standard-parts-header" class="panel-header">
          <button class="panel-chevron" type="button" aria-expanded="true" title="Collapse section">${glyph("chevronDown")}</button>
          <span class="panel-icon" aria-hidden="true">${glyph("package")}</span>
          <span id="standard-parts-title" class="panel-title">Standard Parts</span>
        </div>
        <div id="standard-parts-search-row">
          <input id="standard-parts-query" type="search" placeholder="Search step.parts…" title="Search the step.parts catalog (e.g. &quot;M6 hex bolt&quot;)">
          <button id="standard-parts-search-btn" title="Search">Search</button>
        </div>
        <div id="standard-parts-body"></div>
        <div id="standard-parts-status"></div>
      </div>
        </div>
      </div>
    </div>
    <!-- Sidebar resize handle. A real <button role="separator"> inside #side
         (not a sibling divider): it is keyboard-operable (ArrowLeft/Right
         step, Home/End jump) and its hit zone is #side's own edge, so it
         tracks the width it changes. Wired by src/webview/sidebarResizer.ts. -->
    <button id="sidebar-resize" type="button" role="separator" title="Drag or press ArrowLeft/ArrowRight to resize the sidebar"></button>
    <div id="app">
      <canvas id="markup-canvas"></canvas>
      <div id="entity-labels-layer" class="entity-labels-layer hidden" aria-hidden="true"></div>
      <!-- Docked operation form (Edits panel toggle). Empty and invisible until the
           panel moves its parameter form here; CSS hides it while it has no child. -->
      <div id="form-dock" aria-label="Operation form"></div>
      <!-- Geometry display mode legend: one swatch per primitive kind the mode
           draws. Shown only in that mode (main.ts applyDisplayMode). -->
      <div id="geometry-legend" hidden aria-label="Geometry legend">
        <span><i class="gl-point"></i>Points</span>
        <span><i class="gl-edge"></i>Edges</span>
        <span><i class="gl-face"></i>Faces</span>
        <span><i class="gl-solid"></i>Solids</span>
      </div>
      <!-- Split-view pane separators — pure visual dividers over the single
           WebGL canvas (pointer-events:none), shown only while a 2×2 layout
           is active. Below the markup canvas so annotations draw over them. -->
      <div id="pane-divider-v" class="pane-divider hidden"></div>
      <div id="pane-divider-h" class="pane-divider hidden"></div>
      <!-- Hover "teach" tooltip: the entity id under the cursor and which ops
           MENTION it. Cursor-anchored, so it lives inside #app (whose box the
           canvas shares) and is pointer-events:none — it must never eat a
           click meant for the geometry beneath it. -->
      <div id="hover-tip" class="hidden"></div>
      <!-- Inspector card: analytic classification of the SELECTED entity.
           Selection-driven rather than hover-driven because it costs a host
           round trip, and getEntityFacts has no shape cache — every call
           re-reads the source bytes and replays the whole op list. -->
      <div id="inspector-card" class="hidden"></div>
      <!-- Selection-groups context menu: right-click an entity to select
           everything like it. Reuses the query-filter predicates rather than
           inventing a second vocabulary; the clicked entity supplies the
           argument the filter form would make you type. -->
      <div id="context-menu" class="tb-dropdown hidden" role="menu"></div>
    </div>
  </div>
  <!-- Full-width status bar. Kernel readiness on the left (under the sidebar's
       width), then the facts about the loaded document — counts, FE-mesh stats and
       the live cursor position — never verdicts, so nothing here is coloured
       good/bad. A sibling of #layout, not inside #app, so it never overlaps the
       canvas; the webview tests hide the whole bar for every exact-pixel comparison
       (setPanelHidden), because the cursor readout is live, pointer-driven text.
       Each fact span collapses when empty. Kernel state is INFERRED from calls, not
       read from a flag: a mesh-only document legitimately reads "Kernels idle". -->
  <!-- Lower command bar: type an edit command (name + optional JSON body, with
       $sel for the current selection). A body-level sibling above the status
       bar, outside #app, so the canvas shrinks by its height and element-scoped
       pixel comparisons never see it. Its message line is the only text it adds
       at rest. -->
  <div id="cmdbar" role="search">
    <span class="cmdbar-prompt" aria-hidden="true">&gt;</span>
    <input id="cmdbar-input" type="text" spellcheck="false" autocomplete="off" aria-label="Command line" placeholder="Command, e.g. addBox {&quot;center&quot;:[0,0,0],&quot;size&quot;:[10,10,10]}   (Tab completes, Enter runs)" />
    <span id="cmdbar-message" class="ui-num" role="status" aria-live="polite"></span>
  </div>
  <div id="statusbar">
    <span id="kernel-status" data-tone="idle" title="Which WebAssembly kernels this session has used. They load lazily on first use, so a document that never needs one shows it as idle.">
      <span id="kernel-status-dot" class="ui-dot" aria-hidden="true"></span>
      <span id="kernel-status-text" class="ui-num">Kernels idle</span>
    </span>
    <span id="vc-count-entities" class="ui-num" title="Faces, edges and points in the loaded model"></span>
    <span id="vc-count-mesh" class="ui-num" title="Generated FE mesh: nodes, elements and the worst element quality (minSICN)" hidden></span>
    <span id="vc-cursor" class="ui-num" title="Cursor position on the model, in the current display unit"></span>
  </div>
  <div id="toolbar">
    <button id="fit" title="Fit to view">${glyph("maximize")} Fit</button>
    <button id="tree-toggle" title="Toggle component tree" style="display:none">${glyph("gitFork")} Tree</button>
    <button id="meshing-toggle" title="Toggle FE mesh overlay">${glyph("grid3")} FE Mesh</button>
    <span class="tb-div" aria-hidden="true"></span>
    <div class="tb-menu-wrap">
      <button id="view-menu" class="tb-menu" title="View options" aria-haspopup="true" aria-expanded="false">${glyph("eye")} View ${glyph("chevronDown")}</button>
      <div id="view-dropdown" class="tb-dropdown hidden" role="menu">
        <details class="tb-fold" data-fold="navigate">
          <summary>Navigate</summary>
          <button id="browser-toggle" role="menuitemcheckbox" aria-checked="false" title="Show the Browser in the sidebar: one tree over bodies, features, Parts, layers, named views and construction planes">${glyph("folder")} Browser</button>
          <div id="bookmark-group" title="Saved view bookmarks — named inspection viewpoints for this document">
            <button id="bookmark-save" role="menuitem" title="Save the current camera, display mode and clip plane as a named bookmark">${icon("view")} Save current view…</button>
            <div id="bookmark-name-row" class="hidden">
              <input id="bookmark-name-input" type="text" maxlength="120" placeholder="Bookmark name" aria-label="Bookmark name" />
              <button id="bookmark-name-ok" title="Save bookmark">Save</button>
              <button id="bookmark-name-cancel" title="Cancel">✕</button>
            </div>
            <div id="bookmark-list"></div>
          </div>
        </details>
        <details class="tb-fold" data-fold="show" open>
          <summary>Show</summary>
          <button id="grid" role="menuitemcheckbox" aria-checked="false" title="Toggle the grid and axis helpers">${icon("grid")} Grid</button>
          <button id="edges" role="menuitemcheckbox" aria-checked="true" title="Toggle edge visibility">${icon("edges")} Edges</button>
          <button id="hide-smooth-edges" role="menuitemcheckbox" aria-checked="false" title="Hide tangent patch-seam edges (e.g. between adjacent NURBS patches of one curved surface), keeping genuine feature edges">${icon("edges")} Hide smooth edges</button>
          <button id="hide-detail-edges" role="menuitemcheckbox" aria-checked="false" title="Hide straight edges between small faces (e.g. fillet-band seams on analytic bodies), keeping circular hole rims and large-face edges">${icon("edges")} Hide detail edges</button>
          <button id="role-glyphs" role="menuitemcheckbox" aria-checked="false" title="Show simulation role glyphs on Parts">${glyph("eye")} Role glyphs</button>
          <button id="snap-grid" role="menuitemcheckbox" aria-checked="false" title="Snap Transform Gizmo drags to a grid spacing">${icon("grid")} Snap to grid</button>
          <button id="snap-points" role="menuitemcheckbox" aria-checked="false" title="Snap Transform Gizmo drags to nearby existing points">${icon("point")} Snap to points</button>
        </details>
        <details class="tb-fold" data-fold="layout">
          <summary>Layout</summary>
          <div id="layout-group" class="tb-row" title="Pane layout — one view or a split of independent cameras over the same scene">
            <button class="layout-btn active" data-layout="1x1" title="Single view — one camera over the whole canvas">${icon("layout1x1")} 1×1</button>
            <button class="layout-btn" data-layout="1x2" title="Two side-by-side columns — two independent cameras, vertical split">${icon("layout1x2")} 1×2</button>
            <button class="layout-btn" data-layout="2x1" title="Two stacked rows — two independent cameras, horizontal split">${icon("layout2x1")} 2×1</button>
            <button class="layout-btn" data-layout="2x2" title="Quad — four independent cameras on a 2×2 grid">${icon("layout2x2")} 2×2</button>
          </div>
          <button id="link-cameras" role="menuitemcheckbox" aria-checked="false" title="Share camera orientation across all open CAD Preview tabs">${icon("view")} Link cameras across tabs</button>
        </details>
        <details class="tb-fold" data-fold="capture">
          <summary>Capture</summary>
          <button id="screenshot" role="menuitem" title="Save the current view as a PNG">${icon("screenshot")} Screenshot…</button>
          <button id="record-turntable" role="menuitemcheckbox" aria-checked="false" title="Record a 360° turntable of the current view as a WebM movie (120 frames, ~4 s); click again to stop early">${icon("screenshot")} Record turntable…</button>
          <button id="record-explode" role="menuitemcheckbox" aria-checked="false" title="Record the exploded view opening from assembled to factor 1.0 as a WebM movie (preview only — no edit op is committed); click again to stop early">${icon("screenshot")} Record explode…</button>
          <button id="record-config-sweep" role="menuitemcheckbox" aria-checked="false" title="Record a sweep through the document's configurations (Base + each named configuration) as a WebM movie, restoring the active configuration afterwards; click again to stop early">${icon("screenshot")} Record configuration sweep…</button>
        </details>
      </div>
    </div>
    <div class="tb-menu-wrap">
      <button id="select-menu" class="tb-menu" title="Pick entities in the view to assign to a part" aria-haspopup="true" aria-expanded="false">${glyph("pointer")} Select ${glyph("chevronDown")}</button>
      <div id="select-dropdown" class="tb-dropdown hidden" role="menu">
        <button id="sel-toggle" role="menuitemcheckbox" aria-checked="false" title="Toggle selection mode">${icon("select")} Selection mode</button>
        <div id="select-group" class="tb-row" title="What a click picks">
          <button class="sel-mode" data-mode="point" title="Pick points (vertices)">${icon("point")} Point</button>
          <button class="sel-mode" data-mode="volume" title="Pick volumes (solids)">${icon("volume")} Vol</button>
          <button class="sel-mode active" data-mode="surface" title="Pick surfaces (faces)">${icon("surface")} Surf</button>
          <button class="sel-mode" data-mode="line" title="Pick lines (edges)">${icon("line")} Line</button>
        </div>
        <button id="select-zoom" role="menuitem" title="Frame the current selection in the focused pane (Fit still frames the whole model)">${icon("fit")} Zoom to selection</button>
        <button id="select-labels-toggle" role="menuitemcheckbox" aria-checked="false" title="Show entity id labels in the viewport for the active pick mode">${icon("select")} Labels</button>
        <div class="tb-sep"></div>
        <div id="filter-group" class="tb-filter" title="Geometric filter — select entities by shape predicates">
          <div class="tb-row">
            <select id="filter-pred" title="Filter predicate"></select>
            <input id="filter-arg" type="text" inputmode="decimal" placeholder="value" title="Threshold / count for the selected filter">
          </div>
          <div class="tb-row">
            <label class="tb-check" for="filter-exclude-smooth" title="When set, edge filters skip tangent seam edges (patch seams on what is logically one curved surface)">
              <input type="checkbox" id="filter-exclude-smooth"> No seams
            </label>
            <button id="filter-replace" title="Replace the current selection with the filtered result">Select</button>
            <button id="filter-add" title="Add the filtered result to the current selection">Add</button>
          </div>
        </div>
        <div class="tb-sep"></div>
        <div id="id-select-group" class="tb-filter" title="Select by entity id list, ranges (e.g. face-3 face-7..12), or a pasted Copy-reference block">
          <div class="tb-row">
            <input id="select-ids-input" type="text" spellcheck="false" autocomplete="off" placeholder="face-3 face-7..12 or paste ref" aria-label="Select by entity ids or copied reference">
          </div>
          <div class="tb-row">
            <button id="select-ids-replace" title="Replace the current selection with the listed entities">Select</button>
            <button id="select-ids-add" title="Add the listed entities to the current selection">Add</button>
          </div>
        </div>
      </div>
    </div>
    <div class="tb-menu-wrap">
      <button id="measure-menu" class="tb-menu" title="Measure distances, lengths, angles, and radii" aria-haspopup="true" aria-expanded="false">${glyph("ruler")} Measure ${glyph("chevronDown")}</button>
      <div id="measure-dropdown" class="tb-dropdown hidden" role="menu">
        <button id="measure-toggle" role="menuitemcheckbox" aria-checked="false" title="Toggle measure mode">${icon("measure")} Measure mode</button>
        <div id="measure-tool" class="tb-row" title="Measurement tool">
          <button class="measure-tool-btn active" data-tool="distance" title="Distance between two picks">${icon("distance")} Distance</button>
          <button class="measure-tool-btn" data-tool="edgeLength" title="Length of a picked edge">${icon("edgeLength")} Length</button>
          <button class="measure-tool-btn" data-tool="angle" title="Angle between two picks">${icon("angle")} Angle</button>
          <button class="measure-tool-btn" data-tool="radius" title="Radius of a picked arc">${icon("radius")} Radius</button>
        </div>
        <div class="tb-sep"></div>
        <button id="measure-clear" role="menuitem" title="Clear current measurement">${icon("clear")} Clear measurement</button>
        <div class="tb-sep"></div>
        <div id="annotations-list" title="Pinned measurements — persisted, and re-anchored across edits"></div>
        <div id="step-pmi-section" hidden>
          <div class="step-pmi-title">STEP PMI (from file)</div>
          <div id="step-pmi-list"></div>
        </div>
      </div>
    </div>
    <div class="tb-menu-wrap">
      <button id="markup-menu" class="tb-menu" title="Draw review annotations over the 3D view" aria-haspopup="true" aria-expanded="false">${glyph("pencil")} Markup ${glyph("chevronDown")}</button>
      <div id="markup-dropdown" class="tb-dropdown hidden" role="menu">
        <button id="markup-toggle" role="menuitemcheckbox" aria-checked="false" title="Toggle markup mode">${icon("markup")} Markup mode</button>
        <div id="markup-tool" class="tb-row" title="Markup tool">
          <button class="markup-tool-btn active" data-tool="freehand" title="Freehand">${icon("freehand")}</button>
          <button class="markup-tool-btn" data-tool="line" title="Line">${icon("line")}</button>
          <button class="markup-tool-btn" data-tool="arrow" title="Arrow">${icon("arrow")}</button>
          <button class="markup-tool-btn" data-tool="rectangle" title="Rectangle">${icon("rectangle")}</button>
          <button class="markup-tool-btn" data-tool="circle" title="Circle">${icon("circle")}</button>
          <button class="markup-tool-btn" data-tool="eraser" title="Eraser">${icon("eraser")}</button>
        </div>
        <label id="markup-color-field" class="ui-field" for="markup-color">Colour
          <input type="color" id="markup-color" title="Stroke colour" value="#ff3b30">
        </label>
        <div class="tb-sep"></div>
        <button id="markup-undo" role="menuitem" title="Undo last stroke">${icon("undo")} Undo</button>
        <button id="markup-redo" role="menuitem" title="Redo">${icon("redo")} Redo</button>
        <button id="markup-clear" role="menuitem" title="Clear all annotations">${icon("clear")} Clear</button>
      </div>
    </div>
  </div>
  <div id="measure-readout-row">
    <span id="measure-readout"></span>
    <button id="measure-exact-btn" title="Recompute at exact B-rep precision (a host round trip, vs. the instant triangulated approximation above)" hidden>${icon("generate")} Exact</button>
    <span id="measure-tol-group" hidden>
      <label class="measure-tol-field">nom <input type="text" inputmode="decimal" id="measure-tol-nominal" placeholder="nominal" title="Nominal value for a tolerance band on the pinned annotation (mm for lengths, degrees for angles; leave blank to pin without a band)"></label>
      <label class="measure-tol-field">fit <input type="text" id="measure-tol-fit" placeholder="H7" title="ISO 286 class such as H7 or g6, instead of + and −. Nominal is then the size in mm"></label>
      <label class="measure-tol-field">+ <input type="text" inputmode="decimal" id="measure-tol-plus" placeholder="+" title="Allowed deviation above nominal (defaults symmetric when − is blank)"></label>
      <label class="measure-tol-field">− <input type="text" inputmode="decimal" id="measure-tol-minus" placeholder="−" title="Allowed deviation below nominal (blank = same as +)"></label>
    </span>
    <button id="measure-pin-btn" title="Pin this measurement as a persisted annotation — survives closing the file, re-anchored across edits" hidden>${icon("save")} Pin</button>
  </div>
  <div id="view-controls">
    <button id="vc-toggle" class="vc-collapse" title="Hide controls" aria-label="Hide controls">${glyph("chevronDown")}</button>
    <div id="vc-body">
    <!-- One row of the everyday controls. The rest sit behind the overflow button
         at the end, in a popover. Nothing here was removed: every control kept its
         id, and only its grouping changed - which is what lets all four setup
         functions keep finding their elements by id and class. The row is the
         PREFERENCE and its wrapping is the GUARANTEE: at a narrow editor it becomes
         two rows rather than running under the sidebar (a webview test pins that at
         820px), so never give it nowrap or an overflow scroll.

         The row and the status line below it share one column: vc-body is a
         wrapping flex ROW, so two direct children would sit side by side. -->
    <div class="vc-stack">
    <div class="vc-dock-row">
      <div class="vc-nav" id="vc-nav" role="group" aria-label="Navigate">
        <button id="view-reset" class="vc-nav-btn" title="Reset to default view" aria-label="Reset to default view">${glyph("rotateCcw")}</button>
        <button id="view-fit" class="vc-nav-btn" title="Fit to view" aria-label="Fit to view">${glyph("maximize")}</button>
        <button id="zoom-out" class="vc-nav-btn" title="Zoom out" aria-label="Zoom out">${glyph("zoomOut")}</button>
        <button id="zoom-in" class="vc-nav-btn" title="Zoom in" aria-label="Zoom in">${glyph("zoomIn")}</button>
      </div>
      <span class="vc-div" aria-hidden="true"></span>
      <div class="vc-segments" id="display-mode-group" role="group" aria-label="Display mode">
        <button class="display-mode-btn active" data-mode="shaded" title="Shaded — normal lit faces">${icon("shaded")} Shaded</button>
        <button class="display-mode-btn" data-mode="wireframe" title="Wireframe — faces rendered as a mesh of lines">${icon("wireframe")} Wire</button>
        <button class="display-mode-btn" data-mode="xray" title="X-Ray — translucent faces, edges visible through them">${icon("xray")} X-Ray</button>
        <button class="display-mode-btn" data-mode="hiddenLines" title="Hidden Lines — occluded edges shown faintly through solids">${icon("hiddenLines")} Hidden</button>
        <button class="display-mode-btn" data-mode="flat" title="Flat — unlit constant-colour faces, no shading gradient">${icon("flat")} Flat</button>
        <button class="display-mode-btn" data-mode="geometry" title="Geometry — the B-rep structure: points, edges, faces and solids (bounding shells) as distinct primitives">${icon("edges")} Geom</button>
        <button class="display-mode-btn" data-mode="zebra" title="Zebra — reflection stripes to judge surface continuity (sampled from the tessellation's normals, not certified)">${icon("shaded")} Zebra</button>
      </div>
      <span class="vc-div" aria-hidden="true"></span>
      <div class="vc-inline-group">
        <span class="vc-label">Clip</span>
        <button id="clip-toggle" title="Toggle cut plane">Off</button>
        <div class="vc-segments" role="group" aria-label="Cut plane axis">
          <button class="clip-axis active" data-axis="x">X</button>
          <button class="clip-axis" data-axis="y">Y</button>
          <button class="clip-axis" data-axis="z">Z</button>
          <button class="clip-axis" id="clip-custom" hidden title="Custom cut plane normal">N</button>
        </div>
        <input type="range" id="clip-offset" class="meshing-slider" min="-100" max="100" value="0" title="Cut plane offset along the active normal">
      </div>
      <span class="vc-div" aria-hidden="true"></span>
      <button id="vc-ortho" title="Toggle orthographic/perspective projection">Persp</button>
      <select id="vc-unit" title="Display unit for measurements and mass properties" aria-label="Display unit">
        <option value="mm">mm</option>
        <option value="cm">cm</option>
        <option value="m">m</option>
        <option value="in">in</option>
        <option value="ft">ft</option>
      </select>
      <div class="tb-menu-wrap" id="vc-more-wrap">
        <button id="vc-more" class="tb-menu" title="More view controls" aria-label="More view controls" aria-haspopup="true" aria-expanded="false">⋯</button>
        <!-- Wired by setupDropdown, exactly like the toolbar menus, so it gets
             single-open, outside-click dismissal that does not leak to the canvas,
             Escape-returns-focus and arrow navigation for free. -->
        <div id="vc-more-dropdown" class="tb-dropdown hidden" role="menu">
          <div class="vc-group" id="vc-zebra-group" hidden>
            <span class="vc-label">Zebra stripes</span>
            <div class="vc-row">
              <input type="range" id="vc-zebra-count" class="meshing-slider" min="2" max="40" step="1" value="8" title="Stripe count" aria-label="Zebra stripe count">
              <select id="vc-zebra-axis" title="Stripe direction (world axis the reflection is projected on)" aria-label="Zebra stripe direction">
                <option value="x">X</option>
                <option value="y" selected>Y</option>
                <option value="z">Z</option>
              </select>
            </div>
            <span class="vc-hint">Sampled from tessellation normals, not certified.</span>
          </div>
          <div class="vc-group" id="vc-colorfield-group" hidden>
            <span class="vc-label">Colour by field</span>
            <div class="vc-row">
              <select id="vc-colorfield-select" title="Colour the model by a scalar field declared in the source file">
                <option value="">None</option>
              </select>
            </div>
            <div class="vc-row" id="vc-colorfield-legend" hidden>
              <div id="vc-colorfield-gradient"></div>
              <span id="vc-colorfield-min"></span>
              <span id="vc-colorfield-max"></span>
            </div>
          </div>
          <div class="vc-pair">
            <div class="vc-group">
              <span class="vc-label">Rotate</span>
              <div class="vc-segments">
                <button class="seg-btn" data-step="15">15°</button>
                <button class="seg-btn active" data-step="45">45°</button>
                <button class="seg-btn" data-step="90">90°</button>
              </div>
              <div class="vc-cross">
                <button id="rot-up" class="vc-arrow" style="grid-area:up" title="Rotate up" aria-label="Rotate up">↑</button>
                <button id="rot-left" class="vc-arrow" style="grid-area:left" title="Rotate left" aria-label="Rotate left">←</button>
                <button id="rot-right" class="vc-arrow" style="grid-area:right" title="Rotate right" aria-label="Rotate right">→</button>
                <button id="rot-down" class="vc-arrow" style="grid-area:down" title="Rotate down" aria-label="Rotate down">↓</button>
              </div>
            </div>
            <div class="vc-group">
              <span class="vc-label">Pan</span>
              <div class="vc-cross">
                <button id="pan-up" class="vc-arrow" style="grid-area:up" title="Pan up" aria-label="Pan up">↑</button>
                <button id="pan-left" class="vc-arrow" style="grid-area:left" title="Pan left" aria-label="Pan left">←</button>
                <button id="pan-right" class="vc-arrow" style="grid-area:right" title="Pan right" aria-label="Pan right">→</button>
                <button id="pan-down" class="vc-arrow" style="grid-area:down" title="Pan down" aria-label="Pan down">↓</button>
              </div>
            </div>
          </div>
          <div class="vc-group">
            <span class="vc-label">Cut plane from geometry</span>
            <div class="vc-row">
              <button id="clip-from-face" title="Cut along the selected planar face">Face</button>
              <button id="clip-from-points" title="Cut through three selected points">3 Pts</button>
              <button id="clip-add-plane" title="Add another section plane (up to 3)">+ Plane</button>
              <button id="clip-box-toggle" title="Toggle 6-plane section box">Box</button>
            </div>
            <div id="clip-slots" class="vc-row" role="group" aria-label="Section planes" hidden></div>
          </div>
          <!-- Saved construction planes. They sat INSIDE the Clip group back when
               the dock was a row of column groups, because a sixth top-level group
               took the bar from 866px to 1290px and covered the sidebar. Behind the
               overflow they cost neither width nor height in the bar. -->
          <div class="vc-group">
            <span class="vc-label">Construction planes</span>
            <div id="plane-entry" class="vc-row" hidden>
              <input type="text" id="plane-entry-point" class="plane-vec" placeholder="px,py,pz" title="Origin / point ON the plane">
              <input type="text" id="plane-entry-normal" class="plane-vec" placeholder="nx,ny,nz" title="Plane normal (Z axis)">
              <select id="plane-entry-type" title="Coordinate system type">
                <option value="cartesian">Cartesian</option>
                <option value="cylindrical">Cylindrical</option>
                <option value="spherical">Spherical</option>
              </select>
              <button id="plane-entry-ok" title="Create the plane">Add</button>
            </div>
            <div id="plane-mid" class="vc-row" hidden>
              <select id="plane-mid-a" title="First plane"></select>
              <select id="plane-mid-b" title="Second plane"></select>
              <button id="plane-mid-ok" title="Create a plane halfway between the two (parallel normals required)">Add</button>
            </div>
            <div class="vc-row">
              <button id="plane-save" title="Save the current clip plane as a named construction plane">Save</button>
              <button id="plane-add" title="Enter a construction plane numerically">Enter…</button>
              <button id="plane-mid-toggle" title="Create a midplane between two saved planes">Midplane…</button>
            </div>
            <div id="planes-list" title="Named construction planes — persisted beside the model"></div>
          </div>
          <div class="vc-group">
            <span class="vc-label">Appearance</span>
            <div class="vc-row">
              <input type="color" id="vc-background" title="Background colour" value="#1e1e1e">
              <input type="range" id="vc-opacity" class="meshing-slider" min="0" max="100" value="100" title="Model opacity">
            </div>
            <div class="vc-row">
              <label for="vc-grid-size" class="vc-label">Grid size</label>
              <input type="text" inputmode="decimal" id="vc-grid-size" class="vc-num" value="1" title="Grid snap spacing, in the model's own units (mm unless the file declares otherwise)">
            </div>
          </div>
        </div>
      </div>
    </div>
    </div>
    </div>
  </div>
  <div id="status">Loading…</div>`;
}
