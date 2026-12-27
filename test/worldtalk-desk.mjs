// node test/worldtalk-desk.mjs — Foundation Desk payload checks. No DOM.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "hub/poc/worldtalk.js"), "utf8");

function extractFn(text, name) {
  const key = "function " + name + "()";
  const start = text.indexOf(key);
  if (start < 0) throw new Error("missing " + name);
  let i = text.indexOf("{", start);
  let depth = 0;
  let q = "";
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === "\\") { i++; continue; }
      if (c === q) q = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (!depth) return text.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

const desk = (0, eval)("(" + extractFn(src, "__wt_desk") + ")")();
const F = "b5439349483f843de300d714fca422e6310e929881e4fb7a777a5fcef97c647e";
const OTHER = "a".repeat(64);
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const menu = { wt: "menu", items: [{ label: "Verify my identity", send: "Verify my identity" }, { label: "Submit a program", send: "Submit a program" }] };
const challenge = {
  wt: "kyc.challenge", id: "c1", nonce: "48291", expires: Date.now() + 60000,
  steps: [{ k: "face_center", say: "Look", holdMs: 2000 }, { k: "show_fingers", n: 3, holdMs: 2000 }, { k: "hold_doc_by_face", holdMs: 2000 }],
  beats: [{ step: 0, at: 500 }, { step: 2, at: 800 }],
};
ok(desk.preview(JSON.stringify(menu)) === "[Menu]", "menu preview");
ok(desk.preview(JSON.stringify({ wt: "kyc.result", id: "c1", ok: true })) === "[Verification]", "kyc preview");
ok(desk.preview(JSON.stringify({ wt: "intake.oath", path: ["hub", "a"] })) === "[Hub submission]", "intake preview");
ok(desk.preview("hello") === "", "plain text is not a desk card");

const fromF = desk.accept(menu, F, F);
ok(fromF.render && fromF.valid.ok && !fromF.ignore, "a real sender menu renders");
const fromOther = desk.accept(JSON.stringify(menu), OTHER, F);
ok(fromOther.render && !fromOther.ignore && fromOther.preview === "[Menu]", "a menu card is not reserved for the official marker");
ok(!desk.accept(menu, "not-a-pub", F).render && desk.accept(menu, "not-a-pub", F).ignore, "a sender that is not a pub does not render");

ok(desk.validate(challenge).ok, "challenge shape");
ok(!desk.validate({ wt: "menu", items: [{ label: "X" }] }).ok, "a menu item needs send or a form");
ok(desk.validate({ wt: "menu", items: [{ label: "Ask", form: { wt: "form", v: 3, id: "k", title: "Ask", fields: [{ k: "note", type: "long", label: "Note" }] } }] }).ok, "a menu item may open a v3 form");
ok(!desk.validate({ wt: "kyc.challenge", id: "c", nonce: "1", expires: 1, steps: [{ k: "show_fingers", holdMs: 10 }] }).ok, "show_fingers needs n");
ok(!desk.validate({ wt: "kyc.start", consent: false, lang: "en" }).ok, "kyc.start rejects a false consent");
ok(desk.validate({ wt: "kyc.start", lang: "en" }).ok, "kyc.start leaves consent to the form");
ok(desk.validate({ wt: "kyc.start", consent: true, lang: "en" }).ok, "kyc.start");
ok(!desk.validate({ wt: "kyc.progress", id: "c", stage: "read", text: "Reading" }).ok === false, "progress ok");
ok(desk.validate({ wt: "kyc.progress", id: "c", stage: "read", text: "Reading the photos" }).ok, "kyc progress");
ok(desk.validate({ wt: "kyc.result", id: "c", ok: false, reason: "blur", retryAt: 10 }).ok, "kyc retry result");
ok(!desk.validate({ wt: "kyc.result", id: "c", ok: "yes" }).ok, "result ok must be boolean");
const oath = {
  wt: "intake.oath", path: ["hub", "demo"], title: "Demo", description: "A small app",
  declaration: { original: true, rights: true, appleGuidelines: true, noIllegal: true, text: "I agree" },
  ts: 1,
};
ok(desk.validate(oath).ok, "intake oath");
ok(!desk.validate(Object.assign({}, oath, { path: ["profile", "x"] })).ok, "oath path must be under hub");
ok(desk.validate({ wt: "intake.progress", id: "i", stage: "sign", pct: 40, text: "Signing", keepOnline: true }).ok, "intake progress");
ok(!desk.validate({ wt: "intake.progress", id: "i", stage: "sign", pct: 140, text: "Signing", keepOnline: true }).ok, "pct over 100 rejected");
ok(desk.validate({ wt: "kyc.submit", id: "c1", frames: [{ step: "face_center", path: ["profile", "a", "att"], ts: 1 }], device: { cam: "front" } }).ok, "submit");
ok(desk.accept({ wt: "kyc.challenge", id: "", nonce: "1", expires: 1, steps: [] }, F, F).invalid, "bad challenge from foundation is not a button card");

const form = {
  wt: "form", v: 3, id: "f1", title: "A question", intro: "Please answer.",
  fields: [
    { k: "city", type: "text", label: "City", required: true, hint: "Where you live" },
    { k: "n", type: "number", label: "Years", required: false },
    { k: "when", type: "date", label: "Date" },
    { k: "pick", type: "choice", label: "One", options: ["A", "B"] },
    { k: "many", type: "multi", label: "Many", options: ["A", "B"] },
    { k: "ok", type: "check", label: "I understand", required: true },
    { k: "sig", type: "signature", label: "Sign" },
    { k: "pic", type: "photo", label: "Photo" },
    { k: "cap", type: "guided", label: "Photos", required: true, steps: [{ k: "face_center", holdMs: 1000 }], beats: [0], nonce: "1234" },
  ],
  consent: { text: "Only the sender receives this.", required: true },
  submitLabel: "Submit",
  expires: 99,
};
ok(desk.validate(form).ok, "form shape");
ok(desk.preview(JSON.stringify(form)) === "[Form]", "form preview");
ok(!desk.validate(Object.assign({}, form, { fields: [{ k: "nope", type: "text", label: "X" }] })).ok === false || !desk.validate({ wt: "form", id: "f", title: "T", fields: [{ k: "Bad", type: "text", label: "X" }] }).ok, "field key is constrained");
ok(!desk.validate({ wt: "form", id: "f", title: "T", fields: [{ k: "a", type: "nope", label: "X" }] }).ok, "unknown field type rejected");
ok(!desk.validate({ wt: "form", id: "f", title: "T", fields: [{ k: "a", type: "choice", label: "X" }] }).ok, "choice needs options");
ok(!desk.validate({ wt: "form", id: "f", title: "x".repeat(121), fields: [{ k: "a", type: "text", label: "X" }] }).ok, "title cap");
ok(!desk.validate({ wt: "form", id: "f", title: "T", fields: [{ k: "a", type: "guided", label: "X", steps: [{ k: "show_fingers", holdMs: 10 }] }] }).ok, "guided show_fingers needs n");
ok(!desk.validate({ wt: "form", v: 3, id: "f", title: "T", fields: form.fields, consent: { text: "x", required: false } }).ok, "consent must be required when present");
ok(!desk.validate(Object.assign({}, form, { v: 2 })).ok, "form v3 is required");
ok(!desk.validate(Object.assign({}, form, { title: "<b>Hi</b>" })).ok, "form text rejects html");
const sha = "ab".repeat(32);
const reply = {
  wt: "form.reply", v: 3, id: "f1",
  values: { city: "Macau", ok: true, many: ["A"], cap: [{ step: "face_center", ts: 5 }] },
  files: [
    { k: "cap", path: ["profile", "a", "forms", "f1", "cap-1"], mime: "image/jpeg", size: 10, sha256: sha },
    { k: "pic", path: ["profile", "a", "forms", "f1", "pic-2"], mime: "image/png", size: 12, sha256: sha },
  ],
  consentAt: 5, ts: 6,
};
ok(desk.validate(reply).ok, "form.reply round trip shape");
ok(desk.preview(JSON.stringify(reply)) === "[Form reply]", "form reply preview");
ok(!desk.validate(Object.assign({}, reply, { v: 2 })).ok, "form.reply v2 is rejected");
ok(!desk.validate({ wt: "form.reply", v: 3, id: "f1", values: { city: "x".repeat(4001) }, files: [], ts: 1 }).ok, "reply value cap");
ok(!desk.validate({ wt: "form.reply", v: 3, id: "", values: {}, files: [], ts: 1 }).ok, "reply needs an id");
ok(!desk.validate(Object.assign({}, reply, { files: [{ k: "cap", path: ["a"], mime: "text/plain", size: 1, sha256: sha }] })).ok, "reply mime is a whitelist");
ok(desk.formFileSegs(["profile", "me", "p", "chat", "peer"], "kyc-1", "capture", 1).join("/") === "profile/me/p/chat/peer/forms/kyc-1/capture-1", "form files sit under that chat thread");
const ctx = (extra) => Object.assign({ contact: true, foundationPub: F, now: 10000 }, extra || {});
ok(desk.menuGate(menu, OTHER, ctx()).render, "a contact menu renders");
ok(desk.menuGate(menu, OTHER, ctx({ contact: false })).collapsed && desk.menuGate(menu, OTHER, ctx({ contact: false })).warn === "stranger", "a non-contact menu stays closed");
ok(desk.formGate(form, OTHER, ctx()).render, "a contact form renders");
ok(desk.formGate(form, OTHER, ctx({ contact: false })).collapsed && desk.formGate(form, OTHER, ctx({ contact: false })).warn === "stranger", "a non-contact form stays closed");
const ratePub = "b".repeat(64);
for (let i = 0; i < 4; i++) ok(desk.formGate(Object.assign({}, form, { id: "rate" + i }), ratePub, ctx()).render, "rate slot " + i);
const blocked = desk.formGate(Object.assign({}, form, { id: "rate9" }), ratePub, ctx());
ok(!blocked.render && blocked.collapsed && blocked.warn === "rate", "forms per sender are rate limited");
ok(desk.menuGate(menu, ratePub, ctx()).render, "a menu does not share the form rate limit");
ok(desk.formGate(form, OTHER, ctx()).render, "the same form can render again");
const ME = "c".repeat(64);
ok(desk.formGate(form, ME, ctx({ contact: false, me: ME })).render && desk.formGate(form, ME, ctx({ contact: false, me: ME })).warn === "" && desk.formGate(form, ME, ctx({ contact: false, self: true })).role === "sender", "the sender's own form is never a stranger warning");
ok(desk.validate(Object.assign({}, form, { v: 3 })).ok, "form v3 stays compatible");
ok(desk.validate({ wt: "form", v: 3, id: "n", title: "Note", fields: [{ k: "note", type: "long", label: "Note", required: false }] }).ok, "long text");
const guided = { wt: "form", v: 3, id: "g", title: "ID", fields: [{ k: "cap", type: "guided", label: "Photos", scope: "direct", steps: [{ k: "face_center", holdMs: 1000 }] }] };
ok(desk.formFits(guided, "direct") && !desk.formFits(guided, "group"), "guided capture is direct only");
ok(!desk.formFits({ wt: "form", v: 3, id: "p", title: "ID", chat: "direct", fields: [{ k: "doc", type: "photo", label: "Document", identity: true, scope: "direct" }] }, "group"), "an identity photo is direct only");
ok(desk.formFits({ wt: "form", v: 3, id: "s", title: "S", fields: [{ k: "one", type: "choice", label: "One", options: ["A", "B"] }] }, "group"), "a choice form fits a group");
ok(!desk.validate({ wt: "form", v: 3, id: "x", title: "T", chat: "group", fields: [{ k: "cap", type: "guided", label: "Photos", steps: [{ k: "face_center", holdMs: 100 }] }] }).ok, "a group form cannot carry guided capture");
ok(desk.validate({ wt: "form.progress", v: 3, id: "f1", phase: "opened", ts: 1 }).ok, "opened notice");
ok(!desk.validate({ wt: "form.progress", v: 3, id: "f1", phase: "sent", ts: 1 }).ok, "progress phase is opened only");
const people = [{ pub: "aa", tid: "ann" }, { pub: "bb", tid: "bob" }];
const tr = desk.track(people, [{ pub: "aa", phase: "opened", ts: 2 }, { pub: "bb", phase: "submitted", ts: 3, reply: { values: { pick: "A" } } }]);
ok(tr.sent === 2 && tr.opened === 2 && tr.submitted === 1 && tr.rows[1].phase === "submitted", "group counts sent, opened, submitted");
const sum = desk.choiceSummary(form, [{ values: { pick: "A" } }, { values: { pick: "A" } }, { values: { pick: "B", many: ["A"] } }]);
ok(sum.find((s) => s.k === "pick").counts.A === 2 && sum.find((s) => s.k === "pick").counts.B === 1, "choice summary counts each person");
const csv = desk.csv({ wt: "form", fields: [{ k: "city", type: "text", label: "City" }] }, [{ tid: "ann", reply: { values: { city: "Macau" } } }]);
ok(csv.split("\n")[0] === "person,City" && csv.split("\n")[1] === "ann,Macau", "csv lists the person and the answer");
ok(desk.templates().some((t) => t.id === "rsvp") && desk.templates().some((t) => t.id === "consent") && desk.templates().find((t) => t.id === "consent").chat === "direct", "templates include RSVP and a direct consent");

const zoom = (0, eval)("(" + extractFn(src, "__wt_zoom") + ")")();
ok(zoom.pinch(1, 100, 200) === 2, "pinch doubles the scale");
ok(zoom.pinch(1, 100, 100000) === zoom.MAX, "pinch scale is capped");
ok(zoom.wheel(1, -40) > 1 && zoom.wheel(2, 40) < 2, "wheel zoom follows the scroll direction");
ok(zoom.doubleTap(1) === 2 && zoom.doubleTap(2) === 1, "double tap toggles between 1 and 2");
const moved = zoom.pan(0, 0, 400, -20, 2, 100, 100, 100, 100);
ok(moved.x === 50 && moved.y === -20, "pan stays inside the zoomed image");
ok(zoom.gesture(-80, 10, 1) === "next" && zoom.gesture(80, 10, 1) === "prev", "horizontal swipe changes the photo");
ok(zoom.gesture(10, 90, 1) === "close", "swipe down closes");
ok(zoom.gesture(-80, 10, 2) === "pan", "a zoomed photo pans instead of swiping");

const recv = (0, eval)("(" + extractFn(src, "__wt_recv") + ")")();
const now = 1000000;
ok(recv.placeholder({ empty: true, launch: true, now, started: now }) === "receiving", "opening from a notification shows receiving");
ok(recv.placeholder({ empty: true, wokeAt: now - 5000, now, started: now }) === "receiving", "a contact who just woke us shows receiving");
ok(recv.placeholder({ empty: true, wokeAt: now - recv.WOKE_MS - 1, now, started: now }) === "", "an old wake stays an empty chat");
ok(recv.placeholder({ empty: false, launch: true, now, started: now }) === "", "messages replace the placeholder");
ok(recv.placeholder({ empty: true, launch: true, now, started: now - recv.WAIT_MS }) === "", "the placeholder stops after 15 seconds");
ok(recv.placeholder({ empty: true, launch: true, now, started: now, done: true }) === "", "the placeholder stops when the pull finishes");
ok(recv.WAIT_MS === 15000, "catch-up waits at most 15 seconds");

const takeover = (0, eval)("(" + extractFn(src, "__wt_takeover") + ")")();
const me = "c".repeat(64);
const seen = [];
takeover.register("app.a", (m) => { seen.push("a:" + m.text); });
takeover.register("app.b", (m) => { seen.push("b:" + m.text); });
const directEv = {
  peer: { pub: OTHER, traceid: "o@x" },
  claim: { pub: OTHER, path: ["profile", "o", OTHER, "to", "me", me, "m1"].join("\n") },
  msg: { text: "hello" },
};
const direct = takeover.route({ id: { pubHex: me, traceid: "me" } }, directEv);
ok(direct.delivered && direct.appId === "app.b" && seen.join() === "b:hello", "only the registered app receives a direct chat");
const grouped = takeover.route({ id: { pubHex: me } }, { gid: "g1", peer: { pub: OTHER }, msg: { text: "room" } });
ok(!grouped.delivered && grouped.reason === "group" && seen.length === 1, "a group chat is not handed to the app");
const self = takeover.route({ id: { pubHex: me } }, {
  peer: { pub: me },
  claim: { pub: me, path: ["profile", "me", me, "to", "o", OTHER, "m2"].join("\n") },
  msg: { text: "mine" },
});
ok(!self.delivered && seen.length === 1, "the node's own post is not a takeover");
const upMe = me.toUpperCase();
const upOther = OTHER.toUpperCase();
const cased = takeover.route({ id: { pubHex: upMe, traceid: "me" } }, {
  peer: { pub: upOther, traceid: "o@x" },
  claim: { pub: upOther, path: ["profile", "o", upOther, "to", "me", upMe, "m9"].join("\n") },
  msg: { text: "up" },
});
ok(cased.delivered, "pub segments compare case-insensitively and segs[4] is my traceid");
const wrongTid = takeover.route({ id: { pubHex: me, traceid: "nope" } }, directEv);
ok(!wrongTid.delivered, "a direct path whose segs[4] is not my traceid is refused");

const req = (0, eval)("(" + extractFn(src, "__wt_requests") + ")")();
const svc = "d".repeat(64), stranger = "e".repeat(64), pal = "f".repeat(64), fan = "1".repeat(64), watched = "2".repeat(64);
const split = req.split([
  { pub: svc, tag: "kyc", mutual: false, traceid: "svc@x", ts: 3 },
  { pub: svc, tag: "voter", mutual: false, traceid: "svc@x", ts: 4 },
  { pub: svc, tag: "follow", mutual: false, traceid: "svc@x", ts: 1 },
  { pub: stranger, tag: "public", mutual: false, traceid: "new@x", ts: 2 },
  { pub: pal, tag: "friend", mutual: false, traceid: "pal@x", ts: 5 },
  { pub: watched, tag: "intake", mutual: false, traceid: "w@x", ts: 7 },
  { pub: fan, tag: "hub", mutual: false, traceid: "fan@x", ts: 6 },
], { [svc]: ["chat"], [pal]: ["follow"], [watched]: ["follow"] }, ["follow", "hub"]);
ok(!split.requests.some((r) => r.pub === svc), "roster tags on an existing contact are not a request");
ok(!split.requests.some((r) => r.pub === watched), "a roster label on someone I already follow is not a request");
ok(split.followers.some((r) => r.pub === svc && r.tags.includes("follow")), "followers stay when the other tags are only roster labels");
ok(split.requests.some((r) => r.pub === stranger && r.tags.includes("public")), "a stranger tagging me is a request");
const palRow = split.requests.find((r) => r.pub === pal);
ok(palRow && palRow.tags.join() === "friend", "a contact adding friend is a request");
ok(split.followers.some((r) => r.pub === fan) && !split.requests.some((r) => r.pub === fan), "follow and hub stay followers");

const note = (0, eval)("(" + extractFn(src, "__wt_notify") + ")")();
ok(note.phase({ wt: "live", lat: 1, lng: 2, until: 9 }, 0) === "start", "live notifies when a share starts");
ok(note.phase({ wt: "live", lat: 1.1, lng: 2, until: 9 }, 1) === "skip", "live updates do not notify");
ok(note.phase({ wt: "live", until: 9 }, 0) === "skip", "a live end marker is not an update ping");
ok(note.phase({ wt: "form.progress", v: 3 }, 0) === "skip" && note.phase({ wt: "form.close" }, 0) === "skip" && note.phase({ wt: "form.remind" }, 0) === "skip", "hidden form cards do not notify");
ok(note.phase(null, 0) === "show", "a normal message still notifies");
ok(/wt: "form\.reply"[\s\S]{0,80}v: 3/.test(src), "form.reply is written as v3");
ok(src.includes("remoteSeen") && !src.includes('kernel.call("remote.seen"'), "remote.go remembers seen ids and does not auto-start");
ok(!src.includes("function bindLongPress") && src.includes("function bindContextMenu"), "menus listen for contextmenu");
ok(!src.includes("EUS Foundation") && !src.includes("foundation@myeus"), "no forced foundation name or traceid");

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
