(function __lt_linetree(){
// LineTree — path engine for EUS (Electronic United System): "\n" is the sole hierarchy separator;
// each line is one level, any level may hold data. Runtime namespace: window.LT / LineTree.toPath.
// Backend ops: get, putMany, firstKey, eachKey, delKey, delSubtree, clear, count. Zero deps.

const SEP = "\n";
const HI = "\uffff";

class LineTreeQuotaError extends Error {
  constructor(bytes, cap) {
    super(`LineTree memory cap exceeded: ${bytes} > ${cap} bytes`);
    this.name = "LineTreeQuotaError";
    this.bytes = bytes;
    this.cap = cap;
  }
}

// ---- backend: IndexedDB -----------------------------------------------------
class IDBBackend {
  constructor(db, store) {
    this._db = db;
    this._store = store;
  }
  static open(name, store) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      };
      req.onsuccess = () => resolve(new IDBBackend(req.result, store));
      req.onerror = () => reject(req.error);
    });
  }
  _os(mode) {
    if (mode === "readwrite") {
      try { return this._db.transaction(this._store, mode, { durability: "relaxed" }).objectStore(this._store); } catch {}
    }
    return this._db.transaction(this._store, mode).objectStore(this._store);
  }
  static _p(req) {
    return new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  static _range(lo, hi) {
    return lo == null ? undefined : IDBKeyRange.bound(lo, hi);
  }
  putMany(entries) {
    if (!this._wq) {
      this._wq = [];
      this._wp = Promise.resolve().then(() => {
        const batch = this._wq;
        this._wq = null;
        this._wp = null;
        const os = this._os("readwrite");
        for (const [k, v] of batch) os.put(v, k);
        return IDBBackend._done(os);
      });
    }
    for (const e of entries) this._wq.push(e);
    return this._wp;
  }
  async flush() { if (this._wp) await this._wp; }
  async get(key) {
    if (this._wq) for (let i = this._wq.length - 1; i >= 0; i--) if (this._wq[i][0] === key) return this._wq[i][1];
    return IDBBackend._p(this._os("readonly").get(key));
  }
  async hasKey(key) {
    if (this._wq) for (let i = this._wq.length - 1; i >= 0; i--) if (this._wq[i][0] === key) return true;
    return (await IDBBackend._p(this._os("readonly").getKey(key))) !== undefined;
  }
  async firstKey(lo, hi) {
    await this.flush();
    return (await IDBBackend._p(this._os("readonly").getKey(IDBBackend._range(lo, hi)))) ?? undefined;
  }
  async delKey(key) {
    await this.flush();
    const os = this._os("readwrite");
    os.delete(key);
    return IDBBackend._done(os);
  }
  async delSubtree(key, lo, hi) {
    await this.flush();
    const os = this._os("readwrite");
    os.delete(key);
    os.delete(IDBKeyRange.bound(lo, hi));
    return IDBBackend._done(os);
  }
  async clear() {
    await this.flush();
    const os = this._os("readwrite");
    os.clear();
    return IDBBackend._done(os);
  }
  async count() {
    await this.flush();
    return IDBBackend._p(this._os("readonly").count());
  }
  async eachKey(lo, hi, cb) {
    await this.flush();
    const ks = await IDBBackend._p(this._os("readonly").getAllKeys(IDBBackend._range(lo, hi)));
    for (let i = 0; i < ks.length; i++) cb(ks[i]);
  }
  async entries(lo, hi) {
    await this.flush();
    const os = this._os("readonly"), rng = IDBBackend._range(lo, hi);
    const [ks, vs] = await Promise.all([IDBBackend._p(os.getAllKeys(rng)), IDBBackend._p(os.getAll(rng))]);
    const out = new Array(ks.length);
    for (let i = 0; i < ks.length; i++) out[i] = [ks[i], vs[i]];
    return out;
  }
  static _done(os) {
    const tx = os.transaction;
    return new Promise((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  close() {
    try { if (this._db) this._db.close(); } catch {}
  }
}

// ---- backend: in-memory (no IndexedDB) --------------------------------------
class MemBackend {
  constructor(cap) {
    this._m = new Map(); // key -> value
    this._sorted = null; // lazily sorted key array, invalidated on write
    this._bytes = 0;
    this._cap = cap; // Infinity = disabled
  }
  static _size(key, val) {
    let n = key.length * 2;
    if (typeof val === "string") n += val.length * 2;
    else if (val && val.byteLength != null) n += val.byteLength; // ArrayBuffer / views
    else if (val && typeof Blob !== "undefined" && val instanceof Blob) n += val.size;
    else {
      try { n += JSON.stringify(val).length * 2; } catch { n += 8; }
    }
    return n;
  }
  _keys() {
    if (!this._sorted) this._sorted = [...this._m.keys()].sort();
    return this._sorted;
  }
  _lower(ks, lo) {
    let l = 0, r = ks.length;
    while (l < r) { const m = (l + r) >>> 1; if (ks[m] < lo) l = m + 1; else r = m; }
    return l;
  }
  _range(lo, hi) {
    const ks = this._keys();
    if (lo == null) return ks;
    const out = [];
    for (let i = this._lower(ks, lo); i < ks.length && ks[i] <= hi; i++) out.push(ks[i]);
    return out;
  }
  async get(key) {
    return this._m.get(key);
  }
  async hasKey(key) {
    return this._m.has(key);
  }
  async firstKey(lo, hi) {
    const ks = this._keys();
    if (lo == null) return ks[0];
    const i = this._lower(ks, lo);
    return i < ks.length && ks[i] <= hi ? ks[i] : undefined;
  }
  async putMany(entries) {
    // Compute projected size first so a single oversized batch fails atomically.
    let delta = 0;
    for (const [k, v] of entries) {
      const nv = MemBackend._size(k, v);
      const ov = this._m.has(k) ? MemBackend._size(k, this._m.get(k)) : 0;
      delta += nv - ov;
    }
    if (this._bytes + delta > this._cap) throw new LineTreeQuotaError(this._bytes + delta, this._cap);
    for (const [k, v] of entries) {
      if (this._m.has(k)) this._bytes -= MemBackend._size(k, this._m.get(k));
      this._m.set(k, v);
      this._bytes += MemBackend._size(k, v);
    }
    this._sorted = null;
  }
  async delKey(key) {
    if (this._m.has(key)) {
      this._bytes -= MemBackend._size(key, this._m.get(key));
      this._m.delete(key);
      this._sorted = null;
    }
  }
  async delSubtree(key, lo, hi) {
    await this.delKey(key);
    for (const k of this._range(lo, hi)) {
      this._bytes -= MemBackend._size(k, this._m.get(k));
      this._m.delete(k);
    }
    this._sorted = null;
  }
  async clear() {
    this._m.clear();
    this._bytes = 0;
    this._sorted = null;
  }
  async count() {
    return this._m.size;
  }
  async eachKey(lo, hi, cb) {
    for (const k of this._range(lo, hi)) cb(k);
  }
  async entries(lo, hi) {
    return this._range(lo, hi).map((k) => [k, this._m.get(k)]);
  }
  close() {}
}

class LineTree {
  constructor(backend) {
    this._be = backend;
  }

  // opts: { name, store, backend: "auto"|"idb"|"memory", memoryCap }
  // memoryCap: byte ceiling for the memory backend (OOM guard). Default 512MB.
  // Pass Infinity to disable, or your own value if you page past the tab limit.
  static async open(opts = {}) {
    const {
      name = "linetree",
      store = "nodes",
      backend = "auto",
      memoryCap = 512 * 1024 * 1024,
    } = typeof opts === "string" ? { name: opts } : opts;

    const wantIDB = backend === "idb" || (backend === "auto" && LineTree.idbAvailable());
    if (backend === "idb" && !LineTree.idbAvailable()) throw new Error("IndexedDB not available");
    return new LineTree(wantIDB ? await IDBBackend.open(name, store) : new MemBackend(memoryCap));
  }

  static idbAvailable() {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  }

  /** string | string[] → canonical "\n"-joined key */
  static toPath(path) {
    let segs;
    if (Array.isArray(path)) {
      segs = [];
      for (const s of path) {
        if (typeof s !== "string") throw new TypeError("segment must be a string");
        if (s.includes(SEP)) throw new Error("segment must not contain a newline");
        if (s.length) segs.push(s);
      }
    } else if (typeof path === "string") {
      segs = path.split(SEP).filter(Boolean);
    } else {
      throw new TypeError("path must be a string or array of segments");
    }
    return segs.join(SEP);
  }

  async set(path, data) {
    const key = LineTree.toPath(path);
    if (!key) throw new Error("cannot write to empty path");
    if (data === undefined) throw new TypeError("data must not be undefined");
    await this._be.putMany([[key, data]]);
    return this;
  }

  async setMany(pairs) {
    const entries = [];
    for (const [path, data] of pairs) {
      const key = LineTree.toPath(path);
      if (!key) throw new Error("cannot write to empty path");
      if (data === undefined) throw new TypeError("data must not be undefined");
      entries.push([key, data]);
    }
    await this._be.putMany(entries);
    return this;
  }

  async get(path) {
    return this._be.get(LineTree.toPath(path));
  }

  async has(path) {
    return this._be.hasKey(LineTree.toPath(path));
  }

  async exists(path) {
    if (await this.has(path)) return true;
    const p = LineTree.toPath(path);
    if (!p) return (await this._be.count()) > 0;
    return (await this._be.firstKey(p + SEP, p + SEP + HI)) !== undefined;
  }

  async clearData(path) {
    await this._be.delKey(LineTree.toPath(path));
    return this;
  }

  async clear() {
    await this._be.clear();
    return this;
  }

  async delete(path) {
    const p = LineTree.toPath(path);
    if (!p) return this.clear();
    await this._be.delSubtree(p, p + SEP, p + SEP + HI);
    return this;
  }

  async children(path) {
    const p = LineTree.toPath(path);
    const prefix = p ? p + SEP : "";
    const seen = new Set();
    await this._be.eachKey(prefix || null, prefix ? prefix + HI : null, (key) => {
      const rest = key.slice(prefix.length);
      const i = rest.indexOf(SEP);
      seen.add(i === -1 ? rest : rest.slice(0, i));
    });
    return [...seen];
  }

  async keys(path = "") {
    const p = LineTree.toPath(path);
    const out = [];
    await this._be.eachKey(p || null, p ? p + HI : null, (key) => out.push(key));
    return out;
  }

  async entries(path = "", hiOverride = null) {
    const p = LineTree.toPath(path);
    const lo = p || null;
    const hi = hiOverride != null ? hiOverride : (p ? p + HI : null);
    return this._be.entries(lo, hi);
  }

  async count() {
    return this._be.count();
  }

  async eachPair(cb) {
    for (const [k, v] of await this._be.entries(null, null)) await cb(k, v);
  }

  close() {
    if (this._be && typeof this._be.close === "function") this._be.close();
  }

  get backend() {
    return this._be instanceof IDBBackend ? "idb" : "memory";
  }
}

if (typeof module !== "undefined" && module.exports)
  module.exports = { LineTree, LineTreeQuotaError, SEP };
if (typeof window !== "undefined") {
  window.LineTree = LineTree;
  window.LineTreeQuotaError = LineTreeQuotaError;
}
  if (window.LT && LT.registerSource) LT.registerSource("linetree.js", __lt_linetree);
})();
