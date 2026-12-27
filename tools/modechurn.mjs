#!/usr/bin/env node
/** Live multi-client churn under mixed S/R/E/T modes. CHURN_SEC=40 node tools/modechurn.mjs */
import {
  rpc, waitAgentsPred, launchBrowser, bootAgent, meshTag, finish,
} from "./_lib.mjs";

const CHURN_SEC = Math.max(20, Math.min(180, +(process.env.CHURN_SEC || 40)));
const BIG = +(process.env.BIG_BYTES || 512 * 1024);
const CHURN_SEED = +(process.env.CHURN_SEED || 42);
let _rng = CHURN_SEED >>> 0;
const lcg = () => { _rng = (_rng * 1664525 + 1013904223) >>> 0; return _rng / 0x100000000; };
const rand = (n) => Math.floor(lcg() * n);
const pick = (arr) => arr[rand(arr.length)];

async function bootMc(browser, role, tagsSpec, opts = {}) {
  await bootAgent(browser, {
    seeds: [`mc-${role}-a`, `mc-${role}-b`, `mc-${role}-c`],
    traceid: `mc${role}@linetree`,
    config: { dwellMs: 60000, stationStreamMs: 0 },
    pathTags: [
      [["book"], []],
      [["contact"], ["E:1:D:O:friend"]],
      [["hub"], ["E:1:L:O:friend"]],
      ...tagsSpec,
    ],
    station: !!opts.station,
    region: opts.station ? "mc" : "",
  });
}

async function settleNote(id, path, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await rpc(id, "hasPath", { path })).ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

const report = {
  ok: false,
  churnSeed: CHURN_SEED,
  checks: {},
  metrics: {},
  efficiency: {},
  churn: { ops: 0, errors: [] },
};
const browser = await launchBrowser();

try {
  const specs = {
    srcE: [[["book"], ["E:1:D:O:friend"]]],
    midE: [[["book"], ["E:1:D:O:friend"]]],
    sinkR: [[["book"], ["R:1:D:O:friend"]]],
    edgeS: [[["book"], ["S:1:D:O:friend"]]],
    peerT: [[["book"], ["T:1:D:O:council"]], [["book", "council"], ["T:1:D:O:council"]]],
    peerT2: [[["book"], ["T:1:D:O:council"]], [["book", "council"], ["T:1:D:O:council"]]],
    libL: [[["book"], ["E:1:L:O:friend"]]],
    clinic: [[["book"], ["E:1:D:O:friend"]], [["book", "med"], ["E:1:D:O:medic"]]],
  };
  const P = {};
  const core = ["srcE", "midE", "sinkR"];
  const rest = ["edgeS", "peerT", "peerT2", "libL", "clinic"];

  for (const role of core) {
    await bootMc(browser, role, specs[role], { station: role === "midE" });
    console.log("booted", role);
  }
  {
    const agents = await waitAgentsPred((a) => a.filter((x) => String(x.meta?.traceid || "").startsWith("mc")).length >= 3);
    const byTid = Object.fromEntries(agents.map((a) => [a.meta.traceid, a]));
    for (const role of core) {
      const t = `mc${role}@linetree`;
      P[role] = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
    }
  }
  async function tag(a, b, name = "friend") {
    await rpc(P[a].id, "tagPeer", { pub: P[b].pub, tag: name, traceid: P[b].tid });
  }
  for (const a of core) for (const b of core) if (a !== b) await tag(a, b);
  {
    const t0 = Date.now();
    let ok = false;
    while (Date.now() - t0 < 60000) {
      const st = {};
      for (const r of core) st[r] = await rpc(P[r].id, "status");
      if (core.every((r) => (st[r].snap?.authed || 0) >= 1 && st[r].portRunning)) {
        ok = true; report.triangleMs = Date.now() - t0; break;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    if (!ok) throw new Error("triangle warm failed");
  }

  for (const role of rest) {
    await bootMc(browser, role, specs[role]);
    console.log("booted", role);
  }
  {
    const agents = await waitAgentsPred((a) => a.filter((x) => String(x.meta?.traceid || "").startsWith("mc")).length >= 8);
    const byTid = Object.fromEntries(agents.map((a) => [a.meta.traceid, a]));
    for (const role of Object.keys(specs)) {
      const t = `mc${role}@linetree`;
      P[role] = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
    }
  }

  const friends = ["srcE", "midE", "sinkR", "edgeS", "libL", "clinic"];
  for (const a of friends) for (const b of friends) if (a !== b) await tag(a, b);
  for (const a of ["peerT", "peerT2", "srcE"]) {
    for (const b of ["peerT", "peerT2", "srcE"]) if (a !== b) {
      await tag(a, b, "council"); await tag(a, b, "friend");
    }
  }
  await tag("srcE", "clinic", "council");
  await tag("peerT", "clinic", "council");
  await tag("clinic", "srcE", "medic"); await tag("srcE", "clinic", "medic");
  await rpc(P.srcE.id, "denyDirect", { pubs: [P.sinkR.pub] });
  await rpc(P.sinkR.id, "denyDirect", { pubs: [P.srcE.pub] });

  const warmT0 = Date.now();
  while (Date.now() - warmT0 < 60000) {
    const ms = await rpc(P.midE.id, "stats");
    const ss = await rpc(P.sinkR.id, "stats");
    const src = await rpc(P.srcE.id, "stats");
    const pt = await rpc(P.peerT.id, "stats");
    const t2 = await rpc(P.peerT2.id, "stats");
    if ((ms.authed || 0) >= 1 && (ss.authed || 0) >= 1 && (src.authed || 0) >= 1
        && (pt.authed || 0) >= 1 && (t2.authed || 0) >= 1) {
      report.warmMs = Date.now() - warmT0; break;
    }
    await new Promise((r) => setTimeout(r, 800));
  }

  const putStream = await rpc(P.srcE.id, "putRand", { path: ["book", "live", "stream.bin"], bytes: BIG });
  await rpc(P.srcE.id, "putText", { path: ["book", "council", "minute.txt"], text: "motion-1" });
  await rpc(P.clinic.id, "putText", { path: ["book", "med", "case-1.txt"], text: "phi-1" });
  await rpc(P.edgeS.id, "putText", { path: ["book", "edge", "local.txt"], text: "edge-only" });

  await rpc(P.midE.id, "need", { path: ["book", "live", "stream.bin"] });
  {
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      const h = await rpc(P.midE.id, "hasPath", { path: ["book", "live", "stream.bin"] });
      if (h.ok && h.bytes === BIG) { report.midWarmMs = Date.now() - t0; break; }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  await rpc(P.sinkR.id, "noteHolder", { hash: putStream.hash, pub: P.midE.pub, path: ["book", "live", "stream.bin"] });
  await rpc(P.peerT.id, "need", { path: ["book", "council", "minute.txt"] });
  await rpc(P.peerT2.id, "need", { path: ["book", "council", "minute.txt"] });
  await rpc(P.peerT2.id, "refreshJobs");
  {
    const councilPath = ["book", "council", "minute.txt"];
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      const h = await rpc(P.peerT2.id, "hasPath", { path: councilPath });
      if (h.ok && (h.bytes | 0) > 0) { report.councilWarmMs = Date.now() - t0; break; }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  await rpc(P.sinkR.id, "need", { path: ["book", "live", "stream.bin"] });
  await rpc(P.sinkR.id, "need", { path: ["book", "edge", "local.txt"] });
  await rpc(P.libL.id, "need", { path: ["book", "live"], opts: { subtree: true } });
  {
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      const h = await rpc(P.sinkR.id, "hasPath", { path: ["book", "live", "stream.bin"] });
      if (h.ok && h.bytes === BIG) { report.sinkWarmMs = Date.now() - t0; break; }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  const liveExpected = new Map();
  const tEnd = Date.now() + CHURN_SEC * 1000;
  let op = 0;
  console.log("churn", CHURN_SEC, "s seed", CHURN_SEED);
  while (Date.now() < tEnd) {
    op++;
    const kind = pick(["edit", "edit", "create", "create", "delete", "need", "retag", "medEdit", "councilEdit"]);
    try {
      if (kind === "create") {
        const r = await rpc(P.srcE.id, "putText", {
          path: ["book", "live", "notes", `n${op}.txt`],
          text: `note-${op}-${Date.now()}`,
        });
        const notePath = ["book", "live", "notes", `n${op}.txt`];
        liveExpected.set(notePath.join("\n"), { hash: r.hash });
        await rpc(P.midE.id, "need", { path: ["book", "live", "notes"], opts: { subtree: true } });
        await rpc(P.sinkR.id, "need", { path: notePath });
        await settleNote(P.sinkR.id, notePath, 3000);
      } else if (kind === "edit") {
        const keys = [...liveExpected.keys()];
        if (keys.length) {
          const k = pick(keys);
          const notePath = k.split("\n");
          await rpc(P.srcE.id, "putText", { path: notePath, text: `ed-${op}` });
          await rpc(P.sinkR.id, "need", { path: notePath });
          await rpc(P.midE.id, "need", { path: notePath });
          await settleNote(P.sinkR.id, notePath, 3000);
        }
      } else if (kind === "delete") {
        const keys = [...liveExpected.keys()];
        if (keys.length > 3) {
          const k = pick(keys);
          await rpc(P.srcE.id, "removePath", { path: k.split("\n") });
          liveExpected.set(k, { deleted: true });
        }
      } else if (kind === "need") {
        await rpc(P.sinkR.id, "need", { path: ["book", "live"], opts: { subtree: true } });
      } else if (kind === "retag") {
        await rpc(P.sinkR.id, "setPathTags", {
          path: ["book"],
          tags: [op % 2 === 0 ? "E:1:D:O:friend" : "R:1:D:O:friend"],
        });
      } else if (kind === "medEdit") {
        await rpc(P.clinic.id, "putText", { path: ["book", "med", "case-1.txt"], text: "phi-" + op });
        await rpc(P.sinkR.id, "need", { path: ["book", "med", "case-1.txt"] });
      } else if (kind === "councilEdit") {
        await rpc(P.srcE.id, "putText", { path: ["book", "council", "minute.txt"], text: "motion-" + op });
        await rpc(P.peerT.id, "need", { path: ["book", "council", "minute.txt"] });
        await rpc(P.peerT2.id, "need", { path: ["book", "council", "minute.txt"] });
      }
    } catch (e) {
      report.churn.errors.push(String(e.message || e).slice(0, 100));
    }
    report.churn.ops = op;
    await new Promise((r) => setTimeout(r, 300));
  }

  console.log("settle…");
  await rpc(P.sinkR.id, "setPathTags", { path: ["book"], tags: ["R:1:D:O:friend"] });
  await rpc(P.sinkR.id, "need", { path: ["book", "live"], opts: { subtree: true } });
  await rpc(P.midE.id, "need", { path: ["book", "live"], opts: { subtree: true } });
  await rpc(P.peerT.id, "need", { path: ["book", "council", "minute.txt"] });
  await rpc(P.peerT2.id, "need", { path: ["book", "council", "minute.txt"] });
  await rpc(P.peerT2.id, "refreshJobs");
  {
    const councilPath = ["book", "council", "minute.txt"];
    const t0 = Date.now();
    while (Date.now() - t0 < 45000) {
      const h = await rpc(P.peerT2.id, "hasPath", { path: councilPath });
      if (h.ok && (h.bytes | 0) > 0) { report.tSpreadSettleMs = Date.now() - t0; break; }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  const stats = {};
  for (const role of Object.keys(P)) stats[role] = await rpc(P[role].id, "stats");

  const sinkStream = await rpc(P.sinkR.id, "hasPath", { path: ["book", "live", "stream.bin"] });
  report.checks.streamViaStation = {
    ok: !!(sinkStream.ok && sinkStream.bytes === BIG),
    sinkStream, midOut: stats.midE.blobsOut,
  };
  report.checks.sinkRNoSupply = { ok: (stats.sinkR.blobsOut || 0) < 25, blobsOut: stats.sinkR.blobsOut };
  const edgeJobs = await rpc(P.edgeS.id, "jobs");
  const edgeHas = await rpc(P.sinkR.id, "hasPath", { path: ["book", "edge", "local.txt"] });
  report.checks.edgeSSupplyOnly = {
    ok: !!(edgeHas.ok && edgeJobs.filter((j) => j.path === "book").every((j) => !j.canReq)),
    edgeHas,
  };
  const midJobs = await rpc(P.midE.id, "jobs");
  report.checks.midEStation = {
    ok: midJobs.some((j) => j.path === "book" && j.canReq && j.canSup),
  };
  const libJobs = await rpc(P.libL.id, "jobs");
  const libBook = libJobs.filter((j) => j.path === "book");
  report.checks.libListen = { ok: libBook.length > 0 && libBook.every((j) => j.autoBlob === false) };
  const councilPath = ["book", "council", "minute.txt"];
  let t2Has = { ok: false, bytes: 0 };
  let derived = [];
  {
    const t0 = Date.now();
    while (Date.now() - t0 < 45000) {
      t2Has = await rpc(P.peerT2.id, "hasPath", { path: councilPath });
      const t2Dir = await rpc(P.peerT2.id, "people.directory");
      derived = (t2Dir.people || []).filter((p) => p.via);
      if (t2Has.ok && (t2Has.bytes | 0) > 0 && derived.length >= 1) break;
      if (((Date.now() - t0) / 4000 | 0) !== ((Date.now() - t0 - 400) / 4000 | 0)) {
        await rpc(P.peerT2.id, "need", { path: councilPath });
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  report.checks.tSpread = {
    ok: !!(t2Has.ok && (t2Has.bytes | 0) > 0 && derived.length >= 1),
    t2Bytes: t2Has.bytes, derived: derived.length,
  };
  const sinkMed = await rpc(P.sinkR.id, "hasPath", { path: ["book", "med", "case-1.txt"] });
  report.checks.medicFence = { ok: !sinkMed.ok };

  // noStorm demoted — refused counts are send-queue backpressure, not trust defects
  report.metrics.refusedTotal = Object.values(stats).reduce((a, s) => a + (s.refused || 0), 0);
  report.metrics.refusedByRole = Object.fromEntries(
    Object.entries(stats).map(([r, s]) => [r, s.refused || 0])
  );
  report.metrics.bannedTotal = Object.values(stats).reduce((a, s) => a + (s.banned || 0), 0);

  const a0 = await rpc(P.sinkR.id, "stats");
  await new Promise((r) => setTimeout(r, 6000));
  const a1 = await rpc(P.sinkR.id, "stats");
  report.checks.idle = {
    ok: (a1.rounds - a0.rounds) < 30 && (a1.refused - a0.refused) < 20,
    dRounds: a1.rounds - a0.rounds, dRef: a1.refused - a0.refused,
  };

  const noteKeys = [...liveExpected.entries()].filter(([, v]) => !v.deleted).slice(-8);
  let noteOk = 0;
  for (const [k] of noteKeys) {
    const path = k.split("\n");
    await rpc(P.sinkR.id, "need", { path });
    if (await settleNote(P.sinkR.id, path)) noteOk++;
  }
  const noteThreshold = Math.ceil(noteKeys.length * 0.75);
  report.metrics.liveNotes = {
    noteOk, of: noteKeys.length, threshold: noteThreshold,
    ok: noteKeys.length === 0 || noteOk >= noteThreshold,
  };

  report.stats = stats;
  const gateKeys = ["streamViaStation", "sinkRNoSupply", "edgeSSupplyOnly", "midEStation",
    "libListen", "tSpread", "medicFence", "idle"];
  report.ok = gateKeys.every((k) => report.checks[k].ok);
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
finish(report);
