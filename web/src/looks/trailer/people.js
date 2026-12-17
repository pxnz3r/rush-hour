// People: rigged CC0 mannequins (Quaternius Universal Animation Library) as customers and packers.
// Where each figure stands, and which clip it plays, is a pure function of the state and t:
// customer = one open order (accent colour from its id, glowing basket); packer = one packer thread.
// Clip time is set from t directly (no mixer clock), so the same (state, t) gives the same pose.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { accentFor, hash01, clamp, smooth } from './util.js';

const ENTRANCE = new THREE.Vector3(-14, 0, 7);
const CLOTH = [0x1a1c22, 0x2a2420, 0x1d2430, 0x302024, 0x22282a, 0x15161a, 0x3a3230];

// Body material: dark clothing with a fresnel rim in the order's accent colour (backlit-silhouette read).
function bodyMaterial(color, rim, rimK) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.0, envMapIntensity: 0.5 });
  m.userData.rim = { value: new THREE.Color(rim).multiplyScalar(rimK) };
  m.onBeforeCompile = (s) => {
    s.uniforms.uRim = m.userData.rim;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float fr = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 4.0);
totalEmissiveRadiance += uRim * fr;`);
  };
  m.customProgramCacheKey = () => 'rim-body';
  return m;
}

export function createPeople({ gltf, layout, maxCustomers = 14, maxStaff = 6 }) {
  const group = new THREE.Group();
  if (!gltf) return { group, update() {} };
  const clips = Object.fromEntries(gltf.animations.map((a) => [a.name, a]));
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.5, metalness: 0.3 });
  const basketGeo = new THREE.BoxGeometry(0.34, 0.16, 0.24);
  basketGeo.translate(0, -0.12, 0);

  function makeFigure(i, staff) {
    const root = cloneSkinned(gltf.scene);
    const accent = new THREE.Color(0xffffff);
    const body = bodyMaterial(staff ? 0x3a4a1a : CLOTH[i % CLOTH.length], accent, staff ? 0.6 : 1.4);
    root.traverse((o) => {
      if (o.isMesh) {
        o.material = Array.isArray(o.material) ? o.material.map((mm) => (mm.name === 'M_Joints' ? jointMat : body)) : (o.material.name === 'M_Joints' ? jointMat : body);
        o.castShadow = true;
        o.frustumCulled = false;
      }
    });
    const basketMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const basket = new THREE.Mesh(basketGeo, basketMat);
    // Basket carried at the right hip (on the root, not the hand bone: the armature scale makes
    // bone-space sizes unreliable, and a steady basket reads better at mid distance).
    if (!staff) { basket.position.set(-0.3, 0.82, 0.08); basket.scale.setScalar(0.8); root.add(basket); }
    const mixer = new THREE.AnimationMixer(root);
    root.visible = false;
    group.add(root);
    return { root, body, basket, basketMat, mixer, actions: {}, clip: null, staff };
  }
  const customers = Array.from({ length: maxCustomers }, (_, i) => makeFigure(i, false));
  const staff = Array.from({ length: maxStaff }, (_, i) => makeFigure(i, true));

  // Play clip `name` at time (t * speed + phase); stop the previous clip.
  function pose(f, name, t, speed = 1, phase = 0) {
    const clip = clips[name] || clips.Idle_Loop;
    if (!clip) return;
    let a = f.actions[clip.name];
    if (!a) { a = f.actions[clip.name] = f.mixer.clipAction(clip); }
    if (f.clip !== a) { f.clip?.stop(); a.play(); f.clip = a; }
    a.time = ((t * speed + phase) % clip.duration + clip.duration) % clip.duration;
    f.mixer.update(0);
  }
  const tmp = new THREE.Vector3(), from = new THREE.Vector3(), to = new THREE.Vector3();
  function place(f, a, b, p, faceTo) {
    tmp.lerpVectors(a, b, smooth(0, 1, p));
    f.root.position.copy(tmp);
    const dx = (faceTo ? faceTo.x - tmp.x : b.x - a.x), dz = (faceTo ? faceTo.z - tmp.z : b.z - a.z);
    if (Math.abs(dx) + Math.abs(dz) > 1e-4) f.root.rotation.y = Math.atan2(dx, dz);
  }
  const shelfFront = (state, name) => {
    const i = state.products.findIndex((p) => p.name === name);
    const s = layout.shelves[Math.max(0, i)];
    return new THREE.Vector3(s.pos[0] + 0.4, 0, s.pos[2] + s.size[2] / 2 + 0.5);
  };
  const g = layout.paymentGate.pos;

  function update(state, t) {
    // ---- customers: one per open order, ordered by id ----
    const orders = [];
    for (const [stage, list] of Object.entries(state.ordersByStage)) for (const o of list) orders.push({ ...o, stage });
    orders.sort((a, b) => a.id - b.id);
    const queue = { RESERVED: 0, WAIT: 0 };
    // Open orders first; then a few that just finished (walking out), so a rush of rejections
    // never floods the frame with leaving figures.
    const FINAL = ['DISPATCHED', 'REJECTED', 'PAYMENT_FAILED', 'CANCELLED'];
    const open = orders.filter((o) => !FINAL.includes(o.stage));
    const leaving = orders.filter((o) => FINAL.includes(o.stage) && o.since < 3.5).slice(-4);
    const shown = [...open, ...leaving].slice(0, customers.length);
    customers.forEach((f, i) => {
      const o = shown[i];
      f.root.visible = !!o;
      if (!o) return;
      const ph = hash01(o.id) * 10;
      const acc = accentFor(o.id);
      const failed = ['REJECTED', 'PAYMENT_FAILED', 'CANCELLED'].includes(o.stage);
      f.body.userData.rim.value.copy(failed ? new THREE.Color(0xff3a2a) : acc).multiplyScalar(0.6);
      f.basketMat.color.copy(failed ? new THREE.Color(0xff2a1a) : acc).multiplyScalar(failed ? 2 : 2.5);
      const first = Object.keys(o.lines || {})[0] || state.products[0]?.name;
      const shelf = shelfFront(state, first);
      shelf.x += (hash01(o.id + 'x') - 0.5) * 1.6;
      const s = o.since || 0;
      if (o.stage === 'RECEIVED') {
        const p = clamp(s / 3, 0, 1);
        place(f, ENTRANCE, shelf, p, p >= 1 ? new THREE.Vector3(shelf.x, 0, shelf.z - 1) : null);
        pose(f, p < 1 ? 'Walk_Loop' : 'PickUp_Table', t, 1, ph);
      } else if (o.stage === 'RESERVED') {
        const k = queue.RESERVED++;
        to.set(g[0] - 2.6 - k * 0.85, 0, g[2] + 0.6 + (k % 2) * 0.25);
        const p = clamp(s / 2, 0, 1);
        place(f, shelf, to, p, p >= 1 ? new THREE.Vector3(to.x + 2, 0, to.z) : null);
        pose(f, p < 1 ? 'Walk_Loop' : 'Idle_Loop', t, 1, ph);
      } else if (o.stage === 'PAID' || o.stage === 'PREPARING') {
        const k = queue.WAIT++;
        to.set(9.6 + (k % 4) * 0.8, 0, 3.4 - Math.floor(k / 4) * 0.8);
        from.set(g[0], 0, g[2]);
        const p = clamp(s / 2, 0, 1);
        place(f, from, to, p, p >= 1 ? new THREE.Vector3(12, 0, -2) : null);
        pose(f, p < 1 ? 'Walk_Loop' : (k % 3 === 0 ? 'Idle_Talking_Loop' : 'Idle_Loop'), t, 1, ph);
      } else if (o.stage === 'DISPATCHED') {
        from.set(11, 0, 4); to.set(16.5, 0, 7.2);
        place(f, from, to, clamp(s / 3.5, 0, 1));
        pose(f, 'Walk_Loop', t, 1.1, ph);
      } else {
        from.copy(shelf); to.copy(ENTRANCE);
        place(f, from, to, clamp(s / 3.5, 0, 1));
        pose(f, 'Walk_Loop', t, 1.15, ph);
      }
    });

    // ---- staff: packer threads. Busy ones work a bench, waiting ones queue on the rope line ----
    const packers = Object.keys(state.workers || {}).filter((k) => k.startsWith('packer')).sort();
    const busy = Object.keys(state.stations.busy || {}).sort();
    let waitK = 0, idleK = 0;
    const wl = layout.waitLine;
    staff.forEach((f, i) => {
      const name = packers[i];
      f.root.visible = !!name;
      if (!name) return;
      const ph = hash01(name) * 10;
      f.body.userData.rim.value.set(0xffb020).multiplyScalar(0.6);
      const bi = busy.indexOf(name);
      if (bi >= 0 && bi < layout.benches.length) {
        const b = layout.benches[bi].pos;
        f.root.position.set(b[0] - 1.0, 0, b[2] + 0.1);
        f.root.rotation.y = Math.PI / 2;
        pose(f, 'Interact', t, 0.8, ph);
      } else if (String(state.workers[name]).includes('wait') && waitK < wl.maxVisible) {
        const k = waitK++;
        f.root.position.set(wl.start[0], 0, wl.start[2] + wl.dir[2] * wl.step * (wl.maxVisible - 1 - k));
        f.root.rotation.y = Math.PI;
        pose(f, 'Idle_Loop', t, 1, ph);
      } else {
        const k = idleK++;
        f.root.position.set(13.6 - k * 0.9, 0, -8.6 + (k % 2) * 0.4);
        f.root.rotation.y = -Math.PI * 0.75;
        pose(f, k % 2 ? 'Idle_Talking_Loop' : 'Idle_Loop', t, 1, ph);
      }
    });
  }
  return { group, update };
}
