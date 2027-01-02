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
  const SLICE_MS = 4;          // verifying far traffic never holds a frame longer than this
  const SLICE_GAP_MS = 12;
  const LATER_MAX = 512;
  const AT_ONCE = 8;           // claims being verified at the same time; past that this device is full and the circle decides
  const AGE_W_MS = 20000;      // so long a wait outweighs any distance: late, never forgotten
  const HOLD_MAX = 256;
  const RETRY_MS = 1000;
  const BRIDGE_RETRY_MS = 2500;
  const RETRY_MAX_MS = 4500;
  const RETRY_MAX_TRIES = 8;
  const UNACKED_MAX = 256;
  const ACK_COALESCE_MS = 80;
  const PKG_SEG_RE = /(^|\n)\.pkg(\n|$)/;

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
      this._later = [];          // claims from low-weight peers, waiting to be verified
      this._laterT = null;
      this._load = 0;            // claims under verification
      this._busy = new Map();    // verification under way: promise → peer pub
      this._hold = new Map();    // link → { peer, at, q: Map(path \0 pub → item) }, sent on a slower beat
      this._holdT = null;
      this._unacked = new Map(); // lk → Map(sig → { item, attempts, nextAt })
      this._retryT = null;
      this._retryRun = false;
      this._acks = new Set();    // peers that have ever said "got it"; an older one never does and is not asked eight times
      this._ackQ = new Map();    // lk → { peer, sigs: Set<sig>, timer }
      this._peerSeq = new Map(); // lk → { epoch, seq }
      this._bootSeq = (this.k.ledger && this.k.ledger._seq) | 0;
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
      clearTimeout(this._laterT); clearTimeout(this._holdT); clearTimeout(this._retryT);
      this._laterT = this._holdT = this._retryT = null;
      for (const a of this._ackQ.values()) clearTimeout(a.timer);
      this._ackQ.clear();
      this._later = []; this._hold.clear(); this._unacked.clear();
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
      const me = this.k.id.pubHex;
      const raw = (this.k.p2p && typeof this.k.p2p.authedPeers === "function")
        ? this.k.p2p.authedPeers()
        : [...((this.k.p2p && this.k.p2p.byPub) ? this.k.p2p.byPub.values() : [])].filter((p) => p && p.authed && p.pub);
      const byLk = new Map();
      for (const p of raw) {
        if (!p || !p.authed || !p.pub) continue;
        const lk = this._linkKey(p);
        if (p.pub !== me && this.k.p2p && this.k.p2p.byPub) {
          const canon = this.k.p2p.byPub.get(p.pub);
          if (canon && canon.authed && canon.dc && canon.dc.readyState === "open") {
            byLk.set(lk, canon);
            continue;
          }
        }
        if (!byLk.has(lk)) byLk.set(lk, p);
      }
      return [...byLk.values()];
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
      this._arm(this.port.pace && this.port.pace.hot(claim.path) ? 0 : FLUSH_MS);
    }

    _w(pub, path) { return this.port.pace ? this.port.pace.weight(pub, path) : 1; }
    _fast(w) { return !this.port.pace || w >= LT.Pace.FAST; }
    queued() { return this._later.length; }
    held() { let n = 0; for (const h of this._hold.values()) n += h.q.size; return n; }

    _arm(ms = FLUSH_MS) {
      if (this._run) return;
      if (this._timer) { if (ms) return; clearTimeout(this._timer); }
      this._timer = setTimeout(() => {
        this._timer = null;
        this._flush().catch((e) => this.port._log("live: " + (e && e.message)));
      }, ms);
    }

    _flush() {
      if (!this._run) this._runP = this._flushAll();
      return this._runP;
    }
    async _flushAll() {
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

    /** Attention first, then an open session, then who holds what I need. */
    _rank(pub, w) {
      const s = this.port._sessions.get(pub);
      let r = 0;
      if (s && !s.done) r += 2;
      if (this.port._needHashes.size && this.port._peerHoldsNeed(pub)) r += 1;
      const last = (this.port._holderScore.get(pub) || {}).last || 0;
      return w * 1e17 + r * 1e15 + last;
    }

    /** Count what was sent, not what is left: a rate that moves with the weight must not refill the budget. */
    _take(pub, rate) {
      const now = U.now();
      let b = this._bucket.get(pub);
      if (!b) { b = { used: 0, ts: now }; this._bucket.set(pub, b); }
      b.used = Math.max(0, b.used - rate * (now - b.ts) / WINDOW_MS);
      b.ts = now;
      if (rate - b.used < 1) return false;
      b.used += 1;
      return true;
    }

    async _body(claim) {
      if (!claim.hash) return null;
      // Static package assets (.pkg/**) are fetched on demand via net.need / port.want; never flood live pipes with them.
      if (PKG_SEG_RE.test(String(claim.path || ""))) return null;
      const b = await this.k.blobs.get(claim.hash).catch(() => null);
      if (!b || b.length > INLINE_MAX) return null;
      return b;
    }

    /** Far peers get the same claims on a slower beat; a newer claim replaces the one it supersedes. */
    _holdFor(peer, lk, it) {
      const w = this._w(peer.pub, it.claim.path);
      if (this._fast(w)) return false;
      let h = this._hold.get(lk);
      if (!h) { h = { peer, at: U.now() + FLUSH_MS / LT.Pace.share(w), q: new Map() }; this._hold.set(lk, h); }
      h.peer = peer;
      const key = it.claim.path + "\0" + it.claim.pub, old = h.q.get(key);
      if (!old || old.claim.ts <= it.claim.ts) { h.q.delete(key); h.q.set(key, it); }
      while (h.q.size > HOLD_MAX) { h.q.delete(h.q.keys().next().value); this.port.stats.liveSkipped++; }
      this._armHold();
      return true;
    }
    _armHold() {
      if (this._holdT || !this._hold.size) return;
      const at = Math.min(...[...this._hold.values()].map((h) => h.at));
      this._holdT = setTimeout(() => { this._holdT = null; this._release().catch((e) => this.port._log("live: " + (e && e.message))); }, Math.max(0, at - U.now()));
    }
    async _release(pub) {
      const now = U.now();
      for (const [lk, h] of [...this._hold]) {
        if (pub ? h.peer.pub !== pub : h.at > now) continue;
        this._hold.delete(lk);
        await this._flushItems([...h.q.values()], lk);
      }
      this._armHold();
    }
    /** They came into view: held claims leave now. */
    wake(pub) {
      for (const h of this._hold.values()) if (h.peer.pub === pub) { this._release(pub).catch(() => null); return; }
    }
    async flushOut(pub) {
      clearTimeout(this._timer); this._timer = null;
      await this._flush();
      if (pub) await this._release(pub);
    }

    async _flushItems(items, only) {
      const me = this.k.id.pubHex;
      const selfOn = !!(this.port._selfMeshOn && this.port._selfMeshOn());
      const authed = [];
      for (const p of this._authedPeers()) {
        if (!p || !p.authed || !p.pub) continue;
        if (p.pub === me && !selfOn) continue;
        if (only && this._linkKey(p) !== only) continue;
        authed.push(p);
      }
      const hits = [];
      for (const peer of authed) {
        const lk = this._linkKey(peer);
        let w = -1;
        for (const it of items) if (it.from !== lk && this._covers(peer.pub, it.claim.path)) w = Math.max(w, this._w(peer.pub, it.claim.path));
        if (w >= 0) hits.push({ peer, r: this._rank(peer.pub, w) });
      }
      hits.sort((a, b) => b.r - a.r);
      const chosen = hits.slice(0, FANOUT).map((h) => h.peer);
      const rest = new Set(hits.slice(FANOUT).map((h) => this._linkKey(h.peer)));
      // Co-ship <path>/.cosign rules right beside any public path claims so the rule arrives in the same live flush!
      const expanded = items.slice();
      const cosignRe = /(^|\n)\.cosign$/;
      const seenLiveSig = new Set(expanded.map((x) => x.claim && x.claim.sig).filter(Boolean));
      const checkedLiveCosign = new Set();
      if (this.k.ledger && typeof this.k.ledger.at === "function") {
        for (const it of items) {
          const cp = String((it.claim && it.claim.path) || "");
          if (!cp || cosignRe.test(cp)) continue;
          if (!cp.startsWith("hub\n") && !cp.startsWith("topic\n") && !cp.startsWith("public\n")) continue;
          const nodeKey = cp + "\n.cosign";
          if (checkedLiveCosign.has(nodeKey)) continue;
          checkedLiveCosign.add(nodeKey);
          const cClaims = await this.k.ledger.at(nodeKey.split("\n")).catch(() => []);
          const picks = cClaims.filter((x) => x && x.hash && x.sig)
            .sort((a, b) => ((a.pub === it.claim.pub ? 0 : 1) - (b.pub === it.claim.pub ? 0 : 1)) || ((b.ts || 0) - (a.ts || 0)))
            .slice(0, 4);
          for (const rc of picks) {
            if (seenLiveSig.has(rc.sig)) continue;
            seenLiveSig.add(rc.sig);
            expanded.unshift({
              claim: this._plain({ path: nodeKey, pub: rc.pub, hash: rc.hash, meta: rc.meta, ts: rc.ts, sig: rc.sig }),
              hop: it.hop, from: it.from, selfOnly: it.selfOnly,
            });
          }
        }
      }
      // .cosign rules FIRST, then dynamic claims, ahead of bulk .pkg catalog claims.
      const rankPath = (p) => (cosignRe.test(p) ? 0 : (PKG_SEG_RE.test(p) ? 2 : 1));
      const ordered = expanded.length > 1
        ? expanded.slice().sort((a, b) => rankPath(String(a.claim.path || "")) - rankPath(String(b.claim.path || "")))
        : expanded;
      const byPeer = new Map();
      for (const it of ordered) {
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
          if (!only && this._holdFor(peer, lk, it)) continue;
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
          if (rate > 0 && this.port.pace) rate = Math.max(1, Math.floor(rate * LT.Pace.share(this._w(peer.pub, it.claim.path))));
          if (rate <= 0) {
            this.port.stats.liveSkipped++;
            continue;
          }
          if (!this._take(lk, rate)) {
            this.port.stats.liveSkipped++;
            this._trackUnacked(lk, it, RETRY_MS);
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

    _trackUnacked(lk, it, delayMs = RETRY_MS) {
      if (!lk || !it || !it.claim || !it.claim.sig) return;
      // Static .pkg catalog endorsements catch up via Port catalog rounds; never clog live retries with them.
      if (PKG_SEG_RE.test(String(it.claim.path || ""))) return;
      let map = this._unacked.get(lk);
      if (!map) { map = new Map(); this._unacked.set(lk, map); }
      const sig = it.claim.sig;
      const prev = map.get(sig);
      if (prev) {
        prev.item = it;
        if (delayMs === 0) prev.nextAt = 0;
      } else {
        map.set(sig, { item: it, attempts: 0, nextAt: U.now() + delayMs });
        while (map.size > UNACKED_MAX) map.delete(map.keys().next().value);
      }
      this._armRetry();
    }

    _armRetry(msOverride) {
      if (this._retryRun || !this._unacked.size) return;
      const now = U.now();
      let earliest = Infinity;
      for (const map of this._unacked.values()) {
        for (const rec of map.values()) {
          if (rec.nextAt < earliest) earliest = rec.nextAt;
        }
      }
      if (!Number.isFinite(earliest)) return;
      const wait = msOverride != null ? msOverride : Math.max(50, earliest - now);
      if (this._retryT) {
        if (wait > 50) return;
        clearTimeout(this._retryT);
      }
      this._retryT = setTimeout(() => {
        this._retryT = null;
        this._flushRetries().catch((e) => this.port._log("live retry: " + (e && e.message)));
      }, wait);
    }

    async _flushRetries() {
      if (this._retryRun) return;
      this._retryRun = true;
      try {
        const now = U.now();
        const me = this.k.id.pubHex;
        const selfOn = !!(this.port._selfMeshOn && this.port._selfMeshOn());
        const byLk = new Map();
        for (const p of this._authedPeers()) {
          if (!p || !p.authed || !p.pub) continue;
          if (p.pub === me && !selfOn) continue;
          byLk.set(this._linkKey(p), p);
        }
        for (const [lk, map] of [...this._unacked]) {
          const peer = byLk.get(lk);
          if (!peer || !peer.authed || (peer.dc && peer.dc.readyState !== "open")) {
            // Own-device links get fresh sids on reconnect and catch up via Port._onSelfPeer; drop dead self links.
            if (lk.startsWith(me + "#")) this._unacked.delete(lk);
            continue;
          }
          const isSelf = peer.pub === me;
          let their = this._their(peer.pub);
          if (their == null && isSelf && selfOn) their = this.advertise();
          if (their == null || their <= 0) continue;
          const isBridge = peer._via === "bridge";
          // On a 3 KiB/s EUSS bridge, wait for queued bytes to actually leave before retrying (avoid self-congestion!).
          if (isBridge && this.k.p2p && typeof this.k.p2p.bridgeBacklog === "function" && this.k.p2p.bridgeBacklog() > 2048) {
            for (const rec of map.values()) if (rec.nextAt <= now) rec.nextAt = now + BRIDGE_RETRY_MS;
            continue;
          }
          let rate = Math.min(this.advertise(), their);
          if (isSelf && rate > 0) rate = Math.max(rate, 2400);
          const g = this.port._groups && this.port._groups();
          if (g && typeof g.liveSendRate === "function") rate = Math.min(g.liveSendRate(peer.pub, this.advertise()), their);
          if (rate <= 0) continue;
          const baseDelay = isBridge ? BRIDGE_RETRY_MS : RETRY_MS;
          const due = [];
          for (const [sig, rec] of [...map]) {
            if (rec.attempts >= (this._acks.has(lk) ? RETRY_MAX_TRIES : 2)) { map.delete(sig); continue; }
            if (rec.nextAt > now) continue;
            if (!rec.item.bodyChecked) {
              rec.item.body = await this._body(rec.item.claim);
              rec.item.bodyChecked = true;
            }
            due.push(rec);
            if (due.length >= FRAME_MAX) break;
          }
          for (const rec of due) {
            const it = rec.item;
            const effRate = this.port.pace ? Math.max(1, Math.floor(rate * LT.Pace.share(this._w(peer.pub, it.claim.path)))) : rate;
            if (!this._take(lk, effRate)) { rec.nextAt = now + baseDelay; break; }
            const ok = it.body
              ? peer.send({ t: "port.live", claims: [it.claim], hop: it.hop }, it.body) !== false
              : peer.send({ t: "port.live", claims: [it.claim], hop: it.hop }) !== false;
            if (ok) {
              rec.attempts++;
              rec.nextAt = now + Math.min(RETRY_MAX_MS, baseDelay + rec.attempts * 500);
            } else {
              rec.nextAt = now + baseDelay;
            }
          }
          if (!map.size) this._unacked.delete(lk);
        }
      } finally {
        this._retryRun = false;
        if (this._unacked.size) this._armRetry();
      }
    }

    onAck(peer, h) {
      if (!peer || !h || !Array.isArray(h.sigs)) return;
      const lk = this._linkKey(peer);
      if (this._acks.size > 4096) this._acks.clear();
      this._acks.add(lk);
      const map = this._unacked.get(lk);
      for (const sig of h.sigs) {
        if (!sig) continue;
        const s = String(sig);
        if (map) map.delete(s);
        this._touch(this._sent, lk + "\0" + s, SENT_MAX);
      }
      if (map && !map.size) this._unacked.delete(lk);
    }

    onPeerReady(peer) {
      if (!peer || !peer.authed || !peer.pub) return;
      const lk = this._linkKey(peer);
      const map = this._unacked.get(lk);
      if (map && map.size) {
        for (const rec of map.values()) { rec.nextAt = 0; rec.attempts = 0; }
        this._armRetry(0);
      }
      this._catchUpPeer(peer).catch(() => null);
    }

    async _catchUpPeer(peer) {
      if (!peer || !peer.authed || !peer.pub) return;
      const me = this.k.id.pubHex;
      // Own devices share a pub across distinct sids and catch up via Port._onSelfPeer (delta cursors + mergeBatch).
      if (peer.pub === me) return;
      const their = this._their(peer.pub);
      if (their == null || their <= 0) return;
      const led = this.k.ledger;
      if (!led || typeof led.sinceSeq !== "function") return;
      const lk = this._linkKey(peer);
      const curEpoch = led._epoch || "";
      const curSeq = led._seq | 0;
      const prev = this._peerSeq.get(lk);
      const afterSeq = (prev && prev.epoch === curEpoch) ? prev.seq : this._bootSeq;
      if (curSeq <= afterSeq) {
        this._peerSeq.set(lk, { epoch: curEpoch, seq: curSeq });
        return;
      }
      const roots = [...new Set(this.port._jobsFor(peer.pub).filter((j) => j.canSup).map((j) => j.path))];
      const seen = new Set();
      const cands = [];
      for (const root of roots) {
        const list = await led.sinceSeq(root, afterSeq).catch(() => []);
        for (const c of list) {
          if (!c || !c.sig || seen.has(c.sig)) continue;
          if (c.pub !== me && !prev) continue;
          if (PKG_SEG_RE.test(String(c.path || ""))) continue;
          if (this._sent.has(lk + "\0" + c.sig)) continue;
          seen.add(c.sig);
          const sk = c.path + "\n\u0001" + c.pub;
          const cSeq = (led._seqByKey && led._seqByKey.get(sk)) || curSeq;
          cands.push({ c, seq: cSeq });
        }
      }
      cands.sort((a, b) => a.seq - b.seq);
      const batch = cands.slice(0, 64);
      const advancedTo = cands.length > 64 ? batch[batch.length - 1].seq : curSeq;
      this._peerSeq.set(lk, { epoch: curEpoch, seq: advancedTo });
      for (const { c } of batch) this._enqueue(this._plain(c), 0, "");
    }

    _emit(peer, items) {
      const bare = [];
      let bareHop = 0;
      const lk = this._linkKey(peer);
      const retryWait = peer._via === "bridge" ? BRIDGE_RETRY_MS : RETRY_MS;
      const mark = (it) => {
        this._touch(this._sent, lk + "\0" + it.claim.sig, SENT_MAX);
        this.port.stats.liveOut++;
        if (it.hop > 0) this.port.stats.relayed++;
        this.port._holderTouch(peer.pub, { ok: true });
        this._trackUnacked(lk, it, retryWait);
      };
      const flushBare = () => {
        for (let i = 0; i < bare.length; i += FRAME_MAX) {
          const part = bare.slice(i, i + FRAME_MAX);
          const ok = peer.send({ t: "port.live", claims: part.map((x) => x.claim), hop: bareHop }) !== false;
          if (!ok) {
            this.port.stats.liveSkipped += part.length;
            for (const x of part) this._trackUnacked(lk, x, retryWait);
            bare.length = 0;
            return;
          }
          for (const x of part) mark(x);
        }
        bare.length = 0;
      };
      for (const it of items) {
        if (it.body) {
          flushBare();
          const ok = peer.send({ t: "port.live", claims: [it.claim], hop: it.hop }, it.body) !== false;
          if (!ok) {
            this.port.stats.liveSkipped++;
            this._trackUnacked(lk, it, retryWait);
            continue;
          }
          mark(it);
        } else {
          if (bare.length && bareHop !== it.hop) flushBare();
          bareHop = it.hop | 0;
          bare.push(it);
        }
      }
      flushBare();
      if (this.k.ledger) {
        this._peerSeq.set(lk, { epoch: this.k.ledger._epoch || "", seq: this.k.ledger._seq | 0 });
      }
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
      const bytes = payload && payload.length ? U.toU8(payload) : null;
      // Whom I watch may be the author as well as the link that carried it.
      // One line for everybody. With room to spare, all but the far pass at once; when full, the nearest to my attention goes
      // first and the farthest is let go first: it comes again by retry or at the next meeting.
      const now = [], at = U.now();
      let room = AT_ONCE - this._load - this._later.length;
      for (const c of kept) {
        const w = isSelf ? 1 : Math.max(this._w(peer.pub, c && c.path), c && c.pub !== peer.pub && this.port.pace ? this._authorW(c.pub) : 0);
        if (isSelf || !this.port.pace || this.port.pace.watched(peer.pub) || (c && this.port.pace.watched(c.pub)) || (this._fast(w) && room > 0)) { now.push(c); room--; } else this._later.push({ peer, c, hop, bytes, w, at });
      }
      if (this._later.length > LATER_MAX) {
        this._later.sort((a, b) => b.w - b.at / AGE_W_MS - (a.w - a.at / AGE_W_MS));
        this.port.stats.liveDropped += this._later.length - LATER_MAX; this._later.length = LATER_MAX;
      }
      if (this._later.length) this._armLater();
      if (now.length) await this._admitted(peer, now, hop, bytes);
    }
    /** An unknown author says nothing about a far link; only one I really follow lifts it. */
    _authorW(pub) { const w = this._w(pub); return w > LT.Pace.FAST ? w : 0; }
    _armLater() {
      if (this._laterT || !this._later.length) return;
      this._laterT = setTimeout(async () => {
        const end = performance.now() + SLICE_MS;
        do {
          let b = -1, v = -Infinity; for (let i = 0; i < this._later.length; i++) { const y = this._later[i], s = y.w - y.at / AGE_W_MS; if (s > v) { v = s; b = i; } }
          const x = b < 0 ? null : this._later.splice(b, 1)[0];
          if (!x) break;
          await this._admitted(x.peer, [x.c], x.hop, x.bytes).catch((e) => this.port._log("live: " + (e && e.message)));
        } while (performance.now() < end);
        this._laterT = null;
        this._armLater();
      }, this._later.some((x) => this._fast(x.w)) ? 0 : SLICE_GAP_MS);
    }
    /** Everything already received from pub, or under path, verified and stored. Null when nothing waits. */
    drain(pub, path) {
      const hit = (p, c) => (pub && (p === pub || c.pub === pub)) || (path && (c.path === path || String(c.path || "").startsWith(path + "\n")));
      const mine = [], rest = [], wait = [];
      for (const x of this._later) (x.c && hit(x.peer.pub, x.c) ? mine : rest).push(x);
      for (const [p, b] of this._busy) if (b.claims.some((c) => c && hit(b.pub, c))) wait.push(p);
      if (!mine.length && !wait.length) return null;
      this._later = rest;
      return (async () => {
        await Promise.allSettled(wait);
        for (const x of mine) await this._admitted(x.peer, [x.c], x.hop, x.bytes).catch(() => null);
        return mine.length;
      })();
    }
    _admitted(peer, claims, hop, bytes) {
      const p = this._ingest(peer, claims, hop, bytes);
      this._busy.set(p, { pub: peer.pub, claims }); this._load += claims.length;
      const end = () => { if (this._busy.delete(p)) this._load -= claims.length; };
      p.then(end, end);
      return p;
    }
    async _ingest(peer, kept, hop, bytes) {
      const lk = this._linkKey(peer);
      let stored = false;
      if (bytes && bytes.length <= INLINE_MAX && kept.length === 1 && kept[0].hash) {
        const hash = U.hex(await U.sha256(bytes));
        if (hash === kept[0].hash && await this.port._keepLiveBody(peer.pub, kept[0], bytes.length)) {
          await this.k.blobs.put(bytes);
          stored = true;
          if (this.port._needHashes && this.port._needHashes.has(hash)) this.port._dropNeedHash(hash);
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
      const acked = [];
      for (const c of kept) {
        if (!c || !c.sig) continue;
        if (!c.hash || !bytes || stored || await this.k.blobs.has(c.hash)) acked.push(c.sig);
      }
      if (acked.length) this._queueAck(peer, acked);
    }

    _queueAck(peer, sigs) {
      const lk = this._linkKey(peer);
      if (!lk || !sigs.length) return;
      let rec = this._ackQ.get(lk);
      if (!rec) {
        rec = { peer, sigs: new Set(), timer: null };
        this._ackQ.set(lk, rec);
      }
      rec.peer = peer;
      for (const s of sigs) rec.sigs.add(s);
      if (rec.sigs.size >= FRAME_MAX) {
        this._flushAck(lk);
        return;
      }
      if (!rec.timer) {
        rec.timer = setTimeout(() => this._flushAck(lk), ACK_COALESCE_MS);
      }
    }

    _flushAck(lk) {
      const rec = this._ackQ.get(lk);
      if (!rec) return;
      clearTimeout(rec.timer);
      this._ackQ.delete(lk);
      const list = [...rec.sigs];
      if (!list.length || !rec.peer || !rec.peer.authed || (rec.peer.dc && rec.peer.dc.readyState !== "open")) return;
      for (let i = 0; i < list.length; i += FRAME_MAX) {
        try { rec.peer.send({ t: "port.live.ack", sigs: list.slice(i, i + FRAME_MAX) }); } catch {}
      }
    }
  }

  window.LT = Object.assign(window.LT || {}, { Live });
  if (window.LT && LT.registerSource) LT.registerSource("net/live.js", __lt_net_live);
})();
