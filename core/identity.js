// core/identity.js — 3 answers -> sha256 seed -> reproducible Ed25519 keypair + traceid (email-like alias).
(function __lt_core_identity(){
  const { U, ed25519 } = window.LT;

  // Answers 1 and 2 are things you remember, not things you type exactly: width, case, spaces
  // and punctuation never change the key. Answer 3 is a real password and counts every char.
  const fold = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const normalize = (answers) => [fold(answers[0]), fold(answers[1]), String(answers[2] ?? "")].join("\n");

  async function derive(answers, traceid) {
    if (!Array.isArray(answers) || answers.length !== 3) throw new Error("identity requires 3 answers");
    if (!fold(answers[0]) || !fold(answers[1]) || !String(answers[2] ?? ""))
      throw new Error("identity requires 3 non-empty answers");
    const seed = await U.sha256(U.utf8(normalize(answers)));
    const kp = await ed25519.keypairFromSeed(seed);
    const tid = String(traceid || "").trim();
    if (!tid) throw new Error("identity needs traceid");
    return new Identity(kp.seed, kp.pub, tid);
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
    Identity, deriveIdentity: derive,
    identityFileOp,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/identity.js", __lt_core_identity);
})();
