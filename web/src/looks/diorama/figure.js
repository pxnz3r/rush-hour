// A light toy figure for the crowd (round 3).
//
// Why not the kit's clothed rig: it is ~13,000 vertices a figure with a sculpted face, and 50 of them were
// half the frame's triangles on this GPU; seen at 40-120 px the face read as "uncanny". This figure keeps
// the kit's skeleton (same joint names and lengths, so kit/poses.js drives it unchanged) but is built from
// a few low-sided shapes, ~500 vertices, with no face: a painted wooden toy, like the kit's model railway
// people seen from afar.
import * as THREE from 'three';
import { RIG } from './kit/people.js';

const _mats = new Map();
/** A colour holder the baker reads (only .color and .userData are used). Cached per hex. */
export function paint(hex, role) {
  const key = hex + (role ?? '');
  if (!_mats.has(key)) {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    if (role) m.userData.role = role;
    _mats.set(key, m);
  }
  return _mats.get(key);
}

function part(parent, geo, mat, x, y, z, rot, scale) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rot) m.rotation.set(...rot);
  if (scale) m.scale.set(...scale);
  parent.add(m);
  return m;
}
const cyl = (rt, rb, h, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = (r, w = 8, hh = 6, th = Math.PI) => new THREE.SphereGeometry(r, w, hh, 0, Math.PI * 2, 0, th);

/**
 * opts: skin, hair, top, trim, bottom, shoe (materials from paint()), topStyle ('tee'|'jacket'|'hoodie'|
 * 'puffer'), sleeve ('short'|'long'), hairStyle ('short'|'long'|'bun'|'buzz'|'bald'), hat (null|'cap'|
 * 'beanie'), hatMat, backpack (material or null), bag (material or null), vest (true for packers).
 * Returns { group, joints } with the kit rig's joint names.
 */
export function buildToy(o) {
  const J = {};
  const root = new THREE.Group();
  const bulk = o.topStyle === 'puffer' ? 1.14 : o.topStyle === 'jacket' || o.topStyle === 'hoodie' ? 1.06 : 1;

  const pelvis = new THREE.Group();
  pelvis.position.y = RIG.hipY;
  root.add(pelvis);
  J.pelvis = pelvis;
  part(pelvis, cyl(0.15, 0.14, 0.17, 8), o.bottom, 0, -0.03, 0, null, [1, 1, 0.68]);

  const torso = new THREE.Group();
  torso.position.y = 0.02;
  pelvis.add(torso);
  J.torso = torso;
  // Body: a tapered octagon, wider at the shoulders, squashed front to back.
  part(torso, cyl(0.185 * bulk, 0.15 * bulk, 0.44, 8), o.top, 0, 0.24, 0, null, [1, 1, 0.64]);
  // Shoulder cap rounds the top edge so the silhouette is not a can.
  part(torso, ball(0.185 * bulk, 8, 3, Math.PI * 0.5), o.top, 0, 0.44, 0, null, [1, 0.32, 0.64]);
  if (o.topStyle === 'jacket' || o.topStyle === 'hoodie' || o.topStyle === 'puffer') {
    // Open front: a darker strip down the chest reads as a zip line at toy scale.
    part(torso, box(0.05, 0.42, 0.02), o.trim, 0, 0.24, 0.118 * bulk);
  }
  if (o.topStyle === 'puffer') for (const y of [0.14, 0.3]) part(torso, cyl(0.19, 0.19, 0.03, 8), o.trim, 0, y, 0, null, [1, 1, 0.66]);
  if (o.topStyle === 'hoodie') part(torso, ball(0.13, 8, 4, Math.PI * 0.5), o.top, 0, 0.5, -0.07, [-0.9, 0, 0], [1, 0.8, 0.9]);
  if (o.vest) {
    // Hi-vis: two pale reflective hoops and a hazard shoulder band, the packer's signature at 30 px.
    for (const y of [0.16, 0.3]) part(torso, cyl(0.19, 0.18, 0.04, 8), o.reflect, 0, y, 0, null, [1, 1, 0.68]);
  }
  if (o.backpack) part(torso, box(0.26, 0.3, 0.13), o.backpack, 0, 0.27, -0.17);
  // Neck.
  part(torso, cyl(0.045, 0.05, 0.08, 6), o.skin, 0, 0.52, 0);

  const head = new THREE.Group();
  head.position.y = RIG.headY;
  torso.add(head);
  J.head = head;
  // A plain head (no face): an egg shape, slightly deeper than wide.
  part(head, ball(0.1, 8, 6), o.skin, 0, 0.09, 0, null, [0.95, 1.08, 1]);
  const hs = o.hat ? 'short' : o.hairStyle;
  if (hs !== 'bald') {
    const capR = hs === 'buzz' ? 0.103 : 0.108;
    part(head, ball(capR, 8, 3, Math.PI * 0.55), o.hair, 0, 0.1, -0.008, [-0.25, 0, 0], [0.98, 1.05, 1.03]);
    if (hs === 'long') part(head, box(0.19, 0.2, 0.07), o.hair, 0, 0.04, -0.07);
    if (hs === 'bun') part(head, ball(0.05, 6, 4), o.hair, 0, 0.19, -0.06);
  }
  if (o.hat === 'cap') {
    part(head, ball(0.112, 8, 3, Math.PI * 0.5), o.hatMat, 0, 0.12, 0);
    part(head, box(0.18, 0.015, 0.11), o.hatMat, 0, 0.125, 0.1);
  } else if (o.hat === 'beanie') {
    part(head, ball(0.115, 8, 4, Math.PI * 0.55), o.hatMat, 0, 0.11, -0.005, null, [1, 1.25, 1]);
  }

  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * RIG.shoulderX * bulk, RIG.shoulderY, 0);
    torso.add(shoulder);
    const long = o.sleeve === 'long' || o.topStyle !== 'tee';
    part(shoulder, cyl(0.052 * bulk, 0.045, RIG.upperArm, 6), o.top, 0, -RIG.upperArm / 2, 0);
    const elbow = new THREE.Group();
    elbow.position.y = -RIG.upperArm;
    shoulder.add(elbow);
    part(elbow, cyl(0.044, 0.038, RIG.foreArm, 6), long ? o.top : o.skin, 0, -RIG.foreArm / 2, 0);
    const wrist = new THREE.Group();
    wrist.position.y = -RIG.foreArm + 0.01;
    elbow.add(wrist);
    part(wrist, box(0.06, 0.09, 0.05), o.glove ?? o.skin, 0, -0.04, 0);
    if (s < 0 && o.bag) {
      // A shoulder bag on the left side, hanging from the shoulder joint.
      part(shoulder, box(0.025, 0.4, 0.02), o.trim, -0.02, -0.12, 0);
      part(shoulder, box(0.09, 0.22, 0.28), o.bag, -0.07, -0.36, 0.02);
    }
    J[s < 0 ? 'shoulderL' : 'shoulderR'] = shoulder;
    J[s < 0 ? 'elbowL' : 'elbowR'] = elbow;
    J[s < 0 ? 'wristL' : 'wristR'] = wrist;

    const hip = new THREE.Group();
    hip.position.set(s * RIG.hipX, -0.04, 0);
    pelvis.add(hip);
    part(hip, cyl(0.072, 0.06, RIG.thigh, 6), o.bottom, 0, -RIG.thigh / 2, 0);
    const knee = new THREE.Group();
    knee.position.y = -RIG.thigh;
    hip.add(knee);
    part(knee, cyl(0.058, 0.048, RIG.shin, 6), o.bottom, 0, -RIG.shin / 2, 0);
    const ankle = new THREE.Group();
    ankle.position.y = -RIG.shin;
    knee.add(ankle);
    part(ankle, box(0.1, 0.07, 0.22), o.shoe, 0, 0.01, 0.04);
    J[s < 0 ? 'hipL' : 'hipR'] = hip;
    J[s < 0 ? 'kneeL' : 'kneeR'] = knee;
    J[s < 0 ? 'ankleL' : 'ankleR'] = ankle;
  }
  return { group: root, joints: J };
}
