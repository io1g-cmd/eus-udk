LT.registerApp("engine/port/foundation/signal", function (kernel, container, LT, target) {
  container.innerHTML = `<div style="padding:12px;font:13px var(--lt-font);color:var(--lt-text)">Signal service starting…</div>`;
  const note = (t) => { const el = container.firstChild; if (el) el.textContent = t; };
  return (async () => {
    kernel.call("svc.log", { line: "signal boot" }).catch((e) => {
      try { window.top.hostLog("signal boot fail " + ((e && e.message) || e)); } catch {}
    });
    const protoPath = ["hub", "engine", "port", "foundation", "signal", ".pkg", "protocol"];
    let text = await kernel.call("db.resolveText", protoPath);
    if (!text && kernel.local && kernel.local.get) text = await kernel.local.get("protocol");
    if (!text) { note("protocol missing"); return; }
    const createEuss = new Function("module", "exports", text + "\nreturn module.exports.createEuss;")({ exports: {} }, {});
    const verify = async (pub, msg, sig) => {
      try {
        return !!(await kernel.call("svc.verify", { pub, msg, sig }));
      } catch (e) {
        kernel.call("svc.log", { line: "verify throw " + ((e && e.message) || e) }).catch(() => {});
        return false;
      }
    };
    let bps = 3072;
    try {
      const env = await kernel.call("svc.env", { keys: ["EUSS_BRIDGE_BPS", "EUSS_PORT"] });
      if (env && env.EUSS_BRIDGE_BPS) bps = Number(env.EUSS_BRIDGE_BPS) || bps;
    } catch {}
    const engine = createEuss({
      verify, bps,
      uid: () => Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2),
    });
    kernel.svc("signal", {
      ipOf(q) {
        const pub = q && typeof q === "object" ? q.pub : q;
        return { ip: engine.ipOf(pub) || "" };
      },
    }, {
      _hint: "login address of a session on this signal",
      ipOf: { hint: "current login IP for a pub", sig: "<pub>", readOnly: true },
    });
    const cfg = await kernel.call("svc.config").catch(() => ({}));
    let port = Number((cfg.signal && cfg.signal.port) || (target && target.port) || 3793);
    async function listen(p) {
      return kernel.call("svc.ws.listen", { port: p });
    }
    let bound;
    try { bound = await listen(port); }
    catch (e) {
      const busy = (err) => /EADDRINUSE|address already in use/i.test(String((err && err.message) || err));
      if (port === 3793) {
        port = 3893;
        try { bound = await listen(port); }
        catch (e2) {
          if (busy(e2)) { note("Signal already listening on :" + port); return; }
          throw e2;
        }
        await kernel.call("svc.config", { signal: { enabled: true, port } }).catch(() => {});
      } else if (busy(e)) {
        note("Signal already listening on :" + port);
        return;
      } else throw e;
    }
    const id = bound.id;
    note("Signal listening on :" + bound.port);
    await kernel.call("svc.log", { line: "listen :" + bound.port }).catch(() => {});
    async function sendAll(list) {
      for (const r of list || []) {
        await kernel.call("svc.ws.send", { conn: r.conn, data: JSON.stringify(r.msg) });
      }
    }
    const tails = new Map();
    const off = kernel.on("svc.ws", (ev) => {
      if (!ev || ev.id !== id) return;
      if (ev.event === "open") { engine.open(ev.conn, ev.ip || ""); return; }
      if (ev.event === "close") { sendAll(engine.close(ev.conn)).catch(() => {}); tails.delete(ev.conn); return; }
      if (ev.event !== "msg") return;
      const prev = tails.get(ev.conn) || Promise.resolve();
      const next = prev.then(async () => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        await sendAll(await engine.message(ev.conn, m));
      }).catch(() => {});
      tails.set(ev.conn, next);
    });
    const beat = setInterval(() => {
      if (!container.isConnected) { clearInterval(beat); try { off(); } catch {} return; }
      const h = engine.health();
      kernel.call("svc.report", { metrics: { port: bound.port, sessions: h.sessions, bridges: h.bridges, bytesOut: h.bytesOut, loginOk: h.loginOk } }).catch(() => {});
      note("Signal :" + bound.port + "  sessions " + h.sessions + "  bridges " + h.bridges);
    }, 2000);
  })().catch((e) => {
    const msg = String((e && e.message) || e);
    note(msg);
    kernel.call("svc.log", { line: "fail " + msg }).catch(() => {});
    try { if (window.hostLog) window.hostLog("signal " + msg); } catch {}
  });
});
