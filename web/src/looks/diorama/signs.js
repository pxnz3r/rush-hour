// Text on modelled signs (the kit's rule: copy lives on a sign or screen in the world, never on the paper).
// Each sign is a canvas texture on a plane. Neon signs are unlit and bright, so they survive the palette snap.
import * as THREE from 'three';

const FONT = '"Trebuchet MS", "Segoe UI", sans-serif';
const MONO = '"Consolas", "Courier New", monospace';

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, ctx, canvas: c };
}

const NEON_FONT = '"Bahnschrift", "Segoe UI", sans-serif'; // monoline, like bent glass tube

/** Mixes a hex colour toward white by k (0..1); the hot core of a lit tube is paler than its glow. */
function paler(hex, k) {
  const c = new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), k);
  return `#${c.getHexString()}`;
}

/**
 * A neon sign as three layers, so it reads as glass tube on a board instead of a fuzzy blob:
 *  1. a dark board with a thin rim (what real neon is mounted on),
 *  2. a soft glow, drawn blurred and added on top (no alpha cut, so no jagged halo),
 *  3. the tube itself: a crisp coloured stroke with a pale core, cut sharp at alpha 0.5.
 * Brightness stays near 1 so the palette snap keeps the hue instead of clipping to white.
 * Returns a Group facing +Z, `width` x `height` metres.
 */
export function neonSign(text, colour, width, height, { size = 150, board = '#10131f', rim = '#2a3150', spacing = 0.06 } = {}) {
  const w = 1024, h = Math.round(1024 * height / width);
  const fit = (ctx) => {
    ctx.font = `600 ${size}px ${NEON_FONT}`;
    ctx.letterSpacing = `${Math.round(size * spacing)}px`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Shrink the type until it fits inside the board with a margin.
    let s = size;
    while (ctx.measureText(text).width > w * 0.86 && s > 20) { s -= 4; ctx.font = `600 ${s}px ${NEON_FONT}`; }
    return s;
  };
  const group = new THREE.Group();

  const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ color: board }));
  const rimMesh = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.08, height + 0.08), new THREE.MeshBasicMaterial({ color: rim }));
  rimMesh.position.z = -0.012;
  group.add(rimMesh, boardMesh);

  const glow = canvasTexture(w, h, (ctx) => {
    const s = fit(ctx);
    ctx.shadowColor = colour;
    ctx.shadowBlur = s * 0.35;
    ctx.strokeStyle = colour;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = s * 0.16;
    ctx.strokeText(text, w / 2, h / 2);
  }).tex;
  const glowMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
    map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7,
  }));
  glowMesh.position.z = 0.01;
  glowMesh.renderOrder = 3;

  const tube = canvasTexture(w, h, (ctx) => {
    const s = fit(ctx);
    ctx.strokeStyle = colour;
    ctx.lineWidth = s * 0.085;
    ctx.strokeText(text, w / 2, h / 2);
    ctx.strokeStyle = paler(colour, 0.55);
    ctx.lineWidth = s * 0.035;
    ctx.strokeText(text, w / 2, h / 2);
  }).tex;
  const tubeMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
    map: tube, transparent: true, alphaTest: 0.5,
  }));
  tubeMesh.position.z = 0.02;
  tubeMesh.renderOrder = 4;
  group.add(glowMesh, tubeMesh);
  return group;
}

/** A printed panel: solid background, one or two lines of text. */
export function panelText(lines, { w = 512, h = 128, bg = '#1d2843', fg = '#eeeadf', size = 72, font = FONT, weight = 700 } = {}) {
  return canvasTexture(w, h, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const arr = Array.isArray(lines) ? lines : [lines];
    arr.forEach((line, i) => {
      const s = typeof line === 'object' ? line : { text: line };
      ctx.font = `${weight} ${s.size ?? size}px ${s.font ?? font}`;
      ctx.fillStyle = s.color ?? fg;
      ctx.fillText(s.text, w / 2, (h * (i + 0.5)) / arr.length);
    });
  }).tex;
}

/** A sign plane: unlit (neon, screens) or lit (printed). The plane faces +Z in its local frame. */
export function signPlane(tex, width, height, { lit = false, transparent = true, glow = 1 } = {}) {
  const mat = lit
    ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, transparent, alphaTest: transparent ? 0.35 : 0 })
    : new THREE.MeshBasicMaterial({ map: tex, transparent, alphaTest: transparent ? 0.2 : 0, depthWrite: !transparent });
  if (!lit) mat.color.setScalar(glow);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  mesh.renderOrder = transparent ? 3 : 0;
  return mesh;
}

/**
 * A live display: a canvas redrawn only when its text changes. Used for the shelf counters, the store
 * clock and the semaphore board. `draw(ctx, w, h, value)` paints one value.
 */
export function liveDisplay(width, height, { w = 256, h = 128, glow = 1.6, draw }) {
  const { tex, ctx } = canvasTexture(w, h, () => {});
  const mesh = signPlane(tex, width, height, { lit: false, transparent: false, glow });
  let last = null;
  return {
    mesh,
    set(value) {
      const key = JSON.stringify(value);
      if (key === last) return;
      last = key;
      ctx.clearRect(0, 0, w, h);
      draw(ctx, w, h, value);
      tex.needsUpdate = true;
    },
  };
}

export { FONT, MONO };
