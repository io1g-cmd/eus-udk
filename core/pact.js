// core/pact.js — the e-contract: a promise signed beforehand that carries itself out once its terms are met.
// It belongs to no program. It may be about anything and anybody; nothing is forbidden here. It takes effect with
// whoever recognises it, and every device works the outcome out for itself from signatures alone.
//
//   pact  { v, about: [path], who: [key | pact id | [key or id, weight]] | roster: root, of?, n, was? }  name = hash
//   case  { v, pact, what, by?, once? }                                                                         name = hash
//   line  core/rule.js line, realm "pact", body { pact, of: case, out, was: [line hashes seen], ts, proof?, w?, batch? }
//
// Made to be apart and come together again: the outcome is a function of the SET of lines, never of who came first,
// of arrival, or of this device's clock.
//   - Accident never counts against anyone: two of my devices that answered differently while apart make one open
//     answer until I say again; a missing line only means "not yet"; a late one is counted when it arrives.
//   - Some things are settled once (a key, a pact's own change): there a word given cannot be taken back, so all of a
//     hand's words count, and two outcomes that are both enough are put to the person. The program never picks.
//   - Malice is only what two signatures prove: one lane, one number, two different bodies.
//   - What was done on a true basis stays done. After merging, the outcome goes on from there, and what was done on
//     the other side is handed back by name (`apart`) for its own domain to even out, as the game world does.
(function __lt_core_pact() {
  const L = () => window.LT, U = () => L().U, V = 1, REALM = "pact", HASH = /^[0-9a-f]{64}$/, ADDR = /^0x[0-9a-f]{40}$/, KEY = /^(?:[0-9a-f]{64}|0x[0-9a-f]{40})$/, LANE = /^[0-9a-f]{8,32}$/, ETH_SIG = /^0x[0-9a-f]{130,}$/i, DEEP = 8, WHO_MAX = 4096, AMEND = "amend";
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v), hashOf = async (v) => U().hex(await U().sha256(U().utf8(U().canon(v))));
  const pair = (w) => (Array.isArray(w) ? w : [w, 1]), low = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  async function leafHash(pub, w) { const r = U().utf8(w != null && w !== 1 ? pub + ":" + w : pub), b = new Uint8Array(1 + r.length); b[0] = 0; b.set(r, 1); return U().hex(await U().sha256(b)); }
  async function merkleOk(root, pub, w, proof) {
    if (!HASH.test(root) || typeof pub !== "string" || !pub || !Array.isArray(proof) || proof.length > 32) return false;
    let cur = await leafHash(pub, w);
    for (const st of proof) { if (!st || !HASH.test(st.hash)) return false; const l = U().unhex(st.side === "L" ? st.hash : cur), r = U().unhex(st.side === "L" ? cur : st.hash), b = new Uint8Array(1 + l.length + r.length); b[0] = 1; b.set(l, 1); b.set(r, 1 + l.length); cur = U().hex(await U().sha256(b)); }
    return cur === root;
  }
  /** The one tree: a pile under one signature, a long list, a private list of friends. */
  async function merkle(leaves) {
    if (!leaves.length) return { root: "0".repeat(64), proofs: [] }; const lv = [leaves.slice()];
    while (lv[lv.length - 1].length > 1) { const a = lv[lv.length - 1], next = []; for (let i = 0; i < a.length; i += 2) { const l = U().unhex(a[i]), r = U().unhex(a[i + 1] || a[i]), b = new Uint8Array(1 + l.length + r.length); b[0] = 1; b.set(l, 1); b.set(r, 1 + l.length); next.push(U().hex(await U().sha256(b))); } lv.push(next); }
    return { root: lv[lv.length - 1][0], proofs: leaves.map((_, i) => lv.slice(0, -1).map((a) => { const right = i & 1, s = right ? i - 1 : i + 1 < a.length ? i + 1 : i; i >>>= 1; return { side: right ? "L" : "R", hash: a[s] }; })) };
  }
  /** The whole line in one hash: who, lane, number and every word of it. A signature that left the number out would let
   *  anybody renumber two honest lines into a lie. */
  const lineKey = (l) => { const { batch, ...body } = l.body; return hashOf({ by: l.by, lane: l.lane, seq: l.seq, body }); };
  const lineText = async (l) => `EUS Pact\nPact: 0x${l.body.pact}\nCase: 0x${l.body.of}\nOut: ${l.body.out}\nLine: 0x${await lineKey(l)}\nTs: ${l.body.ts}`;
  const batchText = (b) => `EUS Pact Batch\nRoot: 0x${b.batch.root}\nCount: ${b.batch.count}${b.batch.info ? "\n" + b.batch.info : ""}\nTs: ${b.ts}`;

  function shape(p) {
    if (!isObj(p) || p.v !== V) return "version"; if (!Array.isArray(p.about) || !p.about.length || !p.about.every((s) => typeof s === "string" && s)) return "about";
    if (p.roster != null) { if (!HASH.test(p.roster) || p.who != null || (p.of != null && (!Number.isSafeInteger(p.of) || p.of < 1))) return "who"; }
    else { if (!Array.isArray(p.who) || !p.who.length || p.who.length > WHO_MAX) return "who"; const seen = new Set(); for (const w of p.who) { const [k, n] = pair(w); if (!KEY.test(k) || seen.has(k) || !Number.isSafeInteger(n) || n < 1) return "who"; seen.add(k); } }
    if (!Number.isSafeInteger(p.n) || p.n < 1) return "n"; return p.was == null || HASH.test(p.was) ? "" : "was";
  }
  /** Order in the list means nothing, so it may not change the name. */
  async function make(o) {
    const p = o.roster
      ? { v: V, about: o.about.map(String), roster: String(o.roster).toLowerCase(), ...(o.of != null ? { of: Math.floor(o.of) } : {}), n: o.n }
      : { v: V, about: o.about.map(String), who: o.who.map((w) => { const [k, n] = pair(w), lk = String(k).toLowerCase(); return n === 1 ? lk : [lk, n]; }).sort((a, b) => low(pair(a)[0], pair(b)[0])), n: o.n };
    if (o.was) p.was = o.was;
    const bad = shape(p); if (bad) throw new Error("bad pact: " + bad); return { id: await hashOf(p), pact: p };
  }
  async function open(pactId, what, by, once) { const c = { v: V, pact: pactId, what }; if (by) c.by = Math.floor(by); if (once) c.once = true; return { id: await hashOf(c), case: c }; }
  const isOnce = (c) => !!c.case.once || (Array.isArray(c.case.what) && c.case.what[0] === AMEND);
  const total = (p) => (p.roster ? (p.of || 0) : p.who.reduce((a, w) => a + pair(w)[1], 0));
  /** Below this, two halves that cannot reach each other may each do the opposite. Allowed; worth showing. */
  const single = (p) => p.n * 2 > total(p);

  const good = new Set(), name = new WeakMap();
  async function nameOf(line) { let h = name.get(line); if (!h) { h = await hashOf({ by: line.by, lane: line.lane, seq: line.seq, body: line.body, sig: line.sig }); name.set(line, h); } return h; }
  async function verifyExt(addr, text, sig) {
    const O = L().Outer; if (!O || typeof O.recoverPersonal !== "function" || !ETH_SIG.test(String(sig || "").trim())) return false;
    try { return String(await O.recoverPersonal(text, sig.trim())).toLowerCase() === addr; } catch { return false; }
  }
  async function valid(line) {
    const R = L().Rule; if (!isObj(line) || line.v !== V || line.realm !== REALM || !isObj(line.body)) return ""; const b = line.body;
    const ext = typeof line.by === "string" && ADDR.test(line.by);
    if (ext) { if (!LANE.test(line.lane || "") || !Number.isSafeInteger(line.seq) || line.seq < 1 || typeof line.sig !== "string") return ""; }
    else if (!R.lineShapeOk(line)) return "";
    if (!HASH.test(b.pact) || !HASH.test(b.of) || typeof b.out !== "string" || !b.out || b.out.length > 400 || !Array.isArray(b.was) || b.was.length > 256 || !Number.isFinite(b.ts)) return "";
    const h = await nameOf(line);
    if (!good.has(h)) {
      let ok = false;
      if (b.batch != null) {
        if (isObj(b.batch) && HASH.test(b.batch.root) && Number.isSafeInteger(b.batch.count) && b.batch.count >= 1 && await merkleOk(b.batch.root, await lineKey(line), 1, b.batch.branch)) {
          const txt = batchText(b);
          ok = ext ? await verifyExt(line.by, txt, line.sig) : await R.verifyStrict(line.by, U().utf8("eus-pact-batch/1\n" + txt), line.sig);
        }
      } else {
        ok = ext ? await verifyExt(line.by, await lineText(line), line.sig) : await R.verifyStrict(line.by, R.linePayload(line), line.sig);
      }
      if (!ok) return "";
      if (good.size > 50000) good.clear(); good.add(h);
    }
    return h;
  }

  /** What one person says now: { voice: Map(key -> out), open: [keys], splits: [[line, line]], proofs: Map }. */
  async function voices(pactId, c, lines) {
    const all = new Map(); for (const l of lines) { const h = await valid(l); if (h) all.set(h, l); }
    const byNo = new Map(), liar = new Map(), lanes = new Map(), mine = new Map();
    for (const [h, l] of [...all].sort((a, b) => low(a[0], b[0]))) {
      const no = l.by + l.lane + "/" + l.seq, was = byNo.get(no); if (was && was[0] !== h) { if (!liar.has(l.by)) liar.set(l.by, [was[1], l]); } else byNo.set(no, [h, l]);
      const ln = l.by + l.lane; if (!lanes.has(ln)) lanes.set(ln, []); lanes.get(ln).push(l); if (l.body.pact === pactId && l.body.of === c.id) { if (!mine.has(l.by)) mine.set(l.by, []); mine.get(l.by).push([h, l]); }
    }
    // A time written earlier than what the same hand had already signed is read as that later time.
    const when = (l) => lanes.get(l.by + l.lane).reduce((t, x) => (x.seq <= l.seq && x.body.ts > t ? x.body.ts : t), 0), voice = new Map(), proofs = new Map(), apart = [];
    for (const [by, own] of mine) {
      if (liar.has(by)) continue; const timely = c.case.by ? own.filter(([, l]) => when(l) <= c.case.by) : own, outs = new Set(); let pr = null;
      for (const [h, l] of timely) if (isOnce(c) || !timely.some(([, m]) => m !== l && (m.body.was.includes(h) || (m.lane === l.lane && m.seq > l.seq)))) { outs.add(l.body.out); if (Array.isArray(l.body.proof)) pr = { proof: l.body.proof, w: l.body.w != null ? l.body.w : 1 }; }
      if (outs.size === 1 || (outs.size && isOnce(c))) { voice.set(by, outs.size === 1 ? [...outs][0] : [...outs].sort()); if (pr) proofs.set(by, pr); } else if (outs.size) apart.push(by);
    }
    return { voice, open: apart.sort(), splits: [...liar.values()], proofs };
  }

  /** More voices lead; when as many stand for something else, or when it is settled once and two are enough, nobody has won: `ask`. */
  function tally(who, n, voice, once) {
    const votes = Object.create(null), from = Object.create(null);
    for (const w of who) { const [k, wt] = pair(w), said = voice instanceof Map ? voice.get(k) : voice[k]; if (said && wt >= 1) for (const out of Array.isArray(said) ? said : [said]) { votes[out] = (votes[out] || 0) + wt; (from[out] = from[out] || []).push(k); } }
    const enough = Object.keys(votes).filter((o) => votes[o] >= n).sort((a, b) => votes[b] - votes[a] || low(a, b)), rivals = once ? enough : enough.filter((o) => votes[o] === votes[enough[0]]), win = rivals.length === 1 ? rivals[0] : null;
    return { out: win, votes, from, need: enough.length ? 0 : n - Math.max(0, ...Object.values(votes)), ...(rivals.length > 1 ? { ask: rivals } : {}) };
  }

  let splitSink = null;
  const onSplits = (fn) => { splitSink = typeof fn === "function" ? fn : null; };
  const reportSplits = (k, splits) => (splitSink && k && Array.isArray(splits) && splits.length ? splitSink(k, splits) : null);

  /** The outcome of one case. `get(id)` gives a pact that sits at this table as one voice, or `get("roster:"+root, pub)` gives roster weight. */
  async function decide(pactId, pact, c, lines, get, path) {
    const bad = shape(pact); if (bad || c.case.pact !== pactId) return { out: null, why: bad || "case", votes: {}, open: [], splits: [] };
    const trail = path || [], v = await voices(pactId, c, lines), eff = new Map(v.voice);
    let who = pact.who;
    if (pact.roster) {
      who = [];
      for (const [k] of v.voice) {
        let n = get ? await get("roster:" + pact.roster, k) : 0;
        if (!(Number.isSafeInteger(n) && n >= 1)) { const pr = v.proofs.get(k); n = pr && Number.isSafeInteger(pr.w) && pr.w >= 1 && await merkleOk(pact.roster, k, pr.w, pr.proof) ? pr.w : 0; }
        if (n >= 1) who.push([k, n]);
      }
    } else if (get && trail.length < DEEP) {
      for (const w of pact.who) {
        const k = pair(w)[0];
        if (!eff.has(k) && k !== pactId && !trail.includes(k)) { const sub = await get(k); if (sub) { const sc = await open(k, c.case.what, c.case.by, c.case.once); const r = await decide(k, sub, sc, lines, get, [...trail, pactId]); if (r.out) eff.set(k, r.out); v.splits.push(...r.splits); } }
      }
    }
    if (v.splits.length && !trail.length && get && get.k) reportSplits(get.k, v.splits);
    return Object.assign(tally(who, pact.n, eff, isOnce(c)), { open: v.open, splits: v.splits });
  }

  /** Something that was done carries the lines it was done on; anybody can see whether they were enough. */
  const stands = async (pactId, pact, c, act, get) => !!act && Array.isArray(act.basis) && (await decide(pactId, pact, c, act.basis, get)).out === act.out;
  /** Two sides meet: the one outcome from here on, what was rightly done, and which of it went the other way. */
  async function merge(pactId, pact, c, lines, acts, get) {
    const all = [...lines]; for (const a of acts) all.push(...(Array.isArray(a.basis) ? a.basis : [])); const now = await decide(pactId, pact, c, all, get), kept = [], empty = [];
    for (const a of acts) ((await stands(pactId, pact, c, a, get)) ? kept : empty).push(a); return { now, kept, empty, apart: kept.filter((a) => a.out !== now.out) };
  }

  /** A pact is changed only by itself: a case about the pact, whose outcome is the next pact. */
  /** Where it has led: one pact, or several when its own people led it two ways. Never back to the one they left. */
  async function heads(pactId, get, lines, trail) {
    const p = await get(pactId), past = trail || []; if (!p || past.includes(pactId)) return [pactId]; const r = await decide(pactId, p, await open(pactId, [AMEND]), lines, get), out = [];
    for (const o of r.ask || (r.out ? [r.out] : [])) { const q = HASH.test(o) ? await get(o) : null; if (q && q.was === pactId) for (const h of await heads(o, get, lines, [...past, pactId])) if (!out.includes(h)) out.push(h); } return out.length ? out.sort() : [pactId];
  }
  /** The one in force, or "" while it is in dispute. */
  async function current(pactId, get, lines) { const h = await heads(pactId, get, lines); return h.length === 1 ? h[0] : ""; }

  /** Among the pacts this person recognises: the nearest to the place speaks; equals that disagree are put to the person. */
  async function seen(at, follows, what, get, lines) {
    const hits = []; for (const f of follows) for (const id of await heads(f, get, lines)) { const p = await get(id); if (!p || p.about.length > at.length || p.about.some((s, i) => s !== at[i])) continue; const r = await decide(id, p, await open(id, what), lines, get); if (r.out) hits.push({ id, near: p.about.length, out: r.out }); }
    const top = Math.max(0, ...hits.map((h) => h.near)), best = hits.filter((h) => h.near === top), outs = [...new Set(best.map((h) => h.out))].sort(); return outs.length > 1 ? { out: null, ask: outs, by: best.map((h) => h.id).sort() } : { out: outs[0] || null, ask: null, by: best.map((h) => h.id).sort() };
  }

  window.LT = Object.assign(window.LT || {}, { Pact: { REALM, AMEND, shape, make, open, nameOf, valid, voices, tally, decide, stands, merge, heads, current, seen, single, total, leafHash, merkleOk, merkle, lineText, batchText, lineKey, onSplits, reportSplits } });
  if (window.LT && LT.registerSource) LT.registerSource("core/pact.js", __lt_core_pact);
})();
