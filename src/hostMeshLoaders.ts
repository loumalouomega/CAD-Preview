/**
 * Host-side triangle parsing for the five formats whose viewer loaders used
 * to be webview-only: Collada (`.dae`), AMF (`.amf`, plain or zipped), USD
 * (`.usd/.usda/.usdc/.usdz`), VRML97 (`.wrl`) and FBX (`.fbx`, ASCII or
 * binary) — roadmap "Triangles for display-only formats".
 *
 * It runs three's OWN loaders (`webview/meshLoaders.ts` imports the same
 * modules) and applies the same unit/axis normalization, so the host's
 * triangles match what the viewer displays: the loader's own rotation/scale
 * is reset (`Viewer.setModel` owns the root up-axis rotation), Collada/USD/FBX
 * declared units scale the geometry to millimetres, AMF's loader already
 * scales itself to mm (no second scale), and VRML declares no unit.
 *
 * Materials, textures and animation are out of scope. Collada/AMF need a
 * DOMParser and FBX/camera parsing reads `window.innerWidth`; Node has neither,
 * so the DOM-backed formats run under a temporary `@xmldom/xmldom` shim
 * (patched for the Element-traversal and NamedNodeMap named-attribute access
 * three's AMFLoader uses) plus inert `window`/`document` stubs for texture
 * placeholders. Globals are restored after the synchronous parse.
 */
import * as THREE from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { AMFLoader } from "three/examples/jsm/loaders/AMFLoader.js";
import { USDLoader } from "three/examples/jsm/loaders/USDLoader.js";
import { VRMLLoader } from "three/examples/jsm/loaders/VRMLLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { DOMParser as XmldomDOMParser } from "@xmldom/xmldom";
import { weldTriangleSoup, type WeldedMesh } from "./meshComponents";
import { colladaMmPerUnit } from "./colladaUnits";
import { usdMmPerUnit } from "./usdUnits";
import { fbxMmPerUnit } from "./fbxUnits";
import type { HostThreeMeshFormat } from "./fileRouter";

/** A clean ArrayBuffer for three's loaders (Node buffers are pooled views). */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** xmldom lacks the Element-traversal properties and NamedNodeMap named
 * properties browser DOM has; AMFLoader uses both. Patch once per xmldom
 * Element prototype (from the first parsed document's root), and add the
 * named attributes per element. */
function patchXmldomDocument(doc: unknown): void {
  const root = (doc as { documentElement?: Record<string, unknown> } | null)?.documentElement;
  if (!root) return;
  const proto = Object.getPrototypeOf(root) as Record<string, unknown> | null;
  if (proto && !proto.__cadPreviewHostPatched) {
    Object.defineProperty(proto, "__cadPreviewHostPatched", { value: true, configurable: true });
    const define = (name: string, get: (node: Record<string, unknown>) => unknown) => {
      if (Object.getOwnPropertyDescriptor(proto, name)) return;
      Object.defineProperty(proto, name, {
        configurable: true,
        get(this: Record<string, unknown>) {
          return get(this);
        },
      });
    };
    const sibling = (node: Record<string, unknown>, key: "nextSibling" | "previousSibling"): unknown => {
      for (let n = node[key] as Record<string, unknown> | null; n; n = n[key] as Record<string, unknown> | null) {
        if (n.nodeType === 1) return n;
      }
      return null;
    };
    define("firstElementChild", (n) => {
      for (let c = n.firstChild as Record<string, unknown> | null; c; c = c.nextSibling as Record<string, unknown> | null) {
        if (c.nodeType === 1) return c;
      }
      return null;
    });
    define("lastElementChild", (n) => {
      for (let c = n.lastChild as Record<string, unknown> | null; c; c = c.previousSibling as Record<string, unknown> | null) {
        if (c.nodeType === 1) return c;
      }
      return null;
    });
    define("nextElementSibling", (n) => sibling(n, "nextSibling"));
    define("previousElementSibling", (n) => sibling(n, "previousSibling"));
  }
  const walk = (el: Record<string, unknown>): void => {
    const attrs = el.attributes as
      | (Record<string, unknown> & { length?: number; item?: (i: number) => unknown; [i: number]: unknown })
      | undefined;
    if (attrs) {
      const length = typeof attrs.length === "number" ? attrs.length : 0;
      for (let i = 0; i < length; i++) {
        const attr = (typeof attrs.item === "function" ? attrs.item(i) : attrs[i]) as { name?: string } | undefined;
        const name = attr?.name;
        if (typeof name === "string" && name !== "__proto__" && !(name in attrs)) {
          try {
            Object.defineProperty(attrs, name, { configurable: true, enumerable: false, value: attr });
          } catch {
            /* an unusual attribute name colliding with a map method — the loaders do not read it */
          }
        }
      }
    }
    for (let c = el.firstChild as Record<string, unknown> | null; c; c = c.nextSibling as Record<string, unknown> | null) {
      if (c.nodeType === 1) walk(c as Record<string, unknown>);
    }
  };
  walk(root as Record<string, unknown>);
}

/** The shim used when Node has no DOMParser. */
class HostDOMParser {
  parseFromString(text: string, _mimeType: string): unknown {
    const doc = new XmldomDOMParser().parseFromString(text, "text/xml");
    patchXmldomDocument(doc);
    return doc;
  }
}

/** A browser `Image` placeholder for ImageLoader: three's Collada/FBX/VRML
 * loaders may construct textures from file references when a material names
 * one, but host triangle parsing ignores textures and never wants a network
 * or canvas load. */
function inertImage(): Record<string, unknown> {
  return {
    complete: false,
    width: 1,
    height: 1,
    crossOrigin: undefined,
    fetchPriority: undefined,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    setAttribute() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    },
    src: "",
  };
}

/**
 * Installs the temporary Node globals the DOM-backed loaders need and returns
 * the restore function. Exported for the host/webview parity test (which also
 * drives the webview loaders under the test environment); production code
 * goes through {@link loadHostMeshObject}.
 */
export function installHostDomShims(): () => void {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Array<{ name: string; descriptor: PropertyDescriptor | undefined }> = [];
  const define = (name: string, value: unknown): void => {
    saved.push({ name, descriptor: Object.getOwnPropertyDescriptor(g, name) });
    Object.defineProperty(g, name, { configurable: true, enumerable: true, writable: true, value });
  };
  if (typeof g.DOMParser === "undefined") define("DOMParser", HostDOMParser);
  if (typeof g.window === "undefined") define("window", { innerWidth: 1, innerHeight: 1 });
  if (typeof g.document === "undefined") {
    define("document", {
      createElementNS: () => inertImage(),
      createElement: () => inertImage(),
    });
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    for (let i = saved.length - 1; i >= 0; i--) {
      const { name, descriptor } = saved[i];
      if (descriptor) Object.defineProperty(g, name, descriptor);
      else delete g[name];
    }
  };
}

/** The shared normalization with `webview/meshLoaders.ts`'s per-format
 * `load*` functions. Runs synchronously; callers own the DOM shim. */
function parseHostScene(format: HostThreeMeshFormat, bytes: Uint8Array): THREE.Object3D {
  switch (format) {
    case "dae": {
      const text = new TextDecoder().decode(bytes);
      const result = new ColladaLoader().parse(text, "");
      if (!result) throw new Error("Could not parse the Collada file (invalid or empty XML).");
      const scene = result.scene;
      scene.rotation.set(0, 0, 0);
      scene.scale.set(1, 1, 1);
      const group = new THREE.Group();
      group.add(scene);
      const mm = colladaMmPerUnit(text);
      if (mm !== 1) group.scale.multiplyScalar(mm);
      return group;
    }
    case "amf": {
      const scene = new AMFLoader().parse(toArrayBuffer(bytes));
      if (!scene) throw new Error("Could not parse the AMF file (no <amf> document found).");
      const group = new THREE.Group();
      group.add(scene);
      return group;
    }
    case "usd": {
      const scene = new USDLoader().parse(toArrayBuffer(bytes));
      if (!scene) throw new Error("Could not parse the USD file.");
      const metersPerUnit = scene.scale.x;
      scene.rotation.set(0, 0, 0);
      scene.scale.set(1, 1, 1);
      const group = new THREE.Group();
      group.add(scene);
      group.scale.multiplyScalar(usdMmPerUnit(metersPerUnit));
      return group;
    }
    case "wrl": {
      const text = new TextDecoder().decode(bytes);
      let scene: THREE.Object3D;
      try {
        scene = new VRMLLoader().parse(text, "");
      } catch (err) {
        throw new Error(`Could not parse the VRML file: ${err instanceof Error ? err.message : String(err)}`);
      }
      scene.rotation.set(0, 0, 0);
      scene.scale.set(1, 1, 1);
      const group = new THREE.Group();
      group.add(scene);
      return group;
    }
    case "fbx": {
      let scene: THREE.Group;
      try {
        scene = new FBXLoader().parse(toArrayBuffer(bytes), "");
      } catch (err) {
        throw new Error(`Could not parse the FBX file: ${err instanceof Error ? err.message : String(err)}`);
      }
      const unitScaleFactor = scene.userData.unitScaleFactor as unknown;
      scene.rotation.set(0, 0, 0);
      scene.scale.set(1, 1, 1);
      scene.animations = [];
      // Lights and cameras are not geometry and must not sit in the node
      // hierarchy the viewer (or the headless bake's node-N ids) traverses.
      const extras: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) extras.push(o);
      });
      for (const o of extras) o.removeFromParent();
      const group = new THREE.Group();
      group.add(scene);
      group.scale.multiplyScalar(fbxMmPerUnit(unitScaleFactor));
      return group;
    }
    default: {
      const neverFormat: never = format;
      throw new Error(`No host loader for three.js mesh format "${String(neverFormat)}".`);
    }
  }
}

/**
 * Loads a host-parsed three.js mesh format into the normalized Object3D whose
 * world-space triangles the viewer displays. The outer Group wrapper and its
 * scale/rotation normalization match `webview/meshLoaders.ts` so node ids and
 * geometry agree with the webview's load (the headless edit bake relies on it).
 */
export function loadHostMeshObject(format: HostThreeMeshFormat, bytes: Uint8Array): THREE.Object3D {
  const restore = installHostDomShims();
  try {
    return parseHostScene(format, bytes);
  } finally {
    restore();
  }
}

/**
 * Flattens every mesh in `scene` into one welded triangle mesh in world space
 * (the root's mm scale and each node's transforms applied), preserving each
 * triangle's winding. This is the host-side triangle-soup equivalent of the
 * viewer's export of the displayed object.
 */
export function sceneToWeldedMesh(scene: THREE.Object3D): WeldedMesh {
  scene.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const parts: Array<{
    mesh: THREE.Mesh;
    position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    index: THREE.BufferAttribute | null;
    triangles: number;
  }> = [];
  let triangleCount = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geometry) continue;
    const position = geometry.getAttribute?.("position") as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
    if (!position) continue;
    const index = (geometry.index as THREE.BufferAttribute | null) ?? null;
    const count = index ? index.count : position.count;
    const triangles = Math.floor(count / 3);
    if (triangles === 0) continue;
    parts.push({ mesh, position, index, triangles });
    triangleCount += triangles;
  }
  const soup = new Float32Array(triangleCount * 9);
  let out = 0;
  for (const { mesh, position, index, triangles } of parts) {
    const e = mesh.matrixWorld.elements;
    for (let t = 0; t < triangles; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
        const x = position.getX(vi);
        const y = position.getY(vi);
        const z = position.getZ(vi);
        soup[out++] = e[0] * x + e[4] * y + e[8] * z + e[12];
        soup[out++] = e[1] * x + e[5] * y + e[9] * z + e[13];
        soup[out++] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
    }
  }
  return weldTriangleSoup(soup);
}
