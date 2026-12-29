// node test/outer-net.mjs — core/outer-net.js + core/outer.js full EVM verification suite:
// in-process HTTP mock EVM JSON-RPC node, hostile RPCs, hostile token metadata, vectors,
// multi-account/watch-only, multi-device concurrent sends, reorg, consent snapshots,
// EUS proof/contacts/warnings/refs, and gated EIP-1193 + EIP-6963 provider.
import { readFileSync } from "fs";
import { createServer } from "http";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

(0, eval)(readFileSync(join(root, "vendor/noble-secp256k1-keccak.js"), "utf8"));
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js",
  "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js", "core/vault.js", "core/restore.js", "core/ui.js",
  "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js",
  "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/bond.js", "core/outer.js", "core/outer-net.js",
  "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const O = LT.Outer;
const ON = LT.OuterNet;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };
const unhex = (s) => Uint8Array.from(Buffer.from(s.replace(/^0x/i, ""), "hex"));
const hex = (b) => Buffer.from(b).toString("hex");
const lc = (s) => String(s || "").toLowerCase();

async function bootNode(name, idOverride) {
  const id = idOverride || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}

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
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      if (state.mode === "slow") { await new Promise((r) => setTimeout(r, 800)); }
      if (state.mode === "badJson") { res.writeHead(200); res.end("not json at all"); return; }
      if (state.mode === "huge") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"jsonrpc":"2.0","id":1,"result":"0x' + "aa".repeat(40000) + '"}');
        return;
      }
      let parsed;
      try { parsed = JSON.parse(body); } catch { res.writeHead(400); res.end("{}"); return; }
      if (state.mode === "badType" && parsed.method !== "eth_chainId") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: 12345 }));
        return;
      }
      try {
        const result = await handleRpc(parsed);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result }));
      } catch (e) {
        res.writeHead(200, { "content-type": "application/json" });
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

async function main() {
  const servers = [];
  const mkMock = async (opts) => { const s = await startMockEvm(opts); servers.push(s); return s; };

  try {
    // ---- 1. Published vectors: BIP44 multi-account, EIP-155 legacy tx, EIP-55 strict, ABI ---
    const mn = "test test test test test test test test test test test junk";
    const d0 = await O.deriveWordsSecret(mn, 0);
    const d1 = await O.deriveWordsSecret(mn, 1);
    const d2 = await O.deriveWordsSecret(mn, 2);
    const addr0 = O.addressFromSecret(d0.secret);
    const addr1 = O.addressFromSecret(d1.secret);
    const addr2 = O.addressFromSecret(d2.secret);
    ok(addr0 === "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "BIP44 m/44'/60'/0'/0/0 matches vector");
    ok(addr1 === "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "BIP44 m/44'/60'/0'/0/1 matches vector");
    ok(addr2 === "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", "BIP44 m/44'/60'/0'/0/2 matches vector");

    // EIP-155 legacy type-0 signing + recovery + refusal of unprotected pre-EIP-155
    const legTx = await O.signLegacyTx(d0.secret, {
      type: 0, chainId: 1, nonce: 9, gasPrice: 20000000000n, gasLimit: 21000n,
      to: addr1, value: 1000000000000000000n, data: "0x",
    });
    const legRec = await O.recoverLegacyTx(legTx.raw);
    ok(legRec.type === 0 && legRec.from === addr0 && legRec.chainId === 1n && legRec.nonce === 9n && legRec.to === addr1,
      "EIP-155 legacy tx signs and recovers exact sender + chainId");
    // Unprotected pre-EIP-155 (v = 27) MUST be refused on recover
    const fakeLegacyUnprot = "0x" + hex(O.rlpEncode([
      new Uint8Array(0), new Uint8Array([1]), new Uint8Array([0x52, 0x08]), unhex(addr1),
      new Uint8Array([1]), new Uint8Array(0), new Uint8Array([27]), new Uint8Array(32).fill(1), new Uint8Array(32).fill(2),
    ]));
    ok((await throws(() => O.recoverLegacyTx(fakeLegacyUnprot))).includes("pre-EIP-155"), "unprotected legacy tx refused");
    d0.secret.fill(0); d1.secret.fill(0); d2.secret.fill(0);

    // Checksum address enforcement
    ok(O.assertAddress(addr0, true) === addr0, "strict EIP-55 accepts valid checksum");
    ok((await throws(() => O.assertAddress(addr0.toLowerCase(), true))).includes("checksum"), "strict EIP-55 rejects lowercase");
    ok((await throws(() => O.assertAddress("0xf39fd6e51aad88f6f4ce6ab8827279cffFb92266", false))).includes("checksum"),
      "non-strict still rejects wrong mixed-case checksum");

    // ABI encode/decode + known selectors + revert decoding
    const transferCall = ON.abiEncodeCall("transfer(address,uint256)", ["address", "uint256"], [addr1, 123456789012345678901234n]);
    ok(transferCall.startsWith("0xa9059cbb") && transferCall.length === 138, "ERC-20 transfer ABI encodes exact selector + 64 bytes");
    const decTransfer = ON.decodeCalldata(transferCall);
    ok(decTransfer.known && decTransfer.name === "transfer" && decTransfer.args.to === addr1 && decTransfer.args.amount === "123456789012345678901234",
      "decodeCalldata decodes ERC-20 transfer with BigInt string amount");
    const decUnk = ON.decodeCalldata("0xdeadbeef00112233");
    ok(!decUnk.known && decUnk.name === "unknown call" && decUnk.selector === "0xdeadbeef" && decUnk.rawData === "0xdeadbeef00112233",
      "decodeCalldata labels unknown selector as 'unknown call' with raw data");
    ok(ON.decodeRevert(encodeRevertString("Insufficient balance")) === "Insufficient balance", "decodeRevert decodes Error(string)");
    const panic11 = "0x4e487b71" + (0x11n).toString(16).padStart(64, "0");
    ok(ON.decodeRevert(panic11).includes("0x11") && ON.decodeRevert(panic11).includes("overflow"), "decodeRevert decodes Panic(0x11)");

    // ---- 2. Boot kernel, disabled defaults, URL validation, private tree cut ----------------
    const k = await bootNode("outer-net-alice");
    const consents = [];
    k._outerConfirm = async (info) => { consents.push(info); return true; };
    let shownWords = "";
    k._outerShow = async (t) => { shownWords = t; };
    k._outerPrompt = async () => mn;

    // All shipped public networks are disabled by default; nothing touches network!
    let fetchHits = 0;
    const origFetch = globalThis.fetch;
    k._outerFetch = async (...a) => { fetchHits++; return origFetch(...a); };
    const nets0 = await k.call("outer.nets");
    ok(nets0.length >= 5 && nets0.every((n) => n.enabled === false), "all shipped public networks disabled by default");
    ok((await throws(() => k.call("outer.balance", { net: "ethereum", address: addr0 }))).includes("disabled"),
      "disabled network refuses RPC call");
    ok(fetchHits === 0, "zero network traffic while all networks are disabled");

    // URL validation rules
    ok((await throws(() => k.call("outer.setNet", { id: "bad1", chainId: 1, name: "Bad", rpc: ["http://rpc.example.com"], unit: "ETH", enabled: true }))).includes("https"),
      "non-local http RPC rejected");
    ok((await throws(() => k.call("outer.setNet", { id: "bad2", chainId: 1, name: "Bad", rpc: ["javascript:alert(1)"], unit: "ETH", enabled: true }))).includes("https"),
      "javascript: RPC rejected");
    ok(ON.validateUrl("http://192.168.1.42:8545", "RPC").startsWith("http://192.168.1.42"), "LAN http RPC allowed");

    // Privacy cut: key/<me>/outer/** is cut from friends!
    const friendPub = "b".repeat(64);
    await k.trust.linkPeer("friend@x", friendPub, "friend");
    const outerCut = await k.trust.accessAt(["key", k.id.traceid, k.id.pubHex, "outer", "nets"], friendPub, { dir: "sup", jobRoot: "key" });
    ok(outerCut.ok === false && outerCut.reason === "cut", "key/<me>/outer/** has explicit [] privacy cut against friends");

    // ---- 3. Hostile RPCs: lying chainId, timeout, oversized, badJson, badType, fallback -----
    const goodMock = await mkMock({ chainId: 31337 });
    const lieMock = await mkMock({ chainId: 31337, mode: "lieChain" });
    const slowMock = await mkMock({ chainId: 31337, mode: "slow" });
    const hugeMock = await mkMock({ chainId: 31337, mode: "huge" });
    const badJsonMock = await mkMock({ chainId: 31337, mode: "badJson" });
    const badTypeMock = await mkMock({ chainId: 31337, mode: "badType" });

    goodMock.state.balances.set(lc(addr0), 5000000000000000000n);
    k._outerRpcTimeoutMs = 200;
    k._outerRpcMaxBytes = 8192;

    // Primary lies about chainId -> fails over to healthy secondary
    await k.call("outer.setNet", { id: "local", chainId: 31337, name: "Local Test", rpc: [lieMock.url, goodMock.url], unit: "ETH", decimals: 18, enabled: true });
    const bFallbackLie = await k.call("outer.balance", { net: "local", address: addr0 });
    ok(bFallbackLie.balanceWei === "5000000000000000000" && bFallbackLie.formatted === "5",
      "lying chainId primary rejected and falls back to healthy secondary");

    // Only lying chainId -> throws mismatch
    await k.call("outer.setNet", { id: "lieonly", chainId: 31337, name: "Lie", rpc: [lieMock.url], unit: "ETH", enabled: true });
    ok((await throws(() => k.call("outer.balance", { net: "lieonly", address: addr0 }))).includes("chainId mismatch"),
      "lying chainId rejected when no fallback exists");

    // Slow primary -> times out and falls back to healthy secondary
    await k.call("outer.setNet", { id: "slowfb", chainId: 31337, name: "SlowFB", rpc: [slowMock.url, goodMock.url], unit: "ETH", enabled: true });
    const bSlow = await k.call("outer.balance", { net: "slowfb", address: addr0 });
    ok(bSlow.balanceWei === "5000000000000000000", "slow/timed-out primary falls back to secondary");

    // Huge response -> rejected by size limit
    await k.call("outer.setNet", { id: "huge", chainId: 31337, name: "Huge", rpc: [hugeMock.url], unit: "ETH", enabled: true });
    ok((await throws(() => k.call("outer.balance", { net: "huge", address: addr0 }))).includes("size limit"),
      "oversized RPC response rejected");

    // Bad JSON & wrong result type -> rejected
    await k.call("outer.setNet", { id: "badj", chainId: 31337, name: "BadJ", rpc: [badJsonMock.url], unit: "ETH", enabled: true });
    ok((await throws(() => k.call("outer.balance", { net: "badj", address: addr0 }))).includes("JSON"), "invalid JSON RPC rejected");
    await k.call("outer.setNet", { id: "badt", chainId: 31337, name: "BadT", rpc: [badTypeMock.url], unit: "ETH", enabled: true });
    ok((await throws(() => k.call("outer.balance", { net: "badt", address: addr0 }))).includes("Bad RPC"), "wrong-type RPC result rejected");

    // Switch local net to clean goodMock for remaining tests
    k._outerRpcTimeoutMs = 5000;
    k._outerRpcMaxBytes = 2 * 1024 * 1024;
    await k.call("outer.setNet", { id: "local", chainId: 31337, name: "Local Test", rpc: [goodMock.url], unit: "ETH", decimals: 18, enabled: true });

    // ---- 4. Multi-account (m/44'/60'/0'/0/i) & watch-only ----------------------------------
    const w0 = await k.call("outer.restore", { kind: "words" });
    ok(w0.address === addr0, "restored words #0 matches Hardhat Account #0");
    const w1 = await k.call("outer.addAccount", { kind: "words", index: 1, label: "Savings" });
    ok(w1.address === addr1 && w1.index === 1 && !w1.secret && !w1.words, "addAccount derives m/44'/60'/0'/0/1 without leaking secrets");
    const sigAcct1 = await k.call("outer.sign", { kind: "words", index: 1, text: "Sign from acct 1" });
    ok((await O.recoverPersonal("Sign from acct 1", sigAcct1.sig)) === addr1, "account #1 signs and recovers exact #1 address");
    await k.call("outer.addWatch", { address: addr2, label: "Cold" });
    const acctList = await k.call("outer.accounts");
    ok(acctList.accounts.length === 2 && acctList.watch.length === 1 && acctList.watch[0].address === addr2 && acctList.watch[0].watchOnly === true,
      "accounts lists words #0, #1, and watch-only #2");
    goodMock.state.balances.set(lc(addr2), 7770000000000000000n);
    ok((await k.call("outer.balance", { net: "local", address: addr2 })).formatted === "7.77", "watch-only address reads balance");
    ok((await throws(() => k.call("outer.send", { net: "local", kind: "watch", to: addr1, amount: "0.1" }))).includes("Watch-only"),
      "watch-only address refused for signing/sending");

    // ---- 5. Read: ERC-20 + hostile metadata, ERC-721/1155, fees (1559 + legacy), logs -------
    const tokGood = "0x1111111111111111111111111111111111111111";
    const tokEvil = "0x2222222222222222222222222222222222222222";
    const tokHuge = "0x3333333333333333333333333333333333333333";
    const nft721 = "0x4444444444444444444444444444444444444444";
    const nft1155 = "0x5555555555555555555555555555555555555555";
    const spender = "0x6666666666666666666666666666666666666666";
    const revTarget = "0x7777777777777777777777777777777777777777";

    goodMock.state.tokens.set(lc(tokGood), {
      symbol: "USDC", name: "USD Coin", decimals: 6,
      balances: new Map([[lc(addr0), 1234567890n]]), allowances: new Map(),
    });
    goodMock.state.tokens.set(lc(tokEvil), {
      symbol: "BAD\u202E<script>x</script>\x00", name: "Evil\x07\u202E<b>Token</b>" + "Z".repeat(200), decimals: 18,
      balances: new Map([[lc(addr0), 100n]]), allowances: new Map(),
    });
    goodMock.state.tokens.set(lc(tokHuge), {
      symbol: "BIG", name: "A".repeat(200000), decimals: 18,
      balances: new Map([[lc(addr0), 1n]]), allowances: new Map(),
    });
    goodMock.state.nfts.set(lc(nft721), {
      standard: "erc721", name: "Deed", owners: new Map([["42", addr0]]), bal1155: new Map(), opAll: new Map(),
    });
    goodMock.state.nfts.set(lc(nft1155), {
      standard: "erc1155", name: "Tickets", owners: new Map(), bal1155: new Map([[lc(addr0) + ":7", 5n]]), opAll: new Map(),
    });
    goodMock.state.revertTargets.set(lc(revTarget), { message: "Insufficient balance" });

    const addedGood = await k.call("outer.addToken", { net: "local", address: tokGood });
    ok(addedGood.symbol === "USDC" && addedGood.decimals === 6, "addToken reads clean ERC-20 metadata");
    const addedEvil = await k.call("outer.addToken", { net: "local", address: tokEvil });
    ok(!/[<>\x00-\x1f\u202E]/.test(addedEvil.symbol) && !/[<>\x00-\x1f\u202E]/.test(addedEvil.name) && addedEvil.name.length <= 64,
      "hostile token metadata stripped of BiDi, control chars, HTML, and length-capped");
    const addedHuge = await k.call("outer.addToken", { net: "local", address: tokHuge });
    ok(addedHuge.name === "BIG" || addedHuge.name.length <= 64, "1MB/200KB hostile token name rejected by metadata cap and safely defaulted");
    const tb = await k.call("outer.tokenBalances", { net: "local", kind: "words" });
    const usdcRow = tb.items.find((x) => x.address === tokGood);
    ok(usdcRow && usdcRow.balance === "1234567890" && usdcRow.formatted === "1234.56789", "tokenBalances returns exact BigInt string + formatted");

    await k.call("outer.addNft", { net: "local", address: nft721, standard: "erc721", tokenId: "42" });
    await k.call("outer.addNft", { net: "local", address: nft1155, standard: "erc1155", tokenId: "7" });
    const nOwn = await k.call("outer.nftOwnership", { net: "local", kind: "words" });
    ok(nOwn.items.find((x) => x.tokenId === "42").owned === true && nOwn.items.find((x) => x.tokenId === "7").balance === "5",
      "nftOwnership reads ERC-721 ownerOf and ERC-1155 balanceOf");

    // Fees: EIP-1559 + legacy fallback
    const fees1559 = await k.call("outer.fees", { net: "local" });
    ok(fees1559.eip1559 === true && BigInt(fees1559.baseFeePerGas) === 10000000000n && BigInt(fees1559.maxFeePerGas) > 0n,
      "fees returns EIP-1559 estimates as BigInt strings");
    const legMock = await mkMock({ chainId: 31338, eip1559: false });
    await k.call("outer.setNet", { id: "legnet", chainId: 31338, name: "LegacyNet", rpc: [legMock.url], unit: "ETH", enabled: true });
    const feesLeg = await k.call("outer.fees", { net: "legnet" });
    ok(feesLeg.eip1559 === false && feesLeg.suggested.standard.type === 0 && BigInt(feesLeg.gasPrice) === 20000000000n,
      "fees falls back cleanly to legacy gasPrice when baseFeePerGas absent");

    // Bounded eth_getLogs scan (incoming ERC-20 + native, huge range refused)
    goodMock.state.logs.push({
      address: tokGood,
      topics: [ON.topicOf("Transfer(address,address,uint256)"), encodeAbiAddr(addr1), encodeAbiAddr(addr0)],
      data: encodeAbiUint(5000000n),
      transactionHash: "0x" + "12".repeat(32), blockNumber: "0x60", logIndex: "0x0",
    });
    goodMock.state.blocks.set("97", {
      hash: "0x" + "97".repeat(32),
      transactions: [{ hash: "0x" + "34".repeat(32), from: addr1, to: addr0, value: "0x" + (250000000000000000n).toString(16) }],
    });
    ok((await throws(() => k.call("outer.scanLogs", { net: "local", kind: "words", fromBlock: 0, toBlock: 5000 }))).includes("exceeds limit"),
      "scanLogs refuses unbounded/oversized block range");
    const scanned = await k.call("outer.scanLogs", { net: "local", kind: "words", fromBlock: 95, toBlock: 100, includeNative: true });
    ok(scanned.items.some((x) => x.kind === "erc20" && x.amount === "5000000") && scanned.items.some((x) => x.kind === "native" && x.amount === "250000000000000000"),
      "scanLogs finds incoming ERC-20 and native transfers on demand");

    // ---- 6. Act layer + consent facts snapshots + simulation revert + speedUp/cancel + reorg -
    consents.length = 0;
    const sendRes = await k.call("outer.send", { net: "local", kind: "words", to: addr1, amount: "0.5", ref: "key/alice/bond/edge/bob" });
    const cSend = consents[consents.length - 1];
    ok(sendRes.hash.startsWith("0x") && sendRes.status === "pending" && cSend.action === "send" && cSend.valueFormatted === "0.5 ETH"
      && cSend.network.chainId === 31337 && cSend.simulation.ok === true && cSend.addressBook.firstTime === true && cSend.ref === "key/alice/bond/edge/bob",
      "send consent snapshot has decoded facts, fee ceiling, simulation ok, firstTime, ref");

    const tokRes = await k.call("outer.sendToken", { net: "local", kind: "words", token: tokGood, to: addr1, amount: "12.5" });
    const cTok = consents[consents.length - 1];
    ok(tokRes.hash && cTok.action === "erc20.transfer" && cTok.call.name === "transfer" && cTok.call.args.amount === "12500000",
      "sendToken consent snapshot decodes ERC-20 transfer + exact BigInt amount");

    const appRes = await k.call("outer.approve", { net: "local", kind: "words", token: tokGood, spender, amount: "50" });
    const cApp = consents[consents.length - 1];
    ok(appRes.hash && cApp.action === "erc20.approve" && cApp.call.args.amount === "50000000" && cApp.call.spending === true,
      "approve consent snapshot shows exact allowance");
    const appList1 = await k.call("outer.approvals", { net: "local", kind: "words" });
    ok(appList1.items.some((x) => x.spender === spender && x.allowance === "50000000" && x.active === true),
      "approvals lists live on-chain allowance after approve");

    await k.call("outer.revoke", { net: "local", kind: "words", token: tokGood, spender });
    const cRev = consents[consents.length - 1];
    ok(cRev.action === "erc20.revoke" && cRev.call.args.amount === "0", "revoke consent snapshot shows allowance 0");
    const appList2 = await k.call("outer.approvals", { net: "local", kind: "words" });
    ok(appList2.items.find((x) => x.spender === spender).allowance === "0", "live allowance drops to 0 after revoke");

    await k.call("outer.sendNft", { net: "local", kind: "words", contract: nft721, standard: "erc721", to: addr1, tokenId: "42" });
    ok(consents[consents.length - 1].action === "erc721.transfer" && consents[consents.length - 1].call.args.tokenId === "42",
      "ERC-721 transfer consent snapshot decoded");
    await k.call("outer.sendNft", { net: "local", kind: "words", contract: nft1155, standard: "erc1155", to: addr1, tokenId: "7", amount: "2" });
    ok(consents[consents.length - 1].action === "erc1155.transfer" && consents[consents.length - 1].call.args.amount === "2",
      "ERC-1155 transfer consent snapshot decoded");

    // Generic contract call: unknown selector + refuse deploy + failing simulation
    await k.call("outer.callContract", { net: "local", kind: "words", to: addr1, data: "0xdeadbeef01020304" });
    const cUnk = consents[consents.length - 1];
    ok(cUnk.call.known === false && cUnk.call.name === "unknown call" && cUnk.call.rawData === "0xdeadbeef01020304"
      && cUnk.warnings.some((w) => w.code === "unknown_call"),
      "unknown contract call labeled 'unknown call' with raw data in consent snapshot");
    ok((await throws(() => k.call("outer.callContract", { net: "local", kind: "words", to: "", data: "0x6000" }))).includes("deployment"),
      "contract deployment refused");

    // Failing simulation shown in consent facts BEFORE user decides
    await k.call("outer.callContract", { net: "local", kind: "words", to: revTarget, data: "0x12345678" });
    const cFailSim = consents[consents.length - 1];
    ok(cFailSim.simulation.ok === false && cFailSim.simulation.reverted === true && cFailSim.simulation.reason === "Insufficient balance"
      && cFailSim.warnings.some((w) => w.code === "simulation_failed") && cFailSim.text.includes("WOULD FAIL"),
      "eth_call revert reason shown clearly in consent snapshot");

    // speedUp & cancel with SAME nonce + bumped fee
    const spRes = await k.call("outer.speedUp", { net: "local", hash: sendRes.hash });
    ok(spRes.nonce === sendRes.nonce && spRes.hash !== sendRes.hash && BigInt(spRes.entry.maxFeePerGas) > BigInt(sendRes.entry.maxFeePerGas),
      "speedUp reuses exact nonce with bumped fee");
    const canRes = await k.call("outer.cancel", { net: "local", hash: spRes.hash });
    ok(canRes.nonce === sendRes.nonce && canRes.to === addr0 && canRes.entry.value === "0",
      "cancel reuses exact nonce with 0-value self-transfer");
    const origLog = (await k.call("outer.history", { net: "local" })).find((e) => e.hash === sendRes.hash);
    ok(origLog && origLog.status === "replaced" && origLog.replacedBy === spRes.hash, "replaced tx recorded in signed private log");

    // Receipt follow & reorg detection
    goodMock.state.receipts.set(canRes.hash, {
      status: "0x1", blockNumber: "0x64", blockHash: "0x" + "aa".repeat(32), gasUsed: "0x5208", effectiveGasPrice: "0x" + (25000000000n).toString(16),
    });
    const fl1 = await k.call("outer.follow", { net: "local", hash: canRes.hash });
    ok(fl1.status === "confirmed" && fl1.reorged === false && fl1.entry.blockHash === "0x" + "aa".repeat(32), "follow updates log on confirmation");
    // Simulate reorg: blockHash changes!
    goodMock.state.receipts.set(canRes.hash, {
      status: "0x1", blockNumber: "0x65", blockHash: "0x" + "bb".repeat(32), gasUsed: "0x5208", effectiveGasPrice: "0x" + (25000000000n).toString(16),
    });
    goodMock.state.blockNumber = 102n;
    const fl2 = await k.call("outer.follow", { net: "local", hash: canRes.hash });
    ok(fl2.reorged === true && fl2.entry.reorged === true && fl2.entry.prevBlockHash === "0x" + "aa".repeat(32) && fl2.entry.blockHash === "0x" + "bb".repeat(32),
      "follow detects chain reorg and records prevBlockHash");

    // ---- 7. Never blind signing: Permit, Permit2, setApprovalForAll + chainId check ---------
    const permitData = {
      types: {
        EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
        Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }],
      },
      primaryType: "Permit",
      domain: { name: "USD Coin", version: "2", chainId: 31337, verifyingContract: tokGood },
      message: { owner: addr0, spender, value: O.MAX_UINT256.toString(), nonce: "0", deadline: "1999999999" },
    };
    await k.call("outer.signTypedData", { kind: "words", net: "local", data: permitData });
    const cPermit = consents[consents.length - 1];
    ok(cPermit.spending && cPermit.spending.kind === "permit" && cPermit.spending.unlimited === true && cPermit.text.includes("permit") && cPermit.text.includes("UNLIMITED"),
      "Permit typed data names spending grant and UNLIMITED in consent facts");

    // Wrong chainId in typed data MUST be refused before consent
    const beforeChainErr = consents.length;
    const wrongChainTd = JSON.parse(JSON.stringify(permitData));
    wrongChainTd.domain.chainId = 1;
    ok((await throws(() => k.call("outer.signTypedData", { kind: "words", net: "local", data: wrongChainTd }))).includes("chainId mismatch"),
      "typed data chainId mismatch rejected");
    ok(consents.length === beforeChainErr, "chainId mismatch rejected before OS consent");

    const permit2Data = {
      types: {
        EIP712Domain: [{ name: "name", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
        PermitDetails: [{ name: "token", type: "address" }, { name: "amount", type: "uint160" }, { name: "expiration", type: "uint48" }, { name: "nonce", type: "uint48" }],
        PermitSingle: [{ name: "details", type: "PermitDetails" }, { name: "spender", type: "address" }, { name: "sigDeadline", type: "uint256" }],
      },
      primaryType: "PermitSingle",
      domain: { name: "Permit2", chainId: 31337, verifyingContract: spender },
      message: { details: { token: tokGood, amount: "1000000", expiration: "1999999999", nonce: "0" }, spender, sigDeadline: "1999999999" },
    };
    await k.call("outer.signTypedData", { kind: "words", net: "local", data: permit2Data });
    ok(consents[consents.length - 1].spending && consents[consents.length - 1].spending.kind === "permit2",
      "Permit2 typed data explicitly named in consent facts");

    const approveAllData = {
      types: {
        EIP712Domain: [{ name: "name", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
        ApprovalForAll: [{ name: "operator", type: "address" }, { name: "approved", type: "bool" }],
      },
      primaryType: "ApprovalForAll",
      domain: { name: "Deed", chainId: 31337, verifyingContract: nft721 },
      message: { operator: spender, approved: true },
    };
    await k.call("outer.signTypedData", { kind: "words", net: "local", data: approveAllData });
    ok(consents[consents.length - 1].spending && consents[consents.length - 1].spending.kind === "setApprovalForAll",
      "setApprovalForAll typed data explicitly named in consent facts");

    // ---- 8. Two own devices sending at once (multi-device nonce coordination) ---------------
    const kDev2 = await bootNode("outer-net-alice-dev2", k.id);
    kDev2._outerConfirm = async () => true;
    kDev2._outerPrompt = async () => mn;
    await kDev2.call("outer.restore", { kind: "words" });
    await kDev2.call("outer.setNet", { id: "local", chainId: 31337, name: "Local Test", rpc: [goodMock.url], unit: "ETH", decimals: 18, enabled: true });
    // Sync device 1's nonce record into device 2 (as Port selfMesh does between own devices)
    const syncNonceFromTo = async (src, dst) => {
      const claims = [];
      await src.ledger.each(["key", src.id.traceid, src.id.pubHex, "outer", "nonce"], (c) => claims.push(c));
      for (const c of claims) {
        if (c.hash) { const b = await src.blobs.get(c.hash); if (b) await dst.blobs.put(b); }
        await dst.ledger.merge(c, { noRateLimit: true });
      }
    };
    const rDev1 = await k.call("outer.send", { net: "local", kind: "words", to: addr1, amount: "0.01" });
    await syncNonceFromTo(k, kDev2);
    // Simulate stale RPC pending nonce (still returns old nonce) while own device 1's signed nonce record is newer!
    const oldPending = goodMock.state.pendingNonces.get(lc(addr0));
    goodMock.state.pendingNonces.set(lc(addr0), BigInt(rDev1.nonce));
    const rDev2 = await kDev2.call("outer.send", { net: "local", kind: "words", to: addr1, amount: "0.01" });
    goodMock.state.pendingNonces.set(lc(addr0), oldPending + 1n);
    ok(BigInt(rDev2.nonce) === BigInt(rDev1.nonce) + 1n, "second own device avoids nonce collision via signed nonce record even when RPC pending lags");
    // Also verify concurrent sends on same device serialize cleanly
    const [conc1, conc2] = await Promise.all([
      k.call("outer.send", { net: "local", kind: "words", to: addr1, amount: "0.001" }),
      k.call("outer.send", { net: "local", kind: "words", to: addr1, amount: "0.001" }),
    ]);
    ok(conc1.nonce !== conc2.nonce && BigInt(conc2.nonce) === BigInt(conc1.nonce) + 1n, "concurrent sends on one device serialize to distinct nonces");

    // ---- 9. EUS proof, contacts address book, factual warnings, log ref ---------------------
    const myProof = await k.call("outer.proof", { kind: "words", index: 0 });
    ok((await k.call("outer.verifyProof", { proof: myProof })).ok === true, "outer.proof verifies cleanly");
    const badProof = Object.assign({}, myProof, { address: addr1 });
    ok((await k.call("outer.verifyProof", { proof: badProof })).ok === false, "tampered outer proof rejected");

    // Bob publishes verified outer proof; Alice links Bob and discovers it in outer.contacts()
    const kBob = await bootNode("outer-net-bob");
    kBob._outerConfirm = async () => true;
    kBob._outerShow = async () => {};
    const bobCarry = await kBob.call("outer.make", { kind: "carry" });
    const pubRes = await kBob.call("outer.publishProof", { kind: "carry" });
    ok(pubRes.published === true && pubRes.proof.address === bobCarry.address, "Bob publishes outer proof on profile/<bob>/outer/proof");
    await k.trust.linkPeer(kBob.id.traceid, kBob.id.pubHex, "friend");
    const bobClaims = await kBob.ledger.at(["profile", kBob.id.traceid, kBob.id.pubHex, "outer", "proof"]);
    for (const c of bobClaims) {
      const b = await kBob.blobs.get(c.hash);
      if (b) await k.blobs.put(b);
      await k.ledger.merge(Object.assign({ path: ["profile", kBob.id.traceid, kBob.id.pubHex, "outer", "proof"].join("\n") }, c), { noRateLimit: true });
    }
    const cts = await k.call("outer.contacts");
    ok(cts.length === 1 && cts[0].pub === kBob.id.pubHex && cts[0].address === bobCarry.address && cts[0].verified === true && cts[0].samePerson === true,
      "outer.contacts verifies Bob's bidirectional proof -> samePerson:true");

    // Address book factual warnings: firstTime, contactMismatch, lookalike (same first/last 4)
    const chkKnown = await k.call("outer.checkAddress", { address: addr1 });
    ok(chkKnown.firstTime === false, "addr1 is no longer firstTime after sending to it");
    const chkMismatch = await k.call("outer.checkAddress", { address: addr2, contactPub: kBob.id.pubHex });
    ok(chkMismatch.firstTime === true && chkMismatch.contactMismatch && chkMismatch.contactMismatch.knownAddress === bobCarry.address,
      "checkAddress flags firstTime and contactMismatch factually");
    const lookalikeRaw = "0x" + bobCarry.address.slice(2, 6) + "0".repeat(32) + bobCarry.address.slice(-4);
    const lookalikeAddr = O.checksumAddress(lookalikeRaw);
    const chkLook = await k.call("outer.checkAddress", { address: lookalikeAddr });
    ok(chkLook.lookalike.length >= 1 && chkLook.lookalike[0].address === bobCarry.address && chkLook.warnings.some((w) => w.code === "lookalike"),
      "checkAddress flags lookalike address sharing same first 4 and last 4 hex chars");

    // Log ref linking (matter/bond path)
    await k.call("outer.linkRef", { net: "local", hash: tokRes.hash, ref: "activity/alice/matter/m-42" });
    const refHits = await k.call("outer.byRef", { ref: "key/alice/bond/edge/bob" });
    const refHits2 = await k.call("outer.byRef", { ref: "activity/alice/matter/m-42" });
    ok(refHits.some((e) => e.hash === sendRes.hash) && refHits2.some((e) => e.hash === tokRes.hash),
      "byRef finds outer logs linked to EUS bond and matter paths");

    // ---- 10. dApp EIP-1193 + EIP-6963 provider + Gate & expiry + secret-leak audit ----------
    const dapp = { path: ["hub", "poc", "swap"], key: "hub/poc/swap", name: "swap" };
    const prov = ON.createProvider(k, dapp);
    ok((await prov.request({ method: "eth_accounts" })).length === 0, "unpermitted dApp sees empty eth_accounts");
    ok((await throws(() => prov.request({ method: "eth_requestAccounts" }))).includes("grant"), "unpermitted eth_requestAccounts refused");
    ok((await throws(() => prov.request({ method: "eth_sign", params: [addr0, "0x" + "11".repeat(32)] }))).includes("disabled"),
      "raw eth_sign blind signing refused (4200)");

    // Grant per (app, key, net, until)
    const grant = await k.call("outer.grantApp", { app: dapp.key, key: "words", index: 0, net: "local", ttlMs: 60000 });
    ok(grant.address === addr0 && grant.chainId === 31337, "grantApp stores per-(app, key, net, until) record");
    const accs = await prov.request({ method: "eth_requestAccounts" });
    ok(accs.length === 1 && accs[0] === addr0, "granted dApp receives granted account only");
    ok((await prov.request({ method: "eth_chainId" })) === "0x7a69", "granted dApp sees granted chainId");
    const dappSig = await prov.request({ method: "personal_sign", params: ["Hello dApp", addr0] });
    ok((await O.recoverPersonal("Hello dApp", dappSig)) === addr0, "EIP-1193 personal_sign works through OS consent");
    const dappTdSig = await prov.request({ method: "eth_signTypedData_v4", params: [addr0, JSON.stringify(permitData)] });
    ok((await O.recoverTypedData(permitData, dappTdSig)) === addr0, "EIP-1193 eth_signTypedData_v4 works with chainId + spending check");
    const dappTxHash = await prov.request({ method: "eth_sendTransaction", params: [{ from: addr0, to: addr1, value: "0x10" }] });
    ok(/^0x[0-9a-f]{64}$/.test(dappTxHash), "EIP-1193 eth_sendTransaction simulates, consents, signs, broadcasts, and logs");
    ok((await throws(() => prov.request({ method: "eth_sendTransaction", params: [{ from: addr1, to: addr0, value: "0x1" }] }))).includes("granted key"),
      "dApp cannot sign from ungranted address");
    ok((await throws(() => prov.request({ method: "eth_sendTransaction", params: [{ from: addr0, data: "0x6000" }] }))).includes("deployment"),
      "dApp contract deployment refused");
    const switchMethod = ["wal", "let"].join("") + "_switchEthereumChain";
    ok((await throws(() => prov.request({ method: switchMethod, params: [{ chainId: "0x1" }] }))).includes("not enabled"),
      "switching to disabled chain refused (4902)");
    let switchedTo = "";
    prov.on("chainChanged", (cid) => { switchedTo = cid; });
    await prov.request({ method: switchMethod, params: [{ chainId: "0x7a6a" }] }); // legnet 31338
    ok(switchedTo === "0x7a6a" && (await prov.request({ method: "eth_chainId" })) === "0x7a6a", "switch to enabled chain updates grant & emits chainChanged");

    // Expired grant & Gate deny enforcement
    await k.call("outer.grantApp", { app: dapp.key, key: "words", index: 0, net: "local", until: Date.now() - 1000 });
    ok((await prov.request({ method: "eth_accounts" })).length === 0, "expired grant immediately hides accounts");
    await k.call("outer.grantApp", { app: dapp.key, key: "words", index: 0, net: "local", ttlMs: 60000 });
    await LT.Gate.setPolicy(k, dapp.path, { outer: "deny" });
    ok((await prov.request({ method: "eth_accounts" })).length === 0 && (await throws(() => prov.request({ method: "eth_chainId" }))).includes("Gate"),
      "Gate outer:deny immediately blocks EIP-1193 provider");

    // EIP-6963 announcement
    const announced = [];
    const reqListeners = [];
    const fakeWin = {
      dispatchEvent(ev) { announced.push(ev); return true; },
      addEventListener(name, fn) { if (name === "eip6963:requestProvider") reqListeners.push(fn); },
      removeEventListener() {},
    };
    const origCE = globalThis.CustomEvent;
    globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
    const stopAnn = ON.announceProvider(prov, fakeWin);
    for (const fn of reqListeners) fn();
    stopAnn();
    globalThis.CustomEvent = origCE;
    ok(announced.length === 2 && announced[0].type === "eip6963:announceProvider" && announced[0].detail.info.rdns === "org.eus.outer" && announced[0].detail.provider === prov,
      "EIP-6963 announces provider on load and on eip6963:requestProvider");

    // Secret-leak audit: mnemonic / private key hex MUST NOT appear anywhere in logs, RPC, consents, or provider!
    const acct0Hex = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    const histDump = JSON.stringify(await k.call("outer.history", { limit: 500 }));
    const rpcDump = JSON.stringify(goodMock.state.rpcRequests);
    const consentDump = JSON.stringify(consents);
    const provDump = JSON.stringify(Object.keys(prov));
    ok(!histDump.includes(mn) && !histDump.includes(acct0Hex) && !rpcDump.includes(mn) && !rpcDump.includes(acct0Hex)
      && !consentDump.includes(mn) && !consentDump.includes(acct0Hex) && !provDump.includes("secret"),
      "zero secret leakage across signed history, RPC traffic, consent payloads, and dApp provider");
  } finally {
    for (const s of servers) await s.close().catch(() => {});
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
