// node test/euss-bridge.mjs — EUSS keeps several bridges per session: A bridges to B and to C
// at once, frames on both pairs arrive, closing one pair leaves the other working, and a frame
// on a closed pair is refused with the target named so the client can drop that session.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createRequire } from "module";
import { spawn } from "child_process";
import net from "net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WS = createRequire(join(root, "foundation", "package.json"))("ws");
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));
const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const srv = spawn(process.execPath, [join(root, "foundation", "server.js")], { env: Object.assign({}, process.env, { EUSS_PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
await new Promise((r) => srv.stdout.on("data", (d) => { if (String(d).includes("euss :")) r(); }));

async function client(tag) {
  const id = await LT.deriveIdentity([tag, tag, tag], tag + "@eb");
  const ws = new WS("ws://127.0.0.1:" + port);
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw));
    inbox.push(m);
    for (const w of waiters.splice(0)) w();
  });
  await new Promise((r) => ws.on("open", r));
  const c = {
    id, ws, inbox,
    send: (m) => ws.send(JSON.stringify(m)),
    async wait(pred, ms = 3000) {
      const end = Date.now() + ms;
      for (;;) {
        const hit = inbox.find(pred);
        if (hit) return hit;
        if (Date.now() > end) return null;
        await new Promise((r) => { waiters.push(r); setTimeout(r, 100); });
      }
    },
  };
  const t = U.now();
  const sig = U.hex(await id.sign(U.utf8("lt-euss:" + id.traceid + ":" + t)));
  c.send({ type: "login", pub: id.pubHex, tid: id.traceid, t, sig });
  c.sid = (await c.wait((m) => m.type === "ok")).sid;
  return c;
}

async function pair(a, b) {
  a.send({ type: "connect", tid: b.id.traceid, pub: b.id.pubHex });
  const req = await b.wait((m) => m.type === "connect_req" && m.from === a.sid);
  if (req) b.send({ type: "connect_ack", from: a.sid });
  return !!(await a.wait((m) => m.type === "paired" && m.sid === b.sid));
}

try {
  const [A, B, C] = [await client("eb-a"), await client("eb-b"), await client("eb-c")];
  ok(await pair(A, B), "A and B pair");
  ok(await pair(A, C), "A and C pair");

  A.send({ type: "bridge_open", to: B.sid });
  ok(!!(await A.wait((m) => m.type === "bridge_ok" && m.to === B.sid)), "bridge A-B opens");
  A.send({ type: "bridge_open", to: C.sid });
  ok(!!(await A.wait((m) => m.type === "bridge_ok" && m.to === C.sid)), "bridge A-C opens");

  A.send({ type: "bridge", to: B.sid, b64: U.b64(U.utf8("to-b")) });
  A.send({ type: "bridge", to: C.sid, b64: U.b64(U.utf8("to-c")) });
  ok(!!(await B.wait((m) => m.type === "bridge" && U.text(U.unb64(m.b64)) === "to-b")),
    "B still receives after A bridged to C — opening a second bridge must not retire the first");
  ok(!!(await C.wait((m) => m.type === "bridge" && U.text(U.unb64(m.b64)) === "to-c")), "C receives on its own bridge");
  B.send({ type: "bridge", to: A.sid, b64: U.b64(U.utf8("b-back")) });
  ok(!!(await A.wait((m) => m.type === "bridge" && m.from === B.sid)), "B -> A works both ways");
  ok(!A.inbox.some((m) => m.type === "err" && m.code === "need_bridge"), "no need_bridge while both pairs are open");

  A.send({ type: "bridge_close", to: C.sid });
  ok(!!(await C.wait((m) => m.type === "bridge_close" && m.from === A.sid)), "closing A-C tells C");
  A.send({ type: "bridge", to: B.sid, b64: U.b64(U.utf8("after-close")) });
  ok(!!(await B.wait((m) => m.type === "bridge" && U.text(U.unb64(m.b64)) === "after-close")), "closing A-C leaves A-B open");
  A.send({ type: "bridge", to: C.sid, b64: U.b64(U.utf8("stale")) });
  const err = await A.wait((m) => m.type === "err" && m.code === "need_bridge");
  ok(!!err && err.to === C.sid, "a frame on a closed pair is refused, naming the target");

  // hello must not restamp login identity (else list/connect attach a stolen pub).
  C.send({ type: "hello", pub: A.id.pubHex, traceid: A.id.traceid });
  C.send({ type: "list", tid: C.id.traceid });
  const listed = await C.wait((m) => m.type === "list" && m.tid === C.id.traceid);
  ok(!!listed && listed.pubs.some((p) => p.pub === C.id.pubHex) && !listed.pubs.some((p) => p.pub === A.id.pubHex),
    "hello cannot rewrite pub/tid after login");

  // connect_ack without the peer having asked us is a force-pair (then SDP flood).
  const D = await client("eb-d");
  D.send({ type: "connect_ack", from: A.sid });
  const forced = await D.wait((m) => m.type === "paired" && m.sid === A.sid, 800);
  const ackErr = D.inbox.find((m) => m.type === "err" && m.op === "connect_ack");
  ok(!forced && !!ackErr, "connect_ack without a pending connect is refused");
  D.ws.close();

  B.ws.close();
  ok(!!(await A.wait((m) => m.type === "bridge_close" && m.from === B.sid)), "B leaving closes A-B for A");

  // Paired signaling >32 KiB is a blast through the relay; ws maxPayload must drop it.
  A.send({ type: "offer", to: C.sid, payload: "x".repeat(40 * 1024) });
  await new Promise((r) => setTimeout(r, 200));
  ok(!C.inbox.some((m) => m.type === "offer" && m.from === A.sid && String(m.payload || "").length > 1000),
    "oversized offer is not forwarded");

  for (const c of [A, C]) try { c.ws.close(); } catch {}
} finally {
  srv.kill();
}
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
