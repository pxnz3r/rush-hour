// Ported from the sloemo01/diorama kit (MIT, see LICENSE-diorama-kit.txt), templates/post.js (classic pixel preset).
// The scene is drawn to an offscreen linear target; one full-screen shader then composites it onto white
// paper, inks the contours, dithers only where tones move, and snaps every pixel to the palette.
//
// Changes for Rush Hour (round 2, speed on an Intel HD 4400):
// (Round 3 replaced the 4-candidate table below with a 64^3 table of final colours, dropped the gather and
// the rim stipple for a hard edge, and made the dither edge-only: see the notes in the shader.)
// - Palette snap through a lookup table. The kit loops over every palette entry per pixel (107 here); that
//   loop alone cost tens of milliseconds a frame. A 32x32x32 table now stores, for each colour cell, the 4
//   palette entries nearest its centre; the shader measures only those 4, with the kit's weights and its
//   lighter-wins tie-break, so the answer is the same nearest entry for ~10x less work.
// - The 12-tap coverage gather runs only where the 4 ink neighbours disagree on coverage (the silhouette);
//   inside the model and on the paper it is skipped. Same result where it matters, a fraction of the taps.
// - The canvas follows the look's render scale (index.js sets the pixel ratio); the dither grid is in
//   target pixels, so it never shimmers on resize.
import * as THREE from 'three';
import { PALETTE_RGB } from '../palette.js';

const N = PALETTE_RGB.length;
const LUT = 64;               // cells per colour axis
const W = [1.0, 1.12, 0.93];  // the kit's channel weights: greens must not beat skin

/**
 * Round 3 (native resolution on the HD 4400): the table now stores the snapped colour itself, so the
 * shader does ONE texture fetch per pixel instead of a fetch plus 4 palette reads and a compare loop.
 * 64 cells per axis (4 levels of 255 each) is finer than the palette's closest steps. Built once, ~0.2 s.
 */
function buildLut() {
  const data = new Uint8Array(LUT * LUT * LUT * 4);
  const P = PALETTE_RGB.map((p) => [p[0] * W[0], p[1] * W[1], p[2] * W[2], 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]]);
  for (let b = 0; b < LUT; b++) for (let g = 0; g < LUT; g++) for (let r = 0; r < LUT; r++) {
    const cr = ((r + 0.5) / LUT) * W[0], cg = ((g + 0.5) / LUT) * W[1], cb = ((b + 0.5) / LUT) * W[2];
    let bestD = 1e9, secondD = 1e9, best = 0, second = 0;
    for (let i = 0; i < N; i++) {
      const p = P[i];
      const dr = cr - p[0], dg = cg - p[1], db = cb - p[2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { secondD = bestD; second = best; bestD = d; best = i; }
      else if (d < secondD) { secondD = d; second = i; }
    }
    // Near-ties go to the lighter entry, so flat surfaces do not stipple (the kit's rule).
    if (secondD - bestD < 0.0005 && P[second][3] > P[best][3]) best = second;
    const c = PALETTE_RGB[best], o = ((b * LUT + g) * LUT + r) * 4;
    data[o] = Math.round(c[0] * 255); data[o + 1] = Math.round(c[1] * 255); data[o + 2] = Math.round(c[2] * 255); data[o + 3] = 255;
  }
  const tex = new THREE.Data3DTexture(data, LUT, LUT, LUT);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}


const VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tScene;
uniform sampler3D uLut;
uniform vec2 uResolution;
uniform float uDither;
uniform float uInk;
uniform float uExposure;

float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer4(a); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 px = 1.0 / uResolution;
  vec2 pix = floor(vUv * uResolution);
  // Round 3: three exact texel reads (this pixel, its right and lower neighbours). The silhouette is a hard
  // edge now, so the kit's 12-tap coverage gather is gone; two neighbours give a clean one-pixel ink line.
  ivec2 ip = ivec2(pix);
  ivec2 maxP = ivec2(uResolution) - 1;
  vec4 centre = texelFetch(tScene, ip, 0);
  vec4 s1 = texelFetch(tScene, min(ip + ivec2(1, 0), maxP), 0);
  vec4 s3 = texelFetch(tScene, max(ip - ivec2(0, 1), ivec2(0)), 0);
  float cov = centre.a;
  vec3 c = centre.rgb;

  // Exposure with a soft shoulder (round 3, "blown out"): linear light above ~0.6 rolls off towards 1
  // instead of clipping, so lamp pools and white parts keep their shape.
  c *= uExposure;
  vec3 hi = max(c - 0.6, 0.0);
  c = min(c, 0.6) + hi / (1.0 + hi * 2.5);
  // Composite onto paper, then linear -> display.
  c = mix(vec3(1.0), c, smoothstep(0.26, 0.72, cov));
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));

  // Grade before the snap, or everything collapses to mid tones.
  float l = luma(c);
  c = mix(vec3(l), c, 1.07);
  c = clamp((c - 0.5) * 1.028 + 0.5, 0.0, 1.0);

  // Ink: a thin line where luminance jumps between this pixel and its right or lower neighbour (strong
  // edges only, so it outlines shapes without scratching flat areas), and along the model's outer edge.
  float l0 = luma(centre.rgb);
  float edge = max(abs(l0 - luma(s1.rgb)), abs(l0 - luma(s3.rgb)));
  edge = pow(edge, 0.4545);
  float rim = step(0.5, cov) * (1.0 - step(0.5, min(s1.a, s3.a)));
  float ink = max(smoothstep(0.2, 0.42, edge) * 0.42, rim * 0.8) * step(0.5, cov);
  c = mix(c, vec3(0.085, 0.082, 0.076), ink * uInk);

  // Ordered dither, only a light touch where tones transition; flat areas (floor, walls) get none,
  // so they read as clean flat colour instead of noise (round 3: "make it look crisp").
  float d = bayer8(pix) - 0.5;
  float gate = smoothstep(0.02, 0.08, edge);
  c += d * 0.008 * gate * uDither;
  c = clamp(c, 0.0, 1.0);

  // Snap to the palette: one fetch from the table of nearest entries (built on the CPU, see buildLut).
  c = texelFetch(uLut, ivec3(min(c * ${LUT}.0, vec3(${LUT - 1}.0))), 0).rgb;

  // A hard, clean silhouette against the paper (round 3: the kit's stippled rim read as noise).
  if (cov < 0.5) c = vec3(1.0);
  fragColor = vec4(c, 1.0);
}
`;

export class PixelPost {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      // Round 3: 8-bit sRGB storage (the GPU encodes on write and decodes on read) instead of half float:
      // half the memory traffic at native 1080p, and sRGB steps are fine enough in the darks.
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      colorSpace: THREE.SRGBColorSpace,
      samples: 0,
    });
    this.rt.texture.generateMipmaps = false;
    this.uniforms = {
      tScene: { value: this.rt.texture },
      uLut: { value: buildLut() },
      uResolution: { value: new THREE.Vector2(2, 2) },
      uDither: { value: 1.0 },
      uInk: { value: 1.0 },
      uExposure: { value: 1.18 },
    };
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.size = new THREE.Vector2(2, 2);
    this._buf = new THREE.Vector2();
  }

  // One target pixel per canvas pixel; index.js picks the canvas pixel ratio per quality tier.
  syncSize() {
    const b = this.renderer.getDrawingBufferSize(this._buf);
    const w = Math.max(2, Math.round(b.x)), h = Math.max(2, Math.round(b.y));
    if (w === this.size.x && h === this.size.y) return;
    this.size.set(w, h);
    this.rt.setSize(w, h);
    this.uniforms.uResolution.value.set(w, h);
  }

  render(scene, camera, beforePost) {
    const r = this.renderer;
    this.syncSize();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, true);
    r.render(scene, camera);
    beforePost?.();
    r.setRenderTarget(null);
    r.setClearColor(0xffffff, 1);
    r.clear(true, true, true);
    r.render(this.scene, this.camera);
  }
}
