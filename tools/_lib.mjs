/** Shared harness for browser ops tools — rpc, boot, verdict. */
import { chromium } from "playwright";

export const BASE = process.env.LT_HTTP || "http://127.0.0.1:8787";
export const BRIDGE = process.env.OPS_BRIDGE || "http://127.0.0.1:3794";
export const HEADLESS = process.env.HEADLESS !== "0";

export const LIGHT_PRESET = {
  device: "light",
  signalUrl: "ws://127.0.0.1:3793",
  dwellMs: 10000,
  stationStreamMs: 0,
  needParallel: 3,
  portThreads: 1,
  portSendThreads: 1,
  portAutoStart: false,
};

export async function rpc(agent, method, params, timeoutMs = 120000) {
  const r = await fetch(BRIDGE + "/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent, method, params, timeoutMs }),
  });
  const j = await r.json();
  if (!r.ok || j.ok === false) throw new Error(`${agent} ${method}: ${j.error || r.statusText}`);
  return j.result;
}

export async function fetchAgents() {
  return ((await (await fetch(BRIDGE + "/agents")).json()).agents) || [];
}

export async function waitAgents(need, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await fetchAgents()).length >= need) return await fetchAgents();
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("agents timeout");
}

export async function waitAgentsPred(pred, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const hit = (await fetchAgents()).filter((x) => x.online !== false);
    if (pred(hit)) return hit;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("agents timeout");
}

export async function launchBrowser() {
  return chromium.launch({
    headless: HEADLESS,
    args: [
      "--disable-dev-shm-usage",
      "--disable-features=BlockInsecurePrivateNetworkRequests",
    ],
  });
}

/** Kernel boot + light preset; pathTags = [[path,tags],…]. */
export async function bootAgent(browser, opts) {
  const {
    seeds, traceid, config = {}, pathTags = [],
    station = false, region = "", opsEval = null, opsAllowEval = false,
    portStart = true, delayMs = 400,
  } = opts;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
  const pub = await page.evaluate(async (p) => {
    const id = await LT.deriveIdentity(p.seeds, p.traceid);
    id._guest = true;
    await startKernel(id);
    if (p.opsAllowEval) {
      await kernel.setConfig({ opsAllowEval: true });
      await new Promise((r) => setTimeout(r, 300));
    }
    await lt.app("ops");
    await new Promise((r) => setTimeout(r, p.delayMs));
    return kernel.id.pubHex;
  }, { seeds, traceid, opsAllowEval, delayMs });
  // hub/ops lives in a sandboxed frame; it is driven through the bridge, never a page global.
  const id = "lt-" + pub.slice(0, 10);
  await waitAgentsPred((xs) => xs.some((x) => x.id === id), 30000);
  await rpc(id, "setConfig", Object.assign({}, LIGHT_PRESET, config));
  for (const [path, tags] of pathTags) await rpc(id, "setPathTags", { path, tags });
  if (opsEval) await rpc(id, "eval", { code: opsEval });
  if (station) await rpc(id, "capsRelay", { on: true, region: region || "lab" });
  if (portStart) await rpc(id, "portStart");
  return { ctx, page, traceid, pub, id };
}

export function peersByTid(agents, tids) {
  const byTid = Object.fromEntries(agents.map((a) => [a.meta.traceid, a]));
  return tids.map((t) => {
    if (!byTid[t]) throw new Error("missing " + t);
    return { traceid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
  });
}

export async function meshTag(peers, tag = "friend") {
  for (const p of peers) {
    for (const x of peers) {
      if (x.pub === p.pub) continue;
      await rpc(p.id, "tagPeer", { pub: x.pub, tag, traceid: x.traceid });
    }
  }
}

export async function waitAuthed(ids, min = 1, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    let ok = true;
    for (const id of ids) {
      if ((await rpc(id, "status")).snap?.authed < min) { ok = false; break; }
    }
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

export async function waitHas(id, path, bytes, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const h = await rpc(id, "hasPath", { path });
    if (h.ok && (!bytes || h.bytes === bytes)) return { ...h, ms: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 400));
  }
  return { ok: false, ms: Date.now() - t0 };
}

/** One-line JSON verdict; exit 0 iff ok. */
export function finish(report) {
  console.log(JSON.stringify(report));
  process.exit(report.ok ? 0 : 2);
}
