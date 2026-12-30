// node test/hub-updates.mjs — Hub › Updates and Publish, and core/pkg.js track / rising / publish. No live EUS server.
import { readFileSync, mkdirSync } from "fs";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const hubSrc = readFileSync(new URL("../hub/hub.js", import.meta.url), "utf8");
const hubBody = hubSrc.slice(hubSrc.indexOf("{") + 1, hubSrc.lastIndexOf("}"));
const pkgSrc = readFileSync(new URL("../core/node.js", import.meta.url), "utf8") + "\n" + readFileSync(new URL("../core/pkg.js", import.meta.url), "utf8");
const shot = "/tmp/linetree-hub-shots";
mkdirSync(shot, { recursive: true });
let fail = 0;
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };
const H = (c) => c.repeat(64);
const ME = H("e"), A = H("a"), B = H("b"), C = H("c"), O1 = H("1"), O2 = H("2"), O3 = H("3");

const browser = await chromium.launch();
try {
  // ---- core/pkg.js on a fake kernel ----------------------------------------------------------
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent("<!doctype html><body></body>");
  const r = await page.evaluate(async ({ pkgSrc, ME, A, B, C, O1, O2, O3 }) => {
    const out = {};
    const DAY = 86400000, now = Date.now();
    const V1 = "1".repeat(64).replace(/^1/, "f"), V2 = "2".repeat(64).replace(/^2/, "f"), V3 = "3".repeat(64).replace(/^3/, "f");
    const metas = { m1: { kind: "app", name: "Game", version: "1.0.0" }, m2: { kind: "app", name: "Game", version: "1.1.0", notes: "faster" }, m3: { kind: "app", name: "Game", version: "2.0.0-dev" } };
    const claims = new Map(); // path key → [{pub, hash, meta, ts}]
    const put = (segs, c) => { const k = segs.join("\n"); claims.set(k, (claims.get(k) || []).concat([c])); };
    put(["hub", "game"], { pub: O1, hash: V1, meta: "m1", ts: now - 90 * DAY });
    put(["hub", "game"], { pub: O2, hash: V1, meta: "m1", ts: now - 80 * DAY });
    put(["hub", "game"], { pub: O3, hash: V1, meta: "m1", ts: now - 70 * DAY });
    put(["hub", "game"], { pub: A, hash: V2, meta: "m2", ts: now - 5 * DAY });
    put(["hub", "game"], { pub: B, hash: V2, meta: "m2", ts: now - 2 * DAY });
    put(["hub", "game"], { pub: C, hash: V3, meta: "m3", ts: now - 1 * DAY });
    put(["hub", "game", ".pkg", "level1"], { pub: O1, hash: "p1", meta: "", ts: now - 90 * DAY });
    put(["hub", "game", ".pkg", "level1"], { pub: A, hash: "pA", meta: "", ts: now - 5 * DAY });
    const blobs = new Map();
    const enc = (s) => new TextEncoder().encode(s);
    const home = ["activity", "me@t", ME];
    const ws = [...home, "dev", "game2.js"];
    blobs.set("wsrc", enc("container.textContent = 'v2';"));
    put(ws, { pub: ME, hash: "wsrc", meta: "", ts: now });
    put([...home, "bad.js"], { pub: ME, hash: "wbad", meta: "", ts: now });
    blobs.set("wbad", enc("this is not ) code"));
    const kids = (segs) => {
      const pre = segs.join("\n");
      const s = new Set();
      for (const k of claims.keys()) {
        if (pre && !k.startsWith(pre + "\n")) continue;
        const rest = (pre ? k.slice(pre.length + 1) : k).split("\n");
        if (rest[0]) s.add(rest[0]);
      }
      return [...s];
    };
    const latestOf = (segs) => { const m = new Map(); for (const c of claims.get(segs.join("\n")) || []) { const cur = m.get(c.pub); if (!cur || c.ts > cur.ts) m.set(c.pub, c); } return [...m.values()]; };
    const confirms = [];
    const local = new Map();
    const writes = [];
    window.LT = {
      U: { utf8: enc, text: (b) => new TextDecoder().decode(b) },
      ui: { confirm: async (t) => { confirms.push(t); return true; } },
    };
    const svc = {};
    const k = {
      id: { pubHex: ME, traceid: "me@t" },
      svc: (name, api) => { svc[name] = api; },
      local: { get: async (key) => local.get(key.join("/")) || null, set: async (key, v) => { local.set(key.join("/"), JSON.parse(JSON.stringify(v))); } },
      ledger: {
        at: async (segs) => (claims.get([].concat(segs).join("\n")) || []).slice(),
        childrenOf: async (segs) => kids([].concat(segs)),
        each: async (prefix, cb) => { for (const [key, list] of claims) if (key === prefix || key.startsWith(prefix + "\n")) for (const c of list) cb(Object.assign({ path: key }, c)); },
      },
      trust: {
        activityHome: () => home.slice(),
        best: async (segs) => {
          const by = new Map();
          for (const c of latestOf(segs)) if (c.hash) by.set(c.hash, (by.get(c.hash) || 0) + 1);
          const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0];
          if (!top) return null;
          const c = latestOf(segs).find((x) => x.hash === top[0]);
          return { hash: top[0], meta: c.meta, votes: top[1] };
        },
      },
      blobs: { getJSON: async (h) => metas[h] || null, get: async (h) => blobs.get(h) },
      db: {
        view: async (segs) => { const l = latestOf(segs)[0]; return l ? { verdict: { hash: l.hash, meta: l.meta }, bytes: blobs.get(l.hash) } : { verdict: null, bytes: undefined }; },
        write: async (segs, bytes, meta) => { writes.push({ segs: segs.slice(), text: new TextDecoder().decode(bytes), meta }); return { hash: "new" + writes.length }; },
      },
    };
    new Function(pkgSrc)();
    LT.Pkg.mount(k);
    const P = svc.pkg;

    const rise = await P.rising({ days: 40 });
    out.riseHashes = rise.rows.map((x) => x.hash);
    out.riseFirstVotes = rise.rows[0] && rise.rows[0].votes;
    out.riseMain = rise.rows[0] && rise.rows[0].main && rise.rows[0].main.hash;
    out.riseNotes = rise.rows[0] && rise.rows[0].notes;
    out.pioneer = rise.pioneers[0] && rise.pioneers[0].pub;
    out.V = { V1, V2, V3 };

    await P.track({ path: ["hub", "game"], hash: V2, pub: A, by: ["hub", "hub"] });
    out.confirmsAfterHub = confirms.length;
    out.trackedRoot = (await k.db.track(["hub", "game"], { hash: V1 })).hash;
    out.trackedChild = (await k.db.track(["hub", "game", ".pkg", "level1"], { hash: "p1" })).hash;
    out.otherPath = (await k.db.track(["hub", "other"], { hash: "x" })).hash;
    out.list = (await P.track({})).length;
    await P.track({ path: ["hub", "game"], pub: C, by: ["hub", "engine", "mi", "helper"] });
    out.confirmsAfterAgent = confirms.length;
    out.followRoot = (await k.db.track(["hub", "game"], { hash: V1 })).hash;
    await P.track({ path: ["hub", "game"], off: true, by: ["hub", "hub"] });
    out.offRoot = (await k.db.track(["hub", "game"], { hash: V1 })).hash;
    try { await P.track({ path: ["hub", "game"], hash: "9".repeat(64), by: ["hub", "hub"] }); out.unsignedTrack = "accepted"; } catch (e) { out.unsignedTrack = String(e.message); }

    try { await P.publish({ path: ["hub", "game"], from: [...home, "bad.js"], version: "3.0.0", by: ["hub", "hub"] }); out.badParse = "accepted"; } catch (e) { out.badParse = String(e.message); }
    try { await P.publish({ path: ["hub", "game"], from: ["profile", "x", "y.js"], version: "3.0.0", by: ["hub", "hub"] }); out.outside = "accepted"; } catch (e) { out.outside = String(e.message); }
    try { await P.publish({ path: ["hub", "game"], from: ws, by: ["hub", "hub"] }); out.noVersion = "accepted"; } catch (e) { out.noVersion = String(e.message); }
    const before = confirms.length;
    const pub1 = await P.publish({ path: ["hub", "game"], from: ws, name: "Game", version: "1.2.0", notes: "new levels", by: ["hub", "engine", "mi", "helper"] });
    out.agentConfirm = confirms.length - before;
    out.agentConfirmText = confirms[confirms.length - 1];
    out.pubWrite = writes[0];
    out.pubBase = pub1.base;
    return out;
  }, { pkgSrc, ME, A, B, C, O1, O2, O3 });
  ok(r.riseHashes.length === 2 && r.riseHashes[0] === r.V.V2 && r.riseHashes[1] === r.V.V3, "rising lists challengers, most backed first, main excluded");
  ok(r.riseFirstVotes === 2 && r.riseMain === r.V.V1 && r.riseNotes === "faster", "rising carries votes, main and notes");
  ok(r.pioneer === A, "the author whose version others backed leads pioneers");
  ok(r.confirmsAfterHub === 0, "Hub tries a version without a second confirm");
  ok(r.trackedRoot === r.V.V2 && r.trackedChild === "pA" && r.otherPath === "x", "a pinned version runs here; its payload follows the signer; other paths keep consensus");
  ok(r.list === 1, "track lists what this identity tries");
  ok(r.confirmsAfterAgent === 1 && r.followRoot === r.V.V3, "an agent asking to follow a signer needs the user's confirm");
  ok(r.offRoot === r.V.V1, "back to main restores consensus");
  ok(/nobody signed/.test(r.unsignedTrack), "cannot try a version nobody signed");
  ok(/does not parse/.test(r.badParse), "publish refuses source that does not parse");
  ok(/workspace/.test(r.outside), "publish reads only from the workspace");
  ok(/version/.test(r.noVersion), "publish needs a version");
  ok(r.agentConfirm === 1 && /from \/activity/.test(r.agentConfirmText) && /\/hub\/game/.test(r.agentConfirmText), "an agent's publish asks once and names source and target");
  ok(r.pubWrite && r.pubWrite.segs.join("/") === "hub/game" && r.pubWrite.meta.kind === "app" && r.pubWrite.meta.version === "1.2.0" && r.pubWrite.meta.notes === "new levels" && r.pubWrite.text.includes("v2"), "publish signs the standard package shape");
  ok(r.pubBase === r.V.V1, "publish records the main version it builds on");
  ok(!errors.length, "pkg no page errors " + errors.join("; "));
  await page.close();

  // ---- Hub UI ---------------------------------------------------------------------------------
  for (const [w, h, tag] of [[390, 844, "390x844"], [1280, 800, "1280x800"]]) {
    const p = await browser.newPage({ viewport: { width: w, height: h }, locale: "en-US" });
    const errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.setContent("<!doctype html><style>:root{--lt-bg:#f6f3ee;--lt-text:#1c1915;--lt-muted:#6b645c;--lt-surface:#fff;--lt-surface-2:#f3eee7;--lt-border:#e4ddd3;--lt-accent:#8b5a2b;--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-mono:ui-monospace,monospace}html,body,#app{height:100%;margin:0}</style><div id=app style=height:100%></div>");
    await p.evaluate(({ body, ME, A, B }) => {
      const store = { calls: [], endorsed: null, tracked: [] };
      window.__store = store;
      const V2 = "f" + "2".repeat(63), V1 = "f" + "1".repeat(63);
      const home = ["activity", "me@t", ME];
      const kernel = {
        id: { pubHex: ME, traceid: "me@t" },
        config: { carry: {} },
        call: async (name, params) => {
          store.calls.push([name, params]);
          if (name === "pkg.rising") return { days: 40, more: 0, rows: [{ path: ["hub", "game"], name: "Game", kind: "app", main: { hash: V1, votes: 3, version: "1.0.0" }, hash: V2, meta: "m2", votes: 2, recent: 2, author: A, ts: Date.now(), first: Date.now() - 86400000, version: "1.1.0", notes: "Faster start", base: V1, pubs: [A, B], mine: false, trying: false }], pioneers: [{ pub: A, versions: 1, backers: 1 }] };
          if (name === "pkg.track") { if (params && params.path) store.tracked.push(params); return []; }
          if (name === "pkg.publish") return { path: params.path, hash: "h", version: params.version };
          if (name === "pkg.info") return { name: "Game", version: "1.0.0" };
          return null;
        },
        db: {
          watch: () => () => {},
          resolveJSON: async () => null,
          meta: async () => null,
          endorse: async (segs, hash) => { store.endorsed = { segs: segs.slice(), hash }; },
          remove: async () => {},
          verdict: async () => null,
          inspect: async () => ({ claims: [] }),
        },
        trust: { best: async () => null, peerInfo: async (pub) => ({ traceid: pub === ME ? "me@t" : pub.slice(0, 1) + "@t" }), impressions: async () => ({}) },
        ledger: { childrenOf: async (segs) => (segs.join("/") === home.join("/") ? ["dev"] : segs.join("/") === home.join("/") + "/dev" ? ["tool.js"] : []) },
        listMenu: async () => [],
        canRun: async () => false,
      };
      const LT = {
        PATHS: { HUB: ["hub"], PROFILE: ["profile"] },
        ui: { alert: async () => {}, confirm: async () => true, choice: async () => null },
        Carry: { suggestVia: () => "peers" },
        Sign: { hubNames: async () => [], hubEntry: async () => null },
      };
      new Function("kernel", "container", "LT", body)(kernel, document.querySelector("#app"), LT);
    }, { body: hubBody, ME, A, B });
    await p.locator("[data-tab=updates]").click();
    await p.locator(".hb-rise").waitFor({ timeout: 8000 });
    const card = await p.locator(".hb-rise").innerText();
    ok(/Game/.test(card) && /v1\.1\.0/.test(card) && /Faster start/.test(card) && /Main v1\.0\.0/.test(card) && /\+2/.test(card), tag + " rising card shows version, notes, momentum and main");
    ok(/Pioneers/.test(await p.locator(".hb-bd").innerText()), tag + " pioneers listed");
    await p.screenshot({ path: shot + "/updates-" + tag + ".png" });
    await p.locator("[data-backv]").first().click();
    await p.waitForFunction(() => window.__store.endorsed && window.__store.endorsed.segs.join("/") === "hub/game");
    ok(true, tag + " back this endorses that version");
    await p.locator("[data-try]").first().click();
    await p.waitForFunction(() => window.__store.tracked.some((t) => t.hash && t.pub));
    ok(true, tag + " try this version tracks hash and signer");
    await p.locator("[data-follow]").first().click();
    await p.waitForFunction(() => window.__store.tracked.some((t) => t.pub && !t.hash));
    ok(true, tag + " follow tracks the pioneer");
    await p.locator(".hb-rise .hb-nm b").first().click({ button: "right" });
    const menu = await p.locator(".hb-ctx").innerText();
    ok(/Back this/.test(menu) && /Try this version/.test(menu) && /Details/.test(menu), tag + " rising card has a context menu");
    await p.keyboard.press("Escape");
    await p.mouse.click(5, 5);

    await p.locator("[data-tab=publish]").click();
    await p.locator("[data-publish]").waitFor({ timeout: 8000 });
    ok(/tool\.js/.test(await p.locator(".hb-pick").first().innerText()), tag + " workspace sources listed");
    await p.screenshot({ path: shot + "/publish-" + tag + ".png", fullPage: true });
    await p.locator("[data-src]").first().click();
    await p.locator("[data-publish]").waitFor();
    ok((await p.locator("[data-f=slug]").inputValue()) === "tool", tag + " path suggested from the file name");
    await p.locator("[data-f=version]").fill("0.2.0");
    await p.locator("[data-f=notes]").fill("first cut");
    await p.locator("[data-publish]").click();
    await p.waitForFunction(() => window.__store.calls.some(([n]) => n === "pkg.publish"));
    const sent = await p.evaluate(() => window.__store.calls.find(([n]) => n === "pkg.publish")[1]);
    ok(sent.path.join("/") === "hub/tool" && sent.from.join("/").endsWith("dev/tool.js") && sent.version === "0.2.0" && sent.notes === "first cut", tag + " publish sends the package spec");
    await p.locator("[data-pd-updates]").waitFor({ timeout: 5000 });
    ok(/Published/.test(await p.locator(".hb-bd").innerText()), tag + " published screen");
    ok(!errs.length, tag + " no page errors " + errs.join("; "));
    await p.close();
  }
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.stack || e);
}
await browser.close();
console.log(JSON.stringify({ ok: fail === 0, failed: fail, shot }));
process.exit(fail ? 1 : 0);
