#!/usr/bin/env node
/** Sticky direct vs denyDirect station relay — pipe throughput ratio gate. */
import {
  rpc, waitAgents, launchBrowser, bootAgent, peersByTid, meshTag, waitAuthed, finish,
} from "./_lib.mjs";

const BYTES = +(process.env.LAB_BYTES || 512 * 1024);
const report = { ok: false, bytes: BYTES, ref: { bar: "relay kibpsPipe >= 0.85 * direct" } };
const browser = await launchBrowser();

async function pullTimed(sinkId, hash, bytes) {
  const t0 = Date.now();
  await rpc(sinkId, "need", { path: ["book", "need.bin"] });
  let firstByte = null, doneMs = null, last = null;
  while (Date.now() - t0 < 90000) {
    last = await rpc(sinkId, "blobStat", { hash });
    // firstByte from blobStat.have progress — not doneMs (relay artifact fix)
    if (firstByte == null && ((last.have?.length > 0) || last.bytes > 0)) firstByte = Date.now() - t0;
    if (last.has && last.bytes === bytes) { doneMs = Date.now() - t0; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  const pay = Math.max(1, (doneMs || 0) - (firstByte || 0));
  return {
    firstByteMs: firstByte,
    doneMs,
    kibpsWall: doneMs != null ? +((bytes / 1024) / (doneMs / 1000)).toFixed(1) : null,
    kibpsPipe: doneMs != null ? +((bytes / 1024) / (pay / 1000)).toFixed(1) : null,
    last,
  };
}

try {
  console.log("=== A direct sticky ===");
  for (let n = 1; n <= 2; n++) {
    await bootAgent(browser, {
      seeds: [`da-${n}-a`, `da-${n}-b`, `da-${n}-c`],
      traceid: `da${n}@linetree`,
      config: { dwellMs: 60000, stationStreamMs: 0 },
      pathTags: [
        [["book"], ["E:1:D:O:friend"]],
        [["contact"], ["E:1:D:O:friend"]],
        [["hub"], ["E:1:L:O:friend"]],
      ],
    });
  }
  let peers = peersByTid(await waitAgents(2), ["da1@linetree", "da2@linetree"]);
  const [srcA, sinkA] = peers;
  await meshTag(peers);
  await waitAuthed([srcA.id, sinkA.id], 1);
  const putA = await rpc(srcA.id, "putRand", { path: ["book", "need.bin"], bytes: BYTES });
  report.direct = await pullTimed(sinkA.id, putA.hash, BYTES);
  report.direct.hash = putA.hash;

  await browser.close();
  const browser2 = await launchBrowser();

  console.log("=== B relay denyDirect ===");
  for (let n = 1; n <= 3; n++) {
    await bootAgent(browser2, {
      seeds: [`rb-${n}-a`, `rb-${n}-b`, `rb-${n}-c`],
      traceid: `rb${n}@linetree`,
      config: { dwellMs: 60000, stationStreamMs: 0 },
      pathTags: [
        [["book"], ["E:1:D:O:friend"]],
        [["contact"], ["E:1:D:O:friend"]],
        [["hub"], ["E:1:L:O:friend"]],
      ],
      station: n === 2,
      region: "lab",
    });
  }
  peers = peersByTid(await waitAgents(3), ["rb1@linetree", "rb2@linetree", "rb3@linetree"]);
  const [srcB, midB, sinkB] = peers;
  await meshTag(peers);
  await rpc(srcB.id, "denyDirect", { pubs: [sinkB.pub] });
  await rpc(sinkB.id, "denyDirect", { pubs: [srcB.pub] });
  if (!await waitAuthed([srcB.id, midB.id, sinkB.id], 2, 45000))
    throw new Error("relay mesh not authed");
  await meshTag(peers);
  for (const p of [srcB, midB, sinkB]) await rpc(p.id, "refreshJobs");

  const putB = await rpc(srcB.id, "putRand", { path: ["book", "need.bin"], bytes: BYTES });
  await rpc(midB.id, "need", { path: ["book", "need.bin"] });
  const tw = Date.now();
  let midReady = false;
  while (Date.now() - tw < 60000) {
    const m = await rpc(midB.id, "blobStat", { hash: putB.hash });
    if (m.has && m.bytes === BYTES) { midReady = true; report.midWarmMs = Date.now() - tw; break; }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!midReady) throw new Error("mid station failed to cache blob");
  await rpc(sinkB.id, "noteHolder", { hash: putB.hash, pub: midB.pub, path: ["book", "need.bin"] });
  report.relay = await pullTimed(sinkB.id, putB.hash, BYTES);
  report.relay.hash = putB.hash;
  await browser2.close().catch(() => {});

  const d = report.direct, r = report.relay;
  if (d?.doneMs != null && r?.doneMs != null) {
    const pipeOk = r.kibpsPipe >= d.kibpsPipe * 0.85;
    report.metrics = {
      firstByteDeltaMs: (r.firstByteMs || 0) - (d.firstByteMs || 0),
      wallDeltaMs: r.doneMs - d.doneMs,
      vsDirect: { direct: d.kibpsPipe, relay: r.kibpsPipe, unit: "KiB/s pipe" },
      pipeOk,
    };
    report.ok = pipeOk;
  }
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
  try { await browser.close(); } catch {}
}
finish(report);
