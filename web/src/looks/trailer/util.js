// Small helpers shared by the trailer look: seeded random numbers, colours and canvas textures.
// Everything random here is seeded, so the same state and time always draw the same frame.
import * as THREE from 'three';

// mulberry32: a tiny seeded random generator. Same seed, same sequence.
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Hash a number or string to 0..1 (stable per order id or thread name).
export function hash01(v) {
  let h = 2166136261;
  const s = String(v);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The neon palette. Accent colours for orders are picked from it by order id.
const NEON = [0xff2bd6, 0x22e6ff, 0xffb020, 0x7cff4f, 0xff4a3d, 0x8f6bff, 0x2f7bff, 0xff7ad9, 0x3dffc8, 0xffe14a];
export const accentFor = (key) => new THREE.Color(NEON[Math.floor(hash01(key) * NEON.length)]);

// Per-product look: accent colour of its neon header and a short display label (no brand names).
const PRODUCT_STYLE = {
  avocado: { color: 0x7cff4f, label: 'AVOCADO' },
  bread: { color: 0xffb020, label: 'BAKERY' },
  chocolate: { color: 0xff4f8b, label: 'CHOCOLATE' },
  coffee: { color: 0xff7a2a, label: 'COFFEE' },
  eggs: { color: 0xbff4ff, label: 'EGGS' },
  golden_mango: { color: 0xffd23a, label: 'GOLDEN MANGO' },
  milk: { color: 0x5fc8ff, label: 'MILK' },
  rice: { color: 0xa98bff, label: 'RICE' },
};
export const styleFor = (name) => PRODUCT_STYLE[name] || { color: NEON[Math.floor(hash01(name) * NEON.length)], label: name.toUpperCase() };

const FONT = 'Bahnschrift, "Arial Narrow", Arial, sans-serif';

// A neon sign as a texture: a white-hot core with a coloured glow, like a bent glass tube.
export function neonTextTexture(text, color, { w = 1024, h = 256, size = 150, weight = 600, font = FONT } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const css = '#' + new THREE.Color(color).getHexString();
  g.font = `${weight} ${size}px ${font}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round';
  // Outer glow, tube body, then the hot core.
  g.shadowColor = css; g.shadowBlur = 28; g.strokeStyle = css; g.lineWidth = 14;
  g.strokeText(text, w / 2, h / 2);
  g.shadowBlur = 10; g.lineWidth = 7; g.strokeText(text, w / 2, h / 2);
  g.shadowBlur = 0; g.strokeStyle = '#fff8f0'; g.lineWidth = 2.5; g.strokeText(text, w / 2, h / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Packaging atlas: 4x4 tiles of made-up product labels (colour blocks, bands and fake text bars).
// Shelf filler goods pick a tile each, so the shelves read as printed packaging, not flat boxes.
export function packagingAtlas(seed = 7) {
  const r = rng(seed);
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d');
  const hues = [8, 25, 45, 120, 160, 200, 215, 280, 330, 0];
  for (let i = 0; i < 16; i++) {
    const x = (i % 4) * 256, y = Math.floor(i / 4) * 256;
    const hue = hues[Math.floor(r() * hues.length)];
    const light = 30 + r() * 35;
    g.fillStyle = `hsl(${hue} ${50 + r() * 40}% ${light}%)`;
    g.fillRect(x, y, 256, 256);
    // diagonal or horizontal colour band
    g.fillStyle = `hsl(${(hue + 30 + r() * 120) % 360} 70% ${55 + r() * 25}%)`;
    g.fillRect(x, y + 60 + r() * 80, 256, 30 + r() * 40);
    // white label panel with fake text lines
    g.fillStyle = 'rgba(245,242,235,0.92)';
    const ly = y + 20 + r() * 40;
    g.fillRect(x + 30, ly, 196, 70);
    g.fillStyle = `hsl(${hue} 60% 25%)`;
    g.fillRect(x + 45, ly + 14, 120 + r() * 50, 16);
    g.fillRect(x + 45, ly + 40, 70 + r() * 60, 9);
    // a round "badge"
    g.beginPath();
    g.arc(x + 70 + r() * 120, y + 190 + r() * 30, 18 + r() * 12, 0, Math.PI * 2);
    g.fillStyle = `hsl(${(hue + 180) % 360} 80% 55%)`;
    g.fill();
    // dark base strip
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(x, y + 236, 256, 20);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// LED counter screen for a shelf end cap: big available number, small reserved number.
export function drawCounter(canvas, available, reserved, color) {
  const g = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  g.fillStyle = '#020305'; g.fillRect(0, 0, w, h);
  const css = '#' + new THREE.Color(color).getHexString();
  g.textBaseline = 'middle';
  g.shadowColor = css; g.shadowBlur = 12;
  g.fillStyle = css;
  g.font = `600 ${h * 0.62}px ${FONT}`;
  g.textAlign = 'left';
  g.fillText(String(available).padStart(2, '0'), w * 0.06, h * 0.5);
  g.font = `600 ${h * 0.2}px ${FONT}`;
  g.fillStyle = '#ffffff';
  g.shadowColor = '#ffffff';
  g.fillText('IN STOCK', w * 0.58, h * 0.32);
  g.fillStyle = reserved > 0 ? '#ffb020' : '#5a6070';
  g.shadowColor = '#ffb020'; g.shadowBlur = reserved > 0 ? 10 : 0;
  g.fillText(`${reserved} HELD`, w * 0.58, h * 0.68);
}
