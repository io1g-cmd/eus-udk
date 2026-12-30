#!/usr/bin/env node
/** Star fan-out: everyone publish → http stub → meet once → fans pull via HTTP tail. */
import {
  rpc, waitAgentsPred, fetchAgents, launchBrowser, bootAgent, peersByTid, waitAuthed, waitHas, finish,
} from "./_lib.mjs";

const FANS = Math.max(1, Math.min(8, +(process.env.FANS || 3)));
const BYTES = +(process.env.LAB_BYTES || 64 * 1024);
// Synthetic public hostname — .invalid TLD never resolves; Playwright intercepts all http traffic.
const HTTP_HOST = "http.lab.invalid";
const report = {
  ok: false, fans: FANS, stubGets: 0, delivered: 0, hashMatch: false, metaGossiped: false, urlIngest: 0,
  carryKindUsed: null,
};

const stubStore = new Map();
let stubGets = 0;
const pubPath = ["public", "clip.bin"];

const carryCfg = {
  defaultExpiryMs: 3600000,
  maxConcurrent: 3,
  lanes: [
    { kind: "rtc", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
    { kind: "station", on: true, upto: 0, timeoutMs: 60000, with: true, push: false, at: {} },
    { kind: "ipfs", on: true, upto: 67108864, timeoutMs: 30000, with: true, push: false, at: { gateway: "https://ipfs.io" } },
    {
      kind: "http", on: true, upto: 67108864, timeoutMs: 30000, with: false, push: true,
      at: { base: `https://${HTTP_HOST}/upload`, method: "PUT" },
    },
    { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
  ],
};

async function wireStubRoutes(ctx) {
  const hostPat = HTTP_HOST.replace(/\./g, "\\.");
  await ctx.route(new RegExp(`https://${hostPat}/fetch/.+`, "i"), async (route) => {
    const hash = decodeURIComponent(route.request().url().split("/fetch/")[1]);
    const body = stubStore.get(hash);
    stubGets++;
    if (body) await route.fulfill({ status: 200, body, headers: { "Content-Type": "application/octet-stream" } });
    else await route.fulfill({ status: 404 });
  });
  await ctx.route(new RegExp(`https://${hostPat}/upload`, "i"), async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const hash = route.request().headers()["x-content-hash"] || "";
    const body = route.request().postDataBuffer();
    if (hash && body) stubStore.set(hash, body);
    const url = `https://${HTTP_HOST}/fetch/${hash}`;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url }) });
  });
}

async function bootStar(browser, opts) {
  const r = await bootAgent(browser, opts);
  await wireStubRoutes((await browser.contexts()).slice(-1)[0]);
  return r;
}

const browser = await launchBrowser();
try {
  await bootStar(browser, {
    seeds: ["sf-a-a", "sf-a-b", "sf-a-c"],
    traceid: "sfA@linetree",
    opsAllowEval: true,
    pathTags: [[["public"], ["E:0:D:O:everyone"]], [["contact"], ["E:0:D:O:friend"]]],
    config: { carry: carryCfg },
    opsEval: `await kernel.trust.writePolicyDoc({ public: ['E:0:D:O:everyone'], contact: ['E:0:D:O:friend'] });
      return true;`,
  });
  const ctxA = (await browser.contexts()).slice(-1)[0];
  await bootStar(browser, {
    seeds: ["sf-b-a", "sf-b-b", "sf-b-c"],
    traceid: "sfB@linetree",
    opsAllowEval: true,
    pathTags: [[["public"], ["E:0:L:O:everyone"]], [["contact"], ["E:0:D:O:friend"]]],
    opsEval: `await kernel.trust.writePolicyDoc({ public: ['E:0:L:O:everyone'], contact: ['E:0:D:O:friend'] });
      return true;`,
  });

  const [A, B] = peersByTid(
    await waitAgentsPred((a) => {
      const t = new Set(a.map((x) => x.meta?.traceid));
      return t.has("sfA@linetree") && t.has("sfB@linetree");
    }, 90000),
    ["sfA@linetree", "sfB@linetree"],
  );
  await rpc(A.id, "tagPeer", { pub: B.pub, tag: "friend", traceid: B.traceid });
  await rpc(B.id, "tagPeer", { pub: A.pub, tag: "friend", traceid: A.traceid });
  await rpc(A.id, "setConfig", { carry: carryCfg });
  await waitAuthed([A.id, B.id], 1, 60000);

  const carryDiag = await rpc(A.id, "eval", {
    code: `const path=['public','clip.bin'];
      const pt=await kernel.trust.pathTagsFor(path);
      const gate=await LT.Carry.carryGate(kernel.trust,path,kernel.id.pubHex);
      return { gate, collapsed: pt?.collapsed?.tag, pushLane: (kernel.config.carry?.lanes || []).some((l) => l.push) };`,
  });
  report.carryDiag = carryDiag;
  if (carryDiag.gate !== "plaintext") throw new Error("carryGate not plaintext: " + JSON.stringify(carryDiag));

  const guardReject = await rpc(A.id, "eval", {
    code: `return {
      blocked127: LT.Carry.mayFetchUrl('https://127.0.0.1:9/x') === false,
      allowedHttp: LT.Carry.mayFetchUrl('https://${HTTP_HOST}/fetch/probe') === true,
    };`,
  });
  report.guardReject = guardReject;
  if (!guardReject.blocked127 || !guardReject.allowedHttp) {
    throw new Error("carry guard misconfigured: " + JSON.stringify(guardReject));
  }

  const put = await rpc(A.id, "putRand", { path: pubPath, bytes: BYTES });
  report.publishHash = put.hash;

  let metaCarry = false;
  for (let i = 0; i < 120; i++) {
    const claims = await rpc(A.id, "eval", {
      code: `const at=await kernel.ledger.at('public\\nclip.bin');
        const mine=at.filter(c=>c.pub===kernel.id.pubHex).sort((a,b)=>b.ts-a.ts)[0];
        const m=mine?.meta?await kernel.blobs.getJSON(mine.meta):null;
        return { hasCarry: !!(m?.carry?.length), carryHost: m?.carry?.[0]?.ref?.split('/')[2]||null, size: m?.size??null };`,
    });
    if (claims.hasCarry) { metaCarry = true; report.metaCarryHost = claims.carryHost; report.metaSize = claims.size; break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!metaCarry) throw new Error("A carry push never produced carry[] meta within 60s");
  if (report.metaSize !== BYTES) throw new Error("meta size must declare the payload length: " + report.metaSize);

  await rpc(B.id, "need", { path: pubPath });
  await rpc(B.id, "refreshJobs");
  let metaGossiped = false;
  for (let i = 0; i < 90; i++) {
    const st = await rpc(B.id, "eval", {
      code: `const at=await kernel.ledger.at('public\\nclip.bin');
        const c=at.find(x=>x.pub===(${JSON.stringify(A.pub)}));
        const metaLocal=c?.meta?await kernel.blobs.has(c.meta):false;
        return { claim: !!c, metaLocal, blobLocal: c?.hash?await kernel.blobs.has(c.hash):false,
          hash: c?.hash||null, meta: c?.meta||null };`,
    });
    if (st.claim && st.metaLocal) { metaGossiped = true; report.witnessMeta = st; break; }
    if (i % 5 === 4) await rpc(B.id, "eval", {
      code: `const p=${JSON.stringify(A.pub)}; const peer=kernel.p2p.byPub.get(p);
        if(peer) await kernel.port._runVisit(peer,null,0); return !!peer;`,
    });
    await new Promise((r) => setTimeout(r, 1000));
  }
  report.metaGossiped = metaGossiped;
  if (!metaGossiped) throw new Error("B failed to gossip meta without manual copy");

  await ctxA.close();
  await new Promise((r) => setTimeout(r, 2000));

  const fanIds = [];
  const fanTids = [...Array(FANS)].map((_, i) => `sfF${i + 1}@linetree`);
  for (let n = 1; n <= FANS; n++) {
    await bootStar(browser, {
      seeds: [`sf-f${n}-a`, `sf-f${n}-b`, `sf-f${n}-c`],
      traceid: `sfF${n}@linetree`,
      opsAllowEval: true,
      portStart: false,
      pathTags: [[["public"], ["E:0:L:O:everyone"]], [["contact"], ["E:0:D:O:friend"]]],
      opsEval: `await kernel.trust.writePolicyDoc({ public: ['E:0:L:O:everyone'], contact: ['E:0:D:O:friend'] });
        kernel.p2p.deny([${JSON.stringify(A.pub)}]);
        return true;`,
    });
    const fAgent = (await fetchAgents()).find((a) => a.meta?.traceid === `sfF${n}@linetree`);
    fanIds.push(fAgent.id);
    await rpc(fAgent.id, "portStart");
  }
  await waitAgentsPred((a) => {
    const tids = new Set(a.map((x) => x.meta?.traceid));
    return tids.has("sfB@linetree") && fanTids.every((t) => tids.has(t));
  }, 120000);
  const fans = peersByTid(await fetchAgents(), fanTids);
  for (const f of fans) {
    await rpc(f.id, "tagPeer", { pub: B.pub, tag: "friend", traceid: B.traceid });
    await rpc(B.id, "tagPeer", { pub: f.pub, tag: "friend", traceid: f.traceid });
  }
  const bMetaOnly = await rpc(B.id, "eval", {
    code: `const pub=${JSON.stringify(A.pub)};
      const at=await kernel.ledger.at('public\\nclip.bin');
      const c=at.find(x=>x.pub===pub);
      const h=c?.hash;
      const p='public\\nclip.bin';
      if(h && await kernel.blobs.has(h)) await kernel.blobs.del(h);
      kernel.port._needs.delete(p);
      if(h) kernel.port._needHashes.delete(h);
      for (const j of kernel.port._jobs.values()) {
        if (j.path === 'public' || j.path.startsWith('public\\n')) { j.canSup = false; j.autoBlob = false; }
      }
      return { metaOnly: !!(c?.meta && await kernel.blobs.has(c.meta)), blobLocal: h?await kernel.blobs.has(h):false };`,
  });
  if (!bMetaOnly.metaOnly || bMetaOnly.blobLocal) {
    throw new Error("B must hold meta-only before fan meet: " + JSON.stringify(bMetaOnly));
  }
  await waitAuthed([B.id, ...fanIds], 1, 90000);

  for (const f of fans) {
    let gossiped = false;
    for (let i = 0; i < 90; i++) {
      const gossip = await rpc(f.id, "eval", {
        code: `const at=await kernel.ledger.at('public\\nclip.bin');
          const c=at.find(x=>x.pub===(${JSON.stringify(A.pub)}));
          return { claim: !!c, metaLocal: c?.meta?await kernel.blobs.has(c.meta):false,
            blobLocal: c?.hash?await kernel.blobs.has(c.hash):false };`,
      });
      if (gossip.claim && gossip.metaLocal) { gossiped = true; break; }
      if (i % 5 === 4) await rpc(B.id, "eval", {
        code: `const p=${JSON.stringify(f.pub)}; const peer=kernel.p2p.byPub.get(p);
          if(peer) await kernel.port._runVisit(peer,null,0); return !!peer;`,
      });
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!gossiped) throw new Error(`fan ${f.traceid} missing claim/meta gossip`);
    await rpc(f.id, "denyDirect", { pubs: [B.pub] });
  }

  const bOutBefore = (await rpc(B.id, "stats")).blobsOut || 0;
  const getsBefore = stubGets;
  let delivered = 0;
  let hashMatch = true;
  for (const f of fans) {
    await rpc(B.id, "eval", {
      code: `const pub=${JSON.stringify(A.pub)};
        const at=await kernel.ledger.at('public\\nclip.bin');
        const c=at.find(x=>x.pub===pub);
        const h=c?.hash;
        if(h && await kernel.blobs.has(h)) await kernel.blobs.del(h);
        kernel.port._needs.delete('public\\nclip.bin');
        if(h) kernel.port._needHashes.delete(h);
        for (const j of kernel.port._jobs.values()) {
          if (j.path === 'public' || j.path.startsWith('public\\n')) { j.canSup = false; j.autoBlob = false; }
        }
        return { blobLocal: h?await kernel.blobs.has(h):false };`,
    });
    await rpc(f.id, "need", { path: pubPath });
    const got = await waitHas(f.id, pubPath, BYTES, 120000);
    if (got.ok) {
      delivered++;
      const h = await rpc(f.id, "eval", {
        code: `const at=await kernel.ledger.at('public\\nclip.bin');
          const c=at.find(x=>x.pub===(${JSON.stringify(A.pub)}));
          const blob=await kernel.blobs.get(c.hash);
          return { hash: c?.hash, bytes: blob?.length||0 };`,
      });
      if (h.hash !== put.hash) hashMatch = false;
      if (!report.carryKindUsed) {
        report.carryKindUsed = (await rpc(f.id, "eval", {
          code: `const c=(await kernel.ledger.at('public\\nclip.bin')).find(x=>x.pub===(${JSON.stringify(A.pub)}));
            return kernel.port._carryChosen.get(c?.hash)||null;`,
        })) || "http";
      }
    }
  }

  const bOutAfter = (await rpc(B.id, "stats")).blobsOut || 0;
  report.stubGets = stubGets - getsBefore;
  report.delivered = delivered;
  report.hashMatch = hashMatch && delivered === FANS;
  report.urlIngest = report.stubGets;
  report.p2pBlobBlocked = bOutAfter === bOutBefore;
  report.ok = metaGossiped && metaCarry
    && delivered === FANS && hashMatch
    && report.stubGets >= FANS
    && report.p2pBlobBlocked;
} catch (e) {
  report.error = String(e.message || e);
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
finish(report);
