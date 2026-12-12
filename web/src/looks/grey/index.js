// The grey placeholder look: plain boxes from layout.js. Kept as the simplest example of the look
// interface (see looks/README.md) and as a debug view (?look=grey).
import * as THREE from 'three';

export async function createLook({ renderer, layout }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14171b);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  const target = new THREE.Vector3();

  function setCamera(pos, look, fov) {
    camera.position.set(...pos);
    target.set(...look);
    if (fov) camera.fov = fov;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  }
  setCamera([0, 18, 22], [0, 0, 0], 45);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x333840, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(8, 16, 10);
  scene.add(sun);

  const grey = (c = 0x8a9097) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 });
  function box(spec, color) {
    const [w, h, d] = spec.size;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), grey(color));
    mesh.position.set(spec.pos[0], spec.pos[1] + h / 2, spec.pos[2]);
    scene.add(mesh);
    return mesh;
  }

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(...layout.floor.size), grey(0x3a3f45));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  box(layout.paymentGate, 0x6d7379);
  box(layout.dispatchDock, 0x6d7379);
  box(layout.entrance, 0x6d7379);
  const benchMeshes = layout.benches.map((b) => box(b, 0x8a9097));

  // Shelves are created when the product names arrive.
  let shelfMeshes = [];
  let builtFor = '';
  function buildShelves(products) {
    for (const s of shelfMeshes) scene.remove(s.mesh);
    shelfMeshes = products.slice(0, layout.shelves.length).map((p, i) => {
      const spec = layout.shelves[i];
      return { mesh: box(spec, 0x8a9097), name: p.name, spec };
    });
  }

  const markerGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const waitPool = Array.from({ length: layout.waitLine.maxVisible }, () => {
    const m = new THREE.Mesh(markerGeo, grey(0xb0a070));
    m.visible = false; scene.add(m); return m;
  });

  return {
    scene,
    camera,
    setCamera,
    resize(w, h) { camera.aspect = w / h; camera.updateProjectionMatrix(); },
    // Colours only show status; nothing is decided here.
    update(state) {
      const key = state.products.map((p) => p.name).join(',');
      if (key !== builtFor) { builtFor = key; buildShelves(state.products); }
      for (const s of shelfMeshes) {
        const p = state.products.find((q) => q.name === s.name);
        if (!p) continue;
        const ratio = p.initial > 0 ? Math.max(0.05, p.available / p.initial) : 1;
        s.mesh.scale.y = ratio;
        s.mesh.position.y = (s.spec.size[1] * ratio) / 2;
        s.mesh.material.color.setHex(p.lockHolder ? 0xd0a040 : 0x8a9097);
      }
      benchMeshes.forEach((m, i) => m.material.color.setHex(i < state.stations.busyCount ? 0x4a9a6a : 0x8a9097));
      const w = layout.waitLine;
      waitPool.forEach((m, i) => {
        m.visible = i < state.waitQueue;
        m.position.set(w.start[0] + w.dir[0] * w.step * i, 0.25, w.start[2] + w.dir[2] * w.step * i);
      });
    },
    render() { renderer.render(scene, camera); },
  };
}
