// node test/carry-multi.mjs — multi-signer carry[] merge, lane fallback, hash reject, hang, cap, size |0, unknown kind, demand vs prefetch.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js",
  "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "net/greet.js", "net/p2p.js", "net/port.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const notes = [];
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };
const note = (s) => { notes.push(s); console.log("NOTE:", s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(20); }
  return false;
};

const STUB = "carry.lab.invalid";
const GW = "https://" + STUB;
const FB = "https://firebasestorage.googleapis.com/v0/b/lab/o/blob";
const CDN = "https://cdn.example.org/blob";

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

async function mkNode(seed, opts = {}) {
  const id = await LT.deriveIdentity([seed, seed, seed], seed + "@x");
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }), { rateLimit: { windowMs: 2000, max: 500 } });
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const byPub = new Map();
  const k = {
    id, ledger, blobs, trust, db, frames: new Frames(),
    config: Object.assign({
      dwellMs: 4000, portThreads: 1, portSendThreads: "auto", freqGraceMs: 5000, needParallel: 1,
      carry: carryCfg(opts),
    }, opts.config),
    p2p: {
      byPub, _denyDirect: new Set(),
      listPresence() { return [...byPub.values()].map((p) => ({ sid: p.sid, pub: p.pub, traceid: p.traceid })); },
      reachOf(pub) { return byPub.get(pub)?.authed ? "nat" : "offline"; },
    },
  };
  k.local = await LT.Local.open("lt-local-cm-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  return k;
}

function carryCfg(opts = {}) {
  const tmo = opts.timeoutMs || 4000;
  const withUrl = opts.withUrl !== false;
  return {
    defaultExpiryMs: 3600000,
    maxConcurrent: opts.maxConcurrent || 3,
    gateways: [GW],
    route: { prefer: "auto", largeBytes: 1 << 20 },
    lanes: [
      { kind: "rtc", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
      { kind: "station", on: true, upto: 0, timeoutMs: 60000, with: true, push: false, at: {} },
      { kind: "ipfs", on: true, upto: 67108864, timeoutMs: tmo, with: withUrl, push: false, at: { gateway: GW, gateways: [GW] } },
      { kind: "http", on: true, upto: 0, timeoutMs: tmo, with: withUrl, push: false, at: {} },
    ],
  };
}

function link(a, b) {
  const peerB = {
    sid: "b", pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(header, payload) { setTimeout(() => b.frames.dispatch(peerA, header, payload), 0); return true; },
  };
  const peerA = {
    sid: "a", pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(header, payload) { setTimeout(() => a.frames.dispatch(peerB, header, payload), 0); return true; },
  };
  a.p2p.byPub.set(b.id.pubHex, peerB);
  b.p2p.byPub.set(a.id.pubHex, peerA);
  return { peerA, peerB };
}

async function friends(a, b, paths) {
  await a.trust.tagUser("friend", b.id.pubHex, { traceid: b.id.traceid });
  await b.trust.tagUser("friend", a.id.pubHex, { traceid: a.id.traceid });
  for (const p of paths) {
    await a.trust.setPathTags([p], ["E:0:L:O:friend"]);
    await b.trust.setPathTags([p], ["E:0:L:O:friend"]);
  }
}

async function mergeClaims(from, to, path) {
  for (const c of await from.ledger.at(path)) {
    await to.ledger.merge(Object.assign({ path: path.join("\n") }, c));
    if (c.meta) {
      const mb = await from.blobs.get(c.meta);
      if (mb) await to.blobs.put(mb);
    }
  }
}

function ipfsUrl(cid) {
  return GW + "/ipfs/" + cid + "?format=raw";
}

async function main() {
  const R = await mkNode("recv");
  const S1 = await mkNode("sig1");
  const S2 = await mkNode("sig2");
  const S3 = await mkNode("sig3");
  const SP = await mkNode("spam");

  const seen = [];
  const hang = new Set();
  const statusOf = new Map();
  const bodyOf = new Map();
  const delayOf = new Map();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    seen.push(u);
    if (opts && opts.signal && opts.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const wait = delayOf.get(u) || 0;
    if (hang.has(u) || hang.has("*")) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 60000);
        if (opts && opts.signal) opts.signal.addEventListener("abort", () => { clearTimeout(t); reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
      });
    } else if (wait) await sleep(wait);
    const st = statusOf.get(u);
    if (st) return new Response("no", { status: st });
    if (bodyOf.has(u)) return new Response(bodyOf.get(u), { status: 200 });
    if (u.startsWith(GW + "/ipfs/")) {
      const cid = u.slice((GW + "/ipfs/").length).split("?")[0];
      for (const [h, bytes] of bodyOf) {
        if (LT.Carry.cidOf(h) === cid) return new Response(bytes, { status: 200 });
      }
    }
    return new Response(null, { status: 404 });
  };

  const resetNet = () => {
    seen.length = 0;
    hang.clear();
    statusOf.clear();
    delayOf.clear();
    LT.Carry.laneStanddownReset();
    R.port._carryRetired.clear();
    R.port._urlFetchActive = 0;
  };

  async function plant(path, bytes, signers) {
    const hash = U.hex(await U.sha256(bytes));
    bodyOf.set(hash, bytes);
    for (const s of signers) {
      const meta = { size: bytes.length, carry: s.carry };
      const mh = await s.node.blobs.putJSON(meta);
      await s.node.ledger.claim(s.node.id, path, hash, mh);
      await mergeClaims(s.node, R, path);
    }
    R.port._hashPaths.set(hash, path.join("\n"));
    R.port._registerNeedHash(hash, path.join("\n"));
    return hash;
  }

  // ---- (1) three signers, three kinds of source, all used --------------------------------
  {
    resetNet();
    const path = ["public", "multi.bin"];
    const bytes = U.utf8("multi-source-body");
    const hash = U.hex(await U.sha256(bytes));
    const cid = LT.Carry.cidOf(hash);
    statusOf.set(FB, 503);
    const h = await plant(path, bytes, [
      { node: S1, carry: [{ kind: "http", ref: FB }] },
      { node: S2, carry: [{ kind: "ipfs", ref: cid }] },
      { node: S3, carry: [{ kind: "http", ref: CDN }] },
    ]);
    const resolved = await R.port.resolveCarry(h);
    const kinds = resolved.entries.map((e) => e.kind + ":" + e.ref);
    ok(resolved.entries.length === 3, "(1) resolveCarry keeps all three sources from three signers");
    ok(kinds.some((k) => k.startsWith("http:" + FB)) && kinds.some((k) => k.startsWith("ipfs:")) && kinds.some((k) => k.includes(CDN)),
      "(1) https firebase-like, ipfs, and second https all present");
    bodyOf.set(CDN, bytes);
    bodyOf.set(ipfsUrl(cid), bytes);
    const t0 = Date.now();
    const planned = await R.port._planNeed();
    const dt = Date.now() - t0;
    const landed = await R.blobs.has(h);
    ok(planned && landed, "(1) body lands when the three sources are merged");
    const hitFb = seen.some((u) => u.startsWith(FB));
    const hitIpfs = seen.some((u) => u.includes("/ipfs/" + cid));
    const hitCdn = seen.some((u) => u.startsWith(CDN));
    ok(hitFb && hitIpfs && hitCdn, "(1) all three sources were fetched (race or fallback)");
    if (!(hitFb && hitIpfs && hitCdn)) {
      note("(1) fetches=" + JSON.stringify(seen) + " dt=" + dt + " — _planUrlRace with:false walks one entry; with:true races. net/port.js:1718-1730, sys/paths.js:312-315");
    }
    R.port._dropNeedHash(h);
  }

  // ---- (2) 429 / 403 / 5xx: switch quickly and back the host off -------------------------
  for (const st of [429, 403, 503]) {
    resetNet();
    const path = ["public", "quota-" + st + ".bin"];
    const bytes = U.utf8("quota-body-" + st);
    const hash = U.hex(await U.sha256(bytes));
    const cid = LT.Carry.cidOf(hash);
    statusOf.set(FB, st);
    bodyOf.set(ipfsUrl(cid), bytes);
    const h = await plant(path, bytes, [
      { node: S1, carry: [{ kind: "http", ref: FB }] },
      { node: S2, carry: [{ kind: "ipfs", ref: cid }] },
    ]);
    const t0 = Date.now();
    let landed = false;
    for (let i = 0; i < 4 && !landed; i++) {
      await R.port._planNeed();
      landed = await R.blobs.has(h);
    }
    const dt = Date.now() - t0;
    ok(landed, "(2) " + st + ": another source still delivers");
    ok(dt < 2500, "(2) " + st + ": switch is quick (" + dt + " ms)");
    const httpLane = R.config.carry.lanes.find((l) => l.kind === "http");
    const down = LT.Carry.laneIsDown(httpLane);
    ok(down, "(2) " + st + ": failing host/lane is backed off");
    if (!down) {
      note("(2) " + st + ": lane not down after fail. laneFail core/carry.js:313-319; _laneFail net/port.js:1661; laneSuccess on the same lane clears standdown core/carry.js:322-323.");
    } else {
      note("(2) " + st + ": backoff is lane-wide (kind|at), not per host. core/carry.js:303-319.");
    }
    // After backoff, a later plan must not keep hitting the quota host, and the good host should still work if the lane is not globally down.
    seen.length = 0;
    if (!landed) {
      LT.Carry.laneStanddownReset();
      await R.port._planNeed();
    }
    R.port._dropNeedHash(h);
    try { await R.blobs.del(h); } catch {}
  }

  // After 429 on FB, is the http lane down so CDN is also skipped on a fresh hash?
  {
    resetNet();
    const pathA = ["public", "host-a.bin"];
    const bytesA = U.utf8("host-a");
    statusOf.set(FB, 429);
    const hA = await plant(pathA, bytesA, [{ node: S1, carry: [{ kind: "http", ref: FB }] }]);
    await R.port._planNeed();
    const httpLane = R.config.carry.lanes.find((l) => l.kind === "http");
    const down = LT.Carry.laneIsDown(httpLane);
    const pathB = ["public", "host-b.bin"];
    const bytesB = U.utf8("host-b");
    bodyOf.set(CDN, bytesB);
    const hB = await plant(pathB, bytesB, [{ node: S3, carry: [{ kind: "http", ref: CDN }] }]);
    seen.length = 0;
    await R.port._planNeed();
    const cdnHit = seen.some((u) => u.startsWith(CDN));
    const landedB = await R.blobs.has(hB);
    ok(!down || cdnHit, "(2) backing off one https host does not silence a different https host");
    if (down && !cdnHit) {
      note("(2) FAIL cause: laneFail keys the whole http lane (core/carry.js:303-319 laneKey = kind|at). net/port.js:1294-1296 _lanesFor drops the lane while down, so CDN never runs. Per-host backoff is not implemented.");
    }
    ok(landedB || !down, "(2) second host still fetchable after first host 429");
    R.port._dropNeedHash(hA);
    R.port._dropNeedHash(hB);
  }

  // ---- (3) wrong bytes rejected by hash, retired, others tried ---------------------------
  {
    resetNet();
    const path = ["public", "wrong.bin"];
    const bytes = U.utf8("honest-bytes");
    const hash = U.hex(await U.sha256(bytes));
    bodyOf.set(FB, U.utf8("forged-bytes"));
    bodyOf.set(CDN, bytes);
    const h = await plant(path, bytes, [
      { node: S1, carry: [{ kind: "http", ref: FB }] },
      { node: S3, carry: [{ kind: "http", ref: CDN }] },
    ]);
    const eidFb = LT.Carry.entryId({ kind: "http", ref: FB });
    let landed = false;
    for (let i = 0; i < 4 && !landed; i++) {
      await R.port._planNeed();
      landed = await R.blobs.has(h);
    }
    ok(landed, "(3) honest source still delivers after a forged body");
    ok(!(await R.blobs.has(U.hex(await U.sha256(U.utf8("forged-bytes"))))), "(3) forged bytes are not stored under their own hash as the need");
    const retired = R.port._carryRetired.get(h) || new Set();
    ok(retired.has(eidFb), "(3) forged source is retired");
    if (!retired.has(eidFb)) {
      note("(3) FAIL cause: _raceCarryEntries retires only entry.once (net/port.js:1662, 1672-1673). Reusable wrong bytes fail _verifyCarryBytes / ingest (net/port.js:1570-1589, core/carry.js:450-455) but stay in the pool. Next walk retries the same first source if with:false (net/port.js:1733-1735).");
    }
    seen.length = 0;
    R.port._dropNeedHash(h);
    try { await R.blobs.del(h); } catch {}
    R.port._registerNeedHash(h, path.join("\n"));
    await R.port._planNeed();
    const fbAgain = seen.some((u) => u.startsWith(FB));
    ok(!fbAgain, "(3) retired forged source is not tried again");
    if (fbAgain) note("(3) forged URL fetched again: " + FB);
    R.port._dropNeedHash(h);
  }

  // ---- (4) slow/hanging source does not block faster ones or a live peer -----------------
  {
    resetNet();
    R.config.carry = carryCfg({ timeoutMs: 2500, withUrl: true });
    const path = ["public", "hang.bin"];
    const bytes = U.utf8("hang-race-body");
    hang.add(FB);
    const hash = U.hex(await U.sha256(bytes));
    bodyOf.set(CDN, bytes);
    const h = await plant(path, bytes, [
      { node: S1, carry: [{ kind: "http", ref: FB }] },
      { node: S3, carry: [{ kind: "http", ref: CDN }] },
    ]);
    const t0 = Date.now();
    const planP = R.port._planNeed();
    const landed = await until(() => R.blobs.has(h), 2000);
    const dt = Date.now() - t0;
    await Promise.race([planP, sleep(3000)]);
    ok(landed && dt < 2000, "(4) hanging https does not block the faster https (" + dt + " ms)");
    if (!landed) {
      note("(4) FAIL cause: default http lane with:false (sys/paths.js:315) picks reusable[0] only (net/port.js:1727-1729). Hang waits lane timeoutMs. Test forced with:true; if still failing, raceWide is laneBatch.some(with) (net/port.js:1718) and maxConcurrent slots (1719-1726).");
    }
    R.port._dropNeedHash(h);
    try { await R.blobs.del(h); } catch {}
  }

  {
    resetNet();
    R.config.carry = carryCfg({ timeoutMs: 8000, withUrl: false });
    const A = await mkNode("peerA");
    const B = R;
    link(A, B);
    await friends(A, B, ["public"]);
    const path = ["public", "hang-peer.bin"];
    const bytes = U.utf8("peer-holds-this");
    const hash = await A.blobs.put(bytes);
    const mh = await A.blobs.putJSON({ size: bytes.length, carry: [{ kind: "http", ref: FB }] });
    await A.ledger.claim(A.id, path, hash, mh);
    await mergeClaims(A, B, path);
    hang.add(FB);
    B.port._noteHashPeer(hash, A.id.pubHex, path.join("\n"));
    B.port._registerNeedHash(hash, path.join("\n"));
    const t0 = Date.now();
    const planP = B.port._planNeed();
    const landed = await until(() => B.blobs.has(hash), 4000);
    const dt = Date.now() - t0;
    await Promise.race([planP, sleep(2000)]);
    ok(landed && dt < 4000, "(4) connected peer holding the hash is not blocked by a hanging URL (" + dt + " ms)");
    if (!landed) {
      note("(4) peer path: default lanes try rtc/station before url (sys/paths.js:312-315). _planNeed awaits _planP2PKinds then URL (net/port.js:1393-1404). If rtc visit does not start (no job / not noted), URL hang holds _planNeed until timeout. hasLivePeer only strips _synth ipfs (1401-1402), not a hanging explicit https.");
    }
    B.port._dropNeedHash(hash);
  }

  // ---- (5) MAX_ENTRIES spam cannot crowd out other signers --------------------------------
  {
    resetNet();
    const path = ["public", "spam.bin"];
    const bytes = U.utf8("spam-body");
    const hash = U.hex(await U.sha256(bytes));
    const spamCarry = [];
    for (let i = 0; i < LT.Carry.MAX_ENTRIES + 4; i++) {
      spamCarry.push({ kind: "http", ref: "https://spam.example.org/x" + i });
    }
    const h = await plant(path, bytes, [
      { node: SP, carry: spamCarry },
      { node: S1, carry: [{ kind: "http", ref: FB }] },
      { node: S3, carry: [{ kind: "http", ref: CDN }] },
    ]);
    const claims = await R.ledger.at(path);
    const order = claims.filter((c) => c.hash === hash).map((c) => c.pub.slice(0, 8));
    const resolved = await R.port.resolveCarry(h);
    const refs = resolved.entries.map((e) => e.ref);
    const spamN = refs.filter((r) => String(r).includes("spam.example.org")).length;
    const good = refs.includes(FB) || refs.includes(CDN);
    ok(resolved.entries.length <= LT.Carry.MAX_ENTRIES, "(5) resolveCarry slices to MAX_ENTRIES");
    ok(good, "(5) good sources from other signers survive a spam carry[]");
    if (!good) {
      note("(5) FAIL cause: resolveCarry walks ledger.at claim order then out.slice(0, cap) (net/port.js:1332-1362). ledger.at is tree.children order (core/ledger.js:251-259), typically pub-hex, not signer trust. One signer can fill MAX_ENTRIES=8 (core/carry.js:4) and slice drops later claims. claim pubs: " + order.join(",") + " spamKept=" + spamN);
    } else if (spamN === LT.Carry.MAX_ENTRIES) {
      note("(5) spam filled the cap; good sources survived only because their claim sorted first. pubs=" + order.join(","));
    }
    R.port._dropNeedHash(h);
  }

  // ---- (6) meta.size |0 for sizes over 2 GB ----------------------------------------------
  {
    resetNet();
    const path = ["public", "huge-meta.bin"];
    const bytes = U.utf8("tiny-stand-in");
    const hash = U.hex(await U.sha256(bytes));
    const over = 3 * 1024 * 1024 * 1024; // 3 GiB
    const truncated = over | 0;
    const mh = await S1.blobs.putJSON({
      size: over,
      carry: [{ kind: "http", ref: CDN }],
    });
    await S1.ledger.claim(S1.id, path, hash, mh);
    await mergeClaims(S1, R, path);
    R.port._registerNeedHash(hash, path.join("\n"));
    const resolved = await R.port.resolveCarry(hash);
    ok(resolved.size === over, "(6) resolveCarry keeps a 3 GiB meta.size");
    if (resolved.size !== over) {
      note("(6) FAIL cause: size = meta.size | 0 (net/port.js:1342) truncates to signed 32-bit. 3GiB=" + over + " |0 → " + truncated + " (got " + resolved.size + "). Same |0 on wireSize check net/port.js:1588-1589, _landed 1577, kernel.js:558, suggestVia core/carry.js:567.");
    }
    bodyOf.set(CDN, bytes);
    await R.port._planNeed();
    const landed = await R.blobs.has(hash);
    ok(landed, "(6) body still accepted when meta.size is 3 GiB (wire length vs size|0)");
    if (!landed) {
      note("(6) _verifyCarryBytes rejects bytes.length !== (wireSize|0) (net/port.js:1583). 3GiB|0 is negative, so even a short honest body fails the size check. _lanesFor also uses the truncated size (net/port.js:1291).");
    } else {
      note("(6) honest short body still landed: fetch often streams when content-length is missing (core/carry.js:426-435); _verifyCarryBytes then skips the size check when bytes==null (net/port.js:1573-1582). resolveCarry size is still |0.");
    }
    const lanes = R.port._lanesFor(resolved.size, path.join("\n"), hash);
    ok(resolved.size == null || resolved.size > 0, "(6) truncated size is not negative");
    R.port._dropNeedHash(hash);
    try { await R.blobs.del(hash); } catch {}
    void lanes;
  }

  // ---- (7) unknown future source kind kept, ignored, does not break ----------------------
  {
    resetNet();
    const path = ["public", "future.bin"];
    const bytes = U.utf8("future-kind-body");
    bodyOf.set(CDN, bytes);
    const h = await plant(path, bytes, [
      { node: S1, carry: [{ kind: "bt2", ref: "bt2:seed-future" }, { kind: "http", ref: CDN }] },
    ]);
    const resolved = await R.port.resolveCarry(h);
    ok(resolved.waiting.some((w) => w.kind === "bt2" && String(w.ref).includes("bt2:seed-future")),
      "(7) unknown kind is kept in waiting");
    ok(resolved.entries.some((e) => e.kind === "http" && e.ref === CDN), "(7) known source still listed beside unknown kind");
    const planned = await R.port._planNeed();
    ok(planned && await R.blobs.has(h), "(7) unknown kind does not block a known source");
    R.port._dropNeedHash(h);
  }

  // ---- (8) port.demand / net.need raises priority over prefetch --------------------------
  {
    resetNet();
    const pref = U.hex(await U.sha256(U.utf8("prefetch-body")));
    const asked = U.hex(await U.sha256(U.utf8("asked-body")));
    const read = U.hex(await U.sha256(U.utf8("demand-body")));
    R.port._registerNeedHash(pref, "hub\nother\npack");
    ok(R.port._schedClass(pref, "hub\nother\npack") === 2, "(8) uninstalled hub body is prefetch class 2");
    R.port._needHashes.delete(asked);
    await R.port.need(["hub", "asked", "now"]);
    // need() scans ledger; plant a claim so the hash is registered via need, then also demand.
    const mh = await S1.blobs.putJSON({ size: 4 });
    await R.ledger.claim(S1.id, ["hub", "asked", "now"], asked, mh);
    await R.port.need(["hub", "asked", "now"]);
    ok(R.port._schedClass(asked, "hub\nasked\nnow") === 1, "(8) net.need / port.need raises hub path to class 1");
    ok(R.port.demand(read, ["hub", "other", "read-me"]), "(8) port.demand accepts a missing hub hash");
    await until(() => R.port._demand.has(read) || R.port._needHashes.has(read), 1000);
    R.port._registerNeedHash(read, "hub\nother\nread-me");
    ok(R.port._schedClass(read, "hub\nother\nread-me") === 1, "(8) demand marks class 1 ahead of prefetch");
    const order = R.port.sched.order([pref, asked, read]);
    ok(order[0] !== pref, "(8) prefetch is not first while demand/need work is ready");
    ok(!order.includes(pref) || order.indexOf(pref) > 0, "(8) class 2 held back while class 1 is ready");
    if (order[0] === pref) {
      note("(8) FAIL cause: _schedClass net/port.js:1062-1069; demand 1072-1086; need 1187-1202; sched.order holds class 2 while 0/1 ready (see test/sched.mjs).");
    }
    R.port._dropNeedHash(pref);
    R.port._dropNeedHash(asked);
    R.port._dropNeedHash(read);
  }

  globalThis.fetch = prevFetch;
  console.log("\ncarry-multi: " + pass + " passed, " + fail + " failed");
  if (notes.length) {
    console.log("causes:");
    for (const n of notes) console.log(" - " + n);
  }
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, notes }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
