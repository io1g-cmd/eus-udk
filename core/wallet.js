// core/wallet.js — Web3 wallet delegation, rotation/recovery chains, and circle-to-chain proposals.
//
// Principle: "they come to us." The EUS Ed25519 key is always generated on the user's own device.
// We NEVER derive an EUS identity from a wallet signature.
//
// Security invariants:
// 1. Strict linked chains: a rotation counts ONLY when `prev` is a known valid linked claim of the
//    same root and `seq === prev.seq + 1` (with matching `oldPub`). Partial history is reported
//    explicitly (`partialHistory: true`, `status: "pending_predecessor"`), never presented as settled.
// 2. Old-key co-sign vs wallet-only wait:
//    - Valid `sigOld` by an unrevoked predecessor key settles immediately (unless equivocated).
//    - A wallet-only rotation stays on the prior key and waits, counted ONLY from when THIS device
//      first saw the claim (`firstSeen`, persisted in `k.local`), NEVER from self-declared `issued`.
//    - During the wait, the old key can sign an objection (`wallet.object`); once objected, the
//      rotation NEVER auto-activates on timeout — only bonded kin majority can decide.
// 3. No clock/hash tie-break on rivals: conflicting un-cosigned rotations stay on the prior key
//    (`status: "contested"`) until a unique valid co-sign or a clear bonded kin majority resolves it.
// 4. Scoped revocations: a revocation is valid ONLY from the target claim's own EUS key (`eusPub`)
//    or its own wallet address (`address`); strangers can never revoke or strip co-sign privilege.
// 5. Proven pre-loss kin: kin means ripe bonded peers of the OLD account (reusing `core/bond.js`
//    `verifyGenesis`, `verifyBase`, `RIPE = 40` days, predating the rotation). If no pre-loss bond
//    evidence is available, kin is unknown (`status: "pending_kin_unknown"`), never open to strangers.
// 6. Host-only enforcement: providers, link, request, complete, rotate, revoke, confirm, object,
//    bondEvidence, and chain.enable are HOST_ONLY in `core/gate.js` and defended here via `_by`.
// 7. Verified-only, flood-resistant, order-independent storage: `ingestClaim` rejects invalid claims;
//    compaction always pins the settled claim and bounds candidates/orphans deterministically by hash.
// 8. Circle decision to chain (`chain.propose`): off by default behind local `chain.enable`, verifies
//    closed passed Round Table and circle-administered contract, emits unsigned EIP-1559 package only.
(function __lt_core_wallet() {
  const WALLET_V = "eus.wallet.delegation/1";
  const REVOKE_V = "eus.wallet.revoke/1";
  const CONFIRM_V = "eus.wallet.confirm/1";
  const OBJECT_V = "eus.wallet.object/1";
  const DOMAIN_NAME = "EUS Identity Delegation";
  const DOMAIN_VERSION = "1";
  const ACK_PREFIX = "eus-wallet-ack/1\n";
  const COSIGN_PREFIX = "eus-wallet-cosign/1\n";
  const REVOKE_EUS_PREFIX = "eus-wallet-revoke/1\n";
  const CONFIRM_PREFIX = "eus-wallet-confirm/1\n";
  const OBJECT_PREFIX = "eus-wallet-object/1\n";
  const KIN_ROOT_PREFIX = "eus-kin-root/1\n";
  const EIP191_HEADER = "EUS Identity Delegation v1\n";
  const EIP191_REVOKE_HEADER = "EUS Identity Revocation v1\n";
  const ZERO32 = "0".repeat(64);
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const HASH_RE = /^[0-9a-f]{64}$/i;
  const SIG_RE = /^[0-9a-f]{128}$/i;
  const DEFAULT_TTL_MS = 365 * 86400000;
  const DEFAULT_WAIT_MS = 24 * 3600000;
  const CLOCK_SKEW_MS = 5 * 60000;
  const MAX_CANDIDATES = 16;
  const MAX_ORPHANS = 16;
  const MAX_SEEN_CACHE = 4096;
  const MIN_KIN_FLOOR = 2;
  const CHAIN_CFG_KEY = ["chain", "config"];
  const SEEN_LOCAL_KEY = ["wallet", "seen"];
  const SETTLED_LOCAL_KEY = ["wallet", "settled"];
  const PAIR_SEEN_KEY = ["wallet", "pairSeen"];
  const LOCK_JOURNAL_KEY = ["lock", "journal"];
  const LOCK_ITEMS_KEY = ["lock", "items"];
  const LOCK_PAIRS_KEY = ["lock", "pairings"];
  const LOCK_DELIVERY_KEY = ["lock", "delivery"];
  const LOCK_RESEAL_KEY = ["lock", "reseal"];
  const LOCK_DEVKEY_KEY = ["lock", "devKey"];
  const LOCK_DEVPINS_KEY = ["lock", "devPins"];
  const LOCK_HANDOFFS_KEY = ["lock", "handoffs"];
  const MOVE_STORAGE_KEY = "eus-lock-move";
  const MOVE_LOCK_KEY = "eus-lock-move-lock";
  const HANDOFF_V = "eus.lock.handoff/1";
  const SAS_WORDS = [
    "amber", "brook", "cedar", "coral", "dawn", "elm", "fern", "flint",
    "glen", "grove", "harbor", "hazel", "ivory", "jade", "larch", "linen",
    "maple", "meadow", "mist", "moss", "oak", "opal", "pearl", "pine",
    "quartz", "reed", "river", "sage", "shore", "slate", "stone", "willow",
  ];
  const TAB_ID = "tab-" + Math.random().toString(36).slice(2, 10);
  const PAIR_V = "eus.lock.pair/1";
  const REMOVE_V = "eus.lock.remove/1";
  const HELD_V = "eus.lock.held/1";
  const RESET_V = "eus.lock.reset/1";
  const RESET_CONFIRM_V = "eus.lock.reset.confirm/1";
  const RESET_OBJECT_V = "eus.lock.reset.object/1";
  const KEYFILE_V = "eus.lock.keyfile/1";
  const PAIR_PREFIX = "eus-lock-pair/1\n";
  const REMOVE_PREFIX = "eus-lock-remove/1\n";
  const HELD_PREFIX = "eus-lock-held/1\n";
  const L2_SIG_PREFIX = "eus-lock-l2-sig/1\n";
  const RESET_PREFIX = "eus-lock-reset/1\n";
  const RESET_CONFIRM_PREFIX = "eus-lock-reset-confirm/1\n";
  const RESET_OBJECT_PREFIX = "eus-lock-reset-object/1\n";
  const L2_DOMAIN = "eus.lock.l2/1\0";
  const L2_SALT_DOMAIN = "eus.lock.l2.salt/1\0";
  const L2_FILE_DOMAIN = "eus.lock.l2.file/1\0";
  const ADDR_RE = /^0x[0-9a-f]{40}$/i;
  const ETH_SIG_RE = /^0x[0-9a-f]{130,}$/i;
  const KEYFILE_ITER = 600000;
  const DEFAULT_RIPE_DAYS = 40;
  const ITEM_TTL_MS = 40 * 86400000;
  const JOURNAL_MAX = 256;
  const WEAK_COMMON = new Set([
    "password", "password1", "password123", "password1234", "qwertyuiop",
    "1234567890", "123456789012", "0000000000", "letmein1234", "admin123456",
  ]);
  let _testScrypt = null; // test-only override for fast CI runs; production uses RFC 7914 N=65536 r=8

  const EIP712_DELEGATION_TYPES = {
    Delegation: [
      { name: "statement", type: "string" },
      { name: "purpose", type: "string" },
      { name: "address", type: "address" },
      { name: "eusKey", type: "string" },
      { name: "eusTid", type: "string" },
      { name: "prev", type: "bytes32" },
      { name: "oldKey", type: "string" },
      { name: "seq", type: "uint64" },
      { name: "issued", type: "uint64" },
      { name: "expires", type: "uint64" },
      { name: "nonce", type: "string" },
    ],
  };

  const EIP712_REVOCATION_TYPES = {
    Revocation: [
      { name: "statement", type: "string" },
      { name: "action", type: "string" },
      { name: "address", type: "address" },
      { name: "targetHash", type: "bytes32" },
      { name: "eusKey", type: "string" },
      { name: "seq", type: "uint64" },
      { name: "issued", type: "uint64" },
      { name: "nonce", type: "string" },
    ],
  };

  /** Explicit contract of what moves vs what needs confirmation vs what cannot move. */
  const WHAT_MOVES = Object.freeze({
    automatic: [
      "Wallet address -> current EUS key delegation pointer (offline verifiable once linked and settled)",
      "Signed public/readable history attribution across linked keys",
      "Updated contact pointer (new pubkey and TraceID) for peers who verify the linked chain",
    ],
    friendConfirms: [
      "Contacts and circle tags in each friend's local roster",
      "Bilateral bonds (age, first day, net balance) via bond.kin / bond.know",
      "Contested, objected, or wallet-less rotations via pre-loss ripe bonded kin majority",
    ],
    cannotMove: [
      "Data sealed (core/seal.js) to the lost old EUS key (cryptographically unrecoverable without the old secret)",
      "Device-local secrets (k.local, PIN vault, BIP39 words outer key unless restored from its 12 words)",
    ],
  });

  const L = () => window.LT;
  const U = () => L().U;
  const O = () => L().Outer;
  const B = () => L().Bond;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, n || 200);
  const nowMs = () => (U() && typeof U().now === "function" ? U().now() : Date.now());
  const toSegs = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map((x) => String(x).trim()).filter(Boolean);
  const keyOf = (segs) => segs.join("\n");

  let _domainSalt = null;
  async function domainSalt() {
    if (!_domainSalt) _domainSalt = "0x" + U().hex(await U().sha256(U().utf8(WALLET_V)));
    return _domainSalt;
  }
  async function eip712Domain() {
    return { name: DOMAIN_NAME, version: DOMAIN_VERSION, salt: await domainSalt() };
  }
  async function kinRootPrev(oldPub) {
    return U().hex(await U().sha256(U().utf8(KIN_ROOT_PREFIX + lc(oldPub))));
  }
  function randNonce() {
    const b = new Uint8Array(16);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    return U().hex(b);
  }
  function assertHostOnly(p, name) {
    if (p && Array.isArray(p._by) && p._by.length) {
      const err = new Error(name + " is host-only and unavailable to sandboxed apps");
      err.name = "PermissionDenied";
      throw err;
    }
  }
  function normHash32(v) {
    const s = lc(v).replace(/^0x/, "");
    return HASH_RE.test(s) ? s : "";
  }
  function isoOrNever(ms) {
    const n = Number(ms) || 0;
    return n > 0 ? new Date(n).toISOString() : "never";
  }

  // ---- Human-readable statements & canonical hashes -----------------------------------------
  function formatDelegationStatement(body) {
    const who = body.mode === "kin"
      ? `Old EUS key ${body.oldPub} hands over identity to EUS key ${body.eusPub} (${body.eusTid || "no-tid"}).`
      : `Address ${body.address} lets EUS key ${body.eusPub} (${body.eusTid || "no-tid"}) speak for it.`;
    return [
      "EUS Identity Delegation",
      who,
      `Purpose: ${body.purpose}`,
      `Sequence: ${body.seq}`,
      `Previous: 0x${body.prev}`,
      `Issued: ${isoOrNever(body.issued)}`,
      `Expires: ${isoOrNever(body.expires)}`,
      `Nonce: ${body.nonce}`,
    ].join("\n");
  }

  function formatRevocationStatement(body) {
    return [
      "EUS Identity Revocation",
      `Revoke EUS delegation 0x${body.targetHash} for key ${body.eusPub}.`,
      body.address ? `Address: ${body.address}` : "Mode: kin",
      `Sequence: ${body.seq}`,
      `Issued: ${isoOrNever(body.issued)}`,
      `Nonce: ${body.nonce}`,
    ].join("\n");
  }

  function canonicalBody(raw) {
    const o = obj(raw);
    const mode = o.mode === "kin" ? "kin" : "wallet";
    const address = mode === "wallet" ? O().assertAddress(o.address, false) : "";
    const eusPub = lc(o.eusPub || o.eusKey);
    if (!PUB_RE.test(eusPub)) throw new Error("eusPub must be 64-hex Ed25519 public key");
    const eusTid = str(o.eusTid || "", 120);
    const prev = normHash32(o.prev || ZERO32);
    if (!prev) throw new Error("prev must be 32-byte hex hash");
    const oldPub = o.oldPub || o.oldKey ? lc(o.oldPub || o.oldKey) : "";
    if (oldPub && !PUB_RE.test(oldPub)) throw new Error("oldPub must be 64-hex Ed25519 public key");
    const seq = Math.floor(Number(o.seq));
    if (!Number.isSafeInteger(seq) || seq < 0) throw new Error("seq must be a non-negative integer");
    if (seq === 0 && mode === "wallet" && prev !== ZERO32) throw new Error("genesis delegation must use zero prev");
    if (seq > 0 && prev === ZERO32) throw new Error("rotation requires non-zero prev statement hash");
    if (mode === "kin" && !oldPub) throw new Error("kin recovery requires oldPub");
    const purpose = str(o.purpose || (seq > 0 ? "rotate" : "delegate"), 64) || "delegate";
    const issued = Math.floor(Number(o.issued));
    const expires = Math.floor(Number(o.expires == null ? 0 : o.expires));
    if (!Number.isSafeInteger(issued) || issued <= 0) throw new Error("issued must be a positive timestamp");
    if (!Number.isSafeInteger(expires) || expires < 0) throw new Error("expires must be 0 or a timestamp");
    if (expires > 0 && expires <= issued) throw new Error("expires must be after issued");
    const nonce = str(o.nonce || "", 64);
    if (!/^[0-9a-f]{16,64}$/i.test(nonce)) throw new Error("nonce must be 16..64 hex chars");
    const out = {
      v: WALLET_V,
      mode,
      purpose,
      address,
      eusPub,
      eusTid,
      prev,
      oldPub,
      seq,
      issued,
      expires,
      nonce: nonce.toLowerCase(),
    };
    const statement = formatDelegationStatement(out);
    const chk = O().validateText(statement);
    if (!chk.ok) throw new Error("Invalid statement text: " + chk.why);
    return out;
  }

  async function statementHashOf(body) {
    return U().hex(await U().sha256(U().utf8(U().canon(canonicalBody(body)))));
  }

  async function buildDelegationTypedData(body) {
    const b = canonicalBody(body);
    if (b.mode !== "wallet") throw new Error("EIP-712 typed data applies to wallet mode");
    const domain = await eip712Domain();
    const message = {
      statement: formatDelegationStatement(b),
      purpose: b.purpose,
      address: b.address,
      eusKey: b.eusPub,
      eusTid: b.eusTid,
      prev: "0x" + b.prev,
      oldKey: b.oldPub,
      seq: String(b.seq),
      issued: String(b.issued),
      expires: String(b.expires),
      nonce: b.nonce,
    };
    return {
      types: Object.assign({ EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "salt", type: "bytes32" },
      ] }, EIP712_DELEGATION_TYPES),
      primaryType: "Delegation",
      domain,
      message,
    };
  }

  function buildDelegationPersonalText(body) {
    return EIP191_HEADER + formatDelegationStatement(canonicalBody(body));
  }

  async function buildRevocationTypedData(rev) {
    const domain = await eip712Domain();
    return {
      types: Object.assign({ EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "salt", type: "bytes32" },
      ] }, EIP712_REVOCATION_TYPES),
      primaryType: "Revocation",
      domain,
      message: {
        statement: formatRevocationStatement(rev),
        action: "revoke",
        address: rev.address,
        targetHash: "0x" + rev.targetHash,
        eusKey: rev.eusPub,
        seq: String(rev.seq),
        issued: String(rev.issued),
        nonce: rev.nonce,
      },
    };
  }

  function buildRevocationPersonalText(rev) {
    return EIP191_REVOKE_HEADER + formatRevocationStatement(rev);
  }

  async function eusAckBytes(body, hash, sigType, walletSig) {
    const walletSigHash = walletSig ? U().hex(await U().sha256(U().utf8(lc(walletSig)))) : "";
    return U().utf8(ACK_PREFIX + U().canon({
      hash,
      mode: body.mode,
      address: body.address,
      eusPub: body.eusPub,
      eusTid: body.eusTid,
      prev: body.prev,
      oldPub: body.oldPub,
      seq: body.seq,
      issued: body.issued,
      expires: body.expires,
      nonce: body.nonce,
      sigType: sigType || "none",
      walletSigHash,
    }));
  }

  const cosignBytes = (hash) => U().utf8(COSIGN_PREFIX + hash);
  const revokeEusBytes = (rev) => U().utf8(REVOKE_EUS_PREFIX + U().canon({
    v: REVOKE_V,
    targetHash: rev.targetHash,
    address: rev.address || "",
    eusPub: rev.eusPub,
    seq: rev.seq,
    issued: rev.issued,
    nonce: rev.nonce,
  }));
  const confirmBytes = (att) => U().utf8(CONFIRM_PREFIX + U().canon({
    v: CONFIRM_V,
    targetHash: att.targetHash,
    kinPub: att.kinPub,
    oldPub: att.oldPub || "",
    newPub: att.newPub,
    ts: att.ts,
  }));
  const objectBytes = (ob) => U().utf8(OBJECT_PREFIX + U().canon({
    v: OBJECT_V,
    targetHash: ob.targetHash,
    oldPub: ob.oldPub,
    prev: ob.prev || "",
    ts: ob.ts,
    reason: ob.reason || "",
  }));

  // ---- Constant-time helpers, secret wiping, L2 derivation, and Pairing / Reset verification ----
  function mkLockErr(code, msg) {
    const e = new Error(msg);
    e.code = code;
    return e;
  }
  function ctEqual(a, b) {
    const ua = typeof a === "string" ? U().utf8(a) : U().toU8(a);
    const ub = typeof b === "string" ? U().utf8(b) : U().toU8(b);
    let diff = ua.length ^ ub.length;
    const n = Math.min(ua.length, ub.length);
    for (let i = 0; i < n; i++) diff |= (ua[i] ^ ub[i]);
    return diff === 0;
  }
  function wipeBuf(...bufs) {
    for (const b of bufs) {
      try { if (b && typeof b.fill === "function") b.fill(0); } catch {}
    }
  }
  function ripeMsOf(o) {
    if (o && o.ripeMs != null) return Math.max(0, Number(o.ripeMs));
    const days = (B() && Number(B().RIPE)) || DEFAULT_RIPE_DAYS;
    return days * 86400000;
  }
  const foldAns = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const normAnswers = (answers) => {
    if (!Array.isArray(answers) || answers.length !== 3) throw mkLockErr("bad_answers", "L2 password factor requires the 3 daily answers");
    if (!foldAns(answers[0]) || !foldAns(answers[1]) || !String(answers[2] ?? "")) {
      throw mkLockErr("bad_answers", "all 3 daily answers must be non-empty");
    }
    return [foldAns(answers[0]), foldAns(answers[1]), String(answers[2] ?? "")].join("\n");
  };

  /** Pure read-only password strength evaluator for screens (stores NOTHING). */
  function evaluatePasswordStrength(password, answers) {
    const pw = String(password == null ? "" : password).normalize("NFKC");
    const reasons = [];
    if (!pw) return { ok: false, level: "empty", score: 0, reasons: ["empty"] };
    if (pw.length < 10) reasons.push("too_short");
    const low = pw.toLowerCase().replace(/\s+/g, "");
    if (WEAK_COMMON.has(low)) reasons.push("common");
    if (/^(.)\1+$/.test(pw)) reasons.push("repeated");
    if (/^(0123456789|1234567890|abcdefghij|qwertyuiop)/i.test(low) && new Set(low).size <= 10 && pw.length < 16) {
      reasons.push("sequence");
    }
    const uniq = new Set([...pw]).size;
    if (uniq < 5) reasons.push("low_variety");
    let classes = 0;
    if (/[a-z]/.test(pw)) classes++;
    if (/[A-Z]/.test(pw)) classes++;
    if (/[0-9]/.test(pw)) classes++;
    if (/[^a-zA-Z0-9]/.test(pw)) classes++;
    if (pw.length < 12 && classes < 2) reasons.push("needs_mix");
    if (Array.isArray(answers)) {
      for (const a of answers) {
        const as = String(a == null ? "" : a).normalize("NFKC").trim();
        if (as && (pw === as || pw.toLowerCase() === as.toLowerCase())) {
          if (!reasons.includes("matches_answer")) reasons.push("matches_answer");
        }
      }
    }
    const ok = reasons.length === 0;
    let score = 0;
    if (ok) {
      score = 2;
      if (pw.length >= 14 && classes >= 2) score = 3;
      if (pw.length >= 16 && classes >= 3 && uniq >= 10) score = 4;
    } else if (pw.length >= 8 && !reasons.includes("common") && !reasons.includes("repeated")) {
      score = 1;
    }
    const levels = ["weak", "fair", "good", "good", "strong"];
    return { ok, level: ok ? (score >= 4 ? "strong" : "good") : levels[score], score, reasons };
  }

  /** Refuse weak security passwords at setting time (known cost: offline scrypt if L1 + pairing both stolen). */
  function assertPasswordStrength(password, answers) {
    const r = evaluatePasswordStrength(password, answers);
    if (!r.ok) throw mkLockErr("weak_password", "Security password is weak: " + r.reasons.join(", "));
  }

  async function keyfileAesKey(pw, salt, iter) {
    const base = await crypto.subtle.importKey("raw", U().utf8(String(pw)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  }

  async function makeKeyFile(password) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const pw = password == null ? "" : String(password);
    const doc = { format: KEYFILE_V, created: new Date().toISOString() };
    try {
      if (!pw) {
        doc.secret = U().hex(raw);
      } else {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const key = await keyfileAesKey(pw, salt, KEYFILE_ITER);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, raw));
        doc.enc = { kdf: "PBKDF2-SHA256", iter: KEYFILE_ITER, salt: U().hex(salt), iv: U().hex(iv), ct: U().hex(ct) };
      }
      return doc;
    } finally {
      wipeBuf(raw);
    }
  }

  async function openKeyFile(rawFile, filePassword) {
    let doc = rawFile;
    if (typeof rawFile === "string") {
      try { doc = JSON.parse(rawFile); } catch { throw mkLockErr("bad_keyfile", "Invalid key file JSON"); }
    }
    if (!doc || doc.format !== KEYFILE_V) throw mkLockErr("bad_keyfile", "Not an EUS lock key file");
    if (doc.enc) {
      const pw = filePassword == null ? "" : String(filePassword);
      if (!pw) throw mkLockErr("bad_keyfile", "Key file password required");
      const enc = doc.enc;
      if (!enc || enc.kdf !== "PBKDF2-SHA256" || Number(enc.iter) < KEYFILE_ITER) throw mkLockErr("bad_keyfile", "Key file is incomplete");
      try {
        const key = await keyfileAesKey(pw, U().unhex(enc.salt), Number(enc.iter));
        const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: U().unhex(enc.iv) }, key, U().unhex(enc.ct)));
        if (plain.length !== 32) { wipeBuf(plain); throw mkLockErr("bad_keyfile", "Key file secret has wrong length"); }
        return plain;
      } catch (e) {
        if (e && e.code) throw e;
        throw mkLockErr("wrong_password", "Wrong key file password");
      }
    }
    if (typeof doc.secret === "string" && /^[0-9a-f]{64}$/i.test(doc.secret.trim())) {
      return U().unhex(doc.secret.trim().toLowerCase());
    }
    throw mkLockErr("bad_keyfile", "Key file missing secret");
  }

  function isL2KeyId(v) {
    const s = lc(v);
    return PUB_RE.test(s) || ADDR_RE.test(s);
  }
  function normL2KeyId(v) {
    const s = String(v == null ? "" : v).trim();
    if (ADDR_RE.test(s)) return lc(O().assertAddress(s, false));
    if (PUB_RE.test(s)) return lc(s);
    return "";
  }
  function formatPairingStatement(core) {
    return [
      "EUS Lock Pairing",
      `L1 key: ${core.l1}`,
      `L2 key: ${core.l2} (${core.l2Kind})`,
      `Sequence: ${core.seq}`,
      `Previous: 0x${core.prev}`,
      `Issued: ${isoOrNever(core.issued)}`,
      `Nonce: ${core.nonce}`,
    ].join("\n");
  }
  function formatRemoveStatement(core) {
    return [
      "EUS Lock Removal",
      `L1 key: ${core.l1}`,
      `Remove previous: 0x${core.prev}`,
      `Sequence: ${core.seq}`,
      `Issued: ${isoOrNever(core.issued)}`,
      `Nonce: ${core.nonce}`,
    ].join("\n");
  }
  function formatL2RotationStatement(body, claimHash, pairHash, pairSeq, carryDevices) {
    const devs = Array.isArray(carryDevices) && carryDevices.length ? carryDevices.map(String).sort().join(",") : "none";
    return [
      "EUS Lock Rotation",
      `L1 key: ${body.oldPub}`,
      `New key: ${body.eusPub} (${body.eusTid || "no-tid"})`,
      `Claim: 0x${lc(claimHash)}`,
      `Pairing: 0x${lc(pairHash)} (seq ${pairSeq | 0})`,
      `Sequence: ${body.seq}`,
      `Carry devices: ${devs}`,
      `Nonce: ${body.nonce}`,
    ].join("\n");
  }
  function formatResetObjectStatement(ob) {
    return [
      "EUS Lock Reset Objection",
      `L1 key: ${ob.l1}`,
      `L2 key: ${ob.l2}`,
      `Reset: 0x${ob.resetHash}`,
      `Pairing: 0x${ob.pairHash}`,
      `Timestamp: ${isoOrNever(ob.ts)}`,
    ].join("\n");
  }

  async function verifyL2Sig(l2Id, readableText, rawBytes, sig) {
    const id = normL2KeyId(l2Id);
    if (!id || !sig || typeof sig !== "string") return false;
    if (ADDR_RE.test(id)) {
      if (!ETH_SIG_RE.test(sig.trim())) return false;
      try {
        const rec = await O().recoverPersonal(readableText, sig.trim());
        return ctEqual(lc(rec), id);
      } catch { return false; }
    }
    const hexSig = lc(sig);
    if (!SIG_RE.test(hexSig)) return false;
    try { return !!(await L().Identity.verify(id, rawBytes, hexSig)); }
    catch { return false; }
  }

  /**
   * Unified L2 second-factor interface (ONE factor needed):
   * - password: slow scrypt over (3 answers + password) with domain eus.lock.l2/1 -> Ed25519 key (wiped after sign)
   * - file / bytes: random 256-bit key file or raw bytes -> Ed25519 key (wiped after sign)
   * - hardware / wallet: hardware key or wallet IS the L2 key directly! Signs each readable, nonce-bound
   *   statement on its own screen (EIP-191 personal_sign or Ed25519 hardware sign). NEVER derives any secret from any signature!
   */
  async function deriveL2(factorIn, l1PubHex, opts) {
    const f = obj(factorIn);
    const o = obj(opts);
    const l1 = lc(l1PubHex);
    if (!PUB_RE.test(l1)) throw mkLockErr("bad_l1", "L2 requires valid 64-hex L1 public key");
    const kind = lc(f.kind || (f.password != null ? "password" : f.secretFile ? "file" : f.bytes ? "bytes" : (f.signer || f.provider || f.address || f.sign) ? "hardware" : ""));

    if (kind === "hardware" || kind === "wallet") {
      // Hardware key or wallet IS the L2 key directly — ZERO secret derived from any signature!
      const provider = f.provider || null;
      let address = f.address ? normL2KeyId(f.address) : "";
      if (!address && provider && typeof provider.request === "function") {
        const accts = await provider.request({ method: "eth_accounts" }).catch(() => null)
          || await provider.request({ method: "eth_requestAccounts" }).catch(() => null);
        if (Array.isArray(accts) && accts[0]) address = normL2KeyId(accts[0]);
      }
      const edPub = !address && f.pub ? normL2KeyId(f.pub) : "";
      const keyId = address || edPub;
      if (!keyId) throw mkLockErr("bad_hardware", "Hardware/wallet L2 factor requires its public address or pubkey");
      const signer = typeof f.signer === "function" ? f.signer
        : (typeof f.sign === "function" ? f.sign
          : (provider && typeof provider.request === "function"
            ? async (readableText) => {
              const hexMsg = "0x" + U().hex(U().utf8(readableText));
              return provider.request({ method: "personal_sign", params: [hexMsg, address] });
            }
            : null));
      if (!signer) throw mkLockErr("bad_signer", "Hardware/wallet L2 factor requires signer(statementText) or EIP-1193 provider");
      return {
        kind,
        pubHex: keyId,
        direct: true,
        async signStatement(readableText, rawBytes) {
          const out = ADDR_RE.test(keyId)
            ? await signer(readableText)
            : await signer(rawBytes, readableText);
          if (typeof out === "string") return out.trim();
          return U().hex(U().toU8(out));
        },
        wipe() {},
      };
    }

    let seed = null;
    if (kind === "password") {
      const ansNorm = normAnswers(f.answers);
      const pw = String(f.password == null ? "" : f.password).normalize("NFKC");
      if (!pw) throw mkLockErr("bad_password", "Security password is required");
      if (o.checkStrength) assertPasswordStrength(pw, f.answers);
      const input = U().utf8(L2_DOMAIN + ansNorm + "\0" + pw);
      const salt = U().utf8(L2_SALT_DOMAIN + l1);
      const sc = L()._scrypt;
      if (typeof sc !== "function") { wipeBuf(input); throw mkLockErr("no_scrypt", "scrypt unavailable"); }
      const N = (o.useRealScrypt || !_testScrypt) ? 65536 : _testScrypt.N;
      const r = (o.useRealScrypt || !_testScrypt) ? 8 : _testScrypt.r;
      try {
        seed = await sc(input, salt, 32, N, r, o.onStep);
      } finally {
        wipeBuf(input, salt);
      }
    } else if (kind === "file" || kind === "bytes") {
      const raw = kind === "file" ? await openKeyFile(f.secretFile, f.filePassword) : U().toU8(f.bytes).slice();
      if (raw.length < 16) { wipeBuf(raw); throw mkLockErr("weak_secret", "Key file or bytes secret must be at least 16 bytes"); }
      const pre = U().concat(U().utf8(L2_FILE_DOMAIN + l1 + "\0"), raw);
      try { seed = await U().sha256(pre); }
      finally { wipeBuf(raw, pre); }
    } else {
      throw mkLockErr("bad_factor", "Unsupported second factor kind: " + (kind || "(none)"));
    }

    const kp = await L().ed25519.keypairFromSeed(seed);
    const pubHex = U().hex(kp.pub);
    return {
      kind,
      pubHex,
      direct: false,
      pub: kp.pub,
      sign: (msg) => L().ed25519.sign(kp.seed, msg),
      async signStatement(_readableText, rawBytes) {
        return U().hex(await L().ed25519.sign(kp.seed, rawBytes));
      },
      wipe() { wipeBuf(seed, kp.seed); },
    };
  }

  function pairCoreOf(p) {
    const o = obj(p);
    return {
      v: PAIR_V,
      l1: lc(o.l1),
      l2: normL2KeyId(o.l2),
      l2Kind: str(o.l2Kind || "password", 24),
      seq: Math.floor(Number(o.seq)),
      prev: normHash32(o.prev || ZERO32),
      issued: Math.floor(Number(o.issued)),
      nonce: str(o.nonce || "", 64).toLowerCase(),
    };
  }
  const pairPayload = (core) => U().utf8(PAIR_PREFIX + U().canon(core));
  const l2SigBytes = (claimHash, pairHash, carryDevices) => {
    const devs = Array.isArray(carryDevices) && carryDevices.length ? "\n" + carryDevices.map(String).sort().join(",") : "";
    return U().utf8(L2_SIG_PREFIX + lc(claimHash) + "\n" + lc(pairHash || "") + devs);
  };
  function removeCoreOf(r) {
    const o = obj(r);
    return {
      v: REMOVE_V,
      l1: lc(o.l1),
      prev: normHash32(o.prev),
      seq: Math.floor(Number(o.seq)),
      issued: Math.floor(Number(o.issued)),
      nonce: str(o.nonce || "", 64).toLowerCase(),
    };
  }
  const removePayload = (core) => U().utf8(REMOVE_PREFIX + U().canon(core));
  const heldPayload = (h) => U().utf8(HELD_PREFIX + U().canon({
    v: HELD_V, owner: lc(h.owner), pairHash: normHash32(h.pairHash), holder: lc(h.holder), aged: !!h.aged, ts: Math.floor(Number(h.ts)),
  }));

  async function verifyHeldAtt(att) {
    if (!att || typeof att !== "object" || att.v !== HELD_V) return null;
    const owner = lc(att.owner), pairHash = normHash32(att.pairHash), holder = lc(att.holder), ts = Math.floor(Number(att.ts));
    if (!PUB_RE.test(owner) || !pairHash || !PUB_RE.test(holder) || owner === holder || !Number.isSafeInteger(ts) || ts <= 0) return null;
    if (!SIG_RE.test(lc(att.sig))) return null;
    const norm = { v: HELD_V, owner, pairHash, holder, aged: !!att.aged, ts };
    const okSig = await L().Identity.verify(holder, heldPayload(norm), lc(att.sig)).catch(() => false);
    return okSig ? norm : null;
  }

  async function verifyRemoval(rem, prevPair) {
    if (!rem || typeof rem !== "object" || rem.v !== REMOVE_V) return { ok: false, why: "not a removal" };
    const core = removeCoreOf(rem);
    if (!PUB_RE.test(core.l1) || !Number.isSafeInteger(core.seq) || core.seq < 2 || !core.prev || core.prev === ZERO32) {
      return { ok: false, why: "bad removal metadata" };
    }
    if (!Number.isSafeInteger(core.issued) || core.issued <= 0 || !/^[0-9a-f]{16,64}$/.test(core.nonce)) return { ok: false, why: "bad removal metadata" };
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    if (rem.hash && lc(rem.hash) !== hash) return { ok: false, why: "removal hash mismatch" };
    const raw = removePayload(core);
    const txt = formatRemoveStatement(core);
    if (!SIG_RE.test(lc(rem.sigL1)) || !(await L().Identity.verify(core.l1, raw, lc(rem.sigL1)).catch(() => false))) {
      return { ok: false, why: "bad L1 signature on removal" };
    }
    const normRem = Object.assign({}, core, { hash, sigL1: lc(rem.sigL1), sigPrevL2: String(rem.sigPrevL2 || "").trim() });
    if (!prevPair) {
      return { ok: false, why: "missing previous pairing for removal", needsPrev: true, selfAuthed: true, hash, core, removal: normRem };
    }
    if (prevPair.v !== PAIR_V || core.l1 !== prevPair.l1 || core.prev !== prevPair.hash || core.seq !== prevPair.seq + 1) {
      return { ok: false, why: "removal does not link to active pairing" };
    }
    if (!(await verifyL2Sig(prevPair.l2, txt, raw, rem.sigPrevL2))) {
      return { ok: false, why: "removing L2 requires valid signature from current L2 (row b)" };
    }
    return { ok: true, hash, core, removal: normRem };
  }

  async function verifyPairing(p, prevNode) {
    if (!p || typeof p !== "object" || p.v !== PAIR_V) return { ok: false, why: "not a pairing" };
    const core = pairCoreOf(p);
    if (!PUB_RE.test(core.l1) || !isL2KeyId(core.l2) || core.l1 === core.l2) return { ok: false, why: "bad pairing keys" };
    if (!Number.isSafeInteger(core.seq) || core.seq < 1 || !core.prev) return { ok: false, why: "bad pairing seq/prev" };
    if (core.seq === 1 && core.prev !== ZERO32) return { ok: false, why: "first pairing must use zero prev" };
    if (core.seq > 1 && core.prev === ZERO32) return { ok: false, why: "pairing change requires prev hash" };
    if (!Number.isSafeInteger(core.issued) || core.issued <= 0 || !/^[0-9a-f]{16,64}$/.test(core.nonce)) return { ok: false, why: "bad pairing metadata" };
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    if (p.hash && lc(p.hash) !== hash) return { ok: false, why: "pairing hash mismatch" };
    const msg = pairPayload(core);
    const txt = formatPairingStatement(core);
    if (!SIG_RE.test(lc(p.sigL1)) || !(await L().Identity.verify(core.l1, msg, lc(p.sigL1)).catch(() => false))) {
      return { ok: false, why: "bad L1 signature on pairing" };
    }
    if (!(await verifyL2Sig(core.l2, txt, msg, p.sigL2))) {
      return { ok: false, why: "bad L2 signature on pairing" };
    }
    const outPair = Object.assign({}, core, {
      hash,
      sigL1: lc(p.sigL1),
      sigL2: String(p.sigL2).trim(),
    });
    if (p.sigPrevL2) outPair.sigPrevL2 = String(p.sigPrevL2).trim();
    if (core.seq > 1) {
      if (!prevNode) return { ok: false, why: "missing previous pairing or removal for seq > 1", needsPrev: true, selfAuthed: true, hash, core, pairing: outPair };
      if (prevNode.l1 !== core.l1 || prevNode.seq !== core.seq - 1 || prevNode.hash !== core.prev) {
        return { ok: false, why: "pairing does not link cleanly to previous record" };
      }
      if (prevNode.v === PAIR_V) {
        if (!(await verifyL2Sig(prevNode.l2, txt, msg, p.sigPrevL2))) {
          return { ok: false, why: "changing L2 requires valid signature from current L2 (row b)" };
        }
      } else if (prevNode.v === REMOVE_V) {
        // After a valid removal, a new pairing continues the same chain with L1 + new L2 (no sigPrevL2).
        delete outPair.sigPrevL2;
      } else {
        return { ok: false, why: "unknown previous lock record type" };
      }
    }
    return { ok: true, hash, core, pairing: outPair };
  }

  /**
   * Resolve all pairing & removal lines for one L1 into ONE continuous chain:
   * - seq=1 starts Era 1; password changes (PAIR_V -> PAIR_V) preserve the current era's RIPE age.
   * - A valid removal (PAIR_V -> REMOVE_V) ends the current era (`exists: false, removed: true`).
   * - A new pairing after removal (REMOVE_V -> PAIR_V, seq=removal.seq+1, prev=removal.hash)
   *   continues the SAME chain and starts a NEW era whose age begins anew at each holder's first sight!
   */
  async function resolvePairings(pairings, pairSeenAt, at, ripeMsIn, opts) {
    const o = obj(opts);
    const seen = obj(pairSeenAt);
    const ripeMs = ripeMsIn != null ? ripeMsIn : ripeMsOf({});
    const rawP = Array.isArray(pairings) ? pairings : [];
    const rawR = Array.isArray(o.removals) ? o.removals : (o.removal ? [o.removal] : []);
    const pairList = [];
    const remList = [];
    for (const x of rawP) {
      if (!x || typeof x !== "object") continue;
      if (x.v === REMOVE_V) remList.push(x);
      else if (x.v === PAIR_V) pairList.push(x);
    }
    for (const r of rawR) if (r && typeof r === "object" && r.v === REMOVE_V) remList.push(r);

    const byHash = new Map();
    const roots = [];

    // First verify seq=1 roots
    for (const p of pairList) {
      if (!p || Number(p.seq) !== 1) continue;
      const v = await verifyPairing(p, null);
      if (!v.ok) continue;
      if (!byHash.has(v.hash)) { byHash.set(v.hash, v.pairing); roots.push(v); }
    }
    if (!roots.length) {
      return { exists: false, removed: false, active: null, aged: false, contested: false, frozen: false, chain: [], removals: [], events: [], lastSeq: 0, lastHash: "" };
    }

    // Sort roots by local firstSeen ASC (first seen stays), tie-break hash ASC
    roots.sort((a, b) => ((Number(seen[a.hash]) || at) - (Number(seen[b.hash]) || at)) || (a.hash < b.hash ? -1 : 1));
    let contested = roots.length > 1;
    let frozen = roots.length > 1;
    let cur = { kind: "pair", seq: 1, hash: roots[0].hash, obj: roots[0].pairing };
    let eraRoot = roots[0].pairing;
    let eraFirstSeen = Number(seen[eraRoot.hash]) || at;
    const chain = [roots[0].pairing];
    const removals = [];
    const events = [roots[0].pairing];

    // Iteratively advance seq = cur.seq + 1 across PAIR_V and REMOVE_V records on the same chain
    let progressed = true;
    while (progressed) {
      progressed = false;
      const nextSeq = cur.seq + 1;
      const nexts = [];
      const seenNext = new Set();

      for (const p of pairList) {
        if (!p || Number(p.seq) !== nextSeq || normHash32(p.prev) !== cur.hash) continue;
        const v = await verifyPairing(p, cur.obj);
        if (v.ok && !byHash.has(v.hash) && !seenNext.has(v.hash)) {
          seenNext.add(v.hash);
          byHash.set(v.hash, v.pairing);
          nexts.push({ kind: "pair", seq: nextSeq, hash: v.hash, obj: v.pairing });
        }
      }
      if (cur.kind === "pair") {
        for (const r of remList) {
          if (!r || Number(r.seq) !== nextSeq || normHash32(r.prev) !== cur.hash) continue;
          const vr = await verifyRemoval(r, cur.obj);
          if (vr.ok && !byHash.has(vr.hash) && !seenNext.has(vr.hash)) {
            seenNext.add(vr.hash);
            byHash.set(vr.hash, vr.removal);
            nexts.push({ kind: "remove", seq: nextSeq, hash: vr.hash, obj: vr.removal });
          }
        }
      }

      if (!nexts.length) break;
      nexts.sort((a, b) => ((Number(seen[a.hash]) || at) - (Number(seen[b.hash]) || at)) || (a.hash < b.hash ? -1 : 1));
      if (nexts.length > 1) { contested = true; frozen = true; }
      const prevKind = cur.kind;
      cur = nexts[0];
      events.push(cur.obj);
      if (cur.kind === "pair") {
        chain.push(cur.obj);
        if (prevKind === "remove") {
          // New pairing after valid removal starts a fresh aging era at this holder's first sight!
          eraRoot = cur.obj;
          eraFirstSeen = Number(seen[cur.hash]) || at;
        }
      } else {
        removals.push(cur.obj);
        eraRoot = null;
      }
      progressed = true;
    }

    if (cur.kind === "remove") {
      return {
        exists: false,
        removed: true,
        removal: cur.obj,
        l1: cur.obj.l1,
        active: null,
        aged: false,
        localAged: false,
        peerAged: false,
        contested,
        frozen,
        chain,
        removals,
        events,
        lastSeq: cur.seq,
        lastHash: cur.hash,
      };
    }

    const ageMs = Math.max(0, at - eraFirstSeen);
    const localAged = !frozen && ageMs >= ripeMs;

    // Peer-attested aging (against CURRENT eraRoot.hash so pre-removal attestations never age a new post-removal era!)
    let peerAged = false;
    if (!localAged && !frozen && eraRoot && Array.isArray(o.heldAtts) && o.heldAtts.length && Array.isArray(o.bondEvidence) && o.bondEvidence.length) {
      const proven = await verifyPreLossKin(cur.obj.l1, o.bondEvidence, at);
      if (proven.size >= 2) {
        const voters = new Set();
        for (const rawAtt of o.heldAtts) {
          const va = await verifyHeldAtt(rawAtt);
          if (va && va.aged && va.owner === cur.obj.l1 && va.pairHash === eraRoot.hash && proven.has(va.holder)) {
            voters.add(va.holder);
          }
        }
        if (voters.size >= 2) peerAged = true;
      }
    }

    return {
      exists: true,
      removed: false,
      l1: cur.obj.l1,
      active: cur.obj,
      rootHash: eraRoot.hash,
      chainRootHash: roots[0].hash,
      rootFirstSeen: eraFirstSeen,
      ageMs,
      aged: localAged || peerAged,
      localAged,
      peerAged,
      contested,
      frozen,
      chain,
      removals,
      events,
      lastSeq: cur.seq,
      lastHash: cur.hash,
    };
  }

  const resetCoreOf = (r) => ({
    v: RESET_V,
    l1: lc(r.l1),
    pairHash: normHash32(r.pairHash),
    issued: Math.floor(Number(r.issued)),
    nonce: str(r.nonce || "", 64).toLowerCase(),
  });
  const resetPayload = (c) => U().utf8(RESET_PREFIX + U().canon(c));
  const resetConfirmPayload = (c) => U().utf8(RESET_CONFIRM_PREFIX + U().canon({
    v: RESET_CONFIRM_V, resetHash: c.resetHash, kinPub: c.kinPub, l1: c.l1, ts: c.ts,
  }));
  const resetObjectPayload = (c) => U().utf8(RESET_OBJECT_PREFIX + U().canon({
    v: RESET_OBJECT_V, resetHash: c.resetHash, l1: c.l1, l2: c.l2, pairHash: c.pairHash, ts: c.ts,
  }));

  async function verifyResetRequest(r) {
    if (!r || typeof r !== "object" || r.v !== RESET_V) return null;
    const core = resetCoreOf(r);
    if (!PUB_RE.test(core.l1) || !core.pairHash || !Number.isSafeInteger(core.issued) || core.issued <= 0 || !/^[0-9a-f]{16,64}$/.test(core.nonce)) return null;
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    if (r.hash && lc(r.hash) !== hash) return null;
    if (!SIG_RE.test(lc(r.sigL1)) || !(await L().Identity.verify(core.l1, resetPayload(core), lc(r.sigL1)).catch(() => false))) return null;
    return Object.assign({}, core, { hash, sigL1: lc(r.sigL1) });
  }

  async function verifyResetConfirm(c) {
    if (!c || typeof c !== "object" || c.v !== RESET_CONFIRM_V) return null;
    const resetHash = normHash32(c.resetHash), kinPub = lc(c.kinPub), l1 = lc(c.l1), ts = Math.floor(Number(c.ts));
    if (!resetHash || !PUB_RE.test(kinPub) || !PUB_RE.test(l1) || !Number.isSafeInteger(ts) || ts <= 0 || !SIG_RE.test(lc(c.sig))) return null;
    if (!(await L().Identity.verify(kinPub, resetConfirmPayload({ resetHash, kinPub, l1, ts }), lc(c.sig)).catch(() => false))) return null;
    return { resetHash, kinPub, l1, ts };
  }

  async function verifyResetObjection(ob, activePair) {
    if (!ob || typeof ob !== "object" || ob.v !== RESET_OBJECT_V) return null;
    const resetHash = normHash32(ob.resetHash), l1 = lc(ob.l1), l2 = normL2KeyId(ob.l2), pairHash = normHash32(ob.pairHash), ts = Math.floor(Number(ob.ts));
    if (!resetHash || !PUB_RE.test(l1) || !l2 || !pairHash || !Number.isSafeInteger(ts) || ts <= 0) return null;
    if (activePair && (activePair.l1 !== l1 || activePair.l2 !== l2 || activePair.hash !== pairHash)) return null;
    const rec = { resetHash, l1, l2, pairHash, ts };
    const msg = resetObjectPayload(rec);
    const txt = formatResetObjectStatement(rec);
    if (!SIG_RE.test(lc(ob.sigL1)) || !(await L().Identity.verify(l1, msg, lc(ob.sigL1)).catch(() => false))) return null;
    if (!(await verifyL2Sig(l2, txt, msg, ob.sigL2))) return null;
    return rec;
  }

  async function resolveReset(reset, opts) {
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    const waitMs = o.waitMs != null ? Math.max(0, Number(o.waitMs)) : DEFAULT_WAIT_MS;
    const vr = await verifyResetRequest(reset);
    if (!vr) return { ok: false, status: "invalid", why: "invalid L2 reset request" };
    const pList = Array.isArray(o.pairings) ? o.pairings : (o.pairing ? [o.pairing] : []);
    const pr = await resolvePairings(pList, o.pairSeenAt, at, ripeMsOf(o));
    // Check aged L1+L2 objection first
    for (const ob of (Array.isArray(o.objections) ? o.objections : [])) {
      const vo = await verifyResetObjection(ob, pr.active);
      if (vo && vo.resetHash === vr.hash && pr.aged) {
        return { ok: false, status: "objected", why: "aged L1+L2 objected to L2 reset", resetHash: vr.hash };
      }
    }
    const seenMap = obj(o.seenAt);
    const firstSeen = Number(seenMap[vr.hash]) || at;
    const cutTs = Math.min(at, firstSeen);
    const proven = await verifyPreLossKin(vr.l1, o.bondEvidence, cutTs);
    if (!proven.size) return { ok: false, status: "pending_kin_unknown", why: "no pre-loss ripe bond evidence", resetHash: vr.hash };
    const quorum = kinQuorumOf(proven.size, o.minKin);
    const voters = new Set();
    for (const c of (Array.isArray(o.confirmations) ? o.confirmations : [])) {
      const vc = await verifyResetConfirm(c);
      if (vc && vc.resetHash === vr.hash && vc.l1 === vr.l1 && proven.has(vc.kinPub)) voters.add(vc.kinPub);
    }
    if (voters.size < quorum) {
      return { ok: false, status: "pending_kin", kinCount: voters.size, quorum, totalKin: proven.size, why: `waiting for ripe friends' majority (${voters.size}/${quorum})`, resetHash: vr.hash };
    }
    if ((at - firstSeen) < waitMs) {
      return { ok: false, status: "waiting", kinCount: voters.size, quorum, waitUntil: firstSeen + waitMs, why: "L2 reset waiting window", resetHash: vr.hash };
    }
    return { ok: true, status: "reset", l1: vr.l1, resetHash: vr.hash, kinCount: voters.size, quorum };
  }

  // ---- Pure offline verification of single claims, revocations, objections, bond evidence ---
  async function verifySingleClaim(claim, opts) {
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    if (!claim || typeof claim !== "object") return { ok: false, why: "missing claim" };
    let body;
    try { body = canonicalBody(claim); } catch (e) { return { ok: false, why: String(e && e.message || e) }; }
    const hash = await statementHashOf(body);
    if (claim.hash && normHash32(claim.hash) !== hash) return { ok: false, why: "statement hash mismatch", hash };
    if (body.issued > at + CLOCK_SKEW_MS) return { ok: false, why: "statement issued in the future", hash };
    if (body.expires > 0 && at > body.expires) return { ok: false, why: "expired", hash, expired: true };

    const sigType = body.mode === "wallet" ? lc(claim.sigType || "eip712") : "none";
    const walletSig = body.mode === "wallet" ? String(claim.walletSig || "").trim() : "";

    // 1. Verify EUS counter-signature
    const eusSig = lc(claim.eusSig);
    if (!SIG_RE.test(eusSig)) return { ok: false, why: "missing or malformed EUS counter-signature", hash };
    let eusOk = false;
    try {
      eusOk = await L().Identity.verify(body.eusPub, await eusAckBytes(body, hash, sigType, walletSig), eusSig);
    } catch {}
    if (!eusOk) return { ok: false, why: "EUS counter-signature invalid", hash };

    // 2. Verify optional old-key co-signature
    let cosigned = false;
    if (claim.sigOld && body.oldPub) {
      const so = lc(claim.sigOld);
      if (SIG_RE.test(so)) {
        try { cosigned = await L().Identity.verify(body.oldPub, cosignBytes(hash), so); } catch {}
      }
      if (!cosigned) return { ok: false, why: "old key co-signature invalid", hash };
    }

    // 2b. Optional L2 signature (over readable statement bound to l1, newKey, claimHash, pairHash, seq, carryDevices, nonce)
    let l2Signed = false;
    const l2Pub = claim.l2Pub ? normL2KeyId(claim.l2Pub) : "";
    const l2PairHash = claim.pairHash ? normHash32(claim.pairHash) : "";
    const l2PairSeq = claim.pairSeq != null ? Math.floor(Number(claim.pairSeq)) : 0;
    const carryDevices = Array.isArray(claim.carryDevices) ? claim.carryDevices.map(String).filter(Boolean).sort() : [];
    if (claim.sigL2) {
      if (l2Pub && l2PairHash) {
        const readable = formatL2RotationStatement(body, hash, l2PairHash, l2PairSeq, carryDevices);
        const raw = l2SigBytes(hash, l2PairHash, carryDevices);
        l2Signed = await verifyL2Sig(l2Pub, readable, raw, claim.sigL2);
      }
      if (!l2Signed) return { ok: false, why: "L2 signature invalid", hash };
    }

    // 3. Wallet-less ("kin") mode
    if (body.mode === "kin") {
      return {
        ok: true,
        mode: "kin",
        kind: "kin",
        offlineVerified: true,
        needsChainRead: false,
        eusVerified: true,
        cosigned,
        l2Signed,
        l2Pub,
        l2PairHash,
        l2PairSeq,
        hash,
        body,
        rootKey: "kin:" + lc(claim.rootPub || body.oldPub),
      };
    }

    // 4. Wallet mode: verify domain + EIP-712 / EIP-191 / EIP-1271
    if (!walletSig) return { ok: false, why: "missing wallet signature", hash };
    if (claim.domain) {
      const want = await eip712Domain();
      const got = obj(claim.domain);
      if (got.name !== want.name || got.version !== want.version || lc(got.salt) !== lc(want.salt)
        || got.chainId !== undefined || got.verifyingContract !== undefined) {
        return { ok: false, why: "wrong domain", hash };
      }
    }

    const isContract = sigType === "erc1271" || lc(claim.walletKind) === "contract";
    const digestScheme = lc(claim.digestScheme || (sigType === "eip191" ? "eip191" : "eip712"));
    let digestHex;
    if (digestScheme === "eip191") {
      digestHex = "0x" + U().hex(O().eip191Digest(buildDelegationPersonalText(body)));
    } else {
      digestHex = "0x" + U().hex(O().eip712Digest(await buildDelegationTypedData(body)));
    }

    if (isContract) {
      if (typeof o.check1271 === "function") {
        let valid = false;
        try {
          const res = await o.check1271(body.address, digestHex, walletSig);
          valid = res === true || lc(res) === "0x1626ba7e";
        } catch {}
        return {
          ok: valid,
          mode: "wallet",
          kind: "erc1271",
          offlineVerified: false,
          needsChainRead: true,
          verifiedVia: valid ? "chain" : "none",
          eusVerified: true,
          cosigned,
          hash,
          digest: digestHex,
          address: body.address,
          body,
          rootKey: lc(body.address),
          why: valid ? "" : "EIP-1271 on-chain signature check failed",
        };
      }
      return {
        ok: false,
        mode: "wallet",
        kind: "erc1271",
        offlineVerified: false,
        needsChainRead: true,
        verifiedVia: "none",
        eusVerified: true,
        cosigned,
        hash,
        digest: digestHex,
        address: body.address,
        body,
        rootKey: lc(body.address),
        why: "EIP-1271 contract wallet cannot be verified offline; requires on-chain isValidSignature(digest, sig) == 0x1626ba7e",
      };
    }

    let recovered = "";
    try {
      if (sigType === "eip191") recovered = await O().recoverPersonal(buildDelegationPersonalText(body), walletSig);
      else if (sigType === "eip712") recovered = await O().recoverTypedData(await buildDelegationTypedData(body), walletSig);
      else return { ok: false, why: "unsupported sigType: " + sigType, hash };
    } catch {
      return { ok: false, why: "malformed wallet signature", hash };
    }
    if (lc(recovered) !== lc(body.address)) {
      return { ok: false, why: "wallet signature does not match address (wrong signer or domain)", hash, recovered };
    }

    return {
      ok: true,
      mode: "wallet",
      kind: "eoa",
      sigType,
      offlineVerified: true,
      needsChainRead: false,
      verifiedVia: "offline",
      eusVerified: true,
      cosigned,
      hash,
      digest: digestHex,
      address: body.address,
      body,
      rootKey: lc(body.address),
    };
  }

  async function verifyRevocation(rev, opts) {
    const o = obj(opts);
    if (!rev || typeof rev !== "object" || rev.v !== REVOKE_V) return { ok: false, why: "not a revocation" };
    const targetHash = normHash32(rev.targetHash);
    const eusPub = lc(rev.eusPub || rev.eusKey);
    const seq = Math.floor(Number(rev.seq));
    const issued = Math.floor(Number(rev.issued));
    const nonce = str(rev.nonce || "", 64).toLowerCase();
    if (!targetHash || !PUB_RE.test(eusPub) || !Number.isSafeInteger(seq) || seq < 0 || !Number.isSafeInteger(issued) || issued <= 0 || !/^[0-9a-f]{16,64}$/.test(nonce)) {
      return { ok: false, why: "malformed revocation" };
    }
    const address = rev.address ? O().assertAddress(rev.address, false) : "";
    const norm = { v: REVOKE_V, targetHash, address, eusPub, seq, issued, nonce };

    if (rev.walletSig && address) {
      const sigType = lc(rev.sigType || "eip712");
      if (sigType === "erc1271") {
        const digestHex = "0x" + U().hex(O().eip712Digest(await buildRevocationTypedData(norm)));
        if (typeof o.check1271 !== "function") {
          return { ok: false, kind: "erc1271", offlineVerified: false, needsChainRead: true, digest: digestHex, why: "EIP-1271 revocation requires chain read" };
        }
        const res = await o.check1271(address, digestHex, rev.walletSig).catch(() => false);
        const ok1271 = res === true || lc(res) === "0x1626ba7e";
        return ok1271
          ? { ok: true, by: "wallet", kind: "erc1271", targetHash, address, eusPub, seq, issued }
          : { ok: false, kind: "erc1271", why: "EIP-1271 revocation check failed" };
      }
      let rec = "";
      try {
        if (sigType === "eip191") rec = await O().recoverPersonal(buildRevocationPersonalText(norm), rev.walletSig);
        else rec = await O().recoverTypedData(await buildRevocationTypedData(norm), rev.walletSig);
      } catch {
        return { ok: false, why: "bad wallet revocation signature" };
      }
      if (lc(rec) !== lc(address)) return { ok: false, why: "revocation signer mismatch" };
      return { ok: true, by: "wallet", kind: "eoa", targetHash, address, eusPub, seq, issued };
    }

    if (rev.eusSig && SIG_RE.test(lc(rev.eusSig))) {
      const okSig = await L().Identity.verify(eusPub, revokeEusBytes(norm), lc(rev.eusSig)).catch(() => false);
      if (!okSig) return { ok: false, why: "bad EUS revocation signature" };
      return { ok: true, by: "eus", kind: "eus", targetHash, address, eusPub, seq, issued };
    }
    return { ok: false, why: "revocation missing signature" };
  }

  /** Does verified revocation `vr` have authority over verified claim `v`? */
  function revocationAuthorizes(vr, v) {
    if (!vr || !vr.ok || !v || vr.targetHash !== v.hash) return false;
    if (vr.by === "eus") return lc(vr.eusPub) === lc(v.body.eusPub);
    if (vr.by === "wallet") return v.body.mode === "wallet" && !!vr.address && lc(vr.address) === lc(v.body.address);
    return false;
  }

  async function verifyObjection(ob) {
    if (!ob || typeof ob !== "object" || ob.v !== OBJECT_V) return null;
    const targetHash = normHash32(ob.targetHash);
    const oldPub = lc(ob.oldPub);
    const prev = ob.prev ? normHash32(ob.prev) : "";
    const ts = Math.floor(Number(ob.ts));
    const reason = str(ob.reason || "", 120);
    if (!targetHash || !PUB_RE.test(oldPub) || !SIG_RE.test(lc(ob.sig)) || !Number.isSafeInteger(ts) || ts <= 0) return null;
    const okSig = await L().Identity.verify(oldPub, objectBytes({ targetHash, oldPub, prev, ts, reason }), lc(ob.sig)).catch(() => false);
    return okSig ? { targetHash, oldPub, prev, ts, reason } : null;
  }

  async function verifyKinConfirmation(att) {
    if (!att || typeof att !== "object" || att.v !== CONFIRM_V) return null;
    const targetHash = normHash32(att.targetHash);
    const kinPub = lc(att.kinPub);
    const newPub = lc(att.newPub);
    const oldPub = att.oldPub ? lc(att.oldPub) : "";
    const ts = Math.floor(Number(att.ts));
    if (!targetHash || !PUB_RE.test(kinPub) || !PUB_RE.test(newPub) || !SIG_RE.test(lc(att.sig)) || !Number.isSafeInteger(ts) || ts <= 0) return null;
    const okSig = await L().Identity.verify(kinPub, confirmBytes({ targetHash, kinPub, oldPub, newPub, ts }), lc(att.sig)).catch(() => false);
    return okSig ? { targetHash, kinPub, oldPub, newPub, ts } : null;
  }

  /**
   * Verify pre-loss ripe bond evidence for `oldPub`, reusing core/bond.js (`verifyGenesis`, `verifyBase`, `RIPE`).
   * Each entry is `{ genesis, base }` co-signed by BOTH `oldPub` and `kinPub`, with `base.n >= RIPE`
   * and signed BEFORE the rotation (`beforeDay` / `beforeTs`).
   */
  async function verifyPreLossKin(oldPub, evidenceList, beforeTs) {
    const out = new Set();
    const Bond = B();
    if (!PUB_RE.test(oldPub) || !Bond || typeof Bond.verifyGenesis !== "function" || typeof Bond.verifyBase !== "function") {
      return out;
    }
    const ripe = Number(Bond.RIPE) || 40;
    const cutDay = beforeTs && typeof Bond.utcDay === "function" ? Bond.utcDay(beforeTs) : null;
    for (const item of (Array.isArray(evidenceList) ? evidenceList : [])) {
      const gen = item && (item.genesis || item.gen);
      const base = item && item.base;
      if (!gen || !base) continue;
      if (lc(gen.a) !== oldPub && lc(gen.b) !== oldPub) continue;
      const other = lc(gen.a) === oldPub ? lc(gen.b) : lc(gen.a);
      if (!PUB_RE.test(other) || other === oldPub) continue;
      // Must be ripe (>= 40 days, core/bond.js RIPE) and predate the rotation/loss!
      if ((Number(base.n) || 0) < ripe) continue;
      if (beforeTs && Number(gen.ts) > beforeTs) continue;
      if (cutDay != null && Number.isInteger(base.day) && base.day > cutDay) continue;
      // Check genesis + base dual Ed25519 signatures via core/bond.js
      if (!(await Bond.verifyGenesis(gen).catch(() => false))) continue;
      if (!(await Bond.verifyBase(gen, base).catch(() => false))) continue;
      out.add(other);
    }
    return out;
  }

  /** Quorum for a set of N proven pre-loss ripe kin: strict majority > N/2, floor 2 when N >= 2 (or configurable). */
  function kinQuorumOf(totalKnown, explicitMin) {
    if (totalKnown <= 0) return Infinity;
    const maj = Math.floor(totalKnown / 2) + 1;
    const floor = explicitMin != null ? Math.max(1, Math.floor(Number(explicitMin))) : Math.min(MIN_KIN_FLOOR, totalKnown);
    // Strict majority of all known proven kin, AND at least floor (prevents 1-of-1 rubber-stamp unless explicitly allowed)
    return Math.max(maj, explicitMin != null ? floor : MIN_KIN_FLOOR);
  }

  /**
   * Pure deterministic, order-independent, strictly linked resolver.
   * - Rotations MUST link (`prev` = known valid linked claim of same root, `seq === prev.seq + 1`).
   * - Revocations MUST come from the target claim's own EUS key or own wallet address.
   * - Wallet-only rotations wait from THIS device's `firstSeen` (NEVER self-declared `issued`).
   * - Old-key objections lock out timeout auto-activation (only proven kin majority can decide).
   * - Rival un-cosigned rotations NEVER resolve by clock/hash tie-break; they stay on the prior key.
   * - Kin confirmations count ONLY from proven pre-loss ripe bonded kin of the old account.
   */
  async function resolveClaims(claims, opts) {
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    const waitMs = o.waitMs != null ? Math.max(0, Number(o.waitMs)) : DEFAULT_WAIT_MS;
    const seenMap = obj(o.seenAt); // hash -> firstSeenMs on THIS device
    const settledMap = obj(o.settled); // rootKey -> { hash, rootHash, path: [...hashes], seq }

    // 1. Verify all revocations, objections, and kin confirmations (signatures only first; scope checked per claim!)
    const verifiedRevs = [];
    for (const r of (Array.isArray(o.revocations) ? o.revocations : [])) {
      const vr = await verifyRevocation(r, o);
      if (vr.ok) verifiedRevs.push(vr);
    }

    const objectionsByTarget = new Map(); // targetHash -> Set(oldPub)
    for (const ob of (Array.isArray(o.objections) ? o.objections : [])) {
      const vo = await verifyObjection(ob);
      if (!vo) continue;
      let set = objectionsByTarget.get(vo.targetHash);
      if (!set) { set = new Set(); objectionsByTarget.set(vo.targetHash, set); }
      set.add(vo.oldPub);
    }

    const confirmsByTarget = new Map(); // targetHash -> Map(kinPub -> att)
    for (const att of (Array.isArray(o.kinConfirmations) ? o.kinConfirmations : [])) {
      const vc = await verifyKinConfirmation(att);
      if (!vc) continue;
      let m = confirmsByTarget.get(vc.targetHash);
      if (!m) { m = new Map(); confirmsByTarget.set(vc.targetHash, m); }
      m.set(vc.kinPub, vc);
    }

    // 2. Verify all claims, deduplicate by hash
    const allVerified = new Map(); // hash -> verifiedEntry
    const rejected = [];
    let hasContractPending = null;
    for (const c of (Array.isArray(claims) ? claims : [])) {
      const v = await verifySingleClaim(c, o);
      if (!v.ok) {
        if (v.kind === "erc1271" && v.needsChainRead && !hasContractPending) hasContractPending = v;
        rejected.push({ hash: v.hash || "", why: v.why, kind: v.kind || "" });
        continue;
      }
      if (!allVerified.has(v.hash)) allVerified.set(v.hash, Object.assign({}, v, { claim: c }));
    }

    if (!allVerified.size) {
      if (hasContractPending) return Object.assign({}, hasContractPending, { status: "needs_chain_read", rejected, revocations: verifiedRevs });
      return {
        ok: false,
        status: "none",
        why: rejected[0] ? rejected[0].why : "no valid delegation",
        rejected,
        revocations: verifiedRevs,
      };
    }

    // 3. Apply ONLY authorized revocations (scoped strictly to target claim's own eusPub or address!)
    const revokedClaims = new Set();
    const walletRevokedEusByRoot = new Map(); // rootKey -> Set(eusPub)
    const appliedRevs = [];
    for (const v of allVerified.values()) {
      for (const vr of verifiedRevs) {
        if (!revocationAuthorizes(vr, v)) continue;
        appliedRevs.push(vr);
        revokedClaims.add(v.hash);
        if (vr.by === "wallet") {
          let s = walletRevokedEusByRoot.get(v.rootKey);
          if (!s) { s = new Set(); walletRevokedEusByRoot.set(v.rootKey, s); }
          s.add(v.body.eusPub);
        }
      }
    }

    // If every verified claim provided is validly revoked, report revoked directly (even on partial history).
    if (revokedClaims.size && [...allVerified.keys()].every((h) => revokedClaims.has(h))) {
      return { ok: false, status: "revoked", why: "revoked", rejected, revocations: appliedRevs };
    }

    // 4. Separate root claims (wallet genesis seq=0 prev=ZERO32, or kin seq=1 prev=kinRootPrev(oldPub))
    const roots = [];
    const byPrev = new Map(); // prevHash -> verifiedEntry[]
    for (const v of allVerified.values()) {
      let isRoot = false;
      if (v.mode === "wallet" && v.body.seq === 0 && v.body.prev === ZERO32) isRoot = true;
      else if (v.mode === "kin" && v.body.seq === 1 && v.body.prev === await kinRootPrev(v.body.oldPub)) isRoot = true;
      if (isRoot) roots.push(v);
      else {
        let arr = byPrev.get(v.body.prev);
        if (!arr) { arr = []; byPrev.set(v.body.prev, arr); }
        arr.push(v);
      }
    }

    // Helper: count valid proven pre-loss kin votes for candidate `cand` (recovering `oldPub`)
    const kinCache = new Map(); // oldPub|cutTs -> Set(kinPub)
    async function provenKinFor(oldPub, cutTs) {
      const ck = oldPub + "|" + (cutTs || 0);
      if (kinCache.has(ck)) return kinCache.get(ck);
      const set = await verifyPreLossKin(oldPub, o.bondEvidence, cutTs);
      kinCache.set(ck, set);
      return set;
    }

    async function scoreKin(cand, oldPub) {
      // Pre-loss cutoff uses local firstSeen if known, else `at` (never trusting attacker's future-dated claim)
      const cutTs = Math.min(at, Number(seenMap[cand.hash]) || at);
      const proven = await provenKinFor(oldPub, cutTs);
      const rawMap = confirmsByTarget.get(cand.hash);
      let votes = 0;
      if (rawMap && proven.size) {
        for (const [kp, att] of rawMap.entries()) {
          if (!proven.has(kp)) continue;
          if (att.newPub !== cand.body.eusPub) continue;
          if (att.oldPub && att.oldPub !== oldPub) continue;
          votes++;
        }
      }
      return { votes, totalKin: proven.size, kinKnown: proven.size > 0, quorum: kinQuorumOf(proven.size, o.minKin) };
    }

    // Partial history check: if we have valid non-root claims but NO genesis/root claim, NEVER present as settled!
    if (!roots.length) {
      const sorted = [...allVerified.values()].sort((a, b) => (a.body.seq - b.body.seq) || (a.hash < b.hash ? -1 : 1));
      return {
        ok: false,
        status: "pending_predecessor",
        partialHistory: true,
        missingPrev: sorted[0].body.prev,
        why: "missing predecessor claim; partial history cannot be treated as settled",
        unlinked: sorted.map((x) => ({ hash: x.hash, seq: x.body.seq, prev: x.body.prev })),
        rejected,
        revocations: appliedRevs,
      };
    }

    // Deterministic root ordering (normally 1 genesis per rootKey)
    roots.sort((a, b) => (a.hash < b.hash ? -1 : 1));

    // Handle wallet-less `mode: "kin"` root directly (seq=1 anchored on oldPub) — unified table (a)-(f)
    if (roots[0].mode === "kin") {
      const activeKinRoots = roots.filter((r) => !revokedClaims.has(r.hash));
      if (!activeKinRoots.length) {
        return { ok: false, status: "revoked", why: "revoked", rejected, revocations: appliedRevs };
      }
      const oldPub = activeKinRoots[0].body.oldPub;
      const ripeMs = ripeMsOf(o);
      const rawPairs = (Array.isArray(o.pairings) ? o.pairings : []).filter((p) => p && lc(p.l1) === oldPub);
      const rawRems = (Array.isArray(o.removals) ? o.removals : []).filter((r) => r && lc(r.l1) === oldPub);
      const rawHeld = (Array.isArray(o.heldAtts) ? o.heldAtts : []).filter((h) => h && lc(h.owner) === oldPub);
      const pairInfo = await resolvePairings(rawPairs, o.pairSeenAt || seenMap, at, ripeMs, {
        removals: rawRems, heldAtts: rawHeld, bondEvidence: o.bondEvidence, minKin: o.minKin,
      });

      const scored = [];
      for (const cand of activeKinRoots) {
        const ks = await scoreKin(cand, oldPub);
        const objected = !!(objectionsByTarget.get(cand.hash) && objectionsByTarget.get(cand.hash).has(oldPub));
        const firstSeen = Number(seenMap[cand.hash]) || at;
        scored.push(Object.assign({}, cand, ks, { objected, firstSeen }));
      }

      // Rule 0: Proven pre-loss ripe kin majority ALWAYS resolves row (e) and row (f)!
      const byVotes = scored.slice().sort((a, b) => (b.votes - a.votes) || (a.hash < b.hash ? -1 : 1));
      const topV = byVotes[0], secondV = byVotes[1];
      let cur = null;
      let resolvedBy = "";
      let autoCarryBonds = false;
      let sealedDataLost = false;
      let reason = "";

      if (topV.kinKnown && topV.votes >= topV.quorum && (!secondV || topV.votes > secondV.votes)) {
        cur = topV;
        resolvedBy = "kin-majority";
        sealedDataLost = !topV.cosigned;
        reason = topV.cosigned ? "lock_conflict_resolved" : "l1_lost_resolved";
      } else if (pairInfo.exists) {
        // L2 exists for oldPub: mechanical rows (a), (b), (f), unripe, stale
        const activeL1L2 = scored.filter((c) => c.cosigned && c.l2Signed && !c.objected
          && pairInfo.active && c.l2Pub === pairInfo.active.l2 && c.l2PairHash === pairInfo.active.hash);
        const staleL1L2 = scored.filter((c) => c.cosigned && c.l2Signed && !c.objected
          && pairInfo.active && (c.l2Pub !== pairInfo.active.l2 || c.l2PairHash !== pairInfo.active.hash));
        const l1Only = scored.filter((c) => c.cosigned && !c.l2Signed);

        // Row (f): Two contradicting valid L1+L2 lines (or contested pairing race!) -> first seen stays, value FROZEN!
        if (activeL1L2.length > 1 || (activeL1L2.length >= 1 && pairInfo.frozen)) {
          activeL1L2.sort((a, b) => (a.firstSeen - b.firstSeen) || (a.hash < b.hash ? -1 : 1));
          const stay = activeL1L2[0];
          return {
            ok: false,
            status: "lock_conflict",
            contested: true,
            frozen: true,
            autoCarryBonds: false,
            needsPerson: true,
            reason: "lock_conflict",
            why: "two contradicting valid L1+L2 rotations; first seen stays, value frozen until ripe friends decide",
            active: stay.claim,
            hash: stay.hash,
            eusPub: stay.body.eusPub,
            eusTid: stay.body.eusTid,
            oldPub,
            candidates: activeL1L2.map((c) => c.claim),
            rejected,
            revocations: appliedRevs,
          };
        }

        // Row (a): Single valid L1 + active L2 -> L1-only spam (row b) or unconfirmed stranger kin claims NEVER block row (a)!
        if (activeL1L2.length === 1) {
          if (!pairInfo.aged) {
            return {
              ok: false,
              status: "pairing_unripe",
              autoCarryBonds: false,
              needsPerson: false,
              reason: "pairing_unripe",
              ripeAt: pairInfo.rootFirstSeen + ripeMs,
              eusPub: oldPub,
              why: "L1+L2 pairing has not aged RIPE days on this device yet",
              candidates: [activeL1L2[0].claim],
              rejected,
              revocations: appliedRevs,
            };
          }
          cur = activeL1L2[0];
          resolvedBy = "l1-l2";
          autoCarryBonds = true;
          reason = "l1_l2_rotated";
        } else if (staleL1L2.length && !activeL1L2.length) {
          return {
            ok: false,
            status: "stale_l2",
            autoCarryBonds: false,
            needsPerson: false,
            reason: "stale_l2",
            eusPub: oldPub,
            why: "L2 pairing is retired/stale",
            candidates: staleL1L2.map((c) => c.claim),
            rejected,
            revocations: appliedRevs,
          };
        } else if (l1Only.length && !activeL1L2.length) {
          // Row (b): L1 only while L2 exists -> refused silently & mechanically!
          return {
            ok: false,
            status: "refused_needs_l2",
            autoCarryBonds: false,
            needsPerson: false,
            reason: "l1_only_blocked",
            eusPub: oldPub,
            why: "L1-only rotation refused mechanically while L2 exists",
            candidates: l1Only.map((c) => c.claim),
            rejected,
            revocations: appliedRevs,
          };
        }
      } else {
        // No L2 was ever set: Row (c) L1 co-sign (pointer follows L1, bonds still confirmed by friend)
        const cosignedCands = scored.filter((c) => c.cosigned && !c.objected);
        if (cosignedCands.length === 1 && scored.length === 1) {
          cur = cosignedCands[0];
          resolvedBy = "old-key-cosign";
          autoCarryBonds = false;
          reason = "l1_rotated";
        }
      }

      if (!cur) {
        // Row (e): L1 lost -> waiting on proven pre-loss ripe kin
        const anyKinKnown = scored.some((c) => c.kinKnown);
        if (!anyKinKnown) {
          return {
            ok: false,
            status: "pending_kin_unknown",
            kinKnown: false,
            needsPerson: true,
            reason: "l1_lost",
            why: "no pre-loss bond evidence for old account; kin unknown",
            pending: scored.map((c) => c.claim),
            rejected,
            revocations: appliedRevs,
          };
        }
        return {
          ok: false,
          status: scored.length > 1 ? "contested" : "pending_kin",
          contested: scored.length > 1,
          kinKnown: true,
          needsPerson: true,
          reason: "l1_lost",
          kinCount: topV.votes,
          kinTotal: topV.totalKin,
          quorum: topV.quorum,
          why: scored.length > 1
            ? "conflicting kin recovery claims; waiting for clear bonded kin majority"
            : `waiting for pre-loss bonded kin majority (${topV.votes}/${topV.quorum} of ${topV.totalKin})`,
          candidates: scored.map((c) => c.claim),
          rejected,
          revocations: appliedRevs,
        };
      }
      // Follow any further linked rotations from `cur`
      const out = await walkForward(cur, resolvedBy, false);
      if (out && out.ok) {
        out.autoCarryBonds = autoCarryBonds;
        out.needsPerson = false;
        out.frozen = false;
        if (reason) out.reason = reason;
        if (sealedDataLost) out.sealedDataLost = true;
      }
      return out;
    }

    function settledRecFor(rk) {
      const rec = settledMap[lc(rk)];
      return rec && typeof rec === "object" ? rec : null;
    }
    function settledHashesOf(rec) {
      const set = new Set();
      if (!rec) return set;
      if (rec.hash) set.add(lc(rec.hash));
      if (rec.rootHash) set.add(lc(rec.rootHash));
      if (Array.isArray(rec.path)) for (const h of rec.path) if (h) set.add(lc(h));
      return set;
    }

    // Wallet genesis root(s)
    const walletRoots = roots.filter((r) => r.mode === "wallet");
    const liveRoots = walletRoots.filter((r) => !revokedClaims.has(r.hash));

    if (!liveRoots.length) {
      const root0 = walletRoots.find((r) => validChildrenOf(r).length > 0) || walletRoots[0];
      const children0 = validChildrenOf(root0);
      if (!children0.length) {
        return { ok: false, status: "revoked", why: "revoked", rejected, revocations: appliedRevs };
      }
      return walkForward(root0, "revoked-root", []);
    }
    if (liveRoots.length > 1) {
      // Fix #2: a device that already settled genesis #1 stays on it (stolen wallet cannot freeze it by signing genesis #2).
      // A fresh device with no settled history reports conflicting genesis as contested.
      const sRec = settledRecFor(liveRoots[0].rootKey);
      const sSet = settledHashesOf(sRec);
      const pinnedGen = liveRoots.find((r) => sSet.has(r.hash));
      if (pinnedGen) {
        const rivals = liveRoots.filter((r) => r.hash !== pinnedGen.hash).map((r) => r.claim);
        return walkForward(pinnedGen, "settled-genesis", rivals);
      }
      return {
        ok: false,
        status: "contested",
        contested: true,
        why: "conflicting genesis delegations for the same address",
        candidates: liveRoots.map((x) => x.claim),
        rejected,
        revocations: appliedRevs,
      };
    }

    return walkForward(liveRoots[0], "genesis", []);

    function validChildrenOf(parent) {
      const raw = byPrev.get(parent.hash) || [];
      return raw.filter((c) => {
        if (c.rootKey !== parent.rootKey) return false;
        if (c.body.seq !== parent.body.seq + 1) return false;
        if (c.body.oldPub && c.body.oldPub !== parent.body.eusPub) return false;
        return true;
      });
    }

    async function walkForward(startNode, startResolvedBy, rivalGenesis) {
      const visited = new Set([startNode.hash]);
      const chainHashes = [startNode.hash];
      let cur = startNode;
      let resolvedBy = startResolvedBy;
      let contested = !!(rivalGenesis && rivalGenesis.length);
      const sRec = settledRecFor(startNode.rootKey);
      const settledSet = settledHashesOf(sRec);

      while (true) {
        const linkedChildren = validChildrenOf(cur).filter((c) => !visited.has(c.hash));
        const liveChildren = linkedChildren.filter((c) => !revokedClaims.has(c.hash));

        // Fix #3: if no live child directly under `cur`, check if a revoked child continues the chain
        // (e.g. G1 -> K2 (revoked) -> K3a / K3b contested or objected). Stepping into K2 ensures
        // `revokedClaims.has(cur.hash)` is true and NEITHER revoked K2 NOR retired G1 is returned as safe!
        if (!liveChildren.length) {
          const revWithKids = linkedChildren
            .filter((c) => revokedClaims.has(c.hash) && validChildrenOf(c).some((gc) => !visited.has(gc.hash)))
            .sort((a, b) => ((b.cosigned ? 1 : 0) - (a.cosigned ? 1 : 0)) || (a.hash < b.hash ? -1 : 1));
          if (revWithKids.length) {
            cur = revWithKids[0];
            visited.add(cur.hash);
            chainHashes.push(cur.hash);
            continue;
          }
          break;
        }

        const oldPub = cur.body.eusPub;
        const curIsRevoked = revokedClaims.has(cur.hash);
        const walletRevSet = walletRevokedEusByRoot.get(cur.rootKey);
        const oldWalletRevoked = curIsRevoked || !!(walletRevSet && walletRevSet.has(oldPub));

        const scored = [];
        for (const ch of liveChildren) {
          const effCosign = ch.cosigned && !oldWalletRevoked;
          const objected = !!(objectionsByTarget.get(ch.hash) && objectionsByTarget.get(ch.hash).has(oldPub));
          const ks = await scoreKin(ch, oldPub);
          const firstSeen = Number(seenMap[ch.hash]) || at;
          const wasSettled = settledSet.has(ch.hash);
          scored.push(Object.assign({}, ch, ks, { effCosign, objected, firstSeen, wasSettled }));
        }

        // Rule 0 (kin majority): a proven pre-loss bonded kin majority always decides (even over a prior settled claim!).
        scored.sort((a, b) => (b.votes - a.votes) || (a.hash < b.hash ? -1 : 1));
        const topKin = scored[0], secondKin = scored[1];
        if (topKin.kinKnown && topKin.votes >= topKin.quorum && (!secondKin || topKin.votes > secondKin.votes)) {
          cur = topKin;
          visited.add(cur.hash);
          chainHashes.push(cur.hash);
          resolvedBy = "kin-majority";
          if (scored.length > 1) contested = true;
          continue;
        }

        // Rule 1 (Fix #1 — already settled on this device): not undone by a late objection, a new rival,
        // or even a late co-signed rival! Only a valid revocation of it (excluded from liveChildren) or
        // a proven kin majority (Rule 0 above) can displace it.
        const settledHit = scored.find((c) => c.wasSettled);
        if (settledHit) {
          cur = settledHit;
          visited.add(cur.hash);
          chainHashes.push(cur.hash);
          resolvedBy = "settled";
          if (scored.length > 1 || settledHit.objected) contested = true;
          continue;
        }

        // Rule A: Unique valid co-sign by unrevoked old key -> immediate!
        const cosigned = scored.filter((c) => c.effCosign && !c.objected);
        if (cosigned.length === 1) {
          cur = cosigned[0];
          visited.add(cur.hash);
          chainHashes.push(cur.hash);
          resolvedBy = "old-key-cosign";
          if (scored.length > 1) contested = true;
          continue;
        }

        // Rule C: Multiple rivals with no unique co-sign and no kin majority -> STAY ON PRIOR KEY (if unrevoked)!
        if (scored.length > 1) {
          return buildPausedResult("contested", true, cur, curIsRevoked, scored,
            "conflicting rotations with same predecessor; staying on prior key until old-key co-sign or bonded kin majority");
        }

        // Rule D: Single unopposed wallet-only rotation -> check objection & local firstSeen wait!
        const solo = scored[0];
        if (solo.objected) {
          return buildPausedResult("objected", true, cur, curIsRevoked, scored,
            "old key objected to wallet-only rotation; staying on prior key until bonded kin majority decides");
        }
        const elapsed = at - solo.firstSeen;
        if (elapsed < waitMs) {
          return buildPausedResult("waiting", false, cur, curIsRevoked, scored,
            "wallet-only rotation is in local waiting window; staying on prior key",
            solo.firstSeen + waitMs);
        }

        // Local waiting window elapsed with no objection and no rival -> settle!
        cur = solo;
        visited.add(cur.hash);
        chainHashes.push(cur.hash);
        resolvedBy = "wait-elapsed";
      }

      const finalRevoked = revokedClaims.has(cur.hash);
      // Compute any remaining unlinked valid claims (e.g. seq=9999 jumps or missing predecessors!)
      const unlinked = [...allVerified.values()]
        .filter((v) => !visited.has(v.hash) && !revokedClaims.has(v.hash) && v.hash !== cur.hash)
        .filter((v) => {
          const p = allVerified.get(v.body.prev);
          return !p || !visited.has(p.hash) || v.body.seq !== p.body.seq + 1 || v.rootKey !== p.rootKey;
        })
        .map((v) => ({ hash: v.hash, seq: v.body.seq, prev: v.body.prev }));

      if (finalRevoked) {
        return {
          ok: false,
          status: "revoked",
          why: "revoked",
          active: null,
          eusPub: "",
          partialHistory: unlinked.length > 0,
          unlinked,
          rejected,
          revocations: appliedRevs,
        };
      }

      const walletAged = cur.mode === "wallet" && !!cur.cosigned && resolvedBy === "old-key-cosign"
        && (at - (Number(seenMap[startNode.hash]) || at)) >= ripeMsOf(o);
      const out = {
        ok: true,
        status: "active",
        contested,
        frozen: false,
        needsPerson: false,
        autoCarryBonds: walletAged,
        partialHistory: unlinked.length > 0,
        resolvedBy,
        rootKey: cur.rootKey,
        rootHash: startNode.hash,
        chainHashes,
        active: cur.claim,
        hash: cur.hash,
        address: cur.address || "",
        eusPub: cur.body.eusPub,
        eusTid: cur.body.eusTid,
        seq: cur.body.seq,
        prev: cur.body.prev,
        kind: cur.kind,
        sigType: cur.sigType,
        verifiedVia: cur.verifiedVia,
        offlineVerified: cur.offlineVerified,
        needsChainRead: cur.needsChainRead,
        cosigned: !!cur.cosigned,
        kinCount: cur.votes || 0,
        body: cur.body,
        unlinked,
        rejected,
        revocations: appliedRevs,
      };
      if (rivalGenesis && rivalGenesis.length) out.rivalGenesis = rivalGenesis;
      return out;
    }

    function buildPausedResult(status, isContested, prior, priorRevoked, scored, why, waitUntil) {
      const revokedPrior = !!priorRevoked || revokedClaims.has(prior.hash);
      const unlinked = [...allVerified.values()]
        .filter((v) => v.hash !== prior.hash && !scored.some((x) => x.hash === v.hash) && !revokedClaims.has(v.hash))
        .filter((v) => {
          const p = allVerified.get(v.body.prev);
          return !p || v.body.seq !== p.body.seq + 1 || v.rootKey !== p.rootKey;
        })
        .map((v) => ({ hash: v.hash, seq: v.body.seq, prev: v.body.prev }));
      return {
        ok: false,
        status,
        contested: isContested,
        partialHistory: unlinked.length > 0,
        priorRevoked: revokedPrior,
        why,
        waitUntil: waitUntil || 0,
        active: revokedPrior ? null : prior.claim,
        hash: revokedPrior ? "" : prior.hash,
        address: prior.address || "",
        eusPub: revokedPrior ? "" : prior.body.eusPub,
        eusTid: revokedPrior ? "" : prior.body.eusTid,
        seq: prior.body.seq,
        candidates: scored.map((c) => c.claim),
        hashes: scored.map((c) => c.hash),
        kinKnown: scored.some((c) => c.kinKnown),
        unlinked,
        rejected,
        revocations: appliedRevs,
      };
    }
  }

  // ---- Host-only EIP-1193 / EIP-6963 provider discovery -------------------------------------
  const announced = new Map();
  let eip6963Wired = false;
  let requestingProviders = false;
  function wireEip6963() {
    if (eip6963Wired || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    eip6963Wired = true;
    window.addEventListener("eip6963:announceProvider", (ev) => {
      const d = ev && ev.detail;
      if (!d || !d.provider || typeof d.provider.request !== "function") return;
      const info = obj(d.info);
      const id = String(info.uuid || info.rdns || info.name || ("p" + (announced.size + 1)));
      announced.set(id, {
        id,
        name: str(info.name || info.rdns || "Injected wallet", 80),
        rdns: str(info.rdns || "", 120),
        icon: typeof info.icon === "string" && /^data:image\//.test(info.icon) ? info.icon : "",
        source: "eip6963",
        provider: d.provider,
      });
    });
  }

  function listProviders() {
    wireEip6963();
    if (!requestingProviders && typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof Event === "function") {
      requestingProviders = true;
      try { window.dispatchEvent(new Event("eip6963:requestProvider")); } catch {}
      finally { requestingProviders = false; }
    }
    const list = [];
    const seen = new Set();
    for (const entry of announced.values()) { seen.add(entry.provider); list.push(entry); }
    const eth = typeof window !== "undefined" ? window.ethereum : null;
    if (eth && typeof eth.request === "function" && !seen.has(eth)) {
      const name = eth.isRabby ? "Rabby" : eth.isMetaMask ? "MetaMask" : eth.isCoinbaseWallet ? "Coinbase Wallet" : "Browser Wallet";
      list.push({ id: "window.ethereum", name, rdns: "", icon: "", source: "eip1193", provider: eth });
    }
    const isFile = typeof location !== "undefined" && location.protocol === "file:";
    const isNative = !!(typeof window !== "undefined" && (window.Capacitor || window.webkit && window.webkit.messageHandlers));
    return {
      providers: list.map(({ id, name, rdns, icon, source }) => ({ id, name, rdns, icon, source })),
      injectedAvailable: list.length > 0 && !isFile,
      fallback: "qr-paste",
      env: { file: isFile, native: isNative },
      _live: list,
    };
  }

  function pickProvider(spec) {
    if (spec && typeof spec === "object" && typeof spec.request === "function") return spec;
    const found = listProviders()._live;
    if (!found.length) return null;
    if (typeof spec === "string" && spec.trim()) {
      const q = lc(spec);
      const hit = found.find((x) => lc(x.id) === q || lc(x.rdns) === q || lc(x.name) === q);
      if (hit) return hit.provider;
      throw new Error("Wallet provider not found: " + spec);
    }
    return found[0].provider;
  }

  async function requestWalletSignature(provider, address, typedData, personalText, prefer) {
    const mode = lc(prefer || "eip712");
    if (mode !== "eip191") {
      try {
        const sig = await provider.request({ method: "eth_signTypedData_v4", params: [address, JSON.stringify(typedData)] });
        if (typeof sig === "string" && sig.length >= 130) return { signature: sig, sigType: "eip712" };
      } catch (e) {
        if (e && (e.code === 4001 || /reject|denied|cancel/i.test(String(e.message || "")))) throw e;
        if (mode === "eip712-strict") throw e;
      }
    }
    const hexMsg = "0x" + U().hex(U().utf8(personalText));
    const sig = await provider.request({ method: "personal_sign", params: [hexMsg, address] });
    if (typeof sig !== "string" || sig.length < 130) throw new Error("Wallet returned invalid signature");
    return { signature: sig, sigType: "eip191" };
  }

  // ---- Per-kernel verified-only, flood-resistant, order-independent store -------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        byRoot: new Map(), // rootKey -> { claims: Map(hash->claim), pendingContracts: Map, orphans: Map, revocations: Map, objections: Map, confirms: Map }
        seenAt: {},        // hash -> local firstSeenMs (persisted in k.local)
        settled: {},       // rootKey -> { hash, rootHash, path, seq, eusPub, ts } (persisted in k.local)
        pairings: new Map(), // l1Pub -> Map(pairHash -> pairing)
        removals: new Map(), // l1Pub -> Map(remHash -> removal)
        pendingPairings: new Map(), // l1Pub -> Map(pairHash -> self-authed out-of-order pairing)
        pendingRemovals: new Map(), // l1Pub -> Map(remHash -> self-authed out-of-order removal)
        heldAtts: new Map(), // pairHash -> Map(holderPub -> att)
        pairSeenAt: {},      // pairHash -> local firstSeenMs (persisted in k.local)
        chosenRecipients: new Set(), // explicit pubs chosen by owner to receive pairing
        ackedBy: new Map(),  // peerKey -> { pub, sid, deviceId, seq, hash, at }
        signedOut: false,
        cutOffBy: null,
        carriedTo: null,
        resealState: null,
        resealPromise: null,
        devKey: null,       // device-local Ed25519/ECDH keypair { seedHex, pubHex } (NEVER synced!)
        devPubs: new Map(), // devId -> pinned devPubHex (mirrored from devPins)
        devPins: new Map(), // devId -> { devPub, firstSeen, conflicts: [{devPub, seenAt}], confirmedPubs: {} }
        handoffs: new Map(), // devId -> sealed handoff envelope for offline ticked devices
        frozenOwners: new Set(), // l1Pubs frozen by row (f) contradicting L1+L2 claims
        autoCarry: new Map(), // oldPub -> { newPub, claimHash, reason }
        items: new Map(),    // ownerPub -> { id, owner, kind, needsPerson: true, reason, candidates, updatedAt, exp } (AT MOST 1 per identity!)
        journal: [],         // mechanical local journal lines { id?, at, owner, needsPerson: false, reason, detail }
        ready: null,
      };
      S.set(k, s);
    }
    return s;
  }
  const bucketOf = (s, rootKey) => {
    const rk = lc(rootKey);
    let b = s.byRoot.get(rk);
    if (!b) {
      b = {
        claims: new Map(),
        pendingContracts: new Map(),
        orphans: new Map(),
        revocations: new Map(),
        objections: new Map(),
        confirms: new Map(),
      };
      s.byRoot.set(rk, b);
    }
    return b;
  };
  const walletRoot = (k) => ["key", k.id.traceid, k.id.pubHex, "wallet"];
  const delegationPath = (k, rootKey) => [...walletRoot(k), lc(rootKey).replace(/[^a-z0-9:_-]/g, "_")];
  const revokePath = (k, targetHash) => [...walletRoot(k), "revoke", lc(targetHash)];
  const confirmPath = (k, targetHash) => [...walletRoot(k), "confirm", lc(targetHash)];
  const objectPath = (k, targetHash) => [...walletRoot(k), "object", lc(targetHash)];

  async function noteSeen(k, hashes, at) {
    const s = st(k);
    const t = Number(at) || nowMs();
    let dirty = false;
    for (const h of hashes) {
      if (!HASH_RE.test(h)) continue;
      if (!s.seenAt[h]) { s.seenAt[h] = t; dirty = true; }
    }
    if (dirty && k.local && typeof k.local.set === "function") {
      const keys = Object.keys(s.seenAt);
      if (keys.length > MAX_SEEN_CACHE) {
        keys.sort((a, b) => (s.seenAt[a] - s.seenAt[b]));
        for (const drop of keys.slice(0, keys.length - MAX_SEEN_CACHE)) delete s.seenAt[drop];
      }
      await k.local.set(SEEN_LOCAL_KEY, s.seenAt).catch(() => {});
    }
  }

  /** Persist settled delegation per rootKey ONLY from kernel's own default evaluation (never from app or custom time/wait!). */
  async function noteSettled(k, res) {
    if (!res || !res.ok || res.status !== "active" || !res.rootKey || !res.hash) return;
    if (res.needsChainRead) return;
    const s = st(k);
    const rk = lc(res.rootKey);
    const prev = s.settled[rk];
    if (prev && prev.hash === res.hash && prev.rootHash === res.rootHash) return;
    s.settled[rk] = {
      hash: res.hash,
      rootHash: res.rootHash || res.hash,
      path: Array.isArray(res.chainHashes) ? res.chainHashes.slice() : [res.hash],
      seq: Number(res.seq) || 0,
      eusPub: lc(res.eusPub),
      ts: nowMs(),
    };
    if (k.local && typeof k.local.set === "function") {
      await k.local.set(SETTLED_LOCAL_KEY, s.settled).catch(() => {});
    }
  }

  /**
   * Flood-resistant, strictly arrival-order-independent compaction:
   * - Always pins the settled chain head (never evicted by floods!).
   * - Linked children at `settled.seq + 1` capped at MAX_CANDIDATES, prioritized by:
   *   (1) valid old-key co-sign, (2) verified kin confirms count, (3) deterministic `hash ASC` (NEVER `issued`!).
   * - Unlinked orphans kept in a separate bounded map (MAX_ORPHANS, `hash ASC`) so they can NEVER evict
   *   settled or linked claims!
   */
  async function compactBucket(k, b) {
    const all = [...b.claims.values(), ...b.orphans.values()];
    if (!all.length) return;
    const s = st(k);
    const res = await resolveClaims(all, {
      revocations: [...b.revocations.values()],
      objections: [...b.objections.values()],
      kinConfirmations: [...b.confirms.values()],
      seenAt: s.seenAt,
      at: nowMs(),
    }).catch(() => null);

    const byHash = new Map(all.map((c) => [c.hash, c]));
    const pinned = new Map();

    // Always pin the settled claim (and its ancestor chain if short, or at least root + settled head)
    let head = res && res.active && res.active.hash ? byHash.get(res.active.hash) : null;
    if (!head) {
      // Pin genesis root if present
      const roots = all.filter((c) => (c.mode === "wallet" && c.seq === 0 && c.prev === ZERO32)).sort((a, d) => (a.hash < d.hash ? -1 : 1));
      if (roots.length) head = roots[0];
    }
    if (head) {
      // Walk back to keep the minimal linked path from genesis -> head so offline verification stays complete
      let cur = head;
      let steps = 0;
      while (cur && steps < 64) {
        pinned.set(cur.hash, cur);
        if (cur.seq === 0 || !cur.prev || cur.prev === ZERO32) break;
        cur = byHash.get(cur.prev);
        steps++;
      }
    }

    // Linked candidates at head.seq + 1
    const linkedNext = head
      ? all.filter((c) => !pinned.has(c.hash) && c.prev === head.hash && c.seq === head.seq + 1)
      : [];
    const confirmCount = (h) => {
      let n = 0;
      for (const att of b.confirms.values()) if (att.targetHash === h) n++;
      return n;
    };
    linkedNext.sort((a, d) => {
      const ca = a.sigOld ? 1 : 0, cd = d.sigOld ? 1 : 0;
      if (ca !== cd) return cd - ca;
      const ka = confirmCount(a.hash), kd = confirmCount(d.hash);
      if (ka !== kd) return kd - ka;
      return a.hash < d.hash ? -1 : (a.hash > d.hash ? 1 : 0);
    });
    for (const c of linkedNext.slice(0, MAX_CANDIDATES)) pinned.set(c.hash, c);

    // Remaining unlinked claims -> separate bounded orphans map (same deterministic priority: co-signed, then hash ASC!)
    const orphans = all
      .filter((c) => !pinned.has(c.hash) && (!head || c.seq > head.seq))
      .sort((a, d) => {
        const ca = a.sigOld ? 1 : 0, cd = d.sigOld ? 1 : 0;
        if (ca !== cd) return cd - ca;
        return a.hash < d.hash ? -1 : (a.hash > d.hash ? 1 : 0);
      })
      .slice(0, MAX_ORPHANS);

    b.claims.clear();
    for (const [h, c] of pinned.entries()) b.claims.set(h, c);
    b.orphans.clear();
    for (const c of orphans) b.orphans.set(c.hash, c);
  }

  async function ingestClaim(k, c) {
    const segs = String((c && c.path) || "").split("\n");
    if (segs[0] !== "key" || segs[3] !== "wallet" || !c.hash) return false;
    const doc = await k.blobs.getJSON(c.hash).catch(() => null);
    if (!doc || typeof doc !== "object") return false;
    const s = st(k);

    if (doc.v === WALLET_V) {
      const v = await verifySingleClaim(doc, { at: nowMs() }).catch(() => null);
      if (!v) return false;
      // Store ONLY verified claims! (EIP-1271 awaiting chain read kept separate & marked, never displaces verified EOA!)
      if (!v.ok) {
        if (v.kind === "erc1271" && v.needsChainRead && v.eusVerified && v.rootKey) {
          const b = bucketOf(s, v.rootKey);
          b.pendingContracts.set(v.hash, Object.assign({}, doc, { hash: v.hash, needsChainRead: true }));
          while (b.pendingContracts.size > MAX_ORPHANS) {
            const drop = [...b.pendingContracts.keys()].sort().pop();
            b.pendingContracts.delete(drop);
          }
          return true;
        }
        return false;
      }
      const b = bucketOf(s, v.rootKey);
      b.claims.set(v.hash, Object.assign({}, doc, { hash: v.hash }));
      await noteSeen(k, [v.hash]);
      await compactBucket(k, b);
      return true;
    }

    if (doc.v === REVOKE_V) {
      const vr = await verifyRevocation(doc).catch(() => null);
      if (!vr || !vr.ok) return false;
      const rk = vr.address ? lc(vr.address) : "";
      if (rk) bucketOf(s, rk).revocations.set(vr.targetHash + ":" + vr.by + ":" + (vr.address || vr.eusPub), doc);
      else {
        for (const b of s.byRoot.values()) {
          if (b.claims.has(vr.targetHash)) b.revocations.set(vr.targetHash + ":" + vr.by + ":" + vr.eusPub, doc);
        }
      }
      return true;
    }

    if (doc.v === OBJECT_V) {
      const vo = await verifyObjection(doc).catch(() => null);
      if (!vo) return false;
      for (const b of s.byRoot.values()) {
        if (b.claims.has(vo.targetHash)) b.objections.set(vo.targetHash + ":" + vo.oldPub, doc);
      }
      return true;
    }

    if (doc.v === CONFIRM_V) {
      const vc = await verifyKinConfirmation(doc).catch(() => null);
      if (!vc) return false;
      for (const b of s.byRoot.values()) {
        if (b.claims.has(vc.targetHash)) b.confirms.set(vc.targetHash + ":" + vc.kinPub, doc);
      }
      return true;
    }
    return false;
  }

  async function loadAll(k) {
    const s = st(k);
    if (k.local && typeof k.local.get === "function") {
      const saved = await k.local.get(SEEN_LOCAL_KEY).catch(() => null);
      if (saved && typeof saved === "object" && !Array.isArray(saved)) s.seenAt = Object.assign({}, saved);
      const savedSettled = await k.local.get(SETTLED_LOCAL_KEY).catch(() => null);
      if (savedSettled && typeof savedSettled === "object" && !Array.isArray(savedSettled)) s.settled = Object.assign({}, savedSettled);
      const savedPairSeen = await k.local.get(PAIR_SEEN_KEY).catch(() => null);
      if (savedPairSeen && typeof savedPairSeen === "object" && !Array.isArray(savedPairSeen)) s.pairSeenAt = Object.assign({}, savedPairSeen);
      const savedPairs = await k.local.get(LOCK_PAIRS_KEY).catch(() => null);
      if (savedPairs && typeof savedPairs === "object" && !Array.isArray(savedPairs)) {
        for (const [l1, arr] of Object.entries(savedPairs)) {
          if (!PUB_RE.test(l1) || !Array.isArray(arr)) continue;
          const pm = new Map();
          for (const p of arr) if (p && p.hash) pm.set(lc(p.hash), p);
          if (pm.size) s.pairings.set(l1, pm);
        }
      }
      const savedJournal = await k.local.get(LOCK_JOURNAL_KEY).catch(() => null);
      if (Array.isArray(savedJournal)) s.journal = savedJournal.slice(-JOURNAL_MAX);
      const savedItems = await k.local.get(LOCK_ITEMS_KEY).catch(() => null);
      if (Array.isArray(savedItems)) {
        for (const it of savedItems) if (it && it.owner) s.items.set(lc(it.owner), it);
      }
      const savedDel = await k.local.get(LOCK_DELIVERY_KEY).catch(() => null);
      if (savedDel && typeof savedDel === "object") {
        if (Array.isArray(savedDel.chosen)) for (const p of savedDel.chosen) if (PUB_RE.test(lc(p))) s.chosenRecipients.add(lc(p));
        if (Array.isArray(savedDel.acked)) for (const a of savedDel.acked) if (a && a.key) s.ackedBy.set(a.key, a);
        if (savedDel.removals && typeof savedDel.removals === "object") {
          for (const [l1, arr] of Object.entries(savedDel.removals)) {
            if (!PUB_RE.test(l1) || !Array.isArray(arr)) continue;
            const rm = new Map();
            for (const r of arr) if (r && r.hash) rm.set(lc(r.hash), r);
            if (rm.size) s.removals.set(l1, rm);
          }
        }
      }
      const savedReseal = await k.local.get(LOCK_RESEAL_KEY).catch(() => null);
      if (savedReseal && typeof savedReseal === "object") s.resealState = savedReseal;
      const savedDevKey = await k.local.get(LOCK_DEVKEY_KEY).catch(() => null);
      if (savedDevKey && savedDevKey.seedHex && savedDevKey.pubHex) s.devKey = savedDevKey;
      const savedDevPins = await k.local.get(LOCK_DEVPINS_KEY).catch(() => null);
      if (savedDevPins && typeof savedDevPins === "object") {
        for (const [did, rec] of Object.entries(savedDevPins)) {
          if (did && rec && PUB_RE.test(lc(rec.devPub))) {
            s.devPins.set(did, rec);
            s.devPubs.set(did, lc(rec.devPub));
          }
        }
      }
      const savedHandoffs = await k.local.get(LOCK_HANDOFFS_KEY).catch(() => null);
      if (savedHandoffs && typeof savedHandoffs === "object") {
        for (const [did, env] of Object.entries(savedHandoffs)) if (did && env) s.handoffs.set(did, env);
      }
    }
    const list = [];
    if (k.ledger && typeof k.ledger.each === "function") {
      await k.ledger.each(["key"], (c) => {
        if (c && typeof c.path === "string" && c.path.includes("\nwallet\n")) list.push(c);
      });
    }
    for (const c of list) await ingestClaim(k, c).catch(() => {});
  }

  /** Export signed pre-loss bond evidence `{ genesis, base }` from this node's own core/bond.js edges for `pub` (or all ripe bonds). */
  async function exportBondEvidence(k, p) {
    assertHostOnly(p, "wallet.bondEvidence");
    const o = obj(p);
    const targetPub = o.pub ? lc(o.pub) : "";
    const out = [];
    if (!k.ledger || typeof k.ledger.each !== "function") return out;
    const bondRoot = ["key", k.id.traceid, k.id.pubHex, "bond"];
    const docs = [];
    await k.ledger.each(bondRoot, (c) => { if (c && c.hash) docs.push(c); });
    const ripe = (B() && Number(B().RIPE)) || 40;
    for (const c of docs) {
      const rec = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!rec || !rec.genesis || !rec.base || rec.faded) continue;
      if ((Number(rec.base.n) || 0) < ripe) continue;
      const g = rec.genesis;
      if (targetPub && lc(g.a) !== targetPub && lc(g.b) !== targetPub) continue;
      out.push({ genesis: g, base: rec.base });
    }
    return out;
  }

  /** Gather local bond evidence this node itself already holds for `oldPub` (plus any verified peer-relayed ripe proofs). */
  async function localBondEvidenceFor(k, oldPub) {
    if (!PUB_RE.test(oldPub)) return [];
    const out = await exportBondEvidence(k, { pub: oldPub }).catch(() => []);
    const selfBond = localBondProofWith(k, oldPub);
    if (selfBond) out.push(selfBond);
    const s = st(k);
    if (s.peerBonds && s.peerBonds.has(lc(oldPub))) {
      for (const pb of s.peerBonds.get(lc(oldPub)).values()) out.push(pb);
    }
    return out;
  }

  // ---- Core wallet.* operations -------------------------------------------------------------
  async function makeRequest(k, p) {
    assertHostOnly(p, "wallet.request");
    const o = obj(p);
    const mode = o.mode === "kin" ? "kin" : "wallet";
    const address = mode === "wallet" ? O().assertAddress(o.address, false) : "";
    const oldPub = o.oldPub ? lc(o.oldPub) : "";
    const prev = o.prev ? normHash32(o.prev) : ZERO32;
    const seq = o.seq != null ? Math.floor(Number(o.seq)) : (prev === ZERO32 ? 0 : 1);
    const issued = o.issued != null ? Math.floor(Number(o.issued)) : nowMs();
    const ttl = o.expiresInMs !== undefined ? Math.max(0, Number(o.expiresInMs)) : DEFAULT_TTL_MS;
    const expires = o.expires != null ? Math.floor(Number(o.expires)) : (ttl > 0 ? issued + ttl : 0);
    const body = canonicalBody({
      mode,
      purpose: o.purpose || (seq > 0 ? "rotate" : "delegate"),
      address,
      eusPub: k.id.pubHex,
      eusTid: k.id.traceid,
      prev,
      oldPub,
      seq,
      issued,
      expires,
      nonce: o.nonce || randNonce(),
    });
    const hash = await statementHashOf(body);
    const statement = formatDelegationStatement(body);
    const typedData = mode === "wallet" ? await buildDelegationTypedData(body) : null;
    const personalText = mode === "wallet" ? buildDelegationPersonalText(body) : statement;
    let qr = null;
    try {
      if (L().QR && typeof L().QR.svg === "function" && typeof window !== "undefined" && typeof window.qrcode === "function") {
        qr = L().QR.svg(personalText, 220);
      }
    } catch {}
    return { v: "eus.wallet.req/1", hash, body, typedData, personalText, statement, qr, rootPub: mode === "kin" ? lc(o.rootPub || oldPub) : "" };
  }

  async function completeRequest(k, p) {
    assertHostOnly(p, "wallet.complete");
    const o = obj(p);
    const req = obj(o.request || o);
    const body = canonicalBody(req.body || req);
    const hash = await statementHashOf(body);
    if (body.eusPub !== lc(k.id.pubHex)) throw new Error("request is for a different EUS key");
    const sigType = body.mode === "wallet" ? lc(o.sigType || req.sigType || "eip712") : "none";
    const walletSig = body.mode === "wallet" ? String(o.signature || o.walletSig || "").trim() : "";
    const walletKind = lc(o.walletKind || (sigType === "erc1271" ? "contract" : "eoa"));
    const ack = await eusAckBytes(body, hash, sigType, walletSig);
    const eusSig = U().hex(await k.id.sign(ack));
    let sigOld = o.sigOld ? lc(o.sigOld) : "";
    if (!sigOld && o.oldId && typeof o.oldId.sign === "function" && body.oldPub && lc(o.oldId.pubHex) === body.oldPub) {
      sigOld = U().hex(await o.oldId.sign(cosignBytes(hash)));
    }
    const claim = Object.assign({}, body, {
      hash,
      sigType,
      walletSig,
      walletKind: body.mode === "wallet" ? walletKind : "kin",
      eusSig,
    });
    if (body.mode === "wallet") claim.domain = await eip712Domain();
    if (sigOld) claim.sigOld = sigOld;
    if (o.sigL2 && o.l2Pub && o.pairHash) {
      claim.sigL2 = String(o.sigL2).trim();
      claim.l2Pub = normL2KeyId(o.l2Pub);
      claim.pairHash = normHash32(o.pairHash);
      if (o.pairSeq != null) claim.pairSeq = Math.floor(Number(o.pairSeq));
      if (Array.isArray(o.carryDevices) && o.carryDevices.length) {
        claim.carryDevices = [...new Set(o.carryDevices.map(String).filter(Boolean))].sort();
      }
    }
    if (body.mode === "kin") claim.rootPub = lc(o.rootPub || req.rootPub || body.oldPub);

    const ver = await verifySingleClaim(claim, { at: Math.max(nowMs(), body.issued), check1271: o.check1271 });
    if (!ver.ok && !(ver.kind === "erc1271" && ver.needsChainRead && ver.eusVerified)) {
      throw new Error(ver.why || "delegation verification failed");
    }

    const rk = body.mode === "kin" ? ("kin:" + claim.rootPub) : lc(body.address);
    const s = st(k);
    const b = bucketOf(s, rk);
    if (ver.ok) {
      b.claims.set(hash, claim);
      await noteSeen(k, [hash]);
      await compactBucket(k, b);
    } else {
      b.pendingContracts.set(hash, Object.assign({}, claim, { needsChainRead: true }));
    }

    const path = delegationPath(k, rk);
    await k.db.writeJSON(path, claim, { kind: "wallet-delegation" });

    let bondRenew = null;
    if (body.oldPub && o.notifyBonds !== false && k._svc && k._svc.has("bond")) {
      bondRenew = await k.call("bond.renew", { old: body.oldPub, oldId: o.oldId }).catch(() => null);
    }

    if (k.emit) k.emit("wallet", { t: body.seq > 0 ? "rotate" : "link", rootKey: rk, address: body.address, eusPub: body.eusPub, hash, kind: ver.kind });
    return { ok: true, claim, verification: ver, path, bondRenew };
  }

  async function linkWallet(k, p) {
    assertHostOnly(p, "wallet.link");
    const o = obj(p);
    const provider = pickProvider(o.provider);
    if (!provider) {
      if (o.address) {
        const req = await makeRequest(k, Object.assign({}, o, { purpose: "delegate", seq: 0, prev: ZERO32 }));
        return { ok: false, needsManualSign: true, fallback: "qr-paste", request: req };
      }
      throw new Error("No injected wallet provider available; use wallet.request + wallet.complete (QR/paste fallback)");
    }
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    const rawAddr = o.address || (Array.isArray(accounts) && accounts[0]);
    if (!rawAddr) throw new Error("Wallet returned no account");
    const address = O().assertAddress(rawAddr, false);
    const req = await makeRequest(k, Object.assign({}, o, { address, purpose: "delegate", seq: 0, prev: ZERO32 }));
    const signed = await requestWalletSignature(provider, address, req.typedData, req.personalText, o.sigType);
    return completeRequest(k, {
      request: req,
      signature: signed.signature,
      sigType: o.walletKind === "contract" ? "erc1271" : signed.sigType,
      walletKind: o.walletKind,
      check1271: o.check1271,
    });
  }

  async function rotateWallet(k, p) {
    assertHostOnly(p, "wallet.rotate");
    const o = obj(p);
    const mode = o.mode === "kin" ? "kin" : "wallet";

    let prevHash = normHash32(o.prev || (o.prevClaim && o.prevClaim.hash));
    let oldPub = lc(o.oldPub || (o.prevClaim && o.prevClaim.eusPub));
    let prevSeq = o.prevClaim && Number.isSafeInteger(Number(o.prevClaim.seq)) ? Number(o.prevClaim.seq) : (o.seq != null ? Number(o.seq) - 1 : -1);

    if (mode === "kin") {
      if (!PUB_RE.test(oldPub)) throw new Error("kin rotation/recovery requires 64-hex oldPub");
      const rootPub = lc(o.rootPub || (o.prevClaim && o.prevClaim.rootPub) || oldPub);
      if (!prevHash) prevHash = await kinRootPrev(oldPub);
      const seq = o.seq != null ? Math.floor(Number(o.seq)) : Math.max(1, prevSeq + 1);
      const req = await makeRequest(k, Object.assign({}, o, { mode: "kin", purpose: "rotate", oldPub, rootPub, prev: prevHash, seq }));
      return completeRequest(k, {
        request: req, sigOld: o.sigOld, oldId: o.oldId, rootPub,
        sigL2: o.sigL2, l2Pub: o.l2Pub, pairHash: o.pairHash, pairSeq: o.pairSeq, carryDevices: o.carryDevices,
        notifyBonds: o.notifyBonds,
      });
    }

    const provider = pickProvider(o.provider);
    let address = o.address ? O().assertAddress(o.address, false) : "";
    if (!address && provider) {
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      if (Array.isArray(accounts) && accounts[0]) address = O().assertAddress(accounts[0], false);
    }
    if (!address) throw new Error("wallet.rotate requires address or connected provider");

    if (!prevHash) {
      const b = st(k).byRoot.get(lc(address));
      if (b && b.claims.size) {
        const latest = [...b.claims.values()].sort((a, c) => Number(c.seq) - Number(a.seq))[0];
        prevHash = latest.hash;
        if (!oldPub) oldPub = latest.eusPub;
        if (prevSeq < 0) prevSeq = Number(latest.seq);
      }
    }
    if (!prevHash) throw new Error("wallet.rotate requires prev (previous statement hash) or prevClaim");
    const seq = o.seq != null ? Math.floor(Number(o.seq)) : Math.max(1, prevSeq + 1);
    const req = await makeRequest(k, Object.assign({}, o, { mode: "wallet", address, purpose: "rotate", oldPub, prev: prevHash, seq }));
    if (!provider) return { ok: false, needsManualSign: true, fallback: "qr-paste", request: req };
    const signed = await requestWalletSignature(provider, address, req.typedData, req.personalText, o.sigType);
    return completeRequest(k, {
      request: req,
      signature: signed.signature,
      sigType: o.walletKind === "contract" ? "erc1271" : signed.sigType,
      walletKind: o.walletKind,
      sigOld: o.sigOld,
      oldId: o.oldId,
      check1271: o.check1271,
      notifyBonds: o.notifyBonds,
    });
  }

  async function revokeWallet(k, p) {
    assertHostOnly(p, "wallet.revoke");
    const o = obj(p);
    const s = st(k);
    let targetClaim = o.claim || null;
    let targetHash = normHash32(o.hash || (targetClaim && targetClaim.hash));
    let address = o.address ? O().assertAddress(o.address, false) : (targetClaim && targetClaim.address ? O().assertAddress(targetClaim.address, false) : "");

    if (!targetClaim && address) {
      const b = s.byRoot.get(lc(address));
      if (b && b.claims.size) {
        targetClaim = targetHash ? b.claims.get(targetHash) : [...b.claims.values()].sort((a, c) => Number(c.seq) - Number(a.seq))[0];
      }
    }
    if (!targetHash && targetClaim) targetHash = targetClaim.hash || await statementHashOf(targetClaim);
    if (!targetHash) throw new Error("wallet.revoke requires hash, claim, or linked address");
    const eusPub = lc(o.eusPub || (targetClaim && targetClaim.eusPub) || k.id.pubHex);
    const seq = o.seq != null ? Math.floor(Number(o.seq)) : (targetClaim ? Number(targetClaim.seq) : 0);
    const rev = {
      v: REVOKE_V,
      targetHash,
      address,
      eusPub,
      seq,
      issued: o.issued != null ? Math.floor(Number(o.issued)) : nowMs(),
      nonce: o.nonce || randNonce(),
      reason: str(o.reason || "", 120),
    };

    const by = lc(o.by || (o.provider || (address && !o.selfOnly && pickProvider(o.provider)) ? "wallet" : "eus"));
    if (by === "wallet") {
      if (!address) throw new Error("wallet-signed revocation requires address");
      if (targetClaim && targetClaim.address && lc(targetClaim.address) !== lc(address)) {
        throw new Error("revocation address does not match target claim");
      }
      const provider = pickProvider(o.provider);
      const td = await buildRevocationTypedData(rev);
      const txt = buildRevocationPersonalText(rev);
      if (!provider && !o.signature) {
        return { ok: false, needsManualSign: true, fallback: "qr-paste", revocation: rev, typedData: td, personalText: txt };
      }
      const signed = o.signature
        ? { signature: o.signature, sigType: lc(o.sigType || "eip712") }
        : await requestWalletSignature(provider, address, td, txt, o.sigType);
      rev.walletSig = signed.signature;
      rev.sigType = signed.sigType;
    } else {
      if (eusPub !== lc(k.id.pubHex)) throw new Error("self-revocation requires signing with the target claim's own EUS key");
      if (targetClaim && lc(targetClaim.eusPub) !== lc(k.id.pubHex)) throw new Error("cannot self-revoke someone else's delegation");
      rev.eusSig = U().hex(await k.id.sign(revokeEusBytes(rev)));
    }

    const vr = await verifyRevocation(rev, { check1271: o.check1271 });
    if (!vr.ok) throw new Error(vr.why || "revocation verification failed");

    const rk = address ? lc(address) : (targetClaim && targetClaim.mode === "kin" ? ("kin:" + lc(targetClaim.rootPub || targetClaim.oldPub)) : "");
    if (rk) bucketOf(s, rk).revocations.set(targetHash + ":" + vr.by + ":" + (vr.address || vr.eusPub), rev);
    await k.db.writeJSON(revokePath(k, targetHash), rev, { kind: "wallet-revoke" });
    if (k.emit) k.emit("wallet", { t: "revoke", address, targetHash, by: vr.by });
    return { ok: true, revocation: rev, verified: vr };
  }

  /** Still-valid old EUS key objects to a wallet-only rotation during the waiting window (host-only). */
  async function objectRotation(k, p) {
    assertHostOnly(p, "wallet.object");
    const o = obj(p);
    const claim = o.claim || null;
    const targetHash = normHash32(o.hash || (claim && claim.hash) || (claim ? await statementHashOf(claim) : ""));
    if (!targetHash) throw new Error("wallet.object requires claim or hash");
    const expectedOld = lc(o.oldPub || (claim && claim.oldPub) || k.id.pubHex);
    if (expectedOld !== lc(k.id.pubHex)) throw new Error("only the predecessor EUS key can sign an objection");
    const ob = {
      v: OBJECT_V,
      targetHash,
      oldPub: lc(k.id.pubHex),
      prev: normHash32(o.prev || (claim && claim.prev) || ""),
      ts: nowMs(),
      reason: str(o.reason || "unauthorized rotation", 120),
    };
    ob.sig = U().hex(await k.id.sign(objectBytes(ob)));
    await k.db.writeJSON(objectPath(k, targetHash), ob, { kind: "wallet-object" });
    const s = st(k);
    for (const b of s.byRoot.values()) {
      if (b.claims.has(targetHash)) b.objections.set(targetHash + ":" + ob.oldPub, ob);
    }
    if (k.emit) k.emit("wallet", { t: "object", targetHash, oldPub: ob.oldPub });
    return { ok: true, objection: ob };
  }

  /** Bonded kin confirms a rotation/recovery claim (HOST-ONLY: sandboxed apps can NEVER sign as me!). */
  async function confirmRotation(k, p) {
    assertHostOnly(p, "wallet.confirm");
    const o = obj(p);
    const claim = o.claim || null;
    const targetHash = normHash32(o.hash || (claim && claim.hash) || (claim ? await statementHashOf(claim) : ""));
    if (!targetHash) throw new Error("wallet.confirm requires claim or hash");
    const newPub = lc(o.newPub || (claim && claim.eusPub));
    const oldPub = lc(o.oldPub || (claim && claim.oldPub));
    if (!PUB_RE.test(newPub)) throw new Error("wallet.confirm requires newPub or claim");
    const att = {
      v: CONFIRM_V,
      targetHash,
      kinPub: lc(k.id.pubHex),
      oldPub,
      newPub,
      ts: nowMs(),
    };
    att.sig = U().hex(await k.id.sign(confirmBytes(att)));
    await k.db.writeJSON(confirmPath(k, targetHash), att, { kind: "wallet-confirm" });
    const s = st(k);
    for (const b of s.byRoot.values()) {
      if (b.claims.has(targetHash)) b.confirms.set(targetHash + ":" + att.kinPub, att);
    }
    if (k.emit) k.emit("wallet", { t: "confirm", targetHash, kinPub: att.kinPub });
    return { ok: true, confirmation: att };
  }

  const isAppCaller = (p) => !!(p && Array.isArray(p._by) && p._by.length);
  const hasTimeOverride = (o) => (o.at !== undefined || o.waitMs !== undefined || o.seenAt !== undefined || o.seenNow !== undefined || o.settled !== undefined);

  async function viewWallet(k, p) {
    const rawO = obj(p);
    const fromApp = isAppCaller(rawO);
    const o = fromApp ? Object.assign({}, rawO, { at: undefined, waitMs: undefined, seenAt: undefined, seenNow: undefined, settled: undefined }) : rawO;
    const canPersist = !fromApp && !hasTimeOverride(rawO);
    const s = st(k);
    const entries = [];
    for (const [rk, b] of s.byRoot.entries()) {
      if (o.address && lc(o.address) !== rk) continue;
      const all = [...b.claims.values(), ...b.orphans.values()];
      const res = await resolveClaims(all, {
        revocations: [...b.revocations.values()],
        objections: [...b.objections.values()],
        kinConfirmations: [...b.confirms.values()],
        bondEvidence: o.bondEvidence,
        seenAt: s.seenAt,
        settled: s.settled,
        at: o.at,
        waitMs: o.waitMs,
      });
      if (canPersist) await noteSettled(k, res);
      if (o.pub && lc(o.pub) !== lc(res.eusPub)) continue;
      entries.push(Object.assign({ rootKey: rk, pendingContracts: [...b.pendingContracts.values()] }, res));
    }
    return { eusPub: k.id.pubHex, eusTid: k.id.traceid, delegations: entries, whatMoves: WHAT_MOVES };
  }

  async function verifyWallet(k, p) {
    const rawO = obj(p);
    const fromApp = isAppCaller(rawO);
    // Apps can NEVER supply custom at / waitMs / seenAt / seenNow / settled to time-travel or pin a result!
    const o = fromApp
      ? Object.assign({}, rawO, { at: undefined, waitMs: undefined, seenAt: undefined, seenNow: undefined, settled: undefined })
      : rawO;
    const canPersist = !fromApp && !hasTimeOverride(rawO);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();

    // Collect hashes & persist local firstSeen on THIS device (never trusting self-declared `issued`!)
    const incoming = [];
    if (o.claim) incoming.push(o.claim);
    if (Array.isArray(o.claims)) incoming.push(...o.claims);
    const hashes = [];
    for (const c of incoming) {
      if (!c || typeof c !== "object") continue;
      const h = normHash32(c.hash) || await statementHashOf(c).catch(() => "");
      if (h) hashes.push(h);
    }
    if (hashes.length) await noteSeen(k, hashes, o.seenNow != null ? o.seenNow : nowMs());
    const mergedSeen = Object.assign({}, s.seenAt, obj(o.seenAt));
    const mergedSettled = o.settled !== undefined ? obj(o.settled) : s.settled;

    // Collect local pairings + incoming pairings & record local pairSeenAt (never trusting backdated issued!)
    const allPairings = [];
    const seenPairHashes = new Set();
    const addPair = (pr) => {
      if (!pr || typeof pr !== "object" || pr.v !== PAIR_V) return;
      const ph = normHash32(pr.hash);
      if (ph && seenPairHashes.has(ph)) return;
      if (ph) seenPairHashes.add(ph);
      allPairings.push(pr);
    };
    if (Array.isArray(o.pairings)) for (const pr of o.pairings) addPair(pr);
    for (const pm of s.pairings.values()) for (const pr of pm.values()) addPair(pr);
    if (allPairings.length) {
      let dirtyP = false;
      const tSeen = o.seenNow != null ? Number(o.seenNow) : nowMs();
      for (const pr of allPairings) {
        const ph = normHash32(pr.hash);
        if (ph && !s.pairSeenAt[ph]) { s.pairSeenAt[ph] = tSeen; dirtyP = true; }
      }
      if (dirtyP && k.local && typeof k.local.set === "function") {
        await k.local.set(PAIR_SEEN_KEY, s.pairSeenAt).catch(() => {});
      }
    }
    const mergedPairSeen = Object.assign({}, s.pairSeenAt, obj(o.pairSeenAt));
    const allRemovals = [];
    if (Array.isArray(o.removals)) allRemovals.push(...o.removals);
    for (const rm of s.removals.values()) for (const r of rm.values()) allRemovals.push(r);
    const allHeldAtts = [];
    if (Array.isArray(o.heldAtts)) allHeldAtts.push(...o.heldAtts);
    for (const hm of s.heldAtts.values()) for (const ha of hm.values()) allHeldAtts.push(ha);

    // Gather any pre-loss bond evidence this verifier itself holds for referenced oldPubs
    let evidence = Array.isArray(o.bondEvidence) ? o.bondEvidence.slice() : [];
    const oldPubs = new Set();
    for (const c of incoming) if (c && c.oldPub && PUB_RE.test(lc(c.oldPub))) oldPubs.add(lc(c.oldPub));
    for (const op of oldPubs) {
      const localEv = await localBondEvidenceFor(k, op);
      if (localEv.length) evidence = evidence.concat(localEv);
    }

    let res;
    if (o.claim && !o.claims && !o.revocations && !o.kinConfirmations && !o.objections) {
      const v = await verifySingleClaim(o.claim, o);
      if (!v.ok) return v;
      const b = s.byRoot.get(v.rootKey);
      const localClaims = b ? [...b.claims.values()] : [];
      const hasPrev = v.body.seq === 0 || (v.body.mode === "kin" && v.body.seq === 1) || localClaims.some((x) => x.hash === v.body.prev);
      if (!hasPrev) {
        return {
          ok: false,
          status: "pending_predecessor",
          partialHistory: true,
          missingPrev: v.body.prev,
          hash: v.hash,
          why: "missing predecessor claim; partial history cannot be treated as settled",
        };
      }
      const list = localClaims.concat([o.claim]);
      res = await resolveClaims(list, Object.assign({}, o, {
        revocations: b ? [...b.revocations.values()] : [],
        objections: b ? [...b.objections.values()] : [],
        kinConfirmations: b ? [...b.confirms.values()] : [],
        bondEvidence: evidence,
        pairings: allPairings,
        removals: allRemovals,
        heldAtts: allHeldAtts,
        pairSeenAt: mergedPairSeen,
        seenAt: mergedSeen,
        settled: mergedSettled,
        at,
      }));
    } else if (Array.isArray(o.claims)) {
      res = await resolveClaims(o.claims, Object.assign({}, o, {
        bondEvidence: evidence,
        pairings: allPairings,
        removals: allRemovals,
        heldAtts: allHeldAtts,
        pairSeenAt: mergedPairSeen,
        seenAt: mergedSeen,
        settled: mergedSettled,
        at,
      }));
    } else if (o.address) {
      const addr = O().assertAddress(o.address, false);
      const b = s.byRoot.get(lc(addr));
      if (!b || (!b.claims.size && !b.orphans.size)) {
        if (b && b.pendingContracts.size) {
          const pc = [...b.pendingContracts.values()][0];
          return verifySingleClaim(pc, o);
        }
        return { ok: false, status: "none", address: addr, why: "no delegation known for address" };
      }
      const all = [...b.claims.values(), ...b.orphans.values()];
      res = await resolveClaims(all, Object.assign({}, o, {
        revocations: (o.revocations || []).concat([...b.revocations.values()]),
        objections: (o.objections || []).concat([...b.objections.values()]),
        kinConfirmations: (o.kinConfirmations || []).concat([...b.confirms.values()]),
        bondEvidence: evidence,
        seenAt: mergedSeen,
        settled: mergedSettled,
        at,
      }));
    } else {
      throw new Error("wallet.verify requires {claim}, {claims}, or {address}");
    }

    if (canPersist) await noteSettled(k, res);
    // Track frozen / auto-carry state locally for core/bond.js mechanical enforcement & zero-noise journal
    if (res) {
      const targetOld = (res.body && res.body.oldPub) || res.oldPub || (incoming[0] && incoming[0].oldPub && lc(incoming[0].oldPub)) || "";
      if (targetOld && PUB_RE.test(targetOld)) {
        if (res.frozen) {
          s.frozenOwners.add(targetOld);
          s.autoCarry.delete(targetOld);
          await upsertReviewItem(k, targetOld, { kind: "lock_conflict", reason: "lock_conflict", candidates: res.candidates || [], at }).catch(() => {});
        } else if (res.ok) {
          s.frozenOwners.delete(targetOld);
          if (res.autoCarryBonds && res.eusPub) {
            s.autoCarry.set(targetOld, { newPub: lc(res.eusPub), claimHash: res.hash || "", reason: res.reason || "l1_l2_rotated", at });
            appendJournal(k, { at, owner: targetOld, needsPerson: false, reason: res.reason || "l1_l2_rotated", detail: { to: lc(res.eusPub), hash: res.hash || "" } }).catch(() => {});
          }
        }
      }
    }
    return res;
  }

  // ---- Local Journal & Zero-Noise Review Items (at most ONE per identity per friend) --------
  function isRipeBondWith(k, pub) {
    const Bond = B();
    if (!Bond || typeof Bond._state !== "function") return false;
    const bs = Bond._state(k);
    if (!bs || !bs.edges) return false;
    const edge = bs.edges.get(lc(pub));
    if (!edge || edge.faded || edge.moved) return false;
    const ripe = Number(Bond.RIPE) || DEFAULT_RIPE_DAYS;
    return ((edge.base ? (edge.base.n | 0) : 0) >= ripe);
  }

  function ownDeviceIdOf(k) {
    if (k && k.config && k.config.deviceId) return String(k.config.deviceId);
    if (L().Activity && typeof L().Activity.deviceId === "function") {
      try { const d = L().Activity.deviceId(); if (d) return String(d); } catch {}
    }
    return k && k.id ? k.id.pubHex.slice(0, 8) : "d0";
  }

  function ripeBondPeersOf(k) {
    const out = [];
    const Bond = B();
    if (!Bond || typeof Bond._state !== "function") return out;
    const bs = Bond._state(k);
    if (!bs || !bs.edges) return out;
    const ripe = Number(Bond.RIPE) || DEFAULT_RIPE_DAYS;
    for (const [pub, edge] of bs.edges.entries()) {
      if (!edge || edge.faded || edge.moved) continue;
      if (((edge.base ? (edge.base.n | 0) : 0) >= ripe)) out.push(lc(pub));
    }
    return out;
  }

  function localBondProofWith(k, ownerPub) {
    const Bond = B();
    if (!Bond || typeof Bond._state !== "function") return null;
    const bs = Bond._state(k);
    if (!bs || !bs.edges) return null;
    const edge = bs.edges.get(lc(ownerPub));
    if (!edge || edge.faded || edge.moved || !edge.genesis || !edge.base) return null;
    return { genesis: edge.genesis, base: edge.base };
  }

  function livePeersOf(k) {
    const out = [];
    if (!k || !k.p2p) return out;
    const seen = new Set();
    if (k.p2p.peers && typeof k.p2p.peers.values === "function") {
      for (const p of k.p2p.peers.values()) {
        if (!p || !p.authed || !p.pub) continue;
        const key = lc(p.pub) + ":" + String(p.sid || p.deviceId || "");
        if (!seen.has(key)) { seen.add(key); out.push(p); }
      }
    }
    if (k.p2p.byPub && typeof k.p2p.byPub.values === "function") {
      for (const p of k.p2p.byPub.values()) {
        if (!p || !p.authed || !p.pub) continue;
        const key = lc(p.pub) + ":" + String(p.sid || p.deviceId || "");
        if (!seen.has(key)) { seen.add(key); out.push(p); }
      }
    }
    return out;
  }

  async function saveDelivery(k) {
    const s = st(k);
    if (k.local && typeof k.local.set === "function") {
      const removals = {};
      for (const [l1, rm] of s.removals.entries()) removals[l1] = [...rm.values()];
      await k.local.set(LOCK_DELIVERY_KEY, {
        chosen: [...s.chosenRecipients],
        acked: [...s.ackedBy.values()],
        removals,
      }).catch(() => {});
    }
  }

  async function appendJournal(k, entry) {
    const s = st(k);
    const row = Object.assign({ at: nowMs(), needsPerson: false }, entry);
    if (row.id) {
      const idx = s.journal.findIndex((x) => x && x.id === row.id);
      if (idx >= 0) s.journal[idx] = row;
      else s.journal.push(row);
    } else {
      s.journal.push(row);
    }
    if (s.journal.length > JOURNAL_MAX) s.journal = s.journal.slice(-JOURNAL_MAX);
    if (k.local && typeof k.local.set === "function") {
      await k.local.set(LOCK_JOURNAL_KEY, s.journal).catch(() => {});
    }
    return row;
  }

  async function makeHeldAtt(k, ownerPub, pairHash, aged, at) {
    const att = {
      v: HELD_V,
      owner: lc(ownerPub),
      pairHash: normHash32(pairHash),
      holder: lc(k.id.pubHex),
      aged: !!aged,
      ts: Number(at) || nowMs(),
    };
    att.sig = U().hex(await k.id.sign(heldPayload(att)));
    return att;
  }

  async function buildPairingBundleFor(k, ownerPub, at) {
    const s = st(k);
    const l1 = lc(ownerPub);
    const pm = s.pairings.get(l1);
    const rm = s.removals.get(l1);
    if (!pm || !pm.size) return null;
    const pr = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf({}), {
      removals: rm ? [...rm.values()] : [],
    });
    const chain = pr.chain || [];
    const removals = pr.removals || [];
    if (!chain.length) return null;
    const latestSeq = pr.lastSeq || (pr.removed && pr.removal ? pr.removal.seq : (pr.active ? pr.active.seq : chain[chain.length - 1].seq));
    const latestHash = pr.lastHash || (pr.removed && pr.removal ? pr.removal.hash : (pr.active ? pr.active.hash : chain[chain.length - 1].hash));
    let heldAtt = null;
    let bondProof = null;
    if (l1 !== lc(k.id.pubHex) && isRipeBondWith(k, l1) && pr.exists && pr.rootHash) {
      bondProof = localBondProofWith(k, l1);
      heldAtt = await makeHeldAtt(k, l1, pr.rootHash, !!pr.localAged, at);
    }
    return {
      owner: l1,
      chain,
      removals,
      removal: pr.removed ? pr.removal : null,
      seq: latestSeq,
      hash: latestHash,
      heldAtt,
      bondProof,
    };
  }

  function peerKeyOf(peer) {
    const pub = lc(peer && peer.pub);
    const sid = String((peer && (peer.deviceId || peer.sid)) || "");
    return sid ? (pub + ":" + sid) : pub;
  }

  function isEligibleRecipient(k, peerPub) {
    const pub = lc(peerPub);
    const me = lc(k.id.pubHex);
    if (pub === me) return true; // own device
    if (st(k).chosenRecipients.has(pub)) return true; // explicitly chosen
    return isRipeBondWith(k, pub); // ripe bond
  }

  async function sendPairingToPeer(k, peer, ownerPub, opts) {
    if (!peer || !peer.authed || typeof peer.send !== "function") return false;
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    const l1 = lc(ownerPub || k.id.pubHex);
    const bundle = await buildPairingBundleFor(k, l1, at);
    if (!bundle) return false;
    const pk = peerKeyOf(peer);
    const prevAck = st(k).ackedBy.get(pk);
    if (!o.force && l1 === lc(k.id.pubHex) && prevAck && prevAck.seq >= bundle.seq && prevAck.hash === bundle.hash) {
      return false; // already acked at latest seq!
    }
    const frame = {
      t: "lock.pair",
      owner: bundle.owner,
      chain: bundle.chain,
      removals: bundle.removals && bundle.removals.length ? bundle.removals : undefined,
      removal: bundle.removal || undefined,
      heldAtt: bundle.heldAtt || undefined,
      bondProof: bundle.bondProof || undefined,
      via: l1 === lc(k.id.pubHex) ? "owner" : "peer",
      at,
    };
    try { peer.send(frame); return true; }
    catch { return false; }
  }

  /** Push my pairing chain / removal to all connected own devices, ripe bonds, and chosen people. */
  async function deliverPairingsToPeers(k, opts) {
    const o = obj(opts);
    const me = lc(k.id.pubHex);
    let sent = 0;
    for (const peer of livePeersOf(k)) {
      if (!isEligibleRecipient(k, peer.pub)) continue;
      if (await sendPairingToPeer(k, peer, me, o)) sent++;
    }
    return sent;
  }

  /** Ask connected peers for `ownerPub`'s pairing chain (proving our own ripe bond with `ownerPub`). */
  async function queryPeersForPairing(k, ownerPub, at) {
    const l1 = lc(ownerPub);
    const bondProof = l1 === lc(k.id.pubHex) ? null : localBondProofWith(k, l1);
    if (l1 !== lc(k.id.pubHex) && !bondProof) return 0; // only ripe friends or own devices ask
    let asked = 0;
    for (const peer of livePeersOf(k)) {
      if (typeof peer.send !== "function") continue;
      try { peer.send({ t: "lock.pair.req", owner: l1, bondProof: bondProof || undefined, at: at || nowMs() }); asked++; }
      catch {}
    }
    return asked;
  }

  /**
   * Retroactive mechanical correction (Fix #1):
   * When a friend who provisionally saw an L1-only rotation later receives a valid pairing for `ownerPub`,
   * re-evaluate `ownerPub`'s stored claims and immediately revert/refuse the L1-only claim (row b) with ZERO noise!
   */
  async function recheckOwnerClaims(k, ownerPub, at) {
    const l1 = lc(ownerPub);
    const s = st(k);
    const rk = "kin:" + l1;
    const b = s.byRoot.get(rk);
    if (!b || !b.claims.size) return null;
    const claims = [...b.claims.values()];
    // Temporarily clear any prior L1-only settled record if a pairing now exists, then re-resolve strictly!
    if (s.settled[rk]) {
      const prevClaim = b.claims.get(s.settled[rk].hash);
      if (prevClaim && !prevClaim.sigL2) {
        delete s.settled[rk];
        if (k.local && typeof k.local.set === "function") await k.local.set(SETTLED_LOCAL_KEY, s.settled).catch(() => {});
      }
    }
    const res = await verifyWallet(k, {
      claims,
      revocations: [...b.revocations.values()],
      objections: [...b.objections.values()],
      kinConfirmations: [...b.confirms.values()],
      at: at || nowMs(),
    }).catch(() => null);
    if (res && !res.ok && res.status === "refused_needs_l2") {
      await appendJournal(k, { at: at || nowMs(), owner: l1, needsPerson: false, reason: "l1_only_corrected", detail: { status: res.status } });
    }
    return res;
  }

  /** Handle live authenticated `lock.*` peer frames (pairing delivery, ack, ripe-to-ripe relay, live rotation). */
  async function onLockFrame(k, peer, h) {
    if (!peer || !peer.authed || !peer.pub || !h || typeof h.t !== "string") return;
    const s = st(k);
    if (s.signedOut) return;
    await s.ready;
    const fromPub = lc(peer.pub);
    const me = lc(k.id.pubHex);
    const at = h.at != null ? Number(h.at) : nowMs();

    if (h.t === "lock.pair") {
      const owner = lc(h.owner);
      if (!PUB_RE.test(owner)) return;
      // Strict privacy guard: accept ONLY from owner/own-device OR between two people who are BOTH ripe with owner!
      let allowed = (fromPub === owner);
      if (!allowed && isRipeBondWith(k, owner) && h.bondProof) {
        const proven = await verifyPreLossKin(owner, [h.bondProof], at);
        if (proven.has(fromPub)) allowed = true;
      }
      if (!allowed) return; // silently drop stranger/unripe injection!

      const chain = Array.isArray(h.chain) ? h.chain : [];
      const remArr = Array.isArray(h.removals) ? h.removals.slice() : [];
      if (h.removal && typeof h.removal === "object") remArr.push(h.removal);
      // Merge & sort pairings + removals by seq ASC; out-of-order pieces also promote via pending buffers!
      const items = [...chain, ...remArr]
        .filter((x) => x && typeof x === "object" && lc(x.l1) === owner)
        .sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
      let ingestedAny = false;
      for (const item of items) {
        try {
          const r = item.v === REMOVE_V
            ? await lockIngestPairing(k, { removal: item, at, _internal: true })
            : await lockIngestPairing(k, { pairing: item, at, _internal: true });
          if (r && r.ok && !r.pending) ingestedAny = true;
        } catch {}
      }
      const pmNow = s.pairings.get(owner);
      const rmNow = s.removals.get(owner);
      const prNow = pmNow && pmNow.size
        ? await resolvePairings([...pmNow.values()], s.pairSeenAt, at, ripeMsOf({}), { removals: rmNow ? [...rmNow.values()] : [] })
        : { lastSeq: 0, lastHash: "" };
      const latestSeq = prNow.lastSeq || 0;
      const latestHash = prNow.lastHash || "";
      // Verify and store optional ripe-holder age attestation (never trusting claimed `issued`!)
      if (h.heldAtt && typeof h.heldAtt === "object") {
        const va = await verifyHeldAtt(h.heldAtt);
        if (va && va.owner === owner && va.holder === fromPub) {
          let hm = s.heldAtts.get(va.pairHash);
          if (!hm) { hm = new Map(); s.heldAtts.set(va.pairHash, hm); }
          hm.set(va.holder, Object.assign({}, va, { sig: lc(h.heldAtt.sig) }));
          if (h.bondProof) {
            // Remember peer's signed ripe bond proof so verifyWallet can verify peerAged without external args
            if (!s.peerBonds) s.peerBonds = new Map();
            let bm = s.peerBonds.get(owner);
            if (!bm) { bm = new Map(); s.peerBonds.set(owner, bm); }
            bm.set(fromPub, h.bondProof);
          }
        }
      }
      if (ingestedAny && typeof peer.send === "function") {
        try { peer.send({ t: "lock.pair.ack", owner, seq: latestSeq, hash: latestHash, deviceId: ownDeviceIdOf(k), at }); } catch {}
        // Retroactively correct any earlier L1-only claim from a thief!
        await recheckOwnerClaims(k, owner, at);
      }
      return;
    }

    if (h.t === "lock.pair.ack") {
      const owner = lc(h.owner);
      if (owner !== me) return;
      const key = peerKeyOf(peer);
      s.ackedBy.set(key, {
        key, pub: fromPub, sid: String(peer.sid || ""), deviceId: str(h.deviceId || "", 40),
        seq: Number(h.seq) || 0, hash: normHash32(h.hash), at,
      });
      await saveDelivery(k);
      if (k.emit) k.emit("lock", { t: "pair_ack", pub: fromPub, seq: Number(h.seq) || 0, hash: normHash32(h.hash) });
      return;
    }

    if (h.t === "lock.pair.req") {
      const owner = lc(h.owner);
      if (!PUB_RE.test(owner)) return;
      if (owner === me) {
        if (isEligibleRecipient(k, fromPub)) await sendPairingToPeer(k, peer, me, { at, force: true });
        return;
      }
      // Common ripe friend relay: ONLY between two people who are BOTH ripe with `owner`!
      if (!isRipeBondWith(k, owner) || !h.bondProof) return;
      const proven = await verifyPreLossKin(owner, [h.bondProof], at);
      if (!proven.has(fromPub)) return; // stranger or unripe requester gets NOTHING!
      await sendPairingToPeer(k, peer, owner, { at, force: true });
      return;
    }

    if (h.t === "lock.dev.pub") {
      if (fromPub === me && h.deviceId && PUB_RE.test(lc(h.devPub))) {
        await recordDevicePub(k, String(h.deviceId), lc(h.devPub), at);
      }
      return;
    }

    if (h.t === "lock.handoff") {
      if (!h.envelope || typeof h.envelope !== "object") return;
      try { await applyDeviceHandoff(k, h.envelope, at); } catch {}
      return;
    }

    if (h.t === "lock.rot") {
      const claim = h.claim;
      if (!claim || typeof claim !== "object") return;
      // Own device receiving a rotation from another own device!
      if (lc(claim.oldPub) === me) {
        await lockApplyOwnRotation(k, { claim, pairings: h.pairings, removals: h.removals, at, _internal: true }).catch(() => {});
        return;
      }
      // Friend receiving a rotation claim for `claim.oldPub`
      const v = await verifySingleClaim(claim, { at });
      if (!v.ok || v.mode !== "kin") return;
      const oldPub = v.body.oldPub;
      const rk = "kin:" + lc(claim.rootPub || oldPub);
      const b = bucketOf(s, rk);
      b.claims.set(v.hash, claim);
      await noteSeen(k, [v.hash], at);

      // Ingest any attached pairings & removals in order
      const attach = [
        ...(Array.isArray(h.pairings) ? h.pairings : []),
        ...(Array.isArray(h.removals) ? h.removals : []),
      ].filter((x) => x && lc(x.l1) === oldPub).sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
      for (const rec of attach) {
        const arg = rec.v === REMOVE_V ? { removal: rec, at, _internal: true } : { pairing: rec, at, _internal: true };
        await lockIngestPairing(k, arg).catch(() => {});
      }
      // Safe mechanical answer when L1-only arrives while pairing may still be on its way:
      // Query connected common ripe friends immediately before trusting L1-only!
      const pm = s.pairings.get(oldPub);
      if (v.cosigned && !v.l2Signed && (!pm || !pm.size)) {
        await queryPeersForPairing(k, oldPub, at);
      }
      await recheckOwnerClaims(k, oldPub, at);
    }
  }

  async function saveItems(k) {
    const s = st(k);
    if (k.local && typeof k.local.set === "function") {
      await k.local.set(LOCK_ITEMS_KEY, [...s.items.values()]).catch(() => {});
    }
  }

  async function savePairings(k) {
    const s = st(k);
    if (k.local && typeof k.local.set === "function") {
      const out = {};
      for (const [l1, pm] of s.pairings.entries()) out[l1] = [...pm.values()];
      await k.local.set(LOCK_PAIRS_KEY, out).catch(() => {});
      await k.local.set(PAIR_SEEN_KEY, s.pairSeenAt).catch(() => {});
    }
  }

  function pruneExpiredItems(k, at) {
    const s = st(k);
    const t = Number(at) || nowMs();
    let changed = false;
    for (const [owner, it] of s.items.entries()) {
      if (it.exp && t >= it.exp) { s.items.delete(owner); changed = true; }
    }
    return changed;
  }

  /**
   * Create or update IN PLACE at most ONE review item per identity (`owner`) on a ripe friend.
   * Only rows (d) l2_reset, (e) l1_lost, and (f) lock_conflict may create an item.
   */
  async function upsertReviewItem(k, ownerPub, spec) {
    const owner = lc(ownerPub);
    if (!PUB_RE.test(owner) || owner === lc(k.id.pubHex)) return { created: false, why: "not_peer" };
    if (!isRipeBondWith(k, owner)) return { created: false, why: "not_ripe_bond" };
    const t = Number(spec.at) || nowMs();
    pruneExpiredItems(k, t);
    const s = st(k);
    const prev = s.items.get(owner);
    const item = {
      id: "lock:" + owner.slice(0, 16),
      owner,
      kind: str(spec.kind || spec.reason || "l1_lost", 32),
      needsPerson: true,
      reason: str(spec.reason || spec.kind || "l1_lost", 32),
      candidates: Array.isArray(spec.candidates) ? spec.candidates.slice(0, 4) : (prev ? prev.candidates : []),
      resetHash: spec.resetHash || (prev ? prev.resetHash : ""),
      updatedAt: t,
      exp: t + ITEM_TTL_MS,
    };
    s.items.set(owner, item);
    await saveItems(k);
    if (k.emit) k.emit("lock", { t: "item", item });
    return { created: !prev, updated: !!prev, item };
  }

  // ---- Mechanical bridge for core/bond.js (auto-carry on row a, freeze on row f) ------------
  function isIdentityFrozen(k, pub) {
    if (!k || !pub) return false;
    return st(k).frozenOwners.has(lc(pub));
  }

  async function verifyLockCarry(k, oldPubIn, newPubIn, lockClaim, lockPairings, atIn) {
    const oldPub = lc(oldPubIn);
    const newPub = lc(newPubIn);
    const s = st(k);
    if (s.frozenOwners.has(oldPub)) {
      return { ok: false, auto: false, frozen: true, why: "Bond frozen due to conflicting L1+L2 claims" };
    }
    const cached = s.autoCarry.get(oldPub);
    if (cached && cached.newPub === newPub) {
      return { ok: true, auto: true, frozen: false, reason: cached.reason || "l1_l2_rotated" };
    }
    if (!lockClaim || typeof lockClaim !== "object") {
      return { ok: false, auto: false, frozen: false };
    }
    const at = atIn != null ? Number(atIn) : nowMs();
    const res = await verifyWallet(k, {
      claims: [lockClaim],
      pairings: Array.isArray(lockPairings) ? lockPairings : undefined,
      at,
    }).catch(() => null);
    if (!res) return { ok: false, auto: false, frozen: false };
    if (res.frozen) return { ok: false, auto: false, frozen: true, why: "Bond frozen due to conflicting L1+L2 claims" };
    if (res.ok && res.autoCarryBonds && lc(res.eusPub) === newPub) {
      return { ok: true, auto: true, frozen: false, reason: res.reason || "l1_l2_rotated" };
    }
    return { ok: false, auto: false, frozen: false, status: res.status || "", why: res.why || "" };
  }

  async function promotePendingLockRecords(k, l1, at) {
    const s = st(k);
    let pm = s.pairings.get(l1);
    if (!pm) { pm = new Map(); s.pairings.set(l1, pm); }
    let rm = s.removals.get(l1);
    if (!rm) { rm = new Map(); s.removals.set(l1, rm); }
    const pendP = s.pendingPairings.get(l1);
    const pendR = s.pendingRemovals.get(l1);
    let promotedPairs = false;
    let promotedRems = false;
    let progressed = true;
    while (progressed) {
      progressed = false;
      if (pendR && pendR.size) {
        for (const [rh, rem] of [...pendR.entries()]) {
          const prevPair = pm.get(normHash32(rem.prev));
          if (!prevPair) continue;
          const vr = await verifyRemoval(rem, prevPair);
          pendR.delete(rh);
          if (vr.ok && !rm.has(vr.hash)) {
            rm.set(vr.hash, vr.removal);
            promotedRems = true;
            progressed = true;
          }
        }
      }
      if (pendP && pendP.size) {
        for (const [ph, pair] of [...pendP.entries()]) {
          const prevH = normHash32(pair.prev);
          const prevNode = pm.get(prevH) || rm.get(prevH) || null;
          if (!prevNode) continue;
          const vp = await verifyPairing(pair, prevNode);
          pendP.delete(ph);
          if (vp.ok && !pm.has(vp.hash)) {
            pm.set(vp.hash, vp.pairing);
            if (!s.pairSeenAt[vp.hash]) s.pairSeenAt[vp.hash] = at;
            promotedPairs = true;
            progressed = true;
          }
        }
      }
    }
    return { promotedPairs, promotedRems };
  }

  // ---- Host-only lock.* Service Operations (L1+L2 pairing, change, rotate, reset, reseal) ---
  async function lockIngestPairing(k, p) {
    if (!(p && p._internal)) assertHostOnly(p, "lock.ingestPairing");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);

    // Unified ingestion for signed removal records (in-order or out-of-order!)
    const remIn = o.removal || (o.pairing && o.pairing.v === REMOVE_V ? o.pairing : (o.v === REMOVE_V ? o : null));
    if (remIn && typeof remIn === "object") {
      const l1 = lc(remIn.l1);
      if (!PUB_RE.test(l1)) throw mkLockErr("bad_removal", "removal missing valid l1");
      let pm = s.pairings.get(l1);
      if (!pm) { pm = new Map(); s.pairings.set(l1, pm); }
      let rm = s.removals.get(l1);
      if (!rm) { rm = new Map(); s.removals.set(l1, rm); }
      const prevPair = pm.get(normHash32(remIn.prev)) || null;
      const vr = await verifyRemoval(remIn, prevPair);
      if (!vr.ok) {
        if (vr.needsPrev && vr.selfAuthed) {
          let pendR = s.pendingRemovals.get(l1);
          if (!pendR) { pendR = new Map(); s.pendingRemovals.set(l1, pendR); }
          if (pendR.size >= 32) pendR.delete(pendR.keys().next().value);
          pendR.set(vr.hash, vr.removal);
          return { ok: true, pending: true, removal: vr.removal, frozen: false };
        }
        throw mkLockErr("bad_removal", vr.why || "invalid removal");
      }
      rm.set(vr.hash, vr.removal);
      const promo = await promotePendingLockRecords(k, l1, at);
      await saveDelivery(k);
      if (promo.promotedPairs) await savePairings(k);
      const resolved = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: [...rm.values()] });
      if (resolved.frozen) {
        s.frozenOwners.add(l1);
        await upsertReviewItem(k, l1, { kind: "lock_conflict", reason: "lock_conflict", at }).catch(() => {});
      }
      await appendJournal(k, { at, owner: l1, needsPerson: false, reason: "l2_removed", detail: { seq: vr.core.seq, hash: vr.hash } });
      return { ok: true, removal: vr.removal, aged: resolved.aged, frozen: resolved.frozen };
    }

    const pair = o.pairing || o;
    const l1 = lc(pair && pair.l1);
    if (!PUB_RE.test(l1)) throw mkLockErr("bad_pairing", "pairing missing valid l1");
    let pm = s.pairings.get(l1);
    if (!pm) { pm = new Map(); s.pairings.set(l1, pm); }
    let rm = s.removals.get(l1);
    if (!rm) { rm = new Map(); s.removals.set(l1, rm); }

    const prevH = normHash32(pair.prev);
    const prevNode = pair.seq > 1 ? (pm.get(prevH) || rm.get(prevH) || null) : null;
    const ver = await verifyPairing(pair, prevNode);
    if (!ver.ok) {
      if (ver.needsPrev && ver.selfAuthed) {
        let pendP = s.pendingPairings.get(l1);
        if (!pendP) { pendP = new Map(); s.pendingPairings.set(l1, pendP); }
        if (pendP.size >= 32) pendP.delete(pendP.keys().next().value);
        pendP.set(ver.hash, ver.pairing);
        return { ok: true, pending: true, pairing: ver.pairing, frozen: false };
      }
      throw mkLockErr("bad_pairing", ver.why || "invalid pairing");
    }

    const isFirst = !pm.size && ver.core.seq === 1;
    pm.set(ver.hash, ver.pairing);
    if (!s.pairSeenAt[ver.hash]) s.pairSeenAt[ver.hash] = at;
    const promo = await promotePendingLockRecords(k, l1, at);
    await savePairings(k);
    if (promo.promotedRems) await saveDelivery(k);

    const resolved = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: [...rm.values()] });
    if (resolved.frozen) {
      s.frozenOwners.add(l1);
      await upsertReviewItem(k, l1, { kind: "lock_conflict", reason: "lock_conflict", at }).catch(() => {});
    }
    if (isFirst && l1 === lc(k.id.pubHex)) {
      if (k.emit) k.emit("lock", { t: "first_pair", l1, seq: 1, hash: ver.hash, needsPerson: false, reason: "first_l2_set" });
    }
    await appendJournal(k, { at, owner: l1, needsPerson: false, reason: isFirst ? "first_l2_set" : "l2_changed", detail: { seq: ver.core.seq, hash: ver.hash } });
    return { ok: true, pairing: ver.pairing, aged: resolved.aged, frozen: resolved.frozen, firstSeen: s.pairSeenAt[ver.hash] };
  }

  async function lockSet(k, p) {
    assertHostOnly(p, "lock.set");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const existing = s.pairings.get(l1);
    const curRem = s.removals.get(l1);
    let nextSeq = 1;
    let nextPrev = ZERO32;
    if (existing && existing.size) {
      const pr = await resolvePairings([...existing.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: curRem ? [...curRem.values()] : [] });
      if (pr.exists) throw mkLockErr("already_set", "L2 already exists; use lock.change with your current L2");
      if (pr.removed && pr.removal) {
        // Continue the SAME chain after a valid removal: seq = removal.seq + 1, prev = removal.hash!
        nextSeq = pr.removal.seq + 1;
        nextPrev = pr.removal.hash;
      }
    }
    if (Array.isArray(o.recipients)) {
      for (const r of o.recipients) if (PUB_RE.test(lc(r)) && lc(r) !== l1) s.chosenRecipients.add(lc(r));
      await saveDelivery(k);
    }
    const l2 = await deriveL2(o.factor, l1, { checkStrength: true, onStep: o.onStep, useRealScrypt: o.useRealScrypt });
    try {
      const core = pairCoreOf({
        l1, l2: l2.pubHex, l2Kind: l2.kind, seq: nextSeq, prev: nextPrev,
        issued: o.issued != null ? Math.floor(Number(o.issued)) : at,
        nonce: o.nonce || randNonce(),
      });
      const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
      const msg = pairPayload(core);
      const txt = formatPairingStatement(core);
      const sigL1 = U().hex(await k.id.sign(msg));
      const sigL2 = await l2.signStatement(txt, msg);
      const pairing = Object.assign({}, core, { hash, sigL1, sigL2 });
      await lockIngestPairing(k, { pairing, at });
      const delivered = await deliverPairingsToPeers(k, { at });
      return { ok: true, pairing, firstSeen: s.pairSeenAt[hash], ripeAt: s.pairSeenAt[hash] + ripeMsOf(o), delivered };
    } finally {
      l2.wipe();
    }
  }

  async function lockChange(k, p) {
    assertHostOnly(p, "lock.change");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const pm = s.pairings.get(l1);
    const rm = s.removals.get(l1);
    let prevPair = o.prevPairing || null;
    if (!prevPair && pm && pm.size) {
      const res = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: rm ? [...rm.values()] : [] });
      prevPair = res.active;
    }
    if (!prevPair) throw mkLockErr("no_l2", "No L2 pairing exists; use lock.set first");
    if (!o.currentFactor) {
      if (k.emit) k.emit("lock", { t: "l1_only_blocked", l1, action: "change", needsPerson: false, reason: "l1_only_blocked" });
      await appendJournal(k, { at, owner: l1, needsPerson: false, reason: "l1_only_blocked", detail: { action: "change" } });
      throw mkLockErr("needs_l2", "Changing L2 requires current L2 signature (row b)");
    }
    const curL2 = await deriveL2(o.currentFactor, l1, { onStep: o.onStep, useRealScrypt: o.useRealScrypt });
    let newL2 = null;
    try {
      if (!ctEqual(curL2.pubHex, prevPair.l2)) {
        if (k.emit) k.emit("lock", { t: "l1_only_blocked", l1, action: "change", needsPerson: false, reason: "l1_only_blocked" });
        throw mkLockErr("wrong_l2", "Current L2 does not match active pairing");
      }
      newL2 = await deriveL2(o.newFactor, l1, { checkStrength: true, onStep: o.onStep, useRealScrypt: o.useRealScrypt });
      const core = pairCoreOf({
        l1, l2: newL2.pubHex, l2Kind: newL2.kind, seq: prevPair.seq + 1, prev: prevPair.hash,
        issued: o.issued != null ? Math.floor(Number(o.issued)) : at,
        nonce: o.nonce || randNonce(),
      });
      const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
      const msg = pairPayload(core);
      const txt = formatPairingStatement(core);
      const sigL1 = U().hex(await k.id.sign(msg));
      const sigL2 = await newL2.signStatement(txt, msg);
      const sigPrevL2 = await curL2.signStatement(txt, msg);
      const pairing = Object.assign({}, core, { hash, sigL1, sigL2, sigPrevL2 });
      await lockIngestPairing(k, { pairing, at });
      const delivered = await deliverPairingsToPeers(k, { at });
      return { ok: true, pairing, delivered };
    } finally {
      curL2.wipe();
      if (newL2) newL2.wipe();
    }
  }

  async function lockRemove(k, p) {
    assertHostOnly(p, "lock.remove");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const pm = s.pairings.get(l1);
    const rm = s.removals.get(l1);
    if (!pm || !pm.size) return { ok: true, removed: false };
    const res = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: rm ? [...rm.values()] : [] });
    if (!res.exists || !res.active) return { ok: true, removed: false };
    if (!o.currentFactor) {
      if (k.emit) k.emit("lock", { t: "l1_only_blocked", l1, action: "remove", needsPerson: false, reason: "l1_only_blocked" });
      await appendJournal(k, { at, owner: l1, needsPerson: false, reason: "l1_only_blocked", detail: { action: "remove" } });
      throw mkLockErr("needs_l2", "Removing L2 requires current L2 signature (row b)");
    }
    const curL2 = await deriveL2(o.currentFactor, l1, { onStep: o.onStep, useRealScrypt: o.useRealScrypt });
    try {
      if (!ctEqual(curL2.pubHex, res.active.l2)) {
        if (k.emit) k.emit("lock", { t: "l1_only_blocked", l1, action: "remove", needsPerson: false, reason: "l1_only_blocked" });
        throw mkLockErr("wrong_l2", "Current L2 does not match active pairing");
      }
      const core = removeCoreOf({ l1, prev: res.active.hash, seq: res.active.seq + 1, issued: at, nonce: o.nonce || randNonce() });
      const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
      const msg = removePayload(core);
      const txt = formatRemoveStatement(core);
      const sigL1 = U().hex(await k.id.sign(msg));
      const sigPrevL2 = await curL2.signStatement(txt, msg);
      const removal = Object.assign({}, core, { hash, sigL1, sigPrevL2 });
      let remMap = s.removals.get(l1);
      if (!remMap) { remMap = new Map(); s.removals.set(l1, remMap); }
      remMap.set(hash, removal);
      await saveDelivery(k);
      await appendJournal(k, { at, owner: l1, needsPerson: false, reason: "l2_removed", detail: { seq: core.seq, hash } });
      const delivered = await deliverPairingsToPeers(k, { at });
      return { ok: true, removed: true, removal, delivered };
    } finally {
      curL2.wipe();
    }
  }

  async function lockRotate(k, p) {
    assertHostOnly(p, "lock.rotate");
    const o = obj(p);
    const oldPub = lc(o.oldPub || (o.oldId && o.oldId.pubHex));
    if (!PUB_RE.test(oldPub)) throw mkLockErr("bad_old", "lock.rotate requires 64-hex oldPub");
    if (!o.oldId && !o.sigOld) throw mkLockErr("needs_l1", "lock.rotate requires L1 signature (oldId or sigOld)");
    const pairing = o.pairing;
    if (!pairing || lc(pairing.l1) !== oldPub || !normHash32(pairing.hash)) {
      throw mkLockErr("bad_pairing", "lock.rotate requires the active L1+L2 pairing");
    }
    // Explicit own-device allowlist: ONLY devices the owner ticks at this moment come along; default: none!
    const carryDevices = Array.isArray(o.carryDevices) ? [...new Set(o.carryDevices.map(String).filter(Boolean))].sort() : [];
    const l2 = await deriveL2(o.factor, oldPub, { onStep: o.onStep, useRealScrypt: o.useRealScrypt });
    try {
      if (!ctEqual(l2.pubHex, pairing.l2)) throw mkLockErr("wrong_l2", "Second factor does not match active L2 pairing");
      const prevHash = normHash32(o.prev) || await kinRootPrev(oldPub);
      const seq = o.seq != null ? Math.floor(Number(o.seq)) : 1;
      const req = await makeRequest(k, Object.assign({}, o, {
        mode: "kin", purpose: "rotate", oldPub, rootPub: lc(o.rootPub || oldPub), prev: prevHash, seq,
      }));
      const readable = formatL2RotationStatement(req.body, req.hash, pairing.hash, pairing.seq, carryDevices);
      const raw = l2SigBytes(req.hash, pairing.hash, carryDevices);
      const sigL2 = await l2.signStatement(readable, raw);
      const out = await completeRequest(k, {
        request: req,
        oldId: o.oldId,
        sigOld: o.sigOld,
        rootPub: lc(o.rootPub || oldPub),
        sigL2,
        l2Pub: l2.pubHex,
        pairHash: pairing.hash,
        pairSeq: pairing.seq,
        carryDevices,
        notifyBonds: o.notifyBonds,
      });
      // If oldKernel is attached (rotating from a signed-in own device), automatically kick off resumable low-priority re-seal!
      if (o.oldKernel && o.autoReseal !== false) {
        startBackgroundReseal(o.oldKernel, k, { paths: o.resealPaths }).catch(() => {});
        // Notify other connected own devices & friends over live peer frames!
        const at = o.at != null ? Number(o.at) : nowMs();
        const pm = st(o.oldKernel).pairings.get(oldPub);
        const rm = st(o.oldKernel).removals.get(oldPub);
        const pairList = pm ? [...pm.values()] : [pairing];
        const remList = rm ? [...rm.values()] : [];
        for (const peer of livePeersOf(o.oldKernel)) {
          if (typeof peer.send === "function") {
            try { peer.send({ t: "lock.rot", claim: out.claim, pairings: pairList, removals: remList.length ? remList : undefined, at }); } catch {}
          }
        }
      }
      return out;
    } finally {
      l2.wipe();
    }
  }

  async function lockRequestReset(k, p) {
    assertHostOnly(p, "lock.requestReset");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const pm = s.pairings.get(l1);
    const rm = s.removals.get(l1);
    let pairHash = normHash32(o.pairHash);
    if (!pairHash && pm && pm.size) {
      const pr = await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: rm ? [...rm.values()] : [] });
      if (pr.active) pairHash = pr.active.hash;
    }
    if (!pairHash) throw mkLockErr("no_l2", "No L2 pairing to reset");
    const core = resetCoreOf({ l1, pairHash, issued: at, nonce: o.nonce || randNonce() });
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    const sigL1 = U().hex(await k.id.sign(resetPayload(core)));
    const reset = Object.assign({}, core, { hash, sigL1 });
    await noteSeen(k, [hash], at);
    return { ok: true, reset };
  }

  async function lockReceiveReset(k, p) {
    assertHostOnly(p, "lock.receiveReset");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const vr = await verifyResetRequest(o.reset || o);
    if (!vr) throw mkLockErr("bad_reset", "Invalid L2 reset request");
    await noteSeen(k, [vr.hash], at);
    const itemRes = await upsertReviewItem(k, vr.l1, { kind: "l2_reset", reason: "l2_reset", resetHash: vr.hash, at });
    return Object.assign({ ok: true, resetHash: vr.hash }, itemRes);
  }

  async function lockConfirmReset(k, p) {
    assertHostOnly(p, "lock.confirmReset");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const vr = await verifyResetRequest(o.reset);
    if (!vr) throw mkLockErr("bad_reset", "Invalid L2 reset request");
    const att = { v: RESET_CONFIRM_V, resetHash: vr.hash, kinPub: lc(k.id.pubHex), l1: vr.l1, ts: at };
    att.sig = U().hex(await k.id.sign(resetConfirmPayload(att)));
    return { ok: true, confirmation: att };
  }

  async function lockObjectReset(k, p) {
    assertHostOnly(p, "lock.objectReset");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const vr = await verifyResetRequest(o.reset);
    if (!vr) throw mkLockErr("bad_reset", "Invalid L2 reset request");
    const l1 = lc(k.id.pubHex);
    if (vr.l1 !== l1) throw mkLockErr("wrong_owner", "Only the owner L1+L2 can object to this L2 reset");
    const pairing = o.pairing;
    if (!pairing || lc(pairing.l1) !== l1) throw mkLockErr("bad_pairing", "Active pairing required to object");
    const l2 = await deriveL2(o.factor, l1, { onStep: o.onStep, useRealScrypt: o.useRealScrypt });
    try {
      if (!ctEqual(l2.pubHex, pairing.l2)) throw mkLockErr("wrong_l2", "L2 does not match active pairing");
      const ob = { v: RESET_OBJECT_V, resetHash: vr.hash, l1, l2: l2.pubHex, pairHash: pairing.hash, ts: at };
      const msg = resetObjectPayload(ob);
      const txt = formatResetObjectStatement(ob);
      ob.sigL1 = U().hex(await k.id.sign(msg));
      ob.sigL2 = await l2.signStatement(txt, msg);
      return { ok: true, objection: ob };
    } finally {
      l2.wipe();
    }
  }

  async function lockVerifyReset(k, p) {
    assertHostOnly(p, "lock.verifyReset");
    const o = obj(p);
    const s = st(k);
    const vr = await verifyResetRequest(o.reset);
    if (vr) await noteSeen(k, [vr.hash], o.seenNow != null ? o.seenNow : nowMs());
    const pList = [];
    if (o.pairing) pList.push(o.pairing);
    if (Array.isArray(o.pairings)) pList.push(...o.pairings);
    if (vr && s.pairings.has(vr.l1)) for (const pr of s.pairings.get(vr.l1).values()) pList.push(pr);
    return resolveReset(o.reset, Object.assign({}, o, {
      pairings: pList,
      pairSeenAt: Object.assign({}, s.pairSeenAt, obj(o.pairSeenAt)),
      seenAt: Object.assign({}, s.seenAt, obj(o.seenAt)),
    }));
  }

  async function lockReceiveRecovery(k, p) {
    assertHostOnly(p, "lock.receiveRecovery");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const claim = o.claim || o;
    const v = await verifySingleClaim(claim, o);
    if (!v.ok || v.mode !== "kin") throw mkLockErr("bad_claim", v.why || "invalid kin recovery claim");
    await noteSeen(k, [v.hash], at);
    // Only rows (e) l1_lost or (f) lock_conflict create a review item, and ONLY for ripe bonds!
    const oldPub = v.body.oldPub;
    const s = st(k);
    const prev = s.items.get(oldPub);
    const cands = prev && Array.isArray(prev.candidates) ? prev.candidates.filter((c) => c && c.hash !== v.hash) : [];
    cands.unshift(claim);
    const reason = s.frozenOwners.has(oldPub) ? "lock_conflict" : "l1_lost";
    const itemRes = await upsertReviewItem(k, oldPub, { kind: reason, reason, candidates: cands, at });
    return Object.assign({ ok: true, hash: v.hash }, itemRes);
  }

  async function lockItems(k, p) {
    assertHostOnly(p, "lock.items");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    if (pruneExpiredItems(k, at)) await saveItems(k);
    return { items: [...st(k).items.values()] };
  }

  async function lockJournal(k, p) {
    assertHostOnly(p, "lock.journal");
    return { entries: st(k).journal.slice() };
  }

  async function lockShareWith(k, p) {
    assertHostOnly(p, "lock.shareWith");
    const o = obj(p);
    const s = st(k);
    const me = lc(k.id.pubHex);
    const list = Array.isArray(o.pubs) ? o.pubs : (o.pub ? [o.pub] : []);
    for (const raw of list) {
      const pub = lc(raw);
      if (PUB_RE.test(pub) && pub !== me) s.chosenRecipients.add(pub);
    }
    await saveDelivery(k);
    const delivered = await deliverPairingsToPeers(k, { at: o.at });
    return { ok: true, chosen: [...s.chosenRecipients], delivered };
  }

  /**
   * Own device receiving a rotation from another own device (Fix #3):
   * - If THIS deviceId is NOT in `claim.carryDevices` (default: unticked, e.g. stolen phone) -> SIGN OUT & CUT OFF immediately!
   * - If THIS deviceId IS in `claim.carryDevices` AND still signed in AND BOTH L1+aged L2 verify -> follow automatically!
   * - Otherwise (single-sig row c, or signed out) -> ask once (`needsConfirmOnce: true`)!
   */
  async function lockApplyOwnRotation(k, p) {
    if (!(p && p._internal)) assertHostOnly(p, "lock.applyOwnRotation");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const me = lc(k.id.pubHex);
    const claim = o.claim;
    if (!claim || typeof claim !== "object" || lc(claim.oldPub) !== me) {
      throw mkLockErr("bad_claim", "rotation does not target this device's identity");
    }
    const ver = await verifyWallet(k, { claims: [claim], pairings: o.pairings, removals: o.removals, at });
    if (!ver || !ver.ok) {
      return { ok: false, action: "ignored", status: ver ? ver.status : "invalid", why: ver ? ver.why : "invalid rotation" };
    }
    const devId = ownDeviceIdOf(k);
    const allowedDevs = Array.isArray(claim.carryDevices) ? claim.carryDevices.map(String) : [];
    const isTicked = allowedDevs.includes(devId);
    const bothSigs = ver.resolvedBy === "l1-l2" && !!ver.autoCarryBonds;

    if (!isTicked) {
      // Unticked own device (e.g. stolen still-signed-in phone): CUT OFF immediately!
      s.signedOut = true;
      s.cutOffBy = claim.hash || "";
      const oldSfx = me.slice(0, 16);
      try { L().Identity.wipe(k.id); } catch {}
      try { if (L().Vault && typeof L().Vault.clear === "function") await L().Vault.clear(oldSfx).catch(() => {}); } catch {}
      try {
        if (typeof localStorage !== "undefined") {
          if (localStorage.getItem("eus-auto") === oldSfx) localStorage.removeItem("eus-auto");
          localStorage.removeItem("eus-auto-k:" + oldSfx);
          const roster = JSON.parse(localStorage.getItem("lt-local-ids") || "[]");
          if (Array.isArray(roster)) localStorage.setItem("lt-local-ids", JSON.stringify(roster.filter((r) => r && r.suffix !== oldSfx)));
        }
      } catch {}
      if (k.p2p && k.p2p.byPub) {
        for (const peer of livePeersOf(k)) {
          try { if (typeof peer.close === "function") peer.close(); } catch {}
        }
      }
      await appendJournal(k, { at, owner: me, needsPerson: false, reason: "device_cutoff", detail: { deviceId: devId, to: lc(claim.eusPub), hash: claim.hash } });
      if (k.emit) k.emit("lock", { t: "device_cutoff", deviceId: devId, oldPub: me, newPub: lc(claim.eusPub), signedOut: true, needsPerson: false, reason: "device_cutoff" });
      return { ok: true, action: "cutoff", signedOut: true, deviceId: devId, newPub: lc(claim.eusPub) };
    }

    if (bothSigs && !s.signedOut) {
      // Ticked device + still signed in + BOTH signatures valid -> follow without typing 3 answers again!
      s.carriedTo = lc(claim.eusPub);
      await appendJournal(k, { at, owner: me, needsPerson: false, reason: "device_carried", detail: { deviceId: devId, to: lc(claim.eusPub), hash: claim.hash } });
      if (k.emit) k.emit("lock", { t: "device_carried", deviceId: devId, oldPub: me, newPub: lc(claim.eusPub), needsPrompt: false, needsPerson: false, reason: "device_carried" });
      if (o.to && o.autoReseal !== false) startBackgroundReseal(k, o.to, { paths: o.resealPaths }).catch(() => {});
      return { ok: true, action: "carried", needsPrompt: false, deviceId: devId, newPub: lc(claim.eusPub) };
    }

    // Single signature (or signed out) -> ask once!
    if (k.emit) k.emit("lock", { t: "device_confirm", deviceId: devId, oldPub: me, newPub: lc(claim.eusPub), needsConfirmOnce: true });
    return { ok: true, action: "ask_once", needsConfirmOnce: true, deviceId: devId, newPub: lc(claim.eusPub) };
  }

  async function lockSyncPeers(k, p) {
    assertHostOnly(p, "lock.syncPeers");
    const o = obj(p);
    const delivered = await deliverPairingsToPeers(k, { at: o.at, force: !!o.force });
    return { ok: true, delivered };
  }

  async function lockStatus(k, p) {
    assertHostOnly(p, "lock.status");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const pm = s.pairings.get(l1);
    const rm = s.removals.get(l1);
    const pr = pm && pm.size ? await resolvePairings([...pm.values()], s.pairSeenAt, at, ripeMsOf(o), { removals: rm ? [...rm.values()] : [] }) : { exists: false };

    // Truthful delivery count: how many of how many eligible peers/devices hold the latest pairing!
    const expectedPubs = new Set([...ripeBondPeersOf(k), ...s.chosenRecipients]);
    for (const peer of livePeersOf(k)) {
      if (lc(peer.pub) === l1) expectedPubs.add(peerKeyOf(peer));
    }
    const wantSeq = pr.lastSeq || (pr.removed && pr.removal ? pr.removal.seq : (pr.active ? pr.active.seq : 0));
    const wantHash = pr.lastHash || (pr.removed && pr.removal ? pr.removal.hash : (pr.active ? pr.active.hash : ""));
    const ackedPeers = [];
    const pendingPeers = [];
    for (const target of expectedPubs) {
      let hit = false;
      for (const a of s.ackedBy.values()) {
        if ((a.pub === target || a.key === target) && a.seq >= wantSeq && wantSeq > 0 && (!wantHash || a.hash === wantHash)) { hit = true; break; }
      }
      if (hit) ackedPeers.push(target);
      else pendingPeers.push(target);
    }

    const devKey = await ensureDevKey(k);
    return {
      l1,
      deviceId: ownDeviceIdOf(k),
      devPub: devKey.pubHex,
      signedOut: !!s.signedOut,
      carriedTo: s.carriedTo || "",
      hasL2: !!pr.exists,
      removed: !!pr.removed,
      seq: wantSeq,
      l2Kind: pr.active ? pr.active.l2Kind : "",
      aged: !!pr.aged,
      frozen: !!pr.frozen || s.frozenOwners.has(l1),
      ripeAt: pr.exists ? pr.rootFirstSeen + ripeMsOf(o) : 0,
      delivery: { acked: ackedPeers.length, total: expectedPubs.size, ackedPeers, pending: pendingPeers },
      reseal: s.resealState ? Object.assign({}, s.resealState) : null,
      pendingItems: (await lockItems(k, { at })).items.length,
    };
  }

  /**
   * Automatic, resumable, low-priority background re-seal (Fix #3):
   * - Runs in tiny low-priority chunks yielding between batches;
   * - Persists checkpoint in `k.local` (`LOCK_RESEAL_KEY`) so interrupted work resumes cleanly;
   * - Visible in the local journal as ONE single line updated in place with progress (`done/total/pct`), NEVER sent to ConSense!
   */
  async function startBackgroundReseal(k, targetK, opts) {
    const o = obj(opts);
    const s = st(k);
    const S = L().Seal;
    if (!S) throw mkLockErr("no_seal", "core/seal.js unavailable");
    if (!targetK || !targetK.id || !targetK.blobs || !targetK.ledger || !targetK.db) {
      throw mkLockErr("bad_target", "lock.reseal requires target new-key kernel { to }");
    }
    const toPub = lc(targetK.id.pubHex);
    const me = lc(k.id.pubHex);
    const journalId = "reseal:" + toPub.slice(0, 12);

    let cp = (o.resume && s.resealState && s.resealState.toPub === toPub) ? Object.assign({}, s.resealState) : null;
    if (!cp) {
      const rawPaths = Array.isArray(o.paths) ? o.paths.map(toSegs) : [];
      if (!rawPaths.length && k.ledger && typeof k.ledger.each === "function") {
        for (const root of [k.trust.activityHome(), k.trust.profileHome()]) {
          await k.ledger.each(root, (c) => { if (c && c.path && c.hash) rawPaths.push(c.path.split("\n").filter(Boolean)); });
        }
      }
      // Deduplicate paths
      const uniq = [];
      const seenP = new Set();
      for (const segs of rawPaths) {
        const key = segs.join("\n");
        if (!key || seenP.has(key)) continue;
        seenP.add(key);
        uniq.push(segs);
      }
      cp = { id: journalId, toPub, paths: uniq, index: 0, resealed: 0, skipped: 0, total: uniq.length, state: "running" };
    }
    s.resealState = cp;

    const batchSize = Math.max(1, Math.min(8, Number(o.batchSize) || 2));
    const maxItems = o.maxItems != null ? Math.max(1, Number(o.maxItems)) : Infinity;
    let processedThisRun = 0;

    const saveCp = async () => {
      s.resealState = cp;
      if (k.local && typeof k.local.set === "function") await k.local.set(LOCK_RESEAL_KEY, cp).catch(() => {});
      const pct = cp.total > 0 ? Math.min(100, Math.floor((cp.index * 100) / cp.total)) : 100;
      await appendJournal(k, {
        id: journalId,
        at: nowMs(),
        owner: me,
        needsPerson: false,
        reason: "reseal_progress",
        detail: { to: toPub, done: cp.index, total: cp.total, pct, resealed: cp.resealed, skipped: cp.skipped, state: cp.state },
      });
    };

    const run = (async () => {
      await saveCp();
      while (cp.index < cp.total && processedThisRun < maxItems) {
        for (let b = 0; b < batchSize && cp.index < cp.total && processedThisRun < maxItems; b++) {
          const segs = cp.paths[cp.index];
          const atList = await k.ledger.at(segs).catch(() => []);
          const mine = atList.filter((c) => c && c.hash && c.meta && lc(c.pub) === me).sort((a, b2) => b2.ts - a.ts)[0];
          if (!mine) { cp.skipped++; cp.index++; processedThisRun++; continue; }
          const meta = await k.blobs.getJSON(mine.meta).catch(() => null);
          if (!meta || !meta.sealed || !meta.contentHash || !meta.cipherHash || !meta.iv) { cp.skipped++; cp.index++; processedThisRun++; continue; }
          const keyBytes = await k.db.resolve(S.keyPath(segs, meta.contentHash)).catch(() => null);
          const cipher = await k.blobs.get(meta.cipherHash).catch(() => null);
          if (!keyBytes || !cipher) { cp.skipped++; cp.index++; processedThisRun++; continue; }
          let plain = null;
          try {
            plain = await S.openBytes(cipher, keyBytes, U().unhex(meta.iv));
            const fresh = await S.sealBytes(plain);
            const newPlainHash = await targetK.blobs.put(plain);
            const newCipherHash = await targetK.blobs.put(fresh.cipher);
            const tail = segs.slice(3);
            const newSegs = segs[0] === "profile" ? [...targetK.trust.profileHome(), ...tail] : [...targetK.trust.activityHome(), ...tail];
            await targetK.db.write(S.keyPath(newSegs, newPlainHash), fresh.keyRaw);
            const newMetaHash = await targetK.blobs.putJSON(Object.assign({}, meta, {
              contentHash: newPlainHash, cipherHash: newCipherHash, iv: U().hex(fresh.iv), size: plain.length,
            }));
            await targetK.ledger.claim(targetK.id, newSegs, newPlainHash, newMetaHash);
            wipeBuf(fresh.keyRaw);
            cp.resealed++;
          } catch { cp.skipped++; }
          finally { wipeBuf(plain, keyBytes); }
          cp.index++;
          processedThisRun++;
        }
        if (cp.index >= cp.total) cp.state = "done";
        await saveCp();
        if (cp.index < cp.total && processedThisRun < maxItems) {
          await new Promise((r) => setTimeout(r, 5)); // low priority yield!
        }
      }
      if (cp.index >= cp.total) {
        cp.state = "done";
        await saveCp();
      }
      return { ok: true, state: cp.state, done: cp.index, total: cp.total, resealed: cp.resealed, skipped: cp.skipped };
    })();

    s.resealPromise = run;
    return run;
  }

  async function lockReseal(k, p) {
    assertHostOnly(p, "lock.reseal");
    const o = obj(p);
    return startBackgroundReseal(k, o.to, o);
  }

  // ---- Per-device Edwards25519 ECDH + core/seal.js handoff & ONE-act lock.move.* engine ----
  const ED_P = 2n ** 255n - 19n;
  const ED_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const ED_SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;
  const edMod = (a) => { const r = a % ED_P; return r >= 0n ? r : r + ED_P; };
  const edPow = (b, e) => { b = edMod(b); let r = 1n; while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; } return r; };
  const edInv = (a) => edPow(a, ED_P - 2n);
  const edFromLE = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };
  const edToLE = (n) => { const b = new Uint8Array(32); for (let i = 0; i < 32; i++) { b[i] = Number(n & 0xffn); n >>= 8n; } return b; };
  const ED_ID = [0n, 1n, 1n, 0n];
  const edAdd = (p, q) => {
    const [X1, Y1, Z1, T1] = p, [X2, Y2, Z2, T2] = q;
    const A = edMod((Y1 - X1) * (Y2 - X2)), B = edMod((Y1 + X1) * (Y2 + X2));
    const C = edMod(2n * ED_D * T1 * T2), Dd = edMod(2n * Z1 * Z2);
    const E = edMod(B - A), F = edMod(Dd - C), Gg = edMod(Dd + C), H = edMod(B + A);
    return [edMod(E * F), edMod(Gg * H), edMod(F * Gg), edMod(E * H)];
  };
  const edMul = (p, n) => { let r = ED_ID, a = p; while (n > 0n) { if (n & 1n) r = edAdd(r, a); a = edAdd(a, a); n >>= 1n; } return r; };
  const edEncode = (p) => { const zi = edInv(p[2]), x = edMod(p[0] * zi), y = edMod(p[1] * zi), b = edToLE(y); if (x & 1n) b[31] |= 0x80; return b; };
  const edDecode = (b) => {
    const u8 = U().toU8(b); if (u8.length !== 32) return null;
    const sign = (u8[31] & 0x80) !== 0, yb = u8.slice(); yb[31] &= 0x7f;
    const y = edFromLE(yb); if (y >= ED_P) return null;
    const y2 = edMod(y * y), u = edMod(y2 - 1n), v = edMod(ED_D * y2 + 1n);
    let x = edMod(u * edPow(v, 3n) * edPow(edMod(u * edPow(v, 7n)), (ED_P - 5n) / 8n));
    const vx2 = edMod(v * x * x);
    if (vx2 === edMod(ED_P - u)) x = edMod(x * ED_SQRT_M1);
    else if (vx2 !== u) return null;
    if (x === 0n && sign) return null;
    if ((x & 1n) !== (sign ? 1n : 0n)) x = ED_P - x;
    return [x, y, 1n, edMod(x * y)];
  };
  async function edClampScalar(seed32) {
    const h = await U().sha512(U().toU8(seed32));
    const a = h.slice(0, 32); a[0] &= 248; a[31] &= 127; a[31] |= 64;
    const n = edFromLE(a);
    wipeBuf(h, a);
    return n;
  }
  async function ecdhSharedKey(mySeed32, theirPubHex, ephPubHex, toPubHex) {
    const pt = edDecode(U().unhex(lc(theirPubHex)));
    if (!pt) throw mkLockErr("bad_devpub", "invalid device transport public key");
    const sc = await edClampScalar(mySeed32);
    const sharedPt = edMul(pt, sc);
    const sharedBytes = edEncode(sharedPt);
    // Reject identity / low-order point
    let nonzero = 0; for (let i = 0; i < 32; i++) nonzero |= sharedBytes[i];
    if (!nonzero || (sharedBytes[0] === 1 && sharedBytes.slice(1).every((b) => b === 0))) {
      wipeBuf(sharedBytes); throw mkLockErr("bad_devpub", "low-order point rejected");
    }
    const mat = U().concat(U().utf8("eus.lock.handoff.ecdh/1\0"), U().unhex(lc(ephPubHex)), U().unhex(lc(toPubHex)), sharedBytes);
    try { return await U().sha256(mat); }
    finally { wipeBuf(sharedBytes, mat); }
  }

  async function ensureDevKey(k) {
    const s = st(k);
    if (s.devKey && s.devKey.seedHex && s.devKey.pubHex) return s.devKey;
    const saved = k.local && typeof k.local.get === "function" ? await k.local.get(LOCK_DEVKEY_KEY).catch(() => null) : null;
    if (saved && saved.seedHex && saved.pubHex) { s.devKey = saved; return saved; }
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const kp = await L().ed25519.keypairFromSeed(seed);
    const rec = { seedHex: U().hex(seed), pubHex: U().hex(kp.pub) };
    wipeBuf(seed, kp.seed);
    s.devKey = rec;
    if (k.local && typeof k.local.set === "function") await k.local.set(LOCK_DEVKEY_KEY, rec).catch(() => {});
    return rec;
  }

  async function sealHandoffToDevice(toDevPubHex, payloadObj) {
    const toPub = lc(toDevPubHex);
    if (!PUB_RE.test(toPub)) throw mkLockErr("bad_devpub", "handoff requires 64-hex target device pubkey");
    const S = L().Seal;
    if (!S) throw mkLockErr("no_seal", "core/seal.js unavailable");
    const ephSeed = crypto.getRandomValues(new Uint8Array(32));
    const ephKp = await L().ed25519.keypairFromSeed(ephSeed);
    const ephPub = U().hex(ephKp.pub);
    let wrapKey = null, sealed = null, plain = null;
    try {
      plain = U().utf8(JSON.stringify(payloadObj));
      sealed = await S.sealBytes(plain);
      wrapKey = await ecdhSharedKey(ephSeed, toPub, ephPub, toPub);
      const wrapIv = crypto.getRandomValues(new Uint8Array(12));
      const aesK = await crypto.subtle.importKey("raw", wrapKey, "AES-GCM", false, ["encrypt"]);
      const wrappedKey = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv, additionalData: U().utf8(toPub) }, aesK, sealed.keyRaw));
      return {
        v: HANDOFF_V,
        toDevPub: toPub,
        ephPub,
        iv: U().hex(sealed.iv),
        wrapIv: U().hex(wrapIv),
        wrappedKey: U().hex(wrappedKey),
        cipher: U().hex(sealed.cipher),
      };
    } finally {
      wipeBuf(ephSeed, ephKp.seed, wrapKey, plain, sealed && sealed.keyRaw);
    }
  }

  async function openHandoffOnDevice(k, env) {
    if (!env || env.v !== HANDOFF_V || !PUB_RE.test(lc(env.toDevPub)) || !PUB_RE.test(lc(env.ephPub))) {
      throw mkLockErr("bad_handoff", "malformed device handoff envelope");
    }
    const devKey = await ensureDevKey(k);
    if (!ctEqual(devKey.pubHex, lc(env.toDevPub))) {
      throw mkLockErr("wrong_device", "handoff is sealed to a different device");
    }
    const S = L().Seal;
    const mySeed = U().unhex(devKey.seedHex);
    let wrapKey = null, keyRaw = null, plain = null;
    try {
      wrapKey = await ecdhSharedKey(mySeed, lc(env.ephPub), lc(env.ephPub), devKey.pubHex);
      const aesK = await crypto.subtle.importKey("raw", wrapKey, "AES-GCM", false, ["decrypt"]);
      keyRaw = new Uint8Array(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: U().unhex(env.wrapIv), additionalData: U().utf8(devKey.pubHex) },
        aesK, U().unhex(env.wrappedKey)
      ));
      plain = await S.openBytes(U().unhex(env.cipher), keyRaw, U().unhex(env.iv));
      return JSON.parse(U().text(plain));
    } catch (e) {
      if (e && e.code) throw e;
      throw mkLockErr("decrypt_failed", "cannot decrypt device handoff on this device: " + ((e && e.message) || e));
    } finally {
      wipeBuf(mySeed, wrapKey, keyRaw, plain);
    }
  }

  function readMoveTx() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(MOVE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function writeMoveTx(tx) {
    try {
      if (typeof localStorage === "undefined") return;
      if (!tx) localStorage.removeItem(MOVE_STORAGE_KEY);
      else localStorage.setItem(MOVE_STORAGE_KEY, JSON.stringify(tx));
    } catch {}
  }

  async function countSealedOwnData(k) {
    const me = lc(k.id.pubHex);
    let count = 0, bytes = 0;
    const paths = [];
    if (k.ledger && typeof k.ledger.each === "function") {
      for (const root of [k.trust.profileHome(), k.trust.activityHome()]) {
        const seen = new Set();
        await k.ledger.each(root, (c) => {
          if (c && c.path && c.hash && c.meta && lc(c.pub) === me) seen.add(c.path);
        });
        for (const pk of seen) {
          const segs = pk.split("\n").filter(Boolean);
          const atList = await k.ledger.at(segs).catch(() => []);
          const latest = atList.filter((c) => c && c.hash && c.meta && lc(c.pub) === me).sort((a, b) => b.ts - a.ts)[0];
          if (!latest) continue;
          const meta = await k.blobs.getJSON(latest.meta).catch(() => null);
          if (meta && meta.sealed) { count++; bytes += Number(meta.size) || 0; paths.push(segs); }
        }
      }
    }
    return { count, bytes, paths };
  }

  /** Deterministic short comparison code (6 digits + 3 words), identical on BOTH devices, bound to BOTH transport keys + L1! */
  async function deviceConfirmCode(l1Pub, devPubA, devPubB) {
    const a = lc(devPubA), b = lc(devPubB), l1 = lc(l1Pub);
    if (!PUB_RE.test(l1) || !PUB_RE.test(a) || !PUB_RE.test(b)) return null;
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    const h = await U().sha256(U().utf8("eus.lock.devcode/1\0" + l1 + "\0" + lo + "\0" + hi));
    const n6 = (((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000);
    const s6 = String(n6).padStart(6, "0");
    const digits = s6.slice(0, 3) + "-" + s6.slice(3);
    const words = [SAS_WORDS[h[3] & 31], SAS_WORDS[h[4] & 31], SAS_WORDS[h[5] & 31]].join("-");
    return { code: digits, digits, words };
  }

  async function saveDevPins(k) {
    const s = st(k);
    if (k && k.local && typeof k.local.set === "function") {
      const out = {};
      for (const [did, rec] of s.devPins.entries()) out[did] = rec;
      await k.local.set(LOCK_DEVPINS_KEY, out).catch(() => {});
    }
  }

  /** Pin a peer own-device's transport pubkey on first sight; NEVER overwrite silently on a different key! */
  async function recordDevicePub(k, devId, devPubHex, atIn) {
    const did = String(devId || "").trim();
    const pub = lc(devPubHex);
    if (!did || !PUB_RE.test(pub)) return { ok: false };
    const s = st(k);
    const at = atIn != null ? Number(atIn) : nowMs();
    const existing = s.devPins.get(did);
    if (!existing) {
      const rec = { devPub: pub, firstSeen: at, conflicts: [], confirmedPubs: {} };
      s.devPins.set(did, rec);
      s.devPubs.set(did, pub);
      await saveDevPins(k);
      return { ok: true, pinned: true, conflict: false, rec };
    }
    if (ctEqual(existing.devPub, pub)) return { ok: true, pinned: false, conflict: false, rec: existing };
    // Different transport key claimed for the same deviceId -> NEVER overwrite silently!
    if (!existing.conflicts.some((c) => c.devPub === pub)) {
      existing.conflicts.push({ devPub: pub, seenAt: at });
      await saveDevPins(k);
      await appendJournal(k, {
        at, owner: lc(k.id.pubHex), needsPerson: false, reason: "device_key_conflict",
        detail: { deviceId: did, pinnedPub: existing.devPub, rivalPub: pub },
      });
      if (k.emit) k.emit("lock", { t: "device_key_conflict", deviceId: did, pinnedPub: existing.devPub, rivalPub: pub });
    }
    return { ok: true, pinned: false, conflict: true, rec: existing };
  }

  async function lockDeviceCode(k, p) {
    const o = obj(p);
    const s = st(k);
    const l1 = lc(k.id.pubHex);
    const myDev = await ensureDevKey(k);
    let peerPub = o.peerDevPub ? lc(o.peerDevPub) : "";
    if (!peerPub && o.deviceId) {
      const pin = s.devPins.get(String(o.deviceId));
      peerPub = pin ? pin.devPub : (s.devPubs.get(String(o.deviceId)) || "");
    }
    if (!PUB_RE.test(peerPub)) throw mkLockErr("no_pinned_key", "no pinned transport key for that device");
    const c = await deviceConfirmCode(l1, myDev.pubHex, peerPub);
    return Object.assign({ ok: true, l1, myDevPub: myDev.pubHex, peerDevPub: peerPub }, c);
  }

  async function lockConfirmDevice(k, p) {
    assertHostOnly(p, "lock.confirmDevice");
    const o = obj(p);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();
    const did = String(o.deviceId || "").trim();
    if (!did) throw mkLockErr("bad_device", "deviceId required");
    const l1 = lc(k.id.pubHex);
    const myDev = await ensureDevKey(k);

    const pin = s.devPins.get(did);
    const targetPub = o.devPub ? lc(o.devPub) : (pin ? pin.devPub : "");
    if (!PUB_RE.test(targetPub)) throw mkLockErr("no_pinned_key", "no transport key known for device " + did);
    const expected = await deviceConfirmCode(l1, myDev.pubHex, targetPub);
    const given = String(o.code || "").trim().toLowerCase();
    const normDigits = given.replace(/[^0-9]/g, "");
    const expectDigits = expected.digits.replace(/[^0-9]/g, "");
    const matchDigits = normDigits.length === 6 && ctEqual(normDigits, expectDigits);
    const matchWords = ctEqual(given, expected.words);
    if (!matchDigits && !matchWords) {
      throw mkLockErr("code_mismatch", "Confirmation code does not match the code shown on the other device");
    }
    const nextRec = pin
      ? Object.assign({}, pin, { devPub: targetPub, conflicts: [], confirmedPubs: Object.assign({}, pin.confirmedPubs, { [targetPub]: at }) })
      : { devPub: targetPub, firstSeen: at, conflicts: [], confirmedPubs: { [targetPub]: at } };
    s.devPins.set(did, nextRec);
    s.devPubs.set(did, targetPub);
    await saveDevPins(k);
    await appendJournal(k, { at, owner: l1, needsPerson: false, reason: "device_confirmed", detail: { deviceId: did, devPub: targetPub } });
    return { ok: true, deviceId: did, devPub: targetPub, confirmed: true, code: expected.code };
  }

  function acquireMoveLease(oldSfx) {
    try {
      if (typeof localStorage === "undefined") return true;
      const raw = localStorage.getItem(MOVE_LOCK_KEY);
      const now = nowMs();
      if (raw) {
        const cur = JSON.parse(raw);
        if (cur && cur.oldSfx === oldSfx && cur.tabId !== TAB_ID && (now - (Number(cur.ts) || 0)) < (Number(cur.ttlMs) || 30000)) {
          return false;
        }
      }
      localStorage.setItem(MOVE_LOCK_KEY, JSON.stringify({ tabId: TAB_ID, oldSfx, ts: now, ttlMs: 30000 }));
      return true;
    } catch { return true; }
  }
  function releaseMoveLease() {
    try {
      if (typeof localStorage === "undefined") return;
      const raw = localStorage.getItem(MOVE_LOCK_KEY);
      if (!raw) return;
      const cur = JSON.parse(raw);
      if (cur && cur.tabId === TAB_ID) localStorage.removeItem(MOVE_LOCK_KEY);
    } catch {}
  }
  async function withMoveLock(oldSfx, fn) {
    const lockName = "eus-lock-move:" + oldSfx;
    const hasWebLocks = typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function";
    if (hasWebLocks) {
      let ran = false;
      const out = await navigator.locks.request(lockName, { mode: "exclusive", ifAvailable: true }, async (lock) => {
        if (!lock) {
          throw mkLockErr("move_in_progress", "Another tab on this identity is already running a lock move");
        }
        if (!acquireMoveLease(oldSfx)) {
          throw mkLockErr("move_in_progress", "Another tab on this identity is already running a lock move");
        }
        ran = true;
        try { return await fn(); }
        finally { releaseMoveLease(); }
      });
      if (!ran) throw mkLockErr("move_in_progress", "Another tab on this identity is already running a lock move");
      return out;
    }
    if (!acquireMoveLease(oldSfx)) {
      throw mkLockErr("move_in_progress", "Another tab on this identity is already running a lock move");
    }
    try { return await fn(); }
    finally { releaseMoveLease(); }
  }
  function notifyOtherTabsMoved(oldSfx, newSfx, newPub) {
    try {
      if (typeof BroadcastChannel === "function") {
        const bc = new BroadcastChannel("eus-lock-move");
        bc.postMessage({ t: "moved", tabId: TAB_ID, oldSfx, newSfx, newPub });
        bc.close();
      }
    } catch {}
  }

  async function verifyNewStoreReadable(newId, newCore, expectedClaimHash, oldPub) {
    if (!newCore || !newCore.ledger || !newCore.blobs) return false;
    try {
      const rk = "kin:" + lc(oldPub);
      const cPath = ["key", newId.traceid, lc(newId.pubHex), "wallet", rk.replace(/[^a-z0-9:_-]/g, "_")];
      const got = await newCore.db.resolveJSON(cPath);
      if (!got || lc(got.hash) !== lc(expectedClaimHash) || lc(got.eusPub) !== lc(newId.pubHex)) return false;
      return true;
    } catch { return false; }
  }

  async function listOwnDevicesForMove(k, atIn) {
    const s = st(k);
    const at = atIn != null ? Number(atIn) : nowMs();
    const l1 = lc(k.id.pubHex);
    const myId = ownDeviceIdOf(k);
    const devKey = await ensureDevKey(k);
    const byId = new Map();
    if (k._svc && k._svc.has("mine")) {
      const mList = await k.call("mine.devices").catch(() => []);
      for (const d of (Array.isArray(mList) ? mList : [])) {
        if (!d || d.kind !== "self" || !d.id) continue;
        byId.set(d.id, {
          id: d.id, name: d.label || d.name || "Device", here: !!d.here || d.id === myId,
          online: !!d.online || d.id === myId, lastSeen: Number(d.seen) || at,
        });
      }
    }
    if (!byId.has(myId)) {
      byId.set(myId, { id: myId, name: (k.config && k.config.deviceLabel) || "This device", here: true, online: true, lastSeen: at });
    }
    for (const p of livePeersOf(k)) {
      if (lc(p.pub) !== l1) continue;
      const did = String(p.deviceId || p.sid || "");
      if (!did || did === myId) continue;
      const prev = byId.get(did);
      byId.set(did, { id: did, name: (prev && prev.name) || p.label || "Own device", here: false, online: true, lastSeen: at });
    }
    for (const did of s.devPins.keys()) {
      if (!byId.has(did)) byId.set(did, { id: did, name: "Own device", here: did === myId, online: did === myId, lastSeen: at });
    }

    const out = [];
    for (const d of byId.values()) {
      if (d.here) {
        out.push(Object.assign({}, d, {
          devPub: devKey.pubHex, hasDevPub: true, pinned: true, keyChanged: false,
          needsCodeConfirm: false, canCarry: true, reason: "", confirmCode: null,
        }));
        continue;
      }
      const pin = s.devPins.get(d.id) || null;
      if (!pin || !PUB_RE.test(lc(pin.devPub))) {
        out.push(Object.assign({}, d, {
          devPub: "", hasDevPub: false, pinned: false, keyChanged: false,
          needsCodeConfirm: false, canCarry: false, reason: "no_pinned_key", confirmCode: null,
        }));
        continue;
      }
      const keyChanged = Array.isArray(pin.conflicts) && pin.conflicts.length > 0;
      const confirmed = !!(pin.confirmedPubs && pin.confirmedPubs[pin.devPub]);
      const aged = (at - (Number(pin.firstSeen) || at)) >= DEFAULT_WAIT_MS;
      const needsCodeConfirm = keyChanged || (!aged && !confirmed);
      const canCarry = !needsCodeConfirm;
      const reason = keyChanged ? "device_key_changed" : (!aged && !confirmed ? "device_key_recent" : "");
      const confirmCode = await deviceConfirmCode(l1, devKey.pubHex, pin.devPub);
      out.push(Object.assign({}, d, {
        devPub: pin.devPub,
        hasDevPub: true,
        pinned: true,
        firstSeen: pin.firstSeen,
        keyChanged,
        conflicts: keyChanged ? pin.conflicts.slice() : [],
        confirmed,
        aged,
        needsCodeConfirm,
        canCarry,
        reason,
        confirmCode,
      }));
    }
    return out;
  }

  /** Complete migration of own data (blobs, claims, profile, activity, Start list, settings, circles, GitHub installs, local KV, bonds) into newCore. */
  async function migrateOwnCoreData(oldK, newId, newCore, opts) {
    const o = obj(opts);
    const oldPub = lc(oldK.id.pubHex), oldTid = oldK.id.traceid;
    const newPub = lc(newId.pubHex), newTid = newId.traceid;
    const S = L().Seal;

    // 1. Copy ALL blobs from oldK.blobs -> newCore.blobs
    const blobHashes = new Set();
    const allClaims = [];
    if (oldK.ledger && typeof oldK.ledger.each === "function") {
      await oldK.ledger.each("", (c) => {
        if (!c || !c.path) return;
        allClaims.push(c);
        if (c.hash) blobHashes.add(c.hash);
        if (c.meta) blobHashes.add(c.meta);
      });
    }
    for (const h of blobHashes) {
      if (!HASH_RE.test(h)) continue;
      if (await newCore.blobs.has(h).catch(() => false)) continue;
      const b = await oldK.blobs.get(h).catch(() => undefined);
      if (b !== undefined) await newCore.blobs.put(b).catch(() => {});
    }

    // 2. Copy ALL claims into newCore.ledger (preserves public history under oldPub + peer claims verbatim!)
    for (const c of allClaims) {
      await newCore.ledger.merge(c).catch(() => {});
    }

    // 3. Re-sign own writable home trees under newId (contact, profile, activity -> Start list, settings, circles, saved app data, GitHub installs!)
    const remapPrefix = (segs, root) => {
      if (segs.length >= 3 && segs[0] === root && segs[1] === oldTid && lc(segs[2]) === oldPub) {
        return [root, newTid, newPub, ...segs.slice(3)];
      }
      return null;
    };
    const latestOwnByPath = new Map();
    for (const c of allClaims) {
      if (lc(c.pub) !== oldPub || !c.hash) continue;
      const segs = String(c.path).split("\n").filter(Boolean);
      if (segs[0] !== "contact" && segs[0] !== "profile" && segs[0] !== "activity") continue;
      if (segs[1] !== oldTid || lc(segs[2]) !== oldPub) continue;
      const prev = latestOwnByPath.get(c.path);
      if (!prev || c.ts >= prev.ts) latestOwnByPath.set(c.path, c);
    }

    const sealedToReseal = [];
    for (const [pk, c] of latestOwnByPath.entries()) {
      const segs = pk.split("\n").filter(Boolean);
      const dest = remapPrefix(segs, segs[0]);
      if (!dest) continue;
      if (segs.includes(".keys")) continue; // re-sealed separately with fresh keys!
      const meta = c.meta ? await oldK.blobs.getJSON(c.meta).catch(() => null) : null;
      if (meta && meta.sealed && S) {
        // Carry over encrypted blob + record for resumable background re-seal!
        const cipher = meta.cipherHash ? await oldK.blobs.get(meta.cipherHash).catch(() => null) : null;
        if (cipher) await newCore.blobs.put(cipher).catch(() => {});
        const keyBytes = meta.contentHash ? await oldK.db.resolve(S.keyPath(segs, meta.contentHash)).catch(() => null) : null;
        if (keyBytes && cipher) {
          let plain = null;
          try {
            plain = await S.openBytes(cipher, keyBytes, U().unhex(meta.iv));
            const fresh = await S.sealBytes(plain);
            const newPlainH = await newCore.blobs.put(plain);
            const newCipherH = await newCore.blobs.put(fresh.cipher);
            await newCore.db.write(S.keyPath(dest, newPlainH), fresh.keyRaw);
            const newMetaH = await newCore.blobs.putJSON(Object.assign({}, meta, {
              contentHash: newPlainH, cipherHash: newCipherH, iv: U().hex(fresh.iv), size: plain.length,
            }));
            await newCore.ledger.claim(newId, dest, newPlainH, newMetaH);
            wipeBuf(fresh.keyRaw);
            sealedToReseal.push({ path: dest, done: true });
          } catch {}
          finally { wipeBuf(plain, keyBytes); }
          continue;
        }
      }
      // Rewrite GitHub install paths in claims & keep exact content hash!
      await newCore.ledger.claim(newId, dest, c.hash, c.meta || "").catch(() => {});
    }

    // 4. Copy device-local KV (pkg settings/kept/active, github installed/policy/sourceStats, app/* remapped, wallet/lock state!)
    if (oldK.local && typeof oldK.local.keys === "function") {
      const oldHomeKey = ["activity", oldTid, oldPub].join("\n");
      const newHomeKey = ["activity", newTid, newPub].join("\n");
      const allKeys = await oldK.local.keys("").catch(() => []);
      for (const lk of allKeys) {
        if (!lk || lk === LOCK_DEVKEY_KEY.join("\n")) continue; // device transport key stays per-device or copied below!
        const segArr = lk.split("\n");
        const val = await oldK.local.get(segArr).catch(() => undefined);
        if (val === undefined) continue;
        // Remap github/installed paths from activity/<oldTid>/<oldPub>/gh/... -> activity/<newTid>/<newPub>/gh/...
        if (lk === "github\ninstalled" && val && typeof val === "object") {
          const nextMap = {};
          for (const [gk, rec] of Object.entries(val)) {
            if (!rec || !Array.isArray(rec.path)) continue;
            const np = remapPrefix(rec.path, "activity") || rec.path.slice();
            const nRec = Object.assign({}, rec, {
              path: np,
              claimPaths: Array.isArray(rec.claimPaths) ? rec.claimPaths.map((cp) => remapPrefix(cp, "activity") || cp) : [],
            });
            nextMap[np.join("\n")] = nRec;
          }
          await newCore.local.set(segArr, nextMap).catch(() => {});
          continue;
        }
        // Remap app/<oldHome>/... saved local KV!
        if (lk.startsWith("app\n" + oldHomeKey)) {
          const remapped = ("app\n" + newHomeKey + lk.slice(("app\n" + oldHomeKey).length)).split("\n");
          await newCore.local.set(remapped, val).catch(() => {});
          continue;
        }
        await newCore.local.set(segArr, val).catch(() => {});
      }
      // Preserve THIS device's transport key so device identity stays consistent!
      const devKey = await ensureDevKey(oldK);
      await newCore.local.set(LOCK_DEVKEY_KEY, devKey).catch(() => {});
    }

    // 5. Carry over Start list entries remapped from old activity/gh paths!
    if (oldK.config && Array.isArray(oldK.config.install) && oldK.config.install.length) {
      const remappedInstall = oldK.config.install.map((entry) => {
        if (!entry || !Array.isArray(entry.path)) return entry;
        const np = remapPrefix(entry.path, "activity") || entry.path;
        return Object.assign({}, entry, { path: np });
      });
      const cfgPath = ["profile", newTid, newPub, "config"];
      const existingCfg = await newCore.db.resolveJSON(cfgPath).catch(() => null);
      const nextCfg = Object.assign({}, existingCfg || {}, { install: remappedInstall });
      await newCore.db.writeJSON(cfgPath, nextCfg, { kind: "config" }).catch(() => {});
    }

    // 6. Store rotation claim, pairings (preserving RIPE age!), and sealed handoffs in newCore!
    if (o.claim) {
      const rk = "kin:" + lc(o.claim.rootPub || oldPub);
      const cPath = ["key", newTid, newPub, "wallet", rk.replace(/[^a-z0-9:_-]/g, "_")];
      await newCore.db.writeJSON(cPath, o.claim, { kind: "wallet-delegation" }).catch(() => {});
    }
    if (o.newPairing) {
      const savedPairs = (await newCore.local.get(LOCK_PAIRS_KEY).catch(() => null)) || {};
      savedPairs[newPub] = [o.newPairing];
      await newCore.local.set(LOCK_PAIRS_KEY, savedPairs).catch(() => {});
      const savedPairSeen = (await newCore.local.get(PAIR_SEEN_KEY).catch(() => null)) || {};
      savedPairSeen[o.newPairing.hash] = o.preservedFirstSeen || nowMs();
      await newCore.local.set(PAIR_SEEN_KEY, savedPairSeen).catch(() => {});
      // Reset ackedBy for newId so delivery counts start truthfully for the new identity
      const deliv = await newCore.local.get(LOCK_DELIVERY_KEY).catch(() => null);
      if (deliv && typeof deliv === "object") {
        await newCore.local.set(LOCK_DELIVERY_KEY, Object.assign({}, deliv, { ackedBy: [] })).catch(() => {});
      }
    }
    if (o.handoffs && Object.keys(o.handoffs).length) {
      await newCore.local.set(LOCK_HANDOFFS_KEY, o.handoffs).catch(() => {});
    }

    return { migratedClaims: latestOwnByPath.size, migratedBlobs: blobHashes.size, resealed: sealedToReseal.length };
  }

  async function swapVaultAndGate(oldSfx, newId, opts) {
    const o = obj(opts);
    const newSfx = lc(newId.pubHex).slice(0, 16);
    const V = L().Vault;
    const R = L().Restore;
    let hadAuto = false;
    try {
      if (typeof localStorage !== "undefined") {
        hadAuto = localStorage.getItem("eus-auto") === oldSfx;
      }
    } catch {}

    // 1. Update Vault / PIN / Auto-login for newId FIRST (so a crash never leaves zero credentials!)
    if (V) {
      const usePin = o.newPin || o.pin || "";
      if (usePin) {
        if (await V.has(newSfx).catch(() => false)) await V.clear(newSfx).catch(() => {});
        await V.lock(newId, usePin).catch(() => {});
        if (hadAuto && typeof localStorage !== "undefined") {
          try { localStorage.setItem("eus-auto", newSfx); } catch {}
        }
      } else if (hadAuto || o.autoOpen) {
        const b = crypto.getRandomValues(new Uint8Array(24));
        const secret = U().hex(b);
        wipeBuf(b);
        if (await V.has(newSfx).catch(() => false)) await V.clear(newSfx).catch(() => {});
        await V.lock(newId, secret).catch(() => {});
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem("eus-auto", newSfx);
            localStorage.setItem("eus-auto-k:" + newSfx, secret);
          }
        } catch {}
      }
      // Remove old vault slot
      await V.clear(oldSfx).catch(() => {});
    }

    // 2. Update Gate's roster atomically: touch newId, remove oldSfx!
    try {
      if (R && typeof R.touch === "function") R.touch(newId);
      if (typeof localStorage !== "undefined") {
        if (localStorage.getItem("eus-auto") === oldSfx) localStorage.removeItem("eus-auto");
        localStorage.removeItem("eus-auto-k:" + oldSfx);
        const roster = JSON.parse(localStorage.getItem("lt-local-ids") || "[]");
        if (Array.isArray(roster)) {
          localStorage.setItem("lt-local-ids", JSON.stringify(roster.filter((r) => r && r.suffix !== oldSfx)));
        }
      }
    } catch {}
  }

  /** lock.move.plan({ at? }) — truthful pre-flight plan before anything happens. */
  async function lockMovePlan(k, p) {
    assertHostOnly(p, "lock.move.plan");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const stL = await lockStatus(k, { at });
    const devices = await listOwnDevicesForMove(k, at);
    const reseal = await countSealedOwnData(k);

    let pendingLocksCount = 0;
    const Bond = B();
    if (Bond && typeof Bond._state === "function") {
      const bs = Bond._state(k);
      if (bs && bs.edges) {
        for (const edge of bs.edges.values()) {
          if (!edge || edge.moved || edge.faded) continue;
          for (const L of Object.values(edge.lanes || {})) {
            if (L && L.body && Array.isArray(L.body.locks) && L.body.locks.length) pendingLocksCount++;
          }
        }
      }
    }

    const canAutoCarry = !!(stL.hasL2 && stL.aged && !stL.frozen);
    const movesAutomatically = [
      "Own profile, activity, Start list, settings, installed programs, circles, and GitHub installs",
      "Vault, PIN, automatic sign-in, and gate identity slot on this device",
      "Ticked own devices via per-device sealed handoff",
    ];
    const needsSomeone = [];
    if (canAutoCarry) {
      movesAutomatically.unshift("Identity pointer and ripe bilateral bonds/balances (row a: aged L1+L2)");
    } else if (stL.hasL2 && !stL.aged) {
      needsSomeone.push("L1+L2 pairing has not aged RIPE (40) days yet; automatic carry-over is not active");
    } else if (stL.frozen) {
      needsSomeone.push("Conflicting L1+L2 claims exist; ripe friends must decide");
    } else {
      needsSomeone.push("No L2 set (row c): each friend confirms carrying over bond value");
    }
    if (pendingLocksCount > 0) needsSomeone.push(`${pendingLocksCount} bond(s) have active pending locks that stay until settled`);

    const cannotOpenAnymore = [
      "Unticked own devices will be signed out and cut off from all new data",
      "Any data sealed only to an unreachable/lost key cannot be opened",
    ];

    return {
      ok: true,
      l1: stL.l1,
      tid: k.id.traceid,
      hasL2: stL.hasL2,
      aged: stL.aged,
      frozen: stL.frozen,
      canAutoCarry,
      devices,
      friends: {
        acked: stL.delivery.acked,
        total: stL.delivery.total,
        ripeTotal: ripeBondPeersOf(k).length,
        pending: stL.delivery.pending,
      },
      movesAutomatically,
      needsSomeone,
      cannotOpenAnymore,
      reseal: { count: reseal.count, bytes: reseal.bytes },
      dataStrategy: {
        ownPrivateData: "copied and re-signed under new identity; sealed blobs re-sealed with fresh keys",
        publicHistory: "kept signed under old key and linked to new key through the signed rotation chain",
        strangerSees: "only public claims linked through the chain; zero private data, zero pairings, zero handoffs",
      },
    };
  }

  /** lock.move.status() — one concise progress line. */
  async function lockMoveStatus(k, p) {
    assertHostOnly(p, "lock.move.status");
    const tx = readMoveTx();
    const stL = await lockStatus(k, {}).catch(() => null);
    if (!tx) {
      return { active: false, phase: "idle", pct: 0, cancelable: false, announced: false, line: "No move in progress" };
    }
    const pctMap = { prepare: 20, migrated: 55, vault_swapping: 75, swapped: 85, switching: 85, announcing: 90, done: 100 };
    const pct = pctMap[tx.phase] || 0;
    const cancelable = !tx.announced;
    return {
      active: tx.phase !== "done",
      id: tx.id,
      phase: tx.phase,
      pct,
      cancelable,
      announced: !!tx.announced,
      oldPub: tx.oldPub,
      newPub: tx.newPub,
      newTid: tx.newTid,
      carryDevices: tx.carryDevices || [],
      reseal: stL ? stL.reseal : null,
      delivery: stL ? stL.delivery : null,
      line: `Move ${tx.phase} (${pct}%)`,
    };
  }

  /** lock.move.cancel() — cleanly undo while nothing has been announced yet. */
  async function lockMoveCancel(k, p) {
    assertHostOnly(p, "lock.move.cancel");
    const tx = readMoveTx();
    if (!tx) return { ok: true, cancelled: false, why: "no move in progress" };
    if (tx.announced) throw mkLockErr("already_announced", "Move was already announced to peers and cannot be cancelled");
    if (tx.newSfx && L().Restore && typeof L().Restore.drop === "function") {
      await L().Restore.drop(tx.newSfx).catch(() => {});
    }
    writeMoveTx(null);
    await appendJournal(k, { at: nowMs(), owner: lc(k.id.pubHex), needsPerson: false, reason: "move_cancelled", detail: { id: tx.id } });
    return { ok: true, cancelled: true, id: tx.id };
  }

  /** Announce finished rotation + handoffs + bond carry-over to peers & clear move checkpoint. */
  async function finishMoveAnnounce(k, tx, opts) {
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const newPub = lc(k.id.pubHex);
    const claim = tx.claim;
    const oldPairings = Array.isArray(tx.oldPairings) ? tx.oldPairings : [];
    const oldRemovals = Array.isArray(tx.oldRemovals) ? tx.oldRemovals : [];
    const handoffs = obj(tx.handoffs);

    // Store handoffs in new kernel's local store for offline ticked devices returning later!
    for (const [did, env] of Object.entries(handoffs)) s.handoffs.set(did, env);
    if (k.local && typeof k.local.set === "function" && s.handoffs.size) {
      const objH = {};
      for (const [did, env] of s.handoffs.entries()) objH[did] = env;
      await k.local.set(LOCK_HANDOFFS_KEY, objH).catch(() => {});
    }

    // Send live lock.rot + lock.handoff frames to connected peers!
    for (const peer of livePeersOf(k)) {
      if (typeof peer.send !== "function") continue;
      const did = String(peer.deviceId || peer.sid || "");
      if (did && handoffs[did]) {
        try { peer.send({ t: "lock.handoff", owner: tx.oldPub, newPub, deviceId: did, envelope: handoffs[did], at }); } catch {}
      }
      try { peer.send({ t: "lock.rot", claim, pairings: oldPairings, removals: oldRemovals.length ? oldRemovals : undefined, at }); } catch {}
    }

    // Carry bonds via bond.renew with aged L1+L2 proof!
    if (k._svc && k._svc.has("bond") && o.notifyBonds !== false) {
      const ripePeers = ripeBondPeersOf(k);
      await k.call("bond.renew", {
        old: tx.oldPub,
        sigOld: tx.bondRenewSigOld || undefined,
        lockClaim: claim,
        lockPairings: oldPairings,
        peers: ripePeers,
        at,
      }).catch(() => {});
    }

    // Drop old identity IDBs ONLY AFTER new store is proven readable!
    const readable = await verifyNewStoreReadable(k.id, { ledger: k.ledger, blobs: k.blobs, db: k.db }, tx.claim && tx.claim.hash, tx.oldPub);
    if (readable && tx.oldSfx && L().Restore && typeof L().Restore.drop === "function") {
      await L().Restore.drop(tx.oldSfx).catch(() => {});
    }

    await appendJournal(k, {
      id: "move:" + tx.id,
      at,
      owner: newPub,
      needsPerson: false,
      reason: "lock_moved",
      detail: { from: tx.oldPub, to: newPub, carryDevices: tx.carryDevices || [], resealed: tx.resealed || 0 },
    });
    tx.phase = "done";
    writeMoveTx(null);
    if (k.emit) k.emit("lock", { t: "move_done", oldPub: tx.oldPub, newPub, newTid: k.id.traceid, needsPerson: false, reason: "lock_moved" });
    return { ok: true, phase: "done", oldPub: tx.oldPub, newPub, newTid: k.id.traceid, claim };
  }

  /**
   * lock.move.start({ newAnswers, newTid?, factor, newFactor?, carryDevices?, devicePubs?, pin?, newPin?, at?, _stopAfter? })
   * ONE atomic, crash-safe act to move to a new lock in a real browser!
   */
  async function lockMoveStart(k, p) {
    assertHostOnly(p, "lock.move.start");
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const s = st(k);
    const oldPub = lc(k.id.pubHex);
    const oldSfx = oldPub.slice(0, 16);
    const oldTid = k.id.traceid;
    const myDevId = ownDeviceIdOf(k);

    // Resume an in-progress post-swap move if already switched to newId!
    const existingTx = readMoveTx();
    if (existingTx && (existingTx.phase === "swapped" || existingTx.phase === "announcing" || existingTx.announced) && lc(existingTx.newPub) === oldPub) {
      return finishMoveAnnounce(k, existingTx, o);
    }

    // Cross-tab concurrency guard: uses Web Locks API when the browser has it, with localStorage lease fallback!
    return withMoveLock(oldSfx, async () => {
    let newId = null;
    let newCore = null;
      // 1. Validate inputs & derive new L1 + optional new L2 (keeping age!)
      const newTid = String(o.newTid || oldTid).trim();
      newId = o.newIdentity || null;
      if (!newId) {
        if (!Array.isArray(o.newAnswers) || o.newAnswers.length !== 3) {
          throw mkLockErr("bad_answers", "lock.move.start requires 3 newAnswers");
        }
        newId = await L().deriveIdentity(o.newAnswers, newTid, { v: o.v != null ? o.v : 2, onStep: o.onStep });
      }
      const newPub = lc(newId.pubHex);
      const newSfx = newPub.slice(0, 16);
      if (newPub === oldPub) throw mkLockErr("same_key", "New answers produce the same key as the old one");

      const pm = s.pairings.get(oldPub);
      const rm = s.removals.get(oldPub);
      const oldPairings = pm ? [...pm.values()] : [];
      const oldRemovals = rm ? [...rm.values()] : [];
      const pr = oldPairings.length
        ? await resolvePairings(oldPairings, s.pairSeenAt, at, ripeMsOf(o), { removals: oldRemovals })
        : { exists: false };

      const carryDevices = [...new Set([myDevId, ...(Array.isArray(o.carryDevices) ? o.carryDevices.map(String).filter(Boolean) : [])])].sort();

      // Item 1 strict check: EVERY ticked remote device MUST have a pinned transport key, no unconfirmed conflict,
      // and either be aged >= DEFAULT_WAIT_MS or explicitly confirmed via short comparison code (`lock.confirmDevice`)!
      const devRows = await listOwnDevicesForMove(k, at);
      const devById = new Map(devRows.map((d) => [d.id, d]));
      const pinnedTargets = new Map();
      for (const did of carryDevices) {
        if (did === myDevId) continue;
        const dr = devById.get(did);
        if (!dr || !dr.pinned || !PUB_RE.test(lc(dr.devPub))) {
          throw mkLockErr("no_pinned_key", `Offline device "${did}" has no pinned transport key and cannot be carried`);
        }
        if (dr.keyChanged) {
          throw mkLockErr("device_key_changed", `Device "${did}" transport key changed/conflicted; confirm short code on both screens first`);
        }
        if (dr.needsCodeConfirm || !dr.canCarry) {
          throw mkLockErr("needs_code_confirm", `Device "${did}" transport key is recent; confirm short code on both screens via lock.confirmDevice first`);
        }
        pinnedTargets.set(did, dr.devPub);
      }

      // Sign the rotation claim (row a: L1 + L2 if L2 exists, else row c: L1 co-sign)
      const prevHash = await kinRootPrev(oldPub);
      const req = {
        body: canonicalBody({
          mode: "kin", purpose: "rotate", eusPub: newPub, eusTid: newTid,
          prev: prevHash, oldPub, seq: 1, issued: at, expires: 0, nonce: randNonce(),
        }),
      };
      const claimHash = await statementHashOf(req.body);
      const ack = await eusAckBytes(req.body, claimHash, "none", "");
      const eusSig = U().hex(await newId.sign(ack));
      const sigOld = U().hex(await k.id.sign(cosignBytes(claimHash)));
      const claim = Object.assign({}, req.body, {
        hash: claimHash, sigType: "none", walletSig: "", walletKind: "kin", eusSig, sigOld, rootPub: oldPub,
        carryDevices,
      });

      let newPairing = null;
      if (pr.exists && pr.active) {
        if (!o.factor) throw mkLockErr("needs_l2", "L2 second factor is required to move while L2 exists");
        const curL2 = await deriveL2(o.factor, oldPub, { onStep: o.onStep, useRealScrypt: o.useRealScrypt });
        try {
          if (!ctEqual(curL2.pubHex, pr.active.l2)) throw mkLockErr("wrong_l2", "Second factor does not match active L2");
          const readable = formatL2RotationStatement(req.body, claimHash, pr.active.hash, pr.active.seq, carryDevices);
          const raw = l2SigBytes(claimHash, pr.active.hash, carryDevices);
          claim.sigL2 = await curL2.signStatement(readable, raw);
          claim.l2Pub = curL2.pubHex;
          claim.pairHash = pr.active.hash;
          claim.pairSeq = pr.active.seq;
        } finally {
          curL2.wipe();
        }
        // Derive new L2 pairing for newId (keeping original RIPE age!)
        const nextFactor = o.newFactor || (o.factor.kind === "password" ? Object.assign({}, o.factor, { answers: o.newAnswers }) : o.factor);
        const nextL2 = await deriveL2(nextFactor, newPub, { checkStrength: o.newFactor != null, onStep: o.onStep, useRealScrypt: o.useRealScrypt });
        try {
          const pCore = pairCoreOf({ l1: newPub, l2: nextL2.pubHex, l2Kind: nextL2.kind, seq: 1, prev: ZERO32, issued: at, nonce: randNonce() });
          const pHash = U().hex(await U().sha256(U().utf8(U().canon(pCore))));
          const pRaw = pairPayload(pCore);
          const pTxt = formatPairingStatement(pCore);
          newPairing = Object.assign({}, pCore, {
            hash: pHash,
            sigL1: U().hex(await newId.sign(pRaw)),
            sigL2: await nextL2.signStatement(pTxt, pRaw),
          });
        } finally {
          nextL2.wipe();
        }
      }

      // Build per-device sealed handoff envelopes strictly to PINNED & VERIFIED transport keys!
      const handoffs = {};
      for (const [did, targetPub] of pinnedTargets.entries()) {
        handoffs[did] = await sealHandoffToDevice(targetPub, {
          v: HANDOFF_V,
          deviceId: did,
          oldPub,
          newPub,
          newTid,
          newSeedHex: U().hex(newId.seed),
          claim,
          oldPairings,
          oldRemovals,
          newPairing,
          preservedFirstSeen: pr.exists ? pr.rootFirstSeen : at,
          issued: at,
        });
      }

      // PHASE 1: "prepare" (nothing announced yet — 100% cancelable!)
      const tx = {
        id: randNonce().slice(0, 16),
        phase: "prepare",
        announced: false,
        oldPub, oldSfx, oldTid,
        newPub, newSfx, newTid,
        claim, oldPairings, oldRemovals, newPairing,
        preservedFirstSeen: pr.exists ? pr.rootFirstSeen : at,
        carryDevices, handoffs,
        startedAt: at,
      };
      writeMoveTx(tx);
      if (o._stopAfter === "prepare") {
        try { L().Identity.wipe(newId); } catch {}
        return { ok: true, paused: true, phase: "prepare", cancelable: true, id: tx.id, newPub };
      }

      // PHASE 2: "migrated" (open newCore & copy all own data; handles QuotaExceededError / storage full cleanly!)
      let mig;
      try {
        if (o._failStorageFull) {
          const qe = new Error("QuotaExceededError: device storage full");
          qe.name = "QuotaExceededError";
          throw qe;
        }
        newCore = await L().openCore(newId);
        mig = await migrateOwnCoreData(k, newId, newCore, {
          claim, newPairing, preservedFirstSeen: tx.preservedFirstSeen, handoffs,
        });
        // Prove new store is actually readable BEFORE advancing!
        if (!(await verifyNewStoreReadable(newId, newCore, claimHash, oldPub))) {
          throw mkLockErr("store_unreadable", "new identity store failed readback verification");
        }
      } catch (migErr) {
        try { if (newCore) { newCore.ledger.tree.close(); newCore.blobs.tree.close(); newCore.local.tree.close(); } } catch {}
        if (L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(newSfx).catch(() => {});
        writeMoveTx(null);
        const isQuota = migErr && (migErr.name === "QuotaExceededError" || /quota|storage/i.test(String(migErr.message || "")));
        throw isQuota ? mkLockErr("storage_full", "Device storage is full; move aborted cleanly with no data lost") : migErr;
      }

      tx.phase = "migrated";
      tx.resealed = mig.resealed;
      writeMoveTx(tx);
      if (o._stopAfter === "migrated") {
        try { newCore.ledger.tree.close(); newCore.blobs.tree.close(); newCore.local.tree.close(); } catch {}
        try { L().Identity.wipe(newId); } catch {}
        return { ok: true, paused: true, phase: "migrated", cancelable: true, id: tx.id, newPub, migrated: mig };
      }

      // PHASE 3a: "vault_swapping" (STILL cancelable if crashed before Vault/gate swap finishes!)
      tx.phase = "vault_swapping";
      tx.announced = false;
      writeMoveTx(tx);
      if (o._stopAfter === "before_vault_swap") {
        try { newCore.ledger.tree.close(); newCore.blobs.tree.close(); newCore.local.tree.close(); } catch {}
        try { L().Identity.wipe(newId); } catch {}
        return { ok: true, paused: true, phase: "vault_swapping", cancelable: true, id: tx.id, newPub };
      }

      // Atomic Vault + auto-open + gate roster swap (newId written first, then oldSfx removed!)
      await swapVaultAndGate(oldSfx, newId, { pin: o.pin, newPin: o.newPin, autoOpen: o.autoOpen });

      // PHASE 3b: "swapped" (between Vault/gate swap and first announcement — reload boots straight into newId & announces!)
      tx.phase = "swapped";
      tx.announced = true;
      writeMoveTx(tx);
      if (o._stopAfter === "swapped" || o._stopAfter === "switching") {
        try { newCore.ledger.tree.close(); newCore.blobs.tree.close(); newCore.local.tree.close(); } catch {}
        try { L().Identity.wipe(newId); } catch {}
        return { ok: true, paused: true, phase: "swapped", cancelable: false, id: tx.id, newPub };
      }

      await k.switchIdentityInPlace(newId, newCore, { skipP2P: !!o.skipP2P });
      notifyOtherTabsMoved(oldSfx, newSfx, newPub);

      // PHASE 4: announce + bond carry + handoffs + verify readable + drop old IDBs + 1 journal line!
      tx.phase = "announcing";
      writeMoveTx(tx);
      return await finishMoveAnnounce(k, tx, o);
    });
  }

  /** Apply a sealed per-device handoff on a ticked own device (e.g. offline device returning a day later!). */
  async function applyDeviceHandoff(k, env, at) {
    const payload = await openHandoffOnDevice(k, env);
    if (!payload || payload.v !== HANDOFF_V || lc(payload.oldPub) !== lc(k.id.pubHex)) {
      throw mkLockErr("bad_handoff", "handoff does not match this device's identity");
    }
    const myDevId = ownDeviceIdOf(k);
    if (payload.deviceId !== myDevId) throw mkLockErr("wrong_device", "handoff targets another deviceId");
    const ver = await verifyWallet(k, { claims: [payload.claim], pairings: payload.oldPairings, removals: payload.oldRemovals, at: at || nowMs() });
    if (!ver || !ver.ok || lc(ver.eusPub) !== lc(payload.newPub)) {
      throw mkLockErr("invalid_rotation", "handoff rotation claim failed verification: " + (ver ? (ver.status + " " + (ver.why || "")) : "null"));
    }
    const seed = U().unhex(payload.newSeedHex);
    const kp = await L().ed25519.keypairFromSeed(seed);
    const IdCtor = L().Identity;
    const newId = new IdCtor(kp.seed, kp.pub, payload.newTid || k.id.traceid);
    wipeBuf(seed);
    if (lc(newId.pubHex) !== lc(payload.newPub)) { L().Identity.wipe(newId); throw mkLockErr("bad_handoff", "handoff seed mismatch"); }

    const oldSfx = lc(k.id.pubHex).slice(0, 16);
    const newCore = await L().openCore(newId);
    await migrateOwnCoreData(k, newId, newCore, {
      claim: payload.claim,
      newPairing: payload.newPairing,
      preservedFirstSeen: payload.preservedFirstSeen,
    });
    await swapVaultAndGate(oldSfx, newId, { autoOpen: true });
    await k.switchIdentityInPlace(newId, newCore);
    if (L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(oldSfx).catch(() => {});
    await appendJournal(k, { at: at || nowMs(), owner: newId.pubHex, needsPerson: false, reason: "device_carried", detail: { from: payload.oldPub, to: newId.pubHex, deviceId: myDevId } });
    if (k.emit) k.emit("lock", { t: "device_carried", deviceId: myDevId, oldPub: payload.oldPub, newPub: newId.pubHex, needsPrompt: false, needsPerson: false, reason: "device_carried" });
    return { ok: true, action: "carried", newPub: newId.pubHex, newTid: newId.traceid };
  }

  // ---- Circle decision to chain (chain.*) — OFF BY DEFAULT, UNSIGNED ONLY -------------------
  async function readChainConfig(k) {
    const raw = obj(await k.local.get(CHAIN_CFG_KEY).catch(() => null));
    return { enabled: !!raw.enabled, contracts: obj(raw.contracts) };
  }

  async function enableChain(k, p) {
    assertHostOnly(p, "chain.enable");
    const o = obj(p);
    const cur = await readChainConfig(k);
    const next = { enabled: o.on !== undefined ? !!o.on : cur.enabled, contracts: Object.assign({}, cur.contracts) };
    if (o.contracts && typeof o.contracts === "object") {
      for (const [realm, list] of Object.entries(o.contracts)) {
        const rk = keyOf(toSegs(realm));
        if (!rk) continue;
        const clean = [];
        for (const item of (Array.isArray(list) ? list : [list])) {
          if (!item || !item.address) continue;
          clean.push({ address: O().assertAddress(item.address, false), chainId: Number(item.chainId) || 1, label: str(item.label || "", 80) });
        }
        if (clean.length) next.contracts[rk] = clean;
        else delete next.contracts[rk];
      }
    }
    await k.local.set(CHAIN_CFG_KEY, next);
    if (k.emit) k.emit("chain", { t: "config", enabled: next.enabled });
    return next;
  }

  function decodeCalldataSummary(dataHex) {
    const clean = String(dataHex || "0x").trim();
    if (!clean || clean === "0x") return { selector: "", note: "plain value transfer (no calldata)" };
    const body = clean.replace(/^0x/i, "");
    const selector = body.length >= 8 ? ("0x" + body.slice(0, 8).toLowerCase()) : ("0x" + body.toLowerCase());
    return { selector, bytes: body.length / 2, note: `contract call ${selector} (${body.length / 2} bytes)` };
  }

  /** Is `pub` the owner of `realmSegs` (via profile path, .layer owner, own claim, or anchored key grant)? */
  async function isRealmOwner(k, realmSegs, pub) {
    const p = lc(pub);
    if (!PUB_RE.test(p) || !realmSegs.length) return false;
    if (realmSegs[0] === "profile" && realmSegs.length >= 3) return lc(realmSegs[2]) === p;
    // Check realm's .layer declaration owner (the author of the best/trusted .layer claim)
    const layerClaims = k.ledger && typeof k.ledger.at === "function"
      ? await k.ledger.at([...realmSegs, ".layer"]).catch(() => [])
      : [];
    if (layerClaims.length) {
      const ownLayer = layerClaims.find((c) => c && c.hash && lc(c.pub) === lc(k.id.pubHex));
      if (ownLayer) {
        if (p === lc(k.id.pubHex)) return true;
      } else {
        const bestLayer = k.trust && typeof k.trust.best === "function"
          ? await k.trust.best([...realmSegs, ".layer"]).catch(() => null)
          : null;
        if (bestLayer && lc(bestLayer.pub) === p) return true;
      }
    } else if (k.db && typeof k.db.inspect === "function") {
      const insp = await k.db.inspect(realmSegs).catch(() => null);
      if (insp && insp.own && p === lc(k.id.pubHex)) return true;
    }
    if (k._svc && k._svc.has("key")) {
      const chk = await k.call("key.check", { pub: p, need: { role: ["owner", "co-owner"], on: realmSegs.join("/") } }).catch(() => ({ ok: false }));
      if (chk && chk.ok) return true;
    }
    return false;
  }

  /**
   * Recompute a closed Round Table item directly from signed answers (never trusting chair's .result alone),
   * verify Merkle voter proofs when a roster is attached, and check the round's exact pass rule.
   */
  async function verifyPassedRoundItem(k, roundPath, itemPath, expectedPassAct) {
    if (!k._svc || !k._svc.has("round")) throw new Error("round service is not mounted");
    const view = await k.call("round.get", { path: roundPath });
    if (!view || !view.path) throw new Error("round not found");
    const resDoc = view.result;
    if (!resDoc || typeof resDoc !== "object") throw new Error("round is not closed yet (no signed .result)");
    if (Array.isArray(view.kids) && view.kids.some((c) => c && c.status === "contradicting")) {
      throw new Error("round result has contradicting seat(s) and cannot produce a transaction");
    }

    // If round uses a Merkle-committed voter roster, verify membership proofs for participating voters via round.proof / round.verifyProof!
    if (view.roster && view.rosterRoot) {
      const voters = (view.who || []).filter((w) => w && w.here && PUB_RE.test(lc(w.pub)));
      if (!voters.length) throw new Error("cannot verify empty participating voter set on Merkle roster");
      for (const w of voters) {
        const pr = await k.call("round.proof", { path: roundPath, roster: view.roster, root: view.rosterRoot, pub: w.pub }).catch(() => null);
        if (!pr || !pr.ok || !Array.isArray(pr.proof)) throw new Error("missing Merkle membership proof for voter " + w.pub.slice(0, 8));
        const okPr = await k.call("round.verifyProof", { pub: w.pub, weight: pr.weight, proof: pr.proof, root: view.rosterRoot }).catch(() => null);
        if (!okPr || !okPr.ok) throw new Error("Merkle voter proof verification failed for " + w.pub.slice(0, 8));
      }
    }

    const agenda = Array.isArray(view.agenda) ? view.agenda : [];
    const targetKey = keyOf(toSegs(itemPath));
    const agItem = agenda.find((a) => a && keyOf(toSegs(a.path || [])) === targetKey);
    if (!agItem || !agItem.tally) throw new Error("specified matter item is not on this round's agenda");

    // Cross-check chair's signed .result against reader-recomputed tally from signed answers!
    const resItem = (resDoc.items || []).find((it) => it && keyOf(toSegs(it.path || [])) === targetKey);
    if (!resItem) throw new Error("specified matter item missing from signed .result");
    const t = agItem.tally;
    if (t.passed === null || t.passed === undefined || !t.quorumMet) {
      throw new Error("recomputed tally from signed answers did not pass the round's rule");
    }
    if (t.passed !== resItem.outcome || t.answersHash !== resItem.answersHash || Number(t.got) !== Number(resItem.got)) {
      throw new Error("chair .result disagrees with recomputed tally from signed answers");
    }
    // Enforce explicit pass outcome (never accept 'each', 'abstain', 'no', etc. as a tx approval!)
    const wantAct = String(expectedPassAct || "yes").trim();
    if (t.passed !== wantAct) {
      throw new Error(`round outcome "${t.passed}" is not the explicit approval act "${wantAct}"`);
    }
    return { view, resDoc, agItem, resItem };
  }

  /** Collect verified administered contracts for `realmSegs`: local host config + authorized <realm>/.chain claims. */
  async function authorizedRealmContracts(k, realmSegs, cfg) {
    const realmKey = keyOf(realmSegs);
    const out = (Array.isArray(cfg.contracts[realmKey]) ? cfg.contracts[realmKey] : []).map((c) => Object.assign({}, c, { source: "local" }));
    const claims = k.ledger && typeof k.ledger.at === "function"
      ? await k.ledger.at([...realmSegs, ".chain"]).catch(() => [])
      : [];
    // Sort newest first per signer; keep only claims signed by realm owner OR backed by a verified passed governance round!
    const byPub = new Map();
    for (const c of claims) {
      if (!c || !c.hash || !PUB_RE.test(lc(c.pub))) continue;
      const prev = byPub.get(lc(c.pub));
      if (!prev || Number(c.ts) > Number(prev.ts)) byPub.set(lc(c.pub), c);
    }
    for (const [pub, c] of byPub.entries()) {
      const doc = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!doc || !Array.isArray(doc.contracts)) continue;
      let okAuth = await isRealmOwner(k, realmSegs, pub);
      let source = "realm-owner";
      if (!okAuth && doc.byRound && doc.byItem) {
        try {
          const rSegs = toSegs(doc.byRound);
          const iSegs = toSegs(doc.byItem);
          const vr = await verifyPassedRoundItem(k, rSegs, iSegs, "yes");
          if (keyOf(toSegs(vr.view.at)) === realmKey) {
            const mat = await k.db.resolveJSON(iSegs).catch(() => null);
            const matText = JSON.stringify(mat || {}).toLowerCase();
            if (doc.contracts.every((ct) => ct && ct.address && matText.includes(lc(ct.address)))) {
              okAuth = true;
              source = "governing-round";
            }
          }
        } catch {}
      }
      if (!okAuth) continue;
      for (const item of doc.contracts) {
        if (!item || !item.address) continue;
        try {
          out.push({
            address: O().assertAddress(item.address, false),
            chainId: Number(item.chainId) || 1,
            label: str(item.label || "", 80),
            source,
          });
        } catch {}
      }
    }
    return out;
  }

  /** Write <realm>/.chain — allowed ONLY for the realm's owner or a verified passed governing round at that realm. */
  async function setChainContracts(k, p) {
    const o = obj(p);
    const at = toSegs(o.at || o.path);
    if (!at.length) throw new Error("chain.setContracts requires at path");
    const clean = [];
    for (const item of (Array.isArray(o.contracts) ? o.contracts : (o.contract ? [o.contract] : []))) {
      if (!item || !item.address) continue;
      const cid = Math.floor(Number(item.chainId != null ? item.chainId : 1));
      if (!Number.isSafeInteger(cid) || cid <= 0) throw new Error("invalid chainId");
      clean.push({ address: O().assertAddress(item.address, false), chainId: cid, label: str(item.label || "", 80) });
    }
    let authorized = await isRealmOwner(k, at, k.id.pubHex);
    let byRound = null, byItem = null;
    if (!authorized && o.byRound && o.byItem) {
      const rSegs = toSegs(o.byRound), iSegs = toSegs(o.byItem);
      const vr = await verifyPassedRoundItem(k, rSegs, iSegs, "yes");
      if (keyOf(toSegs(vr.view.at)) !== keyOf(at)) throw new Error("governing round is not in this realm");
      const mat = await k.db.resolveJSON(iSegs).catch(() => null);
      const matText = JSON.stringify(mat || {}).toLowerCase();
      if (!clean.every((ct) => matText.includes(lc(ct.address)))) {
        throw new Error("governing round matter does not name every contract being registered");
      }
      authorized = true;
      byRound = rSegs;
      byItem = iSegs;
    }
    if (!authorized) {
      const err = new Error("only the realm owner or a passed governing round may write <realm>/.chain");
      err.name = "PermissionDenied";
      throw err;
    }
    const doc = { v: "eus.chain.admin/1", contracts: clean, ts: nowMs() };
    if (byRound) { doc.byRound = byRound; doc.byItem = byItem; }
    await k.db.writeJSON([...at, ".chain"], doc);
    if (k.emit) k.emit("chain", { t: "contracts", at, contracts: clean });
    return { ok: true, at, contracts: clean };
  }

  async function proposeChainTx(k, p) {
    const o = obj(p);
    const cfg = await readChainConfig(k);
    if (!cfg.enabled) {
      throw new Error("Circle-to-chain proposals are off by default; enable explicitly in local settings (chain.enable)");
    }
    const roundPath = toSegs(o.round || o.path);
    if (!roundPath.length) throw new Error("chain.propose requires round path");
    if (!k._svc || !k._svc.has("round")) throw new Error("round service is not mounted");

    const preView = await k.call("round.get", { path: roundPath });
    if (!preView || !preView.path) throw new Error("round not found");

    // 1. Identify the SPECIFIC agenda item and read its voted transaction (`matter.tx`)!
    let itemPath = o.item ? toSegs(o.item) : null;
    const agenda = Array.isArray(preView.agenda) ? preView.agenda : [];
    if (!itemPath) {
      const txItems = [];
      for (const ag of agenda) {
        const mp = toSegs(ag.path || []);
        const body = mp.length ? await k.db.resolveJSON(mp).catch(() => null) : null;
        if (body && body.tx && typeof body.tx === "object") txItems.push({ path: mp, body });
      }
      if (txItems.length === 0) throw new Error("round has no matter with a voted transaction (matter.tx)");
      if (txItems.length > 1) throw new Error("round has multiple transaction matters; specify item path");
      itemPath = txItems[0].path;
    }

    const matterBody = await k.db.resolveJSON(itemPath).catch(() => null);
    if (!matterBody || !matterBody.tx || typeof matterBody.tx !== "object") {
      throw new Error("voted matter does not contain a transaction (matter.tx)");
    }
    const vtx = matterBody.tx;
    const votedChainId = Math.floor(Number(vtx.chainId));
    const votedTo = O().assertAddress(vtx.to, false);
    const votedValue = BigInt(String(vtx.value == null ? "0" : vtx.value).trim());
    const votedData = String(vtx.data == null ? "0x" : vtx.data).trim().toLowerCase();
    const passAct = String(vtx.passAct || "yes").trim();

    // Refuse ANY caller difference on the voted fields (chainId, to, value, data)!
    // Free parameters are ONLY nonce, gasLimit, maxPriorityFeePerGas, maxFeePerGas.
    const txIn = obj(o.tx);
    if (txIn.chainId !== undefined && Number(txIn.chainId) !== votedChainId) {
      throw new Error("transaction chainId differs from what the circle voted on");
    }
    if (o.chainId !== undefined && Number(o.chainId) !== votedChainId) {
      throw new Error("transaction chainId differs from what the circle voted on");
    }
    if (txIn.to !== undefined && lc(O().assertAddress(txIn.to, false)) !== lc(votedTo)) {
      throw new Error("transaction to address differs from what the circle voted on");
    }
    if (o.contract !== undefined && lc(O().assertAddress(o.contract, false)) !== lc(votedTo)) {
      throw new Error("transaction contract differs from what the circle voted on");
    }
    if (txIn.value !== undefined && BigInt(String(txIn.value).trim()) !== votedValue) {
      throw new Error("transaction value differs from what the circle voted on");
    }
    if (txIn.data !== undefined && String(txIn.data).trim().toLowerCase() !== votedData) {
      throw new Error("transaction data differs from what the circle voted on");
    }

    // 2. Recompute tally from signed answers, verify Merkle roster proofs, and enforce explicit passAct!
    const { view, resDoc, agItem, resItem } = await verifyPassedRoundItem(k, roundPath, itemPath, passAct);

    // 3. Verify target contract is administered by THIS realm (local config or authorized <realm>/.chain ONLY!)
    const realmSegs = toSegs(resDoc.at || view.at);
    const adminList = await authorizedRealmContracts(k, realmSegs, cfg);
    const adminRec = adminList.find((c) => lc(c.address) === lc(votedTo) && Number(c.chainId) === votedChainId);
    if (!adminRec) {
      throw new Error(`Circle realm /${realmSegs.join("/")} does not administer contract ${votedTo} on chain ${votedChainId}`);
    }

    // 4. Build unsigned EIP-1559 package; DO NOT default nonce to 0!
    const hasNonce = txIn.nonce !== undefined && txIn.nonce !== null && txIn.nonce !== "";
    const unsignedForCheck = {
      type: 2,
      chainId: votedChainId,
      nonce: hasNonce ? txIn.nonce : 0,
      maxPriorityFeePerGas: txIn.maxPriorityFeePerGas != null ? txIn.maxPriorityFeePerGas : "1000000000",
      maxFeePerGas: txIn.maxFeePerGas != null ? txIn.maxFeePerGas : "30000000000",
      gasLimit: txIn.gasLimit != null ? txIn.gasLimit : "100000",
      to: votedTo,
      value: votedValue.toString(10),
      data: votedData,
    };
    const norm = O().normTx(unsignedForCheck);
    const facts = O().decodeTxFacts(norm);
    if (!hasNonce) facts.nonce = "(required from chain)";
    const call = decodeCalldataSummary(votedData);

    const proof = {
      v: "eus.chain.proposal/2",
      round: roundPath,
      item: itemPath,
      realm: realmSegs,
      title: resDoc.title,
      rule: resDoc.rule,
      chair: resDoc.chair,
      closedAt: resDoc.closedAt,
      here: view.here,
      of: view.of,
      resultDigest: resDoc.resultDigest,
      line: resDoc.line,
      tallyVerifiedFromSignedAnswers: true,
      rosterVerified: !!(view.roster && view.rosterRoot),
      passedItem: {
        path: itemPath,
        outcome: agItem.tally.passed,
        for: agItem.tally.for,
        got: agItem.tally.got,
        of: agItem.tally.of,
        answersHash: agItem.tally.answersHash,
      },
    };

    const humanSummary = [
      `Circle /${realmSegs.join("/")} passed: ${typeof resDoc.title === "string" ? resDoc.title : JSON.stringify(resDoc.title)}`,
      `Matter: /${itemPath.join("/")} (${agItem.tally.passed})`,
      `Contract: ${votedTo}${adminRec.label ? " (" + adminRec.label + ")" : ""} on chain ${votedChainId}`,
      `Value: ${facts.value}`,
      `Action: ${call.note}`,
      `Nonce: ${hasNonce ? norm.nonce.toString() : "unset (must read from chain before signing)"}`,
      `Max gas fee: ${facts.maxFee} (limit ${facts.gasLimit})`,
      "UNSIGNED — inspect and sign with your wallet or outer key; EUS never sends transactions automatically.",
    ].join("\n");

    return {
      ok: true,
      signed: false,
      broadcast: false,
      requiresUserSignature: true,
      nonceRequired: !hasNonce,
      signWith: ["wallet", "outer.signTx"],
      scope: "circle-administered-contract-only",
      admin: { realm: realmSegs, address: votedTo, chainId: votedChainId, label: adminRec.label || "", source: adminRec.source },
      tx: {
        type: 2,
        chainId: Number(norm.chainId),
        nonce: hasNonce ? ("0x" + norm.nonce.toString(16)) : null,
        maxPriorityFeePerGas: "0x" + norm.maxPriorityFeePerGas.toString(16),
        maxFeePerGas: "0x" + norm.maxFeePerGas.toString(16),
        gasLimit: "0x" + norm.gasLimit.toString(16),
        to: norm.toAddr || votedTo,
        value: "0x" + norm.value.toString(16),
        data: votedData,
      },
      decoded: Object.assign({}, facts, call, { summary: humanSummary }),
      proof,
    };
  }

  // ---- Mount services + UI hooks ------------------------------------------------------------
  function mount(k) {
    const s = st(k);
    if (k.db && typeof k.db.watch === "function") {
      k.db.watch(["key"], (path, pub, rec) => {
        if (!path || !String(path).includes("\nwallet\n")) return;
        ingestClaim(k, Object.assign({ path: String(path), pub }, rec || {})).catch(() => {});
      });
    }
    if (k.frames && typeof k.frames.on === "function") {
      k.frames.on("lock", (peer, h) => { onLockFrame(k, peer, h).catch(() => {}); });
    }
    if (k.on) {
      k.on("identity", () => S.delete(k));
      // Auto catch-up to offline friends & own devices the moment they reconnect!
      k.on("peer", (peer) => {
        if (!peer || !peer.authed || !peer.pub) return;
        const pPub = lc(peer.pub);
        const mePub = lc(k.id.pubHex);
        if (pPub === mePub) {
          ensureDevKey(k).then((dk) => {
            try { peer.send({ t: "lock.dev.pub", deviceId: ownDeviceIdOf(k), devPub: dk.pubHex }); } catch {}
          }).catch(() => {});
        }
        // Deliver pending sealed handoff to an offline ticked own device returning later!
        const did = String(peer.deviceId || peer.sid || "");
        if (did && s.handoffs.has(did)) {
          try { peer.send({ t: "lock.handoff", newPub: mePub, deviceId: did, envelope: s.handoffs.get(did), at: nowMs() }); } catch {}
        }
        if (isEligibleRecipient(k, peer.pub)) sendPairingToPeer(k, peer, k.id.pubHex).catch(() => {});
      });
      // Auto-deliver to a friend the moment their bond becomes RIPE!
      k.on("bond", (ev) => {
        if (!ev || ev.t !== "state" || !ev.pub) return;
        const pub = lc(ev.pub);
        if (!isRipeBondWith(k, pub)) return;
        for (const peer of livePeersOf(k)) {
          if (lc(peer.pub) === pub) sendPairingToPeer(k, peer, k.id.pubHex).catch(() => {});
        }
      });
    }
    s.ready = loadAll(k).then(async () => {
      await ensureDevKey(k).catch(() => {});
      // Crash recovery: if page closed mid-move AFTER Vault swap (swapped/announcing), finish cleanly on newId!
      const pendingTx = readMoveTx();
      if (pendingTx && (pendingTx.phase === "swapped" || pendingTx.phase === "announcing" || pendingTx.announced) && lc(pendingTx.newPub) === lc(k.id.pubHex)) {
        await finishMoveAnnounce(k, pendingTx, {}).catch(() => {});
      }
      // Listen for another tab finishing a move on this identity -> halt stale old session immediately!
      try {
        if (typeof BroadcastChannel === "function") {
          const bc = new BroadcastChannel("eus-lock-move");
          bc.onmessage = (ev) => {
            const m = ev && ev.data;
            if (!m || m.tabId === TAB_ID || m.t !== "moved") return;
            if (k.id && lc(k.id.pubHex).slice(0, 16) === m.oldSfx) {
              if (k.emit) k.emit("lock", { t: "moved_in_other_tab", oldSfx: m.oldSfx, newSfx: m.newSfx, newPub: m.newPub });
              if (typeof k.halt === "function") k.halt().catch(() => {});
            }
          };
        }
      } catch {}
    }).catch(() => {});
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };

    k.svc("wallet", {
      providers: (p) => { assertHostOnly(p, "wallet.providers"); const r = listProviders(); return { providers: r.providers, injectedAvailable: r.injectedAvailable, fallback: r.fallback, env: r.env }; },
      request: ready(makeRequest),
      complete: ready(completeRequest),
      link: ready(linkWallet),
      view: ready(viewWallet),
      rotate: ready(rotateWallet),
      revoke: ready(revokeWallet),
      object: ready(objectRotation),
      confirm: ready(confirmRotation),
      bondEvidence: ready(exportBondEvidence),
      verify: ready(verifyWallet),
    }, {
      _hint: "Web3 wallet delegation, linked rotation/recovery chains, and offline verification",
      providers: { hint: "[host-only] list EIP-6963 / EIP-1193 providers and QR/paste fallback state", sig: "", readOnly: true },
      request: { hint: "[host-only] build QR/paste-ready EIP-712 + EIP-191 delegation request {address, mode?, oldPub?, prev?, seq?}", sig: "<json>" },
      complete: { hint: "[host-only] verify pasted/scanned wallet signature, counter-sign with EUS key, and store compact claim", sig: "<json>" },
      link: { hint: "[host-only] connect wallet provider and sign initial delegation {provider?, address?, sigType?, expiresInMs?}", sig: "<json>" },
      view: { hint: "view current linked wallets, active/waiting/contested chains, revocations, and whatMoves", sig: "<json>", readOnly: true },
      rotate: { hint: "[host-only] rotate to this EUS key via wallet or kin loss recovery {mode?, provider?, address?, oldPub?, prev?, sigOld?}", sig: "<json>" },
      revoke: { hint: "[host-only] revoke a delegation by its own wallet or EUS key {address?, hash?, provider?, by?}", sig: "<json>" },
      object: { hint: "[host-only] predecessor EUS key signs an objection to a wallet-only rotation during wait {claim|hash, reason?}", sig: "<json>" },
      confirm: { hint: "[host-only] sign a bonded-kin confirmation for a rotation/recovery claim {claim|hash}", sig: "<json>" },
      bondEvidence: { hint: "[host-only] export signed pre-loss ripe bond proofs {pub?} from core/bond.js", sig: "<json>", readOnly: true },
      verify: { hint: "offline verification of linked chain {claim|claims|address, revocations?, objections?, kinConfirmations?, bondEvidence?}", sig: "<json>", readOnly: true },
    });

    k.svc("chain", {
      view: () => readChainConfig(k),
      enable: (p) => enableChain(k, p),
      setContracts: ready(setChainContracts),
      propose: ready(proposeChainTx),
    }, {
      _hint: "Circle Round Table decision -> unsigned EIP-1559 transaction package (off by default, never sends)",
      view: { hint: "read local enabled flag and registered circle-administered contracts", sig: "", readOnly: true },
      enable: { hint: "[host-only] toggle circle-to-chain proposals and register local circle-administered contracts {on, contracts?}", sig: "<json>" },
      setContracts: { hint: "write <realm>/.chain (realm owner or verified passed governing round only) {at, contracts, byRound?, byItem?}", sig: "<json>" },
      propose: { hint: "build unsigned EIP-1559 tx bound to a specific passed matter.tx + recomputed tally proof {round, item?, tx?}", sig: "<json>", readOnly: true },
    });

    k.svc("lock", {
      open: (p) => { if (!L().LockPanel) throw new Error("no screen here"); return L().LockPanel.open(k, p); },
      status: ready(lockStatus),
      strength: (p) => evaluatePasswordStrength(p && p.password, p && p.answers),
      deviceCode: ready(lockDeviceCode),
      confirmDevice: ready(lockConfirmDevice),
      set: ready(lockSet),
      change: ready(lockChange),
      remove: ready(lockRemove),
      rotate: ready(lockRotate),
      makeKeyFile: (p) => { assertHostOnly(p, "lock.makeKeyFile"); return makeKeyFile(p && p.password).then((file) => ({ ok: true, file })); },
      ingestPairing: ready(lockIngestPairing),
      shareWith: ready(lockShareWith),
      syncPeers: ready(lockSyncPeers),
      applyOwnRotation: ready(lockApplyOwnRotation),
      "move.plan": ready(lockMovePlan),
      "move.start": ready(lockMoveStart),
      "move.status": ready(lockMoveStatus),
      "move.cancel": ready(lockMoveCancel),
      requestReset: ready(lockRequestReset),
      receiveReset: ready(lockReceiveReset),
      confirmReset: ready(lockConfirmReset),
      objectReset: ready(lockObjectReset),
      verifyReset: ready(lockVerifyReset),
      receiveRecovery: ready(lockReceiveRecovery),
      items: ready(lockItems),
      journal: ready(lockJournal),
      reseal: ready(lockReseal),
    }, {
      _hint: "Optional L1+L2 mechanical lock (password, hardware key, file, or wallet): aged L1+L2 rotates & carries bonds automatically; zero noise",
      status: { hint: "[host-only] read local L2 status, RIPE age, delivery counts (acked/total), reseal state, and pending review count", sig: "<json>", readOnly: true },
      strength: { hint: "pure password strength evaluator {password, answers?} -> {ok, level, score, reasons}; stores nothing", sig: "<json>", readOnly: true },
      deviceCode: { hint: "short comparison code bound to both transport keys and L1 {deviceId|peerDevPub}", sig: "<json>", readOnly: true },
      confirmDevice: { hint: "[host-only] confirm a recent or conflicted own device using the short comparison code {deviceId, code, devPub?}", sig: "<json>" },
      set: { hint: "[host-only] set first L2 pairing signed by L1+L2 and deliver privately to own devices, ripe bonds & chosen people {factor, recipients?}", sig: "<json>" },
      change: { hint: "[host-only] change L2 signed by L1 + current L2 + new L2 (preserves RIPE age, delivers in order) {currentFactor, newFactor}", sig: "<json>" },
      remove: { hint: "[host-only] remove L2 with signed ordered removal line (L1 + current L2) delivered to peers {currentFactor}", sig: "<json>" },
      rotate: { hint: "[host-only] sign L1+L2 rotation claim on the ONE wallet chain with explicit carryDevices allowlist {oldPub, oldId|sigOld, factor, pairing, carryDevices?}", sig: "<json>" },
      makeKeyFile: { hint: "[host-only] generate importable random 256-bit key file {password?}", sig: "<json>" },
      ingestPairing: { hint: "[host-only] store & track local first-seen RIPE age for a private L1+L2 pairing {pairing}", sig: "<json>" },
      shareWith: { hint: "[host-only] add explicit chosen recipients for private pairing delivery and sync now {pubs|pub}", sig: "<json>" },
      syncPeers: { hint: "[host-only] catch up connected eligible peers with latest ordered pairing / removal {force?}", sig: "<json>" },
      applyOwnRotation: { hint: "[host-only] handle incoming rotation on an own device (carried if ticked + dual-sig, else signed out & cut off) {claim, pairings?}", sig: "<json>" },
      "move.plan": { hint: "[host-only] pre-flight plan before moving lock: own devices, friend pairing coverage, auto vs manual items, reseal bytes {at?}", sig: "<json>", readOnly: true },
      "move.start": { hint: "[host-only] ONE atomic crash-safe move: derive new L1/L2, migrate own data, seal per-device handoffs, swap vault/gate, switch live, carry bonds {newAnswers, newTid?, factor, newFactor?, carryDevices?, pin?}", sig: "<json>" },
      "move.status": { hint: "[host-only] concise progress line for an active lock move", sig: "", readOnly: true },
      "move.cancel": { hint: "[host-only] cleanly undo an unannounced lock move and drop partial new stores", sig: "" },
      requestReset: { hint: "[host-only] row (d) request L2 reset via ripe friends' majority + wait {pairHash?}", sig: "<json>" },
      receiveReset: { hint: "[host-only] ripe friend receives L2 reset request -> at most 1 item per identity {reset}", sig: "<json>" },
      confirmReset: { hint: "[host-only] ripe friend confirms L2 reset request {reset}", sig: "<json>" },
      objectReset: { hint: "[host-only] aged L1+L2 objects to L2 reset request {reset, factor, pairing}", sig: "<json>" },
      verifyReset: { hint: "[host-only] verify L2 reset majority + wait + objections {reset, confirmations, objections?, bondEvidence?}", sig: "<json>" },
      receiveRecovery: { hint: "[host-only] ripe friend receives kin recovery -> at most 1 item per identity {claim}", sig: "<json>" },
      items: { hint: "[host-only] list human-needed items (rows d/e/f only, 1 per identity, machine-readable needsPerson & reason)", sig: "<json>", readOnly: true },
      journal: { hint: "[host-only] read local quiet mechanical journal (rows a/b/c + in-place reseal progress, needsPerson=false)", sig: "<json>", readOnly: true },
      reseal: { hint: "[host-only] resumable low-priority background re-seal of old-key sealed data to new key {to, paths?, resume?, maxItems?}", sig: "<json>" },
    });

    return s.ready;
  }

  const hooks = {
    providers: () => { const r = listProviders(); return { providers: r.providers, injectedAvailable: r.injectedAvailable, fallback: r.fallback, env: r.env }; },
    onProviders(cb) {
      wireEip6963();
      if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
      const h = () => { try { cb(hooks.providers()); } catch {} };
      window.addEventListener("eip6963:announceProvider", h);
      return () => window.removeEventListener("eip6963:announceProvider", h);
    },
    onWallet(k, cb) { return k && k.on ? k.on("wallet", cb) : () => {}; },
    onLock(k, cb) { return k && k.on ? k.on("lock", cb) : () => {}; },
    onChain(k, cb) { return k && k.on ? k.on("chain", cb) : () => {}; },
    WHAT_MOVES,
  };

  window.LT = Object.assign(window.LT || {}, {
    Wallet: {
      mount, hooks, WHAT_MOVES,
      WALLET_V, REVOKE_V, CONFIRM_V, OBJECT_V, PAIR_V, RESET_V, KEYFILE_V, ZERO32, DEFAULT_WAIT_MS,
      MAX_CANDIDATES, MAX_ORPHANS,
      eip712Domain, kinRootPrev, kinQuorumOf, formatDelegationStatement, formatRevocationStatement,
      canonicalBody, statementHashOf, buildDelegationTypedData, buildDelegationPersonalText,
      buildRevocationTypedData, buildRevocationPersonalText,
      verifySingleClaim, verifyRevocation, verifyObjection, verifyKinConfirmation, verifyPreLossKin,
      verifyPairing, verifyRemoval, verifyHeldAtt, resolvePairings, verifyResetRequest, resolveReset,
      formatPairingStatement, formatL2RotationStatement, formatRemoveStatement,
      verifyLockCarry, isIdentityFrozen, _onLockFrame: onLockFrame,
      _applyDeviceHandoff: applyDeviceHandoff, _sealHandoffToDevice: sealHandoffToDevice, _openHandoffOnDevice: openHandoffOnDevice, _ensureDevKey: ensureDevKey,
      resolveClaims, listProviders, _state: st, _ingestClaim: ingestClaim, _compactBucket: compactBucket,
      _deriveL2: deriveL2, _setLockTestScrypt(p) { _testScrypt = p || null; },
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/wallet.js", __lt_core_wallet);
})();
