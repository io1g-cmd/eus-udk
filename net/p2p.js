// net/p2p.js — WebRTC DataChannel + EUSS signal (or BroadcastChannel).
// Prefer RTC. EUSS WSS bridge is last resort (~3 KiB/s) when ice advertises it.
// Frame: 4-byte LE header len + JSON header + optional binary.
(function __lt_net_p2p(){
  const { U, Identity } = window.LT;

  // Bridge fragment protocol — lives INSIDE the relayed b64 payload because EUSS
  // forwards only {type:"bridge", from, pub, b64}; any extra JSON field would be lost.
  // Header (7 bytes): version byte, u16 LE message id, u16 LE index, u16 LE count.
  const BR_VER = 1, BR_HDR = 7;
  const BR_ASM_MAX = 256 * 1024; // largest message a receiver will reassemble
  const BR_RX_MAX = 8;           // concurrent partial messages per peer
  const BR_RX_TTL = 30000;       // idle partials die — a dead sender cannot grow memory
  const BR_OUT_CAP = 128 * 1024; // outbox cap: past this send() says no (honest backpressure)
  const ICE_BATCH_MS = 50;
  const ICE_BATCH_N = 16;
  const ICE_Q_MAX = 128;

  function isPrivateIp(ip) {
    const s = String(ip || "");
    if (!s || s === "0.0.0.0" || s === "::1" || s === "127.0.0.1") return true;
    if (s.startsWith("fe80:") || s.startsWith("fc") || s.startsWith("fd")) return true;
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
    if (!m) return false;
    const a = +m[1], b = +m[2];
    return a === 10 || a === 127 || (a === 192 && b === 168)
      || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127);
  }

  class Signaling {
    constructor(url, onMsg) {
      this.onMsg = onMsg;
      this.url = url || "";
      this.euss = !!url;
      this._closed = false;
      this.paused = false;
      this.fails = 0;
      this._opened = false;
      this._everOpened = false;
      this.onPause = null;
      this.ready = Promise.resolve();
      if (url) this._open();
      else {
        this.bc = new BroadcastChannel("lt-signal");
        this.bc.onmessage = (e) => onMsg(e.data);
      }
    }
    _open() {
      if (this._closed || this.paused || !this.url) return;
      if (typeof WebSocket === "undefined") { this.paused = true; return; }
      try { if (this.ws) this.ws.close(); } catch {}
      this._opened = false;
      const ws = this.ws = new WebSocket(this.url);
      this.ready = new Promise((res) => {
        ws.onopen = () => { if (this.ws !== ws) return res(); this._onOpen(); res(); };
        ws.onerror = () => res();
      });
      ws.onmessage = (e) => { try { this.onMsg(JSON.parse(e.data)); } catch {} };
      ws.onclose = () => { if (this.ws === ws) this._onClose(); };
    }
    _onOpen() {
      this._opened = true;
      this._everOpened = true;
      this.fails = 0;
      this.paused = false;
      try { if (this.onOpen) this.onOpen(); } catch {}
    }
    _onClose() {
      // The socket is gone. A stale logged flag skips the next login and every
      // list/connect on the new socket comes back need_login.
      this.logged = false;
      this.sid = "";
      this._opened = false;
      if (this._closed || this.paused) return;
      this.fails = (this.fails || 0) + 1;
      if (this.fails >= (this._everOpened ? 8 : 3)) {
        this.paused = true;
        const u = this.url || "";
        try {
          this.onPause && this.onPause(
            "WebSocket connection to '" + u + (u.slice(-1) === "/" ? "" : "/") + "' failed");
        } catch {}
        return;
      }
      setTimeout(() => this._open(), 2000);
    }
    resume() {
      this.paused = false;
      this.fails = 0;
      this._closed = false;
      this._open();
    }
    send(msg) {
      if (this.ws) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
      else if (this.bc) this.bc.postMessage(msg);
    }
    close() {
      this._closed = true;
      try { this.ws && this.ws.close(); } catch {}
      try { this.bc && this.bc.close(); } catch {}
    }
  }

  const PRIMARY_RETRY_MS = 20000;
  // One socket per EUSS URL. The first that logs in carries offers; list/search fans out.
  class SignalFan {
    constructor(urls, onMsg, onSlotOpen) {
      const list = [];
      for (const u of urls || []) {
        const s = String(u || "").trim();
        if (s && !list.includes(s)) list.push(s);
      }
      this.urls = list;
      this.euss = list.length > 0;
      this._onPause = null;
      this._closed = false;
      this.onSlotOpen = onSlotOpen || null;
      if (!list.length) {
        const s = new Signaling("", (m) => onMsg(m, null));
        s.logged = true;
        s.index = 0;
        this.slots = [s];
        this.ready = Promise.resolve();
        return;
      }
      this.slots = list.map((url, i) => {
        const s = new Signaling(url, (m) => onMsg(m, s), null);
        s.index = i;
        s.logged = false;
        s.sid = "";
        s.onOpen = () => { if (this.onSlotOpen) this.onSlotOpen(s); };
        s.onPause = (reason) => {
          if (this.slots.every((x) => !x.euss || x.paused) && this._onPause) this._onPause(reason);
        };
        return s;
      });
      this.ready = Promise.race(this.slots.map((s) => s.ready));
      this._primaryTimer = setInterval(() => this._retryPrimary(), PRIMARY_RETRY_MS);
    }
    get url() { const a = this.active(); return (a && a.url) || this.urls[0] || ""; }
    get paused() { return this.euss && this.slots.every((s) => s.paused); }
    get onPause() { return this._onPause; }
    set onPause(fn) { this._onPause = fn; }
    active() {
      for (const s of this.slots) if (s.logged && s.euss) return s;
      return this.slots[0] || null;
    }
    loggedSlots() { return this.slots.filter((s) => s.logged && s.euss); }
    send(msg) { const a = this.active(); if (a) a.send(msg); }
    sendOn(slot, msg) { const s = slot || this.active(); if (s) s.send(msg); }
    fan(msg) { for (const s of this.loggedSlots()) s.send(msg); }
    resume() { for (const s of this.slots) s.resume(); }
    close() {
      this._closed = true;
      if (this._primaryTimer) clearInterval(this._primaryTimer);
      for (const s of this.slots) s.close();
    }
    _retryPrimary() {
      const p = this.slots[0];
      if (!p || !p.euss || p.logged || this._closed) return;
      p.resume();
    }
  }

  class Peer {
    constructor(p2p, sid) {
      this.p2p = p2p; this.sid = sid;
      this.pub = null; this.traceid = null;
      this.pc = null; this.dc = null;
      this.authed = false;
      this.inbox = new window.LT.AsyncQueue();
      this._nonce = U.uid() + U.uid();
    }
    get key() { return this.pub || this.sid; }
    _frame(header, payload) {
      const hb = U.utf8(JSON.stringify(header));
      const len = new Uint8Array(4);
      new DataView(len.buffer).setUint32(0, hb.length, true);
      return U.concat(len, hb, payload ? U.toU8(payload) : new Uint8Array(0));
    }
    send(header, payload = null) {
      const body = this._frame(header, payload);
      if (this._via === "bridge") return this.p2p._bridgeSend(this, body);
      if (!this.dc || this.dc.readyState !== "open") return false;
      this.dc.send(body.buffer);
      return true;
    }
    async sendAsync(header, payload = null) {
      if (this._via === "bridge") {
        return this.p2p._bridgeAccept(this, this._frame(header, payload));
      }
      if (!this.dc || this.dc.readyState !== "open") return false;
      const HIGH = 512 * 1024, LOW = 128 * 1024;
      while (this.dc.bufferedAmount > HIGH) {
        await new Promise((res) => {
          const dc = this.dc;
          if (!dc || dc.readyState !== "open") return res();
          dc.bufferedAmountLowThreshold = LOW;
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            try { dc.removeEventListener("bufferedamountlow", finish); } catch {}
            clearTimeout(tid);
            res();
          };
          const tid = setTimeout(finish, 400);
          dc.addEventListener("bufferedamountlow", finish);
        });
      }
      return this.send(header, payload);
    }
    close() { try { this.dc && this.dc.close(); } catch {} try { this.pc && this.pc.close(); } catch {} }
  }

  class P2P {
    constructor(identity, opts = {}) {
      this.id = identity;
      this.opts = opts;
      this.sid = U.uid();
      this.peers = new Map();
      this.byPub = new Map();
      this.presence = new Map();
      this.onPeer = null;
      this.onGone = null;
      this.onFrame = null;
      this.onUpgrade = null;
      const urls = Array.isArray(opts.signals) && opts.signals.length
        ? opts.signals
        : (opts.signalUrl ? [opts.signalUrl] : []);
      this._loggedIn = !urls.length;
      this._loginWait = [];
      this._listWait = new Map(); // tid → resolvers awaiting EUSS "list"
      this._pubSlot = new Map();
      this._sidSlot = new Map();
      this._pairWait = new Map();
      this._pairedPubs = new Set();
      this._bridge = null; // { bps, frameMax } from EUSS ice — null means no emergency path
      this._bridgeQ = new Map(); // sid → { peer, frags, bytes } paced outbox
      this._bridgeBucket = null;
      this._bridgeTimer = null;
      this.signal = new SignalFan(urls, (m, slot) => this._onSignal(m, slot), (slot) => this._doLogin(slot));
      // Native socket path, peer-equal with RTC/bridge. Absent on a plain browser.
      this._native = (window.LT.Native && window.LT.Native.available())
        ? window.LT.Native.attach(this) : null;
      if (this._loggedIn) {
        this._hello();
        this._helloTimer = setInterval(() => this._hello(), 5000);
      }
    }

    async _doLogin(slot) {
      if (!this.signal.euss) return;
      const targets = slot ? [slot] : (this.signal.slots || []).filter((s) => s.euss && s._opened && !s.logged);
      for (const s of targets) {
        if (!s || !s.euss || s.logged || !s._opened) continue;
        const t = U.now();
        const sig = U.hex(await this.id.sign(U.utf8("lt-euss:" + this.id.traceid + ":" + t)));
        s.send({ type: "login", pub: this.id.pubHex, tid: this.id.traceid, t, sig });
      }
    }
    _sigHooked() {
      const fan = this.signal;
      return !!(fan && fan.send && SignalFan.prototype && fan.send !== SignalFan.prototype.send);
    }
    _emitSig(slot, msg) {
      if (this._sigHooked() || !this.signal.sendOn) this.signal.send(msg);
      else this.signal.sendOn(slot, msg);
    }
    _hello() {
      const msg = { type: "hello", from: this.sid, pub: this.id.pubHex, traceid: this.id.traceid };
      this._emitSig(this.signal.active && this.signal.active(), msg);
    }
    _sendSig(peerOrSid, msg) {
      const sid = typeof peerOrSid === "string" ? peerOrSid : (peerOrSid && peerOrSid.sid);
      const slot = (peerOrSid && peerOrSid._slot) || (sid && this._sidSlot.get(sid)) || (this.signal.active && this.signal.active());
      let out = msg;
      if (slot && slot.sid && msg && msg.from === this.sid) out = Object.assign({}, msg, { from: slot.sid });
      this._emitSig(slot, out);
    }
    /**
     * Resolves once EUSS has accepted our login. Callers that are only setting the stack
     * up should pass a bound: the signal server being unreachable is a normal Tuesday,
     * and it must never be able to freeze the caller. Login keeps retrying regardless.
     */
    whenReady(timeoutMs = 0) {
      if (this._loggedIn) return Promise.resolve(true);
      return new Promise((res) => {
        this._loginWait.push(() => res(true));
        if (timeoutMs > 0) setTimeout(() => res(this._loggedIn), timeoutMs);
      });
    }

    listPresence() {
      const t = U.now();
      return [...this.presence.entries()]
        .filter(([, v]) => t - v.ts < 15000)
        .map(([sid, v]) => ({ sid, ...v }));
    }
    /** Every authenticated peer link, including multiple own devices sharing the same pub. */
    authedPeers() {
      const seen = new Set();
      const out = [];
      for (const p of this.peers.values()) {
        if (p && p.authed && p.pub && !seen.has(p)) { seen.add(p); out.push(p); }
      }
      for (const p of this.byPub.values()) {
        if (p && p.authed && p.pub && !seen.has(p)) { seen.add(p); out.push(p); }
      }
      return out;
    }
    /** All authenticated peer links for one pub (e.g. multiple own devices). */
    peersFor(pubHex) {
      const want = String(pubHex || "").toLowerCase();
      if (!want) return [];
      return this.authedPeers().filter((p) => String(p.pub || "").toLowerCase() === want);
    }
    /** Denied peers stay blocked unless a system-derived tag keeps its path laws/channel reachable. */
    _isBlocked(pub) {
      return !!(pub && this._denyDirect && this._denyDirect.has(pub) && !(this._tagAllowed && this._tagAllowed(pub)));
    }
    denied() { return [...(this._denyDirect || [])]; }
    deny(pubs) {
      if (!this._denyDirect) this._denyDirect = new Set();
      for (const p of pubs || []) if (p) this._denyDirect.add(p);
      return this.denied();
    }
    allow(pubs) {
      if (!this._denyDirect) return [];
      if (!pubs || !pubs.length) this._denyDirect.clear();
      else for (const p of pubs) this._denyDirect.delete(p);
      return this.denied();
    }

    async listByTraceid(tid, timeoutMs = 8000) {
      await this.whenReady();
      if (!this.signal.euss) {
        return this.listPresence().filter((p) => p.traceid === tid).map((p) => ({ pub: p.pub, sid: p.sid }));
      }
      // Keyed by tid: concurrent lookups (a group dial) must not receive each other's answer.
      // Every logged-in signal is asked; pubs are deduped, earliest URL wins.
      const key = String(tid || "").trim();
      // No logged slot (single signal, or not yet in) still asks once; the answer has no slot.
      const logged = typeof this.signal.loggedSlots === "function" ? this.signal.loggedSlots() : [];
      const slots = logged.length ? logged : [null];
      return new Promise((res) => {
        const merged = new Map();
        const pending = new Set(slots);
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const w = (this._listWait.get(key) || []).filter((f) => f !== onOne);
          if (w.length) this._listWait.set(key, w); else this._listWait.delete(key);
          res([...merged.values()]);
        };
        const timer = setTimeout(finish, timeoutMs);
        const onOne = (pubs, from) => {
          if (from) {
            if (!pending.has(from)) return;
            pending.delete(from);
          } else if (pending.has(null)) pending.delete(null);
          for (const p of pubs || []) {
            const pub = String(p.pub || "").toLowerCase();
            if (p.sid) this.presence.set(p.sid, { pub: p.pub, traceid: key, ts: U.now() });
            if (!pub || merged.has(pub)) continue;
            merged.set(pub, { pub: p.pub, sid: p.sid });
            if (from) {
              this._pubSlot.set(pub, from);
              if (p.sid) this._sidSlot.set(p.sid, from);
            }
          }
          if (!pending.size) finish();
        };
        const waiters = this._listWait.get(key) || [];
        waiters.push(onOne);
        this._listWait.set(key, waiters);
        if (waiters.length === 1) {
          const msg = { type: "list", tid: key };
          if (this._sigHooked() || !this.signal.fan) this.signal.send(msg);
          else this.signal.fan(msg);
        }
      });
    }

    async connectTidPub(tid, pubHex, timeoutMs = 15000) {
      await this.whenReady();
      const pub = String(pubHex || "");
      const authed = this.byPub.get(pub);
      if (authed && authed.authed) return authed;
      if (this.signal.euss) {
        const slot = this._pubSlot.get(pub.toLowerCase());
        this._sendSig(slot ? { _slot: slot } : null, { type: "connect", tid: String(tid || "").trim(), pub });
        const sid = await new Promise((res) => {
          const timer = setTimeout(() => { this._pairWait.delete(pub); res(null); }, Math.min(timeoutMs, 10000));
          this._pairWait.set(pub, (s) => { clearTimeout(timer); res(s); });
        });
        if (sid) return this.connect(sid, timeoutMs);
      }
      return this.connectToPub(pub, timeoutMs);
    }

    async _onSignal(m, slot) {
      if (!m) return;
      if (slot && m.from) this._sidSlot.set(m.from, slot);
      if (m.type === "ok" && this.signal.euss) {
        if (slot) { slot.logged = true; slot.sid = m.sid || slot.sid || ""; }
        const active = this.signal.active ? this.signal.active() : null;
        if (!slot || !active || active === slot) {
          this.sid = (slot && slot.sid) || m.sid || this.sid;
          const first = !this._loggedIn;
          this._loggedIn = true;
          if (first) this._loginWait.splice(0).forEach((fn) => fn());
          if (!this._helloTimer) {
            this._hello();
            this._helloTimer = setInterval(() => this._hello(), 5000);
          } else this._hello();
          if (slot) slot.send({ type: "ice" }); else this.signal.send({ type: "ice" });
          if (first && typeof this.onLogin === "function") this.onLogin();
        }
        return;
      }
      // "ice" is two different messages: the EUSS config reply (no `from`) and a
      // relayed peer candidate (`from` + payload). Only the former belongs here;
      // swallowing candidates would make trickle ICE unable to ever complete.
      if (m.type === "ice" && !m.from) {
        if (slot && this.signal.active && this.signal.active() !== slot) return;
        if (Array.isArray(m.iceServers) && m.iceServers.length) this.opts.iceServers = m.iceServers;
        this._bridge = (m.bridge && m.bridge.bps > 0)
          ? { bps: m.bridge.bps | 0, frameMax: (m.bridge.frameMax | 0) || 2048 }
          : null;
        return;
      }
      if (m.type === "err" && (m.op === "login" || m.code === "need_login")) {
        if (slot) slot.logged = false;
        setTimeout(() => this._doLogin(slot), 500);
        return;
      }
      // EUSS no longer carries this bridge (peer left, relay restarted): the session is dead,
      // so drop it and let the next dial rebuild — never keep writing into a closed pipe.
      if (m.type === "err" && m.op === "bridge" && m.to && (m.code === "need_bridge" || m.code === "offline")) {
        const peer = this.peers.get(m.to);
        if (peer && peer._via === "bridge") this._drop(peer);
        return;
      }
      if (m.type === "list") {
        const key = String(m.tid || "").trim();
        const waiters = this._listWait.get(key);
        if (waiters) { for (const fn of waiters) fn(m.pubs || [], slot || null); }
        else for (const p of m.pubs || []) {
          if (p.sid) this.presence.set(p.sid, { pub: p.pub, traceid: m.tid, ts: U.now() });
        }
        return;
      }
      if (m.type === "connect_req" && this.signal.euss) {
        if (slot && m.from) this._sidSlot.set(m.from, slot);
        this._sendSig(slot ? { _slot: slot } : null, { type: "connect_ack", from: m.from });
        return;
      }
      if (m.type === "paired" || m.type === "connect_pend") {
        if (m.sid && slot) this._sidSlot.set(m.sid, slot);
        if (m.pub && slot) this._pubSlot.set(String(m.pub).toLowerCase(), slot);
        if (m.sid) this.presence.set(m.sid, { pub: m.pub, traceid: m.tid, ts: U.now() });
        if (m.type === "paired" && m.pub) this._pairedPubs.add(m.pub);
        const fn = this._pairWait.get(m.pub);
        if (fn) { this._pairWait.delete(m.pub); fn(m.sid); }
        return;
      }
      if (m.type === "bridge_ok") {
        const sid = m.from || m.to;
        if (!sid) return;
        const peer = this._peer(sid);
        if (m.pub) {
          peer.pub = peer.pub || m.pub;
          this.presence.set(sid, {
            pub: m.pub, traceid: (this.presence.get(sid) || {}).traceid || "", ts: U.now(),
          });
        }
        this._armBridge(peer, !m.from);
        return;
      }
      if (m.type === "bridge" && m.from) {
        try { this._bridgeRecv(this.peers.get(m.from) || this._peer(m.from), U.unb64(String(m.b64 || ""))); } catch {}
        return;
      }
      if (m.type === "bridge_close" && m.from) {
        const peer = this.peers.get(m.from);
        if (!peer || peer._via !== "bridge") return;
        // The far side may be closing because it already upgraded: if our DataChannel
        // is open too, follow it up rather than killing an authed session.
        if (peer._rtcDc && peer._rtcDc.readyState === "open") this._upgradeToRtc(peer, peer._rtcDc);
        else this._drop(peer);
        return;
      }
      if (m.from === this.sid || (slot && slot.sid && m.from === slot.sid)) return;
      if (m.type === "hello") {
        this.presence.set(m.from, { pub: m.pub, traceid: m.traceid, ts: U.now() });
        return;
      }
      if (m.to !== this.sid && !(slot && slot.sid && m.to === slot.sid)) return;
      if (m.type === "nx") { if (this._native) this._native.onNx(m); return; }
      const peer = this._peer(m.from);
      if (m.type === "offer") {
        const fromPub = (this.presence.get(m.from) || {}).pub;
        if (this._isBlocked(fromPub)) return;
        // "Stop when better appears": a bridged session stays biddable by RTC, so
        // being bridged is no reason to ignore an offer — only a live RTC/native session is.
        if ((peer._via === "native" && peer.dc && peer.dc.readyState === "open") || (peer.authed && peer._via !== "bridge") || (peer.pc && peer._connecting)) return;
        peer._earlyAnswer = null;
        await this._ensurePC(peer, false);
        await peer.pc.setRemoteDescription(m.payload);
        this._flushRemoteIce(peer);
        const ans = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(ans);
        this._sendSig(peer, { type: "answer", from: this.sid, to: m.from, payload: peer.pc.localDescription.toJSON() });
      } else if (m.type === "answer") {
        // An answer can beat setLocalDescription. Hold it until this pc has a local offer.
        if (!peer.pc || !peer.pc.localDescription) peer._earlyAnswer = m.payload;
        else {
          await peer.pc.setRemoteDescription(m.payload).catch(() => {});
          this._flushRemoteIce(peer);
        }
      } else if (m.type === "ice") {
        this._acceptIce(peer, m.payload);
      }
    }

    _peer(sid) {
      let p = this.peers.get(sid);
      if (!p) { p = new Peer(this, sid); this.peers.set(sid, p); }
      if (!p._slot && this._sidSlot) p._slot = this._sidSlot.get(sid) || null;
      return p;
    }

    async _ensurePC(peer, initiator) {
      if (peer.pc) return;
      if (peer._via === "native" && peer.dc && peer.dc.readyState === "open") return;
      const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers || [] });
      peer.pc = pc;
      if (peer._via !== "bridge" && peer._via !== "native") peer._via = "rtc";
      pc.onicecandidate = (e) => {
        if (e.candidate && peer.pc === pc) this._queueLocalIce(peer, e.candidate.toJSON());
      };
      pc.onconnectionstatechange = () => {
        if (!["failed", "closed", "disconnected"].includes(pc.connectionState)) return;
        if (peer._via === "bridge" || (peer._via === "native" && peer.dc && peer.dc.readyState === "open")) {
          // A bridge or live native session survives a failed RTC bid; free the slot for the next one.
          if (peer.pc === pc) {
            try { pc.close(); } catch {}
            peer.pc = null;
            peer._connecting = false;
            this._clearIce(peer);
          }
          return;
        }
        this._drop(peer);
      };
      const wire = (dc) => {
        if (peer._via === "native" && peer.dc && peer.dc.readyState === "open") {
          try { dc.close(); } catch {}
          return;
        }
        peer._rtcDc = dc;
        if (peer._via !== "bridge") peer.dc = dc;
        dc.binaryType = "arraybuffer";
        dc.onopen = () => {
          if (peer._via === "native" && peer.dc && peer.dc !== dc && peer.dc.readyState === "open") {
            try { dc.close(); } catch {}
            return;
          }
          if (peer._via === "bridge") this._upgradeToRtc(peer, dc);
          else this._auth1(peer);
        };
        dc.onmessage = (e) => this._onData(peer, e.data);
        dc.onclose = () => { if (peer._via !== "bridge" && peer.dc === dc) this._failOver(peer); };
      };
      if (initiator) {
        wire(pc.createDataChannel("lt"));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const early = peer._earlyAnswer;
        peer._earlyAnswer = null;
        if (early && peer.pc === pc) {
          await pc.setRemoteDescription(early).catch(() => {});
          this._flushRemoteIce(peer);
        }
        this._sendSig(peer, { type: "offer", from: this.sid, to: peer.sid, payload: pc.localDescription.toJSON() });
      } else {
        pc.ondatachannel = (e) => wire(e.channel);
      }
    }

    _armBridge(peer, asInitiator) {
      if (peer.authed) return;
      // A live native pipe outranks the GPRS relay: a bridge_ok that lands during the
      // native auth window must not downgrade a full-bandwidth socket to a 3 KB/s bridge.
      // Free the relay we didn't ask to need; if native later dies, _failOver re-opens it.
      if (peer._via === "native" && peer.dc && peer.dc.readyState === "open") {
        if (this.signal.euss) { try { this._sendSig(peer, { type: "bridge_close", to: peer.sid }); } catch {} }
        return;
      }
      peer._via = "bridge";
      peer.reach = "bridge";
      // The RTC attempt stays alive: the bridge is a stopgap, not a destination.
      // If the DataChannel opens later, _upgradeToRtc flips the session in place.
      peer.dc = { readyState: "open", bufferedAmount: 0, bufferedAmountLowThreshold: 0,
        send() {}, close() {}, addEventListener() {}, removeEventListener() {} };
      // Keep bidding for the real path on a slow clock ("stop when better appears").
      // Only the bridge initiator offers, so the two sides cannot glare forever; the
      // random period keeps repeated bids from colliding on the same beat anyway.
      if (asInitiator && !peer._rtcRetry) {
        peer._rtcRetry = setInterval(() => {
          if (peer._via !== "bridge" || !this.peers.has(peer.sid)) {
            clearInterval(peer._rtcRetry);
            peer._rtcRetry = null;
            return;
          }
          if (!peer.pc) this._ensurePC(peer, true).catch(() => {});
        }, 12000 + Math.random() * 8000);
      }
      if (asInitiator) this._auth1(peer);
    }

    /**
     * "Stop when better appears": the DataChannel opening while bridged flips the
     * session to RTC in place. Auth is per-peer, not per-path, so it is kept; upper
     * layers are idempotent (claims merge, blobs are seq-addressed, policy is
     * hash-guarded), so a frame raced across both paths is harmless. Bytes already
     * accepted into the bridge outbox finish draining there — accepted means sent —
     * and EUSS hears bridge_close only after the last of them left.
     */
    _upgradeToRtc(peer, dc) {
      if (peer._via !== "bridge" || !dc || dc.readyState !== "open") return;
      peer.dc = dc;
      peer._via = "rtc";
      clearInterval(peer._rtcRetry);
      peer._rtcRetry = null;
      if (peer._bridgeWait) peer._bridgeWait.splice(0).forEach((fn) => fn());
      const q = this._bridgeQ.get(peer.sid);
      const replay = [];
      const cutoff = U.now() - 1500;
      if (peer._bridgeRecent && peer._bridgeRecent.length) {
        for (const r of peer._bridgeRecent) if (r.ts >= cutoff) replay.push(r.body);
        peer._bridgeRecent = [];
      }
      if (q && q.bodies && q.bodies.length) {
        for (const item of q.bodies) replay.push(item.body);
        this._bridgeQ.delete(peer.sid);
      }
      for (const body of replay) {
        try { if (dc.readyState === "open") dc.send(body.buffer); } catch {}
      }
      if (this._bridgeQ.has(peer.sid)) this._drainBridge();
      else if (this.signal.euss) { try { this._sendSig(peer, { type: "bridge_close", to: peer.sid }); } catch {} }
      this._noteReach(peer).catch(() => {});
      if (this.onUpgrade && peer.authed) { try { this.onUpgrade(peer); } catch {} }
      if (!peer.authed) this._auth1(peer);
    }

    /** public | native | nat | bridge | live | offline — contact dots only. */
    reachOf(pub) {
      const peer = this.byPub.get(pub);
      if (peer && peer.authed) return peer._via === "bridge" ? "bridge" : (peer.reach || "nat");
      return this.listPresence().some((p) => p.pub === pub) ? "live" : "offline";
    }

    async _noteReach(peer) {
      if (!peer || peer._via === "bridge") { if (peer) peer.reach = "bridge"; return; }
      if (peer._via === "native" || (peer.dc && peer.dc.claimsOnly)) { peer.reach = peer._via; return; }
      const pc = peer.pc;
      if (!pc || typeof pc.getStats !== "function") { peer.reach = "nat"; return; }
      try {
        await U.sleep(200);
        const stats = await pc.getStats();
        const byId = new Map();
        stats.forEach((r) => byId.set(r.id, r));
        let pair = null;
        for (const r of byId.values()) {
          if (r.type === "candidate-pair" && r.state === "succeeded" && (r.nominated || r.selected)) {
            pair = r; break;
          }
        }
        if (!pair) {
          for (const r of byId.values()) {
            if (r.type === "candidate-pair" && r.state === "succeeded") { pair = r; break; }
          }
        }
        const remote = pair && byId.get(pair.remoteCandidateId);
        const typ = String((remote && remote.candidateType) || "");
        if (typ === "host") {
          peer.reach = isPrivateIp((remote && (remote.address || remote.ip)) || "") ? "nat" : "public";
        } else peer.reach = typ === "relay" ? "bridge" : "nat";
      } catch { peer.reach = "nat"; }
    }

    async _openBridge(peer, timeoutMs = 8000) {
      if (!this.signal.euss || !this._bridge) return false;
      if (peer._via === "bridge" && peer.dc) return true;
      this._sendSig(peer, { type: "bridge_open", to: peer.sid });
      const t0 = U.now();
      while (U.now() - t0 < timeoutMs) {
        if (peer._via === "bridge" && peer.dc) return true;
        if (!this.peers.has(peer.sid)) return false;
        await U.sleep(100);
      }
      return peer._via === "bridge";
    }

    /**
     * EUSS silently drops anything over frameMax or over its per-pub token bucket, so
     * the client speaks the system's own Foxy language on this path too: frames split
     * into fragments the relay can carry, paced so the relay never has cause to drop.
     * send() answers honestly: true = queued and will leave the machine; false = the
     * outbox is full (real backpressure the caller must see) or the frame could never
     * be reassembled at all.
     */
    _bridgeSend(peer, body) {
      if (!this.signal.euss || peer._via !== "bridge" || !this._bridge) return false;
      const u8 = U.toU8(body);
      if (!u8.length || u8.length > BR_ASM_MAX) return false;
      let q = this._bridgeQ.get(peer.sid);
      if (!q) { q = { peer, frags: [], bodies: [], bytes: 0 }; this._bridgeQ.set(peer.sid, q); }
      if (q.bytes >= BR_OUT_CAP) return false;
      // The server sizes frames from b64 length (3·ceil(n/3)), so padding must be
      // budgeted or a full-size fragment reads one byte over the cap and is dropped.
      const room = Math.max(64, Math.floor((this._bridge.frameMax | 0) / 3) * 3 - BR_HDR);
      const count = Math.ceil(u8.length / room);
      const id = peer._bridgeMsg = ((peer._bridgeMsg | 0) + 1) & 0xffff;
      const bodyEntry = { id, body: u8.slice(), left: count };
      q.bodies.push(bodyEntry);
      if (!peer._bridgeRecent) peer._bridgeRecent = [];
      peer._bridgeRecent.push({ ts: U.now(), body: bodyEntry.body });
      if (peer._bridgeRecent.length > 8) peer._bridgeRecent.shift();
      for (let i = 0; i < count; i++) {
        const chunk = u8.subarray(i * room, Math.min(u8.length, (i + 1) * room));
        const f = new Uint8Array(BR_HDR + chunk.length);
        const dv = new DataView(f.buffer);
        f[0] = BR_VER;
        dv.setUint16(1, id, true);
        dv.setUint16(3, i, true);
        dv.setUint16(5, count, true);
        f.set(chunk, BR_HDR);
        f._body = bodyEntry;
        q.frags.push(f);
        q.bytes += f.length;
      }
      this._drainBridge();
      return true;
    }

    /** Bridge outbox depth in bytes — the one live congestion number the UI needs. */
    bridgeBacklog() {
      let n = 0;
      for (const q of this._bridgeQ.values()) n += q.bytes;
      return n;
    }

    /** sendAsync's bridge path: wait for outbox room instead of spinning. */
    async _bridgeAccept(peer, body) {
      if (U.toU8(body).length > BR_ASM_MAX) return false;
      for (;;) {
        if (peer._via !== "bridge") {
          // Upgraded mid-wait — the frame rides the better path instead.
          if (peer.dc && peer.dc.readyState === "open") {
            try { peer.dc.send(U.toU8(body).buffer); return true; } catch { return false; }
          }
          return false;
        }
        if (this._bridgeSend(peer, body)) return true;
        if (!this.peers.has(peer.sid)) return false;
        await new Promise((res) => (peer._bridgeWait || (peer._bridgeWait = [])).push(res));
      }
    }

    /**
     * Mirror of the server's token bucket (bps, burst 2×) minus one frame of headroom:
     * our clock and the relay's never tick together, and a frame arriving a moment
     * "early" would be silently dropped — the one failure mode this path exists to
     * remove. Slow is the intent; mute is the defect.
     */
    _drainBridge() {
      if (this._bridgeTimer || !this._bridgeQ.size) return;
      const step = () => {
        this._bridgeTimer = null;
        if (!this._bridge) { this._bridgeQ.clear(); return; }
        const bps = this._bridge.bps, frameMax = this._bridge.frameMax | 0;
        const burst = Math.max(frameMax, bps * 2 - frameMax);
        const t = U.now();
        let b = this._bridgeBucket;
        if (!b) b = this._bridgeBucket = { tokens: burst, t };
        b.tokens = Math.min(burst, b.tokens + Math.max(0, t - b.t) / 1000 * bps);
        b.t = t;
        let need = 0;
        for (const [sid, q] of [...this._bridgeQ]) {
          while (q.frags.length && q.frags[0].length <= b.tokens) {
            const f = q.frags.shift();
            q.bytes -= f.length;
            b.tokens -= f.length;
            if (f._body && --f._body.left <= 0 && q.bodies) {
              const idx = q.bodies.indexOf(f._body);
              if (idx >= 0) q.bodies.splice(idx, 1);
            }
            this._sendSig(sid, { type: "bridge", to: sid, b64: U.b64(f) });
          }
          if (q.peer._bridgeWait && q.bytes < BR_OUT_CAP) {
            q.peer._bridgeWait.splice(0).forEach((fn) => fn());
          }
          if (!q.frags.length) {
            this._bridgeQ.delete(sid);
            // A peer that upgraded mid-drain: tell EUSS only after its last byte left.
            if (q.peer._via !== "bridge") {
              try { this._sendSig(sid, { type: "bridge_close", to: sid }); } catch {}
            }
          } else need = Math.max(need, q.frags[0].length);
        }
        if (this._bridgeQ.size) {
          this._bridgeTimer = setTimeout(step, Math.max(50, Math.ceil((need - b.tokens) / bps * 1000)));
        }
      };
      this._bridgeTimer = setTimeout(step, 0);
    }

    /**
     * Reassembly is capped three ways (total size, concurrent partials, idle TTL) so a
     * malicious or dead sender holds at most a bounded scrap of memory, never a growing
     * one. A completed message enters _onData exactly as a DataChannel frame would.
     */
    _bridgeRecv(peer, u8) {
      if (u8.length <= BR_HDR || u8[0] !== BR_VER) return;
      const dv = new DataView(u8.buffer, u8.byteOffset);
      const id = dv.getUint16(1, true), idx = dv.getUint16(3, true), count = dv.getUint16(5, true);
      if (!count || idx >= count) return;
      const chunk = u8.subarray(BR_HDR);
      if (count === 1) { this._onData(peer, chunk.slice()).catch(() => {}); return; }
      const t = U.now();
      let rx = peer._bridgeRx;
      if (!rx) rx = peer._bridgeRx = new Map();
      for (const [k, p] of rx) if (t - p.ts > BR_RX_TTL) rx.delete(k);
      let p = rx.get(id);
      if (!p) {
        if (rx.size >= BR_RX_MAX) return;
        p = { count, parts: new Array(count), got: 0, bytes: 0, ts: t };
        rx.set(id, p);
      }
      if (p.count !== count) { rx.delete(id); return; }
      p.ts = t;
      if (p.parts[idx]) return;
      p.parts[idx] = chunk.slice();
      p.got++;
      p.bytes += chunk.length;
      if (p.bytes > BR_ASM_MAX) { rx.delete(id); return; }
      if (p.got < p.count) return;
      rx.delete(id);
      this._onData(peer, U.concat(...p.parts)).catch(() => {});
    }

    async _ensurePaired(tid, pub, timeoutMs = 8000) {
      if (!this.signal.euss || !pub) return true;
      if (this._pairedPubs.has(pub)) return true;
      const slot = this._pubSlot.get(String(pub || "").toLowerCase());
      this._sendSig(slot ? { _slot: slot } : null, { type: "connect", tid: String(tid || "").trim(), pub });
      return new Promise((res) => {
        const timer = setTimeout(() => { this._pairWait.delete(pub); res(this._pairedPubs.has(pub)); }, timeoutMs);
        const prev = this._pairWait.get(pub);
        this._pairWait.set(pub, (sid) => {
          clearTimeout(timer);
          if (prev) prev(sid);
          if (sid) this._pairedPubs.add(pub);
          res(!!sid || this._pairedPubs.has(pub));
        });
      });
    }

    async connect(sid, timeoutMs = 15000) {
      await this.whenReady();
      if (this.signal.euss) {
        const info = this.presence.get(sid);
        if (info && info.pub) {
          if (this._isBlocked(info.pub)) return null;
          const ok = await this._ensurePaired(info.traceid || this.id.traceid, info.pub, Math.min(8000, timeoutMs));
          if (!ok) return null;
        }
      }
      const existing = this.peers.get(sid);
      if (existing && existing.authed) return existing;
      const peer = existing && existing._connecting ? existing : this._peer(sid);
      if (this._native && !peer.authed) {
        try {
          const facade = await this._native.connectPeer(peer, Math.min(6000, timeoutMs));
          if (facade) {
            if (peer.authed && peer.dc && peer.dc.readyState === "open") {
              try { facade.close(); } catch {}
              return peer;
            }
            this._wireNative(peer, facade);
            const tn = U.now();
            while (U.now() - tn < Math.min(6000, timeoutMs)) {
              if (peer.authed) return peer;
              if (!this.peers.has(sid)) return null;
              await U.sleep(120);
            }
          }
        } catch {}
      }
      if (!peer._connecting) {
        peer._connecting = true;
        try { await this._ensurePC(peer, true); } catch {}
      }
      const rtcBudget = Math.min(Math.floor(timeoutMs * 0.55), 9000);
      const t0 = U.now();
      let bridgeStarted = false;
      while (U.now() - t0 < rtcBudget) {
        if (peer.authed) return peer;
        if (!this.peers.has(sid)) return null;
        // Same-host WebRTC usually never finishes. Open the relay beside it
        // instead of waiting out the whole RTC budget before the first byte.
        if (!bridgeStarted && this._bridge && U.now() - t0 >= 400) {
          bridgeStarted = true;
          this._openBridge(peer, Math.max(2000, timeoutMs - (U.now() - t0))).catch(() => {});
        }
        await U.sleep(150);
      }
      if (!bridgeStarted && !peer.authed && this._bridge) {
        await this._openBridge(peer, Math.max(2000, timeoutMs - (U.now() - t0)));
      }
      const t1 = U.now();
      while (U.now() - t1 < Math.max(2000, timeoutMs - (t1 - t0))) {
        if (peer.authed) return peer;
        if (!this.peers.has(sid)) return null;
        await U.sleep(150);
      }
      return null;
    }

    /** Dialer side: a native pipe opened toward `peer` becomes its channel. */
    _wireNative(peer, facade) {
      if (!facade || facade.readyState !== "open") return;
      if (peer._via === "bridge" && this.signal.euss) {
        try { this._sendSig(peer, { type: "bridge_close", to: peer.sid }); } catch {}
      }
      this._bridgeQ.delete(peer.sid);
      clearInterval(peer._rtcRetry);
      peer._rtcRetry = null;
      peer._via = "native";
      peer.reach = "native";
      peer.dc = facade;
      peer._authSent = false;
      peer._replied = false;
      peer._verified = false;
      peer.authed = false;
      if (peer.pc) {
        try { peer.pc.close(); } catch {}
        peer.pc = null;
        peer._connecting = false;
        this._clearIce(peer);
      }
      facade.onmessage = (e) => this._onData(peer, e.data).catch(() => {});
      facade.onclose = () => { if (peer._via === "native" && peer.dc === facade) this._failOver(peer); };
      this._auth1(peer);
    }

    /** Listener side: an inbound native pipe has no sid yet; auth binds it to a pub. */
    _adoptNativeInbound(facade) { return this.adoptLink(facade, "native", "nx:"); }

    /** Any duplex pipe a device lends (native socket, radio, serial) joins here; auth binds it to a pub. */
    adoptLink(facade, via, prefix) {
      const peer = this._peer((prefix || via + ":") + facade.conn);
      peer._via = via;
      peer.reach = via;
      peer.dc = facade;
      facade.onmessage = (e) => this._onData(peer, e.data).catch(() => {});
      facade.onclose = () => { if (peer.dc === facade) this._failOver(peer); };
      if (facade.readyState !== "open") { this._drop(peer); return peer; }
      this._auth1(peer);
      return peer;
    }

    /**
     * A direct pipe (native or RTC) that dies after the EUSS session is up is not
     * the end of the peer. Same-host WebRTC and loopback native sockets open, pass
     * auth, then close; the relay bridge is the path that stays. Re-pair over it
     * instead of forgetting an authed pub.
     */
    _failOver(peer) {
      if (!peer || !this.peers.has(peer.sid)) return;
      // If another open authed link for the same pub already exists (e.g. inbound nx:* during simultaneous dial),
      // drop the dying link so _drop promotes the live link into byPub instead of issuing a doomed bridge_open!
      if (peer.pub) {
        for (const alt of this.peers.values()) {
          if (alt && alt !== peer && alt.authed && alt.pub === peer.pub && alt.dc && alt.dc.readyState === "open") {
            this._drop(peer);
            return;
          }
        }
      }
      // Inbound synthetic sids (e.g. nx:*) have no signal-server peer id for bridge_open; drop cleanly.
      if (!peer.sid || String(peer.sid).includes(":") || !(this._bridge && this.signal && this.signal.euss)) {
        this._drop(peer);
        return;
      }
      peer.authed = false;
      peer._authSent = false;
      peer._replied = false;
      peer._verified = false;
      if (peer.pub && this.byPub.get(peer.pub) === peer) this.byPub.delete(peer.pub);
      peer._via = "bridge";
      peer.reach = "bridge";
      peer.dc = { readyState: "open", bufferedAmount: 0, bufferedAmountLowThreshold: 0,
        send() {}, close() {}, addEventListener() {}, removeEventListener() {} };
      try { if (peer.pc) peer.pc.close(); } catch {}
      peer.pc = null;
      peer._connecting = false;
      try { this._sendSig(peer, { type: "bridge_open", to: peer.sid }); } catch {}
    }

    connectToPub(pubHex, timeoutMs) {
      const authed = this.byPub.get(pubHex);
      if (authed && authed.authed && authed.dc && authed.dc.readyState === "open") return Promise.resolve(authed);
      const here = this.listPresence().find((p) => p.pub === pubHex);
      return here ? this.connect(here.sid, timeoutMs) : Promise.resolve(null);
    }

    _auth1(peer) {
      if (!peer || peer._authSent) return;
      peer._authSent = true;
      peer.send({ t: "auth1", pub: this.id.pubHex, traceid: this.id.traceid, nonce: peer._nonce });
    }

    /**
     * Frames from one peer are handled strictly in arrival order: auth awaits sign/verify,
     * and a frame overtaking a pending auth2 would be dropped as unauthenticated.
     */
    _onData(peer, buf) {
      const run = (peer._rx || Promise.resolve()).then(() => this._onFrameIn(peer, buf));
      peer._rx = run.catch(() => {});
      return run;
    }

    async _onFrameIn(peer, buf) {
      const b = new Uint8Array(buf);
      const hlen = new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
      const header = JSON.parse(U.text(b.subarray(4, 4 + hlen)));
      const payload = b.subarray(4 + hlen);
      if (header.t === "auth1") {
        peer.pub = header.pub; peer.traceid = header.traceid;
        peer.send({ t: "auth2", sig: U.hex(await this.id.sign(U.utf8("lt-auth:" + header.nonce))) });
        peer._replied = true;
        this._auth1(peer);
        if (peer._verified) this._authed(peer);
        return;
      }
      if (header.t === "auth2") {
        if (!peer.pub) return;
        if (!(await Identity.verify(peer.pub, U.utf8("lt-auth:" + peer._nonce), header.sig))) {
          this._drop(peer);
          return;
        }
        peer._verified = true;
        // Not authed until our own auth2 is out, so nothing we send can overtake it.
        if (peer._replied) this._authed(peer);
        return;
      }
      if (!peer.authed) return;
      peer.inbox.push({ header, payload });
      this.onFrame && this.onFrame(peer, header, payload);
    }

    _authed(peer) {
      if (peer.authed) return;
      if (!peer.dc || peer.dc.readyState !== "open") { this._drop(peer); return; }
      peer.authed = true;
      const had = this.byPub.get(peer.pub);
      const isSelf = peer.pub === this.id.pubHex;
      const hadLive = !!(had && had !== peer && had.authed && had.dc && had.dc.readyState === "open");
      const rank = (p) => (p.dc && p.dc.claimsOnly) ? 0 : p._via === "bridge" ? 1 : 2;
      if (!isSelf && hadLive && rank(peer) < rank(had)) {
        if (peer._via === "bridge") this._drop(peer);
        return;
      }
      if (!isSelf || !hadLive || rank(peer) >= rank(had)) {
        this.byPub.set(peer.pub, peer);
      }
      if (!isSelf && hadLive && had._via === "bridge" && rank(peer) > rank(had)) {
        this._drop(had);
      }
      this._noteReach(peer).catch(() => {});
      this.onPeer && this.onPeer(peer);
    }

    _acceptIce(peer, payload) {
      const list = Array.isArray(payload) ? payload : (payload ? [payload] : []);
      for (const c of list) {
        if (!c || typeof c !== "object") continue;
        if (peer.pc && peer.pc.remoteDescription) Promise.resolve(peer.pc.addIceCandidate(c)).catch(() => {});
        else if (!peer._iceQ || peer._iceQ.length < ICE_Q_MAX) {
          if (!peer._iceQ) peer._iceQ = [];
          peer._iceQ.push(c);
        }
      }
    }

    _flushRemoteIce(peer) {
      const pc = peer.pc;
      if (!pc || !pc.remoteDescription) return;
      const q = peer._iceQ || [];
      peer._iceQ = [];
      for (const c of q) Promise.resolve(pc.addIceCandidate(c)).catch(() => {});
    }

    _clearIce(peer) {
      peer._iceQ = [];
      peer._earlyAnswer = null;
      peer._iceOut = [];
      if (peer._iceTimer) { clearTimeout(peer._iceTimer); peer._iceTimer = null; }
    }

    _queueLocalIce(peer, cand) {
      if (!cand) return;
      if (!peer._iceOut) peer._iceOut = [];
      peer._iceOut.push(cand);
      if (peer._iceOut.length >= ICE_BATCH_N) this._flushLocalIce(peer);
      else this._armIceTimer(peer);
    }

    _armIceTimer(peer) {
      if (peer._iceTimer) return;
      peer._iceTimer = setTimeout(() => {
        peer._iceTimer = null;
        this._flushLocalIce(peer);
      }, ICE_BATCH_MS);
    }

    _flushLocalIce(peer) {
      if (peer._iceTimer) { clearTimeout(peer._iceTimer); peer._iceTimer = null; }
      const q = peer._iceOut;
      if (!q || !q.length) return;
      if (!peer.pc || !this.peers.has(peer.sid)) { peer._iceOut = []; return; }
      const batch = q.splice(0, ICE_BATCH_N);
      const payload = batch.length === 1 ? batch[0] : batch;
      this._sendSig(peer, { type: "ice", from: this.sid, to: peer.sid, payload });
      if (q.length) this._armIceTimer(peer);
    }

    _drop(peer) {
      if (!this.peers.has(peer.sid)) return;
      this._clearIce(peer);
      if (peer._via === "bridge" && this.signal.euss) {
        try { this._sendSig(peer, { type: "bridge_close", to: peer.sid }); } catch {}
      }
      this._bridgeQ.delete(peer.sid);
      if (peer._bridgeWait) peer._bridgeWait.splice(0).forEach((fn) => fn());
      clearInterval(peer._rtcRetry);
      peer._rtcRetry = null;
      this.peers.delete(peer.sid);
      if (peer.pub && this.byPub.get(peer.pub) === peer) {
        this.byPub.delete(peer.pub);
        for (const alt of this.peers.values()) {
          if (alt && alt.authed && alt.pub === peer.pub && alt.dc && alt.dc.readyState === "open") { this.byPub.set(peer.pub, alt); break; }
        }
      }
      peer.close();
      this.onGone && this.onGone(peer);
    }

    close() {
      clearInterval(this._helloTimer);
      clearTimeout(this._bridgeTimer);
      this._bridgeTimer = null;
      this._bridgeQ.clear();
      for (const p of [...this.peers.values()]) this._drop(p);
      if (this._native) { try { this._native.detach(); } catch {} this._native = null; }
      this.signal.close();
    }
  }

  window.LT = Object.assign(window.LT, { P2P });
  if (window.LT && LT.registerSource) LT.registerSource("net/p2p.js", __lt_net_p2p);
})();
