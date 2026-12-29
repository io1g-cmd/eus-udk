// sys/lang.js — one language choice for the entrance, the shell, and every guest frame.
// English is the key. Chinese stays inline (hant / hans). Other languages load one pack.
(function __lt_sys_lang() {
  const KEY = "eus-lang";
  const LIST = [
    ["en", "English"], ["zh-TW", "繁體中文"], ["zh-CN", "简体中文"],
    ["es", "Español"], ["pt", "Português"], ["fr", "Français"], ["de", "Deutsch"],
    ["ru", "Русский"], ["ar", "العربية"], ["hi", "हिन्दी"], ["id", "Bahasa Indonesia"],
    ["ja", "日本語"], ["ko", "한국어"], ["vi", "Tiếng Việt"], ["tr", "Türkçe"],
  ];
  const CODES = new Set(LIST.map((x) => x[0]));
  const RTL = new Set(["ar", "fa", "ur", "he"]);
  const NUM = /\d(?:[\d.,\u202f\u00a0]*\d)?[kKMB%]?/g;
  const missing = new Set();
  let pack = null;
  let packSrc = "";
  let packFrom = "";
  let packEl = null;
  let adopted = null;
  let kernel = null;
  let db = null;
  let loading = null;

  const storeGet = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const storeSet = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch {} };
  const canStore = () => { try { localStorage.getItem(KEY); return true; } catch { return false; } };

  function matchOne(raw) {
    const l = String(raw || "").trim().toLowerCase().replace(/_/g, "-");
    if (!l) return "";
    for (const [c] of LIST) if (c.toLowerCase() === l) return c;
    if (l === "zh" || l.startsWith("zh-")) {
      if (/cn|hans|sg/.test(l)) return "zh-CN";
      return "zh-TW";
    }
    const base = l.split("-")[0];
    return CODES.has(base) ? base : "";
  }

  function detect() {
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const tags = [];
    if (nav.languages && nav.languages.length) for (const x of nav.languages) tags.push(x);
    if (nav.language) tags.push(nav.language);
    for (const tag of tags) {
      const m = matchOne(tag);
      if (m) return m;
    }
    return "en";
  }

  function code() {
    if (adopted && adopted.code) return adopted.code;
    const s = storeGet();
    if (s) {
      if (CODES.has(s)) return s;
      const m = matchOne(s);
      if (m) return m;
    }
    return detect();
  }

  function dir() {
    const c = String(code() || "en").toLowerCase();
    return RTL.has(c) || RTL.has(c.split("-")[0]) ? "rtl" : "ltr";
  }

  function applyDoc() {
    if (typeof document === "undefined" || !document.documentElement) return;
    document.documentElement.lang = code();
    document.documentElement.dir = dir();
  }

  function cleanMap(map) {
    const out = Object.create(null);
    if (!map || typeof map !== "object") return out;
    for (const k of Object.keys(map)) {
      if (typeof k === "string" && typeof map[k] === "string") out[k] = map[k];
    }
    return out;
  }

  function take(c, map) {
    const want = matchOne(c) || String(c || "");
    pack = { code: want, map: cleanMap(map) };
  }

  function dropPack() {
    pack = null;
    packSrc = "";
    packFrom = "";
    if (packEl) { try { packEl.remove(); } catch {} packEl = null; }
  }

  function t(en, hant, hans) {
    const key = en == null ? "" : String(en);
    const c = code();
    if (pack && pack.map && Object.prototype.hasOwnProperty.call(pack.map, key) && pack.map[key]) return pack.map[key];
    // "3 here now" is kept once, as "{0} here now".
    if (pack && pack.map && /\d/.test(key)) {
      const nums = [], form = pack.map[key.replace(NUM, (x) => "{" + (nums.push(x) - 1) + "}")];
      if (form) return form.replace(/\{(\d+)\}/g, (_, i) => (nums[i] == null ? "" : nums[i]));
    }
    if (c === "zh-CN") {
      if (hans || hant) return hans || hant;
    } else if (c === "zh-TW" || String(c).toLowerCase().startsWith("zh")) {
      if (hant || hans) return hant || hans;
    }
    if (c !== "en" && key) missing.add(key);
    return key;
  }

  function f(en, vars, hant, hans) {
    const s = t(en, hant, hans);
    const v = vars && typeof vars === "object" ? vars : {};
    return String(s).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n) => (v[n] == null ? "" : String(v[n])));
  }

  function packRel(c) { return "sys/lang/" + c + ".js"; }
  function packSegs(c) {
    return ["hub", "sys", "lang", c + ".js"];
  }
  function packSegsAlt(c) {
    const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    return [...sys, "sys", "lang", c + ".js"];
  }

  function loadViaScript(c) {
    return new Promise((resolve) => {
      if (typeof document === "undefined") return resolve(null);
      const s = document.createElement("script");
      packEl = s;
      s.async = false;
      s.src = packRel(c);
      s.onload = () => resolve(pack && pack.code === c ? packSrcFromMap(c) : null);
      s.onerror = () => resolve(null);
      (document.head || document.documentElement).appendChild(s);
    });
  }

  function packSrcFromMap(c) {
    if (!pack || pack.code !== c) return "";
    return "LT.langPack(" + JSON.stringify(c) + ", " + JSON.stringify(pack.map) + ");\n";
  }

  async function readPack(c) {
    if (db) {
      for (const segs of [packSegs(c), packSegsAlt(c)]) {
        try {
          const src = await db.resolveText(segs);
          if (src) return { src, from: "tree" };
        } catch {}
      }
    }
    if (window.LT && typeof LT.fetchLocal === "function") {
      try {
        const src = await LT.fetchLocal(packRel(c));
        if (src) return { src, from: "local" };
      } catch {}
    }
    const via = await loadViaScript(c);
    if (via) return { src: via, from: "script" };
    return null;
  }

  async function keepPack(c, src) {
    if (!db || !src || !window.LT || !LT.U || typeof db.write !== "function") return;
    try {
      const segs = packSegs(c);
      const cur = await db.resolveText(segs).catch(() => null);
      if (cur === src) return;
      await db.write(segs, LT.U.utf8(src), { kind: "sys-code" });
    } catch {}
  }

  async function loadFor(c) {
    if (adopted) {
      applyDoc();
      return;
    }
    if (!c || c === "en") { dropPack(); applyDoc(); return; }
    if (pack && pack.code === c) { applyDoc(); return; }
    dropPack();
    const got = await readPack(c);
    if (got && got.src) {
      try { (0, eval)(got.src); } catch {}
      if (pack && pack.code !== c) pack = null;
      packSrc = got.src;
      packFrom = got.from;
      if (got.from !== "tree") await keepPack(c, got.src);
    }
    applyDoc();
  }

  function snapshot() {
    return {
      code: code(),
      pack: pack ? { code: pack.code, map: Object.assign({}, pack.map) } : null,
    };
  }

  function adopt(s) {
    if (s == null) { adopted = null; return; }
    adopted = s && typeof s === "object" ? s : { code: "en", pack: null };
    dropPack();
    if (adopted.pack && adopted.pack.map) pack = { code: adopted.pack.code || adopted.code, map: cleanMap(adopted.pack.map) };
    applyDoc();
  }

  async function refreshWindows() {
    try { window.dispatchEvent(new CustomEvent("lt-lang", { detail: { code: code() } })); } catch {}
  }

  async function use(next) {
    const raw = next == null ? "" : String(next);
    if (!raw) storeSet("");
    else {
      const m = CODES.has(raw) ? raw : matchOne(raw);
      if (m) storeSet(m);
    }
    adopted = null;
    await loadFor(code());
    applyDoc();
    await refreshWindows();
    return code();
  }

  async function start() {
    if (!canStore() && !adopted) {
      applyDoc();
      return code();
    }
    await loadFor(code());
    applyDoc();
    return code();
  }

  async function mount(k) {
    kernel = k;
    db = k && k.db;
    if (k && typeof k.svc === "function") {
      k.svc("lang", {
        get: () => code(),
        set: (c) => use(c),
      }, {
        _hint: "language of this device",
        get: { hint: "current language code", sig: "", readOnly: true },
        set: { hint: "choose a language", sig: "<code>" },
      });
    }
    await loadFor(code());
    if (pack && packSrc && packFrom && packFrom !== "tree") await keepPack(pack.code, packSrc);
    applyDoc();
    return code();
  }

  const ready = (loading = start());

  window.LT = Object.assign(window.LT || {}, {
    langPack: take,
    Lang: {
      list: LIST, code, t, f, dir, use, ready, missing,
      snapshot, adopt, mount, loadFor,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("sys/lang.js", __lt_sys_lang);
})();
