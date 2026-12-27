// core/ledger.js — the signed acknowledgment list (承認數據清單).
// A claim = one signed statement: "pub says: at <path>, content hash is <hash> (meta hash <meta>) at <ts>".
// hash === "" means revoke/delete (取消認可). Per pub only the latest ts is effective.
// Storage key: <path segments...>\n\u0001<pubHex> -> { hash, meta, ts, sig }
(function __lt_core_ledger(){
  const { U, Identity } = window.LT;
  const MARK = "\u0001";
  const SEP = "\n";

  const claimBody = (path, hash, meta, ts, pub) =>
    U.utf8(U.canon({ path, hash, meta, ts, pub }));

  class Ledger {
    constructor(tree, opts = {}) {
      this.tree = tree;
      this.onChange = null;
      this._rl = Object.assign({ windowMs: 10000, max: 300 }, opts.rateLimit);
      this._rlBuckets = new Map(); // pub -> [timestamps] sliding window (spam/flood claim guard)
    }
    static async open(name = "lt-claims", opts) {
      return new Ledger(await LineTree.open({ name, store: "claims" }), opts);
    }

    /** Signed `port` config owns this clock; boot starts on the default and kernel corrects it. */
    setRateLimit(rl) {
      if (!rl || typeof rl !== "object") return this._rl;
      const windowMs = Math.max(1000, Math.floor(Number(rl.windowMs)) || this._rl.windowMs);
      const max = Math.max(1, Math.floor(Number(rl.max)) || this._rl.max);
      this._rl = { windowMs, max };
      this._rlBuckets.clear();
      return this._rl;
    }

    // simple sliding-window guard: too many incoming claims from one pub in a short window get dropped.
    _rateOk(pub) {
      const now = U.now();
      let arr = this._rlBuckets.get(pub);
      if (!arr) { arr = []; this._rlBuckets.set(pub, arr); }
      while (arr.length && now - arr[0] > this._rl.windowMs) arr.shift();
      if (arr.length >= this._rl.max) return false;
      arr.push(now);
      return true;
    }

    static pathKey(path) {
      const key = LineTree.toPath(path);
      if (key.split(SEP).some((s) => s.startsWith(MARK))) throw new Error("reserved segment");
      return key;
    }

    // sign & record own claim. hash "" = delete marker.
    async claim(identity, path, hash, meta = "", ts = U.now()) {
      const key = Ledger.pathKey(path);
      const pub = identity.pubHex;
      const sig = U.hex(await identity.sign(claimBody(key, hash, meta, ts, pub)));
      const rec = { hash, meta, ts, sig };
      await this.tree.set(key + SEP + MARK + pub, rec);
      this.onChange && this.onChange(key, pub, rec);
      return { path: key, pub, ...rec };
    }

    // merge a foreign claim (from exchange). Verifies signature; keeps only if newer than stored.
    async merge(c) {
      try {
        const { path, pub, hash, meta, ts, sig } = c;
        if (typeof path !== "string" || typeof pub !== "string" || typeof sig !== "string") return false;
        const key = Ledger.pathKey(path);
        const cur = await this.tree.get(key + SEP + MARK + pub);
        if (cur && cur.ts >= ts) return false;
        if (!this._rateOk(pub)) return false; // incoming claim rate limit (spam guard), counted on news only
        if (!(await Identity.verify(pub, claimBody(key, hash || "", meta || "", ts, pub), sig))) return false;
        const rec = { hash: hash || "", meta: meta || "", ts, sig };
        await this.tree.set(key + SEP + MARK + pub, rec);
        this.onChange && this.onChange(key, pub, rec);
        return true;
      } catch { return false; }
    }

    // claims exactly at path: [{pub, hash, meta, ts, sig}]
    async at(path) {
      const key = Ledger.pathKey(path);
      const out = [];
      for (const seg of await this.tree.children(key)) {
        if (!seg.startsWith(MARK)) continue;
        const rec = await this.tree.get(key ? key + SEP + seg : seg);
        if (rec) out.push({ pub: seg.slice(1), ...rec });
      }
      return out;
    }

    // child directory names (excluding claim markers) under path
    async childrenOf(path) {
      const key = Ledger.pathKey(path);
      return (await this.tree.children(key)).filter((s) => !s.startsWith(MARK));
    }

    // enumerate all claims under prefix: cb({path, pub, hash, meta, ts, sig})
    async each(prefix, cb) {
      const keys = await this.tree.keys(Ledger.pathKey(prefix || ""));
      for (const k of keys) {
        const i = k.lastIndexOf(SEP + MARK);
        let path, pub;
        if (i === -1) { if (!k.startsWith(MARK)) continue; path = ""; pub = k.slice(1); }
        else { path = k.slice(0, i); pub = k.slice(i + 2); }
        const rec = await this.tree.get(k);
        if (rec) await cb({ path, pub, ...rec });
      }
    }

    // full export of claims by a given pub (or all) under prefixes — the announce list.
    async announce(prefixes = [""], pubFilter = null) {
      const out = [];
      const seen = new Set();
      for (const p of prefixes) {
        await this.each(p, (c) => {
          const k = c.path + SEP + MARK + c.pub;
          if (seen.has(k)) return;
          seen.add(k);
          if (!pubFilter || pubFilter(c.pub)) out.push(c);
        });
      }
      return out;
    }

    // every hash referenced by any stored claim (for gc)
    async referencedHashes() {
      const s = new Set();
      await this.each("", (c) => { if (c.hash) s.add(c.hash); if (c.meta) s.add(c.meta); });
      return s;
    }

    // Locally drop one stored claim (does not sign). Foreign 24h sweep uses this;
    // if that pub still announces the same claim, merge brings it back.
    async dropLocal(path, pubHex) {
      const pub = String(pubHex || "");
      if (!pub) return false;
      const key = Ledger.pathKey(path) + SEP + MARK + pub;
      const cur = await this.tree.get(key);
      if (!cur) return false;
      await this.tree.clearData(key);
      this.onChange && this.onChange(Ledger.pathKey(path), pub, { hash: "", meta: "", ts: 0, sig: "" });
      return true;
    }
    // keepPubs (Set) is never pruned (e.g. self + current tag members) so active voters are untouched.
    async pruneRevoked(maxAgeMs, keepPubs, dryRun = false) {
      const cutoff = U.now() - maxAgeMs;
      const dead = [];
      await this.each("", (c) => {
        if (!c.hash && c.ts < cutoff && !(keepPubs && keepPubs.has(c.pub)))
          dead.push(Ledger.pathKey(c.path) + SEP + MARK + c.pub);
      });
      if (!dryRun) for (const k of dead) await this.tree.clearData(k);
      return dead.length;
    }
  }

  window.LT = Object.assign(window.LT, { Ledger });
  if (window.LT && LT.registerSource) LT.registerSource("core/ledger.js", __lt_core_ledger);
})();
