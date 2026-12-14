// Cheap practical light for the whole diorama.
//
// Why: real point lights cost on every lit pixel, and this machine (an Intel HD 4400) cannot afford the
// two dozen lamps a store needs. So every lit material here is a Lambert (or Phong for shiny parts) with
// one extra term: a "pool map", a top-down picture of the light that the lamps, signs and fridges throw,
// painted once on a 2D canvas and read with a single texture fetch at each pixel's floor position. A few
// lights that change with the core's state (the payment gate, the three station sockets) are added on top
// as a short uniform list.
import * as THREE from 'three';

// The map covers the whole slab (index.js passes the same bounds).
const POOL_BOUNDS = { x0: -16.0, x1: 20.4, z0: -10.8, z1: 14.6 };
const PX_PER_M = 14;
const MAX_DYN = 6;

/** Shared uniforms: every pool-lit material points at these same objects. */
export const POOL = {
  uPoolMap: { value: null },
  uPoolBox: { value: new THREE.Vector4(POOL_BOUNDS.x0, POOL_BOUNDS.z0, 1 / (POOL_BOUNDS.x1 - POOL_BOUNDS.x0), 1 / (POOL_BOUNDS.z1 - POOL_BOUNDS.z0)) },
  uPoolGain: { value: 1.0 },
  uPoolAdd: { value: 0.0 },
  uDynPos: { value: Array.from({ length: MAX_DYN }, () => new THREE.Vector4(0, -100, 0, 1)) },
  uDynCol: { value: Array.from({ length: MAX_DYN }, () => new THREE.Color(0, 0, 0)) },
};

/**
 * Paints the static pools. `lights` = [{ x, z, r, color, k }]: a radial falloff of radius r metres,
 * colour (hex) at strength k. 'lighter' blending adds overlapping pools the way light adds.
 */
export function paintPoolMap(lights) {
  const W = Math.round((POOL_BOUNDS.x1 - POOL_BOUNDS.x0) * PX_PER_M);
  const H = Math.round((POOL_BOUNDS.z1 - POOL_BOUNDS.z0) * PX_PER_M);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  const col = new THREE.Color();
  for (const L of lights) {
    const px = (L.x - POOL_BOUNDS.x0) * PX_PER_M, pz = (L.z - POOL_BOUNDS.z0) * PX_PER_M, pr = L.r * PX_PER_M;
    col.set(L.color);
    const k = L.k ?? 1;
    const rgba = (a) => `rgba(${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)},${(a * k).toFixed(3)})`;
    const grad = g.createRadialGradient(px, pz, 0, px, pz, pr);
    // A soft core with a long smooth tail (close to a squared falloff), so a pool has no visible rim.
    grad.addColorStop(0, rgba(1));
    grad.addColorStop(0.2, rgba(0.8));
    grad.addColorStop(0.45, rgba(0.42));
    grad.addColorStop(0.7, rgba(0.14));
    grad.addColorStop(1, rgba(0));
    g.fillStyle = grad;
    if (L.sx || L.sz) {
      // Stretched pools (a fridge row, a neon tube) are drawn with a scaled context.
      g.save();
      g.translate(px, pz); g.scale(L.sx ?? 1, L.sz ?? 1); g.translate(-px, -pz);
      g.fillRect(px - pr, pz - pr, pr * 2, pr * 2);
      g.restore();
    } else g.fillRect(px - pr, pz - pr, pr * 2, pr * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  POOL.uPoolMap.value = tex;
  return tex;
}

const VERT_HEAD = /* glsl */ `
varying vec3 vPoolW;
`;
const VERT_BODY = /* glsl */ `
{
  vec4 pw = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    pw = instanceMatrix * pw;
  #endif
  vPoolW = ( modelMatrix * pw ).xyz;
}
`;
const FRAG_HEAD = /* glsl */ `
varying vec3 vPoolW;
uniform sampler2D uPoolMap;
uniform vec4 uPoolBox;
uniform float uPoolGain;
uniform float uPoolAdd;
uniform vec4 uDynPos[${MAX_DYN}];
uniform vec3 uDynCol[${MAX_DYN}];
`;
const FRAG_BODY = /* glsl */ `
{
  vec3 nW = inverseTransformDirection( normal, viewMatrix );
  // Static pools: lamps hang near 3.2 m, so surfaces above them get none; floors get the most.
  vec3 pool = texture2D( uPoolMap, ( vPoolW.xz - uPoolBox.xy ) * uPoolBox.zw ).rgb * uPoolGain;
  float facing = 0.5 + 0.5 * max( nW.y, 0.0 );
  pool *= facing * clamp( 1.0 - ( vPoolW.y - 3.0 ) * 0.9, 0.0, 1.0 );
  // 4x4 ordered (Bayer) dither in screen space, +-9% of the pool's own light. The palette snap turns a
  // smooth pool into hard concentric rings; the dither stipples each ring edge instead (the kit's look).
  // Multiplicative, so unlit floor gets no noise.
  {
    // Recursive Bayer: a 2x2 pattern nested in a 2x2 pattern gives the 4x4 matrix, values 0..15/16.
    vec2 a = floor( gl_FragCoord.xy );
    vec2 h = floor( a * 0.5 );
    float b2 = fract( a.x * 0.5 + a.y * a.y * 0.75 );
    float b2h = fract( h.x * 0.5 + h.y * h.y * 0.75 );
    float bayer = b2h * 0.25 + b2;
    pool *= 1.0 + ( bayer - 0.47 ) * 0.18;
  }
  // State lights: a few moving colours (gate, station sockets), radius in .w.
  for ( int i = 0; i < ${MAX_DYN}; i++ ) {
    // Lights that are off are skipped (the same branch for every pixel, so it is cheap on the GPU).
    if ( uDynCol[ i ].r + uDynCol[ i ].g + uDynCol[ i ].b <= 0.0 ) continue;
    vec3 L = uDynPos[ i ].xyz - vPoolW;
    float f = max( 0.0, 1.0 - dot( L, L ) / ( uDynPos[ i ].w * uDynPos[ i ].w ) );
    float ndl = 0.35 + 0.65 * max( 0.0, dot( nW, normalize( L ) ) );
    pool += uDynCol[ i ] * ( f * f * ndl );
  }
  // Most of the pool is real light (it scales with the surface colour). A small share is added on top for
  // surfaces facing up near the floor, like the bounce and haze under a lamp, so a pool still glows warm on
  // the dark floor instead of vanishing into it (round 3: "additive soft pools").
  float low = clamp( 1.0 - vPoolW.y * 1.5, 0.0, 1.0 ) * max( nW.y, 0.0 );
  reflectedLight.directDiffuse += diffuseColor.rgb * pool + pool * uPoolAdd * low;
}
`;

/** Adds the pool light to a Lambert or Phong material (in place) and returns it. */
function poolLit(mat) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, POOL);
    shader.vertexShader = VERT_HEAD + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_BODY);
    shader.fragmentShader = FRAG_HEAD + shader.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + FRAG_BODY);
  };
  mat.customProgramCacheKey = () => 'poolLit';
  return mat;
}

/** Shorthands used across the look. */
export const lambert = (opts) => poolLit(new THREE.MeshLambertMaterial(opts));
export const phong = (opts) => poolLit(new THREE.MeshPhongMaterial(opts));
