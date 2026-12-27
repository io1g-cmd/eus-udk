// core/local.js — device-local durable store (need queue, KV); never signed or synced.
(function __lt_core_local(){
  const { U } = window.LT;
  const MAX_NEED_HASHES = 4096;
  const HASH_RE = /^[0-9a-f]{64}$/i;
  const STORE = "local";
  const NEED_ROOT = "need";
  const HASH_ROOT = "hash";
  const KV_ROOT = "kv";

  function _pathSegs(path) {
    const p = typeof path === "string" ? path : String(path || "");
    const segs = p.split("\n").filter(Boolean);
    if (!segs.length) throw new Error("path required");
    return segs;
  }

  function _normHash(hash) {
    const h = String(hash || "").toLowerCase();
    if (!HASH_RE.test(h)) throw new Error("bad hash");
    return h;
  }

  function _needKey(path) {
    return [NEED_ROOT, ..._pathSegs(path)];
  }

  function _hashKey(hash) {
    return [HASH_ROOT, _normHash(hash)];
  }

  function _kvKey(key) {
    const p = LineTree.toPath(key);
    if (!p) throw new Error("key required");
    return [KV_ROOT, ...p.split("\n").filter(Boolean)];
  }

  function _readNeed(rec, fallbackPath) {
    try {
      if (!rec || typeof rec !== "object") return null;
      const path = typeof rec.path === "string" && rec.path ? rec.path : fallbackPath;
      if (!path) return null;
      return { path, subtree: !!rec.subtree, ts: Number(rec.ts) || 0 };
    } catch { return null; }
  }

  function _readHash(rec) {
    try {
      if (!rec || typeof rec !== "object") return null;
      const hash = typeof rec.hash === "string" ? rec.hash.toLowerCase() : "";
      if (!HASH_RE.test(hash)) return null;
      const path = typeof rec.path === "string" && rec.path ? rec.path : "";
      if (!path) return null;
      return { hash, path, subtree: !!rec.subtree, ts: Number(rec.ts) || 0 };
    } catch { return null; }
  }

  class Local {
    constructor(tree) { this.tree = tree; }

    static async open(name = "lt-local") {
      return new Local(await LineTree.open({ name, store: STORE }));
    }

    static dbName(pubHex) {
      if (!pubHex || typeof pubHex !== "string") throw new Error("pubHex required");
      return "lt-local-" + pubHex.slice(0, 16);
    }

    async needPaths() {
      const out = [];
      const root = LineTree.toPath([NEED_ROOT]);
      for (const key of await this.tree.keys([NEED_ROOT])) {
        if (key === root) continue;
        const fallbackPath = key.startsWith(root + "\n") ? key.slice(root.length + 1) : "";
        const item = _readNeed(await this.tree.get(key.split("\n")), fallbackPath);
        if (item) out.push(item);
      }
      return out;
    }

    async addNeedPath(path, subtree) {
      const segs = _pathSegs(path);
      const key = [NEED_ROOT, ...segs];
      const p = segs.join("\n");
      const existing = await this.tree.get(key);
      let ts = U.now();
      if (existing && typeof existing === "object" && existing.ts != null)
        ts = Number(existing.ts) || ts;
      await this.tree.set(key, { path: p, subtree: !!subtree, ts });
    }

    async dropNeedPath(path) {
      const key = _needKey(path);
      const had = await this.tree.has(key);
      await this.tree.clearData(key);
      return had;
    }

    async needHashes() {
      const out = [];
      for (const h of await this.tree.children([HASH_ROOT])) {
        const item = _readHash(await this.tree.get([HASH_ROOT, h]));
        if (item) out.push(item);
      }
      return out;
    }

    async addNeedHash(hash, path, subtree) {
      const h = _normHash(hash);
      const p = _pathSegs(path).join("\n");
      const key = _hashKey(h);
      const existing = await this.tree.get(key);
      let ts = U.now();
      if (existing && typeof existing === "object" && existing.ts != null) {
        ts = Number(existing.ts) || ts;
      } else {
        await this._evictHashesIfNeeded();
      }
      await this.tree.set(key, { hash: h, path: p, subtree: !!subtree, ts });
    }

    async dropNeedHash(hash) {
      const key = _hashKey(hash);
      const had = await this.tree.has(key);
      await this.tree.clearData(key);
      return had;
    }

    async clearNeedHashes() {
      await this.tree.delete([HASH_ROOT]);
    }

    async get(key) {
      return await this.tree.get(_kvKey(key));
    }

    async set(key, value) {
      if (value === undefined) throw new Error("value required");
      await this.tree.set(_kvKey(key), value);
    }

    async del(key) {
      const k = _kvKey(key);
      const had = await this.tree.has(k);
      await this.tree.clearData(k);
      return had;
    }

    async keys(prefix) {
      const segs = prefix ? LineTree.toPath(prefix).split("\n").filter(Boolean) : [];
      const base = LineTree.toPath([KV_ROOT, ...segs]);
      const root = LineTree.toPath([KV_ROOT]);
      const out = [];
      for (const key of await this.tree.keys([KV_ROOT, ...segs])) {
        if (key === base || key === root) continue;
        if (!key.startsWith(root + "\n")) continue;
        out.push(key.slice(root.length + 1));
      }
      return out;
    }

    async _evictHashesIfNeeded() {
      const kids = await this.tree.children([HASH_ROOT]);
      if (kids.length < MAX_NEED_HASHES) return;
      const items = [];
      for (const h of kids) {
        const item = _readHash(await this.tree.get([HASH_ROOT, h]));
        items.push(item || { hash: h, ts: 0 });
      }
      items.sort((a, b) => a.ts - b.ts);
      const drop = kids.length - MAX_NEED_HASHES + 1;
      for (let i = 0; i < drop; i++) await this.tree.clearData(_hashKey(items[i].hash));
    }
  }

  window.LT = Object.assign(window.LT || {}, { Local });
  if (window.LT && LT.registerSource) LT.registerSource("core/local.js", __lt_core_local);
})();
