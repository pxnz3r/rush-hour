// Look B "trailer": an eye-level, lens-driven night supermarket. Wet floor mirror, neon that lights
// the scene, haze shafts, rain windows on a blurred city, filmic post (pipeline in post.js).
// Display only: every visible quantity comes from the state; beats come from state.recentEvents.
import * as THREE from 'three';
import { loadAssets } from './assets.js';
import { createStore, SMALL } from './store.js';
import { createFloor } from './floor.js';
import { createHaze } from './haze.js';
import { createWindow } from './window.js';
import { createPeople } from './people.js';
import { Pipeline, TIERS } from './post.js';

// Lens -> vertical field of view on a 16:9 full-frame-equivalent sensor (24 mm tall).
const vfov = (mm) => THREE.MathUtils.radToDeg(2 * Math.atan(12 / mm));

export async function createLook({ renderer, layout, params }) {
  const urlQuality = params?.get?.('quality');
  let quality = TIERS[urlQuality] ? urlQuality : 'medium';
  const assets = await loadAssets();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010103);
  scene.fog = new THREE.FogExp2(0x05060c, 0.028);

  const camera = new THREE.PerspectiveCamera(vfov(24), 16 / 9, 0.1, 80);
  camera.layers.enable(SMALL);

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const store = createStore({ layout, assets, quality });
  scene.add(store.group);
  const floor = createFloor({ size: layout.floor.size, textures: assets.floor });
  scene.add(floor.mesh);
  const win = createWindow(store.window, assets.city);
  scene.add(win.mesh);
  const haze = createHaze(store.shafts);
  scene.add(haze.mesh, haze.points);
  const people = createPeople({ gltf: assets.mannequin, layout, maxCustomers: quality === 'low' ? 8 : 14 });
  scene.add(people.group);

  // Environment: one capture of the lit store itself (neon included) so metal and gloss reflect
  // the room's own colours instead of a generic studio HDRI.
  const pmrem = new THREE.PMREMGenerator(renderer);
  haze.mesh.visible = haze.points.visible = false;
  scene.environment = pmrem.fromScene(scene, 0.04, 0.1, 40, { position: new THREE.Vector3(0, 2.0, 2) }).texture;
  haze.mesh.visible = haze.points.visible = true;
  pmrem.dispose();

  const post = new Pipeline(renderer, scene, camera);
  post.setQuality(quality);

  // --- Camera: the default live view is B01's hero wide with a small seeded handheld drift. ---
  const camPos = new THREE.Vector3(-13.2, 1.55, 8.6), camTarget = new THREE.Vector3(2, 1.1, -3.5);
  let handheld = true;
  function setCamera(pos, target, fov) {
    camPos.fromArray(pos); camTarget.fromArray(target);
    if (fov) camera.fov = fov;
    camera.updateProjectionMatrix();
    handheld = false;
    applyCamera(0);
  }
  function applyCamera(t) {
    camera.position.copy(camPos);
    if (handheld) {
      camera.position.x += Math.sin(t * 0.37) * 0.04 + Math.sin(t * 1.1) * 0.01;
      camera.position.y += Math.sin(t * 0.53 + 1) * 0.025;
    }
    camera.lookAt(camTarget);
    camera.updateMatrixWorld();
  }

  // --- Params: shots set lens effects; quality switches the tier. ---
  function setParams(p = {}) {
    if (p.quality && TIERS[p.quality] && p.quality !== quality) {
      quality = p.quality;
      post.setQuality(quality);
      store.lights.pack.castShadow = quality === 'high';
      store.lights.aisle.castShadow = quality !== 'low';
      sizeReflection();
    }
    for (const k of Object.keys(post.params)) if (p[k] !== undefined) post.params[k] = p[k];
    if (p.handheld !== undefined) handheld = !!p.handheld;
    if (p.debugFloor !== undefined) floor.uniforms.uDebug.value = p.debugFloor;
  }
  const REFL = { high: 0.5, medium: 0.4, low: 0.25 };
  function sizeReflection() { floor.setSize((post.W || 2) * REFL[quality], (post.H || 2) * REFL[quality]); }

  let viewH = 1080;
  function resize(w, h) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.setSize(w, h);
    viewH = h;
    sizeReflection();
  }

  let lastT = 0;
  function update(state, t) {
    lastT = t;
    store.update(state, t);
    people.update(state, t);
    haze.update(t, viewH * Math.min(devicePixelRatio, 2) * post.tier.scale);
    win.update(t);
    applyCamera(t);
  }

  function render() {
    renderer.shadowMap.needsUpdate = true;
    // Mirror pass first: small props only reflect on the high tier; haze never (it is view-dependent).
    const mask = quality === 'high' ? camera.layers.mask : 1;
    floor.renderReflection(renderer, scene, camera, { hide: [haze.mesh, haze.points], layerMask: mask });
    post.render({ t: lastT, hideForAO: [haze.mesh, haze.points, win.mesh, ...store.hideInAO] });
  }

  applyCamera(0);
  return { scene, camera, setCamera, setParams, resize, update, render };
}
