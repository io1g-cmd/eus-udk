// Runs before the EUS page. Installs window.EUSNative for this host only.
"use strict";
const fs = require("fs");
const path = require("path");

function hostDir() {
  const env = process.env.EUS_HOST_DIR;
  if (env && fs.existsSync(path.join(env, "svc.js"))) return env;
  const cands = [process.cwd()];
  try {
    const nw = require("nw.gui");
    if (nw.App && nw.App.startPath) cands.unshift(nw.App.startPath);
  } catch (_) {}
  for (const c of cands) {
    if (fs.existsSync(path.join(c, "svc.js"))) return c;
    const nested = path.join(c, "foundation", "host");
    if (fs.existsSync(path.join(nested, "svc.js"))) return nested;
  }
  return process.cwd();
}

function hostLog(line) {
  try {
    const dir = process.env.EUS_DATA;
    if (!dir) return;
    fs.appendFileSync(path.join(dir, "host.log"), new Date().toISOString() + " " + line + "\n");
  } catch (_) {}
}

const dir = hostDir();
hostLog("preload " + dir);
const { createNativeHost } = require(path.join(dir, "..", "native-host.js"));
const { attachServices } = require(path.join(dir, "svc.js"));
const protoPath = path.join(dir, "..", "euss-protocol.js");
window.__EUS_HOST_FILES = window.__EUS_HOST_FILES || {};
try { window.__EUS_HOST_FILES["foundation/euss-protocol.js"] = fs.readFileSync(protoPath, "utf8"); } catch (_) {}
try { window.__EUS_HOST_FILES["foundation/push-svc.js"] = fs.readFileSync(path.join(dir, "..", "push-svc.js"), "utf8"); } catch (_) {}
try { window.__EUS_HOST_FILES["foundation/procedures/eus-kyc.json"] = fs.readFileSync(path.join(dir, "..", "procedures", "eus-kyc.json"), "utf8"); } catch (_) {}
window.EUSNative = attachServices(createNativeHost({ loopback: true }), {
  dataDir: process.env.EUS_DATA || "",
  env: process.env,
});
// Large catalog files must not cross as one base64 string: this NW build segfaults past ~400KB.
(function stashLargeReads(native) {
  const orig = native.invoke.bind(native);
  let seq = 0;
  native.invoke = (method, params) => {
    const pending = orig(method, params);
    if (method !== "bundle.read") return pending;
    return Promise.resolve(pending).then((r) => {
      if (!r || !r.raw) return r;
      const id = "b" + (++seq);
      const bag = window.__EUS_BLOBS || (window.__EUS_BLOBS = Object.create(null));
      bag[id] = r.raw;
      return { found: true, b64: "eusblob:" + id };
    });
  };
})(window.EUSNative);
function shotReady(stream) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true;
    let done = false;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(stop); resolve(ok); };
    try { v.playsInline = true; v.srcObject = stream; v.play().catch(() => {}); } catch (_) { finish(false); return; }
    const stop = setTimeout(() => finish(v.videoWidth > 16), 2000);
    const tick = () => {
      if (done) return;
      if (v.videoWidth > 16) { finish(true); return; }
      requestAnimationFrame(tick);
    };
    tick();
  });
}
function pageShot(b) {
  let gui = null;
  try { gui = require("nw.gui"); } catch (_) { return null; }
  const win = gui && gui.Window && gui.Window.get && gui.Window.get();
  if (!win || typeof win.capturePage !== "function") return null;
  const canvas = document.createElement("canvas");
  canvas.width = b.w || 480;
  canvas.height = b.h || 270;
  const g = canvas.getContext("2d");
  if (!g || typeof canvas.captureStream !== "function") return null;
  const stream = canvas.captureStream(b.fps || 4);
  let on = true;
  const gap = Math.max(200, Math.round(1000 / (b.fps || 4)));
  const tick = () => {
    if (!on) return;
    let settled = false;
    const next = () => { if (on) setTimeout(tick, gap); };
    const timer = setTimeout(() => { if (!settled) { settled = true; next(); } }, 1500);
    try {
      win.capturePage((data) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!on || !data) { next(); return; }
        let blob;
        if (typeof Blob !== "undefined" && data instanceof Blob) blob = data;
        else if (typeof data === "string") {
          const clean = data.replace(/^data:.*?,/, "");
          const bin = Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
          blob = new Blob([bin], { type: "image/jpeg" });
        } else blob = new Blob([data], { type: "image/jpeg" });
        const done = () => next();
        if (typeof createImageBitmap === "function") {
          createImageBitmap(blob).then((bmp) => {
            if (on) {
              g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
              window.LT.latestFrameSeq = (window.LT.latestFrameSeq || 0) + 1;
              const seq = window.LT.latestFrameSeq;
              canvas.toBlob((jpeg) => {
                if (!jpeg || seq !== window.LT.latestFrameSeq) return;
                jpeg.arrayBuffer().then((buf) => {
                  const bytes = new Uint8Array(buf);
                  if (bytes.length > 32 && bytes.length < 80000) {
                    bytes._seq = seq;
                    window.LT.latestFrame = bytes;
                  }
                }).catch(() => {});
              }, "image/jpeg", 0.4);
            }
            if (bmp.close) bmp.close();
          }).catch(() => {}).then(done);
        } else done();
      }, { format: "jpeg", datatype: "buffer" });
    } catch (_) {
      if (!settled) { settled = true; clearTimeout(timer); next(); }
    }
  };
  tick();
  return {
    stream,
    stop() {
      on = false;
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    },
  };
}
(function installScreenSource() {
  const small = process.env.EUS_CAPTURE_SMALL === "1";
  window.LT = window.LT || {};
  window.LT.captureBudget = small ? { fps: 4, w: 480, h: 270 } : { fps: 8, w: 960, h: 540 };
  window.LT.screenSource = {
    available() {
      let gui = null;
      try { gui = require("nw.gui"); } catch (_) {}
      const win = gui && gui.Window && gui.Window.get && gui.Window.get();
      if (win && typeof win.capturePage === "function") return true;
      return !!(navigator.mediaDevices && (navigator.mediaDevices.getDisplayMedia || (window.chrome && chrome.desktopCapture)));
    },
    async start() {
      const b = window.LT.captureBudget || { fps: 8, w: 960, h: 540 };
      const shot = pageShot(b);
      if (shot && await shotReady(shot.stream)) return shot;
      if (shot) shot.stop();
      const md = navigator.mediaDevices;
      if (md && md.getDisplayMedia) {
        try {
          const stream = await md.getDisplayMedia({
            video: {
              frameRate: { ideal: b.fps, max: b.fps },
              width: { ideal: b.w, max: b.w },
              height: { ideal: b.h, max: b.h },
              displaySurface: "browser",
            },
            audio: false,
            preferCurrentTab: true,
            selfBrowserSurface: "include",
          });
          return { stream, stop() { try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {} } };
        } catch (_) {}
      }
      const desk = window.chrome && chrome.desktopCapture;
      if (desk && desk.chooseDesktopMedia && md && md.getUserMedia) {
        const id = await new Promise((resolve) => {
          try { desk.chooseDesktopMedia(["window", "screen"], (sid) => resolve(sid || "")); }
          catch (_) { resolve(""); }
        });
        if (!id) return null;
        const stream = await md.getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: "desktop",
              chromeMediaSourceId: id,
              maxFrameRate: b.fps,
              maxWidth: b.w,
              maxHeight: b.h,
            },
          },
        });
        return { stream, stop() { try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {} } };
      }
      return null;
    },
  };
})();
// Native desktop window controls (true OS fullscreen covering taskbar + windowed maximize).
(function installWindowControl() {
  let gui = null;
  try { gui = require("nw.gui"); } catch (_) { return; }
  const win = gui && gui.Window && gui.Window.get && gui.Window.get();
  if (!win) return;
  let maxed = false;
  try {
    win.on("maximize", () => { maxed = true; window.dispatchEvent(new CustomEvent("eus-win-max", { detail: { maximized: true } })); });
    win.on("restore", () => { maxed = false; window.dispatchEvent(new CustomEvent("eus-win-max", { detail: { maximized: false } })); });
    win.on("unmaximize", () => { maxed = false; window.dispatchEvent(new CustomEvent("eus-win-max", { detail: { maximized: false } })); });
    win.on("enter-fullscreen", () => { window.dispatchEvent(new CustomEvent("eus-win-fs", { detail: { fullscreen: true } })); });
    win.on("leave-fullscreen", () => { window.dispatchEvent(new CustomEvent("eus-win-fs", { detail: { fullscreen: false } })); });
  } catch (_) {}
  window.__EUS_WIN = {
    isFullscreen: () => !!win.isFullscreen,
    setFullscreen: (on) => { try { on ? win.enterFullscreen() : win.leaveFullscreen(); return true; } catch (_) { return false; } },
    toggleFullscreen: () => { try { win.toggleFullscreen(); return true; } catch (_) { return false; } },
    isMaximized: () => maxed,
    maximize: () => { try { if (win.isFullscreen) win.leaveFullscreen(); win.maximize(); maxed = true; return true; } catch (_) { return false; } },
    unmaximize: () => { try { win.unmaximize ? win.unmaximize() : win.restore(); maxed = false; return true; } catch (_) { return false; } },
    toggleMaximize: () => {
      try {
        if (win.isFullscreen) win.leaveFullscreen();
        if (maxed) { win.unmaximize ? win.unmaximize() : win.restore(); maxed = false; }
        else { win.maximize(); maxed = true; }
        return true;
      } catch (_) { return false; }
    },
  };
})();
try {
  const data = process.env.EUS_DATA;
  if (data) {
    const note = path.join(data, "library.json");
    if (fs.existsSync(note)) {
      const j = JSON.parse(fs.readFileSync(note, "utf8"));
      if (j && j.dir) {
        window.LT = window.LT || {};
        window.LT.BUNDLED_SOURCES = [{ prefix: Array.isArray(j.prefix) ? j.prefix : ["hub", "engine", "knowledge"], dir: String(j.dir) }];
      }
    }
  }
} catch (_) {}
