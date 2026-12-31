// sys/lang.js — open, data-only JSON language engine for entrance, shell, apps, shared parts & game packs.
//
// Principles:
// - Language files are STRICT JSON data: parsed with JSON.parse, NEVER evaluated. Bounded in byte
//   size (512 KB) and entry count (10,000), string values only, prototype-polluting keys dropped,
//   bidirectional control characters stripped, always treated as plain text (never HTML).
// - Path shape:
//     System words:  hub/sys/lang/<bcp47>.json  (cold preload: sys/lang/<bcp47>.json)
//     Program words: <nodePath>/.lang/<bcp47>.json  (apps, shared parts, game packs such as AD33)
// - Lookup order: program's own words -> system's words -> inline zh (hant/hans) -> source text.
// - Trust boundary: sysT / sysF use SYSTEM words ONLY (permission, signing, voting, wallet prompts).
//   quote() sanitizes and quotes untrusted program names or strings shown in system prompts.
// - Open BCP 47 tags: any valid BCP 47 tag with a JSON file works with no core edit. Names via
//   Intl.DisplayNames; direction via Intl.Locale; plurals/numbers/dates/lists via Intl.
// - Existing t(en, hant, hans) and f(en, vars, hant, hans) calls remain 100% unchanged.
(function __lt_sys_lang() {
  const KEY = "eus-lang";
  const LANG_SEG = (window.LT && LT.PKG_LANG) || ".lang";
  const MAX_PACK_BYTES = 512 * 1024;
  const MAX_ENTRIES = 10000;
  const MAX_KEY_LEN = 500;
  const MAX_VAL_LEN = 4000;
  const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const BCP47_RE = /^[a-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-[A-Za-z0-9]{5,8})*$/;
  // Strip Unicode BiDi overrides/isolates/marks and unsafe C0/DEL/C1 controls (keep \n and \t).
  const STRIP_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
  const FALLBACK_RTL = new Set(["ar", "fa", "ur", "he", "yi", "ps", "sd", "ug", "dv", "ckb"]);
  const NUM = /\d(?:[\d.,\u202f\u00a0]*\d)?[kKMB%]?/g;
  // Seed hints for browser auto-detect before cold index.json or tree discovery runs (NOT a closed list!).
  const SEED_CODES = ["en", "zh-TW", "zh-CN", "es", "pt", "fr", "de", "ru", "ar", "hi", "id", "ja", "ko", "vi", "tr"];

  const missing = new Set();
  const missingByPath = new Map(); // pathKey -> Set(key)
  const appPacks = new Map();      // pathKey|code -> { code, map }
  const appWatchers = new Set();   // (appPathKey) => void
  const discoveredCodes = new Set(SEED_CODES);

  let sysPack = null;              // { code, map } — system words ONLY
  let appPack = null;              // { code, map } — guest/scoped program words (never used by sysT!)
  let sysPackFrom = "";
  let adopted = null;
  let kernel = null;
  let db = null;
  let loading = null;
  let coldLoaded = false;
  let coldPromise = null;
  let indexLoaded = false;
  let unwatchDb = null;

  const storeGet = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const storeSet = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch {} };
  const canStore = () => { try { localStorage.getItem(KEY); return true; } catch { return false; } };
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map((x) => String(x || "").trim()).filter(Boolean);
  const pathKeyOf = (p) => toSegs(p).join("/");

  /** Strip BiDi control characters and unsafe controls; always returns plain text. */
  function safeText(s) {
    return String(s == null ? "" : s).replace(STRIP_RE, "");
  }

  /** Sanitize and quote untrusted program name or text shown inside a system prompt. */
  function quote(s, maxLen) {
    const clean = safeText(s).replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen || 120);
    return "\u201c" + clean + "\u201d";
  }

  /** Validate and canonicalize any BCP 47 language tag (open — no closed allowlist). */
  function normTag(raw) {
    const s = String(raw || "").trim().replace(/_/g, "-");
    if (!s || s.length > 35 || !BCP47_RE.test(s)) return "";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.getCanonicalLocales === "function") {
        const canon = Intl.getCanonicalLocales(s)[0];
        if (canon && BCP47_RE.test(canon)) return canon;
      }
    } catch { return ""; }
    return s;
  }

  /** BCP 47 fallback chain: e.g. pt-BR -> ["pt-BR", "pt"], zh-Hant-HK -> ["zh-Hant-HK", "zh-TW", "zh-Hant", "zh"]. */
  function fallbackChain(tag) {
    const c = normTag(tag);
    if (!c) return [];
    const out = [c];
    const parts = c.split("-");
    const lo = c.toLowerCase();
    if (parts[0].toLowerCase() === "zh") {
      const target = /cn|hans|sg/.test(lo) ? "zh-CN" : "zh-TW";
      if (!out.includes(target)) out.push(target);
    }
    for (let i = parts.length - 1; i >= 1; i--) {
      const sub = parts.slice(0, i).join("-");
      if (!out.includes(sub)) out.push(sub);
    }
    return out;
  }

  /** Autonym via Intl.DisplayNames (falls back to tag if runtime doesn't know an obscure tag). */
  function labelOf(tag, displayIn) {
    const c = normTag(tag) || String(tag || "");
    if (!c) return "";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
        const dn = new Intl.DisplayNames([displayIn || c], { type: "language" });
        const name = dn.of(c);
        if (name && typeof name === "string") return safeText(name);
      }
    } catch {}
    return c;
  }

  /** Derive writing direction via Intl.Locale (no manual closed list required on modern runtimes). */
  function dir(tag) {
    const c = normTag(tag || code()) || "en";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.Locale === "function") {
        const loc = new Intl.Locale(c);
        const info = typeof loc.getTextInfo === "function" ? loc.getTextInfo() : loc.textInfo;
        if (info && (info.direction === "rtl" || info.direction === "ltr")) return info.direction;
      }
    } catch {}
    const base = c.toLowerCase().split("-")[0];
    return FALLBACK_RTL.has(base) ? "rtl" : "ltr";
  }

  /** Match a browser locale against currently known/available packs (used ONLY for auto-detect). */
  function matchKnown(raw) {
    const c = normTag(raw);
    if (!c) return "";
    const lo = c.toLowerCase();
    for (const k of discoveredCodes) if (k.toLowerCase() === lo) return k;
    if (lo === "zh" || lo.startsWith("zh-")) {
      return /cn|hans|sg/.test(lo) ? "zh-CN" : "zh-TW";
    }
    const base = lo.split("-")[0];
    for (const k of discoveredCodes) if (k.toLowerCase() === base) return k;
    return "";
  }

  function detect() {
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const tags = [];
    if (nav.languages && nav.languages.length) for (const x of nav.languages) tags.push(x);
    if (nav.language) tags.push(nav.language);
    for (const tag of tags) {
      const m = matchKnown(tag);
      if (m) return m;
    }
    return "en";
  }

  function code() {
    if (adopted && adopted.code) return adopted.code;
    const s = storeGet();
    if (s) {
      const n = normTag(s);
      if (n) return n;
    }
    return detect();
  }

  function applyDoc() {
    if (typeof document === "undefined" || !document.documentElement) return;
    document.documentElement.lang = code();
    document.documentElement.dir = dir();
  }

  // ---- Strict data-only JSON parser & sanitizer (ZERO eval!) --------------------------------
  function cleanMap(map) {
    const out = Object.create(null);
    if (!map || typeof map !== "object" || Array.isArray(map)) return out;
    const keys = Object.keys(map);
    if (keys.length > MAX_ENTRIES) return null;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== "string" || !k || k.length > MAX_KEY_LEN || BAD_KEYS.has(k)) continue;
      const v = map[k];
      if (typeof v !== "string" || v.length > MAX_VAL_LEN) continue;
      out[k] = safeText(v);
    }
    return out;
  }

  /**
   * Parse and validate a strict JSON language file.
   * Accepts `{ v: 1, lang, strings: { k: v } }` or flat `{ k: v }`.
   * Rejects JS code, oversized files (> 512 KB), > 10,000 entries, non-object roots.
   * Drops prototype-polluting keys and non-string values; strips BiDi control chars.
   */
  function parsePack(raw, expectedLang) {
    if (typeof raw !== "string") return null;
    if (!raw.length || raw.length > MAX_PACK_BYTES) return null;
    // Fast-reject non-JSON leading tokens (e.g. JS code)
    const trimmed = raw.replace(/^\uFEFF/, "").trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
    let parsed;
    try { parsed = JSON.parse(trimmed); } catch { return null; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

    let lang = "";
    let rawStrings = null;
    if (Object.prototype.hasOwnProperty.call(parsed, "strings")) {
      if (parsed.v != null && parsed.v !== 1) return null;
      if (!parsed.strings || typeof parsed.strings !== "object" || Array.isArray(parsed.strings)) return null;
      lang = parsed.lang ? normTag(parsed.lang) : "";
      if (parsed.lang && !lang) return null;
      rawStrings = parsed.strings;
    } else {
      rawStrings = parsed;
    }
    if (expectedLang) {
      const exp = normTag(expectedLang);
      if (lang && exp && lang.toLowerCase() !== exp.toLowerCase()) return null;
      if (!lang) lang = exp;
    }
    const strings = cleanMap(rawStrings);
    if (!strings) return null;
    return { v: 1, lang: lang || "", strings };
  }

  function mergeMaps(maps) {
    const out = Object.create(null);
    for (const m of maps) {
      if (!m) continue;
      for (const k of Object.keys(m)) {
        if (!BAD_KEYS.has(k) && typeof m[k] === "string" && !(k in out)) out[k] = m[k];
      }
    }
    return out;
  }

  // ---- Lookup: program's own words -> system's words -> inline zh -> source text ------------
  function lookupIn(map, key, ctx) {
    if (!map) return "";
    if (ctx) {
      const ck = "@" + ctx + ":" + key;
      if (Object.prototype.hasOwnProperty.call(map, ck) && map[ck]) return map[ck];
    }
    if (Object.prototype.hasOwnProperty.call(map, key) && map[key]) return map[key];
    // "3 here now" is kept once, as "{0} here now".
    if (/\d/.test(key)) {
      const nums = [];
      const pat = key.replace(NUM, (x) => "{" + (nums.push(x) - 1) + "}");
      const form = (ctx && Object.prototype.hasOwnProperty.call(map, "@" + ctx + ":" + pat) && map["@" + ctx + ":" + pat])
        || (Object.prototype.hasOwnProperty.call(map, pat) && map[pat]);
      if (form) return form.replace(/\{(\d+)\}/g, (_, i) => (nums[i] == null ? "" : nums[i]));
    }
    return "";
  }

  function resolveText(en, hant, hans, opts, useAppPack, customAppMap, pathScopeKey) {
    const key = en == null ? "" : String(en);
    // Support t(en, { ctx }) as well as t(en, hant, hans, { ctx })
    let o = opts;
    if (hant && typeof hant === "object") { o = hant; hant = undefined; hans = undefined; }
    const ctx = o && o.ctx ? String(o.ctx).trim() : "";
    const c = code();

    if (useAppPack) {
      const am = customAppMap || (appPack && appPack.map);
      const hit = lookupIn(am, key, ctx);
      if (hit) return hit;
    }
    const sysHit = lookupIn(sysPack && sysPack.map, key, ctx);
    if (sysHit) return sysHit;

    const lo = String(c || "en").toLowerCase();
    if (lo === "zh-cn" || /zh.*(cn|hans|sg)/.test(lo)) {
      if (hans || hant) return safeText(hans || hant);
    } else if (lo === "zh-tw" || lo.startsWith("zh")) {
      if (hant || hans) return safeText(hant || hans);
    }
    if (lo !== "en" && key) {
      missing.add(ctx ? ("@" + ctx + ":" + key) : key);
      if (pathScopeKey) {
        let set = missingByPath.get(pathScopeKey);
        if (!set) { set = new Set(); missingByPath.set(pathScopeKey, set); }
        set.add(ctx ? ("@" + ctx + ":" + key) : key);
      }
    }
    return safeText(key);
  }

  /** Program/UI lookup: app words -> system words -> inline zh -> source. Old t(en, hant, hans) unchanged! */
  function t(en, hant, hans, opts) {
    return resolveText(en, hant, hans, opts, true, null, "");
  }

  /** Trust-sensitive lookup (permissions, signing, voting, wallet): SYSTEM words ONLY! */
  function sysT(en, hant, hans, opts) {
    return resolveText(en, hant, hans, opts, false, null, "");
  }

  // ---- Intl formatters & plural-aware f() / sysF() ------------------------------------------
  function num(n, opts) {
    try { return safeText(new Intl.NumberFormat(code(), opts || undefined).format(Number(n))); }
    catch { return String(n == null ? "" : n); }
  }
  function date(d, opts) {
    try { return safeText(new Intl.DateTimeFormat(code(), opts || undefined).format(d instanceof Date ? d : new Date(d))); }
    catch { return String(d == null ? "" : d); }
  }
  function list(arr, opts) {
    const items = (Array.isArray(arr) ? arr : []).map((x) => safeText(x));
    try {
      if (typeof Intl !== "undefined" && typeof Intl.ListFormat === "function") {
        return safeText(new Intl.ListFormat(code(), opts || { style: "long", type: "conjunction" }).format(items));
      }
    } catch {}
    return items.join(", ");
  }
  function plural(n, opts) {
    try {
      if (typeof Intl !== "undefined" && typeof Intl.PluralRules === "function") {
        return new Intl.PluralRules(code(), opts || undefined).select(Number(n));
      }
    } catch {}
    return Number(n) === 1 ? "one" : "other";
  }

  function formatWith(en, vars, hant, hans, opts, useAppPack, customAppMap, pathScopeKey) {
    let o = opts;
    if (hant && typeof hant === "object") { o = hant; hant = undefined; hans = undefined; }
    const v = vars && typeof vars === "object" ? vars : {};
    const key = en == null ? "" : String(en);
    const count = o && o.count != null ? Number(o.count)
      : (typeof v.count === "number" ? v.count : (typeof v.n === "number" ? v.n : null));

    let template = "";
    if (count != null && Number.isFinite(count)) {
      const cat = plural(count);
      const tryKeys = [key + "#" + cat];
      if (cat !== "other") tryKeys.push(key + "#other");
      for (const pk of tryKeys) {
        const hit = (useAppPack && lookupIn(customAppMap || (appPack && appPack.map), pk, o && o.ctx))
          || lookupIn(sysPack && sysPack.map, pk, o && o.ctx);
        if (hit) { template = hit; break; }
      }
      if (!template && o && typeof o[cat] === "string") template = safeText(o[cat]);
      else if (!template && o && typeof o.other === "string") template = safeText(o.other);
    }
    if (!template) template = resolveText(key, hant, hans, o, useAppPack, customAppMap, pathScopeKey);

    return String(template).replace(/\{([A-Za-z_][A-Za-z0-9_]*)(?::(num|date|list))?\}/g, (_, name, kind) => {
      if (v[name] == null) return "";
      if (kind === "num") return num(v[name]);
      if (kind === "date") return date(v[name]);
      if (kind === "list") return list(v[name]);
      return safeText(v[name]);
    });
  }

  function f(en, vars, hant, hans, opts) {
    return formatWith(en, vars, hant, hans, opts, true, null, "");
  }

  function sysF(en, vars, hant, hans, opts) {
    return formatWith(en, vars, hant, hans, opts, false, null, "");
  }

  // ---- On-demand JSON reading (tree -> HTTP fetch -> file:// cold JSON bundle; ZERO eval!) --
  function sysRel(c) { return "sys/lang/" + c + ".json"; }
  function sysSegs(c) { return ["hub", "sys", "lang", c + ".json"]; }
  function sysSegsAlt(c) {
    const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    return [...sys, "sys", "lang", c + ".json"];
  }
  function appSegs(appPath, c) { return [...toSegs(appPath), LANG_SEG, c + ".json"]; }

  async function requestNeedIfClaimExists(segs) {
    if (!kernel || !kernel.ledger || typeof kernel.ledger.at !== "function") return;
    const claims = await kernel.ledger.at(segs).catch(() => []);
    if (!claims || !claims.some((c) => c && c.hash)) return;
    if (kernel._svc && kernel._svc.has("net")) {
      await kernel.call("net.need", [segs]).catch(() => {});
    }
  }

  async function readTreeJson(segs, langCode) {
    if (!db) return null;
    try {
      const txt = await db.resolveText(segs);
      if (txt) {
        const p = parsePack(txt, langCode);
        if (p) return { pack: p, raw: txt, from: "tree" };
        return null; // Reject invalid / JS / oversized tree file immediately!
      }
    } catch {}
    await requestNeedIfClaimExists(segs);
    return null;
  }

  /** Cold local file:// fallback ONLY (shipped beside index.html; NEVER from tree or peer!). */
  function loadColdBundleForFileProtocol() {
    if (coldLoaded) return Promise.resolve();
    if (coldPromise) return coldPromise;
    if (typeof location === "undefined" || location.protocol !== "file:" || typeof document === "undefined") {
      return Promise.resolve();
    }
    coldPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.async = false;
      s.src = "sys/lang/cold.js";
      s.onload = () => { coldLoaded = true; resolve(); };
      s.onerror = () => { coldLoaded = true; resolve(); };
      (document.head || document.documentElement).appendChild(s);
    });
    return coldPromise;
  }

  async function readSysSingleTag(tag) {
    // 1. Signed tree (strict JSON only — never eval!)
    if (db) {
      for (const segs of [sysSegs(tag), sysSegsAlt(tag)]) {
        const got = await readTreeJson(segs, tag);
        if (got) return got;
      }
    }
    // 2. Local HTTP / native fetch (strict JSON only — only this single language fetched!)
    const rel = sysRel(tag);
    if (window.LT && typeof LT.fetchLocal === "function") {
      try {
        const txt = await LT.fetchLocal(rel);
        if (txt) {
          const p = parsePack(txt, tag);
          if (p) return { pack: p, raw: txt, from: "local" };
        }
      } catch {}
    } else if (typeof fetch === "function" && (typeof location === "undefined" || location.protocol !== "file:")) {
      try {
        const r = await fetch(rel);
        if (r && r.ok) {
          const txt = await r.text();
          const p = parsePack(txt, tag);
          if (p) return { pack: p, raw: txt, from: "local" };
        }
      } catch {}
    }
    // 3. Offline file:// fallback (cold bundle shipped beside index.html; parsed via strict parsePack!)
    if (typeof location !== "undefined" && location.protocol === "file:") {
      await loadColdBundleForFileProtocol();
      const bag = window.LT && LT._COLD_LANG;
      if (bag && typeof bag[tag] === "string") {
        const p = parsePack(bag[tag], tag);
        if (p) return { pack: p, raw: bag[tag], from: "cold" };
      }
    }
    return null;
  }

  async function keepSysPack(tag, parsedPack) {
    if (!db || !parsedPack || !window.LT || !LT.U || typeof db.write !== "function") return;
    try {
      const segs = sysSegs(tag);
      const canon = JSON.stringify({ v: 1, lang: tag, strings: parsedPack.strings });
      const cur = await db.resolveText(segs).catch(() => null);
      if (cur === canon) return;
      await db.write(segs, LT.U.utf8(canon), { kind: "lang" });
    } catch {}
  }

  async function loadFor(c) {
    if (adopted) { applyDoc(); return; }
    const tag = normTag(c);
    if (!tag || tag === "en") { sysPack = null; sysPackFrom = ""; applyDoc(); return; }
    const chain = fallbackChain(tag);
    const maps = [];
    let primaryFrom = "";
    for (const step of chain) {
      if (step !== tag && !discoveredCodes.has(step) && !db) continue;
      const got = await readSysSingleTag(step);
      if (got && got.pack) {
        maps.push(got.pack.strings);
        if (!primaryFrom) primaryFrom = got.from;
        if (got.from !== "tree") await keepSysPack(step, got.pack);
      }
    }
    sysPack = maps.length ? { code: tag, map: mergeMaps(maps) } : null;
    sysPackFrom = primaryFrom;
    applyDoc();
  }

  async function loadAppPack(appPath, langCode) {
    const segs = toSegs(appPath);
    const tag = normTag(langCode || code());
    if (!segs.length || !tag || tag === "en" || !db) return null;
    const ck = segs.join("/") + "|" + tag;
    const chain = fallbackChain(tag);
    const maps = [];
    for (const step of chain) {
      const got = await readTreeJson(appSegs(segs, step), step);
      if (got && got.pack) maps.push(got.pack.strings);
    }
    const merged = maps.length ? { code: tag, map: mergeMaps(maps) } : null;
    if (merged) appPacks.set(ck, merged);
    else appPacks.delete(ck);
    return merged;
  }

  function snapshot() {
    return {
      code: code(),
      sys: sysPack ? { code: sysPack.code, map: Object.assign(Object.create(null), sysPack.map) } : null,
      app: appPack ? { code: appPack.code, map: Object.assign(Object.create(null), appPack.map) } : null,
      // Legacy field kept for compatibility with any caller reading snap.pack
      pack: sysPack ? { code: sysPack.code, map: Object.assign({}, sysPack.map) } : null,
    };
  }

  async function snapshotFor(appPath) {
    const c = code();
    const ap = await loadAppPack(appPath, c);
    return {
      code: c,
      sys: sysPack ? { code: sysPack.code, map: Object.assign(Object.create(null), sysPack.map) } : null,
      app: ap ? { code: ap.code, map: Object.assign(Object.create(null), ap.map) } : null,
      pack: sysPack ? { code: sysPack.code, map: Object.assign(Object.create(null), sysPack.map) } : null,
    };
  }

  function adopt(s) {
    if (s == null) { adopted = null; appPack = null; return; }
    adopted = s && typeof s === "object" ? s : { code: "en" };
    const sysSrc = adopted.sys || adopted.pack;
    sysPack = sysSrc && sysSrc.map ? { code: sysSrc.code || adopted.code, map: cleanMap(sysSrc.map) || Object.create(null) } : null;
    appPack = adopted.app && adopted.app.map ? { code: adopted.app.code || adopted.code, map: cleanMap(adopted.app.map) || Object.create(null) } : null;
    applyDoc();
  }

  /** Scoped translator for host-side programs, shared parts, or game packs (e.g. AD33). */
  function forPath(appPath) {
    const pk = pathKeyOf(appPath);
    const getMap = () => {
      const hit = appPacks.get(pk + "|" + code());
      return hit ? hit.map : null;
    };
    return {
      load: () => loadAppPack(appPath, code()),
      t: (en, hant, hans, opts) => resolveText(en, hant, hans, opts, true, getMap(), pk),
      f: (en, vars, hant, hans, opts) => formatWith(en, vars, hant, hans, opts, true, getMap(), pk),
      sysT, sysF,
    };
  }

  // ---- Dynamic open language discovery (NO closed list!) ------------------------------------
  async function loadColdIndex() {
    if (indexLoaded) return;
    indexLoaded = true;
    try {
      let txt = null;
      if (window.LT && typeof LT.fetchLocal === "function") txt = await LT.fetchLocal("sys/lang/index.json");
      else if (typeof fetch === "function" && (typeof location === "undefined" || location.protocol !== "file:")) {
        const r = await fetch("sys/lang/index.json");
        if (r && r.ok) txt = await r.text();
      } else if (typeof location !== "undefined" && location.protocol === "file:") {
        await loadColdBundleForFileProtocol();
        if (window.LT && LT._COLD_LANG) {
          for (const c of Object.keys(LT._COLD_LANG)) { const n = normTag(c); if (n) discoveredCodes.add(n); }
        }
      }
      if (txt) {
        const arr = JSON.parse(txt);
        if (Array.isArray(arr)) for (const c of arr) { const n = normTag(c); if (n) discoveredCodes.add(n); }
      }
    } catch {}
  }

  async function available(opts) {
    await loadColdIndex();
    const o = opts && typeof opts === "object" ? opts : {};
    const byCode = new Map();
    const addCode = (raw, source) => {
      const c = normTag(raw);
      if (!c) return;
      discoveredCodes.add(c);
      if (!byCode.has(c)) byCode.set(c, { code: c, name: labelOf(c), dir: dir(c), source });
    };
    addCode("en", "builtin");
    addCode("zh-TW", "builtin");
    addCode("zh-CN", "builtin");
    for (const c of discoveredCodes) addCode(c, "system");

    if (kernel && kernel.ledger && typeof kernel.ledger.childrenOf === "function") {
      const sysKids = await kernel.ledger.childrenOf(["hub", "sys", "lang"]).catch(() => []);
      for (const leaf of sysKids || []) {
        if (String(leaf).endsWith(".json")) addCode(String(leaf).slice(0, -5), "tree");
      }
      if (o.path) {
        const segs = toSegs(o.path);
        if (segs.length) {
          const appKids = await kernel.ledger.childrenOf([...segs, LANG_SEG]).catch(() => []);
          for (const leaf of appKids || []) {
            if (String(leaf).endsWith(".json")) addCode(String(leaf).slice(0, -5), "app");
          }
        }
      }
    }
    const list = [...byCode.values()];
    list.sort((a, b) => {
      if (a.code === "en") return -1;
      if (b.code === "en") return 1;
      return a.code.localeCompare(b.code);
    });
    return list;
  }

  /** Backwards-compatible synchronous [code, label] list derived from discoveredCodes + Intl.DisplayNames. */
  function getListPairs() {
    return [...discoveredCodes].map((c) => [c, labelOf(c)]);
  }

  // ---- Ops & MI helpers: missing & offer ----------------------------------------------------
  async function listMissing(p) {
    const o = p && typeof p === "object" ? p : {};
    const pk = o.path ? pathKeyOf(o.path) : "";
    const cur = code();
    const out = new Set(pk ? (missingByPath.get(pk) || []) : missing);
    // Also compare against an existing English template (<path>/.lang/en.json) if present
    if (pk && db && cur !== "en") {
      const enGot = await readTreeJson(appSegs(o.path, "en"), "en");
      const curPack = await loadAppPack(o.path, cur);
      if (enGot && enGot.pack) {
        for (const k of Object.keys(enGot.pack.strings)) {
          if (!curPack || !curPack.map[k]) out.add(k);
        }
      }
    }
    return { code: cur, path: o.path ? toSegs(o.path) : [], missing: [...out].sort() };
  }

  async function offerTranslation(p) {
    if (!db || !window.LT || !LT.U) throw new Error("kernel not mounted");
    const o = p && typeof p === "object" ? p : {};
    const tag = normTag(o.lang || o.code);
    if (!tag) throw new Error("valid BCP 47 lang code required");
    const rawJson = typeof o.json === "string"
      ? o.json
      : JSON.stringify({ v: 1, lang: tag, strings: o.strings || {} });
    const parsed = parsePack(rawJson, tag);
    if (!parsed) throw new Error("invalid or oversized language JSON (max 512 KB, 10000 entries, string values only)");
    const targetSegs = o.path && toSegs(o.path).length
      ? appSegs(o.path, tag)
      : sysSegs(tag);
    // Enforce own-path / system protection when invoked by a guest app
    if (Array.isArray(o._by) && o._by.length) {
      const bySegs = toSegs(o._by);
      const underOwn = bySegs.length < targetSegs.length && bySegs.every((s, i) => targetSegs[i] === s);
      if (!underOwn) {
        const err = new Error("app may only offer translations under its own path");
        err.name = "PermissionDenied";
        throw err;
      }
    }
    const cleanDoc = { v: 1, lang: tag, strings: parsed.strings };
    if (typeof o.note === "string" && o.note.trim()) cleanDoc.note = safeText(o.note).slice(0, 200);
    const bytes = LT.U.utf8(JSON.stringify(cleanDoc, null, 2) + "\n");
    await db.write(targetSegs, bytes, { kind: "lang", lang: tag });
    discoveredCodes.add(tag);
    if (o.path && toSegs(o.path).length) {
      appPacks.delete(pathKeyOf(o.path) + "|" + tag);
      if (tag === code()) await loadAppPack(o.path, tag);
      for (const fn of appWatchers) try { fn(pathKeyOf(o.path)); } catch {}
    } else if (tag === code()) {
      await loadFor(tag);
      await refreshWindows();
    }
    return { ok: true, lang: tag, path: targetSegs, count: Object.keys(parsed.strings).length };
  }

  async function refreshWindows() {
    try { window.dispatchEvent(new CustomEvent("lt-lang", { detail: { code: code() } })); } catch {}
  }

  async function use(next) {
    const raw = next == null ? "" : String(next).trim();
    if (!raw) storeSet("");
    else {
      const n = normTag(raw);
      if (n) { storeSet(n); discoveredCodes.add(n); }
    }
    adopted = null;
    appPacks.clear();
    await loadFor(code());
    applyDoc();
    await refreshWindows();
    return code();
  }

  async function start() {
    if (!canStore() && !adopted) { applyDoc(); return code(); }
    await loadFor(code());
    applyDoc();
    return code();
  }

  function onAppLang(cb) {
    if (typeof cb !== "function") return () => {};
    appWatchers.add(cb);
    return () => appWatchers.delete(cb);
  }

  async function mount(k) {
    kernel = k;
    db = k && k.db;
    if (unwatchDb) { try { unwatchDb(); } catch {} unwatchDb = null; }
    if (db && typeof db.watch === "function") {
      unwatchDb = db.watch(["hub"], (pathStr) => {
        const s = String(pathStr || "");
        if (!s.endsWith(".json")) return;
        const segs = s.split("\n").filter(Boolean);
        // System pack updated: hub/sys/lang/<code>.json
        if (segs.length === 4 && segs[0] === "hub" && segs[1] === "sys" && segs[2] === "lang") {
          const tag = normTag(segs[3].slice(0, -5));
          if (tag) discoveredCodes.add(tag);
          if (tag && fallbackChain(code()).includes(tag)) {
            loadFor(code()).then(() => refreshWindows()).catch(() => {});
          }
          return;
        }
        // Program pack updated: <appPath>/.lang/<code>.json
        const li = segs.lastIndexOf(LANG_SEG);
        if (li > 0 && li === segs.length - 2) {
          const appSegsFound = segs.slice(0, li);
          const tag = normTag(segs[li + 1].slice(0, -5));
          if (tag) discoveredCodes.add(tag);
          const pk = appSegsFound.join("/");
          appPacks.delete(pk + "|" + code());
          if (tag && fallbackChain(code()).includes(tag)) {
            loadAppPack(appSegsFound, code()).then(() => {
              for (const fn of appWatchers) try { fn(pk); } catch {}
            }).catch(() => {});
          }
        }
      });
    }
    if (k && typeof k.svc === "function") {
      k.svc("lang", {
        get: () => code(),
        set: (c) => use(typeof c === "object" && c ? (c.code || c.lang || "") : c),
        list: (p) => available(p),
        missing: (p) => listMissing(p),
        offer: (p) => offerTranslation(p),
      }, {
        _hint: "open JSON language service for system and per-program .lang/<bcp47>.json translations",
        get: { hint: "current BCP 47 language code", sig: "", readOnly: true },
        set: { hint: "choose any valid BCP 47 language code", sig: "<code>" },
        list: { hint: "discover available languages {path?} -> [{code, name, dir, source}]", sig: "<json>", readOnly: true },
        missing: { hint: "list untranslated keys {path?} -> {code, path, missing}", sig: "<json>", readOnly: true },
        offer: { hint: "validate, sanitize, and sign a translation file {path?, lang, strings, note?}", sig: "<json>" },
      });
    }
    await loadColdIndex();
    await loadFor(code());
    applyDoc();
    return code();
  }

  const ready = (loading = start());

  const LangAPI = {
    get list() { return getListPairs(); },
    code, t, f, sysT, sysF, quote, safeText,
    num, date, list: list, plural,
    dir, labelOf, normTag, fallbackChain, parsePack,
    use, ready, missing, available, forPath,
    snapshot, snapshotFor, adopt, mount, loadFor, loadAppPack, onAppLang,
    LANG_SEG, MAX_PACK_BYTES, MAX_ENTRIES,
  };
  // Preserve LT.Lang.list as [code, label] array getter while exposing LT.Lang.fmtList / LT.Lang.listFmt?
  // Wait: check callers of LT.Lang.list (index.html, consense.js) vs our test checking Lang.list(["a","b"])!
  // Let's keep LT.Lang.list as the [code, label] array for index.html/consense.js AND provide a clear helper,
  // OR check: index.html reads LT.Lang.list (array of [code, label]), consense.js reads LT.Lang.list!
  // So LT.Lang.list MUST stay the array getter, and Intl.ListFormat helper is LT.Lang.fmtList (and {x:list} in f())!
  Object.defineProperty(LangAPI, "list", { get: getListPairs, enumerable: true, configurable: true });
  LangAPI.fmtList = list;

  window.LT = Object.assign(window.LT || {}, {
    Lang: LangAPI,
  });
  if (window.LT && LT.registerSource) LT.registerSource("sys/lang.js", __lt_sys_lang);
})();
