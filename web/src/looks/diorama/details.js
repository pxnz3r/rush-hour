// The dressing that makes the store read as a real, lived-in place: roof trusses with hanging lamps, posters,
// price boards, pipes and vents on the walls, a tiled floor with wear, mats and drains, a checkout lane, the
// street out front, a loading ramp, a light mast in the yard, and a few things that move on their own (TV
// slides, wall fan, flags, the dock beacon) so a quiet moment still looks alive.
// Display only (D003): nothing here reads or changes an outcome; update() uses only t.
// Cost: static parts merge into one mesh per material (Builder), all posters and boards share one canvas
// atlas (two draw calls), and the lamps light the floor through the pool map (light.js), not real lights.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Builder, rng } from './build.js';
import { C } from './palette.js';
import { lambert } from './light.js';
import { SLAB, DOOR, EXIT, cart, basketStack } from './store.js';
import { FONT } from './signs.js';

// Roof trusses run along x, from the left wall to columns standing on the cut right wall.
const TRUSS_Z = [-7.9, -3.5, 2.6, 8.7];
const TRUSS = { x0: -15.0, x1: 15.22, yb: 3.62, yt: 4.0, half: 0.15 };
// Pendant lamps hang over the aisles and the packing bay.
const LAMP_X = [-12.2, -6.75, -2.25, 2.25, 6.9, 12.0];
const SHADE_Y = 2.84; // bottom rim of each shade
const STREET = { z0: 10.45, curb: 12.35, road: 12.55 };
const WARM = '#ffb066';

// The pool map (light.js) paints one soft pool per entry onto every lit surface: warm under each lamp,
// coloured spill under the neon signs, amber under the street lamps.
export const LAMPS = [];
// Each pendant throws its own pool: radius and strength vary by a fixed hash (0.65-1.35 x), so the floor
// reads as lit by separate old lamps, not stamped with identical discs. Over the packing bay they are amber.
TRUSS_Z.forEach((z, j) => LAMP_X.forEach((x, i) => {
  const h = ((i * 7 + j * 13) % 11) / 10;
  const bay = x > 10.4 && z < 3.4;
  LAMPS.push({ x, z: z + 0.05, r: 2.6 * (0.65 + 0.7 * h), color: bay ? '#ffb050' : WARM, k: bay ? 0.55 : 0.42 + 0.3 * ((h * 3.7) % 1) });
}));
LAMPS.push(
  { x: 2.5, z: -9.0, r: 3.0, color: C.neonPink, k: 0.55, sx: 1.9, sz: 0.75 }, // RUSH HOUR
  { x: -9.0, z: -8.7, r: 2.6, color: C.neonCyan, k: 0.4, sx: 2.3, sz: 0.7 }, // DAIRY sign and fridge glow
  { x: 8.0, z: -9.3, r: 2.0, color: C.neonAmber, k: 0.45 }, // 24h market
  { x: -14.4, z: DOOR.z, r: 2.4, color: C.neonGreen, k: 0.45, sx: 0.6, sz: 1.5 }, // OPEN 24/7
  { x: EXIT.x, z: 9.8, r: 2.0, color: C.neonGreen, k: 0.35 }, // exit
  { x: 11.25, z: 9.95, r: 1.4, color: C.neonCyan, k: 0.3 }, // kiosk screen
  { x: -4.0, z: -9.3, r: 1.8, color: C.blue, k: 0.4 }, // wall TV
  { x: 5.1, z: 5.7, r: 1.5, color: C.neonAmber, k: 0.3 }, // checkout lane light
  { x: -13.2, z: 12.85, r: 3.6, color: C.neonAmber, k: 0.75 }, // street lamps
  { x: 12.6, z: 12.85, r: 3.6, color: C.neonAmber, k: 0.75 },
  { x: 18.1, z: -1.2, r: 3.8, color: C.neonAmber, k: 0.7 }, // yard lamp (store.js)
  { x: 18.4, z: -8.2, r: 4.2, color: '#fff1dc', k: 0.45, sx: 1.2 }, // light mast
);

// =========================================================================================
// Poster atlas: one 1024 x 1024 canvas, an 8 x 8 grid of 128 px cells. [col, row, cols, rows]
// =========================================================================================
const GRID = 8, CELL = 128;
const CELLS = {
  sale: [0, 0, 2, 3], fresh: [2, 0, 2, 3], priceA: [4, 0, 4, 2], priceB: [4, 2, 4, 2],
  exit: [0, 3, 2, 1], staff: [2, 3, 2, 1],
  nosmoke: [0, 4, 1, 1], park: [1, 4, 1, 1], cctv: [2, 4, 2, 1], hours: [4, 4, 2, 1], deal: [6, 4, 2, 1],
  aisle1: [0, 5, 4, 1], aisle2: [4, 5, 4, 1], aisle3: [0, 6, 4, 1], aisle4: [4, 6, 4, 1],
  thanks: [0, 7, 4, 1], loading: [4, 7, 4, 1],
};

/** Shrinks the font until the text fits maxW, then draws it centred at (x, y). */
function text(g, s, x, y, px, maxW, colour, { weight = 700, font = FONT, align = 'center' } = {}) {
  let size = px;
  do { g.font = `${weight} ${size}px ${font}`; size -= 2; } while (g.measureText(s).width > maxW && size > 8);
  g.fillStyle = colour; g.textAlign = align; g.textBaseline = 'middle';
  g.fillText(s, x, y);
}

function drawAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = GRID * CELL;
  const g = c.getContext('2d');
  const box = (name) => { const [cx, cy, cw, ch] = CELLS[name]; return { x: cx * CELL, y: cy * CELL, w: cw * CELL, h: ch * CELL }; };
  const panel = (name, bg, border) => {
    const b = box(name);
    g.fillStyle = border ?? bg; g.fillRect(b.x, b.y, b.w, b.h);
    if (border) { g.fillStyle = bg; g.fillRect(b.x + 10, b.y + 10, b.w - 20, b.h - 20); }
    return b;
  };
  // Posters.
  let b = panel('sale', C.red, C.paper);
  text(g, 'SALE', b.x + b.w / 2, b.y + 95, 96, b.w - 40, C.paper);
  text(g, '-30%', b.x + b.w / 2, b.y + 205, 92, b.w - 40, C.yellow);
  text(g, 'this week only', b.x + b.w / 2, b.y + 300, 30, b.w - 40, C.paper, { weight: 400 });
  b = panel('fresh', C.green, C.cream);
  [[C.orange, 70, 110], [C.red, 128, 92], [C.lime, 186, 110]].forEach(([col, x, y]) => {
    g.fillStyle = col; g.beginPath(); g.arc(b.x + x, b.y + y, 34, 0, Math.PI * 2); g.fill();
  });
  text(g, 'FRESH', b.x + b.w / 2, b.y + 215, 72, b.w - 40, C.paper);
  text(g, 'every morning', b.x + b.w / 2, b.y + 300, 30, b.w - 40, C.mintPale, { weight: 400 });
  // Chalk price boards.
  const board = (name, title, rows) => {
    const bb = panel(name, C.inkSoft, C.wood);
    text(g, title, bb.x + bb.w / 2, bb.y + 44, 40, bb.w - 60, C.neonAmber);
    rows.forEach(([item, price], i) => {
      const y = bb.y + 100 + i * 40;
      text(g, item, bb.x + 40, y, 32, 260, C.cream, { align: 'left', weight: 400 });
      text(g, price, bb.x + bb.w - 40, y, 32, 140, C.yellow, { align: 'right' });
    });
  };
  board('priceA', 'TODAY', [['MILK', '1.19'], ['EGGS x12', '2.40'], ['BREAD', '1.85'], ['RICE 1kg', '3.10']]);
  board('priceB', 'FRESH PRICES', [['AVOCADO', '0.89'], ['GOLDEN MANGO', '4.99'], ['COFFEE', '5.20'], ['CHOCOLATE', '1.50']]);
  // Exit sign: running figure and arrow.
  b = panel('exit', C.green);
  g.strokeStyle = C.paper; g.lineWidth = 9; g.lineCap = 'round';
  g.beginPath(); g.arc(b.x + 52, b.y + 30, 11, 0, Math.PI * 2); g.fillStyle = C.paper; g.fill();
  g.beginPath(); g.moveTo(b.x + 48, b.y + 46); g.lineTo(b.x + 40, b.y + 78); g.lineTo(b.x + 22, b.y + 104);
  g.moveTo(b.x + 40, b.y + 78); g.lineTo(b.x + 64, b.y + 92); g.lineTo(b.x + 60, b.y + 112);
  g.moveTo(b.x + 26, b.y + 58); g.lineTo(b.x + 48, b.y + 50); g.lineTo(b.x + 70, b.y + 64); g.stroke();
  text(g, 'EXIT', b.x + 160, b.y + 64, 64, 130, C.paper);
  b = panel('staff', C.wall, C.wallCap);
  text(g, 'STAFF ONLY', b.x + b.w / 2, b.y + b.h / 2, 46, b.w - 40, C.cream);
  b = panel('nosmoke', C.paper);
  g.fillStyle = C.ink; g.fillRect(b.x + 30, b.y + 58, 64, 14);
  g.strokeStyle = C.red; g.lineWidth = 12;
  g.beginPath(); g.arc(b.x + 64, b.y + 64, 48, 0, Math.PI * 2); g.moveTo(b.x + 30, b.y + 30); g.lineTo(b.x + 98, b.y + 98); g.stroke();
  b = panel('park', C.blue, C.paper);
  text(g, 'P', b.x + 64, b.y + 68, 100, 100, C.paper);
  b = panel('cctv', C.yellow, C.ink);
  g.fillStyle = C.ink; g.fillRect(b.x + 26, b.y + 46, 46, 30); g.fillRect(b.x + 70, b.y + 54, 14, 14);
  text(g, 'CCTV IN USE', b.x + 160, b.y + 64, 40, 150, C.ink);
  b = panel('hours', C.wall, C.mint);
  text(g, 'OPEN', b.x + b.w / 2, b.y + 42, 40, b.w - 40, C.mintPale);
  text(g, '00:00 - 24:00', b.x + b.w / 2, b.y + 88, 34, b.w - 40, C.cream);
  b = panel('deal', C.pink, C.paper);
  text(g, '2 FOR 1', b.x + b.w / 2, b.y + b.h / 2, 70, b.w - 40, C.paper);
  // Aisle boards: a number disc and the aisle's name.
  [['aisle1', '1', 'FRESH'], ['aisle2', '2', 'BAKERY'], ['aisle3', '3', 'SWEETS'], ['aisle4', '4', 'PANTRY']].forEach(([name, n, label]) => {
    const bb = panel(name, C.mintDeep, C.mintPale);
    g.fillStyle = C.yellow; g.beginPath(); g.arc(bb.x + 70, bb.y + 64, 44, 0, Math.PI * 2); g.fill();
    text(g, n, bb.x + 70, bb.y + 68, 64, 70, C.ink);
    text(g, label, bb.x + 300, bb.y + 66, 72, 320, C.cream);
  });
  b = panel('thanks', C.wall, C.wallCap);
  text(g, 'THANK YOU  -  COME AGAIN', b.x + b.w / 2, b.y + b.h / 2, 56, b.w - 50, C.cream);
  b = panel('loading', C.yellow);
  g.fillStyle = C.ink;
  for (let i = -1; i < 4; i++) {
    for (const x0 of [b.x, b.x + b.w - 70]) {
      g.beginPath(); g.moveTo(x0 + i * 30, b.y + b.h); g.lineTo(x0 + i * 30 + 15, b.y + b.h); g.lineTo(x0 + i * 30 + 45, b.y); g.lineTo(x0 + i * 30 + 30, b.y); g.fill();
    }
  }
  g.clearRect(b.x - 40, b.y, 40, b.h); g.clearRect(b.x + b.w, b.y, 40, b.h);
  text(g, 'LOADING ZONE', b.x + b.w / 2, b.y + b.h / 2, 60, b.w - 170, C.ink);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Flat posters cut from the atlas, merged into one lit mesh and one glowing mesh. */
class Decals {
  constructor() { this.lit = []; this.glow = []; }
  /** A w x h poster facing +z after rotation ry (and tilt rx), centred at (x, y, z). */
  add(name, w, h, x, y, z, ry = 0, { glow = false, rx = 0 } = {}) {
    const [cx, cy, cw, ch] = CELLS[name];
    const geo = new THREE.PlaneGeometry(w, h);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (cx + uv.getX(i) * cw) / GRID, 1 - (cy + (1 - uv.getY(i)) * ch) / GRID);
    }
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(m);
    (glow ? this.glow : this.lit).push(geo);
  }
  build(parent, tex) {
    if (this.lit.length) {
      const lit = new THREE.Mesh(mergeGeometries(this.lit), lambert({ map: tex }));
      lit.receiveShadow = true;
      lit.name = 'details:posters';
      parent.add(lit);
    }
    if (this.glow.length) {
      const glow = new THREE.Mesh(mergeGeometries(this.glow), new THREE.MeshBasicMaterial({ map: tex }));
      glow.name = 'details:signs';
      parent.add(glow);
    }
  }
}

// =========================================================================================
// The pieces. Each takes the builder (and the decal list) and draws one area; sizes are metres.
// =========================================================================================

/** Tiled store floor: grout base, tiles with tone variation, a worn path, concrete in the packing bay. */
function floor(b, r) {
  const plane = (w, d, hex, x, y, z, ry = 0) => b.add(new THREE.PlaneGeometry(w, d), hex, x, y, z, { rx: -Math.PI / 2, ry, bucket: 'flat' });
  for (let i = 0; i < 30; i++) {
    for (let j = 0; j < 20; j++) {
      const x = -14.5 + i, z = -9.5 + j;
      const bay = x > 10.4 && z < 3.4; // back of house: big grey concrete slabs instead of tiles
      if (bay) { plane(0.985, 0.985, (i + j) % 3 ? '#4a4238' : '#433b32', x, 0.014, z); continue; }
      // Wear: tiles on the busy front lane and at the doors are darker more often.
      const wear = Math.exp(-((z - 2.7) ** 2) / 1.6) * 0.25 + (x < -12 && z > 4 ? 0.2 : 0) + (Math.abs(x - EXIT.x) < 2 && z > 6 ? 0.18 : 0);
      const roll = r();
      // Dark warm tiles (R01's ground is a dark brown): a low-contrast two-tone checker plus worn tiles.
      const hex = roll < 0.05 + wear ? C.floorB : (i + j) % 2 ? C.floorA : '#433a30';
      plane(0.955, 0.955, hex, x, 0.014, z);
      if (roll > 0.985) plane(0.6, 0.02, C.floorGrout, x, 0.016, z, r() * 3); // a hairline crack
    }
  }
  // The grout base goes in AFTER the tiles: the merged mesh draws in this order, so the GPU's depth test
  // throws away the grout hidden under tiles instead of shading the whole floor twice (fill rate at 1080p).
  b.box(30.1, 0.012, 20.2, C.floorGrout, 0.05, 0, 0.1, { bucket: 'flat' });
  // Hazard tape around the packing bay.
  for (let z = -9.4; z < 3.3; z += 0.5) b.box(0.08, 0.008, 0.25, Math.round(z * 2) % 2 ? C.yellow : C.ink, 10.45, 0.016, z, { bucket: 'flat' });
  for (let x = 10.6; x < 15; x += 0.5) b.box(0.25, 0.008, 0.08, Math.round(x * 2) % 2 ? C.yellow : C.ink, x, 0.016, 3.4, { bucket: 'flat' });
  // Entrance and exit mats.
  b.box(1.2, 0.02, 3.6, C.mint, -14.3, 0.014, DOOR.z, { bucket: 'flat' });
  b.box(1.05, 0.022, 3.45, C.inkSoft, -14.3, 0.014, DOOR.z, { bucket: 'flat' });
  for (let k = 0; k < 9; k++) b.box(0.9, 0.024, 0.06, C.wallSection, -14.3, 0.014, DOOR.z0 + 0.35 + k * 0.4, { bucket: 'flat' });
  b.box(2.6, 0.02, 0.9, C.mint, EXIT.x, 0.014, 9.55, { bucket: 'flat' });
  b.box(2.45, 0.022, 0.78, C.inkSoft, EXIT.x, 0.014, 9.55, { bucket: 'flat' });
  // Floor drains: steel grates with slots.
  for (const [x, z] of [[0.55, 3.55], [-13.6, -7.6], [12.0, -8.4], [11.8, 0.0]]) {
    b.box(0.46, 0.01, 0.46, C.steelDark, x, 0.014, z, { bucket: 'flat' });
    for (let k = 0; k < 5; k++) b.box(0.36, 0.012, 0.035, C.ink, x, 0.016, z - 0.16 + k * 0.08, { bucket: 'flat' });
  }
}

/** The street in front: paved sidewalk, kerb, a strip of road with a crossing, and street furniture. */
function street(b, r, decals) {
  const { z0, curb, road } = STREET;
  const x0 = SLAB.x0, x1 = SLAB.x1, sw = curb - z0;
  b.box(15.1 - x0, 0.1, sw, C.kerb, (x0 + 15.1) / 2, 0, (z0 + curb) / 2, { bucket: 'flat' });
  // Paving slabs, two tones.
  for (let x = x0 + 0.45; x < 15.0; x += 0.9) {
    for (let z = z0 + 0.48; z < curb - 0.1; z += 0.95) {
      const hex = r() < 0.12 ? '#54473a' : (Math.round(x / 0.9) + Math.round(z)) % 2 ? '#665443' : '#5c4d3d';
      b.add(new THREE.PlaneGeometry(0.86, 0.9), hex, x, 0.102, z, { rx: -Math.PI / 2, bucket: 'flat' });
    }
  }
  // Driveway into the yard: dropped kerb, asphalt.
  b.box(x1 - 15.1, 0.04, sw, C.asphaltLight, (15.1 + x1) / 2, 0, (z0 + curb) / 2, { bucket: 'flat' });
  b.box(15.1 - x0, 0.13, road - curb, C.wallCap, (x0 + 15.1) / 2, 0, (curb + road) / 2);
  b.box(x1 - 15.1, 0.05, road - curb, C.wallCap, (15.1 + x1) / 2, 0, (curb + road) / 2, { bucket: 'flat' });
  // Road with a dashed centre line, a crossing in front of the exit, and a manhole.
  b.box(x1 - x0, 0.02, SLAB.z1 - road, C.asphalt, (x0 + x1) / 2, 0, (road + SLAB.z1) / 2, { bucket: 'flat' });
  const zc = (road + SLAB.z1) / 2;
  for (let x = x0 + 0.6; x < x1 - 0.5; x += 2.4) if (Math.abs(x - EXIT.x) > 2.2) b.box(1.2, 0.006, 0.1, C.cream, x + 0.6, 0.02, zc + 0.35, { bucket: 'flat' });
  for (let k = 0; k < 6; k++) b.box(0.42, 0.006, SLAB.z1 - road - 0.2, C.cream, EXIT.x - 2.0 + k * 0.8, 0.02, zc, { bucket: 'flat' });
  b.cyl(0.32, 0.32, 0.01, C.steelDeep, -1.5, 0.02, zc - 0.2, { seg: 14 });
  for (let i = 0; i < 14; i++) b.box(0.4 + r() * 1.4, 0.004, 0.08 + r() * 0.2, C.asphaltDark, x0 + 1 + r() * 33, 0.022, road + 0.2 + r() * 1.4, { bucket: 'flat', ry: r() * 0.5 - 0.25 });

  // Street lamps on the kerb side of the sidewalk, arm over the road.
  for (const x of [-13.2, 12.6]) {
    b.box(0.32, 0.12, 0.32, C.steelDeep, x, 0.1, 11.95);
    b.cyl(0.07, 0.1, 4.35, C.steelDeep, x, 0.1, 11.95, { seg: 8 });
    b.box(0.08, 0.08, 1.05, C.steelDeep, x, 4.38, 12.42);
    b.box(0.3, 0.14, 0.56, C.steelDeep, x, 4.26, 12.9, { r: 0.03 });
    b.box(0.24, 0.03, 0.46, C.neonAmber, x, 4.24, 12.9, { bucket: 'emit', glow: 1.6 });
    b.box(0.2, 0.32, 0.03, C.blue, x, 2.5, 12.04); // a small street sign
  }
  // Parked car on the road.
  car(b, -5.4, 13.45, C.teal);
  // Bike rack with two bikes.
  for (let k = 0; k < 4; k++) {
    const x = 0.2 + k * 0.7;
    b.rod([x, 0.1, 11.05], [x, 0.8, 11.05], 0.025, C.steel);
    b.rod([x, 0.1, 11.65], [x, 0.8, 11.65], 0.025, C.steel);
    b.rod([x, 0.8, 11.05], [x, 0.8, 11.65], 0.025, C.steel);
  }
  bike(b, 0.55, 11.35, Math.PI / 2, C.red);
  bike(b, 1.95, 11.35, -Math.PI / 2, C.blue);
  // Bench, bins, a planter, a hydrant, a newspaper box, bollards at the exit, a sandwich board.
  b.box(1.5, 0.05, 0.42, C.wood, -10.4, 0.55, 11.7);
  b.box(1.5, 0.32, 0.05, C.wood, -10.4, 0.68, 11.93, { rx: -0.15 });
  for (const s of [-1, 1]) b.box(0.06, 0.45, 0.42, C.steelDeep, -10.4 + s * 0.66, 0.1, 11.7);
  for (const [x, hex] of [[-8.6, C.green], [-2.7, C.blue]]) {
    b.cyl(0.24, 0.21, 0.82, hex, x, 0.1, 11.0, { seg: 10 });
    b.cyl(0.26, 0.26, 0.06, C.steelDeep, x, 0.92, 11.0, { seg: 10 });
  }
  b.box(1.4, 0.45, 0.55, C.steel, -6.0, 0.1, 10.85);
  for (let k = 0; k < 5; k++) b.sphere(0.24 + r() * 0.08, k % 2 ? C.avocadoLight : C.green, -6.55 + k * 0.28, 0.72, 10.85 + (r() - 0.5) * 0.15, { seg: 7, rings: 5 });
  b.cyl(0.09, 0.12, 0.5, C.red, 4.4, 0.1, 12.0, { seg: 8 });
  b.sphere(0.1, C.red, 4.4, 0.62, 12.0, { seg: 8, rings: 5 });
  b.cyl(0.04, 0.04, 0.26, C.redDark, 4.4, 0.42, 12.0, { rz: Math.PI / 2, seg: 6 });
  b.box(0.45, 0.95, 0.4, C.blue, -1.3, 0.1, 10.85, { r: 0.03 });
  b.box(0.36, 0.25, 0.02, C.glassDeep, -1.3, 0.6, 11.06, { bucket: 'shiny' });
  for (const x of [EXIT.x0 - 0.4, EXIT.x1 + 0.4]) {
    b.cyl(0.09, 0.09, 0.8, C.ink, x, 0.1, 10.9, { seg: 8 });
    b.cyl(0.095, 0.095, 0.08, C.reflect, x, 0.66, 10.9, { seg: 8 });
  }
  b.push(5.3, 0.1, 11.0, 0.3);
  b.box(0.55, 0.85, 0.03, C.inkSoft, 0, 0, 0.12, { rx: -0.22 });
  b.box(0.55, 0.85, 0.03, C.inkSoft, 0, 0, -0.12, { rx: 0.22 });
  b.pop();
  decals.add('deal', 0.46, 0.23, 5.3 + Math.sin(0.3) * 0.112, 0.65, 11.0 + Math.cos(0.3) * 0.112, 0.3, { rx: -0.22 });
  // Cart corral: a rail pen with nested trolleys, by the exit.
  const cx0 = 10.9, cx1 = 14.4;
  for (const z of [10.75, 11.65]) {
    for (const y of [0.55, 0.95]) b.rod([cx0, 0.1 + y, z], [cx1, 0.1 + y, z], 0.025, C.steel);
    for (let x = cx0; x <= cx1 + 0.01; x += 0.875) b.rod([x, 0.1, z], [x, 1.08, z], 0.03, C.steelDark);
  }
  b.rod([cx1, 1.05, 10.75], [cx1, 1.05, 11.65], 0.03, C.steelDark);
  b.box(0.7, 0.35, 0.03, C.blue, cx1 - 0.4, 1.12, 11.67);
  b.push(0, 0.1, 0);
  for (let k = 0; k < 6; k++) cart(b, cx0 + 0.6 + k * 0.38, 11.2, -Math.PI / 2);
  b.pop();
  decals.add('park', 0.3, 0.3, 12.6, 2.66, 12.06, 0);
}

function car(b, x, z, hex) {
  b.push(x, 0.02, z);
  b.box(4.3, 0.5, 1.72, hex, 0, 0.26, 0, { r: 0.14 });
  b.box(2.3, 0.5, 1.56, hex, -0.25, 0.72, 0, { r: 0.12 });
  b.box(2.36, 0.34, 1.6, C.glassDeep, -0.25, 0.8, 0, { bucket: 'shiny' });
  for (const px of [-1.36, -0.25, 0.86]) b.box(0.09, 0.36, 1.62, hex, px, 0.79, 0);
  b.box(4.32, 0.05, 1.74, C.wallSection, 0, 0.5, 0); // trim line
  for (const s of [-1, 1]) {
    b.box(0.12, 0.17, 1.7, C.steelDeep, s * 2.15, 0.28, 0);
    b.box(0.02, 0.1, 0.34, C.cream, s * 2.22, 0.34, 0);
    for (const t of [-1, 1]) {
      b.box(0.04, 0.1, 0.3, s > 0 ? C.cream : C.red, s * 2.16, 0.56, t * 0.6, { bucket: 'emit', glow: 1.2 });
      b.cyl(0.33, 0.33, 0.22, C.ink, s * 1.38, 0.33, t * 0.78, { rx: Math.PI / 2, seg: 12 });
      b.cyl(0.17, 0.17, 0.23, C.steel, s * 1.38, 0.33, t * 0.78, { rx: Math.PI / 2, seg: 8 });
    }
    b.box(0.14, 0.08, 0.12, hex, 0.9, 0.86, s * 0.86); // mirrors
  }
  b.pop();
}

function bike(b, x, z, ry, hex) {
  b.push(x, 0.1, z, ry);
  for (const s of [-0.48, 0.48]) b.add(new THREE.TorusGeometry(0.3, 0.025, 4, 14), C.ink, s, 0.32, 0);
  const rod = (p, q) => b.rod(p, q, 0.02, hex, { seg: 4 });
  rod([-0.48, 0.32, 0], [0, 0.32, 0]); rod([0, 0.32, 0], [-0.12, 0.7, 0]); rod([-0.12, 0.66, 0], [0.38, 0.68, 0]);
  rod([0.38, 0.68, 0], [0.48, 0.32, 0]); rod([0, 0.32, 0], [0.38, 0.68, 0]); rod([-0.48, 0.32, 0], [-0.12, 0.66, 0]);
  b.box(0.2, 0.05, 0.1, C.ink, -0.14, 0.72, 0);
  b.rod([0.4, 0.68, 0], [0.4, 0.86, 0], 0.02, C.steelDeep, { seg: 4 });
  b.rod([0.4, 0.86, -0.24], [0.4, 0.86, 0.24], 0.018, C.steelDeep, { seg: 4 });
  b.pop();
}

/** Roof trusses, their columns on the cut wall, hanging lamps with cables, aisle boards and bunting. */
function roof(b, r, decals) {
  const { x0, x1, yb, yt, half } = TRUSS;
  const steel = C.steelDeep; // dark, so the trusses frame the room without striping it
  for (const z of TRUSS_Z) {
    // Four chords and a zigzag web on both faces, ties across the top.
    for (const y of [yb, yt]) for (const s of [-1, 1]) b.box(x1 - x0, 0.06, 0.06, steel, (x0 + x1) / 2, y - 0.03, z + s * half);
    for (let x = x0; x < x1 - 0.3; x += 0.6) {
      for (const s of [-1, 1]) {
        b.rod([x, yb, z + s * half], [x + 0.3, yt, z + s * half], 0.016, steel, { seg: 4 });
        b.rod([x + 0.3, yt, z + s * half], [x + 0.6, yb, z + s * half], 0.016, steel, { seg: 4 });
      }
      b.box(0.04, 0.04, half * 2, steel, x + 0.3, yt - 0.04, z);
    }
    // Wall plate on the left wall and a lattice column standing on the cut right wall.
    b.box(0.06, 0.7, 0.5, C.steelDeep, -14.97, yb - 0.15, z);
    const cx = 15.22, cyb = 0.59;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.05, yt - cyb, 0.05, steel, cx + sx * 0.1, cyb, z + sz * half);
    for (let y = cyb; y < yt - 0.3; y += 0.45) {
      for (const sz of [-1, 1]) b.rod([cx - 0.1, y, z + sz * half], [cx + 0.1, y + 0.45, z + sz * half], 0.014, steel, { seg: 4 });
      b.rod([cx + 0.1, y, z - half], [cx + 0.1, y + 0.45, z + half], 0.014, steel, { seg: 4 });
    }
    b.box(0.34, 0.06, 0.4, C.steelDeep, cx, cyb, z);
    // Lamps.
    for (const x of LAMP_X) {
      b.rod([x, yb, z], [x, SHADE_Y + 0.28, z], 0.008, C.ink, { seg: 3 });
      b.cyl(0.05, 0.05, 0.06, C.ink, x, SHADE_Y + 0.26, z, { seg: 8 });
      b.cyl(0.07, 0.3, 0.27, C.mintDeep, x, SHADE_Y, z, { seg: 12 });
      b.cyl(0.27, 0.27, 0.012, C.cream, x, SHADE_Y - 0.008, z, { seg: 12, bucket: 'emit', glow: 1.35 });
      b.sphere(0.07, C.cream, x, SHADE_Y - 0.02, z, { seg: 8, rings: 4, bucket: 'emit', glow: 1.5 });
      // A loose power cable drooping along the truss to the next lamp.
      b.rod([x, yb - 0.02, z + half], [x + 1.0, yb - 0.18, z + half], 0.01, C.ink, { seg: 3 });
      b.rod([x + 1.0, yb - 0.18, z + half], [x + 2.0, yb - 0.02, z + half], 0.01, C.ink, { seg: 3 });
    }
  }
  // Aisle boards hanging over the aisle between the two shelf rows.
  [[-9.0, 'aisle1'], [-4.5, 'aisle2'], [0, 'aisle3'], [4.5, 'aisle4']].forEach(([x, name]) => {
    const z = TRUSS_Z[1], y = 3.12;
    b.box(1.5, 0.4, 0.04, C.mintDeep, x, y - 0.2, z);
    for (const s of [-1, 1]) b.rod([x + s * 0.6, y + 0.2, z], [x + s * 0.6, yb, z], 0.008, C.ink, { seg: 3 });
    decals.add(name, 1.46, 0.36, x, y, z + 0.023, 0);
    decals.add(name, 1.46, 0.36, x, y, z - 0.023, Math.PI);
  });
  // Promo bunting under the front truss: pennants on a sagging string.
  const cols = [C.red, C.yellow, C.teal, C.pink, C.lime, C.orange];
  const z = TRUSS_Z[3];
  let n = 0;
  for (let s0 = -14.6; s0 < 10.0; s0 += 3.0) {
    let prev = null;
    for (let f = 0; f <= 1.0001; f += 1 / 7) {
      const px = s0 + f * 3.0, py = yb - 0.06 - 0.32 * Math.sin(Math.PI * f);
      if (prev) b.rod(prev, [px, py, z], 0.006, C.ink, { seg: 3 });
      prev = [px, py, z];
      if (f > 0.01 && f < 0.99) b.cyl(0.1, 0.0, 0.22, cols[n++ % cols.length], px, py - 0.22, z, { seg: 3, sz: 0.18, bucket: 'shiny' });
    }
  }
  void r;
}

/** Walls: pipes, vents, boards, posters, cameras, extinguishers, the TV frame, the wall fan housing. */
function walls(b, r, decals) {
  const zb = -10.0, xl = -15.0;
  // Conduits along the top of the back and left walls, clipped to the pilasters.
  b.cyl(0.035, 0.035, 30.0, C.steel, 0.0, 3.86, -9.76, { rz: Math.PI / 2, seg: 6 });
  b.cyl(0.05, 0.05, 30.0, C.red, 0.0, 3.72, -9.76, { rz: Math.PI / 2, seg: 6 });
  b.cyl(0.035, 0.035, 20.4, C.steel, -14.78, 3.86, 0.2, { rx: Math.PI / 2, seg: 6 });
  for (let x = -13.45; x < 15; x += 3.8) b.box(0.06, 0.24, 0.1, C.steelDeep, x, 3.66, -9.79);
  for (let z = -8.1; z < 10; z += 3.8) b.box(0.1, 0.18, 0.06, C.steelDeep, -14.8, 3.78, z);
  // A drop from the conduit to a switch box by the staff door, and one to the fridges.
  b.cyl(0.02, 0.02, 2.2, C.steel, 7.3, 1.5, -9.78, { seg: 5 });
  b.box(0.16, 0.22, 0.06, C.steelDeep, 7.3, 1.3, -9.8);
  b.cyl(0.02, 0.02, 0.86, C.steel, -3.4, 2.86, -9.78, { seg: 5 });
  // Vents.
  for (const [x, y] of [[6.2, 3.45], [13.9, 3.45], [-0.9, 3.98 - 0.4]]) {
    b.box(0.6, 0.34, 0.05, C.steel, x, y, zb + 0.03);
    for (let k = 0; k < 5; k++) b.box(0.52, 0.025, 0.03, C.steelDeep, x, y + 0.05 + k * 0.06, zb + 0.07);
  }
  b.box(0.05, 0.34, 0.6, C.steel, xl + 0.03, 3.4, 9.75);
  // Air-conditioning unit over the coffee counter.
  b.box(1.0, 0.32, 0.26, C.cream, 11.9, 3.15, zb + 0.13, { r: 0.03 });
  b.box(0.9, 0.04, 0.02, C.steelDark, 11.9, 3.2, zb + 0.265);
  b.box(0.03, 0.03, 0.01, C.neonGreen, 12.3, 3.38, zb + 0.265, { bucket: 'emit', glow: 1.5 });
  // Wall fan housing (the rotor moves; see createMotion).
  b.cyl(0.33, 0.33, 0.08, C.steelDeep, 13.9, 2.78, zb + 0.06, { rx: Math.PI / 2, seg: 16 });
  b.cyl(0.29, 0.29, 0.09, C.ink, 13.9, 2.78, zb + 0.07, { rx: Math.PI / 2, seg: 16 });
  // Wall TV bezel and bracket (the screen moves).
  b.box(1.4, 0.8, 0.07, C.ink, -4.0, 2.84, zb + 0.06, { r: 0.02 });
  b.box(0.3, 0.2, 0.05, C.steelDeep, -4.0, 3.2, zb + 0.02);
  // Price boards on stand-offs, clear of the pilasters.
  b.box(1.5, 0.76, 0.05, C.woodDark, -12.9, 2.86, -9.82);
  decals.add('priceA', 1.44, 0.72, -12.9, 3.24, -9.792);
  b.box(0.05, 0.76, 1.5, C.woodDark, -14.83, 2.66, 1.6);
  decals.add('priceB', 1.44, 0.72, -14.803, 3.04, 1.6, Math.PI / 2);
  // Posters on the left wall and the back wall.
  decals.add('fresh', 0.8, 1.2, xl + 0.012, 3.0, -6.2, Math.PI / 2);
  decals.add('sale', 0.8, 1.2, xl + 0.012, 3.0, -2.4, Math.PI / 2);
  decals.add('deal', 0.7, 0.35, xl + 0.012, 1.85, 3.35, Math.PI / 2);
  decals.add('hours', 0.8, 0.4, xl + 0.012, 2.0, 9.72, Math.PI / 2);
  decals.add('nosmoke', 0.3, 0.3, xl + 0.012, 1.45, 9.72, Math.PI / 2);
  decals.add('staff', 0.62, 0.31, 10.75, 2.48, zb + 0.012);
  decals.add('cctv', 0.6, 0.3, 8.0, 2.62, zb + 0.012);
  decals.add('nosmoke', 0.28, 0.28, 9.7, 2.2, zb + 0.012);
  // Lit exit signs: by the entrance and over the staff door corridor.
  for (const [x, y, z, ry] of [[xl + 0.06, 2.9, 4.7, Math.PI / 2], [9.85, 2.85, zb + 0.06, 0]]) {
    b.box(ry ? 0.08 : 0.66, 0.36, ry ? 0.66 : 0.08, C.steelDeep, x - (ry ? 0.04 : 0), y - 0.18, z - (ry ? 0 : 0.04));
    decals.add('exit', 0.6, 0.3, x + (ry ? 0.005 : 0), y, z + (ry ? 0 : 0.005), ry, { glow: true });
  }
  // Fire extinguishers on brackets, each with a red marker above.
  for (const [x, z, ry] of [[-14.86, -0.05, Math.PI / 2], [-2.45, -9.86, 0], [8.7, -9.86, 0]]) {
    b.push(x, 0, z, ry);
    b.box(0.2, 0.06, 0.06, C.steelDeep, 0, 0.92, -0.04);
    b.cyl(0.09, 0.09, 0.5, C.red, 0, 0.42, 0.06, { seg: 10 });
    b.sphere(0.09, C.red, 0, 0.92, 0.06, { seg: 10, rings: 5, sy: 0.6 });
    b.box(0.05, 0.08, 0.05, C.ink, 0, 0.95, 0.06);
    b.rod([0.04, 0.98, 0.06], [0.1, 0.62, 0.14], 0.012, C.ink, { seg: 4 });
    b.box(0.18, 0.18, 0.01, C.red, 0, 1.6, -0.03);
    b.pop();
  }
  // Security cameras: a bracket, a body and a lens with a red tally light.
  for (const [x, y, z, ry] of [[-14.9, 3.72, 4.3, 0.9], [14.85, 3.72, -9.85, -0.75]]) {
    b.push(x, y, z, ry);
    b.box(0.06, 0.06, 0.26, C.steelDeep, 0, 0, 0.05);
    b.push(0, -0.05, 0.22, 0, 0.45);
    b.box(0.14, 0.13, 0.3, C.cream, 0, -0.06, 0.08, { r: 0.03 });
    b.cyl(0.04, 0.04, 0.03, C.ink, 0, 0.0, 0.24, { rx: Math.PI / 2, seg: 8 });
    b.box(0.025, 0.025, 0.01, C.neonRed, 0.05, 0.04, 0.235, { bucket: 'emit', glow: 1.6 });
    b.pop(); b.pop();
  }
  // Flag poles on top of the back wall (the flags move).
  for (const x of FLAG_X) {
    b.cyl(0.025, 0.03, 1.4, C.steel, x, 4.04, -10.18, { seg: 6 });
    b.sphere(0.045, C.yellow, x, 5.46, -10.18, { seg: 6, rings: 4 });
  }
  // A thank-you board over the exit, outside.
  b.box(2.5, 0.66, 0.06, C.wallCap, EXIT.x, 2.85, 10.47);
  for (const s of [-1, 1]) b.box(0.06, 0.3, 0.06, C.steelDeep, EXIT.x + s * 1.0, 2.85 - 0.3 + 0.3, 10.47);
  decals.add('thanks', 2.4, 0.6, EXIT.x, 3.18, 10.505);
  void r;
}
const FLAG_X = [-12.5, -6.5, -0.5, 5.5, 11.5];

/** A checkout lane before the payment gate: belt counter, scanner, receipt printer, pin pad, lane light. */
function checkout(b, r) {
  const x0 = 4.3, x1 = 5.95, z = 5.82, top = 0.88;
  const xc = (x0 + x1) / 2, w = x1 - x0;
  b.box(w, top, 0.6, C.cream, xc, 0, z, { r: 0.03 });
  b.box(w, 0.12, 0.62, C.steelDeep, xc, 0, z);
  b.box(w + 0.04, 0.03, 0.64, C.steel, xc, top, z);
  // Belt with rollers at each end and ribs across it.
  b.box(1.15, 0.025, 0.44, C.ink, x0 + 0.65, top + 0.03, z);
  for (const x of [x0 + 0.07, x0 + 1.23]) b.cyl(0.03, 0.03, 0.46, C.steel, x, top + 0.04, z, { rx: Math.PI / 2, seg: 6 });
  for (let k = 0; k < 13; k++) b.box(0.012, 0.028, 0.44, C.inkSoft, x0 + 0.15 + k * 0.08, top + 0.031, z);
  b.box(0.04, 0.03, 0.4, C.red, x0 + 0.62, top + 0.06, z);
  // Shopping on the belt.
  const items = [[C.milk, 0.08, 0.22], [C.red, 0.16, 0.1], [C.yellow, 0.12, 0.08], [C.choc, 0.14, 0.05], [C.green, 0.1, 0.12]];
  items.forEach(([hex, s, h], k) => b.box(s, h, s * 0.8, hex, x0 + 0.25 + k * 0.17, top + 0.055, z + (r() - 0.5) * 0.18, { ry: r() * 0.6, r: 0.01 }));
  // Scanner glass with its red line, receipt printer with a paper curl, pin pad on a stalk.
  b.box(0.32, 0.015, 0.32, C.glassDeep, x1 - 0.3, top + 0.03, z, { bucket: 'shiny' });
  b.box(0.26, 0.004, 0.02, C.neonRed, x1 - 0.3, top + 0.047, z, { bucket: 'emit', glow: 1.4 });
  b.box(0.18, 0.13, 0.2, C.inkSoft, x1 - 0.12, top + 0.03, z - 0.2, { r: 0.02 });
  b.box(0.09, 0.16, 0.006, C.paper, x1 - 0.12, top + 0.13, z - 0.1, { rx: 0.5 });
  b.rod([x1 - 0.12, top + 0.03, z + 0.2], [x1 - 0.12, top + 0.22, z + 0.22], 0.015, C.steelDeep, { seg: 5 });
  b.box(0.12, 0.17, 0.05, C.inkSoft, x1 - 0.12, top + 0.2, z + 0.24, { rx: -0.5, r: 0.01 });
  b.box(0.08, 0.06, 0.005, C.neonCyan, x1 - 0.12, top + 0.29, z + 0.27, { rx: -0.5, bucket: 'emit', glow: 1.3 });
  // Impulse rack at the lane's start and the lane light with its number.
  b.box(0.36, 1.0, 0.36, C.steelDeep, x0 - 0.25, 0, z, { r: 0.02 });
  for (let k = 0; k < 9; k++) b.box(0.08, 0.1, 0.04, [C.red, C.yellow, C.pink, C.teal, C.purple][k % 5], x0 - 0.36 + (k % 3) * 0.11, 0.3 + Math.floor(k / 3) * 0.24, z + 0.2, { r: 0.01 });
  b.cyl(0.03, 0.03, 2.1, C.steelDeep, x0 + 0.05, top, z - 0.25, { seg: 6 });
  b.box(0.3, 0.3, 0.3, C.inkSoft, x0 + 0.05, top + 2.1, z - 0.25, { r: 0.03 });
  for (const s of [-1, 1]) b.box(0.22, 0.22, 0.01, C.neonAmber, x0 + 0.05, top + 2.14, z - 0.25 + s * 0.155, { bucket: 'emit', glow: 1.4 });
  // A trolley and a basket stack parked at the lane end, inside the exit.
  basketStack(b, 10.2, 9.75);
}

/** A ramp from the dock down to the floor (hazard edges, rails) and the hatched loading bay outside. */
function loading(b, decals) {
  const xa = 12.7, xb = 14.4, z0 = 8.4, run = 1.7, rise = 0.9;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0); shape.lineTo(run, 0); shape.lineTo(0, rise); shape.lineTo(0, 0);
  const wedge = new THREE.ExtrudeGeometry(shape, { depth: xb - xa, bevelEnabled: false });
  b.add(wedge, C.steelDark, xb, 0, z0, { ry: -Math.PI / 2 });
  const ang = Math.atan2(rise, run), len = Math.hypot(rise, run);
  b.push((xa + xb) / 2, rise, z0, 0, ang);
  for (let s = 0; s < len - 0.05; s += 0.25) {
    for (const sx of [-1, 1]) b.box(0.14, 0.012, 0.24, Math.round(s * 4) % 2 ? C.ink : C.yellow, sx * 0.76, 0, s + 0.12);
    b.box(1.3, 0.012, 0.04, C.steelDeep, 0, 0, s + 0.12);
  }
  b.pop();
  for (const x of [xa + 0.05, xb - 0.05]) {
    b.rod([x, rise + 0.9, z0], [x, 0.9, z0 + run], 0.025, C.yellow);
    b.rod([x, 0.0, z0 + run], [x, 0.9, z0 + run], 0.025, C.yellow);
  }
  // Hatched keep-clear bay beside the van, a wheel stop, and a board.
  for (let x = 15.9; x < 19.4; x += 0.5) b.box(0.14, 0.008, 1.5, C.yellow, x, 0.026, 9.75, { ry: 0.785, bucket: 'flat' });
  for (const z of [9.05, 10.4]) b.box(4.3, 0.008, 0.1, C.yellow, 17.85, 0.026, z, { bucket: 'flat' });
  b.box(1.7, 0.45, 0.05, C.inkSoft, 17.4, 0.9, 10.3);
  for (const s of [-1, 1]) b.box(0.06, 0.95, 0.06, C.steelDeep, 17.4 + s * 0.75, 0, 10.32);
  decals.add('loading', 1.6, 0.4, 17.4, 1.125, 10.33);
}

/** The yard's light mast: a lattice tower with floodlights, like a stadium mast. */
function mast(b) {
  const x = 19.55, z = -9.95, h = 6.4, s = 0.24;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.06, h, 0.06, C.steelDeep, x + sx * s, 0.02, z + sz * s);
  for (let y = 0.1; y < h - 0.5; y += 0.5) {
    b.rod([x - s, y, z + s], [x + s, y + 0.5, z + s], 0.016, C.steelDark, { seg: 4 });
    b.rod([x - s, y, z - s], [x + s, y + 0.5, z - s], 0.016, C.steelDark, { seg: 4 });
    b.rod([x - s, y, z - s], [x - s, y + 0.5, z + s], 0.016, C.steelDark, { seg: 4 });
    b.rod([x + s, y, z - s], [x + s, y + 0.5, z + s], 0.016, C.steelDark, { seg: 4 });
  }
  b.box(0.9, 0.08, 0.9, C.steelDeep, x, h, z);
  for (const dx of [-0.25, 0.25]) {
    b.push(x + dx, h + 0.3, z + 0.3, -0.5, 0.6);
    b.box(0.4, 0.3, 0.18, C.steelDeep, 0, -0.15, 0, { r: 0.02 });
    b.box(0.34, 0.24, 0.02, C.fridgeLight, 0, -0.12, 0.1, { bucket: 'emit', glow: 1.6 });
    b.pop();
  }
  b.cyl(0.02, 0.02, 0.9, C.steel, x, h + 0.08, z, { seg: 5 });
  // A ladder up one face.
  for (const dx of [-0.12, 0.12]) b.box(0.03, h - 0.3, 0.03, C.steel, x + dx, 0.02, z + s + 0.12);
  for (let y = 0.3; y < h - 0.3; y += 0.3) b.box(0.24, 0.02, 0.02, C.steel, x, y, z + s + 0.12);
}

// =========================================================================================
// Ambient motion: the TV cycles slides, the wall fan turns, flags sway, the dock beacon sweeps.
// =========================================================================================
function createMotion(scene) {
  const parts = {};
  // TV: four slides on one strip texture; the offset picks a slide, so nothing is redrawn per frame.
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 144;
  const g = c.getContext('2d');
  const slides = [
    [C.wall, 'RUSH HOUR', 'orders live', C.neonPink],
    [C.mangoBlush, 'GOLDEN MANGO', 'only 4.99', C.paper],
    [C.mintDeep, 'PAY AT THE GATE', 'tap and go', C.mintPale],
    [C.inkSoft, 'FRESH BREAD', 'baked at 6am', C.yellow],
  ];
  slides.forEach(([bg, head, sub, fg], i) => {
    const x = i * 256;
    g.fillStyle = bg; g.fillRect(x, 0, 256, 144);
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x, 108, 256, 36);
    text(g, head, x + 128, 52, 40, 230, fg);
    text(g, sub, x + 128, 126, 24, 230, C.paper, { weight: 400 });
    if (i === 1) { g.fillStyle = C.mango; g.beginPath(); g.arc(x + 224, 30, 18, 0, Math.PI * 2); g.fill(); }
  });
  const tvTex = new THREE.CanvasTexture(c);
  tvTex.colorSpace = THREE.SRGBColorSpace;
  tvTex.repeat.set(0.25, 1);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.68), new THREE.MeshBasicMaterial({ map: tvTex }));
  screen.position.set(-4.0, 3.24, -9.885);
  scene.add(screen);
  parts.tvTex = tvTex;

  // Wall fan rotor: four blades and a hub.
  const fb = new Builder();
  // Each blade grows out from the hub (box bottom at the hub), so the rotor turns about its centre.
  for (let k = 0; k < 4; k++) { fb.push(0, 0, 0, 0, 0, (k * Math.PI) / 2 + 0.3); fb.box(0.09, 0.26, 0.015, C.steel, 0, 0, 0, { rx: 0.25 }); fb.pop(); }
  fb.cyl(0.05, 0.05, 0.04, C.steelDeep, 0, 0, 0, { rx: Math.PI / 2, seg: 8 });
  const fan = fb.build('fan', { castShadow: false });
  fan.children.forEach((m) => { m.receiveShadow = false; });
  fan.position.set(13.9, 2.78, -9.89);
  scene.add(fan);
  parts.fan = fan;

  // Flags on the back wall and on the mast: one instanced mesh, swaying.
  const flagGeo = new THREE.BoxGeometry(0.62, 0.38, 0.012).translate(0.33, 0, 0);
  const spots = [...FLAG_X.map((x) => [x, 5.2, -10.18]), [19.55, 7.15, -9.95]];
  const flagCols = [C.red, C.yellow, C.teal, C.pink, C.mint, C.orange];
  const flags = new THREE.InstancedMesh(flagGeo, lambert({}), spots.length);
  spots.forEach((_, i) => flags.setColorAt(i, new THREE.Color(flagCols[i % flagCols.length])));
  flags.frustumCulled = false;
  scene.add(flags);
  parts.flags = { mesh: flags, spots };

  // Dock beacon: an amber dome with a reflector that sweeps around.
  const beacon = new THREE.Group();
  beacon.position.set(15.15, 3.25, 7.0);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(C.neonAmber).multiplyScalar(1.3) }));
  const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.02), new THREE.MeshBasicMaterial({ color: new THREE.Color(C.paper).multiplyScalar(1.4) }));
  reflector.position.set(0, 0.05, 0.05);
  const spin = new THREE.Group(); spin.add(reflector);
  beacon.add(dome, spin);
  scene.add(beacon);
  parts.beacon = spin;
  return parts;
}

/**
 * Round 3 density pass: back-stock on pallets, crate stacks and parked carts in the gaps no customer path
 * crosses (along the walls, behind the back lane, beside the front promos). Big, chunky pieces, so the
 * props read at R01's scale from the hero camera. All merged into the static set: no extra draw calls.
 */
function fillers(b, r) {
  const wrapped = ['#e0b56e', '#c98f48', '#f0d6a0'];
  const palletAt = (x, z, ry, layers, kind) => {
    b.push(x, 0, z, ry);
    // The pallet: three runners and a slatted deck.
    for (const sz of [-0.5, 0, 0.5]) b.box(1.2, 0.1, 0.12, C.woodDark, 0, 0, sz);
    for (let k = 0; k < 7; k++) b.box(0.15, 0.03, 1.15, C.wood, -0.52 + k * 0.173, 0.1, 0);
    // The load: cartons, water packs or sacks, stacked in layers with a little jitter.
    for (let l = 0; l < layers; l++) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const jx = (r() - 0.5) * 0.04, jz = (r() - 0.5) * 0.04, y = 0.13 + l * 0.36;
      if (kind === 'water') b.box(0.54, 0.34, 0.54, l % 2 ? '#9cc9d6' : '#cfe9ef', -0.28 + i * 0.56 + jx, y, -0.28 + j * 0.56 + jz, { r: 0.04 });
      else if (kind === 'sacks') b.box(0.54, 0.3, 0.52, l % 2 ? C.creamDark : C.cream, -0.28 + i * 0.56 + jx, y, -0.28 + j * 0.56 + jz, { r: 0.1 });
      else b.box(0.54, 0.34, 0.54, wrapped[(l + i + j) % 3], -0.28 + i * 0.56 + jx, y, -0.28 + j * 0.56 + jz, { r: 0.02 });
    }
    // Shrink-wrap band and a printed label on top.
    b.box(1.14, 0.06, 1.14, C.glass, 0, 0.13 + layers * 0.36 - 0.2, 0, { bucket: 'glass' });
    b.box(0.3, 0.01, 0.2, C.cream, 0.1, 0.13 + layers * 0.36 - 0.02, 0.1);
    b.pop();
  };
  const crates = (x, z, n, hex) => {
    for (let k = 0; k < n; k++) {
      b.box(0.6, 0.32, 0.42, hex, x + (k % 2) * 0.03, k * 0.33, z + ((k * 7) % 3 - 1) * 0.02, { r: 0.03 });
      b.box(0.5, 0.04, 0.32, C.ink, x, k * 0.33 + 0.29, z);
    }
  };
  palletAt(7.55, -9.35, 0.05, 3, 'cartons');
  palletAt(-13.9, -9.0, -0.1, 3, 'water');
  palletAt(-13.8, -7.6, 0.08, 2, 'sacks');
  palletAt(-7.6, 9.35, 0.1, 2, 'cartons');
  palletAt(-2.6, 9.35, -0.06, 3, 'water');
  palletAt(2.9, 9.4, 0.12, 2, 'sacks');
  crates(-11.2, 9.5, 4, C.red);
  crates(-10.5, 9.55, 3, C.green);
  crates(0.2, 9.55, 4, C.blue);
  crates(-13.9, -3.0, 4, C.green);
  crates(-13.9, -2.3, 3, C.red);
  // Two carts left by the back wall, nose to tail.
  cart(b, -12.6, -9.3, Math.PI / 2);
  cart(b, -11.8, -9.3, Math.PI / 2);
}

export function buildDetails(scene) {
  const b = new Builder();
  const r = rng(20261204);
  const decals = new Decals();
  floor(b, r);
  fillers(b, r);
  street(b, r, decals);
  walls(b, r, decals);
  checkout(b, r);
  loading(b, decals);
  mast(b);
  const group = b.build('details');
  scene.add(group);
  const atlas = drawAtlas();
  decals.build(scene, atlas);
  // The roof layer (trusses, lamps, aisle boards, bunting) is its own group, so the view can lift it
  // away on close-ups, like taking the lid off a model. It casts no shadow: the static shadow map stays
  // valid whether it shows or not.
  const rb = new Builder(), roofDecals = new Decals();
  roof(rb, r, roofDecals);
  const roofGroup = rb.build('roof', { castShadow: false });
  roofDecals.build(roofGroup, atlas);
  scene.add(roofGroup);
  const motion = createMotion(scene);

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  return {
    group,
    roof: roofGroup,
    /** Ambient motion from t alone, so a frame at time t always looks the same. */
    update(t) {
      motion.tvTex.offset.x = 0.25 * (Math.floor(t / 4) % 4);
      motion.fan.rotation.z = -t * 7.0;
      motion.beacon.rotation.y = t * 4.0;
      const { mesh, spots } = motion.flags;
      spots.forEach(([x, y, z], i) => {
        const a = 0.35 * Math.sin(t * 1.9 + i * 1.3) + 0.12 * Math.sin(t * 3.7 + i);
        _q.setFromEuler(_e.set(0, a - 0.2, 0.04 * Math.sin(t * 2.3 + i)));
        mesh.setMatrixAt(i, _m.compose(_p.set(x, y, z), _q, _s));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
