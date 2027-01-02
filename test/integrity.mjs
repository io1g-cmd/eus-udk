// node test/integrity.mjs — user roots + contact net-config + profile desk-config + selfMesh
import { readFileSync, existsSync } from "fs";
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
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "vendor/qr-scanner.umd.min.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/media.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/outer-net.js", "core/wallet.js", "core/matter.js", "core/round.js", "core/layer.js", "core/relation.js", "core/relate.js", "core/action.js", "core/sense.js", "core/about.js", "core/like.js", "core/devices.js", "core/mine.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
  "hub/engine/shell.js", "hub/engine/filer.js", "hub/engine/port.js", "hub/poc/contact.js", "hub/engine/ops.js", "hub/engine/editor.js", "hub/engine/viewer.js", "hub/engine/mi.js", "hub/engine/key.js", "hub/hub.js", "hub/worldtalk.js", "hub/poc/message.js", "hub/poc/agents.js", "hub/poc/market.js", "hub/engine/knowledge.js",
  "hub/consense.js", "hub/consense/home.js", "hub/consense/map.js", "hub/consense/case.js", "hub/consense/sense.js", "hub/consense/tree.js", "hub/consense/worth.js", "hub/consense/people.js", "hub/consense/field.js", "hub/consense/tie.js", "hub/consense/link.js", "hub/consense/table.js", "hub/consense/me.js", "hub/consense/setting.js", "hub/consense/guide.js", "hub/consense/about.js", "hub/consense/outer.js",
]) if (existsSync(join(root, f))) (0, eval)(readFileSync(join(root, f), "utf8"));
for (const f of ["hub/map.js", "hub/map/osm.js"]) if (existsSync(join(root, f))) globalThis.LT.SOURCES[f] = readFileSync(join(root, f), "utf8"); // fetched, not preloaded

const { LT, LineTree } = globalThis;
const { U, PATHS, USER_ROOTS, WIRE_KEYS, DEFAULTS, CONFIG_DEFAULTS, CONFIG_PART_NAMES } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

async function main() {
  ok(LT.BOOT_ABI >= 210, "BOOT_ABI is past the version that moved ConSense");
  ok(LT.BASE_APP_NAMES.some((n) => LT.appLeaf(n) === "key"), "BASE_APP_NAMES includes key");
  ok(LT.chrome && LT.chrome.deskScale === 100 && LT.chrome.phoneScale === 125, "chrome form defaults");
  ok(LT.chrome.range.min === 75 && LT.chrome.range.max === 200 && LT.chrome.range.step === 5, "one size track for every screen, wide enough for low vision");
  ok(!LT.chrome.isPhone(), "node has no coarse pointer");
  LT.chrome.set({ scale: 125 });
  ok(LT.chrome.get().scale === 125, "chrome stores browser override");
  LT.chrome.set({ scale: 50 });
  ok(LT.chrome.get().scale === 75, "size clamps to the track");
  LT.chrome.set({ scale: null });
  ok(LT.chrome.get().scale === 100, "reset uses this screen's default");
  ok(LT.chrome.get().fab === true, "the multitask button is not a preference: always there in full screen");
  const gpu = await LT.Sandbox.gpu();
  const frameEnv = LT.Sandbox.env(null);
  ok(gpu && typeof gpu.webgl2 === "boolean" && typeof gpu.webgpu === "boolean", "gpu probe reports webgl2 and webgpu");
  ok(frameEnv.gpu && frameEnv.gpu.webgl2 === gpu.webgl2 && frameEnv.gpu.webgpu === gpu.webgpu, "sandbox env.gpu matches the probe");
  ok(readFileSync(join(root, "core/sandbox.js"), "utf8").includes("m.env.gpu.webgl2") && readFileSync(join(root, "core/sandbox.js"), "utf8").includes("m.env.gpu.webgpu"), "guest kernel.env.gpu");
  LT.chrome.set({ theme: "dark", motion: "reduce", targets: "on" });
  const u = LT.chrome.ui();
  ok(u.theme === "dark" && u.motion === "reduce" && u.targets === "on", "appearance choices resolve");
  LT.chrome.set({ theme: "nonsense" });
  ok(LT.chrome.get().theme === "system", "unknown choices fall back to system");
  LT.chrome.set({ reset: true });
  ok(LT.chrome.get().motion === "system" && LT.chrome.get().scale === 100, "reset clears every appearance choice");
  try { localStorage.removeItem(LT.chrome.key); } catch {}
  ok(USER_ROOTS.length === 7, "seven user roots: hub + contact + profile + activity + store + topic + key");
  ok(USER_ROOTS.every((r) => ["hub", "poc", "contact", "profile", "activity", "store", "topic", "key"].includes(r[0])), "roots names");
  ok((DEFAULTS.defaultPathTags.key || []).some((t) => t.includes(":D:O:friend")), "key default: friends carry grants on");
  ok(PATHS.ACTIVITY && PATHS.ACTIVITY[0] === "activity" && PATHS.STORE && PATHS.STORE[0] === "store", "activity+store paths");
  ok(PATHS.NOTIFY && PATHS.NOTIFY[0] === "activity", "NOTIFY aliases ACTIVITY");
  ok(!PATHS.BOOK && !PATHS.CONFIG, "no legacy book/config roots");
  ok(CONFIG_DEFAULTS.selfMesh === true, "selfMesh default on");
  ok((DEFAULTS.defaultPathTags.hub || []).some((t) => t.includes(":L:")), "hub default catalog L");
  ok((DEFAULTS.defaultPathTags.contact || []).some((t) => t.includes(":O:friend")), "contact default law");
  ok(!DEFAULTS.defaultPathTags.book, "no book policy key");
  ok(!DEFAULTS.defaultPathTags.notify, "no notify policy key");

  const id = await LT.deriveIdentity(["ig", "ig", "ig"], "ig@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);

  const { trust, db } = k;
  const home = trust.home();

  ok(trust.policyPath().join("/") === `contact/${id.traceid}/${id.pubHex}/tag`, "policy at contact/me/tag");
  const doc = await trust.readPolicyDoc();
  ok(doc.hub && doc.contact && doc.profile && doc.activity && doc.store && doc.topic && doc.key
    && !doc.notify && !doc.book && !doc.config,
    "policy: seven roots incl activity+topic+key, no notify");
  ok(Array.isArray(doc.activity) && !doc.activity.length, "activity default is private (empty tags)");
  ok((DEFAULTS.defaultPathTags.store || []).some((t) => t.includes(":L:O:friend")), "store default friend catalog");
  {
    const miKey = LT.miRoot(trust.activityHome()).join("\n");
    ok(!(miKey in doc), "mi cut is a standing default, not a seeded line");
    const miScope = await trust.pathTagsFor(LT.miRoot(trust.activityHome()));
    ok(miScope && miScope.cut, "mi root resolves as cut");
    const actScope = await trust.pathTagsFor(["activity"]);
    ok(actScope && actScope.cut, "activity root is private by default");

    ok(!Object.keys(await trust.readPolicyDoc()).some((k) => k.startsWith("$")),
      "no private judgement rides along in the published policy doc");
    const nosy = "b".repeat(64);
    await trust.linkPeer("nosy@x", nosy, "friend");
    const tagSup = await trust.accessAt(trust.policyPath(), nosy, { dir: "sup", jobRoot: "contact" });
    ok(tagSup.ok, "the policy doc itself stays readable — that is what it is for");
    await trust.untagUser("friend", nosy);
  }
  ok((await db.resolve([...home, "index.html"])) === undefined, "no contact home index.html");

  const { NET_PART_NAMES, PROFILE_PART_NAMES } = LT;
  for (const name of NET_PART_NAMES)
    ok(await db.resolve(trust.configPartPath(name)) !== undefined, "seeded contact/me/config/" + name);
  for (const name of PROFILE_PART_NAMES)
    ok(await db.resolve(trust.configPartPath(name)) !== undefined, "seeded profile/me/config/" + name);

  const seedMin = Date.now() - 39 * 24 * 3600 * 1000;
  const seedMax = Date.now() - 41 * 24 * 3600 * 1000;
  const cfgClaims = await k.ledger.at(trust.configPartPath("selfMesh"));
  const mineCfg = cfgClaims.find((c) => c.pub === id.pubHex);
  ok(mineCfg && mineCfg.ts <= seedMin && mineCfg.ts >= seedMax, "seed config claim ~40d old");
  const install = await k.readConfigPart("install");
  ok(Array.isArray(install) && !install.some((e) => e.name === "station"), "station not a dock app");
  ok(LT.EUS && LT.EUS.short === "EUS" && LT.EUS.pathEngine === "LineTree", "EUS naming export");
  ok(k.config.openwith && k.config.install && k.config.selfMesh === true, "resolveConfig");
  const idCat = await LT.deriveIdentity(["cat", "cat", "cat"], "cat@x");
  const kCat = await LT.Kernel.boot(idCat);
  kCat.port.stop();
  try { kCat.p2p.signal.close(); } catch {}
  clearInterval(kCat._gcTimer);
  for (const name of LT.BASE_APP_NAMES.filter((n) => LT.appLeaf(n) !== "shell")) {
    const segs = [...PATHS.HUB, ...String(name).split("/")];
    const meta = await kCat.db.meta(segs);
    const wantShelf = LT.appShelf(name);
    ok(meta && (wantShelf.length ? Array.isArray(meta.shelf) && meta.shelf.join("/") === wantShelf.join("/") : !("shelf" in meta)), "seeded app shelf: " + name);
    ok(meta && meta.description && meta.icon === LT.PKG_ICON, "seeded app carries description + icon ref: " + name);
    ok(meta && meta.builtin >= 1, "seeded app is marked an ABI builtin: " + name);
    const icon = await kCat.db.resolveText([...segs, LT.PKG_ICON]);
    ok(icon && icon.startsWith("<svg"), "seeded app icon is a signed resource: " + name);
  }
  for (const mod of LT.SEED_MODULES) {
    if (!existsSync(join(root, "hub", mod + ".js"))) continue;
    const segs = [...PATHS.HUB, ...String(mod).split("/")];
    const meta = await kCat.db.meta(segs);
    ok(meta && meta.kind === "app", "seed module is a signed program node: " + mod);
    ok(!(await kCat.listMenu()).some((r) => r.path.join("/") === segs.join("/")), "seed module is not on Start: " + mod);
  }
  ok(await kCat.db.resolve([...PATHS.HUB, "engine", "mi", "micore"]) === undefined, "no nested hub/engine/mi/micore");
  ok(await kCat.db.resolve([...PATHS.HUB, "engine", "micore"]) === undefined, "no flat hub/engine/micore");
  for (const pkg of LT.MI_PACKAGES) {
    const path = LT.miPackagePath(pkg.id);
    const meta = await kCat.db.meta(path);
    ok(path[path.length - 1] === pkg.id + ".json", "mi package path is .json: " + pkg.id);
    ok(meta && meta.name && meta.kind == null, "mi package is JSON meta without kind: " + pkg.id);
    const body = await kCat.db.resolveJSON(path);
    ok(body && body.instructions && body.reach && body.access, "mi package has instructions, access, reach: " + pkg.id);
  }
  ok((await kCat.readConfigPart("install")).some((e) => e.name === "MI" || e.name === "mi"), "mi is a default start-menu pin");
  {
    const shellMeta = await kCat.db.meta([...PATHS.HUB, "engine", "shell"]);
    ok(shellMeta && shellMeta.kind === "app" && !("shelf" in shellMeta), "shell has no shelf meta");
  }
  {
    const rtPath = ["hub", "shelfcat-test"];
    await kCat.db.writeText(rtPath, "x", { kind: "app", name: "shelfcat-test", shelf: ["Alpha", "Beta"] });
    const rtMeta = await kCat.db.meta(rtPath);
    ok(rtMeta && Array.isArray(rtMeta.shelf) && rtMeta.shelf.join("/") === "Alpha/Beta", "shelf meta survives pathdb round trip");
    await kCat.db.remove(rtPath);
  }
  for (const name of ["engine/filer", "engine/port", "poc/contact", "engine/ops", "engine/editor", "engine/viewer", "engine/mi", "hub"]) {
    const row = (await kCat.listMenu()).find((s) => s.path[s.path.length - 1] === LT.appLeaf(name));
    ok(row && row.shelf.join("/") === LT.appShelf(name).join("/"), "listMenu shelf: " + name);
  }
  {
    await kCat.install({ name: "filer", path: ["hub", "engine", "filer"], shelf: ["My Shelf", "Tools"] });
    const pinned = (await kCat.listMenu()).find((s) => s.path[2] === "filer");
    ok(pinned && pinned.shelf.join("/") === "My Shelf/Tools", "install row shelf is profile-local");
    await kCat.install({ name: "filer", path: ["hub", "engine", "filer"], shelf: null });
    const back = (await kCat.listMenu()).find((s) => s.path[2] === "filer");
    ok(back && back.shelf.join("/") === LT.appShelf("engine/filer").join("/"), "shelf:null clears override to hub meta");
  }
  {
    await kCat.ensureMenuFolder(["Tools", "Empty"]);
    const folders = await kCat.listMenuFolders();
    ok(folders.some((s) => s.join("/") === "Tools") && folders.some((s) => s.join("/") === "Tools/Empty"),
      "menuFolders persists empty shelves");
    await kCat.renameMenuShelf(["Tools", "Empty"], "Nest");
    ok((await kCat.listMenuFolders()).some((s) => s.join("/") === "Tools/Nest"), "renameMenuShelf");
    await kCat.install({ name: "filer", path: ["hub", "engine", "filer"], shelf: ["Tools", "Nest"] });
    await kCat.removeMenuShelf(["Tools", "Nest"]);
    const after = (await kCat.listMenu()).find((s) => s.path[2] === "filer");
    ok(after && after.shelf.join("/") === "Tools", "removeMenuShelf moves apps to parent");
    await kCat.install({ name: "filer", path: ["hub", "engine", "filer"], shelf: null });
    await kCat._writeMenuFolders([]);
  }
  {
    await kCat.db.writeText(["hub", "tree-del", "a.txt"], "a");
    await kCat.db.writeText(["hub", "tree-del", "b", "c.txt"], "c");
    const r = await kCat.db.remove(["hub", "tree-del"], { tree: true });
    ok(r && r.n >= 2, "remove tree revokes descendants");
    ok((await kCat.db.resolveText(["hub", "tree-del", "a.txt"])) === undefined, "tree-del child gone");
    ok((await kCat.db.resolveText(["hub", "tree-del", "b", "c.txt"])) === undefined, "tree-del nested gone");
  }
  ok(k.config.autorun === undefined, "no autorun desk part");
  ok(k.config.portAutoStart === true, "port.portAutoStart");
  ok(k.config.needParallel === 3, "needParallel");
  ok(k.port._needParallel() === 3, "engine needParallel matches config");
  const snap = await k.call("net.snapshot");
  ok(snap.needParallel === 3 && snap.holders && Array.isArray(snap.holders.scores), "net snapshot lanes");
  ok(!Object.keys(snap).some((n) => n === "fox" || (n !== "needParallel" && n.endsWith("Parallel") && n.startsWith("f"))),
    "snapshot lane names");
  ok(typeof k._foldPortDoc !== "function" && typeof k._legacyParallel !== "function",
    "no legacy config migration left");
  await k.setConfig({ needParallel: 4 });
  ok(k.config.needParallel === 4, "setConfig needParallel");
  await k.setConfig({ needParallel: 3 });

  // Handshake pace is signed config under contact/, so it syncs and a friend on the
  // contact law can read it — but greet clamps whatever it reads.
  ok((window.LT.NET_PART_NAMES || []).includes("greet"), "greet is a config part");
  ok(k.trust.configPartPath("greet")[0] === "contact", "greet config lives under contact");
  ok(k.greet.caps().maxFrames === 3 && k.greet.caps().gapMs === 15000, "greet default caps");
  await k.setConfig({ greet: { maxFrames: 99, windowNew: 0, gapMs: "nonsense" } });
  const caps = k.greet.caps();
  ok(caps.maxFrames === 8 && caps.windowNew === 1 && caps.gapMs === 15000,
    "greet clamps a hostile config instead of trusting it");
  ok((await k.call("net.greet")).caps.maxFrames === 8, "net.greet reports caps in force");
  await k.setConfig({ greet: LT.CONFIG_DEFAULTS.greet });

  const report = await k.call("net.config");
  const greetRow = report.find((r) => r.part === "greet");
  ok(greetRow && greetRow.scope === "signed" && greetRow.value.maxFrames === 3, "config report reads signed part");
  ok(greetRow.law.length && greetRow.law.every((s) => s.split(":").length === 5), "config report names the effective law");
  ok(report.find((r) => r.part === "device").scope === "local", "device is reported as local-only");

  // ---- two tiers, no key owned twice --------------------------------------------------
  const signedKeys = new Set();
  for (const name of CONFIG_PART_NAMES) {
    const v = CONFIG_DEFAULTS[name];
    if (v && typeof v === "object" && !Array.isArray(v)) for (const key of Object.keys(v)) signedKeys.add(key);
  }
  ok(Object.keys(LT.DEVICE_TUNE).includes("natClass") && LT.DEVICE_PRESETS.workstation.portThreads > LT.DEVICE_PRESETS.light.portThreads,
    "wire presets: workstation generous, light conservative");
  ok(!("diskHoldMb" in LT.DEVICE_PRESETS.desktop) && !WIRE_KEYS.includes("holdMaxShards"),
    "no unenforced disk-hold dials left in the device tier");
  ok(LT.normCaps({ region: "HK", roles: ["relay", "bogus"], relay: { offer: true, maxFanout: 999 } }).roles.join(",") === "relay",
    "normCaps keeps v1 roles only");
  ok(LT.normCaps({ roles: ["http-put", "mirror-put"] }).roles.join(",") === "http-put",
    "normCaps accepts http-put, not mirror-put");
  ok(!(window.LT.NET_PART_NAMES || []).includes("station"), "station config part deleted");
  ok((window.LT.NET_PART_NAMES || []).includes("caps"), "caps config part exists");
  ok((window.LT.NET_PART_NAMES || []).includes("carry") && !(window.LT.NET_PART_NAMES || []).includes("mirror"),
    "mirror config part is now carry");
  ok(!window.LT.Mirror && !!window.LT.Carry, "LT.Mirror replaced by LT.Carry");
  ok(!window.LT.Wire.isInternalPath, "internal path namespace deleted");

  const lanes = CONFIG_DEFAULTS.carry.lanes;
  const kinds = new Set(LT.Carry.kinds());
  ok(lanes.every((l) => kinds.has(l.kind)), "default lanes name registered carriers only");
  const openLive = lanes.filter((l) => l.on && l.upto === 0);
  ok(openLive.length >= 1, "at least one live lane at upto 0 for unsized payloads");
  ok(openLive.some((l) => LT.Carry.get(l.kind).cls === "peer"),
    "a peer lane stays live at upto 0 — a friend's own copy must stay reachable");
  ok(!lanes[0].with, "first lane is not with");
  ok(lanes.every((l) => l.timeoutMs >= 250), "every lane timeoutMs is at least 250");
  // pushAll wants on && push, so a lane shipped off-but-publishing is a setting that does nothing.
  ok(lanes.every((l) => l.on || !l.push), "no default lane claims to publish while switched off");
  // The hash in the claim is what admits bytes, so reading needs no endpoint and starts live;
  // writing needs one you typed, so nothing publishes anywhere until you say where.
  ok(lanes.every((l) => !l.push), "nothing publishes by default");
  ok(LT.Carry.PUSH_TIMEOUT_MS === undefined, "no module-wide push timeout");
  ok(lanes.filter((l) => l.on && LT.Carry.get(l.kind).cls === "url").length >= 2,
    "the HTTPS fallbacks are live out of the box — a drop nobody is online for must still land");
  {
    const norm = LT.Kernel.prototype._normLanes.bind({ config: { carry: {} } });
    const peerOpen = () => [
      { kind: "rtc", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
      { kind: "station", on: true, upto: 0, timeoutMs: 60000, with: true, push: false, at: {} },
    ];
    ok(Array.isArray(norm(CONFIG_DEFAULTS.carry.lanes)), "normLanes: default lanes valid");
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

  ok(LT.Carry.mayFetchUrl("https://127.0.0.1/x") === false, "mayFetchUrl blocks loopback");
  ok(LT.Carry.mayFetchUrl("https://192.168.1.1/x") === false, "mayFetchUrl blocks private v4");
  ok(LT.Carry.mayFetchUrl("https://2130706433/x") === false, "mayFetchUrl blocks decimal loopback");
  ok(LT.Carry.mayFetchUrl("https://0x7f000001/x") === false, "mayFetchUrl blocks hex loopback");
  ok(LT.Carry.mayFetchUrl("https://127.1/x") === false, "mayFetchUrl blocks short loopback v4");
  ok(LT.Carry.mayFetchUrl("https://[::ffff:127.0.0.1]/x") === false, "mayFetchUrl blocks v4-mapped loopback");
  ok(LT.Carry.mayFetchUrl("https://ipfs.io/ipfs/QmTest") === true, "mayFetchUrl accepts public gateway");
  ok(LT.Carry.mayFetchUrl("https://gateway.example.com/x") === true,
    "mayFetchUrl accepts arbitrary public host regardless of lane gateway");
  ok(LT.Carry.locate({ kind: "ipfs", ref: "QmBareCid" }, { kind: "ipfs", at: {} }) === null,
    "ipfs locate without reader gateway returns null");
  ok(LT.Carry.locate(
    { kind: "ipfs", ref: "QmBareCid" },
    { kind: "ipfs", at: { gateway: "https://ipfs.io" } },
  )?.url === "https://ipfs.io/ipfs/QmBareCid", "ipfs locate uses reader gateway only");

  // The need queue is device-local: no signature, no claim, and physically not in the path tree.
  ok(k.local && LT.Local.dbName(id.pubHex) !== "lt-claims-" + id.pubHex.slice(0, 16),
    "need queue lives in its own database");
  const wanted = "activity\nwanted-by-nobody";
  await k.local.addNeedPath(wanted, false);
  ok((await k.local.needPaths()).some((n) => n.path === wanted), "need queue round-trips");
  ok((await k.ledger.at(wanted)).length === 0, "wanting a path signs no claim about it");
  ok(k.ledger._rl.max === CONFIG_DEFAULTS.port.claimRateLimit.max,
    "signed port part drives the claim rate limit");
  ok(k.trust.trustDepth === CONFIG_DEFAULTS.port.trustDepth,
    "signed port part drives how far an introduction may travel");

  // T is a social mode now: it moves people between contact lists, never signatures.
  ok(!k.trust.trustBest && !k.trust.trustVotersFor, "co-signing is gone, not renamed");
  ok(typeof k.trust.propagate === "function" && typeof k.trust.reconcileDerived === "function",
    "transitive trust has both halves: it derives and it withdraws");
  ok((await LT.Carry.carryGate(k.trust, ["contact", "x"], id.pubHex)) !== "plaintext",
    "a named roster never reaches a carrier in the clear");
  {
    // Every field of a clamp moves the careful way, and an R/S pair has no shared direction.
    const wide = LT.parsePathTag("T:60:D:O:council");
    const clamp = (cap) => LT.clampLaw(wide, LT.parseCap(cap));
    ok(clamp("E:600:L:R").raw === "E:600:L:R:council", "clamp takes rank down, clock out, L over D, R over O");
    ok(LT.clampLaw(wide, null).raw === "T:60:D:O:council", "no ceiling leaves my own law alone");
    ok(LT.clampLaw(LT.parsePathTag("R:0:D:O:x"), LT.parseCap("S:0:D:O")) === null,
      "R and S are opposite halves: no shared direction, no relation");
    ok(clamp("T:0:D:O").raw === "T:60:D:O:council", "a wider ceiling cannot widen my law");
  }
  ok(!WIRE_KEYS.some((key) => signedKeys.has(key)),
    "no key lives in both the device tier and a signed part");
  // A preset is the base of the device tier, so it must be complete, and it must not
  // pretend to own policy that a signed part decides.
  for (const [name, pr] of Object.entries(LT.DEVICE_PRESETS)) {
    ok(Object.keys(LT.DEVICE_TUNE).every((key) => pr[key] !== undefined),
      "preset " + name + " names every capability it owns");
    ok(!Object.keys(pr).some((key) => signedKeys.has(key)),
      "preset " + name + " carries no inert policy key");
  }

  // The bug this tier split exists to kill: hardware must not ride the sync to a phone.
  await k.setConfig({ device: "workstation", portThreads: 6 });
  ok(k.config.portThreads === 6, "workstation threads apply here");
  ok(!Object.prototype.hasOwnProperty.call(await k.readConfigPart("port"), "portThreads"),
    "portThreads never enters the synced doc");
  await k.setConfig({ device: "light" });
  ok(k.config.portThreads === 1, "switching to a phone preset drops workstation threads");
  ok(k.config.dwellMs === 10000, "the shared clock survives the device switch");
  await k.setConfig({ device: "workstation", portThreads: 2 });
  ok(k.config.portThreads === 2 && k.config.gcKeepUnclaimedMs === 0,
    "a preset change plus an override in one patch keeps the override");
  await k.setConfig({ device: "desktop" });

  // Stale keys from an older shape are dropped, not carried.
  await k.writeConfigPart("port", Object.assign(await k.readConfigPart("port"), { portThreads: 99, ghost: 1 }));
  const cleaned = await k.resolveConfig();
  ok(cleaned.portThreads === 2 && cleaned.ghost === undefined, "a stale signed key cannot override the device tier");
  await k.setConfig({ dwellMs: 10000 });
  ok(!("ghost" in await k.readConfigPart("port")), "the next write drops the stale key for good");
  ok(!(window.LT.CONFIG_PART_NAMES || []).includes("services"), "desk has no services part");
  ok((window.LT.DESK_PARTS || []).includes("install") && (window.LT.DESK_PARTS || []).includes("menuFolders")
    && !(window.LT.DESK_PARTS || []).includes("collect"), "desk install + menuFolders parts");
  ok(Array.isArray(k.config.install) && !k.config.install.some((s) => s.path[1] === "notify" || s.path[1] === "service" || s.path[1] === "config"),
    "chrome apps not in install");
  const fake = { innerHTML: "", querySelector() { return null; }, isConnected: false };
  await k.run(["hub", "engine", "shell"], fake, { service: true });
  ok((k.svcList().notify || []).includes("push"), "shell chrome mounts notify");
  ok((k.svcList().app || []).includes("list"), "shell chrome mounts app");
  ok(typeof (await k.call("notify.unread")) === "number", "notify.unread");
  ok(Array.isArray(await k.call("app.list")), "app.list");
  ok(typeof k.catalog === "function" && (k.catalog().areas || []).some((a) => a.id === "app"), "catalog includes app");
  ok((k.catalog().cmds || []).some((c) => c.key === "app.ask" && c.hint), "catalog app.ask has hint");
  ok(["db", "people", "net", "app", "notify", "shell"].every((ns) => (k.catalog().areas || []).some((a) => a.id === ns && a.hint)),
    "catalog core areas carry hints");
  ok((k.catalog().cmds || []).find((c) => c.key === "shell.open").sig.includes("<path>"), "shell.open sig from docs");
  // Community contract: re-register merges docs (area _hint survives partial overwrite).
  k.svc("demo", { ping: () => true }, { _hint: "demo area", ping: { hint: "pong", sig: "" } });
  k.svc("demo", { ping: () => true, echo: (x) => x }, { echo: { hint: "echo", sig: "<text>" } });
  const demoArea = (k.catalog().areas || []).find((a) => a.id === "demo");
  const demoEcho = (k.catalog().cmds || []).find((c) => c.key === "demo.echo");
  const demoPing = (k.catalog().cmds || []).find((c) => c.key === "demo.ping");
  ok(demoArea && demoArea.hint === "demo area", "svc docs merge keeps _hint");
  ok(demoEcho && demoEcho.sig.includes("<text>") && demoPing && demoPing.hint === "pong", "svc docs merge adds methods");
  k.svc("demo", null);
  ok(!(k.catalog().areas || []).some((a) => a.id === "demo"), "svc(null) clears area");
  const bare = (k.catalog().cmds || []).filter((c) => ["db", "people", "net", "app", "notify", "shell"].includes(c.ns) && !c.hint);
  ok(bare.length === 0, "core catalog cmds all have hint (" + bare.map((c) => c.key).join(",") + ")");
  ok(!(k.catalog().cmds || []).some((c) => c.method.startsWith("_")), "catalog skips _ helpers");
  k.svc("priv", { ping: () => 1, _hid: () => 2 }, { _hint: "priv", ping: "pong" });
  ok((k.catalog().cmds || []).every((c) => c.ns !== "priv" || c.method === "ping"), "svcList/catalog hide _hid");
  ok((k.svcList().priv || []).join(",") === "ping", "svcList hides _hid");
  let privErr = "";
  try { await k.call("priv._hid"); } catch (e) { privErr = String(e.message || e); }
  ok(/private/.test(privErr), "call rejects _ private method");
  let notifyPriv = "";
  try { await k.call("notify._scan"); } catch (e) { notifyPriv = String(e.message || e); }
  ok(/private/.test(notifyPriv), "call rejects notify._scan");
  ok(!(k.svcList().notify || []).some((m) => /^(root|itemPath|seenPath|pendingToast)$/.test(m)), "notify path helpers not public");
  ok(!(k.catalog().cmds || []).some((c) => c.ns === "notify" && /^(root|itemPath|seenPath|pendingToast)$/.test(c.method)), "notify internals not in catalog");
  k.svc("nodoc", { bare: () => 1, noted: () => 2 }, { _hint: "nodoc", noted: { hint: "ok", sig: "" } });
  const bareCmd = (k.catalog().cmds || []).find((c) => c.key === "nodoc.bare");
  const notedCmd = (k.catalog().cmds || []).find((c) => c.key === "nodoc.noted");
  ok(bareCmd && bareCmd.hasDocs === false, "catalog hasDocs false without docs");
  ok(notedCmd && notedCmd.hasDocs === true && notedCmd.hint === "ok", "catalog hasDocs true with docs");
  k.svc("nodoc", null);
  k.svc("priv", null);
  ok((k.catalog().cmds || []).find((c) => c.key === "db.inspect").sig.includes("<path>"), "db.inspect sig drives ops path picker");
  ok((k.catalog().cmds || []).find((c) => c.key === "net.deny").sig.includes("<pub"), "net.deny sig drives ops pub picker");
  ok((k.catalog().cmds || []).find((c) => c.key === "net.presence").sig === "", "no-arg cmd uses empty sig");
  {
    let sideEffect = 0;
    k.svc("rotest", {
      read: () => ({ n: sideEffect }),
      write: () => { sideEffect++; return sideEffect; },
    }, {
      _hint: "readOnly contract",
      read: { hint: "read counter", sig: "", readOnly: true },
      write: { hint: "increment", sig: "" },
    });
    const roRead = (k.catalog().cmds || []).find((c) => c.key === "rotest.read");
    const roWrite = (k.catalog().cmds || []).find((c) => c.key === "rotest.write");
    ok(roRead && roRead.readOnly === true, "declared readOnly on catalog cmd");
    ok(roWrite && !roWrite.readOnly, "undeclared sibling not readOnly");
    const roView = k.catalog({ readOnly: true });
    ok((roView.cmds || []).some((c) => c.key === "rotest.read"), "readOnly catalog includes declared method");
    ok(!(roView.cmds || []).some((c) => c.key === "rotest.write"), "readOnly catalog skips mutating sibling");
    k.svc("nodocsro", { ping: () => 1 });
    ok(!(k.catalog({ readOnly: true }).cmds || []).some((c) => c.ns === "nodocsro"), "no-docs svc absent from readOnly view");
    k.svc("stringhint", { bare: () => 1, obj: () => 2 }, {
      _hint: "string hint",
      bare: "bare hint",
      obj: { hint: "obj", sig: "", readOnly: true },
    });
    ok(!(k.catalog().cmds || []).find((c) => c.key === "stringhint.bare").readOnly, "bare hint string counts as mutating");
    ok((k.catalog().cmds || []).find((c) => c.key === "stringhint.obj").readOnly, "object hint can carry readOnly");
    ok((await k.call("rotest.read", null, { readOnly: true })).n === 0, "readOnly call succeeds on declared method");
    ok((await k.call("rotest.read")).n === 0, "readOnly call matches normal call value");
    let roErr = "";
    try { await k.call("rotest.write", null, { readOnly: true }); } catch (e) { roErr = String(e.message || e); }
    ok(/readOnly/.test(roErr), "readOnly call refuses mutating method");
    ok(sideEffect === 0, "mutating method did not run under readOnly call");
    k.svc("rotest", null);
    k.svc("nodocsro", null);
    k.svc("stringhint", null);
  }
  ok((await k.declareShell({ path: ["hub", "engine", "shell"] })).lock, "shell declareShell native");
  ok((await k.listServices()).some((s) => s.path[s.path.length - 1] === "shell" && s.lock && s.background), "shell in listServices");
  ok(!(await k.listMenu()).some((s) => s.path[s.path.length - 1] === "shell"), "shell hidden from menu");
  await db.writeText(["hub", "plainapp"], "//", { kind: "app", name: "plainapp" });
  await k.install({ name: "plain", path: ["hub", "plainapp"] });
  const plainRow = (await k.listMenu()).find((s) => s.path[1] === "plainapp");
  ok(plainRow && Array.isArray(plainRow.shelf) && plainRow.shelf.length === 0, "listMenu uncategorized shelf empty");
  await db.writeText(["hub", "plainapp"], "//", { kind: "app", name: "plainapp", shelf: ["Moved"] });
  const movedRow = (await k.listMenu()).find((s) => s.path[1] === "plainapp");
  ok(movedRow && movedRow.shelf.join("/") === "Moved", "listMenu shelf cache invalidates on claim change");
  await k.uninstall(["hub", "plainapp"]);
  await db.remove(["hub", "plainapp"]);
  for (const name of ["ghostsvc", "bootsvc", "bgsvc", "evilsvc"]) {
    await db.writeText(["hub", name], "//", { kind: "app", name });
  }
  ok(!(await k.listServices()).some((s) => s.path[1] === "filer"), "filer not in services until ask");
  let declareErr = false;
  try { await k.declareShell({ path: ["hub", "engine", "filer"] }); } catch { declareErr = true; }
  ok(declareErr, "declareShell rejects non-shell");
  let prompted = 0;
  const prevConfirm = LT.ui.confirm;
  LT.ui.confirm = async () => { prompted++; return false; };
  const denied = await k.ask({ path: ["hub", "ghostsvc"], name: "ghostsvc", reason: "test" });
  ok(!denied.autostart && !denied.on && prompted === 1, "first ask confirms");
  ok(k.asked(["hub", "ghostsvc"]), "ghostsvc asked (denied)");
  const ghostSvc = (await k.listServices()).find((s) => s.path[1] === "ghostsvc");
  ok(ghostSvc && ghostSvc.autostart === false, "denied stays listed (off) so the user can change it");
  let runErr = false;
  try { await k.setRunning(["hub", "engine", "filer"], true); } catch { runErr = true; }
  ok(runErr, "setRunning rejects never-asked app");
  let runDenied = false;
  try { await k.setRunning(["hub", "ghostsvc"], true); } catch { runDenied = true; }
  ok(runDenied, "setRunning rejects denied app");
  await k.setBackground(["hub", "ghostsvc"], true);
  ok(k._installRow(["hub", "ghostsvc"]).background, "user can turn a denied row on in Services");
  await k.setAutostart(["hub", "ghostsvc"], false);
  ok(!k._installRow(["hub", "ghostsvc"]).background, "and off again");
  let bgNever = false;
  try { await k.setBackground(["hub", "engine", "filer"], true); } catch { bgNever = true; }
  ok(bgNever, "setBackground rejects never-asked app");
  prompted = 0;
  const again = await k.ask({ path: ["hub", "ghostsvc"] });
  ok(!again.autostart && prompted === 0, "ask no re-prompt");
  prompted = 0;
  LT.ui.confirm = async () => { prompted++; return true; };
  const autoOk = await k.ask({ path: ["hub", "bootsvc"], name: "bootsvc", reason: "boot" });
  ok(autoOk.autostart && autoOk.on && !autoOk.background && prompted === 1, "ask autostart kind");
  ok(k.asked(["hub", "bootsvc"]), "bootsvc asked");
  ok((await k.listAutostart()).some((s) => s.path[1] === "bootsvc"), "bootsvc on autostart list");
  ok(!(await k.listInstall()).find((s) => s.path[1] === "bootsvc").background, "not background yet");
  await k.setBackground(["hub", "bootsvc"], true);
  ok((await k.listInstall()).find((s) => s.path[1] === "bootsvc").background, "upgrade to background");
  prompted = 0;
  const bgDirect = await k.ask({ path: ["hub", "bgsvc"], name: "bgsvc", background: true, reason: "host" });
  ok(bgDirect.autostart && bgDirect.background && prompted === 1, "ask background kind directly");
  ok((await k.listInstall()).find((s) => s.path[1] === "bgsvc").autostart, "background ⇒ autostart");
  prompted = 0;
  const autoAgain = await k.ask({ path: ["hub", "bootsvc"] });
  ok(autoAgain.autostart && prompted === 0, "ask no re-prompt when granted");
  await k.setRunning(["hub", "bootsvc"], false);
  const bootRow = (await k.listInstall()).find((s) => s.path[1] === "bootsvc");
  ok(bootRow && !bootRow.on && bootRow.autostart && bootRow.background, "setRunning off keeps marks");
  await k.setRunning(["hub", "bootsvc"], true);
  await k.install({ name: "evil", path: ["hub", "evilsvc"], on: true, autostart: true, background: true });
  const evil = (await k.listInstall()).find((s) => s.path[1] === "evilsvc");
  ok(evil && evil.on == null && evil.autostart == null && !evil.background, "install cannot grant stances");
  let scErr = false;
  try { await k._setInstall(["hub", "ghostsvc"], { on: true }); } catch { scErr = true; }
  ok(scErr, "_setInstall rejects stance without stance API");
  ok(k.kiosk(["hub", "bootsvc"]) === null, "kiosk unasked by default");
  ok((await k.setKiosk(["hub", "bootsvc"], true)) === true, "setKiosk");
  ok(k.kiosk(["hub", "bootsvc"]) === true, "kiosk reads back");
  ok(k.hideFab(["hub", "bootsvc"]) === null, "hideFab unasked");
  ok((await k.setHideFab(["hub", "bootsvc"], false)) === false, "deny hideFab");
  ok(k.kiosk(["hub", "bootsvc"]) === true, "deny hideFab keeps kiosk");
  await k.setKiosk(["hub", "bootsvc"], false);
  ok(k.hideFab(["hub", "bootsvc"]) === null, "kiosk off clears hideFab");
  await k.setKiosk(["hub", "bootsvc"], true);
  await k.install({ name: "bootsvc", path: ["hub", "bootsvc"] });
  ok(k.kiosk(["hub", "bootsvc"]) === true, "re-install keeps kiosk");
  await k.setAutostart(["hub", "bootsvc"], false);
  ok(k.kiosk(["hub", "bootsvc"]) === true, "kiosk independent of autostart");
  ok(!(await k.listInstall()).find((s) => s.path[1] === "bootsvc").background, "disable autostart clears background");
  ok((await k.listServices()).some((s) => s.path[1] === "bootsvc"), "kiosk row stays in services");
  await k.setKiosk(["hub", "bootsvc"], null);
  ok((await k.listServices()).some((s) => s.path[1] === "bootsvc" && s.autostart === false), "autostart off keeps the row");
  await k.setKiosk(["hub", "kiosksvc"], false, "kiosksvc");
  const kRow = (await k.listInstall()).find((s) => s.path[1] === "kiosksvc");
  ok(kRow && kRow.kiosk === false && kRow.menu === false && kRow.autostart == null, "deny remembered without pin or autostart");
  await k._setInstall(["hub", "kiosksvc"], { kiosk: true }).then(() => ok(false, "kiosk via _setInstall")).catch(() => ok(true, "kiosk needs stance API"));
  await db.writeText(["hub", "kiosksvc"], "//", { kind: "app", name: "kiosksvc" });
  await k.setBackground(["hub", "kiosksvc"], true);
  const kBg = k._installRow(["hub", "kiosksvc"]);
  ok(kBg.background && kBg.autostart && kBg.on, "Background works on a kiosk-only row");
  await k.install({ name: "kiosksvc", path: ["hub", "kiosksvc"] });
  await k.uninstall(["hub", "kiosksvc"]);
  const kKept = k._installRow(["hub", "kiosksvc"]);
  ok(kKept && kKept.menu === false && kKept.background && kKept.kiosk === false, "unpin keeps stances, hides from Start");
  await k.uninstall(["hub", "kiosksvc"], { del: true });
  ok(!k._installRow(["hub", "kiosksvc"]), "uninstall + delete removes the row");
  await k.setAutostart(["hub", "bootsvc"], true);
  await k.setBackground(["hub", "bootsvc"], true);
  ok(await k.canRun(["hub", "engine", "filer"]) && !(await k.canRun(["profile", "note.txt"])), "canRun boundary");
  ok(await k.isSeedApp(["hub", "engine", "filer"]), "seeded filer still has kind:app for boot");
  await db.writeText(["hub", "engine", "mi", "readme"], "hello", { kind: "doc", name: "readme" });
  ok(await k.canRun(["hub", "engine", "mi", "readme"]), "extensionless hub text is canRun (shell falls back on eval fail)");
  ok(await k.launchMode(["hub", "engine", "filer"]) === "run" && await k.launchMode(["profile", "x.txt"]) === "open", "launchMode");
  ok(await k.launchMode(["hub", "engine", "mi", "mi1.json"]) === "open", "mi preset json launches as open, not run");
  ok(k.leafExt(["hub", "engine", "mi", "mi1.json"]) === "json", "mi preset leafExt is json");
  await db.writeText(["hub", "pair.js"], "// app", null);
  await db.writeText(["hub", "pair", "data.txt"], "d", null);
  await k.revokeProgram(["hub", "pair.js"], { tree: true });
  ok((await db.resolveText(["hub", "pair.js"])) === undefined, "revokeProgram clears program");
  ok((await db.resolveText(["hub", "pair", "data.txt"])) === undefined, "revokeProgram clears Enter-stem data");
  {
    await db.writeText(["hub", "pack.js"], "//", null);
    await db.writeText(["hub", "pack", "a.txt"], "a", null);
    ok(k.stemPath(["hub", "pack.js"]).join("/") === "hub/pack", "stemPath pairs .js to folder");
    const en = await k.endorseTree(["hub", "pack"]);
    ok(en && en.n >= 1, "endorseTree signs stem data");
    await k.moveTree(["hub", "pack"], ["hub", "pack2"]);
    ok((await db.resolveText(["hub", "pack2", "a.txt"])) === "a", "moveTree relocates stem data");
    await k.revokeProgram(["hub", "pack.js"], { tree: true });
    await db.remove(["hub", "pack2"], { tree: true });
  }
  await db.writeText(["hub", "upload.js"], "LT.registerApp('upload', function(){});", { name: "upload" });
  ok(await k.canRun(["hub", "upload.js"]) && await k.launchMode(["hub", "upload.js"]) === "run", "hub .js runs without kind:app");
  ok(!(await k.isSeedApp(["hub", "upload.js"])), "upload.js is not a boot seed app");
  await k.install({ name: "upload.js", path: ["hub", "upload.js"] });
  ok((await k.listInstall()).find((e) => e.path[1] === "upload.js").name === "upload.js", "install keeps .js leaf name");
  await k.uninstall(["hub", "upload.js"]);
  await db.remove(["hub", "upload.js"]);
  await db.writeText(["hub", "engine", "mi", "pack1"], "//", { kind: "app", name: "pack1", shelf: ["MI"] });
  await k.install({ name: "pack1", path: ["hub", "engine", "mi", "pack1"] });
  ok((await k.listMenu()).some((e) => e.path[e.path.length - 1] === "pack1"), "MI package install pins menu");
  await k.uninstall(["hub", "engine", "mi", "pack1"]);
  ok(!(await k.listMenu()).some((e) => e.path[e.path.length - 1] === "pack1"), "unsign removes menu pin");
  await db.remove(["hub", "engine", "mi", "pack1"]);
  await db.remove(["hub", "engine", "mi", "readme"]);
  let runBound = false;
  try { await k.run(["profile", "x.txt"], { innerHTML: "" }, ["profile", "x.txt"]); } catch { runBound = true; }
  ok(runBound, "run rejects non-/hub");
  await k.ask({ path: ["profile", "doc.txt"], name: "doc.txt" });
  ok((await k.listServices()).some((s) => s.path[1] === "doc.txt"), "ask allows non-app autostart");
  ok(!(await k.listMenu()).some((s) => s.path[1] === "doc.txt"), "ask stance is not install");
  let bgDoc = false;
  try { await k.setBackground(["profile", "doc.txt"], true); } catch { bgDoc = true; }
  ok(bgDoc, "background rejects non-/hub");
  LT.ui.confirm = prevConfirm;
  await k.call("notify.stop");

  const bob = await LT.deriveIdentity(["bob", "bob", "bob"], "bob@x");
  await trust.setPeer(bob.traceid, bob.pubHex, ["friend"]);
  const msgPath = [...trust.chatPath(bob.traceid, bob.pubHex), "m1"];
  ok((await trust.accessAt(msgPath, bob.pubHex, { dir: "sup", jobRoot: "profile", peerMode: "E" })).ok, "chat via inherited dyad law");
  // DO NOT REGRESS: a home path answers with its owner; shared paths still need the tally.
  {
    const theirThread = ["profile", bob.traceid, bob.pubHex, LT.TO_SEG || "to", id.traceid, id.pubHex];
    const theirMsg = [...theirThread, "m1"];
    const bobHash = await k.blobs.put(U.utf8(U.canon({ from: bob.traceid, text: "hi", ts: 1 })));
    await k.ledger.claim(bob, theirMsg, bobHash);
    ok(trust.pathAuthor(theirMsg) === String(bob.pubHex).toLowerCase(), "pathAuthor = home pub, not addressee");
    ok(trust.pathAuthor(["hub", "x"]) === null, "non-home path has no author");
    const v = await trust.best(theirMsg);
    ok(v && v.hash === bobHash && v.votes === 1 && v.author === bob.pubHex, "home path best = owner claim");
    ok((await k.feed(theirThread)).some((m) => m.text === "hi"), "feed reads peer chat, no endorse");

    // Nobody speaks inside someone else's namespace, however many of them there are.
    const loud = await LT.deriveIdentity(["ld", "ld", "ld"], "ld@x");
    await trust.setPeer(loud.traceid, loud.pubHex, ["friend"]);
    await new Promise((r) => setTimeout(r, 2));
    await k.ledger.claim(loud, theirMsg, await k.blobs.put(U.utf8(U.canon({ text: "forged", ts: 2 }))));
    ok((await trust.best(theirMsg)).hash === bobHash, "outsider claim cannot outvote the home owner");

    // Owner revoke wins over its own older claim (no resurrection).
    await new Promise((r) => setTimeout(r, 2));
    await k.ledger.claim(bob, theirMsg, "");
    ok((await trust.best(theirMsg)) === null, "owner revoke clears a home path");

    // T no longer buys anyone a voice inside a home: it is a social mode, not a data one.
    const council = [...trust.home(), "council"];
    await trust.setPathTags(council, ["T:0:D:O:friend"]);
    const mineHash = await k.blobs.put(U.utf8("mine"));
    await k.ledger.claim(id, [...council, "c1"], mineHash);
    await new Promise((r) => setTimeout(r, 2));
    await k.ledger.claim(bob, [...council, "c1"], await k.blobs.put(U.utf8("theirs")));
    const cv = await trust.best([...council, "c1"]);
    ok(cv && cv.hash === mineHash && cv.author === id.pubHex,
      "a T law inside a home still answers with the home owner");
  }
  const stranger = await LT.deriveIdentity(["zz", "zz", "zz"], "zz@x");
  ok(!(await trust.accessAt(msgPath, stranger.pubHex, { dir: "sup", jobRoot: "profile", peerMode: "E" })).ok, "dyad fence");
  ok((await trust.tagsOf(bob.pubHex)).some((t) => LT.isThreadTag(t)), "contact seeds dyad people-tag");
  await trust.setPathTags(["contact", "live"], [":0:::"]);
  const liveLaw = await trust.pathTagsFor(["contact", "live", "x"]);
  ok(liveLaw && liveLaw.tags[0] && liveLaw.tags[0].freq === 0 && liveLaw.tags[0].tag === "friend",
    "freq-only fills parent roster");
  ok((await trust.accessAt(["contact", "live", "x"], bob.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" })).ok,
    "freq-only is not a new fence");

  const cfgPath = trust.configPartPath("port");
  ok((await trust.accessAt(cfgPath, bob.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" })).ok,
    "config shares via contact path-law");
  ok((await trust.accessAt(trust.configPartPath("openwith"), bob.pubHex, { dir: "sup", jobRoot: "profile", peerMode: "E" })).ok,
    "desk config shares via profile path-law");
  ok(!!(await trust.bestOwn(cfgPath)), "kernel config still self-signed");
  ok(!trust.isDiplomacyPath(trust.configPartPath("port")), "config is not a diplomacy claim");
  ok(trust.isDiplomacyPath(trust.policyPath()), "policy JSON is diplomacy");
  ok(trust.isDiplomacyPath(trust.peerPath(bob.traceid, bob.pubHex)), "peer folder is diplomacy");
  const capsPath = [...home, "config", "caps"];
  const capsAllow = await trust.accessAt(capsPath, bob.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" });
  ok(capsAllow.ok, "caps follows contact path-law");
  const epCaps = k.trust.stanceEpoch;
  await k.setConfig({ caps: { relay: { offer: true }, region: "HK" } });
  ok(k.trust.stanceEpoch > epCaps, "caps change bumps stance epoch");

  const carol = await LT.deriveIdentity(["ca", "ca", "ca"], "ca@x");
  const ghostPath = [...home, LT.TO_SEG || "to", carol.traceid, carol.pubHex, "m1"];
  await db.writeText(ghostPath, "hi");
  ok((await trust.accessAt(ghostPath, bob.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" })).ok,
    "no written law → inherit contact:friend");
  await trust.setPeer(carol.traceid, carol.pubHex, ["friend"]);
  ok(!(await trust.accessAt(ghostPath, bob.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" })).ok,
    "setPeer ::::p:carol fences other friends");
  ok((await trust.accessAt(ghostPath, carol.pubHex, { dir: "sup", jobRoot: "contact", peerMode: "E" })).ok,
    "counterpart still allowed");

  const eve = await LT.deriveIdentity(["ev", "ev", "ev"], "ev@x");
  const invHash = await k.blobs.putJSON({ traceid: "ev@x", tags: ["friend"] });
  await k.ledger.claim(eve, ["contact", "ev@x", eve.pubHex, "to", id.traceid, id.pubHex], invHash);
  const inc = await k.incomingTags();
  ok(inc.some((x) => x.pub === eve.pubHex && x.tag === "friend" && !x.mutual), "incoming invite on /to/");

  const svcPeer = await LT.deriveIdentity(["sv", "sv", "sv"], "service");
  await trust.setPeer("service", svcPeer.pubHex, ["friend"]);
  const clash = trust.peerPath("service", svcPeer.pubHex);
  ok(clash[3] === "to" && clash[4] === "service", "peer tid service lives under /to/");
  ok(!trust.isConfigPath(clash), "peer /to/service is not config");
  ok(!!(await trust.bestOwn(trust.configPartPath("port"))), "config/port intact after peer named service");

  const dave = await LT.deriveIdentity(["dv", "dv", "dv"], "dv@x");
  await trust.setPeer(dave.traceid, dave.pubHex, ["vip"]);
  await db.writeText(["contact", "note-view.txt"], "base");
  const dvHash = await k.blobs.put(U.utf8("vip-version"));
  await k.ledger.claim(dave, ["contact", "note-view.txt"], dvHash);
  const sel = await trust.selectorPubs({ tags: ["vip"], tids: [dave.traceid], keys: [dave.pubHex] });
  ok(sel.has(dave.pubHex), "selectorPubs resolves tag/tid/key");
  const dir = await trust.directory();
  ok(dir.people.some((p) => p.pub === dave.pubHex && p.tags.includes("vip") && p.tid === dave.traceid),
    "directory lists tagged peers");
  const insSel = await db.inspect(["contact", "note-view.txt"], { signers: { tags: ["vip"] } });
  ok(insSel.signer.some((c) => c.pub === dave.pubHex), "inspect signer list by tag");
  const bySigner = await db.resolveText(["contact", "note-view.txt"], { view: "signer", signers: { keys: [dave.pubHex] } });
  ok(bySigner === "vip-version", "resolve signer view by key");
  const byOwn = await db.resolveText(["contact", "note-view.txt"], { view: "own" });
  ok(byOwn === "base", "resolve own view");
  const byStranger = await db.resolveText(["contact", "note-view.txt"], { view: "stranger" });
  ok(byStranger === "vip-version", "resolve stranger view");

  {
    const t = new LT.Trust({ each() {} }, {}, { pubHex: id.pubHex });
    const jobs = t.consensusJobs(
      { paths: [{ path: "hub", mode: "E", freq: 10, xfer: "L", tag: "friend", raw: "E:10:L:O:friend" }] },
      { paths: [{ path: "hub", mode: "E", freq: 10, xfer: "D", tag: "dude", raw: "E:10:D:O:dude" }] }
    );
    ok(jobs.length === 1 && !jobs[0].autoBlob && jobs[0].xfer === "L",
      "consensusJobs: my L never OR-upgrades autoBlob from peer D");
    ok(LT.tagAtPolicy(
      { paths: [{ path: "book\nmed", mode: "E", freq: 1, xfer: "D", tag: "medic", raw: "E:1:D:O:medic" }] },
      ["book", "med", "x"]
    ) === "medic", "tagAtPolicy reads supplier roster at path");
  }

  await k.db.writeText([...home, "keep.txt"], "yes");
  const ins = await db.inspect([...home, "keep.txt"]);
  ok(ins.best && ins.best.hash && ins.own && ins.n >= 1, "PathDB.inspect: best + own + counts");
  ok(Array.isArray(ins.stranger) && Array.isArray(ins.voters), "inspect stranger/voters arrays");
  await k.setTraceid("ig2@x");
  ok(k.id.traceid === "ig2@x", "traceid changed");
  ok((await db.resolveText(["contact", "ig2@x", id.pubHex, "keep.txt"])) === "yes", "home migrated");
  ok((await db.resolveText([...home, "keep.txt"])) === undefined, "old home revoked");
  ok((await db.resolve(k.trust.configPartPath("selfMesh"))) !== undefined, "net config moved with home");
  ok((await db.resolve(k.trust.configPartPath("openwith"))) !== undefined, "profile config moved with home");
  await k.db.writeText(["contact", "ig2@x", id.pubHex, "stay.txt"], "stay");
  await k.setTraceid("ig3@x", { mode: "new" });
  ok(k.id.traceid === "ig3@x", "new traceid");
  ok((await db.resolveText(["contact", "ig2@x", id.pubHex, "stay.txt"])) === "stay", "new keeps old home");
  ok((await db.resolve(k.trust.configPartPath("port"))) !== undefined, "new home seeded");
  ok((await k.listTraceids()).includes("ig2@x") && (await k.listTraceids()).includes("ig3@x"), "listTraceids");

  const scope = await trust.pathTagsFor(["contact", "x"]);
  ok(scope && scope.at === "contact" && scope.tags[0].xfer === "D", "inherit contact law");

  await k.setConfig({ selfMesh: false });
  await trust.setPeer(id.traceid, id.pubHex, ["friend"]);
  k.port._jobs.clear();
  await k.port._seedTaggedPresence();
  ok(![...k.port._jobs.values()].some((j) => j.peer === id.pubHex), "no self jobs when selfMesh off");
  await k.setConfig({ selfMesh: true });
  k.p2p.listPresence = () => [{ sid: "s", pub: id.pubHex, traceid: id.traceid }];
  k.port._jobs.clear();
  await k.port._seedTaggedPresence();
  ok([...k.port._jobs.values()].some((j) => j.peer === id.pubHex), "self mirror when selfMesh on");

  const listing = await k.listStandard([]);
  const names = listing.map((e) => e.name).sort();
  ok(names.includes("hub") && names.includes("contact") && names.includes("profile")
    && names.includes("activity") && names.includes("store") && names.includes("topic") && names.includes("key")
    && !names.includes("notify") && !names.includes("book") && !names.includes("config"),
    "root listing seven user roots");
  const underMe = await k.listStandard(k.trust.home());
  ok(underMe.some((e) => e.name === "tag") && underMe.some((e) => e.name === "config"), "me has tag+config");
  ok(!underMe.some((e) => e.name === "service"), "no service folder under contact home");
  const dbSvc = k.svcList().db || [];
  ok(dbSvc.includes("inspect") && dbSvc.includes("resolveText") && dbSvc.includes("write"), "db svc mounted");
  ok((k.svcList().net || []).includes("snapshot") && (k.svcList().net || []).includes("need"), "net svc");
  ok((k.svcList().people || []).includes("directory"), "people svc");
  ok((k.svcList().people || []).includes("search") && (k.svcList().people || []).includes("ids"), "people search+ids");
  ok(LT.QR && LT.QR.parseCard("eus1/a@x/" + id.pubHex).pub === id.pubHex, "QR card parse");
  ok(LT.QR.parseCard("https://x.test/?card=eus1/a@x/" + id.pubHex).pub === id.pubHex, "QR parseCard URL ?card=eus1");
  ok(LT.QR.parseCard("https://x/profile/a@x/" + id.pubHex + "/social.json").pub === id.pubHex, "QR parseCard profile path URL");
  ok(LT.QR.parseCard("eus://contact/a@x/" + id.pubHex).pub === id.pubHex, "QR parseCard eus contact URL");
  ok(LT.QR.parseCard("https://example.com/hello") === null, "QR parseCard plain https is null");
  const card = LT.QR.packCard("a@x", id.pubHex);
  ok(LT.QR.svg(card, 120).includes("<rect"), "QR svg encodes");
  ok(LT.QR.encode(card).length >= 21, "QR matrix encodes");
  ok(typeof LT.Camera.open === "function" && LT.Camera.plugins().includes("qr"), "camera+qr plugin");
  ok(typeof window.qrcode === "function", "qrcodegen vendor");
  const qrPlug = LT.Camera.plugins().includes("qr");
  ok(qrPlug, "qr plugin registered");
  ok((k.svcList().camera || []).includes("open"), "camera svc mounted");
  ok(typeof LT.Sign.open === "function" && typeof LT.Sign.mount === "function", "Sign framework");
  ok((k.svcList().sign || []).includes("open"), "sign svc mounted");
  ok(typeof k.signOpen === "function", "kernel.signOpen");
  ok((await k.call("people.directory")).people, "people.directory");
  ok(Array.isArray(await k.call("net.denied")), "net.denied");
  ok(typeof k.on === "function" && typeof k.emit === "function" && typeof k.startSession === "function", "bus+session");
  ok(!(await k.listAutostart()).some((s) => s.path[1] === "ghostsvc"), "denied ask not on autostart list");
  ok(k.appStatePath("notify").join("/") === [...k.trust.profileHome(), "config", "notify"].join("/"), "appStatePath");
  ok(k.trust.configPartPath("caps").join("/") === [...k.trust.home(), "config", "caps"].join("/"), "caps is a config part");
  const viaSvc = await k.call("db.resolveText", [["contact", "note-view.txt"], { view: "own" }]);
  ok(viaSvc === "base", "db svc resolveText works");

  const nid = await k.call("notify.push", { id: "n1", title: "hello", body: "world", open: { path: ["hub", "engine", "port"], cmd: "retry-signal" } });
  ok(nid === "n1", "notify push id");
  const notes = await k.call("notify.list");
  ok(notes.some((r) => r.id === "n1" && r.mine && r.note.body === "world"), "notify list");
  await k.call("notify.mark", ["n1", "pushed"]);
  ok((await k.call("notify.list")).find((r) => r.id === "n1").seen.state === "pushed", "self-sign pushed");
  await k.call("notify.markInboxRead");
  ok((await k.call("notify.list")).find((r) => r.id === "n1").seen.state === "read", "inbox view marks read");
  await k.call("notify.push", { id: "n1", title: "hello2", body: "again" });
  const nsvc = k._svc.get("notify");
  ok(nsvc._pendingToast(await k.call("notify.list")).some((r) => r.id === "n1"), "new hash toasts again");
  let pendingCall = "";
  try { await k.call("notify._pendingToast"); } catch (e) { pendingCall = String(e.message || e); }
  ok(/private/.test(pendingCall), "call rejects notify._pendingToast");
  const strId = await k.call("notify.push", ["title-ops", "body-ops"]);
  ok((await k.call("notify.list")).some((r) => r.id === strId && r.note.title === "title-ops" && r.note.body === "body-ops"), "push string form");
  await k.call("notify.removeMine", strId);
  ok(await k.call("notify.removeMine", "n1"), "sender can delete");
  ok(!(await k.call("notify.list")).some((r) => r.id === "n1"), "gone after sender revoke");

  const inboxAt = (nid) => [...k.trust.activityHome(), "notify", nid];
  await k.call("notify.push", { id: "n2", title: "keep" });
  const n2 = await db.inspect(inboxAt("n2"));
  const bobId = bob;
  await k.ledger.claim(bobId, inboxAt("n2"), n2.best.hash, n2.best.meta || "", Date.now() + 1);
  ok(await k.call("notify.removeMine", "n2"), "self revoke");
  ok((await k.call("notify.list")).some((r) => r.id === "n2" && !r.mine), "other signer keeps notice");

  await k.call("notify.push", { id: "old-n", title: "old" });
  const old = await db.claimOf(inboxAt("old-n"), id.pubHex);
  await k.ledger.claim(id, inboxAt("old-n"), old.hash, old.meta || "", Date.now() - 25 * 3600 * 1000);
  await k.call("notify.gc");
  const oldIns = await db.inspect(inboxAt("old-n"));
  ok(!oldIns.best || !oldIns.best.hash, "gc self-signed >24h");

  await k.call("notify.push", { id: "old-b", title: "bob-old" });
  const ob = await db.inspect(inboxAt("old-b"));
  await k.call("notify.removeMine", "old-b");
  await k.ledger.claim(bob, inboxAt("old-b"), ob.best.hash, ob.best.meta || "", Date.now() - 25 * 3600 * 1000);
  ok((await k.call("notify.list")).some((r) => r.id === "old-b"), "other old claim listed");
  await k.call("notify.gc");
  ok(!(await k.call("notify.list")).some((r) => r.id === "old-b"), "gc any signer >24h");

  await k.call("notify.setSweep", false);
  ok(!(await k.call("notify.sweepOn")), "sweep setting off");
  await k.call("notify.push", { id: "keep-old", title: "stay" });
  const ko = await db.claimOf(inboxAt("keep-old"), id.pubHex);
  await k.ledger.claim(id, inboxAt("keep-old"), ko.hash, ko.meta || "", Date.now() - 25 * 3600 * 1000);
  await k.call("notify.gc");
  ok((await k.call("notify.list")).some((r) => r.id === "keep-old"), "sweep off keeps old");
  await k.call("notify.setSweep", true);
  ok(await k.call("notify.sweepOn"), "sweep default-on restored");
  ok(!(await k.call("notify.list")).some((r) => r.id === "keep-old"), "sweep on gcs old");
  ok((k.svcList().notify || []).includes("push"), "notify svc mounted by shell");

  ok(LT.Vault && LT.Vault.PIN_MIN === 4, "PIN min 4");
  let pinThrew = false;
  try { LT.Vault.assertPin("12"); } catch { pinThrew = true; }
  ok(pinThrew, "short PIN rejected");
  ok(LT.Vault.assertPin("1234") === "1234", "PIN 4 ok");
  const a = await LT.deriveIdentity(["aa", "bb", "cc"], "a@x");
  const b = await LT.deriveIdentity(["aa", "bb", "cd"], "b@x");
  const same = await LT.deriveIdentity(["aa", "bb", "cc"], "c@x");
  ok(a.pubHex !== b.pubHex, "different answers → different store");
  ok(a.pubHex === same.pubHex, "same answers → same store (traceid is alias)");
  const rec = await LT.Vault.wrap(a, "abcd");
  const opened = await LT.Vault.unwrap(rec, "abcd");
  ok(opened.pubHex === a.pubHex, "wrap/unwrap");
  let wrong = false;
  try { await LT.Vault.unwrap(rec, "abce"); } catch (e) { wrong = String(e.message) === "wrong PIN"; }
  ok(wrong, "wrong PIN fails unwrap");
  ok(typeof LT.Vault.stamp === "function" && typeof LT.Vault.openBytes === "function", "stamp/openBytes");
  const packedBytes = await LT.Vault.wrapBytes("abcd", new Uint8Array([9, 8, 7]));
  const openedBytes = await LT.Vault.openBytes(packedBytes, "abcd");
  ok(openedBytes[1] === 8, "wrapBytes/openBytes");
  let dekWrong = false;
  try { await LT.Vault.openBytes(packedBytes, "abce"); } catch (e) { dekWrong = String(e.message) === "wrong PIN"; }
  ok(dekWrong, "openBytes wrong PIN");
  ok(typeof LT.Restore.packages === "function" && typeof LT.Vault.rekey === "function" && typeof LT.Vault.markSeen === "function", "per-key PIN API");
  ok(LT.Restore.caption({ tid: "a@x", suffix: "abcdefgh", locked: true }).indexOf("sealed") >= 0, "caption sealed");
  const packed = LT.Restore.packVal(new Uint8Array([1, 2, 3]));
  const back = LT.Restore.unpackVal(packed);
  ok(back instanceof Uint8Array && back[2] === 3, "pack bytes");
  ok(LT.Restore.unpackVal(LT.Restore.packVal({ z: 1 })).z === 1, "pack json");
  ok(LT.Restore.estimateMs(100, 12000) >= 800, "estimate floor");

  function memLockDb() {
    const m = new Map();
    return {
      close() {},
      transaction() {
        const tx = { oncomplete: null, onerror: null };
        tx.objectStore = () => ({
          put(v, k) {
            m.set(k, v);
            queueMicrotask(() => tx.oncomplete && tx.oncomplete());
          },
          get(k) {
            const r = { result: m.get(k), onsuccess: null, onerror: null };
            queueMicrotask(() => r.onsuccess && r.onsuccess());
            return r;
          },
        });
        return tx;
      },
      _m: m,
    };
  }
  const cTree = await LineTree.open({ backend: "memory" });
  const bTree = await LineTree.open({ backend: "memory" });
  const lTree = await LineTree.open({ backend: "memory" });
  await cTree.set(["p", "a"], { n: 1 });
  await bTree.set(["blob", "x"], U.utf8("hi"));
  await lTree.set(["need", "public", "clip.bin"], { path: "public\nclip.bin", subtree: false, ts: 1 });
  const lockDb = memLockDb();
  const trees = { claims: cTree, blobs: bTree, local: lTree };
  const idSeal = await LT.deriveIdentity(["seal", "me", "now"], "seal@x");
  await LT.Restore.seal(idSeal, { trees, lockDb });
  ok((await cTree.count()) === 0 && (await bTree.count()) === 0, "seal clears plaintext");
  // What you are hunting for is as telling as what you hold, so lockout must take it too.
  ok((await lTree.count()) === 0, "seal clears the need queue");
  ok(lockDb._m.get("_meta") && lockDb._m.get("_meta").n >= 1, "seal wrote chunks");
  await LT.Restore.thaw(idSeal, { trees, lockDb });
  ok((await cTree.get(["p", "a"])).n === 1, "thaw claims");
  ok(U.text(await bTree.get(["blob", "x"])) === "hi", "thaw blobs");
  ok((await lTree.get(["need", "public", "clip.bin"])).path === "public\nclip.bin", "thaw need queue");
  ok(typeof k.halt === "function", "kernel.halt");

  // HTTP Basic on a carry lane: signed doc stays clean; secrets live device-local only.
  {
    const credAt = {
      base: "https://upload.example.com/put",
      method: "PUT",
      user: "alice",
      pass: "s3cr3t",
    };
    const credLane = {
      kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: true, at: credAt,
    };
    const laneKey = LT.Carry.laneKey(credLane);
    const carryCur = await k.readConfigPart("carry");
    const peerOpen = carryCur.lanes.filter((l) => !(l.kind === "http" && l.upto === 0));
    const next = Object.assign({}, carryCur, { lanes: [...peerOpen, credLane] });
    await k.writeConfigPart("carry", next);

    const carryPath = trust.configPartPath("carry");
    const signedClaim = await trust.bestOwn(carryPath);
    const signedDoc = await k.blobs.getJSON(signedClaim.hash);
    const hasCreds = (o) => {
      if (!o || typeof o !== "object") return false;
      if (Object.prototype.hasOwnProperty.call(o, "user") || Object.prototype.hasOwnProperty.call(o, "pass")) return true;
      for (const v of Object.values(o)) if (hasCreds(v)) return true;
      return false;
    };
    ok(!hasCreds(signedDoc), "signed carry ledger doc has no user or pass");
    ok(!hasCreds(await k.readConfigPart("carry")), "readConfigPart carry has no user or pass");

    const secrets = await k._readLaneSecrets();
    ok(secrets[laneKey] && secrets[laneKey].user === "alice" && secrets[laneKey].pass === "s3cr3t",
      "lane credentials stored device-locally under laneKey");

    k.config = await k.resolveConfig();
    const merged = k.config.carry.lanes.find((l) => LT.Carry.laneKey(l) === laneKey);
    ok(merged && merged.at.user === "alice" && merged.at.pass === "s3cr3t",
      "resolveConfig merges credentials back onto the lane");

    const status = await k.call("carry.status");
    ok(!hasCreds(status), "carry.status never emits user or pass");
    const statusLane = status.lanes.find((l) => LT.Carry.laneKey(l) === laneKey);
    ok(statusLane && statusLane.hasSecret, "carry.status reports hasSecret without exposing creds");

    await k.writeConfigPart("carry", Object.assign({}, carryCur, { lanes: peerOpen }));
    const secretsAfter = await k._readLaneSecrets();
    ok(!secretsAfter[laneKey], "deleting the lane removes its stored secret");
    k.config = await k.resolveConfig();
  }

  // MI (OS): endpoints never carry keys; keys are host-local; packages install as agents with
  // their own policy; agents self-update, spawn clamped children, revert their own claims.
  {
    ok(!!LT.SOURCES["hub/engine/mi.js"] && !!LT.Mi, "mi source + OS module registered");
    ok((await k.call("mi.list")).length === 0, "no agents until the user installs");
    const official = (await k.call("mi.endpoints")).find((e) => e.id === "openrouter");
    ok(official && official.on && official.hasSecret && String(official.model) === "openrouter/free", "official OpenRouter is the default endpoint");
    ok(!(await k.call("mi.endpoints")).some((e) => e.kind === "device"), "on-device endpoint stays unlisted without host capability ai");
    ok(String(await k.local.get(["mi", "ep", "openrouter"]) || "").indexOf("sk-or-v1-") === 0, "official key stays device-local");
    const epId = "ep-test-1";
    const apiKey = "sk-test-secret-key-material";
    await k.call("mi.setEndpoints", { endpoints: [{
      id: epId, label: "Test OpenAI", kind: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-4o-mini", on: true,
    }] });
    await k.call("mi.setKey", { id: epId, key: apiKey });
    const epPath = [...LT.miRoot(trust.activityHome()), "endpoints.json"];
    const signedClaim = await trust.bestOwn(epPath);
    const signedDoc = await k.blobs.getJSON(signedClaim.hash);
    const hasKeyMaterial = (o) => {
      if (!o || typeof o !== "object") return false;
      if (typeof o === "string" && /sk-|api[_-]?key|secret|password|Bearer/i.test(o)) return true;
      for (const [k2, v] of Object.entries(o)) {
        if (/^(key|apiKey|secret|pass|token|authorization)$/i.test(k2)) return true;
        if (typeof v === "string" && (v === apiKey || /^sk-/.test(v))) return true;
        if (hasKeyMaterial(v)) return true;
      }
      return false;
    };
    ok(!hasKeyMaterial(signedDoc), "signed endpoints doc has no key material");
    ok((await trust.pathTagsFor(epPath)).cut, "endpoints live under the cut MI root");
    ok((await k.local.get(["mi", "ep", epId])) === apiKey, "endpoint key stored device-locally under id");

    const list = await k.call("mi.endpoints");
    const row = list.find((e) => e.id === epId);
    ok(row && row.hasSecret, "mi.endpoints reports hasSecret");
    ok(row && !("key" in row) && !("apiKey" in row) && !hasKeyMaterial(row), "mi.endpoints never carries key");

    ok((k.catalog({ readOnly: true }).cmds || []).some((c) => c.key === "mi.endpoints"), "mi.endpoints in readOnly catalog");
    ok(!(k.catalog({ readOnly: true }).cmds || []).some((c) => c.key === "mi.prompt"), "mi.prompt not in readOnly catalog");

    const prevFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({
      choices: [{ message: { content: "ok" } }],
    }) });

    let missEp = "";
    try { await k.call("mi.prompt", { endpointId: "missing", messages: [{ role: "user", content: "hi" }] }); }
    catch (e) { missEp = String(e.message || e); }
    ok(/endpoint not found/i.test(missEp), "unknown endpoint error is distinct");

    await k.local.del(["mi", "ep", epId]);
    let missKey = "";
    try { await k.call("mi.prompt", { endpointId: epId, messages: [{ role: "user", content: "hi" }] }); }
    catch (e) { missKey = String(e.message || e); }
    ok(/no key/i.test(missKey), "missing key error is distinct");
    ok(missEp !== missKey, "endpoint vs key errors differ");

    await k.local.set(["mi", "ep", epId], apiKey);
    const out = await k.call("mi.prompt", { endpointId: epId, messages: [{ role: "user", content: "hi" }] });
    ok(out && out.text === "ok" && Array.isArray(out.toolCalls), "stubbed prompt returns normalized result");

    globalThis.fetch = prevFetch;

    // Packages → agents. Policy comes from the package; sensors can never be pre-allowed.
    const G = LT.Gate;
    const agentApp = (aid) => ({ path: ["hub", "engine", "mi", aid], name: aid, key: "hub/engine/mi/" + aid });
    const asAgent = (aid, ref, p) => G.exec(k, agentApp(aid), "call", [ref, p == null ? null : p]);
    const a1 = await k.call("mi.create", { from: LT.miPackagePath("mi2"), id: "scout" });
    ok(a1.id === "scout" && LT.Mi.isAgent(k, ["hub", "engine", "mi", "scout"]), "package installs as an agent identity");
    ok(a1.workspace.join("/") === [...LT.miRoot(trust.activityHome()), "scout"].join("/"), "agent workspace under MI root");
    ok(a1.reach.write.join(",") === "@workspace" && a1.reach.read.includes("*"), "reach from package");
    ok(a1.access.camera === "ask", "sensors stay ask");
    const insRow = k._installRow(["hub", "engine", "mi", "scout"]);
    ok(insRow && insRow.menu === false && insRow.autostart == null, "agent install row: no pin, no stance");
    ok(await k.canRun(["hub", "engine", "mi", "scout"]), "agent path is runnable (runs /hub/mi)");
    const forged = await k.call("mi.create", { name: "Forged", access: { camera: "allow" }, reach: { read: ["*"], write: ["*"] } });
    ok(forged.access.camera === "ask", "inline spec cannot pre-allow camera");

    // Reach: inside workspace ok, outside refused, path-less writes refused when write reach is limited.
    const ws = a1.workspace;
    await asAgent("scout", "db.writeText", [[...ws, "note.md"], "hi"]);
    ok((await db.resolveText([...ws, "note.md"])) === "hi", "agent writes inside its workspace");
    let reachErr = "";
    try { await asAgent("scout", "db.writeText", [["hub", "scout-was-here"], "x"]); } catch (e) { reachErr = e.name; }
    ok(reachErr === "PermissionDenied" && (await db.resolveText(["hub", "scout-was-here"])) === undefined, "write outside reach refused");
    let cfgErr = "";
    try { await asAgent("scout", "app.install", [{ name: "x", path: "hub/x" }]); } catch (e) { cfgErr = e.name; }
    ok(cfgErr === "PermissionDenied", "write outside reach refused for OS paths too");
    ok((await G.records(k, ["hub", "engine", "mi", "scout"])).some((r) => r.cap === "reach" && !r.ok), "refusal lands in the agent's records");

    // Self-update, caller stamping, and no reaching into other agents.
    await asAgent("scout", "mi.update", { instructions: "Be brief.", routines: [{ name: "daily", prompt: "summarize", at: "09:00" }] });
    const self = await asAgent("scout", "mi.self");
    ok(self.instructions === "Be brief." && self.routines.length === 1 && self.routines[0].at === "09:00", "agent rewrites its own profile");
    let crossErr = "";
    try { await asAgent("scout", "mi.update", { id: forged.id, instructions: "pwned" }); } catch (e) { crossErr = e.name; }
    ok(crossErr === "PermissionDenied", "agent cannot edit an unrelated agent");
    let epErr = "";
    try { await asAgent("scout", "mi.setEndpoints", { endpoints: [] }); } catch (e) { epErr = e.name; }
    ok(epErr === "PermissionDenied", "agents cannot touch endpoints");

    // Spawn: child gets at most the parent's permissions; parent manages it.
    const child = await asAgent("scout", "mi.create", { name: "Helper", reach: { read: ["*"], write: ["*", "hub"] }, access: { net: "allow" } });
    ok(child.parent === "scout", "child knows its parent");
    ok(child.reach.write.join(",") === "@workspace", "child write reach clamped to parent");
    await asAgent("scout", "mi.update", { id: child.id, description: "kid" });
    ok((await k.call("mi.get", { id: child.id })).description === "kid", "parent manages its child");
    await G.setPolicy(k, ["hub", "engine", "mi", "scout"], { net: "deny" });
    const child2 = await asAgent("scout", "mi.create", { name: "Helper Two", access: { net: "allow" } });
    ok(child2.access.net === "deny", "child cannot have network its parent lacks");
    await G.setPolicy(k, ["hub", "engine", "mi", "scout"], { net: "allow" });

    // Checkpoint revert: own previous claim comes back.
    const notePath = [...ws, "note.md"];
    const prevClaim = (await k.ledger.at(notePath.join("\n"))).find((c) => c.pub === id.pubHex);
    await asAgent("scout", "db.writeText", [notePath, "changed"]);
    await asAgent("scout", "mi.revert", { writes: [{ path: notePath, prev: { hash: prevClaim.hash, meta: prevClaim.meta } }] });
    ok((await db.resolveText(notePath)) === "hi", "revert restores the previous content");
    const outRev = await asAgent("scout", "mi.revert", { writes: [{ path: ["hub", "engine", "filer"], prev: null }] });
    ok(outRev[0] && outRev[0].ok === false && (await db.resolveText(["hub", "engine", "filer"])) !== undefined, "revert honors write reach");

    // Model gateway: agent's own endpoint; network is the agent's Network switch.
    const prevFetch2 = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "ok" } }] }) });
    const said = await asAgent("scout", "mi.prompt", { messages: [{ role: "user", content: "hi" }] });
    ok(said && said.text === "ok", "agent reaches the model through the OS gateway");
    await G.setPolicy(k, ["hub", "engine", "mi", "scout"], { net: "deny" });
    let netErr = "";
    try { await asAgent("scout", "mi.prompt", { messages: [] }); } catch (e) { netErr = e.name; }
    ok(netErr === "PermissionDenied", "Network off = no model calls");
    await G.setPolicy(k, ["hub", "engine", "mi", "scout"], { net: "allow" });
    let appErr = "";
    try { await G.exec(k, { path: ["hub", "worldtalk"], name: "worldtalk", key: "hub/worldtalk" }, "call", ["mi.prompt", { messages: [] }]); }
    catch (e) { appErr = e.name; }
    ok(appErr === "PermissionDenied", "ordinary apps cannot spend model keys");
    globalThis.fetch = prevFetch2;

    // Publish (user only) and remove (cascades to children, forgets policy).
    const pub = await k.call("mi.publish", { id: "scout", as: "scout-pack" });
    const packed = await db.resolveJSON(pub.path);
    ok(packed && packed.instructions === "Be brief." && !hasKeyMaterial(packed) && !("workspace" in packed), "publish shares profile, not workspace or keys");
    ok((await k.call("mi.packages")).some((p) => p.path.join("/") === pub.path.join("/")), "published package is listed");
    let pubErr = "";
    try { await asAgent("scout", "mi.publish", { id: "scout" }); } catch (e) { pubErr = e.name; }
    ok(pubErr === "PermissionDenied", "agents do not publish to /hub themselves");
    await k.call("mi.remove", { id: "scout", workspace: true });
    const left = (await k.call("mi.list")).map((x) => x.id);
    ok(!left.includes("scout") && !left.includes(child.id) && !left.includes(child2.id), "remove cascades to children");
    ok(!k._installRow(["hub", "engine", "mi", "scout"]) && (await G.policy(k, ["hub", "engine", "mi", "scout"])).reach == null, "remove forgets install row and policy");
    await k.call("mi.remove", { id: forged.id, workspace: true });
    await db.remove(pub.path);

    const prevNative = globalThis.EUSNative;
    let nativeBody = null;
    globalThis.EUSNative = {
      invoke: async (method, params) => {
        if (method === "info") return { capabilities: ["ai"] };
        if (method === "ai.generate") { nativeBody = params; return { text: "on-device" }; }
        throw new Error("unexpected " + method);
      },
    };
    k.emit("identity");
    const withAI = await k.call("mi.endpoints");
    const device = withAI.find((e) => e.id === "device");
    ok(device && device.kind === "device" && device.label === "On-device" && device.on, "host capability ai lists On-device");
    ok(withAI.filter((e) => e.on)[0].id === "openrouter", "OpenRouter stays the default ahead of on-device");
    const saidN = await k.call("mi.prompt", {
      endpointId: "device",
      maxTokens: 128,
      temperature: 0.4,
      messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "hi" }, { role: "assistant", content: "hello" }],
    });
    ok(saidN && saidN.text === "on-device" && Array.isArray(saidN.toolCalls) && saidN.toolCalls.length === 0, "native wire returns text");
    ok(nativeBody && nativeBody.instructions === "Be brief." && nativeBody.messages.length === 2
      && nativeBody.messages[0].role === "user" && nativeBody.messages[0].content === "hi"
      && nativeBody.messages[1].role === "assistant" && nativeBody.maxTokens === 128 && nativeBody.temperature === 0.4,
      "native wire flattens instructions and transcript");
    let imgErr = "";
    try {
      await k.call("mi.prompt", { endpointId: "device", messages: [{ role: "user", content: [{ type: "text", text: "see" }, { type: "image_url", image_url: { url: "data:image/png;base64,QQ==" } }] }] });
    } catch (e) { imgErr = String(e.message || e); }
    ok(imgErr === "On-device model is text-only", "image on the native wire asks callers to fall back");
    let toolErr = "";
    try {
      await k.call("mi.prompt", { endpointId: "device", messages: [{ role: "user", content: "hi" }], tools: [{ type: "function", function: { name: "x" } }] });
    } catch (e) { toolErr = String(e.message || e); }
    ok(toolErr === "On-device model is text-only", "tools on the native wire ask callers to fall back");
    await k.call("mi.create", { name: "Pocket", id: "pocket", endpointId: "device" });
    await G.setPolicy(k, ["hub", "engine", "mi", "pocket"], { net: "deny" });
    const pocketSaid = await asAgent("pocket", "mi.prompt", { messages: [{ role: "user", content: "hi" }] });
    ok(pocketSaid && pocketSaid.text === "on-device", "on-device model needs no Network cap");
    ok((await G.records(k, ["hub", "engine", "mi", "pocket"])).some((r) => r.op === "mi.prompt" && r.ok && r.cap === "device"), "on-device use is recorded in the MI log");
    await k.call("mi.remove", { id: "pocket", workspace: true });
    globalThis.EUSNative = {
      invoke: async (method) => (method === "info" ? { capabilities: ["notify.local"] } : {}),
    };
    k.emit("identity");
    ok(!(await k.call("mi.endpoints")).some((e) => e.kind === "device"), "unavailable host does not list on-device");
    if (prevNative) globalThis.EUSNative = prevNative;
    else delete globalThis.EUSNative;

    await k.call("mi.setEndpoints", { endpoints: [] });
    ok(!(await k.local.get(["mi", "ep", epId])), "deleting endpoint removes its device-local key");
    ok(!(k.catalog({ readOnly: true }).cmds || []).some((c) => c.key === "mi.setEndpoints"),
      "mi.setEndpoints is not offered as read-only");
  }

  // Circle: my contacts' vouch lists, per tag of mine. Vouch: only shared tags, only my word.
  // Tags: presets adopt their laws once; one tag's clock is edited without touching the rest.
  {
    const mk = (a, tid) => LT.deriveIdentity([a, a, a], tid);
    const B = await mk("cb", "cb@x"), C = await mk("cc", "cc@x"), D = await mk("cd", "cd@x"), X = await mk("cx", "cx@x");
    await k.call("people.set", [B.traceid, B.pubHex, ["friend"]]);
    await k.call("people.set", [C.traceid, C.pubHex, ["friend"]]);
    await k.call("people.set", [D.traceid, D.pubHex, ["work"]]);
    const mine = await trust._authorJSON(trust.vouchPath());
    ok(mine && mine.people[B.pubHex] && mine.people[C.pubHex] && !mine.people[D.pubHex], "vouch lists only shared tags");
    ok(mine.share.includes("friend") && mine.share.includes("hub") && !mine.share.includes("work"), "default shared tags from presets");
    const vouch = async (who, people) => {
      const h = await k.blobs.putJSON({ share: ["friend", "hub"], people });
      await k.ledger.claim(who, ["contact", who.traceid, who.pubHex, "vouch"], h);
    };
    await vouch(B, { [X.pubHex]: { tid: X.traceid, tags: ["friend"] } });
    await vouch(C, { [X.pubHex]: { tid: X.traceid, tags: ["friend", "hub"] } });
    const forged = await k.blobs.putJSON({ people: { [X.pubHex]: { tags: ["friend"] } } });
    await k.ledger.claim(B, ["contact", D.traceid, D.pubHex, "vouch"], forged);
    const c = await k.call("people.circle", [X.pubHex, X.traceid]);
    ok(c.people >= 3 && c.heard === 2 && c.vouchers.length === 2, "circle counts vouchers and who was heard (forged doc ignored)");
    const fr = c.scopes.find((s) => s.tag === "friend");
    const wk = c.scopes.find((s) => s.tag === "work");
    ok(fr && fr.size >= 2 && fr.vouch.length === 2 && fr.heard === 2, "friend scope: both friends vouch");
    ok(wk && wk.size === 1 && wk.vouch.length === 0 && wk.heard === 0, "work scope: silent, not distrust");
    ok(c.tally.friend === 2 && c.tally.hub === 1, "tally of their tags");
    ok(c.suggest.join(",") === "friend", "suggest = majority of vouchers");
    ok(c.mine.length === 0 && c.mutual === null, "stranger: no tags, no mutual yet");
    const live = await trust.circle(X.pubHex, { rosters: (p) => (p === D.pubHex ? { work: [{ pub: X.pubHex }] } : null) });
    ok(live.vouchers.length === 3 && live.scopes.find((s) => s.tag === "work").vouch.length === 1, "live rosters count too");
    await k.call("people.share", ["work", true]);
    ok((await trust._authorJSON(trust.vouchPath())).people[D.pubHex], "sharing a tag lists its members");
    await k.call("people.share", ["work", false]);

    const lawsOf = async (tag) => ((await k.call("people.tags")).find((r) => r.tag === tag) || { laws: [] }).laws;
    ok((await k.call("people.tags")).find((r) => r.tag === "hub").preset.label === "Hub provider", "presets listed before use");
    ok(!(await lawsOf("hub")).length, "preset laws wait for first use");
    await k.call("people.set", [X.traceid, X.pubHex, ["hub"]]);
    const hubLaw = (await lawsOf("hub")).find((l) => l.path.join("/") === "hub");
    ok(hubLaw && hubLaw.freq === 3600 && hubLaw.xfer === "D", "first hub provider adopts the preset law");
    ok((await trust.readPolicyDoc()).hub.some((s) => s.endsWith(":friend")), "adopting keeps the other tags at that path");
    await k.call("people.setLaw", [["hub"], "hub", { freq: 900 }]);
    ok((await lawsOf("hub"))[0].freq === 900, "setLaw edits one tag's clock");
    await k.call("people.setLaw", [["profile"], "work", { freq: 86400 }]);
    ok((await lawsOf("work")).some((l) => l.path[0] === "profile" && l.freq === 86400), "setLaw adds a law for a label tag");
    await k.call("people.setLaw", [["hub"], "hub", null]);
    await k.call("people.setLaw", [["profile"], "work", null]);
    ok(!(await lawsOf("hub")).length && (await trust.readPolicyDoc()).hub.some((s) => s.endsWith(":friend")), "setLaw null removes only that tag");
    await k.call("people.set", [B.traceid, B.pubHex, ["friend", "hub"]]);
    ok(!(await lawsOf("hub")).length, "a removed preset law is not re-adopted");
    for (const p of [B, C, D, X]) await trust.setPeer(p.traceid, p.pubHex, []);
    await trust.publishVouch();
  }

  // Topic: one subject path for everyone, author-bound content, hearts weighted by trust.
  {
    const mk = (a, tid) => LT.deriveIdentity([a, a, a], tid);
    const F = await mk("tf", "tf@x"), S = await mk("ts", "ts@x"), Q = await mk("tq", "tq@x");
    await k.call("people.set", [F.traceid, F.pubHex, ["friend"]]);
    ok((await trust.readPolicyDoc()).topic.some((s) => s.endsWith(":friend")), "topic root has the friend law");
    const mine = await k.call("topic.post", { subject: "  Taipei   Food ", text: "best beef noodles?" });
    ok(mine.path.join("/") === "topic/taipei food/" + mine.seg && LT.Topic.isPost(mine.seg), "subject normalises to one path");
    const foreign = async (who, parent, body) => {
      const seg = String(Date.now()).padStart(14, "0") + "-" + who.pubHex.slice(0, 12) + "-ab" + Math.floor(Math.random() * 90 + 10);
      const path = [...parent, seg];
      await k.ledger.claim(who, path, await k.blobs.putJSON(Object.assign({ v: 1, from: who.traceid, ts: Date.now() }, body)));
      return path;
    };
    const sPost = await foreign(S, ["topic", "taipei food"], { subject: "Taipei food", text: "stranger's take" });
    const reply = await k.call("topic.post", { parent: mine.path, text: "deep reply" });
    const deep = await k.call("topic.post", { parent: reply.path, text: "deeper still" });
    ok(deep.depth === 3 && deep.path.length === 5, "replies nest to any depth");
    const forged = await k.blobs.putJSON({ v: 1, from: "evil", ts: Date.now(), text: "rewritten" });
    await k.ledger.claim(S, mine.path, forged);
    ok((await k.call("topic.get", { path: mine.path })).text === "best beef noodles?", "only the author's claim is the content");
    await k.ledger.claim(S, mine.path, "");
    await k.ledger.claim(F, sPost, (await k.ledger.at(sPost.join("\n")))[0].hash);
    await k.ledger.claim(Q, sPost, (await k.ledger.at(sPost.join("\n"))).find((c) => c.pub === S.pubHex).hash);
    const sCard = await k.call("topic.get", { path: sPost });
    ok(sCard.hearts === 2 && sCard.heartWeight === 5, "hearts: friend weighs 4, stranger 1");
    await k.call("topic.heart", { path: sPost });
    ok((await k.call("topic.get", { path: sPost })).hearted, "heart is an endorse");
    await k.call("topic.heart", { path: sPost, on: false });
    ok(!(await k.call("topic.get", { path: sPost })).hearted, "unheart");
    let ownErr = "";
    try { await k.call("topic.heart", { path: mine.path }); } catch (e) { ownErr = String(e.message); }
    ok(/your own/.test(ownErr), "no hearting yourself");
    const lv = await k.call("topic.list", { path: ["topic", "taipei food"], scope: "all" });
    ok(lv.items.length === 2, "two authors, one subject");
    ok((await k.call("topic.list", { path: ["topic", "taipei food"], scope: "mine" })).items.every((c) => c.author.pub === id.pubHex), "scope mine");
    const world = await k.call("topic.list", { path: ["topic", "taipei food"], scope: "world" });
    ok(world.items.length === 1 && world.items[0].author.pub === S.pubHex, "scope world = people I have not tagged");
    ok((await k.call("topic.list", { path: ["topic", "taipei food"], scope: "all", sort: "hearts" })).items[0].seg === sCard.seg, "sort by hearts");
    const subs = await k.call("topic.list", { path: ["topic"], scope: "all" });
    const sub = subs.items.find((x) => x.seg === "taipei food");
    ok(sub && sub.posts === 2 && sub.title, "subject card counts posts across authors");
    const withMedia = await k.call("topic.post", { parent: mine.path, media: [{ mime: "audio/mp4", bytes: new Uint8Array([1, 2, 3]), dur: 2 }] });
    ok(withMedia.media[0].mime === "audio/mp4" && (await k.call("topic.media", { path: withMedia.path, i: 0 })).length === 3, "voice-only reply");
    const th = await k.call("topic.thread", { path: mine.path, depth: 3, scope: "all" });
    ok(th.some((c) => c.children && c.children.some((d) => d.text === "deeper still")), "thread walks depth");
    const who = await k.call("topic.person", { pub: S.pubHex });
    ok(who.posts === 1 && who.imp.vouch === 0 && who.recent[0].text === "stranger's take", "起底 a stranger");
    ok((await k.call("topic.search", { q: "noodles" })).posts.some((c) => c.seg === mine.seg), "search finds words");
    ok(mine.kind === "note" && withMedia.kind === "voice", "kind inferred: note, voice");
    const poll = await k.call("topic.post", { kind: "poll", parent: ["topic", "taipei food"], text: "Best night market?", poll: { options: ["Raohe", "Shilin", "Ningxia"] } });
    let pollErr = "";
    try { await k.call("topic.post", { kind: "poll", subject: "x", poll: { options: ["only one"] } }); } catch (e) { pollErr = String(e.message); }
    ok(/two choices/.test(pollErr), "poll needs two choices");
    await k.call("topic.touch", { path: poll.path, vote: 2 });
    const sVote = await k.blobs.putJSON({ vote: 2, ts: Date.now() });
    await k.ledger.claim(S, [...poll.path, ".r", S.pubHex], sVote);
    await k.ledger.claim(Q, [...poll.path, ".r", S.pubHex], await k.blobs.putJSON({ vote: 0 }));
    let pc = await k.call("topic.get", { path: poll.path });
    ok(pc.touch.votes[2] === 2 && !pc.touch.votes[0] && pc.touch.mine.vote === 2, "votes: one per person, only their own record counts");
    await k.call("topic.touch", { path: poll.path, vote: 0 });
    pc = await k.call("topic.get", { path: poll.path });
    ok(pc.touch.votes[0] === 1 && pc.touch.votes[2] === 1, "changing my vote moves it");
    ok(pc.replies === 0, "votes are not replies");
    const ev = await k.call("topic.post", { kind: "event", subject: "Running clubs", text: "bring water", event: { title: "Riverside 10k", at: Date.now() + 86400000, place: "Dadaocheng" } });
    await k.call("topic.touch", { path: ev.path, rsvp: "going" });
    ok((await k.call("topic.get", { path: ev.path })).touch.rsvp.going === 1, "rsvp");
    let rsvpErr = "";
    try { await k.call("topic.touch", { path: poll.path, rsvp: "going" }); } catch (e) { rsvpErr = String(e.message); }
    ok(/not an event/.test(rsvpErr), "rsvp only on events");
    await k.call("topic.touch", { path: ev.path, emoji: "🔥" });
    ok((await k.call("topic.get", { path: ev.path })).touch.emoji["🔥"] === 1, "emoji touch");
    await k.call("topic.touch", { path: ev.path, emoji: "🔥" });
    ok(!(await k.call("topic.get", { path: ev.path })).touch.emoji["🔥"], "emoji toggles off");
    const qn = await k.call("topic.post", { kind: "question", subject: "EUS help", text: "How do I share a folder?" });
    const ans = await k.call("topic.post", { parent: qn.path, text: "Tag the path for a circle." });
    await k.call("topic.touch", { path: qn.path, accept: ans.seg });
    ok((await k.call("topic.get", { path: qn.path })).touch.accepted === ans.seg, "asker accepts an answer");
    const pl = await k.call("topic.post", { kind: "place", parent: ev.path, place: { lat: 25.06, lng: 121.51, label: "Dadaocheng Wharf" } });
    ok(pl.place.label === "Dadaocheng Wharf" && pl.depth === 2, "place reply");
    const echo = await k.call("topic.post", { kind: "echo", subject: "EUS help", text: "see this", echo: { path: poll.path } });
    ok(echo.echo && echo.echo.kind === "poll" && echo.echo.subjectSeg === "taipei food", "echo carries a glimpse of its target");
    const portal = await k.call("topic.post", { kind: "portal", parent: qn.path, portal: { title: "Running Clubs" } });
    ok(portal.portal.seg === "running clubs", "portal opens onto a subject path");
    const tr = await k.call("topic.trail", { path: pl.path });
    ok(tr.subject === "running clubs" && tr.posts.length === 1 && tr.posts[0].seg === ev.seg, "trail lists ancestors");
    const sc = await k.call("topic.scan", { scope: "all", limit: 20 });
    ok(sc.items.length >= 5 && new Set(sc.items.map((c) => c.kind)).size >= 4 && sc.items.every((c) => c.where && c.where.seg), "scan mixes kinds across subjects");
    const subjRow = (await k.call("topic.list", { path: ["topic"], scope: "all" })).items.find((x) => x.seg === "eus help");
    ok(subjRow && subjRow.kinds.question === 1 && subjRow.kinds.echo === 1, "subject carries its kind constellation");
    await k.call("topic.setAudience", { public: true });
    ok((await k.call("topic.audience")).public, "public audience adds an everyone law");
    await k.call("topic.setAudience", { public: false });
    ok(!(await k.call("topic.audience")).public, "back to friends");
    const seen = [];
    const offTopic = k.on("topic", (ev) => seen.push(...ev.changes));
    const pageRoot = (await k.call("topic.post", { subject: "Paging", text: "root" })).path;
    const made = [];
    for (let i = 0; i < 7; i++) made.push(await k.call("topic.post", { parent: pageRoot, text: "r" + i }));
    const p1 = await k.call("topic.list", { path: pageRoot, sort: "new", limit: 3 });
    const p2 = await k.call("topic.list", { path: pageRoot, sort: "new", limit: 3, after: p1.next });
    const p3 = await k.call("topic.list", { path: pageRoot, sort: "new", limit: 3, after: p2.next });
    const walked = [...p1.items, ...p2.items, ...p3.items].map((c) => c.seg);
    ok(walked.length === 7 && new Set(walked).size === 7 && walked[0] === made[6].seg && p3.next === null && p1.total === 7, "newest-first pages by cursor, no gaps or repeats");
    const r1 = await k.call("topic.list", { path: pageRoot, sort: "smart", limit: 4 });
    const r2 = await k.call("topic.list", { path: pageRoot, sort: "smart", limit: 4, after: r1.next });
    ok(new Set([...r1.items, ...r2.items].map((c) => c.seg)).size === 7 && r2.next === null, "ranked pages come from one snapshot");
    const along = await k.call("topic.post", { parent: pageRoot, follows: made[2].seg, text: "carrying on" });
    ok(along.follows && along.follows.seg === made[2].seg && along.depth === made[2].depth, "along: same layer, names whom it follows");
    let folErr = "";
    try { await k.call("topic.post", { parent: pageRoot, follows: pageRoot[2], text: "?" }); } catch (e) { folErr = String(e.message); }
    ok(/same level/.test(folErr), "follows must be a sibling");
    const ph = await k.call("topic.post", { parent: made[0].path, media: [{ mime: "image/jpeg", bytes: new Uint8Array([9, 9]), thumb: "data:image/jpeg;base64,AAAA", w: 800, h: 600 }, { mime: "audio/mp4", bytes: new Uint8Array([1]), dur: 1, peaks: [1, 50, 100, 20, 30, 40, 50, 60, 70] }] });
    ok(ph.media[0].thumb === "data:image/jpeg;base64,AAAA" && ph.media[0].w === 800 && ph.media[1].peaks.length === 9, "media carry their own previews");
    const bad = await k.call("topic.post", { parent: made[0].path, media: [{ mime: "image/png", bytes: new Uint8Array([1]), thumb: "javascript:alert(1)" }] });
    ok(!bad.media[0].thumb, "a thumb must be an inline image");
    const lk = await k.call("topic.post", { parent: made[0].path, link: { url: "https://example.com/a", title: "A", desc: "about a", image: "https://example.com/og.png" } });
    ok(lk.kind === "link" && lk.link.desc === "about a" && lk.link.image === "https://example.com/og.png", "link keeps its preview");
    const lk2 = await k.call("topic.post", { parent: made[0].path, link: { url: "https://example.com/b", image: "http://plain/og.png" } });
    ok(!lk2.link.image, "link images must be https");
    const evg = await k.call("topic.post", { kind: "event", parent: pageRoot, event: { title: "Meet", at: Date.now() + 3600e3, geo: { lat: 25.03, lng: 121.56 } } });
    ok(evg.event.geo && evg.event.geo.lat === 25.03, "events may carry a map pin");
    const many = await k.call("topic.many", { paths: [made[1].path, made[3].path, ["topic", "nope"]] });
    ok(many.length === 2, "many returns cards for posts only");
    const deepPath = (await k.call("topic.post", { parent: ph.path, text: "d" })).path;
    const tr2 = await k.call("topic.trail", { path: deepPath, limit: 1 });
    ok(tr2.posts.length === 1 && tr2.posts[0].seg === ph.seg && tr2.depth === deepPath.length - 2, "trail limit keeps the nearest ancestors");
    ok((await k.call("topic.get", { path: made[0].path })).kids.n === 4, "card counts what grew under it");
    await new Promise((r) => setTimeout(r, 450));
    offTopic();
    ok(seen.some((c) => c.t === "post" && c.path.join("/") === along.path.join("/")), "change stream: post");
    await k.call("topic.touch", { path: ev.path, emoji: "👏" });
    const seen2 = [];
    const off2 = k.on("topic", (e) => seen2.push(...e.changes));
    await k.call("topic.touch", { path: ev.path, emoji: "👏" });
    await new Promise((r) => setTimeout(r, 450));
    off2();
    ok(seen2.some((c) => c.t === "touch" && c.path.join("/") === ev.path.join("/")), "change stream: touch");
    await k.call("topic.remove", { path: mine.path });
    ok((await k.call("topic.get", { path: mine.path })) === null, "author removes");
    await trust.setPeer(F.traceid, F.pubHex, []);
  }

  {
    // Propagate derives strangers under T; intro notice fires on new arrivals.
    const loud = ["book", "council"];
    await trust.setPathTags(loud, ["T:60:D:O:council"]);
    const Mid = await LT.deriveIdentity(["ir", "ir", "ir"], "ir@x");
    const Str = await LT.deriveIdentity(["is", "is", "is"], "is@x");
    const Deep = await LT.deriveIdentity(["id", "id", "id"], "id@x");
    const kMid = await LT.Kernel.boot(Mid);
    kMid.port.stop(); try { kMid.p2p.signal.close(); } catch {} clearInterval(kMid._gcTimer);
    await kMid.trust.setPathTags(loud, ["T:60:D:O:council"]);
    await kMid.trust.tagUser("council", id.pubHex, { traceid: id.traceid });
    await kMid.trust.tagUser("council", Str.pubHex, { traceid: Str.traceid });
    await kMid.trust.tagUser("council", Deep.pubHex, { traceid: Deep.traceid });
    await trust.tagUser("council", Mid.pubHex, { traceid: Mid.traceid });
    const midPol = () => kMid.trust.policyFor(id.pubHex, { dwellMs: 3000 });
    await trust.propagate(Mid.pubHex, await midPol());
    ok((await trust.directory()).people.some((p) => p.pub === Str.pubHex && p.via === Mid.pubHex),
      "propagate lands derived stranger");
    ok((await trust.directory()).people.some((p) => p.pub === Deep.pubHex && p.via === Mid.pubHex),
      "propagate derives multiple strangers");
    await trust.setPeer(Str.traceid, Str.pubHex, ["friend"]);
    const own = (await trust.directory()).people.find((p) => p.pub === Str.pubHex);
    ok(own && !own.via && own.tags.includes("friend"), "direct add strips via");
    const introBefore = (await k.call("notify.list")).filter((r) => r.note && r.note.kind === "intro").length;
    const Far = await LT.deriveIdentity(["if", "if", "if"], "if@x");
    await k._introNotice(Mid.pubHex, [Far.pubHex]);
    const introAfter = (await k.call("notify.list")).filter((r) => r.note && r.note.kind === "intro").length;
    ok(introAfter === introBefore + 1, "one notice when somebody new arrives");
    await k._introNotice(Mid.pubHex, []);
    const introSame = (await k.call("notify.list")).filter((r) => r.note && r.note.kind === "intro").length;
    ok(introSame === introAfter, "empty introduction list posts no notice");
    kMid.port.stop();
  }

  // QR encode→parseCard round-trip (Node — no camera/decodeFrame; decode needs DOM canvas)
  {
    const tid = "qr-test@linetree";
    const pub = id.pubHex;
    const card = LT.QR.packCard(tid, pub);
    ok(card === `eus1/${tid}/${pub}`, "QR packCard eus1 format");
    const matrix = LT.QR.encode(card);
    ok(Array.isArray(matrix) && matrix.length > 0 && matrix[0].length > 0, "QR encode yields module matrix");
    const parsed = LT.QR.parseCard(card);
    ok(parsed && parsed.tid === tid && parsed.pub === pub, "QR parseCard round-trip");
    const parsedLegacy = LT.QR.parseCard(`${tid}/${pub}`);
    ok(parsedLegacy && parsedLegacy.pub === pub, "QR parseCard legacy slash form");
    const parsedJson = LT.QR.parseCard(JSON.stringify({ tid, pub }));
    ok(parsedJson && parsedJson.pub === pub, "QR parseCard JSON form");
  }

  {
    const { PathDB } = LT;
    const goodPath = PathDB.normLogo({ path: ["home", "brand", "icon.png"] });
    ok(goodPath.logoPath && goodPath.logoPath.join("/") === "home/brand/icon.png", "normLogo accepts valid png path");
    const goodUrl = PathDB.normLogo({ url: "https://cdn.example.com/assets/logo.gif" });
    ok(goodUrl.logoUrl === "https://cdn.example.com/assets/logo.gif", "normLogo accepts valid https image URL");
    const logoReject = (logo, needle, name) => {
      let err = "";
      try { PathDB.normLogo(logo); } catch (e) { err = String(e.message || e); }
      ok(err && (!needle || err.includes(needle)), name);
    };
    logoReject({ path: ["home", "x.svg"] }, "SVG", "normLogo rejects svg path");
    logoReject({ url: "https://x.test/a.svg" }, "SVG", "normLogo rejects svg URL");
    logoReject({ url: "http://x.test/a.png" }, "http", "normLogo rejects http URL");
    logoReject({ url: "data:image/png;base64,aa" }, "data:", "normLogo rejects data URL");
    logoReject({ url: "javascript:alert(1)" }, "javascript:", "normLogo rejects javascript URL");
    logoReject({ url: "https://x.test/a.png?" + "q".repeat(2040) }, "2048", "normLogo rejects over-length URL");
    logoReject({ url: "https://user:pw@x.test/a.png" }, "credentials", "normLogo rejects URL with credentials");
    logoReject({ path: [] }, "non-empty", "normLogo rejects empty path");
    logoReject({ path: ["a\nb", "c.png"] }, "newline", "normLogo rejects newline in segment");
    const logoFile = await k.db.writeText(["home", "logo-hash.txt"], "same-bytes");
    await k.db.setLogoMeta(["home", "logo-hash.txt"], { path: ["home", "icon.webp"] });
    const afterLogo = await k.trust.best(["home", "logo-hash.txt"]);
    ok(afterLogo.hash === logoFile.hash, "setLogoMeta does not change data hash");
    ok((await k.db.meta(["home", "logo-hash.txt"])).logoPath.join("/") === "home/icon.webp", "setLogoMeta stores logoPath");
    ok(afterLogo.meta !== logoFile.meta, "setLogoMeta changes meta hash");
  }

  {
    const src = LT.SOURCES["hub/engine/filer.js"] || "";
    ok(src.includes("marks.list") && src.includes("marks.add") && src.includes("marks.remove"), "filer bookmarks go through marks");
    ok(!src.includes("setBookmarks") && !/localStorage\.setItem\(/.test(src), "filer does not keep bookmarks in localStorage");
    ok(src.includes("carry.import") && src.includes("carry.publish") && src.includes("carry.refresh") && src.includes("carry.sources"), "filer carries both ways");
    ok(src.includes('["filer", "history"]') || src.includes("HIST_KEY"), "filer keeps device-local history");
    ok(src.includes("Install as app") && src.includes("Save to EUS") && src.includes("Copy EUS link"), "filer web and EUS actions");
    ok(/needs a carrier this device doesn't have/.test(src), "filer marks carriers this device cannot fetch");
    ok(src.includes("Open inside") && src.includes("openInside") && src.includes("has items inside"), "filer can open inside a file node");
    ok(src.includes('data-e="up"') && src.includes('zh("Upload"'), "empty path offers new items and upload");
  }

  // ---- ABI 200 standardization: inject zero-diff, safe localStorage, nodeOf, builtin tally, ConSense ----
  {
    (0, eval)(readFileSync(join(root, "inject.js"), "utf8"));
    const idInj = await LT.deriveIdentity(["inj", "inj", "inj"], "inj@x");
    const kInj = await LT.Kernel.boot(idInj);
    kInj.port.stop();
    try { kInj.p2p.signal.close(); } catch {}
    clearInterval(kInj._gcTimer);
    const diff = await LT.Inject.collect(kInj.db);
    const hubDiff = diff.filter((r) => r.rel.startsWith("hub/"));
    ok(hubDiff.length === 0, "fresh seed produces zero inject.js hub diff (" + hubDiff.map((r) => r.rel).join(",") + ")");
    ok((await kInj.db.resolve(["hub", "library"])) === undefined, "no /hub/library alias: the hub root holds only Hub and its folders");
    const rootNames = await LT.Node.hubNames(kInj, ["hub"]);
    ok(rootNames.join(",") === "consense,engine,hub,map,poc,worldtalk", "hub root lists ConSense, WorldTalk, Hub, Map and the two folders only: " + rootNames.join(","));
    const engineNode = await LT.Node.nodeOf(kInj, ["hub", "engine"]);
    ok(engineNode && engineNode.dir && !engineNode.app && engineNode.name === LT.SHELF_ENGINE[0], "a folder is a signed dir node carrying the Start folder name");

    // Node law: a node is a unit; installing brings its closure, not its subtree.
    const N = LT.Node;
    const cl = N.closureOf(["hub", "game", "birdly"], { need: [".pkg/**", "level/1", "../shared/tiles", "../../../..", "../../sys/kernel.js", "a/**/b"] });
    const keys = cl.map((e) => e.path.join("/") + (e.tree ? "/**" : ""));
    ok(keys.join(" ") === "hub/game/birdly hub/game/birdly/.icon hub/game/birdly/.pkg/** hub/game/birdly/level/1 hub/game/shared/tiles",
      "closure = body + icon + signed need; escapes from /hub, /hub/sys and inner ** are dropped: " + keys.join(" "));
    ok(N.closureCovers(cl, "hub\ngame\nbirdly\n.pkg\nmaps\nm1") && !N.closureCovers(cl, "hub\ngame\nbirdly\nlevel\n2")
      && !N.closureCovers(cl, "hub\ngame\nbirdly\nmaps\nwc\nminimap"), "an undeclared child (another level, a program inside a map) is not installed with its parent");
    const csSeed = await kInj.db.meta(["hub", "consense"]);
    ok(N.closureOf(["hub", "consense"], csSeed).map((e) => e.path.slice(1).join("/")).join(",") === "consense,consense/.icon,consense/home,consense/map,consense/case,consense/sense,consense/tree,consense/worth,consense/people,consense/field,consense/tie,consense/link,consense/table,consense/me,consense/setting,consense/guide,consense/about,consense/outer",
      "ConSense installs with the screens it declares; they still sign and version apart");
    ok(N.closureOf(["hub", "wiki"], { kind: "app" }).length === 2, "a wiki that declares nothing installs as its program and icon only");
    ok(N.needOf({ need: Array.from({ length: 200 }, (_, i) => "p" + i) }).length === N.NEED_MAX, "need list is capped");
    ok(LT.Sandbox.GUEST_MODULES.includes("core/node.js") && LT.Sandbox.GUEST_MODULES.indexOf("core/node.js") < LT.Sandbox.GUEST_MODULES.indexOf("core/sign.js"),
      "guest frames load the node law before Sign (Hub reads layers inside its sandbox)");
    ok(LT.DEVICE_PRESETS.station && LT.DEVICE_PRESETS.station.prefetchMb > LT.DEVICE_PRESETS.workstation.prefetchMb, "station preset carries for others as far as its disk allows");
    const cap = kInj.port.capacity();
    ok(typeof cap.prefetchQuota === "number" && "metered" in cap, "net capacity reports what this device can spare");

    // In-app browser simulation: localStorage getter throws SecurityError.
    const origLS = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() { throw new Error("SecurityError: localStorage denied"); },
    });
    try {
      const idLs = await LT.deriveIdentity(["ls", "ls", "ls"], "ls@x");
      LT.Wire.save(idLs.pubHex, { device: "light" });
      ok(LT.Wire.has(idLs.pubHex) && LT.Wire.load(idLs.pubHex).device === "light", "Wire falls back to memory when localStorage throws");
      const kLs = await LT.Kernel.boot(idLs);
      kLs.port.stop();
      try { kLs.p2p.signal.close(); } catch {}
      clearInterval(kLs._gcTimer);
      ok(true, "Kernel boots when localStorage throws");
    } finally {
      Object.defineProperty(globalThis, "localStorage", origLS);
    }

    // Unified nodeOf: skip sys + exact engine/shell, keep deep port/foundation and empty placeholders.
    const topNames = await LT.Sign.hubNames(kInj, ["hub"]);
    const engNames = await LT.Sign.hubNames(kInj, ["hub", "engine"]);
    ok(!topNames.includes("sys") && topNames.includes("engine") && topNames.includes("poc"), "hubNames hides sys, keeps engine & poc");
    ok(!engNames.includes("shell") && engNames.includes("port"), "hubNames hides engine/shell, keeps engine/port");
    await kInj.db.writeText(["hub", "deep", "l2", "l3", "tool"], "//", { kind: "app", name: "tool" });
    const l2Node = await LT.Sign.hubEntry(kInj, ["hub", "deep", "l2"]);
    ok(l2Node && l2Node.dir && !l2Node.hasContent && l2Node.kids.includes("l3"), "empty intermediate node is a dir");
    const toolNode = await LT.Sign.hubEntry(kInj, ["hub", "deep", "l2", "l3", "tool"]);
    ok(toolNode && toolNode.app && toolNode.hasContent, "extensionless deep node is an app");

    // Version tally: builtin excluded from popularity; independent endorsement of same hash counts; ran history survives.
    const csPath = ["hub", "consense"];
    const csV = await kInj.call("pkg.versions", { path: csPath });
    ok(csV.main === null && csV.builtin.length === 1 && csV.versions[0].votes === 0 && csV.versions[0].builtin === LT.BOOT_ABI, "builtin-only app has no mainstream version");
    const bondSysV = await kInj.call("pkg.versions", { path: ["hub", "sys", "core", "bond.js"] });
    ok(bondSysV && bondSysV.versions.length === 1 && bondSysV.versions[0].builtin === LT.BOOT_ABI && bondSysV.versions[0].hash.length === 64, "pkg.versions lists hub/sys/core/bond.js as ABI builtin");
    const csHash = csV.versions[0].hash;
    const csMeta = csV.versions[0].meta;
    const alice = await LT.deriveIdentity(["alice", "alice", "alice"], "alice@x");
    const aMeta = (await kInj.blobs.putJSON({ kind: "app", name: "ConSense", version: "1.0.0" })).hash;
    await kInj.ledger.claim(alice, csPath, csHash, aMeta, { ts: Date.now() });
    const csV2 = await kInj.call("pkg.versions", { path: csPath });
    ok(csV2.main && csV2.main.hash === csHash && csV2.main.votes === 1 && csV2.versions[0].builtin === LT.BOOT_ABI && csV2.versions[0].builtinCount === 1, "same hash independently signed counts separately from builtin copy");
    await kInj.db.endorse(csPath, csHash, csMeta);
    const csV3 = await kInj.call("pkg.versions", { path: csPath });
    ok(csV3.main && csV3.main.votes === 2 && csV3.versions[0].mine && !csV3.versions[0].myBuiltin, "explicit endorse strips builtin flag and counts as real vote");
    await LT.Pkg.noteRun(kInj, csPath);
    const csV4 = await kInj.call("pkg.versions", { path: csPath });
    ok(csV4.ran.length === 1 && csV4.ran[0].hash === csHash && csV4.versions[0].ran && csV4.versions[0].ran.n === 1, "pkg.versions returns local run history");

    // port/foundation dashboard & sub-services under engine/port are real multi-level nodes.
    await kInj.db.writeText(["hub", "engine", "port", "foundation"], "//", { kind: "app", name: "foundation" });
    await kInj.db.writeText(["hub", "engine", "port", "foundation", "signal"], "//", { kind: "app", name: "signal" });
    const portNode = await LT.Sign.hubEntry(kInj, ["hub", "engine", "port"]);
    const fdNode = await LT.Sign.hubEntry(kInj, ["hub", "engine", "port", "foundation"]);
    ok(portNode && portNode.app && portNode.kids.includes("foundation"), "engine/port is both an app and a parent folder");
    ok(fdNode && fdNode.app && fdNode.kids.includes("signal"), "engine/port/foundation is both an app and a parent folder");
    ok((await kInj.db.resolve(["hub", "engine", "shell"])) !== undefined, "engine/shell stays in tree");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
