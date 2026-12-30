// node test/relay.mjs — data reaches people who never met its author. A star posts to a few fans
// and goes offline; fans who only know each other pass it on (audit O), and a fan who asks for a
// body her friend does not hold yet gets it once that friend can reach a holder.
import { readFileSync } from "fs";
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
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await U.sleep(50); }
  return true;
};

class Frames {
  constructor() { this.h = new Map(); }
  on(prefix, fn) { let s = this.h.get(prefix); if (!s) this.h.set(prefix, (s = new Set())); s.add(fn); return () => s.delete(fn); }
  dispatch(peer, header, payload) { const s = this.h.get(String(header.t || "").split(".")[0]); if (s) for (const fn of s) fn(peer, header, payload); }
}
async function mkNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }), { rateLimit: { windowMs: 2000, max: 500 } });
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const byPub = new Map();
  const k = {
    id, ledger, blobs, trust, db, frames: new Frames(),
    config: { dwellMs: 3000, portThreads: 1, portSendThreads: "auto", freqGraceMs: 5000, needParallel: 1, carry: LT.CONFIG_DEFAULTS.carry },
    p2p: {
      byPub, _denyDirect: new Set(),
      deny(pubs) { for (const p of pubs || []) if (p) this._denyDirect.add(p); return [...this._denyDirect]; },
      listPresence() { return [...byPub.values()].map((p) => ({ sid: p.sid, pub: p.pub, traceid: p.traceid })); },
      reachOf(pub) { const p = byPub.get(pub); return p && p.authed ? "nat" : "offline"; },
    },
  };
  k.local = await LT.Local.open("lt-local-relay-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  await trust.writePolicyDoc({ contact: ["E:0:D:O:friend"], profile: ["E:0:D:O:friend"], topic: ["E:0:L:O:friend"] });
  return k;
}
async function befriend(a, b) {
  await a.trust.tagUser("friend", b.id.pubHex, { traceid: b.id.traceid });
  await b.trust.tagUser("friend", a.id.pubHex, { traceid: a.id.traceid });
}
async function meet(a, b) {
  const pa = { sid: "s-" + a.id.traceid, pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send: (h, p) => { setTimeout(() => a.frames.dispatch(pb, h, p), 0); return true; } };
  const pb = { sid: "s-" + b.id.traceid, pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send: (h, p) => { setTimeout(() => b.frames.dispatch(pa, h, p), 0); return true; } };
  a.p2p.byPub.set(b.id.pubHex, pb);
  b.p2p.byPub.set(a.id.pubHex, pa);
  await a.port._applyPeerPolicy({ pub: b.id.pubHex }, await b.trust.policyFor(a.id.pubHex, { dwellMs: 3000 }));
  await b.port._applyPeerPolicy({ pub: a.id.pubHex }, await a.trust.policyFor(b.id.pubHex, { dwellMs: 3000 }));
  await a.port.noticePeer(b.id.pubHex);
  await b.port.noticePeer(a.id.pubHex);
}
function part(a, b) {
  a.p2p.byPub.delete(b.id.pubHex);
  b.p2p.byPub.delete(a.id.pubHex);
  for (const k of [a, b]) for (const [key, s] of k.port._sessions) if (s.peer && (s.peer.pub === a.id.pubHex || s.peer.pub === b.id.pubHex)) k.port._sessions.delete(key);
}
const visit = (a, b) => a.port._runVisit({ pub: b.id.pubHex, sid: "s-" + b.id.traceid }, null, 0);

async function main() {
  const star = await mkNode("star"), c = await mkNode("carol"), b = await mkNode("bob");
  await befriend(star, c);
  await befriend(c, b);
  ok(!(await b.trust.tagsOf(star.id.pubHex)).length, "bob has never met the star");

  const photo = ["profile", "star@x", star.id.pubHex, "photo.jpg"];
  const pic = new Uint8Array(40000).map((_, i) => (i * 7) & 255);
  const wp = await star.db.write(photo, pic, { mime: "image/jpeg" });
  const post = ["topic", "mars", "20261009-" + star.id.pubHex.slice(0, 12) + "-a1b2"];
  const wt = await star.db.writeText(post, "first light over Olympus");

  // ---- the star meets one fan, then goes offline -----------------------------------------------
  await meet(star, c);
  await visit(c, star);
  ok(await until(async () => (await c.blobs.has(wp.hash)) && (await c.ledger.at(post)).length), "carol has the photo and the post's claim");
  ok(!(await c.blobs.has(wt.hash)), "topic is catalog-only: carol holds the post's claim, not its body");
  part(star, c);

  // ---- a fan who never met the star -----------------------------------------------------------
  await meet(c, b);
  await visit(b, c);
  ok(await until(async () => (await b.ledger.at(photo)).some((x) => x.pub === star.id.pubHex)), "bob gets the star's photo claim through carol");
  ok(await until(() => b.blobs.has(wp.hash)), "and its bytes, with the star offline");
  const got = await b.db.resolve(photo);
  ok(got && got.length === pic.length && got[123] === pic[123], "it reads as the star's photo on bob's device");
  ok(await until(async () => (await b.ledger.at(post)).some((x) => x.pub === star.id.pubHex)), "bob sees the star's post in the catalog");

  // ---- bob opens the post: carol does not hold it, so the ask has to travel ---------------------
  await b.port.need(post);
  await visit(b, c);
  await U.sleep(400);
  ok(!(await b.blobs.has(wt.hash)), "nobody reachable holds the body yet");
  ok(c.port._needHashes.has(wt.hash), "bob's ask leaves a need with carol");
  await meet(star, c);
  await visit(c, star);
  ok(await until(() => c.blobs.has(wt.hash)), "carol fetches it the next time she can reach a holder");
  part(star, c);
  ok(await until(async () => { await visit(b, c); return b.blobs.has(wt.hash); }, 12000), "and bob gets it from carol on a later visit, star offline again");
  ok(U.text(await b.blobs.get(wt.hash)) === "first light over Olympus", "bob holds the star's words, hash-checked");

  console.log(`relay: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
