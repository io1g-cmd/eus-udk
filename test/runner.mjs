// node test/runner.mjs — Runners: shifts on/off/on, jobs priced from where I stand, take/withdraw,
// instant askers, steps with proof, two-way ratings, earnings, demand heat, stacks, trend-ranked roles.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}
/** Hand-carry every claim under a prefix from one node to another, as Port would. */
async function carry(from, to, prefix) {
  const list = [];
  await from.ledger.each(prefix, (c) => { list.push(c); });
  for (const c of list) {
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) await to.blobs.put(b);
    }
    await to.ledger.merge(c);
  }
  await sleep(30);
}
async function sync(a, b) { for (const p of ["market", "profile"]) { await carry(a, b, p); await carry(b, a, p); } await sleep(40); }
const M = (k, m, p) => k.call("market." + m, p);
const HK = {
  central: { lat: 22.2819, lng: 114.1582, label: "Central" },
  admiralty: { lat: 22.2795, lng: 114.1650, label: "Admiralty" },
  wanchai: { lat: 22.2770, lng: 114.1720, label: "Wan Chai" },
  causeway: { lat: 22.2800, lng: 114.1840, label: "Causeway Bay" },
  northpoint: { lat: 22.2910, lng: 114.2000, label: "North Point" },
  tsimshatsui: { lat: 22.2988, lng: 114.1722, label: "Tsim Sha Tsui" },
  tungchung: { lat: 22.2890, lng: 113.9410, label: "Tung Chung" },
};
const SEED = [["make", "Make"], ["carry", "Deliver"], ["ride", "Ride"], ["do", "Errand"], ["fix", "Fix"], ["teach", "Teach"], ["ai", "AI / API"]];
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const ask = (k, o) => M(k, "post", Object.assign({ side: "ask", role: "carry", text: "small box" }, o));
const live = async (k) => (await M(k, "mine")).filter((c) => !c.expired && c.side === "offer");

async function main() {
  const A = await node("asker"), B = await node("bike"), C = await node("cara"), O = await node("onlooker");

  // ---- roles: seeds first, then what I actually do ---------------------------------------------
  const fresh = await B.call("trend.top", { ns: "role", seed: SEED, n: 7 });
  ok(fresh.length === 7 && fresh.every((r) => r.seed) && fresh[0].token === "make", "a fresh runner sees only seeds, in seed order");

  // ---- a shift: on, off, on --------------------------------------------------------------------
  const on1 = await M(B, "duty", { on: true, roles: ["carry", "ride"], title: "Bike", area: Object.assign({ r: 6 }, HK.admiralty), rate: { amt: 6, per: "km", base: 15, min: 25 }, cap: 2 });
  ok(on1.on && on1.offers.carry && on1.offers.ride && on1.since > 0, "on duty: one standing offer per role");
  ok((await live(B)).length === 2, "two offers on the square");
  await sleep(1700);
  const learned = await B.call("trend.top", { ns: "role", seed: SEED, n: 7 });
  ok(learned[0].mine > 0 && !learned[0].seed && ["carry", "ride"].includes(learned[0].token) && ["carry", "ride"].includes(learned[1].token), "picked roles rise above the seeds");
  await sleep(25);
  const off1 = await M(B, "duty", { on: false });
  ok(!off1.on && !Object.keys(off1.offers).length && off1.since === 0, "off duty clears the shift");
  ok(!(await live(B)).length, "off duty withdraws every offer");
  ok((await M(B, "today")).onlineToday >= 20, "time online is kept across the toggle");
  const on2 = await M(B, "duty", { on: true });
  ok(on2.on && on2.offers.carry && on2.offers.carry !== on1.offers.carry && on2.roles.join() === "carry,ride", "on again: fresh offers, same roles");
  ok((await live(B)).length === 2, "no offers leak across toggles");
  await Promise.all([M(B, "duty", { on: false }), M(B, "duty", { on: true }), M(B, "duty", { on: false }), M(B, "duty", { on: true })]);
  const settled = await M(B, "duty", {});
  ok(settled.on && Object.keys(settled.offers).length === 2 && (await live(B)).length === 2, "rapid toggles settle on the last one, nothing doubled");

  // ---- rate card edits ----------------------------------------------------------------------
  const before = (await M(B, "duty", {})).offers.carry;
  const same = await M(B, "duty", { rate: { amt: 6 } });
  ok(same.offers.carry === before, "an unchanged rate card does not re-post");
  const r8 = await M(B, "duty", { rate: { amt: 8 }, rates: { ride: { amt: 3, per: "km", base: 20 } } });
  ok(r8.offers.carry !== before, "a new rate re-posts the offer");
  const offers = await live(B);
  ok(offers.length === 2 && offers.find((c) => c.role === "carry").price.amt === 8 && offers.find((c) => c.role === "ride").price.base === 20, "each role carries its own rate");
  const r6 = await M(B, "duty", { rate: { amt: 6 }, rates: { ride: null } });
  ok(!r6.rates.ride && (await live(B)).find((c) => c.role === "ride").price.amt === 6, "a role rate removed falls back to the default");

  // ---- jobs priced from where I stand ---------------------------------------------------------
  const j1 = await ask(A, { title: "Deliver a parcel", route: { a: HK.wanchai, b: HK.tsimshatsui }, price: { amt: 60 } });
  await carry(A, B, "market");
  const near = await M(B, "jobs", { at: HK.admiralty });
  const h1 = near.find((h) => h.card.key === j1.key);
  ok(h1 && h1.job.pickupKm > 0.3 && h1.job.pickupKm < 2 && h1.job.tripKm > 1 && h1.job.fare > 0 && h1.job.minutes > 5, "a job is priced from my position");
  ok(h1 && h1.offerUntil > Date.now() && !h1.sent, "a fresh job is a timed offer");
  const far = await M(B, "jobs", { at: HK.tungchung });
  const h1f = far.find((h) => h.card.key === j1.key);
  ok(!h1f || h1f.job.pickupKm > 15, "from far away the same job is far");
  await M(B, "here", HK.admiralty);

  // ---- skip and unskip ---------------------------------------------------------------------------
  await M(B, "skip", { key: j1.key });
  ok(!(await M(B, "jobs", {})).some((h) => h.card.key === j1.key), "a skipped job leaves my list");
  await M(B, "skip", { key: j1.key, undo: true });
  ok((await M(B, "jobs", {})).some((h) => h.card.key === j1.key), "unskip brings it back");

  // ---- take, withdraw, take again ----------------------------------------------------------------
  const t1 = await M(B, "take", { key: j1.key });
  ok(t1.price && t1.price.amt === h1.job.fare && t1.role === "carry" && t1.eta > 0 && !t1.at, "take answers at the meter, eta named, no live dot");
  ok((await M(B, "take", { key: j1.key })).key === t1.key, "taking twice is one answer");
  ok((await M(B, "jobs", {})).find((h) => h.card.key === j1.key).sent, "my list shows it sent");
  await carry(B, A, "market");
  ok((await M(A, "get", { key: j1.key })).answers.some((a) => a.id === t1.id), "the asker sees the runner");
  ok(await M(B, "untake", { key: j1.key }), "withdraw before agreement");
  await carry(B, A, "market");
  ok(!(await M(A, "get", { key: j1.key })).answers.some((a) => a.id === t1.id), "the asker sees it gone");
  const t1b = await M(B, "take", { key: j1.key });
  ok(t1b.id !== t1.id, "take again after a withdraw");
  await carry(B, A, "market");

  // ---- the asker agrees: deal, run, steps with proof, two-way rating ----------------------------------
  await M(A, "accept", { re: j1.key, bid: t1b.id });
  await carry(A, B, "market");
  await sleep(50);
  const early = (await M(B, "deals")).find((v) => v.intentKey === j1.key);
  ok(early && early.needCode && !early.codeHash, "the runner knows a hand-off code is owed right at accept, before it travels");
  let codeErr = "";
  try { await M(B, "step", { key: j1.key, step: "delivered", photo: PHOTO }); } catch (e) { codeErr = e.message; }
  ok(/code/.test(codeErr), "a photo alone does not deliver");
  codeErr = "";
  try { await M(B, "step", { key: j1.key, step: "delivered", code: "1234", photo: PHOTO }); } catch (e) { codeErr = e.message; }
  ok(/not reached/.test(codeErr), "nor does a code that cannot be checked yet");
  await sync(A, B);
  let untakeErr = "";
  try { await M(B, "untake", { key: j1.key }); } catch (e) { untakeErr = e.message; }
  ok(/agreed/.test(untakeErr), "an agreed job cannot be withdrawn, only cancelled");
  const run = await M(B, "stops", { at: HK.admiralty });
  ok(run.length === 2 && run[0].kind === "pickup" && run[1].kind === "drop" && run[0].min != null, "the run: pickup then drop, with minutes");
  ok(run[1].at.lat === HK.tsimshatsui.lat || Math.abs(run[1].at.lat - HK.tsimshatsui.lat) < 0.001, "the drop is the ask's end, not my own position");
  ok(!(await M(B, "jobs", {})).some((h) => h.card.key === j1.key), "an agreed job leaves the list");
  const code = (await M(A, "deals")).find((v) => v.intentKey === j1.key).code;
  await M(B, "step", { key: j1.key, step: "underway" });
  for (const [bad, why] of [[undefined, "without the code"], [code === "1111" ? "2222" : "1111", "with a wrong code"]]) {
    codeErr = "";
    try { await M(B, "step", { key: j1.key, step: "delivered", code: bad, photo: PHOTO }); } catch (e) { codeErr = e.message; }
    ok(/code/.test(codeErr), "delivery is refused " + why);
  }
  codeErr = "";
  try { await M(B, "step", { key: j1.key, step: "done", photo: PHOTO }); } catch (e) { codeErr = e.message; }
  ok(/code/.test(codeErr), "and done cannot skip past it");
  await M(B, "step", { key: j1.key, step: "delivered", code, photo: PHOTO });
  ok((await M(B, "deals")).find((v) => v.intentKey === j1.key).step === "delivered", "the right code delivers");
  await sync(A, B);
  const aView = (await M(A, "deals")).find((v) => v.intentKey === j1.key);
  ok(aView.step === "delivered" && aView.photo === PHOTO, "the asker sees delivered with the photo");
  await M(A, "step", { key: j1.key, step: "done" });
  await M(A, "rate", { key: j1.key, rate: 5, text: "fast" });
  await M(B, "rate", { key: j1.key, rate: 4 });
  await sync(A, B);
  for (const k of [A, B]) await carry(k, O, "market");
  await sleep(40);
  ok((await M(O, "reputation", { pub: B.id.pubHex })).avg === 5, "a third node sees the runner's rating");
  ok((await M(O, "reputation", { pub: A.id.pubHex })).avg === 4, "and the asker's, rated back");
  const t = await M(B, "today");
  const paid = (await M(B, "deals")).find((v) => v.intentKey === j1.key).price;
  ok(t.done === 1 && paid >= h1.job.fare && t.earned === paid && t.week === t.earned && t.roles[0].role === "carry" && t.days.length === 7 && t.days[6].done === 1, "earnings: today, week, by role, by day");
  ok(t.rep.n === 1 && t.rep.avg === 5, "my own reputation in the numbers");
  await sleep(1700);
  const after = await B.call("trend.top", { ns: "role", seed: SEED, n: 7 });
  ok(after[0].token === "carry" && after[0].mine > after[1].mine, "the role I work rises to the top");

  // ---- instant askers: the first fitting runner wins, the rest do not -----------------------------------
  const cOn = await M(C, "duty", { on: true, roles: ["carry"], area: Object.assign({ r: 6 }, HK.admiralty), rate: { amt: 6, per: "km", base: 15, min: 25 } });
  ok(cOn.on, "a second runner on duty");
  const j2 = await ask(A, { title: "Deliver keys", route: { a: HK.admiralty, b: HK.causeway }, price: { amt: 80, flex: 0.1 } });
  const rule = await M(A, "instant", { key: j2.key, on: true });
  ok(rule.on && (await M(A, "instant", { key: j2.key })).on, "instant is a local rule on my ask");
  for (const k of [B, C]) await carry(A, k, "market");
  await M(C, "here", HK.admiralty);
  const tb = await M(B, "take", { key: j2.key });
  const tc = await M(C, "take", { key: j2.key });
  await carry(B, A, "market");
  await sleep(150);
  await carry(C, A, "market");
  await sleep(150);
  const aDeals = (await M(A, "deals")).filter((v) => v.intentKey === j2.key);
  ok(aDeals.length === 1 && aDeals[0].bid === tb.id, "instant takes the first runner, once");
  await sync(A, B);
  await sync(A, C);
  ok((await M(B, "deals")).some((v) => v.intentKey === j2.key && v.role === "provider"), "the winner gets the deal without the asker tapping");
  ok(!(await M(C, "deals")).some((v) => v.intentKey === j2.key) && tc.id, "the other runner does not");

  // ---- cancel one, take another ------------------------------------------------------------------------
  await M(B, "step", { key: j2.key, step: "cancelled" });
  ok(!(await M(B, "stops", {})).some((x) => x.deal.intentKey === j2.key), "a cancelled job leaves the run");
  ok((await M(B, "today")).active === 0, "and is not active");
  const j3 = await ask(A, { title: "Deliver flowers", route: { a: HK.wanchai, b: HK.causeway }, price: { amt: 70 } });
  await carry(A, B, "market");
  const t3 = await M(B, "take", { key: j3.key });
  ok(t3 && t3.re && t3.re[2] === j3.id, "after a cancel the runner takes another");

  // ---- stacks: two jobs that share a road --------------------------------------------------------------
  await M(B, "duty", { on: true, cap: 4 });
  const s1 = await ask(A, { title: "Deliver lunch box", route: { a: HK.wanchai, b: HK.northpoint }, price: { amt: 60 } });
  const s2 = await ask(A, { title: "Deliver documents", route: { a: HK.causeway, b: HK.northpoint }, price: { amt: 50 } });
  await carry(A, B, "market");
  const js = await M(B, "jobs", { at: HK.admiralty });
  const stacked = js.find((h) => h.card.key === s1.key);
  ok(stacked && stacked.stack && stacked.stack.key === s2.key && stacked.stack.saveKm > 0, "two jobs along one road are offered as a stack");

  // ---- demand heat and what it teaches ---------------------------------------------------------------
  await ask(A, { role: "tutor", title: "Maths tutor tonight", at: HK.causeway, price: { amt: 200 } });
  await carry(A, B, "market");
  const h = await M(B, "heat", { at: HK.admiralty, km: 10 });
  ok(h.total >= 3 && h.roles.some((r) => r.role === "tutor") && h.spots.length && h.spots[0].n >= 1, "heat counts asks by role and spot");
  await sleep(1700);
  const seen = (await B.call("trend.top", { ns: "role", seed: SEED, n: 20 })).find((r) => r.token === "tutor");
  ok(seen && seen.mine === 0 && seen.seen > 0, "demand seen nearby enters the list, below my own");

  // ---- a free word as a role, then forgotten --------------------------------------------------------------
  const piano = await M(B, "duty", { roles: ["carry", "piano tuning"] });
  ok(piano.roles.includes("piano tuning") && piano.offers["piano tuning"], "any word is a role with its own offer");
  await sleep(1700);
  ok((await B.call("trend.top", { ns: "role", n: 20 })).some((r) => r.token === "piano tuning" && r.mine > 0), "and it is learned as mine");
  await B.call("trend.forget", { ns: "role", token: "piano tuning" });
  ok(!(await B.call("trend.top", { ns: "role", n: 20 })).some((r) => r.token === "piano tuning"), "forgetting removes it from my list");
  ok(!(await M(B, "duty", { roles: ["carry"] })).offers["piano tuning"] && (await live(B)).length === 1, "dropping a role withdraws its offer");

  // ---- follow-me shift re-posts as I move --------------------------------------------------------
  await M(C, "duty", { area: { follow: true, r: 3 } });
  await M(C, "here", HK.tungchung);
  await sleep(8000);
  const moved = (await live(C))[0];
  ok(moved && moved.at && Math.abs(moved.at.lng - HK.tungchung.lng) < 0.01, "a follow-me offer moves with the runner");

  for (const k of [B, C]) await M(k, "duty", { on: false });
  ok(!(await live(B)).length && !(await live(C)).length, "everyone off duty, nothing left standing");

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
