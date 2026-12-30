// core/devices.js — hardware this machine's host can reach (Bluetooth, LoRa radio, serial …).
// Port registers a device once and gives it a role:
//   apps — lent to hub apps through the gate, asked once per app like the camera;
//   link — Port's own: one more pipe for P2P, peer-equal with WebRTC and the native socket, so
//          auth, policy and audits run over it unchanged. A link carries claims only: a radio can
//          name a hash long before it could move the body, so bodies come by their carry sources
//          (a URL reached over 5G, IPFS, a friend's copy) and the hash decides, as everywhere.
// The host speaks capability "hw": hw.list · hw.scan · hw.open · hw.send · hw.close, and events
// hw.msg {id, from, b64} · hw.state {id, state}. Reference device: a Meshtastic LoRa node paired
// over BLE (≈200-byte frames, about 1 kbit/s); anything with that shape plugs in the same way.
(function __lt_core_devices(){
  const { U } = window.LT;
  const HELLO = 1, PART = 2;
  const HEAD = 7;               // type · msg id (4) · index · count
  const HELLO_MS = 60000;
  const ROLES = new Set(["off", "apps", "link"]);
  const DEV_RE = /^[a-z0-9]{2,16}$/;
  const SAME = new WeakMap();

  function deviceSelf() {
    const id = (window.LT.Activity && typeof LT.Activity.deviceId === "function") ? LT.Activity.deviceId() : "d0";
    const label = (window.LT.Activity && typeof LT.Activity.deviceLabel === "function") ? LT.Activity.deviceLabel() : "Device";
    return { id: String(id || "d0"), label: label || "Device" };
  }
  function samePub(k, peer) {
    if (!peer || peer.authed !== true) return false;
    const pub = String(peer.pub || "").toLowerCase();
    const mine = String(k.id && k.id.pubHex || "").toLowerCase();
    return /^[0-9a-f]{64}$/.test(pub) && pub === mine;
  }
  // A caller is this identity only when the authed peer's pub matches and the device id is in the registry.
  function verifySame(k, peer, dev) {
    const s = SAME.get(k);
    if (!s || !samePub(k, peer)) return false;
    const id = String(dev || "");
    if (!DEV_RE.test(id) || id === s.self) return false;
    const row = s.reg.get(id);
    return !!(row && row.pub === String(peer.pub || "").toLowerCase());
  }

  function host() {
    const n = window.EUSNative;
    return n && typeof n.invoke === "function" && typeof n.on === "function" ? n : null;
  }

  /** One neighbour heard on a link device, shaped like a DataChannel for P2P. */
  class LinkPipe {
    constructor(link, from) {
      this.link = link;
      this.from = from;
      this.conn = link.dev.id + ":" + from;
      this.claimsOnly = true;
      this.readyState = "open";
      this.binaryType = "arraybuffer";
      this.bufferedAmount = 0;
      this.bufferedAmountLowThreshold = 0;
      this.onopen = this.onmessage = this.onclose = null;
      this._parts = new Map();
      this._seq = (Math.random() * 0xffffffff) >>> 0;
    }
    send(buf) {
      if (this.readyState !== "open") return false;
      const u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : U.toU8(buf);
      const room = Math.max(16, (this.link.dev.mtu | 0 || 200) - HEAD);
      const n = Math.ceil(u8.length / room) || 1;
      if (n > 255) return false;
      const id = (this._seq = (this._seq + 1) >>> 0);
      for (let i = 0; i < n; i++) {
        const chunk = u8.subarray(i * room, (i + 1) * room);
        const f = new Uint8Array(HEAD + chunk.length);
        f[0] = PART;
        new DataView(f.buffer).setUint32(1, id);
        f[5] = i; f[6] = n;
        f.set(chunk, HEAD);
        this.link.tx(this.from, f);
      }
      return true;
    }
    _rx(f) {
      const id = new DataView(f.buffer, f.byteOffset).getUint32(1);
      const i = f[5], n = f[6];
      let m = this._parts.get(id);
      if (!m) { m = { n, got: new Map(), at: U.now() }; this._parts.set(id, m); }
      m.got.set(i, f.slice(HEAD));
      if (m.got.size < m.n) return;
      this._parts.delete(id);
      const out = U.concat(...[...Array(m.n).keys()].map((k) => m.got.get(k)));
      if (this.onmessage) this.onmessage({ data: out.buffer.slice(out.byteOffset, out.byteOffset + out.length) });
      for (const [k, v] of this._parts) if (U.now() - v.at > 120000) this._parts.delete(k);
    }
    close() {
      if (this.readyState === "closed") return;
      this.readyState = "closed";
      this.link.pipes.delete(this.from);
      if (this.onclose) this.onclose();
    }
    addEventListener() {}
    removeEventListener() {}
  }

  /** A registered device in role "link": demuxes the shared air into one pipe per neighbour. */
  class Link {
    constructor(k, dev, n) {
      this.k = k; this.dev = dev; this.n = n;
      this.pipes = new Map();
      this.timer = setInterval(() => this.hello(), HELLO_MS);
    }
    tx(to, u8) { this.n.invoke("hw.send", { id: this.dev.id, to, b64: U.b64(u8) }).catch(() => {}); }
    hello() { this.tx("*", Uint8Array.of(HELLO)); }
    rx(from, u8) {
      if (!from || !u8.length) return;
      let p = this.pipes.get(from);
      if (!p) {
        p = new LinkPipe(this, from);
        this.pipes.set(from, p);
        this.k.p2p.adoptLink(p, this.dev.kind || "radio");
      }
      if (u8[0] === PART && u8.length > HEAD) p._rx(u8);
    }
    close() {
      clearInterval(this.timer);
      for (const p of [...this.pipes.values()]) p.close();
      this.n.invoke("hw.close", { id: this.dev.id }).catch(() => {});
    }
  }

  function mount(k) {
    const n = host();
    const st = { reg: new Map(), state: new Map(), links: new Map() };
    const KEY = ["os", "hw"];
    const save = () => k.local.set(KEY, [...st.reg.values()]).catch(() => {});
    const view = (d) => Object.assign({}, d, { state: st.state.get(d.id) || "idle" });
    const need = () => { if (!n) throw new Error("this device's host has no hardware bridge"); return n; };
    const byId = (id) => {
      const d = st.reg.get(String(id && id.id || id || ""));
      if (!d) throw new Error("no registered device " + (id && id.id || id));
      return d;
    };

    async function apply(d) {
      const live = st.links.get(d.id);
      if (d.role === "link" && !live && n) {
        await n.invoke("hw.open", { id: d.id });
        const l = new Link(k, d, n);
        st.links.set(d.id, l);
        l.hello();
      } else if (d.role !== "link" && live) {
        live.close();
        st.links.delete(d.id);
      }
    }

    if (n) {
      n.on("hw.msg", (m) => {
        const id = String(m && m.id || "");
        const u8 = U.unb64(String(m && m.b64 || ""));
        const l = st.links.get(id);
        if (l) return l.rx(String(m.from || ""), u8);
        const d = st.reg.get(id);
        if (d && d.role === "apps") k.emit("hw.msg", { id, from: m.from, b64: m.b64 });
      });
      n.on("hw.state", (m) => {
        st.state.set(String(m && m.id || ""), String(m && m.state || ""));
        k.emit("hw", { id: m && m.id, state: m && m.state });
      });
    }
    k.local.get(KEY).then((list) => {
      for (const d of Array.isArray(list) ? list : []) { st.reg.set(d.id, d); apply(d).catch(() => {}); }
    }).catch(() => {});

    k.svc("hw", {
      // Port: what the host can see, and what this machine keeps.
      scan: async () => {
        const list = await need().invoke("hw.scan").catch(() => need().invoke("hw.list"));
        return (Array.isArray(list) ? list : []).map((d) => Object.assign({ registered: st.reg.has(d.id) }, d));
      },
      registry: () => [...st.reg.values()].map(view),
      register: async (o) => {
        const id = String(o && o.id || "");
        if (!id) throw new Error("register needs {id}");
        const role = ROLES.has(o.role) ? o.role : "apps";
        const found = ((await need().invoke("hw.list").catch(() => [])) || []).find((x) => x.id === id) || {};
        const d = {
          id, role,
          name: String(o.name || found.name || id).slice(0, 60),
          kind: String(found.kind || o.kind || "device").slice(0, 16),
          model: String(found.model || o.model || "").slice(0, 40),
          mtu: Number(found.mtu || o.mtu) || 0,
          bps: Number(found.bps || o.bps) || 0,
        };
        st.reg.set(id, d);
        await save();
        await apply(d);
        k.emit("hw", { id, role });
        return view(d);
      },
      forget: async (id) => {
        const d = byId(id);
        d.role = "off";
        await apply(d);
        st.reg.delete(d.id);
        await save();
        k.emit("hw", { id: d.id, role: null });
        return true;
      },
      // Apps: only devices Port lent them.
      list: () => [...st.reg.values()].filter((d) => d.role === "apps").map(view),
      open: async (id) => {
        const d = byId(id);
        if (d.role !== "apps") throw new Error(d.name + " is not lent to apps");
        await need().invoke("hw.open", { id: d.id });
        return view(d);
      },
      send: async (o) => {
        const d = byId(o && o.id);
        if (d.role !== "apps") throw new Error(d.name + " is not lent to apps");
        await need().invoke("hw.send", { id: d.id, to: o.to ? String(o.to) : "*", b64: String(o.b64 || "") });
        return true;
      },
      close: async (id) => {
        const d = byId(id);
        if (d.role === "apps") await need().invoke("hw.close", { id: d.id });
        return true;
      },
      links: () => [...st.links.values()].map((l) => ({ id: l.dev.id, name: l.dev.name, kind: l.dev.kind, heard: [...l.pipes.keys()] })),
      same: () => {
        const s = SAME.get(k);
        if (!s) return { self: { id: "", label: "", svc: false }, devices: [] };
        return {
          self: { id: s.self, label: s.label, svc: !!s.svc },
          devices: [...s.reg.values()].map((d) => ({ id: d.id, label: d.label, svc: !!d.svc, at: d.at || 0 })),
        };
      },
    }, {
      _hint: "hardware the host reaches — Port registers it; apps borrow what Port lends",
      scan: { hint: "devices the host can see (Port)", sig: "" },
      registry: { hint: "registered devices and their roles (Port)", sig: "", readOnly: true },
      register: { hint: "keep a device: role apps (lend to apps) · link (Port's own pipe) · off", sig: "<json:{id,name?,role}>" },
      forget: { hint: "drop a registered device (Port)", sig: "<id>" },
      list: { hint: "devices lent to apps", sig: "", readOnly: true },
      open: { hint: "start using a lent device; frames arrive as event hw.msg", sig: "<id>" },
      send: { hint: "send a frame {id, to?, b64}", sig: "<json>" },
      close: { hint: "stop using a lent device", sig: "<id>" },
      links: { hint: "link devices and the neighbours heard on each", sig: "", readOnly: true },
      same: { hint: "other devices signed in as this identity", sig: "", readOnly: true },
    });

    const me = deviceSelf();
    const same = { self: me.id, label: me.label, svc: false, reg: new Map() };
    SAME.set(k, same);
    const persist = () => k.local.set(["os", "devices", "same"], [...same.reg.values()]).catch(() => {});
    k.local.get(["os", "devices", "same"]).then((list) => {
      for (const row of Array.isArray(list) ? list : []) {
        const id = String(row && row.id || "");
        const pub = String(row && row.pub || "").toLowerCase();
        if (!DEV_RE.test(id) || id === same.self || pub !== String(k.id.pubHex || "").toLowerCase()) continue;
        if (same.reg.has(id)) continue;
        same.reg.set(id, row);
      }
    }).catch(() => {});
    const announce = () => {
      const map = k.p2p && k.p2p.byPub;
      const peer = map && (map.get(k.id.pubHex) || map.get(String(k.id.pubHex || "").toLowerCase()));
      if (!peer || peer.authed !== true || typeof peer.send !== "function") return;
      peer.send({ t: "devices.link", id: same.self, label: same.label, svc: !!same.svc, ts: Date.now() });
    };
    k.frames.on("devices", (peer, h) => {
      if (!h || h.t !== "devices.link" || !samePub(k, peer)) return;
      const id = String(h.id || "");
      if (!DEV_RE.test(id) || id === same.self) return;
      same.reg.set(id, {
        id, pub: String(peer.pub).toLowerCase(),
        label: String(h.label || "Device").slice(0, 40),
        svc: !!h.svc, at: Date.now(),
      });
      persist();
    });
    k.on("peer", (peer) => { if (samePub(k, peer)) announce(); });
    const nSame = host();
    if (nSame) nSame.invoke("info").then((info) => {
      same.svc = !!(info && Array.isArray(info.capabilities) && info.capabilities.includes("svc"));
      announce();
    }).catch(() => {});
  }

  window.LT = Object.assign(window.LT || {}, { Devices: { mount, LinkPipe, HEAD, HELLO, PART, verifySame } });
  if (window.LT && LT.registerSource) LT.registerSource("core/devices.js", __lt_core_devices);
})();
