// node test/identity.mjs — identity file round trip, gate, ops bridge, headless boot
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "fs";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { tmpdir } from "os";
import http from "http";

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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String(e && e.message || e); } };
function quiet(k) {
  try { k.port.stop(); } catch {}
  try { k.p2p.signal.close(); } catch {}
  try { clearInterval(k._gcTimer); } catch {}
}
function post(port, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: "127.0.0.1", port, path: "/rpc", method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) },
    }, (res) => {
      let b = "";
      res.on("data", (c) => { b += c; });
      res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}
function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

async function main() {
  const id = await LT.deriveIdentity(["ida", "ida", "ida"], "ada@home");
  const sk = U.hex(id.seed);

  const plain = await LT.Identity.pack(id);
  ok(plain.format === "eus.identity/1" && plain.traceid === "ada@home" && plain.pub === id.pubHex && plain.sk === sk && !plain.enc && plain.created, "plain file shape");
  const back = await LT.Identity.openPack(JSON.stringify(plain));
  ok(back.pubHex === id.pubHex && back.traceid === id.traceid && U.hex(back.seed) === sk, "plain round trip");
  LT.Identity.wipe(back);

  const pw = "correct horse";
  const enc = await LT.Identity.pack(id, pw);
  ok(enc.format === "eus.identity/1" && !enc.sk && enc.enc && enc.enc.kdf === "PBKDF2-SHA256" && enc.enc.iter >= 600000 && enc.enc.salt && enc.enc.iv && enc.enc.ct, "encrypted file shape");
  const opened = await LT.Identity.openPack(enc, pw);
  ok(opened.pubHex === id.pubHex && U.hex(opened.seed) === sk && opened.traceid === id.traceid, "encrypted round trip");
  LT.Identity.wipe(opened);
  const wrong = await throws(() => LT.Identity.openPack(enc, "nope"));
  ok(wrong === "wrong password" && !wrong.includes(sk), "wrong password fails");
  const bare = await throws(() => LT.Identity.openPack(enc));
  ok(bare === "need password", "encrypted file needs a password");

  const mismatched = Object.assign({}, plain, { pub: "ab".repeat(32) });
  const mismatch = await throws(() => LT.Identity.openPack(mismatched));
  ok(mismatch === "identity file does not match" && !mismatch.includes(sk), "pub mismatch rejected");
  const weak = JSON.parse(JSON.stringify(enc));
  weak.enc.iter = 1000;
  ok((await throws(() => LT.Identity.openPack(weak, pw))) === "identity file is incomplete", "weak kdf rejected");
  const both = Object.assign({}, enc, { sk });
  ok((await throws(() => LT.Identity.openPack(both, pw))) === "identity file is incomplete", "sk plus enc rejected");

  ok(LT.identityFileOp("identity.export") && LT.identityFileOp("identity.import"), "file ops are marked");
  ok(LT.identityFileOp("call", ["identity.export"]) && LT.identityFileOp("ops.call", { ref: "identity.import" }), "proxied file ops are marked");
  ok(!LT.identityFileOp("people.card") && !LT.identityFileOp("call", ["people.card"]), "other ops stay open");

  const k = await LT.Kernel.boot(id);
  quiet(k);
  const app = { path: ["hub", "engine", "filer"], name: "filer", key: "hub/engine/filer" };
  const blocked = await throws(() => LT.Gate.exec(k, app, "call", ["identity.export", {}]));
  const blockedIn = await throws(() => LT.Gate.exec(k, app, "call", ["identity.import", { doc: plain }]));
  ok(blocked.includes("not available") && !blocked.includes(sk), "gate blocks export from sandbox");
  ok(blockedIn.includes("not available") && !blockedIn.includes(sk), "gate blocks import from sandbox");
  const direct = await throws(() => k.call("identity.export"));
  ok(direct === "not available" && !direct.includes(sk), "kernel call without host flag is refused");
  const hosted = await k.call("identity.export", {}, { fromHost: true });
  ok(hosted && hosted.sk === sk && hosted.pub === id.pubHex && !hosted.enc, "host export returns the file");
  const imported = await k.call("identity.import", { doc: plain }, { fromHost: true });
  ok(imported && imported.pub === id.pubHex && imported.traceid === id.traceid && !("sk" in imported) && !("seed" in imported), "host import returns only the public part");
  const cat = k.catalog();
  ok(!(cat.cmds || []).some((c) => c.key === "identity.export" || c.key === "identity.import"), "catalog omits identity file ops");

  const opsSrc = readFileSync(join(root, "hub/engine/ops.js"), "utf8");
  const brSrc = readFileSync(join(root, "foundation/ops-bridge.js"), "utf8");
  ok(opsSrc.includes("identityFileOp") && opsSrc.includes('throw new Error("not available")'), "ops refuses identity file ops");
  ok(opsSrc.includes("identityFileRpc") && brSrc.includes("identityFileRpc") && brSrc.includes("not available"), "ops bridge refuses identity file ops");

  const dir = mkdtempSync(join(tmpdir(), "eus-id-"));
  const plainPath = join(dir, "ada@home.eus-identity.json");
  const encPath = join(dir, "ada-enc.eus-identity.json");
  writeFileSync(plainPath, JSON.stringify(plain));
  writeFileSync(encPath, JSON.stringify(enc));
  const head = await LT.bootIdentityFile(readFileSync(plainPath, "utf8"));
  quiet(head);
  ok(head.id.pubHex === id.pubHex && head.id.traceid === "ada@home" && U.hex(head.id.seed) === sk, "headless boot from file");
  const fromEnv = await LT.bootIdentityEnv({ EUS_IDENTITY: plainPath });
  quiet(fromEnv);
  ok(fromEnv && fromEnv.id.pubHex === id.pubHex, "headless boot from EUS_IDENTITY");
  const fromPass = await LT.bootIdentityEnv({ EUS_IDENTITY: encPath, EUS_IDENTITY_PASS: pw });
  quiet(fromPass);
  ok(fromPass && U.hex(fromPass.id.seed) === sk, "headless boot decrypts EUS_IDENTITY_PASS");
  ok((await throws(() => LT.bootIdentityEnv({ EUS_IDENTITY: encPath, EUS_IDENTITY_PASS: "nope" }))) === "wrong password", "headless wrong password fails");
  ok(await LT.bootIdentityEnv({}) === null && await LT.bootIdentityEnv({ EUS_IDENTITY: "" }) === null, "no identity env does not boot");

  const found = JSON.parse(readFileSync(join(root, "private/foundation.eus-identity.json"), "utf8"));
  ok(found.format === "eus.identity/1" && found.traceid === "foundation@myeus" && found.sk && !found.enc, "foundation file is an unencrypted identity");
  ok(LT.FOUNDATION && LT.FOUNDATION.tid === found.traceid && LT.FOUNDATION.pub === found.pub, "LT.FOUNDATION is the public part");
  ok(!JSON.stringify(LT.FOUNDATION).includes(found.sk), "LT.FOUNDATION has no secret");

  let child;
  let bridgeLog = "";
  try {
    const port = 43000 + Math.floor(Math.random() * 2000);
    child = spawn(process.execPath, [join(root, "foundation/ops-bridge.js")], {
      cwd: root,
      env: Object.assign({}, process.env, { OPS_BRIDGE_PORT: String(port), OPS_BRIDGE_HOST: "127.0.0.1" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (c) => { bridgeLog += c; });
    child.stderr.on("data", (c) => { bridgeLog += c; });
    child.on("error", (e) => { bridgeLog += String(e && e.message || e); });
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      if (child.exitCode != null) break;
      try { up = (await get(port, "/health")) === 200; }
      catch { await new Promise((r) => setTimeout(r, 50)); }
    }
    ok(up, "ops bridge is up" + (up ? "" : " " + bridgeLog.slice(0, 300)));
    const ask = async (body) => {
      try { return await post(port, body); }
      catch (e) { return { status: 0, body: String(e && e.message || e) }; }
    };
    const ex = await ask({ method: "identity.export" });
    const via = await ask({ method: "call", params: { ref: "identity.export" } });
    const viaOps = await ask({ method: "ops.call", params: ["identity.import"] });
    const help = await ask({ method: "help" });
    ok(ex.status === 403 && via.status === 403 && viaOps.status === 403, "ops bridge cannot reach identity file ops");
    ok(!ex.body.includes(sk) && !via.body.includes(sk) && !viaOps.body.includes(sk), "bridge errors carry no secret");
    ok(help.status === 503, "other rpc still reaches the agent check");
  } finally {
    if (child) child.kill();
    rmSync(dir, { recursive: true, force: true });
  }

  LT.Identity.wipe(id);
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
