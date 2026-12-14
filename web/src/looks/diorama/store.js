// The static store: slab, floor, cut-away walls, wall fridges and shelving, entrance, manager console,
// payment gate, packing bay, wait line, dispatch dock, delivery van and yard. Positions follow layout.js
// (x -15..15, z -10..10); the slab adds a delivery yard on the right (x 15..20) for the van.
// Everything static is merged by build.js into a few meshes. The parts that show state (gate light,
// door panels, bench sockets, parcels, staging baskets, displays) are returned in `dyn` for update().
import * as THREE from 'three';
import { Builder, MATS, rng } from './build.js';
import { lambert, phong } from './light.js';
import { C } from './palette.js';
import { neonSign, panelText, signPlane, liveDisplay, FONT, MONO } from './signs.js';

// The slab: the store (x -15..15, z -10..10), the delivery yard on the right and the street out front.
// depth 0.9: a deeper warm-brown slab edge, like R01's wooden plinth (round 3).
export const SLAB = { x0: -15.6, x1: 20.0, z0: -10.4, z1: 14.4, depth: 0.9 };
const WALL_H = 4.0;
export const DOOR = { x: -15.0, z: 7.0, z0: 5.0, z1: 9.0 };
export const EXIT = { x: 8.0, z: 10.3, x0: 6.4, x1: 9.6 };
export const STAGING = { x: 12.0, z: 4.35, y: 0.86 };
const VAN = { x0: 15.45, x1: 20.4, z0: 5.95, z1: 8.05 };
export const STAFF_SPOTS = [[11.0, -8.55], [12.0, -8.2], [12.9, -8.6], [11.6, -7.5], [13.0, -7.3], [10.6, -7.7]];

const FRUIT = ['#ff9f1c', '#e8473c', '#f5c93b', '#8cc63f', '#ff9f1c', '#b8302c'];
const PACKS = ['#e8473c', '#2f6fcf', '#f5c93b', '#e8e4d8', '#3d9e4f', '#f28a2e', '#ef6aa0', '#2fa6b8', '#6a4fc7', '#e8e4d8'];

export function buildStore(scene, layout) {
  const b = new Builder();
  const r = rng(20261203);
  const dyn = {};

  // --- Slab and floor --------------------------------------------------------------------
  const sw = SLAB.x1 - SLAB.x0, sd = SLAB.z1 - SLAB.z0;
  const sx = (SLAB.x0 + SLAB.x1) / 2, sz = (SLAB.z0 + SLAB.z1) / 2;
  // The slab is a warm brown wooden plinth (R01). Unlit ('emit') so its sides stay the same brown on the
  // sunny and the shaded side, like a painted model base; a lighter lip marks the top edge.
  b.box(sw, SLAB.depth, sd, C.slabSide, sx, -SLAB.depth, sz, { bucket: 'emit', glow: 0.85 });
  b.box(sw + 0.04, 0.08, sd + 0.04, C.slabTop, sx, -0.09, sz, { bucket: 'emit', glow: 0.9 });

  // The store floor (tiles, wear, drains) and the street out front are laid by details.js.
  // Left strip outside the entrance wall, and the delivery yard's asphalt.
  b.box(0.25, 0.03, 10.45 - SLAB.z0, '#9a917f', SLAB.x0 + 0.125, 0, (SLAB.z0 + 10.45) / 2, { bucket: 'flat' });
  b.box(SLAB.x1 - 15.1, 0.025, 10.45 - SLAB.z0, C.asphalt, (15.1 + SLAB.x1) / 2, 0, (SLAB.z0 + 10.45) / 2, { bucket: 'flat' });
  yard(b, r);

  // Floor markings: entrance arrows, gate lane, the packers' wait line tape and a worn path.
  for (const z of [6.0, 8.0]) arrow(b, -13.2, z, 0, C.mintLight);
  for (let i = 0; i < 4; i++) arrow(b, 4.2 + i * 1.0, 4.6, 0, '#f5c93b');
  arrow(b, 8.0, 8.4, Math.PI / 2, C.mintLight);
  for (const x of [7.95, 9.05]) b.box(0.08, 0.012, 8.0, '#f5c93b', x, 0.02, -4.15, { bucket: 'flat' });
  for (let z = -8.1; z <= -0.3; z += 0.9) b.box(1.0, 0.012, 0.06, '#f5c93b', 8.5, 0.02, z, { bucket: 'flat' });
  // Scuffed traffic path in the main aisle (a path with a memory).
  for (let i = 0; i < 40; i++) {
    const x = -13 + r() * 20, z = 2.2 + r() * 1.6;
    b.box(0.3 + r() * 0.5, 0.004, 0.05 + r() * 0.06, C.floorGrout, x, 0.02, z, { bucket: 'flat', ry: r() * 0.4 - 0.2 });
  }

  // --- Walls -----------------------------------------------------------------------------
  // Back wall (z = -10) and left wall (x = -15) stand full height; the front and right walls are cut
  // down to a low section so the camera sees in, like the kit's arena.
  wall(b, -15.35, 15.1, -10.35, -10.0, WALL_H, 'x');
  wall(b, -15.35, -15.0, -10.0, DOOR.z0, WALL_H, 'z');
  wall(b, -15.35, -15.0, DOOR.z1, 10.45, WALL_H, 'z');
  b.box(0.35, WALL_H - 3.0, DOOR.z1 - DOOR.z0, C.wall, -15.175, 3.0, DOOR.z, {}); // lintel over the doors
  b.box(0.36, 0.06, DOOR.z1 - DOOR.z0, C.wallCap, -15.175, WALL_H, DOOR.z);
  cutWall(b, -15.35, EXIT.x0, 10.2, 10.45, 'x');
  cutWall(b, EXIT.x1, 15.35, 10.2, 10.45, 'x');
  cutWall(b, 15.1, 15.35, -10.35, 5.55, 'z');
  cutWall(b, 15.1, 15.35, 8.45, 10.45, 'z');

  // --- Back wall: fridges, pantry shelving, staff corner --------------------------------
  for (let i = 0; i < 6; i++) fridge(b, r, -14.55 + i * 1.9 + 0.95, 1.86, i);
  for (let i = 0; i < 3; i++) wallShelf(b, r, -2.0 + i * 3.0 + 1.5, 2.9);
  staffCorner(b, r);
  // Section headers above the fridges.
  // Signs hang at z -9.74, in front of the pilasters, and above the fridges and pantry shelves.
  // Neon on dark boards (neonSign): tube + pale core + soft additive glow, never clipped to white.
  const dairy = neonSign('DAIRY + DRINKS', C.neonCyan, 4.2, 0.8, { size: 130 });
  dairy.position.set(-9.0, 3.4, -9.74); scene.add(dairy);
  const big = neonSign('RUSH HOUR', C.neonPink, 5.4, 1.15, { size: 230, spacing: 0.1 });
  big.position.set(2.5, 3.22, -9.74); scene.add(big);
  const small = neonSign('24H MARKET', C.neonAmber, 2.7, 0.7, { size: 170, spacing: 0.1 });
  small.position.set(8.0, 3.35, -9.74); scene.add(small);

  // --- Left wall: produce wall, flowers, carts, baskets, entrance -------------------------
  produceWall(b, r);
  flowers(b, r, -14.45, -2.6);
  for (let i = 0; i < 4; i++) cart(b, -14.35, 0.7 + i * 0.55, Math.PI);
  basketStack(b, -14.45, 4.35);
  const open = neonSign('OPEN 24/7', C.neonGreen, 2.4, 0.6, { size: 160 });
  open.position.set(-14.96, 3.45, DOOR.z); open.rotation.y = Math.PI / 2; scene.add(open);
  dyn.doors = entrance(b, scene);
  // Convex security mirror high in the back-left corner.
  b.sphere(0.32, C.glassDeep, -14.75, 3.4, -9.75, { sz: 0.5, sx: 0.8, bucket: 'shiny' });
  b.box(0.06, 0.06, 0.3, C.steelDark, -14.85, 3.4, -9.85);

  // --- Manager console at the front-left -------------------------------------------------
  dyn.console = managerConsole(b, scene, -10.6, 8.9);

  // --- Payment gate, checkout plaza, exit --------------------------------------------------
  dyn.gate = paymentGate(b, scene, layout.paymentGate);
  plaza(b, r);
  promoFloor(b, r, scene);

  // --- Packing bay: benches, gantry with the three semaphore sockets, staging, wait line ---
  dyn.benches = layout.benches.map((bench) => packBench(b, scene, r, bench));
  dyn.semaphore = gantry(b, scene, layout.benches);
  dyn.staging = stagingTable(b, scene);
  waitLineRopes(b);

  // --- Dispatch dock and van ---------------------------------------------------------------
  dock(b, r);
  dyn.van = van(b, scene);

  const group = b.build('store');
  scene.add(group);
  return { group, dyn };
}

// =========================================================================================
// Pieces. Each takes the builder and draws one assembly; dimensions are metres.
// =========================================================================================

function arrow(b, x, z, ry, hex) {
  b.push(x, 0.02, z, ry);
  b.box(0.5, 0.012, 0.12, hex, -0.1, 0, 0, { bucket: 'flat' });
  b.box(0.26, 0.012, 0.1, hex, 0.18, 0, 0.07, { bucket: 'flat', ry: 0.7 });
  b.box(0.26, 0.012, 0.1, hex, 0.18, 0, -0.07, { bucket: 'flat', ry: -0.7 });
  b.pop();
}

/** A full-height wall: navy plaster above a mint tiled wainscot, with a pale cut cap on top. */
function wall(b, x0, x1, z0, z1, h, along) {
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  b.box(w, h, d, C.wall, cx, 0, cz);
  b.box(w + 0.02, 0.06, d + 0.02, C.wallCap, cx, h, cz);
  // Interior face: wainscot, a dado rail and a skirting line.
  const inX = along === 'z' ? x1 + 0.01 : cx, inZ = along === 'x' ? z1 + 0.01 : cz;
  const len = along === 'x' ? w : d;
  const wx = along === 'x' ? len : 0.02, wz = along === 'x' ? 0.02 : len;
  b.box(wx, 1.05, wz, C.mint, inX, 0, inZ);
  b.box(along === 'x' ? len : 0.05, 0.06, along === 'x' ? 0.05 : len, C.mintPale, inX, 1.05, inZ);
  b.box(along === 'x' ? len : 0.04, 0.1, along === 'x' ? 0.04 : len, C.mintDeep, inX, 0, inZ);
  // Pilasters every 3.8 m break the long plane, as the kit's arena wall does.
  for (let s = 1.9; s < len - 0.5; s += 3.8) {
    const px = along === 'x' ? x0 + s : x1 + 0.08, pz = along === 'x' ? z1 + 0.08 : z0 + s;
    b.box(along === 'x' ? 0.32 : 0.16, h - 0.02, along === 'x' ? 0.16 : 0.32, C.wallMid, px, 0, pz);
  }
}

/** A wall cut down to a low section: the cut top is pale so the section reads like a model. */
function cutWall(b, x0, x1, z0, z1, along) {
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, h = 0.55;
  b.box(w, h, d, C.wall, cx, 0, cz);
  b.box(w + 0.01, 0.04, d + 0.01, C.wallCap, cx, h, cz);
  const len = along === 'x' ? w : d;
  for (let s = 0.9; s < len - 0.3; s += 2.0) {
    const px = along === 'x' ? x0 + s : cx, pz = along === 'x' ? cz : z0 + s;
    b.box(along === 'x' ? 0.14 : w + 0.04, 0.7, along === 'x' ? d + 0.04 : 0.14, C.wallMid, px, 0, pz); // window mullion stubs
  }
}

/** A glass-door wall fridge with four lit shelves of packs. */
function fridge(b, r, x, w, idx) {
  const z0 = -10.0, depth = 0.9, zc = z0 + depth / 2;
  b.push(x, 0, zc);
  b.box(w, 0.18, depth, C.steelDeep, 0, 0, 0);                    // kick plate
  b.box(w, 2.3, 0.06, C.fridgeLight, 0, 0.18, -depth / 2 + 0.05, { bucket: 'emit', glow: 0.85 }); // lit back
  for (const s of [-1, 1]) b.box(0.06, 2.5, depth, C.cream, s * (w / 2 - 0.03), 0.18, 0);
  b.box(w, 0.32, depth, C.cream, 0, 2.48, 0);                     // header
  b.box(w - 0.1, 0.16, 0.02, idx % 2 ? C.teal : C.blue, 0, 2.56, depth / 2 + 0.005); // header strip
  b.box(w - 0.16, 0.04, 0.05, C.fridgeLight, 0, 2.43, depth / 2 - 0.1, { bucket: 'emit', glow: 1.6 }); // LED bar
  for (let s = 0; s < 4; s++) {
    const y = 0.32 + s * 0.52;
    b.box(w - 0.14, 0.025, depth - 0.2, C.steel, 0, y, -0.02);
    // Packs: bottles, cartons and cans in tight facings.
    let px = -w / 2 + 0.14;
    while (px < w / 2 - 0.14) {
      const kind = r();
      const hex = pick(r, PACKS);
      if (kind < 0.4) { b.cyl(0.05, 0.055, 0.28, hex, px, y + 0.025, 0.02, { seg: 7 }); b.cyl(0.022, 0.03, 0.06, C.cream, px, y + 0.3, 0.02, { seg: 6 }); px += 0.13; }
      else if (kind < 0.75) { b.box(0.11, 0.24, 0.11, hex, px, y + 0.025, 0.02); b.box(0.11, 0.05, 0.02, C.cream, px, y + 0.17, 0.08); px += 0.13; }
      else { b.cyl(0.045, 0.045, 0.14, hex, px, y + 0.025, 0.06, { seg: 7 }); b.cyl(0.045, 0.045, 0.14, hex, px, y + 0.165, 0.06, { seg: 7 }); px += 0.11; }
    }
  }
  // Two glass doors with dark frames and long handles.
  for (const s of [-1, 1]) {
    const dx = s * (w / 4);
    b.box(w / 2 - 0.04, 2.24, 0.02, C.glass, dx, 0.2, depth / 2 - 0.02, { bucket: 'glass' });
    b.box(w / 2 - 0.02, 0.05, 0.05, C.steelDeep, dx, 0.18, depth / 2 - 0.02);
    b.box(w / 2 - 0.02, 0.05, 0.05, C.steelDeep, dx, 2.39, depth / 2 - 0.02);
    b.box(0.05, 2.26, 0.05, C.steelDeep, dx + s * (w / 4 - 0.02), 0.18, depth / 2 - 0.02);
    b.box(0.03, 0.8, 0.04, C.steel, dx - s * (w / 4 - 0.1), 1.0, depth / 2 + 0.03);
  }
  b.box(0.05, 2.26, 0.05, C.steelDeep, 0, 0.18, depth / 2 - 0.02);
  b.pop();
}

function pick(r, arr) { return arr[Math.floor(r() * arr.length)]; }

/** Open pantry shelving against the back wall: cans, cereal boxes and jars with red price strips. */
function wallShelf(b, r, x, w) {
  const z0 = -10.0, depth = 0.55;
  b.push(x, 0, z0 + depth / 2);
  b.box(w, 0.14, depth, C.steelDeep, 0, 0, 0);
  b.box(w, 2.1, 0.05, C.creamDark, 0, 0.14, -depth / 2 + 0.03);
  for (const s of [-1, 1]) b.box(0.05, 2.2, depth, C.steel, s * (w / 2 - 0.025), 0, 0);
  for (let s = 0; s < 5; s++) {
    const y = 0.16 + s * 0.42;
    b.box(w - 0.06, 0.03, depth - 0.04, C.cream, 0, y, 0);
    b.box(w - 0.06, 0.06, 0.012, s % 2 ? C.red : C.yellow, 0, y - 0.03, depth / 2 - 0.01);
    let px = -w / 2 + 0.12;
    while (px < w / 2 - 0.12) {
      const hex = pick(r, PACKS), k = r();
      if (k < 0.45) { const h = 0.22 + r() * 0.1; b.box(0.16, h, 0.24, hex, px, y + 0.03, 0.0); b.box(0.16, 0.05, 0.005, C.cream, px, y + 0.03 + h * 0.6, 0.122); px += 0.18; }
      else if (k < 0.8) { for (let j = 0; j < 2; j++) b.cyl(0.055, 0.055, 0.12, hex, px, y + 0.03 + j * 0.121, 0.05, { seg: 8 }); px += 0.13; }
      else { b.cyl(0.06, 0.06, 0.18, C.glass, px, y + 0.03, 0.05, { seg: 8 }); b.cyl(0.062, 0.062, 0.04, hex, px, y + 0.21, 0.05, { seg: 8 }); px += 0.14; }
    }
  }
  b.box(w, 0.08, depth, C.steel, 0, 2.3, 0);
  b.pop();
}

/** The staff corner at the back right: staff door, clock, coffee counter, water cooler, lockers. */
function staffCorner(b, r) {
  const z = -10.0;
  // Staff door with a porthole.
  b.box(1.1, 2.2, 0.06, C.mintDeep, 10.75, 0, z + 0.03);
  b.box(1.24, 0.08, 0.1, C.steelDark, 10.75, 2.2, z + 0.05);
  for (const s of [-1, 1]) b.box(0.07, 2.2, 0.1, C.steelDark, 10.75 + s * 0.6, 0, z + 0.05);
  b.cyl(0.15, 0.15, 0.03, C.glassDeep, 10.75, 1.5, z + 0.065, { rx: Math.PI / 2, seg: 12 });
  b.box(0.04, 0.12, 0.06, C.steel, 11.15, 1.0, z + 0.09);
  // Coffee counter.
  b.box(1.4, 0.9, 0.6, C.creamDark, 12.25, 0, z + 0.3);
  b.box(1.46, 0.05, 0.64, C.woodDark, 12.25, 0.9, z + 0.32);
  b.box(0.42, 0.5, 0.38, C.steelDeep, 11.95, 0.95, z + 0.24);
  b.box(0.3, 0.08, 0.02, C.neonRed, 11.95, 1.3, z + 0.44, { bucket: 'emit', glow: 1.2 });
  for (let i = 0; i < 4; i++) b.cyl(0.04, 0.032, 0.09, i % 2 ? C.cream : C.red, 12.4 + i * 0.1, 0.95, z + 0.4, { seg: 7 });
  // Water cooler.
  b.box(0.36, 1.0, 0.36, C.cream, 13.25, 0, z + 0.25);
  b.cyl(0.15, 0.15, 0.4, C.glassDeep, 13.25, 1.0, z + 0.25, { seg: 10 });
  // Lockers.
  for (let i = 0; i < 4; i++) {
    const lx = 13.7 + i * 0.36;
    b.box(0.34, 1.95, 0.5, i % 2 ? C.mintLight : C.mint, lx, 0, z + 0.25);
    for (let v = 0; v < 3; v++) b.box(0.18, 0.02, 0.01, C.mintDeep, lx, 1.6 + v * 0.06, z + 0.505);
    b.box(0.03, 0.12, 0.03, C.steel, lx + 0.11, 1.0, z + 0.52);
  }
  b.box(1.5, 0.08, 0.52, C.mintDeep, 14.24, 1.95, z + 0.25);
  // A bench in front of the lockers and a notice board above the counter.
  b.box(1.3, 0.06, 0.34, C.wood, 14.2, 0.42, z + 0.95);
  for (const s of [-1, 1]) b.box(0.05, 0.42, 0.3, C.steelDark, 14.2 + s * 0.58, 0, z + 0.95);
  b.box(1.1, 0.7, 0.03, C.wood, 12.25, 1.65, z + 0.02);
  for (let i = 0; i < 6; i++) b.box(0.18 + r() * 0.1, 0.22, 0.01, pick(r, ['#f6f3ec', '#f5c93b', '#ef6aa0', '#62c2ad']), 11.85 + (i % 3) * 0.3, 1.72 + Math.floor(i / 3) * 0.28, z + 0.04, { rz: r() * 0.2 - 0.1 });
}

/** Angled produce crates along the left wall: oranges, apples, lemons, limes. */
function produceWall(b, r) {
  for (let i = 0; i < 6; i++) {
    const z = -9.3 + i * 0.95;
    b.push(-14.55, 0, z, Math.PI / 2);
    b.box(0.92, 0.5, 0.9, C.woodDark, 0, 0, 0);
    for (let tier = 0; tier < 2; tier++) {
      const y = 0.5 + tier * 0.38, zz = 0.15 - tier * 0.3;
      b.push(0, y, zz, 0, -0.35);
      b.box(0.88, 0.16, 0.42, C.wood, 0, 0, 0);
      for (const s of [-1, 1]) b.box(0.88, 0.04, 0.02, C.woodDeep, 0, 0.12, s * 0.2);
      const hex = FRUIT[(i * 2 + tier) % FRUIT.length];
      for (let f = 0; f < 14; f++) b.sphere(0.06, hex, -0.36 + (f % 7) * 0.12, 0.18 + (r() * 0.02), -0.1 + Math.floor(f / 7) * 0.13, { seg: 7, rings: 5 });
      b.pop();
    }
    b.box(0.3, 0.16, 0.02, '#222', 0, 0.28, 0.46);
    b.pop();
  }
  // A long wall mirror strip above the produce, typical of a market.
  b.box(0.03, 0.5, 5.6, C.glassDeep, -14.97, 1.75, -6.9, { bucket: 'shiny' });
}

function flowers(b, r, x, z) {
  b.box(0.7, 0.45, 1.6, C.woodDark, x, 0, z);
  for (let i = 0; i < 6; i++) {
    const bz = z - 0.6 + (i % 3) * 0.6, bx = x + (i < 3 ? -0.15 : 0.18), by = 0.45;
    b.cyl(0.13, 0.1, 0.28, C.steel, bx, by, bz, { seg: 8 });
    const hex = pick(r, ['#ef6aa0', '#f5c93b', '#e8473c', '#b14fb5', '#f6f3ec']);
    for (let f = 0; f < 7; f++) {
      const a = (f / 7) * Math.PI * 2;
      b.rod([bx, by + 0.2, bz], [bx + Math.cos(a) * 0.12, by + 0.55 + r() * 0.15, bz + Math.sin(a) * 0.12], 0.008, C.avocadoLight, { seg: 4 });
      b.sphere(0.05, hex, bx + Math.cos(a) * 0.12, by + 0.58 + r() * 0.12, bz + Math.sin(a) * 0.12, { seg: 6, rings: 4 });
    }
  }
}

/** A shopping trolley: wire basket, handle, chassis, four casters. Faces +z before ry. */
export function cart(b, x, z, ry) {
  b.push(x, 0, z, ry);
  b.box(0.52, 0.04, 0.78, C.steel, 0, 0.46, 0);
  for (const s of [-1, 1]) {
    b.box(0.02, 0.4, 0.78, C.steel, s * 0.26, 0.5, 0);
    for (let k = 0; k < 4; k++) b.box(0.015, 0.36, 0.012, C.steelDark, s * 0.265, 0.52, -0.3 + k * 0.2);
  }
  b.box(0.52, 0.4, 0.02, C.steel, 0, 0.5, 0.39);
  b.box(0.48, 0.35, 0.02, C.steel, 0, 0.52, -0.39);
  b.box(0.58, 0.05, 0.05, C.red, 0, 0.98, -0.46, { r: 0.02 });
  for (const s of [-1, 1]) b.rod([s * 0.26, 0.9, -0.39], [s * 0.27, 0.98, -0.46], 0.015, C.steel);
  for (const s of [-1, 1]) b.rod([s * 0.2, 0.12, 0.3], [s * 0.22, 0.46, 0.25], 0.018, C.steel);
  for (const s of [-1, 1]) b.rod([s * 0.2, 0.12, -0.3], [s * 0.24, 0.46, -0.35], 0.018, C.steel);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.06, 0.06, 0.05, C.ink, sx * 0.2, 0.06, sz * 0.3, { rz: Math.PI / 2, seg: 8 });
  b.pop();
}

export function basketStack(b, x, z) {
  for (let i = 0; i < 7; i++) {
    b.push(x, i * 0.07, z, 0.05 * (i % 2));
    b.box(0.5, 0.2, 0.34, C.red, 0, 0, 0, { r: 0.02 });
    b.box(0.46, 0.02, 0.3, C.redDark, 0, 0.19, 0);
    b.pop();
  }
  b.box(0.04, 0.4, 0.04, C.steelDark, x + 0.1, 0.69, z - 0.1);
}

/** Automatic sliding doors. The two middle panels slide open when someone is near (see update). */
function entrance(b, scene) {
  const x = -15.18;
  for (const z of [DOOR.z0 + 0.1, DOOR.z1 - 0.1]) b.box(0.3, 3.0, 0.2, C.steelDark, x, 0, z);
  b.box(0.36, 0.32, 4.0, C.steelDeep, x, 2.7, DOOR.z);
  b.box(0.1, 0.1, 0.4, C.neonGreen, x + 0.2, 2.75, DOOR.z, { bucket: 'emit', glow: 1.2 }); // door sensor
  // Fixed side panes.
  for (const z of [DOOR.z0 + 0.6, DOOR.z1 - 0.6]) b.box(0.05, 2.6, 0.8, C.glass, x, 0.05, z, { bucket: 'glass' });
  b.box(1.5, 0.015, 3.4, C.inkSoft, -14.1, 0.02, DOOR.z, { bucket: 'flat' }); // floor mat
  b.box(1.0, 0.016, 0.1, C.mintLight, -14.1, 0.02, DOOR.z - 1.2, { bucket: 'flat' });
  // The night outside the doors. The slab ends just past the wall, so through the doorway the camera
  // would see the white paper; this backdrop fills the opening with a dark street instead: night sky,
  // two distant warm street lights, and the pavement with its kerb line.
  {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 192;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 192);
    sky.addColorStop(0, '#0e1430'); sky.addColorStop(0.8, '#1c2550'); sky.addColorStop(1, '#232a52');
    g.fillStyle = sky; g.fillRect(0, 0, 256, 192);
    // Two buildings across the street, with a few lit windows.
    for (const [bx, bw, top] of [[14, 92, 34], [150, 80, 58]]) {
      g.fillStyle = '#141a2e'; g.fillRect(bx, top, bw, 160 - top);
      for (let wy = top + 10; wy < 146; wy += 16) {
        for (let wx = bx + 8; wx < bx + bw - 10; wx += 16) {
          const lit = Math.sin(wx * 12.9898 + wy * 78.233) * 43758.5453 % 1;
          if (Math.abs(lit) > 0.55) { g.fillStyle = '#ffcf6a'; g.fillRect(wx, wy, 7, 8); }
        }
      }
    }
    for (const [px, py, r] of [[112, 96, 30], [238, 104, 20]]) {
      const lamp = g.createRadialGradient(px, py, 0, px, py, r);
      lamp.addColorStop(0, 'rgba(255,190,110,0.85)'); lamp.addColorStop(0.25, 'rgba(255,170,90,0.35)'); lamp.addColorStop(1, 'rgba(255,160,80,0)');
      g.fillStyle = lamp; g.fillRect(px - r, py - r, r * 2, r * 2);
    }
    g.fillStyle = '#25232a'; g.fillRect(0, 160, 256, 32);   // pavement
    g.fillStyle = '#3a3640'; g.fillRect(0, 158, 256, 3);    // kerb line
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const night = new THREE.Mesh(new THREE.PlaneGeometry(DOOR.z1 - DOOR.z0, 3.0),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    night.rotation.y = Math.PI / 2;                          // faces into the store (+x)
    night.position.set(-15.55, 1.5, DOOR.z);
    scene.add(night);
  }
  // Sliding panels: their own meshes, so update() can move them.
  const panelGeo = new THREE.BoxGeometry(0.06, 2.6, 1.0);
  const frameGeo = new THREE.BoxGeometry(0.08, 2.64, 0.06);
  const panels = [-1, 1].map((s) => {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(panelGeo, MATS.glassSolo ?? (MATS.glassSolo = phong({ color: C.glass, shininess: 80, transparent: true, opacity: 0.35, depthWrite: false })));
    glass.position.y = 1.35;
    const edge = new THREE.Mesh(frameGeo, MATS.frameSolo ?? (MATS.frameSolo = lambert({ color: C.steelDeep })));
    edge.position.set(0, 1.35, -s * 0.5);
    g.add(glass, edge);
    g.position.set(x, 0, DOOR.z + s * 0.5);
    scene.add(g);
    return { group: g, side: s };
  });
  return panels;
}

/** The chaos manager's console: desk, two screens (one live), chair, the big red button. */
function managerConsole(b, scene, x, z) {
  b.push(x, 0, z, Math.PI);
  b.box(2.0, 0.06, 0.8, C.woodDark, 0, 0.74, 0);
  for (const sx of [-1, 1]) b.box(0.06, 0.74, 0.7, C.steelDeep, sx * 0.94, 0, 0);
  b.box(1.9, 0.5, 0.04, C.steelDeep, 0, 0.24, 0.36);
  for (const sx of [-0.45, 0.45]) {
    b.box(0.08, 0.28, 0.08, C.steelDeep, sx, 0.8, 0.18);
    b.box(0.82, 0.52, 0.05, C.inkSoft, sx, 1.05, 0.18, { r: 0.02 });
  }
  b.box(0.6, 0.03, 0.2, C.steelDark, 0, 0.8, -0.12);
  b.cyl(0.11, 0.13, 0.08, C.steelDeep, 0.72, 0.8, -0.15, { seg: 12 });
  b.sphere(0.09, C.neonRed, 0.72, 0.9, -0.15, { sy: 0.6, bucket: 'emit', glow: 1.3 });
  // Chair.
  b.cyl(0.04, 0.04, 0.45, C.steelDeep, 0, 0, -0.6, { seg: 6 });
  b.box(0.5, 0.08, 0.5, C.inkSoft, 0, 0.45, -0.6, { r: 0.03 });
  b.box(0.5, 0.55, 0.08, C.inkSoft, 0, 0.5, -0.86, { r: 0.03 });
  b.cyl(0.3, 0.3, 0.03, C.steelDeep, 0, 0.02, -0.6, { seg: 5 });
  // A potted plant beside the desk.
  b.cyl(0.18, 0.14, 0.4, C.cardDark, 1.35, 0, 0.1, { seg: 10 });
  for (let i = 0; i < 9; i++) b.sphere(0.16, i % 2 ? C.avocado : C.avocadoLight, 1.35 + Math.cos(i) * 0.12, 0.55 + (i % 3) * 0.16, 0.1 + Math.sin(i) * 0.12, { seg: 6, rings: 4 });
  b.pop();
  // Live screens: the left one shows whether the core runs with the GIL, the right one the order totals.
  const screens = [0.45, -0.45].map((sx) => {
    const d = liveDisplay(0.76, 0.46, {
      w: 256, h: 156, glow: 1.4,
      draw(ctx, w, h, v) {
        ctx.fillStyle = '#0d1a22'; ctx.fillRect(0, 0, w, h);
        ctx.font = `700 34px ${MONO}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        (v || []).forEach((line, i) => { ctx.fillStyle = line.c; ctx.fillText(line.t, 14, 12 + i * 46); });
      },
    });
    // The desk is rotated by PI, so the screens face -z in desk space = +z in the world... place in world.
    d.mesh.position.set(x - sx, 1.05, z - 0.21);
    d.mesh.rotation.y = 0;
    scene.add(d.mesh);
    return d;
  });
  return { screens };
}

/** The payment gate: an arch of light customers walk through. Its colour shows the payment state. */
function paymentGate(b, scene, spec) {
  const [gx, , gz] = spec.pos;
  const w = spec.size[0], h = spec.size[1];
  for (const s of [-1, 1]) {
    const px = gx + s * (w / 2 - 0.25);
    b.box(0.5, h, 0.7, C.cream, px, 0, gz, { r: 0.05 });
    b.box(0.56, 0.18, 0.76, C.steelDeep, px, 0, gz);
    b.box(0.08, h - 0.5, 0.72, C.mint, px - s * 0.25, 0.25, gz);
  }
  b.box(w + 0.2, 0.55, 0.8, C.cream, gx, h, gz, { r: 0.06 });
  b.box(w + 0.24, 0.08, 0.84, C.mint, gx, h, gz);
  // Card terminal on the approach side.
  b.cyl(0.06, 0.08, 1.05, C.steelDeep, gx - w / 2 + 0.75, 0, gz - 0.85, { seg: 8 });
  b.box(0.24, 0.34, 0.12, C.inkSoft, gx - w / 2 + 0.75, 1.05, gz - 0.85, { rx: -0.4, r: 0.02 });
  b.box(0.16, 0.12, 0.01, C.neonCyan, gx - w / 2 + 0.75, 1.22, gz - 0.79, { rx: -0.4, bucket: 'emit', glow: 1.2 });
  // Dynamic light parts: inner bands, the floor strip and two beacons on top.
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffb52e });
  const band = new THREE.Group();
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, h - 0.45, 0.4), lightMat);
    m.position.set(gx + s * (w / 2 - 0.5), 0.25 + (h - 0.45) / 2, gz);
    band.add(m);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w - 1.0, 0.06, 0.4), lightMat);
  lintel.position.set(gx, h - 0.03, gz);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(w - 1.0, 0.015, 0.5), lightMat);
  strip.position.set(gx, 0.025, gz);
  band.add(lintel, strip);
  const beacons = [-1, 1].map((s) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), lightMat);
    m.position.set(gx + s * 1.2, h + 0.55, gz);
    band.add(m);
    return m;
  });
  scene.add(band);
  const sign = signPlane(panelText('PAY HERE', { bg: '#1d2843', fg: '#ffe08a', size: 78 }), 2.4, 0.42, { lit: true, transparent: false });
  sign.position.set(gx, h + 0.27, gz + 0.41);
  scene.add(sign);
  // Its light on the floor and on the people under it: a state light in the pool shader (light.js).
  const light = { pos: [gx, h - 0.6, gz + 0.4], r: 4.5 };
  return { mat: lightMat, beacons, light };
}

/** After the gate: bagging shelf, a kiosk, a bench, a gumball machine and the exit stub doors. */
function plaza(b, r) {
  b.box(1.6, 0.85, 0.55, C.creamDark, 11.0, 0, 7.0);
  b.box(1.66, 0.05, 0.6, C.steel, 11.0, 0.85, 7.0);
  for (let i = 0; i < 3; i++) b.box(0.3, 0.32, 0.22, C.card, 10.5 + i * 0.45, 0.9, 7.0, { r: 0.01 });
  b.box(0.7, 1.6, 0.55, C.steelDeep, 11.25, 0, 9.4, { r: 0.04 });
  b.box(0.5, 0.35, 0.02, C.neonCyan, 11.25, 1.05, 9.67, { bucket: 'emit', glow: 0.9 });
  for (const x of [EXIT.x0 + 0.1, EXIT.x1 - 0.1]) b.box(0.2, 2.6, 0.3, C.steelDark, x, 0, 10.32);
  b.box(EXIT.x1 - EXIT.x0, 0.25, 0.3, C.steelDeep, EXIT.x, 2.6, 10.32);
  b.box(1.0, 0.18, 0.04, C.neonGreen, EXIT.x, 2.64, 10.15, { bucket: 'emit', glow: 1.4 });
  // Gumball machine and a bench by the window.
  b.cyl(0.08, 0.12, 0.8, C.red, 5.6, 0, 9.7, { seg: 8 });
  b.sphere(0.22, C.glass, 5.6, 1.0, 9.7, { bucket: 'glass' });
  for (let i = 0; i < 10; i++) b.sphere(0.04, pick(r, PACKS), 5.6 + (r() - 0.5) * 0.25, 0.9 + r() * 0.15, 9.7 + (r() - 0.5) * 0.25, { seg: 5, rings: 4 });
  b.box(1.6, 0.06, 0.4, C.wood, 3.6, 0.45, 9.8);
  for (const s of [-1, 1]) b.box(0.06, 0.45, 0.36, C.steelDeep, 3.6 + s * 0.7, 0, 9.8);
  // Wet-floor sign: a story prop.
  b.push(1.2, 0, 4.0, 0.6);
  b.box(0.3, 0.62, 0.02, C.yellow, 0, 0, 0.1, { rx: -0.22 });
  b.box(0.3, 0.62, 0.02, C.yellow, 0, 0, -0.1, { rx: 0.22 });
  b.box(0.14, 0.14, 0.005, C.ink, 0, 0.35, 0.18, { rx: -0.22 });
  b.pop();
}

/**
 * Promotions on the open front floor (x -9..4, z 4.6..9.6). Customers never walk here: their paths run
 * along the front lane (z ~2.7) and the gate queue, so these props fill the floor without blocking them.
 */
function promoFloor(b, r, scene) {
  // Fruit table with crates and a balloon bunch: the "fresh" promo.
  b.push(-6.6, 0, 6.4, 0.3);
  b.cyl(0.95, 0.95, 0.06, C.wood, 0, 0.72, 0, { seg: 20 });
  b.cyl(0.12, 0.2, 0.72, C.woodDark, 0, 0, 0, { seg: 10 });
  const fruit = [C.orange, C.red, C.lime, C.yellow];
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4, cx = Math.cos(a) * 0.48, cz = Math.sin(a) * 0.48;
    b.box(0.5, 0.22, 0.36, C.card, cx, 0.78, cz, { ry: a });
    for (let n = 0; n < 6; n++) b.sphere(0.075, fruit[k], cx + (n % 3 - 1) * 0.13, 1.04, cz + (Math.floor(n / 3) - 0.5) * 0.13, { seg: 7, rings: 5 });
  }
  b.box(0.36, 0.3, 0.3, C.card, 0, 0.78, 0);
  for (let n = 0; n < 4; n++) b.sphere(0.08, C.mango, (n % 2 - 0.5) * 0.15, 1.14, (Math.floor(n / 2) - 0.5) * 0.15, { seg: 7, rings: 5 });
  // Balloons on strings: a vertical accent in the open floor.
  const balloons = [C.neonPink, C.yellow, C.teal, C.red, C.mintLight];
  balloons.forEach((hex, k) => {
    const a = k * 1.3, bx = Math.cos(a) * 0.32, bz = Math.sin(a) * 0.32, by = 2.5 + (k % 3) * 0.22;
    b.rod([0, 1.1, 0], [bx, by - 0.24, bz], 0.008, C.ink);
    b.sphere(0.2, hex, bx, by, bz, { sy: 1.2, seg: 10, rings: 7, bucket: 'shiny' });
  });
  b.pop();
  const fresh = signPlane(panelText([{ text: 'FRESH', size: 70 }, { text: 'today', size: 44, color: '#1d2843' }], { w: 320, h: 160, bg: '#f5c93b', fg: '#16151a' }), 0.8, 0.4, { lit: true, transparent: false });
  fresh.position.set(-6.6, 1.55, 7.2); fresh.rotation.y = 0.3;
  b.rod([-6.6, 0.78, 7.12], [-6.6, 1.35, 7.12], 0.015, C.steelDeep);
  scene.add(fresh);

  // Shrink-wrapped pallet of bottled water.
  b.push(-3.0, 0, 8.6, -0.15);
  b.box(1.2, 0.14, 1.0, C.wood, 0, 0, 0);
  for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    b.box(0.28, 0.34, 0.3, row === 2 && (i + j) % 3 === 0 ? C.glassDeep : C.glass, -0.45 + i * 0.3, 0.15 + row * 0.35, -0.32 + j * 0.32, { bucket: 'shiny' });
  }
  for (let i = 0; i < 3; i++) b.box(1.22, 0.08, 1.02, C.blue, 0, 0.3 + i * 0.35, 0); // printed bands on the wrap
  b.pop();

  // Cardboard dump bin of snack bags.
  b.push(-0.6, 0, 6.1, 0.5);
  b.box(1.0, 0.75, 0.8, C.cardDark, 0, 0, 0);
  b.box(1.04, 0.12, 0.84, C.red, 0, 0.75, 0);
  const bags = [C.red, C.yellow, C.blue, C.orange, C.purple, C.green];
  for (let k = 0; k < 14; k++) b.box(0.22, 0.3, 0.07, bags[k % bags.length], -0.35 + (k % 5) * 0.18, 0.7 + r() * 0.12, -0.25 + Math.floor(k / 5) * 0.22, { rx: (r() - 0.5) * 0.8, rz: (r() - 0.5) * 0.8, r: 0.02 });
  b.pop();
  const deal = signPlane(panelText([{ text: '2 FOR 1', size: 80 }], { w: 320, h: 120, bg: '#e8473c', fg: '#ffffff' }), 0.9, 0.34, { lit: true, transparent: false });
  deal.position.set(-0.6 + 0.2, 1.25, 6.1 + 0.42); deal.rotation.y = 0.5;
  b.rod([-0.4, 0.85, 6.45], [-0.4, 1.1, 6.45], 0.015, C.steelDeep);
  scene.add(deal);

  // Stacked case pyramid with a price card.
  b.push(2.1, 0, 7.6, -0.4);
  for (let row = 0; row < 4; row++) {
    const n = 4 - row;
    for (let i = 0; i < n; i++) b.box(0.4, 0.3, 0.5, row % 2 ? C.choc : C.coffee, (i - (n - 1) / 2) * 0.42, row * 0.3, 0, { r: 0.015 });
  }
  b.box(0.36, 0.22, 0.02, C.cream, 0, 0.3, 0.26);
  b.pop();

  // Chalk A-frame by the entrance path.
  b.push(-9.4, 0, 5.0, 0.9);
  b.box(0.55, 0.85, 0.03, C.inkSoft, 0, 0, 0.12, { rx: -0.2 });
  b.box(0.55, 0.85, 0.03, C.inkSoft, 0, 0, -0.12, { rx: 0.2 });
  b.box(0.6, 0.05, 0.05, C.wood, 0, 0.86, 0);
  for (let k = 0; k < 3; k++) b.box(0.36 - k * 0.08, 0.025, 0.005, [C.cream, C.yellow, C.mintPale][k], 0, 0.6 - k * 0.12, 0.14, { rx: -0.2 });
  b.pop();

  // A floor scrubber parked in the corner, waiting for closing time.
  b.push(-12.8, 0, 9.6, -0.5);
  b.box(0.7, 0.5, 1.0, C.yellow, 0, 0.08, 0, { r: 0.08 });
  b.box(0.6, 0.06, 0.4, C.inkSoft, 0, 0.58, -0.2);
  b.rod([0, 0.55, 0.45], [0, 1.1, 0.62], 0.03, C.steelDeep);
  b.box(0.5, 0.05, 0.05, C.inkSoft, 0, 1.08, 0.62);
  for (const s of [-1, 1]) b.cyl(0.09, 0.09, 0.06, C.ink, s * 0.36, 0.09, 0.3, { rz: Math.PI / 2, seg: 10 });
  b.pop();
}

/** One packing bench. Returns the parts update() lights or fills when the bench is busy. */
function packBench(b, scene, r, spec) {
  const [x, , z] = spec.pos;
  const [w, h, d] = spec.size;
  // Long side along x. The packer stands on the -z side facing +z, so the hero camera (from +x +z)
  // sees their face over the table; the pegboard sits on the far -x end, where it hides nothing.
  b.push(x, 0, z);
  b.box(w + 0.1, 0.07, d, C.wood, 0, h - 0.07, 0, { r: 0.01 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.06, h - 0.07, 0.06, C.steelDark, sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05));
  b.box(w - 0.12, 0.04, d - 0.1, C.steel, 0, 0.22, 0);
  for (let k = 0; k < 5; k++) b.box(w * 0.6, 0.03, d - 0.3, k % 2 ? C.card : C.cardDark, -0.1 + (r() - 0.5) * 0.1, 0.26 + k * 0.03, 0);
  // Pegboard upstand with tools, on the far end.
  b.box(0.04, 0.95, d, C.creamDark, -w / 2 + 0.05, h, 0);
  const tools = [C.red, C.yellow, C.blue, C.steelDark, C.orange];
  for (let k = 0; k < 4; k++) b.box(0.05, 0.16 + r() * 0.12, 0.08, tools[k % tools.length], -w / 2 + 0.1, h + 0.45 + (k % 2) * 0.22, -d / 2 + 0.3 + k * 0.27, { r: 0.01 });
  b.box(0.05, 0.08, 0.5, C.neonGreen, -w / 2 + 0.1, h + 0.82, 0.0, { bucket: 'emit', glow: 0.5 }); // station number plate
  // Tape dispenser, scale, paper roll under the top.
  b.box(0.3, 0.1, 0.18, C.red, -0.55, h, 0.35, { r: 0.02 });
  b.cyl(0.07, 0.07, 0.06, C.card, -0.55, h + 0.17, 0.35, { rz: Math.PI / 2, seg: 10 });
  b.box(0.36, 0.06, 0.36, C.steel, 0.75, h, 0.25, { r: 0.01 });
  b.box(0.12, 0.08, 0.02, C.neonGreen, 0.75, h + 0.04, 0.44, { bucket: 'emit', glow: 1.0 });
  b.cyl(0.09, 0.09, w - 0.3, C.card, 0, 0.5, 0.32, { rz: Math.PI / 2, seg: 10 });
  // A rubber mat where the packer stands.
  b.box(1.4, 0.02, 0.7, C.inkSoft, -0.1, 0.0, -d / 2 - 0.45, { bucket: 'flat' });
  b.pop();
  // Busy: an open box on the bench. Its own mesh so update() can show it.
  const box = new THREE.Group();
  const card = lambert({ color: C.card });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.36, 0.45), card);
  body.position.y = 0.18;
  const flapGeo = new THREE.BoxGeometry(0.55, 0.02, 0.2);
  for (const s of [-1, 1]) {
    const flap = new THREE.Mesh(flapGeo, card);
    flap.position.set(0, 0.36, s * 0.3);
    flap.rotation.x = s * 0.5;
    box.add(flap);
  }
  box.add(body);
  for (const m of box.children) m.receiveShadow = true; // moving parts cast none: the shadow map is static
  box.position.set(x - 0.2, h, z + 0.15);
  box.visible = false;
  scene.add(box);
  return { box, pos: [x, z] };
}

/** The overhead gantry with the three semaphore sockets (one per packing station permit). */
function gantry(b, scene, benches) {
  // Round 3: the beam stands on the far (-x) side of the benches, on the bay's hazard line, so from the
  // hero and bay cameras it sits behind the packers instead of cutting across the front bench.
  const gx = 10.35, z0 = -7.6, z1 = 3.15, top = 3.25;
  for (const z of [z0, z1]) {
    b.box(0.22, top, 0.22, C.steelDeep, gx, 0, z);
    b.box(0.5, 0.06, 0.5, C.steelDark, gx, 0, z);
  }
  b.box(0.22, 0.2, z1 - z0 + 0.22, C.steelDeep, gx, top, (z0 + z1) / 2);
  for (let z = z0; z < z1; z += 0.6) b.box(0.24, 0.04, 0.04, C.hazard, gx, top + 0.08, z);
  const sockets = benches.map((bench) => {
    const [, , z] = bench.pos;
    const sx = 12.0;
    b.box(gx - sx, 0.1, 0.1, C.steelDeep, (gx + sx) / 2, top + 0.02, z);
    b.box(0.02, 0.32, 0.02, C.ink, sx, top - 0.3, z);
    b.cyl(0.18, 0.32, 0.22, C.steelDeep, sx, top - 0.52, z, { seg: 14 });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x2a3a30 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.045, 6, 18), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(sx, top - 0.54, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 6), ringMat);
    bulb.position.set(sx, top - 0.58, z);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb050, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    // A soft light shaft from the lamp down to the bench top (1.05 m), not into the floor.
    const coneH = top - 0.56 - 1.05;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.85, coneH, 16, 1, true), glowMat);
    cone.position.set(sx, top - 0.56 - coneH / 2, z);
    scene.add(ring, bulb, cone);
    const light = { pos: [sx, top - 1.2, z], r: 3.2 }; // a state light in the pool shader
    return { mat: ringMat, glowMat, light };
  });
  // The semaphore board on the front post: permits in use and the wait count.
  const board = liveDisplay(1.3, 0.62, {
    w: 256, h: 124, glow: 1.5,
    draw(ctx, w, h, v) {
      ctx.fillStyle = '#10161f'; ctx.fillRect(0, 0, w, h);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = `700 30px ${FONT}`; ctx.fillStyle = '#b4fbff';
      ctx.fillText('STATIONS', 14, 30);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i < v.busy ? '#46ff7a' : '#2b3a44';
        ctx.beginPath(); ctx.arc(176 + i * 30, 30, 11, 0, Math.PI * 2); ctx.fill();
      }
      ctx.font = `700 34px ${MONO}`; ctx.fillStyle = v.waiting ? '#ffb52e' : '#62c2ad';
      ctx.fillText(`WAIT ${v.waiting}`, 14, 88);
    },
  });
  board.mesh.position.set(gx, 2.35, z1 + 0.13);
  scene.add(board.mesh);
  return { sockets, board };
}

/** Roller table where paid baskets wait for a packer. Twelve basket slots, filled by update(). */
function stagingTable(b, scene) {
  const { x, z } = STAGING;
  b.box(2.3, 0.05, 1.3, C.steelDark, x, 0.75, z);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.06, 0.75, 0.06, C.steelDeep, x + sx * 1.08, 0, z + sz * 0.58);
  for (let i = 0; i < 10; i++) b.cyl(0.04, 0.04, 1.24, C.steel, x - 1.05 + i * 0.234, 0.8, z, { rx: Math.PI / 2, seg: 6 });
  const sign = signPlane(panelText('TO PACK', { bg: '#ff8a1e', fg: '#16151a', size: 70 }), 0.9, 0.24, { lit: true, transparent: false });
  sign.position.set(x, 0.55, z + 0.66);
  scene.add(sign);
  const slots = [];
  for (let k = 0; k < 12; k++) slots.push([x - 0.84 + (k % 4) * 0.56, z - 0.4 + Math.floor(k / 4) * 0.4]);
  return { slots };
}

/** Stanchions and a glowing rope on both sides of the packers' wait line. */
function waitLineRopes(b) {
  const zs = [-8.1, -6.1, -4.1, -2.1, -0.2];
  for (const x of [7.8, 9.2]) {
    for (const z of zs) {
      b.cyl(0.14, 0.16, 0.04, C.steelDark, x, 0, z, { seg: 10 });
      b.cyl(0.03, 0.03, 0.95, C.steel, x, 0.04, z, { seg: 6 });
      b.sphere(0.05, C.steel, x, 1.0, z, { seg: 6, rings: 4 });
    }
    for (let i = 0; i < zs.length - 1; i++) {
      const za = zs[i], zb = zs[i + 1], n = 6;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const sag = (t) => 0.92 - Math.sin(t * Math.PI) * 0.18;
        b.rod([x, sag(t0), za + (zb - za) * t0], [x, sag(t1), za + (zb - za) * t1], 0.028, C.neonCyan, { bucket: 'emit', glow: 1.25, seg: 5 });
      }
    }
  }
  b.box(1.5, 0.4, 0.05, C.wall, 8.5, 1.15, -8.35);
  for (const x of [7.8, 9.2]) b.box(0.05, 1.15, 0.05, C.steel, x, 0, -8.35);
}

function dock(b, r) {
  const x0 = 12.5, x1 = 15.1, z0 = 5.6, z1 = 8.4, h = 0.9;
  b.box(x1 - x0, h, z1 - z0, C.steel, (x0 + x1) / 2, 0, (z0 + z1) / 2);
  b.box(x1 - x0 + 0.02, 0.04, z1 - z0 + 0.02, C.creamDark, (x0 + x1) / 2, h, (z0 + z1) / 2);
  // Hazard stripes on the exposed edges.
  for (let z = z0; z < z1 - 0.1; z += 0.3) b.box(0.03, 0.14, 0.15, (Math.round((z - z0) / 0.3) % 2) ? C.ink : C.yellow, x0 - 0.01, h - 0.16, z + 0.1);
  for (let x = x0; x < x1 - 0.1; x += 0.3) b.box(0.15, 0.14, 0.03, (Math.round((x - x0) / 0.3) % 2) ? C.ink : C.yellow, x + 0.1, h - 0.16, z1 + 0.01);
  // Steps up from the floor.
  for (let s = 0; s < 3; s++) b.box(0.32, (s + 1) * 0.3, 0.9, C.steelDark, x0 - 0.16 - (2 - s) * 0.32, 0, z0 + 0.6);
  // Dock shelter: a dark rubber frame the van backs into.
  for (const z of [z0 + 0.05, z1 - 0.05]) b.box(0.3, 3.0, 0.22, C.inkSoft, x1 + 0.05, 0, z);
  b.box(0.3, 0.45, z1 - z0, C.inkSoft, x1 + 0.05, 2.75, (z0 + z1) / 2);
  b.box(0.06, 0.4, 2.4, C.yellow, x1 + 0.2, 2.78, (z0 + z1) / 2);
  for (const z of [z0 + 0.5, z1 - 0.5]) b.box(0.12, 0.3, 0.25, C.ink, x1 + 0.08, 0.45, z);
  b.box(0.5, 0.02, 2.0, C.steelDark, x1 - 0.2, h, (z0 + z1) / 2, { bucket: 'shiny' }); // leveller plate
  // Pallet jack and a roll cage on the dock.
  b.box(0.6, 0.08, 1.1, C.red, 13.2, h, 7.4);
  b.rod([13.2, h + 0.08, 6.85], [13.2, h + 1.05, 6.7], 0.025, C.steelDeep);
  b.box(0.32, 0.06, 0.06, C.ink, 13.2, h + 1.05, 6.7);
  b.box(0.8, 1.4, 0.7, C.steel, 14.4, h, 6.1);
  for (let k = 0; k < 4; k++) b.box(0.7, 0.24, 0.6, k % 2 ? C.card : C.cardDark, 14.4, h + 0.05 + k * 0.32, 6.1, { r: 0.01 });
  void r;
}

/** The delivery van in the yard, rear to the dock, side door open toward the camera. */
function van(b, scene) {
  const { x0, x1, z0, z1 } = VAN;
  const zc = (z0 + z1) / 2, w = z1 - z0;
  const bx1 = 18.5;
  // Chassis and wheels.
  b.box(x1 - x0 - 0.2, 0.25, w - 0.2, C.inkSoft, (x0 + x1) / 2, 0.38, zc);
  for (const wx of [16.35, 19.45]) {
    for (const s of [-1, 1]) {
      b.cyl(0.4, 0.4, 0.26, C.ink, wx, 0.4, zc + s * (w / 2 - 0.05), { rx: Math.PI / 2, seg: 14 });
      b.cyl(0.2, 0.2, 0.28, C.steel, wx, 0.4, zc + s * (w / 2 - 0.05), { rx: Math.PI / 2, seg: 10 });
      b.box(0.95, 0.12, 0.3, C.inkSoft, wx, 0.82, zc + s * (w / 2 - 0.05), { r: 0.04 });
    }
  }
  // Cargo box: walls built separately so the open side door shows the inside.
  const top = 2.75, floorY = 0.62;
  b.box(bx1 - x0, 0.08, w, C.steelDark, (x0 + bx1) / 2, floorY - 0.04, zc);                // floor
  b.box(bx1 - x0, top - floorY, 0.06, C.cream, (x0 + bx1) / 2, floorY, z0 + 0.03);          // far side
  b.box(bx1 - x0 + 0.04, 0.08, w + 0.04, C.cream, (x0 + bx1) / 2, top, zc, { r: 0.03 });   // roof
  b.box(0.06, top - floorY, w, C.cream, bx1, floorY, zc);                                   // bulkhead
  b.box(0.06, top - floorY, w, C.creamDark, x0 + 0.03, floorY, zc);                         // rear doors (shut, at the dock)
  // Near side wall with the sliding door opening from x 16.9 to 18.4 (just behind the cab).
  const nz = z1 - 0.03, o0 = 16.9, o1 = 18.4;
  b.box(o0 - x0, top - floorY, 0.06, C.cream, (x0 + o0) / 2, floorY, nz);
  b.box(bx1 - o1, top - floorY, 0.06, C.cream, (o1 + bx1) / 2, floorY, nz);
  b.box(o1 - o0, 0.3, 0.06, C.cream, (o0 + o1) / 2, top - 0.3, nz);
  b.box(1.5, top - floorY - 0.32, 0.05, C.creamDark, 16.25, floorY, nz + 0.07); // door, slid back along its rail
  b.box(1.6, 0.04, 0.04, C.steelDeep, 16.4, top - 0.34, nz + 0.07);
  // Livery: mint band (the label sits on the door).
  b.box(o0 - x0, 0.34, 0.01, C.mint, (x0 + o0) / 2, 1.0, nz + 0.1);
  // Cab.
  b.box(x1 - bx1, 1.0, w, C.cream, (bx1 + x1) / 2, 0.62, zc, { r: 0.08 });
  b.box(1.0, 0.75, w - 0.04, C.cream, bx1 + 0.5, 1.62, zc, { r: 0.08 });
  b.box(0.04, 0.6, w - 0.3, C.glassDeep, bx1 + 1.02, 1.68, zc, { rz: -0.35, bucket: 'shiny' });
  b.box(0.7, 0.5, 0.02, C.glassDeep, bx1 + 0.45, 1.7, z1 + 0.0, { bucket: 'shiny' });
  b.box(0.06, 0.18, w - 0.5, C.inkSoft, x1 - 0.02, 0.7, zc);
  for (const s of [-1, 1]) b.box(0.04, 0.12, 0.28, C.fridgeLight, x1 + 0.01, 0.95, zc + s * 0.7, { bucket: 'emit', glow: 1.3 });
  b.box(0.08, 0.14, 0.14, C.inkSoft, bx1 + 0.6, 1.6, z1 + 0.1);
  const label = signPlane(panelText([{ text: 'RUSH HOUR', size: 64 }, { text: 'DELIVERY', size: 44, color: '#ffffff' }], { w: 512, h: 150, bg: '#2b7d72', fg: '#ffe08a' }), 1.4, 0.42, { lit: true, transparent: false });
  label.position.set(16.25, 1.9, z1 + 0.075);
  scene.add(label);
  // Parcel slots inside the cargo box, filled by update() from the dispatched count (back to front).
  const slots = [];
  for (let col = 0; col < 5; col++) for (let row = 0; row < 4; row++) for (let deep = 0; deep < 3; deep++) {
    slots.push([x0 + 0.42 + col * 0.52, floorY + 0.21 + row * 0.44, z0 + 0.38 + deep * 0.6]);
  }
  slots.sort((a, b2) => (a[2] - b2[2]) || (a[1] - b2[1]) || (a[0] - b2[0]));
  return { slots };
}

/** Yard dressing: bay lines, bollards, a street lamp, bins, pallets, cones, a drain. */
function yard(b, r) {
  for (const z of [5.0, 9.0]) b.box(4.6, 0.01, 0.1, C.yellow, 17.6, 0.025, z, { bucket: 'flat' });
  for (let i = 0; i < 6; i++) b.box(1.3, 0.01, 0.12, C.yellow, 17.0, 0.025, -3.2 - i * 0.45, { bucket: 'flat', ry: 0.6 });
  for (let i = 0; i < 12; i++) b.box(0.5 + r() * 1.2, 0.006, 0.15 + r() * 0.3, C.asphaltDark, 16 + r() * 3.5, 0.026, -9 + r() * 18, { bucket: 'flat', ry: r() * 3 });
  b.box(0.8, 0.01, 0.5, C.steelDeep, 17.5, 0.026, 2.0, { bucket: 'flat' });
  for (let i = 0; i < 6; i++) b.box(0.04, 0.012, 0.44, C.inkSoft, 17.2 + i * 0.12, 0.03, 2.0, { bucket: 'flat' });
  for (const z of [5.1, 8.9]) {
    b.cyl(0.12, 0.12, 1.0, C.yellow, 15.6, 0, z, { seg: 10 });
    b.cyl(0.125, 0.125, 0.12, C.ink, 15.6, 0.62, z, { seg: 10 });
  }
  // Street lamp.
  b.cyl(0.1, 0.14, 4.6, C.steelDeep, 19.4, 0, -1.2, { seg: 8 });
  b.box(1.5, 0.08, 0.1, C.steelDeep, 18.7, 4.5, -1.2);
  b.box(0.6, 0.16, 0.3, C.steelDeep, 18.1, 4.4, -1.2, { r: 0.03 });
  b.box(0.5, 0.04, 0.24, C.neonAmber, 18.1, 4.38, -1.2, { bucket: 'emit', glow: 1.5 });
  // Wheelie bins, pallets, cones.
  for (const [i, hex] of [[0, C.green], [1, C.blue]]) {
    b.box(0.6, 1.0, 0.7, hex, 16.3 + i * 0.75, 0, -9.6, { r: 0.04 });
    b.box(0.64, 0.06, 0.76, hex, 16.3 + i * 0.75, 1.0, -9.62, { rx: -0.15 });
    b.cyl(0.08, 0.08, 0.06, C.ink, 16.3 + i * 0.75 - 0.2, 0.08, -9.95, { rz: Math.PI / 2 });
  }
  for (let k = 0; k < 5; k++) {
    b.push(18.6, k * 0.15, -9.3, (r() - 0.5) * 0.12);
    for (const s of [-1, 0, 1]) b.box(1.2, 0.05, 0.12, C.wood, 0, 0.1, s * 0.44);
    for (const s of [-1, 0, 1]) b.box(0.12, 0.1, 1.0, C.woodDark, s * 0.5, 0, 0);
    b.pop();
  }
  for (const [x, z] of [[17.4, 3.4], [18.2, 3.7]]) {
    b.cyl(0.02, 0.15, 0.5, C.hazard, x, 0.03, z, { seg: 8 });
    b.box(0.34, 0.03, 0.34, C.hazard, x, 0, z);
    b.cyl(0.06, 0.1, 0.08, '#f6f3ec', x, 0.25, z, { seg: 8 });
  }
  // A scooter parked by the wall: the courier's ride.
  b.push(16.4, 0, -5.6, 0.2);
  b.cyl(0.22, 0.22, 0.1, C.ink, 0, 0.22, 0.55, { rx: Math.PI / 2 });
  b.cyl(0.22, 0.22, 0.1, C.ink, 0, 0.22, -0.5, { rx: Math.PI / 2 });
  b.box(0.36, 0.3, 1.0, C.red, 0, 0.3, -0.05, { r: 0.08 });
  b.box(0.3, 0.12, 0.5, C.inkSoft, 0, 0.62, -0.2, { r: 0.04 });
  b.rod([0, 0.3, 0.55], [0, 1.05, 0.45], 0.03, C.steelDeep);
  b.box(0.6, 0.04, 0.05, C.inkSoft, 0, 1.05, 0.45);
  b.box(0.42, 0.42, 0.42, C.mint, 0, 0.74, -0.45, { r: 0.04 });
  b.pop();
}
