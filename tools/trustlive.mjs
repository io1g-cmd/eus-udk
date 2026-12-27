#!/usr/bin/env node
/**
 * tools/trustlive.mjs — sticky pipeline must pass ALL checks in one run to endorse path-law.
 * HEADLESS=1 node tools/trustlive.mjs
 */
import {
  BASE, rpc, fetchAgents, launchBrowser, finish,
} from "./_lib.mjs";

const RUN = process.env.TL_RUN || Date.now().toString(36);
const tid = (role) => `tl-${RUN}-${role}@linetree`;

async function waitAgentMap(wantTids, ms = 120000) {
  const want = new Set(wantTids);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const a = await fetchAgents();
    const byTid = Object.fromEntries(a.filter((x) => x.online).map((x) => [x.meta.traceid, x]));
    if ([...want].every((t) => byTid[t])) return byTid;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("agents timeout " + [...want].join(","));
}

async function waitHas(id, path, want, ms = 60000) {
  const t0 = Date.now();
  let last = { ok: false };
  if (want === false) {
    await new Promise((r) => setTimeout(r, ms));
    last = await rpc(id, "hasPath", { path });
    return { ...last, ms: Date.now() - t0, sealed: !last.ok && !(last.claims > 0) };
  }
  while (Date.now() - t0 < ms) {
    last = await rpc(id, "hasPath", { path });
    if (last.ok) return { ...last, ms: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 400));
  }
  return { ...last, timeout: true, ms: Date.now() - t0 };
}

async function waitDirectoryPerson(id, pub, pred, ms = 45000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    const dir = await rpc(id, "people.directory");
    last = (dir.people || []).find((p) => p.pub === pub);
    if (last && pred(last)) return { ok: true, person: last, ms: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, timeout: true, person: last, ms: Date.now() - t0 };
}

async function waitDirectoryAbsent(id, pub, ms = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const dir = await rpc(id, "people.directory");
    if (!(dir.people || []).some((p) => p.pub === pub)) {
      return { ok: true, ms: Date.now() - t0 };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, timeout: true, ms: Date.now() - t0 };
}

async function waitIncoming(id, pub, ms = 45000) {
  const t0 = Date.now();
  let last = [];
  while (Date.now() - t0 < ms) {
    last = (await rpc(id, "people.incoming")) || [];
    const hit = last.find((x) => x.pub === pub);
    if (hit) return { ok: true, ms: Date.now() - t0, tag: hit.tag, mutual: !!hit.mutual };
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, timeout: true, ms: Date.now() - t0, rows: last.length };
}

async function pull(id, path, ms = 60000) {
  await rpc(id, "need", { path });
  let r = await waitHas(id, path, true, ms);
  if (!r.ok) {
    await rpc(id, "refreshJobs");
    await rpc(id, "need", { path });
    r = await waitHas(id, path, true, ms);
  }
  return r;
}

async function boot(browser, role, extraTags, opts = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const traceid = tid(role);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
  const pub = await page.evaluate(async ({ role, traceid }) => {
    const id = await LT.deriveIdentity(
      [`tl-${role}-a`, `tl-${role}-b`, `tl-${role}-c`],
      traceid
    );
    id._guest = true;
    await startKernel(id);
    await lt.app("ops");
    return kernel.id.pubHex;
  }, { role, traceid });
  const agentId = "lt-" + pub.slice(0, 10);
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    if ((await fetchAgents()).some((x) => x.id === agentId && x.online !== false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await rpc(agentId, "setConfig", {
    device: "light",
    signalUrl: "ws://127.0.0.1:3793",
    dwellMs: 20000,
    stationStreamMs: 0,
    needParallel: 3,
    portThreads: 2,
    portSendThreads: 1,
    portAutoStart: false,
  });
  await rpc(agentId, "setPathTags", { path: ["contact"], tags: ["E:1:D:O:friend"] });
  await rpc(agentId, "setPathTags", { path: ["hub"], tags: ["E:1:L:O:friend"] });
  for (const [path, tags] of extraTags) await rpc(agentId, "setPathTags", { path, tags });
  await rpc(agentId, "portStart");
  await rpc(agentId, "capsRelay", { on: !!opts.station, region: opts.station ? "tl" : "" });
  return { ctx, role, traceid };
}

const report = {
  ok: false,
  run: RUN,
  note: "one sticky run: social+, fences-, T spread, :0::: same roster, station friend-only",
  checks: {},
};
const browser = await launchBrowser();

try {
  const specs = {
    src: [
      [["contact", "vip"], ["::::vip"]],
      [["contact", "med"], ["E:1:D:O:medic"]],
      [["contact", "council"], ["T:1:D:O:council"]],
      [["contact", "pipe"], ["S:1:D:O:friend"]],
      [["contact", "nosup"], ["R:1:D:O:friend"]],
      [["contact", "iot"], [":0:::"]],
    ],
    mid: [],
    sink: [],
    vip: [[["contact", "vip"], ["::::vip"]]],
    t2: [[["contact", "council"], ["T:1:D:O:council"]]],
    str: [],
    ghost: [[["contact"], ["E:1:D:O:everyone"]]],
    quiet: [],
  };
  const P = {};
  for (const role of ["src", "mid", "sink"]) {
    await boot(browser, role, specs[role], { station: role === "mid" });
    console.log("booted", role);
  }
  {
    const byTid = await waitAgentMap(["src", "mid", "sink"].map(tid));
    for (const role of ["src", "mid", "sink"]) {
      const t = tid(role);
      P[role] = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
    }
  }
  async function tag(a, b, name) {
    await rpc(P[a].id, "tagPeer", { pub: P[b].pub, tag: name, traceid: P[b].tid });
  }
  for (const a of ["src", "mid", "sink"]) {
    for (const b of ["src", "mid", "sink"]) if (a !== b) await tag(a, b, "friend");
  }
  async function waitAuth(roles, n, ms = 90000) {
    const t0 = Date.now();
    let st = {};
    while (Date.now() - t0 < ms) {
      st = {};
      for (const r of roles) st[r] = await rpc(P[r].id, "stats");
      if (roles.every((r) => (st[r].authed || 0) >= n)) return st;
      await new Promise((r) => setTimeout(r, 800));
    }
    throw new Error("auth warm failed " + roles.join(",") + " " + JSON.stringify(st));
  }
  console.log("warming triangle…");
  await waitAuth(["src", "mid", "sink"], 1);

  for (const role of ["vip", "t2"]) {
    await boot(browser, role, specs[role]);
    console.log("booted", role);
  }
  {
    const byTid = await waitAgentMap(["src", "mid", "sink", "vip", "t2"].map(tid));
    for (const role of ["src", "mid", "sink", "vip", "t2"]) {
      const t = tid(role);
      P[role] = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
    }
  }
  await tag("src", "vip", "vip");
  await tag("vip", "src", "vip");
  await tag("src", "vip", "friend");
  await tag("vip", "src", "friend");
  console.log("warming vip…");
  await waitAuth(["vip"], 1);
  await new Promise((r) => setTimeout(r, 5500));
  await tag("src", "t2", "council");
  await tag("t2", "src", "council");
  await tag("src", "t2", "friend");
  await tag("t2", "src", "friend");
  console.log("warming t2…");
  await waitAuth(["t2"], 1);

  await boot(browser, "str", specs.str);
  console.log("booted str");
  {
    const byTid = await waitAgentMap([tid("str")]);
    const t = tid("str");
    P.str = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
  }
  await tag("src", "str", "council");

  await boot(browser, "ghost", specs.ghost);
  console.log("booted ghost");
  {
    const byTid = await waitAgentMap([tid("ghost")]);
    const t = tid("ghost");
    P.ghost = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
  }

  // Chicken-and-egg: quiet tags nobody, so it never dials and has no covenant with anyone.
  // src tags it; the constitutional handshake alone must put that invite in front of quiet.
  await boot(browser, "quiet", specs.quiet);
  console.log("booted quiet");
  {
    const t = tid("quiet");
    const byTid = await waitAgentMap([t]);
    P.quiet = { tid: t, pub: byTid[t].meta.pub, id: byTid[t].id };
  }
  await tag("src", "quiet", "friend");
  const invited = await waitIncoming(P.quiet.id, P.src.pub, 45000);
  const quietJobs = await rpc(P.quiet.id, "jobs");

  await rpc(P.src.id, "putText", { path: ["contact", "public.txt"], text: "PUBLIC" });
  await rpc(P.src.id, "putText", { path: ["contact", "vip", "secret.txt"], text: "VIP-ONLY" });
  await rpc(P.src.id, "putText", { path: ["contact", "med", "case.txt"], text: "PHI" });
  await rpc(P.src.id, "putText", { path: ["contact", "council", "minute.txt"], text: "motion-1" });
  await rpc(P.src.id, "putText", { path: ["contact", "pipe", "a.txt"], text: "S-SUPPLIES" });
  await rpc(P.src.id, "putText", { path: ["contact", "nosup", "b.txt"], text: "R-NOSUP" });
  await rpc(P.src.id, "putText", { path: ["contact", "iot", "tick.txt"], text: "TICK" });
  // The fence lives on the relation folder contact/<me>/to/<them>; without `to` this is
  // just an ordinary child of contact and every friend may read it.
  const dyad = ["contact", P.src.tid, P.src.pub, "to", P.sink.tid, P.sink.pub, "note.txt"];
  await rpc(P.src.id, "putText", { path: dyad, text: "DYAD-ONLY" });

  const pubSink = await pull(P.sink.id, ["contact", "public.txt"], 60000);
  const pubMid = await pull(P.mid.id, ["contact", "public.txt"], 60000);
  await rpc(P.sink.id, "need", { path: ["contact", "vip", "secret.txt"] });
  await rpc(P.sink.id, "need", { path: ["contact", "med", "case.txt"] });
  await rpc(P.sink.id, "need", { path: ["contact", "nosup", "b.txt"] });
  await rpc(P.mid.id, "need", { path: dyad });
  await rpc(P.ghost.id, "need", { path: ["contact", "public.txt"] });
  const sinkVip = await waitHas(P.sink.id, ["contact", "vip", "secret.txt"], false, 8000);
  const sinkMed = await waitHas(P.sink.id, ["contact", "med", "case.txt"], false, 4000);
  const vipGot = await pull(P.vip.id, ["contact", "vip", "secret.txt"], 60000);
  const t2Got = await pull(P.t2.id, ["contact", "council", "minute.txt"], 60000);
  const pipeGot = await pull(P.sink.id, ["contact", "pipe", "a.txt"], 45000);
  const nosup = await waitHas(P.sink.id, ["contact", "nosup", "b.txt"], false, 8000);
  const ghostPub = await waitHas(P.ghost.id, ["contact", "public.txt"], false, 8000);
  const iotGot = await pull(P.sink.id, ["contact", "iot", "tick.txt"], 45000);
  const sinkDyad = await pull(P.sink.id, dyad, 60000);
  const midDyad = await waitHas(P.mid.id, dyad, false, 8000);
  const councilPath = ["contact", "council", "minute.txt"];
  const t2Jobs = await rpc(P.t2.id, "jobs");
  const srcJobs = await rpc(P.src.id, "jobs");
  const tJob = (t2Jobs || []).some((j) => String(j.path).includes("council") && j.trust);
  const iotJob = (srcJobs || []).some((j) => String(j.path).includes("iot") && (j.myFreq | 0) === 0);
  const t2Verdict = await rpc(P.t2.id, "verdictAt", { path: councilPath });
  const t2SelfPub = P.t2.pub.slice(0, 12);
  const t2NeverSelfSignedCouncilMinute = !(t2Verdict.claims || []).some((c) => c.pub === t2SelfPub);
  const strDerived = await waitDirectoryPerson(
    P.t2.id, P.str.pub,
    (p) => p.via === P.src.pub && p.depth === 1,
    45000,
  );
  // Taking the council tag off the introducer is the whole withdrawal — nothing else is touched.
  await rpc(P.t2.id, "people.set", [P.src.tid, P.src.pub, ["friend"]]);
  const strWithdrawn = await waitDirectoryAbsent(P.t2.id, P.str.pub, 45000);
  const ghostJobs = await rpc(P.ghost.id, "jobs");

  report.checks.directPublic = { ok: !!pubSink.ok, ms: pubSink.ms, idea: "friend sees untagged child of contact" };
  report.checks.threePartyPublic = { ok: !!pubMid.ok && !!pubSink.ok, midMs: pubMid.ms, idea: "same file, three friends" };
  report.checks.directVipFence = {
    ok: sinkVip.sealed && !!vipGot.ok,
    sinkHas: sinkVip.ok, sinkClaims: sinkVip.claims, vipHas: vipGot.ok,
    idea: "::::vip: other friends zero; vip member gets blob",
  };
  report.checks.directMedicFence = {
    ok: sinkMed.sealed,
    sinkHas: sinkMed.ok, sinkClaims: sinkMed.claims,
    idea: "medic roster fence",
  };
  report.checks.directTDataPlane = {
    ok: !!t2Got.ok && (t2Got.bytes | 0) > 0 && tJob,
    t2Has: t2Got.ok, t2Bytes: t2Got.bytes, tJob, ms: t2Got.ms,
    idea: "T scope path + payload via xfer D (same as E)",
  };
  report.checks.t2NeverSelfSignedCouncilMinute = {
    ok: t2NeverSelfSignedCouncilMinute,
    claims: (t2Verdict.claims || []).map((c) => c.pub),
    idea: "T never re-signs on your behalf",
  };
  report.checks.directTSpread = {
    ok: !!strDerived.ok,
    via: strDerived.person?.via, depth: strDerived.person?.depth,
    tag: strDerived.person?.tags, ms: strDerived.ms,
    idea: "T meeting imports introducer roster as derived relations",
  };
  report.checks.directTWithdraw = {
    ok: !!strWithdrawn.ok,
    ms: strWithdrawn.ms,
    idea: "drop introducer retires derived contacts",
  };
  report.checks.modeSR = {
    ok: !!pipeGot.ok && nosup.sealed,
    pipeHas: pipeGot.ok, nosupHas: nosup.ok, nosupClaims: nosup.claims,
    idea: "S supplies / R does not",
  };
  report.checks.clockOnlyIot = {
    ok: !!iotGot.ok && iotJob,
    sinkHas: iotGot.ok, iotJob, ms: iotGot.ms,
    idea: ":0::: same roster faster clock",
  };
  report.checks.directDyadFence = {
    ok: !!sinkDyad.ok && midDyad.sealed,
    sinkHas: sinkDyad.ok, midHas: midDyad.ok, midClaims: midDyad.claims,
    idea: "::::p:pub dyad fence",
  };
  report.checks.everyoneNoDial = {
    ok: ghostPub.sealed && !(ghostJobs || []).some((j) => (P.src.pub || "").startsWith(j.peer)),
    ghostHas: ghostPub.ok, jobs: (ghostJobs || []).length,
    idea: "everyone passive",
  };
  report.checks.passiveInvite = {
    ok: !!invited.ok && invited.tag === "friend" && !invited.mutual && !(quietJobs || []).length,
    ms: invited.ms, tag: invited.tag, jobs: (quietJobs || []).length,
    idea: "handshake shows the invite on a peer that tagged nobody, and still opens no job",
  };

  const directOk = [
    "directPublic", "threePartyPublic", "directVipFence", "directMedicFence",
    "directTDataPlane", "t2NeverSelfSignedCouncilMinute", "directTSpread", "directTWithdraw",
    "modeSR", "clockOnlyIot", "directDyadFence", "everyoneNoDial",
    "passiveInvite",
  ].every((k) => report.checks[k].ok);
  if (!directOk) {
    report.error = "direct phase failed — station not run";
  } else {
    for (const p of [
      ["contact", "vip", "secret.txt"],
      ["contact", "med", "case.txt"],
      ["contact", "nosup", "b.txt"],
      ["contact", "public.txt"],
      dyad,
    ]) {
      await rpc(P.mid.id, "clearNeed", { path: p }).catch(() => {});
      await rpc(P.sink.id, "clearNeed", { path: p }).catch(() => {});
    }
    for (const r of ["src", "mid", "sink"]) await rpc(P[r].id, "refreshJobs");

    await rpc(P.src.id, "denyDirect", { pubs: [P.sink.pub] });
    await rpc(P.sink.id, "denyDirect", { pubs: [P.src.pub] });
    await new Promise((r) => setTimeout(r, 1500));
    await rpc(P.src.id, "putText", { path: ["contact", "via.txt"], text: "VIA-MID" });

    const midVia = await pull(P.mid.id, ["contact", "via.txt"], 45000);
    const sinkVia = await pull(P.sink.id, ["contact", "via.txt"], 45000);
    const midVip = await rpc(P.mid.id, "hasPath", { path: ["contact", "vip", "secret.txt"] });
    const sinkVip2 = await rpc(P.sink.id, "hasPath", { path: ["contact", "vip", "secret.txt"] });
    await rpc(P.mid.id, "need", { path: ["contact", "council", "minute.txt"] });
    const midCouncil = await waitHas(P.mid.id, ["contact", "council", "minute.txt"], false, 8000);
    await rpc(P.mid.id, "need", { path: dyad });
    const midDyad2 = await waitHas(P.mid.id, dyad, false, 6000);

    report.checks.stationPublic = {
      ok: !!sinkVia.ok && !!midVia.ok,
      sinkMs: sinkVia.ms, midMs: midVia.ms,
      idea: "denyDirect: station caches friend file; sink pulls from mid",
    };
    report.checks.stationNoWhiteHelp = {
      ok: !midVip.ok && !(midVip.claims > 0) && !sinkVip2.ok && midCouncil.sealed && midDyad2.sealed,
      midHasVip: midVip.ok, midVipClaims: midVip.claims, sinkHasVip: sinkVip2.ok,
      midHasCouncil: midCouncil.ok, midCouncilClaims: midCouncil.claims,
      midHasDyad: midDyad2.ok, midDyadClaims: midDyad2.claims,
      idea: "station no vip/council/dyad",
    };
  }

  const stats = {};
  for (const r of Object.keys(P)) stats[r] = await rpc(P[r].id, "stats");
  const refN = Object.values(stats).reduce((a, s) => a + (s.refused || 0), 0);
  report.checks.noStorm = { ok: refN < 80, refused: refN };
  report.stats = stats;

  report.ok = Object.values(report.checks).every((c) => c.ok);
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
finish(report);
