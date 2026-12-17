// Tall rain-streaked windows with the night city out of focus behind them.
// Own shader (not ported): the city is the Poly Haven "shanghai_bund" HDRI (CC0), sampled by view
// direction at a high mip so it reads as bokeh. Two droplet layers on the glass: static beads on a
// jittered grid and drops running down in columns with a thin wet trail. Each drop is a tiny lens:
// its normal bends the view ray and it samples a sharper mip, like real drops on a window at night.
import * as THREE from 'three';

export function createWindow({ x0, x1, y0, y1, z }, city) {
  if (city) {
    city.generateMipmaps = true;
    city.minFilter = THREE.LinearMipmapLinearFilter;
    city.magFilter = THREE.LinearFilter;
    city.needsUpdate = true;
  }
  const geo = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
  const uniforms = {
    tCity: { value: city }, uHasCity: { value: city ? 1 : 0 },
    uTime: { value: 0 }, uYaw: { value: 2.3 }, uPitch: { value: 0.06 },
    uExposure: { value: 0.12 }, uBlur: { value: 3.8 }, uRain: { value: 1.0 },
    uTint: { value: new THREE.Color(0.7, 0.85, 1.15) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tCity; uniform int uHasCity; uniform float uTime, uYaw, uPitch, uExposure, uBlur, uRain; uniform vec3 uTint;
      varying vec3 vW;
      float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec3 cityAt(vec3 d, float lod) {
        if (uHasCity == 0) return vec3(0.02, 0.03, 0.06);
        float c = cos(uYaw), s = sin(uYaw);
        d = vec3(c * d.x - s * d.z, d.y + uPitch, s * d.x + c * d.z);
        d = normalize(d);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
        return textureLod(tCity, uv, lod).rgb;
      }
      // Static beads: one per cell of a jittered grid; returns (offset.xy, mask).
      vec3 beads(vec2 p, float cell) {
        vec2 g = floor(p / cell), f = fract(p / cell) - 0.5;
        float r = hash(g);
        if (r < 0.68) return vec3(0.0);
        vec2 o = (vec2(hash(g + 3.1), hash(g + 7.7)) - 0.5) * 0.6;
        float rad = 0.12 + 0.25 * hash(g + 1.3);
        vec2 d = f - o;
        float m = smoothstep(rad, rad * 0.55, length(d));
        return vec3(d / rad, m);
      }
      // Running drops in columns, each column with its own speed and phase; a wet trail above the drop.
      vec3 runners(vec2 p, float t) {
        float colW = 0.11;
        float cx = floor(p.x / colW);
        float sp = 0.25 + 0.6 * hash(vec2(cx, 9.0));
        if (hash(vec2(cx, 2.0)) < 0.35) return vec3(0.0);
        float y = p.y * 0.35 + t * sp + hash(vec2(cx, 4.0)) * 10.0;
        float cyc = fract(y);
        float lx = fract(p.x / colW) - 0.5 + sin(p.y * 7.0 + cx) * 0.08;
        // drop head near the bottom of each cycle
        vec2 d = vec2(lx * colW, (cyc - 0.15) * 2.8) / 0.03;
        d.y *= 0.8;
        float head = smoothstep(1.0, 0.6, length(d));
        float trail = smoothstep(0.12, 0.0, abs(lx)) * smoothstep(0.15, 0.9, cyc) * (1.0 - cyc) * 0.6;
        // tiny beads left in the trail
        float tb = smoothstep(0.3, 0.1, length(vec2(lx * 4.0, fract(p.y * 9.0 + cx) - 0.5))) * step(0.15, cyc) * 0.7;
        return vec3(d * 0.12 * head + vec2(lx * 0.6, 0.0) * trail, max(head, max(trail * 0.5, tb * trail * 2.0)));
      }
      void main() {
        vec3 V = normalize(vW - cameraPosition);
        vec2 p = vW.xy;
        vec3 b1 = beads(p, 0.045) * uRain;
        vec3 b2 = beads(p + 17.0, 0.11) * uRain;
        vec3 rn = runners(p, uTime) * uRain;
        float m = clamp(b1.z * 0.8 + b2.z + rn.z, 0.0, 1.0);
        vec2 off = b1.xy * b1.z * 0.04 + b2.xy * b2.z * 0.08 + rn.xy * 0.08;
        // Drops flip and focus the scene behind them, so they sample sharper and offset.
        vec3 dir = normalize(V + vec3(off, 0.0) * 1.8);
        float lod = mix(uBlur, uBlur - 2.6, m);
        vec3 col = cityAt(dir, lod) * uExposure;
        // wet film darkens and cools the clear glass slightly, drops catch a rim of interior light
        col *= mix(0.75, 1.15, m) * uTint;
        float rim = smoothstep(0.6, 1.0, length(b2.xy)) * b2.z + smoothstep(0.6, 1.0, length(b1.xy)) * b1.z * 0.5;
        col += vec3(0.9, 0.5, 1.0) * rim * 0.06;
        // low street glow near the sill, haze glow higher up
        col += vec3(0.25, 0.12, 0.3) * smoothstep(1.5, 0.9, vW.y) * 0.08;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'rain-window';
  return { mesh, uniforms, update(t) { uniforms.uTime.value = t; } };
}
