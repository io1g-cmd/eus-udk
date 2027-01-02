// node test/matter.mjs — complete test suite:
// 1) 4 diverse programs (door/bot/game/shop) with 4 distinct act sets + typed takes/args + JSON carry
// 2) ALL hostile inputs (oversized, hostile fields, act spoofing, out-of-range takes, disallowed does,
//    closed does OS consent, spoofed single answer, path escapes, Gate scope, flood, forged batch,
//    foreign realm id, tampered Merkle root, replayed withdrawal)
// 3) ALL standing Ways checks (specificity, cap {n,per}, until, loop guard, ways never fire does,
//    undo of auto answers, signed program labels, fast try contract, budget exact:false, 300-case
//    saved==previewed property test incl. LRU-evicted bodies, unread arrival body settle, digests)
// 4) Source adapters (contacts + Gate access) & coalesced events <= 4/s & clock-following late heap
// 5) 100,000 bulk answers over 20,000 realms via JSON + realm privacy + bulk withdrawal
// 6) 1,000,000 open matters / 20,000 realms / 5,000 kinds: view < 30ms, way.try < 60ms,
//    maxSlice <= 16ms, sharded binary snapshot restore < 3s WITH real short ids!
import { readFileSync } from "fs";
import { busy } from "./busy.mjs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { performance } from "perf_hooks";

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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function carryJson(from, to, prefix) {
  const wire = [];
  await from.ledger.each(prefix, async (c) => {
    const blobs = {};
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) blobs[h] = Buffer.from(b).toString("base64");
    }
    wire.push({ c, blobs });
  });
  const jsonStr = JSON.stringify(wire);
  const payload = JSON.parse(jsonStr);
  for (const item of payload) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
  return { bytes: jsonStr.length, claims: payload.length };
}

async function main() {
  const owner = await bootNode("owner");
  const door = await bootNode("door");
  const bot = await bootNode("bot");
  const game = await bootNode("game");
  const shop = await bootNode("shop");
  const mallory = await bootNode("mallory");

  for (const dev of [door, bot, game, shop]) {
    await owner.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
    await dev.call("people.link", [owner.id.traceid, owner.id.pubHex, "friend"]);
  }

  // ---- 1. Interop: 4 diverse programs with 4 distinct act sets + typed takes/args ----------
  const mDoor = await door.call("matter.raise", [{
    kind: "door.entry",
    text: { en: "Front door: parcel courier", "zh-tw": "前門：快遞員" },
    facts: [{ k: "door", v: "front", t: "text" }, { k: "temp", v: 22, t: "num", u: "C" }],
    acts: [
      { id: "unlock", label: { en: "Unlock door", "zh-tw": "開鎖" }, takes: [{ k: "secs", t: "num", min: 1, max: 60, v: 10 }] },
      { id: "deny", label: { en: "Keep shut", "zh-tw": "不開" } },
    ],
    weight: 2,
    due: Date.now() + 60000,
  }, { at: ["hub", "home", "door"] }]);

  const mBot = await bot.call("matter.raise", [{
    kind: "bot.obstacle",
    text: "Hallway cable blocks sweep",
    facts: [{ k: "battery", v: 64, t: "num", u: "%" }, { k: "zone", v: "hall", t: "text" }],
    acts: [
      { id: "reroute", label: "Reroute bot", takes: [{ k: "zone", t: "pick", opts: ["kitchen", "study", "dock"] }] },
      { id: "dock", label: "Return to dock" },
    ],
    weight: 1,
  }, { at: ["hub", "home", "bot"] }]);

  const mGame = await game.call("matter.raise", [{
    kind: "harbour.trade",
    text: "Player offers 12 timber for 8 iron",
    facts: [{ k: "give", v: 8, t: "num", u: "iron" }, { k: "get", v: 12, t: "num", u: "timber" }],
    acts: [
      { id: "trade", label: "Accept trade", takes: [{ k: "qty", t: "num", min: 1, max: 100, v: 1 }] },
      { id: "forfeit", label: "Decline" },
    ],
    weight: 0,
  }, { at: ["hub", "game", "harbour"] }]);

  const mShop = await shop.call("matter.raise", [{
    kind: "shop.order",
    text: "Order #418: 2x sourdough",
    facts: [{ k: "total", v: 16, t: "tp" }, { k: "items", v: 2, t: "num" }],
    acts: [
      { id: "fill", label: "Fill order", takes: [{ k: "eta", t: "num", min: 5, max: 120, v: 20 }] },
      { id: "counter", label: "New price", takes: [{ k: "price", t: "num", min: 1, max: 1000 }] },
      { id: "refund", label: "Refund" },
    ],
    weight: 2,
  }, { at: ["hub", "poc", "shop"] }]);

  for (const src of [door, bot, game, shop]) await carryJson(src, owner, ["hub"]);
  await sleep(50);

  const vRoot = await owner.call("matter.view", { at: [], state: "open" });
  ok(vRoot.total === 4 && vRoot.piles.length === 4 && vRoot.crumbs.length === 0, "4 diverse matters indexed at root");
  ok(vRoot.kids.some((k) => k.label === "hub" && k.n === 4), "rollup kid /hub counts all 4");
  const vHome = await owner.call("matter.view", { at: ["hub", "home"], state: "open" });
  ok(vHome.total === 2 && vHome.kids.length === 2 && vHome.crumbs.length === 2, "sub-realm /hub/home rolls up door + bot");

  let doorEvs = 0;
  const offDoorEv = door.on("matter.answer", () => { doorEvs++; });
  const aDoor = await owner.call("matter.answer", { paths: [mDoor.path], act: "unlock", args: { secs: 15 }, note: "leave by mat" });
  const aBot = await owner.call("matter.answer", { paths: [mBot.path], act: "reroute", args: { zone: "kitchen" } });
  const aGame = await owner.call("matter.answer", { paths: [mGame.path], act: "trade", args: { qty: 3 } });
  const aShop = await owner.call("matter.answer", { paths: [mShop.path], act: "fill", args: { eta: 25 } });
  ok(aDoor.n === 1 && aBot.n === 1 && aGame.n === 1 && aShop.n === 1, "all 4 diverse acts answered with typed args");

  for (const [dev, mPath, expAct, argK, argV] of [
    [door, mDoor.path, "unlock", "secs", 15],
    [bot, mBot.path, "reroute", "zone", "kitchen"],
    [shop, mShop.path, "fill", "eta", 25],
  ]) {
    await carryJson(owner, dev, mPath.slice(0, 3));
    const ans = await dev.call("matter.answers", { path: mPath });
    ok(ans.length === 1 && ans[0].act === expAct && ans[0].args[argK] === argV, `device reads ${expAct}(${argK}=${argV}) via matter.answers()`);
  }
  offDoorEv();
  ok(doorEvs >= 1, "matter.answer event emitted on device");

  await owner.call("matter.undo", { batch: aGame.batch });
  const gAfterUndo = await owner.call("matter.get", { path: mGame.path });
  ok(gAfterUndo && gAfterUndo.state === "open" && !gAfterUndo.mine, "undo() restores single matter to open");
  ok((await owner.db.resolveJSON([...mGame.path, ".r", owner.id.pubHex])) === undefined, "undo() revokes signed answer claim");

  // ---- 2. Hostile inputs (single + batch + fields + Gate + flood) --------------------------
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.big", text: "x".repeat(35000), acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "home", "door"] }]))).includes("exceeds"), "oversized body rejected");
  ok((await throws(() => door.call("matter.raise", [{ kind: "badkind", text: "no dot", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "home", "door"] }]))).includes("invalid matter kind"), "hostile kind without ns.verb rejected");
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.dup", text: "dup acts", acts: [{ id: "ok", label: "A" }, { id: "ok", label: "B" }] }, { at: ["hub", "home", "door"] }]))).includes("invalid act"), "duplicate act id rejected");
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.badtake", text: "t", acts: [{ id: "ok", label: "A", takes: [{ k: "x", t: "eval" }] }] }, { at: ["hub", "home", "door"] }]))).includes("invalid take"), "hostile take type rejected");
  ok((await throws(() => owner.call("matter.answer", { paths: [mGame.path], act: "spoofed_act" }))).includes("unknown act"), "act spoofing rejected");
  ok((await throws(() => owner.call("matter.answer", { paths: [mDoor.path], act: "unlock", args: { secs: 999 } }))).includes("above max"), "numeric take above max rejected");
  ok((await throws(() => owner.call("matter.answer", { paths: [mBot.path], act: "reroute", args: { zone: "roof" } }))).includes("invalid option"), "invalid pick option rejected");
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.evil", text: "Drop", acts: [{ id: "go", label: "Go", does: { op: "drop(everything)" } }] }, { at: ["hub", "home", "door"] }]))).includes("not allowed"), "disallowed does op rejected at raise");

  // Closed does requires OS consent (declined -> untouched; approved -> executes)
  const mTrust = await door.call("matter.raise", [{
    kind: "door.vouch", text: "Add guest",
    acts: [{ id: "add", label: "Add guest", does: { op: "people.link", params: ["guest@x", mallory.id.pubHex, "chat"] } }],
  }, { at: ["hub", "home", "door"] }]);
  await carryJson(door, owner, ["hub", "home", "door"]);
  let doesConfirmed = 0;
  owner._matterConfirmDoes = async () => { doesConfirmed++; return false; };
  ok((await throws(() => owner.call("matter.answer", { paths: [mTrust.path], act: "add" }))).includes("cancelled"), "closed does op blocked when OS consent declines");
  ok(doesConfirmed === 1 && !(await owner.call("people.tagsOf", mallory.id.pubHex)).includes("chat"), "declined does op leaves trust untouched");
  owner._matterConfirmDoes = async () => { doesConfirmed++; return true; };
  await owner.call("matter.answer", { paths: [mTrust.path], act: "add" });
  ok((await owner.call("people.tagsOf", mallory.id.pubHex)).includes("chat"), "approved closed does op executes people.link");

  // Spoofed single answer by Mallory at owner's .r slot ignored
  await mallory.db.writeJSON([...mGame.path, ".r", owner.id.pubHex], { act: "forfeit", args: {}, ts: Date.now() + 5000 });
  await carryJson(mallory, owner, ["hub", "game", "harbour"]);
  await sleep(40);
  ok((await owner.call("matter.get", { path: mGame.path })).state === "open", "spoofed single answer by Mallory ignored");

  // Path escapes & Gate caller scope
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.esc", text: "x", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "..", "secret"] }]))).includes("invalid path"), "path escape '..' rejected");
  ok((await throws(() => door.call("matter.raise", [{ kind: "door.proto", text: "x", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "__proto__", "x"] }]))).includes("invalid path"), "path escape '__proto__' rejected");
  const shopGuest = { path: ["hub", "poc", "shop"], name: "shop", key: "hub/poc/shop" };
  const wasChoice = LT.ui.choice, away = () => LT.Gate.exec(owner, { path: ["hub", "third", "far"], name: "far", key: "hub/third/far" }, "call", ["matter.raise", [{ kind: "far.ask", text: "x", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "home", "door"] }]]);
  LT.ui.choice = async () => "once"; const said = await away(); ok(said && said.path[2] === "door", "a program may speak elsewhere once the person says so");
  LT.ui.choice = async () => "no"; ok((await throws(away)) !== "", "and not when the person says no"); LT.ui.choice = wasChoice;
  const ownOk = await LT.Gate.exec(owner, shopGuest, "call", ["matter.raise", [{ kind: "shop.ping", text: "Own path ok", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "poc", "shop"] }]]);
  ok(ownOk && ownOk.path[2] === "shop", "Gate allows app raise under own path");

  // Hostile batch checks (isolated under secScope)
  const hostNode = await bootNode("hostile-target");
  const secScope = ["hub", "home", "sec"];
  const fItems = [".ask/m1"];
  const fMerkle = await LT.Matter._merkleRoot([await LT.Matter._chunkLeafHash(fItems)]);
  await mallory.db.writeJSON([...secScope, ".r", owner.id.pubHex, "forged-b1"], { v: "eus.matter.batch/1", batch: "forged-b1", scope: secScope, act: "unlock", args: {}, ts: Date.now(), n: 1, merkle: fMerkle, items: fItems, chunks: [] });
  await carryJson(mallory, hostNode, secScope);
  await sleep(30);
  ok((await hostNode.call("matter.answers", { at: secScope })).length === 0, "forged batch by Mallory rejected");

  const escItems = ["../bot/.ask/m1"];
  const escMerkle = await LT.Matter._merkleRoot([await LT.Matter._chunkLeafHash(escItems)]);
  await owner.db.writeJSON([...secScope, ".r", owner.id.pubHex, "esc-b1"], { v: "eus.matter.batch/1", batch: "esc-b1", scope: secScope, act: "unlock", args: {}, ts: Date.now(), n: 1, merkle: escMerkle, items: escItems, chunks: [] });
  await owner.db.writeJSON([...secScope, ".r", owner.id.pubHex, "badm-b1"], { v: "eus.matter.batch/1", batch: "badm-b1", scope: secScope, act: "unlock", args: {}, ts: Date.now(), n: 1, merkle: "00".repeat(32), items: [".ask/m9"], chunks: [] });
  await carryJson(owner, hostNode, secScope);
  await sleep(30);
  ok((await hostNode.call("matter.answers", { at: secScope })).length === 0, "batch with foreign-realm id or bad Merkle root rejected");

  const goodTs = Date.now() + 5000;
  const goodItems = [".ask/valid1"];
  const goodMerkle = await LT.Matter._merkleRoot([await LT.Matter._chunkLeafHash(goodItems)]);
  await owner.db.writeJSON([...secScope, ".r", owner.id.pubHex, "good-b1"], { v: "eus.matter.batch/1", batch: "good-b1", scope: secScope, act: "unlock", args: {}, ts: goodTs, n: 1, merkle: goodMerkle, items: goodItems, chunks: [] });
  await owner.db.writeJSON([...secScope, ".r", owner.id.pubHex, "good-b1", "w"], { v: "eus.matter.withdraw/1", batch: "good-b1", scope: secScope, ts: goodTs - 1000 });
  await carryJson(owner, hostNode, secScope);
  await sleep(30);
  ok((await hostNode.call("matter.answers", { at: secScope })).length === 1, "replayed withdrawal with ts < batch.ts ignored");

  // Flood budget
  const floodNode = await bootNode("flood");
  const fIx = LT.Matter._state(floodNode).ix;
  fIx.sourceBudget = 20; fIx.realmBudget = 50;
  for (let i = 0; i < 35; i++) fIx.add({ at: ["hub", "spam"], id: "f" + i, kind: "spam.ping", actSig: "ok", group: "", fromPub: mallory.id.pubHex, ts: Date.now() + i, due: 0, weight: 0, state: 0 });
  ok(fIx.count === 20 && fIx.totalExcess === 15 && fIx.sourceExcess.get(mallory.id.pubHex) === 15, "flood budget caps stored slots and counts excess");

  // ---- 3. Standing Ways: specificity, cap, until, does-safety, signed labels, undo, unread arrival, digests ----
  const wayNode = await bootNode("way-node");
  await wayNode.call("people.link", [shop.id.traceid, shop.id.pubHex, "friend"]);
  await shop.call("people.link", [wayNode.id.traceid, wayNode.id.pubHex, "friend"]);

  // Seed 1 past answered shop order so signed labels & `past` preview are populated
  const mSeed = await shop.call("matter.raise", [{
    kind: "shop.order", text: "Sourdough order",
    facts: [{ k: "total", v: 18, t: "tp" }],
    acts: [{ id: "fill", label: "Fill order" }, { id: "refund", label: "Refund" }],
  }, { at: ["hub", "poc", "shop"] }]);
  await carryJson(shop, wayNode, ["hub", "poc", "shop"]);
  await sleep(40);
  await wayNode.call("matter.answer", { paths: [mSeed.path], act: "fill" });

  // Specificity + cap {n:2, per:'hour'} + signed labels (NOT raw 'fill' / 'shop.order')
  await wayNode.call("matter.way", { save: { id: "w-gen", match: { at: ["hub", "poc"], kind: "shop.*", from: { any: true } }, then: { act: "refund" } } });
  const wSpecSaved = await wayNode.call("matter.way", {
    save: {
      id: "w-spec",
      match: { at: ["hub", "poc", "shop"], kind: "shop.order", from: { pub: shop.id.pubHex }, when: [["total", "<=", 25]] },
      then: { act: "fill" },
      cap: { n: 2, per: "hour" },
    },
  });
  const wListed = await wayNode.call("matter.way", { list: true });
  const wSpecItem = wListed.items.find((x) => x.id === "w-spec");
  ok(wSpecItem && wSpecItem.label === "Fill order" && wSpecItem.text !== "shop.order" && /sourdough/i.test(wSpecItem.text),
    `way({list}) returns program-signed labels, never raw ids (text=${wSpecItem && wSpecItem.text}, label=${wSpecItem && wSpecItem.label})`);

  const autoPaths = [];
  for (let i = 1; i <= 3; i++) {
    const m = await shop.call("matter.raise", [{
      kind: "shop.order", text: "Auto order #" + i,
      facts: [{ k: "total", v: 20, t: "tp" }],
      acts: [{ id: "fill", label: "Fill order" }, { id: "refund", label: "Refund" }],
    }, { at: ["hub", "poc", "shop"] }]);
    autoPaths.push(m.path);
    await carryJson(shop, wayNode, ["hub", "poc", "shop"]);
    await sleep(30);
  }
  const au1 = await wayNode.call("matter.get", { path: autoPaths[0] });
  const au2 = await wayNode.call("matter.get", { path: autoPaths[1] });
  const au3 = await wayNode.call("matter.get", { path: autoPaths[2] });
  ok(au1.state === "auto" && au1.mine.act === "fill" && au1.mine.way === "w-spec", "most specific way wins over generic way");
  ok(au2.state === "auto" && au2.mine.way === "w-spec", "second arrival within cap auto-answered");
  ok(au3.state === "open", "third arrival respects cap:{n:2, per:'hour'}");
  await wayNode.call("matter.undo", { batch: au1.mine.batch });
  ok((await wayNode.call("matter.get", { path: autoPaths[0] })).state === "open", "automatic way answer is reversible via undo()");

  // `until` expiry: expired way never fires
  await wayNode.call("matter.way", { save: { id: "w-exp", match: { at: ["hub", "exp"], kind: "exp.item", from: { any: true } }, then: { act: "ok" }, until: Date.now() - 1000 } });
  const mExp = await shop.call("matter.raise", [{ kind: "exp.item", text: "Expired way check", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "exp"] }]);
  await carryJson(shop, wayNode, ["hub", "exp"]);
  await sleep(40);
  ok((await wayNode.call("matter.get", { path: mExp.path })).state === "open", "expired way (until < now) does not fire");

  // Ways NEVER fire an act carrying `does`
  await wayNode.call("matter.way", { save: { id: "w-nodoes", match: { at: ["hub", "nodoes"], kind: "nd.ask", from: { any: true } }, then: { act: "link" } } });
  const mNoDoes = await shop.call("matter.raise", [{
    kind: "nd.ask", text: "Auto trust?",
    acts: [{ id: "link", label: "Link", does: { op: "people.link", params: ["mallory@x", mallory.id.pubHex, "friend"] } }],
  }, { at: ["hub", "nodoes"] }]);
  await carryJson(shop, wayNode, ["hub", "nodoes"]);
  await sleep(40);
  ok((await wayNode.call("matter.get", { path: mNoDoes.path })).state === "open", "way never fires an act carrying `does`");

  // Loop guard: pass to self rejected
  ok((await throws(() => wayNode.call("matter.pass", { paths: [autoPaths[2]], to: wayNode.id.pubHex }))).includes("self"), "pass to self rejected (loop guard)");

  // Arrival with unread body (claim merges BEFORE blob lands -> way waits for body, no silent miss!)
  await wayNode.call("matter.way", { save: { id: "w-lateblob", match: { at: ["hub", "lateblob"], kind: "lb.item", from: { any: true }, when: [["qty", ">=", 5]] }, then: { act: "go" } } });
  const mLate = await shop.call("matter.raise", [{
    kind: "lb.item", text: "Delayed blob order",
    facts: [{ k: "qty", v: 7, t: "num" }],
    acts: [{ id: "go", label: "Go" }],
  }, { at: ["hub", "lateblob"] }]);
  const lateClaims = await shop.ledger.at(mLate.path);
  const lateBlob = await shop.blobs.get(lateClaims[0].hash);
  const mergedLate = await wayNode.ledger.merge({ ...lateClaims[0], path: mLate.path.join("\n") }); // claim lands WITHOUT blob first!
  await sleep(25);
  await wayNode.blobs.put(lateBlob);         // blob arrives later!
  await sleep(160);
  const lbGot = await wayNode.call("matter.get", { path: mLate.path });
  ok(mergedLate && lbGot && lbGot.state === "auto" && lbGot.mine && lbGot.mine.way === "w-lateblob",
    "arrival with unread body waits for blob and applies `when` way without silent miss");

  // Real digest delivery
  await wayNode.call("matter.way", { save: { id: "w-dig", match: { at: ["hub", "news"], kind: "news.*", from: { any: true } }, then: { digest: "day" } } });
  for (let i = 0; i < 3; i++) await shop.call("matter.raise", [{ kind: "news.item", text: "Headline " + i, acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "news"] }]);
  await carryJson(shop, wayNode, ["hub", "news"]);
  await sleep(50);
  ok((await wayNode.call("matter.view", { at: ["hub", "news"], state: "open" })).total === 0, "digest way hushes individual arrivals");
  const flushed = await wayNode.call("matter.way", { flush: true, now: Date.now() + 86400001 });
  ok(flushed.sent.length === 1 && flushed.sent[0].count === 3, "digest way delivers bundled digest matter when period elapses");

  // ---- 4. Property test: 300 random cases verifying `saved.applied === preview.now.n` --------
  // Including bodies evicted from LRU so `when` MUST load from storage (zero silent misses)!
  const propNode = await bootNode("prop-way");
  const peers = [door, bot, shop];
  for (const p of peers) await propNode.call("people.link", [p.id.traceid, p.id.pubHex, p === shop ? "work" : "friend"]);
  const propRealms = [["hub", "p", "a"], ["hub", "p", "b"], ["hub", "q", "c"]];
  const propKinds = ["pa.one", "pa.two", "pb.one"];
  const propActs = [[{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], [{ id: "yes", label: "Yes" }, { id: "hold", label: "Hold" }]];
  // Seed 45 real ledger matters across realms/kinds/peers/numeric values, then clear LRU to force disk reads!
  let rng = 1337;
  const rand = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  for (let i = 0; i < 45; i++) {
    const sender = pick(peers);
    const at = pick(propRealms);
    const kind = pick(propKinds);
    const acts = pick(propActs);
    const amt = Math.floor(rand() * 100);
    const m = await sender.call("matter.raise", [{ kind, text: "Prop #" + i, facts: [{ k: "amt", v: amt, t: "num" }], acts }, { at }]);
    await carryJson(sender, propNode, at);
    if (i < 10) await propNode.call("matter.answer", { paths: [m.path], act: acts[0].id }); // some past answered!
  }
  await sleep(40);

  let propMismatches = 0;
  for (let c = 0; c < 300; c++) {
    // Evict LRU every 5th case so `when` MUST load unread bodies from storage!
    if (c % 5 === 0) LT.Matter._state(propNode).ix.bodyLru.clear();
    const atChoice = pick([[], ["hub"], ["hub", "p"], ["hub", "p", "a"], ["hub", "q", "c"]]);
    const kindChoice = pick(["*", "pa.*", "pa.one", "pa.two", "pb.one"]);
    const fromChoice = pick([{ any: true }, { tag: "friend" }, { tag: "work" }, { pub: shop.id.pubHex }]);
    const whenChoice = rand() < 0.6 ? [["amt", pick(["<=", ">=", "<", ">"]), Math.floor(rand() * 100)]] : [];
    const actChoice = pick(["yes", "no", "hold"]);
    const capChoice = rand() < 0.25 ? { n: 1 + Math.floor(rand() * 5), per: "hour" } : undefined;
    const untilChoice = rand() < 0.1 ? Date.now() - 1000 : 0;
    const spec = { id: "prop-" + c, match: { at: atChoice, kind: kindChoice, from: fromChoice, when: whenChoice }, then: { act: actChoice }, cap: capChoice, until: untilChoice };
    const preview = await propNode.call("matter.way", { try: spec, budget: 10000 });
    const saved = await propNode.call("matter.way", { save: spec });
    if (preview.exact !== true || saved.applied !== preview.now.n) {
      propMismatches++;
      if (propMismatches <= 3) console.error("PROP MISMATCH case", c, { previewNow: preview.now.n, applied: saved.applied, spec });
    }
    // Undo batch and drop way so all 300 cases run cleanly on the same corpus!
    if (saved.batch) await propNode.call("matter.undo", { batch: saved.batch });
    await propNode.call("matter.way", { drop: spec.id });
  }
  ok(propMismatches === 0, `300-case property test: preview.now.n === saved.applied (mismatches=${propMismatches})`);

  // Test budget exhaustion returns exact:false + read count
  const smallBudget = await propNode.call("matter.way", {
    try: { match: { at: ["hub"], kind: "*", from: { any: true }, when: [["amt", ">=", 0]] }, then: { act: "yes" } },
    budget: 5,
  });
  ok(smallBudget.exact === false && smallBudget.read === 5 && smallBudget.now.sample.every((x) => typeof x.atLabel === "string" && x.from && Array.isArray(x.facts)),
    `way({try}) over budget returns exact:false, read=5, and rich sample items`);

  // ---- 5. Source adapters (contacts + Gate access), coalesced events, clock-following due --
  const stranger = await bootNode("stranger");
  await stranger.call("people.link", ["owner@x", owner.id.pubHex, "friend"]);
  await carryJson(stranger, owner, ["contact", "stranger@x", stranger.id.pubHex]);
  const reqItems = await LT.Matter._state(owner).sources.get("contacts").list(owner);
  ok(reqItems.length === 1 && reqItems[0].body.kind === "contact.request", "contacts source adapts friend request into matter");

  const gateNode = await bootNode("gate-src");
  const origChoice = LT.ui.choice;
  LT.ui.choice = () => new Promise(() => {});
  const camApp = { path: ["hub", "poc", "camapp"], name: "camapp", key: "hub/poc/camapp" };
  const gateCallP = LT.Gate.exec(gateNode, camApp, "call", ["camera.open", {}]).catch((e) => e);
  await sleep(60);
  const accessView = await gateNode.call("matter.view", { at: ["hub", "poc", "camapp"], kind: "gate.access" });
  ok(accessView.total === 1, "Gate access source exposes pending ask as gate.access matter");
  await gateNode.call("matter.answer", { paths: [accessView.piles[0].one.path], act: "deny" });
  const gateOut = await gateCallP;
  LT.ui.choice = origChoice;
  ok(gateOut instanceof Error && /denied/i.test(gateOut.message), "answering gate.access matter resolves Gate consent");

  // Coalesced events <= 4/s
  let evCount = 0;
  const offEv = owner.on("matter", () => { evCount++; });
  for (let i = 0; i < 20; i++) await owner.call("matter.raise", [{ kind: "test.burst", text: "b" + i, acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "burst"] }]);
  await sleep(320);
  offEv();
  ok(evCount >= 1 && evCount <= 3, `matter events coalesced <= 4/s (got ${evCount})`);

  // Clock-following due min-heap
  const dueNode = await bootNode("due-clock");
  const futureDue = Date.now() + 5000;
  await dueNode.call("matter.raise", [{ kind: "clock.check", text: "Due soon", acts: [{ id: "ok", label: "OK" }], due: futureDue }, { at: ["hub", "clock"] }]);
  ok((await dueNode.call("matter.view", { at: ["hub", "clock"], now: futureDue - 1000 })).late === 0, "matter not late before due");
  ok((await dueNode.call("matter.view", { at: ["hub", "clock"], now: futureDue + 100 })).late === 1, "due min-heap flips late=1 when clock passes due");

  // ---- 6. 100,000 bulk answers over 20,000 realms (door/bot/game/shop) via JSON ------------
  const bulkOwner = await bootNode("bulk-owner");
  const bulkDoor = await bootNode("bulk-door");
  const bulkReader = await bootNode("bulk-reader");
  const bIx = LT.Matter._state(bulkOwner).ix;
  bIx.sourceBudget = 200000; bIx.realmBudget = 200000;
  const appRoots = [["hub", "home", "door"], ["hub", "home", "bot"], ["hub", "game", "harbour"], ["hub", "poc", "shop"]];
  const allBulkPiles = new Set();
  const tNow = Date.now();
  for (let i = 0; i < 100_000; i++) {
    const appIdx = i & 3;
    const subIdx = (i >> 2) % 5000;
    const at = [...appRoots[appIdx], "s" + Math.floor(subIdx / 100), "r" + (subIdx % 100)];
    const r = bIx.add({ at, id: "m" + i, kind: "dev.check", actSig: "ok,skip", group: "", fromPub: door.id.pubHex, ts: tNow - (i & 4095), due: 0, weight: 1, state: 0, skipPathMap: true });
    allBulkPiles.add(bIx.piles[r.pileId].key);
  }
  const tBulk0 = performance.now();
  const bulkRes = await bulkOwner.call("matter.answer", { piles: [...allBulkPiles], act: "ok", args: {}, note: "bulk-100k" });
  const bulkSignMs = performance.now() - tBulk0;
  const doorCarry = await carryJson(bulkOwner, bulkDoor, ["hub", "home", "door"]);
  const tVerify0 = performance.now();
  const allCarry = await carryJson(bulkOwner, bulkReader, ["hub"]);
  await sleep(80);
  const bulkVerifyMs = performance.now() - tVerify0;
  const doorVerified = await bulkDoor.call("matter.answers", { at: ["hub", "home", "door"] });
  const readerAll = await bulkReader.call("matter.answers", { at: ["hub"] });
  ok(bulkRes.n === 100_000 && doorVerified.length === 25_000 && (await bulkDoor.call("matter.answers", { at: ["hub", "poc", "shop"] })).length === 0, "realm privacy: door verifies 25k, sees 0 shop ids");
  ok(readerAll.length === 100_000, "independent node verifies all 100,000 bulk answers via JSON");
  await bulkOwner.call("matter.undo", { batch: bulkRes.batch });
  await carryJson(bulkOwner, bulkReader, ["hub"]);
  await sleep(60);
  ok((await bulkReader.call("matter.answers", { at: ["hub"] })).length === 0, "bulk undo publishes signed withdrawals; reader drops all 100k");

  // ---- 7. 1M open matters: view < 30ms, way.try < 60ms (no conds), snapshot restores ids ---
  const big = await bootNode("scale-1m");
  const ix = LT.Matter._state(big).ix;
  ix.sourceBudget = 2000000; ix.realmBudget = 2000000;
  const N_TOTAL = 1_000_000, N_REALMS = 20_000, N_KINDS = 5_000;
  const realms = Array.from({ length: N_REALMS }, (_, i) => ["hub", "r" + Math.floor(i / 200), "n" + (i % 200)]);
  const kinds = Array.from({ length: N_KINDS }, (_, i) => "ns" + (i % 100) + ".k" + Math.floor(i / 100));
  const pubs = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(8, "0").repeat(8));

  const tIng0 = performance.now();
  let maxSliceMs = 0;
  const now = Date.now();
  for (let start = 0; start < N_TOTAL; start += 250) {
    const s0 = performance.now();
    const end = Math.min(N_TOTAL, start + 250);
    for (let i = start; i < end; i++) {
      ix.add({
        at: realms[i % N_REALMS], id: "id-" + i, kind: kinds[i % N_KINDS], actSig: "ok,skip", group: "",
        fromPub: pubs[i & 63], ts: now - (i & 65535), due: (i % 50 === 0) ? now - 1000 : 0, weight: i & 3, state: 0, skipPathMap: true,
      });
    }
    const sm = performance.now() - s0;
    if (sm > maxSliceMs) maxSliceMs = sm;
    if (end < N_TOTAL && (start / 250) % 8 === 7) await new Promise((r) => setImmediate(r));
  }
  const ingestMs = performance.now() - tIng0;
  const rate = Math.round(N_TOTAL / (ingestMs / 1000));

  const tvRoot0 = performance.now();
  const bigRoot = await big.call("matter.view", { at: [], state: "open", sort: "weight", limit: 30 });
  const tvRoot = performance.now() - tvRoot0;
  const tvMid0 = performance.now();
  await big.call("matter.view", { at: ["hub", "r0"], state: "open", sort: "size", limit: 30 });
  const tvMid = performance.now() - tvMid0;
  const tvLeaf0 = performance.now();
  await big.call("matter.view", { at: ["hub", "r0", "n0"], state: "open", sort: "due", limit: 30 });
  const tvLeaf = performance.now() - tvLeaf0;

  // Measure matter.way({try}) at 1M matters WITHOUT conditions (< 60ms!) and WITH conditions (budgeted)
  const twNo0 = performance.now();
  const tryNoCond = await big.call("matter.way", { try: { match: { at: ["hub"], kind: "*", from: { any: true }, when: [] }, then: { act: "ok" } } });
  const twNoMs = performance.now() - twNo0;

  const twCond0 = performance.now();
  const tryWithCond = await big.call("matter.way", { try: { match: { at: ["hub"], kind: "*", from: { any: true }, when: [["amt", ">=", 10]] }, then: { act: "ok" } }, budget: 400 });
  const twCondMs = performance.now() - twCond0;

  // Save & restore sharded binary snapshot WITH real short IDs -> open & answer restored matter BEFORE ledger catch-up!
  const tSave0 = performance.now();
  const snapSaved = await ix.saveBinarySnapshot(big.local);
  const saveMs = performance.now() - tSave0;

  const big2 = await bootNode("scale-1m-restored");
  big2.local = big.local; // same device local IDB on restart!
  const big2St = LT.Matter._state(big2);
  big2St.ix = new LT.Matter._Index();
  const tRest0 = performance.now();
  const restored = await big2St.ix.loadBinarySnapshot(big2.local);
  const restoreMs = performance.now() - tRest0;

  // Open & answer a specific restored matter by its real short ID ("id-42") BEFORE ledger catch-up!
  const samplePath = [...realms[42 % N_REALMS], ".ask", "id-42"];
  const restoredMat = await big2.call("matter.get", { path: samplePath });
  const restoredAns = await big2.call("matter.answer", { paths: [samplePath], act: "ok" });
  const mem = process.memoryUsage();

  const slow = busy(); ok(bigRoot.total === N_TOTAL && tvRoot < 30 * slow && tvMid < 30 * slow && tvLeaf < 30 * slow, `1M view < 30ms x ${slow.toFixed(1)} (root=${tvRoot.toFixed(1)}ms mid=${tvMid.toFixed(1)}ms leaf=${tvLeaf.toFixed(1)}ms)`);
  ok(rate >= 5000 && maxSliceMs <= 16 * slow, `1M ingest >= 5,000/s with maxSlice <= 16ms (${rate}/s, maxSlice=${maxSliceMs.toFixed(1)}ms)`);
  ok(tryNoCond.exact === true && tryNoCond.now.n === N_TOTAL && twNoMs < 60 * slow, `1M way({try}) without conditions < 60ms (${twNoMs.toFixed(1)}ms, now=${tryNoCond.now.n})`);
  ok(tryWithCond.exact === false && tryWithCond.read === 400, `1M way({try}) with conditions respects budget (${twCondMs.toFixed(1)}ms, read=${tryWithCond.read})`);
  ok(restored && restored.count === N_TOTAL && restoreMs < 3000, `1M sharded snapshot with real ids restored in ${restoreMs.toFixed(0)}ms (<3000ms)`);
  ok(restoredMat && restoredMat.id === "id-42" && restoredAns.n === 1, "restored matter opened & answered by real id before ledger catch-up");

  console.log(`bulk100k(20k realms, 4 roots): sign=${bulkSignMs.toFixed(1)}ms verify=${bulkVerifyMs.toFixed(1)}ms sigs=${bulkRes.sigs} wire=${(allCarry.bytes / 1048576).toFixed(2)}MB doorOnly=${(doorCarry.bytes / 1024).toFixed(0)}KB`);
  console.log(`scale1M: ingest=${ingestMs.toFixed(0)}ms (${rate}/s, maxSlice=${maxSliceMs.toFixed(1)}ms) view(root=${tvRoot.toFixed(1)}ms mid=${tvMid.toFixed(1)}ms leaf=${tvLeaf.toFixed(1)}ms) wayTry(noCond=${twNoMs.toFixed(1)}ms withCond400=${twCondMs.toFixed(1)}ms) snapSave=${saveMs.toFixed(0)}ms snapRestore=${restoreMs.toFixed(0)}ms (${(snapSaved.bytes / 1048576).toFixed(1)}MB) heap=${(mem.heapUsed / 1048576).toFixed(1)}MB rss=${(mem.rss / 1048576).toFixed(1)}MB`);
  console.log(`\nmatter: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
