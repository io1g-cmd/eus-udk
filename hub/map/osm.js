// hub/map/osm.js — open map services on the internet, as one source among others for the Map (role mapsource@1).
// The Map itself never goes online: it asks whoever offers this role, draws what it gets on its own ground, and is
// whole without it. Remove this program and nothing else changes; write your own with the same five methods and it
// stands beside this one. Pictures: Esri (the OpenStreetMap tile servers refuse programs that cannot name their site). Search: Photon. Ways: OSRM. All keyless, all by OSM data.
const LAYERS = [
  { id: "street", name: "Streets", kind: "street", max: 19, by: "Esri, HERE, Garmin · © OpenStreetMap", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}" },
  { id: "satellite", name: "Satellite", kind: "satellite", max: 18, by: "Esri, Maxar, Earthstar Geographics", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" },
];
const PHOTON = "https://photon.komoot.io/";
const WAYS = { car: "https://routing.openstreetmap.de/routed-car/route/v1/driving/", foot: "https://routing.openstreetmap.de/routed-foot/route/v1/foot/", bike: "https://routing.openstreetmap.de/routed-bike/route/v1/bike/" };
const KINDS = { food: ["amenity:restaurant", "restaurant"], cafe: ["amenity:cafe", "cafe"], hotel: ["tourism:hotel", "hotel"], shop: ["shop", "shop"], fuel: ["amenity:fuel", "fuel"], health: ["amenity:pharmacy", "pharmacy"], transit: ["railway:station", "station"], sight: ["tourism:attraction", "attraction"] };

const num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error("out of range"); return n; };
const pt = (p) => ({ lat: num(p && p.lat, -90, 90), lng: num(p && p.lng, -180, 180) });
async function get(url, ms) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms || 12000);
  try { const r = await fetch(url, { signal: c.signal, credentials: "omit" }); if (!r.ok) throw new Error("the service answered " + r.status); return r; } finally { clearTimeout(t); }
}
const place = (f) => {
  const p = f.properties || {}, [lng, lat] = f.geometry.coordinates, road = [p.street, p.housenumber].filter(Boolean).join(" ");
  const sub = [...new Set([p.name ? road : "", p.district, p.city, p.state, p.country].filter((x) => x && x !== p.name))].slice(0, 3).join(", ");
  return { label: p.name || road || sub, sub, lat, lng, kind: p.osm_value || p.type || "place", id: "osm-" + (p.osm_type || "") + (p.osm_id || ""), box: p.extent ? { west: p.extent[0], north: p.extent[1], east: p.extent[2], south: p.extent[3] } : null };
};
const lang = (l) => { const s = String(l || "").slice(0, 2).toLowerCase(); return ["en", "de", "fr"].includes(s) ? "&lang=" + s : ""; };

const api = {
  info: async () => ({ name: "OpenStreetMap", by: "OpenStreetMap contributors", layers: LAYERS.map(({ url, ...l }) => l), search: true, reverse: true, kinds: Object.keys(KINDS), route: Object.keys(WAYS), sees: "What you search for, and which part of the map you look at." }),
  async tile(p) {
    const l = LAYERS.find((x) => x.id === (p && p.layer)) || LAYERS[0], z = num(p.z, 0, l.max) | 0, n = 2 ** z;
    const r = await get(l.url.replace("{z}", z).replace("{x}", num(p.x, 0, n - 1) | 0).replace("{y}", num(p.y, 0, n - 1) | 0), 15000);
    return { mime: r.headers.get("content-type") || "image/png", bytes: new Uint8Array(await r.arrayBuffer()) };
  },
  async search(p) {
    const k = KINDS[p && p.kind], q = k ? k[1] : String((p && p.q) || "").trim().slice(0, 200);
    if (!q) return [];
    const near = p.near ? pt(p.near) : null, b = k && p.box ? [num(p.box.west, -180, 180), num(p.box.south, -90, 90), num(p.box.east, -180, 180), num(p.box.north, -90, 90)].join(",") : "";
    const r = await get(PHOTON + "api/?limit=" + Math.max(1, Math.min(30, p.limit | 0 || 8)) + "&q=" + encodeURIComponent(q) + lang(p.lang) + (near ? `&lat=${near.lat}&lon=${near.lng}` : "") + (k ? "&osm_tag=" + k[0] : "") + (b ? "&bbox=" + b : ""));
    const same = (x) => x.label.toLowerCase().replace(/[^\x20-\x7e]/g, "").trim() === q.toLowerCase() || x.label.split(" ")[0] === q;
    return ((await r.json()).features || []).map(place).filter((x) => x.label).map((x, i) => [k || !same(x) ? 1 : 0, i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  },
  async reverse(p) {
    const a = pt(p), f = ((await (await get(PHOTON + `reverse?lat=${a.lat}&lon=${a.lng}` + lang(p.lang))).json()).features || [])[0];
    return f ? place(f) : null;
  },
  async route(p) {
    const ps = (p && p.points || []).slice(0, 12).map(pt), way = WAYS[p && p.by] || WAYS.car;
    if (ps.length < 2) throw new Error("need two places");
    const j = await (await get(way + ps.map((a) => a.lng + "," + a.lat).join(";") + "?overview=full&geometries=geojson&steps=true", 20000)).json(), r = (j.routes || [])[0];
    if (!r) return null;
    return {
      meters: Math.round(r.distance), seconds: Math.round(r.duration), points: r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
      steps: r.legs.flatMap((l) => l.steps).map((s) => ({ turn: s.maneuver.type, side: s.maneuver.modifier || "", road: s.name || s.ref || "", meters: Math.round(s.distance), lat: s.maneuver.location[1], lng: s.maneuver.location[0] })).slice(0, 300),
    };
  },
};

const me = (kernel && kernel.app && kernel.app.name) || "osm";
kernel.svc(me, api, Object.assign({ _hint: "open map services for the Map: pictures, search, ways" }, Object.fromEntries(Object.keys(api).map((m) => [m, { hint: "mapsource." + m, readOnly: true }]))));
if (typeof container === "object" && container && !(target && target.service)) {
  container.style.cssText = "display:grid;place-items:center;height:100%;padding:24px;box-sizing:border-box;text-align:center;font:15px/1.6 var(--lt-font,system-ui);color:var(--lt-text)";
  container.textContent = "OpenStreetMap · a source for the Map. Choose it in Map › Layers.";
}
return { app: me, role: "mapsource", v: 1 };
