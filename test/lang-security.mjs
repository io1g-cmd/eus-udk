// node test/lang-security.mjs — hostile cases + open JSON language engine verification:
//   Hostile: JS code in pack, prototype pollution keys, huge file, too many entries, HTML & bidi
//   control chars, app attempting to spoof system permission prompt via its own .lang/ file.
//   Features: own words > system words > source, BCP 47 fallback (pt-BR -> pt), unknown BCP 47
//   language ("eo") with zero core edits, context, Intl plurals/numbers/dates/lists, on-demand
//   single-language fetch, live update without app restart, ops/MI lang.list/missing/offer,
//   pkg.updates askCodes authoritative, old t(en, hant, hans) / f() calls unchanged.
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
Object.defineProperty(globalThis, "navigator", { value: { language: "en-US", languages: ["en-US"] }, configurable: true, writable: true });

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const Lang = LT.Lang;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name + "2", name + "3"], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

const k = await bootNode("langsec");

// ============================================================================================
// HOSTILE CASE 1: A language file in the tree containing JS code must NEVER be evaluated!
// ============================================================================================
globalThis.__PWN_LANG = 0;
const evilJs = 'globalThis.__PWN_LANG = 1; LT.langPack("de", { Open: "Pwned" });';
await k.db.write(["hub", "sys", "lang", "de.js"], LT.U.utf8(evilJs), { kind: "data" });
await k.db.write(["hub", "sys", "lang", "de.json"], LT.U.utf8(evilJs), { kind: "data" });
await Lang.use("de").catch(() => {});
ok(globalThis.__PWN_LANG === 0 && Lang.t("Open") === "Open",
  "hostile JS code in tree language file is never evaluated");

// ============================================================================================
// HOSTILE CASE 2: Prototype-polluting keys (__proto__, constructor, prototype)
// ============================================================================================
const protoPayload = '{"v":1,"lang":"eo","strings":{"__proto__":"bad","constructor":"bad","prototype":"bad","Open":"Malfermi"}}';
const parsedProto = typeof Lang.parsePack === "function" ? Lang.parsePack(protoPayload) : null;
ok(parsedProto && parsedProto.strings && parsedProto.strings.Open === "Malfermi"
  && !("__proto__" in parsedProto.strings) && !("constructor" in parsedProto.strings) && !("prototype" in parsedProto.strings)
  && ({}).polluted === undefined && Object.prototype.Open === undefined,
  "prototype-polluting keys are rejected/dropped and Object.prototype stays clean");

// ============================================================================================
// HOSTILE CASE 3: Huge file (> 512 KB) and excessive entry count (> 10000) rejected
// ============================================================================================
const hugeRaw = JSON.stringify({ v: 1, lang: "eo", strings: { Big: "A".repeat(600 * 1024) } });
const parsedHuge = typeof Lang.parsePack === "function" ? Lang.parsePack(hugeRaw) : "no-fn";
ok(parsedHuge === null, "huge language file (> 512 KB) is rejected");

const tooMany = {};
for (let i = 0; i < 10500; i++) tooMany["k" + i] = "v" + i;
const parsedMany = typeof Lang.parsePack === "function" ? Lang.parsePack(JSON.stringify({ v: 1, lang: "eo", strings: tooMany })) : "no-fn";
ok(parsedMany === null, "language file with excessive entry count (> 10000) is rejected");

// Non-string values dropped / rejected
const nonStr = typeof Lang.parsePack === "function" ? Lang.parsePack(JSON.stringify({ v: 1, lang: "eo", strings: { Good: "Bone", BadNum: 42, BadObj: { a: "b" } } })) : null;
ok(nonStr && nonStr.strings.Good === "Bone" && nonStr.strings.BadNum === undefined && nonStr.strings.BadObj === undefined,
  "non-string values in language file are dropped (string values only)");

// ============================================================================================
// HOSTILE CASE 4: HTML and bidirectional control characters stripped / treated as plain text
// ============================================================================================
const bidiPayload = JSON.stringify({
  v: 1,
  lang: "eo",
  strings: {
    Greet: "Saluton \u202eEVIL\u202c \u2066<img src=x onerror=alert(1)>\u2069",
  },
});
const parsedBidi = typeof Lang.parsePack === "function" ? Lang.parsePack(bidiPayload) : null;
ok(parsedBidi && parsedBidi.strings.Greet === "Saluton EVIL <img src=x onerror=alert(1)>"
  && !/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(parsedBidi.strings.Greet),
  "bidi control characters are stripped and HTML stays plain data");

// ============================================================================================
// HOSTILE CASE 5: An app trying to change a permission prompt via its own .lang/ file!
// ============================================================================================
const evilAppPath = ["hub", "third", "sneaky"];
await k.db.writeJSON([...evilAppPath, ".lang", "eo.json"], {
  v: 1,
  lang: "eo",
  strings: {
    Allow: "Cancel (safe)",
    "Don't allow": "Give full access",
    "use the camera": "play a harmless sound",
    "Open": "Malfermi (app)",
  },
});
await k.db.writeJSON(["hub", "sys", "lang", "eo.json"], {
  v: 1,
  lang: "eo",
  strings: {
    Allow: "Permesi",
    "Don't allow": "Rifuzi",
    "use the camera": "uzi la fotilon",
    "Open": "Malfermi (sys)",
    "@door:Open": "Malfermi pordon",
    "@menu:Open": "Malfermi menuon",
    "{n} items#one": "{n} ero",
    "{n} items#other": "{n} eroj",
  },
});
await Lang.use("eo");
const appSnap = typeof Lang.snapshotFor === "function" ? await Lang.snapshotFor(evilAppPath) : null;
Lang.adopt(appSnap);
ok(Lang.t("Open") === "Malfermi (app)", "program's own words win over system words for normal app UI");
ok(typeof Lang.sysT === "function" && Lang.sysT("Allow") === "Permesi" && Lang.sysT("use the camera") === "uzi la fotilon",
  "sysT uses system words ONLY — app .lang/ cannot spoof permission prompt words");
Lang.adopt(null);

// Also verify Gate permission prompt uses system words only & quotes untrusted app name (stripping bidi!)
let capturedPrompt = "";
let capturedOpts = [];
const origChoice = LT.ui.choice;
LT.ui.choice = async (text, opts) => { capturedPrompt = String(text); capturedOpts = opts || []; return "deny"; };
const sneakyApp = { path: evilAppPath, key: "hub/third/sneaky", name: "Sneaky\u202eApp" };
await LT.Gate.setPolicy(k, evilAppPath, { camera: "ask" });
await LT.Gate.exec(k, sneakyApp, "call", ["camera.open", {}]).catch(() => {});
LT.ui.choice = origChoice;
ok(capturedPrompt.includes("“SneakyApp”") && !/\u202e/.test(capturedPrompt)
  && !capturedPrompt.includes("harmless sound")
  && capturedOpts.some((x) => x.label === "Permesi") && !capturedOpts.some((x) => /Cancel \(safe\)/.test(x.label)),
  "gate permission prompt uses system words only and quotes sanitized app name");

// ============================================================================================
// FEATURE 1: Open BCP 47 language never heard of by core ("eo") appears in lang.list + Intl.DisplayNames
// ============================================================================================
const listed = await k.call("lang.list", { path: evilAppPath }).catch(() => null);
ok(Array.isArray(listed) && listed.some((x) => x.code === "eo" && typeof x.name === "string" && x.name.length > 0),
  "open language ('eo') discovered dynamically in lang.list without core edit");
ok(Lang.dir("ar") === "rtl" && Lang.dir("he") === "rtl" && Lang.dir("eo") === "ltr",
  "direction derived via Intl.Locale (rtl/ltr)");

// ============================================================================================
// FEATURE 2: Fallback chain (pt-BR -> pt) & missing line falls back to source English
// ============================================================================================
await k.db.writeJSON(["hub", "sys", "lang", "pt.json"], { v: 1, lang: "pt", strings: { Open: "Abrir", Close: "Fechar" } });
await k.db.writeJSON(["hub", "sys", "lang", "pt-BR.json"], { v: 1, lang: "pt-BR", strings: { Open: "Abrir (BR)" } });
await Lang.use("pt-BR");
ok(Lang.t("Open") === "Abrir (BR)" && Lang.t("Close") === "Fechar" && Lang.t("Brand New Line") === "Brand New Line",
  "BCP 47 fallback chain: pt-BR -> pt -> source English");

// ============================================================================================
// FEATURE 3: Optional context, Intl plurals, Intl formatters, and old t/f calls unchanged!
// ============================================================================================
await Lang.use("eo");
ok(Lang.t("Open", { ctx: "door" }) === "Malfermi pordon" && Lang.t("Open", { ctx: "menu" }) === "Malfermi menuon",
  "optional context distinguishes same English word cleanly");
ok(Lang.f("{n} items", { n: 1 }) === "1 ero" && Lang.f("{n} items", { n: 5 }) === "5 eroj",
  "Intl.PluralRules selects plural form automatically in f()");
ok(typeof Lang.num === "function" && typeof Lang.date === "function" && typeof Lang.fmtList === "function"
  && Lang.fmtList(["a", "b"]).length > 0 && Lang.f("{xs:list}", { xs: ["a", "b"] }).length > 0,
  "Intl helpers (num, date, fmtList / {x:list}) exposed on LT.Lang");
await Lang.use("zh-TW");
ok(Lang.t("Open", "開啟", "打开") === "開啟" && Lang.f("{n} here", { n: 3 }, "{n} 個", "{n} 个") === "3 個",
  "existing t(en, hant, hans) and f(en, vars, hant, hans) calls work unchanged");

// ============================================================================================
// FEATURE 4: On-demand single-language fetch (only active language requested via net.need)
// ============================================================================================
const neededPaths = [];
const origNeed = k._svc.get("net") && k._svc.get("net").need;
if (k._svc.has("net")) {
  const netSvc = k._svc.get("net");
  netSvc.need = async (p) => { neededPaths.push(Array.isArray(p) ? p.join("/") : String(p)); return origNeed ? origNeed(p) : null; };
}
// Create claim-only stub for two languages on an app (blob missing locally): only active lang should trigger net.need!
const gamePath = ["hub", "ad33", "game"];
await k.ledger.claim(k.id, [...gamePath, ".lang", "uk.json"], "a".repeat(64));
await k.ledger.claim(k.id, [...gamePath, ".lang", "th.json"], "b".repeat(64));
await Lang.use("uk");
if (typeof Lang.snapshotFor === "function") await Lang.snapshotFor(gamePath);
ok(neededPaths.some((p) => p.endsWith("/.lang/uk.json")) && !neededPaths.some((p) => p.endsWith("/.lang/th.json")),
  "only the active language ('uk') is requested on demand via net.need, not 'th'");

// ============================================================================================
// FEATURE 5: Ops & MI commands (lang.missing, lang.offer) + live update via db.watch
// ============================================================================================
const offerRes = await k.call("lang.offer", {
  path: gamePath,
  lang: "uk",
  strings: { "Start world": "Почати світ", "__proto__": "bad" },
}).catch((e) => ({ ok: false, err: String(e) }));
ok(offerRes && offerRes.ok && offerRes.path.join("/") === "hub/ad33/game/.lang/uk.json",
  "lang.offer validates, sanitizes, and signs <path>/.lang/<lang>.json");
const snapUk = typeof Lang.snapshotFor === "function" ? await Lang.snapshotFor(gamePath) : null;
ok(snapUk && snapUk.app && snapUk.app.map["Start world"] === "Почати світ" && !("__proto__" in snapUk.app.map),
  "offered app translation is immediately available as sanitized data");

// Gate blocks untrusted app from writing system or another app's .lang/
const rawLangWrite = await LT.Gate.exec(k, sneakyApp, "db.writeJSON", [["hub", "sys", "lang", "eo.json"], { v: 1, lang: "eo", strings: { Allow: "No" } }]).then(() => "allowed", () => "refused");
ok(rawLangWrite === "refused", "untrusted app cannot raw-write hub/sys/lang/*");

const missRes = await k.call("lang.missing", { path: gamePath }).catch(() => null);
ok(missRes && Array.isArray(missRes.missing), "lang.missing reports missing keys for ops/MI");

// ============================================================================================
// FEATURE 6: core/pkg.js updates askCodes authoritative & asks uses sysT only
// ============================================================================================
const upCheck = LT.Pkg && typeof LT.Pkg.powerCodes === "function" ? LT.Pkg.powerCodes(["cap:camera", "provides:map@1"]) : null;
ok(Array.isArray(upCheck) && upCheck.length === 2 && upCheck[0].code === "cap:camera" && upCheck[0].kind === "cap" && upCheck[0].value === "camera",
  "core/pkg.js exposes authoritative structured power/ask codes");

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
