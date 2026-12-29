// core/outer.js — secp256k1 outer key for software that only speaks EIP-55 addresses.
//
// Two kinds, both complete on every device where the same EUS identity signs in:
// - carry: HKDF-SHA256 of the identity seed. The same identity derives the same key on every
//   device automatically; no secret is stored on disk.
// - words: 12 English BIP39 words (128-bit entropy) -> BIP32 m/44'/60'/0'/0/0. Shown once on
//   creation, restorable here or in any standard software. Stored device-locally in k.local
//   (never synced, never in the signed ledger), wrapped with a non-extractable WebCrypto
//   AES-GCM-256 CryptoKey kept in IndexedDB.
//
// Legacy `local` records (raw 32-byte random keys created before `words`) remain usable under
// `words`; reveal() shows their raw hex secret and notes factually that no 12 words exist.
//
// Scope: EIP-191 personal_sign, EIP-712 typed data, and EIP-1559 type-2 transaction signing.
// No network, no RPC, no broadcasting.
(function __lt_core_outer() {
  const TEXT_MAX = 4000;
  // Reject C0 controls except LF (\n), DEL/C1 controls, and Unicode BiDi override/isolate marks.
  const BAD_CHARS_RE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
  const OWN_DOMAIN = "eus-outer-own/1\n";
  const ETH_PATH_PREFIX = "m/44'/60'/0'/0/";
  const ETH_PATH = ETH_PATH_PREFIX + "0";
  const STORE_KEY = ["outer", "key"];
  const WRAP_KEY = ["outer", "wrap"];
  const ACCTS_KEY = ["outer", "accounts"];
  const WATCH_KEY = ["outer", "watch"];
  const KINDS = ["carry", "words"];
  const MAX_UINT256 = (1n << 256n) - 1n;
  const MAX_UINT160 = (1n << 160n) - 1n;
  const CHAIN_UNIT = {
    1: "ETH", 10: "ETH", 56: "BNB", 100: "xDAI", 137: "POL",
    324: "ETH", 8453: "ETH", 42161: "ETH", 43114: "AVAX", 59144: "ETH", 11155111: "ETH",
  };

  const L = () => window.LT;
  const noble = () => (L() && L()._noble) || null;
  const hasWebCrypto = () => !!(typeof crypto !== "undefined" && crypto.subtle && typeof crypto.getRandomValues === "function");
  const isSupported = () => !!(
    noble() && noble().secp256k1 && noble().keccak_256 && noble().bip39 && noble().bip32 && noble().english && hasWebCrypto()
  );

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const utf8 = (s) => enc.encode(String(s));
  const hex = (b) => {
    let s = "";
    for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
    return s;
  };
  const unhex = (s) => {
    const clean = String(s || "").replace(/^0x/i, "");
    if (!/^[0-9a-f]*$/i.test(clean) || clean.length % 2) throw new Error("Bad hex");
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const concat = (...parts) => {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  };
  const bytesToBigInt = (b) => {
    let n = 0n;
    for (let i = 0; i < b.length; i++) n = (n << 8n) | BigInt(b[i]);
    return n;
  };
  const bigIntToMinBytes = (n) => {
    if (n < 0n) throw new Error("Negative integer");
    if (n === 0n) return new Uint8Array(0);
    let h = n.toString(16);
    if (h.length % 2) h = "0" + h;
    return unhex(h);
  };
  const bigIntToFixedBytes = (n, len) => {
    if (n < 0n) throw new Error("Negative integer");
    const h = n.toString(16);
    if (h.length > len * 2) throw new Error("Integer overflow");
    return unhex(h.padStart(len * 2, "0"));
  };
  const toUintBigInt = (v, label) => {
    if (typeof v === "bigint") {
      if (v < 0n) throw new Error(label + " must be non-negative");
      return v;
    }
    if (typeof v === "number") {
      if (!Number.isSafeInteger(v) || v < 0) throw new Error("Invalid " + label);
      return BigInt(v);
    }
    if (typeof v === "string") {
      const s = v.trim();
      if (/^0x[0-9a-f]+$/i.test(s) || /^\d+$/.test(s)) return BigInt(s);
    }
    throw new Error("Invalid " + label);
  };
  const toSignedBigInt = (v, label) => {
    if (typeof v === "bigint") return v;
    if (typeof v === "number") {
      if (!Number.isSafeInteger(v)) throw new Error("Invalid " + label);
      return BigInt(v);
    }
    if (typeof v === "string") {
      const s = v.trim();
      if (/^-?(0x[0-9a-f]+|\d+)$/i.test(s)) {
        return s.startsWith("-") ? -BigInt(s.slice(1)) : BigInt(s);
      }
    }
    throw new Error("Invalid " + label);
  };
  const toBytesVal = (v, label) => {
    if (v instanceof Uint8Array) return v;
    if (typeof v === "string") {
      const s = v.trim();
      if (!s || s === "0x" || s === "0X") return new Uint8Array(0);
      if (/^0x[0-9a-f]*$/i.test(s)) {
        const body = s.slice(2);
        return unhex(body.length % 2 ? "0" + body : body);
      }
    }
    throw new Error("Invalid " + label);
  };
  const formatUnits = (wei, decimals) => {
    const d = decimals == null ? 18 : decimals;
    const neg = wei < 0n;
    const v = neg ? -wei : wei;
    const base = 10n ** BigInt(d);
    const whole = v / base;
    const frac = (v % base).toString().padStart(d, "0").replace(/0+$/, "");
    return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
  };
  const parseUnits = (val, decimals) => {
    const d = decimals == null ? 18 : Number(decimals);
    if (!Number.isInteger(d) || d < 0 || d > 36) throw new Error("Bad decimals");
    const s = String(val == null ? "" : val).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("Amount must be a non-negative decimal string");
    const [whole, frac = ""] = s.split(".");
    if (frac.length > d) throw new Error("Too many fractional digits");
    return BigInt(whole) * (10n ** BigInt(d)) + BigInt((frac + "0".repeat(d)).slice(0, d) || "0");
  };

  /** EIP-55 mixed-case checksum address from 20-byte address or hex string. */
  function checksumAddress(rawHex) {
    const n = noble();
    const low = String(rawHex || "").replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(low)) throw new Error("Bad address");
    const h = hex(n.keccak_256(utf8(low)));
    let out = "0x";
    for (let i = 0; i < 40; i++) {
      const ch = low[i];
      out += (ch >= "a" && ch <= "f" && parseInt(h[i], 16) >= 8) ? ch.toUpperCase() : ch;
    }
    return out;
  }

  /** Validate 0x + 40 hex address; rejects bad mixed-case checksum, or requires exact EIP-55 when strict=true. */
  function assertAddress(raw, strict = true) {
    const s = String(raw == null ? "" : raw).trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(s)) throw new Error("Bad address format");
    const chk = checksumAddress(s);
    if (strict) {
      if (s !== chk) throw new Error("Address checksum mismatch");
      return chk;
    }
    const body = s.slice(2);
    const hasLo = /[a-f]/.test(body), hasHi = /[A-F]/.test(body);
    if (hasLo && hasHi && s !== chk) throw new Error("Address checksum mismatch");
    return chk;
  }

  /** Derive EIP-55 address from a 33/65-byte secp256k1 public key or 32-byte secret key. */
  function addressFromPublicKey(pubBytes) {
    const n = noble();
    const uncomp = pubBytes.length === 65 ? pubBytes : n.secp256k1.Point.fromBytes(pubBytes).toBytes(false);
    const digest = n.keccak_256(uncomp.subarray(1));
    return checksumAddress(hex(digest.subarray(12)));
  }
  function addressFromSecret(secret) {
    const n = noble();
    return addressFromPublicKey(n.secp256k1.getPublicKey(secret, false));
  }

  /** Validate signable text: printable UTF-8, <=4000 chars, no control/BiDi characters. */
  function validateText(text) {
    if (typeof text !== "string") return { ok: false, why: "Text must be a string" };
    if (!text.length) return { ok: false, why: "Text cannot be empty" };
    if (text.length > TEXT_MAX) return { ok: false, why: "Text exceeds 4000 characters" };
    if (BAD_CHARS_RE.test(text)) return { ok: false, why: "Control or BiDi characters are not allowed" };
    return { ok: true };
  }

  // ---- EIP-191 personal_sign ----------------------------------------------------------------
  /** EIP-191 digest: keccak256("\x19Ethereum Signed Message:\n" + len(utf8(text)) + utf8(text)). */
  function eip191Digest(text) {
    const n = noble();
    const body = utf8(text);
    const prefix = utf8("\x19Ethereum Signed Message:\n" + body.length);
    return n.keccak_256(concat(prefix, body));
  }

  async function signDigest(secret, digest) {
    const n = noble();
    const raw = await n.secp256k1.signAsync(digest, secret, { prehash: false, format: "recovered" });
    const rec = raw[0];
    const r = raw.subarray(1, 33);
    const s = raw.subarray(33, 65);
    const v = rec + 27;
    return "0x" + hex(r) + hex(s) + v.toString(16).padStart(2, "0");
  }

  async function recoverDigest(digest, sigHex) {
    const n = noble();
    const b = unhex(sigHex);
    if (b.length !== 65) throw new Error("Bad signature length");
    const r = b.subarray(0, 32);
    const s = b.subarray(32, 64);
    const vRaw = b[64];
    const rec = vRaw === 27 || vRaw === 28 ? vRaw - 27 : (vRaw === 0 || vRaw === 1 ? vRaw : -1);
    if (rec < 0) throw new Error("Bad recovery id");
    const recovered = new Uint8Array(65);
    recovered[0] = rec;
    recovered.set(r, 1);
    recovered.set(s, 33);
    const pub = await n.secp256k1.recoverPublicKeyAsync(recovered, digest, { prehash: false });
    return addressFromPublicKey(pub);
  }

  async function signPersonal(secret, text) {
    return signDigest(secret, eip191Digest(text));
  }
  async function recoverPersonal(text, sigHex) {
    return recoverDigest(eip191Digest(text), sigHex);
  }

  // ---- EIP-712 typed structured data --------------------------------------------------------
  const DOMAIN_FIELDS = [
    ["name", "string"],
    ["version", "string"],
    ["chainId", "uint256"],
    ["verifyingContract", "address"],
    ["salt", "bytes32"],
  ];

  function normTypedData(raw) {
    const d = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("Typed data must be an object");
    if (!d.types || typeof d.types !== "object" || Array.isArray(d.types)) throw new Error("Typed data requires types");
    const primaryType = String(d.primaryType || "");
    if (!primaryType) throw new Error("Typed data requires primaryType");
    const domain = d.domain && typeof d.domain === "object" && !Array.isArray(d.domain) ? d.domain : {};
    const message = d.message && typeof d.message === "object" && !Array.isArray(d.message) ? d.message : {};
    const types = Object.assign({}, d.types);
    if (!types.EIP712Domain) {
      types.EIP712Domain = DOMAIN_FIELDS.filter(([k]) => domain[k] !== undefined).map(([name, type]) => ({ name, type }));
    }
    if (!Array.isArray(types[primaryType])) throw new Error("Unknown primaryType: " + primaryType);
    return { types, primaryType, domain, message };
  }

  function findTypeDeps(primaryType, types, found) {
    const base = primaryType.replace(/\[\d*\]$/, "");
    if (found.has(base) || !Array.isArray(types[base])) return;
    found.add(base);
    for (const f of types[base]) {
      if (!f || typeof f.type !== "string" || typeof f.name !== "string") throw new Error("Bad EIP-712 field");
      findTypeDeps(f.type, types, found);
    }
  }

  function eip712EncodeType(primaryType, types) {
    const deps = new Set();
    findTypeDeps(primaryType, types, deps);
    deps.delete(primaryType);
    const ordered = [primaryType, ...[...deps].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
    return ordered.map((t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(",")})`).join("");
  }

  function eip712TypeHash(primaryType, types) {
    return noble().keccak_256(utf8(eip712EncodeType(primaryType, types)));
  }

  function eip712EncodeValue(type, value, types, depth) {
    if (depth > 32) throw new Error("Typed data nesting too deep");
    const n = noble();
    const arrM = /^(.*)\[(\d*)\]$/.exec(type);
    if (arrM) {
      if (!Array.isArray(value)) throw new Error("Expected array for " + type);
      if (arrM[2] && value.length !== Number(arrM[2])) throw new Error("Array length mismatch for " + type);
      const chunks = value.map((item) => eip712EncodeValue(arrM[1], item, types, depth + 1));
      return n.keccak_256(concat(...chunks));
    }
    if (Array.isArray(types[type])) {
      return eip712HashStruct(type, value, types, depth + 1);
    }
    if (type === "string") {
      if (typeof value !== "string") throw new Error("Expected string");
      return n.keccak_256(utf8(value));
    }
    if (type === "bytes") {
      return n.keccak_256(toBytesVal(value, "bytes"));
    }
    if (type === "bool") {
      const out = new Uint8Array(32);
      out[31] = value ? 1 : 0;
      return out;
    }
    if (type === "address") {
      const addr = checksumAddress(String(value || ""));
      const b = unhex(addr);
      const out = new Uint8Array(32);
      out.set(b, 12);
      return out;
    }
    const bm = /^bytes(\d+)$/.exec(type);
    if (bm) {
      const m = Number(bm[1]);
      if (m < 1 || m > 32) throw new Error("Invalid type: " + type);
      const b = toBytesVal(value, type);
      if (b.length > m) throw new Error(type + " exceeds " + m + " bytes");
      const out = new Uint8Array(32);
      out.set(b, 0);
      return out;
    }
    const um = /^uint(\d*)$/.exec(type);
    if (um) {
      const bits = um[1] ? Number(um[1]) : 256;
      if (bits < 8 || bits > 256 || bits % 8 !== 0) throw new Error("Invalid type: " + type);
      const v = toUintBigInt(value, type);
      if (v >= (1n << BigInt(bits))) throw new Error(type + " overflow");
      return bigIntToFixedBytes(v, 32);
    }
    const im = /^int(\d*)$/.exec(type);
    if (im) {
      const bits = im[1] ? Number(im[1]) : 256;
      if (bits < 8 || bits > 256 || bits % 8 !== 0) throw new Error("Invalid type: " + type);
      const v = toSignedBigInt(value, type);
      const half = 1n << BigInt(bits - 1);
      if (v < -half || v >= half) throw new Error(type + " overflow");
      const twoc = v < 0n ? (1n << 256n) + v : v;
      return bigIntToFixedBytes(twoc, 32);
    }
    throw new Error("Unsupported EIP-712 type: " + type);
  }

  function eip712HashStruct(primaryType, data, types, depth = 0) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Expected object for " + primaryType);
    const parts = [eip712TypeHash(primaryType, types)];
    for (const f of types[primaryType]) {
      if (data[f.name] === undefined) throw new Error("Missing field " + primaryType + "." + f.name);
      parts.push(eip712EncodeValue(f.type, data[f.name], types, depth + 1));
    }
    return noble().keccak_256(concat(...parts));
  }

  function eip712Digest(rawData) {
    const { types, primaryType, domain, message } = normTypedData(rawData);
    const domainSep = eip712HashStruct("EIP712Domain", domain, types);
    const msgHash = primaryType === "EIP712Domain" ? new Uint8Array(0) : eip712HashStruct(primaryType, message, types);
    return noble().keccak_256(concat(new Uint8Array([0x19, 0x01]), domainSep, msgHash));
  }

  async function signTypedData(secret, data) {
    return signDigest(secret, eip712Digest(data));
  }
  async function recoverTypedData(data, sigHex) {
    return recoverDigest(eip712Digest(data), sigHex);
  }

  /** Reject control/BiDi characters anywhere in strings shown during EIP-712 confirmation. */
  function checkTypedStrings(v, depth = 0) {
    if (depth > 32) throw new Error("Typed data nesting too deep");
    if (typeof v === "string") {
      if (BAD_CHARS_RE.test(v)) throw new Error("Control or BiDi characters are not allowed");
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) checkTypedStrings(x, depth + 1);
      return;
    }
    if (v && typeof v === "object" && !(v instanceof Uint8Array)) {
      for (const [k, x] of Object.entries(v)) {
        if (BAD_CHARS_RE.test(k)) throw new Error("Control or BiDi characters are not allowed");
        checkTypedStrings(x, depth + 1);
      }
    }
  }

  function formatTypedValue(v, indent = "") {
    if (v instanceof Uint8Array) return "0x" + hex(v);
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
    if (v == null) return "";
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      return "\n" + v.map((item, i) => `${indent}  [${i}]: ${formatTypedValue(item, indent + "  ")}`).join("\n");
    }
    if (typeof v === "object") {
      const entries = Object.entries(v);
      if (!entries.length) return "{}";
      return "\n" + entries.map(([k, val]) => `${indent}  ${k}: ${formatTypedValue(val, indent + "  ")}`).join("\n");
    }
    return String(v);
  }

  /** Detect EIP-712 spending grants (permit, permit2, setApprovalForAll) and check domain chainId. */
  function analyzeTypedData(td, expectedChainId) {
    const dom = td.domain || {};
    const msg = td.message || {};
    const pt = String(td.primaryType || "");
    const ptLow = pt.toLowerCase();
    const domNameLow = String(dom.name || "").toLowerCase();
    let domainChainId = null;
    if (dom.chainId !== undefined && dom.chainId !== null && dom.chainId !== "") {
      domainChainId = toUintBigInt(dom.chainId, "domain.chainId").toString();
      if (expectedChainId != null && toUintBigInt(expectedChainId, "expectedChainId").toString() !== domainChainId) {
        throw new Error(`Typed data chainId mismatch: expected ${expectedChainId}, got ${domainChainId}`);
      }
    }
    let spending = null;
    const safeUintStr = (v) => { try { return toUintBigInt(v, "amount").toString(); } catch { return ""; } };
    const safeAddr = (v) => { try { return checksumAddress(String(v || "")); } catch { return ""; } };
    if (ptLow === "permit" || (msg.spender !== undefined && (msg.value !== undefined || msg.allowed !== undefined))) {
      const amt = msg.value !== undefined ? safeUintStr(msg.value) : (msg.allowed ? "unlimited" : "0");
      spending = {
        kind: "permit",
        spender: safeAddr(msg.spender),
        token: safeAddr(dom.verifyingContract),
        amount: amt,
        unlimited: amt === MAX_UINT256.toString() || msg.allowed === true,
        deadline: msg.deadline !== undefined ? safeUintStr(msg.deadline) : (msg.expiry !== undefined ? safeUintStr(msg.expiry) : ""),
      };
    } else if (/^permit(single|batch|transferfrom|batchtransferfrom|witnesstransferfrom)$/.test(ptLow) || domNameLow === "permit2") {
      const det = msg.details || msg.permitted || null;
      const amt = det && !Array.isArray(det) && det.amount !== undefined ? safeUintStr(det.amount) : "";
      spending = {
        kind: "permit2",
        primaryType: pt,
        spender: safeAddr(msg.spender),
        token: det && !Array.isArray(det) ? safeAddr(det.token) : "",
        amount: amt,
        unlimited: amt === MAX_UINT160.toString() || amt === MAX_UINT256.toString(),
        deadline: msg.sigDeadline !== undefined ? safeUintStr(msg.sigDeadline) : "",
      };
    } else if (ptLow.includes("approvalforall") || msg.approved === true || (msg.operator !== undefined && msg.approved !== undefined)) {
      spending = {
        kind: "setApprovalForAll",
        operator: safeAddr(msg.operator || msg.spender),
        approved: !!msg.approved,
        contract: safeAddr(dom.verifyingContract),
      };
    }
    return {
      primaryType: pt,
      domain: dom,
      domainChainId,
      verifyingContract: dom.verifyingContract ? safeAddr(dom.verifyingContract) : "",
      spending,
    };
  }

  function formatTypedSummary(td, analysis) {
    const a = analysis || analyzeTypedData(td);
    const lines = [`Type: ${td.primaryType}`];
    if (a.spending) {
      const sp = a.spending;
      if (sp.kind === "setApprovalForAll") {
        lines.push(`Spending grant: setApprovalForAll (${sp.approved ? "grant" : "revoke"} operator ${sp.operator || "unknown"})`);
      } else {
        lines.push(`Spending grant: ${sp.kind} (spender ${sp.spender || "unknown"}${sp.amount ? ", amount " + sp.amount : ""}${sp.unlimited ? " [UNLIMITED]" : ""})`);
      }
    }
    const domEntries = Object.entries(td.domain || {});
    if (domEntries.length) {
      lines.push("Domain:");
      for (const [k, v] of domEntries) lines.push(`  ${k}: ${formatTypedValue(v, "  ")}`);
    }
    lines.push("Fields:");
    for (const [k, v] of Object.entries(td.message || {})) {
      lines.push(`  ${k}: ${formatTypedValue(v, "  ")}`);
    }
    return lines.join("\n");
  }

  // ---- RLP & EIP-1559 type-2 transactions ---------------------------------------------------
  function rlpEncodeLength(len, offset) {
    if (len < 56) return new Uint8Array([offset + len]);
    const lb = bigIntToMinBytes(BigInt(len));
    return concat(new Uint8Array([offset + 55 + lb.length]), lb);
  }

  function rlpEncode(item) {
    if (item instanceof Uint8Array) {
      if (item.length === 1 && item[0] < 0x80) return item;
      return concat(rlpEncodeLength(item.length, 0x80), item);
    }
    if (Array.isArray(item)) {
      const payload = concat(...item.map(rlpEncode));
      return concat(rlpEncodeLength(payload.length, 0xc0), payload);
    }
    throw new Error("RLP item must be Uint8Array or Array");
  }

  function rlpDecodeAt(buf, offset) {
    if (offset >= buf.length) throw new Error("RLP truncated");
    const prefix = buf[offset];
    if (prefix <= 0x7f) return { value: buf.subarray(offset, offset + 1), next: offset + 1 };
    if (prefix <= 0xb7) {
      const len = prefix - 0x80;
      const end = offset + 1 + len;
      if (end > buf.length) throw new Error("RLP truncated");
      if (len === 1 && buf[offset + 1] < 0x80) throw new Error("Non-canonical RLP byte");
      return { value: buf.subarray(offset + 1, end), next: end };
    }
    if (prefix <= 0xbf) {
      const ll = prefix - 0xb7;
      if (offset + 1 + ll > buf.length) throw new Error("RLP truncated");
      if (buf[offset + 1] === 0) throw new Error("Non-canonical RLP length");
      const len = Number(bytesToBigInt(buf.subarray(offset + 1, offset + 1 + ll)));
      if (len < 56) throw new Error("Non-canonical RLP short length");
      const end = offset + 1 + ll + len;
      if (end > buf.length) throw new Error("RLP truncated");
      return { value: buf.subarray(offset + 1 + ll, end), next: end };
    }
    const isShort = prefix <= 0xf7;
    let start, end;
    if (isShort) {
      const len = prefix - 0xc0;
      start = offset + 1;
      end = start + len;
    } else {
      const ll = prefix - 0xf7;
      if (offset + 1 + ll > buf.length) throw new Error("RLP truncated");
      if (buf[offset + 1] === 0) throw new Error("Non-canonical RLP list length");
      const len = Number(bytesToBigInt(buf.subarray(offset + 1, offset + 1 + ll)));
      if (len < 56) throw new Error("Non-canonical RLP short list length");
      start = offset + 1 + ll;
      end = start + len;
    }
    if (end > buf.length) throw new Error("RLP truncated");
    const list = [];
    let pos = start;
    while (pos < end) {
      const d = rlpDecodeAt(buf, pos);
      list.push(d.value);
      pos = d.next;
    }
    return { value: list, next: end };
  }

  function rlpDecode(bytes) {
    const r = rlpDecodeAt(bytes, 0);
    if (r.next !== bytes.length) throw new Error("Trailing RLP bytes");
    return r.value;
  }

  function normAccessList(list) {
    if (list == null) return [];
    if (!Array.isArray(list)) throw new Error("Invalid accessList");
    return list.map((entry) => {
      let addr, keys;
      if (Array.isArray(entry) && entry.length === 2) {
        addr = entry[0]; keys = entry[1];
      } else if (entry && typeof entry === "object") {
        addr = entry.address; keys = entry.storageKeys;
      } else {
        throw new Error("Invalid accessList entry");
      }
      const aBytes = unhex(checksumAddress(addr));
      if (!Array.isArray(keys)) throw new Error("Invalid accessList storageKeys");
      const kBytes = keys.map((k) => {
        const b = toBytesVal(k, "storageKey");
        if (b.length !== 32) throw new Error("storageKey must be 32 bytes");
        return b;
      });
      return [aBytes, kBytes];
    });
  }

  function normTx(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Transaction must be an object");
    const isLegacy = (raw.type != null && Number(raw.type) === 0) || (raw.type == null && raw.gasPrice != null && raw.maxFeePerGas == null);
    if (raw.type != null && Number(raw.type) !== 2 && Number(raw.type) !== 0) {
      throw new Error("Only EIP-1559 (type 2) and legacy EIP-155 (type 0) transactions are supported");
    }
    const chainId = toUintBigInt(raw.chainId, "chainId");
    if (chainId <= 0n) throw new Error("chainId must be positive");
    const nonce = raw.nonce == null ? 0n : toUintBigInt(raw.nonce, "nonce");
    const gasRaw = raw.gasLimit != null ? raw.gasLimit : raw.gas;
    const gasLimit = toUintBigInt(gasRaw, "gasLimit");
    const toEmpty = raw.to == null || String(raw.to).trim() === "" || String(raw.to).trim() === "0x";
    const toAddr = toEmpty ? "" : assertAddress(raw.to, false);
    const toBytes = toEmpty ? new Uint8Array(0) : unhex(toAddr);
    const value = raw.value == null ? 0n : toUintBigInt(raw.value, "value");
    const dataRaw = raw.data != null ? raw.data : raw.input;
    const dataBytes = dataRaw == null ? new Uint8Array(0) : toBytesVal(dataRaw, "data");
    if (isLegacy) {
      const gasPrice = toUintBigInt(raw.gasPrice, "gasPrice");
      return { type: 0, chainId, nonce, gasPrice, maxFeePerGas: gasPrice, maxPriorityFeePerGas: gasPrice, gasLimit, toAddr, toBytes, value, dataBytes, accessList: [] };
    }
    const maxPriorityFeePerGas = raw.maxPriorityFeePerGas == null ? 0n : toUintBigInt(raw.maxPriorityFeePerGas, "maxPriorityFeePerGas");
    const maxFeePerGas = toUintBigInt(raw.maxFeePerGas, "maxFeePerGas");
    if (maxFeePerGas < maxPriorityFeePerGas) throw new Error("maxFeePerGas cannot be less than maxPriorityFeePerGas");
    const accessList = normAccessList(raw.accessList);
    return { type: 2, chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, toAddr, toBytes, value, dataBytes, accessList };
  }

  function legacyUnsignedItems(t) {
    return [
      bigIntToMinBytes(t.nonce),
      bigIntToMinBytes(t.gasPrice),
      bigIntToMinBytes(t.gasLimit),
      t.toBytes,
      bigIntToMinBytes(t.value),
      t.dataBytes,
      bigIntToMinBytes(t.chainId),
      new Uint8Array(0),
      new Uint8Array(0),
    ];
  }

  function legacyDigest(tx) {
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    return noble().keccak_256(rlpEncode(legacyUnsignedItems(t)));
  }

  async function signLegacyTx(secret, tx) {
    const n = noble();
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    const items = legacyUnsignedItems(t);
    const digest = n.keccak_256(rlpEncode(items));
    const sig = await n.secp256k1.signAsync(digest, secret, { prehash: false, format: "recovered" });
    const yParity = BigInt(sig[0]);
    const v = t.chainId * 2n + 35n + yParity;
    const r = bytesToBigInt(sig.subarray(1, 33));
    const s = bytesToBigInt(sig.subarray(33, 65));
    const rawBytes = rlpEncode([...items.slice(0, 6), bigIntToMinBytes(v), bigIntToMinBytes(r), bigIntToMinBytes(s)]);
    return { raw: "0x" + hex(rawBytes), hash: "0x" + hex(n.keccak_256(rawBytes)) };
  }

  async function recoverLegacyTx(rawHex) {
    const n = noble();
    const raw = unhex(rawHex);
    const items = rlpDecode(raw);
    if (!Array.isArray(items) || items.length !== 9) throw new Error("Bad legacy tx field count");
    const v = bytesToBigInt(items[6]);
    if (v < 35n) throw new Error("Unprotected pre-EIP-155 legacy tx refused");
    const chainId = (v - 35n) / 2n;
    const yParity = Number((v - 35n) % 2n);
    const r = bigIntToFixedBytes(bytesToBigInt(items[7]), 32);
    const s = bigIntToFixedBytes(bytesToBigInt(items[8]), 32);
    const unsigned = [...items.slice(0, 6), bigIntToMinBytes(chainId), new Uint8Array(0), new Uint8Array(0)];
    const digest = n.keccak_256(rlpEncode(unsigned));
    const recovered = new Uint8Array(65);
    recovered[0] = yParity;
    recovered.set(r, 1);
    recovered.set(s, 33);
    const pub = await n.secp256k1.recoverPublicKeyAsync(recovered, digest, { prehash: false });
    return {
      type: 0,
      from: addressFromPublicKey(pub),
      hash: "0x" + hex(n.keccak_256(raw)),
      chainId,
      nonce: bytesToBigInt(items[0]),
      gasPrice: bytesToBigInt(items[1]),
      gasLimit: bytesToBigInt(items[2]),
      to: items[3].length ? checksumAddress(hex(items[3])) : "",
      value: bytesToBigInt(items[4]),
      data: "0x" + hex(items[5]),
    };
  }

  async function signAnyTx(secret, tx) {
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    return t.type === 0 ? signLegacyTx(secret, t) : signEip1559Tx(secret, t);
  }

  function eip1559UnsignedItems(t) {
    return [
      bigIntToMinBytes(t.chainId),
      bigIntToMinBytes(t.nonce),
      bigIntToMinBytes(t.maxPriorityFeePerGas),
      bigIntToMinBytes(t.maxFeePerGas),
      bigIntToMinBytes(t.gasLimit),
      t.toBytes,
      bigIntToMinBytes(t.value),
      t.dataBytes,
      t.accessList,
    ];
  }

  function eip1559Digest(tx) {
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    return noble().keccak_256(concat(new Uint8Array([0x02]), rlpEncode(eip1559UnsignedItems(t))));
  }

  async function signEip1559Tx(secret, tx) {
    const n = noble();
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    const items = eip1559UnsignedItems(t);
    const digest = n.keccak_256(concat(new Uint8Array([0x02]), rlpEncode(items)));
    const sig = await n.secp256k1.signAsync(digest, secret, { prehash: false, format: "recovered" });
    const yParity = BigInt(sig[0]);
    const r = bytesToBigInt(sig.subarray(1, 33));
    const s = bytesToBigInt(sig.subarray(33, 65));
    const rawBytes = concat(
      new Uint8Array([0x02]),
      rlpEncode([...items, bigIntToMinBytes(yParity), bigIntToMinBytes(r), bigIntToMinBytes(s)])
    );
    return { raw: "0x" + hex(rawBytes), hash: "0x" + hex(n.keccak_256(rawBytes)) };
  }

  async function recoverEip1559Tx(rawHex) {
    const n = noble();
    const raw = unhex(rawHex);
    if (raw.length < 2 || raw[0] !== 0x02) throw new Error("Not an EIP-1559 transaction");
    const items = rlpDecode(raw.subarray(1));
    if (!Array.isArray(items) || items.length !== 12) throw new Error("Bad EIP-1559 field count");
    const unsigned = items.slice(0, 9);
    const yParity = Number(bytesToBigInt(items[9]));
    if (yParity !== 0 && yParity !== 1) throw new Error("Bad yParity");
    const r = bigIntToFixedBytes(bytesToBigInt(items[10]), 32);
    const s = bigIntToFixedBytes(bytesToBigInt(items[11]), 32);
    const digest = n.keccak_256(concat(new Uint8Array([0x02]), rlpEncode(unsigned)));
    const recovered = new Uint8Array(65);
    recovered[0] = yParity;
    recovered.set(r, 1);
    recovered.set(s, 33);
    const pub = await n.secp256k1.recoverPublicKeyAsync(recovered, digest, { prehash: false });
    return {
      from: addressFromPublicKey(pub),
      hash: "0x" + hex(n.keccak_256(raw)),
      chainId: bytesToBigInt(unsigned[0]),
      nonce: bytesToBigInt(unsigned[1]),
      maxPriorityFeePerGas: bytesToBigInt(unsigned[2]),
      maxFeePerGas: bytesToBigInt(unsigned[3]),
      gasLimit: bytesToBigInt(unsigned[4]),
      to: unsigned[5].length ? checksumAddress(hex(unsigned[5])) : "",
      value: bytesToBigInt(unsigned[6]),
      data: "0x" + hex(unsigned[7]),
    };
  }

  function decodeTxFacts(tx) {
    const t = tx && tx.toBytes instanceof Uint8Array ? tx : normTx(tx);
    const cid = t.chainId <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(t.chainId) : 0;
    const unit = CHAIN_UNIT[cid] || "coin";
    const maxFeeWei = t.gasLimit * t.maxFeePerGas;
    const dataSize = t.dataBytes.length;
    const selector = dataSize >= 4 ? "0x" + hex(t.dataBytes.subarray(0, 4)) : "";
    const dataHex = "0x" + hex(t.dataBytes);
    return {
      type: t.type,
      chainId: t.chainId.toString(),
      unit,
      nonce: t.nonce.toString(),
      to: t.toAddr || "(contract creation)",
      value: formatUnits(t.value, 18) + " " + unit,
      valueWei: t.value.toString(),
      dataSize,
      selector,
      dataHex,
      maxFee: formatUnits(maxFeeWei, 18) + " " + unit,
      maxFeeWei: maxFeeWei.toString(),
      gasLimit: t.gasLimit.toString(),
      maxFeePerGasGwei: formatUnits(t.maxFeePerGas, 9),
      maxPriorityFeePerGasGwei: formatUnits(t.maxPriorityFeePerGas, 9),
    };
  }

  function formatTxSummary(facts) {
    const dataLine = facts.dataSize === 0
      ? "0 bytes"
      : facts.selector
        ? `${facts.dataSize} bytes, selector ${facts.selector}` + (facts.dataSize <= 68 ? ` (${facts.dataHex})` : "")
        : `${facts.dataSize} bytes, raw ${facts.dataHex}`;
    return [
      `Chain ID: ${facts.chainId}`,
      `To: ${facts.to}`,
      `Value: ${facts.value}`,
      `Data: ${dataLine}`,
      `Max fee: ${facts.maxFee} (gas ${facts.gasLimit}, maxFeePerGas ${facts.maxFeePerGasGwei} gwei, priority ${facts.maxPriorityFeePerGasGwei} gwei)`,
      `Nonce: ${facts.nonce}`,
    ].join("\n");
  }

  // ---- BIP39 / BIP32 / BIP44 (m/44'/60'/0'/0/0) ---------------------------------------------
  function normalizeWords(raw) {
    return String(raw == null ? "" : raw).trim().toLowerCase().replace(/\s+/g, " ");
  }

  async function deriveWordsSecret(rawWords, index = 0) {
    const n = noble();
    const idx = Number(index == null ? 0 : index);
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= 10000) throw new Error("Invalid account index");
    const words = normalizeWords(rawWords);
    if (!words || !n.bip39.validateMnemonic(words, n.english)) {
      throw new Error("Invalid 12-word phrase or checksum");
    }
    const seed = await n.bip39.mnemonicToSeed(words, "");
    const root = n.bip32.HDKey.fromMasterSeed(seed);
    const child = root.derive(ETH_PATH_PREFIX + idx);
    try {
      const sk = child.privateKey;
      if (!sk || !n.secp256k1.utils.isValidSecretKey(sk)) throw new Error("Derived key out of range");
      return { words, index: idx, secret: Uint8Array.from(sk) };
    } finally {
      seed.fill(0);
      root.wipePrivateData();
      child.wipePrivateData();
    }
  }

  // ---- bidirectional ownership proof --------------------------------------------------------
  function ownershipStatement(pubHex, address) {
    const canon = L() && L().U && L().U.canon
      ? L().U.canon({ v: 1, pub: String(pubHex).toLowerCase(), address })
      : JSON.stringify({ address, pub: String(pubHex).toLowerCase(), v: 1 });
    return OWN_DOMAIN + canon;
  }

  async function verifyOwnership(own) {
    if (!own || typeof own !== "object") return false;
    const pub = String(own.pub || "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(pub)) return false;
    let addr;
    try { addr = checksumAddress(own.address); } catch { return false; }
    if (addr !== own.address) return false;
    const stmt = ownershipStatement(pub, addr);
    if (own.statement !== stmt) return false;
    const mainOk = await L().Identity.verify(pub, utf8(stmt), String(own.mainSig || "")).catch(() => false);
    if (!mainOk) return false;
    const recovered = await recoverPersonal(stmt, String(own.outerSig || "")).catch(() => "");
    return recovered === addr;
  }

  async function buildOwnership(k, secret, address) {
    const statement = ownershipStatement(k.id.pubHex, address);
    return {
      v: 1,
      pub: k.id.pubHex,
      address,
      statement,
      mainSig: L().U.hex(await k.id.sign(utf8(statement))),
      outerSig: await signPersonal(secret, statement),
    };
  }

  // ---- device-local non-extractable AES-GCM wrapping ----------------------------------------
  async function getOrCreateWrapKey(k) {
    const existing = await k.local.get(WRAP_KEY).catch(() => null);
    if (existing && typeof existing === "object" && existing.type === "secret" && existing.extractable === false) {
      return existing;
    }
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false, // non-extractable: JS cannot export raw key bytes
      ["encrypt", "decrypt"]
    );
    await k.local.set(WRAP_KEY, key);
    return key;
  }

  async function encryptPayload(k, bytes, aadStr) {
    const wrap = await getOrCreateWrapKey(k);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: utf8(aadStr) },
      wrap,
      bytes
    ));
    return { iv: hex(iv), ct: hex(ct) };
  }

  async function decryptPayload(k, rec) {
    const wrap = await k.local.get(WRAP_KEY).catch(() => null);
    if (!wrap) throw new Error("Outer wrap key missing");
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unhex(rec.iv), additionalData: utf8(rec.pub + ":" + rec.address) },
      wrap,
      unhex(rec.ct)
    ));
  }

  async function decryptWordsRec(k, rec) {
    const pt = await decryptPayload(k, rec);
    // Legacy `local` records wrap 32 raw secret bytes directly (no 12-word phrase exists).
    if (rec.kind === "local" || (pt.length === 32 && pt[0] !== 0x7b)) {
      return { secret: pt, words: null, legacy: true };
    }
    try {
      const parsed = JSON.parse(dec.decode(pt));
      const secret = unhex(parsed.sk);
      const words = typeof parsed.w === "string" ? parsed.w : null;
      return { secret, words, legacy: !words };
    } finally {
      pt.fill(0);
    }
  }

  // ---- OS confirmation & secret sheets outside sandboxed apps -------------------------------
  function callerLabel(by) {
    if (!Array.isArray(by) || !by.length) return "This device";
    return "/" + by.join("/");
  }

  async function confirmOuter(k, info) {
    if (typeof k._outerConfirm === "function") {
      const yes = await k._outerConfirm(info);
      if (!yes) throw new Error("cancelled");
      return;
    }
    const ui = L() && L().ui;
    const t = (en, hant, hans) => (L().Lang ? L().Lang.t(en, hant, hans) : en);
    const key = info.key === "carry" ? t("Outer key, with my EUS key", "對外鑰匙，隨 EUS 鑰匙", "对外钥匙，随 EUS 钥匙") : t("Outer key, twelve words", "對外鑰匙，十二個詞", "对外钥匙，十二个词");
    const doing = {
      make: t("Make", "建立", "建立"), restore: t("Restore", "復原", "复原"),
      reveal: t("Show on this screen", "在這個畫面顯示", "在这个画面显示"), addAccount: t("Add an address", "加入一個位址", "加入一个地址"),
      signTyped: t("Sign", "簽署", "签署"), signTx: t("Sign and send", "簽署並送出", "签署并发送"), act: t("Sign and send", "簽署並送出", "签署并发送"), sign: t("Sign", "簽署", "签署"),
    }[info.kind] || info.action || info.kind;
    const msg = [doing + (info.key ? " · " + key : ""), info.address, info.text, t("Asked by", "提出者", "提出者") + " " + info.app].filter(Boolean).join("\n\n");
    if (ui && typeof ui.confirm === "function") {
      const yes = await ui.confirm(msg);
      if (!yes) throw new Error("cancelled");
      return;
    }
    throw new Error("Confirmation required");
  }

  async function showOuter(k, text, info) {
    if (typeof k._outerShow === "function") {
      await k._outerShow(text, info);
      return;
    }
    const ui = L() && L().ui;
    if (ui && typeof ui.alert === "function") {
      await ui.alert(text);
      return;
    }
    throw new Error("Nowhere to show secret");
  }

  async function promptOuter(k, msg, info) {
    if (typeof k._outerPrompt === "function") {
      return k._outerPrompt(msg, info);
    }
    const ui = L() && L().ui;
    if (ui && typeof ui.prompt === "function") {
      return ui.prompt(msg);
    }
    throw new Error("Nowhere to enter words");
  }

  // ---- service API --------------------------------------------------------------------------
  const kindOf = (p) => {
    const v = p && typeof p === "object" ? p.kind : p;
    if (!KINDS.includes(v)) throw new Error("Choose carry or words");
    return v;
  };

  async function recOf(k, kind) {
    const r = await k.local.get([...STORE_KEY, kind]).catch(() => null);
    if (r && r.address && r.pub === k.id.pubHex) return r;
    // Keep pre-existing `local` records usable under `words`.
    if (kind === "words") {
      const leg = await k.local.get([...STORE_KEY, "local"]).catch(() => null);
      if (leg && leg.address && leg.pub === k.id.pubHex) return leg;
    }
    return null;
  }

  async function carrySecret(k) {
    const base = await crypto.subtle.importKey("raw", k.id.seed, "HKDF", false, ["deriveBits"]);
    for (let i = 0; i < 16; i++) { // a value outside the curve order is skipped, the same way everywhere
      const out = new Uint8Array(await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: utf8("eus-outer/1"), info: utf8("secp256k1/" + i) },
        base,
        256
      ));
      if (noble().secp256k1.utils.isValidSecretKey(out)) return out;
    }
    throw new Error("No valid key");
  }

  async function secretOf(k, rec, index = 0) {
    if (rec.kind === "carry") {
      if (index !== 0) throw new Error("Carry key has only index 0");
      return carrySecret(k);
    }
    const { secret, words } = await decryptWordsRec(k, rec);
    if (!index) return secret;
    secret.fill(0);
    if (!words) throw new Error("No 12-word phrase exists for extra accounts");
    const derived = await deriveWordsSecret(words, index);
    return derived.secret;
  }

  async function extraAccounts(k) {
    const raw = await k.local.get(ACCTS_KEY).catch(() => null);
    if (!Array.isArray(raw)) return [];
    return raw.filter((a) => a && a.pub === k.id.pubHex && Number.isSafeInteger(a.index) && a.index > 0 && a.address);
  }

  async function watchList(k) {
    const raw = await k.local.get(WATCH_KEY).catch(() => null);
    if (!Array.isArray(raw)) return [];
    return raw.filter((a) => a && a.pub === k.id.pubHex && a.address);
  }

  async function resolveKeySpec(k, p) {
    const o = p && typeof p === "object" ? p : {};
    const kind = kindOf(o);
    const index = o.index == null ? 0 : Number(o.index);
    if (!Number.isSafeInteger(index) || index < 0 || index >= 10000) throw new Error("Invalid account index");
    if (kind === "carry" && index !== 0) throw new Error("Carry key has only index 0");
    const rec = await recOf(k, kind);
    if (!rec) throw new Error("No outer " + kind + " key on this device");
    if (index === 0) return { kind, index: 0, rec, address: rec.address, own: rec.own };
    const extras = await extraAccounts(k);
    const hit = extras.find((a) => a.index === index);
    if (hit) return { kind, index, rec, address: hit.address, own: hit.own };
    const secret = await secretOf(k, rec, index);
    try {
      const address = addressFromSecret(secret);
      const own = await buildOwnership(k, secret, address);
      return { kind, index, rec, address, own };
    } finally {
      secret.fill(0);
    }
  }

  async function listAccounts(k) {
    if (!isSupported()) return null;
    const out = [];
    for (const kind of KINDS) {
      const r = await recOf(k, kind);
      if (r) out.push({ id: kind + ":0", kind, index: 0, address: r.address, label: kind === "carry" ? "carry" : "words #0", watchOnly: false, own: r.own });
    }
    for (const a of await extraAccounts(k)) {
      out.push({ id: "words:" + a.index, kind: "words", index: a.index, address: a.address, label: a.label || ("words #" + a.index), watchOnly: false, own: a.own });
    }
    const watch = (await watchList(k)).map((w) => ({
      id: "watch:" + w.address, kind: "watch", index: null, address: w.address, label: w.label || "", watchOnly: true, own: null,
    }));
    return { accounts: out, watch, all: out.concat(watch) };
  }

  async function addAccount(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const o = p && typeof p === "object" ? p : {};
    const kind = o.kind == null ? "words" : kindOf(o);
    if (kind !== "words") throw new Error("Multiple accounts use words key (m/44'/60'/0'/0/i)");
    const rec = await recOf(k, "words");
    if (!rec) throw new Error("No outer words key on this device");
    const extras = await extraAccounts(k);
    let index = o.index != null ? Number(o.index) : (extras.reduce((m, a) => Math.max(m, a.index), 0) + 1);
    if (!Number.isSafeInteger(index) || index < 1 || index >= 10000) throw new Error("Account index must be 1..9999");
    const label = String(o.label == null ? "" : o.label).trim().slice(0, 64);
    if (label && BAD_CHARS_RE.test(label)) throw new Error("Control or BiDi characters are not allowed");
    const existing = extras.find((a) => a.index === index);
    if (existing) return { id: "words:" + index, kind: "words", index, address: existing.address, label: existing.label || ("words #" + index), watchOnly: false, own: existing.own };
    const secret = await secretOf(k, rec, index);
    try {
      const address = addressFromSecret(secret);
      await confirmOuter(k, { kind: "addAccount", key: "words", index, address, app: callerLabel(o._by), text: `Derive m/44'/60'/0'/0/${index} -> ${address}` });
      const own = await buildOwnership(k, secret, address);
      const entry = { v: 1, pub: k.id.pubHex, kind: "words", index, address, label: label || ("words #" + index), own, createdAt: L().U.now() };
      const next = extras.concat([entry]).sort((a, b) => a.index - b.index);
      await k.local.set(ACCTS_KEY, next);
      return { id: "words:" + index, kind: "words", index, address, label: entry.label, watchOnly: false, own };
    } finally {
      secret.fill(0);
    }
  }

  async function addWatch(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const o = p && typeof p === "object" ? p : { address: p };
    const address = assertAddress(o.address, true);
    const label = String(o.label == null ? "" : o.label).trim().slice(0, 64);
    if (label && BAD_CHARS_RE.test(label)) throw new Error("Control or BiDi characters are not allowed");
    const list = await watchList(k);
    const rest = list.filter((w) => w.address.toLowerCase() !== address.toLowerCase());
    const entry = { v: 1, pub: k.id.pubHex, address, label, createdAt: L().U.now() };
    await k.local.set(WATCH_KEY, rest.concat([entry]));
    return { id: "watch:" + address, kind: "watch", index: null, address, label, watchOnly: true };
  }

  async function removeWatch(k, p) {
    const o = p && typeof p === "object" ? p : { address: p };
    const address = assertAddress(o.address, false);
    const list = await watchList(k);
    const next = list.filter((w) => w.address.toLowerCase() !== address.toLowerCase());
    await k.local.set(WATCH_KEY, next);
    return { removed: next.length !== list.length, address };
  }

  async function proof(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const resolved = await resolveKeySpec(k, p);
    return Object.assign({ tid: k.id.traceid, kind: resolved.kind, index: resolved.index }, resolved.own);
  }

  async function verifyProof(p) {
    const o = p && typeof p === "object" ? (p.proof || p.own || p) : null;
    if (!o || typeof o !== "object") return { ok: false, pub: "", address: "", why: "Proof must be an object" };
    const ok = await verifyOwnership(o);
    return {
      ok,
      pub: typeof o.pub === "string" ? o.pub.toLowerCase() : "",
      address: typeof o.address === "string" ? o.address : "",
      why: ok ? undefined : "Invalid bidirectional signature proof",
    };
  }

  async function view(k) {
    if (!isSupported()) return null;
    const out = {};
    for (const kind of KINDS) {
      const r = await recOf(k, kind);
      out[kind] = r ? { address: r.address, own: r.own } : null;
    }
    return out;
  }

  async function make(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const kind = kindOf(p);
    const had = await recOf(k, kind);
    if (had) return { kind, address: had.address, own: had.own };
    await confirmOuter(k, { kind: "make", key: kind, app: callerLabel(p && p._by) });

    if (kind === "carry") {
      const secret = await carrySecret(k);
      try {
        const address = addressFromSecret(secret);
        const own = await buildOwnership(k, secret, address);
        await k.local.set([...STORE_KEY, "carry"], {
          v: 1, kind: "carry", pub: k.id.pubHex, address, own, createdAt: L().U.now(),
        });
        return { kind: "carry", address, own };
      } finally {
        secret.fill(0);
      }
    }

    const n = noble();
    const rawWords = n.bip39.generateMnemonic(n.english, 128);
    const { words, secret } = await deriveWordsSecret(rawWords);
    let pt = null;
    try {
      const address = addressFromSecret(secret);
      const own = await buildOwnership(k, secret, address);
      await showOuter(k, words, { kind: "make", key: "words", address, format: "words" });
      pt = utf8(JSON.stringify({ w: words, sk: hex(secret) }));
      const sealed = await encryptPayload(k, pt, k.id.pubHex + ":" + address);
      await k.local.set([...STORE_KEY, "words"], Object.assign(
        { v: 1, kind: "words", pub: k.id.pubHex, address, own, createdAt: L().U.now() },
        sealed
      ));
      return { kind: "words", address, own };
    } finally {
      secret.fill(0);
      if (pt) pt.fill(0);
    }
  }

  /** Restore a `words` key from 12 BIP39 English words entered only via the OS sheet. */
  async function restore(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const kind = kindOf(p);
    if (kind !== "words") throw new Error("Only words keys are restored from a phrase");
    const had = await recOf(k, "words");
    if (had) throw new Error("An outer words key already exists on this device");
    const app = callerLabel(p && p._by);
    const entered = await promptOuter(k, `${app}: enter 12 words to restore outer key`, { kind: "restore", key: "words", app });
    if (entered == null || !String(entered).trim()) throw new Error("cancelled");
    const { words, secret } = await deriveWordsSecret(entered);
    let pt = null;
    try {
      const address = addressFromSecret(secret);
      await confirmOuter(k, { kind: "restore", key: "words", app, address });
      const own = await buildOwnership(k, secret, address);
      pt = utf8(JSON.stringify({ w: words, sk: hex(secret) }));
      const sealed = await encryptPayload(k, pt, k.id.pubHex + ":" + address);
      await k.local.set([...STORE_KEY, "words"], Object.assign(
        { v: 1, kind: "words", pub: k.id.pubHex, address, own, createdAt: L().U.now() },
        sealed
      ));
      return { kind: "words", address, own };
    } finally {
      secret.fill(0);
      if (pt) pt.fill(0);
    }
  }

  /** Shown by the OS, never returned: the calling app learns only that it was shown. */
  async function reveal(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const kind = kindOf(p);
    const rec = await recOf(k, kind);
    if (!rec) throw new Error("No outer " + kind + " key on this device");
    const app = callerLabel(p && p._by);
    await confirmOuter(k, { kind: "reveal", key: kind, app, address: rec.address });
    if (kind === "carry") {
      const secret = await carrySecret(k);
      try {
        await showOuter(k, "0x" + hex(secret), { kind: "reveal", key: "carry", address: rec.address, format: "secret" });
        return { shown: true };
      } finally {
        secret.fill(0);
      }
    }
    const { secret, words, legacy } = await decryptWordsRec(k, rec);
    try {
      if (words) {
        await showOuter(k, words, { kind: "reveal", key: "words", address: rec.address, format: "words" });
      } else {
        const text = "0x" + hex(secret) + "\n\nNo 12-word phrase exists for this key (raw key from an earlier version).";
        await showOuter(k, text, { kind: "reveal", key: "words", address: rec.address, format: "secret", legacy: !!legacy });
      }
      return { shown: true };
    } finally {
      secret.fill(0);
    }
  }

  async function sign(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const chk = validateText(p && p.text);
    if (!chk.ok) throw new Error(chk.why);
    const resolved = await resolveKeySpec(k, p);
    await confirmOuter(k, {
      kind: "sign", key: resolved.kind, index: resolved.index,
      app: callerLabel(p && p._by), address: resolved.address, text: p.text,
    });
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, sig: await signPersonal(secret, p.text) };
    } finally {
      secret.fill(0);
    }
  }

  async function signTyped(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const td = normTypedData(p && p.data);
    checkTypedStrings(td.types);
    checkTypedStrings(td.primaryType);
    checkTypedStrings(td.domain);
    checkTypedStrings(td.message);
    const analysis = analyzeTypedData(td, p && p.expectedChainId);
    const digest = eip712Digest(td);
    const resolved = await resolveKeySpec(k, p);
    const summary = formatTypedSummary(td, analysis);
    await confirmOuter(k, {
      kind: "signTyped",
      key: resolved.kind,
      index: resolved.index,
      app: callerLabel(p && p._by),
      address: resolved.address,
      primaryType: td.primaryType,
      domain: td.domain,
      domainChainId: analysis.domainChainId,
      spending: analysis.spending,
      message: td.message,
      text: summary,
    });
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, sig: await signDigest(secret, digest) };
    } finally {
      secret.fill(0);
    }
  }

  async function signTx(k, p) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    const t = normTx(p && p.tx);
    const facts = decodeTxFacts(t);
    const resolved = await resolveKeySpec(k, p);
    const summary = formatTxSummary(facts);
    await confirmOuter(k, {
      kind: "signTx",
      key: resolved.kind,
      index: resolved.index,
      app: callerLabel(p && p._by),
      address: resolved.address,
      tx: facts,
      text: summary,
    });
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      const signed = await signAnyTx(secret, t);
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, raw: signed.raw, hash: signed.hash };
    } finally {
      secret.fill(0);
    }
  }

  /** Secret-isolated signing hooks for core/outer-net.js: always runs OS consent before touching secret. */
  async function _actSignTx(k, opts) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    if (opts && opts.kind === "watch") throw new Error("Watch-only address cannot sign");
    const resolved = await resolveKeySpec(k, opts);
    const t = normTx(opts.tx);
    await confirmOuter(k, opts.consent);
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      const signed = await signAnyTx(secret, t);
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, raw: signed.raw, hash: signed.hash, type: t.type };
    } finally {
      secret.fill(0);
    }
  }

  async function _actSignPersonal(k, opts) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    if (opts && opts.kind === "watch") throw new Error("Watch-only address cannot sign");
    const chk = validateText(opts && opts.text);
    if (!chk.ok) throw new Error(chk.why);
    const resolved = await resolveKeySpec(k, opts);
    await confirmOuter(k, opts.consent);
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, sig: await signPersonal(secret, opts.text) };
    } finally {
      secret.fill(0);
    }
  }

  async function _actSignTyped(k, opts) {
    if (!isSupported()) throw new Error("Outer key is not supported on this device");
    if (opts && opts.kind === "watch") throw new Error("Watch-only address cannot sign");
    const td = normTypedData(opts && opts.data);
    checkTypedStrings(td.types);
    checkTypedStrings(td.primaryType);
    checkTypedStrings(td.domain);
    checkTypedStrings(td.message);
    analyzeTypedData(td, opts && opts.expectedChainId);
    const digest = eip712Digest(td);
    const resolved = await resolveKeySpec(k, opts);
    await confirmOuter(k, opts.consent);
    const secret = await secretOf(k, resolved.rec, resolved.index);
    try {
      return { kind: resolved.kind, index: resolved.index, address: resolved.address, sig: await signDigest(secret, digest) };
    } finally {
      secret.fill(0);
    }
  }

  function mount(k) {
    k.svc("outer", {
      view: () => view(k),
      make: (p) => make(k, p),
      restore: (p) => restore(k, p),
      reveal: (p) => reveal(k, p),
      sign: (p) => sign(k, p),
      signTyped: (p) => signTyped(k, p),
      signTx: (p) => signTx(k, p),
      accounts: () => listAccounts(k),
      addAccount: (p) => addAccount(k, p),
      addWatch: (p) => addWatch(k, p),
      removeWatch: (p) => removeWatch(k, p),
      proof: (p) => proof(k, p),
      verifyProof: (p) => verifyProof(p),
    }, {
      _hint: "secp256k1 outer keys: carry (derived from EUS key), words (BIP39 -> m/44'/60'/0'/0/i), and watch-only addresses",
      view: { hint: "{carry, words}, each {address, own} or null", sig: "", readOnly: true },
      make: { hint: "create a key {kind: carry|words}", sig: "<json>" },
      restore: { hint: "restore a words key via OS sheet {kind: words}", sig: "<json>" },
      reveal: { hint: "OS sheet shows 12 words or carry secret {kind: carry|words}", sig: "<json>" },
      sign: { hint: "EIP-191 personal_sign {kind, index?, text}", sig: "<json>" },
      signTyped: { hint: "EIP-712 typed data {kind, index?, data, expectedChainId?}", sig: "<json>" },
      signTx: { hint: "EIP-1559 or EIP-155 legacy tx {kind, index?, tx} -> raw signed tx", sig: "<json>" },
      accounts: { hint: "list carry, derived words accounts, and watch-only addresses", sig: "", readOnly: true },
      addAccount: { hint: "derive words account m/44'/60'/0'/0/i {index?, label?}", sig: "<json>" },
      addWatch: { hint: "add watch-only EIP-55 address {address, label?}", sig: "<json>" },
      removeWatch: { hint: "remove watch-only address {address}", sig: "<json>" },
      proof: { hint: "bidirectional EUS<->outer proof {kind, index?}", sig: "<json>", readOnly: true },
      verifyProof: { hint: "verify bidirectional EUS<->outer proof {proof}", sig: "<json>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Outer: {
      mount, isSupported, checksumAddress, assertAddress, addressFromPublicKey, addressFromSecret,
      validateText, formatUnits, parseUnits, BAD_CHARS_RE, MAX_UINT256, MAX_UINT160,
      eip191Digest, signPersonal, recoverPersonal,
      eip712EncodeType, eip712TypeHash, eip712HashStruct, eip712Digest, signTypedData, recoverTypedData,
      normTypedData, checkTypedStrings, analyzeTypedData, formatTypedSummary,
      rlpEncode, rlpDecode, normTx, eip1559Digest, signEip1559Tx, recoverEip1559Tx,
      legacyDigest, signLegacyTx, recoverLegacyTx, signAnyTx, decodeTxFacts,
      deriveWordsSecret, ownershipStatement, verifyOwnership,
      confirmOuter, callerLabel, _resolveKeySpec: resolveKeySpec,
      _actSignTx, _actSignPersonal, _actSignTyped,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/outer.js", __lt_core_outer);
})();
