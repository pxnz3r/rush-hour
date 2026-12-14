// Full shelves. Around each island's counted units (islands.js, one prop per stock unit) sit rows of
// shelf stock: bags, boxes, cans, bottles, cartons, fruit and sacks. They show the same fact at a glance:
// the share of the product still in the store, (available + held) / initial. As it drops, facings vanish
// in a fixed, seeded order, so the shelf looks picked over rather than cleared row by row.
// Display only (D003). Seven InstancedMeshes cover every island: seven draw calls in all.
import * as THREE from 'three';
import { Builder, rng } from './build.js';
import { C } from './palette.js';
import { lambert } from './light.js';

// Silhouettes, built around their bottom centre. White body (the instance colour tints it) with darker
// bands (labels, lids) so each facing has a shape, not just a block.
const SHAPES = {
  // Round 3: fewer sides per shape (stock is ~1,500 instances: every vertex here counts ~1,500 times).
  bag(b) { b.box(0.14, 0.22, 0.09, '#ffffff', 0, 0, 0); b.box(0.145, 0.04, 0.095, '#9a9a9a', 0, 0.2, 0); },
  box(b) { b.box(0.12, 0.24, 0.07, '#ffffff', 0, 0, 0); b.box(0.122, 0.07, 0.072, '#b0b0b0', 0, 0.1, 0); },
  can(b) { b.cyl(0.045, 0.045, 0.12, '#ffffff', 0, 0, 0, { seg: 6 }); b.cyl(0.046, 0.046, 0.035, '#a0a0a0', 0, 0.045, 0, { seg: 6 }); },
  bottle(b) {
    b.cyl(0.042, 0.045, 0.2, '#ffffff', 0, 0, 0, { seg: 6 });
    b.cyl(0.018, 0.038, 0.07, '#ffffff', 0, 0.2, 0, { seg: 5 });
    b.cyl(0.046, 0.046, 0.06, '#c8c8c8', 0, 0.07, 0, { seg: 6 });
  },
  carton(b) { b.box(0.1, 0.2, 0.1, '#ffffff', 0, 0, 0); b.box(0.1, 0.05, 0.07, '#ffffff', 0, 0.2, 0, { rx: Math.PI / 4, sy: 0.7 }); b.box(0.102, 0.05, 0.102, '#a8a8a8', 0, 0.07, 0); },
  fruit(b) { b.sphere(0.065, '#ffffff', 0, 0.06, 0, { sx: 1.05, sy: 0.95, seg: 6, rings: 4 }); },
  sack(b) { b.box(0.42, 0.15, 0.28, '#ffffff', 0, 0, 0, { r: 0.06 }); b.box(0.16, 0.152, 0.282, '#9a9a9a', 0.06, 0, 0); },
};

// What each product's shelf stock looks like, and its colours (all palette entries).
const LOOK = {
  bread: { shape: 'bag', cols: [C.crust, C.card, '#f0d6a0', C.cardDark] },
  chocolate: { shape: 'box', cols: [C.wine, C.violet, C.choc, C.red, C.purple] },
  coffee: { shape: 'can', cols: [C.coffee, C.choc, C.red, C.orange, C.ink] },
  avocado: { shape: 'fruit', cols: [C.avocado, C.avocadoDark, C.avocadoLight] },
  // Unripe green and blush mangoes, so the one golden unit on the plinth is the only gold in its corner.
  golden_mango: { shape: 'fruit', cols: [C.avocadoLight, C.mangoBlush, C.lime] },
  milk: { shape: 'bottle', cols: [C.milk, C.milk, C.blue, C.teal] },
  eggs: { shape: 'carton', cols: [C.creamDark, C.cream, C.card] },
  rice: { shape: 'sack', cols: [C.milk, '#e8e4d8', C.card] },
};
const GENERIC = { shape: 'box', cols: [C.red, C.blue, C.yellow, C.green, C.orange, C.teal] };

// Facing positions per fixture kind (island space, +z faces the hero camera). [x, y, z, tiltX, rotY]
function facings(kind, shape) {
  const out = [];
  const row = (x0, x1, step, y, z, tilt = 0) => { for (let x = x0; x <= x1 + 1e-6; x += step) out.push([x, y, z, tilt]); };
  if (kind === 'gondola') {
    const step = shape === 'can' ? 0.1 : 0.15;
    // Front face: the bottom shelf full, and a second row behind the counted units on the upper shelves.
    row(-1.38, 1.38, step, 0.215, 0.38);
    row(-1.38, 1.38, step, 0.215, 0.2);
    for (const y of [0.655, 1.105]) row(-1.38, 1.38, step, y + 0.0, 0.12);
    // Back face: three shelves full, two deep.
    for (const y of [0.215, 0.655, 1.105]) { row(-1.38, 1.38, step, y, -0.38); row(-1.38, 1.38, step, y, -0.2); }
    // Cans stack two high.
    if (shape === 'can') for (const y of [0.335, 0.775]) row(-1.38, 1.38, step, y, -0.38);
  } else if (kind === 'produce') {
    // Fruit heaped in every crate, around the counted units, plus a second layer.
    for (const [y, z] of [[0.83, 0.27], [1.1, -0.22]]) {
      for (let c = 0; c < 3; c++) {
        const cx = -1.0 + c * 1.0;
        for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) out.push([cx - 0.36 + i * 0.145, y + j * 0.044, z - 0.13 + j * 0.13, -0.32]);
        for (let i = 0; i < 5; i++) out.push([cx - 0.29 + i * 0.145, y + 0.09, z + 0.0, -0.32]);
      }
    }
  } else if (kind === 'cooler') {
    for (const z of [0.4, 0.1, -0.1, -0.4]) row(-1.36, 1.36, 0.115, 0.62, z);
    row(-1.3, 1.3, 0.13, 1.64, 0.1); // the lit canopy shelf
    row(-1.3, 1.3, 0.13, 1.64, -0.1);
  } else if (kind === 'pallet') {
    // A second pallet's worth behind the counted pyramid, three high.
    for (let k = 0; k < 3; k++) for (const sx of [-1.05, -0.6, -0.15, 0.3, 0.75, 1.2]) out.push([sx, 0.17 + k * 0.155, -0.36, 0, (k % 2) * 0.08]);
  }
  return out;
}

export function createStock(scene) {
  const meshes = {};
  const mat = lambert({ vertexColors: true });
  let built = false;
  const perIsland = [];
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const col = new THREE.Color();

  function build(islands) {
    // Count instances per shape first, then fill.
    const plan = islands.map((isl) => {
      const look = LOOK[isl.product] ?? GENERIC;
      const kind = isl.built.kind;
      return { isl, look, list: facings(kind, look.shape) };
    });
    const counts = {};
    for (const p of plan) counts[p.look.shape] = (counts[p.look.shape] || 0) + p.list.length;
    for (const [shape, n] of Object.entries(counts)) {
      const b = new Builder();
      SHAPES[shape](b);
      const geo = b.build('stock').children[0].geometry;
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.next = 0;
      scene.add(mesh);
      meshes[shape] = mesh;
    }
    for (const { isl, look, list } of plan) {
      const r = rng(4000 + isl.i * 97);
      const mesh = meshes[look.shape];
      const [ix, , iz] = isl.spec.pos;
      const slots = list.map(([x, y, z, tilt = 0, ry = 0]) => {
        const k = mesh.userData.next++;
        _q.setFromEuler(_e.set(tilt, ry + (r() - 0.5) * 0.25, (r() - 0.5) * 0.06));
        const s = 0.92 + r() * 0.16;
        const matrix = new THREE.Matrix4().compose(_p.set(ix + x + (r() - 0.5) * 0.02, y, iz + z), _q, _s.set(s, s, s));
        mesh.setColorAt(k, col.set(look.cols[Math.floor(r() * look.cols.length)]));
        return { k, matrix, order: r() };
      });
      // The order facings disappear in: seeded, so every frame of every run agrees.
      const byOrder = slots.toSorted((a, b) => a.order - b.order);
      perIsland.push({ isl, mesh, byOrder, shown: -1 });
    }
    for (const m of Object.values(meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    built = true;
  }

  return {
    update(state, islands) {
      if (!built) {
        if (!islands.some((isl) => isl.built)) return;
        build(islands.filter((isl) => isl.built));
      }
      for (const entry of perIsland) {
        const p = state.products.find((q) => q.name === entry.isl.product);
        if (!p) continue;
        const initial = Math.max(1, p.initial | 0);
        const left = Math.max(0, (p.available | 0) + (p.reserved | 0));
        const show = Math.round(entry.byOrder.length * Math.min(1, left / initial));
        if (show === entry.shown) continue; // only touch the buffer when the count changes
        entry.shown = show;
        entry.byOrder.forEach((s, i) => entry.mesh.setMatrixAt(s.k, i < show ? s.matrix : ZERO));
        entry.mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
