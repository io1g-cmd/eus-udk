// packs/osm — an example of a program that puts something on the Earth of EUS (role mapsource@1). It is not part of EUS.
// Any program in Hub with this role stands in the Map's lens beside the others. Every method but info is optional:
//   info     → { name, by, sees?, layers: [{ id, name, kind, max, by, names? }], names?: [{ id, root }], features?, search?, route? }
//   tile     { layer, z, x, y } → { bytes, mime }        pictures of the ground
//   features { bounds, zoom, lang, limit } → [{ id, label, lat, lng, kind, path? }]   things; with a path they open on it
//   search   { q, near, lang, limit } → the same list · route { points, by } → { meters, seconds, points }
// info.names gives whole sets of names signed by people under the program's own path. What has no path is raw stuff: the
// first to sign it makes it a path of the community, and this source is needed a little less.
const LAYERS = [
  { id: "street", name: "Streets", kind: "street", names: true, max: 19, by: "Esri, HERE, Garmin · © OpenStreetMap", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}" },
  { id: "satellite", name: "Satellite", kind: "satellite", max: 18, by: "Esri, Maxar, Earthstar Geographics", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" },
];
const PHOTON = "https://photon.komoot.io/";
const WAYS = { car: "https://routing.openstreetmap.de/routed-car/route/v1/driving/", foot: "https://routing.openstreetmap.de/routed-foot/route/v1/foot/", bike: "https://routing.openstreetmap.de/routed-bike/route/v1/bike/" };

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
  info: async () => ({ name: "OpenStreetMap", by: "OpenStreetMap contributors", layers: LAYERS.map(({ url, ...l }) => l), search: true, features: true, route: true, sees: "What you search for, and which part of the map you look at." }),
  async tile(p) {
    const l = LAYERS.find((x) => x.id === (p && p.layer)) || LAYERS[0], z = num(p.z, 0, l.max) | 0, n = 2 ** z;
    const r = await get(l.url.replace("{z}", z).replace("{x}", num(p.x, 0, n - 1) | 0).replace("{y}", num(p.y, 0, n - 1) | 0), 15000);
    return { mime: r.headers.get("content-type") || "image/png", bytes: new Uint8Array(await r.arrayBuffer()) };
  },
  async search(p) {
    const q = String((p && p.q) || "").trim().slice(0, 200);
    if (!q) return [];
    const near = p.near ? pt(p.near) : null;
    const r = await get(PHOTON + "api/?limit=" + Math.max(1, Math.min(30, p.limit | 0 || 8)) + "&q=" + encodeURIComponent(q) + lang(p.lang) + (near ? `&lat=${near.lat}&lon=${near.lng}` : ""));
    const same = (x) => x.label.toLowerCase().replace(/[^\x20-\x7e]/g, "").trim() === q.toLowerCase() || x.label.split(" ")[0] === q;
    return ((await r.json()).features || []).map(place).filter((x) => x.label).map((x, i) => [!same(x) ? 1 : 0, i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  },
  async features(p) {
    const b = p.bounds, z = Number(p.zoom) || 3, want = z < 4 ? '["place"="country"]' : z < 8 ? '["place"="city"]' : z < 12 ? '["place"~"^(city|town)$"]' : '["name"]["tourism"~"^(attraction|museum|viewpoint)$"]', box = [b.south, b.west, b.north, b.east].map((v) => num(v, -180, 180).toFixed(3)).join(",");
    const j = await (await get("https://overpass-api.de/api/interpreter?data=" + encodeURIComponent("[out:json][timeout:10];node" + want + "(" + box + ");out " + Math.min(80, p.limit | 0 || 60) + ";"), 15000)).json(), l = String(p.lang || "en").toLowerCase(), L = l === "zh-tw" ? ["name:zh-Hant", "name:zh"] : l === "zh-cn" ? ["name:zh-Hans", "name:zh"] : ["name:" + l];
    return (j.elements || []).map((e) => ({ id: "osm-N" + e.id, label: L.map((k) => e.tags[k]).find(Boolean) || e.tags.name, lat: e.lat, lng: e.lon, kind: e.tags.place || "landmark" })).filter((x) => x.label);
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
return { app: me, role: "mapsource", v: 1 };
