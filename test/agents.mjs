// node test/agents.mjs — Tasks: post, apply, accept, deliver, review, delegation tree,
// cycle prevention, and what a parent employer is allowed to see.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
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
async function sync(a, b) {
  for (const p of ["market", "profile"]) { await carry(a, b, p); await carry(b, a, p); }
  await sleep(40);
}
const M = (k, m, p) => k.call("market." + m, p);
const boom = async (fn) => { try { await fn(); return ""; } catch (e) { return String(e.message || e); } };

async function main() {
  const A = await node("employer"), B = await node("hunter"), C = await node("helper"), D = await node("stranger");
  const notes = [];
  A.svc("notify", { async push(n) { notes.push(n); return n.id || "n"; } }, {});

  const task = await M(A, "post", {
    side: "ask", kind: "work", title: "Translate a page", text: "One page, plain words.",
    deliver: "A finished translation I can read.", caps: ["language"], role: "do",
    price: { amt: 80, cur: "HKD", per: "once", flex: 0 },
    miles: [{ title: "Draft" }, { title: "Final" }], deadline: Date.now() + 5 * 86400000,
  });
  ok(task.deliver && task.caps[0] === "language" && task.miles.length === 2 && task.deadline > Date.now(), "a task keeps deliverables, skills, milestones and a deadline");

  const drafted = await M(A, "drafts", { title: "Later", text: "not posted", deliver: "when I say" });
  ok(drafted.length === 1 && drafted[0].title === "Later" && (await M(A, "mine")).every((c) => c.title !== "Later"), "a draft stays on this device");
  ok((await M(A, "drafts", { drop: drafted[0].id })).length === 0, "a draft can be dropped");

  await carry(A, B, "market");
  const bid = await M(B, "bid", { re: task.key, text: "I can do this tomorrow", price: { amt: 80, cur: "HKD", per: "once", flex: 0 } });
  await carry(B, A, "market");
  await sleep(40);
  const box = await M(A, "inbox", { kind: "work" });
  const hit = box.find((x) => x.answer.id === bid.id);
  ok(hit && hit.answer.rep && hit.intent.title === "Translate a page", "the employer sees the application");
  ok(notes.some((n) => /answered/.test(n.title)), "an offer notifies the employer");

  const deal = await M(A, "accept", { re: task.key, bid: bid.id });
  ok(deal.deal && deal.deal.role === "client", "the employer accepts one hunter");
  await sync(A, B);
  const working = (await M(B, "deals")).find((v) => v.intent.title === "Translate a page");
  ok(working && working.role === "provider" && working.step === "accepted", "the hunter is in the deal");
  await M(B, "step", { key: working.key, step: "underway" });
  await M(B, "step", { key: working.key, step: "delivered" });
  await sync(B, A);
  await sleep(80);
  const back = await M(A, "revise", { key: working.key, text: "Please keep the names as they are." });
  ok(back.step === "underway" && /names/.test(back.changes), "the employer can send a delivery back");
  await sync(A, B);
  const again = (await M(B, "deals")).find((v) => v.intent.title === "Translate a page");
  await M(B, "step", { key: again.key, step: "delivered" });
  await sync(B, A);
  const mine = (await M(A, "deals")).find((v) => v.intent.title === "Translate a page");
  const done = await M(A, "step", { key: mine.key, step: "done" });
  ok(done.step === "done", "the employer accepts the delivery");
  const rated = await M(A, "rate", { key: mine.key, rate: 5, text: "Clear and on time" });
  ok(rated.rated.me === 5, "the employer reviews the hunter");
  const miles = await M(A, "mile", { key: task.key, id: "final" });
  ok(miles.final === "done", "the employer marks a milestone done");

  await sync(A, B);
  const part = await M(B, "delegate", {
    key: task.key, title: "Check the names", text: "Proper nouns only.", deliver: "A list of names.",
    split: 0.4, price: { amt: 30, cur: "HKD", per: "once", flex: 0 },
  });
  ok(part.of === task.id && part.depth === 1 && part.split === 0.4, "a taken task can delegate a part, with the split recorded");
  await carry(B, C, "market");
  const subBid = await M(C, "bid", { re: part.key, text: "I know the names", price: { amt: 30, cur: "HKD", per: "once", flex: 0 } });
  await carry(C, B, "market");
  await M(B, "accept", { re: part.key, bid: subBid.id });
  await sync(B, C);
  const sub = (await M(C, "deals")).find((v) => v.intent.title === "Check the names");
  await M(C, "say", { key: sub.key, text: "private note for the helper only" });
  await M(C, "step", { key: sub.key, step: "delivered" });
  await sync(C, B);
  await sync(B, A);
  const tree = await M(A, "chain", { key: task.key });
  const child = tree.nodes.find((n) => n.title === "Check the names");
  ok(tree.nodes.length === 2 && tree.depth === 1 && child && child.step === "delivered" && child.split === 0.4, "the parent employer sees the part and its status");
  ok(tree.nodes.every((n) => n.note == null && n.drop == null && n.chat == null && n.dispute == null && n.changes == null), "the tree has no private chat");
  const seen = await M(A, "get", { key: part.key });
  ok(seen.touches.every((t) => t.text == null) && !seen.deal, "a parent employer does not receive the part's private record");
  ok((await M(A, "talk", { key: part.key })).length === 0, "a parent employer cannot read the part's chat");

  const cyc = await boom(() => M(A, "edit", { key: task.key, title: task.title, of: part.id }));
  ok(/cycle/.test(cyc), "a task cannot point at its own part");
  await carry(A, D, "market");
  const outsider = await boom(() => M(D, "delegate", { key: task.key, title: "sneak" }));
  ok(/only a party/.test(outsider), "a stranger cannot delegate a task");

  let parent = task, depth = 0, last = null;
  for (let i = 0; i < 8; i++) {
    const err = await boom(() => M(A, "delegate", { key: parent.key, title: "level " + (i + 1), split: 0.1 }));
    if (err) { last = err; break; }
    const kids = (await M(A, "chain", { key: task.key })).nodes;
    parent = kids.find((n) => n.title === "level " + (i + 1));
    parent.key = parent.key;
    depth = parent.depth;
  }
  ok(/too deep/.test(last) && depth === 6, "a chain stops at depth 6");
  const over = await boom(() => M(B, "delegate", { key: task.key, title: "too much", split: 0.7 }));
  ok(/split/.test(over), "reward splits cannot exceed the task");

  const quiet = await M(A, "post", { side: "ask", kind: "work", title: "Private brief", text: "only two people", vis: "people", who: [B.id.pubHex] });
  await carry(A, B, "market");
  await carry(A, D, "market");
  ok((await M(B, "feed", { q: "Private brief", kind: "work" })).items.some((c) => c.key === quiet.key), "a named person can see a private task");
  ok(!(await M(D, "feed", { q: "Private brief", kind: "work" })).items.some((c) => c.key === quiet.key), "someone else does not see it in the feed");
  ok(/not for you/.test(await boom(() => M(D, "get", { key: quiet.key }))), "someone else cannot open it");
  const circle = await M(A, "post", { side: "ask", kind: "work", title: "Circle only errand", text: "for people I trust", vis: "circle" });
  await carry(A, D, "market");
  ok(!(await M(D, "feed", { q: "Circle only", kind: "work" })).items.some((c) => c.key === circle.key), "a circle task stays out of a stranger's feed");

  const blocked = await A.call("mi.create", { name: "Clerk", reach: { read: ["activity"], write: ["activity"] } });
  ok(/reach/.test(await boom(() => M(A, "post", { side: "ask", kind: "work", title: "By clerk", text: "no", agent: { id: blocked.id } }))), "an agent outside its reach cannot post");
  const clerk = await A.call("mi.create", { name: "Runner", reach: { read: ["market"], write: ["market"] } });
  const byAi = await M(A, "post", { side: "ask", kind: "work", title: "Filed by an agent", text: "hello", agent: { id: clerk.id } });
  ok(byAi.agent && byAi.agent.id === clerk.id && byAi.agent.name === "Runner", "an agent with reach can post, and the card says it is an AI");

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
