#!/usr/bin/env node
/** Bridge probe: block RTC → EUSS bridge → pacing floor → _upgradeToRtc mid-transfer. */
import {
  rpc, waitAgentsPred, fetchAgents, launchBrowser, bootAgent, peersByTid, meshTag, finish,
} from "./_lib.mjs";

const PHASE_A_BYTES = 32 * 1024;
const PHASE_B_BYTES = 128 * 1024;
const BRIDGE_BPS = 3072;
const report = { ok: false, bridgeBps: BRIDGE_BPS, drops: 0, authPreserved: false, viaAfterUpgrade: null };

const BLOCK_RTC = `
  if(!kernel.p2p._origEnsurePC){
    kernel.p2p._origEnsurePC=kernel.p2p._ensurePC.bind(kernel.p2p);
    kernel.p2p._ensurePC=async function(){ throw new Error('rtc blocked for probe'); };
  }
  return 'rtc-blocked';
`;
const RESTORE_ENSURE = `
  if(kernel.p2p._origEnsurePC){
    kernel.p2p._ensurePC=kernel.p2p._origEnsurePC;
    delete kernel.p2p._origEnsurePC;
  }
  return 'restored';
`;
const SIM_UPGRADE = `
  const peer=[...kernel.p2p.byPub.values()][0];
  if(!peer) return { err:'no peer' };
  const dc={readyState:'open',bufferedAmount:0,send(){},close(){},addEventListener(){},removeEventListener(){}};
  kernel.p2p._upgradeToRtc(peer,dc);
  return { via: peer._via, authed: peer.authed, same: true };
`;

async function agentReady(id, ms = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const agents = (await fetchAgents()).filter((a) => a.online !== false);
    const row = agents.find((a) => a.id === id);
    if (!row) { await new Promise((r) => setTimeout(r, 400)); continue; }
    try {
      const st = await rpc(id, "status");
      if (st?.snap && st.portRunning !== undefined) return st;
    } catch { /* boot/login race — retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`agent ${id} not ready`);
}

async function ensureBridgePair(src, sink) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await agentReady(src.id);
    await agentReady(sink.id);
    await rpc(src.id, "eval", {
      code: `const info=[...kernel.p2p.presence.values()].find(p=>p.pub&&p.pub!==kernel.id.pubHex);
        if(!info) return { err:'no presence' };
        const peer=await kernel.p2p.connectToPub(info.pub,45000);
        return peer?{via:peer._via,authed:peer.authed,bridge:!!kernel.p2p._bridge}:null;`,
    });
    await rpc(sink.id, "eval", {
      code: `const info=[...kernel.p2p.presence.values()].find(p=>p.pub&&p.pub!==kernel.id.pubHex);
        if(!info) return { err:'no presence' };
        const peer=await kernel.p2p.connectToPub(info.pub,45000);
        return peer?{via:peer._via,authed:peer.authed}:null;`,
    });
    for (let i = 0; i < 40; i++) {
      const st = await rpc(src.id, "eval", {
        code: `const p=[...kernel.p2p.byPub.values()][0];
          return p?{via:p._via,authed:p.authed,bridge:!!kernel.p2p._bridge}:null;`,
      });
      report.bridgeState = st;
      if (st && st.via === "bridge" && st.authed) return st;
      await new Promise((r) => setTimeout(r, 500));
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("bridge session not established");
}

const browser = await launchBrowser();
try {
  for (let n = 1; n <= 2; n++) {
    await bootAgent(browser, {
      seeds: [`bp-${n}-a`, `bp-${n}-b`, `bp-${n}-c`],
      traceid: `bp${n}@linetree`,
      opsAllowEval: true,
      pathTags: [
        [["book"], ["E:1:D:O:friend"]],
        [["contact"], ["E:1:D:O:friend"]],
      ],
      opsEval: BLOCK_RTC,
      delayMs: 800,
    });
  }
  const agents = await waitAgentsPred((a) => {
    const t = new Set(a.map((x) => x.meta?.traceid));
    return t.has("bp1@linetree") && t.has("bp2@linetree");
  }, 90000);
  const [src, sink] = peersByTid(agents, ["bp1@linetree", "bp2@linetree"]);
  await meshTag([src, sink]);
  await ensureBridgePair(src, sink);

  const refBefore = await rpc(src.id, "stats");
  const putA = await rpc(src.id, "putRand", { path: ["book", "bridge-a.bin"], bytes: PHASE_A_BYTES });
  const t0 = Date.now();
  await rpc(sink.id, "need", { path: ["book", "bridge-a.bin"] });
  let phaseAOk = false;
  while (Date.now() - t0 < 180000) {
    await agentReady(sink.id, 5000).catch(() => null);
    await agentReady(src.id, 5000).catch(() => null);
    const st = await rpc(sink.id, "blobStat", { hash: putA.hash });
    const backlog = await rpc(src.id, "eval", { code: "return kernel.p2p.bridgeBacklog();" });
    if (st.has && st.bytes === PHASE_A_BYTES) {
      let wallMs = Date.now() - t0;
      let backlog = await rpc(src.id, "eval", { code: "return kernel.p2p.bridgeBacklog();" });
      const drainT0 = Date.now();
      while (backlog > 0 && Date.now() - drainT0 < 120000) {
        await new Promise((r) => setTimeout(r, 500));
        backlog = await rpc(src.id, "eval", { code: "return kernel.p2p.bridgeBacklog();" });
      }
      wallMs = Date.now() - t0;
      const floorMs = (PHASE_A_BYTES / BRIDGE_BPS) * 1000;
      const refAfter = await rpc(src.id, "stats");
      report.phaseA = {
        wallMs, floorMs, backlogEnd: backlog,
        dRefused: (refAfter.refused || 0) - (refBefore.refused || 0),
      };
      phaseAOk = wallMs >= floorMs * 0.85 && report.phaseA.dRefused === 0 && backlog === 0;
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!phaseAOk) throw new Error("phase A failed: " + JSON.stringify(report.phaseA));

  await agentReady(src.id);
  await agentReady(sink.id);
  const putB = await rpc(src.id, "putRand", { path: ["book", "bridge-b.bin"], bytes: PHASE_B_BYTES });
  await rpc(sink.id, "need", { path: ["book", "bridge-b.bin"] });
  await new Promise((r) => setTimeout(r, 5000));
  await agentReady(src.id);
  await agentReady(sink.id);
  await rpc(src.id, "eval", { code: RESTORE_ENSURE });
  await rpc(sink.id, "eval", { code: RESTORE_ENSURE });
  const up = await rpc(src.id, "eval", { code: SIM_UPGRADE });
  report.viaAfterUpgrade = up?.via;
  report.authPreserved = !!up?.authed;
  if (up?.via !== "rtc" || !up?.authed) await ensureBridgePair(src, sink);
  await rpc(sink.id, "eval", {
    code: `await kernel.port.need(['book','bridge-b.bin']);
      const p=[...kernel.p2p.byPub.values()][0];
      if(p) await kernel.port._runVisit(p,null,0);
      return { blobsIn: kernel.port.stats.blobsIn };`,
  });

  let phaseB = false;
  const tb = Date.now();
  while (Date.now() - tb < 180000) {
    await agentReady(sink.id, 8000).catch(() => null);
    await agentReady(src.id, 8000).catch(() => null);
    const st = await rpc(sink.id, "blobStat", { hash: putB.hash });
    if (st.has && st.bytes === PHASE_B_BYTES) { phaseB = true; break; }
    await new Promise((r) => setTimeout(r, 400));
  }

  report.drops = report.phaseA?.dRefused || 0;
  report.ok = phaseAOk && up?.via === "rtc" && report.authPreserved && phaseB;
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
finish(report);
