// core/cosign.js — Smallest general shared signing built on core/rule.js.
//
// Line between core/cosign.js and core/round.js:
// - core/round.js is for a GROUP DECIDING (debates, choices, ballots, tallies, chairs, voter rosters).
// - core/cosign.js is for an ACT NEEDING KEYS (min of explicit keys signing the exact same canonical act).
//   Vote/ballot/poll/round acts are refused here with code "not_a_vote".
//
// Principle for public paths (/hub, /topic, /public):
// - A RULE BINDS ONLY THE KEYS THAT SIGNED IT (self-restraint, no owner field, no realm authority).
// - First public rule (seq=1) is valid ONLY when EVERY key it names has signed it.
// - Claims/votes by a bound key lacking min signatures (and not listed by exact hash in `base`) are
//   ignored as if never made. Claims/votes by anyone not named in the rule are completely untouched.
// - A second first rule by an already bound key NEVER replaces the first; viewers apply ALL active
//   rules binding a key (so hash-grinding or signing a laxer rule cannot escape an existing rule).
// - Private realms (e.g. bond/child-spend) remain separate and explicit: may still be ruled by owner.
// - Pre-approval (`cosign.allow`): bound to ONE device by default; explicit "all-devices" divides cap.
(function __lt_core_cosign() {
  const RULE_V = "eus.cosign.rule/1";
  const ACT_V = "eus.cosign.act/1";
  const DONE_V = "eus.cosign.done/1";
  const PILE_V = "eus.cosign.pile/1";
  const USE_V = "eus.cosign.use/1";
  const NODE_V = "eus.cosign.node/1";
  const RULE_PREFIX = "eus-cosign-rule/1\n";
  const ACT_PREFIX = "eus-cosign-act/1\n";
  const PILE_PREFIX = "eus-cosign-pile/1\n";
  const USE_PREFIX = "eus-cosign-use/1\n";
  const ZERO32 = "0".repeat(64);
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const ADDR_RE = /^0x[0-9a-f]{40}$/i;
  const HASH_RE = /^[0-9a-f]{64}$/i;
  const SIG_RE = /^[0-9a-f]{128}$/i;
  const ETH_SIG_RE = /^0x[0-9a-f]{130,}$/i;
  const VOTE_ACT_RE = /^(?:vote|ballot|poll|round|election|referendum|tally)(?:\.|$|_|-)/i;
  const FORBIDDEN_ALLOW_RE = /^(?:cosign\.rule|lock\.|wallet\.|key\.|identity\.)/i;
  const DEFAULT_EXPIRY_MS = 14 * 86400000;
  const RULES_LOCAL_KEY = ["cosign", "rules"];
  const DRAFTS_LOCAL_KEY = ["cosign", "drafts"];
  const ALLOW_LOCAL_KEY = ["cosign", "allow"];
  const USES_LOCAL_KEY = ["cosign", "uses"];
  const KEY_SEEN_KEY = ["cosign", "keySeen"];

  // Bounded work limits against junk `.cosign` floods at public paths
  const MAX_NODE_BYTES = 65536;
  const MAX_RULES_PER_NODE = 32;
  const MAX_NODE_CACHE = 4096;
  const MAX_VERIFY_CACHE = 4096;
  const MAX_CRYPTO_PER_RESOLVE = 64;
  const MAX_CHAIN_DEPTH = 64;
  const HUB_CLAIM_ACTS = new Set(["pkg.publish", "db.claim", "db.write", "*"]);
  const PUB_CLAIM_ACTS = new Set(["db.claim", "db.write", "topic.post", "*"]);

  const L = () => window.LT || {};
  const U = () => L().U;
  const O = () => L().Outer;
  const R = () => L().Rule;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, n || 200);
  const toSegs = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map((x) => String(x).trim()).filter(Boolean);
  const nowMs = () => (U() && typeof U().now === "function" ? U().now() : Date.now());
  const ruleKeyOf = (pathSegs, act) => toSegs(pathSegs).join("/") + ":" + lc(act);

  function mkErr(code, msg) {
    const e = new Error(msg);
    e.code = code;
    return e;
  }
  function assertHostOnly(p, name) {
    if (p && Array.isArray(p._by) && p._by.length) {
      const e = new Error(name + " is host-only and unavailable to sandboxed apps");
      e.name = "PermissionDenied";
      e.code = "host_only";
      throw e;
    }
  }
  function normSignerKey(raw) {
    const s = String(raw == null ? "" : raw).trim();
    if (ADDR_RE.test(s)) return lc(O() && O().assertAddress ? O().assertAddress(s, false) : s);
    if (PUB_RE.test(s)) return lc(s);
    return "";
  }
  function sigShapeOk(signerKey, sig) {
    if (typeof sig !== "string" || !sig) return false;
    return ADDR_RE.test(signerKey) ? ETH_SIG_RE.test(sig.trim()) : SIG_RE.test(sig.trim());
  }
  function randHex(bytes = 16) {
    const b = new Uint8Array(bytes);
    crypto.getRandomValues(b);
    return U().hex(b);
  }
  function assertNotVote(act, body) {
    const a = String(act || "").trim();
    if (VOTE_ACT_RE.test(a)) {
      throw mkErr("not_a_vote", "Use core/round.js for group votes; cosign is only for acts needing specific keys");
    }
    if (body && typeof body === "object" && !Array.isArray(body)) {
      if (body.ballot !== undefined || body.choices !== undefined || body.options !== undefined || body.vote !== undefined) {
        throw mkErr("not_a_vote", "Use core/round.js for ballots/choices; cosign is not a vote");
      }
    }
  }
  function ownDeviceIdOf(k) {
    if (k && k.config && k.config.deviceId) return String(k.config.deviceId);
    if (L().Activity && typeof L().Activity.deviceId === "function") {
      try { const d = L().Activity.deviceId(); if (d) return String(d); } catch {}
    }
    return k && k.id ? k.id.pubHex.slice(0, 8) : "d0";
  }

  function isPublicPath(pathSegs) {
    const s = toSegs(pathSegs);
    return s.length >= 2 && (s[0] === "hub" || s[0] === "topic" || s[0] === "public");
  }

  function claimActsFor(pathSegs, extraAct) {
    const s = toSegs(pathSegs);
    const out = new Set(s[0] === "hub" ? HUB_CLAIM_ACTS : PUB_CLAIM_ACTS);
    if (extraAct) out.add(lc(extraAct));
    return out;
  }

  // ---- Binary SHA-256 Merkle tree for signing a pile of N acts with ONE signature ----
  async function merkleParent(leftHex, rightHex) {
    return U().hex(await U().sha256(U().utf8("eus-cosign-node/1\n" + lc(leftHex) + "\n" + lc(rightHex))));
  }
  async function buildMerkle(digests) {
    const leaves = digests.map((d) => lc(d));
    if (!leaves.length) return { root: ZERO32, branches: [] };
    const layers = [leaves.slice()];
    while (layers[layers.length - 1].length > 1) {
      const prev = layers[layers.length - 1];
      const next = [];
      for (let i = 0; i < prev.length; i += 2) {
        const l = prev[i];
        const r = i + 1 < prev.length ? prev[i + 1] : prev[i];
        next.push(await merkleParent(l, r));
      }
      layers.push(next);
    }
    const root = layers[layers.length - 1][0];
    const branches = leaves.map((_, leafIdx) => {
      const br = [];
      let idx = leafIdx;
      for (let lv = 0; lv < layers.length - 1; lv++) {
        const layer = layers[lv];
        const isRight = (idx & 1) === 1;
        const sibIdx = isRight ? idx - 1 : (idx + 1 < layer.length ? idx + 1 : idx);
        br.push({ side: isRight ? "L" : "R", hash: layer[sibIdx] });
        idx >>= 1;
      }
      return br;
    });
    return { root, branches };
  }
  async function verifyMerkleBranch(leafHex, branch, expectedRoot) {
    if (!HASH_RE.test(lc(leafHex)) || !HASH_RE.test(lc(expectedRoot)) || !Array.isArray(branch)) return false;
    let cur = lc(leafHex);
    for (const step of branch) {
      if (!step || (step.side !== "L" && step.side !== "R") || !HASH_RE.test(lc(step.hash))) return false;
      cur = step.side === "L" ? await merkleParent(step.hash, cur) : await merkleParent(cur, step.hash);
    }
    return cur === lc(expectedRoot);
  }

  // ---- Canonical payloads & signature verification (Ed25519 + secp256k1 hardware/wallet) ----
  function normBaseHashes(raw) {
    if (raw == null) return [];
    const arr = Array.isArray(raw) ? raw : (typeof raw === "string" ? [raw] : []);
    return [...new Set(arr.map(lc).filter((h) => HASH_RE.test(h)))].sort().slice(0, 64);
  }
  function ruleCoreOf(raw) {
    const o = obj(raw);
    const path = toSegs(o.path);
    const act = str(o.act || "", 64);
    const keys = [...new Set((Array.isArray(o.keys) ? o.keys : []).map(normSignerKey).filter(Boolean))].sort();
    const min = Math.floor(Number(o.min));
    const seq = Math.floor(Number(o.seq || 1));
    const prev = lc(o.prev || ZERO32);
    const core = { v: RULE_V, path, act, keys, min, seq, prev };
    const base = normBaseHashes(o.base);
    if (base.length) core.base = base;
    if (o.keyAgeMs != null && Number(o.keyAgeMs) > 0) core.keyAgeMs = Math.floor(Number(o.keyAgeMs));
    if (o.expiryMs != null && Number(o.expiryMs) > 0) core.expiryMs = Math.floor(Number(o.expiryMs));
    return core;
  }
  const rulePayload = (core) => U().utf8(RULE_PREFIX + U().canon(core));
  const actPayload = (a) => U().utf8(ACT_PREFIX + U().canon({
    v: ACT_V, ruleHash: lc(a.ruleHash), path: toSegs(a.path), act: str(a.act, 64), body: a.body, nonce: lc(a.nonce),
  }));
  function formatActStatement(a, digest) {
    return [
      "EUS Cosign Act",
      `Path: /${toSegs(a.path).join("/")}`,
      `Act: ${a.act}`,
      `Rule: 0x${lc(a.ruleHash)}`,
      `Digest: 0x${lc(digest)}`,
      `Nonce: ${lc(a.nonce)}`,
    ].join("\n");
  }
  function formatPileStatement(summary) {
    return [
      "EUS Cosign Pile",
      `Count: ${summary.count}`,
      `Total: ${summary.totalAmount}`,
      `Size: ${summary.totalSize}`,
      `Kind: ${(summary.acts || []).join(", ")}`,
      `Root: 0x${lc(summary.root)}`,
      `Nonce: ${lc(summary.nonce)}`,
    ].join("\n");
  }
  const pilePayload = (summary) => U().utf8(PILE_PREFIX + U().canon(summary));
  const usePayload = (u) => U().utf8(USE_PREFIX + U().canon({
    v: USE_V, ruleKey: u.ruleKey, signer: lc(u.signer), deviceId: u.deviceId, seq: u.seq, amount: u.amount, digest: lc(u.digest), ts: u.ts,
  }));

  async function verifyKeySig(signerKey, readableText, rawBytes, sig) {
    const key = normSignerKey(signerKey);
    if (!key || typeof sig !== "string" || !sig) return false;
    if (ADDR_RE.test(key)) {
      if (!ETH_SIG_RE.test(sig.trim())) return false;
      try {
        const rec = await O().recoverPersonal(readableText, sig.trim());
        return lc(rec) === key;
      } catch { return false; }
    }
    const hs = lc(sig);
    if (!SIG_RE.test(hs)) return false;
    try { return !!(await L().Identity.verify(key, rawBytes, hs)); }
    catch { return false; }
  }

  async function verifyOneActSig(signerKey, actObj, digest, sigEntry) {
    const key = normSignerKey(signerKey);
    if (!key || !sigEntry) return false;
    if (typeof sigEntry === "string") {
      return verifyKeySig(key, formatActStatement(actObj, digest), U().utf8(ACT_PREFIX + lc(digest)), sigEntry);
    }
    if (typeof sigEntry === "object" && sigEntry.t === "merkle" && sigEntry.summary && sigEntry.sig) {
      const sum = sigEntry.summary;
      if (lc(sum.root) !== lc(sigEntry.root)) return false;
      if (!(await verifyMerkleBranch(digest, sigEntry.branch, sum.root))) return false;
      return verifyKeySig(key, formatPileStatement(sum), pilePayload(sum), sigEntry.sig);
    }
    return false;
  }

  function cleanSigsObj(rawSigs, validSet) {
    const out = {};
    for (const [kRaw, sig] of Object.entries(obj(rawSigs))) {
      const nk = normSignerKey(kRaw);
      if (nk && validSet.has(nk) && typeof sig === "string") out[nk] = sig.trim();
    }
    return out;
  }

  /**
   * Verify a cosign rule object.
   * Public paths (/hub, /topic, /public) follow strict SELF-RESTRAINT:
   * - seq=1: NO ownerPub, NO realm authority. Valid ONLY when EVERY key in core.keys has signed it.
   * - seq>1: linked by prev, needs >= prevRule.min valid signatures from prevRule.keys AND every
   *          newly added key (core.keys \ prevRule.keys) MUST also sign so nobody is ever bound without signing.
   * Private realms (!isPublicPath, e.g. bond/*) are explicit & separate:
   * - seq=1: valid when all core.keys signed OR explicit ownerPub signed.
   * - seq>1: needs >= prevRule.min valid signatures from prevRule.keys.
   */
  async function verifyRuleObject(rule, prevRule) {
    if (!rule || typeof rule !== "object") return { ok: false, why: "missing rule" };
    const core = ruleCoreOf(rule);
    const vr = R() && typeof R().validateCosignRule === "function" ? R().validateCosignRule(core) : { ok: true };
    if (!vr.ok) return vr;
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    if (rule.hash && lc(rule.hash) !== hash) return { ok: false, why: "rule hash mismatch" };
    const sigs = obj(rule.sigs);
    const msg = rulePayload(core);
    const txt = `EUS Cosign Rule\nPath: /${core.path.join("/")}\nAct: ${core.act}\nMin: ${core.min}/${core.keys.length}\nSeq: ${core.seq}\nHash: 0x${hash}`;
    const pubPath = isPublicPath(core.path);

    if (core.seq === 1) {
      if (core.prev !== ZERO32) return { ok: false, why: "seq=1 rule must have zero prev" };
      if (pubPath) {
        // Fast syntactic check before any Ed25519 verification: EVERY named key must have a signature entry!
        for (const k of core.keys) {
          const s = sigs[k] || sigs[k.toUpperCase()];
          if (!sigShapeOk(k, s)) {
            return { ok: false, why: `first public rule requires ALL named keys to sign (missing ${k.slice(0, 8)})` };
          }
        }
        const validKeys = new Set();
        for (const k of core.keys) {
          const s = sigs[k] || sigs[k.toUpperCase()];
          if (await verifyKeySig(k, txt, msg, s)) validKeys.add(k);
        }
        if (validKeys.size < core.keys.length) {
          return { ok: false, why: `first public rule requires ALL named keys to sign (${validKeys.size}/${core.keys.length})` };
        }
        // Public rules NEVER carry ownerPub
        return { ok: true, hash, core, rule: Object.assign({}, core, { hash, sigs: cleanSigsObj(sigs, validKeys) }) };
      }

      // Private realm path (explicit & separate from public paths)
      const validKeys = new Set();
      for (const [kRaw, sig] of Object.entries(sigs)) {
        const nk = normSignerKey(kRaw);
        if (!nk || !sigShapeOk(nk, sig)) continue;
        if (await verifyKeySig(nk, txt, msg, sig)) validKeys.add(nk);
      }
      if (!validKeys.size) return { ok: false, why: "rule missing valid signature" };
      const allNamedSigned = core.keys.every((x) => validKeys.has(x));
      const ownerKey = rule.ownerPub ? normSignerKey(rule.ownerPub) : "";
      if (!allNamedSigned && !(ownerKey && validKeys.has(ownerKey))) {
        return { ok: false, why: "private rule requires realm owner or all initial keys" };
      }
      const outRule = Object.assign({}, core, { hash, sigs: cleanSigsObj(sigs, validKeys) });
      if (ownerKey && validKeys.has(ownerKey)) outRule.ownerPub = ownerKey;
      return { ok: true, hash, core, rule: outRule };
    }

    // seq > 1: MUST link by prev and be signed by >= prevRule.min of prevRule.keys
    if (!prevRule) return { ok: false, why: "missing prevRule for seq > 1" };
    if (ruleKeyOf(core.path, core.act) !== ruleKeyOf(prevRule.path, prevRule.act)) {
      return { ok: false, why: "rule path/act does not match prevRule" };
    }
    if (core.prev !== lc(prevRule.hash) || core.seq !== prevRule.seq + 1) {
      return { ok: false, why: "rule seq/prev does not link to prevRule" };
    }
    const prevAllowed = new Set((prevRule.keys || []).map(normSignerKey));
    const addedKeys = pubPath ? core.keys.filter((k) => !prevAllowed.has(k)) : [];
    const checkSet = new Set([...prevAllowed, ...addedKeys]);
    const validKeys = new Set();
    for (const [kRaw, sig] of Object.entries(sigs)) {
      const nk = normSignerKey(kRaw);
      if (!nk || !checkSet.has(nk) || !sigShapeOk(nk, sig)) continue;
      if (await verifyKeySig(nk, txt, msg, sig)) validKeys.add(nk);
    }
    let prevHits = 0;
    for (const pk of prevAllowed) if (validKeys.has(pk)) prevHits++;
    if (prevHits < prevRule.min) {
      return { ok: false, why: `changing rule needs ${prevRule.min} of previous keys (got ${prevHits})` };
    }
    for (const ak of addedKeys) {
      if (!validKeys.has(ak)) {
        return { ok: false, why: `newly added key ${ak.slice(0, 8)} must also sign the rule change` };
      }
    }
    return { ok: true, hash, core, rule: Object.assign({}, core, { hash, sigs: cleanSigsObj(sigs, validKeys) }) };
  }

  /**
   * Pure offline verification of a completed compact cosign claim (`eus.cosign.done/1`).
   * Checks: rule link, path/act/body digest match, non-expired (unless ignoreExp for already-published proofs),
   * key age (when keyAgeMs > 0), and >= rule.min distinct valid signatures from rule.keys (direct or Merkle-pile!).
   */
  async function verifyDone(done, rule, opts) {
    const o = obj(opts);
    const at = o.at != null ? Number(o.at) : nowMs();
    if (!done || typeof done !== "object" || done.v !== DONE_V) return { ok: false, why: "not a cosign done claim" };
    if (!rule || typeof rule !== "object") return { ok: false, why: "missing cosign rule" };
    if (lc(done.ruleHash) !== lc(rule.hash)) return { ok: false, why: "ruleHash mismatch" };
    if (ruleKeyOf(done.path, done.act) !== ruleKeyOf(rule.path, rule.act)) return { ok: false, why: "path or act mismatch (replay rejected)" };
    try { assertNotVote(done.act, done.body); } catch (e) { return { ok: false, why: e.message }; }
    const expectDigest = U().hex(await U().sha256(actPayload(done)));
    if (lc(done.digest) !== expectDigest) return { ok: false, why: "content digest mismatch" };
    if (done.exp) {
      if (done.ts && Number(done.ts) > Number(done.exp)) return { ok: false, why: "expired" };
      if (!o.ignoreExp && at > Number(done.exp)) return { ok: false, why: "expired" };
    }

    const keySeen = obj(o.keySeenAt);
    const keyAgeMs = Number(rule.keyAgeMs) || 0;
    const allowed = new Set((rule.keys || []).map(normSignerKey));
    const sigs = obj(done.sigs);
    const validSigners = [];
    for (const [kRaw, sigEntry] of Object.entries(sigs)) {
      const nk = normSignerKey(kRaw);
      if (!nk || !allowed.has(nk)) continue;
      if (keyAgeMs > 0) {
        const seen = Number(keySeen[nk]);
        if (!seen || (at - seen) < keyAgeMs) continue;
      }
      if (await verifyOneActSig(nk, done, expectDigest, sigEntry)) validSigners.push(nk);
    }
    if (validSigners.length < rule.min) {
      return { ok: false, why: `below minimum (${validSigners.length}/${rule.min})`, validCount: validSigners.length, need: rule.min };
    }
    return { ok: true, validCount: validSigners.length, need: rule.min, signers: validSigners, digest: expectDigest };
  }

  // ---- Per-kernel state & bounded verification caches ----
  const S = new WeakMap();
  const CACHES = new WeakMap(); // ledger -> { nodes: Map(blobHash->parsed), verified: Map(key->result) }

  function cacheFor(ledger) {
    if (!ledger || typeof ledger !== "object") return { nodes: new Map(), verified: new Map() };
    let c = CACHES.get(ledger);
    if (!c) { c = { nodes: new Map(), verified: new Map() }; CACHES.set(ledger, c); }
    return c;
  }
  function putBounded(map, key, val, max) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > max) map.delete(map.keys().next().value);
  }

  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        rules: new Map(),    // ruleKey -> { active, history: Map(hash->rule), contested, pending: Map(hash->rule) }
        drafts: new Map(),   // draftId -> draft
        allows: new Map(),   // ruleKey -> { id, path, act, scope, devices, deviceQuota, cap, maxTotal, maxCount, until, off }
        uses: new Map(),     // ruleKey -> Map(deviceId:seq -> receipt)
        keySeen: {},         // signerKey -> local firstSeenMs
        ready: null,
      };
      S.set(k, s);
    }
    return s;
  }

  async function saveState(k) {
    const s = st(k);
    if (!k || !k.local || typeof k.local.set !== "function") return;
    const rulesObj = {};
    for (const [rk, slot] of s.rules.entries()) {
      rulesObj[rk] = { active: slot.active, history: [...slot.history.values()], contested: !!slot.contested };
    }
    const draftsArr = [...s.drafts.values()].slice(-2000);
    const allowsObj = {};
    for (const [rk, a] of s.allows.entries()) allowsObj[rk] = a;
    const usesObj = {};
    for (const [aid, um] of s.uses.entries()) usesObj[aid] = [...um.values()];
    await Promise.all([
      k.local.set(RULES_LOCAL_KEY, rulesObj).catch(() => {}),
      k.local.set(DRAFTS_LOCAL_KEY, draftsArr).catch(() => {}),
      k.local.set(ALLOW_LOCAL_KEY, allowsObj).catch(() => {}),
      k.local.set(USES_LOCAL_KEY, usesObj).catch(() => {}),
      k.local.set(KEY_SEEN_KEY, s.keySeen).catch(() => {}),
    ]);
  }

  async function loadAll(k) {
    const s = st(k);
    if (!k || !k.local || typeof k.local.get !== "function") return;
    const [rRaw, dRaw, aRaw, uRaw, ksRaw] = await Promise.all([
      k.local.get(RULES_LOCAL_KEY).catch(() => null),
      k.local.get(DRAFTS_LOCAL_KEY).catch(() => null),
      k.local.get(ALLOW_LOCAL_KEY).catch(() => null),
      k.local.get(USES_LOCAL_KEY).catch(() => null),
      k.local.get(KEY_SEEN_KEY).catch(() => null),
    ]);
    if (rRaw && typeof rRaw === "object") {
      for (const [rk, slot] of Object.entries(rRaw)) {
        const hist = new Map();
        for (const hr of (Array.isArray(slot.history) ? slot.history : [])) if (hr && hr.hash) hist.set(lc(hr.hash), hr);
        s.rules.set(rk, { active: slot.active || null, history: hist, contested: !!slot.contested, pending: new Map() });
      }
    }
    if (Array.isArray(dRaw)) for (const dr of dRaw) if (dr && dr.id) s.drafts.set(dr.id, dr);
    if (aRaw && typeof aRaw === "object") for (const [rk, a] of Object.entries(aRaw)) if (a) s.allows.set(rk, a);
    if (uRaw && typeof uRaw === "object") {
      for (const [aid, arr] of Object.entries(uRaw)) {
        const um = new Map();
        for (const rec of (Array.isArray(arr) ? arr : [])) if (rec) um.set(rec.deviceId + ":" + rec.seq, rec);
        s.uses.set(aid, um);
      }
    }
    if (ksRaw && typeof ksRaw === "object") s.keySeen = Object.assign({}, ksRaw);
  }

  function livePeersOf(k) {
    const out = [];
    if (!k || !k.p2p) return out;
    const seen = new Set();
    for (const col of [k.p2p.peers, k.p2p.byPub]) {
      if (!col || typeof col.values !== "function") continue;
      for (const p of col.values()) {
        if (!p || !p.authed || !p.pub) continue;
        const key = lc(p.pub) + ":" + String(p.deviceId || p.sid || "");
        if (!seen.has(key)) { seen.add(key); out.push(p); }
      }
    }
    return out;
  }

  /** Publish a verified rule node beside a public path (`<path>/.cosign`); private paths NEVER write public nodes. */
  async function publishPublicRuleNode(k, pathSegs, act, ruleObj, historyList) {
    if (!isPublicPath(pathSegs) || !k || !k.db || typeof k.db.writeJSON !== "function") return;
    const nodePath = [...toSegs(pathSegs), ".cosign"];
    const me = lc(k.id.pubHex);
    // Merge with THIS signer's own existing `.cosign` claim (never drop our own prior lineages!)
    let existing = null;
    if (k.ledger && typeof k.ledger.at === "function") {
      const ownC = (await k.ledger.at(nodePath).catch(() => [])).filter((c) => lc(c.pub) === me && c.hash).sort((a, b) => b.ts - a.ts)[0];
      if (ownC && ownC.hash) existing = await k.blobs.getJSON(ownC.hash).catch(() => null);
    }
    const rules = Object.assign({}, existing && existing.rules ? existing.rules : {});
    const history = Object.assign({}, existing && existing.history ? existing.history : {});
    const ak = lc(act);
    const prevHist = Array.isArray(history[ak]) ? history[ak] : [];
    const byH = new Map();
    for (const hr of prevHist) if (hr && hr.hash) byH.set(lc(hr.hash), hr);
    for (const hr of (Array.isArray(historyList) ? historyList : [ruleObj])) if (hr && hr.hash) byH.set(lc(hr.hash), hr);
    if (ruleObj && ruleObj.hash) byH.set(lc(ruleObj.hash), ruleObj);
    rules[ak] = ruleObj;
    history[ak] = [...byH.values()].slice(-MAX_RULES_PER_NODE);
    await k.db.writeJSON(nodePath, { v: NODE_V, rules, history, ts: nowMs() }, { kind: "cosign-rule" }).catch(() => {});
  }

  function kernelOf(kOrCtx) {
    if (!kOrCtx || typeof kOrCtx !== "object") return null;
    if (kOrCtx._cosignKernel) return kOrCtx._cosignKernel;
    if (kOrCtx.trust && kOrCtx.trust._cosignKernel) return kOrCtx.trust._cosignKernel;
    if (kOrCtx.svc && kOrCtx.local) return kOrCtx;
    return null;
  }

  /** Fast parse & structural pre-filter of one `.cosign` blob (cached by content hash!). */
  async function parseCosignNodeBlob(blobs, cache, blobHash) {
    const bh = lc(blobHash);
    if (!HASH_RE.test(bh)) return null;
    if (cache.nodes.has(bh)) return cache.nodes.get(bh);
    let raw = null;
    try { raw = await blobs.get(bh); } catch { raw = null; }
    if (!raw || raw.length > MAX_NODE_BYTES) {
      putBounded(cache.nodes, bh, null, MAX_NODE_CACHE);
      return null;
    }
    let doc = null;
    try { doc = JSON.parse(U().text(raw)); } catch { doc = null; }
    if (!doc || typeof doc !== "object" || doc.v !== NODE_V) {
      putBounded(cache.nodes, bh, null, MAX_NODE_CACHE);
      return null;
    }
    // Extract up to MAX_RULES_PER_NODE structurally valid rule candidates grouped by lowercase act
    const byAct = new Map();
    let count = 0;
    const addRaw = (actKey, r) => {
      if (count >= MAX_RULES_PER_NODE || !r || typeof r !== "object" || Array.isArray(r)) return;
      if (r.v !== RULE_V || !Array.isArray(r.keys) || !r.keys.length || r.keys.length > 64) return;
      const ak = lc(r.act || actKey);
      if (!ak) return;
      let arr = byAct.get(ak);
      if (!arr) { arr = []; byAct.set(ak, arr); }
      arr.push(r);
      count++;
    };
    if (doc.history && typeof doc.history === "object") {
      for (const [ak, list] of Object.entries(doc.history)) {
        if (Array.isArray(list)) for (const r of list) addRaw(ak, r);
      }
    }
    if (doc.rules && typeof doc.rules === "object") {
      for (const [ak, r] of Object.entries(doc.rules)) {
        if (Array.isArray(r)) for (const x of r) addRaw(ak, x);
        else addRaw(ak, r);
      }
    }
    putBounded(cache.nodes, bh, byAct, MAX_NODE_CACHE);
    return byAct;
  }

  function sigsFingerprint(sigs) {
    const o = obj(sigs);
    return Object.keys(o).map(lc).sort().map((k) => k + ":" + String(o[k] || "").slice(0, 24)).join("|");
  }

  /**
   * Discover & cryptographically verify ALL active rule lineages for `pathIn` matching `acts`.
   *
   * Security & cost guarantees:
   * - NO single-root / lowest-hash selection (immune to hash-grinding & laxer second-rule escape!).
   * - Public `.cosign` ledger claims REQUIRE `c.pub` (already Ed25519-verified by ledger.merge) to be
   *   a signer in `r.sigs` (stops 1,000 sybil forged rules naming real maintainers with ZERO Ed25519 calls!).
   * - When `opts.relevantPubs` is supplied, lineages whose keys never touch `relevantPubs` are skipped
   *   BEFORE any Ed25519 check (stops 1,000 sybil self-rules `[sybil_i]` with ZERO Ed25519 calls!).
   * - Verified rule verdicts are memoized by `(prevHash, ruleHash, sigsFingerprint)` in a bounded cache,
   *   and uncached crypto verifications per call are capped by `MAX_CRYPTO_PER_RESOLVE`.
   */
  async function resolveRulesForPath(kOrCtx, pathIn, opts) {
    const pathSegs = toSegs(pathIn);
    if (!pathSegs.length || pathSegs[pathSegs.length - 1] === ".cosign") return [];
    const pubPath = isPublicPath(pathSegs);
    const o = obj(opts);
    const actsSet = o.acts instanceof Set
      ? o.acts
      : (o.act ? new Set([lc(o.act)]) : claimActsFor(pathSegs));
    const relevant = o.relevantPubs instanceof Set && o.relevantPubs.size ? o.relevantPubs : null;
    const pathStr = pathSegs.join("/");
    const k = kernelOf(kOrCtx);
    const ledger = (k && k.ledger) || (kOrCtx && kOrCtx.ledger) || null;
    const blobs = (k && k.blobs) || (kOrCtx && kOrCtx.blobs) || null;
    const cache = cacheFor(ledger);

    const candidates = []; // { rule, act, priority, fromLocal }
    if (k) {
      const s = st(k);
      for (const act of actsSet) {
        const slot = s.rules.get(pathStr + ":" + act);
        if (!slot) continue;
        if (slot.active) candidates.push({ rule: slot.active, act, priority: 0, fromLocal: true });
        for (const hr of slot.history.values()) candidates.push({ rule: hr, act, priority: 0, fromLocal: true });
      }
    }

    if (pubPath && ledger && blobs && typeof ledger.at === "function") {
      const nodePath = [...pathSegs, ".cosign"];
      const claims = await ledger.at(nodePath).catch(() => []);
      if (claims.length) {
        // Keep only latest non-empty claim per author pub
        const latestByAuthor = new Map();
        for (const c of claims) {
          if (!c || !c.hash || !c.pub) continue;
          const cp = lc(c.pub);
          const prev = latestByAuthor.get(cp);
          if (!prev || c.ts > prev.ts) latestByAuthor.set(cp, c);
        }
        // Two-pass ordering: authors in `relevantPubs` FIRST (priority 1), others second (priority 2)
        const orderedClaims = [...latestByAuthor.values()].sort((a, b) => {
          const ra = relevant && relevant.has(lc(a.pub)) ? 0 : 1;
          const rb = relevant && relevant.has(lc(b.pub)) ? 0 : 1;
          return ra - rb;
        });

        for (const c of orderedClaims) {
          const cPub = lc(c.pub);
          const byAct = await parseCosignNodeBlob(blobs, cache, c.hash);
          if (!byAct) continue;
          for (const act of actsSet) {
            const list = byAct.get(act);
            if (!list) continue;
            for (const r of list) {
              if (!r || typeof r !== "object") continue;
              if (toSegs(r.path).join("/") !== pathStr) continue;
              const rSigs = obj(r.sigs);
              // AUTHOR CHECK: the ledger claim signer cPub MUST be one of the rule's own signers in r.sigs!
              const ownSig = rSigs[cPub] || rSigs[cPub.toUpperCase()];
              if (!sigShapeOk(cPub, ownSig)) continue;
              const seq = Math.floor(Number(r.seq || 0));
              if (seq === 1) {
                const keys = (Array.isArray(r.keys) ? r.keys : []).map(normSignerKey).filter(Boolean);
                if (!keys.includes(cPub)) continue;
                // Syntactic check: EVERY named key must have a signature string before any crypto!
                let allHaveSig = true;
                for (const kk of keys) {
                  if (!sigShapeOk(kk, rSigs[kk] || rSigs[kk.toUpperCase()])) { allHaveSig = false; break; }
                }
                if (!allHaveSig) continue;
                // Relevance check: skip seq=1 roots that bind NONE of `relevantPubs` (0 Ed25519 work!)
                if (relevant && !keys.some((kk) => relevant.has(kk))) continue;
              }
              const prio = relevant && relevant.has(cPub) ? 1 : 2;
              candidates.push({ rule: r, act, priority: prio, fromLocal: false });
            }
          }
        }
      }
    }

    if (!candidates.length) return [];
    candidates.sort((a, b) => a.priority - b.priority);

    let cryptoUsed = 0;
    const verifyCached = async (r, prevRule) => {
      const prevH = prevRule ? lc(prevRule.hash) : ZERO32;
      const core = ruleCoreOf(r);
      const rkStr = prevH + "|" + U().canon(core) + "|" + sigsFingerprint(r.sigs) + "|" + (r.ownerPub ? lc(r.ownerPub) : "");
      if (cache.verified.has(rkStr)) return cache.verified.get(rkStr);
      if (cryptoUsed >= MAX_CRYPTO_PER_RESOLVE) return { ok: false, why: "budget" };
      cryptoUsed++;
      const res = await verifyRuleObject(r, prevRule);
      putBounded(cache.verified, rkStr, res, MAX_VERIFY_CACHE);
      return res;
    };

    // 1. Collect ALL verified seq=1 roots (NO lowest-hash picking — every valid lineage stands!)
    const verifiedByHash = new Map();
    const roots = [];
    for (const item of candidates) {
      if (Math.floor(Number(item.rule.seq || 0)) !== 1) continue;
      const v = await verifyCached(item.rule, null);
      if (v.ok && !verifiedByHash.has(v.hash)) {
        verifiedByHash.set(v.hash, v.rule);
        roots.push(v.rule);
      }
    }
    if (!roots.length) return [];

    // 2. For every lineage, walk forward along verified seq+1 / prev links to find ALL active tips!
    const childrenByPrev = new Map();
    for (const item of candidates) {
      const seq = Math.floor(Number(item.rule.seq || 0));
      if (seq <= 1) continue;
      const prevH = lc(item.rule.prev || "");
      if (!HASH_RE.test(prevH)) continue;
      let arr = childrenByPrev.get(prevH);
      if (!arr) { arr = []; childrenByPrev.set(prevH, arr); }
      arr.push(item.rule);
    }

    const activeTips = new Map();
    const queue = roots.map((r) => ({ rule: r, depth: 0 }));
    const visited = new Set(roots.map((r) => r.hash));

    while (queue.length) {
      const { rule: cur, depth } = queue.shift();
      const candKids = depth < MAX_CHAIN_DEPTH ? (childrenByPrev.get(cur.hash) || []) : [];
      const validKids = [];
      for (const kr of candKids) {
        if (Math.floor(Number(kr.seq || 0)) !== cur.seq + 1) continue;
        const v = await verifyCached(kr, cur);
        if (v.ok) {
          verifiedByHash.set(v.hash, v.rule);
          validKids.push(v.rule);
        }
      }
      if (!validKids.length) {
        activeTips.set(cur.hash, cur);
      } else {
        for (const vk of validKids) {
          if (!visited.has(vk.hash)) {
            visited.add(vk.hash);
            queue.push({ rule: vk, depth: depth + 1 });
          }
        }
      }
    }

    // Converge local cache silently for kernel (without discarding other lineages!)
    const tipsList = [...activeTips.values()];
    if (k && tipsList.length) {
      const s = st(k);
      const at = o.at != null ? Number(o.at) : nowMs();
      for (const tip of tipsList) {
        const rk = ruleKeyOf(tip.path, tip.act);
        let slot = s.rules.get(rk);
        if (!slot) { slot = { active: null, history: new Map(), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
        for (const vr of verifiedByHash.values()) {
          if (ruleKeyOf(vr.path, vr.act) === rk) slot.history.set(vr.hash, vr);
        }
        if (!slot.active || (lc(tip.prev) === lc(slot.active.hash) && tip.seq > slot.active.seq)) {
          slot.active = tip;
        }
        for (const kk of tip.keys) if (!s.keySeen[kk]) s.keySeen[kk] = at;
      }
    }
    return tipsList;
  }

  /** Return all active rules at `(path, act)` that bind `pubHex`. */
  async function resolveRulesBinding(kOrCtx, pathIn, actIn, pubIn, opts) {
    const pub = normSignerKey(pubIn);
    if (!pub) return [];
    const rules = await resolveRulesForPath(kOrCtx, pathIn, Object.assign({}, obj(opts), {
      acts: new Set([lc(actIn), "*"]),
      relevantPubs: new Set([pub]),
    }));
    return rules.filter((r) => Array.isArray(r.keys) && r.keys.includes(pub));
  }

  /** Convenience lookup: returns the first active rule binding `me` (or first active rule on private paths). */
  async function resolveRule(k, pathIn, actIn, opts) {
    const pathSegs = toSegs(pathIn);
    const act = lc(actIn);
    const me = k && k.id ? lc(k.id.pubHex) : "";
    if (!isPublicPath(pathSegs)) {
      const slot = st(k).rules.get(ruleKeyOf(pathSegs, act));
      return slot && slot.active ? slot.active : null;
    }
    const all = await resolveRulesForPath(k, pathSegs, Object.assign({}, obj(opts), { acts: new Set([act]) }));
    if (!all.length) return null;
    if (me) {
      const mine = all.find((r) => r.keys.includes(me));
      if (mine) return mine;
    }
    return all[0];
  }

  function extractProofsFromMeta(metaObj) {
    if (!metaObj || typeof metaObj !== "object") return [];
    const out = [];
    if (Array.isArray(metaObj.cosign)) {
      for (const x of metaObj.cosign) if (x && typeof x === "object") out.push(x);
    } else if (metaObj.cosign && typeof metaObj.cosign === "object") {
      out.push(metaObj.cosign);
    }
    if (Array.isArray(metaObj.cosigns)) {
      for (const x of metaObj.cosigns) if (x && typeof x === "object") out.push(x);
    }
    return out;
  }

  function proofMatchesClaimHash(done, claimHash) {
    if (!done || !done.body || typeof done.body !== "object") return false;
    const h = lc(done.body.srcHash || done.body.hash || "");
    return HASH_RE.test(h) && h === lc(claimHash);
  }

  /**
   * THE ONE FUNCTION deciding whether a claim `c` at `path` counts.
   * Used by trust._tally / trust.best, pathdb, pkg.versions, pkg.rising, pkg.updates, pkg.status, about.standing!
   *
   * Self-restraint rule:
   * - Claims by anybody NOT named in any active rule at `path` are UNTOUCHED -> `{ ok: true, bound: false }`.
   * - Claims by a bound key MUST satisfy EVERY active rule binding that key at `path`:
   *   either exact `claim.hash` is listed in `rule.base` (NO clocks!), OR a verified `eus.cosign.done/1`
   *   proof for `rule` binds `claim.hash`. Otherwise ignored as if never made -> `{ ok: false, bound: true }`.
   */
  async function claimCounts(kOrCtx, pathIn, claim, opts) {
    if (!claim || !claim.hash) return { ok: false, bound: false, why: "no_hash" };
    const pathSegs = toSegs(pathIn);
    if (!isPublicPath(pathSegs) || pathSegs[pathSegs.length - 1] === ".cosign") {
      return { ok: true, bound: false };
    }
    const pub = normSignerKey(claim.pub);
    if (!pub) return { ok: true, bound: false };
    const o = obj(opts);
    const activeRules = Array.isArray(o._resolvedRules)
      ? o._resolvedRules
      : await resolveRulesForPath(kOrCtx, pathSegs, {
        acts: o.acts || claimActsFor(pathSegs, o.act),
        relevantPubs: new Set([pub]),
        at: o.at,
      });
    const binding = activeRules.filter((r) => Array.isArray(r.keys) && r.keys.includes(pub));
    if (!binding.length) return { ok: true, bound: false };

    const ch = lc(claim.hash);
    const k = kernelOf(kOrCtx);
    const blobs = (k && k.blobs) || (kOrCtx && kOrCtx.blobs) || null;
    const keySeenAt = k ? st(k).keySeen : {};
    const at = o.at != null ? Number(o.at) : nowMs();

    // Read candidate cosign proofs from claim.meta (and optional sibling proofs for the EXACT same claim.hash)
    let proofs = null;
    const getProofs = async () => {
      if (proofs !== null) return proofs;
      proofs = [];
      if (claim.meta && blobs && typeof blobs.getJSON === "function") {
        const m = await blobs.getJSON(claim.meta).catch(() => null);
        proofs.push(...extractProofsFromMeta(m));
      }
      if (o._siblingProofsByHash && o._siblingProofsByHash.has(ch)) {
        for (const p of o._siblingProofsByHash.get(ch)) proofs.push(p);
      }
      return proofs;
    };

    // EVERY active rule binding `pub` must be satisfied (second rule never replaces first!)
    for (const rule of binding) {
      if (Array.isArray(rule.base) && rule.base.includes(ch)) continue;
      const list = await getProofs();
      let satisfied = false;
      for (const done of list) {
        if (!done || lc(done.ruleHash) !== lc(rule.hash)) continue;
        if (!proofMatchesClaimHash(done, ch)) continue;
        const vr = await verifyDone(done, rule, { at, keySeenAt, ignoreExp: true });
        if (vr.ok) { satisfied = true; break; }
      }
      if (!satisfied) {
        return { ok: false, bound: true, ruleHash: rule.hash, why: "missing_cosign" };
      }
    }
    return { ok: true, bound: true, rules: binding.map((r) => r.hash) };
  }

  /** Batch wrapper over THE ONE `claimCounts` function — resolves `<path>/.cosign` once per path! */
  async function filterClaims(kOrCtx, pathIn, claims, opts) {
    if (!Array.isArray(claims) || !claims.length) return [];
    const pathSegs = toSegs(pathIn);
    if (!isPublicPath(pathSegs) || pathSegs[pathSegs.length - 1] === ".cosign") return claims;
    const o = obj(opts);
    const relevantPubs = new Set();
    for (const c of claims) {
      if (c && c.hash && c.pub) {
        const p = normSignerKey(c.pub);
        if (p) relevantPubs.add(p);
      }
    }
    if (!relevantPubs.size) return claims;
    const activeRules = await resolveRulesForPath(kOrCtx, pathSegs, {
      acts: o.acts || claimActsFor(pathSegs, o.act),
      relevantPubs,
      at: o.at,
    });
    if (!activeRules.length) return claims;

    // Pre-collect any meta.cosign proofs on claims at this path grouped by exact c.hash
    // (so a co-signer endorsing the exact same hash without repeating metaHash still counts!).
    const k = kernelOf(kOrCtx);
    const blobs = (k && k.blobs) || (kOrCtx && kOrCtx.blobs) || null;
    const siblingProofsByHash = new Map();
    if (blobs && typeof blobs.getJSON === "function") {
      const seenMeta = new Set();
      for (const c of claims) {
        if (!c || !c.hash || !c.meta) continue;
        const mk = lc(c.hash) + ":" + lc(c.meta);
        if (seenMeta.has(mk)) continue;
        seenMeta.add(mk);
        const m = await blobs.getJSON(c.meta).catch(() => null);
        const ps = extractProofsFromMeta(m);
        if (ps.length) {
          let arr = siblingProofsByHash.get(lc(c.hash));
          if (!arr) { arr = []; siblingProofsByHash.set(lc(c.hash), arr); }
          arr.push(...ps);
        }
      }
    }

    const out = [];
    for (const c of claims) {
      if (!c) continue;
      if (!c.hash) { out.push(c); continue; } // preserve empty-hash revoke claims
      const r = await claimCounts(kOrCtx, pathSegs, c, Object.assign({}, o, {
        _resolvedRules: activeRules,
        _siblingProofsByHash: siblingProofsByHash,
      }));
      if (r.ok) out.push(c);
    }
    return out;
  }

  function activeRule(k, path, act) {
    const slot = st(k).rules.get(ruleKeyOf(path, act));
    return slot && slot.active ? slot.active : null;
  }

  function ruleByHashLocal(k, path, act, hash) {
    const slot = st(k).rules.get(ruleKeyOf(path, act));
    if (!slot) return null;
    const h = lc(hash);
    if (slot.history.has(h)) return slot.history.get(h);
    if (slot.active && lc(slot.active.hash) === h) return slot.active;
    return null;
  }

  function broadcastToRuleSigners(k, rule, frame) {
    if (!rule) return;
    const targets = new Set((rule.keys || []).map(normSignerKey));
    const me = lc(k.id.pubHex);
    for (const p of livePeersOf(k)) {
      if (typeof p.send !== "function") continue;
      const pub = lc(p.pub);
      if (targets.has(pub) || pub === me) {
        try { p.send(frame); } catch {}
      }
    }
  }

  async function ingestDraft(k, rawDraft, atIn, ruleOpt) {
    const s = st(k);
    if (!rawDraft || typeof rawDraft !== "object" || !rawDraft.id) return null;
    const rk = ruleKeyOf(rawDraft.path, rawDraft.act);
    const rule = ruleOpt || ruleByHashLocal(k, rawDraft.path, rawDraft.act, rawDraft.ruleHash) || activeRule(k, rawDraft.path, rawDraft.act);
    if (!rule || lc(rawDraft.ruleHash) !== lc(rule.hash)) return null;
    const expectDigest = U().hex(await U().sha256(actPayload(rawDraft)));
    if (lc(rawDraft.digest) !== expectDigest) return null;
    const at = atIn != null ? Number(atIn) : nowMs();

    const cur = s.drafts.get(rawDraft.id) || {
      id: str(rawDraft.id, 64),
      ruleKey: rk,
      ruleHash: rule.hash,
      path: toSegs(rawDraft.path),
      act: str(rawDraft.act, 64),
      body: rawDraft.body,
      amount: Number(rawDraft.amount) || 0,
      size: Number(rawDraft.size) || Buffer.byteLength(JSON.stringify(rawDraft.body || {}), "utf8"),
      nonce: lc(rawDraft.nonce),
      digest: expectDigest,
      createdAt: Number(rawDraft.createdAt) || at,
      exp: Number(rawDraft.exp) || ((Number(rawDraft.createdAt) || at) + (rule.expiryMs || DEFAULT_EXPIRY_MS)),
      sigs: {},
      status: "draft",
      done: null,
    };

    const allowed = new Set(rule.keys.map(normSignerKey));
    for (const [kRaw, sigEntry] of Object.entries(obj(rawDraft.sigs))) {
      const nk = normSignerKey(kRaw);
      if (!nk || !allowed.has(nk) || cur.sigs[nk]) continue;
      if (await verifyOneActSig(nk, cur, expectDigest, sigEntry)) cur.sigs[nk] = sigEntry;
    }

    if (cur.status !== "done" && (!cur.exp || at <= cur.exp)) {
      const candidate = {
        v: DONE_V, ruleHash: rule.hash, path: cur.path, act: cur.act,
        digest: cur.digest, body: cur.body, nonce: cur.nonce, exp: cur.exp,
        sigs: Object.assign({}, cur.sigs), ts: at,
      };
      const v = await verifyDone(candidate, rule, { at, keySeenAt: s.keySeen });
      if (v.ok) {
        cur.status = "done";
        cur.done = candidate;
      }
    }
    s.drafts.set(cur.id, cur);
    return cur;
  }

  // ---- Host-only Service Operations ----
  async function cosignRule(k, p) {
    const o = obj(p);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();

    // Read-only lookup: cosign.rule({ path, act }) with no keys/importRule/approveRule
    if (!o.keys && !o.importRule && !o.approveRule) {
      if (o.path && o.act) {
        const pathSegs = toSegs(o.path);
        const slot = s.rules.get(ruleKeyOf(pathSegs, o.act));
        const all = isPublicPath(pathSegs) ? await resolveRulesForPath(k, pathSegs, { acts: new Set([lc(o.act)]), at }) : (slot && slot.active ? [slot.active] : []);
        return { ok: true, rule: (slot && slot.active) || all[0] || null, rules: all, contested: !!(slot && slot.contested) };
      }
      return { ok: true, rules: [...s.rules.values()].map((x) => x.active).filter(Boolean) };
    }

    assertHostOnly(p, "cosign.rule");
    const me = lc(k.id.pubHex);

    // Import an already-signed rule (or test rule change race!)
    if (o.importRule) {
      const imp = o.importRule;
      const rk = ruleKeyOf(imp.path, imp.act);
      let slot = s.rules.get(rk);
      if (!slot) { slot = { active: null, history: new Map(), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
      const prev = imp.seq > 1 ? (slot.history.get(lc(imp.prev)) || slot.active) : null;
      const vr = await verifyRuleObject(imp, prev);
      if (!vr.ok) throw mkErr("bad_rule", vr.why || "invalid cosign rule");
      for (const kk of vr.core.keys) if (!s.keySeen[kk]) s.keySeen[kk] = at;

      const conflict = [...slot.history.values()].find((r) => r.seq === vr.core.seq && r.prev === vr.core.prev && r.hash !== vr.hash && vr.core.seq > 1);
      slot.history.set(vr.hash, vr.rule);
      if (conflict) {
        slot.contested = true;
      } else if (!slot.active || (vr.core.seq > slot.active.seq && lc(vr.core.prev) === lc(slot.active.hash))) {
        slot.active = vr.rule;
        slot.contested = false;
      }
      await saveState(k);
      // If I am a signer of this verified public rule, mirror it to `<path>/.cosign` under my pub too
      // so a single stolen key overwriting its own `.cosign` claim cannot hide the rule!
      if (isPublicPath(vr.core.path) && vr.core.keys.includes(me)) {
        await publishPublicRuleNode(k, vr.core.path, vr.core.act, vr.rule, [...slot.history.values()]);
      }
      return { ok: true, rule: slot.active, imported: vr.rule, contested: slot.contested };
    }

    // Approve a proposed rule (BOTH seq=1 public multi-signer rule AND seq>1 rule change!)
    if (o.approveRule) {
      const prop = obj(o.approveRule);
      const core = ruleCoreOf(prop);
      const rk = ruleKeyOf(core.path, core.act);
      let slot = s.rules.get(rk);
      const pubPath = isPublicPath(core.path);

      if (core.seq === 1) {
        if (!core.keys.includes(me)) throw mkErr("unauthorized", "not a named signer of this rule");
        const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
        const msg = rulePayload(core);
        const sig = U().hex(await k.id.sign(msg));
        const merged = Object.assign({}, core, { hash, sigs: Object.assign({}, obj(prop.sigs), { [me]: sig }) });
        const vr = await verifyRuleObject(merged, null);
        if (!vr.ok) {
          return { ok: true, pending: true, got: Object.keys(merged.sigs).length, need: core.keys.length, rule: merged, why: vr.why };
        }
        for (const kk of vr.core.keys) if (!s.keySeen[kk]) s.keySeen[kk] = at;
        if (!slot) { slot = { active: null, history: new Map(), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
        slot.history.set(vr.hash, vr.rule);
        if (!slot.active) slot.active = vr.rule;
        await saveState(k);
        if (pubPath) await publishPublicRuleNode(k, vr.core.path, vr.core.act, vr.rule, [...slot.history.values()]);
        broadcastToRuleSigners(k, vr.rule, { t: "cosign.rule", rule: vr.rule, at });
        return { ok: true, pending: false, rule: vr.rule };
      }

      // seq > 1 approval
      const prev = o.prevRule || (slot && (slot.history.get(lc(core.prev)) || slot.active));
      if (!prev) throw mkErr("no_rule", "no previous rule to approve against");
      const canSign = prev.keys.includes(me) || (pubPath && core.keys.includes(me));
      if (!canSign) throw mkErr("unauthorized", "not a signer of the previous rule");
      const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
      const msg = rulePayload(core);
      const sig = U().hex(await k.id.sign(msg));
      const merged = Object.assign({}, core, { hash, sigs: Object.assign({}, obj(prop.sigs), { [me]: sig }) });
      const vr = await verifyRuleObject(merged, prev);
      if (!vr.ok) return { ok: true, pending: true, rule: merged, why: vr.why };
      if (!slot) { slot = { active: prev, history: new Map([[prev.hash, prev]]), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
      slot.history.set(vr.hash, vr.rule);
      slot.active = vr.rule;
      await saveState(k);
      if (pubPath) await publishPublicRuleNode(k, vr.core.path, vr.core.act, vr.rule, [...slot.history.values()]);
      broadcastToRuleSigners(k, vr.rule, { t: "cosign.rule", rule: vr.rule, at });
      return { ok: true, pending: false, rule: vr.rule };
    }

    // Create first rule (seq=1) or propose rule change (seq>1)
    assertNotVote(o.act, null);
    const path = toSegs(o.path);
    const act = str(o.act, 64);
    const pubPath = isPublicPath(path);
    const rk = ruleKeyOf(path, act);
    let slot = s.rules.get(rk);
    const prev = o.prevRule || (o.propose && slot && slot.active) || (!pubPath && slot && slot.active) || null;
    // On a public path, if caller is ALREADY bound by an active rule and did not pass propose:true or newLineage:true, refuse single-key change!
    if (pubPath && !o.propose && !o.newLineage && slot && slot.active && slot.active.keys.includes(me)) {
      throw mkErr("needs_cosign", `Changing an active cosign rule requires ${slot.active.min} of previous keys (pass propose:true)`);
    }
    if (!pubPath && prev && !o.propose) {
      throw mkErr("needs_cosign", `Changing an active cosign rule requires ${prev.min} of previous keys (pass propose:true)`);
    }
    const core = ruleCoreOf({
      path, act, keys: o.keys, min: o.min, base: o.base,
      keyAgeMs: o.keyAgeMs, expiryMs: o.expiryMs,
      seq: prev ? prev.seq + 1 : 1,
      prev: prev ? prev.hash : ZERO32,
    });
    const vrShape = R().validateCosignRule(core);
    if (!vrShape.ok) throw mkErr("bad_rule", vrShape.why);
    if (pubPath && !prev && !core.keys.includes(me)) {
      throw mkErr("unauthorized", "a public self-restraint rule can only be signed by a key it names");
    }
    const hash = U().hex(await U().sha256(U().utf8(U().canon(core))));
    const msg = rulePayload(core);
    const sig = U().hex(await k.id.sign(msg));
    const sigs = Object.assign({}, obj(o.sigs), { [me]: sig });
    const ruleObj = Object.assign({}, core, { hash, sigs });
    if (!pubPath && !prev) ruleObj.ownerPub = me; // private realm explicit owner path ONLY!

    if (prev) {
      const vr = await verifyRuleObject(ruleObj, prev);
      if (!vr.ok) return { ok: true, pending: true, rule: ruleObj };
      if (!slot) { slot = { active: prev, history: new Map([[prev.hash, prev]]), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
      slot.history.set(vr.hash, vr.rule);
      slot.active = vr.rule;
      await saveState(k);
      if (pubPath) await publishPublicRuleNode(k, vr.core.path, vr.core.act, vr.rule, [...slot.history.values()]);
      return { ok: true, pending: false, rule: vr.rule };
    }

    const vr1 = await verifyRuleObject(ruleObj, null);
    if (!vr1.ok) {
      // On a public path, multi-key seq=1 returns pending until EVERY named key approves!
      if (pubPath) {
        return { ok: true, pending: true, got: Object.keys(sigs).length, need: core.keys.length, rule: ruleObj, why: vr1.why };
      }
      throw mkErr("bad_rule", vr1.why);
    }
    for (const kk of core.keys) if (!s.keySeen[kk]) s.keySeen[kk] = at;
    if (!slot) { slot = { active: null, history: new Map(), contested: false, pending: new Map() }; s.rules.set(rk, slot); }
    slot.history.set(vr1.hash, vr1.rule);
    if (!slot.active) slot.active = vr1.rule;
    await saveState(k);
    if (pubPath) await publishPublicRuleNode(k, vr1.core.path, vr1.core.act, vr1.rule, [...slot.history.values()]);
    broadcastToRuleSigners(k, vr1.rule, { t: "cosign.rule", rule: vr1.rule, at });
    return { ok: true, pending: false, rule: vr1.rule };
  }

  async function cosignStart(k, p) {
    const o = obj(p);
    assertNotVote(o.act, o.body);
    const path = toSegs(o.path);
    const act = str(o.act, 64);
    const rule = o.rule || activeRule(k, path, act) || (await resolveRule(k, path, act));
    if (!rule) throw mkErr("no_rule", `No cosign rule on /${path.join("/")} for ${act}`);
    const at = o.at != null ? Number(o.at) : nowMs();
    const nonce = o.nonce ? lc(o.nonce) : randHex(16);
    const base = { ruleHash: rule.hash, path, act, body: o.body != null ? o.body : {}, nonce };
    const digest = U().hex(await U().sha256(actPayload(base)));
    const id = digest.slice(0, 24);
    const expiryMs = o.expiryMs != null ? Math.max(1, Number(o.expiryMs)) : (rule.expiryMs || DEFAULT_EXPIRY_MS);
    const draft = {
      id, ruleKey: ruleKeyOf(path, act), ruleHash: rule.hash,
      path, act, body: base.body,
      amount: Number(o.amount != null ? o.amount : (base.body && base.body.amount)) || 0,
      size: Number(o.size) || Buffer.byteLength(JSON.stringify(base.body), "utf8"),
      nonce, digest, createdAt: at, exp: at + expiryMs,
      sigs: {}, status: "draft", done: null,
    };

    const me = lc(k.id.pubHex);
    const isApp = !!(p && Array.isArray(p._by) && p._by.length);
    if (!isApp && o.sign !== false && rule.keys.includes(me)) {
      draft.sigs[me] = U().hex(await k.id.sign(U().utf8(ACT_PREFIX + digest)));
    }

    const stored = await ingestDraft(k, draft, at, rule);
    await saveState(k);
    broadcastToRuleSigners(k, rule, { t: "cosign.draft", draft: stored, at });
    return {
      ok: true,
      id: stored.id,
      status: stored.status,
      got: Object.keys(stored.sigs).length,
      need: rule.min,
      draft: stored,
      done: stored.done,
    };
  }

  function sumAllowUsage(k, ruleKey) {
    const um = st(k).uses.get(ruleKey);
    let total = 0, count = 0, myTotal = 0, myCount = 0, maxSeq = 0;
    const myDev = ownDeviceIdOf(k);
    if (um) {
      for (const rec of um.values()) {
        const amt = Number(rec.amount) || 0;
        total += amt;
        count++;
        if (rec.deviceId === myDev) {
          myTotal += amt;
          myCount++;
          if (rec.seq > maxSeq) maxSeq = rec.seq;
        }
      }
    }
    return { total, count, myTotal, myCount, mySeq: maxSeq };
  }

  async function cosignAllow(k, p) {
    assertHostOnly(p, "cosign.allow");
    const o = obj(p);
    const s = st(k);
    if (o.importAllow && typeof o.importAllow === "object") {
      const imp = o.importAllow;
      const rk = ruleKeyOf(imp.path, imp.act);
      s.allows.set(rk, structuredClone(imp));
      await saveState(k);
      return { ok: true, allow: imp };
    }
    const path = toSegs(o.path);
    const act = str(o.act, 64);
    if (FORBIDDEN_ALLOW_RE.test(act)) {
      throw mkErr("forbidden_allow", `Pre-approval is NEVER allowed for ${act} (rules and keys always require explicit press)`);
    }
    const rk = ruleKeyOf(path, act);
    if (o.off === true) {
      const prev = s.allows.get(rk);
      if (prev) { prev.off = true; s.allows.set(rk, prev); }
      await saveState(k);
      const me = lc(k.id.pubHex);
      for (const peer of livePeersOf(k)) {
        if (lc(peer.pub) === me && typeof peer.send === "function") {
          try { peer.send({ t: "cosign.allow.off", ruleKey: rk, at: o.at || nowMs() }); } catch {}
        }
      }
      return { ok: true, off: true, ruleKey: rk };
    }
    const myDev = ownDeviceIdOf(k);
    const scope = o.scope === "all-devices" ? "all-devices" : "this-device";
    const cap = Math.max(0, Number(o.cap) || 0);
    const maxCount = Math.max(1, Math.floor(Number(o.maxCount) || 1));
    const maxTotal = o.maxTotal != null ? Math.max(cap, Number(o.maxTotal)) : (cap * maxCount);
    const until = Number(o.until) || ((o.at || nowMs()) + 7 * 86400000);

    const devices = scope === "all-devices"
      ? [...new Set([myDev, ...(Array.isArray(o.deviceIds) ? o.deviceIds.map(String).filter(Boolean) : [])])]
      : [myDev];
    const deviceQuota = {};
    const n = devices.length;
    const baseTot = Math.floor(maxTotal / n);
    let remTot = maxTotal - baseTot * n;
    const baseCnt = Math.floor(maxCount / n);
    let remCnt = maxCount - baseCnt * n;
    for (const did of devices) {
      deviceQuota[did] = {
        maxTotal: baseTot + (remTot > 0 ? 1 : 0),
        maxCount: Math.max(0, baseCnt + (remCnt > 0 ? 1 : 0)),
      };
      if (remTot > 0) remTot--;
      if (remCnt > 0) remCnt--;
    }

    const rec = { id: rk + ":" + randHex(6), ruleKey: rk, path, act, scope, devices, deviceQuota, cap, maxTotal, maxCount, until, off: false };
    s.allows.set(rk, rec);
    await saveState(k);
    return { ok: true, allow: rec };
  }

  async function cosignSign(k, p) {
    assertHostOnly(p, "cosign.sign");
    const o = obj(p);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();
    if (o.rule) await cosignRule(k, { importRule: o.rule, at }).catch(() => {});
    if (o.draft) await ingestDraft(k, o.draft, at, o.rule);
    const id = str(o.id || (o.draft && o.draft.id) || "", 64);
    const draft = s.drafts.get(id);
    if (!draft) throw mkErr("not_found", "cosign draft not found");
    const rule = o.rule || ruleByHashLocal(k, draft.path, draft.act, draft.ruleHash) || activeRule(k, draft.path, draft.act);
    if (!rule || lc(draft.ruleHash) !== lc(rule.hash)) throw mkErr("rule_mismatch", "draft does not match active rule");
    if (draft.exp && at > draft.exp) throw mkErr("expired", "cosign request has expired");

    const signerKey = o.address ? normSignerKey(o.address) : lc(k.id.pubHex);
    if (!rule.keys.includes(signerKey)) throw mkErr("unauthorized", "key is not a signer in the active rule (or was removed)");
    if (rule.keyAgeMs > 0) {
      const seen = Number(s.keySeen[signerKey]);
      if (!seen || (at - seen) < rule.keyAgeMs) throw mkErr("key_unripe", "signer key has not aged keyAgeMs yet");
    }

    let preApproved = false;
    if (o.auto === true) {
      if (FORBIDDEN_ALLOW_RE.test(draft.act)) throw mkErr("forbidden_allow", "pre-approval forbidden for this act");
      const allow = s.allows.get(draft.ruleKey);
      if (!allow || allow.off || at > allow.until) throw mkErr("no_allow", "pre-approval is off or expired");
      const devId = ownDeviceIdOf(k);
      const dq = allow.deviceQuota && allow.deviceQuota[devId];
      if (!dq) throw mkErr("wrong_device_allow", `pre-approval is bound to another device (not ${devId})`);
      if (draft.amount > allow.cap) throw mkErr("cap_exceeded", `amount ${draft.amount} exceeds per-act cap ${allow.cap}`);
      const usage = sumAllowUsage(k, draft.ruleKey);
      if (usage.myCount + 1 > dq.maxCount || usage.count + 1 > allow.maxCount) throw mkErr("cap_exceeded", "pre-approval count limit reached");
      if (usage.myTotal + draft.amount > dq.maxTotal || usage.total + draft.amount > allow.maxTotal) {
        throw mkErr("cap_exceeded", `spend exceeds device/combined quota (${usage.myTotal + draft.amount}/${dq.maxTotal}, combined ${usage.total + draft.amount}/${allow.maxTotal})`);
      }
      const receipt = { v: USE_V, ruleKey: draft.ruleKey, signer: signerKey, deviceId: devId, seq: usage.mySeq + 1, amount: draft.amount, digest: draft.digest, ts: at };
      receipt.sig = U().hex(await k.id.sign(usePayload(receipt)));
      let um = s.uses.get(draft.ruleKey);
      if (!um) { um = new Map(); s.uses.set(draft.ruleKey, um); }
      um.set(devId + ":" + receipt.seq, receipt);
      const me = lc(k.id.pubHex);
      for (const peer of livePeersOf(k)) {
        if (lc(peer.pub) === me && typeof peer.send === "function") {
          try { peer.send({ t: "cosign.use", receipt, at }); } catch {}
        }
      }
      preApproved = true;
    }

    if (!draft.sigs[signerKey]) {
      const readable = formatActStatement(draft, draft.digest);
      const raw = U().utf8(ACT_PREFIX + draft.digest);
      if (typeof o.signer === "function") {
        draft.sigs[signerKey] = String(await o.signer(readable, raw)).trim();
      } else {
        draft.sigs[signerKey] = U().hex(await k.id.sign(raw));
      }
    }

    const updated = await ingestDraft(k, draft, at, rule);
    await saveState(k);
    broadcastToRuleSigners(k, rule, { t: "cosign.draft", draft: updated, at });
    return {
      ok: true,
      id: updated.id,
      status: updated.status,
      got: Object.keys(updated.sigs).length,
      need: rule.min,
      preApproved,
      draft: updated,
      done: updated.done,
    };
  }

  /** Sign a pile of N waiting acts with ONE signature over a Merkle root (each act still verifiable alone!). */
  async function cosignSignPile(k, p) {
    assertHostOnly(p, "cosign.signPile");
    const o = obj(p);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();
    const list = [];
    if (Array.isArray(o.drafts)) {
      for (const dr of o.drafts) { const ing = await ingestDraft(k, dr, at); if (ing) list.push(ing); }
    }
    if (Array.isArray(o.ids)) {
      for (const id of o.ids) { const dr = s.drafts.get(String(id)); if (dr) list.push(dr); }
    }
    const validDrafts = list.filter((dr) => dr && dr.status !== "done" && (!dr.exp || at <= dr.exp));
    if (!validDrafts.length) throw mkErr("empty_pile", "no valid waiting drafts to sign");

    const signerKey = o.address ? normSignerKey(o.address) : lc(k.id.pubHex);
    const digests = validDrafts.map((d) => d.digest);
    const { root, branches } = await buildMerkle(digests);
    const totalAmount = validDrafts.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    const totalSize = validDrafts.reduce((acc, d) => acc + (Number(d.size) || 0), 0);
    const acts = [...new Set(validDrafts.map((d) => d.act))].sort();
    const summary = { v: PILE_V, root, count: validDrafts.length, totalAmount, totalSize, acts, nonce: randHex(12) };
    const readable = formatPileStatement(summary);
    const raw = pilePayload(summary);

    const sig = typeof o.signer === "function"
      ? String(await o.signer(readable, raw)).trim()
      : U().hex(await k.id.sign(raw));

    const completed = [];
    for (let i = 0; i < validDrafts.length; i++) {
      const dr = validDrafts[i];
      dr.sigs[signerKey] = { t: "merkle", root, branch: branches[i], summary, sig };
      const updated = await ingestDraft(k, dr, at);
      if (updated && updated.done) completed.push(updated.done);
    }
    await saveState(k);
    return { ok: true, count: validDrafts.length, root, summary, completed };
  }

  async function cosignStatus(k, p) {
    const o = obj(p);
    const s = st(k);
    if (o.id) {
      const dr = s.drafts.get(String(o.id));
      if (!dr) return null;
      const rule = ruleByHashLocal(k, dr.path, dr.act, dr.ruleHash) || activeRule(k, dr.path, dr.act);
      return {
        id: dr.id, path: dr.path, act: dr.act, status: dr.status,
        got: Object.keys(dr.sigs).length, need: rule ? rule.min : 0,
        digest: dr.digest, amount: dr.amount, size: dr.size, exp: dr.exp, done: dr.done,
      };
    }
    return {
      rules: [...s.rules.values()].map((x) => x.active).filter(Boolean).length,
      drafts: [...s.drafts.values()].filter((d) => d.status === "draft").length,
      done: [...s.drafts.values()].filter((d) => d.status === "done").length,
    };
  }

  /** Zero-noise waiting items: ONLY acts needing THIS person's signature, merged into 1 pile per (rule, act)! */
  async function cosignWaiting(k, p) {
    const o = obj(p);
    const s = st(k);
    const at = o.at != null ? Number(o.at) : nowMs();
    const myKey = o.forKey ? normSignerKey(o.forKey) : lc(k.id.pubHex);
    const piles = new Map();

    for (const dr of s.drafts.values()) {
      if (!dr || dr.status === "done") continue;
      if (dr.exp && at > dr.exp) continue;
      const rule = ruleByHashLocal(k, dr.path, dr.act, dr.ruleHash) || activeRule(k, dr.path, dr.act);
      if (!rule || lc(dr.ruleHash) !== lc(rule.hash)) continue;
      if (!rule.keys.includes(myKey)) continue;
      if (dr.sigs && dr.sigs[myKey]) continue;
      let bucket = piles.get(dr.ruleKey + ":" + rule.hash);
      if (!bucket) { bucket = { rk: dr.ruleKey, rule, drafts: [] }; piles.set(dr.ruleKey + ":" + rule.hash, bucket); }
      bucket.drafts.push(dr);
    }

    const items = [];
    for (const bucket of piles.values()) {
      const ds = bucket.drafts;
      const totalAmount = ds.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
      const totalSize = ds.reduce((acc, d) => acc + (Number(d.size) || 0), 0);
      const { root } = await buildMerkle(ds.map((d) => d.digest));
      items.push({
        id: "cosign:" + bucket.rk,
        ruleKey: bucket.rk,
        ruleHash: bucket.rule.hash,
        path: bucket.rule.path,
        act: bucket.rule.act,
        needsPerson: true,
        reason: "cosign_needed",
        count: ds.length,
        totalAmount,
        totalSize,
        digest: ds.length === 1 ? ds[0].digest : root,
        ids: ds.map((d) => d.id),
      });
    }
    return { items };
  }

  /** Cheap counts-only summary for every UI repaint (zero hashing / Merkle work). */
  function cosignSummary(k, p) {
    const s = st(k);
    const o = obj(p);
    const at = o.at != null ? Number(o.at) : nowMs();
    const myKey = o.forKey ? normSignerKey(o.forKey) : lc(k.id.pubHex);
    let rules = 0, drafts = 0, done = 0, waitingActs = 0, allows = 0;
    const waitRuleKeys = new Set();
    for (const slot of s.rules.values()) if (slot && slot.active) rules++;
    for (const a of s.allows.values()) if (a && !a.off && at <= a.until) allows++;
    for (const dr of s.drafts.values()) {
      if (!dr) continue;
      if (dr.status === "done") { done++; continue; }
      if (dr.exp && at > dr.exp) continue;
      drafts++;
      const rule = ruleByHashLocal(k, dr.path, dr.act, dr.ruleHash) || activeRule(k, dr.path, dr.act);
      if (rule && lc(dr.ruleHash) === lc(rule.hash) && rule.keys.includes(myKey) && !(dr.sigs && dr.sigs[myKey])) {
        waitingActs++;
        waitRuleKeys.add(dr.ruleKey + ":" + rule.hash);
      }
    }
    return { rules, drafts, done, waitingPiles: waitRuleKeys.size, waitingActs, allows };
  }

  async function cosignCancel(k, p) {
    assertHostOnly(p, "cosign.cancel");
    const o = obj(p);
    const s = st(k);
    const dr = s.drafts.get(String(o.id || ""));
    if (!dr) return { ok: true, cancelled: false };
    if (dr.status === "done") throw mkErr("already_done", "completed cosign claim cannot be cancelled");
    s.drafts.delete(dr.id);
    await saveState(k);
    return { ok: true, cancelled: true, id: dr.id };
  }

  async function onCosignFrame(k, peer, h) {
    if (!peer || !peer.authed || !h || typeof h.t !== "string") return;
    const s = st(k);
    await s.ready;
    const at = h.at != null ? Number(h.at) : nowMs();
    if (h.t === "cosign.rule" && h.rule) {
      await cosignRule(k, { importRule: h.rule, at }).catch(() => {});
      return;
    }
    if (h.t === "cosign.draft" && h.draft) {
      await ingestDraft(k, h.draft, at);
      await saveState(k);
      return;
    }
    if (h.t === "cosign.use" && h.receipt) {
      const rec = h.receipt;
      if (lc(rec.signer) !== lc(k.id.pubHex)) return;
      if (!(await L().Identity.verify(lc(rec.signer), usePayload(rec), lc(rec.sig)).catch(() => false))) return;
      let um = s.uses.get(rec.ruleKey);
      if (!um) { um = new Map(); s.uses.set(rec.ruleKey, um); }
      um.set(rec.deviceId + ":" + rec.seq, rec);
      await saveState(k);
      return;
    }
    if (h.t === "cosign.allow.off" && h.ruleKey && lc(peer.pub) === lc(k.id.pubHex)) {
      const prev = s.allows.get(h.ruleKey);
      if (prev) { prev.off = true; await saveState(k); }
    }
  }

  function mount(k) {
    const s = st(k);
    if (k.trust) k.trust._cosignKernel = k;
    if (k.db) k.db._cosignKernel = k;
    if (k.frames && typeof k.frames.on === "function") {
      k.frames.on("cosign", (peer, h) => { onCosignFrame(k, peer, h).catch(() => {}); });
    }
    if (k.on) {
      k.on("identity", () => S.delete(k));
      k.on("peer", (peer) => {
        if (!peer || !peer.authed || !peer.pub || typeof peer.send !== "function") return;
        const pPub = lc(peer.pub);
        const me = lc(k.id.pubHex);
        const now = nowMs();
        for (const slot of s.rules.values()) {
          if (!slot.active) continue;
          if (slot.active.keys.includes(pPub) || pPub === me) {
            try { peer.send({ t: "cosign.rule", rule: slot.active, at: now }); } catch {}
          }
        }
        for (const dr of s.drafts.values()) {
          if (!dr || (dr.exp && now > dr.exp)) continue;
          const rule = ruleByHashLocal(k, dr.path, dr.act, dr.ruleHash) || activeRule(k, dr.path, dr.act);
          if (rule && (rule.keys.includes(pPub) || pPub === me)) {
            try { peer.send({ t: "cosign.draft", draft: dr, at: now }); } catch {}
          }
        }
        if (pPub === me) {
          for (const um of s.uses.values()) {
            for (const rec of um.values()) {
              try { peer.send({ t: "cosign.use", receipt: rec, at: now }); } catch {}
            }
          }
        }
      });
    }
    s.ready = loadAll(k).catch(() => {});
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };

    k.svc("cosign", {
      rule: ready(cosignRule),
      start: ready(cosignStart),
      sign: ready(cosignSign),
      signPile: ready(cosignSignPile),
      status: ready(cosignStatus),
      summary: ready(cosignSummary),
      waiting: ready(cosignWaiting),
      allow: ready(cosignAllow),
      cancel: ready(cosignCancel),
    }, {
      _hint: "Self-restraint shared signing on core/rule.js (binds only keys that signed it; public rules require all named keys, exact base hashes, no clocks)",
      rule: { hint: "[host-only to write] read, set, propose, approve, or import a cosign rule {path, act, keys?, min?, base?, keyAgeMs?, expiryMs?}", sig: "<json>" },
      start: { hint: "create local-first draft act under an active cosign rule {path, act, body, amount?, size?, expiryMs?}", sig: "<json>" },
      sign: { hint: "[host-only] sign a waiting cosign draft (or auto-sign under pre-approval) {id|draft, auto?, signer?, address?}", sig: "<json>" },
      signPile: { hint: "[host-only] sign a pile of waiting acts with ONE Merkle-root signature (each verifiable alone) {ids|drafts, signer?, address?}", sig: "<json>" },
      status: { hint: "inspect one draft or summary counts {id?}", sig: "<json>", readOnly: true },
      summary: { hint: "counts-only summary cheap enough for every UI repaint", sig: "", readOnly: true },
      waiting: { hint: "list acts needing THIS person's signature, merged into 1 pile per (rule, act) with needsPerson, reason, amount, digest", sig: "<json>", readOnly: true },
      allow: { hint: "[host-only] set or switch off bounded pre-approval {path, act, cap?, maxTotal?, maxCount?, until?, scope?, deviceIds?, off?}", sig: "<json>" },
      cancel: { hint: "[host-only] cancel an unfinished draft {id}", sig: "<json>" },
    });

    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Cosign: {
      RULE_V, ACT_V, DONE_V, PILE_V, NODE_V,
      mount, isPublicPath, activeRule, resolveRule, resolveRulesForPath, resolveRulesBinding,
      claimCounts, filterClaims,
      verifyDone, verifyRuleObject, buildMerkle, verifyMerkleBranch,
      _ingestDraft: ingestDraft, _state: st,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/cosign.js", __lt_core_cosign);
})();
