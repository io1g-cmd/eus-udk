// node test/remote.mjs — one call session: audio survives track toggles; remote help rides that call.
import { readFileSync, mkdirSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "test", "shots");
mkdirSync(shots, { recursive: true });
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
const files = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "core/media.js", "core/remote.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of files) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const R = LT.Remote;
const M = LT.Media;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const PUB = "ab".repeat(32);
const peer = { pub: PUB, tid: "helper@x" };

const mic = { id: "mic", kind: "audio" };
const cam = { id: "cam", kind: "video" };
const scr = { id: "scr", kind: "video", contentHint: "" };
const local = { getAudioTracks: () => [mic], getVideoTracks: () => [cam] };
const share = { stream: { getAudioTracks: () => [{ id: "loop", kind: "audio" }], getVideoTracks: () => [scr] } };

{
  const on = M.sessionTracks(local, null, true);
  const screenOn = M.sessionTracks(local, share, true);
  const camOff = M.sessionTracks(local, share, false);
  const screenOff = M.sessionTracks(local, null, false);
  ok(on.a === mic && screenOn.a === mic && camOff.a === mic && screenOff.a === mic, "audio track object survives screen and camera toggles");
  ok(screenOn.v === cam && screenOn.s === scr, "screen is a separate track from the camera");
  ok(camOff.v === null && camOff.s === scr && camOff.a === mic, "camera off leaves the mic and the screen");
  ok(screenOff.s === null && screenOff.a === mic, "screen off leaves the mic");
  ok(scr.contentHint === "detail", "screen track asks for detail");
}

{
  const link = { a: 1, v: 2, _want: { a: mic, v: cam, s: scr } };
  const kept = M.applySend(link, mic, null, undefined, 2);
  ok(kept.a === mic && kept.v === null && kept.s === scr, "a two-argument send does not clear the screen");
  const micOnly = M.applySend(link, mic, undefined, undefined, 1);
  ok(micOnly.a === mic && micOnly.v === null && micOnly.s === scr, "replacing the mic does not drop camera or screen slots");
  const cleared = M.applySend(link, mic, cam, null, 3);
  ok(cleared.a === mic && cleared.v === cam && cleared.s === null, "an explicit screen null turns only the screen off");
}

{
  const live = M.decideStage("live", "call");
  const call = M.decideStage("call", "live");
  const watch = M.decideStage("watch", "call");
  const idle = M.decideStage("", "call");
  ok(live.ask && !live.ok && live.from === "live", "hosting a LIVE asks before a call");
  ok(call.ask && call.to === "live", "a call asks before hosting a LIVE");
  ok(watch.ok && watch.park && !watch.ask, "watching a LIVE may continue, muted, during a call");
  ok(idle.ok && !idle.ask && !idle.park, "an idle device starts a call without asking");
}

{
  const asks = [];
  const k = {
    id: { pubHex: "11".repeat(32), traceid: "host@x" },
    config: {},
    frames: { on() {} },
    emit() {},
    svc() {},
    reach: async () => null,
  };
  const m = M.mount(k);
  const hosted = { kind: "live", owner: true, ended: false, leave() { this.ended = true; } };
  m.cur = hosted;
  m.ask = async (o) => { asks.push(o.q); return false; };
  const stay = await m.claimStage("call");
  ok(!stay.ok && stay.ask && /LIVE/.test(stay.q || asks[0] || ""), "the arbiter prompt names the LIVE");
  ok(!hosted.ended, "declining the prompt leaves the LIVE up");
  m.cur = { kind: "live", owner: false, ended: false, stageLink: null };
  const parked = await m.claimStage("call");
  ok(parked.ok && parked.park && m.watching && !m.cur, "a viewer LIVE is parked for the call");
  const first = { id: "a", setShare(v) { this.v = v; } };
  const second = { id: "b", setShare(v) { this.v = v; } };
  m.holdScreen(first, true);
  m.holdScreen(second, true);
  ok(first.v === null && m.screenHeld === second, "one screen owner at a time");
}

{
  const remoteSrc = readFileSync(join(root, "core/remote.js"), "utf8");
  ok(!remoteSrc.includes("RTCPeerConnection"), "remote.js opens no peer connection");
  const pickBtn = (remoteSrc.match(/#lt-remote-pick button\{[^}]+\}/) || [])[0] || "";
  ok(/color:var\(--lt-text/.test(pickBtn) && /background:var\(--lt-surface-2/.test(pickBtn), "remote pick menu sets text color on light buttons");
  const log = [];
  const media = {
    ensureCall: async (q) => { log.push(["call", q.peer.pub]); return { room: "0123456789abcdef", id: "0123456789abcdef" }; },
    setScreen: async (sh) => { log.push(["screen", !!(sh && sh.stream), sh && sh.kind]); return { sharing: !!(sh && sh.stream) }; },
    ctl: (pub, msg) => { log.push(["ctl", pub, msg.t, !!msg.on]); return true; },
    end() { log.push(["end"]); },
  };
  const viewOnly = R.attach({
    media, to: peer, grant: { ok: true, role: "remote", can: ["view"] }, wantControl: true, scope: { scope: "eus" }, now: 0,
  });
  ok(viewOnly.phase === "live" && !viewOnly.control, "a view grant starts help without control");
  ok(!viewOnly.onCtl({ t: "rc.in", kind: "key", key: "a", x: 0.2, y: 0.2 }, 1).ok, "input stays off when control is off");
  ok(viewOnly.onCtl({ t: "rc.ptr", x: 1.4, y: -1 }, 2).ok && viewOnly.pointer.x === 1 && viewOnly.pointer.y === 0, "pointer is allowed and clamped");
  await viewOnly.start({ share: { stream: { id: "sh" }, stop() {} }, hadCall: true });
  ok(log[0][0] === "call" && log[1][0] === "screen" && log[1][1] && log.some((x) => x[0] === "ctl" && x[2] === "rc.on"), "remote help uses ensureCall, setScreen and ctl");
  await viewOnly.stop("stop");
  ok(log.some((x) => x[0] === "screen" && x[2] === "stop") && !log.some((x) => x[0] === "end"), "stopping help on an existing call drops the screen and keeps the call");

  const fresh = [];
  const opened = R.attach({
    media: {
      ensureCall: async () => { fresh.push("call"); return { room: "fedcba9876543210" }; },
      setScreen: async (sh) => { fresh.push(sh && sh.kind === "stop" ? "stop" : "screen"); },
      ctl: () => { fresh.push("ctl"); return true; },
      end() { fresh.push("end"); },
    },
    to: peer, scope: { scope: "eus" }, now: 10,
  });
  ok(opened.phase === "consent", "no grant waits for consent");
  ok(!opened.onCtl({ t: "rc.ptr", x: 0.1, y: 0.1 }, 11).ok, "nothing is injected before consent");
  opened.allowView();
  ok(!opened.onCtl({ t: "rc.in", kind: "down", x: 0.1, y: 0.1 }, 12).ok, "consent to look is not consent to click");
  opened.allowControl();
  ok(opened.onCtl({ t: "rc.in", kind: "text", text: "hi", x: 0.1, y: 0.1 }, 13).ok, "allow control lets input through");
  await opened.start({ share: { stream: {} }, hadCall: false });
  await opened.stop("stop");
  ok(fresh.includes("end"), "help that started the call hangs it up when help ends");
}

{
  const gated = R.attach({ media: { ensureCall() {}, setScreen() {}, ctl() {}, end() {} }, to: peer, scope: { scope: "eus" }, now: 0 });
  gated.allowView();
  gated.note(1000);
  ok(!gated.tick(1000 + R.IDLE_MS - 1), "activity inside 30 minutes keeps the session");
  ok(gated.tick(1000 + R.IDLE_MS) && gated.ended, "30 minutes idle ends the session");
  ok(!R.mayInject({ phase: "live", ended: true, control: true }, { t: "rc.in", kind: "key", key: "a" }), "a stopped session ignores input");
  ok(R.grantCovers({ ok: true, role: "remote", can: ["view", "control"] }, true).control, "view+control grant covers control");
  ok(!R.grantCovers({ ok: true, role: "member", can: ["*"] }, true).view, "another role does not cover remote help");
  const view = { vw: 1000, vh: 800, apps: [{ path: ["hub", "worldtalk"], rect: { x: 10, y: 20, w: 100, h: 200 } }] };
  const app = R.scopeBox(view, { scope: "app", app: "hub/worldtalk" });
  const mid = R.mapPoint(app, 0.5, 0.5);
  ok(mid.x === 60 && mid.y === 120, "an app scope maps into that window");
  const region = R.scopeBox(view, { scope: "region", rect: { x: 0.1, y: 0.25, w: 0.5, h: 0.5 } });
  ok(region.left === 100 && region.top === 200 && region.width === 500 && region.height === 400, "a region is a fraction of the screen");
  const stop = { closest(sel) { return String(sel).includes("data-lt-protect") ? this : null; } };
  const plain = { closest() { return null; } };
  ok(R.protectedHit(stop) && !R.protectedHit(plain), "protected targets are recognized");
  ok(LT.Gate.protectedEl({ closest(sel) { return String(sel).includes("data-lt-hostonly") ? { getAttribute: () => "" } : null; } }), "gate marks host-only controls protected");
}

{
  const wt = readFileSync(join(root, "hub/worldtalk.js"), "utf8") + readFileSync(join(root, "core/action.js"), "utf8");
  const shell = readFileSync(join(root, "hub/engine/shell.js"), "utf8");
  const sdk = readFileSync(join(root, "sdk.md"), "utf8");
  ok(wt.includes('id: "share"') && wt.includes('id: "help"') && wt.includes("remote.share") && wt.includes("remote.help") && wt.includes("heldRemote") && wt.includes("remote.view") && !wt.includes('id: "meeting"') && !wt.includes("wt-meet") && !wt.includes('id="wt-profile-view"'), "Share screen and Remote help stay flat; a grant uses the same Remote help tile");
  ok(wt.includes('id: "app:agents"') && wt.includes("Asks, offers, rides and deliveries near you") && wt.includes('id: "app:market"') && wt.includes("Buy and sell near you") && wt.includes("meRootApps") && wt.includes('leaf === "agents"') && wt.includes('leaf === "market"') && wt.includes('kernel.on("install"'), "Me prints hand-made Agents and Market, then the rest of the Start root");
  ok(sdk.includes("### Chat actions") && sdk.includes("worldtalk.registerAction"), "sdk documents chat actions");
  ok(shell.includes("LT.shellRemote") && shell.includes('data-lt-protect'), "shell exposes windows and protects identity actions");
  ok(sdk.includes("## Media session") && sdk.includes("not a second video connection"), "sdk states the single media session");
  ok(LT.Gate.isOsNamespace("remote"), "remote is an OS service");
}

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

{
  const host = await node("host");
  const helper = await node("helper");
  await host.call("key.grant", { to: helper.id.pubHex, tid: helper.id.traceid, role: "remote", can: ["view"], on: ["*"] });
  const view = await host.call("key.check", { pub: helper.id.pubHex, need: { role: "remote", can: ["view"] } });
  const ctrl = await host.call("key.check", { pub: helper.id.pubHex, need: { role: "remote", can: ["view", "control"] } });
  ok(view.ok && R.grantCovers(view, false).view && !R.grantCovers(view, true).control, "a view key lets them look, not drive");
  await host.call("key.grant", { to: helper.id.pubHex, tid: helper.id.traceid, role: "remote", can: ["view", "control"], on: ["*"] });
  const both = await host.call("key.check", { pub: helper.id.pubHex, need: { role: "remote", can: ["view", "control"] } });
  ok(both.ok && R.grantCovers(both, true).control, "a control key covers unattended help");
  ok(!ctrl.ok, "the earlier view key did not cover control");
}

async function browserProof() {
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto("about:blank");
  for (const f of ["core/gate.js", "core/sandbox.js", "core/media.js", "core/remote.js"]) {
    await page.addScriptTag({ path: join(root, f) });
  }
  const audio = await page.evaluate(async () => {
    const pc = new RTCPeerConnection();
    const ta = pc.addTransceiver("audio", { direction: "sendrecv" });
    const tv = pc.addTransceiver("video", { direction: "sendrecv" });
    const ts = pc.addTransceiver("video", { direction: "sendrecv" });
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const dest = ac.createMediaStreamDestination();
    osc.connect(dest);
    osc.start();
    const mic = dest.stream.getAudioTracks()[0];
    const camCanvas = document.createElement("canvas");
    camCanvas.width = 16; camCanvas.height = 16;
    const cam = camCanvas.captureStream(5).getVideoTracks()[0];
    const scrCanvas = document.createElement("canvas");
    scrCanvas.width = 32; scrCanvas.height = 18;
    const screen = scrCanvas.captureStream(5).getVideoTracks()[0];
    await ta.sender.replaceTrack(mic);
    await tv.sender.replaceTrack(cam);
    const id = ta.sender.track && ta.sender.track.id;
    await ts.sender.replaceTrack(screen);
    await tv.sender.replaceTrack(null);
    const after = ta.sender.track && ta.sender.track.id;
    await ts.sender.replaceTrack(null);
    const done = ta.sender.track && ta.sender.track.id;
    pc.close();
    return { id, after, done, same: id && id === after && id === done };
  });
  ok(audio.same, "replaceTrack on screen or camera leaves the audio sender");

  await page.evaluate(() => {
    const pub = "cd".repeat(32);
    const listeners = [];
    window.__clicks = { safe: 0, stop: 0 };
    window.__log = [];
    const k = {
      id: { pubHex: "11".repeat(32), traceid: "host@x" },
      _media: {
        cur: null,
        ensureCall: async () => { window.__log.push("call"); return { room: "0123456789abcdef", id: "0123456789abcdef" }; },
        setScreen: async (sh) => { window.__log.push(sh && sh.stream ? "screen" : "screen-off"); return { sharing: !!(sh && sh.stream) }; },
        ctl: (_p, msg) => { window.__log.push(msg.t); return true; },
        end() { window.__log.push("end"); },
      },
      local: { async get() { return []; }, async set() { return true; } },
      on(ev, fn) { listeners.push([ev, fn]); },
      emit(ev, data) { for (const [e, fn] of listeners) if (e === ev) fn(data); },
      call: async () => null,
      svc(_n, api) { window.__remote = api; },
    };
    window.__emit = (frame) => k.emit("media-ctl", { peer: { pub, tid: "pal@x" }, frame });
    const safe = document.createElement("button");
    safe.textContent = "Send";
    safe.style.cssText = "position:fixed;left:20px;top:220px;width:160px;height:80px;z-index:1";
    safe.onclick = () => { window.__clicks.safe++; };
    const stop = document.createElement("button");
    stop.textContent = "Do not press";
    stop.setAttribute("data-lt-protect", "1");
    stop.style.cssText = "position:fixed;left:500px;top:400px;width:200px;height:80px;z-index:1";
    stop.onclick = () => { window.__clicks.stop++; };
    const field = document.createElement("input");
    field.id = "field";
    field.style.cssText = "position:fixed;left:20px;top:320px;width:280px;height:44px;z-index:1;font-size:20px";
    document.body.append(safe, stop, field);
    window.LT.Media.capture = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 32; canvas.height = 18;
      return { stream: canvas.captureStream(5), stop() {}, kind: "eus" };
    };
    window.LT.Remote.mount(k);
    window.__remote.share({ to: { pub, tid: "pal@x" }, scope: "eus" });
  });
  await page.locator("#lt-remote-consent").waitFor({ timeout: 5000 });
  await page.screenshot({ path: join(shots, "remote-consent.png") });
  await page.click("#lt-remote-consent [data-a=see]");
  await page.locator("#lt-remote-banner").waitFor({ timeout: 5000 });
  const started = await page.locator("#lt-remote-banner").innerText();
  ok(/viewing|觀看|观看/.test(started), "banner says they are viewing");
  const same = await page.evaluate(() => window.__log.slice());
  ok(same.includes("call") && same.includes("screen") && same.includes("rc.on"), "the browser help path uses the same call session");
  await page.evaluate(() => window.__emit({ t: "rc.ptr", x: 0.11, y: 0.37, tap: true }));
  await page.locator(".lt-remote-ptr").waitFor({ timeout: 3000 });
  await page.screenshot({ path: join(shots, "remote-pointer.png") });
  const blocked = await page.evaluate(() => {
    window.__emit({ t: "rc.in", kind: "down", x: 0.67, y: 0.63 });
    window.__emit({ t: "rc.in", kind: "up", x: 0.67, y: 0.63 });
    window.__emit({ t: "rc.in", kind: "down", x: 0.11, y: 0.37 });
    window.__emit({ t: "rc.in", kind: "up", x: 0.11, y: 0.37 });
    return window.__clicks;
  });
  ok(blocked.stop === 0 && blocked.safe === 0, "pointer mode does not click, and protected targets ignore input");
  await page.click("#lt-remote-banner [data-a=allow]");
  const controlling = await page.locator("#lt-remote-banner").innerText();
  ok(/controlling|控制/.test(controlling), "allow control updates the banner");
  const drove = await page.evaluate(() => {
    window.__emit({ t: "rc.in", kind: "down", x: 0.67, y: 0.63 });
    window.__emit({ t: "rc.in", kind: "up", x: 0.67, y: 0.63 });
    window.__emit({ t: "rc.in", kind: "down", x: 0.11, y: 0.37 });
    window.__emit({ t: "rc.in", kind: "up", x: 0.11, y: 0.37 });
    window.__emit({ t: "rc.in", kind: "text", text: "hi", x: 0.12, y: 0.49 });
    return { clicks: window.__clicks, value: document.getElementById("field").value };
  });
  ok(drove.clicks.stop === 0, "injected input cannot press a protected control");
  ok(drove.clicks.safe >= 1, "injected input clicks an ordinary button");
  ok(drove.value === "hi", "injected text lands in a field");
  await page.screenshot({ path: join(shots, "remote-control.png") });
  await page.click("#lt-remote-banner [data-a=stop]");
  const gone = await page.evaluate(() => !document.getElementById("lt-remote-banner"));
  ok(gone, "Stop removes the banner");
  await browser.close();
}

await browserProof();

console.log(`remote: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
