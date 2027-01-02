// EUS/test/fixtures/globe-3d-app.js — 38-line fixture: loads /hub/map as a shared module
// (kernel.module('map', { v: 1 })) and draws its OWN custom 3D mesh into the shared globe scene.
container.style.cssText = "position:relative;width:100%;height:100%;background:#040812;overflow:hidden";
container.innerHTML = `<div data-gl style="position:absolute;inset:0"></div>
  <div data-hud style="position:absolute;left:12px;top:12px;z-index:4;padding:6px 10px;border-radius:10px;background:rgba(10,18,32,.85);color:#ffd588;font:600 13px system-ui">Loading shared globe…</div>`;
const glEl = container.querySelector("[data-gl]");
const hud = container.querySelector("[data-hud]");

(async () => {
  const mapMod = await kernel.module("map", { v: 1 });
  const eng = await mapMod.open({ kernel });
  const { THREE, MapRig, createGlobe } = eng;
  const globe = createGlobe();
  globe.mount(glEl, { fov: 55 });
  const rig = new MapRig({ lng: 114.17, lat: 22.3, dist: 3.5e6 });
  globe.setCamera(rig);

  // Draw our OWN custom 3D object (a glowing golden octahedron beacon above Hong Kong) directly into globe.scene!
  const beacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(4.5, 0),
    new THREE.MeshBasicMaterial({ color: 0xffc83d, wireframe: false }),
  );
  beacon.name = "custom-3d-beacon";
  const [bx, by, bz] = globe.posVec3(114.17, 22.3, 450000);
  beacon.position.set(bx, by, bz);
  globe.addObject(beacon);
  globe.render();

  const found = !!globe.scene?.getObjectByName("custom-3d-beacon");
  hud.textContent = `Shared globe ${eng.version} · custom 3D mesh in scene: ${found}`;
  window.__globe3dFixture = { ok: found, version: eng.version, meshName: beacon.name, webgl: globe.webgl };
})().catch((e) => {
  hud.textContent = "Error: " + String((e && e.message) || e);
  window.__globe3dFixture = { ok: false, error: String((e && e.message) || e) };
});
