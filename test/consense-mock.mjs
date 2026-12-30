// test/consense-mock.mjs — a page with the real ConSense screens over a pretend kernel.
// The shapes returned here are the contract core/bond.js must meet.
import { readFileSync } from "fs";
import { world } from "./consense-world.mjs";

const read = (rel) => readFileSync(new URL("../" + rel, import.meta.url), "utf8");
export const bodyOf = (rel) => { const s = read(rel); return s.slice(s.indexOf("{", s.indexOf("function")) + 1, s.lastIndexOf("}")); };
export const screens = () => Object.fromEntries(["home", "map", "case", "sense", "tree", "worth", "people", "field", "tie", "me", "table", "setting", "guide", "about", "outer"].map((n) => [n, bodyOf(`hub/consense/${n}.js`)]));

export async function openConsense(page, { theme = "light", lang = "en", bonds = 14, target = null, matters = 20000 } = {}) {
  const css = /const CSS = `([\s\S]*?)`;/.exec(read("sys/theme.js"))[1];
  await page.setContent(`<!doctype html><html data-lt-theme="${theme}"><style>${css}html,body,#app{height:100%;margin:0}</style><div id="app"></div></html>`);
  await page.evaluate(({ launcher, src, lang, bonds, target, matters, worldSrc }) => {
    const U = 1e6, DAY = 86400000, now = Date.now(), today = Math.floor(now / DAY), LIFE = 43830;
    const hex = (i) => (i * 2654435761 % 4294967296 >>> 0).toString(16).padStart(8, "0").repeat(8);
    const names = ["Amara", "Kofi", "Wing", "Peter", "Lena", "Tomás", "Yuki", "Noor", "Elif", "Sanjay", "Mei", "Olu", "Ingrid", "Rafa"];
    const ages = [2200, 830, 410, 50, 10, 365, 27, 140, 3, 90, 1200, 61, 18, 240];
    const lim = (n) => Math.floor(U * n * Math.min(1, n / 40) * (1 + n / LIFE));
    const S = window.__S = { calls: [], watchers: [], on: {}, src, hash: { map: "r1", case: "c1", sense: "n1", tree: "e1", worth: "w1", home: "h1", people: "p1", field: "f1", tie: "i1", me: "m1", link: "l1", table: "t1", setting: "s1", guide: "g1" } };
    const list = Array.from({ length: bonds }, (_, i) => {
      const n = ages[i % ages.length], cap = 2 * LIFE * U, limit = Math.min(cap, lim(n)), net = Math.round(limit * ((i * 37 % 100) / 100 - 0.5));
      return { pub: hex(i + 1), tid: (names[i % names.length] + (i >= names.length ? i : "")).toLowerCase() + "@x", name: names[i % names.length] + (i >= names.length ? " " + i : ""), n, day: today, first: today - n - 2,
        limit, cap, net, rooms: { out: limit - net, in: limit + net }, pace: Math.max(40 * U, Math.floor(limit / 10)), daily: Math.max(40 * U, Math.floor(limit / 10)), state: i === 7 ? "faded" : i === 9 ? "paused" : i % 3 ? "away" : "live", echo: i === 7 ? "e1" : "", grid: Array.from({ length: 40 }, (_, d) => (40 - d <= n && (d * 7 + i) % 11 ? "1" : "0")).join("") };
    });
    const free = list.filter((b) => b.state !== "faded" && b.state !== "paused").reduce((s, b) => s + b.rooms.out, 0);
    const view = () => ({ now: Date.now(), me: { pub: hex(99), tid: "me@x" }, free, today: Math.min(12, bonds) * U + 420000, bonds: list,
      series: Array.from({ length: 401 }, (_, i) => ({ day: today - 400 + i, free: Math.round(free * (0.25 + 0.75 * (i / 400) ** 1.2) + Math.sin(i / 3) * free * 0.012) - (i === 400 ? 0 : 0) })),
      flows: !bonds ? [] : Array.from({ length: 9 }, (_, i) => ({ id: "f" + i, ts: now - (i * i * 7 + 1) * 60000, pub: list[(i * 3) % bonds].pub, dir: i % 2 ? "out" : "in", amt: Math.round((1 + i * 1.37) * U), fee: i % 4 === 1 ? 14000 : 0, hops: 1 + i % 4, state: i === 6 ? "undone" : "done" })),
      word: { signed: S.signed !== false }, gains: list.filter((b) => b.state !== "faded").slice(0, 12).map((b, i) => ({ id: "g" + i, ts: now - (i * 13 + 4) * 60000, pub: b.pub, amt: i % 5 === 3 ? 5000 : Math.round(U * Math.min(2, b.n / 20)), kind: i % 5 === 3 ? "fee" : "day" })),
      echoes: bonds > 7 ? [{ id: "e1", who: list[7].pub, tid: list[7].tid, kind: "split", rule: { name: "One line, one word" }, check: "once", marks: 6, ts: now - 7200000 }] : [] });
    const line = (v) => ({ v: 1, by: hex(8), realm: "bond/9c1e", lane: "71f0c2aa90b3", seq: 41, body: { out: v, locks: [] } });
    const poll = (seg, i, text, votes, options) => ({ path: ["topic", seg, "p" + i], seg: "p" + i, kind: "poll", author: { pub: hex(i + 3), tid: "amara@x" }, ts: now, text, replies: 2, poll: { options }, touch: { n: votes.reduce((a, b) => a + b, 0), votes, mine: { vote: 0 } } });
    const P = [poll("table·world·historymap·gate", 1, "Should the harbour gate stay open at night?\n⟦/hub/world/harbour " + hex(4) + "⟧", [14, 5], ["Agree", "Not yet"]), poll("table·consense·guide", 2, "Shorter wording for the first greeting", [6, 3, 1], ["A", "B", "Keep"])];
    const kernel = {
      id: { pubHex: hex(99) },
      on: (ev, fn) => { (S.on[ev] = S.on[ev] || []).push(fn); return () => { S.on[ev] = S.on[ev].filter((x) => x !== fn); }; },
      call: async (name, p) => {
        S.calls.push([name, p]);
        if (/^(matter|relation|round|sense|layer)\./.test(name)) { const t0 = performance.now(), r = S.world(name, p); (S.cost = S.cost || []).push([name, performance.now() - t0]); return r === undefined ? null : structuredClone(r); }
        if (name === "bond.view") return view();
        if (name === "bond.quote") {
          const b = list.find((x) => x.pub === p.to), n = b ? 1 : 4;
          if (b && p.amt > Math.min(b.rooms.out, b.pace)) return { ok: false, why: "Not enough room" };
          const hops = Array.from({ length: n }, (_, i) => ({ fee: i < n - 1 ? Math.ceil(p.amt * 0.005) : 0 })), fee = hops.reduce((s, h) => s + h.fee, 0);
          return { ok: true, id: "q1", amt: p.amt, fee, send: p.amt + fee, hops, ms: 180 };
        }
        if (name === "bond.send") return { ok: true, id: "f99", ms: 210 };
        if (name === "bond.echo") return { id: "e1", who: list[7].pub, tid: list[7].tid, kind: "split", ok: true, a: line(12000000), b: line(3000000), steps: ["shape", "signer", "same place", "different words"].map((n) => ({ name: n, ok: true })), rule: { name: "One line, one word", path: ["hub", "sys", "rule", "base"], hash: hex(12), check: "once" }, marks: list.slice(0, 6).map((b) => ({ pub: b.pub, tid: b.tid, ts: now })) };
        if (name === "bond.word") { if (p && p.sign) S.signed = true; return { signed: S.signed !== false, rules: [{ path: ["hub", "sys", "rule", "base"], hash: hex(12), name: "One line, one word", signed: S.signed !== false }] }; }
        if (name === "mine.devices") return [{ id: "d1", label: "iPhone", kind: "self", here: true, online: true, seen: now, behind: 0 }, { id: "d2", label: "Windows", kind: "self", online: true, seen: now, behind: 128 }, { id: "d3", label: "Console", kind: "self", online: false, seen: now - 9e7, behind: null }, { id: hex(61), label: "Car", kind: "thing", online: true, seen: now, grant: { on: ["map", "home/garage"], can: ["read"] } }, { id: hex(62), label: "House robot", kind: "thing", online: false, seen: now - 4e6, grant: { on: ["home"], can: ["read", "answer"] } }];
        if (name === "mine.add") return { id: "x", code: "eus-mine:" + "a1b2".repeat(40), qr: "<svg viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"10\"/></svg>" };
        if (name === "bond.kin") return { guards: list.slice(0, 7), mine: null };
        if (name === "bond.know") { S.link.kin = []; return { ok: true }; }
        if (name === "outer.view") return { carry: { address: "0x52908400098527886E0F7030069857D2E4169EE7" }, words: null };
        if (name === "key.issued") return [{ sub: hex(3), subTid: "wing@x", role: "editor", on: ["topic/harbour"], ok: true, path: ["key"] }];
        if (name === "people.card") return { tid: "fong@eus", pub: hex(99), text: "fong@eus" };
        if (name === "topic.list") return p.path.length === 1 ? { items: P.map((c) => ({ seg: c.path[1], path: c.path.slice(0, 2), posts: 1 })), next: null } : { items: P.filter((c) => c.path[1] === p.path[1]), next: null };
        if (name === "topic.scan") return { items: [["New ferry timetable is out", "Wing"], ["Anyone baking for the fair?", "Mei"]].map(([text, who], i) => ({ path: ["topic", "harbour", "s" + i], kind: "note", author: { pub: hex(20 + i), tid: who }, text, replies: i + 1, touch: { n: 0, votes: [], mine: {} } })) };
        if (name === "topic.get") return P.find((c) => c.path.join() === p.path.join()) || null;
        if (name === "topic.thread") return { posts: [{ path: ["r1"], author: { pub: hex(5), tid: "wing@x" }, text: "Lamps would solve most of it." }, { path: ["r2"], author: { pub: hex(6), tid: "peter@x" }, text: "Try forty days, then look again." }] };
        if (name === "topic.post") return { path: P[0].path };
        if (name === "pkg.versions") return { main: { hash: "m1aaaaaaaaaaaa", version: "1.1", votes: 2 }, localOnly: [], versions: [
          { hash: "m1aaaaaaaaaaaa", version: "1.1", votes: 2, recent: 0, main: true, pubs: [] }, { hash: "b1bbbbbbbbbbbb", version: "1.0", votes: 0, builtin: 201, runsHere: true, pubs: [] }, { hash: "r2cccccccccccc", version: "1.2", votes: 1, recent: 1, isRising: true, pubs: [] }] };
        return null;
      },
      db: { verdict: async (p) => ({ hash: S.hash[p[p.length - 1]] || "" }), resolveText: async (p) => S.src[p[p.length - 1]] ?? null, watch: (_p, fn) => { S.watchers.push(fn); return () => {}; }, endorse: async (...a) => { S.calls.push(["endorse", a]); }, remove: async (...a) => { S.calls.push(["remove", a]); } },
    };
    S.world = new Function("return " + worldSrc)()(S, { matters });
    S.kernel = kernel; S.list = list;
    const lines = ["See you at the harbour at six?", "Sent the photos, tell me which one", "Thanks for yesterday!", "Can you check the new map version?", "好，明天見", "Running ten minutes late"];
    const T0 = now - 86400000, L = S.link = {
      subs: new Set(), msgs: {}, tags: { friend: "Friends", family: "Family", team: "Team", fans: "Fans" },
      people: list.map((b, i) => ({ key: b.pub, kind: "dm", pub: b.pub, tid: b.tid, name: b.name, about: "", tags: [Object.keys({ friend: 1, family: 1, team: 1, fans: 1 })[i % 4]], online: b.state === "live", last: { ts: now - (i * i * 9 + 2) * 60000, text: lines[i % lines.length], dir: "in" }, unread: i < 3 ? i + 1 : 0, pinned: false, muted: false, draft: "" }))
        .concat(bonds ? [{ key: "g1", kind: "group", gid: "g1", mine: true, pub: "", tid: "", name: "Harbour crew", tags: [], members: list.slice(0, 3).map((b) => ({ pub: b.pub, name: b.name })), last: { ts: now - 3e6, text: "Wing: tide is turning", dir: "in" }, unread: 0 }] : []),
      requests: bonds ? [{ pub: hex(70), tid: "zuri@x", name: "Zuri", tags: ["friend"], ts: now - 9e5, vouch: 3 }] : [], kin: bonds ? [{ id: "k1", pub: hex(71), name: "Lena", tid: "lena@x", ts: now - 4e5 }] : [],
    };
    const fire = () => { for (const f of [...L.subs]) f(); }, P1 = (k) => L.people.find((p) => p.key === k), log = (n, v) => { S.calls.push(["link." + n, v]); return v; };
    S.fire = fire;
    S.openLink = () => ({
      on: (f) => { L.subs.add(f); return () => L.subs.delete(f); }, close: () => { S.linkClosed = true; },
      counts: async () => ({ asks: L.requests.length + L.kin.length, unread: L.people.reduce((n, p) => n + (p.unread || 0), 0) }),
      people: async () => L.people.map((p) => Object.assign({}, p)), inbox: async () => ({ requests: L.requests.slice(), kin: L.kin.slice() }),
      tags: async () => Object.entries(L.tags).map(([tag, label]) => ({ tag, label, n: L.people.filter((p) => p.tags.includes(tag)).length })),
      thread: async (k) => ({ typing: false, readTs: T0 + 8e6, msgs: (L.msgs[k] = L.msgs[k] || [["in", "Morning! The new pier opened."], ["out", "Saw it, looks great"], ["in", "Coffee there later?"], ["out", "Yes. I still owe you for the tickets."]].map(([dir, text], i) => ({ id: "m" + i, ts: T0 + i * 4e6, dir, kind: "text", text, who: { pub: k, name: (P1(k) || {}).name } })).concat([{ id: "m9", ts: now - 12e4, dir: "in", kind: "text", text: (P1(k) || { last: {} }).last.text, who: { pub: k, name: "Wing" } }])).slice() }),
      send: async (k, b) => { log("send", { k, b }); (L.msgs[k] = L.msgs[k] || []).push({ id: "n" + L.msgs[k].length, ts: Date.now(), dir: "out", kind: "text", text: b.text, re: b.re, who: {} }); if (P1(k)) P1(k).last = { ts: Date.now(), text: b.text, dir: "out" }; fire(); },
      read: async (k) => { log("read", k); if (P1(k)) P1(k).unread = 0; fire(); }, draft: async (k, t) => { if (P1(k)) P1(k).draft = t; }, typing: () => {}, call: async (k, v) => log("call", { k, v }), attach: async (k, t) => log("attach", { k, t }), openItem: async (k, id) => log("openItem", { k, id }),
      hide: async (k, id) => { log("hide", { k, id }); L.msgs[k] = L.msgs[k].filter((m) => m.id !== id); }, forward: async (k, id, to) => log("forward", { k, id, to }), alias: async (pub, name) => { log("alias", { pub, name }); P1(pub).alias = name; if (name) P1(pub).name = name; },
      edit: async (k, e) => { log("edit", { k, e }); if (e.name) P1(k).name = e.name; }, leaveGroup: async (k) => { log("leaveGroup", k); L.people = L.people.filter((p) => p.key !== k); fire(); },
      accept: async (pub) => { log("accept", pub); L.requests = []; fire(); }, dismiss: async (pub) => { log("dismiss", pub); L.requests = []; fire(); }, meet: async (p) => log("meet", p), scan: async () => null, find: async (q) => [{ pub: hex(80), tid: q, name: q }],
      group: async (name, pubs) => { log("group", { name, pubs }); return "g1"; }, setTags: async (pub, t) => { log("setTags", { pub, t }); P1(pub).tags = t; fire(); },
      social: async () => ({}), settle: async () => {}, actions: async () => [], act: async () => {},
      social: async () => ({}), settle: async () => {},
      relation: async () => ({ apps: [["talk", "Messages"], ["topic", "Round table"], ["market", "Market"], ["historymap", "HistoryMap"]].map(([id, label]) => ({ id, label, on: true })), vouchers: list.slice(0, 4), of: 11 }),
      setApp: async (pub, app, on) => log("setApp", { pub, app, on }), flag: async (k, f, on) => { log("flag", { k, f, on }); P1(k)[f === "pin" ? "pinned" : "muted"] = on; },
      me: async () => ({ pub: hex(99), tid: "fong@eus", name: "Fong", about: "Maps and people" }), saveMe: async (v) => log("saveMe", v),
    });
    src.link = "return { open: async () => window.__S.openLink() };";
    new Function("kernel", "container", "LT", "target", launcher)(kernel, document.querySelector("#app"), { ui: { lang } }, target);
  }, { launcher: bodyOf("hub/consense.js"), src: screens(), lang, bonds, target, matters, worldSrc: world.toString() });
}
