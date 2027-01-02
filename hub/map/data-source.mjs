/* hub/map/data-source.mjs — a source that is plain data, not a program: a signed JSON node in Hub. Its version is settled there like any
 * other (votes, talk, round tables on its path), and whoever wins is what the Earth shows.
 *   { name, by?, layers?: [{ id, name, kind?, max, by?, names?, url: 'https://…/{z}/{x}/{y}' }], places?: [...] | 'https://…', names?: [{ id, root }] }
 * places: [{ id?, label, lat, lng, kind? }] or GeoJSON. An address is fetched only once the person turned the source on. */
const KIND = { country: 'country', state: 'region', city: 'city', town: 'town', village: 'town' };
export function placesOf(j) {
  const l = Array.isArray(j) ? j : j && j.type === 'FeatureCollection' ? (j.features || []).map((f) => { const g = f.geometry || {}, p = f.properties || {}, c = g.type === 'Point' ? g.coordinates : null; return c ? { id: f.id != null ? f.id : p.id, label: p.name || p.title, lng: c[0], lat: c[1], kind: p.kind || p.place } : null; }) : (j && j.places) || [];
  return (Array.isArray(l) ? l : []).slice(0, 20000).map((x) => x && ({ id: x.id, label: String(x.label || x.name || '').slice(0, 100), lat: +x.lat, lng: +x.lng, kind: KIND[x.kind] || x.kind || 'landmark' })).filter((x) => x && x.label && Math.abs(x.lat) <= 90 && Math.abs(x.lng) <= 180);
}
export function dataSource(doc) {
  let all = null; const get = async (u) => { const r = await fetch(u, { credentials: 'omit' }); if (!r.ok) throw new Error('the address answered ' + r.status); return r; };
  const places = async () => all || (all = placesOf(typeof doc.places === 'string' ? await (await get(doc.places)).json() : doc.type ? doc : doc.places || []));
  const api = {
    info: async () => ({ name: doc.name, by: doc.by, sees: /https?:/.test(JSON.stringify([doc.layers, typeof doc.places === 'string' ? doc.places : ''])) ? 1 : 0, layers: (doc.layers || []).filter((l) => /^https:/.test(l.url || '')).map(({ url, ...l }) => l), names: doc.names || [], features: !!(doc.places || doc.type), search: !!(doc.places || doc.type) }),
    tile: async (p) => { const l = doc.layers.find((x) => x.id === p.layer), r = await get(l.url.replace('{z}', p.z).replace('{x}', p.x).replace('{y}', p.y)); return { mime: r.headers.get('content-type') || 'image/png', bytes: new Uint8Array(await r.arrayBuffer()) }; },
    features: async ({ bounds: b, limit = 80 }) => (await places()).filter((x) => x.lat >= b.south && x.lat <= b.north && (b.west <= b.east ? x.lng >= b.west && x.lng <= b.east : x.lng >= b.west || x.lng <= b.east)).slice(0, limit),
    search: async ({ q, limit = 6 }) => { const k = String(q).toLowerCase(); return (await places()).filter((x) => x.label.toLowerCase().includes(k)).slice(0, limit); },
  };
  return { call: (m, p) => api[m](p || {}), release() {} };
}
