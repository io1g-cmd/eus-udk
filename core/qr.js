// core/qr.js — QR encode (qrcodegen) + qr-scanner camera plugin for LT.Camera.
// Desktop Chrome may use native BarcodeDetector; phones (iOS WKWebView file://) need legacy build with inlined worker.
(function __lt_core_qr(){
  const QR_SCANNER_LOCAL = "vendor/qr-scanner.legacy.min.js";
  const QR_SCANNER_UMD = "vendor/qr-scanner.umd.min.js";
  const QR_SCANNER_CDN = "https://cdn.jsdelivr.net/npm/qr-scanner@1.4.2/qr-scanner.umd.min.js";
  let scannerSrc = "";

  // LT.Camera owns vendorUrl; camera.js loads before qr.js wherever the scanner is reachable.
  const vendorUrl = (name) => LT.Camera.vendorUrl(name);

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof document === "undefined") return reject(new Error("no DOM"));
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error("load failed: " + src));
      document.head.appendChild(s);
    });
  }

  async function ensureScanner(ctx) {
    if (typeof window.QrScanner === "function") {
      scannerSrc = scannerSrc || vendorUrl(QR_SCANNER_LOCAL);
      return window.QrScanner;
    }
    const tries = [
      { src: vendorUrl(QR_SCANNER_LOCAL), origin: "vendor-legacy" },
      { src: vendorUrl(QR_SCANNER_UMD), origin: "vendor" },
      { src: QR_SCANNER_CDN, origin: "cdn" },
    ];
    let last;
    for (const t of tries) {
      try {
        await loadScript(t.src);
        if (typeof window.QrScanner === "function") {
          scannerSrc = t.src;
          if (ctx) ctx.setInfo({ scannerSrc: t.src, scannerOrigin: t.origin });
          return window.QrScanner;
        }
      } catch (e) { last = e; }
    }
    throw last || new Error("qr-scanner unavailable (legacy + umd + cdn failed)");
  }

  function requireQrcodegen() {
    if (typeof window.qrcode !== "function") throw new Error("vendor/qrcodegen.js missing");
    return window.qrcode;
  }

  function makeQr(text) {
    const qrcode = requireQrcodegen();
    const qr = qrcode(0, "M");
    qr.addData(String(text));
    qr.make();
    return qr;
  }

  function encode(text) {
    const qr = makeQr(text);
    const n = qr.getModuleCount();
    const m = [];
    for (let y = 0; y < n; y++) {
      const row = [];
      for (let x = 0; x < n; x++) row.push(qr.isDark(y, x) ? 1 : 0);
      m.push(row);
    }
    return m;
  }

  function svg(text, px) {
    const qr = makeQr(text);
    const s = px || 180;
    const n = qr.getModuleCount();
    const cell = s / (n + 8);
    let d = "";
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (qr.isDark(y, x)) {
          d += `<rect x="${((x + 4) * cell).toFixed(2)}" y="${((y + 4) * cell).toFixed(2)}" width="${cell + 0.4}" height="${cell + 0.4}"/>`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/>${d}</svg>`;
  }

  const PATH_ROOTS = new Set(["profile", "contact", "key", "topic"]);
  function fromUrl(s) {
    let u;
    try { u = new URL(s); } catch { return null; }
    for (const k of ["card", "c", "eus"]) {
      const v = u.searchParams.get(k);
      if (v) { const c = parseCard(v); if (c) return c; }
    }
    const tid = u.searchParams.get("tid") || u.searchParams.get("traceid");
    const pub = u.searchParams.get("pub") || u.searchParams.get("key");
    if (tid && pub && /^[0-9a-f]{64}$/i.test(pub)) return { tid, pub: pub.toLowerCase() };
    const rest = decodeURIComponent((u.protocol === "eus:" || u.protocol === "linetree:" ? u.host : "") + u.pathname + (u.hash ? "/" + u.hash.slice(1) : ""));
    return fromPath(rest);
  }
  function fromPath(s) {
    const segs = String(s).split("/").filter(Boolean);
    const at = segs.findIndex((x, i) => /^eus1$/i.test(x) && /^[0-9a-f]{64}$/i.test(segs[i + 2] || ""));
    if (at >= 0) return { tid: segs[at + 1], pub: segs[at + 2].toLowerCase() };
    for (let i = 0; i + 2 < segs.length; i++) {
      if (PATH_ROOTS.has(segs[i]) && /^[0-9a-f]{64}$/i.test(segs[i + 2])) return { tid: segs[i + 1], pub: segs[i + 2].toLowerCase() };
    }
    return null;
  }

  /** Card text → { tid, pub }: eus1/<tid>/<pub>, <tid>/<pub>, JSON, a LineTree path (profile|contact|key|topic/<tid>/<pub>/…), or a URL carrying any of these. */
  function parseCard(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    let m = s.match(/^eus1\/([^/\s]+)\/([0-9a-f]{64})$/i);
    if (m) return { tid: m[1], pub: m[2].toLowerCase() };
    m = s.match(/^([^/\s]+)\/([0-9a-f]{64})$/i);
    if (m) return { tid: m[1], pub: m[2].toLowerCase() };
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return fromUrl(s);
    if (s.includes("/")) { const p = fromPath(s); if (p) return p; }
    try {
      const j = JSON.parse(s);
      if (j && j.pub && /^[0-9a-f]{64}$/i.test(j.pub)) {
        return { tid: String(j.tid || j.traceid || ""), pub: String(j.pub).toLowerCase() };
      }
    } catch { /* not json */ }
    const lines = s.split(/\s+/).filter(Boolean);
    const pub = lines.find((x) => /^[0-9a-f]{64}$/i.test(x));
    if (pub) return { tid: lines.find((x) => x !== pub) || "", pub: pub.toLowerCase() };
    return null;
  }

  function hitData(result) {
    if (typeof result === "string") return result;
    if (result && result.data != null) return String(result.data);
    return "";
  }

  async function decodeFrame(img) {
    const QrScanner = await ensureScanner();
    if (!img) return null;
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d").putImageData(img, 0, 0);
    const r = await QrScanner.scanImage(c, { returnDetailedScanResult: true });
    return hitData(r);
  }

  if (window.LT && LT.Camera && LT.Camera.registerPlugin) {
    LT.Camera.registerPlugin("qr", {
      label: "QR code",
      mode: "stream",
      engine: "qr-scanner@1.4.2",
      async prepare(ctx) {
        await ensureScanner(ctx);
        ctx.setInfo({
          engine: "qr-scanner",
          encoder: "qrcodegen@1.4.4",
          scannerOrigin: scannerSrc.includes("cdn.jsdelivr") ? "cdn"
            : scannerSrc.includes("legacy") ? "vendor-legacy" : "vendor",
          scannerSrc,
          state: "ready",
        });
      },
      start(_state, session) {
        return ensureScanner(session).then((QrScanner) => new Promise((resolve, reject) => {
          let scanner = null;
          let settled = false;
          let tickPlaying = null;
          let tickTime = null;

          const teardown = () => {
            if (tickPlaying) {
              session.video.removeEventListener("playing", tickPlaying);
              tickPlaying = null;
            }
            if (tickTime) {
              session.video.removeEventListener("timeupdate", tickTime);
              tickTime = null;
            }
            if (scanner) {
              const s = scanner;
              scanner = null;
              try { s.stop(); } catch {}
              try { s.destroy(); } catch {}
            }
            try {
              const so = session.video.srcObject;
              if (so && so.getTracks) so.getTracks().forEach((t) => { try { t.stop(); } catch {} });
              session.video.srcObject = null;
            } catch {}
          };

          const finish = (fn, arg) => {
            if (settled) return;
            settled = true;
            session.signal.removeEventListener("abort", onAbort);
            teardown();
            fn(arg);
          };
          const onAbort = () => finish(reject, abortErr());
          session.signal.addEventListener("abort", onAbort);
          session.onCleanup(teardown);
          const tick = () => { session.onFrame && session.onFrame(); };
          tickPlaying = tick;
          tickTime = tick;
          session.video.addEventListener("playing", tickPlaying);
          session.video.addEventListener("timeupdate", tickTime);
          try {
            scanner = new QrScanner(session.video, (result) => {
              const data = hitData(result);
              if (!data) return;
              session.setInfo({ state: "hit", last: data.slice(0, 48) });
              finish(resolve, data);
            }, {
              preferredCamera: "environment",
              maxScansPerSecond: 10,
              highlightScanRegion: false,
              highlightCodeOutline: false,
              returnDetailedScanResult: true,
            });
            scanner.start().then(() => {
              session.setStatus("point at QR");
              session.setInfo({ state: "scanning", maxFps: 10, scannerSrc });
              tick();
            }).catch((e) => finish(reject, e));
          } catch (e) { finish(reject, e); }
        }));
      },
    });
  }

  function abortErr() {
    try { return new DOMException("scan cancelled", "AbortError"); }
    catch { const e = new Error("scan cancelled"); e.name = "AbortError"; return e; }
  }

  window.LT = Object.assign(window.LT || {}, { QR: {
    svg, encode, parseCard, decodeFrame, ensureScanner,
    packCard(tid, pub) { return "eus1/" + tid + "/" + pub; },
  } });
  if (window.LT && LT.registerSource) LT.registerSource("core/qr.js", __lt_core_qr);
})();
