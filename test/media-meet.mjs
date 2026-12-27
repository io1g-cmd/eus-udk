// node test/media-meet.mjs — multi-page call: 4 / 12 / 50 people, fake camera, tree above 8.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const media = join(root, "core/media.js");
const pubOf = (i) => (i + 1).toString(16).padStart(2, "0").repeat(32).slice(0, 64);
const tidOf = (i) => "u" + i + "@meet";

function boot({ pub, tid, name }) {
  window.__out = [];
  const frames = {
    hs: [],
    on(_p, fn) { this.hs.push(fn); },
    deliver(peer, h) { for (const fn of this.hs) fn(peer, h); },
  };
  const k = {
    id: { pubHex: pub, traceid: tid },
    config: { iceServers: [] },
    frames,
    emit() {},
    svc(_name, api) { window.__api = api; },
    call() { return Promise.resolve(null); },
    reach: async (to) => ({
      authed: true, pub: to, traceid: tid,
      send(h) { window.__out.push({ to, h }); return true; },
    }),
    local: {
      _d: {},
      async get(key) { return this._d[JSON.stringify(key)] || null; },
      async set(key, val) { this._d[JSON.stringify(key)] = val; return true; },
    },
  };
  window.__m = LT.Media.mount(k);
  window.__k = k;
  window.__name = name;
}

async function pump(pages) {
  const batches = await Promise.all(pages.map(async (page, i) => {
    const out = await page.evaluate(() => {
      const q = window.__out || [];
      window.__out = [];
      return q;
    }).catch(() => []);
    return out.map((msg) => ({ from: i, msg }));
  }));
  for (const { from, msg } of batches.flat()) {
    const idx = pages.findIndex((_, i) => pubOf(i) === msg.to);
    const dest = idx >= 0 ? pages[idx] : null;
    if (!dest) continue;
    await dest.evaluate(({ fromPub, fromTid, h }) => {
      window.__k.frames.deliver({ pub: fromPub, traceid: fromTid, authed: true }, h);
    }, { fromPub: pubOf(from), fromTid: tidOf(from), h: msg.h }).catch(() => {});
  }
}

async function metrics(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const a = await cdp.send("Performance.getMetrics");
  const t0 = Date.now();
  const before = await page.evaluate(async () => {
    const c = window.__m && window.__m.cur;
    if (!c) return null;
    let bytes = 0, frames = 0, n = 0;
    for (const p of c.linked()) {
      n++;
      try {
        const r = await p.link.pc.getStats();
        r.forEach((s) => {
          if (s.type === "outbound-rtp" || s.type === "inbound-rtp") {
            bytes += (s.bytesSent || 0) + (s.bytesReceived || 0);
            frames += (s.framesEncoded || 0) + (s.framesDecoded || 0);
          }
        });
      } catch (e) { window.__statErr = (window.__statErr || 0) + 1; }
    }
    return { bytes, frames, links: n };
  });
  await page.waitForTimeout(2000);
  const b = await cdp.send("Performance.getMetrics");
  const after = await page.evaluate(async () => {
    const c = window.__m.cur;
    let bytes = 0, frames = 0;
    for (const p of c.linked()) {
      try {
        const r = await p.link.pc.getStats();
        r.forEach((s) => {
          if (s.type === "outbound-rtp" || s.type === "inbound-rtp") {
            bytes += (s.bytesSent || 0) + (s.bytesReceived || 0);
            frames += (s.framesEncoded || 0) + (s.framesDecoded || 0);
          }
        });
      } catch (e) { window.__statErr = (window.__statErr || 0) + 1; }
    }
    const lay = c.ui && c.ui.lastLay;
    return {
      bytes, frames, links: c.linked().length, topo: c.topo, on: c.on().length,
      tiles: document.querySelectorAll(".lt-av-tile").length,
      low: c.lowOn(),
      lowPin: c.lowPin,
      vis: document.visibilityState,
      statErr: window.__statErr || 0,
      qs: lay ? lay.tiles.map((t) => t.q) : [],
      virtual: !!(lay && lay.virtual),
      pipe: await (async () => {
        const list = c.linked();
        const p = list.find((x) => x.link && x.link.pc && (x.link.pc.iceConnectionState === "connected" || x.link.pc.iceConnectionState === "completed")) || list[0];
        if (!p || !p.link || !p.link.pc) return null;
        const pc = p.link.pc;
        let packets = 0;
        const kinds = [];
        try {
          const r = await pc.getStats();
          r.forEach((s) => {
            if (s.type !== "outbound-rtp" && s.type !== "inbound-rtp") return;
            packets += (s.packetsSent || 0) + (s.packetsReceived || 0);
            kinds.push((s.type === "outbound-rtp" ? "out" : "in") + ":" + (s.kind || "?") + ":" + ((s.packetsSent || 0) + (s.packetsReceived || 0)));
          });
        } catch (e) { return { err: String(e && e.message || e) }; }
        return {
          ice: pc.iceConnectionState, conn: pc.connectionState, v: p.link.v, a: p.link.a, packets,
          senders: pc.getSenders().map((s) => s.track ? s.track.kind + ":" + s.track.readyState : "none"),
          kinds: kinds.slice(0, 6),
        };
      })(),
    };
  });
  const num = (list, name) => {
    const row = list.metrics.find((m) => m.name === name);
    return row ? row.value : 0;
  };
  await cdp.detach().catch(() => {});
  const task = Math.max(0, num(b, "TaskDuration") - num(a, "TaskDuration"));
  const dt = Math.max(1, Date.now() - t0) / 1000;
  return {
    cpuTaskMs: Math.round(task * 1000),
    taskPerSec: Math.round(task * 1000 / dt),
    bitrateKbps: before && after ? Math.round(Math.max(0, after.bytes - before.bytes) * 8 / dt / 1000) : 0,
    frames: before && after ? Math.max(0, after.frames - before.frames) : 0,
    links: after ? after.links : 0,
    on: after ? after.on : 0,
    tiles: after ? after.tiles : 0,
    topo: after ? after.topo : "",
    low: after ? after.low : false,
    lowPin: after ? after.lowPin : null,
    vis: after ? after.vis : "",
    absBytes: after ? after.bytes : 0,
    absFrames: after ? after.frames : 0,
    statErr: after ? after.statErr : 0,
    pipe: after ? after.pipe : null,
    maxQ: after && after.qs.length ? Math.max(...after.qs) : 0,
    virtual: after ? after.virtual : false,
  };
}

async function room(browser, n) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  await context.route("http://127.0.0.1/**", (route) => route.fulfill({
    status: 200, contentType: "text/html; charset=utf-8",
    body: "<!doctype html><title>meet</title><body></body>",
  }));
  const pages = [];
  for (let i = 0; i < n; i++) {
    const page = await context.newPage();
    page.on("pageerror", (e) => console.error("page", i, e.message));
    await page.goto("http://127.0.0.1/meet");
    await page.addScriptTag({ path: media });
    await page.evaluate(boot, { pub: pubOf(i), tid: tidOf(i), name: "Person " + (i + 1) });
    pages.push(page);
  }
  const peers = [];
  for (let i = 1; i < n; i++) peers.push({ pub: pubOf(i), tid: tidOf(i), name: "Person " + (i + 1) });
  const host = pages[0];
  const end = Date.now() + (n > 12 ? 45000 : 20000);
  let dialErr = null;
  const dial = host.evaluate((list) => window.__api.call({ video: true, title: "Meet", peers: list }), peers).catch((e) => { dialErr = String(e && e.message || e); });
  let joined = 0;
  while (Date.now() < end) {
    await pump(pages);
    await Promise.all(pages.slice(1).map(async (page) => {
      const btn = page.locator(".lt-ring [data-a=yes]");
      if (await btn.count()) await btn.click({ timeout: 500 }).catch(() => {});
    }));
    joined = await host.evaluate(() => (window.__m.cur ? window.__m.cur.on().length : 0)).catch(() => 0);
    if (joined >= n - 1) break;
    await new Promise((r) => setTimeout(r, 30));
  }
  await dial;
  if (dialErr) console.error("call", dialErr);
  const linkEnd = Date.now() + 8000;
  while (Date.now() < linkEnd) {
    await pump(pages);
    const up = await host.evaluate(() => window.__m.cur ? window.__m.cur.linked().filter((p) => p.link.up).length : 0).catch(() => 0);
    if (up >= Math.min(3, n - 1)) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  const iceEnd = Date.now() + 12000;
  while (Date.now() < iceEnd) {
    await pump(pages);
    const ice = await host.evaluate(() => {
      const c = window.__m.cur;
      if (!c) return 0;
      return c.linked().filter((p) => {
        const s = p.link.pc && p.link.pc.iceConnectionState;
        return s === "connected" || s === "completed";
      }).length;
    }).catch(() => 0);
    if (ice >= Math.min(2, n - 1)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const autoWhy = await host.evaluate(() => {
    const c = window.__m.cur;
    if (!c) return null;
    const p = c.on()[0];
    if (p) { p.lv = 1; p.spokeAt = Date.now(); p.talkAt = Date.now() - 900; }
    c.focus = null; c.focusAt = 0;
    const conn = navigator.connection;
    const why = {
      batt: c.battLevel, charge: c.battCharge, pressure: c.pressure, netBad: c.netBad,
      saveData: !!(conn && conn.saveData), net: conn && conn.effectiveType || "",
      phone: !!(c.dev && c.dev.phone),
    };
    c.lowPin = false;
    c.retune();
    if (c.ui) c.ui.paint();
    return why;
  });
  await host.waitForTimeout(800);
  const stat = await metrics(host);

  const sawSpeaker = await host.evaluate(() => {
    const c = window.__m.cur;
    if (!c) return false;
    const p = c.on()[0];
    if (!p) return false;
    p.lv = 1; p.spokeAt = Date.now(); p.talkAt = Date.now() - 900;
    c.focus = null; c.focusAt = 0;
    c.ui.paint();
    return !!c.ui.root.querySelector(".lt-av-tile.talk");
  });

  await host.click("[data-a=layout]");
  await host.click("[data-a=mode-canvas]");
  const tile = host.locator(".lt-av-tile").first();
  const id = await tile.getAttribute("data-id");
  let dragged = false, resized = false;
  if (id) {
    const handle = tile.locator(".rz");
    const hb = await handle.boundingBox();
    const w0 = await tile.evaluate((el) => parseFloat(el.style.width) || 0);
    if (hb) {
      const hx = hb.x + hb.width / 2, hy = hb.y + hb.height / 2;
      await host.mouse.move(hx, hy);
      await host.mouse.down();
      await host.mouse.move(hx + 80, hy, { steps: 8 });
      await host.mouse.up();
      const w1 = await tile.evaluate((el) => parseFloat(el.style.width) || 0);
      resized = w1 > w0 + 10;
    }
    const b = await tile.boundingBox();
    if (b) {
      const before = await tile.evaluate((el) => el.style.transform);
      await host.mouse.move(b.x + 36, b.y + 36);
      await host.mouse.down();
      await host.mouse.move(b.x + 100, b.y + 36, { steps: 5 });
      await host.mouse.up();
      const after = await tile.evaluate((el) => el.style.transform);
      dragged = before !== after;
    }
  }
  await host.click("[data-a=layout]");
  await host.click("[data-a=low-on]");
  const saving = (await host.locator(".lt-av-hd small").textContent()) || "";
  const lowLay = await host.evaluate(() => {
    const c = window.__m.cur;
    c.ui.paint();
    const lay = c.ui.lastLay;
    return { on: c.lowOn(), maxQ: lay ? Math.max(...lay.tiles.map((t) => t.q)) : -1 };
  });
  const lowStat = await metrics(host);
  stat.joined = joined;
  stat.sawSpeaker = sawSpeaker;
  stat.dragged = dragged;
  stat.resized = resized;
  stat.saving = saving.includes("Saving data");
  stat.lowMaxQ = lowLay.maxQ;
  stat.measureLow = stat.low;
  stat.low = lowLay.on;
  stat.autoWhy = autoWhy;
  stat.lowBitrateKbps = lowStat.bitrateKbps;
  stat.lowFrames = lowStat.frames;
  if (n > 12) {
    await host.click("[data-a=layout]");
    await host.click("[data-a=mode-grid]");
    const virt = await host.evaluate(() => {
      const lay = window.__m.cur && window.__m.cur.ui && window.__m.cur.ui.lastLay;
      return {
        tiles: document.querySelectorAll(".lt-av-tile:not(.more)").length,
        virtual: !!(lay && lay.virtual),
        omitted: lay ? lay.omitted : 0,
      };
    });
    stat.gridTiles = virt.tiles;
    stat.virtual = virt.virtual;
    stat.omitted = virt.omitted;
  }
  stat.n = n;
  await context.close();
  return stat;
}

const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const results = [];
let fail = 0;
try {
  for (const n of (process.env.MEET_N ? process.env.MEET_N.split(",").map(Number) : [4, 12, 50])) {
    const stat = await room(browser, n);
    results.push(stat);
    const topoOk = n > 8 ? stat.topo === "tree" : stat.topo === "mesh";
    const pass = stat.joined >= Math.min(n - 1, n > 12 ? 8 : n - 1) && topoOk && stat.sawSpeaker && stat.dragged && stat.resized && stat.saving && stat.lowMaxQ <= 1;
    if (!pass) fail++;
    console.log(JSON.stringify(stat));
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ ok: fail === 0, failed: fail, results }));
process.exit(fail ? 1 : 0);
