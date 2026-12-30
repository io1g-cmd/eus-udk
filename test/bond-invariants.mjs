// node test/bond-invariants.mjs [seed] [scale] (scale 1 = the long run) — what must stay true of core/bond.js whatever happens on the wire:
// both ends agree, nothing is created or lost, a reported result is the real one, nobody honest
// fades, and no lock is left behind. Random flows over six nodes: calm, then links dropping and
// nodes restarting, then frames repeated and late.
import { readFileSync } from "fs";
import { webcrypto } from "crypto";

globalThis.window = globalThis;
globalThis.localStorage = { _d: new Map(), getItem(k) { return this._d.get(k) ?? null; }, setItem(k, v) { this._d.set(k, String(v)); }, removeItem(k) { this._d.delete(k); } };
if (!globalThis.crypto) globalThis.crypto = webcrypto;
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(new URL("../" + f, import.meta.url), "utf8"));

const { LT } = globalThis, B = LT.Bond, U = 1e6;
const seed = Number(process.argv[2]) || 40120, scale = Number(process.argv[3]) || 0.2;
let r = seed >>> 0;
const rnd = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (n) => Math.floor(rnd() * n), sleep = (ms) => new Promise((f) => setTimeout(f, ms));
let pass = 0, fail = 0, shift = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const now = () => Date.now() + shift;
LT.U.now = now;
const OPTS = { now, directLockMs: 2500, lockBaseMs: 4000, lockStepMs: 1500, lockMinMs: 400 };

async function boot(id, core) {
  const k = await LT.Kernel.boot(id, core);
  k.port.stop(); try { k.p2p.signal.close(); } catch {} clearInterval(k._gcTimer);
  k._bondOpts = OPTS;
  k._bondConfirm = async () => true;
  await k.call("bond.word", { sign: true });
  k.reach = async (pub) => { const p = k.p2p.byPub.get(String(pub).toLowerCase()); return p && p.authed ? p : null; };
  return k;
}
const chaos = { twice: 0, late: 0 };
function link(a, b) {
  let open = true;
  const side = (from, to, back) => ({ pub: to.id.pubHex, traceid: to.id.traceid, authed: true, send: (h, p) => {
    if (!open) return false;
    const copy = JSON.parse(JSON.stringify(h)), go = () => { if (open) to.p2p.onFrame(back(), copy, p); };
    setTimeout(go, rnd() < chaos.late ? 20 + int(120) : 0);
    if (rnd() < chaos.twice) setTimeout(go, 30 + int(300));
    return true;
  } });
  const ab = side(a, b, () => ba), ba = side(b, a, () => ab);
  a.p2p.byPub.set(b.id.pubHex, ab); b.p2p.byPub.set(a.id.pubHex, ba);
  const wake = () => { a.p2p.onPeer(ab); b.p2p.onPeer(ba); };
  wake();
  return { wake, cut() { open = false; ab.authed = ba.authed = false; if (a.p2p.byPub.get(b.id.pubHex) === ab) a.p2p.byPub.delete(b.id.pubHex); if (b.p2p.byPub.get(a.id.pubHex) === ba) b.p2p.byPub.delete(a.id.pubHex); } };
}

const N = 6, PAIRS = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 3], [1, 4]];
const nodes = [], links = [];
for (let i = 0; i < N; i++) nodes.push(await boot(await LT.deriveIdentity(["iv" + i, "iv", "iv"], "iv" + i + "@x")));
const at = (i) => nodes[i].id.pubHex;
for (const [i, j] of PAIRS) {
  await nodes[i].call("people.set", [nodes[j].id.traceid, at(j), ["friend"]]);
  await nodes[j].call("people.set", [nodes[i].id.traceid, at(i), ["friend"]]);
}
PAIRS.forEach(([i, j], x) => { links[x] = link(nodes[i], nodes[j]); });
const bond = async (i, j) => (await nodes[i].call("bond.view")).bonds.find((b) => b.pub === at(j));
for (let d = 1; d <= 42; d++) {
  for (let t = 0; t < 150; t++) { const ns = await Promise.all(PAIRS.map(([i, j]) => bond(i, j))); if (ns.every((b) => b && b.n >= d)) break; await sleep(10); }
  shift += 86400000; for (const l of links) l.wake();
}
await sleep(400);
ok((await Promise.all(PAIRS.map(([i, j]) => bond(i, j)))).every((b) => b && b.n >= 42), "eight bonds grew forty-two days together");

const wealth = async (i) => -(await nodes[i].call("bond.view")).bonds.reduce((s, b) => s + b.net, 0);
/** Let every lock expire and every link meet again before judging the books. */
async function settle() {
  for (let t = 0; t < 3; t++) { await sleep(1200); for (const l of links) l.wake(); }
  await sleep(OPTS.lockBaseMs + OPTS.lockStepMs * 5);
  for (const l of links) l.wake();
  await sleep(1200);
}
async function round(name, full, trouble) {
  const ops = Math.round(full * scale);
  shift += 86400000; for (const l of links) l.wake(); await sleep(500); // a fresh day's pace
  const before = await Promise.all(nodes.map((_, i) => wealth(i))), sent = Array(N).fill(0), got = Array(N).fill(0), fees = Array(N).fill(0), why = {};
  const log = async (i) => (await nodes[i].call("bond.view")).flows, old = await Promise.all(nodes.map(async (_, i) => new Set((await log(i)).map((f) => f.dir + f.id))));
  let done = 0, live = new Set(), slow = [];
  for (let o = 0; o < ops; o++) {
    const i = int(N), j = (i + 1 + int(N - 1)) % N, amt = 0.1 * U + int(0.3 * U), to = at(j), t0 = performance.now();
    const p = nodes[i].call("bond.send", { to, amt }).then((x) => {
      if (x.ok) { done++; slow.push(performance.now() - t0); } else why[x.why] = (why[x.why] || 0) + 1;
    }, (e) => { why["threw " + e.message] = (why["threw " + e.message] || 0) + 1; }).finally(() => live.delete(p));
    live.add(p);
    if (live.size >= 12) await Promise.race([...live, sleep(500)]);
    if (trouble && o % 12 === 5) await trouble(o);
  }
  await Promise.race([Promise.all([...live]), sleep(20000)]);
  await settle();
  // Each node's own record is the report: a restart ends the caller, not the flow.
  for (let i = 0; i < N; i++) for (const f of await log(i)) if (f.state === "done" && !old[i].has(f.dir + f.id)) { if (f.dir === "in") got[i] += f.amt; else { sent[i] += f.amt; fees[i] += f.fee; } }
  const after = await Promise.all(nodes.map((_, i) => wealth(i)));
  slow.sort((a, b) => a - b);
  console.log(`# ${name}: ${done}/${ops} arrived, p50 ${Math.round(slow[slow.length >> 1])}ms p95 ${Math.round(slow[Math.floor(slow.length * 0.95)])}ms`, JSON.stringify(why));
  ok(done > ops * 0.3, `${name}: flows do arrive`);
  const apart = [];
  for (const [i, j] of PAIRS) { const a = await bond(i, j), b = await bond(j, i); if (!a || !b || a.net + b.net !== 0) apart.push([i, j, a && a.net, b && b.net]); }
  ok(!apart.length, `${name}: both ends of every bond agree ${JSON.stringify(apart)}`);
  ok(after.reduce((s, x) => s + x, 0) === 0, `${name}: nothing created or lost overall (${after.reduce((s, x) => s + x, 0)})`);
  // To the last micro-TP: what is left after my own sends, their fees and my receipts is what I earned
  // relaying. Nobody can earn less than nothing, or more than all fees paid.
  const all = fees.reduce((s, x) => s + x, 0), earned = after.map((x, i) => x - before[i] - got[i] + sent[i] + fees[i]);
  ok(earned.every((x) => x >= 0 && x <= all) && earned.reduce((s, x) => s + x, 0) === all, `${name}: every reported result is what the books say ${JSON.stringify({ all, earned, sent, got })}`);
  const vs = await Promise.all(nodes.map((k) => k.call("bond.view")));
  ok(vs.every((v) => !v.echoes.length && v.bonds.every((b) => b.state !== "faded")), `${name}: no honest node faded`);
  const over = vs.flatMap((v) => v.bonds.filter((b) => Math.abs(b.net) > b.limit || b.rooms.out < 0 || b.rooms.in < 0 || b.rooms.out + b.rooms.in !== 2 * b.limit));
  ok(!over.length, `${name}: rooms add up and no lock is left (${over.length})`);
}

await round("calm", 500);
await round("rough", 400, async () => {
  if (rnd() < 0.6) { const x = int(PAIRS.length); links[x].cut(); await sleep(50 + int(250)); links[x] = link(nodes[PAIRS[x][0]], nodes[PAIRS[x][1]]); return; }
  const i = int(N), old = nodes[i];
  PAIRS.forEach((p, x) => { if (p.includes(i)) links[x].cut(); });
  B.close(old);
  nodes[i] = await boot(old.id, { ledger: old.ledger, blobs: old.blobs, local: old.local, trust: old.trust, db: old.db });
  PAIRS.forEach((p, x) => { if (p.includes(i)) links[x] = link(nodes[p[0]], nodes[p[1]]); });
});
chaos.twice = 0.25; chaos.late = 0.3;
await round("repeated and late", 400);
chaos.twice = chaos.late = 0;

// One payment lapses while another is paid, and the line that said so is lost: only the paid one
// may be on record, since a host lets people in by that record.
{
  const [x, y] = [nodes[0], nodes[1]], there = x.p2p.byPub.get(at(1)), back = y.p2p.byPub.get(at(0)), s1 = there.send, s2 = back.send, held = [];
  let mute = false;
  back.send = (h, p) => { if (/preimage/.test(h.t)) { held.push(() => s2(h, p)); return true; } return s2(h, p); };
  there.send = (h, p) => (mute && h.t === "bond.line" ? true : s1(h, p));
  const net = (await bond(1, 0)).net, seen = new Set((await y.call("bond.view")).flows.map((f) => f.id));
  const A = x.call("bond.send", { to: at(1), amt: 7000 }); await sleep(1300);
  const Bp = x.call("bond.send", { to: at(1), amt: 11 }); await sleep(300);
  mute = true; const ra = await A; mute = false;
  held[held.length - 1](); const rb = await Bp; await sleep(300);
  back.send = s2; there.send = s1;
  const got = (await y.call("bond.view")).flows.filter((f) => f.dir === "in" && f.state === "done" && !seen.has(f.id)).map((f) => f.amt);
  ok(held.length === 2 && !ra.ok && rb.ok && got.join() === "11" && net - (await bond(1, 0)).net === 11, `only what was paid is on record (A ${ra.ok}, B ${rb.ok}, recorded ${got})`);
}

// A result is what happened: a preimage that turns up after the lock lapsed must not read as sent.
{
  const pair = await bond(0, 1), a = nodes[0], real = a.p2p.byPub.get(at(1)), keep = real.send; let hold = null;
  const back = nodes[1].p2p.byPub.get(at(0)), keepBack = back.send;
  back.send = (h, p) => { if (/preimage/.test(h.t)) { hold = () => keepBack(h, p); return true; } return keepBack(h, p); };
  const res = await a.call("bond.send", { to: at(1), amt: 1000 });
  if (hold) hold(); await sleep(500); back.send = keepBack; real.send = keep;
  await settle();
  const moved = (await bond(0, 1)).net - pair.net;
  ok((res.ok && moved === 1000) || (!res.ok && moved === 0), `a late answer is reported as it ended (ok=${res.ok}, moved=${moved})`);
}
console.log(`${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: !fail, seed, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
