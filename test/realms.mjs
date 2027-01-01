// node test/realms.mjs — a program is free in its own place, a guest elsewhere, and never my voice.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const R = LT.Round;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function carryJson(from, to, prefix) {
  const wire = [];
  await from.ledger.each(prefix, async (c) => {
    const blobs = {};
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) blobs[h] = Buffer.from(b).toString("base64");
    }
    wire.push({ c, blobs });
  });
  const payload = JSON.parse(JSON.stringify(wire));
  for (const item of payload) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
}

async function main() {
  const a = await bootNode("realm-a"), G = LT.Gate;
  const prog = (path) => ({ path, name: path[path.length - 1], key: path.join("/") }), game = prog(["hub", "game"]), city = ["city", "hall"];
  /** Run one request; press answers the system's question ("here" | true | false). */
  const run = async (app, op, args, press) => {
    let asked = 0; const p = G.exec(a, app, op, args).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: e.message }));
    for (let i = 0; i < 60; i++) { const l = G.pendingAsks(a); if (l.length) { asked++; run.need = l[0].need; await G.resolveAsk(a, l[0].id, press === undefined ? false : press); break; } if (await Promise.race([p.then(() => true), sleep(10).then(() => false)])) break; }
    return Object.assign(await p, { asked });
  };
  const body = { kind: "game.ask", text: "Longer night?", acts: [{ id: "yes", label: "For" }, { id: "no", label: "Against" }] };
  const m = await a.call("matter.raise", [body, { at: city }]);

  let r = await run(game, "call", ["matter.raise", [body, { at: ["hub", "game", "rome"] }]]);
  ok(r.ok && !r.asked, "own place: raises without a question");
  const mine = r.v.path;
  r = await run(game, "call", ["matter.answer", { paths: [mine], act: "yes" }]);
  ok(r.ok && !r.asked, "own place, no table: a light answer needs no question");
  r = await run(game, "call", ["round.open", { at: ["hub", "game", "rome"], title: "Night", agenda: [mine] }]);
  ok(r.ok && !r.asked, "own place: opens a table without a question");
  r = await run(game, "call", ["matter.answer", { paths: [mine], act: "no" }]);
  ok(!r.ok && r.asked === 1 && run.need.includes("Longer night?") && run.need.includes("Against"), "a vote at a table is pressed by me, and shows the question and the choice");
  r = await run(prog(["hub", "game2"]), "call", ["matter.answer", { paths: [mine], act: "yes" }], true);
  ok(r.ok && r.asked === 1, "pressing signs that one answer");
  r = await run(prog(["hub", "game2"]), "call", ["matter.answer", { paths: [mine], act: "no" }], "here");
  ok(!r.ok && r.asked === 1, "a vote cannot be given for good");

  r = await run(game, "call", ["round.open", { at: city, title: "Take over", agenda: [m.path] }]);
  ok(!r.ok && r.asked === 1, "elsewhere: a table is asked first");
  r = await run(game, "call", ["round.open", { at: city, title: "Take over", agenda: [m.path] }], true);
  ok(!r.ok && !r.asked, "after a no it cannot keep asking");
  r = await run(game, "call", ["round.open", { at: ["hub", "game"], title: "Sly", agenda: [m.path] }]);
  ok(!r.ok, "someone else's matter on its own agenda is still elsewhere");
  r = await run(game, "call", ["round.open", { at: ["hub", "game"], title: "Sly", up: ["world"] }]);
  ok(!r.ok, "sending the result up out of its place is elsewhere");
  const vote = [...m.path, ".r", a.id.pubHex];
  for (const [n, op, args] of [
    ["a vote", "db.writeJSON", [vote, { act: "no" }]], ["its own vote", "db.writeJSON", [[...mine, ".r", a.id.pubHex], { act: "no" }]],
    ["a vote by call", "call", ["db.writeJSON", [vote, { act: "no" }]]], ["a vote as text", "db.writeText", [vote.join("/"), "{}"]],
    ["a vote by post", "post", [vote, "{}"]], ["my vote taken away", "db.remove", [vote]], ["a table elsewhere", "db.writeJSON", [[...city, ".round", "x"], {}]],
    ["a tree moved onto a vote", "moveTree", [["hub", "game", "x"], vote]],
  ]) { r = await run(game, op, args); ok(!r.ok && !r.asked, "raw write refused: " + n); }
  for (const [n, op, args] of [["inspect", "db.inspect", [vote]], ["list", "db.list", [vote.slice(0, -1)]], ["read by call", "call", ["db.resolveJSON", [vote]]], ["claims", "ledger.at", [vote]], ["fetch", "call", ["net.need", [vote]]]]) { r = await run(game, op, args); ok(r.ok && !r.asked, "votes can be looked at: " + n + (r.ok ? "" : " " + r.e)); }
  r = await run(game, "db.writeJSON", [["hub", "game", "save"], { x: 1 }]);
  ok(r.ok && !r.asked, "ordinary data is untouched");

  for (const [n, op, args] of [["my card", "db.writeJSON", [["profile", a.id.traceid, a.id.pubHex, "social"], { name: "x" }]], ["a letter", "post", [["profile", a.id.traceid, a.id.pubHex, "to", "b@x", "b".repeat(64), "1"], "hi"]], ["my name by call", "call", ["social.setProfile", { name: "x" }]]]) { r = await run(prog(["hub", "chatty" + n.length]), op, args); ok(!r.ok && r.asked === 1, "words in my name are asked once: " + n); }
  r = await run(prog(["hub", "worldtalk"]), "db.writeJSON", [["profile", a.id.traceid, a.id.pubHex, "social.json"], { name: "Me" }]); ok(r.ok && !r.asked, "the system's own talk is not asked");
  for (const [n, op, args] of [["the list of accepted programs", "db.writeJSON", [[...city, ".programs"], {}]], ["a list of voters", "db.writeJSON", [[...city, ".roster", "x"], {}]]]) { r = await run(game, op, args); ok(!r.ok && !r.asked, "raw write refused: " + n); }
  const tool = prog(["hub", "citytool"]);
  r = await run(tool, "call", ["round.open", { at: city, title: "Lamps", agenda: [m.path] }], "here");
  ok(r.ok && r.asked === 1, "a tool is given a realm once");
  r = await run(tool, "call", ["round.open", { at: [...city, "east"], title: "Lamps east" }]);
  ok(r.ok && !r.asked, "then works inside it unasked");
  r = await run(tool, "call", ["round.open", { at: ["city", "harbour"], title: "Other" }]);
  ok(!r.ok && r.asked === 1, "and not beside it");
  r = await run(tool, "call", ["matter.answer", { paths: [m.path], act: "yes" }]);
  ok(!r.ok && r.asked === 1, "a realm never carries my vote");
  const pol = await G.policy(a, tool.path);
  ok(pol.realms.length === 1 && pol.realms[0].until > Date.now() + 39 * 864e5 && pol.realms[0].until < Date.now() + 41 * 864e5, "a realm ends by itself");
  await G.setPolicy(a, tool.path, { realms: [] });
  r = await run(tool, "call", ["round.open", { at: city, title: "Late" }]);
  ok(!r.ok && r.asked === 1, "a realm taken back asks again");
  r = await run(prog(["hub", "consense"]), "call", ["matter.answer", { paths: [m.path], act: "yes" }]);
  ok(r.ok && !r.asked, "the system's own screen, where I press, is not asked twice");
  console.log("realms: " + pass + " passed, " + fail + " failed");
  console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
