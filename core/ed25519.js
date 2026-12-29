// core/ed25519.js — RFC 8032 Ed25519, pure BigInt, zero deps. Deterministic keypair from 32-byte seed.
(function __lt_core_ed25519(){
  const { sha512, concat, toU8 } = window.LT.U;

  const P = 2n ** 255n - 19n;
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;
  const Gx = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
  const Gy = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;

  const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
  const pow = (b, e, m = P) => { b = mod(b, m); let r = 1n; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
  const inv = (a) => pow(a, P - 2n);

  // point: [X, Y, Z, T] extended twisted Edwards coords
  const ID = [0n, 1n, 1n, 0n];
  const G = [Gx, Gy, 1n, mod(Gx * Gy)];

  const add = (p, q) => {
    const [X1, Y1, Z1, T1] = p, [X2, Y2, Z2, T2] = q;
    const A = mod((Y1 - X1) * (Y2 - X2));
    const B = mod((Y1 + X1) * (Y2 + X2));
    const C = mod(2n * D * T1 * T2);
    const Dd = mod(2n * Z1 * Z2);
    const E = mod(B - A), F = mod(Dd - C), Gg = mod(Dd + C), H = mod(B + A);
    return [mod(E * F), mod(Gg * H), mod(F * Gg), mod(E * H)];
  };

  const mul = (p, n) => {
    let r = ID, a = p;
    while (n > 0n) { if (n & 1n) r = add(r, a); a = add(a, a); n >>= 1n; }
    return r;
  };

  const fromLE = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };
  const toLE = (n, len = 32) => { const b = new Uint8Array(len); for (let i = 0; i < len; i++) { b[i] = Number(n & 0xffn); n >>= 8n; } return b; };

  const encode = (p) => {
    const zi = inv(p[2]);
    const x = mod(p[0] * zi), y = mod(p[1] * zi);
    const b = toLE(y);
    if (x & 1n) b[31] |= 0x80;
    return b;
  };

  const decode = (b) => {
    b = toU8(b);
    const sign = (b[31] & 0x80) !== 0;
    const yb = b.slice(); yb[31] &= 0x7f;
    const y = fromLE(yb);
    if (y >= P) return null;
    const y2 = mod(y * y);
    const u = mod(y2 - 1n), v = mod(D * y2 + 1n);
    let x = mod(u * pow(v, (P - 5n) / 8n) * pow(mod(u * v * v * v), (P - 5n) / 8n));
    // x = (u/v)^((p+3)/8) computed as u*v^3*(u*v^7)^((p-5)/8)
    x = mod(u * pow(v, 3n) * pow(mod(u * pow(v, 7n)), (P - 5n) / 8n));
    const vx2 = mod(v * x * x);
    if (vx2 === mod(P - u)) x = mod(x * SQRT_M1);
    else if (vx2 !== u) return null;
    if (x === 0n && sign) return null;
    if ((x & 1n) !== (sign ? 1n : 0n)) x = P - x;
    return [x, y, 1n, mod(x * y)];
  };

  const clamp = (h) => { const a = h.slice(0, 32); a[0] &= 248; a[31] &= 127; a[31] |= 64; return a; };

  // WebCrypto Ed25519 sign & verify fast-path (bit-for-bit RFC 8032), with pure-JS BigInt fallback.
  const WC_CACHE_MAX = 512;
  // RFC 8410 Ed25519 PKCS#8 prefix for a raw 32-byte seed: SEQUENCE { version 0, OID 1.3.101.112, OCTET STRING { OCTET STRING(32) } }
  const PKCS8_PREFIX = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
  let wcMode = 0; // 0 unknown, 1 supported, -1 unsupported
  let wcSignMode = 0;
  const wcPubKeys = new Map();
  const wcPrivKeys = new Map();
  function hexKey(b) {
    let s = "";
    for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16);
    return s;
  }
  function lruSet(map, k, v) {
    if (map.size >= WC_CACHE_MAX) map.delete(map.keys().next().value);
    map.set(k, v);
  }
  async function wcPub(pub) {
    if (wcMode < 0 || typeof crypto === "undefined" || !crypto.subtle) return null;
    const k = hexKey(pub);
    let key = wcPubKeys.get(k);
    if (key) return key;
    try {
      key = await crypto.subtle.importKey("raw", pub, "Ed25519", false, ["verify"]);
      wcMode = 1;
      lruSet(wcPubKeys, k, key);
      return key;
    } catch {
      if (wcMode === 0) wcMode = -1;
      return null;
    }
  }
  async function wcPriv(seed) {
    if (wcSignMode < 0 || typeof crypto === "undefined" || !crypto.subtle) return null;
    const k = hexKey(seed);
    let key = wcPrivKeys.get(k);
    if (key) return key;
    try {
      const pkcs8 = new Uint8Array(48);
      pkcs8.set(PKCS8_PREFIX, 0);
      pkcs8.set(seed, 16);
      key = await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, ["sign"]);
      pkcs8.fill(0);
      wcSignMode = 1;
      lruSet(wcPrivKeys, k, key);
      return key;
    } catch {
      if (wcSignMode === 0) wcSignMode = -1;
      return null;
    }
  }

  async function keypairFromSeed(seed) {
    seed = toU8(seed);
    const h = await sha512(seed);
    const a = fromLE(clamp(h));
    const pub = encode(mul(G, a));
    if (seed.length === 32) wcPriv(seed).catch(() => {});
    return { seed, pub };
  }

  async function signBigInt(seed, msg) {
    msg = toU8(msg);
    const h = await sha512(seed);
    const a = fromLE(clamp(h));
    const prefix = h.slice(32);
    const pub = encode(mul(G, a));
    const r = mod(fromLE(await sha512(concat(prefix, msg))), L);
    const R = encode(mul(G, r));
    const k = mod(fromLE(await sha512(concat(R, pub, msg))), L);
    const s = mod(r + k * a, L);
    return concat(R, toLE(s));
  }

  async function sign(seed, msg) {
    seed = toU8(seed);
    msg = toU8(msg);
    if (seed.length === 32) {
      const sk = await wcPriv(seed);
      if (sk) {
        try { return new Uint8Array(await crypto.subtle.sign("Ed25519", sk, msg)); } catch {}
      }
    }
    return signBigInt(seed, msg);
  }

  async function verifyBigInt(pub, msg, sig) {
    try {
      pub = toU8(pub); sig = toU8(sig); msg = toU8(msg);
      if (sig.length !== 64 || pub.length !== 32) return false;
      const A = decode(pub); if (!A) return false;
      const Rp = decode(sig.slice(0, 32)); if (!Rp) return false;
      const s = fromLE(sig.slice(32));
      if (s >= L) return false;
      const k = mod(fromLE(await sha512(concat(sig.slice(0, 32), pub, msg))), L);
      const sG = mul(G, s);
      const RkA = add(Rp, mul(A, k));
      const e1 = encode(sG), e2 = encode(RkA);
      for (let i = 0; i < 32; i++) if (e1[i] !== e2[i]) return false;
      return true;
    } catch { return false; }
  }

  async function verify(pub, msg, sig) {
    try {
      pub = toU8(pub); sig = toU8(sig); msg = toU8(msg);
      if (sig.length !== 64 || pub.length !== 32) return false;
      const pk = await wcPub(pub);
      if (pk) {
        try { return await crypto.subtle.verify("Ed25519", pk, sig, msg); } catch {}
      }
      return verifyBigInt(pub, msg, sig);
    } catch { return false; }
  }

  window.LT = Object.assign(window.LT || {}, { ed25519: { keypairFromSeed, sign, signBigInt, verify, verifyBigInt } });
  if (window.LT && LT.registerSource) LT.registerSource("core/ed25519.js", __lt_core_ed25519);
})();
