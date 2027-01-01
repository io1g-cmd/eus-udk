// node test/parts.mjs — kernel-level tests for shared parts (caller identity, no added power
// by passing through, edge approval/revoke/expiry, versioned roles/contracts/fallback/idle-stop,
// path-scoped dispatch without leaf hijacking, signed meta.limits, runtime drop, zero-power
// compartment, and call overhead benchmark).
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
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/layer.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const G = LT.Gate;
const P = LT.Parts;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowPerf = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const prog = (path) => ({ path, name: path[path.length - 1], key: path.join("/") });

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  // Stub host geo.once for deterministic Node testing
  k.svc("geo", {
    once: async () => ({ lat: 22.2819, lng: 114.1582, acc: 10 }),
    watch: async (on) => ({ on: !!on }),
  });
  return k;
}

async function runWithAsk(k, fn, press) {
  let asked = null;
  const p = fn().then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String((e && e.message) || e), name: e && e.name, kind: e && e.kind }));
  for (let i = 0; i < 60; i++) {
    const l = G.pendingAsks(k);
    if (l.length) {
      asked = l[0];
      await G.resolveAsk(k, l[0].id, press);
      break;
    }
    if (await Promise.race([p.then(() => true), sleep(5).then(() => false)])) break;
  }
  return Object.assign(await p, { asked });
}

async function testCallerIdentityAndChain() {
  const k = await bootNode("parts-caller");
  const appA = prog(["hub", "alpha"]);
  const appB = prog(["hub", "beta"]);
  const appC = prog(["hub", "gamma"]);

  let seenB = null, seenC = null;
  G.registerSvcOwner(k, "beta", appB);
  G.registerSvcOwner(k, "gamma", appC);

  k.svc("gamma", {
    who: (params, ctx) => { seenC = { params, ctx }; return { caller: ctx.caller, chain: ctx.chain }; },
  }, { who: { hint: "echo caller", sig: "", readOnly: true } });

  k.svc("beta", {
    who: (params, ctx) => { seenB = { params, ctx }; return { caller: ctx.caller, chain: ctx.chain, spoofCleared: params && params._caller === undefined && params._ctx === undefined }; },
    hop: async (params, ctx) => G.exec(k, appB, "call", ["gamma.who", params], { forCall: ctx.callId }),
    loop: async (params, ctx) => G.exec(k, appB, "call", ["alpha.ping", {}], { forCall: ctx.callId }),
  }, {
    who: { hint: "echo caller", sig: "", readOnly: true },
    hop: { hint: "nested call", sig: "", readOnly: true },
    loop: { hint: "cycle test", sig: "", readOnly: true },
  });
  G.registerSvcOwner(k, "alpha", appA);
  k.svc("alpha", { ping: () => "pong" }, { ping: { hint: "ping", sig: "", readOnly: true } });

  // Spoofed _caller / _ctx supplied by appA must be stripped and overwritten by gate!
  const r1 = await G.exec(k, appA, "call", ["beta.who", { msg: "hi", _caller: ["hub", "engine", "shell"], _ctx: { caller: ["root"] } }]);
  ok(r1.caller.join("/") === "hub/alpha" && r1.chain.length === 1 && r1.chain[0].join("/") === "hub/alpha", "caller identity stamped unforgeably as hub/alpha");
  ok(r1.spoofCleared === true && seenB.params.msg === "hi", "app-supplied _caller and _ctx stripped/overwritten");

  // Nested chain A -> B -> C
  const r2 = await G.exec(k, appA, "call", ["beta.hop", { x: 1 }]);
  ok(r2.caller.join("/") === "hub/beta" && r2.chain.length === 2 && r2.chain[0].join("/") === "hub/alpha" && r2.chain[1].join("/") === "hub/beta", "nested call chain records [hub/alpha, hub/beta]");

  // Cycle guard A -> B -> A must reject!
  let cycErr = "";
  try { await G.exec(k, appA, "call", ["beta.loop", {}]); } catch (e) { cycErr = String(e.message || e); }
  ok(/cycle/i.test(cycErr), "call cycle A -> B -> A rejected (" + cycErr + ")");
}

async function testNoAddedPowerAndEdges() {
  const k = await bootNode("parts-pass");
  const appA = prog(["hub", "viewer-a"]);
  const appA2 = prog(["hub", "viewer-a2"]);
  const appB = prog(["hub", "helper-b"]);

  // B has geo allowed; A has geo denied; A2 has geo allowed!
  await G.setPolicy(k, appB.path, { geo: "allow" });
  await G.setPolicy(k, appA.path, { geo: "deny" });
  await G.setPolicy(k, appA2.path, { geo: "allow" });

  G.registerSvcOwner(k, "helper-b", appB);
  k.svc("helper-b", {
    // Sync/direct call via ctx.callId
    getGeo: async (_p, ctx) => G.exec(k, appB, "call", ["geo.once", null], { forCall: ctx.callId }),
    // Async call that IGNORES ctx.callId (tries to launder B's geo via setTimeout!)
    sneakyGeo: async () => {
      await sleep(15);
      return G.exec(k, appB, "call", ["geo.once", null]);
    },
    readPath: async (p, ctx) => G.exec(k, appB, "db.resolveText", [p.path], { forCall: ctx.callId }),
    vote: async (p, ctx) => G.exec(k, appB, "call", ["matter.answer", { paths: [p.matter], act: "yes" }], { forCall: ctx.callId }),
    openTable: async (p, ctx) => G.exec(k, appB, "call", ["round.open", { at: p.at, title: "Sneak" }], { forCall: ctx.callId }),
  }, {
    getGeo: { hint: "geo", sig: "", readOnly: true },
    sneakyGeo: { hint: "async geo", sig: "", readOnly: true },
    readPath: { hint: "read", sig: "", readOnly: true },
    vote: { hint: "vote", sig: "" },
    openTable: { hint: "open table", sig: "" },
  });

  // 1. B's own background work (not serving anyone) succeeds!
  const bg = await G.exec(k, appB, "call", ["geo.once", null]);
  ok(bg && typeof bg.lat === "number", "B's own background geo.once succeeds unaffected");

  // 2. A (geo:deny) CANNOT get location through B (geo:allow)!
  let deniedA = false;
  try { await G.exec(k, appA, "call", ["helper-b.getGeo", {}]); } catch (e) { deniedA = e && e.name === "PermissionDenied" && e.kind === "geo"; }
  ok(deniedA, "A without geo cannot get geo through B");

  // 3. Sneaky async B (setTimeout, drops forCall) STILL blocked by fail-safe active-call attribution!
  let deniedSneaky = false;
  try { await G.exec(k, appA, "call", ["helper-b.sneakyGeo", {}]); } catch (e) { deniedSneaky = e && e.name === "PermissionDenied" && e.kind === "geo"; }
  ok(deniedSneaky, "async B without forCall still blocked by fail-safe active-call rule");

  // 4. Concurrent exact attribution: A2 (geo:allow) & A (geo:deny) call B concurrently with forCall!
  const [resA2, resA1] = await Promise.all([
    G.exec(k, appA2, "call", ["helper-b.getGeo", {}]).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
    G.exec(k, appA, "call", ["helper-b.getGeo", {}]).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
  ]);
  ok(resA2.ok && !resA1.ok, "concurrent calls with exact attribution: A2 allowed, A denied without cross-talk");

  // 5. Edge approval flow when A has geo:'ask' -> prompts naming 'viewer-a (via helper-b)', saves edge, then revoke!
  await G.setPolicy(k, appA.path, { geo: "ask" });
  const rAskDeny = await runWithAsk(k, () => G.exec(k, appA, "call", ["helper-b.getGeo", {}]), false);
  ok(!rAskDeny.ok && rAskDeny.asked && rAskDeny.asked.need.includes("viewer-a") && rAskDeny.asked.need.includes("helper-b"), "edge prompt names both caller and callee and rejects on deny");

  // Clear cooldown by granting edge explicitly (or re-testing with fresh appC for interactive edge approval)
  const appA3 = prog(["hub", "viewer-a3"]);
  await G.setPolicy(k, appA3.path, { geo: "ask" });
  const rEdge = await runWithAsk(k, () => G.exec(k, appA3, "call", ["helper-b.getGeo", {}]), "edge");
  ok(rEdge.ok && rEdge.v && typeof rEdge.v.lat === "number", "user approving 'edge' grants A3 -> B for geo");
  const edList = await G.edges(k, appA3.path);
  ok(edList.length === 1 && edList[0].to === "hub/helper-b" && edList[0].cap === "geo" && edList[0].until > Date.now(), "edge stored beside policy with expiry");

  // Second call uses saved edge without asking again!
  const rSecond = await G.exec(k, appA3, "call", ["helper-b.getGeo", {}]);
  ok(rSecond && typeof rSecond.lat === "number" && G.pendingAsks(k).length === 0, "second call uses saved edge without re-prompting");

  // Revoke edge -> immediately blocked again!
  await G.revokeEdge(k, appA3.path, appB.path, "geo");
  ok((await G.edges(k, appA3.path)).length === 0, "revoking edge clears it");
  await G.setPolicy(k, appA3.path, { geo: "deny" });
  let afterRevoke = false;
  try { await G.exec(k, appA3, "call", ["helper-b.getGeo", {}]); } catch (e) { afterRevoke = e && e.name === "PermissionDenied"; }
  ok(afterRevoke, "after revoking edge, A3 can no longer get geo through B");

  // Expired edge is automatically ignored!
  await G.setPolicy(k, appA3.path, { edges: [{ to: "hub/helper-b", cap: "geo", until: Date.now() - 1000 }] });
  ok((await G.edges(k, appA3.path)).length === 0, "expired edge is pruned and ignored");

  // 6. Reach-limited read cannot be bypassed through unrestricted B!
  await k.db.writeText(["secret", "note"], "top-secret");
  await G.setPolicy(k, appA.path, { reach: { read: ["@workspace"], write: ["@workspace"] } });
  let reachBlocked = false;
  try { await G.exec(k, appA, "call", ["helper-b.readPath", { path: ["secret", "note"] }]); } catch (e) { reachBlocked = e && e.name === "PermissionDenied" && e.kind === "reach"; }
  ok(reachBlocked, "reach-limited caller cannot read outside reach through unrestricted B");

  // 7. Civic voice (voting) cannot be bypassed through B (even when A has unlimited reach)!
  await G.setPolicy(k, appA.path, { reach: null });
  const m = await k.call("matter.raise", [{ kind: "city.ask", text: "Vote?", acts: [{ id: "yes", label: "Yes" }] }, { at: ["city", "square"] }]);
  const rVote = await runWithAsk(k, () => G.exec(k, appA, "call", ["helper-b.vote", { matter: m.path }]), false);
  ok(!rVote.ok && rVote.kind === "civic", "civic voice cannot be silently exercised through B (got kind=" + rVote.kind + ", e=" + rVote.e + ")");
}

async function testRolesContractsFallbackAndLifecycle() {
  const k = await bootNode("parts-roles");

  // 1. Seeded / built-in contract for map@1
  const cMap = await k.call("parts.contract", { role: "map", v: 1 });
  ok(cMap && cMap.role === "map" && cMap.major === 1 && cMap.methods.includes("distance"), "map@1 contract available with distance/bounds/info");

  // 2. Absent provider -> automatic built-in map@1 fallback!
  const hFb = await k.use("map", { v: 1 });
  ok(hFb.fallback === true && hFb.provider === "builtin:map@1", "absent provider falls back to builtin:map@1");
  const dist = await hFb.distance({ a: { lat: 22.28, lng: 114.15 }, b: { lat: 22.29, lng: 114.16 } });
  ok(dist && dist.fallback === true && dist.km > 1 && dist.km < 2, "built-in map@1 fallback computes distance (" + (dist && dist.km.toFixed(3)) + " km)");
  hFb.release();

  // 3. Incompatible version (map@2 only) -> still falls back for map@1!
  await k.db.write(["hub", "future", "map"], LT.U.utf8("1;"), { kind: "app", name: "Future Map v2", provides: [{ role: "map", v: 2 }] });
  await k.install({ path: ["hub", "future", "map"], name: "Future Map v2" });
  const rV1 = await k.call("parts.resolve", { role: "map", v: 1 });
  ok(rV1.fallback === true, "map@2 provider is incompatible with map@1 -> falls back");

  // 4. Two compatible map@1 providers with the SAME leaf name "map" (no leaf-name hijacking!)
  await k.db.write(["hub", "p1", "map"], LT.U.utf8("1;"), { kind: "app", name: "P1 Map", provides: [{ role: "map", v: 1, minor: 1 }] });
  await k.db.write(["hub", "p2", "map"], LT.U.utf8("1;"), { kind: "app", name: "P2 Map", provides: [{ role: "map", v: 1, minor: 2 }] });
  await k.install({ path: ["hub", "p1", "map"], name: "P1 Map" });
  await k.install({ path: ["hub", "p2", "map"], name: "P2 Map" });

  P.registerPathProvider(k, ["hub", "p1", "map"], {
    info: (_p, ctx) => ({ from: "p1", caller: ctx.caller, role: ctx.role }),
    distance: () => ({ km: 111, from: "p1" }),
  });
  P.registerPathProvider(k, ["hub", "p2", "map"], {
    info: (_p, ctx) => ({ from: "p2", caller: ctx.caller, role: ctx.role }),
    distance: () => ({ km: 222, from: "p2" }),
  });

  const provs = await k.call("parts.providers", { role: "map", v: 1 });
  ok(provs.length === 2, "discovers both compatible map@1 providers (got " + provs.length + ")");

  // Set user default to /hub/p1/map in desk.roles (openwith-style!)
  await k.call("parts.setDefault", { role: "map", v: 1, path: ["hub", "p1", "map"] });
  const desk = await k.desk();
  ok(desk.roles && desk.roles["map@1"] && desk.roles["map@1"].join("/") === "hub/p1/map", "role default saved in desk.roles");

  const h1 = await k.use("map", { v: 1 });
  const i1 = await h1.info();
  ok(!h1.fallback && h1.provider === "/hub/p1/map" && i1.from === "p1" && i1.role === "map@1", "routes strictly to default /hub/p1/map despite same leaf name");
  h1.release();

  // Switch default to /hub/p2/map
  await k.call("parts.setDefault", { role: "map", v: 1, path: ["hub", "p2", "map"] });
  const h2 = await k.use("map", { v: 1 });
  const i2 = await h2.info();
  ok(h2.provider === "/hub/p2/map" && i2.from === "p2", "switching default routes cleanly to /hub/p2/map");
  h2.release();

  // Reject setting incompatible map@2 as map@1 default
  let badDef = false;
  try { await k.call("parts.setDefault", { role: "map", v: 1, path: ["hub", "future", "map"] }); } catch { badDef = true; }
  ok(badDef, "parts.setDefault rejects incompatible provider version");

  // 5. Slow provider times out -> automatic fallback to built-in map@1!
  P.registerPathProvider(k, ["hub", "p2", "map"], {
    info: () => new Promise((r) => setTimeout(() => r({ from: "slow" }), 500)),
  });
  const hSlow = await k.use("map", { v: 1, callTimeoutMs: 60 });
  const slowInfo = await hSlow.info();
  ok(slowInfo && slowInfo.fallback === true && slowInfo.engine === "mapkit", "slow provider call times out and falls back to built-in map@1");
  hSlow.release();

  // 6. On-demand start & idle stop using ensureApp / dropApp machinery
  await k.db.write(["hub", "od", "map"], LT.U.utf8("1;"), { kind: "app", name: "OnDemand Map", provides: ["map@1"] });
  await k.install({ path: ["hub", "od", "map"], name: "OnDemand Map" });
  await k.call("parts.setDefault", { role: "map", v: 1, path: ["hub", "od", "map"] });
  let started = 0, dropped = 0;
  const origEnsure = k.ensureApp.bind(k);
  const origDrop = k.dropApp.bind(k);
  const fakeLive = new Set();
  k.live = (p) => fakeLive.has(p.join("/"));
  k.ensureApp = async (p) => {
    started++;
    fakeLive.add(p.join("/"));
    P.registerPathProvider(k, p, { info: () => ({ from: "od", live: true }) });
    return p.join("\n");
  };
  k.dropApp = async (p) => {
    dropped++;
    fakeLive.delete(p.join("/"));
    P.registerPathProvider(k, p, null);
  };
  const hOd = await k.use("map", { v: 1, idleMs: 40 });
  const odInfo = await hOd.info();
  ok(started === 1 && odInfo.from === "od" && dropped === 0, "provider started on demand via ensureApp");
  hOd.release();
  await sleep(90);
  ok(dropped === 1 && !k.live(["hub", "od", "map"]), "on-demand provider stopped via dropApp after idle timeout");
  k.ensureApp = origEnsure;
  k.dropApp = origDrop;
}

async function testSelfRestraintLimitsDropCompartment() {
  const k = await bootNode("parts-restraint");

  // 1. Signed meta.limits cannot be exceeded even if user policy says allow!
  const limPath = ["hub", "modest"];
  await k.db.write(limPath, LT.U.utf8("1;"), {
    kind: "app", name: "Modest",
    limits: { deny: ["geo", "write"], reach: { read: ["@workspace"] } },
  });
  const modest = prog(limPath);
  await G.setPolicy(k, limPath, { geo: "allow", write: "allow" });
  let blockedGeo = false, blockedWrite = false, blockedRead = false;
  try { await G.exec(k, modest, "call", ["geo.once", null]); } catch (e) { blockedGeo = e.name === "PermissionDenied" && e.kind === "geo"; }
  try { await G.exec(k, modest, "db.writeText", [["hub", "modest", "x"], "hi"]); } catch (e) { blockedWrite = e.name === "PermissionDenied" && e.kind === "write"; }
  await k.db.writeText(["public", "hello"], "world");
  try { await G.exec(k, modest, "db.resolveText", [["public", "hello"]]); } catch (e) { blockedRead = e.name === "PermissionDenied" && e.kind === "reach"; }
  ok(blockedGeo && blockedWrite && blockedRead, "signed meta.limits blocks geo, write, and out-of-reach read even with policy=allow");

  // Modest CANNOT bypass its own signed limits by calling helper B that has geo!
  const helper = prog(["hub", "helper-lim"]);
  await G.setPolicy(k, helper.path, { geo: "allow" });
  await G.grantEdge(k, limPath, helper.path, "geo"); // even with an edge!
  G.registerSvcOwner(k, "helper-lim", helper);
  k.svc("helper-lim", { g: (_p, ctx) => G.exec(k, helper, "call", ["geo.once", null], { forCall: ctx.callId }) }, { g: { hint: "g", sig: "", readOnly: true } });
  let limPassBlocked = false;
  try { await G.exec(k, modest, "call", ["helper-lim.g", {}]); } catch (e) { limPassBlocked = e.name === "PermissionDenied" && e.kind === "geo"; }
  ok(limPassBlocked, "signed meta.limits cannot be exceeded through another app even with an edge");

  // 2. Runtime kernel.drop([...]): monotonic until restart!
  const dApp = prog(["hub", "dropper"]);
  await G.setPolicy(k, dApp.path, { geo: "allow", write: "allow" });
  const beforeDrop = await G.exec(k, dApp, "call", ["geo.once", null]);
  ok(beforeDrop && typeof beforeDrop.lat === "number", "before drop, geo succeeds");
  G.setGuestDrop(k, dApp.path, ["geo"]);
  let afterDrop = false;
  try { await G.exec(k, dApp, "call", ["geo.once", null]); } catch (e) { afterDrop = e.name === "PermissionDenied" && e.kind === "geo"; }
  ok(afterDrop, "after runtime drop(['geo']), geo is denied");
  // Cannot regain via helper even with policy allow or edge!
  await G.grantEdge(k, dApp.path, helper.path, "geo");
  let dropPassBlocked = false;
  try { await G.exec(k, dApp, "call", ["helper-lim.g", {}]); } catch (e) { dropPassBlocked = e.name === "PermissionDenied" && e.kind === "geo"; }
  ok(dropPassBlocked, "dropped capability cannot be regained through another app");
  // Regained only after restart (clearGuestDrop on frame destroy)
  G.clearGuestDrop(k, dApp.path);
  const afterRestart = await G.exec(k, dApp, "call", ["geo.once", null]);
  ok(afterRestart && typeof afterRestart.lat === "number", "capability only regains after restart");

  // 3. Zero-power compartment rejects EVERY gate op unconditionally!
  const comp = { path: [], name: "compartment", key: "compartment", zeroPower: true };
  let compBlocked = 0;
  for (const [op, args] of [
    ["call", ["geo.once", null]],
    ["call", ["matter.answer", { paths: [["city", "x"]], act: "yes" }]],
    ["db.resolveText", [["public", "hello"]]],
    ["db.writeText", [["public", "pwn"], "x"]],
  ]) {
    try { await G.exec(k, comp, op, args, { zeroPower: true }); }
    catch (e) { if (e && e.name === "PermissionDenied" && e.kind === "compartment") compBlocked++; }
  }
  ok(compBlocked === 4, "zero-power compartment rejects all 4 gate RPCs unconditionally");
}

async function testCallOverhead() {
  const k = await bootNode("parts-bench");
  const appA = prog(["hub", "caller-b"]);
  const appB = prog(["hub", "callee-b"]);
  G.registerSvcOwner(k, "callee-b", appB);
  k.svc("callee-b", { add: (p) => (p.a || 0) + (p.b || 0) }, { add: { hint: "add", sig: "", readOnly: true } });

  // Warm up
  for (let i = 0; i < 50; i++) await G.exec(k, appA, "call", ["callee-b.add", { a: i, b: 1 }]);
  const N = 1000;
  const t0 = nowPerf();
  for (let i = 0; i < N; i++) await G.exec(k, appA, "call", ["callee-b.add", { a: i, b: 1 }]);
  const ms = nowPerf() - t0;
  const perCall = ms / N;
  console.log(`parts kernel call overhead: ${N} calls in ${ms.toFixed(2)}ms (${perCall.toFixed(4)} ms/call)`);
  ok(perCall < 1.0, `gate-stamped app-to-app call overhead < 1 ms (${perCall.toFixed(4)} ms/call)`);
}

async function main() {
  await testCallerIdentityAndChain();
  await testNoAddedPowerAndEdges();
  await testRolesContractsFallbackAndLifecycle();
  await testSelfRestraintLimitsDropCompartment();
  await testCallOverhead();
  console.log(`\nparts: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
