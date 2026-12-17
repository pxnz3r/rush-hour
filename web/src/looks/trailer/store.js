// The store itself: walls, rain windows, ceiling fixtures, shelf islands with goods, neon signs,
// payment gate, packing benches, light-rope wait line, dispatch dock and the light rig.
// Static pieces are merged into a few meshes because the target GPU (Intel HD 4400) is draw-call bound.
// Everything that shows data (counters, units, padlocks, plinth, gate colour, sockets, rope) has an
// update function that reads the state only; nothing here decides an outcome.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { meshPart } from './assets.js';
import { rng, styleFor, neonTextTexture, packagingAtlas, drawCounter, smooth, clamp } from './util.js';

export const SMALL = 2;   // layer for small props: skipped in the floor mirror on cheaper tiers
const H = 5.5;            // ceiling height (m)

// Helper: a geometry placed at a position (and optional y rotation), ready to merge.
function placed(geo, x, y, z, ry = 0) {
  const g = geo.clone();
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}
const box = (w, h, d, x, y, z) => placed(new THREE.BoxGeometry(w, h, d), x, y + h / 2, z);
const rbox = (w, h, d, r, x, y, z) => placed(new RoundedBoxGeometry(w, h, d, 2, r), x, y + h / 2, z);
// Merge, dropping attributes some parts lack (uv2 etc).
function merge(list) {
  const clean = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k);
    return n;
  });
  return mergeGeometries(clean, false);
}
// Paint a vertex colour over a whole geometry (for merged emissive strips in different colours).
function tint(geo, color, k = 1) {
  const c = new THREE.Color(color).multiplyScalar(k);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
// Unlit HDR emitter: colour above 1 is what makes bloom pick it up and not the lit surfaces.
const emissive = (color, k, opts = {}) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), fog: false, ...opts });

function texSet(set, rx, ry) {
  if (!set) return {};
  const out = {};
  for (const [k, t] of Object.entries(set)) {
    if (!t) continue;
    const c = t.clone(); c.needsUpdate = true; c.repeat.set(rx, ry); c.anisotropy = 4;
    out[k] = c;
  }
  return { map: out.map, normalMap: out.normal, roughnessMap: out.rough };
}

// Products drawn as real units: scanned models where a CC0 one exists, bevelled boxes otherwise.
function unitShapes(assets) {
  const lf = assets.model.long_life_food;
  const scan = (root, part, scale, color) => {
    const p = meshPart(root, part);
    if (!p) return null;
    p.geometry.scale(scale, scale, scale);
    const m = p.material.clone();
    if (color) m.color = new THREE.Color(color);
    return { geometry: p.geometry, material: m, h: p.height * scale };
  };
  const pack = (w, h, d, color, rough = 0.5) => ({
    geometry: rbox(w, h, d, Math.min(w, h, d) * 0.15, 0, 0, 0),
    material: new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.0 }), h,
  });
  return {
    avocado: scan(assets.model.food_avocado_01, '', 1.0) || pack(0.08, 0.12, 0.08, 0x2f4a1a),
    bread: scan(assets.model.hamburger_buns, '', 1.6) || pack(0.18, 0.1, 0.18, 0xc98a42),
    golden_mango: scan(assets.model.lemon, '', 1.7, 0xffe0a0) || pack(0.1, 0.12, 0.1, 0xffb020),
    milk: scan(lf, 'milk', 0.9) || pack(0.09, 0.22, 0.09, 0xf2f2f2),
    coffee: scan(lf, 'beans', 1.0, 0x6b3a1e) || pack(0.1, 0.14, 0.1, 0x4a2a16),
    eggs: pack(0.26, 0.075, 0.12, 0xd9d2c0, 0.85),
    chocolate: pack(0.2, 0.03, 0.09, 0x4a1f2a, 0.35),
    rice: pack(0.17, 0.26, 0.09, 0xe8e0f0, 0.7),
  };
}

// Instanced units get a per-instance "held" value: reserved units glow amber (held for an order).
function addHeldGlow(material) {
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHeld;\nvarying float vHeld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeld = aHeld;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHeld;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.55, 0.12) * vHeld * 1.6;');
  };
  material.customProgramCacheKey = () => 'held-glow';
}

export function createStore({ layout, assets, quality }) {
  const group = new THREE.Group();
  const R = rng(20261204);
  const [FW, FD] = layout.floor.size;
  const X0 = -FW / 2, X1 = FW / 2, Z0 = -FD / 2, Z1 = FD / 2;

  // --- Materials ------------------------------------------------------------------------
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.9, ...texSet(assets.wall, 1, 1), envMapIntensity: 0.4 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0d0f14, roughness: 0.75, metalness: 0.2, envMapIntensity: 0.3 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x9aa3b0, roughness: 0.42, metalness: 0.85, ...texSet(assets.metal, 1, 1), envMapIntensity: 0.9 });
  const shelfMat = new THREE.MeshStandardMaterial({ color: 0x23272f, roughness: 0.38, metalness: 0.7, envMapIntensity: 1.0 });
  const blackGloss = new THREE.MeshStandardMaterial({ color: 0x050507, roughness: 0.12, metalness: 0.0, envMapIntensity: 1.2 });
  const stripMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });

  // --- Architecture: walls with window, door and dock openings ---------------------------
  const winX0 = -14, winX1 = 6, winY0 = 0.9, winY1 = 4.6;
  const walls = [
    // back wall (z = Z0): below and above the long window, and both sides
    box(winX1 - winX0, winY0, 0.3, (winX0 + winX1) / 2, 0, Z0 - 0.15),
    box(winX1 - winX0, H - winY1, 0.3, (winX0 + winX1) / 2, winY1, Z0 - 0.15),
    box(winX0 - X0, H, 0.3, (X0 + winX0) / 2, 0, Z0 - 0.15),
    box(X1 - winX1, H, 0.3, (X1 + winX1) / 2, 0, Z0 - 0.15),
    // front wall (z = Z1)
    box(FW, H, 0.3, 0, 0, Z1 + 0.15),
    // left wall with the entrance glass at z 5..9
    placed(box(5 - Z0, H, 0.3, 0, 0, 0), X0 - 0.15, 0, (Z0 + 5) / 2, Math.PI / 2),
    placed(box(Z1 - 9, H, 0.3, 0, 0, 0), X0 - 0.15, 0, (Z1 + 9) / 2, Math.PI / 2),
    placed(box(4, H - 3.2, 0.3, 0, 0, 0), X0 - 0.15, 3.2, 7, Math.PI / 2),
    // right wall with the dock opening at z 5.75..8.25
    placed(box(5.75 - Z0, H, 0.3, 0, 0, 0), X1 + 0.15, 0, (Z0 + 5.75) / 2, Math.PI / 2),
    placed(box(Z1 - 8.25, H, 0.3, 0, 0, 0), X1 + 0.15, 0, (Z1 + 8.25) / 2, Math.PI / 2),
    placed(box(2.5, H - 3.4, 0.3, 0, 0, 0), X1 + 0.15, 3.4, 7, Math.PI / 2),
  ];
  // UVs scaled by world size so the plaster grain matches everywhere.
  const wallGeo = merge(walls);
  {
    const p = wallGeo.attributes.position, uv = wallGeo.attributes.uv, n = wallGeo.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)) > 0.5;
      uv.setXY(i, (ax ? p.getZ(i) : p.getX(i)) / 4, p.getY(i) / 4);
    }
  }
  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  // Dark ceiling, mullions, pillars, skirting and the outside dock apron: one merged dark mesh.
  const dark = [box(FW, 0.2, FD, 0, H, 0)];
  for (let x = winX0; x <= winX1 + 0.01; x += 2.5) dark.push(box(0.12, winY1 - winY0, 0.2, x, winY0, Z0 + 0.02));
  dark.push(box(winX1 - winX0, 0.14, 0.3, (winX0 + winX1) / 2, winY0 - 0.07, Z0 + 0.1));      // sill
  dark.push(box(winX1 - winX0, 0.16, 0.25, (winX0 + winX1) / 2, 2.75, Z0 + 0.05));             // transom
  for (const [x, z] of [[-6.75, -3.5], [2.25, -3.5], [-6.75, 3.5], [2.25, 3.5]]) dark.push(rbox(0.5, H, 0.5, 0.04, x, 0, z));
  dark.push(box(FW, 0.12, 0.05, 0, 0, Z0 + 0.03), box(FW, 0.12, 0.05, 0, 0, Z1 - 0.03));
  // ceiling beams
  for (let x = -12; x <= 12; x += 6) dark.push(box(0.3, 0.45, FD, x, H - 0.45, 0));
  // outside apron past the dock and the entrance step
  dark.push(box(4, 0.05, 6, X1 + 2, -0.04, 7), box(4, 0.05, 6, X0 - 2, -0.04, 7));
  const darkMesh = new THREE.Mesh(merge(dark), darkMat);
  darkMesh.receiveShadow = true; darkMesh.castShadow = true;
  group.add(darkMesh);

  // --- Ceiling fluorescent fixtures (instanced). Some are off: a store at night saving power. ---
  const fixGeo = rbox(1.3, 0.06, 0.16, 0.02, 0, 0, 0);
  const fixtures = [];
  for (let x = -12; x <= 12; x += 3) for (let z = -8; z <= 8; z += 4) {
    const on = R() > 0.38;
    fixtures.push({ x, z, k: on ? 3.2 + R() * 0.8 : 0.04 });
  }
  const fixMesh = new THREE.InstancedMesh(fixGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), fixtures.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  fixtures.forEach((f, i) => {
    m4.makeTranslation(f.x, H - 0.55, f.z);
    fixMesh.setMatrixAt(i, m4);
    fixMesh.setColorAt(i, col.setRGB(0.82, 0.92, 1.0).multiplyScalar(f.k));
  });
  group.add(fixMesh);

  // --- Shelf islands --------------------------------------------------------------------
  const shelfParts = [], fillers = [];
  const TIERS_Y = [0.18, 0.62, 1.06];
  layout.shelves.forEach((s) => {
    const [x, , z] = s.pos, [w, h, d] = s.size;
    shelfParts.push(rbox(w, 0.14, d, 0.03, x, 0, z));                // kick plate
    shelfParts.push(box(w, h, 0.05, x, 0.1, z));                     // centre back panel
    shelfParts.push(rbox(0.06, h + 0.1, d, 0.02, x - w / 2, 0, z), rbox(0.06, h + 0.1, d, 0.02, x + w / 2, 0, z));
    for (const y of [...TIERS_Y, 1.5]) for (const side of [-1, 1]) {
      shelfParts.push(box(w - 0.08, 0.025, d / 2 - 0.04, x, y, z + side * (d / 4)));
    }
  });
  const shelfMesh = new THREE.Mesh(merge(shelfParts), shelfMat);
  shelfMesh.castShadow = true; shelfMesh.receiveShadow = true;
  group.add(shelfMesh);

  // Filler packaging on the two lower tiers, both faces: instanced boxes with atlas tiles.
  const atlas = packagingAtlas(11);
  const fillGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.06);
  const fillMat = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.55, envMapIntensity: 0.8 });
  fillMat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTile;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = (vMapUv * 0.92 + 0.04 + vec2(mod(aTile, 4.0), floor(aTile / 4.0))) * 0.25;');
  };
  layout.shelves.forEach((s) => {
    const [x, , z] = s.pos, [w, , d] = s.size;
    for (const ty of TIERS_Y.slice(0, 2)) for (const side of [-1, 1]) {
      let cx = x - w / 2 + 0.08;
      let tile = Math.floor(R() * 16), run = 0;
      let bw = 0.14 + R() * 0.12, bh = 0.18 + R() * 0.2, bd = 0.16 + R() * 0.12;
      while (cx + bw < x + w / 2 - 0.06) {
        // a new product facing every 2-5 items: real shelves are runs of the same item, not one item
        if (run-- <= 0) { tile = Math.floor(R() * 16); run = 2 + Math.floor(R() * 4); bw = 0.1 + R() * 0.14; bh = 0.14 + R() * 0.24; bd = 0.14 + R() * 0.14; }
        fillers.push({ x: cx + bw / 2, y: ty + 0.025, z: z + side * (d / 2 - bd / 2 - 0.05), w: bw, h: bh * (0.92 + R() * 0.08), d: bd, tile, ry: side < 0 ? Math.PI : 0 });
        cx += bw + 0.012;
      }
    }
  });
  const fillMesh = new THREE.InstancedMesh(fillGeo, fillMat, fillers.length);
  const tiles = new Float32Array(fillers.length);
  const q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  fillers.forEach((f, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.ry);
    m4.compose(v.set(f.x, f.y + f.h / 2, f.z), q, sc.set(f.w, f.h, f.d));
    fillMesh.setMatrixAt(i, m4);
    tiles[i] = f.tile;
  });
  fillGeo.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 1));
  fillMesh.castShadow = true; fillMesh.receiveShadow = true;
  fillMesh.layers.set(SMALL);
  group.add(fillMesh);

  // LED strips under each top shelf lip, in the product colour (filled once products are known).
  const stripMesh = new THREE.Mesh(new THREE.BufferGeometry(), stripMat);
  group.add(stripMesh);

  // --- Payment gate: an arch of light ---------------------------------------------------
  const g = layout.paymentGate;
  const [gx, , gz] = g.pos, [gw, gh] = g.size;
  const archPts = [];
  for (let i = 0; i <= 40; i++) {
    const a = Math.PI * (i / 40);
    archPts.push(new THREE.Vector3(gx - Math.cos(a) * gw / 2, Math.min(gh, (gh - 0.9) + Math.sin(a) * 0.9), gz));
  }
  const archPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(gx - gw / 2, 0, gz), ...archPts.filter((p, i) => i > 0 && i < 40), new THREE.Vector3(gx + gw / 2, 0, gz),
  ]);
  const gateMat = emissive(0xffb020, 4);
  const gateTube = new THREE.Mesh(new THREE.TubeGeometry(archPath, 120, 0.045, 8, false), gateMat);
  group.add(gateTube);
  const gateFrame = new THREE.Mesh(merge([
    rbox(0.22, gh - 0.9, 0.5, 0.04, gx - gw / 2 - 0.16, 0, gz), rbox(0.22, gh - 0.9, 0.5, 0.04, gx + gw / 2 + 0.16, 0, gz),
    rbox(1.6, 1.0, 0.7, 0.05, gx - gw / 2 - 1.3, 0, gz + 0.1),                   // till counter
  ]), blackGloss);
  gateFrame.castShadow = true;
  group.add(gateFrame);
  if (assets.model.CashRegister_01) {
    const reg = assets.model.CashRegister_01.clone();
    reg.position.set(gx - gw / 2 - 1.3, 1.0, gz + 0.1);
    reg.rotation.y = Math.PI;
    reg.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.layers.set(SMALL); } });
    group.add(reg);
  }

  // --- Packing benches with lit sockets and hanging lamps -------------------------------
  const benchParts = [], socketMeshes = [];
  layout.benches.forEach((b) => {
    const [x, , z] = b.pos, [w, h, d] = [2.4, 1, 1.4];
    benchParts.push(rbox(d, 0.06, w, 0.02, x, h - 0.06, z));
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) benchParts.push(box(0.06, h - 0.06, 0.06, x + dx * (d / 2 - 0.08), 0, z + dz * (w / 2 - 0.08)));
    benchParts.push(box(d - 0.2, 0.03, w - 0.2, x, 0.25, z));     // lower shelf
    benchParts.push(box(0.04, 0.9, w, x + d / 2 - 0.05, h, z));   // back board
    // hanging lamp shade + cable
    benchParts.push(placed(new THREE.CylinderGeometry(0.12, 0.32, 0.22, 20, 1, true), x, 2.6, z));
    benchParts.push(box(0.015, H - 2.7, 0.015, x, 2.7, z));
    const sock = new THREE.Mesh(rbox(0.04, 0.12, 0.5, 0.02, x - d / 2 - 0.01, h - 0.2, z), emissive(0x22e6ff, 3));
    socketMeshes.push(sock);
    group.add(sock);
    if (assets.model.cardboard_box_01) {
      const bx = assets.model.cardboard_box_01.clone();
      bx.position.set(x + 0.1, h, z + 0.55); bx.scale.setScalar(0.8); bx.rotation.y = R() * 0.6;
      bx.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.layers.set(SMALL); } });
      group.add(bx);
    }
  });
  const benchMesh = new THREE.Mesh(merge(benchParts), metalMat);
  benchMesh.castShadow = true; benchMesh.receiveShadow = true;
  group.add(benchMesh);
  const lampBulbs = new THREE.InstancedMesh(new THREE.CircleGeometry(0.3, 20).rotateX(Math.PI / 2), emissive(0xffd9a0, 6, { side: THREE.DoubleSide }), 3);
  layout.benches.forEach((b, i) => { m4.makeTranslation(b.pos[0], 2.5, b.pos[2]); lampBulbs.setMatrixAt(i, m4); });
  group.add(lampBulbs);

  // --- Light-rope wait line ------------------------------------------------------------
  const wl = layout.waitLine;
  const posts = [], ropePts = [[], []];
  for (let i = 0; i <= wl.maxVisible; i++) {
    const z = wl.start[2] + wl.dir[2] * wl.step * i;
    for (const [k, x] of [[0, wl.start[0] - 0.6], [1, wl.start[0] + 0.6]]) {
      posts.push(placed(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 10), x, 0.475, z), placed(new THREE.CylinderGeometry(0.16, 0.18, 0.04, 16), x, 0.02, z));
      if (i > 0) {
        const zp = z - wl.step;
        for (let s = 1; s <= 8; s++) {
          const f = s / 8;
          ropePts[k].push(new THREE.Vector3(x, 0.92 - Math.sin(f * Math.PI) * 0.12, zp + f * wl.step));
        }
      } else ropePts[k].push(new THREE.Vector3(x, 0.92, z));
    }
  }
  const postMesh = new THREE.Mesh(merge(posts), metalMat);
  postMesh.castShadow = true; postMesh.layers.set(SMALL);
  group.add(postMesh);
  const ropeMat = emissive(0x9fe8ff, 2.5);
  const rope = new THREE.Mesh(merge(ropePts.map((pts) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, 0.018, 6))), ropeMat);
  group.add(rope);

  // --- Dispatch dock: raised platform, striped edge, half-open shutter, parcels -----------
  const dk = layout.dispatchDock;
  const [dx, , dz] = dk.pos, [dw, dh, dd] = dk.size;
  const dockMesh = new THREE.Mesh(merge([
    box(dw, dh, dd, dx, 0, dz),
    box(0.08, 2.0, 2.5, X1 - 0.02, 3.4 - 2.0 + 0.0, 7),   // shutter, half up
  ]), metalMat);
  dockMesh.castShadow = true; dockMesh.receiveShadow = true;
  group.add(dockMesh);
  const dockEdge = new THREE.Mesh(box(0.05, 0.08, dd, dx - dw / 2 - 0.02, dh - 0.12, dz), emissive(0xffa020, 3));
  group.add(dockEdge);
  const parcelGeo = assets.model.cardboard_box_01 ? meshPart(assets.model.cardboard_box_01) : null;
  const parcels = new THREE.InstancedMesh(parcelGeo?.geometry || new RoundedBoxGeometry(0.4, 0.3, 0.3, 1, 0.02),
    parcelGeo?.material || new THREE.MeshStandardMaterial({ color: 0x8a6a42 }), 30);
  parcels.castShadow = true; parcels.layers.set(SMALL); parcels.count = 0;
  group.add(parcels);
  const parcelSlots = Array.from({ length: 30 }, (_, i) => ({
    x: dx - dw / 2 + 0.4 + (i % 5) * 0.55, z: dz - dd / 2 + 0.4 + (Math.floor(i / 5) % 3) * 0.7, y: dh + Math.floor(i / 15) * 0.32, ry: R() * 0.5 - 0.25,
  }));
  if (assets.model.WetFloorSign_01) {
    const ws = assets.model.WetFloorSign_01.clone();
    ws.position.set(-8.5, 0, 5.2); ws.rotation.y = 0.7;
    ws.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    group.add(ws);
  }

  // --- Neon signs (emissive planes with canvas tubes; the matching point lights sit next to them) ---
  const signs = [];
  const sign = (text, color, w, h, pos, ry = 0, k = 5) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
      map: neonTextTexture(text, color), color: new THREE.Color(1, 1, 1).multiplyScalar(k), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    m.position.set(...pos); m.rotation.y = ry;
    group.add(m); signs.push(m);
    return m;
  };
  sign('RUSH HOUR', 0xff2bd6, 6, 1.5, [-4, 3.75, Z0 + 0.35], 0, 7);
  sign('OPEN 24H', 0x22e6ff, 2.4, 0.6, [X0 + 0.3, 3.6, 7], Math.PI / 2, 6);
  sign('PACKING', 0x22e6ff, 3.2, 0.8, [X1 - 0.25, 3.3, -2], -Math.PI / 2, 5);
  sign('DISPATCH', 0xffa020, 2.8, 0.7, [X1 - 0.25, 4.1, 7], -Math.PI / 2, 5);
  sign('PAY HERE', 0x7cff4f, 2.2, 0.55, [gx, gh + 0.45, gz], 0, 4);

  // Per-shelf signs, counters, padlocks and plinths are built when the product names arrive.
  const shelfInfo = [];
  const unitShapesByName = unitShapes(assets);
  const padGeo = merge([
    rbox(0.22, 0.18, 0.08, 0.03, 0, 0, 0),
    placed(new THREE.TorusGeometry(0.075, 0.018, 8, 20, Math.PI), 0, 0.18, 0),
  ]);
  const plinthGeo = merge([
    placed(new THREE.CylinderGeometry(0.34, 0.38, 0.86, 40), 0, 0.43, 0),
    placed(new THREE.CylinderGeometry(0.36, 0.36, 0.02, 40), 0, 0.87, 0),
  ]);
  const haloGeo = new THREE.TorusGeometry(0.42, 0.012, 8, 64).rotateX(Math.PI / 2);

  function buildProducts(products) {
    for (const s of shelfInfo) group.remove(s.root);
    shelfInfo.length = 0;
    const stripGeos = [];
    products.slice(0, layout.shelves.length).forEach((p, i) => {
      const spec = layout.shelves[i];
      const [x, , z] = spec.pos, [w, , d] = spec.size;
      const st = styleFor(p.name);
      const root = new THREE.Group();
      group.add(root);
      // LED strip under each shelf lip, both faces
      for (const y of [...TIERS_Y, 1.5]) for (const side of [-1, 1]) {
        stripGeos.push(tint(box(w - 0.1, 0.012, 0.015, x, y - 0.012, z + side * (d / 2 - 0.01)), st.color, y === 1.5 ? 4 : 2.6));
      }
      // Neon header floating over the island
      const header = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.65), new THREE.MeshBasicMaterial({
        map: neonTextTexture(st.label, st.color, { size: st.label.length > 9 ? 110 : 150 }), color: new THREE.Color(5, 5, 5),
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
      }));
      header.position.set(x, 2.35, z + 0.02);
      root.add(header);
      // LED counter (available big, reserved small)
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96;
      const ctex = new THREE.CanvasTexture(cv); ctex.colorSpace = THREE.SRGBColorSpace;
      const counter = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.23), new THREE.MeshBasicMaterial({ map: ctex, color: new THREE.Color(2.2, 2.2, 2.2), fog: false }));
      counter.position.set(x + w / 2 - 0.42, 1.78, z + d / 2 - 0.02);
      const counterBack = new THREE.Mesh(rbox(0.7, 0.3, 0.06, 0.02, 0, -0.15, -0.04), blackGloss);
      counter.add(counterBack);
      root.add(counter);
      // Padlock hanging over the shelf: tinted when a thread holds this product's lock.
      const padMat = new THREE.MeshStandardMaterial({ color: 0x9a8a60, metalness: 0.9, roughness: 0.3, emissive: 0x000000 });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.set(x - w / 2 + 0.3, 2.0, z + 0.05);
      pad.layers.set(SMALL);
      root.add(pad);
      // Real units on the top tier, front face. Count = initial stock (max 12).
      const shape = unitShapesByName[p.name] || unitShapesByName.rice;
      const n = Math.min(12, Math.max(1, p.initial));
      const mat = shape.material.clone();
      addHeldGlow(mat);
      const units = new THREE.InstancedMesh(shape.geometry, mat, n);
      units.geometry = shape.geometry.clone();
      units.geometry.setAttribute('aHeld', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
      units.castShadow = true; units.layers.set(SMALL);
      const slots = [];
      const span = Math.min(w - 0.3, n * 0.24);
      for (let k = 0; k < n; k++) {
        slots.push(new THREE.Vector3(x - span / 2 + (k + 0.5) * (span / n), TIERS_Y[2] + 0.025, z + d / 4 + 0.06));
      }
      root.add(units);
      // Last-unit plinth with a halo: in the aisle in front of the island.
      const plinth = new THREE.Group();
      plinth.position.set(x, 0, z + d / 2 + 0.9);
      const pm = new THREE.Mesh(plinthGeo, blackGloss); pm.castShadow = true; plinth.add(pm);
      const ring = new THREE.Mesh(haloGeo, emissive(st.color, 6)); ring.position.y = 0.88; plinth.add(ring);
      const halo = new THREE.Mesh(haloGeo, emissive(st.color, 3, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.position.y = 1.25; halo.scale.setScalar(0.55); plinth.add(halo);
      const heroMat = shape.material.clone();
      heroMat.emissive = new THREE.Color(st.color); heroMat.emissiveIntensity = 0.12;   // the last unit glows faintly
      const hero = new THREE.Mesh(shape.geometry, heroMat);
      hero.position.y = 0.88; hero.scale.setScalar(1.5); hero.castShadow = true; plinth.add(hero);
      plinth.visible = false;
      root.add(plinth);
      shelfInfo.push({ name: p.name, root, units, slots, counter: { cv, ctex, last: '' }, pad, padMat, plinth, ring, halo, color: st.color, plinthPos: new THREE.Vector3(x, 1.3, z + d / 2 + 0.9) });
    });
    stripMesh.geometry.dispose();
    stripMesh.geometry = merge(stripGeos);
  }

  // --- Light rig. Fixed light count, so shaders never recompile when the state changes. ---
  const lights = {};
  const hemi = new THREE.HemisphereLight(0x2a3450, 0x06070a, 0.6);
  group.add(hemi);
  function spot(name, color, intensity, pos, target, angle, penumbra, shadow) {
    const l = new THREE.SpotLight(color, intensity, 14, angle, penumbra, 2);
    l.position.set(...pos); l.target.position.set(...target);
    l.castShadow = shadow;
    if (shadow) { l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0004; l.shadow.normalBias = 0.02; l.shadow.camera.near = 0.5; l.shadow.camera.far = 12; }
    group.add(l, l.target);
    lights[name] = l;
    return l;
  }
  spot('aisle', 0xcfe2ff, 240, [-2.2, H - 0.6, -3.5], [-2.2, 0, -3.2], 0.95, 0.7, quality !== 'low');
  spot('pack', 0xffe2b8, 70, [11.6, H - 0.6, -2], [12, 0, -2], 0.85, 0.6, quality === 'high');
  spot('front', 0xa8c4ff, 120, [-8, H - 0.6, 4.5], [-6, 0, 4], 1.0, 0.8, false);
  function point(name, color, intensity, pos, dist) {
    const l = new THREE.PointLight(color, intensity, dist, 2);
    l.position.set(...pos);
    group.add(l);
    lights[name] = l;
  }
  point('gate', 0xffb020, 14, [gx, 2.4, gz + 0.4], 9);
  point('sign', 0xff2bd6, 30, [-4, 3.6, Z0 + 0.9], 14);
  point('door', 0x22e6ff, 14, [X0 + 0.8, 3.0, 7], 9);
  point('plinth', 0xffd23a, 0, [0, 1.6, 0], 5);
  point('dock', 0xff8a2a, 30, [X1 + 1.5, 3.2, 7], 12);
  point('packsign', 0x22e6ff, 8, [X1 - 0.8, 3.2, -2], 7);

  // --- Per-frame state display ---------------------------------------------------------
  const red = new THREE.Color(0xff3a2a), amber = new THREE.Color(0xffb020), green = new THREE.Color(0x4dff6a), idle = new THREE.Color(0x6a7cff);
  const tmp = new THREE.Color();
  let productsKey = '';

  function update(state, t) {
    const key = state.products.map((p) => p.name + p.initial).join(',');
    if (key !== productsKey && state.products.length) { productsKey = key; buildProducts(state.products); }

    // Shelves: units, counters, padlocks, plinths.
    let plinthOn = null;
    state.products.forEach((p, i) => {
      const s = shelfInfo[i];
      if (!s) return;
      const held = s.units.geometry.attributes.aHeld;
      const n = s.slots.length;
      const avail = clamp(p.available, 0, n), res = clamp(p.reserved, 0, n - avail);
      // Units leave from the right end as they are dispatched; available first, held after.
      s.units.count = avail + res;
      for (let k = 0; k < avail + res; k++) {
        const sl = s.slots[k];
        m4.makeRotationY(((k * 7919) % 13) / 13 * 0.6 - 0.3).setPosition(sl);
        s.units.setMatrixAt(k, m4);
        held.array[k] = k >= avail ? 1 : 0;
      }
      s.units.instanceMatrix.needsUpdate = true; held.needsUpdate = true;
      const label = `${p.available}|${p.reserved}`;
      if (label !== s.counter.last) { s.counter.last = label; drawCounter(s.counter.cv, p.available, p.reserved, s.color); s.counter.ctex.needsUpdate = true; }
      const locked = !!p.lockHolder;
      s.padMat.emissive.set(locked ? 0xff5a1e : 0x000000);
      s.padMat.emissiveIntensity = locked ? 2.5 : 0;
      s.pad.position.y = 2.0 + (locked ? 0 : 0.12);
      // Last-unit plinth: shown while exactly one unit is left on the shelf.
      const last = p.available === 1;
      s.plinth.visible = last;
      if (last) {
        const pulse = 0.75 + 0.25 * Math.sin(t * 3.1 + i);
        s.halo.scale.setScalar(0.55 + 0.08 * Math.sin(t * 2.3));
        s.halo.material.color.set(s.color).multiplyScalar(3 * pulse);
        s.units.count = 0;    // the last unit sits on the plinth instead
        if (!plinthOn) plinthOn = s;
      }
    });
    const pl = lights.plinth;
    if (plinthOn) { pl.position.copy(plinthOn.plinthPos); pl.color.set(plinthOn.color); pl.intensity = 6 * (0.8 + 0.2 * Math.sin(t * 3.1)); }
    else pl.intensity = 0;

    // Gate colour: green flash on a recent payment, red on a recent failure, amber while orders wait to pay.
    const now = state.uptime;
    const recent = (kind, win) => state.recentEvents.some((e) => e.kind === kind && now - e.t >= 0 && now - e.t < win);
    let gk = 1.2;
    if (recent('payment_failed', 0.8)) { tmp.copy(red); gk = 6; }
    else if (recent('paid', 0.5)) { tmp.copy(green); gk = 6; }
    else if ((state.stageCounts.RESERVED || 0) > 0) { tmp.copy(amber); gk = 3.5 + Math.sin(t * 2.2) * 0.8; }
    else tmp.copy(idle);
    gateMat.color.copy(tmp).multiplyScalar(gk);
    lights.gate.color.copy(tmp);
    lights.gate.intensity = 4 * gk;

    // Bench sockets: lit cyan when a packer holds that station, dim red when free.
    const busy = Object.keys(state.stations.busy || {}).sort();
    socketMeshes.forEach((m, i) => {
      const on = i < busy.length;
      m.material.color.set(on ? 0x22e6ff : 0xff3a2a).multiplyScalar(on ? 4 : 0.6);
    });
    // Rope glows brighter when packers queue for a station.
    ropeMat.color.set(0x9fe8ff).multiplyScalar(state.waitQueue > 0 ? 3.5 + Math.sin(t * 4) * 0.6 : 1.6);

    // Parcels on the dock: one per dispatched order, capped.
    const dispatched = Math.min(30, state.stageCounts.DISPATCHED || 0);
    parcels.count = dispatched;
    for (let i = 0; i < dispatched; i++) {
      const s = parcelSlots[i];
      m4.makeRotationY(s.ry).setPosition(s.x, s.y, s.z);
      parcels.setMatrixAt(i, m4);
    }
    parcels.instanceMatrix.needsUpdate = true;
    // Flicker one dead-ish fixture deterministically from t (store at night).
    const fl = smooth(0.4, 0.6, Math.sin(t * 13.7) * Math.sin(t * 3.1 + 1.0));
    fixMesh.setColorAt(3, col.setRGB(0.82, 0.92, 1.0).multiplyScalar(0.05 + fl * 3));
    fixMesh.instanceColor.needsUpdate = true;
  }

  // Haze shaft sources for haze.js: under spots, lit fixtures, the bench lamps, the window, the dock.
  const shafts = [
    { pos: [-2.2, H - 0.6, -3.5], len: 5.0, r: 3.3, color: 0xcfe2ff, k: 0.05 },
    { pos: [11.6, H - 0.6, -2], len: 5.0, r: 2.4, color: 0xffe2b8, k: 0.05 },
    { pos: [-8, H - 0.6, 4.5], len: 5.0, r: 3.2, color: 0xa8c4ff, k: 0.03 },
    ...layout.benches.map((b) => ({ pos: [b.pos[0], 2.55, b.pos[2]], len: 2.5, r: 0.9, color: 0xffd9a0, k: 0.06 })),
    ...fixtures.filter((f) => f.k > 1).filter((_, i) => i % 3 === 0).map((f) => ({ pos: [f.x, H - 0.6, f.z], len: 4.8, r: 1.4, color: 0xd8e8ff, k: 0.018 })),
  ];

  return {
    group, update, lights, shafts, signs, window: { x0: winX0, x1: winX1, y0: winY0, y1: winY1, z: Z0 + 0.05 },
    hideInAO: [...signs, fixMesh, lampBulbs],
  };
}
