#!/usr/bin/env node
/**
 * tools/trustmesh.mjs — extreme / classic trust-mesh reliability suite (ops API only).
 *
 * Scale (defaults are lab-friendly; bump for full stress):
 *   PEERS=8 BIG_BYTES=2097152 TXT_N=40 HEADLESS=1 node tools/trustmesh.mjs
 * Full ask (heavy): PEERS=40 BIG_BYTES=52428800 TXT_N=1000 …
 *
 * Scenarios:
 *   S1 triangle 4G-stream: A↔B↔C mutual; denyDirect A↔C; big + many txt via B
 *   S2 single-station hub: 1 offer station; all others light; many pairwise needs
 *   S3 clique trust: same topology paths but uneven data + 2–3 peer path fences
 *   S4 queue saturation: many concurrent needs on one sink
 *   S5 fake station: offer=on but no trust / no blob → must not idle-spin forever
 *   S6 heal: denyDirect then allowDirect mid-run
 */
import {
  BASE, rpc, fetchAgents, waitAgentsPred, launchBrowser, finish,
} from "./_lib.mjs";

const PEERS = Math.max(3, Math.min(40, +(process.env.PEERS || 8)));
const BIG = +(process.env.BIG_BYTES || 2 * 1024 * 1024);
const TXT_N = Math.max(1, Math.min(1000, +(process.env.TXT_N || 40)));
const HOP = +(process.env.HOP_MS || 40);
const ONLY = (process.env.ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);

async function waitAgents(pred, ms = 120000) {
  if (typeof pred === "number") return waitAgentsPred((a) => a.length >= pred, ms);
  return waitAgentsPred(pred, ms);
}

async function bootOne(browser, prefix, n, opts = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
  const pub = await page.evaluate(async ({ prefix, n }) => {
    const id = await LT.deriveIdentity(
      [`${prefix}-${n}-a`, `${prefix}-${n}-b`, `${prefix}-${n}-c`],
      `${prefix}${n}@linetree`
    );
    id._guest = true;
    await startKernel(id);
    await lt.app("ops");
    return kernel.id.pubHex;
  }, { prefix, n });
  const agentId = "lt-" + pub.slice(0, 10);
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    if ((await fetchAgents()).some((x) => x.id === agentId && x.online !== false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const sticky = !!opts.sticky;
  const freq = sticky ? 1 : (opts.freq || 10);
  await rpc(agentId, "setConfig", {
    device: "light",
    signalUrl: "ws://127.0.0.1:3793",
    dwellMs: sticky ? 60000 : 10000,
    stationStreamMs: sticky ? 0 : 16,
    needParallel: 3,
    portThreads: 1,
    portSendThreads: 1,
    portAutoStart: false,
    opsAllowEval: false,
  });
  await rpc(agentId, "setPathTags", { path: ["book"], tags: [`E:${freq}:D:O:friend`] });
  await rpc(agentId, "setPathTags", { path: ["contact"], tags: [`E:${freq}:D:O:friend`] });
  await rpc(agentId, "setPathTags", { path: ["hub"], tags: [`E:${freq}:L:O:friend`] });
  for (const [path, tags] of opts.extraTags || []) await rpc(agentId, "setPathTags", { path, tags });
  await rpc(agentId, "portStart");
  await rpc(agentId, "capsRelay", { on: !!opts.station, region: opts.station ? (opts.region || "lab") : "" });
  return { ctx, page, tid: `${prefix}${n}@linetree` };
}

function byTid(agents) {
  return Object.fromEntries(agents.map((a) => [a.meta.traceid, a]));
}

async function meshFriend(peers, pairs = null) {
  // pairs: array of [i,j] indices; null = full mesh
  const list = peers.map((p) => ({ pub: p.pub, traceid: p.traceid }));
  if (!pairs) {
    for (const p of peers) {
      await rpc(p.id, "tagPeer", {
        // tag all others
      }).catch(() => {});
      for (const x of list) {
        if (x.pub === p.pub) continue;
        await rpc(p.id, "tagPeer", { pub: x.pub, tag: "friend", traceid: x.traceid });
      }
    }
    return;
  }
  for (const [i, j] of pairs) {
    const a = peers[i], b = peers[j];
    await rpc(a.id, "tagPeer", { pub: b.pub, tag: "friend", traceid: b.traceid });
    await rpc(b.id, "tagPeer", { pub: a.pub, tag: "friend", traceid: a.traceid });
  }
}

async function waitHas(agentId, path, bytes, ms = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const h = await rpc(agentId, "hasPath", { path });
    if (h.ok && (!bytes || h.bytes === bytes)) return { ...h, ms: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 400));
  }
  return { ok: false, ms: Date.now() - t0 };
}

async function idleSpinCheck(agentId, ms = 8000) {
  const a = await rpc(agentId, "stats");
  await new Promise((r) => setTimeout(r, ms));
  const b = await rpc(agentId, "stats");
  const dRounds = (b.rounds || 0) - (a.rounds || 0);
  const dRef = (b.refused || 0) - (a.refused || 0);
  return {
    ok: dRounds < 30 && dRef < 20,
    dRounds, dRef,
    note: "idle: rounds/refuse should stay calm",
  };
}

const report = {
  ok: false,
  scale: { PEERS, BIG, TXT_N, HOP },
  stationDef: {
    ad: "signed contact/<me>/config/caps {relay,region} — self-declared relay ad",
    rank: "_holderRank +2 if offer",
    supply: "still requires mutual path-tag canSup/canReq + local pieces + accessAt",
    verdict: "offer=claim/ad only; NOT proof of capacity; data plane is trust-gated",
  },
  scenarios: {},
};

function want(id) {
  return !ONLY.length || ONLY.includes(id);
}

const browser = await launchBrowser();
const pages = [];

try {
  // ========== S1 triangle stream ==========
  if (want("S1")) {
    console.log("\n=== S1 triangle denyDirect stream ===");
    const boots = [];
    for (let n = 1; n <= 3; n++) {
      boots.push(await bootOne(browser, "s1", n, {
        sticky: true,
        station: n === 2,
        region: "4g",
      }));
    }
    pages.push(...boots);
    const agents = await waitAgents((list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s1")).length >= 3);
    const m = byTid(agents);
    const peers = [1, 2, 3].map((n) => {
      const t = `s1${n}@linetree`;
      return { traceid: t, pub: m[t].meta.pub, id: m[t].id, role: n === 1 ? "A" : n === 2 ? "B" : "C" };
    });
    const [A, B, C] = peers;
    await meshFriend(peers);
    await rpc(A.id, "denyDirect", { pubs: [C.pub] });
    await rpc(C.id, "denyDirect", { pubs: [A.pub] });
    const put = await rpc(A.id, "putRand", { path: ["book", "stream.bin"], bytes: BIG });
    await rpc(B.id, "need", { path: ["book", "stream.bin"] });
    const mid = await waitHas(B.id, ["book", "stream.bin"], BIG, 180000);
    const t0 = Date.now();
    await rpc(C.id, "need", { path: ["book", "stream.bin"] });
    const got = await waitHas(C.id, ["book", "stream.bin"], BIG, 180000);
    // burst txt
    const txtHashes = [];
    for (let i = 0; i < TXT_N; i++) {
      const r = await rpc(A.id, "putText", {
        path: ["book", "notes", `n${i}.txt`],
        text: `note-${i}-${Math.random().toString(36).slice(2)}\n`,
      });
      txtHashes.push(r.hash);
    }
    await rpc(B.id, "need", { path: ["book", "notes"], opts: { subtree: true } });
    await rpc(C.id, "need", { path: ["book", "notes"], opts: { subtree: true } });
    let txtOk = 0;
    const tTxt = Date.now();
    while (Date.now() - tTxt < 180000 && txtOk < TXT_N) {
      txtOk = 0;
      for (let i = 0; i < TXT_N; i++) {
        const h = await rpc(C.id, "hasPath", { path: ["book", "notes", `n${i}.txt`] });
        if (h.ok) txtOk++;
      }
      if (txtOk >= TXT_N) break;
      await new Promise((r) => setTimeout(r, 800));
    }
    const st = {
      A: await rpc(A.id, "stats"),
      B: await rpc(B.id, "stats"),
      C: await rpc(C.id, "stats"),
    };
    const idle = await idleSpinCheck(C.id, 6000);
    report.scenarios.S1 = {
      ok: !!(mid.ok && got.ok && txtOk >= TXT_N && idle.ok && st.C.refused < 50),
      midMs: mid.ms, sinkMs: got.ms, txtOk, TXT_N,
      kibps: got.ok ? +((BIG / 1024) / (got.ms / 1000)).toFixed(1) : null,
      idle, stats: st,
      totalMs: Date.now() - t0,
    };
    console.log("S1", report.scenarios.S1);
  }

  // ========== S2 single station hub ==========
  if (want("S2")) {
    console.log("\n=== S2 single-station hub N=" + PEERS + " ===");
    const boots = [];
    for (let n = 1; n <= PEERS; n++) {
      boots.push(await bootOne(browser, "s2", n, {
        sticky: true,
        station: n === 1,
        region: "hub",
      }));
    }
    pages.push(...boots);
    const agents = await waitAgents(
      (list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s2")).length >= PEERS,
      180000
    );
    const m = byTid(agents);
    const peers = [];
    for (let n = 1; n <= PEERS; n++) {
      const t = `s2${n}@linetree`;
      peers.push({ traceid: t, pub: m[t].meta.pub, id: m[t].id });
    }
    const hub = peers[0];
    // star trust: everyone ↔ hub only (classic single relay)
    const pairs = [];
    for (let i = 1; i < peers.length; i++) pairs.push([0, i]);
    await meshFriend(peers, pairs);
    // pairwise deny between leaves so only hub path works
    for (let i = 1; i < peers.length; i++) {
      for (let j = i + 1; j < peers.length; j++) {
        await rpc(peers[i].id, "denyDirect", { pubs: [peers[j].pub] });
        await rpc(peers[j].id, "denyDirect", { pubs: [peers[i].pub] });
      }
    }
    const src = peers[1], sink = peers[peers.length - 1];
    const put = await rpc(src.id, "putRand", { path: ["book", "hub.bin"], bytes: Math.min(BIG, 1024 * 1024) });
    await rpc(hub.id, "need", { path: ["book", "hub.bin"] });
    const mid = await waitHas(hub.id, ["book", "hub.bin"], put.bytes, 180000);
    await rpc(sink.id, "need", { path: ["book", "hub.bin"] });
    const got = await waitHas(sink.id, ["book", "hub.bin"], put.bytes, 180000);
    const idle = await idleSpinCheck(hub.id, 6000);
    const stHub = await rpc(hub.id, "stats");
    report.scenarios.S2 = {
      ok: !!(mid.ok && got.ok && idle.ok),
      peers: PEERS, midMs: mid.ms, sinkMs: got.ms, idle,
      hubRounds: stHub.rounds, hubRefused: stHub.refused,
      note: "scaled stand-in for 40-leaf / 1-hub; set PEERS=40 for full",
    };
    console.log("S2", report.scenarios.S2);
  }

  // ========== S3 clique / uneven trust ==========
  if (want("S3")) {
    console.log("\n=== S3 clique trust N=10 ===");
    const N = Math.min(10, PEERS >= 10 ? 10 : Math.max(6, PEERS));
    const boots = [];
    for (let n = 1; n <= N; n++) {
      boots.push(await bootOne(browser, "s3", n, {
        sticky: true,
        station: n <= 2,
        freq: 5,
        extraTags: [
          [["book", "private"], ["E:5:D:O:vip"]],
        ],
      }));
    }
    pages.push(...boots);
    const agents = await waitAgents(
      (list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s3")).length >= N,
      180000
    );
    const m = byTid(agents);
    const peers = [];
    for (let n = 1; n <= N; n++) {
      const t = `s3${n}@linetree`;
      peers.push({ traceid: t, pub: m[t].meta.pub, id: m[t].id, n });
    }
    // everyone friend on book; vip clique = first 3 only
    await meshFriend(peers);
    const vip = peers.slice(0, 3);
    for (const p of vip) {
      for (const q of vip) {
        if (p === q) continue;
        await rpc(p.id, "tagPeer", { pub: q.pub, tag: "vip", traceid: q.traceid });
      }
    }
    const pubFile = await rpc(peers[0].id, "putRand", { path: ["book", "public.bin"], bytes: 256 * 1024 });
    const privFile = await rpc(peers[0].id, "putText", {
      path: ["book", "private", "secret.txt"],
      text: "vip-only-" + Date.now(),
    });
    const outsider = peers[N - 1];
    const insider = peers[1];
    await rpc(insider.id, "need", { path: ["book", "private", "secret.txt"] });
    await rpc(outsider.id, "need", { path: ["book", "public.bin"] });
    await rpc(outsider.id, "need", { path: ["book", "private", "secret.txt"] });
    const gotPub = await waitHas(outsider.id, ["book", "public.bin"], pubFile.bytes, 90000);
    const gotPrivIn = await waitHas(insider.id, ["book", "private", "secret.txt"], null, 90000);
    await new Promise((r) => setTimeout(r, 4000));
    const gotPrivOut = await rpc(outsider.id, "hasPath", { path: ["book", "private", "secret.txt"] });
    report.scenarios.S3 = {
      ok: !!(gotPub.ok && gotPrivIn.ok && !gotPrivOut.ok),
      gotPub, gotPrivIn,
      outsiderMustMissPrivate: !gotPrivOut.ok,
      gotPrivOut,
      note: "public via friend; private/vip fence blocks outsider",
    };
    console.log("S3", report.scenarios.S3);
  }

  // ========== S4 queue saturation ==========
  if (want("S4")) {
    console.log("\n=== S4 queue saturation ===");
    const boots = [];
    for (let n = 1; n <= 3; n++) {
      boots.push(await bootOne(browser, "s4", n, { sticky: true, station: n === 2 }));
    }
    pages.push(...boots);
    const agents = await waitAgents((list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s4")).length >= 3);
    const m = byTid(agents);
    const peers = [1, 2, 3].map((n) => {
      const t = `s4${n}@linetree`;
      return { traceid: t, pub: m[t].meta.pub, id: m[t].id };
    });
    const [src, mid, sink] = peers;
    await meshFriend(peers);
    const N = Math.min(TXT_N, 80);
    for (let i = 0; i < N; i++) {
      await rpc(src.id, "putText", { path: ["book", "q", `f${i}.txt`], text: `q-${i}-${Date.now()}` });
    }
    await rpc(mid.id, "need", { path: ["book", "q"], opts: { subtree: true } });
    // fire many needs without waiting — fill queue
    const t0 = Date.now();
    await rpc(sink.id, "need", { path: ["book", "q"], opts: { subtree: true } });
    let okN = 0;
    while (Date.now() - t0 < 180000) {
      okN = 0;
      for (let i = 0; i < N; i++) {
        const h = await rpc(sink.id, "hasPath", { path: ["book", "q", `f${i}.txt`] });
        if (h.ok) okN++;
      }
      if (okN >= N) break;
      await new Promise((r) => setTimeout(r, 600));
    }
    const st = await rpc(sink.id, "stats");
    const idle = await idleSpinCheck(sink.id, 5000);
    report.scenarios.S4 = {
      ok: okN >= N && idle.ok && st.refused < 100,
      okN, N, ms: Date.now() - t0, idle, refused: st.refused, rounds: st.rounds,
    };
    console.log("S4", report.scenarios.S4);
  }

  // ========== S5 fake station ==========
  if (want("S5")) {
    console.log("\n=== S5 fake station offer ===");
    const boots = [];
    for (let n = 1; n <= 3; n++) {
      // n=3 offers station but NOT tagged friend with others for book? still friend but empty
      boots.push(await bootOne(browser, "s5", n, {
        sticky: true,
        station: n === 3,
      }));
    }
    pages.push(...boots);
    const agents = await waitAgents((list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s5")).length >= 3);
    const m = byTid(agents);
    const peers = [1, 2, 3].map((n) => {
      const t = `s5${n}@linetree`;
      return { traceid: t, pub: m[t].meta.pub, id: m[t].id };
    });
    const [src, sink, fake] = peers;
    // only src↔sink trust; fake offers station but no tags with them
    await rpc(src.id, "tagPeer", { pub: sink.pub, tag: "friend", traceid: sink.traceid });
    await rpc(sink.id, "tagPeer", { pub: src.pub, tag: "friend", traceid: src.traceid });
    // fake has offer on but isolated
    await rpc(src.id, "denyDirect", { pubs: [sink.pub] });
    await rpc(sink.id, "denyDirect", { pubs: [src.pub] });
    const put = await rpc(src.id, "putRand", { path: ["book", "iso.bin"], bytes: 64 * 1024 });
    await rpc(sink.id, "need", { path: ["book", "iso.bin"] });
    await new Promise((r) => setTimeout(r, 12000));
    const got = await rpc(sink.id, "hasPath", { path: ["book", "iso.bin"] });
    const idle = await idleSpinCheck(sink.id, 6000);
    const st = await rpc(sink.id, "stats");
    report.scenarios.S5 = {
      ok: !got.ok && idle.ok,
      mustFailWithoutPath: !got.ok,
      idle, rounds: st.rounds, refused: st.refused,
      note: "fake station ad must not complete transfer without trust path",
    };
    console.log("S5", report.scenarios.S5);
  }

  // ========== S6 heal ==========
  if (want("S6")) {
    console.log("\n=== S6 deny then heal ===");
    const boots = [];
    for (let n = 1; n <= 2; n++) {
      boots.push(await bootOne(browser, "s6", n, { sticky: true }));
    }
    pages.push(...boots);
    const agents = await waitAgents((list) => list.filter((a) => String(a.meta.traceid || "").startsWith("s6")).length >= 2);
    const m = byTid(agents);
    const peers = [1, 2].map((n) => {
      const t = `s6${n}@linetree`;
      return { traceid: t, pub: m[t].meta.pub, id: m[t].id };
    });
    const [src, sink] = peers;
    await meshFriend(peers);
    await rpc(src.id, "denyDirect", { pubs: [sink.pub] });
    await rpc(sink.id, "denyDirect", { pubs: [src.pub] });
    const put = await rpc(src.id, "putRand", { path: ["book", "heal.bin"], bytes: 128 * 1024 });
    await rpc(sink.id, "need", { path: ["book", "heal.bin"] });
    await new Promise((r) => setTimeout(r, 5000));
    const before = await rpc(sink.id, "hasPath", { path: ["book", "heal.bin"] });
    await rpc(src.id, "allowDirect", { pubs: [sink.pub] });
    await rpc(sink.id, "allowDirect", { pubs: [src.pub] });
    const after = await waitHas(sink.id, ["book", "heal.bin"], put.bytes, 60000);
    report.scenarios.S6 = {
      ok: !before.ok && after.ok,
      beforeBlocked: !before.ok,
      afterMs: after.ms,
    };
    console.log("S6", report.scenarios.S6);
  }

  const vals = Object.values(report.scenarios);
  report.ok = vals.length > 0 && vals.every((s) => s.ok);
  report.passed = vals.filter((s) => s.ok).length;
  report.total = vals.length;
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}

finish(report);
