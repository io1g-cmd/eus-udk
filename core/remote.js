// core/remote.js — consent, coordinates and injected input for help on an existing call.
// The picture and the ctl channel belong to the call (core/media.js). This file does not open a peer connection.
(function __lt_core_remote() {
  const IDLE_MS = 30 * 60 * 1000;
  const KINDS = { down: 1, move: 1, up: 1, wheel: 1, key: 1, text: 1 };

  function zhLabel(en, hant, hans) {
    if (window.LT && LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
    let l = "en";
    try { l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase(); } catch {}
    if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
    return l.startsWith("zh") ? hans : en;
  }
  const clamp01 = (n) => { n = Number(n); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0; };
  const pathKey = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).filter(Boolean).join("/");
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function parseCtl(j) {
    if (!j || typeof j !== "object") return null;
    if (j.t === "rc.ptr") return { t: "rc.ptr", x: clamp01(j.x), y: clamp01(j.y), tap: !!j.tap };
    if (j.t === "rc.in") {
      const kind = String(j.kind || "");
      if (!KINDS[kind]) return null;
      return {
        t: "rc.in", kind, x: clamp01(j.x), y: clamp01(j.y),
        button: j.button | 0, key: String(j.key || "").slice(0, 32), code: String(j.code || "").slice(0, 32),
        ctrl: !!j.ctrl, meta: !!j.meta, shift: !!j.shift, alt: !!j.alt,
        text: String(j.text || "").slice(0, 400), dx: Number(j.dx) || 0, dy: Number(j.dy) || 0,
      };
    }
    return null;
  }
  function mayInject(sess, frame) {
    const f = frame && frame.t ? (parseCtl(frame) || null) : parseCtl(frame);
    if (!f || !sess || sess.phase !== "live" || sess.ended) return false;
    if (f.t === "rc.ptr") return true;
    if (f.t === "rc.in") return !!sess.control;
    return false;
  }
  function grantCovers(check, wantControl) {
    if (!check || !check.ok || check.role !== "remote") return { view: false, control: false };
    const can = Array.isArray(check.can) ? check.can : [];
    const has = (v) => can.includes("*") || can.includes(v);
    const view = has("view");
    return { view, control: !!(wantControl && has("control")) };
  }
  function idleDue(last, now, ms) {
    return Number(now) - Number(last) >= (ms == null ? IDLE_MS : ms);
  }
  function scopeBox(view, scope) {
    const v = view || { vw: 0, vh: 0, apps: [] };
    const sc = (scope && scope.scope) || "eus";
    if (sc === "app") {
      const key = pathKey(scope.app);
      const hit = (v.apps || []).find((a) => pathKey(a.path) === key);
      if (!hit || !hit.rect) return null;
      const r = hit.rect;
      return { left: r.x, top: r.y, width: r.w, height: r.h };
    }
    if (sc === "region") {
      const n = scope.rect || {};
      return { left: clamp01(n.x) * v.vw, top: clamp01(n.y) * v.vh, width: clamp01(n.w == null ? 0 : n.w) * v.vw, height: clamp01(n.h == null ? 0 : n.h) * v.vh };
    }
    return { left: 0, top: 0, width: v.vw, height: v.vh };
  }
  function mapPoint(box, x, y) {
    if (!box || !(box.width > 0) || !(box.height > 0)) return null;
    return { x: box.left + clamp01(x) * box.width, y: box.top + clamp01(y) * box.height };
  }
  function protectedHit(el) {
    if (!el) return false;
    try {
      if (window.LT && LT.Gate && typeof LT.Gate.protectedEl === "function" && LT.Gate.protectedEl(el)) return true;
    } catch {}
    if (typeof el.closest === "function" && el.closest("[data-lt-protect],[data-lt-hostonly]")) return true;
    return false;
  }
  function who(p) {
    const o = p && (p.to || p.peer || p) || {};
    const pub = String(o.pub || "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(pub)) return null;
    return { pub, tid: String(o.tid || o.traceid || "") };
  }
  const VIEW_TITLE = "Remote desktop";
  function parseWho(s) {
    const raw = String(s || "").trim();
    const i = raw.lastIndexOf("/");
    if (i <= 0) return null;
    const pub = raw.slice(i + 1).toLowerCase();
    const tid = raw.slice(0, i);
    if (!/^[0-9a-f]{64}$/.test(pub)) return null;
    return { tid, pub };
  }
  function parseTtl(v) {
    if (v == null || v === "") return 3600000;
    const m = /^(\d+)(ms|s|m|h|d)?$/.exec(String(v).trim());
    if (!m) return null;
    const n = Number(m[1]);
    const mul = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2] || "ms"];
    const ms = n * mul;
    if (!Number.isFinite(ms) || ms < 0) return null;
    return ms;
  }
  async function hostCommand(k, req) {
    const op = String((req && req.op) || "");
    if (op === "grant") {
      const who = parseWho(req.who) || { tid: String(req.tid || ""), pub: String(req.pub || "").toLowerCase() };
      if (!/^[0-9a-f]{64}$/.test(who.pub)) return { ok: false, error: "need tid/pub" };
      const ttl = parseTtl(req.ttl);
      if (ttl == null) return { ok: false, error: "bad ttl" };
      const can = req.control ? ["view", "control"] : ["view"];
      const r = await k.call("key.grant", { to: who.pub, tid: who.tid, role: "remote", can, on: ["*"], ttl, note: "remote desktop" });
      return { ok: true, op, tid: who.tid, pub: who.pub, can: r.can, exp: r.exp, path: r.path };
    }
    if (op === "list") {
      const rows = await k.call("key.issued");
      const grants = (Array.isArray(rows) ? rows : []).filter((row) => row && row.role === "remote").map((row) => ({
        tid: row.subTid || "", pub: row.sub, can: row.can, exp: row.exp || 0, ok: !!row.ok, path: row.path,
      }));
      return { ok: true, op, grants };
    }
    if (op === "revoke") {
      const who = parseWho(req.who) || (req.pub ? { pub: String(req.pub).toLowerCase(), tid: "" } : null);
      if (req.path) await k.call("key.revoke", { path: req.path });
      else if (who && who.pub) await k.call("key.revoke", { to: who.pub, role: "remote" });
      else return { ok: false, error: "need tid/pub" };
      return { ok: true, op, pub: (who && who.pub) || "" };
    }
    return { ok: false, error: "unknown op" };
  }

  /** Host-side state. start() uses the call already open with that person (media.ensureCall + setScreen). */
  function attach(o) {
    const media = o.media;
    const s = {
      phase: "consent", control: false, mode: "consent", last: o.now || 0, ended: false,
      audit: [], peer: who(o) || o.peer || null, scope: o.scope || { scope: "eus" },
      role: "host", pointer: null, lastInject: null, room: "", startedCall: false,
    };
    const g = grantCovers(o.grant, !!o.wantControl);
    if (g.view) { s.phase = "live"; s.mode = "key"; s.control = g.control; s.audit.push({ t: "key" }); }
    return {
      get phase() { return s.phase; },
      get control() { return s.control; },
      get ended() { return s.ended; },
      get pointer() { return s.pointer; },
      get lastInject() { return s.lastInject; },
      get audit() { return s.audit; },
      get last() { return s.last; },
      get mode() { return s.mode; },
      raw: s,
      allowView() { if (!s.ended && s.phase === "consent") { s.phase = "live"; s.audit.push({ t: "consent" }); } },
      allowControl() { if (s.phase === "live" && !s.ended) { s.control = true; s.audit.push({ t: "control" }); return true; } return false; },
      note(now) { s.last = now; },
      onCtl(frame, now) {
        if (now != null) s.last = now;
        const f = parseCtl(frame);
        if (!mayInject(s, f || frame)) return { ok: false, frame: f };
        if (f.t === "rc.ptr") s.pointer = f;
        else s.lastInject = f;
        return { ok: true, frame: f };
      },
      tick(now, ms) {
        if (s.phase !== "live" || s.ended) return false;
        if (!idleDue(s.last, now, ms)) return false;
        s.phase = "ended"; s.ended = true; s.audit.push({ t: "idle" });
        return true;
      },
      async start(extra) {
        if (s.phase !== "live" || s.ended) return { ok: false };
        const had = !!(extra && extra.hadCall);
        const call = await media.ensureCall({ peer: s.peer, to: s.peer, video: false });
        s.room = call && (call.room || call.id) || "";
        s.startedCall = !had;
        await media.setScreen(extra && extra.share);
        if (media.ctl && s.peer) {
          const msg = { t: "rc.on", scope: s.scope.scope || "eus", control: !!s.control };
          for (let i = 0; i < 40; i++) {
            if (s.ended) return { ok: false };
            let sent = false;
            try { sent = media.ctl(s.peer.pub, msg); } catch { sent = false; }
            if (sent && typeof sent.then === "function") sent = await sent;
            if (sent) break;
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        s.audit.push({ t: "share", room: s.room });
        return { ok: true, room: s.room };
      },
      async stop(why) {
        if (s.ended && why !== "idle") return;
        s.phase = "ended"; s.ended = true; s.audit.push({ t: why || "stop" });
        try { if (media.ctl && s.peer) media.ctl(s.peer.pub, { t: "rc.off" }); } catch {}
        try { if (media.setScreen) await media.setScreen({ kind: "stop" }); } catch {}
        try { if (s.startedCall && media.end) await media.end(); } catch {}
      },
    };
  }

  function ensureStyle() {
    if (document.getElementById("lt-remote-style")) return;
    const el = document.createElement("style");
    el.id = "lt-remote-style";
    el.textContent = `
      #lt-remote-banner,#lt-remote-consent,#lt-remote-view,#lt-remote-pick{font:16px/1.35 system-ui,sans-serif}
      #lt-remote-banner{position:fixed;top:0;left:0;right:0;z-index:2147483646;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;
        padding:10px 12px calc(10px + var(--lt-sat,0px));background:#111;color:#fff;pointer-events:auto}
      #lt-remote-banner button,#lt-remote-view button,#lt-remote-consent button{min-height:44px;border:0;border-radius:10px;padding:8px 14px;font:inherit;font-weight:650;cursor:pointer;color:#fff}
      #lt-remote-banner [data-a=stop],#lt-remote-view [data-a=stop]{background:#e5484d;color:#fff}
      #lt-remote-banner [data-a=allow],#lt-remote-consent [data-a=see],#lt-remote-consent [data-a=allow]{background:#30a46c;color:#fff}
      #lt-remote-view button{background:transparent;color:#fff;border:1px solid rgba(255,255,255,.35)}
      #lt-remote-view button.on{background:#fff;color:#111;border-color:#fff}
      #lt-remote-consent{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;padding:12px}
      #lt-remote-consent .card{width:min(440px,100%);background:var(--lt-surface,#fff);color:var(--lt-text,#111);border-radius:16px;padding:18px 16px 14px}
      #lt-remote-consent h2{margin:0 0 8px;font-size:20px;color:inherit}
      #lt-remote-consent p{margin:0 0 12px;color:inherit}
      #lt-remote-consent .row{display:flex;flex-direction:column;gap:8px}
      #lt-remote-consent [data-a=no]{background:transparent;color:var(--lt-muted,#444);font-weight:500}
      #lt-remote-consent .row > button{background:var(--lt-surface-2,#f4f6f9);color:var(--lt-text,#111);font-weight:500}
      #lt-remote-consent .row > button:first-child{background:#30a46c;color:#fff;font-weight:650}
      #lt-remote-view form{display:flex;gap:8px;width:min(440px,100%)}
      #lt-remote-view form[hidden]{display:none}
      #lt-remote-view input{flex:1;min-height:44px;border-radius:10px;border:0;padding:8px 12px;font:inherit;color:#111;background:#fff}
      body.lt-remote-on .lt-av-hd,body.lt-remote-on .lt-av-ctl,body.lt-remote-on .lt-av-ears{display:none !important}
      body.lt-remote-on .lt-av-grid{position:absolute !important;inset:0 0 72px 0 !important}
      body.lt-remote-on .lt-av-tile{left:0 !important;top:0 !important;width:100% !important;height:100% !important;transform:none !important}
      body.lt-remote-on .lt-av-tile video{object-fit:contain;transform-origin:center center}
      .lt-remote-ptr{position:fixed;z-index:2147483645;pointer-events:none;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:3px solid #e5484d;box-shadow:0 0 0 2px #fff}
      .lt-remote-ptr b{position:absolute;left:16px;top:-6px;background:#e5484d;color:#fff;border-radius:8px;padding:2px 6px;font-size:12px;white-space:nowrap}
      .lt-remote-rip{position:fixed;z-index:2147483644;pointer-events:none;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid #e5484d;animation:lt-remote-rip .6s ease-out forwards}
      @keyframes lt-remote-rip{to{transform:scale(2.2);opacity:0}}
      #lt-remote-view{position:fixed;left:0;right:0;bottom:0;z-index:2147483644;display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;padding:10px 12px calc(12px + var(--lt-sab,0px));background:rgba(0,0,0,.82);color:#fff}
      #lt-remote-view [data-a=stop]{background:#e5484d;color:#fff;border-color:#e5484d}
      #lt-remote-pic{position:fixed;z-index:2147483643;object-fit:fill;pointer-events:auto;background:#111}
      #lt-remote-pick{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center}
      #lt-remote-pick .card{width:min(440px,100%);background:var(--lt-surface,#fff);color:var(--lt-text,#111);border-radius:16px 16px 0 0;padding:16px;box-sizing:border-box}
      #lt-remote-pick h2{margin:0 0 6px;font-size:20px;color:inherit}
      #lt-remote-pick .lt-remote-pick-note{margin:0 0 10px;font-size:13px;line-height:1.4;color:var(--lt-muted,#5c6570)}
      #lt-remote-pick #lt-remote-apps{margin:4px 0 8px;padding-left:8px}
      #lt-remote-pick #lt-remote-apps p{margin:8px 0;color:var(--lt-muted,#5c6570);font-size:14px}
      #lt-remote-pick button{display:block;width:100%;text-align:left;min-height:48px;margin:6px 0;border-radius:10px;border:1px solid var(--lt-border,#ddd);background:var(--lt-surface-2,#f4f6f9);color:var(--lt-text,#111);font:inherit;font-size:17px;font-weight:500;padding:8px 12px;cursor:pointer;box-sizing:border-box}
      #lt-remote-pick button:active{opacity:.85}
      #lt-remote-pick button[data-a=no]{text-align:center;background:transparent;color:var(--lt-muted,#5c6570);border-color:transparent;font-weight:600}
    `;
    document.head.appendChild(el);
  }

  function mount(k) {
    const media = () => k._media;
    function p2pPeer(pub) {
      const p2p = k.p2p;
      if (!p2p || !p2p.byPub) return null;
      const want = String(pub || "").toLowerCase();
      const direct = p2p.byPub.get(pub) || p2p.byPub.get(want);
      if (direct) return direct;
      for (const p of p2p.byPub.values()) if (p && String(p.pub || "").toLowerCase() === want) return p;
      return null;
    }
    function rtcCtlOpen(pub) {
      const m = media();
      const r = m && m.cur && !m.cur.ended && m.cur.kind === "call" ? m.cur : null;
      const person = r && r.peers && r.peers.get && r.peers.get(pub);
      const dc = person && person.link && person.link.dc;
      return !!(dc && dc.readyState === "open");
    }
    async function sendCtl(pub, msg) {
      const m = media();
      try {
        let r = m && typeof m.ctl === "function" ? m.ctl(pub, msg) : k.call("media.ctl", { pub, msg });
        if (r && typeof r.then === "function") r = await r;
        if (r) return true;
      } catch {}
      const peer = p2pPeer(pub);
      if (!peer || typeof peer.send !== "function") return false;
      try { return !!peer.send(msg, null); } catch { return false; }
    }
    let host = null;
    let view = null;
    let idleT = 0;
    const seenGo = new Set();

    async function audit(entry) {
      const list = (await k.local.get(["os", "audit", "remote"]).catch(() => null)) || [];
      list.push(Object.assign({ ts: Date.now() }, entry));
      if (list.length > 200) list.splice(0, list.length - 200);
      await k.local.set(["os", "audit", "remote"], list).catch(() => {});
      try { k.emit("remote", entry); } catch {}
    }
    function peerName(p) { return (p && (p.tid || p.name)) || "Someone"; }

    function banner(s) {
      ensureStyle();
      let el = document.getElementById("lt-remote-banner");
      if (!el) { el = document.createElement("div"); el.id = "lt-remote-banner"; el.setAttribute("data-lt-protect", "1"); document.body.appendChild(el); }
      const verb = s.control
        ? zhLabel("is controlling", "正在控制", "正在控制")
        : zhLabel("is viewing", "正在觀看", "正在观看");
      const allow = s.control ? "" : `<button type="button" data-a="allow">${esc(zhLabel("Allow control", "允許控制", "允许控制"))}</button>`;
      el.innerHTML = `<span>${esc(peerName(s.peer))} ${esc(verb)}</span>${allow}<button type="button" data-a="stop">${esc(zhLabel("Stop", "停止", "停止"))}</button>`;
      el.onclick = (e) => {
        const b = e.target.closest("[data-a]");
        if (!b || !host) return;
        const pub = host.raw.peer && host.raw.peer.pub;
        if (b.getAttribute("data-a") === "stop") { audit({ t: "stop", pub }); finish("stop"); }
        if (b.getAttribute("data-a") === "allow") {
          host.allowControl();
          if (pub) sendCtl(pub, { t: "rc.ctl", on: true });
          banner(host.raw);
          audit({ t: "control", pub });
        }
      };
    }
    function pointerAt(p, name, tap) {
      ensureStyle();
      let el = document.querySelector(".lt-remote-ptr");
      if (!el) { el = document.createElement("div"); el.className = "lt-remote-ptr"; el.innerHTML = "<b></b>"; document.body.appendChild(el); }
      el.style.left = p.x + "px"; el.style.top = p.y + "px";
      el.querySelector("b").textContent = name || "";
      if (tap) {
        const r = document.createElement("div");
        r.className = "lt-remote-rip"; r.style.left = p.x + "px"; r.style.top = p.y + "px";
        document.body.appendChild(r);
        setTimeout(() => { try { r.remove(); } catch {} }, 700);
      }
    }
    function clearChrome() {
      for (const id of ["lt-remote-banner", "lt-remote-view"]) {
        const el = document.getElementById(id);
        if (el) el.remove();
      }
      for (const el of document.querySelectorAll(".lt-remote-ptr,.lt-remote-rip")) el.remove();
      const pic = document.getElementById("lt-remote-pic");
      if (pic) { try { if (pic.dataset.url) URL.revokeObjectURL(pic.dataset.url); } catch {} pic.remove(); }
      try { document.body.classList.remove("lt-remote-on"); } catch {}
    }
    function armIdle(s) {
      clearInterval(idleT);
      idleT = setInterval(() => {
        if (!host || host.raw.ended) return;
        if (host.tick(Date.now())) { audit({ t: "idle", pub: host.raw.peer && host.raw.peer.pub }); finish("idle"); return; }
        if (host.raw.mode === "key" && host.raw.peer) {
          const pub = host.raw.peer.pub;
          const want = !!host.raw.control;
          grantFor(pub, want).then((g) => {
            if (!host || host.raw.ended || !host.raw.peer || host.raw.peer.pub !== pub) return;
            const c = grantCovers(g, want);
            if (!c.view || (want && !c.control)) { audit({ t: "revoke", pub }); finish("revoke"); }
          }).catch(() => {});
        }
      }, 15000);
      void s;
    }
    async function finish(why) {
      const s = host;
      host = null;
      clearInterval(idleT);
      clearChrome();
      if (s) await s.stop(why);
    }

    function hit(nx, ny, scope) {
      const shell = window.LT && LT.shellRemote;
      if (shell && shell.hit) return shell.hit(nx, ny, scope);
      const box = scopeBox({ vw: window.innerWidth, vh: window.innerHeight, apps: shell && shell.apps ? shell.apps() : [] }, scope);
      const p = mapPoint(box || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }, nx, ny);
      if (!p) return null;
      return { x: p.x, y: p.y, el: document.elementFromPoint(p.x, p.y) };
    }
    function insertText(el, text) {
      if (!el || !text) return;
      if (el.isContentEditable) { try { document.execCommand("insertText", false, text); } catch {} return; }
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return;
      const start = el.selectionStart == null ? el.value.length : el.selectionStart;
      const end = el.selectionEnd == null ? el.value.length : el.selectionEnd;
      if (typeof el.setRangeText === "function") el.setRangeText(text, start, end, "end");
      else {
        try { if (!document.execCommand("insertText", false, text)) throw new Error("no"); }
        catch { el.value = el.value.slice(0, start) + text + el.value.slice(end); }
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    }
    function fire(el, x, y, f) {
      const common = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
      if (f.kind === "down" || f.kind === "move" || f.kind === "up") {
        const map = { down: ["pointerdown", "mousedown"], move: ["pointermove", "mousemove"], up: ["pointerup", "mouseup"] };
        const [pn, mn] = map[f.kind];
        const buttons = f.kind === "up" ? 0 : 1;
        try { el.dispatchEvent(new PointerEvent(pn, Object.assign({ pointerId: 1, pointerType: "mouse", button: f.button || 0, buttons }, common))); } catch {}
        el.dispatchEvent(new MouseEvent(mn, Object.assign({ button: f.button || 0, buttons }, common)));
        if (f.kind === "down") { try { el.focus(); } catch {} }
        if (f.kind === "up") el.dispatchEvent(new MouseEvent("click", Object.assign({ button: 0 }, common)));
        return;
      }
      if (f.kind === "wheel") {
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaX: f.dx, deltaY: f.dy }));
        return;
      }
      const focused = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      const editable = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      const target = editable ? el : (focused || el);
      if (protectedHit(target)) return;
      if (f.kind === "key") {
        const mods = { key: f.key, code: f.code, ctrlKey: !!f.ctrl, metaKey: !!f.meta, shiftKey: !!f.shift, altKey: !!f.alt, bubbles: true, cancelable: true };
        target.dispatchEvent(new KeyboardEvent("keydown", mods));
        if (f.key && f.key.length === 1 && !f.ctrl && !f.meta) insertText(target, f.key);
        target.dispatchEvent(new KeyboardEvent("keyup", mods));
      } else if (f.kind === "text") insertText(target, f.text);
    }
    function inject(scope, f) {
      const h = hit(f.x, f.y, scope);
      if (!h || !h.el) return { ok: false, why: "miss" };
      if (protectedHit(h.el)) return { ok: false, why: "protected" };
      const frame = h.el.tagName === "IFRAME" ? h.el : null;
      if (frame && window.LT && LT.Sandbox && LT.Sandbox.input) {
        const r = frame.getBoundingClientRect();
        const nx = r.width ? (h.x - r.left) / r.width : 0;
        const ny = r.height ? (h.y - r.top) / r.height : 0;
        LT.Sandbox.input(frame, { kind: f.kind || "move", x: clamp01(nx), y: clamp01(ny), button: f.button, key: f.key, code: f.code, text: f.text, dx: f.dx, dy: f.dy });
        return { ok: true, frame: true };
      }
      if (f.t === "rc.in") fire(h.el, h.x, h.y, f);
      return { ok: true };
    }

    function paintPic(peer, payload) {
      if (!view || !peer || !view.peer || view.peer.pub !== peer.pub) return;
      const n = payload && (payload.byteLength || payload.length) || 0;
      if (n < 32) return;
      const tile = document.querySelector(".lt-av-tile.fit video") || document.querySelector(".lt-av-tile video");
      if (!tile) return;
      const box = tile.closest(".lt-av-tile");
      if (box && box.classList.contains("vid") && tile.videoWidth > 16) {
        const old = document.getElementById("lt-remote-pic");
        if (old) { try { if (old.dataset.url) URL.revokeObjectURL(old.dataset.url); } catch {} old.remove(); }
        return;
      }
      ensureStyle();
      let img = document.getElementById("lt-remote-pic");
      if (!img) {
        img = document.createElement("img");
        img.id = "lt-remote-pic";
        img.alt = "";
        document.body.appendChild(img);
      }
      const r = tile.getBoundingClientRect();
      img.style.left = r.left + "px";
      img.style.top = r.top + "px";
      img.style.width = r.width + "px";
      img.style.height = r.height + "px";
      const blob = new Blob([payload], { type: "image/jpeg" });
      const url = URL.createObjectURL(blob);
      const prev = img.dataset.url || "";
      img.src = url;
      img.dataset.url = url;
      if (prev) { try { URL.revokeObjectURL(prev); } catch {} }
    }
    function pumpPics(sess, sh) {
      const stream = sh && sh.stream;
      const tracks = stream && stream.getVideoTracks && stream.getVideoTracks();
      if (!tracks || !tracks[0]) return;
      const v = document.createElement("video");
      v.muted = true;
      try { v.playsInline = true; } catch {}
      try { v.srcObject = stream; v.play().catch(() => {}); } catch { return; }
      const budget = (window.LT && LT.captureBudget) || { fps: 4, w: 480, h: 270 };
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(160, (budget.w | 0) || 480);
      canvas.height = Math.max(90, (budget.h | 0) || 270);
      const g = canvas.getContext("2d");
      if (!g) return;
      const gap = Math.max(250, Math.round(1000 / (budget.fps || 4)));
      const iv = setInterval(() => {
        if (!host || host !== sess || host.raw.ended) {
          clearInterval(iv);
          try { v.srcObject = null; } catch {}
          return;
        }
        const pub = sess.raw.peer && sess.raw.peer.pub;
        if (!pub || rtcCtlOpen(pub)) return;
        if (k.p2p && typeof k.p2p.bridgeBacklog === "function" && k.p2p.bridgeBacklog() > 8000) return;
        const latest = window.LT && LT.latestFrame;
        if (latest && latest._seq && latest._seq !== sess.raw._picSeq) {
          sess.raw._picSeq = latest._seq;
          const peer = p2pPeer(pub);
          if (peer && peer.send) { try { peer.send({ t: "rc.pic" }, latest); } catch {} }
          return;
        }
        if (!(v.videoWidth > 2)) return;
        try { g.drawImage(v, 0, 0, canvas.width, canvas.height); } catch { return; }
        if (typeof canvas.toBlob !== "function") return;
        canvas.toBlob((blob) => {
          if (!blob || !host || host !== sess) return;
          blob.arrayBuffer().then((buf) => {
            const bytes = new Uint8Array(buf);
            if (bytes.length < 32 || bytes.length > 80000) return;
            const peer = p2pPeer(pub);
            if (peer && peer.send && !rtcCtlOpen(pub)) { try { peer.send({ t: "rc.pic" }, bytes); } catch {} }
          }).catch(() => {});
        }, "image/jpeg", 0.4);
      }, gap);
    }
    function onFrame(peer, frame) {
      if (!frame || typeof frame.t !== "string") return;
      if (frame.t === "rc.on") return showView(peer, frame);
      if (frame.t === "rc.off" || frame.t === "rc.stop") {
        if (host && !host.raw.ended) { audit({ t: "stop", pub: host.raw.peer && host.raw.peer.pub }); finish("stop"); return; }
        const v = view; view = null; const el = document.getElementById("lt-remote-view"); if (el) el.remove();
        try { document.body.classList.remove("lt-remote-on"); } catch {}
        if (v && v.onDown) v.onDown();
        return;
      }
      if (frame.t === "rc.ctl" && view) { view.control = !!frame.on; paintView(); return; }
      if (!host || host.raw.ended) return;
      if (frame.t === "rc.ask") { banner(host.raw); return; }
      const r = host.onCtl(frame, Date.now());
      if (!r.ok || !r.frame) return;
      const scope = host.raw.scope;
      if (r.frame.t === "rc.ptr") {
        const p = hit(r.frame.x, r.frame.y, scope);
        if (p) pointerAt(p, peerName(host.raw.peer), r.frame.tap);
        return;
      }
      const placed = inject(scope, r.frame);
      if (placed && placed.why === "protected") host.raw.audit.push({ t: "protected" });
    }
    try { k.on("media-ctl", (e) => onFrame(e && e.peer, e && e.frame)); } catch {}
    try {
      if (k.frames && k.frames.on) k.frames.on("rc", (peer, header, payload) => {
        const pub = String((peer && peer.pub) || "").toLowerCase();
        if (!pub || !header || typeof header.t !== "string") return;
        const whoPeer = { pub, tid: String((peer && (peer.traceid || peer.tid)) || "") };
        if (header.t === "rc.pic") { paintPic(whoPeer, payload); return; }
        onFrame(whoPeer, header);
      });
    } catch {}
    try {
      k.on("media", (snap) => {
        if (snap && snap.t === "ring" && snap.title === VIEW_TITLE) { acceptRing(snap).catch(() => {}); return; }
        if (!snap || !snap.ended || !host) return;
        if (snap.room && host.raw.room && snap.room !== host.raw.room) return;
        audit({ t: "leave", room: snap.room });
        host = null; clearInterval(idleT); clearChrome();
      });
    } catch {}
    try {
      k.on("key", (e) => {
        if (!e || e.t !== "revoke" || !host || host.raw.ended || !host.raw.peer) return;
        const pub = host.raw.peer.pub;
        const path = Array.isArray(e.path) ? e.path.join("/") : String(e.path || "");
        if (path.toLowerCase().includes(pub)) { audit({ t: "revoke", pub }); finish("revoke"); }
      });
    } catch {}

    function paintView() {
      const el = document.getElementById("lt-remote-view");
      if (!el || !view) return;
      const ptrOn = view.mode !== "control";
      const ctlOn = view.mode === "control" && view.control;
      const keys = view.keys ? "" : " hidden";
      el.innerHTML = `<button type="button" data-a="ptr" class="${ptrOn ? "on" : ""}">${esc(zhLabel("Pointer", "指標", "指针"))}</button>`
        + (view.control
          ? `<button type="button" data-a="ctl" class="${ctlOn ? "on" : ""}">${esc(zhLabel("Control", "控制", "控制"))}</button>`
          : `<button type="button" data-a="ask">${esc(zhLabel("Request control", "請求控制", "请求控制"))}</button>`)
        + `<button type="button" data-a="key">${esc(zhLabel("Keyboard", "鍵盤", "键盘"))}</button>`
        + `<button type="button" data-a="stop">${esc(zhLabel("Stop", "停止", "停止"))}</button>`
        + `<form data-a="keys"${keys}><input data-a="text" enterkeyhint="send" autocomplete="off" placeholder="${esc(zhLabel("Type to send", "輸入後送出", "输入后送出"))}"><button type="submit">${esc(zhLabel("Send", "送出", "送出"))}</button></form>`;
      try { document.body.classList.add("lt-remote-on"); } catch {}
      applyZoom();
    }
    function applyZoom() {
      if (!view) return;
      const v = document.querySelector(".lt-av-tile video");
      if (!v) return;
      const z = view.scale || 1;
      v.style.transformOrigin = "center center";
      v.style.transform = `translate(${view.panX || 0}px,${view.panY || 0}px) scale(${z})`;
    }
    function showView(peer, frame) {
      ensureStyle();
      const prev = view;
      view = {
        peer: (peer && peer.pub) ? peer : (prev && prev.peer) || peer,
        control: !!(frame && frame.control) || !!(prev && prev.control),
        mode: (prev && prev.mode) || "pointer",
        nx: prev ? prev.nx : 0.5, ny: prev ? prev.ny : 0.5,
        scale: prev ? prev.scale : 1, panX: prev ? prev.panX : 0, panY: prev ? prev.panY : 0,
        keys: prev ? prev.keys : false,
      };
      if (frame && frame.control) view.control = true;
      let el = document.getElementById("lt-remote-view");
      if (!el) { el = document.createElement("div"); el.id = "lt-remote-view"; el.setAttribute("data-lt-protect", "1"); document.body.appendChild(el); }
      paintView();
      if (view.bound || (prev && prev.bound)) { view.bound = true; return; }
      view.bound = true;
      const pts = new Map();
      let pinch = null;
      const send = (j) => { if (view && view.peer) sendCtl(view.peer.pub, j); };
      const norm = (e) => {
        const video = e.target && e.target.closest && (e.target.closest("video") || e.target.closest("#lt-remote-pic"));
        if (!video) return null;
        const r = video.getBoundingClientRect();
        if (!(r.width > 2) || !(r.height > 2)) return null;
        return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
      };
      const pair = () => { const a = [...pts.values()]; return a.length >= 2 ? a.slice(0, 2) : null; };
      document.addEventListener("pointerdown", (e) => {
        if (!view) return;
        if (e.target.closest && e.target.closest("#lt-remote-view")) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const two = pair();
        if (two) {
          pinch = { d: Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y) || 1, scale: view.scale || 1, x: view.panX || 0, y: view.panY || 0, cx: (two[0].x + two[1].x) / 2, cy: (two[0].y + two[1].y) / 2 };
          return;
        }
        const n = norm(e); if (!n) return;
        view.nx = n.x; view.ny = n.y;
        send({ t: "rc.ptr", x: n.x, y: n.y, tap: true });
        if (view.mode === "control" && view.control) send({ t: "rc.in", kind: "down", x: n.x, y: n.y, button: e.button || 0 });
      }, true);
      document.addEventListener("pointermove", (e) => {
        if (!view || !pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const two = pair();
        if (two && pinch) {
          const d = Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y) || 1;
          const cx = (two[0].x + two[1].x) / 2, cy = (two[0].y + two[1].y) / 2;
          view.scale = Math.min(4, Math.max(1, pinch.scale * (d / pinch.d)));
          view.panX = pinch.x + (cx - pinch.cx);
          view.panY = pinch.y + (cy - pinch.cy);
          applyZoom();
          return;
        }
        if (pinch) return;
        const n = norm(e); if (!n) return;
        view.nx = n.x; view.ny = n.y;
        send({ t: "rc.ptr", x: n.x, y: n.y });
        if (view.mode === "control" && view.control) send({ t: "rc.in", kind: "move", x: n.x, y: n.y });
      }, true);
      document.addEventListener("pointerup", (e) => {
        if (!view) return;
        const wasPinch = !!pinch && pts.size >= 2;
        pts.delete(e.pointerId);
        if (pts.size < 2) pinch = null;
        if (wasPinch || view.mode !== "control" || !view.control) return;
        const n = norm(e) || { x: view.nx, y: view.ny };
        send({ t: "rc.in", kind: "up", x: n.x, y: n.y, button: e.button || 0 });
      }, true);
      document.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; }, true);
      document.addEventListener("keydown", (e) => {
        if (!view || view.mode !== "control" || !view.control) return;
        if (e.target && e.target.closest && e.target.closest("#lt-remote-view,[data-lt-protect]")) return;
        send({ t: "rc.in", kind: "key", x: view.nx, y: view.ny, key: e.key, code: e.code, ctrl: !!e.ctrlKey, meta: !!e.metaKey, shift: !!e.shiftKey, alt: !!e.altKey });
      }, true);
      document.addEventListener("click", (e) => {
        if (!view) return;
        const b = e.target.closest && e.target.closest("#lt-remote-view [data-a]");
        if (!b || b.tagName === "FORM") return;
        const a = b.getAttribute("data-a");
        if (a === "ptr") { view.mode = "pointer"; paintView(); }
        else if (a === "ctl" && view.control) { view.mode = "control"; paintView(); }
        else if (a === "ask") send({ t: "rc.ask" });
        else if (a === "key") {
          if (!view.control) { send({ t: "rc.ask" }); return; }
          view.mode = "control"; view.keys = !view.keys; paintView();
          const input = document.querySelector("#lt-remote-view [data-a=text]");
          if (input && view.keys) input.focus();
        } else if (a === "stop") {
          send({ t: "rc.stop" }); view = null;
          const bar = document.getElementById("lt-remote-view"); if (bar) bar.remove();
          try { document.body.classList.remove("lt-remote-on"); } catch {}
        }
      });
      document.addEventListener("submit", (e) => {
        const form = e.target && e.target.closest && e.target.closest("#lt-remote-view form");
        if (!form || !view) return;
        e.preventDefault();
        if (view.mode !== "control" || !view.control) return;
        const input = form.querySelector("[data-a=text]");
        const text = input ? String(input.value || "").slice(0, 400) : "";
        if (!text) return;
        send({ t: "rc.in", kind: "text", text, x: view.nx, y: view.ny });
        if (input) input.value = "";
      });
    }

    function consent(peer, scope, control) {
      ensureStyle();
      const what = scope.scope === "app"
        ? zhLabel("one open app", "一個正在用的程式", "一个正在用的程序")
        : scope.scope === "region"
          ? zhLabel("an area you choose", "你圈出的一塊畫面", "你圈出的一块画面")
          : zhLabel("your whole EUS", "整個 EUS 畫面", "整个 EUS 画面");
      return new Promise((resolve) => {
        const el = document.createElement("div");
        el.id = "lt-remote-consent";
        el.setAttribute("data-lt-protect", "1");
        const see = `<button type="button" data-a="see">${esc(zhLabel("Let them see", "讓對方看", "让对方看"))}</button>`;
        const allow = control ? `<button type="button" data-a="allow">${esc(zhLabel("Allow control", "允許控制", "允许控制"))}</button>` : "";
        const no = `<button type="button" data-a="no">${esc(zhLabel("No", "不要", "不要"))}</button>`;
        el.innerHTML = `<div class="card"><h2>${esc(zhLabel("Let them see your screen?", "讓對方看你的畫面？", "让对方看你的画面？"))}</h2>
          <p>${esc(peerName(peer))} ${esc(zhLabel("will see", "將會看到", "将会看到"))} ${esc(what)}. ${esc(zhLabel("They can point. They cannot click or type until you tap Allow control.", "對方可以指出位置。在你點「允許控制」之前，對方不能點也不能打字。", "对方可以指出位置。在你点「允许控制」之前，对方不能点也不能打字。"))}</p>
          <div class="row">${allow}${see}${no}</div></div>`;
        const done = (v) => { el.remove(); resolve(v); };
        el.addEventListener("click", (e) => {
          const b = e.target.closest("[data-a]");
          if (!b) return;
          const a = b.getAttribute("data-a");
          done(a === "see" || a === "allow" ? a : false);
        });
        document.body.appendChild(el);
      });
    }
    function pick(peer, opts) {
      ensureStyle();
      const why = opts && opts.why === "help" ? "help" : "share";
      const title = why === "help"
        ? zhLabel("Ask for help — what may they see on your screen?", "請人幫忙 — 對方可看你畫面的哪裡？", "请人帮忙 — 对方可看你画面的哪里？")
        : zhLabel("Show your screen — what do they see?", "分享畫面 — 對方看到哪裡？", "分享画面 — 对方看到哪里？");
      const note = why === "help"
        ? zhLabel("They will not see anything until they accept and you share.", "對方答應後，還要你再確認分享才會開始。", "对方答应后，还要你再确认分享才会开始。")
        : zhLabel("They watch your screen. Control needs a separate Allow.", "對方看你的畫面。控制要你另按允許。", "对方看你的画面。控制要你另按允许。");
      return new Promise((resolve) => {
        const shell = window.LT && LT.shellRemote;
        const apps = shell && shell.apps ? shell.apps() : [];
        const el = document.createElement("div");
        el.id = "lt-remote-pick";
        el.setAttribute("data-lt-protect", "1");
        const appBtns = apps.map((a, i) => `<button type="button" data-a="app" data-i="${i}">${esc(a.title || (a.path && a.path[a.path.length - 1]) || "App")}</button>`).join("");
        el.innerHTML = `<div class="card"><h2>${esc(title)}</h2><p class="lt-remote-pick-note">${esc(note)}</p>
          <button type="button" data-a="eus">${esc(zhLabel("Whole EUS", "整個畫面", "整个画面"))}</button>
          <button type="button" data-a="apps">${esc(zhLabel("One app", "一個程式", "一个程序"))}</button>
          <div id="lt-remote-apps"${appBtns ? "" : " hidden"}>${appBtns || `<p>${esc(zhLabel("No app is open.", "沒有打開的程式。", "没有打开的程序。"))}</p>`}</div>
          <button type="button" data-a="region">${esc(zhLabel("Area", "畫面上的一塊", "画面上的一块"))}</button>
          <button type="button" data-a="no">${esc(zhLabel("Cancel", "取消", "取消"))}</button></div>`;
        const done = (v) => { el.remove(); resolve(v); };
        el.addEventListener("click", async (e) => {
          const b = e.target.closest("[data-a]");
          if (!b) return;
          const a = b.getAttribute("data-a");
          if (a === "no") return done(null);
          if (a === "eus") return done({ scope: "eus" });
          if (a === "apps") { const box = el.querySelector("#lt-remote-apps"); if (box) box.hidden = !box.hidden; return; }
          if (a === "app") {
            const app = apps[b.getAttribute("data-i") | 0];
            if (!app) return;
            const r = app.rect || {};
            const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
            return done({ scope: "app", app: app.path, rect: { x: r.x / vw, y: r.y / vh, w: r.w / vw, h: r.h / vh }, el: app.pane || null });
          }
          if (a === "region") {
            el.remove();
            done(await dragRect());
          }
        });
        document.body.appendChild(el);
        void peer;
      });
    }
    function dragRect() {
      return new Promise((resolve) => {
        const layer = document.createElement("div");
        layer.setAttribute("data-lt-protect", "1");
        layer.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.25);cursor:crosshair";
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;border:2px solid #fff;background:rgba(48,164,108,.25)";
        layer.appendChild(box);
        let x0 = 0, y0 = 0, on = false;
        layer.addEventListener("pointerdown", (e) => { on = true; x0 = e.clientX; y0 = e.clientY; });
        layer.addEventListener("pointermove", (e) => {
          if (!on) return;
          const x = Math.min(x0, e.clientX), y = Math.min(y0, e.clientY);
          box.style.left = x + "px"; box.style.top = y + "px";
          box.style.width = Math.abs(e.clientX - x0) + "px"; box.style.height = Math.abs(e.clientY - y0) + "px";
        });
        layer.addEventListener("pointerup", (e) => {
          const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
          const x = Math.min(x0, e.clientX), y = Math.min(y0, e.clientY);
          const w = Math.abs(e.clientX - x0), h = Math.abs(e.clientY - y0);
          layer.remove();
          if (w < 12 || h < 12) return resolve(null);
          resolve({ scope: "region", rect: { x: x / vw, y: y / vh, w: w / vw, h: h / vh } });
        });
        document.body.appendChild(layer);
      });
    }

    async function grantFor(pub, wantControl) {
      try {
        const view = await k.call("key.check", { pub, need: { role: "remote", can: ["view"] } });
        const both = wantControl ? await k.call("key.check", { pub, need: { role: "remote", can: ["view", "control"] } }).catch(() => null) : null;
        if (both && both.ok) return both;
        return view;
      } catch { return null; }
    }

    async function beginShare(peer, scope, o) {
      const want = !!(o && o.control);
      const grant = o && o.grant !== undefined ? o.grant : await grantFor(peer.pub, want);
      const covered = grantCovers(grant, want);
      const m = media();
      const hadCall = !!(m && m.cur && !m.cur.ended && m.cur.kind === "call" && m.cur.peers && m.cur.peers.has(peer.pub));
      const bridge = m && m.ensureCall ? {
        ensureCall: (q) => m.ensureCall(q),
        setScreen: (sh) => m.setScreen(sh),
        ctl: (pub, msg) => sendCtl(pub, msg),
        end: () => { if (m.end) m.end(); },
      } : {
        ensureCall: (q) => k.call("media.ensureCall", q),
        setScreen: (sh) => k.call("media.setScreen", sh),
        ctl: (pub, msg) => sendCtl(pub, msg),
        end: () => k.call("media.end"),
      };
      const sess = attach({ media: bridge, to: peer, grant: covered.view ? grant : null, wantControl: want, scope, now: Date.now() });
      if (sess.phase !== "live") {
        if (o && o.auto) return { ok: false };
        const answer = await consent(peer, scope, want);
        if (!answer) { await audit({ t: "deny", pub: peer.pub }); return { ok: false }; }
        sess.allowView();
        if (answer === "allow") sess.allowControl();
      }
      if (!window.LT || !LT.Media || !LT.Media.capture) throw new Error("no screen capture");
      let sh = null;
      try { sh = await LT.Media.capture(scope); } catch { sh = null; }
      if (!sh || !sh.stream) { await audit({ t: "cancel", pub: peer.pub }); return { ok: false }; }
      host = sess;
      pumpPics(sess, sh);
      await sess.start({ share: sh, hadCall });
      banner(sess.raw);
      // A call this share just opened would be the picture. Tuck it away so the helper sees the apps.
      if (!hadCall || (o && o.auto)) {
        try { const av = document.querySelector(".lt-av"); if (av) av.classList.add("min"); } catch {}
      }
      armIdle(sess);
      await audit({ t: "start", pub: peer.pub, scope: scope.scope, mode: sess.mode, room: sess.raw.room });
      return { ok: true, room: sess.raw.room, mode: sess.mode };
    }
    async function acceptRing(snap) {
      if (host && !host.raw.ended) return;
      const from = snap && snap.from && typeof snap.from === "object" ? snap.from : {};
      const peer = who(from);
      if (!peer) return;
      const grant = await grantFor(peer.pub, true);
      const covered = grantCovers(grant, true);
      if (!covered.view) return;
      try { await k.call("media.join", { room: snap.room, video: false }); }
      catch { return; }
      await beginShare(peer, { scope: "eus" }, { grant, control: covered.control, auto: true });
    }
    function openHostChannel() {
      let env = null;
      try { env = typeof process !== "undefined" && process.env; } catch {}
      if (!env || env.EUS_REMOTE_CTL !== "1" || !env.EUS_DATA || !env.EUS_HOST_DIR) return;
      let ctl = null;
      try { ctl = require(require("path").join(env.EUS_HOST_DIR, "remote-ctl.js")); } catch { return; }
      const live = ctl.current && ctl.current();
      const handle = (req) => hostCommand(k, req);
      if (live) { live.setHandler(handle); return; }
      const started = ctl.serve({ dataDir: env.EUS_DATA, handle });
      if (started.ready && started.ready.catch) started.ready.catch(() => {});
    }
    openHostChannel();

    const api = {
      async pick(p) {
        const o = p && typeof p === "object" ? p : {};
        return pick(who(o) || { tid: "" }, { why: o.why === "help" ? "help" : "share" });
      },
      async share(p) {
        const o = p && typeof p === "object" ? p : {};
        const peer = who(o);
        if (!peer) throw new Error("share needs someone");
        if (!media()) throw new Error("no media session");
        let scope = o.scope ? { scope: o.scope, app: o.app, rect: o.rect, el: o.el } : null;
        if (!scope) scope = await pick(peer, { why: "share" });
        if (!scope) return { ok: false };
        return beginShare(peer, scope, { control: !!o.control });
      },
      async view(p) {
        const o = p && typeof p === "object" ? p : {};
        const peer = who(o.to ? o : { to: o });
        if (!peer) throw new Error("view needs someone");
        const m = media();
        if (m && m.ensureCall) await m.ensureCall({ peer, to: peer, video: false, title: VIEW_TITLE });
        else await k.call("media.ensureCall", { peer, to: peer, video: false, title: VIEW_TITLE });
        showView(peer, { control: false });
        return { ok: true };
      },
      async acceptHelp(p) {
        const o = p && typeof p === "object" ? p : {};
        return { ok: true, to: who(o), scope: o.scope || "eus", app: o.app || null, rect: o.rect || null };
      },
      allow() { if (!host) return false; const ok = host.allowControl(); if (ok && host.raw.peer) { sendCtl(host.raw.peer.pub, { t: "rc.ctl", on: true }); banner(host.raw); } return ok; },
      stop() { return finish("stop"); },
      state() {
        if (!host) return null;
        const s = host.raw;
        return { phase: s.phase, control: s.control, mode: s.mode, room: s.room, scope: s.scope && s.scope.scope, pub: s.peer && s.peer.pub };
      },
      async log() { return (await k.local.get(["os", "audit", "remote"]).catch(() => null)) || []; },
      seen(id) { const key = String(id || ""); if (seenGo.has(key)) return true; seenGo.add(key); return false; },
    };
    k.svc("remote", api, {
      _hint: "let one person see this screen on the call you already have with them, and drive it only after you allow",
      pick: { hint: "ask which part of the screen to share", sig: "" },
      share: { hint: "share into the call with {to:{pub,tid}, scope:eus|app|region, app, rect}", sig: "<json>" },
      view: { hint: "view a host that granted this key {to:{pub,tid}}", sig: "<json>" },
      acceptHelp: { hint: "note that I will help {to, scope, app, rect}", sig: "<json>" },
      allow: { hint: "let the viewer click and type", sig: "" },
      stop: { hint: "stop sharing and injected input", sig: "" },
      state: { hint: "current help session", sig: "", readOnly: true },
      log: { hint: "audit of help sessions on this device", sig: "", readOnly: true },
      seen: { hint: "true if this help card was already opened", sig: "<id>", readOnly: true },
    });
    return api;
  }

  window.LT = Object.assign(window.LT || {}, {
    Remote: { mount, attach, parseCtl, mayInject, grantCovers, idleDue, scopeBox, mapPoint, protectedHit, hostCommand, parseWho, parseTtl, IDLE_MS, VIEW_TITLE },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/remote.js", __lt_core_remote);
})();
