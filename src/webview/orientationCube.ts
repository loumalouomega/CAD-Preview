import * as THREE from "three";
import { NavigationCube } from "kkss-common/navigationCube";

/** One transparent, screen-aligned texture, rendered through the viewer's
 * existing scissor pass. No additional WebGL context or DOM overlay. */
export class OrientationCube {
  readonly scene = new THREE.Scene();
  readonly viewCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private readonly marker = new NavigationCube();
  private readonly texture = new THREE.CanvasTexture(this.marker.canvas);
  private readonly plane = new THREE.PlaneGeometry(2, 2);
  private readonly material = new THREE.MeshBasicMaterial({
    map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });

  constructor() {
    this.viewCamera.position.z = 1;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.scene.add(new THREE.Mesh(this.plane, this.material));
  }

  syncCamera(dir: THREE.Vector3, up: THREE.Vector3): void {
    if (this.marker.draw(dir.toArray(), up.toArray())) this.texture.needsUpdate = true;
  }

  pick(ndcX: number, ndcY: number) {
    return this.marker.pick((ndcX + 1) / 2, (1 - ndcY) / 2);
  }

  dispose(): void {
    this.plane.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/** Fraction of a face (from each edge) that counts as the edge/corner band: the 3×3 grid's outer thirds. */
const EDGE_BAND = 0.5 - 1 / 6;

/**
 * Maps a point on the surface of the unit cube (half-size 0.5, centred at the
 * origin) to one of the 26 standard view directions: a coordinate beyond the
 * band contributes its sign, the rest contribute 0 — so the middle of a face
 * is a face view, the strips along its borders are edge views and the square
 * corners are corner views. The result is a unit vector.
 */
export function snapDirectionFromHit(p: THREE.Vector3): THREE.Vector3 {
  const q = (v: number): number => (Math.abs(v) > EDGE_BAND ? Math.sign(v) : 0);
  const d = new THREE.Vector3(q(p.x), q(p.y), q(p.z));
  // A point on the surface always has one coordinate at ±0.5, so d is never zero; keep a safe fallback.
  return d.lengthSq() === 0 ? faceNormalToDirection(p) : d.normalize();
}

/** Snaps a (near axis-aligned) face normal to the dominant unit axis direction. */
export function faceNormalToDirection(n: THREE.Vector3): THREE.Vector3 {
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  if (ax >= ay && ax >= az) return new THREE.Vector3(Math.sign(n.x), 0, 0);
  if (ay >= az) return new THREE.Vector3(0, Math.sign(n.y), 0);
  return new THREE.Vector3(0, 0, Math.sign(n.z));
}
