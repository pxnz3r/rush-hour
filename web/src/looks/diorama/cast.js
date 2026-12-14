// The cast: customers (one per order thread, coloured by the customer thread) and the six packers.
//
// Round 3: the whole crowd is ONE skinned mesh, so all 50 figures cost one draw call. Each figure is a light
// toy (figure.js, ~500 vertices, no face) on the kit's skeleton; its bones join one big shared skeleton.
// A figure's root bone places it in the store; scaling that root bone to zero hides it. The carried basket
// hangs from an extra bone under the right wrist, hidden the same way. Where a figure stands is a pure
// function of the order's visit (its events and their ages): see placeVisit. Everyone walks in through
// the entrance, shops, pays, and leaves through a door before shrinking away outside, so nobody pops
// in or vanishes in the middle of the store.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setPose } from './kit/people.js';
import { STAND, REACH_FWD, walkPose, mixPose } from './kit/poses.js';
import { Builder, prepGeometry, hash01, rng } from './build.js';
import { C, threadColour } from './palette.js';
import { lambert } from './light.js';
import { DOOR, EXIT, STAFF_SPOTS } from './store.js';
import { buildToy, paint } from './figure.js';

const MAX_CUSTOMERS = 44;
const PACKERS = 6;
// Figures cast no shadow (the sun's map is static); a soft blob under each one grounds them instead.
const FIG_MAT = lambert({ vertexColors: true });

const SKIN = ['#f4d5b8', '#e3b892', '#cf9a6f', '#b07a50', '#8a5a36', '#5f3b22'];
const HAIR = ['#2a211d', '#4a3426', '#7a5232', '#c89c5a', '#2a211d'];
const BOTTOMS = ['#273555', '#3e4247', '#5c6166', '#83501f', '#334468', '#221f26'];
const ACCENTS = ['#2f6fcf', '#f5c93b', '#3e4247', '#e8473c', '#3aa190', '#b14fb5'];

function customerToy(i) {
  const r = rng(1000 + i * 37);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const top = paint(C.red, 'top');            // recoloured per order to the customer thread's colour
  const trim = paint('#9a2a20', 'trim');       // a darker shade of the same, recoloured with it
  const person = buildToy({
    skin: paint(pick(SKIN)), hair: paint(pick(HAIR)), top, trim, bottom: paint(pick(BOTTOMS)),
    shoe: paint(pick(['#5e3714', '#16151a', '#eeeadf', '#e8473c'])),
    topStyle: pick(['tee', 'tee', 'jacket', 'hoodie', 'tee', 'puffer', 'jacket']),
    sleeve: pick(['short', 'long', 'long']), hairStyle: pick(['short', 'long', 'bun', 'buzz', 'short', 'long', 'bald']),
    hat: pick([null, null, null, 'beanie', 'cap', null, null, null]), hatMat: paint(pick(ACCENTS)),
    backpack: r() < 0.2 ? paint(pick(ACCENTS)) : null, bag: r() < 0.35 ? paint(pick(ACCENTS)) : null,
  });
  // Body proportions vary, so a crowd is not a row of clones.
  const height = 0.9 + r() * 0.17, build = 0.92 + r() * 0.2;
  person.group.scale.set(build, height, build);
  return person;
}

function packerToy(i) {
  const r = rng(77 + i * 13);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  return buildToy({
    skin: paint(SKIN[(i * 2 + 1) % SKIN.length]), hair: paint(pick(HAIR)), top: paint(C.hivis),
    trim: paint(C.hazard), bottom: paint('#273555'), shoe: paint('#16151a'), topStyle: 'jacket', sleeve: 'long',
    hairStyle: pick(['short', 'buzz', 'bun']), hat: 'cap', hatMat: paint(C.mint), glove: paint('#3e4247'),
    vest: true, reflect: paint(C.reflect),
  });
}

/** A hand basket, origin at the grip, hanging down. */
function basketGeometry() {
  const b = new Builder();
  b.box(0.36, 0.2, 0.24, C.red, 0, -0.4, 0, { r: 0.025 });
  b.box(0.32, 0.02, 0.2, C.redDark, 0, -0.205, 0);
  for (const s of [-1, 1]) b.box(0.02, 0.2, 0.02, C.redDark, s * 0.12, -0.22, 0);
  b.box(0.26, 0.025, 0.025, C.redDark, 0, -0.05, 0);
  b.box(0.1, 0.1, 0.08, C.yellow, -0.08, -0.25, 0.04);
  b.box(0.08, 0.13, 0.08, C.milk, 0.08, -0.25, -0.02);
  b.sphere(0.05, C.avocado, 0.02, -0.18, 0.06, { seg: 6, rings: 4 });
  return b.build('basket').children[0].geometry;
}

/**
 * Bakes many toy rigs into one SkinnedMesh. Each rig joint becomes a bone; each figure gets a root bone
 * (placement) and a basket bone under its right wrist. Returns per-figure handles.
 */
function bakeCrowd(people, basketGeo) {
  const bones = [], geos = [], figs = [];
  let vOffset = 0;
  const addGeo = (geo, boneIdx) => {
    const n = geo.attributes.position.count;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { si[i * 4] = boneIdx; sw[i * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    geos.push(geo);
    const start = vOffset;
    vOffset += n;
    return [start, n];
  };
  for (const person of people) {
    const root = person.group;
    root.updateMatrixWorld(true);
    const jointName = new Map(Object.entries(person.joints).map(([k, g]) => [g, k]));
    const rootBone = new THREE.Bone();
    const boneIndex = new Map([[root, bones.length]]);
    const world = new Map([[root, new THREE.Matrix4()]]);
    bones.push(rootBone);
    const joints = {};
    root.traverse((o) => {
      if (!jointName.has(o)) return;
      let p = o.parent;
      while (p && !boneIndex.has(p)) p = p.parent;
      const bone = new THREE.Bone();
      // Bone local transform = parent joint's world inverse x this joint's world.
      world.get(p).clone().invert().multiply(o.matrixWorld).decompose(bone.position, bone.quaternion, bone.scale);
      bones[boneIndex.get(p)].add(bone);
      boneIndex.set(o, bones.length);
      world.set(o, o.matrixWorld.clone());
      bones.push(bone);
      joints[jointName.get(o)] = bone;
    });
    const topRanges = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      let p = o.parent;
      while (p && !boneIndex.has(p)) p = p.parent;
      const range = addGeo(prepGeometry(o.geometry, o.matrixWorld, o.material.color), boneIndex.get(p));
      const role = o.material.userData.role;
      if (role === 'top') topRanges.push([...range, 1]);
      if (role === 'trim') topRanges.push([...range, 0.6]);
    });
    // The basket bone: a child of the right wrist, turned to hang across the hand.
    const basketBone = new THREE.Bone();
    basketBone.rotation.y = Math.PI / 2;
    joints.wristR.add(basketBone);
    const bi = bones.length;
    bones.push(basketBone);
    // Its geometry is placed at the wrist's bind position, so the bind pose lines up.
    const wristWorld = world.get(person.joints.wristR).clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    addGeo(prepGeometry(basketGeo, wristWorld, '#ffffff'), bi);
    figs.push({ root: rootBone, joints, basket: basketBone, topRanges, topHex: null });
  }
  // The basket keeps its own colours: copy them over the white placeholder.
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const mesh = new THREE.SkinnedMesh(merged, FIG_MAT);
  for (const f of figs) mesh.add(f.root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, figs };
}

/** Recolour a figure's top (only when the colour changes). */
function setTop(fig, attr, hex) {
  if (fig.topHex === hex) return;
  fig.topHex = hex;
  const col = new THREE.Color(hex);
  for (const [start, n, k] of fig.topRanges) {
    for (let i = start; i < start + n; i++) attr.setXYZ(i, col.r * k, col.g * k, col.b * k);
  }
  attr.needsUpdate = true;
}

// --- Paths ----------------------------------------------------------------------------------
/** A polyline walked at constant speed. at(d) gives position and heading at distance d. */
class Path {
  constructor(pts) {
    this.pts = pts;
    this.len = [0];
    for (let i = 1; i < pts.length; i++) this.len.push(this.len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.total = this.len[this.len.length - 1];
  }
  at(d) {
    const p = this.pts;
    if (p.length === 1 || d <= 0) {
      const h = p.length > 1 ? Math.atan2(p[1][0] - p[0][0], p[1][1] - p[0][1]) : 0;
      return { x: p[0][0], z: p[0][1], heading: h };
    }
    if (d >= this.total) {
      const n = p.length;
      return { x: p[n - 1][0], z: p[n - 1][1], heading: Math.atan2(p[n - 1][0] - p[n - 2][0], p[n - 1][1] - p[n - 2][1]) };
    }
    let i = 1;
    while (this.len[i] < d) i++;
    const k = (d - this.len[i - 1]) / (this.len[i] - this.len[i - 1] || 1);
    const a = p[i - 1], b = p[i];
    return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, heading: Math.atan2(b[0] - a[0], b[1] - a[1]) };
  }
}

const FRONT_LANE = 2.7, MID_LANE = -3.5, BACK_LANE = -8.1;
const GAPS = [-12.0, -6.75, -2.25, 2.25, 6.9];
const QUEUE_HEAD = [8.0, 4.75];

/** Where an order's customer shops: a spot on one face of its product's island. */
function shelfSpot(o, islands, productIndex) {
  const name = Object.keys(o.lines || {})[0];
  const idx = productIndex.get(name) ?? (o.id % islands.length);
  const isl = islands[idx];
  const [xc, , zc] = isl.spec.pos;
  const h1 = hash01(o.id, 1), h2 = hash01(o.id, 2);
  const front = h2 < 0.62;
  const x = xc + (h1 - 0.5) * 2.5;
  const z = front ? zc + 1.0 : zc - 1.0;
  const rowBack = zc < -3;
  const lane = front ? (rowBack ? MID_LANE : 'front') : (rowBack ? BACK_LANE : MID_LANE);
  return { x, z, lane, face: front ? Math.PI : 0, island: idx };
}

/** Points from the front lane to a shelf spot (or back, reversed). lat spreads a crowd sideways. */
function laneToSpot(spot, lat) {
  const fl = FRONT_LANE + lat * 0.5;
  if (spot.lane === 'front') return [[spot.x, fl], [spot.x, spot.z]];
  let g = GAPS[0];
  for (const gx of GAPS) if (Math.abs(gx - spot.x) < Math.abs(g - spot.x)) g = gx;
  g += lat * 0.35;
  const lz = spot.lane + lat * 0.4;
  return [[g, fl], [g, lz], [spot.x, lz], [spot.x, spot.z]];
}

// The way in: from the step just outside the entrance doors (the slab edge) into the front lane.
function doorPoints(lat) {
  return [[-15.5, DOOR.z + lat * 1.2], [-14.3, DOOR.z + lat * 0.9], [-12.2, FRONT_LANE + 0.3 + lat * 0.5]];
}

// The way out: everyone leaves through the exit gate by the tills, onto the pavement in front.
function exitPoints(lat) {
  return [[EXIT.x + lat * 0.8, 7.8], [EXIT.x + lat * 1.6, EXIT.z], [EXIT.x + lat * 2.6, 13.4]];
}

const GROW = 0.8;   // metres walked while a figure grows in at the entrance step
const SHRINK = 1.2; // metres walked while it shrinks away on the pavement or the step
/** Figure scale along a path: grows in over the first metres (when asked), shrinks over the last. */
function fadeScale(d, total, growIn) {
  const out = Math.min(1, Math.max(0, (total - d) / SHRINK));
  return growIn ? Math.min(out, Math.max(0, d / GROW)) : out;
}

/**
 * Where one customer is, for one order's visit: {x, z, heading, pose, basket, scale, visible, drop}.
 *
 * The core finishes an order in well under a second, far too fast to watch. So the view replays each
 * order as a whole visit at walking pace, timed from its events (v from state.visits):
 *   walk in through the entrance -> pick at the product's shelf -> walk to a till -> wait there until
 *   the core's outcome is known -> act it out (paid: leave with the bag through the exit; payment
 *   failed: upset, leave empty-handed; cancelled: drop the basket, leave; rejected: find the shelf
 *   empty, walk back out the entrance) -> shrink away outside.
 * The view never decides an outcome (rule D003); it only waits until the walk reaches the point where
 * that outcome is shown. Pure function of (v, ctx), so any frame can be re-rendered exactly.
 */
function placeVisit(v, ctx) {
  const a = v.age;                                  // seconds since the order was received
  const lat = hash01(v.id, 3) - 0.5;
  const speed = 1.5 + hash01(v.id, 4) * 0.4;        // metres per second (a brisk toy-scale walk)
  const spot = shelfSpot({ id: v.id, lines: v.product ? { [v.product]: 1 } : {} }, ctx.islands, ctx.productIndex);
  const kind = v.outcome?.kind ?? null;
  const tOutcome = v.outcome ? a - v.outcome.age : Infinity; // when the core decided, after receipt
  const at = (path, d, pose, extra = {}) => ({ ...path.at(d), moving: d > 0 && d < path.total, d, total: path.total, pose, ...extra });
  const gone = { visible: false, done: true };

  // 1. Walk in to the shelf, growing in at the entrance step.
  const inPath = new Path([...doorPoints(lat), ...laneToSpot(spot, lat)]);
  const tIn = inPath.total / speed;
  if (a < tIn) return at(inPath, a * speed, 'walk', { basket: true, scale: fadeScale(a * speed, inPath.total, true) });
  const shelf = { x: spot.x, z: spot.z, heading: spot.face, basket: true };

  // Turned away (no stock): looks at the empty shelf, then walks back out the entrance.
  if (kind === 'rejected') {
    if (a < tIn + 1.2) return { ...shelf, pose: 'upset', basket: false };
    const back = new Path([...laneToSpot(spot, lat).reverse(), ...doorPoints(lat).reverse()]);
    const d = (a - tIn - 1.2) * speed;
    return d >= back.total ? gone : at(back, d, 'sad', { basket: false, scale: fadeScale(d, back.total, false) });
  }

  // 2. Pick items for a few seconds.
  const pick = 2.5 + hash01(v.id, 5) * 1.5;
  const toExitFromShelf = () => new Path([[spot.x, spot.z], ...laneToSpot(spot, lat).reverse().slice(1),
    [EXIT.x - 1.2, FRONT_LANE + 0.6 + lat * 0.4], ...exitPoints(lat)]);
  if (kind === 'cancelled' && tOutcome < tIn + pick) {
    // Cancelled while shopping: drop the basket at the shelf and leave through the exit.
    const tC = Math.max(tIn, tOutcome);
    if (a < tC) return { ...shelf, pose: 'pick' };
    if (a < tC + 0.8) return { ...shelf, pose: 'upset', basket: false, drop: spot };
    const p = toExitFromShelf(), d = (a - tC - 0.8) * speed;
    return d >= p.total ? gone : at(p, d, 'sad', { basket: false, drop: spot, scale: fadeScale(d, p.total, false) });
  }
  if (a < tIn + pick) return { ...shelf, pose: 'pick' };

  // 3. Walk to a till. Three tills side by side; each customer takes one by id.
  const till = [QUEUE_HEAD[0] - (v.id % 3) * 0.9, QUEUE_HEAD[1]];
  const tillPath = new Path([...laneToSpot(spot, lat).reverse(), [till[0], FRONT_LANE + 0.6], till]);
  const tArrive = tIn + pick + tillPath.total / speed;
  if (a < tArrive) return at(tillPath, (a - tIn - pick) * speed, 'walk', { basket: true });

  // 4. Wait at the till until the outcome is known and shown (at least a short pay beat).
  const tShow = Math.max(tArrive + 0.8, tOutcome);
  const atTill = { x: till[0], z: till[1], heading: 0 };
  if (a < tShow) return { ...atTill, pose: 'wait', basket: true };

  // 5. Act out the outcome, then leave through the exit and shrink away on the pavement.
  const hold = kind === 'paid' ? 0 : kind === 'payment_failed' ? 1.4 : 0.8;
  if (a < tShow + hold) return { ...atTill, pose: 'upset', basket: false };
  const exit = new Path([till, ...exitPoints(lat)]);
  const d = (a - tShow - hold) * speed;
  if (d >= exit.total) return gone;
  return at(exit, d, kind === 'paid' ? 'walk' : 'sad', { basket: kind === 'paid', scale: fadeScale(d, exit.total, false) });
}


export function createCast(scene) {
  const basketGeo = basketGeometry();
  const people = [];
  for (let i = 0; i < MAX_CUSTOMERS; i++) people.push(customerToy(i));
  for (let i = 0; i < PACKERS; i++) people.push(packerToy(i));
  const crowd = bakeCrowd(people, basketGeo);
  crowd.mesh.name = 'cast';
  scene.add(crowd.mesh);
  // The basket was baked white; paint its real colours back from the basket geometry.
  {
    const src = basketGeo.attributes.color, dst = crowd.mesh.geometry.attributes.color;
    const per = src.count;
    // Each figure's basket is the last `per` vertices of that figure's block; find them by walking ranges.
    let v = 0;
    for (const person of people) {
      let n = 0;
      person.group.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; });
      v += n;
      for (let i = 0; i < per; i++) dst.setXYZ(v + i, src.getX(i), src.getY(i), src.getZ(i));
      v += per;
    }
    dst.needsUpdate = true;
  }
  const colorAttr = crowd.mesh.geometry.attributes.color;
  const customers = crowd.figs.slice(0, MAX_CUSTOMERS);
  const packers = crowd.figs.slice(MAX_CUSTOMERS);

  // Baskets that stand in the world: on the staging table, on benches, or dropped on the floor (one draw call).
  const LOOSE = 24;
  const loose = new THREE.InstancedMesh(basketGeo, lambert({ vertexColors: true }), LOOSE);
  loose.frustumCulled = false;
  loose.count = 0;
  scene.add(loose);
  // Soft contact shadows under every figure (one instanced draw call).
  const shadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, 'rgba(0,0,0,0.75)'); grad.addColorStop(0.5, 'rgba(0,0,0,0.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const shadowGeo = new THREE.PlaneGeometry(0.85, 0.85).rotateX(-Math.PI / 2);
  const shadows = new THREE.InstancedMesh(shadowGeo, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, color: 0x000000 }), MAX_CUSTOMERS + PACKERS);
  shadows.frustumCulled = false;
  shadows.renderOrder = 1;
  scene.add(shadows);

  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _one = new THREE.Vector3(1, 1, 1);
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  function poseFor(kind, phase, t, h) {
    switch (kind) {
      case 'walk': return walkPose(phase, { carry: false, armAmp: 0.4 });
      case 'sad': { const p = walkPose(phase, { amp: 0.26, armAmp: 0.2, lean: 0.12 }); p.head = [0.45, 0, 0]; return p; }
      case 'pick': return mixPose(STAND, REACH_FWD, 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2.1 + h * 9)));
      case 'upset': { const p = { ...STAND }; p.shoulderL = [-0.4, 0, -0.5]; p.shoulderR = [-0.4, 0, 0.5]; p.elbowL = [-1.4, 0, 0]; p.elbowR = [-1.4, 0, 0]; p.head = [-0.15, Math.sin(t * 9) * 0.25, 0]; return p; }
      case 'work': {
        const p = mixPose(STAND, REACH_FWD, 0.55);
        p.elbowL = [-0.5 - 0.35 * Math.max(0, Math.sin(t * 5 + h * 6)), 0, 0];
        p.elbowR = [-0.5 - 0.35 * Math.max(0, Math.sin(t * 5 + h * 6 + 2)), 0, 0];
        p.torso = [0.22, Math.sin(t * 1.3 + h) * 0.1, 0];
        p.head = [0.35, 0, 0];
        return p;
      }
      default: { const p = { ...STAND }; p.head = [0, Math.sin(t * 0.6 + h * 7) * 0.35, 0]; return p; }
    }
  }

  const _s = new THREE.Vector3();
  function placeFigure(f, x, z, heading, pose, shadowIdx, basket, scale = 1) {
    f.root.position.set(x, 0, z);
    f.root.rotation.set(0, heading, 0);
    f.root.scale.setScalar(scale);
    f.basket.scale.setScalar(basket ? 1 : 0);
    setPose(f, pose);
    _m.compose(_p.set(x, 0.025, z), _q.identity(), _s.setScalar(scale));
    shadows.setMatrixAt(shadowIdx, _m);
  }
  const hide = (f) => f.root.scale.setScalar(0);

  return {
    /** ctx: { islands, productIndex }. Lays out every visible figure for this frame. */
    update(state, t, ctx) {
      // One figure per order visit (state.visits). When there are more visits than figures, people
      // who will actually buy come first, then the turned-away; oldest first within each.
      const all = [...(state.visits || [])];
      all.sort((a, b) => ((a.outcome?.kind === 'rejected') - (b.outcome?.kind === 'rejected')) || (a.id - b.id));

      let used = 0, nearDoor = Infinity;
      const drops = [];
      for (const item of all) {
        if (used >= MAX_CUSTOMERS) break;
        const at = placeVisit(item, ctx);
        if (at.drop) drops.push(at.drop);
        if (at.visible === false || at.x === undefined) continue;
        const f = customers[used];
        const h = hash01(item.id, 6);
        const phase = (at.d ?? 0) * 5.8 + h * 6.28;
        const pose = poseFor(at.moving === false && at.pose === 'walk' ? 'wait' : at.pose, phase, t, h);
        // Shirt colour = the customer thread that placed the order (orders from the bridge: by id).
        // Customer threads (rush-N, race-N) share a colour per customer; orders sent through the bridge
        // all come from one handler thread, so those get a colour per order instead.
        const who = /^(rush|race)/.test(item.thread) ? item.thread : `shopper-${item.id * 7919}`;
        setTop(f, colorAttr, threadColour(who));
        placeFigure(f, at.x, at.z, at.heading, pose, used, !!at.basket, at.scale ?? 1);
        nearDoor = Math.min(nearDoor, Math.hypot(at.x - DOOR.x, at.z - DOOR.z));
        used++;
      }
      for (let i = used; i < MAX_CUSTOMERS; i++) { hide(customers[i]); shadows.setMatrixAt(i, ZERO); }

      // Packers: at a bench while preparing, in the wait line while waiting, else in the staff corner.
      const names = Object.keys(state.workers || {}).filter((n) => n.startsWith('packer')).sort();
      while (names.length < PACKERS) names.push(`packer-${names.length + 1}`);
      const busy = state.stations.busy || {};
      const benchOf = new Map();
      const taken = new Set();
      for (const name of Object.keys(busy).sort()) {
        const n = parseInt(name.split('-')[1], 10) || 1;
        let b = (n - 1) % 3;
        for (let k = 0; k < 3 && taken.has(b); k++) b = (b + 1) % 3;
        taken.add(b); benchOf.set(name, b);
      }
      const waiting = names.filter((n) => String(state.workers?.[n] ?? '').startsWith('waiting'))
        .sort((a, b) => (parseInt(/#(\d+)/.exec(state.workers[a])?.[1] ?? 0, 10) - parseInt(/#(\d+)/.exec(state.workers[b])?.[1] ?? 0, 10)));
      let idleK = 0;
      const benchOrders = [];
      names.slice(0, PACKERS).forEach((name, i) => {
        const f = packers[i];
        const h = hash01(i, 9);
        let x, z, heading, pose, basket = false;
        if (benchOf.has(name)) {
          const bench = ctx.benches[benchOf.get(name)];
          // On the bench's -z long side, facing the table (and the hero camera).
          x = bench.pos[0] - 0.1; z = bench.pos[1] - 0.95; heading = 0; pose = poseFor('work', 0, t, h);
          benchOrders.push(benchOf.get(name));
        } else if (waiting.includes(name)) {
          const k = waiting.indexOf(name);
          x = 8.5; z = -7.6 + k * 0.9; heading = Math.PI - 0.55; pose = poseFor('wait', 0, t, h); basket = true;
        } else {
          const s = STAFF_SPOTS[idleK++ % STAFF_SPOTS.length];
          x = s[0]; z = s[1]; heading = 0.6 + h * 1.8; pose = poseFor('wait', 0, t, h);
        }
        placeFigure(f, x, z, heading, pose, MAX_CUSTOMERS + i, basket);
      });
      shadows.instanceMatrix.needsUpdate = true;

      // Loose baskets: paid orders on the staging table, preparing orders on their bench, dropped ones.
      let li = 0;
      const put = (x, y, z, ry, tilt = 0) => {
        if (li >= LOOSE) return;
        // The basket's origin is its grip, 0.4 m above its base.
        _q.setFromEuler(_e.set(tilt, ry, 0));
        loose.setMatrixAt(li++, _m.compose(_p.set(x, y + 0.4, z), _q, _one));
      };
      const paid = [...(state.ordersByStage.PAID || [])].sort((a, b) => a.id - b.id);
      paid.slice(0, ctx.stagingSlots.length).forEach((o, k) => put(ctx.stagingSlots[k][0], ctx.stagingY, ctx.stagingSlots[k][1], 0));
      for (const b of benchOrders) put(ctx.benches[b].pos[0] + 0.4, 1.0, ctx.benches[b].pos[1] - 0.2, 0);
      for (const d of drops.slice(0, 6)) put(d.x + 0.3, 0.02, d.z + 0.1, 0.4, 1.2);
      loose.count = li;
      loose.instanceMatrix.needsUpdate = true;
      return { benchOrders, nearDoor };
    },
  };
}
