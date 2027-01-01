// core/cosign.js — shared signatures on core/pact.js: every rule is a pact, every approval
// (single, 1,000-item Merkle batch, or standing consent) is a pact line, decided by LT.Pact.decide.
(function __lt_core_cosign() {
  const NODE_V = "eus.cosign/2", DONE_V = "eus.cosign.done/2", MAX_SCAN = 64, MAX_BYTES = 65536, MAX_CACHE = 2048;
  const PUB = /^[0-9a-f]{64}$/i, ADDR = /^0x[0-9a-f]{40}$/i, HASH = /^[0-9a-f]{64}$/i;
  const VOTE_RE = /^(?:vote|ballot|poll|round|election|referendum|tally)(?:\.|$|_|-)/i, NO_ALLOW_RE = /^(?:cosign\.rule|lock\.|wallet\.|key\.|identity\.)/i;
  const L = () => window.LT || {}, U = () => L().U, P = () => L().Pact;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, n || 200);
  const toSegs = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map((x) => String(x).trim()).filter(Boolean);
  const nowMs = () => (U() && typeof U().now === "function" ? U().now() : Date.now()), hashOf = async (v) => U().hex(await U().sha256(U().utf8(U().canon(v))));
  const isPublic = (p) => { const s = toSegs(p); return s.length >= 2 && (s[0] === "hub" || s[0] === "topic" || s[0] === "public"); };
  const normKey = (k) => { const s = String(k || "").trim(); return (ADDR.test(s) || PUB.test(s)) ? lc(s) : ""; };
  const mkErr = (code, msg) => Object.assign(new Error(msg), { code });
  const hostOnly = (p, n) => { if (p && Array.isArray(p._by) && p._by.length) throw Object.assign(mkErr("host_only", n + " is host-only"), { name: "PermissionDenied" }); };
  const devIdOf = (k) => (k && k.config && k.config.deviceId ? String(k.config.deviceId) : (k && k.id ? k.id.pubHex.slice(0, 8) : "d0"));
  const randHex = (n = 12) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return U().hex(b); };

  const buildMerkle = async (keys) => { const m = await P().merkle(await Promise.all(keys.map((k) => P().leafHash(k, 1)))); return { root: m.root, branches: m.proofs }; };

  const S = new WeakMap();
  const st = (k) => { let s = S.get(k); if (!s) { s = { pacts: new Map(), drafts: new Map(), consent: new Map(), spent: new Map(), cache: new Map(), extLane: "", extSeq: 0, ready: null }; S.set(k, s); } return s; };

  async function signLine(k, body, ext) {
    if (!ext && L().Bond && typeof L().Bond.signOwnLine === "function") return L().Bond.signOwnLine(k, P().REALM, body);
    const s = st(k); if (!s.extLane) s.extLane = randHex(12);
    const line = { v: 1, by: ext && ext.address ? normKey(ext.address) : lc(k.id.pubHex), realm: P().REALM, lane: s.extLane, seq: ++s.extSeq, body };
    line.sig = ext && typeof ext.signer === "function"
      ? String(await ext.signer(await P().lineText(line))).trim() : U().hex(await k.id.sign(L().Rule.linePayload(line)));
    return line;
  }

  const ruleObj = (e) => ({ id: e.id, hash: e.id, pact: e.pact, path: e.pact.about.slice(0, -1), act: e.pact.about[e.pact.about.length - 1], keys: e.pact.who.slice(), min: e.pact.n, activeLines: e.activeLines || [], amendLines: e.amendLines || [], baseLines: e.baseLines || [], ...(e.expiryMs ? { expiryMs: e.expiryMs } : {}) });
  const doneObj = (d, cId) => ({ v: DONE_V, pactId: d.pactId, ruleHash: d.pactId, caseId: cId, path: d.path, act: d.act, body: d.body, digest: d.digest, ...(d.by ? { by: d.by } : {}), lines: d.lines });

  async function isActivated(e) {
    if (!e || !e.pact || P().shape(e.pact) !== "" || (await hashOf(e.pact)) !== e.id) return false;
    const v = await P().voices(e.id, await P().open(e.id, ["active"]), e.activeLines || []);
    return e.pact.who.every((w) => v.voice.get(Array.isArray(w) ? w[0] : w) === e.id);
  }
  async function saveLocal(k) { const s = st(k); if (k.local) await k.local.set(["cosign", "state"], { pacts: [...s.pacts.values()], drafts: [...s.drafts.values()], consent: [...s.consent.entries()], spent: [...s.spent.entries()] }).catch(() => {}); }
  async function publishPublicNode(k, pathSegs) {
    if (!isPublic(pathSegs) || !k.db) return;
    const pk = pathSegs.join("/"), entries = [...st(k).pacts.values()].filter((e) => e.pact.about.slice(0, -1).join("/") === pk);
    if (entries.length) await k.db.writeJSON([...pathSegs, ".cosign"], { v: NODE_V, entries, ts: nowMs() }).catch(() => {});
  }
  async function resolvePublicPacts(host, pathSegs, focusPubs) {
    const segs = toSegs(pathSegs); if (!isPublic(segs)) return [];
    const ledger = host.ledger || (host.db && host.db.ledger), blobs = host.blobs || (host.db && host.db.blobs);
    if (!ledger || !blobs) return [];
    const raw = (await ledger.at([...segs, ".cosign"]).catch(() => [])).filter((c) => c && c.hash);
    const focus = focusPubs instanceof Set ? focusPubs : new Set();
    raw.sort((a, b) => (focus.has(lc(b.pub)) ? 1 : 0) - (focus.has(lc(a.pub)) ? 1 : 0) || (b.ts || 0) - (a.ts || 0));
    const cache = st(host).cache, byId = new Map(), amendLines = [];
    let scanned = 0;
    for (const c of raw) {
      if (scanned >= MAX_SCAN) break;
      let parsed = cache.get(c.hash);
      if (parsed === undefined) {
        const bytes = await blobs.get(c.hash).catch(() => null);
        if (!bytes || bytes.length > MAX_BYTES) parsed = null;
        else { try { const d = JSON.parse(U().text(bytes)); parsed = d && d.v === NODE_V && Array.isArray(d.entries) ? d.entries.slice(0, 16) : null; } catch { parsed = null; } }
        if (cache.size > MAX_CACHE) cache.clear(); cache.set(c.hash, parsed);
      }
      if (!parsed) continue;
      scanned++;
      for (const e of parsed) {
        if (!e || !HASH.test(e.id || "") || !e.pact || e.pact.about.slice(0, -1).join("/") !== segs.join("/")) continue;
        const cur = byId.get(e.id);
        byId.set(e.id, cur ? { ...cur, activeLines: [...cur.activeLines, ...(e.activeLines || [])], amendLines: [...cur.amendLines, ...(e.amendLines || [])], baseLines: [...cur.baseLines, ...(e.baseLines || [])] }
          : { id: e.id, pact: e.pact, activeLines: [...(e.activeLines || [])], amendLines: [...(e.amendLines || [])], baseLines: [...(e.baseLines || [])] });
        amendLines.push(...(e.amendLines || []));
      }
    }
    const get = async (id) => (byId.get(id) ? byId.get(id).pact : null), active = [], seen = new Set();
    for (const e of byId.values()) {
      if (e.pact.was || !(await isActivated(e))) continue;
      for (const id of await P().heads(e.id, get, amendLines)) if (byId.has(id) && !seen.has(id)) { seen.add(id); active.push(byId.get(id)); }
    }
    return active;
  }

  async function resolveRulesBinding(k, pathSegs, act, pubHex) {
    const segs = toSegs(pathSegs), pub = normKey(pubHex || (k.id && k.id.pubHex)), want = lc(act), seen = new Map();
    const list = isPublic(segs) ? await resolvePublicPacts(k, segs, new Set([pub])) : [];
    for (const e of [...list, ...st(k).pacts.values()]) {
      if (e.pact.about.slice(0, -1).join("/") !== segs.join("/") || (want && lc(e.pact.about[e.pact.about.length - 1]) !== want) || !e.pact.who.includes(pub)) continue;
      if (isPublic(segs) && !(await isActivated(e))) continue;
      seen.set(e.id, ruleObj(e));
    }
    return [...seen.values()];
  }

  async function verifyDone(done, rule) {
    if (!done || done.v !== DONE_V || !Array.isArray(done.lines) || !rule || !rule.pact) return { ok: false, why: "bad shape" };
    const id = lc(rule.id || rule.hash); if (lc(done.pactId || done.ruleHash) !== id) return { ok: false, why: "pact mismatch" };
    const c = await P().open(id, [done.act, done.digest], done.by || undefined); if (done.caseId && done.caseId !== c.id) return { ok: false, why: "case mismatch" };
    const r = await P().decide(id, rule.pact, c, done.lines);
    return r.out === done.digest ? { ok: true, out: r.out, votes: r.votes, splits: r.splits } : { ok: false, why: "not decided", need: r.need, open: r.open, splits: r.splits };
  }
  async function filterClaims(host, pathSegs, claims) {
    const segs = toSegs(pathSegs);
    if (!claims || !claims.length || !isPublic(segs) || segs[segs.length - 1] === ".cosign") return claims || [];
    const focus = new Set(); for (const c of claims) if (c && c.pub) focus.add(lc(c.pub));
    const active = await resolvePublicPacts(host, segs, focus);
    if (!active.length) return claims;
    const blobs = host.blobs || (host.db && host.db.blobs), linesByHash = new Map();
    for (const c of claims) {
      if (!c || !c.hash || !c.meta || !blobs) continue;
      const meta = await blobs.getJSON(c.meta).catch(() => null), cs = meta && (Array.isArray(meta.cosign) ? meta.cosign : (meta.cosign ? [meta.cosign] : []));
      if (!cs || !cs.length) continue;
      let arr = linesByHash.get(c.hash); if (!arr) { arr = []; linesByHash.set(c.hash, arr); }
      for (const d of cs) if (d && Array.isArray(d.lines)) arr.push(...d.lines);
    }
    const kept = [];
    for (const c of claims) {
      if (!c || !c.hash) { kept.push(c); continue; }
      const bound = active.filter((e) => e.pact.who.includes(lc(c.pub || "")));
      if (!bound.length) { kept.push(c); continue; }
      let okAll = true;
      for (const e of bound) {
        const cs = await P().open(e.id, [e.pact.about[e.pact.about.length - 1], c.hash]);
        const gk = Object.assign(() => null, { k: host.k || host });
        if ((await P().decide(e.id, e.pact, cs, [...(e.baseLines || []), ...(linesByHash.get(c.hash) || [])], gk)).out !== c.hash) { okAll = false; break; }
      }
      if (okAll) kept.push(c);
    }
    return kept;
  }

  async function signEntryLines(k, e, baseList, ts, ext) {
    e.activeLines.push(await signLine(k, { pact: e.id, of: (await P().open(e.id, ["active"])).id, out: e.id, was: [], ts }, ext));
    if (e.pact.was) e.amendLines.push(await signLine(k, { pact: e.pact.was, of: (await P().open(e.pact.was, [P().AMEND])).id, out: e.id, was: [], ts }, ext));
    const act = e.pact.about[e.pact.about.length - 1];
    for (const bh of (baseList || [])) if (HASH.test(lc(bh))) e.baseLines.push(await signLine(k, { pact: e.id, of: (await P().open(e.id, [act, lc(bh)])).id, out: lc(bh), was: [], ts }, ext));
  }
  async function cosignRule(k, p) {
    const o = obj(p), s = st(k), ts = o.at || nowMs();
    if (!o.keys && !o.importRule && !o.approveRule && !o.propose) { const list = await resolveRulesBinding(k, o.path || [], o.act || "", o.pub || k.id.pubHex); return { ok: true, rule: list[0] || null, rules: list }; }
    hostOnly(p, "cosign.rule");
    let e;
    if (o.importRule || o.approveRule) {
      const r = o.importRule || o.approveRule, id = r.id || r.hash, prev = s.pacts.get(id);
      if ((await hashOf(r.pact)) !== id) throw mkErr("bad_rule", "pact hash mismatch");
      e = { id, pact: r.pact, activeLines: [...(r.activeLines || []), ...(prev ? prev.activeLines : [])], amendLines: [...(r.amendLines || []), ...(prev ? prev.amendLines : [])], baseLines: [...(r.baseLines || []), ...(prev ? prev.baseLines : [])], ...(r.expiryMs ? { expiryMs: r.expiryMs } : {}) };
      if (o.approveRule) await signEntryLines(k, e, o.base || r.base, ts, o.signer ? { address: o.address, signer: o.signer } : null);
    } else {
      const path = toSegs(o.path), act = str(o.act, 64);
      if (!path.length || !act) throw mkErr("bad_rule", "path and act required");
      if (VOTE_RE.test(act)) throw mkErr("not_a_vote", "Use core/round.js for group votes");
      const keys = [...new Set((o.keys || []).map(normKey).filter(Boolean))].sort(), min = Math.floor(Number(o.min));
      if (!keys.length || min < 1 || min > keys.length) throw mkErr("bad_rule", "invalid keys/min");
      const made = await P().make({ about: [...path, act], who: keys, n: min, was: o.prevRule ? lc(o.prevRule.id || o.prevRule.hash) : undefined });
      e = { id: made.id, pact: made.pact, activeLines: [], amendLines: [], baseLines: [], ...(o.expiryMs ? { expiryMs: Math.floor(Number(o.expiryMs)) } : {}) };
      if (keys.includes(lc(k.id.pubHex))) await signEntryLines(k, e, o.base, ts, null);
    }
    s.pacts.set(e.id, e);
    const pubPath = e.pact.about.slice(0, -1), actOk = !isPublic(pubPath) || (await isActivated(e));
    if (actOk && isPublic(pubPath) && e.pact.who.includes(lc(k.id.pubHex))) await publishPublicNode(k, pubPath);
    await saveLocal(k); return { ok: true, rule: ruleObj(e), pending: isPublic(pubPath) && !actOk };
  }
  async function cosignStart(k, p) {
    const o = obj(p), s = st(k), path = toSegs(o.path), act = str(o.act, 64), ts = o.at || nowMs();
    if (VOTE_RE.test(act) || (o.body && (o.body.ballot !== undefined || o.body.choices !== undefined))) throw mkErr("not_a_vote", "Use core/round.js for votes");
    const rule = o.rule || (await resolveRulesBinding(k, path, act, k.id.pubHex))[0];
    if (!rule || !rule.pact) throw mkErr("no_rule", "no active cosign pact");
    const nonce = o.nonce || randHex(16), digest = (o.body && HASH.test(lc(o.body.srcHash || ""))) ? lc(o.body.srcHash) : await hashOf({ path, act, body: o.body || {}, nonce });
    const by = o.expiryMs ? ts + Math.floor(Number(o.expiryMs)) : (rule.expiryMs ? ts + rule.expiryMs : undefined);
    const id = rule.id || rule.hash, c = await P().open(id, [act, digest], by);
    const draft = { id: c.id, pactId: id, ruleHash: id, caseId: c.id, path, act, body: o.body || {}, digest, nonce, by, amount: Number(o.amount) || 0, size: Number(o.size) || 0, lines: [] };
    if (rule.pact.who.includes(lc(k.id.pubHex)) && !o.unsigned) draft.lines.push(await signLine(k, { pact: id, of: c.id, out: digest, was: [], ts }));
    const r = await P().decide(id, rule.pact, c, draft.lines);
    s.drafts.set(draft.id, draft); await saveLocal(k);
    const done = r.out === digest ? doneObj(draft, c.id) : null;
    return { ok: true, status: done ? "done" : "draft", got: Object.values(r.votes).reduce((a, b) => a + b, 0), need: rule.pact.n, draft, done };
  }

  async function cosignAllow(k, p) {
    hostOnly(p, "cosign.allow");
    const o = obj(p), s = st(k), path = toSegs(o.path), act = str(o.act, 64), ts = o.at || nowMs();
    if (NO_ALLOW_RE.test(act)) throw mkErr("forbidden_allow", "standing consent cannot pre-approve " + act);
    if (o.importAllow && o.importAllow.line) {
      const ln = o.importAllow.line; if (!(await P().valid(ln))) throw mkErr("bad_sig", "invalid consent line");
      const arr = s.consent.get(ln.body.pact) || []; arr.push(ln); s.consent.set(ln.body.pact, arr);
      await saveLocal(k); return { ok: true, allow: o.importAllow };
    }
    const rule = o.rule || (await resolveRulesBinding(k, path, act, k.id.pubHex))[0];
    if (!rule) throw mkErr("no_rule", "no active cosign pact");
    const id = rule.id || rule.hash, c = await P().open(id, ["consent"]), prev = s.consent.get(id) || [], was = [];
    for (const l of prev) if (l.by === lc(k.id.pubHex)) was.push(await P().nameOf(l));
    const scope = o.scope === "all-devices" ? "all-devices" : "device";
    const devices = scope === "all-devices" ? [...new Set((o.deviceIds || [devIdOf(k)]).map(String))].sort() : [devIdOf(k)];
    const consent = o.off ? null : { cap: Number(o.cap) || 0, maxTotal: Number(o.maxTotal || o.cap) || 0, maxCount: Math.max(1, Math.floor(Number(o.maxCount) || 1)), until: Math.floor(Number(o.until) || 0), scope, devices };
    const line = await signLine(k, { pact: id, of: c.id, out: o.off ? "off" : "allow", was, ts, ...(consent ? { consent } : {}) });
    prev.push(line); s.consent.set(id, prev); await saveLocal(k);
    return { ok: true, allow: { pactId: id, line, consent } };
  }

  async function checkConsent(k, pactId, amount, at) {
    const s = st(k), lines = s.consent.get(pactId) || [], v = await P().voices(pactId, await P().open(pactId, ["consent"]), lines), me = lc(k.id.pubHex);
    if (v.voice.get(me) !== "allow") throw mkErr("no_allow", "no active standing consent");
    let latest = null;
    for (const l of lines) if (l.by === me && l.body.out === "allow" && l.body.consent && (!latest || l.seq >= latest.seq)) latest = l.body.consent;
    if (!latest || at > latest.until) throw mkErr("allow_expired", "standing consent expired");
    const dev = devIdOf(k); if (!latest.devices.includes(dev)) throw mkErr("wrong_device", "consent bound to another device");
    const div = latest.scope === "all-devices" ? Math.max(1, latest.devices.length) : 1, sk = pactId + ":" + dev, used = s.spent.get(sk) || { total: 0, count: 0 };
    if (amount > latest.cap || used.total + amount > Math.floor(latest.maxTotal / div) || used.count + 1 > Math.max(1, Math.floor(latest.maxCount / div))) throw mkErr("over_cap", "exceeds standing consent limit");
    s.spent.set(sk, { total: used.total + amount, count: used.count + 1 });
  }

  async function cosignSign(k, p) {
    hostOnly(p, "cosign.sign");
    const o = obj(p), s = st(k), dr = o.draft ? { ...o.draft, lines: [...(o.draft.lines || [])] } : s.drafts.get(o.id), ts = o.at || nowMs();
    if (!dr) throw mkErr("not_found", "draft not found");
    if (dr.by && ts > dr.by) throw mkErr("expired", "draft expired");
    const rule = o.rule || (s.pacts.get(dr.pactId) && ruleObj(s.pacts.get(dr.pactId)));
    if (!rule) throw mkErr("no_rule", "pact not found");
    const key = o.address ? normKey(o.address) : lc(k.id.pubHex);
    if (!rule.pact.who.includes(key)) throw mkErr("not_signer", "key not in pact");
    if (o.auto) await checkConsent(k, dr.pactId, dr.amount || 0, ts);
    const was = []; for (const l of dr.lines) if (l.by === key) was.push(await P().nameOf(l));
    dr.lines.push(await signLine(k, { pact: dr.pactId, of: dr.caseId, out: dr.digest, was, ts }, o.signer ? { address: key, signer: o.signer } : null));
    const c = await P().open(dr.pactId, [dr.act, dr.digest], dr.by), r = await P().decide(dr.pactId, rule.pact, c, dr.lines, Object.assign(() => null, { k }));
    s.drafts.set(dr.id, dr); await saveLocal(k);
    const done = r.out === dr.digest ? doneObj(dr, c.id) : null;
    return { ok: true, status: done ? "done" : "draft", got: Object.values(r.votes).reduce((a, b) => a + b, 0), need: rule.pact.n, draft: dr, done, open: r.open, splits: r.splits };
  }

  async function cosignSignPile(k, p) {
    hostOnly(p, "cosign.signPile");
    const o = obj(p), s = st(k), ts = o.at || nowMs(), list = (o.drafts || (o.ids || []).map((id) => s.drafts.get(id))).filter(Boolean);
    if (!list.length) throw mkErr("empty", "no drafts to sign");
    if (!s.extLane) s.extLane = randHex(12);
    const key = o.address ? normKey(o.address) : lc(k.id.pubHex), lines = list.map((d) => ({ v: 1, by: key, realm: P().REALM, lane: s.extLane, seq: ++s.extSeq, body: { pact: d.pactId, of: d.caseId, out: d.digest, was: [], ts } }));
    const { root, branches } = await buildMerkle(await Promise.all(lines.map((l) => P().lineKey(l))));
    const info = `Total: ${list.reduce((a, d) => a + (d.amount || 0), 0)}\nKind: ${[...new Set(list.map((d) => d.act))].join(", ")}`, text = P().batchText({ ts, batch: { root, count: list.length, info } });
    const sig = o.signer ? String(await o.signer(text)).trim() : U().hex(await k.id.sign(U().utf8("eus-pact-batch/1\n" + text))), completed = [];
    for (let i = 0; i < list.length; i++) {
      const dr = { ...list[i], lines: [...(list[i].lines || []), { ...lines[i], body: { ...lines[i].body, batch: { root, branch: branches[i], count: list.length, info } }, sig }] };
      s.drafts.set(dr.id, dr); completed.push(doneObj(dr, dr.caseId));
    }
    await saveLocal(k); return { ok: true, count: completed.length, root, completed };
  }

  function cosignWaiting(k, p) {
    const s = st(k), who = p && p.forKey ? normKey(p.forKey) : lc(k.id.pubHex), piles = new Map();
    for (const d of s.drafts.values()) {
      const e = s.pacts.get(d.pactId); if (!e || !e.pact.who.includes(who) || d.lines.some((l) => l.by === who)) continue;
      const pk = d.pactId + ":" + d.act, g = piles.get(pk) || { pactId: d.pactId, act: d.act, count: 0, totalAmount: 0, ids: [], digest: d.digest, needsPerson: true, reason: "cosign_needed" };
      g.count++; g.totalAmount += d.amount || 0; g.ids.push(d.id); piles.set(pk, g);
    }
    return { items: [...piles.values()] };
  }

  function mount(k) {
    const s = st(k), ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    s.ready = (async () => {
      const sv = k.local ? await k.local.get(["cosign", "state"]).catch(() => null) : null;
      if (!sv || typeof sv !== "object") return;
      for (const e of sv.pacts || []) s.pacts.set(e.id, e); for (const d of sv.drafts || []) s.drafts.set(d.id, d);
      for (const [id, a] of sv.consent || []) s.consent.set(id, a); for (const [sk, u] of sv.spent || []) s.spent.set(sk, u);
    })();
    k.svc("cosign", {
      rule: ready(cosignRule), start: ready(cosignStart), sign: ready(cosignSign), signPile: ready(cosignSignPile), allow: ready(cosignAllow), waiting: ready(cosignWaiting),
      status: ready((_, p) => (p && p.id ? { ok: true, draft: st(k).drafts.get(p.id) || null } : { ok: true, rules: st(k).pacts.size, drafts: st(k).drafts.size })),
      summary: ready(() => { const w = cosignWaiting(k, {}).items; return { rules: st(k).pacts.size, drafts: st(k).drafts.size, waitingPiles: w.length, waitingActs: w.reduce((a, x) => a + x.count, 0), allows: st(k).consent.size }; }),
      cancel: ready((_, p) => { hostOnly(p, "cosign.cancel"); return { ok: st(k).drafts.delete(p && p.id) }; }),
    }, { _hint: "shared signing on core/pact.js: pact cases, 1-sig Merkle batching, standing consent lines" });
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, { Cosign: { NODE_V, DONE_V, mount, isPublicPath: isPublic, resolveRulesBinding, filterClaims, verifyDone, buildMerkle, _ingestDraft: (k, d) => st(k).drafts.set(d.id, d), _state: st } });
  if (window.LT && LT.registerSource) LT.registerSource("core/cosign.js", __lt_core_cosign);
})();
