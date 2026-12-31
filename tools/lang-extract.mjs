// node tools/lang-extract.mjs <out.json> [--check]
// Collect English keys used through language helpers, G(), data-t / data-ta.
import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((a) => a !== "--check");
const check = process.argv.includes("--check");
const outPath = args[0];

const CORE = new Set([
  "index.html", "hub/engine/shell.js", "hub/hub.js", "core/ui.js", "hub/engine/port.js",
]);
const isCore = (f) => CORE.has(f) || f.startsWith("hub/consense") || (f.startsWith("core/") && f.endsWith(".js"));

const SKIP_DIR = new Set(["node_modules", "vendor", "foundation", "site", ".git"]);

function walk(dir, acc = []) {
  for (const n of readdirSync(dir, { withFileTypes: true })) {
    if (n.name.startsWith(".")) continue;
    const p = join(dir, n.name);
    if (n.isDirectory()) {
      if (!SKIP_DIR.has(n.name)) walk(p, acc);
    } else if (/\.(js|html|mjs)$/.test(n.name)) acc.push(p);
  }
  return acc;
}

const files = walk(root).map((p) => relative(root, p).replace(/\\/g, "/"))
  .filter((f) => !f.startsWith("test/") && !f.startsWith("tools/") && f !== "sys/lang.js" && !f.startsWith("sys/lang/") && f !== "inject.js" && f !== "hub/glass.js");

const keys = new Map(); // key -> { files:Set, hant, hans }
function add(key, file, hant, hans) {
  if (key == null || key === "" || key === "en") return; // a language code is not a word
  const k = String(key);
  let row = keys.get(k);
  if (!row) { row = { key: k, files: new Set(), hant: hant || "", hans: hans || "" }; keys.set(k, row); }
  row.files.add(file);
  if (hant && !row.hant) row.hant = hant;
  if (hans && !row.hans) row.hans = hans;
}

const pieces = [];
const unescaped = [];
const englishOnly = [];
const chineseOnly = [];

const L_FILES = new Set(["core/place.js", "hub/poc/market.js", "hub/poc/agents.js"]);
const STR = /^(["'`])((?:\\.|(?!\1).)*)\1/;

function skipWs(s, i) {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
}

function readArg(s, i) {
  i = skipWs(s, i);
  if (i >= s.length) return null;
  const q = s[i];
  if (q === '"' || q === "'" || q === "`") {
    let j = i + 1, out = "";
    while (j < s.length) {
      if (s[j] === "\\") { out += s[j] + (s[j + 1] || ""); j += 2; continue; }
      if (s[j] === q) return { raw: s.slice(i, j + 1), text: out.replace(/\\n/g, "\n").replace(/\\'/g, "'").replace(/\\"/g, '"'), next: j + 1, kind: q === "`" ? "tpl" : "str" };
      out += s[j++];
    }
    return null;
  }
  // expression until comma or close at depth 0
  let j = i, d = 0, inS = null;
  while (j < s.length) {
    const c = s[j];
    if (inS) {
      if (c === "\\") { j += 2; continue; }
      if (c === inS) inS = null;
      j++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { inS = c; j++; continue; }
    if (c === "(" || c === "[" || c === "{") d++;
    else if (c === ")" || c === "]" || c === "}") {
      if (d === 0) break;
      d--;
    } else if (c === "," && d === 0) break;
    j++;
  }
  return { raw: s.slice(i, j).trim(), text: null, next: j, kind: "expr" };
}

function lineOf(src, idx) {
  return src.slice(0, idx).split("\n").length;
}

function scanHelpers(file, src) {
  const HELPER = L_FILES.has(file) ? /\b(?:zh|zhLabel|zhF|L|Lf|tr|Lang\.t|Lang\.f)\s*\(/g : /\b(?:zh|zhLabel|zhF|tr|Lang\.t|Lang\.f)\s*\(/g;
  HELPER.lastIndex = 0;
  let m;
  while ((m = HELPER.exec(src))) {
    const start = m.index;
    // skip function definitions
    const before = src.slice(Math.max(0, start - 20), start);
    if (/function\s+$/.test(before) || /=\s*$/.test(before) && /(?:const|let|var|function)\s+(?:zh|zhLabel|L)\s*=/.test(src.slice(Math.max(0, start - 40), start + 1))) {
      // still parse calls; definitions are `const zh = (` not `zh(`
    }
    if (/(?:function|const|let|var)\s+$/.test(before)) continue;
    if (/^\s*(?:const|let|var|function)\s+(?:zh|zhLabel|L)\b/.test(src.split("\n")[lineOf(src, start) - 1] || "")) continue;
    let i = start + m[0].length;
    const a0 = readArg(src, i);
    if (!a0) continue;
    i = skipWs(src, a0.next);
    let a1 = null, a2 = null;
    if (src[i] === ",") {
      a1 = readArg(src, i + 1);
      if (a1 && a1.kind === "expr") {
        i = skipWs(src, a1.next);
        a1 = src[i] === "," ? readArg(src, i + 1) : null;
      }
      if (a1) { i = skipWs(src, a1.next); if (src[i] === ",") a2 = readArg(src, i + 1); }
    }
    const ln = lineOf(src, start);
    if (a0.kind === "expr" || a0.kind === "tpl" || (a0.kind === "str" && /\+|\$\{/.test(a0.raw))) {
      pieces.push({ file, line: ln, text: a0.raw.slice(0, 80) });
    } else if (a0.text != null) {
      add(a0.text, file, a1 && a1.text, a2 && a2.text);
    }
    // innerHTML nearby without esc
    const wrap = src.slice(Math.max(0, start - 12), start);
    const wrapped = /esc\s*\(\s*$/.test(wrap);
    const around = src.slice(Math.max(0, start - 200), start);
    if (!wrapped && /innerHTML/.test(around) && /`/.test(around.slice(around.lastIndexOf("innerHTML")))) {
      unescaped.push({ file, line: ln });
    }
  }
}

function scanHtml(file, src) {
  for (const m of src.matchAll(/\bdata-t(?:a)?="([^"]+)"/g)) add(m[1], file);
  for (const m of src.matchAll(/\bG\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*\)/g)) add(m[2], file);
  const zh = src.match(/const GATE_ZH = \{([\s\S]*?)\n\};/);
  if (zh) {
    for (const m of zh[1].matchAll(/"((?:\\.|[^"\\])+)":\s*\[("(?:\\.|[^"\\])*")\s*,\s*("(?:\\.|[^"\\])*")\]/g)) {
      add(m[1], file, JSON.parse(m[2]), JSON.parse(m[3]));
    }
  }
}

const CJK = /[\u3400-\u9fff]/;
const EN_UI = /(?:textContent|innerText|innerHTML|placeholder|title|aria-label)\s*=\s*(["'])([A-Za-z][^"']{2,})\1/g;
const EN_CALL = /\b(?:alert|confirm|toast)\(\s*(["'])([A-Za-z][^"']{2,})\1/g;

function scanBare(file, src) {
  if (file === "index.html") {
    // GATE_ZH keys have English; skip data-t which is collected
  }
  let m;
  EN_UI.lastIndex = 0;
  while ((m = EN_UI.exec(src))) {
    const t = m[2];
    if (/^(true|false|none|block|hidden|button|submit)$/i.test(t)) continue;
    if (CJK.test(t)) continue;
    englishOnly.push({ file, line: lineOf(src, m.index), text: t.slice(0, 60) });
  }
  EN_CALL.lastIndex = 0;
  while ((m = EN_CALL.exec(src))) {
    englishOnly.push({ file, line: lineOf(src, m.index), text: m[2].slice(0, 60) });
  }
  // Chinese-only UI literals: CJK in quotes not beside an English helper key on the same call
  const re = /(["'`])([^"'`]*[\u3400-\u9fff][^"'`]*)\1/g;
  while ((m = re.exec(src))) {
    const lit = m[2];
    const lineStart = src.lastIndexOf("\n", m.index) + 1;
    const lineEnd = src.indexOf("\n", m.index);
    const line = src.slice(lineStart, lineEnd < 0 ? src.length : lineEnd);
    if (/\b(?:zh|zhLabel|zhF|tr|Lang\.t|Lang\.f)\s*\(/.test(line)) continue;
    if (L_FILES.has(file) && /\bL\s*\(/.test(line)) continue;
    if (/GATE_ZH|hant|hans|zh-Hant|zh-Hans|zh-TW|zh-CN/.test(line)) continue;
    if (file === "index.html") continue;
    if (file.endsWith("guide.js")) continue;
    if (/^\s*\/\//.test(line) || /\/\*/.test(line)) continue;
    chineseOnly.push({ file, line: lineOf(src, m.index), text: lit.slice(0, 60) });
  }
}

// Any helper by any local name: name("English", "中文", "中文"), and tables [ "English", "中文", "中文" ].
function scanAny(file, src) {
  const S = `("(?:\\\\.|[^"\\\\\\n])*")`;
  for (const m of src.matchAll(new RegExp("[(\\[,]\\s*" + S + "\\s*,\\s*" + S + "\\s*(?:,\\s*" + S + ")?", "g"))) {
    let a; try { a = [m[1], m[2], m[3] || '""'].map((x) => JSON.parse(x)); } catch { continue; }
    if (/[A-Za-z]/.test(a[0]) && !/^zh-/.test(a[0]) && !CJK.test(a[0]) && CJK.test(a[1])) add(a[0], file, a[1], a[2]);
  }
  // zh(n + " here now", …), zh(`Now: ${n} …`, …): numbers become {0}, {1} — LT.Lang.t looks them up that way.
  for (const m of src.matchAll(/\b(?:zh|zhLabel|tr|t|L)\(\s*((?:[\w.]+ \+ )?"[^"\n]*"(?: \+ [\w.]+(?: \+ "[^"\n]*")?)*|`[^`\n]*\$\{[^`\n]*`)\s*,\s*((?:[\w.]+ \+ )?"[^"\n]*"(?: \+ [\w.]+(?: \+ "[^"\n]*")?)*|`[^`\n]*`)/g)) {
    const flat = (x) => { let i = 0; return x[0] === "`" ? x.slice(1, -1).replace(/\$\{[^}]*\}/g, () => "{" + i++ + "}") : x.split(" + ").map((y) => (y[0] === '"' ? JSON.parse(y) : "{" + i++ + "}")).join(""); };
    if (/^"[^"]*"$/.test(m[1])) continue; const en = flat(m[1]); if (/[A-Za-z]{2}/.test(en) && !CJK.test(en)) add(en, file, flat(m[2]), "");
  }
  // { Word: ["中文", "中文"], "Two words": [ … ] }
  for (const m of src.matchAll(new RegExp("(?:([A-Za-z]\\w*)|" + S + ")\\s*:\\s*\\[\\s*" + S + "\\s*,\\s*" + S + "\\s*\\]", "g"))) {
    const en = m[1] || JSON.parse(m[2]), hant = JSON.parse(m[3]); if (/[A-Za-z]{2}/.test(en) && !/^(zh|en)\b/.test(en) && CJK.test(hant)) add(en, file, hant, JSON.parse(m[4]));
  }
}

for (const f of files) {
  const src = readFileSync(join(root, f), "utf8");
  scanHelpers(f, src);
  scanAny(f, src);
  if (f.endsWith("consense/guide.js")) { const w = new Function("return " + src.match(/const WORDS = (\{[\s\S]*?\n  \});/)[1])(); w.en.forEach((r, i) => r.forEach((x, j) => add(x, f, w.tw[i][j], w.cn[i][j]))); }
  if (f.endsWith(".html")) scanHtml(f, src);
  scanBare(f, src);
}

const core = [], rest = [];
for (const row of keys.values()) {
  const filesArr = [...row.files].sort();
  const item = { key: row.key, files: filesArr, hant: row.hant, hans: row.hans };
  if (filesArr.some(isCore)) core.push(item);
  else rest.push(item);
}
core.sort((a, b) => a.key.localeCompare(b.key));
rest.sort((a, b) => a.key.localeCompare(b.key));

const payload = { core, rest, pieces, unescaped, englishOnly, chineseOnly };

if (outPath) writeFileSync(outPath, JSON.stringify({ core, rest }, null, 2));

function packKeys(code) {
  const p = join(root, "sys/lang", code + ".json");
  if (!existsSync(p)) return new Set();
  try {
    const j = JSON.parse(readFileSync(p, "utf8"));
    const map = (j && typeof j === "object" && j.strings && typeof j.strings === "object") ? j.strings : j;
    return new Set(Object.keys(map || {}));
  } catch { return new Set(); }
}

const allKeys = [...keys.keys()];
if (check) {
  const codes = ["zh-TW", "zh-CN", "es", "pt", "fr", "de", "ru", "ar", "hi", "id", "ja", "ko", "vi", "tr"];
  for (const c of codes) {
    const have = packKeys(c);
    let miss = 0;
    for (const k of allKeys) {
      if (c === "zh-TW" || c === "zh-CN") {
        const row = keys.get(k);
        if (c === "zh-TW" ? row.hant : row.hans) continue;
      }
      if (!have.has(k)) miss++;
    }
    console.log(c + " missing " + miss + " / " + allKeys.length);
  }
}

console.log("keys " + allKeys.length + " core " + core.length + " rest " + rest.length);
console.log("pieces " + pieces.length);
for (const p of pieces) console.log("  piece " + p.file + ":" + p.line);
console.log("unescaped " + unescaped.length);
for (const p of unescaped) console.log("  raw " + p.file + ":" + p.line);
console.log("englishOnly " + englishOnly.length);
console.log("chineseOnly " + chineseOnly.length);
for (const p of chineseOnly) console.log("  zh-only " + p.file + ":" + p.line + " " + p.text);
