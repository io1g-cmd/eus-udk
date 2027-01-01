// node test/round-who.mjs - whose tables count for me: my own word, or the owner's about their own place. Not a
// friend's table about somebody else, not being put on a list, not a familiar name borrowed for one.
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
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name, fixedId) {
  const id = fixedId || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function carryJson(from, to, prefix, opts = {}) {
  const wire = [];
  await from.ledger.each(prefix, async (c) => {
    if (opts.filter && !opts.filter(c)) return;
    const blobs = {};
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) blobs[h] = Buffer.from(b).toString("base64");
    }
    wire.push({ c, blobs });
  });
  let payload = JSON.parse(JSON.stringify(wire));
  if (opts.shuffle) {
    let seed = opts.seed || 17;
    const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
    for (let i = payload.length - 1; i > 0; i--) { const j = rnd(i + 1); [payload[i], payload[j]] = [payload[j], payload[i]]; }
  }
  if (opts.dropEvery) payload = payload.filter((_, i) => i % opts.dropEvery !== 0);
  if (opts.dup) payload = payload.concat(payload.slice(0, Math.ceil(payload.length / 2)));
  for (const item of payload) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
}

const [ann, bob, fri, str] = [await bootNode("w-ann"), await bootNode("w-bob"), await bootNode("w-fri"), await bootNode("w-str")], all = [ann, bob, fri, str], K = (k) => k.id.pubHex, place = (k, x) => ["profile", k.id.traceid, K(k), x];
const sync = async () => { for (const a of all) for (const b of all) if (a !== b) for (const r of [["hub", "world"], ["profile"]]) await carryJson(a, b, r); await sleep(150); };
for (const o of [ann, fri]) await bob.call("people.set", [o.id.traceid, K(o), ["friend"]]);
const open = async (k, at, who, o = {}) => { const m = await k.call("matter.raise", [{ kind: "x.q", text: "t", acts: [{ id: "yes", label: "Yes" }] }, { at }]), r = await k.call("round.open", { at, title: "T", agenda: [m.path], who: who ? { pubs: who } : undefined, rule: { pass: { n: 1 } }, ...o }); await k.call("matter.answer", { paths: [m.path], act: "yes" }); await sync(); return Object.assign(r, { m: m.path }); }, knows = async (r) => bob.call("round.recognise", { path: r.path });
ok(!(await knows(await open(fri, place(ann, "key"), [K(fri)]))).ok, "a friend's table about another friend's own identity is not mine to carry out");
ok(!(await knows(await open(fri, place(bob, "key"), [K(fri)]))).ok, "nor one about my own identity");
ok(!(await knows(await open(str, ["hub", "world", "x"], [K(str), K(bob), K(ann)]))).ok, "being put on a stranger's list is not my word");
ok((await knows(await open(ann, place(ann, "key"), [K(ann), K(fri)]))).why === "owner", "what she settles about her own place counts with me");
await bob.call("people.set", [ann.id.traceid, K(ann), ["friend", "family"]]); await bob.call("round.recognise", { add: { tag: "family", about: ["hub", "world"] } });
ok(!(await knows(await open(str, ["hub", "world", "y"], [K(str), K(ann)]))).ok, "a family name borrowed for a list does not make it the family's"); ok((await knows(await open(ann, ["hub", "world", "y"], [K(ann)]))).why === "tag:family", "one the family opened is");
const mine = await open(bob, ["hub", "world", "z"]); const doc = await bob.blobs.getJSON((await bob.ledger.at(mine.path))[0].hash); ok(doc.pact.who.length === 1 && doc.pact.who[0] === K(bob) && !JSON.stringify(doc).includes(K(ann)), "nobody named: mine alone, and who I know is not written out");
for (const change of [{ title: "another question" }, { agenda: [["hub", "world", "z", ".ask", "other"]] }, { chair: K(str) }, {}]) await str.db.writeJSON(mine.path, { ...doc, ...change }); await sync(); const fresh = await bootNode("w-new"); await carryJson(str, fresh, ["hub", "world"]); await sleep(150); const seen = await fresh.call("round.get", { path: mine.path }).catch(() => null); ok(!seen || (seen.title === "T" && seen.chair === K(bob)), "a copy under another hand or with one word changed is not this table, even where it arrives first");
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);