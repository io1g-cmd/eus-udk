// core/camera.js — OS camera: host chrome + pluggable models (stream | frame).
(function __lt_core_camera(){
  const STYLE_ID = "lt-camera-style";
  const plugins = new Map();

  function registerPlugin(id, spec) {
    const key = String(id || "").trim();
    if (!key) throw new Error("camera plugin needs id");
    plugins.set(key, Object.assign({ label: key, mode: "frame" }, spec || {}));
  }
  function pluginIds() { return [...plugins.keys()].sort(); }

  function ensureStyle() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = `
      .lt-cam{position:fixed;inset:0;z-index:100030;background:#000;color:#fff;font:13px var(--lt-font,system-ui,sans-serif);display:flex;flex-direction:column}
      .lt-cam-hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;background:rgba(0,0,0,.72);backdrop-filter:blur(8px)}
      .lt-cam-hd b{flex:1;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-cam-hd button{flex:none;border:1px solid #444;background:#1a1a1a;color:#fff;border-radius:8px;padding:8px 12px;cursor:pointer;font:inherit;min-height:36px}
      .lt-cam-vw{flex:1;position:relative;min-height:0;background:#111;overflow:hidden}
      .lt-cam-vw video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
      .lt-cam-reticle{pointer-events:none;position:absolute;inset:18%;border:2px solid rgba(255,255,255,.35);border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.25)}
      .lt-cam-ft{flex:none;padding:10px 12px 14px;background:rgba(0,0,0,.82);backdrop-filter:blur(8px)}
      .lt-cam-st{font:12px var(--lt-mono);color:#cfe3ff;min-height:18px;margin-bottom:8px;white-space:pre-wrap;word-break:break-word}
      .lt-cam-err{color:#ff8a80;margin-bottom:8px;font:12px var(--lt-mono);white-space:pre-wrap;display:none}
      .lt-cam-err.on{display:block}
      .lt-cam-ctl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
      .lt-cam-ctl button{border:1px solid #444;background:#222;color:#fff;border-radius:8px;padding:8px 12px;cursor:pointer;font:inherit;min-height:40px}
      .lt-cam-ctl label{display:flex;align-items:center;gap:6px;font:11px var(--lt-mono);color:#aaa;margin-left:auto}
      .lt-cam-ctl input[type=range]{width:88px}
      .lt-cam-info{flex:none;max-height:46vh;overflow:auto;padding:6px 8px;background:#0d1114;border-top:1px solid #333;display:none}
      .lt-cam-info.on{display:block}
      .lt-cam-pane{border:1px solid #2a3138;border-radius:8px;margin:4px 0;background:#12161a}
      .lt-cam-pane summary{cursor:pointer;padding:8px 10px;font:12px var(--lt-font);font-weight:600;color:#9ecbff;list-style:none}
      .lt-cam-pane summary::-webkit-details-marker{display:none}
      .lt-cam-pane pre{margin:0;padding:8px 10px 10px;border-top:1px solid #2a3138;font:11px var(--lt-mono);color:#9aa3ab;white-space:pre-wrap;word-break:break-word}
      .lt-cam-guided .lt-cam-reticle{display:none}
      .lt-cam-guided .lt-cam-ctl,.lt-cam-guided .lt-cam-st{display:none}
      .lt-cam-guide{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:flex-end;pointer-events:none}
      .lt-cam-frames{position:absolute;inset:0;pointer-events:none}
      .lt-cam-oval,.lt-cam-doc{position:absolute;left:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 9999px rgba(0,0,0,.28)}
      .lt-cam-oval{top:var(--frame-top,30%);width:var(--oval-w,min(52vw,220px));height:var(--oval-h,min(62vw,280px));border:4px solid #fff;border-radius:50%}
      .lt-cam-doc{top:var(--doc-top,var(--frame-top,36%));width:var(--doc-w,min(70vw,280px));height:var(--doc-h,min(36vw,150px));border:4px solid #ffe14a;border-radius:14px}
      .lt-cam-nonce{position:absolute;left:50%;top:max(6px,2vh);transform:translateX(-50%);font-size:min(40px,8vw);font-weight:800;letter-spacing:4px;color:#111;background:#ffe14a;padding:6px 14px;border-radius:10px;line-height:1}
      .lt-cam-say{position:relative;z-index:3;pointer-events:auto;margin:0;padding:14px 16px 16px;background:#000;color:#fff;opacity:1;border-radius:0}
      .lt-cam-dots{display:flex;gap:8px;align-items:center;margin-bottom:8px}
      .lt-cam-dots i{width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,.35)}
      .lt-cam-dots i.done{background:rgba(255,255,255,.35)}
      .lt-cam-dots i.on{width:12px;height:12px;background:#fff;box-shadow:0 0 0 3px rgba(255,255,255,.35);opacity:1}
      .lt-cam-ico{font-size:28px;line-height:1;color:#fff;opacity:1;-webkit-text-fill-color:#fff}
      .lt-cam-big{font-size:28px;font-weight:700;line-height:1.25;margin-top:6px;color:#fff;opacity:1;-webkit-text-fill-color:#fff}
      .lt-cam-count{position:relative;width:48px;height:48px;margin-top:8px;color:#fff;overflow:hidden;flex:none}
      .lt-cam-count svg{width:48px;height:48px;display:block;overflow:hidden;transform:rotate(-90deg);transform-origin:center}
      .lt-cam-count circle{fill:none;stroke-width:2.5}
      .lt-cam-count .track{stroke:rgba(255,255,255,.35)}
      .lt-cam-count .prog{stroke:#fff;stroke-linecap:round}
      .lt-cam-count b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:#fff;opacity:1;-webkit-text-fill-color:#fff;line-height:1}
      .lt-cam-actions{display:flex;gap:8px;margin-top:12px}
      .lt-cam-actions button{flex:1;min-height:44px;font-size:17px;font-weight:600;border-radius:8px;border:0;background:#fff;color:#111;cursor:pointer}
      .lt-cam-actions button.sec{background:transparent;color:#fff;border:1px solid #fff}
      .lt-cam-actions button:disabled{opacity:.45}
    `;
    document.head.appendChild(s);
  }

  function abortErr() {
    try { return new DOMException("camera cancelled", "AbortError"); }
    catch { const e = new Error("camera cancelled"); e.name = "AbortError"; return e; }
  }
  function camErr(e) {
    const n = e && e.name;
    if (n === "NotAllowedError" || n === "PermissionDeniedError") return new Error("camera permission denied");
    if (n === "NotFoundError" || n === "DevicesNotFoundError") return new Error("no camera found");
    if (n === "NotReadableError" || n === "TrackStartError") return new Error("camera in use");
    if (n === "SecurityError") return new Error("camera blocked (need https)");
    return new Error((e && e.message) || "camera failed");
  }
  function vendorUrl(name) {
    return new URL(String(name || ""), document.baseURI || location.href).href;
  }

  async function devices() {
    const md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return [];
    try {
      return (await md.enumerateDevices())
        .filter((d) => d.kind === "videoinput")
        .map((d) => ({ id: d.deviceId, label: d.label || "camera" }));
    } catch { return []; }
  }

  /** One frame for the plugins. digital > 1 crops the centre, matching the zoomed preview. */
  function grabFrame(video, canvas, ctx, max, digital) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh || video.readyState < 2) return null;
    const z = Math.max(1, Number(digital) || 1);
    const sw = vw / z, sh = vh / z, sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    const cap = max || 640;
    const scale = Math.min(1, cap / Math.max(sw, sh));
    const w = Math.max(1, (sw * scale) | 0);
    const h = Math.max(1, (sh * scale) | 0);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  async function openStream(facing, deviceId) {
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) throw new Error("no camera API (need https)");
    const base = { audio: false, video: deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: facing || "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } };
    const tries = deviceId ? [base] : [
      base,
      { audio: false, video: { facingMode: facing || "environment" } },
      { audio: false, video: true },
    ];
    let last;
    for (const c of tries) {
      try { return await md.getUserMedia(c); } catch (e) { last = e; }
    }
    throw camErr(last);
  }

  function waitVideo(video, signal) {
    return new Promise((res, rej) => {
      let done = false;
      const finish = (err) => {
        if (done) return;
        done = true;
        video.removeEventListener("loadedmetadata", onReady);
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("playing", onReady);
        if (signal) signal.removeEventListener("abort", onAbort);
        clearTimeout(tid);
        err ? rej(err) : res();
      };
      const onReady = () => { if (video.videoWidth > 0 && video.readyState >= 2) finish(null); };
      const onAbort = () => finish(abortErr());
      const tid = setTimeout(() => finish(
        video.videoWidth > 0 ? null : new Error("camera produced no frames")
      ), 12000);
      if (signal) {
        if (signal.aborted) return finish(abortErr());
        signal.addEventListener("abort", onAbort);
      }
      video.addEventListener("loadedmetadata", onReady);
      video.addEventListener("loadeddata", onReady);
      video.addEventListener("playing", onReady);
      onReady();
    });
  }

  async function applyTorch(track, on) {
    if (!track || !track.getCapabilities) return false;
    try {
      const caps = track.getCapabilities();
      if (caps.torch) {
        await track.applyConstraints({ advanced: [{ torch: !!on }] });
        return true;
      }
      if (caps.fillLightMode && caps.fillLightMode.includes("flash")) {
        await track.applyConstraints({ advanced: [{ fillLightMode: on ? "flash" : "off" }] });
        return true;
      }
    } catch { /* unsupported */ }
    return false;
  }

  async function applyZoom(track, z) {
    if (!track || !track.getCapabilities) return false;
    try {
      const caps = track.getCapabilities();
      if (!caps.zoom) return false;
      const v = Math.min(caps.zoom.max, Math.max(caps.zoom.min, z));
      await track.applyConstraints({ advanced: [{ zoom: v }] });
      return true;
    } catch { return false; }
  }

  function metaLines(obj) {
    return Object.entries(obj || {})
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => k + ": " + v)
      .join("\n");
  }

  /** Host scanner — real zoom, torch and focus, no web worker. Empty or failed caps are asked again. */
  let nativeCaps = null;
  async function nativeQr(opts) {
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") return null;
    if (!nativeCaps || !nativeCaps.length) {
      const caps = await n.invoke("info").then((i) => (i && Array.isArray(i.capabilities) ? i.capabilities : [])).catch(() => null);
      if (caps && caps.length) nativeCaps = caps;
      else return null;
    }
    if (!nativeCaps.includes("qr.scan")) return null;
    const r = await n.invoke("qr.scan", { title: String(opts.title || "") });
    if (!r || r.cancelled) throw abortErr();
    return { value: String(r.text || ""), plugin: "qr", meta: { engine: "native" } };
  }

  async function open(opts = {}) {
    if (typeof document === "undefined" || !document.body) throw new Error("camera needs DOM");
    const ids = opts.plugins || (opts.plugin ? [opts.plugin] : []);
    if (ids.length === 1 && String(ids[0]) === "qr" && !opts.web) {
      try { const r = await nativeQr(opts); if (r) return r; }
      catch (e) { if (e && e.name === "AbortError") throw e; console.warn("native qr", e); }
    }
    const active = ids.map((id) => ({ id: String(id), plug: plugins.get(String(id)) }))
      .filter((x) => x.plug);
    if (ids.length && !active.length) throw new Error("unknown camera plugin: " + ids.join(", "));

    ensureStyle();
    const ac = opts.signal || new AbortController();
    const signal = ac.signal || ac;
    const check = () => { if (signal.aborted) throw abortErr(); };

    const root = document.createElement("div");
    root.className = "lt-cam";
    root.innerHTML = `
      <div class="lt-cam-hd">
        <button type="button" data-a="x">Exit</button>
        <b></b>
        <button type="button" data-a="info">Info</button>
      </div>
      <div class="lt-cam-vw"><video playsinline webkit-playsinline muted autoplay></video><div class="lt-cam-reticle"></div></div>
      <div class="lt-cam-info" data-el="info"></div>
      <div class="lt-cam-ft">
        <div class="lt-cam-err" data-el="err"></div>
        <div class="lt-cam-st" data-el="st">starting…</div>
        <div class="lt-cam-ctl">
          <button type="button" data-a="flip">Flip</button>
          <button type="button" data-a="torch">Torch</button>
          <label><span>Zoom</span><input type="range" data-el="zoom" min="1" max="3" step="0.1" value="1"></label>
        </div>
      </div>`;
    document.body.appendChild(root);

    const video = root.querySelector("video");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.muted = true;
    const stEl = root.querySelector("[data-el=st]");
    const errEl = root.querySelector("[data-el=err]");
    const infoEl = root.querySelector("[data-el=info]");
    const zoomEl = root.querySelector("[data-el=zoom]");
    const title = active.length === 1 ? active[0].plug.label : (active.length ? "Camera" : "Camera");
    root.querySelector("b").textContent = String(opts.title || title);

    let stream = null;
    let streamOwned = true;
    let facing = opts.facing || "environment";
    let deviceId = opts.deviceId || "";
    let torchOn = false;
    let digital = 1;
    let frames = 0;
    let t0 = Date.now();
    let hostMeta = {};
    let plugMeta = Object.fromEntries(active.map((x) => [x.id, {}]));
    let plugState = Object.fromEntries(active.map((x) => [x.id, null]));
    let lastErr = "";
    let infoOpen = false;
    let track = null;
    let streamCleaner = null;
    let modelFlip = null;
    let closed = false;

    const setSt = (s) => { stEl.textContent = s || ""; };
    const setErr = (e) => {
      lastErr = e ? String(e.message || e) : "";
      if (lastErr) { errEl.textContent = lastErr; errEl.classList.add("on"); }
      else { errEl.textContent = ""; errEl.classList.remove("on"); }
      paintInfo();
    };

    const paintInfo = () => {
      if (!infoOpen) return;
      const fps = frames && t0 ? (frames / ((Date.now() - t0) / 1000)).toFixed(1) : "0";
      const host = Object.assign({
        mode: streamOwned ? "host-stream" : "model-stream",
        facing,
        device: deviceId ? deviceId.slice(0, 12) + "…" : "(auto)",
        video: video.videoWidth + "×" + video.videoHeight,
        readyState: video.readyState,
        frames,
        fps,
        torch: torchOn ? "on" : "off",
      }, hostMeta);
      if (lastErr) host.error = lastErr;
      infoEl.innerHTML = "";
      const hp = document.createElement("details");
      hp.className = "lt-cam-pane";
      hp.open = true;
      hp.innerHTML = "<summary>Camera · host</summary><pre></pre>";
      hp.querySelector("pre").textContent = metaLines(host);
      infoEl.appendChild(hp);
      for (const { id, plug } of active) {
        const dp = document.createElement("details");
        dp.className = "lt-cam-pane";
        dp.open = true;
        const eng = plug.engine || plug.mode || id;
        dp.innerHTML = "<summary>" + plug.label + " · " + eng + "</summary><pre></pre>";
        dp.querySelector("pre").textContent = metaLines(plugMeta[id]) || "(no telemetry yet)";
        infoEl.appendChild(dp);
      }
    };

    const mkCtx = (id) => ({
      setStatus: setSt,
      setError: setErr,
      setInfo(m) { plugMeta[id] = Object.assign({}, plugMeta[id], m || {}); paintInfo(); },
      setHostInfo(m) { hostMeta = Object.assign({}, hostMeta, m || {}); paintInfo(); },
      video,
      signal,
      vendorUrl,
      opts,
      ownFlip(fn) { modelFlip = fn; },
    });

    const releaseMedia = (el) => {
      if (!el) return;
      try {
        const so = el.srcObject;
        if (so && typeof so.getTracks === "function") {
          so.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        }
      } catch {}
      try { el.pause(); } catch {}
      try { el.srcObject = null; } catch {}
      try { el.removeAttribute("src"); } catch {}
      try { el.load && el.load(); } catch {}
    };

    const purgeScannerDom = () => {
      try {
        document.querySelectorAll(".scan-region-highlight,.code-outline-highlight").forEach((n) => {
          try { n.remove(); } catch {}
        });
      } catch {}
    };

    const stop = () => {
      if (closed) return;
      closed = true;
      if (streamCleaner) { try { streamCleaner(); } catch {} streamCleaner = null; }
      if (stream) {
        try { stream.getTracks().forEach((t) => { try { t.stop(); } catch {} }); } catch {}
      }
      releaseMedia(video);
      stream = null;
      track = null;
      torchOn = false;
      purgeScannerDom();
      try { root.remove(); } catch {}
    };

    const close = (err) => {
      if (!signal.aborted) ac.abort();
      stop();
      if (err) throw err;
    };

    root.querySelector("[data-a=x]").onclick = () => close(abortErr());
    root.querySelector("[data-a=info]").onclick = () => {
      infoOpen = !infoOpen;
      infoEl.classList.toggle("on", infoOpen);
      paintInfo();
    };
    root.querySelector("[data-a=flip]").onclick = async () => {
      if (!streamOwned) {
        if (typeof modelFlip === "function") { try { await modelFlip(); setErr(null); } catch (e) { setErr(e); } return; }
        return setErr(new Error("flip unavailable while model owns stream"));
      }
      facing = facing === "environment" ? "user" : "environment";
      deviceId = "";
      setSt("switching camera…");
      try {
        try { stream.getTracks().forEach((t) => t.stop()); } catch {}
        stream = await openStream(facing, "");
        video.srcObject = stream;
        track = stream.getVideoTracks()[0] || null;
        await video.play().catch(() => {});
        await waitVideo(video, signal);
        setSt("scanning…");
        setErr(null);
      } catch (e) { setErr(e); }
    };
    root.querySelector("[data-a=torch]").onclick = async () => {
      if (!track) return;
      torchOn = !torchOn;
      if (!(await applyTorch(track, torchOn))) {
        torchOn = false;
        setErr(new Error("torch not supported"));
      } else setErr(null);
    };
    // Two fingers on the preview drive the same slider.
    (() => {
      const vw = root.querySelector(".lt-cam-vw");
      const pts = new Map();
      let d0 = 0, z0 = 1;
      vw.style.touchAction = "none";
      vw.addEventListener("pointerdown", (e) => { pts.set(e.pointerId, e); if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); z0 = +zoomEl.value; } });
      vw.addEventListener("pointermove", (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, e);
        if (pts.size !== 2 || !d0) return;
        const [a, b] = [...pts.values()];
        const z = Math.max(1, Math.min(3, z0 * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / d0));
        zoomEl.value = String(z);
        zoomEl.oninput();
      });
      const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; };
      vw.addEventListener("pointerup", up);
      vw.addEventListener("pointercancel", up);
    })();
    // Hardware zoom where the camera offers it (Android Chrome); otherwise — iOS WebKit has
    // none — zoom digitally: scale the preview and crop the frame the plugins read.
    zoomEl.oninput = async () => {
      if (!track) return;
      const z = +zoomEl.value;
      if (await applyZoom(track, z)) { digital = 1; video.style.transform = ""; }
      else { digital = z; video.style.transform = z > 1 ? `scale(${z})` : ""; }
      setErr(null);
    };

    try {
      check();
      for (const { id, plug } of active) {
        if (typeof plug.prepare === "function") {
          setSt("loading " + plug.label + "…");
          plugState[id] = await plug.prepare(mkCtx(id));
        }
      }

      const streamPlugs = active.filter((x) => x.plug.mode === "stream");
      const framePlugs = active.filter((x) => x.plug.mode !== "stream");

      if (streamPlugs.length === 1 && !framePlugs.length) {
        const { id, plug } = streamPlugs[0];
        streamOwned = false;
        setSt("allow camera…");
        const session = Object.assign(mkCtx(id), {
          onCleanup(fn) { streamCleaner = fn; },
          onFrame() { frames++; if (frames % 6 === 0) paintInfo(); },
        });
        const run = plug.start || plug.run;
        if (typeof run !== "function") throw new Error("stream plugin missing start()");
        const value = await run(plugState[id], session);
        stop();
        return { value, plugin: id, meta: plugMeta[id] };
      }

      check();
      setSt("allow camera…");
      stream = await openStream(facing, deviceId);
      video.srcObject = stream;
      track = stream.getVideoTracks()[0] || null;
      await video.play().catch(() => {});
      await waitVideo(video, signal);
      setSt(active.length ? "scanning…" : "live");
      setErr(null);
      paintInfo();

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const cut = Date.now() + (opts.timeoutMs || 45000);

      while (Date.now() < cut) {
        check();
        const img = grabFrame(video, canvas, ctx, opts.maxFrame || 640, digital);
        if (img) {
          frames++;
          for (const { id, plug } of framePlugs) {
            if (typeof plug.decode !== "function") continue;
            try {
              const hit = await plug.decode(plugState[id], img, canvas, ctx, mkCtx(id));
              if (hit != null && hit !== "") {
                const value = typeof hit === "object" && hit && hit.value != null ? hit.value : hit;
                stop();
                return { value, plugin: id, meta: plugMeta[id] };
              }
            } catch (e) { setErr(e); plugMeta[id].error = String(e.message || e); }
          }
        }
        if (frames % 6 === 0) paintInfo();
        await new Promise((r) => setTimeout(r, opts.frameMs || 120));
      }
      throw new Error("scan timeout");
    } catch (e) {
      stop();
      throw e;
    }
  }

  const GUIDE_ICON = {
    doc_front: "▭", doc_back: "▭", doc_mrz_closeup: "▭",
    face_center: "☺", turn_left: "←", turn_right: "→", look_up: "↑",
    blink: "◉", smile: "☺", hold_doc_by_face: "▭", show_fingers: "✋", say_digits: "#",
  };
  // Short viewports (320×568): the oval is centered in the space above the instruction panel.
  function fitGuideBox(vw, sayEl, framesEl, kind, nonceOn) {
    if (!vw || !framesEl) return;
    const h = vw.clientHeight || 1;
    const w = vw.clientWidth || 1;
    const sayH = sayEl ? sayEl.offsetHeight : 0;
    const free = Math.max(88, h - sayH - 6);
    const nonce = nonceOn ? 46 : 0;
    const both = kind === "both";
    const docOnly = kind === "doc";
    let ovalH = 0, ovalW = 0, docH = 0, docW = 0;
    if (!docOnly) {
      ovalH = Math.max(72, Math.min((free - nonce) * (both ? 0.46 : 0.7), w * 0.92, 300));
      ovalW = Math.max(64, Math.min(ovalH * 0.72, w * 0.6, 220));
    }
    if (docOnly || both) {
      docH = Math.max(56, Math.min((free - nonce) * (both ? 0.28 : 0.46), w * 0.4, 150));
      docW = Math.max(88, Math.min(docH * 1.55, w * 0.76, 280));
    }
    const stack = ovalH + docH + (both ? 10 : 0);
    let y = nonce + Math.max(0, (free - nonce - stack) / 2);
    if (ovalH) {
      framesEl.style.setProperty("--frame-top", (y + ovalH / 2) + "px");
      framesEl.style.setProperty("--oval-w", ovalW + "px");
      framesEl.style.setProperty("--oval-h", ovalH + "px");
      y += ovalH + (both ? 10 : 0);
    }
    if (docH) {
      framesEl.style.setProperty("--doc-top", (y + docH / 2) + "px");
      framesEl.style.setProperty("--doc-w", docW + "px");
      framesEl.style.setProperty("--doc-h", docH + "px");
    }
  }
  function guideFrame(k) {
    if (k === "hold_doc_by_face") return "both";
    if (String(k || "").startsWith("doc_")) return "doc";
    return "face";
  }
  /** Beat list for a script. Expired scripts yield no beats. */
  function guidedPlan(script, now) {
    const expires = Number(script && script.expires);
    const expired = Number.isFinite(expires) && now >= expires;
    const steps = Array.isArray(script && script.steps) ? script.steps.map((s) => ({
      k: String((s && s.k) || ""),
      say: (s && s.say) || "",
      holdMs: Math.max(0, Number(s && s.holdMs) || 0),
      n: s && s.n,
    })) : [];
    if (expired) return { expired: true, beats: [], steps };
    const start = [];
    let acc = 0;
    for (const s of steps) { start.push(acc); acc += s.holdMs; }
    // A permutation of step indexes (0..n-1) is one frame at the end of each step.
    // Small integers are not a millisecond timeline — that collapse made Next finish on step 0.
    let raw = Array.isArray(script && script.beats) ? script.beats : [];
    if (steps.length && raw.length === steps.length && raw.every((b, i, arr) => Number.isInteger(b) && b >= 0 && b < steps.length && arr.indexOf(b) === i)) {
      raw = steps.map((s, i) => ({ step: i, at: Math.max(0, Number(s.holdMs) || 0) }));
    }
    let beats;
    if (!raw.length) {
      beats = steps.map((s, i) => ({
        step: i, k: s.k, at: s.holdMs, abs: start[i] + s.holdMs, say: s.say, n: s.n, holdMs: s.holdMs,
      }));
    } else {
      beats = raw.map((b) => {
        if (typeof b === "number") {
          const abs = Math.max(0, b);
          let step = 0;
          for (let i = 0; i < start.length; i++) if (abs >= start[i]) step = i;
          const s = steps[step] || { k: "", say: "", n: undefined, holdMs: 0 };
          return { step, k: s.k, at: abs - (start[step] || 0), abs, say: s.say, n: s.n, holdMs: s.holdMs };
        }
        const step = Math.max(0, (b && b.step) | 0);
        const at = Math.max(0, Number(b && b.at) || 0);
        const s = steps[step] || { k: "", say: "", n: undefined, holdMs: 0 };
        return { step, k: s.k, at, abs: (start[step] || 0) + at, say: s.say, n: s.n, holdMs: s.holdMs };
      });
    }
    beats.sort((a, b) => a.abs - b.abs || a.step - b.step);
    let prev = 0;
    for (const b of beats) {
      b.waitMs = Math.max(0, b.abs - prev);
      prev = b.abs;
    }
    return { expired: false, beats, steps };
  }
  function beatsForStep(plan, index) {
    const beats = plan.beats.filter((b) => b.step === index);
    if (!beats.length) return [];
    const origin = beats[0].abs - beats[0].at;
    let prev = origin;
    return beats.map((b) => {
      const waitMs = Math.max(0, b.abs - prev);
      prev = b.abs;
      return Object.assign({}, b, { waitMs });
    });
  }
  function paceForElders(script) {
    if (!script || script.fast) return script || {};
    const MIN = 2400;
    const steps = (script.steps || []).map((s) => Object.assign({}, s, { holdMs: Math.max(MIN, Number(s.holdMs) || MIN) }));
    const beats = (script.beats || []).map((b) => {
      if (!b || typeof b !== "object" || b.step == null || !script.steps || !script.steps[b.step]) return b;
      const orig = Math.max(1, Number(script.steps[b.step].holdMs) || MIN);
      const next = Math.max(MIN, orig);
      const at = Math.round((Number(b.at) || 0) * (next / orig));
      return Object.assign({}, b, { at: Math.min(Math.max(at, 1200), Math.max(0, next - 80)) });
    });
    return Object.assign({}, script, { steps, beats });
  }
  function sleepMs(ms, signal, onTick) {
    if (!(ms > 0)) { if (onTick) onTick(0); return Promise.resolve(); }
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      let timer;
      const finish = (err) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        err ? reject(err) : resolve();
      };
      const onAbort = () => finish(abortErr());
      if (signal) {
        if (signal.aborted) return finish(abortErr());
        signal.addEventListener("abort", onAbort);
      }
      const tick = () => {
        const left = ms - (Date.now() - t0);
        if (onTick) onTick(Math.max(0, left));
        if (left <= 0) return finish();
        timer = setTimeout(tick, Math.min(200, left));
      };
      tick();
    });
  }
  async function runPlan(plan, io) {
    if (plan.expired) {
      const e = new Error("guided capture expired");
      e.name = "ExpiredError";
      throw e;
    }
    const frames = [];
    let last = -1;
    const grabber = io.grab;
    for (const beat of plan.beats) {
      if (io.signal && io.signal.aborted) throw abortErr();
      if (beat.step !== last) {
        if (io.onStep) await io.onStep(beat);
        last = beat.step;
      }
      if (io.sleep) await io.sleep(beat.waitMs, beat);
      else if (beat.waitMs) await sleepMs(beat.waitMs, io.signal);
      if (io.signal && io.signal.aborted) throw abortErr();
      const blob = await grabber(beat);
      frames.push({
        step: beat.k || String(beat.step),
        index: beat.step,
        blob,
        ts: io.now ? io.now() : Date.now(),
      });
    }
    return frames;
  }
  async function runGuided(script, io) {
    const hooks = io || {};
    const now = hooks.now ? hooks.now() : Date.now();
    const plan = guidedPlan(script, now);
    const frames = await runPlan(plan, hooks);
    return { frames, device: hooks.device || { cam: "" } };
  }
  // The HTML overlay is not in the video frame, so nonce digits are drawn into the JPEG.
  function captureJpeg(video, o) {
    const opt = o || {};
    const max = opt.max || 1280;
    const quality = opt.quality == null ? 0.8 : opt.quality;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return Promise.reject(new Error("no frame"));
    const scale = Math.min(1, max / Math.max(vw, vh));
    const w = Math.max(1, Math.round(vw * scale));
    const h = Math.max(1, Math.round(vh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);
    if (opt.stamp) {
      const label = String(opt.stamp);
      const size = Math.max(36, Math.round(w / 8));
      ctx.font = "900 " + size + "px sans-serif";
      const tw = ctx.measureText(label).width;
      const pad = 12;
      const bw = tw + pad * 2;
      const bh = size + pad;
      const x = Math.max(8, (w - bw) / 2);
      const y = Math.max(8, h * 0.08);
      ctx.fillStyle = "#ffe14a";
      ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = "#111";
      ctx.textBaseline = "top";
      ctx.fillText(label, x + pad, y + 4);
    }
    return new Promise((resolve, reject) => {
      if (canvas.toBlob) {
        canvas.toBlob((b) => b ? resolve(b) : reject(new Error("jpeg failed")), "image/jpeg", quality);
        return;
      }
      try {
        const url = canvas.toDataURL("image/jpeg", quality);
        const bin = atob(url.split(",")[1] || "");
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        resolve(new Blob([bytes], { type: "image/jpeg" }));
      } catch (e) { reject(e); }
    });
  }
  function speakLine(text) {
    try {
      const ss = window.speechSynthesis;
      if (!ss || !text || typeof SpeechSynthesisUtterance !== "function") return;
      ss.cancel();
      const u = new SpeechSynthesisUtterance(String(text));
      u.rate = 0.85;
      ss.speak(u);
    } catch { /* optional */ }
  }

  registerPlugin("guided", {
    label: "Guided",
    mode: "stream",
    engine: "guided",
    async start(_state, session) {
      const opts = session.opts || {};
      const ui = opts.ui || {};
      const paced = paceForElders(opts.script || {});
      const plan = guidedPlan(paced, Date.now());
      if (plan.expired) {
        const e = new Error("guided capture expired");
        e.name = "ExpiredError";
        throw e;
      }
      const camRoot = session.video.closest(".lt-cam");
      if (camRoot) camRoot.classList.add("lt-cam-guided");
      const vw = camRoot ? camRoot.querySelector(".lt-cam-vw") : session.video.parentNode;
      const overlay = document.createElement("div");
      overlay.className = "lt-cam-guide";
      overlay.innerHTML = '<div class="lt-cam-frames"></div><div class="lt-cam-nonce" hidden></div><div class="lt-cam-say"><div class="lt-cam-dots"></div><div class="lt-cam-ico"></div><div class="lt-cam-big"></div><div class="lt-cam-count" hidden><svg viewBox="0 0 36 36" width="48" height="48" aria-hidden="true"><circle class="track" cx="18" cy="18" r="15" pathLength="100" fill="none" stroke-width="2.5"></circle><circle class="prog" cx="18" cy="18" r="15" pathLength="100" fill="none" stroke="#fff" stroke-width="2.5"></circle></svg><b></b></div><div class="lt-cam-actions" hidden></div></div>';
      vw.appendChild(overlay);
      overlay.querySelector(".lt-cam-big").textContent = "Starting the camera";
      const framesEl = overlay.querySelector(".lt-cam-frames");
      const nonceEl = overlay.querySelector(".lt-cam-nonce");
      const sayEl = overlay.querySelector(".lt-cam-say");
      let lastKind = "face";
      let nonceOn = false;
      function fit() { fitGuideBox(vw, sayEl, framesEl, lastKind, nonceOn); }
      const cleanups = [];
      session.onCleanup(() => { for (let i = cleanups.length - 1; i >= 0; i--) { try { cleanups[i](); } catch {} } });
      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => fit());
        ro.observe(vw);
        if (sayEl) ro.observe(sayEl);
        cleanups.push(() => ro.disconnect());
      }
      const onResize = () => { fit(); requestAnimationFrame(() => fit()); };
      window.addEventListener("resize", onResize);
      cleanups.push(() => window.removeEventListener("resize", onResize));
      const icoEl = overlay.querySelector(".lt-cam-ico");
      const bigEl = overlay.querySelector(".lt-cam-big");
      const countEl = overlay.querySelector(".lt-cam-count");
      const countNum = countEl.querySelector("b");
      const countProg = countEl.querySelector(".prog");
      const dotsEl = overlay.querySelector(".lt-cam-dots");
      const actionsEl = overlay.querySelector(".lt-cam-actions");
      const RING = 100;
      let stepHold = 0;
      function paintDots(active) {
        const n = (plan.steps && plan.steps.length) || 1;
        dotsEl.innerHTML = "";
        for (let i = 0; i < n; i++) {
          const d = document.createElement("i");
          if (i === active) d.className = "on";
          else if (i < active) d.className = "done";
          dotsEl.appendChild(d);
        }
      }
      function paintCount(leftMs) {
        const left = Math.max(0, leftMs);
        countNum.textContent = String(Math.ceil(left / 1000));
        const p = stepHold > 0 ? Math.max(0, Math.min(1, left / stepHold)) : 0;
        countProg.style.strokeDasharray = RING.toFixed(2);
        countProg.style.strokeDashoffset = ((1 - p) * RING).toFixed(2);
      }
      let media = null;
      let facingNow = opts.facing || "user";
      let camLabel = facingNow;
      const nonce = String(paced.nonce || "");
      async function openCam() {
        if (media) { try { media.getTracks().forEach((t) => t.stop()); } catch {} }
        media = await openStream(facingNow, "");
        session.video.srcObject = media;
        await session.video.play().catch(() => {});
        await waitVideo(session.video, session.signal);
        const track = media.getVideoTracks()[0];
        camLabel = (track && (track.label || facingNow)) || facingNow;
      }
      cleanups.push(() => {
        try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch {}
        try { overlay.remove(); } catch {}
        if (media) { try { media.getTracks().forEach((t) => t.stop()); } catch {} media = null; }
      });
      if (session.ownFlip) session.ownFlip(async () => {
        facingNow = facingNow === "user" ? "environment" : "user";
        await openCam();
      });
      await openCam();
      let stepEnds = 0;
      const io = {
        signal: session.signal,
        device: { cam: camLabel },
        now: () => Date.now(),
        onStep(beat) {
          const kind = guideFrame(beat.k);
          lastKind = kind;
          framesEl.innerHTML = (kind === "face" || kind === "both" ? '<div class="lt-cam-oval"></div>' : "")
            + (kind === "doc" || kind === "both" ? '<div class="lt-cam-doc"></div>' : "");
          const showNonce = beat.k === "hold_doc_by_face" && nonce;
          nonceOn = !!showNonce;
          nonceEl.hidden = !showNonce;
          nonceEl.textContent = showNonce ? nonce : "";
          const icon = GUIDE_ICON[beat.k] || "•";
          icoEl.textContent = beat.k === "show_fingers" && beat.n ? icon + " " + beat.n : icon;
          bigEl.textContent = beat.say || beat.k || "";
          stepHold = Number(beat.holdMs) || 0;
          stepEnds = Date.now() + stepHold;
          countEl.hidden = false;
          paintDots(beat.step | 0);
          paintCount(stepHold);
          actionsEl.hidden = true;
          actionsEl.innerHTML = "";
          speakLine(beat.say);
          if (session.setStatus) session.setStatus(beat.say || beat.k || "");
          fit();
          requestAnimationFrame(() => fit());
        },
        sleep(ms) {
          return sleepMs(ms, session.signal, () => {
            paintCount(stepEnds - Date.now());
          });
        },
        async grab(beat) {
          let last;
          for (let i = 0; i < 8; i++) {
            try {
              const stamp = beat.k === "hold_doc_by_face" ? nonce : "";
              return await captureJpeg(session.video, { max: 1280, quality: 0.8, stamp });
            } catch (e) { last = e; await sleepMs(80, session.signal); }
          }
          throw last || new Error("no frame");
        },
      };
      const auto = !!(paced.auto || opts.auto);
      const indexes = [];
      for (const b of plan.beats) if (!indexes.includes(b.step)) indexes.push(b.step);
      function ask(buttons) {
        return new Promise((resolve, reject) => {
          if (session.signal && session.signal.aborted) { reject(abortErr()); return; }
          actionsEl.hidden = false;
          actionsEl.innerHTML = "";
          countEl.hidden = true;
          const done = (v) => {
            if (session.signal) session.signal.removeEventListener("abort", onAbort);
            resolve(v);
          };
          const onAbort = () => {
            if (session.signal) session.signal.removeEventListener("abort", onAbort);
            reject(abortErr());
          };
          if (session.signal) session.signal.addEventListener("abort", onAbort);
          for (const spec of buttons) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = spec.cls;
            btn.textContent = spec.label;
            btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); done(spec.id); };
            actionsEl.appendChild(btn);
          }
        });
      }
      if (!auto && indexes.length) {
        const first = plan.beats.find((b) => b.step === indexes[0]) || plan.steps[indexes[0]] || {};
        await io.onStep(Object.assign({ step: indexes[0], holdMs: 0 }, first));
        countEl.hidden = true;
        await ask([{ id: "start", label: ui.start || "Start", cls: "lt-cam-start" }]);
      }
      const frames = [];
      const retaken = new Set();
      let si = 0;
      while (si < indexes.length) {
        const step = indexes[si];
        let shot = [];
        try {
          shot = await runPlan({ expired: false, beats: beatsForStep(plan, step), steps: plan.steps }, io);
        } catch (e) {
          if (e && (e.name === "AbortError" || e.name === "ExpiredError")) throw e;
          if (session.setError) session.setError(e);
          shot = [];
        }
        if (!auto) {
          const buttons = [];
          if (!retaken.has(step)) buttons.push({ id: "retake", label: ui.retake || "Retake this step", cls: "sec lt-cam-retake" });
          buttons.push({ id: "next", label: ui.next || "Next", cls: "lt-cam-next" });
          const choice = await ask(buttons);
          if (choice === "retake" || !shot.length) {
            if (choice === "retake") retaken.add(step);
            continue;
          }
        }
        for (const f of shot) frames.push(f);
        si++;
      }
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch {}
      return { frames, device: { cam: camLabel } };
    },
  });

  window.LT = Object.assign(window.LT || {}, {
    Camera: { registerPlugin, open, devices, plugins: pluginIds, vendorUrl, guidedPlan, runGuided },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/camera.js", __lt_core_camera);
})();
