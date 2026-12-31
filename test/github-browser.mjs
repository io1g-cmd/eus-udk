// node test/github-browser.mjs - the real shell in Chromium, only GitHub itself played by the test: look, install,
// open, update what changed, remove; an app can ask for the panel but never press it.
import { createHash } from "crypto";
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), PORT = 17867, base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 390, height: 844 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(base); await p.waitForSelector("#q1"); for (const [k, v] of [["#q1", "red"], ["#q2", "blue"], ["#q3", "green"], ["#tid", "up@x"]]) await p.fill(k, v); await p.click("#go");
  await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  for (let i = 0; i < 4; i++) { const c = p.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last(); if (!(await c.count())) break; await c.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); }
  const sha = (s) => createHash("sha256").update(s).digest("hex"), git = (s) => createHash("sha1").update("blob " + Buffer.byteLength(s) + "\0" + s).digest("hex");
  const show = (v) => "container.innerHTML = '<h1 id=who>star " + v + "</h1><pre id=lv></pre>'", level = "l".repeat(200000);
  const rel = (v, extra = {}) => { const files = { "app.js": show(v), "assets/level.bin": level, "lang/zh-TW.json": JSON.stringify({ v: 1, lang: "zh-TW", strings: { Open: "開" } }), ...(extra.files || {}) }; const man = { v: "eus.github/1", name: "Starfield", version: v + ".0.0", kind: "game", description: "Arcade space shooter.", entry: "app.js", limits: extra.limits || { deny: ["camera", "geo"] }, languages: { "zh-TW": "lang/zh-TW.json" }, files: Object.entries(files).map(([path, s]) => ({ path, size: Buffer.byteLength(s), sha256: sha(s) })) }; return { ...files, "eus.json": JSON.stringify(man) }; };
  const C1 = "1".repeat(40), C2 = "2".repeat(40), repo = { [C1]: rel(1), [C2]: rel(2, { limits: { deny: ["camera"] } }) }; let tags = [{ name: "v1.0.0", commit: { sha: C1 } }]; const got = [];
  const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "*" }, json = (r, x, s = 200) => r.fulfill({ status: s, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(x) });
  await p.route("https://api.github.com/**", (r) => { const u = new URL(r.request().url()).pathname; got.push(u); if (!u.startsWith("/repos/acme/starfield")) return json(r, { message: "Not Found" }, 404); if (/\/tags$/.test(u)) return json(r, tags); const m = u.match(/\/git\/trees\/(\w+)/); if (m && repo[m[1]]) return json(r, { sha: m[1], truncated: false, tree: Object.entries(repo[m[1]]).map(([path, s]) => ({ path, mode: "100644", type: "blob", size: Buffer.byteLength(s), sha: git(s) })) }); return json(r, { message: "Not Found" }, 404); });
  const raw = (re) => (r) => { const m = new URL(r.request().url()).pathname.match(re), f = m && repo[m[1]] && repo[m[1]][decodeURIComponent(m[2])]; got.push("file " + (m ? m[2] : "?")); return f == null ? r.fulfill({ status: 404, headers: cors }) : r.fulfill({ status: 200, headers: { ...cors, "content-type": "text/plain" }, body: f }); };
  await p.route("https://raw.githubusercontent.com/**", raw(/^\/acme\/starfield\/(\w{40})\/(.+)$/)); await p.route("https://cdn.jsdelivr.net/**", raw(/^\/gh\/acme\/starfield@(\w{40})\/(.+)$/));
  await p.evaluate(() => { window.kernel.call("github.open", {}); }); const pan = p.locator(".lt-rel"); await pan.locator("input").waitFor();
  await pan.locator("input").fill("acme/nothing"); await pan.locator("form button").click(); await pan.locator("[role=alert]").waitFor({ timeout: 9000 }); ok(/找不到/.test(await pan.innerText()), "a repo that is not there is said plainly"); await p.screenshot({ path: join(tmpdir(), "gh-0.png") });
  await pan.locator("input").fill("https://github.com/acme/starfield"); await pan.locator("form button").click(); await pan.locator("[data-get]").waitFor({ timeout: 9000 }); const seen = await pan.innerText(); ok(/Starfield/.test(seen) && /1\.0\.0/.test(seen) && /不是社區票選/.test(seen), "what it is, how big, and that nobody voted for it"); await p.screenshot({ path: join(tmpdir(), "gh-1.png") });
  ok(!got.some((x) => /level/.test(x)), "looking fetches nothing big"); await pan.locator("[data-get]").click(); await pan.locator("[data-run]").waitFor({ timeout: 15000 }); await p.screenshot({ path: join(tmpdir(), "gh-2.png") });
  const text = async () => { for (const f of p.frames()) { const x = await f.locator("#who").innerText({ timeout: 150 }).catch(() => ""); if (x) return x; } return ""; }, shows = async (v) => { for (let n = 0; n < 60; n++) { for (const f of p.frames()) { const x = await f.locator("#who").innerText({ timeout: 100 }).catch(() => ""); if (x === v) return true; } await p.waitForTimeout(150); } return false; };
  await pan.locator("[data-run]").click({ timeout: 3000 }); ok(await shows("star 1"), "it opens in the ordinary sandbox: " + await text()); await p.screenshot({ path: join(tmpdir(), "gh-3.png") });
  const st = await p.evaluate(async () => { const k = window.kernel, l = await k.call("github.list"), m = await k.listMenu(), h = await k.ledger.childrenOf(["hub"]).catch(() => []); return { path: l[0].path, menu: m.some((e) => e.path.join("/") === l[0].path.join("/")), hub: h.includes("starfield"), sand: [...document.querySelectorAll("iframe")].every((f) => f.sandbox.length && !f.sandbox.contains("allow-same-origin")) }; });
  ok(st.path[0] === "activity" && st.path[3] === "gh" && !st.hub && st.menu && st.sand, "in my own space, on Start, no community path, sandboxed");
  const app = await p.evaluate(async (path) => { const a = { path: ["hub", "third", "x"], key: "hub/third/x", name: "x" }, out = {}; for (const c of ["install", "update", "remove", "inspect", "updates"]) out[c] = await LT.Gate.exec(window.kernel, a, "call", ["github." + c, { repo: "acme/starfield", path }]).then(() => "done", () => "refused"); return out; }, st.path); ok(Object.values(app).every((x) => x === "refused"), "an app can press none of it: " + JSON.stringify(app));
  tags = [{ name: "v2.0.0", commit: { sha: C2 } }, ...tags]; got.length = 0; await p.evaluate(() => { window.kernel.call("github.open", {}); }); await pan.locator("[data-i]").first().click(); await pan.locator("[data-ck]").click(); await pan.locator("[data-up]").waitFor({ timeout: 9000 }); ok(/1\.0\.0 → 2\.0\.0/.test(await pan.innerText()) && /定位/.test(await pan.innerText()), "a newer one is shown with what more it asks for"); await p.screenshot({ path: join(tmpdir(), "gh-4.png") });
  await pan.locator("[data-up]").click(); await pan.locator("[data-run]").waitFor({ timeout: 15000 }); ok(!got.some((x) => /level/.test(x)) && got.some((x) => /app\.js/.test(x)), "only what changed was fetched"); await pan.locator("[data-run]").click(); ok(await shows("star 2"), "and the new one runs: " + await text());
  await p.evaluate(() => { window.kernel.call("github.open", {}); }); await pan.locator("[data-i]").first().click(); await pan.locator("[data-rm]").click(); await p.waitForTimeout(150); await p.screenshot({ path: join(tmpdir(), "gh-5.png") }); await pan.locator("[data-yes]").click(); await pan.locator("form").waitFor({ timeout: 8000 }); await p.waitForTimeout(300);
  const left = await p.evaluate(async (path) => ({ l: (await window.kernel.call("github.list")).length, m: (await window.kernel.listMenu()).some((e) => e.path.join("/") === path.join("/")) }), st.path); ok(!left.l && !left.m, "removing leaves nothing behind");

  // ---- Phased multi-file install in real browser: 1 req/file, can open now after start, on-demand net.need, repo gone, source switch ----
  const C3 = "3".repeat(40);
  const lazyAppJs = [
    "const root = document.createElement('div');",
    "root.innerHTML = '<h1 id=who>phased ok</h1><pre id=lazy>waiting</pre><pre id=gone>none</pre>';",
    "container.appendChild(root);",
    "(async () => {",
    "  const myPath = (kernel.app && kernel.app.path) || [];",
    "  const pOk = [...myPath, '.pkg', 'data', 'tile_001.bin'];",
    "  await kernel.call('net.need', [pOk]);",
    "  const b = await kernel.db.resolve(pOk);",
    "  root.querySelector('#lazy').textContent = b ? new TextDecoder().decode(b) : 'missing';",
    "  try { await kernel.call('net.need', [[...myPath, '.pkg', 'data', 'tile_002.bin']]); root.querySelector('#gone').textContent = 'unexpected'; }",
    "  catch (e) { root.querySelector('#gone').textContent = 'err:' + String((e && e.message) || e); }",
    "})();",
  ].join("\n");
  const phasedFiles = { "app.js": lazyAppJs, "data/start_0.bin": "S0".repeat(200), "data/need_0.bin": "N0".repeat(300) };
  for (let i = 0; i < 40; i++) phasedFiles[`data/tile_${String(i).padStart(3, "0")}.bin`] = `TILE-DATA-${i}`;
  const phasedMan = {
    v: "eus.github/1", name: "PhasedPack", version: "1.0.0", kind: "game", entry: "app.js",
    start: ["app.js", "data/start_0.bin"],
    need: [".pkg/data/start_0.bin", ".pkg/data/need_0.bin"],
    files: Object.entries(phasedFiles).map(([path, s]) => ({ path, size: Buffer.byteLength(s), sha256: sha(s) })),
  };
  const phasedRepo = { [C3]: { ...phasedFiles, "eus.json": JSON.stringify(phasedMan) } };
  const pReqs = { raw: [], jsd: [] };
  let rawFailTile1 = true;
  await p.unroute("https://api.github.com/**");
  await p.unroute("https://raw.githubusercontent.com/**");
  await p.unroute("https://cdn.jsdelivr.net/**");
  await p.route("https://api.github.com/**", (r) => {
    const u = new URL(r.request().url()).pathname;
    if (u.startsWith("/repos/acme/phased")) {
      if (/\/tags$/.test(u)) return json(r, [{ name: "v1.0.0", commit: { sha: C3 } }]);
      const m = u.match(/\/git\/trees\/(\w+)/);
      if (m && phasedRepo[m[1]]) return json(r, { sha: m[1], truncated: false, tree: Object.entries(phasedRepo[m[1]]).map(([path, s]) => ({ path, mode: "100644", type: "blob", size: Buffer.byteLength(s), sha: git(s) })) });
    }
    return json(r, { message: "Not Found" }, 404);
  });
  const phasedRaw = (src, re) => async (r) => {
    const m = new URL(r.request().url()).pathname.match(re);
    const rel = m ? decodeURIComponent(m[2]) : "?";
    pReqs[src].push(rel);
    if (rel === "data/tile_002.bin") return r.fulfill({ status: 404, headers: cors });
    if (src === "raw" && rel === "data/tile_001.bin" && rawFailTile1) { rawFailTile1 = false; return r.fulfill({ status: 503, headers: cors }); }
    if (rel === "data/need_0.bin") await new Promise((res) => setTimeout(res, 250));
    const f = m && phasedRepo[m[1]] && phasedRepo[m[1]][rel];
    return f == null ? r.fulfill({ status: 404, headers: cors }) : r.fulfill({ status: 200, headers: { ...cors, "content-type": "text/plain" }, body: f });
  };
  await p.route("https://raw.githubusercontent.com/**", phasedRaw("raw", /^\/acme\/phased\/(\w{40})\/(.+)$/));
  await p.route("https://cdn.jsdelivr.net/**", phasedRaw("jsd", /^\/gh\/acme\/phased@(\w{40})\/(.+)$/));

  await p.evaluate(() => { window.kernel.call("github.open", { repo: "acme/phased" }); });
  const pan2 = p.locator(".lt-rel").last();
  await pan2.locator("[data-get]").waitFor({ timeout: 9000 });
  await pan2.locator("[data-get]").click();
  await pan2.locator("[data-run]").waitFor({ timeout: 15000 });
  const panTxt = await pan2.innerText();
  ok(/現在就能開啟|Can open now/.test(panTxt), "panel shows 'can open now' as soon as start set is verified while need runs in background");
  const preOpenReqs = pReqs.raw.concat(pReqs.jsd).filter((x) => x !== "eus.json");
  ok(preOpenReqs.filter((x) => x === "app.js").length === 1 && preOpenReqs.filter((x) => x === "data/start_0.bin").length === 1 && !preOpenReqs.some((x) => x.includes("tile_")),
    "browser phased install fetches each start file once and zero lazy tiles: " + JSON.stringify(preOpenReqs));
  await pan2.locator("[data-run]").click({ timeout: 3000 });
  ok(await shows("phased ok"), "phased app opens immediately after start set");
  const lazyRead = async (sel) => { for (const f of p.frames()) { const x = await f.locator(sel).innerText({ timeout: 150 }).catch(() => ""); if (x) return x; } return ""; };
  let lazyVal = "", goneVal = "";
  for (let n = 0; n < 40; n++) {
    lazyVal = await lazyRead("#lazy");
    goneVal = await lazyRead("#gone");
    if (lazyVal === "TILE-DATA-1" && goneVal.startsWith("err:")) break;
    await p.waitForTimeout(150);
  }
  ok(lazyVal === "TILE-DATA-1" && pReqs.jsd.includes("data/tile_001.bin"), "sandboxed app on-demand net.need fetches lazy file + switches source on 503: " + lazyVal);
  ok(goneVal.startsWith("err:") && goneVal !== "err:", "repo-gone 404 returns clear error to app instead of hanging: " + goneVal);
  ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 600)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
