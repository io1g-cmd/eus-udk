// core/round.js — round tables built on core/pact.js: every table is a hash-named pact + cases,
// every answer is a signed pact line through bond.js's signer queue (lane per device, monotonic seq),
// and every tally, seat, nested table and minute is computed by LT.Pact.decide from the SET of lines.
// Closing writes a signed summary for people to read; it decides nothing.
// Recognition uses existing relation tags; decided cases I recognise run their matter's `does` once
// per device, keeping the lines they were done on as basis for LT.Pact.merge.
(function __lt_core_round() {
  const ROUND = ".round", RESULT = ".result", ROSTER = ".roster", LINE = ".l", ADD = ".add", LIVE = ".live";
  const ROUND_V1 = "eus.round/1", ROUND_V2 = "eus.round/2", RESULT_V = "eus.round.result/1";
  const ROSTER_V = "eus.roster/1", ROSTER_CHUNK_V = "eus.roster.chunk/1", ROSTER_CHUNK_SIZE = 500;
  const PUB_RE = /^[0-9a-f]{64}$/, HASH_RE = /^[0-9a-f]{64}$/, ID_RE = /^[a-z0-9._-]{1,80}$/i;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const PASS_MODES = new Set(["each", "half", "two-thirds", "all"]);
  const NON_FOLLOW = new Set(["blocked", "ignored", "service"]);

  const L = () => window.LT, U = () => L().U, P = () => L().Pact;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const keyOf = (segs) => segs.join("\n");
  const pair = (w) => (Array.isArray(w) ? w : [w, 1]);

  function toSegs(p) {
    const raw = Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/);
    const out = [];
    for (const part of raw) {
      const s = String(part == null ? "" : part).trim();
      if (!s) continue;
      if (BAD_SEG.has(s) || s.includes("\n") || s.includes("/") || s.includes("\0") || s.length > 120) throw new Error("invalid path segment");
      out.push(s);
    }
    return out;
  }
  const checkUnder = (path, root) => root.length <= path.length && root.every((s, i) => path[i] === s);
  function langText(v, max) {
    if (typeof v === "string") return v.trim().slice(0, max || 200);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = {}; let n = 0;
      for (const [k, val] of Object.entries(v)) {
        if (n >= 12) break;
        if (!/^[a-z]{2}(-[a-z0-9]{2,8})?$/i.test(k) || typeof val !== "string") continue;
        out[k.toLowerCase()] = val.trim().slice(0, max || 200); n++;
      }
      if (n) return out;
    }
    return "";
  }
  const sha256Canon = async (v) => U().hex(await U().sha256(U().utf8(U().canon(v))));
  const topicSubjectFor = (rp) => ("round-" + rp.join("-").replace(/[^a-z0-9._-]+/gi, "-").toLowerCase()).slice(0, 60);
  const plainTitle = (v) => (typeof v === "string" ? v.trim() : (v && typeof v === "object" ? String(v.en || v["zh-tw"] || v["zh-cn"] || Object.values(v)[0] || "").trim() : ""));
  /** All that a person answers to is in the name, and who opened it: a copy with one word changed is another table. */
  const roundCoreOf = (d) => ({ pact: d.pact, title: d.title, agenda: d.agenda, rule: d.rule, seatsHash: d.seatsHash || "", chair: lc(d.chair), opens: d.opens || 0, closes: d.closes || 0, up: d.up || null, salt: d.salt || "" });

  // ---- Merkle roster (verifiable electorate for large tables, 100k+ keys) -------------------
  async function merkleParent(lHex, rHex) {
    const l = U().unhex(lHex), r = U().unhex(rHex), b = new Uint8Array(1 + l.length + r.length);
    b[0] = 1; b.set(l, 1); b.set(r, 1 + l.length);
    return U().hex(await U().sha256(b));
  }
  async function buildMerkleTree(leaves) {
    if (!leaves.length) { const e = U().hex(await U().sha256(new Uint8Array([0]))); return { root: e, levels: [[e]] }; }
    const levels = [leaves.slice()]; let cur = leaves;
    while (cur.length > 1) {
      const next = new Array(Math.ceil(cur.length / 2));
      for (let i = 0; i < cur.length; i += 2) next[i >> 1] = await merkleParent(cur[i], i + 1 < cur.length ? cur[i + 1] : cur[i]);
      levels.push(next); cur = next;
    }
    return { root: cur[0], levels };
  }
  function extractMerkleProof(levels, idx) {
    const proof = [];
    for (let lv = 0; lv < levels.length - 1; lv++) {
      const arr = levels[lv], isR = (idx & 1) === 1, sib = isR ? idx - 1 : (idx + 1 < arr.length ? idx + 1 : idx);
      proof.push({ side: isR ? "L" : "R", hash: arr[sib] }); idx >>>= 1;
    }
    return proof;
  }

  function normRule(raw) {
    const r = obj(raw); let pass = "half";
    if (typeof r.pass === "string" && PASS_MODES.has(r.pass)) pass = r.pass;
    else if (r.pass && typeof r.pass === "object" && Number.isFinite(Number(r.pass.n)) && Number(r.pass.n) >= 1) pass = { n: Math.floor(Number(r.pass.n)) };
    const min = {};
    if (typeof r.min === "number" && Number.isFinite(r.min) && r.min >= 0) min.n = Math.floor(r.min);
    else if (r.min && typeof r.min === "object") {
      if (r.min.n != null && Number.isFinite(Number(r.min.n)) && Number(r.min.n) >= 0) min.n = Math.floor(Number(r.min.n));
      if (r.min.share != null && Number.isFinite(Number(r.min.share))) min.share = Math.max(0, Math.min(1, Number(r.min.share)));
    }
    let by = "person";
    if (r.by === "person" || r.by === "realm") by = r.by;
    else if (typeof r.by === "string" && /^weight:[a-z0-9_.-]{1,40}$/i.test(r.by)) by = r.by;
    return Object.keys(min).length ? { pass, by, min } : { pass, by };
  }
  function thresholdFor(rule, totalW) {
    const r = normRule(rule), tot = Math.max(1, Math.floor(totalW || 1));
    if (r.pass === "each") return 1;
    if (r.pass === "two-thirds") return Math.max(1, Math.ceil((tot * 2) / 3));
    if (r.pass === "all") return tot;
    if (r.pass && typeof r.pass === "object") return Math.max(1, r.pass.n);
    return Math.floor(tot / 2) + 1;
  }
  function minQuorumFor(rule, totalW) {
    const r = normRule(rule); if (!r.min) return 0;
    return Math.max(r.min.n || 0, r.min.share ? Math.ceil(r.min.share * totalW) : 0);
  }
  function normWho(raw) {
    const w = obj(raw), out = {};
    if (w.tag && str(w.tag, 48)) out.tag = str(w.tag, 48);
    if (w.role && str(w.role, 48)) out.role = str(w.role, 48);
    if (Array.isArray(w.pubs)) out.pubs = [...new Set(w.pubs.map(lc).filter((p) => PUB_RE.test(p)))].sort();
    if (w.roster) { try { const rs = toSegs(w.roster); if (rs.length >= 2) out.roster = rs; } catch {} }
    if (w.root && HASH_RE.test(lc(w.root))) out.root = lc(w.root);
    if (w.n != null && Number.isFinite(Number(w.n)) && Number(w.n) >= 0) out.n = Math.floor(Number(w.n));
    if (w.snapshot === true) out.snapshot = true;
    if (w.weights && typeof w.weights === "object" && !Array.isArray(w.weights)) {
      const wm = {};
      for (const [k, v] of Object.entries(w.weights)) { const p = lc(k), n = Math.floor(Number(v)); if (PUB_RE.test(p) && Number.isSafeInteger(n) && n >= 1) wm[p] = n; }
      if (Object.keys(wm).length) out.weights = wm;
    }
    return out;
  }
  function parseRoundPath(pathStr) {
    const segs = String(pathStr || "").split("\n").filter(Boolean);
    const ri = segs.indexOf(ROUND);
    if (ri < 1 || ri + 1 >= segs.length) return null;
    const at = segs.slice(0, ri), id = segs[ri + 1];
    if (!ID_RE.test(id)) return null;
    const roundPath = segs.slice(0, ri + 2);
    if (segs.length === ri + 2) return { type: "round", at, id, path: segs, roundPath };
    if (segs.length === ri + 3 && segs[ri + 2] === RESULT) return { type: "result", at, id, path: segs, roundPath };
    if (segs.length === ri + 3 && segs[ri + 2] === LIVE) return { type: "live", at, id, path: segs, roundPath };
    if (segs.length === ri + 4 && segs[ri + 2] === ADD) return { type: "add", at, id, path: segs, roundPath };
    if (segs.length === ri + 5 && segs[ri + 2] === LINE && HASH_RE.test(segs[ri + 3]) && HASH_RE.test(segs[ri + 4])) {
      return { type: "line", at, id, caseId: segs[ri + 3], lineHash: segs[ri + 4], path: segs, roundPath };
    }
    return null;
  }
  function roundState(doc, hasResult, liveRoom, now) {
    if (hasResult) return "done";
    if (doc.opens && now < doc.opens) return "soon";
    if (doc.closes && now > doc.closes) return "done";
    if (liveRoom || doc.live) return "live";
    return "open";
  }

  // ---- per-kernel state ---------------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        rounds: new Map(),      // roundKey -> { path, at, id, doc, author, readOnly }
        pacts: new Map(),       // pactId -> pact
        byPact: new Map(),      // pactId -> Set<roundKey>
        linesByCase: new Map(), // caseId -> Map<lineHash, line>
        linesByLane: new Map(), // (pub+lane) -> Map<lineHash, line>
        extraAgenda: new Map(), // roundKey -> Map<matterKey, segs>
        liveRoom: new Map(),    // roundKey -> room
        results: new Map(),     // roundKey -> { doc, pub, ts, hash }
        rosterCache: new Map(), // rosterKey|root -> { pubs, weightMap, levels, root, n, totalWeight }
        summaryCache: new Map(),// roundKey -> { items, done, here, of, kids }
        done: new Map(),        // caseId -> { caseId, pactId, roundPath, matterPath, out, op, basis, ts }
        running: new Set(),     // in-flight deeds
        turns: new Map(),       // deed → Map(my device → when it offered to do it)
        armed: new Map(),       // caseId → what it does each time
        heard: new Set(),       // events already listened to
        recognise: null,        // saved recognition rules array
        localLane: "", localSeq: 0, localSignQ: Promise.resolve(),
        loaded: false, ready: null,
      };
      S.set(k, s);
    }
    return s;
  }
  const emitRound = (k, ev) => { if (k.emit) k.emit("round", ev); };

  // Sign a pact line via bond.js's signer queue (same lane-per-device, monotonic seq, backup-safe).
  function signPactLine(k, body, persistFn) {
    if (L().Bond && typeof L().Bond.signOwnLine === "function") {
      return L().Bond.signOwnLine(k, P().REALM, body, persistFn);
    }
    const s = st(k);
    const run = s.localSignQ.then(async () => {
      if (!s.localLane) {
        const b = new Uint8Array(12);
        if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
        else for (let i = 0; i < 12; i++) b[i] = Math.floor(Math.random() * 256);
        s.localLane = U().hex(b);
      }
      const seq = ++s.localSeq;
      const draft = { v: 1, by: k.id.pubHex, realm: P().REALM, lane: s.localLane, seq, body: JSON.parse(JSON.stringify(body)) };
      const line = Object.assign(draft, { sig: U().hex(await k.id.sign(L().Rule.linePayload(draft))) });
      if (persistFn) await persistFn(line);
      return line;
    });
    s.localSignQ = run.catch(() => {});
    return run;
  }

  function agendaOf(s, entry) {
    const out = [], seen = new Set();
    for (const raw of (entry.doc.agenda || [])) { const sg = toSegs(raw), mk = keyOf(sg); if (!seen.has(mk)) { seen.add(mk); out.push(sg); } }
    const ex = s.extraAgenda.get(keyOf(entry.path));
    if (ex) for (const [mk, sg] of ex) if (!seen.has(mk)) { seen.add(mk); out.push(sg); }
    return out;
  }
  function registerPact(s, pactId, pact, rk) {
    if (!pactId || !pact) return;
    s.pacts.set(pactId, pact);
    if (rk) { let set = s.byPact.get(pactId); if (!set) { set = new Set(); s.byPact.set(pactId, set); } set.add(rk); }
  }
  function invalidateByPact(s, pactId) {
    const set = s.byPact.get(pactId);
    if (set) for (const rk of set) s.summaryCache.delete(rk);
    for (const [rk, e] of s.rounds) {
      if (e.doc.seats && e.doc.seats.some((stSeat) => stSeat.pactId === pactId)) s.summaryCache.delete(rk);
    }
  }

  async function ingestRoundClaim(k, pathStr, pub, rec) {
    const s = st(k), parsed = parseRoundPath(pathStr);
    if (!parsed || !rec || !rec.hash) return;
    const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!doc || typeof doc !== "object") return;
    const rk = keyOf(parsed.roundPath), signer = lc(pub);

    if (parsed.type === "round") {
      if (doc.v === ROUND_V2 && doc.pact && HASH_RE.test(doc.pactId || "")) {
        if (P().shape(doc.pact) !== "") return;
        if ((await sha256Canon(doc.pact)) !== doc.pactId) return;
        if (lc(doc.chair) !== signer || (await sha256Canon(roundCoreOf(doc))) !== parsed.id) return;
        if (!s.rounds.has(rk) || s.rounds.get(rk).readOnly) {
          s.rounds.set(rk, { path: parsed.path, at: parsed.at, id: parsed.id, doc, author: signer, readOnly: false });
          registerPact(s, doc.pactId, doc.pact, rk);
          for (const seat of (doc.seats || [])) if (seat.pactId && seat.pact) registerPact(s, seat.pactId, seat.pact);
          s.summaryCache.delete(rk);
          emitRound(k, { t: "update", path: parsed.path, at: parsed.at });
          maybeCarryOutRound(k, s.rounds.get(rk)).catch(() => {});
        }
      } else if (doc.v === ROUND_V1 && !s.rounds.has(rk)) {
        // Old v1 rounds already stored open read-only.
        s.rounds.set(rk, { path: parsed.path, at: parsed.at, id: parsed.id, doc, author: signer, readOnly: true });
        s.summaryCache.delete(rk);
      }
      return;
    }
    if (parsed.type === "line") {
      const h = await P().valid(doc);
      if (!h || h !== parsed.lineHash || doc.body.of !== parsed.caseId) return;
      let cm = s.linesByCase.get(parsed.caseId); if (!cm) { cm = new Map(); s.linesByCase.set(parsed.caseId, cm); }
      if (cm.has(h)) return;
      cm.set(h, doc);
      const lk = doc.by + doc.lane;
      let lm = s.linesByLane.get(lk); if (!lm) { lm = new Map(); s.linesByLane.set(lk, lm); }
      lm.set(h, doc);
      invalidateByPact(s, doc.body.pact);
      s.summaryCache.delete(rk);
      emitRound(k, { t: "vote", path: parsed.roundPath, at: parsed.at });
      const entry = s.rounds.get(rk);
      if (entry && !entry.readOnly) maybeCarryOutRound(k, entry, parsed.caseId).catch(() => {});
      return;
    }
    if (parsed.type === "add" && doc.v === "eus.round.add/1" && Array.isArray(doc.matter)) {
      const sg = toSegs(doc.matter);
      let ex = s.extraAgenda.get(rk); if (!ex) { ex = new Map(); s.extraAgenda.set(rk, ex); }
      ex.set(keyOf(sg), sg); s.summaryCache.delete(rk);
      return;
    }
    if (parsed.type === "live" && doc.v === "eus.round.live/1" && doc.room) {
      s.liveRoom.set(rk, str(doc.room, 80)); s.summaryCache.delete(rk);
      return;
    }
    if (parsed.type === "result" && doc.v === RESULT_V) {
      const prev = s.results.get(rk), entry = { doc, pub: signer, ts: rec.ts || Date.now(), hash: rec.hash };
      if (!prev || entry.ts >= prev.ts) s.results.set(rk, entry);
      s.summaryCache.delete(rk);
      emitRound(k, { t: "close", path: parsed.roundPath, at: parsed.at });
    }
  }

  async function loadAll(k) {
    const s = st(k), items = [];
    await k.ledger.each("", (c) => {
      if (!c.hash || !c.path || !c.path.includes("\n" + ROUND + "\n")) return;
      if (parseRoundPath(c.path)) items.push(c);
    });
    for (const c of items) await ingestRoundClaim(k, c.path, c.pub, c);
    // Load locally stored carry-out records & recognition rules
    if (k.local && typeof k.local.each === "function") {
      await k.local.each(["round", "done"], (rec) => { if (rec && rec.caseId) s.done.set(rec.caseId, rec); }).catch(() => {});
    }
    if (k.local && typeof k.local.get === "function") {
      const rules = await k.local.get(["round", "recognise"]).catch(() => null);
      if (Array.isArray(rules)) s.recognise = rules;
    }
    s.loaded = true;
    const home = mine(k); if (home) await k.ledger.each(home, (c) => { if (c.pub === k.id.pubHex) learnDone(k, c.path, c).catch(() => {}); });
    again(k);
  }
  /** What stands is taken up again after a start, or when I changed whom I recognise. In the background, one table at a time. */
  function again(k) { const s = st(k), list = [...s.rounds.values()].filter((e) => !e.readOnly), next = async () => { for (let i = 0; i < 20 && list.length; i++) await maybeCarryOutRound(k, list.pop()).catch(() => {}); if (list.length) { const t = setTimeout(next, 30); if (t && t.unref) t.unref(); } }, t = setTimeout(next, 200); if (t && t.unref) t.unref(); }

  // ---- Merkle roster creation, verification, and O(1) lookup --------------------------------
  async function createRoster(k, p) {
    const o = obj(p), at = toSegs(o.at);
    if (!at.length) throw new Error("round.roster requires at path");
    const tag = o.tag ? str(o.tag, 48) : "", weights = {};
    if (o.weights && typeof o.weights === "object" && !Array.isArray(o.weights)) {
      for (const [pub, w] of Object.entries(o.weights)) { const lp = lc(pub), n = Math.floor(Number(w)); if (PUB_RE.test(lp) && Number.isSafeInteger(n) && n >= 1) weights[lp] = n; }
    }
    const set = new Set();
    if (Array.isArray(o.pubs) && o.pubs.length) {
      for (const x of o.pubs) { const lp = lc(x); if (PUB_RE.test(lp)) set.add(lp); }
    } else if (tag) {
      const list = k.trust && typeof k.trust.tagMembers === "function"
        ? await k.trust.tagMembers(tag).catch(() => [])
        : ((await k.trust.directory().catch(() => ({ people: [] }))).people || []).filter((r) => (r.tags || []).includes(tag)).map((r) => r.pub);
      for (const pub of list) { const lp = lc(pub); if (PUB_RE.test(lp)) set.add(lp); }
      if (o.includeSelf !== false && k.id && PUB_RE.test(k.id.pubHex)) set.add(lc(k.id.pubHex));
    } else throw new Error("round.roster requires tag or pubs");
    const pubs = [...set].sort(), hasW = Object.keys(weights).length > 0, weightMap = new Map(), leaves = new Array(pubs.length);
    let totalWeight = 0;
    for (let i = 0; i < pubs.length; i++) {
      const w = hasW && weights[pubs[i]] != null ? weights[pubs[i]] : 1;
      weightMap.set(pubs[i], w); totalWeight += w;
      leaves[i] = await P().leafHash(pubs[i], w);
    }
    const { root, levels } = await buildMerkleTree(leaves);
    const id = str(o.id, 64) || (root.slice(0, 16) + "-" + String(U().tick()).slice(-6));
    if (!ID_RE.test(id)) throw new Error("invalid roster id");
    const rosterPath = [...at, ROSTER, id], chunkHashes = [];
    for (let ci = 0, off = 0; off < pubs.length; ci++, off += ROSTER_CHUNK_SIZE) {
      const slice = pubs.slice(off, off + ROSTER_CHUNK_SIZE), chunkDoc = { v: ROSTER_CHUNK_V, i: ci, pubs: slice };
      if (hasW) { const cw = {}; for (const pb of slice) if (weights[pb] != null) cw[pb] = weights[pb]; if (Object.keys(cw).length) chunkDoc.weights = cw; }
      chunkHashes.push(await sha256Canon(chunkDoc));
      await k.db.writeJSON([...rosterPath, "c", String(ci)], chunkDoc);
    }
    const header = { v: ROSTER_V, root, n: pubs.length, totalWeight, chunkSize: ROSTER_CHUNK_SIZE, chunks: chunkHashes, author: k.id.pubHex, ts: Date.now() };
    if (tag) header.tag = tag;
    await k.db.writeJSON(rosterPath, header);
    st(k).rosterCache.set(keyOf(rosterPath) + "|" + root, { pubs, weights, weightMap, levels, root, n: pubs.length, totalWeight, header });
    return { path: rosterPath, root, n: pubs.length, totalWeight, chunks: chunkHashes.length, tag: tag || null };
  }

  async function readRosterJson(k, segs) {
    const viaDb = await k.db.resolveJSON(segs).catch(() => null);
    if (viaDb && typeof viaDb === "object") return viaDb;
    const claims = await k.ledger.at(segs).catch(() => []);
    let best = null;
    for (const c of claims) if (c && c.hash && (!best || c.ts >= best.ts)) best = c;
    return best ? k.blobs.getJSON(best.hash).catch(() => null) : null;
  }

  async function loadVerifiedRoster(k, rosterPath, expectedRoot) {
    const segs = toSegs(rosterPath), wantRoot = lc(expectedRoot), ck = keyOf(segs) + "|" + wantRoot, s = st(k);
    const header = await readRosterJson(k, segs);
    if (!header || header.v !== ROSTER_V || !HASH_RE.test(lc(header.root)) || !Array.isArray(header.chunks)) return null;
    if (wantRoot && lc(header.root) !== wantRoot) return null;
    // Fast-verify chunks against cached or fresh chunks (catches local chunk tampering immediately!)
    const cached = s.rosterCache.get(ck);
    if (cached) {
      let clean = true;
      for (let ci = 0; ci < header.chunks.length; ci++) {
        const ch = await readRosterJson(k, [...segs, "c", String(ci)]);
        if (!ch || (await sha256Canon(ch)) !== header.chunks[ci]) { clean = false; break; }
      }
      if (clean) return cached;
      s.rosterCache.delete(ck);
      return null;
    }
    const pubs = [], weights = {}, weightMap = new Map(); let hasW = false, totalWeight = 0;
    for (let ci = 0; ci < header.chunks.length; ci++) {
      const ch = await readRosterJson(k, [...segs, "c", String(ci)]);
      if (!ch || ch.v !== ROSTER_CHUNK_V || ch.i !== ci || !Array.isArray(ch.pubs)) return null;
      if ((await sha256Canon(ch)) !== header.chunks[ci]) return null;
      for (const pb of ch.pubs) { const lp = lc(pb); if (!PUB_RE.test(lp)) return null; pubs.push(lp); }
      if (ch.weights && typeof ch.weights === "object") {
        hasW = true;
        for (const [pb, w] of Object.entries(ch.weights)) { const lp = lc(pb), n = Math.floor(Number(w)); if (PUB_RE.test(lp) && Number.isSafeInteger(n) && n >= 1) weights[lp] = n; }
      }
    }
    if (pubs.length !== Number(header.n)) return null;
    for (let i = 1; i < pubs.length; i++) if (pubs[i] <= pubs[i - 1]) return null;
    const leaves = new Array(pubs.length);
    for (let i = 0; i < pubs.length; i++) {
      const w = hasW && weights[pubs[i]] != null ? weights[pubs[i]] : 1;
      weightMap.set(pubs[i], w); totalWeight += w;
      leaves[i] = await P().leafHash(pubs[i], w);
    }
    const { root, levels } = await buildMerkleTree(leaves);
    if (root !== lc(header.root)) return null;
    const verified = { pubs, weights, weightMap, levels, root, n: pubs.length, totalWeight, header };
    s.rosterCache.set(ck, verified);
    return verified;
  }

  async function rosterProof(k, p) {
    const o = obj(p), pub = lc(o.pub || "");
    if (!PUB_RE.test(pub)) throw new Error("round.proof requires 64-hex pub");
    let rosterPath = o.roster ? toSegs(o.roster) : null, expectedRoot = o.root ? lc(o.root) : "";
    if (!rosterPath && o.path) {
      const segs = toSegs(o.path), e = st(k).rounds.get(keyOf(segs));
      const d = e ? e.doc : await k.db.resolveJSON(segs).catch(() => null);
      if (d && d.roster) { rosterPath = toSegs(d.roster); expectedRoot = lc(d.rosterRoot || (d.pact && d.pact.roster) || ""); }
      else if (d && d.who && d.who.roster) { rosterPath = toSegs(d.who.roster); expectedRoot = lc(d.who.root || ""); }
      else rosterPath = segs;
    }
    if (!rosterPath) throw new Error("round.proof requires path or roster");
    const v = await loadVerifiedRoster(k, rosterPath, expectedRoot);
    if (!v) return { ok: false, reason: "roster unavailable or invalid" };
    let lo = 0, hi = v.pubs.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >>> 1; if (v.pubs[mid] === pub) { idx = mid; break; } if (v.pubs[mid] < pub) lo = mid + 1; else hi = mid - 1; }
    if (idx < 0) return { ok: false, pub, root: v.root, n: v.n, reason: "not in roster" };
    const weight = v.weightMap.get(pub) || 1;
    return { ok: true, pub, weight, index: idx, leaf: v.levels[0][idx], proof: extractMerkleProof(v.levels, idx), root: v.root, n: v.n };
  }
  async function verifyProofApi(p) {
    const o = obj(p), pub = lc(o.pub || ""), root = lc(o.root || ""), w = o.weight != null ? Number(o.weight) : 1;
    return { ok: await P().merkleOk(root, pub, w, o.proof), pub, root };
  }

  // ---- Recognition (relation tags + default: signed, sit at, or follow place's owner) -------
  function normRecRules(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 64).map((raw) => {
      const r = obj(raw), out = {};
      if (r.id) out.id = str(r.id, 64);
      if (r.tag) out.tag = str(r.tag, 48);
      if (r.about) { try { out.about = toSegs(r.about); } catch {} }
      if (r.pactId && HASH_RE.test(lc(r.pactId))) out.pactId = lc(r.pactId);
      if (r.deny === true) out.deny = true;
      return out;
    }).filter((r) => r.tag || r.pactId);
  }
  async function getRecRules(k) {
    const s = st(k);
    if (s.recognise) return s.recognise;
    const saved = k.local ? await k.local.get(["round", "recognise"]).catch(() => null) : null;
    s.recognise = Array.isArray(saved) ? normRecRules(saved) : [];
    return s.recognise;
  }
  async function saveRecRules(k, rules) {
    const clean = normRecRules(rules);
    st(k).recognise = clean;
    if (k.local) await k.local.set(["round", "recognise"], clean).catch(() => {});
    again(k);
    if (k.trust && typeof k.trust.activityHome === "function" && k.db) {
      await k.db.writeJSON([...k.trust.activityHome(), "recognise"], { v: "eus.recognise/1", rules: clean, ts: Date.now() }).catch(() => {});
    }
    return clean;
  }
  async function isRecognised(k, entry) {
    if (!entry || entry.readOnly || !entry.doc || !entry.doc.pact) return { ok: false, why: "legacy" };
    const me = lc(k.id.pubHex), pact = entry.doc.pact, pactId = entry.doc.pactId, s = st(k);
    const rules = await getRecRules(k);
    // 1. Explicit relation-tag or pactId rules (deny wins over allow).
    let explicitAllow = "";
    for (const r of rules) {
      if (r.pactId && r.pactId === pactId) {
        if (r.deny) return { ok: false, why: "deny:pact" };
        explicitAllow = "rule:pact";
        continue;
      }
      if (r.tag && (!r.about || !r.about.length || checkUnder(entry.at, r.about))) {
        const rawMem = k.trust && typeof k.trust.tagMembers === "function"
          ? await k.trust.tagMembers(r.tag).catch(() => [])
          : ((await k.trust.directory().catch(() => ({ people: [] }))).people || []).filter((p) => (p.tags || []).includes(r.tag)).map((p) => p.pub);
        const members = new Set([...rawMem].map(lc));
        // Only who opened it counts: names on a list are written by the opener and may be borrowed.
        const match = members.has(entry.author);
        if (match) {
          if (r.deny) return { ok: false, why: "deny:" + r.tag };
          if (!explicitAllow) explicitAllow = "tag:" + r.tag;
        }
      }
    }
    if (explicitAllow) return { ok: true, why: explicitAllow };
    // 2. Until I say otherwise: what I signed myself, and what somebody decides about their own place. Being put on
    //    a list, or knowing who opened it, is not my word.
    if (entry.author === me) return { ok: true, why: "signed" };
    for (const m of s.linesByCase.values()) for (const l of m.values()) if (l.body.pact === pactId && l.by === me) return { ok: true, why: "signed" };
    const owner = k.trust && k.trust.pathAuthor ? lc(k.trust.pathAuthor(entry.at) || "") : "";
    if (owner && owner === entry.author) return { ok: true, why: "owner" };
    return { ok: false, why: "unrecognised" };
  }

  // ---- Pact tallying (100% via LT.Pact.decide!) ---------------------------------------------
  async function collectLinesFor(s, pact, what, by, seenPacts) {
    const visited = seenPacts || new Set(), c = await P().open(await sha256Canon(pact), what, by || undefined);
    const out = new Map(), laneKeys = new Set();
    const cm = s.linesByCase.get(c.id);
    if (cm) for (const [h, l] of cm) { out.set(h, l); laneKeys.add(l.by + l.lane); }
    if (Array.isArray(pact.who)) {
      for (const w of pact.who) {
        const subId = pair(w)[0], sub = s.pacts.get(subId);
        if (sub && !visited.has(subId)) {
          visited.add(subId);
          for (const l of await collectLinesFor(s, sub, what, by, visited)) { out.set(await P().nameOf(l), l); laneKeys.add(l.by + l.lane); }
        }
      }
    }
    // Include all other lines seen on each participating hand's lane so pact.js `when(l)` catches backdating!
    for (const lk of laneKeys) {
      const lm = s.linesByLane.get(lk);
      if (lm) for (const [h, l] of lm) out.set(h, l);
    }
    return [...out.values()];
  }

  async function buildOnceProof(pairLines) {
    const Rule = L().Rule;
    if (!Rule || !Array.isArray(pairLines) || pairLines.length < 2) return null;
    const chk = Rule.evalCheck(Rule.SHIPPED_RULE, 0, pairLines);
    if (!chk || !chk.violated) return null;
    return Rule.buildProof({ rulePath: Rule.SHIPPED_PATH, ruleBody: Rule.SHIPPED_RULE, check: 0, lines: pairLines }).catch(() => null);
  }

  async function computePactTally(k, s, entry) {
    const doc = entry.doc, pact = doc.pact, pactId = doc.pactId, agenda = agendaOf(s, entry);
    // Load verified Merkle roster once if present locally (if present AND tampered -> of=0; if absent -> inline Merkle proofs still work!)
    let verifiedRoster = null, rosterTampered = false;
    if (pact.roster && doc.roster) {
      const hdr = await readRosterJson(k, toSegs(doc.roster));
      if (hdr) {
        verifiedRoster = await loadVerifiedRoster(k, doc.roster, pact.roster);
        if (!verifiedRoster) rosterTampered = true;
      }
    }
    const ofTotal = rosterTampered ? 0 : P().total(pact);
    const get = async (id, pub) => {
      if (typeof id === "string" && id.startsWith("roster:")) {
        if (rosterTampered) return 0;
        if (verifiedRoster && verifiedRoster.root === id.slice(7)) return verifiedRoster.weightMap.get(pub) || 0;
        return 0;
      }
      return s.pacts.get(id) || null;
    };
    get.k = k;

    const participated = new Set(), itemResults = [], seatMap = new Map();
    for (const seat of (doc.seats || [])) seatMap.set(seat.pactId || seat.id, { seat, status: "missing", outcome: null, proof: null, splits: [] });

    for (const mPath of agenda) {
      const c = await P().open(pactId, mPath, doc.closes || undefined);
      const lines = await collectLinesFor(s, pact, mPath, doc.closes || undefined);
      const res = rosterTampered
        ? { out: null, votes: {}, from: {}, need: pact.n, open: [], splits: [] }
        : await P().decide(pactId, pact, c, lines, get);
      const got = Object.values(res.votes).reduce((a, b) => a + b, 0);
      const quorumMet = !doc.minN || got >= doc.minN;
      const isEach = doc.rule && doc.rule.pass === "each";
      const passed = isEach ? (got > 0 ? "each" : null) : (quorumMet ? res.out : null);
      const fromFlat = [];
      for (const [act, list] of Object.entries(res.from || {})) for (const pk of list) { participated.add(pk); fromFlat.push([pk, act]); }
      const dissent = [];
      if (passed && passed !== "each") {
        const cm = s.linesByCase.get(c.id);
        for (const [pk, act] of fromFlat) {
          if (act === passed) continue;
          let note = "";
          if (cm) for (const l of cm.values()) if (l.by === pk && l.body.out === act && l.body.note) note = String(l.body.note);
          dissent.push({ pub: pk, act, note });
        }
      }
      const answersHash = await sha256Canon({ out: passed, votes: res.votes, from: fromFlat.sort() });
      const missing = Math.max(0, ofTotal - got);
      const need = passed ? 0 : Math.max(res.need || 0, doc.minN ? Math.max(0, doc.minN - got) : 0);
      itemResults.push({
        path: mPath, caseId: c.id, caseObj: c, lines,
        tally: { for: res.votes, got, of: ofTotal, missing, threshold: pact.n, need, quorumMet, passed, answersHash, open: res.open, splits: res.splits },
        dissent,
      });

      // Seat status directly from LT.Pact.decide on each seated child pact!
      for (const seat of (doc.seats || [])) {
        const sub = seat.pactId ? s.pacts.get(seat.pactId) : null;
        if (!sub) continue;
        const sc = await P().open(seat.pactId, mPath, doc.closes || undefined);
        const sLines = await collectLinesFor(s, sub, mPath, doc.closes || undefined);
        const sr = await P().decide(seat.pactId, sub, sc, sLines, get);
        const cur = seatMap.get(seat.pactId);
        if (sr.splits.length) {
          cur.status = "contradicting"; cur.outcome = null; cur.splits = sr.splits;
          cur.proof = await buildOnceProof(sr.splits[0]);
        } else if (sr.out && cur.status !== "contradicting") {
          cur.status = "counted"; cur.outcome = sr.out;
        }
      }
    }

    // Build `who` display array cleanly (for large rosters, list participating voters + capped sample)
    const who = [];
    if (Array.isArray(pact.who)) {
      for (const w of pact.who) {
        const pk = pair(w)[0];
        const info = pk === k.id.pubHex ? { traceid: k.id.traceid } : await k.trust.peerInfo(pk).catch(() => ({}));
        who.push({ pub: pk, name: info.traceid || pk.slice(0, 8), role: pk === doc.chair ? "chair" : (s.pacts.has(pk) ? "realm" : ""), here: participated.has(pk) });
      }
    } else if (verifiedRoster) {
      for (const pk of participated) {
        const info = pk === k.id.pubHex ? { traceid: k.id.traceid } : await k.trust.peerInfo(pk).catch(() => ({}));
        who.push({ pub: pk, name: info.traceid || pk.slice(0, 8), role: pk === doc.chair ? "chair" : "", here: true });
      }
    }

    const kids = (doc.seats || []).map((seat) => {
      const sr = seatMap.get(seat.pactId || seat.id) || { status: "missing", outcome: null, proof: null };
      const childEntry = seat.round ? s.rounds.get(keyOf(toSegs(seat.round))) : [...s.rounds.values()].find((r) => r.doc.pactId === seat.pactId);
      const subPact = seat.pactId ? s.pacts.get(seat.pactId) : null;
      return {
        seat: seat.id,
        path: childEntry ? childEntry.path.slice() : seat.at.slice(),
        at: seat.at.slice(),
        atLabel: seat.at[seat.at.length - 1] || seat.id,
        title: childEntry ? childEntry.doc.title : seat.id,
        state: childEntry ? roundState(childEntry.doc, s.results.has(keyOf(childEntry.path)), s.liveRoom.get(keyOf(childEntry.path)), Date.now()) : "soon",
        status: sr.status, // counted | contradicting | missing
        reason: sr.status === "contradicting" ? "equivocation proven by signatures" : sr.status === "counted" ? "decided by pact" : "not yet decided",
        of: subPact ? P().total(subPact) : (seat.roll ? seat.roll.length : 0),
        items: agenda.length,
        done: sr.status === "counted" ? 1 : 0,
        result: sr.status === "counted" ? sr.outcome : sr.status,
        proof: sr.proof || null,
      };
    });

    return { itemResults, who, here: participated.size, of: ofTotal, kids };
  }

  // ---- Carrying out: a recognised promise does what it says -----------------------------------
  const DONE = "pact-done", TURN_MS = 1500, WAIT_MS = 60000, SAME_MS = 3000;
  const mine = (k) => (k.trust && typeof k.trust.activityHome === "function" && k.db ? [...k.trust.activityHome(), DONE] : null);
  const devOf = (k) => k._deviceId || (L().Activity && L().Activity.deviceId ? L().Activity.deviceId(k) : "d0");
  const others = (k) => { const live = k.port && k.port.live; return live && live._authedPeers ? live._authedPeers().some((p) => p && p.pub === k.id.pubHex) : false; };
  /** A receipt, or another of my devices taking its turn, arrived. */
  async function learnDone(k, path, rec) {
    const home = mine(k), segs = String(path).split("\n"); if (!home || !rec || !rec.hash || segs.length < home.length + 1 || keyOf(segs.slice(0, home.length)) !== keyOf(home)) return;
    const s = st(k), rid = segs[home.length], dev = segs[home.length + 1]; let doc = null;
    for (let i = 0; i < 4 && !doc; i++) { doc = await k.blobs.getJSON(rec.hash).catch(() => null); if (!doc) await new Promise((r) => setTimeout(r, 400 * 2 ** i)); }
    if (!doc) return;
    if (dev) { const m = s.turns.get(rid) || new Map(); m.set(dev, Number(doc.ts) || 0); s.turns.set(rid, m); } else { s.done.set(rid, doc); if (k.local) k.local.set(["round", "done", rid], doc).catch(() => {}); }
  }
  /** One of my devices does it: whoever is here says so, the first by name goes, the rest wait for its receipt. */
  async function myTurn(k, rid, does) {
    const s = st(k), home = mine(k); if (does.by === "device" || !home || !others(k)) return true;
    const me = devOf(k); await k.db.writeJSON([...home, rid, me], { ts: Date.now() }).catch(() => {});
    await new Promise((r) => setTimeout(r, TURN_MS)); if (s.done.has(rid)) return false;
    const now = Date.now(), here = [...(s.turns.get(rid) || new Map())].filter(([, t]) => now - t < WAIT_MS).map(([d]) => d);
    return !here.some((d) => d < me);
  }
  /** Another device of mine exists and cannot be heard: it may have done this already. */
  const WEIGHTY = /^(bond|outer|wallet|key|lock|chain)\./;
  async function unsure(k, does) {
    if (does.by === "device" || !WEIGHTY.test(does.op) || !k._svc.has("mine")) return false;
    const l = await k.call("mine.devices").catch(() => []); return (l || []).some((d) => d && !d.here && !d.online && d.kind !== "thing");
  }
  async function deed(k, entry, ir, does, mat, rid, o) {
    const s = st(k); if (s.done.has(rid) || s.running.has(rid)) return null;
    s.running.add(rid);
    try {
      if (!L().Matter || typeof L().Matter.execDoes !== "function") return null;
      if (!(await myTurn(k, rid, does))) { const t = setTimeout(() => { if (!s.done.has(rid)) deed(k, entry, ir, does, mat, rid, o).catch(() => {}); }, WAIT_MS); if (t && t.unref) t.unref(); return null; }
      // Whoever signed this very answer has seen what it does and is not asked twice.
      const x = Object.assign({ once: rid, sure: !!(mat.mine && mat.mine.act === ir.tally.passed) }, o); if (await unsure(k, does)) { x.sure = false; x.apart = true; }
      await L().Matter.execDoes(k, does, mat, x);
      const rec = { caseId: ir.caseId, pactId: entry.doc.pactId, roundPath: entry.path.slice(), matterPath: ir.path.slice(), out: ir.tally.passed, op: does.op, dev: devOf(k), basis: ir.lines.slice(), ts: Date.now() };
      s.done.set(rid, rec);
      if (k.local) await k.local.set(["round", "done", rid], rec).catch(() => {});
      const home = mine(k); if (home && does.by !== "device") await k.db.writeJSON([...home, rid], rec).catch(() => {});
      emitRound(k, { t: "done", path: entry.path, at: entry.at, caseId: ir.caseId, out: ir.tally.passed });
      return rec;
    } catch { return null; // declined or failed: no receipt, so it may be done later
    } finally { s.running.delete(rid); }
  }
  /** "each": armed once, then every event of that name is one deed with a receipt of its own. */
  async function arm(k, entry, ir, does, mat) {
    const s = st(k); if (s.armed.has(ir.caseId)) return;
    s.armed.set(ir.caseId, null);
    const said = k.local ? await k.local.get(["round", "armed", ir.caseId]).catch(() => null) : null;
    if (!said && !(mat.mine && mat.mine.act === ir.tally.passed)) { try { await L().Matter.confirmDoes(k, does, mat); } catch { s.armed.delete(ir.caseId); return; } if (k.local) await k.local.set(["round", "armed", ir.caseId], 1).catch(() => {}); }
    s.armed.set(ir.caseId, { entry, ir, does, mat });
    const hear = L().Matter.hearing, name = hear(does.on).ev; if (s.heard.has(name) || !k.on) return; s.heard.add(name);
    k.on(name, async (ev) => {
      // An event with a name of its own is one deed for ever. One without is the same only while it is still sounding: the
      // doorbell rings tomorrow too.
      const at = Date.now(), own = ev && ev.id, h = String(own || (await sha256Canon(ev == null ? "" : ev))).replace(/[^\w.-]/g, "_").slice(0, own ? 64 : 48), n = Math.floor(at / SAME_MS), id = own ? h : h + "-" + n;
      for (const [cid, a] of s.armed) {
        if (!a) continue; const w = hear(a.does.on); if (w.ev !== name || !w.ok(ev) || !(await isRecognised(k, a.entry)).ok) continue;
        if (!own) { const p = cid + "." + h + "-" + (n - 1), d = s.done.get(p); if (s.running.has(p) || (d && at - d.ts < SAME_MS)) continue; }
        deed(k, a.entry, a.ir, a.does, a.mat, cid + "." + id, { ev, sure: true }).catch(() => {});
      }
    });
  }
  async function maybeCarryOutRound(k, entry, onlyCaseId) {
    if (!entry || entry.readOnly || !k._svc || !k._svc.has("matter")) return [];
    const s = st(k), src = "round:" + keyOf(entry.path), T = k.trust, rec = await isRecognised(k, entry);
    if (!rec.ok) { if (T && T.keep) T.keep(src, null); for (const [cid, a] of s.armed) if (a && a.entry === entry) s.armed.delete(cid); return []; }
    const { itemResults } = await computePactTally(k, s, entry), ran = [];
    for (const ir of itemResults) {
      if (onlyCaseId && ir.caseId !== onlyCaseId) continue;
      if (!ir.tally.passed || ir.tally.passed === "each") continue;
      const mat = await k.call("matter.get", { path: ir.path }).catch(() => null);
      const actDef = mat && Array.isArray(mat.acts) ? mat.acts.find((a) => a.id === ir.tally.passed) : null, does = actDef && actDef.does;
      if (!does) continue;
      if (does.how === "keep") { const p = does.params || {}; if (T && T.keep) T.keep(src, { path: toSegs(p.path), hash: String(p.hash || ""), meta: p.meta || "", pact: entry.doc.pactId, ts: Number(mat.ts) || entry.doc.ts || 0 }); }
      else if (does.how === "each") await arm(k, entry, ir, does, mat);
      else { const r = await deed(k, entry, ir, does, mat, ir.caseId); if (r) ran.push(r); }
    }
    return ran;
  }

  async function programAcceptance(k, at, by, cache) {
    const Layer = L() && L().Layer;
    if (!Layer || typeof Layer.checkProgram !== "function") return null;
    const ck = keyOf(at) + "|" + (Array.isArray(by) ? keyOf(by) : String(by || ""));
    if (cache && cache.has(ck)) return cache.get(ck);
    const chk = await Layer.checkProgram(k, { at, program: by, can: "speak" }).catch(() => null);
    const res = (!chk || !chk.hasRegister || chk.accepted)
      ? null
      : { unaccepted: true, program: Array.isArray(by) ? by.slice() : toSegs(by), programReason: chk.reason || "not registered" };
    if (cache) cache.set(ck, res);
    return res;
  }

  // ---- service API --------------------------------------------------------------------------
  async function listRounds(k, p) {
    const s = st(k), o = obj(p), refStr = o.ref != null ? String(o.ref) : "", Layer = L() && L().Layer;
    const roundPred = refStr.includes("~") && Layer && typeof Layer.matchRound === "function" ? await Layer.matchRound(k, refStr) : null;
    const at = o.at ? toSegs(o.at) : (refStr && !roundPred ? (Layer ? Layer.parse(refStr).path : toSegs(refStr)) : []);
    const wantState = o.state ? String(o.state) : "", now = Date.now(), progCache = new Map(), out = [];
    for (const entry of s.rounds.values()) {
      if (!roundPred && at.length && !checkUnder(entry.at, at)) continue;
      const rk = keyOf(entry.path), state = roundState(entry.doc, s.results.has(rk), s.liveRoom.get(rk), now);
      if (wantState && state !== wantState) continue;
      if (roundPred && !roundPred({ at: entry.at, opens: entry.doc.opens || 0, closes: entry.doc.closes || 0, state })) continue;

      let sum = s.summaryCache.get(rk);
      if (!sum) {
        if (entry.readOnly) {
          const ag = entry.doc.agenda || [];
          sum = { items: ag.length, done: 0, here: 0, of: (entry.doc.who && (entry.doc.who.n || (entry.doc.who.pubs && entry.doc.who.pubs.length))) || 0, kids: (entry.doc.seats || []).length };
        } else {
          const ag = agendaOf(s, entry);
          // O(1) fast path when zero pact lines exist yet on this round!
          const hasSeats = (entry.doc.seats || []).length > 0;
          if (!hasSeats && !s.linesByCase.size) {
            sum = { items: ag.length, done: 0, here: 0, lead: 0, of: P().total(entry.doc.pact), kids: 0 };
          } else {
            const t = await computePactTally(k, s, entry);
            sum = { items: t.itemResults.length, done: t.itemResults.filter((x) => x.tally.passed !== null).length, here: t.here, lead: t.itemResults.length ? Math.min(...t.itemResults.map((x) => Math.max(0, ...Object.values(x.tally.for || {})))) : 0, of: t.of, kids: t.kids.length };
          }
        }
        s.summaryCache.set(rk, sum);
      }
      const progFlag = entry.doc.by ? await programAcceptance(k, entry.at, entry.doc.by, progCache) : null;
      out.push(Object.assign({
        path: entry.path.slice(), title: entry.doc.title, at: entry.at.slice(),
        atLabel: entry.at.length ? entry.at[entry.at.length - 1] : "All", state,
        opens: entry.doc.opens || 0, closes: entry.doc.closes || 0,
        items: sum.items, done: sum.done, here: sum.here, of: sum.of, n: entry.doc.pact ? entry.doc.pact.n : 0, lead: sum.lead || 0,
        up: entry.doc.up || null, kids: sum.kids,
        ...(entry.doc.roster ? { roster: entry.doc.roster, rosterRoot: entry.doc.rosterRoot || (entry.doc.pact && entry.doc.pact.roster) } : {}),
        ...(entry.readOnly ? { readOnly: true } : {}),
      }, progFlag || {}));
    }
    out.sort((a, b) => (b.opens || 0) - (a.opens || 0) || keyOf(a.path).localeCompare(keyOf(b.path)));
    return out;
  }

  async function getRound(k, p) {
    const s = st(k), segs = toSegs(obj(p).path || p), rk = keyOf(segs);
    let entry = s.rounds.get(rk);
    if (!entry) {
      const claims = await k.ledger.at(segs).catch(() => []);
      for (const c of claims) if (c.hash) await ingestRoundClaim(k, rk, c.pub, c);
      entry = s.rounds.get(rk);
    }
    if (!entry) return null;
    // Also ingest any result / line / add / live claims stored under this round path
    await k.ledger.each(segs, async (c) => { if (c.hash && c.path !== rk) await ingestRoundClaim(k, c.path, c.pub, c); });

    const resRec = s.results.get(rk), liveRoom = s.liveRoom.get(rk) || entry.doc.live || null;
    const curState = roundState(entry.doc, !!resRec, liveRoom, Date.now());
    const progFlag = entry.doc.by ? await programAcceptance(k, entry.at, entry.doc.by) : null;

    if (entry.readOnly) {
      return Object.assign({
        path: entry.path.slice(), id: entry.id, title: entry.doc.title, at: entry.at.slice(),
        atLabel: entry.at.length ? entry.at[entry.at.length - 1] : "All", state: curState, readOnly: true,
        opens: entry.doc.opens || 0, closes: entry.doc.closes || 0, live: liveRoom, rule: normRule(entry.doc.rule),
        seats: entry.doc.seats || [], seatsHash: entry.doc.seatsHash || "", up: null, chair: entry.doc.chair || entry.author,
        items: (entry.doc.agenda || []).length, done: 0, agenda: [], who: [], here: 0,
        of: (entry.doc.who && (entry.doc.who.n || (entry.doc.who.pubs && entry.doc.who.pubs.length))) || 0,
        result: resRec ? resRec.doc : null, kids: [], kidsN: 0, said: [], discussion: [], talk: entry.doc.talk || null, mayClose: false,
      }, progFlag || {});
    }

    const { itemResults, who, here, of, kids } = await computePactTally(k, s, entry);
    const agenda = []; let done = 0;
    for (const ir of itemResults) {
      if (ir.tally.passed !== null) done++;
      const mat = k._svc && k._svc.has("matter") ? await k.call("matter.get", { path: ir.path }).catch(() => null) : null;
      const base = mat || { id: ir.path[ir.path.length - 1], path: ir.path, at: ir.path.slice(0, -2), kind: "", app: { name: "round", path: entry.at }, text: "", facts: [], acts: [] };
      const doneRec = s.done.get(ir.caseId) || null;
      agenda.push(Object.assign({}, base, { caseId: ir.caseId, tally: ir.tally, dissent: ir.dissent, carriedOut: doneRec }));
    }

    const talkPath = entry.doc.talk ? toSegs(entry.doc.talk) : null, subject = topicSubjectFor(entry.path), items = [], seenPost = new Set();
    if (k._svc && k._svc.has("topic")) {
      for (const tp of (talkPath && talkPath.length >= 3 ? [talkPath, ["topic", subject]] : [["topic", subject]])) {
        const disc = await k.call("topic.list", { path: tp, scope: "all", sort: "new", limit: 30 }).catch(() => ({ items: [] }));
        for (const c of disc.items || []) { const pk = keyOf(c.path || []); if (!seenPost.has(pk)) { seenPost.add(pk); items.push(c); } }
      }
      items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    }
    const said = items.map((c) => ({ pub: c.author ? c.author.pub : "", name: (c.author && (c.author.tid || String(c.author.pub || "").slice(0, 8))) || "?", text: c.text || "", ts: c.ts || 0 }));
    let upObj = null;
    if (entry.doc.up && Array.isArray(entry.doc.up) && entry.doc.up.length) {
      const upSegs = toSegs(entry.doc.up), upEntry = s.rounds.get(keyOf(upSegs));
      upObj = upEntry
        ? { path: upEntry.at.slice(), round: upEntry.path.slice(), label: upEntry.at[upEntry.at.length - 1] || "Up", title: upEntry.doc.title }
        : { path: upSegs, round: null, label: upSegs[upSegs.length - 1] || "Up", title: "/" + upSegs.join("/") };
    }
    const rec = await isRecognised(k, entry);
    return Object.assign({
      path: entry.path.slice(), id: entry.id, pactId: entry.doc.pactId, pact: entry.doc.pact,
      title: entry.doc.title, at: entry.at.slice(), atLabel: entry.at.length ? entry.at[entry.at.length - 1] : "All",
      state: curState, opens: entry.doc.opens || 0, closes: entry.doc.closes || 0, live: liveRoom,
      rule: normRule(entry.doc.rule), seats: entry.doc.seats || [], seatsHash: entry.doc.seatsHash || "",
      up: upObj, chair: entry.doc.chair || entry.author, items: agenda.length, done, agenda, who, here, of,
      result: resRec ? resRec.doc : null, kids, kidsN: kids.length, said, discussion: items, talk: talkPath,
      mayClose: curState !== "done", recognised: rec.ok, recognitionWhy: rec.why,
      ...(entry.doc.roster ? { roster: entry.doc.roster, rosterRoot: entry.doc.rosterRoot || entry.doc.pact.roster } : {}),
    }, progFlag || {});
  }

  async function openRound(k, p) {
    const s = st(k), o = obj(p), at = toSegs(o.at);
    if (!at.length) throw new Error("round.open requires at path");
    const title = langText(o.title, 200);
    if (!title) throw new Error("round.open requires title");
    let agenda = Array.isArray(o.agenda) ? o.agenda.map(toSegs).filter((x) => x.length >= 3) : [];
    if (!agenda.length && o.pile && k._svc && k._svc.has("matter")) {
      const listed = await k.call("matter.list", { pile: o.pile, limit: 50 }).catch(() => ({ items: [] }));
      agenda = (listed.items || []).map((m) => m.path).filter((x) => Array.isArray(x) && x.length >= 3);
    }
    const rule = normRule(o.rule), who = normWho(o.who);
    const opens = o.opens != null && Number.isFinite(Number(o.opens)) ? Math.floor(Number(o.opens)) : Date.now();
    const closes = o.closes != null && Number.isFinite(Number(o.closes)) ? Math.floor(Number(o.closes)) : 0;
    const up = o.up ? toSegs(o.up) : null;

    // ALWAYS fix the electorate into a pact at opening (percentages become fixed integer `n`).
    let pactRec, seats = [], seatsHash = "", roster = null, rosterRoot = "", totalW = 0;
    if (rule.by === "realm" && Array.isArray(o.seats) && o.seats.length) {
      const seen = new Set();
      for (const raw of o.seats) {
        const so = obj(raw), sat = toSegs(so.at), sid = str(so.id, 64) || sat[sat.length - 1];
        if (!sat.length || !ID_RE.test(sid) || seen.has(keyOf(sat))) throw new Error("invalid or duplicate seat");
        seen.add(keyOf(sat));
        const seat = { id: sid, at: sat };
        if (so.round) seat.round = toSegs(so.round);
        if (so.chair && PUB_RE.test(lc(so.chair))) seat.chair = lc(so.chair);
        if (so.pactId && HASH_RE.test(lc(so.pactId))) {
          seat.pactId = lc(so.pactId);
          if (so.pact) seat.pact = so.pact;
        } else if (seat.round) {
          let ce = s.rounds.get(keyOf(seat.round));
          if (!ce) {
            const cls = await k.ledger.at(seat.round).catch(() => []);
            for (const c of cls) if (c.hash) await ingestRoundClaim(k, keyOf(seat.round), c.pub, c);
            ce = s.rounds.get(keyOf(seat.round));
          }
          if (ce && ce.doc && ce.doc.pactId) {
            seat.pactId = ce.doc.pactId; seat.pact = ce.doc.pact;
          } else {
            const whoSeat = seat.chair ? [seat.chair] : [k.id.pubHex];
            const sub = await P().make({ about: sat, who: whoSeat, n: 1 });
            seat.pactId = sub.id; seat.pact = sub.pact;
          }
        } else if (Array.isArray(so.roll) && so.roll.length) {
          const roll = [...new Set(so.roll.map(lc).filter((x) => PUB_RE.test(x)))].sort();
          const sub = await P().make({ about: sat, who: roll, n: thresholdFor({ pass: "half" }, roll.length) });
          seat.roll = roll; seat.pactId = sub.id; seat.pact = sub.pact;
        } else {
          const whoSeat = seat.chair ? [seat.chair] : [k.id.pubHex];
          const sub = await P().make({ about: sat, who: whoSeat, n: 1 });
          seat.pactId = sub.id; seat.pact = sub.pact;
        }
        registerPact(s, seat.pactId, seat.pact);
        seats.push(seat);
      }
      seats.sort((a, b) => keyOf(a.at).localeCompare(keyOf(b.at)));
      seatsHash = await sha256Canon(seats);
      const seatPactIds = [...new Set(seats.map((x) => x.pactId))];
      totalW = seatPactIds.length;
      pactRec = await P().make({ about: at, who: seatPactIds, n: thresholdFor(rule, totalW) });
    } else if (who.roster && who.root) {
      const vr = await loadVerifiedRoster(k, who.roster, who.root);
      totalW = (vr && vr.totalWeight) || who.n || 1;
      roster = who.roster; rosterRoot = who.root;
      pactRec = await P().make({ about: at, roster: who.root, of: totalW, n: thresholdFor(rule, totalW) });
    } else {
      let pubs = [];
      if (who.pubs && who.pubs.length) pubs = who.pubs;
      else if (who.role) {
        const rm = k._svc && k._svc.has("key") ? await k.call("key.roles").catch(() => ({})) : {};
        const set = new Set();
        for (const [pb, rs] of Object.entries(rm || {})) if (Array.isArray(rs) && rs.includes(who.role)) set.add(lc(pb));
        set.add(k.id.pubHex); pubs = [...set].sort();
      } else if (who.tag) {
        const set = new Set([k.id.pubHex]);
        const list = k.trust && typeof k.trust.tagMembers === "function"
          ? await k.trust.tagMembers(who.tag).catch(() => [])
          : ((await k.trust.directory().catch(() => ({ people: [] }))).people || []).filter((r) => (r.tags || []).includes(who.tag)).map((r) => r.pub);
        for (const pb of list) if (PUB_RE.test(lc(pb))) set.add(lc(pb));
        pubs = [...set].sort();
      } else {
        // Nobody named: it is mine alone. Who I know is never written out for others to read.
        pubs = [k.id.pubHex];
      }
      if (who.snapshot || pubs.length > ROSTER_CHUNK_SIZE) {
        const snap = await createRoster(k, { at, pubs, weights: who.weights, tag: who.tag });
        roster = snap.path; rosterRoot = snap.root; totalW = snap.totalWeight;
        pactRec = await P().make({ about: at, roster: snap.root, of: totalW, n: thresholdFor(rule, totalW) });
      } else {
        const useW = rule.by.startsWith("weight:") && who.weights;
        const whoList = pubs.map((pb) => (useW && who.weights[pb] > 1 ? [pb, who.weights[pb]] : pb));
        totalW = whoList.reduce((a, w) => a + pair(w)[1], 0);
        pactRec = await P().make({ about: at, who: whoList, n: thresholdFor(rule, totalW) });
      }
    }

    const salt = o.id ? str(o.id, 64) : (String(U().tick()) + "-" + k.id.pubHex.slice(0, 8) + "-" + Math.random().toString(36).slice(2, 6));
    const id = await sha256Canon(roundCoreOf({ pact: pactRec.pact, title, agenda, rule, seatsHash, chair: k.id.pubHex, opens, closes, up, salt }));
    const path = [...at, ROUND, id];
    let talk = null;
    if (k._svc && k._svc.has("topic")) {
      const label = plainTitle(title) || id;
      const rootPost = await k.call("topic.post", { kind: "note", about: at, subject: label.slice(0, 80), text: label }).catch(() => null);
      if (rootPost && Array.isArray(rootPost.path)) talk = rootPost.path.slice();
    }
    const minN = minQuorumFor(rule, totalW);
    const by = Array.isArray(o._by) && o._by.length ? toSegs(o._by) : null;
    const doc = {
      v: ROUND_V2, pactId: pactRec.id, pact: pactRec.pact, title, agenda, rule, seats, seatsHash,
      opens, closes, live: o.live ? str(o.live, 80) : null, up, talk, salt, chair: k.id.pubHex,
      ...(roster ? { roster, rosterRoot } : {}), ...(minN ? { minN } : {}), ...(by ? { by } : {}), ts: Date.now(),
    };
    await k.db.writeJSON(path, doc);
    const rk = keyOf(path);
    s.rounds.set(rk, { path, at, id, doc, author: k.id.pubHex, readOnly: false });
    registerPact(s, pactRec.id, pactRec.pact, rk);
    emitRound(k, { t: "open", path, at });
    return { id, path, at, pactId: pactRec.id, pact: pactRec.pact, seats, seatsHash, talk, ...(roster ? { roster, rosterRoot, n: totalW } : {}) };
  }

  /** Sign and publish a `pact` answer line on a round case through bond.js's signer queue. */
  async function answerRound(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path), rk = keyOf(segs), entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (entry.readOnly) throw new Error("legacy round is read-only");
    const ag = agendaOf(s, entry), mPath = o.matter ? toSegs(o.matter) : ag[0];
    if (!mPath) throw new Error("round.answer requires matter");
    const act = str(o.act || o.out, 200);
    if (!act) throw new Error("round.answer requires act");
    const c = await P().open(entry.doc.pactId, mPath, entry.doc.closes || undefined);
    const cm = s.linesByCase.get(c.id), was = [];
    if (cm) for (const [h, l] of cm) if (l.by === k.id.pubHex) was.push(h);
    let proofField = null;
    if (entry.doc.pact.roster && entry.doc.roster) {
      const pr = await rosterProof(k, { path: segs, pub: k.id.pubHex }).catch(() => null);
      if (pr && pr.ok) proofField = { proof: pr.proof, w: pr.weight };
    }
    const body = {
      pact: entry.doc.pactId, of: c.id, out: act, was: was.slice(0, 256),
      ts: o.ts != null && Number.isFinite(Number(o.ts)) ? Math.floor(Number(o.ts)) : Date.now(),
      ...(o.note ? { note: str(o.note, 500) } : {}),
      ...(proofField || {}),
    };
    const line = await signPactLine(k, body, async (ln) => {
      const lh = await P().nameOf(ln);
      await k.db.writeJSON([...entry.path, LINE, c.id, lh], ln);
      let m = s.linesByCase.get(c.id); if (!m) { m = new Map(); s.linesByCase.set(c.id, m); }
      m.set(lh, ln);
      const lk = ln.by + ln.lane;
      let lm = s.linesByLane.get(lk); if (!lm) { lm = new Map(); s.linesByLane.set(lk, lm); }
      lm.set(lh, ln);
      invalidateByPact(s, entry.doc.pactId);
      s.summaryCache.delete(rk);
    });
    emitRound(k, { t: "vote", path: entry.path, at: entry.at });
    await maybeCarryOutRound(k, entry, c.id);
    return { ok: true, caseId: c.id, lineHash: await P().nameOf(line), line };
  }

  /** Hook called by core/matter.js when a user answers a matter: signs pact lines on every matching round. */
  async function onMatterAnswer(k, mPath, ansDoc) {
    const s = st(k); if (!s.loaded) await loadAll(k);
    const mk = keyOf(toSegs(mPath));
    for (const entry of s.rounds.values()) {
      if (entry.readOnly) continue;
      if (!agendaOf(s, entry).some((x) => keyOf(x) === mk)) continue;
      await answerRound(k, { path: entry.path, matter: mPath, act: ansDoc.act, note: ansDoc.note, ts: ansDoc.ts }).catch(() => {});
    }
  }

  async function addAgenda(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path), rk = keyOf(segs), entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (entry.readOnly) throw new Error("legacy round is read-only");
    const toAdd = Array.isArray(o.matters) ? o.matters.map(toSegs) : (o.matter ? [toSegs(o.matter)] : []);
    if (!toAdd.length) throw new Error("round.add requires matter path");
    for (const m of toAdd) {
      const mh = await sha256Canon(m);
      await k.db.writeJSON([...segs, ADD, mh], { v: "eus.round.add/1", matter: m, ts: Date.now() });
      let ex = s.extraAgenda.get(rk); if (!ex) { ex = new Map(); s.extraAgenda.set(rk, ex); }
      ex.set(keyOf(m), m);
    }
    s.summaryCache.delete(rk);
    emitRound(k, { t: "add", path: segs, at: entry.at });
    return { path: segs, agenda: agendaOf(s, entry) };
  }

  async function say(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path), text = str(o.text, 4000);
    if (!text) throw new Error("say requires text");
    if (!k._svc || !k._svc.has("topic")) throw new Error("topic service unavailable");
    const entry = s.rounds.get(keyOf(segs)), at = entry ? entry.at : segs.slice(0, -2);
    const talkPath = entry && entry.doc && entry.doc.talk ? toSegs(entry.doc.talk) : null;
    const res = o.parent
      ? await k.call("topic.post", { kind: "note", parent: toSegs(o.parent), text })
      : (talkPath && talkPath.length >= 3
        ? await k.call("topic.post", { kind: "note", parent: talkPath, text })
        : await k.call("topic.post", { kind: "note", subject: topicSubjectFor(segs), text }));
    emitRound(k, { t: "say", path: segs, at });
    return res;
  }

  /** Closing writes a signed summary for people to read; it decides nothing (LT.Pact.decide decides). */
  async function closeRound(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path || p), rk = keyOf(segs), entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    if (entry.readOnly) throw new Error("legacy round is read-only");
    const closedAt = Date.now(), { itemResults, here, of } = await computePactTally(k, s, entry);
    const items = itemResults.map((ir) => ({
      path: ir.path, caseId: ir.caseId, outcome: ir.tally.passed, for: ir.tally.for,
      got: ir.tally.got, of: ir.tally.of, missing: ir.tally.missing, need: ir.tally.need,
      dissent: ir.dissent, answersHash: ir.tally.answersHash,
    }));
    const resultDigest = await sha256Canon({ round: entry.path, items });
    const resultDoc = {
      v: RESULT_V, round: entry.path.slice(), pactId: entry.doc.pactId, at: entry.at.slice(),
      title: entry.doc.title, rule: normRule(entry.doc.rule), by: k.id.pubHex, chair: entry.doc.chair || entry.author,
      closedAt, here, of, items, resultDigest, next: str(o.next || "", 300),
    };
    const claim = await k.db.writeJSON([...entry.path, RESULT], resultDoc);
    s.results.set(rk, { doc: resultDoc, pub: k.id.pubHex, ts: closedAt, hash: claim.hash });
    s.summaryCache.delete(rk);
    emitRound(k, { t: "close", path: entry.path, at: entry.at });
    return resultDoc;
  }

  async function liveRound(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path || p), rk = keyOf(segs), entry = s.rounds.get(rk);
    if (!entry) throw new Error("round not found");
    const room = s.liveRoom.get(rk) || entry.doc.live || ("round-" + entry.id);
    if (k._svc && k._svc.has("media") && !o.dry) {
      const { who } = await computePactTally(k, s, entry);
      await k.call("media.call", { peers: who.filter((w) => w.pub && w.pub !== k.id.pubHex).map((w) => ({ pub: w.pub })), video: !!o.video, title: String(entry.doc.title || "Round"), gid: room }).catch(() => {});
    }
    if (!entry.readOnly && s.liveRoom.get(rk) !== room) {
      await k.db.writeJSON([...segs, LIVE], { v: "eus.round.live/1", room, ts: Date.now() });
      s.liveRoom.set(rk, room); s.summaryCache.delete(rk);
    }
    emitRound(k, { t: "live", path: segs, at: entry.at });
    return { room, path: segs };
  }

  async function recogniseApi(k, p) {
    const o = obj(p);
    if (Array.isArray(o.set)) return { rules: await saveRecRules(k, o.set) };
    if (o.add) { const cur = await getRecRules(k); return { rules: await saveRecRules(k, [...cur, o.add]) }; }
    if (o.remove != null) {
      const cur = await getRecRules(k);
      const next = typeof o.remove === "number" ? cur.filter((_, i) => i !== o.remove) : cur.filter((r) => r.id !== o.remove && r.tag !== o.remove && r.pactId !== o.remove);
      return { rules: await saveRecRules(k, next) };
    }
    if (o.path) { const e = st(k).rounds.get(keyOf(toSegs(o.path))); return isRecognised(k, e); }
    return { rules: await getRecRules(k) };
  }

  async function mergeCaseApi(k, p) {
    const s = st(k), o = obj(p), segs = toSegs(o.path), entry = s.rounds.get(keyOf(segs));
    if (!entry || entry.readOnly) throw new Error("pact round not found");
    const mPath = o.matter ? toSegs(o.matter) : agendaOf(s, entry)[0];
    const c = await P().open(entry.doc.pactId, mPath, entry.doc.closes || undefined);
    const lines = await collectLinesFor(s, entry.doc.pact, mPath, entry.doc.closes || undefined);
    const acts = Array.isArray(o.acts) ? o.acts : (s.done.has(c.id) ? [s.done.get(c.id)] : []);
    return P().merge(entry.doc.pactId, entry.doc.pact, c, lines, acts, async (id) => s.pacts.get(id) || null);
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) {
      k.db.watch("", (path, pub, rec) => {
        if (path && pub === k.id.pubHex && String(path).includes("\n" + DONE + "\n")) { learnDone(k, path, rec).catch(() => {}); return; }
        if (!path || !String(path).includes("\n" + ROUND + "\n")) return;
        ingestRoundClaim(k, String(path), pub, rec).catch(() => {});
      });
    }
    if (k.on) k.on("identity", () => S.delete(k));
    s.ready = loadAll(k).catch((e) => console.warn("round load", e && e.message || e));
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    k.svc("round", {
      list: ready(listRounds), get: ready(getRound), open: ready(openRound),
      answer: ready(answerRound), add: ready(addAgenda), say: ready(say),
      close: ready(closeRound), live: ready(liveRound),
      roster: ready(createRoster), proof: ready(rosterProof), verifyProof: (p) => verifyProofApi(p),
      recognise: ready(recogniseApi), merge: ready(mergeCaseApi),
    }, {
      _hint: "round tables on core/pact.js: hash-bound pacts, signed pact lines via bond signer queue, reader-computed LT.Pact.decide tallies, tag-based recognition; what is decided is done once, kept, or done each time, by one of my devices, with a receipt",
      list: { hint: "rounds under realm {at?, state?, ref?}", sig: "<json>", readOnly: true },
      get: { hint: "one round with pact tallies, seats, recognition, discussion {path}", sig: "<json>", readOnly: true },
      open: { hint: "open a hash-bound pact round {at, title, agenda|pile, who, rule, seats?, opens?, closes?, live?, up?}", sig: "<json>" },
      answer: { hint: "sign a pact line for a case on a round {path, matter?, act, note?}", sig: "<json>" },
      add: { hint: "append matter(s) to agenda {path, matter|matters}", sig: "<json>" },
      say: { hint: "post discussion note via topic {path, text, parent?}", sig: "<json>" },
      close: { hint: "sign readable summary minutes (decides nothing) {path, next?}", sig: "<json>" },
      live: { hint: "attach or start live media room {path, video?}", sig: "<json>" },
      roster: { hint: "sign Merkle-committed voter roster {at, tag|pubs, weights?}", sig: "<json>" },
      proof: { hint: "compute Merkle membership proof {path|roster, pub}", sig: "<json>", readOnly: true },
      verifyProof: { hint: "verify Merkle membership proof offline {pub, weight?, proof, root}", sig: "<json>", readOnly: true },
      recognise: { hint: "read/write relation-tag recognition rules or check a round {set|add|remove|path}", sig: "<json>" },
      merge: { hint: "reconcile acts done while apart via LT.Pact.merge {path, matter?, acts?}", sig: "<json>", readOnly: true },
    });
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Round: {
      mount,
      onAnswer: onMatterAnswer,
      onTable: async (k, path) => {
        if (!st(k).loaded) await loadAll(k);
        const key = keyOf(toSegs(path));
        for (const r of st(k).rounds.values()) if (agendaOf(st(k), r).some((x) => keyOf(x) === key)) return true;
        return false;
      },
      normRule, topicSubjectFor, sha256Canon, _state: st,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/round.js", __lt_core_round);
})();
