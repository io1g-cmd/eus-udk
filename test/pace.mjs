// node test/pace.mjs — attention weights order and space sync; they never add a second limit.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = { _d: new Map(), getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }, setItem(k, v) { this._d.set(k, String(v)); }, removeItem(k) { this._d.delete(k); } };
const html = readFileSync(join(root, "index.html"), "utf8");
const list = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((f) => /^(sys|core|net)\/|^(linetree|kernel)\.js$|^vendor\/(qrcodegen|noble)/.test(f));
for (const f of [...list, "foundation/groups.js"]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U, Place, Pace } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const until = async (fn, ms = 2000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) return false; await U.sleep(5); } return true; };
const X = "a".repeat(64), Y = "b".repeat(64), Z = "c".repeat(64);
let seq = 0;

async function node(config) {
  const n = "n" + (++seq), id = await LT.deriveIdentity([n, n, n], n + "@x");
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" })), blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id), db = new LT.PathDB(ledger, blobs, trust, id), byPub = new Map();
  const k = { id, ledger, blobs, trust, db, frames: { on() { return () => {}; } }, config: Object.assign({ dwellMs: 3000, freqGraceMs: 5000, live: 240 }, config),
    p2p: { byPub, _denyDirect: new Set(), listPresence: () => [], reachOf: () => "nat" } };
  k.local = await LT.Local.open("lt-local-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  return k;
}
/** Wire a → b; frames land in b, and every send is timed. */
async function pair(a, b, law = "E:3600:L:O:friend", roots = [["topic"]]) {
  const sent = [];
  const toA = { sid: a.id.traceid, pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send: () => true };
  const toB = { sid: b.id.traceid, pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send(h, p) { sent.push({ h, at: Date.now() }); setTimeout(() => b.port._onFrame(toA, h, p), 0); return true; } };
  a.p2p.byPub.set(b.id.pubHex, toB); b.p2p.byPub.set(a.id.pubHex, toA);
  for (const [m, o] of [[a, b], [b, a]]) {
    await m.trust.tagUser("friend", o.id.pubHex, { traceid: o.id.traceid });
    for (const r of roots) await m.trust.setPathTags(r, [law]);
  }
  for (const [m, o] of [[a, b], [b, a]]) {
    const p = await o.trust.policyFor(m.id.pubHex, { dwellMs: 3000 });
    p.live = o.port.live.advertise();
    await m.port._applyPeerPolicy({ pub: o.id.pubHex }, p);
    for (const j of m.port._jobs.values()) j.nextDue = Date.now() + 1e12;
  }
  a.port.live._q.clear(); b.port.live._q.clear();
  return { toA, toB, sent };
}
const HK = { lat: 22.28, lng: 114.16 }, ANTI = { lat: -22.28, lng: -65.84 };
const far = (k, pub) => k.port.pace.set({ at: HK, peers: [{ pub, at: ANTI }] });
const has = async (k, p) => (await k.ledger.at(p)).length > 0;

// 1. coordinates
{
  ok(JSON.stringify(Place.geo({ lat: 1.123456, lng: 2, label: "x" })) === '{"lat":1.12346,"lng":2,"label":"x"}', "old geo shape is unchanged");
  const g = Place.geo({ lat: 1, lng: 2, alt: -40.26, space: "m".repeat(50) });
  ok(g.alt === -40.3 && g.space.length === 32, "alt to 0.1 m, space to 32 chars");
  ok(Place.geo({ lat: 1, lng: 2, alt: 0 }).alt === 0 && !("alt" in Place.geo({ lat: 1, lng: 2, alt: null })) && !("alt" in Place.geo({ lat: 1, lng: 2, alt: "up" })), "alt only when finite");
  ok(Place.distKm(HK, { ...HK, space: "nowhere" }) === null && Place.distKm(HK, { ...HK, space: "earth" }) === 0, "a frame that lies nowhere known is no distance, earth is the default");
  const up = Place.distKm(HK, { lat: 22.28, lng: 114.16, alt: 0, space: "moon" }); ok(up > 3.7e5 && up < 4e5 && Place.distKm(HK, { ...HK, space: "mars" }) > 1e8, "the Moon is far, Mars farther");
  Place.frame("hab", { in: "mars", at: { lat: 4, lng: 137, alt: 10 } }); const bed = { x: 0, y: .002, z: 0, space: "hab" }, door = { x: .03, y: 0, z: .04, space: "hab" };
  ok(Math.abs(Place.distKm({ ...bed, y: 0 }, door) - .05) < 1e-9 && Place.distKm(bed, { lat: 4, lng: 137, space: "mars" }) < 1 && Place.distKm(bed, HK) > 1e8, "a house on Mars measures its rooms in metres, its town in km, and Earth from afar");
  let bad = 0; for (const f of [() => Place.frame("earth", { in: "", at: [0, 0, 0] }), () => Place.frame("hab", { in: "hab" })]) try { f(); } catch { bad++; } ok(bad === 2, "nobody moves the Earth, and nothing lies in itself");
  const g1 = Place.guess({ tz: "Asia/Hong_Kong" }), g2 = Place.guess({ tz: "Asia/Calcutta" }), g3 = Place.guess({ tz: "UTC", offset: 540, langs: ["ja-JP"] }), g4 = Place.guess({ tz: "UTC", offset: -300, langs: ["en"] });
  ok(Place.km(g1, HK) < 80 && g2.label === "Kolkata" && g3.label === "Tokyo" && Math.abs(g4.lng + 75) < 1, "a region from the clock, then language, then the sun");
  const r = Place.rough(g1); ok(r.lat % 5 === 0 && r.lng % 5 === 0 && !r.label, "what others hear is a cell of five degrees without a name");
  ok(Math.abs(Place.distKm({ ...HK, alt: 500 }, { ...HK, alt: -500 }) - 1) < 1e-9, "tower over a mine is 1 km");
  ok(Place.distKm(HK, ANTI) === Place.km(HK, ANTI) && Place.km(HK, { ...HK, alt: 9000 }) === 0, "km stays flat");
}

// 2. radial decay
const K = await node();
{
  const w = [0, 30, 60, 300, 3000, 12000, 20000, 20015].map((d) => Pace.radial(d, 30, 20000));
  ok(w[0] === 1 && w[1] === 1 && w.every((v, i) => !i || v <= w[i - 1]) && w[2] < 1 && w[4] < 0.3, "falls outward from near");
  ok(Math.abs(w[7] - 0.03) < 1e-6 && w[7] > 0, "antipode keeps the floor");
  const p = K.port.pace;
  {
    const F = await node(), q = F.port.pace; await Place.home(F, { at: HK }); await q.settle();
    ok(q.weight(X) === 0.5 && q.tell().accKm === 600, "from the first second I have a region; who says nothing is neutral");
    q.hear(X, { lat: 25, lng: 115 }); q.hear(Y, { lat: 50, lng: -5 }); q.hear(Z, { lat: 0, lng: 0, alt: 0, space: "moon" });
    ok(q.weight(X) === .75 && q.weight(Y) < .2 && q.weight(Z) < .04 && q.weight(Y) > q.weight(Z), "same region at once, across the world later, the Moon last: " + [X, Y, Z].map((v) => q.weight(v).toFixed(3)));
    {
      const mine = F.id.pubHex, lamp = "contact\nme@x\n" + mine + "\niot\nlamp", fridge = "contact\nme@x\n" + mine + "\niot\nfridge", hk = "market\ngwecn\na", br = "market\ng6gyf\na";
      q.set({ things: [{ path: lamp, at: HK }, { path: fridge, at: { lat: 0, lng: 0, alt: 420000, space: "iss" } }] }, "home"); q.setSelf("earth", HK);
      ok(q.weight(mine, lamp + "\non") === 1 && q.weight(mine, fridge + "\ndoor") < .7 && q.weight(mine, "contact\nme@x\n" + mine + "\nnote") === 1, "my lamp here before my own fridge on the station: " + q.weight(mine, fridge).toFixed(2));
      ok(q.weight("-", hk) > .7 && q.weight("-", br) < .1, "an address that holds a place is weighed by it, without any program saying so: " + [hk, br].map((x) => q.weight("-", x).toFixed(2)));
      const P0 = F.port, H = (c) => c.repeat(64); P0._needHashes.set(H("1"), { path: br, ts: U.now() }); P0._needHashes.set(H("2"), { path: hk, ts: U.now() - 3e6 }); ok(P0._wantRank(H("2")) > P0._wantRank(H("1")), "bytes too: near and older before far and newer");
      q.set({ at: { lat: -23.5, lng: -46.6 }, nearKm: 300 }, "map"); ok(q.weight("-", br) > .7 && P0._wantRank(H("1")) > P0._wantRank(H("2")) - 1e5, "and while I look at the far side, it is near"); q.set({ clear: true }, "map"); P0._needHashes.delete(H("1")); P0._needHashes.delete(H("2"));
      const order = []; P0._sendLimit = () => 1; P0._sendActive = 1; for (const [n, v] of [["far", Y], ["near", X]]) P0._enqueueSend(async () => order.push(n), v); P0._sendActive = 0; P0._pumpSend(); await U.sleep(20); ok(order.join() === "near,far", "serving: the near one first: " + order); delete P0._sendLimit;
    }
    {
      const sent = [], L0 = F.port.live, was = L0._authedPeers, W = "d".repeat(64), me = F.id.pubHex; F.port._selfMeshOn = () => true; L0._authedPeers = () => [{ pub: me, send: (h) => sent.push(["mine", h.t, h.pub]) }, { pub: Y, send: (h) => sent.push(["other", h.t, h.pub]) }];
      q.noteCall("any/app", "db.resolve", [["profile", "w@x", W]]); q.noteCall("any/app", "db.resolve", [["profile", "w@x", W]]); ok(JSON.stringify(sent) === JSON.stringify([["mine", "port.attn", W]]), "whom I look at, my other devices hear once, and nobody else: " + sent.length);
      const V = "e".repeat(64); q.hear(V, { lat: -23, lng: -46 }); F.port.pace.onShared({ pub: Y }, { pub: V }); const no = q.weight(V); q.onShared({ pub: me }, { pub: V }); ok(no < .2 && q.weight(V) === .8 && sent.length === 1, "what my phone looks at, this one attends to; a stranger cannot say so, and it is not passed on");
      ok(F.port._holderRank([Y, X, me])[0] === me && F.port._holderRank([Y, X])[0] === X, "the same bytes: from my own device first, then from who is near"); L0._authedPeers = was; delete F.port._selfMeshOn;
    }
    q.set({ focus: [Z] }, "app"); ok(q.weight(Z) === 1, "but whoever I look at comes first, wherever he is"); q.set({ clear: true }, "app");
    await Place.home(F, { off: true }); ok(!q.tell() && q.weight(Y) === 0.5, "turned off: nothing told, everyone equal again");
    await Place.home(F, { off: false, share: false }); ok(!q.tell(), "or used and not told");
  }
  ok(p.weight(X) === 0.5, "nothing known is neutral");
  p.setSelf("earth", HK);
  p.set({ peers: [{ pub: X, at: ANTI }, { pub: Y, at: { lat: 22.3, lng: 114.2 } }] }, "app");
  p.set({ space: "elsewhere", peers: [{ pub: Z, at: HK }] }, "app");
  ok(p.weight(Y) === 1 && p.weight(X) < 0.04, "near 1, antipode at the floor");
  ok(p.weight(Z) === 0.5, "a peer in another space is not measured from earth");
  p.set(Place.scope({ at: ANTI, km: 50 }), "map");
  ok(p.weight(X) === 1 && p.weight(Y) === 1, "a place scope is an anchor of its own beside mine");
  p.set({ clear: true }, "map");
  ok(p.weight(X) < 0.04, "clear takes the anchor back");
}

// 3. one-sided focus
{
  const A = await node(), B = await node(), a = A.id.pubHex, b = B.id.pubHex;
  far(A, b); far(B, a);
  A.port.pace.set({ focus: [b, { pub: X, w: 0.7 }], ttlMs: 80 }, "app");
  ok(A.port.pace.weight(b) === 1 && B.port.pace.weight(a) < 0.04, "A looks at B, B does not have to look back");
  ok(A.port.pace.weight(X) === 0.7, "a given weight is used");
  await U.sleep(100);
  ok(A.port.pace.weight(b) < 0.04, "focus ends with its ttl");
  A.port.pace.set({ bypass: true }, "pro");
  ok(A.port.pace.weight(b) === 1, "bypass lifts everyone");
}

// 4. reads through the gate, no app code; kernel API
{
  const k = await LT.Kernel.boot(await LT.deriveIdentity(["g", "g", "g"], "g@x"));
  k.port.stop(); try { k.p2p.signal.close(); } catch {}
  const app = { path: ["hub", "zz"], name: "zz", key: "hub/zz" }, p = k.port.pace, run = (op, ...a) => LT.Gate.exec(k, app, op, a).catch(() => null);
  for (const pub of [X, Y, Z]) far(k, pub);
  await run("db.resolve", ["profile", "x@x", X]);
  await run("call", "people.circle", [Y]);
  ok(p.weight(X) === 0.8 && p.weight(Y) === 0.8 && p.weight(Z) < 0.04, "reading someone raises only him");
  await run("call", "topic.person", { pub: Z });
  ok(p.weight(Z) === 0.8, "a {pub} argument counts");
  await run("call", "net.pace", { focus: [Z] });
  ok(p.weight(Z) === 1 && [...p._focus.keys()].some((x) => x.startsWith("hub/zz\0")), "net.pace belongs to the calling app");
  const st = await run("call", "net.paceStats");
  ok(st && st.spaces.length === 1 && st.reads === 3 && st.queued === 0, "paceStats through the gate");
  ok((await run("call", "net.flush", { pub: X })).ok && p.weight(X) === 1, "net.flush pins");
  ok(k.catalog({ readOnly: true }).cmds.some((c) => c.name === "net.paceStats" || c.ref === "net.paceStats" || (c.ns === "net" && c.method === "paceStats")), "paceStats is read only");
  await k.halt();
}

// 5 + 7. far claims wait, near ones pass, a write reads what waits first
{
  const A = await node(), C = await node(), B = await node(), ab = await pair(A, B), cb = await pair(C, B);
  far(B, A.id.pubHex);
  B.port.pace.set({ focus: [C.id.pubHex], ttlMs: 60000 }, "app");
  const mk = async (k, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await k.db.writeText(["topic", "t", k.id.traceid + i], "v" + i)); return out; };
  const slow = await mk(A, 30), quick = await mk(C, 1);
  const verify = LT.Identity.verify; let gap = 0, last = performance.now(), ticks = 0;
  LT.Identity.verify = async (...a) => { const e = performance.now() + 2; while (performance.now() < e); return verify(...a); };
  const beat = setInterval(() => { const t = performance.now(); gap = Math.max(gap, t - last); last = t; ticks++; }, 1);
  await B.port._onFrame(ab.toA, { t: "port.live", claims: slow, hop: 0 });
  ok(B.port.live.queued() === 30 && !(await has(B, ["topic", "t", A.id.traceid + 0])), "far claims are queued, not verified on arrival");
  await B.port._onFrame(cb.toA, { t: "port.live", claims: quick, hop: 0 });
  ok(await has(B, ["topic", "t", C.id.traceid + 0]) && B.port.live.queued() > 20, "a watched peer goes past the queue");
  await until(() => B.port.live.queued() <= 15);
  clearInterval(beat);
  ok(ticks > 5 && gap < 40, "slices leave the thread free (longest gap " + gap.toFixed(1) + " ms)");
  await until(() => !B.port.live.queued());
  const more = await Promise.all(Array.from({ length: 20 }, (_, i) => A.db.writeText(["topic", "t", "late" + i], "w" + i)));
  A.port.live._q.clear(); // prevent A's debounced live flush from re-sending duplicates while B drains
  await B.port._onFrame(ab.toA, { t: "port.live", claims: more, hop: 0 });
  const left = B.port.live.queued();
  let seen = -1;
  const claim = B.ledger.claim.bind(B.ledger);
  B.ledger.claim = async (...a) => { seen = B.port.live.queued(); return claim(...a); };
  await B.db.writeText(["topic", "t"], "reply");
  ok(left > 0 && seen === 0 && await has(B, ["topic", "t", "late19"]), "every waiting claim is in before mine is signed");
  LT.Identity.verify = verify;

  const old = await A.db.writeText(["topic", "one"], "old"); await U.sleep(2);
  const neu = await A.db.writeText(["topic", "one"], "new");
  await B.port._onFrame(ab.toA, { t: "port.live", claims: [old, neu], hop: 0 });
  await B.port.pace.flush({ pub: A.id.pubHex });
  const row = (await B.ledger.at(["topic", "one"])).find((c) => c.pub === A.id.pubHex);
  ok(row && row.hash === neu.hash && B.port.live.queued() === 0, "flush leaves the newest one standing");
  await B.port._onFrame(ab.toA, { t: "port.live", claims: [old], hop: 0 });
  ok((await B.ledger.at(["topic", "one"])).find((c) => c.pub === A.id.pubHex).hash === neu.hash, "a late older claim changes nothing");
  ok(B.port.pace.weight(A.id.pubHex) === 1, "flushed peer is pinned");
}

// 6. cadence, budget, groups
{
  const A = await node({ live: 4 }), B = await node(), w = await pair(A, B), b = B.id.pubHex;
  A.port.pace.set({ focus: [b], ttlMs: 60000 }, "app");
  for (let i = 0; i < 10; i++) await A.db.writeText(["topic", "m" + i], "m");
  await until(() => A.port.stats.liveOut >= 4 && A.port.stats.liveSkipped >= 6);
  await A.port.pace.flush({ pub: b });
  ok(A.port.stats.liveOut === 4, "focus and flush stay inside config.live");
  for (const f of [0, 1, 0, 1]) { A.port.pace.set({ clear: true }, "app"); if (f) A.port.pace.set({ focus: [b] }, "app"); else far(A, b); A.port.live._take(b, f ? 4 : 1); }
  ok(A.port.stats.liveOut === 4 && !A.port.live._take(b, 4), "a moving weight does not refill the budget");

  const C = await node(), D = await node(), cd = await pair(C, D), d = D.id.pubHex;
  far(C, d);
  const t0 = Date.now();
  await C.db.writeText(["topic", "s"], "1"); await U.sleep(2); await C.db.writeText(["topic", "s"], "2");
  await U.sleep(400);
  ok(cd.sent.length === 0 && C.port.live.held() === 1, "far peer: slower beat, only the newest version is held");
  C.port.pace.set({ focus: [d] }, "app");
  ok(await until(() => cd.sent.length === 1, 500) && Date.now() - t0 < 2000, "looking at him releases it at once");

  const G = { roleOf: (p) => (p === b ? "kyc" : "public"), enabled: () => true, liveSendRate: () => 8, liveAdvertised: (_, n) => n, noteContact: async () => ({}) };
  const E = await node({ live: 4 }), F = await node(), e = await pair(E, F);
  E.groups = G;
  for (let i = 0; i < 12; i++) await E.db.writeText(["topic", "g" + i], "m");
  ok(await until(() => E.port.stats.liveSkipped >= 4) && E.port.stats.liveOut === 8, "group rate still decides, weight 0.5+ takes all of it");
  far(E, F.id.pubHex); E.port.live._bucket.clear(); E.port.stats.liveOut = 0;
  for (let i = 0; i < 6; i++) await E.db.writeText(["topic", "h" + i], "m");
  await E.port.live._release(F.id.pubHex); await until(() => E.port.live.held() === 6, 400); await E.port.live._release(F.id.pubHex);
  ok(E.port.stats.liveOut === 1, "a far peer gets its share of the group rate, never zero");
  void e;

  const p = K.port.pace;
  const job = (freq, peer) => ({ freq, peer, path: "topic" });
  ok(p.wait(job(5, Y), 5000) === 5000 && p.wait(job(5, X), 5000) === 60000 && p.wait(job(3600, X), 36e5) === 36e5, "only real-time clocks stretch, capped at a minute");
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
