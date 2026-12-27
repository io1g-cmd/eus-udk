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

  const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", toU8(b)));
  const sha512 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-512", toU8(b)));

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
    U: { utf8, text, hex, unhex, b64, unb64, concat, sha256, sha512, sha256Stream, canon, now, seedClaimTs, SEED_CLAIM_AGE_MS, uid, sleep, toU8 },
    AsyncQueue,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/util.js", __lt_core_util);
})();
