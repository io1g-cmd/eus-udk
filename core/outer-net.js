// core/outer-net.js — EVM networks, hardened JSON-RPC, read/act/history in signed private tree
// key/<tid>/<pub>/outer/**, contact address book, and gated EIP-1193/EIP-6963 provider.
// Secrets never enter this module; all signing stays inside core/outer.js behind one OS consent sheet.
(function __lt_core_outer_net() {
  const MAX_RPC_BYTES = 2 * 1024 * 1024;
  const MAX_META_BYTES = 16 * 1024;
  const DEFAULT_RPC_TIMEOUT_MS = 10000;
  const MAX_LOG_RANGE = 2000n;
  const MAX_NATIVE_SCAN_RANGE = 50n;
  const CHAIN_VERIFY_TTL_MS = 60000;
  const NONCE_LEASE_MS = 15 * 60000;
  const NET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  const HASH_RE = /^0x[0-9a-f]{64}$/i;
  const HEX_QTY_RE = /^0x(0|[1-9a-f][0-9a-f]*)$/i;
  const HEX_DATA_RE = /^0x([0-9a-f]{2})*$/i;
  const HTML_TAG_RE = /<[^>]*>/g;

  // Shipped public networks: ALL disabled by default. Nothing touches the network until enabled.
  const SHIPPED_NETS = [
    { id: "ethereum", chainId: 1, name: "Ethereum", rpc: ["https://ethereum-rpc.publicnode.com", "https://cloudflare-eth.com"], unit: "ETH", decimals: 18, explorer: "https://etherscan.io", enabled: false, builtin: true },
    { id: "base", chainId: 8453, name: "Base", rpc: ["https://mainnet.base.org", "https://base-rpc.publicnode.com"], unit: "ETH", decimals: 18, explorer: "https://basescan.org", enabled: false, builtin: true },
    { id: "arbitrum", chainId: 42161, name: "Arbitrum One", rpc: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com"], unit: "ETH", decimals: 18, explorer: "https://arbiscan.io", enabled: false, builtin: true },
    { id: "optimism", chainId: 10, name: "OP Mainnet", rpc: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"], unit: "ETH", decimals: 18, explorer: "https://optimistic.etherscan.io", enabled: false, builtin: true },
    { id: "polygon", chainId: 137, name: "Polygon", rpc: ["https://polygon-bor-rpc.publicnode.com", "https://polygon-rpc.com"], unit: "POL", decimals: 18, explorer: "https://polygonscan.com", enabled: false, builtin: true },
    { id: "sepolia", chainId: 11155111, name: "Sepolia", rpc: ["https://ethereum-sepolia-rpc.publicnode.com", "https://rpc.sepolia.org"], unit: "ETH", decimals: 18, explorer: "https://sepolia.etherscan.io", enabled: false, builtin: true },
  ];

  const L = () => window.LT;
  const O = () => L() && L().Outer;
  const U = () => L() && L().U;
  const nowMs = () => (U() && typeof U().now === "function" ? U().now() : Date.now());
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (s) => String(s == null ? "" : s).toLowerCase();

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        devId: "",
        chainOk: new Map(), // url -> { chainId: bigint, at: number }
        rpcSeq: 1,
        nonceLocks: new Map(), // net:addr -> Promise
        ready: null,
      };
      S.set(k, s);
    }
    return s;
  }

  function devIdOf(k) {
    const s = st(k);
    if (!s.devId) {
      const Act = L() && L().Activity;
      const fromAct = Act && typeof Act.deviceId === "function" ? Act.deviceId(k) : "";
      if (fromAct && /^[a-z0-9_-]{4,64}$/i.test(fromAct)) s.devId = fromAct;
      else {
        const b = crypto.getRandomValues(new Uint8Array(6));
        s.devId = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      }
    }
    return s.devId;
  }

  // ---- Signed private paths under key/<me>/outer/** -----------------------------------------
  const keyHome = (k) => ["key", k.id.traceid, k.id.pubHex];
  const outerRoot = (k) => [...keyHome(k), "outer"];
  const netsPath = (k) => [...outerRoot(k), "nets"];
  const tokensPath = (k, net) => [...outerRoot(k), "tokens", net];
  const nftsPath = (k, net) => [...outerRoot(k), "nfts", net];
  const approvalsPath = (k, net) => [...outerRoot(k), "approvals", net];
  const logPath = (k, net, hash) => [...outerRoot(k), "log", net, lc(hash)];
  const noncePath = (k, net, addr, dev) => [...outerRoot(k), "nonce", net, lc(addr), dev || devIdOf(k)];
  const proofProfilePath = (k) => ["profile", k.id.traceid, k.id.pubHex, "outer", "proof"];

  async function ensurePrivateLaw(k) {
    if (!k.trust || !k.trust.readPolicyDoc) return;
    const doc = (await k.trust.readPolicyDoc().catch(() => null)) || {};
    const oKey = outerRoot(k).join("\n");
    if (!Object.prototype.hasOwnProperty.call(doc, oKey)) {
      doc[oKey] = []; // explicit cut: own devices sync via selfMesh; nobody else reads
      await k.trust.writePolicyDoc(doc).catch(() => {});
    }
  }

  // ---- URL & network validation -------------------------------------------------------------
  function isLocalOrLanHost(host) {
    const h = lc(host).replace(/^\[|\]$/g, "");
    if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local")) return true;
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }

  function validateUrl(raw, label) {
    const s = String(raw == null ? "" : raw).trim();
    if (!s || s.length > 512 || (O() && O().BAD_CHARS_RE.test(s))) throw new Error("Invalid " + label + " URL");
    let u;
    try { u = new URL(s); } catch { throw new Error("Invalid " + label + " URL"); }
    if (u.protocol === "https:") return u.toString();
    if (u.protocol === "http:" && isLocalOrLanHost(u.hostname)) return u.toString();
    throw new Error(label + " URL must use https (http allowed only for localhost/LAN)");
  }

  function normNetInput(raw, existing) {
    const o = obj(raw);
    const id = lc(String(o.id || (existing && existing.id) || "").trim());
    if (!NET_ID_RE.test(id)) throw new Error("Invalid network id");
    const chainId = Number(o.chainId != null ? o.chainId : (existing && existing.chainId));
    if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("chainId must be a positive integer");
    const name = String(o.name != null ? o.name : (existing && existing.name) || id).trim().slice(0, 64);
    if (!name || (O() && O().BAD_CHARS_RE.test(name))) throw new Error("Invalid network name");
    const rpcRaw = o.rpc !== undefined ? o.rpc : (existing && existing.rpc);
    if (!Array.isArray(rpcRaw) || !rpcRaw.length || rpcRaw.length > 6) throw new Error("Network needs 1..6 RPC URLs");
    const rpc = rpcRaw.map((u) => validateUrl(u, "RPC"));
    const unit = String(o.unit != null ? o.unit : (existing && existing.unit) || "ETH").trim().slice(0, 16);
    if (!unit || (O() && O().BAD_CHARS_RE.test(unit))) throw new Error("Invalid network unit");
    const decimals = Number(o.decimals != null ? o.decimals : (existing && existing.decimals != null ? existing.decimals : 18));
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("Invalid network decimals");
    const expRaw = o.explorer !== undefined ? o.explorer : (existing && existing.explorer);
    const explorer = expRaw ? validateUrl(expRaw, "explorer") : undefined;
    const enabled = o.enabled !== undefined ? !!o.enabled : (existing ? !!existing.enabled : false);
    const builtin = !!(existing && existing.builtin);
    return Object.assign({ id, chainId, name, rpc, unit, decimals, enabled }, explorer ? { explorer } : {}, builtin ? { builtin: true } : {});
  }

  async function listNets(k) {
    const saved = await k.db.resolveJSON(netsPath(k)).catch(() => null);
    const byId = new Map();
    for (const n of SHIPPED_NETS) byId.set(n.id, Object.assign({}, n, { rpc: n.rpc.slice() }));
    const items = saved && Array.isArray(saved.items) ? saved.items : [];
    for (const raw of items) {
      try {
        const cur = byId.get(lc(raw && raw.id));
        byId.set(lc(raw.id), normNetInput(raw, cur));
      } catch { /* skip malformed stored row */ }
    }
    return [...byId.values()];
  }

  async function setNet(k, p) {
    const o = obj(p);
    const list = await listNets(k);
    const id = lc(String(o.id || "").trim());
    const cur = list.find((n) => n.id === id) || null;
    const nextNet = normNetInput(o, cur);
    const merged = list.filter((n) => n.id !== nextNet.id).concat([nextNet]);
    await writePrivateJSON(k, netsPath(k), { v: 1, items: merged }, "outer-nets");
    return nextNet;
  }

  async function removeNet(k, p) {
    const id = lc(String(obj(p).id || p || "").trim());
    const list = await listNets(k);
    const hit = list.find((n) => n.id === id);
    if (!hit) return { removed: false, id };
    const next = hit.builtin
      ? list.map((n) => (n.id === id ? Object.assign({}, n, { enabled: false }) : n))
      : list.filter((n) => n.id !== id);
    await writePrivateJSON(k, netsPath(k), { v: 1, items: next }, "outer-nets");
    return { removed: !hit.builtin, disabled: !!hit.builtin, id };
  }

  async function requireEnabledNet(k, netId) {
    const id = lc(String(netId || "").trim());
    const list = await listNets(k);
    const net = list.find((n) => n.id === id || String(n.chainId) === id);
    if (!net) throw new Error("Unknown network: " + netId);
    if (!net.enabled) throw new Error("Network is disabled: " + net.id);
    return net;
  }

  // ---- Hardened JSON-RPC client (timeout, size cap, fallback, chainId check) ----------------
  function toQtyHex(v) {
    const n = typeof v === "bigint" ? v : BigInt(v);
    if (n < 0n) throw new Error("Negative quantity");
    return "0x" + n.toString(16);
  }

  function parseQty(raw, label) {
    if (typeof raw !== "string" || !HEX_QTY_RE.test(raw)) throw new Error("Bad RPC " + label);
    return BigInt(raw);
  }

  function parseHexData(raw, label, maxBytes) {
    if (typeof raw !== "string" || !HEX_DATA_RE.test(raw)) throw new Error("Bad RPC " + label);
    if (maxBytes && (raw.length - 2) / 2 > maxBytes) throw new Error("RPC " + label + " exceeds size cap");
    return raw.toLowerCase();
  }

  async function readBoundedText(resp, maxBytes) {
    const cl = resp.headers && resp.headers.get ? Number(resp.headers.get("content-length")) : NaN;
    if (Number.isFinite(cl) && cl > maxBytes) throw new Error("RPC response exceeds size limit");
    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let total = 0, out = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            try { await reader.cancel(); } catch {}
            throw new Error("RPC response exceeds size limit");
          }
          out += dec.decode(value, { stream: true });
        }
        return out + dec.decode();
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    }
    const text = await resp.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new Error("RPC response exceeds size limit");
    return text;
  }

  async function postJsonRpc(k, url, method, params, opts) {
    validateUrl(url, "RPC");
    const s = st(k);
    const id = s.rpcSeq++;
    const timeoutMs = (opts && opts.timeoutMs) || Number(k._outerRpcTimeoutMs) || DEFAULT_RPC_TIMEOUT_MS;
    const maxBytes = (opts && opts.maxBytes) || Number(k._outerRpcMaxBytes) || MAX_RPC_BYTES;
    const fetchFn = typeof k._outerFetch === "function" ? k._outerFetch : globalThis.fetch;
    if (typeof fetchFn !== "function") throw new Error("fetch unavailable");
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, timeoutMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    try {
      const resp = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params: Array.isArray(params) ? params : [] }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!resp || !resp.ok) throw new Error("RPC HTTP " + (resp ? resp.status : "error"));
      const txt = await readBoundedText(resp, maxBytes);
      let json;
      try { json = JSON.parse(txt); } catch { throw new Error("RPC returned invalid JSON"); }
      if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("RPC response not an object");
      if (json.jsonrpc !== "2.0" || json.id !== id) throw new Error("RPC response id/version mismatch");
      if (json.error) {
        const e = json.error;
        const err = new Error(cleanErrText((e && e.message) || "RPC error"));
        err.code = e && e.code;
        err.data = e && typeof e.data === "string" ? e.data : undefined;
        err.isRpcError = true;
        throw err;
      }
      if (!Object.prototype.hasOwnProperty.call(json, "result")) throw new Error("RPC missing result");
      return json.result;
    } catch (e) {
      if (e && e.name === "AbortError") throw new Error("RPC request timed out");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function cleanErrText(s) {
    const str = String(s == null ? "" : s).replace(HTML_TAG_RE, "").slice(0, 240);
    return O() && O().BAD_CHARS_RE ? str.replace(new RegExp(O().BAD_CHARS_RE.source, "g"), "") : str;
  }

  async function verifyUrlChainId(k, url, expectedChainId) {
    const s = st(k);
    const want = BigInt(expectedChainId);
    const cached = s.chainOk.get(url);
    if (cached && cached.chainId === want && nowMs() - cached.at < CHAIN_VERIFY_TTL_MS) return;
    const raw = await postJsonRpc(k, url, "eth_chainId", [], { maxBytes: 4096 });
    const got = parseQty(raw, "eth_chainId");
    if (got !== want) {
      s.chainOk.delete(url);
      throw new Error(`RPC chainId mismatch: expected ${want}, got ${got}`);
    }
    s.chainOk.set(url, { chainId: got, at: nowMs() });
  }

  async function rpcCall(k, net, method, params, opts) {
    if (!net || !net.enabled) throw new Error("Network is disabled");
    let lastErr = null;
    for (let i = 0; i < net.rpc.length; i++) {
      const url = net.rpc[i];
      try {
        if (method !== "eth_chainId") await verifyUrlChainId(k, url, net.chainId);
        return await postJsonRpc(k, url, method, params, opts);
      } catch (e) {
        // Execution reverts or explicit RPC application errors should not mask as transport failure
        // unless it's a transport / chainId / invalid-shape error; fail over on transport/hostile node errors.
        if (e && e.isRpcError && (method === "eth_call" || method === "eth_estimateGas" || method === "eth_sendRawTransaction")) {
          throw e;
        }
        lastErr = e;
      }
    }
    throw lastErr || new Error("All RPC endpoints failed");
  }

  // ---- Minimal strict ABI encoder/decoder, known selectors & revert decoding ----------------
  const encUtf8 = new TextEncoder();
  const decUtf8 = new TextDecoder("utf-8", { fatal: false });
  const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const fromHex = (s) => {
    const clean = String(s || "").replace(/^0x/i, "");
    if (clean.length % 2 || !/^[0-9a-f]*$/i.test(clean)) throw new Error("Bad hex");
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const pad32 = (hexStr) => hexStr.padStart(64, "0");
  const isDynType = (t) => t === "string" || t === "bytes" || t.endsWith("[]");

  function selectorOf(sig) {
    const h = L()._noble.keccak_256(encUtf8.encode(sig));
    return "0x" + toHex(h.subarray(0, 4));
  }

  function topicOf(sig) {
    const h = L()._noble.keccak_256(encUtf8.encode(sig));
    return "0x" + toHex(h);
  }

  function encodeWord(type, val) {
    if (type === "address") return pad32(O().checksumAddress(String(val)).slice(2).toLowerCase());
    if (type === "bool") return pad32(val ? "1" : "0");
    if (/^uint(\d*)$/.test(type)) {
      const n = BigInt(val);
      if (n < 0n || n >= (1n << 256n)) throw new Error("uint overflow");
      return pad32(n.toString(16));
    }
    if (/^bytes(\d+)$/.test(type)) {
      const m = Number(type.slice(5));
      const b = val instanceof Uint8Array ? val : fromHex(val);
      if (b.length > m) throw new Error(type + " overflow");
      return toHex(b).padEnd(64, "0");
    }
    throw new Error("Unsupported ABI encode type: " + type);
  }

  function encodeDyn(type, val) {
    if (type === "string" || type === "bytes") {
      const b = type === "string" ? encUtf8.encode(String(val)) : (val instanceof Uint8Array ? val : fromHex(val));
      const lenWord = pad32(BigInt(b.length).toString(16));
      const paddedLen = Math.ceil(b.length / 32) * 32;
      return lenWord + toHex(b).padEnd(paddedLen * 2, "0");
    }
    if (type.endsWith("[]")) {
      const inner = type.slice(0, -2);
      if (!Array.isArray(val)) throw new Error("Expected array for " + type);
      return pad32(BigInt(val.length).toString(16)) + val.map((x) => encodeWord(inner, x)).join("");
    }
    throw new Error("Unsupported dynamic ABI type: " + type);
  }

  function abiEncodeCall(sig, types, values) {
    if (types.length !== values.length) throw new Error("ABI arg count mismatch");
    const headBytes = types.length * 32;
    let tails = "";
    const heads = [];
    for (let i = 0; i < types.length; i++) {
      if (isDynType(types[i])) {
        heads.push(pad32(BigInt(headBytes + tails.length / 2).toString(16)));
        tails += encodeDyn(types[i], values[i]);
      } else {
        heads.push(encodeWord(types[i], values[i]));
      }
    }
    return selectorOf(sig) + heads.join("") + tails;
  }

  function abiDecode(types, rawHex) {
    const clean = String(rawHex || "").replace(/^0x/i, "");
    if (!clean || clean.length % 2) throw new Error("Empty or odd ABI data");
    const bytes = fromHex(clean);
    const word = (off) => {
      if (off < 0 || off + 32 > bytes.length) throw new Error("ABI out of bounds");
      return bytes.subarray(off, off + 32);
    };
    const u256 = (off) => BigInt("0x" + toHex(word(off)));
    const out = [];
    for (let i = 0; i < types.length; i++) {
      const t = types[i], pos = i * 32;
      if (t === "address") {
        out.push(O().checksumAddress(toHex(word(pos).subarray(12, 32))));
      } else if (t === "bool") {
        out.push(u256(pos) !== 0n);
      } else if (/^uint(\d*)$/.test(t)) {
        out.push(u256(pos));
      } else if (/^bytes(\d+)$/.test(t)) {
        const m = Number(t.slice(5));
        out.push("0x" + toHex(word(pos).subarray(0, m)));
      } else if (t === "string" || t === "bytes") {
        const off = Number(u256(pos));
        if (!Number.isSafeInteger(off) || off + 32 > bytes.length) throw new Error("ABI bad offset");
        const len = Number(u256(off));
        if (!Number.isSafeInteger(len) || len > MAX_RPC_BYTES || off + 32 + len > bytes.length) throw new Error("ABI bad length");
        const slice = bytes.subarray(off + 32, off + 32 + len);
        out.push(t === "string" ? decUtf8.decode(slice) : "0x" + toHex(slice));
      } else if (t.endsWith("[]")) {
        const inner = t.slice(0, -2);
        const off = Number(u256(pos));
        if (!Number.isSafeInteger(off) || off + 32 > bytes.length) throw new Error("ABI bad array offset");
        const len = Number(u256(off));
        if (!Number.isSafeInteger(len) || len > 1024 || off + 32 + len * 32 > bytes.length) throw new Error("ABI bad array len");
        const arr = [];
        for (let j = 0; j < len; j++) {
          const itemOff = off + 32 + j * 32;
          arr.push(inner === "address" ? O().checksumAddress(toHex(word(itemOff).subarray(12, 32))) : u256(itemOff));
        }
        out.push(arr);
      } else {
        throw new Error("Unsupported ABI decode type: " + t);
      }
    }
    return out;
  }

  const KNOWN_SELECTORS = {
    "0xa9059cbb": { name: "transfer", sig: "transfer(address,uint256)", types: ["address", "uint256"], labels: ["to", "amount"] },
    "0x095ea7b3": { name: "approve", sig: "approve(address,uint256)", types: ["address", "uint256"], labels: ["spender", "amount"], spending: true },
    "0x23b872dd": { name: "transferFrom", sig: "transferFrom(address,address,uint256)", types: ["address", "address", "uint256"], labels: ["from", "to", "amountOrTokenId"] },
    "0x42842e0e": { name: "safeTransferFrom", sig: "safeTransferFrom(address,address,uint256)", types: ["address", "address", "uint256"], labels: ["from", "to", "tokenId"] },
    "0xb88d4fde": { name: "safeTransferFrom", sig: "safeTransferFrom(address,address,uint256,bytes)", types: ["address", "address", "uint256", "bytes"], labels: ["from", "to", "tokenId", "data"] },
    "0xf242432a": { name: "safeTransferFrom", sig: "safeTransferFrom(address,address,uint256,uint256,bytes)", types: ["address", "address", "uint256", "uint256", "bytes"], labels: ["from", "to", "tokenId", "amount", "data"] },
    "0x2eb2c2d6": { name: "safeBatchTransferFrom", sig: "safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)", types: ["address", "address", "uint256[]", "uint256[]", "bytes"], labels: ["from", "to", "ids", "amounts", "data"] },
    "0xa22cb465": { name: "setApprovalForAll", sig: "setApprovalForAll(address,bool)", types: ["address", "bool"], labels: ["operator", "approved"], spending: true },
    "0xd505accf": { name: "permit", sig: "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", types: ["address", "address", "uint256", "uint256", "uint8", "bytes32", "bytes32"], labels: ["owner", "spender", "value", "deadline", "v", "r", "s"], spending: true },
    "0x39509351": { name: "increaseAllowance", sig: "increaseAllowance(address,uint256)", types: ["address", "uint256"], labels: ["spender", "addedValue"], spending: true },
    "0xa457c2d7": { name: "decreaseAllowance", sig: "decreaseAllowance(address,uint256)", types: ["address", "uint256"], labels: ["spender", "subtractedValue"] },
    "0xd0e30db0": { name: "deposit", sig: "deposit()", types: [], labels: [] },
    "0x2e1a7d4d": { name: "withdraw", sig: "withdraw(uint256)", types: ["uint256"], labels: ["amount"] },
  };

  const PANIC_CODES = {
    "0x00": "generic panic", "0x01": "assert failed", "0x11": "arithmetic overflow/underflow",
    "0x12": "division by zero", "0x21": "invalid enum", "0x22": "storage byte array corrupt",
    "0x31": "pop on empty array", "0x32": "array index out of bounds", "0x41": "out of memory",
    "0x51": "zero-initialized function pointer",
  };

  function decodeCalldata(dataHex) {
    const clean = String(dataHex || "0x").trim().toLowerCase();
    if (!clean || clean === "0x") return { known: true, name: "native transfer", signature: "", selector: "", args: {}, rawData: "0x", dataSize: 0 };
    const size = Math.max(0, (clean.length - 2) / 2);
    if (size < 4) return { known: false, name: "unknown call", signature: "", selector: "", args: null, rawData: clean, dataSize: size };
    const sel = clean.slice(0, 10);
    const meta = KNOWN_SELECTORS[sel];
    if (!meta) return { known: false, name: "unknown call", signature: "", selector: sel, args: null, rawData: clean, dataSize: size };
    try {
      const vals = meta.types.length ? abiDecode(meta.types, "0x" + clean.slice(10)) : [];
      const args = {};
      for (let i = 0; i < meta.labels.length; i++) {
        const v = vals[i];
        args[meta.labels[i]] = typeof v === "bigint" ? v.toString() : Array.isArray(v) ? v.map((x) => (typeof x === "bigint" ? x.toString() : x)) : v;
      }
      const unlimited = (meta.name === "approve" || meta.name === "permit") && String(args.amount || args.value || "") === O().MAX_UINT256.toString();
      return { known: true, name: meta.name, signature: meta.sig, selector: sel, args, rawData: clean, dataSize: size, spending: !!meta.spending, unlimited };
    } catch {
      return { known: false, name: "unknown call", signature: "", selector: sel, args: null, rawData: clean, dataSize: size };
    }
  }

  function decodeRevert(dataHex) {
    const clean = String(dataHex || "").trim().toLowerCase();
    if (!clean || clean === "0x") return "";
    if (clean.startsWith("0x08c379a0") && clean.length >= 138) {
      try { return cleanMetaString(abiDecode(["string"], "0x" + clean.slice(10))[0], 200); } catch {}
    }
    if (clean.startsWith("0x4e487b71") && clean.length >= 74) {
      try {
        const code = "0x" + abiDecode(["uint256"], "0x" + clean.slice(10))[0].toString(16).padStart(2, "0");
        return "Panic(" + code + (PANIC_CODES[code] ? ": " + PANIC_CODES[code] : "") + ")";
      } catch {}
    }
    return "Revert data " + clean.slice(0, 74) + (clean.length > 74 ? "..." : "");
  }

  /** Sanitize hostile on-chain token metadata: strip control/BiDi chars, strip HTML, cap length. */
  function cleanMetaString(raw, maxLen) {
    const badRe = new RegExp(O().BAD_CHARS_RE.source, "g");
    const s = String(raw == null ? "" : raw)
      .slice(0, (maxLen || 64) * 4)
      .replace(badRe, "")
      .replace(/[\r\n\t]+/g, " ")
      .replace(HTML_TAG_RE, "")
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, maxLen || 64);
    return s;
  }

  function decodeStringOrBytes32(hexStr, maxLen) {
    const h = parseHexData(hexStr, "metadata", MAX_META_BYTES);
    if (h === "0x") return "";
    const byteLen = (h.length - 2) / 2;
    if (byteLen === 32) {
      const b = fromHex(h);
      let end = b.length;
      while (end > 0 && b[end - 1] === 0) end--;
      return cleanMetaString(decUtf8.decode(b.subarray(0, end)), maxLen);
    }
    try { return cleanMetaString(abiDecode(["string"], h)[0], maxLen); } catch { return ""; }
  }

  // ---- Read layer: account address helper, balances, tokens, NFTs, fees, nonces -------------
  async function resolveReadAddress(k, p) {
    const o = obj(p);
    if (o.address) return O().assertAddress(o.address, false);
    if (o.kind) return (await O()._resolveKeySpec(k, o)).address;
    const accts = await k.call("outer.accounts");
    if (accts && accts.all && accts.all.length) return accts.all[0].address;
    throw new Error("Specify address or kind");
  }

  async function readBalance(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const [balHex, blkHex] = await Promise.all([
      rpcCall(k, net, "eth_getBalance", [address, "latest"]),
      rpcCall(k, net, "eth_blockNumber", []),
    ]);
    const wei = parseQty(balHex, "eth_getBalance");
    const blockNumber = parseQty(blkHex, "eth_blockNumber");
    return {
      net: net.id, chainId: net.chainId, address,
      balanceWei: wei.toString(),
      formatted: O().formatUnits(wei, net.decimals),
      unit: net.unit, decimals: net.decimals,
      blockNumber: blockNumber.toString(),
    };
  }

  async function listTokens(k, p) {
    const net = await requireEnabledNet(k, obj(p).net || p).catch(async () => {
      const id = lc(String(obj(p).net || p || ""));
      if (!NET_ID_RE.test(id)) throw new Error("Invalid network id");
      return { id };
    });
    const doc = await k.db.resolveJSON(tokensPath(k, net.id)).catch(() => null);
    return doc && Array.isArray(doc.items) ? doc.items.slice() : [];
  }

  async function readTokenMeta(k, net, tokenAddr) {
    const call = (sig, maxBytes) => rpcCall(k, net, "eth_call", [{ to: tokenAddr, data: selectorOf(sig) }, "latest"], { maxBytes });
    const [symHex, nameHex, decHex] = await Promise.all([
      call("symbol()", MAX_META_BYTES).catch(() => "0x"),
      call("name()", MAX_META_BYTES).catch(() => "0x"),
      call("decimals()", 4096),
    ]);
    const decVals = abiDecode(["uint8"], parseHexData(decHex, "decimals", 4096));
    const decimals = Number(decVals[0]);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("Token decimals out of range");
    const symbol = decodeStringOrBytes32(symHex, 24) || "TOKEN";
    const name = decodeStringOrBytes32(nameHex, 64) || symbol;
    return { address: tokenAddr, symbol, name, decimals };
  }

  async function addToken(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = O().assertAddress(o.address, true);
    const meta = await readTokenMeta(k, net, address);
    const cur = await listTokens(k, { net: net.id });
    const entry = Object.assign({}, meta, { addedAt: nowMs() });
    const next = cur.filter((t) => lc(t.address) !== lc(address)).concat([entry]);
    await writePrivateJSON(k, tokensPath(k, net.id), { v: 1, items: next }, "outer-tokens");
    return entry;
  }

  async function removeToken(k, p) {
    const o = obj(p);
    const netId = lc(String(o.net || ""));
    const address = O().assertAddress(o.address, false);
    const cur = await listTokens(k, { net: netId });
    const next = cur.filter((t) => lc(t.address) !== lc(address));
    await writePrivateJSON(k, tokensPath(k, netId), { v: 1, items: next }, "outer-tokens");
    return { removed: next.length !== cur.length, net: netId, address };
  }

  async function readTokenBalances(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const list = await listTokens(k, { net: net.id });
    const data = abiEncodeCall("balanceOf(address)", ["address"], [address]);
    const items = await Promise.all(list.map(async (tok) => {
      try {
        const resHex = await rpcCall(k, net, "eth_call", [{ to: tok.address, data }, "latest"], { maxBytes: 4096 });
        const bal = abiDecode(["uint256"], parseHexData(resHex, "balanceOf", 4096))[0];
        return Object.assign({}, tok, { balance: bal.toString(), formatted: O().formatUnits(bal, tok.decimals) });
      } catch (e) {
        return Object.assign({}, tok, { balance: null, formatted: null, error: cleanErrText(e && e.message) });
      }
    }));
    return { net: net.id, chainId: net.chainId, address, items };
  }

  async function listNfts(k, p) {
    const id = lc(String(obj(p).net || p || ""));
    if (!NET_ID_RE.test(id)) throw new Error("Invalid network id");
    const doc = await k.db.resolveJSON(nftsPath(k, id)).catch(() => null);
    return doc && Array.isArray(doc.items) ? doc.items.slice() : [];
  }

  async function addNft(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = O().assertAddress(o.address, true);
    const standard = lc(o.standard || "erc721");
    if (standard !== "erc721" && standard !== "erc1155") throw new Error("standard must be erc721 or erc1155");
    const tokenId = BigInt(o.tokenId).toString();
    if (BigInt(tokenId) < 0n) throw new Error("tokenId must be non-negative");
    let name = cleanMetaString(o.name || "", 64);
    if (!name) {
      const nameHex = await rpcCall(k, net, "eth_call", [{ to: address, data: selectorOf("name()") }, "latest"], { maxBytes: MAX_META_BYTES }).catch(() => "0x");
      name = decodeStringOrBytes32(nameHex, 64) || "";
    }
    const cur = await listNfts(k, { net: net.id });
    const entry = { address, standard, tokenId, name, addedAt: nowMs() };
    const next = cur.filter((x) => !(lc(x.address) === lc(address) && String(x.tokenId) === tokenId)).concat([entry]);
    await writePrivateJSON(k, nftsPath(k, net.id), { v: 1, items: next }, "outer-nfts");
    return entry;
  }

  async function removeNft(k, p) {
    const o = obj(p);
    const netId = lc(String(o.net || ""));
    const address = O().assertAddress(o.address, false);
    const tokenId = BigInt(o.tokenId).toString();
    const cur = await listNfts(k, { net: netId });
    const next = cur.filter((x) => !(lc(x.address) === lc(address) && String(x.tokenId) === tokenId));
    await writePrivateJSON(k, nftsPath(k, netId), { v: 1, items: next }, "outer-nfts");
    return { removed: next.length !== cur.length, net: netId, address, tokenId };
  }

  async function readNftOwnership(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const list = await listNfts(k, { net: net.id });
    const items = await Promise.all(list.map(async (it) => {
      try {
        if (it.standard === "erc1155") {
          const data = abiEncodeCall("balanceOf(address,uint256)", ["address", "uint256"], [address, BigInt(it.tokenId)]);
          const res = await rpcCall(k, net, "eth_call", [{ to: it.address, data }, "latest"], { maxBytes: 4096 });
          const bal = abiDecode(["uint256"], parseHexData(res, "erc1155.balanceOf", 4096))[0];
          return Object.assign({}, it, { owned: bal > 0n, balance: bal.toString(), owner: bal > 0n ? address : null });
        }
        const data = abiEncodeCall("ownerOf(uint256)", ["uint256"], [BigInt(it.tokenId)]);
        const res = await rpcCall(k, net, "eth_call", [{ to: it.address, data }, "latest"], { maxBytes: 4096 });
        const owner = abiDecode(["address"], parseHexData(res, "erc721.ownerOf", 4096))[0];
        const owned = lc(owner) === lc(address);
        return Object.assign({}, it, { owned, balance: owned ? "1" : "0", owner });
      } catch (e) {
        return Object.assign({}, it, { owned: false, balance: "0", owner: null, error: cleanErrText(e && e.message) });
      }
    }));
    return { net: net.id, chainId: net.chainId, address, items };
  }

  async function readFees(k, p) {
    const net = await requireEnabledNet(k, obj(p).net || p);
    const [blk, gasPriceHex, prioHex] = await Promise.all([
      rpcCall(k, net, "eth_getBlockByNumber", ["latest", false]).catch(() => null),
      rpcCall(k, net, "eth_gasPrice", []),
      rpcCall(k, net, "eth_maxPriorityFeePerGas", []).catch(() => null),
    ]);
    const gasPrice = parseQty(gasPriceHex, "eth_gasPrice");
    const hasBase = !!(blk && typeof blk === "object" && typeof blk.baseFeePerGas === "string" && HEX_QTY_RE.test(blk.baseFeePerGas));
    if (!hasBase) {
      return {
        net: net.id, chainId: net.chainId, eip1559: false,
        baseFeePerGas: null, maxPriorityFeePerGas: null, maxFeePerGas: null,
        gasPrice: gasPrice.toString(),
        suggested: {
          slow: { type: 0, gasPrice: gasPrice.toString() },
          standard: { type: 0, gasPrice: ((gasPrice * 115n) / 100n).toString() },
          fast: { type: 0, gasPrice: ((gasPrice * 135n) / 100n).toString() },
        },
      };
    }
    const baseFee = parseQty(blk.baseFeePerGas, "baseFeePerGas");
    const prio = prioHex && HEX_QTY_RE.test(prioHex) ? parseQty(prioHex, "maxPriorityFeePerGas") : 1500000000n;
    const maxFee = baseFee * 2n + prio;
    return {
      net: net.id, chainId: net.chainId, eip1559: true,
      baseFeePerGas: baseFee.toString(),
      maxPriorityFeePerGas: prio.toString(),
      maxFeePerGas: maxFee.toString(),
      gasPrice: gasPrice.toString(),
      suggested: {
        slow: { type: 2, maxPriorityFeePerGas: prio.toString(), maxFeePerGas: ((baseFee * 125n) / 100n + prio).toString() },
        standard: { type: 2, maxPriorityFeePerGas: prio.toString(), maxFeePerGas: maxFee.toString() },
        fast: { type: 2, maxPriorityFeePerGas: ((prio * 150n) / 100n).toString(), maxFeePerGas: (baseFee * 25n / 10n + (prio * 150n) / 100n).toString() },
      },
    };
  }

  async function ownDevicesHighestNonce(k, netId, address) {
    const base = [...outerRoot(k), "nonce", netId, lc(address)];
    const kids = await k.ledger.childrenOf(base).catch(() => []);
    const now = nowMs();
    let maxUsed = null;
    for (const dev of kids) {
      const rec = await k.db.resolveJSON([...base, dev]).catch(() => null);
      if (!rec || typeof rec !== "object") continue;
      if (rec.ts && now - Number(rec.ts) > NONCE_LEASE_MS) continue;
      if (rec.nonce != null && /^\d+$/.test(String(rec.nonce))) {
        const n = BigInt(rec.nonce);
        if (maxUsed === null || n > maxUsed) maxUsed = n;
      }
    }
    return maxUsed;
  }

  async function readNonce(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const [confHex, pendHex, ownMax] = await Promise.all([
      rpcCall(k, net, "eth_getTransactionCount", [address, "latest"]),
      rpcCall(k, net, "eth_getTransactionCount", [address, "pending"]).catch(() => null),
      ownDevicesHighestNonce(k, net.id, address),
    ]);
    const confirmed = parseQty(confHex, "nonce(latest)");
    const pending = pendHex && HEX_QTY_RE.test(pendHex) ? parseQty(pendHex, "nonce(pending)") : confirmed;
    let next = pending > confirmed ? pending : confirmed;
    if (ownMax !== null && ownMax + 1n > next) next = ownMax + 1n;
    return {
      net: net.id, chainId: net.chainId, address,
      confirmed: confirmed.toString(),
      pending: pending.toString(),
      ownDevicesPending: ownMax === null ? null : ownMax.toString(),
      next: next.toString(),
    };
  }

  // ---- Receipts, reorg detection, history, bounded log scan, approvals ----------------------
  const TOPIC_TRANSFER = () => topicOf("Transfer(address,address,uint256)");
  const TOPIC_TRANSFER_SINGLE = () => topicOf("TransferSingle(address,address,address,uint256,uint256)");
  const TOPIC_APPROVAL = () => topicOf("Approval(address,address,uint256)");
  const TOPIC_APPROVAL_ALL = () => topicOf("ApprovalForAll(address,address,bool)");
  const addrTopic = (addr) => "0x" + O().checksumAddress(addr).slice(2).toLowerCase().padStart(64, "0");
  const topicToAddr = (t) => O().checksumAddress("0x" + String(t || "").replace(/^0x/i, "").slice(-40));

  async function readLogEntry(k, netId, hash) {
    return k.db.resolveJSON(logPath(k, netId, hash)).catch(() => null);
  }

  async function writePrivateJSON(k, path, val, kind) {
    const s = st(k);
    const key = path.join("\n");
    const prevClaim = await k.db.claimOf(path, k.id.pubHex).catch(() => null);
    const prevTs = Math.max(s.lastTs && s.lastTs.get(key) || 0, prevClaim ? Number(prevClaim.ts) || 0 : 0);
    const ts = Math.max(nowMs(), prevTs + 1);
    if (!s.lastTs) s.lastTs = new Map();
    s.lastTs.set(key, ts);
    const cleanVal = JSON.parse(JSON.stringify(val));
    return k.db.writeJSON(path, cleanVal, { kind }, { claimTs: ts });
  }

  async function writeLogEntry(k, entry) {
    const p = logPath(k, entry.net, entry.hash);
    await writePrivateJSON(k, p, entry, "outer-log");
    return p;
  }

  async function readReceipt(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const hash = String(o.hash || "").trim();
    if (!HASH_RE.test(hash)) throw new Error("Bad tx hash");
    const [rc, blkHex] = await Promise.all([
      rpcCall(k, net, "eth_getTransactionReceipt", [hash]),
      rpcCall(k, net, "eth_blockNumber", []),
    ]);
    const head = parseQty(blkHex, "eth_blockNumber");
    if (rc === null) return { net: net.id, hash: lc(hash), found: false, status: "pending", confirmations: 0, headBlock: head.toString() };
    if (!rc || typeof rc !== "object" || Array.isArray(rc)) throw new Error("Bad receipt object");
    const blockNumber = parseQty(rc.blockNumber, "receipt.blockNumber");
    const blockHash = typeof rc.blockHash === "string" && HASH_RE.test(rc.blockHash) ? lc(rc.blockHash) : "";
    const gasUsed = rc.gasUsed ? parseQty(rc.gasUsed, "receipt.gasUsed").toString() : "0";
    const effPrice = rc.effectiveGasPrice ? parseQty(rc.effectiveGasPrice, "receipt.effectiveGasPrice").toString() : null;
    const okStatus = rc.status === "0x1" || rc.status === "0x01";
    const confs = head >= blockNumber ? Number(head - blockNumber + 1n) : 0;
    return {
      net: net.id, hash: lc(hash), found: true,
      status: okStatus ? "confirmed" : "failed",
      confirmations: confs,
      blockNumber: blockNumber.toString(),
      blockHash, gasUsed, effectiveGasPrice: effPrice, headBlock: head.toString(),
    };
  }

  async function followTx(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const hash = lc(String(o.hash || "").trim());
    if (!HASH_RE.test(hash)) throw new Error("Bad tx hash");
    const rc = await readReceipt(k, { net: net.id, hash });
    const entry = await readLogEntry(k, net.id, hash);
    let reorged = false;
    let updated = entry;
    if (entry) {
      const hadBlock = !!(entry.blockHash && entry.blockNumber != null);
      if (hadBlock && (!rc.found || rc.blockHash !== entry.blockHash || rc.blockNumber !== String(entry.blockNumber))) {
        reorged = true;
      }
      const nextStatus = rc.found ? rc.status : (entry.replacedBy ? "replaced" : "pending");
      const changed = reorged || entry.status !== nextStatus || entry.blockHash !== (rc.blockHash || null) || entry.blockNumber !== (rc.blockNumber || null);
      if (changed) {
        updated = Object.assign({}, entry, {
          status: nextStatus,
          blockNumber: rc.found ? rc.blockNumber : null,
          blockHash: rc.found ? rc.blockHash : null,
          gasUsed: rc.found ? rc.gasUsed : null,
          effectiveGasPrice: rc.found ? rc.effectiveGasPrice : null,
          reorged: reorged || !!entry.reorged,
          prevBlockHash: reorged ? entry.blockHash : (entry.prevBlockHash || null),
          updatedAt: nowMs(),
        });
        await writeLogEntry(k, updated);
      }
    }
    return Object.assign({}, rc, { reorged, entry: updated });
  }

  async function listHistory(k, p) {
    const o = obj(p);
    const base = o.net ? [...outerRoot(k), "log", lc(String(o.net))] : [...outerRoot(k), "log"];
    const latest = new Map();
    await k.ledger.each(base, (c) => {
      if (c.pub !== k.id.pubHex || !c.hash) return;
      const prev = latest.get(c.path);
      if (!prev || c.ts > prev.ts) latest.set(c.path, c);
    });
    const out = [];
    const wantAddr = o.address ? lc(O().assertAddress(o.address, false)) : "";
    for (const c of latest.values()) {
      const rec = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!rec || typeof rec !== "object") continue;
      if (wantAddr && lc(rec.from) !== wantAddr && lc(rec.to) !== wantAddr) continue;
      out.push(rec);
    }
    out.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const lim = o.limit != null ? Math.max(1, Math.min(500, Number(o.limit) | 0)) : 100;
    return out.slice(0, lim);
  }

  async function scanLogs(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const fromBlock = BigInt(o.fromBlock);
    const toBlock = o.toBlock != null ? BigInt(o.toBlock) : parseQty(await rpcCall(k, net, "eth_blockNumber", []), "eth_blockNumber");
    if (fromBlock < 0n || toBlock < fromBlock) throw new Error("Invalid block range");
    if (toBlock - fromBlock > MAX_LOG_RANGE) throw new Error(`Block range exceeds limit (${MAX_LOG_RANGE} blocks)`);
    const padAddr = addrTopic(address);
    const tTransfer = TOPIC_TRANSFER();
    const filterAddr = Array.isArray(o.tokens) && o.tokens.length ? o.tokens.map((a) => O().assertAddress(a, false)) : undefined;
    const baseFilter = Object.assign({ fromBlock: toQtyHex(fromBlock), toBlock: toQtyHex(toBlock) }, filterAddr ? { address: filterAddr } : {});
    const [inLogs, outLogs] = await Promise.all([
      rpcCall(k, net, "eth_getLogs", [Object.assign({}, baseFilter, { topics: [tTransfer, null, padAddr] })]),
      o.includeOutgoing ? rpcCall(k, net, "eth_getLogs", [Object.assign({}, baseFilter, { topics: [tTransfer, padAddr, null] })]) : Promise.resolve([]),
    ]);
    const items = [];
    const seen = new Set();
    const ingest = (list, dir) => {
      if (!Array.isArray(list)) throw new Error("Bad eth_getLogs response");
      for (const lg of list) {
        if (!lg || !Array.isArray(lg.topics) || lg.topics.length < 3) continue;
        const key = lc(lg.transactionHash) + ":" + String(lg.logIndex);
        if (seen.has(key)) continue;
        seen.add(key);
        const isErc721 = lg.topics.length === 4;
        items.push({
          kind: isErc721 ? "erc721" : "erc20",
          direction: dir,
          contract: O().checksumAddress(lg.address),
          from: topicToAddr(lg.topics[1]),
          to: topicToAddr(lg.topics[2]),
          amount: isErc721 ? "1" : (lg.data && lg.data !== "0x" ? abiDecode(["uint256"], parseHexData(lg.data, "log.data", 4096))[0].toString() : "0"),
          tokenId: isErc721 ? BigInt(lg.topics[3]).toString() : undefined,
          txHash: lc(lg.transactionHash),
          blockNumber: parseQty(lg.blockNumber, "log.blockNumber").toString(),
          logIndex: parseQty(lg.logIndex, "log.logIndex").toString(),
        });
      }
    };
    ingest(inLogs, "in");
    ingest(outLogs, "out");
    if (o.includeNative) {
      if (toBlock - fromBlock > MAX_NATIVE_SCAN_RANGE) throw new Error(`Native block scan exceeds limit (${MAX_NATIVE_SCAN_RANGE} blocks)`);
      for (let b = fromBlock; b <= toBlock; b++) {
        const blk = await rpcCall(k, net, "eth_getBlockByNumber", [toQtyHex(b), true]);
        if (!blk || !Array.isArray(blk.transactions)) continue;
        for (const tx of blk.transactions) {
          if (!tx || typeof tx !== "object" || !tx.to) continue;
          if (lc(tx.to) !== lc(address)) continue;
          const val = tx.value ? parseQty(tx.value, "tx.value") : 0n;
          if (val <= 0n) continue;
          items.push({
            kind: "native", direction: "in", contract: null,
            from: O().checksumAddress(tx.from), to: O().checksumAddress(tx.to),
            amount: val.toString(), txHash: lc(tx.hash), blockNumber: b.toString(), logIndex: null,
          });
        }
      }
    }
    return { net: net.id, chainId: net.chainId, address, fromBlock: fromBlock.toString(), toBlock: toBlock.toString(), items };
  }

  async function listApprovals(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const address = await resolveReadAddress(k, o);
    const doc = await k.db.resolveJSON(approvalsPath(k, net.id)).catch(() => null);
    const pairs = new Map();
    for (const it of (doc && Array.isArray(doc.items) ? doc.items : [])) {
      if (it && lc(it.owner) === lc(address)) pairs.set(lc(it.contract) + ":" + lc(it.spender) + ":" + (it.standard || "erc20"), it);
    }
    if (o.scan && o.fromBlock != null) {
      const fromBlock = BigInt(o.fromBlock);
      const toBlock = o.toBlock != null ? BigInt(o.toBlock) : parseQty(await rpcCall(k, net, "eth_blockNumber", []), "eth_blockNumber");
      if (toBlock < fromBlock || toBlock - fromBlock > MAX_LOG_RANGE) throw new Error(`Approval scan range exceeds limit (${MAX_LOG_RANGE})`);
      const padOwner = addrTopic(address);
      const [appLogs, allLogs] = await Promise.all([
        rpcCall(k, net, "eth_getLogs", [{ fromBlock: toQtyHex(fromBlock), toBlock: toQtyHex(toBlock), topics: [TOPIC_APPROVAL(), padOwner] }]),
        rpcCall(k, net, "eth_getLogs", [{ fromBlock: toQtyHex(fromBlock), toBlock: toQtyHex(toBlock), topics: [TOPIC_APPROVAL_ALL(), padOwner] }]),
      ]);
      for (const lg of (Array.isArray(appLogs) ? appLogs : [])) {
        if (!lg || !Array.isArray(lg.topics) || lg.topics.length < 3) continue;
        const c = O().checksumAddress(lg.address), sp = topicToAddr(lg.topics[2]);
        pairs.set(lc(c) + ":" + lc(sp) + ":erc20", { standard: "erc20", owner: address, contract: c, spender: sp });
      }
      for (const lg of (Array.isArray(allLogs) ? allLogs : [])) {
        if (!lg || !Array.isArray(lg.topics) || lg.topics.length < 3) continue;
        const c = O().checksumAddress(lg.address), sp = topicToAddr(lg.topics[2]);
        pairs.set(lc(c) + ":" + lc(sp) + ":erc721", { standard: "erc721", owner: address, contract: c, spender: sp });
      }
    }
    const items = [];
    for (const it of pairs.values()) {
      if (it.standard === "erc721" || it.standard === "erc1155") {
        const data = abiEncodeCall("isApprovedForAll(address,address)", ["address", "address"], [address, it.spender]);
        const res = await rpcCall(k, net, "eth_call", [{ to: it.contract, data }, "latest"], { maxBytes: 4096 }).catch(() => "0x");
        const approved = res !== "0x" ? abiDecode(["bool"], res)[0] : false;
        items.push({ standard: it.standard, owner: address, contract: it.contract, spender: it.spender, approved, active: !!approved });
      } else {
        const data = abiEncodeCall("allowance(address,address)", ["address", "address"], [address, it.spender]);
        const res = await rpcCall(k, net, "eth_call", [{ to: it.contract, data }, "latest"], { maxBytes: 4096 }).catch(() => "0x");
        const allowance = res !== "0x" ? abiDecode(["uint256"], res)[0] : 0n;
        items.push({
          standard: "erc20", owner: address, contract: it.contract, spender: it.spender,
          allowance: allowance.toString(), unlimited: allowance === O().MAX_UINT256, active: allowance > 0n,
        });
      }
    }
    return { net: net.id, chainId: net.chainId, address, items };
  }

  async function recordApproval(k, netId, entry) {
    const doc = await k.db.resolveJSON(approvalsPath(k, netId)).catch(() => null);
    const list = doc && Array.isArray(doc.items) ? doc.items : [];
    const keyOf = (x) => lc(x.owner) + ":" + lc(x.contract) + ":" + lc(x.spender) + ":" + (x.standard || "erc20");
    const kNew = keyOf(entry);
    const next = list.filter((x) => keyOf(x) !== kNew).concat([Object.assign({}, entry, { updatedAt: nowMs() })]);
    await writePrivateJSON(k, approvalsPath(k, netId), { v: 1, items: next }, "outer-approvals");
  }

  // ---- EUS connection: publishProof, contact address book, factual warnings, log refs -------
  async function publishProof(k, p) {
    const o = obj(p);
    if (o.on === false) {
      await k.db.remove(proofProfilePath(k)).catch(() => {});
      return { published: false, path: proofProfilePath(k) };
    }
    const prf = await k.call("outer.proof", { kind: o.kind, index: o.index });
    await writePrivateJSON(k, proofProfilePath(k), prf, "outer-proof");
    return { published: true, path: proofProfilePath(k), proof: prf };
  }

  async function listContacts(k) {
    const dir = k.trust && typeof k.trust.directory === "function" ? await k.trust.directory().catch(() => ({ people: [] })) : { people: [] };
    const out = [];
    for (const person of (dir.people || [])) {
      if (!person || !person.pub || !person.tid) continue;
      const p = ["profile", person.tid, person.pub, "outer", "proof"];
      const claims = await k.ledger.at(p).catch(() => []);
      const own = claims.filter((c) => lc(c.pub) === lc(person.pub) && c.hash).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
      if (!own) continue;
      const prf = await k.blobs.getJSON(own.hash).catch(() => null);
      if (!prf || typeof prf !== "object") continue;
      const verified = lc(prf.pub) === lc(person.pub) && (await O().verifyOwnership(prf));
      out.push({
        pub: person.pub, tid: person.tid, tags: person.tags || [],
        address: typeof prf.address === "string" ? prf.address : "",
        verified, samePerson: verified, proof: verified ? prf : null,
      });
    }
    return out;
  }

  function isLookalike(a, b) {
    const al = lc(a), bl = lc(b);
    if (al === bl || al.length !== 42 || bl.length !== 42) return false;
    return al.slice(2, 6) === bl.slice(2, 6) && al.slice(-4) === bl.slice(-4);
  }

  async function checkAddress(k, p) {
    const o = obj(p);
    const addr = O().assertAddress(o.address, false);
    const [hist, contactList, accts] = await Promise.all([
      listHistory(k, { limit: 500 }),
      listContacts(k),
      k.call("outer.accounts").catch(() => ({ all: [] })),
    ]);
    const sentBefore = hist.some((h) => h && lc(h.to) === lc(addr));
    const firstTime = !sentBefore;

    const verifiedContacts = contactList.filter((c) => c.verified && c.address);
    const matchContact = verifiedContacts.find((c) => lc(c.address) === lc(addr)) || null;
    let contactMismatch = null;
    if (o.contactPub) {
      const wantPub = lc(o.contactPub);
      const knownForContact = verifiedContacts.find((c) => lc(c.pub) === wantPub);
      if (knownForContact && lc(knownForContact.address) !== lc(addr)) {
        contactMismatch = {
          pub: knownForContact.pub, tid: knownForContact.tid,
          knownAddress: knownForContact.address, givenAddress: addr,
        };
      }
    }

    const knownPool = [];
    const seenKnown = new Set();
    const pushKnown = (a, label, source) => {
      if (!a) return;
      const al = lc(a);
      if (seenKnown.has(al)) return;
      seenKnown.add(al);
      knownPool.push({ address: a, label, source });
    };
    for (const a of (accts && accts.all ? accts.all : [])) pushKnown(a.address, a.label || a.id, "own");
    for (const c of verifiedContacts) pushKnown(c.address, c.tid || c.pub.slice(0, 12), "contact");
    for (const h of hist) if (h && h.to) pushKnown(h.to, "past:" + h.net, "history");

    const lookalike = knownPool.filter((x) => isLookalike(addr, x.address));
    const warnings = [];
    if (firstTime) warnings.push({ code: "first_time", text: "First time sending to this address" });
    if (contactMismatch) {
      warnings.push({
        code: "contact_mismatch", other: contactMismatch.knownAddress,
        text: `Address differs from verified address of ${contactMismatch.tid || contactMismatch.pub.slice(0, 12)} (${contactMismatch.knownAddress})`,
      });
    }
    for (const lk of lookalike) {
      warnings.push({
        code: "lookalike", other: lk.address,
        text: `Same first 4 and last 4 hex characters as known address ${lk.address} (${lk.label})`,
      });
    }
    return {
      address: addr,
      firstTime,
      contact: matchContact ? { pub: matchContact.pub, tid: matchContact.tid, address: matchContact.address, verified: true } : null,
      contactMismatch,
      lookalike,
      warnings,
    };
  }

  function normRefPath(ref) {
    if (ref == null || ref === "") return null;
    const s = Array.isArray(ref) ? ref.map(String).filter(Boolean).join("/") : String(ref).trim().replace(/^\/+/, "");
    if (!s || s.length > 300 || (O() && O().BAD_CHARS_RE.test(s))) throw new Error("Invalid ref path");
    return s;
  }

  async function linkRef(k, p) {
    const o = obj(p);
    const netId = lc(String(o.net || ""));
    const hash = lc(String(o.hash || ""));
    if (!NET_ID_RE.test(netId) || !HASH_RE.test(hash)) throw new Error("linkRef needs net and hash");
    const entry = await readLogEntry(k, netId, hash);
    if (!entry) throw new Error("No log entry found for " + hash);
    const ref = normRefPath(o.ref);
    const updated = Object.assign({}, entry, { ref, updatedAt: nowMs() });
    await writeLogEntry(k, updated);
    return updated;
  }

  async function findByRef(k, p) {
    const ref = normRefPath(typeof p === "string" || Array.isArray(p) ? p : obj(p).ref);
    if (!ref) throw new Error("byRef needs ref path");
    const all = await listHistory(k, { limit: 500 });
    return all.filter((e) => e && e.ref === ref);
  }

  // ---- Act layer: simulation, consent facts, multi-device nonce, broadcast & logging --------
  async function simulateTx(k, p) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const from = o.from ? O().assertAddress(o.from, false) : (o.kind ? (await O()._resolveKeySpec(k, o)).address : undefined);
    const to = O().assertAddress(o.to, false);
    const value = o.valueWei != null ? BigInt(o.valueWei) : (o.value != null ? BigInt(o.value) : 0n);
    const data = o.data ? parseHexData(o.data, "data", MAX_RPC_BYTES) : "0x";
    const callObj = Object.assign({ to, value: toQtyHex(value), data }, from ? { from } : {});
    try {
      const retHex = await rpcCall(k, net, "eth_call", [callObj, "latest"]);
      const returnData = typeof retHex === "string" && HEX_DATA_RE.test(retHex) ? lc(retHex) : "0x";
      let gasEstimate = null;
      try {
        const gHex = await rpcCall(k, net, "eth_estimateGas", [callObj]);
        gasEstimate = parseQty(gHex, "eth_estimateGas").toString();
      } catch {}
      return { ok: true, reverted: false, reason: "", returnData, gasEstimate };
    } catch (e) {
      const revertData = e && typeof e.data === "string" && HEX_DATA_RE.test(e.data) ? lc(e.data) : "";
      const reason = revertData && revertData !== "0x" ? decodeRevert(revertData) : cleanErrText((e && e.message) || "Execution reverted");
      return { ok: false, reverted: true, reason, returnData: revertData, gasEstimate: null };
    }
  }

  // What only this file may say about an act. A caller that sends these along would be describing its
  // own request in the consent dialog, so they are dropped before anything is built.
  const OWN_WORDS = ["recipientAddress", "decoded", "approvalRecord", "replaces", "action", "strictTo"];
  const asked = (p) => { const o = Object.assign({}, obj(p)); for (const w of OWN_WORDS) delete o[w]; return o; };

  /** The dialog text: what leaves, to whom, where, at what cost; then what is known about it. */
  function buildConsentText(f) {
    const G = window.LT || {}, t = (en, hant, hans) => (G.Lang ? G.Lang.t(en, hant, hans) : en);
    const d = f.decoded || {}, token = lc(f.recipient) !== lc(f.to), call = f.call || {}, plain = !call.rawData || call.rawData === "0x";
    const amount = d.unlimited || call.unlimited ? t("no limit", "無上限", "无上限") + (d.symbol ? " " + d.symbol : "") : d.formatted || (d.tokenId != null ? (d.amount && d.amount !== "1" ? d.amount + " × " : "") + "#" + d.tokenId : "");
    const lines = [];
    if (/revoke$/.test(f.action)) lines.push(t("End this address's allowance", "終止這個位址的取用", "终止这个地址的取用"));
    else if (/approve$/.test(f.action)) lines.push(t("Allow this address to take", "允許這個位址取用", "允许这个地址取用") + ": " + amount);
    else if (f.action === "cancel") lines.push(t("Replace with nothing", "以空白取代", "以空白取代"));
    else lines.push(amount || f.valueFormatted);
    if (amount && f.valueWei !== "0" && d.formatted !== f.valueFormatted) lines.push("+ " + f.valueFormatted);
    lines.push(t("To", "給", "给") + ": " + f.recipient);
    if (token) lines.push(t("Contract", "合約", "合约") + ": " + f.to);
    lines.push(t("Network", "網絡", "网络") + ": " + f.network.name + " #" + f.network.chainId);
    lines.push(t("Fee at most", "費用上限", "费用上限") + ": " + f.feeCeilingFormatted);
    if (!d.kind && !plain) {
      lines.push(t("Program call", "呼叫程式", "调用程序") + ": " + (call.known ? call.signature || call.name : (call.selector || "?") + " · " + call.dataSize + " B"));
      if (call.known && call.args) for (const [ak, av] of Object.entries(call.args)) lines.push("  " + ak + ": " + (Array.isArray(av) ? av.join(",") : av));
      else lines.push("  " + call.rawData.slice(0, 138) + (call.rawData.length > 138 ? "…" : ""));
    }
    if (f.ref) lines.push("/" + f.ref);
    const SAY = {
      first_time: () => t("First time to this address", "首次使用這個位址", "首次使用这个地址"),
      simulation_failed: () => t("A trial run WOULD FAIL", "試行會失敗", "试行会失败") + ": " + f.simulation.reason,
      unknown_call: () => t("What this call does is not known here", "這裡不知道這個呼叫會做甚麼", "这里不知道这个调用会做什么"),
      unlimited_approval: () => t("No upper limit", "沒有上限", "没有上限"),
      lookalike: (w) => t("Looks like another known address, but is not the same", "與另一個已知位址相似，但並不相同", "与另一个已知地址相似，但并不相同") + ": " + (w.other || ""),
      contact_mismatch: (w) => t("Not the address this person has shown as theirs", "並非此人公開證明的位址", "并非此人公开证明的地址") + ": " + (w.other || ""),
    };
    const known = (f.warnings || []).map((w) => "· " + (SAY[w.code] ? SAY[w.code](w) : w.text));
    return lines.join("\n") + (known.length ? "\n\n" + known.join("\n") : "");
  }

  async function withNonceLock(k, lockKey, fn) {
    const s = st(k);
    const prev = s.nonceLocks.get(lockKey) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    s.nonceLocks.set(lockKey, prev.then(() => next));
    await prev;
    try { return await fn(); }
    finally {
      release();
      if (s.nonceLocks.get(lockKey) === next) s.nonceLocks.delete(lockKey);
    }
  }

  async function prepareAndSendTx(k, spec) {
    if (spec.kind === "watch") throw new Error("Watch-only address cannot sign");
    if (!spec.to) throw new Error("Contract deployment is not supported");
    const net = await requireEnabledNet(k, spec.net);
    const to = O().assertAddress(spec.to, spec.strictTo !== false);
    const resolved = await O()._resolveKeySpec(k, { kind: spec.kind, index: spec.index });
    const from = resolved.address;
    const valueWei = BigInt(spec.valueWei == null ? 0n : spec.valueWei);
    if (valueWei < 0n) throw new Error("Negative value");
    const data = spec.data ? parseHexData(spec.data, "data", MAX_RPC_BYTES) : "0x";
    const ref = normRefPath(spec.ref);
    const callInfo = decodeCalldata(data);
    const checkTarget = spec.recipientAddress || to;

    return withNonceLock(k, net.id + ":" + lc(from), async () => {
      const [sim, addrFacts, feeInfo, nonceInfo] = await Promise.all([
        simulateTx(k, { net: net.id, from, to, valueWei: valueWei.toString(), data }),
        checkAddress(k, { address: checkTarget, contactPub: spec.contactPub }),
        (spec.maxFeePerGas != null || spec.gasPrice != null) ? Promise.resolve(null) : readFees(k, { net: net.id }),
        spec.nonce != null ? Promise.resolve({ next: BigInt(spec.nonce).toString() }) : readNonce(k, { net: net.id, address: from }),
      ]);
      const nonce = BigInt(nonceInfo.next);
      const isLegacy = spec.gasPrice != null || (spec.maxFeePerGas == null && feeInfo && !feeInfo.eip1559);
      const gasPrice = isLegacy ? BigInt(spec.gasPrice != null ? spec.gasPrice : feeInfo.suggested.standard.gasPrice) : null;
      const maxPriorityFeePerGas = isLegacy ? null : BigInt(spec.maxPriorityFeePerGas != null ? spec.maxPriorityFeePerGas : feeInfo.suggested.standard.maxPriorityFeePerGas);
      const maxFeePerGas = isLegacy ? null : BigInt(spec.maxFeePerGas != null ? spec.maxFeePerGas : feeInfo.suggested.standard.maxFeePerGas);
      const estGas = sim.gasEstimate ? (BigInt(sim.gasEstimate) * 120n) / 100n : (data === "0x" ? 21000n : 120000n);
      const gasLimit = spec.gasLimit != null ? BigInt(spec.gasLimit) : (estGas < 21000n ? 21000n : estGas);
      const feeCeilingWei = gasLimit * (isLegacy ? gasPrice : maxFeePerGas);

      const warnings = addrFacts.warnings.slice();
      if (!sim.ok) warnings.push({ code: "simulation_failed", text: "Simulation failed: " + sim.reason });
      if (!callInfo.known) warnings.push({ code: "unknown_call", text: "Unknown contract call selector; raw calldata shown" });
      if (callInfo.unlimited) warnings.push({ code: "unlimited_approval", text: "Approval amount is maximum uint256 (unlimited)" });

      const consent = {
        kind: "act",
        action: spec.action,
        app: O().callerLabel(spec._by),
        key: resolved.kind,
        index: resolved.index,
        from, to,
        recipient: checkTarget,
        network: { id: net.id, chainId: net.chainId, name: net.name, unit: net.unit, decimals: net.decimals },
        valueWei: valueWei.toString(),
        valueFormatted: O().formatUnits(valueWei, net.decimals) + " " + net.unit,
        feeCeilingWei: feeCeilingWei.toString(),
        feeCeilingFormatted: O().formatUnits(feeCeilingWei, net.decimals) + " " + net.unit,
        gasLimit: gasLimit.toString(),
        type: isLegacy ? 0 : 2,
        gasPrice: isLegacy ? gasPrice.toString() : null,
        maxFeePerGas: isLegacy ? null : maxFeePerGas.toString(),
        maxPriorityFeePerGas: isLegacy ? null : maxPriorityFeePerGas.toString(),
        nonce: nonce.toString(),
        call: callInfo,
        decoded: spec.decoded || null,
        simulation: sim,
        addressBook: { firstTime: addrFacts.firstTime, contact: addrFacts.contact, contactMismatch: addrFacts.contactMismatch, lookalike: addrFacts.lookalike },
        warnings,
        ref,
      };
      consent.text = buildConsentText(consent);

      const txObj = isLegacy
        ? { type: 0, chainId: net.chainId, nonce, gasPrice, gasLimit, to, value: valueWei, data }
        : { type: 2, chainId: net.chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value: valueWei, data };

      const signed = await O()._actSignTx(k, { kind: resolved.kind, index: resolved.index, tx: txObj, consent });
      const rpcHash = await rpcCall(k, net, "eth_sendRawTransaction", [signed.raw]);
      const txHash = typeof rpcHash === "string" && HASH_RE.test(rpcHash) ? lc(rpcHash) : lc(signed.hash);
      const ts = nowMs();
      const entry = {
        v: 1, net: net.id, chainId: net.chainId, hash: txHash,
        kind: resolved.kind, index: resolved.index,
        from, to, value: valueWei.toString(), data,
        nonce: nonce.toString(), gasLimit: gasLimit.toString(), type: isLegacy ? 0 : 2,
        gasPrice: isLegacy ? gasPrice.toString() : null,
        maxFeePerGas: isLegacy ? null : maxFeePerGas.toString(),
        maxPriorityFeePerGas: isLegacy ? null : maxPriorityFeePerGas.toString(),
        action: spec.action, decoded: spec.decoded || callInfo,
        status: "pending", blockNumber: null, blockHash: null, gasUsed: null, effectiveGasPrice: null,
        replaces: spec.replaces || null, replacedBy: null, ref,
        deviceId: devIdOf(k), createdAt: ts, updatedAt: ts,
      };
      const lp = await writeLogEntry(k, entry);
      if (spec.nonce == null) {
        await writePrivateJSON(k, noncePath(k, net.id, from), {
          v: 1, net: net.id, chainId: net.chainId, address: from, nonce: nonce.toString(), hash: txHash, ts,
        }, "outer-nonce");
      }
      if (spec.approvalRecord) await recordApproval(k, net.id, Object.assign({ owner: from }, spec.approvalRecord));
      return { hash: txHash, net: net.id, chainId: net.chainId, from, to, nonce: nonce.toString(), status: "pending", logPath: lp, entry };
    });
  }

  // ---- Concrete acts: send, token, approve, revoke, nft, call, speedUp, cancel, sign --------
  async function tokenDecimalsFor(k, net, tokenAddr) {
    const list = await listTokens(k, { net: net.id });
    const hit = list.find((t) => lc(t.address) === lc(tokenAddr));
    if (hit) return hit;
    return readTokenMeta(k, net, tokenAddr);
  }

  function resolveRawAmount(o, decimals) {
    if (o.amountRaw != null && String(o.amountRaw).trim() !== "") {
      const n = BigInt(String(o.amountRaw).trim());
      if (n < 0n) throw new Error("Amount must be non-negative");
      return n;
    }
    if (o.amount != null && String(o.amount).trim() !== "") return O().parseUnits(o.amount, decimals);
    throw new Error("Exact amount or amountRaw is required");
  }

  async function actSend(k, p) {
    const o = asked(p);
    const net = await requireEnabledNet(k, o.net);
    const valueWei = o.valueWei != null ? BigInt(String(o.valueWei)) : O().parseUnits(o.amount, net.decimals);
    return prepareAndSendTx(k, Object.assign({}, o, {
      action: "send", valueWei, data: "0x",
      decoded: { kind: "native", amount: valueWei.toString(), formatted: O().formatUnits(valueWei, net.decimals) + " " + net.unit },
    }));
  }

  async function actSendToken(k, p) {
    const o = asked(p);
    const net = await requireEnabledNet(k, o.net);
    const token = O().assertAddress(o.token, true);
    const recipient = O().assertAddress(o.to, true);
    const meta = await tokenDecimalsFor(k, net, token);
    const rawAmt = resolveRawAmount(o, meta.decimals);
    const data = abiEncodeCall("transfer(address,uint256)", ["address", "uint256"], [recipient, rawAmt]);
    return prepareAndSendTx(k, Object.assign({}, o, {
      action: "erc20.transfer", to: token, recipientAddress: recipient, valueWei: 0n, data,
      decoded: { kind: "erc20.transfer", token, symbol: meta.symbol, decimals: meta.decimals, to: recipient, amount: rawAmt.toString(), formatted: O().formatUnits(rawAmt, meta.decimals) + " " + meta.symbol },
    }));
  }

  async function actApprove(k, p) {
    const o = asked(p);
    const net = await requireEnabledNet(k, o.net);
    const token = O().assertAddress(o.token, true);
    const spender = O().assertAddress(o.spender, true);
    const meta = await tokenDecimalsFor(k, net, token);
    const rawAmt = resolveRawAmount(o, meta.decimals);
    const data = abiEncodeCall("approve(address,uint256)", ["address", "uint256"], [spender, rawAmt]);
    return prepareAndSendTx(k, Object.assign({}, o, {
      action: "erc20.approve", to: token, recipientAddress: spender, valueWei: 0n, data,
      decoded: { kind: "erc20.approve", token, symbol: meta.symbol, decimals: meta.decimals, spender, amount: rawAmt.toString(), unlimited: rawAmt === O().MAX_UINT256 },
      approvalRecord: { standard: "erc20", contract: token, spender },
    }));
  }

  async function actRevoke(k, p) {
    const o = asked(p);
    const net = await requireEnabledNet(k, o.net);
    const standard = lc(o.standard || "erc20");
    const contract = O().assertAddress(o.token || o.contract, true);
    const spender = O().assertAddress(o.spender || o.operator, true);
    if (standard === "erc721" || standard === "erc1155") {
      const data = abiEncodeCall("setApprovalForAll(address,bool)", ["address", "bool"], [spender, false]);
      return prepareAndSendTx(k, Object.assign({}, o, {
        action: standard + ".revoke", to: contract, recipientAddress: spender, valueWei: 0n, data,
        decoded: { kind: standard + ".revoke", contract, operator: spender, approved: false },
        approvalRecord: { standard, contract, spender },
      }));
    }
    const data = abiEncodeCall("approve(address,uint256)", ["address", "uint256"], [spender, 0n]);
    return prepareAndSendTx(k, Object.assign({}, o, {
      action: "erc20.revoke", to: contract, recipientAddress: spender, valueWei: 0n, data,
      decoded: { kind: "erc20.revoke", token: contract, spender, amount: "0" },
      approvalRecord: { standard: "erc20", contract, spender },
    }));
  }

  async function actSendNft(k, p) {
    const o = asked(p);
    const contract = O().assertAddress(o.contract, true);
    const recipient = O().assertAddress(o.to, true);
    const standard = lc(o.standard || "erc721");
    const tokenId = BigInt(o.tokenId);
    if (tokenId < 0n) throw new Error("tokenId must be non-negative");
    const resolved = await O()._resolveKeySpec(k, { kind: o.kind, index: o.index });
    if (standard === "erc1155") {
      const qty = BigInt(o.amount != null ? o.amount : 1);
      if (qty <= 0n) throw new Error("ERC-1155 amount must be positive");
      const extraData = o.data ? parseHexData(o.data, "data", 4096) : "0x";
      const data = abiEncodeCall("safeTransferFrom(address,address,uint256,uint256,bytes)", ["address", "address", "uint256", "uint256", "bytes"], [resolved.address, recipient, tokenId, qty, extraData]);
      return prepareAndSendTx(k, Object.assign({}, o, {
        action: "erc1155.transfer", to: contract, recipientAddress: recipient, valueWei: 0n, data,
        decoded: { kind: "erc1155.transfer", contract, from: resolved.address, to: recipient, tokenId: tokenId.toString(), amount: qty.toString() },
      }));
    }
    const data = abiEncodeCall("safeTransferFrom(address,address,uint256)", ["address", "address", "uint256"], [resolved.address, recipient, tokenId]);
    return prepareAndSendTx(k, Object.assign({}, o, {
      action: "erc721.transfer", to: contract, recipientAddress: recipient, valueWei: 0n, data,
      decoded: { kind: "erc721.transfer", contract, from: resolved.address, to: recipient, tokenId: tokenId.toString() },
    }));
  }

  async function actCallContract(k, p) {
    const o = asked(p);
    if (!o.to || String(o.to).trim() === "" || String(o.to).trim() === "0x") {
      throw new Error("Contract deployment is not supported");
    }
    const data = o.data ? parseHexData(o.data, "data", MAX_RPC_BYTES) : "0x";
    const valueWei = o.valueWei != null ? BigInt(String(o.valueWei)) : (o.value != null ? BigInt(String(o.value)) : 0n);
    return prepareAndSendTx(k, Object.assign({}, o, { action: "call", valueWei, data }));
  }

  function bumpFee(prevStr, overrideVal, bumpPct) {
    const prev = BigInt(prevStr || "0");
    const pct = Math.max(10, Math.min(500, Number(bumpPct != null ? bumpPct : 15) | 0));
    const minNext = (prev * BigInt(100 + pct) + 99n) / 100n;
    const floor = prev + 1n;
    const computed = minNext > floor ? minNext : floor;
    if (overrideVal != null) {
      const ov = BigInt(String(overrideVal));
      if (ov < (prev * 110n + 99n) / 100n) throw new Error("Replacement fee must be at least 10% higher");
      return ov;
    }
    return computed;
  }

  async function replaceTx(k, p, mode) {
    const o = obj(p);
    const net = await requireEnabledNet(k, o.net);
    const oldHash = lc(String(o.hash || "").trim());
    if (!HASH_RE.test(oldHash)) throw new Error("Bad tx hash");
    const orig = await readLogEntry(k, net.id, oldHash);
    if (!orig) throw new Error("Original transaction not found in log");
    if (orig.status === "confirmed") throw new Error("Transaction already confirmed");
    const feePatch = orig.type === 0
      ? { gasPrice: bumpFee(orig.gasPrice, o.gasPrice, o.bumpPct).toString() }
      : {
          maxFeePerGas: bumpFee(orig.maxFeePerGas, o.maxFeePerGas, o.bumpPct).toString(),
          maxPriorityFeePerGas: bumpFee(orig.maxPriorityFeePerGas, o.maxPriorityFeePerGas, o.bumpPct).toString(),
        };
    const spec = Object.assign({
      net: net.id, kind: orig.kind, index: orig.index || 0, nonce: orig.nonce,
      replaces: oldHash, _by: o._by, ref: o.ref !== undefined ? o.ref : orig.ref,
    }, feePatch, mode === "cancel"
      ? { action: "cancel", to: orig.from, valueWei: 0n, data: "0x", gasLimit: 21000n, strictTo: false }
      : { action: "speedUp", to: orig.to, valueWei: BigInt(orig.value || "0"), data: orig.data || "0x", gasLimit: BigInt(orig.gasLimit || "21000"), strictTo: false }
    );
    const res = await prepareAndSendTx(k, spec);
    await writeLogEntry(k, Object.assign({}, orig, { status: "replaced", replacedBy: res.hash, updatedAt: nowMs() }));
    return res;
  }

  async function actSignMessage(k, p) {
    const o = obj(p);
    const net = o.net ? await requireEnabledNet(k, o.net) : null;
    const chk = O().validateText(o.text);
    if (!chk.ok) throw new Error(chk.why);
    const resolved = await O()._resolveKeySpec(k, { kind: o.kind, index: o.index });
    const consent = {
      kind: "sign", action: "signMessage", app: O().callerLabel(o._by),
      key: resolved.kind, index: resolved.index, address: resolved.address,
      network: net ? { id: net.id, chainId: net.chainId, name: net.name, unit: net.unit } : null,
      text: o.text,
    };
    return O()._actSignPersonal(k, { kind: resolved.kind, index: resolved.index, text: o.text, consent });
  }

  async function actSignTypedData(k, p) {
    const o = obj(p);
    const net = o.net ? await requireEnabledNet(k, o.net) : null;
    const expectedChainId = o.expectedChainId != null ? o.expectedChainId : (net ? net.chainId : null);
    const td = O().normTypedData(o.data);
    O().checkTypedStrings(td.types); O().checkTypedStrings(td.primaryType);
    O().checkTypedStrings(td.domain); O().checkTypedStrings(td.message);
    const analysis = O().analyzeTypedData(td, expectedChainId);
    const resolved = await O()._resolveKeySpec(k, { kind: o.kind, index: o.index });
    const warnings = [];
    if (analysis.spending) {
      warnings.push({
        code: "spending_" + analysis.spending.kind,
        text: `Typed data grants spending via ${analysis.spending.kind}` + (analysis.spending.unlimited ? " (UNLIMITED)" : ""),
      });
    }
    const consent = {
      kind: "signTyped", action: "signTypedData", app: O().callerLabel(o._by),
      key: resolved.kind, index: resolved.index, address: resolved.address,
      network: net ? { id: net.id, chainId: net.chainId, name: net.name, unit: net.unit } : null,
      primaryType: td.primaryType, domain: td.domain, domainChainId: analysis.domainChainId,
      spending: analysis.spending, message: td.message, warnings,
      text: O().formatTypedSummary(td, analysis),
    };
    return O()._actSignTyped(k, { kind: resolved.kind, index: resolved.index, data: td, expectedChainId, consent });
  }

  // ---- dApp side: gated per-(app, key, net, until) grants + EIP-1193 & EIP-6963 provider ----
  const PERM_PREFIX = ["os", "perm-outer"];
  const M_SWITCH_CHAIN = ["wal", "let"].join("") + "_switchEthereumChain";
  const EIP1193_READ = new Set([
    "eth_blockNumber", "eth_getBalance", "eth_call", "eth_estimateGas", "eth_getTransactionCount",
    "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_getBlockByNumber", "eth_getCode",
    "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getLogs",
  ]);
  const PROVIDER_ICON = "data:image/svg+xml;base64," + (typeof btoa === "function"
    ? btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#1c1f24"/><circle cx="32" cy="32" r="16" fill="none" stroke="#fff" stroke-width="5"/></svg>')
    : Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#1c1f24"/><circle cx="32" cy="32" r="16" fill="none" stroke="#fff" stroke-width="5"/></svg>').toString("base64"));

  function normAppKey(app) {
    const raw = typeof app === "string" ? app : (app && (app.key || (Array.isArray(app.path) ? app.path.join("/") : app.origin))) || "";
    const clean = String(raw).trim().replace(/^\/+/, "").replace(/[^a-z0-9._:/-]/gi, "");
    if (!clean || clean.length > 160) throw new Error("Invalid app identifier");
    return clean;
  }

  function normAppPath(app) {
    if (app && Array.isArray(app.path) && app.path.length) return app.path.slice();
    return normAppKey(app).split("/").filter(Boolean);
  }

  function rpcErr(code, msg) {
    const e = new Error(cleanErrText(msg));
    e.code = code;
    return e;
  }

  async function readAppGrant(k, appKey) {
    const rec = await k.local.get([...PERM_PREFIX, appKey]).catch(() => null);
    if (!rec || typeof rec !== "object" || rec.pub !== k.id.pubHex) return null;
    if (rec.until && Number(rec.until) > 0 && nowMs() > Number(rec.until)) return null;
    return rec;
  }

  async function listAppGrants(k) {
    const keys = await k.local.keys(PERM_PREFIX).catch(() => []);
    const out = [];
    for (const full of keys) {
      const segs = String(full).split("\n");
      const rec = await k.local.get(segs).catch(() => null);
      if (!rec || typeof rec !== "object" || rec.pub !== k.id.pubHex) continue;
      const expired = !!(rec.until && Number(rec.until) > 0 && nowMs() > Number(rec.until));
      out.push(Object.assign({}, rec, { expired }));
    }
    return out;
  }

  async function grantApp(k, p) {
    const o = obj(p);
    const appKey = normAppKey(o.app);
    const net = await requireEnabledNet(k, o.net);
    const resolved = await O()._resolveKeySpec(k, { kind: o.key || o.kind, index: o.index });
    const until = o.until != null ? Number(o.until) : (o.ttlMs != null ? nowMs() + Number(o.ttlMs) : 0);
    if (!Number.isFinite(until) || until < 0) throw new Error("Invalid until timestamp");
    await O().confirmOuter(k, {
      kind: "grant", action: "dapp.connect", app: "/" + appKey,
      key: resolved.kind, index: resolved.index, address: resolved.address,
      network: { id: net.id, chainId: net.chainId, name: net.name, unit: net.unit }, until,
      text: `Allow ${appKey}\nKey: ${resolved.kind}#${resolved.index} (${resolved.address})\nNetwork: ${net.name} (chainId ${net.chainId})\nUntil: ${until ? new Date(until).toISOString() : "manual revoke"}`,
    });
    const rec = {
      v: 1, pub: k.id.pubHex, app: appKey, key: resolved.kind, index: resolved.index,
      address: resolved.address, net: net.id, chainId: net.chainId, until, grantedAt: nowMs(),
    };
    await k.local.set([...PERM_PREFIX, appKey], rec);
    return rec;
  }

  async function revokeApp(k, p) {
    const appKey = normAppKey(typeof p === "string" ? p : obj(p).app);
    await k.local.del([...PERM_PREFIX, appKey]).catch(() => {});
    return { revoked: true, app: appKey };
  }

  async function gateAllowsOuter(k, appPath) {
    if (!L() || !L().Gate || typeof L().Gate.policy !== "function") return true;
    const pol = await L().Gate.policy(k, appPath).catch(() => null);
    return !(pol && pol.outer === "deny");
  }

  function decodePersonalMsgParam(raw) {
    const s = String(raw == null ? "" : raw);
    if (/^0x[0-9a-f]+$/i.test(s) && s.length % 2 === 0) return decUtf8.decode(fromHex(s));
    return s;
  }

  function createProvider(k, app) {
    const appKey = normAppKey(app);
    const appPath = normAppPath(app);
    const listeners = new Map();
    const emit = (ev, payload) => {
      const set = listeners.get(ev);
      if (set) for (const fn of [...set]) try { fn(payload); } catch {}
    };
    const needGrant = async () => {
      if (!(await gateAllowsOuter(k, appPath))) throw rpcErr(4100, "Outer access denied by Gate");
      const g = await readAppGrant(k, appKey);
      if (!g) throw rpcErr(4100, "Not authorized for this app");
      const net = await requireEnabledNet(k, g.net);
      return { g, net };
    };
    const provider = {
      isEusOuter: true,
      on(ev, fn) {
        if (typeof fn !== "function") return provider;
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(fn);
        return provider;
      },
      removeListener(ev, fn) {
        const set = listeners.get(ev);
        if (set) set.delete(fn);
        return provider;
      },
      async request(arg) {
        const req = obj(arg);
        const method = String(req.method || "").trim();
        const params = Array.isArray(req.params) ? req.params : [];
        if (method === "eth_sign") throw rpcErr(4200, "Raw eth_sign blind signing is disabled");
        if (method === "eth_accounts") {
          if (!(await gateAllowsOuter(k, appPath))) return [];
          const g = await readAppGrant(k, appKey);
          return g ? [g.address] : [];
        }
        if (method === "eth_requestAccounts") {
          if (!(await gateAllowsOuter(k, appPath))) throw rpcErr(4100, "Outer access denied by Gate");
          const g = await readAppGrant(k, appKey);
          if (!g) throw rpcErr(4100, "App requires explicit OS outer grant (app, key, network, until)");
          emit("connect", { chainId: toQtyHex(g.chainId) });
          return [g.address];
        }
        const { g, net } = await needGrant();
        if (method === "eth_chainId") return toQtyHex(net.chainId);
        if (method === "net_version") return String(net.chainId);
        if (method === M_SWITCH_CHAIN) {
          const wantHex = obj(params[0]).chainId;
          const wantId = Number(parseQty(wantHex, "chainId"));
          const all = await listNets(k);
          const target = all.find((n) => n.chainId === wantId && n.enabled);
          if (!target) throw rpcErr(4902, "Requested chain is not enabled");
          const next = await grantApp(k, { app: appKey, key: g.key, index: g.index, net: target.id, until: g.until });
          emit("chainChanged", toQtyHex(next.chainId));
          return null;
        }
        if (EIP1193_READ.has(method)) {
          if (method === "eth_getLogs") {
            const flt = obj(params[0]);
            if (flt.fromBlock && flt.toBlock && HEX_QTY_RE.test(flt.fromBlock) && HEX_QTY_RE.test(flt.toBlock)) {
              const diff = BigInt(flt.toBlock) - BigInt(flt.fromBlock);
              if (diff < 0n || diff > MAX_LOG_RANGE) throw rpcErr(-32602, "eth_getLogs range exceeds limit");
            }
          }
          return rpcCall(k, net, method, params);
        }
        if (method === "personal_sign") {
          const p0 = params[0], p1 = params[1];
          const isAddr0 = /^0x[0-9a-fA-F]{40}$/.test(String(p0 || ""));
          const addrArg = isAddr0 ? p0 : p1;
          const msgRaw = isAddr0 ? p1 : p0;
          if (addrArg && lc(addrArg) !== lc(g.address)) throw rpcErr(4100, "Signer address does not match granted key");
          const res = await actSignMessage(k, { kind: g.key, index: g.index, net: net.id, text: decodePersonalMsgParam(msgRaw), _by: appPath });
          return res.sig;
        }
        if (method === "eth_signTypedData_v4") {
          const [addrArg, dataRaw] = params;
          if (addrArg && lc(addrArg) !== lc(g.address)) throw rpcErr(4100, "Signer address does not match granted key");
          const res = await actSignTypedData(k, { kind: g.key, index: g.index, net: net.id, data: dataRaw, expectedChainId: net.chainId, _by: appPath });
          return res.sig;
        }
        if (method === "eth_sendTransaction") {
          const tx = obj(params[0]);
          if (tx.from && lc(tx.from) !== lc(g.address)) throw rpcErr(4100, "Sender address does not match granted key");
          if (!tx.to || String(tx.to).trim() === "" || String(tx.to).trim() === "0x") throw rpcErr(4200, "Contract deployment is not supported");
          const res = await prepareAndSendTx(k, {
            net: net.id, kind: g.key, index: g.index, action: "dapp.tx", _by: appPath,
            to: tx.to, strictTo: false,
            valueWei: tx.value != null ? parseQty(tx.value, "value").toString() : "0",
            data: tx.data || tx.input || "0x",
            gasLimit: (tx.gas || tx.gasLimit) != null ? parseQty(tx.gas || tx.gasLimit, "gas").toString() : undefined,
            maxFeePerGas: tx.maxFeePerGas != null ? parseQty(tx.maxFeePerGas, "maxFeePerGas").toString() : undefined,
            maxPriorityFeePerGas: tx.maxPriorityFeePerGas != null ? parseQty(tx.maxPriorityFeePerGas, "maxPriorityFeePerGas").toString() : undefined,
            gasPrice: tx.gasPrice != null ? parseQty(tx.gasPrice, "gasPrice").toString() : undefined,
          });
          return res.hash;
        }
        throw rpcErr(4200, "Unsupported method: " + method);
      },
    };
    return Object.freeze(provider);
  }

  function announceProvider(provider, targetWin) {
    const w = targetWin || (typeof window !== "undefined" ? window : null);
    if (!w || typeof w.dispatchEvent !== "function" || typeof CustomEvent !== "function") return () => {};
    const info = Object.freeze({ uuid: "e5f1a8d2-4c3b-4a9e-8b2d-7c6f5e4d3c2b", name: "EUS Outer Key", icon: PROVIDER_ICON, rdns: "org.eus.outer" });
    const detail = Object.freeze({ info, provider });
    const announce = () => w.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    const onReq = () => announce();
    if (typeof w.addEventListener === "function") w.addEventListener("eip6963:requestProvider", onReq);
    announce();
    return () => { if (typeof w.removeEventListener === "function") w.removeEventListener("eip6963:requestProvider", onReq); };
  }

  // ---- Mount into kernel's `outer` service (extends core/outer.js) --------------------------
  async function mount(k) {
    const s = st(k);
    if (!s.ready) s.ready = ensurePrivateLaw(k).catch(() => {});
    await s.ready;
    const prev = (k._svc && k._svc.get("outer")) || {};
    const api = Object.assign({}, prev, {
      nets: () => listNets(k),
      setNet: (p) => setNet(k, p),
      removeNet: (p) => removeNet(k, p),
      balance: (p) => readBalance(k, p),
      tokens: (p) => listTokens(k, p),
      addToken: (p) => addToken(k, p),
      removeToken: (p) => removeToken(k, p),
      tokenBalances: (p) => readTokenBalances(k, p),
      nfts: (p) => listNfts(k, p),
      addNft: (p) => addNft(k, p),
      removeNft: (p) => removeNft(k, p),
      nftOwnership: (p) => readNftOwnership(k, p),
      fees: (p) => readFees(k, p),
      nonce: (p) => readNonce(k, p),
      receipt: (p) => readReceipt(k, p),
      follow: (p) => followTx(k, p),
      history: (p) => listHistory(k, p),
      scanLogs: (p) => scanLogs(k, p),
      approvals: (p) => listApprovals(k, p),
      simulate: (p) => simulateTx(k, p),
      send: (p) => actSend(k, p),
      sendToken: (p) => actSendToken(k, p),
      approve: (p) => actApprove(k, p),
      revoke: (p) => actRevoke(k, p),
      sendNft: (p) => actSendNft(k, p),
      callContract: (p) => actCallContract(k, p),
      speedUp: (p) => replaceTx(k, p, "speedUp"),
      cancel: (p) => replaceTx(k, p, "cancel"),
      signMessage: (p) => actSignMessage(k, p),
      signTypedData: (p) => actSignTypedData(k, p),
      publishProof: (p) => publishProof(k, p),
      contacts: () => listContacts(k),
      checkAddress: (p) => checkAddress(k, p),
      linkRef: (p) => linkRef(k, p),
      byRef: (p) => findByRef(k, p),
      grantApp: (p) => grantApp(k, p),
      revokeApp: (p) => revokeApp(k, p),
      appGrants: () => listAppGrants(k),
    });
    k.svc("outer", api, {
      nets: { hint: "list networks (all shipped public ones disabled by default)", sig: "", readOnly: true },
      setNet: { hint: "enable/disable/add network {id, chainId?, name?, rpc?, unit?, decimals?, explorer?, enabled?}", sig: "<json>" },
      removeNet: { hint: "remove custom network or disable builtin {id}", sig: "<json>" },
      balance: { hint: "native balance {net, address? | kind, index?}", sig: "<json>", readOnly: true },
      tokens: { hint: "listed ERC-20 tokens on a network {net}", sig: "<json>", readOnly: true },
      addToken: { hint: "add ERC-20 token by address, reads symbol/name/decimals safely {net, address}", sig: "<json>" },
      removeToken: { hint: "remove ERC-20 token {net, address}", sig: "<json>" },
      tokenBalances: { hint: "ERC-20 balances for listed tokens {net, address? | kind, index?}", sig: "<json>", readOnly: true },
      nfts: { hint: "listed ERC-721/1155 items {net}", sig: "<json>", readOnly: true },
      addNft: { hint: "add ERC-721/1155 item {net, address, tokenId, standard?}", sig: "<json>" },
      removeNft: { hint: "remove ERC-721/1155 item {net, address, tokenId}", sig: "<json>" },
      nftOwnership: { hint: "check ERC-721/1155 ownership {net, address? | kind, index?}", sig: "<json>", readOnly: true },
      fees: { hint: "EIP-1559 and legacy fee estimates {net}", sig: "<json>", readOnly: true },
      nonce: { hint: "next nonce combining RPC + own devices {net, address? | kind, index?}", sig: "<json>", readOnly: true },
      receipt: { hint: "fetch tx receipt {net, hash}", sig: "<json>", readOnly: true },
      follow: { hint: "follow tx receipt, update private log, detect reorgs {net, hash}", sig: "<json>" },
      history: { hint: "signed private tx log under key/<me>/outer/log {net?, address?, limit?}", sig: "<json>", readOnly: true },
      scanLogs: { hint: "bounded on-demand eth_getLogs transfer scan {net, fromBlock, toBlock?, includeNative?}", sig: "<json>", readOnly: true },
      approvals: { hint: "list live ERC-20/721/1155 approvals {net, address?, scan?, fromBlock?, toBlock?}", sig: "<json>", readOnly: true },
      simulate: { hint: "simulate call via eth_call + estimateGas {net, from?, to, valueWei?, data?}", sig: "<json>", readOnly: true },
      send: { hint: "send native coin via OS consent {net, kind, index?, to, amount|valueWei, ref?}", sig: "<json>" },
      sendToken: { hint: "send ERC-20 token via OS consent {net, kind, index?, token, to, amount|amountRaw, ref?}", sig: "<json>" },
      approve: { hint: "approve exact ERC-20 allowance via OS consent {net, kind, index?, token, spender, amount|amountRaw}", sig: "<json>" },
      revoke: { hint: "revoke ERC-20 or ERC-721/1155 approval via OS consent {net, kind, index?, token|contract, spender, standard?}", sig: "<json>" },
      sendNft: { hint: "transfer ERC-721/1155 via OS consent {net, kind, index?, contract, standard, to, tokenId, amount?}", sig: "<json>" },
      callContract: { hint: "generic contract call (ABI decoded or unknown call) via OS consent {net, kind, index?, to, data, valueWei?, ref?}", sig: "<json>" },
      speedUp: { hint: "speed up pending tx with same nonce + bumped fee {net, hash, bumpPct?}", sig: "<json>" },
      cancel: { hint: "cancel pending tx with 0-value self-send at same nonce {net, hash, bumpPct?}", sig: "<json>" },
      signMessage: { hint: "EIP-191 sign via OS consent {kind, index?, text, net?}", sig: "<json>" },
      signTypedData: { hint: "EIP-712 sign with domain, chain check, and spending grant labels {kind, index?, data, net?}", sig: "<json>" },
      publishProof: { hint: "publish or unpublish outer proof on profile/<me>/outer/proof {kind, index?, on?}", sig: "<json>" },
      contacts: { hint: "contacts with verified outer proofs", sig: "", readOnly: true },
      checkAddress: { hint: "factual address check: firstTime, contactMismatch, lookalike {address, contactPub?}", sig: "<json>", readOnly: true },
      linkRef: { hint: "attach EUS matter/bond flow ref path to a log entry {net, hash, ref}", sig: "<json>" },
      byRef: { hint: "find outer log entries referencing an EUS path {ref}", sig: "<json>", readOnly: true },
      grantApp: { hint: "grant dApp/guest app access {app, key, index?, net, until|ttlMs?}", sig: "<json>" },
      revokeApp: { hint: "revoke dApp/guest app access {app}", sig: "<json>" },
      appGrants: { hint: "list dApp/guest app outer grants", sig: "", readOnly: true },
    });
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    OuterNet: {
      mount, SHIPPED_NETS, MAX_RPC_BYTES, MAX_LOG_RANGE,
      validateUrl, isLocalOrLanHost, selectorOf, topicOf, abiEncodeCall, abiDecode,
      decodeCalldata, decodeRevert, cleanMetaString, isLookalike,
      createProvider, announceProvider, ensurePrivateLaw,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/outer-net.js", __lt_core_outer_net);
})();
