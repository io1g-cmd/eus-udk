// node test/ipfs-carry.mjs — cidOf, gateway raw fetch, scheduler, share toggle, download manager.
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

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}

async function main() {
  const hello = U.utf8("hello world");
  const helloHash = U.hex(await U.sha256(hello));
  ok(helloHash === "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9", "hello sha256");
  const helloCid = LT.Carry.cidOf(helloHash);
  ok(helloCid === "bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e", "cidOf hello world raw CIDv1");
  ok(LT.Carry.cidOf("abc") === "" && LT.Carry.cidOf("") === "", "cidOf rejects a non-hash");
  ok(LT.DEVICE_PRESETS.light.sharePublic === false && LT.DEVICE_PRESETS.desktop.sharePublic === true
    && LT.DEVICE_PRESETS.workstation.sharePublic === true, "share defaults off on phone, on for desktop and server");
  ok(!LT.Carry.kinds().includes("eusmirror") && !LT.CONFIG_DEFAULTS.carry.mirrorBase, "no foundation mirror carrier");
  ok(LT.CONFIG_DEFAULTS.carry.lanes.every((l) => !l.push) && !LT.CONFIG_DEFAULTS.carry.lanes.some((l) => String((l.at || {}).base || "").includes("euss.myeus.com/blob")),
    "no default blob lane and nothing publishes by default");

  const loc = LT.Carry.locate(
    { kind: "ipfs", ref: helloCid },
    { kind: "ipfs", at: { gateway: "https://ipfs.io" } },
  );
  ok(loc && loc.url === "https://ipfs.io/ipfs/" + helloCid + "?format=raw"
    && loc.headers.Accept === "application/vnd.ipld.raw", "raw block locate asks for the raw bytes");

  {
    const seen = [];
    const prev = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      seen.push(u);
      const accept = opts && opts.headers && opts.headers.Accept;
      if (!u.includes("format=raw") || accept !== "application/vnd.ipld.raw") return new Response("no", { status: 406 });
      if (u.startsWith("https://ipfs.io/")) return new Response(U.utf8("not-the-block"), { status: 200 });
      if (u.startsWith("https://dweb.link/")) return new Response(hello, { status: 200 });
      return new Response(null, { status: 404 });
    };
    const got = await LT.Carry.fetchEntry(
      { kind: "ipfs", ref: helloCid },
      { kind: "ipfs", at: { gateways: ["https://ipfs.io", "https://dweb.link"], gateway: "https://ipfs.io" }, timeoutMs: 4000 },
      { contentHash: helloHash, timeoutMs: 4000 },
    );
    globalThis.fetch = prev;
    ok(got.ok && U.hex(await U.sha256(got.bytes)) === helloHash, "gateway race keeps the body whose sha256 matches");
    ok(seen.some((u) => u.startsWith("https://ipfs.io/")) && seen.some((u) => u.startsWith("https://dweb.link/")),
      "both gateways were asked");
  }

  const k = await node("ipfs");
  ok(k.config.sharePublic === true, "desktop boot suggests sharing");
  ok((k.config.carry.gateways || []).includes("https://gateway.pinata.cloud")
    && (k.config.carry.gateways || []).includes("https://ipfs.4everland.io")
    && (k.config.carry.lanes.find((l) => l.kind === "ipfs").at.gateways || []).length >= 2,
    "gateway list is on the ipfs lane");
  const self = await k.port._readCaps(k.id.pubHex);
  ok(self.roles.includes("serve") && self.relay.offer === true, "share advertises relay and serve");

  {
    const lazy = "cc".repeat(32);
    const hot = "dd".repeat(32);
    k.port._needHashes.set(hot, { path: "notes\nout", subtree: false });
    k.port._needHashes.set(lazy, { path: "hub\nlazy", subtree: false });
    const meta = await k.blobs.putJSON({ size: hello.length });
    await k.ledger.claim(k.id, ["hub", "lazy"], lazy, meta);
    let fetches = 0;
    const prev = globalThis.fetch;
    globalThis.fetch = async () => { fetches++; return new Response(null, { status: 404 }); };
    const ordered = k.port.sched.order(k.port._needHashes.keys());
    ok(ordered.includes(hot) && !ordered.includes(lazy), "scheduler drops class 2 while class 0 is waiting");
    await k.port._planNeed();
    globalThis.fetch = prev;
    ok(fetches === 0, "a hub prefetch is not fetched while a live need is queued");
    k.port._needHashes.delete(hot);
    k.port._needHashes.delete(lazy);
  }

  {
    const meta = await k.blobs.putJSON({ size: hello.length });
    await k.ledger.claim(k.id, ["hub", "hello"], helloHash, meta);
    k.port._needs.set("hub\nhello", { path: "hub\nhello", subtree: false, ts: Date.now() });
    k.port._needHashes.set(helloHash, { path: "hub\nhello", subtree: false });
    const routes = await k.port.resolveCarry(helloHash);
    ok(routes.entries.some((e) => e.kind === "ipfs" && e.ref === helloCid), "zero extra meta still yields the ipfs entry");
    k.config.carry.route = { prefer: "ipfs", largeBytes: 1 << 20 };
    const lanes = k.port._lanesFor(hello.length, "hub\nhello", helloHash);
    ok((LT.Carry.get(lanes[0].kind) || {}).cls === "url", "ipfs prefer puts URL lanes ahead of peers");
    const prev = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (!String(u).includes(helloCid) || !(opts && opts.headers && opts.headers.Accept === "application/vnd.ipld.raw"))
        return new Response(null, { status: 404 });
      return new Response(hello, { status: 200 });
    };
    const planned = await k.port._planNeed();
    globalThis.fetch = prev;
    ok(planned && await k.blobs.has(helloHash), "needed small block lands from the derived CID");
  }

  {
    await k.db.write(["hub", "pin"], hello);
    const lanes = k.config.carry.lanes.map((l) => l.kind === "ipfs"
      ? Object.assign({}, l, { push: true, on: true, at: Object.assign({}, l.at, { endpoint: "https://pin.example/pinning", token: "secret-token" }) })
      : Object.assign({}, l, { push: false }));
    LT.Carry.setRegistry(new LT.Carry.CarryRegistry({ lanes, defaultExpiryMs: 0 }));
    let pin = null;
    const prev = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      pin = { url: String(url), auth: opts.headers && opts.headers.Authorization, body: String(opts.body || "") };
      return new Response("{}", { status: 202, headers: { "Content-Type": "application/json" } });
    };
    const out = await k.call("carry.publish", { path: ["hub", "pin"], via: "ipfs" });
    globalThis.fetch = prev;
    const body = JSON.parse(pin.body);
    ok(pin.url === "https://pin.example/pinning/pins" && pin.auth === "Bearer secret-token" && body.cid === helloCid && body.name,
      "publish via ipfs pins the derived CID with the user token");
    ok((out.links || []).some((u) => u.includes(helloCid)) && !JSON.stringify(out).includes("secret-token"),
      "the token never leaves in the result");
    const cur = await k.db.claimOf(["hub", "pin"], k.id.pubHex);
    const meta = await k.blobs.getJSON(cur.meta);
    ok((meta.carry || []).some((e) => e.kind === "ipfs" && e.ref === helloCid) && !JSON.stringify(meta).includes("secret-token"),
      "meta.carry records ipfs://cid and not the token");
  }

  {
    const big = new Uint8Array((1 << 20) + 8);
    big[0] = 7;
    await k.db.write(["hub", "big"], big);
    const lanes = [{ kind: "ipfs", on: true, upto: 0, timeoutMs: 4000, with: false, push: true, at: { endpoint: "https://pin.example/pinning", token: "t" } }];
    LT.Carry.setRegistry(new LT.Carry.CarryRegistry({ lanes, defaultExpiryMs: 0 }));
    const prev = globalThis.fetch;
    globalThis.fetch = async () => new Response("{}", { status: 200 });
    let err = "";
    try { await k.call("carry.publish", { path: ["hub", "big"], via: "ipfs" }); }
    catch (e) { err = String(e && e.message || e); }
    globalThis.fetch = prev;
    ok(/no pinning|no lane/i.test(err), "a large pin with no CID in the response fails");
  }

  {
    const body = new Uint8Array(20000);
    body[0] = 9;
    const hash = U.hex(await U.sha256(body));
    await k.trust.writePolicyDoc({ hub: ["E:0:D:O:everyone"] });
    await k.db.write(["hub", "pub.bin"], body);
    k.config.uplinkKbpsEst = 140;
    k.config.sharePublic = true;
    const stranger = "ab".repeat(32);
    const sent = [];
    const peer = {
      pub: stranger,
      send(msg, bytes) { sent.push({ t: msg.t, n: bytes ? bytes.length : 0, msg }); return true; },
      sendAsync(msg, bytes) { sent.push({ t: msg.t, n: bytes ? bytes.length : 0, msg }); return Promise.resolve(true); },
    };
    ok(![...k.port._jobs.values()].some((j) => j.peer === stranger), "stranger has no supply job");
    await k.port._handleFrame(peer, { t: "port.want", wants: [{ hash }] }, null);
    for (let i = 0; i < 40 && !sent.some((s) => s.t === "port.wantdone"); i++) await sleep(20);
    const blobs = sent.filter((s) => s.t === "port.blob");
    const done = sent.find((s) => s.t === "port.wantdone");
    ok(blobs.length === 1 && blobs[0].n === 16384 && done && done.msg.served === 1 && done.msg.cut === true,
      "share serves a public hub body to a non-friend and stops at the upload cap");

    sent.length = 0;
    k.config.sharePublic = false;
    await k.port._handleFrame(peer, { t: "port.want", wants: [{ hash }] }, null);
    ok(sent.some((s) => s.t === "port.refuse" && s.msg.reason === "no-supply"), "share off refuses a non-friend");

    await k.trust.writePolicyDoc({ hub: ["E:0:D:O:friend"] });
    k.config.sharePublic = true;
    sent.length = 0;
    await k.port._handleFrame(peer, { t: "port.want", wants: [{ hash }] }, null);
    for (let i = 0; i < 20 && !sent.some((s) => s.t === "port.wantdone" || s.t === "port.refuse"); i++) await sleep(20);
    ok(!sent.some((s) => s.t === "port.blob"), "friend-only hub bytes are not shared with a stranger");
  }

  {
    const path = ["hub", "held"];
    const bytes = U.utf8("abc");
    await k.db.write(path, bytes, {});
    const before = await k.call("pkg.progress", { path });
    ok(before.total === bytes.length && before.complete, "progress size comes from the signed meta");
    const best = await k.trust.best(path);
    await k.blobs.del(best.hash);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { type: "cellular" } } });
    await k.call("pkg.wifi", { on: true, min: 1 });
    const blocked = await k.call("pkg.keep", { path });
    ok(blocked.blocked === "wifi" && ![...k.port._needs.keys()].some((p) => p === "hub\nheld" || p.startsWith("hub\nheld\n")),
      "cellular keeps a large-enough item waiting for Wi-Fi");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { type: "wifi" } } });
    await k.call("pkg.keep", { path });
    ok([...k.port._needs.keys()].some((p) => p === "hub\nheld" || p.startsWith("hub\nheld\n")), "keep queues the path");
    await k.call("pkg.pause", { path });
    ok(![...k.port._needs.keys()].some((p) => p === "hub\nheld" || p.startsWith("hub\nheld\n")), "pause clears the need and keeps the claim");
    await k.call("pkg.resume", { path });
    ok([...k.port._needs.keys()].some((p) => p.startsWith("hub\nheld")), "resume queues it again");
    await k.call("pkg.cancel", { path });
    ok(![...k.port._needs.keys()].some((p) => p.startsWith("hub\nheld")), "cancel drops the need");
    await k.blobs.put(bytes);
    const again = U.hex(await U.sha256(bytes));
    ok(await k.blobs.has(again), "bytes exist before remove");
    k.port._rememberCarry(again, "ipfs", helloCid);
    await k.call("pkg.remove", { path });
    const after = await k.call("pkg.progress", { path });
    ok(!(await k.blobs.has(again)) && after.total === bytes.length && after.items.some((it) => it.from === "ipfs"),
      "remove deletes bytes, keeps the signed size, and labels ipfs");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: undefined });
  }

  {
    const body = U.utf8("s3ipfs-block");
    const hash = U.hex(await U.sha256(body));
    const cid = LT.Carry.cidOf(hash);
    await k.db.write(["hub", "s3"], body);
    const lanes = [{
      kind: "s3ipfs", on: true, upto: 0, timeoutMs: 4000, with: false, push: true,
      at: { endpoint: "https://s3.example", region: "us-east-1", bucket: "eus-library", accessKey: "AKIATEST", secretKey: "secretsecretsecretsecret" },
    }];
    LT.Carry.setRegistry(new LT.Carry.CarryRegistry({ lanes, defaultExpiryMs: 0 }));
    let req = null;
    const prev = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      req = { url: String(url), method: opts.method, auth: opts.headers && opts.headers.Authorization, hash: opts.headers && opts.headers["x-amz-content-sha256"] };
      return new Response("", { status: 200, headers: { "x-amz-meta-cid": cid } });
    };
    const out = await k.call("carry.publish", { path: ["hub", "s3"], via: "s3ipfs" });
    globalThis.fetch = prev;
    ok(req && req.method === "PUT" && req.url === "https://s3.example/eus-library/" + hash && req.hash === hash
      && req.auth.startsWith("AWS4-HMAC-SHA256 Credential=AKIATEST/") && !req.auth.includes("secretsecret"),
      "s3ipfs PUT is SigV4 and the secret stays off the wire header");
    ok(out && out.hash === hash && !(out.links || []).join(" ").includes("secretsecret") && !JSON.stringify(out).includes("AKIATEST"),
      "s3ipfs publish returns the hash and not the credentials");
    const cur = await k.db.claimOf(["hub", "s3"], k.id.pubHex);
    const meta = await k.blobs.getJSON(cur.meta);
    ok((meta.carry || []).some((e) => e.kind === "s3ipfs" && e.ref === cid), "s3ipfs records the CID on the claim");
    const norm = LT.Carry.get("s3ipfs").normalize({ kind: "s3ipfs", ref: cid });
    ok(norm && norm.kind === "ipfs" && norm.ref === cid, "readers treat an s3ipfs CID as ipfs://CID");
  }

  ok(LT.Carry.suggestVia({ size: 2 << 20, public: true, route: { prefer: "auto", largeBytes: 1 << 20 } }) === "ipfs",
    "auto route: large public prefers IPFS");
  ok(LT.Carry.suggestVia({ size: 100, public: false, route: { prefer: "auto" } }) === "peers",
    "auto route: small private prefers peers");
  ok(LT.Carry.suggestVia({ size: 100, public: false, cellular: true, route: { prefer: "auto" } }) === "ipfs",
    "cellular prefers the lane that does not upload from this device");

  console.log(fail ? `FAIL ${fail} / ${pass + fail}` : `ok ${pass}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
