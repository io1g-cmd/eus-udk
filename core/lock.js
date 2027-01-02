// core/lock.js — the lock as one promise on core/pact.js.
// Three questions only: is it signed, is it enough, did one hand sign two things.
//   - No password and no friends => no pact at all (legacy f6410e1 pairings flagged once as `legacyLock: true`).
//   - Preset: key 2, seed-bound password 2 (or file/hardware 2), chosen friends 1 each, n = 4, listed openly in `pact.who`.
//   - First promise seen per identity is pinned; auto-carries ONLY if pinned BEFORE any outcome arrived.
//   - Carry-out tracks {bond, tags, laws} individually and resumes after crash, error, or pending payment.
//   - Reach uses existing peer connect + existing profile/activity path sync (zero custom acks or retries).
//   - Waiting items surface in `matter` (kind `lock.change`, acts `Sign` and `Call` -> `media.call`).
(function __lt_core_lock() {
  const KEYFILE_V = "eus.lock.keyfile/1", HANDOFF_V = "eus.lock.handoff/2", NOPACT_V = "eus.lock.nopact/1", VOUCH_V = "eus.lock.vouch/1", MOVE_TX_KEY = "eus-lock-move-tx-v2", MOVE_LOCK_KEY = "eus-lock-move-lease-v2", KEYFILE_ITER = 210000, MAX_OWNERS = 2048, MAX_LINES = 512;
  const PUB_RE = /^[0-9a-f]{64}$/, HASH_RE = /^[0-9a-f]{64}$/, ADDR_RE = /^0x[0-9a-f]{40}$/i, SIG_RE = /^[0-9a-f]{128}$/;
  const TAB_ID = (() => { try { const b = new Uint8Array(8); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); } catch { return String(Math.random()).slice(2, 14); } })();
  const L = () => window.LT, U = () => L().U, P = () => L().Pact, B = () => L().Bond, obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), lc = (v) => String(v == null ? "" : v).trim().toLowerCase(), nowMs = () => (U() && typeof U().now === "function" ? U().now() : Date.now());
  const mkErr = (code, msg) => Object.assign(new Error(msg), { code }), assertHostOnly = (p, n) => { if (p && Array.isArray(p._by) && p._by.length) throw Object.assign(mkErr("host_only", n + " is host-only"), { name: "PermissionDenied" }); };
  const randHex = (n = 16) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return U().hex(b); }, wipeBuf = (...xs) => { for (const x of xs) if (x && typeof x.fill === "function") try { x.fill(0); } catch {} };
  const ctEqual = (a, b) => { const sa = String(a == null ? "" : a), sb = String(b == null ? "" : b); let d = sa.length ^ sb.length; for (let i = 0, n = Math.max(sa.length, sb.length); i < n; i++) d |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0); return d === 0; };
  const hashOf = async (v) => U().hex(await U().sha256(U().utf8(U().canon(v)))), ownDeviceIdOf = (k) => String((k && k.config && k.config.deviceId) || (k && k.id ? k.id.pubHex.slice(0, 8) : "d0")), livePeersOf = (k) => (k && k.p2p && k.p2p.byPub ? [...k.p2p.byPub.values()].filter((p) => p && p.authed) : []), normKeyId = (v) => { const s = String(v == null ? "" : v).trim(); return (ADDR_RE.test(s) || PUB_RE.test(s)) ? lc(s) : ""; };
  const whoHas = (pact, pub) => !!(pact && Array.isArray(pact.who) && pact.who.some((w) => lc(Array.isArray(w) ? w[0] : w) === lc(pub)));
  let _testScrypt = null;

  // ---- Password strength, keyfile, and unified factor derivation ----------------------------
  function evaluatePasswordStrength(password, answers) {
    const pw = String(password == null ? "" : password).normalize("NFKC"), reasons = [];
    if (!pw || pw.length < 10) reasons.push("too_short");
    const low = pw.toLowerCase(), classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9\s]/].filter((r) => r.test(pw)).length, uniq = new Set(pw).size;
    if (uniq < 5) reasons.push("too_repetitive");
    if (pw.length < 14 && classes < 2) reasons.push("low_variety");
    if (Array.isArray(answers) && answers.some((a) => { const s = String(a == null ? "" : a).trim().toLowerCase(); return s.length >= 3 && low.includes(s); })) reasons.push("contains_answer");
    const ok = !reasons.length, score = !ok ? (pw ? 1 : 0) : (pw.length >= 20 && uniq >= 10 ? 4 : pw.length >= 15 && uniq >= 8 ? 3 : 2);
    return { ok, score, level: ["empty", "weak", "fair", "strong", "very_strong"][score], reasons };
  }
  async function keyfileAesKey(pw, salt, iter) {
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, await crypto.subtle.importKey("raw", U().utf8(String(pw)), "PBKDF2", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function makeKeyFile(password) {
    const raw = crypto.getRandomValues(new Uint8Array(32)), pw = password == null ? "" : String(password), doc = { format: KEYFILE_V, created: new Date().toISOString() };
    try {
      if (!pw) doc.secret = U().hex(raw);
      else { const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyfileAesKey(pw, salt, KEYFILE_ITER), raw)); doc.enc = { kdf: "PBKDF2-SHA256", iter: KEYFILE_ITER, salt: U().hex(salt), iv: U().hex(iv), ct: U().hex(ct) }; }
      return doc;
    } finally { wipeBuf(raw); }
  }
  async function openKeyFile(rawFile, filePassword) {
    let doc = rawFile;
    if (typeof rawFile === "string") { try { doc = JSON.parse(rawFile); } catch { throw mkErr("bad_keyfile", "Invalid key file JSON"); } }
    if (!doc || doc.format !== KEYFILE_V) throw mkErr("bad_keyfile", "Not an EUS lock key file");
    if (doc.enc) {
      const pw = filePassword == null ? "" : String(filePassword), enc = doc.enc;
      if (!pw || !enc || enc.kdf !== "PBKDF2-SHA256" || Number(enc.iter) < KEYFILE_ITER) throw mkErr("bad_keyfile", "Key file password or fields missing");
      try { const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: U().unhex(enc.iv) }, await keyfileAesKey(pw, U().unhex(enc.salt), Number(enc.iter)), U().unhex(enc.ct))); if (plain.length !== 32) { wipeBuf(plain); throw mkErr("bad_keyfile", "Key file wrong length"); } return plain; }
      catch (e) { if (e && e.code) throw e; throw mkErr("wrong_password", "Wrong key file password"); }
    }
    if (typeof doc.secret === "string" && /^[0-9a-f]{64}$/i.test(doc.secret.trim())) return U().unhex(doc.secret.trim().toLowerCase());
    throw mkErr("bad_keyfile", "Key file missing secret");
  }
  async function deriveFactor(factorIn, l1PubHex, opts) {
    const f = obj(factorIn), o = obj(opts), l1 = lc(l1PubHex);
    if (!PUB_RE.test(l1)) throw mkErr("bad_l1", "Valid 64-hex L1 pubkey required");
    const kind = lc(f.kind || (f.password != null ? "password" : f.secretFile ? "file" : f.bytes ? "bytes" : (f.signer || f.provider || f.address || f.sign) ? "hardware" : ""));
    if (kind === "hardware" || kind === "wallet") {
      const provider = f.provider || null;
      let address = f.address ? normKeyId(f.address) : "";
      if (!address && provider && typeof provider.request === "function") {
        const accts = await provider.request({ method: "eth_accounts" }).catch(() => null) || await provider.request({ method: "eth_requestAccounts" }).catch(() => null);
        if (Array.isArray(accts) && accts[0]) address = normKeyId(accts[0]);
      }
      const keyId = address || (f.pub ? normKeyId(f.pub) : "");
      const signer = typeof f.signer === "function" ? f.signer : (typeof f.sign === "function" ? f.sign : (provider && typeof provider.request === "function" ? async (txt) => provider.request({ method: "personal_sign", params: ["0x" + U().hex(U().utf8(txt)), address] }) : null));
      if (!keyId || !signer) throw mkErr("bad_hardware", "Hardware factor needs keyId and signer");
      return { kind: "hardware", pubHex: keyId, async signLine(line) { const out = ADDR_RE.test(keyId) ? await signer(await P().lineText(line)) : await signer(L().Rule.linePayload(line)); return typeof out === "string" ? out.trim() : U().hex(U().toU8(out)); }, wipe() {} };
    }
    let seed = null;
    if (kind === "password") {
      const pw = String(f.password == null ? "" : f.password).normalize("NFKC");
      if (!pw) throw mkErr("bad_password", "Security password required");
      if (o.checkStrength) { const ev = evaluatePasswordStrength(pw, f.answers); if (!ev.ok) throw mkErr("weak_password", "Password too weak: " + ev.reasons.join(", ")); }
      const sc = L()._scrypt, l1Seed = o.l1Seed && o.l1Seed.length === 32 ? o.l1Seed : null;
      if (typeof sc !== "function") throw mkErr("no_scrypt", "scrypt unavailable");
      if (!l1Seed) throw mkErr("needs_seed", "Password factor requires unlocked identity seed");
      const N = (o.useRealScrypt || !_testScrypt) ? 65536 : _testScrypt.N, r = (o.useRealScrypt || !_testScrypt) ? 8 : _testScrypt.r;
      let pre = null, sec = null, input = null, salt = null;
      try {
        pre = U().concat(U().utf8("eus.lock.l2.seed/2\0" + l1 + "\0"), U().toU8(l1Seed));
        sec = await U().sha256(pre);
        input = U().concat(U().utf8("eus.lock.l2/2\0"), sec, U().utf8("\0" + pw));
        salt = U().utf8("eus.lock.l2.salt/2\0" + l1);
        seed = await sc(input, salt, 32, N, r, o.onStep);
      } finally { wipeBuf(pre, sec, input, salt); }
    } else if (kind === "file" || kind === "bytes") {
      const raw = kind === "file" ? await openKeyFile(f.secretFile, f.filePassword) : U().toU8(f.bytes);
      try { if (!raw || raw.length < 16) throw mkErr("bad_keyfile", "Secret bytes too short"); seed = await U().sha256(U().concat(U().utf8("eus.lock.l2.file/1\0" + l1 + "\0"), raw)); }
      finally { if (kind === "file") wipeBuf(raw); }
    } else throw mkErr("bad_factor", "Unknown lock factor: " + kind);
    const kp = await L().ed25519.keypairFromSeed(seed), pubHex = U().hex(kp.pub);
    let wiped = false;
    return { kind, pubHex, async signLine(line) { if (wiped) throw mkErr("wiped", "Factor key wiped"); return U().hex(await L().ed25519.sign(kp.seed, L().Rule.linePayload(line))); }, wipe() { if (!wiped) { wiped = true; wipeBuf(seed, kp.seed, kp.pub); } } };
  }

  // ---- Per-device WebCrypto X25519 handoff (core/seal.js) & 6-digit comparison code ---------
  async function x25519Shared(privKey, theirPubHex, ephPubHex, toPubHex) {
    const pubKey = await crypto.subtle.importKey("raw", U().unhex(lc(theirPubHex)), "X25519", false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: pubKey }, privKey, 256));
    let nz = 0; for (let i = 0; i < 32; i++) nz |= shared[i];
    if (!nz) { wipeBuf(shared); throw mkErr("bad_devpub", "low-order point"); }
    const mat = U().concat(U().utf8("eus.lock.handoff.x25519/1\0"), U().unhex(lc(ephPubHex)), U().unhex(lc(toPubHex)), shared);
    try { return await U().sha256(mat); } finally { wipeBuf(shared, mat); }
  }
  async function sealHandoffToDevice(toDevPubHex, payloadObj) {
    const toPub = lc(toDevPubHex), S = L().Seal;
    if (!PUB_RE.test(toPub) || !S) throw mkErr("bad_devpub", "invalid target device or seal unavailable");
    const eph = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]);
    const ephPub = U().hex(new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey)));
    let wrapKey = null, sealed = null, plain = null;
    try {
      plain = U().utf8(JSON.stringify(payloadObj));
      sealed = await S.sealBytes(plain);
      wrapKey = await x25519Shared(eph.privateKey, toPub, ephPub, toPub);
      const wrapIv = crypto.getRandomValues(new Uint8Array(12)), aesK = await crypto.subtle.importKey("raw", wrapKey, "AES-GCM", false, ["encrypt"]);
      const wrappedKey = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv, additionalData: U().utf8(toPub) }, aesK, sealed.keyRaw));
      return { v: HANDOFF_V, toDevPub: toPub, ephPub, iv: U().hex(sealed.iv), wrapIv: U().hex(wrapIv), wrappedKey: U().hex(wrappedKey), cipher: U().hex(sealed.cipher) };
    } finally { wipeBuf(wrapKey, plain, sealed && sealed.keyRaw); }
  }
  async function openHandoffOnDevice(myDevKey, env) {
    if (!env || env.v !== HANDOFF_V || !PUB_RE.test(lc(env.toDevPub)) || !PUB_RE.test(lc(env.ephPub))) throw mkErr("bad_handoff", "invalid handoff");
    if (!ctEqual(lc(env.toDevPub), lc(myDevKey.pubHex))) throw mkErr("wrong_device", "handoff not for this device");
    let wrapKey = null, keyRaw = null, plain = null;
    try {
      const priv = await crypto.subtle.importKey("pkcs8", U().unhex(myDevKey.pkcs8Hex), "X25519", false, ["deriveBits"]);
      wrapKey = await x25519Shared(priv, env.ephPub, env.ephPub, myDevKey.pubHex);
      const aesK = await crypto.subtle.importKey("raw", wrapKey, "AES-GCM", false, ["decrypt"]);
      keyRaw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: U().unhex(env.wrapIv), additionalData: U().utf8(lc(myDevKey.pubHex)) }, aesK, U().unhex(env.wrappedKey)));
      plain = await L().Seal.openBytes(U().unhex(env.cipher), keyRaw, U().unhex(env.iv));
      return JSON.parse(U().text(plain));
    } catch (e) { if (e && e.code) throw e; throw mkErr("bad_handoff", "handoff decryption failed"); }
    finally { wipeBuf(wrapKey, keyRaw, plain); }
  }
  async function deviceConfirmCode(l1Pub, pubA, pubB) {
    const [a, b] = lc(pubA) < lc(pubB) ? [lc(pubA), lc(pubB)] : [lc(pubB), lc(pubA)];
    const h = await U().sha256(U().utf8("eus.lock.devcode/1\0" + lc(l1Pub) + "\0" + a + "\0" + b));
    const digits = String(((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000).padStart(6, "0");
    return { code: digits.slice(0, 3) + " " + digits.slice(3), digits };
  }

  // ---- Per-kernel state & persistence -------------------------------------------------------
  const S = new WeakMap();
  const emptyPin = () => ({ rootId: "", pacts: new Map(), openLines: new Map(), orphans: new Map(), rivals: new Set(), lines: new Map(), knownBeforeOutcome: false, carry: null, manualApproved: null });
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = { own: null, pins: new Map(), claims: new Map(), vouches: new Map(), devKey: null, devPins: new Map(), handoffs: new Map(), recentMoves: [], legacyLock: false, factorLane: "", factorSeq: 0, resuming: new Set(), loaded: false, ready: null };
      S.set(k, s);
    }
    return s;
  }
  async function saveState(k) {
    if (!k.local || typeof k.local.set !== "function") return;
    const s = st(k);
    await k.local.set(["lock", "state"], {
      v: 3, own: s.own, legacyLock: !!s.legacyLock,
      pins: [...s.pins.entries()].map(([oldPub, p]) => ({ oldPub, rootId: p.rootId, pacts: [...p.pacts.entries()], openLines: [...p.openLines.entries()], orphans: [...p.orphans.entries()], rivals: [...p.rivals], lines: [...p.lines.entries()], knownBeforeOutcome: !!p.knownBeforeOutcome, carry: p.carry || null, manualApproved: p.manualApproved || null })),
      claims: [...s.claims.entries()],
      vouches: [...s.vouches.entries()].map(([ck, m]) => [ck, [...m.values()]]),
      devPins: [...s.devPins.entries()],       handoffs: [...s.handoffs.entries()],
      recentMoves: Array.isArray(s.recentMoves) ? s.recentMoves.slice(-8) : [],
    }).catch(() => {});
  }
  async function ensureDevKey(k) {
    const s = st(k);
    if (s.devKey && s.devKey.pkcs8Hex && s.devKey.pubHex) return s.devKey;
    const saved = k.local && typeof k.local.get === "function" ? await k.local.get(["lock", "devkey2"]).catch(() => null) : null;
    if (saved && saved.pkcs8Hex && saved.pubHex) { s.devKey = saved; return saved; }
    const kp = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]);
    const rec = { pkcs8Hex: U().hex(new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))), pubHex: U().hex(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))) };
    s.devKey = rec;
    if (k.local && typeof k.local.set === "function") await k.local.set(["lock", "devkey2"], rec).catch(() => {});
    return rec;
  }

  // ---- Signing & verification helpers -------------------------------------------------------
  async function signOwnPactLine(k, body) {
    if (B() && typeof B().signOwnLine === "function") return B().signOwnLine(k, P().REALM, body);
    const s = st(k); if (!s.factorLane) s.factorLane = randHex(12);
    const line = { v: 1, by: lc(k.id.pubHex), realm: P().REALM, lane: s.factorLane, seq: ++s.factorSeq, body };
    line.sig = U().hex(await k.id.sign(L().Rule.linePayload(line)));
    return line;
  }
  async function signWithFactor(k, fac, body) {
    const s = st(k); if (!s.factorLane) s.factorLane = randHex(12);
    const line = { v: 1, by: lc(fac.pubHex), realm: P().REALM, lane: s.factorLane, seq: ++s.factorSeq, body };
    line.sig = await fac.signLine(line);
    return line;
  }
  async function verifyOpenLine(pactId, oldPub, openLine) {
    if (!openLine || lc(openLine.by) !== lc(oldPub) || !(await P().valid(openLine))) return false;
    const oc = await P().open(pactId, ["open"], 0, true);
    return openLine.body.pact === pactId && openLine.body.of === oc.id && openLine.body.out === pactId;
  }
  const noPactPayload = (c) => U().utf8(U().canon({ v: NOPACT_V, kind: "no-pact", old: lc(c.old), new: lc(c.new), newTid: String(c.newTid || ""), ts: Math.floor(Number(c.ts) || 0) }));
  const verifyNoPactClaim = async (c) => !!(c && c.v === NOPACT_V && c.kind === "no-pact" && PUB_RE.test(lc(c.old)) && PUB_RE.test(lc(c.new)) && lc(c.old) !== lc(c.new) && SIG_RE.test(lc(c.sigNew)) && await L().Identity.verify(lc(c.new), noPactPayload(c), lc(c.sigNew)).catch(() => false));
  const vouchPayload = (v) => U().utf8(U().canon({ v: VOUCH_V, old: lc(v.old), new: lc(v.new), by: lc(v.by), ts: Math.floor(Number(v.ts) || 0) }));
  const verifyVouch = async (v) => !!(v && v.v === VOUCH_V && PUB_RE.test(lc(v.old)) && PUB_RE.test(lc(v.new)) && PUB_RE.test(lc(v.by)) && SIG_RE.test(lc(v.sig)) && await L().Identity.verify(lc(v.by), vouchPayload(v), lc(v.sig)).catch(() => false));

  // ---- Resumable 3-step carry-out (bond, tags, one-person laws) -----------------------------
  function edgeHasPendingLocks(edge) {
    if (!edge || edge.faded || edge.moved) return false;
    for (const L of Object.values(edge.lanes || {})) if (L && L.body && Array.isArray(L.body.locks) && L.body.locks.length) return true;
    return false;
  }
  async function carryOutFriend(k, oldPub, newPub, newTid, basis, meta) {
    const s = st(k); oldPub = lc(oldPub); newPub = lc(newPub);
    if (oldPub === lc(k.id.pubHex) || oldPub === newPub) return { ok: false, why: "same_key" };
    let pin = s.pins.get(oldPub);
    if (!pin) { pin = emptyPin(); s.pins.set(oldPub, pin); }
    if (pin.carry && pin.carry.done) return { ok: true, alreadyCarried: true, carried: false, pending: false, to: pin.carry.to, steps: Object.assign({}, pin.carry.steps), basis: pin.carry.basis };
    if (pin.carry && pin.carry.to !== newPub) return { ok: false, why: "carry_in_progress_for_other_key", to: pin.carry.to };
    if (!pin.carry) pin.carry = { to: newPub, newTid: newTid || "", pactId: (meta && meta.pactId) || pin.rootId || "", caseId: (meta && meta.caseId) || "", basis: Array.isArray(basis) ? basis.slice() : [], ts: nowMs(), steps: { bond: false, tags: false, laws: false }, done: false };
    else if (newTid && !pin.carry.newTid) pin.carry.newTid = newTid;
    pin.manualApproved = { to: newPub, ts: nowMs() };
    await saveState(k);
    if (s.resuming.has(oldPub)) return { ok: true, carried: false, pending: true, to: newPub, steps: Object.assign({}, pin.carry.steps), basis: pin.carry.basis };
    s.resuming.add(oldPub);
    try {
      const steps = pin.carry.steps;
      if (!steps.bond) {
        if (!k._svc || !k._svc.has("bond") || !B() || typeof B()._state !== "function") steps.bond = true;
        else {
          const bs = B()._state(k); if (bs && bs.ready) await bs.ready; // no bond in sight before they are loaded is not "no bond"
          const oldEdge = bs && bs.edges ? bs.edges.get(oldPub) : null;
          if (!oldEdge || (oldEdge.moved && bs.edges.has(newPub))) steps.bond = true;
          else if (!edgeHasPendingLocks(oldEdge)) {
            const res = await k.call("bond.know", { old: oldPub, pub: newPub, tid: pin.carry.newTid, yes: true }).catch(() => null);
            const afterOld = bs.edges.get(oldPub);
            if (res && res.ok && afterOld && afterOld.moved && bs.edges.has(newPub)) steps.bond = true;
          }
        }
      }
      if (!steps.tags) {
        if (!k.trust) steps.tags = true;
        else try {
          const dir = await k.trust.directory(), oldEntry = (dir.people || []).find((x) => lc(x.pub) === oldPub);
          const cleanTags = oldEntry ? (oldEntry.tags || []).filter((t) => !String(t).startsWith("p:")) : [];
          if (!cleanTags.length) steps.tags = true;
          else {
            const oldTid = oldEntry.tid || oldEntry.traceid || "";
            await k.trust.setPeer(pin.carry.newTid || oldTid || (newPub.slice(0, 8) + "@x"), newPub, cleanTags);
            if (oldTid) await k.trust.setPeer(oldTid, oldPub, []);
            steps.tags = true;
          }
        } catch {}
      }
      if (!steps.laws) {
        if (!k.trust || typeof k.trust._ensurePolicyLayers !== "function" || typeof k.trust.setPersonLaw !== "function") steps.laws = true;
        else try {
          const layers = await k.trust._ensurePolicyLayers(), moves = [];
          for (const [pk, pm] of layers.xMap) { const parsed = pm.get(oldPub); if (parsed) moves.push([pk, parsed]); }
          for (const [pk, parsed] of moves) {
            await k.trust.setPersonLaw(pk, newPub, parsed.raw.slice(0, parsed.raw.lastIndexOf(":" + parsed.tag)));
            await k.trust.setPersonLaw(pk, oldPub, null);
          }
          if (typeof k.trust.rekeyAutoArbiters === "function") await k.trust.rekeyAutoArbiters(oldPub, newPub); // whoever adds people for me still does
          steps.laws = true;
        } catch {}
      }
      pin.carry.done = !!(steps.bond && steps.tags && steps.laws);
      await saveState(k);
      if (pin.carry.done && k.emit) k.emit("lock", { t: "carried", old: oldPub, to: newPub });
      else if (k.emit) k.emit("lock", { t: "carry_pending", old: oldPub, to: newPub, steps: Object.assign({}, steps) });
      return { ok: true, carried: pin.carry.done, pending: !pin.carry.done, to: newPub, steps: Object.assign({}, steps), basis: pin.carry.basis };
    } finally { s.resuming.delete(oldPub); }
  }
  async function resumePendingCarries(k, onlyOldPub) {
    const s = st(k), out = [];
    for (const [oldPub, pin] of s.pins) {
      if (onlyOldPub && oldPub !== lc(onlyOldPub)) continue;
      if (pin.carry && pin.carry.done && B() && typeof B()._state === "function") { const bs = B()._state(k), e = bs && bs.edges && bs.edges.get(oldPub); if (e && !e.moved && !e.faded && !bs.edges.has(pin.carry.to)) { pin.carry.steps.bond = false; pin.carry.done = false; } } // said to be done, and it is still here
      if (pin.carry && !pin.carry.done) out.push(await carryOutFriend(k, oldPub, pin.carry.to, pin.carry.newTid, pin.carry.basis, pin.carry));
    }
    return out;
  }

  // ---- Pure evaluation of an owner's pinned promise -----------------------------------------
  async function evaluatePin(pin) {
    if (!pin || !pin.rootId) return { state: "none", dispute: false, headId: "", headPact: null, res: null, keyCase: null };
    const get = async (id) => pin.pacts.get(id) || null, allLines = [...pin.lines.values()];
    if (pin.rivals.size > 0) return { state: "dispute", dispute: true, disputeWhy: "rival_pact", headId: "", headPact: null, res: null, keyCase: null, rivals: [...pin.rivals] };
    const heads = await P().heads(pin.rootId, get, allLines);
    if (heads.length !== 1) return { state: "dispute", dispute: true, disputeWhy: "multiple_heads", heads, headId: "", headPact: null, res: null, keyCase: null };
    const headId = heads[0], headPact = pin.pacts.get(headId) || null;
    if (!headPact) return { state: "none", dispute: false, headId: "", headPact: null, res: null, keyCase: null };
    const keyCase = await P().open(headId, ["key"], 0, true), res = await P().decide(headId, headPact, keyCase, allLines, get);
    if (res.ask && res.ask.length > 1) return { state: "dispute", dispute: true, disputeWhy: "multiple_outcomes", headId, headPact, res, keyCase, ask: res.ask };
    const oldPub = lc(headPact.about && headPact.about[1]);
    const keyOnlyDecided = !!(res.out && res.from && Array.isArray(res.from[res.out]) && res.from[res.out].length === 1 && lc(res.from[res.out][0]) === oldPub);
    return { state: "active", dispute: false, headId, headPact, res, keyCase, keyOnlyDecided, allLines };
  }

  // ---- Reach: existing profile + own activity path sync & peer connect push -----------------
  function buildOwnBundle(k) {
    const s = st(k);
    if (!s.own || !s.own.rootId) return null;
    return { pact: s.own.pacts[s.own.rootId], pacts: Object.values(s.own.pacts), openLine: s.own.openLine, amendLines: s.own.amendLines.slice() };
  }
  async function publishToExistingPaths(k) {
    const s = st(k), bundle = buildOwnBundle(k);
    if (!bundle) return;
    if (k.db && k.trust && typeof k.trust.activityHome === "function") await k.db.writeJSON([...k.trust.activityHome(), "lock"], { v: 3, own: s.own, ts: nowMs() }).catch(() => {});
    if (k.db && k.trust && typeof k.trust.profileHome === "function") await k.db.writeJSON([...k.trust.profileHome(), "lock"], Object.assign({ v: 3, ts: nowMs() }, bundle)).catch(() => {});
    const me = lc(k.id.pubHex);
    for (const peer of livePeersOf(k)) {
      if (lc(peer.pub) === me) { try { peer.send({ t: "lock.own", own: s.own }); } catch {} }
      else { try { peer.send(Object.assign({ t: "lock.pact" }, bundle)); } catch {} }
    }
  }
  async function adoptOwnState(k, incomingOwn) {
    const s = st(k), me = lc(k.id.pubHex);
    if (!incomingOwn || !incomingOwn.rootId || !incomingOwn.headId || !incomingOwn.pacts) return false;
    const rootPact = incomingOwn.pacts[incomingOwn.rootId];
    if (!rootPact || !(await verifyOpenLine(incomingOwn.rootId, me, incomingOwn.openLine))) return false;
    await lockIngest(k, { pact: rootPact, pacts: Object.values(incomingOwn.pacts), openLine: incomingOwn.openLine, lines: incomingOwn.amendLines || [] });
    const pin = s.pins.get(me), ev = pin ? await evaluatePin(pin) : null;
    if (!ev || ev.dispute || !ev.headId) return false;
    const mergedPacts = Object.assign({}, s.own ? s.own.pacts : {}, incomingOwn.pacts);
    const mergedMeta = Object.assign({}, s.own ? s.own.meta : {}, incomingOwn.meta);
    const seenL = new Map();
    for (const l of [...(s.own ? s.own.amendLines : []), ...(incomingOwn.amendLines || [])]) { const h = await P().valid(l); if (h) seenL.set(h, l); }
    s.own = { rootId: pin.rootId, headId: ev.headId, pacts: mergedPacts, openLine: pin.openLines.get(pin.rootId) || incomingOwn.openLine, amendLines: [...seenL.values()], meta: mergedMeta };
    s.legacyLock = false;
    await saveState(k);
    if (k.emit) k.emit("lock", { t: "own_synced", pactId: s.own.rootId, headId: s.own.headId });
    return true;
  }

  // ---- Service: lock.view / lock.status / lock.write ----------------------------------------
  async function lockView(k) {
    const s = st(k), me = lc(k.id.pubHex);
    if (!s.own || !s.own.headId) return { who: [], n: 0, state: "none", pactId: "", headId: "", dispute: false, hasL2: false, l2Kind: "", legacyLock: !!s.legacyLock };
    const pin = s.pins.get(me), ev = pin ? await evaluatePin(pin) : { state: "active", dispute: false, headId: s.own.headId };
    const headId = ev.headId || s.own.headId, meta = s.own.meta && s.own.meta[headId];
    if (!meta || meta.removed) return { who: [], n: 0, state: ev.dispute ? "dispute" : "none", pactId: s.own.rootId, headId, dispute: !!ev.dispute, hasL2: false, l2Kind: "", legacyLock: !!s.legacyLock };
    const who = meta.entries.map((e) => ({ kind: e.kind, ...(e.kind !== "password" && e.kind !== "file" ? { pub: e.pub } : {}), ...(e.name ? { name: e.name } : {}), w: e.w }));
    const fac = meta.entries.find((e) => e.kind === "password" || e.kind === "file" || e.kind === "hardware");
    return { who, n: meta.n, state: ev.dispute ? "dispute" : "active", pactId: s.own.rootId, headId, dispute: !!ev.dispute, hasL2: !!fac, l2Kind: fac ? fac.kind : "", legacyLock: false };
  }
  async function lockStatus(k) {
    const v = await lockView(k), dk = await ensureDevKey(k);
    return Object.assign({ ok: true, l1: lc(k.id.pubHex), deviceId: ownDeviceIdOf(k), devPub: dk.pubHex, aged: v.state === "active" }, v);
  }

  async function lockWrite(k, p) {
    assertHostOnly(p, "lock.write");
    const o = obj(p), s = st(k), me = lc(k.id.pubHex), ts = o.at != null ? Number(o.at) : nowMs();
    const prevHeadId = s.own && s.own.headId ? s.own.headId : "";
    const prevMeta = prevHeadId && s.own.meta ? s.own.meta[prevHeadId] : null;
    let facObj = null, curFacObj = null;
    try {
      const rawEntries = [];
      let nextN = o.n != null ? Math.floor(Number(o.n)) : 4, isRemove = !!o.remove;
      if (isRemove) { rawEntries.push({ kind: "key", pub: me, w: 1 }); nextN = 1; }
      else if (Array.isArray(o.who)) {
        for (const item of o.who) {
          if (!item) continue;
          const kind = lc(item.kind), w = Math.max(1, Math.floor(Number(item.w) || (kind === "friend" ? 1 : 2)));
          if (kind === "key") rawEntries.push({ kind: "key", pub: me, w });
          else if (kind === "friend" && PUB_RE.test(lc(item.pub))) rawEntries.push({ kind: "friend", pub: lc(item.pub), name: item.name, w });
          else if (kind === "password" || kind === "file" || kind === "hardware") {
            if (item.factor) { facObj = await deriveFactor(item.factor, me, { l1Seed: k.id.seed, checkStrength: kind === "password" }); rawEntries.push({ kind: facObj.kind, pub: facObj.pubHex, w }); }
            else if (normKeyId(item.pub)) rawEntries.push({ kind, pub: normKeyId(item.pub), w });
            else {
              // Keep the existing factor key of this kind when the panel omits `factor`!
              const kept = prevMeta && prevMeta.entries.find((e) => e.kind === kind);
              if (kept) rawEntries.push({ kind: kept.kind, pub: kept.pub, w });
            }
          }
        }
      } else {
        const friends = Array.isArray(o.friends) ? o.friends.map((f) => (typeof f === "string" ? { pub: lc(f), w: 1 } : { pub: lc(f.pub), name: f.name, w: Math.max(1, Math.floor(Number(f.w) || 1)) })).filter((f) => PUB_RE.test(f.pub) && f.pub !== me) : [];
        if (o.factor) facObj = await deriveFactor(o.factor, me, { l1Seed: k.id.seed, checkStrength: lc(o.factor.kind || (o.factor.password != null ? "password" : "")) === "password" });
        if (!facObj && !friends.length) {
          if (!prevHeadId) return { ok: true, state: "none", pactId: "", pact: null, view: await lockView(k) };
          isRemove = true; rawEntries.push({ kind: "key", pub: me, w: 1 }); nextN = 1;
        } else {
          rawEntries.push({ kind: "key", pub: me, w: Math.max(1, Math.floor(Number(o.keyWeight) || 2)) });
          if (facObj) rawEntries.push({ kind: facObj.kind, pub: facObj.pubHex, w: Math.max(1, Math.floor(Number(o.factorWeight) || 2)) });
          for (const fr of friends) rawEntries.push({ kind: "friend", pub: fr.pub, name: fr.name, w: fr.w });
        }
      }
      const byPub = new Map();
      for (const e of rawEntries) { const pub = normKeyId(e.pub); if (pub && (!byPub.has(pub) || e.w > byPub.get(pub).w)) byPub.set(pub, { kind: e.kind, pub, ...(e.name ? { name: String(e.name).slice(0, 80) } : {}), w: Math.max(1, Math.floor(Number(e.w) || 1)) }); }
      const entries = [...byPub.values()].sort((a, b) => (a.pub < b.pub ? -1 : a.pub > b.pub ? 1 : 0));
      if (!entries.length || nextN < 1) throw mkErr("bad_pact", "Promise needs at least one signer and n >= 1");
      const pactWho = entries.map((e) => (e.w === 1 ? e.pub : [e.pub, e.w]));
      let made, openLine, newAmendLines = [];

      if (!prevHeadId) {
        made = await P().make({ about: ["key", me], who: pactWho, n: nextN });
        const oc = await P().open(made.id, ["open"], 0, true);
        openLine = await signOwnPactLine(k, { pact: made.id, of: oc.id, out: made.id, was: [], ts });
        s.own = { rootId: made.id, headId: made.id, pacts: { [made.id]: made.pact }, openLine, amendLines: [], meta: { [made.id]: { entries, n: nextN, removed: isRemove } } };
        const pin = Object.assign(emptyPin(), { rootId: made.id, knownBeforeOutcome: true });
        pin.pacts.set(made.id, made.pact); pin.openLines.set(made.id, openLine);
        s.pins.set(me, pin);
      } else {
        const prevPact = s.own.pacts[prevHeadId];
        made = await P().make({ about: ["key", me], who: pactWho, n: nextN, was: prevHeadId });
        const amendCase = await P().open(prevHeadId, [P().AMEND]);
        if (whoHas(prevPact, me)) newAmendLines.push(await signOwnPactLine(k, { pact: prevHeadId, of: amendCase.id, out: made.id, was: [], ts }));
        const prevFac = prevMeta && prevMeta.entries.find((e) => e.kind === "password" || e.kind === "file" || e.kind === "hardware");
        if (o.currentFactor && prevFac) {
          curFacObj = await deriveFactor(o.currentFactor, me, { l1Seed: k.id.seed });
          if (!ctEqual(curFacObj.pubHex, prevFac.pub)) throw mkErr("wrong_password", "Current security factor does not match the active promise");
          newAmendLines.push(await signWithFactor(k, curFacObj, { pact: prevHeadId, of: amendCase.id, out: made.id, was: [], ts }));
        }
        for (const l of (o.lines || [])) if (await P().valid(l)) newAmendLines.push(l);
        const dec = await P().decide(prevHeadId, prevPact, amendCase, newAmendLines);
        if (dec.out !== made.id) throw mkErr("not_enough", `Amending promise needs weight ${prevPact.n} (got ${dec.votes[made.id] || 0})`);
        s.own.pacts[made.id] = made.pact; s.own.headId = made.id; s.own.amendLines.push(...newAmendLines);
        s.own.meta[made.id] = { entries, n: nextN, removed: isRemove };
        openLine = s.own.openLine;
        const pin = s.pins.get(me);
        if (pin) { pin.pacts.set(made.id, made.pact); for (const l of newAmendLines) pin.lines.set(await P().nameOf(l), l); }
      }
      s.legacyLock = false;
      await saveState(k);
      await publishToExistingPaths(k);
      if (k.emit) k.emit("lock", { t: "write", pactId: s.own.rootId, headId: made.id });
      return { ok: true, pactId: s.own.rootId, headId: made.id, pact: made.pact, openLine, amendLines: newAmendLines, view: await lockView(k) };
    } finally { if (facObj) facObj.wipe(); if (curFacObj) curFacObj.wipe(); }
  }

  // ---- Propose, signExternal, ingest, cases, sign -------------------------------------------
  async function lockPropose(k, p) {
    assertHostOnly(p, "lock.propose");
    const o = obj(p), s = st(k), me = lc(k.id.pubHex), ts = o.at != null ? Number(o.at) : nowMs();
    const oldPub = lc(o.oldPub || me), newPub = lc(o.newPub || me), newTid = String(o.newTid || k.id.traceid || "");
    if (!PUB_RE.test(oldPub) || !PUB_RE.test(newPub) || oldPub === newPub) throw mkErr("bad_keys", "Distinct oldPub and newPub required");
    if (oldPub !== me) {
      const claim = { v: NOPACT_V, kind: "no-pact", old: oldPub, new: newPub, newTid, ts };
      claim.sigNew = U().hex(await k.id.sign(noPactPayload(claim)));
      s.claims.set(oldPub + ":" + newPub, claim); await saveState(k);
      for (const peer of livePeersOf(k)) { try { peer.send({ t: "lock.claim", claim }); } catch {} }
      return { ok: true, kind: "no-pact", claim };
    }
    if (!s.own || !s.own.headId) throw mkErr("no_pact", "No lock promise set");
    const headId = s.own.headId, headPact = s.own.pacts[headId], meta = s.own.meta[headId], keyCase = await P().open(headId, ["key"], 0, true), lines = [];
    let facObj = null;
    try {
      if (whoHas(headPact, me)) lines.push(await signOwnPactLine(k, { pact: headId, of: keyCase.id, out: newPub, was: [], ts }));
      if (o.factor) {
        const facEntry = meta && meta.entries.find((e) => e.kind === "password" || e.kind === "file" || e.kind === "hardware");
        if (!facEntry) throw mkErr("no_factor", "Active promise has no second factor");
        facObj = await deriveFactor(o.factor, me, { l1Seed: k.id.seed });
        if (!ctEqual(facObj.pubHex, facEntry.pub)) throw mkErr("wrong_password", "Security factor does not match the active promise");
        lines.push(await signWithFactor(k, facObj, { pact: headId, of: keyCase.id, out: newPub, was: [], ts }));
      }
      for (const l of (o.lines || [])) if (await P().valid(l)) lines.push(l);
      const dec = await P().decide(headId, headPact, keyCase, lines);
      return { ok: true, decided: dec.out === newPub && !(dec.ask && dec.ask.length > 1), out: dec.out, need: dec.need, ask: dec.ask || null, pactId: s.own.rootId, headId, pact: s.own.pacts[s.own.rootId], pacts: Object.values(s.own.pacts), openLine: s.own.openLine, amendLines: s.own.amendLines.slice(), lines };
    } finally { if (facObj) facObj.wipe(); }
  }
  async function lockSignExternal(k, p) {
    assertHostOnly(p, "lock.signExternal");
    const o = obj(p), ts = o.at != null ? Number(o.at) : nowMs(), oldPub = lc(o.oldPub), pactId = lc(o.pactId), newPub = lc(o.newPub);
    if (!PUB_RE.test(oldPub) || !HASH_RE.test(pactId) || !PUB_RE.test(newPub)) throw mkErr("bad_args", "oldPub, pactId, newPub required");
    const fac = await deriveFactor(o.factor, oldPub, { l1Seed: k.id.seed });
    try { return { ok: true, line: await signWithFactor(k, fac, { pact: pactId, of: (await P().open(pactId, ["key"], 0, true)).id, out: newPub, was: [], ts }) }; }
    finally { fac.wipe(); }
  }

  async function lockIngest(k, p) {
    const o = obj(p), s = st(k), me = lc(k.id.pubHex);
    let touchedOld = "";
    const validLines = [];
    for (const l of (Array.isArray(o.lines) ? o.lines : [])) { const h = await P().valid(l); if (h) validLines.push([h, l]); }
    const incomingPacts = [...(o.pact ? [o.pact] : []), ...(Array.isArray(o.pacts) ? o.pacts : [])];

    for (const pact of incomingPacts) {
      if (!pact || P().shape(pact) !== "" || !Array.isArray(pact.about) || pact.about[0] !== "key" || !PUB_RE.test(lc(pact.about[1]))) continue;
      const oldPub = lc(pact.about[1]), id = await hashOf(pact);
      touchedOld = touchedOld || oldPub;
      let pin = s.pins.get(oldPub);
      if (!pact.was) {
        if (!(await verifyOpenLine(id, oldPub, o.openLine))) continue;
        if (!pin || !pin.rootId) {
          if (s.pins.size >= MAX_OWNERS) continue;
          const kc = await P().open(id, ["key"], 0, true), metTogether = validLines.some(([, l]) => l.body.pact === id && l.body.of === kc.id);
          const prev = pin || emptyPin();
          pin = Object.assign(emptyPin(), { rootId: id, knownBeforeOutcome: !metTogether, carry: prev.carry, manualApproved: prev.manualApproved });
          pin.pacts.set(id, pact); pin.openLines.set(id, o.openLine);
          for (const [oid, op] of prev.orphans) pin.pacts.set(oid, op);
          for (const [lh, l] of prev.lines) pin.lines.set(lh, l);
          s.pins.set(oldPub, pin);
        } else {
          pin.pacts.set(id, pact); pin.openLines.set(id, o.openLine);
          if (id !== pin.rootId) pin.rivals.add(id);
        }
      } else {
        if (!pin) { if (s.pins.size >= MAX_OWNERS) continue; pin = emptyPin(); pin.orphans.set(id, pact); s.pins.set(oldPub, pin); }
        else pin.pacts.set(id, pact);
      }
    }
    for (const [h, l] of validLines) {
      let placed = false;
      for (const [oldPub, pin] of s.pins) {
        if (pin.pacts.has(l.body.pact) || pin.orphans.has(l.body.pact)) { if (pin.lines.size < MAX_LINES) pin.lines.set(h, l); touchedOld = touchedOld || oldPub; placed = true; }
      }
      if (!placed && touchedOld && s.pins.has(touchedOld)) { const pin = s.pins.get(touchedOld); if (pin.lines.size < MAX_LINES) pin.lines.set(h, l); }
    }
    if (o.claim && await verifyNoPactClaim(o.claim)) { s.claims.set(lc(o.claim.old) + ":" + lc(o.claim.new), o.claim); touchedOld = touchedOld || lc(o.claim.old); }
    for (const v of (Array.isArray(o.vouches) ? o.vouches : [])) {
      if (await verifyVouch(v)) { const ck = lc(v.old) + ":" + lc(v.new); let m = s.vouches.get(ck); if (!m) { m = new Map(); s.vouches.set(ck, m); } m.set(lc(v.by), v); touchedOld = touchedOld || lc(v.old); }
    }
    await saveState(k);
    if (!touchedOld || touchedOld === me) { if (k.emit) k.emit("lock", { t: "ingest" }); return { ok: true, carried: false, dispute: false, asked: false }; }

    const pin = s.pins.get(touchedOld);
    if (pin && pin.carry) {
      if (pin.carry.done) return { ok: true, alreadyCarried: true, carried: false, pending: false, to: pin.carry.to, steps: Object.assign({}, pin.carry.steps), basis: pin.carry.basis, dispute: false };
      return Object.assign({ dispute: false, asked: false }, await carryOutFriend(k, touchedOld, pin.carry.to, o.newTid || pin.carry.newTid, pin.carry.basis, pin.carry));
    }
    if (pin && pin.rootId) {
      const ev = await evaluatePin(pin);
      if (ev.dispute) { if (k.emit) k.emit("lock", { t: "dispute", old: touchedOld, why: ev.disputeWhy, ask: ev.ask }); return { ok: true, carried: false, dispute: true, disputeWhy: ev.disputeWhy, ask: ev.ask || null, asked: true }; }
      if (ev.res && ev.res.out && !ev.keyOnlyDecided) {
        if (pin.knownBeforeOutcome) return Object.assign({ dispute: false, asked: false }, await carryOutFriend(k, touchedOld, ev.res.out, o.newTid || "", ev.allLines, { pactId: ev.headId, caseId: ev.keyCase.id }));
        if (k.emit) k.emit("lock", { t: "ask", old: touchedOld, to: ev.res.out, why: "met_together" });
        return { ok: true, carried: false, dispute: false, asked: true, out: ev.res.out };
      }
    }
    if (k.emit) k.emit("lock", { t: "ingest", old: touchedOld });
    return { ok: true, carried: false, dispute: false, asked: false };
  }

  async function knownPubsOf(k) {
    const out = new Set();
    if (k.trust) for (const p of ((await k.trust.directory().catch(() => ({ people: [] }))).people || [])) if (p && p.pub && Array.isArray(p.tags) && p.tags.some((t) => !["blocked", "ignored"].includes(t))) out.add(lc(p.pub));
    const bs = B() && typeof B()._state === "function" ? B()._state(k) : null;
    if (bs && bs.edges) for (const pub of bs.edges.keys()) out.add(lc(pub));
    return out;
  }
  async function lockCases(k) {
    const s = st(k), me = lc(k.id.pubHex), known = await knownPubsOf(k), out = [], seenIds = new Set();
    for (const [oldPub, pin] of s.pins) {
      if (oldPub === me || (pin.carry && pin.carry.done) || !pin.rootId) continue;
      const ev = await evaluatePin(pin), candidates = new Set();
      if (ev.res && ev.res.out) candidates.add(ev.res.out);
      if (ev.ask) for (const a of ev.ask) candidates.add(a);
      if (ev.res && ev.res.votes) for (const a of Object.keys(ev.res.votes)) candidates.add(a);
      for (const cl of s.claims.values()) if (lc(cl.old) === oldPub) candidates.add(lc(cl.new));
      if (ev.dispute && !candidates.size) {
        const id = "dispute-" + oldPub.slice(0, 16); seenIds.add(id);
        out.push({ id, old: oldPub, new: "", newTid: "", kind: "pact-dispute", pinned: true, pinnedPactId: pin.rootId, dispute: true, disputeWhy: ev.disputeWhy, ask: ev.ask || null, knownSigned: 0, knownSigners: [], totalSigned: 0, canSign: false, iSigned: false, ts: nowMs(), summary: `Lock promise in dispute for ${oldPub.slice(0, 8)}` });
        continue;
      }
      for (const cand of candidates) {
        const id = oldPub.slice(0, 16) + "-" + cand.slice(0, 16); if (seenIds.has(id)) continue; seenIds.add(id);
        const vm = s.vouches.get(oldPub + ":" + cand), allSigners = [...new Set([...((ev.res && ev.res.from && ev.res.from[cand]) || []).map(lc), ...(vm ? [...vm.keys()] : [])])];
        const knownSigners = allSigners.filter((p) => known.has(p)), cl = s.claims.get(oldPub + ":" + cand);
        out.push({ id, old: oldPub, new: cand, newTid: (cl && cl.newTid) || "", kind: ev.dispute ? "pact-dispute" : (!pin.knownBeforeOutcome && ev.res && ev.res.out === cand ? "met-together" : "pact-key"), pinned: true, pinnedPactId: pin.rootId, headId: ev.headId || "", dispute: !!ev.dispute, disputeWhy: ev.disputeWhy || "", ask: ev.ask || null, knownSigned: knownSigners.length, knownSigners, totalSigned: allSigners.length, canSign: true, inWho: whoHas(ev.headPact, me), iSigned: allSigners.includes(me), ts: (cl && cl.ts) || nowMs(), summary: `${oldPub.slice(0, 8)} → ${cand.slice(0, 8)}${ev.dispute ? " (dispute)" : " (pinned promise)"}` });
      }
    }
    for (const [ck, cl] of s.claims) {
      const oldPub = lc(cl.old), newPub = lc(cl.new); if (oldPub === me) continue;
      const pin = s.pins.get(oldPub); if (pin && ((pin.carry && pin.carry.done) || pin.rootId)) continue;
      const id = oldPub.slice(0, 16) + "-" + newPub.slice(0, 16); if (seenIds.has(id)) continue; seenIds.add(id);
      const vm = s.vouches.get(ck), allSigners = vm ? [...vm.keys()] : [], knownSigners = allSigners.filter((p) => known.has(p));
      out.push({ id, old: oldPub, new: newPub, newTid: cl.newTid || "", kind: "no-pact", pinned: false, pinnedPactId: "", dispute: false, disputeWhy: "", ask: null, knownSigned: knownSigners.length, knownSigners, totalSigned: allSigners.length, canSign: true, inWho: false, iSigned: allSigners.includes(me), ts: cl.ts || nowMs(), summary: `No promise on file: ${oldPub.slice(0, 8)} → ${newPub.slice(0, 8)} (${knownSigners.length} you know signed)` });
    }
    return out;
  }
  async function lockSign(k, p) {
    assertHostOnly(p, "lock.sign");
    const o = obj(p), s = st(k), me = lc(k.id.pubHex), ts = o.at != null ? Number(o.at) : nowMs();
    let oldPub = lc(o.old || ""), newPub = lc(o.out || o.new || ""), newTid = String(o.newTid || "");
    if (o.id) { const found = (await lockCases(k)).find((c) => c.id === o.id); if (!found) throw mkErr("not_found", "Waiting lock case not found: " + o.id); oldPub = found.old; newPub = found.new; newTid = found.newTid || newTid; }
    if (!PUB_RE.test(oldPub) || !PUB_RE.test(newPub)) throw mkErr("bad_args", "old and out/new pubkeys required");
    const pin = s.pins.get(oldPub);
    if (pin && pin.rootId) {
      const ev = await evaluatePin(pin), headId = ev.headId || pin.rootId, headPact = ev.headPact || pin.pacts.get(headId);
      if (whoHas(headPact, me) && !ev.dispute) {
        const keyCase = await P().open(headId, ["key"], 0, true);
        const line = await signOwnPactLine(k, { pact: headId, of: keyCase.id, out: newPub, was: [], ts });
        pin.lines.set(await P().nameOf(line), line); await saveState(k);
        for (const peer of livePeersOf(k)) { try { peer.send({ t: "lock.line", old: oldPub, lines: [line] }); } catch {} }
        const evAfter = await evaluatePin(pin);
        if (!evAfter.dispute && evAfter.res && evAfter.res.out === newPub) return Object.assign({ ok: true, line }, await carryOutFriend(k, oldPub, newPub, newTid, evAfter.allLines, { pactId: headId, caseId: keyCase.id }));
        if (k.emit) k.emit("lock", { t: "signed", old: oldPub, out: newPub });
        return { ok: true, carried: false, line, need: evAfter.res ? evAfter.res.need : 0 };
      }
    }
    const vouch = { v: VOUCH_V, old: oldPub, new: newPub, by: me, ts };
    vouch.sig = U().hex(await k.id.sign(vouchPayload(vouch)));
    const ck = oldPub + ":" + newPub; let vm = s.vouches.get(ck); if (!vm) { vm = new Map(); s.vouches.set(ck, vm); } vm.set(me, vouch);
    await saveState(k);
    for (const peer of livePeersOf(k)) { try { peer.send({ t: "lock.vouch", vouch }); } catch {} }
    return Object.assign({ ok: true, vouch }, await carryOutFriend(k, oldPub, newPub, newTid, [vouch], {}));
  }

  // ---- Own devices, 6-digit comparison code & crash-safe lock.move.* ------------------------
  async function recordPeerDevPub(k, deviceId, devPub, at) {
    const did = String(deviceId || "").trim(), pub = lc(devPub), s = st(k);
    if (!did || !PUB_RE.test(pub) || did === ownDeviceIdOf(k)) return;
    const ex = s.devPins.get(did);
    if (!ex) { s.devPins.set(did, { devPub: pub, firstSeen: at, conflicts: [], confirmedPubs: {} }); await saveState(k); return; }
    if (ex.devPub !== pub && !ex.conflicts.some((c) => c.devPub === pub)) { ex.conflicts.push({ devPub: pub, seenAt: at }); await saveState(k); if (k.emit) k.emit("lock", { t: "device_key_conflict", deviceId: did, pinnedPub: ex.devPub, rivalPub: pub }); }
  }
  async function lockDeviceCode(k, p) {
    const o = obj(p), s = st(k), l1 = lc(k.id.pubHex), myDev = await ensureDevKey(k), pin = o.deviceId ? s.devPins.get(String(o.deviceId)) : null;
    const peerPub = o.peerDevPub ? lc(o.peerDevPub) : (pin ? pin.devPub : "");
    if (!PUB_RE.test(peerPub)) throw mkErr("no_pinned_key", "No pinned transport key for that device");
    return Object.assign({ ok: true, l1, myDevPub: myDev.pubHex, peerDevPub: peerPub }, await deviceConfirmCode(l1, myDev.pubHex, peerPub));
  }
  async function lockConfirmDevice(k, p) {
    assertHostOnly(p, "lock.confirmDevice");
    const o = obj(p), s = st(k), at = o.at != null ? Number(o.at) : nowMs(), did = String(o.deviceId || "").trim();
    if (!did) throw mkErr("bad_device", "deviceId required");
    const l1 = lc(k.id.pubHex), myDev = await ensureDevKey(k), pin = s.devPins.get(did), targetPub = o.devPub ? lc(o.devPub) : (pin ? pin.devPub : "");
    if (!PUB_RE.test(targetPub)) throw mkErr("no_pinned_key", "No transport key known for device " + did);
    const exp = await deviceConfirmCode(l1, myDev.pubHex, targetPub), normD = String(o.code || "").replace(/[^0-9]/g, "");
    if (!(normD.length === 6 && ctEqual(normD, exp.digits))) throw mkErr("code_mismatch", "Confirmation code does not match");
    s.devPins.set(did, pin ? Object.assign({}, pin, { devPub: targetPub, conflicts: [], confirmedPubs: Object.assign({}, pin.confirmedPubs, { [targetPub]: at }) }) : { devPub: targetPub, firstSeen: at, conflicts: [], confirmedPubs: { [targetPub]: at } });
    await saveState(k);
    return { ok: true, deviceId: did, devPub: targetPub, confirmed: true, code: exp.code };
  }
  async function listOwnDevicesForMove(k) {
    const s = st(k), meId = ownDeviceIdOf(k), l1 = lc(k.id.pubHex), myDev = await ensureDevKey(k), byId = new Map();
    byId.set(meId, { id: meId, name: (k.config && k.config.deviceName) || "This device", here: true, canCarry: true, devPub: myDev.pubHex, needsCodeConfirm: false, keyChanged: false });
    if (k._svc && k._svc.has("devices")) for (const d of (((await k.call("devices.list").catch(() => null)) || {}).devices || [])) if (d && d.id && !byId.has(d.id)) byId.set(d.id, { id: d.id, name: d.name || d.id.slice(0, 8), here: false, canCarry: false });
    for (const did of s.devPins.keys()) if (!byId.has(did)) byId.set(did, { id: did, name: did.slice(0, 8), here: false, canCarry: false });
    for (const [did, row] of byId) {
      if (row.here) continue;
      const pin = s.devPins.get(did); if (!pin || !PUB_RE.test(pin.devPub)) { row.canCarry = false; row.reason = "no_pinned_key"; continue; }
      const keyChanged = !!(pin.conflicts && pin.conflicts.length), confirmed = !!(pin.confirmedPubs && pin.confirmedPubs[pin.devPub]);
      row.devPub = pin.devPub; row.keyChanged = keyChanged; row.canCarry = confirmed && !keyChanged; row.needsCodeConfirm = !row.canCarry;
      row.confirmCode = await deviceConfirmCode(l1, myDev.pubHex, pin.devPub);
    }
    return [...byId.values()];
  }

  const readMoveTx = () => { try { return typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(MOVE_TX_KEY) || "null") : null; } catch { return null; } };
  const writeMoveTx = (tx) => { try { if (typeof localStorage !== "undefined") { if (tx) localStorage.setItem(MOVE_TX_KEY, JSON.stringify(tx)); else localStorage.removeItem(MOVE_TX_KEY); } } catch {} };
  const acquireLease = (oldSfx) => { try { if (typeof localStorage === "undefined") return true; const raw = localStorage.getItem(MOVE_LOCK_KEY), now = nowMs(); if (raw) { const c = JSON.parse(raw); if (c && c.oldSfx === oldSfx && c.tabId !== TAB_ID && (now - (Number(c.ts) || 0)) < 30000) return false; } localStorage.setItem(MOVE_LOCK_KEY, JSON.stringify({ tabId: TAB_ID, oldSfx, ts: now })); return true; } catch { return true; } };
  const releaseLease = () => { try { const raw = typeof localStorage !== "undefined" ? localStorage.getItem(MOVE_LOCK_KEY) : null; if (raw && JSON.parse(raw).tabId === TAB_ID) localStorage.removeItem(MOVE_LOCK_KEY); } catch {} };
  async function withMoveLock(oldSfx, fn) {
    if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
      let ran = false;
      const out = await navigator.locks.request("eus-lock-move:" + oldSfx, { mode: "exclusive", ifAvailable: true }, async (lk) => {
        if (!lk || !acquireLease(oldSfx)) throw mkErr("move_in_progress", "Another tab is already running a lock move");
        ran = true; try { return await fn(); } finally { releaseLease(); }
      });
      if (!ran) throw mkErr("move_in_progress", "Another tab is already running a lock move");
      return out;
    }
    if (!acquireLease(oldSfx)) throw mkErr("move_in_progress", "Another tab is already running a lock move");
    try { return await fn(); } finally { releaseLease(); }
  }
  async function migrateOwnData(k, newId, newCore) {
    const oldPub = lc(k.id.pubHex), newPub = lc(newId.pubHex), oldTid = k.id.traceid, newTid = newId.traceid, S = L().Seal;
    const blobHashes = new Set(), allClaims = [];
    if (k.ledger && typeof k.ledger.each === "function") await k.ledger.each("", (c) => { if (!c || !c.path) return; allClaims.push(c); if (c.hash) blobHashes.add(c.hash); if (c.meta) blobHashes.add(c.meta); });
    for (const h of blobHashes) { if (!HASH_RE.test(h) || await newCore.blobs.has(h).catch(() => false)) continue; const b = await k.blobs.get(h).catch(() => undefined); if (b !== undefined) await newCore.blobs.put(b).catch(() => {}); }
    for (const c of allClaims) await newCore.ledger.merge(c).catch(() => {});
    const latestOwn = new Map();
    for (const c of allClaims) {
      if (lc(c.pub) !== oldPub || !c.hash) continue;
      const segs = String(c.path).split("\n").filter(Boolean);
      if ((segs[0] !== "contact" && segs[0] !== "profile" && segs[0] !== "activity") || segs[1] !== oldTid || lc(segs[2]) !== oldPub) continue;
      const prev = latestOwn.get(c.path); if (!prev || c.ts >= prev.ts) latestOwn.set(c.path, c);
    }
    for (const [pk, c] of latestOwn) {
      const segs = pk.split("\n").filter(Boolean), dest = [segs[0], newTid, newPub, ...segs.slice(3)];
      if (segs.includes(".keys")) continue;
      const meta = c.meta ? await k.blobs.getJSON(c.meta).catch(() => null) : null;
      if (meta && meta.sealed && S && meta.cipherHash && meta.contentHash) {
        const cipher = await k.blobs.get(meta.cipherHash).catch(() => null), keyBytes = await k.db.resolve(S.keyPath(segs, meta.contentHash)).catch(() => null);
        if (cipher && keyBytes) {
          let plain = null, se = null;
          try {
            plain = await S.openBytes(cipher, keyBytes, U().unhex(meta.iv));
            se = await S.sealBytes(plain);
            const ph = await newCore.blobs.put(plain), ch = await newCore.blobs.put(se.cipher), mh = await newCore.blobs.putJSON(Object.assign({}, meta, { contentHash: ph, cipherHash: ch, iv: U().hex(se.iv) }));
            await newCore.db.write(S.keyPath(dest, ph), se.keyRaw).catch(() => {});
            await newCore.ledger.claim(newId, dest, ph, mh).catch(() => {});
            continue;
          } catch {} finally { wipeBuf(plain, se && se.keyRaw); }
        }
      }
      await newCore.ledger.claim(newId, dest, c.hash, c.meta || undefined).catch(() => {});
    }
    if (k.local && newCore.local && typeof k.local.keys === "function") {
      const mapSeg = (x) => (lc(x) === oldPub ? newPub : (x === oldTid ? newTid : x));
      for (const ks of await k.local.keys().catch(() => [])) {
        const segs = String(ks).split("\n").filter(Boolean);
        if (!segs.length || (segs[0] !== "app" && segs[0] !== "pkg" && segs[0] !== "github")) continue;
        const val = await k.local.get(segs).catch(() => undefined); if (val === undefined) continue;
        let mv = val;
        if (segs[0] === "github" && segs[1] === "installed" && val && typeof val === "object") { mv = {}; for (const [gk, gv] of Object.entries(val)) mv[gk.split("\n").map(mapSeg).join("\n")] = Object.assign({}, gv, Array.isArray(gv.path) ? { path: gv.path.map(mapSeg) } : {}); }
        await newCore.local.set(segs.map(mapSeg), mv).catch(() => {});
      }
    }
  }
  function clearLocalSlot(oldSfx) {
    try {
      if (typeof localStorage === "undefined") return;
      if (localStorage.getItem("eus-auto") === oldSfx) localStorage.removeItem("eus-auto");
      localStorage.removeItem("eus-auto-k:" + oldSfx);
      const r = JSON.parse(localStorage.getItem("lt-local-ids") || "[]");
      if (Array.isArray(r)) localStorage.setItem("lt-local-ids", JSON.stringify(r.filter((x) => x && x.suffix !== oldSfx)));
    } catch {}
  }
  async function swapVaultAndGate(oldSfx, newId, o) {
    const V = L().Vault, R = L().Restore, newSfx = lc(newId.pubHex).slice(0, 16);
    let hadAuto = false; try { hadAuto = typeof localStorage !== "undefined" && localStorage.getItem("eus-auto") === oldSfx; } catch {}
    if (V) {
      const usePin = (o && (o.newPin || o.pin)) || "";
      if (usePin || hadAuto || (o && o.autoOpen)) {
        if (await V.has(newSfx).catch(() => false)) await V.clear(newSfx).catch(() => {});
        await (usePin ? V.lock(newId, usePin) : V.lockDevice(newId)).catch(() => {});
        if (!usePin || hadAuto) try { if (typeof localStorage !== "undefined") localStorage.setItem("eus-auto", newSfx); } catch {}
      }
      await V.clear(oldSfx).catch(() => {});
    }
    try { if (R && typeof R.touch === "function") R.touch(newId); } catch {}
    clearLocalSlot(oldSfx);
  }
  function sendMoveToPeer(peer, m) {
    const prop = m && m.proposal;
    if (!peer || !peer.authed || !prop) return;
    if (prop.pact) { try { peer.send({ t: "lock.pact", pact: prop.pact, pacts: prop.pacts, openLine: prop.openLine, lines: [...(prop.amendLines || []), ...(prop.lines || [])], newTid: m.newTid }); } catch {} }
    else if (prop.claim) { try { peer.send({ t: "lock.claim", claim: prop.claim }); } catch {} }
  }
  async function finishMoveAnnounce(k, tx, o) {
    const newPub = lc(k.id.pubHex), s = st(k), at = (o && o.at != null) ? Number(o.at) : nowMs(), prop = tx.proposal || {};
    if (tx.handoffs) { for (const [did, env] of Object.entries(tx.handoffs)) s.handoffs.set(did, env); }
    if (prop.pact || prop.claim) {
      s.recentMoves = (s.recentMoves || []).filter((x) => !(x.oldPub === tx.oldPub && x.newPub === newPub));
      s.recentMoves.push({ oldPub: tx.oldPub, newPub, newTid: tx.newTid, proposal: prop, at });
      if (s.recentMoves.length > 8) s.recentMoves = s.recentMoves.slice(-8);
    }
    await saveState(k);
    if (k._svc && k._svc.has("bond") && !(o && o.notifyBonds === false)) {
      if (Array.isArray(tx.oldBondWords) && tx.oldBondWords.length && B() && typeof B()._carryWordOnMove === "function") {
        await B()._carryWordOnMove(k, tx.oldBondWords).catch(() => {});
      }
      await k.call("bond.renew", { old: tx.oldPub, peers: [], at }).catch(() => {});
    }
    for (const peer of livePeersOf(k)) {
      const did = String(peer.deviceId || peer.sid || "");
      if (did && s.handoffs.has(did)) { try { peer.send({ t: "lock.handoff", owner: tx.oldPub, newPub, deviceId: did, envelope: s.handoffs.get(did), at }); } catch {} }
      sendMoveToPeer(peer, { oldPub: tx.oldPub, newPub, newTid: tx.newTid, proposal: prop, at });
    }
    if (tx.oldSfx && L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(tx.oldSfx).catch(() => {});
    writeMoveTx(null);
    try { if (typeof BroadcastChannel === "function") { const bc = new BroadcastChannel("eus-lock-move"); bc.postMessage({ t: "moved", tabId: TAB_ID, oldSfx: tx.oldSfx, newSfx: tx.newSfx, newPub }); bc.close(); } } catch {}
    if (k.emit) k.emit("lock", { t: "move_done", oldPub: tx.oldPub, newPub, newTid: k.id.traceid });
    return { ok: true, phase: "done", oldPub: tx.oldPub, newPub, newTid: k.id.traceid, proposal: prop, handoffs: tx.handoffs || {} };
  }
  async function lockMovePlan(k) {
    assertHostOnly({}, "lock.move.plan");
    const v = await lockView(k), devices = await listOwnDevicesForMove(k);
    return { ok: true, l1: lc(k.id.pubHex), tid: k.id.traceid, hasL2: v.hasL2, state: v.state, dispute: v.dispute, canAutoCarry: v.state === "active" && !v.dispute, devices };
  }
  async function lockMoveStatus() {
    const tx = readMoveTx();
    if (!tx) return { active: false, phase: "idle", pct: 0, cancelable: false, announced: false };
    return { active: tx.phase !== "done", phase: tx.phase, pct: { prepare: 20, migrated: 55, vault_swapping: 75, swapped: 85, announcing: 90, done: 100 }[tx.phase] || 0, cancelable: !tx.announced, announced: !!tx.announced, oldPub: tx.oldPub, newPub: tx.newPub };
  }
  async function lockMoveCancel() {
    const tx = readMoveTx();
    if (!tx) return { ok: true, cancelled: false, canceled: false };
    if (tx.announced) throw mkErr("too_late", "Move already announced; cannot cancel");
    if (tx.newSfx && L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(tx.newSfx).catch(() => {});
    writeMoveTx(null);
    return { ok: true, cancelled: true, canceled: true };
  }
  async function lockMoveStart(k, p) {
    assertHostOnly(p, "lock.move.start");
    const o = obj(p), s = st(k), at = o.at != null ? Number(o.at) : nowMs(), oldPub = lc(k.id.pubHex), oldSfx = oldPub.slice(0, 16), myDevId = ownDeviceIdOf(k);
    const existingTx = readMoveTx();
    if (existingTx && (existingTx.phase === "swapped" || existingTx.phase === "announcing" || existingTx.announced) && lc(existingTx.newPub) === oldPub) return finishMoveAnnounce(k, existingTx, o);
    return withMoveLock(oldSfx, async () => {
      const newTid = String(o.newTid || k.id.traceid).trim();
      const newId = o.newIdentity || (Array.isArray(o.newAnswers) && o.newAnswers.length === 3 ? await L().deriveIdentity(o.newAnswers, newTid, { v: o.v != null ? o.v : 2, onStep: o.onStep }) : null);
      if (!newId) throw mkErr("bad_answers", "lock.move.start requires 3 newAnswers");
      const newPub = lc(newId.pubHex), newSfx = newPub.slice(0, 16);
      if (newPub === oldPub) throw mkErr("same_key", "New answers produce the same key");
      const carryDevices = [...new Set([myDevId, ...(Array.isArray(o.carryDevices) ? o.carryDevices.map(String).filter(Boolean) : [])])].sort();
      const devices = await listOwnDevicesForMove(k);
      for (const did of carryDevices) {
        if (did === myDevId) continue;
        const row = devices.find((d) => d.id === did);
        if (!row || !row.canCarry) throw mkErr("unconfirmed_device", "Device " + did + " requires short comparison code confirmation before carrying");
      }
      const viewBefore = await lockView(k);
      let proposal;
      if (viewBefore.state === "active") {
        proposal = await lockPropose(k, { newPub, newTid, factor: o.factor, lines: o.lines, at });
        if (!proposal.decided && o.factor) throw mkErr("not_enough", "Provided factor did not meet promise threshold");
      } else {
        const claim = { v: NOPACT_V, kind: "no-pact", old: oldPub, new: newPub, newTid, ts: at };
        claim.sigNew = U().hex(await newId.sign(noPactPayload(claim)));
        proposal = { ok: true, kind: "no-pact", claim, lines: [] };
      }
      const oldBondWords = k._svc && k._svc.has("bond")
        ? (((await k.call("bond.word", {}).catch(() => null)) || {}).rules || []).filter((r) => r && r.signed && r.hash).map((r) => lc(r.hash))
        : [];
      const tx = { id: randHex(8), phase: "prepare", announced: false, oldPub, oldSfx, newPub, newSfx, newTid, carryDevices, proposal, handoffs: {}, oldBondWords };
      writeMoveTx(tx);
      if (o._stopAfter === "prepare") return { ok: true, paused: true, cancelable: true, phase: "prepare", newPub, tx };
      const newCore = await L().openCore(newId);
      await migrateOwnData(k, newId, newCore);
      for (const did of carryDevices) {
        if (did === myDevId) continue;
        const pin = s.devPins.get(did);
        if (pin && PUB_RE.test(pin.devPub)) {
          tx.handoffs[did] = await sealHandoffToDevice(pin.devPub, { oldPub, newPub, newTid, seedHex: U().hex(newId.seed), pact: proposal.pact || null, openLine: proposal.openLine || null, pacts: proposal.pacts || [], lines: [...(proposal.amendLines || []), ...(proposal.lines || [])] });
          s.handoffs.set(did, tx.handoffs[did]);
        }
      }
      if (newCore.local && Object.keys(tx.handoffs).length) await newCore.local.set(["lock", "handoffs"], tx.handoffs).catch(() => {});
      tx.phase = "migrated"; writeMoveTx(tx);
      if (o._stopAfter === "migrated") return { ok: true, paused: true, cancelable: true, phase: "migrated", newPub, tx };
      tx.phase = "vault_swapping"; writeMoveTx(tx);
      if (o._stopAfter === "before_vault_swap") return { ok: true, paused: true, cancelable: true, phase: "vault_swapping", newPub, tx };
      const carryFactor = o.newFactor || o.factor || null;
      const prevMeta = s.own && s.own.headId && s.own.meta ? s.own.meta[s.own.headId] : null;
      const prevFriends = prevMeta ? prevMeta.entries.filter((e) => e.kind === "friend").map((e) => ({ pub: e.pub, name: e.name, w: e.w })) : [];
      const prevN = prevMeta ? prevMeta.n : 4;
      await swapVaultAndGate(oldSfx, newId, o);
      tx.phase = "swapped"; tx.announced = true; writeMoveTx(tx);
      if (o._stopAfter === "swapped") return { ok: true, paused: true, cancelable: false, phase: "swapped", newPub, tx };
      if (typeof k.switchIdentityInPlace === "function") await k.switchIdentityInPlace(newId, newCore, { skipP2P: !!o.skipP2P });
      if (carryFactor || prevFriends.length) await lockWrite(k, { factor: carryFactor || undefined, friends: prevFriends, n: prevN, at: at + 1 }).catch(() => {});
      return finishMoveAnnounce(k, tx, o);
    });
  }
  async function lockApplyOwnRotation(k, p) {
    assertHostOnly(p, "lock.applyOwnRotation");
    const o = obj(p), s = st(k), me = lc(k.id.pubHex), oldSfx = me.slice(0, 16);
    await lockIngest(k, { pact: o.pact, pacts: o.pacts, openLine: o.openLine, lines: o.lines });
    const pin = s.pins.get(me), ev = pin ? await evaluatePin(pin) : null;
    if (!ev || ev.dispute || !ev.res || !ev.res.out) throw mkErr("not_decided", "Own rotation is not decided by pinned promise");
    const newPub = lc(ev.res.out);
    if (o.handoff) {
      const myDev = await ensureDevKey(k), plain = await openHandoffOnDevice(myDev, o.handoff);
      if (lc(plain.oldPub) !== me || lc(plain.newPub) !== newPub || !HASH_RE.test(lc(plain.seedHex))) throw mkErr("bad_handoff", "Handoff mismatch");
      if (o.switchNow && typeof k.switchIdentityInPlace === "function") {
        const seed = U().unhex(plain.seedHex), kp = await L().ed25519.keypairFromSeed(seed);
        const newId = { seed, pub: kp.pub, pubHex: U().hex(kp.pub), traceid: plain.newTid || k.id.traceid, sign: (m) => L().ed25519.sign(seed, m) };
        const newCore = await L().openCore(newId);
        await migrateOwnData(k, newId, newCore);
        await swapVaultAndGate(oldSfx, newId, { autoOpen: true });
        await k.switchIdentityInPlace(newId, newCore, { skipP2P: !!o.skipP2P });
        if (L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(oldSfx).catch(() => {});
      }
      return { ok: true, action: "carried", carried: true, signedOut: false, oldPub: me, newPub, newTid: plain.newTid || k.id.traceid };
    }
    if (o.wipeNow) {
      if (L().Vault && typeof L().Vault.clear === "function") await L().Vault.clear(oldSfx).catch(() => {});
      if (L().Restore && typeof L().Restore.drop === "function") await L().Restore.drop(oldSfx).catch(() => {});
      clearLocalSlot(oldSfx);
      if (k.id && k.id.seed) wipeBuf(k.id.seed);
    }
    if (k.emit) k.emit("lock", { t: "signed_out", oldPub: me, newPub });
    return { ok: true, action: "cutoff", carried: false, signedOut: true, oldPub: me, newPub };
  }

  // ---- Mechanical bridge for core/bond.js ---------------------------------------------------
  function isIdentityFrozen(k, oldPub) { const pin = st(k).pins.get(lc(oldPub)); return !!(pin && pin.rootId && !pin.manualApproved && pin.rivals.size > 0); }
  async function verifyLockCarry(k, oldPubIn, newPubIn) {
    const oldPub = lc(oldPubIn), newPub = lc(newPubIn), pin = st(k).pins.get(oldPub);
    if (!pin) return { ok: false, auto: false, frozen: false };
    if (pin.manualApproved && pin.manualApproved.to === newPub) return { ok: true, auto: true, frozen: false, reason: "lock_signed" };
    if (!pin.rootId) return { ok: false, auto: false, frozen: false };
    const ev = await evaluatePin(pin);
    if (ev.dispute) return { ok: false, auto: false, frozen: true, why: "Lock promise in dispute: " + ev.disputeWhy };
    if (ev.res && ev.res.out === newPub && !ev.keyOnlyDecided && pin.knownBeforeOutcome) return { ok: true, auto: true, frozen: false, reason: "pact_decided" };
    return { ok: false, auto: false, frozen: false };
  }

  // ---- Load, path watchers, live frame handler, mount ---------------------------------------
  async function loadState(k) {
    const s = st(k); if (s.loaded) return; s.loaded = true;
    const me = lc(k.id.pubHex);
    if (k.local && typeof k.local.get === "function") {
      const dk = await k.local.get(["lock", "devkey2"]).catch(() => null);
      if (dk && dk.pkcs8Hex && dk.pubHex) s.devKey = dk;
      const sv = await k.local.get(["lock", "state"]).catch(() => null);
      if (sv && sv.v === 3) {
        if (sv.own) s.own = sv.own;
        if (sv.legacyLock) s.legacyLock = true;
        for (const p of sv.pins || []) s.pins.set(p.oldPub, { rootId: p.rootId, pacts: new Map(p.pacts || []), openLines: new Map(p.openLines || []), orphans: new Map(p.orphans || []), rivals: new Set(p.rivals || []), lines: new Map(p.lines || []), knownBeforeOutcome: !!p.knownBeforeOutcome, carry: p.carry || null, manualApproved: p.manualApproved || null });
        for (const [ck, v] of sv.claims || []) s.claims.set(ck, v);
        for (const [ck, arr] of sv.vouches || []) s.vouches.set(ck, new Map((arr || []).map((x) => [x.by, x])));
        for (const [did, rec] of sv.devPins || []) s.devPins.set(did, rec);
        for (const [did, env] of sv.handoffs || []) s.handoffs.set(did, env);
        if (Array.isArray(sv.recentMoves)) s.recentMoves = sv.recentMoves.slice(-8);
      }
      if (!s.own || !s.own.headId) {
        const oldPairs = await k.local.get(["lock", "pairings"]).catch(() => null);
        if (oldPairs && Array.isArray(oldPairs[me]) && oldPairs[me].length > 0) s.legacyLock = true;
      }
    }
    if (k.db && k.trust && typeof k.trust.activityHome === "function") {
      const ownDoc = await k.db.resolveJSON([...k.trust.activityHome(), "lock"]).catch(() => null);
      if (ownDoc && ownDoc.own) await adoptOwnState(k, ownDoc.own).catch(() => {});
    }
    await ensureDevKey(k).catch(() => {});
    const tx = readMoveTx();
    if (tx && (tx.phase === "swapped" || tx.phase === "announcing" || tx.announced) && lc(tx.newPub) === me) await finishMoveAnnounce(k, tx, {}).catch(() => {});
    await resumePendingCarries(k).catch(() => {});
  }
  async function onLockFrame(k, peer, h) {
    if (!peer || !peer.authed || !h || typeof h.t !== "string") return;
    if (h.t === "lock.dev.pub" && lc(peer.pub) === lc(k.id.pubHex)) return recordPeerDevPub(k, h.deviceId || peer.deviceId, h.devPub, nowMs());
    if (h.t === "lock.own" && lc(peer.pub) === lc(k.id.pubHex)) return adoptOwnState(k, h.own);
    if (h.t === "lock.pact" || h.t === "lock.line" || h.t === "lock.claim" || h.t === "lock.vouch") await lockIngest(k, { pact: h.pact, pacts: h.pacts, openLine: h.openLine, lines: [...(h.amendLines || []), ...(h.lines || [])], claim: h.claim, vouches: h.vouch ? [h.vouch] : h.vouches, newTid: h.newTid });
    if (h.t === "lock.handoff" && lc(h.owner) === lc(k.id.pubHex) && k.emit) k.emit("lock", { t: "handoff_received", owner: h.owner, newPub: h.newPub, envelope: h.envelope });
  }
  function mount(k) {
    const s = st(k);
    if (k.frames && typeof k.frames.on === "function") k.frames.on("lock", (peer, h) => { onLockFrame(k, peer, h).catch(() => {}); });
    if (k.db && typeof k.db.watch === "function") {
      const watchDoc = (root) => k.db.watch([root], (p, _pub, rec) => {
        const segs = String(p || "").split("\n").filter(Boolean);
        if (segs[segs.length - 1] !== "lock") return;
        ((rec && rec.hash && k.blobs) ? k.blobs.getJSON(rec.hash) : k.db.resolveJSON(segs)).then((doc) => {
          if (!doc || typeof doc !== "object") return;
          if (doc.own && root === "activity") return adoptOwnState(k, doc.own);
          if (doc.pact) return lockIngest(k, { pact: doc.pact, pacts: doc.pacts, openLine: doc.openLine, lines: doc.amendLines || [] });
        }).catch(() => {});
      });
      watchDoc("activity"); watchDoc("profile");
    }
    if (k.on && !k._lockListenersWired) {
      k._lockListenersWired = true;
      k.on("identity", () => S.delete(k));
      k.on("peer", (peer) => {
        if (!peer || !peer.authed || !peer.pub) return;
        const curS = st(k), pPub = lc(peer.pub), me = lc(k.id.pubHex), did = String(peer.deviceId || peer.sid || "");
        if (pPub === me) {
          ensureDevKey(k).then((dk) => { try { peer.send({ t: "lock.dev.pub", deviceId: ownDeviceIdOf(k), devPub: dk.pubHex }); } catch {} }).catch(() => {});
          if (curS.own && curS.own.headId) { try { peer.send({ t: "lock.own", own: curS.own }); } catch {} }
        } else {
          if (curS.own && curS.own.headId) {
            const bundle = buildOwnBundle(k);
            if (bundle) { try { peer.send(Object.assign({ t: "lock.pact" }, bundle)); } catch {} }
          }
          for (const m of curS.recentMoves || []) sendMoveToPeer(peer, m);
        }
        if (did && curS.handoffs.has(did)) { try { peer.send({ t: "lock.handoff", newPub: me, deviceId: did, envelope: curS.handoffs.get(did) }); } catch {} }
        resumePendingCarries(k).catch(() => {});
      });
      k.on("bond", (ev) => { if (ev && (ev.t === "state" || ev.t === "kin" || ev.t === "flow")) resumePendingCarries(k).catch(() => {}); });
    }
    s.ready = loadState(k).catch(() => {});
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    k.svc("lock", {
      open: (p) => { if (!L().LockPanel) throw new Error("no screen here"); return L().LockPanel.open(k, p); },
      view: ready(lockView), status: ready(lockStatus), write: ready(lockWrite), propose: ready(lockPropose), signExternal: ready(lockSignExternal),
      ingest: ready(lockIngest), cases: ready(lockCases), sign: ready(lockSign), resumeCarry: ready((kern, p) => resumePendingCarries(kern, p && p.old)),
      strength: (p) => evaluatePasswordStrength(p && p.password, p && p.answers),
      makeKeyFile: (p) => { assertHostOnly(p, "lock.makeKeyFile"); return makeKeyFile(p && p.password).then((file) => ({ ok: true, file })); },
      deviceCode: ready(lockDeviceCode), confirmDevice: ready(lockConfirmDevice), applyOwnRotation: ready(lockApplyOwnRotation),
      "move.plan": ready(lockMovePlan), "move.start": ready(lockMoveStart), "move.status": ready(lockMoveStatus), "move.cancel": ready(lockMoveCancel),
    }, {
      _hint: "Identity lock as one promise on core/pact.js: open weighted `who`, pin-before-outcome, resumable 3-step carry-out, crash-safe move",
      view: { hint: "active lock promise view", sig: "", readOnly: true },
      status: { hint: "lock status & pins", sig: "", readOnly: true },
      cases: { hint: "waiting key-change cases", sig: "", readOnly: true },
      strength: { hint: "evaluate password strength", sig: "<json>", readOnly: true },
      deviceCode: { hint: "6-digit own-device comparison code", sig: "<json>", readOnly: true },
      "move.status": { hint: "in-flight move transaction status", sig: "", readOnly: true },
    });
    if (L().Matter && typeof L().Matter.source === "function") {
      L().Matter.source(k, "lock", {
        kind: "lock.change", prefix: "lock-",
        watch(kern, bump) { return kern.on ? kern.on("lock", () => bump()) : null; },
        async list(kern) {
          await st(kern).ready;
          const named = async (pub) => { const i = kern.trust ? await kern.trust.peerInfo(pub).catch(() => null) : null; return String((i && i.traceid) || "").split("@")[0] || pub.slice(0, 8); };
          return Promise.all((await lockCases(kern)).map(async (c) => ({
            at: ["key"], id: "lock-" + c.id, from: c.new || c.old, ts: c.ts || nowMs(),
            body: {
              v: "eus.matter/1", kind: "lock.change", weight: 2, text: ((who) => (c.dispute ? { en: who + ": two new keys, only one can be right", "zh-tw": who + "：出現兩把新鑰匙，只有一把是真的", "zh-cn": who + "：出现两把新钥匙，只有一把是真的" } : { en: who + " has a new key", "zh-tw": who + " 換了鑰匙", "zh-cn": who + " 换了钥匙" }))(await named(c.old)),
              facts: [...(c.new ? [{ k: { en: "New key", "zh-tw": "新鑰匙", "zh-cn": "新钥匙" }, v: c.new.slice(0, 8), t: "text" }] : []), { k: { en: "Old key", "zh-tw": "舊鑰匙", "zh-cn": "旧钥匙" }, v: c.old.slice(0, 8), t: "text" }, { k: { en: "Said beforehand who may confirm", "zh-tw": "事先定好由誰確認", "zh-cn": "事先定好由谁确认" }, v: !!c.pinned, t: "bool" }, { k: { en: "People I know who signed", "zh-tw": "我認識的人已簽", "zh-cn": "我认识的人已签" }, v: c.knownSigned, t: "num" }],
              acts: [{ id: "sign", label: { en: "Sign", "zh-tw": "簽署", "zh-cn": "签署" } }, { id: "call", label: { en: "Call", "zh-tw": "致電", "zh-cn": "致电" } }],
            },
          })));
        },
        async answer(kern, itemId, ans) {
          const cid = String(itemId || "").replace(/^lock-/, "");
          if (ans && ans.act === "sign") return lockSign(kern, { id: cid });
          if (ans && ans.act === "call") {
            const item = (await lockCases(kern)).find((x) => x.id === cid);
            return (item && kern._svc && kern._svc.has("media")) ? kern.call("media.call", { peers: [{ pub: item.old }], video: false, title: item.summary }) : false;
          }
          return false;
        },
      });
    }
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Lock: { mount, KEYFILE_V, HANDOFF_V, NOPACT_V, VOUCH_V, evaluatePasswordStrength, makeKeyFile, openKeyFile, deriveFactor, verifyLockCarry, isIdentityFrozen, _sealHandoffToDevice: sealHandoffToDevice, _openHandoffOnDevice: openHandoffOnDevice, _ensureDevKey: ensureDevKey, _ingest: lockIngest, _state: st, _setTestScrypt(p) { _testScrypt = p || null; } },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/lock.js", __lt_core_lock);
})();
