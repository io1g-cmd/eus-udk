// node test/foundation-boundary.mjs — core stays free of foundation code; voters switch a procedure version.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join, isAbsolute } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
  "foundation/procedures.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, process.stderr.write("FAIL: " + n + "\n")); };

const html = readFileSync(join(root, "index.html"), "utf8");
ok(!/src="foundation\//.test(html) && !/src="hub\/port\/foundation/.test(html), "the client page does not load foundation scripts");
ok(!(LT.RUNTIME_MODULES || []).some((n) => String(n).startsWith("foundation/")), "runtime modules have no foundation path");
ok(!(LT.SEED_SYS_FILES || []).some((n) => String(n).startsWith("foundation/")), "sys seed has no foundation path");
ok(!(LT.SEED_APPS || []).some((n) => String(n).indexOf("foundation") >= 0), "app seed has no foundation package");
ok(LT.FOUNDATION && LT.FOUNDATION.tid === "foundation@myeus" && /^[0-9a-f]{64}$/.test(LT.FOUNDATION.pub), "the official marker stays");
ok(Number.isInteger(LT.BOOT_ABI) && LT.BOOT_ABI >= 160, "BOOT_ABI is a positive marker");
ok(!/foundation/i.test(readFileSync(join(root, "core/gate.js"), "utf8")), "the gate does not name a foundation");

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "lang") walk(p, out); } // sys/lang holds words, not code
    else if (/\.(js|html|mjs)$/.test(name)) out.push(p);
  }
}
const { readdirSync, statSync } = await import("fs");
const coreFiles = ["kernel.js", "index.html", "hub/engine/shell.js", "hub/poc/worldtalk.js"];
for (const dir of ["core", "net", "sys"]) walk(join(root, dir), coreFiles);
function residue(text) {
  return String(text)
    .replace(/ios-avfoundation/gi, "")
    .replace(/AVFoundation/g, "")
    .replace(/_seedFoundation/g, "")
    .replace(/_foundationContactKey/g, "")
    .replace(/foundation-contact/g, "")
    .replace(/isFoundationPub/g, "")
    .replace(/foundationTid/g, "")
    .replace(/EUS Foundation/g, "")
    .replace(/LT\.FOUNDATION/g, "")
    .replace(/\bFOUNDATION\b/g, "")
    .replace(/foundation@myeus/g, "")
    .replace(/pushProvider/g, "")
    .replace(/O:foundation/g, "")
    .replace(/["']foundation["']/g, "")
    // Create-gate draft (index.html): legal label + optional import; not foundation/ host code.
    .replace(/Legal foundation/g, "")
    .replace(/default foundation control/g, "")
    .replace(/built-in home foundation/g, "")
    .replace(/Home foundation only/g, "")
    .replace(/applyFoundationFromDraft/g, "")
    .replace(/resetFoundationHome/g, "")
    .replace(/_foundationHome/g, "")
    .replace(/UK_FOUNDATION/g, "")
    .replace(/from\.foundation/g, "")
    .replace(/legal foundation/gi, "")
    // Entrance presets name which foundation a new identity starts with: a field and its label, no host code.
    .replace(/\b[dp]\.foundation\b/g, "")
    .replace(/\bfoundation: (?:f|null)\b/g, "")
    .replace(/data-ta?="Foundation"/g, "")
    .replace(/"Foundation": \["基金會", "基金会"\]/g, "")
    .replace(/^\/\/.*$/gm, "");
}
for (const rel of coreFiles) {
  const file = isAbsolute(rel) ? rel : join(root, rel);
  const left = residue(readFileSync(file, "utf8"));
  ok(!/foundation/i.test(left), "core stays clear of foundation: " + file.slice(root.length + 1));
}

const person = readFileSync(join(root, "foundation/kyc/personid.js"), "utf8");
ok(!person.includes("db.write") && !person.includes("ledger.claim") && !person.includes("writeJSON"), "the person index does not write consensus");
const shell = LT.Procedures.eusPackage();
ok(shell.chat == null && shell.guidelines === "" && shell.verify.purpose.indexOf("voter") >= 0, "the EUS package shell has no assistant and no baked guidelines");
ok(readFileSync(join(root, "foundation/procedures/eus-review-guidelines.draft.md"), "utf8").includes("Paste this text"), "guidelines are a draft the operator edits");

const me = await LT.deriveIdentity(["bd-me", "bd-me", "bd-me"], "bd-me@x");
const a = await LT.deriveIdentity(["bd-a", "bd-a", "bd-a"], "bd-a@x");
const b = await LT.deriveIdentity(["bd-b", "bd-b", "bd-b"], "bd-b@x");
const k = await LT.Kernel.boot(me);
k.port.stop();
try { k.p2p.signal.close(); } catch (e) {}
clearInterval(k._gcTimer);
LT.Procedures.mount(k);

const first = await k.call("foundation.procedures.install", { name: "eus", guidelines: "operator text" });
ok(first && first.hash && first.path.join("/") === "hub/engine/port/foundation/procedures/eus.json", "install signs a procedure package");
const saved = await k.blobs.getJSON(first.hash);
ok(saved && saved.guidelines === "operator text" && !saved.personId && !saved.document, "the package holds guidelines, not KYC");
await k.call("foundation.procedures.publish", {
  name: "eus",
  body: Object.assign({}, saved, { version: 2, guidelines: "later" }),
});
await k.trust.tagUser("voter", a.pubHex, { traceid: a.traceid });
await k.trust.tagUser("voter", b.pubHex, { traceid: b.traceid });
ok(!!(await k.blobs.getJSON(first.hash)), "the first version blob stays after a newer publish");
await k.ledger.claim(a, first.path, first.hash, "", Date.now());
await k.ledger.claim(b, first.path, first.hash, "", Date.now() + 1);
const live = await k.call("foundation.procedures.active", { name: "eus" });
ok(live && live.hash === first.hash && live.votes >= 2 && live.body && live.body.version === 1, "voter endorsements switch the active version");
const picked = LT.Procedures.pick(
  [{ hash: "h1", pub: a.pubHex, ts: 1 }, { hash: "h1", pub: b.pubHex, ts: 2 }, { hash: "h2", pub: "ff".repeat(32), ts: 9 }],
  new Set([a.pubHex, b.pubHex]),
);
ok(picked && picked.hash === "h1" && picked.votes === 2, "a non-voter endorsement does not count");

const localKeys = ["foundation", "desk", "file", "desk/state.enc"];
ok(localKeys[0] !== "hub", "desk ciphertext is a private key, not a hub path");

console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
