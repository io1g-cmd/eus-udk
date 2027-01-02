/* EUS/hub/map.js — Plain Earth Map (standalone app, map@1.1 service, embedded view, & shared module).
 * Zero boot cost: engine.js and Earth data load ONLY on first open or first kernel.use/view/module('map'). */
const MAP_PATH = ["hub", "map"];
const MAP_PKG = ["hub", "map", ".pkg"];
const CONTRACT = {"v":"eus.contract/1","role":"map","major":1,"minor":2,"description":"Plain Earth map engine, community-signed place names, geodetic helpers, and swappable 3D globe view/shared-module interface. Zero permissions required to display the map or read names; writing a name always asks the user.","methods":["distance","bounds","info","geocode","reverse","names","name","suggest","route","elevation","show"],"events":["ready","pick","move","select","hover","press","longpress","view","names"],"view":{"in":["setCenter","setZoom","setPins","setRoute","setRadius","resize","flyTo","setLayer","setMarkers","setLines","setAreas","fit","lockRotation"],"out":["ready","pick","move","select","error","hover","press","longpress","view","names"]},"schemas":{"methods":{"distance":{"readOnly":true,"params":"{ a:{lat,lng}, b:{lat,lng} } | ({from,to})","returns":"{ meters:number, km:number }"},"bounds":{"readOnly":true,"params":"Array<{lat,lng}> | { points:Array<{lat,lng}> } | { center:{lat,lng}, km:number }","returns":"{ south:number, west:number, north:number, east:number }"},"info":{"readOnly":true,"params":"{ lat:number, lng:number, atMs?:number }","returns":"{ role:'map', v:1, minor:1, lat, lng, elev:number, isLand:boolean, biome:string, realm:string, weather:{tempC,precipMmHr,humidity,windKmh,windDirDeg,condition,daylight} }"},"geocode":{"readOnly":true,"params":"{ q:string, layer?:string, lang?:string, limit?:number(<=50) } | string","returns":"Array<{ id, path, kind, at, name, label, rank, layer, standing, source }>"},"reverse":{"readOnly":true,"params":"{ lat:number, lng:number, layer?:string, lang?:string, maxKm?:number(<=500) }","returns":"{ lat, lng, elev, isLand, biome, realm, weather, nearest:{id,label,kind,distM,path}|null }"},"names":{"readOnly":true,"params":"{ bounds:{south,west,north,east}, zoom?:number(1..18), layer?:string, layers?:string[], lang?:string, limit?:number(<=200) }","returns":"{ items:Array<NameRecord>, total:number, tilesRead:number, ms:number }"},"name":{"readOnly":true,"params":"{ id:string, path?:string[], tile?:string, layer?:string }","returns":"{ id, path, record, winner, alternatives:Array, signers:Array, standing:object|null } | null"},"suggest":{"readOnly":false,"requiresWrite":true,"alwaysConfirms":true,"params":"{ id?:string, kind:string, at:{lng,lat}|{line:Array}|{area:Array}, name:Record<string,string>, rank?:number(0..6), layer?:string, from?:number, to?:number, ref?:string, root?:string[] }","returns":"{ ok:boolean, id?:string, path?:string[], tile?:string, hash?:string, why?:string }"},"route":{"readOnly":true,"params":"{ from:{lat,lng}, to:{lat,lng}, via?:Array<{lat,lng}>, steps?:number(<=128) }","returns":"{ kind:'great-circle', meters:number, km:number, points:Array<{lat,lng}> }"},"elevation":{"readOnly":true,"params":"{ points:Array<{lat,lng}>(<=512) } | Array<{lat,lng}>","returns":"{ points:Array<{lat,lng,elev:number,isLand:boolean}> }"},"show":{"readOnly":false,"params":"{ lat?, lng?, zoom?|dist?, az?, pol?, ground?:'earth'|'<source>#<layer>', markers?, lines?, areas?, fit?, from?, to?, by?:'car'|'foot'|'bike' } — drives the open Map window","returns":"{ lat, lng, zoom, dist, az, pol, bounds, base, online, names, grid, saved, mode } | { open:false }"}},"view":{"in":{"setCenter":"{ lat, lng, zoom? }","setZoom":"{ zoom } | number","setPins":"{ pins:Array<{id?,lat,lng,label?,color?}> } | Array","setRoute":"{ points:Array<{lat,lng}> } | Array","setRadius":"{ lat?, lng?, radiusM|km } | number | null","resize":"void","flyTo":"{ lng, lat, zoom?, dist?, az?, pol?, ms? }","setLayer":"{ layer:string, overlays?:Array<{id,root}> } | string","setMarkers":"{ markers:Array<{id,lat,lng,icon?,label?,colour?,color?}>(<=500) } | Array","setLines":"{ lines:Array<{id?,points:Array<{lat,lng}>,colour?,color?,width?}>(<=200) } | Array","setAreas":"{ areas:Array<{id?,points:Array<{lat,lng}>,colour?,color?,fill?}>(<=100) } | Array","fit":"{ points?:Array<{lat,lng}>, bounds?:{south,west,north,east}, pad? }","lockRotation":"{ locked:boolean } | boolean"},"out":{"ready":"{ role:'map', v:1, minor:1, mode:'3d-globe', center:{lat,lng}, zoom, layer }","pick":"{ lat, lng, alt }","move":"{ lat, lng, zoom, dist, bounds }","select":"{ id, lat, lng, label, kind?, path? }","error":"{ code, message }","hover":"{ lat, lng, alt, feature?:object|null }","press":"{ lat, lng, alt, x, y, feature?:object|null }","longpress":"{ lat, lng, alt, x, y, feature?:object|null }","view":"{ phase:'change'|'settled', lat, lng, zoom, dist, az, pol, bounds }","names":"{ layer, count, items:Array<{id,label,kind,lat,lng,rank,path}> }"}}}};

async function readPkgBytes(rel) {
  const clean = String(rel || "").replace(/^\.\//, "").replace(/^\/+/, "");
  const segs = MAP_PKG.concat(clean.split("/").filter(Boolean));
  if (typeof kernel === "object" && kernel && kernel.db && typeof kernel.db.resolve === "function") {
    const bytes = await kernel.db.resolve(segs).catch(() => undefined);
    if (bytes !== undefined) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  if (typeof fetch === "function") {
    const r = await fetch("hub/map/pkg/" + clean).catch(() => null);
    if (r && r.ok) return new Uint8Array(await r.arrayBuffer());
  }
  if (typeof kernel === "object" && kernel && kernel.db && typeof kernel.db.resolve === "function" && typeof kernel.call === "function") {
    await Promise.race([
      kernel.call("net.need", [segs, { bundledMs: 0 }]).catch(() => null),
      new Promise((res) => setTimeout(res, 1500)),
    ]);
    const bytes = await kernel.db.resolve(segs).catch(() => undefined);
    if (bytes !== undefined) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  if (typeof window !== "undefined" && window.LT && typeof window.LT.fetchLocal === "function") {
    const txt = await window.LT.fetchLocal("hub/map/pkg/" + clean).catch(() => null);
    if (txt != null) return new TextEncoder().encode(txt);
  }
  return undefined;
}

async function readPkgText(rel) {
  const b = await readPkgBytes(rel);
  return b ? new TextDecoder().decode(b) : null;
}

// Wire window.fetch for relative data/* requests inside this frame -> lazy .pkg resolver.
// If a host app already owns window.fetch (e.g. a world app with its own .pkg overlay), fall through to origFetch!
if (typeof window !== "undefined" && !window.__eusMapFetchWired && !window.__eusHostOwnsFetch) {
  window.__eusMapFetchWired = true;
  const origFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url ? String(input.url) : "");
    if (url && (url.startsWith("https://map.eus.local/") || (!/^(https?:|data:|blob:)/i.test(url) && (url.startsWith("data/") || url.startsWith("./data/"))))) {
      const rel = url.startsWith("https://map.eus.local/") ? url.slice("https://map.eus.local/".length) : url.replace(/^\.\//, "");
      const bytes = await readPkgBytes(rel);
      if (bytes) {
        const mime = rel.endsWith(".json") ? "application/json; charset=utf-8" : "application/octet-stream";
        return new Response(bytes, { status: 200, headers: { "content-type": mime } });
      }
      if (origFetch && !url.startsWith("https://map.eus.local/")) return origFetch(input, init);
      return new Response("Not found: " + rel, { status: 404 });
    }
    if (origFetch) return origFetch(input, init);
    return Promise.reject(new Error("fetch unavailable: " + url));
  };
}

let __enginePromise = null;
async function loadEngine() {
  if (__enginePromise) return __enginePromise;
  __enginePromise = (async () => {
    const src = await readPkgText("engine.js");
    if (!src) throw new Error("map engine missing: /hub/map/.pkg/engine.js");
    return (new Function(src))();
  })();
  __enginePromise.catch(() => { __enginePromise = null; });
  return __enginePromise;
}

async function loadLangPack(eng, namesStore, langCode) {
  const code = eng.i18n.normalizeLangCode(langCode || eng.i18n.currentLang(typeof LT !== "undefined" ? LT : null));
  if (!code || code === "en") return 0;
  try {
    const txt = await readPkgText("lang/" + code + ".json");
    if (txt) return namesStore.applySeedLanguage(code, JSON.parse(txt));
  } catch {}
  return 0;
}

// Shared module mode: kernel.module("map", { v: 1 })
if (typeof module === "object" && module && typeof exports === "object" && module.exports === exports) {
  async function openSharedMap(opts) {
    const eng = await loadEngine();
    const o = opts && typeof opts === "object" ? opts : {};
    const namesStore = new eng.names.NamesStore(o.kernel || (typeof kernel === "object" ? kernel : null), { root: o.root });
    try {
      const citiesTxt = await readPkgText("cities.json");
      if (citiesTxt) namesStore.loadSeed(JSON.parse(citiesTxt));
    } catch {}
    await loadLangPack(eng, namesStore, o.lang);
    await namesStore.syncRoot().catch(() => {});
    namesStore.watch();
    let envP = null;
    const getEnvAsync = () => envP || (envP = eng.earthData.loadEnv({ fastStart: true }).catch(() => null));
    const svc = eng.createMapService({ kernel: o.kernel || (typeof kernel === "object" ? kernel : null), namesStore, getEnvAsync, LT: typeof LT !== "undefined" ? LT : null });
    return {
      version: eng.version,
      contract: eng.contract,
      THREE: eng.THREE,
      modules: eng.modules,
      MapRig: eng.MapRig,
      dirOf: eng.dirOf,
      placeOf: eng.placeOf,
      mapHands: eng.mapHands,
      geo: eng.geo,
      createEarthEngine: eng.createEarthEngine,
      DrawOrigin: eng.DrawOrigin,
      predictFlyECEF: eng.predictFlyECEF,
      earthData: eng.earthData,
      weather: eng.weather,
      tiles: eng.tiles,
      names: namesStore,
      service: svc,
      ensureLang: (lc) => loadLangPack(eng, namesStore, lc),
      createGlobe: (gOpts) => eng.createGlobe(gOpts),
      mountUI: (el, uiOpts) => eng.mountMapUI(Object.assign({ kernel: o.kernel || (typeof kernel === "object" ? kernel : null), container: el, LT: typeof LT !== "undefined" ? LT : null, namesStore, service: svc, getEnvAsync, ensureLang: (lc) => loadLangPack(eng, namesStore, lc) }, uiOpts)),
    };
  }
  const modApi = {
    version: "1.1.0",
    contract: CONTRACT,
    ready: loadEngine,
    open: openSharedMap,
    distance: async (p) => (await openSharedMap()).service.distance(p),
    bounds: async (p) => (await openSharedMap()).service.bounds(p),
    info: async (p) => (await openSharedMap()).service.info(p),
    geocode: async (p) => (await openSharedMap()).service.geocode(p),
    reverse: async (p) => (await openSharedMap()).service.reverse(p),
    names: async (p) => (await openSharedMap()).service.names(p),
    name: async (p) => (await openSharedMap()).service.name(p),
    suggest: async (p) => (await openSharedMap()).service.suggest(p),
    route: async (p) => (await openSharedMap()).service.route(p),
    elevation: async (p) => (await openSharedMap()).service.elevation(p),
    show: async (p) => (await openSharedMap()).service.show(p),
  };
  Object.assign(exports, modApi);
  return exports;
}

// App / Service / Embedded View mode
let __readyP = null;
function initMapRuntime() {
  if (__readyP) return __readyP;
  __readyP = (async () => {
    const eng = await loadEngine();
    const namesStore = new eng.names.NamesStore(kernel);
    try {
      const citiesTxt = await readPkgText("cities.json");
      if (citiesTxt) namesStore.loadSeed(JSON.parse(citiesTxt));
    } catch {}
    const ensureLang = async (lc) => {
      let want = lc;
      if (!want && kernel && typeof kernel.call === "function") {
        want = await kernel.call("lang.get").catch(() => "");
      }
      if (want) eng.i18n.setActiveLang(want);
      return loadLangPack(eng, namesStore, want);
    };
    await ensureLang();
    await namesStore.syncRoot().catch(() => {});
    namesStore.watch();
    let envP = null;
    const getEnvAsync = () => envP || (envP = eng.earthData.loadEnv({ fastStart: true }).catch(() => null));
    const service = eng.createMapService({ kernel, namesStore, getEnvAsync, LT });
    return { eng, namesStore, service, getEnvAsync, ensureLang };
  })();
  return __readyP;
}

const __svcName = (kernel && kernel.app && kernel.app.name) ? String(kernel.app.name) : "map";
if (kernel && typeof kernel.svc === "function") {
  const wrap = (m) => async (p) => { const rt = await initMapRuntime(); if (p && p.lang) await rt.ensureLang(p.lang); return rt.service[m](p); };
  const svc = {};
  const docs = { _hint: "map@1.1 plain Earth map engine, geodetic helpers, and community-signed place names" };
  for (const m of CONTRACT.methods) {
    svc[m] = wrap(m);
    docs[m] = { hint: "map." + m, readOnly: m !== "suggest" && m !== "show" };
  }
  try { kernel.svc(__svcName, svc, docs); } catch {}
}

if (target && target.service) return { app: __svcName, role: "map", v: 1, minor: 1, service: true };

if (typeof container === "object" && container) {
  initMapRuntime().then((rt) => {
    if (!container.isConnected) return;
    rt.eng.mountMapUI({
      kernel, container, LT, target,
      namesStore: rt.namesStore, service: rt.service, getEnvAsync: rt.getEnvAsync, ensureLang: rt.ensureLang,
    });
  }).catch((err) => {
    container.innerHTML = '<div style="padding:16px;color:#ff9d92;font:600 13px system-ui">Map failed to start: ' + String((err && err.message) || err) + '</div>';
  });
}

return { app: __svcName, role: "map", v: 1, minor: 1, view: true };
