// node test/fresh-start.mjs — verifies a fresh start in the real shell fetches NO content bodies
// or TOCs under /packs/knowledge/** before somebody opens Knowledge, and remembers misses cleanly.
import { spawn } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = await import(pathToFileURL(join(root, "tools", "node_modules", "playwright", "index.mjs")).href);
let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok", n)) : (fail++, console.error("FAIL:", n)); };

const dataDir = mkdtempSync(join(tmpdir(), "eus-fresh-test-"));
const srv = spawn(process.execPath, ["scripts/launch.mjs", "--port", "0", "--no-open", "--data", dataDir], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"],
});

try {
  const url = await new Promise((res, rej) => {
    let buf = "";
    srv.stdout.on("data", (d) => { buf += d.toString(); const m = buf.match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) res(m[0]); });
    setTimeout(() => rej(new Error("launcher timeout")), 15000);
  });

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  const reqs = [], misses = [];
  page.on("response", (r) => {
    const u = new URL(r.url()).pathname;
    reqs.push({ u, s: r.status() });
    if (r.status() >= 400) misses.push({ u, s: r.status() });
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#q1", { timeout: 20000 });
  await page.fill("#q1", "red river");
  await page.fill("#q2", "stone hill");
  await page.fill("#q3", "north wind");
  await page.fill("#tid", "fresh-test");
  const t0 = performance.now();
  await page.click("#go").catch(() => {});
  await page.waitForFunction(() => !!window.kernel && !!window.kernel.id && !!document.querySelector("#root > *"), null, { timeout: 45000 });
  const msToDesk = Math.round(performance.now() - t0);
  await page.waitForTimeout(500);

  const knowledgeReqs = reqs.filter((r) => r.u.includes("/packs/knowledge"));
  const bodyOrTocReqs = reqs.filter((r) => r.u.endsWith("/.body") || r.u.endsWith("/.pkg/toc"));
  const dupCounts = new Map();
  for (const r of reqs) dupCounts.set(r.u, (dupCounts.get(r.u) || 0) + 1);
  const dups = [...dupCounts.entries()].filter(([, n]) => n > 1);

  ok(knowledgeReqs.length === 0, `fresh start makes 0 requests under /packs/knowledge (got ${knowledgeReqs.length})`);
  ok(bodyOrTocReqs.length === 0, `fresh start fetches 0 content .body or .pkg/toc files (got ${bodyOrTocReqs.length})`);
  ok(dups.length === 0, `fresh start has 0 duplicate requests (got ${dups.length})`);

  // Verify miss caching: asking bundledFill for a missing path twice hits HTTP AT MOST ONCE!
  const beforeMissReqs = reqs.length;
  await page.evaluate(async () => {
    const src = [{ prefix: ["hub", "engine", "knowledge"], dir: "packs/knowledge" }];
    await window.LT.bundledFill(window.kernel, ["hub", "engine", "knowledge", "religion"], { sources: src });
    await window.LT.bundledFill(window.kernel, ["hub", "engine", "knowledge", "religion"], { sources: src });
  });
  const afterMissReqs = reqs.slice(beforeMissReqs).filter((r) => r.u.endsWith("/religion/.body"));
  ok(afterMissReqs.length <= 1, `bundled miss is remembered and not repeated immediately (hits=${afterMissReqs.length})`);

  console.log("FRESH_START_METRICS:", JSON.stringify({ totalReqs: reqs.length, total404: misses.length, msToDesk }));
  await browser.close();
} finally {
  srv.kill();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
}

console.log(`\nfresh-start: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
