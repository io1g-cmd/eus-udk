// node test/remote-host.mjs — local grant channel, token perms, grant-gated auto-accept, revoke ends the session.
import { createRequire } from "node:module";
import { mkdtempSync, statSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import net from "node:net";

const require = createRequire(import.meta.url);
globalThis.require = require;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "test", "shots");
mkdirSync(shots, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "eus-remote-"));
process.env.EUS_DATA = dataDir;
process.env.EUS_HOST_DIR = join(root, "foundation", "host");
delete process.env.EUS_REMOTE_CTL;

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
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

ok(LT.Remote.parseTtl("1h") === 3600000 && LT.Remote.parseTtl("") === 3600000 && LT.Remote.parseTtl("no") == null, "ttl parses hours and rejects junk");
const who = LT.Remote.parseWho("ada@home/" + "ab".repeat(32));
ok(who && who.tid === "ada@home" && who.pub === "ab".repeat(32), "tid/pub splits on the last slash");

function mode(p) { return statSync(p).mode & 0o777; }

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

const helper = await node("helper");
process.env.EUS_REMOTE_CTL = "1";
const host = await node("host");
const channel = require(join(root, "foundation", "host", "remote-ctl.js")).current();
ok(!!channel, "boot opens the local channel");
if (channel) await channel.ready;
if (process.platform !== "win32") { // no POSIX modes or filesystem sockets on Windows
  ok(mode(join(dataDir, "remote.token")) === 0o600, "token file is mode 0600");
  ok(mode(join(dataDir, "remote.port")) === 0o600, "port file is mode 0600");
  ok(mode(join(dataDir, "remote.sock")) === 0o600, "socket is mode 0600");
}
const port = Number(readFileSync(join(dataDir, "remote.port"), "utf8"));
const addr = await new Promise((resolve) => {
  const s = net.connect({ host: "127.0.0.1", port }, () => {
    const a = s.localAddress;
    s.end();
    resolve(a);
  });
  s.on("error", () => resolve(""));
});
ok(addr === "127.0.0.1" && channel.tcp.address().address === "127.0.0.1", "control port listens on 127.0.0.1 only");

const denied = await require(join(root, "foundation", "host", "remote-ctl.js")).ask(dataDir, { op: "list" }, "not-the-token");
ok(denied && denied.ok === false && denied.error === "denied", "a wrong token is denied");

function cli(args) {
  return new Promise((resolve) => {
    const child = spawn("sh", [join(root, "scripts", "eus-remote.sh"), ...args], {
      env: Object.assign({}, process.env, { EUS_DATA: dataDir }),
      cwd: root,
    });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

const pub = helper.id.pubHex;
const grant = await cli(["grant", helper.id.traceid + "/" + pub, "--control", "--ttl", "1h"]);
ok(grant.code === 0 && grant.out.startsWith("granted ") && !grant.out.includes("eus-key:") && !/sk|seed/i.test(grant.out), "CLI grant talks to the local channel");
const list = await cli(["list"]);
ok(list.code === 0 && list.out.includes(pub) && list.out.includes("control") && list.out.includes("view"), "CLI list shows the remote grant");
const check = await host.call("key.check", { pub, need: { role: "remote", can: ["view", "control"] } });
ok(check.ok && LT.Remote.grantCovers(check, true).control, "the signed grant covers view and control");
const revoke = await cli(["revoke", helper.id.traceid + "/" + pub]);
ok(revoke.code === 0 && revoke.out.trim() === "revoked", "CLI revoke removes the grant");
const after = await cli(["list"]);
ok(after.code === 0 && after.out.includes("no remote grants"), "list is empty after revoke");
const gone = await host.call("key.check", { pub, need: { role: "remote", can: ["view"] } });
ok(!gone.ok, "the node no longer has that remote grant");
if (channel) channel.stop();

const { chromium } = await import("../tools/node_modules/playwright/index.mjs");
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
await page.goto("about:blank");
for (const f of ["core/gate.js", "core/sandbox.js", "core/media.js", "core/remote.js"]) {
  await page.addScriptTag({ path: join(root, f) });
}
const pub2 = "cd".repeat(32);
await page.evaluate((pub2) => {
  window.__calls = [];
  window.__log = [];
  window.__grant = { ok: true, role: "remote", can: ["view", "control"] };
  const listeners = [];
  const k = {
    id: { pubHex: "11".repeat(32), traceid: "host@x" },
    _media: {
      cur: { ended: false, kind: "call", peers: { has: () => true } },
      ensureCall: async () => { window.__log.push("call"); return { room: "0123456789abcdef", id: "0123456789abcdef" }; },
      setScreen: async (sh) => { window.__log.push(sh && sh.kind === "stop" ? "stop" : "screen"); return {}; },
      ctl: () => { window.__log.push("ctl"); return true; },
      end() { window.__log.push("end"); },
    },
    local: { async get() { return []; }, async set() {} },
    on(ev, fn) { listeners.push([ev, fn]); },
    emit(ev, data) { for (const [e, fn] of listeners) if (e === ev) fn(data); },
    call: async (name, args) => {
      window.__calls.push(name);
      if (name === "key.check") return window.__grant;
      if (name === "media.join") return { room: args && args.room };
      return null;
    },
    svc(_n, api) { window.__remote = api; },
  };
  window.__k = k;
  window.LT.Media.capture = async () => ({ stream: { id: "sh" }, stop() {}, kind: "eus" });
  window.LT.Remote.mount(k);
}, pub2);
await page.evaluate((pub2) => {
  window.__k.emit("media", { t: "ring", title: "Remote desktop", room: "0123456789abcdef", from: { pub: pub2, tid: "pal@x" } });
}, pub2);
await page.locator("#lt-remote-banner").waitFor({ timeout: 5000 });
const auto = await page.evaluate(() => ({
  consent: !!document.getElementById("lt-remote-consent"),
  calls: window.__calls.slice(),
  log: window.__log.slice(),
  text: document.getElementById("lt-remote-banner").innerText,
}));
ok(!auto.consent && auto.calls.includes("media.join") && auto.log.includes("screen"), "a remote grant auto-accepts without a consent sheet");
ok(/viewing|觀看|观看|controlling|控制/.test(auto.text), "the host banner still shows");
await page.screenshot({ path: join(shots, "remote-host-banner.png") });
await page.evaluate((pub2) => {
  window.__k.emit("key", { t: "revoke", path: ["key", "host@x", "11".repeat(32), "to", pub2, "remote"] });
}, pub2);
await page.waitForFunction(() => !document.getElementById("lt-remote-banner"), null, { timeout: 3000 });
const ended = await page.evaluate(() => window.__log.includes("stop"));
ok(ended, "revoke ends the session");

await page.evaluate((pub2) => {
  window.__grant = { ok: false, role: "remote", can: [] };
  window.__calls.length = 0;
  window.__k.emit("media", { t: "ring", title: "Remote desktop", room: "fedcba9876543210", from: { pub: pub2, tid: "pal@x" } });
}, pub2);
await page.waitForTimeout(400);
const blocked = await page.evaluate(() => ({
  banner: !!document.getElementById("lt-remote-banner"),
  join: window.__calls.includes("media.join"),
}));
ok(!blocked.banner && !blocked.join, "without a remote grant the host does not auto-accept");

const desk = readFileSync(join(root, "hub/engine/port/foundation.js"), "utf8");
const wt = readFileSync(join(root, "hub/poc/worldtalk.js"), "utf8");
const sh = readFileSync(join(root, "scripts/run-headless.sh"), "utf8");
ok(desk.includes("Remote desktop") && desk.includes("remote.view"), "Foundation dashboard has Remote desktop");
ok(wt.includes("Remote help") && wt.includes("remote.view"), "a contact with a remote grant can view the screen");
ok(sh.includes("EUS_REMOTE_CTL=1") && sh.includes("auto-select-desktop-capture-source=EUS"), "headless host turns on the local channel and capture flags");
await browser.close();

console.log((fail ? "FAIL" : "ok") + " remote-host " + pass + "/" + (pass + fail));
process.exit(fail ? 1 : 0);
