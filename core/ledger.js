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

  function rootOf(path) {
    const s = String(path || "");
    const i = s.indexOf(SEP);
    return i === -1 ? s : s.slice(0, i);
  }
  // 128-bit XOR contribution from a claim's signature (or path+pub+ts fallback), order-independent.
  function sigWords(sig) {
    const s = String(sig || "");
    if (s.length >= 32) {
      return [
        parseInt(s.slice(0, 8), 16) >>> 0,
        parseInt(s.slice(8, 16), 16) >>> 0,
        parseInt(s.slice(16, 24), 16) >>> 0,
        parseInt(s.slice(24, 32), 16) >>> 0,
      ];
    }
    return [0, 0, 0, 0];
  }
  function xorHex(r) {
    if (!r || !r.count) return "00000000000000000000000000000000";
    return (r.x0 >>> 0).toString(16).padStart(8, "0")
      + (r.x1 >>> 0).toString(16).padStart(8, "0")
      + (r.x2 >>> 0).toString(16).padStart(8, "0")
      + (r.x3 >>> 0).toString(16).padStart(8, "0");
  }

  class Ledger {
    constructor(tree, opts = {}) {
      this.tree = tree;
      this.onChange = null;
      this._rl = Object.assign({ windowMs: 10000, max: 300 }, opts.rateLimit);
      this._rlBuckets = new Map(); // pub -> [timestamps] sliding window (spam/flood claim guard)
      this._epoch = U.uid();
      this._seq = 0;
      this._seqByKey = new Map();   // storeKey -> local monotonic seq
      this._sigByKey = new Map();   // storeKey -> current sig (for O(1) XOR updates)
      this._roots = new Map();      // root -> { count, x0, x1, x2, x3 }
      this._total = 0;
      this._indexed = false;
    }
    static async open(name = "lt-claims", opts) {
      return new Ledger(await LineTree.open({ name, store: "claims" }), opts);
    }

    _xorIn(root, sig, deltaCount) {
      let r = this._roots.get(root);
      if (!r) { r = { count: 0, x0: 0, x1: 0, x2: 0, x3: 0 }; this._roots.set(root, r); }
      const w = sigWords(sig);
      r.x0 = (r.x0 ^ w[0]) >>> 0;
      r.x1 = (r.x1 ^ w[1]) >>> 0;
      r.x2 = (r.x2 ^ w[2]) >>> 0;
      r.x3 = (r.x3 ^ w[3]) >>> 0;
      r.count += deltaCount;
      this._total += deltaCount;
      if (r.count <= 0) this._roots.delete(root);
    }
    _noteWrite(storeKey, path, sig) {
      const seq = ++this._seq;
      this._seqByKey.set(storeKey, seq);
      if (!this._indexed) return seq;
      const root = rootOf(path);
      const prev = this._sigByKey.get(storeKey);
      if (prev !== undefined) {
        if (prev === sig) return seq;
        this._xorIn(root, prev, -1);
      }
      this._sigByKey.set(storeKey, sig);
      this._xorIn(root, sig, 1);
      return seq;
    }
    _noteDrop(storeKey, path) {
      this._seqByKey.delete(storeKey);
      if (!this._indexed) return;
      const prev = this._sigByKey.get(storeKey);
      if (prev === undefined) return;
      this._sigByKey.delete(storeKey);
      this._xorIn(rootOf(path), prev, -1);
    }
    async ensureIndex() {
      if (this._indexed) return;
      if (this._indexP) return this._indexP;
      this._indexP = (async () => {
        const roots = new Map();
        const sigs = new Map();
        let total = 0;
        const add = (root, sig) => {
          let r = roots.get(root);
          if (!r) { r = { count: 0, x0: 0, x1: 0, x2: 0, x3: 0 }; roots.set(root, r); }
          const w = sigWords(sig);
          r.x0 = (r.x0 ^ w[0]) >>> 0;
          r.x1 = (r.x1 ^ w[1]) >>> 0;
          r.x2 = (r.x2 ^ w[2]) >>> 0;
          r.x3 = (r.x3 ^ w[3]) >>> 0;
          r.count++;
          total++;
        };
        await this.each("", (c) => {
          const sk = c.path + SEP + MARK + c.pub;
          if (sigs.has(sk)) return;
          const sig = c.sig || "";
          sigs.set(sk, sig);
          add(rootOf(c.path), sig);
        });
        this._roots = roots;
        this._sigByKey = sigs;
        this._total = total;
        this._indexed = true;
      })().finally(() => { this._indexP = null; });
      return this._indexP;
    }
    async rootDigest(root) {
      await this.ensureIndex();
      const r = this._roots.get(String(root || ""));
      return { epoch: this._epoch, seq: this._seq, count: r ? r.count : 0, xor: xorHex(r) };
    }
    async stats() {
      await this.ensureIndex();
      const roots = {};
      for (const [k, r] of this._roots) roots[k] = { count: r.count, xor: xorHex(r) };
      return { claims: this._total, seq: this._seq, epoch: this._epoch, roots };
    }
    /** Claims under prefix written/merged locally after `afterSeq` (in this boot epoch). */
    async sinceSeq(prefix, afterSeq) {
      const p = Ledger.pathKey(prefix || "");
      const out = [];
      for (const [sk, seq] of this._seqByKey) {
        if (seq <= afterSeq) continue;
        const i = sk.lastIndexOf(SEP + MARK);
        const path = i === -1 ? (sk.startsWith(MARK) ? "" : null) : sk.slice(0, i);
        const pub = i === -1 ? (sk.startsWith(MARK) ? sk.slice(1) : null) : sk.slice(i + 2);
        if (path == null || !pub) continue;
        if (p && path !== p && !path.startsWith(p + SEP)) continue;
        const rec = await this.tree.get(sk);
        if (rec) out.push({ path, pub, ...rec });
      }
      return out;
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
      const pub = identity.pubHex, sk = key + SEP + MARK + pub, own = this._ownTs || (this._ownTs = new Map()), last = own.get(sk);
      // Two words in one millisecond are still first and second: with one time for both, whoever heard the first would
      // never take the second.
      if (last && last.hash !== hash && ts <= last.ts && last.ts - ts < 1000) ts = last.ts + 1;
      own.delete(sk); own.set(sk, { ts, hash }); if (own.size > 4000) own.delete(own.keys().next().value);
      const sig = U.hex(await identity.sign(claimBody(key, hash, meta, ts, pub)));
      const rec = { hash, meta, ts, sig };
      await this.tree.set(sk, rec);
      this._noteWrite(sk, key, sig);
      this.onChange && this.onChange(key, pub, rec);
      return { path: key, pub, ...rec };
    }

    // merge a foreign claim (from exchange). Verifies signature; keeps only if newer than stored.
    async merge(c, opts) {
      try {
        const { path, pub, hash, meta, ts, sig } = c;
        if (typeof path !== "string" || typeof pub !== "string" || typeof sig !== "string") return false;
        const key = Ledger.pathKey(path);
        const sk = key + SEP + MARK + pub;
        const cur = await this.tree.get(sk);
        if (cur && cur.ts >= ts) return false;
        if (!(opts && opts.noRateLimit) && !this._rateOk(pub)) return false; // incoming claim rate limit (spam guard), counted on news only
        if (!(await Identity.verify(pub, claimBody(key, hash || "", meta || "", ts, pub), sig))) return false;
        const rec = { hash: hash || "", meta: meta || "", ts, sig };
        await this.tree.set(sk, rec);
        this._noteWrite(sk, key, sig);
        this.onChange && this.onChange(key, pub, rec);
        return true;
      } catch { return false; }
    }

    // Fast batch merge: dedupes, verifies Ed25519 in parallel chunks, writes via setMany.
    async mergeBatch(claims, opts) {
      const noRL = !!(opts && opts.noRateLimit);
      const cand = new Map(); // sk -> { key, pub, hash, meta, ts, sig, sk }
      for (const c of claims || []) {
        if (!c || typeof c.path !== "string" || typeof c.pub !== "string" || typeof c.sig !== "string") continue;
        let key;
        try { key = Ledger.pathKey(c.path); } catch { continue; }
        const sk = key + SEP + MARK + c.pub;
        const prev = cand.get(sk);
        if (prev && prev.ts >= c.ts) continue;
        const cur = await this.tree.get(sk);
        if (cur && cur.ts >= c.ts) continue;
        if (!noRL && !this._rateOk(c.pub)) continue;
        cand.set(sk, { key, pub: c.pub, hash: c.hash || "", meta: c.meta || "", ts: c.ts, sig: c.sig, sk });
      }
      if (!cand.size) return [];
      const list = [...cand.values()];
      const verified = [];
      const CHUNK_V = 64;
      for (let i = 0; i < list.length; i += CHUNK_V) {
        const slice = list.slice(i, i + CHUNK_V);
        const oks = await Promise.all(slice.map((x) =>
          Identity.verify(x.pub, claimBody(x.key, x.hash, x.meta, x.ts, x.pub), x.sig).catch(() => false)));
        for (let j = 0; j < slice.length; j++) if (oks[j]) verified.push(slice[j]);
      }
      if (!verified.length) return [];
      const pairs = verified.map((x) => [x.sk, { hash: x.hash, meta: x.meta, ts: x.ts, sig: x.sig }]);
      if (typeof this.tree.setMany === "function") await this.tree.setMany(pairs);
      else for (const [sk, rec] of pairs) await this.tree.set(sk, rec);
      const merged = [];
      for (const x of verified) {
        const rec = { hash: x.hash, meta: x.meta, ts: x.ts, sig: x.sig };
        this._noteWrite(x.sk, x.key, x.sig);
        this.onChange && this.onChange(x.key, x.pub, rec);
        merged.push({ path: x.key, pub: x.pub, ...rec });
      }
      return merged;
    }

    // claims exactly at path: [{pub, hash, meta, ts, sig}]
    async at(path) {
      const key = Ledger.pathKey(path);
      const pre = key ? key + SEP + MARK : MARK;
      const out = [];
      for (const [k, rec] of await this.tree.entries(pre, pre + "\uffff")) {
        if (!rec || !k.startsWith(pre)) continue;
        const pub = k.slice(pre.length);
        if (!pub || pub.includes(SEP)) continue;
        out.push({ pub, ...rec });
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
      for (const [k, rec] of await this.tree.entries(Ledger.pathKey(prefix || ""))) {
        if (!rec) continue;
        const i = k.lastIndexOf(SEP + MARK);
        let path, pub;
        if (i === -1) { if (!k.startsWith(MARK)) continue; path = ""; pub = k.slice(1); }
        else { path = k.slice(0, i); pub = k.slice(i + 2); }
        await cb({ path, pub, ...rec });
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
      const pkey = Ledger.pathKey(path);
      const key = pkey + SEP + MARK + pub;
      const cur = await this.tree.get(key);
      if (!cur) return false;
      await this.tree.clearData(key);
      this._noteDrop(key, pkey);
      this.onChange && this.onChange(pkey, pub, { hash: "", meta: "", ts: 0, sig: "" });
      return true;
    }
    // keepPubs (Set) is never pruned (e.g. self + current tag members) so active voters are untouched.
    async pruneRevoked(maxAgeMs, keepPubs, dryRun = false) {
      const cutoff = U.now() - maxAgeMs;
      const dead = [];
      await this.each("", (c) => {
        if (!c.hash && c.ts < cutoff && !(keepPubs && keepPubs.has(c.pub)))
          dead.push([Ledger.pathKey(c.path) + SEP + MARK + c.pub, Ledger.pathKey(c.path)]);
      });
      if (!dryRun) {
        for (const [k, p] of dead) {
          await this.tree.clearData(k);
          this._noteDrop(k, p);
        }
      }
      return dead.length;
    }
  }

  window.LT = Object.assign(window.LT, { Ledger });
  if (window.LT && LT.registerSource) LT.registerSource("core/ledger.js", __lt_core_ledger);
})();
