/**
 * Inline 3D preview as an MCP App resource (roadmap "Inline 3D preview as an
 * MCP App resource"): quantise a model's triangles into a self-contained
 * `ui://cad-preview/preview/{id}` HTML page carrying positions (u16 relative
 * to the bounding box) and a u16/u32 index buffer as base64 plus a minimal
 * hand-written WebGL viewer — drag orbits, wheel zooms, double-click resets.
 *
 * The page cannot fetch anything: MCP App resources are self-contained, so
 * the geometry rides inline. Quantisation costs ~2 bytes per coordinate
 * (~0.003 % of the bbox diagonal at 16 bits — the probe's bull.stp step was
 * ~0.002-0.004 mm), far under the 2 MB page ceiling for CAD-sized parts.
 *
 * Pure (no WASM, no DOM at module scope), so the page builder and geometry
 * flattening unit-test headless in vitest; only the small in-memory resource
 * store is process state, bounded and LRU-evicted.
 */
import { sha256Hex } from "./hash";

export interface PreviewMeshData {
  /** xyz triples. */
  positions: Float32Array;
  /** Triangle vertex indices into `positions`. */
  indices: Uint32Array;
}

export interface PreviewPageOptions {
  /** Hard cap on the page size (default 2 000 000 bytes). */
  maxPageBytes?: number;
}

export interface PreviewPageResult {
  html: string;
  pageBytes: number;
  vertexCount: number;
  triangleCount: number;
  /** Bounding-box min and extent used to dequantise u16 positions. */
  min: [number, number, number];
  extent: [number, number, number];
  /** Quantisation step along the largest axis, mm. */
  quantStep: number;
  positionsBase64: string;
  indicesBase64: string;
  indexType: "u16" | "u32";
  /** The same JSON payload embedded in `html`, carried in the tool result `_meta` for the static MCP App shell. */
  dataJson: string;
}

export const DEFAULT_PREVIEW_MAX_PAGE_BYTES = 2_000_000;
/** Above this the page is not built: the preview falls back to PNGs. */
export const PREVIEW_MAX_TRIANGLES = 200_000;

/** Flattens the tessellated `groups` of a `BRepResult` into one indexed mesh. */
export function flattenPreviewGroups(
  groups: ReadonlyArray<{
    faces: ReadonlyArray<{ buffers: { positions: ArrayLike<number>; indices: ArrayLike<number> } }>;
  }>
): PreviewMeshData {
  let vCount = 0;
  let iCount = 0;
  for (const g of groups) {
    for (const f of g.faces) {
      vCount += Math.floor(f.buffers.positions.length / 3);
      iCount += f.buffers.indices.length;
    }
  }
  const positions = new Float32Array(vCount * 3);
  const indices = new Uint32Array(iCount);
  let vOff = 0;
  let iOff = 0;
  for (const g of groups) {
    for (const f of g.faces) {
      const p = f.buffers.positions;
      const ix = f.buffers.indices;
      const nv = Math.floor(p.length / 3);
      for (let i = 0; i < nv * 3; i++) positions[vOff * 3 + i] = p[i];
      for (let i = 0; i < ix.length; i++) indices[iOff + i] = ix[i] + vOff;
      vOff += nv;
      iOff += ix.length;
    }
  }
  return { positions, indices };
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

/** Quantises `mesh` and builds the self-contained HTML page. Throws when the page would exceed `maxPageBytes` (caller falls back to images). */
export function buildPreviewPage(mesh: PreviewMeshData, options: PreviewPageOptions = {}): PreviewPageResult {
  const vertexCount = Math.floor(mesh.positions.length / 3);
  const triangleCount = Math.floor(mesh.indices.length / 3);
  if (vertexCount === 0 || triangleCount === 0) throw new Error("the model has no triangles to preview");
  if (triangleCount > PREVIEW_MAX_TRIANGLES) {
    throw new Error(`the model has ${triangleCount} triangles, above the inline preview ceiling of ${PREVIEW_MAX_TRIANGLES}`);
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i++) {
    for (let a = 0; a < 3; a++) {
      const v = mesh.positions[i * 3 + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const extent: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const quantised = new Uint16Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    for (let a = 0; a < 3; a++) {
      quantised[i * 3 + a] = extent[a] > 0 ? Math.round(((mesh.positions[i * 3 + a] - min[a]) / extent[a]) * 65535) : 0;
    }
  }
  const indexType: "u16" | "u32" = vertexCount <= 65535 ? "u16" : "u32";
  const indexBytes = indexType === "u16" ? new Uint16Array(mesh.indices) : new Uint32Array(mesh.indices);
  const positionsBase64 = toBase64(new Uint8Array(quantised.buffer, quantised.byteOffset, quantised.byteLength));
  const indicesBase64 = toBase64(new Uint8Array(indexBytes.buffer, indexBytes.byteOffset, indexBytes.byteLength));
  const quantStep = Math.max(extent[0], extent[1], extent[2]) / 65535;
  const data = {
    positionsBase64,
    indicesBase64,
    indexType,
    vertexCount,
    triangleCount,
    min,
    extent,
  };
  const dataJson = JSON.stringify(data);
  const html = previewPageHtml(dataJson);
  const pageBytes = Buffer.byteLength(html, "utf8");
  const maxPageBytes = options.maxPageBytes ?? DEFAULT_PREVIEW_MAX_PAGE_BYTES;
  if (pageBytes > maxPageBytes) throw new Error(`preview page would be ${pageBytes} bytes, above the ${maxPageBytes}-byte ceiling`);
  return { html, pageBytes, vertexCount, triangleCount, min, extent, quantStep, positionsBase64, indicesBase64, indexType, dataJson };
}

const PREVIEW_VIEWER_SCRIPT = `(function(){
var embedded=document.getElementById("preview-data");
function startPreview(D){
var canvas=document.getElementById("preview-canvas");
var hud=document.getElementById("preview-hud");
var gl=canvas.getContext("webgl",{antialias:true,alpha:false})||canvas.getContext("experimental-webgl",{antialias:true,alpha:false});
if(!gl){hud.textContent="WebGL is unavailable in this host";return;}
function b64(s){var b=atob(s),o=new Uint8Array(b.length);for(var i=0;i<b.length;i++)o[i]=b.charCodeAt(i);return o;}
var pb=b64(D.positionsBase64);
var q=new Uint16Array(pb.buffer,pb.byteOffset,Math.floor(pb.byteLength/2));
var n=D.vertexCount,pos=new Float32Array(n*3),mn=D.min,ex=D.extent;
for(var i=0;i<n;i++){for(var a=0;a<3;a++)pos[i*3+a]=mn[a]+q[i*3+a]*ex[a]/65535;}
var ib=b64(D.indicesBase64);
var idx=D.indexType==="u32"?new Uint32Array(ib.buffer,ib.byteOffset,Math.floor(ib.byteLength/4)):new Uint16Array(ib.buffer,ib.byteOffset,Math.floor(ib.byteLength/2));
if(D.indexType==="u32"&&!gl.getExtension("OES_element_index_uint")){hud.textContent="This host cannot draw the preview index buffer";return;}
var nrm=new Float32Array(n*3);
for(var t=0;t<idx.length;t+=3){
 var i0=idx[t]*3,i1=idx[t+1]*3,i2=idx[t+2]*3;
 var ux=pos[i1]-pos[i0],uy=pos[i1+1]-pos[i0+1],uz=pos[i1+2]-pos[i0+2];
 var vx=pos[i2]-pos[i0],vy=pos[i2+1]-pos[i0+1],vz=pos[i2+2]-pos[i0+2];
 var nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
 nrm[i0]+=nx;nrm[i0+1]+=ny;nrm[i0+2]+=nz;nrm[i1]+=nx;nrm[i1+1]+=ny;nrm[i1+2]+=nz;nrm[i2]+=nx;nrm[i2+1]+=ny;nrm[i2+2]+=nz;
}
for(var i=0;i<n;i++){var l=Math.hypot(nrm[i*3],nrm[i*3+1],nrm[i*3+2])||1;nrm[i*3]/=l;nrm[i*3+1]/=l;nrm[i*3+2]/=l;}
var vs="attribute vec3 aP;attribute vec3 aN;uniform mat4 uProj;uniform mat4 uRot;uniform vec3 uCenter;uniform float uDist;varying vec3 vN;void main(){vec3 p=mat3(uRot)*(aP-uCenter);vN=mat3(uRot)*aN;gl_Position=uProj*vec4(p.xy,p.z-uDist,1.0);}";
var fs="precision mediump float;varying vec3 vN;void main(){vec3 n=normalize(vN);vec3 l=normalize(vec3(0.45,0.75,0.55));float k=0.38+0.62*abs(dot(n,l));gl_FragColor=vec4(vec3(0.62,0.72,0.84)*k,1.0);}";
function sh(t,s){var o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o)||"shader");return o;}
var prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs));gl.linkProgram(prog);
if(!gl.getProgramParameter(prog,gl.LINK_STATUS)){hud.textContent="Preview shader failed to link";return;}
gl.useProgram(prog);
var pb2=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,pb2);gl.bufferData(gl.ARRAY_BUFFER,pos,gl.STATIC_DRAW);
var ap=gl.getAttribLocation(prog,"aP");gl.enableVertexAttribArray(ap);gl.vertexAttribPointer(ap,3,gl.FLOAT,false,0,0);
var nb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,nb);gl.bufferData(gl.ARRAY_BUFFER,nrm,gl.STATIC_DRAW);
var an=gl.getAttribLocation(prog,"aN");gl.enableVertexAttribArray(an);gl.vertexAttribPointer(an,3,gl.FLOAT,false,0,0);
var ibo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ibo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,idx,gl.STATIC_DRAW);
var uProj=gl.getUniformLocation(prog,"uProj"),uRot=gl.getUniformLocation(prog,"uRot"),uCenter=gl.getUniformLocation(prog,"uCenter"),uDist=gl.getUniformLocation(prog,"uDist");
var center=[mn[0]+ex[0]/2,mn[1]+ex[1]/2,mn[2]+ex[2]/2];
var diag=Math.hypot(ex[0],ex[1],ex[2])||1;
var az=0.75,el=0.55,dist=diag*1.55,idle=null,pending=false;
function mul(a,b){var r=new Float32Array(16);for(var c=0;c<4;c++)for(var r0=0;r0<4;r0++){var s=0;for(var k=0;k<4;k++)s+=a[k*4+r0]*b[c*4+k];r[c*4+r0]=s;}return r;}
function rotY(a){var c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]);}
function rotX(a){var c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]);}
function persp(fovy,asp,near,far){var f=1/Math.tan(fovy/2),nf=1/(near-far);return new Float32Array([f/asp,0,0,0,0,f,0,0,0,0,(far+near)*nf,-1,0,0,2*far*near*nf,0]);}
function draw(){
 pending=false;
 var w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight),dpr=Math.min(window.devicePixelRatio||1,2);
 if(canvas.width!==Math.floor(w*dpr)||canvas.height!==Math.floor(h*dpr)){canvas.width=Math.floor(w*dpr);canvas.height=Math.floor(h*dpr);}
 gl.viewport(0,0,canvas.width,canvas.height);
 gl.clearColor(0.07,0.08,0.10,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
 var asp=canvas.width/canvas.height;
 gl.uniformMatrix4fv(uProj,false,persp(0.9,asp,Math.max(dist*0.01,0.001),dist+diag*6));
 gl.uniformMatrix4fv(uRot,false,mul(rotX(el),rotY(az)));
 gl.uniform3f(uCenter,center[0],center[1],center[2]);
 gl.uniform1f(uDist,dist);
 gl.drawElements(gl.TRIANGLES,idx.length,D.uniformType,0);
 if(idle){window.clearTimeout(idle);idle=null;}
}
function request(){if(!pending){pending=true;window.requestAnimationFrame(draw);}}
gl.getExtension("OES_element_index_uint");
// Keep the index element type in one place for drawElements.
D.uniformType=D.indexType==="u32"?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT;
var drag=null;
canvas.addEventListener("pointerdown",function(e){if(e.button!==0&&e.pointerType==="mouse")return;drag={x:e.clientX,y:e.clientY,az:az,el:el};canvas.setPointerCapture(e.pointerId);e.preventDefault();});
canvas.addEventListener("pointermove",function(e){if(!drag)return;var dx=e.clientX-drag.x,dy=e.clientY-drag.y;az=drag.az-dx*0.01;el=Math.max(-1.5,Math.min(1.5,drag.el+dy*0.01));request();});
function endDrag(e){if(drag){drag=null;try{canvas.releasePointerCapture(e.pointerId);}catch(_){}}}
canvas.addEventListener("pointerup",endDrag);canvas.addEventListener("pointercancel",endDrag);
canvas.addEventListener("wheel",function(e){e.preventDefault();dist=Math.max(diag*0.15,Math.min(diag*25,dist*Math.exp(e.deltaY*0.0012)));request();},{passive:false});
canvas.addEventListener("dblclick",function(){az=0.75;el=0.55;dist=diag*1.55;request();});
window.addEventListener("resize",request);
hud.textContent=D.triangleCount.toLocaleString()+" triangles · drag to orbit · wheel to zoom · double-click reset";
request();
}
window.__cadPreviewStart=startPreview;
if(embedded&&embedded.textContent&&embedded.textContent.trim()){startPreview(JSON.parse(embedded.textContent));}
})();`;

function previewPageHtml(dataJson: string): string {
  // Escape sequences that could terminate the embedded <script> or JSON block:
  // the data is generated (base64 + numbers), never document-derived text.
  const safeData = dataJson.replace(/</g, "\\u003c");
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>CAD Preview</title><style>html,body{margin:0;height:100%;background:#121418;color:#d8dee6;font:12px system-ui,sans-serif;overflow:hidden}" +
    "#preview-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}#preview-canvas:active{cursor:grabbing}" +
    "#preview-hud{position:fixed;left:10px;bottom:8px;padding:2px 6px;border-radius:4px;background:rgba(18,20,24,.72);opacity:.88;pointer-events:none}</style></head>" +
    "<body><canvas id=\"preview-canvas\"></canvas><div id=\"preview-hud\">Loading preview…</div>" +
    "<script id=\"preview-data\" type=\"application/json\">" + safeData + "</script>" +
    "<script>" + PREVIEW_VIEWER_SCRIPT + "</script></body></html>"
  );
}

const PREVIEW_APP_PROTOCOL_SCRIPT = `(function(){
var pending={},nextId=1,started=false;
function send(msg){window.parent.postMessage(msg,"*");}
function request(method,params){
 var id=nextId++;
 return new Promise(function(resolve,reject){pending[id]={resolve:resolve,reject:reject};send({jsonrpc:"2.0",id:id,method:method,params:params});});
}
function start(raw){
 if(started)return;
 if(typeof raw==="string"){try{raw=JSON.parse(raw);}catch(e){raw=null;}}
 if(!raw){var hud=document.getElementById("preview-hud");if(hud)hud.textContent="No preview geometry in this tool result";return;}
 started=true;
 if(typeof window.__cadPreviewStart==="function")window.__cadPreviewStart(raw);
}
window.addEventListener("message",function(ev){
 var m=ev.data;if(!m||m.jsonrpc!=="2.0")return;
 if(m.id!=null&&pending[m.id]){
  var p=pending[m.id];delete pending[m.id];
  if(m.error)p.reject(new Error(m.error.message||"MCP Apps error"));else p.resolve(m.result);
  return;
 }
 if(m.method==="ui/notifications/tool-result"){
  var params=m.params||{};
  var raw=params._meta?params._meta["cad-preview/preview-data"]:undefined;
  if(raw!==undefined)start(raw);
 }
});
request("ui/initialize",{appInfo:{name:"cad-preview-preview",version:"1.0.0"},appCapabilities:{},protocolVersion:"2026-01-26"}).then(function(){
 send({jsonrpc:"2.0",method:"ui/notifications/initialized"});
 send({jsonrpc:"2.0",method:"ui/notifications/size-changed",params:{width:720,height:460}});
}).catch(function(){});
})();`;

/**
 * Static MCP App page declared by the `show_preview` tool's `_meta.ui.resourceUri`.
 * Modern hosts (e.g. the reference basic-host 2.2) read the tool-level resource
 * URI once and stream the tool result to the page as `ui/notifications/tool-result`;
 * this shell completes the MCP Apps handshake and renders the quantised geometry
 * carried in the result's `_meta["cad-preview/preview-data"]`. The legacy
 * per-call `ui://cad-preview/preview/{id}` page stays available beside it for
 * result-level link hosts.
 */
export function buildPreviewAppShell(): string {
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>CAD Preview</title><style>html,body{margin:0;height:100%;background:#121418;color:#d8dee6;font:12px system-ui,sans-serif;overflow:hidden}" +
    "#preview-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}#preview-canvas:active{cursor:grabbing}" +
    "#preview-hud{position:fixed;left:10px;bottom:8px;padding:2px 6px;border-radius:4px;background:rgba(18,20,24,.72);opacity:.88;pointer-events:none}</style></head>" +
    "<body><canvas id=\"preview-canvas\"></canvas><div id=\"preview-hud\">Waiting for preview…</div>" +
    "<script id=\"preview-data\" type=\"application/json\"></script>" +
    "<script>" + PREVIEW_VIEWER_SCRIPT + "</script>" +
    "<script>" + PREVIEW_APP_PROTOCOL_SCRIPT + "</script></body></html>"
  );
}

// ── In-memory resource store (bounded, LRU) ───────────────────────────────
const MAX_STORED_PAGES = 32;
const pageStore = new Map<string, { html: string; title: string; bytes: number }>();

/** Stores a page and returns its content-addressed id. */
export function storePreviewPage(html: string, title = "CAD Preview"): string {
  const id = sha256Hex(html).slice(0, 16);
  if (pageStore.has(id)) pageStore.delete(id);
  pageStore.set(id, { html, title, bytes: Buffer.byteLength(html, "utf8") });
  while (pageStore.size > MAX_STORED_PAGES) {
    const oldest = pageStore.keys().next().value;
    if (oldest === undefined) break;
    pageStore.delete(oldest);
  }
  return id;
}

export function readPreviewPage(id: string): string | undefined {
  const hit = pageStore.get(id);
  if (!hit) return undefined;
  // Refresh LRU order on read.
  pageStore.delete(id);
  pageStore.set(id, hit);
  return hit.html;
}

export function listPreviewPages(): Array<{ id: string; uri: string; title: string; bytes: number }> {
  return [...pageStore.entries()].map(([id, v]) => ({ id, uri: `ui://cad-preview/preview/${id}`, title: v.title, bytes: v.bytes }));
}

/** Test seam: forget every stored page. */
export function clearPreviewPages(): void {
  pageStore.clear();
}
