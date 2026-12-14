// The eight shelf islands, one per product (slot i = the i-th product in the hello message).
// Each island has: a fixture that suits the product (gondola, produce stand, open cooler, rice pallet),
// unit props on it (one prop per stock unit), a sign board with the live available/held counter,
// a padlock that closes and takes the holder's colour while a thread holds the product lock, and a
// plinth that shows the last unit under a halo when only one is left. Display only (D003).
import * as THREE from 'three';
import { Builder, MATS, rng } from './build.js';
import { C, threadColour } from './palette.js';
import { liveDisplay, FONT } from './signs.js';
import { lambert, phong } from './light.js';

const BOARD_Y = 2.5;           // every sign board sits at the same height: a tidy row of aisle signs
const MAX_SLOTS = 12;

const KIND = {
  bread: 'gondola', chocolate: 'gondola', coffee: 'gondola',
  avocado: 'produce', golden_mango: 'produce',
  milk: 'cooler', eggs: 'cooler',
  rice: 'pallet',
};

// --- Unit props: one stock unit, built around its bottom centre ----------------------------
const UNIT = {
  bread(b) {
    b.box(0.3, 0.13, 0.16, C.crust, -0.03, 0, 0.02, { r: 0.06 });
    for (let i = 0; i < 3; i++) b.box(0.03, 0.02, 0.12, C.wood, -0.12 + i * 0.09, 0.12, 0.02, { ry: 0.5 });
    b.box(0.08, 0.3, 0.08, C.card, 0.15, 0, -0.04, { r: 0.035, rz: 0.15 });
  },
  chocolate(b) {
    for (let i = 0; i < 3; i++) {
      b.box(0.3, 0.04, 0.13, i % 2 ? C.wine : C.violet, 0, i * 0.042, 0, { ry: (i - 1) * 0.08 });
      b.box(0.08, 0.042, 0.135, C.reflect, 0.08, i * 0.042, 0, { ry: (i - 1) * 0.08 });
    }
    b.box(0.16, 0.12, 0.1, C.red, -0.02, 0.13, 0.0, { r: 0.01 });
    b.box(0.03, 0.125, 0.105, C.yellow, -0.02, 0.13, 0.0);
  },
  coffee(b) {
    b.box(0.16, 0.24, 0.1, C.coffee, -0.08, 0, 0, { r: 0.02 });
    b.box(0.16, 0.05, 0.08, C.choc, -0.08, 0.24, 0, { r: 0.01 });
    b.box(0.165, 0.07, 0.105, C.red, -0.08, 0.1, 0);
    b.cyl(0.07, 0.07, 0.18, C.ink, 0.12, 0, 0.0, { seg: 10 });
    b.cyl(0.072, 0.072, 0.05, C.orange, 0.12, 0.08, 0.0, { seg: 10 });
  },
  avocado(b) {
    const spots = [[-0.1, 0.05], [0.0, -0.05], [0.1, 0.05], [0.0, 0.08]];
    spots.forEach(([x, z], i) => b.sphere(0.075, i % 2 ? C.avocadoDark : C.avocado, x, 0.07 + (i === 3 ? 0.06 : 0), z, { sx: 0.85, sy: 1.15, rz: 0.4 * (i - 1.5), seg: 8, rings: 6 }));
  },
  golden_mango(b) {
    b.cyl(0.13, 0.1, 0.04, C.card, 0, 0, 0, { seg: 10 });
    b.sphere(0.12, C.mango, 0, 0.13, 0, { sx: 1.25, sz: 0.95, seg: 12, rings: 8 });
    b.sphere(0.07, C.mangoBlush, 0.07, 0.17, 0.05, { seg: 8, rings: 6 });
    b.cyl(0.008, 0.008, 0.05, C.woodDeep, -0.1, 0.22, 0, { seg: 4 });
    b.sphere(0.03, C.avocadoLight, -0.07, 0.26, 0.0, { sx: 1.8, sy: 0.3, seg: 6, rings: 4 });
  },
  milk(b) {
    b.cyl(0.08, 0.085, 0.26, C.milk, -0.08, 0, 0, { seg: 10 });
    b.cyl(0.035, 0.06, 0.05, C.milk, -0.08, 0.26, 0, { seg: 8 });
    b.cyl(0.035, 0.035, 0.03, C.blue, -0.08, 0.31, 0, { seg: 8 });
    b.box(0.165, 0.08, 0.172, C.blue, -0.08, 0.1, 0, { r: 0.02 });
    b.box(0.11, 0.22, 0.11, C.milk, 0.1, 0, 0);
    b.box(0.11, 0.06, 0.11, C.milk, 0.1, 0.22, 0, { rx: Math.PI / 4, sy: 0.7, sz: 0.7 });
    b.box(0.112, 0.06, 0.112, C.teal, 0.1, 0.08, 0);
  },
  eggs(b) {
    for (let i = 0; i < 2; i++) {
      b.box(0.32, 0.07, 0.15, C.creamDark, 0, i * 0.08, 0, { r: 0.02 });
      for (let k = 0; k < 4; k++) b.sphere(0.03, C.cream, -0.12 + k * 0.08, i * 0.08 + 0.075, 0, { sy: 0.5, seg: 6, rings: 4 });
    }
    b.box(0.1, 0.012, 0.1, C.yellow, 0.08, 0.16, 0.0);
  },
  rice(b) {
    b.box(0.46, 0.17, 0.3, '#e8e4d8', 0, 0, 0, { r: 0.07 });
    b.box(0.2, 0.172, 0.302, C.green, 0.06, 0.0, 0.0, { r: 0.05 });
    b.box(0.08, 0.08, 0.24, '#e8e4d8', -0.22, 0.05, 0, { r: 0.03 });
  },
};

function genericUnit(colour) {
  return (b) => {
    b.box(0.24, 0.28, 0.16, colour, 0, 0, 0, { r: 0.015 });
    b.box(0.245, 0.07, 0.165, C.cream, 0, 0.16, 0);
  };
}

function unitGeometry(name, colour) {
  const b = new Builder();
  (UNIT[name] ?? genericUnit(colour))(b);
  const g = b.build('unit').children[0].geometry;
  return g;
}

// --- Fixtures --------------------------------------------------------------------------------
// Each returns { top, slots: [[x, y, z, tiltX]] } in island space (+z = front face, toward camera).
function gondola(b, r, accent) {
  b.box(3.0, 0.14, 1.1, C.steelDeep, 0, 0, 0);
  b.box(2.98, 1.55, 0.06, C.cream, 0, 0.14, 0);
  b.box(3.04, 0.06, 0.16, C.steel, 0, 1.69, 0);
  for (const s of [-1, 1]) {
    for (const y of [0.18, 0.62, 1.07]) {
      b.box(2.94, 0.035, 0.5, C.creamDark, 0, y, s * 0.29);
      b.box(2.94, 0.07, 0.014, y > 1 ? C.red : C.yellow, 0, y - 0.04, s * 0.545);
    }
    b.box(0.06, 1.62, 1.16, accent, s * 1.5, 0, 0, { r: 0.02 });
    b.box(0.065, 0.5, 0.9, C.cream, s * 1.5, 0.95, 0);
  }
  // Shelf talkers sticking out of the bottom shelf, the store's own promo cards.
  for (let i = 0; i < 4; i++) b.box(0.14, 0.1, 0.01, i % 2 ? C.yellow : C.neonPink, -1.1 + i * 0.7, 0.32, 0.57, { rx: -0.3 });
  void r;
  const slots = [];
  for (const y of [1.105, 0.655]) for (let k = 0; k < 6; k++) slots.push([-1.25 + k * 0.5, y, 0.3, 0]);
  return { top: 1.75, slots };
}

function produce(b, r) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.08, 0.7, 0.08, C.woodDark, sx * 1.4, 0, sz * 0.5);
  b.box(3.0, 0.08, 1.15, C.wood, 0, 0.7, 0);
  b.box(2.96, 0.3, 0.02, C.woodDark, 0, 0.42, 0.56);
  // Two tiers of angled crates.
  const slots = [];
  for (const [tier, y, z] of [[0, 0.78, 0.27], [1, 1.05, -0.22]]) {
    for (let c = 0; c < 3; c++) {
      const cx = -1.0 + c * 1.0;
      b.push(cx, y, z, 0, -0.32);
      b.box(0.94, 0.05, 0.46, C.wood, 0, 0, 0);
      for (const s of [-1, 1]) b.box(0.94, 0.14, 0.03, C.woodDark, 0, 0.0, s * 0.22);
      for (const s of [-1, 1]) b.box(0.03, 0.14, 0.46, C.woodDark, s * 0.46, 0.0, 0);
      b.box(0.3, 0.1, 0.01, C.ink, 0, 0.02, 0.24);
      b.pop();
      if (tier === 1) b.box(0.94, 0.28, 0.1, C.wood, cx, 0.78, z + 0.02);
    }
    for (let k = 0; k < 6; k++) slots.push([-1.25 + k * 0.5, y + 0.05, z, -0.32]);
  }
  b.box(0.5, 0.36, 0.03, C.ink, 1.1, 0.0, 0.6, { rx: -0.2 });
  b.box(0.44, 0.02, 0.01, C.cream, 1.1, 0.25, 0.62, { rx: -0.2 });
  void r;
  return { top: 1.3, slots };
}

function cooler(b, r, accent) {
  b.box(3.0, 0.62, 1.15, C.cream, 0, 0, 0, { r: 0.04 });
  b.box(3.02, 0.12, 1.17, accent, 0, 0.12, 0);
  b.box(3.0, 0.08, 1.15, C.steelDeep, 0, 0, 0);
  // Rim walls around the open well, lit inside.
  for (const s of [-1, 1]) {
    b.box(3.0, 0.3, 0.06, C.cream, 0, 0.62, s * 0.545);
    b.box(0.06, 0.3, 1.15, C.cream, s * 1.47, 0.62, 0);
    b.box(2.9, 0.04, 0.04, C.steel, 0, 0.92, s * 0.545);
  }
  b.box(2.86, 0.02, 1.02, C.fridgeLight, 0, 0.6, 0, { bucket: 'emit', glow: 0.75 });
  b.box(0.04, 0.3, 1.0, C.steel, 0, 0.62, 0);
  // Canopy: two posts with a lit glass shelf, a classic dairy island.
  for (const s of [-1, 1]) b.box(0.06, 1.0, 0.06, C.steel, s * 1.35, 0.92, 0);
  b.box(2.9, 0.04, 0.5, C.glass, 0, 1.6, 0, { bucket: 'glass' });
  b.box(2.9, 0.06, 0.06, C.fridgeLight, 0, 1.56, 0, { bucket: 'emit', glow: 1.4 });
  void r;
  const slots = [];
  for (const z of [0.25, -0.25]) for (let k = 0; k < 6; k++) slots.push([-1.2 + k * 0.48, 0.62, z, 0]);
  return { top: 1.66, slots };
}

function pallet(b, r) {
  for (const sx of [-0.75, 0.75]) {
    b.push(sx, 0, 0);
    for (const s of [-1, 0, 1]) b.box(1.4, 0.04, 0.14, C.wood, 0, 0.1, s * 0.45);
    for (const s of [-1, 0, 1]) b.box(0.14, 0.1, 1.1, C.woodDark, s * 0.62, 0, 0);
    b.box(1.38, 0.025, 1.08, C.wood, 0, 0.14, 0);
    b.pop();
  }
  // A cardboard header card on a pole, like a warehouse-club display.
  b.box(0.05, 1.5, 0.05, C.steelDark, -1.45, 0, -0.5);
  b.box(0.8, 0.5, 0.02, C.card, -1.05, 1.1, -0.5);
  b.box(0.6, 0.14, 0.025, C.red, -1.05, 1.3, -0.5);
  void r;
  // A pyramid of sacks: 6 on the bottom, then 4, then 2.
  const slots = [];
  const rows = [[6, 0.17, 0.0], [4, 0.35, 0.0], [2, 0.53, 0.0]];
  for (const [n, y] of rows) for (let k = 0; k < n; k++) slots.push([(k - (n - 1) / 2) * 0.48, y, (k % 2 ? 0.16 : -0.16) * (n === 6 ? 1 : 0.5), 0]);
  return { top: 0.75, slots: slots.reverse() };
}

const FIXTURE = { gondola, produce, cooler, pallet };
const ACCENTS = [C.mint, C.red, C.blue, C.orange, C.teal, C.violet, C.mintLight, C.pink];

/** Builds the fixtures into the shared builder and the live parts into the scene. */
export function createIslands(scene, layout) {
  const islands = layout.shelves.map((spec, i) => ({ i, spec, built: null }));
  let staticBuilder = null; // fixtures are merged once the product names arrive
  let builtKey = '';
  const r = rng(812);

  // Signs, padlocks and plinths: shared geometry.
  const lockBodyGeo = new THREE.BoxGeometry(0.26, 0.22, 0.12);
  const shackleGeo = new THREE.TorusGeometry(0.085, 0.024, 6, 14, Math.PI);
  const holeGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.02, 8);
  const plinthGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.3, 14);
  const haloGeo = new THREE.TorusGeometry(0.3, 0.03, 6, 24);
  const tagGeo = new THREE.BoxGeometry(0.1, 0.13, 0.015);
  const steel = phong({ color: C.steel, shininess: 50 });
  const ink = new THREE.MeshBasicMaterial({ color: C.ink });
  const plinthMat = lambert({ color: C.wall });
  const plateMat = lambert({ color: C.steelDeep });
  const tagMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(C.neonAmber).multiplyScalar(1.3) });

  function buildIsland(isl, product) {
    const [x, , z] = isl.spec.pos;
    const kind = KIND[product.name] ?? 'gondola';
    staticBuilder.push(x, 0, z);
    const fixture = FIXTURE[kind](staticBuilder, r, ACCENTS[isl.i % ACCENTS.length]);
    // Sign post from the fixture top to the board.
    staticBuilder.box(0.06, BOARD_Y - fixture.top + 0.05, 0.06, C.steelDeep, -0.25, fixture.top - 0.05, 0);
    staticBuilder.box(0.06, 0.06, 0.06, C.steelDeep, -0.95, BOARD_Y - 0.02, 0.0);
    staticBuilder.box(0.02, 0.2, 0.02, C.steelDeep, -0.95, BOARD_Y - 0.22, 0.0);
    staticBuilder.pop();

    const group = new THREE.Group();
    group.position.set(x, 0, z);
    scene.add(group);

    // Units: one InstancedMesh per island; hidden units get a zero scale.
    const colour = threadColour(product.name);
    const unitGeo = unitGeometry(product.name, colour);
    const units = new THREE.InstancedMesh(unitGeo, MATS.std, MAX_SLOTS);
    units.receiveShadow = true; // live parts cast no shadow: the shadow map is static
    units.frustumCulled = false;
    group.add(units);
    const tags = new THREE.InstancedMesh(tagGeo, tagMat, MAX_SLOTS);
    tags.frustumCulled = false;
    group.add(tags);

    // The live board: product name and the available / held counter.
    const label = product.name.replace(/_/g, ' ').toUpperCase();
    const board = liveDisplay(1.7, 0.56, {
      w: 340, h: 112, glow: 1.25,
      draw(ctx, w, h, v) {
        ctx.fillStyle = '#151d33'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#2b7d72'; ctx.fillRect(0, h - 8, w, 8);
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        ctx.font = `700 ${label.length > 9 ? 30 : 36}px ${FONT}`; ctx.fillStyle = '#eeeadf';
        ctx.fillText(label, 14, 30);
        ctx.font = `700 40px ${FONT}`;
        ctx.fillStyle = v.a > 0 ? '#46ff7a' : '#ff3b30';
        ctx.fillText(String(v.a), 14, 78);
        ctx.font = `700 22px ${FONT}`; ctx.fillStyle = '#a3e0cf';
        ctx.fillText('IN STOCK', 14 + (String(v.a).length * 24) + 10, 80);
        ctx.textAlign = 'right';
        ctx.font = `700 40px ${FONT}`; ctx.fillStyle = v.r > 0 ? '#ffb52e' : '#5b6f93';
        ctx.fillText(String(v.r), w - 14, 78);
        ctx.font = `700 22px ${FONT}`; ctx.fillStyle = '#ffe08a';
        ctx.fillText('HELD', w - 14 - String(v.r).length * 24 - 10, 80);
      },
    });
    board.mesh.position.set(-0.25, BOARD_Y + 0.28, 0.035);
    // A back plate so the board has thickness from the side.
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.64, 0.06), plateMat);
    plate.position.set(-0.25, BOARD_Y + 0.28, 0);
    plate.castShadow = true; // static: it never moves
    group.add(plate, board.mesh);

    // Padlock: body + keyhole + shackle. Open = shackle raised and swung; closed = down, body tinted.
    const lock = new THREE.Group();
    lock.position.set(-0.95, BOARD_Y - 0.47, 0.0);
    const lockMat = phong({ color: C.steel, shininess: 50 });
    const body = new THREE.Mesh(lockBodyGeo, lockMat);
    const hole = new THREE.Mesh(holeGeo, ink);
    hole.rotation.x = Math.PI / 2; hole.position.set(0, -0.02, 0.062);
    const shackle = new THREE.Mesh(shackleGeo, steel);
    lock.add(body, hole, shackle);
    group.add(lock);

    // Plinth on the right end of the fixture top, for the last unit.
    const plinth = new THREE.Group();
    plinth.position.set(1.12, fixture.top, 0.05);
    const ped = new THREE.Mesh(plinthGeo, plinthMat);
    ped.position.y = 0.15; ped.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.04, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(C.neonAmber).multiplyScalar(1.2) }));
    rim.position.y = 0.3;
    const lastUnit = new THREE.Mesh(unitGeo, MATS.std);
    lastUnit.position.y = 0.32; lastUnit.scale.setScalar(1.25);
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9, depthWrite: false });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    // A small saint's halo floating above the unit, and a thin spotlight shaft falling onto it.
    halo.rotation.x = Math.PI / 2; halo.position.y = 0.88; halo.scale.setScalar(0.6);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb52e, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.26, 1.6, 16, 1, true), glowMat);
    glow.position.y = 0.32 + 0.8;
    const lastTag = new THREE.Mesh(tagGeo, tagMat);
    lastTag.position.set(0.16, 0.5, 0.14);
    plinth.add(ped, rim, lastUnit, halo, glow, lastTag);
    group.add(plinth);
    // No point light per plinth: eight extra lights would cost every lit pixel; the unlit halo carries it.
    return { kind, fixture, group, units, tags, board, lock, lockMat, shackle, plinth, lastUnit, lastTag, halo, haloMat, glowMat, name: product.name };
  }

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  return {
    islands,
    /** Build fixtures once the product list is known. Returns true when the static builder got new parts. */
    ensure(products) {
      const key = products.map((p) => p.name).join(',');
      if (!key || key === builtKey) return false;
      if (builtKey) return false; // the store is built once; a different product list keeps the first build
      builtKey = key;
      staticBuilder = new Builder();
      products.slice(0, islands.length).forEach((p, i) => { islands[i].built = buildIsland(islands[i], p); islands[i].product = p.name; });
      scene.add(staticBuilder.build('islands'));
      return true;
    },
    update(state, t) {
      for (const isl of islands) {
        const d = isl.built;
        if (!d) continue;
        const p = state.products.find((q) => q.name === d.name);
        if (!p) continue;
        const initial = Math.max(0, p.initial | 0);
        const avail = Math.max(0, p.available | 0), held = Math.max(0, p.reserved | 0);
        d.board.set({ a: avail, r: held });

        // Units: unit k is available if k < avail, held if k < avail + held, else gone (dispatched).
        // When one or none is left, unit 0 moves to the plinth so the last unit stands out.
        const plinthMode = avail <= 1 && initial >= 1;
        const n = Math.min(initial, MAX_SLOTS);
        for (let k = 0; k < MAX_SLOTS; k++) {
          const unitIdx = k;
          let show = k < n && unitIdx < avail + held;
          if (plinthMode && k === 0) show = false;
          const slot = d.fixture.slots[k % d.fixture.slots.length];
          if (show) {
            _q.setFromEuler(_e.set(slot[3], 0, 0));
            _m.compose(_p.set(slot[0], slot[1], slot[2]), _q, _s.set(1, 1, 1));
            d.units.setMatrixAt(k, _m);
          } else d.units.setMatrixAt(k, ZERO);
          const tagged = show && unitIdx >= avail;
          if (tagged) {
            _m.compose(_p.set(slot[0] + 0.12, slot[1] + 0.18, slot[2] + 0.15), _q.identity(), _s.set(1, 1, 1));
            d.tags.setMatrixAt(k, _m);
          } else d.tags.setMatrixAt(k, ZERO);
        }
        d.units.instanceMatrix.needsUpdate = true;
        d.tags.instanceMatrix.needsUpdate = true;

        // Plinth: shows unit 0 while it still exists; halo pulses only while exactly one is available.
        const unit0Exists = avail + held > 0;
        d.lastUnit.visible = plinthMode && unit0Exists;
        d.lastTag.visible = plinthMode && unit0Exists && avail === 0;
        const lastOne = avail === 1;
        d.halo.visible = lastOne;
        const pulse = 0.5 + 0.5 * Math.sin(t * 4.2 + isl.i);
        d.haloMat.opacity = lastOne ? 0.65 + 0.35 * pulse : 0;
        // The last unit is the brightest thing in its corner of the store: a strong cone and a bigger plinth.
        d.glowMat.opacity = lastOne ? 0.32 + 0.1 * pulse : 0;
        d.plinth.scale.setScalar(plinthMode ? 1.6 : 1);
        d.halo.position.y = 0.88 + 0.03 * pulse;
        d.halo.rotation.z = t * 0.6;
        d.lastUnit.rotation.y = lastOne ? t * 0.8 : 0;

        // Padlock: closed and tinted with the holder's thread colour while the lock is held.
        const holder = p.lockHolder;
        if (holder) {
          d.lockMat.color.set(threadColour(holder));
          d.lockMat.emissive.set(threadColour(holder)).multiplyScalar(0.35);
          d.shackle.position.set(0, 0.11, 0); d.shackle.rotation.set(0, 0, 0);
        } else {
          d.lockMat.color.set(C.steel);
          d.lockMat.emissive.setScalar(0);
          d.shackle.position.set(0.0, 0.17, 0); d.shackle.rotation.set(0, 1.1, 0);
        }
      }
    },
  };
}
