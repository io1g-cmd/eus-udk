// core/rule.js — universal data-driven rule evaluator for signed lines.
// A rule is plain signed JSON anywhere on the LineTree (no eval, no app code):
//   { v: 1, name, realm, checks: [...] }
// Checks over lines signed by one author in one realm:
//   once   — same (lane, seq), two different bodies (built-in split)
//   fixed  — a field changes value anywhere in the realm (across any lanes)
//   rising — a numeric field is lower at a higher seq in the same lane (built-in bond/* rewind)
//   range  — a numeric field is outside [min, max] (1-line check)
//   oneof  — a field is not in a literal list (1-line check)
//   step   — numeric change between two lines in a lane exceeds max (optional perMs + timeField)
//   near   — squared distance of numeric fields to a listed point chosen by idField exceeds maxDist^2
// Only integers / finite IEEE-754 numbers with +, -, *, and comparisons are used.
// Every proof is verified strictly via BigInt Ed25519 (core/ed25519.js) so every node agrees.
(function __lt_core_rule() {
  const LINE_DOMAIN = "eus-line/1\n";
  const PROOF_DOMAIN = "eus-rule-proof/1\n";
  const WORD_TEXT = "I accept that lines I sign which break this rule fade my key.";
  const SHIPPED_PATH = ["hub", "sys", "rules", "bond"];
  const SHIPPED_RULE = Object.freeze({
    v: 1,
    name: "EUS bond rules",
    realm: "*",
    checks: [
      { op: "once", name: "split" },
      { op: "rising", realm: "bond/*", field: "out", name: "rewind" },
    ],
  });

  const PUB_RE = /^[0-9a-f]{64}$/;
  const HASH_RE = /^[0-9a-f]{64}$/;
  const SIG_RE = /^[0-9a-f]{128}$/;
  const LANE_RE = /^[0-9a-f]{8,32}$/;
  const REALM_RE = /^[a-z0-9][a-z0-9/_-]{0,160}$/i;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype"]);
  const OPS = new Set(["once", "fixed", "rising", "range", "oneof", "step", "near"]);
  const ONE_LINE_OPS = new Set(["range", "oneof", "near"]);
  const RULE_INLINE_MAX = 8192;
  const MAX_CHECKS = 32;
  const MAX_FIELDS = 8;
  const CLOCK_TOL_MS = 10 * 60 * 1000;

  const L = () => window.LT;
  const U = () => L().U;
  const lc = (s) => String(s || "").toLowerCase();
  const isObj = (v) => !!(v && typeof v === "object" && !Array.isArray(v));
  const isFin = (v) => typeof v === "number" && Number.isFinite(v);

  async function verifyStrict(pubHex, msgBytes, sigHex) {
    try {
      const p = lc(pubHex), s = lc(sigHex);
      if (!PUB_RE.test(p) || !SIG_RE.test(s)) return false;
      return !!(await L().ed25519.verify(U().unhex(p), msgBytes, U().unhex(s)));
    } catch { return false; }
  }

  function lineShapeOk(line) {
    if (!isObj(line)) return false;
    if (line.v !== 1 || !PUB_RE.test(line.by || "") || !LANE_RE.test(line.lane || "")) return false;
    if (typeof line.realm !== "string" || !REALM_RE.test(line.realm)) return false;
    if (!Number.isSafeInteger(line.seq) || line.seq < 1) return false;
    if (line.body === undefined || !SIG_RE.test(line.sig || "")) return false;
    return true;
  }

  function linePayload(line) {
    return U().utf8(LINE_DOMAIN + U().canon({
      v: line.v, by: line.by, realm: line.realm, lane: line.lane, seq: line.seq, body: line.body,
    }));
  }

  /** Match a realm against a simple glob pattern (*, prefix/*, or segment *). No regex. */
  function matchRealm(pattern, realm) {
    const p = String(pattern || ""), r = String(realm || "");
    if (!p || !r) return false;
    if (p === "*") return true;
    if (p === r) return true;
    if (p.endsWith("/*")) {
      const pre = p.slice(0, -1);
      return r.startsWith(pre) && r.length > pre.length;
    }
    if (!p.includes("*")) return false;
    const ps = p.split("/"), rs = r.split("/");
    if (ps.length !== rs.length) return false;
    for (let i = 0; i < ps.length; i++) {
      if (ps[i] !== "*" && ps[i] !== rs[i]) return false;
    }
    return true;
  }

  /** Safe dotted field lookup into a line body. */
  function getField(body, field) {
    if (!isObj(body) || typeof field !== "string" || !field) return undefined;
    const parts = field.split(".");
    let cur = body;
    for (const seg of parts) {
      if (!seg || BAD_SEG.has(seg) || !isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
      cur = cur[seg];
    }
    return cur;
  }

  function whenMatches(body, when) {
    if (!when) return true;
    if (!isObj(when) || typeof when.field !== "string") return false;
    const v = getField(body, when.field);
    if (v === undefined) return false;
    return U().canon(v) === U().canon(when.eq);
  }

  function validateRule(rule) {
    if (!isObj(rule) || rule.v !== 1) return { ok: false, why: "bad rule version" };
    if (typeof rule.name !== "string" || !rule.name.trim() || rule.name.length > 120) return { ok: false, why: "bad rule name" };
    if (typeof rule.realm !== "string" || !rule.realm || rule.realm.length > 160) return { ok: false, why: "bad rule realm" };
    if (!Array.isArray(rule.checks) || !rule.checks.length || rule.checks.length > MAX_CHECKS) return { ok: false, why: "bad checks" };
    for (let i = 0; i < rule.checks.length; i++) {
      const c = rule.checks[i];
      if (!isObj(c) || !OPS.has(c.op)) return { ok: false, why: "unknown check op at " + i };
      if (c.realm != null && (typeof c.realm !== "string" || !c.realm || c.realm.length > 160)) return { ok: false, why: "bad check realm" };
      if (c.op === "fixed" || c.op === "rising" || c.op === "range" || c.op === "oneof") {
        if (typeof c.field !== "string" || !c.field) return { ok: false, why: c.op + " needs field" };
      }
      // Cross-lane `fixed` can fade an honest key on a second device or restored backup; refuse at validation.
      if (c.op === "fixed" && c.scope && c.scope !== "lane") {
        return { ok: false, why: "fixed must be per-lane to stay safe across restore and multiple devices" };
      }
      if (c.op === "range") {
        if (c.min == null && c.max == null) return { ok: false, why: "range needs min or max" };
        if (c.min != null && !isFin(c.min)) return { ok: false, why: "bad range min" };
        if (c.max != null && !isFin(c.max)) return { ok: false, why: "bad range max" };
      }
      if (c.op === "oneof") {
        if (!Array.isArray(c.values) || !c.values.length || c.values.length > 256) return { ok: false, why: "bad oneof values" };
      }
      if (c.op === "step") {
        const fs = Array.isArray(c.fields) ? c.fields : (typeof c.field === "string" ? [c.field] : null);
        if (!fs || !fs.length || fs.length > MAX_FIELDS || !fs.every((x) => typeof x === "string" && x)) return { ok: false, why: "step needs fields" };
        if (c.max != null && (!isFin(c.max) || c.max < 0)) return { ok: false, why: "bad step max" };
        if (c.perMs != null && (!isFin(c.perMs) || c.perMs < 0)) return { ok: false, why: "bad step perMs" };
        if (c.max == null && c.perMs == null) return { ok: false, why: "step needs max or perMs" };
        if (c.perMs != null && (typeof c.timeField !== "string" || !c.timeField)) return { ok: false, why: "step perMs needs timeField" };
      }
      if (c.op === "near") {
        if (typeof c.idField !== "string" || !c.idField) return { ok: false, why: "near needs idField" };
        if (!Array.isArray(c.fields) || !c.fields.length || c.fields.length > MAX_FIELDS) return { ok: false, why: "near needs fields" };
        if (!isObj(c.points) || !Object.keys(c.points).length) return { ok: false, why: "near needs points" };
        if (!isFin(c.maxDist) || c.maxDist < 0) return { ok: false, why: "bad near maxDist" };
        for (const pt of Object.values(c.points)) {
          if (!Array.isArray(pt) || pt.length !== c.fields.length || !pt.every(isFin)) return { ok: false, why: "bad near point" };
        }
      }
    }
    return { ok: true };
  }

  async function ruleHash(rule) {
    return U().hex(await U().sha256(U().utf8(U().canon(rule))));
  }

  /** Sort 1 or 2 lines deterministically so every node computes the same proof id. */
  function canonLines(lines, op) {
    if (!Array.isArray(lines) || !lines.length) return [];
    if (lines.length === 1) return [lines[0]];
    const [a, b] = lines;
    if (op === "rising" || op === "step") {
      if (a.seq !== b.seq) return a.seq < b.seq ? [a, b] : [b, a];
    }
    return U().canon(a) <= U().canon(b) ? [a, b] : [b, a];
  }

  /**
   * Evaluate one check of a validated rule against 1 or 2 verified lines by the same author.
   * Returns { violated: boolean, kind: string }.
   */
  function evalCheck(rule, checkIdx, rawLines) {
    const chk = rule.checks[checkIdx];
    const kind = String(chk.name || chk.op);
    const pat = chk.realm || rule.realm;
    const isOne = ONE_LINE_OPS.has(chk.op);
    if (isOne && rawLines.length !== 1) return { violated: false, kind };
    if (!isOne && rawLines.length !== 2) return { violated: false, kind };

    for (const ln of rawLines) {
      if (!matchRealm(pat, ln.realm)) return { violated: false, kind };
      if (!whenMatches(ln.body, chk.when)) return { violated: false, kind };
    }

    if (chk.op === "once") {
      const [a, b] = rawLines;
      if (a.realm !== b.realm || a.lane !== b.lane || a.seq !== b.seq) return { violated: false, kind };
      return { violated: U().canon(a.body) !== U().canon(b.body), kind };
    }

    if (chk.op === "fixed") {
      // Per-lane by default: a second device or restored backup uses a fresh lane and never collides.
      const [a, b] = rawLines;
      if (a.realm !== b.realm || a.lane !== b.lane) return { violated: false, kind };
      const va = getField(a.body, chk.field), vb = getField(b.body, chk.field);
      if (va === undefined || vb === undefined) return { violated: false, kind };
      return { violated: U().canon(va) !== U().canon(vb), kind };
    }

    if (chk.op === "rising") {
      const [lo, hi] = canonLines(rawLines, "rising");
      if (lo.realm !== hi.realm || lo.lane !== hi.lane || lo.seq >= hi.seq) return { violated: false, kind };
      const va = getField(lo.body, chk.field), vb = getField(hi.body, chk.field);
      if (!isFin(va) || !isFin(vb)) return { violated: false, kind };
      return { violated: vb < va, kind };
    }

    if (chk.op === "range") {
      const v = getField(rawLines[0].body, chk.field);
      if (v === undefined) return { violated: !!chk.required, kind };
      if (!isFin(v)) return { violated: true, kind };
      const bad = (chk.min != null && v < chk.min) || (chk.max != null && v > chk.max);
      return { violated: bad, kind };
    }

    if (chk.op === "oneof") {
      const v = getField(rawLines[0].body, chk.field);
      if (v === undefined) return { violated: !!chk.required, kind };
      const vc = U().canon(v);
      return { violated: !chk.values.some((x) => U().canon(x) === vc), kind };
    }

    if (chk.op === "step") {
      const [lo, hi] = canonLines(rawLines, "step");
      if (lo.realm !== hi.realm || lo.lane !== hi.lane || lo.seq >= hi.seq) return { violated: false, kind };
      const fields = Array.isArray(chk.fields) ? chk.fields : [chk.field];
      let d2 = 0, l1 = 0;
      for (const f of fields) {
        const va = getField(lo.body, f), vb = getField(hi.body, f);
        if (!isFin(va) || !isFin(vb)) return { violated: false, kind };
        const diff = vb - va;
        d2 += diff * diff;
        l1 += diff < 0 ? -diff : diff;
      }
      let bound;
      if (chk.perMs != null) {
        const ta = getField(lo.body, chk.timeField), tb = getField(hi.body, chk.timeField);
        if (!isFin(ta) || !isFin(tb)) return { violated: false, kind };
        // Never fade an honest key for a wall-clock NTP step back; clamp dt >= 0 so only real movement beyond max counts.
        const dt = tb > ta ? (tb - ta) : 0;
        bound = (chk.max || 0) + chk.perMs * dt;
      } else {
        // Scale by seq gap so skipping intermediate lines never causes a false positive.
        bound = chk.max * (hi.seq - lo.seq);
      }
      const violated = chk.metric === "l1" ? (l1 > bound) : (d2 > bound * bound);
      return { violated, kind };
    }

    if (chk.op === "near") {
      const body = rawLines[0].body;
      const idVal = getField(body, chk.idField);
      if (idVal === undefined) return { violated: !!chk.required, kind };
      const key = String(idVal);
      if (!Object.prototype.hasOwnProperty.call(chk.points, key)) return { violated: true, kind };
      const pt = chk.points[key];
      let d2 = 0;
      for (let i = 0; i < chk.fields.length; i++) {
        const v = getField(body, chk.fields[i]);
        if (!isFin(v)) return { violated: true, kind };
        const diff = v - pt[i];
        d2 += diff * diff;
      }
      return { violated: d2 > chk.maxDist * chk.maxDist, kind };
    }

    return { violated: false, kind };
  }

  /** Verify a signed word claim (key/<tid>/<pub>/word/<ruleHash>) strictly via BigInt Ed25519. */
  async function verifyWordClaim(word, expectedPub, expectedRuleHash) {
    if (!isObj(word)) return { ok: false, why: "missing word" };
    const pub = lc(word.pub), rh = lc(expectedRuleHash);
    if (!PUB_RE.test(pub) || pub !== lc(expectedPub) || !HASH_RE.test(rh)) return { ok: false, why: "bad word pub/rule" };
    const path = String(word.path || "");
    const segs = path.split("\n");
    if (segs.length !== 5 || segs[0] !== "key" || !segs[1] || lc(segs[2]) !== pub || segs[3] !== "word" || lc(segs[4]) !== rh) {
      return { ok: false, why: "bad word path" };
    }
    if (!HASH_RE.test(lc(word.hash)) || !SIG_RE.test(lc(word.sig)) || !Number.isFinite(word.ts)) {
      return { ok: false, why: "bad word claim fields" };
    }
    if (!isObj(word.body) || word.body.v !== 1 || lc(word.body.rule) !== rh) {
      return { ok: false, why: "bad word body" };
    }
    const bodyHash = U().hex(await U().sha256(U().utf8(U().canon(word.body))));
    if (bodyHash !== lc(word.hash)) return { ok: false, why: "word body hash mismatch" };
    const claimBytes = U().utf8(U().canon({
      path, hash: lc(word.hash), meta: String(word.meta || ""), ts: word.ts, pub,
    }));
    if (!(await verifyStrict(pub, claimBytes, lc(word.sig)))) return { ok: false, why: "bad word sig" };
    return { ok: true, ts: word.ts, pub, rule: rh };
  }

  async function proofIdOf(rHash, checkIdx, sortedLines) {
    return U().hex(await U().sha256(U().utf8(PROOF_DOMAIN + U().canon({
      rule: lc(rHash), check: checkIdx | 0, lines: sortedLines,
    })))).slice(0, 32);
  }

  /**
   * Recompute and strictly verify a universal rule proof.
   * proof: { v:1, rule:{ path, hash, body? }, check, lines:[1..2], word }
   * opts:  { getBlob?(hash) => Uint8Array|null, now? }
   */
  async function verifyProof(proof, opts = {}) {
    const steps = [];
    const fail = (kind, who, a, b, rInfo, check) => ({
      ok: false, id: "", who: who || "", kind: kind || "none",
      rule: rInfo || { path: [], hash: "", name: "" }, check: check | 0,
      lines: [a, b].filter(Boolean), a: a || null, b: b || null, word: proof && proof.word || null,
      steps,
    });

    const shapeOk = isObj(proof) && isObj(proof.rule) && HASH_RE.test(lc(proof.rule.hash))
      && Number.isInteger(proof.check) && proof.check >= 0
      && Array.isArray(proof.lines) && proof.lines.length >= 1 && proof.lines.length <= 2
      && proof.lines.every(lineShapeOk);
    steps.push({ name: "shape", ok: shapeOk });
    if (!shapeOk) return fail("none", "", null, null, null, 0);

    const rHash = lc(proof.rule.hash);
    const rPath = Array.isArray(proof.rule.path) ? proof.rule.path.map(String).filter(Boolean) : [];
    let rBody = null;
    if (isObj(proof.rule.body)) {
      const bytes = U().utf8(U().canon(proof.rule.body));
      if (bytes.length <= RULE_INLINE_MAX && U().hex(await U().sha256(bytes)) === rHash) rBody = proof.rule.body;
    }
    if (!rBody && typeof opts.getBlob === "function") {
      const raw = await opts.getBlob(rHash).catch(() => null);
      if (raw && raw.length <= RULE_INLINE_MAX * 8 && U().hex(await U().sha256(raw)) === rHash) {
        try { rBody = JSON.parse(U().text(raw)); } catch {}
      }
    }
    const ruleOk = !!(rBody && validateRule(rBody).ok && proof.check < rBody.checks.length);
    steps.push({ name: "rule hash", ok: ruleOk });
    const rInfo = { path: rPath, hash: rHash, name: (rBody && rBody.name) || "" };
    if (!ruleOk) return fail("none", proof.lines[0].by, proof.lines[0], proof.lines[1], rInfo, proof.check);

    const chk = rBody.checks[proof.check];
    const sorted = canonLines(proof.lines, chk.op);
    const a = sorted[0], b = sorted[1] || null;
    const sameSigner = !b || a.by === b.by;
    steps.push({ name: "signer", ok: sameSigner });
    if (!sameSigner) return fail(chk.name || chk.op, "", a, b, rInfo, proof.check);
    const who = a.by;

    const sigA = await verifyStrict(who, linePayload(a), a.sig);
    steps.push({ name: "sig A", ok: sigA });
    let sigB = true;
    if (b) {
      sigB = await verifyStrict(who, linePayload(b), b.sig);
      steps.push({ name: "sig B", ok: sigB });
    }

    const wRes = await verifyWordClaim(proof.word, who, rHash);
    let wordTimeOk = wRes.ok;
    if (wRes.ok) {
      const now = opts.now != null ? opts.now : U().now();
      if (wRes.ts > now + CLOCK_TOL_MS) wordTimeOk = false;
      // Compare inside signed data whenever line bodies carry a signed epoch ms timestamp.
      for (const ln of sorted) {
        const lt = isObj(ln.body) ? (isFin(ln.body.ts) && ln.body.ts >= 1e12 ? ln.body.ts
          : (isFin(ln.body.t) && ln.body.t >= 1e12 ? ln.body.t : null)) : null;
        if (lt != null && wRes.ts > lt + CLOCK_TOL_MS) wordTimeOk = false;
      }
    }
    steps.push({ name: "signed word", ok: wRes.ok && wordTimeOk });

    const ev = evalCheck(rBody, proof.check, sorted);
    steps.push({ name: ev.kind, ok: ev.violated });

    const ok = shapeOk && ruleOk && sameSigner && sigA && sigB && wRes.ok && wordTimeOk && ev.violated;
    const id = ok ? await proofIdOf(rHash, proof.check, sorted) : "";
    return {
      ok, id, who, kind: ev.kind, rule: rInfo, check: proof.check,
      lines: sorted, a, b, word: proof.word, steps,
    };
  }

  /** Build a canonical proof object, inlining rule.body if <= 8 KB so any verifier can recompute. */
  async function buildProof({ rulePath, ruleBody, ruleHash: rHashIn, check, lines, word }) {
    const rHash = lc(rHashIn || await ruleHash(ruleBody));
    const chk = ruleBody && ruleBody.checks && ruleBody.checks[check];
    const sorted = canonLines(lines, chk ? chk.op : "");
    const rule = { path: Array.isArray(rulePath) ? rulePath.slice() : [], hash: rHash };
    if (ruleBody) {
      const bytes = U().utf8(U().canon(ruleBody));
      if (bytes.length <= RULE_INLINE_MAX) rule.body = ruleBody;
    }
    return { v: 1, rule, check: check | 0, lines: sorted, word };
  }

  /** Neutral factual summary of a rule's checks for OS word confirmation (no advice). */
  function describeRule(rule) {
    if (!isObj(rule) || !Array.isArray(rule.checks)) return "";
    return rule.checks.map((c, i) => {
      const r = c.realm || rule.realm || "*";
      if (c.op === "once") return `${i + 1}. once (${r}): one body per lane and seq`;
      if (c.op === "fixed") return `${i + 1}. fixed (${r}): ${c.field} does not change`;
      if (c.op === "rising") return `${i + 1}. rising (${r}): ${c.field} does not decrease`;
      if (c.op === "range") return `${i + 1}. range (${r}): ${c.field} within [${c.min ?? "-inf"}, ${c.max ?? "+inf"}]`;
      if (c.op === "oneof") return `${i + 1}. oneof (${r}): ${c.field} in [${(c.values || []).slice(0, 6).join(", ")}]`;
      if (c.op === "step") return `${i + 1}. step (${r}): ${(c.fields || [c.field]).join(",")} max ${c.max ?? 0}${c.perMs != null ? ` + ${c.perMs}/ms (${c.timeField})` : ""}`;
      if (c.op === "near") return `${i + 1}. near (${r}): ${(c.fields || []).join(",")} within ${c.maxDist} of ${c.idField}`;
      return `${i + 1}. ${c.op} (${r})`;
    }).join("\n");
  }

  /** Validate a general cosign rule (`eus.cosign.rule/1`): act on path needs min of keys. Not a group vote (use core/round.js). */
  const COSIGN_KEY_RE = /^(?:[0-9a-f]{64}|0x[0-9a-f]{40})$/i;
  const COSIGN_VOTE_RE = /^(?:vote|ballot|poll|round|election|referendum|tally)(?:\.|$|_|-)/i;
  function validateCosignRule(rule) {
    if (!isObj(rule) || rule.v !== "eus.cosign.rule/1") return { ok: false, why: "bad cosign rule version" };
    if (!Array.isArray(rule.path) || !rule.path.length || rule.path.length > 32) return { ok: false, why: "bad cosign rule path" };
    if (typeof rule.act !== "string" || !rule.act.trim() || rule.act.length > 64) return { ok: false, why: "bad cosign rule act" };
    if (COSIGN_VOTE_RE.test(rule.act.trim())) return { ok: false, why: "not_a_vote: use core/round.js for group votes" };
    if (!Array.isArray(rule.keys) || !rule.keys.length || rule.keys.length > 64) return { ok: false, why: "bad cosign rule keys" };
    const uniq = new Set();
    for (const k of rule.keys) {
      const s = lc(k);
      if (!COSIGN_KEY_RE.test(s) || uniq.has(s)) return { ok: false, why: "invalid or duplicate signer key" };
      uniq.add(s);
    }
    const min = Math.floor(Number(rule.min));
    if (!Number.isSafeInteger(min) || min < 1 || min > uniq.size) return { ok: false, why: "min must be between 1 and keys.length" };
    if (rule.keyAgeMs != null && (!isFin(rule.keyAgeMs) || rule.keyAgeMs < 0)) return { ok: false, why: "bad keyAgeMs" };
    if (rule.expiryMs != null && (!isFin(rule.expiryMs) || rule.expiryMs < 0)) return { ok: false, why: "bad expiryMs" };
    if (rule.base != null) {
      if (!Array.isArray(rule.base) || rule.base.length > 64) return { ok: false, why: "bad cosign rule base" };
      const bu = new Set();
      for (const h of rule.base) {
        const hs = lc(h);
        if (!HASH_RE.test(hs) || bu.has(hs)) return { ok: false, why: "invalid or duplicate base hash" };
        bu.add(hs);
      }
    }
    if (!Number.isSafeInteger(rule.seq) || rule.seq < 1) return { ok: false, why: "bad cosign rule seq" };
    return { ok: true };
  }

  window.LT = Object.assign(window.LT || {}, {
    Rule: {
      SHIPPED_PATH, SHIPPED_RULE, WORD_TEXT, RULE_INLINE_MAX,
      LINE_DOMAIN, PROOF_DOMAIN, OPS, ONE_LINE_OPS,
      verifyStrict, lineShapeOk, linePayload,
      matchRealm, getField, validateRule, validateCosignRule, ruleHash, canonLines,
      evalCheck, verifyWordClaim, proofIdOf, verifyProof, buildProof, describeRule,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/rule.js", __lt_core_rule);
})();
