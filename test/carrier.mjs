// node test/carrier.mjs — where bytes come from and how they move: standard sources, carriers a
// host adds, sources nobody here speaks yet, tag rows (claims now, bodies later), the want order,
// devices and radio links that carry claims only, shared bookmarks, web ⇄ EUS, reach colour.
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
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(40); }
  return true;
};
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String(e && e.message || e); } };

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}
/** Claims and meta under prefix, without the bodies — what a radio or a catalog sync would bring. */
async function claimsOnly(from, to, prefix) {
  const list = [];
  await from.ledger.each(prefix, (c) => { list.push(c); });
  for (const c of list) {
    if (c.meta) { const m = await from.blobs.get(c.meta); if (m) await to.blobs.put(m); }
    await to.ledger.merge(c);
  }
}

async function main() {
  const earth = await node("earth");
  const station = await node("station");

  // ---- a source is a standard address ---------------------------------------------------------
  const F = LT.Carry.fromUri;
  ok(F("https://x.org/a.bin").kind === "http", "https is the http carrier");
  ok(F("ipfs://bafyabc/x").kind === "ipfs" && F("ipfs://bafyabc/x").ref === "bafyabc/x", "ipfs:// keeps the CID and its path");
  ok(F("magnet:?xt=urn:btih:abc").kind === "magnet" && F("magnet:?xt=urn:btih:abc").ref.startsWith("magnet:"), "magnet keeps its whole link");
  ok(F("bt2:seed123").kind === "bt2", "a kind nobody has heard of yet still parses");
  ok(!F("not a uri"), "words are not a source");

  // ---- a source nobody here speaks waits, signed, until a carrier shows up -------------------
  const path = ["profile", "earth@x", earth.id.pubHex, "files", "atlas.bin"];
  const body = U.utf8("atlas of mars ".repeat(64));
  const w = await earth.db.write(path, body, { mime: "application/octet-stream" });
  const add = await earth.call("carry.addSource", { path, uri: "bt2:seed123" });
  ok(add.hash === w.hash && add.source.kind === "bt2" && add.here === undefined, "Earth signs a bt2 seed for the bytes; this device has no bt2");
  await claimsOnly(earth, station, ["profile"]);
  ok(!(await station.blobs.has(w.hash)), "the station has the claim, not the body");
  station.port._registerNeedHash(w.hash, path.join("\n"));
  const r0 = await station.port.resolveCarry(w.hash);
  ok(r0.waiting.some((x) => x.kind === "bt2" && x.ref === "bt2:seed123") && !r0.entries.length, "the seed waits: kept, named, not fetchable yet");
  const ns = await station.port.needStatus();
  ok(JSON.stringify(ns).includes("\"waiting\":[\"bt2\"]") || ns.needs.length === 0, "need status can say what it is waiting for");
  const src = await station.call("carry.sources", path);
  ok(src.some((s) => s.kind === "bt2" && s.link === "bt2:seed123" && s.here === undefined), "sources list it as needing a carrier");

  // ---- the host brings bt2 — the hash, not the host, admits the bytes ------------------------
  const store = new Map([["bt2:seed123", body]]);
  let lie = false;
  const host = {
    invoke: async (cmd, p) => {
      if (cmd === "info") return { capabilities: ["carry"] };
      if (cmd === "carry.kinds") return [{ kind: "bt2", what: "BitTorrent 2.0 through the host" }];
      if (cmd === "carry.fetch") return store.has(p.ref) ? { b64: U.b64(lie ? U.utf8("forged") : store.get(p.ref)) } : { reason: "missing" };
      throw new Error("no " + cmd);
    },
    on: () => () => {},
  };
  lie = true;
  ok((await LT.Carry.attachHost(host)).includes("bt2") && LT.Carry.get("bt2").cls === "native", "a host carrier registers its kind");
  await station.port._planNeed();
  ok(!(await station.blobs.has(w.hash)), "bytes that do not hash right are refused, whoever carried them");
  station.port._carryRetired.clear();
  lie = false;
  await station.port._planNeed();
  ok(await until(() => station.blobs.has(w.hash)), "the same seed through an honest host lands");
  ok(U.text(await station.db.resolve(path)) === U.text(body), "and reads as Earth's file");
  const lanes = station.config.carry.lanes;
  lanes.push({ kind: "bt2", on: false, upto: 0, timeoutMs: 1000, with: false, push: false, at: {} });
  ok(!(await station.port._planNative("0".repeat(64), null, [{ kind: "bt2", ref: "bt2:x", id: "bt2:bt2:x" }])), "a bt2 lane switched off keeps the host quiet");
  lanes.pop();

  // ---- tag rows: claims on one clock, bodies on another --------------------------------------
  await earth.trust.setTagLaw(["topic"], "friend", { row: "D", freq: 86400, mode: "E" });
  const doc = await earth.trust.readPolicyDoc();
  ok(doc.topic.includes("E:1800:L:O:friend") && doc.topic.includes("E:86400:D:O:friend"), "friend has two rows at topic: claims and bodies");
  const pt = await earth.trust.pathTagsFor(["topic", "mars"]);
  ok(pt.collapsed.freq === 1800 && pt.collapsed.blobFreq === 86400 && pt.collapsed.autoBlob, "claims every 30 min, bodies daily");
  const jobs = earth.trust.consensusJobs({ paths: [{ path: "topic", raw: "E:1800:L:O:friend" }, { path: "topic", raw: "E:86400:D:O:friend" }] }, null);
  ok(jobs.length === 1 && jobs[0].freq === 1800 && jobs[0].blobFreq === 86400, "one job, two clocks");
  const solo = LT.collapseTagLaws([LT.parsePathTag("E:3600:D:O:friend")]);
  ok(solo.freq === 3600 && solo.blobFreq === null, "a single row is unchanged");
  const job = { peer: "p", path: "topic", blobFreq: 3600 };
  ok(station.port._rawDue(job) && !station.port._rawDue(job), "bodies wait for their own clock");
  ok(station.port._rawDue({ peer: "p", path: "hub" }), "a one-row job always takes bodies");
  await earth.trust.setTagLaw(["topic"], "friend", { row: "D", off: true });
  ok(JSON.stringify((await earth.trust.readPolicyDoc()).topic) === JSON.stringify(["E:1800:L:O:friend"]), "dropping the bodies row leaves the claims row");

  // ---- what to fetch first when the backlog could outlive us ---------------------------------
  const P = station.port;
  const hx = (c) => c.repeat(64);
  P._registerNeedHash(hx("a"), "topic\nold", { ts: Date.now() - 86400000 * 30 });
  P._registerNeedHash(hx("b"), "topic\nnew", { ts: Date.now() });
  P._registerNeedHash(hx("c"), "topic\nnew", { ts: Date.now() - 1000, meta: true });
  P._needs.set("profile\nasked", { path: "profile\nasked", subtree: false });
  P._registerNeedHash(hx("d"), "profile\nasked", {});
  const order = [hx("a"), hx("b"), hx("c"), hx("d")].sort((x, y) => P._wantRank(y) - P._wantRank(x));
  ok(order.join() === [hx("d"), hx("c"), hx("b"), hx("a")].join(), "asked for, then meta, then newest, then old");
  for (const h of [hx("a"), hx("b"), hx("c"), hx("d")]) P._dropNeedHash(h);
  P._needs.delete("profile\nasked");

  // ---- devices: Port registers, a radio link carries claims only -----------------------------
  const air = new Map();
  const fakeHw = (me) => {
    const subs = new Map();
    const api = {
      invoke: async (cmd, p) => {
        if (cmd === "info") return { capabilities: ["hw"] };
        if (cmd === "hw.list" || cmd === "hw.scan") return [{ id: "lora", kind: "radio", name: "Meshtastic T-Echo", model: "meshtastic", mtu: 200, bps: 1200 }];
        if (cmd === "hw.open" || cmd === "hw.close") return true;
        if (cmd === "hw.send") {
          for (const [who, o] of air) if (who !== me && (p.to === "*" || p.to === who)) setTimeout(() => o.emit("hw.msg", { id: "lora", from: me, b64: p.b64 }), 1);
          return true;
        }
        throw new Error("no " + cmd);
      },
      on: (ev, fn) => { subs.set(ev, fn); return () => subs.delete(ev); },
      emit: (ev, m) => { const fn = subs.get(ev); if (fn) fn(m); },
    };
    air.set(me, api);
    return api;
  };
  window.EUSNative = fakeHw("n1"); LT.Devices.mount(earth);
  window.EUSNative = fakeHw("n2"); LT.Devices.mount(station);
  delete window.EUSNative;
  const seen = await earth.call("hw.scan");
  ok(seen[0].model === "meshtastic" && !seen[0].registered, "Port sees the radio the host paired");
  ok((await earth.call("hw.list")).length === 0, "nothing is lent to apps before Port says so");
  await earth.call("hw.register", { id: "lora", role: "link" });
  await station.call("hw.register", { id: "lora", role: "link" });
  ok((await earth.call("hw.registry"))[0].role === "link", "registered as Port's own link");
  ok(await until(() => earth.p2p.byPub.get(station.id.pubHex)?.authed && station.p2p.byPub.get(earth.id.pubHex)?.authed, 8000), "two machines meet over the radio and authenticate");
  const rp = earth.p2p.byPub.get(station.id.pubHex);
  ok(rp.reach === "radio" && rp.dc.claimsOnly, "the radio peer is claims-only");
  ok(earth.port._claimsOnly(rp), "Port will not ask a radio for bodies");
  ok((await earth.call("hw.links"))[0].heard.includes("n2"), "the link knows who it heard");
  const self = await earth.call("net.self");
  ok(self.radio === 1 && self.radioPeers >= 1 && self.color === "red", "reach: no network, but a radio link is up");
  const big = new Uint8Array(1000).map((_, i) => i & 255);
  let got = null;
  const pipe = [...station.p2p.peers.values()].find((p) => p.pub === earth.id.pubHex).dc;
  const prev = pipe.onmessage;
  pipe.onmessage = (e) => { if (e.data.byteLength !== 1000) return prev(e); got = new Uint8Array(e.data); pipe.onmessage = prev; };
  rp.dc.send(big.buffer);
  ok(await until(() => got && got.length === 1000 && got[999] === big[999]), "a frame larger than the radio's MTU is split and rebuilt");
  ok((await throws(() => earth.call("hw.open", "lora"))).includes("not lent"), "an app cannot borrow Port's link");
  await earth.call("hw.register", { id: "lora", role: "apps" });
  ok((await earth.call("hw.list")).length === 1 && (await earth.call("hw.links")).length === 0, "lent to apps: no longer a link");
  await earth.call("hw.forget", "lora");
  ok((await earth.call("hw.registry")).length === 0, "forgotten");

  // ---- one bookmark list for every app ---------------------------------------------------------
  await earth.call("marks.add", { ref: "https://example.org/", title: "Example" });
  await earth.call("marks.add", { path: ["topic", "mars"], title: "Mars" });
  const ml = await earth.call("marks.list");
  ok(ml.length === 2 && ml[0].ref === "/topic/mars" && ml[1].title === "Example", "paths and URLs, newest first");
  ok(await earth.call("marks.has", "https://example.org/"), "has");
  ok(await earth.call("marks.remove", "https://example.org/") && (await earth.call("marks.list")).length === 1, "removed");
  ok((await earth.db.resolveJSON([...earth.trust.activityHome(), "marks"])).list.length === 1, "kept in my private activity tree, signed");

  // ---- web ⇄ EUS: a URL becomes a signed file that remembers where it came from --------------
  const realFetch = globalThis.fetch;
  let page = "<!doctype html><title>Hi</title><p>v1</p>";
  globalThis.fetch = async (url) => ({ ok: true, status: 200, headers: new Map([["content-length", String(page.length)]]), body: null, arrayBuffer: async () => U.utf8(page).buffer });
  try {
    const imp = await earth.call("carry.import", { url: "https://example.org/app.html", path: ["hub", "hello.html"] });
    ok(imp.mime === "text/html" && imp.size === page.length, "imported with its type");
    const meta = await earth.db.meta(["hub", "hello.html"]);
    ok(meta.source === "https://example.org/app.html" && meta.carry[0].kind === "http", "the URL rides along as a source anyone may fetch from");
    ok(await earth.canRun(["hub", "hello.html"]), "a single-file HTML under /hub is a program");
    ok((await earth.call("carry.refresh", ["hub", "hello.html"])).changed === false, "unchanged source: nothing new to sign");
    page = "<!doctype html><title>Hi</title><p>v2</p>";
    const rf = await earth.call("carry.refresh", ["hub", "hello.html"]);
    ok(rf.changed && (await earth.db.resolveText(["hub", "hello.html"])).includes("v2"), "a new hash at the source signs a new version");
    ok((await throws(() => earth.call("carry.import", { url: "http://example.org/x" }))).includes("https"), "plain http is refused");
    ok((await throws(() => earth.call("carry.import", { url: "https://192.168.1.2/x" }))).includes("https"), "private hosts are refused");
    ok((await throws(() => earth.call("carry.publish", ["hub", "hello.html"]))).includes("push"), "publishing needs a lane with push on");
  } finally { globalThis.fetch = realFetch; }

  console.log(`carrier: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
