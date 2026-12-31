// net/native.js — native socket transport, offered to P2P as one more interchangeable path.
// It is peer-equal with the page's WebRTC DataChannel and the EUSS 3 KB bridge: it only
// supplies a message-framed duplex pipe (via the host shell's EUSNative.p2p surface) that
// quacks like a DataChannel, so every layer above — auth, framing, carry, consensus — runs
// unchanged and cannot tell which path carried a frame. On a plain browser EUSNative is
// absent, so Native.available() is false and nothing here ever runs: the seam exists, the
// code is simply not executed, exactly as a future Android bridge will plug in beside it.
//
// Reach: negotiation rides the existing EUSS relay as a `nx` message (offer → cand), gated
// by the same pairing as offer/answer/ice. To avoid glare only the dialer (P2P.connect's
// caller) dials; the far side answers its candidate and adopts whatever inbound pipe lands.
(function __lt_net_native(){
  const { U } = window.LT;

  function nativeApi() {
    return (typeof window !== "undefined" && window.EUSNative && window.EUSNative.p2p
      && typeof window.EUSNative.on === "function") ? window.EUSNative : null;
  }

  // DataChannel-shaped facade over one native connection id. bufferedAmount is our own
  // count of bytes handed to the host, corrected by the host's authoritative p2p.drain, so
  // Peer.sendAsync's high/low water marks pace a 20 GB transfer instead of flooding memory.
  class Facade {
    constructor(hub, conn) {
      this.hub = hub;
      this.conn = conn;
      this.readyState = "open";
      this.binaryType = "arraybuffer";
      this.bufferedAmount = 0;
      this.bufferedAmountLowThreshold = 0;
      this.onopen = null;
      this._onmessage = null;
      this._rxQ = [];
      this.onclose = null;
      this._low = new Set();
    }
    get onmessage() { return this._onmessage; }
    set onmessage(fn) {
      this._onmessage = fn;
      if (fn && this._rxQ.length) {
        const q = this._rxQ.splice(0);
        for (const ev of q) { try { fn(ev); } catch {} }
      }
    }
    send(buf) {
      if (this.readyState !== "open") return false;
      const u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : U.toU8(buf);
      this.bufferedAmount += u8.length;
      if (this.hub.bin) this.hub.api.p2p.sendBin(this.conn, u8);
      else this.hub.api.p2p.send(this.conn, U.b64(u8));
      return true;
    }
    _deliver(m) {
      let u8;
      if (!m.bin) u8 = U.unb64(m.b64 || "");
      else if (m.bin.byteOffset === 0 && m.bin.byteLength === m.bin.buffer.byteLength) u8 = m.bin;
      else u8 = new Uint8Array(m.bin);
      const ev = { data: u8.buffer };
      if (!this._onmessage) {
        if (this._rxQ.length < 64) this._rxQ.push(ev);
        return;
      }
      this._onmessage(ev);
    }
    _drain(pending) {
      this.bufferedAmount = Math.max(0, pending | 0);
      if (this.bufferedAmount > this.bufferedAmountLowThreshold) return;
      for (const fn of [...this._low]) { try { fn(); } catch {} }
    }
    close() {
      try { this.hub.api.p2p.close(this.conn); } catch {}
      this.readyState = "closed";
      if (this.onclose) this.onclose();
    }
    addEventListener(type, fn) { if (type === "bufferedamountlow") this._low.add(fn); }
    removeEventListener(type, fn) { if (type === "bufferedamountlow") this._low.delete(fn); }
  }

  class NativeHub {
    constructor(p2p) {
      this.p2p = p2p;
      this.api = nativeApi();
      this.facades = new Map();      // conn → Facade
      this.dialWaiters = new Map();  // peerSid → { resolve, conns:[] }
      this.candWaiters = new Map();  // peerSid → resolve(cand)
      this._listen = null;           // Promise<{ ok, port, addrs }> — shared by concurrent dials
      this.bin = typeof this.api.p2p.sendBin === "function";
      this._off = [
        this.api.on("p2p.open", (m) => this._onOpen(m)),
        this.api.on("p2p.msg", (m) => this._onMsg(m)),
        this.api.on("p2p.close", (m) => this._onClose(m)),
        this.api.on("p2p.drain", (m) => { const f = this.facades.get(m.conn); if (f) f._drain(m.pending); }),
        // Interface change (Wi-Fi ↔ cellular, new IPv6 prefix): advertise fresh addresses.
        this.api.on("p2p.path", () => { this._listen = null; }),
      ];
    }

    ensureListen() {
      if (!this._listen) {
        this._listen = this.api.p2p.listen().catch(() => null).then((r) => {
          if (!r || !r.ok) this._listen = null;
          return r;
        });
      }
      return this._listen;
    }

    _facade(conn) {
      let f = this.facades.get(conn);
      if (!f) { f = new Facade(this, conn); this.facades.set(conn, f); }
      return f;
    }

    _onOpen(m) {
      const f = this._facade(m.conn);
      if (f.onopen) f.onopen();
      if (m.inbound) { this.p2p._adoptNativeInbound(f); return; }
      for (const [sid, w] of this.dialWaiters) {
        if (w.conns.includes(m.conn)) { this.dialWaiters.delete(sid); w.resolve(f); return; }
      }
    }
    _onMsg(m) { const f = this.facades.get(m.conn); if (f) f._deliver(m); }
    _onClose(m) {
      const f = this.facades.get(m.conn);
      if (!f) return;
      this.facades.delete(m.conn);
      f.readyState = "closed";
      if (f.onclose) f.onclose();
    }

    /** EUSS-relayed native negotiation. Dialer sends "offer"; listener answers "cand". */
    onNx(m) {
      if (!m || !m.from) return;
      if (m.kind === "offer") {
        this.ensureListen().then((c) => {
          this.p2p.signal.send({ type: "nx", to: m.from, from: this.p2p.sid, kind: "cand", cand: c || {} });
        });
        return;
      }
      if (m.kind === "cand") {
        const r = this.candWaiters.get(m.from);
        if (r) { this.candWaiters.delete(m.from); r(m.cand || {}); }
      }
    }

    /** Try to open a native pipe to `peer`. Resolves a Facade or null (fall back to RTC). */
    async connectPeer(peer, budgetMs) {
      if (!this.api || !this.p2p.signal || !this.p2p.signal.euss) return null;
      const mine = await this.ensureListen();
      if (!mine || !mine.ok || !(mine.port || (mine.udp && mine.udp.port))) return null;

      const theirs = await new Promise((res) => {
        this.candWaiters.set(peer.sid, res);
        setTimeout(() => {
          if (this.candWaiters.get(peer.sid) === res) { this.candWaiters.delete(peer.sid); res(null); }
        }, Math.min(budgetMs, 4000));
        this.p2p.signal.send({ type: "nx", to: peer.sid, from: this.p2p.sid, kind: "offer", cand: mine });
      });
      const tcp = theirs && Array.isArray(theirs.addrs) && theirs.port;
      const udp = theirs && theirs.udp && Array.isArray(theirs.udp.addrs) && theirs.udp.port;
      if (!tcp && !udp) return null;

      const conns = [];
      let i = 0;
      const dialOne = (host, port, proto) => {
        const conn = "nx-" + peer.sid + "-" + (i++);
        conns.push(conn);
        const d = this.api.p2p.dial;
        if (d.length >= 4) d(conn, host, port, proto).catch(() => {});
        else d(conn, host, port).catch(() => {});
      };
      const f = await new Promise((res) => {
        let settled = false;
        let udpTimer = null;
        const done = (val) => {
          if (settled) return;
          settled = true;
          if (udpTimer) clearTimeout(udpTimer);
          const w = this.dialWaiters.get(peer.sid);
          if (w && w.resolve === done) this.dialWaiters.delete(peer.sid);
          res(val);
        };
        this.dialWaiters.set(peer.sid, { resolve: done, conns });
        setTimeout(() => done(null), Math.min(budgetMs, 6000));
        // Prefer reliable ordered TCP first; fall back to UDP after 250ms if TCP has not connected yet.
        if (tcp) {
          for (const host of theirs.addrs) dialOne(host, theirs.port, "tcp");
        }
        if (udp) {
          const startUdp = () => {
            if (settled) return;
            for (const host of theirs.udp.addrs) dialOne(host, theirs.udp.port, "udp");
          };
          if (tcp) udpTimer = setTimeout(startUdp, 250);
          else startUdp();
        }
      });
      for (const conn of conns) {
        if (!f || f.conn !== conn) { try { this.api.p2p.close(conn); } catch {} this.facades.delete(conn); }
      }
      return f;
    }

    detach() {
      for (const off of this._off) { try { off(); } catch {} }
      for (const f of this.facades.values()) { try { f.close(); } catch {} }
      this.facades.clear();
    }
  }

  // System banners outlet: a host shell answers notify.* itself; a plain browser gets this
  // adapter over the Notification API speaking the same methods, so the OS notify service
  // never learns which platform shows the banner.
  let web = null;
  function webOutlet() {
    if (web) return web;
    const N = typeof window.Notification === "function" ? window.Notification : null;
    if (!N) return null;
    const live = new Map();
    const taps = [];
    const subs = new Set();
    const sw = typeof navigator !== "undefined" && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistration === "function"
      ? navigator.serviceWorker : null;
    const reg = () => (sw ? sw.getRegistration().catch(() => null) : Promise.resolve(null));
    const state = () => (N.permission === "granted" || N.permission === "denied" ? N.permission : "default");
    const tapped = (id, open) => {
      taps.push(open && typeof open === "object" ? { id, open } : { id });
      try { window.focus(); } catch {}
      for (const fn of [...subs]) { try { fn({ type: "notify.open" }); } catch {} }
    };
    // A service worker that shows our banners forwards clicks as { type: "notify.open", id, open }.
    if (sw && typeof sw.addEventListener === "function") sw.addEventListener("message", (ev) => {
      const d = ev && ev.data;
      if (d && d.type === "notify.open" && d.id) tapped(String(d.id), d.open);
    });
    const ours = (n, all, ids) => n && n.data && n.data.id && (all || ids.has(String(n.data.id)));
    const methods = {
      info() {
        const s = state();
        const caps = s === "granted" ? ["notify.local", "notify.cancel", "notify.open"] : s === "default" ? ["notify.ask"] : [];
        if (s === "granted" && typeof navigator !== "undefined" && typeof navigator.setAppBadge === "function") caps.push("notify.badge");
        return { capabilities: caps };
      },
      "notify.permission": () => ({ state: state() }),
      async "notify.requestPermission"() {
        // Browsers only prompt inside a user gesture; outside one this settles as "default".
        if (state() === "default") await N.requestPermission();
        return { granted: state() === "granted", state: state() };
      },
      async "notify.local"(p) {
        if (state() !== "granted") throw new Error("notifications not allowed");
        const id = String(p.id || Date.now());
        const opts = { body: String(p.body || ""), tag: id, renotify: !p.silent, silent: !!p.silent, data: { id, open: p.open || null } };
        const r = await reg();
        if (r && typeof r.showNotification === "function") {
          await r.showNotification(String(p.title || "EUS"), opts);
          return { ok: true, id };
        }
        const prev = live.get(id);
        if (prev) { prev.onclose = null; prev.close(); }
        const n = new N(String(p.title || "EUS"), opts);
        n.onclick = () => { n.close(); tapped(id, p.open); };
        n.onclose = () => { if (live.get(id) === n) live.delete(id); };
        live.set(id, n);
        return { ok: true, id };
      },
      async "notify.cancel"(p) {
        const all = !!p.all;
        const ids = new Set((Array.isArray(p.ids) ? p.ids : []).map(String));
        for (const [id, n] of [...live]) if (all || ids.has(id)) { live.delete(id); n.onclose = null; n.close(); }
        const r = await reg();
        if (r && typeof r.getNotifications === "function") for (const n of await r.getNotifications()) if (ours(n, all, ids)) n.close();
        return { ok: true };
      },
      async "notify.badge"(p) {
        const n = Math.max(0, Number(p.n) | 0);
        if (typeof navigator !== "undefined" && typeof navigator.setAppBadge === "function") await (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
        return { ok: true };
      },
      "notify.take": () => taps.splice(0),
    };
    return (web = {
      invoke(method, params) {
        const f = methods[method];
        return f ? Promise.resolve().then(() => f(params || {})) : Promise.reject(new Error("unknown method: " + method));
      },
      on(type, fn) {
        if (type !== "notify.open") return () => {};
        subs.add(fn);
        return () => subs.delete(fn);
      },
    });
  }

  // Screen source for an engine without getDisplayMedia (iOS WKWebView): the host captures with
  // ReplayKit — "screen" the whole device via its broadcast extension, "eus" this app only — and
  // pushes JPEG frames; a canvas turns them into the one video track core shares. A frame that
  // arrives while the last one still decodes is dropped, never queued.
  function hostScreen() {
    const host = () => (typeof window !== "undefined" && window.EUSNative && typeof window.EUSNative.invoke === "function"
      && typeof window.EUSNative.on === "function") ? window.EUSNative : null;
    if (!host() || typeof document === "undefined" || !HTMLCanvasElement.prototype.captureStream) return null;
    let caps = null;
    Promise.resolve().then(() => host().invoke("info", {})).then((i) => { caps = new Set((i && i.capabilities) || []); }).catch(() => {});
    let cur = null;
    return {
      available: () => !!(host() && caps && caps.has("screen")),
      async start(kind) {
        const api = host();
        if (cur) cur.stop();
        const cv = document.createElement("canvas");
        cv.width = 16; cv.height = 16;
        const g = cv.getContext("2d");
        const stream = cv.captureStream(15);
        const v = stream.getVideoTracks()[0];
        const img = new Image();
        let alive = true, busy = false;
        const end = () => {
          if (!alive) return;
          alive = false;
          for (const off of offs) { try { off(); } catch {} }
          try { v.stop(); } catch {}
          try { v.dispatchEvent(new Event("ended")); } catch {}
          if (cur === s) cur = null;
        };
        const offs = [
          api.on("screen.frame", (m) => {
            if (!alive || busy || !m || !m.b64) return;
            busy = true;
            img.onload = () => {
              busy = false;
              if (!alive) return;
              if (cv.width !== img.naturalWidth || cv.height !== img.naturalHeight) { cv.width = img.naturalWidth; cv.height = img.naturalHeight; }
              g.drawImage(img, 0, 0);
            };
            img.onerror = () => { busy = false; };
            img.src = "data:image/jpeg;base64," + m.b64;
          }),
          api.on("screen.end", end),
        ];
        const s = { stream, stop: () => { if (alive) api.invoke("screen.stop", {}).catch(() => {}); end(); } };
        let r;
        try { r = await api.invoke("screen.start", { mode: kind === "eus" ? "app" : "system" }); }
        catch (e) { end(); throw e; }
        if (!r || !r.ok) { end(); return null; }
        cur = s;
        return s;
      },
    };
  }

  window.LT = Object.assign(window.LT, {
    screenSource: hostScreen(),
    Native: {
      available() { return !!nativeApi(); },
      attach(p2p) { return new NativeHub(p2p); },
      /** notify.* sink: the host shell when there is one, else the browser's Notification API. */
      outlet() {
        const host = typeof window !== "undefined" && window.EUSNative;
        return host && typeof host.invoke === "function" ? host : webOutlet();
      },
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("net/native.js", __lt_net_native);
})();
