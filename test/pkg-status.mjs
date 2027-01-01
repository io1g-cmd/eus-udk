// node test/pkg-status.mjs — coherent Hub engine (core/pkg.js):
//   contradictions, single status row (codes only), plan + batch act, concurrent actions,
//   crash & resume, 5,000-program paging, LRU eviction safety, activity journal + undo +
//   throttled pkg.status event, fast first install (meta.start), external source hook (github),
//   and sandbox/gate host rules.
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

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js", "core/github.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/lock.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;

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

const me = await bootNode("pkg-me");
const dev = await bootNode("pkg-dev");
const fan = await bootNode("pkg-fan");
await me.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
await me.call("people.link", [fan.id.traceid, fan.id.pubHex, "friend"]);
if (LT.Pkg && LT.Pkg._setConfig) LT.Pkg._setConfig(me, { settleMs: 1, maxCoalesceMs: 2 });

async function publishRemote(path, text, meta, opts = {}) {
  const body = U.utf8(text);
  const fullMeta = Object.assign({ kind: "app", size: body.length }, meta);
  const c = await dev.db.write(path, body, fullMeta);
  const mb = await dev.blobs.get(c.meta);
  const bb = await dev.blobs.get(c.hash);
  await fan.blobs.put(mb); await fan.blobs.put(bb);
  await me.blobs.put(mb);
  if (!opts.holdBody) await me.blobs.put(bb);
  const e = await fan.db.endorse(path, c.hash, c.meta || "");
  for (const x of [c, e]) await me.ledger.merge(Object.assign({ path: path.join("\n") }, x));
  return { claim: c, bytes: bb, metaBytes: mb };
}

// One trusted word is enough to fetch a program, never to replace another's.
{
  const app = ["hub", "solo"], wait = (n) => new Promise((r) => setTimeout(r, n));
  const solo = async (from, text, version, path = app, extraMeta = {}) => {
    const body = U.utf8(text), c = await from.db.write(path, body, Object.assign({ kind: "app", size: body.length, name: "Solo", version }, extraMeta));
    for (const h of [c.meta, c.hash]) await me.blobs.put(await from.blobs.get(h));
    await me.ledger.merge(Object.assign({ path: path.join("\n") }, c));
    await wait(5);
    return c;
  };
  const runs = async (p = app) => { for (let i = 0; i < 4; i++) { await me.call("pkg.updates", { path: p }); await wait(10); } return (await me.call("pkg.status", { path: p })).items[0].runs.hash; };
  const a1 = await solo(dev, "container.textContent='a1';", "1.0"); await me.call("pkg.act", { path: app, action: "install" }); ok(await runs() === a1.hash, "a program one trusted friend published installs");
  await solo(fan, "container.textContent='b9';", "9.0"); ok(await runs() === a1.hash, "another trusted friend's version at the same path never replaces it by itself");
  const a2 = await solo(dev, "container.textContent='a2';", "2.0"); ok(await runs() === a2.hash, "the one who published it may move it on");

  // Attack 1: two publishers who agree on v1, then later differ (or one revokes) -> neither moves it alone!
  const app2 = ["hub", "duo"];
  const d1 = await solo(dev, "container.textContent='duo1';", "1.0", app2);
  await solo(fan, "container.textContent='duo1';", "1.0", app2);
  await me.call("pkg.act", { path: app2, action: "install" });
  ok(await runs(app2) === d1.hash, "two-publisher program installs");
  await solo(dev, "container.textContent='duo2a';", "2.0", app2);
  await solo(fan, "container.textContent='duo2b';", "2.0", app2);
  ok(await runs(app2) === d1.hash, "when two original publishers later differ, neither replaces it alone");
  const d2Both = await solo(dev, "container.textContent='duo2ok';", "2.1", app2);
  await solo(fan, "container.textContent='duo2ok';", "2.1", app2);
  ok(await runs(app2) === d2Both.hash, "once both publishers agree again, program moves on");

  // Attack 2: rollback then update -> original hands preserved, attacker still blocked, publisher can update again
  await me.call("pkg.act", { path: app, action: "rollback" });
  ok((await me.call("pkg.status", { path: app })).items[0].runs.hash === a1.hash, "rollback returns to a1");
  await solo(fan, "container.textContent='b10';", "10.0");
  await me.call("pkg.act", { path: app, action: "switch" }).catch(() => null);
  ok((await me.call("pkg.status", { path: app })).items[0].runs.hash !== (await me.ledger.at(app)).find((x) => x.pub === fan.id.pubHex && x.ts)?.hash, "after rollback, rival friend still cannot hijack on update");
  const a3 = await solo(dev, "container.textContent='a3';", "3.0");
  ok(await runs() === a3.hash, "after rollback, original publisher can still move program on");

  // Attack 3: restart (fresh pkg state / active reloaded from local store) -> rival still blocked!
  const beforeRestart = (await me.call("pkg.status", { path: app })).items[0].runs.hash;
  LT.Pkg._reset && LT.Pkg._reset(me);
  await solo(fan, "container.textContent='b11';", "11.0");
  ok(await runs() === beforeRestart, "after restart, rival still cannot replace installed program");

  // Attack 4: shared library published by a 3rd trusted peer (outside app subtree) -> fetched on install, rival cannot hijack it!
  const lib3 = await bootNode("pkg-lib3");
  await me.call("people.link", [lib3.id.traceid, lib3.id.pubHex, "friend"]);
  await lib3.call("people.link", [me.id.traceid, me.id.pubHex, "friend"]);
  const extLibPath = ["hub", "extlib", "util.js"];
  const ext1 = await solo(lib3, "export const x=1;", "1.0", extLibPath, { kind: "file", name: "util.js" });
  const appNeed = ["hub", "needslib"];
  const n1 = await solo(dev, "container.textContent='n1';", "1.0", appNeed, { need: ["../extlib/util.js"] });
  await me.call("pkg.act", { path: appNeed, action: "install" });
  const actNeed = (await me.local.get(["pkg", "active"]))[appNeed.join("\n")];
  ok(actNeed && actNeed.hash === n1.hash && actNeed.files[extLibPath.join("\n")] === ext1.hash, "shared library published by a third trusted friend is included in closure");
  await solo(fan, "export const x=666;", "9.0", extLibPath, { kind: "file", name: "util.js" });
  const n2 = await solo(dev, "container.textContent='n2';", "2.0", appNeed, { need: ["../extlib/util.js"] });
  ok(await runs(appNeed) === n2.hash, "app updates cleanly while external shared lib is protected");
  const actNeed2 = (await me.local.get(["pkg", "active"]))[appNeed.join("\n")];
  ok(actNeed2.files[extLibPath.join("\n")] !== (await me.ledger.at(extLibPath)).filter((x) => x.pub === fan.id.pubHex).sort((a, b) => b.ts - a.ts)[0].hash,
    "rival friend cannot hijack third-party shared library in closure");

  // Attack 5: publisher moves key to a new identity (lock/bond move) -> new key moves program on, old key cannot!
  const devNew = await bootNode("pkg-devnew");
  await me.call("people.link", [devNew.id.traceid, devNew.id.pubHex, "friend"]);
  await devNew.call("people.link", [me.id.traceid, me.id.pubHex, "friend"]);
  const ls = LT.Lock._state(me);
  ls.pins.set(dev.id.pubHex, { rootId: "move-test", pacts: new Map(), openLines: new Map(), orphans: new Map(), rivals: new Set(), lines: new Map(), knownBeforeOutcome: true, carry: { to: devNew.id.pubHex, done: true, steps: { bond: true, tags: true, laws: true } }, manualApproved: { to: devNew.id.pubHex, ts: Date.now() } });
  const oldRev = await solo(dev, "container.textContent='stolen-old';", "3.9");
  ok(await runs() !== oldRev.hash, "retired old key can no longer move program on after key move");
  const a4New = await solo(devNew, "container.textContent='a4-newkey';", "4.0");
  ok(await runs() === a4New.hash, "publisher's new key after identity move CAN move program on");
  ls.pins.delete(dev.id.pubHex);
  lib3.port.stop(); devNew.port.stop();
}

// Seed shared asset + two apps using the same shared asset
const sharedPath = ["hub", "shared", "lib.js"];
const sharedAsset = await publishRemote(sharedPath, "/* shared lib " + "x".repeat(400) + " */", { kind: "file", name: "lib.js" });
const appA = ["hub", "alpha"];
const appB = ["hub", "beta"];
const aV1 = await publishRemote(appA, "container.textContent='alpha-1';", { name: "Alpha", version: "1.0", need: ["../shared/lib.js"] });
const bV1 = await publishRemote(appB, "container.textContent='beta-1';", { name: "Beta", version: "1.0", need: ["../shared/lib.js"] });

// ============================================================================================
// 1. CONTRADICTIONS: install != vote, back != install, update != vote, remove != unback & keeps shared + saved data
// ============================================================================================
const st0 = await me.call("pkg.status", { path: appA }).catch(() => null);
ok(st0 && Array.isArray(st0.items) && st0.items.length === 1 && st0.items[0].installed === false && st0.items[0].backed.mine === false && st0.items[0].can.includes("install") && st0.items[0].can.includes("back"),
  "pkg.status returns single unified row with valid action codes");

// 1a. Back does NOT install!
const backRes = await me.call("pkg.act", { path: appA, action: "back", hash: aV1.claim.hash }).catch(() => null);
const stAfterBack = await me.call("pkg.status", { path: appA }).catch(() => null);
ok(backRes && backRes.ok && stAfterBack && stAfterBack.items[0].backed.mine === true && stAfterBack.items[0].installed === false,
  "back signs a public vote for exact version and does NOT install");

// 1b. Install does NOT vote! (Install Beta without backing)
const instB = await me.call("pkg.act", { path: appB, action: "install" }).catch(() => null);
const stB1 = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(instB && instB.ok && stB1 && stB1.items[0].installed === true && stB1.items[0].backed.mine === false && stB1.items[0].openable === true,
  "install keeps and shows program on this device and does NOT sign a public vote");

// Install Alpha too, write user saved data for Alpha, then test plan(remove) & act(remove)!
await me.call("pkg.act", { path: appA, action: "install" }).catch(() => null);
await me.db.writeJSON(me.appStatePath("alpha"), { theme: "sepia", notes: "user saved data" });

const rmPlan = await me.call("pkg.plan", { path: appA, action: "remove" }).catch(() => null);
ok(rmPlan && rmPlan.ok && rmPlan.voteChanged === false && rmPlan.savedDataKept === true
  && Array.isArray(rmPlan.sharedWith) && rmPlan.sharedWith.some((p) => p.join("/") === "hub/beta")
  && rmPlan.bytesFreed > 0 && rmPlan.undoable === true,
  "pkg.plan(remove) reports bytesFreed, sharedWith, savedDataKept=true, voteChanged=false");

const rmRes = await me.call("pkg.act", { path: appA, action: "remove" }).catch(() => null);
const stAfterRm = await me.call("pkg.status", { path: appA }).catch(() => null);
const sharedStillHeld = await me.blobs.has(sharedAsset.claim.hash);
const savedStillHeld = await me.db.resolveJSON(me.appStatePath("alpha")).catch(() => null);
const menuAfterRm = await me.listMenu();
ok(rmRes && rmRes.ok && stAfterRm && stAfterRm.items[0].installed === false
  && stAfterRm.items[0].backed.mine === true
  && !menuAfterRm.some((x) => x.path.join("/") === "hub/alpha")
  && sharedStillHeld === true
  && savedStillHeld && savedStillHeld.notes === "user saved data",
  "remove takes off Start and frees unshared blobs without withdrawing vote, deleting shared blobs, or deleting saved data");

// 1c. remove-data deletes user saved data separately and still leaves vote unchanged!
const rmDataPlan = await me.call("pkg.plan", { path: appA, action: "remove-data" }).catch(() => null);
ok(rmDataPlan && rmDataPlan.ok && rmDataPlan.savedDataKept === false && rmDataPlan.voteChanged === false,
  "pkg.plan(remove-data) marks savedDataKept=false and voteChanged=false");
await me.call("pkg.act", { path: appA, action: "remove-data" }).catch(() => null);
const savedAfterRmData = await me.db.resolveJSON(me.appStatePath("alpha")).catch(() => null);
const stAfterRmData = await me.call("pkg.status", { path: appA }).catch(() => null);
ok(savedAfterRmData == null && stAfterRmData && stAfterRmData.items[0].backed.mine === true,
  "remove-data clears saved data while keeping public vote intact");

// 1d. unback withdraws vote without uninstalling Beta or deleting blobs!
await me.call("pkg.act", { path: appB, action: "back", hash: bV1.claim.hash }).catch(() => null);
await me.call("pkg.act", { path: appB, action: "unback" }).catch(() => null);
const stB2 = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(stB2 && stB2.items[0].backed.mine === false && stB2.items[0].installed === true && await me.blobs.has(bV1.claim.hash),
  "unback withdraws vote without uninstalling or deleting blobs");

// 1e. db.endorse on builtin preserves meta hash (pathdb.js fix)
const biMeta = await me.blobs.putJSON({ kind: "app", name: "BuiltIn", version: "1.0", builtin: 216 });
const biBody = await me.blobs.put(U.utf8("/* bi */"));
const biClaim = await me.db.endorse(["hub", "bi-test"], biBody, biMeta);
const biResolvedMeta = biClaim && biClaim.meta ? await me.blobs.getJSON(biClaim.meta).catch(() => null) : null;
ok(biClaim && biClaim.meta && biResolvedMeta && biResolvedMeta.name === "BuiltIn" && !biResolvedMeta.builtin,
  "db.endorse strips builtin cleanly without dropping meta hash");

// ============================================================================================
// 2. TRANSITIONS: switch (does NOT vote), pin/unpin, multi-version rollback (keepOld), batch act
// ============================================================================================
const bV2 = await publishRemote(appB, "container.textContent='beta-2';", { name: "Beta", version: "2.0", need: ["../shared/lib.js"] });
const bV3 = await publishRemote(appB, "container.textContent='beta-3';", { name: "Beta", version: "3.0", need: ["../shared/lib.js"] });
await me.call("pkg.act", { path: appB, action: "switch", hash: bV2.claim.hash }).catch(() => null);
await me.call("pkg.act", { path: appB, action: "switch", hash: bV3.claim.hash }).catch(() => null);
const stB3 = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(stB3 && stB3.items[0].runs.hash === bV3.claim.hash && stB3.items[0].backed.mine === false && stB3.items[0].can.includes("rollback"),
  "switch updates running version without voting and records rollback stack");

await me.call("pkg.act", { path: appB, action: "rollback" }).catch(() => null);
const stBRoll1 = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(stBRoll1 && stBRoll1.items[0].runs.hash === bV2.claim.hash, "rollback returns to previous version v2.0");

await me.call("pkg.act", { path: appB, action: "pin", hash: bV1.claim.hash }).catch(() => null);
const stBPin = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(stBPin && stBPin.items[0].runs.why === "pinned" && stBPin.items[0].runs.hash === bV1.claim.hash && stBPin.items[0].can.includes("unpin"),
  "pin sets runs.why='pinned' and exposes unpin in can");

await me.call("pkg.act", { path: appB, action: "unpin" }).catch(() => null);
const stBUnpin = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(stBUnpin && stBUnpin.items[0].runs.why === "community", "unpin restores community consensus");

// Batch act across multiple paths returns per-item results
const appC = ["hub", "gamma"];
await publishRemote(appC, "container.textContent='gamma-1';", { name: "Gamma", version: "1.0" });
const batchRes = await me.call("pkg.act", { paths: [appA, appC], action: "install" }).catch(() => null);
ok(batchRes && batchRes.ok && Array.isArray(batchRes.results) && batchRes.results.length === 2 && batchRes.results.every((r) => r.ok),
  "pkg.act supports batch paths with per-item results");

// ============================================================================================
// 3. TWO CONCURRENT ACTIONS AT ONCE (per-path mutex)
// ============================================================================================
const [c1, c2] = await Promise.all([
  me.call("pkg.act", { path: appB, action: "pin", hash: bV2.claim.hash }).catch((e) => ({ ok: false, err: String(e) })),
  me.call("pkg.act", { path: appB, action: "unpin" }).catch((e) => ({ ok: false, err: String(e) })),
]);
const stAfterRace = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(c1.ok && c2.ok && stAfterRace && stAfterRace.items[0].runs.why === "community",
  "two concurrent actions on same path serialize cleanly with deterministic final state");

// ============================================================================================
// 4. CRASH IN THE MIDDLE & RESUME (persisted inflight intent)
// ============================================================================================
const appCrash = ["hub", "crashy"];
const crV1 = await publishRemote(appCrash, "container.textContent='crashy-1';", { name: "Crashy", version: "1.0" }, { holdBody: true });
await me.local.set(["pkg", "inflight"], {
  "hub\ncrashy": { path: appCrash, action: "install", at: Date.now() - 5000 },
});
// Simulate bytes arriving & kernel resuming interrupted inflight journal on boot/resume
await me.blobs.put(crV1.bytes);
const resumed = LT.Pkg && typeof LT.Pkg._resumeInflight === "function" ? await LT.Pkg._resumeInflight(me) : null;
const stCrash = await me.call("pkg.status", { path: appCrash }).catch(() => null);
const leftInflight = await me.local.get(["pkg", "inflight"]).catch(() => null);
ok(resumed && resumed.resumed >= 1 && stCrash && stCrash.items[0].installed === true && (!leftInflight || !leftInflight["hub\ncrashy"]),
  "interrupted inflight action resumes cleanly after crash and clears journal");

// ============================================================================================
// 5. FAST FIRST INSTALL (ordered meta.start set -> openable before background assets finish)
// ============================================================================================
const appGame = ["hub", "ad33mini"];
const bootAsset = await publishRemote(["hub", "ad33mini", ".pkg", "boot.js"], "/* boot */", { kind: "file", name: "boot.js" });
const bigAsset = await publishRemote(["hub", "ad33mini", ".pkg", "world.bin"], "W".repeat(8000), { kind: "file", name: "world.bin" }, { holdBody: true });
await publishRemote(appGame, "container.textContent='game';", {
  name: "AD33 Mini", version: "1.0",
  start: [".pkg/boot.js"],
  need: [".pkg/boot.js", ".pkg/world.bin"],
});
await me.call("pkg.act", { path: appGame, action: "install" }).catch(() => null);
const stGame = await me.call("pkg.status", { path: appGame }).catch(() => null);
const openChk = await me.call("pkg.act", { path: appGame, action: "open-ready" }).catch(() => null);
ok(stGame && stGame.items[0].openable === true && stGame.items[0].got < stGame.items[0].bytes
  && openChk && openChk.ok && openChk.openable === true,
  "fast first install: program is openable once meta.start arrives while remaining assets finish in background");

// ============================================================================================
// 6. ACTIVITY JOURNAL, UNDO, AND SINGLE THROTTLED pkg.status EVENT
// ============================================================================================
const statusEvents = [];
const offSt = me.on("pkg.status", (ev) => statusEvents.push(ev));
await me.call("pkg.act", { path: appB, action: "pin", hash: bV1.claim.hash }).catch(() => null);
await new Promise((r) => setTimeout(r, 220));
offSt();
const actLog = await me.call("pkg.activity", { limit: 20 }).catch(() => null);
const pinEntry = actLog && Array.isArray(actLog.entries) ? actLog.entries.find((e) => e.path.join("/") === "hub/beta" && e.action === "pin" && e.undo) : null;
ok(actLog && actLog.summary && typeof actLog.summary.active === "number" && pinEntry && pinEntry.by === "me",
  "pkg.activity records actions with reason codes, undo refs, and live summary");
ok(statusEvents.length >= 1 && statusEvents.some((e) => Array.isArray(e.paths) && e.paths.some((p) => p.join("/") === "hub/beta")),
  "throttled pkg.status event fires carrying changed paths");

const undoRes = pinEntry ? await me.call("pkg.act", { action: "undo", id: pinEntry.id }).catch(() => null) : null;
const stAfterUndo = await me.call("pkg.status", { path: appB }).catch(() => null);
ok(undoRes && undoRes.ok && stAfterUndo && stAfterUndo.items[0].runs.why === "community",
  "undo reference from pkg.activity cleanly reverses pin");

// ============================================================================================
// 7. EXPERT SETTINGS + LRU EVICTION SAFETY (never evicts pinned, running, or unrecoverable!)
// ============================================================================================
const appPinned = ["hub", "ev-pin"];
const appRunning = ["hub", "ev-run"];
const appLocalOnly = ["hub", "ev-local"];
const appVictim = ["hub", "ev-victim"];
const pPin = await publishRemote(appPinned, "P".repeat(2000), { name: "EvPin", version: "1.0" });
const pRun = await publishRemote(appRunning, "R".repeat(2000), { name: "EvRun", version: "1.0" });
const pVic = await publishRemote(appVictim, "V".repeat(2000), { name: "EvVictim", version: "1.0" });
// Local-only program: ONLY signed by `me` (nobody else holds it — unrecoverable from elsewhere!)
const pLoc = await me.db.write(appLocalOnly, U.utf8("L".repeat(2000)), { kind: "app", name: "EvLocal", version: "1.0", size: 2000 });

for (const p of [appPinned, appRunning, appLocalOnly, appVictim]) {
  await me.call("pkg.act", { path: p, action: "install" }).catch(() => null);
}
await me.call("pkg.act", { path: appPinned, action: "pin", hash: pPin.claim.hash }).catch(() => null);
if (LT.Pkg && LT.Pkg._mockRunning) LT.Pkg._mockRunning(me, appRunning, { hidden: false, lastActive: Date.now(), hash: pRun.claim.hash });

// Set tight disk budget (7000 bytes < 8000+ total) -> ONLY appVictim may be evicted!
const setRes = await me.call("pkg.settings", {
  diskBudgetBytes: 7000,
  maxConcurrent: 2,
  downCapBps: 500000,
  upCapBps: 250000,
  sourceOrder: ["http", "peer", "ipfs", "native"],
  keepOld: 3,
}).catch(() => null);
const evAct = await me.call("pkg.activity", { limit: 10 }).catch(() => null);
ok(setRes && setRes.maxConcurrent === 2 && setRes.keepOld === 3 && me.config.carry.maxConcurrent === 2,
  "pkg.settings saves expert controls and syncs maxConcurrent into existing Port/carry config");
ok((await me.blobs.has(pPin.claim.hash)) && (await me.blobs.has(pRun.claim.hash)) && (await me.blobs.has(pLoc.hash))
  && !(await me.blobs.has(pVic.claim.hash))
  && evAct && evAct.entries.some((e) => e.action === "evict" && e.path.join("/") === "hub/ev-victim" && e.by === "auto"),
  "LRU eviction evicts recoverable victim only — NEVER pinned, running, or local-only unrecoverable programs");

// Clean up mock running & reset disk budget
if (LT.Pkg && LT.Pkg._mockRunning) LT.Pkg._mockRunning(me, appRunning, null);
await me.call("pkg.settings", { diskBudgetBytes: 0 }).catch(() => null);

// ============================================================================================
// 8. REAL core/github.js INTEGRATION THROUGH registerSource (ONE remove, ONE switch, ONE journal)
// ============================================================================================
const ghCommit1 = "1".repeat(40), ghCommit2 = "2".repeat(40);
const ghEntry1 = U.utf8("container.textContent='gh-v1';");
const ghEntry2 = U.utf8("container.textContent='gh-v2-updated';");
const ghSha1 = U.hex(await U.sha256(ghEntry1));
const ghSha2 = U.hex(await U.sha256(ghEntry2));
const ghMan1 = JSON.stringify({ v: "eus.github/1", name: "GhTool", version: "1.0.0", kind: "app", entry: "app.js", files: [{ path: "app.js", size: ghEntry1.length, sha256: ghSha1 }] });
const ghMan2 = JSON.stringify({ v: "eus.github/1", name: "GhTool", version: "2.0.0", kind: "app", entry: "app.js", files: [{ path: "app.js", size: ghEntry2.length, sha256: ghSha2 }] });
let ghCurTag = "v1.0.0", ghCurCommit = ghCommit1;
LT.GitHub._setFetch(me, async (url) => {
  const u = String(url);
  const jsonRes = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
  const binRes = (b) => new Response(b, { status: 200, headers: { "content-type": "application/octet-stream", "content-length": String(b.length) } });
  if (u.includes("/tags")) return jsonRes(ghCurTag === "v2.0.0" ? [{ name: "v2.0.0", commit: { sha: ghCommit2 } }, { name: "v1.0.0", commit: { sha: ghCommit1 } }] : [{ name: "v1.0.0", commit: { sha: ghCommit1 } }]);
  if (u.includes("/git/trees/" + ghCommit1)) return jsonRes({ tree: [{ path: "eus.json", type: "blob", mode: "100644", size: U.utf8(ghMan1).length }, { path: "app.js", type: "blob", mode: "100644", size: ghEntry1.length }] });
  if (u.includes("/git/trees/" + ghCommit2)) return jsonRes({ tree: [{ path: "eus.json", type: "blob", mode: "100644", size: U.utf8(ghMan2).length }, { path: "app.js", type: "blob", mode: "100644", size: ghEntry2.length }] });
  if (u.includes("/" + ghCommit1 + "/eus.json")) return binRes(U.utf8(ghMan1));
  if (u.includes("/" + ghCommit2 + "/eus.json")) return binRes(U.utf8(ghMan2));
  if (u.includes("/" + ghCommit1 + "/app.js")) return binRes(ghEntry1);
  if (u.includes("/" + ghCommit2 + "/app.js")) return binRes(ghEntry2);
  return new Response("not found", { status: 404 });
});
const ghInst = await me.call("github.install", { repo: "acme/ghtool" });
const ghPath = ghInst.path;
const ghRows = await me.call("pkg.status", { filter: "github" });
ok(ghRows && ghRows.items.length === 1 && ghRows.items[0].source === "github" && ghRows.items[0].runs.why === "github"
  && !ghRows.items[0].can.includes("install") && !ghRows.items[0].can.includes("back"),
  "real core/github.js feeds installed repo into pkg.status without install/back actions");

// Pin & Undo via pkg.act + pkg.activity (ONE journal!)
const ghPin = await me.call("pkg.act", { path: ghPath, action: "pin" });
const ghPinnedSt = await me.call("pkg.status", { path: ghPath });
const ghLog = await me.call("pkg.activity", { path: ghPath, limit: 5 });
const ghPinEntry = ghLog.entries.find((e) => e.action === "pin" && e.undo);
ok(ghPin.ok && ghPinnedSt.items[0].runs.why === "pinned" && ghPinEntry,
  "pkg.act(pin) on GitHub program pins commit and records undo in pkg.activity");
await me.call("pkg.act", { action: "undo", id: ghPinEntry.id });
const ghUnpinnedSt = await me.call("pkg.status", { path: ghPath });
ok(ghUnpinnedSt.items[0].runs.why === "github", "undo in pkg.activity unpins GitHub program");

// Switch (update v1 -> v2) via pkg.act (ONE switch path!)
ghCurTag = "v2.0.0"; ghCurCommit = ghCommit2;
const ghSw = await me.call("pkg.act", { path: ghPath, action: "switch" });
const ghAfterSw = await me.call("pkg.status", { path: ghPath });
ok(ghSw.ok && ghAfterSw.items[0].runs.version === "2.0.0" && ghAfterSw.items[0].runs.hash === ghSha2,
  "pkg.act(switch) updates GitHub program via single switch path");

// Remove-data & Remove via pkg.act (ONE removal path!)
await me.local.set(["app", ...ghPath, "prefs"], { x: 1 });
const ghRmDataPlan = await me.call("pkg.plan", { path: ghPath, action: "remove-data" });
ok(ghRmDataPlan.ok && ghRmDataPlan.savedDataKept === false && ghRmDataPlan.voteChanged === false,
  "pkg.plan(remove-data) works on GitHub program");
await me.call("pkg.act", { path: ghPath, action: "remove-data" });
ok((await me.local.get(["app", ...ghPath, "prefs"])) == null, "pkg.act(remove-data) clears GitHub program saved data");
const ghRm = await me.call("pkg.act", { path: ghPath, action: "remove" });
const ghAfterRm = await me.call("pkg.status", { filter: "github" });
ok(ghRm.ok && ghAfterRm.items.length === 0 && (await me.call("github.list")).length === 0,
  "pkg.act(remove) removes GitHub program via single removal path");
LT.GitHub._setFetch(me, null);

// Decision #1: listed on Start from another device, files not kept/here yet -> listed:true, installed:false, can includes 'install'
const appRemoteListed = ["hub", "remote-only"];
await publishRemote(appRemoteListed, "container.textContent='remote';", { name: "RemoteOnly", version: "1.0" }, { holdBody: true });
await me.install({ path: appRemoteListed, name: "RemoteOnly" });
const stRemoteListed = await me.call("pkg.status", { path: appRemoteListed });
ok(stRemoteListed.items[0].listed === true && stRemoteListed.items[0].installed === false && stRemoteListed.items[0].can.includes("install"),
  "Decision #1: Start-listed program without local files shows listed=true, installed=false, can includes install");
await me.uninstall(appRemoteListed, { del: false });

// ============================================================================================
// 8b. REAL END-TO-END NET HOOKS: upCapBps, downCapBps (within 15%), no starvation of facts/media, peerOff
// ============================================================================================
async function bootLive(name) {
  const id = await LT.deriveIdentity([name, name + "2", name + "3"], name + "@bw");
  const k = await LT.Kernel.boot(id);
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}
function wirePair(a, b) {
  let dropped = false;
  let wantsFromB = 0;
  const aAtB = {
    pub: a.id.pubHex, traceid: a.id.traceid, sid: "s-a", authed: true,
    send(h, p) {
      if (dropped) return false;
      if (h && h.t === "port.want") wantsFromB++;
      const cp = JSON.parse(JSON.stringify(h));
      setTimeout(() => { if (!dropped && a.p2p.onFrame) a.p2p.onFrame(bAtA, cp, p); }, 1);
      return true;
    },
  };
  const bAtA = {
    pub: b.id.pubHex, traceid: b.id.traceid, sid: "s-b", authed: true,
    send(h, p) {
      if (dropped) return false;
      const cp = JSON.parse(JSON.stringify(h));
      setTimeout(() => { if (!dropped && b.p2p.onFrame) b.p2p.onFrame(aAtB, cp, p); }, 1);
      return true;
    },
  };
  a.p2p.byPub.set(b.id.pubHex, bAtA); a.p2p.peers.set(bAtA.sid, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB); b.p2p.peers.set(aAtB.sid, aAtB);
  if (a.p2p.onPeer) a.p2p.onPeer(bAtA);
  if (b.p2p.onPeer) b.p2p.onPeer(aAtB);
  return {
    get wantsFromB() { return wantsFromB; },
    resetWants() { wantsFromB = 0; },
    drop() { dropped = true; a.port.stop(); b.port.stop(); },
  };
}
const kSrv = await bootLive("bw-srv");
const kCli = await bootLive("bw-cli");
await kSrv.call("people.link", [kCli.id.traceid, kCli.id.pubHex, "friend"]);
await kCli.call("people.link", [kSrv.id.traceid, kSrv.id.pubHex, "friend"]);
await kSrv.trust.setPathTags(["hub"], ["E:1:D:O:friend"]);
await kCli.trust.setPathTags(["hub"], ["E:1:D:O:friend"]);
const bwLink = wirePair(kSrv, kCli);
const waitFor = async (fn, ms = 12000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 20)); }
  return false;
};
// Wait for initial policy exchange
await waitFor(() => kCli.port._jobs.size > 0 && kSrv.port._jobs.size > 0, 4000);

// 8b-1: sources.peer = false stops peer wants completely while claims still sync!
await kCli.call("pkg.settings", { sources: { peer: false } });
bwLink.resetWants();
const blockedBlob = new Uint8Array(64 * 1024).fill(0x41);
const cBlocked = await kSrv.db.write(["hub", "peer-off-test"], blockedBlob, { kind: "file", size: blockedBlob.length });
await kCli.port.need(["hub", "peer-off-test"]);
await kCli.port._runVisit({ pub: kSrv.id.pubHex, sid: "s-a" }, null, 0).catch(() => {});
await new Promise((r) => setTimeout(r, 400));
const cliHasClaim = (await kCli.ledger.at(["hub", "peer-off-test"])).some((c) => c.hash === cBlocked.hash);
const cliHasBlobOff = await kCli.blobs.has(cBlocked.hash);
ok(cliHasClaim && !cliHasBlobOff && bwLink.wantsFromB === 0,
  `sources.peer=false stops peer wants (wants=${bwLink.wantsFromB}, claim=${cliHasClaim}, blob=${cliHasBlobOff})`);

// Re-enable sources.peer = true -> blob arrives!
await kCli.call("pkg.settings", { sources: { peer: true } });
kCli.port._kickNeedHolders();
await kCli.port._runVisit({ pub: kSrv.id.pubHex, sid: "s-a" }, null, 0).catch(() => {});
ok(await waitFor(() => kCli.blobs.has(cBlocked.hash), 4000), "re-enabling sources.peer=true resumes peer blob transfer");

// 8b-2: Real UP cap (96 KB/s) over 256 KB (~2.67s) + non-starvation of facts & media!
const UP_CAP = 96 * 1024;
const BIG_SIZE = 256 * 1024;
await kSrv.call("pkg.settings", { upCapBps: UP_CAP });
const bigUp = new Uint8Array(BIG_SIZE);
for (let i = 0; i < bigUp.length; i++) bigUp[i] = i & 0xff;
const cUp = await kSrv.db.write(["hub", "up-cap-blob"], bigUp, { kind: "file", size: BIG_SIZE });
await kCli.port.need(["hub", "up-cap-blob"]);
const tUp0 = performance.now();
const upVisit = kCli.port._runVisit({ pub: kSrv.id.pubHex, sid: "s-a" }, null, 0).catch(() => {});

// While big blob is throttled (~2.6s), verify signed fact AND av media frame are NEVER starved!
await new Promise((r) => setTimeout(r, 300));
let mediaGotAt = 0;
const offAv = kCli.frames.on("av", () => { mediaGotAt = performance.now(); });
const tFact0 = performance.now();
const cFact = await kSrv.db.writeJSON(["hub", "fast-fact"], { urgent: 1 });
kSrv.p2p.byPub.get(kCli.id.pubHex).send({ t: "av.ping", seq: 1 });
const factFast = await waitFor(async () => (await kCli.ledger.at(["hub", "fast-fact"])).some((c) => c.hash === cFact.hash), 1000);
const factMs = performance.now() - tFact0;
const mediaMs = mediaGotAt ? (mediaGotAt - tFact0) : 9999;
offAv();

const upGot = await waitFor(() => kCli.blobs.has(cUp.hash), 8000);
const upElapsedSec = (performance.now() - tUp0) / 1000;
const upMeasured = BIG_SIZE / upElapsedSec;
const upErrPct = Math.abs(upMeasured - UP_CAP) / UP_CAP;
await upVisit;
const srvStats = kSrv.port.transferStats();
console.log(`upCap=${UP_CAP} measured=${Math.round(upMeasured)}B/s (${(upErrPct * 100).toFixed(1)}% diff, ${upElapsedSec.toFixed(2)}s) fact=${factMs.toFixed(0)}ms media=${mediaMs.toFixed(0)}ms`);
ok(upGot && upErrPct <= 0.15 && srvStats.upTotal >= BIG_SIZE && srvStats.upBps > 0,
  `upCapBps enforced within 15% (${Math.round(upMeasured)} vs ${UP_CAP} B/s, ${(upErrPct * 100).toFixed(1)}%)`);
ok(factFast && factMs < 500 && mediaMs < 300,
  `signed facts (${factMs.toFixed(0)}ms) and live av media (${mediaMs.toFixed(0)}ms) never starved by cap`);

// 8b-3: Real DOWN cap (96 KB/s) over 256 KB (~2.67s)!
await kSrv.call("pkg.settings", { upCapBps: 0 });
const DOWN_CAP = 96 * 1024;
await kCli.call("pkg.settings", { downCapBps: DOWN_CAP });
const bigDown = new Uint8Array(BIG_SIZE);
for (let i = 0; i < bigDown.length; i++) bigDown[i] = (i * 3) & 0xff;
const cDown = await kSrv.db.write(["hub", "down-cap-blob"], bigDown, { kind: "file", size: BIG_SIZE });
await kCli.port.need(["hub", "down-cap-blob"]);
const tDown0 = performance.now();
const downVisit = kCli.port._runVisit({ pub: kSrv.id.pubHex, sid: "s-a" }, null, 0).catch(() => {});
const downGot = await waitFor(() => kCli.blobs.has(cDown.hash), 8000);
const downElapsedSec = (performance.now() - tDown0) / 1000;
const downMeasured = BIG_SIZE / downElapsedSec;
const downErrPct = Math.abs(downMeasured - DOWN_CAP) / DOWN_CAP;
await downVisit;
const cliStats = kCli.port.transferStats();
console.log(`downCap=${DOWN_CAP} measured=${Math.round(downMeasured)}B/s (${(downErrPct * 100).toFixed(1)}% diff, ${downElapsedSec.toFixed(2)}s)`);
ok(downGot && downErrPct <= 0.15 && cliStats.downTotal >= BIG_SIZE && cliStats.downBps > 0,
  `downCapBps enforced within 15% (${Math.round(downMeasured)} vs ${DOWN_CAP} B/s, ${(downErrPct * 100).toFixed(1)}%)`);
bwLink.drop();

// ============================================================================================
// 9. HOST RULES: app reads own row only; cannot back/unback; acting on others / settings asks person
// ============================================================================================
const guestA = { path: appA, key: "hub/alpha", name: "Alpha" };
const ownRow = await LT.Gate.exec(me, guestA, "call", ["pkg.status", { path: appA }]).catch(() => null);
ok(ownRow && ownRow.items && ownRow.items.length === 1 && ownRow.items[0].id === "hub/alpha",
  "sandboxed app may read its own pkg.status row");

const spyOther = await LT.Gate.exec(me, guestA, "call", ["pkg.status", { path: appB }]).then(() => "allowed", () => "refused");
ok(spyOther === "refused", "sandboxed app cannot read another app's pkg.status row");

const appBack = await LT.Gate.exec(me, guestA, "call", ["pkg.act", { path: appA, action: "back", hash: aV1.claim.hash }]).then(() => "allowed", () => "refused");
const appUnback = await LT.Gate.exec(me, guestA, "call", ["pkg.act", { path: appA, action: "unback" }]).then(() => "allowed", () => "refused");
ok(appBack === "refused" && appUnback === "refused", "no sandboxed app may back or unback in my name");

const origConfirm = LT.ui.confirm;
let askedCount = 0;
LT.ui.confirm = async () => { askedCount++; return false; };
const actOther = await LT.Gate.exec(me, guestA, "call", ["pkg.act", { path: appB, action: "remove" }]).then(() => "allowed", () => "refused");
const chgSet = await LT.Gate.exec(me, guestA, "call", ["pkg.settings", { maxConcurrent: 8 }]).then(() => "allowed", () => "refused");
LT.ui.confirm = origConfirm;
ok(actOther === "refused" && chgSet === "refused" && askedCount === 2,
  "sandboxed app acting on another app or changing settings goes through person confirm");

// ============================================================================================
// 10. SCALE: 5,000 programs paged & filtered cheaply
// ============================================================================================
const kScale = await bootNode("pkg-5k");
const dummyHash = await kScale.blobs.put(U.utf8("/* app */"));
const dummyMeta = await kScale.blobs.putJSON({ kind: "app", name: "App", version: "1.0", size: 9 });
// Seed 5,000 signed claims under /hub/p0000 .. /hub/p4999 directly in ledger
const tSeed = Date.now();
for (let i = 0; i < 5000; i++) {
  const name = "p" + String(i).padStart(4, "0");
  await kScale.ledger.tree.set(["hub", name, "~" + kScale.id.pubHex], {
    path: "hub\n" + name, pub: kScale.id.pubHex, hash: dummyHash, meta: dummyMeta, ts: tSeed + i, sig: "0".repeat(128),
  });
}
const t0 = performance.now();
const page1 = await kScale.call("pkg.status", { limit: 50, sort: "name" }).catch(() => null);
const dt1 = performance.now() - t0;
const page2 = page1 && page1.next ? await kScale.call("pkg.status", { limit: 50, sort: "name", after: page1.next }).catch(() => null) : null;
const qHit = await kScale.call("pkg.status", { q: "p4242", limit: 10 }).catch(() => null);
console.log(`scale 5000 programs: page1=${dt1.toFixed(1)}ms total=${page1 && page1.total}`);
ok(page1 && page1.total >= 5000 && page1.items.length === 50 && page1.next
  && page2 && page2.items.length === 50 && page2.items[0].id !== page1.items[0].id
  && qHit && qHit.items.length === 1 && qHit.items[0].id === "hub/p4242" && dt1 < 2000,
  "5,000 programs page, cursor, and search cleanly and cheaply");

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
