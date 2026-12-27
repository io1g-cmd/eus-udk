// node test/notify.mjs — only chat/call/invite/market/agents, ongoing, or urgent:true interrupt.
// Chat on a notify.local host uses the system banner even while visible (no in-app toast);
// other loud notes toast in-app while visible and banner when hidden.
// read/delete/master-off take banners down; ongoing items mirror once and end exactly once;
// native taps open once.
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

// ---- fake host: records every invoke; taps queue until taken -------------------------------
const calls = [];
const taps = [];
const listeners = Object.create(null);
globalThis.EUSNative = {
  async invoke(method, params) {
    calls.push({ method, params: params || {} });
    if (method === "info") return { capabilities: ["notify.local", "notify.cancel", "notify.open", "notify.badge"] };
    if (method === "notify.take") return taps.splice(0);
    return { ok: true };
  },
  on(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); return () => {}; },
};
const emitNative = (type) => { for (const fn of listeners[type] || []) fn({ type }); };

for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/media.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
  "hub/engine/shell.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const id = await LT.deriveIdentity(["nt", "nt", "nt"], "nt@x");
const k = await LT.Kernel.boot(id);
k.port.stop();
try { k.p2p.signal.close(); } catch {}
clearInterval(k._gcTimer);

const toasts = [];
LT.ui.banner = (o) => { toasts.push(o.title); return Promise.resolve(); };
const opened = [];
k.openTab = (path, opts) => { opened.push({ path: path.join("/"), cmd: opts && opts.cmd, arg: opts && opts.arg }); };

await k.run(["hub", "engine", "shell"], { innerHTML: "", querySelector() { return null; }, isConnected: false }, { service: true });
const nsvc = k._svc.get("notify");
ok(!!nsvc && typeof nsvc.push === "function", "shell mounts notify");

// Visibility is the shell's only delivery signal; the shell installed its listener before this
// mock existed, so tests drive _onVis directly (that listener's body).
globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
const show = () => { document.visibilityState = "visible"; nsvc._onVis(); };
const hide = () => { document.visibilityState = "hidden"; nsvc._onVis(); };

const settle = async () => {
  await U.sleep(260);
  for (let i = 0; i < 200 && (nsvc._busy || nsvc._scanTimer); i++) {
    await U.sleep(20);
    if (!nsvc._busy) { await nsvc._scan(); break; }
  }
  await U.sleep(10);
};
const of = (m) => calls.filter((c) => c.method === m);
const mark = () => calls.length;
const since = (n, m) => calls.slice(n).filter((c) => c.method === m);
const push = async (note) => { const r = await k.call("notify.push", note); await settle(); return r; };

{
  // ── visible chat on a notify.local host: system banner, no in-app toast ───────────────
  const n0 = mark();
  await push({ id: "v1", kind: "chat", app: "worldtalk", title: "Visible", body: "hi" });
  const vis = since(n0, "notify.local");
  ok(vis.length === 1 && vis[0].params.id === "v1", "visible chat → system banner");
  ok(!toasts.includes("Visible"), "visible chat + native → no toast");
}

{
  // ── hidden: phone banner, no toast; same id + same text never re-alerts ──────────────
  hide();
  const n0 = mark();
  await push({ id: "h1", kind: "chat", app: "worldtalk", thread: "wt-alice", title: "Hidden", body: "one", open: { path: ["hub", "poc", "worldtalk"] } });
  const loc = since(n0, "notify.local");
  ok(loc.length === 1 && loc[0].params.id === "h1", "hidden → one phone banner with the note id");
  ok(loc[0] && loc[0].params.thread === "wt-alice" && loc[0].params.open && loc[0].params.open.path.join("/") === "hub/poc/worldtalk",
    "banner carries thread + open for the tap");
  ok(!toasts.includes("Hidden"), "hidden + native → no toast");
  const n1 = mark();
  await push({ id: "h1", kind: "chat", app: "worldtalk", title: "Hidden", body: "one" });
  ok(!since(n1, "notify.local").length, "same id, same text → not posted again");
  await push({ id: "h1", kind: "chat", app: "worldtalk", title: "Hidden", body: "two" });
  const up = since(n1, "notify.local");
  ok(up.length === 1 && up[0].params.id === "h1" && up[0].params.body === "two", "same id, new text → replaces the same banner");

  // read in EUS → banner gone
  const n2 = mark();
  await k.call("notify.mark", ["h1", "read"]);
  const can = since(n2, "notify.cancel");
  ok(can.length === 1 && (can[0].params.ids || []).includes("h1"), "read in EUS cancels the phone banner");
  await k.call("notify.mark", ["h1", "unread"]);
  ok((await k.call("notify.list")).find((r) => r.id === "h1").seen.state === "pushed", "mark unread → counted again, not re-toasted");
  ok(nsvc._pendingToast(await k.call("notify.list")).every((r) => r.id !== "h1"), "unread is not pending");

  // delete → banner gone
  await push({ id: "h2", kind: "chat", title: "Del", body: "x", app: "worldtalk" });
  const n3 = mark();
  ok(await k.call("notify.removeMine", "h2"), "delete own note");
  ok(since(n3, "notify.cancel").some((c) => (c.params.ids || []).includes("h2")), "delete cancels the phone banner");
}

{
  // ── mute → unmute: muted kinds never toast nor reach the phone, and leave the badge ──
  const before = await k.call("notify.unread");
  await k.call("notify.setPrefs", { mute: { "kind:chat": true } });
  const n0 = mark();
  await push({ id: "m1", kind: "chat", app: "worldtalk", title: "Muted", body: "x" });
  ok(!since(n0, "notify.local").length, "muted kind → no phone banner");
  show();
  await push({ id: "m2", kind: "chat", app: "worldtalk", title: "MutedVisible", body: "x" });
  ok(!toasts.includes("MutedVisible"), "muted kind → no toast either");
  const rows = await k.call("notify.list");
  const loud = rows.filter((r) => !(r.seen && r.seen.state === "read") && r.note.kind !== "chat").length;
  ok((await k.call("notify.unread")) === loud && loud < before + 2, "muted notes do not count in the badge");
  ok((await k.call("notify.list")).some((r) => r.id === "m2"), "but stay in the tray");
  await k.call("notify.setPrefs", { mute: { "kind:chat": false } });
  ok(!(await k.call("notify.prefs")).mute["kind:chat"], "unmute clears the key");
  hide();
  const n1 = mark();
  await push({ id: "m3", kind: "chat", app: "worldtalk", title: "Unmuted", body: "x" });
  ok(since(n1, "notify.local").length === 1, "after unmute → phone banner again");
  await k.call("notify.setPrefs", { mute: { "app:worldtalk": true } });
  ok(since(n1, "notify.cancel").some((c) => (c.params.ids || []).includes("m3")), "muting an app takes its banners down");
  const n2 = mark();
  await push({ id: "m4", kind: "chat", app: "worldtalk", title: "AppMuted", body: "x" });
  ok(!since(n2, "notify.local").length, "muted app → no banner for any kind");
  await k.call("notify.setPrefs", { mute: { "app:worldtalk": false } });
}

{
  // ── DND on → off → on ────────────────────────────────────────────────────────────────
  for (const round of [1, 2]) {
    await k.call("notify.setPrefs", { dnd: U.now() + 3600 * 1000 });
    const n0 = mark();
    await push({ id: "d" + round + "a", kind: "chat", app: "worldtalk", title: "DND" + round, body: "x" });
    ok(!since(n0, "notify.local").length && !toasts.includes("DND" + round), "DND round " + round + " → silent");
    await k.call("notify.setPrefs", { dnd: 0 });
    const n1 = mark();
    await push({ id: "d" + round + "b", kind: "chat", app: "worldtalk", title: "Awake" + round, body: "x" });
    ok(since(n1, "notify.local").length === 1, "DND off round " + round + " → banner");
  }
  await k.call("notify.setPrefs", { dnd: U.now() - 1 });
  const n2 = mark();
  await push({ id: "d3", kind: "chat", app: "worldtalk", title: "Expired", body: "x" });
  ok(since(n2, "notify.local").length === 1, "expired DND is off");
}

{
  // ── master switch off → on: off takes every banner down and nothing reaches the phone ─
  const n0 = mark();
  await k.call("notify.setPrefs", { native: false });
  ok(since(n0, "notify.cancel").some((c) => c.params.all === true), "master off cancels all delivered banners");
  await push({ id: "x1", kind: "chat", app: "worldtalk", title: "Off", body: "x" });
  ok(!since(n0, "notify.local").length, "master off → nothing reaches notify.local");
  ok(toasts.includes("Off"), "master off → in-app toast still shows");
  const badges = since(n0, "notify.badge");
  ok(badges.length && badges[badges.length - 1].params.n === 0, "master off → app badge cleared");
  await k.call("notify.setPrefs", { native: true });
  const n1 = mark();
  await push({ id: "x2", kind: "chat", app: "worldtalk", title: "On", body: "x" });
  ok(since(n1, "notify.local").length === 1, "master on → banners again");
  const b2 = since(n1, "notify.badge");
  ok(b2.length && b2[b2.length - 1].params.n === await k.call("notify.unread"), "badge = unread count");
  for (let i = 0; i < 3; i++) {
    await k.call("notify.setPrefs", { native: false });
    await k.call("notify.setPrefs", { native: true });
  }
  ok(nsvc._native.size === 0, "repeated off/on leaves no stale banner bookkeeping");

  // per-app banners
  await push({ id: "p1", kind: "chat", app: "worldtalk", title: "App on", body: "x" });
  const n2 = mark();
  await k.call("notify.setPrefs", { banners: { worldtalk: false } });
  ok(since(n2, "notify.cancel").some((c) => (c.params.ids || []).includes("p1")), "app banners off → its banners come down");
  await push({ id: "p2", kind: "chat", app: "worldtalk", title: "App off", body: "x" });
  await push({ id: "p3", kind: "chat", app: "port", title: "Other app", body: "x" });
  const loc = since(n2, "notify.local");
  ok(loc.length === 1 && loc[0].params.id === "p3", "only the switched-off app is silenced");
  await k.call("notify.setPrefs", { banners: { worldtalk: true } });
  ok(!("worldtalk" in (await k.call("notify.prefs")).banners), "app banners on = default (no key)");
  await push({ id: "b1", kind: "chat", app: "worldtalk", banner: false, title: "App says no", body: "x" });
  ok(!since(n2, "notify.local").some((c) => c.params.id === "b1"), "note-level banner:false stays in-app");
}

{
  // ── prefs persist per identity on this device ─────────────────────────────────────────
  await k.call("notify.setPrefs", { mute: { "kind:intro": true }, dnd: 0 });
  nsvc._prefs = null;
  ok((await k.call("notify.prefs")).mute["kind:intro"] === true, "prefs reload from the local store");
  await k.call("notify.setPrefs", { mute: { "kind:intro": false } });
}

{
  // ── ongoing: start → stop → start; native once per run, updated not duplicated ───────
  const stops = [];
  k.svc("fakeapp", { stopShare: (arg) => { stops.push(arg); return true; } });
  show();
  const n0 = mark();
  const note = { id: "live-1", kind: "ongoing", app: "fakeapp", title: "Sharing live location", body: "With Bob", stop: { svc: "fakeapp", op: "stopShare", arg: "bob" } };
  await push(note);
  ok((await k.call("notify.ongoing")).length === 1, "ongoing is listed");
  ok(!(await k.call("notify.list")).some((r) => r.id === "live-1"), "ongoing never enters the inbox");
  ok(!since(n0, "notify.local").length && !toasts.includes("Sharing live location"), "visible → pinned in the tray only");
  hide();
  await U.sleep(20);
  const first = since(n0, "notify.local");
  ok(first.length === 1 && first[0].params.id === "live-1" && first[0].params.silent === true, "hidden → one silent phone notification");
  hide(); show(); hide();
  await U.sleep(20);
  ok(since(n0, "notify.local").length === 1, "hide/show/hide → not posted again");
  await push(note);
  ok(since(n0, "notify.local").length === 1, "same ongoing re-pushed (15 s tick) → not posted again");
  await push(Object.assign({}, note, { body: "With Bob · until 10:30" }));
  const upd = since(n0, "notify.local");
  ok(upd.length === 2 && upd[1].params.id === "live-1", "changed ongoing → the same notification updated");

  const n1 = mark();
  ok(await k.call("notify.halt", "live-1"), "Stop runs");
  ok(stops.length === 1 && stops[0] === "bob", "Stop calls the app's own service once");
  ok(!(await k.call("notify.ongoing")).length, "Stop ends the item");
  ok(since(n1, "notify.cancel").some((c) => (c.params.ids || []).includes("live-1")), "Stop takes the phone notification down");
  ok((await k.call("notify.end", "live-1")) === false, "the app's own end afterwards is a no-op");
  ok(since(n1, "notify.cancel").length === 1, "and cancels nothing twice");

  const n2 = mark();
  await push(note);
  ok(since(n2, "notify.local").length === 1, "start again while hidden → exactly one new notification");
  ok(await k.call("notify.end", "live-1"), "app ends it (expiry / chat closed)");
  ok(!(await k.call("notify.ongoing")).length && since(n2, "notify.cancel").length === 1, "end → gone from tray and phone once");

  await push({ id: "evil", kind: "ongoing", title: "x", stop: { svc: "db", op: "remove", arg: "profile" } });
  let threw = "";
  try { await k.call("notify.halt", "evil"); } catch (e) { threw = String(e.message || e); }
  ok(/own service/.test(threw), "Stop never calls into an OS namespace");
  await k.call("notify.end", "evil");

  await k.call("notify.setPrefs", { native: false });
  const n3 = mark();
  await push(note);
  ok(!since(n3, "notify.local").length, "master off → ongoing stays in-app");
  await k.call("notify.setPrefs", { native: true });
  ok(since(n3, "notify.local").length === 1, "master back on while hidden → ongoing shows again once");
  await k.call("notify.end", "live-1");
}

{
  // ── taps: opens the right place once, marks read ─────────────────────────────────────
  await push({ id: "t1", app: "port", title: "Tap me", body: "x", open: { path: ["hub", "engine", "port"], cmd: "retry" } });
  show();
  opened.length = 0;
  taps.push({ id: "t1", open: { path: ["hub", "engine", "port"], cmd: "retry" } });
  emitNative("notify.open");
  await U.sleep(250);
  emitNative("notify.open");
  show();
  await U.sleep(250);
  ok(opened.length === 1 && opened[0].path === "hub/engine/port" && opened[0].cmd === "retry", "tap opens open.path with cmd, once");
  opened.length = 0;
  const chatPub = "ab".repeat(32);
  taps.push({ open: { path: ["hub", "poc", "worldtalk"], cmd: "chat", arg: chatPub } });
  emitNative("notify.open");
  await U.sleep(60);
  ok(opened.length === 1 && opened[0].path === "hub/poc/worldtalk" && opened[0].cmd === "chat" && opened[0].arg === chatPub, "a remote open with no local note opens that chat");
  const row = (await k.call("notify.list")).find((r) => r.id === "t1");
  ok(row && row.seen && row.seen.state === "read", "tap marks the note read");
}

{
  // ── a plain browser: no host, no phone calls at all ──────────────────────────────────
  const saved = globalThis.EUSNative;
  delete globalThis.EUSNative;
  const dev = k._svc.get("device");
  ok((await dev.notify({ id: "z", title: "z" })) === false && (await dev.unnotify(["z"])) === false
    && (await dev.taps()).length === 0, "device.* is a no-op without a host");
  ok(Array.isArray((await dev.info()).capabilities) && !(await dev.info()).native, "device.info reports no capabilities");
  globalThis.EUSNative = saved;
  ok((await dev.info()).capabilities.includes("notify.cancel"), "host capabilities pass through device.info");
}

{
  // ── read in the app → that thread's banners come down; "always" banners while visible ─
  hide();
  await push({ id: "r1", kind: "chat", app: "worldtalk", thread: "wt-bob", title: "R1", body: "x" });
  await push({ id: "r2", kind: "chat", app: "worldtalk", thread: "wt-bob", title: "R2", body: "y" });
  await push({ id: "r3", kind: "chat", app: "worldtalk", thread: "wt-eve", title: "R3", body: "z" });
  const n0 = mark();
  ok((await k.call("notify.readThread", "wt-bob")) === 2, "readThread marks that thread's notes read");
  const can = since(n0, "notify.cancel").flatMap((c) => c.params.ids || []);
  ok(can.includes("r1") && can.includes("r2") && !can.includes("r3"), "and takes only its banners down");
  show();
  await k.call("notify.setPrefs", { always: true });
  const n1 = mark();
  await push({ id: "a1", kind: "chat", app: "worldtalk", title: "Always", body: "x" });
  ok(since(n1, "notify.local").length === 1 && !toasts.includes("Always"), "always → system banner while visible");
  await k.call("notify.setPrefs", { always: false });
}

{
  // ── a browser: the Notification API outlet; asks only when asked, taps open once ─────
  const saved = globalThis.EUSNative;
  delete globalThis.EUSNative;
  (0, eval)(readFileSync(join(root, "net/native.js"), "utf8"));
  const shown = [];
  class FakeNotification {
    constructor(title, o) { this.title = title; this.o = o; shown.push(this); }
    close() { this.closed = true; if (this.onclose) this.onclose(); }
  }
  FakeNotification.permission = "default";
  FakeNotification.requestPermission = async () => (FakeNotification.permission = "granted");
  globalThis.Notification = FakeNotification;
  const dev = k._svc.get("device");
  ok((await dev.notifyState()) === "default" && (await dev.info()).capabilities.includes("notify.ask"), "browser: not asked yet");
  hide();
  await push({ id: "w0", kind: "chat", app: "worldtalk", title: "Before", body: "x" });
  ok(!shown.length, "not allowed → no system banner");
  ok((await dev.notifyAllow()) === "granted", "asking (from a tap) grants");
  await push({ id: "w1", kind: "chat", app: "worldtalk", thread: "wt-web", title: "Web", body: "hi", open: { path: ["hub", "poc", "worldtalk"], cmd: "chat", arg: "p" } });
  ok(shown.length === 1 && shown[0].title === "Web" && shown[0].o.tag === "w1" && shown[0].o.body === "hi", "hidden → one Notification, tag = note id");
  await push({ id: "w1", kind: "chat", app: "worldtalk", thread: "wt-web", title: "Web", body: "hi" });
  ok(shown.length === 1, "same id, same text → not shown again");
  opened.length = 0;
  shown[0].onclick();
  show();
  await U.sleep(60);
  ok(opened.length === 1 && opened[0].path === "hub/poc/worldtalk" && opened[0].cmd === "chat", "click → opens the chat once");
  hide();
  await push({ id: "w2", kind: "chat", app: "worldtalk", thread: "wt-web", title: "Web2", body: "again" });
  await k.call("notify.readThread", "wt-web");
  ok(shown.length === 2 && shown[1].closed, "read in the app closes the browser banner");
  delete globalThis.Notification;
  globalThis.EUSNative = saved;
}

nsvc.stop();
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
