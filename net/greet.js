// net/greet.js — constitutional handshake（憲法握手）
// Layer: P2P authed → greet.hi (diplomacy) → later port.policy (covenant / dwell jobs).
// greet is not a replacement for port.policy: it only seeds a bounded stance so Invites
// and contact work before any meeting. Rosters, claim audit, and job clocks still ride
// the Port session's port.policy round. Always live with the kernel — not gated on
// port.start(). Never opens a dwell session, never pulls, never blobs: a fake peer
// costs O(1). Caps below are the whole defence.
//
// STANDING — pushTerms (trust.onStance): only authed + already-known stance peers;
// never strangers. Body is per-peer diplomacy only (no third-party contact dump).
// Port._pushTerms handles live sessions + nextDue pull; keep both wired.
(function __lt_net_greet(){
  const { U } = window.LT;

  // Wire integrity — fixed. These bound what a stranger can push into our ledger, so
  // they are not a matter of taste and are deliberately not configurable.
  const MAX_SEG = 512;      // chars of any one path string
  const MAX_RAW = 256;      // chars of a path-law string (a p:<64hex> dyad law is ~74)
  const MAX_TID = 128;      // chars of a traceid segment
  const MAX_DOC = 2048;     // chars of the inlined peer-tag doc
  const SEEN_MAX = 512;
  const SIG_MAX = 512;      // remembered stance hashes

  // Pace — config/greet, since a phone and a station want different budgets.
  // [default, min, max]: the floor keeps the handshake possible, the ceiling keeps it
  // cheap, and out-of-range or junk values clamp rather than throw. A signed config is
  // still only a config; it can tune the gate, never remove it.
  const PACE = {
    maxPaths: [64, 1, 256],     // policy.paths accepted per hi
    maxFrames: [3, 1, 8],       // per direction per connection (say → answer → resend)
    gapMs: [15000, 0, 600000],  // per-pub cooldown across reconnects
    windowMs: [10000, 1000, 600000],
    windowNew: [12, 1, 256],    // first-time pubs admitted per window
  };

  class Greet {
    constructor(kernel) {
      this.k = kernel;
      this.stats = { in: 0, out: 0, drop: 0, refused: 0 };
      this._seen = new Map();   // pub → last admit ts
      this._win = { t0: 0, n: 0 };
      this._sentSig = new Map(); // pub → last stance hash we sent
      this._log = [];
      kernel.frames.on("greet", (peer, h) => this._onFrame(peer, h));
      kernel.trust.onStance(() => this.pushTerms());
    }

    /** P2P onPeer — fire regardless of whether the pipe wheel is running. */
    onAuthed(peer) {
      if (!peer || !peer.pub) return;
      if (this._skip(peer.pub)) return;
      this.say(peer, { ask: !this._known(peer.pub) }).catch(() => {});
    }

    /**
     * After setPeer/tag: push a fresh stance so Invites appear live.
     * A deliberate tag change is a user action, not flood traffic, so it clears the
     * cooldown for that one pub — the anti-flood gate only governs automatic greets.
     */
    nudge(pub) {
      if (!pub) return;
      this._seen.delete(pub);
      const peer = this.k.p2p && this.k.p2p.byPub.get(pub);
      if (peer && peer.authed && !this._skip(pub)) {
        if (peer._greet) { peer._greet.ok = false; peer._greet.out = 0; }
        this.say(peer, { full: true }).catch(() => {});
      }
      // Not yet authed — ask Port to dial so onAuthed can greet.
      if (this.k.port && typeof this.k.port.noticePeer === "function")
        this.k.port.noticePeer(pub).catch(() => {});
    }

    _skip(pub) {
      const port = this.k.port;
      return !!(port && typeof port.skipPeer === "function" && port.skipPeer(pub));
    }
    _known(pub) {
      const port = this.k.port;
      return !!(port && port.policyOf && port.policyOf(pub));
    }
    /** One shape for "how is the handshake doing" — port.snapshot and net.greet share it. */
    report() { return Object.assign({}, this.stats, { caps: this.caps() }); }
    /** Effective pace, clamped. Public so Port can show what is actually in force. */
    caps() {
      const doc = (this.k.config && this.k.config.greet) || {};
      const out = {};
      for (const [k, [dflt, lo, hi]] of Object.entries(PACE)) {
        const n = Math.floor(Number(doc[k]));
        out[k] = Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
      }
      return out;
    }
    _note(msg) {
      this._log.push({ ts: U.now(), msg });
      if (this._log.length > 80) this._log.splice(0, this._log.length - 80);
    }

    /**
     * Admission gates the *opening* move only: cooldown per pub + cap on fresh pubs
     * per window. Once a connection is admitted, its replies are governed by MAX_FRAMES
     * alone — otherwise our own answer would trip our own cooldown. A refusal is never
     * latched, so a peer that reconnects during a network flap is greeted on its next try.
     */
    _admit(peer) {
      let g = peer._greet;
      if (!g) g = peer._greet = { ok: false, in: 0, out: 0 };
      if (g.ok) return g;
      const now = U.now();
      const cap = this.caps();
      const w = this._win;
      if (now - w.t0 > cap.windowMs) { w.t0 = now; w.n = 0; }
      const last = this._seen.get(peer.pub);
      if (last && now - last < cap.gapMs) return g;   // one pub hammering us
      if (!last && w.n >= cap.windowNew) return g;    // many fresh pubs at once
      if (!last) w.n++;
      if (this._seen.size >= SEEN_MAX) {
        for (const [p, ts] of this._seen) if (now - ts > cap.gapMs) this._seen.delete(p);
      }
      this._seen.set(peer.pub, now);
      g.ok = true;
      return g;
    }

    _rememberSig(pub, sig) {
      if (this._sentSig.size >= SIG_MAX && !this._sentSig.has(pub)) {
        this._sentSig.delete(this._sentSig.keys().next().value);
      }
      this._sentSig.set(pub, sig);
    }

    /** Every string a peer can push into our ledger or job table is bounded here. */
    _sane(h) {
      if (h.claim) {
        const p = h.claim.path;
        if (typeof p !== "string" || p.length > MAX_SEG) return false;
        const segs = p.split("\n");
        if ((segs[1] || "").length > MAX_TID || (segs[4] || "").length > MAX_TID) return false;
      }
      if (!h.policy) return true;
      const st = h.policy.pipe && h.policy.pipe.caps;
      if (st && String(st.region || "").length > MAX_TID) return false;
      if (st && U.canon(LT.normCaps(st)).length > 512) return false;
      const paths = h.policy.paths;
      if (!Array.isArray(paths) || paths.length > this.caps().maxPaths) return false;
      for (const e of paths) {
        if (!e || typeof e.path !== "string" || e.path.length > MAX_SEG) return false;
        if (e.raw != null && String(e.raw).length > MAX_RAW) return false;
      }
      return true;
    }

    /**
     * My stance toward this peer: the greet-scope stance (no rosters, capped) plus the one
     * diplomacy claim about them. trust.stanceFor owns both the payload and its hash, so a
     * greet and a meeting can never disagree about what my terms are. The claim is hashed
     * in here because it travels in the same frame and must invalidate the same cache.
     */
    async _stance(peer) {
      const { policy, sig } = await this.k.trust.stanceFor(
        peer.pub, LT.pipeStance(this.k.config), { rosters: false, maxPaths: this.caps().maxPaths });
      const claim = await this._claim(peer);
      return { policy, claim, sig: sig + "#" + (claim ? claim.hash + ":" + claim.ts : "") };
    }

    /**
     * My terms changed. Push once to every peer that already holds a stance with me, so a
     * live meeting and the next one both see the new baseline without waiting for a sync.
     * Driven by my own save, never by remote input, so it may reset the frame budget that
     * normally bounds a peer-driven exchange. Strangers are skipped: terms are for people
     * we actually work with.
     * DO NOT broaden to unauthed / unknown pubs — that would break respect + DoS caps.
     */
    pushTerms() {
      if (!this.k.p2p) return 0;
      let n = 0;
      for (const peer of this.k.p2p.byPub.values()) {
        if (!peer.authed || this._skip(peer.pub) || !this._known(peer.pub)) continue;
        if (peer._greet) peer._greet.out = 0;
        this.say(peer, { full: true }).catch(() => {});
        n++;
      }
      return n;
    }

    /**
     * contact/<me>/to/<them> signed by me, with the tiny tag doc inlined so a peer who has
     * never pulled from us can read the invite immediately. Nothing about any third party.
     */
    async _claim(peer) {
      let tid = "";
      try { tid = (await this.k.trust.peerInfo(peer.pub)).traceid || ""; } catch { return null; }
      if (!tid) return null;
      let segs;
      try { segs = this.k.trust.peerPath(tid, peer.pub); } catch { return null; }
      const rec = (await this.k.ledger.at(segs)).find((r) => r.pub === this.k.id.pubHex);
      if (!rec || !rec.hash) return null;
      const doc = await this.k.blobs.getJSON(rec.hash).catch(() => undefined);
      if (doc === undefined || U.canon(doc).length > MAX_DOC) return null;
      return {
        path: segs.join("\n"), pub: this.k.id.pubHex,
        hash: rec.hash, meta: rec.meta || "", ts: rec.ts, sig: rec.sig, doc,
      };
    }

    async say(peer, opts = {}) {
      const g = this._admit(peer);
      if (!g.ok || g.out >= this.caps().maxFrames) return false;
      const { sig, policy, claim } = await this._stance(peer);
      const fresh = !!opts.full || this._sentSig.get(peer.pub) !== sig;
      g.out++;
      const sent = peer.send({
        t: "greet.hi", sig,
        policy: fresh ? policy : undefined,
        claim: fresh ? claim : undefined,
        at: claim && this.k.port && this.k.port.pace ? this.k.port.pace.tell() : undefined, // my region, only to someone I signed a tie with
        ask: opts.ask ? 1 : 0,
        reply: opts.reply ? 1 : 0,
      });
      // Only remember what actually left; a dead channel must not poison the cache
      // into sending a bare hash the peer never received the body for.
      if (sent === false) { g.out--; return false; }
      this._rememberSig(peer.pub, sig);
      this.stats.out++;
      return true;
    }

    async _onFrame(peer, h) {
      if (!h || h.t !== "greet.hi") return;
      if (this._skip(peer.pub)) return;
      const g = this._admit(peer);
      if (!g.ok || g.in >= this.caps().maxFrames) { this.stats.drop++; return; }
      g.in++;
      this.stats.in++;
      if (!this._sane(h)) {
        this.stats.drop++;
        this._note("oversize " + peer.pub.slice(0, 8));
        return;
      }
      const sig = String(h.sig || "");
      if (h.at && this.k.port && this.k.port.pace && await this._claim(peer)) this.k.port.pace.hear(peer.pub, h.at);
      let miss = false;
      if (h.policy) {
        delete h.policy.rosters; // a greet never carries roster membership
        h.policy._sig = sig;
        if (this.k.port && this.k.port.applyPolicy)
          await this.k.port.applyPolicy(peer, h.policy);
      } else {
        const cached = this.k.port && this.k.port.policyOf ? this.k.port.policyOf(peer.pub) : null;
        miss = !cached || cached._sig !== sig;
      }
      await this._mergeClaim(peer, h.claim);
      if (!h.reply) await this.say(peer, { reply: true, full: !!h.ask, ask: miss ? 1 : 0 });
      else if (h.ask) await this.say(peer, { reply: true, full: true });
    }

    /** Envelope: a peer may only hand us what THEY signed ABOUT US, and the doc must hash to it. */
    async _mergeClaim(peer, c) {
      if (!c || typeof c.path !== "string") return;
      const segs = c.path.split("\n");
      const to = window.LT.TO_SEG || "to";
      if (segs.length !== 6 || segs[0] !== "contact" || segs[3] !== to
        || segs[2] !== peer.pub || segs[5] !== this.k.id.pubHex || c.pub !== peer.pub) {
        this.stats.refused++;
        this._note("claim refused " + peer.pub.slice(0, 8));
        return;
      }
      if (c.doc !== undefined && c.hash) {
        const body = U.canon(c.doc);
        if (body.length > MAX_DOC) { this.stats.refused++; return; }
        if (U.hex(await U.sha256(U.utf8(body))) !== c.hash) { this.stats.refused++; return; }
        await this.k.blobs.putJSON(c.doc);
      }
      const claim = {
        path: c.path, pub: c.pub, hash: c.hash || "", meta: c.meta || "",
        ts: Number(c.ts) || 0, sig: c.sig,
      };
      if (await this.k.ledger.merge(claim)) {
        if (this.k.port && this.k.port.stats) this.k.port.stats.claimsIn++;
      }
    }
  }

  window.LT = Object.assign(window.LT, { Greet });
  if (window.LT && LT.registerSource) LT.registerSource("net/greet.js", __lt_net_greet);
})();
