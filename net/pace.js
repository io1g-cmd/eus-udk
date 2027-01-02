// net/pace.js — how much attention each peer gets right now, as one weight in [0, 1].
// Local and one-sided: looking at someone raises them here and tells them nothing.
//   weight = max(focus, distance, read). Distance is that of the thing when its path has a place (my own fridge on a
//   station is as far as the station), else that of the person. It only orders and spaces work inside config.live and
//   claimRateLimit; it is never a second limit. A peer nothing is known about is NEUTRAL, which is
//   exactly the pace every peer had before this file existed.
(function __lt_net_pace(){
  const { U } = window.LT;
  const FAST = 0.5;            // at or above: full share, own clock, verified on arrival
  const NEUTRAL = 0.5;
  const ROUGH_W = 0.75;        // near as far as anybody can tell: full speed, yet after who is surely near
  const READ_W = 0.8;          // read by an app: ahead of neutral, behind what is on screen
  const W_MIN = 0.03;
  const NEAR_KM = 30;
  const FAR_KM = 20000;
  const FOCUS_MS = 5000;
  const ANCHOR_MS = 10 * 60000;
  const READ_MS = 90000;
  const PIN_MS = 15000;
  const SUB_MAX_MS = 60000;    // a far real-time job still meets at least this often
  const REALTIME_S = 15;
  const DRAIN_CAP_MS = 2000;   // a write never waits longer than this for the barrier
  const FOCUS_MAX = 256, SCOPE_MAX = 32, SPACE_MAX = 16, PEER_MAX = 4096, READ_MAX = 512, PIN_MAX = 128;
  const TTL_MAX = 10 * 60000;
  const OWN = "\0own";         // heard from another device of mine
  const HEX = /^[0-9a-f]{64}$/i;
  const STEPS = 64;
  const LUT = Float32Array.from({ length: STEPS + 1 }, (_, i) => Math.pow(W_MIN, i / STEPS));

  const segsOf = (p) => (Array.isArray(p) ? p.map(String) : String(p == null ? "" : p).split(/[\n/]/)).filter(Boolean);
  const keyOf = (p) => (Array.isArray(p) ? p.join("\n") : String(p == null ? "" : p));
  const under = (path, root) => path === root || path.startsWith(root + "\n");
  const pubOf = (v) => { const s = String(v || "").toLowerCase(); return HEX.test(s) ? s : ""; };
  const put = (map, k, v, max) => { map.delete(k); map.set(k, v); while (map.size > max) map.delete(map.keys().next().value); };
  const num = (v, d) => { const n = Number(v); return v != null && Number.isFinite(n) && n > 0 ? n : d; };

  class Pace {
    constructor(port) {
      this.port = port;
      this.k = port.k;
      this._focus = new Map();   // app \0 space → { peers: Map(pub → w), until, all }
      this._spaces = new Map();  // space → { anchors: Map(app → {at, near, far, until}), peers: Map(pub → at) }
      this._reads = new Map();   // pub → until
      this._shared = new Map();  // pub → when my other devices were told
      this._pins = new Map();    // pub → until
      this._paths = new Map();   // conversation root → until
      this.stats = { flushes: 0, drained: 0, reads: 0 };
      this._things = new Map();  // path root → its place
      this.turn = 0;             // moves when what is near changed; the byte queue then weighs again
      this._tell = null;         // what people I know may hear of my region
      if (this.k.db) this.k.db.beforeWrite = (path) => this.onActiveWrite(path);
      this.settle().then(() => this.allowed()).catch(() => {});
    }
    /** My region, from the start and without asking. A real position takes over when one is given. */
    async settle() {
      const P = window.LT.Place;
      if (!P || !P.home) return;
      const h = await P.home(this.k), s = this._space(h.space);
      this._tell = !h.off && h.share ? P.rough(h) : null;
      const own = s.anchors.get("");
      this._moved();
      this._off = h.off;
      if (own && !own.rough && !h.off) return;
      if (h.off) { s.anchors.delete(""); for (const x of this._spaces.values()) for (const [pub, at] of x.peers) if (at.accKm) x.peers.delete(pub); }
      else s.anchors.set("", { at: this._at(h, s.name), near: NEAR_KM, far: FAR_KM, until: Infinity, rough: true });
    }
    _moved() { const n = U.now(); if (n - (this._turnAt || 0) > 1000) { this._turnAt = n; this.turn++; } }
    /** Location somebody already allowed here is used from the start; nobody is ever asked by this. */
    async allowed() {
      const nav = typeof navigator !== "undefined" ? navigator : null, p = nav && nav.permissions && nav.permissions.query ? await nav.permissions.query({ name: "geolocation" }).catch(() => null) : null;
      if (p && p.state === "granted" && !(await window.LT.Place.home(this.k)).off) await this.k.call("geo.once").catch(() => null);
    }
    /** Weight of a thing by its own place, or -1 when its path has none. Said by a program, or read from the address. */
    _thing(path, mine, now) {
      const P = window.LT.Place; let at = null, n = 0;
      if (this._things.size) for (const [root, g] of this._things) if (root.length > n && under(path, root)) { at = g; n = root.length; }
      if (!at && this.k._where) at = this.k._where.at(path); // as it was signed
      if (!at && !mine && P && P.ofPath) at = P.ofPath(path);
      return at ? this._near(at, now) : -1;
    }
    _near(at, now) {
      const P = window.LT.Place; let w = -1;
      for (const t of this._spaces.values()) for (const [app, a] of t.anchors) {
        if (a.until <= now) { t.anchors.delete(app); continue; }
        const d = P.distKm(a.at, at); if (d == null) continue;
        const acc = (a.at.accKm || 0) + (at.accKm || 0), v = Pace.radial(Math.max(0, d - acc), a.near, a.far);
        w = Math.max(w, acc > a.near ? Math.min(ROUGH_W, v) : v);
      }
      return w;
    }
    tell() { return this._tell || undefined; }
    /** Someone I know says roughly where they are. A finer place an app knows is kept. */
    hear(pub0, v) {
      const P = window.LT.Place, pub = pubOf(pub0), g = pub && P && P.geo ? P.geo(v) : null;
      if (!g) return false;
      const s = this._space(g.space), old = s.peers.get(pub);
      if (old && !old.accKm) return false;
      const at = this._at(P.rough(g), s.name);
      put(s.peers, pub, at, PEER_MAX);
      return true;
    }

    /** Distance → weight: 1 up to near, then an even fall per doubling, down to W_MIN at far. */
    static radial(d, near, far) {
      if (d <= near) return 1;
      if (d >= far) return LUT[STEPS];
      return LUT[Math.round(STEPS * Math.log(d / near) / Math.log(far / near))];
    }

    /** Part of the normal rate and clock a weight earns; everything from FAST up earns all of it. */
    static share(w) { return Math.max(W_MIN, Math.min(1, w / FAST)); }

    weight(pub, path) {
      const p = String(pub || "").toLowerCase(), now = U.now(), me = this.k.id && this.k.id.pubHex, mine = !p || p === me;
      if (mine && !(path && (this._things.size || (this.k._where && this.k._where.size)))) return 1;
      if (!mine && (this._pins.get(p) || 0) > now) return 1;
      if (path) {
        const s = String(path).split("\n");
        if (s[0] === "profile" && s[3] === "to" && (s[5] === me || s[5] === p)) return 1; // a letter between us two
        if (this._paths.size) for (const [root, until] of this._paths) if (until > now && under(path, root)) return 1;
      }
      const own = path ? this._thing(String(path), mine, now) : -1;
      if (mine) return own < 0 ? 1 : own;
      let w = -1;
      for (const [k, f] of this._focus) {
        if (f.until <= now) { this._focus.delete(k); continue; }
        const v = f.all ? 1 : f.peers.get(p);
        if (v > w) w = v;
      }
      if (w >= 1) return 1;
      const r = own >= 0 ? own : this._radial(p, now);
      if (r > w) w = r;
      if (own >= 0) return w;
      if ((this._reads.get(p) || 0) > now && READ_W > w) w = READ_W;
      return w < 0 ? NEUTRAL : w;
    }
    /** Looked at, read or spoken with right now: attention, not distance. It passes every line. */
    watched(pub0) {
      const pub = String(pub0 || "").toLowerCase(), now = U.now();
      if ((this._pins.get(pub) || 0) > now || (this._reads.get(pub) || 0) > now) return true;
      for (const f of this._focus.values()) if (f.until > now && (f.peers.get(pub) || 0) >= READ_W) return true;
      return false;
    }
    _radial(pub, now) {
      let w = -1;
      if (window.LT.Place && LT.Place.distKm) for (const s of this._spaces.values()) { const at = s.peers.get(pub); if (at) w = Math.max(w, this._near(at, now)); }
      return w;
    }

    _space(name) {
      const n = String(name || "earth").slice(0, 32);
      let s = this._spaces.get(n);
      if (!s) { s = { name: n, anchors: new Map(), peers: new Map() }; put(this._spaces, n, s, SPACE_MAX); }
      return s;
    }
    _at(v, space) {
      const P = window.LT.Place, g = P && P.geo ? P.geo(v) : null;
      return g ? Object.assign(g, { space }, v.accKm > 0 ? { accKm: Math.min(2000, Number(v.accKm)) } : null) : null;
    }
    /** Where I am. Fed by geo.pos; an app's own anchor sits beside it and never replaces it. */
    setSelf(space, pos) {
      const s = this._space(space), at = this._at(pos, s.name);
      if (!at || this._off) return false; // turned off means off, whoever brings it
      s.anchors.set("", { at, near: NEAR_KM, far: FAR_KM, until: Infinity });
      this._moved();
      return true;
    }

    /** One app's view: { space, at, nearKm, farKm, focus, peers, ttlMs, bypass, clear, scope } or a Place.scope. */
    set(o0, app) {
      let o = o0 && typeof o0 === "object" ? o0 : {};
      const sc = o.scope && typeof o.scope === "object" ? o.scope : ("km" in o && "me" in o ? o : null);
      if (sc) o = Object.assign({}, o, { at: o.at || sc.at, nearKm: o.nearKm || sc.km, space: o.space || (sc.at && sc.at.space) });
      const who = String(app || "os"), now = U.now();
      const s = this._space(o.space || (o.at && o.at.space)), fk = who + "\0" + s.name;
      if (o.clear) { this._focus.delete(fk); s.anchors.delete(who); }
      const list = Array.isArray(o.peers) ? o.peers : Object.entries(o.peers || {}).map(([pub, at]) => ({ pub, at }));
      for (const x of list.slice(0, PEER_MAX)) {
        const pub = pubOf(x && x.pub), at = pub && this._at(x.at || x, s.name);
        if (at) put(s.peers, pub, at, PEER_MAX);
      }
      for (const x of (Array.isArray(o.things) ? o.things : []).slice(0, PEER_MAX)) {
        const root = segsOf(x && x.path).join("\n"), g = root && x.at ? this._at(x.at, (x.at && x.at.space) || s.name) : null;
        if (g) put(this._things, root, g, PEER_MAX); else if (root) this._things.delete(root);
      }
      if (o.at || o.focus || o.things || o.clear) this._moved();
      const at = o.at ? this._at(o.at, s.name) : null;
      const own = s.anchors.get(who) || (o.nearKm || o.farKm ? s.anchors.get("") : null);
      if (at || (own && (o.nearKm || o.farKm))) {
        const near = num(o.nearKm, own ? own.near : NEAR_KM);
        put(s.anchors, who, { at: at || own.at, near, far: Math.max(near * 1.001, num(o.farKm, own ? own.far : FAR_KM)),
          until: now + Math.min(TTL_MAX, num(o.ttlMs, ANCHOR_MS)) }, SCOPE_MAX);
      }
      if (o.focus || o.bypass) {
        const peers = new Map();
        for (const x of (Array.isArray(o.focus) ? o.focus : o.focus ? [o.focus] : []).slice(0, FOCUS_MAX)) {
          const pub = pubOf(x && typeof x === "object" ? x.pub : x);
          const w = x && typeof x === "object" && !x.bypass && x.w != null ? Number(x.w) : 1;
          if (pub && Number.isFinite(w)) peers.set(pub, Math.max(0, Math.min(1, w)));
        }
        put(this._focus, fk, { peers, all: !!o.bypass, until: now + Math.min(TTL_MAX, num(o.ttlMs, FOCUS_MS)) }, SCOPE_MAX);
        for (const [pub, w] of peers) { if (w >= FAST) this._wake(pub); if (w >= READ_W) this._share(pub, now); }
      }
      return { space: s.name, focus: (this._focus.get(fk) || { peers: [] }).peers.size || 0, peers: s.peers.size };
    }

    /** An app read something of this person. Memory only. */
    noteRead(app, pub0) {
      const pub = pubOf(pub0), now = U.now();
      if (!pub || (this.k.id && pub === this.k.id.pubHex)) return;
      const fresh = (this._reads.get(pub) || 0) > now;
      put(this._reads, pub, now + READ_MS, READ_MAX);
      if (app !== OWN) this._share(pub, now);
      if (fresh) return;
      this.stats.reads++;
      this._wake(pub);
    }
    /** My other devices hear whom I attend to, and nobody else does; what they hear they do not pass on. */
    _share(pub, now) {
      const live = this.port.live, me = this.k.id && this.k.id.pubHex;
      if (!live || !live._authedPeers || !(this.port._selfMeshOn && this.port._selfMeshOn()) || now - (this._shared.get(pub) || 0) < READ_MS / 3) return;
      put(this._shared, pub, now, READ_MAX);
      for (const p of live._authedPeers()) if (p && p.pub === me) try { p.send({ t: "port.attn", pub }); } catch {}
    }
    onShared(peer, h) { if (this.k.id && peer && peer.pub === this.k.id.pubHex) this.noteRead(OWN, h && h.pub); }
    /** People named by one gate call: a pub, a {pub} or {path}, or a home path. */
    noteCall(app, op, args) {
      const seen = (v, deep) => {
        if (v == null) return;
        if (typeof v === "string" && HEX.test(v)) return this.noteRead(app, v);
        if (typeof v === "string" || (Array.isArray(v) && typeof v[0] === "string")) {
          if (Array.isArray(v) && v.length === 1 && deep) return seen(v[0], false);
          const s = segsOf(v);
          if (s[0] === "profile" || s[0] === "contact") { this.noteRead(app, s[2]); if (s[3] === "to") this.noteRead(app, s[5]); }
          else if (Array.isArray(v) && HEX.test(v[0])) this.noteRead(app, v[0]);
          return;
        }
        if (Array.isArray(v)) return seen(v[0], deep);
        if (deep && typeof v === "object") { seen(v.pub, false); seen(v.path, false); }
      };
      seen(op === "call" ? args[1] : args[0], true);
    }

    /** Someone came into view: do not sit out a wait that was stretched while they were far. */
    _wake(pub) {
      if (this.port.live) this.port.live.wake(pub);
      const now = U.now();
      for (const j of this.port._jobsFor(pub)) if ((j.freq | 0) <= REALTIME_S) j.nextDue = Math.min(j.nextDue, now + ((j.freq | 0) * 1000 || this.port._dwell()));
    }
    /** Catch-up wait of one job. Only real-time laws stretch, never below the law, never past SUB_MAX_MS. */
    wait(job, baseMs) {
      if ((job.freq | 0) > REALTIME_S) return baseMs;
      return Math.max(baseMs, Math.min(SUB_MAX_MS, Math.round(baseMs / Pace.share(this.weight(job.peer, job.path)))));
    }

    /** A claim of mine for someone I am talking to right now: no batching delay. */
    hot(path) {
      const now = U.now(), s = String(path || "").split("\n");
      for (const p of [s[2], s[5]]) if (p && (this._pins.get(p) || 0) > now) return true;
      for (const [root, until] of this._paths) if (until > now && under(path, root)) return true;
      return false;
    }
    _pin(pub, path) {
      const until = U.now() + PIN_MS;
      if (pub) put(this._pins, pub, until, PIN_MAX);
      if (path) put(this._paths, path, until, PIN_MAX);
    }
    _drain(pub, path) {
      const live = this.port.live, p = live ? live.drain(pub, path) : null;
      if (!p) return null;
      let t = 0;
      return Promise.race([p, new Promise((r) => { t = setTimeout(r, DRAIN_CAP_MS); })])
        .then((n) => { clearTimeout(t); this.stats.drained += n | 0; });
    }
    /** Take in what they already sent, then let out what I have for them. */
    async flush(o) {
      const v = o && typeof o === "object" ? o : { pub: o };
      const pub = pubOf(v.pub), path = segsOf(v.path).join("\n");
      if (!pub && !path) return { ok: false };
      this._pin(pub, path);
      if (pub) this._wake(pub);
      this.stats.flushes++;
      await this._drain(pub, path);
      if (this.port.live) await this.port.live.flushOut(pub);
      return { ok: true };
    }
    /** Before I sign into a shared place, whatever is waiting there is read first. Null when nothing waits. */
    onActiveWrite(path, toPub) {
      const key = keyOf(path), s = key.split("\n"), me = this.k.id && this.k.id.pubHex;
      let pub = pubOf(toPub);
      if (!pub && (s[0] === "profile" || s[0] === "contact")) pub = [s[5], s[2]].map(pubOf).find((x) => x && x !== me) || "";
      if (pub === me) pub = "";
      if (pub) this._pin(pub, "");
      return this._drain(pub, key);
    }

    status() {
      const now = U.now(), live = this.port.live, peers = this.k.p2p && this.k.p2p.byPub ? [...this.k.p2p.byPub.keys()] : [];
      const alive = (m) => { let n = 0; for (const v of m.values()) if ((v.until || v) > now) n++; return n; };
      return {
        spaces: [...this._spaces.values()].map((s) => ({ space: s.name, anchors: alive(s.anchors), peers: s.peers.size })),
        weights: peers.slice(0, 64).map((pub) => ({ pub, w: +this.weight(pub).toFixed(3) })),
        focus: alive(this._focus), reads: alive(this._reads), pinned: alive(this._pins),
        queued: live ? live.queued() : 0, held: live ? live.held() : 0,
        flushes: this.stats.flushes, drained: this.stats.drained, live: live ? live.advertise() : 0,
      };
    }
  }
  Pace.FAST = FAST;
  Pace.W_MIN = W_MIN;
  Pace.SUB_MAX_MS = SUB_MAX_MS;

  window.LT = Object.assign(window.LT || {}, { Pace });
  if (window.LT && LT.registerSource) LT.registerSource("net/pace.js", __lt_net_pace);
})();
