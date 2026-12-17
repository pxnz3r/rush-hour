// The wet store floor: dark painted concrete (Poly Haven, CC0) with a puddle mask, and a planar mirror
// reflection of the whole store. Puddles get near-zero roughness and a sharp mirror; the wet film around
// them gets a mip-blurred, weaker reflection. Mechanism follows px-3d precipitation-surfaces (puddle mask
// drives roughness, normal and reflection together) and three's Reflector (oblique clip-plane mirror camera).
import * as THREE from 'three';

const NOISE = /* glsl */ `
float fhash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fhash(i), fhash(i + vec2(1, 0)), u.x), mix(fhash(i + vec2(0, 1)), fhash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }
// 1 inside a puddle, 0 on drier concrete. World-space, so it never swims with the camera.
float puddleMask(vec2 xz) {
  float n = fbm(xz * 0.32) * 0.75 + fbm(xz * 1.7) * 0.25;
  return smoothstep(uPuddleCut, uPuddleCut + 0.035, n);
}`;

export function createFloor({ size, textures }) {
  const [w, d] = size;
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  // UVs in metres / 2.5 so the concrete grain has a believable scale.
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 2.5, uv.getY(i) * d / 2.5);
  const map = textures?.map ?? null;
  const normalMap = textures?.normal ?? null;
  const roughnessMap = textures?.rough ?? null;
  for (const t of [map, normalMap, roughnessMap]) {
    if (!t) continue;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }

  const mat = new THREE.MeshStandardMaterial({
    map, normalMap, roughnessMap,
    color: new THREE.Color(0.55, 0.55, 0.6), roughness: 1.0, metalness: 0.0, envMapIntensity: 0.35,
    normalScale: new THREE.Vector2(0.8, 0.8),
  });
  const uniforms = {
    tReflect: { value: null },
    uTexMatrix: { value: new THREE.Matrix4() },
    uPuddleCut: { value: 0.52 },
    uReflect: { value: 1.0 },     // overall reflection strength
    uWetFilm: { value: 0.35 },    // reflection strength outside puddles
    uLodMax: { value: 6.0 },
    uDebug: { value: 0 },         // 1 = puddle mask, 2 = reflection only
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tReflect; uniform mat4 uTexMatrix; uniform float uPuddleCut, uReflect, uWetFilm, uLodMax; uniform int uDebug;
varying vec3 vWorldP;
${NOISE}`)
      // Wet concrete is darker; puddles are darker still (light passes into the water film).
      .replace('#include <map_fragment>', `#include <map_fragment>
float puddle = puddleMask(vWorldP.xz);
diffuseColor.rgb *= mix(0.62, 0.38, puddle);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor * 0.55, 0.035, puddle);`)
      // Water fills the concrete pores: the puddle surface is flat, so drop the normal map there.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(mix(normal, nonPerturbedNormal, puddle * 0.92));
#ifdef USE_NORMALMAP
vec2 distort = mapN.xy * (1.0 - puddle) * 0.045;
#else
vec2 distort = vec2(0.0);
#endif`)
      .replace('#include <opaque_fragment>', `
vec4 rc = uTexMatrix * vec4(vWorldP, 1.0);
vec2 ruv = rc.xy / rc.w + distort;
float lod = mix(uLodMax, 0.0, puddle) * smoothstep(0.0, 0.3, roughnessFactor + 0.05);
vec3 refl = textureLod(tReflect, ruv, lod).rgb;
float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);    // water F0 = 0.02
float amount = fres * mix(uWetFilm, 1.0, puddle) * uReflect;
outgoingLight += refl * amount;
if (uDebug == 1) outgoingLight = vec3(puddle);
if (uDebug == 2) outgoingLight = refl * amount;
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'trailer-wet-floor';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'wet-floor';

  // --- Mirror camera (ported from three/examples/jsm/objects/Reflector.js, floor plane y = 0) ---
  const reflCam = new THREE.PerspectiveCamera();
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  uniforms.tReflect.value = rt.texture;
  const normal = new THREE.Vector3(0, 1, 0);
  const planePos = new THREE.Vector3(0, 0, 0);
  const camPos = new THREE.Vector3(), view = new THREE.Vector3(), target = new THREE.Vector3(), look = new THREE.Vector3();
  const rot = new THREE.Matrix4(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();

  function setSize(W, H) { rt.setSize(Math.max(2, Math.round(W)), Math.max(2, Math.round(H))); }

  // Renders the store mirrored in the floor plane into rt. hide: objects that should not reflect.
  function renderReflection(renderer, scene, camera, { hide = [], layerMask = null } = {}) {
    camPos.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(planePos, camPos);
    if (view.dot(normal) > 0) return;
    view.reflect(normal).negate().add(planePos);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(camPos);
    target.subVectors(planePos, look).reflect(normal).negate().add(planePos);
    reflCam.position.copy(view);
    reflCam.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
    reflCam.lookAt(target);
    reflCam.far = camera.far;
    reflCam.updateMatrixWorld();
    reflCam.projectionMatrix.copy(camera.projectionMatrix);
    // Texture matrix: world position -> reflection texture uv.
    const tm = uniforms.uTexMatrix.value;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    tm.multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
    // Oblique near plane = the floor, so nothing below the floor leaks into the mirror.
    plane.setFromNormalAndCoplanarPoint(normal, planePos).applyMatrix4(reflCam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = reflCam.projectionMatrix.elements;
    q.x = (Math.sign(clip.x) + pm[8]) / pm[0];
    q.y = (Math.sign(clip.y) + pm[9]) / pm[5];
    q.z = -1.0;
    q.w = (1.0 + pm[10]) / pm[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    pm[2] = clip.x; pm[6] = clip.y; pm[10] = clip.z + 1.0; pm[14] = clip.w;
    reflCam.projectionMatrixInverse.copy(reflCam.projectionMatrix).invert();
    reflCam.layers.mask = layerMask ?? camera.layers.mask;

    mesh.visible = false;
    for (const o of hide) o.visible = false;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, reflCam);
    renderer.setRenderTarget(prevTarget);
    for (const o of hide) o.visible = true;
    mesh.visible = true;
  }

  return { mesh, uniforms, setSize, renderReflection, rt };
}
