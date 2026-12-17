// The trailer look's image pipeline, in the order px-3d image-pipeline.md prescribes:
//   scene HDR (+depth) -> GTAO (high tier) -> bloom in HDR -> DoF -> exposure -> AgX (once) -> LUT grade
//   -> lens and film (vignette, chromatic aberration, grain, letterbox) -> sRGB output.
// One pass owns tone mapping and the sRGB encode (the final composite), so nothing is done twice.
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { buildLut } from './lut.js';

// Quality tiers. "high" is for stills; "medium" is the live default that must hold p95 < 20 ms.
export const TIERS = {
  high: { scale: 1.0, samples: 4, gtao: true, bloomLevels: 6, dofTaps: 48 },
  medium: { scale: 0.6, samples: 0, gtao: false, bloomLevels: 5, dofTaps: 24 },
  low: { scale: 0.5, samples: 0, gtao: false, bloomLevels: 4, dofTaps: 16 },
};

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Guard used by every pass that reads HDR: one NaN pixel would smear into a black block in the blur.
const SAFE = /* glsl */ `
vec3 safe(vec3 c) { return (any(isnan(c)) || any(isinf(c))) ? vec3(0.0) : clamp(c, 0.0, 6e4); }`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform bool uPrefilter;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
${SAFE}
vec3 s(float x, float y) { return safe(texture2D(tSrc, vUv + vec2(x, y) * uTexel).rgb); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Karis average: weights each group by 1/(1+luma) so single hot pixels cannot flicker.
vec3 karis(vec3 a, vec3 b, vec3 c, vec3 d) {
  float wa = 1.0 / (1.0 + lum(a)), wb = 1.0 / (1.0 + lum(b)), wc = 1.0 / (1.0 + lum(c)), wd = 1.0 / (1.0 + lum(d));
  return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
}
void main() {
  // 13-tap downsample (Call of Duty: Advanced Warfare bloom).
  vec3 a = s(-2., 2.), b = s(0., 2.), c = s(2., 2.);
  vec3 d = s(-2., 0.), e = s(0., 0.), f = s(2., 0.);
  vec3 g = s(-2., -2.), h = s(0., -2.), i = s(2., -2.);
  vec3 j = s(-1., 1.), k = s(1., 1.), l = s(-1., -1.), m = s(1., -1.);
  vec3 col;
  if (uPrefilter) {
    col = karis(j, k, l, m) * 0.5 + karis(a, b, d, e) * 0.125 + karis(b, c, e, f) * 0.125
        + karis(d, e, g, h) * 0.125 + karis(e, f, h, i) * 0.125;
    // Soft-knee threshold in HDR: only values brighter than lit surfaces (neon, lamps) bloom.
    float br = max(col.r, max(col.g, col.b));
    float rq = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    rq = rq * rq / (4.0 * uKnee + 1e-4);
    col *= max(rq, br - uThreshold) / max(br, 1e-4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  gl_FragColor = vec4(safe(col), 1.0);
}`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uWeight;
varying vec2 vUv;
vec3 s(vec2 o) { return texture2D(tSrc, vUv + o).rgb; }
void main() {
  // 3x3 tent upsample, added onto the next larger level (additive blending).
  vec2 d = uTexel * uRadius;
  vec3 c = s(vec2(-d.x, d.y)) + s(vec2(0., d.y)) * 2. + s(vec2(d.x, d.y))
         + s(vec2(-d.x, 0.)) * 2. + s(vec2(0.)) * 4. + s(vec2(d.x, 0.)) * 2.
         + s(vec2(-d.x, -d.y)) + s(vec2(0., -d.y)) * 2. + s(vec2(d.x, -d.y));
  gl_FragColor = vec4(c / 16.0 * uWeight, 1.0);
}`;

const DOF_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uAperture;
uniform float uMaxRadius;
varying vec2 vUv;
${SAFE}
float viewZ(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
// Circle of confusion 0..1 from a thin-lens style falloff around the focus distance.
float coc(float z) { return clamp(uAperture * abs(1.0 - uFocus / max(z, 1e-3)), 0.0, 1.0); }
void main() {
  float z0 = viewZ(vUv);
  float c0 = coc(z0);
  vec3 acc = safe(texture2D(tColor, vUv).rgb);
  float wsum = 1.0;
  // Golden-angle disc gather. A sample counts when its own blur reaches this pixel; background
  // samples behind a sharper centre are clamped so they cannot bleed over in-focus edges.
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(TAPS)) * uMaxRadius;
    float a = fi * 2.39996323;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel;
    float zs = viewZ(uv);
    float cs = coc(zs);
    if (zs > z0) cs = min(cs, c0);
    float w = smoothstep(r - 1.5, r + 0.5, cs * uMaxRadius);
    acc += safe(texture2D(tColor, uv).rgb) * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, c0);
}`;

const FINAL_FRAG = /* glsl */ `
precision highp sampler3D;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tDof;
uniform sampler2D tAO;
uniform sampler3D tLut;
uniform bool uDof;
uniform bool uAO;
uniform float uAOStrength;
uniform float uExposure;
uniform float uBloom;
uniform float uVignette;
uniform float uCA;
uniform float uGrain;
uniform float uLutMix;
uniform float uLetterbox;
uniform float uAspect;
uniform float uFrame;
uniform vec2 uLift;
varying vec2 vUv;
${SAFE}
TONEMAP_CHUNK
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec2 uv = vUv;
  vec2 dc = uv - 0.5;
  // Chromatic aberration: red and blue split radially, stronger toward the frame edge.
  vec2 off = dc * dot(dc, dc) * uCA;
  vec3 col;
  col.r = texture2D(tScene, uv + off).r;
  col.g = texture2D(tScene, uv).g;
  col.b = texture2D(tScene, uv - off).b;
  col = safe(col);
  if (uDof) {
    vec4 d = texture2D(tDof, uv);
    col = mix(col, safe(d.rgb), smoothstep(0.04, 0.35, d.a));
  }
  // AO scales ambient-lit surfaces only: bright (emissive, directly lit) pixels keep their energy.
  if (uAO) {
    float ao = texture2D(tAO, uv).r;
    float lumc = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= mix(1.0, ao, uAOStrength * (1.0 - smoothstep(0.6, 3.0, lumc)));
  }
  col += safe(texture2D(tBloom, uv).rgb) * uBloom;
  // Optical vignette in linear light, before the tone curve.
  float v = length(dc * vec2(1.0, 0.75)) * 1.6; // 1.0 in the corners
  col *= mix(1.0, smoothstep(1.15, 0.3, v), uVignette);
  col *= uExposure;
  col = AgXToneMapping(col);
  vec3 srgb = toSRGB(clamp(col, 0.0, 1.0));
  // Display-domain LUT grade (32^3), sampled at texel centres.
  vec3 lutUv = srgb * (31.0 / 32.0) + 0.5 / 32.0;
  srgb = mix(srgb, texture(tLut, lutUv).rgb, uLutMix);
  srgb = srgb * (1.0 - uLift.x) + uLift.x * vec3(0.03, 0.035, 0.05) * uLift.y;
  // Film grain at 24 fps, strongest in the mids and shadows.
  float L = dot(srgb, vec3(0.299, 0.587, 0.114));
  float gr = hash(gl_FragCoord.xy + floor(uFrame) * vec2(37.1, 17.3)) - 0.5;
  srgb += gr * uGrain * (1.2 - L);
  // 2.39:1 letterbox bars.
  float bar = uLetterbox > 0.5 ? max(0.0, (1.0 - uAspect / 2.39) * 0.5) : 0.0;
  float edge = 1.0 / 1080.0;
  srgb *= smoothstep(bar - edge, bar + edge, uv.y) * smoothstep(bar - edge, bar + edge, 1.0 - uv.y);
  srgb += (hash(gl_FragCoord.xy * 1.37) - 0.5) / 255.0; // dither against banding
  gl_FragColor = vec4(srgb, 1.0);
}`;

// AgX from three's own chunk, with its exposure uniform pinned to 1 (our exposure is applied above).
function tonemapChunk() {
  return THREE.ShaderChunk.tonemapping_pars_fragment.replace('uniform float toneMappingExposure;', 'const float toneMappingExposure = 1.0;');
}

function fullscreenTriangle() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  return g;
}

function hdrTarget(w, h, opts = {}) {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, ...opts,
  });
}

export class Pipeline {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quad = new THREE.Mesh(fullscreenTriangle());
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.lut = buildLut();
    this.params = {
      exposure: 1.0, bloom: 0.9, bloomThreshold: 1.1, bloomKnee: 0.6, bloomRadius: 1.0,
      vignette: 0.55, ca: 0.35, grain: 0.05, lutMix: 1.0, letterbox: true,
      dof: false, focus: 6, aperture: 0.6, dofRadius: 14, ao: 0.9, lift: [0.0, 1.0],
    };
    this.cssW = 2; this.cssH = 2;
    this.downMat = this.mat(DOWN_FRAG, { tSrc: null, uTexel: new THREE.Vector2(), uPrefilter: false, uThreshold: 1, uKnee: 0.5 });
    this.upMat = this.mat(UP_FRAG, { tSrc: null, uTexel: new THREE.Vector2(), uRadius: 1, uWeight: 1 });
    this.upMat.blending = THREE.AdditiveBlending;
    this.upMat.transparent = true;
    this.finalMat = this.mat(FINAL_FRAG.replace('TONEMAP_CHUNK', tonemapChunk()), {
      tScene: null, tBloom: null, tDof: null, tAO: null, tLut: this.lut, uDof: false, uAO: false, uAOStrength: 0.9,
      uExposure: 1, uBloom: 1, uVignette: 0.5, uCA: 0.3, uGrain: 0.05, uLutMix: 1, uLetterbox: 1, uAspect: 1.78, uFrame: 0,
      uLift: new THREE.Vector2(0, 1),
    });
    this.setQuality('medium');
  }

  mat(frag, uniforms, defines = {}) {
    const u = {};
    for (const [k, v] of Object.entries(uniforms)) u[k] = { value: v };
    return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: u, defines, depthTest: false, depthWrite: false, toneMapped: false });
  }

  setQuality(name) {
    this.qualityName = TIERS[name] ? name : 'medium';
    this.tier = TIERS[this.qualityName];
    this.dofMat?.dispose();
    this.dofMat = this.mat(DOF_FRAG, {
      tColor: null, tDepth: null, uTexel: new THREE.Vector2(), uNear: 0.1, uFar: 100, uFocus: 6, uAperture: 0.5, uMaxRadius: 10,
    }, { TAPS: this.tier.dofTaps });
    this.allocate();
  }

  setSize(w, h) { this.cssW = w; this.cssH = h; this.allocate(); }

  // (Re)create every render target for the current size and tier.
  allocate() {
    const pr = this.renderer.getPixelRatio();
    const W = Math.max(2, Math.round(this.cssW * pr * this.tier.scale));
    const H = Math.max(2, Math.round(this.cssH * pr * this.tier.scale));
    this.W = W; this.H = H;
    this.sceneRT?.dispose();
    const depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
    this.sceneRT = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.HalfFloatType, samples: this.tier.samples, depthTexture, depthBuffer: true,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    for (const t of this.bloomRTs || []) t.dispose();
    this.bloomRTs = [];
    let bw = W, bh = H;
    for (let i = 0; i < this.tier.bloomLevels; i++) {
      bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1);
      this.bloomRTs.push(hdrTarget(bw, bh));
    }
    this.dofRT?.dispose();
    this.dofRT = hdrTarget(Math.max(2, W >> 1), Math.max(2, H >> 1));
    if (this.tier.gtao) {
      if (!this.gtao) {
        this.gtao = new GTAOPass(this.scene, this.camera, W >> 1, H >> 1);
        this.gtao.output = GTAOPass.OUTPUT.Off;
        // World-unit radius (metres): contact darkening under shelves, benches and feet.
        this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.0, scale: 1.0, samples: 16 });
        this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
      }
      this.gtao.setSize(W >> 1, H >> 1);
    }
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  // hideForAO: transparent volumes (haze, glass) that must not write into the GTAO normal buffer.
  render({ t = 0, hideForAO = [] } = {}) {
    const r = this.renderer, p = this.params;
    const prevAutoClear = r.autoClear;
    r.autoClear = true;
    // 1. Scene in HDR.
    r.setRenderTarget(this.sceneRT);
    r.render(this.scene, this.camera);
    // 2. GTAO (high tier only).
    const useAO = this.tier.gtao && p.ao > 0;
    if (useAO) {
      for (const o of hideForAO) o.visible = false;
      this.gtao.camera = this.camera;
      this.gtao.render(r, null, this.sceneRT);
      for (const o of hideForAO) o.visible = true;
    }
    // 3. Bloom: threshold + downsample chain, then tent upsample back up.
    let src = this.sceneRT.texture, sw = this.W, sh = this.H;
    const dm = this.downMat.uniforms;
    dm.uThreshold.value = p.bloomThreshold; dm.uKnee.value = p.bloomKnee;
    this.bloomRTs.forEach((rt, i) => {
      dm.tSrc.value = src; dm.uTexel.value.set(1 / sw, 1 / sh); dm.uPrefilter.value = i === 0;
      this.pass(this.downMat, rt);
      src = rt.texture; sw = rt.width; sh = rt.height;
    });
    const um = this.upMat.uniforms;
    r.autoClear = false;
    for (let i = this.bloomRTs.length - 1; i > 0; i--) {
      const from = this.bloomRTs[i], to = this.bloomRTs[i - 1];
      um.tSrc.value = from.texture; um.uTexel.value.set(1 / from.width, 1 / from.height);
      um.uRadius.value = p.bloomRadius; um.uWeight.value = 1.0;
      this.pass(this.upMat, to);
    }
    r.autoClear = true;
    // 4. Depth of field (shots only).
    if (p.dof) {
      const u = this.dofMat.uniforms;
      u.tColor.value = this.sceneRT.texture; u.tDepth.value = this.sceneRT.depthTexture;
      u.uTexel.value.set(1 / this.dofRT.width, 1 / this.dofRT.height);
      u.uNear.value = this.camera.near; u.uFar.value = this.camera.far;
      u.uFocus.value = p.focus; u.uAperture.value = p.aperture;
      u.uMaxRadius.value = p.dofRadius * (this.dofRT.height / 540);
      this.pass(this.dofMat, this.dofRT);
    }
    // 5. Composite, tone map, grade, film. Straight to the canvas.
    const f = this.finalMat.uniforms;
    f.tScene.value = this.sceneRT.texture;
    f.tBloom.value = this.bloomRTs[0].texture;
    f.tDof.value = this.dofRT.texture;
    f.uDof.value = !!p.dof;
    f.uAO.value = useAO;
    f.tAO.value = useAO ? this.gtao.gtaoMap : null;
    f.uAOStrength.value = p.ao;
    f.uExposure.value = p.exposure;
    f.uBloom.value = p.bloom * 0.12;
    f.uVignette.value = p.vignette;
    f.uCA.value = p.ca * 0.02;
    f.uGrain.value = p.grain;
    f.uLutMix.value = p.lutMix;
    f.uLetterbox.value = p.letterbox ? 1 : 0;
    f.uAspect.value = this.cssW / this.cssH;
    f.uFrame.value = Math.floor(t * 24);
    f.uLift.value.set(p.lift[0], p.lift[1]);
    this.pass(this.finalMat, null);
    r.autoClear = prevAutoClear;
  }
}
