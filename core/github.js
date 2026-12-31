// core/github.js — public GitHub repository installer & updater (host-only, pure web, no token).
//
// Principles:
// - Secondary, quiet carrier: coming from GitHub grants zero community votes and zero authority.
// - Installs into the user's private workspace (activity/<me>/gh/<owner>/<repo>[/<subpath>]),
//   never claiming or overwriting any /hub community path. Signing for others stays an explicit
//   pkg.publish call.
// - Pins every ref or newest tag to one immutable 40-hex commit SHA before fetching any file;
//   never fetches bytes from a moving branch name.
// - Content-addressed per file into k.blobs (reusing existing blobs on updates, streaming with
//   Range resume via blobs.putPart/assemble on large files, racing/falling back across raw and
//   jsDelivr, honouring LT.Carry standdown & Port peer demand).
// - Host-only mutations (guarded by gate HOST_ONLY + _by check); read-only state open to ops/mi.
(function __lt_core_github() {
  const MANIFEST_FILE = "eus.json";
  const MANIFEST_V = "eus.github/1";
  const GITHUB_NS = "gh";
  const INSTALLED_KEY = ["github", "installed"];
  const POLICY_KEY = ["github", "policy"];
  const SKIP_KEY = ["github", "skip"];
  const CACHE_KEY = ["github", "cache"];
  const RATE_KEY = ["github", "rate"];
  const LAST_CHECK_KEY = ["github", "lastCheck"];
  const SOURCE_STATS_KEY = ["github", "sourceStats"];

  const DEFAULT_ENDPOINTS = Object.freeze({
    api: "https://api.github.com",
    raw: "https://raw.githubusercontent.com",
    jsdelivr: "https://cdn.jsdelivr.net",
  });

  const DEFAULT_LIMITS = Object.freeze({
    maxManifestBytes: 512 * 1024,
    maxFiles: 1000,
    maxFileBytes: 256 * 1024 * 1024,
    maxTotalBytes: 1024 * 1024 * 1024,
    maxSrcBytes: 4 * 1024 * 1024,
    maxIconBytes: 256 * 1024,
    maxLangBytes: 512 * 1024,
    maxLangKeys: 10000,
    maxTreeEntries: 10000,
    rangeThreshold: 512 * 1024,
    chunkBytes: 256 * 1024,
    cacheTtlMs: 5 * 60 * 1000,
    apiTimeoutMs: 15000,
    fetchTimeoutMs: 600000,
    hedgeDelayMs: 2500,
    stallTimeoutMs: 12000,
    maxCacheEntries: 128,
  });

  const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
  const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,127}$/;
  const COMMIT_RE = /^[0-9a-f]{40}$/i;
  const SHA256_RE = /^[0-9a-f]{64}$/i;
  const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/i;
  const BCP47_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
  const BIDI_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
  const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const FORBIDDEN_HOST_FIELDS = new Set([
    "url", "href", "src", "host", "origin", "baseUrl", "baseURL", "baseurl",
    "mirror", "mirrors", "source", "sources", "carry", "endpoint", "cdn", "download", "downloadUrl",
  ]);
  const ALLOWED_KINDS = new Set(["app", "game", "module", "content"]);
  const SENSITIVE_CAPS = new Set(["camera", "geo", "mic", "key", "bond", "outer", "hw", "clip", "ties", "write", "net", "civic"]);
  const HTML_EXTS = new Set(["html", "htm", "svg", "xml"]);
  const MIME_BY_EXT = {
    js: "text/javascript", mjs: "text/javascript", html: "text/html", htm: "text/html",
    json: "application/json", css: "text/css", txt: "text/plain", md: "text/markdown",
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    webp: "image/webp", svg: "image/svg+xml", wasm: "application/wasm",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4",
    webm: "video/webm", glb: "model/gltf-binary", gltf: "model/gltf+json",
    bin: "application/octet-stream",
  };

  const L = () => window.LT || {};
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const toSegs = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map(String).filter(Boolean);
  const pathKey = (segs) => toSegs(segs).join("\n");
  const cleanStr = (v, max) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, max || 200);
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function mkErr(code, msg, extra) {
    const e = new Error(msg);
    e.code = code;
    if (extra && typeof extra === "object") Object.assign(e, extra);
    return e;
  }

  function assertHostOnly(p, name) {
    if (p && ((Array.isArray(p._by) && p._by.length) || (Array.isArray(p.by) && p.by.length))) {
      const e = new Error(name + " is host-only and unavailable to sandboxed apps");
      e.name = "PermissionDenied";
      e.code = "host_only";
      throw e;
    }
  }

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        endpoints: Object.assign({}, DEFAULT_ENDPOINTS),
        allowLocalHttp: false,
        limits: Object.assign({}, DEFAULT_LIMITS),
        clock: () => (U() && typeof U().now === "function" ? U().now() : Date.now()),
        fetchImpl: null,
        cache: new Map(),
        cacheLoaded: false,
        rate: null,
        rateLoaded: false,
        sourceStats: null,
        sourceStatsLoaded: false,
        sourceStatsTimer: null,
        hedgeBusy: false,
        onDemandActive: 0,
        needInflight: new Map(), // pathKey -> Promise
        bgJobs: new Map(), // pathKey -> { ctrl, done }
        resumeTimer: null,
        resumeAt: 0,
        connOff: null,
        active: new Map(), // pathKey -> live progress snapshot
      };
      S.set(k, s);
    }
    return s;
  }

  const nowMs = (k) => (k ? st(k).clock() : Date.now());
  const doFetch = (k, url, opts) => {
    const fn = (k && st(k).fetchImpl) || fetch;
    return fn(url, opts);
  };

  // ---- Safe JSON & prototype-key defence ----------------------------------------------------
  function scanNoProto(val, depth) {
    if (depth > 32) throw mkErr("bad_manifest", "JSON nesting too deep");
    if (!val || typeof val !== "object") return;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) scanNoProto(val[i], depth + 1);
      return;
    }
    for (const key of Object.getOwnPropertyNames(val)) {
      if (PROTO_KEYS.has(key)) throw mkErr("proto_key", "forbidden prototype key: " + key);
      scanNoProto(val[key], depth + 1);
    }
  }

  function safeJsonParse(raw) {
    const s = typeof raw === "string" ? raw : U().text(raw);
    let parsed;
    try { parsed = JSON.parse(s); }
    catch (e) { throw mkErr("bad_json", "invalid JSON: " + ((e && e.message) || e)); }
    scanNoProto(parsed, 0);
    return parsed;
  }

  function safeDict(raw) {
    const out = Object.create(null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const key of Object.keys(raw)) {
      if (PROTO_KEYS.has(key)) continue;
      out[key] = raw[key];
    }
    return out;
  }

  function dictToPlain(dict) {
    const out = {};
    for (const key of Object.keys(dict)) {
      if (PROTO_KEYS.has(key)) continue;
      out[key] = dict[key];
    }
    return out;
  }

  // ---- Input parsing & strict validation ----------------------------------------------------
  function assertOwner(raw) {
    const s = String(raw == null ? "" : raw).trim();
    if (!OWNER_RE.test(s) || PROTO_KEYS.has(s.toLowerCase())) {
      throw mkErr("bad_owner", "invalid GitHub owner: " + s.slice(0, 60));
    }
    return s;
  }

  function assertRepo(raw) {
    const s = String(raw == null ? "" : raw).trim();
    if (!REPO_RE.test(s) || s === "." || s === ".." || s.includes("..") || PROTO_KEYS.has(s.toLowerCase())) {
      throw mkErr("bad_repo", "invalid GitHub repository name: " + s.slice(0, 60));
    }
    return s;
  }

  function assertRef(raw) {
    if (raw == null || raw === "") return "";
    const s = String(raw).trim();
    if (!s) return "";
    if (!REF_RE.test(s)) throw mkErr("bad_ref", "invalid GitHub ref: " + s.slice(0, 80));
    if (s.includes("..") || s.includes("//") || s.includes("@{") || s.startsWith("/") || s.endsWith("/") || s.endsWith(".") || s.endsWith(".lock")) {
      throw mkErr("bad_ref", "invalid GitHub ref: " + s.slice(0, 80));
    }
    const segs = s.split("/");
    for (const seg of segs) {
      if (!seg || seg === "." || seg === ".." || seg.startsWith(".") || PROTO_KEYS.has(seg.toLowerCase())) {
        throw mkErr("bad_ref", "invalid GitHub ref segment: " + seg.slice(0, 40));
      }
    }
    return s;
  }

  function assertRelPath(raw, label, opts) {
    const allowEmpty = !!(opts && opts.allowEmpty);
    const maxLen = (opts && opts.maxLen) || 256;
    if (raw == null || raw === "") {
      if (allowEmpty) return "";
      throw mkErr("bad_path", (label || "path") + " is required");
    }
    if (typeof raw !== "string") throw mkErr("bad_path", (label || "path") + " must be a string");
    const s = raw.trim();
    if (!s) {
      if (allowEmpty) return "";
      throw mkErr("bad_path", (label || "path") + " is empty");
    }
    if (s.length > maxLen) throw mkErr("bad_path", (label || "path") + " too long");
    if (/[\x00-\x1f\x7f]/.test(s)) throw mkErr("bad_path", (label || "path") + " contains control characters");
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) throw mkErr("external_host", (label || "path") + " must not contain a scheme or drive: " + s.slice(0, 80));
    if (s.startsWith("/") || s.startsWith("\\") || s.startsWith("//")) throw mkErr("abs_path", (label || "path") + " must be relative");
    if (s.includes("\\") || s.includes("?") || s.includes("#") || s.includes("%")) {
      throw mkErr("bad_path", (label || "path") + " contains disallowed characters");
    }
    const segs = s.split("/");
    if (segs.length > 16) throw mkErr("bad_path", (label || "path") + " exceeds max depth");
    for (const seg of segs) {
      if (!seg || seg === "." || seg === ".." || PROTO_KEYS.has(seg)) {
        throw mkErr("path_traversal", (label || "path") + " contains forbidden segment: " + seg);
      }
      if (seg.includes("\n") || seg.includes("\r") || seg.includes(":")) {
        throw mkErr("bad_path", (label || "path") + " contains disallowed segment characters");
      }
    }
    return segs.join("/");
  }

  /** Parse owner/repo or a https://github.com/... URL with optional ref and subpath. */
  function parseSource(input) {
    const spec = typeof input === "string" ? { repo: input } : obj(input);
    let raw = String(spec.url || spec.repo || spec.source || "").trim();
    let owner = spec.owner != null ? String(spec.owner).trim() : "";
    let repo = spec.name != null ? String(spec.name).trim() : "";
    let ref = spec.ref != null ? String(spec.ref).trim() : "";
    let subpath = spec.subpath != null ? String(spec.subpath).trim()
      : (spec.subdir != null ? String(spec.subdir).trim()
        : (spec.folder != null ? String(spec.folder).trim() : ""));

    if (raw) {
      if (/^https?:\/\//i.test(raw) || raw.startsWith("//")) {
        let u;
        try { u = new URL(raw.startsWith("//") ? "https:" + raw : raw); }
        catch { throw mkErr("bad_url", "invalid GitHub URL"); }
        if (u.protocol !== "https:") throw mkErr("bad_url", "GitHub URL must use https://");
        const host = u.hostname.toLowerCase();
        if (host !== "github.com" && host !== "www.github.com") {
          throw mkErr("external_host", "only github.com URLs are accepted, not " + host);
        }
        if (u.username || u.password) throw mkErr("bad_url", "URL credentials are not allowed");
        if (u.search || u.hash) throw mkErr("bad_url", "URL query/fragment not allowed in repo address");
        if (/%(?:2e|2f|5c|00)/i.test(u.pathname)) throw mkErr("path_traversal", "encoded traversal in URL");
        const parts = u.pathname.split("/").filter(Boolean);
        if (parts.length < 2) throw mkErr("bad_url", "GitHub URL must name owner and repo");
        owner = owner || parts[0];
        repo = repo || parts[1].replace(/\.git$/i, "");
        if (parts.length > 2) {
          const mode = parts[2];
          if ((mode === "tree" || mode === "blob") && parts.length >= 4) {
            if (!ref) ref = parts[3];
            if (!subpath && parts.length > 4) {
              const tail = parts.slice(4);
              if (mode === "blob" && tail.length > 1) subpath = tail.slice(0, -1).join("/");
              else if (mode === "tree") subpath = tail.join("/");
            }
          } else {
            throw mkErr("bad_url", "unsupported GitHub URL path segment: " + mode);
          }
        }
      } else {
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) throw mkErr("bad_url", "unsupported scheme in repo address");
        const atIdx = raw.indexOf("@");
        let slug = raw;
        if (atIdx >= 0) {
          slug = raw.slice(0, atIdx);
          if (!ref) ref = raw.slice(atIdx + 1);
        }
        const parts = slug.split("/");
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
          throw mkErr("bad_repo", "expected owner/repo or https://github.com/owner/repo");
        }
        owner = owner || parts[0];
        repo = repo || parts[1].replace(/\.git$/i, "");
      }
    }

    owner = assertOwner(owner);
    repo = assertRepo(repo);
    ref = assertRef(ref);
    subpath = assertRelPath(subpath, "subpath", { allowEmpty: true });

    let track = String(spec.track || "").toLowerCase();
    if (track && track !== "tag" && track !== "branch" && track !== "commit") {
      throw mkErr("bad_track", "track must be tag, branch, or commit");
    }
    if (!track) {
      if (COMMIT_RE.test(ref)) track = "commit";
      else if (ref) track = "branch";
      else track = "tag";
    }
    if (track === "commit" && !COMMIT_RE.test(ref)) {
      throw mkErr("bad_ref", "commit tracking requires a full 40-hex commit SHA");
    }
    return { owner, repo, ref, subpath, track };
  }

  function encodePathSegs(rel) {
    return rel.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  }

  function fileUrls(k, owner, repo, commit, repoRelPath) {
    const ep = st(k).endpoints;
    const o = encodeURIComponent(owner);
    const r = encodeURIComponent(repo);
    const c = commit.toLowerCase();
    const p = encodePathSegs(repoRelPath);
    return [
      { source: "raw", url: `${ep.raw.replace(/\/$/, "")}/${o}/${r}/${c}/${p}` },
      { source: "jsdelivr", url: `${ep.jsdelivr.replace(/\/$/, "")}/gh/${o}/${r}@${c}/${p}` },
    ];
  }

  function assertAllowedUrl(k, url, allowedBase) {
    let u, base;
    try { u = new URL(url); base = new URL(allowedBase); }
    catch { throw mkErr("bad_url", "invalid URL"); }
    if (u.origin !== base.origin) throw mkErr("external_host", "URL origin mismatch: " + u.origin);
    if (!st(k).allowLocalHttp) {
      if (u.protocol !== "https:") throw mkErr("bad_url", "HTTPS required");
      if (L().Carry && typeof L().Carry.mayFetchUrl === "function" && !L().Carry.mayFetchUrl(url)) {
        throw mkErr("external_host", "blocked host: " + u.hostname);
      }
    }
    return u.href;
  }

  // ---- Rate-limit tracking & API cache ------------------------------------------------------
  async function loadRate(k) {
    const s = st(k);
    if (s.rateLoaded) return s.rate;
    s.rateLoaded = true;
    const saved = k && k.local ? await k.local.get(RATE_KEY).catch(() => null) : null;
    if (saved && typeof saved === "object") s.rate = saved;
    return s.rate;
  }

  async function saveRate(k, rate) {
    const s = st(k);
    s.rate = rate;
    s.rateLoaded = true;
    if (k && k.local) await k.local.set(RATE_KEY, rate).catch(() => {});
  }

  async function rateLimitInfo(k) {
    const r = await loadRate(k);
    const now = nowMs(k);
    const limit = r && Number.isFinite(r.limit) ? r.limit : 60;
    const resetAt = r && Number.isFinite(r.resetAt) ? r.resetAt : 0;
    const expired = resetAt > 0 && now >= resetAt;
    const remaining = !r ? 60 : (expired ? limit : Math.max(0, Number(r.remaining) || 0));
    const limited = remaining <= 0 && resetAt > now;
    const waitSec = limited ? Math.max(1, Math.ceil((resetAt - now) / 1000)) : 0;
    return { limit, remaining, resetAt: limited ? resetAt : (expired ? 0 : resetAt), limited, waitSec };
  }

  function rateLimitError(info) {
    const mins = Math.floor(info.waitSec / 60);
    const secs = info.waitSec % 60;
    const waitStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    const when = info.resetAt ? ` (resets at ${new Date(info.resetAt).toISOString()})` : "";
    const e = mkErr("rate_limited", `GitHub API rate limit reached (${info.remaining}/${info.limit} remaining); wait ${waitStr}${when}`, {
      name: "RateLimitError",
      resetAt: info.resetAt,
      retryAfterSec: info.waitSec,
      remaining: info.remaining,
      limit: info.limit,
    });
    return e;
  }

  function updateRateFromHeaders(k, headers, status) {
    if (!headers || typeof headers.get !== "function") return null;
    const now = nowMs(k);
    const limRaw = headers.get("x-ratelimit-limit");
    const remRaw = headers.get("x-ratelimit-remaining");
    const rstRaw = headers.get("x-ratelimit-reset");
    const retryRaw = headers.get("retry-after");
    const prev = st(k).rate || { limit: 60, remaining: 60, resetAt: 0 };
    const limit = limRaw != null && limRaw !== "" && Number.isFinite(Number(limRaw)) ? Number(limRaw) : prev.limit;
    let remaining = remRaw != null && remRaw !== "" && Number.isFinite(Number(remRaw)) ? Number(remRaw) : prev.remaining;
    let resetAt = rstRaw != null && rstRaw !== "" && Number.isFinite(Number(rstRaw)) ? Number(rstRaw) * 1000 : prev.resetAt;
    if (retryRaw != null && retryRaw !== "" && Number.isFinite(Number(retryRaw))) {
      resetAt = Math.max(resetAt, now + Math.max(1, Number(retryRaw)) * 1000);
    }
    if (status === 429 || (status === 403 && remaining <= 0)) {
      remaining = 0;
      if (resetAt <= now) resetAt = now + 60000;
    }
    if (limRaw != null || remRaw != null || rstRaw != null || retryRaw != null || status === 429 || status === 403) {
      const next = { limit, remaining, resetAt, updatedAt: now };
      saveRate(k, next).catch(() => {});
      return next;
    }
    return null;
  }

  async function loadCache(k) {
    const s = st(k);
    if (s.cacheLoaded) return s.cache;
    s.cacheLoaded = true;
    const saved = k && k.local ? await k.local.get(CACHE_KEY).catch(() => null) : null;
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      for (const [ck, cv] of Object.entries(saved)) {
        if (!PROTO_KEYS.has(ck) && cv && typeof cv === "object") s.cache.set(ck, cv);
      }
    }
    return s.cache;
  }

  async function saveCache(k) {
    const s = st(k);
    const max = s.limits.maxCacheEntries || 128;
    while (s.cache.size > max) s.cache.delete(s.cache.keys().next().value);
    if (k && k.local) {
      const out = {};
      for (const [ck, cv] of s.cache.entries()) out[ck] = cv;
      await k.local.set(CACHE_KEY, out).catch(() => {});
    }
  }

  // ---- HTML response detection --------------------------------------------------------------
  function isHtmlContentType(ct) {
    const low = String(ct || "").toLowerCase().split(";")[0].trim();
    return low === "text/html" || low === "application/xhtml+xml";
  }

  function looksLikeHtmlBytes(u8) {
    if (!u8 || !u8.length) return false;
    const head = U().text(u8.subarray(0, Math.min(256, u8.length))).trimStart().toLowerCase();
    return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head")
      || (head.startsWith("<!--") && head.includes("<html"));
  }

  function extOf(relPath) {
    const leaf = String(relPath || "").split("/").pop() || "";
    const i = leaf.lastIndexOf(".");
    return i > 0 ? leaf.slice(i + 1).toLowerCase() : "";
  }

  function mimeForPath(relPath, explicitMime) {
    if (explicitMime && /^[a-z0-9.+-]+\/[a-z0-9.+_-]+$/i.test(String(explicitMime).trim())) {
      return String(explicitMime).trim().toLowerCase();
    }
    return MIME_BY_EXT[extOf(relPath)] || "application/octet-stream";
  }

  function iconMimeOf(bytes) {
    if (!bytes || !bytes.length) return "";
    const head = String.fromCharCode(...bytes.subarray(0, Math.min(64, bytes.length)));
    if (head.startsWith("\x89PNG")) return "image/png";
    if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
    if (head.includes("<svg") || (head.includes("<?xml") && U().text(bytes.subarray(0, Math.min(512, bytes.length))).includes("<svg"))) {
      return "image/svg+xml";
    }
    return "";
  }

  // ---- GitHub REST API client (minimal calls, ETag + TTL cache, rate-limit aware) -----------
  async function apiGetJson(k, apiPath, opts) {
    const o = obj(opts);
    const s = st(k);
    const url = assertAllowedUrl(k, s.endpoints.api.replace(/\/$/, "") + apiPath, s.endpoints.api);
    const cache = await loadCache(k);
    const cached = cache.get(apiPath);
    const now = nowMs(k);
    const ttl = o.immutable ? Infinity : (o.ttlMs != null ? o.ttlMs : s.limits.cacheTtlMs);

    if (cached && !o.fresh && (cached.immutable || (now - cached.at) < ttl)) {
      return { ok: true, data: cached.data, fromCache: true };
    }

    const rl = await rateLimitInfo(k);
    if (rl.limited) {
      if (cached && o.allowStaleOnLimit) return { ok: true, data: cached.data, fromCache: true, stale: true, rateLimit: rl };
      throw rateLimitError(rl);
    }

    const headers = { Accept: "application/vnd.github+json" };
    if (cached && cached.etag && !o.noEtag) headers["If-None-Match"] = cached.etag;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), s.limits.apiTimeoutMs);
    try {
      const r = await doFetch(k, url, {
        method: "GET",
        headers,
        redirect: "error",
        credentials: "omit",
        signal: ctrl.signal,
      });
      const updated = updateRateFromHeaders(k, r.headers, r.status | 0);
      if (r.status === 304 && cached) {
        cached.at = now;
        await saveCache(k);
        return { ok: true, data: cached.data, fromCache: true, notModified: true };
      }
      if (r.status === 429 || (r.status === 403 && ((updated && updated.remaining <= 0) || r.headers.get("retry-after")))) {
        throw rateLimitError(await rateLimitInfo(k));
      }
      if (r.status === 404) return { ok: false, status: 404, data: null };
      if (!r.ok) {
        let detail = "";
        try {
          const txt = await r.text();
          if (/rate limit/i.test(txt) && r.status === 403) {
            await saveRate(k, { limit: 60, remaining: 0, resetAt: now + 60000, updatedAt: now });
            throw rateLimitError(await rateLimitInfo(k));
          }
          detail = txt.slice(0, 120);
        } catch (e) { if (e && e.code === "rate_limited") throw e; }
        throw mkErr("api_error", `GitHub API error ${r.status}${detail ? ": " + detail : ""}`, { status: r.status | 0 });
      }
      if (isHtmlContentType(r.headers.get("content-type"))) {
        throw mkErr("html_response", "GitHub API returned HTML instead of JSON");
      }
      const bytes = await readResponseBounded(r, s.limits.maxManifestBytes * 8, false);
      if (looksLikeHtmlBytes(bytes)) throw mkErr("html_response", "GitHub API returned HTML instead of JSON");
      const data = safeJsonParse(bytes);
      const etag = r.headers.get("etag") || "";
      cache.set(apiPath, { data, etag, at: now, immutable: !!o.immutable });
      await saveCache(k);
      return { ok: true, data, fromCache: false };
    } catch (e) {
      if (e && e.code) throw e;
      if (ctrl.signal.aborted) throw mkErr("timeout", "GitHub API request timed out");
      throw mkErr("network", "GitHub API request failed: " + ((e && e.message) || e));
    } finally {
      clearTimeout(timer);
    }
  }

  /** A host that compresses on the wire (GitHub does) names the squeezed length, and a page cannot see that it did. So a
   * shorter figure means nothing; only one far too long is refused early. The bytes and their hash decide the rest. */
  const tooLong = (cl, size) => !Number.isFinite(cl) || cl < 0 || cl > size * 1.02 + 4096;
  async function readResponseBounded(r, maxBytes, allowHtml) {
    const cl = Number(r.headers.get("content-length") || 0);
    if (tooLong(cl, maxBytes)) throw mkErr("oversized", `response exceeds ${maxBytes} bytes`);
    if (r.body && typeof r.body.getReader === "function") {
      const reader = r.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = U().toU8(value);
          if (!chunks.length && !allowHtml && looksLikeHtmlBytes(chunk)) {
            await reader.cancel().catch(() => {});
            throw mkErr("html_response", "received HTML instead of expected bytes");
          }
          total += chunk.length;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw mkErr("oversized", `response stream exceeded ${maxBytes} bytes`);
          }
          chunks.push(chunk);
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
      return U().concat(...chunks);
    }
    const bytes = U().toU8(await r.arrayBuffer());
    if (bytes.length > maxBytes) throw mkErr("oversized", `response exceeds ${maxBytes} bytes`);
    if (!allowHtml && looksLikeHtmlBytes(bytes)) throw mkErr("html_response", "received HTML instead of expected bytes");
    return bytes;
  }

  // ---- Semver tag ordering & ref -> pinned 40-hex commit resolution -------------------------
  function parseSemver(tag) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(tag || "").trim());
    if (!m) return null;
    return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || "" };
  }

  function compareSemver(a, b) {
    if (a.major !== b.major) return a.major - b.major;
    if (a.minor !== b.minor) return a.minor - b.minor;
    if (a.patch !== b.patch) return a.patch - b.patch;
    if (!a.pre && b.pre) return 1;
    if (a.pre && !b.pre) return -1;
    return a.pre < b.pre ? -1 : a.pre > b.pre ? 1 : 0;
  }

  function pickNewestTag(tags) {
    const valid = [];
    for (const t of Array.isArray(tags) ? tags : []) {
      const name = String((t && t.name) || "").trim();
      const sha = String((t && t.commit && t.commit.sha) || "").trim().toLowerCase();
      if (!name || !COMMIT_RE.test(sha)) continue;
      valid.push({ name, sha, sv: parseSemver(name) });
    }
    if (!valid.length) return { picked: null, all: [] };
    const semvers = valid.filter((x) => x.sv);
    if (semvers.length) {
      semvers.sort((a, b) => compareSemver(b.sv, a.sv));
      const stable = semvers.find((x) => !x.sv.pre);
      return { picked: stable || semvers[0], all: semvers };
    }
    return { picked: valid[0], all: valid };
  }

  /**
   * Resolve a source specification to one immutable 40-hex commit SHA using minimal API calls:
   * - Explicit 40-hex commit -> 0 API calls
   * - Explicit ref (tag/branch) -> 1 API call (/commits/{ref})
   * - Unspecified (default newest tag, fallback default branch) -> 1 API call (/tags?per_page=10),
   *   falling back to 1 more call (/commits?per_page=1) only if repo has no tags.
   */
  async function resolveCommit(k, src, opts) {
    const o = obj(opts);
    if (COMMIT_RE.test(src.ref)) {
      return { commit: src.ref.toLowerCase(), ref: src.ref.toLowerCase(), track: "commit", tag: "", tags: [] };
    }
    const base = `/repos/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.repo)}`;
    if (src.ref && src.track !== "tag") {
      const r = await apiGetJson(k, `${base}/commits/${encodePathSegs(src.ref)}`, { fresh: !!o.fresh });
      if (!r.ok || !r.data || !COMMIT_RE.test(String(r.data.sha || ""))) {
        throw mkErr("ref_not_found", `ref "${src.ref}" not found in ${src.owner}/${src.repo}`);
      }
      return { commit: String(r.data.sha).toLowerCase(), ref: src.ref, track: src.track || "branch", tag: "", tags: [] };
    }
    // Tag mode (default when no ref given, or explicit track:"tag")
    const tr = await apiGetJson(k, `${base}/tags?per_page=10`, { fresh: !!o.fresh });
    if (!tr.ok) throw mkErr("repo_not_found", `repository ${src.owner}/${src.repo} not found or not public`);
    const { picked, all } = pickNewestTag(tr.data);
    if (picked) {
      return { commit: picked.sha, ref: picked.name, track: "tag", tag: picked.name, tags: all.map((x) => ({ name: x.name, sha: x.sha })) };
    }
    // No tags: resolve default branch HEAD in one call
    const cr = await apiGetJson(k, `${base}/commits?per_page=1`, { fresh: !!o.fresh });
    const first = cr.ok && Array.isArray(cr.data) ? cr.data[0] : null;
    if (!first || !COMMIT_RE.test(String(first.sha || ""))) {
      throw mkErr("repo_empty", `repository ${src.owner}/${src.repo} has no commits`);
    }
    return { commit: String(first.sha).toLowerCase(), ref: src.ref || "HEAD", track: "branch", tag: "", tags: [] };
  }

  // ---- Git tree inspection (cached forever per immutable commit; defeats symlinks/submodules/lying sizes) ----
  async function fetchCommitTree(k, owner, repo, commit, subpath) {
    const s = st(k);
    const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    let treePath = `${base}/git/trees/${commit}?recursive=1`;
    let prefix = subpath ? subpath + "/" : "";

    let res = await apiGetJson(k, treePath, { immutable: true });
    if (!res.ok || !res.data || !Array.isArray(res.data.tree)) {
      throw mkErr("tree_not_found", `could not read git tree for ${owner}/${repo}@${commit.slice(0, 12)}`);
    }

    // If repo root tree was truncated and a subpath was requested, walk down to the subpath tree SHA!
    if (res.data.truncated && subpath) {
      const segs = subpath.split("/");
      let curSha = commit;
      for (const seg of segs) {
        const step = await apiGetJson(k, `${base}/git/trees/${curSha}`, { immutable: true });
        if (!step.ok || !step.data || !Array.isArray(step.data.tree)) {
          throw mkErr("tree_not_found", `subpath "${subpath}" not found`);
        }
        const hit = step.data.tree.find((e) => e && e.path === seg);
        if (!hit) throw mkErr("subpath_not_found", `subpath "${subpath}" not found`);
        if (hit.mode === "120000") throw mkErr("symlink_forbidden", `subpath "${seg}" is a symlink`);
        if (hit.mode === "160000" || hit.type === "commit") throw mkErr("submodule_forbidden", `subpath "${seg}" is a submodule`);
        if (hit.type !== "tree" || !COMMIT_RE.test(String(hit.sha || ""))) {
          throw mkErr("subpath_not_found", `subpath "${subpath}" is not a directory`);
        }
        curSha = hit.sha;
      }
      res = await apiGetJson(k, `${base}/git/trees/${curSha}?recursive=1`, { immutable: true });
      if (!res.ok || !res.data || !Array.isArray(res.data.tree)) {
        throw mkErr("tree_not_found", `could not read subtree for ${subpath}`);
      }
      prefix = "";
    }

    if (res.data.truncated) {
      throw mkErr("tree_truncated", "repository tree is too large (truncated by GitHub)");
    }

    const entries = new Map();
    const symlinks = [];
    const submodules = [];
    let count = 0;

    for (const item of res.data.tree) {
      if (!item || typeof item.path !== "string") continue;
      let rel = item.path;
      if (prefix) {
        if (!rel.startsWith(prefix)) continue;
        rel = rel.slice(prefix.length);
      }
      if (!rel) continue;
      count++;
      if (count > s.limits.maxTreeEntries) {
        throw mkErr("too_many_files", `repository exceeds maximum tree entry limit (${s.limits.maxTreeEntries})`);
      }
      const mode = String(item.mode || "");
      const type = String(item.type || "");
      if (mode === "120000") { symlinks.push(rel); continue; }
      if (mode === "160000" || type === "commit") { submodules.push(rel); continue; }
      entries.set(rel, {
        path: rel,
        repoPath: subpath ? `${subpath}/${rel}` : rel,
        mode,
        type,
        size: Number.isFinite(Number(item.size)) ? Number(item.size) : 0,
        sha: String(item.sha || ""),
      });
    }
    return { entries, symlinks, submodules, count };
  }

  // ---- Carrier HTTP fetcher (per-device source memory, single-source + single-file hedge, pkg.settings limits) ----
  function carryLane() { return { kind: "http", at: {} }; }

  async function loadSourceStats(k) {
    const s = st(k);
    if (s.sourceStatsLoaded) return s.sourceStats;
    s.sourceStatsLoaded = true;
    const saved = k && k.local ? await k.local.get(SOURCE_STATS_KEY).catch(() => null) : null;
    s.sourceStats = saved && typeof saved === "object" && !Array.isArray(saved) ? safeDict(saved) : Object.create(null);
    return s.sourceStats;
  }

  function scheduleSaveSourceStats(k) {
    const s = st(k);
    if (!k || !k.local || s.sourceStatsTimer) return;
    s.sourceStatsTimer = setTimeout(() => {
      s.sourceStatsTimer = null;
      if (s.sourceStats && k && k.local) {
        k.local.set(SOURCE_STATS_KEY, dictToPlain(s.sourceStats)).catch(() => {});
      }
    }, 300);
    if (s.sourceStatsTimer && typeof s.sourceStatsTimer.unref === "function") s.sourceStatsTimer.unref();
  }

  function noteSourceStats(k, source, bytes, elapsedMs, ok) {
    const s = st(k);
    if (!s.sourceStats) s.sourceStats = Object.create(null);
    const cur = s.sourceStats[source] || { ok: 0, fail: 0, consecFail: 0, ewmaBps: 0, ewmaMs: 0, lastOkAt: 0, lastFailAt: 0 };
    const now = nowMs(k);
    if (ok) {
      cur.ok++;
      cur.consecFail = 0;
      cur.lastOkAt = now;
      const ms = Math.max(1, Number(elapsedMs) || 1);
      cur.ewmaMs = cur.ewmaMs > 0 ? Math.round(cur.ewmaMs * 0.7 + ms * 0.3) : Math.round(ms);
      if (bytes >= 256) {
        const bps = Math.round((bytes * 1000) / ms);
        cur.ewmaBps = cur.ewmaBps > 0 ? Math.round(cur.ewmaBps * 0.7 + bps * 0.3) : bps;
      }
    } else {
      cur.fail++;
      cur.consecFail = (cur.consecFail || 0) + 1;
      cur.lastFailAt = now;
    }
    s.sourceStats[source] = cur;
    scheduleSaveSourceStats(k);
  }

  async function readRuntimeSettings(k) {
    const cfg = (k && k.config && k.config.carry && typeof k.config.carry === "object") ? k.config.carry : {};
    let saved = null;
    if (k && k.local) saved = await k.local.get(["pkg", "settings"]).catch(() => null);
    const srcObj = (cfg.sources && typeof cfg.sources === "object") ? cfg.sources : (saved && saved.sources && typeof saved.sources === "object" ? saved.sources : {});
    const downCapBps = Math.max(0, Math.floor(Number(cfg.downCapBps != null ? cfg.downCapBps : (saved && saved.downCapBps)) || 0));
    const maxConcurrent = Math.max(1, Math.min(8, Math.floor(Number(cfg.maxConcurrent != null ? cfg.maxConcurrent : (saved && saved.maxConcurrent != null ? saved.maxConcurrent : 3))) || 3));
    const allowedHours = cfg.allowedHours !== undefined ? cfg.allowedHours : (saved && saved.allowedHours ? saved.allowedHours : null);
    const metered = cfg.metered || (saved && saved.metered) || "wifi-only";
    const wifiMinBytes = Number(cfg.wifiMinBytes || (saved && saved.wifiMinBytes)) > 0 ? Math.floor(Number(cfg.wifiMinBytes || (saved && saved.wifiMinBytes))) : (2 << 20);
    const keepOldRaw = cfg.keepOld != null ? cfg.keepOld : (saved && saved.keepOld != null ? saved.keepOld : 2);
    const keepOld = Math.max(0, Math.min(10, Math.floor(Number(keepOldRaw))));
    const peerOff = cfg.peerOff === true || srcObj.peer === false;
    return {
      downCapBps,
      maxConcurrent,
      sources: {
        peer: !peerOff,
        http: srcObj.http !== false,
        ipfs: srcObj.ipfs !== false,
        native: srcObj.native !== false,
      },
      allowedHours,
      metered,
      wifiMinBytes,
      keepOld,
    };
  }

  function isBackgroundBlocked(k, cfg, sizeBytes) {
    const C = L().Carry;
    if (cfg.allowedHours && C && typeof C.inAllowedHours === "function" && !C.inAllowedHours(cfg.allowedHours, nowMs(k))) {
      return "hours";
    }
    const metered = !!(k && k.port && typeof k.port._meteredDown === "function" && k.port._meteredDown());
    if (metered) {
      if (cfg.metered === "pause") return "metered";
      if (cfg.metered === "wifi-only" && (sizeBytes == null || sizeBytes > cfg.wifiMinBytes)) return "metered";
    }
    return "";
  }

  /** Exact milliseconds until the next allowedHours.start boundary (0 if already allowed). One-shot timer; no polling. */
  function nextAllowedHourDelayMs(allowedHours, now) {
    const C = L().Carry;
    if (!allowedHours || (C && typeof C.inAllowedHours === "function" && C.inAllowedHours(allowedHours, now))) return 0;
    const stH = Math.floor(Number(allowedHours.start));
    if (!Number.isInteger(stH) || stH < 0 || stH > 23) return 0;
    const d = new Date(now);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), stH, 0, 0, 50);
    if (next.getTime() <= now) next.setDate(next.getDate() + 1);
    return Math.max(50, Math.min(24 * 3600 * 1000 + 1000, next.getTime() - now));
  }

  function clearResumeTimer(k) {
    const s = st(k);
    if (s.resumeTimer) { clearTimeout(s.resumeTimer); s.resumeTimer = null; s.resumeAt = 0; }
  }

  /** Resume any installed GitHub programs with pending background `need` files, or arm ONE timer for next allowed hour. */
  async function scheduleResumeNeed(k) {
    if (!k) return { resumed: 0, scheduledMs: 0, reason: "" };
    const s = st(k);
    clearResumeTimer(k);
    const map = await readInstalled(k);
    const pending = [];
    for (const rec of Object.values(map)) {
      if (!rec || !Array.isArray(rec.needFiles) || !rec.needFiles.length) continue;
      const key = pathKey(rec.path);
      if (s.bgJobs.has(key)) continue;
      const byPath = new Map((Array.isArray(rec.files) ? rec.files : []).map((f) => [f.path, f]));
      let missingSize = 0, hasMissing = false;
      for (const np of rec.needFiles) {
        const f = byPath.get(np);
        if (!f) continue;
        if (!(await k.blobs.has(f.sha256).catch(() => false))) {
          hasMissing = true;
          missingSize = Math.max(missingSize, Number(f.size) || 0);
        }
      }
      if (hasMissing) pending.push({ rec, missingSize });
    }
    if (!pending.length) return { resumed: 0, scheduledMs: 0, reason: "" };

    const cfg = await readRuntimeSettings(k);
    if (cfg.sources && cfg.sources.http === false && cfg.sources.peer === false) {
      return { resumed: 0, scheduledMs: 0, reason: "source_disabled" };
    }
    const maxMiss = pending.reduce((m, x) => Math.max(m, x.missingSize), 0);
    const blocked = isBackgroundBlocked(k, cfg, maxMiss);
    if (!blocked) {
      for (const item of pending) startBackgroundNeed(k, item.rec.path);
      return { resumed: pending.length, scheduledMs: 0, reason: "" };
    }
    if (blocked === "hours") {
      const delay = nextAllowedHourDelayMs(cfg.allowedHours, nowMs(k));
      if (delay > 0) {
        s.resumeAt = nowMs(k) + delay;
        s.resumeTimer = setTimeout(() => {
          s.resumeTimer = null;
          s.resumeAt = 0;
          scheduleResumeNeed(k).catch(() => {});
        }, delay);
        if (s.resumeTimer && typeof s.resumeTimer.unref === "function") s.resumeTimer.unref();
      }
      return { resumed: 0, scheduledMs: delay, reason: "hours" };
    }
    // Blocked by metered link: wait for navigator.connection 'change' or 'pkg.settings' event (zero polling)
    return { resumed: 0, scheduledMs: 0, reason: "metered" };
  }

  function makeDownConsumer(k, cfg) {
    const cap = cfg ? (cfg.downCapBps | 0) : 0;
    if (k && k.port && typeof k.port._bwConsume === "function") {
      if (cap > 0 && k.port._bw && !k.port._bw.downCap) {
        try { k.port.setLimits({ downCapBps: cap }); } catch {}
      }
      return (n, signal) => k.port._bwConsume("down", n, () => !!(signal && signal.aborted));
    }
    const C = L().Carry;
    const pacer = cap > 0 && C && typeof C.createDownPacer === "function" ? C.createDownPacer(cap) : null;
    return async (n, signal) => {
      if (!pacer) return !(signal && signal.aborted);
      return pacer.consume(n, signal);
    };
  }

  function orderedSources(k, urls) {
    const C = L().Carry;
    const lane = carryLane();
    const stats = st(k).sourceStats || Object.create(null);
    const up = [], down = [];
    for (const item of urls) {
      const base = item.source === "raw" ? st(k).endpoints.raw : st(k).endpoints.jsdelivr;
      assertAllowedUrl(k, item.url, base);
      if (C && typeof C.laneIsDown === "function" && C.laneIsDown(lane, item.url)) down.push(item);
      else up.push(item);
    }
    const score = (src) => {
      const stS = stats[src];
      if (!stS) return { rank: 1, bps: 0, ms: 1e9 };
      if ((stS.consecFail || 0) > 0) return { rank: 0, bps: -stS.consecFail, ms: 1e9 };
      if (stS.ok > 0) return { rank: 2, bps: stS.ewmaBps || 0, ms: stS.ewmaMs || 1e9 };
      return { rank: 1, bps: 0, ms: 1e9 };
    };
    if (up.length > 1) {
      up.sort((a, b) => {
        const sa = score(a.source), sb = score(b.source);
        if (sa.rank !== sb.rank) return sb.rank - sa.rank;
        if (sa.rank === 2) {
          if (sa.bps !== sb.bps && Math.max(sa.bps, sb.bps) > 0) return sb.bps - sa.bps;
          if (sa.ms !== sb.ms) return sa.ms - sb.ms;
        }
        return 0;
      });
    }
    return up.concat(down);
  }

  function noteSourceOk(k, url) {
    const C = L().Carry;
    if (C && typeof C.laneSuccess === "function") C.laneSuccess(carryLane(), url);
  }

  function noteSourceFail(k, url, status) {
    const C = L().Carry;
    if (!C || typeof C.laneFail !== "function") return;
    if (status === 404 || status === 410 || status === 413) return;
    C.laneFail(carryLane(), url);
  }

  function rememberBlobSource(k, hash, url) {
    if (k && k.port && typeof k.port._rememberCarry === "function") {
      try { k.port._rememberCarry(hash, "http", url); return; } catch {}
    }
    if (k && k.local) k.local.set(["pkg", "from", hash], { kind: "http", ref: url }).catch(() => {});
  }

  function registerPublicBlob(k, hash) {
    if (k && k.port && typeof k.port.registerPublicHash === "function" && SHA256_RE.test(String(hash || ""))) {
      try { k.port.registerPublicHash(hash); } catch {}
    }
  }

  /**
   * Single-source fetch with switch on failure or clear stall; allows at most ONE hedged slow
   * file at a time across the kernel, and immediately cancels the losing request on win.
   */
  async function fetchSingleOrHedge(k, list, runOne, opts) {
    const o = obj(opts);
    const s = st(k);
    if (!list.length) throw mkErr("fetch_failed", "no sources available");
    const hedgeMs = Math.max(20, Number(o.hedgeDelayMs != null ? o.hedgeDelayMs : s.limits.hedgeDelayMs) || 2500);
    const errs = [];
    const primary = list[0];
    const secondary = list.length > 1 ? list[1] : null;
    const ctrl0 = new AbortController();
    let ctrl1 = null;
    let hedgeStarted = false;
    let hedgeHeld = false;
    let won = false;
    let lastByteAt = nowMs(k);
    const touch = () => { lastByteAt = nowMs(k); };

    const releaseHedge = () => {
      if (hedgeHeld) { hedgeHeld = false; s.hedgeBusy = false; }
    };

    const pickErr = () => errs.find((e) => e.code === "hash_mismatch" || e.code === "lying_size" || e.code === "html_response" || e.code === "oversized")
      || errs.find((e) => e.code !== "not_found")
      || errs[0]
      || mkErr("fetch_failed", "all sources failed");

    return new Promise((resolve, reject) => {
      let pending = 1;
      let hedgeTimer = null;

      const clearTimer = () => { if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; } };

      const finishWin = (res, loserCtrl) => {
        if (won) return;
        won = true;
        clearTimer();
        releaseHedge();
        if (loserCtrl) { try { loserCtrl.abort(); } catch {} }
        resolve(res);
      };

      const startSecondary = (asHedge) => {
        if (!secondary || hedgeStarted || won) return false;
        hedgeStarted = true;
        if (asHedge) { s.hedgeBusy = true; hedgeHeld = true; }
        ctrl1 = new AbortController();
        pending++;
        const t1 = nowMs(k);
        runOne(secondary, ctrl1, touch).then((res) => {
          noteSourceStats(k, secondary.source, res.size != null ? res.size : (res.bytes ? res.bytes.length : 0), nowMs(k) - t1, true);
          if (asHedge) noteSourceStats(k, primary.source, 0, nowMs(k) - t0, false);
          finishWin(res, ctrl0);
        }, (err) => {
          if (won) return;
          noteSourceStats(k, secondary.source, 0, nowMs(k) - t1, false);
          errs.push(err);
          pending--;
          if (pending <= 0) { clearTimer(); releaseHedge(); reject(pickErr()); }
        });
        return true;
      };

      const armHedge = () => {
        if (!secondary || hedgeStarted || won) return;
        const wait = Math.max(10, hedgeMs - (nowMs(k) - lastByteAt));
        hedgeTimer = setTimeout(() => {
          hedgeTimer = null;
          if (won || hedgeStarted) return;
          if (nowMs(k) - lastByteAt < hedgeMs) { armHedge(); return; }
          if (s.hedgeBusy) {
            hedgeTimer = setTimeout(() => { hedgeTimer = null; armHedge(); }, Math.min(250, hedgeMs));
            return;
          }
          startSecondary(true);
        }, wait);
      };

      const t0 = nowMs(k);
      if (secondary) armHedge();

      runOne(primary, ctrl0, touch).then((res) => {
        noteSourceStats(k, primary.source, res.size != null ? res.size : (res.bytes ? res.bytes.length : 0), nowMs(k) - t0, true);
        finishWin(res, ctrl1);
      }, (err) => {
        if (won) return;
        clearTimer();
        noteSourceStats(k, primary.source, 0, nowMs(k) - t0, false);
        errs.push(err);
        pending--;
        if (secondary && !hedgeStarted) {
          startSecondary(false);
          return;
        }
        if (pending <= 0) { releaseHedge(); reject(pickErr()); }
      });
    });
  }

  /** Fetch small/unhashed bytes (e.g. eus.json or single-JS fallback) using single preferred source + fallback/hedge. */
  async function fetchRawBytesRace(k, urls, opts) {
    const o = obj(opts);
    await loadSourceStats(k);
    const maxBytes = o.maxBytes || st(k).limits.maxManifestBytes;
    const expectSize = o.expectSize != null ? o.expectSize : null;
    const allowHtml = !!o.allowHtml;
    const list = orderedSources(k, urls);
    const timeoutMs = o.timeoutMs || st(k).limits.apiTimeoutMs;

    const runOne = async (item, ctrl, touch) => {
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await doFetch(k, item.url, {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          signal: ctrl.signal,
        });
        touch();
        if (!r.ok) {
          noteSourceFail(k, item.url, r.status | 0);
          throw mkErr(r.status === 404 || r.status === 410 ? "not_found" : "http_error", `${item.source} returned HTTP ${r.status}`, { status: r.status | 0 });
        }
        if (!allowHtml && isHtmlContentType(r.headers.get("content-type"))) {
          throw mkErr("html_response", `${item.source} returned HTML instead of bytes`);
        }
        const clHeader = r.headers.get("content-length");
        if (clHeader != null && clHeader !== "") {
          const cl = Number(clHeader);
          if (tooLong(cl, maxBytes)) {
            throw mkErr("oversized", `${item.source} Content-Length exceeds limit`);
          }
          if (expectSize != null && tooLong(cl, expectSize)) {
            throw mkErr("lying_size", `${item.source} Content-Length (${cl}) != expected (${expectSize})`);
          }
        }
        const bytes = await readResponseBounded(r, expectSize != null ? Math.min(maxBytes, expectSize) : maxBytes, allowHtml);
        touch();
        if (expectSize != null && bytes.length !== expectSize) {
          throw mkErr("lying_size", `${item.source} delivered ${bytes.length} bytes, expected ${expectSize}`);
        }
        noteSourceOk(k, item.url);
        return { bytes, source: item.source, url: item.url, size: bytes.length };
      } catch (e) {
        if (!e || !e.code) noteSourceFail(k, item.url, 0);
        throw (e && e.code) ? e : mkErr(ctrl.signal.aborted ? "timeout" : "network", `${item.source}: ${(e && e.message) || e}`);
      } finally {
        clearTimeout(t);
      }
    };

    return fetchSingleOrHedge(k, list, runOne, o);
  }

  function parseContentRange(header) {
    const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(header || "").trim());
    if (!m) return null;
    return { start: Number(m[1]), end: Number(m[2]), total: m[3] === "*" ? null : Number(m[3]) };
  }

  /**
   * Fetch one content-addressed file into k.blobs:
   * 1. Reuse existing verified blob if k.blobs.has(sha256) (0 network bytes).
   * 2. Ask connected peers by hash via Port when sources.peer !== false.
   * 3. Small files: single preferred source + single-file hedge on stall/failure with streaming SHA-256 + downCapBps.
   * 4. Large files: stream into k.blobs.putPart with Range resume across sources + downCapBps, then
   *    verify full SHA-256 via k.blobs.assemble before committing to blob/<sha256>.
   */
  async function fetchFileToBlob(k, file, urls, opts) {
    const o = obj(opts);
    const s = st(k);
    await loadSourceStats(k);
    const cfg = o.settings || await readRuntimeSettings(k);
    const hash = file.sha256;
    const size = file.size;
    const allowHtml = HTML_EXTS.has(extOf(file.path));
    const onChunk = typeof o.onChunk === "function" ? o.onChunk : null;
    const paceDown = o.paceDown || makeDownConsumer(k, cfg);

    // 1. Content-addressed reuse
    if (await k.blobs.has(hash)) {
      const existing = await k.blobs.get(hash).catch(() => null);
      if (existing && existing.length === size) {
        registerPublicBlob(k, hash);
        if (onChunk) onChunk(size, "cache", false, true);
        return { hash, size, source: "cache", reused: true, resumed: false, downloaded: 0, url: "" };
      }
      if (existing) await k.blobs.del(hash).catch(() => {});
    }

    // 2. Zero-byte file special case (BlobStore.ingestFromReader treats 0 chunks as null)
    if (size === 0) {
      const emptyHash = U().hex(await U().sha256(new Uint8Array(0)));
      if (hash !== emptyHash) throw mkErr("hash_mismatch", `${file.path}: expected hash does not match 0-byte file`);
      if (cfg.sources && cfg.sources.http === false) throw mkErr("source_disabled", "HTTP downloads are disabled in settings");
      const got = await fetchRawBytesRace(k, urls, { expectSize: 0, maxBytes: 0, allowHtml });
      const stored = await k.blobs.put(new Uint8Array(0));
      if (stored !== hash) throw mkErr("hash_mismatch", `${file.path}: empty blob hash mismatch`);
      registerPublicBlob(k, hash);
      rememberBlobSource(k, hash, got.url);
      if (onChunk) onChunk(0, got.source, false, false);
      return { hash, size: 0, source: got.source, reused: false, resumed: false, downloaded: 0, url: got.url };
    }

    // 3. Peer fast-path by hash when Port has connected peers and sources.peer !== false
    const peerAllowed = !(cfg.sources && cfg.sources.peer === false);
    const hasConnectedPeers = !!(peerAllowed && k.port && k.port.running && k.p2p && k.p2p.byPub && k.p2p.byPub.size > 0);
    if (hasConnectedPeers && typeof k.port.wantHash === "function") {
      // If HTTP is disabled OR a peer is known/connected, ask peer first (fast local/LAN, or only option if HTTP is off or 404)
      const knownHolder = !!(k.port._hashPeers && k.port._hashPeers.get(hash) && k.port._hashPeers.get(hash).size);
      if (knownHolder || (cfg.sources && cfg.sources.http === false)) {
        const pw = await k.port.wantHash(hash, o.targetSegs || [], { timeoutMs: knownHolder ? 2500 : 3000, signal: o.signal }).catch(() => ({ ok: false }));
        if (pw && pw.ok && await k.blobs.has(hash).catch(() => false)) {
          registerPublicBlob(k, hash);
          if (onChunk) onChunk(size, "peer", false, false);
          return { hash, size, source: "peer", reused: false, resumed: false, downloaded: size, url: "" };
        }
      }
    }

    if (cfg.sources && cfg.sources.http === false) {
      throw mkErr("source_disabled", "HTTP downloads are disabled in settings");
    }

    const list = orderedSources(k, urls);
    const useRange = size > s.limits.rangeThreshold && typeof k.blobs.putPart === "function" && typeof k.blobs.assemble === "function";

    try {
      const res = useRange
        ? await fetchLargeFileResumable(k, file, list, allowHtml, onChunk, Object.assign({}, o, { paceDown }))
        : await fetchSmallFileRace(k, file, list, allowHtml, onChunk, Object.assign({}, o, { paceDown }));
      registerPublicBlob(k, hash);
      return res;
    } catch (httpErr) {
      // If HTTP failed (e.g. repo gone 404!) and we have connected peers, give peers a chance to serve by hash!
      if (hasConnectedPeers && typeof k.port.wantHash === "function") {
        const pw = await k.port.wantHash(hash, o.targetSegs || [], { timeoutMs: 2500, signal: o.signal }).catch(() => ({ ok: false }));
        if (pw && pw.ok && await k.blobs.has(hash).catch(() => false)) {
          registerPublicBlob(k, hash);
          if (onChunk) onChunk(size, "peer", false, false);
          return { hash, size, source: "peer", reused: false, resumed: false, downloaded: size, url: "" };
        }
      }
      throw httpErr;
    }
  }

  async function fetchSmallFileRace(k, file, list, allowHtml, onChunk, opts) {
    const hash = file.sha256;
    const size = file.size;
    const timeoutMs = opts.timeoutMs || st(k).limits.fetchTimeoutMs;
    const paceDown = opts.paceDown || (async () => true);
    const extSignal = opts.signal;
    let maxReported = 0;
    const reportProgress = (totalGot, source) => {
      if (totalGot > maxReported) {
        const delta = totalGot - maxReported;
        maxReported = totalGot;
        if (onChunk) onChunk(delta, source, false, false);
      }
    };

    const runOne = async (item, ctrl, touch) => {
      const onExtAbort = () => ctrl.abort();
      if (extSignal) {
        if (extSignal.aborted) { ctrl.abort(); throw mkErr("aborted", "aborted"); }
        extSignal.addEventListener("abort", onExtAbort, { once: true });
      }
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await doFetch(k, item.url, {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          signal: ctrl.signal,
        });
        touch();
        if (!r.ok) {
          noteSourceFail(k, item.url, r.status | 0);
          throw mkErr(r.status === 404 || r.status === 410 ? "not_found" : "http_error", `${item.source} HTTP ${r.status}`, { status: r.status | 0 });
        }
        if (!allowHtml && isHtmlContentType(r.headers.get("content-type"))) {
          throw mkErr("html_response", `${file.path}: ${item.source} returned HTML`);
        }
        const clHeader = r.headers.get("content-length");
        if (clHeader != null && clHeader !== "") {
          const cl = Number(clHeader);
          if (tooLong(cl, size)) {
            throw mkErr("lying_size", `${file.path}: ${item.source} Content-Length ${cl} != declared ${size}`);
          }
        }
        const H = U().sha256Stream();
        const chunks = [];
        let got = 0;
        if (r.body && typeof r.body.getReader === "function") {
          const reader = r.body.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              touch();
              const chunk = U().toU8(value);
              if (!chunks.length && !allowHtml && looksLikeHtmlBytes(chunk)) {
                await reader.cancel().catch(() => {});
                throw mkErr("html_response", `${file.path}: ${item.source} returned HTML body`);
              }
              got += chunk.length;
              if (got > size) {
                await reader.cancel().catch(() => {});
                throw mkErr("lying_size", `${file.path}: ${item.source} streamed more than declared ${size} bytes`);
              }
              if (!(await paceDown(chunk.length, ctrl.signal))) {
                await reader.cancel().catch(() => {});
                throw mkErr("aborted", "aborted");
              }
              touch();
              H.update(chunk);
              chunks.push(chunk);
              reportProgress(got, item.source);
            }
          } finally {
            try { reader.releaseLock(); } catch {}
          }
        } else {
          const all = U().toU8(await r.arrayBuffer());
          touch();
          if (!allowHtml && looksLikeHtmlBytes(all)) throw mkErr("html_response", `${file.path}: ${item.source} returned HTML body`);
          if (all.length !== size) throw mkErr("lying_size", `${file.path}: ${item.source} size ${all.length} != declared ${size}`);
          if (!(await paceDown(all.length, ctrl.signal))) throw mkErr("aborted", "aborted");
          H.update(all);
          chunks.push(all);
          got = all.length;
          reportProgress(got, item.source);
        }
        if (got !== size) throw mkErr("lying_size", `${file.path}: ${item.source} truncated (${got}/${size} bytes)`);
        const digest = U().hex(H.digest());
        if (digest !== hash) throw mkErr("hash_mismatch", `${file.path}: SHA-256 mismatch from ${item.source}`);
        const bytes = chunks.length === 1 ? chunks[0] : U().concat(...chunks);
        const ingested = L().Carry && typeof L().Carry.ingest === "function"
          ? await L().Carry.ingest(k.blobs, hash, bytes)
          : (await k.blobs.put(bytes)) === hash;
        if (!ingested) throw mkErr("hash_mismatch", `${file.path}: blob ingest verification failed`);
        noteSourceOk(k, item.url);
        rememberBlobSource(k, hash, item.url);
        return { hash, size, source: item.source, reused: false, resumed: false, downloaded: size, url: item.url };
      } catch (e) {
        if (!e || !e.code) noteSourceFail(k, item.url, 0);
        throw (e && e.code) ? e : mkErr(ctrl.signal.aborted ? "timeout" : "network", `${item.source}: ${(e && e.message) || e}`);
      } finally {
        clearTimeout(t);
        if (extSignal) { try { extSignal.removeEventListener("abort", onExtAbort); } catch {} }
      }
    };

    return fetchSingleOrHedge(k, list, runOne, opts);
  }

  async function fetchLargeFileResumable(k, file, list, allowHtml, onChunk, opts) {
    const hash = file.sha256;
    const size = file.size;
    const s = st(k);
    const chunkBytes = Math.max(1024, opts.chunkBytes || s.limits.chunkBytes);
    const totalParts = Math.ceil(size / chunkBytes);
    const timeoutMs = opts.timeoutMs || s.limits.fetchTimeoutMs;
    const paceDown = opts.paceDown || (async () => true);
    const extSignal = opts.signal;

    let prog = await k.blobs.progress(hash).catch(() => null);
    if (prog && prog.total && prog.total !== totalParts) {
      await k.blobs.clearPartial(hash).catch(() => {});
      prog = null;
    }
    const have = new Set(prog && Array.isArray(prog.have) ? prog.have : []);
    let resumed = have.size > 0;
    let alreadyHaveBytes = 0;
    for (const seq of have) {
      const partLen = seq === totalParts - 1 ? size - seq * chunkBytes : chunkBytes;
      alreadyHaveBytes += Math.max(0, partLen);
    }
    if (alreadyHaveBytes > 0 && onChunk) onChunk(alreadyHaveBytes, "cache", true, true);

    let downloaded = 0;
    let lastSource = list[0] ? list[0].source : "raw";
    let lastUrl = list[0] ? list[0].url : "";
    let lastErr = null;

    const nextMissingRun = () => {
      let start = -1;
      for (let i = 0; i < totalParts; i++) {
        if (!have.has(i)) { start = i; break; }
      }
      if (start < 0) return null;
      let end = start;
      while (end + 1 < totalParts && !have.has(end + 1)) end++;
      return { start, end };
    };

    for (let si = 0; si < list.length; si++) {
      const item = list[si];
      let forceFullGet = false;
      while (have.size < totalParts) {
        const run = forceFullGet ? { start: 0, end: totalParts - 1 } : nextMissingRun();
        if (!run) break;
        const startByte = run.start * chunkBytes;
        const endByte = Math.min(size - 1, (run.end + 1) * chunkBytes - 1);
        const wantLen = endByte - startByte + 1;
        const useRangeHeader = !forceFullGet && (startByte > 0 || endByte < size - 1);

        const ctrl = new AbortController();
        const onExtAbort = () => ctrl.abort();
        if (extSignal) {
          if (extSignal.aborted) throw mkErr("aborted", "aborted");
          extSignal.addEventListener("abort", onExtAbort, { once: true });
        }
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        const tReq = nowMs(k);
        try {
          const headers = useRangeHeader ? { Range: `bytes=${startByte}-${endByte}` } : {};
          const r = await doFetch(k, item.url, {
            method: "GET",
            headers,
            redirect: "error",
            credentials: "omit",
            signal: ctrl.signal,
          });
          if (r.status === 416) {
            await k.blobs.clearPartial(hash).catch(() => {});
            have.clear();
            forceFullGet = true;
            continue;
          }
          if (!r.ok && r.status !== 206) {
            noteSourceFail(k, item.url, r.status | 0);
            lastErr = mkErr(r.status === 404 ? "not_found" : "http_error", `${item.source} HTTP ${r.status}`, { status: r.status | 0 });
            break;
          }
          if (!allowHtml && isHtmlContentType(r.headers.get("content-type"))) {
            lastErr = mkErr("html_response", `${file.path}: ${item.source} returned HTML`);
            break;
          }

          let streamStartSeq = run.start;
          let streamWantLen = wantLen;
          if (r.status === 206) {
            const cr = parseContentRange(r.headers.get("content-range"));
            if (!cr || cr.start !== startByte || cr.end !== endByte || (cr.total != null && cr.total !== size)) {
              lastErr = mkErr("lying_size", `${file.path}: ${item.source} invalid Content-Range`);
              break;
            }
          } else {
            // Host returned 200 OK (ignored Range or fresh download) -> stream full file from byte 0
            streamStartSeq = 0;
            streamWantLen = size;
            const clHeader = r.headers.get("content-length");
            if (clHeader != null && clHeader !== "") {
              const cl = Number(clHeader);
              if (tooLong(cl, size)) {
                lastErr = mkErr("lying_size", `${file.path}: ${item.source} Content-Length ${cl} != declared ${size}`);
                break;
              }
            }
          }

          let curSeq = streamStartSeq;
          let buf = new Uint8Array(chunkBytes);
          let bufLen = 0;
          let received = 0;
          let checkedHead = streamStartSeq > 0;
          const partSizeOf = (seq) => (seq === totalParts - 1 ? size - seq * chunkBytes : chunkBytes);

          const feed = async (chunk) => {
            if (!checkedHead) {
              checkedHead = true;
              if (!allowHtml && looksLikeHtmlBytes(chunk)) {
                throw mkErr("html_response", `${file.path}: ${item.source} returned HTML body`);
              }
            }
            received += chunk.length;
            if (received > streamWantLen) {
              throw mkErr("lying_size", `${file.path}: ${item.source} streamed more bytes than declared (${size})`);
            }
            if (!(await paceDown(chunk.length, ctrl.signal))) {
              throw mkErr("aborted", "aborted");
            }
            downloaded += chunk.length;
            if (onChunk) onChunk(chunk.length, item.source, useRangeHeader && r.status === 206, false);

            let off = 0;
            while (off < chunk.length) {
              const need = partSizeOf(curSeq) - bufLen;
              const take = Math.min(need, chunk.length - off);
              buf.set(chunk.subarray(off, off + take), bufLen);
              bufLen += take;
              off += take;
              if (bufLen === partSizeOf(curSeq)) {
                const part = bufLen === chunkBytes ? buf.slice() : buf.subarray(0, bufLen).slice();
                await k.blobs.putPart(hash, curSeq, totalParts, part);
                have.add(curSeq);
                curSeq++;
                bufLen = 0;
              }
            }
          };

          if (r.body && typeof r.body.getReader === "function") {
            const reader = r.body.getReader();
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                await feed(U().toU8(value));
              }
            } catch (e) {
              await reader.cancel().catch(() => {});
              throw e;
            } finally {
              try { reader.releaseLock(); } catch {}
            }
          } else {
            await feed(U().toU8(await r.arrayBuffer()));
          }

          if (received !== streamWantLen) {
            lastErr = mkErr("truncated", `${file.path}: ${item.source} ended early (${received}/${streamWantLen})`);
            noteSourceFail(k, item.url, 0);
            resumed = have.size > 0;
            break; // try next source from remaining missing parts!
          }
          lastSource = item.source;
          lastUrl = item.url;
          noteSourceOk(k, item.url);
          noteSourceStats(k, item.source, received, nowMs(k) - tReq, true);
        } catch (e) {
          noteSourceStats(k, item.source, 0, nowMs(k) - tReq, false);
          if (e && (e.code === "lying_size" || e.code === "html_response" || e.code === "aborted")) {
            lastErr = e;
            break;
          }
          noteSourceFail(k, item.url, 0);
          lastErr = (e && e.code) ? e : mkErr(ctrl.signal.aborted ? "timeout" : "network", `${item.source}: ${(e && e.message) || e}`);
          resumed = have.size > 0;
          break; // keep completed parts and resume on next source!
        } finally {
          clearTimeout(t);
          if (extSignal) { try { extSignal.removeEventListener("abort", onExtAbort); } catch {} }
        }
      }

      if (have.size === totalParts) {
        const assembled = await k.blobs.assemble(hash);
        if (assembled === hash) {
          rememberBlobSource(k, hash, lastUrl);
          return { hash, size, source: lastSource, reused: false, resumed, downloaded, url: lastUrl };
        }
        // Hash mismatch after full assembly — assemble() cleared partials; retry next source from scratch!
        have.clear();
        resumed = false;
        lastErr = mkErr("hash_mismatch", `${file.path}: SHA-256 mismatch after streaming assembly from ${item.source}`);
      }
    }

    throw lastErr || mkErr("fetch_failed", `${file.path}: failed to download from all sources`);
  }

  // ---- Manifest validation & single-JS fallback ---------------------------------------------
  function assertNoExternalFields(node, where) {
    if (!node || typeof node !== "object") return;
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_HOST_FIELDS.has(key)) {
        throw mkErr("external_host", `${where} must not name external source field "${key}"`);
      }
      const val = node[key];
      if (typeof val === "string" && /^\s*(?:https?:|ftp:|file:|data:|javascript:|\/\/)/i.test(val)) {
        if (key !== "description" && key !== "notes") {
          throw mkErr("external_host", `${where}.${key} must not contain an external URL`);
        }
      }
    }
  }

  function normLimitsClean(raw) {
    if (raw == null) return undefined;
    if (raw === "none") return "none";
    if (typeof raw !== "object" || Array.isArray(raw)) throw mkErr("bad_manifest", "limits must be 'none' or an object");
    scanNoProto(raw, 0);
    if (L().Gate && typeof L().Gate.normLimits === "function") {
      const n = L().Gate.normLimits(raw);
      if (n.zero) return "none";
      const out = {};
      if (n.deny && n.deny.size) out.deny = [...n.deny];
      if (n.reach) out.reach = n.reach;
      return Object.keys(out).length ? out : undefined;
    }
    const out = {};
    if (raw.zero === true) return "none";
    if (Array.isArray(raw.deny)) out.deny = raw.deny.map((x) => cleanStr(x, 32)).filter(Boolean);
    if (raw.reach && typeof raw.reach === "object" && !Array.isArray(raw.reach)) {
      const r = {};
      if (Array.isArray(raw.reach.read)) r.read = raw.reach.read.map((x) => cleanStr(x, 128)).filter(Boolean);
      if (Array.isArray(raw.reach.write)) r.write = raw.reach.write.map((x) => cleanStr(x, 128)).filter(Boolean);
      if (r.read || r.write) out.reach = r;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function validateManifest(k, raw, tree) {
    const lim = st(k).limits;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw mkErr("bad_manifest", "manifest must be a JSON object");
    }
    scanNoProto(raw, 0);
    assertNoExternalFields(raw, "manifest");

    const v = raw.v;
    if (v !== MANIFEST_V && v !== 1) {
      throw mkErr("bad_manifest", `unsupported manifest version "${String(v)}" (expected "${MANIFEST_V}")`);
    }
    const name = cleanStr(raw.name, 80);
    if (!name) throw mkErr("bad_manifest", "manifest.name is required");
    const version = cleanStr(raw.version, 40);
    if (!version) throw mkErr("bad_manifest", "manifest.version is required");
    const kind = raw.kind != null ? String(raw.kind).trim().toLowerCase() : "app";
    if (!ALLOWED_KINDS.has(kind)) throw mkErr("bad_manifest", "unsupported manifest.kind: " + kind);

    const minAbi = raw.minAbi != null ? Number(raw.minAbi) : 0;
    if (raw.minAbi != null && (!Number.isSafeInteger(minAbi) || minAbi < 0 || minAbi > 1000000)) {
      throw mkErr("bad_manifest", "manifest.minAbi must be a non-negative integer");
    }

    if (!Array.isArray(raw.files) || raw.files.length === 0) {
      throw mkErr("bad_manifest", "manifest.files must be a non-empty array");
    }
    if (raw.files.length > lim.maxFiles) {
      throw mkErr("too_many_files", `manifest lists ${raw.files.length} files (limit ${lim.maxFiles})`);
    }

    const files = [];
    const byPath = new Map();
    const byLower = new Set();
    let totalBytes = 0;

    for (let i = 0; i < raw.files.length; i++) {
      const f = raw.files[i];
      if (!f || typeof f !== "object" || Array.isArray(f)) {
        throw mkErr("bad_manifest", `manifest.files[${i}] must be an object`);
      }
      assertNoExternalFields(f, `manifest.files[${i}]`);
      if (f.mode === "120000" || f.type === "symlink" || f.symlink === true) {
        throw mkErr("symlink_forbidden", `manifest.files[${i}] is a symlink`);
      }
      if (f.mode === "160000" || f.type === "submodule" || f.type === "gitlink" || f.type === "commit") {
        throw mkErr("submodule_forbidden", `manifest.files[${i}] is a submodule`);
      }

      const rel = assertRelPath(f.path, `files[${i}].path`);
      const lower = rel.toLowerCase();
      if (byPath.has(rel) || byLower.has(lower)) {
        throw mkErr("bad_manifest", "duplicate file path in manifest: " + rel);
      }
      if (typeof f.size !== "number" || !Number.isSafeInteger(f.size) || f.size < 0) {
        throw mkErr("bad_manifest", `invalid size for ${rel}`);
      }
      if (f.size > lim.maxFileBytes) {
        throw mkErr("oversized", `${rel} exceeds max file size (${lim.maxFileBytes} bytes)`);
      }
      totalBytes += f.size;
      if (totalBytes > lim.maxTotalBytes) {
        throw mkErr("oversized", `total package size exceeds limit (${lim.maxTotalBytes} bytes)`);
      }
      const sha = String(f.sha256 || "").trim().toLowerCase();
      if (!SHA256_RE.test(sha)) throw mkErr("bad_manifest", `invalid sha256 for ${rel}`);

      // Cross-check against immutable git tree: defeats symlinks, submodules, missing files, and lying sizes!
      if (tree) {
        if (tree.symlinks.includes(rel)) throw mkErr("symlink_forbidden", `${rel} is a git symlink`);
        if (tree.submodules.includes(rel)) throw mkErr("submodule_forbidden", `${rel} is a git submodule`);
        const te = tree.entries.get(rel);
        if (!te) throw mkErr("missing_in_tree", `${rel} does not exist in pinned commit tree`);
        if (te.type !== "blob" || (te.mode !== "100644" && te.mode !== "100755")) {
          throw mkErr("bad_tree_entry", `${rel} is not a regular file (mode ${te.mode}, type ${te.type})`);
        }
        if (te.size !== f.size) {
          throw mkErr("lying_size", `${rel}: manifest size (${f.size}) != git blob size (${te.size})`);
        }
      }

      const norm = { path: rel, size: f.size, sha256: sha, mime: mimeForPath(rel, f.mime) };
      files.push(norm);
      byPath.set(rel, norm);
      byLower.add(lower);
    }

    // Entry file
    let entry = raw.entry != null ? assertRelPath(raw.entry, "entry") : "";
    if (!entry) {
      if (byPath.has("app.js")) entry = "app.js";
      else if (byPath.has("index.js")) entry = "index.js";
      else if (files.length === 1) entry = files[0].path;
      else throw mkErr("bad_manifest", "manifest.entry is required when multiple files exist");
    }
    const entryFile = byPath.get(entry);
    if (!entryFile) throw mkErr("bad_manifest", `manifest.entry "${entry}" must be listed in files`);
    const entryExt = extOf(entry);
    if (entryExt && entryExt !== "js" && entryExt !== "html" && entryExt !== "htm") {
      throw mkErr("bad_manifest", `manifest.entry must be .js, .html, or extensionless (got .${entryExt})`);
    }
    if ((entryExt === "js" || !entryExt) && entryFile.size > lim.maxSrcBytes) {
      throw mkErr("oversized", `entry JS exceeds ${lim.maxSrcBytes} bytes`);
    }

    // Optional icon
    let icon = "";
    if (raw.icon != null && raw.icon !== "") {
      icon = assertRelPath(raw.icon, "icon");
      const iconFile = byPath.get(icon);
      if (!iconFile) throw mkErr("bad_manifest", `manifest.icon "${icon}" must be listed in files`);
      if (iconFile.size > lim.maxIconBytes) throw mkErr("oversized", `icon exceeds ${lim.maxIconBytes} bytes`);
    }

    // Optional languages map ({ "en": "lang/en.json", ... }) or BCP 47 list (["en", ...])
    const languages = Object.create(null);
    if (raw.languages != null) {
      if (Array.isArray(raw.languages)) {
        for (const tagRaw of raw.languages) {
          const tag = String(tagRaw || "").trim();
          if (!BCP47_RE.test(tag) || tag.length > 32 || PROTO_KEYS.has(tag.toLowerCase())) {
            throw mkErr("bad_manifest", "invalid BCP 47 language tag: " + tag);
          }
          const rel = `.lang/${tag}.json`;
          const lf = byPath.get(rel) || byPath.get(`lang/${tag}.json`);
          if (!lf) throw mkErr("bad_manifest", `language "${tag}" file not found in manifest.files`);
          if (lf.size > lim.maxLangBytes) throw mkErr("oversized", `language file for ${tag} exceeds limit`);
          languages[tag] = lf.path;
        }
      } else if (typeof raw.languages === "object") {
        for (const tag of Object.keys(raw.languages)) {
          if (PROTO_KEYS.has(tag.toLowerCase()) || !BCP47_RE.test(tag) || tag.length > 32) {
            throw mkErr("bad_manifest", "invalid BCP 47 language tag: " + tag);
          }
          const rel = assertRelPath(raw.languages[tag], `languages.${tag}`);
          const lf = byPath.get(rel);
          if (!lf) throw mkErr("bad_manifest", `language file "${rel}" must be listed in files`);
          if (lf.size > lim.maxLangBytes) throw mkErr("oversized", `language file "${rel}" exceeds limit`);
          languages[tag] = rel;
        }
      } else {
        throw mkErr("bad_manifest", "manifest.languages must be an object or array");
      }
    }

    // Optional need list (relative paths, no traversal out of install root)
    const needMax = Math.max(256, (L().Node && L().Node.NEED_MAX) || 64);
    const need = [];
    if (raw.need != null) {
      if (!Array.isArray(raw.need)) throw mkErr("bad_manifest", "manifest.need must be an array");
      for (const item of raw.need.slice(0, needMax)) {
        const rel = String(item || "").trim();
        if (!rel) continue;
        const trimmed = rel.endsWith("/**") ? rel.slice(0, -3) : rel;
        if (trimmed) assertRelPath(trimmed, "need");
        if (!need.includes(rel)) need.push(rel);
      }
    }

    // Optional start set: files required before the program is openable.
    // When omitted, all manifest files are part of start (backwards-compatible with simple packs).
    const stripPkgPrefix = (p) => String(p || "").replace(/^\.pkg\//, "");
    const hasPhasedStart = Array.isArray(raw.start);
    const startSet = new Set();
    const start = [];
    const addStart = (relPath) => {
      const p = stripPkgPrefix(relPath);
      if (!p || startSet.has(p)) return;
      if (!byPath.has(p)) return;
      startSet.add(p);
      start.push(p);
    };
    if (hasPhasedStart) {
      addStart(entry);
      if (icon) addStart(icon);
      for (const item of raw.start) {
        const rel = assertRelPath(stripPkgPrefix(item), "start");
        if (!byPath.has(rel)) throw mkErr("bad_manifest", `manifest.start file "${rel}" must be listed in files`);
        addStart(rel);
      }
    } else {
      for (const f of files) addStart(f.path);
    }

    // Background need files: files named by manifest.need (excluding start)
    const needFiles = [];
    const needFileSet = new Set();
    const addNeedFile = (p) => {
      if (!p || startSet.has(p) || needFileSet.has(p) || !byPath.has(p)) return;
      needFileSet.add(p);
      needFiles.push(p);
    };
    if (hasPhasedStart) {
      for (const item of need) {
        const norm = stripPkgPrefix(item);
        if (norm.endsWith("/**")) {
          const pre = norm.slice(0, -2);
          for (const f of files) if (!pre || f.path.startsWith(pre)) addNeedFile(f.path);
        } else if (byPath.has(norm)) {
          addNeedFile(norm);
        }
      }
    }

    let startBytes = 0;
    for (const p of start) startBytes += byPath.get(p).size;
    let needBytes = 0;
    for (const p of needFiles) needBytes += byPath.get(p).size;

    const limits = normLimitsClean(raw.limits);
    const shelf = Array.isArray(raw.shelf) ? raw.shelf.map((x) => cleanStr(x, 40)).filter(Boolean).slice(0, 4) : undefined;
    const copyCapList = (arr) => (Array.isArray(arr) ? arr.map((x) => cleanStr(x, 32).toLowerCase()).filter(Boolean).slice(0, 32) : undefined);

    return {
      v: MANIFEST_V,
      name,
      version,
      kind,
      description: cleanStr(raw.description || raw.desc, 400),
      notes: cleanStr(raw.notes, 600),
      entry,
      icon,
      minAbi: minAbi || undefined,
      limits,
      start,
      need,
      needFiles,
      hasPhasedStart,
      startBytes,
      needBytes,
      languages: dictToPlain(languages),
      shelf,
      provides: Array.isArray(raw.provides) ? raw.provides.slice(0, 16) : undefined,
      caps: copyCapList(raw.caps),
      ask: copyCapList(raw.ask),
      uses: copyCapList(raw.uses),
      permissions: copyCapList(raw.permissions),
      chatAction: raw.chatAction && typeof raw.chatAction === "object" ? raw.chatAction : undefined,
      background: raw.background === true ? true : undefined,
      autostart: raw.autostart === true ? true : undefined,
      restorable: raw.restorable === true ? true : undefined,
      files,
      totalBytes,
      synthesized: false,
    };
  }

  /** Safe fallback for a simple single-JS repo without eus.json. */
  async function synthesizeSingleJs(k, src, commit, ref, tree) {
    const lim = st(k).limits;
    if (tree.symlinks.length) throw mkErr("symlink_forbidden", `repo contains symlink (${tree.symlinks[0]}); add ${MANIFEST_FILE} or remove symlinks`);
    if (tree.submodules.length) throw mkErr("submodule_forbidden", `repo contains submodule (${tree.submodules[0]}); cannot auto-install without ${MANIFEST_FILE}`);

    const jsFiles = [];
    const otherCode = [];
    for (const te of tree.entries.values()) {
      if (te.type !== "blob") continue;
      if (te.path.startsWith(".") || te.path.includes("/.")) continue;
      const ext = extOf(te.path);
      if (ext === "js") jsFiles.push(te);
      else if (ext === "mjs" || ext === "cjs" || ext === "ts" || ext === "jsx" || ext === "tsx") otherCode.push(te);
    }
    if (otherCode.length || jsFiles.length !== 1) {
      throw mkErr("no_manifest", `no ${MANIFEST_FILE} found and repo is not a simple single-JS program (${jsFiles.length} .js, ${otherCode.length} other code files)`);
    }
    const te = jsFiles[0];
    if (te.path.includes("/")) {
      throw mkErr("no_manifest", `no ${MANIFEST_FILE} found and lone JS file is nested (${te.path}); pass subpath or add ${MANIFEST_FILE}`);
    }
    if (te.mode !== "100644" && te.mode !== "100755") {
      throw mkErr("bad_tree_entry", `${te.path} is not a regular file`);
    }
    if (te.size <= 0 || te.size > lim.maxSrcBytes) {
      throw mkErr("oversized", `${te.path} size (${te.size}) outside safe single-JS bounds`);
    }

    const urls = fileUrls(k, src.owner, src.repo, commit, te.repoPath);
    const got = await fetchRawBytesRace(k, urls, { expectSize: te.size, maxBytes: lim.maxSrcBytes, allowHtml: false });
    const text = U().text(got.bytes);
    try { new Function("kernel", "container", "LT", "target", text); }
    catch (e) { throw mkErr("bad_source", `${te.path} is not a valid EUS program body: ${(e && e.message) || e}`); }

    const sha256 = U().hex(await U().sha256(got.bytes));
    const leafName = src.subpath ? src.subpath.split("/").pop() : src.repo;
    const manifest = {
      v: MANIFEST_V,
      name: cleanStr(leafName, 80),
      version: cleanStr(ref && !COMMIT_RE.test(ref) ? ref : commit.slice(0, 12), 40),
      kind: "app",
      description: "",
      notes: "",
      entry: te.path,
      icon: "",
      minAbi: undefined,
      limits: undefined,
      start: [te.path],
      need: [],
      needFiles: [],
      hasPhasedStart: false,
      startBytes: got.bytes.length,
      needBytes: 0,
      languages: {},
      files: [{ path: te.path, size: got.bytes.length, sha256, mime: "text/javascript" }],
      totalBytes: got.bytes.length,
      synthesized: true,
    };
    const manifestBytes = U().utf8(U().canon(manifest));
    const manifestHash = U().hex(await U().sha256(manifestBytes));
    return { manifest, manifestHash, manifestBytes, preloaded: new Map([[te.path, { bytes: got.bytes, source: got.source, url: got.url }]]) };
  }

  /** Fetch & validate manifest (or safe single-JS fallback) at one pinned commit. */
  async function loadManifestAtCommit(k, src, commit, ref) {
    const tree = await fetchCommitTree(k, src.owner, src.repo, commit, src.subpath);
    if (tree.symlinks.includes(MANIFEST_FILE)) throw mkErr("symlink_forbidden", `${MANIFEST_FILE} is a symlink`);
    if (tree.submodules.includes(MANIFEST_FILE)) throw mkErr("submodule_forbidden", `${MANIFEST_FILE} is a submodule`);

    const mEntry = tree.entries.get(MANIFEST_FILE);
    if (!mEntry) {
      return synthesizeSingleJs(k, src, commit, ref, tree);
    }
    if (mEntry.type !== "blob" || (mEntry.mode !== "100644" && mEntry.mode !== "100755")) {
      throw mkErr("bad_manifest", `${MANIFEST_FILE} is not a regular file`);
    }
    const maxM = st(k).limits.maxManifestBytes;
    if (mEntry.size <= 0 || mEntry.size > maxM) {
      throw mkErr("oversized", `${MANIFEST_FILE} size (${mEntry.size}) exceeds ${maxM} bytes`);
    }
    const urls = fileUrls(k, src.owner, src.repo, commit, mEntry.repoPath);
    const got = await fetchRawBytesRace(k, urls, { expectSize: mEntry.size, maxBytes: maxM, allowHtml: false });
    const raw = safeJsonParse(got.bytes);
    const manifest = validateManifest(k, raw, tree);
    const manifestHash = U().hex(await U().sha256(got.bytes));
    return { manifest, manifestHash, manifestBytes: got.bytes, tree, preloaded: null };
  }

  // ---- Signed meta & power-escalation comparison --------------------------------------------
  function buildEntryMeta(manifest, origin, hasPayload) {
    const need = new Set(manifest.need || []);
    if (hasPayload) need.add(((L().PKG_PAYLOAD) || ".pkg") + "/**");
    const entryExt = extOf(manifest.entry);
    const meta = {
      kind: manifest.kind === "content" ? "file" : manifest.kind,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description || undefined,
      notes: manifest.notes || undefined,
      shelf: manifest.shelf,
      icon: manifest.icon ? ((L().PKG_ICON) || ".icon") : undefined,
      minAbi: manifest.minAbi || undefined,
      limits: manifest.limits,
      need: need.size ? [...need] : undefined,
      languages: Object.keys(manifest.languages || {}).length ? Object.keys(manifest.languages) : undefined,
      provides: manifest.provides,
      caps: manifest.caps,
      ask: manifest.ask,
      uses: manifest.uses,
      permissions: manifest.permissions,
      chatAction: manifest.chatAction,
      background: manifest.background,
      autostart: manifest.autostart,
      restorable: manifest.restorable,
      mime: entryExt === "html" || entryExt === "htm" ? "text/html" : "text/javascript",
      origin,
    };
    for (const key of Object.keys(meta)) if (meta[key] === undefined) delete meta[key];
    return meta;
  }

  function checkMorePowerCompat(fromMeta, toMeta) {
    if (L().Pkg && typeof L().Pkg.checkMorePower === "function") {
      return L().Pkg.checkMorePower(fromMeta, toMeta);
    }
    const fm = obj(fromMeta), tm = obj(toMeta);
    const reasons = [];
    const normLim = (raw) => {
      if (raw === "none" || (raw && raw.zero)) return { zero: true, deny: new Set(SENSITIVE_CAPS), reach: { read: [], write: [] } };
      return { zero: false, deny: new Set(Array.isArray(raw && raw.deny) ? raw.deny : []), reach: (raw && raw.reach) || null };
    };
    const fl = normLim(fm.limits), tl = normLim(tm.limits);
    if (fl.zero && !tl.zero) reasons.push("limits:zero-removed");
    for (const c of fl.deny) if (!tl.deny.has(c)) reasons.push("limits:" + c);
    if (fl.reach) {
      for (const mode of ["read", "write"]) {
        if (Array.isArray(fl.reach[mode]) && !fl.reach[mode].includes("*")) {
          if (!tl.reach || !Array.isArray(tl.reach[mode]) || tl.reach[mode].includes("*")
            || !tl.reach[mode].every((nr) => fl.reach[mode].includes(nr))) {
            reasons.push("reach:" + mode);
          }
        }
      }
    }
    const collectProv = (m) => new Set((Array.isArray(m.provides) ? m.provides : []).map((p) => (typeof p === "string" ? p : `${p && p.role}@${p && p.v}`)));
    const fp = collectProv(fm);
    for (const pk of collectProv(tm)) if (!fp.has(pk)) reasons.push("provides:" + pk);
    const collectSens = (m) => {
      const set = new Set();
      for (const key of ["caps", "ask", "uses", "permissions"]) {
        for (const item of Array.isArray(m[key]) ? m[key] : []) {
          const c = String(item || "").trim().toLowerCase();
          if (SENSITIVE_CAPS.has(c)) set.add(c);
        }
      }
      if (m.background === true) set.add("background");
      if (m.autostart === true) set.add("autostart");
      return set;
    };
    const fs = collectSens(fm);
    for (const c of collectSens(tm)) if (!fs.has(c)) reasons.push("cap:" + c);
    const actIds = (m) => new Set((Array.isArray(m.chatAction) ? m.chatAction : (m.chatAction ? [m.chatAction] : [])).map((a) => String((a && a.id) || "")).filter(Boolean));
    const fa = actIds(fm);
    for (const id of actIds(tm)) if (!fa.has(id)) reasons.push("chatAction:" + id);
    return reasons.length ? reasons : false;
  }

  function powerCodesCompat(more) {
    if (L().Pkg && typeof L().Pkg.powerCodes === "function") return L().Pkg.powerCodes(more);
    const out = [], seen = new Set();
    for (const m of Array.isArray(more) ? more : []) {
      const s = String(m || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      const i = s.indexOf(":");
      out.push({ code: s, kind: i < 0 ? "" : s.slice(0, i), value: i < 0 ? s : s.slice(i + 1) });
    }
    return out;
  }

  // ---- Workspace install path (never /hub!) -------------------------------------------------
  function ghRoot(k) {
    const home = k.trust && typeof k.trust.activityHome === "function"
      ? k.trust.activityHome()
      : ["activity", k.id.traceid, k.id.pubHex];
    return [...home, GITHUB_NS];
  }

  function resolveInstallPath(k, src, customPath) {
    const root = ghRoot(k);
    if (customPath != null && customPath !== "") {
      const segs = toSegs(customPath);
      if (segs.length <= root.length || segs.slice(0, root.length).join("\n") !== root.join("\n")) {
        throw mkErr("community_path", `GitHub installs must live under /${root.join("/")}; use pkg.publish to sign onto /hub`);
      }
      for (const seg of segs.slice(root.length)) {
        if (!SLUG_RE.test(seg) || PROTO_KEYS.has(seg.toLowerCase())) {
          throw mkErr("bad_path", "invalid install path segment: " + seg);
        }
      }
      return segs;
    }
    const subSegs = src.subpath ? src.subpath.split("/").map((x) => x.toLowerCase()) : [];
    return [...root, src.owner.toLowerCase(), src.repo.toLowerCase(), ...subSegs];
  }

  // ---- Local registry & policy helpers ------------------------------------------------------
  async function readInstalled(k) {
    return safeDict(k && k.local ? await k.local.get(INSTALLED_KEY).catch(() => null) : null);
  }

  async function writeInstalled(k, dict) {
    if (k && k.local) await k.local.set(INSTALLED_KEY, dictToPlain(dict));
  }

  async function readPolicy(k) {
    const raw = obj(k && k.local ? await k.local.get(POLICY_KEY).catch(() => null) : null);
    const def = ["ask", "auto", "off"].includes(raw.default) ? raw.default : "ask";
    return { default: def, byPath: safeDict(raw.byPath) };
  }

  async function writePolicy(k, pol) {
    if (k && k.local) await k.local.set(POLICY_KEY, { default: pol.default, byPath: dictToPlain(pol.byPath) });
  }

  async function effectivePolicy(k, segs) {
    const pol = await readPolicy(k);
    const key = pathKey(segs);
    return pol.byPath[key] || pol.default || "ask";
  }

  async function readSkips(k) {
    return safeDict(k && k.local ? await k.local.get(SKIP_KEY).catch(() => null) : null);
  }

  async function writeSkips(k, dict) {
    if (k && k.local) await k.local.set(SKIP_KEY, dictToPlain(dict));
  }

  async function readLastChecks(k) {
    return safeDict(k && k.local ? await k.local.get(LAST_CHECK_KEY).catch(() => null) : null);
  }

  async function writeLastChecks(k, dict) {
    if (k && k.local) await k.local.set(LAST_CHECK_KEY, dictToPlain(dict));
  }

  async function findInstalled(k, query) {
    const q = typeof query === "string" ? { repo: query } : obj(query);
    const map = await readInstalled(k);
    if (q.path) {
      const key = pathKey(q.path);
      return map[key] || null;
    }
    if (q.repo || q.url || q.owner) {
      const parsed = parseSource(q);
      const wantSub = parsed.subpath || "";
      for (const rec of Object.values(map)) {
        if (!rec || !rec.origin) continue;
        if (rec.origin.owner.toLowerCase() === parsed.owner.toLowerCase()
          && rec.origin.repo.toLowerCase() === parsed.repo.toLowerCase()
          && String(rec.origin.subpath || "") === wantSub) {
          return rec;
        }
      }
    }
    return null;
  }

  // ---- Language file validation (pure JSON data, BiDi stripped, no prototype keys) ----------
  function validateLangBytes(tag, bytes, maxKeys) {
    const parsed = safeJsonParse(bytes);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw mkErr("bad_lang", `language file ${tag} must be a JSON object`);
    }
    if (parsed.v !== 1) throw mkErr("bad_lang", `language file ${tag} must have v: 1`);
    if (typeof parsed.strings !== "object" || !parsed.strings || Array.isArray(parsed.strings)) {
      throw mkErr("bad_lang", `language file ${tag} must have strings object`);
    }
    const keys = Object.keys(parsed.strings);
    if (keys.length > maxKeys) throw mkErr("bad_lang", `language file ${tag} exceeds ${maxKeys} entries`);
    const clean = {};
    for (const sk of keys) {
      if (PROTO_KEYS.has(sk)) throw mkErr("proto_key", `forbidden key in language file ${tag}`);
      if (typeof parsed.strings[sk] !== "string") {
        throw mkErr("bad_lang", `language file ${tag} value for "${sk}" must be a string`);
      }
      clean[sk] = parsed.strings[sk].replace(BIDI_RE, "");
    }
    return { v: 1, lang: tag, strings: clean };
  }

  // ---- Claim writing (stream-friendly: avoids loading huge verified blobs into RAM) ---------
  async function writeVerifiedClaim(k, segs, hash, size, metaIn) {
    const full = Object.assign({}, metaIn, { size });
    if (k.ledger && typeof k.ledger.claim === "function" && typeof k.blobs.putJSON === "function") {
      const mh = await k.blobs.putJSON(full);
      const claim = await k.ledger.claim(k.id, segs, hash, mh);
      return { claim, metaHash: mh };
    }
    const bytes = await k.blobs.get(hash);
    if (bytes === undefined) throw mkErr("missing_blob", "verified blob missing before write");
    const claim = await k.db.write(segs, bytes, metaIn);
    return { claim, metaHash: (claim && claim.meta) || "" };
  }

  // ---- Progress emitter (truthful startBytes, bytesSoFar/got, totalBytes, speed, source, openable) ----
  function makeProgress(k, op, path, src, commit, filesTotal, totalBytes, startBytesIn) {
    const key = pathKey(path);
    const t0 = nowMs(k);
    const startBytes = Number.isFinite(Number(startBytesIn)) ? Number(startBytesIn) : totalBytes;
    let doneBytes = 0;
    let startGot = 0;
    let netBytes = 0;
    let filesDone = 0;
    let lastEmit = 0;
    let openable = false;
    let phase = "start";
    const emit = (t, extra, force) => {
      const now = nowMs(k);
      if (!force && t === "progress" && now - lastEmit < 50) return;
      lastEmit = now;
      const elapsedSec = Math.max(0.001, (now - t0) / 1000);
      const speed = Math.round(netBytes / elapsedSec);
      const pct = totalBytes > 0 ? Math.min(100, Math.floor((doneBytes * 100) / totalBytes)) : (t === "done" ? 100 : 0);
      const ev = Object.assign({
        t, op, phase, openable,
        path: path.slice(),
        owner: src.owner, repo: src.repo, commit,
        file: "",
        filesDone, filesTotal,
        startBytes,
        startGot: Math.min(startBytes, startGot),
        bytes: doneBytes,
        bytesSoFar: doneBytes,
        got: doneBytes,
        total: totalBytes,
        totalBytes,
        delta: netBytes,
        speed,
        source: "",
        resumed: false,
        pct,
      }, extra || {});
      if (t === "done" || t === "error") st(k).active.delete(key);
      else st(k).active.set(key, ev);
      if (k && typeof k.emit === "function") k.emit("github.progress", ev);
    };
    return {
      emit,
      setPhase(p, isOpenable) { phase = p; if (isOpenable != null) openable = !!isOpenable; },
      setStartGot(n) { startGot = Math.min(startBytes, Math.max(0, Number(n) || 0)); },
      setDoneBytes(n) { doneBytes = Math.min(totalBytes, Math.max(0, Number(n) || 0)); },
      addChunk(n, source, resumed, reused, file, isStart) {
        doneBytes = Math.min(totalBytes, doneBytes + n);
        if (isStart) startGot = Math.min(startBytes, startGot + n);
        if (!reused) netBytes += n;
        emit("progress", { file, source, resumed: !!resumed }, false);
      },
      fileDone(file, source, resumed) {
        filesDone++;
        emit("file", { file, source, resumed: !!resumed }, true);
      },
    };
  }

  async function runPool(items, concurrency, fn) {
    const cap = Math.max(1, Math.min(8, concurrency | 0));
    const results = new Array(items.length);
    let idx = 0;
    let firstErr = null;
    const worker = async () => {
      while (!firstErr) {
        const i = idx++;
        if (i >= items.length) break;
        try { results[i] = await fn(items[i], i); }
        catch (e) { if (!firstErr) firstErr = e; break; }
      }
    };
    const workers = [];
    for (let w = 0; w < Math.min(cap, items.length); w++) workers.push(worker());
    await Promise.all(workers);
    if (firstErr) throw firstErr;
    return results;
  }

  function carryEntriesForUrls(urls) {
    const out = [];
    for (const u of urls) {
      if (/^https:\/\//i.test(u.url) && (!L().Carry || !L().Carry.mayFetchUrl || L().Carry.mayFetchUrl(u.url))) {
        out.push({ kind: "http", ref: u.url });
      }
    }
    return out;
  }

  function makeTargetPathResolver(installPath, manifest) {
    const langPathToTag = new Map();
    for (const [tag, rel] of Object.entries(manifest.languages || {})) langPathToTag.set(rel, tag);
    const payloadSeg = L().PKG_PAYLOAD || ".pkg";
    const iconSeg = L().PKG_ICON || ".icon";
    const langSeg = L().PKG_LANG || ".lang";
    return {
      langPathToTag,
      targetPathOf(rel) {
        if (rel === manifest.entry) return installPath.slice();
        if (manifest.icon && rel === manifest.icon) return [...installPath, iconSeg];
        if (langPathToTag.has(rel)) return [...installPath, langSeg, langPathToTag.get(rel) + ".json"];
        return [...installPath, payloadSeg, ...rel.split("/")];
      },
    };
  }

  function cancelBackgroundNeed(k, segs) {
    const key = pathKey(segs);
    const bg = st(k).bgJobs.get(key);
    if (bg) {
      st(k).bgJobs.delete(key);
      try { bg.ctrl.abort(); } catch {}
    }
  }

  /**
   * Load and SHA-256 verify the pinned manifest blob recorded at install/update time.
   * Ensures every later background or on-demand fetch verifies against the exact pinned manifest
   * at the exact pinned commit — never trusting mutable local metadata alone.
   */
  async function loadPinnedManifest(k, rec) {
    const mh = rec && rec.origin && rec.origin.manifestHash;
    if (!SHA256_RE.test(String(mh || ""))) throw mkErr("manifest_missing", "pinned manifest hash missing");
    const rawBytes = await k.blobs.get(mh).catch(() => undefined);
    if (!rawBytes) throw mkErr("manifest_missing", "pinned manifest blob missing or corrupt");
    const parsed = safeJsonParse(rawBytes);
    const manifest = validateManifest(k, parsed, null);
    const byPath = new Map(manifest.files.map((f) => [f.path, f]));
    return { manifest, byPath };
  }

  async function measureRecordLocal(k, rec) {
    const files = Array.isArray(rec && rec.files) ? rec.files : [];
    const startSet = new Set(Array.isArray(rec && rec.start) && rec.start.length ? rec.start : files.map((f) => f.path));
    let startBytes = 0, startGot = 0, totalBytes = 0, got = 0;
    let startMissing = 0, totalMissing = 0;
    for (const f of files) {
      const sz = Number(f.size) || 0;
      const inStart = startSet.has(f.path);
      totalBytes += sz;
      if (inStart) startBytes += sz;
      if (await k.blobs.has(f.sha256).catch(() => false)) {
        got += sz;
        if (inStart) startGot += sz;
      } else {
        totalMissing++;
        if (inStart) startMissing++;
        if (k.blobs.progress) {
          const p = await k.blobs.progress(f.sha256).catch(() => null);
          if (p && p.total && Array.isArray(p.have) && p.have.length) {
            const partGot = Math.floor(sz * (p.have.length / p.total));
            got += partGot;
            if (inStart) startGot += partGot;
          }
        }
      }
    }
    return {
      startBytes,
      startGot,
      totalBytes,
      got,
      openable: startMissing === 0 && files.length > 0,
      complete: totalMissing === 0 && files.length > 0,
      startMissing,
      totalMissing,
    };
  }

  function snapshotForRollback(rec) {
    if (!rec) return null;
    return {
      version: rec.version || "",
      entry: rec.entry || "",
      entryHash: rec.entryHash || "",
      icon: rec.icon || "",
      hasPayload: !!rec.hasPayload,
      minAbi: rec.minAbi || 0,
      origin: Object.assign({}, rec.origin),
      entryMeta: rec.entryMeta ? structuredClone(rec.entryMeta) : null,
      files: Array.isArray(rec.files) ? rec.files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256, mime: f.mime })) : [],
      start: Array.isArray(rec.start) ? rec.start.slice() : [],
      needFiles: Array.isArray(rec.needFiles) ? rec.needFiles.slice() : [],
      hasPhasedStart: !!rec.hasPhasedStart,
      startBytes: Number(rec.startBytes) || 0,
      needBytes: Number(rec.needBytes) || 0,
      totalBytes: Number(rec.totalBytes) || 0,
      metaHashes: Array.isArray(rec.metaHashes) ? rec.metaHashes.slice() : [],
      claimPaths: Array.isArray(rec.claimPaths) ? rec.claimPaths.map((p) => p.slice()) : [],
      synthesized: !!rec.synthesized,
      updatedAt: rec.updatedAt || rec.installedAt || 0,
    };
  }

  async function writeOneAuxClaim(k, manifest, targetSegs, file, urls, langPathToTag) {
    const carry = carryEntriesForUrls(urls);
    if (manifest.icon && file.path === manifest.icon) {
      const icBytes = await k.blobs.get(file.sha256);
      const iconMime = iconMimeOf(icBytes);
      if (!iconMime) throw mkErr("bad_icon", `icon "${file.path}" must be PNG, JPEG, WebP, or SVG`);
      const meta = { kind: "icon", mime: iconMime };
      if (carry.length) meta.carry = carry;
      const wr = await writeVerifiedClaim(k, targetSegs, file.sha256, file.size, meta);
      return { hash: file.sha256, metaHash: wr.metaHash || "" };
    }
    if (langPathToTag.has(file.path)) {
      const tag = langPathToTag.get(file.path);
      const lBytes = await k.blobs.get(file.sha256);
      const cleanDoc = validateLangBytes(tag, lBytes, st(k).limits.maxLangKeys);
      const cleanBytes = U().utf8(U().canon(cleanDoc));
      const langHash = await k.blobs.put(cleanBytes);
      const wr = await writeVerifiedClaim(k, targetSegs, langHash, cleanBytes.length, { kind: "lang", lang: tag, mime: "application/json" });
      return { hash: langHash, metaHash: wr.metaHash || "" };
    }
    const meta = { kind: "data", mime: file.mime };
    if (carry.length) meta.carry = carry;
    const wr = await writeVerifiedClaim(k, targetSegs, file.sha256, file.size, meta);
    return { hash: file.sha256, metaHash: wr.metaHash || "" };
  }

  /** Low-priority background fetch for manifest `need` files after `start` is already openable. */
  function startBackgroundNeed(k, installPath, opts) {
    const key = pathKey(installPath);
    cancelBackgroundNeed(k, installPath);
    const ctrl = new AbortController();
    const o = obj(opts);

    const run = (async () => {
      const s = st(k);
      try {
        const map0 = await readInstalled(k);
        const rec0 = map0[key];
        if (!rec0 || ctrl.signal.aborted) return;
        const { manifest, byPath } = await loadPinnedManifest(k, rec0);
        const needList = (manifest.needFiles || []).map((p) => byPath.get(p)).filter(Boolean);
        if (!needList.length) return;
        const { langPathToTag, targetPathOf } = makeTargetPathResolver(rec0.path, manifest);
        const src = rec0.origin;
        const commit = rec0.origin.commit;
        const meas0 = await measureRecordLocal(k, rec0);
        const prog = makeProgress(k, "need", rec0.path, src, commit, manifest.files.length, manifest.totalBytes, manifest.startBytes);
        prog.setPhase("need", true);
        prog.setStartGot(meas0.startGot);
        prog.setDoneBytes(meas0.got);

        let lastSource = "";
        for (const f of needList) {
          if (ctrl.signal.aborted) return;
          // Yield to interactive on-demand net.need requests
          while (s.onDemandActive > 0 && !ctrl.signal.aborted) await U().sleep(25);
          if (ctrl.signal.aborted) return;

          // Re-check record hasn't been removed or switched to another commit
          const curMap = await readInstalled(k);
          const curRec = curMap[key];
          if (!curRec || curRec.origin.commit !== commit) return;

          const cfg = await readRuntimeSettings(k);
          const blocked = isBackgroundBlocked(k, cfg, f.size);
          if (blocked) {
            st(k).active.delete(key);
            if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, rec0.path);
            // Release bgJobs slot first so scheduleResumeNeed sees this record as pending & arms one timer
            const cur = st(k).bgJobs.get(key);
            if (cur && cur.ctrl === ctrl) st(k).bgJobs.delete(key);
            scheduleResumeNeed(k).catch(() => {});
            return;
          }
          if (cfg.sources && cfg.sources.http === false && cfg.sources.peer === false) return;

          const targetSegs = targetPathOf(f.path);
          const repoRel = src.subpath ? `${src.subpath}/${f.path}` : f.path;
          const urls = fileUrls(k, src.owner, src.repo, commit, repoRel);
          const paceDown = makeDownConsumer(k, cfg);

          if (!(await k.blobs.has(f.sha256).catch(() => false))) {
            const res = await fetchFileToBlob(k, f, urls, {
              targetSegs,
              settings: cfg,
              paceDown,
              signal: ctrl.signal,
              chunkBytes: o.chunkBytes,
              timeoutMs: o.timeoutMs,
              onChunk: (n, source, resumed, reused) => prog.addChunk(n, source, resumed, reused, f.path, false),
            });
            lastSource = res.source;
          }
          if (ctrl.signal.aborted) return;

          // Re-check commit before writing claim so a concurrent update is never overwritten
          const curMap2 = await readInstalled(k);
          const curRec2 = curMap2[key];
          if (!curRec2 || curRec2.origin.commit !== commit) return;

          const wr = await writeOneAuxClaim(k, manifest, targetSegs, f, urls, langPathToTag);
          registerPublicBlob(k, f.sha256);
          const pk = pathKey(targetSegs);
          if (!curRec2.claimPaths.some((cp) => pathKey(cp) === pk)) {
            curRec2.claimPaths.push(targetSegs);
            if (wr.metaHash) curRec2.metaHashes.push(wr.metaHash);
            curMap2[key] = curRec2;
            await writeInstalled(k, curMap2);
          }
          prog.fileDone(f.path, lastSource || "cache", false);
          if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, rec0.path);
        }
        prog.emit("done", { phase: "done", openable: true, source: lastSource || "cache" }, true);
      } catch {
        st(k).active.delete(key);
      } finally {
        const cur = st(k).bgJobs.get(key);
        if (cur && cur.ctrl === ctrl) st(k).bgJobs.delete(key);
      }
    })();

    st(k).bgJobs.set(key, { ctrl, done: run });
    return run;
  }

  // ---- Materialize a verified commit into workspace (phased: start -> openable, need -> bg) ----
  async function materializeCommit(k, op, src, resolved, loaded, installPath, prevRec, opts) {
    const o = obj(opts);
    const { manifest, manifestHash, manifestBytes, preloaded } = loaded;
    const commit = resolved.commit;
    const curAbi = Number(L().BOOT_ABI) || 0;
    if (manifest.minAbi && curAbi > 0 && manifest.minAbi > curAbi) {
      throw mkErr("abi_required", `${manifest.name} requires EUS ABI ${manifest.minAbi} (current ${curAbi})`, { needsAbi: manifest.minAbi });
    }

    const cfg = await readRuntimeSettings(k);
    const paceDown = makeDownConsumer(k, cfg);
    const { langPathToTag, targetPathOf } = makeTargetPathResolver(installPath, manifest);
    const byPath = new Map(manifest.files.map((f) => [f.path, f]));
    const startPaths = Array.isArray(manifest.start) && manifest.start.length ? manifest.start : manifest.files.map((f) => f.path);
    const startSet = new Set(startPaths);
    const startFiles = startPaths.map((p) => byPath.get(p)).filter(Boolean);

    const prog = makeProgress(k, op, installPath, src, commit, manifest.files.length, manifest.totalBytes, manifest.startBytes);
    prog.emit("manifest", { phase: "start", openable: false, source: "manifest" }, true);

    let reusedFiles = 0;
    let downloadedFiles = 0;
    let downloadedBytes = 0;
    const sourcesUsed = { raw: 0, jsdelivr: 0, peer: 0, cache: 0 };

    try {
      // Pin the exact manifest bytes in k.blobs BEFORE any claims so on-demand fetches always verify against it!
      if (manifestBytes) {
        const storedMH = await k.blobs.put(manifestBytes);
        if (storedMH !== manifestHash) throw mkErr("hash_mismatch", "manifest blob hash mismatch");
      }

      // Phase 1: fetch & SHA-256 verify ONLY the `start` set (up to cfg.maxConcurrent in parallel)
      const fetchedStart = await runPool(startFiles, cfg.maxConcurrent, async (f) => {
        const repoRel = src.subpath ? `${src.subpath}/${f.path}` : f.path;
        const urls = fileUrls(k, src.owner, src.repo, commit, repoRel);
        const targetSegs = targetPathOf(f.path);

        let res;
        if (preloaded && preloaded.has(f.path)) {
          const pl = preloaded.get(f.path);
          const stored = await k.blobs.put(pl.bytes);
          if (stored !== f.sha256) throw mkErr("hash_mismatch", `${f.path}: preloaded hash mismatch`);
          registerPublicBlob(k, f.sha256);
          rememberBlobSource(k, f.sha256, pl.url);
          prog.addChunk(f.size, pl.source, false, false, f.path, true);
          res = { hash: f.sha256, size: f.size, source: pl.source, reused: false, resumed: false, downloaded: f.size, url: pl.url };
        } else {
          res = await fetchFileToBlob(k, f, urls, {
            targetSegs,
            settings: cfg,
            paceDown,
            chunkBytes: o.chunkBytes,
            timeoutMs: o.timeoutMs,
            onChunk: (n, source, resumed, reused) => prog.addChunk(n, source, resumed, reused, f.path, true),
          });
        }

        if (res.reused) reusedFiles++;
        else { downloadedFiles++; downloadedBytes += res.downloaded; }
        if (hasOwn(sourcesUsed, res.source)) sourcesUsed[res.source]++;
        prog.fileDone(f.path, res.source, res.resumed);
        return { file: f, targetSegs, urls, carry: carryEntriesForUrls(urls), res };
      });

      // Also include any non-start files whose exact SHA-256 blob is ALREADY local (e.g. unchanged files on update)
      const fetchedExtra = [];
      for (const f of manifest.files) {
        if (startSet.has(f.path)) continue;
        if (await k.blobs.has(f.sha256).catch(() => false)) {
          const repoRel = src.subpath ? `${src.subpath}/${f.path}` : f.path;
          const urls = fileUrls(k, src.owner, src.repo, commit, repoRel);
          registerPublicBlob(k, f.sha256);
          reusedFiles++;
          fetchedExtra.push({ file: f, targetSegs: targetPathOf(f.path), urls, carry: carryEntriesForUrls(urls) });
        }
      }

      const fetched = fetchedStart.concat(fetchedExtra);
      prog.emit("verify", { phase: "start", openable: false, source: "local" }, true);

      // Verify entry, icon (if present in fetched), and language files (if present in fetched) BEFORE signing any claim!
      const entryItem = fetched.find((x) => x.file.path === manifest.entry);
      const entryBytes = await k.blobs.get(entryItem.file.sha256);
      if (!entryBytes || entryBytes.length !== entryItem.file.size) {
        throw mkErr("hash_mismatch", "entry blob failed verification");
      }
      const entryExt = extOf(manifest.entry);
      if (entryExt === "js" || !entryExt) {
        try { new Function("kernel", "container", "LT", "target", U().text(entryBytes)); }
        catch (e) { throw mkErr("bad_source", `entry "${manifest.entry}" does not parse as an EUS program: ${(e && e.message) || e}`); }
      }

      let iconMime = "";
      if (manifest.icon) {
        const icItem = fetched.find((x) => x.file.path === manifest.icon);
        if (icItem) {
          const icBytes = await k.blobs.get(icItem.file.sha256);
          iconMime = iconMimeOf(icBytes);
          if (!iconMime) throw mkErr("bad_icon", `icon "${manifest.icon}" must be PNG, JPEG, WebP, or SVG`);
        }
      }

      const validatedLangs = new Map();
      for (const [tag, rel] of Object.entries(manifest.languages || {})) {
        const lItem = fetched.find((x) => x.file.path === rel);
        if (!lItem) continue;
        const lBytes = await k.blobs.get(lItem.file.sha256);
        const cleanDoc = validateLangBytes(tag, lBytes, st(k).limits.maxLangKeys);
        validatedLangs.set(rel, { tag, doc: cleanDoc });
      }

      // Stop any stale background job for the old commit before switching claims!
      cancelBackgroundNeed(k, installPath);

      // All start bytes verified! Now commit claims atomically (previous version stayed usable up to this exact moment).
      const hasPayload = manifest.files.some((f) => f.path !== manifest.entry && f.path !== manifest.icon && !langPathToTag.has(f.path));
      const origin = {
        kind: "github",
        owner: src.owner,
        repo: src.repo,
        subpath: src.subpath || "",
        ref: resolved.ref || src.ref || "",
        track: resolved.track || src.track || "tag",
        commit,
        manifestHash,
      };
      const entryMeta = buildEntryMeta(manifest, origin, hasPayload);
      if (entryItem.carry.length) entryMeta.carry = entryItem.carry;

      const metaHashes = [];
      const claimPaths = [];
      const newHashes = new Set();

      // Write auxiliary files first, then entry last so readers never see a half-written closure.
      for (const item of fetched) {
        if (item.file.path === manifest.entry) continue;
        let meta;
        if (manifest.icon && item.file.path === manifest.icon) {
          meta = { kind: "icon", mime: iconMime };
        } else if (validatedLangs.has(item.file.path)) {
          const { tag, doc } = validatedLangs.get(item.file.path);
          const cleanBytes = U().utf8(U().canon(doc));
          const langHash = await k.blobs.put(cleanBytes);
          const wr = await writeVerifiedClaim(k, item.targetSegs, langHash, cleanBytes.length, { kind: "lang", lang: tag, mime: "application/json" });
          if (wr.metaHash) metaHashes.push(wr.metaHash);
          claimPaths.push(item.targetSegs);
          newHashes.add(langHash);
          continue;
        } else {
          meta = { kind: "data", mime: item.file.mime };
        }
        if (item.carry.length) meta.carry = item.carry;
        const wr = await writeVerifiedClaim(k, item.targetSegs, item.file.sha256, item.file.size, meta);
        if (wr.metaHash) metaHashes.push(wr.metaHash);
        claimPaths.push(item.targetSegs);
        newHashes.add(item.file.sha256);
      }

      const entryWrite = await writeVerifiedClaim(k, installPath, entryItem.file.sha256, entryItem.file.size, entryMeta);
      if (entryWrite.metaHash) metaHashes.push(entryWrite.metaHash);
      claimPaths.push(installPath.slice());
      newHashes.add(entryItem.file.sha256);

      // On update: revoke claims for files removed since the previous version
      const newPathKeys = new Set(claimPaths.map(pathKey));
      if (prevRec && Array.isArray(prevRec.claimPaths)) {
        for (const oldSegs of prevRec.claimPaths) {
          const ok = pathKey(oldSegs);
          if (!newPathKeys.has(ok) && k.db && typeof k.db.remove === "function") {
            await k.db.remove(oldSegs).catch(() => {});
          }
        }
      }

      // Build rollback stack (bounded by pkg.settings.keepOld)
      const keepOld = cfg.keepOld;
      let prevStack = [];
      if (prevRec && keepOld > 0 && prevRec.origin && prevRec.origin.commit !== commit) {
        const snap = snapshotForRollback(prevRec);
        const existingStack = Array.isArray(prevRec.prevStack) ? prevRec.prevStack.filter((x) => x && x.origin && x.origin.commit !== commit) : [];
        prevStack = [snap, ...existingStack].slice(0, keepOld);
      } else if (prevRec && keepOld > 0 && Array.isArray(prevRec.prevStack)) {
        prevStack = prevRec.prevStack.slice(0, keepOld);
      }

      const now = nowMs(k);
      const record = {
        path: installPath.slice(),
        name: manifest.name,
        version: manifest.version,
        kind: manifest.kind,
        description: manifest.description,
        entry: manifest.entry,
        entryHash: entryItem.file.sha256,
        icon: manifest.icon || "",
        hasPayload,
        minAbi: manifest.minAbi || 0,
        origin,
        entryMeta,
        files: manifest.files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256, mime: f.mime })),
        start: startPaths.slice(),
        needFiles: Array.isArray(manifest.needFiles) ? manifest.needFiles.slice() : [],
        hasPhasedStart: !!manifest.hasPhasedStart,
        startBytes: manifest.startBytes,
        needBytes: manifest.needBytes || 0,
        claimPaths,
        metaHashes,
        prevStack,
        totalBytes: manifest.totalBytes,
        synthesized: !!manifest.synthesized,
        installedAt: prevRec ? prevRec.installedAt : now,
        updatedAt: now,
      };

      const map = await readInstalled(k);
      map[pathKey(installPath)] = record;
      await writeInstalled(k, map);

      // Free old unreferenced blobs on update (prevStack hashes remain protected by collectRecordHashes!)
      let freedBlobs = 0;
      if (prevRec) {
        const oldCandidates = collectRecordHashes(prevRec);
        for (const h of newHashes) oldCandidates.delete(h);
        const gcRes = await freeUnreferencedBlobs(k, oldCandidates, map);
        freedBlobs = gcRes.freedBlobs;
      }

      if (o.pin !== false && typeof k.install === "function") {
        await k.install({ name: manifest.name, path: installPath.slice(), shelf: manifest.shelf }).catch(() => {});
      }

      const measNow = await measureRecordLocal(k, record);
      const missingNeed = (record.needFiles || []).filter((p) => {
        const f = byPath.get(p);
        return f && !fetched.some((x) => x.file.path === p);
      });
      const srcLabel = Object.keys(sourcesUsed).filter((x) => sourcesUsed[x] > 0).join(",") || "cache";

      prog.setPhase(measNow.complete ? "done" : (missingNeed.length ? "need" : "ready"), true);
      prog.setStartGot(measNow.startGot);
      prog.setDoneBytes(measNow.got);

      if (measNow.complete) {
        prog.emit("done", { phase: "done", openable: true, source: srcLabel }, true);
      } else {
        prog.emit("openable", { phase: missingNeed.length ? "need" : "ready", openable: true, source: srcLabel }, true);
        if (!missingNeed.length) st(k).active.delete(pathKey(installPath));
      }

      if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, installPath);

      // Phase 2: kick off low-priority background fetch for remaining `need` files without blocking!
      if (missingNeed.length) {
        startBackgroundNeed(k, installPath, o);
      }

      return {
        ok: true,
        openable: true,
        complete: measNow.complete,
        path: installPath.slice(),
        name: manifest.name,
        version: manifest.version,
        kind: manifest.kind,
        origin,
        files: manifest.files.length,
        startFiles: startFiles.length,
        startBytes: manifest.startBytes,
        gotBytes: measNow.got,
        totalBytes: manifest.totalBytes,
        reusedFiles,
        downloadedFiles,
        downloadedBytes,
        freedBlobs,
        sources: sourcesUsed,
        synthesized: !!manifest.synthesized,
      };
    } catch (e) {
      prog.emit("error", { error: String((e && e.message) || e), code: (e && e.code) || "error" }, true);
      throw e;
    }
  }

  function collectRecordHashes(rec) {
    const out = new Set();
    if (!rec) return out;
    if (rec.entryHash) out.add(rec.entryHash);
    if (rec.origin && rec.origin.manifestHash) out.add(rec.origin.manifestHash);
    for (const f of Array.isArray(rec.files) ? rec.files : []) if (f && f.sha256) out.add(f.sha256);
    for (const mh of Array.isArray(rec.metaHashes) ? rec.metaHashes : []) if (mh) out.add(mh);
    for (const prev of Array.isArray(rec.prevStack) ? rec.prevStack : []) {
      if (!prev) continue;
      if (prev.entryHash) out.add(prev.entryHash);
      if (prev.origin && prev.origin.manifestHash) out.add(prev.origin.manifestHash);
      for (const f of Array.isArray(prev.files) ? prev.files : []) if (f && f.sha256) out.add(f.sha256);
      for (const mh of Array.isArray(prev.metaHashes) ? prev.metaHashes : []) if (mh) out.add(mh);
    }
    return out;
  }

  /** On-demand fetch triggered by net.need on a path under a GitHub install (<appPath>/.pkg/...). */
  async function handleNeed(k, segs, opts) {
    if (!Array.isArray(segs) || segs.length < 5 || segs[0] !== "activity" || segs[3] !== GITHUB_NS) return null;
    const map = await readInstalled(k);
    let rec = null;
    for (const cand of Object.values(map)) {
      if (!cand || !Array.isArray(cand.path) || cand.path.length >= segs.length) continue;
      if (cand.path.every((s, i) => segs[i] === s)) {
        if (!rec || cand.path.length > rec.path.length) rec = cand;
      }
    }
    if (!rec) return null;

    const tail = segs.slice(rec.path.length);
    const payloadSeg = L().PKG_PAYLOAD || ".pkg";
    const iconSeg = L().PKG_ICON || ".icon";
    const langSeg = L().PKG_LANG || ".lang";

    const inflightKey = pathKey(segs);
    const s = st(k);
    if (s.needInflight.has(inflightKey)) return s.needInflight.get(inflightKey);

    const task = (async () => {
      s.onDemandActive++;
      try {
        // Always load & SHA-256 verify against the pinned manifest blob from install time!
        const { manifest, byPath } = await loadPinnedManifest(k, rec);
        let rel = "";
        if (tail[0] === payloadSeg && tail.length >= 2) {
          rel = tail.slice(1).join("/");
        } else if (tail[0] === iconSeg && tail.length === 1 && manifest.icon) {
          rel = manifest.icon;
        } else if (tail[0] === langSeg && tail.length === 2) {
          const tag = tail[1].replace(/\.json$/i, "");
          if (manifest.languages && hasOwn(manifest.languages, tag)) rel = manifest.languages[tag];
        }
        if (!rel || !byPath.has(rel)) return null;

        const file = byPath.get(rel);
        const { langPathToTag, targetPathOf } = makeTargetPathResolver(rec.path, manifest);
        const targetSegs = targetPathOf(file.path);
        const repoRel = rec.origin.subpath ? `${rec.origin.subpath}/${file.path}` : file.path;
        const urls = fileUrls(k, rec.origin.owner, rec.origin.repo, rec.origin.commit, repoRel);
        const cfg = await readRuntimeSettings(k);
        const paceDown = makeDownConsumer(k, cfg);

        let res;
        try {
          res = await fetchFileToBlob(k, file, urls, {
            targetSegs,
            settings: cfg,
            paceDown,
            timeoutMs: opts && opts.timeoutMs,
          });
        } catch (e) {
          if (e && (e.code === "not_found" || e.status === 404 || e.status === 410)) {
            throw mkErr("repo_gone", `File ${file.path} is no longer available from ${rec.origin.owner}/${rec.origin.repo}@${rec.origin.commit.slice(0, 12)} (repo or commit gone)`, { status: 404, file: file.path });
          }
          throw e;
        }

        const wr = await writeOneAuxClaim(k, manifest, targetSegs, file, urls, langPathToTag);
        registerPublicBlob(k, file.sha256);

        const freshMap = await readInstalled(k);
        const recKey = pathKey(rec.path);
        const freshRec = freshMap[recKey];
        if (freshRec && freshRec.origin.commit === rec.origin.commit) {
          const pk = pathKey(targetSegs);
          if (!freshRec.claimPaths.some((cp) => pathKey(cp) === pk)) {
            freshRec.claimPaths.push(targetSegs);
            if (wr.metaHash) freshRec.metaHashes.push(wr.metaHash);
            freshMap[recKey] = freshRec;
            await writeInstalled(k, freshMap);
          }
        }
        if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, rec.path);
        return { handled: true, ok: true, source: res.source, hash: file.sha256, size: file.size, path: targetSegs };
      } finally {
        s.onDemandActive = Math.max(0, s.onDemandActive - 1);
      }
    })();

    s.needInflight.set(inflightKey, task);
    try { return await task; }
    finally { if (s.needInflight.get(inflightKey) === task) s.needInflight.delete(inflightKey); }
  }

  /** Fetch all remaining unfetched manifest files so the entire program works offline. */
  async function keepOffline(k, segs, opts) {
    const o = obj(opts);
    const key = pathKey(segs);
    const map = await readInstalled(k);
    const rec = map[key];
    if (!rec) throw mkErr("not_installed", "GitHub program is not installed");

    cancelBackgroundNeed(k, rec.path);
    const { manifest } = await loadPinnedManifest(k, rec);
    const { langPathToTag, targetPathOf } = makeTargetPathResolver(rec.path, manifest);
    const cfg = await readRuntimeSettings(k);
    const paceDown = makeDownConsumer(k, cfg);
    const src = rec.origin;
    const commit = rec.origin.commit;

    const missing = [];
    for (const f of manifest.files) {
      if (!(await k.blobs.has(f.sha256).catch(() => false))) missing.push(f);
    }

    const meas0 = await measureRecordLocal(k, rec);
    const prog = makeProgress(k, "keep-offline", rec.path, src, commit, manifest.files.length, manifest.totalBytes, manifest.startBytes);
    prog.setPhase("offline", meas0.openable);
    prog.setStartGot(meas0.startGot);
    prog.setDoneBytes(meas0.got);

    let fetchedFiles = 0;
    let downloadedBytes = 0;
    let lastSource = "cache";

    try {
      await runPool(missing, cfg.maxConcurrent, async (f) => {
        const targetSegs = targetPathOf(f.path);
        const repoRel = src.subpath ? `${src.subpath}/${f.path}` : f.path;
        const urls = fileUrls(k, src.owner, src.repo, commit, repoRel);
        let res;
        try {
          res = await fetchFileToBlob(k, f, urls, {
            targetSegs,
            settings: cfg,
            paceDown,
            chunkBytes: o.chunkBytes,
            timeoutMs: o.timeoutMs,
            onChunk: (n, source, resumed, reused) => prog.addChunk(n, source, resumed, reused, f.path, false),
          });
        } catch (e) {
          if (e && (e.code === "not_found" || e.status === 404 || e.status === 410)) {
            throw mkErr("repo_gone", `File ${f.path} is no longer available from ${src.owner}/${src.repo}@${commit.slice(0, 12)} (repo or commit gone)`, { status: 404, file: f.path });
          }
          throw e;
        }
        const wr = await writeOneAuxClaim(k, manifest, targetSegs, f, urls, langPathToTag);
        registerPublicBlob(k, f.sha256);
        if (!res.reused) { fetchedFiles++; downloadedBytes += res.downloaded; }
        lastSource = res.source;
        prog.fileDone(f.path, res.source, res.resumed);
        const pk = pathKey(targetSegs);
        if (!rec.claimPaths.some((cp) => pathKey(cp) === pk)) {
          rec.claimPaths.push(targetSegs);
          if (wr.metaHash) rec.metaHashes.push(wr.metaHash);
        }
      });

      const curMap = await readInstalled(k);
      if (curMap[key] && curMap[key].origin.commit === commit) {
        curMap[key] = rec;
        await writeInstalled(k, curMap);
      }

      const meas1 = await measureRecordLocal(k, rec);
      prog.setPhase("done", true);
      prog.setStartGot(meas1.startGot);
      prog.setDoneBytes(meas1.got);
      prog.emit("done", { phase: "done", openable: true, source: lastSource }, true);
      if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, rec.path);
      return {
        ok: true,
        action: "keep-offline",
        complete: meas1.complete,
        fetchedFiles,
        downloadedBytes,
        startBytes: meas1.startBytes,
        bytesSoFar: meas1.got,
        totalBytes: meas1.totalBytes,
        bytes: downloadedBytes,
      };
    } catch (e) {
      prog.emit("error", { error: String((e && e.message) || e), code: (e && e.code) || "error" }, true);
      throw e;
    }
  }

  /** Roll back a GitHub program to its previous kept version (using keepOld blobs offline). */
  async function rollback(k, p) {
    assertHostOnly(p, "github.rollback");
    const o = obj(p);
    const rec = await findInstalled(k, o);
    if (!rec) throw mkErr("not_installed", "GitHub program is not installed");
    const stack = Array.isArray(rec.prevStack) ? rec.prevStack.slice() : [];
    if (!stack.length) throw mkErr("no_previous", "no previous version kept to roll back to");

    const segs = rec.path.slice();
    const key = pathKey(segs);
    const prev = stack.shift();
    cancelBackgroundNeed(k, segs);

    // Load pinned manifest of the previous snapshot (guaranteed intact in k.blobs via keepOld!)
    const { manifest } = await loadPinnedManifest(k, prev);
    const { langPathToTag, targetPathOf } = makeTargetPathResolver(segs, manifest);
    const byPath = new Map(manifest.files.map((f) => [f.path, f]));
    const startPaths = Array.isArray(manifest.start) && manifest.start.length ? manifest.start : manifest.files.map((f) => f.path);

    // Ensure start blobs exist (locally from keepOld; fall back to commit fetch only if evicted externally)
    const cfg = await readRuntimeSettings(k);
    const paceDown = makeDownConsumer(k, cfg);
    for (const sp of startPaths) {
      const f = byPath.get(sp);
      if (!f) continue;
      if (!(await k.blobs.has(f.sha256).catch(() => false))) {
        const repoRel = prev.origin.subpath ? `${prev.origin.subpath}/${f.path}` : f.path;
        const urls = fileUrls(k, prev.origin.owner, prev.origin.repo, prev.origin.commit, repoRel);
        await fetchFileToBlob(k, f, urls, { targetSegs: targetPathOf(f.path), settings: cfg, paceDown });
      }
    }

    const metaHashes = [];
    const claimPaths = [];
    const entryFile = byPath.get(manifest.entry);
    for (const f of manifest.files) {
      if (f.path === manifest.entry) continue;
      if (!(await k.blobs.has(f.sha256).catch(() => false))) continue;
      const targetSegs = targetPathOf(f.path);
      const repoRel = prev.origin.subpath ? `${prev.origin.subpath}/${f.path}` : f.path;
      const urls = fileUrls(k, prev.origin.owner, prev.origin.repo, prev.origin.commit, repoRel);
      const wr = await writeOneAuxClaim(k, manifest, targetSegs, f, urls, langPathToTag);
      if (wr.metaHash) metaHashes.push(wr.metaHash);
      claimPaths.push(targetSegs);
      registerPublicBlob(k, f.sha256);
    }

    const entryMeta = prev.entryMeta || buildEntryMeta(manifest, prev.origin, prev.hasPayload);
    const entryWr = await writeVerifiedClaim(k, segs, entryFile.sha256, entryFile.size, entryMeta);
    if (entryWr.metaHash) metaHashes.push(entryWr.metaHash);
    claimPaths.push(segs.slice());
    registerPublicBlob(k, entryFile.sha256);

    // Revoke claims from current version that aren't in rolled-back version
    const newPathKeys = new Set(claimPaths.map(pathKey));
    for (const oldSegs of Array.isArray(rec.claimPaths) ? rec.claimPaths : []) {
      const okKey = pathKey(oldSegs);
      if (!newPathKeys.has(okKey) && k.db && typeof k.db.remove === "function") {
        await k.db.remove(oldSegs).catch(() => {});
      }
    }

    const fromHash = rec.entryHash;
    const fromCommit = rec.origin.commit;
    const nextRec = Object.assign({}, rec, {
      version: prev.version,
      entry: prev.entry,
      entryHash: prev.entryHash,
      icon: prev.icon || "",
      hasPayload: !!prev.hasPayload,
      minAbi: prev.minAbi || 0,
      origin: Object.assign({}, prev.origin),
      entryMeta,
      files: prev.files.slice(),
      start: prev.start.slice(),
      needFiles: Array.isArray(prev.needFiles) ? prev.needFiles.slice() : [],
      hasPhasedStart: !!prev.hasPhasedStart,
      startBytes: prev.startBytes,
      needBytes: prev.needBytes || 0,
      totalBytes: prev.totalBytes,
      claimPaths,
      metaHashes,
      prevStack: stack,
      updatedAt: nowMs(k),
    });

    const map = await readInstalled(k);
    map[key] = nextRec;
    await writeInstalled(k, map);

    if (L().Sandbox && typeof L().Sandbox.remountApp === "function") {
      await L().Sandbox.remountApp(k, segs).catch(() => null);
    }
    if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, segs);

    return {
      ok: true,
      action: "rollback",
      path: segs,
      fromHash,
      fromCommit,
      hash: prev.entryHash,
      toHash: prev.entryHash,
      version: prev.version,
      commit: prev.origin.commit,
    };
  }

  async function freeUnreferencedBlobs(k, candidates, remainingInstalledMap) {
    if (!candidates || !candidates.size || !k.blobs) return { freedBlobs: 0, freedBytes: 0 };
    const referenced = new Set();
    if (k.ledger && typeof k.ledger.referencedHashes === "function") {
      const ref = await k.ledger.referencedHashes().catch(() => null);
      if (ref) for (const h of ref) referenced.add(h);
    } else if (k.ledger && typeof k.ledger.each === "function") {
      await k.ledger.each("", (c) => {
        if (c && c.hash) referenced.add(c.hash);
        if (c && c.meta) referenced.add(c.meta);
      }).catch(() => {});
    }
    for (const rec of Object.values(remainingInstalledMap || {})) {
      for (const h of collectRecordHashes(rec)) referenced.add(h);
    }
    // Also protect active/tracked pkg hashes if pkg.js is present
    if (k.local) {
      for (const locKey of [["pkg", "active"], ["pkg", "track"]]) {
        const m = obj(await k.local.get(locKey).catch(() => null));
        for (const v of Object.values(m)) {
          if (v && v.hash) referenced.add(v.hash);
          if (v && v.meta) referenced.add(v.meta);
          if (v && v.files) for (const fh of Object.values(v.files)) referenced.add(fh);
        }
      }
    }

    let freedBlobs = 0;
    let freedBytes = 0;
    for (const h of candidates) {
      if (!h || referenced.has(h)) continue;
      if (await k.blobs.has(h).catch(() => false)) {
        const b = await k.blobs.get(h).catch(() => null);
        if (b) freedBytes += b.length;
        await k.blobs.del(h).catch(() => {});
        freedBlobs++;
      } else if (typeof k.blobs.clearPartial === "function") {
        await k.blobs.clearPartial(h).catch(() => {});
      }
    }
    return { freedBlobs, freedBytes };
  }

  // ---- Diff & pkg.updates-shaped check row --------------------------------------------------
  function diffFiles(oldFiles, newFiles) {
    const oldMap = new Map((Array.isArray(oldFiles) ? oldFiles : []).map((f) => [f.path, f]));
    const newMap = new Map((Array.isArray(newFiles) ? newFiles : []).map((f) => [f.path, f]));
    const changed = [];
    let changedBytes = 0;
    for (const [p, nf] of newMap.entries()) {
      const of = oldMap.get(p);
      if (!of) {
        changed.push({ path: p, size: nf.size, sha256: nf.sha256, status: "added" });
        changedBytes += nf.size;
      } else if (of.sha256 !== nf.sha256) {
        changed.push({ path: p, size: nf.size, sha256: nf.sha256, prevSha256: of.sha256, status: "modified" });
        changedBytes += nf.size;
      }
    }
    for (const [p, of] of oldMap.entries()) {
      if (!newMap.has(p)) changed.push({ path: p, size: of.size, sha256: of.sha256, status: "removed" });
    }
    return { changed, changedBytes };
  }

  function runningState(k, segs) {
    if (L().Sandbox && typeof L().Sandbox.runningInfo === "function") {
      try { return L().Sandbox.runningInfo(k, segs); } catch {}
    }
    return { running: false, hidden: true, lastActive: 0, hashes: [] };
  }

  async function measurePending(k, changedFiles) {
    let bytes = 0, got = 0;
    const sources = { peer: 0, ipfs: 0, http: 0, local: 0 };
    for (const f of changedFiles) {
      if (f.status === "removed") continue;
      bytes += f.size;
      if (await k.blobs.has(f.sha256).catch(() => false)) {
        got += f.size;
        sources.local++;
      } else {
        sources.http++;
        const p = k.blobs.progress ? await k.blobs.progress(f.sha256).catch(() => null) : null;
        if (p && p.total) got += Math.floor(f.size * (p.have.length / p.total));
      }
    }
    return { bytes, got, sources };
  }

  function countBehindTags(fromCommit, toCommit, tags) {
    if (!toCommit || fromCommit === toCommit) return 0;
    if (!Array.isArray(tags) || !tags.length) return 1;
    const idxTo = tags.findIndex((t) => t.sha === toCommit);
    const idxFrom = tags.findIndex((t) => t.sha === fromCommit);
    if (idxTo >= 0 && idxFrom > idxTo) return idxFrom - idxTo;
    return 1;
  }

  async function checkOne(k, rec, opts) {
    const o = obj(opts);
    const segs = rec.path.slice();
    const key = pathKey(segs);
    const pol = await effectivePolicy(k, segs);
    const skips = await readSkips(k);
    const runInfo = runningState(k, segs);
    const pinned = rec.origin.track === "commit";
    const fromObj = {
      version: rec.version || "",
      hash: rec.entryHash || "",
      commit: rec.origin.commit,
      ref: rec.origin.ref || "",
    };

    const makeRow = (stateName, extra) => {
      const base = Object.assign({
        path: segs.slice(),
        from: fromObj,
        to: {
          version: rec.version || "",
          hash: rec.entryHash || "",
          votes: 0,
          notes: "",
          commit: rec.origin.commit,
          ref: rec.origin.ref || "",
        },
        behind: 0,
        bytes: 0,
        got: 0,
        state: stateName,
        sources: { peer: 0, ipfs: 0, http: 0, local: 0 },
        needsAbi: null,
        morePower: false,
        policy: pol,
        running: !!runInfo.running,
        pinned,
        bad: null,
        origin: Object.assign({}, rec.origin),
        changedFiles: [],
        changedBytes: 0,
      }, extra || {});
      base.askCodes = powerCodesCompat(base.morePower);
      base.asks = L().Pkg && L().Pkg.powerWords ? L().Pkg.powerWords(base.morePower) : base.askCodes.map((x) => x.code);
      return base;
    };

    if (pinned) return makeRow("pinned");

    const src = {
      owner: rec.origin.owner,
      repo: rec.origin.repo,
      ref: rec.origin.track === "branch" ? rec.origin.ref : "",
      subpath: rec.origin.subpath || "",
      track: rec.origin.track || "tag",
    };

    let resolved;
    try {
      resolved = await resolveCommit(k, src, { fresh: !!o.fresh });
    } catch (e) {
      if (e && e.code === "rate_limited") {
        return makeRow("rate-limited", {
          error: e.message,
          rateLimit: { resetAt: e.resetAt, retryAfterSec: e.retryAfterSec, remaining: e.remaining, limit: e.limit },
        });
      }
      throw e;
    }

    if (resolved.commit === rec.origin.commit) {
      const row = makeRow("up-to-date");
      await saveCheckRow(k, key, row);
      return row;
    }

    const loaded = await loadManifestAtCommit(k, src, resolved.commit, resolved.ref);
    const { manifest, manifestHash } = loaded;
    const entryFile = manifest.files.find((f) => f.path === manifest.entry) || { sha256: "" };
    const toOrigin = Object.assign({}, rec.origin, { commit: resolved.commit, ref: resolved.ref, manifestHash });
    const hasPayload = manifest.files.some((f) => f.path !== manifest.entry && f.path !== manifest.icon && !Object.values(manifest.languages || {}).includes(f.path));
    const toMeta = buildEntryMeta(manifest, toOrigin, hasPayload);

    const { changed, changedBytes } = diffFiles(rec.files, manifest.files);
    const meas = await measurePending(k, changed);
    const behind = countBehindTags(rec.origin.commit, resolved.commit, resolved.tags);
    const toObj = {
      version: manifest.version,
      hash: entryFile.sha256,
      votes: 0,
      notes: manifest.notes || "",
      commit: resolved.commit,
      ref: resolved.ref,
    };

    const curAbi = Number(L().BOOT_ABI) || 0;
    const reqAbi = Number(manifest.minAbi || 0);
    if (reqAbi > 0 && curAbi > 0 && reqAbi > curAbi) {
      const row = makeRow("blocked-abi", { to: toObj, behind, bytes: meas.bytes, got: meas.got, sources: meas.sources, needsAbi: reqAbi, changedFiles: changed, changedBytes });
      await saveCheckRow(k, key, row);
      return row;
    }

    const morePower = checkMorePowerCompat(rec.entryMeta, toMeta);
    const common = {
      to: toObj, behind, bytes: meas.bytes, got: meas.got, sources: meas.sources,
      needsAbi: null, morePower, changedFiles: changed, changedBytes,
    };

    if (skips[key] === resolved.commit && !o.forceNow) {
      const row = makeRow("skipped", common);
      await saveCheckRow(k, key, row);
      return row;
    }
    if (pol === "off" && !o.forceNow) {
      const row = makeRow("paused", common);
      await saveCheckRow(k, key, row);
      return row;
    }

    // Never switch automatically unless the user explicitly chose policy === "auto" AND
    // applyAuto is requested (host-only) AND no escalation AND not actively running AND allowed by hours/metered!
    const rtCfg = await readRuntimeSettings(k);
    const bgBlocked = o.forceNow ? "" : isBackgroundBlocked(k, rtCfg, meas.bytes);
    const mayAutoApply = !!(o.applyAuto && pol === "auto" && !morePower && !runInfo.running && !bgBlocked);
    if (o.forceNow || mayAutoApply) {
      await materializeCommit(k, "update", src, resolved, loaded, segs, rec, o);
      const applied = makeRow("applied", Object.assign({}, common, {
        from: { version: manifest.version, hash: entryFile.sha256, commit: resolved.commit, ref: resolved.ref },
        behind: 0,
        got: meas.bytes,
      }));
      await saveCheckRow(k, key, applied);
      if (k && typeof k.emit === "function") k.emit("pkg.update", Object.assign({ t: "applied" }, applied));
      return applied;
    }

    const stateName = (morePower || pol === "ask") ? "needs-approval"
      : (meas.got >= meas.bytes ? "ready" : "available");
    const row = makeRow(stateName, common);
    await saveCheckRow(k, key, row);
    return row;
  }

  async function saveCheckRow(k, key, row) {
    const all = await readLastChecks(k);
    all[key] = Object.assign({ checkedAt: nowMs(k) }, row);
    await writeLastChecks(k, all);
  }

  // ---- Public service operations ------------------------------------------------------------
  async function install(k, p) {
    assertHostOnly(p, "github.install");
    const spec = typeof p === "string" ? { repo: p } : obj(p);
    const src = parseSource(spec);
    const installPath = resolveInstallPath(k, src, spec.path);
    const resolved = await resolveCommit(k, src, { fresh: !!spec.fresh });
    // What was looked at is what gets installed, even if the tag or branch moved in between; it is still followed later.
    if (COMMIT_RE.test(String(spec.expect || ""))) resolved.commit = String(spec.expect).toLowerCase();
    const loaded = await loadManifestAtCommit(k, src, resolved.commit, resolved.ref);
    const existing = (await readInstalled(k))[pathKey(installPath)] || null;
    const out = await materializeCommit(k, "install", src, resolved, loaded, installPath, existing, spec);
    if (spec.policy && ["ask", "auto", "off"].includes(String(spec.policy))) {
      await setUpdatePolicy(k, { path: installPath, policy: String(spec.policy) });
    }
    return out;
  }

  async function inspect(k, p) {
    const spec = typeof p === "string" ? { repo: p } : obj(p);
    const src = parseSource(spec);
    const resolved = await resolveCommit(k, src, { fresh: !!spec.fresh });
    const loaded = await loadManifestAtCommit(k, src, resolved.commit, resolved.ref);
    const curAbi = Number(L().BOOT_ABI) || 0;
    const needsAbi = loaded.manifest.minAbi && curAbi > 0 && loaded.manifest.minAbi > curAbi ? loaded.manifest.minAbi : null;
    return {
      origin: {
        kind: "github",
        owner: src.owner,
        repo: src.repo,
        subpath: src.subpath || "",
        ref: resolved.ref,
        track: resolved.track,
        commit: resolved.commit,
        manifestHash: loaded.manifestHash,
      },
      manifest: loaded.manifest,
      needsAbi,
      installPath: resolveInstallPath(k, src, spec.path),
    };
  }

  async function list(k) {
    const map = await readInstalled(k);
    const pol = await readPolicy(k);
    const checks = await readLastChecks(k);
    const active = st(k).active;
    return Object.entries(map).map(([key, rec]) => ({
      path: rec.path.slice(),
      name: rec.name,
      version: rec.version,
      kind: rec.kind,
      description: rec.description || "",
      origin: Object.assign({}, rec.origin),
      policy: pol.byPath[key] || pol.default || "ask",
      fileCount: Array.isArray(rec.files) ? rec.files.length : 0,
      totalBytes: Number(rec.totalBytes) || 0,
      synthesized: !!rec.synthesized,
      installedAt: rec.installedAt || 0,
      updatedAt: rec.updatedAt || 0,
      lastCheck: checks[key] || null,
      activeTransfer: active.get(key) || null,
    }));
  }

  async function getOne(k, p) {
    const rec = await findInstalled(k, p);
    if (!rec) return null;
    const key = pathKey(rec.path);
    const pol = await effectivePolicy(k, rec.path);
    const checks = await readLastChecks(k);
    return Object.assign({}, rec, {
      policy: pol,
      lastCheck: checks[key] || null,
      activeTransfer: st(k).active.get(key) || null,
      publishHint: {
        from: rec.path.slice(),
        icon: rec.icon ? [...rec.path, L().PKG_ICON || ".icon"] : undefined,
        payload: rec.hasPayload ? [...rec.path, L().PKG_PAYLOAD || ".pkg"] : undefined,
        name: rec.name,
        version: rec.version,
        description: rec.description || undefined,
      },
    });
  }

  async function check(k, p) {
    const o = obj(p);
    if (o.applyAuto) assertHostOnly(p, "github.check(applyAuto)");
    const map = await readInstalled(k);
    let targets = Object.values(map);
    if (o.path || o.repo || o.url || o.owner) {
      const hit = await findInstalled(k, o);
      targets = hit ? [hit] : [];
    }
    const rows = [];
    for (const rec of targets) rows.push(await checkOne(k, rec, o));
    return rows;
  }

  async function updates(k, p) {
    const o = obj(p);
    if (o.fresh) return check(k, Object.assign({}, o, { applyAuto: false }));
    const map = await readInstalled(k);
    const checks = await readLastChecks(k);
    let targets = Object.values(map);
    if (o.path || o.repo || o.url || o.owner) {
      const hit = await findInstalled(k, o);
      targets = hit ? [hit] : [];
    }
    const rows = [];
    for (const rec of targets) {
      const key = pathKey(rec.path);
      if (checks[key]) {
        const pol = await effectivePolicy(k, rec.path);
        const runInfo = runningState(k, rec.path);
        rows.push(Object.assign({}, checks[key], { policy: pol, running: !!runInfo.running }));
      } else {
        rows.push(await checkOne(k, rec, { fresh: false, applyAuto: false }));
      }
    }
    return rows;
  }

  async function updateAction(k, p) {
    assertHostOnly(p, "github.update");
    const o = obj(p);
    const rec = await findInstalled(k, o);
    if (!rec) throw mkErr("not_installed", "GitHub program is not installed");
    const key = pathKey(rec.path);

    if (o.skip) {
      const checked = await checkOne(k, rec, { fresh: !!o.fresh });
      if (checked.to && checked.to.commit && checked.to.commit !== rec.origin.commit) {
        const skips = await readSkips(k);
        skips[key] = checked.to.commit;
        await writeSkips(k, skips);
      }
      return checkOne(k, rec, { fresh: false });
    }
    if (o.later || o.useOld) {
      const row = await checkOne(k, rec, { fresh: !!o.fresh });
      return Object.assign({}, row, o.useOld ? { useOld: true, runHash: rec.entryHash } : { state: "deferred" });
    }
    if (o.now) {
      const skips = await readSkips(k);
      if (skips[key]) { delete skips[key]; await writeSkips(k, skips); }
      const row = await checkOne(k, rec, { fresh: o.fresh !== false, forceNow: true, chunkBytes: o.chunkBytes, timeoutMs: o.timeoutMs, pin: o.pin });
      // Asked for now: an open window goes to the new version the same way every other program does.
      if (row && row.state === "applied" && L().Sandbox && typeof L().Sandbox.remountApp === "function") await L().Sandbox.remountApp(k, rec.path).catch(() => null);
      return row;
    }
    return checkOne(k, rec, { fresh: !!o.fresh });
  }

  async function setUpdatePolicy(k, p) {
    const o = obj(p);
    const ps = await readPolicy(k);
    let mode = o.mode || o.policy || (o.auto ? "auto" : o.ask ? "ask" : o.off ? "off" : "");
    if (!mode && typeof p === "string" && ["auto", "ask", "off"].includes(p)) mode = p;
    const mutating = !!(mode || o.clear || o.policy === null || o.mode === null);
    if (mutating) assertHostOnly(p, "github.updatePolicy");

    if (o.path || o.repo || o.url) {
      const rec = await findInstalled(k, o);
      const segs = rec ? rec.path : toSegs(o.path);
      const key = pathKey(segs);
      if (mode) {
        if (!["auto", "ask", "off"].includes(mode)) throw mkErr("bad_policy", "policy must be auto, ask, or off");
        ps.byPath[key] = mode;
        await writePolicy(k, ps);
      } else if (o.clear || o.policy === null || o.mode === null) {
        delete ps.byPath[key];
        await writePolicy(k, ps);
      }
      return { path: segs, policy: ps.byPath[key] || ps.default, override: ps.byPath[key] || null, default: ps.default };
    }
    if (mode) {
      if (!["auto", "ask", "off"].includes(mode)) throw mkErr("bad_policy", "policy must be auto, ask, or off");
      ps.default = mode;
      await writePolicy(k, ps);
    }
    return { default: ps.default, byPath: dictToPlain(ps.byPath) };
  }

  async function dropSavedData(k, segs) {
    let freedBytes = 0;
    if (k.local && typeof k.local.keys === "function") {
      const appPrefix = ["app", ...segs];
      const keys = await k.local.keys(appPrefix).catch(() => []);
      for (const lk of keys) {
        const segArr = lk.split("\n");
        const val = await k.local.get(segArr).catch(() => null);
        if (val != null) freedBytes += JSON.stringify(val).length;
        await k.local.del(segArr).catch(() => {});
      }
      if (L().Gate && typeof L().Gate.forget === "function") await L().Gate.forget(k, segs).catch(() => {});
    }
    const leaf = segs[segs.length - 1];
    if (leaf && k.appStatePath && k.db && typeof k.db.remove === "function") {
      const sp = k.appStatePath(leaf);
      const best = await k.trust.best(sp).catch(() => null);
      if (best && best.hash) {
        const b = await k.blobs.get(best.hash).catch(() => null);
        if (b) freedBytes += b.length;
        await k.db.remove(sp, { tree: true }).catch(() => {});
      }
    }
    return freedBytes;
  }

  async function savedDataBytesOf(k, segs) {
    let total = 0;
    if (k.local && typeof k.local.keys === "function") {
      const keys = await k.local.keys(["app", ...segs]).catch(() => []);
      for (const lk of keys) {
        const val = await k.local.get(lk.split("\n")).catch(() => null);
        if (val != null) total += JSON.stringify(val).length;
      }
    }
    const leaf = segs[segs.length - 1];
    if (leaf && k.appStatePath && k.trust && typeof k.trust.best === "function") {
      const best = await k.trust.best(k.appStatePath(leaf)).catch(() => null);
      if (best && best.hash) {
        const b = await k.blobs.get(best.hash).catch(() => null);
        if (b) total += b.length;
      }
    }
    return total;
  }

  async function remove(k, p) {
    assertHostOnly(p, "github.remove");
    const o = obj(p);
    const rec = await findInstalled(k, o);
    if (!rec) throw mkErr("not_installed", "GitHub program is not installed");
    const segs = rec.path.slice();
    const key = pathKey(segs);
    const candidates = collectRecordHashes(rec);
    cancelBackgroundNeed(k, segs);
    st(k).active.delete(key);
    cancelBackgroundNeed(k, segs);
    st(k).active.delete(key);

    // Unpin & stop if running, without deleting user saved data under profile/<me>/config/... or k.local ["app", ...]
    if (typeof k.dropApp === "function") await k.dropApp(segs).catch(() => {});
    if (typeof k.uninstall === "function") await k.uninstall(segs, { del: false }).catch(() => {});

    // Revoke program claims under activity/<me>/gh/...
    if (k.db && typeof k.db.remove === "function") {
      await k.db.remove(segs, { tree: true }).catch(() => {});
    }
    if (Array.isArray(rec.claimPaths) && k.db && typeof k.db.remove === "function") {
      for (const cp of rec.claimPaths) await k.db.remove(cp).catch(() => {});
    }

    // Forget install record, skip, policy override, lastCheck
    const map = await readInstalled(k);
    delete map[key];
    await writeInstalled(k, map);

    const skips = await readSkips(k);
    if (skips[key]) { delete skips[key]; await writeSkips(k, skips); }

    const pol = await readPolicy(k);
    if (pol.byPath[key]) { delete pol.byPath[key]; await writePolicy(k, pol); }

    const checks = await readLastChecks(k);
    if (checks[key]) { delete checks[key]; await writeLastChecks(k, checks); }

    // Free ONLY blobs nothing else references
    const { freedBlobs, freedBytes } = await freeUnreferencedBlobs(k, candidates, map);

    // Optionally drop user's saved device-local app data ONLY if explicitly requested
    const dropData = !!o.dropData;
    if (dropData) await dropSavedData(k, segs);

    if (L().Pkg && typeof L().Pkg.emitStatus === "function") L().Pkg.emitStatus(k, segs);
    return {
      removed: true,
      path: segs,
      origin: rec.origin,
      freedBlobs,
      freedBytes,
      keptData: !dropData,
    };
  }

  // ---- Unified pkg.status / pkg.plan / pkg.act source provider (ONE remove, ONE switch, ONE journal) ---
  async function toPkgStatusRow(k, rec, polMap, checksMap) {
    const segs = rec.path.slice();
    const key = pathKey(segs);
    const pol = (polMap && polMap.byPath[key]) || (polMap && polMap.default) || "ask";
    const chk = (checksMap && checksMap[key]) || null;
    const actTr = st(k).active.get(key) || null;
    const runInfo = runningState(k, segs);
    const pinned = rec.origin.track === "commit";
    const meas = await measureRecordLocal(k, rec);
    const saved = await savedDataBytesOf(k, segs);
    const hasRollback = !!(Array.isArray(rec.prevStack) && rec.prevStack.length > 0);

    const toVer = (chk && chk.to && chk.to.version) || rec.version || "";
    const toHash = (chk && chk.to && chk.to.hash) || rec.entryHash || "";
    const toCommit = (chk && chk.to && chk.to.commit) || rec.origin.commit || "";
    const behind = chk ? (Number(chk.behind) || 0) : 0;
    const needsAbi = chk ? (chk.needsAbi || null) : null;
    const morePower = chk ? (chk.morePower || false) : false;

    let phase = "ready", phaseReason = "";
    if (runInfo.running) phase = "running";
    else if (actTr) phase = "downloading";
    else if (chk && chk.state === "blocked-abi") { phase = "failed"; phaseReason = "abi"; }
    else if (chk && chk.state === "needs-approval") { phase = "waiting"; phaseReason = morePower ? "more-power" : "policy-ask"; }
    else if (chk && chk.state === "rate-limited") { phase = "waiting"; phaseReason = "rate-limit"; }
    else if (pol === "off" && behind > 0) { phase = "paused"; phaseReason = "policy-off"; }

    const can = [];
    if (meas.openable) can.push("open");
    if (!meas.complete) can.push("keep-offline");
    if (!pinned && behind > 0 && !needsAbi) can.push("get-now", "switch");
    can.push(pinned ? "unpin" : "pin");
    if (hasRollback) can.push("rollback");
    can.push("remove");
    if (saved > 0) can.push("remove-data");

    const liveGot = actTr && actTr.got != null ? Math.max(meas.got, Number(actTr.got) || 0) : meas.got;
    const liveTotal = actTr && actTr.total ? actTr.total : meas.totalBytes;

    return {
      path: segs,
      id: segs.join("/"),
      name: rec.name || segs[segs.length - 1],
      kind: rec.kind || "app",
      source: "github",
      listed: true,
      installed: true,
      openable: meas.openable,
      complete: meas.complete,
      origin: Object.assign({}, rec.origin),
      runs: { version: rec.version || "", hash: rec.entryHash || "", commit: rec.origin.commit, why: pinned ? "pinned" : "github" },
      newest: { version: toVer, hash: toHash, commit: toCommit, votes: 0, behind, needsAbi },
      backed: { mine: false, votes: 0, hash: "" },
      phase,
      phaseReason,
      bytes: liveTotal,
      got: liveGot,
      bytesSoFar: liveGot,
      totalBytes: liveTotal,
      startBytes: meas.startBytes,
      startGot: meas.startGot,
      speed: actTr ? (Number(actTr.speed) || 0) : 0,
      eta: 0,
      sources: { peer: 0, ipfs: 0, http: Array.isArray(rec.files) ? rec.files.length : 1, local: 0 },
      disk: { program: meas.got, shared: 0, saved },
      morePower,
      askCodes: powerCodesCompat(morePower),
      policy: pol,
      last: rec.updatedAt || rec.installedAt ? { what: rec.updatedAt && rec.updatedAt !== rec.installedAt ? "switch" : "install", at: rec.updatedAt || rec.installedAt, by: "me" } : null,
      can,
    };
  }

  let _pkgRegistered = false;
  let _portNeedRegistered = false;
  function registerWithPort() {
    if (_portNeedRegistered || !L().Port || typeof L().Port.registerNeedHook !== "function") return;
    _portNeedRegistered = true;
    L().Port.registerNeedHook((k, segs, opts) => handleNeed(k, segs, opts));
  }

  function registerWithPkg() {
    if (_pkgRegistered || !L().Pkg || typeof L().Pkg.registerSource !== "function") return;
    _pkgRegistered = true;
    L().Pkg.registerSource("github", {
      async list(k) {
        const [map, pol, checks] = await Promise.all([readInstalled(k), readPolicy(k), readLastChecks(k)]);
        const rows = [];
        for (const rec of Object.values(map)) {
          if (rec && rec.path) rows.push(await toPkgStatusRow(k, rec, pol, checks));
        }
        return rows;
      },
      async status(k, segs) {
        const map = await readInstalled(k);
        const rec = map[pathKey(segs)];
        if (!rec) return null;
        const [pol, checks] = await Promise.all([readPolicy(k), readLastChecks(k)]);
        return toPkgStatusRow(k, rec, pol, checks);
      },
      async plan(k, segs, action) {
        const map = await readInstalled(k);
        const rec = map[pathKey(segs)];
        if (!rec) return null;
        const meas = await measureRecordLocal(k, rec);
        const saved = await savedDataBytesOf(k, segs);
        const cfg = await readRuntimeSettings(k);
        const hasRollback = !!(Array.isArray(rec.prevStack) && rec.prevStack.length > 0);
        const base = {
          startBytes: meas.startBytes,
          bytesSoFar: meas.got,
          totalBytes: meas.totalBytes,
          sharedWith: [],
          savedDataKept: true,
          savedDataBytes: saved,
          voteChanged: false,
          voteAction: "none",
          askCodes: [],
          undoable: false,
          undoAction: null,
        };
        if (action === "install") return Object.assign({ allowed: false, ok: false, reason: "use-system-panel", bytesToFetch: 0, bytesFreed: 0 }, base);
        if (action === "back" || action === "unback") return Object.assign({ allowed: false, ok: false, reason: "no-vote-on-github", bytesToFetch: 0, bytesFreed: 0 }, base);
        if (action === "remove") {
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: 0, bytesFreed: meas.got }, base);
        }
        if (action === "remove-data") {
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: 0, bytesFreed: saved }, base, { savedDataKept: false });
        }
        if (action === "pin" || action === "unpin") {
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: 0, bytesFreed: 0 }, base, { undoable: true, undoAction: action === "pin" ? "unpin" : "pin" });
        }
        if (action === "keep-offline") {
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: Math.max(0, meas.totalBytes - meas.got), bytesFreed: 0 }, base);
        }
        if (action === "rollback") {
          return Object.assign({ allowed: hasRollback, ok: hasRollback, reason: hasRollback ? "" : "no-previous", bytesToFetch: 0, bytesFreed: 0 }, base);
        }
        if (action === "get-now" || action === "switch") {
          const checks = await readLastChecks(k);
          const chk = checks[pathKey(segs)] || null;
          const canUndo = cfg.keepOld > 0;
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: chk ? (Number(chk.changedBytes) || 0) : 0, bytesFreed: 0 }, base, {
            askCodes: chk ? powerCodesCompat(chk.morePower) : [],
            undoable: canUndo,
            undoAction: canUndo ? "rollback" : null,
          });
        }
        if (action === "open-ready") {
          return Object.assign({ allowed: true, ok: true, reason: "", bytesToFetch: Math.max(0, meas.startBytes - meas.startGot), bytesFreed: 0 }, base);
        }
        return Object.assign({ allowed: false, ok: false, reason: "unsupported-action", bytesToFetch: 0, bytesFreed: 0 }, base);
      },
      async act(k, segs, action, opts) {
        const map = await readInstalled(k);
        const key = pathKey(segs);
        const rec = map[key];
        if (!rec) return null;
        if (action === "install") throw mkErr("use_system_panel", "GitHub install stays in the system panel (github.open)");
        if (action === "back" || action === "unback") throw mkErr("no_vote_on_github", "GitHub programs carry no community votes");
        if (action === "open-ready") {
          const meas = await measureRecordLocal(k, rec);
          return { ok: true, openable: meas.openable, missingStart: meas.startMissing, startBytes: meas.startBytes, startGot: meas.startGot, bytes: meas.totalBytes, got: meas.got };
        }
        if (action === "keep-offline") {
          return keepOffline(k, segs, opts);
        }
        if (action === "rollback") {
          return rollback(k, { path: segs });
        }
        if (action === "remove") {
          const r = await remove(k, { path: segs, dropData: false });
          return { ok: true, action: "remove", bytesFreed: r.freedBytes, voteChanged: false, savedDataKept: true, undo: null };
        }
        if (action === "remove-data") {
          const freedBytes = await dropSavedData(k, segs);
          return { ok: true, action: "remove-data", bytesFreed: freedBytes, voteChanged: false, savedDataKept: false, undo: null };
        }
        if (action === "pin") {
          const prevTrack = rec.origin.track || "tag";
          rec.origin.prevTrack = prevTrack;
          rec.origin.track = "commit";
          map[key] = rec;
          await writeInstalled(k, map);
          return { ok: true, action: "pin", commit: rec.origin.commit, undo: prevTrack !== "commit" ? { path: segs, action: "unpin" } : null };
        }
        if (action === "unpin") {
          const restoreTrack = rec.origin.prevTrack && rec.origin.prevTrack !== "commit" ? rec.origin.prevTrack : "tag";
          rec.origin.track = restoreTrack;
          delete rec.origin.prevTrack;
          map[key] = rec;
          await writeInstalled(k, map);
          return { ok: true, action: "unpin", track: restoreTrack, undo: { path: segs, action: "pin" } };
        }
        if (action === "get-now" || action === "switch") {
          const prevHash = rec.entryHash;
          const row = await updateAction(k, { path: segs, now: true, fresh: opts.fresh !== false });
          const afterMap = await readInstalled(k);
          const afterRec = afterMap[key];
          const canRollback = !!(afterRec && Array.isArray(afterRec.prevStack) && afterRec.prevStack.length > 0 && row.state === "applied");
          return {
            ok: true, action, state: row.state, fromHash: prevHash, toHash: row.to && row.to.hash, bytes: row.changedBytes || 0,
            undo: canRollback ? { path: segs, action: "rollback" } : null,
          };
        }
        throw mkErr("unsupported_action", "GitHub source does not support action: " + action);
      },
    });
  }

  function progress(k, p) {
    const o = obj(p);
    const active = st(k).active;
    if (o.path) return active.get(pathKey(o.path)) || null;
    return [...active.values()];
  }

  async function clearCache(k, p) {
    assertHostOnly(p, "github.clearCache");
    st(k).cache.clear();
    if (k && k.local) await k.local.del(CACHE_KEY).catch(() => {});
    return { cleared: true };
  }

  // ---- Mount service ------------------------------------------------------------------------
  function mount(k) {
    registerWithPkg();
    registerWithPort();
    // Register already-installed public GitHub file hashes on Port so peers can serve them by hash
    readInstalled(k).then(async (map) => {
      for (const rec of Object.values(map)) {
        for (const f of Array.isArray(rec && rec.files) ? rec.files : []) {
          if (f && f.sha256 && await k.blobs.has(f.sha256).catch(() => false)) registerPublicBlob(k, f.sha256);
        }
      }
      // Resume any background `need` paused by hours/metered before restart (or arm ONE timer)
      await scheduleResumeNeed(k).catch(() => {});
    }).catch(() => {});
    const onSettingsOrNet = () => { scheduleResumeNeed(k).catch(() => {}); };
    if (k.on) {
      k.on("pkg.settings", onSettingsOrNet);
      k.on("config", onSettingsOrNet);
      k.on("identity", () => {
        clearResumeTimer(k);
        const s = st(k);
        if (s.connOff) { try { s.connOff(); } catch {} s.connOff = null; }
        S.delete(k);
      });
    }
    const conn = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("change", onSettingsOrNet);
      st(k).connOff = () => { try { conn.removeEventListener("change", onSettingsOrNet); } catch {} };
    }
    k.svc("github", {
      parse: (p) => parseSource(p),
      open: (p) => { if (!L().GitHubPanel) throw new Error("no screen here"); return L().GitHubPanel.open(k, p); },
      inspect: (p) => inspect(k, p),
      install: (p) => install(k, p),
      list: () => list(k),
      get: (p) => getOne(k, p),
      check: (p) => check(k, p),
      updates: (p) => updates(k, p),
      update: (p) => updateAction(k, p),
      rollback: (p) => rollback(k, p),
      updatePolicy: (p) => setUpdatePolicy(k, p),
      remove: (p) => remove(k, p),
      progress: (p) => progress(k, p),
      rateLimit: () => rateLimitInfo(k),
      clearCache: (p) => clearCache(k, p),
    }, {
      _hint: "Install and update programs from public GitHub repos into private workspace (host-only writes, read-only state for ops/mi)",
      open: { hint: "open the system's own panel to install, update or remove from a public GitHub repo {repo?}; the person presses every button", sig: "<json>" },
      parse: { hint: "parse and validate owner/repo or github.com URL {repo|url, ref?, subpath?}", sig: "<json>", readOnly: true },
      inspect: { hint: "resolve commit and validate manifest without installing {repo|url, ref?, subpath?, fresh?}", sig: "<json>", readOnly: true },
      install: { hint: "[host-only] pin commit, stream-verify files into blobs, and install into private workspace {repo|url, ref?, subpath?, track?, path?, pin?, policy?}", sig: "<json>" },
      list: { hint: "list GitHub-installed programs, origins, policies, and active transfers", sig: "", readOnly: true },
      get: { hint: "inspect one installed GitHub program {path|repo}", sig: "<json>", readOnly: true },
      check: { hint: "check for updates against newest tag or branch -> pkg.updates rows {path|repo?, fresh?, applyAuto?}", sig: "<json>", readOnly: true },
      updates: { hint: "pkg.updates-shaped rows for GitHub installs {path?, fresh?}", sig: "<json>", readOnly: true },
      update: { hint: "[host-only] act on a GitHub update {path|repo, now|later|useOld|skip, fresh?}", sig: "<json>" },
      rollback: { hint: "[host-only] roll back a GitHub program to its previous kept version {path|repo}", sig: "<json>" },
      updatePolicy: { hint: "[host-only to write] read or set update policy (default ask) {path?, auto|ask|off, clear?}", sig: "<json>" },
      remove: { hint: "[host-only] forget source, revoke claims, free unreferenced blobs; keeps user saved data unless dropData:true {path|repo, dropData?}", sig: "<json>" },
      progress: { hint: "live transfer progress {openable, startBytes, startGot, got, total, speed, source, pct} {path?}", sig: "<json>", readOnly: true },
      rateLimit: { hint: "current GitHub API rate-limit status {limit, remaining, resetAt, limited, waitSec}", sig: "", readOnly: true },
      clearCache: { hint: "[host-only] clear cached GitHub API and tree responses", sig: "" },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    GitHub: {
      MANIFEST_FILE, MANIFEST_V, DEFAULT_LIMITS,
      mount, parseSource, validateManifest, safeJsonParse,
      install, inspect, list, get: getOne, check, updates, update: updateAction, rollback, keepOffline, handleNeed,
      updatePolicy: setUpdatePolicy, remove, progress, rateLimit: rateLimitInfo, clearCache,
      // Test-only hooks (not exposed as kernel.svc methods)
      _setEndpoints(k, ep, opts) {
        const s = st(k);
        Object.assign(s.endpoints, obj(ep));
        if (opts && opts.allowLocalHttp != null) s.allowLocalHttp = !!opts.allowLocalHttp;
      },
      _setLimits(k, patch) { Object.assign(st(k).limits, obj(patch)); },
      _setClock(k, fn) { st(k).clock = fn; },
      _setFetch(k, fn) { st(k).fetchImpl = fn || null; },
      _state: st,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/github.js", __lt_core_github);
})();
