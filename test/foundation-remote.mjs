// node test/foundation-remote.mjs — same-identity foundation.rpc, dashboard without svc, screenshots.
import { readFileSync, mkdirSync, openSync, existsSync } from "fs";
import { tmpdir } from "os";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import net from "net";
import { spawn } from "child_process";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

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
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "foundation/groups.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, process.stderr.write("FAIL: " + n + "\n")); };

function peer(pub, extra) {
  const p = Object.assign({ pub, authed: true, traceid: "t@x", sid: "s-" + pub.slice(0, 4), inbox: [] }, extra || {});
  p.send = (h) => { p.inbox.push(h); return true; };
  return p;
}
function waitReply(p, id, ms = 2000) {
  return new Promise((res) => {
    const t = setInterval(() => {
      const hit = p.inbox.find((h) => h && h.id === id);
      if (hit) { clearInterval(t); res(hit); }
    }, 15);
    setTimeout(() => { clearInterval(t); res(p.inbox.find((h) => h && h.id === id) || null); }, ms);
  });
}

const me = await LT.deriveIdentity(["fr-me", "fr-me", "fr-me"], "fr-me@x");
const k = await LT.Kernel.boot(me);
LT.Groups.mount(k);
k.port.stop();
try { k.p2p.signal.close(); } catch {}
clearInterval(k._gcTimer);
await k.groups.ready;

const menu = await k.listMenu();
const pinned = menu.find((e) => e.path && e.path[e.path.length - 1] === "foundation");
ok(!!pinned && pinned.shelf.join("/") === "Engine & SYS tool", "Foundation sits on Engine & SYS tool");
const founder = await LT.deriveIdentity(["fr-f", "fr-f", "fr-f"], (LT.FOUNDATION && LT.FOUNDATION.tid) || "foundation@myeus");
const kf = await LT.Kernel.boot(founder);
LT.Groups.mount(kf);
kf.port.stop();
try { kf.p2p.signal.close(); } catch {}
clearInterval(kf._gcTimer);
await kf.groups.ready;
const top = (await kf.listMenu()).find((e) => e.path && e.path[e.path.length - 1] === "foundation");
ok(!!top && top.shelf.join("/") === "Engine & SYS tool", "this node's own identity pins Foundation on the same shelf");

const phone = peer(me.pubHex, { sid: "phone" });
k.frames.dispatch(phone, { t: "devices.link", id: "dphone1", label: "Phone", svc: false });
ok(LT.Devices.verifySame(k, phone, "dphone1"), "linked phone is a device of this identity");
const listed = await k.call("hw.same");
ok(listed.devices.some((d) => d.id === "dphone1" && d.svc === false), "registry lists the linked device");

k.frames.dispatch(phone, { t: "foundation.rpc", id: "r1", op: "foundation.groups.list", dev: "dphone1" });
const yes = await waitReply(phone, "r1");
ok(yes && yes.reply && yes.ok && Array.isArray(yes.result) && yes.result.some((g) => g.id === "public"), "rpc from a same-pub device returns groups");
const hist = await k.call("foundation.groups.history", { limit: 20 });
ok(hist.some((h) => h.what === "rpc" && h.why === "foundation.groups.list" && h.who === "dphone1"), "accepted rpc is audited");

const other = peer("ab".repeat(32), { sid: "stranger" });
k.frames.dispatch(other, { t: "devices.link", id: "dother01", label: "Other", svc: true });
ok(!LT.Devices.verifySame(k, other, "dother01"), "another pub is not this identity");
k.frames.dispatch(other, { t: "foundation.rpc", id: "r2", op: "foundation.groups.list", dev: "dother01" });
const no = await waitReply(other, "r2");
ok(no && no.ok === false && !no.result, "rpc from another pub is rejected");
const hist2 = await k.call("foundation.groups.history", { limit: 20 });
ok(hist2.some((h) => h.what === "rpc" && h.why === "rejected foundation.groups.list"), "rejected rpc is audited");

const unlinked = peer(me.pubHex, { sid: "unlinked" });
k.frames.dispatch(unlinked, { t: "foundation.rpc", id: "r3", op: "foundation.groups.get", dev: "dphone9" });
const miss = await waitReply(unlinked, "r3");
ok(miss && miss.ok === false, "same pub without a registry entry is rejected");

const quiet = peer(me.pubHex, { sid: "quiet", authed: false });
k.frames.dispatch(quiet, { t: "devices.link", id: "dquiet1", label: "Quiet", svc: false });
k.frames.dispatch(quiet, { t: "foundation.rpc", id: "r4", op: "foundation.groups.list", dev: "dquiet1" });
const anon = await waitReply(quiet, "r4");
ok(anon && anon.ok === false && !LT.Devices.verifySame(k, quiet, "dquiet1"), "an unauthed peer is rejected");

const blob = "data:image/png;base64," + "A".repeat(60);
k.frames.dispatch(phone, { t: "foundation.rpc", id: "r5", op: "foundation.groups.history", dev: "dphone1", args: { limit: 5, image: blob } });
const ev = await waitReply(phone, "r5");
ok(ev && ev.ok === true, "history rpc succeeds");
const hist3 = await k.call("foundation.groups.history", { limit: 20 });
ok(hist3.some((h) => h.why === "foundation.groups.history") && !JSON.stringify(hist3).includes(blob), "audit keeps the op, not evidence bytes");
const dashSrc = readFileSync(join(root, "hub/engine/port/foundation.js"), "utf8");
ok(!/local\.set\(/.test(dashSrc), "dashboard source does not persist session data");
ok(dashSrc.includes("Services run on a service host. Manage yours below."), "non-service banner copy");
const portSrc = readFileSync(join(root, "hub/engine/port.js"), "utf8");
ok(portSrc.includes('id="p-port-apps"') && !portSrc.includes("p-fd-open") && !portSrc.includes("foundation@myeus"), "Port lists installed /hub/port dashboards");
ok(!dashSrc.includes("people.find") && !dashSrc.includes("The default procedure has no free-form assistant."), "remote view has no arbitrary contact and no stray sentence");
ok(readFileSync(join(root, "foundation/README.md"), "utf8").includes("## Running a node"), "README has the running-a-node section");

function listening(port) {
  return new Promise((res) => {
    const s = net.connect({ port, host: "127.0.0.1" }, () => { s.end(); res(true); });
    s.on("error", () => res(false));
  });
}
let hostChild = null;
let hostUp = await listening(3894);
if (!hostUp) {
  const data = join(tmpdir(), "eus-fd-remote-" + process.pid);
  const log = join(tmpdir(), "eus-fd-remote-" + process.pid + ".log");
  const fd = openSync(log, "a");
  hostChild = spawn("sh", [join(root, "scripts/run-headless.sh")], {
    cwd: root,
    detached: true,
    env: Object.assign({}, process.env, {
      EUS_IDENTITY: join(root, "private/foundation.eus-identity.json"),
      EUS_IDENTITY_PASS: "",
      EUS_DATA: data,
      EUSS_PORT: "3894",
      EUS_HEADLESS: "auto",
    }),
    stdio: ["ignore", fd, fd],
  });
  const deadline = Date.now() + 50000;
  while (Date.now() < deadline && !(hostUp = await listening(3894))) {
    if (hostChild.exitCode != null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
}
// The live host signs in as the foundation, whose identity file is private and not on every machine.
if (!hostUp && !existsSync(join(root, "private/foundation.eus-identity.json"))) console.log("(no foundation identity here: the live host part is left out)"); else ok(hostUp, "headless host listens on 3894");

const outDir = join(root, "test/out");
mkdirSync(outDir, { recursive: true });
const appSrc = readFileSync(join(root, "hub/engine/port/foundation.js"), "utf8");
const CSS = ":root{--lt-bg:#f4f6f8;--lt-text:#1c1f24;--lt-muted:#5c6570;--lt-surface:#fff;--lt-surface-2:#f7f8fa;--lt-border:#dadce0;--lt-accent:#1a73e8;--lt-font:system-ui,sans-serif;--lt-mono:ui-monospace,monospace}html,body{margin:0;height:100%;background:var(--lt-bg)}#app{height:100%}";
const IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function answer(op) {
  if (op === "svc.config") return { signal: { enabled: true, port: 3894 }, push: { enabled: true, allowSandboxWithoutDeviceCheck: true } };
  if (op === "svc.status") return { reports: [{ svc: "signal", metrics: { sessions: 1 } }, { svc: "push", metrics: { registrations: 1, sent: 2, ignored: 0, bans: 0 } }], listeners: [{ svc: "signal" }] };
  if (op === "svc.log") return { logs: [] };
  if (op === "foundation.groups.list") return [
    { id: "public", tag: "public", label: "Public", baseWeight: 10, members: 2 },
    { id: "kyc", tag: "kyc", label: "KYC", baseWeight: 90, members: 1 },
    { id: "intake", tag: "intake", label: "Intake", baseWeight: 90, members: 0 },
  ];
  if (op === "foundation.groups.get") return { enabled: true, live: 240, relay: false, maxSessions: 0, caps: { upBps: 0, downBps: 0 }, storageQuota: 0, llm: "openrouter", services: { signal: true, push: true, help: true, kyc: true, intake: true }, groups: { public: { tag: "public", label: "Public", catalog: true }, kyc: { tag: "kyc", label: "KYC" }, intake: { tag: "intake", label: "Intake" } }, desk: { public: "mi4", kyc: "mi4", intake: "" } };
  if (op === "foundation.groups.members") return [];
  if (op === "foundation.groups.history") return [{ at: Date.now(), who: "dphone1", what: "rpc", why: "foundation.groups.list" }];
  if (op === "foundation.help.queue") return { tickets: [], desk: {} };
  if (op === "foundation.help.agents") return { packages: [], installed: [], desk: {} };
  if (op === "foundation.desk.sessions") return [{ id: "s1", state: "reviewing", personIdShort: "ab12cd34", reason: "pending" }];
  if (op === "foundation.desk.session") return { id: "s1", state: "reviewing", personId: "ab12", reason: "pending", frames: [{ step: "face", image: IMAGE }] };
  if (op === "foundation.desk.intake") return [];
  if (op === "foundation.desk.config") return { visionModel: "google/gemini-2.5-flash", visionFallback: "openai/gpt-4o-mini", retentionDays: 90 };
  return {};
}

async function show(page, mode) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent("<!doctype html><style>" + CSS + "</style><div id=\"app\"></div>");
  const report = await page.evaluate(async ({ src, mode, hostLabel, answers }) => {
    const sets = [];
    window.__answers = answers;
    window.__sets = window.__sets || [];
    window.LT = { registerApp(name, fn) { window.__app = fn; } };
    (0, eval)(src);
    const ons = [];
    const kernel = {
      id: { pubHex: "cd".repeat(32), traceid: "phone@x" },
      call: async (ref) => {
        if (ref === "device.info") return { capabilities: mode === "local" ? ["svc"] : [] };
        if (ref === "hw.same") {
          return mode === "remote"
            ? { self: { id: "dphone1", label: "iPhone", svc: false }, devices: [{ id: "dhost1", label: hostLabel, svc: true, at: Date.now() }] }
            : { self: { id: "dphone1", label: "iPhone", svc: false }, devices: [] };
        }
        return null;
      },
      local: { get: async () => null, set: async (key, val) => { const s = JSON.stringify(val); sets.push(s); window.__sets.push(s); } },
      peer: {
        on(cb) { ons.push(cb); return () => {}; },
        send(pub, frame) {
          (window.__ops = window.__ops || []).push({ op: frame.op, args: frame.args });
          const reply = { t: "foundation.rpc", id: frame.id, reply: true, ok: true, result: window.__answer(frame.op) };
          queueMicrotask(() => { for (const cb of ons) cb({ pub }, reply); });
          return true;
        },
      },
    };
    window.__answer = (op) => window.__answers[op] || {};
    const container = document.getElementById("app");
    await window.__app(kernel, container, window.LT, null);
    return { html: container.innerHTML, sets, errors: [] };
  }, { src: appSrc, mode, hostLabel: hostUp ? "Service host :3894" : "Service host", answers: answerMap() });
  ok(!report.html.includes("needs a service host"), mode + " dashboard does not stop at needs a service host");
  if (mode === "explain") {
    ok(report.html.includes("This device") && report.html.includes("Services run on a service host. Manage yours below."), "explain mode shows the device banner");
    ok(report.html.includes("fd-sec-groups") && report.html.includes("fd-sec-kyc") && report.html.includes("fd-sec-intake") && report.html.includes("fd-readme"), "explain mode shows every section and the README link");
    ok(!report.html.includes("fd-do-move") && !report.html.includes("data-act=\"start\""), "explain mode has no controls");
    ok(!report.html.includes("fd-forms-save"), "explain mode has no form editor");
  } else {
    ok(report.html.includes("fd-this-device") && report.html.includes("fd-host") && report.html.includes("fd-groups"), "remote dashboard lists the host and the groups");
    ok(report.html.includes("fd-forms") && report.html.includes("fd-form-preview") && report.html.includes("fd-forms-save"), "remote dashboard has the forms card");
  }
  ok(!report.sets.length, mode + " paint does not call kernel.local.set");
  ok(!errors.length, mode + " page has no script error" + (errors[0] ? ": " + errors[0] : ""));
  return report;
}

async function evidenceCheck(page) {
  await page.click("[data-kyc]");
  await page.waitForSelector("img");
  const seen = await page.evaluate(() => {
    const img = document.querySelector("img");
    const bag = window.__sets || [];
    return { hasImg: !!(img && String(img.src).startsWith("data:image")), sets: bag.length, stored: bag.some((s) => s.includes("iVBORw0KGgo")) };
  });
  ok(seen.hasImg, "evidence image is shown for the open session");
  ok(!seen.sets && !seen.stored, "evidence is not written through kernel.local");
  await page.evaluate(() => { document.getElementById("app").replaceChildren(); });
  const gone = await page.evaluate(() => !document.querySelector("img") && !(window.__sets || []).length);
  ok(gone, "leaving the view drops the evidence image");
}

async function pageSetup() {
  const browser = await chromium.launch();
  try {
    const shots = [
      ["remote", { width: 390, height: 844 }, "foundation-remote-phone.png"],
      ["remote", { width: 1280, height: 800 }, "foundation-remote-desktop.png"],
      ["explain", { width: 390, height: 844 }, "foundation-explain-phone.png"],
      ["explain", { width: 1280, height: 800 }, "foundation-explain-desktop.png"],
    ];
    let evidencePage = null;
    for (const [mode, viewport, name] of shots) {
      const page = await browser.newPage({ viewport });
      await page.addInitScript((answers) => { window.__answers = answers; window.__sets = []; }, answerMap());
      await show(page, mode);
      await page.screenshot({ path: join(outDir, name), fullPage: true });
      if (mode === "remote" && !evidencePage) evidencePage = page;
      else await page.close();
    }
    if (evidencePage) {
      await evidencePage.fill("#fd-kyc-title", "Custom check");
      const preview = await evidencePage.locator("#fd-form-preview").innerText();
      ok(preview.includes("Custom check"), "forms preview shows the title");
      await evidencePage.click("#fd-forms-save");
      const saved = await evidencePage.evaluate(() => (window.__ops || []).filter((x) => x.op === "foundation.desk.config" && x.args && x.args.kycCopy));
      ok(saved.length === 1 && saved[0].args.kycCopy.title === "Custom check", "forms save goes through foundation.desk.config");
      await evidenceCheck(evidencePage);
      await evidencePage.close();
    }
    ok(true, "wrote phone and desktop screenshots");
  } finally {
    await browser.close();
  }
}

function answerMap() {
  const ops = ["svc.config", "svc.status", "svc.log", "foundation.groups.list", "foundation.groups.get", "foundation.groups.members", "foundation.groups.history", "foundation.help.queue", "foundation.help.agents", "foundation.desk.sessions", "foundation.desk.session", "foundation.desk.intake", "foundation.desk.config", "foundation.desk.intakeDiff"];
  const out = {};
  for (const op of ops) out[op] = answer(op);
  return out;
}

try {
  await pageSetup();
} catch (e) {
  ok(false, "dashboard render: " + (e && e.message || e));
}
try { k.p2p && k.p2p.close && k.p2p.close(); } catch {}
try { kf.p2p && kf.p2p.close && kf.p2p.close(); } catch {}
if (hostChild && hostChild.pid) {
  try { process.kill(-hostChild.pid, "SIGTERM"); } catch { try { hostChild.kill("SIGTERM"); } catch {} }
  const until = Date.now() + 3000;
  while (Date.now() < until && hostChild.exitCode == null) await new Promise((r) => setTimeout(r, 100));
  if (hostChild.exitCode == null) {
    try { process.kill(-hostChild.pid, "SIGKILL"); } catch { try { hostChild.kill("SIGKILL"); } catch {} }
  }
}
console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
