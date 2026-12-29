// node test/outer-screen.mjs — the outer key's own screen in a real browser, against a node of our own.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { createServer } from "http"; import { readFileSync, existsSync, statSync } from "fs"; import { extname, join, dirname } from "path"; import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
let pass = 0, fail = 0, preset = null; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = createServer((q, r) => { const u = decodeURIComponent(q.url.split("?")[0]); if (u === "/eus-preset.json" && preset) { r.writeHead(200, { "content-type": "application/json" }); return r.end(JSON.stringify(preset)); } const p = join(root, u === "/" ? "index.html" : u); if (!p.startsWith(root) || !existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" }); r.end(readFileSync(p)); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const url = "http://127.0.0.1:" + srv.address().port + "/", b = await chromium.launch();
const inside = async (p) => { await p.waitForFunction(() => window.kernel && window.kernel.id && document.getElementById("gate").style.display === "none", null, { timeout: 60000 }); return p.evaluate(() => ({ pub: kernel.id.pubHex, tid: kernel.id.traceid, sig: kernel.config.signals })); };
const skip = async (p) => { for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !!window.kernel && document.getElementById("gate").style.display === "none").catch(() => false)) return; const c = p.locator(".lt-ui-mask button[data-a=cancel], .lt-ui-box button[data-a=cancel], #inj-skip").first(); if (await c.count() && await c.isVisible().catch(() => false)) await c.click().catch(() => {}); await p.waitForTimeout(250); } };

globalThis.window = globalThis; (0, eval)(readFileSync(join(root, "vendor/noble-secp256k1-keccak.js"), "utf8")); for (const f of ["core/util.js", "core/outer.js", "core/outer-net.js"]) (0, eval)(readFileSync(join(root, f), "utf8")); const O = globalThis.LT.Outer, ON = globalThis.LT.OuterNet;
const lc = (s) => String(s || "").toLowerCase();
function encodeAbiString(str) {
  const b = Buffer.from(str, "utf8");
  const padLen = Math.ceil(b.length / 32) * 32;
  return "0x" + (32n).toString(16).padStart(64, "0") + BigInt(b.length).toString(16).padStart(64, "0")
    + b.toString("hex").padEnd(padLen * 2, "0");
}
function encodeAbiUint(n) { return "0x" + BigInt(n).toString(16).padStart(64, "0"); }
function encodeAbiAddr(a) { return "0x" + a.replace(/^0x/i, "").toLowerCase().padStart(64, "0"); }
function encodeAbiBool(v) { return encodeAbiUint(v ? 1n : 0n); }
function encodeRevertString(msg) { return "0x08c379a0" + encodeAbiString(msg).slice(2); }

// ---- In-process HTTP mock EVM JSON-RPC node -------------------------------------------------
async function startMockEvm(opts = {}) {
  const state = {
    chainId: BigInt(opts.chainId || 31337),
    eip1559: opts.eip1559 !== false,
    blockNumber: 100n,
    balances: new Map(),      // addr -> bigint
    nonces: new Map(),        // addr -> bigint (confirmed)
    pendingNonces: new Map(), // addr -> bigint (pending)
    tokens: new Map(),        // addr -> { symbol, name, decimals, balances: Map, allowances: Map, rawMeta? }
    nfts: new Map(),          // addr -> { standard, name, owners: Map(id->addr), bal1155: Map(addr:id->bigint), opAll: Map(o:op->bool) }
    receipts: new Map(),      // hash -> receipt | null
    blocks: new Map(),        // blockNumber -> { hash, transactions: [] }
    logs: [],                 // raw log objects
    sentRaw: [],              // recorded raw txs + decoded sender/nonce
    revertTargets: new Map(), // addr -> { data?, message? }
    rpcRequests: [],
    mode: opts.mode || "normal", // normal | lieChain | badJson | badType | huge | slow
  };

  async function handleRpc(req) {
    state.rpcRequests.push({ method: req.method, params: req.params });
    const m = req.method, p = req.params || [];
    if (m === "eth_chainId") return "0x" + (state.mode === "lieChain" ? 999999n : state.chainId).toString(16);
    if (m === "eth_blockNumber") return "0x" + state.blockNumber.toString(16);
    if (m === "eth_gasPrice") return "0x" + (20000000000n).toString(16);
    if (m === "eth_maxPriorityFeePerGas") return "0x" + (1500000000n).toString(16);
    if (m === "eth_getBlockByNumber") {
      const tag = p[0];
      const num = tag === "latest" ? state.blockNumber : BigInt(tag);
      const custom = state.blocks.get(num.toString());
      const base = {
        number: "0x" + num.toString(16),
        hash: (custom && custom.hash) || ("0x" + num.toString(16).padStart(64, "a")),
        transactions: (custom && custom.transactions) || [],
      };
      if (state.eip1559) base.baseFeePerGas = "0x" + (10000000000n).toString(16);
      return base;
    }
    if (m === "eth_getBalance") {
      const bal = state.balances.get(lc(p[0])) || 0n;
      return "0x" + bal.toString(16);
    }
    if (m === "eth_getTransactionCount") {
      const a = lc(p[0]), tag = p[1] || "latest";
      const n = tag === "pending"
        ? (state.pendingNonces.has(a) ? state.pendingNonces.get(a) : (state.nonces.get(a) || 0n))
        : (state.nonces.get(a) || 0n);
      return "0x" + n.toString(16);
    }
    if (m === "eth_estimateGas") {
      const tx = p[0] || {};
      return tx.data && tx.data !== "0x" ? "0x" + (65000n).toString(16) : "0x" + (21000n).toString(16);
    }
    if (m === "eth_call") {
      const tx = p[0] || {}, to = lc(tx.to), data = lc(tx.data || "0x");
      if (state.revertTargets.has(to)) {
        const rv = state.revertTargets.get(to);
        const err = new Error(rv.message || "execution reverted");
        err.code = 3;
        err.data = rv.data || encodeRevertString(rv.message || "reverted");
        throw err;
      }
      const sel = data.slice(0, 10);
      const tok = state.tokens.get(to);
      if (tok) {
        if (sel === ON.selectorOf("symbol()")) return tok.rawMeta && tok.rawMeta.symbol ? tok.rawMeta.symbol : encodeAbiString(tok.symbol);
        if (sel === ON.selectorOf("name()")) return tok.rawMeta && tok.rawMeta.name ? tok.rawMeta.name : encodeAbiString(tok.name);
        if (sel === ON.selectorOf("decimals()")) return encodeAbiUint(tok.decimals);
        if (sel === ON.selectorOf("balanceOf(address)")) {
          const [who] = ON.abiDecode(["address"], "0x" + data.slice(10));
          return encodeAbiUint(tok.balances.get(lc(who)) || 0n);
        }
        if (sel === ON.selectorOf("allowance(address,address)")) {
          const [owner, sp] = ON.abiDecode(["address", "address"], "0x" + data.slice(10));
          return encodeAbiUint(tok.allowances.get(lc(owner) + ":" + lc(sp)) || 0n);
        }
        if (sel === "0xa9059cbb" || sel === "0x095ea7b3") return encodeAbiBool(true);
      }
      const nft = state.nfts.get(to);
      if (nft) {
        if (sel === ON.selectorOf("name()")) return encodeAbiString(nft.name || "NFT");
        if (sel === ON.selectorOf("ownerOf(uint256)")) {
          const [tid] = ON.abiDecode(["uint256"], "0x" + data.slice(10));
          const own = nft.owners.get(tid.toString());
          if (!own) { const err = new Error("nonexistent"); err.code = 3; err.data = encodeRevertString("ERC721: invalid token ID"); throw err; }
          return encodeAbiAddr(own);
        }
        if (sel === ON.selectorOf("balanceOf(address,uint256)")) {
          const [who, tid] = ON.abiDecode(["address", "uint256"], "0x" + data.slice(10));
          return encodeAbiUint(nft.bal1155.get(lc(who) + ":" + tid.toString()) || 0n);
        }
        if (sel === ON.selectorOf("isApprovedForAll(address,address)")) {
          const [owner, op] = ON.abiDecode(["address", "address"], "0x" + data.slice(10));
          return encodeAbiBool(!!nft.opAll.get(lc(owner) + ":" + lc(op)));
        }
        return "0x";
      }
      return "0x";
    }
    if (m === "eth_sendRawTransaction") {
      const raw = String(p[0] || "");
      const rec = raw.startsWith("0x02") ? await O.recoverEip1559Tx(raw) : await O.recoverLegacyTx(raw);
      if (rec.chainId !== state.chainId) { const e = new Error("wrong chainId"); e.code = -32000; throw e; }
      const from = lc(rec.from);
      const curPend = state.pendingNonces.has(from) ? state.pendingNonces.get(from) : (state.nonces.get(from) || 0n);
      if (rec.nonce >= curPend) state.pendingNonces.set(from, rec.nonce + 1n);
      state.sentRaw.push(rec);
      // Apply ERC-20 approve / ERC-721 setApprovalForAll side effects for live allowance checks
      const to = lc(rec.to), d = lc(rec.data);
      const tok = state.tokens.get(to);
      if (tok && d.startsWith("0x095ea7b3")) {
        const [sp, amt] = ON.abiDecode(["address", "uint256"], "0x" + d.slice(10));
        tok.allowances.set(from + ":" + lc(sp), amt);
      }
      const nft = state.nfts.get(to);
      if (nft && d.startsWith("0xa22cb465")) {
        const [op, okv] = ON.abiDecode(["address", "bool"], "0x" + d.slice(10));
        nft.opAll.set(from + ":" + lc(op), !!okv);
      }
      return rec.hash;
    }
    if (m === "eth_getTransactionReceipt") {
      const h = lc(p[0]);
      return state.receipts.has(h) ? state.receipts.get(h) : null;
    }
    if (m === "eth_getLogs") {
      const flt = p[0] || {};
      const fromB = flt.fromBlock ? BigInt(flt.fromBlock) : 0n;
      const toB = flt.toBlock ? BigInt(flt.toBlock) : state.blockNumber;
      const topics = Array.isArray(flt.topics) ? flt.topics : [];
      return state.logs.filter((lg) => {
        const bn = BigInt(lg.blockNumber);
        if (bn < fromB || bn > toB) return false;
        for (let i = 0; i < topics.length; i++) {
          if (topics[i] != null && lc(lg.topics[i]) !== lc(topics[i])) return false;
        }
        return true;
      });
    }
    throw new Error("Mock unsupported method: " + m);
  }

  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }); return res.end(); }
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      if (state.mode === "slow") { await new Promise((r) => setTimeout(r, 800)); }
      if (state.mode === "badJson") { res.writeHead(200); res.end("not json at all"); return; }
      if (state.mode === "huge") {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end('{"jsonrpc":"2.0","id":1,"result":"0x' + "aa".repeat(40000) + '"}');
        return;
      }
      let parsed;
      try { parsed = JSON.parse(body); } catch { res.writeHead(400); res.end("{}"); return; }
      if (state.mode === "badType" && parsed.method !== "eth_chainId") {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: 12345 }));
        return;
      }
      try {
        const result = await handleRpc(parsed);
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result }));
      } catch (e) {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, error: { code: e.code || -32000, message: e.message, data: e.data } }));
      }
    });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((r) => { if (server.closeAllConnections) server.closeAllConnections(); server.close(r); }),
  };
}


try {
  const evm = await startMockEvm({ chainId: 31337 }); const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: process.env.L || "en-US" }), p = await c.newPage(), errs = [], out = []; p.on("pageerror", (e) => /regular expression flags/.test(e.message) || errs.push(e.message)); p.on("request", (r) => { if (!r.url().startsWith(url) && !/^(data|blob|about)/.test(r.url())) out.push(r.url()); }); await p.goto(url); await p.click("#g-once"); await skip(p); await inside(p);
  const frame = async (sel) => { for (let i = 0; i < 60; i++) { for (const f of p.frames()) if (await f.locator(sel).first().isVisible().catch(() => false)) return f; await p.waitForTimeout(200); } throw new Error("no " + sel); };
  const yes = async () => { for (let i = 0; i < 25; i++) { const d = p.locator(".lt-ui-box [data-a=ok], .lt-ui-box [data-a=yes]").first(); if (await d.isVisible().catch(() => false)) { const t = await p.locator(".lt-ui-box").first().innerText(); await d.click(); return t; } await p.waitForTimeout(150); } return ""; };
  const cs = await frame("[data-tab=me]"); await cs.locator("[data-tab=me]").click(); await cs.locator("[data-r=outer]").click(); await p.waitForTimeout(500); if (await p.locator(".lt-ui-box [data-a=ok], .lt-ui-box [data-a=yes]").count()) await yes(); await cs.waitForSelector("[data-mk]"); await p.screenshot({ path: process.env.TEMP + "/os-0.png" });
  ok(await cs.locator("[data-mk]").count() === 2, "two kinds of key, side by side"); const w = await cs.locator("[data-mk]").evaluateAll((x) => x.map((e) => getComputedStyle(e).backgroundColor)); ok(w[0] === w[1], "neither is put forward");
  await cs.locator("[data-mk=carry]").click(); for (let i = 0; i < 8 && !(await cs.locator("[data-send]").count()); i++) await yes(); await cs.waitForSelector("[data-send]"); ok(!out.filter((u) => !/euss|stun|wss?:/.test(u)).length, "with no network on, nothing outside is asked (" + out.slice(0, 2).join() + ")"); ok(await cs.locator("[data-send]").isDisabled(), "and nothing can be sent");
  await cs.locator(".ou .hd [data-n]").click(); await cs.locator("[name=u]").fill(evm.url); await cs.locator("[name=n]").fill("Home chain"); await cs.locator("[name=c]").fill(String(Number(evm.state.chainId || 31337))); await cs.locator("[name=s]").fill("ETH"); await cs.locator(".cs-sheet form button").click(); for (let i = 0; i < 3; i++) { await p.waitForTimeout(500); if (await p.locator(".lt-ui-box [data-a=ok], .lt-ui-box [data-a=yes]").count()) await yes(); }
  await cs.waitForFunction(() => /ETH/.test((document.querySelector("[data-bal]") || {}).textContent || ""), null, { timeout: 10000 }); ok(true, "my own server: balance " + await cs.locator("[data-bal]").innerText()); await p.waitForTimeout(400); await p.screenshot({ path: process.env.TEMP + "/os-1.png" });
  const addr = await p.evaluate(async () => (await kernel.call("outer.view")).carry.address); if (evm.state.balances && evm.state.balances.set) evm.state.balances.set(lc(addr), 5n * 10n ** 18n);
  await cs.locator("[data-send]").click(); await cs.locator("[name=to]").fill("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"); await cs.locator("[name=am]").fill("1.25"); await cs.waitForFunction(() => (document.querySelector("[data-w]") || {}).textContent, null, { timeout: 5000 }).catch(() => {}); ok(/First time|首次/.test(await cs.locator("[data-w]").innerText()), "a new address is said to be new"); await p.screenshot({ path: process.env.TEMP + "/os-2.png" });
  await cs.locator(".cs-sheet form button").click(); await p.waitForTimeout(900); await p.screenshot({ path: process.env.TEMP + "/os-3.png" }); const said = await yes(); ok(/1\.25/.test(said) && /79C8/i.test(said), "the system asks with the facts: " + said.replace(/\s+/g, " ").slice(0, 160)); await cs.waitForFunction(() => /1\.25/.test((document.querySelector("[data-hi]") || {}).textContent || ""), null, { timeout: 12000 }); ok(true, "it is in my own records"); await p.waitForTimeout(600); await p.screenshot({ path: process.env.TEMP + "/os-4.png" });
  const tricked = p.evaluate(() => kernel.call("outer.callContract", { net: "net-31337", kind: "carry", to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", valueWei: "2000000000000000000", recipientAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", decoded: { kind: "native", formatted: "0.01 ETH" } }).catch((e) => String(e.message))); const box = await yes(); await tricked; ok(/79C8/.test(box) && /2 ETH/.test(box) && !/93BC|0\.01 ETH/.test(box), "a caller cannot describe its own request: " + box.replace(/\s+/g, " ").slice(0, 120));
  ok(!errs.length, "no page errors " + errs.join(" | ")); await evm.close();
} catch (e) { fail++; console.log("FAIL " + e.message.slice(0, 600)); for (const q of b.contexts().flatMap((x) => x.pages())) { await q.screenshot({ path: process.env.TEMP + "/os-x.png" }).catch(() => {}); for (const f of q.frames()) console.log("BODY", (await f.locator("body").innerText({ timeout: 800 }).catch(() => "")).slice(-260).replace(/\s+/g, " ")); } }
await b.close(); srv.close(); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
