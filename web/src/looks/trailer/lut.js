// The colour grade as a 32x32x32 3D LUT, built once from a small recipe.
// Recipe order and tonal weights follow px-3d exposure-color-grading (scene-referred-color-pipeline.md).
// Domain: the LUT is sampled AFTER AgX tone mapping, on sRGB-encoded values in 0..1 (display domain).
import * as THREE from 'three';

// "Night trailer" grade: crushed-but-not-dead blacks, teal-blue shadows, warm highlights, a touch of
// extra saturation in the mids so neon stays rich after AgX desaturates it.
const TRAILER_GRADE = {
  black: 0.012, white: 1.0,
  sCurve: 0.44,           // fixed S-curve blend from the reference recipe
  contrast: 1.06,
  shadowTint: [0.86, 0.98, 1.14], shadowAmt: 0.45,
  midTint: [1.04, 0.97, 1.05], midAmt: 0.25,
  highTint: [1.07, 1.0, 0.9], highAmt: 0.35,
  gamma: [1.0, 1.0, 1.0],
  saturation: 1.1,
  vibrance: 0.18,
  glow: 0.02,             // small highlight lift
};

const SIZE = 32;
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function gradeColor(rgb, p) {
  let [r, g, b] = rgb;
  // 1. normalise black/white range
  const n = (v) => Math.max(0, (v - p.black) / (p.white - p.black));
  r = n(r); g = n(g); b = n(b);
  // 2. S-curve blend
  const s = (v) => v * v * (3 - 2 * v);
  r += (s(Math.min(r, 1)) - r) * p.sCurve; g += (s(Math.min(g, 1)) - g) * p.sCurve; b += (s(Math.min(b, 1)) - b) * p.sCurve;
  // 3. contrast around 0.5
  r = (r - 0.5) * p.contrast + 0.5; g = (g - 0.5) * p.contrast + 0.5; b = (b - 0.5) * p.contrast + 0.5;
  // 4-6. tints by tonal range (weights from the pre-grade luma)
  const L = luma(...rgb);
  const wS = 1 - sstep(0.12, 0.54, L), wH = sstep(0.48, 0.92, L), wM = Math.max(0, 1 - Math.abs(L - 0.5) * 2);
  const tint = (c, i) => c * (1 + (p.shadowTint[i] - 1) * wS * p.shadowAmt)
    * (1 + (p.midTint[i] - 1) * wM * p.midAmt) * (1 + (p.highTint[i] - 1) * wH * p.highAmt);
  r = tint(r, 0); g = tint(g, 1); b = tint(b, 2);
  // 7. per-channel gamma
  r = Math.pow(Math.max(r, 0), p.gamma[0]); g = Math.pow(Math.max(g, 0), p.gamma[1]); b = Math.pow(Math.max(b, 0), p.gamma[2]);
  // 8. saturation, 9. vibrance (boosts low-saturation colours more)
  let l2 = luma(r, g, b);
  r = l2 + (r - l2) * p.saturation; g = l2 + (g - l2) * p.saturation; b = l2 + (b - l2) * p.saturation;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  const vib = 1 + p.vibrance * (1 - sat);
  l2 = luma(r, g, b);
  r = l2 + (r - l2) * vib; g = l2 + (g - l2) * vib; b = l2 + (b - l2) * vib;
  // 10. highlight glow bias, then clamp
  const gl = p.glow * sstep(0.6, 1.0, l2);
  return [r + gl, g + gl, b + gl].map((v) => Math.min(1, Math.max(0, v)));
}

export function buildLut(recipe = TRAILER_GRADE) {
  const data = new Uint8Array(SIZE * SIZE * SIZE * 4);
  let i = 0;
  for (let z = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const out = gradeColor([x / (SIZE - 1), y / (SIZE - 1), z / (SIZE - 1)], recipe);
        data[i++] = Math.round(out[0] * 255);
        data[i++] = Math.round(out[1] * 255);
        data[i++] = Math.round(out[2] * 255);
        data[i++] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
