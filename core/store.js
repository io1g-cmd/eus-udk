// core/store.js — content-addressed blob store on LineTree.
// blob\<sha> = complete bytes; partial\<sha>\meta + partial\<sha>\<seq> = resume parts (station / dwell).
(function __lt_core_store(){
  const { U } = window.LT;

  class BlobStore {
    constructor(tree) {
      this.tree = tree;
      this._sizes = new Map();
      this._bytes = 0;
      this._sized = false;
      this._partials = new Set();
      this._small = new Map(); // bounded LRU for small blobs (<= 4 KB, max 4096 entries)
      this._putFns = new Set();
    }
    static async open(name = "lt-blobs") {
      return new BlobStore(await LineTree.open({ name, store: "blobs" }));
    }
    onStored(fn) {
      if (typeof fn !== "function") return () => {};
      this._putFns.add(fn);
      return () => this._putFns.delete(fn);
    }
    _notePut(hash, size) {
      const n = Math.max(0, size | 0);
      if (this._sizes.has(hash)) this._bytes -= this._sizes.get(hash);
      this._sizes.set(hash, n);
      this._bytes += n;
      for (const fn of this._putFns) { try { fn(hash, n); } catch {} }
    }
    _noteDel(hash) {
      if (!this._sizes.has(hash)) return;
      this._bytes -= this._sizes.get(hash);
      this._sizes.delete(hash);
    }
    async totalBytes() {
      if (!this._sized) {
        this._sizes.clear();
        this._bytes = 0;
        for (const h of await this.allHashes()) {
          const v = await this.tree.get(["blob", h]);
          if (v === undefined) continue;
          const n = v.byteLength != null ? v.byteLength : U.toU8(v).length;
          this._sizes.set(h, n);
          this._bytes += n;
        }
        this._sized = true;
      }
      return this._bytes;
    }
    _cacheSmall(hash, bytes) {
      if (bytes.length > 4096) return;
      this._small.delete(hash);
      this._small.set(hash, bytes.slice()); // its own copy: whoever gave or got the bytes may reuse them
      if (this._small.size > 4096) this._small.delete(this._small.keys().next().value);
    }
    async put(bytes) {
      bytes = U.toU8(bytes);
      const h = U.hex(await U.sha256(bytes));
      this._cacheSmall(h, bytes);
      if (!this._sizes.has(h)) {
        await this.tree.set(["blob", h], bytes);
        if (this._partials.has(h)) await this.clearPartial(h);
        this._notePut(h, bytes.length);
      }
      return h;
    }

    /**
     * Read a byte stream into the blob store — only one chunk in RAM at a time during download.
     * Returns { hash, size } or null on failure / hash mismatch.
     */
    async ingestFromReader(reader, opts = {}) {
      if (!reader || typeof reader.read !== "function") return null;
      const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : Infinity;
      const expect = opts.expectHash ? String(opts.expectHash).toLowerCase() : "";
      const temp = String(opts.tempKey || ("ing-" + U.uid()));
      let total = 0;
      let seq = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = U.toU8(value);
          total += chunk.length;
          if (total > maxBytes) return null;
          await this.tree.set(["partial", temp, String(seq++)], chunk);
        }
        if (!seq) return null;
        const H = U.sha256Stream();
        for (let i = 0; i < seq; i++) {
          const b = await this.tree.get(["partial", temp, String(i)]);
          if (b === undefined) return null;
          H.update(U.toU8(b));
        }
        const hash = U.hex(H.digest());
        if (expect && hash !== expect) return null;
        if (await this.has(hash)) {
          await this.clearPartial(temp);
          return { hash, size: total };
        }
        const parts = [];
        for (let i = 0; i < seq; i++) parts.push(U.toU8(await this.tree.get(["partial", temp, String(i)])));
        const all = U.concat(...parts);
        await this.tree.set(["blob", hash], all);
        await this.clearPartial(temp);
        this._notePut(hash, all.length);
        return { hash, size: total };
      } catch {
        await this.clearPartial(temp);
        return null;
      }
    }
    async get(hash) {
      if (!hash) return undefined;
      const hit = this._small.get(hash);
      if (hit !== undefined) {
        if (this.onRead) this.onRead(hash);
        return hit.slice();
      }
      const v = await this.tree.get(["blob", hash]);
      if (v === undefined) return undefined;
      const b = U.toU8(v);
      if (U.hex(await U.sha256(b)) !== hash) { await this.del(hash); return undefined; }
      this._cacheSmall(hash, b);
      if (this.onRead) this.onRead(hash);
      return b;
    }
    async has(hash) { return hash ? (this._small.has(hash) || this._sizes.has(hash) || this.tree.has(["blob", hash])) : false; }
    async del(hash) { this._small.delete(hash); await this.tree.clearData(["blob", hash]); await this.clearPartial(hash); this._noteDel(hash); }
    async putJSON(obj) { return this.put(U.utf8(U.canon(obj))); }
    async getJSON(hash) { const b = await this.get(hash); return b === undefined ? undefined : JSON.parse(U.text(b)); }
    async allHashes() { return (await this.tree.children(["blob"])); }

    // ---- partial / resume (seq 0..total-1) -------------------------------------------------
    async putPart(hash, seq, total, bytes) {
      if (!hash || total < 1 || seq < 0 || seq >= total) return null;
      bytes = U.toU8(bytes);
      this._partials.add(hash);
      await this.tree.set(["partial", hash, "meta"], { total: total | 0, ts: U.now() });
      await this.tree.set(["partial", hash, String(seq)], bytes);
      return this.progress(hash);
    }
    /** Fox: serve one piece from complete blob or local partial (incomplete OK). */
    async readPart(hash, seq, chunkSize) {
      if (!hash || chunkSize < 1 || seq < 0) return null;
      const full = await this.get(hash);
      if (full) {
        const total = Math.max(1, Math.ceil(full.length / chunkSize));
        if (seq >= total) return null;
        return { bytes: full.subarray(seq * chunkSize, (seq + 1) * chunkSize), total, full: true };
      }
      const meta = await this.tree.get(["partial", hash, "meta"]);
      if (!meta || !meta.total || seq >= meta.total) return null;
      const b = await this.tree.get(["partial", hash, String(seq)]);
      if (b === undefined) return null;
      return { bytes: U.toU8(b), total: meta.total | 0, full: false };
    }
    async progress(hash) {
      if (!hash) return null;
      if (await this.has(hash)) return { hash, total: 1, have: [0], done: true, pct: 100 };
      const meta = await this.tree.get(["partial", hash, "meta"]);
      if (!meta || !meta.total) return { hash, total: 0, have: [], done: false, pct: 0 };
      const have = [];
      for (let i = 0; i < meta.total; i++) {
        if (await this.tree.has(["partial", hash, String(i)])) have.push(i);
      }
      const pct = meta.total ? Math.floor(100 * have.length / meta.total) : 0;
      return { hash, total: meta.total, have, done: have.length === meta.total, pct };
    }
    async assemble(hash) {
      const p = await this.progress(hash);
      if (!p || !p.done || !p.total) return null;
      if (await this.has(hash)) return hash;
      const parts = [];
      for (let i = 0; i < p.total; i++) {
        const b = await this.tree.get(["partial", hash, String(i)]);
        if (b === undefined) return null;
        parts.push(U.toU8(b));
      }
      const bytes = U.concat(...parts);
      if (U.hex(await U.sha256(bytes)) !== hash) { await this.clearPartial(hash); return null; }
      await this.tree.set(["blob", hash], bytes);
      await this.clearPartial(hash);
      this._notePut(hash, bytes.length);
      return hash;
    }
    async clearPartial(hash) {
      if (!hash || !(await this.tree.has(["partial", hash, "meta"]))) return;
      await this.tree.delete(["partial", hash]);
    }
    async allPartials() {
      const out = [];
      for (const h of await this.tree.children(["partial"])) {
        const p = await this.progress(h);
        if (p && p.total && !p.done) out.push(p);
      }
      return out;
    }

    async gc(referenced, keepMs = 0, dryRun = false) {
      let dead = 0;
      const now = U.now();
      for (const h of await this.allHashes()) {
        if (referenced.has(h)) {
          if (!dryRun && await this.tree.has(["orphan", h])) await this.tree.clearData(["orphan", h]);
          continue;
        }
        if (keepMs <= 0) { if (!dryRun) await this.del(h); dead++; continue; }
        const seenAt = await this.tree.get(["orphan", h]);
        if (seenAt === undefined) { if (!dryRun) await this.tree.set(["orphan", h], now); continue; }
        if (now - seenAt >= keepMs) {
          if (!dryRun) { await this.del(h); await this.tree.clearData(["orphan", h]); }
          dead++;
        }
      }
      return dead;
    }
  }

  window.LT = Object.assign(window.LT, { BlobStore });
  if (window.LT && LT.registerSource) LT.registerSource("core/store.js", __lt_core_store);
})();
