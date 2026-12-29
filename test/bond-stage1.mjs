// test/bond-stage1.mjs — Regression tests for Stage 1 safety fixes (items 1–6).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const g = globalThis;
g.window = g;
g.self = g;
if (!g.localStorage) {
  const m = new Map();
  g.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() };
}
for (const rel of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), { filename: rel });
}

const LT = g.LT, B = LT.Bond, R = LT.Rule, U = LT.U;
const UNIT = 1_000_000, DAY_MS = 86_400_000;
let clockOffsetMs = 0;
const simNow = () => Date.now() + clockOffsetMs;
U.now = simNow;
LT.ui = { confirm: async () => true, choice: async () => "allow" };

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; console.error("FAIL:", msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(15); }
  return false;
}
function memTree() {
  const data = new Map();
  const key = (p) => (Array.isArray(p) ? p.join("\n") : String(p));
  return {
    async read(p) { return data.get(key(p)); },
    async write(p, v) { data.set(key(p), v); },
    async clearData(p) { data.delete(key(p)); },
    async list(prefix) {
      const pre = Array.isArray(prefix) ? prefix.join("\n") : String(prefix);
      const out = [];
      for (const [k, v] of data) if (k === pre || k.startsWith(pre + "\n")) out.push({ path: k.split("\n"), val: v });
      return out;
    },
    _data: data,
  };
}
function memLocal() {
  const m = new Map();
  const key = (p) => (Array.isArray(p) ? p.join("\n") : String(p));
  return {
    async get(p) { return m.get(key(p)); },
    async set(p, v) { m.set(key(p), JSON.parse(JSON.stringify(v))); },
    async del(p) { m.delete(key(p)); },
    async keys(prefix) {
      const pre = Array.isArray(prefix) ? prefix.join("\n") : String(prefix);
      const out = [];
      for (const k of m.keys()) if (k === pre || k.startsWith(pre + "\n")) out.push(k);
      return out;
    },
    _map: m,
  };
}
async function boot(nameOrId, shared, opts = {}) {
  const id = typeof nameOrId === "string"
    ? await LT.deriveIdentity([nameOrId, nameOrId, nameOrId], nameOrId + "@stage1")
    : nameOrId;
  const k = await LT.Kernel.boot(id, shared || undefined);
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondOpts = { now: simNow };
  k._bondConfirm = async () => true;
  k._bondConfirmWord = async () => true;
  k.reach = async (pub) => { const p = k.p2p.byPub.get(String(pub || "").toLowerCase()); return p && p.authed ? p : null; };
  if (!opts.skipWord) {
    const h = await R.ruleHash(R.SHIPPED_RULE);
    await k.call("bond.word", { rule: { path: R.SHIPPED_PATH, hash: h }, sign: true });
  }
  return k;
}
function link(a, b) {
  let dropped = false;
  const aAtB = { pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send(h, p) { if (dropped) return false; queueMicrotask(() => !dropped && a.p2p.onFrame && a.p2p.onFrame(bAtA, h, p)); return true; } };
  const bAtA = { pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send(h, p) { if (dropped) return false; queueMicrotask(() => !dropped && b.p2p.onFrame && b.p2p.onFrame(aAtB, h, p)); return true; } };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => {
    if (dropped) return;
    if (a.p2p.onPeer) a.p2p.onPeer(bAtA);
    if (b.p2p.onPeer) b.p2p.onPeer(aAtB);
  };
  wake();
  return {
    aAtB, bAtA, wake,
    drop() { dropped = true; a.p2p.byPub.delete(b.id.pubHex); b.p2p.byPub.delete(a.id.pubHex); },
  };
}
async function openAndGrow(pairs, days = 25) {
  const lks = [];
  for (const [a, b] of pairs) {
    await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
    await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
    lks.push(link(a, b));
  }
  for (let d = 1; d <= days; d++) {
    await until(async () => {
      for (const [a, b] of pairs) {
        const va = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
        const vb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
        if (!va || !vb || va.n < d || vb.n < d) return false;
      }
      return true;
    }, 3000);
    if (d < days) { clockOffsetMs += DAY_MS; for (const l of lks) l.wake(); }
  }
  return lks;
}
async function rawLine(id, realm, lane, seq, body) {
  const draft = { v: 1, by: id.pubHex, realm, lane, seq, body };
  const sig = U.hex(await id.sign(R.linePayload(draft)));
  return Object.assign(draft, { sig });
}

async function main() {
  // 1. Native WebCrypto Ed25519 sign matches pure-JS BigInt sign bit-for-bit across messages
  {
    const id = await LT.deriveIdentity(["wc", "check", "s1"], "wc-check@stage1");
    let allMatch = true;
    for (let i = 0; i < 8; i++) {
      const msg = U.utf8("eus-bond-ed25519-check-" + i + "-" + "x".repeat(i * 17));
      const sFast = await LT.ed25519.sign(id.seed, msg);
      const sBig = await LT.ed25519.signBigInt(id.seed, msg);
      if (U.hex(sFast) !== U.hex(sBig)) allMatch = false;
      if (!(await LT.ed25519.verifyBigInt(id.pub, msg, sFast))) allMatch = false;
    }
    ok(allMatch, "WebCrypto Ed25519 sign matches BigInt sign bit-for-bit and passes strict verify");
  }

  // 2. Honest cancel across disconnect + restart (relay B releases lock while A offline, B restarts, A reconnects -> A unlocks cleanly)
  {
    const a = await boot("hc-a");
    let b = await boot("hc-b");
    const c = await boot("hc-c");
    let [lAB, lBC] = await openAndGrow([[a, b], [b, c]], 25);

    const q = await a.call("bond.quote", { to: c.id.pubHex, amt: 5 * UNIT });
    ok(q.ok, "honest-cancel: quote succeeded");

    // Make C reject the lock, and drop A-B right after B receives A's lock so A misses B's initial bond.htlc.fail!
    const origC = c.p2p.onFrame;
    c.p2p.onFrame = (peer, h, p) => {
      if (h && h.t === "bond.htlc.lock") {
        peer.send({ t: "bond.htlc.fail", edge: h.edge, h: h.h, why: "Downstream rejected" });
        return;
      }
      return origC(peer, h, p);
    };
    const origB = b.p2p.onFrame;
    let droppedAB = false;
    b.p2p.onFrame = (peer, h, p) => {
      const r = origB(peer, h, p);
      if (h && h.t === "bond.htlc.lock" && peer.pub === a.id.pubHex && !droppedAB) {
        droppedAB = true;
        setTimeout(() => lAB.drop(), 10);
      }
      return r;
    };

    const sendP = a.call("bond.send", { to: c.id.pubHex, amt: 5 * UNIT, quote: q.id });
    await sleep(150);
    // Restart relay B from shared storage!
    await B.flushPaths(b);
    const bCore = { ledger: b.ledger, blobs: b.blobs, local: b.local, trust: b.trust, db: b.db };
    B.close(b);
    lBC.drop();
    b = await boot(b.id, bCore, { skipWord: true });
    // Reconnect A <-> B: B's persisted s.cancelled must re-send bond.htlc.fail so A releases lock immediately!
    lAB = link(a, b);
    const sendRes = await sendP;
    ok(!sendRes.ok, "honest-cancel: A's send failed cleanly after B restarted & reconnected");
    await until(async () => {
      const va = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
      const vb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
      return va && vb && va.rooms.out === va.limit && vb.rooms.in === vb.limit;
    }, 3000);
    const vaEnd = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
    const vbEnd = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
    ok(vaEnd.rooms.out === vaEnd.limit && vbEnd.rooms.in === vbEnd.limit,
      "honest-cancel: after B restart & reconnect, both sides release lock with zero stuck room");
    lAB.drop(); B.close(a); B.close(b); B.close(c);
  }

  // 3. Slot jam & per-peer relay quota + direct reserve + never sign >64 locks
  {
    const att = await boot("sj-att");
    const rel = await boot("sj-rel");
    const sil = await boot("sj-sil");
    const hon = await boot("sj-hon");
    const lks = await openAndGrow([[att, rel], [rel, sil], [hon, rel]], 40);
    const [lAR, lRS, lHR] = lks;
    // Silence sil on bond.htlc.lock so locks stay held
    const origSil = sil.p2p.onFrame;
    sil.p2p.onFrame = (peer, h, p) => {
      if (h && h.t === "bond.htlc.lock") return;
      return origSil(peer, h, p);
    };
    // 1) Dust (1 uTP) rejected by minRelayAmt
    const dustQ = await att.call("bond.quote", { to: sil.id.pubHex, amt: 1 });
    ok(!dustQ.ok, "slot-jam: 1 uTP relay probe rejected by minRelayAmt");

    // 2) Above-minimum locks from a single peer are capped at RELAY_PER_PEER_SLOTS (8)
    let acceptedFromAtt = 0;
    for (let i = 0; i < 12; i++) {
      const q = await att.call("bond.quote", { to: sil.id.pubHex, amt: 50_000 }); // 0.05 TP >= 0.1% of ~40 TP
      if (q.ok) {
        acceptedFromAtt++;
        att.call("bond.send", { to: sil.id.pubHex, amt: 50_000, quote: q.id }).catch(() => {});
        await sleep(30);
      }
    }
    ok(acceptedFromAtt === 8, `slot-jam: single upstream peer capped at 8 relay slots (got ${acceptedFromAtt})`);

    // 3) Honest D can still relay 5 TP AND rel can still send direct to sil!
    sil.p2p.onFrame = origSil;
    const honRes = await hon.call("bond.send", { to: sil.id.pubHex, amt: 5 * UNIT });
    const dirRes = await rel.call("bond.send", { to: sil.id.pubHex, amt: 1 * UNIT });
    ok(honRes.ok && dirRes.ok, "slot-jam: honest relay & direct send succeed while attacker holds max per-peer slots");

    lAR.drop(); lRS.drop(); lHR.drop();
    for (const k of [att, rel, sil, hon]) B.close(k);
  }

  // 4. Unresolved signed word on 2nd device refuses app sign (Item 4d across own devices)
  {
    const dev1 = await boot("w2-d1");
    const appRule = { v: 1, name: "Strict", realm: "app/local/*", checks: [{ op: "range", field: "v", min: 0, max: 10, name: "r" }] };
    const rPath = ["hub", "stage1", "rule"];
    await dev1.db.writeJSON(rPath, appRule, { kind: "rule" });
    const rHash = await R.ruleHash(appRule);
    await dev1.call("bond.word", { rule: { path: rPath, hash: rHash }, sign: true });

    // Valid app sign works; invalid app sign refused on dev1
    const good = await dev1.call("bond.sign", { realm: "t1", body: { v: 5 } });
    const bad = await dev1.call("bond.sign", { realm: "t1", body: { v: 99 } });
    ok(good && good.sig && bad && bad.ok === false && !bad.sig, "pre-sign guard: allows valid app line & refuses violating app line");

    // Device 2 has dev1's word claim synced, but NOT the rule JSON blob yet -> MUST refuse!
    const dev2 = await boot(dev1.id, null, { skipWord: true });
    const wPath = ["key", dev1.id.traceid, dev1.id.pubHex, "word", rHash];
    const wRec = (await dev1.ledger.at(wPath))[0];
    const wBlob = await dev1.blobs.get(wRec.hash);
    await dev2.blobs.put(wBlob);
    await dev2.ledger.merge(Object.assign({ path: wPath.join("\n") }, wRec));
    const badUnresolved = await dev2.call("bond.sign", { realm: "t1", body: { v: 99 } });
    ok(badUnresolved && badUnresolved.ok === false && !badUnresolved.sig,
      "pre-sign guard: 2nd device with synced word but missing rule blob refuses to sign app line");

    // Once dev2 gets the rule JSON blob, valid sign succeeds & invalid sign still refused!
    await dev2.db.writeJSON(rPath, appRule, { kind: "rule" });
    const good2 = await dev2.call("bond.sign", { realm: "t1", body: { v: 7 } });
    const bad2 = await dev2.call("bond.sign", { realm: "t1", body: { v: 11 } });
    ok(good2 && good2.sig && bad2 && bad2.ok === false && !bad2.sig,
      "pre-sign guard: once 2nd device resolves rule blob, valid succeeds and violating refused");
    B.close(dev1); B.close(dev2);
  }

  // 5. Coalesced signBondLine + superseded bond blob GC (preserves newest line, base, echo, word)
  {
    const a = await boot("gc-a");
    const b = await boot("gc-b");
    const [lAB] = await openAndGrow([[a, b]], 25);
    await B.flushPaths(a); await B.flushPaths(b);

    const blobCount = async (k) => {
      let n = 0;
      for (const h of await k.blobs.allHashes()) if (await k.blobs.has(h)) n++;
      return n;
    };
    const beforeBlobs = await blobCount(a);
    let signsA = 0;
    const origSign = a.id.sign.bind(a.id);
    a.id.sign = (...args) => { signsA++; return origSign(...args); };

    // Send 10 sequential flows and flush each -> after 30-min grace elapses, superseded blobs are GC'd so count stays bounded!
    for (let i = 0; i < 10; i++) {
      const r = await a.call("bond.send", { to: b.id.pubHex, amt: 100_000 });
      ok(r.ok, `gc-flow ${i} succeeded`);
      await B.flushPaths(a);
    }
    clockOffsetMs += 31 * 60 * 1000;
    await B.flushPaths(a);
    const afterBlobs = await blobCount(a);
    ok(afterBlobs <= beforeBlobs + 3, `blob GC keeps blob count flat after grace (${beforeBlobs} -> ${afterBlobs} after 10 flushes)`);

    // Verify newest lane, edge base, and signed word blobs are STILL intact!
    const shippedHash = await R.ruleHash(R.SHIPPED_RULE);
    const wRec = (await a.ledger.at(["key", a.id.traceid, a.id.pubHex, "word", shippedHash]))[0];
    ok(wRec && !!(await a.blobs.getJSON(wRec.hash)), "blob GC preserved own word blob");
    const eRec = (await a.ledger.at(["key", a.id.traceid, a.id.pubHex, "bond", "edge", b.id.pubHex]))[0];
    const eDoc = eRec && await a.blobs.getJSON(eRec.hash);
    ok(eDoc && eDoc.base && eDoc.base.n >= 25, "blob GC preserved newest edge & co-signed base blob");

    // Verify coalescing: 4 concurrent direct sends on A -> B produce strictly fewer signs than 4 * 2 = 8 line signs!
    signsA = 0;
    const conc = await Promise.all([
      a.call("bond.send", { to: b.id.pubHex, amt: 50_000 }),
      a.call("bond.send", { to: b.id.pubHex, amt: 50_000 }),
      a.call("bond.send", { to: b.id.pubHex, amt: 50_000 }),
      a.call("bond.send", { to: b.id.pubHex, amt: 50_000 }),
    ]);
    ok(conc.every((x) => x.ok) && signsA < 8, `coalesced signBondLine cut concurrent line signs (${signsA} < 8 for 4 concurrent flows)`);

    lAB.drop(); B.close(a); B.close(b);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
