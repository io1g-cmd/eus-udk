// core/like.js — local, explainable per-device learner of how THIS person answers matters.
// Pure additive counts per epoch bucket in activity/<me>/sense/<deviceId>, so every device of
// one identity merges cleanly in any order and undo subtracts cleanly. Never knows an app or kind.
(function __lt_core_like() {
  const MAX_BYTES = 256 * 1024;
  const SOFT_BYTES = 236 * 1024;
  const MIN_EXAMPLES = 8;
  const HIT_MAX = 200;
  const EPOCH_MS = 3600000; // 1-hour epoch buckets: crisp habit shift + exact multi-device merge
  const HALF_LIFE_N = 16;
  const HALF_LIFE_EPOCHS = 24 * 120; // mild 120-day time decay alongside count half-life
  const PRIOR_ALPHA = 2.0;
  const SMOOTH_M = 4.5;
  const DAMP_EXP = 0.65;
  const MAX_FACTS = 32;
  const MAX_TAGS = 8;
  const MAX_ACTS = 12;
  const SHORT_TEXT_MAX = 64;
  const FLUSH_MS = 1500;
  const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  const nil = () => Object.create(null);
  const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };

  function safeKey(s, max) {
    if (typeof s !== "string" && typeof s !== "number") return "";
    const t = String(s).trim().slice(0, max || 80);
    if (!t || BAD_KEYS.has(t) || t.includes("\0")) return "";
    return t;
  }

  function plainLabel(v) {
    if (typeof v === "string") return v.trim().slice(0, 120);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const pick = v.en || v["zh-tw"] || v["zh-cn"] || Object.values(v).find((x) => typeof x === "string");
      return typeof pick === "string" ? pick.trim().slice(0, 120) : "";
    }
    return "";
  }

  function cleanSignedLabel(v) {
    if (typeof v === "string") return v.trim().slice(0, 80);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = {};
      let n = 0;
      for (const [lang, val] of Object.entries(v)) {
        if (n >= 8 || BAD_KEYS.has(lang) || typeof val !== "string") continue;
        out[lang.slice(0, 16)] = val.trim().slice(0, 80);
        n++;
      }
      if (n) return out;
    }
    return "";
  }

  function hash8(str) {
    let h = 0x811c9dc5;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }

  function utf8Bytes(str) {
    if (typeof Buffer !== "undefined") return Buffer.byteLength(str, "utf8");
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str).length;
    return str.length * 2;
  }

  function toSegs(p) {
    const raw = Array.isArray(p) ? p : (typeof p === "string" ? p.split(/[\n/]/) : []);
    const out = [];
    for (const seg of raw) {
      const s = safeKey(seg, 64);
      if (!s || s === "." || s === ".." || s.includes("/") || s.includes("\n")) continue;
      out.push(s);
      if (out.length >= 6) break;
    }
    return out;
  }

  function realmKey(at) {
    const segs = toSegs(at);
    if (!segs.length) return "";
    return segs.slice(0, Math.min(3, segs.length)).join("/");
  }

  function epochOf(ts) {
    const n = Number(ts);
    const t = Number.isFinite(n) && n > 0 && n < 8e15 ? n : Date.now();
    return Math.floor(t / EPOCH_MS);
  }

  function logBucket(x) {
    if (x === 0) return "0";
    const sign = x < 0 ? "-" : "";
    const ax = Math.abs(x);
    if (!Number.isFinite(ax) || ax === 0) return "0";
    const b = Math.max(-12, Math.min(24, Math.floor(Math.log10(ax) * 2)));
    return sign + String(b);
  }

  function shareBucket(pct) {
    const p = Math.max(0, Math.min(100, pct));
    if (p < 10) return "0";
    if (p < 35) return "1";
    if (p < 65) return "2";
    if (p < 85) return "3";
    return "4";
  }

  function extractFeatures(matter, acts, sense, tsIn) {
    const m = obj(matter) || {};
    const sn = obj(sense);
    const out = [];
    const seen = new Set();
    const push = (key, group, kLabel, vLabel) => {
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ key, group, k: kLabel, v: String(vLabel == null ? "" : vLabel).slice(0, 60) });
    };

    // 1. Hop bucket of asker
    const asker = (sn && obj(sn.asker)) || obj(m.from);
    if (asker && typeof asker.hop === "number" && Number.isFinite(asker.hop)) {
      const h = Math.floor(asker.hop);
      const b = h < 0 ? "none" : (h >= 3 ? "3+" : String(h));
      const vr = h < 0 ? "no link" : h === 0 ? "me" : h === 1 ? "1 hop" : (b + " hops");
      push("h:" + b, "hop", { en: "Asker", "zh-tw": "連繫", "zh-cn": "联系" }, vr);
    }

    // 2. Asker tags (correlated group)
    const from = obj(m.from);
    if (from && Array.isArray(from.tags)) {
      let nTag = 0;
      for (const rawT of from.tags) {
        if (nTag >= MAX_TAGS) break;
        const t = safeKey(rawT, 32).toLowerCase();
        if (!t || t.startsWith("p:")) continue;
        push("t:" + t, "tag", { en: "Asker tag", "zh-tw": "提出者的圈子", "zh-cn": "提出者的圈子" }, t);
        nTag++;
      }
      if (nTag === 0) push("t:_none", "tag", { en: "Asker tag", "zh-tw": "提出者的圈子", "zh-cn": "提出者的圈子" }, "none");
    }

    // 3. Matter facts: numeric log bucket, was->v direction, bool, short text hash
    if (Array.isArray(m.facts)) {
      const limit = Math.min(m.facts.length, MAX_FACTS);
      for (let i = 0; i < limit; i++) {
        const f = obj(m.facts[i]);
        if (!f) continue;
        const kPlain = plainLabel(f.k);
        if (!kPlain) continue;
        const kSigned = cleanSignedLabel(f.k) || kPlain;
        const fk = hash8(kPlain.toLowerCase());
        const grp = "fact:" + fk;
        const unit = typeof f.u === "string" ? f.u.trim().slice(0, 16) : plainLabel(f.u).slice(0, 16);
        const ft = typeof f.t === "string" ? f.t : "";

        const numVal = (ft === "num" || ft === "tp" || typeof f.v === "number") ? Number(f.v) : NaN;
        if (Number.isFinite(numVal) && (ft === "num" || ft === "tp" || typeof f.v === "number")) {
          const lb = logBucket(numVal);
          const vShow = unit ? (numVal + " " + unit) : String(numVal);
          push("n:" + fk + ":" + lb, grp, kSigned, vShow);
        } else if (ft === "bool" || typeof f.v === "boolean") {
          const bv = !!f.v;
          push("b:" + fk + ":" + (bv ? "1" : "0"), grp, kSigned, bv ? "true" : "false");
        } else {
          const rawS = Array.isArray(f.v) ? f.v.slice(0, 8).map(String).join("/") : (typeof f.v === "object" && f.v ? plainLabel(f.v) : String(f.v == null ? "" : f.v));
          const sv = rawS.trim();
          if (sv.length >= 1 && sv.length <= SHORT_TEXT_MAX) {
            push("s:" + fk + ":" + hash8(sv.toLowerCase()), grp, kSigned, sv.slice(0, 40));
          }
        }

        if (f.was !== undefined && f.was !== null) {
          const wNum = Number(f.was);
          const vNum = Number(f.v);
          if (Number.isFinite(wNum) && Number.isFinite(vNum) && typeof f.was !== "boolean" && typeof f.v !== "boolean") {
            const dir = vNum > wNum ? "up" : (vNum < wNum ? "dn" : "eq");
            const sym = dir === "up" ? "↑" : (dir === "dn" ? "↓" : "=");
            push("d:" + fk + ":" + dir, grp, kSigned, sym + " " + wNum + " → " + vNum);
          } else {
            const ws = String(f.was).trim().slice(0, SHORT_TEXT_MAX);
            const vs = String(f.v == null ? "" : f.v).trim().slice(0, SHORT_TEXT_MAX);
            const dir = ws === vs ? "eq" : "ch";
            push("d:" + fk + ":" + dir, grp, kSigned, dir === "eq" ? "unchanged" : "changed");
          }
        }
      }
    }

    // 4. Trust share bucket per act + near (optional sense output)
    const actList = Array.isArray(acts) ? acts : (Array.isArray(m.acts) ? m.acts : []);
    const actLabels = nil();
    for (const a of actList.slice(0, MAX_ACTS)) {
      const ao = obj(a);
      const id = safeKey(ao ? ao.id : a, 48);
      if (id) actLabels[id] = (ao && plainLabel(ao.label)) || id;
    }
    if (sn && Array.isArray(sn.acts) && sn.acts.length) {
      const vals = [];
      for (const sa of sn.acts.slice(0, MAX_ACTS)) {
        const o = obj(sa);
        if (!o) continue;
        const id = safeKey(o.id, 48);
        const sh = Number(o.share);
        if (!id || !Number.isFinite(sh) || sh < 0) continue;
        vals.push({ id, sh });
      }
      const sumSh = vals.reduce((acc, x) => acc + x.sh, 0);
      const maxSh = vals.reduce((acc, x) => Math.max(acc, x.sh), 0);
      const scale = (maxSh <= 1 && sumSh > 0 && sumSh <= 1.05 && vals.some((x) => x.sh > 0 && x.sh < 1)) ? 100 : 1;
      for (const { id, sh } of vals) {
        const pct = Math.max(0, Math.min(100, sh * scale));
        push("r:" + id + ":" + shareBucket(pct), "sense", { en: "Trust share", "zh-tw": "信任佔比", "zh-cn": "信任占比" }, (actLabels[id] || id) + " " + Math.round(pct) + "%");
      }
    }
    if (sn && Array.isArray(sn.near)) {
      for (const nr of sn.near.slice(0, MAX_ACTS)) {
        const o = obj(nr);
        if (!o) continue;
        const id = safeKey(o.act || o.id, 48);
        const n = Number(o.n), of = Number(o.of);
        if (!id || !Number.isFinite(n) || !Number.isFinite(of) || of <= 0) continue;
        const ratio = Math.max(0, Math.min(1, n / of));
        const b = ratio >= 0.5 ? "hi" : "lo";
        push("q:" + id + ":" + b, "sense", { en: "Linked to asker", "zh-tw": "與提出者互相認識", "zh-cn": "与提出者互相认识" }, (actLabels[id] || id) + " " + Math.round(ratio * 100) + "%");
      }
    }

    // 5. Weight
    if (m.weight !== undefined && m.weight !== null) {
      const wn = Number(m.weight);
      if (Number.isFinite(wn)) {
        const w = Math.max(0, Math.min(3, Math.floor(wn)));
        push("w:" + w, "weight", { en: "Weight", "zh-tw": "要緊程度", "zh-cn": "要紧程度" }, String(w));
      }
    }

    // 6. Hour bucket
    const ts = Number(tsIn !== undefined ? tsIn : m.ts);
    if (Number.isFinite(ts) && ts > 0 && ts < 8e15) {
      const hr = new Date(ts).getHours();
      const hb = Math.floor(hr / 6);
      const hLab = ["00:00–06:00", "06:00–12:00", "12:00–18:00", "18:00–24:00"][hb] || "00:00–06:00";
      push("c:" + hb, "hour", { en: "Time of day", "zh-tw": "時段", "zh-cn": "时段" }, hLab);
    }

    return out;
  }

  function emptyDoc(dev) {
    return { v: 1, dev: safeKey(dev, 64) || "d0", ts: 0, k: nil(), r: nil() };
  }

  function sanitizeScope(raw, keepHits) {
    const sc = obj(raw);
    if (!sc) return null;
    const eRaw = obj(sc.e);
    const e = nil();
    let hasE = false;
    if (eRaw) {
      for (const epKey of Object.keys(eRaw)) {
        if (BAD_KEYS.has(epKey) || !/^-?\d{1,12}$/.test(epKey)) continue;
        const b = obj(eRaw[epKey]);
        if (!b) continue;
        const bn = Math.floor(Number(b.n));
        if (!Number.isFinite(bn) || bn <= 0) continue;
        const a = nil();
        const aRaw = obj(b.a);
        if (aRaw) {
          for (const ak of Object.keys(aRaw)) {
            const cak = safeKey(ak, 48);
            const av = Math.floor(Number(aRaw[ak]));
            if (cak && Number.isFinite(av) && av > 0) a[cak] = av;
          }
        }
        const f = nil();
        const fRaw = obj(b.f);
        if (fRaw) {
          for (const fk of Object.keys(fRaw)) {
            const cfk = safeKey(fk, 80);
            const fm = obj(fRaw[fk]);
            if (!cfk || !fm) continue;
            const fa = nil();
            let anyF = false;
            for (const ak of Object.keys(fm)) {
              const cak = safeKey(ak, 48);
              const fv = Math.floor(Number(fm[ak]));
              if (cak && Number.isFinite(fv) && fv > 0) { fa[cak] = fv; anyF = true; }
            }
            if (anyF) f[cfk] = fa;
          }
        }
        e[epKey] = { n: bn, a, f };
        hasE = true;
      }
    }
    const h = [];
    if (keepHits && Array.isArray(sc.h)) {
      for (const item of sc.h.slice(-HIT_MAX)) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const ts = Number(item[0]);
        const ok = item[1] ? 1 : 0;
        const id8 = safeKey(item[2] || "", 24);
        if (Number.isFinite(ts) && ts > 0) h.push([ts, ok, id8]);
      }
    }
    if (!hasE && !h.length) return null;
    const out = { e };
    if (keepHits) {
      const rk = realmKey(sc.r);
      if (rk) out.r = rk;
      if (h.length) out.h = h;
    }
    return out;
  }

  function sanitizeDoc(raw, fallbackDev) {
    const o = obj(raw);
    const doc = emptyDoc((o && o.dev) || fallbackDev);
    if (!o) return doc;
    doc.ts = Number.isFinite(Number(o.ts)) ? Number(o.ts) : 0;
    const kRaw = obj(o.k);
    if (kRaw) {
      for (const k of Object.keys(kRaw)) {
        const ck = safeKey(k, 96);
        if (!ck) continue;
        const sc = sanitizeScope(kRaw[k], true);
        if (sc) doc.k[ck] = sc;
      }
    }
    const rRaw = obj(o.r);
    if (rRaw) {
      for (const r of Object.keys(rRaw)) {
        const cr = realmKey(r);
        if (!cr) continue;
        const sc = sanitizeScope(rRaw[r], false);
        if (sc) doc.r[cr] = sc;
      }
    }
    return doc;
  }

  function applyScopeDelta(map, scopeKey, epStr, act, featKeys, sign, realmHint, hitEntry) {
    if (!scopeKey) return;
    let sc = map[scopeKey];
    if (!sc) {
      if (sign < 0) return;
      sc = { e: nil() };
      map[scopeKey] = sc;
    }
    if (sign > 0 && realmHint) sc.r = realmHint;
    let b = sc.e[epStr];
    if (!b) {
      if (sign < 0) return;
      b = { n: 0, a: nil(), f: nil() };
      sc.e[epStr] = b;
    }
    b.n += sign;
    const na = (b.a[act] || 0) + sign;
    if (na > 0) b.a[act] = na; else delete b.a[act];

    for (let i = 0; i < featKeys.length; i++) {
      const fk = featKeys[i];
      let fm = b.f[fk];
      if (!fm) {
        if (sign < 0) continue;
        fm = nil();
        b.f[fk] = fm;
      }
      const nf = (fm[act] || 0) + sign;
      if (nf > 0) fm[act] = nf; else delete fm[act];
      if (sign < 0 && !Object.keys(fm).length) delete b.f[fk];
    }

    if (hitEntry) {
      if (sign > 0) {
        if (!sc.h) sc.h = [];
        sc.h.push(hitEntry);
        if (sc.h.length > HIT_MAX) sc.h.splice(0, sc.h.length - HIT_MAX);
      } else if (sc.h && sc.h.length) {
        for (let i = sc.h.length - 1; i >= 0; i--) {
          if (sc.h[i][0] === hitEntry[0] && sc.h[i][2] === hitEntry[2]) {
            sc.h.splice(i, 1);
            break;
          }
        }
        if (!sc.h.length) delete sc.h;
      }
    }

    if (sign < 0) {
      if (b.n <= 0) delete sc.e[epStr];
      if (!Object.keys(sc.e).length && !(sc.h && sc.h.length)) delete map[scopeKey];
    }
  }

  function applyDelta(doc, rec, sign) {
    const epStr = String(rec.ep);
    if (rec.kind) applyScopeDelta(doc.k, rec.kind, epStr, rec.act, rec.featKeys, sign, rec.realm || "", rec.hitEntry || null);
    if (rec.realm) applyScopeDelta(doc.r, rec.realm, epStr, rec.act, rec.featKeys, sign, "", null);
  }

  function mergeScopeInto(dstMap, srcMap, keepHits) {
    for (const sk of Object.keys(srcMap)) {
      const src = srcMap[sk];
      let dst = dstMap[sk];
      if (!dst) { dst = { e: nil() }; dstMap[sk] = dst; }
      if (keepHits && src.r && !dst.r) dst.r = src.r;
      for (const epStr of Object.keys(src.e)) {
        const sb = src.e[epStr];
        let db = dst.e[epStr];
        if (!db) { db = { n: 0, a: nil(), f: nil() }; dst.e[epStr] = db; }
        db.n += sb.n;
        for (const ak of Object.keys(sb.a)) db.a[ak] = (db.a[ak] || 0) + sb.a[ak];
        for (const fk of Object.keys(sb.f)) {
          const sfm = sb.f[fk];
          let dfm = db.f[fk];
          if (!dfm) { dfm = nil(); db.f[fk] = dfm; }
          for (const ak of Object.keys(sfm)) dfm[ak] = (dfm[ak] || 0) + sfm[ak];
        }
      }
      if (keepHits && src.h && src.h.length) {
        if (!dst.h) dst.h = [];
        for (const it of src.h) dst.h.push(it);
      }
    }
  }

  function mergeDocs(docs) {
    const out = emptyDoc("merged");
    for (const d of docs) {
      if (!d) continue;
      if (d.k) mergeScopeInto(out.k, d.k, true);
      if (d.r) mergeScopeInto(out.r, d.r, false);
    }
    for (const sk of Object.keys(out.k)) {
      const sc = out.k[sk];
      if (sc.h && sc.h.length) {
        sc.h.sort((a, b) => (a[0] - b[0]) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
        if (sc.h.length > HIT_MAX) sc.h = sc.h.slice(sc.h.length - HIT_MAX);
      }
    }
    return out;
  }

  function countScope(sc) {
    if (!sc || !sc.e) return 0;
    let n = 0;
    for (const ep of Object.keys(sc.e)) n += sc.e[ep].n;
    return n;
  }

  function summarizeHits(h) {
    if (!Array.isArray(h) || !h.length) return { ok: 0, of: 0 };
    const start = Math.max(0, h.length - HIT_MAX);
    let ok = 0;
    for (let i = start; i < h.length; i++) if (h[i][1]) ok++;
    return { ok, of: h.length - start };
  }

  function predictFromDoc(merged, req) {
    const o = obj(req);
    if (!o || !merged) return null;
    const matter = obj(o.matter);
    if (!matter) return null;
    const rawActs = Array.isArray(o.acts) ? o.acts : (Array.isArray(matter.acts) ? matter.acts : []);
    const actIds = [];
    const seenA = new Set();
    for (const a of rawActs.slice(0, MAX_ACTS)) {
      const ao = obj(a);
      const id = safeKey(ao ? ao.id : a, 48);
      if (id && !seenA.has(id)) { seenA.add(id); actIds.push(id); }
    }
    if (!actIds.length) return null;

    const kind = safeKey(matter.kind, 96);
    const kindSc = kind ? merged.k[kind] : null;
    const nKind = countScope(kindSc);
    let activeSc = null;
    let nTotal = 0;
    let hit = kindSc ? summarizeHits(kindSc.h) : { ok: 0, of: 0 };

    if (nKind >= MIN_EXAMPLES) {
      activeSc = kindSc;
      nTotal = nKind;
    } else {
      const rk = realmKey(matter.at);
      const realmSc = rk ? merged.r[rk] : null;
      const nRealm = countScope(realmSc);
      if (nRealm >= MIN_EXAMPLES) {
        activeSc = realmSc;
        nTotal = nRealm;
      } else {
        return null;
      }
    }

    const eps = Object.keys(activeSc.e).map((k) => ({ key: k, num: Number(k), b: activeSc.e[k] }));
    if (!eps.length) return null;
    eps.sort((a, b) => b.num - a.num);
    const epMax = eps[0].num;

    const weighted = [];
    let cum = 0;
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i];
      const mid = cum + ep.b.n * 0.5;
      cum += ep.b.n;
      const w = Math.pow(0.5, mid / HALF_LIFE_N) * Math.pow(0.5, Math.max(0, epMax - ep.num) / HALF_LIFE_EPOCHS);
      if (w >= 1e-5) weighted.push({ b: ep.b, w });
    }

    const K = actIds.length;
    const Na = new Float64Array(K);
    let NA = 0;
    for (let i = 0; i < weighted.length; i++) {
      const { b, w } = weighted[i];
      for (let j = 0; j < K; j++) {
        const c = b.a[actIds[j]];
        if (c) { const cw = c * w; Na[j] += cw; NA += cw; }
      }
    }
    if (NA <= 0) return null;

    const pi = new Float64Array(K);
    const denomPrior = NA + K * PRIOR_ALPHA;
    for (let j = 0; j < K; j++) pi[j] = (Na[j] + PRIOR_ALPHA) / denomPrior;

    const feats = extractFeatures(matter, rawActs, o.sense, o.ts !== undefined ? o.ts : matter.ts);
    const groups = new Map();
    const seenFeats = [];

    for (let i = 0; i < feats.length; i++) {
      const ft = feats[i];
      const cf = new Float64Array(K);
      let cTot = 0;
      for (let e = 0; e < weighted.length; e++) {
        const fm = weighted[e].b.f[ft.key];
        if (!fm) continue;
        const w = weighted[e].w;
        for (let j = 0; j < K; j++) {
          const c = fm[actIds[j]];
          if (c) { const cw = c * w; cf[j] += cw; cTot += cw; }
        }
      }
      if (cTot <= 0) continue; // Unseen / made-up facts contribute exact zero

      const delta = new Float64Array(K);
      const denomF = cTot + SMOOTH_M;
      for (let j = 0; j < K; j++) {
        let d = Math.log((cf[j] + SMOOTH_M * pi[j]) / (denomF * pi[j]));
        if (Na[j] === 0 && d > 0) d = 0;
        delta[j] = d;
      }
      const item = { ft, delta };
      seenFeats.push(item);
      let grp = groups.get(ft.group);
      if (!grp) { grp = []; groups.set(ft.group, grp); }
      grp.push(item);
    }

    const grpVecs = [];
    let sumMu = 0, sumMu2 = 0;
    for (const items of groups.values()) {
      const inv = 1 / items.length;
      const v = new Float64Array(K);
      for (let i = 0; i < items.length; i++) {
        const d = items[i].delta;
        for (let j = 0; j < K; j++) v[j] += d[j] * inv;
      }
      let mn = Infinity, mx = -Infinity;
      for (let j = 0; j < K; j++) { if (v[j] < mn) mn = v[j]; if (v[j] > mx) mx = v[j]; }
      const mu = Math.max(0, mx - mn);
      sumMu += mu;
      sumMu2 += mu * mu;
      grpVecs.push(v);
    }

    const gEff = sumMu2 > 0 ? (sumMu * sumMu) / sumMu2 : 1;
    const damp = Math.pow(Math.max(1, gEff), -DAMP_EXP);

    const scores = new Float64Array(K);
    let maxS = -Infinity;
    for (let j = 0; j < K; j++) {
      let s = Math.log(pi[j]);
      for (let g = 0; g < grpVecs.length; g++) s += damp * grpVecs[g][j];
      scores[j] = s;
      if (s > maxS) maxS = s;
    }

    const probs = new Float64Array(K);
    let sumExp = 0;
    for (let j = 0; j < K; j++) { const e = Math.exp(scores[j] - maxS); probs[j] = e; sumExp += e; }
    const outActs = [];
    for (let j = 0; j < K; j++) outActs.push({ id: actIds[j], p: probs[j] / sumExp, _i: j });
    outActs.sort((a, b) => (b.p - a.p) || (a._i - b._i));

    const why = [];
    if (K >= 2) {
      for (let i = 0; i < seenFeats.length; i++) {
        const { ft, delta } = seenFeats[i];
        const mGrp = groups.get(ft.group).length;
        const wf = damp / mGrp;
        let sumD = 0;
        for (let j = 0; j < K; j++) sumD += delta[j];
        let bestPush = -Infinity, bestIdx = 0;
        for (let j = 0; j < K; j++) {
          const otherMean = (sumD - delta[j]) / (K - 1);
          const push = wf * (delta[j] - otherMean);
          if (push > bestPush) { bestPush = push; bestIdx = j; }
        }
        if (bestPush > 0.05) {
          why.push({ k: ft.k, v: ft.v, act: actIds[bestIdx], w: Math.round(bestPush * 1000) / 1000, _key: ft.key });
        }
      }
      why.sort((a, b) => (Math.abs(b.w) - Math.abs(a.w)) || (a._key < b._key ? -1 : a._key > b._key ? 1 : 0));
    }

    return {
      n: nTotal,
      acts: outActs.map(({ id, p }) => ({ id, p })),
      hit,
      why: why.slice(0, 4).map(({ k, v, act, w }) => ({ k, v, act, w })),
    };
  }

  function enforceCap(doc, maxBytes) {
    const cap = maxBytes || MAX_BYTES;
    const soft = Math.min(SOFT_BYTES, Math.floor(cap * 0.92));
    let json = JSON.stringify(doc);
    let bytes = utf8Bytes(json);
    if (bytes <= cap) return { bytes, evicted: 0 };

    let evicted = 0;
    // Pass 1: evict lowest-count feature entries deterministically
    const entries = [];
    for (const [isK, map] of [[0, doc.r], [1, doc.k]]) {
      for (const sk of Object.keys(map)) {
        const sc = map[sk];
        for (const ep of Object.keys(sc.e)) {
          const f = sc.e[ep].f;
          for (const fk of Object.keys(f)) {
            let tot = 0;
            for (const ak of Object.keys(f[fk])) tot += f[fk][ak];
            entries.push({ isK, sk, ep, epN: Number(ep), fk, tot });
          }
        }
      }
    }
    entries.sort((a, b) =>
      (a.tot - b.tot) || (a.epN - b.epN) || (a.isK - b.isK) ||
      (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0) || (a.fk < b.fk ? -1 : a.fk > b.fk ? 1 : 0)
    );
    for (let i = 0; i < entries.length && bytes > soft; ) {
      const end = Math.min(entries.length, i + 64);
      for (; i < end; i++) {
        const it = entries[i];
        const sc = (it.isK ? doc.k : doc.r)[it.sk];
        if (sc && sc.e[it.ep] && sc.e[it.ep].f[it.fk]) {
          delete sc.e[it.ep].f[it.fk];
          evicted++;
        }
      }
      json = JSON.stringify(doc);
      bytes = utf8Bytes(json);
    }

    // Pass 2: trim hit rings if still over cap
    if (bytes > cap) {
      for (const lim of [50, 10, 0]) {
        for (const sk of Object.keys(doc.k)) {
          const sc = doc.k[sk];
          if (sc.h && sc.h.length > lim) {
            if (lim === 0) delete sc.h;
            else sc.h = sc.h.slice(sc.h.length - lim);
            evicted++;
          }
        }
        json = JSON.stringify(doc);
        bytes = utf8Bytes(json);
        if (bytes <= soft) break;
      }
    }

    // Pass 3: evict oldest low-count epoch buckets deterministically
    if (bytes > cap) {
      const buckets = [];
      for (const [isK, map] of [[0, doc.r], [1, doc.k]]) {
        for (const sk of Object.keys(map)) {
          for (const ep of Object.keys(map[sk].e)) {
            buckets.push({ isK, sk, ep, epN: Number(ep), n: map[sk].e[ep].n });
          }
        }
      }
      buckets.sort((a, b) =>
        (a.epN - b.epN) || (a.n - b.n) || (a.isK - b.isK) ||
        (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0)
      );
      for (let i = 0; i < buckets.length && bytes > soft; i++) {
        const it = buckets[i];
        const map = it.isK ? doc.k : doc.r;
        const sc = map[it.sk];
        if (sc && sc.e[it.ep]) {
          delete sc.e[it.ep];
          if (!Object.keys(sc.e).length && !(sc.h && sc.h.length)) delete map[it.sk];
          evicted++;
        }
        if ((i & 15) === 15 || i === buckets.length - 1) {
          json = JSON.stringify(doc);
          bytes = utf8Bytes(json);
        }
      }
    }

    return { bytes, evicted };
  }

  function learnPair(myDoc, merged, req) {
    const o = obj(req);
    if (!o) return null;
    const matter = obj(o.matter);
    const act = safeKey(o.act, 48);
    if (!matter || !act) return null;
    const kind = safeKey(matter.kind, 96);
    const realm = realmKey(matter.at);
    if (!kind && !realm) return null;
    const rawTs = Number(o.ts !== undefined ? o.ts : matter.ts);
    const ts = Number.isFinite(rawTs) && rawTs > 0 && rawTs < 8e15 ? rawTs : Date.now();
    const ep = epochOf(ts);
    const acts = Array.isArray(o.acts) ? o.acts : (Array.isArray(matter.acts) ? matter.acts : []);

    // Predict-before-learn for hit record
    let hitEntry = null;
    if (kind && acts.length) {
      const pre = predictFromDoc(merged, { matter, acts, sense: o.sense, ts });
      if (pre && pre.acts && pre.acts.length) {
        const hitOk = pre.acts[0].id === act ? 1 : 0;
        const id8 = hash8(String(o.id || "") + ":" + ts + ":" + act);
        hitEntry = [ts, hitOk, id8];
      }
    }

    const featKeys = extractFeatures(matter, acts, o.sense, ts).map((x) => x.key);
    const prevTs = myDoc.ts || 0;
    const rec = { id: safeKey(o.id, 160), kind, realm, ep, act, featKeys, hitEntry, ts, prevTs };
    applyDelta(myDoc, rec, 1);
    if (merged && merged !== myDoc) applyDelta(merged, rec, 1);
    myDoc.ts = Math.max(prevTs, ts);
    return rec;
  }

  function unlearnPair(myDoc, merged, rec) {
    if (!rec) return false;
    applyDelta(myDoc, rec, -1);
    if (merged && merged !== myDoc) applyDelta(merged, rec, -1);
    if (rec.prevTs !== undefined && myDoc.ts === rec.ts) myDoc.ts = rec.prevTs;
    return true;
  }

  // ---- Kernel integration: per-device signed doc at activity/<me>/sense/<deviceId> ----------
  const S = new WeakMap();

  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        devId: "d0",
        myDoc: emptyDoc("d0"),
        docs: new Map(),      // devId -> sanitized doc
        merged: emptyDoc("merged"),
        learned: new Map(),   // matterKey -> rec
        seenBatches: new Set(),
        batchRecs: new Map(), // batchId -> { logItem, recs: [] }
        replayed: false,
        dirty: false,
        saveT: 0,
        writing: Promise.resolve(),
        syncQueue: Promise.resolve(),
        unwatch: [],
        offs: [],
        ready: null,
        mounted: false,
      };
      S.set(k, s);
    }
    return s;
  }

  function senseDir(k) { return [...k.trust.activityHome(), "sense"]; }
  function sensePath(k, devId) { return [...k.trust.activityHome(), "sense", devId]; }

  async function resolveDevId(k) {
    const Act = window.LT && window.LT.Activity;
    if (Act && typeof Act.ensureDeviceId === "function") return safeKey(await Act.ensureDeviceId(k), 64) || "d0";
    if (Act && typeof Act.deviceId === "function") return safeKey(Act.deviceId(k), 64) || "d0";
    return safeKey(k && k._deviceId, 64) || "d0";
  }

  function rebuildMerged(s) {
    s.merged = mergeDocs(s.docs.values());
  }

  function reconcileUndosSync(k, s) {
    if (!s.batchRecs.size) return;
    let changed = false;
    for (const [batch, entry] of [...s.batchRecs.entries()]) {
      if (entry.logItem && entry.logItem.undone) {
        for (const rec of entry.recs) {
          unlearnPair(s.myDoc, s.merged, rec);
          if (rec.id) s.learned.delete(rec.id);
        }
        s.batchRecs.delete(batch);
        changed = true;
      }
    }
    if (changed) scheduleSave(k);
  }

  async function persistNow(k) {
    const s = st(k);
    if (s.saveT) { clearTimeout(s.saveT); s.saveT = 0; }
    if (!k.id || !k.db) return false;
    s.dirty = false;
    enforceCap(s.myDoc, MAX_BYTES);
    rebuildMerged(s);
    const snap = JSON.parse(JSON.stringify(s.myDoc));
    const p = sensePath(k, s.devId);
    const job = s.writing.then(async () => {
      await k.db.writeJSON(p, snap);
      if (k.local) {
        const recentLearned = [...s.learned.entries()].slice(-500);
        await k.local.set(["like", "local", s.devId], {
          replayed: s.replayed,
          learned: recentLearned,
        }).catch(() => {});
      }
    });
    s.writing = job.catch(() => {});
    await job;
    return true;
  }

  function scheduleSave(k) {
    const s = st(k);
    s.dirty = true;
    if (s.saveT) return;
    s.saveT = unref(setTimeout(() => {
      s.saveT = 0;
      if (s.dirty) persistNow(k).catch(() => {});
    }, FLUSH_MS));
  }

  async function matterForSlot(k, ms, slot) {
    const path = ms.ix.slotPath(slot);
    const pk = path.join("\n");
    let body = ms.ix.getBody(pk);
    if (!body) body = await k.db.resolveJSON(path).catch(() => null);
    if (!body || typeof body !== "object") return null;
    const pile = ms.ix.piles[ms.ix._get(slot, "pile")];
    const at = pile ? pile.at.slice() : path.slice(0, -2);
    const fromPub = ms.ix.idToPub[ms.ix._get(slot, "from")] || "";
    let tags = [];
    if (fromPub && fromPub !== k.id.pubHex && k.trust && k.trust.tagsOf) {
      tags = (await k.trust.tagsOf(fromPub).catch(() => [])).filter((t) => !(window.LT.isThreadTag && window.LT.isThreadTag(t)));
    }
    return {
      id: ms.ix._get(slot, "id") || pk,
      path,
      at,
      kind: body.kind || ms.ix.idToKind[ms.ix._get(slot, "kind")] || "",
      from: { pub: fromPub, tags },
      facts: Array.isArray(body.facts) ? body.facts : [],
      acts: Array.isArray(body.acts) ? body.acts : [],
      weight: body.weight != null ? body.weight : ms.ix._get(slot, "weight"),
      ts: ms.ix._get(slot, "ts") || Date.now(),
    };
  }

  async function syncFromMatter(k) {
    const s = st(k);
    const M = window.LT && window.LT.Matter;
    if (!M || typeof M._state !== "function") return;
    const ms = M._state(k);
    if (!ms) return;
    reconcileUndosSync(k, s);

    const pending = [];
    for (let i = 0; i < ms.log.length; i++) {
      const item = ms.log[i];
      if (!item || item.way || item.undone) continue; // automatic `way` answers never teach
      if (s.seenBatches.has(item.batch)) continue;
      pending.push(item);
    }
    if (!pending.length) return;
    pending.reverse(); // chronological order

    let changed = false;
    for (const item of pending) {
      if (s.seenBatches.has(item.batch)) continue;
      const bRec = ms.batches.get(item.batch);
      if (!bRec || bRec.way || !bRec.slots || !bRec.slots.length) continue;
      s.seenBatches.add(item.batch);
      const slots = bRec.bulk ? [bRec.slots[0]] : Array.from(bRec.slots);
      const recs = [];
      for (const slot of slots) {
        const matter = await matterForSlot(k, ms, slot);
        if (!matter) continue;
        const idKey = matter.path.join("/");
        if (s.learned.has(idKey)) continue;
        const rec = learnPair(s.myDoc, s.merged, {
          id: idKey,
          matter,
          act: item.actId || bRec.act,
          acts: matter.acts,
          sense: null,
          ts: item.ts || bRec.ts || Date.now(),
        });
        if (rec) {
          s.learned.set(idKey, rec);
          recs.push(rec);
          changed = true;
        }
      }
      if (recs.length) s.batchRecs.set(item.batch, { logItem: item, recs });
    }
    if (changed) scheduleSave(k);
  }

  function queueSync(k) {
    const s = st(k);
    const job = s.syncQueue.then(() => syncFromMatter(k).catch(() => {}));
    s.syncQueue = job;
    return job;
  }

  async function replayHistoryOnce(k, s) {
    const M = window.LT && window.LT.Matter;
    if (!M || typeof M._state !== "function") return;
    const ms = M._state(k);
    if (!ms) return;
    if (ms.ready) await ms.ready.catch(() => {});

    // Collect historical hand answers (no `way`, not `pass`), dedup bulk batches to 1 rep slot
    const byBatch = new Map();
    const singles = [];
    for (const [slot, ans] of ms.ix.mineAns.entries()) {
      if (!ans || ans.way || !ans.act || ans.act === "pass") continue;
      if (ans.batch) {
        let arr = byBatch.get(ans.batch);
        if (!arr) { arr = []; byBatch.set(ans.batch, arr); }
        arr.push({ slot, ans });
      } else {
        singles.push({ slot, ans });
      }
    }
    const items = [...singles];
    for (const arr of byBatch.values()) {
      if (arr.length > 8) items.push(arr[0]);
      else for (const it of arr) items.push(it);
    }
    items.sort((a, b) => (a.ans.ts || 0) - (b.ans.ts || 0));

    let learnedAny = false;
    for (const { slot, ans } of items) {
      const matter = await matterForSlot(k, ms, slot);
      if (!matter) continue;
      const idKey = matter.path.join("/");
      if (s.learned.has(idKey)) continue;
      const rec = learnPair(s.myDoc, s.merged, {
        id: idKey,
        matter,
        act: ans.act,
        acts: matter.acts,
        sense: null,
        ts: ans.ts || matter.ts || Date.now(),
      });
      if (rec) {
        s.learned.set(idKey, rec);
        if (ans.batch) s.seenBatches.add(ans.batch);
        learnedAny = true;
      }
    }
    s.replayed = true;
    if (learnedAny) {
      await persistNow(k);
    } else if (k.local) {
      await k.local.set(["like", "local", s.devId], { replayed: true, learned: [] }).catch(() => {});
    }
  }

  async function predict(k, req) {
    const s = st(k);
    if (s.ready) await s.ready.catch(() => {});
    await s.syncQueue.catch(() => {});
    await syncFromMatter(k).catch(() => {});
    return predictFromDoc(s.merged, req);
  }

  async function forget(k, opts) {
    const s = st(k);
    if (s.ready) await s.ready.catch(() => {});
    reconcileUndosSync(k, s);
    const o = obj(opts) || {};
    const kind = o.kind ? safeKey(o.kind, 96) : "";
    const atPrefix = o.at != null ? realmKey(o.at) : "";
    let removed = 0;

    if (kind) {
      if (has(s.myDoc.k, kind)) {
        const sc = s.myDoc.k[kind];
        if (sc && sc.r && has(s.myDoc.r, sc.r)) {
          const rSc = s.myDoc.r[sc.r];
          for (const epStr of Object.keys(sc.e || {})) {
            const kb = sc.e[epStr], rb = rSc.e[epStr];
            if (!kb || !rb) continue;
            rb.n -= kb.n;
            for (const ak of Object.keys(kb.a || {})) {
              const nv = (rb.a[ak] || 0) - kb.a[ak];
              if (nv > 0) rb.a[ak] = nv; else delete rb.a[ak];
            }
            for (const fk of Object.keys(kb.f || {})) {
              const kfm = kb.f[fk], rfm = rb.f[fk];
              if (!rfm) continue;
              for (const ak of Object.keys(kfm)) {
                const nv = (rfm[ak] || 0) - kfm[ak];
                if (nv > 0) rfm[ak] = nv; else delete rfm[ak];
              }
              if (!Object.keys(rfm).length) delete rb.f[fk];
            }
            if (rb.n <= 0) delete rSc.e[epStr];
          }
          if (!Object.keys(rSc.e).length) delete s.myDoc.r[sc.r];
        }
        delete s.myDoc.k[kind];
        removed++;
      }
      for (const [idKey, rec] of [...s.learned.entries()]) {
        if (rec.kind === kind) s.learned.delete(idKey);
      }
    } else if (atPrefix) {
      const matchRealm = (rk) => rk === atPrefix || rk.startsWith(atPrefix + "/");
      for (const rk of Object.keys(s.myDoc.r)) {
        if (matchRealm(rk)) { delete s.myDoc.r[rk]; removed++; }
      }
      for (const kk of Object.keys(s.myDoc.k)) {
        const sc = s.myDoc.k[kk];
        if (sc && sc.r && matchRealm(sc.r)) { delete s.myDoc.k[kk]; removed++; }
      }
      for (const [idKey, rec] of [...s.learned.entries()]) {
        if (rec.realm && matchRealm(rec.realm)) s.learned.delete(idKey);
      }
    } else {
      removed = Object.keys(s.myDoc.k).length + Object.keys(s.myDoc.r).length;
      s.myDoc = emptyDoc(s.devId);
      s.docs.set(s.devId, s.myDoc);
      s.learned.clear();
      s.batchRecs.clear();
    }

    s.myDoc.ts = Date.now();
    rebuildMerged(s);
    await persistNow(k);
    return { ok: true, removed };
  }

  function info(k) {
    const s = st(k);
    reconcileUndosSync(k, s);
    const kinds = Object.keys(s.merged.k);
    const realms = Object.keys(s.merged.r);
    let total = 0;
    for (const kk of kinds) total += countScope(s.merged.k[kk]);
    const myBytes = utf8Bytes(JSON.stringify(s.myDoc));
    return {
      device: s.devId,
      devices: [...s.docs.keys()].sort(),
      kinds: kinds.length,
      realms: realms.length,
      total,
      bytes: myBytes,
      cap: MAX_BYTES,
      replayed: s.replayed,
      dirty: s.dirty,
    };
  }

  async function flush(k) {
    const s = st(k);
    if (s.ready) await s.ready.catch(() => {});
    queueSync(k); // an answer given a moment ago may still be on its way in
    await s.syncQueue.catch(() => {});
    reconcileUndosSync(k, s);
    return persistNow(k);
  }

  function stop(k) {
    const s = S.get(k);
    if (!s) return;
    if (s.saveT) { clearTimeout(s.saveT); s.saveT = 0; }
    for (const f of s.unwatch) try { f(); } catch {}
    for (const f of s.offs) try { f(); } catch {}
    s.unwatch = [];
    s.offs = [];
    S.delete(k);
  }

  async function loadDocsFromLedger(k, s) {
    const dir = senseDir(k);
    const kids = await k.ledger.childrenOf(dir).catch(() => []);
    let foundAny = false;
    for (const cid of kids) {
      const cleanDev = safeKey(cid, 64);
      if (!cleanDev) continue;
      const claims = await k.ledger.at([...dir, cleanDev]).catch(() => []);
      const mine = claims.filter((c) => String(c.pub || "").toLowerCase() === k.id.pubHex).sort((a, b) => (b.ts || 0) - (a.ts || 0));
      const top = mine[0];
      if (!top || !top.hash) continue;
      const raw = await k.blobs.getJSON(top.hash).catch(() => null);
      if (!raw || typeof raw !== "object") continue;
      s.docs.set(cleanDev, sanitizeDoc(raw, cleanDev));
      foundAny = true;
    }
    return foundAny;
  }

  function mount(k) {
    const s = st(k);
    if (s.mounted) return s.ready;
    s.mounted = true;

    s.ready = (async () => {
      s.devId = await resolveDevId(k);
      const hadExisting = await loadDocsFromLedger(k, s);
      if (s.docs.has(s.devId)) {
        s.myDoc = s.docs.get(s.devId);
      } else {
        s.myDoc = emptyDoc(s.devId);
        s.docs.set(s.devId, s.myDoc);
      }
      rebuildMerged(s);

      if (k.local) {
        const loc = await k.local.get(["like", "local", s.devId]).catch(() => null);
        if (loc && typeof loc === "object") {
          s.replayed = !!loc.replayed;
          if (Array.isArray(loc.learned)) {
            for (const pair of loc.learned) {
              if (Array.isArray(pair) && pair[0] && pair[1]) s.learned.set(pair[0], pair[1]);
            }
          }
        }
      }

      if (!s.replayed && !hadExisting) {
        await replayHistoryOnce(k, s);
      } else if (hadExisting && !s.replayed) {
        s.replayed = true;
      }

      if (k.db && k.db.watch) {
        const dir = senseDir(k);
        s.unwatch.push(k.db.watch(dir, async (path, pub, rec) => {
          if (!k.id || String(pub || "").toLowerCase() !== k.id.pubHex) return;
          const segs = String(path || "").split("\n").filter(Boolean);
          if (segs.length !== dir.length + 1) return;
          const cid = safeKey(segs[segs.length - 1], 64);
          if (!cid || cid === s.devId) return;
          if (!rec || !rec.hash) {
            s.docs.delete(cid);
          } else {
            const raw = await k.blobs.getJSON(rec.hash).catch(() => null);
            if (raw && typeof raw === "object") s.docs.set(cid, sanitizeDoc(raw, cid));
          }
          rebuildMerged(s);
        }));
      }

      if (k.on) {
        const offM = k.on("matter", (ev) => {
          if (!ev || ev.t === "out" || ev.t === "in") queueSync(k);
        });
        const offA = k.on("matter.answer", (ev) => {
          if (ev && k.id && String(ev.pub || "").toLowerCase() === k.id.pubHex) {
            unref(setTimeout(() => queueSync(k), 0));
          }
        });
        const offI = k.on("identity", () => stop(k));
        if (typeof offM === "function") s.offs.push(offM);
        if (typeof offA === "function") s.offs.push(offA);
        if (typeof offI === "function") s.offs.push(offI);
      }
      await syncFromMatter(k);
    })().catch((e) => console.warn("like mount", (e && e.message) || e));

    k.svc("like", {
      predict: (p) => predict(k, p),
      forget: (p) => forget(k, p),
      info: () => info(k),
    }, {
      _hint: "local explainable learner of how this person answers matters (activity/<me>/sense/<deviceId>)",
      predict: { hint: "predict likely act {matter, acts?, sense?}", sig: "<json>", readOnly: true },
      forget: { hint: "clear learned counts {kind? | at?}", sig: "<json>" },
      info: { hint: "model stats, devices, and storage usage", sig: "", readOnly: true },
    });

    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Like: {
      mount, predict, forget, info, flush, stop,
      _state: st,
      _pure: {
        extractFeatures, logBucket, shareBucket, epochOf, realmKey, hash8, utf8Bytes, toSegs, safeKey,
        emptyDoc, sanitizeDoc, applyDelta, mergeDocs, countScope, summarizeHits, predictFromDoc, enforceCap,
        learnPair, unlearnPair,
        MAX_BYTES, SOFT_BYTES, MIN_EXAMPLES, HIT_MAX, EPOCH_MS, HALF_LIFE_N, HALF_LIFE_EPOCHS, PRIOR_ALPHA, SMOOTH_M, DAMP_EXP,
      },
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/like.js", __lt_core_like);
})();
