// core/util.js — bytes/hex/base64, hashing, canonical JSON, async queue. Zero deps.
(function __lt_core_util(){
  const te = new TextEncoder(), td = new TextDecoder();
  const toU8 = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));

  const utf8 = (s) => te.encode(s);
  const text = (b) => td.decode(toU8(b));

  const hex = (b) => { b = toU8(b); let s = ""; for (const x of b) s += x.toString(16).padStart(2, "0"); return s; };
  const unhex = (h) => { const o = new Uint8Array(h.length >> 1); for (let i = 0; i < o.length; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; };

  const b64 = (b) => { b = toU8(b); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  const concat = (...as) => {
    let n = 0; for (const a of as) n += a.length;
    const o = new Uint8Array(n); let i = 0;
    for (const a of as) { o.set(a, i); i += a.length; }
    return o;
  };

  // crypto.subtle is gated behind a secure context. A phone reaching a peer over a plain
  // LAN address (http://192.168.x.x) is NOT a secure context, so subtle is undefined there
  // — yet crypto.getRandomValues still works. When subtle is absent we fall back to the
  // pure-JS digests below, which are bit-for-bit identical, so a claim signed on a phone
  // still verifies on a desktop and vice versa. Secure contexts keep the fast native path.
  const hasSubtle = () => typeof crypto !== "undefined" && !!crypto.subtle;

  // SHA-512 (FIPS 180-4) in BigInt. Only runs off the secure-context fast path; correctness
  // is what matters, not speed, and Ed25519 keys depend on it matching WebCrypto exactly.
  const _K512 = [
    0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
    0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
    0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
    0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
    0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
    0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
    0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
    0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
    0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
    0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
  ];
  function sha512Js(b) {
    b = toU8(b);
    const M = (1n << 64n) - 1n;
    const rotr = (x, n) => ((x >> n) | (x << (64n - n))) & M;
    let H = [
      0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
      0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
    ];
    const l = b.length;
    const withPad = new Uint8Array(((l + 144) >> 7) << 7);
    withPad.set(b); withPad[l] = 0x80;
    const dv = new DataView(withPad.buffer);
    const bits = BigInt(l) * 8n;
    dv.setBigUint64(withPad.length - 8, bits & M);
    dv.setBigUint64(withPad.length - 16, bits >> 64n);
    const w = new Array(80);
    for (let off = 0; off < withPad.length; off += 128) {
      for (let t = 0; t < 16; t++) w[t] = dv.getBigUint64(off + t * 8);
      for (let t = 16; t < 80; t++) {
        const s0 = rotr(w[t - 15], 1n) ^ rotr(w[t - 15], 8n) ^ (w[t - 15] >> 7n);
        const s1 = rotr(w[t - 2], 19n) ^ rotr(w[t - 2], 61n) ^ (w[t - 2] >> 6n);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) & M;
      }
      let [a, bb, c, d, e, f, g, h] = H;
      for (let t = 0; t < 80; t++) {
        const S1 = rotr(e, 14n) ^ rotr(e, 18n) ^ rotr(e, 41n);
        const ch = (e & f) ^ (~e & M & g);
        const t1 = (h + S1 + ch + _K512[t] + w[t]) & M;
        const S0 = rotr(a, 28n) ^ rotr(a, 34n) ^ rotr(a, 39n);
        const maj = (a & bb) ^ (a & c) ^ (bb & c);
        const t2 = (S0 + maj) & M;
        h = g; g = f; f = e; e = (d + t1) & M; d = c; c = bb; bb = a; a = (t1 + t2) & M;
      }
      H = H.map((x, i) => (x + [a, bb, c, d, e, f, g, h][i]) & M);
    }
    const out = new Uint8Array(64);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setBigUint64(i * 8, H[i]);
    return out;
  }
  function sha256Js(b) {
    const s = sha256Stream();
    s.update(toU8(b));
    return s.digest();
  }

  const sha256 = async (b) => (hasSubtle()
    ? new Uint8Array(await crypto.subtle.digest("SHA-256", toU8(b)))
    : sha256Js(b));
  const sha512 = async (b) => (hasSubtle()
    ? new Uint8Array(await crypto.subtle.digest("SHA-512", toU8(b)))
    : sha512Js(b));

  // Incremental SHA-256 for large payloads (carry fetch / stream ingest without one giant buffer).
  function sha256Stream() {
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const buf = new Uint8Array(64);
    let bufLen = 0;
    let totalLen = 0;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const block = () => {
      for (let i = 0; i < 16; i++) w[i] = (buf[i * 4] << 24) | (buf[i * 4 + 1] << 16) | (buf[i * 4 + 2] << 8) | buf[i * 4 + 3];
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, hh = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + hh) | 0;
    };
    return {
      update(u8) {
        u8 = toU8(u8);
        totalLen += u8.length;
        let off = 0;
        while (off < u8.length) {
          const take = Math.min(64 - bufLen, u8.length - off);
          buf.set(u8.subarray(off, off + take), bufLen);
          bufLen += take;
          off += take;
          if (bufLen === 64) { block(); bufLen = 0; }
        }
      },
      digest() {
        const bits = BigInt(totalLen) * 8n;
        buf[bufLen++] = 0x80;
        if (bufLen > 56) { while (bufLen < 64) buf[bufLen++] = 0; block(); bufLen = 0; }
        while (bufLen < 56) buf[bufLen++] = 0;
        for (let i = 0; i < 8; i++) buf[63 - i] = Number((bits >> BigInt(i * 8)) & 0xffn);
        block();
        const out = new Uint8Array(32);
        const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
        for (let i = 0; i < 8; i++) {
          out[i * 4] = hs[i] >>> 24; out[i * 4 + 1] = (hs[i] >>> 16) & 255;
          out[i * 4 + 2] = (hs[i] >>> 8) & 255; out[i * 4 + 3] = hs[i] & 255;
        }
        return out;
      },
    };
  }

  // deterministic JSON: object keys sorted recursively (signature canonical form)
  const canon = (v) => {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  };

  const now = () => Date.now();
  /** Preload / first-boot claims — old enough for trust-network newer signs to win on same pubkey. */
  const SEED_CLAIM_AGE_MS = 40 * 24 * 3600 * 1000;
  const seedClaimTs = () => now() - SEED_CLAIM_AGE_MS;
  /** Milliseconds that never repeat on this device, so two things made at once still have an order. */
  let ticked = 0;
  const tick = () => (ticked = Math.max(Date.now(), ticked + 1));
  const uid = () => hex(crypto.getRandomValues(new Uint8Array(8)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class AsyncQueue {
    constructor() { this.q = []; this.w = []; }
    push(v) { const w = this.w.shift(); w ? w(v) : this.q.push(v); }
    pop(timeoutMs = 30000) {
      if (this.q.length) return Promise.resolve(this.q.shift());
      return new Promise((res) => {
        const fn = (v) => { clearTimeout(t); res(v); };
        const t = setTimeout(() => { const i = this.w.indexOf(fn); if (i >= 0) this.w.splice(i, 1); res(undefined); }, timeoutMs);
        this.w.push(fn);
      });
    }
  }

  window.LT = Object.assign(window.LT || {}, {
    U: { utf8, text, hex, unhex, b64, unb64, concat, sha256, sha512, sha256Stream, canon, now, seedClaimTs, SEED_CLAIM_AGE_MS, tick, uid, sleep, toU8 },
    AsyncQueue,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/util.js", __lt_core_util);
})();
