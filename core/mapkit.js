// core/mapkit.js — one map engine for every app, host or sandboxed: Leaflet from signed system code
// (hub/sys/vendor/leaflet.js, loaded on first use), keyless CARTO Voyager / dark tiles over
// OpenStreetMap, styled to stay out of the way. A view can pick a point under a fixed pin, carry
// a radius you drag by its knob, edit a route by its two ends, show pins and the device's own dot.
//   const v = await LT.MapKit.view(kernel, el, { center, zoom, pick, radius: { km, onChange }, onMove })
(function __lt_core_mapkit(){
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const TILES = {
    light: ESRI + "World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    dark: ESRI + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    darkLabels: ESRI + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    osm: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  };
  const ATTR = 'Esri, HERE, Garmin · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const STYLE_ID = "lt-mapkit-style";
  const CSS = `
    .lt-map{position:relative;isolation:isolate;z-index:0;overflow:hidden;background:#e9eef0;border-radius:inherit;font:12px var(--lt-font,system-ui)}
    .lt-map .leaflet-container{width:100%;height:100%;background:#e9eef0;font:inherit}
    @media (prefers-color-scheme: dark){.lt-map,.lt-map .leaflet-container{background:#1d2226}}
    .lt-map .leaflet-control-zoom{border:0!important;border-radius:12px;overflow:hidden;box-shadow:0 1px 6px rgba(0,0,0,.18)}
    .lt-map .leaflet-control-zoom a{width:34px;height:34px;line-height:34px;font-size:18px;color:#1c1f24;background:rgba(255,255,255,.92);backdrop-filter:blur(8px);border-bottom:1px solid rgba(0,0,0,.08)}
    .lt-map .leaflet-control-attribution{font-size:9px;background:rgba(255,255,255,.6);border-radius:6px 0 0 0;padding:0 4px}
    .lt-map .leaflet-control-attribution a{color:#555}
    .lt-map-btn{position:absolute;z-index:500;right:10px;top:10px;width:34px;height:34px;border-radius:12px;border:0;background:rgba(255,255,255,.92);backdrop-filter:blur(8px);box-shadow:0 1px 6px rgba(0,0,0,.18);display:flex;align-items:center;justify-content:center;color:#1a73e8;cursor:pointer}
    .lt-map-pick{position:absolute;z-index:450;left:50%;top:50%;width:28px;height:40px;margin:-40px 0 0 -14px;pointer-events:none;transition:transform .15s}
    .lt-map.moving .lt-map-pick{transform:translateY(-8px)}
    .lt-map-pick::before{content:"";position:absolute;left:4px;top:0;width:20px;height:20px;border-radius:50%;background:var(--lt-pin,#e8833a);border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)}
    .lt-map-pick::after{content:"";position:absolute;left:13px;top:24px;width:2px;height:14px;background:#2b2f36;border-radius:1px}
    .lt-map-shadow{position:absolute;z-index:440;left:50%;top:50%;width:10px;height:4px;margin:-2px 0 0 -5px;border-radius:50%;background:rgba(0,0,0,.25);pointer-events:none}
    .lt-pin{width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.35);box-sizing:border-box}
    .lt-pin.big{width:26px;height:26px}
    .lt-pin-l{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);white-space:nowrap;padding:2px 7px;border-radius:8px;background:rgba(255,255,255,.95);color:#1c1f24;font-weight:700;font-size:11px;box-shadow:0 1px 4px rgba(0,0,0,.2)}
    .lt-me{width:16px;height:16px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 0 0 rgba(26,115,232,.5);animation:ltMe 2s infinite;box-sizing:border-box}
    @keyframes ltMe{0%{box-shadow:0 0 0 0 rgba(26,115,232,.45)}70%{box-shadow:0 0 0 16px rgba(26,115,232,0)}100%{box-shadow:0 0 0 0 rgba(26,115,232,0)}}
    .lt-knob{width:24px;height:24px;border-radius:50%;background:#fff;border:2px solid #1a73e8;box-shadow:0 1px 6px rgba(0,0,0,.3);cursor:ew-resize;box-sizing:border-box}
    .lt-knob-l{position:absolute;left:30px;top:2px;white-space:nowrap;padding:2px 8px;border-radius:9px;background:#1a73e8;color:#fff;font-weight:800;font-size:11px}
    .lt-end{width:22px;height:22px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);color:#fff;font:800 11px/16px system-ui;text-align:center;box-sizing:border-box}
  `;
  let loading = null;

  function css(L) {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = (L.__ltCss || "") + CSS;
    document.head.appendChild(s);
  }
  /** Leaflet on first use: already here, or evaluated from the signed tree. */
  function load(kernel) {
    if (window.L && window.L.map) { css(window.L); return Promise.resolve(window.L); }
    if (loading) return loading;
    loading = (async () => {
      const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
      let src = kernel && kernel.db ? await kernel.db.resolveText([...sys, "vendor", "leaflet.js"]).catch(() => undefined) : undefined;
      if (!src && window.LT && LT.SOURCES) src = LT.SOURCES["vendor/leaflet.js"];
      if (!src) throw new Error("map engine missing: hub/sys/vendor/leaflet.js");
      (0, eval)(src);
      if (!window.L || !window.L.map) throw new Error("map engine failed to start");
      css(window.L);
      return window.L;
    })();
    loading.catch(() => { loading = null; });
    return loading;
  }
  function km(a, b) {
    const R = 6371, r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  /** The point `d` km due east of g — where a radius knob sits. */
  function east(g, d) { return { lat: g.lat, lng: g.lng + d / (111.32 * Math.cos(g.lat * Math.PI / 180)) }; }
  const kmText = (d) => (d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(d < 10 ? 1 : 0) + " km");
  const LOCATE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M21 3L3 10.5l7.5 2.8L13.3 21z"/></svg>';

  async function viewViaMapPart(kernel, el, opt) {
    const show = kernel && (typeof kernel.view === "function" ? (h, o) => kernel.view(h, o) : window.LT && LT.Sandbox && LT.Sandbox.hostView ? (h, o) => LT.Sandbox.hostView(kernel, h, o) : null);
    if (!show || typeof kernel.call !== "function") return null;
    const res = await kernel.call("parts.resolve", { role: "map", v: 1, needView: true }).catch(() => null);
    if (!res || res.fallback || !res.path) return null;
    el.classList.add("lt-map");
    el.innerHTML = "";
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0";
    el.appendChild(host);
    const start = opt.center || { lat: 22.2819, lng: 114.1582 };
    let curCenter = { lat: Number(start.lat) || 0, lng: Number(start.lng) || 0 };
    let rkm = opt.radius ? Math.max(0.1, Number(opt.radius.km) || 3) : 0;
    css({});
    let setTo = curCenter; // where it was put by a program; only a hand moves it away from there
    const vh = await show(host, {
      role: "map", v: 1,
      props: {
        center: curCenter,
        zoom: opt.zoom || 13,
        markers: opt.point ? [Object.assign({ id: "pt", color: opt.pointColor || "#e8833a" }, opt.point)] : [],
        route: opt.route && opt.route.a && opt.route.b ? [opt.route.a, opt.route.b] : [],
        radius: rkm ? { lat: curCenter.lat, lng: curCenter.lng, km: rkm } : null,
      },
    });
    if (!vh || vh.fallback) { if (vh && vh.close) vh.close(); return null; }
    if (opt.pick) el.insertAdjacentHTML("beforeend", `<i class="lt-map-shadow"></i><i class="lt-map-pick" style="${opt.pinColor ? "--lt-pin:" + opt.pinColor : ""}"></i>`);
    const dragListeners = [];
    vh.on("move", (d) => {
      if (d && typeof d.lat === "number" && typeof d.lng === "number") {
        curCenter = { lat: d.lat, lng: d.lng };
        if (rkm && opt.pick) vh.send("setRadius", { lat: d.lat, lng: d.lng, km: rkm });
        if (Math.abs(d.lat - setTo.lat) < 1e-3 && Math.abs(d.lng - setTo.lng) < 1e-3) return;
        setTo = { lat: 999, lng: 999 };
        if (opt.onMove) try { opt.onMove(curCenter); } catch {}
        for (const fn of dragListeners) try { fn(); } catch {}
      }
    });
    vh.on("pick", (d) => {
      if (opt.pick && d && typeof d.lat === "number") { vh.send("flyTo", { lat: d.lat, lng: d.lng }); return; }
      if (d && typeof d.lat === "number" && typeof d.lng === "number") {
        curCenter = { lat: d.lat, lng: d.lng };
        if (opt.onMove) try { opt.onMove(curCenter); } catch {}
      }
    });
    return {
      via: "map@1",
      provider: vh.provider,
      view: vh,
      map: { on(ev, fn) { if (ev === "dragend" && typeof fn === "function") dragListeners.push(fn); } },
      L: null,
      center: () => Object.assign({}, curCenter),
      fit(points, pad) { vh.send("fit", { points: points || [], pad }); },
      pins(list) { vh.send("setMarkers", { markers: (list || []).map((p, i) => Object.assign({ id: p.id || ("p" + i) }, p)) }); },
      me(g) { if (g) vh.send("setMarkers", { markers: [{ id: "me", lat: g.lat, lng: g.lng, colour: "#1a73e8" }] }); },
      setCenter(g, z) { if (g) { setTo = curCenter = { lat: g.lat, lng: g.lng }; vh.send("setCenter", { lat: g.lat, lng: g.lng, zoom: z }); } },
      flyTo(g, z) { if (g) { setTo = curCenter = { lat: g.lat, lng: g.lng }; vh.send("flyTo", { lat: g.lat, lng: g.lng, zoom: z }); } },
      setPoint(g) { vh.send("setMarkers", { markers: g ? [Object.assign({ id: "pt", colour: opt.pointColor || "#e8833a" }, g)] : [] }); },
      setRoute(a, b) { vh.send("setLines", { lines: a && b ? [{ id: "route", points: [a, b], colour: "#1a73e8" }] : [] }); },
      setRadius(k) { rkm = Math.max(0.1, Number(k) || rkm); vh.send("setRadius", { lat: curCenter.lat, lng: curCenter.lng, km: rkm }); },
      radius: () => rkm,
      zoomFor(k) { const d = Math.max(0.5, Number(k) || 3); vh.send("flyTo", { lat: curCenter.lat, lng: curCenter.lng, dist: d * 3200 }); },
      destroy() { if (vh && vh.close) vh.close(); },
    };
  }

  async function view(kernel, el, o) {
    const opt = o || {};
    if (opt.preferMapPart !== false) {
      const viaPart = await viewViaMapPart(kernel, el, opt).catch(() => null);
      if (viaPart) return viaPart;
    }
    const L = await load(kernel);
    el.classList.add("lt-map");
    el.innerHTML = "";
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0";
    el.appendChild(host);
    const start = opt.center || { lat: 22.2819, lng: 114.1582 };
    const map = L.map(host, {
      zoomControl: opt.zoomControl !== false, attributionControl: true, zoomSnap: 0.5, worldCopyJump: true,
      dragging: opt.interactive !== false, scrollWheelZoom: opt.interactive !== false ? "center" : false,
      touchZoom: opt.interactive !== false ? "center" : false, doubleClickZoom: opt.interactive !== false ? "center" : false,
      keyboard: opt.interactive !== false, tap: false,
    }).setView([start.lat, start.lng], opt.zoom || 14);
    if (map.zoomControl) map.zoomControl.setPosition("bottomright");
    map.attributionControl.setPrefix(false);
    const dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
    let fails = 0;
    let tiles = L.tileLayer(dark ? TILES.dark : TILES.light, { maxZoom: 19, maxNativeZoom: dark ? 16 : 19, attribution: ATTR }).addTo(map);
    const labels = dark ? L.tileLayer(TILES.darkLabels, { maxZoom: 19, maxNativeZoom: 16, pane: "overlayPane" }).addTo(map) : null;
    tiles.on("tileerror", () => {
      if (++fails !== 8) return;
      map.removeLayer(tiles);
      if (labels) map.removeLayer(labels);
      tiles = L.tileLayer(TILES.osm, { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    });
    const listeners = [];
    const fire = (fn, ...a) => { try { if (fn) fn(...a); } catch (e) { console.error("mapkit", e); } };
    const center = () => { const c = map.getCenter(); return { lat: +c.lat.toFixed(5), lng: +((c.lng + 540) % 360 - 180).toFixed(5) }; };

    // Pick: the map moves under a fixed pin; whatever sits under it is the answer.
    if (opt.pick) {
      el.insertAdjacentHTML("beforeend", `<i class="lt-map-shadow"></i><i class="lt-map-pick" style="${opt.pinColor ? "--lt-pin:" + opt.pinColor : ""}"></i>`);
      map.on("movestart", () => el.classList.add("moving"));
      map.on("moveend", () => { el.classList.remove("moving"); fire(opt.onMove, center()); });
    } else if (opt.onMove) map.on("moveend", () => fire(opt.onMove, center()));

    let point = opt.point || null, pointMk = null;
    // Radius: a soft disc around the point (or the moving pin), sized by dragging its knob.
    let circle = null, knob = null, rkm = opt.radius ? Math.max(0.1, Number(opt.radius.km) || 3) : 0;
    const knobIcon = () => L.divIcon({ className: "", iconSize: [24, 24], iconAnchor: [12, 12], html: `<div class="lt-knob"></div><span class="lt-knob-l">${kmText(rkm)}</span>` });
    const radiusAt = () => (opt.pick ? center() : (point || start));
    function paintRadius() {
      if (!rkm) return;
      const c = radiusAt();
      if (!circle) circle = L.circle([c.lat, c.lng], { radius: rkm * 1000, color: "#1a73e8", weight: 1.5, fillColor: "#1a73e8", fillOpacity: 0.08, interactive: false }).addTo(map);
      circle.setLatLng([c.lat, c.lng]).setRadius(rkm * 1000);
      if (opt.radius && opt.radius.editable === false) return;
      const k = east(c, rkm);
      if (!knob) {
        knob = L.marker([k.lat, k.lng], { icon: knobIcon(), draggable: true, keyboard: false, zIndexOffset: 1000 }).addTo(map);
        knob.on("drag", (e) => {
          const p = e.target.getLatLng();
          rkm = Math.max(0.1, Math.min(20000, km(radiusAt(), { lat: p.lat, lng: p.lng })));
          circle.setRadius(rkm * 1000);
          const l = knob.getElement() && knob.getElement().querySelector(".lt-knob-l");
          if (l) l.textContent = kmText(rkm);
        });
        knob.on("dragend", () => { paintRadius(); fire(opt.radius.onChange, +rkm.toFixed(2)); });
      } else {
        knob.setLatLng([k.lat, k.lng]);
        const l = knob.getElement() && knob.getElement().querySelector(".lt-knob-l");
        if (l) l.textContent = kmText(rkm);
      }
    }
    if (opt.pick && rkm) map.on("move", paintRadius);

    // Point: one pin, not editable (an intent's place).
    function paintPoint() {
      if (!point) { if (pointMk) { map.removeLayer(pointMk); pointMk = null; } return; }
      const icon = L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13],
        html: `<div class="lt-pin big" style="background:${opt.pointColor || "#e8833a"}"></div>${point.label ? `<span class="lt-pin-l">${esc(point.label)}</span>` : ""}` });
      if (!pointMk) pointMk = L.marker([point.lat, point.lng], { icon, keyboard: false, interactive: false }).addTo(map);
      else pointMk.setLatLng([point.lat, point.lng]).setIcon(icon);
    }

    // Route: two ends and the line between; drag either end when editable.
    let route = null, line = null, ends = [];
    function paintRoute() {
      for (const m of ends) map.removeLayer(m);
      ends = [];
      if (line) { map.removeLayer(line); line = null; }
      if (!route || !route.a || !route.b) return;
      line = L.polyline([[route.a.lat, route.a.lng], [route.b.lat, route.b.lng]], { color: "#1a73e8", weight: 5, opacity: 0.85, dashArray: "1 10", lineCap: "round" }).addTo(map);
      for (const [end, col, txt] of [["a", "#1a73e8", "A"], ["b", "#1fae6a", "B"]]) {
        const g = route[end];
        const mk = L.marker([g.lat, g.lng], {
          draggable: !!(opt.route && opt.route.editable), keyboard: false, zIndexOffset: 900,
          icon: L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="lt-end" style="background:${col}">${txt}</div>${g.label ? `<span class="lt-pin-l">${esc(g.label)}</span>` : ""}` }),
        }).addTo(map);
        mk.on("drag", (e) => { const p = e.target.getLatLng(); route[end] = Object.assign({}, route[end], { lat: +p.lat.toFixed(5), lng: +p.lng.toFixed(5) }); line.setLatLngs([[route.a.lat, route.a.lng], [route.b.lat, route.b.lng]]); });
        mk.on("dragend", () => fire(opt.route.onChange, { a: route.a, b: route.b }));
        ends.push(mk);
      }
    }

    // Pins: many places at once (a feed, a job list); tap one to open it.
    let pinLayer = null;
    function pins(list) {
      if (pinLayer) map.removeLayer(pinLayer);
      pinLayer = L.layerGroup();
      for (const p of list || []) {
        if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
        const mk = L.marker([p.lat, p.lng], {
          keyboard: false, riseOnHover: true,
          icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: `<div class="lt-pin" style="background:${p.color || "#0fa38f"}"></div>${p.label ? `<span class="lt-pin-l">${esc(p.label)}</span>` : ""}` }),
        });
        if (p.to) L.polyline([[p.lat, p.lng], [p.to.lat, p.to.lng]], { color: p.color || "#0fa38f", weight: 3, opacity: 0.6, dashArray: "1 8", lineCap: "round", interactive: false }).addTo(pinLayer);
        if (p.onClick) mk.on("click", () => fire(p.onClick, p));
        mk.addTo(pinLayer);
      }
      pinLayer.addTo(map);
    }

    // Me: the device's own dot, local only.
    let meMk = null;
    function me(g) {
      if (!g) { if (meMk) { map.removeLayer(meMk); meMk = null; } return; }
      if (!meMk) meMk = L.marker([g.lat, g.lng], { keyboard: false, interactive: false, zIndexOffset: 800, icon: L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8], html: '<div class="lt-me"></div>' }) }).addTo(map);
      else meMk.setLatLng([g.lat, g.lng]);
    }
    if (opt.locate && kernel) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lt-map-btn";
      b.innerHTML = LOCATE;
      b.title = "My location";
      b.onclick = async (e) => {
        e.stopPropagation();
        try {
          const p = await kernel.call("geo.once");
          const g = { lat: p.lat, lng: p.lng };
          me(g);
          map.flyTo([g.lat, g.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
          fire(opt.onLocate, g);
        } catch (err) { fire(opt.onError, err); }
      };
      el.appendChild(b);
    }
    function fit(points, pad) {
      const ll = (points || []).filter((p) => p && Number.isFinite(p.lat)).map((p) => [p.lat, p.lng]);
      if (!ll.length) return;
      if (ll.length === 1) map.setView(ll[0], Math.max(map.getZoom(), 15));
      else map.fitBounds(ll, { padding: [pad || 36, pad || 36], maxZoom: 16 });
    }
    function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"); }

    if (opt.route && opt.route.a && opt.route.b) { route = { a: opt.route.a, b: opt.route.b }; paintRoute(); if (!opt.center) fit([route.a, route.b], 48); }
    paintPoint();
    paintRadius();
    // A reach is only useful whole: frame the circle (knob included) unless a zoom was asked for.
    if (circle && !opt.zoom) map.fitBounds(circle.getBounds(), { padding: [30, 30] });
    if (opt.me) me(opt.me);
    if (window.ResizeObserver) { const ro = new ResizeObserver(() => map.invalidateSize()); ro.observe(el); listeners.push(() => ro.disconnect()); }
    setTimeout(() => map.invalidateSize(), 60);
    return {
      map, L, center, fit, pins, me,
      setCenter(g, z) { if (g) map.setView([g.lat, g.lng], z || map.getZoom()); },
      flyTo(g, z) { if (g) map.flyTo([g.lat, g.lng], z || map.getZoom(), { duration: 0.5 }); },
      setPoint(g) { point = g; paintPoint(); paintRadius(); },
      setRoute(a, b) { route = a && b ? { a, b } : null; paintRoute(); },
      setRadius(k) { rkm = Math.max(0.1, Number(k) || rkm); paintRadius(); },
      radius() { return rkm; },
      zoomFor(k) { const c = radiusAt(); map.fitBounds(L.latLng(c.lat, c.lng).toBounds(Math.max(200, k * 2000)), { padding: [30, 30] }); },
      destroy() { for (const f of listeners) f(); map.remove(); },
    };
  }

  window.LT = Object.assign(window.LT || {}, { MapKit: { load, view, km } });
  if (window.LT && LT.registerSource) LT.registerSource("core/mapkit.js", __lt_core_mapkit);
})();
