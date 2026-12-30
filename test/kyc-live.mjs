// node test/kyc-live.mjs — procedure runner, fake call frames, mocked model. No camera.
import { readFileSync } from "fs";
import { createRequire } from "module";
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
const require = createRequire(import.meta.url);
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
  "foundation/procedures.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));
require(join(root, "foundation/kyc/personid.js"));
require(join(root, "foundation/host/capture.js"));

const { LT } = globalThis;
const pkg = JSON.parse(readFileSync(join(root, "foundation/procedures/eus-kyc.json"), "utf8"));
const TD3 = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
];
const DAY = 86400000;
const pub = (ch) => ch.repeat(64);
const A = pub("a");
const B = pub("b");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, process.stderr.write("FAIL: " + n + "\n")); };

function memFiles() {
  const m = new Map();
  return {
    m,
    async read(name) { return m.has(name) ? m.get(name) : ""; },
    async write(name, text) { m.set(name, String(text)); },
  };
}
function passVerdict(req) {
  const blob = JSON.stringify(req && req.messages || []).replace(/\\"/g, "\"");
  const actions = {};
  const re = /"k":"([a-z0-9_]+)"/g;
  let m;
  while ((m = re.exec(blob))) actions[m[1]] = true;
  return {
    text: JSON.stringify({
      liveHuman: true, spoof: false, confidence: 0.96, actions,
      faceMatch: true, docConsistent: true,
      fields: {
        mrz: TD3, name: "ERIKSSON ANNA MARIA", dob: "1974-08-12",
        nationality: "UTO", sex: "F", docNumber: "L898902C3", expiry: "2012-04-15",
      },
    }),
  };
}
function spoofVerdict() {
  return { text: JSON.stringify({ liveHuman: false, spoof: true, confidence: 0.99, actions: {}, faceMatch: false, docConsistent: false, fields: { mrz: TD3 } }) };
}
function cam(grabs) {
  return {
    grab(beat) {
      grabs.push(beat.k);
      return { k: beat.k, b64: "LIVEFRAME" + beat.k, mime: "image/jpeg", w: 16, h: 12, at: 1 };
    },
  };
}
async function flush() {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}
function make(extra) {
  const files = memFiles();
  const grabs = [];
  const llms = [];
  const sent = [];
  const runner = LT.Procedures.create({
    package: pkg,
    name: "eus-kyc",
    files,
    kyc: LT.KycId,
    secret: "kyc-live-test-secret",
    now: extra.now || (() => 1_700_000_000_000),
    random: extra.random || Math.random,
    sleep: () => {},
    reply: (p, tid, payload) => { sent.push({ p, tid, payload }); },
    call: extra.call || (async () => ({ room: "r" })),
    track: extra.track || (() => cam(grabs)),
    llm: (req) => { llms.push(req); return (extra.llm || passVerdict)(req); },
    grant: extra.grant || (async (spec) => ({ role: spec.role, path: ["key", "test"], token: "tok", exp: 0 })),
    ipOf: extra.ipOf || (async (p) => (p === A ? "203.0.113.10" : p === B ? "203.0.113.20" : "203.0.113.30")),
  });
  return { runner, files, grabs, llms, sent };
}
function liveKeys(row) {
  return (row.beats || []).filter((b) => !b.fixed).map((b) => b.k);
}

const types = pkg.steps.map((s) => s.type);
ok(types.join(",") === "form,schedule,live-capture,ai-judge,manual-approve,grant,notify", "package is data steps");
ok(pkg.conductor.kind === "script" && pkg.conductor.agent && pkg.conductor.agent.optional, "conductor is the script, agent optional");
const liveStep = pkg.steps.find((s) => s.type === "live-capture");
ok(liveStep.actions.length === 24 && liveStep.draw.max === 7 && liveStep.fixed.length === 3, "24 actions, draw 7, documents stay fixed");
{
  const groups = liveStep.actions.map((a) => a.group || "");
  ok(liveStep.actions.every((a) => a.say && a.spoken && a.check && a.holdMs), "each action has a prompt, speech, timing, and a check");
  const seen = new Set(liveStep.actions.map((a) => a.k));
  ok(seen.size === 24 && groups.filter((g) => g === "head_yaw").length === 2, "similar turns share a group");
}
ok(LT.Procedures.STEP_TYPES.length === 7, "seven generic step types");

{
  const shot = await LT.HostCapture.grab({ canvas: { width: 4, height: 3, toDataURL: () => "data:image/jpeg;base64,QQQQ" } }, { k: "face" });
  ok(shot.b64 === "QQQQ" && shot.w === 4 && shot.k === "face", "host capture reads a canvas frame");
  ok(LT.HostCapture.incoming(A) == null, "no call tile means no incoming track");
  LT.HostCapture.setSource(A, cam([]));
  ok(!!LT.HostCapture.incoming(A), "a test track stands in for the incoming call");
  LT.HostCapture.clearSource(A);
}

{
  const gates = [];
  let calls = 0;
  const { runner } = make({
    random: () => 0.4,
    call: () => {
      calls += 1;
      return new Promise((resolve) => gates.push(() => resolve({ room: "c" + calls })));
    },
  });
  await runner.config({ schedule: true });
  const a0 = await runner.open({ pub: A, tid: "a@x" });
  ok(a0.state === "consent", "consent form before the call");
  const pendingA = runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + a0.id, consentAt: 5 });
  await flush();
  ok(calls === 1, "the first person is called");
  const b0 = await runner.open({ pub: B, tid: "b@x" });
  const pendingB = runner.inbox({ pub: B, tid: "b@x" }, { wt: "form.reply", id: "live-" + b0.id, consentAt: 6 });
  await flush();
  ok(calls === 1, "the queue does not start a second call");
  const q = await runner.queue();
  ok(q.waiting.length === 1 && q.active, "one session holds the schedule");
  gates[0]();
  const doneA = await pendingA;
  await flush();
  ok(calls === 2, "the next person is called when the first finishes");
  ok(doneA.state === "passed" && doneA.grant && doneA.grant.role === "voter", "a pass grants voter");
  ok(doneA.frames.length === doneA.beats.length && doneA.frames.length > 0, "one frame per beat");
  ok(liveKeys(doneA).length <= 7 && liveKeys(doneA).length === 7, "at most 7 random actions");
  ok(["doc_front", "doc_back", "doc_mrz"].every((k) => doneA.beats.some((b) => b.k === k)), "document beats are always there");
  ok(!JSON.stringify(doneA.frames).includes("LIVEFRAME"), "the session view does not carry picture bytes");
  gates[1]();
  let doneB = null;
  for (let i = 0; i < 8; i++) await flush();
  doneB = await runner.session({ id: b0.id, token: true });
  ok(doneB && doneB.state === "passed", "the queued person can pass too");
  ok(liveKeys(doneA).join() !== "" , "actions were drawn");
}

{
  const left = make({ random: () => 0 });
  const right = make({ random: () => 0.999 });
  await left.runner.config({ schedule: true });
  await right.runner.config({ schedule: true });
  const a = await left.runner.open({ pub: A, tid: "a@x" });
  const b = await right.runner.open({ pub: B, tid: "b@x" });
  const da = await left.runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + a.id, consentAt: 1 });
  const db = await right.runner.inbox({ pub: B, tid: "b@x" }, { wt: "form.reply", id: "live-" + b.id, consentAt: 1 });
  ok(liveKeys(da).join(",") !== liveKeys(db).join(","), "random actions differ per session");
  ok(liveKeys(da).length <= 7 && liveKeys(db).length <= 7, "neither draw exceeds 7");
  const apart = (row) => {
    const drawn = (row.beats || []).filter((b) => !b.fixed);
    for (let i = 1; i < drawn.length; i++) if (drawn[i].group && drawn[i].group === drawn[i - 1].group) return false;
    return drawn.length > 0;
  };
  ok(apart(da) && apart(db), "two similar actions are not consecutive");
}

{
  const seen = [];
  const { runner, llms } = make({
    llm: (req) => {
      seen.push(req.model);
      if (req.model === "openrouter/free") return { text: "not json" };
      return passVerdict(req);
    },
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const done = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(done.state === "passed", "fallback model can still pass");
  ok(seen.includes("google/gemma-4-31b-it:free"), "the package fallback model is used");
  ok(llms.some((r) => JSON.stringify(r.messages).includes("mrzCheck")), "MRZ check digits are passed into the judge");
}

{
  let clock = 1_700_000_000_000;
  let grants = 0;
  const { runner, sent } = make({
    now: () => clock,
    llm: () => spoofVerdict(),
    grant: async () => { grants += 1; return { role: "voter", token: "no" }; },
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const done = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(done.state === "cooldown" && done.reason === "spoof" && grants === 0, "spoof does not grant");
  ok(done.retryAt - clock === 20 * 60 * 1000, "spoof cools down for 20 minutes");
  const blocked = await runner.open({ pub: A, tid: "a@x" });
  ok(blocked.state === "cooldown", "a cooled person cannot start again");
  clock = done.retryAt + 1;
  const again = await runner.open({ pub: A, tid: "a@x" });
  const second = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + again.id, consentAt: 2 });
  ok(second.state === "banned" && grants === 0, "a second spoof bans");
  const afterBan = sent.length;
  const ignored = await runner.open({ pub: A, tid: "a@x" });
  ok(ignored == null && sent.length === afterBan, "a banned start is ignored");
  ok(!sent.some((m) => {
    const text = typeof m.payload === "string" ? m.payload : JSON.stringify(m.payload);
    return /this account/.test(text) || /\d{4}-\d{2}-\d{2}T/.test(text);
  }), "replies never name an account or a date");
  const C = pub("c");
  const ips = { [A]: "2001:db8:1:2::10", [B]: "2001:db8:1:2:abcd::20", [C]: "2001:db8:9:1::1" };
  const shared = make({
    now: () => clock,
    llm: () => spoofVerdict(),
    ipOf: async (p) => ips[p] || "",
  });
  await shared.runner.config({ schedule: true });
  const one = await shared.runner.open({ pub: A, tid: "a@x" });
  await shared.runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + one.id, consentAt: 1 });
  const n = shared.sent.length;
  const hop = await shared.runner.open({ pub: B, tid: "b@x" });
  ok(hop.state === "cooldown" && shared.sent.length === n, "the same /64 is refused quietly");
  const otherNet = await shared.runner.open({ pub: C, tid: "c@x" });
  ok(otherNet.state === "consent", "a different /64 can start");
}

{
  let clock = 1_700_000_000_000;
  const { runner } = make({
    now: () => clock,
    track: () => null,
    grant: async () => { throw new Error("no grant"); },
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const called = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(called.state === "calling", "no picture yet keeps the turn open");
  clock += 180001;
  await runner.tick();
  const after = await runner.session({ id: called.id });
  ok(after.reason === "no-show" && after.retryAt - clock === 20 * 60 * 1000, "no-show after consent cools down for 20 minutes");
}

{
  const me = await LT.deriveIdentity(["kyc-me", "kyc-me", "kyc-me"], "kyc-me@x");
  const user = await LT.deriveIdentity(["kyc-user", "kyc-user", "kyc-user"], "kyc-user@x");
  const otherId = await LT.deriveIdentity(["kyc-other", "kyc-other", "kyc-other"], "kyc-other@x");
  const k = await LT.Kernel.boot(me);
  k.port.stop();
  try { k.p2p.signal.close(); } catch (e) {}
  clearInterval(k._gcTimer);
  LT.Procedures.mount(k);
  const signed = await k.call("foundation.procedures.install", { name: "eus-kyc", package: pkg });
  ok(signed && signed.path.join("/") === "hub/engine/port/foundation/procedures/eus-kyc.json", "install signs the package on the hub path");
  const saved = await k.blobs.getJSON(signed.hash);
  ok(saved && saved.steps && !saved.secret && !JSON.stringify(saved).includes("LIVEFRAME"), "the public package has no evidence");
  const endorsed = await k.call("foundation.procedures.endorse", { name: "eus-kyc" });
  ok(endorsed && endorsed.hash === signed.hash, "endorse keeps that version");
  const files = memFiles();
  const runner = LT.Procedures.create({
    package: pkg,
    name: "eus-kyc",
    files,
    kyc: LT.KycId,
    secret: "kyc-live-test-secret",
    now: () => 1_700_000_000_000,
    random: () => 0.2,
    sleep: () => {},
    reply: () => {},
    call: async () => ({ room: "live" }),
    track: () => cam([]),
    llm: passVerdict,
    grant: (spec) => k.call("key.grant", spec),
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: user.pubHex, tid: user.traceid });
  const done = await runner.inbox({ pub: user.pubHex, tid: user.traceid }, { wt: "form.reply", id: "live-" + row.id, consentAt: 9 });
  ok(done.state === "passed" && done.grant && done.grant.role === "voter" && done.grant.token, "the node signs a voter grant");
  let leaked = false;
  await k.ledger.each([], async (c) => {
    const path = String(c.path || "");
    if (path.includes("proc/") || path.includes("/ev/")) { leaked = true; process.stderr.write("path " + path + "\n"); }
    if (!c.hash) return;
    const raw = await k.blobs.get(c.hash).catch(() => null);
    const text = typeof raw === "string" ? raw : (raw ? new TextDecoder().decode(raw) : "");
    if (text.includes("LIVEFRAME")) { leaked = true; process.stderr.write("blob " + path.slice(0, 80) + "\n"); }
  });
  ok(!leaked, "evidence stays out of the ledger and profile");
  let privatePic = false;
  for (const text of files.m.values()) if (String(text).includes("LIVEFRAME")) privatePic = true;
  ok(privatePic, "frames stay in the private file store");
  const other = await LT.Kernel.boot(otherId);
  other.port.stop();
  try { other.p2p.signal.close(); } catch (e) {}
  clearInterval(other._gcTimer);
  await other.call("key.anchor", { pub: me.pubHex, tid: me.traceid });
  const verified = done.grant && await other.call("key.verify", {
    token: done.grant.token,
    need: { role: "voter", sub: user.pubHex },
  });
  ok(verified && verified.ok && verified.anchored && verified.role === "voter", "another node accepts the grant after anchoring the foundation");
}

{
  const { runner, sent } = make({});
  const row = await runner.open({ pub: A, tid: "a@x" });
  ok(row && row.state === "consent" && sent.some((m) => m.payload && m.payload.wt === "form"), "schedule off still runs the package");
  const closed = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(closed.state === "closed" && sent.some((m) => m.payload === "Identity checks are not open right now. Please try again later."), "schedule off only closes the offer");
}

{
  const palm = JSON.parse(JSON.stringify(pkg));
  const step = palm.steps.find((s) => s.type === "live-capture");
  step.actions = step.actions.filter((a) => a.k === "show_palm");
  step.draw = { max: 1 };
  const files = memFiles();
  const llms = [];
  const sent = [];
  const runner = LT.Procedures.create({
    package: palm, name: "eus-kyc", files, kyc: LT.KycId, secret: "palm",
    now: () => 1_700_000_000_000, random: () => 0.2, sleep: () => {},
    reply: (p, tid, payload) => { sent.push(payload); },
    call: async () => ({ room: "r" }),
    track: () => cam([]),
    llm: (req) => { llms.push(req); return passVerdict(req); },
    grant: async (spec) => ({ role: spec.role, token: "tok", exp: 0 }),
    ipOf: async () => "203.0.113.10",
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const done = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  const beat = (done.beats || []).find((b) => b.k === "show_palm");
  ok(beat && beat.n >= 1 && beat.n <= 5 && !String(beat.say).includes("{n}"), "show_palm substitutes {n} in the prompt");
  const blob = JSON.stringify(llms);
  ok(blob.includes("image_url") && blob.includes("LIVEFRAME") && !blob.includes("{n}"), "the judge receives the captured frames and the substituted check");
  ok(files.m && [...files.m.keys()].some((k) => String(k).includes("/ev/")), "frames are written to the private file store");
}

{
  const { runner, llms } = make({
    llm: () => ({ text: JSON.stringify({ liveHuman: true, spoof: false, review: true, confidence: 0.6, actions: {}, faceMatch: true, docConsistent: true, fields: { mrz: TD3 } }) }),
    grant: async () => { throw new Error("no grant"); },
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const done = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(done.state === "review" && done.decision === "review" && llms.some((r) => JSON.stringify(r.messages).includes("image_url")), "an unsure judge pauses for a person and saw the frames");
}

{
  const files = memFiles();
  const write = files.write.bind(files);
  files.write = async (name, text) => {
    if (String(name).includes("/ev/")) throw new Error("disk");
    return write(name, text);
  };
  const sent = [];
  const runner = LT.Procedures.create({
    package: pkg, name: "eus-kyc", files, kyc: LT.KycId, secret: "store",
    now: () => 1_700_000_000_000, random: () => 0.2, sleep: () => {},
    reply: (p, tid, payload) => { sent.push(payload); },
    call: async () => ({ room: "r" }),
    track: () => cam([]),
    llm: passVerdict,
    grant: async () => ({ role: "voter", token: "no", exp: 0 }),
    ipOf: async () => "203.0.113.10",
  });
  await runner.config({ schedule: true });
  const row = await runner.open({ pub: A, tid: "a@x" });
  const done = await runner.inbox({ pub: A, tid: "a@x" }, { wt: "form.reply", id: "live-" + row.id, consentAt: 1 });
  ok(done.reason === "store" && done.state === "failed", "a private write failure aborts the session");
  ok(!sent.some((p) => String(p).includes("LIVEFRAME")), "a failed private write is not copied into a reply");
}

console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
