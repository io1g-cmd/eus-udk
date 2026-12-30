// node test/moves.mjs — a program that moved: an identity from before keeps its menu, once, and
// whatever still asks for the old path is given the new one.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/matter.js", "core/relation.js", "core/sense.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const id = await LT.deriveIdentity(["mover", "mover", "mover"], "mover@x"), k = await LT.Kernel.boot(id); k.port.stop(); try { k.p2p.signal.close(); } catch {} clearInterval(k._gcTimer);
const key = (e) => e.path.join("/"), menu = async () => (await k.readConfigPart("install")).map((e) => Object.assign({ at: key(e) }, e));
let m = await menu(); const row = (at) => m.find((e) => e.at === at);
ok(row("hub/consense") && !row("hub/consense").shelf, "a new identity has ConSense at the top of its menu");
ok(row("hub/engine/mi").shelf[0] === "POC" && row("hub/engine/knowledge").shelf[0] === "POC" && row("hub/engine/filer").shelf[0] === "Engine & SYS tool", "what is not grown up yet sits among the proofs of concept");
// The same identity as it was before the move.
const E = ["Engine & SYS tool"];
await k.db.writeText(["hub", "poc", "consense"], "old", { kind: "app", name: "ConSense" }); await k.db.writeText(["hub", "poc", "consense", "home"], "old", { kind: "app", name: "home" });
await k.writeConfigPart("install", [{ name: "ConSense", path: ["hub", "poc", "consense"], shelf: ["POC"], on: true }, { name: "ConSense", path: ["hub", "consense"] }, { name: "mi", path: ["hub", "engine", "mi"], shelf: E }, { name: "key", path: ["hub", "engine", "key"], shelf: ["Mine"] }, { name: "note", path: ["hub", "poc", "note"], shelf: ["POC"] }]);
LT._seededFrom = 200; await k._followMoves(); m = await menu();
ok(m.length === 4 && row("hub/consense").on && !row("hub/consense").shelf && !row("hub/poc/consense"), "it moves once, keeps its switches, and is not there twice");
ok(row("hub/engine/mi").shelf[0] === "POC" && row("hub/engine/key").shelf[0] === "Mine" && row("hub/poc/note").shelf[0] === "POC", "only what still stood where the system put it is moved; my own folders stay");
ok(!(await LT.Node.hubNames(k, ["hub", "poc"])).includes("consense") && (await k.db.resolveText(["hub", "poc", "consense"]).catch(() => null)) == null, "the old place is empty");
await k.writeConfigPart("install", m.map((e) => (e.at === "hub/engine/mi" ? Object.assign({}, e, { shelf: E }) : e))); await k._followMoves(); m = await menu();
ok(row("hub/engine/mi").shelf[0] === E[0], "put back by hand, it stays where I put it");
ok(LT.movedPath(["hub", "poc", "consense", "map"]).join("/") === "hub/consense/map" && LT.movedPath(["hub", "poc", "consensex"]).join("/") === "hub/poc/consensex", "old links lead to the new place, and only those");
// WorldTalk, with what it kept on this device.
await k.local.set(["app", "hub", "poc", "worldtalk", "draft"], "hi"); await k.local.set(["os", "perm", "hub", "poc", "worldtalk"], { camera: "allow" });
await k.writeConfigPart("install", [{ name: "WorldTalk", path: ["hub", "poc", "worldtalk"], shelf: ["POC"], on: true }]); await k._followMoves(); m = await menu();
ok(m.length === 1 && row("hub/worldtalk").on && !row("hub/worldtalk").shelf, "WorldTalk stands at the top too, with its switches");
ok((await k.local.get(["app", "hub", "worldtalk", "draft"])) === "hi" && ((await k.local.get(["os", "perm", "hub", "worldtalk"])) || {}).camera === "allow" && (await k.local.get(["app", "hub", "poc", "worldtalk", "draft"])) == null, "what it kept here, and what I allowed it, went along");
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
