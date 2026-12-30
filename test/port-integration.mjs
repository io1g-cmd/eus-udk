// node test/port-integration.mjs
import { readFileSync } from "fs";
import { createServer } from "http";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "net/greet.js", "net/p2p.js", "net/port.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const MAX_ASK_ANSWERS = 2; // mirrors MAX_POLICY_ASK in net/port.js
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };

const STUB_HOST = "carry.lab.invalid";
function pubFetchUrl(hash) {
  return `https://${STUB_HOST}/fetch/${hash}`;
}
function pubHangUrl(path) {
  return `https://${STUB_HOST}/hang-get/${path}`;
}
function fetchOnlyLanes(stubPort) {
  return makeCarryCfg(stubPort).lanes.filter((l) => !l.push);
}
function httpAt(stubPort) {
  return { base: `http://127.0.0.1:${stubPort}/upload`, method: "PUT" };
}
function ipfsGw() {
  return { gateway: `https://${STUB_HOST}` };
}
/** CIDv0 alphabet is base58 (no 0, O, I, l). Hex slices are not valid Qm ids. */
function fakeQm(hash) {
  const alpha = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const hex = String(hash || "");
  let s = "Qm";
  for (let i = 0; i < 44; i++) s += alpha[parseInt(hex[i % hex.length] || "1", 16) % alpha.length];
  return s;
}
function laneAt(stubPort, kind, push) {
  if (push) return httpAt(stubPort);
  if (kind === "ipfs") return ipfsGw();
  return {};
}
function makeCarryCfg(stubPort, extra = {}) {
  const L = (kind, upto, timeoutMs, with_, push = false) =>
    ({ kind, on: true, upto, timeoutMs, with: with_, push, at: laneAt(stubPort, kind, push) });
  return Object.assign({
    defaultExpiryMs: 3600000,
    maxConcurrent: 3,
    lanes: [
      L("http", 65536, 4000, false),
      L("rtc", 65536, 4000, true),
      L("station", 65536, 4000, true),
      L("ipfs", 65536, 4000, false),
      L("http", 67108864, 30000, false),
      L("rtc", 67108864, 30000, false),
      L("station", 67108864, 30000, false),
      L("ipfs", 67108864, 30000, false),
      L("http", 0, 600000, false, true),
      L("rtc", 0, 600000, false),
      L("station", 0, 600000, false),
      L("http", 0, 5000, false),
    ],
  }, extra);
}
function applyCarry(node, carryCfg) {
  node.config = Object.assign({ dwellMs: 3000, portThreads: 1, needParallel: 1 }, node.config, { carry: carryCfg });
}
async function urlRace(port, hash, kinds) {
  const { size, entries } = await port.resolveCarry(hash);
  const want = kinds instanceof Set ? kinds : new Set(kinds);
  const batches = port._laneBatches(port._lanesFor(size));
  for (const batch of batches) {
    const lane = batch[0];
    const adapter = LT.Carry.get(lane && lane.kind);
    if (!adapter || adapter.cls !== "url") continue;
    const urlLanes = batch.filter((l) => want.has(l.kind));
    if (urlLanes.length && await port._planUrlRace(hash, urlLanes, batch, entries)) return true;
  }
  return false;
}

class Frames {
  constructor() { this.h = new Map(); }
  on(prefix, fn) {
    let set = this.h.get(prefix);
    if (!set) { set = new Set(); this.h.set(prefix, set); }
    set.add(fn);
    return () => set.delete(fn);
  }
  dispatch(peer, header, payload) {
    const set = this.h.get(String(header.t || "").split(".")[0]);
    if (set) for (const fn of set) fn(peer, header, payload);
  }
}

async function mkNode(answers, tid) {
  const id = await LT.deriveIdentity(answers, tid);
  return mkNodeFromId(id);
}

async function mkNodeFromId(id) {
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }), { rateLimit: { windowMs: 2000, max: 50 } });
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const frames = new Frames();
  const byPub = new Map();
  const k = {
    id, ledger, blobs, trust, db, frames,
    config: { dwellMs: 3000, portThreads: 1, portSendThreads: "auto", freqGraceMs: 5000 },
    p2p: {
      byPub,
      _denyDirect: new Set(),
      deny(pubs) { for (const p of pubs || []) if (p) this._denyDirect.add(p); return [...this._denyDirect]; },
      listPresence() { return [...byPub.values()].map((p) => ({ sid: p.sid, pub: p.pub, traceid: p.traceid })); },
      reachOf(pub) {
        const peer = byPub.get(pub);
        if (peer && peer.authed) return peer.reach || "nat";
        return this.listPresence().some((p) => p.pub === pub) ? "live" : "offline";
      },
    },
  };
  k.local = await LT.Local.open("lt-local-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  k.greet = new LT.Greet(k);
  return k;
}

function link(a, b) {
  const peerB = {
    sid: "b", pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(header, payload) { setTimeout(() => b.frames.dispatch(peerA, header, payload), 0); },
  };
  const peerA = {
    sid: "a", pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(header, payload) { setTimeout(() => a.frames.dispatch(peerB, header, payload), 0); },
  };
  a.p2p.byPub.set(b.id.pubHex, peerB);
  b.p2p.byPub.set(a.id.pubHex, peerA);
  return { peerA, peerB };
}

async function main() {
  {
    const t = LT.parsePathTag("T:86400:L:R:friend:vip");
    ok(t && t.mode === "T" && t.freq === 86400 && t.xfer === "L" && t.audit === "R" && t.tag === "friend:vip", "parsePathTag with audit");
    ok(t.dir === "E" && t.intro, "T wire letter parses as xferDir E + intro");
    ok(LT.parsePathTag("E:86400:D:O:friend").dir === "E" && !LT.parsePathTag("E:86400:D:O:friend").intro, "E is xfer only");
    ok(!LT.parsePathTag("E:86400:D"), "missing audit+tag rejected");
    ok(LT.parsePathTag("E:86400:D:O:friend").audit === "O", "5-field tag with audit");
    const partial = LT.parsePathTag("::::room");
    ok(partial && partial.partial && partial.tag === "room" && !partial.mode, "blank fields parse as inherit");
    const freqOnly = LT.parsePathTag(":3600:::fast");
    ok(freqOnly && freqOnly.freq === 3600 && freqOnly.partial, "freq-only partial");
    const clockOnly = LT.parsePathTag(":3600:::");
    ok(clockOnly && clockOnly.freq === 3600 && !clockOnly.tag && clockOnly.partial, "freq without roster name");
    ok(LT.parsePathTag("3600") && LT.parsePathTag("3600").freq === 3600 && !LT.parsePathTag("3600").tag,
      "bare number is freq-only");
    ok(!LT.parsePathTag("::::"), "all-blank rejected");
    const idx = LT.indexPathEntries([
      { path: "contact", raw: "E:86400:D:O:friend" },
      { path: "contact\nme\npeer", raw: "::::room" },
      { path: "contact\nme\npeer\nlive", raw: ":0:::live" },
    ]);
    const room = LT.resolveAt(idx, "contact\nme\npeer\nmsg");
    ok(room && room.collapsed && room.collapsed.mode === "E" && room.collapsed.freq === 86400 && room.collapsed.tag === "room",
      "::::room inherits clocks from contact");
    const live = LT.resolveAt(idx, "contact\nme\npeer\nlive\nnow");
    ok(live && live.collapsed && live.collapsed.freq === 0 && live.collapsed.mode === "E" && live.collapsed.tag === "live",
      "child freq 0 kept; other fields inherit");
    {
      const mix = LT.indexPathEntries([
        { path: "contact", raw: "T:1:D:R:council" },
        { path: "contact", raw: "E:86400:D:O:friend" },
        { path: "contact\nroom", raw: "::::room" },
      ]);
      const r = LT.resolveAt(mix, "contact\nroom\nmsg");
      ok(r && r.collapsed && r.collapsed.mode === "E" && r.collapsed.audit === "O" && r.collapsed.tag === "room",
        "::::room uses clock donor E/O, not T>E collapse");
      const same = LT.indexPathEntries([
        { path: "contact", raw: "T:1:D:R:room" },
        { path: "contact", raw: "E:86400:D:O:friend" },
        { path: "contact\nroom", raw: "::::room" },
      ]);
      const s = LT.resolveAt(same, "contact\nroom");
      ok(s && s.collapsed && s.collapsed.mode === "T" && s.collapsed.audit === "R",
        "same tag name inherits that tag, not friend clocks");
      const clk = LT.indexPathEntries([
        { path: "contact", raw: "E:86400:D:O:friend" },
        { path: "contact\nlive", raw: ":0:::" },
      ]);
      const c = LT.resolveAt(clk, "contact\nlive\nnow");
      ok(c && c.collapsed && c.collapsed.freq === 0 && c.collapsed.tag === "friend" && c.collapsed.mode === "E",
        "freq-only node keeps clock, inherits parent roster (not a new fence)");
    }
    ok(!LT.parsePathTag("E:1:friend"), "missing xfer rejected");
    ok(!LT.parsePathTag("X:1:D:t"), "bad mode rejected");
    {
      const bad = LT.parsePathTagList(["E:0:D:O:friend", "bad"]);
      ok(bad.valid.length === 1 && bad.invalid.length === 1, "parsePathTagList splits invalid");
    }
    const jobs = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "home", mode: "E", freq: 3600, xfer: "D", tag: "friends", raw: "E:3600:D:O:friends" },
        { path: "home", mode: "T", freq: 86400, xfer: "D", tag: "friends", raw: "T:86400:D:O:friends" },
      ] },
      { paths: [
        { path: "home", mode: "S", freq: 604800, xfer: "D", tag: "dude", raw: "S:604800:D:O:dude" },
      ] }
    );
    ok(jobs.length === 1, "T>E merge → one job");
    ok(jobs[0].myMode === "T" && jobs[0].trust && jobs[0].intro && jobs[0].dir === "E" &&
      jobs[0].freq === 604800 && jobs[0].canReq && jobs[0].autoBlob,
      "T wins; xferDir E drives bytes on canReq; intro separate");

    const guest = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "book", mode: "E", freq: 100, xfer: "D", tag: "everyone", raw: "E:100:D:O:everyone" },
        { path: "book", mode: "T", freq: 10, xfer: "D", tag: "friend", raw: "T:10:D:O:friend" },
      ] },
      { paths: [
        { path: "book", mode: "E", freq: 50, xfer: "D", tag: "everyone", raw: "E:50:D:O:everyone" },
      ] }
    );
    ok(guest.length === 1 && guest[0].myMode === "T" && guest[0].freq === 50,
      "everyone∩friend: T>E single thread, max freq");

    const rs = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "book", mode: "R", freq: 10, xfer: "D", tag: "vip", raw: "R:10:D:O:vip" },
        { path: "book", mode: "S", freq: 30, xfer: "L", tag: "everyone", raw: "S:30:L:O:everyone" },
      ] },
      { paths: [
        { path: "book", mode: "S", freq: 10, xfer: "D", tag: "x", raw: "S:10:D:O:x" },
        { path: "book", mode: "R", freq: 30, xfer: "D", tag: "y", raw: "R:30:D:O:y" },
      ] }
    );
    ok(rs.length === 1 && rs[0].canReq && rs[0].canSup && rs[0].freq === 30 && rs[0].autoBlob,
      "R=S tier: one merged pipe both dirs");

    const listen = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [{ path: "hub", mode: "E", freq: 10, xfer: "L", tag: "friend", raw: "E:10:L:O:friend" }] },
      { paths: [{ path: "hub", mode: "E", freq: 10, xfer: "D", tag: "dude", raw: "E:10:D:O:dude" }] }
    );
    ok(listen.length === 1 && listen[0].autoBlob === false && listen[0].xfer === "L",
      "my L grant never OR-upgrades to autoBlob D");

    const inherited = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [{ path: "hub", mode: "E", freq: 10, xfer: "L", tag: "friend", raw: "E:10:L:O:friend" }] },
      { paths: [{ path: "hub\nsys", mode: "E", freq: 20, xfer: "D", tag: "dude", raw: "E:20:D:O:dude" }] }
    );
    ok(inherited.some((j) => j.path === "hub\nsys" && j.freq === 20 && j.known), "deep path job via ancestor cover");
    ok(!inherited.some((j) => j.path === "hub"), "parent path not covered by child-only peer");

    const tKeep = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "contact", mode: "E", freq: 1, xfer: "D", tag: "friend", raw: "E:1:D:O:friend" },
        { path: "contact\ncouncil", mode: "T", freq: 1, xfer: "D", tag: "council", raw: "T:1:D:O:council" },
      ] },
      { paths: [
        { path: "contact", mode: "E", freq: 1, xfer: "D", tag: "friend", raw: "E:1:D:O:friend" },
        { path: "contact\ncouncil", mode: "T", freq: 1, xfer: "D", tag: "council", raw: "T:1:D:O:council" },
      ] }
    );
    ok(tKeep.some((j) => j.path === "contact" && !j.trust), "E parent job stays");
    ok(tKeep.some((j) => j.path === "contact\ncouncil" && j.trust), "T child not subsumed — cosign is a distinct meeting");

    const iotLive = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "contact", mode: "E", freq: 1, xfer: "D", tag: "friend", raw: "E:1:D:O:friend" },
        { path: "contact\niot", raw: ":0:::" },
      ] },
      { paths: [
        { path: "contact", mode: "E", freq: 1, xfer: "D", tag: "friend", raw: "E:1:D:O:friend" },
      ] }
    );
    ok(iotLive.some((j) => j.path === "contact" && j.freq === 1), "friend parent clock stays");
    ok(iotLive.some((j) => j.path === "contact\niot" && j.freq === 0 && j.myTag === "friend"),
      ":0::: same roster, own live meeting");

    const provisional = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: [
        { path: "home", mode: "E", freq: 30, xfer: "D", tag: "friend", raw: "E:30:D:O:friend" },
        { path: "home", mode: "E", freq: 90, xfer: "D", tag: "everyone", raw: "E:90:D:O:everyone" },
      ] },
      null
    );
    ok(provisional.length === 1 && provisional[0].known === false && provisional[0].freq === 90,
      "provisional merge everyone+friend → one job max freq");
    ok(LT.isEveryone("everyone") && LT.modeRank("T") > LT.modeRank("E") && LT.modeRank("R") === LT.modeRank("S"),
      "everyone + modeRank T>E>R=S");

    // IoT stress: many stale tags + ancestor/child path overlap → still one visit root
    const stale = [];
    for (let i = 0; i < 40; i++)
      stale.push({ path: "book", mode: "E", freq: 100 + i, xfer: "D", tag: "old" + i, raw: "E:" + (100 + i) + ":D:O:old" + i });
    stale.push({ path: "book", mode: "T", freq: 7, xfer: "D", tag: "friend", raw: "T:7:D:O:friend" });
    stale.push({ path: "book\ndevice\n1", mode: "E", freq: 999, xfer: "D", tag: "everyone", raw: "E:999:D:O:everyone" });
    const iot = new LT.Trust({ each() {} }, {}, { pubHex: "me" }).consensusJobs(
      { paths: stale },
      { paths: [
        { path: "book", mode: "E", freq: 50, xfer: "D", tag: "everyone", raw: "E:50:D:O:everyone" },
        { path: "book\ndevice\n1", mode: "S", freq: 50, xfer: "D", tag: "x", raw: "S:50:D:O:x" },
      ] }
    );
    ok(iot.length === 1 && iot[0].path === "book" && iot[0].myMode === "T" && iot[0].freq === 50,
      "40 stale tags + child path subsumed under book; T wins");
    const c = LT.collapseTagLaws(stale.filter((t) => t.path === "book"));
    ok(c && c.mode === "T" && c.freq === 7, "collapseTagLaws: T dominates 40×E");
    const cE = LT.collapseTagLaws(stale.filter((t) => t.path === "book" && t.mode === "E"));
    ok(cE && cE.mode === "E" && cE.sources.length === 40 && cE.freq === 139, "collapse 40 E → one law max freq");
    const auditMix = LT.collapseTagLaws([
      { mode: "T", freq: 10, xfer: "D", audit: "O", tag: "friend", raw: "T:10:D:O:friend" },
      { mode: "E", freq: 20, xfer: "D", audit: "R", tag: "vip", raw: "E:20:D:R:vip" },
    ]);
    ok(auditMix && auditMix.mode === "T" && auditMix.audit === "R", "collapseTagLaws: strictest audit from all tiers");
  }

  {
    const A = await mkNode(["a1", "a1", "a1"], "a@x");
    const B = await mkNode(["b1", "b1", "b1"], "b@x");
    link(A, B);
    await A.db.write(["hub", "testapp"], U.utf8("console.log(1)"));
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    await U.sleep(300);
    ok((await B.ledger.at(["hub", "testapp"])).length === 0, "no hard-sync without path?tag");
  }

  {
    const A = await mkNode(["a2", "a2", "a2"], "a2@x");
    const B = await mkNode(["b2", "b2", "b2"], "b2@x");
    link(A, B);
    const claim = await B.db.writeText(["home", "note.txt"], "secret");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: "b2@x" });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: "a2@x" });
    await A.trust.setPathTags(["home"], ["E:0:D:O:friend"]);
    await B.trust.setPathTags(["home"], ["E:0:D:O:friend"]);
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    await U.sleep(400);
    ok((await A.ledger.at(["home", "note.txt"])).some((c) => c.pub === B.id.pubHex), "pull after path?tag");
    ok(U.text(await A.blobs.get(claim.hash)) === "secret", "blob downloaded");
  }

  {
    // Listen: claims yes, blobs no ? until need
    const A = await mkNode(["al", "al", "al"], "al@x");
    const B = await mkNode(["bl", "bl", "bl"], "bl@x");
    link(A, B);
    const claim = await B.db.writeText(["hub", "big"], "GAME");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);
    await B.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    await U.sleep(400);
    ok((await A.ledger.at(["hub", "big"])).some((c) => c.pub === B.id.pubHex), "listen pulls claims");
    ok(!(await A.blobs.has(claim.hash)), "listen does not auto-pull blob");
    await A.port.need(["hub", "big"], { subtree: false });
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    await U.sleep(500);
    ok(U.text(await A.blobs.get(claim.hash)) === "GAME", "need pulls blob under listen");
  }

  {
    // Partial resume
    const store = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
    const bytes = U.utf8("ABCDEFGHIJKLMNOP"); // 16 bytes
    const hash = await store.put(bytes);
    await store.del(hash);
    const CHUNK = 4;
    const total = Math.ceil(bytes.length / CHUNK);
    await store.putPart(hash, 0, total, bytes.subarray(0, 4));
    await store.putPart(hash, 2, total, bytes.subarray(8, 12));
    let p = await store.progress(hash);
    ok(p.have.length === 2 && p.pct === 50, "partial progress 50%");
    await store.putPart(hash, 1, total, bytes.subarray(4, 8));
    await store.putPart(hash, 3, total, bytes.subarray(12, 16));
    ok((await store.assemble(hash)) === hash, "assemble after all parts");
    ok(U.text(await store.get(hash)) === "ABCDEFGHIJKLMNOP", "assembled content ok");
  }

  {
    const A = await mkNode(["a3", "a3", "a3"], "a3@x");
    const B = await mkNode(["b3", "b3", "b3"], "b3@x");
    link(A, B);
    const claim = await B.db.writeText(["shared", "doc"], "from-b");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["shared"], ["T:0:D:O:friend"]);
    await B.trust.setPathTags(["shared"], ["S:0:D:O:friend"]);
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    let theirs = null;
    for (let i = 0; i < 40; i++) {
      await U.sleep(100);
      theirs = (await A.ledger.at(["shared", "doc"])).find((c) => c.pub === B.id.pubHex);
      if (theirs && theirs.hash === claim.hash && await A.blobs.has(claim.hash)) break;
    }
    ok(theirs && theirs.hash === claim.hash, "T syncs like E: their claim lands");
    ok(await A.blobs.has(claim.hash), "T pulls payload on its own xfer letter, not on the mode");
    ok(!(await A.ledger.at(["shared", "doc"])).some((c) => c.pub === A.id.pubHex),
      "T never signs in my name");
  }

  {
    const A = await mkNode(["a4", "a4", "a4"], "a4@x");
    const B = await mkNode(["b4", "b4", "b4"], "b4@x");
    A.config.dwellMs = 8000; B.config.dwellMs = 3000;
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    await U.sleep(200);
    const pol = A.port._peerPolicy.get(B.id.pubHex);
    ok(pol && pol.pipe.dwellMs === 3000, "policy carries the peer's terms");
    ok(A.port._peerDwell(B.id.pubHex) === 3000, "a meeting takes the shorter of the two dwells");

    // Terms are unsigned advice, so they may only make us gentler.
    A.port._peerPolicy.get(B.id.pubHex).pipe.dwellMs = 999999;
    ok(A.port._peerDwell(B.id.pubHex) === 8000, "a peer cannot stretch our meeting past our own dwell");
    A.port._peerPolicy.get(B.id.pubHex).pipe.dwellMs = 0;
    ok(A.port._peerDwell(B.id.pubHex) === 8000, "a missing or zero dwell falls back to ours");
  }

  // Relay discovery used to require syncing the peer's whole contact subtree; caps in
  // policy.pipe carry it directly, and the signed copy still outranks the announced one.
  {
    const A = await mkNode(["a4s", "a4s", "a4s"], "a4s@x");
    const B = await mkNode(["b4s", "b4s", "b4s"], "b4s@x");
    B.config.caps = { region: "HK", roles: ["relay"], relay: { offer: true, maxFanout: 32 }, uptime: "desktop" };
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    ok(!A.port.stationPeers().length, "no relay known before any exchange");
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, LT.pipeStance(B.config)));
    const st = A.port._capsCache.get(B.id.pubHex);
    ok(st && st.relay && st.relay.offer && st.region === "HK" && st.src === "peer",
      "a peer's caps reach us with no contact job at all");
    ok(A.port.stationPeers().includes(B.id.pubHex), "and it is routable straight away");
    ok(A.port._holderKind(B.id.pubHex) === "rtc", "authed relay offerer prefers rtc");
    A.p2p.byPub.delete(B.id.pubHex);
    ok(A.port._holderKind(B.id.pubHex) === "station", "relay-offer peer ranks as station when not authed");
    link(A, B);

    A.port._capsCache.set(B.id.pubHex, { region: "", roles: [], relay: { offer: false, maxFanout: 32 }, uptime: "desktop", ts: 1, src: "signed" });
    A.port._noteCaps(B.id.pubHex, { region: "HK", relay: { offer: true } });
    ok(!A.port._capsCache.get(B.id.pubHex).relay.offer,
      "the signed copy outranks what a peer merely says");
    ok(A.port._holderKind(B.id.pubHex) !== "station", "relay.offer:false is never station");

    const region = "x".repeat(400);
    ok(LT.normPipe({ dwellMs: -5, caps: { region } }).caps.region.length === 8,
      "an oversized region is cut down before anything reads it");
    ok(LT.normPipe({ dwellMs: -5 }).dwellMs === 12000, "a junk dwell falls back rather than throwing");
    ok(U.canon(LT.normCaps({ region: "HK", roles: ["relay"], relay: { offer: true, maxFanout: 32 }, uptime: "desktop" })).length <= 512,
      "caps snapshot stays within stance frame budget");
  }

  {
    const A = await mkNode(["af", "af", "af"], "af@x");
    const B = await mkNode(["bf", "bf", "bf"], "bf@x");
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["home"], ["R:60:D:O:friend"]);
    await B.trust.setPathTags(["home"], ["S:60:D:O:friend"]);
    await B.db.writeText(["home", "x.txt"], "x");
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }));
    B.port._lastServe.set(B.port._pathKey(A.id.pubHex, "home"), U.now());
    ok(!B.port._allowServe(A.id.pubHex, "home"), "supply blocked inside consensus freq (minus grace)");
    B.port._lastServe.set(B.port._pathKey(A.id.pubHex, "home"), U.now() - 70 * 1000);
    ok(B.port._allowServe(A.id.pubHex, "home"), "supply allowed after freq elapsed");
  }

  {
    const A = await mkNode(["ag", "ag", "ag"], "ag@x");
    const B = await mkNode(["bg", "bg", "bg"], "bg@x");
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await A.trust.tagUser("vip", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await B.trust.tagUser("vip", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["home"], ["E:10:D:O:friend", "E:100:D:O:vip"]);
    await B.trust.setPathTags(["home"], ["E:10:D:O:friend", "E:100:D:O:vip"]);
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    const floor = A.port._jobIntervalMs(B.id.pubHex, "home", "req");
    ok(floor === 100 * 1000, "pull floor = slower tag freq");
    A.port._lastPull.set(A.port._pathKey(B.id.pubHex, "home"), U.now());
    for (const j of A.port._jobs.values()) if (j.peer === B.id.pubHex) j.nextDue = U.now() - 1;
    const interval = A.port._jobIntervalMs(B.id.pubHex, "home", "req");
    const last = A.port._lastPull.get(A.port._pathKey(B.id.pubHex, "home"));
    ok(U.now() < last + A.port._floorWait(interval), "fast tag blocked by slow gear + grace");
  }

  {
    const A = await mkNode(["au", "au", "au"], "au@x");
    const B = await mkNode(["bu", "bu", "bu"], "bu@x");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["home"], ["R:60:D:O:friend"]);
    await B.trust.setPathTags(["home"], ["S:60:D:O:friend"]);
    await B.port._installJobs(A.id.pubHex, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }), null);
    ok([...B.port._jobs.values()].every((j) => j.known === false), "provisional jobs unknown");
    const before = (B.port._blacklist.get(A.id.pubHex) || {}).strikes || 0;
    B.port._strike(A.id.pubHex, "over-freq test");
    const after = (B.port._blacklist.get(A.id.pubHex) || {}).strikes || 0;
    ok(before === after, "no strike before covenant known");
  }

  {
    const A = await mkNode(["az", "az", "az"], "az@x");
    const B = await mkNode(["bz", "bz", "bz"], "bz@x");
    A.config.dwellMs = 4000; B.config.dwellMs = 4000;
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["home"], ["E:0:D:O:friend"]);
    await B.trust.setPathTags(["home"], ["E:0:D:O:friend"]);
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 4000 }));
    ok(B.port._jobIntervalMs(A.id.pubHex, "home", "sup") === 4000, "freq0 interval = dwell");
    B.port._lastServe.set(B.port._pathKey(A.id.pubHex, "home"), U.now());
    ok(!B.port._allowServe(A.id.pubHex, "home"), "freq0 still rate-limited within dwell");
  }

  {
    // Head/tail ACL: friend@contact, onlyme fence under contact/me
    const A = await mkNode(["ao", "ao", "ao"], "ao@x");
    const B = await mkNode(["bo", "bo", "bo"], "bo@x");
    const me = A.trust.home();
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await A.trust.tagUser("onlyme", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["contact"], ["E:0:D:O:friend"]);
    await A.trust.setPathTags(me, ["E:0:D:O:onlyme"]);
    await A.db.writeText([...me, "secret.txt"], "NO");
    await A.db.writeText(["contact", "public.txt"], "YES");
    const deny = await A.trust.accessAt(
      [...me, "secret.txt"], B.id.pubHex,
      { dir: "sup", jobRoot: "contact", peerMode: "E" }
    );
    const allow = await A.trust.accessAt(
      ["contact", "public.txt"], B.id.pubHex,
      { dir: "sup", jobRoot: "contact", peerMode: "E" }
    );
    ok(!deny.ok && deny.reason === "fence", "onlyme fence blocks friend");
    ok(allow.ok, "contact public still allowed for friend");

    await A.trust.setPathTags(["contact", "inbox"], ["S:0:D:O:friend"]);
    const modeDeny = await A.trust.accessAt(
      ["contact", "inbox", "mail.txt"], B.id.pubHex,
      { dir: "req", jobRoot: "contact", peerMode: "E" }
    );
    ok(!modeDeny.ok && modeDeny.reason === "mode", "S-only child blocks req; no ancestor leak");

    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await B.trust.setPathTags(["contact"], ["E:0:D:O:friend"]);
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }));
    await B.port._runVisit({ pub: A.id.pubHex, sid: "a" }, null, 0);
    await U.sleep(500);
    ok((await B.ledger.at(["contact", "public.txt"])).length > 0, "friend gets public contact claim");
    ok((await B.ledger.at([...me, "secret.txt"])).length === 0, "friend does not get onlyme claim");
  }

  {
    // Roster audit: stranger signer must not cross friend pipe (send + receive).
    const A = await mkNode(["ar", "ar", "ar"], "ar@x");
    const B = await mkNode(["br", "br", "br"], "br@x");
    const C = await mkNode(["cr", "cr", "cr"], "cr@x");
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["contact"], ["E:0:D:R:friend"]);
    await B.trust.setPathTags(["contact"], ["E:0:D:R:friend"]);
    await C.db.writeText(["contact", "stranger.txt"], "STRANGER");
    const cClaim = await C.ledger.claim(C.id, ["contact", "stranger.txt"], (await C.blobs.put(U.utf8("STRANGER"))));
    ok(!(await A.trust.peerInTag("friend", C.id.pubHex)), "C not in friend roster");
    const denyIn = await A.trust.auditClaim(cClaim, B.id.pubHex, {
      dir: "req", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "R" },
    });
    ok(!denyIn.ok && denyIn.reason === "roster-stranger", "receive rejects stranger signer");
    const denyOut = await B.trust.auditClaim(cClaim, A.id.pubHex, {
      dir: "sup", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "R" },
    });
    ok(!denyOut.ok, "send filters stranger signer");
    await B.ledger.merge(cClaim);
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }));
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    const peerB = A.p2p.byPub.get(B.id.pubHex);
    peerB.send({ t: "port.wantpaths", paths: ["contact"] });
    await U.sleep(400);
    ok(!(await A.ledger.at(["contact", "stranger.txt"])).some((x) => x.pub === C.id.pubHex),
      "port pipe does not import stranger claim");

    // port.policy must not merge unaudited diplomacy claims (bypass of R).
    const polPath = [...B.trust.home(), "tag"];
    const poison = await C.ledger.claim(C.id, polPath, (await C.blobs.put(U.utf8("POISON"))));
    const peerB2 = A.p2p.byPub.get(B.id.pubHex);
    peerB2.send({
      t: "port.policy",
      policy: await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }),
      claims: [poison],
      fin: true,
    });
    await U.sleep(400);
    ok(!(await A.ledger.at(polPath)).some((x) => x.pub === C.id.pubHex),
      "port.policy does not merge unaudited diplomacy claim");
  }

  {
    // Audit intersection: both R → signer must be on both rosters (not union).
    const A = await mkNode(["ai", "ai", "ai"], "ai@x");
    const B = await mkNode(["bi", "bi", "bi"], "bi@x");
    const C = await mkNode(["ci", "ci", "ci"], "ci@x");
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.tagUser("friend", C.id.pubHex, { traceid: C.id.traceid });
    await A.trust.setPathTags(["contact"], ["E:0:D:R:friend"]);
    await B.trust.setPathTags(["contact"], ["E:0:D:R:friend"]);
    const oneSide = await C.ledger.claim(C.id, ["contact", "oneside.txt"], (await C.blobs.put(U.utf8("ONE"))));
    const bPol = await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 });
    const aPol = await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 });
    const send = await A.trust.auditClaim(oneSide, B.id.pubHex, {
      dir: "sup", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "R", myAudit: "R", theirAudit: "R" },
      theirPolicy: bPol,
    });
    ok(!send.ok, "R∩R: A-only friend signer blocked on send");
    const recv = await B.trust.auditClaim(oneSide, A.id.pubHex, {
      dir: "req", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "R", myAudit: "R", theirAudit: "R" },
      theirPolicy: aPol,
    });
    ok(!recv.ok, "R∩R: A-only friend signer blocked on receive");
    const both = await B.trust.auditClaim(oneSide, A.id.pubHex, {
      dir: "req", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "R", myAudit: "O", theirAudit: "R" },
      theirPolicy: aPol,
    });
    ok(both.ok, "O∩R: signer on R side's roster allowed (O does not constrain)");
  }

  {
    // Same identity, two nodes: mirror syncs profile/me/config/* via selfMesh.
    const id = await LT.deriveIdentity(["m1", "m1", "m1"], "mirror@x");
    const A = await mkNodeFromId(id);
    const B = await mkNodeFromId(id);
    const cfgOw = [...A.trust.profileHome(), "config", "openwith"];
    ok(A.id.pubHex === B.id.pubHex, "mirror devices share pub");
    const pol = await A.trust.policyFor(A.id.pubHex, { dwellMs: 3000 });
    ok(pol.paths.some((p) => p.path === "contact" && p.raw === "E:0:D:O:self"), "selfMesh advertises contact");
    ok(pol.paths.some((p) => p.path === "profile" && p.raw === "E:0:D:O:self"), "selfMesh advertises profile");
    const needProbe = ["hub", "probe", "missing.bin"];
    await A.port.need(needProbe);
    ok((await A.local.needPaths()).some((e) => e.path === needProbe.join("\n")),
      "need queue round-trips through kernel.local");
    ok((await A.ledger.at(needProbe)).length === 0, "wanting a path writes no claim at it");

    link(A, B);
    A.config.selfMesh = true;
    B.config.selfMesh = true;
    await A.db.writeJSON(cfgOw, { txt: ["hub", "engine", "editor"], custom: true });
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }));
    await B.port._runVisit({ pub: A.id.pubHex, sid: "a" }, null, 0);
    await U.sleep(600);
    const synced = await B.db.resolveJSON(cfgOw);
    ok(synced && synced.custom === true, "mirror syncs profile/me/config/openwith");
  }

  {
    // Peer folder is a normal path-law fence (::::dyad inherits contact clocks).
    const A = await mkNode(["c1", "c1", "c1"], "c1@x");
    const B = await mkNode(["c2", "c2", "c2"], "c2@x");
    const C = await mkNode(["c3", "c3", "c3"], "c3@x");
    const thread = ["contact", "c1@x", A.id.pubHex, "to", "c2@x", B.id.pubHex, "m1"];
    await A.trust.writePolicyDoc({ hub: ["E:0:L:O:friend"], contact: ["E:0:D:O:friend"] });
    await A.trust.setPeer("c2@x", B.id.pubHex, ["friend"]);
    const allow = await A.trust.accessAt(thread, B.id.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" });
    const deny = await A.trust.accessAt(thread, C.id.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" });
    ok(allow.ok && allow.tag && allow.tag.startsWith("p:"), "dyad law allows counterpart");
    ok(!deny.ok && deny.reason === "fence", "third party fenced by dyad roster");
    await A.trust.tagUser("friend", C.id.pubHex, { traceid: C.id.traceid });
    const still = await A.trust.accessAt(thread, C.id.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" });
    ok(!still.ok && still.reason === "fence", "other friend cannot enter this dyad folder");
    ok((await A.trust.tagsOf(B.id.pubHex)).includes("friend"), "peer folder holds people-tags");
    const scope = await A.trust.pathTagsFor(["contact"]);
    ok(scope && scope.tags[0] && scope.tags[0].tag === "friend", "one policy JSON drives pathTagsFor");
    const friendGetsHome = await A.trust.accessAt(
      ["contact", "c1@x", A.id.pubHex, "config", "caps"], C.id.pubHex,
      { dir: "sup", jobRoot: "contact", peerMode: "E" }
    );
    ok(friendGetsHome.ok, "other friend still uses contact law outside the dyad folder");
  }

  {
    // Advertise non-member child as cut; ::::tag fills clocks, roster stays here.
    const A = await mkNode(["af", "af", "af"], "af@x");
    const B = await mkNode(["bf", "bf", "bf"], "bf@x");
    const V = await mkNode(["vf", "vf", "vf"], "vf@x");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await A.trust.tagUser("friend", V.id.pubHex, { traceid: V.id.traceid });
    await A.trust.tagUser("vip", V.id.pubHex, { traceid: V.id.traceid });
    await A.trust.setPathTags(["contact"], ["E:0:D:O:friend"]);
    await A.trust.setPathTags(["contact", "vip"], ["::::vip"]);
    await A.db.writeText(["contact", "vip", "secret.txt"], "NO");
    const rec = (await A.ledger.at(["contact", "vip", "secret.txt"]))[0];
    const vipClaim = Object.assign({ path: "contact\nvip\nsecret.txt" }, rec);
    const polB = await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 });
    const polV = await A.trust.policyFor(V.id.pubHex, { dwellMs: 3000 });
    ok(polB.paths.some((p) => p.cut && p.path === "contact\nvip"), "non-member is advertised a cut, not parent-inherit");
    ok(polV.paths.some((p) => !p.cut && p.path === "contact\nvip" && p.raw === "E:0:D:O:vip"),
      "::::vip inherits contact clocks; roster stays vip");
    const filled = await A.trust.pathTagsFor(["contact", "vip", "secret.txt"]);
    ok(filled && filled.tags[0] && filled.tags[0].mode === "E" && filled.raw[0] && filled.raw[0].partial,
      "pathTagsFor is filled; raw still blank");
    await A.trust.setPathTags(["book"], ["T:0:D:O:friend"]);
    await A.trust.setPathTags(["book", "vip"], ["::::vip"]);
    ok(await A.trust.trustLawAt(["book", "note"], B.id.pubHex), "a T parent grants its own children a T scope");
    ok(!(await A.trust.trustLawAt(["book", "vip", "note"], B.id.pubHex)),
      "a named child room fences the T scope: a non-member of that roster gets nothing");
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await B.trust.setPathTags(["contact"], ["E:0:D:O:friend"]);
    const openTree = await B.trust.accessAt(
      ["contact", "vip", "secret.txt"], A.id.pubHex,
      { dir: "req", jobRoot: "contact", peerMode: "E" }
    );
    ok(openTree.ok, "receiver without vip node would inherit friend");
    const blocked = await B.trust.auditClaim(vipClaim, A.id.pubHex, {
      dir: "req", jobRoot: "contact", peerMode: "E",
      job: { path: "contact", myTag: "friend", audit: "O" },
      theirPolicy: polB,
    });
    ok(!blocked.ok && blocked.reason === "their-cut", "receiver honors supplier fence cut (station cannot cache)");
  }

  {
    // selfMesh off ? never visit self; on ? mirror jobs for same pub
    const A = await mkNode(["ms", "ms", "ms"], "ms@x");
    await A.trust.setPeer("ms@x", A.id.pubHex, ["friend"]);
    A.config.selfMesh = false;
    await A.port._seedTaggedPresence();
    ok(![...A.port._jobs.values()].some((j) => j.peer === A.id.pubHex), "selfMesh off: no self jobs");
    A.config.selfMesh = true;
    A.p2p.byPub.set(A.id.pubHex, { sid: "self", pub: A.id.pubHex, traceid: "ms@x", authed: true });
    // presence via listPresence from byPub values - mkNode listPresence uses byPub
    A.p2p.listPresence = () => [{ sid: "self", pub: A.id.pubHex, traceid: "ms@x" }];
    await A.port._seedTaggedPresence();
    ok([...A.port._jobs.values()].some((j) => j.peer === A.id.pubHex && j.myTag === "self"), "selfMesh on: mirror self jobs");
    await A.port._runVisit({ pub: A.id.pubHex, sid: "self" }, null, 0); // should no-op safely if connect fails
  }

  {
    // Constitutional handshake (net/greet): authed → one bounded mutual stance, tagged or not.
    // Lives with the kernel — not gated on port.running.
    const A = await mkNode(["g1", "g1", "g1"], "g1@x");
    const B = await mkNode(["g2", "g2", "g2"], "g2@x");
    const C = await mkNode(["g3", "g3", "g3"], "g3@x");
    const { peerB } = link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });

    A.greet.onAuthed(peerB);
    await U.sleep(300);
    const invite = ["contact", "g1@x", A.id.pubHex, "to", "g2@x", B.id.pubHex];
    const got = (await B.ledger.at(invite)).find((r) => r.pub === A.id.pubHex);
    ok(!!got, "greet hands an untagged peer the inviter's own diplomacy claim");
    const doc = got && (await B.blobs.getJSON(got.hash));
    ok(doc && (doc.tags || []).includes("friend"), "greet inlines the tag doc, hash-verified");
    ok(A.port.policyOf(B.id.pubHex) && B.port.policyOf(A.id.pubHex),
      "one handshake leaves both sides holding each other's stance");
    ok(![...B.port._jobs.values()].some((j) => j.peer === A.id.pubHex),
      "handshake alone opens no job, no session, no pipe");
    ok(!B.port._sessions.size && !A.port._sessions.size, "greet never occupies a dwell slot");
    ok(A.greet.stats.out > 0 && B.greet.stats.in > 0, "greet owns its own counters");

    const h3 = await C.blobs.putJSON({ traceid: "g3@x", tags: ["friend"] });
    const third = await C.ledger.claim(C.id, ["contact", "g3@x", C.id.pubHex, "to", "g1@x", A.id.pubHex], h3);
    const refused = A.greet.stats.refused;
    await A.greet._mergeClaim(peerB, third);
    ok(A.greet.stats.refused > refused && !(await A.ledger.at(third.path.split("\n"))).length,
      "greet refuses anything that is not the sender's own record about me");

    const dropped = A.greet.stats.drop;
    for (let i = 0; i < 5; i++) await A.greet._onFrame(peerB, { t: "greet.hi", sig: "s" + i, reply: 1 });
    ok(A.greet.stats.drop > dropped, "greet frames are capped per connection");

    const sent = [];
    const spy = {
      pub: B.id.pubHex, traceid: B.id.traceid, authed: true,
      send: (h) => sent.push(h), _greet: { ok: true, in: 0, out: 0 },
    };
    await A.greet.say(spy, {});
    ok(sent.length === 1 && sent[0].t === "greet.hi" && sent[0].sig && !sent[0].policy && !sent[0].claim,
      "unchanged stance re-greets with the hash only");
    ok(A.greet._admit({ pub: B.id.pubHex }).ok === false,
      "a pub reconnecting inside the cooldown gets no second greet");

    // Terms are part of the stance hash, so changing them re-opens the body rather than
    // letting a peer sit on a stale baseline until its own clock comes round.
    A.p2p.byPub.set(B.id.pubHex, spy);
    A.config.caps = Object.assign({}, A.config.caps, { relay: { offer: true, maxFanout: 32 } });
    sent.length = 0;
    const pushed = A.greet.pushTerms();
    await U.sleep(50);
    ok(pushed === 1 && sent.length === 1 && sent[0].policy
      && sent[0].policy.pipe.caps.relay.offer === true,
      "changing my caps pushes the new baseline to peers who hold a stance");
    // The same announcement covers a path-law edit, so greet no longer needs a trigger
    // of its own: one "my terms moved" signal, each layer answering for its own scope.
    sent.length = 0;
    await A.trust.setPathTags(["activity"], ["E:60:L:O:friend"]);
    await U.sleep(500);
    ok(sent.some((h) => h.t === "greet.hi" && h.policy),
      "editing a path-law refreshes the handshake stance too");

    const stranger = { pub: "c".repeat(64), authed: true, send: () => {}, _greet: { ok: true, in: 0, out: 0 } };
    A.p2p.byPub.set(stranger.pub, stranger);
    ok(A.greet.pushTerms() === 1, "a stranger with no stance is not told my terms");
    A.p2p.byPub.delete(stranger.pub);
    A.p2p.byPub.delete(B.id.pubHex);
    A.config.caps = Object.assign({}, A.config.caps || {}, { relay: { offer: false, maxFanout: 32 } });
    const flood = await mkNode(["gf", "gf", "gf"], "gf@x");
    let admitted = 0;
    for (let i = 0; i < 30; i++) {
      if (flood.greet._admit({ pub: "f".repeat(63) + String.fromCharCode(97 + i) }).ok) admitted++;
    }
    ok(admitted <= 12, "a burst of fresh pubs is capped per window");

    ok(!(A.port.policyOf(B.id.pubHex) || {}).rosters && !(B.port.policyOf(A.id.pubHex) || {}).rosters,
      "a greet never ships roster membership");
    {
      const long = { pub: B.id.pubHex, paths: [{ path: "x".repeat(4000), raw: "E:0:D:O:friend" }] };
      const before = A.greet.stats.drop;
      await A.greet._onFrame(peerB, { t: "greet.hi", sig: "big", policy: long, reply: 1 });
      ok(A.greet.stats.drop > before, "an oversize path string is dropped, not stored");
      // A dyad law is E:0:D:O:p:<64hex> — the cap must sit above what we ourselves emit.
      const dyadLaw = { pub: B.id.pubHex, paths: [{ path: "contact", raw: "E:0:D:O:" + LT.threadTag(B.id.pubHex) }] };
      ok(A.greet._sane({ policy: dyadLaw }), "our own dyad path-law is inside the caps");
    }
    {
      // A refusal must not latch: the same connection may be greeted once the window clears.
      const p = { pub: "z".repeat(64) };
      A.greet._seen.set(p.pub, U.now());
      ok(A.greet._admit(p).ok === false, "inside the cooldown the opening move is refused");
      A.greet._seen.set(p.pub, U.now() - 20000);
      ok(A.greet._admit(p).ok === true, "once the cooldown passes the same connection is admitted");
    }
    {
      // A dead channel must not poison the hash cache.
      const dead = { pub: "y".repeat(64), traceid: "dead@x", authed: true, send: () => false };
      ok((await A.greet.say(dead, {})) === false, "say reports a failed send");
      ok(!A.greet._sentSig.has(dead.pub), "nothing is cached when the send failed");
    }

    {
      const T = await mkNode(["nt", "nt", "nt"], "nt@x");
      const V = await mkNode(["nv", "nv", "nv"], "nv@x");
      await T.trust.tagUser("friend", V.id.pubHex, { traceid: V.id.traceid });
      ok((await T.port.noticePeer(V.id.pubHex)) === true, "a tagged peer is worth dialling");
      await T.trust.setPeer(V.id.traceid, V.id.pubHex, []);
      ok((await T.port.noticePeer(V.id.pubHex)) === false, "an untagged peer is never dialled");
    }

    // Greet fires even when the pipe wheel is stopped.
    const Q = await mkNode(["gq", "gq", "gq"], "gq@x");
    const S = await mkNode(["gs", "gs", "gs"], "gs@x");
    const { peerA: peerQ } = link(Q, S);
    ok(!Q.port.running && !S.port.running, "ports are stopped");
    await S.trust.tagUser("friend", Q.id.pubHex, { traceid: Q.id.traceid });
    S.greet.onAuthed(peerQ);
    await U.sleep(300);
    const qInvite = ["contact", "gs@x", S.id.pubHex, "to", "gq@x", Q.id.pubHex];
    ok(!!(await Q.ledger.at(qInvite)).find((r) => r.pub === S.id.pubHex),
      "invite arrives with port stopped — greet is kernel-live");
  }

  {
    // ── Meeting terms: one hash decides whether the body is worth sending ──────
    const A = await mkNode(["ma", "ma", "ma"], "ma@x");
    const B = await mkNode(["mb", "mb", "mb"], "mb@x");
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await A.trust.setPathTags(["hub"], ["E:60:L:R:friend"]);
    const peer = {
      pub: B.id.pubHex, traceid: B.id.traceid, authed: true, sent: [],
      send(h) { this.sent.push(h); return true; },
    };
    const meet = () => { A.port._sessions.delete(peer.pub); peer.sent.length = 0; A.port._session(peer, true); };

    meet();
    await A.port._sendPolicy(peer);
    const sig1 = peer.sent[0] && peer.sent[0].sig;
    ok(peer.sent.length === 1 && sig1 && peer.sent[0].policy, "the first meeting spends the body");

    meet();
    await A.port._sendPolicy(peer);
    ok(peer.sent.length === 1 && peer.sent[0].sig === sig1 && !peer.sent[0].policy,
      "a later meeting on the same terms sends the hash alone");

    // The old paths-only signature could not see this, so a peer kept auditing against
    // a roster that had already gained a member.
    const before = await A.port._myStance(B.id.pubHex);
    peer.sent.length = 0;
    await A.trust.tagUser("friend", "d".repeat(64), { traceid: "dd@x" });
    const after = await A.port._myStance(B.id.pubHex);
    ok(before.sig !== after.sig, "a roster gaining a member moves the hash");
    ok(U.canon(before.policy.paths) === U.canon(after.policy.paths),
      "even though not one path-law moved");

    // The live session is pushed the new body as soon as the stance moves. A fresh
    // meeting after that only repeats the hash.
    for (let i = 0; i < 40 && !peer.sent.some((h) => h.policy && h.sig === after.sig); i++) await U.sleep(25);
    ok(peer.sent.some((h) => h.policy && h.sig === after.sig),
      "moved terms re-open the body without anyone asking");

    // Self-healing: a peer that never received a body says so, and is answered — twice.
    meet();
    let answered = 0;
    for (let i = 0; i < 6; i++) {
      await A.port._onFrame(peer, { t: "port.policyask" });
      answered = peer.sent.filter((h) => h.t === "port.policy" && h.policy).length;
    }
    ok(answered >= 1, "port.policyask brings the body back in full");
    ok(answered <= MAX_ASK_ANSWERS, "but a policyask loop is cut off rather than served forever");

    // Every pass answers one question: new terms, or normal work? Never both, so a peer
    // is never asked for anything under terms it has not yet agreed to.
    // Every round decides one thing before any data moves: ship the new baseline, or
    // just its hash. The work follows in the same round, behind it on the same channel.
    await A.trust.setPathTags(["book"], ["E:60:L:O:friend"]);
    meet();
    ok((await A.port._sendPolicy(peer)) === true, "moved terms are shipped before the work");
    ok((await A.port._sendPolicy(peer)) === false, "settled terms cost nothing but the hash");

    // A change mid-meeting is pushed by the side that made it, so neither peer has to
    // wait out a clock to find that the terms it is working under are no longer true.
    meet();
    await A.port._sendPolicy(peer);
    peer.sent.length = 0;
    await A.trust.setPathTags(["activity"], ["E:60:L:O:friend"]);
    await U.sleep(400);
    ok(peer.sent.some((h) => h.t === "port.policy" && h.policy),
      "a live meeting is told the moment my terms move");
    A.port._sessions.delete(peer.pub);

    // Ordering is the thing that lets terms and work share a round, so it must be real:
    // a want must never be handled before the policy frame that arrived ahead of it.
    {
      const seen = [];
      const slow = await mkNode(["mo", "mo", "mo"], "mo@x");
      slow.port._handleFrame = async (p, hh) => {
        if (hh.t === "port.policy") await U.sleep(60);
        seen.push(hh.t);
      };
      const src = { pub: "b".repeat(64), traceid: "bb@x", authed: true, send: () => true };
      slow.port._onFrame(src, { t: "port.policy", sig: "s1", fin: true });
      slow.port._onFrame(src, { t: "port.want", wants: [] });
      await U.sleep(200);
      ok(U.canon(seen) === U.canon(["port.policy", "port.want"]),
        "a want cannot overtake the policy that authorises it");
    }

    // ...and the signal is not only about path-laws: a pipe term edited in config is part
    // of what the peer agreed to, so a live meeting hears it rather than only the greet.
    meet();
    await A.port._sendPolicy(peer);
    peer.sent.length = 0;
    A.config.caps = Object.assign({}, A.config.caps || {}, { relay: { offer: true, maxFanout: 32 } });
    A.trust.bumpStance();
    await U.sleep(500);
    ok(peer.sent.some((h) => h.t === "port.policy" && h.policy && h.policy.pipe.caps.relay.offer === true),
      "a caps edit from config reaches a live meeting too");
    A.config.caps = Object.assign({}, A.config.caps || {}, { relay: { offer: false, maxFanout: 32 } });
    A.port._sessions.delete(peer.pub);

    const R = await mkNode(["mr", "mr", "mr"], "mr@x");
    const fake = {
      pub: "e".repeat(64), traceid: "ee@x", authed: true, sent: [],
      send(h) { this.sent.push(h); return true; },
    };
    await R.port._onFrame(fake, { t: "port.policy", sig: "deadbeef", fin: true });
    ok(fake.sent.some((h) => h.t === "port.policyask"),
      "a hash we do not hold is answered with an ask, never with silence");

    // The hash is only cheap if it is cached, and only correct if the cache expires.
    const s1 = await A.port._myStance(B.id.pubHex);
    ok((await A.port._myStance(B.id.pubHex)) === s1, "the same epoch hands back the same stance");
    const epoch = A.trust.stanceEpoch;
    await A.trust.setPathTags(["profile"], ["E:60:L:O:friend"]);
    ok(A.trust.stanceEpoch > epoch && (await A.port._myStance(B.id.pubHex)) !== s1,
      "changing a path-law rebuilds it");

    // Someone else's contact data landing in my ledger is not my terms changing — that
    // used to wipe the cache on every synced claim, and would now also push false terms.
    const quiet = A.trust.stanceEpoch;
    await A.ledger.claim(B.id, ["contact", B.id.traceid, B.id.pubHex, "note"], "a".repeat(64), "", U.now());
    ok(A.trust.stanceEpoch === quiet, "a peer's own contact data does not touch my stance");
    await A.trust.tagUser("friend", "f".repeat(64), { traceid: "ff@x" });
    ok(A.trust.stanceEpoch > quiet, "tagging someone does");

    const g = await A.trust.stanceFor(B.id.pubHex, A.port._pipe(), { rosters: false });
    const m = await A.trust.stanceFor(B.id.pubHex, A.port._pipe(), { rosters: true });
    ok(g.sig !== m.sig && !g.policy.rosters && !!m.policy.rosters,
      "greet and meeting scopes hash apart, so neither can claim the other's cache");

    await A.port._applyPeerPolicy(peer, { pub: B.id.pubHex, paths: [], rosters: { friend: [] } }, "msig1");
    await A.port._applyPeerPolicy(peer, { pub: B.id.pubHex, paths: [] });
    ok(A.port.policyOf(B.id.pubHex)._msig !== "msig1",
      "a roster-free greet drops the meeting hash so the rosters come back");
  }

  {
    // ── The point of all of it: the address-book clock stops carrying the terms ─
    // contact stays open by default — a friend may read who we are. What changed is
    // that its freq no longer has to be short, because nothing depends on it to keep
    // a peer's policy current. The covenant must hold even with contact cut entirely.
    const X = await mkNode(["cx", "cx", "cx"], "cx@x");
    const Y = await mkNode(["cy", "cy", "cy"], "cy@x");
    for (const [p, q] of [[X, Y], [Y, X]]) {
      await p.trust.tagUser("friend", q.id.pubHex, { traceid: q.id.traceid });
      for (const [root, law] of Object.entries(LT.DEFAULTS.defaultPathTags)) await p.trust.setPathTags([root], law);
    }
    const covenant = async () => X.trust.consensusJobs(
      (await X.port._myStance(Y.id.pubHex)).policy,
      (await Y.port._myStance(X.id.pubHex)).policy);
    const open = (await covenant()).find((j) => j.path === "contact");
    ok(open && open.freq >= 2592000,
      "contact is still shared by default, on a courtesy clock rather than a daily one");
    for (const p of [X, Y]) await p.trust.setPathTags(["contact"], []);
    const jobs = await covenant();
    ok(jobs.some((j) => j.path === "hub" && j.known),
      "and with contact cut on both sides the covenant still forms");
    ok(!jobs.some((j) => j.path === "contact"),
      "so no peer has to pull an address book to learn the terms");
  }

  {
    // ── Signal demux: "ice" is both the EUSS config reply and a relayed candidate ─
    // The config branch once swallowed every ice message, so no remote candidate
    // ever reached addIceCandidate and RTC could never form (bridge always won).
    const id = await LT.deriveIdentity(["sx", "sx", "sx"], "sx@x");
    const p2p = new LT.P2P(id, {});
    const got = [];
    const peer = p2p._peer("remote1");
    peer.pc = { remoteDescription: { type: "offer" }, addIceCandidate: async (c) => { got.push(c); } };
    peer._via = "rtc";
    await p2p._onSignal({ type: "ice", iceServers: [{ urls: ["stun:x"] }], bridge: { bps: 512, frameMax: 512 } });
    ok(p2p.opts.iceServers && p2p.opts.iceServers[0].urls[0] === "stun:x" && p2p._bridge && p2p._bridge.bps === 512,
      "bare ice message is the EUSS config reply");
    ok(got.length === 0, "the config reply never reaches any pc");
    await p2p._onSignal({ type: "ice", from: "remote1", to: p2p.sid, payload: { candidate: "c1" } });
    ok(got.length === 1 && got[0].candidate === "c1",
      "a relayed candidate lands in addIceCandidate — the branch must be reachable");
    await p2p._onSignal({ type: "ice", from: "remote1", to: "someone-else", payload: { candidate: "c2" } });
    ok(got.length === 1, "a candidate addressed to another sid is ignored");
    p2p.close();
  }

  {
    // ── Trickle ICE: queue until remoteDescription, batch on the way out ──
    const id = await LT.deriveIdentity(["iq", "iq", "iq"], "iq@x");
    const p2p = new LT.P2P(id, {});
    const sent = [];
    p2p.signal.send = (m) => sent.push(m);
    const iceFrames = () => sent.filter((m) => m.type === "ice");

    const got3 = [];
    const pc3 = {
      remoteDescription: null,
      localDescription: { type: "offer", sdp: "mine" },
      async setRemoteDescription(d) { this.remoteDescription = d; },
      async addIceCandidate(c) { got3.push(c); },
    };
    const dave = p2p._peer("dave");
    dave.pc = pc3;
    await p2p._onSignal({ type: "ice", from: "dave", to: p2p.sid, payload: { candidate: "early" } });
    await p2p._onSignal({ type: "ice", from: "dave", to: p2p.sid, payload: [{ candidate: "b0" }, { candidate: "b1" }] });
    ok(got3.length === 0 && dave._iceQ && dave._iceQ.length === 3,
      "ice that arrives before remoteDescription is queued, a batch included");
    await p2p._onSignal({ type: "answer", from: "dave", to: p2p.sid, payload: { type: "answer", sdp: "ans" } });
    ok(pc3.remoteDescription && pc3.remoteDescription.sdp === "ans"
      && got3.map((c) => c.candidate).join(",") === "early,b0,b1",
      "the queue flushes in order after setRemoteDescription");

    const got2 = [];
    const pc2 = {
      remoteDescription: null,
      localDescription: null,
      async setRemoteDescription(d) { this.remoteDescription = d; },
      async createAnswer() { return { type: "answer", sdp: "reply" }; },
      async setLocalDescription(d) {
        this.localDescription = { type: d.type, sdp: d.sdp, toJSON: () => ({ type: d.type, sdp: d.sdp }) };
      },
      async addIceCandidate(c) { got2.push(c); },
      close() {},
    };
    const carol = p2p._peer("carol");
    carol.pc = pc2;
    carol._earlyAnswer = { type: "answer", sdp: "stale" };
    carol._iceQ = [{ candidate: "keep" }];
    await p2p._onSignal({ type: "offer", from: "carol", to: p2p.sid, payload: { type: "offer", sdp: "off" } });
    ok(pc2.remoteDescription && pc2.remoteDescription.sdp === "off" && !carol._earlyAnswer,
      "an offer drops an answer that was waiting for our own local offer");
    ok(got2.some((c) => c.candidate === "keep"),
      "candidates queued on that pc flush once the offer is the remote description");

    function FakePC() {
      this.remoteDescription = null;
      this.localDescription = null;
      this.connectionState = "new";
      this.signalingState = "stable";
      this._cands = [];
      this.onicecandidate = null;
      this.onconnectionstatechange = null;
      this.ondatachannel = null;
    }
    FakePC.prototype.createDataChannel = () => ({ close() {}, send() {} });
    FakePC.prototype.createOffer = async () => ({ type: "offer", sdp: "local-offer" });
    FakePC.prototype.createAnswer = async () => ({ type: "answer", sdp: "local-answer" });
    FakePC.prototype.setLocalDescription = async function (d) {
      this.localDescription = { type: d.type, sdp: d.sdp, toJSON: () => ({ type: d.type, sdp: d.sdp }) };
      this.signalingState = "have-local-offer";
    };
    FakePC.prototype.setRemoteDescription = async function (d) {
      this.remoteDescription = d;
      this.signalingState = "stable";
    };
    FakePC.prototype.addIceCandidate = async function (c) { this._cands.push(c); };
    FakePC.prototype.close = function () { this.connectionState = "closed"; };
    const prevPC = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = FakePC;
    try {
      await p2p._onSignal({ type: "answer", from: "bob", to: p2p.sid, payload: { type: "answer", sdp: "early-ans" } });
      await p2p._onSignal({ type: "ice", from: "bob", to: p2p.sid, payload: { candidate: "pre" } });
      const bob = p2p._peer("bob");
      ok(!bob.pc && bob._earlyAnswer && bob._earlyAnswer.sdp === "early-ans" && bob._iceQ[0].candidate === "pre",
        "an answer and its candidates wait when no pc exists yet");
      await p2p._ensurePC(bob, true);
      ok(bob.pc.remoteDescription && bob.pc.remoteDescription.sdp === "early-ans"
        && bob.pc._cands.some((c) => c.candidate === "pre"),
        "the early answer is applied after setLocalDescription and the queue flushes");

      const cand = (s) => ({ toJSON: () => ({ candidate: s, sdpMid: "0", sdpMLineIndex: 0 }) });
      for (let i = 0; i < 16; i++) bob.pc.onicecandidate({ candidate: cand("n" + i) });
      ok(iceFrames().length === 1 && Array.isArray(iceFrames()[0].payload) && iceFrames()[0].payload.length === 16
        && iceFrames()[0].payload[15].candidate === "n15",
        "sixteen trickle candidates leave as one frame");
      bob.pc.onicecandidate({ candidate: cand("a") });
      bob.pc.onicecandidate({ candidate: cand("b") });
      ok(iceFrames().length === 1, "a short trickle waits for the 50 ms batch");
      await new Promise((r) => setTimeout(r, 80));
      ok(iceFrames().length === 2 && iceFrames()[1].payload.length === 2 && iceFrames()[1].payload[1].candidate === "b",
        "the timer flushes the short batch as a list");
      bob.pc.onicecandidate({ candidate: cand("solo") });
      await new Promise((r) => setTimeout(r, 80));
      const solo = iceFrames()[2];
      ok(solo && !Array.isArray(solo.payload) && solo.payload.candidate === "solo",
        "a single candidate is still one object");
      const n = iceFrames().length;
      bob._via = "bridge";
      bob.pc.onicecandidate({ candidate: cand("dropped") });
      ok(!!bob._iceTimer, "the unsent candidate is waiting on the timer");
      bob.pc.connectionState = "failed";
      bob.pc.onconnectionstatechange();
      ok(!bob.pc && !bob._iceTimer && (!bob._iceQ || bob._iceQ.length === 0),
        "closing the pc drops the remote queue and the outbound timer");
      await new Promise((r) => setTimeout(r, 80));
      ok(iceFrames().length === n, "a closed pc does not send the trickle it still held");
    } finally {
      if (prevPC) globalThis.RTCPeerConnection = prevPC;
      else delete globalThis.RTCPeerConnection;
      p2p.close();
    }
  }

  {
    // ── Bridge fragmentation: the emergency path speaks fragments, not silence ──
    const idA = await LT.deriveIdentity(["fa", "fa", "fa"], "fa@x");
    const idB = await LT.deriveIdentity(["fb", "fb", "fb"], "fb@x");
    const A = new LT.P2P(idA, {});
    const B = new LT.P2P(idB, {});
    const sigOut = [];
    A.signal.euss = true;
    A.signal.send = (m) => sigOut.push(m);
    A._bridge = { bps: 3072, frameMax: 2048 };
    const pa = A._peer("sB");
    pa._via = "bridge";

    const body = pa._frame({ t: "big" }, new Uint8Array(3500).fill(7));
    ok(body.length > 2048, "test frame really exceeds frameMax");
    ok(A._bridgeSend(pa, body) === true, "a frame larger than frameMax is accepted, not refused");
    await U.sleep(80);
    const frames = sigOut.filter((m) => m.type === "bridge");
    ok(frames.length >= 2, "it leaves as multiple fragments");
    ok(frames.every((m) => U.unb64(m.b64).length <= 2048), "every fragment fits the relay frame cap");
    ok(frames.every((m) => 3 * Math.ceil(U.unb64(m.b64).length / 3) <= 2048),
      "the server's b64-padding size estimate also fits");
    const got = [];
    const pb = B._peer("sA");
    B._onData = async (peer, buf) => { got.push(U.toU8(buf)); };
    for (const m of frames) await B._onSignal({ type: "bridge", from: "sA", b64: m.b64 });
    ok(got.length === 1 && got[0].length === body.length && U.hex(got[0]) === U.hex(body),
      "the fragments reassemble to exactly the original frame");
    ok((await pa.sendAsync({ t: "sm" })) === true, "sendAsync awaits acceptance and reports it");

    // Reassembly caps: concurrency, total size, idle TTL.
    const mkFrag = (id, idx, count, len) => {
      const f = new Uint8Array(7 + len);
      const dv = new DataView(f.buffer);
      f[0] = 1; dv.setUint16(1, id, true); dv.setUint16(3, idx, true); dv.setUint16(5, count, true);
      return f;
    };
    for (let i = 0; i < 12; i++) B._bridgeRecv(pb, mkFrag(100 + i, 0, 2, 10));
    ok(pb._bridgeRx.size <= 8, "concurrent partial messages are capped per peer");
    const pc2 = B._peer("sC");
    got.length = 0;
    const CH = 2039;
    const bigCount = Math.ceil((300 * 1024) / CH); // total would exceed 256 KiB
    let refusedAt = -1;
    for (let i = 0; i < bigCount; i++) {
      B._bridgeRecv(pc2, mkFrag(500, i, bigCount, CH));
      if (refusedAt < 0 && !(pc2._bridgeRx && pc2._bridgeRx.has(500))) refusedAt = i;
    }
    ok(refusedAt > 0 && refusedAt * CH <= 260 * 1024, "an oversized total drops the partial at the cap");
    ok(got.length === 0, "and nothing oversized is ever assembled");
    const pd = B._peer("sD");
    B._bridgeRecv(pd, mkFrag(7, 0, 2, 10));
    pd._bridgeRx.get(7).ts -= 60000;
    B._bridgeRecv(pd, mkFrag(8, 0, 2, 10));
    ok(!pd._bridgeRx.has(7), "an idle partial is swept by the TTL");

    // Pacing: the outbox never emits faster than the mirrored bucket allows.
    sigOut.length = 0;
    ok(A._bridgeSend(pa, new Uint8Array(20 * 1024).fill(1)) === true, "20 KiB accepted into the outbox");
    await U.sleep(80);
    const emitted = () => sigOut.filter((m) => m.type === "bridge")
      .reduce((n, m) => n + U.unb64(m.b64).length, 0);
    const burst = 3072 * 2 - 2048; // client bucket keeps one frame of headroom
    const e0 = emitted();
    ok(e0 > 0 && e0 <= burst, "initial emission stays within the burst");
    ok(A.bridgeBacklog() > 0, "the rest waits in the outbox instead of being dropped");
    // Virtual time: pretend 2s passed, then force a drain step.
    A._bridgeBucket.t -= 2000;
    clearTimeout(A._bridgeTimer); A._bridgeTimer = null;
    A._drainBridge();
    await U.sleep(30);
    ok(emitted() - e0 <= 2 * 3072 + 2048, "2 virtual seconds release at most 2s×bps (+1 frame)");
    ok(emitted() + A.bridgeBacklog() >= 20 * 1024, "nothing accepted was ever dropped");

    // Backpressure honesty: a full outbox refuses.
    let accepted = 0;
    while (A._bridgeSend(pa, new Uint8Array(16 * 1024)) && accepted < 100) accepted++;
    ok(accepted >= 4 && accepted < 100 && A._bridgeSend(pa, new Uint8Array(100)) === false,
      "past the outbox cap send() says no — backpressure stays visible");

    // Upgrade: a bridged authed peer whose dc opens flips to rtc and keeps auth.
    clearTimeout(A._bridgeTimer); A._bridgeTimer = null;
    A._bridgeQ.clear();
    pa.authed = true;
    pa.pub = idB.pubHex;
    A.byPub.set(pa.pub, pa);
    const dc = { readyState: "open", bufferedAmount: 0, send() {}, close() {},
      addEventListener() {}, removeEventListener() {} };
    sigOut.length = 0;
    A._upgradeToRtc(pa, dc);
    ok(pa._via === "rtc" && pa.authed === true && pa.dc === dc,
      "dc open while bridged flips to rtc without re-auth");
    ok(sigOut.some((m) => m.type === "bridge_close"), "EUSS hears bridge_close on upgrade");
    ok(A.peers.has(pa.sid), "the peer survives the upgrade");

    // Remote bridge_close with an open dc upgrades instead of dropping.
    const pe = A._peer("sE");
    pe._via = "bridge"; pe.authed = true;
    pe._rtcDc = { readyState: "open", send() {}, close() {}, addEventListener() {}, removeEventListener() {} };
    await A._onSignal({ type: "bridge_close", from: "sE" });
    ok(pe._via === "rtc" && A.peers.has("sE"),
      "a remote close that races our own upgrade does not kill the session");

    // RTC stays biddable while bridged: answers and candidates still reach the pc.
    const pf = A._peer("sF");
    pf._via = "bridge";
    const gotIce = [];
    pf.pc = {
      remoteDescription: { type: "offer" },
      localDescription: { type: "offer" },
      addIceCandidate: async (c) => { gotIce.push(c); },
      setRemoteDescription: async () => { pf._sawAnswer = true; },
    };
    await A._onSignal({ type: "ice", from: "sF", to: A.sid, payload: { candidate: "x" } });
    ok(gotIce.length === 1, "a bridged peer still consumes ICE candidates");
    await A._onSignal({ type: "answer", from: "sF", to: A.sid, payload: {} });
    ok(pf._sawAnswer === true, "a bridged peer still consumes answers");

    A.close();
    B.close();
  }

  {
    // Relay must not widen supplier medic scope to parent-tag friends.
    const Clinic = await mkNode(["cl", "cl", "cl"], "cl@x");
    const Relay = await mkNode(["rl", "rl", "rl"], "rl@x");
    const Sink = await mkNode(["sk", "sk", "sk"], "sk@x");
    link(Clinic, Relay);
    link(Relay, Sink);
    await Clinic.trust.tagUser("medic", Relay.id.pubHex, { traceid: Relay.id.traceid });
    await Relay.trust.tagUser("medic", Clinic.id.pubHex, { traceid: Clinic.id.traceid });
    await Relay.trust.tagUser("friend", Sink.id.pubHex, { traceid: Sink.id.traceid });
    await Sink.trust.tagUser("friend", Relay.id.pubHex, { traceid: Relay.id.traceid });
    await Clinic.trust.setPathTags(["book"], ["E:0:D:O:friend"]);
    await Clinic.trust.setPathTags(["book", "med"], ["E:0:D:O:medic"]);
    await Relay.trust.setPathTags(["book"], ["E:0:D:O:friend"]);
    await Sink.trust.setPathTags(["book"], ["R:0:D:O:friend"]);
    const medPath = ["book", "med", "case.txt"];
    const h = await Clinic.blobs.put(U.utf8("PHI"));
    const medClaim = await Clinic.ledger.claim(Clinic.id, medPath, h);
    const clinicPol = await Clinic.trust.policyFor(Relay.id.pubHex, { dwellMs: 3000 });
    await Relay.port._applyPeerPolicy({ pub: Clinic.id.pubHex }, clinicPol);
    await Relay.ledger.merge(medClaim);
    Relay.port._noteClaimScope(medClaim, clinicPol);
    const scopeTag = await Relay.port._scopeTagForServe(h, medPath.join("\n"), Clinic.id.pubHex);
    ok(scopeTag === "medic", "medic scope recorded from supplier policy");
    const deny = await Relay.trust.auditClaim(medClaim, Sink.id.pubHex, {
      dir: "sup", jobRoot: "book", peerMode: "E",
      job: { path: "book", myTag: "friend", audit: "O" },
      theirPolicy: await Relay.trust.policyFor(Sink.id.pubHex, { dwellMs: 3000 }),
      scopeTag,
    });
    ok(!deny.ok && deny.reason === "scope-fence", "relay blocks medic blob to non-medic friend");
    await Clinic.trust.tagUser("friend", Sink.id.pubHex, { traceid: Sink.id.traceid });
    const deep = await Clinic.trust.accessAt(medPath, Sink.id.pubHex, {
      dir: "sup", jobRoot: "book", peerMode: "E",
    });
    ok(!deep.ok && deep.reason === "fence", "explicit med child blocks parent friend grant on need path");
    const ownScope = await Clinic.port._scopeTagForServe(h, medPath.join("\n"), Clinic.id.pubHex);
    ok(ownScope === "medic", "own medic claim resolves scope from local policy");
  }

  {
    // Transitive trust: a T scope imports the middleman's circle, clamped, and lets it go again.
    const Me = await mkNode(["tm", "tm", "tm"], "tm@x");
    const Mid = await mkNode(["tv", "tv", "tv"], "tv@x");
    const Str = await mkNode(["tx", "tx", "tx"], "tx@x");
    const Far = await mkNode(["tf", "tf", "tf"], "tf@x");
    const loud = ["book", "council"];
    const quiet = ["desk", "circle"];
    for (const n of [Me, Mid, Str]) {
      await n.trust.setPathTags(loud, ["T:60:D:O:council"]);
      await n.trust.setPathTags(quiet, ["T:600:L:R:council"]);
    }
    await Me.trust.tagUser("council", Mid.id.pubHex, { traceid: Mid.id.traceid });
    await Mid.trust.tagUser("council", Me.id.pubHex, { traceid: Me.id.traceid });
    await Mid.trust.tagUser("council", Str.id.pubHex, { traceid: Str.id.traceid });

    const midPol = await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 });
    const roster = (midPol.rosters || {}).council || [];
    ok(roster.some((e) => e.pub === Str.id.pubHex && e.tid === Str.id.traceid && e.cap === ""),
      "a T scope ships its roster; a direct member carries no ceiling of his own");
    ok(midPol.paths.some((p) => p.path === "desk\ncircle" && p.raw === "T:600:L:R:council"),
      "every T scope the peer shares is advertised, each with its own law");

    const r1 = await Me.trust.propagate(Mid.id.pubHex, midPol);
    ok(r1.depth === 1 && r1.wrote.includes(Str.id.pubHex), "propagate derives the stranger at one hop");
    let str = (await Me.trust.directory()).people.find((p) => p.pub === Str.id.pubHex);
    ok(str && str.tags.includes("council"), "the derived contact lands in my own tag");
    ok(str.via === Mid.id.pubHex && str.depth === 1 && str.at === loud.join("\n"),
      "the derived contact keeps the premise it rests on");
    ok(str.cap === "T:60:D:O", "widest of my competing T scopes wins the ceiling");
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Me.id.pubHex), "propagate never derives me");

    // The ceiling is not decoration: it rides every law I advertise to that person.
    await Me.trust.setPathTags(["open"], ["E:0:D:O:council"]);
    const strPol = await Me.trust.policyFor(Str.id.pubHex, { dwellMs: 3000 });
    ok(strPol.paths.some((p) => p.path === "open" && p.raw === "E:60:D:O:council"),
      "a derived contact is advertised the clamped law, not the raw one");

    // d > t: my own word about somebody is not something an introduction may overwrite.
    await Me.trust.setPeer(Far.id.traceid, Far.id.pubHex, ["friend"]);
    await Mid.trust.tagUser("council", Far.id.pubHex, { traceid: Far.id.traceid });
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    const far = (await Me.trust.directory()).people.find((p) => p.pub === Far.id.pubHex);
    ok(far && !far.via && far.tags.join() === "friend", "a direct relation outranks an introduction");

    // Depth is a backstop, not the mechanism — the clamp usually stops the walk first.
    Me.trust.trustDepth = 1;
    await Str.trust.tagUser("council", Me.id.pubHex, { traceid: Me.id.traceid });
    await Str.trust.tagUser("council", Far.id.pubHex, { traceid: Far.id.traceid });
    const strOut = await Me.trust.propagate(Str.id.pubHex, await Str.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok(!strOut.wrote.length, "trustDepth stops the chain where the operator said to");
    Me.trust.trustDepth = 5;

    // Withdrawing the middleman withdraws everyone he introduced, and nobody else.
    await Me.trust.untagUser("council", Mid.id.pubHex);
    const after = await Me.trust.directory();
    ok(!after.people.some((p) => p.pub === Str.id.pubHex), "dropping the middleman retires his introductions");
    ok(after.people.some((p) => p.pub === Far.id.pubHex), "a direct relation survives the middleman");

    // Anything I actually meant is kept by making it my own word once.
    await Me.trust.tagUser("council", Mid.id.pubHex, { traceid: Mid.id.traceid });
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    await Me.trust.setPeer(Str.id.traceid, Str.id.pubHex, ["council"]);
    await Me.trust.untagUser("council", Mid.id.pubHex);
    const kept = (await Me.trust.directory()).people.find((p) => p.pub === Str.id.pubHex);
    ok(kept && !kept.via && !kept.cap, "editing a derived contact makes it mine, and mine outlives the chain");

    // The roster editor writes the whole tag list at once, so withdrawing the one tag that
    // carried an introduction must retire it there and then — not on some later, unrelated edit.
    await Me.trust.setPeer(Str.id.traceid, Str.id.pubHex, []);
    await Me.trust.setPeer(Mid.id.traceid, Mid.id.pubHex, ["council", "friend"]);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "the introduction lands while the tag that carried it stands");
    await Me.trust.setPeer(Mid.id.traceid, Mid.id.pubHex, ["friend"]);
    const half = await Me.trust.directory();
    ok(!half.people.some((p) => p.pub === Str.id.pubHex),
      "dropping one tag retires what it vouched for, with no second edit to trigger it");
    ok(half.people.some((p) => p.pub === Mid.id.pubHex), "the middleman himself stays, on his remaining tag");

    // Middleman roster shrink — not my tag edit — retires what he withdrew.
    await Me.trust.setPeer(Mid.id.traceid, Mid.id.pubHex, ["council"]);
    await Mid.trust.tagUser("council", Str.id.pubHex, { traceid: Str.id.traceid });
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "introduction lands from middleman roster");
    const Deep = await mkNode(["td", "td", "td"], "td@x");
    await Str.trust.tagUser("council", Deep.id.pubHex, { traceid: Deep.id.traceid });
    await Str.trust.tagUser("council", Me.id.pubHex, { traceid: Me.id.traceid });
    await Me.trust.propagate(Str.id.pubHex, await Str.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Deep.id.pubHex && p.via === Str.id.pubHex),
      "derived middleman may introduce the next hop");
    await Mid.trust.untagUser("council", Str.id.pubHex);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex),
      "middleman roster shrink retires derived contact");
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Deep.id.pubHex),
      "roster shrink cascades to contacts the withdrawn person introduced");
    ok((await Me.trust.directory()).people.some((p) => p.pub === Far.id.pubHex),
      "my own direct records untouched by middleman roster change");

    // d > t: own word survives middleman roster shrink.
    await Mid.trust.tagUser("council", Str.id.pubHex, { traceid: Str.id.traceid });
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    await Me.trust.setPeer(Str.id.traceid, Str.id.pubHex, ["council"]);
    await Mid.trust.untagUser("council", Str.id.pubHex);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    const ownStr = (await Me.trust.directory()).people.find((p) => p.pub === Str.id.pubHex);
    ok(ownStr && !ownStr.via, "relation I made my own survives middleman roster shrink");

    // Second middleman restores someone one middleman withdrew.
    const Alt = await mkNode(["ty", "ty", "ty"], "ty@x");
    for (const n of [Alt]) {
      await n.trust.setPathTags(loud, ["T:60:D:O:council"]);
      await n.trust.setPathTags(quiet, ["T:600:L:R:council"]);
    }
    await Me.trust.tagUser("council", Alt.id.pubHex, { traceid: Alt.id.traceid });
    await Alt.trust.tagUser("council", Me.id.pubHex, { traceid: Me.id.traceid });
    await Alt.trust.tagUser("council", Str.id.pubHex, { traceid: Str.id.traceid });
    await Me.trust.setPeer(Str.id.traceid, Str.id.pubHex, []);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex),
      "one middleman's withdrawal retires the derived record");
    await Me.trust.propagate(Alt.id.pubHex, await Alt.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    const viaAlt = (await Me.trust.directory()).people.find((p) => p.pub === Str.id.pubHex);
    ok(viaAlt && viaAlt.via === Alt.id.pubHex, "another middleman's meeting restores them");

    // Dropping a name is the smallest way a middleman can withdraw. Revoking the authority
    // and cutting the scope withdraw everyone at once, so they must not be the quieter exits.
    await Mid.trust.tagUser("council", Str.id.pubHex, { traceid: Str.id.traceid });
    await Me.trust.setPeer(Str.id.traceid, Str.id.pubHex, []);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "introduction stands while the authority does");
    for (const p of [loud, quiet]) await Mid.trust.setPathTags(p, ["E:60:D:O:council"]);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex),
      "revoking the introduction authority retires everyone it carried");

    for (const p of [loud, quiet]) await Mid.trust.setPathTags(p, ["T:60:D:O:council"]);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "the introduction returns when the authority does");
    for (const p of [loud, quiet]) await Mid.trust.setPathTags(p, []);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok(!(await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex),
      "cutting the scope retires what it introduced");
    ok((await Me.trust.directory()).people.some((p) => p.pub === Far.id.pubHex && !p.via),
      "my own word is untouched by any of his withdrawals");

    // A greet carries no roster at all. That is silence, not a withdrawal, and the two must
    // stay distinguishable or every handshake would quietly undo his introductions.
    for (const p of [loud, quiet]) await Mid.trust.setPathTags(p, ["T:60:D:O:council"]);
    await Me.trust.propagate(Mid.id.pubHex, await Mid.trust.policyFor(Me.id.pubHex, { dwellMs: 3000 }));
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "introduction restored once more");
    const greeting = (await Mid.trust.stanceFor(Me.id.pubHex, { dwellMs: 3000 })).policy;
    ok(!greeting.rosters, "a greet ships no roster");
    await Me.trust.propagate(Mid.id.pubHex, greeting);
    ok((await Me.trust.directory()).people.some((p) => p.pub === Str.id.pubHex && p.via === Mid.id.pubHex),
      "silence from a greet retires nothing");
  }

  {
    // Outbound distribution plane — HTTP carry stub (no external services).
    const stubStore = new Map();
    let stubGets = 0;
    let stubPort = 0;
    let hangGetAborts = 0;
    const stub = createServer((req, res) => {
      if (req.method === "PUT" && (req.url === "/upload" || req.url === "/upload-a" || req.url === "/upload-b")) {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const body = Buffer.concat(chunks);
          const hash = req.headers["x-content-hash"] || "";
          stubStore.set(hash, body);
          const fetchUrl = pubFetchUrl(hash);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ url: fetchUrl }));
        });
        return;
      }
      if (req.method === "PUT" && req.url === "/hang") {
        return; // never respond — push timeout must abort
      }
      if (req.method === "PUT" && req.url === "/ipfs-pin") {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const body = Buffer.concat(chunks);
          const hash = req.headers["x-content-hash"] || "";
          const cid = "Qm" + String(hash).slice(0, 44);
          stubStore.set("ipfs:" + cid, body);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ cid }));
        });
        return;
      }
      if (req.method === "GET" && req.url && req.url.startsWith("/hang-get/")) {
        req.on("close", () => { hangGetAborts++; });
        return;
      }
      if (req.method === "GET" && req.url && req.url.startsWith("/fetch/")) {
        stubGets++;
        const hash = decodeURIComponent(req.url.slice(7));
        const body = stubStore.get(hash);
        if (!body) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(body);
        return;
      }
      if (req.method === "GET" && req.url && req.url.startsWith("/ipfs/")) {
        stubGets++;
        const cid = decodeURIComponent(req.url.slice(6));
        const body = stubStore.get("ipfs:" + cid);
        if (!body) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(body);
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    stubPort = stub.address().port;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = new URL(String(url));
      const loopback = u.hostname === "127.0.0.1" && Number(u.port) === stubPort;
      const pub = u.hostname === STUB_HOST;
      if (loopback) {
        if (opts && String(opts.method || "GET").toUpperCase() === "PUT") {
          if (u.pathname === "/hang") {
            return new Promise((resolve, reject) => {
              const sig = opts && opts.signal;
              if (sig) {
                if (sig.aborted) { reject(Object.assign(new Error("aborted"), { name: "AbortError" })); return; }
                sig.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
              }
            });
          }
          const raw = opts.body instanceof Uint8Array ? opts.body : U.toU8(await new Response(opts.body).arrayBuffer());
          const hash = (opts.headers && (opts.headers["X-Content-Hash"] || opts.headers.get?.("X-Content-Hash"))) || "";
          if (u.pathname === "/ipfs-pin") {
            const cid = "Qm" + String(hash).slice(0, 44);
            stubStore.set("ipfs:" + cid, Buffer.from(raw));
            return new Response(JSON.stringify({ cid }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          stubStore.set(hash, Buffer.from(raw));
          const suffix = u.pathname === "/upload-a" ? "-a" : u.pathname === "/upload-b" ? "-b" : "";
          return new Response(JSON.stringify({ url: pubFetchUrl(hash + suffix) }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
      }
      if (loopback || pub) {
        stubGets++;
        if (u.pathname.startsWith("/hang-get/")) {
          return new Promise((resolve, reject) => {
            const sig = opts && opts.signal;
            if (sig) {
              if (sig.aborted) { reject(Object.assign(new Error("aborted"), { name: "AbortError" })); return; }
              sig.addEventListener("abort", () => {
                hangGetAborts++;
                reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
              });
            }
          });
        }
        if (u.pathname.startsWith("/ipfs/")) {
          const cid = decodeURIComponent(u.pathname.slice(6));
          const bytes = stubStore.get("ipfs:" + cid);
          if (!bytes) return new Response(null, { status: 404 });
          return new Response(bytes, { status: 200 });
        }
        if (u.pathname.startsWith("/fetch/")) {
          const hash = decodeURIComponent(u.pathname.slice("/fetch/".length)).replace(/-[ab]$/, "");
          const bytes = stubStore.get(hash);
          if (!bytes) return new Response(null, { status: 404 });
          return new Response(bytes, { status: 200 });
        }
      }
      return prevFetch(url, opts);
    };

    const carryCfg = makeCarryCfg(stubPort);
    LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    LT.Carry.laneStanddownReset();

    const pubPath = ["public", "clip.bin"];
    const A = await mkNode(["ma", "ma", "ma"], "ma@x");
    const B = await mkNode(["mb", "mb", "mb"], "mb@x");
    applyCarry(A, carryCfg);
    applyCarry(B, carryCfg);
    await A.trust.writePolicyDoc({ public: ["E:0:D:O:everyone"], contact: ["E:0:D:O:friend"] });

    // 1 hash-verify-reject
    {
      const wantHash = U.hex(await U.sha256(U.utf8("expected-content")));
      stubStore.set(wantHash, Buffer.from("poison-bytes"));
      const metaHash = await B.blobs.putJSON({
        size: Buffer.from("poison-bytes").length,
        carry: [{ kind: "http", ref: pubFetchUrl(wantHash), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, pubPath, wantHash, metaHash);
      await B.blobs.put(await A.blobs.get(metaHash));
      B.port._needHashes.set(wantHash, { path: pubPath.join("\n"), subtree: false });
      ok(!(await B.blobs.has(wantHash)), "hash-verify-reject: blob absent before");
      const resolved = await B.port.resolveCarry(wantHash);
      ok(resolved.entries.length === 1 && resolved.entries[0].kind === "http", "hash-verify-reject: carry[] http candidate");
      const viaOk = await urlRace(B.port, wantHash, ["http"]);
      ok(!viaOk && !(await B.blobs.has(wantHash)) && B.port._needHashes.has(wantHash),
        "hash-verify-reject: ingest false, need still pending");
      B.port._needHashes.delete(wantHash);
      stubStore.delete(wantHash);
    }

    // fetch fault classes: 404 and verify reject must not stand the lane down
    {
      const lane = {
        kind: "http", on: true, upto: 0, timeoutMs: 5000, with: true, push: true,
        at: httpAt(stubPort),
      };
      const probeLaneCfg = {
        defaultExpiryMs: 0,
        maxConcurrent: 2,
        lanes: [lane],
      };
      applyCarry(B, probeLaneCfg);
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(probeLaneCfg));
      LT.Carry.laneStanddownReset();
      const laneKey = LT.Carry.laneKey(lane);

      const missPath = ["public", "404-lane.bin"];
      const missHash = U.hex(await U.sha256(U.utf8("404-lane-body")));
      stubStore.set(missHash, Buffer.from("404-lane-body"));
      const missMeta = await B.blobs.putJSON({
        size: U.utf8("404-lane-body").length,
        carry: [
          { kind: "http", ref: pubFetchUrl("missing-404-lane"), exp: U.now() + 99999 },
          { kind: "http", ref: pubFetchUrl(missHash), exp: U.now() + 99999 },
        ],
      });
      await B.ledger.claim(A.id, missPath, missHash, missMeta);
      B.port._needHashes.set(missHash, { path: missPath.join("\n"), subtree: false });
      ok(await urlRace(B.port, missHash, ["http"]), "404 lane health: sibling entry wins same round");
      ok(!LT.Carry._laneStanddown.has(laneKey), "404 lane health: lane still up after missing entry");
      B.port._needHashes.delete(missHash);

      const soloBody = U.utf8("404-solo-body");
      const soloHash = U.hex(await U.sha256(soloBody));
      stubStore.set(soloHash, Buffer.from(soloBody));
      const soloMiss = { kind: "http", ref: pubFetchUrl("solo-missing-404"), id: "http:solo" };
      const soloOk = { kind: "http", ref: pubFetchUrl(soloHash), id: "http:ok" };
      const soloLane = { kind: "http", at: {} };
      const r404 = await LT.Carry.fetchEntry(soloMiss, soloLane, { timeoutMs: 5000 });
      ok(!r404.ok && r404.reason === "missing" && !r404.lane, "404 lane health: missing reason, no lane fault");
      ok(!LT.Carry.laneIsDown(soloLane), "404 lane health: lane up after solo 404");
      const rOk = await LT.Carry.fetchEntry(soloOk, soloLane, { timeoutMs: 5000 });
      ok(rOk.ok && U.text(rOk.bytes) === "404-solo-body", "404 lane health: very next fetch uses same lane");
      ok(!LT.Carry.laneIsDown(soloLane), "404 lane health: lane still up after good fetch");
      stubStore.delete(soloHash);

      const pushBody = U.utf8("404-lane-push");
      const pushHash = U.hex(await U.sha256(pushBody));
      const pushed = await LT.Carry.registry.pushAll(pushHash, pushBody);
      ok(pushed.length === 1 && pushed[0].kind === "http", "404 lane health: publish still works after fetch 404");
      ok(!LT.Carry._laneStanddown.has(laneKey), "404 lane health: publish lane still up");

      const badPath = ["public", "hash-lane.bin"];
      const badWant = U.hex(await U.sha256(U.utf8("hash-lane-want")));
      stubStore.set(badWant, Buffer.from("wrong-hash-bytes"));
      const badMeta = await B.blobs.putJSON({
        size: U.utf8("hash-lane-want").length,
        carry: [{ kind: "http", ref: pubFetchUrl(badWant), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, badPath, badWant, badMeta);
      B.port._needHashes.set(badWant, { path: badPath.join("\n"), subtree: false });
      ok(!(await urlRace(B.port, badWant, ["http"])), "hash lane health: verify reject");
      ok(!LT.Carry._laneStanddown.has(laneKey), "hash lane health: lane still up after hash mismatch");
      B.port._needHashes.delete(badWant);
      stubStore.delete(badWant);

      const bigPath = ["public", "oversized-lane.bin"];
      const bigBody = U.utf8("oversized-lane-body");
      const bigHash = await A.blobs.put(bigBody);
      const httpCap = LT.Carry.get("http").maxBytes;
      const bigMeta = await B.blobs.putJSON({
        size: bigBody.length,
        carry: [{ kind: "http", ref: pubFetchUrl(bigHash), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, bigPath, bigHash, bigMeta);
      B.port._needHashes.set(bigHash, { path: bigPath.join("\n"), subtree: false });
      applyCarry(B, Object.assign({}, probeLaneCfg, {
        lanes: [{
          kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false,
          at: {},
        }],
      }));
      const tinyLaneKey = LT.Carry.laneKey({ kind: "http", at: {} });
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        const s = String(url);
        if (s.includes(`/fetch/${bigHash}`)) {
          return new Response(null, {
            status: 200,
            headers: { "Content-Length": String(httpCap + 1) },
          });
        }
        return origFetch(url, opts);
      };
      ok(!(await urlRace(B.port, bigHash, ["http"])), "oversized lane health: adapter cap rejects body");
      ok(!LT.Carry._laneStanddown.has(tinyLaneKey), "oversized lane health: lane still up");
      globalThis.fetch = origFetch;
      B.port._needHashes.delete(bigHash);

      const deadLane = {
        kind: "http", on: true, upto: 0, timeoutMs: 400, with: false, push: true,
        at: { base: `http://127.0.0.1:${stubPort}/hang`, method: "PUT" },
      };
      const liveLane = {
        kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true,
        at: httpAt(stubPort),
      };
      const deadCfg = { defaultExpiryMs: 0, maxConcurrent: 2, lanes: [deadLane, liveLane] };
      const deadReg = new LT.Carry.CarryRegistry(deadCfg);
      LT.Carry.setRegistry(deadReg);
      LT.Carry.laneStanddownReset();
      const deadKey = LT.Carry.laneKey(deadLane);
      const deadBody = U.utf8("dead-lane-push");
      const deadHash = U.hex(await U.sha256(deadBody));
      const t0 = Date.now();
      await deadReg.pushAll(deadHash, deadBody);
      ok(Date.now() - t0 >= 350, "endpoint lane health: dead push pays timeout");
      const deadSt = LT.Carry._laneStanddown.get(deadKey);
      const standLeft = deadSt ? deadSt.until - U.now() : -1;
      ok(deadSt && deadSt.fails === 1 && standLeft > 0 && standLeft <= 5000, "endpoint lane health: dead lane in 5s standdown");
      const t1 = Date.now();
      const deadPushed = await deadReg.pushAll(deadHash, deadBody);
      ok(Date.now() - t1 < 1500, "endpoint lane health: stood-down lane skipped on retry");
      ok(deadPushed.length === 1, "endpoint lane health: live lane still publishes");

      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
      applyCarry(A, carryCfg);
      applyCarry(B, carryCfg);
      LT.Carry.laneStanddownReset();
    }

    // via-only meta ignored — no backward compat for claim meta via[]
    {
      const orphanHash = U.hex(await U.sha256(U.utf8("via-only-orphan")));
      stubStore.set(orphanHash, Buffer.from("orphan-bytes"));
      const metaHash = await B.blobs.putJSON({
        via: [{ m: "GET", u: pubFetchUrl(orphanHash), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, pubPath, orphanHash, metaHash);
      B.port._needHashes.set(orphanHash, { path: pubPath.join("\n"), subtree: false });
      const routes = await B.port.resolveCarry(orphanHash);
      ok(routes.entries.length === 0, "via-only meta: resolveCarry yields zero URL candidates");
      ok(!(await B.port._planNeed()), "via-only meta: planner finds no http route");
      B.port._needHashes.delete(orphanHash);
      stubStore.delete(orphanHash);
    }

    // 6 http push failure leaves original claim intact
    {
      const failCfg = Object.assign({}, makeCarryCfg(stubPort), {
        defaultExpiryMs: 0,
        lanes: makeCarryCfg(stubPort).lanes.map((l) =>
          l.push ? Object.assign({}, l, { at: { base: "http://127.0.0.1:1/upload", method: "PUT" } }) : l),
      });
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(failCfg));
      const p = ["public", "fail.bin"];
      await A.db.write(p, U.utf8("fail-push"));
      await U.sleep(50);
      const claims = await A.ledger.at(p);
      const mine = claims.filter((c) => c.pub === A.id.pubHex);
      ok(mine.length === 1, "http push failure: single claim (no routes rewrite)");
      const meta = mine[0].meta ? await A.blobs.getJSON(mine[0].meta) : null;
      ok(!meta || !meta.carry || !meta.carry.length, "carry-push failure: meta has no carry");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    }

    // 2 happy path: everyone publish → meet once → meta pulled → cut P2P → need http tail
    stubGets = 0;
    link(A, B);
    await B.trust.writePolicyDoc({ public: ["E:0:L:O:everyone"] });
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 }));
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }));
    const payload = U.utf8("star-uploads-video");
    await A.db.write(pubPath, payload);
    let latest;
    for (let i = 0; i < 30; i++) {
      await U.sleep(50);
      const tries = await A.ledger.at(pubPath);
      latest = tries.filter((c) => c.pub === A.id.pubHex).sort((a, b) => b.ts - a.ts)[0];
      const m = latest?.meta ? await A.blobs.getJSON(latest.meta) : null;
      if (m?.carry?.length) break;
    }
    ok(latest && latest.meta, "happy path: claim carries meta");
    const aMeta = await A.blobs.getJSON(latest.meta);
    ok(aMeta && Array.isArray(aMeta.carry) && aMeta.carry.length === 1
      && aMeta.carry[0].kind === "http" && aMeta.carry[0].ref?.includes("/fetch/"),
      "happy path: meta carries carry[] http");
    ok(!aMeta.via, "happy path: meta has no via[]");
    await B.port._runVisit({ pub: A.id.pubHex, sid: "a" }, null, 0);
    await U.sleep(600);
    ok((await B.ledger.at(pubPath)).some((c) => c.pub === A.id.pubHex), "happy path: meet gossips claim");
    ok(await B.blobs.has(latest.meta), "happy path: meet pulled meta (no manual copy)");
    B.p2p.deny([A.id.pubHex]);
    ok(!await B.blobs.has(latest.hash), "happy path: B lacks blob before need");
    const getsBefore = stubGets;
    await B.port.need(pubPath);
    ok(await B.blobs.has(latest.hash), "happy path: http tail fills blob");
    ok(stubGets > getsBefore, "happy path: stub saw fetch");

    // 3 publicity gate: friend-tagged publish → no routes, no HTTP
    {
      stubGets = 0;
      await A.trust.writePolicyDoc({ secret: ["E:0:D:O:friend"], contact: ["E:0:D:O:friend"] });
      const fp = ["secret", "private.bin"];
      await A.db.write(fp, U.utf8("friends-only"));
      await U.sleep(80);
      const fc = (await A.ledger.at(fp)).filter((c) => c.pub === A.id.pubHex).sort((a, b) => b.ts - a.ts)[0];
      const fm = fc.meta ? await A.blobs.getJSON(fc.meta) : null;
      ok(!fm || !fm.carry || !fm.carry.length, "publicity gate: friend publish meta has no carry");
      ok(stubGets === 0, "publicity gate: stub saw zero push requests");
    }

    // 4 SSRF guard
    {
      const ssrfHash = U.hex(await U.sha256(U.utf8("ssrf-probe")));
      const ssrfPath = ["public", "ssrf.bin"];
      const metaHash = await A.blobs.putJSON({
        carry: [
          { kind: "http", ref: "http://127.0.0.1:" + stubPort + "/fetch/x", exp: 0  },
          { kind: "http", ref: "https://192.168.1.1/fetch/x", exp: 0  },
        ],
      });
      await A.ledger.claim(A.id, ssrfPath, ssrfHash, metaHash);
      const before = stubGets;
      B.port._needHashes.set(ssrfHash, { path: ssrfPath.join("\n"), subtree: false });
      const resolved = await B.port.resolveCarry(ssrfHash);
      ok(!resolved.entries.length, "SSRF guard: crafted carry filtered");
      ok(!(await B.port._planNeed()), "SSRF guard: fetch refused");
      ok(stubGets === before, "SSRF guard: stub saw no requests");
      B.port._needHashes.delete(ssrfHash);
    }

    // 4b HTTP Basic auth bound to lane upload origin, never entry host
    {
      const HOST_A = "storage-a.lab.invalid";
      const HOST_B = "storage-b.lab.invalid";
      const ATTACKER = "attacker.lab.invalid";
      const authBytes = U.utf8("auth-bound-body");
      const authHash = await A.blobs.put(authBytes);
      stubStore.set(authHash, Buffer.from(authBytes));
      const urlA = `https://${HOST_A}/fetch/${authHash}`;
      const urlB = `https://${HOST_B}/fetch/${authHash}`;
      const urlAtk = `https://${ATTACKER}/fetch/${authHash}`;
      const laneA = {
        kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false,
        at: { base: `https://${HOST_A}/upload`, method: "PUT", user: "userA", pass: "passA" },
      };
      const laneB = {
        kind: "http", on: true, upto: 0, timeoutMs: 5000, with: true, push: false,
        at: { base: `https://${HOST_B}/upload`, method: "PUT", user: "userB", pass: "passB" },
      };
      const authCfg = {
        maxConcurrent: 3,
        lanes: [
          laneA, laneB,
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
        ],
      };
      applyCarry(B, authCfg);
      const prevFetch = globalThis.fetch;
      const authHeaders = [];
      globalThis.fetch = async (url, opts) => {
        const u = new URL(String(url));
        if (u.hostname === STUB_HOST && u.pathname.startsWith("/fetch/")) {
          const hash = decodeURIComponent(u.pathname.slice("/fetch/".length));
          const bytes = stubStore.get(hash);
          if (!bytes) return new Response(null, { status: 404 });
          return new Response(bytes, { status: 200 });
        }
        if (u.hostname === HOST_A || u.hostname === HOST_B || u.hostname === ATTACKER) {
          const hdrs = opts && opts.headers;
          const auth = hdrs && (hdrs.Authorization || hdrs.get?.("Authorization")) || null;
          authHeaders.push({ url: String(url), auth });
          const hash = decodeURIComponent(u.pathname.replace(/^\/fetch\//, ""));
          const bytes = stubStore.get(hash);
          if (!bytes) return new Response(null, { status: 404 });
          return new Response(bytes, { status: 200 });
        }
        return prevFetch(url, opts);
      };
      const expectBasic = (user, pass) => "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
      try {
        const atkPath = ["public", "auth-atk.bin"];
        const atkMeta = await B.blobs.putJSON({
          size: authBytes.length,
          carry: [{ kind: "http", ref: urlAtk, exp: U.now() + 99999 }],
        });
        await B.ledger.claim(A.id, atkPath, authHash, atkMeta);
        B.port._needHashes.set(authHash, { path: atkPath.join("\n"), subtree: false });
        authHeaders.length = 0;
        ok(await urlRace(B.port, authHash, ["http"]), "auth bind: cross-host entry still fetches");
        ok(authHeaders.length === 1, "auth bind: one request for attacker host");
        ok(!authHeaders[0].auth, "auth bind: no Authorization on foreign host");
        B.port._needHashes.delete(authHash);

        const samePath = ["public", "auth-same.bin"];
        const sameMeta = await B.blobs.putJSON({
          size: authBytes.length,
          carry: [{ kind: "http", ref: urlA, exp: U.now() + 99999 }],
        });
        await B.ledger.claim(A.id, samePath, authHash, sameMeta);
        B.port._needHashes.set(authHash, { path: samePath.join("\n"), subtree: false });
        authHeaders.length = 0;
        ok(await urlRace(B.port, authHash, ["http"]), "auth bind: same-host entry fetches");
        ok(authHeaders.length === 1, "auth bind: one request for storage host");
        ok(authHeaders[0].auth === expectBasic("userA", "passA"),
          "auth bind: Authorization present on matching host");
        B.port._needHashes.delete(authHash);

        const dualPath = ["public", "auth-dual.bin"];
        const dualMeta = await B.blobs.putJSON({
          size: authBytes.length,
          carry: [
            { kind: "http", ref: urlA, exp: U.now() + 99999 },
            { kind: "http", ref: urlB, exp: U.now() + 99999 },
          ],
        });
        await B.ledger.claim(A.id, dualPath, authHash, dualMeta);
        B.port._needHashes.set(authHash, { path: dualPath.join("\n"), subtree: false });
        authHeaders.length = 0;
        ok(await urlRace(B.port, authHash, ["http"]), "auth bind: dual-host race succeeds");
        ok(authHeaders.length === 2, "auth bind: both hosts fetched");
        const byHost = Object.fromEntries(authHeaders.map((h) => [new URL(h.url).hostname, h.auth]));
        ok(byHost[HOST_A] === expectBasic("userA", "passA"), "auth bind: host A gets userA creds");
        ok(byHost[HOST_B] === expectBasic("userB", "passB"), "auth bind: host B gets userB creds");
        ok(byHost[HOST_A] !== byHost[HOST_B], "auth bind: creds never cross hosts");
        B.port._needHashes.delete(authHash);
      } finally {
        globalThis.fetch = prevFetch;
        applyCarry(B, carryCfg);
      }
    }

    // 5 expiry: expired route skipped; valid one used
    {
      const expPath = ["public", "exp.bin"];
      const expBytes = U.utf8("expiry-bytes");
      const expHash = await A.blobs.put(expBytes);
      stubStore.set(expHash, Buffer.from(expBytes));
      const goodUrl = pubFetchUrl(expHash);
      const metaHash = await A.blobs.putJSON({
        size: expBytes.length,
        carry: [
          { kind: "http", ref: goodUrl, exp: U.now() - 1000  },
          { kind: "http", ref: goodUrl, exp: U.now() + 3600000  },
        ],
      });
      await A.ledger.claim(A.id, expPath, expHash, metaHash);
      for (const c of await A.ledger.at(expPath)) {
        await B.ledger.merge(Object.assign({ path: expPath.join("\n") }, c));
        if (c.meta) {
          const mb = await A.blobs.get(c.meta);
          if (mb) await B.blobs.put(mb);
        }
      }
      B.port._needHashes.set(expHash, { path: expPath.join("\n"), subtree: false });
      const before = stubGets;
      ok(await urlRace(B.port, expHash, ["http"]), "expiry: valid route used");
      ok(stubGets === before + 1, "expiry: one fetch (expired skipped)");
      ok(await B.blobs.has(expHash), "expiry: blob landed");
      B.port._needHashes.delete(expHash);
    }

    // 7 carry[] round-trip + cap + lane try order + block + fallback
    async function mergeClaimToB(path, fromA) {
      for (const c of await fromA.ledger.at(path)) {
        await B.ledger.merge(Object.assign({ path: path.join("\n") }, c));
        if (c.meta) {
          const mb = await fromA.blobs.get(c.meta);
          if (mb) await B.blobs.put(mb);
        }
      }
    }
    {
      const capPath = ["public", "cap.bin"];
      const capHash = U.hex(await U.sha256(U.utf8("cap-body")));
      const manyRoutes = [];
      for (let i = 0; i < 10; i++) {
        manyRoutes.push({
          kind: "http",
          ref: pubFetchUrl(capHash) + "?cap=" + i,
          exp: U.now() + 99999,
        });
      }
      const capMeta = await A.blobs.putJSON({ carry: manyRoutes });
      await A.ledger.claim(A.id, capPath, capHash, capMeta);
      await mergeClaimToB(capPath, A);
      B.port._needHashes.set(capHash, { path: capPath.join("\n"), subtree: false });
      const resolved = await B.port.resolveCarry(capHash);
      ok(resolved.entries.length === 8, "carry cap: read capped at 8");
      B.port._needHashes.delete(capHash);
    }
    {
      const rtPath = ["public", "routes-only.bin"];
      const rtHash = U.hex(await U.sha256(U.utf8("routes-only")));
      const u = pubFetchUrl(rtHash);
      const metaHash = await A.blobs.putJSON({
        carry: [{ kind: "http", ref: u, exp: U.now() + 99999 }],
      });
      await A.ledger.claim(A.id, rtPath, rtHash, metaHash);
      await mergeClaimToB(rtPath, A);
      B.port._needHashes.set(rtHash, { path: rtPath.join("\n"), subtree: false });
      const resolved = await B.port.resolveCarry(rtHash);
      ok(resolved.entries.length === 1 && resolved.entries[0].kind === "http" && resolved.entries[0].ref === u,
        "carry[] round-trip: http candidate");
      B.port._needHashes.delete(rtHash);
    }
    {
      const prefPath = ["public", "pref.bin"];
      const prefBytes = U.utf8("pref-bytes");
      const prefHash = await A.blobs.put(prefBytes);
      stubStore.set(prefHash, Buffer.from(prefBytes));
      const goodUrl = pubFetchUrl(prefHash);
      const metaHash = await A.blobs.putJSON({
        carry: [{ kind: "http", ref: goodUrl, exp: U.now() + 3600000 }],
      });
      await A.ledger.claim(A.id, prefPath, prefHash, metaHash);
      await mergeClaimToB(prefPath, A);
      B.port._noteHashPeer(prefHash, A.id.pubHex, prefPath.join("\n"));
      B.port._needHashes.set(prefHash, { path: prefPath.join("\n"), subtree: false });
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "http", on: true, upto: 67108864, timeoutMs: 30000, with: false, push: false, at: httpAt(stubPort) },
          { kind: "rtc", on: true, upto: 67108864, timeoutMs: 30000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 67108864, timeoutMs: 30000, with: false, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: true, at: httpAt(stubPort) },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
        ],
      }));
      const getsBefore = stubGets;
      ok(await B.port._planNeed(), "lane order: http before rtc");
      ok(stubGets > getsBefore, "lane order: URL fetch despite live holder");
      ok(await B.blobs.has(prefHash), "lane order: blob landed");
      B.port._needHashes.delete(prefHash);
    }
    {
      const blkPath = ["public", "blk.bin"];
      const blkHash = U.hex(await U.sha256(U.utf8("blk-body")));
      stubStore.set(blkHash, Buffer.from("blk-body"));
      const metaHash = await A.blobs.putJSON({
        size: Buffer.from("blk-body").length,
        carry: [{ kind: "http", ref: pubFetchUrl(blkHash), exp: U.now() + 99999 }],
      });
      await A.ledger.claim(A.id, blkPath, blkHash, metaHash);
      await mergeClaimToB(blkPath, A);
      B.port._needHashes.set(blkHash, { path: blkPath.join("\n"), subtree: false });
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: carryCfg.lanes.map((l) => l.kind === "http" ? Object.assign({}, l, { on: false }) : l),
      }));
      ok(!(await urlRace(B.port, blkHash, ["http"])), "carry lane off: http skipped");
      ok(!(await B.blobs.has(blkHash)), "carry lane off: blob not fetched");
      B.port._needHashes.delete(blkHash);
      applyCarry(B, carryCfg);
    }
    {
      const fbPath = ["public", "fb.bin"];
      const fbBytes = U.utf8("fallback-body");
      const fbHash = await A.blobs.put(fbBytes);
      stubStore.set(fbHash, Buffer.from(fbBytes));
      const goodUrl = pubFetchUrl(fbHash);
      const metaHash = await A.blobs.putJSON({
        carry: [
          { kind: "http", ref: pubFetchUrl(`missing-${fbHash}`), exp: U.now() + 99999, once: true },
          { kind: "http", ref: goodUrl, exp: U.now() + 3600000 },
        ],
      });
      await A.ledger.claim(A.id, fbPath, fbHash, metaHash);
      await mergeClaimToB(fbPath, A);
      applyCarry(B, carryCfg);
      B.port._needHashes.set(fbHash, { path: fbPath.join("\n"), subtree: false });
      ok(await urlRace(B.port, fbHash, ["http"]), "planner fallback: second carry entry succeeds");
      ok(await B.blobs.has(fbHash), "planner fallback: blob landed");
      B.port._needHashes.delete(fbHash);
    }

    // 9g multi-push: 3 push lanes, one fails → second claim carries 2 carry entries
    {
      await A.trust.writePolicyDoc({ public: ["E:0:D:O:everyone"], contact: ["E:0:D:O:friend"] });
      const baseLanes = fetchOnlyLanes(stubPort);
      const mpCfg = {
        defaultExpiryMs: 3600000,
        maxConcurrent: 3,
        lanes: [
          { kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: { base: `http://127.0.0.1:${stubPort}/upload-a`, method: "PUT" } },
          { kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: { base: `http://127.0.0.1:${stubPort}/upload-b`, method: "PUT" } },
          { kind: "http", on: true, upto: 0, timeoutMs: 2000, with: false, push: true, at: { base: "http://127.0.0.1:1/upload", method: "PUT" } },
          ...baseLanes,
        ],
      };
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(mpCfg));
      applyCarry(A, mpCfg);
      const mpPath = ["public", "multi-push.bin"];
      await A.db.write(mpPath, U.utf8("multi-push-body"));
      let mpLatest;
      for (let i = 0; i < 160; i++) {
        await U.sleep(50);
        const tries = await A.ledger.at(mpPath);
        mpLatest = tries.filter((c) => c.pub === A.id.pubHex).sort((a, b) => b.ts - a.ts)[0];
        const mm = mpLatest?.meta ? await A.blobs.getJSON(mpLatest.meta) : null;
        if (mm?.carry?.length >= 2) break;
      }
      const m = mpLatest?.meta ? await A.blobs.getJSON(mpLatest.meta) : null;
      ok(m && m.carry && m.carry.length === 2, "multi-push: carry[] has 2 successful push lanes");
      ok(m && m.carry.every((r) => r.kind === "http"), "multi-push: carry entries are http");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
      applyCarry(A, carryCfg);
    }

    // 9g total push failure → single claim untouched
    {
      await A.trust.writePolicyDoc({ public: ["E:0:D:O:everyone"], contact: ["E:0:D:O:friend"] });
      const baseLanes = fetchOnlyLanes(stubPort);
      const failAll = {
        maxConcurrent: 3,
        lanes: [
          { kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: { base: "http://127.0.0.1:1/a", method: "PUT" } },
          { kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: { base: "http://127.0.0.1:1/b", method: "PUT" } },
          ...baseLanes,
        ],
      };
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(failAll));
      const fp = ["public", "multi-fail.bin"];
      await A.db.write(fp, U.utf8("all-fail"));
      await U.sleep(50);
      const fc = (await A.ledger.at(fp)).filter((c) => c.pub === A.id.pubHex);
      ok(fc.length === 1, "multi-push total failure: single claim");
      const fm = fc[0].meta ? await A.blobs.getJSON(fc[0].meta) : null;
      ok(!fm || !fm.carry || !fm.carry.length, "multi-push total failure: no carry");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    }

    // 9g per-lane push timeout: hang stub must not block siblings
    {
      LT.Carry.laneStanddownReset();
      const baseLanes = fetchOnlyLanes(stubPort);
      const toCfg = {
        defaultExpiryMs: 0,
        maxConcurrent: 3,
        lanes: [
          { kind: "http", on: true, upto: 0, timeoutMs: 400, with: false, push: true, at: { base: `http://127.0.0.1:${stubPort}/hang`, method: "PUT" } },
          { kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: httpAt(stubPort) },
          ...baseLanes,
        ],
      };
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(toCfg));
      const t0 = Date.now();
      const pushed = await LT.Carry.registry.pushAll(
        U.hex(await U.sha256(U.utf8("timeout-sibling"))),
        U.utf8("timeout-sibling"),
      );
      ok(Date.now() - t0 < 5000, "push timeout: batch finishes within stage budget");
      ok(pushed.length === 1 && pushed[0].kind === "http", "push timeout: non-hanging lane succeeds");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    }

    // push honours lane timeout past the old 20s global ceiling
    {
      LT.Carry.laneStanddownReset();
      const hangOnly = {
        defaultExpiryMs: 0,
        maxConcurrent: 1,
        lanes: [
          { kind: "http", on: true, upto: 0, timeoutMs: 3500, with: false, push: true, at: { base: `http://127.0.0.1:${stubPort}/hang`, method: "PUT" } },
          ...fetchOnlyLanes(stubPort),
        ],
      };
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(hangOnly));
      const t0 = Date.now();
      const pushed = await LT.Carry.registry.pushAll(
        U.hex(await U.sha256(U.utf8("long-push-timeout"))),
        U.utf8("long-push-timeout"),
      );
      const elapsed = Date.now() - t0;
      ok(elapsed >= 3200, "push timeout: lane timeout runs past old 20s ceiling (got " + elapsed + "ms)");
      ok(!pushed.length, "push timeout: hang-only lane yields nothing");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    }

    // no carry.enabled: all push off means nothing publishes
    {
      const muteCfg = Object.assign({}, makeCarryCfg(stubPort), {
        lanes: makeCarryCfg(stubPort).lanes.map((l) => Object.assign({}, l, { push: false })),
      });
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(muteCfg));
      applyCarry(A, muteCfg);
      const mutePath = ["public", "mute-push.bin"];
      await A.db.write(mutePath, U.utf8("mute-push"));
      await U.sleep(50);
      const mc = (await A.ledger.at(mutePath)).filter((c) => c.pub === A.id.pubHex);
      ok(mc.length === 1, "all push off: single claim only");
      const mm = mc[0].meta ? await A.blobs.getJSON(mc[0].meta) : null;
      ok(!mm || !mm.carry || !mm.carry.length, "all push off: meta has no carry");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
      applyCarry(A, carryCfg);
    }

    // push failure stands the lane down; a later write skips it instead of paying its timeout again
    {
      const hangPush = {
        kind: "http", on: true, upto: 0, timeoutMs: 3500, with: false, push: true,
        at: { base: `http://127.0.0.1:${stubPort}/hang`, method: "PUT" },
      };
      const goodPush = {
        kind: "http", on: true, upto: 0, timeoutMs: 2000, with: false, push: true,
        at: httpAt(stubPort),
      };
      const pushStandCfg = {
        defaultExpiryMs: 0,
        maxConcurrent: 2,
        lanes: [hangPush, goodPush],
      };
      const pushReg = new LT.Carry.CarryRegistry(pushStandCfg);
      LT.Carry.setRegistry(pushReg);
      LT.Carry.laneStanddownReset();
      const hangKey = LT.Carry.laneKey(hangPush);
      const body = U.utf8("push-standdown");
      const hash = U.hex(await U.sha256(body));
      const t0 = Date.now();
      await pushReg.pushAll(hash, body);
      const firstElapsed = Date.now() - t0;
      ok(firstElapsed >= 3200, "push standdown: first write pays hang lane timeout (got " + firstElapsed + "ms)");
      let st = LT.Carry._laneStanddown.get(hangKey);
      ok(st && st.fails >= 1 && st.until > U.now(), "push standdown: failed publish puts lane in standdown");
      const t1 = Date.now();
      const pushed = await pushReg.pushAll(hash, body);
      const secondElapsed = Date.now() - t1;
      ok(secondElapsed < 1500, "push standdown: second write skips hung lane (got " + secondElapsed + "ms)");
      ok(pushed.length === 1 && pushed[0].kind === "http", "push standdown: second write still publishes via live lane");
      LT.Carry.laneSuccess(hangPush);
      ok(!LT.Carry._laneStanddown.has(hangKey), "push standdown: success clears lane");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
      applyCarry(A, carryCfg);
    }

    // 9g ipfs fetch: stub gateway serves /ipfs/<cid>, sha256 verified
    {
      const ipfsBytes = U.utf8("ipfs-good-bytes");
      const ipfsHash = await A.blobs.put(ipfsBytes);
      const fakeCid = fakeQm(ipfsHash);
      stubStore.set("ipfs:" + fakeCid, Buffer.from(ipfsBytes));
      const ipfsPath = ["public", "ipfs-good.bin"];
      const metaHash = await B.blobs.putJSON({
        size: ipfsBytes.length,
        carry: [{ kind: "ipfs", ref: fakeCid }],
      });
      await B.ledger.claim(A.id, ipfsPath, ipfsHash, metaHash);
      B.port._needHashes.set(ipfsHash, { path: ipfsPath.join("\n"), subtree: false });
      const resolved = await B.port.resolveCarry(ipfsHash);
      ok(resolved.entries.length === 1 && resolved.entries[0].kind === "ipfs", "ipfs fetch: carry normalized");
      ok(await urlRace(B.port, ipfsHash, ["ipfs"]), "ipfs fetch: ingested");
      ok(await B.blobs.has(ipfsHash), "ipfs fetch: blob present");
      B.port._needHashes.delete(ipfsHash);
      stubStore.delete("ipfs:" + fakeCid);
    }

    // 9g ipfs wrong bytes rejected
    {
      const wantHash = U.hex(await U.sha256(U.utf8("ipfs-want")));
      const fakeCid = fakeQm(wantHash);
      stubStore.set("ipfs:" + fakeCid, Buffer.from("wrong-bytes"));
      const ipfsPath = ["public", "ipfs-bad.bin"];
      const metaHash = await B.blobs.putJSON({
        size: U.utf8("ipfs-want").length,
        carry: [{ kind: "ipfs", ref: fakeCid }],
      });
      await B.ledger.claim(A.id, ipfsPath, wantHash, metaHash);
      B.port._needHashes.set(wantHash, { path: ipfsPath.join("\n"), subtree: false });
      const resolved = await B.port.resolveCarry(wantHash);
      ok(!(await urlRace(B.port, wantHash, ["ipfs"])), "ipfs reject: wrong bytes");
      ok(!(await B.blobs.has(wantHash)), "ipfs reject: blob absent");
      B.port._needHashes.delete(wantHash);
      stubStore.delete("ipfs:" + fakeCid);
    }

    // 9g ipfs SSRF guard — private reader gateway blocked at locate time
    {
      const badHash = U.hex(await U.sha256(U.utf8("ipfs-ssrf")));
      const metaHash = await B.blobs.putJSON({
        carry: [{ kind: "ipfs", ref: "QmBad" }],
      });
      await B.ledger.claim(A.id, ["public", "ipfs-ssrf.bin"], badHash, metaHash);
      B.port._needHashes.set(badHash, { path: "public\nipfs-ssrf.bin", subtree: false });
      ok((await B.port.resolveCarry(badHash)).entries.length === 1, "ipfs SSRF: bare CID normalizes");
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "ipfs", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: { gateway: "https://192.168.0.1" } },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: true, push: false, at: {} },
        ],
      }));
      ok(!(await urlRace(B.port, badHash, ["ipfs"])), "ipfs SSRF: private reader gateway refused");
      B.port._needHashes.delete(badHash);
      applyCarry(B, carryCfg);
    }

    // 9g ipfs gateway split — bare CID in claim, reader lane supplies gateway
    {
      const splitBytes = U.utf8("ipfs-lane-split");
      const splitHash = await A.blobs.put(splitBytes);
      const splitCid = fakeQm(splitHash);
      stubStore.set("ipfs:" + splitCid, Buffer.from(splitBytes));
      const splitMeta = await B.blobs.putJSON({
        size: splitBytes.length,
        carry: [{ kind: "ipfs", ref: splitCid }],
      });
      await B.ledger.claim(A.id, ["public", "ipfs-lane.bin"], splitHash, splitMeta);
      B.port._needHashes.set(splitHash, { path: "public\nipfs-lane.bin", subtree: false });
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "ipfs", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: true, push: false, at: {} },
        ],
      }));
      ok(!(await urlRace(B.port, splitHash, ["ipfs"])), "ipfs lane split: no reader gateway is unreachable");
      ok(!(await B.blobs.has(splitHash)), "ipfs lane split: blob absent without gateway");
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "ipfs", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: ipfsGw() },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: true, push: false, at: {} },
        ],
      }));
      ok(await urlRace(B.port, splitHash, ["ipfs"]), "ipfs lane split: reader gateway fetches bare CID");
      ok(await B.blobs.has(splitHash), "ipfs lane split: blob present with reader gateway");
      B.port._needHashes.delete(splitHash);
      stubStore.delete("ipfs:" + splitCid);
      applyCarry(B, carryCfg);
    }

    // 9g ipfs-pin push stub
    {
      const baseLanes = fetchOnlyLanes(stubPort);
      const pinCfg = {
        defaultExpiryMs: 0,
        maxConcurrent: 3,
        lanes: [
          {
            kind: "ipfs", on: true, upto: 0, timeoutMs: 30000, with: false, push: true,
            at: {
              base: `http://127.0.0.1:${stubPort}/ipfs-pin`,
              gateway: `https://${STUB_HOST}`,
            },
          },
          ...baseLanes,
        ],
      };
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(pinCfg));
      const body = U.utf8("ipfs-pin-body");
      const h = await A.blobs.put(body);
      const pushed = await LT.Carry.registry.pushAll(h, body);
      ok(pushed.length === 1 && pushed[0].kind === "ipfs" && pushed[0].ref, "ipfs push stub: returns cid carry entry");
      LT.Carry.setRegistry(new LT.Carry.CarryRegistry(carryCfg));
    }

    // 9g mixed pool: http + ipfs share maxConcurrent and lane try order
    {
      const mixBytes = U.utf8("mixed-pool");
      const mixHash = await A.blobs.put(mixBytes);
      const mixCid = fakeQm(mixHash);
      stubStore.set(mixHash, Buffer.from(mixBytes));
      stubStore.set("ipfs:" + mixCid, Buffer.from(mixBytes));
      const httpUrl = pubFetchUrl(mixHash);
      const metaHash = await B.blobs.putJSON({
        size: mixBytes.length,
        carry: [
          { kind: "ipfs", ref: mixCid },
          { kind: "http", ref: httpUrl, exp: U.now() + 99999 },
        ],
      });
      await B.ledger.claim(A.id, ["public", "mix.bin"], mixHash, metaHash);
      B.port._needHashes.set(mixHash, { path: "public\nmix.bin", subtree: false });
      applyCarry(B, Object.assign({}, carryCfg, {
        maxConcurrent: 1,
        lanes: [
          { kind: "ipfs", on: true, upto: 65536, timeoutMs: 4000, with: false, push: false, at: ipfsGw() },
          { kind: "http", on: true, upto: 65536, timeoutMs: 4000, with: true, push: true, at: httpAt(stubPort) },
          { kind: "ipfs", on: true, upto: 67108864, timeoutMs: 30000, with: false, push: false, at: ipfsGw() },
          { kind: "http", on: true, upto: 67108864, timeoutMs: 30000, with: true, push: true, at: httpAt(stubPort) },
          { kind: "ipfs", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: ipfsGw() },
          { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: true, push: true, at: httpAt(stubPort) },
          { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
        ],
      }));
      B.port._urlFetchActive = 0;
      let peak = 0;
      let mixActive = 0;
      const origFetch = globalThis.fetch;
      const mixUrl = (u) => String(u).includes(`/fetch/${mixHash}`) || String(u).includes(`/ipfs/${mixCid}`);
      globalThis.fetch = async (url, opts) => {
        if (mixUrl(url)) {
          mixActive++;
          peak = Math.max(peak, mixActive);
          try { return await origFetch(url, opts); }
          finally { mixActive--; }
        }
        return origFetch(url, opts);
      };
      ok(await B.port._planNeed(), "mixed pool: fetch succeeds");
      ok(peak <= 1, "mixed pool: maxConcurrent bounds http+ipfs together");
      ok(B.port._carryChosen.get(mixHash) === "ipfs", "mixed pool: lane order prefers ipfs first");
      B.port._needHashes.delete(mixHash);
      globalThis.fetch = origFetch;
      stubStore.delete("ipfs:" + mixCid);
      applyCarry(B, carryCfg);
    }

    // 9h size lanes, race abort, cancellation, maxConcurrent, drop, declared size, normLanes
    {
      applyCarry(B, carryCfg);
      ok(B.port._lanesFor(100)[0].upto === 65536, "size lanes: small payload reaches small-cap lanes first");
      ok(B.port._lanesFor(70000).some((l) => l.upto === 67108864 && l.kind === "http"),
        "size lanes: larger payload reaches medium-cap http lane");
      ok(B.port._lanesFor(null).every((l) => l.upto === 0), "size lanes: unsized payload only uses open lanes");

      const unsizedPath = ["public", "unsized.bin"];
      const unsizedBody = U.utf8("unsized-body");
      const unsizedHash = U.hex(await U.sha256(unsizedBody));
      stubStore.set(unsizedHash, Buffer.from(unsizedBody));
      const unsizedMeta = await A.blobs.putJSON({
        carry: [{ kind: "http", ref: pubFetchUrl(unsizedHash), exp: U.now() + 99999 }],
      });
      await A.ledger.claim(A.id, unsizedPath, unsizedHash, unsizedMeta);
      await mergeClaimToB(unsizedPath, A);
      B.port._needHashes.set(unsizedHash, { path: unsizedPath.join("\n"), subtree: false });
      ok((await B.port.resolveCarry(unsizedHash)).size == null, "unsized claim: meta has no size");
      ok(await urlRace(B.port, unsizedHash, ["http"]), "unsized claim: open lanes still reach http");
      B.port._needHashes.delete(unsizedHash);

      hangGetAborts = 0;
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "http", on: true, upto: 67108864, timeoutMs: 8000, with: false, push: true, at: httpAt(stubPort) },
          { kind: "http", on: true, upto: 67108864, timeoutMs: 8000, with: true, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: true, at: httpAt(stubPort) },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
        ],
      }));
      const racePath = ["public", "race.bin"];
      const raceBytes = U.utf8("race-winner");
      const raceHash = await A.blobs.put(raceBytes);
      stubStore.set(raceHash, Buffer.from(raceBytes));
      const raceMeta = await A.blobs.putJSON({
        size: raceBytes.length,
        carry: [
          { kind: "http", ref: pubHangUrl("slow"), exp: U.now() + 99999 },
          { kind: "http", ref: pubFetchUrl(raceHash), exp: U.now() + 99999 },
        ],
      });
      await A.ledger.claim(A.id, racePath, raceHash, raceMeta);
      await mergeClaimToB(racePath, A);
      B.port._needHashes.set(raceHash, { path: racePath.join("\n"), subtree: false });
      ok(await urlRace(B.port, raceHash, ["http"]), "race: fast entry wins over hanging first");
      ok(hangGetAborts >= 1, "race: slow attempt aborted");
      B.port._needHashes.delete(raceHash);

      const cancelPath = ["public", "cancel.bin"];
      const cancelBytes = U.utf8("cancel-once");
      const cancelHash = await A.blobs.put(cancelBytes);
      stubStore.set(cancelHash, Buffer.from(cancelBytes));
      const cancelMeta = await A.blobs.putJSON({
        size: cancelBytes.length,
        carry: [
          { kind: "http", ref: pubHangUrl("cancel-slow"), exp: U.now() + 99999 },
          { kind: "http", ref: pubFetchUrl(cancelHash), exp: U.now() + 99999 },
        ],
      });
      await A.ledger.claim(A.id, cancelPath, cancelHash, cancelMeta);
      await mergeClaimToB(cancelPath, A);
      B.port._needHashes.set(cancelHash, { path: cancelPath.join("\n"), subtree: false });
      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [
          { kind: "http", on: true, upto: 67108864, timeoutMs: 8000, with: false, push: true, at: httpAt(stubPort) },
          { kind: "http", on: true, upto: 67108864, timeoutMs: 8000, with: true, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: true, at: httpAt(stubPort) },
          { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
        ],
      }));
      const cancelBefore = hangGetAborts;
      ok(await urlRace(B.port, cancelHash, ["http"]), "cancellation: verified winner aborts siblings");
      ok(hangGetAborts > cancelBefore, "cancellation: losing attempt aborted");
      ok(await B.blobs.has(cancelHash), "cancellation: only winning bytes ingested");
      B.port._needHashes.delete(cancelHash);
      applyCarry(B, carryCfg);

      {
        const tmoPath = ["public", "tmo.bin"];
        const tmoBytes = U.utf8("tmo-winner");
        const tmoHash = await A.blobs.put(tmoBytes);
        stubStore.set(tmoHash, Buffer.from(tmoBytes));
        const tmoCid = fakeQm(tmoHash);
        const tmoMeta = await A.blobs.putJSON({
          size: tmoBytes.length,
          carry: [
            { kind: "ipfs", ref: tmoCid },
            { kind: "http", ref: pubFetchUrl(tmoHash), exp: U.now() + 99999 },
          ],
        });
        await A.ledger.claim(A.id, tmoPath, tmoHash, tmoMeta);
        await mergeClaimToB(tmoPath, A);
        B.port._needHashes.set(tmoHash, { path: tmoPath.join("\n"), subtree: false });
        applyCarry(B, Object.assign({}, carryCfg, {
          lanes: [
            { kind: "ipfs", on: true, upto: 67108864, timeoutMs: 400, with: false, push: false, at: ipfsGw() },
            { kind: "http", on: true, upto: 67108864, timeoutMs: 8000, with: true, push: true, at: httpAt(stubPort) },
            { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: true, at: httpAt(stubPort) },
            { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
            { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
            { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
          ],
        }));
        B.port._urlFetchActive = 0;
        let tmoPeak = 0;
        let tmoActive = 0;
        let ipfsHangMs = 0;
        const tmoFetch = globalThis.fetch;
        globalThis.fetch = async (url, opts) => {
          const s = String(url);
          if (s.includes(`/ipfs/${tmoCid}`)) {
            tmoActive++;
            tmoPeak = Math.max(tmoPeak, tmoActive);
            const hang0 = Date.now();
            try {
              return await new Promise((resolve, reject) => {
                const sig = opts && opts.signal;
                const abort = () => {
                  ipfsHangMs = Date.now() - hang0;
                  reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
                };
                if (sig) {
                  if (sig.aborted) { abort(); return; }
                  sig.addEventListener("abort", abort);
                }
              });
            } finally {
              tmoActive--;
            }
          }
          if (s.includes(`/fetch/${tmoHash}`)) {
            tmoActive++;
            tmoPeak = Math.max(tmoPeak, tmoActive);
            try { return await tmoFetch(url, opts); }
            finally { tmoActive--; }
          }
          return tmoFetch(url, opts);
        };
        const t0 = Date.now();
        ok(await urlRace(B.port, tmoHash, ["ipfs", "http"]), "lane batch: with-lanes race completes");
        ok(Date.now() - t0 < 3000, "lane batch: short lane timeoutMs bounds slow attempt");
        globalThis.fetch = tmoFetch;
        ok(tmoPeak >= 2, "lane batch: consecutive with lanes run concurrently");
        ok(ipfsHangMs < 2000, "lane batch: each attempt uses its lane timeoutMs");
        ok(await B.blobs.has(tmoHash), "lane batch: winning bytes ingested");
        B.port._needHashes.delete(tmoHash);
        applyCarry(B, carryCfg);
      }

      {
        const dupPath = ["public", "dup.bin"];
        const dupBytes = U.utf8("dup-kind-winner");
        const dupHash = await A.blobs.put(dupBytes);
        stubStore.set(dupHash, Buffer.from(dupBytes));
        const dupMeta = await A.blobs.putJSON({
          size: dupBytes.length,
          carry: [{ kind: "http", ref: pubFetchUrl(dupHash), exp: U.now() + 99999 }],
        });
        await A.ledger.claim(A.id, dupPath, dupHash, dupMeta);
        await mergeClaimToB(dupPath, A);
        B.port._needHashes.set(dupHash, { path: dupPath.join("\n"), subtree: false });
        applyCarry(B, Object.assign({}, carryCfg, {
          lanes: [
            { kind: "http", on: true, upto: 0, timeoutMs: 400, with: false, push: false, at: httpAt(stubPort) },
            { kind: "http", on: true, upto: 0, timeoutMs: 9000, with: true, push: false, at: httpAt(stubPort) },
            { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
            { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          ],
        }));
        B.port._urlFetchActive = 0;
        let dupAborted = false;
        const dupFetch = globalThis.fetch;
        globalThis.fetch = async (url, opts) => {
          if (!String(url).includes(`/fetch/${dupHash}`)) return dupFetch(url, opts);
          await new Promise((resolve, reject) => {
            const sig = opts && opts.signal;
            const t = setTimeout(resolve, 1200);
            const abort = () => {
              clearTimeout(t);
              dupAborted = true;
              reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
            };
            if (sig) {
              if (sig.aborted) { abort(); return; }
              sig.addEventListener("abort", abort);
            }
          });
          return dupFetch(url, opts);
        };
        const dupOk = await urlRace(B.port, dupHash, ["http"]);
        globalThis.fetch = dupFetch;
        ok(dupOk, "same kind twice in a batch keeps the longer patience, not the first listed");
        ok(!dupAborted, "the short lane does not cut the attempt its twin is still waiting on");
        ok(await B.blobs.has(dupHash), "same-kind batch: bytes ingested");
        B.port._needHashes.delete(dupHash);
        applyCarry(B, carryCfg);
      }

      applyCarry(B, Object.assign({}, carryCfg, { maxConcurrent: 1 }));
      const mcA = U.utf8("mc-a");
      const mcB = U.utf8("mc-b");
      const mcHashA = await A.blobs.put(mcA);
      const mcHashB = await A.blobs.put(mcB);
      stubStore.set(mcHashA, Buffer.from(mcA));
      stubStore.set(mcHashB, Buffer.from(mcB));
      const mcMetaA = await A.blobs.putJSON({
        size: mcA.length,
        carry: [{ kind: "http", ref: pubFetchUrl(mcHashA), exp: U.now() + 99999 }],
      });
      const mcMetaB = await A.blobs.putJSON({
        size: mcB.length,
        carry: [{ kind: "http", ref: pubFetchUrl(mcHashB), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, ["public", "mc-a.bin"], mcHashA, mcMetaA);
      await B.ledger.claim(A.id, ["public", "mc-b.bin"], mcHashB, mcMetaB);
      B.port._needHashes.set(mcHashA, { path: "public\nmc-a.bin", subtree: false });
      B.port._needHashes.set(mcHashB, { path: "public\nmc-b.bin", subtree: false });
      B.port._urlFetchActive = 0;
      let mcPeak = 0;
      let mcActive = 0;
      const mcFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        const s = String(url);
        if (s.includes(`/fetch/${mcHashA}`) || s.includes(`/fetch/${mcHashB}`)) {
          mcActive++;
          mcPeak = Math.max(mcPeak, mcActive);
          await U.sleep(40);
          try { return await mcFetch(url, opts); }
          finally { mcActive--; }
        }
        return mcFetch(url, opts);
      };
      await Promise.all([
        urlRace(B.port, mcHashA, ["http"]),
        urlRace(B.port, mcHashB, ["http"]),
      ]);
      ok(mcPeak <= 1, "maxConcurrent: bounds concurrent URL fetches across hashes");
      globalThis.fetch = mcFetch;
      B.port._needHashes.delete(mcHashA);
      B.port._needHashes.delete(mcHashB);

      applyCarry(B, Object.assign({}, carryCfg, {
        lanes: [{ kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} }],
      }));
      const dropPath = ["public", "drop.bin"];
      const dropBytes = U.utf8("drop-once");
      const dropHash = await A.blobs.put(dropBytes);
      stubStore.set(dropHash, Buffer.from(dropBytes));
      const missUrl = pubFetchUrl("missing-drop");
      const dropMeta = await A.blobs.putJSON({
        size: dropBytes.length,
        carry: [
          { kind: "http", ref: missUrl, exp: U.now() + 99999, once: true },
          { kind: "http", ref: pubFetchUrl(dropHash), exp: U.now() + 99999, once: true },
        ],
      });
      await A.ledger.claim(A.id, dropPath, dropHash, dropMeta);
      await mergeClaimToB(dropPath, A);
      B.port._needHashes.set(dropHash, { path: dropPath.join("\n"), subtree: false });
      B.port._carryRetired.delete(dropHash);
      let dropFetchUrls = [];
      const dropFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        const s = String(url);
        if (s.includes("missing-drop") || s.includes(`/fetch/${dropHash}`)) dropFetchUrls.push(s);
        return dropFetch(url, opts);
      };
      ok(!(await urlRace(B.port, dropHash, ["http"])), "once: first single-use attempt fails");
      ok(dropFetchUrls.length === 1 && dropFetchUrls[0].includes("missing-drop"), "once: at most one once entry per race");
      ok((B.port._carryRetired.get(dropHash) || new Set()).has(LT.Carry.entryId({ kind: "http", ref: missUrl })),
        "once: failed entry retired");
      dropFetchUrls = [];
      ok(await urlRace(B.port, dropHash, ["http"]), "once: second entry succeeds after first retired");
      ok(dropFetchUrls.length === 1 && dropFetchUrls[0].includes(`/fetch/${dropHash}`), "once: retired entry not retried");
      globalThis.fetch = dropFetch;
      B.port._needHashes.delete(dropHash);
      applyCarry(B, carryCfg);

      // entry race width follows lane `with`, not lane count
      {
        const widePath = ["public", "wide-race.bin"];
        const wideBytes = U.utf8("wide-race-winner");
        const wideHash = await A.blobs.put(wideBytes);
        stubStore.set(wideHash, Buffer.from(wideBytes));
        const wideMeta = await A.blobs.putJSON({
          size: wideBytes.length,
          carry: [
            { kind: "http", ref: pubHangUrl("wide-slow"), exp: U.now() + 99999 },
            { kind: "http", ref: pubFetchUrl(wideHash), exp: U.now() + 99999 },
          ],
        });
        await A.ledger.claim(A.id, widePath, wideHash, wideMeta);
        await mergeClaimToB(widePath, A);
        B.port._needHashes.set(wideHash, { path: widePath.join("\n"), subtree: false });
        applyCarry(B, Object.assign({}, carryCfg, {
          lanes: [
            { kind: "http", on: true, upto: 0, timeoutMs: 8000, with: false, push: false, at: {} },
            { kind: "http", on: true, upto: 0, timeoutMs: 8000, with: true, push: false, at: {} },
            { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
            { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
          ],
        }));
        B.port._urlFetchActive = 0;
        let widePeak = 0;
        let wideActive = 0;
        const wideFetch = globalThis.fetch;
        globalThis.fetch = async (url, opts) => {
          const s = String(url);
          if (s.includes("wide-slow") || s.includes(`/fetch/${wideHash}`)) {
            wideActive++;
            widePeak = Math.max(widePeak, wideActive);
          }
          try { return await wideFetch(url, opts); }
          finally {
            if (s.includes("wide-slow") || s.includes(`/fetch/${wideHash}`)) wideActive--;
          }
        };
        ok(await urlRace(B.port, wideHash, ["http"]), "with race-wide: fast entry wins");
        ok(widePeak >= 2, "with race-wide: eligible entries raced together");
        globalThis.fetch = wideFetch;
        B.port._needHashes.delete(wideHash);
      }

      {
        const walkPath = ["public", "walk-race.bin"];
        const walkBytes = U.utf8("walk-race");
        const walkHash = await A.blobs.put(walkBytes);
        stubStore.set(walkHash, Buffer.from(walkBytes));
        const walkMeta = await A.blobs.putJSON({
          size: walkBytes.length,
          carry: [
            { kind: "http", ref: pubFetchUrl("missing-walk"), exp: U.now() + 99999, once: true },
            { kind: "http", ref: pubFetchUrl(walkHash), exp: U.now() + 99999 },
          ],
        });
        await A.ledger.claim(A.id, walkPath, walkHash, walkMeta);
        await mergeClaimToB(walkPath, A);
        B.port._needHashes.set(walkHash, { path: walkPath.join("\n"), subtree: false });
        B.port._carryRetired.delete(walkHash);
        applyCarry(B, Object.assign({}, carryCfg, {
          lanes: [{ kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} }],
        }));
        let walkUrls = [];
        const walkFetch = globalThis.fetch;
        globalThis.fetch = async (url, opts) => {
          const s = String(url);
          if (s.includes("missing-walk") || s.includes(`/fetch/${walkHash}`)) walkUrls.push(s);
          return walkFetch(url, opts);
        };
        ok(!(await urlRace(B.port, walkHash, ["http"])), "with walk: first entry fails alone");
        ok(walkUrls.length === 1 && walkUrls[0].includes("missing-walk"), "with walk: only one entry tried per round");
        walkUrls = [];
        ok(await urlRace(B.port, walkHash, ["http"]), "with walk: second entry tried on next round");
        ok(walkUrls.length === 1 && walkUrls[0].includes(`/fetch/${walkHash}`), "with walk: winner on second round");
        globalThis.fetch = walkFetch;
        B.port._needHashes.delete(walkHash);
      }

      {
        const dupLanePath = ["public", "dup-lane-race.bin"];
        const dupLaneBytes = U.utf8("dup-lane");
        const dupLaneHash = await A.blobs.put(dupLaneBytes);
        stubStore.set(dupLaneHash, Buffer.from(dupLaneBytes));
        const dupLaneMeta = await A.blobs.putJSON({
          size: dupLaneBytes.length,
          carry: [
            { kind: "http", ref: pubFetchUrl("missing-duplane"), exp: U.now() + 99999, once: true },
            { kind: "http", ref: pubFetchUrl(dupLaneHash), exp: U.now() + 99999 },
          ],
        });
        await A.ledger.claim(A.id, dupLanePath, dupLaneHash, dupLaneMeta);
        await mergeClaimToB(dupLanePath, A);
        B.port._needHashes.set(dupLaneHash, { path: dupLanePath.join("\n"), subtree: false });
        B.port._carryRetired.delete(dupLaneHash);
        const oneLaneCfg = Object.assign({}, carryCfg, {
          lanes: [{ kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} }],
        });
        applyCarry(B, oneLaneCfg);
        let oneLaneUrls = [];
        const oneLaneFetch = globalThis.fetch;
        globalThis.fetch = async (url, opts) => {
          const s = String(url);
          if (s.includes("missing-duplane") || s.includes(`/fetch/${dupLaneHash}`)) oneLaneUrls.push(s);
          return oneLaneFetch(url, opts);
        };
        ok(!(await urlRace(B.port, dupLaneHash, ["http"])), "lane count: one lane walks first entry");
        ok(oneLaneUrls.length === 1, "lane count: one lane tries one entry");
        oneLaneUrls = [];
        B.port._carryRetired.delete(dupLaneHash);
        applyCarry(B, Object.assign({}, carryCfg, {
          lanes: [
            { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
            { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: {} },
          ],
        }));
        ok(!(await urlRace(B.port, dupLaneHash, ["http"])), "lane count: redundant lane still walks");
        ok(oneLaneUrls.length === 1, "lane count: adding redundant lane does not widen entry race");
        globalThis.fetch = oneLaneFetch;
        B.port._needHashes.delete(dupLaneHash);
        applyCarry(B, carryCfg);
      }

      const sizePath = ["public", "size-check.bin"];
      const sizeWant = U.hex(await U.sha256(U.utf8("size-check-want")));
      stubStore.set(sizeWant, Buffer.from("1234567890"));
      const sizeMeta = await B.blobs.putJSON({
        size: 5,
        carry: [{ kind: "http", ref: pubFetchUrl(sizeWant), exp: U.now() + 99999 }],
      });
      await B.ledger.claim(A.id, sizePath, sizeWant, sizeMeta);
      B.port._needHashes.set(sizeWant, { path: sizePath.join("\n"), subtree: false });
      ok(!(await urlRace(B.port, sizeWant, ["http"])), "declared size: wrong body length rejected");
      ok(!(await B.blobs.has(sizeWant)), "declared size: blob not stored");
      B.port._needHashes.delete(sizeWant);
      stubStore.delete(sizeWant);

      if (!LT.Kernel) {
        globalThis.localStorage = globalThis.localStorage || {
          _d: new Map(),
          getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
          setItem(k, v) { this._d.set(k, String(v)); },
          removeItem(k) { this._d.delete(k); },
        };
        for (const f of ["core/boot.js", "core/vault.js", "core/restore.js", "kernel.js"])
          (0, eval)(readFileSync(join(root, f), "utf8"));
      }
      const norm = LT.Kernel.prototype._normLanes.bind({ config: { carry: {} } });
      const peerOpen = () => [
        { kind: "rtc", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
        { kind: "station", on: true, upto: 0, timeoutMs: 60000, with: true, push: false, at: {} },
      ];
      ok(Array.isArray(norm(LT.CONFIG_DEFAULTS.carry.lanes)), "normLanes: default lanes valid");
      let err = "";
      try { norm([{ kind: "nope", on: true, upto: 0, timeoutMs: 4000, with: false, push: false, at: {} }, ...peerOpen()]); }
      catch (e) { err = e.message; }
      ok(err.includes("unknown carrier kind"), "normLanes: unknown kind rejected");
      err = "";
      try { norm([{ kind: "http", on: true, upto: -1, timeoutMs: 4000, with: false, push: false, at: {} }, ...peerOpen()]); }
      catch (e) { err = e.message; }
      ok(err.includes("upto must be"), "normLanes: negative upto rejected");
      err = "";
      try { norm([{ kind: "http", on: true, upto: 65536, timeoutMs: 100, with: false, push: false, at: {} }, ...peerOpen()]); }
      catch (e) { err = e.message; }
      ok(err.includes("timeoutMs must be"), "normLanes: short timeout rejected");
      err = "";
      try { norm([{ kind: "http", on: true, upto: 65536, timeoutMs: 4000, with: false, push: false, at: {} }]); }
      catch (e) { err = e.message; }
      ok(err.includes("upto 0"), "normLanes: no open lane rejected");
      err = "";
      try { norm([{ kind: "http", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: {} }]); }
      catch (e) { err = e.message; }
      ok(err.includes("peer lane"), "normLanes: no peer lane at upto 0 rejected");
    }

    // 9e sealed carry — fan-roster E tag: ciphertext on stub, key P2P-only
    {
      const fanPath = ["public", "fans", "clip.bin"];
      const Star = await mkNode(["s9", "s9", "s9"], "s9star@x");
      const Fan = await mkNode(["s9", "s9", "f9"], "s9fan@x");
      const Outsider = await mkNode(["s9", "s9", "o9"], "s9out@x");
      applyCarry(Star, carryCfg);
      applyCarry(Fan, carryCfg);
      applyCarry(Outsider, carryCfg);
      await Star.trust.writePolicyDoc({ public: ["E:0:D:O:everyone"], contact: ["E:0:D:O:friend"] });
      await Star.trust.setPathTags(["public", "fans"], ["E:0:D:O:fans"]);
      await Fan.trust.writePolicyDoc({ public: ["E:0:L:O:everyone"], contact: ["E:0:D:O:friend"] });
      await Fan.trust.setPathTags(["public", "fans"], ["E:0:L:O:fans"]);
      await Outsider.trust.writePolicyDoc({ public: ["E:0:L:O:everyone"], contact: ["E:0:D:O:friend"] });
      await Outsider.trust.setPathTags(["public", "fans"], ["E:0:L:O:fans"]);
      await Star.trust.tagUser("fans", Fan.id.pubHex, { traceid: Fan.id.traceid });
      await Fan.trust.tagUser("friend", Star.id.pubHex, { traceid: Star.id.traceid });
      await Star.trust.tagUser("friend", Outsider.id.pubHex, { traceid: Outsider.id.traceid });
      await Outsider.trust.tagUser("friend", Star.id.pubHex, { traceid: Star.id.traceid });
      link(Star, Fan);
      link(Star, Outsider);
      await Fan.port._applyPeerPolicy({ pub: Star.id.pubHex }, await Star.trust.policyFor(Fan.id.pubHex, { dwellMs: 3000 }));
      await Star.port._applyPeerPolicy({ pub: Fan.id.pubHex }, await Fan.trust.policyFor(Star.id.pubHex, { dwellMs: 3000 }));
      await Outsider.port._applyPeerPolicy({ pub: Star.id.pubHex }, await Star.trust.policyFor(Outsider.id.pubHex, { dwellMs: 3000 }));
      await Star.port._applyPeerPolicy({ pub: Outsider.id.pubHex }, await Outsider.trust.policyFor(Star.id.pubHex, { dwellMs: 3000 }));
      await Fan.port.noticePeer(Star.id.pubHex);
      await Star.port.noticePeer(Fan.id.pubHex);
      await Outsider.port.noticePeer(Star.id.pubHex);
      await Star.port.noticePeer(Outsider.id.pubHex);

      ok((await LT.Carry.carryGate(Star.trust, fanPath, Star.id.pubHex)) === "sealed", "carryGate: named E/S tag → sealed");
      ok((await LT.Carry.carryGate(Star.trust, ["public", "clip.bin"], Star.id.pubHex)) === "plaintext", "carryGate: everyone → plaintext");
      ok((await LT.Carry.carryGate(Star.trust, ["home", "secret.bin"], Star.id.pubHex)) == null, "carryGate: friend path → never");
      ok(LT.Carry.isCarryExcludedPath(LT.Seal.keyPath(fanPath, "a".repeat(64))), "key path carry-excluded (.keys)");

      const plainMarker = "FAN-ONLY-PLAINTEXT-MARKER-9e";
      const payload = U.utf8(plainMarker);
      stubStore.clear();
      await Star.db.write(fanPath, payload);
      let sealedClaim;
      for (let i = 0; i < 30; i++) {
        await U.sleep(50);
        const tries = await Star.ledger.at(fanPath);
        sealedClaim = tries.filter((c) => c.pub === Star.id.pubHex).sort((a, b) => b.ts - a.ts)[0];
        const m = sealedClaim?.meta ? await Star.blobs.getJSON(sealedClaim.meta) : null;
        if (m?.carry?.length && m.sealed) break;
      }
      ok(sealedClaim && sealedClaim.meta, "sealed publish: claim carries meta");
      const sMeta = await Star.blobs.getJSON(sealedClaim.meta);
      ok(sMeta && sMeta.sealed && sMeta.cipherHash && sMeta.iv && sMeta.contentHash === sealedClaim.hash,
        "sealed publish: meta sealed+cipherHash+iv, claim.hash stays plaintext");
      ok(!("keyRaw" in sMeta) && !("key" in sMeta), "sealed publish: meta never carries keyRaw");
      const stubBody = stubStore.get(sMeta.cipherHash);
      ok(stubBody && !stubBody.includes(plainMarker), "sealed publish: stub holds ciphertext only (no plaintext substring)");
      ok(stubStore.get(sealedClaim.hash) == null, "sealed publish: stub keyed by cipherHash not plaintext hash");

      const keyPath = LT.Seal.keyPath(fanPath, sealedClaim.hash);
      const keyClaim = await Star.db.claimOf(keyPath, Star.id.pubHex);
      ok(keyClaim && keyClaim.hash, "sealed publish: key blob written at .keys path");
      const keyMeta = keyClaim.meta ? await Star.blobs.getJSON(keyClaim.meta) : null;
      ok(!keyMeta || !keyMeta.carry || !keyMeta.carry.length, "sealed publish: key path never gains carry[]");

      await Fan.ledger.claim(Star.id, fanPath, sealedClaim.hash, sealedClaim.meta);
      await Fan.blobs.put(await Star.blobs.get(sealedClaim.meta));
      await Fan.ledger.claim(Star.id, keyPath, keyClaim.hash, keyClaim.meta || "");
      await Outsider.ledger.claim(Star.id, fanPath, sealedClaim.hash, sealedClaim.meta);
      await Outsider.blobs.put(await Star.blobs.get(sealedClaim.meta));
      await Star.blobs.del(sealedClaim.hash);
      Outsider.p2p.deny([Star.id.pubHex]);
      ok(await Fan.blobs.has(sealedClaim.meta), "sealed fan: meta local after meet");
      const fanKeyVerdict = await Fan.db.claimOf(keyPath, Star.id.pubHex);
      ok(fanKeyVerdict && fanKeyVerdict.hash, "sealed fan: key claim gossiped");
      ok(!(await Fan.blobs.has(sealedClaim.hash)), "sealed fan: lacks plaintext before need");
      await Fan.blobs.put(await Star.blobs.get(fanKeyVerdict.hash));
      ok(await Fan.blobs.has(fanKeyVerdict.hash), "sealed fan (roster): key blob via P2P lane");
      await Fan.port.need(fanPath);
      for (let i = 0; i < 15; i++) {
        if (await Fan.blobs.has(sealedClaim.hash)) break;
        await urlRace(Fan.port, sealedClaim.hash, ["http"]).catch(() => null);
        await Fan.port._tryUnsealPending(sealedClaim.hash).catch(() => null);
        await U.sleep(80);
      }
      ok(await Fan.blobs.has(sealedClaim.hash), "sealed fan (roster): plaintext verified & stored");
      ok(U.text(await Fan.blobs.get(sealedClaim.hash)) === plainMarker, "sealed fan (roster): plaintext matches");
      ok(Fan.port._carryChosen.get(sealedClaim.hash) === "http", "sealed fan (roster): http route used");

      await Outsider.port.need(fanPath);
      ok(!(await Outsider.blobs.has(sealedClaim.hash)), "sealed non-member: no plaintext without key");
      ok(!(await Star.trust.peerInTag("fans", Outsider.id.pubHex)), "sealed non-member: outsider not in fans roster");

      const wrongFan = await mkNode(["s9", "s9", "w9"], "s9wrg@x");
      applyCarry(wrongFan, carryCfg);
      await wrongFan.trust.writePolicyDoc({ public: ["E:0:L:O:everyone"], contact: ["E:0:D:O:friend"] });
      await wrongFan.trust.setPathTags(["public", "fans"], ["E:0:L:O:fans"]);
      await Star.trust.tagUser("fans", wrongFan.id.pubHex, { traceid: wrongFan.id.traceid });
      await wrongFan.trust.tagUser("friend", Star.id.pubHex, { traceid: Star.id.traceid });
      link(wrongFan, Star);
      await wrongFan.port._applyPeerPolicy({ pub: Star.id.pubHex }, await Star.trust.policyFor(wrongFan.id.pubHex, { dwellMs: 3000 }));
      await Star.port._applyPeerPolicy({ pub: wrongFan.id.pubHex }, await wrongFan.trust.policyFor(Star.id.pubHex, { dwellMs: 3000 }));
      await wrongFan.port._runVisit({ pub: Star.id.pubHex, sid: "sw" }, null, 0);
      await U.sleep(300);
      wrongFan.p2p.deny([Star.id.pubHex]);
      await wrongFan.db.write(keyPath, crypto.getRandomValues(new Uint8Array(32)));
      wrongFan.port._sealedPending.set(sealedClaim.hash, {
        cipher: stubBody,
        iv: U.unhex(sMeta.iv),
        contentHash: sealedClaim.hash,
      });
      wrongFan.port._needHashes.set(sealedClaim.hash, { path: fanPath.join("\n"), subtree: false });
      ok(!(await wrongFan.port._tryUnsealPending(sealedClaim.hash)), "sealed wrong key: unseal fails cleanly");
      ok(!(await wrongFan.blobs.has(sealedClaim.hash)), "sealed wrong key: no plaintext stored");

      const revertFan = await mkNode(["s9", "s9", "r9"], "s9rev@x");
      applyCarry(revertFan, carryCfg);
      await revertFan.trust.writePolicyDoc({ public: ["E:0:L:O:everyone"] });
      await revertFan.trust.setPathTags(["public", "fans"], ["E:0:L:O:fans"]);
      await Star.trust.tagUser("fans", revertFan.id.pubHex, { traceid: revertFan.id.traceid });
      await revertFan.trust.tagUser("friend", Star.id.pubHex, { traceid: Star.id.traceid });
      const badMetaHash = await revertFan.blobs.putJSON(Object.assign({}, sMeta, { sealed: false }));
      await revertFan.ledger.claim(Star.id, fanPath, sealedClaim.hash, badMetaHash);
      revertFan.port._needHashes.set(sealedClaim.hash, { path: fanPath.join("\n"), subtree: false });
      const revOk = await urlRace(revertFan.port, sealedClaim.hash, ["http"]);
      ok(!revOk && !(await revertFan.blobs.has(sealedClaim.hash)), "revert-proof: unsealed meta + plaintext stub does not ingest");
      revertFan.port._needHashes.delete(sealedClaim.hash);
      stubStore.delete(sealedClaim.hash);
    }

    // 9e friend path still never publishes carry
    {
      const frPath = ["home", "friend-only.bin"];
      const FA = await mkNode(["f9", "f9", "f9"], "f9a@x");
      applyCarry(FA, carryCfg);
      await FA.trust.setPathTags(["home"], ["E:0:D:O:friend"]);
      const before = (await FA.ledger.at(frPath)).filter((c) => c.pub === FA.id.pubHex).length;
      await FA.db.write(frPath, U.utf8("friend-never-mirror"));
      await U.sleep(80);
      const after = (await FA.ledger.at(frPath)).filter((c) => c.pub === FA.id.pubHex);
      ok(!(await LT.Carry.carryGate(FA.trust, frPath, FA.id.pubHex)), "friend path: carryGate never");
      const m = after[0]?.meta ? await FA.blobs.getJSON(after[0].meta) : null;
      ok(!m || !m.carry || !m.carry.length, "friend path: no carry[] after write");
      ok(after.length === before + 1, "friend path: single claim only");
    }

    globalThis.fetch = prevFetch;
    stub.close();
    LT.Carry.setRegistry(null);
    ok(LT.Carry.mayFetchUrl("https://127.0.0.1/x") === false, "SSRF: bare 127.0.0.1 blocked");
    ok(LT.Carry.mayFetchUrl("https://gateway.example.com/x") === true,
      "mayFetchUrl accepts public host even when another lane names a different gateway");
    ok(LT.Carry.mayFetchUrl("https://ipfs.io/ipfs/QmX") === true,
      "mayFetchUrl accepts unrelated public gateway host");
    ok(LT.Carry.mayFetchUrl("https://[::1]/x") === false, "SSRF: bracketed ::1 blocked");
    ok(LT.Carry.mayFetchUrl("https://[fe80::1]/x") === false, "SSRF: bracketed fe80 blocked");
    ok(LT.Carry.mayFetchUrl("https://[fc00::1]/x") === false, "SSRF: bracketed fc00 blocked");
  }

  {
    // Per-lane backoff: 5s → 10s → 20s; success resets; stood-down lane skipped in ladder.
    const A = await mkNode(["lb", "lb", "lb"], "lb@x");
    const B = await mkNode(["lc", "lc", "lc"], "lc@x");
    const stubStore = new Map();
    let stubPort = 0;
    let stubGets = 0;
    const stub = createServer((req, res) => {
      if (req.method === "GET" && req.url && req.url.startsWith("/fetch/")) {
        const hash = decodeURIComponent(req.url.slice(7));
        const body = stubStore.get(hash);
        if (!body) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(body);
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    stubPort = stub.address().port;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = new URL(String(url));
      if (u.hostname === STUB_HOST && u.pathname.startsWith("/fetch/")) {
        stubGets++;
        const hash = decodeURIComponent(u.pathname.slice("/fetch/".length));
        const bytes = stubStore.get(hash);
        if (!bytes) return new Response(null, { status: 404 });
        return new Response(bytes, { status: 200 });
      }
      return prevFetch(url, opts);
    };
    const downLane = { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: { base: "https://down.example.invalid" } };
    const upLane = { kind: "http", on: true, upto: 0, timeoutMs: 5000, with: false, push: false, at: { base: "https://up.example.invalid" } };
    const peerOpen = () => [
      { kind: "rtc", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
      { kind: "station", on: true, upto: 0, timeoutMs: 600000, with: true, push: false, at: {} },
    ];
    const backoffCfg = {
      maxConcurrent: 3,
      lanes: [downLane, upLane, ...peerOpen()],
    };
    applyCarry(B, backoffCfg);
    const laneKey = LT.Carry.laneKey(downLane);
    let now = 1_000_000;
    const origNow = U.now;
    U.now = () => now;
    try {
      LT.Carry.laneFail(downLane);
      let st = LT.Carry._laneStanddown.get(laneKey);
      ok(st.fails === 1 && st.until === now + 5000, "lane backoff: first fail stands down 5s");
      LT.Carry.laneFail(downLane);
      st = LT.Carry._laneStanddown.get(laneKey);
      ok(st.fails === 2 && st.until === now + 10000, "lane backoff: second fail doubles to 10s");
      LT.Carry.laneFail(downLane);
      st = LT.Carry._laneStanddown.get(laneKey);
      ok(st.fails === 3 && st.until === now + 20000, "lane backoff: third fail doubles to 20s");
      now = st.until - 1;
      ok(LT.Carry.laneIsDown(downLane), "lane backoff: still down before until");
      LT.Carry.laneSuccess(downLane);
      ok(!LT.Carry._laneStanddown.has(laneKey), "lane backoff: success clears standdown");
      LT.Carry.laneFail(downLane);
      st = LT.Carry._laneStanddown.get(laneKey);
      ok(st.fails === 1 && st.until === now + 5000, "lane backoff: fail counter resets after success");

      LT.Carry._laneStanddown.set(laneKey, { fails: 2, until: now + 60000 });
      ok(!B.port._lanesFor(null).some((l) => B.port._laneKey(l) === laneKey),
        "lane backoff: stood-down lane skipped by planner ladder");
      const skipBytes = U.utf8("skip-standdown");
      const skipHash = await A.blobs.put(skipBytes);
      stubStore.set(skipHash, Buffer.from(skipBytes));
      const skipMeta = await B.blobs.putJSON({
        size: skipBytes.length,
        carry: [{ kind: "http", ref: pubFetchUrl(skipHash), exp: now + 99999 }],
      });
      await B.ledger.claim(A.id, ["public", "skip.bin"], skipHash, skipMeta);
      B.port._needHashes.set(skipHash, { path: "public\nskip.bin", subtree: false });
      stubGets = 0;
      ok(await urlRace(B.port, skipHash, ["http"]), "lane backoff: next live http lane still runs");
      ok(await B.blobs.has(skipHash), "lane backoff: blob fetched via alternate lane");
      ok(stubGets >= 1, "lane backoff: fetch happened while first lane stood down");
      B.port._needHashes.delete(skipHash);
    } finally {
      U.now = origNow;
      LT.Carry._laneStanddown.delete(laneKey);
      globalThis.fetch = prevFetch;
      stub.close();
    }
  }

  {
    // noteNeed must await noticePeer — otherwise covenant jobs race _planNeed and want sees empty coverJobs.
    const sink = await mkNode(["nh", "nh", "nh"], "nh@x");
    const mid = await mkNode(["nm", "nm", "nm"], "nm@x");
    link(sink, mid);
    await sink.trust.tagUser("friend", mid.id.pubHex, { traceid: mid.id.traceid });
    await mid.trust.tagUser("friend", sink.id.pubHex, { traceid: sink.id.traceid });
    await sink.trust.setPathTags(["book"], ["E:1:D:O:friend"]);
    await mid.trust.setPathTags(["book"], ["E:1:D:O:friend"]);
    await sink.port._applyPeerPolicy({ pub: mid.id.pubHex }, await mid.trust.policyFor(sink.id.pubHex, { dwellMs: 3000 }));
    await mid.port._applyPeerPolicy({ pub: sink.id.pubHex }, await sink.trust.policyFor(mid.id.pubHex, { dwellMs: 3000 }));
    await mid.port.noticePeer(sink.id.pubHex);
    const path = ["book", "need.bin"];
    const hash = "b".repeat(64);
    await mid.ledger.claim(mid.id, path, hash, "", U.now());
    const realNotice = sink.port.noticePeer.bind(sink.port);
    let noticeDone = false;
    sink.port.noticePeer = async (pub) => {
      await U.sleep(30);
      const r = await realNotice(pub);
      noticeDone = true;
      return r;
    };
    await sink.port.noteNeed(hash, path, mid.id.pubHex);
    ok(noticeDone, "noteNeed awaits noticePeer (not fire-and-forget)");
    ok([...sink.port._jobs.values()].some((j) => j.peer === mid.id.pubHex && j.canReq && j.path === "book"),
      "noteNeed awaits noticePeer: sink pull covenant exists before need planning");
    ok([...mid.port._jobs.values()].some((j) => j.peer === sink.id.pubHex && j.canSup && j.path === "book"),
      "noteNeed holder note: mid supply covenant ready for first want round");
  }

  {
    // MI workspaces: profile friend-sync must not reach activity/<me>/mi — cut blocks supplier and voter.
    const A = await mkNode(["ia", "ia", "ia"], "ia@x");
    const B = await mkNode(["ib", "ib", "ib"], "ib@x");
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    await A.trust.setPathTags(["profile"], ["E:0:D:O:friend"]);
    await B.trust.setPathTags(["profile"], ["E:0:D:O:friend"]);
    const intelRoot = LT.miRoot(A.trust.activityHome());
    const intelPath = [...intelRoot, "mi2", "report.json"];
    // Nothing is written here on purpose: the cut has to be the standing default, not a
    // line someone remembered to add. Writing one first would only prove cuts cut.
    ok(!Object.prototype.hasOwnProperty.call(await A.trust.readPolicyDoc(), intelRoot.join("\n")),
      "intel cut is not carried by the policy doc");
    const scope = await A.trust.pathTagsFor(intelRoot);
    ok(scope && scope.cut, "MI intel root is a cut under activity");
    // An identity that predates the cut has a policy doc holding only the old defaults;
    // it must land in the same place, or every existing install leaks.
    const older = await A.trust.readPolicyDoc();
    delete older[intelRoot.join("\n")];
    await A.trust.writePolicyDoc(older);
    ok((await A.trust.pathTagsFor(intelPath)).cut, "intel stays cut for a pre-existing policy doc");
    await A.db.writeJSON(intelPath, { target: "outsider", ts: U.now(), findings: "secret" });
    const sup = await A.trust.accessAt(intelPath, B.id.pubHex, { dir: "sup", jobRoot: "activity", peerMode: "E" });
    ok(!sup.ok && sup.reason === "cut", "friend-tagged peer cannot supply intel");
    const req = await A.trust.accessAt(intelPath, B.id.pubHex, { dir: "req", jobRoot: "activity", peerMode: "E" });
    ok(!req.ok && req.reason === "cut", "friend-tagged peer cannot request intel");
    const voters = await A.trust.votersFor(intelPath);
    ok(voters.voters.size === 1 && voters.voters.has(A.id.pubHex), "intel voters are owner-only");
    ok(!voters.voters.has(B.id.pubHex), "friend is not an intel voter");
    const jobs = A.trust.consensusJobs(
      await A.trust.policyFor(B.id.pubHex, { dwellMs: 3000 }),
      await B.trust.policyFor(A.id.pubHex, { dwellMs: 3000 })
    );
    ok(!jobs.some((j) => j.path.startsWith(intelRoot.join("\n"))), "intel cut keeps path out of sync jobs");
    // Private by default is a starting position, not a lock — the owner can still open it.
    await A.trust.setPathTags(intelRoot, ["E:0:D:O:friend"]);
    ok(!(await A.trust.pathTagsFor(intelRoot)).cut, "owner can widen intel by hand");
    await A.trust.clearPathTags(intelRoot);
    ok((await A.trust.pathTagsFor(intelRoot)).cut, "clearing that law returns intel to cut");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });