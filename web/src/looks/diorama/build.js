// Builder: collects many small coloured parts and merges them into a few meshes, one per "bucket".
// Why: the diorama needs thousands of props (detail density is the look), but each separate mesh is a
// draw call. Every part keeps its palette colour as a vertex colour, so one material covers them all.
//
//   const b = new Builder();
//   b.push(x, 0, z, ry);              // move into an object's local frame
//   b.box(w, h, d, C.cream, 0, 0, 0); // y is the BOTTOM of the box, so parts stack by height
//   b.pop();
//   scene.add(b.build());
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lambert, phong } from './light.js';

const _col = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

// Shared materials. Vertex colours carry the palette colour, so a whole bucket is one draw call.
// Lambert/Phong with the pool light (light.js), not PBR: after the palette snap the difference is
// invisible, and on this GPU PBR plus point lights cost most of the frame.
export const MATS = {
  std: lambert({ vertexColors: true }),
  shiny: phong({ vertexColors: true, shininess: 40, specular: 0x3a3a3a }),
  emit: new THREE.MeshBasicMaterial({ vertexColors: true }),
  glass: phong({ vertexColors: true, shininess: 80, specular: 0x666666, transparent: true, opacity: 0.32, depthWrite: false }),
};

/** Makes a geometry ready to merge: indexed, position + normal only, plus a flat colour. */
export function prepGeometry(geo, matrix, hex, glow = 1) {
  let g = geo.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  if (!g.index) {
    const n = g.attributes.position.count;
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  g.applyMatrix4(matrix);
  _col.set(hex);
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    cols[i * 3] = _col.r * glow; cols[i * 3 + 1] = _col.g * glow; cols[i * 3 + 2] = _col.b * glow;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

export class Builder {
  constructor() {
    this.buckets = new Map();
    this.stack = [new THREE.Matrix4()];
  }

  get matrix() { return this.stack[this.stack.length - 1]; }

  /** Enter a local frame: translate, then rotate about Y (and optionally X/Z), then scale. */
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
    _m.compose(_p.set(x, y, z), _q, _s.set(s, s, s));
    this.stack.push(this.matrix.clone().multiply(_m));
    return this;
  }

  pop() { if (this.stack.length > 1) this.stack.pop(); return this; }

  /** Add any geometry centred at (x, y, z) in the current frame. opts: rx ry rz, sx sy sz, bucket, glow. */
  add(geo, hex, x = 0, y = 0, z = 0, opts = {}) {
    _q.setFromEuler(_e.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ'));
    _m.compose(_p.set(x, y, z), _q, _s.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1));
    const world = this.matrix.clone().multiply(_m);
    const bucket = opts.bucket ?? 'std';
    if (!this.buckets.has(bucket)) this.buckets.set(bucket, []);
    this.buckets.get(bucket).push(prepGeometry(geo, world, hex, opts.glow ?? 1));
    geo.dispose?.();
    return this;
  }

  /** Box with its BOTTOM at y. opts.r rounds the edges (toy-like bevel that catches light). */
  box(w, h, d, hex, x, y, z, opts = {}) {
    const r = opts.r ?? 0;
    const geo = r > 0
      ? new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w * 0.45, h * 0.45, d * 0.45))
      : new THREE.BoxGeometry(w, h, d);
    return this.add(geo, hex, x, y + h / 2, z, opts);
  }

  /**
   * Cylinder with its BOTTOM at y. A cylinder tipped on its side (opts.rx or opts.rz set: wheels,
   * rollers) has no bottom, so there y is its CENTRE.
   */
  cyl(rTop, rBot, h, hex, x, y, z, opts = {}) {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, opts.seg ?? 12, 1, opts.open ?? false);
    const tipped = Boolean(opts.rx || opts.rz);
    return this.add(geo, hex, x, tipped ? y : y + h / 2, z, opts);
  }

  /** Sphere centred at (x, y, z). opts.sx/sy/sz squash it into fruit, loaves, domes. */
  sphere(r, hex, x, y, z, opts = {}) {
    const geo = new THREE.SphereGeometry(r, opts.seg ?? 10, opts.rings ?? 7);
    return this.add(geo, hex, x, y, z, opts);
  }

  /** A straight rod between two points (rails, ropes, legs at an angle). */
  rod(a, b, r, hex, opts = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const len = A.distanceTo(B);
    const geo = new THREE.CylinderGeometry(r, r, len, opts.seg ?? 6);
    geo.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    geo.applyQuaternion(q);
    return this.add(geo, hex, A.x, A.y, A.z, opts);
  }

  /** Merge every bucket into one mesh each and return them in a group. */
  build(name = 'built', { castShadow = true } = {}) {
    const group = new THREE.Group();
    group.name = name;
    for (const [bucket, geos] of this.buckets) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      const mat = MATS[bucket] ?? MATS.std;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${name}:${bucket}`;
      const lit = bucket === 'std' || bucket === 'shiny';
      mesh.castShadow = castShadow && lit;
      mesh.receiveShadow = lit || bucket === 'flat';
      if (bucket === 'glass') mesh.renderOrder = 2;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

// 'flat' is a lit bucket that receives shadows but never casts them (floors, decals): cheaper shadow pass.
MATS.flat = MATS.std;

/** Seeded random numbers (mulberry32): the same seed gives the same store every load. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A cheap hash of numbers to 0..1, for per-order variation without any stored state. */
export function hash01(...xs) {
  let h = 2166136261;
  for (const x of xs) { h ^= Math.floor(x * 1000) | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return ((h >>> 0) % 100000) / 100000;
}
