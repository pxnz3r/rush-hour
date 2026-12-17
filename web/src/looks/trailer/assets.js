// Loads the trailer look's files from web/public/assets/trailer/ (all CC0, see assets/CREDITS.md).
// Every loader runs in parallel; a missing file falls back to null so the look still draws.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const BASE = (import.meta.env?.BASE_URL || '/') + 'assets/trailer/';

function ignoreOptionalAsset(label) {
  return (err) => {
    console.warn(`[trailer] optional asset skipped: ${label}`, err?.message || err);
    return null;
  };
}

function tex(loader, path, srgb) {
  return loader.loadAsync(BASE + path).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }).catch(ignoreOptionalAsset(path));
}

const MODELS = ['CashRegister_01', 'WetFloorSign_01', 'cardboard_box_01', 'food_avocado_01', 'hamburger_buns', 'lemon', 'long_life_food'];

export async function loadAssets() {
  const tl = new THREE.TextureLoader();
  const gl = new GLTFLoader();
  const set = (dir) => Promise.all([
    tex(tl, `textures/${dir}/Diffuse.jpg`, true), tex(tl, `textures/${dir}/nor_gl.jpg`), tex(tl, `textures/${dir}/Rough.jpg`),
  ]).then(([map, normal, rough]) => ({ map, normal, rough }));

  const [floor, wall, metal, city, mannequin, ...models] = await Promise.all([
    set('concrete_floor_painted'), set('painted_plaster_wall'), set('metal_plate'),
    new HDRLoader().loadAsync(BASE + 'hdri/shanghai_bund_2k.hdr').catch(ignoreOptionalAsset('hdri/shanghai_bund_2k.hdr')),
    gl.loadAsync(BASE + 'models/mannequin/ual_mannequin.glb').catch(ignoreOptionalAsset('models/mannequin/ual_mannequin.glb')),
    ...MODELS.map((m) => gl.loadAsync(`${BASE}models/${m}/${m}.gltf`).catch(ignoreOptionalAsset(`models/${m}/${m}.gltf`))),
  ]);
  const model = Object.fromEntries(MODELS.map((m, i) => [m, models[i]?.scene || null]));
  return { floor, wall, metal, city, mannequin, model };
}

// First mesh of a glTF scene whose name contains `part` (or the first mesh), with geometry
// baked to the node's world transform, so it can be used in an InstancedMesh.
export function meshPart(root, part = '') {
  if (!root) return null;
  root.updateMatrixWorld(true);
  let found = null;
  root.traverse((o) => { if (!found && o.isMesh && (!part || o.name.includes(part) || o.parent?.name.includes(part))) found = o; });
  if (!found) return null;
  const geo = found.geometry.clone().applyMatrix4(found.matrixWorld);
  geo.computeBoundingBox();
  // Sit the part on y = 0, centred in x/z.
  const b = geo.boundingBox, c = new THREE.Vector3();
  b.getCenter(c);
  geo.translate(-c.x, -b.min.y, -c.z);
  geo.computeBoundingBox();
  return { geometry: geo, material: found.material, height: b.max.y - b.min.y };
}
