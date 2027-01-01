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

  function ripeMsOf(o) {
    if (o && o.ripeMs != null) return Math.max(0, Number(o.ripeMs));
    const days = (B() && Number(B().RIPE)) || DEFAULT_RIPE_DAYS;
    return days * 86400000;
  }
  function localBondProofWith(k, ownerPub) {
    const Bond = B(); if (!Bond || typeof Bond._state !== "function") return null;
    const bs = Bond._state(k); if (!bs || !bs.edges) return null;
    const edge = bs.edges.get(lc(ownerPub));
    if (!edge || edge.faded || edge.moved || !edge.genesis || !edge.base) return null;
    return { genesis: edge.genesis, base: edge.base };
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
    const l2Signed = false, l2Pub = "", l2PairHash = "", l2PairSeq = 0, carryDevices = [];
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
    return res;
  }

  // ---- Mechanical bridge for core/bond.js (delegates to core/lock.js on core/pact.js) --------
  function isIdentityFrozen(k, pub) {
    return !!(L().Lock && typeof L().Lock.isIdentityFrozen === "function" && L().Lock.isIdentityFrozen(k, pub));
  }
  async function verifyLockCarry(k, oldPubIn, newPubIn, lockClaim, lockPairings, atIn) {
    if (L().Lock && typeof L().Lock.verifyLockCarry === "function") {
      return L().Lock.verifyLockCarry(k, oldPubIn, newPubIn, lockClaim, lockPairings, atIn);
    }
    return { ok: false, auto: false, frozen: false };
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
    if (k.on) k.on("identity", () => S.delete(k));
    s.ready = loadAll(k).catch(() => {});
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
      WALLET_V, REVOKE_V, CONFIRM_V, OBJECT_V, ZERO32, DEFAULT_WAIT_MS,
      MAX_CANDIDATES, MAX_ORPHANS,
      eip712Domain, kinRootPrev, kinQuorumOf, formatDelegationStatement, formatRevocationStatement,
      canonicalBody, statementHashOf, buildDelegationTypedData, buildDelegationPersonalText,
      buildRevocationTypedData, buildRevocationPersonalText,
      verifySingleClaim, verifyRevocation, verifyObjection, verifyKinConfirmation, verifyPreLossKin,
      verifyLockCarry, isIdentityFrozen,
      resolveClaims, listProviders, _state: st, _ingestClaim: ingestClaim, _compactBucket: compactBucket,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/wallet.js", __lt_core_wallet);
})();
