// core/carry.js — carrier-adapter registry: publish/fetch bytes via url or peer kinds.
(function __lt_core_carry(){
  const { U } = window.LT;
  const MAX_ENTRIES = 8;
  const MAX_PUSH_CONCURRENT = 3;
  const LANE_BACKOFF_BASE_MS = 5000;
  const LANE_BACKOFF_CAP_MS = 3600000;

  const _adapters = new Map();
  const _laneStanddown = new Map(); // lane key → { fails, until }
  const RAW_BLOCK = 1 << 20;
  const B32 = "abcdefghijklmnopqrstuvwxyz234567";

  function v4Blocked(a, b, c, d) {
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
    return false;
  }

  function parseV4Octets(raw) {
    const h = String(raw || "").toLowerCase();
    if (/^\d+$/.test(h)) {
      const n = Number(h);
      if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) return null;
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
    if (/^0x[0-9a-f]+$/i.test(h)) {
      const n = parseInt(h, 16);
      if (n < 0 || n > 0xffffffff) return null;
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
    if (/^0[0-7]+$/.test(h) && h.length > 1) {
      const n = parseInt(h, 8);
      if (n < 0 || n > 0xffffffff) return null;
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
    if (/^(\d{1,3})(\.\d{1,3}){0,3}$/.test(h)) {
      const parts = h.split(".").map(Number);
      if (parts.some((p) => p > 255)) return null;
      if (parts.length === 4) return parts;
      if (parts.length === 3) return [parts[0], parts[1], 0, parts[2]];
      if (parts.length === 2) return [parts[0], 0, 0, parts[1]];
      if (parts.length === 1) return [parts[0], 0, 0, 0];
    }
    return null;
  }

  function blockedHost(host) {
    let h = String(host || "").toLowerCase();
    if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
    if (!h || h === "localhost" || h.endsWith(".localhost")) return true;
    // IPv6 rules must not touch bare hostnames: fdroid.org is not fd00::/8.
    if (h.includes(":")) {
      const mapped = h.match(/^::ffff:(.+)$/i);
      if (mapped) {
        const v4 = parseV4Octets(mapped[1]);
        if (v4) return v4Blocked(v4[0], v4[1], v4[2], v4[3]);
        const pair = mapped[1].match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
        if (pair) {
          const n = (parseInt(pair[1], 16) << 16) | parseInt(pair[2], 16);
          return v4Blocked((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
        }
      }
      return h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd");
    }
    const v4 = parseV4Octets(h);
    if (v4) return v4Blocked(v4[0], v4[1], v4[2], v4[3]);
    return false;
  }

  function httpsOrigin(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      if (u.protocol !== "https:") return null;
      return u.origin;
    } catch { return null; }
  }

  function entryLaneHostMatch(entry, lane) {
    if (!entry || !lane || entry.kind !== lane.kind || entry.kind !== "http") return false;
    const entryOrigin = httpsOrigin(entry.ref);
    const baseOrigin = httpsOrigin(lane.at && lane.at.base);
    return !!(entryOrigin && baseOrigin && entryOrigin === baseOrigin);
  }

  /**
   * The hash in the claim is what admits the bytes, so where they came from does not need to
   * be on a list — only somewhere the browser has no business reaching on my behalf. There was
   * once a cross-kind allowlist built out of every lane's endpoint fields; it turned "this is
   * my gateway" into a firewall against unrelated kinds, so naming one gateway silently
   * refused every other host. An endpoint I typed is a lane's own business, never a rule
   * imposed on the lanes beside it.
   */
  function mayFetchUrl(u) {
    try {
      const url = new URL(String(u || ""));
      if (url.protocol !== "https:") return false;
      return !blockedHost(url.hostname.toLowerCase());
    } catch { return false; }
  }

  function isCarryExcludedPath(path) {
    const segs = Array.isArray(path) ? path.filter(Boolean) : String(path || "").split("\n").filter(Boolean);
    return segs.some((s) => String(s).startsWith("."));
  }

  async function carryGate(trust, path, pubHex) {
    if (!trust || !pubHex || pubHex !== trust.id?.pubHex) return null;
    if (isCarryExcludedPath(path)) return null;
    const segs = Array.isArray(path) ? path.filter(Boolean) : String(path || "").split("\n").filter(Boolean);
    const pt = await trust.pathTagsFor(segs);
    if (!pt || pt.cut || !pt.collapsed) return null;
    const c = pt.collapsed;
    if (LT.isEveryone(c.tag)) return "plaintext";
    if (LT.isThreadTag(c.tag)) return null;
    if (c.tag === "friend") return null;
    const dir = c.dir || LT.xferDir(c.mode);
    if (dir === "E" || dir === "S") return "sealed";
    return null;
  }

  /**
   * A source is a standard address: https://… → http, ipfs://CID → ipfs, anything else keeps its
   * scheme as the kind (magnet:, bt2:, …). A device that cannot speak a kind still keeps and
   * forwards the entry — it travels inside the signed meta — and fetches the day a carrier for it
   * shows up. Where bytes came from never matters: the claim's hash admits them.
   */
  function fromUri(uri) {
    const s = String(uri || "").trim();
    const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
    if (!m || s.length > 2048) return null;
    const scheme = m[1].toLowerCase();
    if (scheme === "https") return { kind: "http", ref: s };
    if (scheme === "ipfs") {
      const ref = s.replace(/^ipfs:\/*/i, "").split(/[?#]/)[0];
      return ref ? { kind: "ipfs", ref } : null;
    }
    const kind = scheme.replace(/[^a-z0-9]/g, "");
    return kind ? { kind, ref: s } : null;
  }
  function normForeign(raw) {
    const kind = String(raw && raw.kind || "").toLowerCase();
    const ref = String(raw && raw.ref || "").trim();
    if (!/^[a-z][a-z0-9]{0,15}$/.test(kind) || !ref || ref.length > 2048) return null;
    const eo = _normExpOnce(raw);
    if (!eo) return null;
    const out = { id: entryId({ kind, ref }), kind, ref };
    if (eo.exp > 0) out.exp = eo.exp;
    if (eo.once) out.once = true;
    return out;
  }

  /**
   * The host (nwjs, iOS, a Linux box) may speak kinds the page cannot. It lists them under
   * capability "carry" and answers carry.fetch {kind, ref, hash, size} → {b64}; the
   * bytes are checked against the hash here, so a host carrier is trusted with nothing.
   */
  async function attachHost(native) {
    if (!native || typeof native.invoke !== "function") return [];
    const info = await native.invoke("info").catch(() => null);
    if (!info || !Array.isArray(info.capabilities) || !info.capabilities.includes("carry")) return [];
    const list = await native.invoke("carry.kinds").catch(() => []);
    const added = [];
    for (const k of Array.isArray(list) ? list : []) {
      const kind = String(k && k.kind || "").toLowerCase();
      if (!kind || _adapters.has(kind)) continue;
      define({
        kind, cls: "native", what: String(k.what || "through this device's host"),
        maxBytes: Number(k.maxBytes) || (4 << 30), timeoutMs: Number(k.timeoutMs) || 3600000,
        normalize: (raw) => (raw && String(raw.kind).toLowerCase() === kind ? normForeign(raw) : null),
        async fetch(entry, o) {
          const r = await native.invoke("carry.fetch", { kind, ref: entry.ref, hash: o.hash, size: o.size });
          if (!r || !r.b64) return fetchFail(r && r.reason || "missing", false);
          return { ok: true, bytes: U.unb64(r.b64) };
        },
      });
      added.push(kind);
    }
    return added;
  }

  function define(spec) {
    if (!spec || typeof spec !== "object") throw new Error("bad spec");
    const kind = String(spec.kind || "").toLowerCase();
    if (!kind || !/^[a-z][a-z0-9]{0,15}$/.test(kind)) throw new Error("bad kind");
    if (_adapters.has(kind)) throw new Error("duplicate kind");
    const cls = String(spec.cls || "");
    if (cls !== "url" && cls !== "peer" && cls !== "native") throw new Error("bad cls");
    if (cls === "native" && typeof spec.fetch !== "function") throw new Error("native carrier needs fetch");
    if (typeof spec.normalize !== "function") throw new Error("missing normalize");
    if (cls === "url") {
      const refKind = String(spec.ref || "");
      if (refKind !== "url" && refKind !== "key") throw new Error("bad ref");
      if (!Number.isFinite(spec.maxBytes) || spec.maxBytes < 1) throw new Error("missing maxBytes");
      if (!Number.isFinite(spec.timeoutMs) || spec.timeoutMs < 1) throw new Error("missing timeoutMs");
    }
    const reusable = spec.reusable !== false;
    // What this carrier needs before it can reach anything. Settings renders these, so a
    // carrier arrives with its own form instead of a blank JSON box nobody can fill in.
    const at = (Array.isArray(spec.at) ? spec.at : []).map((f) => Object.freeze({
      k: String(f.k), label: String(f.label || f.k),
      // A credential is the one endpoint field that must not sit on screen in clear text.
      type: f.type === "select" ? "select" : f.type === "secret" ? "secret" : "text",
      options: Array.isArray(f.options) ? f.options.slice() : null,
      hint: String(f.hint || ""),
    }));
    _adapters.set(kind, Object.freeze({
      kind, cls, reusable,
      ref: cls === "url" ? String(spec.ref) : "",
      what: String(spec.what || ""),
      at: Object.freeze(at),
      maxBytes: cls === "url" ? spec.maxBytes : 0,
      timeoutMs: cls === "url" ? spec.timeoutMs : 0,
      normalize: spec.normalize,
      push: spec.push || null,
      fetch: cls === "native" ? spec.fetch : null,
    }));
  }

  function get(kind) { return _adapters.get(String(kind || "").toLowerCase()) || null; }
  function kinds() { return [..._adapters.keys()]; }

  function entryId(entry) {
    return String(entry.kind || "") + ":" + String(entry.ref || "");
  }

  function stripAtSecrets(at) {
    if (!at || typeof at !== "object" || Array.isArray(at)) return {};
    const out = Object.assign({}, at);
    delete out.user;
    delete out.pass;
    delete out.token;
    return out;
  }

  function b32encode(bytes) {
    let bits = 0, val = 0, out = "";
    for (const b of bytes) {
      val = (val << 8) | b;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        out += B32[(val >> bits) & 31];
      }
    }
    if (bits) out += B32[(val << (5 - bits)) & 31];
    return out;
  }

  /** CIDv1 raw (0x55) + sha2-256. A single block ≤ 1 MiB needs no extra meta: the claim hash is the CID. */
  function cidOf(sha256hex) {
    const hex = String(sha256hex || "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) return "";
    const raw = new Uint8Array(36);
    raw[0] = 0x01;
    raw[1] = 0x55;
    raw[2] = 0x12;
    raw[3] = 0x20;
    for (let i = 0; i < 32; i++) raw[4 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return "b" + b32encode(raw);
  }

  function ipfsRawCid(cid) { return /^bafkrei[a-z2-7]+$/.test(String(cid || "")); }

  function ipfsRefParts(ref) {
    const s = String(ref || "").trim();
    const slash = s.indexOf("/");
    const cid = slash < 0 ? s : s.slice(0, slash);
    const path = slash < 0 ? "" : s.slice(slash + 1);
    return { cid, path };
  }

  function ipfsGateways(at) {
    const src = at || {};
    const out = [];
    const add = (g) => {
      const s = String(g || "").trim().replace(/\/$/, "");
      if (!s || out.includes(s)) return;
      try { if (new URL(s).protocol !== "https:") return; } catch { return; }
      if (!mayFetchUrl(s + "/ipfs/b")) return;
      out.push(s);
    };
    if (Array.isArray(src.gateways)) for (const g of src.gateways) add(g);
    add(src.gateway);
    return out.slice(0, 8);
  }

  function ipfsLocate(gateway, ref) {
    const parts = ipfsRefParts(ref);
    if (!parts.cid) return null;
    const raw = !parts.path && ipfsRawCid(parts.cid);
    const tail = parts.path ? "/" + parts.path.split("/").filter(Boolean).map(encodeURIComponent).join("/") : "";
    const url = gateway + "/ipfs/" + parts.cid + tail + (raw ? "?format=raw" : "");
    if (!mayFetchUrl(url)) return null;
    return { url, headers: raw ? { Accept: "application/vnd.ipld.raw" } : {} };
  }

  function _entryHost(entryOrUrl) {
    if (!entryOrUrl) return "";
    const raw = typeof entryOrUrl === "string" ? entryOrUrl : String((entryOrUrl && entryOrUrl.ref) || "");
    if (!raw) return "";
    try {
      const u = new URL(raw);
      return u.host ? u.host.toLowerCase() : "";
    } catch { return ""; }
  }

  /** Stable identity for a lane's endpoint — credentials excluded: same kind+at means same login slot.
   *  When `entryOrUrl` names a URL host, scopes standdown to that host so one 429/5xx host never
   *  silences unrelated hosts sharing the same generic http/https lane. */
  function laneKey(lane, entryOrUrl) {
    const kind = String((lane && lane.kind) || "");
    const base = kind + "|" + U.canon(stripAtSecrets(lane && lane.at));
    const host = _entryHost(entryOrUrl);
    return host ? base + "|" + host : base;
  }

  function laneIsDown(lane, entryOrUrl, opts) {
    const now = U.now();
    const base = laneKey(lane);
    const baseSt = _laneStanddown.get(base);
    if (baseSt && baseSt.until > now) return true;
    if (opts && opts.laneOnly) return false;
    if (entryOrUrl != null) {
      const st = _laneStanddown.get(laneKey(lane, entryOrUrl));
      return !!(st && st.until > now);
    }
    // No specific host requested (status/probe): true if any host under this lane is backed off
    const pre = base + "|";
    for (const [k, st] of _laneStanddown) {
      if (k.startsWith(pre) && st && st.until > now) return true;
    }
    return false;
  }

  function laneFail(lane, entryOrUrl) {
    const key = laneKey(lane, entryOrUrl);
    let st = _laneStanddown.get(key);
    if (!st) st = { fails: 0, until: 0 };
    st.fails++;
    st.until = U.now() + Math.min(LANE_BACKOFF_CAP_MS, LANE_BACKOFF_BASE_MS * Math.pow(2, st.fails - 1));
    _laneStanddown.set(key, st);
  }

  function laneSuccess(lane, entryOrUrl) {
    _laneStanddown.delete(laneKey(lane, entryOrUrl));
  }

  function laneStanddownReset() {
    _laneStanddown.clear();
  }

  function laneStatus(lanes) {
    const now = U.now();
    return (Array.isArray(lanes) ? lanes : []).map((l) => {
      const base = laneKey(l);
      let st = _laneStanddown.get(base);
      const pre = base + "|";
      for (const [k, v] of _laneStanddown) {
        if (k.startsWith(pre) && v && v.until > now && (!st || v.until > st.until)) st = v;
      }
      const downFor = st && st.until > now ? st.until - now : 0;
      return {
        kind: l.kind,
        at: stripAtSecrets(l.at),
        downFor,
        fails: st ? st.fails : 0,
      };
    });
  }

  function _normExpOnce(raw) {
    let exp = raw.exp != null ? Number(raw.exp) : 0;
    if (!Number.isFinite(exp)) exp = 0;
    if (exp > 0 && U.now() > exp) return null;
    const once = !!raw.once;
    return { exp, once };
  }

  function locate(entry, lane) {
    if (!entry || !lane) return null;
    const adapter = get(entry.kind);
    if (!adapter || adapter.cls !== "url") return null;
    const at = lane.at || {};
    if (adapter.ref === "url") {
      const url = String(entry.ref || "").trim();
      if (!url || !mayFetchUrl(url)) return null;
      const headers = {};
      const entryOrigin = httpsOrigin(url);
      const baseOrigin = httpsOrigin(at.base);
      if (entryOrigin && baseOrigin && entryOrigin === baseOrigin && at.user) {
        const pass = String(at.pass || "");
        headers.Authorization = "Basic " + btoa(String(at.user) + ":" + pass);
      }
      return { url, headers };
    }
    if (adapter.ref === "key") {
      const cid = String(entry.ref || "").trim();
      const gateway = ipfsGateways(at)[0];
      if (!gateway || !cid) return null;
      return ipfsLocate(gateway, cid);
    }
    return null;
  }

  function fetchFail(reason, lane) {
    return { ok: false, reason: String(reason || "fail"), lane: !!lane };
  }

  function httpStatusLaneFault(status) {
    const st = status | 0;
    if (st === 404 || st === 410 || st === 413) return false;
    if (st === 401 || st === 403) return true;
    return true;
  }

  const STREAM_FETCH_MIN = 512 * 1024;
  const _semState = new WeakMap(); // key object -> { active, queue }
  const _globalSem = { active: 0, queue: [] };
  let _defaultSettings = null;

  function setSettings(cfg) { _defaultSettings = cfg && typeof cfg === "object" ? Object.assign({}, cfg) : null; }
  function getSettings() { return _defaultSettings ? Object.assign({}, _defaultSettings) : null; }

  function inAllowedHours(hours, ts) {
    if (!hours || typeof hours !== "object") return true;
    const stH = Math.floor(Number(hours.start)), enH = Math.floor(Number(hours.end));
    if (!Number.isInteger(stH) || !Number.isInteger(enH) || stH < 0 || stH > 23 || enH < 0 || enH > 23) return true;
    if (stH === enH) return true;
    const h = new Date(ts || U.now()).getHours();
    return stH < enH ? (h >= stH && h < enH) : (h >= stH || h < enH);
  }

  function isMeteredLink(opts) {
    if (opts && opts.metered != null) return !!opts.metered;
    const k = opts && opts.k;
    if (k && k.port && typeof k.port._meteredDown === "function") return !!k.port._meteredDown();
    const c = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (!c) return false;
    return String(c.type || "").toLowerCase() === "cellular" || !!c.saveData;
  }

  function effectiveSettings(opts) {
    const o = opts || {};
    const kCfg = o.k && o.k.config && o.k.config.carry ? o.k.config.carry : null;
    const base = o.settings || kCfg || _defaultSettings || {};
    return {
      downCapBps: Math.max(0, Math.floor(Number(o.downCapBps != null ? o.downCapBps : base.downCapBps) || 0)),
      maxConcurrent: Math.max(1, Math.min(8, Math.floor(Number(o.maxConcurrent != null ? o.maxConcurrent : (base.maxConcurrent != null ? base.maxConcurrent : 3))) || 3)),
      sources: base.sources && typeof base.sources === "object" ? base.sources : null,
      allowedHours: base.allowedHours || null,
      metered: base.metered || "allow",
      wifiMinBytes: Number(base.wifiMinBytes) > 0 ? Math.floor(Number(base.wifiMinBytes)) : (2 << 20),
    };
  }

  function checkPolicy(kind, cfg, opts) {
    const o = opts || {};
    const lk = String(kind || "").toLowerCase();
    const cls = (lk === "ipfs" || lk === "s3ipfs") ? "ipfs" : (lk === "http" ? "http" : (lk === "rtc" || lk === "station" ? "peer" : "native"));
    if (cfg.sources && Object.prototype.hasOwnProperty.call(cfg.sources, cls) && cfg.sources[cls] === false) {
      return { ok: false, reason: "source_disabled" };
    }
    if (!o.force) {
      if (cfg.allowedHours && !inAllowedHours(cfg.allowedHours, o.now || U.now())) {
        return { ok: false, reason: "hours" };
      }
      if (isMeteredLink(o)) {
        if (cfg.metered === "pause") return { ok: false, reason: "metered" };
        if (cfg.metered === "wifi-only" && (o.size == null || o.size > cfg.wifiMinBytes)) {
          return { ok: false, reason: "metered" };
        }
      }
    }
    return { ok: true, reason: "" };
  }

  function createDownPacer(capBps) {
    const cap = Math.max(0, Math.floor(Number(capBps) || 0));
    let tokens = 0;
    let at = U.now();
    const burst = Math.min(32768, Math.max(4096, Math.floor(cap * 0.15)));
    return {
      cap,
      async consume(bytes, signal) {
        if (cap <= 0) return true;
        const n = Math.max(0, bytes | 0);
        if (!n) return true;
        const now0 = U.now();
        tokens = Math.min(burst, tokens + ((Math.max(0, now0 - at)) / 1000) * cap);
        at = now0;
        tokens -= n;
        while (tokens < 0) {
          if (signal && signal.aborted) return false;
          const waitMs = Math.max(5, Math.min(40, Math.ceil((-tokens / cap) * 1000)));
          await U.sleep(waitMs);
          const now1 = U.now();
          tokens = Math.min(burst, tokens + ((Math.max(0, now1 - at)) / 1000) * cap);
          at = now1;
        }
        return !(signal && signal.aborted);
      },
    };
  }

  function makeDownConsumer(cfg, opts) {
    const o = opts || {};
    const k = o.k;
    const explicitCap = o.downCapBps != null || (o.settings && o.settings.downCapBps != null);
    if (!explicitCap && k && k.port && typeof k.port._bwConsume === "function") {
      return async (n, signal) => {
        if (!n) return true;
        if (typeof o.onBytes === "function") o.onBytes(n);
        return k.port._bwConsume("down", n, () => !!(signal && signal.aborted));
      };
    }
    const pacer = o.pacer || (cfg.downCapBps > 0 ? createDownPacer(cfg.downCapBps) : null);
    return async (n, signal) => {
      if (!n) return true;
      if (typeof o.onBytes === "function") o.onBytes(n);
      if (k && k.port && typeof k.port._bwRecordStats === "function") k.port._bwRecordStats("down", n);
      if (!pacer) return !(signal && signal.aborted);
      return pacer.consume(n, signal);
    };
  }

  function wrapPacedReader(reader, consume, signal) {
    return {
      async read() {
        const res = await reader.read();
        if (!res.done && res.value) {
          const ok = await consume(res.value.byteLength || res.value.length || 0, signal);
          if (!ok) throw new Error("aborted");
        }
        return res;
      },
      cancel(r) { return reader.cancel(r); },
      releaseLock() { return reader.releaseLock(); },
    };
  }

  function semBucket(k) {
    if (!k) return _globalSem;
    let s = _semState.get(k);
    if (!s) { s = { active: 0, queue: [] }; _semState.set(k, s); }
    return s;
  }

  async function withConcurrency(k, limit, signal, fn) {
    const cap = Math.max(1, limit | 0);
    const s = semBucket(k);
    if (s.active >= cap) {
      await new Promise((resolve, reject) => {
        if (signal && signal.aborted) { reject(new Error("aborted")); return; }
        const waiter = { resolve, reject, onAbort: null };
        if (signal) {
          waiter.onAbort = () => {
            const idx = s.queue.indexOf(waiter);
            if (idx >= 0) s.queue.splice(idx, 1);
            reject(new Error("aborted"));
          };
          signal.addEventListener("abort", waiter.onAbort, { once: true });
        }
        s.queue.push(waiter);
      });
    }
    s.active++;
    try { return await fn(); }
    finally {
      s.active--;
      while (s.active < cap && s.queue.length) {
        const next = s.queue.shift();
        if (signal && next.onAbort) { try { signal.removeEventListener("abort", next.onAbort); } catch {} }
        next.resolve();
        break;
      }
    }
  }

  async function readBytesPaced(r, maxBytes, consume, signal) {
    if (r.body && typeof r.body.getReader === "function") {
      const reader = r.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = U.toU8(value);
          total += chunk.length;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return { oversized: true };
          }
          const ok = await consume(chunk.length, signal);
          if (!ok) {
            await reader.cancel().catch(() => {});
            return { aborted: true };
          }
          chunks.push(chunk);
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
      return { bytes: chunks.length === 1 ? chunks[0] : U.concat(...chunks) };
    }
    const bytes = U.toU8(await r.arrayBuffer());
    if (bytes.length > maxBytes) return { oversized: true };
    const ok = await consume(bytes.length, signal);
    if (!ok) return { aborted: true };
    return { bytes };
  }

  function ipfsGatewaysOpts(at, allowLocalHttp) {
    if (!allowLocalHttp) return ipfsGateways(at);
    const src = at || {};
    const out = [];
    const add = (g) => {
      const s = String(g || "").trim().replace(/\/$/, "");
      if (!s || out.includes(s)) return;
      try { const u = new URL(s); if (u.protocol !== "https:" && u.protocol !== "http:") return; } catch { return; }
      out.push(s);
    };
    if (Array.isArray(src.gateways)) for (const g of src.gateways) add(g);
    add(src.gateway);
    return out.slice(0, 8);
  }

  function ipfsLocateOpts(gateway, ref, allowLocalHttp) {
    if (!allowLocalHttp) return ipfsLocate(gateway, ref);
    const parts = ipfsRefParts(ref);
    if (!parts.cid) return null;
    const raw = !parts.path && ipfsRawCid(parts.cid);
    const tail = parts.path ? "/" + parts.path.split("/").filter(Boolean).map(encodeURIComponent).join("/") : "";
    return { url: gateway + "/ipfs/" + parts.cid + tail + (raw ? "?format=raw" : ""), headers: raw ? { Accept: "application/vnd.ipld.raw" } : {} };
  }

  function locateOpts(entry, lane, allowLocalHttp) {
    if (!allowLocalHttp) return locate(entry, lane);
    if (!entry || !lane) return null;
    const adapter = get(entry.kind);
    if (!adapter || adapter.cls !== "url") return null;
    const at = lane.at || {};
    if (adapter.ref === "url") {
      const url = String(entry.ref || "").trim();
      try { const u = new URL(url); if (u.protocol !== "https:" && u.protocol !== "http:") return null; } catch { return null; }
      return { url, headers: {} };
    }
    if (adapter.ref === "key") {
      const cid = String(entry.ref || "").trim();
      const gateway = ipfsGatewaysOpts(at, true)[0];
      if (!gateway || !cid) return null;
      return ipfsLocateOpts(gateway, cid, true);
    }
    return null;
  }

  async function fetchEntry(entry, lane, opts = {}) {
    const signal = opts.signal;
    if (signal && signal.aborted) return fetchFail("aborted", false);
    const cfg = effectiveSettings(opts);
    const pol = checkPolicy(entry && entry.kind, cfg, opts);
    if (!pol.ok) return fetchFail(pol.reason, false);
    const allowLocalHttp = !!opts.allowLocalHttp;
    const consume = makeDownConsumer(cfg, opts);
    const runFetch = async () => {
      if (entry && entry.kind === "ipfs" && ipfsGatewaysOpts(lane && lane.at, allowLocalHttp).length > 1)
        return fetchIpfsRace(entry, lane, Object.assign({}, opts, { _consume: consume, allowLocalHttp }));
      const adapter = get(entry && entry.kind);
      if (!adapter || adapter.cls !== "url") return fetchFail("config", false);
      let loc = null;
      try { loc = locateOpts(entry, lane, allowLocalHttp); } catch { return fetchFail("locate", false); }
      if (!loc || !loc.url) return fetchFail("locate", false);
      const deadline = Math.min(opts.timeoutMs || adapter.timeoutMs, adapter.timeoutMs);
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      if (signal) signal.addEventListener("abort", onAbort);
      const t = setTimeout(() => ctrl.abort(), deadline);
      try {
        const r = await fetch(String(loc.url), {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          signal: ctrl.signal,
          headers: loc.headers || {},
        });
        if (!r.ok) {
          const st = r.status | 0;
          const reason = st === 404 || st === 410 ? "missing"
            : st === 413 ? "oversized"
            : st === 401 || st === 403 ? "auth"
            : "endpoint";
          return fetchFail(reason, httpStatusLaneFault(st));
        }
        const len = Number(r.headers.get("content-length") || 0);
        if (len > adapter.maxBytes) return fetchFail("oversized", false);
        const blobs = opts.blobs;
        const expectHash = opts.contentHash ? String(opts.contentHash).toLowerCase() : "";
        const useStream = blobs && r.body && typeof r.body.getReader === "function"
          && (len <= 0 || len >= STREAM_FETCH_MIN);
        if (useStream) {
          const reader = cfg.downCapBps > 0 ? wrapPacedReader(r.body.getReader(), consume, ctrl.signal) : r.body.getReader();
          const got = await blobs.ingestFromReader(reader, {
            maxBytes: adapter.maxBytes,
            expectHash: expectHash || undefined,
          });
          if (!got) return fetchFail(ctrl.signal.aborted ? "aborted" : (expectHash ? "hash" : "oversized"), false);
          if (expectHash && got.hash !== expectHash) return fetchFail("hash", false);
          return { ok: true, bytes: null, ingested: true, hash: got.hash, size: got.size };
        }
        const readRes = await readBytesPaced(r, adapter.maxBytes, consume, ctrl.signal);
        if (readRes.aborted) return fetchFail("aborted", false);
        if (readRes.oversized) return fetchFail("oversized", false);
        return { ok: true, bytes: readRes.bytes };
      } catch (e) {
        if (signal && signal.aborted) return fetchFail("aborted", false);
        return fetchFail("endpoint", true);
      }
      finally {
        clearTimeout(t);
        if (signal) signal.removeEventListener("abort", onAbort);
      }
    };
    try {
      return await withConcurrency(opts.k, cfg.maxConcurrent, signal, runFetch);
    } catch {
      return fetchFail("aborted", false);
    }
  }

  async function ingest(blobs, hash, bytes) {
    if (!blobs || !hash) return false;
    const got = await blobs.put(bytes);
    if (got === hash) return true;
    await blobs.del(got);
    return false;
  }

  function _cidFromPinBody(text) {
    const raw = String(text || "").trim();
    let cid = "";
    try {
      const j = JSON.parse(raw);
      cid = String(j && (j.cid || j.Cid || j.IpfsHash || j.Hash) || "").trim();
    } catch {}
    if (!cid && /^Qm[a-zA-Z0-9]+$/i.test(raw)) cid = raw;
    if (!cid && /^baf[a-z0-9]+$/i.test(raw)) cid = raw;
    return cid;
  }

  async function _ipfsPin(endpoint, token, hash, bytes, signal) {
    const headers = { Authorization: "Bearer " + token };
    try {
      if (bytes.length <= RAW_BLOCK) {
        const cid = cidOf(hash);
        if (!cid) return fetchFail("config", false);
        const r = await fetch(endpoint + "/pins", {
          method: "POST",
          headers: Object.assign({ "Content-Type": "application/json" }, headers),
          body: JSON.stringify({ cid, name: hash }),
          redirect: "error",
          credentials: "omit",
          signal,
        });
        if (!r.ok) {
          const st = r.status | 0;
          const reason = st === 401 || st === 403 ? "auth" : "endpoint";
          return fetchFail(reason, httpStatusLaneFault(st));
        }
        return { ok: true, entry: { kind: "ipfs", ref: cid } };
      }
      if (typeof FormData !== "function" || typeof Blob !== "function") return fetchFail("config", false);
      const fd = new FormData();
      fd.append("file", new Blob([U.toU8(bytes)]), hash);
      const r = await fetch(endpoint, {
        method: "POST",
        headers,
        body: fd,
        redirect: "error",
        credentials: "omit",
        signal,
      });
      if (!r.ok) {
        const st = r.status | 0;
        const reason = st === 413 ? "oversized" : st === 401 || st === 403 ? "auth" : "endpoint";
        return fetchFail(reason, httpStatusLaneFault(st));
      }
      const cid = _cidFromPinBody(await r.text());
      if (!cid) return fetchFail("response", true);
      return { ok: true, entry: { kind: "ipfs", ref: cid } };
    } catch {
      return fetchFail("endpoint", true);
    }
  }

  async function fetchIpfsRace(entry, lane, opts) {
    const allowLocalHttp = !!(opts && opts.allowLocalHttp);
    const gws = ipfsGatewaysOpts(lane && lane.at, allowLocalHttp);
    const cid = String(entry.ref || "").trim();
    const expect = String(opts.contentHash || "").toLowerCase();
    const signal = opts.signal;
    const adapter = get("ipfs");
    const deadline = Math.min(opts.timeoutMs || adapter.timeoutMs, adapter.timeoutMs);
    const consume = (opts && opts._consume) || (async () => true);
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onAbort);
    const t = setTimeout(() => ctrl.abort(), deadline);
    const tasks = gws.map(async (gw) => {
      const loc = ipfsLocateOpts(gw, cid, allowLocalHttp);
      if (!loc) throw Object.assign(new Error("locate"), { reason: "locate" });
      const r = await fetch(loc.url, {
        method: "GET", redirect: "error", credentials: "omit", signal: ctrl.signal, headers: loc.headers,
      });
      if (!r.ok) {
        const st = r.status | 0;
        throw Object.assign(new Error("http"), {
          reason: st === 404 || st === 410 ? "missing" : "endpoint",
          lane: httpStatusLaneFault(st),
        });
      }
      const readRes = await readBytesPaced(r, adapter.maxBytes, consume, ctrl.signal);
      if (readRes.aborted) throw Object.assign(new Error("aborted"), { reason: "aborted" });
      if (readRes.oversized) throw Object.assign(new Error("over"), { reason: "oversized" });
      const bytes = readRes.bytes;
      if (expect && U.hex(await U.sha256(bytes)) !== expect) throw Object.assign(new Error("hash"), { reason: "hash" });
      return { ok: true, bytes };
    });
    try {
      return await Promise.any(tasks);
    } catch (e) {
      if (signal && signal.aborted) return fetchFail("aborted", false);
      const errs = (e && e.errors) || [];
      if (errs.some((x) => x.reason === "hash")) return fetchFail("hash", false);
      if (errs.some((x) => x.lane)) return fetchFail("endpoint", true);
      return fetchFail("missing", false);
    } finally {
      clearTimeout(t);
      ctrl.abort();
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  function listSources(cfg) {
    const out = [{ id: "peers", label: "Peers", canPush: true, canFetch: true, builtIn: true }];
    const seen = new Set(["peers", "rtc", "station"]);
    const lanes = (cfg && Array.isArray(cfg.lanes)) ? cfg.lanes : (_registry && Array.isArray(_registry.lanes) ? _registry.lanes : []);
    for (const k of kinds()) {
      if (seen.has(k)) continue;
      seen.add(k);
      const a = get(k);
      const hasLane = lanes.some((l) => l && l.kind === k && l.on !== false);
      const canPush = !!(a && a.push) && (hasLane || k === "ipfs" || k === "http" || k === "s3ipfs" || !a.builtIn);
      const canFetch = !!(a && a.fetch);
      out.push({ id: k, label: (a && a.what) ? k.toUpperCase() : k, hint: (a && a.what) || "", canPush, canFetch, builtIn: !!(k === "http" || k === "ipfs" || k === "s3ipfs") });
    }
    return out;
  }

  function normalizeVia(via, cfg) {
    if (Array.isArray(via)) {
      const list = via.map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
      return [...new Set(list.length ? list : ["peers"])];
    }
    const raw = String(via || "").trim().toLowerCase();
    if (!raw || raw === "peers" || raw === "peer") return ["peers"];
    if (raw === "both") {
      const all = listSources(cfg).filter((s) => s.id !== "peers" && s.canPush).map((s) => s.id);
      return ["peers", ...(all.length ? all : ["ipfs"])];
    }
    if (raw.includes(",")) {
      const list = raw.split(",").map((x) => x.trim()).filter(Boolean);
      return [...new Set(list.length ? list : ["peers"])];
    }
    return [raw];
  }

  function sourcesForPath(path, opts) {
    const o = opts || {};
    const route = o.route || {};
    const byPath = route.byPath && typeof route.byPath === "object" ? route.byPath : null;
    if (byPath) {
      const key = (Array.isArray(path) ? path : String(path || "").split("/")).map((x) => String(x || "").trim()).filter(Boolean).join("/");
      let best = null, bestLen = -1;
      for (const [prefix, val] of Object.entries(byPath)) {
        const p = String(prefix || "").replace(/^\/+|\/+$/g, "");
        if (!p) { if (0 > bestLen) { bestLen = 0; best = val; } continue; }
        if (key === p || key.startsWith(p + "/")) {
          if (p.length > bestLen) { bestLen = p.length; best = val; }
        }
      }
      if (best != null) return normalizeVia(best, o.cfg);
    }
    return normalizeVia(suggestVia(o), o.cfg);
  }

  function suggestVia(opts) {
    const o = opts || {};
    const route = o.route || {};
    const prefer = String(route.prefer || o.prefer || "auto");
    if (Array.isArray(route.prefer)) return normalizeVia(route.prefer, o.cfg);
    if (prefer === "peer" || prefer === "peers") return "peers";
    if (prefer !== "auto" && get(prefer)) return prefer;
    if (prefer === "ipfs") return "ipfs";
    if (o.cellular || o.lowBattery) return "ipfs";
    const largeN = (Number.isFinite(Number(route.largeBytes)) && Number(route.largeBytes) > 0) ? Math.floor(Number(route.largeBytes)) : RAW_BLOCK;
    const sz = Number.isFinite(Number(o.size)) && Number(o.size) > 0 ? Math.floor(Number(o.size)) : 0;
    if (sz >= largeN && o.public) return "ipfs";
    return "peers";
  }

  async function _httpPut(provider, hash, bytes, signal) {
    const base = String(provider.base || "").trim();
    if (!base) return fetchFail("config", false);
    const method = String(provider.method || "PUT").toUpperCase();
    const headers = { "Content-Type": "application/octet-stream", "X-Content-Hash": hash };
    if (provider.user) {
      const pass = String(provider.pass || "");
      headers.Authorization = "Basic " + btoa(String(provider.user) + ":" + pass);
    }
    try {
      const r = await fetch(base, {
        method,
        body: U.toU8(bytes),
        headers,
        redirect: "error",
        credentials: "omit",
        signal,
      });
      if (!r.ok) {
        const st = r.status | 0;
        const reason = st === 413 ? "oversized"
          : st === 401 || st === 403 ? "auth"
          : "endpoint";
        return fetchFail(reason, httpStatusLaneFault(st));
      }
      const loc = r.headers.get("Location");
      if (loc && String(loc).trim()) return { ok: true, entry: { kind: "http", ref: String(loc).trim() } };
      const text = (await r.text()).trim();
      try {
        const j = JSON.parse(text);
        if (j && j.url) return { ok: true, entry: { kind: "http", ref: String(j.url) } };
      } catch {}
      if (/^https:\/\//i.test(text)) return { ok: true, entry: { kind: "http", ref: text } };
      return fetchFail("response", true);
    } catch {
      return fetchFail("endpoint", true);
    }
  }

  class CarryRegistry {
    constructor(cfg = {}) {
      this.lanes = Array.isArray(cfg.lanes) ? cfg.lanes : [];
      this.defaultExpiryMs = Number(cfg.defaultExpiryMs) || 86400000;
    }

    async pushAll(hash, bytes, opts) {
      const rawVia = opts && opts.via;
      const want = rawVia != null ? new Set(normalizeVia(rawVia, { lanes: this.lanes })) : null;
      const pushLanes = this.lanes.filter((l) => {
        const a = get(l.kind);
        if (!(l.on && l.push && a && a.push && !laneIsDown(l))) return false;
        if (!want) return true;
        if (want.size === 1 && want.has("peers")) return false;
        if (want.has(l.kind)) return true;
        if (want.has("ipfs") && l.kind === "s3ipfs") return true;
        return false;
      });
      if (!pushLanes.length) return [];
      const out = [];
      for (let i = 0; i < pushLanes.length; i += MAX_PUSH_CONCURRENT) {
        const batch = pushLanes.slice(i, i + MAX_PUSH_CONCURRENT);
        const settled = await Promise.allSettled(batch.map((l) => this._pushOne(l, hash, bytes)));
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value) out.push(r.value);
        }
      }
      return out;
    }

    async _pushOne(lane, hash, bytes) {
      const adapter = get(lane.kind);
      if (!adapter || !adapter.push) return null;
      const provider = Object.assign({ kind: lane.kind }, lane.at || {});
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), lane.timeoutMs | 0);
      try {
        const result = await adapter.push(provider, hash, bytes, ctrl.signal);
        if (!result || !result.ok) {
          if (result && result.lane) laneFail(lane);
          return null;
        }
        let entry = result.entry;
        if (!entry || entry.kind !== lane.kind) {
          laneFail(lane);
          return null;
        }
        if (entry.kind === "http" && entry.exp == null && this.defaultExpiryMs > 0) {
          entry = Object.assign({}, entry, { exp: U.now() + this.defaultExpiryMs });
        }
        laneSuccess(lane);
        return entry;
      } catch {
        laneFail(lane);
        return null;
      }
      finally { clearTimeout(t); }
    }
  }

  function awsUriEncode(s) {
    return encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  }

  async function hmacSha256(keyBytes, data) {
    const raw = keyBytes instanceof Uint8Array ? keyBytes : U.utf8(String(keyBytes));
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const msg = typeof data === "string" ? U.utf8(data) : U.toU8(data);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  }

  function cidFromText(raw) {
    const s = String(raw || "").trim();
    const m = s.match(/(?:ipfs:\/+)?(baf[a-z2-7]+|Qm[1-9A-HJ-NP-Za-km-z]{20,})/);
    return m ? m[1] : "";
  }

  /** AWS SigV4 for one S3 call. `key` empty addresses the bucket itself (CreateBucket / HeadBucket). */
  async function s3ipfsRequest(provider, spec, signal) {
    const p = provider || {};
    const endpoint = String(p.endpoint || "").trim().replace(/\/$/, "");
    const region = String(p.region || "us-east-1").trim() || "us-east-1";
    const bucket = String(p.bucket || "").trim();
    const accessKey = String(p.accessKey || "");
    const secretKey = String(p.secretKey || "");
    if (!endpoint || !bucket || !accessKey || !secretKey) return { ok: false, status: 0, cid: "", code: "config" };
    let origin;
    try { origin = new URL(endpoint); } catch { return { ok: false, status: 0, cid: "", code: "config" }; }
    if (origin.protocol !== "https:") return { ok: false, status: 0, cid: "", code: "config" };
    const method = String((spec && spec.method) || "PUT").toUpperCase();
    const objectKey = spec && spec.key != null ? String(spec.key) : "";
    const body = spec && spec.body ? U.toU8(spec.body) : new Uint8Array(0);
    const payloadHash = U.hex(await U.sha256(body));
    const now = spec && spec.now instanceof Date ? spec.now : new Date();
    const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const day = amz.slice(0, 8);
    const host = origin.host;
    const contentType = spec && spec.contentType ? String(spec.contentType) : "";
    const query = spec && spec.query ? String(spec.query) : "";
    const canonPath = "/" + awsUriEncode(bucket) + (objectKey ? "/" + objectKey.split("/").map(awsUriEncode).join("/") : "");
    const headers = {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amz,
    };
    if (contentType) headers["content-type"] = contentType;
    if (spec && spec.contentMd5) headers["content-md5"] = String(spec.contentMd5);
    if (spec && spec.meta && typeof spec.meta === "object") {
      for (const [k, v] of Object.entries(spec.meta)) headers["x-amz-meta-" + String(k).toLowerCase()] = String(v);
    }
    const names = Object.keys(headers).sort();
    const canonHeaders = names.map((n) => n + ":" + String(headers[n]).trim().replace(/\s+/g, " ") + "\n").join("");
    const signed = names.join(";");
    const canon = [method, canonPath, query, canonHeaders, signed, payloadHash].join("\n");
    const scope = day + "/" + region + "/s3/aws4_request";
    const toSign = ["AWS4-HMAC-SHA256", amz, scope, U.hex(await U.sha256(U.utf8(canon)))].join("\n");
    let k = await hmacSha256("AWS4" + secretKey, day);
    k = await hmacSha256(k, region);
    k = await hmacSha256(k, "s3");
    k = await hmacSha256(k, "aws4_request");
    const signature = U.hex(await hmacSha256(k, toSign));
    const auth = "AWS4-HMAC-SHA256 Credential=" + accessKey + "/" + scope + ", SignedHeaders=" + signed + ", Signature=" + signature;
    const reqHeaders = {
      Authorization: auth,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amz,
    };
    if (contentType) reqHeaders["Content-Type"] = contentType;
    if (headers["content-md5"]) reqHeaders["Content-MD5"] = headers["content-md5"];
    for (const n of Object.keys(headers)) if (n.startsWith("x-amz-meta-")) reqHeaders[n] = headers[n];
    try {
      const r = await fetch(origin.origin + canonPath + (query ? "?" + query.replace(/=$/, "") : ""), {
        method,
        headers: reqHeaders,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        redirect: "error",
        credentials: "omit",
        signal,
      });
      let cid = cidFromText(r.headers.get("x-amz-meta-cid") || "");
      let text = "";
      if (method !== "HEAD") {
        text = await r.text();
        if (!cid) cid = cidFromText(text);
      }
      const code = (text.match(/<Code>([^<]+)<\/Code>/) || [])[1] || "";
      const message = (text.match(/<Message>([^<]*)<\/Message>/) || [])[1] || "";
      return { ok: r.ok, status: r.status | 0, cid, code, message, text: text.slice(0, 240) };
    } catch {
      return { ok: false, status: 0, cid: "", code: "endpoint" };
    }
  }

  async function s3ipfsEnsureBucket(provider, name, signal) {
    const bucket = String(name || "eus-library").trim() || "eus-library";
    const at = Object.assign({}, provider, { bucket });
    const head = await s3ipfsRequest(at, { method: "HEAD", key: "" }, signal);
    if (head.ok) return { ok: true, bucket, created: false, ipfs: true };
    const put = await s3ipfsRequest(at, { method: "PUT", key: "", contentType: "application/xml" }, signal);
    if (!put.ok && put.status !== 409 && put.code !== "BucketAlreadyOwnedByYou" && put.code !== "BucketAlreadyExists")
      return { ok: false, bucket, status: put.status, code: put.code || "endpoint" };
    return { ok: true, bucket, created: !!put.ok, status: put.status, code: put.code };
  }

  function _registerBuiltins() {
    define({
      kind: "http",
      cls: "url",
      ref: "url",
      what: "any HTTPS host that takes a body and answers with a link",
      at: [
        { k: "base", label: "upload URL", hint: "https:// endpoint that accepts the body and answers with a link" },
        { k: "method", label: "method", type: "select", options: ["PUT", "POST"] },
        { k: "user", label: "username", hint: "only if the host needs a login; sent as HTTP Basic" },
        { k: "pass", label: "password", type: "secret", hint: "stays on this device — never signed, never synced to anyone" },
      ],
      maxBytes: 819 << 20,
      timeoutMs: 600000,
      normalize(raw) {
        if (!raw || raw.kind !== "http") return null;
        const ref = String(raw.ref || "").trim();
        if (!ref) return null;
        try {
          if (new URL(ref).protocol !== "https:") return null;
        } catch { return null; }
        if (!mayFetchUrl(ref)) return null;
        const eo = _normExpOnce(raw);
        if (!eo) return null;
        const out = { id: entryId({ kind: "http", ref }), kind: "http", ref };
        if (eo.exp > 0) out.exp = eo.exp;
        if (eo.once) out.once = true;
        return out;
      },
      async push(provider, hash, bytes, signal) {
        return _httpPut(provider, hash, bytes, signal);
      },
    });

    define({
      kind: "ipfs",
      cls: "url",
      ref: "key",
      what: "content-addressed storage — the CID is the truth, the gateway is your choice",
      at: [
        { k: "gateway", label: "gateway", hint: "https:// gateway I read through, e.g. https://gateway.pinata.cloud" },
        { k: "endpoint", label: "pinning API", hint: "your IPFS Pinning Service API root, e.g. https://api.pinata.cloud/pinning" },
        { k: "token", label: "pinning token", type: "secret", hint: "your token — stays on this device, never signed" },
        { k: "base", label: "pinning URL", hint: "legacy https:// endpoint that answers with a CID" },
        { k: "method", label: "method", type: "select", options: ["PUT", "POST"] },
      ],
      maxBytes: 64 << 20,
      timeoutMs: 30000,
      normalize(raw) {
        if (!raw || raw.kind !== "ipfs") return null;
        const ref = String(raw.ref || "").trim().replace(/^ipfs:\/*/i, "");
        if (!/^(?:baf[a-z2-7]+|Qm[1-9A-HJ-NP-Za-km-z]+)(?:\/[A-Za-z0-9._~-]+)*$/.test(ref)) return null;
        const eo = _normExpOnce(raw);
        if (!eo) return null;
        const out = { id: entryId({ kind: "ipfs", ref }), kind: "ipfs", ref };
        if (eo.exp > 0) out.exp = eo.exp;
        if (eo.once) out.once = true;
        return out;
      },
      async push(provider, hash, bytes, signal) {
        const endpoint = String(provider.endpoint || "").trim().replace(/\/$/, "");
        const token = String(provider.token || "");
        if (endpoint && token) return _ipfsPin(endpoint, token, hash, bytes, signal);
        const base = String(provider.base || "").trim();
        if (!base) return fetchFail("config", false);
        try {
          const r = await fetch(base, {
            method: String(provider.method || "PUT").toUpperCase(),
            body: U.toU8(bytes),
            headers: { "Content-Type": "application/octet-stream", "X-Content-Hash": hash },
            redirect: "error",
            credentials: "omit",
            signal,
          });
          if (!r.ok) {
            const st = r.status | 0;
            const reason = st === 413 ? "oversized"
              : st === 401 || st === 403 ? "auth"
              : "endpoint";
            return fetchFail(reason, httpStatusLaneFault(st));
          }
          const text = (await r.text()).trim();
          let cid = "";
          try {
            const j = JSON.parse(text);
            cid = String(j && j.cid || j && j.Cid || "").trim();
          } catch {}
          if (!cid && /^Qm[a-zA-Z0-9]+$/i.test(text)) cid = text;
          if (!cid && /^baf[a-z0-9]+$/i.test(text)) cid = text;
          if (!cid) return fetchFail("response", true);
          return { ok: true, entry: { kind: "ipfs", ref: cid } };
        } catch {
          return fetchFail("endpoint", true);
        }
      },
    });

    define({
      kind: "s3ipfs",
      cls: "url",
      ref: "key",
      what: "your S3-compatible IPFS bucket — one PUT pins the bytes; readers fetch the CID",
      at: [
        { k: "endpoint", label: "S3 endpoint", hint: "https://s3.filebase.com" },
        { k: "region", label: "region", hint: "us-east-1" },
        { k: "bucket", label: "bucket", hint: "IPFS bucket name" },
        { k: "accessKey", label: "access key", type: "secret", hint: "stays on this device — never signed" },
        { k: "secretKey", label: "secret key", type: "secret", hint: "stays on this device — never signed" },
      ],
      maxBytes: 8 << 20,
      timeoutMs: 120000,
      normalize(raw) {
        if (!raw || raw.kind !== "s3ipfs") return null;
        const ref = String(raw.ref || "").trim();
        if (!/^(?:baf[a-z2-7]+|Qm[1-9A-HJ-NP-Za-km-z]+)$/.test(ref)) return null;
        const eo = _normExpOnce(raw);
        if (!eo) return null;
        const out = { id: entryId({ kind: "ipfs", ref }), kind: "ipfs", ref };
        if (eo.exp > 0) out.exp = eo.exp;
        if (eo.once) out.once = true;
        return out;
      },
      async push(provider, hash, bytes, signal) {
        const bucket = String(provider.bucket || "").trim();
        if (!bucket || !provider.accessKey || !provider.secretKey || !provider.endpoint) return fetchFail("config", false);
        if (bytes.length > (8 << 20)) return fetchFail("oversized", false);
        const put = await s3ipfsRequest(provider, {
          method: "PUT", key: hash, body: U.toU8(bytes), contentType: "application/octet-stream",
        }, signal);
        if (!put.ok) {
          const reason = put.status === 401 || put.status === 403 ? "auth" : put.status === 413 ? "oversized" : "endpoint";
          return fetchFail(reason, httpStatusLaneFault(put.status || 500));
        }
        let cid = put.cid;
        if (!cid) {
          const head = await s3ipfsRequest(provider, { method: "HEAD", key: hash }, signal);
          cid = head.cid;
        }
        if (!cid) return fetchFail("response", true);
        return { ok: true, entry: { kind: "s3ipfs", ref: cid }, cid };
      },
    });

    define({
      kind: "rtc",
      cls: "peer",
      what: "straight from whoever already holds it",
      normalize(raw) {
        if (!raw || raw.kind !== "rtc") return null;
        const ref = String(raw.ref || "").toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(ref)) return null;
        return { id: entryId({ kind: "rtc", ref }), kind: "rtc", ref };
      },
    });

    define({
      kind: "station",
      cls: "peer",
      what: "Relay: a friend forwards bytes when a direct link will not form",
      normalize(raw) {
        if (!raw || raw.kind !== "station") return null;
        const ref = String(raw.ref || "").toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(ref)) return null;
        return { id: entryId({ kind: "station", ref }), kind: "station", ref };
      },
    });
  }

  function reset() {
    _adapters.clear();
    _registerBuiltins();
  }

  let _registry = null;
  function setRegistry(reg) { _registry = reg || null; }
  function getRegistry() { return _registry; }

  _registerBuiltins();

  window.LT = Object.assign(window.LT || {}, {
    Carry: {
      MAX_ENTRIES, MAX_PUSH_CONCURRENT,
      LANE_BACKOFF_BASE_MS, LANE_BACKOFF_CAP_MS,
      RAW_BLOCK, cidOf, suggestVia, listSources, normalizeVia, sourcesForPath, s3ipfsRequest, s3ipfsEnsureBucket,
      define, get, kinds, reset, locate, entryId, laneKey, stripAtSecrets, fromUri, normForeign, attachHost,
      blockedHost, mayFetchUrl, httpsOrigin, entryLaneHostMatch,
      carryGate, isCarryExcludedPath,
      fetchEntry, ingest, createDownPacer, checkPolicy, inAllowedHours, setSettings, getSettings,
      laneIsDown, laneFail, laneSuccess, laneStanddownReset, laneStatus,
      CarryRegistry, setRegistry, getRegistry,
      get registry() { return _registry; },
      get _laneStanddown() { return _laneStanddown; },
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/carry.js", __lt_core_carry);
})();
