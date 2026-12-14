// Look A, "diorama": the supermarket as a toy-scale cut-away model on a slab, drawn with the
// sloemo01/diorama kit's pixel preset (palette snap, ordered dither, ink contour on white paper).
//
// How it fits together:
//   store.js    the static set (slab, walls, fixtures, gate, benches, dock, van) plus a few live parts
//   details.js  the dressing that makes it read as a real place (roof trusses, lamps, walls, floor, street)
//   islands.js  the 8 product islands: units, counters, padlocks, last-unit plinths
//   stock.js    the full shelves around each island's counted units, emptying as stock leaves
//   cast.js     customers (one thread colour each) and packers, posed by order state
//   light.js    the cheap practical light (pool map + a few state lights)
//   kit/post.js the kit's pixel post pass
//
// Display only (D003): every visual here is read from `state`; nothing decides an outcome.
// Deterministic: update() uses only (state, t). No Math.random, no wall-clock reads in update/render.
import * as THREE from 'three';
import { PixelPost } from './kit/post.js';
import { heroFit } from './kit/camera.js';
import { createDioramaOrbit } from './kit/orbit.js';
import { buildStore, SLAB, DOOR, STAGING } from './store.js';
import { buildDetails, LAMPS } from './details.js';
import { createIslands } from './islands.js';
import { createStock } from './stock.js';
import { createCast } from './cast.js';
import { liveDisplay, MONO } from './signs.js';
import { C } from './palette.js';
import { POOL, paintPoolMap, lambert } from './light.js';

// Quality tiers set the render scale against the canvas. Round 3 ("make it look crisp"): a buffer that is
// not an exact fraction of the screen upscales into uneven, smeared pixels, so the scale is always 1 (one
// buffer pixel per screen pixel) or exactly 1/2 (clean 2 x 2 squares, nearest filtered). Speed comes from
// fewer draw calls and lighter figures, not from resolution.
const TIERS = {
  low: { scale: 0.5, shadow: 1024 },
  medium: { scale: 1, shadow: 2048 },
  high: { scale: 1, shadow: 2048, hidpi: true },
};
const ORDER = ['low', 'medium', 'high'];

// The points the hero framing must keep on screen: the slab block and the tallest tops.
const FIT_POINTS = [];
for (const x of [SLAB.x0, SLAB.x1]) for (const z of [SLAB.z0, SLAB.z1]) {
  FIT_POINTS.push(new THREE.Vector3(x, -SLAB.depth, z), new THREE.Vector3(x, 0, z));
}
FIT_POINTS.push(
  new THREE.Vector3(SLAB.x0, 5.5, SLAB.z0), new THREE.Vector3(SLAB.x0, 4.3, 10.5), // flags on the back wall
  new THREE.Vector3(15.3, 5.5, SLAB.z0), new THREE.Vector3(15.3, 4.3, 10.5), // roof truss ends
  new THREE.Vector3(19.6, 7.5, -9.95), // yard light mast with its flag
  new THREE.Vector3(19.4, 4.7, -1.2), new THREE.Vector3(-13.2, 4.6, 13.0), // street lamps
);

// Gate colours (linear, slightly over 1 so they stay neon after the palette snap).
const GATE = {
  idle: new THREE.Color(C.mintPale).multiplyScalar(0.55),
  amber: new THREE.Color(C.neonAmber).multiplyScalar(1.25),
  green: new THREE.Color(C.neonGreen).multiplyScalar(1.35),
  red: new THREE.Color(C.neonRed).multiplyScalar(1.35),
};
const SOCKET_OFF = new THREE.Color(0x2a3a30);
const SOCKET_ON = new THREE.Color(C.neonGreen).multiplyScalar(1.4);
// The bench under a busy socket is lit warm amber (a lime vest under lime light would vanish);
// the socket ring itself stays green, the permit signal.
const SOCKET_POOL = new THREE.Color('#ffb050').multiplyScalar(0.7);
const GATE_POOL = new THREE.Color();

/** Seconds since the newest event of `kind`, by the core's clock; Infinity if none is recent. */
function sinceEvent(state, kind) {
  const ev = state.recentEvents;
  for (let i = ev.length - 1; i >= 0; i--) {
    if (ev[i].kind === kind) return Math.max(0, (state.uptime || 0) - (Number(ev[i].t) || 0));
  }
  return Infinity;
}

export async function createLook({ renderer, layout, params = {} }) {
  const getParam = (k) => (typeof params.get === 'function' ? params.get(k) : params[k]);
  const scene = new THREE.Scene();
  scene.background = null; // the post pass composites the model onto white paper

  // --- Quality tier: ?quality= locks it; otherwise medium, stepping down if frames stay slow ---
  const asked = getParam('quality');
  // High by default: every tier soaked at 16.8 ms p95 on this machine, so there is no reason to drop resolution.
  let tierName = TIERS[asked] ? asked : 'high';
  let tierLocked = Boolean(TIERS[asked]);

  // --- Shadows: one sun, a static map rendered only when the static set changes ---
  renderer.shadowMap.enabled = true;
  // One shadow-map tap per pixel: hard-edged shadows suit the crisp pixel look and cost a quarter of PCF.
  renderer.shadowMap.type = THREE.BasicShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.domElement.style.imageRendering = 'pixelated'; // the kit's upscale of the capped buffer

  // --- Lights: a darker warm base; the lamps, signs and fridges come from the pool map ---
  // Round 3: ambient (hemisphere + fill) halved and the sun eased, so the practical lamps, the gate and
  // the last-unit plinth carry the light; nothing clips (the post pass also rolls off highlights).
  const sun = new THREE.DirectionalLight(0xffe4c4, 1.2);
  const AIM = new THREE.Vector3(2.2, 0, 1.5);
  sun.position.copy(AIM).add(new THREE.Vector3(-15, 19.5, 17));
  sun.target.position.copy(AIM);
  sun.castShadow = true;
  sun.shadow.bias = -0.00022;
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 21, bottom: -21, near: 1, far: 75 });
  scene.add(sun, sun.target);
  // Round 5 (critics r04: interior ~2 stops under the reference): hemisphere back up so walls and floor
  // lift out of black; highlights stay under clip through the post pass roll-off.
  scene.add(new THREE.HemisphereLight(0xb9c2e0, 0x5a4330, 0.8));
  // (Round 3: the cool fill light is gone, folded into the hemisphere: one less light on every pixel.)
  paintPoolMap(LAMPS);
  POOL.uPoolGain.value = 1.8;
  POOL.uPoolAdd.value = 0.2; // the warm glow a pool adds on the dark floor (light.js)

  // --- The set, dressing, islands, stock and cast ---
  const { dyn } = buildStore(scene, layout);
  const details = buildDetails(scene);
  const islands = createIslands(scene, layout);
  const stock = createStock(scene);
  const cast = createCast(scene);

  // Store clock above the staff door: shows the core's uptime.
  const clock = liveDisplay(1.3, 0.42, {
    w: 320, h: 104, glow: 1.5,
    draw(ctx, w, h, v) {
      ctx.fillStyle = '#10161f'; ctx.fillRect(0, 0, w, h);
      ctx.font = `700 64px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffb52e';
      ctx.fillText(v, w / 2, h / 2 + 2);
    },
  });
  clock.mesh.position.set(10.75, 3.0, -9.93);
  scene.add(clock.mesh);

  // Parcels in the van: one instanced box per dispatched order (up to the slot count).
  const parcelGeo = new THREE.BoxGeometry(0.44, 0.36, 0.5);
  const parcels = new THREE.InstancedMesh(parcelGeo, lambert({ color: C.card }), dyn.van.slots.length);
  parcels.receiveShadow = true;
  parcels.count = 0;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
  dyn.van.slots.forEach(([x, y, z], k) => {
    _q.setFromEuler(_e.set(0, ((k * 37) % 7 - 3) * 0.03, 0)); // a small fixed skew so the stack looks hand-loaded
    parcels.setMatrixAt(k, _m.compose(_p.set(x, y, z), _q, _one));
  });
  scene.add(parcels);

  // --- Camera: the kit's hero pose fitted to the slab; the user may orbit; a shot camera always wins ---
  const camera = new THREE.PerspectiveCamera(20.5, 16 / 9, 1, 400);
  const heroTarget = new THREE.Vector3();
  let aspect = innerWidth / Math.max(1, innerHeight);
  let heroD = heroFit(camera, aspect, heroTarget, FIT_POINTS);
  const orbit = createDioramaOrbit(camera, renderer.domElement, {
    target: heroTarget, minDistance: heroD * 0.3, maxDistance: heroD * 1.6,
    minPolarAngle: 0.15, maxPolarAngle: (80 * Math.PI) / 180, // never under the slab
  });
  let shotCamera = false;

  function setCamera(pos, target, fov) {
    shotCamera = true;
    camera.position.set(...pos);
    orbit.controls.target.set(...target);
    if (fov) camera.fov = fov;
    camera.near = 0.3; camera.far = 400;
    camera.updateProjectionMatrix();
    orbit.controls.update(); // also points the camera at the target
  }

  // Pixel ratio per tier: whole screen pixels only (high may use a HiDPI screen's extra pixels).
  function applyTier() {
    const t = TIERS[tierName];
    // Native screen pixels (capped on HiDPI: 1.5 on medium, 2 on high), so nothing is resampled.
    const dpr = Math.min(devicePixelRatio || 1, t.hidpi ? 2 : 1.5);
    renderer.setPixelRatio(dpr * t.scale);
    if (sun.shadow.mapSize.x !== t.shadow) {
      sun.shadow.mapSize.set(t.shadow, t.shadow);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      renderer.shadowMap.needsUpdate = true;
    }
  }
  applyTier();

  function resize(w, h) {
    aspect = w / Math.max(1, h);
    applyTier();
    if (shotCamera) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      return;
    }
    heroD = heroFit(camera, aspect, heroTarget, FIT_POINTS);
    orbit.controls.target.copy(heroTarget);
    orbit.heroPosition.copy(camera.position);
    orbit.heroTarget.copy(heroTarget);
    orbit.controls.minDistance = heroD * 0.3;
    orbit.controls.maxDistance = heroD * 1.6;
    orbit.controls.update();
  }

  const AUTO_STEP = getParam('autoquality') === '1';
  // --- Automatic step-down: watches real frame times in its own rAF loop (never inside update/render),
  // and drops one tier when the 90th percentile stays over 24 ms for two 2-second windows. ---
  let watchRaf = 0;
  function stopQualityWatch() {
    if (watchRaf) { cancelAnimationFrame(watchRaf); watchRaf = 0; }
  }
  if (AUTO_STEP && !tierLocked) {
    const times = [];
    let last = 0, slowWindows = 0, frames = 0;
    const watch = (now) => {
      watchRaf = 0;
      if (tierLocked) return;
      if (last) times.push(now - last);
      last = now;
      frames++;
      if (times.length >= 120) {
        const sorted = times.sort((a, b) => a - b);
        const p90 = sorted[Math.floor(sorted.length * 0.9)];
        times.length = 0;
        slowWindows = p90 > 24 ? slowWindows + 1 : 0;
        const i = ORDER.indexOf(tierName);
        // Off by default (the user wants full resolution always); ?autoquality=1 turns it back on.
        if (slowWindows >= 2 && i > 0 && frames > 240) {
          tierName = ORDER[i - 1];
          slowWindows = 0;
          applyTier();
          console.info('[diorama] quality stepped down to', tierName);
        }
      }
      if (!tierLocked && ORDER.indexOf(tierName) > 0) watchRaf = requestAnimationFrame(watch);
    };
    watchRaf = requestAnimationFrame(watch);
  }

  // --- Post pass and the slab cut: clip anything (walkers, the van's tail) past the slab edges ---
  const post = new PixelPost(renderer);
  // The planes sit 3 cm outside the slab: exactly on it, the slab's own side faces flickered in and out
  // pixel by pixel (the speckle on the plinth edge in r4/r5 drafts).
  const E = 0.03;
  const clipPlanes = [
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -SLAB.x0 + E),
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), SLAB.x1 + E),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -SLAB.z0 + E),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), SLAB.z1 + E),
  ];
  function setParams(p = {}) {
    const get = (k) => (typeof p.get === 'function' ? p.get(k) : p[k]);
    if (get('dither') != null) post.uniforms.uDither.value = Number(get('dither'));
    if (get('ink') != null) post.uniforms.uInk.value = Number(get('ink'));
    const q = get('quality');
    if (TIERS[q]) { tierName = q; tierLocked = true; stopQualityWatch(); applyTier(); }
  }
  setParams(params);

  const productIndex = new Map();
  const ctx = {
    islands: islands.islands, productIndex,
    benches: dyn.benches, stagingSlots: dyn.staging.slots, stagingY: STAGING.y,
  };
  // State lights in the pool shader: 0 = payment gate, 1..3 = station sockets, 4..5 = last-unit halos.
  const dynPos = POOL.uDynPos.value, dynCol = POOL.uDynCol.value;
  dynPos[0].set(...dyn.gate.light.pos, dyn.gate.light.r);
  dyn.semaphore.sockets.forEach((s, i) => dynPos[1 + i].set(...s.light.pos, s.light.r));

  const ambient = { lastT: -1, extra: 0 };
  function update(state, t, dt) {
    if (t !== ambient.lastT) { if (t < ambient.lastT) ambient.extra = 0; ambient.lastT = t; }
    else ambient.extra += dt || 0;
    const ta = t + ambient.extra; // the ambient clock (see the note at details.update below)
    // Islands appear once the product names are known; then they show stock, holds and locks.
    if (islands.ensure(state.products)) renderer.shadowMap.needsUpdate = true; // the fixtures joined the static set
    productIndex.clear();
    state.products.forEach((p, i) => productIndex.set(p.name, i));
    islands.update(state, ta);
    stock.update(state, islands.islands);

    // Last-unit halos throw a small amber pool (two at most).
    let halo = 0;
    for (const isl of islands.islands) {
      const d = isl.built;
      if (halo < 2 && d && d.halo.visible) {
        const [x, , z] = isl.spec.pos;
        dynPos[4 + halo].set(x + 1.12, d.fixture.top + 1.1, z + 0.05, 2.6);
        dynCol[4 + halo].setRGB(2.2, 1.25, 0.3); // the brightest pool in the store, with the gate

        halo++;
      }
    }
    for (let k = halo; k < 2; k++) dynCol[4 + k].setRGB(0, 0, 0);

    // Customers and packers.
    const { benchOrders, nearDoor } = cast.update(state, ta, ctx); // idle sways and packing keep moving

    // Entrance doors slide open while someone is near them.
    const open = THREE.MathUtils.clamp(1 - (nearDoor - 1.6) / 2.2, 0, 1);
    for (const d of dyn.doors) d.group.position.z = DOOR.z + d.side * (0.5 + 0.95 * open);

    // Payment gate: red just after a failed payment, a green flash on each payment,
    // amber while any order is reserved and waiting to pay, else a dim idle glow.
    const failedAgo = sinceEvent(state, 'payment_failed');
    const paidAgo = sinceEvent(state, 'paid');
    let gate = GATE.idle, glow = 0.6;
    if (failedAgo < 1.2) { gate = GATE.red; glow = 3.2; }
    else if (paidAgo < 0.45) { gate = GATE.green; glow = 3.6 * (1 - paidAgo / 0.45) + 1.4; }
    else if ((state.stageCounts.RESERVED || 0) > 0) { gate = GATE.amber; glow = 2.2; }
    dyn.gate.mat.color.copy(gate);
    dynCol[0].copy(GATE_POOL.copy(gate).multiplyScalar(glow * 0.55));

    // Packing benches and the semaphore sockets: one lit socket per station permit in use.
    const inUse = new Set(benchOrders);
    dyn.benches.forEach((b, i) => { b.box.visible = inUse.has(i); });
    dyn.semaphore.sockets.forEach((s, i) => {
      const on = inUse.has(i);
      s.mat.color.copy(on ? SOCKET_ON : SOCKET_OFF);
      s.glowMat.opacity = on ? 0.1 : 0;
      if (on) dynCol[1 + i].copy(SOCKET_POOL); else dynCol[1 + i].setRGB(0, 0, 0);
    });
    dyn.semaphore.board.set({ busy: state.stations.busyCount, waiting: state.stations.waiting });

    // Parcels in the van: one per dispatched order.
    parcels.count = Math.min(dyn.van.slots.length, state.stageCounts.DISPATCHED || 0);

    // Manager console: GIL / accepting on the left screen, totals on the right.
    const sc = state.stageCounts;
    dyn.console.screens[0].set([
      { t: state.gilEnabled === false ? 'NO GIL' : 'GIL ON', c: state.gilEnabled === false ? '#46ff7a' : '#ffb52e' },
      { t: state.accepting === false ? 'CLOSED' : 'OPEN', c: state.accepting === false ? '#ff3b30' : '#46ff7a' },
    ]);
    dyn.console.screens[1].set([
      { t: `PAID ${(sc.PAID || 0) + (sc.PREPARING || 0) + (sc.DISPATCHED || 0)}`, c: '#46ff7a' },
      { t: `REJ  ${sc.REJECTED || 0}`, c: '#ff3b30' },
      { t: `SENT ${sc.DISPATCHED || 0}`, c: '#b4fbff' },
    ]);

    // Store clock: the core's uptime, to a tenth of a second.
    const up = Math.max(0, state.uptime || 0);
    const mm = String(Math.floor(up / 60)).padStart(2, '0');
    const ss = (up % 60).toFixed(1).padStart(4, '0');
    clock.set(`${mm}:${ss}`);

    // Ambient loops (ceiling fans, flags, the wall TV) run on their own clock: world time t, plus the
    // time spent with t held still (a replay stops at its end), so the store keeps breathing after it.
    // A re-render at the same t (dt = 0) gives the same frame, so stills stay deterministic.
    details.update(ta);
  }

  function render() {
    // Close in, the roof layer lifts off so the trusses never block the shelves (it shows from afar).
    details.roof.visible = camera.position.distanceTo(heroTarget) > heroD * 0.7;
    renderer.clippingPlanes = clipPlanes;
    post.render(scene, camera, () => { renderer.clippingPlanes = []; });
  }
  window.__dio = { renderer, scene, camera, post, tier: () => tierName };

  return { scene, camera, setCamera, setParams, resize, update, render, dispose: stopQualityWatch };
}
