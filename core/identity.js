// core/identity.js — 3 answers -> sha256 seed -> reproducible Ed25519 keypair + traceid (email-like alias).
(function __lt_core_identity(){
  const { U, ed25519 } = window.LT;

  // Answers 1 and 2 are things you remember, not things you type exactly: width, case, spaces
  // and punctuation never change the key. Answer 3 is a real password and counts every char.
  const fold = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const normalize = (answers) => [fold(answers[0]), fold(answers[1]), String(answers[2] ?? "")].join("\n");

  // ---- the slow way, for identities made from 2026-12-30 on ----------------------------------
  // scrypt (RFC 7914), N=2^16 r=8 p=1: every guess at three answers needs 64 MB and about a second,
  // where the first way lets one machine try millions. Plain JS on purpose: the same everywhere, also
  // on a page without WebCrypto. It gives way to the screen every few milliseconds and says how far it is.
  const SLOW = { N: 65536, r: 8, salt: "eus.identity/2" };
  async function hmac(key, msg) {
    const k = key.length > 64 ? await U.sha256(key) : key, a = new Uint8Array(64 + msg.length).fill(0x36, 0, 64), b = new Uint8Array(96).fill(0x5c, 0, 64);
    for (let i = 0; i < k.length; i++) { a[i] ^= k[i]; b[i] ^= k[i]; }
    a.set(msg, 64); b.set(await U.sha256(a), 64); return U.sha256(b);
  }
  async function stretch(pw, salt, len) { // PBKDF2-HMAC-SHA256, one round
    const out = new Uint8Array(len), m = new Uint8Array(salt.length + 4); m.set(salt);
    for (let i = 1, at = 0; at < len; i++, at += 32) { new DataView(m.buffer).setUint32(salt.length, i); out.set((await hmac(pw, m)).subarray(0, Math.min(32, len - at)), at); }
    return out;
  }
  async function scrypt(pw, salt, len, N, r, onStep) {
    const W = 32 * r, B = await stretch(pw, salt, W * 4), dv = new DataView(B.buffer), X = new Uint32Array(W), Y = new Uint32Array(W), V = new Uint32Array(N * W), T = new Uint32Array(16);
    for (let i = 0; i < W; i++) X[i] = dv.getUint32(i * 4, true);
    const mix = () => {
      T.set(X.subarray(W - 16, W));
      for (let b = 0; b < 2 * r; b++) {
        const at = b * 16; for (let i = 0; i < 16; i++) T[i] ^= X[at + i];
        let x0 = T[0], x1 = T[1], x2 = T[2], x3 = T[3], x4 = T[4], x5 = T[5], x6 = T[6], x7 = T[7], x8 = T[8], x9 = T[9], xa = T[10], xb = T[11], xc = T[12], xd = T[13], xe = T[14], xf = T[15], t;
        for (let i = 0; i < 4; i++) {
          t = x0 + xc | 0; x4 ^= t << 7 | t >>> 25; t = x4 + x0 | 0; x8 ^= t << 9 | t >>> 23; t = x8 + x4 | 0; xc ^= t << 13 | t >>> 19; t = xc + x8 | 0; x0 ^= t << 18 | t >>> 14;
          t = x5 + x1 | 0; x9 ^= t << 7 | t >>> 25; t = x9 + x5 | 0; xd ^= t << 9 | t >>> 23; t = xd + x9 | 0; x1 ^= t << 13 | t >>> 19; t = x1 + xd | 0; x5 ^= t << 18 | t >>> 14;
          t = xa + x6 | 0; xe ^= t << 7 | t >>> 25; t = xe + xa | 0; x2 ^= t << 9 | t >>> 23; t = x2 + xe | 0; x6 ^= t << 13 | t >>> 19; t = x6 + x2 | 0; xa ^= t << 18 | t >>> 14;
          t = xf + xb | 0; x3 ^= t << 7 | t >>> 25; t = x3 + xf | 0; x7 ^= t << 9 | t >>> 23; t = x7 + x3 | 0; xb ^= t << 13 | t >>> 19; t = xb + x7 | 0; xf ^= t << 18 | t >>> 14;
          t = x0 + x3 | 0; x1 ^= t << 7 | t >>> 25; t = x1 + x0 | 0; x2 ^= t << 9 | t >>> 23; t = x2 + x1 | 0; x3 ^= t << 13 | t >>> 19; t = x3 + x2 | 0; x0 ^= t << 18 | t >>> 14;
          t = x5 + x4 | 0; x6 ^= t << 7 | t >>> 25; t = x6 + x5 | 0; x7 ^= t << 9 | t >>> 23; t = x7 + x6 | 0; x4 ^= t << 13 | t >>> 19; t = x4 + x7 | 0; x5 ^= t << 18 | t >>> 14;
          t = xa + x9 | 0; xb ^= t << 7 | t >>> 25; t = xb + xa | 0; x8 ^= t << 9 | t >>> 23; t = x8 + xb | 0; x9 ^= t << 13 | t >>> 19; t = x9 + x8 | 0; xa ^= t << 18 | t >>> 14;
          t = xf + xe | 0; xc ^= t << 7 | t >>> 25; t = xc + xf | 0; xd ^= t << 9 | t >>> 23; t = xd + xc | 0; xe ^= t << 13 | t >>> 19; t = xe + xd | 0; xf ^= t << 18 | t >>> 14;
        }
        T[0] += x0; T[1] += x1; T[2] += x2; T[3] += x3; T[4] += x4; T[5] += x5; T[6] += x6; T[7] += x7; T[8] += x8; T[9] += x9; T[10] += xa; T[11] += xb; T[12] += xc; T[13] += xd; T[14] += xe; T[15] += xf;
        Y.set(T, ((b & 1) * r + (b >> 1)) * 16);
      }
      X.set(Y);
    };
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()); let t = now();
    const rest = async (done) => { if (now() - t < 12) return; if (onStep) onStep(done); await new Promise((f) => setTimeout(f, 0)); t = now(); };
    for (let i = 0; i < N; i++) { V.set(X, i * W); mix(); if (!(i & 63)) await rest(i / N / 2); }
    for (let i = 0; i < N; i++) { const j = (X[W - 16] & (N - 1)) * W; for (let q = 0; q < W; q++) X[q] ^= V[j + q]; mix(); if (!(i & 63)) await rest(0.5 + i / N / 2); }
    V.fill(0); for (let i = 0; i < W; i++) dv.setUint32(i * 4, X[i], true);
    const out = await stretch(pw, B, len); B.fill(0); X.fill(0); Y.fill(0); if (onStep) onStep(1); return out;
  }

  /** o: { v: 1 | 2, onStep(0..1) }. Without `v` it is the first way, as every identity before was made. */
  async function derive(answers, traceid, o) {
    if (!Array.isArray(answers) || answers.length !== 3) throw new Error("identity requires 3 answers");
    if (!fold(answers[0]) || !fold(answers[1]) || !String(answers[2] ?? ""))
      throw new Error("identity requires 3 non-empty answers");
    const said = U.utf8(normalize(answers)), seed = o && o.v === 2 ? await scrypt(said, U.utf8(SLOW.salt), 32, SLOW.N, SLOW.r, o.onStep) : await U.sha256(said);
    const kp = await ed25519.keypairFromSeed(seed);
    const tid = String(traceid || "").trim();
    if (!tid) throw new Error("identity needs traceid");
    return new Identity(kp.seed, kp.pub, tid);
  }

  /** The identity these answers open, whichever way it was made; null when neither is the one meant. */
  async function deriveFor(answers, traceid, isIt, onStep) {
    for (const v of [1, 2]) { const id = await derive(answers, traceid, { v, onStep }); if (isIt(id)) return id; Identity.wipe(id); }
    return null;
  }

  // Identity file secret stays in this module. Apps and ops RPC never receive sk.
  const FILE_FORMAT = "eus.identity/1";
  const FILE_ITER = 600000;
  const FILE_OPS = ["identity.export", "identity.import"];

  function identityFileOp(method, params) {
    const m = String(method || "").trim();
    if (FILE_OPS.includes(m)) return true;
    const tail = m.startsWith("ops.") ? m.slice(4) : m;
    if (tail === "call") {
      const ref = Array.isArray(params) ? params[0] : (params && typeof params === "object" ? (params.ref || params.method) : "");
      return FILE_OPS.includes(String(ref || "").trim());
    }
    return false;
  }

  function hexBytes(h, n) {
    const s = String(h || "").trim();
    if (!/^[0-9a-fA-F]+$/.test(s) || (n && s.length !== n * 2) || (s.length % 2)) throw new Error("identity file is incomplete");
    return U.unhex(s.toLowerCase());
  }

  async function fileKey(password, salt, iter) {
    const base = await crypto.subtle.importKey("raw", U.utf8(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  }

  async function pack(identity, password) {
    if (!identity || !identity.seed || !identity.pubHex || !identity.traceid) throw new Error("need identity");
    const doc = {
      format: FILE_FORMAT,
      traceid: identity.traceid,
      pub: identity.pubHex,
      created: new Date().toISOString(),
    };
    const pw = password == null ? "" : String(password);
    if (!pw) {
      doc.sk = U.hex(identity.seed);
      return doc;
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await fileKey(pw, salt, FILE_ITER);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, identity.seed));
    doc.enc = { kdf: "PBKDF2-SHA256", iter: FILE_ITER, salt: U.hex(salt), iv: U.hex(iv), ct: U.hex(ct) };
    return doc;
  }

  async function openPack(json, password) {
    let doc = json;
    if (typeof json === "string") {
      try { doc = JSON.parse(json); } catch { throw new Error("not an identity file"); }
    }
    if (!doc || doc.format !== FILE_FORMAT) throw new Error("not an identity file");
    const tid = String(doc.traceid || "").trim();
    const pub = String(doc.pub || "").trim().toLowerCase();
    if (!tid || !/^[0-9a-f]{64}$/.test(pub)) throw new Error("identity file is incomplete");
    if (doc.enc && doc.sk) throw new Error("identity file is incomplete");
    let seed;
    if (doc.enc) {
      const pw = password == null ? "" : String(password);
      if (!pw) throw new Error("need password");
      const enc = doc.enc;
      if (!enc || enc.kdf !== "PBKDF2-SHA256") throw new Error("identity file is incomplete");
      const iter = Number(enc.iter) || 0;
      if (iter < FILE_ITER) throw new Error("identity file is incomplete");
      const salt = hexBytes(enc.salt, 16);
      const iv = hexBytes(enc.iv, 12);
      const ct = hexBytes(enc.ct);
      if (ct.length < 16) throw new Error("identity file is incomplete");
      try {
        const key = await fileKey(pw, salt, iter);
        seed = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct));
      } catch (e) {
        if (String(e && e.message || e) === "identity file is incomplete") throw e;
        throw new Error("wrong password");
      }
    } else {
      if (!doc.sk) throw new Error("identity file is incomplete");
      seed = hexBytes(doc.sk, 32);
    }
    if (seed.length !== 32) {
      try { seed.fill(0); } catch {}
      throw new Error("identity file is incomplete");
    }
    const held = seed.slice();
    try { seed.fill(0); } catch {}
    let kp;
    try {
      kp = await ed25519.keypairFromSeed(held);
      if (U.hex(kp.pub) !== pub) throw new Error("identity file does not match");
      return new Identity(kp.seed, kp.pub, tid);
    } catch (e) {
      try { held.fill(0); } catch {}
      try { if (kp && kp.seed) kp.seed.fill(0); } catch {}
      throw e;
    }
  }

  class Identity {
    constructor(seed, pub, traceid) {
      this.seed = seed;
      this.pub = pub;
      this.pubHex = U.hex(pub);
      const tid = String(traceid || "").trim();
      if (!tid) throw new Error("identity needs traceid");
      const reserved = window.LT.RESERVED_TRACEIDS || ["tag", "config", "to"];
      if (reserved.includes(tid)) throw new Error("traceid reserved: " + tid);
      this.traceid = tid;
    }
    setTraceid(t) {
      const tid = String(t || "").trim();
      if (!tid) throw new Error("traceid empty");
      const reserved = (window.LT.RESERVED_TRACEIDS || ["tag", "config", "to"]);
      if (reserved.includes(tid)) throw new Error("traceid reserved: " + tid);
      this.traceid = tid;
    }
    sign(msg) { return window.LT.ed25519.sign(this.seed, msg); }
    static wipe(id) {
      try { if (id && id.seed && id.seed.fill) id.seed.fill(0); } catch {}
    }
    static pack = pack;
    static openPack = openPack;
    static FORMAT = FILE_FORMAT;
    static FILE_ITER = FILE_ITER;
    static verify(pubHex, msg, sigHex) {
      const m = typeof msg === "string" ? U.utf8(msg) : msg;
      return window.LT.ed25519.verify(U.unhex(pubHex), m, U.unhex(sigHex));
    }
  }

  window.LT = Object.assign(window.LT, {
    Identity, deriveIdentity: derive, deriveFor, _scrypt: scrypt,
    identityFileOp,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/identity.js", __lt_core_identity);
})();
