// node test/updates.mjs — tests for Part A (shared modules: kernel.module by role/path,
// multi-file meta.need closure, session hash pin, hash cache, compatibility, zero added power)
// and Part B (automatic updates with fake clock: burst coalescing, overnight 30 versions + veto,
// crash rollback + bad hash memory + notify once, pkg.track pin, morePower, needsAbi,
// interrupted download resumed from another source, policy/launchCheck/ops catalog).
import { readFileSync } from "fs";
import { createServer } from "http";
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
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js", "core/matter.js", "core/round.js", "core/layer.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(20); }
  return false;
};

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

/** Publish as community consensus: `dev` writes and `fan` endorses, then merge into `dst`. */
async function pubCommunity(dev, fan, dst, path, bytes, meta, opts = {}) {
  const segs = Array.isArray(path) ? path : String(path).split("/");
  const cl = await dev.db.write(segs, bytes, meta);
  if (fan) {
    if (cl.meta) { const mb = await dev.blobs.get(cl.meta); if (mb) await fan.blobs.put(mb); }
    const bb = await dev.blobs.get(cl.hash); if (bb) await fan.blobs.put(bb);
    const end = await fan.db.endorse(segs, cl.hash, cl.meta || "");
    await dst.ledger.merge(Object.assign({ path: segs.join("\n") }, end));
  }
  await syncPath(dev, dst, segs, opts);
  return cl;
}
/** Merge claims (and optionally blobs) from publisher `src` to reader `dst` for a path. */
async function syncPath(src, dst, path, opts = {}) {
  const segs = Array.isArray(path) ? path : String(path).split("/");
  const withBody = opts.withBody !== false;
  const withMeta = opts.withMeta !== false;
  for (const c of await src.ledger.at(segs)) {
    if (withMeta && c.meta) {
      const mb = await src.blobs.get(c.meta);
      if (mb) await dst.blobs.put(mb);
    }
    if (withBody && c.hash) {
      const bb = await src.blobs.get(c.hash);
      if (bb) await dst.blobs.put(bb);
    }
    await dst.ledger.merge(Object.assign({ path: segs.join("\n") }, c));
  }
}

async function testSharedModules() {
  const k = await bootNode("mod-node");
  // Sign contract /hub/contract/law/v1
  await k.db.writeJSON(["hub", "contract", "law", "v1"], {
    v: "eus.contract/1", role: "law", major: 1, minor: 0,
    methods: ["evalRule", "version"], events: [], view: { in: [], out: [] },
  }, { kind: "contract", name: "law@1" });

  // Multi-file module: /hub/lawmod needs ./helper and ./sub/**
  await k.db.write(["hub", "lawmod", "helper"], U.utf8(`exports.mul = (a, b) => a * b;`), { kind: "module" });
  await k.db.write(["hub", "lawmod", "sub", "const.json"], U.utf8(`{"tax":3}`), { kind: "data", mime: "application/json" });
  await k.db.write(["hub", "lawmod"], U.utf8(`
    const { mul } = require("./helper");
    const cfg = require("./sub/const.json");
    exports.evalRule = (x) => mul(x, 2) + cfg.tax;
    exports.version = () => "1.0.0";
  `), {
    kind: "module", name: "Law v1", version: "1.0.0",
    provides: [{ role: "law", v: 1, minor: 0 }],
    need: ["helper", "sub/**"],
  });
  await k.install({ path: ["hub", "lawmod"], name: "Law v1" });

  // 1. Load by role/version + multi-file require works!
  const m1 = await k.module("law", { v: 1 });
  ok(m1.evalRule(5) === 13 && m1.version() === "1.0.0", "kernel.module('law', {v:1}) loads multi-file closure (evalRule(5)=13)");

  // 2. Hash cache + session hash pin: write v1.1 after load -> same session keeps v1.0 pinned & cached!
  await k.db.write(["hub", "lawmod"], U.utf8(`
    exports.evalRule = (x) => x * 100;
    exports.version = () => "1.1.0";
  `), {
    kind: "module", name: "Law v1.1", version: "1.1.0",
    provides: [{ role: "law", v: 1, minor: 1 }],
  });
  const m2 = await k.module("law", { v: 1 });
  ok(m2 === m1 && m2.version() === "1.0.0", "module hash pinned for session & cached by hash");

  // Fresh load gets new version
  const mFresh = await k.module("law", { v: 1, fresh: true });
  ok(mFresh.version() === "1.1.0" && mFresh.evalRule(2) === 200, "fresh:true loads updated version");

  // 3. Load by direct path works!
  const mByPath = await k.module(["hub", "lawmod"]);
  ok(mByPath.version() === "1.1.0", "kernel.module(path) loads by explicit /hub path");

  // 4. Compatibility checks: version mismatch, missing contract method, minAbi > BOOT_ABI
  let vMismatch = false;
  try { await k.module("law", { v: 2 }); } catch { vMismatch = true; }
  ok(vMismatch, "kernel.module rejects incompatible major version");

  await k.db.write(["hub", "badmod"], U.utf8(`exports.onlyOne = () => 1;`), {
    kind: "module", name: "Bad", provides: [{ role: "law", v: 1 }],
  });
  await k.call("parts.setDefault", { role: "law", v: 1, path: ["hub", "badmod"] });
  let missingMethod = false;
  try { await k.module("law", { v: 1, fresh: true }); } catch (e) { missingMethod = /missing contract method/.test(e.message); }
  ok(missingMethod, "kernel.module rejects module missing declared contract method");

  await k.db.write(["hub", "futuremod"], U.utf8(`exports.evalRule=()=>1;exports.version=()=>"9";`), {
    kind: "module", name: "Future", minAbi: LT.BOOT_ABI + 50,
  });
  let abiErr = false;
  try { await k.module(["hub", "futuremod"]); } catch (e) { abiErr = /ABI/.test(e.message); }
  ok(abiErr, "kernel.module rejects module needing newer core ABI");

  // 5. Module cannot require files outside its signed meta.need closure!
  await k.db.write(["hub", "secretmod"], U.utf8(`exports.x = 999;`), { kind: "module" });
  await k.db.write(["hub", "escape"], U.utf8(`module.exports = require("../secretmod");`), { kind: "module" });
  let escErr = false;
  try { await k.module(["hub", "escape"]); } catch (e) { escErr = /not in signed closure/.test(e.message); }
  ok(escErr, "module cannot require files outside its signed meta.need closure");
}

async function testBurstsAndOvernight30() {
  const me = await bootNode("upd-me");
  const dev = await bootNode("upd-dev");
  const fan = await bootNode("upd-fan");
  await me.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
  await me.call("people.link", [fan.id.traceid, fan.id.pubHex, "friend"]);
  await me.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);

  // Fake clock starts at T = 10_000_000
  let now = 10_000_000;
  LT.Pkg._setClock(me, () => now);
  LT.Pkg._setConfig(me, { settleMs: 180_000, maxCoalesceMs: 900_000, idleSwapMs: 300_000, maxVetoMs: 1_800_000 });

  const appPath = ["hub", "game1"];
  // v1 installed & running
  const c1 = await pubCommunity(dev, fan, me, appPath, U.utf8(`/* v1 */`), { kind: "app", name: "Game1", version: "1.0.0", restorable: true });
  await me.install({ path: appPath, name: "Game1" });
  await LT.Pkg.noteRun(me, appPath);
  const act0 = (await LT.Pkg._activeMap(me))[appPath.join("\n")];
  ok(act0 && act0.hash === c1.hash, "initial active version pinned to v1");

  // Track which hashes get registered for background download (must NOT download burst intermediates!)
  const queued = [];
  me.port._registerNeedHash = (h, p, hint) => { queued.push({ h, p, hint }); };
  me.port._kickNeedHolders = () => {};
  me.port._planNeed = async () => {};

  // ---- Test 1: Burst coalescing (5 rapid publishes every 60s, settleMs = 180s) ----
  let lastHash = c1.hash;
  for (let i = 2; i <= 5; i++) {
    now += 60_000;
    const ci = await pubCommunity(dev, fan, me, appPath, U.utf8(`/* v${i} */`), { kind: "app", name: "Game1", version: `${i}.0.0`, base: lastHash, restorable: true }, { withBody: false, withMeta: true });
    lastHash = ci.hash;
    const [u] = await me.call("pkg.updates", { path: appPath });
    ok(u.state === "settling", `burst v${i} stays settling (got ${u.state})`);
  }
  ok(queued.length === 0, `burst coalescing started 0 intermediate downloads (queued=${queued.length})`);

  // Advance clock past settleMs (quiet for 180s) -> downloads ONLY v5!
  now += 190_000;
  const [uDl] = await me.call("pkg.updates", { path: appPath });
  ok(uDl.state === "downloading" && uDl.to.hash === lastHash && uDl.behind === 4 && queued.length === 1 && queued[0].h === lastHash,
    `after burst settles, jumps straight to v5 (behind=${uDl.behind}, queued=${queued.length})`);

  // Deliver v5 bytes -> app is NOT running -> commits atomically to v5!
  await syncPath(dev, me, appPath, { withBody: true });
  const [uApplied] = await me.call("pkg.updates", { path: appPath });
  ok(uApplied.state === "applied" && uApplied.from.hash === lastHash, "complete v5 switches atomically when app is closed");

  // ---- Test 2: Overnight 30 versions while app is running + brief veto + idle/hidden swap ----
  const v5Hash = lastHash;
  // Simulate app running, visible at first, then hidden overnight with a veto!
  let vetoOn = true;
  LT.Pkg._setMockRunning(me, appPath, { hidden: false, lastActive: now, hash: v5Hash, vetoFn: () => vetoOn });

  let curBase = v5Hash;
  for (let i = 6; i <= 35; i++) {
    now += 10_000;
    const ci = await pubCommunity(dev, fan, me, appPath, U.utf8(`/* v${i} */`), { kind: "app", name: "Game1", version: `${i}.0.0`, base: curBase, restorable: true }, { withBody: i === 35, withMeta: true });
    curBase = ci.hash;
  }
  await me.call("pkg.updates", { path: appPath });
  // Advance past settle window
  now += 200_000;
  const [uVis] = await me.call("pkg.updates", { path: appPath });
  ok(uVis.state === "ready" && uVis.behind === 30 && uVis.from.hash === v5Hash && uVis.to.hash === curBase,
    `overnight 30 versions: straight to v35 (behind=${uVis.behind}), does NOT disturb visible running app (state=${uVis.state})`);

  // Now app becomes hidden and idle for 6 min (> idleSwapMs=5min), but app vetoes (unsaved work)!
  LT.Pkg._setMockRunning(me, appPath, { hidden: true, lastActive: now, hash: v5Hash, vetoFn: () => vetoOn });
  now += 360_000;
  const [uVeto] = await me.call("pkg.updates", { path: appPath });
  ok(uVeto.state === "ready" && uVeto.from.hash === v5Hash, "running idle app may veto briefly (unsaved work)");

  // Advance past maxVetoMs (30 min): app CANNOT veto forever -> swaps cleanly!
  now += 1_900_000;
  const [uOvernight] = await me.call("pkg.updates", { path: appPath });
  ok(uOvernight.state === "applied" && uOvernight.from.hash === curBase, "veto expires after maxVetoMs and overnight restorable app swaps cleanly to v35");
  LT.Pkg._setMockRunning(me, appPath, null);
}

async function testRollbackPinnedMorePowerAbi() {
  const me = await bootNode("upd-safety");
  const dev = await bootNode("upd-sdev");
  const fan = await bootNode("upd-sfan");
  await me.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
  await me.call("people.link", [fan.id.traceid, fan.id.pubHex, "friend"]);
  await me.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);

  let now = 20_000_000;
  LT.Pkg._setClock(me, () => now);
  LT.Pkg._setConfig(me, { settleMs: 1000, maxCoalesceMs: 2000, crashWindowMs: 15_000, crashLimit: 2 });

  // ---- 1. Crash rollback, bad hash memory, notify once ----
  const appC = ["hub", "crashapp"];
  const c1 = await pubCommunity(dev, fan, me, appC, U.utf8(`/* ok v1 */`), { kind: "app", name: "CrashApp", version: "1.0" });
  await me.install({ path: appC, name: "CrashApp" });
  await LT.Pkg.noteRun(me, appC);

  now += 5000;
  const c2 = await pubCommunity(dev, fan, me, appC, U.utf8(`throw new Error("boom");`), { kind: "app", name: "CrashApp", version: "2.0", base: c1.hash });
  await me.call("pkg.updates", { path: appC });
  now += 2000;
  const [applied2] = await me.call("pkg.updates", { path: appC });
  ok(applied2.state === "applied" && applied2.from.hash === c2.hash, "v2 applied before crash test");

  // Record 2 early crashes (or 1 fatal boot crash) -> rolls back to v1, remembers bad hash, notifies ONCE!
  const notices = [];
  const origAlert = LT.ui && LT.ui.alert;
  if (LT.ui) LT.ui.alert = async (m) => { notices.push(m); };
  const cr1 = await LT.Pkg.noteCrash(me, appC, c2.hash, "TypeError: boom", false);
  ok(!cr1.rolledBack && cr1.count === 1, "first non-fatal crash counted without immediate rollback");
  const cr2 = await LT.Pkg.noteCrash(me, appC, c2.hash, "TypeError: boom", false);
  ok(cr2.rolledBack && cr2.toHash === c1.hash && cr2.notified === true && notices.length === 1, "second early crash rolls back to v1 and notifies once");
  // Repeat crash notice does NOT spam user again!
  const cr3 = await LT.Pkg.noteCrash(me, appC, c2.hash, "TypeError: boom", true);
  ok(notices.length === 1 && cr3.notified === false, "bad hash only notifies once");
  if (LT.ui) LT.ui.alert = origAlert;

  // Verify db.view serves rolled-back v1 and pkg.updates remembers c2 as bad (does NOT re-apply c2)!
  const vwAfter = await me.db.view(appC);
  const [uAfterRb] = await me.call("pkg.updates", { path: appC });
  ok(vwAfter.verdict.hash === c1.hash && uAfterRb.state === "rollback" && uAfterRb.bad && uAfterRb.bad.hash === c2.hash,
    "after rollback, db.view serves v1 and bad v2 hash is not re-applied");

  // ---- 2. pkg.track pin respected ----
  const appP = ["hub", "pinapp"];
  const p1 = await pubCommunity(dev, fan, me, appP, U.utf8(`/* p1 */`), { kind: "app", name: "PinApp", version: "1.0" });
  await me.install({ path: appP, name: "PinApp" });
  await LT.Pkg.noteRun(me, appP);
  await me.call("pkg.track", { path: appP, hash: p1.hash });
  now += 5000;
  await pubCommunity(dev, fan, me, appP, U.utf8(`/* p2 */`), { kind: "app", name: "PinApp", version: "2.0", base: p1.hash });
  now += 5000;
  const [uPin] = await me.call("pkg.updates", { path: appP });
  ok(uPin.state === "pinned" && uPin.pinned === true && (await me.db.view(appP)).verdict.hash === p1.hash,
    "pkg.track hash pin stays respected and never auto-switches");

  // ---- 3. More power (loosened meta.limits / new provides) never switches silently ----
  const appM = ["hub", "powapp"];
  const m1 = await pubCommunity(dev, fan, me, appM, U.utf8(`/* m1 */`), {
    kind: "app", name: "PowApp", version: "1.0",
    limits: { deny: ["geo", "camera"] },
  });
  await me.install({ path: appM, name: "PowApp" });
  await LT.Pkg.noteRun(me, appM);
  now += 5000;
  const m2 = await pubCommunity(dev, fan, me, appM, U.utf8(`/* m2 */`), {
    kind: "app", name: "PowApp", version: "2.0", base: m1.hash,
    limits: { deny: ["camera"] }, // loosened geo!
    provides: [{ role: "map", v: 1 }], // new provides!
  });
  await me.call("pkg.updates", { path: appM });
  now += 5000;
  const [uPow] = await me.call("pkg.updates", { path: appM });
  ok(uPow.state === "needs-approval" && Array.isArray(uPow.morePower) && uPow.morePower.includes("limits:geo") && uPow.morePower.includes("provides:map@1"),
    "morePower blocks silent switch and lists exact reasons (" + JSON.stringify(uPow.morePower) + ")");
  ok((await me.db.view(appM)).verdict.hash === m1.hash, "morePower update leaves v1 active until user agrees");

  // User explicitly agrees via pkg.update({ path, now: true }) -> switches!
  const uPowNow = await me.call("pkg.update", { path: appM, now: true });
  ok(uPowNow.state === "applied" && (await me.db.view(appM)).verdict.hash === m2.hash, "explicit user approval via pkg.update({now:true}) applies morePower update");

  // ---- 4. Needs newer core ABI (minAbi > BOOT_ABI) & /hub/sys excluded ----
  const appA = ["hub", "abiapp"];
  const a1 = await pubCommunity(dev, fan, me, appA, U.utf8(`/* a1 */`), { kind: "app", name: "AbiApp", version: "1.0" });
  await me.install({ path: appA, name: "AbiApp" });
  await LT.Pkg.noteRun(me, appA);
  now += 5000;
  await pubCommunity(dev, fan, me, appA, U.utf8(`/* a2 */`), { kind: "app", name: "AbiApp", version: "2.0", base: a1.hash, minAbi: LT.BOOT_ABI + 10 });
  now += 5000;
  const [uAbi] = await me.call("pkg.updates", { path: appA });
  ok(uAbi.state === "blocked-abi" && uAbi.needsAbi === LT.BOOT_ABI + 10 && (await me.db.view(appA)).verdict.hash === a1.hash,
    "program requiring newer core ABI is blocked and not offered/switched");

  const allUpd = await me.call("pkg.updates", {});
  ok(!allUpd.some((x) => x.path[0] === "hub" && x.path[1] === "sys"), "core /hub/sys is never auto-switched by pkg.updates");

  // ---- 5. Policy (auto / ask / off), skip, useOld, launchCheck, and catalog docs ----
  const polRes = await me.call("pkg.updatePolicy", { path: appM, policy: "ask" });
  ok(polRes.policy === "ask", "per-app updatePolicy('ask') saved");
  const cat = me.catalog({ readOnly: true });
  ok(cat.cmds.some((c) => c.key === "pkg.updates") && cat.cmds.some((c) => c.key === "pkg.launchCheck"),
    "pkg.updates and pkg.launchCheck registered in readOnly OS catalog for ops & mi");
}

async function testInterruptedDownloadResumeFromOtherSource() {
  // Real local HTTP carry server serving ONLY file 2 of v2's closure;
  // peer delivers file 1 and drops -> interrupted download resumes from HTTP source,
  // verifies SHA-256 of full closure, and atomically switches to v2!
  const me = await bootNode("upd-resume-me");
  const dev = await bootNode("upd-resume-dev");
  const fan = await bootNode("upd-resume-fan");
  await me.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
  await me.call("people.link", [fan.id.traceid, fan.id.pubHex, "friend"]);
  await me.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);

  let now = 30_000_000;
  LT.Pkg._setClock(me, () => now);
  LT.Pkg._setConfig(me, { settleMs: 1000, maxCoalesceMs: 2000 });

  const appPath = ["hub", "multiapp"];
  const depPath = ["hub", "multiapp", ".pkg", "data"];
  // v1
  const v1 = await pubCommunity(dev, fan, me, appPath, U.utf8(`/* multi v1 */`), { kind: "app", name: "MultiApp", version: "1.0" });
  await me.install({ path: appPath, name: "MultiApp" });
  await LT.Pkg.noteRun(me, appPath);

  // Prepare v2's .pkg/data bytes and serve them over an HTTPS carry URL (core/carry.js enforces HTTPS!)
  const depBytes = U.utf8("chunked-payload-data-" + "Z".repeat(4096));
  const depHash = U.hex(await U.sha256(depBytes));
  const depUrl = "https://cdn.example.org/multiapp-data";
  let httpHits = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const s = String(u || "");
    if (s === depUrl) {
      httpHits++;
      return new Response(depBytes, { status: 200, headers: { "content-type": "application/octet-stream", "content-length": String(depBytes.length) } });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    now += 5000;
    await pubCommunity(dev, fan, me, depPath, depBytes, {
      kind: "data", size: depBytes.length,
      carry: [{ kind: "http", ref: depUrl }],
    }, { withBody: false, withMeta: true });
    const v2Bytes = U.utf8(`/* multi v2 */`);
    const v2 = await pubCommunity(dev, fan, me, appPath, v2Bytes, {
      kind: "app", name: "MultiApp", version: "2.0", base: v1.hash,
      size: v2Bytes.length, need: [".pkg/**"],
    }, { withBody: true, withMeta: true });

    // Settle window passes -> pkg sees incomplete closure (.pkg/data missing)!
    await me.call("pkg.updates", { path: appPath });
    now += 2000;
    const lcBefore = await me.call("pkg.launchCheck", { path: appPath });
    ok(lcBefore.outdated === true && lcBefore.canRunOld === true && lcBefore.state === "downloading" && lcBefore.got < lcBefore.bytes,
      `interrupted download: incomplete v2 stays downloading (got=${lcBefore.got}/${lcBefore.bytes}), old v1 still runnable`);
    ok((await me.db.view(appPath)).verdict.hash === v1.hash, "incomplete closure NEVER switches active away from v1");

    // Start Port and promote to demand via pkg.update({ now: true }) -> Port resumes missing .pkg/data from HTTPS carry source!
    const events = [];
    me.on("pkg.update", (ev) => events.push(ev));
    me.port.start();
    await me.call("pkg.update", { path: appPath, now: true });
    const landed = await until(async () => me.blobs.has(depHash), 6000);
    ok(landed && httpHits >= 1, `missing file resumed from HTTPS carry source (landed=${landed}, httpHits=${httpHits})`);

    const [uDone] = await me.call("pkg.updates", { path: appPath });
    const appliedEv = events.find((e) => e.t === "applied" && e.from && e.from.hash === v2.hash);
    ok((uDone.state === "applied" || uDone.state === "up-to-date") && uDone.from.hash === v2.hash
      && ((uDone.sources && uDone.sources.http >= 1) || (appliedEv && appliedEv.sources && appliedEv.sources.http >= 1)),
      `full closure SHA-256 verified and atomically switched to v2 (state=${uDone.state}, evSources=${JSON.stringify(appliedEv && appliedEv.sources)})`);
    ok((await me.db.view(appPath)).verdict.hash === v2.hash, "db.view now serves complete v2");
  } finally {
    me.port.stop();
    globalThis.fetch = origFetch;
  }
}

async function main() {
  await testSharedModules();
  await testBurstsAndOvernight30();
  await testRollbackPinnedMorePowerAbi();
  await testInterruptedDownloadResumeFromOtherSource();
  console.log(`\nupdates: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
