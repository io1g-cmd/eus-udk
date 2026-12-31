// core/round.js — people settling matters together at any realm level: <path>/.round/<id>.
// Tallies are always computed by the reader over signatures they count.
// Nesting security:
//   (a) Parent tables fix and hash their child seats (`seats` + `seatsHash`), including each
//       seat's realm, optional chair, and optional fixed voter rollHash. Unseated realms are ignored.
//   (b) A child `.result` is `counted` only if the reader recomputes it from signed answers (or
//       verified sub-seats), OR the reader's own anchored key grant accepts that chair's word;
//       otherwise it is shown as `claimed` and NOT counted.
//   (c) One voice per seat: two different results signed for one seat are `contradicting`, count
//       as none, and produce a `core/rule.js` `once` proof.
// Voters: one person one voice per table; late answers after closing do not count; answers
// changed before closing count once.
(function __lt_core_round() {
  const ROUND = ".round";
  const RESULT = ".result";
  const ROSTER = ".roster";
  const ANS = ".r";
  const ROUND_V = "eus.round/1";
  const RESULT_V = "eus.round.result/1";
  const ROSTER_V = "eus.roster/1";
  const ROSTER_CHUNK_V = "eus.roster.chunk/1";
  const ROSTER_CHUNK_SIZE = 500;
  const PUB_RE = /^[0-9a-f]{64}$/;
  const HASH_RE = /^[0-9a-f]{64}$/;
  const ID_RE = /^[a-z0-9._-]{1,80}$/i;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const PASS_MODES = new Set(["each", "half", "two-thirds", "all"]);
  const QUIET_MODES = new Set(["yes", "no", "none"]);

  const L = () => window.LT;
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const keyOf = (segs) => segs.join("\n");

  function toSegs(p) {
    const raw = Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/);
    const out = [];
    for (const part of raw) {
      const s = String(part == null ? "" : part).trim();
      if (!s) continue;
      if (BAD_SEG.has(s) || s.includes("\n") || s.includes("/") || s.includes("\0") || s.length > 120) {
        throw new Error("invalid path segment");
      }
      out.push(s);
    }
    return out;
  }
  function checkUnder(path, root) {
    return root.length <= path.length && root.every((s, i) => path[i] === s);
  }
  function langText(v, max) {
    if (typeof v === "string") return v.trim().slice(0, max || 200);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = {};
      let n = 0;
      for (const [k, val] of Object.entries(v)) {
        if (n >= 12) break;
        if (!/^[a-z]{2}(-[a-z0-9]{2,8})?$/i.test(k) || typeof val !== "string") continue;
        out[k.toLowerCase()] = val.trim().slice(0, max || 200);
        n++;
      }
      if (n) return out;
    }
    return "";
  }
  async function sha256Canon(v) {
    return U().hex(await U().sha256(U().utf8(U().canon(v))));
  }

  // ---- Merkle roster helpers (verifiable electorate for > 500 seats) ------------------------
  async function rosterLeafHash(pub, weight) {
    const tag = weight != null && weight !== 1 ? (pub + ":" + weight) : pub;
    const raw = U().utf8(tag);
    const buf = new Uint8Array(1 + raw.length);
    buf[0] = 0x00;
    buf.set(raw, 1);
    return U().hex(await U().sha256(buf));
  }
  async function merkleParent(leftHex, rightHex) {
    const l = U().unhex(leftHex), r = U().unhex(rightHex);
    const buf = new Uint8Array(1 + l.length + r.length);
    buf[0] = 0x01;
    buf.set(l, 1);
    buf.set(r, 1 + l.length);
    return U().hex(await U().sha256(buf));
  }
  async function buildMerkleTree(leafHexes) {
    if (!leafHexes.length) {
      const empty = U().hex(await U().sha256(new Uint8Array([0x00])));
      return { root: empty, levels: [[empty]] };
    }
    const levels = [leafHexes.slice()];
    let cur = leafHexes;
    while (cur.length > 1) {
      const next = [];
      for (let i = 0; i < cur.length; i += 2) {
        const left = cur[i];
        const right = i + 1 < cur.length ? cur[i + 1] : left;
        next.push(await merkleParent(left, right));
      }
      levels.push(next);
      cur = next;
    }
    return { root: cur[0], levels };
  }
  function extractMerkleProof(levels, index) {
    const proof = [];
    let idx = index;
    for (let lv = 0; lv < levels.length - 1; lv++) {
      const arr = levels[lv];
      const isRight = (idx & 1) === 1;
      const sibIdx = isRight ? idx - 1 : (idx + 1 < arr.length ? idx + 1 : idx);
      proof.push({ side: isRight ? "L" : "R", hash: arr[sibIdx] });
      idx = idx >>> 1;
    }
    return proof;
  }
  async function verifyMerkleProof(pub, weight, proof, expectedRoot) {
    if (!PUB_RE.test(lc(pub)) || !HASH_RE.test(lc(expectedRoot)) || !Array.isArray(proof)) return false;
    let cur = await rosterLeafHash(lc(pub), weight);
    for (const step of proof) {
      if (!step || !HASH_RE.test(lc(step.hash))) return false;
      cur = step.side === "L" ? await merkleParent(lc(step.hash), cur) : await merkleParent(cur, lc(step.hash));
    }
    return cur === lc(expectedRoot);
  }

  function normRule(raw) {
    const r = obj(raw);
    let pass = "half";
    if (typeof r.pass === "string" && PASS_MODES.has(r.pass)) pass = r.pass;
    else if (r.pass && typeof r.pass === "object" && Number.isFinite(Number(r.pass.n)) && Number(r.pass.n) >= 1) {
      pass = { n: Math.floor(Number(r.pass.n)) };
    }
    const min = {};
    if (r.min && typeof r.min === "object") {
      if (r.min.n != null && Number.isFinite(Number(r.min.n)) && Number(r.min.n) >= 0) min.n = Math.floor(Number(r.min.n));
      if (r.min.share != null && Number.isFinite(Number(r.min.share))) min.share = Math.max(0, Math.min(1, Number(r.min.share)));
    }
    let by = "person";
    if (r.by === "person" || r.by === "realm") by = r.by;
    else if (typeof r.by === "string" && /^weight:[a-z0-9_.-]{1,40}$/i.test(r.by)) by = r.by;
    const quiet = QUIET_MODES.has(r.quiet) ? r.quiet : "none";
    const out = { pass, by, quiet };
    if (Object.keys(min).length) out.min = min;
    return out;
  }

  function normWho(raw) {
    const w = obj(raw);
    const out = {};
    if (w.tag && str(w.tag, 48)) out.tag = str(w.tag, 48);
    if (w.role && str(w.role, 48)) out.role = str(w.role, 48);
    if (Array.isArray(w.pubs)) {
      out.pubs = [...new Set(w.pubs.map(lc).filter((p) => PUB_RE.test(p)))].sort();
    }
    if (w.roster) {
      try { const rs = toSegs(w.roster); if (rs.length >= 2) out.roster = rs; } catch {}
    }
    if (w.root && HASH_RE.test(lc(w.root))) out.root = lc(w.root);
    if (w.n != null && Number.isFinite(Number(w.n)) && Number(w.n) >= 0) out.n = Math.floor(Number(w.n));
    if (w.snapshot === true) out.snapshot = true;
    if (w.weights && typeof w.weights === "object" && !Array.isArray(w.weights)) {
      const wm = {};
      for (const [k, v] of Object.entries(w.weights)) {
        const p = lc(k), n = Number(v);
        if (PUB_RE.test(p) && Number.isFinite(n) && n >= 0) wm[p] = n;
      }
      if (Object.keys(wm).length) out.weights = wm;
    }
    return out;
  }

  async function normSeat(raw) {
    const o = obj(raw);
    const at = toSegs(o.at);
    if (!at.length) throw new Error("seat requires at path");
    const id = str(o.id, 64) || at[at.length - 1];
    if (!ID_RE.test(id)) throw new Error("invalid seat id");
    const seat = { id, at };
    if (o.round) seat.round = toSegs(o.round);
    if (o.chair && PUB_RE.test(lc(o.chair))) seat.chair = lc(o.chair);
    if (Array.isArray(o.roll) && o.roll.length) {
      const roll = [...new Set(o.roll.map(lc).filter((p) => PUB_RE.test(p)))].sort();
      seat.roll = roll;
      seat.rollHash = await sha256Canon(roll);
    } else if (o.rollHash && HASH_RE.test(lc(o.rollHash))) {
      seat.rollHash = lc(o.rollHash);
    }
    return seat;
  }

  async function normSeats(list) {
    if (!Array.isArray(list) || !list.length) return { seats: [], seatsHash: "" };
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      const s = await normSeat(raw);
      const k = keyOf(s.at);
      if (seen.has(k)) throw new Error("duplicate seat realm: /" + s.at.join("/"));
      seen.add(k);
      out.push(s);
    }
    out.sort((a, b) => keyOf(a.at).localeCompare(keyOf(b.at)));
    return { seats: out, seatsHash: await sha256Canon(out) };
  }

  function parseRoundPath(pathStr) {
    const segs = String(pathStr || "").split("\n").filter(Boolean);
    const ri = segs.indexOf(ROUND);
    if (ri < 1 || ri + 1 >= segs.length) return null;
    const at = segs.slice(0, ri);
    const id = segs[ri + 1];
    if (!ID_RE.test(id)) return null;
    if (segs.length === ri + 2) return { type: "round", at, id, path: segs };
    if (segs.length === ri + 3 && segs[ri + 2] === RESULT) {
      return { type: "result", at, id, roundPath: segs.slice(0, ri + 2), path: segs };
    }
    return null;
  }

  function topicSubjectFor(roundPath) {
    return ("round-" + roundPath.join("-").replace(/[^a-z0-9._-]+/gi, "-").toLowerCase()).slice(0, 60);
  }
  function plainTitle(v) {
    if (typeof v === "string") return v.trim();
    if (v && typeof v === "object") return String(v.en || v["zh-tw"] || v["zh-cn"] || Object.values(v)[0] || "").trim();
    return "";
  }

  function roundState(doc, hasResult, now) {
    if (hasResult) return "done";
    if (doc.opens && now < doc.opens) return "soon";
    if (doc.closes && now > doc.closes) return "done";
    if (doc.live) return "live";
    return "open";
  }

  function seatRuleRealm(at) {
    return ("round/" + at.join("/").replace(/[^a-z0-9/_-]/gi, "_")).slice(0, 150);
  }

  async function signResultLine(k, at, seatKey, resultHash) {
    const Rule = L().Rule;
    if (!Rule || !Rule.linePayload) return null;
    const lane = (await sha256Canon(seatKey)).slice(0, 16);
    const line = { v: 1, by: k.id.pubHex, realm: seatRuleRealm(at), lane, seq: 1, body: { hash: resultHash } };
    line.sig = U().hex(await k.id.sign(Rule.linePayload(line)));
    return line;
  }

  async function buildOnceProof(lineA, lineB) {
    const Rule = L().Rule;
    if (!Rule || !lineA || !lineB) return null;
    if (!Rule.lineShapeOk(lineA) || !Rule.lineShapeOk(lineB)) return null;
    const chk = Rule.evalCheck(Rule.SHIPPED_RULE, 0, [lineA, lineB]);
    if (!chk || !chk.violated) return null;
    return Rule.buildProof({
      rulePath: Rule.SHIPPED_PATH,
      ruleBody: Rule.SHIPPED_RULE,
      check: 0,
      lines: [lineA, lineB],
    }).catch(() => null);
  }

  // ---- deterministic rule evaluation --------------------------------------------------------
  function evaluateRule(rule, tallyFor, got, of, closed) {
    const r = normRule(rule);
    const missing = Math.max(0, of - got);
    const effective = Object.assign({}, tallyFor);
    let effGot = got;

    if (closed && missing > 0 && (r.quiet === "yes" || r.quiet === "no")) {
      effective[r.quiet] = (effective[r.quiet] || 0) + missing;
      effGot += missing;
    }

    if (r.pass === "each") {
      return { for: effective, got, of, missing, threshold: 1, need: got > 0 ? 0 : 1, quorumMet: got > 0, passed: got > 0 ? "each" : null };
    }

    let quorumMet = true;
    if (r.min) {
      if (r.min.n != null && effGot < r.min.n) quorumMet = false;
      if (r.min.share != null && (of <= 0 || effGot / of < r.min.share)) quorumMet = false;
    }

    const denom = of > 0 ? of : effGot;
    let threshold = 1;
    if (r.pass === "half") threshold = Math.floor(denom / 2) + 1;
    else if (r.pass === "two-thirds") threshold = Math.ceil((denom * 2) / 3);
    else if (r.pass === "all") threshold = Math.max(1, denom);
    else if (r.pass && typeof r.pass === "object") threshold = Math.max(1, r.pass.n);

    let bestAct = null, bestVal = 0, tie = false;
    for (const [act, count] of Object.entries(effective)) {
      if (count > bestVal) { bestVal = count; bestAct = act; tie = false; }
      else if (count === bestVal && count > 0) tie = true;
    }
    const passed = quorumMet && !tie && bestAct !== null && bestVal >= threshold ? bestAct : null;
    const need = passed ? 0 : Math.max(0, threshold - bestVal);
    return { for: effective, got, of, missing, threshold, need, quorumMet, passed };
  }

  // ---- per-kernel state & index -------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        rounds: new Map(),      // roundPathKey -> { path, at, id, doc, author }
        results: new Map(),     // roundPathKey -> { doc, pub, ts, hash }
        allResults: new Map(),  // roundPathKey -> Map<hash, { doc, pub, ts, hash }> (detects contradictions!)
        rosterCache: new Map(), // rosterPathKey|root -> { pubs, weights, levels, root, n }
        loaded: false,
        ready: null,
      };
      S.set(k, s);
    }
    return s;
  }

  function emitRound(k, ev) { if (k.emit) k.emit("round", ev); }

  async function ingestRoundClaim(k, pathStr, pub, rec) {
    const s = st(k);
    const parsed = parseRoundPath(pathStr);
    if (!parsed) return;
    if (!rec || !rec.hash) {
      if (parsed.type === "round") s.rounds.delete(keyOf(parsed.path));
      else if (parsed.type === "result") s.results.delete(keyOf(parsed.roundPath));
      return;
    }
    const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!doc || typeof doc !== "object") return;
    const signer = lc(pub);
    if (parsed.type === "round" && doc.v === ROUND_V) {
      const rk = keyOf(parsed.path);
      s.rounds.set(rk, { path: parsed.path, at: parsed.at, id: parsed.id, doc, author: signer });
      emitRound(k, { t: "update", path: parsed.path, at: parsed.at });
    } else if (parsed.type === "result" && doc.v === RESULT_V) {
      const rk = keyOf(parsed.roundPath);
      const entry = { doc, pub: signer, ts: rec.ts || Date.now(), hash: rec.hash };
      let byHash = s.allResults.get(rk);
      if (!byHash) { byHash = new Map(); s.allResults.set(rk, byHash); }
      byHash.set(rec.hash, entry);
      const prev = s.results.get(rk);
      if (!prev || entry.ts >= prev.ts) s.results.set(rk, entry);
      emitRound(k, { t: "close", path: parsed.roundPath, at: parsed.at });
    }
  }

  async function loadAll(k) {
    const s = st(k);
    const items = [];
    await k.ledger.each("", (c) => {
      if (!c.hash || !c.path || !c.path.includes("\n" + ROUND + "\n")) return;
      const parsed = parseRoundPath(c.path);
      if (parsed) items.push({ parsed, c });
    });
    for (const { c } of items) await ingestRoundClaim(k, c.path, c.pub, c);
    s.loaded = true;
  }

  // ---- verifiable signed roster (Merkle root + chunks) --------------------------------------
  async function createRoster(k, p) {
    const o = obj(p);
    const at = toSegs(o.at);
    if (!at.length) throw new Error("round.roster requires at path");
    const tag = o.tag ? str(o.tag, 48) : "";
    const weights = {};
    if (o.weights && typeof o.weights === "object" && !Array.isArray(o.weights)) {
      for (const [pub, w] of Object.entries(o.weights)) {
        const lp = lc(pub), n = Number(w);
        if (PUB_RE.test(lp) && Number.isFinite(n) && n >= 0) weights[lp] = n;
      }
    }
    const set = new Set();
    if (Array.isArray(o.pubs) && o.pubs.length) {
      for (const x of o.pubs) { const lp = lc(x); if (PUB_RE.test(lp)) set.add(lp); }
    } else if (tag) {
      if (k.trust && typeof k.trust.tagMembers === "function") {
        for (const pub of await k.trust.tagMembers(tag).catch(() => [])) {
          const lp = lc(pub); if (PUB_RE.test(lp)) set.add(lp);
        }
      } else {
        const dir = await k.trust.directory().catch(() => ({ people: [] }));
        for (const row of dir.people || []) if ((row.tags || []).includes(tag)) set.add(lc(row.pub));
      }
      if (o.includeSelf !== false && k.id && PUB_RE.test(k.id.pubHex)) set.add(lc(k.id.pubHex));
    } else {
      throw new Error("round.roster requires tag or pubs");
    }
    const pubs = [...set].sort();
    const hasWeights = Object.keys(weights).length > 0;
    const leaves = [];
    for (let i = 0; i < pubs.length; i++) {
      leaves.push(await rosterLeafHash(pubs[i], hasWeights ? (weights[pubs[i]] != null ? weights[pubs[i]] : 1) : 1));
    }
    const { root, levels } = await buildMerkleTree(leaves);
    const id = str(o.id, 64) || (root.slice(0, 16) + "-" + String(U().tick()).slice(-6));
    if (!ID_RE.test(id)) throw new Error("invalid roster id");
    const rosterPath = [...at, ROSTER, id];
    const chunkHashes = [];
    for (let ci = 0, off = 0; off < pubs.length; ci++, off += ROSTER_CHUNK_SIZE) {
      const slice = pubs.slice(off, off + ROSTER_CHUNK_SIZE);
      const chunkDoc = { v: ROSTER_CHUNK_V, i: ci, pubs: slice };
      if (hasWeights) {
        const cw = {};
        for (const pb of slice) if (weights[pb] != null) cw[pb] = weights[pb];
        if (Object.keys(cw).length) chunkDoc.weights = cw;
      }
      chunkHashes.push(await sha256Canon(chunkDoc));
      await k.db.writeJSON([...rosterPath, "c", String(ci)], chunkDoc);
    }
    const header = {
      v: ROSTER_V,
      root,
      n: pubs.length,
      chunkSize: ROSTER_CHUNK_SIZE,
      chunks: chunkHashes,
      author: k.id.pubHex,
      ts: Date.now(),
    };
    if (tag) header.tag = tag;
    await k.db.writeJSON(rosterPath, header);
    st(k).rosterCache.set(keyOf(rosterPath) + "|" + root, { pubs, weights, levels, root, n: pubs.length, header });
    return { path: rosterPath, root, n: pubs.length, chunks: chunkHashes.length, tag: tag || null };
  }

  async function readRosterJson(k, segs) {
    const viaDb = await k.db.resolveJSON(segs).catch(() => null);
    if (viaDb && typeof viaDb === "object") return viaDb;
    const claims = await k.ledger.at(segs).catch(() => []);
    let best = null;
    for (const c of claims) if (c && c.hash && (!best || c.ts >= best.ts)) best = c;
    if (!best) return null;
    return k.blobs.getJSON(best.hash).catch(() => null);
  }

  async function loadVerifiedRoster(k, rosterPath, expectedRoot) {
    const segs = toSegs(rosterPath);
    const wantRoot = lc(expectedRoot);
    const cacheKey = keyOf(segs) + "|" + wantRoot;
    const s = st(k);
    if (s.rosterCache.has(cacheKey)) return s.rosterCache.get(cacheKey);
    const header = await readRosterJson(k, segs);
    if (!header || header.v !== ROSTER_V || !HASH_RE.test(lc(header.root)) || !Array.isArray(header.chunks)) return null;
    if (wantRoot && lc(header.root) !== wantRoot) return null;
    const pubs = [];
    const weights = {};
    let hasWeights = false;
    for (let ci = 0; ci < header.chunks.length; ci++) {
      const ch = await readRosterJson(k, [...segs, "c", String(ci)]);
      if (!ch || ch.v !== ROSTER_CHUNK_V || ch.i !== ci || !Array.isArray(ch.pubs)) return null;
      const chHash = await sha256Canon(ch);
      if (chHash !== header.chunks[ci]) return null; // tampered chunk!
      for (const pb of ch.pubs) {
        const lp = lc(pb);
        if (!PUB_RE.test(lp)) return null;
        pubs.push(lp);
      }
      if (ch.weights && typeof ch.weights === "object") {
        hasWeights = true;
        for (const [pb, w] of Object.entries(ch.weights)) {
          const lp = lc(pb), n = Number(w);
          if (PUB_RE.test(lp) && Number.isFinite(n) && n >= 0) weights[lp] = n;
        }
      }
    }
    if (pubs.length !== Number(header.n)) return null;
    // Verify sorted & unique, then recompute Merkle root
    for (let i = 1; i < pubs.length; i++) if (pubs[i] <= pubs[i - 1]) return null;
    const leaves = [];
    for (let i = 0; i < pubs.length; i++) {
      leaves.push(await rosterLeafHash(pubs[i], hasWeights ? (weights[pubs[i]] != null ? weights[pubs[i]] : 1) : 1));
    }
    const { root, levels } = await buildMerkleTree(leaves);
    if (root !== lc(header.root)) return null; // Merkle root mismatch!
    const verified = { pubs, weights, levels, root, n: pubs.length, header };
    s.rosterCache.set(cacheKey, verified);
    return verified;
  }

  async function rosterProof(k, p) {
    const o = obj(p);
    const pub = lc(o.pub || "");
    if (!PUB_RE.test(pub)) throw new Error("round.proof requires 64-hex pub");
    let rosterPath = o.roster ? toSegs(o.roster) : null;
    let expectedRoot = o.root ? lc(o.root) : "";
    if (!rosterPath && o.path) {
      const segs = toSegs(o.path);
      const entry = st(k).rounds.get(keyOf(segs));
      const doc = entry ? entry.doc : await k.db.resolveJSON(segs).catch(() => null);
      if (doc && doc.v === ROUND_V && doc.who && doc.who.roster) {
        rosterPath = toSegs(doc.who.roster);
        expectedRoot = lc(doc.who.root || "");
      } else {
        rosterPath = segs;
      }
    }
    if (!rosterPath) throw new Error("round.proof requires path or roster");
    const verified = await loadVerifiedRoster(k, rosterPath, expectedRoot);
    if (!verified) return { ok: false, reason: "roster unavailable or invalid" };
    // Binary search in sorted pubs
    let lo = 0, hi = verified.pubs.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const cur = verified.pubs[mid];
      if (cur === pub) { idx = mid; break; }
      if (cur < pub) lo = mid + 1;
      else hi = mid - 1;
    }
    if (idx < 0) return { ok: false, pub, root: verified.root, n: verified.n, reason: "not in roster" };
    const weight = verified.weights[pub] != null ? verified.weights[pub] : 1;
    const leaf = verified.levels[0][idx];
    const proof = extractMerkleProof(verified.levels, idx);
    return { ok: true, pub, weight, index: idx, leaf, proof, root: verified.root, n: verified.n };
  }

  async function verifyProofApi(p) {
    const o = obj(p);
    const ok = await verifyMerkleProof(o.pub, o.weight != null ? Number(o.weight) : 1, o.proof, o.root);
    return { ok, pub: lc(o.pub || ""), root: lc(o.root || "") };
  }

  // ---- eligible voters & strict single-person cutoff-enforced answer reader -----------------
  async function resolveEligible(k, doc) {
    const who = normWho(doc.who);
    const rolesMap = k._svc && k._svc.has("key") ? await k.call("key.roles").catch(() => ({})) : {};
    if (who.roster && who.root) {
      const verified = await loadVerifiedRoster(k, who.roster, who.root);
      if (!verified) return []; // Tampered or missing verifiable roster -> never silently fall back to local contacts!
      const out = new Array(verified.pubs.length);
      for (let i = 0; i < verified.pubs.length; i++) {
        const pub = verified.pubs[i];
        const roles = rolesMap[pub] || [];
        let role = "";
        if (pub === lc(doc.chair)) role = "chair";
        else if (roles.includes("chair")) role = "chair";
        else if (roles.includes("clerk")) role = "clerk";
        else if (roles.length) role = roles[0];
        const w = verified.weights[pub] != null ? verified.weights[pub] : (who.weights && who.weights[pub] != null ? who.weights[pub] : 1);
        out[i] = { pub, name: pub === k.id.pubHex ? k.id.traceid : pub.slice(0, 8), role, weight: w };
      }
      return out;
    }
    const set = new Set();
    if (Array.isArray(who.pubs) && who.pubs.length) {
      for (const p of who.pubs) set.add(p);
    } else if (who.role) {
      for (const [pub, roles] of Object.entries(rolesMap || {})) {
        if (Array.isArray(roles) && roles.includes(who.role)) set.add(lc(pub));
      }
      if (doc.chair && PUB_RE.test(lc(doc.chair))) set.add(lc(doc.chair));
    } else if (who.tag) {
      const dir = await k.trust.directory().catch(() => ({ people: [] }));
      for (const p of dir.people || []) if ((p.tags || []).includes(who.tag)) set.add(lc(p.pub));
      set.add(k.id.pubHex);
    } else {
      const dir = await k.trust.directory().catch(() => ({ people: [] }));
      for (const p of dir.people || []) set.add(lc(p.pub));
      set.add(k.id.pubHex);
    }
    const list = [...set].sort();
    const out = [];
    for (const pub of list) {
      const roles = rolesMap[pub] || [];
      let role = "";
      if (pub === lc(doc.chair)) role = "chair";
      else if (roles.includes("chair")) role = "chair";
      else if (roles.includes("clerk")) role = "clerk";
      else if (roles.length) role = roles[0];
      const info = pub === k.id.pubHex ? { traceid: k.id.traceid } : await k.trust.peerInfo(pub).catch(() => ({}));
      out.push({ pub, name: info.traceid || pub.slice(0, 8), role, weight: (who.weights && who.weights[pub] != null) ? who.weights[pub] : 1 });
    }
    return out;
  }

  /**
   * Read ONLY valid signer-bound answers `<matterPath>/.r/<pub>` up to `cutoffTs` (strict).
   * - One person, one voice per table.
   * - Answers signed AFTER closing (`ts > cutoffTs`) are ignored.
   * - Answers changed BEFORE closing keep only the latest valid vote (counted once).
   */
  async function readMatterAnswers(k, matterPath, cutoffTs, eligMap) {
    const base = [...matterPath, ANS];
    const latestByPub = new Map();
    // Single prefix pass: O(N) and ignores non-eligible pubs before any blob read (blocks fake-voter DoS!).
    await k.ledger.each(base, (c) => {
      const segs = String(c.path || "").split("\n");
      if (segs.length !== base.length + 1) return;
      const p = lc(segs[base.length]);
      if (!PUB_RE.test(p) || lc(c.pub) !== p) return;
      if (eligMap && !eligMap.has(p)) return;
      if (cutoffTs && c.ts > cutoffTs) return;
      const prev = latestByPub.get(p);
      if (!prev || c.ts > prev.ts) latestByPub.set(p, c);
    });
    const out = new Map();
    for (const [p, latest] of latestByPub.entries()) {
      if (!latest.hash) continue;
      const doc = await k.blobs.getJSON(latest.hash).catch(() => null);
      if (!doc || typeof doc !== "object" || !doc.act || doc.undone) continue;
      const ansTs = Number(doc.ts) || latest.ts || 0;
      if (cutoffTs && ansTs > cutoffTs) continue;
      out.set(p, { pub: p, act: String(doc.act), args: doc.args || {}, note: String(doc.note || ""), ts: ansTs });
    }
    return out;
  }

  async function isAnchoredChair(k, pub, realmSegs) {
    if (!PUB_RE.test(lc(pub))) return false;
    if (!k._svc || !k._svc.has("key")) return false;
    const chk = await k.call("key.check", { pub: lc(pub), need: { role: "chair", on: realmSegs.join("/") } }).catch(() => null);
    return !!(chk && chk.ok);
  }

  /**
   * Evaluate ONE seated child realm for a parent `by: "realm"` round.
   * Returns { seat, childEntry, status: counted|claimed|contradicting|missing, reason, resultDoc, proof }.
   */
  async function evaluateSeat(k, s, parentEntry, seat) {
    const seatKey = keyOf(seat.at);
    const parentPk = keyOf(parentEntry.path);
    const parentAtKey = keyOf(parentEntry.at);

    // Find candidate child rounds belonging to THIS seated realm (exact round path if fixed, else at === seat.at with up matching parent).
    const candidates = [];
    for (const entry of s.rounds.values()) {
      if (seat.round) {
        if (keyOf(entry.path) === keyOf(seat.round)) candidates.push(entry);
        continue;
      }
      if (keyOf(entry.at) !== seatKey) continue;
      const up = entry.doc && entry.doc.up ? toSegs(entry.doc.up) : null;
      if (!up || (keyOf(up) !== parentPk && keyOf(up) !== parentAtKey)) continue;
      candidates.push(entry);
    }

    // Collect ALL signed results across candidate child rounds for this seat.
    const signedResults = [];
    for (const ce of candidates) {
      const rk = keyOf(ce.path);
      const map = s.allResults.get(rk);
      if (map) {
        for (const r of map.values()) {
          // If seat names a chair, only results signed by that chair or an anchored chair count as seat results.
          if (seat.chair && r.pub !== seat.chair && !(await isAnchoredChair(k, r.pub, seat.at))) continue;
          signedResults.push({ entry: ce, rec: r });
        }
      }
    }

    if (!signedResults.length) {
      return {
        seat,
        childEntry: candidates[0] || null,
        status: "missing",
        reason: "no signed result for this seat",
        resultDoc: null,
        proof: null,
      };
    }

    // Contradiction check (c): two DIFFERENT results signed for the same seat -> contradicting (0 voices) + rule.js `once` proof!
    const distinct = new Map();
    for (const sr of signedResults) {
      const sigKey = await sha256Canon({ items: sr.rec.doc.items, chair: sr.rec.pub });
      if (!distinct.has(sigKey)) distinct.set(sigKey, sr);
    }
    if (distinct.size >= 2) {
      const pair = [...distinct.values()].slice(0, 2);
      const lineA = pair[0].rec.doc.line || null;
      const lineB = pair[1].rec.doc.line || null;
      const proof = await buildOnceProof(lineA, lineB);
      return {
        seat,
        childEntry: pair[0].entry,
        status: "contradicting",
        reason: "two different results signed for one seat",
        resultDoc: null,
        proof,
      };
    }

    const { entry: childEntry, rec: resRec } = signedResults[0];
    const rDoc = resRec.doc;

    // Swapped roll check (a): if parent fixed seat.rollHash, child's eligible roll / seatsHash MUST match!
    if (seat.rollHash) {
      let actualRollHash = "";
      if (normRule(childEntry.doc.rule).by === "realm") {
        actualRollHash = childEntry.doc.seatsHash || "";
      } else {
        const el = await resolveEligible(k, childEntry.doc);
        actualRollHash = await sha256Canon(el.map((e) => e.pub).sort());
      }
      if (actualRollHash !== seat.rollHash) {
        return {
          seat,
          childEntry,
          status: "contradicting",
          reason: "voter roll does not match seated rollHash",
          resultDoc: null,
          proof: null,
        };
      }
    }

    // Reader-side verification (b): attempt full recomputation from locally held signed answers / sub-seats!
    const childComp = await computeRoundTally(k, s, childEntry, rDoc.closedAt);
    const rItems = Array.isArray(rDoc.items) ? rDoc.items : [];
    const childRule = normRule(childEntry.doc.rule);

    if (childRule.by === "realm") {
      // Nested child: recomputed only if ALL child sub-seats that contributed are themselves `counted` and match!
      const anyContra = (childComp.seatReports || []).some((sr) => sr.status === "contradicting");
      const allCountedOrMissing = (childComp.seatReports || []).every((sr) => sr.status === "counted" || sr.status === "missing");
      const allMatch = rItems.length === childComp.itemResults.length && rItems.every((ri, idx) => {
        const ci = childComp.itemResults[idx];
        return ci && ci.tally.passed === ri.outcome && ci.tally.answersHash === ri.answersHash;
      });
      if (!anyContra && allCountedOrMissing && allMatch && childComp.here > 0) {
        return { seat, childEntry, status: "counted", reason: "recomputed from verified child seats", resultDoc: rDoc, proof: null };
      }
      if (anyContra || (allCountedOrMissing && childComp.here >= (rDoc.here || 0) && !allMatch)) {
        return { seat, childEntry, status: "contradicting", reason: "child realm result disagrees with recomputed sub-seats", resultDoc: null, proof: null };
      }
    } else {
      // Leaf person child: check if reader holds the signed ballots to recompute!
      let heldAllClaimed = rItems.length > 0;
      let disagrees = false;
      for (let idx = 0; idx < rItems.length; idx++) {
        const ri = rItems[idx];
        const ci = childComp.itemResults[idx];
        if (!ci) { heldAllClaimed = false; break; }
        if (ci.tally.got < (ri.got || 0)) { heldAllClaimed = false; break; }
        if (ci.tally.answersHash !== ri.answersHash || ci.tally.passed !== ri.outcome) {
          disagrees = true;
          break;
        }
      }
      if (disagrees) {
        return { seat, childEntry, status: "contradicting", reason: "signed result disagrees with recomputed signed answers", resultDoc: null, proof: null };
      }
      if (heldAllClaimed) {
        return { seat, childEntry, status: "counted", reason: "recomputed from signed answers", resultDoc: rDoc, proof: null };
      }
    }

    // Reader does NOT hold underlying answers: count ONLY if reader's own anchor trusts this chair's key grant!
    if (await isAnchoredChair(k, resRec.pub, seat.at)) {
      return { seat, childEntry, status: "counted", reason: "accepted via anchored chair key grant", resultDoc: rDoc, proof: null };
    }
    return {
      seat,
      childEntry,
      status: "claimed",
      reason: "ballots not held and chair not anchored by reader",
      resultDoc: rDoc,
      proof: null,
    };
  }

  async function computeRoundTally(k, s, entry, closedAtOverride) {
    const doc = entry.doc;
    const rule = normRule(doc.rule);
    const agenda = Array.isArray(doc.agenda) ? doc.agenda.map(toSegs) : [];
    const resRec = s.results.get(keyOf(entry.path));
    const closedAt = closedAtOverride || (resRec && resRec.doc && resRec.doc.closedAt) || 0;
    const cutoffTs = doc.closes && closedAt ? Math.min(doc.closes, closedAt) : (doc.closes || closedAt || 0);
    const closed = !!resRec || (!!doc.closes && Date.now() > doc.closes);

    if (rule.by === "realm") {
      // ONLY seated child realms count! Unseated child realms are completely ignored.
      const seats = Array.isArray(doc.seats) ? doc.seats : [];
      const seatReports = [];
      for (const seat of seats) seatReports.push(await evaluateSeat(k, s, entry, seat));
      const countedSeats = seatReports.filter((sr) => sr.status === "counted" && sr.resultDoc);
      const totalRealms = seats.length;

      const itemResults = [];
      for (let idx = 0; idx < agenda.length; idx++) {
        const mPath = agenda[idx];
        const mKey = keyOf(mPath);
        const tallyFor = {};
        const voiceRecords = [];
        const dissent = [];
        let got = 0;
        for (const sr of countedSeats) {
          const items = Array.isArray(sr.resultDoc.items) ? sr.resultDoc.items : [];
          const hit = items.find((it) => keyOf(toSegs(it.path || [])) === mKey) || items[idx];
          if (!hit || !hit.outcome) continue;
          tallyFor[hit.outcome] = (tallyFor[hit.outcome] || 0) + 1;
          got++;
          voiceRecords.push({
            seat: sr.seat.id,
            realm: keyOf(sr.seat.at),
            outcome: hit.outcome,
            for: hit.for || {},
            got: hit.got || 0,
            of: hit.of || 0,
            answersHash: hit.answersHash || "",
          });
        }
        const ev = evaluateRule(rule, tallyFor, got, totalRealms, closed);
        for (const vr of voiceRecords) {
          if (ev.passed && vr.outcome !== ev.passed) dissent.push({ realm: vr.realm, act: vr.outcome, note: "" });
        }
        const answersHash = await sha256Canon(voiceRecords);
        itemResults.push({ path: mPath, tally: Object.assign(ev, { answersHash }), dissent });
      }
      const who = seatReports.map((sr) => ({
        pub: sr.seat.chair || (sr.childEntry && lc(sr.childEntry.doc.chair || sr.childEntry.author)) || "",
        name: sr.seat.id,
        realm: sr.seat.at.slice(),
        role: "realm",
        here: sr.status === "counted",
      }));
      return { itemResults, who, here: countedSeats.length, of: totalRealms, seatReports };
    }

    // Person / weighted tally over direct signed answers (strict cutoff & one-person-one-voice).
    const eligible = await resolveEligible(k, doc);
    const eligMap = new Map(eligible.map((e) => [e.pub, e]));
    const ofWeight = rule.by.startsWith("weight:")
      ? eligible.reduce((sum, e) => sum + e.weight, 0)
      : eligible.length;

    const participated = new Set();
    const itemResults = [];
    for (const mPath of agenda) {
      const ansMap = await readMatterAnswers(k, mPath, cutoffTs, eligMap);
      const tallyFor = {};
      const validRecs = [];
      let gotWeight = 0;
      for (const [pub, ans] of ansMap.entries()) {
        const el = eligMap.get(pub);
        if (!el) continue; // ignore signatures outside eligible roll!
        const w = rule.by.startsWith("weight:") ? el.weight : 1;
        tallyFor[ans.act] = (tallyFor[ans.act] || 0) + w;
        gotWeight += w;
        participated.add(pub);
        validRecs.push({ pub, act: ans.act, note: ans.note, ts: ans.ts, weight: w });
      }
      validRecs.sort((a, b) => a.pub.localeCompare(b.pub));
      const ev = evaluateRule(rule, tallyFor, gotWeight, ofWeight, closed);
      const dissent = [];
      for (const r of validRecs) {
        if (ev.passed && ev.passed !== "each" && r.act !== ev.passed) {
          dissent.push({ pub: r.pub, act: r.act, note: r.note });
        }
      }
      const answersHash = await sha256Canon(validRecs);
      itemResults.push({ path: mPath, tally: Object.assign(ev, { answersHash }), dissent });
    }
    const who = eligible.map((e) => ({ pub: e.pub, name: e.name, role: e.role, here: participated.has(e.pub) }));
    return { itemResults, who, here: participated.size, of: eligible.length, seatReports: [] };
  }

  async function canChair(k, entry) {
    const me = k.id.pubHex;
    if (lc(entry.doc.chair) === me || entry.author === me) return true;
    if (k._svc && k._svc.has("key")) {
      const r = await k.call("key.check", { pub: me, need: { role: ["chair", "clerk"], on: entry.at.join("/") } }).catch(() => ({ ok: false }));
      if (r && r.ok) return true;
    }
    return false;
  }

  async function programAcceptance(k, at, by) {
    const Layer = L() && L().Layer;
    if (!Layer || typeof Layer.checkProgram !== "function") return null;
    const chk = await Layer.checkProgram(k, { at, program: by, can: "speak" }).catch(() => null);
    if (!chk || !chk.hasRegister || chk.accepted) return null;
    return { unaccepted: true, program: Array.isArray(by) ? by.slice() : toSegs(by), programReason: chk.reason || "not registered" };
  }

  // ---- service API --------------------------------------------------------------------------
  async function listRounds(k, p) {
    const s = st(k);
    const o = obj(p);
    const refStr = o.ref != null ? String(o.ref) : "";
    const Layer = L() && L().Layer;
    const roundPred = refStr.includes("~") && Layer && typeof Layer.matchRound === "function"
      ? await Layer.matchRound(k, refStr) : null;
    const at = o.at ? toSegs(o.at) : (refStr && !roundPred ? (Layer ? Layer.parse(refStr).path : toSegs(refStr)) : []);
    const wantState = o.state ? String(o.state) : "";
    const now = Date.now();
    const out = [];
    for (const entry of s.rounds.values()) {
      if (!roundPred && at.length && !checkUnder(entry.at, at)) continue;
      const rk = keyOf(entry.path);
      const hasResult = s.results.has(rk);
      const state = roundState(entry.doc, hasResult, now);
      if (wantState && state !== wantState) continue;
      if (roundPred && !roundPred({ at: entry.at, opens: entry.doc.opens || 0, closes: entry.doc.closes || 0, state })) continue;
      const { itemResults, here, of, seatReports } = await computeRoundTally(k, s, entry);
      const done = itemResults.filter((x) => x.tally.passed !== null).length;
      const progFlag = await programAcceptance(k, entry.at, entry.doc.by);
      out.push(Object.assign({
        path: entry.path.slice(),
        title: entry.doc.title,
        at: entry.at.slice(),
        atLabel: entry.at.length ? entry.at[entry.at.length - 1] : "All",
        state,
        opens: entry.doc.opens || 0,
        closes: entry.doc.closes || 0,
        items: itemResults.length,
        done,
        here,
        of,
        up: entry.doc.up || null,
        kids: seatReports.length,
        ...(entry.doc.who && entry.doc.who.roster ? { roster: entry.doc.who.roster, rosterRoot: entry.doc.who.root } : {}),
      }, progFlag || {}));
    }
    out.sort((a, b) => (b.opens || 0) - (a.opens || 0) || keyOf(a.path).localeCompare(keyOf(b.path)));
    return out;
  }

  async function getRound(k, p) {
    const s = st(k);
    const segs = toSegs(obj(p).path || p);
    const rk = keyOf(segs);
    let entry = s.rounds.get(rk);
    if (!entry) {
      const claims = await k.ledger.at(segs).catch(() => []);
      let best = null;
      for (const c of claims) if (c.hash && (!best || c.ts > best.ts)) best = c;
      if (best) await ingestRoundClaim(k, rk, best.pub, best);
      entry = s.rounds.get(rk);
    }
    if (!entry) return null;
    const resSegs = [...segs, RESULT];
    const rClaims = await k.ledger.at(resSegs).catch(() => []);
    for (const c of rClaims) if (c.hash) await ingestRoundClaim(k, keyOf(resSegs), c.pub, c);

    const resRec = s.results.get(rk);
    const { itemResults, who, here, of, seatReports } = await computeRoundTally(k, s, entry);
    const agenda = [];
    let done = 0;
    for (const ir of itemResults) {
      if (ir.tally.passed !== null) done++;
      const mat = k._svc && k._svc.has("matter")
        ? await k.call("matter.get", { path: ir.path }).catch(() => null)
        : null;
      const base = mat || { id: ir.path[ir.path.length - 1], path: ir.path, at: ir.path.slice(0, -2), kind: "", app: { name: "round", path: entry.at }, text: "", facts: [], acts: [] };
      agenda.push(Object.assign({}, base, { tally: ir.tally, dissent: ir.dissent }));
    }

    const kids = seatReports.map((sr) => {
      const ce = sr.childEntry;
      const out0 = sr.resultDoc && sr.resultDoc.items && sr.resultDoc.items[0] ? sr.resultDoc.items[0].outcome : "";
      return {
        seat: sr.seat.id,
        path: ce ? ce.path.slice() : sr.seat.at.slice(),
        at: sr.seat.at.slice(),
        atLabel: sr.seat.at[sr.seat.at.length - 1] || sr.seat.id,
        title: ce ? ce.doc.title : sr.seat.id,
        state: ce ? roundState(ce.doc, !!sr.resultDoc, Date.now()) : "soon",
        status: sr.status, // counted | claimed | contradicting | missing
        reason: sr.reason,
        of: sr.resultDoc ? sr.resultDoc.of : (sr.seat.roll ? sr.seat.roll.length : 0),
        items: sr.resultDoc && Array.isArray(sr.resultDoc.items) ? sr.resultDoc.items.length : agenda.length,
        done: sr.status === "counted" ? 1 : 0,
        result: sr.status === "counted" ? (out0 || "counted") : sr.status,
        resultDoc: sr.resultDoc || null,
        proof: sr.proof || null,
      };
    });

    const talkPath = entry.doc.talk ? toSegs(entry.doc.talk) : null;
    const subject = topicSubjectFor(entry.path);
    const items = [];
    const seenPost = new Set();
    if (k._svc && k._svc.has("topic")) {
      if (talkPath && talkPath.length >= 3) {
        const curDisc = await k.call("topic.list", { path: talkPath, scope: "all", sort: "new", limit: 30 }).catch(() => ({ items: [] }));
        for (const c of curDisc.items || []) {
          const pk = keyOf(c.path || []);
          if (!seenPost.has(pk)) { seenPost.add(pk); items.push(c); }
        }
      }
      const oldDisc = await k.call("topic.list", { path: ["topic", subject], scope: "all", sort: "new", limit: 30 }).catch(() => ({ items: [] }));
      for (const c of oldDisc.items || []) {
        const pk = keyOf(c.path || []);
        if (!seenPost.has(pk)) { seenPost.add(pk); items.push(c); }
      }
      items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    }
    const said = items.map((c) => ({
      pub: c.author ? c.author.pub : "",
      name: (c.author && (c.author.tid || String(c.author.pub || "").slice(0, 8))) || "?",
      text: c.text || "",
      ts: c.ts || 0,
    }));

    let upObj = null;
    if (entry.doc.up && Array.isArray(entry.doc.up) && entry.doc.up.length) {
      const upSegs = toSegs(entry.doc.up);
      const upEntry = s.rounds.get(keyOf(upSegs));
      upObj = upEntry
        ? { path: upEntry.at.slice(), round: upEntry.path.slice(), label: upEntry.at[upEntry.at.length - 1] || "Up", title: upEntry.doc.title }
        : { path: upSegs, round: null, label: upSegs[upSegs.length - 1] || "Up", title: "/" + upSegs.join("/") };
    }

    const curState = roundState(entry.doc, !!resRec, Date.now());
    const progFlag = await programAcceptance(k, entry.at, entry.doc.by);
    return Object.assign({
      path: entry.path.slice(),
      id: entry.id,
      title: entry.doc.title,
      at: entry.at.slice(),
      atLabel: entry.at.length ? entry.at[entry.at.length - 1] : "All",
      state: curState,
      opens: entry.doc.opens || 0,
      closes: entry.doc.closes || 0,
      live: entry.doc.live || null,
      rule: normRule(entry.doc.rule),
      seats: entry.doc.seats || [],
      seatsHash: entry.doc.seatsHash || "",
      up: upObj,
      chair: entry.doc.chair || entry.author,
      items: agenda.length,
      done,
      agenda,
      who,
      here,
      of,
      result: resRec ? resRec.doc : null,
      kids,
      kidsN: kids.length,
      said,
      discussion: items,
      talk: talkPath,
      mayClose: curState !== "done" && (await canChair(k, entry)),
      ...(entry.doc.who && entry.doc.who.roster ? { roster: entry.doc.who.roster, rosterRoot: entry.doc.who.root } : {}),
    }, progFlag || {});
  }

  async function openRound(k, p) {
    const o = obj(p);
    const at = toSegs(o.at);
    if (!at.length) throw new Error("round.open requires at path");
    const title = langText(o.title, 200);
    if (!title) throw new Error("round.open requires title");
    let agenda = Array.isArray(o.agenda) ? o.agenda.map(toSegs).filter((x) => x.length >= 3) : [];
    // Support opening a round straight from a matter pile (table.js "Round table" flow).
    if (!agenda.length && o.pile && k._svc && k._svc.has("matter")) {
      const listed = await k.call("matter.list", { pile: o.pile, limit: 50 }).catch(() => ({ items: [] }));
      agenda = (listed.items || []).map((m) => m.path).filter((x) => Array.isArray(x) && x.length >= 3);
    }
    const who = normWho(o.who);
    // Verifiable electorate: auto-snapshot when snapshot:true or when a circle has > 500 members!
    if (!who.roster && !who.pubs && who.tag) {
      const tagM = k.trust && typeof k.trust.tagMembers === "function" ? await k.trust.tagMembers(who.tag).catch(() => []) : [];
      if (who.snapshot || tagM.length > ROSTER_CHUNK_SIZE) {
        const snap = await createRoster(k, { at, tag: who.tag, weights: who.weights });
        who.roster = snap.path;
        who.root = snap.root;
        who.n = snap.n;
        delete who.snapshot;
      }
    } else if (who.snapshot && who.pubs && who.pubs.length) {
      const snap = await createRoster(k, { at, pubs: who.pubs, weights: who.weights, tag: who.tag });
      who.roster = snap.path;
      who.root = snap.root;
      who.n = snap.n;
      delete who.pubs;
      delete who.snapshot;
    }
    const rule = normRule(o.rule);
    const { seats, seatsHash } = await normSeats(o.seats);
    const opens = o.opens != null && Number.isFinite(Number(o.opens)) ? Math.floor(Number(o.opens)) : Date.now();
    const closes = o.closes != null && Number.isFinite(Number(o.closes)) ? Math.floor(Number(o.closes)) : 0;
    const up = o.up ? toSegs(o.up) : null;
    const id = str(o.id, 64) || (String(window.LT.U.tick()).padStart(14, "0") + "-" + k.id.pubHex.slice(0, 12) + "-" + Math.random().toString(36).slice(2, 6).padEnd(4, "0"));
    if (!ID_RE.test(id)) throw new Error("invalid round id");
    const path = [...at, ROUND, id];
    let talk = null;
    if (k._svc && k._svc.has("topic")) {
      const label = plainTitle(title) || id;
      const rootPost = await k.call("topic.post", { kind: "note", about: at, subject: label.slice(0, 80), text: label }).catch(() => null);
      if (rootPost && Array.isArray(rootPost.path)) talk = rootPost.path.slice();
    }
    const by = Array.isArray(o._by) && o._by.length ? toSegs(o._by) : null;
    const doc = {
      v: ROUND_V,
      title,
      agenda,
      who,
      rule,
      seats,
      seatsHash,
      opens,
      closes,
      live: o.live ? str(o.live, 80) : null,
      up,
      talk,
      chair: k.id.pubHex,
      ...(by ? { by } : {}),
      ts: Date.now(),
    };
    await k.db.writeJSON(path, doc);
    st(k).rounds.set(keyOf(path), { path, at, id, doc, author: k.id.pubHex });
    emitRound(k, { t: "open", path, at });
    return { id, path, at, seatsHash, talk, ...(who.roster ? { roster: who.roster, rosterRoot: who.root, n: who.n } : {}) };
  }

  /** Accept/add a child seat on a `by: "realm"` parent round before closing (updates seatsHash). */
  async function seatChild(k, p) {
    const s = st(k);
    const o = obj(p);
    const segs = toSegs(o.path);
    const rk = keyOf(segs);
    const entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (s.results.has(rk)) throw new Error("round already closed");
    if (!(await canChair(k, entry))) throw new Error("chair or clerk role required");
    const incoming = Array.isArray(o.seats) ? o.seats : (o.seat ? [o.seat] : []);
    if (!incoming.length) throw new Error("round.seat requires seat");
    const merged = (entry.doc.seats || []).concat(incoming);
    const { seats, seatsHash } = await normSeats(merged);
    const next = Object.assign({}, entry.doc, { seats, seatsHash, ts: Date.now() });
    await k.db.writeJSON(segs, next);
    s.rounds.set(rk, Object.assign({}, entry, { doc: next }));
    emitRound(k, { t: "seat", path: segs, at: entry.at });
    return { path: segs, seats, seatsHash };
  }

  async function addAgenda(k, p) {
    const s = st(k);
    const o = obj(p);
    const segs = toSegs(o.path);
    const rk = keyOf(segs);
    const entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (s.results.has(rk)) throw new Error("round already closed");
    if (!(await canChair(k, entry))) throw new Error("chair or clerk role required");
    const toAdd = Array.isArray(o.matters) ? o.matters.map(toSegs) : (o.matter ? [toSegs(o.matter)] : []);
    if (!toAdd.length) throw new Error("round.add requires matter path");
    const existing = (entry.doc.agenda || []).map(toSegs);
    const seen = new Set(existing.map(keyOf));
    for (const m of toAdd) { const mk = keyOf(m); if (!seen.has(mk)) { existing.push(m); seen.add(mk); } }
    const next = Object.assign({}, entry.doc, { agenda: existing, ts: Date.now() });
    await k.db.writeJSON(segs, next);
    s.rounds.set(rk, Object.assign({}, entry, { doc: next }));
    emitRound(k, { t: "add", path: segs, at: entry.at });
    return { path: segs, agenda: existing };
  }

  async function say(k, p) {
    const s = st(k);
    const o = obj(p);
    const segs = toSegs(o.path);
    const text = str(o.text, 4000);
    if (!text) throw new Error("say requires text");
    if (!k._svc || !k._svc.has("topic")) throw new Error("topic service unavailable");
    const rk = keyOf(segs);
    let entry = s.rounds.get(rk);
    if (!entry) {
      const claims = await k.ledger.at(segs).catch(() => []);
      let best = null;
      for (const c of claims) if (c.hash && (!best || c.ts > best.ts)) best = c;
      if (best) await ingestRoundClaim(k, rk, best.pub, best);
      entry = s.rounds.get(rk);
    }
    const at = entry ? entry.at : segs.slice(0, -2);
    const talkPath = entry && entry.doc && entry.doc.talk ? toSegs(entry.doc.talk) : null;
    let res;
    if (o.parent) {
      res = await k.call("topic.post", { kind: "note", parent: toSegs(o.parent), text });
    } else if (talkPath && talkPath.length >= 3) {
      res = await k.call("topic.post", { kind: "note", parent: talkPath, text });
    } else {
      const subject = topicSubjectFor(segs);
      res = await k.call("topic.post", { kind: "note", subject, text });
    }
    emitRound(k, { t: "say", path: segs, at });
    return res;
  }

  async function closeRound(k, p) {
    const s = st(k);
    const o = obj(p);
    const segs = toSegs(o.path || p);
    const rk = keyOf(segs);
    const entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (!(await canChair(k, entry))) throw new Error("chair or clerk role required");
    const closedAt = Date.now();
    const { itemResults, here, of } = await computeRoundTally(k, s, entry, closedAt);
    const items = itemResults.map((ir) => ({
      path: ir.path,
      outcome: ir.tally.passed,
      for: ir.tally.for,
      got: ir.tally.got,
      of: ir.tally.of,
      missing: ir.tally.missing,
      need: ir.tally.need,
      dissent: ir.dissent,
      answersHash: ir.tally.answersHash,
    }));
    const resultDigest = await sha256Canon({ round: entry.path, items });
    const seatKey = (entry.doc.up ? keyOf(toSegs(entry.doc.up)) : "") + "|" + keyOf(entry.at);
    const line = await signResultLine(k, entry.at, seatKey, resultDigest);
    const resultDoc = {
      v: RESULT_V,
      round: entry.path.slice(),
      at: entry.at.slice(),
      title: entry.doc.title,
      rule: normRule(entry.doc.rule),
      chair: k.id.pubHex,
      closedAt,
      here,
      of,
      items,
      resultDigest,
      line,
      next: str(o.next || "", 300),
    };
    const resPath = [...entry.path, RESULT];
    const claim = await k.db.writeJSON(resPath, resultDoc);
    const rec = { doc: resultDoc, pub: k.id.pubHex, ts: closedAt, hash: claim.hash };
    s.results.set(rk, rec);
    let byHash = s.allResults.get(rk);
    if (!byHash) { byHash = new Map(); s.allResults.set(rk, byHash); }
    byHash.set(claim.hash, rec);
    emitRound(k, { t: "close", path: entry.path, at: entry.at });
    return resultDoc;
  }

  async function liveRound(k, p) {
    const s = st(k);
    const o = obj(p);
    const segs = toSegs(o.path || p);
    const rk = keyOf(segs);
    const entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    const room = entry.doc.live || ("round-" + entry.id);
    if (k._svc && k._svc.has("media") && !o.dry) {
      const { who } = await computeRoundTally(k, s, entry);
      const peers = who.filter((w) => w.pub && w.pub !== k.id.pubHex).map((w) => ({ pub: w.pub }));
      await k.call("media.call", { peers, video: !!o.video, title: String(entry.doc.title || "Round"), gid: room }).catch(() => {});
    }
    if (entry.doc.live !== room && (await canChair(k, entry))) {
      const next = Object.assign({}, entry.doc, { live: room, ts: Date.now() });
      await k.db.writeJSON(segs, next);
      s.rounds.set(rk, Object.assign({}, entry, { doc: next }));
    }
    emitRound(k, { t: "live", path: segs, at: entry.at });
    return { room, path: segs };
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) {
      k.db.watch("", (path, pub, rec) => {
        if (!path || !String(path).includes("\n" + ROUND + "\n")) return;
        ingestRoundClaim(k, String(path), pub, rec).catch(() => {});
      });
    }
    if (k.on) k.on("identity", () => S.delete(k));
    s.ready = loadAll(k).catch((e) => console.warn("round load", e && e.message || e));
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    k.svc("round", {
      list: ready(listRounds),
      get: ready(getRound),
      open: ready(openRound),
      seat: ready(seatChild),
      add: ready(addAgenda),
      say: ready(say),
      close: ready(closeRound),
      live: ready(liveRound),
      roster: ready(createRoster),
      proof: ready(rosterProof),
      verifyProof: (p) => verifyProofApi(p),
    }, {
      _hint: "group rounds at <path>/.round/<id>: reader-computed tallies, Merkle verifiable electorate (>500 seats), seated nested realms, rule.js once proofs, signed minutes",
      list: { hint: "rounds under realm {at?, state?}", sig: "<json>", readOnly: true },
      get: { hint: "one round with agenda tallies, participants, seated kids, discussion {path}", sig: "<json>", readOnly: true },
      open: { hint: "open a round {at, title, agenda|pile, who, rule, seats?, opens?, closes?, live?, up?}", sig: "<json>" },
      seat: { hint: "accept/fix child seat(s) before close {path, seat|seats}", sig: "<json>" },
      add: { hint: "add matter(s) to agenda {path, matter|matters}", sig: "<json>" },
      say: { hint: "post discussion note via topic {path, text, parent?}", sig: "<json>" },
      close: { hint: "close round and sign minutes + rule.js once line {path, next?}", sig: "<json>" },
      live: { hint: "attach or start live media room {path, video?}", sig: "<json>" },
      roster: { hint: "sign a Merkle-committed voter roster for >500 seats {at, tag|pubs, weights?} -> {path, root, n, chunks}", sig: "<json>" },
      proof: { hint: "compute Merkle membership proof for a voter {path|roster, pub}", sig: "<json>", readOnly: true },
      verifyProof: { hint: "verify a voter Merkle membership proof offline {pub, weight?, proof, root}", sig: "<json>", readOnly: true },
    });
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    /** Is this matter on the agenda of a table? Its answers are votes. */
    Round: { mount, onTable: async (k, path) => { if (!st(k).loaded) await loadAll(k); const key = keyOf(toSegs(path)); for (const r of st(k).rounds.values()) if (((r.doc && r.doc.agenda) || []).some((x) => keyOf(toSegs(x)) === key)) return true; return false; }, evaluateRule, normRule, topicSubjectFor, sha256Canon, _state: st },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/round.js", __lt_core_round);
})();
