// Entry point: renderer, data source, look selection, render loop and the window.__cook contract.
// The look (scene, camera, lights, post) lives in src/looks/<name>/index.js and is picked with
// ?look=diorama (default), ?look=trailer or ?look=grey. The interface is in src/looks/README.md.
import * as THREE from 'three';
import { layout } from './layout.js';
import { Bridge, bridgeUrl } from './net/bridge.js';
import { Replay } from './net/replay.js';
import { buildState, emptyState } from './state/world-state.js';
import { createHud } from './debug/hud.js';

const params = new URLSearchParams(location.search);
const replayName = params.get('replay');
const lookName = params.get('look') || 'diorama';

// Vite needs the import paths written out, so each look is listed here.
const LOOKS = {
  diorama: () => import('./looks/diorama/index.js'),
  trailer: () => import('./looks/trailer/index.js'),
  grey: () => import('./looks/grey/index.js'),
};

// --- Renderer ----------------------------------------------------------------------------
const canvas = document.getElementById('view');
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  status = 'webgl context lost';
});
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
// Count draw calls across every pass of a frame (post passes would otherwise reset the counter).
renderer.info.autoReset = false;

let look = null;
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  look?.resize(innerWidth, innerHeight);
}
addEventListener('resize', resize);

// --- Data source: live bridge or recorded replay -----------------------------------------
const source = replayName ? new Replay(replayName) : new Bridge(bridgeUrl());
const hud = createHud();
let status = replayName ? 'replay loading' : 'connecting';
source.on('status', (s) => { status = s; });

let worldT = 0;             // seconds of world time: replay time, or time since start when live
let manualTime = false;     // true once __cook.render(t) was called: then time only moves when asked
let state = emptyState();

// --- Frame loop --------------------------------------------------------------------------
const stats = { drawCalls: 0, triangles: 0, frameMs: 0, look: lookName };
let lastNow = performance.now();

function drawOnce(dt) {
  const t0 = performance.now();
  renderer.info.reset();
  state = buildState(replayName ? source.at(worldT) : source.current());
  look.update(state, worldT, dt);
  look.render();
  stats.drawCalls = renderer.info.render.calls;
  stats.triangles = renderer.info.render.triangles;
  stats.frameMs = performance.now() - t0;
  hud.update(status, state, replayName ? worldT : null);
}

function loop(now) {
  const dt = Math.min((now - lastNow) / 1000, 0.1);
  lastNow = now;
  if (!manualTime) {
    worldT += dt;
    // Replays loop, so the store never sits empty after the recording ends.
    if (replayName && source.loaded && source.duration > 0 && worldT > source.duration) worldT -= source.duration;
  }
  drawOnce(dt);
  requestAnimationFrame(loop);
}

// --- window.__cook: the contract used by the headless render harness ---------------------
const sourceReady = replayName
  ? source.start().catch((e) => { status = 'replay error: ' + e.message; console.error(e); })
  : source.start();

const { promise: lookReady, resolve: lookReadyResolve } = Promise.withResolvers();

const cook = {
  ready: false,
  stats,
  // Set camera, params and time from a shot in cook/shots.json, then draw one frame.
  async shot(shot) {
    await lookReady;
    if (shot.camera) look.setCamera(shot.camera.pos, shot.camera.target, shot.camera.fov);
    if (shot.params && look.setParams) look.setParams(shot.params);
    await cook.render(shot.t ?? worldT);
  },
  // Draw one frame at world time t (seconds). Deterministic: same t, same pixels.
  async render(t) {
    await lookReady;
    manualTime = true;
    const dt = Number.isFinite(t) ? Math.max(0, t - worldT) : 0;
    if (Number.isFinite(t)) worldT = t;
    drawOnce(Math.min(dt, 0.1));
    return stats;
  },
};
window.__cook = cook;

(async () => {
  const load = LOOKS[lookName] || LOOKS.diorama;
  const mod = await load();
  look = await mod.createLook({ renderer, layout, params, THREE });
  window.__look = look; // for debugging in the console
  resize();
  await sourceReady;
  lookReadyResolve();
  requestAnimationFrame((now) => {
    lastNow = now;
    drawOnce(0);                // the first frame is drawn before we say ready
    cook.ready = true;
    requestAnimationFrame(loop);
  });
})().catch((e) => { status = 'look error: ' + e.message; console.error(e); });
