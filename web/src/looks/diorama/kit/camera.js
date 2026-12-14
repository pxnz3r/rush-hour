// Ported from the sloemo01/diorama kit (MIT, see LICENSE-diorama-kit.txt), templates/camera.js.
// The hero camera: azimuth 45, elevation 33, fov 20.5 (a long lens, near-orthographic miniature). The
// distance is solved, not typed: bisect until every fit point lands inside fillX/fillY of the frame.
// Change for Rush Hour: heroFit() also solves the aim point, so the slab is centred and whole in any
// window shape (the round-1 build aimed at a fixed point and cropped the yard in a narrow window).
import * as THREE from 'three';

export const CAMERA = {
  fov: 20.5,
  azimuth: (45.0 * Math.PI) / 180,
  elevation: (33.0 * Math.PI) / 180,
  fillX: 0.92,
  fillY: 0.9,
  subjectScale: 1.0,
};

export function cameraDirection(out = new THREE.Vector3()) {
  const ce = Math.cos(CAMERA.elevation);
  return out.set(ce * Math.cos(CAMERA.azimuth), Math.sin(CAMERA.elevation), ce * Math.sin(CAMERA.azimuth));
}

function basis() {
  const dir = cameraDirection();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  return { dir, right, up };
}

function fits(target, dir, right, up, aspect, distance, points) {
  const tanHalf = Math.tan((CAMERA.fov * Math.PI) / 360);
  const p = new THREE.Vector3();
  for (const fit of points) {
    p.subVectors(fit, target);
    const depth = distance - p.dot(dir);
    if (depth < 0.4) return false;
    if (Math.abs(p.dot(right) / (depth * tanHalf * aspect)) > CAMERA.fillX) return false;
    if (Math.abs(p.dot(up) / (depth * tanHalf)) > CAMERA.fillY) return false;
  }
  return true;
}

export function solveDistance(aspect, target, points) {
  const { dir, right, up } = basis();
  let lo = 5, hi = 600;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) * 0.5;
    if (fits(target, dir, right, up, Math.max(0.2, aspect), mid, points)) hi = mid; else lo = mid;
  }
  return hi;
}

/**
 * Hero pose that frames `points` (the slab's corners and tallest tops) centred, whatever the aspect.
 * Solves distance, then nudges the aim point by the off-centre of the projected points, three times.
 * Writes the aim point into `target`. Returns the solved distance.
 */
export function heroFit(camera, aspect, target, points) {
  const { dir, right, up } = basis();
  const tanHalf = Math.tan((CAMERA.fov * Math.PI) / 360);
  const a = Math.max(0.2, aspect);
  // Start from the centre of the points.
  target.set(0, 0, 0);
  for (const p of points) target.add(p);
  target.multiplyScalar(1 / points.length);
  const q = new THREE.Vector3();
  let d = 0;
  for (let iter = 0; iter < 4; iter++) {
    d = solveDistance(a, target, points);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of points) {
      q.subVectors(p, target);
      const depth = d - q.dot(dir);
      const x = q.dot(right) / (depth * tanHalf * a), y = q.dot(up) / (depth * tanHalf);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    target.addScaledVector(right, ((x0 + x1) / 2) * d * tanHalf * a);
    target.addScaledVector(up, ((y0 + y1) / 2) * d * tanHalf);
  }
  d = solveDistance(a, target, points) / Math.max(0.1, CAMERA.subjectScale);
  camera.fov = CAMERA.fov;
  camera.position.copy(target).addScaledVector(dir, d);
  camera.lookAt(target);
  camera.aspect = a;
  camera.near = Math.max(0.3, d * 0.05); // the user may orbit in to 0.3 d
  camera.far = d * 3 + 80;
  camera.updateProjectionMatrix();
  return d;
}
