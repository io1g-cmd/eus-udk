// node test/pace-full.mjs — everybody I know is online at once and there is more than this device can take.
// Attention and the circle of distance must decide who is heard; nobody is asked, no program helps, no limit is loosened.
import { readFileSync } from "fs"; import { spawnSync } from "child_process"; import { fileURLToPath } from "url"; import { dirname, join } from "path";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), src = readFileSync(join(root, "test/pace.mjs"), "utf8"), cut = src.indexOf("// 1. coordinates"); // the same bench as pace.mjs
const { writeFileSync, rmSync } = await import("fs"), tmp = join(root, "test", ".pace-full.tmp.mjs");
writeFileSync(tmp, src.slice(0, cut) + `
const F = await node(), L = F.port.live, P = F.port.pace, hex = (i) => i.toString(16).padStart(64, "0"), N = 3000; await Place.home(F, { at: HK }); await P.settle(); P.setSelf("earth", HK);
// one core verifies about four hundred claims a second here; each costs 2.5 ms of it
let core = Promise.resolve(); const done = new Map(); L._ingest = (peer, kept) => (core = core.then(async () => { for (const c of kept) { const e = performance.now() + 2.5; while (performance.now() < e); done.set(c.sig, performance.now()); } await new Promise((r) => setImmediate(r)); }));
const kind = (i) => (i === 7 ? "look" : i % 100 === 1 ? "near" : i % 10 === 2 ? "region" : i % 2 ? "far" : "silent"), peers = [];
for (let i = 1; i <= N; i++) { const pub = hex(i), k = kind(i); if (k === "near") P.set({ peers: [{ pub, at: { lat: 22.29, lng: 114.17 } }] }, "x"); if (k === "region") P.hear(pub, { lat: 23, lng: 113 }); if (k === "far" || k === "look") P.hear(pub, { lat: -23, lng: -46 }); peers.push({ pub, k, sid: "s" + i, traceid: "p" + i, authed: true, send: () => true }); }
P.noteCall("any/app", "db.resolve", [["profile", "p7", hex(7)]]); // a program merely reads his profile
const at = new Map(), t0 = performance.now(); for (let r = 0; r < 3; r++) for (const p of peers) { const sig = p.k + ":" + p.sid + ":" + r; at.set(sig, performance.now()); L.ingest(p, { claims: [{ path: "profile\\n" + p.traceid + "\\n" + p.pub + "\\nstate\\n" + r, pub: p.pub, sig, ts: Date.now() }], hop: 0 }).catch(() => 0); if (Math.random() < .02) await new Promise((r) => setImmediate(r)); }
await U.sleep(4000); const stat = {}; for (const [sig, a] of at) { const k = sig.split(":")[0], s = stat[k] = stat[k] || { n: 0, got: 0, ms: [] }; s.n++; if (done.has(sig)) { s.got++; s.ms.push(done.get(sig) - a); } }
const out = {}; for (const k in stat) { const m = stat[k].ms.sort((a, b) => a - b); out[k] = { heard: Math.round(stat[k].got / stat[k].n * 100) + "%", half: Math.round(m[m.length >> 1] || -1) + " ms", worst: Math.round(m.at(-1) || -1) + " ms" }; } console.log(JSON.stringify(out));
const h = (k) => stat[k].got / stat[k].n, mid = (k) => stat[k].ms[stat[k].ms.length >> 1] ?? 1e9; if (process.argv[2] !== "show") {
ok(h("look") === 1 && h("near") === 1, "whoever I look at and whoever is beside me are all heard"); ok(mid("near") < mid("region") / 3 && stat.look.ms.at(-1) < 1500, "first of all: beside me half within " + Math.round(mid("near")) + " ms, looked at within " + Math.round(stat.look.ms.at(-1)) + " ms"); ok(h("region") >= h("silent") && h("silent") >= h("far"), "then my region, then those who say nothing, the far side last");
// a flood from someone I look at is still a flood
let struck = 0; F.port._strike = () => { struck++; }; for (let i = 0; i < 100; i++) await L.ingest(peers[6], { claims: Array.from({ length: 32 }, (_, j) => ({ path: "x\\n" + i + j, pub: peers[6].pub, sig: "f" + i + "-" + j, ts: Date.now() })), hop: 0 }); ok(struck > 0, "attention opens no door to a flood: the old limit still strikes");
// with room to spare everybody passes at once
await U.sleep(900); L._later.length = 0; done.clear(); await core; const q = peers.find((p) => p.k === "silent"), a = performance.now(); await L.ingest(q, { claims: [{ path: "profile\\nq\\n" + q.pub + "\\nz", pub: q.pub, sig: "calm", ts: Date.now() }], hop: 0 }); await U.sleep(60); ok(done.has("calm") && done.get("calm") - a < 60, "with room to spare nobody waits for the circle"); }
console.log(fail + " failed"); process.exit(fail ? 1 : 0);
`);
const r = spawnSync(process.execPath, [tmp, process.argv[2] || ""], { stdio: "inherit", cwd: root }); rmSync(tmp); process.exit(r.status);
