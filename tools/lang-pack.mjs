// node tools/lang-pack.mjs split <dir>          numbered batches of the keys some language still lacks
// node tools/lang-pack.mjs check <dir> <lang>   what is missing or malformed in <dir>/out/<lang>
// node tools/lang-pack.mjs build <dir> [lang]   merge the answers into sys/lang/<lang>.js
// A translator answers by number only, so a key can never be mistyped.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), [cmd, dir, only] = process.argv.slice(2), SIZE = 110;
const LANGS = ["es", "pt", "fr", "de", "ru", "ar", "hi", "id", "ja", "ko", "vi", "tr"];
// Words this system does not use for itself, in any language.
const NEVER = { es: /billetera|monedero|wallet/i, pt: /carteira|wallet/i, fr: /portefeuille|wallet/i, de: /geldbörse|brieftasche|wallet/i, ru: /кошел[её]?к|wallet/i, ar: /محفظ/, hi: /वॉलेट|बटुआ/, id: /dompet|wallet/i, ja: /ウォレット|財布/, ko: /지갑/, vi: /ví điện tử|wallet/i, tr: /cüzdan|wallet/i };
const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join(), read = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
const packAt = (c) => join(root, "sys/lang", c + ".json");
function pack(c) {
  if (!existsSync(packAt(c))) return {};
  try {
    const j = read(packAt(c));
    return (j && typeof j === "object" && j.strings && typeof j.strings === "object") ? j.strings : (j && typeof j === "object" ? j : {});
  } catch { return {}; }
}

function answers(c) {
  const src = read(join(dir, "keys.json")), out = {}, bad = [], at = join(dir, "out", c), got = {};
  if (existsSync(at)) for (const f of readdirSync(at).filter((x) => x.endsWith(".json"))) { try { Object.assign(got, read(join(at, f))); } catch (e) { bad.push(f + ": " + e.message); } }
  for (const [n, [en]] of Object.entries(src)) {
    const v = got[n];
    if (typeof v !== "string" || !v.trim()) { bad.push(n + " missing: " + en.slice(0, 60)); continue; }
    if (holes(v) !== holes(en)) { bad.push(n + " placeholders differ: " + v.slice(0, 60)); continue; }
    if (NEVER[c].test(v)) { bad.push(n + " word not used here: " + v.slice(0, 60)); continue; }
    if (/[\u202a-\u202e\u2066-\u2069<>]/.test(v) && !/[<>]/.test(en)) { bad.push(n + " markup or direction marks: " + v.slice(0, 60)); continue; }
    if (en.length < 25 && v.trim().length > en.length * 2.2 + 12) bad.push(n + " long for a button (" + en + "): " + v);
    out[en] = en.match(/^\s*/)[0] + v.trim() + en.match(/\s*$/)[0];
  }
  return { out, bad };
}

if (cmd === "split") {
  const list = join(dir, "all.json"); mkdirSync(dir, { recursive: true }); execFileSync(process.execPath, [join(root, "tools/lang-extract.mjs"), list], { stdio: "ignore" });
  const { core, rest } = read(list), packs = LANGS.map(pack), need = [...core, ...rest].filter((x) => /[A-Za-z]/.test(x.key) && packs.some((p) => !p[x.key]));
  rmSync(join(dir, "in"), { recursive: true, force: true }); mkdirSync(join(dir, "in"), { recursive: true });
  const keys = {}; need.forEach((x, i) => { keys[i] = [x.key, x.hant || "", x.files[0]]; }); writeFileSync(join(dir, "keys.json"), JSON.stringify(keys));
  const e = Object.entries(keys); let b = 0; for (let i = 0; i < e.length; i += SIZE) writeFileSync(join(dir, "in", "b" + String(b++).padStart(2, "0") + ".json"), "{\n" + e.slice(i, i + SIZE).map(([n, v]) => JSON.stringify(n) + ": " + JSON.stringify(v)).join(",\n") + "\n}\n");
  console.log(need.length + " keys in " + b + " batches");
} else if (cmd === "check") {
  const { out, bad } = answers(only); for (const b of bad.slice(0, 80)) console.log(b); console.log(Object.keys(out).length + " good, " + bad.length + " to look at");
} else if (cmd === "build") {
  for (const c of only ? [only] : LANGS) {
    const { out, bad } = answers(c), m = Object.assign(pack(c), out);
    const sorted = {};
    for (const k of Object.keys(m).sort()) sorted[k] = m[k];
    writeFileSync(packAt(c), JSON.stringify({ v: 1, lang: c, strings: sorted }, null, 2) + "\n");
    console.log(c + " " + Object.keys(sorted).length + " kept, " + bad.length + " to look at");
  }
  execFileSync(process.execPath, [join(root, "tools/lang-convert.mjs"), "--index-only"], { stdio: "inherit" });
} else { console.log("split | check | build"); process.exit(1); }
