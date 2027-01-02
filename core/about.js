// core/about.js — per-path ratings, reports, proposals, and settle standing.
// Uses existing engines (topic, matter, round, pkg, sense, trust) directly on <path>.
(function __lt_core_about() {
  const RATE = ".rate";
  const TALK = ".talk";
  const SETTLE = ".settle";
  const ASK = ".ask";
  const ANS = ".r";
  const SETTLE_V = "eus.settle/1";
  const PUB_RE = /^[0-9a-f]{64}$/;
  const HASH_RE = /^[0-9a-f]{64}$/;
  const PRIVATE_ROOTS = new Set(["contact", "key", "activity"]);
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const RESERVED_DOT = new Set([RATE, TALK, SETTLE, ASK, ANS, ".round", ".m"]);
  const DAY_MS = 86400000;
  const HIDDEN_KEY = ["about", "hidden"];
  const STOPPED_KEY = ["about", "stopped"];
  const REPORT_KIND = "about.report";
  const VERSION_KIND = "about.version";

  const L = () => window.LT;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const keyOf = (segs) => segs.join("\n");
  const roundN = (x, d) => { const f = Math.pow(10, d); return Math.round((Number(x) || 0) * f) / f; };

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
  function isPrivate(segs) { return segs.length > 0 && PRIVATE_ROOTS.has(segs[0]); }
  function isSysPath(segs) {
    const sys = (L() && L().PATHS && L().PATHS.SYS_CODE) || ["hub", "sys"];
    return segs.length >= sys.length && sys.every((s, i) => segs[i] === s);
  }
  function checkNodePath(p, allowPrivate) {
    const segs = toSegs(p);
    if (!segs.length) throw new Error("path is required");
    if (!allowPrivate && isPrivate(segs)) throw new Error("private paths do not accept about data");
    if (segs.some((s) => RESERVED_DOT.has(s))) throw new Error("path may not include reserved dot segment");
    return segs;
  }
  function groupKey(prefix, segs) {
    const raw = prefix + ":" + segs.join("/");
    if (raw.length <= 64) return raw;
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619) >>> 0;
    return raw.slice(0, 55) + "-" + h.toString(16).padStart(8, "0");
  }

  // ---- per-kernel state & caches ------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        mePub: lc(k && k.id && k.id.pubHex),
        rateCache: new Map(),
        talkCache: new Map(),
        reportCache: new Map(),
        metaCache: new Map(),
        settleCache: new Map(),
        ruled: new Set(),
        summaryCache: new Map(),
        hidden: null,
        stopped: null,
        inFlight: new Set(),
        unwatch: [],
      };
      S.set(k, s);
    }
    return s;
  }
  function trackInFlight(s, p) {
    s.inFlight.add(p);
    p.finally(() => s.inFlight.delete(p));
  }
  async function flushInFlight(s) {
    while (s.inFlight.size) await Promise.all([...s.inFlight]);
  }
  function invalidate(s, nodeKey, part) {
    if (!nodeKey) return;
    if (!part || part === "rate") s.rateCache.delete(nodeKey);
    if (!part || part === "talk") s.talkCache.delete(nodeKey);
    if (!part || part === "report") s.reportCache.delete(nodeKey);
    if (!part || part === "meta") s.metaCache.delete(nodeKey);
    if (!part || part === "settle") { s.settleCache.delete(nodeKey); s.metaCache.delete(nodeKey); }
    s.summaryCache.delete(nodeKey);
  }

  // ---- trust flow helper (via core/sense.js) ------------------------------------------------
  async function getFlow(k) {
    if (L() && L().Sense && typeof L().Sense.ensureFlow === "function") {
      return L().Sense.ensureFlow(k);
    }
    return null;
  }
  function flowWeight(flow, pub) {
    if (!flow) return 0;
    const id = flow.pubToId.get(lc(pub));
    if (id === undefined || flow.hop[id] < 0) return 0;
    return flow.weight[id] || 0;
  }
  function graphNonMeTotal(flow) {
    if (!flow) return 0;
    const meId = flow.mePub ? flow.pubToId.get(flow.mePub) : -1;
    let sum = 0;
    for (let i = 0; i < flow.count; i++) {
      if (i !== meId && flow.hop[i] >= 0) sum += flow.weight[i] || 0;
    }
    return sum;
  }

  // ---- ratings: <path>/.rate/<pub> ----------------------------------------------------------
  async function readRateData(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    const hit = s.rateCache.get(key);
    if (hit) return hit;
    const base = [...segs, RATE];
    const latest = new Map();
    await k.ledger.each(base, (c) => {
      const ps = String(c.path || "").split("\n");
      if (ps.length !== base.length + 1) return;
      const p = lc(ps[base.length]);
      if (!PUB_RE.test(p) || lc(c.pub) !== p) return;
      const prev = latest.get(p);
      if (!prev || c.ts > prev.ts) latest.set(p, c);
    }).catch(() => {});
    const raters = new Map();
    for (const [pub, c] of latest.entries()) {
      if (!c.hash) continue;
      const doc = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) continue;
      const v = doc.v;
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) continue;
      raters.set(pub, v);
    }
    const entry = { raters };
    s.rateCache.set(key, entry);
    return entry;
  }
  function computeRate(entry, flow, mePub) {
    const raters = entry.raters;
    let sum = 0, n = 0, trustSum = 0, trustW = 0, trustN = 0, meW = 0;
    for (const [pub, v] of raters.entries()) {
      sum += v;
      n++;
      const w = flowWeight(flow, pub);
      if (w > 0) {
        trustSum += w * v;
        trustW += w;
        trustN++;
        if (pub === mePub) meW = w;
      }
    }
    const nonMe = graphNonMeTotal(flow);
    const denom = nonMe + meW;
    const share = denom > 0 && trustW > 0 ? Math.min(1, trustW / denom) : 0;
    return {
      mine: raters.has(mePub) ? raters.get(mePub) : null,
      n,
      avg: n ? roundN(sum / n, 3) : 0,
      trust: {
        avg: trustW > 0 ? roundN(trustSum / trustW, 3) : 0,
        share: roundN(share, 4),
        n: trustN,
      },
    };
  }
  async function rate(k, p) {
    const o = obj(p);
    const segs = checkNodePath(o.path, false);
    const me = lc(k.id.pubHex);
    const at = [...segs, RATE, me];
    if (o.v === null) {
      await k.db.remove(at);
    } else {
      const v = o.v;
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) {
        throw new Error("rate v must be an integer 1..5 or null");
      }
      await k.db.writeJSON(at, { v, ts: Date.now() });
    }
    invalidate(st(k), keyOf(segs), "rate");
    const flow = await getFlow(k);
    const data = await readRateData(k, segs);
    return Object.assign({ path: segs }, computeRate(data, flow, me));
  }

  // ---- .settle rule & standing --------------------------------------------------------------
  function normSettle(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.v !== SETTLE_V) return null;
    const r = obj(raw.rule);
    let pass = "half";
    if (r.pass === "half" || r.pass === "two-thirds") pass = r.pass;
    else if (r.pass && typeof r.pass === "object" && !Array.isArray(r.pass)) {
      const sh = Number(r.pass.share);
      if (!Number.isFinite(sh) || sh <= 0 || sh > 1) return null;
      pass = { share: sh };
    }
    const rawMin = raw.min != null ? raw.min : r.min;
    const min = Number.isFinite(Number(rawMin)) && Number(rawMin) >= 0 ? Math.floor(Number(rawMin)) : 2;
    const rawDays = raw.days != null ? raw.days : r.days;
    const days = Number.isFinite(Number(rawDays)) && Number(rawDays) >= 0 ? Number(rawDays) : 0;
    return { v: SETTLE_V, rule: { pass }, min, days };
  }
  async function readSettle(k, segs) {
    if (isSysPath(segs)) return null;
    const s = st(k);
    const key = keyOf(segs);
    if (s.settleCache.has(key)) return s.settleCache.get(key);
    const best = await k.trust.best([...segs, SETTLE]).catch(() => null);
    let rule = null;
    if (best && best.hash) {
      const doc = await k.blobs.getJSON(best.hash).catch(() => null);
      rule = normSettle(doc);
    }
    s.settleCache.set(key, rule);
    return rule;
  }
  /** My word on how a version of this settles. Like anything else here, the one most people back is the one in force. */
  async function settle(k, p) {
    const o = obj(p), segs = checkNodePath(o.path, false); if (isSysPath(segs)) throw new Error("system code keeps its own way");
    const at = [...segs, SETTLE];
    if (o.rule === null) await k.db.remove(at);
    else {
      const doc = normSettle(Object.assign({ v: SETTLE_V }, obj(o.rule).pass !== undefined ? { rule: { pass: o.rule.pass }, min: o.rule.min, days: o.rule.days } : {}));
      if (!doc || obj(o.rule).pass === undefined) throw new Error("say how it settles: {pass, min, days}");
      await k.db.writeJSON(at, doc);
    }
    invalidate(st(k), keyOf(segs), "settle");
    return settleOf(k, segs);
  }
  /** The rule in force, how many stand behind it, and my own word on it. */
  async function settleOf(k, segs) {
    const [rule, claims, best] = await Promise.all([readSettle(k, segs), k.ledger.at([...segs, SETTLE]).catch(() => []), k.trust.best([...segs, SETTLE]).catch(() => null)]), me = lc(k.id.pubHex), last = new Map();
    for (const c of claims) { const x = last.get(lc(c.pub)); if (!x || c.ts > x.ts) last.set(lc(c.pub), c); }
    const live = [...last.values()].filter((c) => c.hash), own = last.get(me);
    return { path: segs, rule, by: best ? live.filter((c) => c.hash === best.hash).length : 0, of: live.length, mine: own && own.hash ? normSettle(await k.blobs.getJSON(own.hash).catch(() => null)) : null };
  }
  function passesRule(settle, trustHeads, share, daysOpen) {
    if (!settle) return false;
    const needMin = Math.max(2, settle.min);
    if (trustHeads < needMin) return false;
    if (daysOpen < settle.days) return false;
    const pass = settle.rule.pass;
    if (pass === "half") return share > 0.5;
    if (pass === "two-thirds") return share >= (2 / 3) - 1e-9;
    if (pass && typeof pass === "object") return share >= pass.share - 1e-9;
    return false;
  }
  async function standing(k, p) {
    const o = obj(p);
    const segs = checkNodePath(o.path || p, true);
    if (isSysPath(segs)) return { path: segs, settle: null, versions: [] };
    const now = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now();
    const [settle, flow, rawClaims] = await Promise.all([
      readSettle(k, segs),
      getFlow(k),
      k.ledger.at(segs).catch(() => []),
    ]);
    const claims = (window.LT && LT.Cosign && typeof LT.Cosign.filterClaims === "function")
      ? await LT.Cosign.filterClaims(k, segs, rawClaims).catch(() => rawClaims)
      : rawClaims;
    const latest = new Map();
    for (const c of claims) {
      const pub = lc(c.pub);
      const cur = latest.get(pub);
      if (!cur || c.ts > cur.ts) latest.set(pub, Object.assign({}, c, { pub }));
    }
    const metaCache = new Map();
    const readMeta = async (mh) => {
      if (!mh) return {};
      if (!metaCache.has(mh)) metaCache.set(mh, obj(await k.blobs.getJSON(mh).catch(() => null)));
      return metaCache.get(mh);
    };
    const byHash = new Map();
    let totalW = 0;
    for (const c of latest.values()) {
      if (!c.hash) continue;
      const meta = await readMeta(c.meta);
      if ((Number(meta.builtin) || 0) > 0) continue;
      let v = byHash.get(c.hash);
      if (!v) {
        v = { hash: c.hash, version: "", author: "", first: Infinity, heads: 0, trustHeads: 0, w: 0 };
        byHash.set(c.hash, v);
      }
      v.heads++;
      const ts = Number(c.ts) || 0;
      if (ts < v.first) { v.first = ts; v.author = c.pub; }
      if (meta.version) v.version = String(meta.version).slice(0, 40);
      const w = flowWeight(flow, c.pub);
      if (w > 0) { v.trustHeads++; v.w += w; totalW += w; }
    }
    const versions = [];
    for (const v of byHash.values()) {
      const share = totalW > 0 ? v.w / totalW : 0;
      const first = v.first === Infinity ? 0 : v.first;
      const days = first > 0 ? Math.max(0, (now - first) / DAY_MS) : 0;
      versions.push({
        hash: v.hash,
        version: v.version,
        author: v.author,
        heads: v.heads,
        trustHeads: v.trustHeads,
        share: roundN(share, 4),
        days: roundN(days, 3),
        settled: passesRule(settle, v.trustHeads, share, days),
      });
    }
    versions.sort((a, b) => (b.settled - a.settled) || (b.share - a.share) || (b.heads - a.heads));
    return { path: segs, settle, versions };
  }

  // ---- local hide / stop state (this device only) -------------------------------------------
  async function loadLocalMap(k, s, prop, key) {
    if (s[prop]) return s[prop];
    const raw = k.local ? await k.local.get(key).catch(() => null) : null;
    s[prop] = obj(raw);
    return s[prop];
  }
  async function applyLocalReportAct(k, s, segs, act, hash) {
    const nodeKey = keyOf(segs);
    const hidden = await loadLocalMap(k, s, "hidden", HIDDEN_KEY);
    const stopped = await loadLocalMap(k, s, "stopped", STOPPED_KEY);
    if (act === "hide") {
      hidden[nodeKey] = { at: Date.now(), hash: hash || "" };
      if (k.local) await k.local.set(HIDDEN_KEY, hidden).catch(() => null);
    } else if (act === "stop") {
      stopped[nodeKey] = { at: Date.now(), hash: hash || "" };
      if (k.local) await k.local.set(STOPPED_KEY, stopped).catch(() => null);
      if (!isSysPath(segs) && k.trust && typeof k.trust.setPathTags === "function") {
        await k.trust.setPathTags(segs, []).catch(() => null);
      }
    } else if (act === "fine") {
      let chH = false, chS = false;
      if (Object.prototype.hasOwnProperty.call(hidden, nodeKey)) { delete hidden[nodeKey]; chH = true; }
      if (Object.prototype.hasOwnProperty.call(stopped, nodeKey)) { delete stopped[nodeKey]; chS = true; }
      if (chH && k.local) await k.local.set(HIDDEN_KEY, hidden).catch(() => null);
      if (chS) {
        if (k.local) await k.local.set(STOPPED_KEY, stopped).catch(() => null);
        if (!isSysPath(segs) && k.trust && typeof k.trust.clearPathTags === "function") {
          await k.trust.clearPathTags(segs).catch(() => null);
        }
      }
    }
    invalidate(s, nodeKey, "report");
  }
  async function handleMyReportAnswer(k, s, nodeKey, matterPathKey, rec) {
    if (!rec || !rec.hash) return;
    const mClaims = await k.ledger.at(matterPathKey.split("\n")).catch(() => []);
    let mLatest = null;
    for (const c of mClaims) if (c.hash && (!mLatest || c.ts > mLatest.ts)) mLatest = c;
    if (!mLatest) return;
    const mDoc = await k.blobs.getJSON(mLatest.hash).catch(() => null);
    if (!mDoc || mDoc.kind !== REPORT_KIND) return;
    const aDoc = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!aDoc || !aDoc.act || aDoc.undone) return;
    const hashFact = Array.isArray(mDoc.facts) ? mDoc.facts.find((f) => f && f.k === "hash") : null;
    await applyLocalReportAct(k, s, nodeKey.split("\n"), String(aDoc.act), hashFact ? String(hashFact.v || "") : "");
  }

  // ---- reports: one matter per person & node (kind 'about.report') --------------------------
  async function readReportData(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    const hit = s.reportCache.get(key);
    if (hit) return hit;
    const askBase = [...segs, ASK];
    const latestAsk = new Map();
    const myAnsByMatter = new Map();
    await k.ledger.each(askBase, (c) => {
      const ps = String(c.path || "").split("\n");
      if (ps.length === askBase.length + 1) {
        const mk = ps.join("\n");
        const prev = latestAsk.get(mk);
        if (!prev || c.ts > prev.ts) latestAsk.set(mk, Object.assign({}, c, { segs: ps }));
      } else if (ps.length === askBase.length + 3 && ps[askBase.length + 1] === ANS && lc(ps[askBase.length + 2]) === s.mePub && lc(c.pub) === s.mePub) {
        const mk = ps.slice(0, askBase.length + 1).join("\n");
        const prev = myAnsByMatter.get(mk);
        if (!prev || c.ts > prev.ts) myAnsByMatter.set(mk, c);
      }
    }).catch(() => {});
    const byPub = new Map();
    let myAns = null;
    for (const [mk, c] of latestAsk.entries()) {
      if (!c.hash) continue;
      const doc = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!doc || typeof doc !== "object" || doc.kind !== REPORT_KIND) continue;
      const pub = lc(c.pub);
      if (!PUB_RE.test(pub)) continue;
      const facts = Array.isArray(doc.facts) ? doc.facts : [];
      const en = (v) => (v && typeof v === "object" ? v.en : v);
      const whyF = facts.find((f) => f && String(en(f.k)).toLowerCase() === "why");
      const hashF = facts.find((f) => f && /^(hash|version)$/i.test(String(en(f.k))));
      const why = str(whyF ? en(whyF.v) : "", 80);
      const hash = lc(hashF ? hashF.v : "");
      let ans = null;
      const ac = myAnsByMatter.get(mk);
      if (ac && ac.hash) {
        const ad = await k.blobs.getJSON(ac.hash).catch(() => null);
        if (ad && ad.act && !ad.undone) ans = { act: String(ad.act), ts: Number(ad.ts) || ac.ts || 0 };
      }
      if (!ans && L() && L().Matter && typeof L().Matter._state === "function") {
        const ms = L().Matter._state(k);
        const slot = ms && ms.ix ? ms.ix.pathToSlot.get(mk) : undefined;
        const ma = slot !== undefined ? ms.ix.mineAns.get(slot) : null;
        if (ma && ma.act) ans = { act: String(ma.act), ts: Number(ma.ts) || 0 };
      }
      if (ans && (!myAns || ans.ts >= myAns.ts)) myAns = ans;
      const prev = byPub.get(pub);
      if (!prev || c.ts > prev.ts) {
        byPub.set(pub, { id: c.segs[askBase.length], path: c.segs, pub, why, hash, ts: c.ts, answered: !!ans });
      }
    }
    const entry = { byPub, myAns };
    s.reportCache.set(key, entry);
    return entry;
  }
  function computeReports(entry, flow, mePub, hidden, stopped, nodeKey) {
    const byWhy = new Map();
    let open = 0, heads = 0, trustW = 0, trustN = 0, meW = 0;
    for (const [pub, r] of entry.byPub.entries()) {
      heads++;
      if (!r.answered) open++;
      const w = flowWeight(flow, pub);
      if (w > 0) { trustW += w; trustN++; if (pub === mePub) meW = w; }
      if (r.why) {
        let wb = byWhy.get(r.why);
        if (!wb) { wb = { heads: 0, w: 0, n: 0 }; byWhy.set(r.why, wb); }
        wb.heads++;
        if (w > 0) { wb.w += w; wb.n++; }
      }
    }
    const denom = graphNonMeTotal(flow) + meW;
    const toShare = (w) => (denom > 0 && w > 0 ? roundN(Math.min(1, w / denom), 4) : 0);
    const why = {};
    for (const [id, wb] of byWhy.entries()) why[id] = { heads: wb.heads, trust: { share: toShare(wb.w), n: wb.n } };
    return {
      open,
      mine: entry.myAns ? entry.myAns.act : null,
      heads,
      reported: entry.byPub.has(mePub),
      hidden: Object.prototype.hasOwnProperty.call(hidden, nodeKey),
      stopped: Object.prototype.hasOwnProperty.call(stopped, nodeKey),
      trust: { share: toShare(trustW), n: trustN },
      why,
    };
  }
  async function report(k, p) {
    const o = obj(p);
    const segs = checkNodePath(o.path, false);
    const why = str(o.why, 80);
    if (!why) throw new Error("report requires why");
    const text = str(o.text, 1000);
    let hash = "";
    if (o.hash != null && String(o.hash).trim()) {
      hash = lc(o.hash);
      if (!HASH_RE.test(hash)) throw new Error("invalid hash");
    } else {
      const best = await k.trust.best(segs).catch(() => null);
      hash = (best && best.hash) || "";
    }
    if (!k._svc || !k._svc.has("matter")) throw new Error("matter service unavailable");
    const me = lc(k.id.pubHex);
    const cur = await readReportData(k, segs);
    const existing = cur.byPub.get(me);
    let same = 1;
    for (const [pub, r] of cur.byPub.entries()) if (pub !== me && r.why === why) same++;
    const body = {
      kind: REPORT_KIND,
      text: text || { en: (segs[segs.length - 1]) + ": " + why, "zh-tw": segs[segs.length - 1] + "：" + String(obj(o.label)["zh-tw"] || why).slice(0, 80), "zh-cn": segs[segs.length - 1] + "：" + String(obj(o.label)["zh-cn"] || why).slice(0, 80) },
      facts: [
        { k: { en: "Why", "zh-tw": "原因", "zh-cn": "原因" }, v: obj(o.label).en === why ? { en: why, "zh-tw": str(o.label["zh-tw"] || why, 80), "zh-cn": str(o.label["zh-cn"] || why, 80) } : why, t: "text" },
        { k: { en: "About", "zh-tw": "關於", "zh-cn": "关于" }, v: segs, t: "path" },
        { k: { en: "Said the same", "zh-tw": "同樣說法", "zh-cn": "同样说法" }, v: same, t: "num", u: "" },
        { k: { en: "Version", "zh-tw": "版本", "zh-cn": "版本" }, v: hash, t: "text" },
      ],
      acts: [
        { id: "hide", label: { en: "Hide for me", "zh-tw": "為我隱藏", "zh-cn": "为我隐藏" } },
        { id: "stop", label: { en: "Do not pass on", "zh-tw": "不再傳遞", "zh-cn": "不再传递" } },
        { id: "fine", label: { en: "Fine", "zh-tw": "無礙", "zh-cn": "无碍" } },
      ],
      group: groupKey(REPORT_KIND, segs),
      weight: 1,
    };
    let id, path;
    if (existing) {
      id = existing.id;
      path = existing.path.slice();
      await k.db.writeJSON(path, Object.assign({ v: "eus.matter/1" }, body));
    } else {
      const raised = await k.call("matter.raise", [body, { at: segs }]);
      id = raised.id;
      path = raised.path;
    }
    const s = st(k);
    invalidate(s, keyOf(segs), "report");
    const [flow, fresh, hidden, stopped] = await Promise.all([
      getFlow(k), readReportData(k, segs),
      loadLocalMap(k, s, "hidden", HIDDEN_KEY), loadLocalMap(k, s, "stopped", STOPPED_KEY),
    ]);
    const summary = computeReports(fresh, flow, me, hidden, stopped, keyOf(segs));
    return { id, path, at: segs, group: body.group, why, hash, same, heads: summary.heads, trust: summary.trust };
  }

  // ---- propose: open talk thread + 'about.version' matter (never endorses for anyone) -------
  async function propose(k, p) {
    const o = obj(p);
    const segs = checkNodePath(o.path, false);
    if (isSysPath(segs)) throw new Error("system code keeps its own way");
    const hash = lc(o.hash);
    if (!HASH_RE.test(hash)) throw new Error("propose requires a 64-hex hash");
    if (!k._svc || !k._svc.has("topic") || !k._svc.has("matter")) throw new Error("topic and matter services required");
    const [rawClaims, best] = await Promise.all([
      k.ledger.at(segs).catch(() => []),
      k.trust.best(segs).catch(() => null),
    ]);
    const claims = (window.LT && LT.Cosign && typeof LT.Cosign.filterClaims === "function")
      ? await LT.Cosign.filterClaims(k, segs, rawClaims).catch(() => rawClaims)
      : rawClaims;
    let author = lc(k.id.pubHex), firstTs = Infinity, metaHash = "", metaTs = -1;
    for (const c of claims) {
      if (c.hash !== hash) continue;
      if (c.ts < firstTs) { firstTs = c.ts; author = lc(c.pub); }
      if (c.meta && c.ts >= metaTs) { metaTs = c.ts; metaHash = c.meta; }
    }
    const meta = metaHash ? obj(await k.blobs.getJSON(metaHash).catch(() => null)) : {};
    let size = Number(meta.size) || 0;
    if (!size) {
      const raw = await k.blobs.get(hash).catch(() => null);
      if (raw) size = raw.length;
    }
    const fromHash = (best && best.hash && best.hash !== hash) ? best.hash : (meta.base ? lc(meta.base) : "");
    const verLabel = str(meta.version, 40) || hash.slice(0, 12);
    const text = str(o.text, 4000) || ("Propose version " + verLabel);
    const talkPost = await k.call("topic.post", {
      kind: "note", about: segs, subject: ("Version " + verLabel).slice(0, 80), text,
    });
    const matterBody = {
      kind: VERSION_KIND,
      text: (segs[segs.length - 1] + " " + verLabel + ": " + text).slice(0, 2000),
      facts: [
        { k: "from", v: fromHash, t: "text" },
        { k: "to", v: hash, t: "text" },
        { k: "size", v: size, t: "num", u: "B" },
        { k: "author", v: author, t: "person" },
      ],
      acts: [
        {
          id: "back",
          label: { en: "Back version", "zh-tw": "支持此版", "zh-cn": "支持此版" },
          does: { op: "db.set", params: { path: segs, hash, meta: metaHash }, how: "keep" },
        },
        { id: "stay", label: { en: "Stay", "zh-tw": "維持現版", "zh-cn": "维持现版" } },
        { id: "later", label: { en: "Later", "zh-tw": "稍後再看", "zh-cn": "稍后再看" } },
      ],
      group: groupKey(VERSION_KIND, segs),
      link: talkPost && talkPost.path ? [talkPost.path] : undefined,
      weight: 1,
    };
    const raised = await k.call("matter.raise", [matterBody, { at: segs }]);
    invalidate(st(k), keyOf(segs), "meta");
    return {
      path: segs, hash, from: fromHash, size, author,
      talk: talkPost ? talkPost.path : null,
      matter: raised.path, id: raised.id,
    };
  }

  // ---- talk / rounds / meta / versions readers ----------------------------------------------
  const POST_RE = /^\d{14}-[0-9a-f]{12}-[0-9a-z]{4}$/;
  const isPostSeg = (seg) => POST_RE.test(String(seg || ""));
  const postTs = (seg) => Number(String(seg || "").slice(0, 14)) || 0;

  async function readTalkData(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    const hit = s.talkCache.get(key);
    if (hit) return hit;
    const base = [...segs, TALK];
    const ids = (await k.ledger.childrenOf(base).catch(() => [])).filter(isPostSeg).sort();
    const last = ids.length ? postTs(ids[ids.length - 1]) : 0;
    const entry = { n: ids.length, last };
    s.talkCache.set(key, entry);
    return entry;
  }

  async function readOpenRounds(k, segs) {
    const R = L() && L().Round;
    if (!R || typeof R._state !== "function") return [];
    const rs = R._state(k);
    if (rs.ready) await rs.ready.catch(() => null);
    const target = keyOf(segs);
    const now = Date.now();
    const out = [];
    for (const entry of rs.rounds.values()) {
      if (keyOf(entry.at) !== target) continue;
      const rk = keyOf(entry.path);
      if (rs.results.has(rk)) continue;
      if (entry.doc.opens && now < entry.doc.opens) continue;
      if (entry.doc.closes && now > entry.doc.closes) continue;
      out.push({
        path: entry.path.slice(),
        id: entry.id,
        title: entry.doc.title,
        state: entry.doc.live ? "live" : "open",
        opens: entry.doc.opens || 0,
        closes: entry.doc.closes || 0,
        items: Array.isArray(entry.doc.agenda) ? entry.doc.agenda.length : 0,
        talk: entry.doc.talk ? entry.doc.talk.slice() : null,
      });
    }
    out.sort((a, b) => (b.opens || 0) - (a.opens || 0));
    return out;
  }

  async function readMetaAndVersions(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    const hit = s.metaCache.get(key);
    if (hit) return hit;
    const isHub = segs[0] === "hub" && segs.length >= 2;
    const meta = k.db && k.db.meta ? obj(await k.db.meta(segs).catch(() => null)) : {};
    let title = str(meta.name || meta.title || segs[segs.length - 1], 120);
    let kind = str(meta.kind || "", 40);
    if (isHub && !kind && L() && L().Node && typeof L().Node.nodeOf === "function") {
      const nd = await L().Node.nodeOf(k, segs).catch(() => null);
      if (nd) { title = nd.name || title; kind = nd.kind || kind; }
    }
    let versions = null;
    if (isHub && k._svc && k._svc.has("pkg")) {
      const vs = await k.call("pkg.versions", { path: segs }).catch(() => null);
      if (vs) {
        versions = {
          main: vs.main,
          rising: (vs.rising || []).map((r) => {
            const row = { hash: r.hash, version: r.version, votes: r.votes, recent: r.recent };
            if (r.settled !== undefined) row.settled = r.settled;
            return row;
          }),
          n: Array.isArray(vs.versions) ? vs.versions.length : 0,
        };
      }
    }
    const entry = { title, kind, versions };
    s.metaCache.set(key, entry);
    return entry;
  }

  function flowTag(k, flow) {
    const ep = k.trust ? k.trust.stanceEpoch : 0;
    const cnt = flow ? flow.count : 0;
    const w0 = flow && flow.weight && flow.weight.length > 1 ? flow.weight[1] : 0;
    return ep + "|" + cnt + "|" + w0;
  }

  async function buildFull(k, segs, flow) {
    const s = st(k);
    const key = keyOf(segs);
    const [metaV, rateD, talkD, repD, rounds, hidden, stopped] = await Promise.all([
      readMetaAndVersions(k, segs),
      readRateData(k, segs),
      readTalkData(k, segs),
      readReportData(k, segs),
      readOpenRounds(k, segs),
      loadLocalMap(k, s, "hidden", HIDDEN_KEY),
      loadLocalMap(k, s, "stopped", STOPPED_KEY),
    ]);
    const rateS = computeRate(rateD, flow, s.mePub);
    const repS = computeReports(repD, flow, s.mePub, hidden, stopped, key);
    return {
      path: segs,
      title: metaV.title,
      kind: metaV.kind,
      rate: rateS,
      talk: talkD,
      reports: repS,
      versions: metaV.versions,
      rounds,
    };
  }
  function toShort(full) {
    return {
      path: full.path,
      title: full.title,
      kind: full.kind,
      rate: full.rate,
      talk: full.talk,
      reports: {
        open: full.reports.open,
        mine: full.reports.mine,
        heads: full.reports.heads,
        hidden: full.reports.hidden,
        stopped: full.reports.stopped,
        trust: full.reports.trust,
      },
      versions: full.versions ? {
        main: full.versions.main ? full.versions.main.hash : null,
        rising: full.versions.rising.length,
        n: full.versions.n,
      } : null,
      rounds: full.rounds.length,
    };
  }

  async function get(k, p) {
    const s = st(k);
    await flushInFlight(s);
    const segs = checkNodePath(obj(p).path || p, true);
    const flow = await getFlow(k);
    const full = await buildFull(k, segs, flow);
    s.summaryCache.set(keyOf(segs), { tag: flowTag(k, flow), v: toShort(full) });
    return full;
  }

  async function many(k, p) {
    const s = st(k);
    await flushInFlight(s);
    const list = Array.isArray(obj(p).paths) ? obj(p).paths.slice(0, 200) : [];
    if (!list.length) return [];
    const flow = await getFlow(k);
    const tag = flowTag(k, flow);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let segs;
      try { segs = checkNodePath(list[i], true); } catch { continue; }
      const key = keyOf(segs);
      const hit = s.summaryCache.get(key);
      if (hit && hit.tag === tag) { out.push(hit.v); continue; }
      const full = await buildFull(k, segs, flow);
      const short = toShort(full);
      s.summaryCache.set(key, { tag, v: short });
      out.push(short);
    }
    return out;
  }

  async function syncBulkReportAnswer(k, s, atSegs) {
    if (!atSegs || !atSegs.length) return;
    const key = keyOf(atSegs);
    invalidate(s, key, "report");
    const rep = await readReportData(k, atSegs);
    if (rep.myAns && rep.myAns.act) {
      let hash = "";
      for (const r of rep.byPub.values()) if (r.hash) { hash = r.hash; break; }
      await applyLocalReportAct(k, s, atSegs, rep.myAns.act, hash);
    }
  }

  /** The rule a path settles by, applied to the one verdict. Rules are few; days pass, so they are looked at again hourly. */
  async function applyRule(k, segs) {
    const T = k.trust, src = "settle:" + keyOf(segs); if (!T || !T.keep || isSysPath(segs)) return;
    const r = await standing(k, { path: segs }).catch(() => null), v = r && r.settle ? r.versions.find((x) => x.settled) : null;
    if (r && r.settle) st(k).ruled.add(keyOf(segs)); else st(k).ruled.delete(keyOf(segs));
    if (!v) return T.keep(src, null);
    const c = (await k.ledger.at(segs).catch(() => [])).filter((x) => x.hash === v.hash && x.meta).sort((a, b) => b.ts - a.ts)[0];
    T.keep(src, { path: segs, hash: v.hash, meta: (c && c.meta) || "" });
  }
  function mount(k) {
    const s = st(k);
    const due = new Map(), rule = (key) => { clearTimeout(due.get(key)); const t = setTimeout(() => { due.delete(key); applyRule(k, key.split("\n")).catch(() => {}); }, 60); if (t && t.unref) t.unref(); due.set(key, t); };
    if (k.ledger && k.ledger.each) k.ledger.each("", (c) => { if (c.hash && c.path && c.path.endsWith("\n" + SETTLE)) rule(c.path.slice(0, -(SETTLE.length + 1))); }).catch(() => {});
    const hourly = setInterval(() => { for (const key of s.ruled) rule(key); }, 3600000); if (hourly && hourly.unref) hourly.unref(); s.unwatch.push(() => clearInterval(hourly));
    if (k.db && k.db.watch) {
      s.unwatch.push(k.db.watch("", (path, pub, rec) => {
        if (!path) return;
        const ps = String(path);
        const ri = ps.indexOf("\n" + RATE + "\n");
        if (ri >= 0) { invalidate(s, ps.slice(0, ri), "rate"); return; }
        const ti = ps.indexOf("\n" + TALK + "\n");
        if (ti >= 0) { invalidate(s, ps.slice(0, ti), "talk"); return; }
        if (ps.endsWith("\n" + SETTLE)) { invalidate(s, ps.slice(0, -(SETTLE.length + 1)), "settle"); rule(ps.slice(0, -(SETTLE.length + 1))); return; }
        if (s.ruled.has(ps)) rule(ps);
        const ai = ps.indexOf("\n" + ASK + "\n");
        if (ai >= 0) {
          const nodeKey = ps.slice(0, ai);
          invalidate(s, nodeKey, "report");
          const ansIdx = ps.indexOf("\n" + ANS + "\n", ai + ASK.length + 2);
          if (ansIdx >= 0 && lc(pub) === s.mePub) {
            trackInFlight(s, handleMyReportAnswer(k, s, nodeKey, ps.slice(0, ansIdx), rec).catch(() => {}));
          }
          return;
        }
        const rdi = ps.indexOf("\n.round\n");
        if (rdi >= 0) { s.summaryCache.delete(ps.slice(0, rdi)); return; }
        if (s.metaCache.has(ps) || s.summaryCache.has(ps)) invalidate(s, ps, "meta");
      }));
    }
    if (k.on) {
      k.on("identity", () => { for (const f of s.unwatch) try { f(); } catch {} S.delete(k); });
      k.on("bond", () => { s.summaryCache.clear(); });
      k.on("matter", (ev) => {
        if (ev && ev.t === "out" && Array.isArray(ev.at) && ev.at.length) {
          trackInFlight(s, syncBulkReportAnswer(k, s, ev.at).catch(() => {}));
        }
      });
    }
    k.svc("about", {
      rate: (p) => rate(k, p),
      get: (p) => get(k, p),
      many: (p) => many(k, p),
      report: (p) => report(k, p),
      propose: (p) => propose(k, p),
      standing: (p) => standing(k, p),
      settle: (p) => (obj(p).rule === undefined ? settleOf(k, checkNodePath(obj(p).path || p, true)) : settle(k, p)),
    }, {
      _hint: "per-path ratings, reports, version proposals, and settle standing on any path",
      rate: { hint: "sign own rating 1..5 or null to remove at <path>/.rate/<me> {path, v}", sig: "<json>" },
      get: { hint: "summary of a path: title, kind, rate (all + trust), talk, reports, versions, open rounds {path}", sig: "<json>", readOnly: true },
      many: { hint: "short summary for a list of paths {paths}", sig: "<json>", readOnly: true },
      report: { hint: "raise or update own report matter at node {path, why, text?, hash?}", sig: "<json>" },
      propose: { hint: "open talk thread + 'about.version' matter for a hash {path, hash, text?}", sig: "<json>" },
      settle: { hint: "how a version of this settles: read {path}, or say {path, rule: {pass: 'half'|'two-thirds'|{share}, min, days}|null}", sig: "<json>" },
      standing: { hint: "version standing against <path>/.settle {path}", sig: "<json>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    About: { mount, rate, get, many, report, propose, standing, normSettle, isSysPath, _state: st },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/about.js", __lt_core_about);
})();
