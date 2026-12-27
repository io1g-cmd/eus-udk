#!/usr/bin/env node
/** 2-peer sticky pipe ceiling — dwell>freq, not relay5 meeting clock. */
import {
  rpc, waitAgents, launchBrowser, bootAgent, peersByTid, meshTag, finish, LIGHT_PRESET,
} from "./_lib.mjs";

const BYTES = +(process.env.LAB_BYTES || 2 * 1024 * 1024);
const WALL_FLOOR_KIBPS = 200;
const report = { ok: false, bytes: BYTES, kind: "direct-sticky-ceiling" };
const browser = await launchBrowser();

try {
  for (let n = 1; n <= 2; n++) {
    await bootAgent(browser, {
      seeds: [`pb-${n}-a`, `pb-${n}-b`, `pb-${n}-c`],
      traceid: `pb${n}@linetree`,
      opsAllowEval: true,
      config: { dwellMs: 10000, stationStreamMs: 0 },
      opsEval: `await kernel.trust.setPathTags(['book'],['E:5:D:O:friend']);
        await kernel.trust.setPathTags(['contact'],['E:5:D:O:friend']);
        await kernel.trust.setPathTags(['hub'],['E:5:L:O:friend']);
        kernel.port._jobs.clear(); return { loggedIn: !!kernel.p2p._loggedIn };`,
    });
    console.log("booted pb" + n);
  }

  const peers = peersByTid(await waitAgents(2), ["pb1@linetree", "pb2@linetree"]);
  const [src, sink] = peers;
  await meshTag(peers);

  for (let i = 0; i < 40; i++) {
    const a = await rpc(src.id, "status");
    const b = await rpc(sink.id, "status");
    if ((a.snap?.authed || 0) >= 1 && (b.snap?.authed || 0) >= 1) {
      report.link = { srcAuthed: a.snap.authed, sinkAuthed: b.snap.authed, ms: i * 500 };
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  const put = await rpc(src.id, "putRand", { path: ["book", "pipe.bin"], bytes: BYTES });
  report.put = put;
  report.caps = await rpc(src.id, "eval", {
    code: `return {
      peers: kernel.p2p.byPub.size,
      needParallel: kernel.port._needParallel(),
      visit: kernel.config.portThreads,
      streamGap: kernel.port._streamGap(),
    };`,
  });

  const t0 = Date.now();
  await rpc(sink.id, "need", { path: ["book", "pipe.bin"] });
  let firstByte = null, doneMs = null, last = null;
  while (Date.now() - t0 < 90000) {
    last = await rpc(sink.id, "eval", {
      code: `const h=${JSON.stringify(put.hash)};
        const prog=await kernel.blobs.progress(h);
        const has=await kernel.blobs.has(h);
        const bytes=has?((await kernel.blobs.get(h))||[]).length:0;
        return { has, bytes, have: prog ? (prog.have||[]).length : 0 };`,
    });
    if (firstByte == null && (last.have > 0 || last.bytes > 0)) firstByte = Date.now() - t0;
    if (last.has && last.bytes === BYTES) { doneMs = Date.now() - t0; break; }
    await new Promise((r) => setTimeout(r, 250));
  }

  report.firstByteMs = firstByte;
  report.doneMs = doneMs;
  report.last = last;
  if (doneMs != null) {
    const payMs = Math.max(1, doneMs - (firstByte || 0));
    report.kibpsWall = +((BYTES / 1024) / (doneMs / 1000)).toFixed(1);
    report.kibpsPipe = +((BYTES / 1024) / (payMs / 1000)).toFixed(1);
    report.ok = report.kibpsWall >= WALL_FLOOR_KIBPS;
  }
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
finish(report);
