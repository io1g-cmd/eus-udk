LT.registerApp("engine/port/foundation/push", function (kernel, container, LT, target) {
  container.innerHTML = `<div style="padding:12px;font:13px var(--lt-font);color:var(--lt-text)">Push service starting…</div>`;
  const note = (t) => { const el = container.firstChild; if (el) el.textContent = t; };
  return (async () => {
    const enginePath = ["hub", "engine", "port", "foundation", "push", ".pkg", "engine"];
    // kernel.call spreads a bare array into arguments, so the path must be one argument.
    let text = await kernel.call("db.resolveText", [enginePath]);
    if (!text && kernel.local && kernel.local.get) text = await kernel.local.get("engine");
    if (!text && typeof window !== "undefined" && window.__EUS_HOST_FILES) text = window.__EUS_HOST_FILES["foundation/push-svc.js"];
    if (!text) { note("engine missing"); return; }
    const createPushService = new Function("module", "exports", text + "\nreturn module.exports.createPushService;")({ exports: {} }, {});
    const b64 = (s) => {
      const u = new TextEncoder().encode(String(s == null ? "" : s));
      let bin = "";
      for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
      return btoa(bin);
    };
    const unb64 = (s) => {
      if (!s) return "";
      const bin = atob(s);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(u);
    };
    const engine = createPushService({
      read: async () => {
        const r = await kernel.call("svc.file.read", { name: "state.json" });
        return (r && r.text) || "";
      },
      write: async (body) => {
        try {
          await kernel.call("svc.file.write", { name: "state.json", text: body });
          kernel.call("svc.log", { line: "saved " + String(body || "").length }).catch(() => {});
        } catch (e) {
          kernel.call("svc.log", { line: "save fail " + ((e && e.message) || e) }).catch(() => {});
          throw e;
        }
      },
      env: async (keys) => kernel.call("svc.env", { keys }),
      allowSandboxWithoutDeviceCheck: async () => {
        const cfg = await kernel.call("svc.config").catch(() => ({}));
        const row = cfg && cfg.push;
        return !row || row.allowSandboxWithoutDeviceCheck !== false;
      },
      request: async (q) => {
        let r;
        try {
          r = await kernel.call("svc.http2.request", {
            url: q.url, method: q.method || "POST", headers: q.headers || {}, body: b64(q.body || ""),
            timeoutMs: 12000,
          });
        } catch (e) {
          kernel.call("svc.log", { line: "http fail " + ((e && e.message) || e) }).catch(() => {});
          throw e;
        }
        const body = unb64(r && r.body);
        let reason = "";
        let message = "";
        try {
          const j = JSON.parse(body || "{}");
          reason = j.reason || "";
          if (j.error && typeof j.error === "object") {
            message = String(j.error.message || "");
            if (!reason) {
              const details = Array.isArray(j.error.details) ? j.error.details : [];
              const hit = details.find((d) => d && d.errorCode);
              reason = (hit && hit.errorCode) || j.error.status || "";
            }
          }
        } catch {}
        const status = Number(r && r.status) || 0;
        kernel.call("svc.log", { line: "http " + status + (reason ? " " + reason : "") }).catch(() => {});
        return { status, body, reason, message };
      },
    });
    await engine.ready;
    if (!globalThis.__ltPushOnce) globalThis.__ltPushOnce = new Set();
    const onceKey = (target && target.path) || "hub/engine/port/foundation/push";
    if (globalThis.__ltPushOnce.has(onceKey) || globalThis.__ltPushListening) return;
    globalThis.__ltPushOnce.add(onceKey);
    globalThis.__ltPushListening = true;
    await kernel.call("svc.peer.on", "push");
    const off = kernel.on("svc.peer", (ev) => {
      if (!ev || ev.ns !== "push") return;
      if (!container.isConnected) {
        kernel.call("svc.log", { line: "drop disconnected " + (ev.frame && ev.frame.t) }).catch(() => {});
        return;
      }
      kernel.call("svc.log", { line: "frame " + (ev.frame && ev.frame.t) }).catch(() => {});
      engine.onFrame(ev.from, ev.tid, ev.frame).catch((e) => {
        kernel.call("svc.log", { line: "frame fail " + ((e && e.message) || e) }).catch(() => {});
      });
    });
    let prevStats = "";
    const beat = setInterval(() => {
      if (!container.isConnected) {
        kernel.call("svc.log", { line: "push container gone" }).catch(() => {});
        clearInterval(beat); try { off(); } catch {} return;
      }
      const s = engine.stats();
      const line = "stats " + s.registrations + " " + s.sent + " " + s.ignored + " " + s.bans;
      if (line !== prevStats) {
        prevStats = line;
        kernel.call("svc.log", { line }).catch(() => {});
      }
      kernel.call("svc.report", { metrics: s }).catch(() => {});
      note("Push  reg " + s.registrations + "  sent " + s.sent + "  ignored " + s.ignored + "  bans " + s.bans);
    }, 2000);
    kernel.call("svc.log", { line: "push up" }).catch(() => {});
    note("Push service running");
  })().catch((e) => {
    const msg = String((e && e.message) || e);
    note(msg);
    kernel.call("svc.log", { line: "fail " + msg }).catch(() => {});
  });
});
