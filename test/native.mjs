// node test/native.mjs — native transport seam: two P2P nodes, each behind its own fake
// host shell (in-process loopback standing in for EUSNative.p2p), negotiate over a fake
// EUSS relay (`nx` offer → cand), authenticate over the native pipe, and move raw frames.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "net/native.js", "net/p2p.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- fake host shells: a switchboard keyed by listen port ---------------------------------
const board = { byPort: new Map(), links: new Map(), seq: 0, nextPort: 40000 };
function makeShell(name, addr) {
  const listeners = Object.create(null);
  const shell = {
    name,
    on(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); return () => {}; },
    _emit(m) { for (const fn of listeners[m.type] || []) fn(m); },
    p2p: {
      async listen() {
        if (!shell.port) { shell.port = board.nextPort++; board.byPort.set(shell.port, shell); }
        return { ok: true, proto: "tcp", port: shell.port, addrs: [addr] };
      },
      async dial(conn, host, port) {
        const target = board.byPort.get(port);
        if (!target || host !== target.addr) {
          setTimeout(() => shell._emit({ type: "p2p.close", conn }), 0);
          return { ok: true, conn };
        }
        const inConn = "in-" + (++board.seq);
        board.links.set(name + "|" + conn, { shell: target, conn: inConn });
        board.links.set(target.name + "|" + inConn, { shell, conn });
        setTimeout(() => {
          shell._emit({ type: "p2p.open", conn, inbound: false });
          target._emit({ type: "p2p.open", conn: inConn, inbound: true });
        }, 0);
        return { ok: true, conn };
      },
      async send(conn, b64) {
        const l = board.links.get(name + "|" + conn);
        if (l) setTimeout(() => l.shell._emit({ type: "p2p.msg", conn: l.conn, b64 }), 0);
        setTimeout(() => shell._emit({ type: "p2p.drain", conn, pending: 0 }), 0);
        return { ok: true };
      },
      async close(conn) {
        const l = board.links.get(name + "|" + conn);
        board.links.delete(name + "|" + conn);
        if (l) {
          board.links.delete(l.shell.name + "|" + l.conn);
          setTimeout(() => l.shell._emit({ type: "p2p.close", conn: l.conn }), 0);
        }
        return { ok: true };
      },
    },
  };
  shell.addr = addr;
  return shell;
}

// ---- fake EUSS: pairs on connect, relays offer/answer/ice/nx --------------------------------
const nodes = new Map(); // sid → p2p
function wireRelay(p2p) {
  p2p.signal.euss = true;
  p2p.signal.send = (m) => {
    setTimeout(() => {
      if (m.type === "connect") {
        for (const other of nodes.values()) {
          if (other === p2p || other.id.pubHex !== m.pub) continue;
          p2p._onSignal({ type: "paired", tid: other.id.traceid, pub: other.id.pubHex, sid: other.sid });
          other._onSignal({ type: "paired", tid: p2p.id.traceid, pub: p2p.id.pubHex, sid: p2p.sid });
        }
        return;
      }
      if (["offer", "answer", "ice", "nx"].includes(m.type) && m.to) {
        const to = nodes.get(m.to);
        if (to) to._onSignal(Object.assign({}, m, { from: p2p.sid }));
      }
    }, 0);
  };
}

async function makeNode(tag, addr) {
  const id = await LT.deriveIdentity([tag, tag, tag], tag + "@nx");
  const shell = makeShell(tag, addr);
  globalThis.EUSNative = shell;           // each hub captures its own shell at attach time
  const p2p = new LT.P2P(id, {});
  delete globalThis.EUSNative;
  wireRelay(p2p);
  nodes.set(p2p.sid, p2p);
  p2p.presence.clear();
  return p2p;
}

{
  // ── no host shell: the seam exists but never runs ────────────────────────────────────
  const id = await LT.deriveIdentity(["plain", "plain", "plain"], "plain@nx");
  const p = new LT.P2P(id, {});
  ok(LT.Native.available() === false, "a plain browser reports no native transport");
  ok(p._native === null, "and P2P never attaches one");
  p.close();
}

{
  // ── two shells: negotiate, authenticate and move frames over the native pipe ─────────
  const A = await makeNode("nxa", "10.0.0.1");
  const B = await makeNode("nxb", "10.0.0.2");
  ok(!!A._native && !!B._native, "both nodes attach a native hub inside a host shell");

  // A learns B's presence the way EUSS would hand it out.
  A.presence.set(B.sid, { pub: B.id.pubHex, traceid: B.id.traceid, ts: U.now() });

  const gotB = [];
  B.onFrame = (peer, h, payload) => gotB.push({ peer, h, payload: U.toU8(payload) });
  const gotA = [];
  A.onFrame = (peer, h, payload) => gotA.push({ peer, h, payload: U.toU8(payload) });

  const pa = await A.connect(B.sid, 8000);
  ok(!!pa && pa.authed, "A reaches B and the pubkey auth completes");
  ok(pa && pa._via === "native", "over the native path, not RTC or the bridge");
  ok(A.reachOf(B.id.pubHex) === "native", "reach reports native for the contact dot");

  for (let i = 0; i < 50 && !(B.byPub.get(A.id.pubHex) || {}).authed; i++) await U.sleep(20);
  const pb = B.byPub.get(A.id.pubHex);
  ok(!!pb && pb.authed && pb._via === "native", "B adopted the inbound pipe and bound it to A's pub");

  const big = new Uint8Array(1 << 20);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
  ok(pa.send({ t: "test.big", n: big.length }, big) === true, "a 1 MiB raw frame is accepted");
  for (let i = 0; i < 100 && !gotB.length; i++) await U.sleep(20);
  ok(gotB.length === 1 && gotB[0].h.t === "test.big", "B receives the frame with its header");
  ok(gotB.length === 1 && gotB[0].payload.length === big.length
    && U.hex(gotB[0].payload.subarray(0, 64)) === U.hex(big.subarray(0, 64))
    && gotB[0].payload[big.length - 1] === big[big.length - 1], "and the payload byte-for-byte");

  ok(pb.send({ t: "test.back" }, U.utf8("pong")) === true, "B answers on the same pipe");
  for (let i = 0; i < 100 && !gotA.length; i++) await U.sleep(20);
  ok(gotA.length === 1 && gotA[0].h.t === "test.back" && U.text(gotA[0].payload) === "pong",
    "A receives B's frame — the pipe is duplex");

  const again = await A.connect(B.sid, 2000);
  ok(again === pa, "a second connect reuses the authed session");

  A.close(); B.close();
  nodes.clear();
}

{
  // ── concurrent EUSS lookups: each traceid gets its own answer (group dial) ───────────
  const id = await LT.deriveIdentity(["lw", "lw", "lw"], "lw@nx");
  const p = new LT.P2P(id, {});
  const sent = [];
  p.signal.euss = true;
  p.signal.send = (m) => sent.push(m);
  const a = p.listByTraceid("alpha", 2000);
  const b = p.listByTraceid("beta", 2000);
  const a2 = p.listByTraceid("alpha", 2000);
  await tick();
  ok(sent.filter((m) => m.type === "list").length === 2, "one EUSS list per distinct traceid in flight");
  await p._onSignal({ type: "list", tid: "beta", pubs: [{ pub: "bb", sid: "s2" }] });
  await p._onSignal({ type: "list", tid: "alpha", pubs: [{ pub: "aa", sid: "s1" }] });
  const [ra, rb, ra2] = await Promise.all([a, b, a2]);
  ok(ra[0] && ra[0].pub === "aa" && ra2[0] && ra2[0].pub === "aa", "alpha waiters get alpha's answer");
  ok(rb[0] && rb[0].pub === "bb", "beta's answer is not stolen by an earlier alpha lookup");
  p.close();
}

{
  // ── unreachable candidate: native yields, caller falls back without hanging ──────────
  const C = await makeNode("nxc", "10.0.0.3");
  const ghost = C._peer("ghost-sid");
  const t0 = U.now();
  const f = await C._native.connectPeer(ghost, 300);
  ok(f === null, "no candidate answer → connectPeer gives up");
  ok(U.now() - t0 < 1500, "within its budget, so RTC / bridge still get their turn");
  C.close();
  nodes.clear();
}

await tick();
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
