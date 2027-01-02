// core/restore.js — lockout seals this identity's IDB under the seed (AES-GCM).
// Runtime stays plaintext. PIN is optional vault wrap of the seed, not the seal.
(function __lt_core_restore(){
  const { U } = window.LT;
  const ROSTER = "lt-local-ids";
  const BATCH = 256 * 1024;
  const BYTES_PER_MS = 12e3;

  function suffixOf(id) { return String((id && id.pubHex) || "").slice(0, 16); }
  // The need queue names paths this identity is hunting for, which is as telling as the
  // claims themselves — lockout has to swallow it too, not just claims and blobs.
  function names(sfx) {
    return {
      claims: "lt-claims-" + sfx, blobs: "lt-blobs-" + sfx,
      local: window.LT.Local.dbName(sfx), lock: "lt-lock-" + sfx,
    };
  }
  function sizeOf(v) {
    if (v == null) return 0;
    if (typeof v === "string") return v.length * 2;
    if (v.byteLength != null) return v.byteLength;
    try { return JSON.stringify(v).length * 2; } catch { return 8; }
  }
  function packVal(v) {
    if (v instanceof ArrayBuffer) v = new Uint8Array(v);
    if (v instanceof Uint8Array) return { t: "b", d: U.b64(v) };
    if (typeof v === "string") return { t: "s", d: v };
    return { t: "j", d: v };
  }
  function unpackVal(p) {
    if (!p || !p.t) return p;
    if (p.t === "b") return U.unb64(p.d);
    if (p.t === "s") return p.d;
    return p.d;
  }
  function estimateMs(records, bytes) {
    return Math.max(800, Math.round(records * 4 + bytes / BYTES_PER_MS + 450));
  }
  function loadRoster() {
    try { return JSON.parse(localStorage.getItem(ROSTER) || "[]") || []; } catch { return []; }
  }
  function saveRoster(rows) {
    try { localStorage.setItem(ROSTER, JSON.stringify(rows)); } catch {}
  }
  function touch(identity, extra) {
    const suffix = suffixOf(identity);
    if (!suffix) return;
    const rows = loadRoster();
    const i = rows.findIndex((r) => r.suffix === suffix);
    const row = Object.assign({ suffix, pub: identity.pubHex, tid: identity.traceid, ts: U.now(), locked: false }, i >= 0 ? rows[i] : {}, extra || {});
    const tids = new Set(Array.isArray(row.tids) ? row.tids : (row.tid ? [row.tid] : []));
    if (identity.traceid) tids.add(identity.traceid);
    row.tids = [...tids];
    row.tid = identity.traceid;
    row.pub = identity.pubHex;
    row.ts = U.now();
    if (i >= 0) rows[i] = row; else rows.push(row);
    saveRoster(rows);
    return row;
  }
  function roster() { return loadRoster().slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)); }
  async function packages() {
    const by = new Map();
    for (const r of roster()) by.set(r.suffix, Object.assign({}, r, { vault: !!r.vault }));
    if (window.LT.Vault && LT.Vault.list) {
      for (const v of await LT.Vault.list()) {
        const cur = by.get(v.suffix) || { suffix: v.suffix, tids: [] };
        cur.vault = !!v.vault;
        cur.tid = cur.tid || v.tid;
        cur.pub = cur.pub || v.pub;
        cur.seen = Math.max(Number(cur.seen) || 0, Number(v.seen) || 0);
        const tids = new Set(cur.tids || []);
        if (v.tid) tids.add(v.tid);
        cur.tids = [...tids];
        by.set(v.suffix, cur);
      }
    }
    const rows = [...by.values()].sort((a, b) => (b.seen || b.ts || 0) - (a.seen || a.ts || 0) || String(a.suffix).localeCompare(String(b.suffix)));
    await Promise.all(rows.map(async (p) => { p.locked = await locked(p.suffix); }));
    return rows;
  }
  function label(row) {
    const tid = row.tid || (row.tids && row.tids[0]) || "";
    return (tid || "identity") + " · " + String(row.suffix || "").slice(0, 8);
  }
  function flags(row) {
    const a = [];
    if (row && row.locked) a.push("sealed");
    a.push(row && row.vault ? "PIN" : "answers");
    return a;
  }
  function caption(row, opts) {
    opts = opts || {};
    let s = label(row);
    const f = flags(row);
    if (f.length) s += " · " + f.join(" · ");
    if (opts.now && row && opts.now === row.suffix) s += " · now";
    return s;
  }
  function fillSelect(sel, rows, opts) {
    if (!sel) return rows || [];
    opts = opts || {};
    const empty = !sel.options.length;
    const keep = sel.value;
    sel.innerHTML = "";
    for (const p of rows || []) {
      const o = document.createElement("option");
      o.value = p.suffix;
      o.textContent = caption(p, opts);
      sel.appendChild(o);
    }
    if (opts.newRow) {
      const neu = document.createElement("option");
      neu.value = "";
      neu.textContent = "New...";
      sel.appendChild(neu);
    }
    if (opts.select) sel.value = opts.select;
    else if (!empty && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
    else if (rows && rows[0]) sel.value = rows[0].suffix;
    return rows || [];
  }
  async function paintSelect(sel, opts) {
    const rows = await packages();
    return fillSelect(sel, rows, opts);
  }

  function idbDelete(name) {
    if (typeof indexedDB === "undefined") return Promise.resolve();
    return new Promise((res) => {
      let done = false;
      const fin = () => { if (done) return; done = true; res(); };
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = fin;
      r.onerror = fin;
      r.onblocked = () => {};
      setTimeout(fin, 2000);
    });
  }
  function lockDb(sfx) {
    return new Promise((res, rej) => {
      const req = indexedDB.open(names(sfx).lock, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("c");
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  function idbGet(db, k) {
    return new Promise((res, rej) => {
      const r = db.transaction("c", "readonly").objectStore("c").get(k);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  function idbPut(db, k, v) {
    return new Promise((res, rej) => {
      const tx = db.transaction("c", "readwrite"); tx.objectStore("c").put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }

  async function importAes(raw) {
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  async function dekOf(identity) {
    const seed = identity && identity.seed;
    if (!seed || !seed.length) throw new Error("need identity");
    const raw = await U.sha256(U.concat(seed, U.utf8("\nlt-lock")));
    try { return await importAes(raw); }
    finally { raw.fill(0); }
  }

  async function openTrees(sfx) {
    const n = names(sfx);
    return {
      claims: await LineTree.open({ name: n.claims, store: "claims" }),
      blobs: await LineTree.open({ name: n.blobs, store: "blobs" }),
      local: await LineTree.open({ name: n.local, store: "local" }),
    };
  }
  function sealedTrees(t) {
    return [["claims", t.claims], ["blobs", t.blobs], ["local", t.local]];
  }
  function closeTrees(t) {
    for (const [, tree] of sealedTrees(t)) { try { if (tree) tree.close(); } catch {} }
  }

  async function measure(trees) {
    let records = 0, bytes = 0;
    for (const tree of trees) {
      await tree.eachPair((k, v) => { records++; bytes += String(k).length * 2 + sizeOf(v); });
    }
    return { records, bytes, ms: estimateMs(records, bytes) };
  }

  async function estimate(identity) {
    const sfx = suffixOf(identity);
    const t = await openTrees(sfx);
    try { return Object.assign({ suffix: sfx }, await measure(sealedTrees(t).map(([, tree]) => tree))); }
    finally { closeTrees(t); }
  }

  async function dbExists(name) {
    if (typeof indexedDB === "undefined" || !indexedDB.databases) return undefined;
    try {
      const all = await indexedDB.databases();
      return all.some((d) => d.name === name);
    } catch { return undefined; }
  }
  async function probeLock(sfx) {
    if (typeof indexedDB === "undefined") return { meta: null, spawned: false, db: null };
    const n = names(sfx).lock;
    const exists = await dbExists(n);
    if (exists === false) return { meta: null, spawned: false, db: null };
    const db = await lockDb(sfx);
    let meta = null;
    try { meta = await idbGet(db, "_meta"); } catch {}
    return { meta: meta || null, spawned: exists !== true && !meta, db };
  }
  async function closeProbe(sfx, p) {
    try { if (p && p.db) p.db.close(); } catch {}
    if (p && p.spawned) await idbDelete(names(sfx).lock);
  }
  async function locked(sfx) {
    const p = await probeLock(sfx);
    try {
      return !!(p.meta && p.meta.n && !p.meta.pending);
    } finally {
      await closeProbe(sfx, p);
    }
  }
  async function proveSeal(identity) {
    const sfx = suffixOf(identity);
    const p = await probeLock(sfx);
    try {
      if (!p.meta || !p.meta.n || p.meta.pending) throw new Error("no sealed store");
      if (p.meta.wrap) throw new Error("obsolete seal");
      if (p.meta.pub && p.meta.pub !== identity.pubHex) throw new Error("lock is for another identity");
      const dek = await dekOf(identity);
      const chunk = await idbGet(p.db, "0");
      const bytes = window.LT.Vault.bytes;
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(chunk.iv) }, dek, bytes(chunk.ct));
    } finally {
      await closeProbe(sfx, p);
    }
  }
  async function prepareForOpen(identity) {
    const sfx = suffixOf(identity);
    if (!sfx) throw new Error("need identity");
    const p = await probeLock(sfx);
    try {
      if (p.meta && p.meta.pub && p.meta.pub !== identity.pubHex) throw new Error("lock is for another identity");
      if (p.meta && p.meta.pending) {
        try { p.db.close(); } catch {}
        p.db = null;
        await idbDelete(names(sfx).lock);
        touch(identity, { locked: false });
        return { sealed: false };
      }
      return { sealed: !!(p.meta && p.meta.n) };
    } finally {
      await closeProbe(sfx, p);
    }
  }

  function checkAbort(signal) {
    if (signal && signal.aborted) throw new Error("abandoned");
  }

  async function seal(identity, opts = {}) {
    const sfx = suffixOf(identity);
    if (!sfx) throw new Error("need identity");
    const prior = await probeLock(sfx);
    try {
      if (prior.meta && prior.meta.n && !prior.meta.pending) throw new Error("already sealed");
    } finally {
      await closeProbe(sfx, prior);
    }
    if (prior.meta && prior.meta.pending) await idbDelete(names(sfx).lock);
    const onProgress = opts.onProgress || (() => {});
    const signal = opts.signal;
    const t = opts.trees || await openTrees(sfx);
    let lock = null;
    try {
      onProgress({ phase: "derive", done: 0, total: 1, label: "derive" });
      const dek = await dekOf(identity);
      lock = opts.lockDb || await lockDb(sfx);
      await idbPut(lock, "_meta", {
        v: 2, pending: true, pub: identity.pubHex, tid: identity.traceid, n: 0, records: 0, bytes: 0,
      });
      let n = 0, records = 0, bytes = 0, batch = [], batchBytes = 0;
      const flush = async () => {
        if (!batch.length) return;
        checkAbort(signal);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = U.utf8(JSON.stringify(batch));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dek, plain));
        await idbPut(lock, String(n++), { iv, ct });
        batch = []; batchBytes = 0;
        onProgress({ phase: "seal", done: records, total: records, bytes, chunks: n, label: "seal" });
        await U.sleep(0);
      };
      for (const [name, tree] of sealedTrees(t)) {
        await tree.eachPair(async (k, v) => {
          checkAbort(signal);
          const rec = { store: name, k, v: packVal(v) };
          batch.push(rec);
          const sz = sizeOf(v) + String(k).length * 2;
          batchBytes += sz; records++; bytes += sz;
          if (batchBytes >= BATCH) await flush();
        });
      }
      await flush();
      await idbPut(lock, "_meta", {
        v: 3, pending: false, pub: identity.pubHex, tid: identity.traceid, n, records, bytes,
      });
      for (const [, tree] of sealedTrees(t)) await tree.clear();
      touch(identity, { locked: true, bytes, records });
      onProgress({ phase: "done", done: records, total: records, bytes, chunks: n, label: "sealed" });
      return { records, bytes, chunks: n };
    } catch (e) {
      if (String(e.message || e) === "abandoned") {
        if (!opts.lockDb) {
          try { if (lock) lock.close(); } catch {}
          await idbDelete(names(sfx).lock);
        }
      }
      throw e;
    } finally {
      try { if (lock && !opts.lockDb) lock.close(); } catch {}
      if (!opts.trees) closeTrees(t);
    }
  }

  async function thaw(identity, opts = {}) {
    const sfx = suffixOf(identity);
    if (!sfx) throw new Error("need identity");
    if (!opts.lockDb) {
      const p = await probeLock(sfx);
      try {
        if (!p.meta || !p.meta.n || p.meta.pending) throw new Error("no sealed store");
        if (p.meta.wrap) throw new Error("obsolete seal");
        if (p.meta.pub && p.meta.pub !== identity.pubHex) throw new Error("lock is for another identity");
      } finally {
        await closeProbe(sfx, p);
      }
    }
    const onProgress = opts.onProgress || (() => {});
    const signal = opts.signal;
    const t = opts.trees || await openTrees(sfx);
    const lock = opts.lockDb || await lockDb(sfx);
    try {
      const meta = await idbGet(lock, "_meta");
      if (!meta || !meta.n || meta.pending) throw new Error("no sealed store");
      if (meta.wrap) throw new Error("obsolete seal");
      if (meta.pub && meta.pub !== identity.pubHex) throw new Error("lock is for another identity");
      onProgress({ phase: "derive", done: 0, total: meta.records || meta.n, label: "derive" });
      const dek = await dekOf(identity);
      let records = 0;
      const bytes = window.LT.Vault.bytes;
      for (let i = 0; i < meta.n; i++) {
        checkAbort(signal);
        const chunk = await idbGet(lock, String(i));
        const plain = JSON.parse(U.text(new Uint8Array(
          await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(chunk.iv) }, dek, bytes(chunk.ct))
        )));
        for (const rec of plain) {
          const tree = t[rec.store];
          if (!tree) throw new Error("sealed record for unknown store: " + rec.store);
          await tree._be.putMany([[rec.k, unpackVal(rec.v)]]);
          records++;
        }
        onProgress({ phase: "thaw", done: records, total: meta.records || records, bytes: meta.bytes, chunks: i + 1, label: "thaw" });
        await U.sleep(0);
      }
      if (!opts.lockDb) {
        try { lock.close(); } catch {}
        await idbDelete(names(sfx).lock);
      }
      touch(identity, { locked: false });
      onProgress({ phase: "done", done: records, total: records, bytes: meta.bytes, label: "open" });
      return { records, bytes: meta.bytes };
    } finally {
      if (!opts.trees) closeTrees(t);
    }
  }

  async function drop(sfx) {
    const n = names(sfx);
    await idbDelete(n.claims);
    await idbDelete(n.blobs);
    await idbDelete(n.local);
    await idbDelete(n.lock);
    saveRoster(loadRoster().filter((r) => r.suffix !== sfx));
    if (window.LT.Vault) await LT.Vault.clear(sfx);
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function fmtMs(ms) {
    ms = Number(ms) || 0;
    if (ms < 1000) return "<1s";
    if (ms < 60000) return Math.ceil(ms / 1000) + "s";
    return Math.ceil(ms / 60000) + "m";
  }

  function ensureStyle() {
    if (typeof document === "undefined" || document.getElementById("lt-restore-style")) return;
    const s = document.createElement("style");
    s.id = "lt-restore-style";
    s.textContent = `
      .lt-rst{position:fixed;inset:0;z-index:2147483647;background:#07090c;color:#c8d0d8;font:14px ui-monospace,Consolas,monospace;display:flex;align-items:center;justify-content:center}
      .lt-rst .box{width:min(420px,90vw);display:flex;flex-direction:column;gap:18px}
      .lt-rst h1{margin:0;font:600 13px system-ui,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#6ee7ff}
      .lt-rst .sub{color:#6b7784;font:13px system-ui,sans-serif}
      .lt-rst .bar{height:2px;background:#1a222c;overflow:hidden}
      .lt-rst .bar i{display:block;height:100%;width:0;background:#6ee7ff;transition:width .2s linear}
      .lt-rst .live{display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;font-size:12px;color:#9aa5b1}
      .lt-rst .live b{display:block;color:#e8eef4;font-weight:500;margin-top:2px}
      .lt-rst .row{display:flex;gap:8px}
      .lt-rst button{flex:1;border:1px solid #24303a;background:transparent;color:#e8eef4;border-radius:8px;padding:10px 12px;cursor:pointer;font:600 13px system-ui,sans-serif}
      .lt-rst button.pri{border-color:#6ee7ff;color:#07090c;background:#6ee7ff}
      .lt-rst button:disabled{opacity:.4;cursor:default}
      .lt-rst label.chk{display:flex;gap:8px;align-items:center;color:#9aa5b1;font:13px system-ui,sans-serif;cursor:pointer}
      .lt-rst label.chk input{margin:0}
      .lt-rst .scan{height:48px;overflow:hidden;position:relative}
      .lt-rst .scan::after{content:"";position:absolute;left:-20%;right:-20%;height:1px;top:50%;background:linear-gradient(90deg,transparent,#6ee7ff,transparent);animation:lt-rst-scan 1.6s linear infinite}
      @keyframes lt-rst-scan{from{transform:translateY(-18px)}to{transform:translateY(18px)}}
    `;
    document.head.appendChild(s);
  }

  function play(spec) {
    ensureStyle();
    const est = spec.estimate || { records: 0, bytes: 0, ms: 800 };
    const el = document.createElement("div");
    el.className = "lt-rst";
    el.innerHTML = `<div class="box">
      <h1>Restore</h1>
      <div class="sub"></div>
      <div class="scan"></div>
      <div class="bar"><i></i></div>
      <div class="live">
        <div>records<b data-k="rec">—</b></div>
        <div>bytes<b data-k="bytes">—</b></div>
        <div>elapsed<b data-k="el">—</b></div>
        <div>eta<b data-k="eta">—</b></div>
      </div>
      <label class="chk"><input type="checkbox" data-a="now"> Start immediately</label>
      <div class="row">
        <button type="button" data-a="x">Abandon</button>
        <button type="button" class="pri" data-a="go">Start</button>
      </div>
    </div>`;
    (document.body || document.documentElement).appendChild(el);
    const sub = el.querySelector(".sub");
    const bar = el.querySelector(".bar i");
    const go = el.querySelector('[data-a="go"]');
    const x = el.querySelector('[data-a="x"]');
    const now = el.querySelector('[data-a="now"]');
    const NOW = "lt-rst-now";
    now.checked = (() => { try { return localStorage.getItem(NOW) === "1"; } catch { return false; } })();
    now.onchange = () => { try { localStorage.setItem(NOW, now.checked ? "1" : "0"); } catch {} };
    sub.textContent = (spec.title || "Seal") + " · ~" + fmtMs(est.ms) + " · " + fmtBytes(est.bytes) + " · " + (est.records || 0);
    el.querySelector('[data-k="rec"]').textContent = String(est.records || 0);
    el.querySelector('[data-k="bytes"]').textContent = fmtBytes(est.bytes);
    el.querySelector('[data-k="eta"]').textContent = fmtMs(est.ms);
    const ac = new AbortController();
    const t0 = { t: 0 };
    const setLive = (p) => {
      const elapsed = t0.t ? U.now() - t0.t : 0;
      const total = p.total || est.records || 1;
      const pct = Math.min(100, Math.round(100 * (p.done || 0) / total));
      bar.style.width = pct + "%";
      el.querySelector('[data-k="rec"]').textContent = (p.done || 0) + " / " + total;
      if (p.bytes != null) el.querySelector('[data-k="bytes"]').textContent = fmtBytes(p.bytes);
      el.querySelector('[data-k="el"]').textContent = fmtMs(elapsed);
      const left = p.done ? elapsed * (total - p.done) / p.done : est.ms;
      el.querySelector('[data-k="eta"]').textContent = fmtMs(left);
      if (p.label) sub.textContent = (spec.title || "") + " · " + p.label;
    };
    return new Promise((resolve) => {
      let running = false;
      const finish = (ok) => { try { el.remove(); } catch {} resolve(ok); };
      x.onclick = () => {
        ac.abort();
        if (!running) finish(false);
      };
      go.onclick = async () => {
        if (running) return;
        running = true;
        go.disabled = true;
        now.disabled = true;
        if (spec.holdAbandon) x.disabled = true;
        t0.t = U.now();
        sub.textContent = spec.title || "Restore";
        try {
          await spec.work(setLive, ac.signal);
          finish(true);
        } catch (e) {
          if (String(e.message || e) === "abandoned") finish(false);
          else {
            sub.textContent = String(e.message || e);
            go.disabled = false;
            now.disabled = false;
            running = false;
          }
        }
      };
      if (now.checked) go.click();
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Restore: {
      suffix: suffixOf, names, estimateMs, estimate, seal, thaw, drop, locked, proveSeal, prepareForOpen, touch, roster,
      packVal, unpackVal, fmtBytes, fmtMs, play, packages, label, caption, flags, fillSelect, paintSelect,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/restore.js", __lt_core_restore);
})();
