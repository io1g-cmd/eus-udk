// node test/key.mjs — key/: grants and chains checked offline, narrowing, tamper, expiry, revoke,
// anchors, roles as rosters, owners of a key, marks on a digest handed on, the mesh.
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
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(40); }
  return true;
};
/** The next "key" event of type t on k (null on timeout); arm it before the cause. */
const next = (k, t, ms = 5000) => new Promise((r) => {
  const off = k.on("key", (e) => { if (e.t === t) { off(); clearTimeout(tm); r(Object.assign({ at: Date.now() }, e)); } });
  const tm = setTimeout(() => { off(); r(null); }, ms);
});

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}
async function carry(from, to, prefix) {
  const list = [];
  await from.ledger.each(prefix, (c) => { list.push(c); });
  let want = 0, got = 0;
  const off = to.on("key", (e) => { if (/^(held|grant|revoke|own)$/.test(e.t)) got++; });
  for (const c of list) {
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) await to.blobs.put(b);
    }
    if (await to.ledger.merge(c)) want++;
  }
  await until(() => got >= want, 3000);
  off();
}
/** Two authenticated peers wired frame-to-frame; returns [b as seen by a, a as seen by b]. */
function link(a, b) {
  const bAtA = { pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send: (h, p) => { setTimeout(() => b.frames.dispatch(aAtB, h, p), 0); } };
  const aAtB = { pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send: (h, p) => { setTimeout(() => a.frames.dispatch(bAtA, h, p), 0); } };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  return [bAtA, aAtB];
}
const K = (k, m, p) => k.call("key." + m, p);
/** Tags k holds for who, read from k's ledger rather than its cached index. */
const tagsNow = async (k, who) => {
  const eff = k.trust.myEffective(await k.ledger.at(k.trust.peerPath(who.id.traceid, who.id.pubHex)));
  return (eff && (await k.blobs.getJSON(eff.hash).catch(() => null)) || {}).tags || [];
};
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String(e && e.message || e); } };
const flip = (tok, edit) => {
  const link = LT.Key.decode(tok);
  edit(link);
  return LT.Key.encode(link);
};

async function main() {
  const earth = await node("earth");
  const agency = await node("agency");
  const traveler = await node("traveler");
  const station = await node("station");
  const mallory = await node("mallory");
  const pubs = { earth: earth.id.pubHex, agency: agency.id.pubHex, traveler: traveler.id.pubHex, station: station.id.pubHex, mallory: mallory.id.pubHex };

  ok(LT.USER_ROOTS.some((r) => r[0] === "key"), "key is a user root");
  ok((await earth.trust.readPolicyDoc()).key[0] === LT.Key.DEFAULT_LAW, "key law seeded");
  ok(earth.trust.pathAuthor(["key", "earth@x", pubs.earth, "to", pubs.agency, "crew"]) === pubs.earth, "key paths answer by their signer");

  // ---- one grant, checked by someone who never met the signer -------------------------------
  const g1 = await K(earth, "grant", { to: pubs.agency, tid: "agency@x", role: "crew", on: ["mars", "moon/base"], can: ["dock", "fly"], depth: 2, ttl: 3600000 });
  ok(g1.token.startsWith("eus-key:") && g1.path[0] === "key" && g1.path[4] === pubs.agency, "grant signs under key/<me>/to/<sub>/<role>");
  const v0 = await K(station, "verify", { token: g1.token });
  ok(!v0.ok && !v0.anchored && v0.root === pubs.earth, "a stranger's chain is sound but not trusted yet");
  await K(station, "anchor", { pub: pubs.earth, tid: "earth@x" });
  ok((await K(station, "anchors")).some((a) => a.pub === pubs.earth), "station trusts Earth");
  const v1 = await K(station, "verify", { token: g1.token, need: { role: "crew", on: "mars/olympus", can: "dock" } });
  ok(v1.ok && v1.anchored && v1.sub === pubs.agency, "Earth's grant opens Mars to the agency");
  ok(!(await K(station, "verify", { token: g1.token, need: { on: "venus" } })).ok, "but not Venus");
  ok(!(await K(station, "verify", { token: g1.token, need: { can: "launch" } })).ok, "nor a verb it was not given");
  ok(!(await K(station, "verify", { token: g1.token, need: { role: "captain" } })).ok, "nor another role");
  ok(!(await K(station, "verify", { token: g1.token, at: Date.now() + 7200000 })).ok, "expired grants fail");

  // ---- the chain travels with the last link -------------------------------------------------
  await carry(earth, agency, ["key"]);
  const heldA = await K(agency, "held");
  ok(heldA.length === 1 && heldA[0].ok && heldA[0].role === "crew", "agency sees the grant it holds");
  const g2 = await K(agency, "grant", { to: pubs.traveler, tid: "traveler@x", role: "pilot", on: ["mars/olympus"], can: ["dock"], depth: 1, via: "auto" });
  const v2 = await K(station, "verify", { token: g2.token, need: { role: "pilot", on: "mars/olympus/pad-3", can: "dock" } });
  ok(v2.ok && v2.root === pubs.earth && v2.chain.length === 2, "the traveler is trusted because Earth is");
  ok(v2.exp && v2.exp <= Date.now() + 3600000, "a chain never outlives its start");
  ok(/reaches past|covers/.test(await throws(() => K(agency, "grant", { to: pubs.traveler, role: "pilot", on: ["venus"], via: "auto" }))), "nobody passes on more than they hold");
  ok(/covers/.test(await throws(() => K(agency, "grant", { to: pubs.traveler, role: "pilot", depth: 2, via: "auto" }))), "nor deeper than they may");
  await carry(agency, traveler, ["key"]);
  const g3 = await K(traveler, "grant", { to: pubs.station, role: "guest", on: ["mars/olympus"], can: ["dock"], via: "auto" });
  ok((await K(station, "verify", { token: g3.token })).ok, "three levels down still roots at Earth");
  ok(/covers/.test(await throws(() => K(traveler, "grant", { to: pubs.mallory, role: "guest", depth: 1, via: "auto" }))), "the last level cannot re-grant");

  // ---- forgery and tampering ----------------------------------------------------------------
  ok(!(await K(station, "verify", { token: flip(g2.token, (l) => { l.b.can = ["*"]; }) })).ok, "widened body breaks its hash");
  ok(!(await K(station, "verify", { token: flip(g2.token, (l) => { l.b.up.b.on = ["*"]; }) })).ok, "widened upstream breaks too");
  ok(!(await K(station, "verify", { token: flip(g1.token, (l) => { l.c.sig = l.c.sig.replace(/^./, (x) => (x === "a" ? "b" : "a")); }) })).ok, "a bent signature fails");
  ok(!(await K(station, "verify", { token: "eus-key:garbage" })).ok, "garbage is unreadable");
  const forged = await K(mallory, "grant", { to: pubs.mallory === pubs.traveler ? pubs.agency : pubs.traveler, role: "pilot", on: ["mars"] });
  const fv = await K(station, "verify", { token: forged.token });
  ok(!fv.ok && fv.root === pubs.mallory, "mallory's own grant roots at mallory, not Earth");
  const stolen = flip(forged.token, (l) => { l.b.up = LT.Key.decode(g1.token); });
  ok(!(await K(station, "verify", { token: stolen })).ok, "pinning Earth's grant on a forged link fails");
  await carry(earth, mallory, ["key"]);
  ok(/covers/.test(await throws(() => K(mallory, "grant", { to: pubs.traveler, role: "pilot", via: "auto" }))), "holding a copy of someone else's grant gives nothing");

  // ---- revoke: the newer word of the signer wins where it is known --------------------------
  await K(station, "keep", { token: g2.token });
  ok((await K(station, "check", { pub: pubs.traveler, need: { role: "pilot" } })).ok, "kept chains answer check()");
  await K(agency, "revoke", { to: pubs.traveler, role: "pilot" });
  await carry(agency, station, ["key"]);
  const rv = await K(station, "verify", { token: g2.token });
  ok(!rv.ok && rv.why === "revoked", "a revoked grant fails wherever the revoke arrived");
  ok(!(await K(station, "check", { pub: pubs.traveler, need: { role: "pilot" } })).ok, "and check() follows");

  // ---- roles become rosters on the issuer's node --------------------------------------------
  const shop = await node("shop");
  const clerk = await node("clerk");
  await shop.trust.tagUser("friend", clerk.id.pubHex, { traceid: "clerk@x" });
  await K(shop, "grant", { to: clerk.id.pubHex, tid: "clerk@x", role: "staff", on: ["profile/shop@x/" + shop.id.pubHex + "/shop"], can: ["sell"] });
  await K(shop, "grant", { to: clerk.id.pubHex, tid: "clerk@x", role: "friend" });
  const clerkHas = async (role) => (await tagsNow(shop, clerk)).includes(role);
  ok(await until(() => clerkHas("staff")), "a staff grant puts the clerk in my staff roster");
  await K(shop, "revoke", { to: clerk.id.pubHex, role: "staff" });
  await K(shop, "revoke", { to: clerk.id.pubHex, role: "friend" });
  ok(await until(async () => !(await clerkHas("staff"))) && await clerkHas("friend"), "revoke takes the role back, never a tag I set by hand");
  const gone = next(shop, "expired");
  const ex = await K(shop, "grant", { to: clerk.id.pubHex, tid: "clerk@x", role: "temp", exp: Date.now() + 300 });
  const exE = await gone;
  ok(exE && exE.path.join() === ex.path.join() && exE.at - ex.exp < 1500, "an issued grant says so the moment it expires");
  ok(!(await K(shop, "issued")).find((r) => r.role === "temp").ok, "issued() shows the expired grant as not holding");
  ok(await until(async () => !(await clerkHas("temp"))), "and its role is gone");

  // ---- owners: a device or agent names who it answers to ------------------------------------
  const lamp = await node("lamp");
  await K(lamp, "grant", { to: shop.id.pubHex, tid: "shop@x", role: "owner", on: ["power", "light"] });
  let own = await K(lamp, "owners");
  ok(own.solo === shop.id.pubHex && own.owners.length === 1, "solo owner");
  await K(lamp, "grant", { to: clerk.id.pubHex, tid: "clerk@x", role: "co-owner", on: ["light"] });
  own = await K(lamp, "owners");
  ok(own.owners.length === 2 && own.solo === null, "co-owners");
  await carry(lamp, station, ["key"]);
  ok((await K(station, "owners", { of: lamp.id.pubHex })).owners.length === 2, "anyone holding the grants can read who owns the lamp");
  await K(station, "anchor", { pub: lamp.id.pubHex });
  ok((await K(station, "check", { pub: clerk.id.pubHex, need: { on: "light", role: ["owner", "co-owner"] } })).ok, "the lamp's own key vouches its co-owner may switch the light");
  ok(!(await K(station, "check", { pub: clerk.id.pubHex, need: { on: "power" } })).ok, "but not the power");

  // ---- marks: who holds a digest, handed on like a title ------------------------------------
  const md5 = "9e107d9d372bb6826bd81d3542a419d6";
  let o = await K(shop, "mark", { of: md5, note: "Painting #1" });
  ok(o.owner === shop.id.pubHex && o.mine, "mark: I hold it");
  ok(/already held/.test(await throws(async () => { await carry(shop, clerk, ["key"]); return K(clerk, "mark", { of: md5 }); })), "a second claimant is refused where the first is known");
  o = await K(shop, "give", { of: md5, to: clerk.id.pubHex, tid: "clerk@x" });
  ok(o.owner === shop.id.pubHex && o.pending === clerk.id.pubHex, "handed, not yet taken");
  await carry(shop, clerk, ["key"]);
  o = await K(clerk, "take", { of: md5 });
  ok(o.owner === clerk.id.pubHex && o.history.length === 2 && o.note === "Painting #1", "taken: the clerk holds it, history kept");
  await carry(clerk, station, ["key"]);
  await carry(shop, station, ["key"]);
  ok((await K(station, "ownerOf", { of: md5 })).owner === clerk.id.pubHex, "a stranger reads the same holder");
  await carry(clerk, shop, ["key"]);
  ok(/not mine/.test(await throws(() => K(shop, "give", { of: md5, to: station.id.pubHex }))), "the old holder cannot give it again");
  const twice = "b".repeat(64);
  await K(shop, "mark", { of: twice });
  await K(shop, "give", { of: twice, to: clerk.id.pubHex, tid: "clerk@x" });
  await carry(shop, clerk, ["key"]);
  await K(clerk, "take", { of: twice });
  await sleep(5);
  await K(shop, "give", { of: twice, to: station.id.pubHex, tid: "station@x" });
  await carry(shop, station, ["key"]);
  await K(station, "take", { of: twice });
  await carry(clerk, lamp, ["key"]);
  await carry(station, lamp, ["key"]);
  await carry(shop, lamp, ["key"]);
  ok((await K(lamp, "ownerOf", { of: twice })).owner === clerk.id.pubHex, "handed twice: the giver's earlier hand-over stands");
  ok(/digest/.test(await throws(() => K(shop, "mark", { of: "not-a-hash" }))), "marks need a digest");
  const rival = "a".repeat(64);
  await K(mallory, "mark", { of: rival });
  await K(lamp, "mark", { of: rival });
  await carry(mallory, station, ["key"]);
  await carry(lamp, station, ["key"]);
  const ct = await K(station, "ownerOf", { of: rival });
  ok(ct.contested && ct.contested.length === 2 && ct.owner === lamp.id.pubHex && ct.anchored, "a contest goes to the key I trust");

  // ---- HQ → traveler → station: nobody confirms; keys are shown on arrival -------------------
  const hq = await node("hq"), trav = await node("trav"), guest = await node("guest"), st7 = await node("st7"), venus = await node("venus");
  const A = hq.id.pubHex, B = trav.id.pubHex, C = guest.id.pubHex, PLACE = ["mars/station-7"];
  await K(st7, "anchor", { pub: A, tid: "hq@x" });
  await K(st7, "setHere", { on: PLACE });
  ok((await K(st7, "here")).join() === "mars/station-7", "here() reads the place");
  await K(venus, "anchor", { pub: A, tid: "hq@x" });
  await K(venus, "setHere", { on: ["venus/base"] });
  const crew = () => K(hq, "grant", { to: B, tid: "trav@x", role: "crew", on: PLACE, can: ["dock", "open"], depth: 1 });
  const passOn = () => K(trav, "grant", { to: C, tid: "guest@x", role: "visitor", on: PLACE, can: ["open"], via: "auto" });
  let crewG = await crew();
  await carry(hq, trav, ["key"]);
  let visG = await passOn();
  const vv = await K(st7, "verify", { token: visG.token });
  ok(vv.ok && vv.root === A && vv.chain.length === 2 && vv.chain[0].sub === B && vv.chain[1].sub === C, "B passes a narrower visitor key to C on HQ's chain");
  ok(/covers/.test(await throws(() => K(trav, "grant", { to: C, role: "visitor", on: ["mars"], via: "auto" }))), "never wider than B holds");
  await carry(trav, guest, ["key"]);
  const has = async (who, role) => (await tagsNow(st7, who)).includes(role);
  const bOn = () => has(trav, "crew"), cOn = () => has(guest, "visitor");
  const both = async () => (await bOn()) && (await cOn());
  const none = async () => !(await bOn()) && !(await cOn());
  for (const who of [trav, guest]) { const [atSite] = link(st7, who); st7.emit("peer", atSite); }
  ok(await until(both), "arriving, B is crew and C visitor at the station — nobody pressed anything");
  ok(await until(async () => { const rl = await K(st7, "roles"); return (rl[B] || []).includes("crew") && (rl[C] || []).includes("visitor"); }), "roles() lists what keys gave here");
  ok((await K(st7, "check", { pub: B, need: { on: "mars/station-7/airlock", can: "open" } })).ok, "the airlock opens for B");
  ok(!(await K(st7, "check", { pub: C, need: { can: "dock" } })).ok, "C may open, not dock");
  const vRoles = next(venus, "roles");
  await K(venus, "keep", { token: crewG.token });
  ok(await vRoles && !(await tagsNow(venus, trav)).includes("crew"), "a Venus base trusts HQ too, but a Mars key is not for Venus");
  await K(hq, "revoke", { path: crewG.path });
  await carry(hq, st7, ["key"]);
  ok(await until(none), "HQ revokes B: B and C both drop as soon as the word reaches the station");
  crewG = await crew();
  await carry(hq, st7, ["key"]);
  ok(await until(bOn), "HQ grants B again: B is crew again");
  ok(!(await cOn()) && /replaced/.test((await K(st7, "verify", { token: visG.token })).why), "C stays off: its key stood on the grant HQ replaced");
  await carry(hq, trav, ["key"]);
  visG = await passOn();
  await carry(trav, st7, ["key"]);
  ok(await until(cOn), "B passes it on again: C is visitor again");
  await K(st7, "anchor", { pub: A, on: false });
  ok(await until(none), "the station stops trusting HQ: both roles go");
  await K(st7, "anchor", { pub: A, tid: "hq@x" });
  ok(await until(both), "trusts HQ again: both come back without anyone reconnecting");
  await K(st7, "setHere", { on: ["venus/base"] });
  ok(await until(none), "the station moves away: Mars keys stop applying");
  await K(st7, "setHere", { on: PLACE });
  ok(await until(both), "moves back: they apply again");
  const heldGone = next(trav, "expired"), issuedGone = next(hq, "expired");
  const visit = await K(hq, "grant", { to: B, tid: "trav@x", role: "visitor", on: ["mars"], ttl: 1500 });
  await carry(hq, trav, ["key"]);
  await K(st7, "keep", { token: visit.token });
  ok(await until(() => has(trav, "visitor")), "a short visit applies");
  ok(await until(async () => !(await has(trav, "visitor"))), "and ends on its own when it expires");
  const [hE, iE] = await Promise.all([heldGone, issuedGone]);
  ok(hE && hE.path.join() === visit.path.join() && hE.at - visit.exp < 1500, "the holder hears its key expire as it happens");
  ok(iE && iE.path.join() === visit.path.join() && iE.at - visit.exp < 1500, "so does the issuer");
  const elsewhere = await K(earth, "grant", { to: pubs.mallory, tid: "mallory@x", role: "crew", on: ["mars"] });
  const [malloryAtSt7] = link(st7, mallory);
  const shown = next(st7, "roles");
  st7.frames.dispatch(malloryAtSt7, { t: "key.show", tokens: [crewG.token, visG.token, elsewhere.token] });
  ok(await shown && !(await tagsNow(st7, mallory)).length, "someone else's key, or one from a start not trusted here, gives the shower nothing");

  // ---- writing as the issuer: the boss's word in an editor's hand, while the key holds -------
  const card = ["profile", "earth@x", pubs.earth, "card.json"];
  await earth.db.writeJSON(card, { name: "Earth HQ" });
  const ed = await K(earth, "grant", { to: pubs.agency, tid: "agency@x", role: "editor", on: [["profile", "earth@x", pubs.earth].join("/")], can: ["write"], ttl: 3600000 });
  await K(earth, "grant", { to: pubs.mallory, tid: "mallory@x", role: "member", can: ["*"] });
  await carry(earth, agency, ["key"]);
  await carry(earth, mallory, ["key"]);
  ok((await throws(() => K(mallory, "write", { path: card, json: { name: "pwned" } }))).includes("no key"), "Anything never lets a key sign as its issuer");
  ok((await throws(() => K(agency, "write", { path: ["profile", "agency@x", pubs.agency, "x"], json: {} }))).includes("yours"), "your own path is just written");
  await K(agency, "write", { path: card, json: { name: "Earth HQ · open 9-5" } });
  await carry(earth, station, ["profile"]);
  await carry(agency, station, ["profile"]);
  ok((await station.db.resolveJSON(card)).name === "Earth HQ · open 9-5", "a reader takes the editor's version as the boss's");
  const ws = await K(station, "whose", { path: card });
  ok(ws.author === pubs.earth && ws.by === pubs.agency && !ws.lapsed, "and can tell whose hand wrote it");
  await carry(agency, earth, ["profile"]);
  ok((await earth.db.resolveJSON(card)).name === "Earth HQ · open 9-5", "the boss reads it as their own too");
  ok(!(await earth.db.claimOf(card, pubs.earth)).meta, "without signing anything: the boss's own claim is untouched");
  await K(agency, "write", { path: card, json: { name: "Earth HQ · closed" } });
  await carry(agency, station, ["profile"]);
  ok((await station.db.resolveJSON(card)).name === "Earth HQ · closed", "a newer edit reads while the key holds");
  await mallory.db.write(card, LT.U.utf8(LT.U.canon({ name: "forged" })), { key: ed.token });
  await carry(mallory, station, ["profile"]);
  ok((await station.db.resolveJSON(card)).name === "Earth HQ · closed", "someone else's key in your claim counts for nothing");
  await station.trust.setPeer("agency@x", pubs.agency, ["friend"]);
  await K(earth, "revoke", { path: ed.path });
  ok((await station.db.resolveJSON(card)).name === "Earth HQ · closed", "revoked on Earth, but the station has not heard: the edit still stands there");
  await carry(earth, station, ["key"]);
  ok((await station.db.resolveJSON(card)).name === "Earth HQ", "once it hears, the path reads as the boss last signed it");
  const after = await K(station, "whose", { path: card });
  const was = (after.lapsed || []).find((x) => x.pub === pubs.agency);
  ok(!after.by && was && was.why === "revoked" && was.tags.includes("friend"), "the edit is the editor's own again, seen as the friend they are here");
  ok((await station.db.resolveJSON(card, { pub: pubs.agency })).name === "Earth HQ · closed", "still readable under their own name");
  ok((await earth.db.resolveJSON(card)).name === "Earth HQ", "the boss's device, which signed the revoke, reads its own version");

  // ---- the word travels with whoever carries it -------------------------------------------
  const st8 = await node("st8"), envoy = await node("envoy"), enemy = await node("enemy");
  const E = envoy.id.pubHex;
  await K(st8, "anchor", { pub: A, tid: "hq@x" });
  await K(st8, "setHere", { on: PLACE });
  const envG = await K(hq, "grant", { to: E, tid: "envoy@x", role: "crew", on: PLACE, can: ["open"] });
  await carry(hq, envoy, ["key"]);
  const envOn = async () => (await tagsNow(st8, envoy)).includes("crew");
  { const [x] = link(st8, envoy); st8.emit("peer", x); }
  ok(await until(envOn), "the envoy arrives as crew");
  await K(hq, "revoke", { path: envG.path });
  await sleep(300);
  ok(await envOn() && (await K(st8, "check", { pub: E, need: { can: "open" } })).ok, "HQ revoked, but until the word reaches the station the envoy's key stands");
  const bogus = { path: envG.path.join("\n"), pub: A, hash: "", meta: "", ts: Date.now(), sig: "00".repeat(64) };
  const [enemyAtSt8] = link(st8, enemy);
  st8.frames.dispatch(enemyAtSt8, { t: "key.news", items: [{ c: bogus }] });
  await sleep(300);
  ok(await envOn(), "a revoke HQ never signed changes nothing");
  await carry(hq, enemy, ["key"]);
  st8.emit("peer", enemyAtSt8);
  ok(await until(async () => !(await envOn())), "anyone carrying HQ's signed revoke ends it on arrival — the edict counts, not the courier");
  ok(!(await K(st8, "check", { pub: E, need: { can: "open" } })).ok, "and the station's own check agrees");

  // ---- the mesh -----------------------------------------------------------------------------
  await carry(agency, earth, ["key"]);
  await carry(traveler, earth, ["key"]);
  const m = await K(earth, "mesh", { root: pubs.earth });
  ok(m.edges.some((e) => e.from === pubs.earth && e.to === pubs.agency && e.ok), "mesh draws the organisation from Earth down");
  ok(!m.edges.some((e) => e.role === "pilot" || e.role === "guest"), "a revoked link drops out with everything below it");
  const all = await K(earth, "mesh", { all: true });
  const below = all.edges.find((e) => e.from === pubs.traveler && e.to === pubs.station);
  ok(below && !below.ok && below.why === "revoked", "all:true still shows what broke and why");
  ok(m.nodes.find((n) => n.pub === pubs.earth).me, "mesh marks me");

  console.log(`key: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
