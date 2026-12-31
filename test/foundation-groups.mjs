// node test/foundation-groups.mjs — roster groups, gate, weighted serve, live config.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "foundation/groups.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, process.stderr.write("FAIL: " + n + "\n")); };

function fair(weights, demand, n) {
  const served = {};
  for (let i = 0; i < n; i++) {
    const g = LT.Groups.nextSlot(weights, demand, served);
    served[g] = (served[g] || 0) + 1;
  }
  return served;
}

const weights = { public: 10, kyc: 90, intake: 360 };
const both = fair(weights, { public: 1, kyc: 1 }, 1000);
ok(both.kyc > both.public * 7 && both.kyc < both.public * 12, "load splits about 90/10 (" + both.kyc + "/" + both.public + ")");
const idle = fair(weights, { public: 1, kyc: 0, intake: 0 }, 40);
ok(idle.public === 40 && !idle.kyc, "idle share is lent to the only waiter");
const boosted = fair(weights, { public: 1, kyc: 1, intake: 1 }, 1000);
ok(boosted.intake > boosted.kyc && boosted.kyc > boosted.public, "intake is boosted while it is waiting");

const me = await LT.deriveIdentity(["fg-me", "fg-me", "fg-me"], "fg-me@x");
const A = await LT.deriveIdentity(["fg-a", "fg-a", "fg-a"], "fg-a@x");
const B = await LT.deriveIdentity(["fg-b", "fg-b", "fg-b"], "fg-b@x");
const k = await LT.Kernel.boot(me);
k.port.stop();
try { k.p2p.signal.close(); } catch {}
clearInterval(k._gcTimer);
LT.Groups.mount(k);
await k.groups.ready;

ok(LT.BOOT_ABI >= 157, "BOOT_ABI >= 157");
ok(k.groups && k.groups.enabled() === false, "scheduler starts off");

await k.call("foundation.groups.apply", {
  enabled: true,
  live: 100,
  relay: true,
  maxSessions: 1,
  publicCatalog: true,
  services: { signal: true, push: false, help: true, kyc: true, intake: true },
  weights: { public: 10, kyc: 90 },
  llm: "openrouter",
  caps: { upBps: 0, downBps: 0 },
  storageQuota: 0,
});
const cfg = await k.call("foundation.groups.get");
ok(cfg.enabled && cfg.live === 100 && cfg.llm === "openrouter" && cfg.relay === true, "config saved");
ok(k.config.live === 100, "public live budget applied");
ok(k.config.caps && k.config.caps.relay && k.config.caps.relay.offer === true, "relay applied");
const svc = await k.local.get(["os", "svc"]);
ok(svc && svc.push && svc.push.enabled === false && svc.signal && svc.signal.enabled === true, "per-service flags applied");

let cat = await k.trust.tagCatalog();
const pubLaw = (cat.find((t) => t.tag === "public") || {}).laws || [];
const kycLaw = (cat.find((t) => t.tag === "kyc") || {}).laws || [];
ok(pubLaw.some((l) => l.mode === "S" && l.xfer === "L" && l.freq === LT.Groups.PUBLIC_FREQ && l.path[0] === "hub"), "public is slow supply of /hub");
ok(pubLaw.every((l) => l.mode === "S") && !pubLaw.some((l) => l.path[0] === "contact" || l.path[0] === "profile"), "public receives nothing personal");
ok(kycLaw.some((l) => l.mode === "R" && l.xfer === "L" && l.freq === LT.Groups.KYC_FREQ), "kyc reads /hub claims daily");

await k.trust.tagUser("friend", B.pubHex, { traceid: B.traceid });
await k.call("foundation.groups.assign", { pub: B.pubHex, tid: B.traceid, group: "kyc", why: "verified" });
await k.groups.noteContact({ pub: B.pubHex, traceid: B.traceid });
let tagsB = await k.trust.tagsOf(B.pubHex);
ok(tagsB.includes("kyc") && tagsB.includes("friend") && !tagsB.includes("public"), "auto-assign does not clobber kyc or friend");

const noted = await k.groups.noteContact({ pub: A.pubHex, traceid: A.traceid });
ok(noted && noted.group === "public", "first contact joins public");
let tagsA = await k.trust.tagsOf(A.pubHex);
ok(tagsA.includes("public"), "public tag is on the roster");

await k.call("foundation.groups.assign", { pub: A.pubHex, tid: A.traceid, group: "kyc", why: "reviewed", by: "operator" });
tagsA = await k.trust.tagsOf(A.pubHex);
ok(tagsA.includes("kyc") && !tagsA.includes("public"), "move replaces the group tag");
const mem = await k.call("foundation.groups.members", { group: "kyc", q: "fg-a" });
ok(mem.length === 1 && mem[0].why === "reviewed" && mem[0].by === "operator" && mem[0].at > 0, "members show why and when");
const hist = await k.call("foundation.groups.history", { pub: A.pubHex });
ok(hist.some((h) => h.what === "assign" && h.who === "operator" && h.group === "kyc"), "history records who, when, what");

await k.call("foundation.help.openIntake", { pub: A.pubHex, tid: A.traceid, path: ["hub", "widget"], why: "review" });
tagsA = await k.trust.tagsOf(A.pubHex);
ok(tagsA.includes("intake") && !tagsA.includes("kyc"), "intake replaces kyc");
cat = await k.trust.tagCatalog();
const intake = cat.find((t) => t.tag === "intake");
ok(intake && intake.laws.some((l) => l.path.join("/") === "hub/widget" && l.mode === "R" && l.xfer === "D" && l.freq === LT.Groups.INTAKE_FREQ), "intake pulls one subtree fast");
await k.call("foundation.groups.remove", { pub: A.pubHex, why: "done", by: "operator" });
tagsA = await k.trust.tagsOf(A.pubHex);
ok(!tagsA.includes("intake") && !tagsA.includes("public") && !tagsA.includes("kyc"), "revoke drops the group");
cat = await k.trust.tagCatalog();
const intakeAfter = cat.find((t) => t.tag === "intake");
ok(!intakeAfter || !intakeAfter.laws.some((l) => l.path.join("/") === "hub/widget"), "intake law is removed when done");
const hist2 = await k.call("foundation.groups.history", { pub: A.pubHex });
ok(hist2.some((h) => h.what === "revoke" && h.why === "done"), "revoke is in the audit log");

await k.groups.noteContact({ pub: A.pubHex, traceid: A.traceid });
await k.call("foundation.help.chatIn", { from: A.pubHex, tid: A.traceid, text: "hello", attachments: [{ name: "a.txt" }] });
await k.call("foundation.help.chatIn", { from: A.pubHex, tid: A.traceid, text: "again" });
await k.call("foundation.help.chatIn", { from: B.pubHex, tid: B.traceid, text: "other" });
const q = await k.call("foundation.help.queue");
ok(q.tickets.length === 2, "one open ticket per person");
ok(q.tickets[0].from === A.pubHex && q.tickets[0].text === "again" && q.tickets[0].messages === 2, "same person keeps arrival order and one ticket");
ok(q.tickets[1].from === B.pubHex && q.tickets[0].at <= q.tickets[1].at, "queue is arrival order");
const desk = await k.call("foundation.help.agents");
ok(desk.desk.public === "" && desk.desk.kyc === "" && desk.llm === "openrouter", "a new node does not assign a chat handler");
let heard = null;
const off = k.on("foundation.chat.in", (ev) => { heard = ev; });
await k.call("foundation.help.chatIn", { from: B.pubHex, tid: B.traceid, text: "more", attachments: [] });
off();
ok(heard && heard.group === "kyc" && heard.from.pub === B.pubHex && heard.text === "more", "chat.in event for the agent");
const replied = await k.call("foundation.help.reply", { pub: B.pubHex, tid: B.traceid, text: "ok" });
ok(replied && replied.msgId, "reply posts into the chat");
await k.call("foundation.help.setGroup", { pub: A.pubHex, tid: A.traceid, group: "public", why: "back" });
ok((await k.trust.tagsOf(A.pubHex)).includes("public"), "setGroup is assign");

const filer = { path: ["hub", "engine", "filer"], name: "filer", key: "hub/engine/filer" };
const dash = { path: ["hub", "engine", "port", "foundation"], name: "foundation", key: "hub/port/foundation" };
const prog = { path: ["hub", "engine", "port", "foundation", "signal"], name: "signal", key: "hub/port/foundation/signal" };
let threw = "";
try { await LT.Gate.exec(k, filer, "call", ["foundation.groups.list"]); }
catch (e) { threw = String(e && e.message || e); }
ok(/this node's apps and agents/.test(threw), "a normal app cannot call groups");
const listed = await LT.Gate.exec(k, dash, "call", ["foundation.groups.list"]);
ok(Array.isArray(listed) && listed.some((g) => g.id === "public"), "the foundation app can list groups");
const fromProg = await LT.Gate.exec(k, prog, "call", ["foundation.groups.history", { limit: 1 }]);
ok(Array.isArray(fromProg), "a foundation service program can read history");
await k.call("mi.create", { name: "Help", id: "mi4" });
const agent = { path: ["hub", "engine", "mi", "mi4"], name: "mi4", key: "hub/mi/mi4" };
const fromAgent = await LT.Gate.exec(k, agent, "call", ["foundation.groups.members", { group: "kyc" }]);
ok(Array.isArray(fromAgent), "this node's agent can list members");
threw = "";
try { await LT.Gate.exec(k, { path: ["hub", "engine", "mi", "nope"], name: "nope", key: "hub/mi/nope" }, "call", ["foundation.groups.list"]); }
catch (e) { threw = String(e && e.message || e); }
ok(/this node's apps and agents/.test(threw), "an unknown agent is refused");

k.groups._served = { public: 0, kyc: 0, intake: 0 };
k.config.portSendThreads = 8;
k.port._sendActive = 8;
k.port._sendQ.length = 0;
let enq = true;
for (let i = 0; i < 15; i++) {
  enq = enq && k.port._enqueueSend(() => {}, A.pubHex) && k.port._enqueueSend(() => {}, B.pubHex);
}
ok(enq && k.port._sendQ.length === 30, "both groups enqueue under the cap");
const order = [];
while (k.port._sendQ.length) {
  const item = k.groups.takeSend(k.port._sendQ);
  order.push(k.groups.roleOf(item.pub));
}
const head = order.slice(0, 10).filter((r) => r === "kyc").length;
ok(order.length === 30 && head >= 8, "under load the queue prefers kyc (" + head + "/10)");
k.port._sendQ.length = 0;
k.groups._served = { public: 0, kyc: 0, intake: 0 };
for (let i = 0; i < 12; i++) k.port._enqueueSend(() => {}, A.pubHex);
const only = [];
while (k.port._sendQ.length) only.push(k.groups.roleOf(k.groups.takeSend(k.port._sendQ).pub));
ok(only.length === 12 && only.every((r) => r === "public"), "a quiet pipe serves the one waiting group");

k.port._sessions.set("ab".repeat(32), { done: false });
await k.port._runVisit({ pub: A.pubHex });
ok(!k.port._busy.has(A.pubHex), "max sessions blocks another visit");
k.port._sessions.delete("ab".repeat(32));

k.groups._cfg.caps.upBps = 30;
k.groups._up = { tokens: 30, ts: Date.now() };
ok(k.port._byteOk("up", 20) && !k.port._byteOk("up", 20), "upload cap applies");
k.groups._stored = 0;
k.groups._cfg.storageQuota = 50;
ok(k.port._storeOk(20) && !k.port._storeOk(40), "storage quota applies");

ok(k.groups.liveAdvertised(A.pubHex, 100) === 100, "public is advertised the public live budget");
ok(k.groups.liveAdvertised(B.pubHex, 100) === 900, "kyc is advertised 90/10 of that budget");
const lent = k.groups.liveSendRate(A.pubHex, 100);
ok(lent > 100, "when nobody else is connected the idle share is lent (" + lent + ")");

await k.call("foundation.groups.apply", { enabled: true, publicCatalog: false });
cat = await k.trust.tagCatalog();
const pubOff = (cat.find((t) => t.tag === "public") || {}).laws || [];
ok(!pubOff.some((l) => l.path[0] === "hub" && l.mode === "S"), "catalog supply turns off without a scheduler rewrite");

try { k.p2p && k.p2p.close && k.p2p.close(); } catch {}
console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
