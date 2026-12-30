// node test/mi4-desk.mjs — Foundation Desk queue, KYC, intake, review center. LLM and groups are mocked.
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
(0, eval)(readFileSync(join(root, "sys/paths.js"), "utf8"));
const Kyc = require("../foundation/kyc/personid.js");
require("../foundation/kyc/engine.js");
require("../foundation/intake/engine.js");
require("../foundation/procedures.js");
const Desk = require("../foundation/desk.js");

const TD3 = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
];
const MRZ = TD3.join("\n");
const BAD = TD3[0] + "\n" + TD3[1].slice(0, 43) + (TD3[1][43] === "0" ? "1" : "0");
const DAY = 86400000;
const LIVE = ["turn_left", "turn_right", "look_up", "blink", "smile", "show_fingers", "say_digits"];
const pub = (ch) => ch.repeat(64);
const A = pub("a"), B = pub("b"), K = pub("c"), K2 = pub("d");
const M = pub("e"), S = pub("f"), I = pub("1"), T = pub("2"), RATE = pub("3"), AP = pub("4"), RR = pub("5");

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
function mockGroups() {
  const role = new Map();
  const replies = [];
  const intakes = [];
  const endorsed = [];
  const unendorsed = [];
  const removed = [];
  return {
    role, replies, intakes, endorsed, unendorsed, removed,
    roleOf(p) { return role.get(p) || "public"; },
    async reply(spec) { replies.push({ pub: spec.pub, tid: spec.tid, text: spec.text }); return { msgId: "m" + replies.length }; },
    async assign(spec) { role.set(spec.pub, spec.group); return spec; },
    async remove(spec) { removed.push(spec.pub); role.delete(spec.pub); return { pub: spec.pub, revoked: true }; },
    async openIntake(spec) { role.set(spec.pub, "intake"); intakes.push(spec); return spec; },
  };
}
function kycJson(kind) {
  const keys = ["doc_front", "doc_back", "doc_mrz_closeup", "face_center", "hold_doc_by_face"].concat(LIVE);
  const actions = {};
  for (const k of keys) actions[k] = kind !== "liveness" && kind !== "spoof";
  return JSON.stringify({
    liveHuman: kind !== "spoof",
    confidence: 0.96,
    spoof: kind === "spoof",
    irrelevant: false,
    actions,
    docVisible: kind !== "spoof",
    faceMatch: kind !== "spoof",
    nonceVisible: kind !== "spoof",
    fields: {
      mrz: TD3, name: "ERIKSSON ANNA MARIA", dob: "1974-08-12",
      nationality: "UTO", sex: "F", docNumber: "L898902C3", expiry: "2012-04-15",
    },
  });
}
function llmOf(mode, calls) {
  return async (req) => {
    calls.push(req);
    if (req.kind === "help") {
      if (mode.hold) await mode.hold;
      return { text: "Help " + (req.q || "") };
    }
    if (req.kind === "policy") return { text: JSON.stringify({ ok: mode.policy !== false, reason: mode.policy === false ? "policy" : "" }) };
    if (req.kind === "diff") return { text: JSON.stringify({ ok: true, reason: "" }) };
    if (req.kind === "kyc" && mode.blind && req.model !== "google/gemma-4-31b-it:free") return { text: "I cannot view images." };
    return { text: kycJson(mode.kyc || "pass") };
  };
}
function syncBox() {
  const rows = new Map();
  const needed = [];
  let waited = 0;
  const key = (path) => (Array.isArray(path) ? path.join("/") : String(path));
  return {
    needed,
    put(path, row) { rows.set(key(path), row); },
    sleep: async (ms) => { waited += ms; },
    sync: {
      async need(path) { needed.push(key(path)); },
      async claims(path) {
        const row = rows.get(key(path));
        if (!row || !row.pub) return [];
        return [{ pub: row.pub, ts: row.ts, hash: row.hash }];
      },
      async has(hash) {
        for (const row of rows.values()) if (row.hash === hash && row.ready(waited)) return true;
        return false;
      },
      async bytes(path, claim) {
        const row = rows.get(key(path));
        if (!row || !row.ready(waited) || (claim && claim.hash !== row.hash)) return null;
        return row.bytes;
      },
    },
  };
}
function pathFrames(ch) {
  return ch.steps.map((s) => ({ step: s.k, path: ["chat", ch.id, s.k], ts: 1 }));
}
function plant(box, ch, spec) {
  for (const step of ch.steps) {
    box.put(["chat", ch.id, step.k], {
      pub: spec.pub, ts: spec.ts, hash: "h-" + ch.id + "-" + step.k,
      bytes: "data:image/jpeg;base64,QQ==", ready: spec.ready || (() => true),
    });
  }
}
function replyText(ch, frames, t, mrz) {
  return JSON.stringify({
    wt: "form.reply",
    id: ch.id,
    values: { capture: frames, cam: "front", mrzText: mrz || MRZ },
    attachments: frames.map((f) => ({ k: "capture", path: Array.isArray(f.path) ? f.path : ["att", String(f.path || "frame")] })),
    consentAt: t || 1,
    ts: (t || 1) + 1500,
  });
}
function submitPaths(ch, mrz) {
  return replyText(ch, pathFrames(ch), 1, mrz);
}
function ev(p, text) {
  return { from: { pub: p, tid: p.slice(0, 6) + "@x" }, text: String(text) };
}
function bodies(g, p) {
  return g.replies.filter((r) => r.pub === p).map((r) => {
    try { return JSON.parse(r.text); } catch (e) { return { text: r.text }; }
  });
}
function ofKind(g, p, wt) { return bodies(g, p).filter((b) => b.wt === wt); }
function guidedForms(g, p) {
  return ofKind(g, p, "form").filter((f) => (f.fields || []).some((x) => x.type === "guided"));
}
function asChallenge(form) {
  if (!form) return null;
  const field = (form.fields || []).find((x) => x.type === "guided") || {};
  return { id: form.id, nonce: field.nonce, expires: form.expires, steps: field.steps || [], beats: field.beats || [], form };
}
function challengeOf(g, p) {
  const forms = guidedForms(g, p);
  return asChallenge(forms[forms.length - 1]);
}
function startText(extra) { return JSON.stringify(Object.assign({ wt: "kyc.start", consent: true, lang: "en" }, extra || {})); }
function framesFor(ch, t) {
  return ch.steps.map((s) => ({ step: s.k, path: s.k, ts: t + 1000, b64: "QQ==" }));
}
function submitText(ch, t, mrz) {
  return replyText(ch, framesFor(ch, t), t, mrz);
}
async function open(opts) {
  const g = mockGroups();
  const calls = [];
  const mode = opts.mode || { kyc: "pass" };
  const files = opts.files || memFiles();
  const aesKey = opts.aesKey || new Uint8Array(32).fill(opts.fill == null ? 4 : opts.fill);
  const d = await Desk.create({
    now: opts.now, random: Math.random, kyc: Kyc, files, aesKey, limits: opts.limits,
    groups: g, role: (p) => g.roleOf(p),
    chat: opts.chat !== false,
    autoPull: opts.autoPull !== false,
    endorse: async (path) => { g.endorsed.push(path.slice()); },
    unendorse: async (path) => { g.unendorsed.push(path.slice()); },
    llm: opts.llm || llmOf(mode, calls),
    live: opts.live || null,
    sync: opts.sync, sleep: opts.sleep, scan: opts.scan,
    frameWaitMs: opts.frameWaitMs, pollMs: opts.pollMs,
    ipOf: opts.ipOf || (async (p) => {
      const n = parseInt(String(p).slice(0, 2), 16) || 1;
      return "198.51.100." + String((n % 200) + 1);
    }),
  });
  return { d, g, calls, mode, files, aesKey };
}

async function main() {
  ok(Number.isInteger(window.LT.BOOT_ABI) && window.LT.BOOT_ABI >= 157, "BOOT_ABI is set");
  const mi4 = window.LT.Procedures && window.LT.Procedures.optionalDesk;
  ok(mi4 && mi4.name === "Foundation Desk" && /direct chats/.test(mi4.instructions), "mi4 is an optional procedure handler");
  ok(mi4.routines && mi4.routines[0].every === 1 && /arrival order/.test(mi4.routines[0].prompt), "mi4 routine walks the queue in order");
  ok(mi4.access && mi4.access.net === "allow" && mi4.access.camera !== "allow" && mi4.reach && mi4.reach.write, "mi4 access cannot pre-allow a camera");
  ok(!(window.LT.MI_PACKAGES || []).some((p) => p.id === "mi4"), "core seeds do not install the desk agent");
  ok(Desk.VISION_MODEL === "openrouter/free" && Desk.VISION_FALLBACK === "google/gemma-4-31b-it:free", "vision defaults to openrouter/free with a free gemma fallback");

  let clock = Date.UTC(2026, 9, 10, 12, 0, 0);
  const now = () => clock;

  {
    let release;
    const hold = new Promise((r) => { release = r; });
    const calls = [];
    const mode = { kyc: "pass", hold };
    const box = await open({ now, mode, llm: llmOf(mode, calls) });
    const first = box.d.ingest(ev(A, "alpha"));
    for (let i = 0; i < 20 && !calls.length; i++) await Promise.resolve();
    const second = box.d.ingest(ev(B, "beta"));
    await Promise.resolve();
    ok(calls.length === 1 && !box.g.replies.some((r) => r.pub === B), "the second person waits while the first is still open");
    mode.hold = null;
    release();
    await first;
    await second;
    const ai = box.g.replies.findIndex((r) => r.pub === A && r.text.indexOf("Help alpha") >= 0);
    const bi = box.g.replies.findIndex((r) => r.pub === B && r.text.indexOf("Help beta") >= 0);
    ok(ai >= 0 && bi > ai, "help replies follow arrival order");
    ok(ofKind(box.g, A, "menu")[0].items.map((it) => it.send).join() === "Verify my identity,Submit a program", "menu is verify and submit");
  }

  const happy = await open({ now, fill: 9 });
  const g = happy.g;
  const d = happy.d;
  const beforeHello = g.replies.length;
  await d.ingest(ev(K, "Hello there"));
  ok(!bodies(g, K).some((b) => b.wt === "kyc.challenge" || b.wt === "kyc.result"), "help does not auto-offer a KYC challenge");
  ok(g.replies.length > beforeHello, "help still answers when the handler is on");
  const pkg = JSON.parse(readFileSync(join(root, "foundation/procedures/eus-kyc.json"), "utf8"));
  const liveStep = pkg.steps.find((s) => s.type === "live-capture");
  ok(liveStep.actions.length === 24 && liveStep.draw.max === 7, "the package is the only KYC draw: 24 actions, at most 7");
  ok(!liveStep.actions.some((a) => a.fixed) && liveStep.fixed.length === 3, "fixed steps are only the package documents");

  {
    const tree = { claimed: 1000, received: 400 };
    const box = await open({ now, scan: async () => ({ claimed: tree.claimed, received: tree.received }) });
    box.g.role.set(I, "kyc");
    const oath = (description) => JSON.stringify({
      wt: "intake.oath", path: ["hub", "widget"], title: "Widget", description,
      declaration: { original: true, rights: true, appleGuidelines: true, noIllegal: true, text: "I wrote this program myself." },
      size: 1000, ts: clock,
    });
    await box.d.ingest(ev(I, oath("A small tool")));
    const opened = box.g.intakes[0];
    ok(opened && opened.path.join("/") === "hub/widget" && box.g.roleOf(I) === "intake", "an accepted oath opens the intake pull");
    const mid = ofKind(box.g, I, "intake.progress").filter((p) => p.stage === "receiving").pop();
    ok(mid.pct === 40 && mid.keepOnline === true && /stay online/i.test(mid.text), "progress follows the polled subtree and asks them to stay online");
    tree.received = 1000;
    await box.d.tick();
    const done = ofKind(box.g, I, "intake.result").pop();
    ok(done.ok === true && box.g.endorsed.length === 1 && box.g.endorsed[0].join("/") === "hub/widget", "a finished intake is endorsed");
    ok(box.g.roleOf(I) === "kyc" && done.ok === true, "intake is removed and the result is ok");
    await box.d.ingest(ev(I, oath("A small tool with a fix")));
    const id2 = ofKind(box.g, I, "intake.progress").pop().id;
    const diffs = box.calls.filter((c) => c.kind === "diff");
    ok(diffs.length === 2 && diffs[1].changed.description && !diffs[1].changed.title, "the second review sees only the changed description");
    ok(box.g.endorsed.length === 2, "the changed program is endorsed too");
    const view = box.d.intakeDiff({ id: id2 });
    ok(view.changed && view.changed.description && view.endorsed === true, "the center diff view shows the change");
    const dropped = await box.d.revokeEndorse({ id: id2 });
    ok(dropped.endorsed === false && box.g.unendorsed.length === 1, "revoke endorsement drops this node's vote");
  }

  {
    const box = await open({ now });
    box.g.role.set(T, "kyc");
    await box.d.ingest(ev(T, JSON.stringify({
      wt: "intake.oath", path: ["hub", "widget"], title: "Widget", description: "A small tool",
      declaration: { original: true, rights: true, appleGuidelines: true, noIllegal: true, text: "I wrote this." },
      size: 1000, ts: clock,
    })));
    clock += 30 * 60 * 1000 + 1;
    await box.d.tick();
    const timed = ofKind(box.g, T, "intake.result").pop();
    ok(timed.ok === false && timed.reason === "timeout" && timed.retryAt - clock >= DAY - 5 && box.g.endorsed.length === 0, "intake times out in 30 minutes with a cooldown");
    ok(box.g.roleOf(T) === "kyc", "a timed-out intake stops the fast pull");
    clock -= 30 * 60 * 1000 + 1;
  }

  {
    const box = await open({ now });
    await box.d.ingest(ev(B, JSON.stringify({
      wt: "intake.oath", path: ["hub", "widget"], title: "Widget", description: "A small tool",
      declaration: { original: true, rights: true, appleGuidelines: true, noIllegal: true, text: "I wrote this." },
      size: 1000,
    })));
    ok(ofKind(box.g, B, "intake.result").pop().reason === "kyc", "intake requires the kyc group");
  }

  {
    const box = await open({ now, scan: async () => ({ claimed: 1000, received: 1000 }) });
    const P = pub("g");
    box.g.role.set(P, "kyc");
    await box.d.ingest(ev(P, JSON.stringify({ wt: "intake.ask" })));
    const form = ofKind(box.g, P, "form").pop();
    ok(form && form.consent && form.consent.required === true && /withdraw/i.test(form.consent.text) && /Apple App Store/.test(JSON.stringify(form.fields)), "intake oath is a form");
    await box.d.ingest(ev(P, JSON.stringify({
      wt: "form.reply", id: form.id,
      values: {
        path: "hub/widget", title: "Widget", description: "A small tool",
        original: true, rights: true, apple: true, law: true, confirm: "I agree", size: 1000,
      },
      attachments: [],
      consentAt: clock, ts: clock,
    })));
    ok(ofKind(box.g, P, "intake.result").pop().ok === true && box.g.endorsed.some((p) => p.join("/") === "hub/widget"), "intake form.reply is endorsed");
  }

  ok((await d.config()).visionModel === "openrouter/free" && (await d.config()).visionFallback === "google/gemma-4-31b-it:free", "desk config reports the vision model and its fallback");
  ok((await d.config({ retentionDays: 30 })).retentionDays === 30, "evidence retention is configurable");

  {
    const calls = [];
    const who = pub("7");
    const livePkg = JSON.parse(readFileSync(join(root, "foundation/procedures/eus-kyc.json"), "utf8"));
    const runner = window.LT.Procedures.create({
      package: livePkg, name: "eus-kyc", files: memFiles(), kyc: Kyc, now, sleep: () => {},
      reply: () => {}, call: async () => ({ room: "r" }), track: () => null,
      llm: async () => ({ text: "{}" }), grant: async () => ({ role: "voter" }),
      ipOf: async () => "203.0.113.9",
    });
    await runner.config({ schedule: false });
    const box = await open({
      now, llm: llmOf({}, calls),
      live: { handles: (p, wt, text) => runner.handles(p, wt, text), ingest: (ev, wt) => runner.inbox(ev, wt) },
    });
    await box.d.ingest(ev(who, "Verify my identity"));
    await box.d.ingest(ev(who, "Can you open this photo for me?"));
    await box.d.ingest(ev(who, JSON.stringify({ wt: "file", name: "a.jpg", mime: "image/jpeg", size: 4, path: ["chat", "a"] })));
    ok(!calls.some((x) => x.kind === "help"), "a pending procedure, its files, and the reply never reach the help model");
    ok(!box.g.replies.some((r) => r.pub === who && String(r.text).indexOf("photos sent in chat are not used") >= 0), "a file during the procedure is not the outside-photo line");
  }

  {
    const calls = [];
    const box = await open({ now, llm: llmOf({}, calls) });
    const who = pub("8");
    await box.d.ingest(ev(who, JSON.stringify({ wt: "file", name: "a.jpg", mime: "image/jpeg", size: 4, path: ["chat", "a"] })));
    const line = box.g.replies.filter((r) => r.pub === who).map((r) => r.text).join("\n");
    ok(line === "To verify your identity, tap Verify in the menu — photos sent in chat are not used.", "a photo outside a form gets the fixed line");
    ok(!calls.some((x) => x.kind === "help"), "that photo is not sent to the model");
  }

  {
    const box = await open({ now });
    await box.d.config({ kycCopy: { title: "Custom check", intro: "Bring your card." }, intakeCopy: { title: "Send a program", consent: "You can withdraw." } });
    const saved = await box.d.config();
    ok(saved.kycCopy.title === "Custom check" && saved.intakeCopy.title === "Send a program", "dashboard copy is stored on the desk");
    await box.d.ingest(ev(pub("a1"), "Hello"));
    ok(!bodies(box.g, pub("a1")).some((b) => b.wt === "kyc.challenge" || b.wt === "kyc.result"), "copy settings do not start a second KYC engine");
  }

  await kernelImage();
  console.log(pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
}

async function kernelImage() {
  for (const f of [
    "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
    "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
    "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
    "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "foundation/groups.js", "kernel.js",
  ]) (0, eval)(readFileSync(join(root, f), "utf8"));
  const { LT } = globalThis;
  const me = await LT.deriveIdentity(["mi4", "mi4", "mi4"], "mi4@x");
  const peer = await LT.deriveIdentity(["mi4p", "mi4p", "mi4p"], "mi4p@x");
  const k = await LT.Kernel.boot(me);
  k.port.stop();
  try { k.p2p.signal.close(); } catch (e) {}
  clearInterval(k._gcTimer);
  LT.Groups.mount(k);
  await k.groups.ready;
  if (LT.Desk) {
    k._desk = LT.Desk.mount(k);
    if (k._desk.ready) await k._desk.ready;
  }
  ok(k.groups.enabled() === false, "foundation starts disabled");
  k.emit("post", {
    peer: { pub: peer.pubHex, traceid: peer.traceid, authed: true },
    msg: { text: "Hello, is anyone there?", ts: Date.now() },
  });
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
  const quietIn = await k.call("foundation.help.chatIn", { from: peer.pubHex, tid: peer.traceid, text: "still off" });
  const quietQ = await k.call("foundation.help.queue");
  const quietTags = await k.trust.tagsOf(peer.pubHex);
  const quietBox = await k.call("foundation.desk.outbox");
  const groupTags = quietTags.filter((t) => t === "public" || t === "kyc" || t === "intake");
  ok(quietIn && quietIn.queued === false && quietQ.tickets.length === 0, "disabled node opens no ticket");
  ok(groupTags.length === 0, "disabled node assigns no tag");
  ok(quietBox.length === 0, "disabled node sends no reply");
  const bodies = [];
  globalThis.fetch = async (_url, opts) => {
    bodies.push(JSON.parse(opts.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "Plain answer." } }] }) };
  };
  const plain = await k.call("mi.prompt", { messages: [{ role: "user", content: "hi" }] });
  ok(plain.text === "Plain answer." && typeof bodies[0].messages[0].content === "string", "a text prompt stays a string");
  const img = "data:image/jpeg;base64,QQ==";
  await k.call("mi.prompt", {
    model: "openrouter/auto",
    messages: [{ role: "user", content: [{ type: "text", text: "look" }, { type: "image_url", image_url: { url: img } }] }],
  });
  const sent = bodies[1];
  ok(sent.model === "openrouter/auto" && sent.messages[0].content[1].type === "image_url" && sent.messages[0].content[1].image_url.url === img, "mi.prompt passes image_url parts through");
  await k.call("foundation.groups.apply", { enabled: true });
  const held = await k.call("foundation.help.chatIn", { from: peer.pubHex, tid: peer.traceid, text: "Verify my identity" });
  ok(held && held.queued === false && held.delivered === true, "help stays off and a direct chat still reaches the desk");
  const directPath = ["profile", peer.traceid, peer.pubHex, "to", me.traceid, me.pubHex, "m1"].join("\n");
  const otherTid = ["profile", peer.traceid, peer.pubHex, "to", "not-this-node", me.pubHex, "m2"].join("\n");
  await k.call("foundation.groups.apply", { enabled: true, services: { help: true, signal: true, push: true, kyc: true, intake: true } });
  k.emit("post", {
    claim: { path: otherTid, pub: peer.pubHex },
    peer: { pub: peer.pubHex, traceid: peer.traceid, authed: true },
    msg: { text: "Verify my identity", ts: Date.now() },
  });
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  const qWrong = await k.call("foundation.help.queue");
  ok(qWrong.tickets.length === 0, "a direct chat for another trace id is ignored");
  k.emit("post", {
    claim: { path: directPath, pub: peer.pubHex },
    peer: { pub: peer.pubHex, traceid: peer.traceid, authed: true },
    msg: { text: "Hello from the right thread", ts: Date.now() },
  });
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  const qRight = await k.call("foundation.help.queue");
  ok(qRight.tickets.some((t) => t.from === peer.pubHex), "a direct chat to this trace id is accepted");
  await k.call("foundation.groups.apply", { enabled: true, services: { help: true, signal: true, push: true, kyc: true, intake: true } });
  await k.call("foundation.help.chatIn", { from: peer.pubHex, tid: peer.traceid, text: "How do I begin?" });
  await k.call("foundation.desk.tick");
  const box = await k.call("foundation.desk.outbox");
  ok(box.some((m) => String(m.text).indexOf("\"wt\":\"menu\"") >= 0) && box.some((m) => String(m.text).indexOf("Plain answer") >= 0), "the optional handler answers a help ticket");
  const cfg = await k.call("foundation.desk.config");
  ok(cfg.visionModel === "openrouter/free" && cfg.visionFallback === "google/gemma-4-31b-it:free", "mounted desk uses the vision model and its fallback");
  const pkgPath = LT.miPackagePath("mi4");
  await k.db.remove(pkgPath);
  const first = await k.call("foundation.desk.ensureAgent");
  const second = await k.call("foundation.desk.ensureAgent");
  const saved = await k.db.resolveJSON(pkgPath);
  const list = await k.call("mi.list");
  const agents = await k.call("foundation.help.agents");
  ok(first.created === true && first.id === "mi4" && saved && saved.name === "Foundation Desk", "a service host installs mi4 from the package");
  ok(second.created === false && list.filter((a) => a.id === "mi4").length === 1, "installing mi4 again does not create another agent");
  ok(agents.desk.public === "mi4" && agents.desk.kyc === "mi4", "mi4 is assigned to public and kyc");
  const sender = await LT.deriveIdentity(["form-sender", "form-sender", "form-sender"], "form-sender@x");
  const stranger = await LT.deriveIdentity(["form-stranger", "form-stranger", "form-stranger"], "form-stranger@x");
  await k.trust.setPeer(sender.traceid, sender.pubHex, ["chat"], { laws: false });
  const law = "E:15:D:O:" + LT.threadTag(sender.pubHex);
  const thread = k.trust.chatPath(sender.traceid, sender.pubHex);
  await k.trust.setPathTags(thread, [law]);
  const formPath = thread.concat(["forms", "kyc-1", "capture-1"]);
  const mine = await k.trust.accessAt(formPath, sender.pubHex);
  const other = await k.trust.accessAt(formPath, stranger.pubHex);
  ok(mine.ok === true, "the form sender can read the attachment");
  ok(other.ok === false, "a stranger cannot read the form attachment");
}

main().catch((e) => {
  process.stderr.write("THROW: " + (e && e.stack || e) + "\n");
  process.exit(1);
});
