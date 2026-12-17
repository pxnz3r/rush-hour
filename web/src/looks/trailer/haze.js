// Haze: light shafts under the ceiling lights and dust motes drifting in them.
// Shafts are open cones drawn additively. Brightness falls off toward the cone's silhouette
// (facing ratio), along its length and near the floor, and is broken up by slow seeded noise,
// so it reads as lit air rather than a plastic cone. One merged mesh = one draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './util.js';

export function createHaze(shafts, { motes = 700, bounds = [[-14, 14], [0.2, 5], [-9.5, 9.5]] } = {}) {
  const geos = shafts.map((s) => {
    const g = new THREE.CylinderGeometry(0.12, s.r, s.len, 28, 6, true);
    g.translate(0, -s.len / 2, 0);   // apex at the light, opening downward
    const n = g.attributes.position.count;
    const axial = new Float32Array(n), color = new Float32Array(n * 3);
    const c = new THREE.Color(s.color).multiplyScalar(s.k);
    for (let i = 0; i < n; i++) {
      axial[i] = -g.attributes.position.getY(i) / s.len;
      color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
    }
    g.setAttribute('aAxial', new THREE.BufferAttribute(axial, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    g.translate(...s.pos);
    return g;
  });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1.8 } },
    vertexShader: /* glsl */ `
      attribute float aAxial; attribute vec3 aColor;
      varying float vAxial; varying vec3 vColor, vN, vV, vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vAxial = aAxial; vColor = aColor;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength;
      varying float vAxial; varying vec3 vColor, vN, vV, vW;
      float h(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n3(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      void main() {
        vec3 V = normalize(vV);
        float facing = abs(dot(normalize(vN), V));          // 1 through the middle of the cone, 0 at its edge
        float body = pow(facing, 2.2);
        float along = (1.0 - vAxial) * smoothstep(0.0, 0.08, vAxial);   // bright under the lamp, fades to the floor
        float floorFade = smoothstep(0.0, 0.9, vW.y);
        float drift = n3(vW * 1.3 + vec3(0.0, -uTime * 0.12, uTime * 0.05)) * 0.6 + n3(vW * 3.1 - uTime * 0.07) * 0.4;
        float a = body * along * floorFade * (0.55 + 0.9 * drift) * uStrength;
        // fade where the camera is inside or right next to the cone, so it never fills the frame
        a *= smoothstep(0.4, 2.0, length(vV));
        gl_FragColor = vec4(vColor * a, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;

  // Dust motes: seeded positions, deterministic drift from t only. Brighter inside shafts.
  const R = rng(4242);
  const pos = new Float32Array(motes * 3), seed = new Float32Array(motes);
  for (let i = 0; i < motes; i++) {
    const s = shafts[Math.floor(R() * Math.min(shafts.length, 6))];
    const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * s.r * 0.8, y = s.pos[1] - R() * s.len * 0.9;
    pos[i * 3] = s.pos[0] + Math.cos(a) * rr;
    pos[i * 3 + 1] = Math.max(bounds[1][0], y);
    pos[i * 3 + 2] = s.pos[2] + Math.sin(a) * rr;
    seed[i] = R();
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const pmat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime, uScale; varying float vA;
      void main() {
        vec3 p = position;
        float s = aSeed * 6.283;
        p += vec3(sin(uTime * 0.21 + s) * 0.25, sin(uTime * 0.13 + s * 2.0) * 0.15 - fract(uTime * 0.01 + aSeed) * 0.3, cos(uTime * 0.17 + s) * 0.25);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uScale * (0.006 + 0.01 * aSeed) / -mv.z;
        vA = (0.4 + 0.6 * fract(aSeed * 13.7)) * smoothstep(0.3, 1.5, -mv.z);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * a * vA * 0.9, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(pg, pmat);
  points.frustumCulled = false;

  return {
    mesh, points,
    update(t, viewportH) { mat.uniforms.uTime.value = t; pmat.uniforms.uTime.value = t; pmat.uniforms.uScale.value = viewportH; },
  };
}
