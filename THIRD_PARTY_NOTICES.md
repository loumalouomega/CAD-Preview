# Third-Party Notices

CAD-Preview's own source code (extension host, webview, MCP server, and `crates/cad-core`) is licensed under the **MIT License**. See [LICENSE](LICENSE).

The packaged VS Code extension (`.vsix`) also ships separately loaded WebAssembly modules, native addons, fonts, and JavaScript libraries. Each third-party component retains its own license, copyright notice, and applicable source or relinking obligations.

## Bundled WebAssembly modules

| Component | Packaged location | License | Source / notices |
| --- | --- | --- | --- |
| `@loumalouomega/gmsh-wasm` (Gmsh + OCCT/Netgen/METIS/ParaView) | `dist/gmsh-core.wasm`, `node_modules/@loumalouomega/gmsh-wasm/` | GPL-2.0-or-later (with Gmsh linking exception) | <https://github.com/loumalouomega/GMSH-JS>, <https://gmsh.info> (commercial license also available from Gmsh authors) |
| `@loumalouomega/openscad-wasm` (OpenSCAD, Manifold backend + CGAL) | `dist/openscad-core.wasm`, `node_modules/@loumalouomega/openscad-wasm/` | GPL-3.0-or-later | <https://github.com/loumalouomega/openscad-wasm>, <https://openscad.org> |
| `opencascade.js` (OpenCASCADE Technology) | `dist/opencascade.wasm.wasm` | LGPL-2.1-only WITH OCCT-exception-1.0 | <https://github.com/donalffons/opencascade.js>, <https://dev.opencascade.org> |
| `@loumalouomega/mmg-wasm` (MMG 5.8.0) | `dist/mmg-core.wasm`, `node_modules/@loumalouomega/mmg-wasm/` | LGPL-3.0-or-later | <https://github.com/loumalouomega/MMG-WASM>, <https://www.mmgtools.org>; license text at `node_modules/@loumalouomega/mmg-wasm/LICENSE` |
| `@salusoft89/planegcs` (FreeCAD PlaneGCS) | `dist/planegcs/` | LGPL-2.0-or-later | <https://github.com/Salusoft89/planegcs> |
| `@meshioplusplus/wasm` (full build: meshio++, OCCT 7.6.3, MMG 5.8, Netgen, zstd, lz4, bzip2) | `dist/meshio/` | MIT AND (LGPL-2.1-only WITH OCCT-exception-1.0) AND LGPL-2.1-only AND LGPL-3.0-or-later | <https://github.com/loumalouomega/meshioplusplus>; full notices at `dist/meshio/THIRD_PARTY_NOTICES.md` |
| `float-tetwild-wasm` (fTetWild, geogram, libigl, Eigen, spdlog, fmt) | `dist/ftetwild/` | MPL-2.0 (without Incompatible With Secondary Licenses) | <https://github.com/loumalouomega/fTetWild> |
| `manifold-3d` | `dist/manifold/` | Apache-2.0 | <https://github.com/elalish/manifold>; license text at `dist/manifold/LICENSE` |
| `draco3d` (Google Draco decoder) | `dist/draco/` | Apache-2.0 | <https://github.com/google/draco>; license text at `dist/draco/LICENSE` |
| `crates/cad-core` (`kkss-common`, `wasm-bindgen`, `ryu`) | `dist/cad-core/` | MIT (CAD-Preview, kkss-common); statically links MIT / Apache-2.0 crates | Source in repository under `crates/cad-core/` and at <https://github.com/loumalouomega/KKSS-Common> |

### Replaceability and copyleft obligations for WASM modules

Because the packaged `.vsix` distributes the WebAssembly binaries listed above (including GPL-2.0-or-later, GPL-3.0-or-later, LGPL-2.0-or-later, LGPL-2.1-only, and LGPL-3.0-or-later modules):

- Each binary remains separately replaceable in the packaged extension (`dist/*.wasm` and the staged runtime directories listed above).
- Debugging modifications to the LGPL-licensed libraries (including reverse engineering for that purpose) is permitted.
- Redistributors of the `.vsix` must retain all applicable notices and satisfy the corresponding source and relinking obligations for the shipped WASM modules (not merely copy the binaries).
- Note that the **combined `.vsix` distribution** includes GPL-3.0-or-later (`@loumalouomega/openscad-wasm`) and GPL-2.0-or-later (`@loumalouomega/gmsh-wasm`) binaries, even though CAD-Preview's own source code is MIT-licensed.

## Other bundled third-party components

| Component | Packaged location | License |
| --- | --- | --- |
| Barlow Regular font | `dist/fonts/Barlow-Regular.ttf` | SIL Open Font License 1.1 (`dist/fonts/OFL.txt`) |
| `node-hid` (SpaceMouse 6DOF input) | `node_modules/node-hid/` | MIT OR X11 |
| `three`, `three-bvh-csg`, `three-mesh-bvh` | bundled in `media/viewer.js` / `dist/` | MIT |
| `meshoptimizer` | bundled | MIT |
| `kkss-common` (loop areas, including its Wasm bytes) | bundled in `dist/` and `media/`; license text at `dist/kkss-common-LICENSE.txt` | MIT |
| `@modelcontextprotocol/sdk`, `zod` | bundled in `dist/mcp-server.js` | MIT |
| `@xmldom/xmldom` | bundled in `dist/` | MIT |
| `fflate` | bundled in `dist/` | MIT |
