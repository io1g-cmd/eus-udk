// net/live.js — announce a newly signed claim to peers already connected.
// The law frequency stays the catch-up / bulk-repair clock. This path never dials.
// A peer who advertises live:0 still has a floor before _strike, so one stray frame
// from an older sender is dropped rather than counted toward a ban.
(function __lt_net_live(){
  const { U } = window.LT;
  const FLUSH_MS = 150;
  const FANOUT = 64;
  const QUEUE_MAX = 256;
  const FRAME_MAX = 32;
  const INLINE_MAX = 16 * 1024;
  const FRESH_MS = 10 * 60 * 1000;
  const SKEW_MS = 60 * 1000;
  const RELAY_HOP = 2;
  const WINDOW_MS = 60 * 1000;
  const TOLERANCE = 2;
  const FLOOD = 10;
  const FLOOD_FLOOR = 10;
  const DEFAULT_RATE = 240;
  const RATE_MAX = 100000;
  const SENT_MAX = 8192;
  const RELAY_MAX = 4096;

  class Live {
    constructor(port) {
      this.port = port;
      this.k = port.k;
      this._q = new Map();
      this._timer = null;
      this._run = false;
      this._bucket = new Map();
      this._win = new Map();
      this._sent = new Map();
      this._relayed = new Map();
      this._unwatch = null;
      if (this.k.db && this.k.db.watch) {
        this._unwatch = this.k.db.watch("", (path, pub, rec) => this._onLedger(path, pub, rec));
      }
    }

    /** Claims/min this device accepts. Null config means the shipped default. 0 is off. */
    advertise() {
      const n = this.k.config && this.k.config.live;
      if (n == null || n === "") return DEFAULT_RATE;
      const v = Math.floor(Number(n));
      if (!Number.isFinite(v) || v <= 0) return 0;
      return Math.min(RATE_MAX, v);
    }

    /** Re-queue a claim I already signed (pushClaim after a dial). */
    announce(claim, hop) {
      if (!claim || !claim.sig) return;
      this._enqueue(this._plain(claim), hop | 0, "");
    }

    stop() {
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      if (this._unwatch) { this._unwatch(); this._unwatch = null; }
    }

    _plain(c) {
      return {
        path: String(c.path || ""), pub: String(c.pub || ""),
        hash: c.hash || "", meta: c.meta || "", ts: c.ts, sig: String(c.sig || ""),
      };
    }

    _touch(map, key, max) {
      if (map.has(key)) map.delete(key);
      map.set(key, 1);
      while (map.size > max) map.delete(map.keys().next().value);
    }

    _onLedger(path, pub, rec) {
      if (!rec || !rec.sig) return;
      if (pub === this.k.id.pubHex) {
        this._enqueue(this._plain({ path, pub, hash: rec.hash, meta: rec.meta, ts: rec.ts, sig: rec.sig }), 0, "");
        return;
      }
      // Foreign claim merged locally (e.g. greet invite, direct post, key.news): share with own devices.
      if (this.port._selfMeshOn && this.port._selfMeshOn() && !this._relayed.has(rec.sig)) {
        this._touch(this._relayed, rec.sig, RELAY_MAX);
        this._enqueue(this._plain({ path, pub, hash: rec.hash, meta: rec.meta, ts: rec.ts, sig: rec.sig }), 0, "", true);
      }
    }

    _linkKey(peer) {
      if (!peer || !peer.pub) return "";
      return (peer.pub === this.k.id.pubHex && peer.sid) ? (peer.pub + "#" + peer.sid) : peer.pub;
    }

    _authedPeers() {
      if (this.k.p2p && typeof this.k.p2p.authedPeers === "function") return this.k.p2p.authedPeers();
      return [...((this.k.p2p && this.k.p2p.byPub) ? this.k.p2p.byPub.values() : [])].filter((p) => p && p.authed && p.pub);
    }

    /** A claim we just merged. Relay once, one hop further, never back to the source. */
    noteMerged(claim, hop, fromKey) {
      const h = hop | 0;
      if (h >= RELAY_HOP) return;
      if (!claim || !claim.sig) return;
      if (claim.pub === this.k.id.pubHex && !(this.port._selfMeshOn && this.port._selfMeshOn() && fromKey)) return;
      const ts = +claim.ts || 0;
      const now = U.now();
      if (!ts || now - ts > FRESH_MS || ts - now > SKEW_MS) return;
      if (this._relayed.has(claim.sig)) return;
      this._touch(this._relayed, claim.sig, RELAY_MAX);
      this._enqueue(this._plain(claim), h + 1, fromKey || "");
    }

    _enqueue(claim, hop, from, selfOnly) {
      if (this.advertise() <= 0 || !claim.sig || !claim.path) return;
      const prev = this._q.get(claim.sig);
      if (prev && prev.hop <= hop && (!prev.selfOnly || selfOnly)) return;
      this._q.delete(claim.sig);
      this._q.set(claim.sig, { claim, hop, from: from || "", selfOnly: !!selfOnly });
      while (this._q.size > QUEUE_MAX) {
        this._q.delete(this._q.keys().next().value);
        this.port.stats.liveSkipped++;
      }
      this._arm();
    }

    _arm() {
      if (this._timer || this._run) return;
      this._timer = setTimeout(() => {
        this._timer = null;
        this._flush().catch((e) => this.port._log("live: " + (e && e.message)));
      }, FLUSH_MS);
    }

    async _flush() {
      if (this._run) return;
      this._run = true;
      try {
        while (this._q.size) {
          if (this.advertise() <= 0) { this._q.clear(); break; }
          const items = [...this._q.values()];
          this._q.clear();
          await this._flushItems(items);
        }
      } finally {
        this._run = false;
        if (this._q.size) this._arm();
      }
    }

    _their(pub) {
      const p = this.port._peerPolicy.get(pub);
      if (!p || p.live == null || p.live === "") return null;
      const v = Math.floor(Number(p.live));
      if (!Number.isFinite(v) || v < 0) return null;
      return Math.min(RATE_MAX, v);
    }

    _covers(pub, path) {
      for (const j of this.port._jobsFor(pub)) {
        if (!j.canSup) continue;
        if (path === j.path || path.startsWith(j.path + "\n")) return true;
      }
      return false;
    }

    _rank(pub) {
      const s = this.port._sessions.get(pub);
      let r = 0;
      if (s && !s.done) r += 2;
      if (this.port._needHashes.size && this.port._peerHoldsNeed(pub)) r += 1;
      const last = (this.port._holderScore.get(pub) || {}).last || 0;
      return r * 1e15 + last;
    }

    _take(pub, rate) {
      const now = U.now();
      let b = this._bucket.get(pub);
      if (!b || b.rate !== rate) {
        b = { rate, tokens: rate, ts: now };
        this._bucket.set(pub, b);
      } else {
        b.tokens = Math.min(rate, b.tokens + rate * (now - b.ts) / WINDOW_MS);
        b.ts = now;
      }
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    }

    async _body(claim) {
      if (!claim.hash) return null;
      const b = await this.k.blobs.get(claim.hash).catch(() => null);
      if (!b || b.length > INLINE_MAX) return null;
      return b;
    }

    async _flushItems(items) {
      const me = this.k.id.pubHex;
      const selfOn = !!(this.port._selfMeshOn && this.port._selfMeshOn());
      const authed = [];
      for (const p of this._authedPeers()) {
        if (!p || !p.authed || !p.pub) continue;
        if (p.pub === me && !selfOn) continue;
        authed.push(p);
      }
      const hits = [];
      for (const peer of authed) {
        const lk = this._linkKey(peer);
        if (items.some((it) => it.from !== lk && this._covers(peer.pub, it.claim.path))) hits.push(peer);
      }
      hits.sort((a, b) => this._rank(b.pub) - this._rank(a.pub));
      const chosen = hits.slice(0, FANOUT);
      const rest = new Set(hits.slice(FANOUT).map((p) => this._linkKey(p)));
      const byPeer = new Map();
      for (const it of items) {
        if (!it.bodyChecked) {
          it.body = await this._body(it.claim);
          it.bodyChecked = true;
        }
        for (const peer of chosen) {
          const lk = this._linkKey(peer);
          const isSelf = peer.pub === me;
          if (it.selfOnly && !isSelf) continue;
          if (it.from && lk === it.from) continue;
          if (!this._covers(peer.pub, it.claim.path)) continue;
          if (rest.has(lk)) { this.port.stats.liveSkipped++; continue; }
          if (this._sent.has(lk + "\0" + it.claim.sig)) continue;
          const jobs = this.port._jobsFor(peer.pub).filter((j) =>
            j.canSup && (it.claim.path === j.path || it.claim.path.startsWith(j.path + "\n")));
          if (!(await this.port._serveClaimOk(peer.pub, it.claim, jobs))) continue;
          let their = this._their(peer.pub);
          if (their == null && isSelf && selfOn) their = this.advertise();
          if (their == null) continue;
          let rate = Math.min(this.advertise(), their);
          if (isSelf && rate > 0) rate = Math.max(rate, 2400);
          const g = this.port._groups && this.port._groups();
          if (g && typeof g.liveSendRate === "function") rate = Math.min(g.liveSendRate(peer.pub, this.advertise()), their);
          if (rate <= 0 || !this._take(lk, rate)) {
            this.port.stats.liveSkipped++;
            continue;
          }
          let list = byPeer.get(peer);
          if (!list) { list = []; byPeer.set(peer, list); }
          list.push(it);
        }
        for (const lk of rest) {
          const pub = lk.split("#")[0];
          if (it.from && lk === it.from) continue;
          if (this._covers(pub, it.claim.path)) this.port.stats.liveSkipped++;
        }
      }
      for (const [peer, list] of byPeer) this._emit(peer, list);
    }

    _emit(peer, items) {
      const bare = [];
      let bareHop = 0;
      const lk = this._linkKey(peer);
      const mark = (it) => {
        this._touch(this._sent, lk + "\0" + it.claim.sig, SENT_MAX);
        this.port.stats.liveOut++;
        if (it.hop > 0) this.port.stats.relayed++;
        this.port._holderTouch(peer.pub, { ok: true });
      };
      const flushBare = () => {
        for (let i = 0; i < bare.length; i += FRAME_MAX) {
          const part = bare.slice(i, i + FRAME_MAX);
          const ok = peer.send({ t: "port.live", claims: part.map((x) => x.claim), hop: bareHop }) !== false;
          if (!ok) { this.port.stats.liveSkipped += part.length; bare.length = 0; return; }
          for (const x of part) mark(x);
        }
        bare.length = 0;
      };
      for (const it of items) {
        if (it.body) {
          flushBare();
          const ok = peer.send({ t: "port.live", claims: [it.claim], hop: it.hop }, it.body) !== false;
          if (!ok) { this.port.stats.liveSkipped++; continue; }
          mark(it);
        } else {
          if (bare.length && bareHop !== it.hop) flushBare();
          bareHop = it.hop | 0;
          bare.push(it);
        }
      }
      flushBare();
    }

    /**
     * Receiver window. Accept up to 2× the advertised rate per minute.
     * Past 10× (or FLOOD_FLOOR when the rate is 0) one _strike — the existing ban ladder.
     */
    _admit(key, n, isSelf) {
      let rate = this.advertise();
      if (isSelf && rate > 0) rate = Math.max(rate, 2400);
      const now = U.now();
      let arr = this._win.get(key);
      if (!arr) arr = [];
      let i = 0;
      while (i < arr.length && now - arr[i] >= WINDOW_MS) i++;
      if (i) arr = arr.slice(i);
      const floodAt = Math.max(FLOOD_FLOOR, rate * FLOOD);
      const allow = rate * TOLERANCE;
      let take = 0;
      let strike = false;
      for (let k = 0; k < n; k++) {
        const next = arr.length + 1;
        arr.push(now);
        if (!isSelf && next > floodAt) strike = true;
        else if (rate > 0 && next <= allow) take++;
      }
      if (arr.length > floodAt + 8) arr = arr.slice(arr.length - (floodAt + 8));
      this._touch(this._win, key, 1024);
      this._win.set(key, arr);
      return { take, drop: n - take, strike };
    }

    async ingest(peer, h, payload) {
      const isSelf = peer.pub === this.k.id.pubHex;
      if (isSelf && !(this.port._selfMeshOn && this.port._selfMeshOn())) return;
      const lk = this._linkKey(peer);
      const all = Array.isArray(h.claims) ? h.claims : [];
      const cap = all.slice(0, FRAME_MAX);
      if (all.length > cap.length) this.port.stats.liveDropped += all.length - cap.length;
      const { take, drop, strike } = this._admit(lk, cap.length, isSelf);
      if (strike && !isSelf) this.port._strike(peer.pub, "live flood");
      if (drop) this.port.stats.liveDropped += drop;
      const kept = cap.slice(0, take);
      if (!kept.length) return;
      // Record that this link already holds these claims so we never echo them back during flush.
      for (const c of kept) if (c && c.sig) this._touch(this._sent, lk + "\0" + c.sig, SENT_MAX);
      const hop = Math.max(0, h.hop | 0);
      let stored = false;
      const bytes = payload && payload.length ? U.toU8(payload) : null;
      if (bytes && bytes.length <= INLINE_MAX && kept.length === 1 && kept[0].hash) {
        const hash = U.hex(await U.sha256(bytes));
        if (hash === kept[0].hash && await this.port._keepLiveBody(peer.pub, kept[0], bytes.length)) {
          await this.k.blobs.put(bytes);
          stored = true;
          if (this.port._schedClass(hash, kept[0].path) === 2) {
            this.port.sched.pfLoad(hash, { size: bytes.length, at: U.now(), path: kept[0].path });
            this.port._pfKeep().catch(() => null);
          }
        }
      }
      await this.port._ingestPipeClaims(peer, kept, {
        live: true, hop, hasBody: stored, autoRoots: this.port._autoRootsQuiet(peer.pub),
        fromKey: lk,
      });
    }
  }

  window.LT = Object.assign(window.LT || {}, { Live });
  if (window.LT && LT.registerSource) LT.registerSource("net/live.js", __lt_net_live);
})();
