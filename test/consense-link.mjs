// node test/consense-link.mjs — real multi-node tests for hub/consense/link.js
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

// Track object URL creation and revocation in Node to verify cleanup on close().
const createdUrls = new Set();
const revokedUrls = new Set();
let urlSeq = 0;
const origCreate = globalThis.URL && globalThis.URL.createObjectURL;
const origRevoke = globalThis.URL && globalThis.URL.revokeObjectURL;
if (globalThis.URL) {
  globalThis.URL.createObjectURL = () => {
    const u = "blob:test-" + (++urlSeq);
    createdUrls.add(u);
    return u;
  };
  globalThis.URL.revokeObjectURL = (u) => {
    revokedUrls.add(u);
  };
}

for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js", "core/social.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const linkSrcRaw = readFileSync(join(root, "hub/consense/link.js"), "utf8");
const linkBody = linkSrcRaw.slice(linkSrcRaw.indexOf("{", linkSrcRaw.indexOf("function")) + 1, linkSrcRaw.lastIndexOf("}"));

function openLinkMod(kernel, target = null) {
  const mod = new Function("kernel", "LT", "target", linkBody)(kernel, LT, target);
  return mod.open();
}

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(25); }
  return true;
};

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

/** Two authenticated peers wired frame-to-frame in memory. */
function wire(a, b) {
  const bAtA = { pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send: (h, p) => { setTimeout(() => b.frames.dispatch(aAtB, h, p), 0); return true; } };
  const aAtB = { pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send: (h, p) => { setTimeout(() => a.frames.dispatch(bAtA, h, p), 0); return true; } };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  a.emit("peer", bAtA);
  b.emit("peer", aAtB);
  return [bAtA, aAtB];
}
function unwire(a, b) {
  a.p2p.byPub.delete(b.id.pubHex);
  b.p2p.byPub.delete(a.id.pubHex);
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
}

function listenerSnapshot(k) {
  let bus = 0;
  for (const set of k._bus.values()) bus += set.size;
  let frames = 0;
  if (k.frames && k.frames._h) for (const set of k.frames._h.values()) frames += set.size;
  const watchers = k.db && k.db._watchers ? k.db._watchers.size : 0;
  return { bus, frames, watchers };
}

async function main() {
  const alice = await node("alice");
  const bob = await node("bob");
  const carol = await node("carol");
  const dave = await node("dave");
  const A = alice.id.pubHex, B = bob.id.pubHex, C = carol.id.pubHex, D = dave.id.pubHex;

  // ---- 1. Sandbox gate reachability for appStatePath("worldtalk") from guest "consense" ----
  const guestApp = { path: ["hub", "consense"], name: "consense", key: "hub/consense" };
  const wtStatePath = alice.appStatePath("worldtalk");
  await LT.Gate.exec(alice, guestApp, "db.writeJSON", [wtStatePath, {
    customUnknownField: { keep: "yes", n: 42 },
    remarks: { [B]: "Bobby" },
    read: {},
    drafts: {},
  }]);
  const readBackGate = await LT.Gate.exec(alice, guestApp, "db.resolveJSON", [wtStatePath]);
  ok(readBackGate && readBackGate.customUnknownField && readBackGate.customUnknownField.n === 42, "sandbox gate allows consense to read/write appStatePath('worldtalk')");
  const gateChatRoot = await LT.Gate.exec(alice, guestApp, "trust.chatRoot", [B, "bob@x"]);
  ok(Array.isArray(gateChatRoot) && gateChatRoot[0] === "profile", "sandbox gate allows trust.chatRoot");
  const gateChildren = await LT.Gate.exec(alice, guestApp, "ledger.childrenOf", [["profile"]]);
  ok(Array.isArray(gateChildren), "sandbox gate allows ledger.childrenOf");

  // Wire Alice <-> Bob <-> Carol
  wire(alice, bob);
  wire(alice, carol);
  wire(bob, carol);

  // Establish Alice <-> Bob and Alice <-> Carol friendships
  await alice.call("people.link", ["bob@x", B, "friend"]);
  await bob.call("people.link", ["alice@x", A, "friend"]);
  await alice.call("people.link", ["carol@x", C, "friend"]);
  await carol.call("people.link", ["alice@x", A, "friend"]);
  await bob.call("people.link", ["carol@x", C, "friend"]);
  await carol.call("people.link", ["bob@x", B, "friend"]);

  const snapBefore = listenerSnapshot(alice);
  const linkA = await openLinkMod(alice);
  const linkB = await openLinkMod(bob);
  const linkC = await openLinkMod(carol);

  // ---- 2. Contacts with no messages + notes-to-self + remarks + online ----
  const pplA0 = await linkA.people();
  ok(pplA0.some((p) => p.kind === "me" && p.key === A), "notes-to-self included as kind 'me'");
  const bobRow0 = pplA0.find((p) => p.key === B);
  ok(bobRow0 && bobRow0.kind === "dm" && bobRow0.name === "Bobby" && bobRow0.last === null && bobRow0.online === true, "contact with no messages appears with WorldTalk remark and online flag");

  // Notes-to-self send
  await linkA.send(A, { text: "Buy harbour tickets" });
  const meTh = await linkA.thread(A);
  ok(meTh.msgs.length === 1 && meTh.msgs[0].dir === "out" && meTh.msgs[0].text === "Buy harbour tickets", "notes-to-self round trip");

  // ---- 3. Message round trip + unread / read + read receipt + typing ----
  let bEvents = 0;
  const offB = linkB.on(() => { bEvents++; });
  await linkA.send(B, { text: "Hello Bob from ConSense!" });
  ok(await until(async () => (await linkB.thread(A)).msgs.length === 1), "Bob receives live message from Alice");
  await sleep(160);
  ok(bEvents >= 1, "coalesced listener fired on incoming message");
  offB();

  const bCounts1 = await linkB.counts();
  ok(bCounts1.unread === 1, "Bob has 1 unread message");
  const bPpl1 = await linkB.people();
  const aAtB1 = bPpl1.find((p) => p.key === A);
  ok(aAtB1 && aAtB1.unread === 1 && aAtB1.last && aAtB1.last.text === "Hello Bob from ConSense!", "Bob's people() shows unread and last preview");

  // Verify WorldTalk can read the exact path Alice wrote
  const wtMinePath = await alice.trust.chatRoot(B, "bob@x");
  const wtFeed = await alice.feed(wtMinePath);
  ok(wtFeed.some((m) => m.text === "Hello Bob from ConSense!"), "ConSense message is at WorldTalk's exact chatRoot path");

  // Bob marks read -> unread drops to 0 + read receipt written at WorldTalk's read path
  await linkB.read(A);
  const bCounts2 = await linkB.counts();
  ok(bCounts2.unread === 0, "read() clears unread count");
  const bReadPath = [...(await bob.trust.chatRoot(A, "alice@x")), "read"];
  const bReadDoc = await bob.db.resolveJSON(bReadPath);
  ok(bReadDoc && typeof bReadDoc.ts === "number" && bReadDoc.ts > 0, "read receipt written at WorldTalk read path");

  // Carry Bob's read receipt to Alice -> Alice sees readTs updated
  await carry(bob, alice, ["profile", "bob@x", B, "to", "alice@x", A]);
  ok(await until(async () => (await linkA.thread(B)).readTs >= bReadDoc.ts), "Alice observes Bob's read receipt via readTs");

  // Bob replies to Alice
  await linkB.send(A, { text: "Hi Alice!" });
  ok(await until(async () => (await linkA.thread(B)).msgs.length === 2), "Alice receives Bob's reply");

  // Typing frame round trip
  linkB.typing(A);
  ok(await until(async () => (await linkA.thread(B)).typing === true), "typing indicator propagates live");

  // ---- 4. WorldTalk-format interop (read WT JSON kinds + lazy image URL + zh localization + hiddenMsgs/clearedAt) ----
  const imgAttPath = [...(await bob.trust.chatRoot(A, "alice@x")), "att", "img-1"];
  await bob.db.write(imgAttPath, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { kind: "file", name: "pier.png", mime: "image/png" });
  await carry(bob, alice, ["profile", "bob@x", B, "to", "alice@x", A, "att"]);

  const wtKinds = [
    JSON.stringify({ wt: "text", text: "Quoted answer", re: { id: "m0", from: A, snippet: "Hello Bob" } }),
    JSON.stringify({ wt: "file", name: "pier.png", mime: "image/png", size: 8, path: imgAttPath }),
    JSON.stringify({ wt: "loc", lat: 22.2855, lng: 114.1577, label: "Victoria Harbour" }),
    JSON.stringify({ wt: "voice", name: "v1.m4a", mime: "audio/mp4", size: 100, path: imgAttPath, dur: 4.2 }),
    JSON.stringify({ wt: "form.progress", id: "f1", stage: "done", text: "ok" }),
    JSON.stringify({ wt: "kyc.result", id: "k1", ok: true }),
  ];
  for (const raw of wtKinds) {
    await bob.post(await bob.trust.chatRoot(A, "alice@x"), raw, { pub: A, tid: "alice@x" });
  }
  ok(await until(async () => (await linkA.thread(B)).msgs.length >= 2 + wtKinds.length), "Alice receives all WorldTalk JSON message kinds");

  const thInterop1 = await linkA.thread(B);
  const quoted = thInterop1.msgs.find((m) => m.kind === "text" && m.text === "Quoted answer");
  ok(quoted && quoted.re && quoted.re.id === "m0" && quoted.re.text === "Hello Bob" && !quoted.text.startsWith("> "), "wt:text with quote exposes re separately and clean text without prefix");

  // Send a quoted reply from ConSense -> WorldTalk wire format on disk + clean re on receiver
  await linkA.send(B, { text: "Reply back", re: { id: quoted.id, text: "Quoted answer" } });
  const aFeedAfterRe = await alice.feed(await alice.trust.chatRoot(B, "bob@x"));
  const reWire = JSON.parse(aFeedAfterRe[aFeedAfterRe.length - 1].text);
  ok(reWire.wt === "text" && reWire.text === "Reply back" && reWire.re && reWire.re.id === quoted.id && reWire.re.from === B && reWire.re.snippet === "Quoted answer",
    "send({text, re}) writes WorldTalk quote wire format");
  ok(await until(async () => (await linkB.thread(A)).msgs.some((m) => m.text === "Reply back" && m.re && m.re.id === quoted.id && m.re.text === "Quoted answer")),
    "receiver thread() exposes re:{id,text} separately");

  // hide(key, id) + forward(key, id, toKey) (text + image attachment re-stored for new recipient) + alias(pub, name)
  const imgMsgAtA = thInterop1.msgs.find((m) => m.kind === "image");
  await linkA.forward(B, imgMsgAtA.id, C);
  ok(await until(async () => (await linkC.thread(A)).msgs.some((m) => m.kind === "image" && m.name === "pier.png")),
    "forward() re-stores image attachment under new recipient chatRoot and delivers it");
  const cFeedFromA = await alice.feed(await alice.trust.chatRoot(C, "carol@x"));
  const fwdWt = JSON.parse(cFeedFromA[cFeedFromA.length - 1].text);
  ok(fwdWt.wt === "file" && Array.isArray(fwdWt.path) && fwdWt.path.includes(C) && !fwdWt.path.includes(B),
    "forwarded attachment stored at recipient-scoped path");
  const fwdBytes = await alice.db.resolve(fwdWt.path);
  ok(fwdBytes && fwdBytes.byteLength === 8, "forwarded attachment bytes present at new path");

  await linkA.hide(B, quoted.id);
  ok(!(await linkA.thread(B)).msgs.some((m) => m.id === quoted.id), "hide(key, id) removes message from thread()");
  ok(((await alice.db.resolveJSON(wtStatePath)).hiddenMsgs[B] || {})[quoted.id] === 1, "hide() persists to WorldTalk hiddenMsgs");

  await linkA.alias(C, "Carol Harbour");
  const carolAliased = (await linkA.people()).find((p) => p.key === C);
  ok(carolAliased && carolAliased.alias === "Carol Harbour" && carolAliased.name === "Carol Harbour", "alias() updates remarks and exposes alias + name on people()");
  await linkA.alias(C, "");
  const carolUnaliased = (await linkA.people()).find((p) => p.key === C);
  ok(carolUnaliased && carolUnaliased.alias === "" && carolUnaliased.name === "carol@x", "alias(pub, '') clears remark");
  const placeM = thInterop1.msgs.find((m) => m.kind === "place");
  ok(placeM && placeM.text.includes("Victoria Harbour"), "wt:loc maps to kind 'place'");
  const voiceM = thInterop1.msgs.find((m) => m.kind === "voice");
  ok(voiceM && voiceM.text.includes("4s"), "wt:voice maps to kind 'voice'");
  const noteMsgs = thInterop1.msgs.filter((m) => m.kind === "note");
  ok(noteMsgs.length >= 2, "system-like wt items (form.progress, kyc.result) map to kind 'note'");

  // Lazy image URL resolves asynchronously
  ok(await until(async () => {
    const t = await linkA.thread(B);
    const img = t.msgs.find((m) => m.kind === "image");
    return !!(img && img.url && img.url.startsWith("blob:test-"));
  }), "image attachment gets lazily resolved object URL");

  // UI language previews: en / zh-tw / zh-cn
  const prevLang = LT.ui && LT.ui.lang;
  if (LT.ui) {
    await bob.post(await bob.trust.chatRoot(A, "alice@x"), JSON.stringify({ wt: "voice", name: "v2.m4a", mime: "audio/mp4", size: 50, path: imgAttPath, dur: 2 }), { pub: A, tid: "alice@x" });
    ok(await until(async () => (await linkA.thread(B)).msgs.length >= 3 + wtKinds.length), "voice message arrived for lang test");
    LT.ui.lang = "zh-TW";
    await linkA.flag(B, "mute", false); // trigger rebuild
    const twRow = (await linkA.people()).find((p) => p.key === B);
    ok(twRow && twRow.last && twRow.last.text === "[語音]", "zh-TW preview localized");
    LT.ui.lang = "zh-CN";
    await linkA.flag(B, "mute", false);
    const cnRow = (await linkA.people()).find((p) => p.key === B);
    ok(cnRow && cnRow.last && cnRow.last.text === "[语音]", "zh-CN preview localized");
    LT.ui.lang = "en";
    await linkA.flag(B, "mute", false);
    const enRow = (await linkA.people()).find((p) => p.key === B);
    ok(enRow && enRow.last && enRow.last.text === "[Voice]", "en preview localized");
    LT.ui.lang = prevLang;
  }

  // ---- 5. Drafts + pin / mute ----
  await linkA.draft(B, "Drafting something");
  const bobDraftRow = (await linkA.people()).find((p) => p.key === B);
  ok(bobDraftRow && bobDraftRow.draft === "Drafting something", "draft stored and returned in people()");
  const stAfterDraft = await alice.db.resolveJSON(wtStatePath);
  ok(stAfterDraft.drafts[B] === "Drafting something", "draft persisted in WorldTalk state doc");
  ok(stAfterDraft.customUnknownField && stAfterDraft.customUnknownField.n === 42, "unknown state field preserved across writes");
  await linkA.draft(B, "");
  ok(((await linkA.people()).find((p) => p.key === B)).draft === "", "empty draft cleared");

  // ---- 6. Group create / join / send / edit / leave (3+ nodes) ----
  const gid = await linkA.group("Harbour Crew", [B, C]);
  ok(typeof gid === "string" && gid.length === 12, "group() creates a group and returns gid");
  const grpAtA = (await linkA.people()).find((p) => p.kind === "group" && p.key === gid);
  ok(grpAtA && grpAtA.mine === true && grpAtA.members.length === 3 && grpAtA.members.some((m) => m.pub === A && m.me === true) && grpAtA.members.some((m) => m.pub === B && m.me === false),
    "creator group row carries mine:true and members carry me:true/false");

  // Bob & Carol receive ginv in their DM with Alice and join via openItem
  ok(await until(async () => (await linkB.thread(A)).msgs.some((m) => m.kind === "ginv")), "Bob receives ginv invite");
  ok(await until(async () => (await linkC.thread(A)).msgs.some((m) => m.kind === "ginv")), "Carol receives ginv invite");
  const invB = (await linkB.thread(A)).msgs.find((m) => m.kind === "ginv");
  const invC = (await linkC.thread(A)).msgs.find((m) => m.kind === "ginv");
  await linkB.openItem(A, invB.id);
  await linkC.openItem(A, invC.id);
  const grpAtB = (await linkB.people()).find((p) => p.kind === "group" && p.key === gid);
  ok(grpAtB && grpAtB.mine === false && grpAtB.members.some((m) => m.pub === B && m.me === true), "Bob joins group with mine:false and me:true on self");
  ok((await linkC.people()).some((p) => p.kind === "group" && p.key === gid), "Carol joins group via openItem");

  // Non-owner cannot edit group
  let nonOwnerErr = "";
  try { await linkB.edit(gid, { name: "Hijack" }); } catch (e) { nonOwnerErr = String(e.message || e); }
  ok(/owner/.test(nonOwnerErr), "non-owner edit() is rejected");

  // Owner renames group and removes Bob (then re-adds Bob)
  await linkA.edit(gid, { name: "Pier Crew", remove: [B] });
  await carry(alice, bob, ["profile", "alice@x", A, "groups", gid]);
  await carry(alice, carol, ["profile", "alice@x", A, "groups", gid]);
  ok(((await linkA.people()).find((p) => p.key === gid)).name === "Pier Crew", "edit({name}) renames group on owner");
  ok(await until(async () => ((await linkC.people()).find((p) => p.key === gid) || {}).name === "Pier Crew"), "gupd + meta updates group name on member");
  ok(await until(async () => !(await linkB.people()).some((p) => p.key === gid)), "removed member reconciles and drops group");
  ok((await bob.call("people.tagsOf", A)).includes("friend"), "removed member keeps friend tag intact");

  // Owner re-adds Bob -> Bob receives fresh ginv and rejoins
  await linkA.edit(gid, { add: [B] });
  ok(await until(async () => (await linkB.thread(A)).msgs.filter((m) => m.kind === "ginv").length >= 2), "edit({add}) sends ginv to added member");
  const invB2 = (await linkB.thread(A)).msgs.filter((m) => m.kind === "ginv").pop();
  await linkB.openItem(A, invB2.id);
  ok((await linkB.people()).some((p) => p.key === gid), "re-added member joins group");

  // Bob posts to the group; Alice & Carol receive it
  await linkB.send(gid, { text: "Tide is turning!" });
  ok(await until(async () => (await linkA.thread(gid)).msgs.some((m) => m.text === "Tide is turning!")), "Alice receives Bob's group message");
  ok(await until(async () => (await linkC.thread(gid)).msgs.some((m) => m.text === "Tide is turning!")), "Carol receives Bob's group message");
  const gMsgAtA = (await linkA.thread(gid)).msgs.find((m) => m.text === "Tide is turning!");
  ok(gMsgAtA && gMsgAtA.who && gMsgAtA.who.pub === B && gMsgAtA.who.name === "Bobby", "group message carries sender who");

  // Bob leaves group; his 'friend' tag with Alice stays intact, 'g-<gid>' removed, Alice sees note
  await linkB.leaveGroup(gid);
  ok(!(await linkB.people()).some((p) => p.key === gid), "group removed from Bob's people() after leaveGroup");
  const bTagsForA = await bob.call("people.tagsOf", A);
  ok(bTagsForA.includes("friend") && !bTagsForA.includes("g-" + gid), "leaveGroup removes g-<gid> while preserving friend tag");
  ok(await until(async () => (await linkA.thread(gid)).msgs.some((m) => m.kind === "note")), "Alice receives gleave as kind 'note'");

  // Owner leaving a separate group updates meta to exclude self; remaining member keeps group
  const gidOwn = await linkA.group("Solo Exit", [C]);
  ok(await until(async () => (await linkC.thread(A)).msgs.some((m) => m.kind === "ginv" && m.name === "Solo Exit")), "Carol gets invite to Solo Exit");
  await linkC.openItem(A, (await linkC.thread(A)).msgs.find((m) => m.kind === "ginv" && m.name === "Solo Exit").id);
  await linkA.leaveGroup(gidOwn);
  const leftMeta = await alice.db.resolveJSON(["profile", "alice@x", A, "groups", gidOwn, "meta"]);
  ok(leftMeta && !leftMeta.members.some((m) => m.pub === A) && leftMeta.members.some((m) => m.pub === C), "owner leaveGroup updates meta removing owner while keeping remaining members");
  await carry(alice, carol, ["profile", "alice@x", A, "groups", gidOwn]);
  ok(await until(async () => {
    const g = (await linkC.people()).find((p) => p.key === gidOwn);
    return !!(g && g.members.length === 1 && g.members[0].pub === C);
  }), "remaining member reconciles after owner leaves");

  // ---- 7. Tags never emptied (keep 'chat') & preserve g-<gid> ----
  await linkA.setTags(C, []);
  const aTagsForC = await alice.call("people.tagsOf", C);
  ok(aTagsForC.includes("chat") && aTagsForC.includes("g-" + gid), "setTags([]) keeps 'chat' and preserves group tag g-<gid>");
  await linkA.setTags(C, ["friend", "team"]);
  const tagsList = await linkA.tags();
  ok(tagsList.some((t) => t.tag === "team" && t.n === 1), "tags() includes custom circle tag with count");

  // ---- 8. Request accept & dismiss + inbox().kin ----
  const eve = await node("eve");
  const E = eve.id.pubHex;
  await dave.call("people.link", ["alice@x", A, "friend"]);
  await eve.call("people.link", ["alice@x", A, "friend"]);
  await carry(dave, alice, ["contact", "dave@x", D]);
  await carry(eve, alice, ["contact", "eve@x", E]);

  const ib1 = await linkA.inbox();
  ok(ib1.requests.some((r) => r.pub === D) && ib1.requests.some((r) => r.pub === E), "incoming friend requests appear in inbox()");
  ok((await linkA.counts()).asks >= 2, "counts().asks includes incoming requests");

  // Dismiss Eve
  await linkA.dismiss(E);
  const ib2 = await linkA.inbox();
  ok(!ib2.requests.some((r) => r.pub === E) && ib2.requests.some((r) => r.pub === D), "dismiss() hides request with matching tag sig");

  // Accept Dave
  wire(alice, dave);
  await linkA.accept(D);
  const ib3 = await linkA.inbox();
  ok(!ib3.requests.some((r) => r.pub === D), "accept() clears request from inbox");
  ok((await alice.call("people.tagsOf", D)).includes("friend"), "accept() links peer as friend");
  ok((await linkA.people()).some((p) => p.key === D), "accepted peer appears in people()");

  // inbox().kin reads bond.kin().asks when present, else []
  ok(Array.isArray(ib3.kin) && ib3.kin.length === 0, "inbox().kin is [] when bond.kin absent");
  alice.svc("bond", { kin: () => ({ guards: [], mine: null, asks: [{ id: "kin-1", pub: B, tid: "bob@x", ts: Date.now() }] }) });
  const ibKin = await linkA.inbox();
  ok(ibKin.kin.length === 1 && ibKin.kin[0].id === "kin-1" && ibKin.kin[0].name === "Bobby", "inbox().kin reads bond.kin().asks when present");
  ok((await linkA.counts()).asks === 1, "counts().asks includes kin asks");

  // ---- 9. setApp / relation: talk, topic, market switches + real topic/market view filters ----
  const relB = await linkA.relation(B);
  ok(relB.apps.map((a) => a.id).join(",") === "talk,topic,market" && relB.apps.every((a) => a.on === true),
    "relation() returns active switches: talk, topic, market");
  const tagsBeforeSwitch = (await alice.call("people.tagsOf", B)).slice().sort();
  const deniedBeforeSwitch = await alice.call("net.denied");

  // Bob creates a Topic post and a Market offer; carry both to Alice
  const bPost = await bob.call("topic.post", { kind: "note", subject: "harbour-notes", text: "Bob ferry schedule update" });
  const cPost = await carol.call("topic.post", { kind: "note", subject: "harbour-notes", text: "Carol pier coffee open" });
  await carry(bob, alice, ["topic"]);
  await carry(carol, alice, ["topic"]);
  const bOffer = await bob.call("market.post", { side: "offer", kind: "goods", title: "Fresh harbour figs", text: "Picked this morning", price: { amt: 12, cur: "USD" } });
  const cOffer = await carol.call("market.post", { side: "offer", kind: "goods", title: "Fresh harbour bread", text: "Warm sourdough", price: { amt: 8, cur: "USD" } });
  await carry(bob, alice, ["market"]);
  await carry(carol, alice, ["market"]);
  await sleep(100);

  const tpBefore = await alice.call("topic.list", { path: ["topic", bPost.path[1]], scope: "all", sort: "new", limit: 20 });
  const mkBefore = await alice.call("market.feed", { side: "offer", limit: 20 });
  ok(tpBefore.items.some((x) => x.author.pub === B) && tpBefore.items.some((x) => x.author.pub === C), "topic.list initially shows both Bob and Carol");
  ok(mkBefore.items.some((x) => x.author.pub === B) && mkBefore.items.some((x) => x.author.pub === C), "market.feed initially shows both Bob and Carol");

  await linkA.setApp(B, "talk", false);
  await linkA.setApp(B, "topic", false);
  const tagsAfterSwitch = (await alice.call("people.tagsOf", B)).slice().sort();
  const deniedAfterSwitch = await alice.call("net.denied");
  ok(JSON.stringify(tagsBeforeSwitch) === JSON.stringify(tagsAfterSwitch), "setApp leaves people tags completely unchanged");
  ok(deniedBeforeSwitch.length === 0 && deniedAfterSwitch.length === 0, "setApp leaves net.denied completely unchanged");

  // Topic filtered locally for Bob only; Market still shows Bob!
  const tpAfterOff = await alice.call("topic.list", { path: ["topic", bPost.path[1]], scope: "all", sort: "new", limit: 20 });
  const tpScanOff = await alice.call("topic.scan", { scope: "all", sort: "smart", limit: 20 });
  const tpSearchOff = await alice.call("topic.search", { q: "ferry", scope: "all" });
  const mkStillOn = await alice.call("market.feed", { side: "offer", limit: 20 });
  ok(!tpAfterOff.items.some((x) => x.author.pub === B) && tpAfterOff.items.some((x) => x.author.pub === C), "setApp('topic', false) hides Bob from topic.list only");
  ok(!tpScanOff.items.some((x) => x.author.pub === B) && !tpSearchOff.posts.some((x) => x.author.pub === B), "setApp('topic', false) hides Bob from topic.scan and topic.search");
  ok(mkStillOn.items.some((x) => x.author.pub === B), "topic switch does not affect market");

  // Market switch hides Bob from market.feed & market.match, and turning both back on restores them
  await linkA.setApp(B, "market", false);
  const mkAfterOff = await alice.call("market.feed", { side: "offer", limit: 20 });
  const mkMatchOff = await alice.call("market.match", { draft: { side: "ask", kind: "goods", title: "harbour figs" } });
  ok(!mkAfterOff.items.some((x) => x.author.pub === B) && mkAfterOff.items.some((x) => x.author.pub === C), "setApp('market', false) hides Bob from market.feed only");
  ok(!mkMatchOff.some((x) => x.card.author.pub === B), "setApp('market', false) hides Bob from market.match");
  await linkA.setApp(B, "topic", true);
  await linkA.setApp(B, "market", true);
  const tpRestored = await alice.call("topic.list", { path: ["topic", bPost.path[1]], scope: "all", sort: "new", limit: 20 });
  const mkRestored = await alice.call("market.feed", { side: "offer", limit: 20 });
  ok(tpRestored.items.some((x) => x.author.pub === B) && mkRestored.items.some((x) => x.author.pub === B), "turning topic and market back on restores Bob's posts and offers");

  // Keep variable referenced so linter/readers see both offers were exercised
  ok(!!cPost.path && !!bOffer.key && !!cOffer.key, "topic & market fixtures created");

  const stSwitched = await alice.db.resolveJSON(wtStatePath);
  ok(!stSwitched.blocked[B], "setApp('talk', false) does not write to WorldTalk blocked");
  ok(stSwitched.apps && stSwitched.apps.talk && stSwitched.apps.talk[B] === false, "setApp('talk', false) stored in state.apps.talk");
  ok(!(stSwitched.apps && stSwitched.apps.topic && stSwitched.apps.topic[B] === false), "setApp('topic', true) removed state.apps.topic entry");
  const bobOffRow = (await linkA.people()).find((p) => p.key === B);
  ok(bobOffRow && bobOffRow.last === null && bobOffRow.unread === 0 && bobOffRow.muted === true, "talk off hides preview/unread and mutes notifications while keeping person visible");
  ok((await linkA.thread(B)).msgs.length === 0, "talk off hides thread messages");

  // Message arriving while talk is off stays quiet, then appears once talk is turned back on
  await bob.post(await bob.trust.chatRoot(A, "alice@x"), "While quiet", { pub: A, tid: "alice@x" });
  await sleep(120);
  ok(((await linkA.people()).find((p) => p.key === B)).unread === 0, "message arriving while talk off adds 0 unread");
  await linkA.setApp(B, "talk", true);
  ok((await linkA.thread(B)).msgs.some((m) => m.text === "While quiet"), "turning talk back on restores messages");

  // ---- 10. Concurrent state writes keep ALL mutations ----
  await Promise.all([
    linkA.flag(B, "pin", true),
    linkA.flag(C, "mute", true),
    linkA.draft(B, "concurrent-b"),
    linkA.draft(C, "concurrent-c"),
    linkA.setApp(D, "talk", false),
  ]);
  const stConc = await alice.db.resolveJSON(wtStatePath);
  ok(!!stConc.pinned[B] && !!stConc.muted[C] && stConc.drafts[B] === "concurrent-b" && stConc.drafts[C] === "concurrent-c" && stConc.apps.talk[D] === false,
    "concurrent state writes preserve every mutation without losing data");
  ok(stConc.customUnknownField && stConc.customUnknownField.n === 42, "concurrent writes still preserve unknown fields");

  // Verify pinned sorts first and muted is excluded from counts().unread
  const pplPinned = await linkA.people();
  ok(pplPinned[0].key === B && pplPinned[0].pinned === true, "pinned person sorts first");
  await carol.post(await carol.trust.chatRoot(A, "alice@x"), "Quiet ping", { pub: A, tid: "alice@x" });
  await sleep(150);
  const cMutedRow = (await linkA.people()).find((p) => p.key === C);
  ok(cMutedRow && cMutedRow.muted === true && cMutedRow.unread >= 1, "muted row tracks unread locally");
  await linkA.read(B);
  await linkA.read(gid);
  ok((await linkA.counts()).unread === 0, "muted thread excluded from counts().unread");

  // ---- 11. me() and saveMe() ----
  await alice.db.writeJSON(["profile", "alice@x", A, "social.json"], { name: "Old", avatar: "data:image/png;base64,AA==", about: "" });
  await linkA.saveMe({ name: "Alice Wong", about: "Harbour maps" });
  const meInfo = await linkA.me();
  ok(meInfo.name === "Alice Wong" && meInfo.about === "Harbour maps" && meInfo.pub === A, "saveMe + me() round trip");
  const rawSocial = await alice.db.resolveJSON(["profile", "alice@x", A, "social.json"]);
  ok(rawSocial.avatar === "data:image/png;base64,AA==", "saveMe preserves existing avatar field");

  // ---- 11b. WorldTalk hiddenMsgs & clearedAt + find / meet / call / attach / openItem ----
  const thBeforeHide = await linkA.thread(B);
  const firstId = thBeforeHide.msgs[0].id;
  const stForHide = await alice.db.resolveJSON(wtStatePath);
  stForHide.hiddenMsgs = Object.assign({}, stForHide.hiddenMsgs, { [B]: { [firstId]: 1 } });
  await alice.db.writeJSON(wtStatePath, stForHide, null, { claimTs: Date.now() + 50 });
  ok(await until(async () => !(await linkA.thread(B)).msgs.some((m) => m.id === firstId)), "WorldTalk hiddenMsgs hides specific message");

  const clearTs = thBeforeHide.msgs[thBeforeHide.msgs.length - 1].ts;
  stForHide.clearedAt = Object.assign({}, stForHide.clearedAt, { [B]: clearTs });
  await alice.db.writeJSON(wtStatePath, stForHide, null, { claimTs: Date.now() + 100 });
  ok(await until(async () => (await linkA.thread(B)).msgs.length === 0), "WorldTalk clearedAt hides messages up to timestamp");

  // find() & meet()
  const cardHits = await linkA.find("eve@x/" + E);
  ok(cardHits.length === 1 && cardHits[0].pub === E && cardHits[0].tid === "eve@x", "find() parses tid/pub card");
  await linkA.meet(cardHits[0]);
  ok((await linkA.people()).some((p) => p.key === E), "meet() adds contact and exposes in people()");

  // call() delegates to media.call with WorldTalk shape
  let callArgs = null;
  alice.svc("media", {
    call: (p) => { callArgs = p; return { room: "r1" }; },
    invites: () => [],
    join: () => ({ ok: true }),
  });
  await linkA.call(B, true);
  ok(callArgs && callArgs.video === true && callArgs.peers.length === 1 && callArgs.peers[0].pub === B, "call() invokes media.call for DM");
  await linkA.call(gid, false);
  ok(callArgs && callArgs.video === false && callArgs.gid === gid && callArgs.title === "Pier Crew", "call() invokes media.call for group");

  // attach("place") and attach("voice") write WorldTalk-compatible wt JSON + openItem works
  alice.svc("geo", { once: () => ({ lat: 22.3193, lng: 114.1694, city: "Kowloon" }) });
  await linkA.attach(C, "place");
  const cTh1 = await linkA.thread(C);
  const sentLoc = cTh1.msgs.find((m) => m.kind === "place" && m.text.includes("Kowloon"));
  ok(!!sentLoc, "attach('place') posts WorldTalk wt:loc message");

  let openedUrl = "";
  alice.svc("device", { openUrl: (u) => { openedUrl = u; return true; }, copy: () => true });
  const locOpened = await linkA.openItem(C, sentLoc.id);
  ok(locOpened && locOpened.lat === 22.3193 && openedUrl.includes("22.3193"), "openItem() opens pinned location");

  const origChoice = LT.ui && LT.ui.choice;
  if (LT.ui) LT.ui.choice = async () => "send";
  alice.svc("mic", {
    start: () => ({ on: true }),
    stop: () => ({ bytes: new Uint8Array([1, 2, 3, 4]), mime: "audio/mp4", ms: 2400 }),
    cancel: () => true,
  });
  await linkA.attach(C, "voice");
  if (LT.ui) LT.ui.choice = origChoice;
  const cTh2 = await linkA.thread(C);
  const sentVoice = cTh2.msgs.find((m) => m.kind === "voice");
  ok(!!sentVoice && sentVoice.text.includes("2s"), "attach('voice') writes att blob and posts WorldTalk wt:voice message");
  const voiceOpened = await linkA.openItem(C, sentVoice.id);
  ok(voiceOpened && voiceOpened.url && voiceOpened.url.startsWith("blob:test-"), "openItem() resolves voice blob URL");

  // relation() vouchers from carried vouch docs
  await bob.trust.publishVouch(["friend"]);
  await carry(bob, alice, ["contact", "bob@x", B, "vouch"]);
  const relC = await linkA.relation(C);
  ok(relC.of >= 1 && relC.vouchers.some((v) => v.pub === B), "relation() returns circle vouchers and count");

  // ---- 11c. Missed messages: offline -> online catch-up without blocking UI ----
  unwire(alice, bob);
  await linkA.send(B, { text: "Missed while Bob offline" });
  await sleep(100);
  ok(!(await linkB.thread(A)).msgs.some((m) => m.text === "Missed while Bob offline"), "message does not arrive while Bob is offline");
  // Bob returns online -> peer reconnect flushes pending push & catchUpThread pulls cleanly
  wire(alice, bob);
  ok(await until(async () => (await linkB.thread(A)).msgs.some((m) => m.text === "Missed while Bob offline")),
    "missed message arrives automatically when peer returns online");

  // Also test pure pull path (Port wantpaths via catchUpThread on thread() open when sender has no pendingPush)
  const f1 = await node("off1");
  const f2 = await node("off2");
  const F1 = f1.id.pubHex, F2 = f2.id.pubHex;
  await f1.call("people.link", ["off2@x", F2, "friend"]);
  await f2.call("people.link", ["off1@x", F1, "friend"]);
  const lk1 = await openLinkMod(f1);
  const lk2 = await openLinkMod(f2);
  // Meet (sets chat laws) and exchange Port policies while online, then go offline!
  await lk1.meet({ pub: F2, tid: "off2@x" });
  await lk2.meet({ pub: F1, tid: "off1@x" });
  wire(f1, f2);
  await f1.port.noticePeer(F2);
  await f2.port.noticePeer(F1);
  await sleep(150);
  unwire(f1, f2);
  // Post on f1 while offline, then close lk1 so sender has NO pendingPush!
  await lk1.send(F2, { text: "Offline seed 1" });
  lk1.close();
  // Reconnect and open thread on lk2: catchUpThread pulls purely over Port (wantpaths + blobs) non-blockingly
  wire(f1, f2);
  await f1.port.noticePeer(F2);
  await f2.port.noticePeer(F1);
  const thF2Before = await lk2.thread(F1);
  ok(thF2Before && Array.isArray(thF2Before.msgs), "thread() returns immediately without blocking on catchUpThread");
  ok(await until(async () => (await lk2.thread(F1)).msgs.some((m) => m.text === "Offline seed 1"), 4000),
    "catchUpThread pulls missed message over Port when talk opens after reconnect");
  lk2.close();
  f1.port.stop();
  f2.port.stop();

  // ---- 11d. Legacy WorldTalk block: hidden by default, searchable via find(), unblocked via setApp('talk', true) ----
  const zed = await node("zed");
  const Z = zed.id.pubHex;
  const stBlk = await alice.db.resolveJSON(wtStatePath);
  stBlk.blocked = Object.assign({}, stBlk.blocked, { [Z]: { tid: "zed@x", ts: Date.now() } });
  await alice.db.writeJSON(wtStatePath, stBlk, null, { claimTs: Date.now() + 200 });
  await alice.call("net.deny", [Z]);
  await sleep(60);
  ok(!(await linkA.people()).some((p) => p.key === Z), "WorldTalk-blocked peer stays hidden in default people()");
  const zFound = await linkA.find("zed@x");
  ok(zFound.length === 1 && zFound[0].pub === Z && zFound[0].blocked === true, "WorldTalk-blocked peer is reachable via find()");
  ok((await linkA.people({ includeBlocked: true })).some((p) => p.key === Z && p.blocked === true), "people({includeBlocked:true}) exposes blocked peer");
  const zRelOff = await linkA.relation(Z);
  ok(zRelOff.apps.find((a) => a.id === "talk").on === false, "relation(pub) exposes talk switch as off for WorldTalk-blocked peer");
  ok((await alice.call("net.denied")).includes(Z), "net.denied contains legacy blocked pub before unblock");
  await linkA.setApp(Z, "talk", true);
  ok(!(await alice.call("net.denied")).includes(Z), "setApp(pub, 'talk', true) calls net.allow and clears net.denied");
  ok(!((await alice.db.resolveJSON(wtStatePath)).blocked || {})[Z], "setApp(pub, 'talk', true) removes legacy blocked entry");
  ok((await linkA.people()).some((p) => p.key === Z), "unblocked peer becomes visible in people()");
  ok((await linkA.relation(Z)).apps.find((a) => a.id === "talk").on === true, "relation(pub) talk switch is now on");

  // ---- 12. close() leaves zero listeners and revokes all object URLs ----
  const urlsBeforeClose = createdUrls.size;
  ok(urlsBeforeClose > 0, "image preview created at least one object URL");
  linkA.close();
  linkB.close();
  linkC.close();
  const snapAfter = listenerSnapshot(alice);
  ok(snapAfter.bus === snapBefore.bus && snapAfter.frames === snapBefore.frames && snapAfter.watchers === snapBefore.watchers,
    `close() leaves zero leaked listeners (before=${JSON.stringify(snapBefore)} after=${JSON.stringify(snapAfter)})`);
  ok([...createdUrls].every((u) => revokedUrls.has(u)), "close() revokes every created object URL");

  // ---- 13. Scale benchmark: 5,000 contacts + 200 active threads ----
  const big = await node("scale");
  const BIG = big.id.pubHex;
  const N_CONTACTS = 5000;
  const N_ACTIVE = 200;
  const fakePub = (i) => i.toString(16).padStart(8, "0").repeat(8);

  const tSeed0 = performance.now();
  // Seed 5,000 contacts directly in ledger (same format as trust.setPeer) so test setup finishes quickly.
  // Leave traceid out of blob so trust.js takes tid from the path segment (u0001@x..u5000@x).
  const contactBlob = await big.blobs.putJSON({ tags: ["friend"] });
  const tsNow = Date.now();
  const home = big.trust.home();
  for (let i = 1; i <= N_CONTACTS; i++) {
    const pub = fakePub(i);
    const tid = "u" + String(i).padStart(4, "0") + "@x";
    const key = [...home, "to", tid, pub].join("\n");
    await big.ledger.tree.set(key + "\n\u0001" + BIG, { hash: contactBlob, meta: "", ts: tsNow, sig: "00".repeat(64) });
  }
  big.trust.invalidateTagIndex();
  // Seed 200 active threads with 2 messages each (1 out, 1 in)
  for (let i = 1; i <= N_ACTIVE; i++) {
    const pub = fakePub(i);
    const tid = "u" + String(i).padStart(4, "0") + "@x";
    const outPath = ["profile", "scale@x", BIG, "to", tid, pub, String(tsNow - 1000 - i).padStart(14, "0") + "-o" + i];
    const inPath = ["profile", tid, pub, "to", "scale@x", BIG, String(tsNow - i).padStart(14, "0") + "-i" + i];
    const outHash = await big.blobs.putJSON({ from: "scale@x", text: "Out msg " + i, ts: tsNow - 1000 - i });
    const inHash = await big.blobs.putJSON({ from: tid, text: "In msg " + i, ts: tsNow - i });
    await big.ledger.tree.set(outPath.join("\n") + "\n\u0001" + BIG, { hash: outHash, meta: "", ts: tsNow - 1000 - i, sig: "00".repeat(64) });
    await big.ledger.tree.set(inPath.join("\n") + "\n\u0001" + pub, { hash: inHash, meta: "", ts: tsNow - i, sig: "00".repeat(64) });
  }
  const tSeed = performance.now() - tSeed0;

  // Measure isolated cold trust._rebuildTagIndex on 5,000 contacts, then cold & warm link.open()
  const tIdx0 = performance.now();
  await big.trust._rebuildTagIndex();
  const tIdx = performance.now() - tIdx0;
  big.trust.invalidateTagIndex();

  const tOpenCold0 = performance.now();
  const linkBigCold = await openLinkMod(big);
  const tOpenCold = performance.now() - tOpenCold0;
  linkBigCold.close();

  const tOpen0 = performance.now();
  const linkBig = await openLinkMod(big);
  const tOpen = performance.now() - tOpen0;

  const expectedContacts = (await big.call("people.directory")).people.length;

  const tPplCold0 = performance.now();
  const bigPpl = await linkBig.people();
  const tPplCold = performance.now() - tPplCold0;

  const tPplWarm0 = performance.now();
  const bigPpl2 = await linkBig.people();
  const tPplWarm = performance.now() - tPplWarm0;

  const tCounts0 = performance.now();
  const bigCounts = await linkBig.counts();
  const tCounts = performance.now() - tCounts0;

  const tThread0 = performance.now();
  const th1 = await linkBig.thread(fakePub(1));
  const tThread = performance.now() - tThread0;

  // Instrument kernel.feed to prove incremental post event does NOT re-read other threads!
  let feedCallsDuringPost = 0;
  const origFeed = big.feed.bind(big);
  big.feed = (...a) => { feedCallsDuringPost++; return origFeed(...a); };

  const p1 = fakePub(1);
  const msgPath = ["profile", "u0001@x", p1, "to", "scale@x", BIG, String(tsNow + 5000).padStart(14, "0") + "-live"];
  const tInc0 = performance.now();
  big.emit("post", {
    claim: { path: msgPath.join("\n"), pub: p1, hash: "00".repeat(32), ts: tsNow + 5000 },
    msg: { from: "u0001@x", text: "Incremental live ping", ts: tsNow + 5000 },
    notify: false,
  });
  await sleep(15);
  const th1After = await linkBig.thread(p1);
  const pplAfterInc = await linkBig.people();
  const tInc = performance.now() - tInc0;

  ok(bigPpl.length === expectedContacts + 1 && bigPpl2.length === expectedContacts + 1, `5,000+ contacts + me loaded (${bigPpl.length})`);
  ok(bigCounts.unread === N_ACTIVE, `200 active threads unread counted (${bigCounts.unread})`);
  ok(th1.msgs.length === 2, "active thread has 2 seeded messages");
  ok(th1After.msgs.length === 3 && th1After.msgs[2].text === "Incremental live ping", "incremental post updates single thread");
  ok(pplAfterInc[0].key === p1 && pplAfterInc[0].last.text === "Incremental live ping", "incremental post bubbles updated contact to top");
  ok(feedCallsDuringPost === 0, `incremental post triggered 0 kernel.feed() calls (got ${feedCallsDuringPost})`);

  linkBig.close();

  console.log(`scale(5000 contacts, 200 active threads): seed=${tSeed.toFixed(1)}ms trustIdx=${tIdx.toFixed(1)}ms open(coldIdx)=${tOpenCold.toFixed(1)}ms open(warmIdx)=${tOpen.toFixed(1)}ms people(1st)=${tPplCold.toFixed(1)}ms people(2nd)=${tPplWarm.toFixed(1)}ms counts=${tCounts.toFixed(1)}ms thread=${tThread.toFixed(1)}ms incrementalPost+people=${tInc.toFixed(1)}ms feedCalls=${feedCallsDuringPost}`);
  console.log(`consense-link: ${pass} passed, ${fail} failed`);

  if (globalThis.URL) {
    if (origCreate) globalThis.URL.createObjectURL = origCreate;
    if (origRevoke) globalThis.URL.revokeObjectURL = origRevoke;
  }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
