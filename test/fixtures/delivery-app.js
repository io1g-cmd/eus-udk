// EUS/test/fixtures/delivery-app.js — 40-line fixture: delivery tracker using kernel.use('map') + kernel.view('map').
// Never heard of any game; uses only EUS map@1.1 as a system component.
container.style.cssText = "position:relative;width:100%;height:100%;display:grid;grid-template-rows:auto 1fr;background:#0b1320;color:#eef4fc;font:14px system-ui";
container.innerHTML = `<div style="padding:10px 14px;display:flex;gap:10px;align-items:center;background:#101c31;border-bottom:1px solid rgba(255,255,255,.1)">
  <b>Delivery Tracker</b><span data-status style="color:#8ee4c8;font-size:13px">Locating…</span></div><div data-map style="position:relative;width:100%;height:100%"></div>`;
const statusEl = container.querySelector("[data-status]");
const mapBox = container.querySelector("[data-map]");

(async () => {
  const mapSvc = await kernel.use("map", { v: 1 });
  const [fromHits, toHits] = await Promise.all([
    mapSvc.geocode({ q: "Tokyo", limit: 1 }),
    mapSvc.geocode({ q: "Osaka", limit: 1 }),
  ]);
  const from = fromHits[0] || { lat: 35.676, lng: 139.65, label: "Tokyo" };
  const to = toHits[0] || { lat: 34.693, lng: 135.502, label: "Osaka" };
  const rt = await mapSvc.route({ from, to, steps: 24 });
  statusEl.textContent = `${from.label} → ${to.label} · ${rt.km} km (via ${mapSvc.provider})`;

  const view = await kernel.view(mapBox, {
    role: "map", v: 1,
    props: { center: { lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2 }, zoom: 5 },
  });
  view.on("ready", () => {
    view.send("setMarkers", {
      markers: [
        { id: "pickup", lat: from.lat, lng: from.lng, label: from.label, colour: "#38d9a9" },
        { id: "dropoff", lat: to.lat, lng: to.lng, label: to.label, colour: "#ff922b" },
      ],
    });
    view.send("setLines", { lines: [{ id: "delivery", points: rt.points, colour: "#4dabf7" }] });
    view.send("fit", { points: [from, to] });
    window.__deliveryFixture = { ok: true, from: from.label, to: to.label, km: rt.km, provider: mapSvc.provider, viewProvider: view.provider };
  });
  mapSvc.release();
})().catch((e) => {
  statusEl.textContent = "Error: " + String((e && e.message) || e);
  window.__deliveryFixture = { ok: false, error: String((e && e.message) || e) };
});
