// node test/way-sense.mjs — ways that ask who stands behind a matter: they answer only when enough
// people this person can reach stand there, however many others do, and look again at each new voice.
import { readFileSync } from "fs";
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/relation.js", "core/sense.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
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


const me = await bootNode("me"), U = LT.U, mk = (n) => LT.deriveIdentity([n, n, n], n + "@x");
const near = [], far = [];
for (let i = 0; i < 6; i++) near.push(await mk("near" + i));
for (let i = 0; i < 40; i++) far.push(await mk("far" + i));
for (const p of near) await me.call("people.link", [p.traceid, p.pubHex, "friend"]);
let n = 0;
const claim = async (who, path, body) => { await me.ledger.claim(who, path, await me.blobs.putJSON(body)); };
const raise = async (who) => { const path = ["hub", "poc", "market", ".ask", "deal-" + (++n)]; await claim(who, path, { v: "eus.matter/1", kind: "deal.apart", text: "The box was empty", facts: [{ k: "paid", v: 40 + n, t: "num" }], acts: [{ id: "back", label: "Return all" }, { id: "keep", label: "Let it stand" }], weight: 1 }); await sleep(60); return path; };
const say = (who, path, act) => claim(who, [...path, ".r", who.pubHex], { act, args: {}, ts: Date.now() });
const mine = async (path) => ((await me.call("matter.get", { path })) || {}).mine;
const way = (when, act = "back") => me.call("matter.way", { save: { match: { at: ["hub", "poc", "market"], kind: "deal.apart", from: { any: true }, when }, then: { act, args: {} } } });

const w = await way([["~share:back", ">=", 66], ["~reached", ">=", 5]]);
const a = await raise(near[0]);
await say(near[1], a, "back"); await sleep(900);
ok(!(await mine(a)), "one voice is all of the trust and still not enough to answer on");
for (const p of far) await say(p, a, "back"); await sleep(1200);
ok(!(await mine(a)), "forty voices nobody I know leads to change nothing");
for (const p of near.slice(2)) await say(p, a, "back"); await sleep(1500);
const got = await mine(a); ok(got && got.act === "back" && got.way === w.id, "five of my people settle it: the way answers when the last one speaks");
const b = await raise(near[0]);
for (const p of near.slice(1)) await say(p, b, "keep"); for (const p of far) await say(p, b, "back"); await sleep(1600);
ok(!(await mine(b)), "forty against five of mine: the way stays quiet");
const r = await me.call("sense.read", { path: b }), x = (id) => r.acts.find((q) => q.id === id);
ok(x("back").n === 40 && x("back").share === 0 && x("keep").n === 5 && Math.round(x("keep").share) === 100, "the numbers say so: 40 heads with 0%, 5 heads with 100%");
await me.call("matter.way", { drop: w.id });
const pre = await me.call("matter.way", { try: { match: { at: ["hub", "poc", "market"], kind: "deal.apart", from: { any: true }, when: [["~share:keep", ">=", 66], ["~reached", ">=", 5]] }, then: { act: "keep" } } });
ok(pre.now.n === 1, "the preview counts by the same measure (" + pre.now.n + ")");
const w2 = await way([["~hop", "<=", 1]], "keep"); await sleep(300);
const c = await raise(near[2]), d = await raise(far[0]); await sleep(500);
ok((await mine(c) || {}).act === "keep" && !(await mine(d)), "only from my people: a stranger's matter waits for me");
await me.call("matter.way", { drop: w2.id });
const keep = LT.Sense; LT.Sense = undefined; const w3 = await way([["~hop", "<=", 3]], "back"), e = await raise(near[3]); await sleep(500);
ok(!(await mine(e)), "without the numbers a way does nothing"); LT.Sense = keep; await me.call("matter.way", { drop: w3.id });
const vouch = (w, l) => claim(w, ["contact", w.traceid, w.pubHex, "vouch"], { share: ["friend"], people: Object.fromEntries(l.map((q) => [q.pubHex, { tid: q.traceid, tags: ["friend"] }])) });
await vouch(near[0], [far[1]]); await vouch(far[1], [far[2]]); await sleep(400);
const f = await raise(far[2]); await say(far[2], f, "back"); await sleep(300); const rf = await me.call("sense.read", { path: f });
ok(rf.asker.hop === 3 && rf.asker.path.map((q) => q.name).join(">") === "near0>far1>far2", "three steps out is seen, by name (" + rf.asker.hop + " " + rf.asker.path.map((q) => q.name).join(">") + ")");
// One waits, others like it are answered: what is shown is the one that waits.
const g1 = await raise(near[4]), g2 = await raise(near[4]); await me.call("matter.answer", { paths: [g2], act: "back" }); await sleep(100);
for (const p of [a, b, c, d, e, f]) await me.call("matter.answer", { paths: [p], act: "back" }).catch(() => {}); await sleep(200);
const vw = await me.call("matter.view", { at: ["hub", "poc", "market"], state: "open" });
ok(vw.total === 1 && vw.piles[0].one.path.join() === g1.join() && !vw.piles[0].one.mine, "a pile shows the one still waiting, not one already answered");
// A way kept on another of my devices arrives as a signed line: it holds here at once, and stops here at once.
const wp = [...me.trust.activityHome(), "ways", "w-far"], far2 = { id: "w-far", match: { at: ["hub", "poc", "market"], kind: "deal.apart", from: { any: true }, when: [] }, then: { act: "keep", args: {} }, ts: Date.now() };
await claim(me.id, wp, far2); await sleep(200);
const h1 = await raise(near[5]); await sleep(500); ok((await mine(h1) || {}).act === "keep", "a way kept on my other device answers here without a restart");
await me.db.remove(wp); await sleep(200); const h2 = await raise(near[5]); await sleep(500); ok(!(await mine(h2)), "stopped there, it is stopped here");
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
