// node test/able.mjs — programs nobody has heard of, data nobody has described, at any depth: what can be done is inferred.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = { _d: new Map(), getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }, setItem(k, v) { this._d.set(k, String(v)); }, removeItem(k) { this._d.delete(k); } };
const html = readFileSync(join(root, "index.html"), "utf8");
const list = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((f) => /^(sys|core|net)\/|^(linetree|kernel)\.js$|^vendor\/(qrcodegen|noble)/.test(f));
for (const f of [...list, "foundation/groups.js"]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U, Place, Pace } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const until = async (fn, ms = 2000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) return false; await U.sleep(5); } return true; };

const boot = async (n) => { const k = await LT.Kernel.boot(await LT.deriveIdentity([n, n, n], n + "@x")); k.port.stop(); try { k.p2p.signal.close(); } catch {} k._matterConfirmDoes = async () => true; return k; };
const A = await boot("able-a"), B = await boot("able-b"), did = [], W = (p, v, m) => A.db.writeJSON(p, v, m);
// a boiler program: no docs, no hints, its own way of keeping things, five levels down
A.svc("boiler", { turn: (p) => { did.push(p); return true; }, readTemp: () => 20, _private: () => 1 });
const Z = (i, v) => ["hub", "house", "boiler", "zone", "z" + i, "valve", "v" + v];
for (let i = 1; i <= 3; i++) for (let v = 1; v <= 3; v++) await W(Z(i, v), { on: i % 2 === 0, level: 10 * v, mode: v % 2 ? "eco" : "max", at: { lat: 22, lng: 114 }, sealCode: "x", password: "hunter2" }, { kind: "valve" });
let r = await A.call("able.at", { path: Z(1, 1) }), f = Object.fromEntries(r.fields.map((x) => [x.k, x]));
ok(f.on.t === "bool" && f.level.t === "num" && f.level.max === 30 && f.mode.t === "pick" && f.mode.opts.includes("max") && f.at.t === "place" && !f.password, "the shape of unknown data: " + r.fields.map((x) => x.k + ":" + x.t).join(" "));
ok(r.what.kind === "valve" && r.acts.some((a) => a.op === "db.put" && a.field === "on" && a.params.set.on === true) && r.acts.some((a) => a.op === "boiler.turn") && !r.acts.some((a) => /readTemp|_private/.test(a.op)), "what it is, its switch the other way round, and what its program can do though it never said so: " + r.acts.slice(0, 5).map((a) => a.op + "(" + a.label + ")").join(", "));
// it is used on one valve; the next valve is offered the same, pointed at itself
for (let i = 0; i < 4; i++) await A.call("boiler.turn", { zone: "z1", valve: "v1", to: 21.5, pin: "1234", note: "x".repeat(400) });
r = await A.call("able.at", { path: Z(3, 2) }); const t = r.acts.find((a) => a.op === "boiler.turn");
ok(t === r.acts[0] && t.params.zone === "z3" && t.params.valve === "v2" && t.params.to === 21.5 && !("pin" in t.params) && t.takes.find((x) => x.k === "pin").t === "secret" && !("note" in t.params), "learned on one, offered for another, each level renamed, first in the list: " + JSON.stringify(t.params));
await U.sleep(2300); const kept = JSON.stringify(await A.local.get(["able"])); ok(!/1234|hunter2|xxxx/.test(kept) && kept.length < 20000, "nothing secret or long is kept: " + kept.length + " bytes");
// built-in acts are learned the same way
await A.call("people.link", ["bob@x", B.id.pubHex, "friend"]); ok((await A.call("able.at", { path: ["contact", A.id.traceid, A.id.pubHex, "to", "bob@x", B.id.pubHex] })).acts.every((a) => a.op !== "able.forget"), "the system's own acts go through the same door");
// versions, and an event to hang it on
const T = ["hub", "house", "tool"]; await A.db.writeText(T, "one", { version: "1.0" }); await B.db.writeText(T, "two", { version: "2.0" }); for (const c of await B.ledger.at(T)) { await A.blobs.put(await B.blobs.get(c.hash)); await A.blobs.put(await B.blobs.get(c.meta)); await A.ledger.merge(Object.assign({}, c, { path: T.join("\n") })); }
A.emit("boiler.cold", { id: "c1", zone: "z2", temp: 9 }); r = await A.call("able.at", { path: T }); const v2 = r.acts.find((a) => a.label === "2.0"); ok(v2 && v2.how === "keep" && v2.params.hash && r.acts.find((a) => a.label === "1.0").current && r.events.some((e) => e.on === "boiler.cold" && e.keys.includes("zone")), "signed versions to choose from, and what happens around here");
// what is inferred is ready to be put to a table, and is done
const go = async (at, does) => { const m = await A.call("matter.raise", [{ kind: "able.do", text: "do it", acts: [{ id: "yes", label: "Yes", does }, { id: "no", label: "No" }] }, { at }]); await A.call("round.open", { at, title: "do it", agenda: [m.path], who: { pubs: [A.id.pubHex] }, rule: { pass: "half" } }); await A.call("matter.answer", { paths: [m.path], act: "yes" }); await U.sleep(120); };
r = await A.call("able.at", { path: Z(3, 2) }); const n = did.length, sw = r.acts.find((a) => a.op === "db.put" && a.field === "on"), b = r.acts.find((a) => a.op === "boiler.turn");
await go(Z(3, 2), { op: sw.op, params: sw.params }); await go(Z(3, 2), { op: b.op, params: b.params }); await go(T, { op: v2.op, params: v2.params, how: v2.how });
const now = await A.db.resolveJSON(Z(3, 2)); ok(now.on === true && now.level === 20 && did.length === n + 1 && did.at(-1).valve === "v2" && await A.db.resolveText(T) === "two", "chosen, decided, done: a thing's data, a program's act, a program's version");
// another person's program gets shapes, not my habits
const g = await LT.Gate.exec(A, { path: ["hub", "stranger"], name: "stranger", key: "hub/stranger" }, "call", ["able.at", { path: Z(1, 1), _guest: false }]).catch((e) => e); const gt = (g.acts || []).find((a) => a.op === "boiler.turn"); ok(gt && !Object.keys(gt.params).length && gt.takes.every((x) => !("v" in x) && !("opts" in x)) && g.fields.every((x) => !("opts" in x)), "a stranger's program sees what is possible, never what I usually choose");
// what a child sees, and how it is told from its double
await B.db.writeJSON(["hub", "house", "To0l"], { a: 1 }, { name: "My Tool" }); await A.db.writeText(["hub", "house", "mytool"], "x", { name: "My Tool", version: "1" }); for (const c of await B.ledger.at(["hub", "house", "To0l"])) { await A.blobs.put(await B.blobs.get(c.hash)); await A.blobs.put(await B.blobs.get(c.meta)); await A.ledger.merge(Object.assign({}, c, { path: "hub\nhouse\nTo0l" })); }
const cd = await A.call("able.card", { path: ["hub", "house", "mytool"], full: true }), dd = await A.call("able.tell", { does: { op: "boiler.turn", params: { zone: "z1", to: 20, on: true } } }); ok(cd.name === "My Tool" && !/hub|\//.test(cd.name) && cd.signed.mine === 1 && cd.by.me && cd.same.some((x) => x.path.at(-1) === "To0l"), "a name, who stands behind it, and the other one that looks the same: " + cd.same.map((x) => x.path.join("/")));
const lc = await A.call("able.card", { path: ["hub", "house", "boiler", "zone", "z1"] }); ok(lc.pic === "🔥" && dd.text && dd.args.length === 3 && !dd.args.some((x) => /true|\[object/.test(x.v)), "an act in words: " + dd.text + " " + dd.args.map((x) => x.k + " " + x.v).join(", "));
// who has a say here: learned from whom I chose, who signs there and whom the place is open to; no kind of place is known by name
const mk = async (n) => LT.deriveIdentity([n + "1", n + "2", n + "3"], n + "@x"), mum = await mk("mum"), boss = await mk("boss"), odd = await mk("odd"); await A.call("people.link", ["mum@x", mum.pubHex, "family"]); await A.call("people.link", ["boss@x", boss.pubHex, "work"]);
const LAMP = (i) => ["hub", "flat", "room" + i, "lamp"], DESK = (i) => ["hub", "firm", "desk" + i, "printer"]; for (const i of [1, 2, 3]) { await A.db.writeJSON(LAMP(i), { on: false }, { kind: "lamp" }); await A.db.writeJSON(DESK(i), { on: false }, { kind: "printer" }); }
const say = async (id, path, body) => { const h = await A.blobs.putJSON(body); await A.ledger.claim(id, path, h, "", Date.now()); }; await say(mum, LAMP(1), { on: true }); await say(odd, LAMP(1), { on: true }); await say(odd, LAMP(2), { on: true });
let w = await A.call("able.who", { path: LAMP(2) }); ok(w.circles[0] && w.circles[0].tag === "family" && w.people[0].pub === mum.pubHex && !w.people.some((x) => x.pub === odd.pubHex), "a lamp: family first, because mum signs on the one beside it; a stranger who signs is not offered: " + JSON.stringify(w.circles));
await A.call("round.open", { at: DESK(1), title: "print?", agenda: [(await A.call("matter.raise", [{ kind: "able.print", text: "print?", acts: [{ id: "yes", label: "Y" }] }, { at: DESK(1) }])).path], who: { tag: "work", pubs: [A.id.pubHex, boss.pubHex] }, rule: { pass: "half" } });
w = await A.call("able.who", { path: DESK(3) }); const w2 = await A.call("able.who", { path: LAMP(3) }); ok(w.circles[0].tag === "work" && w.people[0].pub === boss.pubHex && w.people[0].why === "chosen" && w2.circles[0].tag === "family", "a printer at work: whom I chose for the one on the next desk; the lamp is still family's");
const gw = await LT.Gate.exec(A, { path: ["hub", "stranger"], name: "stranger", key: "hub/stranger" }, "call", ["able.who", { path: LAMP(1) }]).then(() => "told", () => "refused"), gc = await LT.Gate.exec(A, { path: ["hub", "stranger"], name: "stranger", key: "hub/stranger" }, "call", ["able.choices", { path: LAMP(1), t: "person" }]).then(() => "told", () => "refused"); ok(gw === "refused" && gc === "refused", "another person's program is never told who my people are");
// what goes in a field
let ch = await A.call("able.choices", { path: LAMP(2), t: "path" }); ok(ch.length > 2 && ch.every((x) => x.name && Array.isArray(x.v) && !x.name.includes("/")), "a field that wants a thing: " + ch.slice(0, 4).map((x) => (x.pic || "") + x.name).join(", ")); ch = await A.call("able.choices", { path: LAMP(2), t: "person", q: "mu" }); ok(ch.length === 1 && ch[0].v === mum.pubHex, "a field that wants a person, by a few letters");
// what others propose teaches me, if I know them, and never goes before my own
A.svc("blind", { roll: () => true }); const teach = async (id, n) => { const body = { v: 1, kind: "x", text: "roll?", acts: [{ id: "yes", label: "Y", does: { op: "blind.roll", params: { path: LAMP(1), to: n } } }] }; await A._able.told(body.acts, id.pubHex); }; await teach(odd, 1); let o1 = (await A.call("able.at", { path: LAMP(2), limit: 40 })).acts.find((a) => a.op === "blind.roll"); await teach(mum, 7); let o2 = (await A.call("able.at", { path: LAMP(2), limit: 40 })).acts.find((a) => a.op === "blind.roll");
ok((!o1 || o1.why !== "others") && o2 && o2.why === "others" && o2.params.to === 7 && o2.params.path.join("/") === LAMP(2).join("/"), "mum did it with hers, so it is offered for mine; what a stranger proposes is not learned");
// an enormous folder
const many = 20000, tr = A.ledger.tree, bp = ["hub", "flat", "box"]; const big0 = A.ledger.childrenOf.bind(A.ledger); A.ledger.childrenOf = async (p) => ((Array.isArray(p) ? p : [p]).join("/") === bp.join("/") ? Array.from({ length: many * 5 }, (_, i) => "item" + i) : big0(p)); const b0 = performance.now(); await A.call("able.at", { path: [...bp, "item7"] }); await A.call("able.who", { path: [...bp, "item7"] }); await A.call("able.choices", { path: [...bp, "item7"], t: "path" }); const b1 = performance.now() - b0; A.ledger.childrenOf = big0; ok(b1 < 1500, "one of a hundred thousand in a folder: " + Math.round(b1) + " ms for all three questions");
// under load
const t0 = performance.now(); for (let i = 0; i < 50000; i++) A._able.saw("app" + (i % 900) + ".do", { id: "x" + i, n: i }); const ms = performance.now() - t0, q0 = performance.now(); await A.call("able.at", { path: Z(2, 2) }); const q1 = performance.now() - q0; ok(ms < 2500 && q1 < 250 && JSON.stringify(await (async () => { await U.sleep(2300); return A.local.get(["able"]); })()).length < 400000, "fifty thousand acts of nine hundred programs: " + Math.round(ms) + " ms in all, an answer in " + Math.round(q1) + " ms");
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
