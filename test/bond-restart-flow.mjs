// node test/bond-restart-flow.mjs — deterministic regression for bond flow-record loss across
// mid-settlement restart (hot lane saved before onIncomingSettled/recordFlow) and hotHist merge.
import { readFileSync } from "fs";
import { webcrypto } from "crypto";

globalThis.window = globalThis;
globalThis.localStorage = { _d: new Map(), getItem(k) { return this._d.get(k) ?? null; }, setItem(k, v) { this._d.set(k, String(v)); }, removeItem(k) { this._d.delete(k); } };
if (!globalThis.crypto) globalThis.crypto = webcrypto;
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(new URL("../" + f, import.meta.url), "utf8"));

const { LT } = globalThis, B = LT.Bond;
const sleep = (ms) => new Promise((f) => setTimeout(f, ms));
let pass = 0, fail = 0, shift = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const now = () => Date.now() + shift;
LT.U.now = now;
const OPTS = { now, directLockMs: 2500, lockBaseMs: 4000, lockStepMs: 1500, lockMinMs: 400 };

async function boot(id, core) {
  const k = await LT.Kernel.boot(id, core);
  k.port.stop(); try { k.p2p.signal.close(); } catch {} clearInterval(k._gcTimer);
  k._bondOpts = OPTS;
  k._bondConfirm = async () => true;
  await k.call("bond.word", { sign: true });
  k.reach = async (pub) => { const p = k.p2p.byPub.get(String(pub).toLowerCase()); return p && p.authed ? p : null; };
  return k;
}

function link(a, b) {
  let open = true;
  const side = (from, to, back) => ({ pub: to.id.pubHex, traceid: to.id.traceid, authed: true, send: (h, p) => {
    if (!open) return false;
    const copy = JSON.parse(JSON.stringify(h));
    setTimeout(() => { if (open) to.p2p.onFrame(back(), copy, p); }, 0);
    return true;
  } });
  const ab = side(a, b, () => ba), ba = side(b, a, () => ab);
  a.p2p.byPub.set(b.id.pubHex, ab); b.p2p.byPub.set(a.id.pubHex, ba);
  const wake = () => { a.p2p.onPeer(ab); b.p2p.onPeer(ba); };
  wake();
  return { wake, cut() { open = false; ab.authed = ba.authed = false; if (a.p2p.byPub.get(b.id.pubHex) === ab) a.p2p.byPub.delete(b.id.pubHex); if (b.p2p.byPub.get(a.id.pubHex) === ba) b.p2p.byPub.delete(a.id.pubHex); } };
}

const a = await boot(await LT.deriveIdentity(["brf-a", "brf-a", "brf-a"], "brf-a@x"));
let b = await boot(await LT.deriveIdentity(["brf-b", "brf-b", "brf-b"], "brf-b@x"));
await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
let lk = link(a, b);
for (let d = 1; d <= 10; d++) {
  for (let t = 0; t < 150; t++) {
    const ba = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
    const bb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
    if (ba && bb && ba.n >= d && bb.n >= d) break;
    await sleep(10);
  }
  shift += 86400000; lk.wake();
}
await sleep(150);

// Case 1: Receiver closes immediately after saveLane persists local["bond","hot"] (settled done:[h])
// and BEFORE onIncomingSettled/recordFlow runs. Rebooted instance must reconcile the flow and keep
// books and flows identical even while the old closed instance is still unwinding.
{
  const oldB = b, bId = oldB.id;
  const netBefore = (await oldB.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex).net;
  const seenBefore = new Set((await oldB.call("bond.view")).flows.map((f) => f.dir + f.id));
  const eB0 = B._state(oldB).edges.get(a.id.pubHex);
  const outBefore = new Map(Object.entries(eB0.lanes).filter(([, l]) => l && l.by === a.id.pubHex).map(([ln, l]) => [ln, BigInt(l.body.out)]));
  const origSet = oldB.local.set.bind(oldB.local);
  let crashed = false, rebootDone = null;
  oldB.local.set = async (key, val) => {
    const out = await origSet(key, val);
    if (!crashed && Array.isArray(key) && key[0] === "bond" && key[1] === "hot" && val && val.by === a.id.pubHex && val.body && BigInt(val.body.out) > (outBefore.get(val.lane) || 0n)) {
      crashed = true;
      lk.cut();
      B.close(oldB);
      oldB.local.set = origSet;
      rebootDone = (async () => {
        b = await boot(bId, { ledger: oldB.ledger, blobs: oldB.blobs, local: oldB.local, trust: oldB.trust, db: oldB.db });
        lk = link(a, b);
      })();
      return new Promise(() => {}); // old process halted right after persisting hot lane, before onIncomingSettled
    }
    return out;
  };
  const r = await a.call("bond.send", { to: bId.pubHex, amt: 123456 });
  if (rebootDone) await rebootDone;
  await sleep(250);
  const view = await b.call("bond.view");
  const netAfter = view.bonds.find((x) => x.pub === a.id.pubHex).net;
  const newIn = view.flows.filter((f) => f.dir === "in" && f.state === "done" && !seenBefore.has(f.dir + f.id)).reduce((s, f) => s + f.amt, 0);
  const staleInv = [...B._state(b).invoices.values()].some((v) => v.amt === 123456);
  ok(crashed && r.ok && (netBefore - netAfter) === 123456 && newIn === 123456 && !staleInv,
    `mid-settlement restart reconciles incoming flow (crashed=${crashed}, moved=${netBefore - netAfter}, recorded=${newIn}, staleInv=${staleInv})`);
}

// Case 2: Stale closed instance must NOT overwrite hotHist after rebooted instance has loaded and recorded a new flow.
{
  const oldB = b, bId = oldB.id;
  const origSet = oldB.local.set.bind(oldB.local);
  let releaseOldHotHist = null, oldHotHistBlocked = false;
  oldB.local.set = async (key, val) => {
    if (!oldHotHistBlocked && Array.isArray(key) && key[0] === "bond" && key[1] === "hotHist") {
      oldHotHistBlocked = true;
      await new Promise((res) => { releaseOldHotHist = res; });
    }
    return origSet(key, val);
  };
  const r1 = await a.call("bond.send", { to: bId.pubHex, amt: 111111 });
  for (let t = 0; t < 100 && !oldHotHistBlocked; t++) await sleep(10);
  lk.cut();
  B.close(oldB);
  oldB.local.set = origSet;
  b = await boot(bId, { ledger: oldB.ledger, blobs: oldB.blobs, local: oldB.local, trust: oldB.trust, db: oldB.db });
  lk = link(a, b);
  await sleep(100);
  const r2 = await a.call("bond.send", { to: bId.pubHex, amt: 222222 });
  await sleep(150);
  if (releaseOldHotHist) releaseOldHotHist();
  await sleep(150);
  // Reboot a second time to verify hotHist on disk was NOT clobbered by the delayed old write.
  const midB = b;
  lk.cut();
  B.close(midB);
  b = await boot(bId, { ledger: midB.ledger, blobs: midB.blobs, local: midB.local, trust: midB.trust, db: midB.db });
  lk = link(a, b);
  await sleep(100);
  const amts = new Set((await b.call("bond.view")).flows.filter((f) => f.dir === "in" && f.state === "done").map((f) => f.amt));
  ok(r1.ok && r2.ok && amts.has(111111) && amts.has(222222),
    `delayed closed instance cannot clobber hotHist (r1=${r1.ok}, r2=${r2.ok}, has111111=${amts.has(111111)}, has222222=${amts.has(222222)})`);
}

// Case 3: When ledger history already holds FLOWS_MAX (200) older entries and hotHist holds a newer flow,
// loadAll must sort before trimming so the next recordFlow does not truncate the newer hotHist entry.
{
  const sB = B._state(b), dev = sB.devId;
  const baseTs = now() - 100000;
  const old200 = Array.from({ length: 200 }, (_, i) => ({
    id: "old" + String(i).padStart(4, "0"), ts: baseTs - i * 10, pub: a.id.pubHex, dir: "in", amt: 100, fee: 0, hops: 1, route: [], state: "done",
  }));
  sB.ownFlows = old200.slice();
  sB.histDirty = true;
  await B.flushHistory(b);
  const newestFlow = { id: "hotnew01", ts: now() - 50, pub: a.id.pubHex, dir: "in", amt: 333333, fee: 0, hops: 1, route: [], state: "done" };
  await b.local.set(["bond", "hotHist"], { v: 1, dev, flows: [newestFlow, ...old200.slice(0, 199)], gains: [], series: [], today: sB.ownTodayStats });
  const oldB = b, bId = oldB.id;
  lk.cut();
  B.close(oldB);
  b = await boot(bId, { ledger: oldB.ledger, blobs: oldB.blobs, local: oldB.local, trust: oldB.trust, db: oldB.db });
  lk = link(a, b);
  await sleep(100);
  const r3 = await a.call("bond.send", { to: bId.pubHex, amt: 444444 });
  await sleep(150);
  const ids = new Set((await b.call("bond.view")).flows.map((f) => f.id));
  ok(r3.ok && ids.has("hotnew01"), `hotHist newest flow survives reboot + recordFlow at FLOWS_MAX (r3=${r3.ok}, kept=${ids.has("hotnew01")})`);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
