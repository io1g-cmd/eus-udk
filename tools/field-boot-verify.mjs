// tools/field-boot-verify.mjs — end-to-end proof the field rig works: start the real
// tools/lan-serve.cjs on the LAN IP (a NON-localhost, non-secure origin), load the real
// index.html, boot a kernel, derive an identity, and require ZERO page errors. This is
// exactly what a phone hitting http://<lan-ip>:8787 does.
import { spawn } from "child_process";
import { request } from "http";
import os from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.LAN_PORT || 8791);

function lanIp() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || [])
      if (i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254.")) return i.address;
  return "127.0.0.1";
}
const ip = lanIp();
const origin = `http://${ip}:${PORT}`;

const srv = spawn(process.execPath, [join(root, "tools", "lan-serve.cjs")], {
  env: Object.assign({}, process.env, { LAN_PORT: String(PORT) }), stdio: ["ignore", "pipe", "pipe"],
});
// wait until the server answers /index.html
async function waitUp(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await new Promise((res) => {
      const r = request({ host: "127.0.0.1", port: PORT, path: "/index.html", method: "GET" }, (x) => { x.resume(); res(x.statusCode === 200); });
      r.on("error", () => res(false)); r.end();
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok", n)) : (fail++, console.error("FAIL:", n)); };

const browser = await chromium.launch();
try {
  ok(await waitUp(), "lan-serve answers GET /index.html");
  // hub/glass.js is a committed no-op guard now, so a plain deploy serves it as valid empty JS.
  const glass = await new Promise((res) => {
    const r = request({ host: "127.0.0.1", port: PORT, path: "/hub/glass.js", method: "GET" }, (x) => { x.resume(); res(x.statusCode); }); r.end();
  });
  ok(glass === 200, `hub/glass.js guard serves as valid JS (got ${glass})`);

  const page = await browser.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(origin + "/index.html", { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => !!(window.LT && window.LT.U && window.LT.Kernel), { timeout: 20000 });
  ok(true, "real index.html loaded LT.Kernel on a non-secure LAN origin");

  const r = await page.evaluate(async () => {
    const secure = isSecureContext;
    const subtle = !!(crypto.subtle);
    const id = await LT.deriveIdentity(["field", "test", "1"], "field@lan");
    const k = await LT.Kernel.boot(id);
    let snap = null;
    try { snap = await k.call("net.snapshot"); } catch (e) { snap = "ERR:" + e.message; }
    k.port.stop && k.port.stop();
    try { k.p2p.signal.close(); } catch {}
    return { secure, subtle, pub: id.pubHex.slice(0, 12), booted: !!k.id, snapOk: snap && typeof snap === "object" };
  });
  ok(r.secure === false, "origin is a non-secure context (real phone condition)");
  ok(r.subtle === false, "crypto.subtle absent (fallback path exercised)");
  ok(r.booted && /^[0-9a-f]{12}$/.test(r.pub), `kernel booted + identity derived (pub ${r.pub})`);
  ok(errs.length === 0, "zero page errors over the LAN origin (" + errs.join("; ") + ")");
} finally {
  await browser.close();
  srv.kill();
}
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, origin }));
process.exit(fail ? 1 : 0);
