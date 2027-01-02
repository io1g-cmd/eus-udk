// core/trust.js — contact/<tid>/<pub>/tag = one path-law JSON; contact/<me>/to/<peer>/ = relation.
// profile/<tid>/<pub>/to/<peer>/ = outbound chat. Home children: tag | config | to.
// Path link "mode:freq:xfer:audit:tag": first four ":" structural; tag may contain ":".
//   Blank mode/freq/xfer/audit: same people-tag up the tree first; leftover fields from
//   that ancestor's clock donor (lowest mode rank, loosest audit) — not the T>E collapse.
//   Empty roster + a clock (":3600:::" or "3600") = same people, new freq; not a new fence.
//   Roster name never copies onto a named child (::::room stays room). An explicit node is a fence
//   only when it names a roster. Non-members of a named roster are advertised a cut.
//   contact/<me>/to/<peer>/ default (setPeer): ::::p:<pub> — roster only, clocks inherit from contact.
//   No path-shape ACL: a hex folder with no written law follows the ancestor (usually contact:friend).
//   Jobs: each explicit node is a thread; scheduler subsumes a child only if the parent clock
//   dominates AND can cover the child's trust scope (a T child under an E parent is its own meeting).
//   mode S|R|E|T · freq seconds · xfer L|D · audit O|R · people-tag name
//   Pipe audit baseline: sender ships only self-signed; receiver accepts counterpart-signed.
//   audit O = peer may forward others' signatures on the path (explore receive).
//   audit R = self+peer+tag roster (everyone → co-trust). Either side R constrains; both R → ∩.
//   best() has two regimes, picked by the path itself — callers never choose:
//     home path (contact|profile/<tid>/<pub>/…) → that <pub> is the author; its latest
//       claim IS the truth. No tally, no roster expansion (flat cost on a node holding
//       millions of homes). Nobody else's signature can speak inside your namespace.
//     everywhere else → highest tally among valid voters (incl. self). requireOwnIfSolo
//       hides a 1-vote winner without my claim. DO NOT weaken that via the audit letter:
//       O/R gate what the pipe admits, not what the UI shows.
//   everyone = guest match only (passive — no peer list to initiate outbound visits).
//   Pipe xferDir: S=SET only · R=RET only · E=both. Wire letter T = xferDir E + intro authority.
//   intro: inside that scope I take the peer's word on who he deals with.
//     He ships the roster of the very tag he put me in; I re-issue each of those people a
//     relation of my own, clamped by my law toward him and by his law toward them (clampLaw).
//     The record keeps its premise — via/depth/at/cap — so withdrawing the middleman retires
//     everyone he introduced (reconcileDerived). A direct record is my own word and outranks
//     any derived one; editing a derived contact strips `via` and makes it mine. A derived law
//     that survives the clamp as T lets that person introduce their circle on the next hop,
//     which is how the chain walks outward until the clamp or trustDepth stops it.
//   Overlap merge rank: T > E > R=S — dominant tier → one job; R/S tier → one merged pipe (both dirs).
// Nearest ancestor wins (empty [] = cut). pathTagsFor / best / pipe all use filled resolveAt.
(function __lt_core_trust(){
  const { U } = window.LT;
  const SEP = "\n";
  const MODES = new Set(["S", "R", "E", "T"]);
  const XFERS = new Set(["L", "D"]);
  const AUDITS = new Set(["O", "R"]);
  const DEFAULT_AUDIT = "O";
  const POLICY_NAME = "tag"; // contact/<me>/tag → path-tree policy JSON (user name)
  const VOUCH_NAME = "vouch"; // contact/<me>/vouch → who I trust, under the tags I chose to say aloud
  const VOUCH_MS = 400;
  const EVERYONE = "everyone";
  const THREAD_PREFIX = "p:";
  const STANCE_CACHE_MAX = 4096;
  const STANCE_SETTLE_MS = 250; // coalesce a burst of writes into one announcement
  const PUB_RE = /^[0-9a-f]{64}$/i;

  function isEveryone(tag) { return String(tag || "") === EVERYONE; }
  function threadTag(pubHex) {
    const p = String(pubHex || "").toLowerCase();
    return PUB_RE.test(p) ? THREAD_PREFIX + p : "";
  }
  function isThreadTag(tag) {
    const s = String(tag || "");
    return s.startsWith(THREAD_PREFIX) && PUB_RE.test(s.slice(THREAD_PREFIX.length));
  }
  /** Ordinary 2-person conversation/relation dyad law on a /to/ path (non-X); all other p:<pub> laws are private exceptions. */
  function isDyadLaw(pathKey, t) {
    if (!t || t.mode === "X" || !isThreadTag(t.tag)) return false;
    const segs = splitPath(pathKey), p = t.tag.slice(THREAD_PREFIX.length).toLowerCase();
    return segs.length === 6 && segs[3] === (window.LT.TO_SEG || "to") && PUB_RE.test(segs[2]) && PUB_RE.test(segs[5])
      && (segs[2].toLowerCase() === p || segs[5].toLowerCase() === p);
  }
  function modeRank(m) {
    if (m === "T") return 3;
    if (m === "E") return 2;
    if (m === "R" || m === "S") return 1;
    return 0;
  }
  /** Bytes move on xferDir (S|R|E). Wire T maps to E; intro is separate. */
  function xferDir(mode) {
    return mode === "T" ? "E" : mode;
  }
  function lawShape(t) {
    if (!t || !t.mode) return t;
    const dir = xferDir(t.mode);
    const intro = t.mode === "T";
    return t.dir === dir && t.intro === intro ? t : Object.assign({}, t, { dir, intro });
  }

  function parsePathTag(raw) {
    let s = String(raw || "").trim();
    if (/^\d+$/.test(s)) s = ":" + s + ":::";
    const i = s.indexOf(":"), j = s.indexOf(":", i + 1), k = s.indexOf(":", j + 1), l = s.indexOf(":", k + 1);
    if (i < 0 || j < 0 || k < 0 || l < 0) return null;
    const modeTok = s.slice(0, i).toUpperCase();
    const freqTok = s.slice(i + 1, j);
    const xferTok = s.slice(j + 1, k).toUpperCase();
    const auditTok = s.slice(k + 1, l).toUpperCase();
    const tag = s.slice(l + 1);
    const mode = modeTok || null;
    const xfer = xferTok || null;
    const audit = auditTok || null;
    if (mode && !MODES.has(mode) && !(mode === "X" && isThreadTag(tag))) return null;
    if (xfer && !XFERS.has(xfer)) return null;
    if (audit && !AUDITS.has(audit)) return null;
    let freq = null;
    if (freqTok !== "") {
      const n = Number(freqTok);
      if (!Number.isFinite(n) || n < 0) return null;
      freq = Math.floor(n);
    }
    if (!tag && !mode && freq == null && !xfer && !audit) return null;
    const rawOut = (mode || "") + ":" + (freq == null ? "" : String(freq)) + ":" + (xfer || "") + ":" + (audit || "") + ":" + tag;
    const partial = !mode || freq == null || !xfer || !audit || !tag;
    return lawShape({ mode, freq, xfer, audit, tag, raw: rawOut, partial: !!partial });
  }
  function formatPathTag(t) {
    if (!t) return null;
    const parsed = parsePathTag(
      (t.mode || "") + ":" + (t.freq == null || t.freq === "" ? "" : String(t.freq)) + ":" +
      (t.xfer || "") + ":" + (t.audit || "") + ":" + (t.tag || "")
    );
    return parsed ? parsed.raw : null;
  }
  function fillPathTag(t, defaults) {
    if (!t) return null;
    const mode = t.mode || (defaults && defaults.mode) || null;
    const freq = t.freq == null ? (defaults ? defaults.freq : null) : t.freq;
    const xfer = t.xfer || (defaults && defaults.xfer) || null;
    const audit = t.audit || (defaults && defaults.audit) || null;
    const tag = t.tag || (defaults && defaults.tag) || "";
    if (!mode || freq == null || !xfer || !audit || !tag) return null;
    return parsePathTag(mode + ":" + freq + ":" + xfer + ":" + audit + ":" + tag);
  }
  /** When the same tag is not above: clocks from the gentlest complete named law (not T>E collapse). */
  function clockDonor(tags) {
    const list = (tags || []).filter((x) => x && x.tag && x.mode && x.freq != null && x.xfer && x.audit);
    if (!list.length) return null;
    const named = list.filter((x) => !isEveryone(x.tag));
    const pool = named.length ? named : list;
    const minR = Math.min(...pool.map((x) => modeRank(x.mode)));
    const at = pool.filter((x) => modeRank(x.mode) === minR);
    return at.find((x) => x.audit === "O") || at[0];
  }
  function inheritDefaults(t, up) {
    if (!t || !up) return null;
    const same = (up.tags || []).find((x) => x.tag === t.tag);
    return same || clockDonor(up.tags) || up.collapsed || null;
  }
  // core/audit.js owns audit-combining; every loader mounts it before trust.js.
  const strictestAudit = (a, b) => LT.Audit.strictestAudit(a, b);
  function canRequest(myMode, theirMode) {
    const my = xferDir(myMode);
    const their = xferDir(theirMode);
    return "RET".includes(my) && "SET".includes(their);
  }
  function canSupply(myMode, theirMode) {
    const my = xferDir(myMode);
    const their = xferDir(theirMode);
    return "SET".includes(my) && "RET".includes(their);
  }

  /** Collapse many overlapping path-laws (stale tags OK) into one runtime offer. Rank: T>E>R=S. */
  /** Resolve one peer's matched laws at a path node:
   *  - Explicit per-person exception (p:<pub>) overrides circle laws at that node (X = deny/cut).
   *  - Otherwise (all existing data), union across circles via collapseTagLaws (T > E > R=S). */
  function resolvePeerHit(hit) {
    if (!Array.isArray(hit) || !hit.length) return null;
    const ex = hit.filter((t) => t && isThreadTag(t.tag));
    if (ex.length) {
      if (ex.some((t) => t.mode === "X")) return { cut: true, exception: true };
      const u = collapseTagLaws(ex);
      return u ? Object.assign({}, u, { exception: true }) : null;
    }
    return collapseTagLaws(hit);
  }

  function collapseTagLaws(tags) {
    const list = (tags || []).filter((t) => t && t.tag && MODES.has(t.mode));
    if (!list.length) return null;
    const best = Math.max(...list.map((t) => modeRank(t.mode)));
    const pool = list.filter((t) => modeRank(t.mode) === best);
    let freq = Math.max(...pool.map((t) => t.freq | 0));
    const autoBlob = pool.some((t) => (t.xfer || "D") === "D");
    const xfer = autoBlob ? "D" : "L";
    // Rows: one tag with a claims row (L) and a raw row (D) = catalog on the L clock, bodies on
    // the slower D clock. "E:1800:L:O:friend" + "E:86400:D:O:friend" → claims every 30 min, raw daily.
    let blobFreq = null;
    const rowTags = new Set(pool.filter((t) => t.xfer === "L").map((t) => t.tag)
      .filter((tag) => pool.some((t) => t.tag === tag && (t.xfer || "D") === "D")));
    if (rowTags.size) {
      const rows = pool.filter((t) => rowTags.has(t.tag));
      const fc = Math.max(...rows.filter((t) => t.xfer === "L").map((t) => t.freq | 0));
      const fr = Math.max(...rows.filter((t) => t.xfer !== "L").map((t) => t.freq | 0));
      if (fr > fc) { freq = Math.min(freq, fc); blobFreq = fr; }
    }
    const audit = list.reduce((a, t) => strictestAudit(a, t.audit), "O");
    const trust = best >= 3 || pool.some((t) => t.mode === "T");
    let mode;
    if (best >= 3) mode = "T";
    else if (best === 2) mode = "E";
    else {
      const hasR = pool.some((t) => t.mode === "R");
      const hasS = pool.some((t) => t.mode === "S");
      mode = hasR && hasS ? "E" : (hasR ? "R" : "S"); // R=S → both dirs as E
    }
    // Prefer named tag over everyone for debug; keep all sources.
    const named = pool.find((t) => !isEveryone(t.tag));
    const tag = (named || pool[0]).tag;
    const raw = formatPathTag({ mode, freq, xfer, audit, tag });
    return lawShape({
      mode, freq, xfer, audit, tag, raw, trust, autoBlob, blobFreq,
      sources: pool.map((t) => t.raw || formatPathTag(t)),
    });
  }

  /** A ceiling on one relation: a law with the roster cut off, "mode:freq:xfer:audit". */
  function parseCap(raw) {
    const p = String(raw || "").split(":");
    if (p.length !== 4) return null;
    const mode = p[0].toUpperCase(), xfer = p[2].toUpperCase(), audit = p[3].toUpperCase();
    const freq = Math.floor(Number(p[1]));
    if (!MODES.has(mode) || !XFERS.has(xfer) || !AUDITS.has(audit)) return null;
    if (!Number.isFinite(freq) || freq < 0) return null;
    return { mode, freq, xfer, audit };
  }
  function formatCap(c) {
    if (!c || !MODES.has(c.mode) || !XFERS.has(c.xfer) || !AUDITS.has(c.audit)) return "";
    return c.mode + ":" + (c.freq | 0) + ":" + c.xfer + ":" + c.audit;
  }
  /**
   * A grant met by a ceiling. collapseTagLaws unions laws I wrote myself, so there the loudest
   * field wins; this intersects one law with the most somebody else's introduction can justify,
   * so every field moves the careful way: rank down, clock out, catalog before payload,
   * strictest audit. R and S are opposite halves of E — a rank-1 pair that disagrees shares no
   * direction at all, and null (no relation) is the honest answer rather than picking a side.
   */
  function clampLaw(law, cap) {
    if (!law) return null;
    if (!cap) return law;
    const rank = Math.min(modeRank(law.mode), modeRank(cap.mode));
    if (rank <= 0) return null;
    let mode;
    if (rank >= 3) mode = "T";
    else if (rank === 2) mode = "E";
    else {
      const a = modeRank(law.mode) === 1 ? law.mode : null;
      const b = modeRank(cap.mode) === 1 ? cap.mode : null;
      if (a && b && a !== b) return null;
      mode = a || b;
    }
    const freq = Math.max(law.freq | 0, cap.freq | 0);
    const xfer = law.xfer === "D" && cap.xfer === "D" ? "D" : "L";
    const audit = strictestAudit(law.audit, cap.audit);
    return lawShape(Object.assign({}, law, {
      mode, freq, xfer, audit,
      raw: formatPathTag({ mode, freq, xfer, audit, tag: law.tag }),
      trust: mode === "T",
      autoBlob: xfer === "D",
    }));
  }

  /**
   * When one person reaches me through several of my own T scopes, the widest of my grants
   * is the one I meant — same instinct as collapsing my overlapping laws, except a relation
   * holds a single ceiling, so it has to be chosen rather than merged.
   */
  function lawIsWider(a, b) {
    if (!b) return true;
    if (!a) return false;
    if (modeRank(a.mode) !== modeRank(b.mode)) return modeRank(a.mode) > modeRank(b.mode);
    if ((a.xfer === "D") !== (b.xfer === "D")) return a.xfer === "D";
    if (a.audit !== b.audit) return a.audit === "O";
    return (a.freq | 0) < (b.freq | 0);
  }

  function jobMyFreq(j) {
    return j && j.myFreq != null ? j.myFreq | 0 : j.freq | 0;
  }
  /** Child kept when it needs a faster clock, a direction the parent cannot cover, or T-cosign the parent is not. */
  function jobDominates(parent, child) {
    if (!parent || !child) return false;
    if (child.path !== parent.path && !child.path.startsWith(parent.path + SEP)) return false;
    if (jobMyFreq(parent) > jobMyFreq(child)) return false;
    if ((parent.freq | 0) > (child.freq | 0)) return false;
    if (child.autoBlob && !parent.autoBlob) return false;
    if (child.autoBlob && (parent.blobFreq | 0) > (child.blobFreq || jobMyFreq(child))) return false;
    if (child.canReq && !parent.canReq) return false;
    if (child.canSup && !parent.canSup) return false;
    if (child.trust && !parent.trust) return false;
    return true;
  }
  function subsumeJobs(jobs) {
    if (!jobs || jobs.length < 2) return jobs || [];
    const sorted = jobs.slice().sort((a, b) => (a.path.length - b.path.length) || a.path.localeCompare(b.path));
    const keep = [];
    for (const j of sorted) {
      const covered = keep.some((k) => jobDominates(k, j));
      if (!covered) keep.push(j);
    }
    for (const j of keep) {
      const live = keep.some((k) => k !== j && j.path.startsWith(k.path + SEP) && jobMyFreq(j) < jobMyFreq(k));
      if (live) j.freq = jobMyFreq(j);
    }
    return keep;
  }

  const splitPath = (p) => (Array.isArray(p) ? p : String(p).split(SEP)).filter(Boolean);
  const joinPath = (segs) => segs.join(SEP);
  function parentKey(path) {
    // Policy keys are already joined and clean: cutting at the last separator is the same answer.
    if (typeof path === "string" && path[0] !== SEP && path[path.length - 1] !== SEP && !path.includes(SEP + SEP)) { const i = path.lastIndexOf(SEP); return i > 0 ? path.slice(0, i) : path ? "" : null; }
    const segs = splitPath(path);
    if (!segs.length) return null;
    segs.pop();
    return joinPath(segs);
  }

  function indexPathEntries(entries) {
    const map = new Map();
    for (const e of entries || []) {
      const path = e.path == null ? "" : String(e.path);
      let node = map.get(path);
      if (!node) { node = { tags: [], cut: false }; map.set(path, node); }
      if (e.cut || (Array.isArray(e.tags) && e.tags.length === 0 && !e.raw && !e.tag && !e.mode)) {
        node.cut = true;
        node.tags = [];
        continue;
      }
      let t = null;
      if (e.raw) t = parsePathTag(e.raw);
      else {
        const raw = formatPathTag(e);
        if (raw) t = parsePathTag(raw);
      }
      if (t) node.tags.push(t);
    }
    return map;
  }

  function resolveNode(index, path, memo) {
    const key = path == null ? "" : String(path);
    if (memo.has(key)) return memo.get(key);
    const node = index.get(key);
    const parent = parentKey(key);
    const up = parent == null && key !== "" ? resolveNode(index, "", memo)
      : parent != null ? resolveNode(index, parent, memo) : null;
    if (!node) {
      memo.set(key, up || null);
      return up || null;
    }
    if (node.cut || !node.tags.length) {
      const r = { path: key, tags: [], cut: true, collapsed: null, raw: [] };
      memo.set(key, r);
      return r;
    }
    const filled = [];
    for (const t of node.tags) {
      const f = fillPathTag(t, up && !up.cut ? inheritDefaults(t, up) : null);
      if (f) filled.push(f);
    }
    const collapsed = collapseTagLaws(filled);
    const r = { path: key, tags: filled, raw: node.tags, cut: false, collapsed };
    memo.set(key, r);
    return r;
  }
  function resolveAt(index, path) {
    const memo = new Map();
    const segs = splitPath(path);
    for (let i = segs.length; i >= 0; i--) {
      const at = joinPath(segs.slice(0, i));
      if (!index.has(at)) continue;
      return resolveNode(index, at, memo);
    }
    return null;
  }

  /** Nearest node in an advertised policy. Cut = they fenced this subtree from us. */
  function advertisedAt(policy, path) {
    if (!policy || !policy.paths || !policy.paths.length) return null;
    const idx = indexPathEntries(policy.paths);
    const segs = splitPath(path);
    for (let i = segs.length; i >= 0; i--) {
      const at = joinPath(segs.slice(0, i));
      const node = idx.get(at);
      if (!node) continue;
      if (node.cut || !node.tags.length) return { ok: false, reason: "their-cut", at };
      return { ok: true, at };
    }
    return { ok: true, reason: "inherit" };
  }

  /** Roster tag governing path P in a peer's advertised policy (null = inherit / open). */
  function tagAtPolicy(policy, path) {
    if (!policy || !policy.paths || !policy.paths.length) return null;
    const resolved = resolveAt(indexPathEntries(policy.paths), path);
    if (!resolved || resolved.cut || !resolved.collapsed) return null;
    return resolved.collapsed.tag || null;
  }

  const CAPS_ROLES_V1 = new Set(["relay", "http-put", "serve"]);
  const CAPS_UPTIME = new Set(["desktop", "mobile", "server"]);

  function normSignalUrls(v) {
    const src = Array.isArray(v) ? v : [];
    const out = [];
    for (const u of src) {
      const s = String(u || "").trim();
      if (!/^wss?:\/\//i.test(s) || out.includes(s)) continue;
      out.push(s.slice(0, 96));
      if (out.length >= 4) break;
    }
    return out;
  }
  function normPushVia(raw) {
    if (!raw || typeof raw !== "object") return null;
    const pub = String(raw.pub || "").toLowerCase();
    const tid = String(raw.tid || "").trim().slice(0, 128);
    if (!/^[0-9a-f]{64}$/.test(pub) || !tid) return null;
    return { tid: tid, pub: pub };
  }
  /** Peer-facing capability snapshot — clamped so a stranger cannot push megabytes of roles.
   *  relay:true and relay:{offer} are the same Relay role. signal[] and push.topic are the others.
   *  pushVia is the provider this node registered with. */
  function normCaps(c) {
    const raw = (c && typeof c === "object") ? c : {};
    const relay = (raw.relay && typeof raw.relay === "object") ? raw.relay : {};
    const roles = Array.isArray(raw.roles)
      ? raw.roles.map((r) => String(r || "").trim()).filter((r) => CAPS_ROLES_V1.has(r)).slice(0, 8)
      : [];
    const mf = Math.floor(Number(relay.maxFanout));
    const up = String(raw.uptime || "desktop").slice(0, 16);
    const topic = raw.push && typeof raw.push === "object" ? String(raw.push.topic || "").trim().slice(0, 64) : "";
    const via = normPushVia(raw.pushVia);
    const out = {
      region: String(raw.region || "").slice(0, 8),
      roles,
      relay: {
        offer: raw.relay === true || !!relay.offer,
        maxFanout: Number.isFinite(mf) && mf > 0 ? Math.max(1, Math.min(256, mf)) : 32,
      },
      signal: normSignalUrls(raw.signal),
      uptime: CAPS_UPTIME.has(up) ? up : "desktop",
    };
    if (topic) out.push = { topic };
    if (via) out.pushVia = via;
    // Stance frames share the pipe section; keep the whole caps blob under 512B.
    while (U.canon(out).length > 512 && (out.roles.length || out.signal.length)) {
      if (out.signal.length) out.signal.pop();
      else out.roles.pop();
    }
    if (out.pushVia && U.canon(out).length > 512) delete out.pushVia;
    return out;
  }

  /**
   * The pipe section of a policy: terms, not capability. Normalised in one place so the
   * self-branch and the peer branch of policyFor cannot drift, and so an inbound section
   * is bounded before anything reads it.
   */
  function normPipe(p) {
    const d = Math.floor(Number(p && p.dwellMs));
    return {
      // A meeting shorter than a round trip is not a meeting; junk or nonsense falls back
      // rather than throwing, because this runs on whatever a stranger put on the wire.
      dwellMs: Number.isFinite(d) && d > 0 ? Math.max(1000, Math.min(600000, d)) : 12000,
      caps: normCaps((p && p.caps) || {}),
    };
  }

  /**
   * The terms I offer a peer, read off my own config — the peer-facing half of the signed
   * pipe and caps parts, and the only thing a peer needs in order to work with me
   * politely: how long I will hold a meeting open, and what I can do for them on the net.
   * Both are already friend-readable under contact/<me>/config; sending them inline just
   * spares the peer a whole subtree sync. The device tier is deliberately absent — a thread
   * count is hardware, not a promise, and backpressure already tells the truth about it.
   */
  function pipeStance(config) {
    const c = config || {};
    let caps = c.caps || {};
    if (c.sharePublic) {
      const n = normCaps(caps);
      const roles = n.roles.includes("serve") ? n.roles.slice() : n.roles.concat("serve");
      caps = Object.assign({}, n, { roles, relay: Object.assign({}, n.relay, { offer: true }) });
    }
    return normPipe({ dwellMs: c.dwellMs, caps });
  }

  function parsePathTagList(tagStrs) {
    const valid = [];
    const invalid = [];
    for (const s of tagStrs || []) {
      const raw = String(s || "").trim();
      if (!raw) continue;
      const t = parsePathTag(raw);
      if (t) valid.push(t.raw);
      else invalid.push(raw);
    }
    return { valid, invalid };
  }

  function assertPubHex(pubHex) {
    const p = String(pubHex || "").trim();
    if (!PUB_RE.test(p)) throw new Error("need 64-hex pub");
    return p.toLowerCase();
  }
  function assertTraceid(traceid) {
    const tid = String(traceid || "").trim();
    if (!tid) throw new Error("need traceid");
    const reserved = window.LT.RESERVED_TRACEIDS || [POLICY_NAME];
    if (reserved.includes(tid)) throw new Error("traceid reserved: " + tid);
    return tid;
  }

  const EMPTY_REL = Object.freeze({ traceid: "", path: null, via: "", depth: 0, at: "", cap: null });

  class Trust {
    constructor(ledger, blobs, identity) {
      this.ledger = ledger;
      this.blobs = blobs;
      this.id = identity;
      this._tagIdx = null;
      this._tagIdxDirty = true;
      this._policyIdx = null;
      this._policyDirty = true;
      // Stance = the policy I show one peer. It only changes when my path-laws or my tag
      // roster change, so it is cached against a counter rather than rebuilt per meeting:
      // policyFor walks every path and expands every R roster, which a station meeting a
      // thousand peers cannot afford to redo each round.
      this.stanceEpoch = 1;
      this._stance = new Map();  // pub → { epoch, pipeSig, base, scopes }
      this._stanceFns = new Set();
      this._stanceTimer = null;
      // How far an introduction may travel. Nobody trusts unconditionally past a handful of
      // hops, and the clamp usually stops the walk long before this does. Kernel config owns it.
      this.trustDepth = 5;
      this._derivedBusy = false;
      // System-derived tag providers (e.g. bond): survive people.set([]), never written to contact/<me>/to.
      this._tagSources = new Map(); // name -> { fn, tags: Set }
      this._systemTags = new Set();
      this._rules = new Map();      // circle -> { any, all, not, days }: who is in it follows from the rest
      this._ruleDays = new Map();   // pub -> days of our bond, for rules that ask
      this._deniedFilter = null;    // (pub) => bool; denied peers keep only system tags in policyFor/accessAt
      this._vouchStore = null;      // incremental vouch index { bySrc, byTarget, seenSrc, at }
    }

    /**
     * Circles that fill themselves. A circle may hold other circles, to any depth, and ask for what
     * someone must also be, must not be, or how long our bond has grown. Only my own word and our own
     * bonds count: nothing another person says can put anyone in. Never written, always worked out.
     */
    static normRule(d) {
      const l = (x) => [...new Set((Array.isArray(x) ? x : []).map((t) => String(t).trim()).filter((t) => t && t.length <= 48 && !isEveryone(t) && !isThreadTag(t)))].slice(0, 64), o = d && typeof d === "object" ? d : {};
      const r = { v: "eus.circle/1", any: l(o.any), all: l(o.all), not: l(o.not), days: Math.max(0, Math.min(43830, Math.floor(Number(o.days)) || 0)) };
      return r.any.length || r.all.length || r.days ? r : null;
    }
    setRules(map) { this._rules = new Map(map); this.invalidateTagIndex(); }
    isRuled(tag) { return this._rules.has(String(tag || "")); }
    /** One person's circles in full: what I said, then what follows from it. */
    withRules(tags, pub, rules) {
      const R = rules || this._rules, own = (tags || []).filter((t) => !R.has(t)); if (!R.size) return own;
      const base = new Set(own), memo = new Map(), at = new Set();
      const has = (t) => {
        const d = R.get(t); if (!d) return base.has(t);
        if (memo.has(t)) return memo.get(t);
        if (at.has(t)) throw new Error("circle in itself");
        at.add(t);
        const y = (!d.any.length || d.any.some(has)) && d.all.every(has) && !d.not.some(has) && (!d.days || (this._ruleDays.get(pub) | 0) >= d.days);
        at.delete(t); memo.set(t, y); return y;
      };
      for (const t of R.keys()) { at.clear(); let y = false; try { y = has(t); } catch { y = false; } if (y) own.push(t); }
      return own;
    }

    /** Register a system-derived people tag source: fn() -> iterable of [pub, { tags, traceid? }]. */
    addTagSource(name, fn, sysTags = []) {
      const n = String(name || "").trim();
      if (!n || typeof fn !== "function") throw new Error("addTagSource(name, fn)");
      const tags = new Set((sysTags || []).map(String).filter(Boolean));
      this._tagSources.set(n, { fn, tags });
      for (const t of tags) this._systemTags.add(t);
      this.invalidateTagIndex();
    }
    removeTagSource(name) {
      const rec = this._tagSources.get(String(name || "").trim());
      if (!rec) return;
      this._tagSources.delete(String(name || "").trim());
      this._systemTags.clear();
      for (const r of this._tagSources.values()) for (const t of r.tags) this._systemTags.add(t);
      this.invalidateTagIndex();
    }
    isSystemTag(tag) { return this._systemTags.has(String(tag || "")); }
    /** Fast sync check: does pub currently wear any (or a specific) system-derived tag? */
    hasSystemTag(pubHex, wantTag) {
      const pub = String(pubHex || "").toLowerCase();
      if (!PUB_RE.test(pub)) return false;
      for (const src of this._tagSources.values()) {
        if (wantTag && !src.tags.has(wantTag)) continue;
        try {
          const map = src.fn();
          if (!map) continue;
          const ent = typeof map.get === "function" ? map.get(pub) : map[pub];
          if (!ent) continue;
          const list = Array.isArray(ent.tags) ? ent.tags : Array.isArray(ent) ? ent : [];
          if (wantTag ? list.includes(wantTag) : list.length > 0) return true;
        } catch {}
      }
      return false;
    }

    /**
     * One signal for "what I would tell a peer has changed", whatever caused it — a
     * path-law, a tag, or a pipe term from config. Greet and Port each subscribe and
     * answer in their own scope; neither has to know what the other does.
     * DO NOT unsubscribe Port/Greet from this; DO NOT fire from remote frames (local only).
     */
    onStance(fn) {
      if (typeof fn !== "function") throw new Error("onStance needs fn");
      this._stanceFns.add(fn);
      return () => this._stanceFns.delete(fn);
    }
    /**
     * The epoch moves at once, because correctness cannot wait — a stale stance must
     * never be served. Telling the network is coalesced, because retagging a group is
     * one intent arriving as a dozen writes.
     * DO NOT drop the settle timer — burst edits must be one pushTerms wave.
     */
    /** Many changes as one: every answer stays exact meanwhile, the telling happens once at the end. */
    async asOne(fn) { this._held = (this._held | 0) + 1; try { return await fn(); } finally { if (!--this._held) this.bumpStance(); } }
    bumpStance() {
      this.stanceEpoch++;
      this._stance.clear();
      if (this._held) return;
      if (this._stanceTimer || !this._stanceFns.size) return;
      this._stanceTimer = setTimeout(() => {
        this._stanceTimer = null;
        for (const fn of this._stanceFns) {
          try { fn(this.stanceEpoch); } catch (e) { console.error("onStance", e); }
        }
      }, STANCE_SETTLE_MS);
    }

    // Net parts → contact/<me>/config/* ; desk/prefs → profile/<me>/config/*.
    configPartPath(part) {
      const name = String(part || "");
      if (!name) throw new Error("config part empty");
      const profile = (window.LT.PROFILE_PART_NAMES || []).includes(name);
      return [...(profile ? this.profileHome() : this.home()), "config", name];
    }
    isConfigPath(path) {
      const segs = splitPath(path);
      for (const home of [this.home(), this.profileHome()]) {
        if (segs.length < home.length + 2) continue;
        let ok = true;
        for (let i = 0; i < home.length; i++) if (segs[i] !== home[i]) { ok = false; break; }
        if (ok && segs[home.length] === "config") return true;
      }
      return false;
    }
    /** Latest claim signed only by this identity (config parts). */
    async bestOwn(path) {
      const key = Array.isArray(path) ? joinPath(path) : String(path || "");
      const claims = await this.ledger.at(key);
      let best = null;
      for (const c of claims) {
        if (c.pub !== this.id.pubHex || !c.hash) continue;
        if (!best || c.ts > best.ts) best = c;
      }
      if (!best) return null;
      return { hash: best.hash, meta: best.meta, ts: best.ts, pub: best.pub };
    }

    home() { return ["contact", this.id.traceid, this.id.pubHex]; }
    profileHome() { return ["profile", this.id.traceid, this.id.pubHex]; }
    activityHome() { return ["activity", this.id.traceid, this.id.pubHex]; }
    // One path-law JSON (Port points here).
    policyPath() { return [...this.home(), POLICY_NAME]; }
    // Relation: contact/<me>/to/<theirTid>/<theirPub>/
    peerPath(traceid, pubHex) {
      return [...this.home(), (window.LT.TO_SEG || "to"), assertTraceid(traceid), assertPubHex(pubHex)];
    }
    peerHome(traceid, pubHex) {
      return ["contact", assertTraceid(traceid), assertPubHex(pubHex)];
    }
    // Outbound chat: profile/<me>/to/<theirTid>/<theirPub>/
    chatPath(traceid, pubHex) {
      return [...this.profileHome(), (window.LT.TO_SEG || "to"), assertTraceid(traceid), assertPubHex(pubHex)];
    }
    async chatRoot(pubHex, traceid) {
      const tid = traceid || (await this.peerInfo(pubHex)).traceid;
      return this.chatPath(tid, pubHex);
    }

    isDiplomacyPath(path) {
      const segs = splitPath(path);
      const to = window.LT.TO_SEG || "to";
      if (segs[0] !== "contact") return false;
      if (segs.length === 4 && segs[3] === POLICY_NAME) return true;
      return segs.length === 6 && segs[3] === to && PUB_RE.test(segs[2]) && PUB_RE.test(segs[5]);
    }

    myEffective(claims) {
      let best = null;
      for (const c of claims) if (c.pub === this.id.pubHex && (!best || c.ts > best.ts)) best = c;
      return best && best.hash ? best : null;
    }

    invalidateTagIndex() { this._tagIdxDirty = true; this._tagVer = (this._tagVer || 0) + 1; this.bumpStance(); }
    invalidatePolicy() { this._policyDirty = true; this._policyIdx = null; this._layers = null; this.bumpStance(); }

    async _rebuildTagIndex() {
      const ver = this._tagVer || 0;
      const tagToPubs = new Map();
      const pubToTags = new Map();
      const pubToInfo = new Map(); // pub → {traceid, path, via, depth, at, cap}
      const to = window.LT.TO_SEG || "to";
      const box = [...this.home(), to];
      const mine = this.id.pubHex;
      // Single prefix pass over contact/<me>/to instead of O(N) childrenOf + at scans.
      const latest = new Map();
      await this.ledger.each(box, (c) => {
        if (c.pub !== mine) return;
        const segs = String(c.path || "").split(SEP);
        if (segs.length !== box.length + 2 || segs[box.length - 1] !== to) return;
        const tid = segs[box.length];
        const pub = segs[box.length + 1];
        if (!PUB_RE.test(pub)) return;
        const k = tid + "\0" + pub;
        const prev = latest.get(k);
        if (!prev || c.ts > prev.ts) latest.set(k, { tid, pub, at: segs, hash: c.hash, ts: c.ts });
      });
      const blobMemo = new Map();
      for (const eff of latest.values()) {
        if (!eff.hash) continue;
        let info = blobMemo.get(eff.hash);
        if (info === undefined) {
          info = (await this.blobs.getJSON(eff.hash).catch(() => null)) || {};
          blobMemo.set(eff.hash, info);
        }
        const tags = Array.isArray(info.tags) ? info.tags.map(String) : [];
        if (!tags.length) continue;
        const via = String(info.via || "").toLowerCase();
        pubToInfo.set(eff.pub, {
          traceid: info.traceid || eff.tid, path: eff.at,
          // No `via` = I said so myself. Everything else is inference held on someone's word.
          via: PUB_RE.test(via) && via !== eff.pub ? via : "",
          ...(Array.isArray(info.viaAll) && info.viaAll.length ? { viaAll: info.viaAll.map((x) => String(x).toLowerCase()).filter((x) => PUB_RE.test(x)) } : {}),
          ...(info.autoRule ? { autoRule: String(info.autoRule), autoWhen: Number(info.autoWhen) || 0 } : {}),
          ...(Array.isArray(info.autoRules) && info.autoRules.length ? { autoRules: info.autoRules.map(String) } : {}),
          ...(Array.isArray(info.autoProofs) && info.autoProofs.length ? { autoProofs: info.autoProofs } : {}),
          depth: Math.max(0, Math.min(64, Math.floor(Number(info.depth)) || 0)),
          at: String(info.at || ""),
          cap: parseCap(info.cap),
        });
        let pts = pubToTags.get(eff.pub);
        if (!pts) { pts = new Set(); pubToTags.set(eff.pub, pts); }
        for (const tag of tags) {
          pts.add(tag);
          let set = tagToPubs.get(tag);
          if (!set) { set = new Set(); tagToPubs.set(tag, set); }
          set.add(eff.pub);
        }
      }
      // Merge system-derived tag sources (never wiped by people.set([]) or app hiding).
      for (const src of this._tagSources.values()) {
        let entries;
        try { entries = src.fn(); } catch { continue; }
        if (!entries) continue;
        const iter = typeof entries.entries === "function" ? entries.entries() : Object.entries(entries);
        for (const [rawPub, ent] of iter) {
          const pub = String(rawPub || "").toLowerCase();
          if (!PUB_RE.test(pub) || pub === mine) continue;
          const tags = Array.isArray(ent && ent.tags) ? ent.tags.map(String).filter(Boolean) : [];
          if (!tags.length) continue;
          if (!pubToInfo.has(pub) && ent && ent.traceid) {
            pubToInfo.set(pub, { traceid: String(ent.traceid), path: null, via: "", depth: 0, at: "", cap: null });
          }
          let pts = pubToTags.get(pub);
          if (!pts) { pts = new Set(); pubToTags.set(pub, pts); }
          for (const tag of tags) {
            pts.add(tag);
            let set = tagToPubs.get(tag);
            if (!set) { set = new Set(); tagToPubs.set(tag, set); }
            set.add(pub);
          }
        }
      }
      if (this._rules.size) for (const [pub, pts] of pubToTags) for (const tag of this.withRules([...pts], pub)) {
        if (pts.has(tag) && !this._rules.has(tag)) continue;
        pts.add(tag); let set = tagToPubs.get(tag); if (!set) { set = new Set(); tagToPubs.set(tag, set); } set.add(pub);
      }
      const fresh = (this._tagVer || 0) === ver;
      if (fresh || !this._tagIdx) this._tagIdx = { tagToPubs, pubToTags, pubToInfo };
      if (fresh) this._tagIdxDirty = false;
    }
    async _idx() {
      if (this._tagIdxDirty || !this._tagIdx) await this._rebuildTagIndex();
      return this._tagIdx;
    }

    async peerInfo(pubHex) {
      const idx = await this._idx();
      return idx.pubToInfo.get(pubHex) || EMPTY_REL;
    }
    /** The ceiling every law toward this peer is met with; null = my own word, no ceiling. */
    async capOf(pubHex) { return (await this.peerInfo(pubHex)).cap || null; }

    /** O(k) incremental patch of _tagIdx when warm; falls back to full rebuild if dirty or multi-tid. */
    _patchTagIndex(pub, tid, tags, info) {
      if (this._tagIdxDirty || !this._tagIdx) { this.invalidateTagIndex(); return; }
      const idx = this._tagIdx;
      const prevInfo = idx.pubToInfo.get(pub);
      if (prevInfo && prevInfo.path && info && info.path && joinPath(prevInfo.path) !== joinPath(info.path)) {
        this.invalidateTagIndex(); return;
      }
      const oldTags = idx.pubToTags.get(pub);
      if (oldTags) {
        for (const t of oldTags) {
          if (this._systemTags.has(t)) continue;
          const set = idx.tagToPubs.get(t);
          if (set) { set.delete(pub); if (!set.size) idx.tagToPubs.delete(t); }
          oldTags.delete(t);
        }
      }
      // Collect any system-derived tags for pub
      const sys = [];
      for (const src of this._tagSources.values()) {
        try {
          const map = src.fn();
          const ent = map && (typeof map.get === "function" ? map.get(pub) : map[pub]);
          if (ent && Array.isArray(ent.tags)) for (const t of ent.tags) if (t) sys.push(String(t));
        } catch {}
      }
      const merged = this.withRules([...new Set([...(tags || []), ...sys])], pub);
      if (!merged.length) {
        idx.pubToTags.delete(pub);
        idx.pubToInfo.delete(pub);
      } else {
        const pts = new Set(merged);
        idx.pubToTags.set(pub, pts);
        for (const t of pts) {
          let set = idx.tagToPubs.get(t);
          if (!set) { set = new Set(); idx.tagToPubs.set(t, set); }
          set.add(pub);
        }
        if (info) idx.pubToInfo.set(pub, info);
        else if (!idx.pubToInfo.has(pub) && tid) idx.pubToInfo.set(pub, { traceid: tid, path: null, via: "", depth: 0, at: "", cap: null });
        else if (!tags.length && prevInfo && prevInfo.path) idx.pubToInfo.set(pub, { traceid: prevInfo.traceid || tid || "", path: null, via: "", depth: 0, at: "", cap: null });
      }
      this._tagVer = (this._tagVer || 0) + 1;
      this.bumpStance();
    }

    async _ownClaim(path, hash) {
      const key = joinPath(path), w = this._writing || (this._writing = new Set()); w.add(key);
      try { return await this.ledger.claim(this.id, path, hash); } finally { w.delete(key); }
    }
    async setPeer(traceid, pubHex, tags, extra = {}) {
      const pub = assertPubHex(pubHex);
      const tid = assertTraceid(traceid);
      const system = !!extra._system;
      const skipLaws = extra.laws === false;
      const blobExtra = Object.assign({}, extra);
      const bulk = !!extra._bulk; // one of many: the caller settles what follows once, at the end
      delete blobExtra._system; delete blobExtra._bulk;
      delete blobExtra.laws;
      const list = [...new Set((tags || []).map(String).map((s) => s.trim()).filter((s) => s && !this._systemTags.has(s) && !this._rules.has(s)))];
      const path = this.peerPath(tid, pub);
      const chat = this.chatPath(tid, pub);
      const dyad = threadTag(pub);
      if (!list.length) {
        await this.clearPathTags(path).catch(() => {});
        await this.clearPathTags(chat).catch(() => {});
        // Patch index before ledger.claim so db.watch listeners immediately see the updated tags.
        this._patchTagIndex(pub, tid, [], null);
        return this._ownClaim(path, "");
      }
      const withDyad = (!skipLaws && dyad && pub !== this.id.pubHex && !list.includes(dyad)) ? list.concat([dyad]) : list;
      const h = await this.blobs.putJSON(Object.assign({}, blobExtra, { traceid: tid, tags: withDyad }));
      const via = String(blobExtra.via || "").toLowerCase();
      this._patchTagIndex(pub, tid, withDyad, {
        traceid: tid, path,
        via: PUB_RE.test(via) && via !== pub ? via : "",
        ...(Array.isArray(blobExtra.viaAll) && blobExtra.viaAll.length ? { viaAll: blobExtra.viaAll.slice() } : {}),
        ...(blobExtra.autoRule ? { autoRule: String(blobExtra.autoRule), autoWhen: Number(blobExtra.autoWhen) || 0 } : {}),
        ...(Array.isArray(blobExtra.autoRules) && blobExtra.autoRules.length ? { autoRules: blobExtra.autoRules.slice() } : {}),
        ...(Array.isArray(blobExtra.autoProofs) && blobExtra.autoProofs.length ? { autoProofs: blobExtra.autoProofs.slice() } : {}),
        depth: Math.max(0, Math.min(64, Math.floor(Number(blobExtra.depth)) || 0)),
        at: String(blobExtra.at || ""),
        cap: parseCap(blobExtra.cap),
      });
      const rec = await this._ownClaim(path, h);
      if (!skipLaws && !bulk && dyad && pub !== this.id.pubHex) {
        try {
          const doc = await this.readPolicyDoc();
          if (!Object.prototype.hasOwnProperty.call(doc, joinPath(path))) await this.setPathTags(path, ["::::" + dyad]);
          if (!Object.prototype.hasOwnProperty.call(doc, joinPath(chat))) await this.setPathTags(chat, ["::::" + dyad]);
        } catch { /* no policy doc yet */ }
      }
      // Taking one tag off a peer can be the very tag that let him introduce people, so the
      // roster write is the moment to retire what he vouched for — not some later edit that
      // happens to touch a law. Re-issuing a derived relation runs inside reconcile already,
      // and that pass holds the lock, so this stays a no-op there instead of recursing.
      if (bulk) return rec;
      await this.reconcileDerived();
      this._vouchSoon();
      return rec;
    }

    async tagUser(tag, pubHex, info = {}) {
      const name = String(tag || "").trim();
      if (!name) throw new Error("tag empty");
      const pub = assertPubHex(pubHex);
      const cur = await this.tagsOf(pub);
      const tid = info.traceid || (await this.peerInfo(pub)).traceid;
      return this.setPeer(tid, pub, [...new Set(cur.concat([name]))], info);
    }

    async linkPeer(traceid, pubHex, tag, opts = {}) {
      const name = String(tag || "").trim();
      if (!name) throw new Error("linkPeer needs tag");
      await this.tagUser(name, pubHex, { traceid });
      if (opts.seedPaths === false) return { tag: name, pubHex };
      // Quiet public roots only — activity stays private (empty default); never auto-seed it.
      for (const root of ["hub", "contact", "profile", "store", "topic", "key"]) {
        const scope = await this.pathTagsFor(root);
        if (scope && scope.cut) continue;
        if (scope && scope.tags && scope.tags.length) continue;
        const defs = (window.LT.DEFAULTS && LT.DEFAULTS.defaultPathTags && LT.DEFAULTS.defaultPathTags[root]) || [];
        if (!defs.length) continue;
        const t = parsePathTag(defs[0]);
        if (!t) continue;
        const raw = formatPathTag({
          mode: t.mode || "E",
          freq: t.freq,
          xfer: t.xfer || (root === "hub" || root === "store" || root === "topic" ? "L" : "D"),
          audit: t.audit || "O",
          tag: name,
        });
        if (raw) await this.setPathTags([root], [raw]);
      }
      return { tag: name, pubHex };
    }

    /** Why sync works / blocked — for UI and ops. */
    async explainLink(peerPub, theirPolicy = null) {
      const reasons = [];
      const tagged = await this.tagsOf(peerPub);
      if (!tagged.length) reasons.push("not-tagged");
      const mine = await this.policyFor(peerPub, { dwellMs: 0 });
      const known = theirPolicy != null;
      const jobs = this.consensusJobs(mine, theirPolicy);
      if (!known) reasons.push("await-policy");
      if (!jobs.length) reasons.push("no-shared-path");
      else {
        const live = jobs.filter((j) => j.known && (j.canReq || j.canSup));
        if (known && !live.length) reasons.push("mode-mismatch");
      }
      const ok = tagged.length > 0 && jobs.some((j) => j.known && (j.canReq || j.canSup));
      return {
        ok, tagged, known, jobs,
        reasons,
        hint: reasons.includes("not-tagged") ? "trust.linkPeer(tid, pub, 'friend')"
          : reasons.includes("await-policy") ? "needs one Port visit / policy exchange"
          : reasons.includes("no-shared-path") ? "setPathTags on shared roots or linkPeer"
          : reasons.includes("mode-mismatch") ? "check xferDir pair (e.g. R needs peer S)"
          : ok ? "ready" : "blocked",
      };
    }
    async untagUser(tag, pubHex) {
      const pub = assertPubHex(pubHex);
      const cur = await this.tagsOf(pub);
      const tid = (await this.peerInfo(pub)).traceid;
      return this.setPeer(tid, pub, cur.filter((t) => t !== tag));
    }
    async tagMembers(tag) {
      if (isEveryone(tag)) return null;
      const set = new Set((await this._idx()).tagToPubs.get(tag) || []);
      if (isThreadTag(tag)) set.add(tag.slice(THREAD_PREFIX.length).toLowerCase());
      return set;
    }
    async peerInTag(tag, pubHex) {
      if (!tag || !pubHex) return false;
      if (isEveryone(tag)) return true;
      const pub = String(pubHex).toLowerCase();
      if (isThreadTag(tag) && tag.slice(THREAD_PREFIX.length).toLowerCase() === pub) return true;
      const members = await this.tagMembers(tag);
      return !!(members && (members.has(pubHex) || members.has(pub)));
    }
    async allTags() { return [...(await this._idx()).tagToPubs.keys()]; }
    async tagsOf(pubHex) { return [...((await this._idx()).pubToTags.get(pubHex) || [])]; }
    async taggedPubs() { return [...(await this._idx()).pubToTags.keys()]; }
    async directory() {
      const idx = await this._idx();
      const people = [];
      for (const [pub, info] of idx.pubToInfo.entries()) {
        const tags = [...(idx.pubToTags.get(pub) || [])].filter((t) => !isThreadTag(t));
        people.push({
          pub, tid: (info && info.traceid) || "", tags,
          via: (info && info.via) || "", depth: (info && info.depth) | 0,
          at: (info && info.at) || "", cap: formatCap(info && info.cap),
        });
      }
      people.sort((a, b) => String(a.tid).localeCompare(String(b.tid)) || a.pub.localeCompare(b.pub));
      const tags = [...idx.tagToPubs.keys()].filter((t) => !isThreadTag(t)).sort();
      return { tags, people };
    }
    /** Derived contacts grouped by the middleman who vouched for them (read-only visibility). */
    async introduced() {
      const idx = await this._idx();
      const groups = new Map();
      for (const [pub, info] of idx.pubToInfo.entries()) {
        if (!info.via) continue;
        let g = groups.get(info.via);
        if (!g) {
          const mid = idx.pubToInfo.get(info.via);
          g = { via: info.via, viaTid: (mid && mid.traceid) || "", people: [] };
          groups.set(info.via, g);
        }
        g.people.push({
          pub, tid: info.traceid || "",
          depth: info.depth | 0, at: info.at || "", cap: formatCap(info.cap),
          tags: [...(idx.pubToTags.get(pub) || [])].filter((t) => !isThreadTag(t)),
        });
      }
      for (const g of groups.values())
        g.people.sort((a, b) => String(a.tid).localeCompare(String(b.tid)) || a.pub.localeCompare(b.pub));
      return {
        groups: [...groups.values()].sort((a, b) =>
          String(a.viaTid).localeCompare(String(b.viaTid)) || a.via.localeCompare(b.via)),
      };
    }

    // ---- vouch · circle · tags ---------------------------------------------------------------
    // A relation is fenced to its own peer (::::p:<pub>), so nobody can see whom I trust unless
    // I say so. The vouch doc is that statement: only tags I chose to share, only my own word
    // (never somebody's introduction), signed in my home where nobody else can write.
    vouchPath() { return [...this.home(), VOUCH_NAME]; }
    async _authorJSON(path) {
      const segs = splitPath(path);
      const author = String(segs[2] || "").toLowerCase();
      let own = null;
      for (const c of await this.ledger.at(joinPath(segs))) {
        if (String(c.pub || "").toLowerCase() === author && (!own || c.ts > own.ts)) own = c;
      }
      if (!own || !own.hash) return null;
      return this.blobs.getJSON(own.hash).catch(() => null);
    }
    async vouchShare() {
      const doc = await this._authorJSON(this.vouchPath());
      if (doc && Array.isArray(doc.share)) return doc.share.map(String);
      return (window.LT.TAG_PRESETS || []).filter((p) => p.share).map((p) => p.tag);
    }
    async setVouchShare(tag, on) {
      const name = String(tag || "").trim();
      if (!name || isThreadTag(name) || isEveryone(name)) throw new Error("bad tag");
      const share = new Set(await this.vouchShare());
      if (on) share.add(name); else share.delete(name);
      return this.publishVouch([...share]);
    }
    /** Rewrite my vouch doc from my own relations. No write when nothing changed. */
    async publishVouch(share, opts) {
      clearTimeout(this._vouchT);
      this._vouchT = null;
      const tags = new Set(share || await this.vouchShare());
      const idx = await this._idx();
      const people = {};
      for (const [pub, info] of idx.pubToInfo) {
        if (info.via || pub === this.id.pubHex) continue;
        const t = [...(idx.pubToTags.get(pub) || [])].filter((x) => tags.has(x)).sort();
        if (t.length) people[pub] = { tid: info.traceid || "", tags: t };
      }
      const cur = await this._authorJSON(this.vouchPath());
      const rootsIn = opts && opts.roots && typeof opts.roots === "object" ? opts.roots : (cur && cur.roots && typeof cur.roots === "object" ? cur.roots : null);
      const doc = { share: [...tags].sort(), people, ...(rootsIn && Object.keys(rootsIn).length ? { roots: rootsIn } : {}) };
      if (cur && U.canon(cur) === U.canon(doc)) return doc;
      await this.ledger.claim(this.id, this.vouchPath(), await this.blobs.putJSON(doc));
      return doc;
    }
    _vouchSoon() {
      clearTimeout(this._vouchT);
      this._vouchT = setTimeout(() => { this.publishVouch().catch((e) => console.error("vouch", e)); }, VOUCH_MS);
    }
    stop() {
      clearTimeout(this._stanceTimer); this._stanceTimer = null;
      clearTimeout(this._vouchT); this._vouchT = null;
      this._stanceFns.clear();
    }
    /**
     * How the people I trust see one person, per tag of mine. Sources: each contact's vouch doc
     * (persistent, their choice) and, if given, rosters they showed me in a live meeting.
     * `heard` counts contacts whose vouch I hold at all — silence is not distrust.
     */
    async circle(pubHex, opts = {}) {
      const x = assertPubHex(pubHex), idx = await this._idx(), vs = await this._ensureVouchStore();
      const rosters = typeof opts.rosters === "function" ? opts.rosters : null, all = [];
      for (const [pub, info] of idx.pubToInfo) {
        if (pub === x || pub === this.id.pubHex || !info.traceid) continue;
        const srcMap = vs.bySrc.get(pub), tags = new Set((srcMap && srcMap.get(x)) || []);
        const live = rosters ? rosters(pub) : null;
        if (live && typeof live === "object") {
          for (const [tag, list] of Object.entries(live)) if (!isEveryone(tag) && !isThreadTag(tag) && (list || []).some((e) => String((e && e.pub) || "").toLowerCase() === x)) tags.add(tag);
        }
        for (const t of [...tags]) if (isThreadTag(t)) tags.delete(t);
        all.push({ pub, tid: info.traceid, via: info.via || "", seen: vs.seenSrc.has(pub) || !!live, myTags: [...(idx.pubToTags.get(pub) || [])].filter((t) => !isThreadTag(t)), tags: [...tags].sort() });
      }
      const vouchers = all.filter((v) => v.tags.length), scopes = [];
      for (const [tag, set] of idx.tagToPubs) {
        if (isThreadTag(tag)) continue;
        const members = new Set([...set].filter((p) => p !== x && p !== this.id.pubHex));
        if (!members.size) continue;
        const inside = all.filter((v) => members.has(v.pub));
        scopes.push({ tag, size: members.size, heard: inside.filter((v) => v.seen).length, vouch: inside.filter((v) => v.tags.length).map((v) => v.pub) });
      }
      scopes.sort((a, b) => (b.vouch.length / b.size) - (a.vouch.length / a.size) || b.size - a.size || a.tag.localeCompare(b.tag));
      const tally = {};
      for (const v of vouchers) for (const t of v.tags) tally[t] = (tally[t] || 0) + 1;
      const need = Math.floor(vouchers.length / 2) + 1;
      const suggest = Object.keys(tally).filter((t) => tally[t] >= need).sort((a, b) => tally[b] - tally[a] || a.localeCompare(b));
      const xTid = String(opts.tid || (idx.pubToInfo.get(x) || {}).traceid || "");
      const theirs = xTid ? await this._authorJSON(["contact", xTid, x, VOUCH_NAME]).catch(() => null) : null;
      const mutual = theirs && theirs.people ? Object.keys(theirs.people).filter((p) => idx.pubToInfo.has(p) && p !== this.id.pubHex).map((p) => ({ pub: p, tid: idx.pubToInfo.get(p).traceid || "" })) : null;
      return { pub: x, tid: xTid, mine: [...(idx.pubToTags.get(x) || [])].filter((t) => !isThreadTag(t)), people: all.length, heard: all.filter((v) => v.seen).length, vouchers, scopes, tally, suggest, mutual };
    }
    /** Incremental vouch index: O(deg(src)) update on one peer's vouch change; avoids full rebuilds. */
    _indexVouchDoc(store, src, doc) {
      const { bySrc, byTarget, seenSrc, bySrcRoots, byTargetTid } = store, prev = bySrc.get(src);
      if (prev) { for (const t of prev.keys()) { const m = byTarget.get(t); if (m) { m.delete(src); if (!m.size) byTarget.delete(t); } } bySrc.delete(src); }
      bySrcRoots.delete(src);
      if (!doc || typeof doc !== "object") { seenSrc.delete(src); return; }
      seenSrc.add(src);
      if (doc.roots && typeof doc.roots === "object") bySrcRoots.set(src, Object.assign({}, doc.roots));
      const next = new Map();
      for (const [target, e] of Object.entries(doc.people || {})) {
        const t = String(target).toLowerCase(); if (!PUB_RE.test(t)) continue;
        const tags = Array.isArray(e && e.tags) ? e.tags.map(String) : [];
        if (e && e.tid && !byTargetTid.has(t)) byTargetTid.set(t, String(e.tid));
        next.set(t, tags);
        let m = byTarget.get(t); if (!m) { m = new Map(); byTarget.set(t, m); }
        m.set(src, tags);
      }
      if (next.size) bySrc.set(src, next);
    }
    updateVouch(srcPub, doc) {
      if (!this._vouchStore) return;
      const src = String(srcPub || "").toLowerCase();
      if (!PUB_RE.test(src) || src === this.id.pubHex) return;
      this._indexVouchDoc(this._vouchStore, src, doc);
    }
    async _ensureVouchStore() {
      const now = Date.now();
      if (this._vouchStore && this._vouchStore.epoch === this.stanceEpoch && now - this._vouchStore.at < 30000) return this._vouchStore;
      const idx = await this._idx(), store = { at: now, epoch: this.stanceEpoch, bySrc: new Map(), byTarget: new Map(), seenSrc: new Set(), bySrcRoots: new Map(), byTargetTid: new Map() };
      for (const [pub, info] of idx.pubToInfo) {
        if (pub === this.id.pubHex || !info.traceid) continue;
        const doc = await this._authorJSON(["contact", info.traceid, pub, VOUCH_NAME]);
        if (doc && typeof doc === "object") this._indexVouchDoc(store, pub, doc);
      }
      this._vouchStore = store;
      return store;
    }
    async impressions(pubs) {
      const idx = await this._idx(), vs = await this._ensureVouchStore(), out = {};
      for (const p of pubs || []) {
        const pub = String(p || "").toLowerCase();
        if (!PUB_RE.test(pub) || out[pub]) continue;
        const mine = [...(idx.pubToTags.get(pub) || [])].filter((t) => !isThreadTag(t));
        const vc = vs.byTarget.has(pub) ? vs.byTarget.get(pub).size : 0, me = pub === this.id.pubHex;
        out[pub] = { me, mine, vouch: vc, level: me ? 5 : (mine.length ? 2 : 0) + (vc >= 5 ? 3 : vc >= 2 ? 2 : vc ? 1 : 0) };
      }
      return out;
    }
    /** Every tag I use or could use: members, laws (path + clock) and whether I vouch with it. */
    async tagCatalog() {
      const idx = await this._idx();
      const doc = await this.readPolicyDoc();
      const share = new Set(await this.vouchShare());
      const laws = new Map();
      for (const [path, list] of Object.entries(doc)) {
        for (const s of Array.isArray(list) ? list : []) {
          const t = parsePathTag(s);
          if (!t || !t.tag || isThreadTag(t.tag) || isEveryone(t.tag)) continue;
          if (!laws.has(t.tag)) laws.set(t.tag, []);
          laws.get(t.tag).push({ path: splitPath(path), raw: t.raw, mode: t.mode, freq: t.freq, xfer: t.xfer, audit: t.audit });
        }
      }
      const presets = window.LT.TAG_PRESETS || [];
      const presetMap = new Map();
      const rankMap = new Map();
      presets.forEach((p, i) => { presetMap.set(p.tag, p); rankMap.set(p.tag, i); });
      const names = new Set(presets.map((p) => p.tag));
      for (const t of idx.tagToPubs.keys()) if (!isThreadTag(t)) names.add(t);
      for (const t of laws.keys()) names.add(t);
      const defRank = presets.length;
      return [...names].map((tag) => {
        const p = presetMap.get(tag);
        return {
          tag, members: (idx.tagToPubs.get(tag) || new Set()).size, shared: share.has(tag),
          preset: p ? { label: p.label, hint: p.hint } : null,
          laws: (laws.get(tag) || []).sort((a, b) => a.path.length - b.path.length || joinPath(a.path).localeCompare(joinPath(b.path))),
        };
      }).sort((a, b) => (rankMap.has(a.tag) ? rankMap.get(a.tag) : defRank) - (rankMap.has(b.tag) ? rankMap.get(b.tag) : defRank) || b.members - a.members || a.tag.localeCompare(b.tag));
    }
    /**
     * One tag's law at one path: patch {freq, mode, xfer, audit} edits or adds it, null removes
     * it. Other tags at that path are untouched; the last law gone leaves the path inheriting.
     * patch.row "L" | "D" addresses one row of a tag that holds two (claims row, raw row);
     * {row, off: true} drops just that row.
     */
    async setTagLaw(path, tag, patch) {
      const name = String(tag || "").trim();
      if (!name || isThreadTag(name)) throw new Error("bad tag");
      const segs = splitPath(path);
      const key = joinPath(segs);
      const doc = await this.readPolicyDoc();
      const list = (Array.isArray(doc[key]) ? doc[key] : []).map(parsePathTag).filter(Boolean);
      const row = patch && (patch.row === "L" || patch.row === "D") ? patch.row : null;
      const match = (t) => t.tag === name && (!row || (t.xfer || "D") === row);
      const i = list.findIndex(match);
      if (patch == null || patch.off) {
        if (i < 0) return null;
        if (patch == null) for (let j = list.length - 1; j >= 0; j--) { if (list[j].tag === name) list.splice(j, 1); }
        else list.splice(i, 1);
      } else {
        const preset = (window.LT.TAG_PRESETS || []).find((p) => p.tag === name);
        const fallback = (preset && preset.laws && preset.laws[key])
          || ((window.LT.DEFAULTS && LT.DEFAULTS.defaultPathTags && LT.DEFAULTS.defaultPathTags[segs[0]]) || [])[0]
          || "E:86400:D:O:" + name;
        const base = i >= 0 ? list[i] : (row && list.find((t) => t.tag === name)) || parsePathTag(fallback);
        const next = {};
        for (const f of ["mode", "freq", "xfer", "audit"]) next[f] = patch[f] !== undefined ? patch[f] : base[f];
        if (row) next.xfer = row;
        const t = parsePathTag(formatPathTag(Object.assign(next, { tag: name })));
        if (!t) throw new Error("invalid law");
        if (i >= 0) list[i] = t; else list.push(t);
      }
      if (list.length) doc[key] = list.map((t) => t.raw);
      else delete doc[key];
      await this.writePolicyDoc(doc);
      await this.reconcileDerived();
      return list.find(match) || null;
    }
    /** First use of a preset tag brings its laws, unless some law already names it. */
    async adoptTag(tag) {
      const p = (window.LT.TAG_PRESETS || []).find((x) => x.tag === tag);
      if (!p || !p.laws || !Object.keys(p.laws).length) return false;
      const doc = await this.readPolicyDoc();
      for (const list of Object.values(doc)) {
        if ((Array.isArray(list) ? list : []).some((s) => { const t = parsePathTag(s); return t && t.tag === tag; })) return false;
      }
      for (const [root, raw] of Object.entries(p.laws)) {
        const key = joinPath(splitPath(root));
        const t = parsePathTag(raw);
        if (!t || (Array.isArray(doc[key]) && !doc[key].length)) continue; // a cut stays a cut
        doc[key] = (Array.isArray(doc[key]) ? doc[key] : []).concat([t.raw]);
      }
      await this.writePolicyDoc(doc);
      await this.reconcileDerived();
      return true;
    }
    async pubsByTraceid(traceid) {
      const tid = String(traceid || "").trim();
      if (!tid) return [];
      const idx = await this._idx();
      const out = [];
      for (const [pub, info] of idx.pubToInfo.entries()) {
        if (info && info.traceid === tid) out.push(pub);
      }
      return out;
    }
    /**
     * Resolve signer selector to concrete pub keys.
     * selector: { keys?:[], tids?:[], tags?:[], includeSelf?:bool }
     */
    async selectorPubs(selector = {}) {
      const out = new Set();
      const keys = Array.isArray(selector.keys) ? selector.keys : [];
      const tids = Array.isArray(selector.tids) ? selector.tids : [];
      const tags = Array.isArray(selector.tags) ? selector.tags : [];
      if (selector.includeSelf) out.add(this.id.pubHex);
      for (const k of keys) {
        const pub = String(k || "").trim().toLowerCase();
        if (PUB_RE.test(pub)) out.add(pub);
      }
      for (const tid of tids) for (const pub of await this.pubsByTraceid(tid)) out.add(pub);
      for (const tag of tags) {
        const members = await this.tagMembers(String(tag || "").trim());
        if (!members) continue;
        for (const pub of members) out.add(String(pub || "").toLowerCase());
      }
      return out;
    }

    exRoot() { return [...this.policyPath(), "x"]; }
    pRoot() { return [...this.policyPath(), "p"]; }
    exPath(pathKey, pub) { return [...this.exRoot(), encodeURIComponent(pathKey), assertPubHex(pub)]; }
    pPath(pathKey) { return [...this.pRoot(), encodeURIComponent(pathKey)]; }
    isCutSync(pathKey, pub) { const m = this._exIndex && this._exIndex.get(pathKey), t = m && m.get(String(pub || "").toLowerCase()); return !!(t && t.mode === "X"); }
    personCutsAt(path) { const m = this._exIndex && this._exIndex.get(joinPath(splitPath(path))), out = []; if (m) for (const [p, t] of m) if (t && t.mode === "X") out.push(p); return out; }
    personCutPaths(pub) { const p = String(pub || "").toLowerCase(), out = []; if (this._exIndex) for (const [k, m] of this._exIndex) { const t = m.get(p); if (t && t.mode === "X") out.push(k.split(SEP).join("/")); } return out; }
    /** One ledger pass over contact/<me>/tag feeding base, per-path circle laws (p), and private exceptions (x). */
    async _readPolicyLayers() {
      const root = this.policyPath(), mine = this.id.pubHex, pLat = new Map(), xLat = new Map(), memo = new Map();
      let baseC = null;
      await this.ledger.each(root, (c) => {
        if (c.pub !== mine) return;
        const segs = String(c.path || "").split(SEP);
        if (segs.length === root.length) { if (!baseC || c.ts > baseC.ts) baseC = c; return; }
        if (segs.length === root.length + 2 && segs[root.length] === "p") {
          const enc = segs[root.length + 1], prev = pLat.get(enc);
          if (!prev || c.ts > prev.ts || (c.ts === prev.ts && String(c.hash || "") > String(prev.hash || ""))) pLat.set(enc, { enc, hash: c.hash, ts: c.ts });
        } else if (segs.length === root.length + 3 && segs[root.length] === "x" && PUB_RE.test(segs[root.length + 2])) {
          const enc = segs[root.length + 1], pub = segs[root.length + 2].toLowerCase(), k = enc + "\0" + pub, prev = xLat.get(k);
          if (!prev || c.ts > prev.ts) xLat.set(k, { enc, pub, hash: c.hash, ts: c.ts });
        }
      });
      const getJ = async (h) => { if (!h) return null; if (!memo.has(h)) memo.set(h, (await this.blobs.getJSON(h).catch(() => null)) || null); return memo.get(h); };
      const known = this._known; let base = {}, late = false;
      if (baseC && baseC.hash) {
        const d = await getJ(baseC.hash), bad = d == null || typeof d !== "object" || Array.isArray(d);
        // Another of my devices said there are new rules and the words are still on their way: the ones I know stay in force.
        if (bad && !known) throw new Error("bad policy doc"); late = bad; base = bad ? Object.assign({}, known.base) : d;
      }
      const pMap = new Map(), xMap = new Map();
      for (const e of pLat.values()) {
        const j = await getJ(e.hash); let pk; try { pk = decodeURIComponent(e.enc); } catch { continue; }
        // A rule whose words have not arrived is not "no rule": what was known stands, and where nothing was, it is closed.
        if (!j || typeof j !== "object") { if (e.hash) late = true; if (e.hash) pMap.set(pk, known && known.pMap.has(pk) ? known.pMap.get(pk) : known && known.base[pk] ? known.base[pk].slice() : []); continue; }
        if (j.d) pMap.set(pk, null);
        else if (Array.isArray(j.t)) pMap.set(pk, j.t.slice());
      }
      for (const e of xLat.values()) {
        const j = await getJ(e.hash); let pk; try { pk = decodeURIComponent(e.enc); } catch { continue; }
        const held = !j && e.hash && known && known.xMap.get(pk) && known.xMap.get(pk).get(e.pub); if (!held && (!j || typeof j.m !== "string")) continue;
        const t = held || parsePathTag(j.m + ":" + threadTag(e.pub)); if (!t) continue;
        let pm = xMap.get(pk); if (!pm) { pm = new Map(); xMap.set(pk, pm); }
        pm.set(e.pub, t);
      }
      return { base, pMap, xMap, late };
    }
    async _ownPolicyClaim(path, hash, ts) {
      const key = joinPath(path), w = this._writing || (this._writing = new Set()); w.add(key);
      try { return await this.ledger.claim(this.id, path, hash, "", ts); } finally { w.delete(key); }
    }
    _patchPolicyEntry(pk, nextListOrNull) {
      if (!this._layers) return;
      this._layers.pMap.set(pk, nextListOrNull === null ? null : nextListOrNull.slice());
      if (nextListOrNull === null) delete this._layers.doc[pk];
      else this._layers.doc[pk] = nextListOrNull.slice();
      if (this._policyIdx) {
        if (nextListOrNull === null) this._policyIdx.delete(pk);
        else if (!nextListOrNull.length) this._policyIdx.set(pk, { tags: [], cut: true });
        else { const tags = []; for (const s of nextListOrNull) { const t = parsePathTag(s); if (t) tags.push(t); } this._policyIdx.set(pk, { tags, cut: !tags.length }); }
      }
      this.bumpStance();
    }
    async _ensurePolicyLayers() {
      if (!this._policyDirty && this._layers) return this._layers;
      if (this._layers && this._staleTill > U.now()) return this._layers;
      const { base, pMap, xMap, late } = await this._readPolicyLayers();
      // One-time migration: any legacy private one-person law found in published base moves to tag/x!
      const moved = [];
      for (const [pk, raw] of Object.entries(base)) {
        if (!Array.isArray(raw) || !raw.length) continue;
        const keep = [];
        for (const s of raw) {
          const t = parsePathTag(s);
          if (t && isThreadTag(t.tag) && !isDyadLaw(pk, t)) moved.push([pk, t.tag.slice(THREAD_PREFIX.length).toLowerCase(), t.raw]);
          else keep.push(s);
        }
        if (keep.length !== raw.length) { if (keep.length) base[pk] = keep; else delete base[pk]; }
      }
      if (moved.length) {
        for (const [pk, pub, raw] of moved) {
          await this.setPersonLaw(pk, pub, raw);
          const t = parsePathTag(raw);
          if (t) { let pm = xMap.get(pk); if (!pm) { pm = new Map(); xMap.set(pk, pm); } pm.set(pub, t); }
        }
        await this._ownPolicyClaim(this.policyPath(), await this.blobs.putJSON(base), U.now());
      }
      const doc = {};
      for (const [k, v] of Object.entries(base)) doc[k] = Array.isArray(v) ? v.slice() : v;
      for (const [pk, v] of pMap) { if (v === null) delete doc[pk]; else doc[pk] = v.slice(); }
      const entries = [];
      for (const [path, raw] of Object.entries(doc)) {
        const list = Array.isArray(raw) ? raw : [];
        if (!list.length) entries.push({ path, cut: true, tags: [] });
        else for (const s of list) { const t = parsePathTag(s); if (t) entries.push({ path, ...t }); }
      }
      // MI workspaces hold private agent chats/notes about people; cutting activityHome/mi here ensures
      // older seeded identities never inherit friend-sync unless the owner explicitly widens them.
      const miSeg = window.LT.MI_SEG || "mi";
      for (const seg of [joinPath(this.activityHome()), joinPath([...this.activityHome(), miSeg]), joinPath(this.exRoot())]) {
        if (!Object.prototype.hasOwnProperty.call(doc, seg)) entries.push({ path: seg, cut: true, tags: [] });
      }
      this._exIndex = xMap;
      this._policyIdx = indexPathEntries(entries);
      this._layers = this._known = { base, pMap, xMap, doc }; if (!late && this._staleTill) this.bumpStance();
      this._staleTill = late ? U.now() + 400 : 0; this._policyDirty = late;
      return this._layers;
    }
    async setPersonLaw(path, pubHex, specOrNull, opts = null) {
      const pk = joinPath(splitPath(path)), pub = assertPubHex(pubHex), ts = opts && opts.claimTs != null ? opts.claimTs : U.now();
      let parsed = null;
      if (specOrNull) {
        const s = String(specOrNull).trim(), raw = isThreadTag(s.split(":").slice(4).join(":")) ? s : (s + ":" + threadTag(pub));
        parsed = parsePathTag(raw); if (!parsed) throw new Error("invalid person law");
        const h = await this.blobs.putJSON({ m: parsed.raw.slice(0, parsed.raw.lastIndexOf(":" + parsed.tag)) });
        await this._ownPolicyClaim(this.exPath(pk, pub), h, ts);
      } else await this._ownPolicyClaim(this.exPath(pk, pub), "", ts);
      if (this._exIndex) {
        let pm = this._exIndex.get(pk);
        if (parsed) { if (!pm) { pm = new Map(); this._exIndex.set(pk, pm); } pm.set(pub, parsed); }
        else if (pm) { pm.delete(pub); if (!pm.size) this._exIndex.delete(pk); }
        this.bumpStance();
      } else this.invalidatePolicy();
      return parsed;
    }
    async _writePathLaw(pk, listOrNull, opts = null) {
      const h = await this.blobs.putJSON(listOrNull === null ? { d: 1 } : { t: listOrNull });
      return this._ownPolicyClaim(this.pPath(pk), h, opts && opts.claimTs != null ? opts.claimTs : U.now());
    }
    async _shrinkBaseIfPresent(pk, next, opts = null) {
      // Fail-safe for older readers reading only base: never leave base wider than what I just set.
      const base = this._layers && this._layers.base;
      if (!base || !Object.prototype.hasOwnProperty.call(base, pk)) return;
      if (next === null) delete base[pk];
      else if (!next.length) base[pk] = [];
      else { const s = new Set(next), kept = (Array.isArray(base[pk]) ? base[pk] : []).filter((x) => s.has(x)); if (kept.length === (base[pk] || []).length) return; base[pk] = kept; }
      await this._ownPolicyClaim(this.policyPath(), await this.blobs.putJSON(base), opts && opts.claimTs != null ? opts.claimTs : U.now());
    }
    /** Rules that could not be read are not "no rules": until they are read again nothing is written over them. */
    async readPolicyDoc() {
      this._rulesUnread = true; const { doc, xMap } = await this._ensurePolicyLayers(), out = {}; this._rulesUnread = false;
      for (const [k, v] of Object.entries(doc)) out[k] = Array.isArray(v) ? v.slice() : v;
      for (const [pk, pm] of xMap) { const cur = Array.isArray(out[pk]) ? out[pk].slice() : []; for (const t of pm.values()) if (!cur.includes(t.raw)) cur.push(t.raw); out[pk] = cur; }
      this._rulesUnread = !!this._staleTill; return out;
    }
    async writePolicyDoc(doc, opts = null) {
      if (this._rulesUnread) throw new Error("rules not read: nothing written");
      const layers = await this._ensurePolicyLayers(), base = {}, nextEx = new Map(), prevP = layers.pMap, prevEx = layers.xMap, jobs = [];
      for (const [pk, raw] of Object.entries(doc || {})) {
        const list = Array.isArray(raw) ? raw : [];
        if (!list.length) { base[pk] = []; continue; }
        const keep = [];
        for (const s of list) {
          const t = parsePathTag(s);
          if (t && isThreadTag(t.tag) && !isDyadLaw(pk, t)) {
            const pub = t.tag.slice(THREAD_PREFIX.length).toLowerCase();
            let pm = nextEx.get(pk); if (!pm) { pm = new Map(); nextEx.set(pk, pm); } pm.set(pub, t);
          } else keep.push(s);
        }
        if (keep.length) base[pk] = keep;
      }
      const sameArr = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
      const isDyadOnly = (pk, list) => Array.isArray(list) && list.length > 0 && list.every((s) => isDyadLaw(pk, parsePathTag(s)));
      const ts = opts && opts.claimTs != null ? opts.claimTs : U.now(), pubHex = this.id.pubHex;
      const pWrites = [];
      for (const [pk, list] of Object.entries(base)) {
        if (isDyadOnly(pk, list)) continue; // implicit 2-person /to/ dyad laws stay in base; only circle laws split into tag/p!
        const prev = prevP.has(pk) ? prevP.get(pk) : layers.base[pk];
        if (!sameArr(prev, list)) { pWrites.push([pk, list]); layers.pMap.set(pk, list.slice()); }
      }
      for (const pk of new Set([...prevP.keys(), ...Object.keys(layers.base)])) {
        const prev = prevP.has(pk) ? prevP.get(pk) : layers.base[pk];
        if (prev != null && !isDyadOnly(pk, prev) && !Object.prototype.hasOwnProperty.call(base, pk)) { pWrites.push([pk, null]); layers.pMap.set(pk, null); }
      }
      // Write all changed per-path claims + base in ONE blob batch and ONE ledger batch (1 IDB tx each!).
      const blobMap = new Map(), claimSpecs = [];
      const addBlob = async (obj) => { const bytes = U.utf8(U.canon(obj)), h = U.hex(await U.sha256(bytes)); blobMap.set(h, bytes); return h; };
      const baseH = await addBlob(base);
      claimSpecs.push([joinPath(this.policyPath()), baseH]);
      for (let i = 0; i < pWrites.length; i += 64) {
        await Promise.all(pWrites.slice(i, i + 64).map(async ([pk, list]) => {
          claimSpecs.push([joinPath(this.pPath(pk)), await addBlob(list === null ? { d: 1 } : { t: list })]);
        }));
      }
      if (typeof this.blobs.tree.setMany === "function") {
        await this.blobs.tree.setMany([...blobMap.entries()].map(([h, b]) => ["blob\n" + h, b]));
        for (const [h, b] of blobMap) if (this.blobs._notePut) this.blobs._notePut(h, b.length);
      } else { for (const b of blobMap.values()) await this.blobs.put(b); }
      let rec = null;
      if (typeof this.ledger.tree.setMany === "function") {
        const pairs = [];
        for (let i = 0; i < claimSpecs.length; i += 64) {
          const part = await Promise.all(claimSpecs.slice(i, i + 64).map(async ([key, hash]) => {
            const sig = U.hex(await this.id.sign(U.utf8(U.canon({ path: key, hash, meta: "", ts, pub: pubHex }))));
            return { key, sk: key + "\n\u0001" + pubHex, rec: { hash, meta: "", ts, sig } };
          }));
          for (const it of part) pairs.push(it);
        }
        await this.ledger.tree.setMany(pairs.map((it) => [it.sk, it.rec]));
        for (const it of pairs) if (this.ledger._noteWrite) this.ledger._noteWrite(it.sk, it.key, it.rec.sig);
        rec = { path: pairs[0].key, pub: pubHex, ...pairs[0].rec };
      } else {
        for (const [key, hash] of claimSpecs) rec = await this._ownPolicyClaim(key.split(SEP), hash, ts);
      }
      const exJobs = [];
      for (const [pk, pm] of nextEx) for (const [pub, t] of pm) if (!prevEx.get(pk) || !prevEx.get(pk).get(pub) || prevEx.get(pk).get(pub).raw !== t.raw) exJobs.push(() => this.setPersonLaw(pk, pub, t.raw, opts));
      for (const [pk, pm] of prevEx) for (const pub of pm.keys()) if (!(nextEx.get(pk) && nextEx.get(pk).has(pub))) exJobs.push(() => this.setPersonLaw(pk, pub, null, opts));
      for (let i = 0; i < exJobs.length; i += 64) await Promise.all(exJobs.slice(i, i + 64).map((f) => f()));
      layers.base = base;
      layers.doc = {};
      for (const [k, v] of Object.entries(base)) layers.doc[k] = v.slice();
      const entries = [];
      for (const [path, list] of Object.entries(base)) {
        if (!list.length) entries.push({ path, cut: true, tags: [] });
        else for (const s of list) { const t = parsePathTag(s); if (t) entries.push({ path, ...t }); }
      }
      const miSeg = window.LT.MI_SEG || "mi";
      for (const seg of [joinPath(this.activityHome()), joinPath([...this.activityHome(), miSeg]), joinPath(this.exRoot())]) {
        if (!Object.prototype.hasOwnProperty.call(base, seg)) entries.push({ path: seg, cut: true, tags: [] });
      }
      this._policyIdx = indexPathEntries(entries);
      this._policyDirty = false;
      this.bumpStance();
      return rec;
    }

    async setPathTags(path, tagStrs) {
      const key = joinPath(splitPath(path));
      const { valid, invalid } = parsePathTagList(tagStrs);
      if (invalid.length) throw new Error("invalid path-law (need mode:freq:xfer:audit:tag): " + invalid.join("; "));
      await this._ensurePolicyLayers();
      const keep = [];
      for (const s of valid) {
        const t = parsePathTag(s);
        if (t && isThreadTag(t.tag) && !isDyadLaw(key, t)) await this.setPersonLaw(key, t.tag.slice(THREAD_PREFIX.length), t.raw);
        else keep.push(s);
      }
      const next = !valid.length ? [] : keep;
      const rec = (valid.length && !keep.length) ? null : await this._writePathLaw(key, next);
      if (!valid.length || keep.length) { await this._shrinkBaseIfPresent(key, next); this._patchPolicyEntry(key, next); }
      // A law is the premise under every relation it introduced; narrowing one retires them.
      await this.reconcileDerived();
      return rec;
    }
    async clearPathTags(path) {
      const key = joinPath(splitPath(path));
      await this._ensurePolicyLayers();
      const rec = await this._writePathLaw(key, null);
      await this._shrinkBaseIfPresent(key, null);
      this._patchPolicyEntry(key, null);
      await this.reconcileDerived();
      return rec;
    }

    async _localTrustIndex() {
      await this._ensurePolicyLayers();
      return this._policyIdx;
    }

    async pathTagsFor(path) {
      const index = await this._localTrustIndex();
      const resolved = resolveAt(index, path);
      if (!resolved) return null;
      if (resolved.cut) return { tags: [], at: resolved.path, cut: true, raw: [] };
      return {
        tags: resolved.tags,
        at: resolved.path,
        cut: false,
        raw: resolved.raw || resolved.tags,
        collapsed: resolved.collapsed,
      };
    }

    async allPathTags() {
      const index = await this._localTrustIndex();
      const out = [];
      for (const [path, node] of index) {
        if (node.cut) out.push({ path, tags: [] });
        else if (node.tags.length) out.push({ path, tags: node.tags });
      }
      return out;
    }

    // Head = jobRoot. Tail = first node (written or implicit dyad). Fence / cut / mode stay here.
    async accessAt(contentPath, peerPub, opts = {}) {
      if (!peerPub || peerPub === this.id.pubHex) return { ok: true, reason: "self" };
      const path = Array.isArray(contentPath) ? joinPath(contentPath) : String(contentPath || "");
      const dir = opts.dir === "req" ? "req" : "sup";
      const peerMode = opts.peerMode || "E";
      const jobRoot = opts.jobRoot == null ? "" : String(opts.jobRoot);
      if (jobRoot && path !== jobRoot && !path.startsWith(jobRoot + SEP))
        return { ok: false, reason: "outside-head" };

      const index = await this._localTrustIndex();
      const cap = await this.capOf(peerPub);
      const deniedOnlySys = !!(this._deniedFilter && this._deniedFilter(peerPub));
      const tagOk = async (tag) => {
        if (!tag) return false;
        if (deniedOnlySys) return this._systemTags.has(tag) && await this.peerInTag(tag, peerPub);
        return await this.peerInTag(tag, peerPub);
      };
      const segs = splitPath(path);
      const rootLen = splitPath(jobRoot).length;
      const memo = new Map();
      const peerLc = String(peerPub || "").toLowerCase();
      for (let i = segs.length; i >= rootLen; i--) {
        const at = joinPath(segs.slice(0, i));
        const ex = this._exIndex && this._exIndex.get(at) && this._exIndex.get(at).get(peerLc);
        if (ex) {
          if (ex.mode === "X") return { ok: false, reason: "cut", at };
          const up = resolveAt(index, at);
          const eff = clampLaw(fillPathTag(ex, up && !up.cut ? inheritDefaults(ex, up) : null) || ex, cap);
          if (eff && eff.mode && (dir === "req" ? canRequest(eff.mode, peerMode) : canSupply(eff.mode, peerMode))) {
            return { ok: true, at, tag: eff.tag, mode: eff.mode, audit: eff.audit };
          }
          return { ok: false, reason: "mode", at };
        }
        const node = index.get(at);
        if (!node) continue;
        if (node.cut || !node.tags.length) return { ok: false, reason: "cut", at };
        const resolved = resolveNode(index, at, memo);
        const laws = (resolved && resolved.tags) || [];
        let sawMember = false;
        let best = null;
        for (let n = 0; n < node.tags.length; n++) {
          const t = node.tags[n];
          const law = (t.tag && laws.find((x) => x.tag === t.tag)) || laws[n];
          const tag = (law && law.tag) || t.tag;
          if (!(await tagOk(tag))) continue;
          sawMember = true;
          const eff = clampLaw(law || t, cap);
          const mode = eff && eff.mode;
          if (!mode) continue;
          const ok = dir === "req" ? canRequest(mode, peerMode) : canSupply(mode, peerMode);
          if (!ok) continue;
          if (!best || modeRank(mode) > modeRank(best.mode)) best = eff;
        }
        if (best) {
          // A named child node is a fence — parent friend must not leak past it.
          for (let d = i + 1; d < segs.length; d++) {
            const deep = joinPath(segs.slice(0, d + 1));
            if (!index.has(deep)) continue;
            const dnode = index.get(deep);
            if (dnode.cut || !dnode.tags.length) return { ok: false, reason: "cut", at: deep };
            const dresolved = resolveNode(index, deep, memo);
            const dlaws = (dresolved && dresolved.tags) || [];
            let dSaw = false;
            let dBest = null;
            for (let m = 0; m < dnode.tags.length; m++) {
              const t = dnode.tags[m];
              const law = (t.tag && dlaws.find((x) => x.tag === t.tag)) || dlaws[m];
              const tag = (law && law.tag) || t.tag;
              if (!(await tagOk(tag))) continue;
              dSaw = true;
              const eff = clampLaw(law || t, cap);
              const mode = eff && eff.mode;
              if (!mode) continue;
              const okDir = dir === "req" ? canRequest(mode, peerMode) : canSupply(mode, peerMode);
              if (!okDir) continue;
              if (!dBest || modeRank(mode) > modeRank(dBest.mode)) dBest = eff;
            }
            if (dBest) return { ok: false, reason: "shallow", at: deep };
            if (dSaw) return { ok: false, reason: "mode", at: deep };
            return { ok: false, reason: "fence", at: deep };
          }
          return { ok: true, at, tag: best.tag, mode: best.mode, audit: best.audit };
        }
        if (sawMember) return { ok: false, reason: "mode", at };
        return { ok: false, reason: "fence", at };
      }
      return { ok: false, reason: "no-tail" };
    }

    /**
     * Roster line per member: who they are, and their own ceiling if they have one. The law
     * of the scope already rides the path entry, so the only thing a reader cannot work out
     * for itself is that this member reached me second-hand too — a roster is not a promise
     * that everyone on it stands equal, only that they all sit inside the same tag.
     */
    async _rosterEntries(pubs) {
      const out = [];
      const seen = new Set();
      for (const p of pubs) {
        const pub = String(p || "").toLowerCase();
        if (!PUB_RE.test(pub) || seen.has(pub)) continue;
        seen.add(pub);
        if (pub === this.id.pubHex) { out.push({ pub, tid: this.id.traceid, cap: "" }); continue; }
        const info = await this.peerInfo(pub);
        out.push({ pub, tid: info.traceid || "", cap: formatCap(info.cap) });
      }
      return out;
    }

    async policyFor(peerPub, pipe = {}) {
      if (peerPub && peerPub === this.id.pubHex) {
        const roots = (window.LT.USER_ROOTS || []).map((r) =>
          Array.isArray(r) ? r.filter(Boolean).join(SEP) : String(r || ""));
        return {
          pub: this.id.pubHex, traceid: this.id.traceid,
          pipe: normPipe(pipe),
          tagged: ["self"],
          paths: roots.filter(Boolean).map((path) => ({
            path, mode: "E", freq: 0, xfer: "D", audit: "O", tag: "self", raw: "E:0:D:O:self",
          })),
        };
      }
      const deniedOnlySys = !!(this._deniedFilter && this._deniedFilter(peerPub));
      const allTagged = await this.tagsOf(peerPub);
      const tagged = deniedOnlySys ? allTagged.filter((t) => this._systemTags.has(t)) : allTagged;
      const tagSet = new Set(tagged);
      const cap = await this.capOf(peerPub);
      const index = await this._localTrustIndex();
      const all = await this.allPathTags();
      const peerHits = (t) => (!deniedOnlySys && isEveryone(t.tag)) || tagSet.has(t.tag);
      const directHit = new Set();
      for (const s of all) {
        if ((s.tags || []).some(peerHits)) directHit.add(s.path);
      }
      // O(L * depth) ancestor + descendant closure instead of O(L^2) pairwise prefix scan.
      const relevant = new Set(directHit);
      for (const r of directHit) {
        let p = parentKey(r);
        while (p != null) { relevant.add(p); p = p === "" ? null : parentKey(p); }
      }
      for (const s of all) {
        if (relevant.has(s.path)) continue;
        let p = parentKey(s.path);
        while (p != null) {
          if (directHit.has(p)) { relevant.add(s.path); break; }
          p = p === "" ? null : parentKey(p);
        }
      }
      const paths = [];
      const rosters = {};
      const memo = new Map();
      for (const s of all) {
        if (!relevant.has(s.path)) continue;
        if (!s.tags.length) { paths.push({ path: s.path, cut: true, tags: [] }); continue; }
        const resolved = resolveNode(index, s.path, memo);
        if (!resolved || resolved.cut || !resolved.tags.length) continue;
        const hit = resolved.tags.filter(peerHits);
        if (!hit.length) {
          // Explicit node the peer is not in — advertise a cut so they cannot
          // inherit the parent job into this subtree (station / other-friend).
          paths.push({ path: s.path, cut: true, tags: [] });
          continue;
        }
        const union = resolvePeerHit(hit);
        if (!union || union.cut) { paths.push({ path: s.path, cut: true, tags: [] }); continue; }
        // A derived contact reaches me through somebody's introduction, so nothing I advertise
        // may exceed what that introduction carried — the ceiling rides every path, not just the
        // one it came from, and a direction it cannot cover is advertised as a cut.
        const c = clampLaw(union, cap);
        if (!c) { paths.push({ path: s.path, cut: true, tags: [] }); continue; }
        paths.push({
          path: s.path, mode: c.mode, freq: c.freq, xfer: c.xfer, audit: c.audit, tag: c.tag, raw: c.raw,
          sources: c.sources,
        });
        // Two reasons to name names: R-audit cannot admit a co-signer it has never heard of,
        // and T is the mode that says "this circle is yours to see" — the roster is its payload.
        if (c.audit === "R" || c.intro) {
          if (isEveryone(c.tag)) {
            const list = new Set([this.id.pubHex, peerPub]);
            for (const t of tagged.filter((x) => !isEveryone(x))) {
              for (const p of await this.tagMembers(t) || []) list.add(p);
            }
            rosters.everyone = await this._rosterEntries([...list]);
          } else if (c.tag) {
            const members = await this.tagMembers(c.tag);
            if (members && !rosters[c.tag])
              rosters[c.tag] = await this._rosterEntries([...members, this.id.pubHex]);
          }
        }
      }
      // Apply private one-person exceptions for THIS peer only (zero leak to friends/strangers).
      const peerLc = String(peerPub || "").toLowerCase();
      if (this._exIndex && !deniedOnlySys) {
        for (const [pk, pm] of this._exIndex) {
          const ex = pm.get(peerLc);
          if (!ex) continue;
          const idxAt = paths.findIndex((x) => x.path === pk);
          if (ex.mode === "X") {
            if (idxAt >= 0) paths[idxAt] = { path: pk, cut: true, tags: [] };
          } else {
            const up = resolveAt(index, pk);
            const c = clampLaw(fillPathTag(ex, up && !up.cut ? inheritDefaults(ex, up) : null) || ex, cap);
            if (!c) continue;
            const row = { path: pk, mode: c.mode, freq: c.freq, xfer: c.xfer, audit: c.audit, tag: c.tag, raw: c.raw, sources: [c.raw] };
            if (idxAt >= 0) paths[idxAt] = row; else paths.push(row);
          }
        }
      }
      return {
        pub: this.id.pubHex, traceid: this.id.traceid,
        pipe: normPipe(pipe),
        tagged, paths,
        // Always present, even empty: a greet deletes this key, so its absence means "no
        // meeting yet" while an empty one means "I vouch for nobody". Collapsing those two
        // would leave a peer who revoked every introduction indistinguishable from one who
        // never spoke, and his introductions would stand forever.
        rosters,
      };
    }

    /**
     * The one place a stance and its hash are made. Two scopes off one expensive build:
     *   greet   — no rosters. A stranger has no claims to audit yet and tag membership is
     *             nobody's business; a missing roster makes R fail closed, the safe way.
     *   meeting — rosters included, because R-audit needs them to admit a co-signer.
     * The hash covers the payload as sent, so a roster gaining a member changes the sig
     * even when no path-law moved — the old paths-only sig silently skipped that resend.
     * Callers must treat the result as read-only; it is shared with the next caller.
     */
    async stanceFor(peerPub, pipe = {}, opts = {}) {
      const max = opts.maxPaths | 0;
      const scope = (opts.rosters ? "meeting" : "greet") + ":" + max;
      const pipeSig = U.canon(normPipe(pipe));
      let e = this._stance.get(peerPub);
      if (!e || e.epoch !== this.stanceEpoch || e.pipeSig !== pipeSig) {
        e = { epoch: this.stanceEpoch, pipeSig, base: await this.policyFor(peerPub, pipe), scopes: {} };
        if (this._stance.size >= STANCE_CACHE_MAX) this._stance.clear();
        this._stance.set(peerPub, e);
      }
      if (!e.scopes[scope]) {
        const policy = Object.assign({}, e.base);
        if (!opts.rosters) delete policy.rosters;
        if (max > 0 && (policy.paths || []).length > max) policy.paths = policy.paths.slice(0, max);
        // Never stamp the sig onto the payload: it is hashed content, and the frame
        // carries the hash beside it anyway. The receiver records it under its own scope.
        e.scopes[scope] = { policy, sig: U.hex(await U.sha256(U.utf8(U.canon(policy)))) };
      }
      return e.scopes[scope];
    }

    consensusJobs(myPolicy, theirPolicy, opts = {}) {
      const known = theirPolicy != null;
      if (!myPolicy) return [];
      const mine = indexPathEntries(myPolicy.paths);
      const theirs = known ? indexPathEntries(theirPolicy.paths) : null;
      const candidates = new Set([...mine.keys()]);
      if (theirs) for (const p of theirs.keys()) candidates.add(p);
      const jobs = [];
      for (const P of candidates) {
        const myResolved = resolveAt(mine, P);
        if (!myResolved || myResolved.cut || !myResolved.tags.length) continue;
        const myLaw = myResolved.collapsed || collapseTagLaws(myResolved.tags);
        if (!myLaw) continue;

        if (!known) {
          const canReq = "RET".includes(myLaw.mode);
          const canSup = "SET".includes(myLaw.mode);
          if (!canReq && !canSup) continue;
          jobs.push({
            path: P, id: P + "\0*\0?",
            known: false,
            myTag: myLaw.tag, theirTag: "?",
            myRaw: myLaw.raw, theirRaw: null,
            freq: myLaw.freq | 0, myFreq: myLaw.freq | 0, canReq, canSup,
            trust: !!myLaw.intro, intro: !!myLaw.intro,
            dir: myLaw.dir, myMode: myLaw.mode, theirMode: null,
            xfer: myLaw.xfer, autoBlob: !!myLaw.autoBlob, blobFreq: myLaw.blobFreq || null,
            audit: myLaw.audit,
            myAudit: myLaw.audit, theirAudit: null,
            sources: myLaw.sources,
          });
          continue;
        }

        const theirResolved = resolveAt(theirs, P);
        if (!theirResolved || theirResolved.cut || !theirResolved.tags.length) continue;
        const theirLaw = theirResolved.collapsed || collapseTagLaws(theirResolved.tags);
        if (!theirLaw) continue;
        const canReq = canRequest(myLaw.mode, theirLaw.mode);
        const canSup = canSupply(myLaw.mode, theirLaw.mode);
        if (!canReq && !canSup) continue;
        // autoBlob/xfer: my grant only — peer D must not upgrade my L catalog into auto-fetch.
        const autoBlob = !!myLaw.autoBlob;
        const xfer = myLaw.xfer || (autoBlob ? "D" : "L");
        // DO NOT change to min(): respect = slower side sets the meeting clock.
        // Stale theirLaw is healed by port policy exchange, not by unilaterally speeding up.
        jobs.push({
          path: P, id: P + "\0*\0" + theirLaw.mode,
          known: true,
          myTag: myLaw.tag, theirTag: theirLaw.tag,
          myRaw: myLaw.raw, theirRaw: theirLaw.raw,
          freq: Math.max(myLaw.freq | 0, theirLaw.freq | 0),
          myFreq: myLaw.freq | 0,
          canReq, canSup,
          trust: !!myLaw.intro, intro: !!myLaw.intro,
          dir: myLaw.dir, myMode: myLaw.mode, theirMode: theirLaw.mode,
          xfer, theirXfer: theirLaw.xfer,
          autoBlob, blobFreq: myLaw.blobFreq || null,
          audit: strictestAudit(myLaw.audit, theirLaw.audit),
          myAudit: myLaw.audit, theirAudit: theirLaw.audit,
          sources: myLaw.sources, theirSources: theirLaw.sources,
        });
      }
      // Ancestor covers child — one visit root, not N overlapping path jobs.
      return subsumeJobs(jobs);
    }

    // Voters = members of the same effective path tags that jobs use (everyone is not a voter).
    async votersFor(path) {
      const voters = new Set([this.id.pubHex]);
      const scope = await this.pathTagsFor(path);
      // everyone = guest service, not an infinite cosign set
      if (scope) for (const t of scope.tags) {
        if (isEveryone(t.tag)) continue;
        for (const p of await this.tagMembers(t.tag) || []) voters.add(p);
      }
      return { voters, scope };
    }
    /**
     * Owner pub of contact|profile|key/<tid>/<pub>/…, else null.
     * <tid>/<pub> after the root names the home; a later to/<tid>/<pub> names the
     * addressee, never the author. Pure string work — no index, no await.
     */
    pathAuthor(path) {
      const segs = splitPath(path);
      if ((segs[0] === "contact" || segs[0] === "profile" || segs[0] === "key") && PUB_RE.test(segs[2] || ""))
        return String(segs[2]).toLowerCase();
      return null;
    }

    /**
     * One read rule for the whole system: a home path answers with its owner, everything
     * else answers with the community tally. See the regime note at the top of this file.
     */
    async best(path, opts = {}) {
      const scope = await this.pathTagsFor(path);
      const stamp = (r) => Object.assign(r, {
        pathTags: scope ? scope.tags.map((t) => t.raw) : null,
        scopeAt: scope ? scope.at : null,
      });
      const kept = this._kept && this._kept.size ? this.keptAt(path) : null;
      if (kept) {
        const r = opts.counted ? null : await this.best(path, Object.assign({}, opts, { counted: true }));
        if (opts.counted) { /* the plain count, asked for below */ }
        else return kept.hash ? stamp(Object.assign({ votes: 0, total: 0, tally: [], signers: [], mineC: null }, r, { hash: kept.hash, meta: kept.meta, settled: kept.src, mine: !!(r && r.mineC && r.mineC.hash === kept.hash) })) : null;
      }

      const author = this.pathAuthor(path);
      if (author) {
        const me = this.id.pubHex;
        let own = null;   // author's latest, hash or revoke
        let mineC = null; // my latest, for callers that show "mine"
        for (const c of await this.ledger.at(path)) {
          const pub = String(c.pub || "").toLowerCase();
          if (pub === author && (!own || c.ts > own.ts)) own = c;
          if (pub === me && (!mineC || c.ts > mineC.ts)) mineC = c;
        }
        if (!own || !own.hash) return null; // never written, or revoked by its owner
        return stamp({
          hash: own.hash, meta: own.meta, votes: 1, total: 1,
          mine: own.pub === me, author,
          tally: [{ hash: own.hash, votes: 1 }],
          signers: [{ pub: own.pub, hash: own.hash, ts: own.ts }],
          mineC,
        });
      }

      const { voters } = await this.votersFor(path);
      const requireOwn = opts.requireOwnIfSolo != null ? opts.requireOwnIfSolo : true;
      const r = await this._tally(path, voters, requireOwn);
      return r ? stamp(r) : null;
    }

    /** src says: while this stands, `path` is this version ("" = nothing). null takes it back. */
    keep(src, v) {
      if (!this._kept) { this._kept = new Map(); this._keptBy = new Map(); }
      const old = this._keptBy.get(src); if (old) { const l = (this._kept.get(old) || []).filter((x) => x.src !== src); if (l.length) this._kept.set(old, l); else this._kept.delete(old); this._keptBy.delete(src); }
      if (v && v.path && v.path.length) { const key = v.path.map(String).join("\n"); this._kept.set(key, [...(this._kept.get(key) || []), { src, hash: v.hash, meta: v.meta || "", pact: v.pact || "", ts: v.ts || 0 }]); this._keptBy.set(src, key); }
    }
    /** A table speaks before a general rule; the same people's later word replaces their earlier one; two different tables that
     *  disagree settle nothing, and the plain count stands until people say more. */
    keptAt(path) {
      const l = this._kept.get((Array.isArray(path) ? path : String(path).split(/[\n/]/).filter(Boolean)).map(String).join("\n")); if (!l) return null;
      const t = l.filter((x) => x.pact), by = new Map(); for (const x of t) { const o = by.get(x.pact); if (!o || x.ts > o.ts) by.set(x.pact, x); }
      const v = [...by.values()]; if (v.length) return v.every((x) => x.hash === v[0].hash) ? v[0] : null;
      return l.find((x) => !x.pact) || null;
    }
    async _tally(path, voters, requireOwnIfSolo = true) {
      const rawClaims = await this.ledger.at(path);
      if (!rawClaims.length) return null;
      const claims = (window.LT && LT.Cosign && typeof LT.Cosign.filterClaims === "function")
        ? await LT.Cosign.filterClaims(this, path, rawClaims).catch(() => rawClaims)
        : rawClaims;
      if (!claims.length) return null;
      const latest = new Map();
      for (const c of claims) {
        if (!voters.has(c.pub)) continue;
        const cur = latest.get(c.pub);
        if (!cur || c.ts > cur.ts) latest.set(c.pub, c);
      }
      const tally = new Map();
      for (const c of latest.values()) {
        if (!c.hash) continue;
        const t = tally.get(c.hash) || { votes: 0, meta: c.meta, ts: 0 };
        t.votes++; t.ts = Math.max(t.ts, c.ts);
        tally.set(c.hash, t);
      }
      if (!tally.size) return null;
      let winner = null;
      for (const [hash, t] of tally) {
        if (!winner || t.votes > winner.votes || (t.votes === winner.votes && t.ts > winner.ts))
          winner = { hash, ...t };
      }
      const mineC = latest.get(this.id.pubHex);
      // Solo-vote gate for community best — keep. Chat bypasses via { pub } / feed.
      if (requireOwnIfSolo && winner.votes < 2) {
        if (!mineC || !mineC.hash) return null;
        winner = { hash: mineC.hash, meta: mineC.meta, votes: 1, ts: mineC.ts };
      }
      return {
        hash: winner.hash, meta: winner.meta, votes: winner.votes,
        total: latest.size, mine: !!(mineC && mineC.hash === winner.hash),
        tally: [...tally.entries()].map(([h, t]) => ({ hash: h, votes: t.votes })),
        signers: [...latest.values()].map((c) => ({ pub: c.pub, hash: c.hash, ts: c.ts })),
        mineC,
      };
    }
    /**
     * My live T grant to one peer at one path — the premise a derived relation rests on.
     * Null the moment the law drops below T, the peer leaves the roster, or his own ceiling
     * pulls the grant down; propagation and revocation both read it, so they cannot disagree.
     */
    async trustLawAt(path, pubHex) {
      const scope = await this.pathTagsFor(path);
      if (!scope || scope.cut) return null;
      const hit = [];
      for (const t of scope.tags) {
        if (!t.intro || isEveryone(t.tag) || isThreadTag(t.tag)) continue;
        if (await this.peerInTag(t.tag, pubHex)) hit.push(t);
      }
      if (!hit.length) return null;
      const law = clampLaw(collapseTagLaws(hit), await this.capOf(pubHex));
      return law && law.intro ? law : null;
    }

    /**
     * One hop of transitive trust, run after a meeting hands me the peer's stance.
     *
     * A T law is a standing instruction: inside this scope, take his word on who he deals
     * with. So for every T scope he sits in, I read the roster of the tag he put me in —
     * his own view of this corner of his life — and re-issue each of those people a relation
     * of my own, in my tag, capped by my law toward him and by his law toward them. They now
     * see an invitation from me, on terms that look like his, which is the point.
     *
     * The walk continues by itself: a derived law that survives both clamps as T makes that
     * stranger a middleman on his next visit. One that lands on E stops there. trustDepth is
     * the backstop, not the mechanism.
     */
    async propagate(peerPub, theirPolicy) {
      const out = { depth: 0, wrote: [] };
      const me = this.id.pubHex;
      if (!peerPub || peerPub === me) return out;
      if (!theirPolicy || !Array.isArray(theirPolicy.paths) || !theirPolicy.rosters) return out;
      if (this._derivedBusy) return out;
      const maxDepth = this.trustDepth | 0;
      if (maxDepth <= 0) return out;
      const rel = await this.peerInfo(peerPub);
      const depth = (rel.depth | 0) + 1;
      if (depth > maxDepth) return out;
      out.depth = depth;

      const theirIdx = indexPathEntries(theirPolicy.paths);
      const plan = new Map(); // pub → { tid, tags, extra }
      const idx = await this._idx();
      const knownBefore = new Set(idx.pubToInfo.keys());
      const vouched = new Set(); // pub \n scope — everything this stance still stands behind
      for (const s of await this.allPathTags()) {
        const myLaw = await this.trustLawAt(s.path, peerPub);
        if (!myLaw) continue;
        const theirAt = resolveAt(theirIdx, s.path);
        if (!theirAt || theirAt.cut || !theirAt.collapsed) continue;
        const theirLaw = theirAt.collapsed;
        if (!theirLaw.intro) continue;
        const roster = theirPolicy.rosters[theirLaw.tag];
        if (!Array.isArray(roster)) continue;
        const scoped = clampLaw(myLaw, theirLaw);
        if (!scoped) continue;

        for (const entry of roster) {
          const p = String((entry && entry.pub) || "").toLowerCase();
          if (PUB_RE.test(p)) vouched.add(p + SEP + s.path);
        }

        for (const entry of roster) {
          const pub = String((entry && entry.pub) || "").toLowerCase();
          if (!PUB_RE.test(pub) || pub === me || pub === peerPub) continue;
          const tid = String((entry && entry.tid) || "").trim();
          if (!tid) continue;
          const known = await this.peerInfo(pub);
          // d > t: my own word about somebody is never overwritten by an inference about them.
          if (known.path && !known.via) continue;
          if (known.path && (known.depth | 0) < depth) continue;
          const derived = clampLaw(scoped, parseCap(entry.cap));
          if (!derived) continue;
          const cap = formatCap(derived);
          if (known.via === peerPub && known.at === s.path &&
              (known.depth | 0) === depth && formatCap(known.cap) === cap) continue;
          const prev = plan.get(pub);
          if (prev && !lawIsWider(derived, prev.law)) continue;
          plan.set(pub, {
            tid, law: derived, tags: [myLaw.tag],
            extra: { via: peerPub, depth, at: s.path, cap },
          });
        }
      }
      // Retirement is driven by what I hold, not by what survived the guards above. Revoking
      // the authority, cutting the scope or shipping no roster all withdraw *more* than
      // dropping one name does, yet each of them leaves the loop early — so asking the roster
      // who is missing would let the largest withdrawals pass unnoticed. A record of his that
      // this stance no longer stands behind is over, whichever way he ended it. No `via`, no
      // premise to lose: those are my own word.
      const retire = [];
      for (const [pub, info] of idx.pubToInfo) {
        if (info.via !== peerPub) continue;
        if (vouched.has(pub + SEP + info.at)) continue;
        retire.push([pub, info]);
      }
      if (!plan.size && !retire.length) return out;

      this._derivedBusy = true;
      try {
        for (const [pub, info] of retire) {
          if (!info.traceid) continue;
          await this.setPeer(info.traceid, pub, [], { _system: true });
        }
        for (const [pub, p] of plan) {
          await this.setPeer(p.tid, pub, p.tags, p.extra);
          out.wrote.push(pub);
        }
      } finally { this._derivedBusy = false; }
      if (retire.length) await this.reconcileDerived();
      const fresh = out.wrote.filter((pub) => !knownBefore.has(pub));
      if (fresh.length && typeof this._onIntroduced === "function") {
        try { await this._onIntroduced(peerPub, fresh); } catch (e) { console.error("onIntroduced", e); }
      }
      return out;
    }

    /**
     * A derived relation is a conclusion, not a judgement: it stands only while its premise
     * does. Drop the middleman — or let the law that admitted him fall below T — and everyone
     * he introduced retires, and their introductions in turn, which is why this runs to a fixed
     * point rather than once. Keeping a derived contact after the chain breaks would leave
     * trust nobody can account for and nobody can withdraw. Anything you actually meant is
     * kept by editing it once: that strips `via` and makes the relation your own word.
     */
    // ---- Automatic Trust (multi-arbiter quorum via LT.Pact.tally, readable under tag/auto) ----
    autoPath() { return [...this.policyPath(), "auto"]; }
    proofsPath() { return [...this.profileHome(), "proofs"]; }
    async _autoDoc() { const d = await this._authorJSON(this.autoPath()); return { rules: Array.isArray(d && d.rules) ? d.rules : [] }; }
    async _writeAutoDoc(doc) { await this._ownPolicyClaim(this.autoPath(), await this.blobs.putJSON({ v: 1, rules: doc.rules || [] }), U.now()); }
    async autoRules() { return (await this._autoDoc()).rules; }
    normAutoRule(r = {}) {
      const id = String(r.id || r.toTag || "").trim().slice(0, 64), toTag = String(r.toTag || "").trim(), n = Math.max(1, Math.floor(Number(r.n) || 1));
      const arbiters = (Array.isArray(r.arbiters) ? r.arbiters : []).map((a) => { const [p, w] = Array.isArray(a) ? [String(a[0]).toLowerCase(), Math.max(1, Math.floor(Number(a[1]) || 1))] : [String(a).toLowerCase(), 1]; return PUB_RE.test(p) ? (w === 1 ? p : [p, w]) : null; }).filter(Boolean);
      if (!id || !toTag || !arbiters.length) throw new Error("auto rule needs id, toTag, arbiters");
      const norm = { id, arbiters, n, fromTag: String(r.fromTag || "").trim(), toTag, at: r.at ? joinPath(splitPath(r.at)) : "", maxSteps: Math.max(1, Math.min(8, Math.floor(Number(r.maxSteps) || 1))) };
      return norm;
    }
    async setAutoRule(r) {
      const norm = this.normAutoRule(r), doc = await this._autoDoc();
      doc.rules = doc.rules.filter((x) => x && x.id !== norm.id); doc.rules.push(norm);
      await this._writeAutoDoc(doc);
      await this.reconcileDerived(); return norm;
    }
    async removeAutoRule(id) {
      const doc = await this._autoDoc();
      doc.rules = doc.rules.filter((x) => x && x.id !== String(id));
      await this._writeAutoDoc(doc);
      await this.reconcileDerived(); return true;
    }
    async rekeyAutoArbiters(oldPub, newPub) {
      const o = assertPubHex(oldPub), n = assertPubHex(newPub), doc = await this._autoDoc();
      let changed = false;
      for (const rule of doc.rules) {
        rule.arbiters = (rule.arbiters || []).map((a) => {
          const [p, w] = Array.isArray(a) ? [String(a[0]).toLowerCase(), a[1]] : [String(a).toLowerCase(), 1];
          if (p !== o) return a;
          changed = true; return w === 1 ? n : [n, w];
        });
      }
      if (changed) { await this._writeAutoDoc(doc); await this.reconcileDerived(); }
      return changed;
    }
    /** Publish my own Merkle membership proofs on my readable profile path so friends refresh automatically on root change. */
    async publishProofs(proofs) {
      const clean = (Array.isArray(proofs) ? proofs : []).filter((x) => x && PUB_RE.test(String(x.arbiter || "").toLowerCase()) && Array.isArray(x.proof))
        .map((x) => ({ arbiter: String(x.arbiter).toLowerCase(), tag: String(x.tag || ""), w: Math.max(1, Math.floor(Number(x.w) || 1)), proof: x.proof }));
      const doc = { v: 1, proofs: clean };
      await this.ledger.claim(this.id, this.proofsPath(), await this.blobs.putJSON(doc));
      return doc;
    }
    _safeTidFor(rawTid, pub, idx) {
      const fallback = pub.slice(0, 8) + "@x";
      const known = idx && idx.pubToInfo.get(pub);
      if (known && known.traceid) return known.traceid;
      if (!rawTid || typeof rawTid !== "string" || /[\/\n\r\0\x00-\x1f]|\.\./.test(rawTid)) return fallback;
      let clean;
      try { clean = assertTraceid(rawTid); } catch { return fallback; }
      if (idx) for (const [otherPub, info] of idx.pubToInfo) if (otherPub !== pub && info && info.traceid === clean) return fallback;
      return clean;
    }
    _activeDirectSet(idx) {
      const out = new Set();
      for (const [p, info] of idx.pubToInfo) {
        if (info.via || p === this.id.pubHex) continue;
        if (this._deniedFilter && this._deniedFilter(p)) continue;
        const tgs = idx.pubToTags.get(p);
        if (!tgs || !tgs.size || tgs.has("blocked") || tgs.has("ignored")) continue;
        out.add(p);
      }
      return out;
    }
    async _gatherProofsFor(pub, known, extraProofs, fallbackTid) {
      const out = [];
      if (Array.isArray(extraProofs)) out.push(...extraProofs);
      if (known && Array.isArray(known.autoProofs)) out.push(...known.autoProofs);
      // Also check candidate's own synced profile/<tid>/<pub>/proofs (ordinary readable profile sync on root change!)
      const tid = (known && known.traceid) || (typeof fallbackTid === "string" ? fallbackTid : "");
      if (tid) {
        const pdoc = await this._authorJSON(["profile", tid, pub, "proofs"]).catch(() => null);
        if (pdoc && Array.isArray(pdoc.proofs)) out.push(...pdoc.proofs);
      }
      return out;
    }
    async _tallyAutoRule(rule, candPub, vs, allowedSet, proofs) {
      const P = window.LT && window.LT.Pact, voice = new Map(), usedProofs = [];
      for (const item of rule.arbiters) {
        const arb = Array.isArray(item) ? item[0] : item;
        if (arb === candPub || arb === this.id.pubHex || (allowedSet && !allowedSet.has(arb))) continue;
        let backed = false;
        const srcMap = vs.bySrc.get(arb), root = (vs.bySrcRoots.get(arb) || {})[rule.fromTag || ""];
        if (srcMap && srcMap.has(candPub)) { const tgs = srcMap.get(candPub) || []; backed = rule.fromTag ? tgs.includes(rule.fromTag) : tgs.length > 0; }
        if (!backed && P && Array.isArray(proofs) && root) {
          for (const pr of proofs) {
            if (!pr || String(pr.arbiter || "").toLowerCase() !== arb || (rule.fromTag && pr.tag !== rule.fromTag) || !Array.isArray(pr.proof)) continue;
            const w = Math.max(1, Math.floor(Number(pr.w) || 1));
            if (await P.merkleOk(root, candPub, w, pr.proof)) { backed = true; usedProofs.push({ arbiter: arb, tag: rule.fromTag || String(pr.tag || ""), w, proof: pr.proof }); break; }
          }
        }
        if (backed) voice.set(arb, "in");
      }
      const tally = P ? P.tally(rule.arbiters, rule.n, voice) : { out: null, votes: {}, from: {}, need: rule.n };
      return Object.assign(tally, { usedProofs });
    }
    async _clampAutoCap(rule, arbiters) {
      if (!rule.at) return "";
      let best = null;
      for (const arb of arbiters) { const l = await this.trustLawAt(rule.at, arb); if (l && (!best || lawIsWider(l, best))) best = l; }
      return best ? formatCap(best) : "";
    }
    async checkAutoFor(pubHex, opts = {}) {
      const pub = assertPubHex(pubHex), doc = await this._autoDoc(), rules = doc.rules;
      const vs = await this._ensureVouchStore(), idx = await this._idx(), directSet = this._activeDirectSet(idx), known = idx.pubToInfo.get(pub);
      const proofs = await this._gatherProofsFor(pub, known, opts.proofs, opts.tid);
      const matched = [], almost = [], tags = new Set(), viaAll = new Set(), ruleIds = [], usedProofs = [];
      let bestCap = null, firstAt = "";
      for (const rule of rules) {
        const r = await this._tallyAutoRule(rule, pub, vs, directSet, proofs), from = (r.from && r.from.in) ? r.from.in.slice().sort() : [];
        if (r.out === "in") {
          matched.push({ ruleId: rule.id, toTag: rule.toTag, arbiters: from, n: rule.n, of: rule.arbiters.length });
          tags.add(rule.toTag); ruleIds.push(rule.id); for (const a of from) viaAll.add(a);
          usedProofs.push(...(r.usedProofs || []));
          const cap = parseCap(await this._clampAutoCap(rule, from));
          if (cap && (!bestCap || lawIsWider(cap, bestCap))) bestCap = cap;
          if (!firstAt && rule.at) firstAt = rule.at;
        } else if (from.length) almost.push({ ruleId: rule.id, toTag: rule.toTag, arbiters: from, need: r.need });
      }
      if (opts.apply && matched.length && (!known || known.via)) {
        const tid = this._safeTidFor(opts.tid || vs.byTargetTid.get(pub), pub, idx), viaSorted = [...viaAll].sort();
        const mergedTags = known && known.via ? [...new Set([...(idx.pubToTags.get(pub) || []), ...tags])].filter((t) => !isThreadTag(t)) : [...tags];
        await this.setPeer(tid, pub, mergedTags, {
          via: viaSorted[0], viaAll: viaSorted, autoRule: ruleIds[0], autoRules: ruleIds, autoWhen: (known && known.autoWhen) || U.now(),
          ...(usedProofs.length ? { autoProofs: usedProofs } : {}), depth: 1, at: firstAt, cap: bestCap ? formatCap(bestCap) : "",
        });
      }
      return { pub, matched, almost };
    }
    /** By its id, or a rule not signed yet, to see whom it would bring. */
    async autoStatus(r) {
      const doc = await this._autoDoc(), rule = r && typeof r === "object" ? r : doc.rules.find((x) => x.id === String(r));
      if (!rule) return { rule: null, in: [], almost: [] };
      const vs = await this._ensureVouchStore(), idx = await this._idx(), directSet = this._activeDirectSet(idx), cands = new Set(), ins = [], almost = [];
      for (const it of rule.arbiters) { const arb = Array.isArray(it) ? it[0] : it; if (!directSet.has(arb)) continue; const m = vs.bySrc.get(arb); if (m) for (const t of m.keys()) cands.add(t); }
      for (const [p, info] of idx.pubToInfo) if (info.autoRule === rule.id || (info.autoRules && info.autoRules.includes(rule.id))) cands.add(p);
      for (const pub of cands) {
        if (pub === this.id.pubHex) continue;
        const proofs = await this._gatherProofsFor(pub, idx.pubToInfo.get(pub));
        const r = await this._tallyAutoRule(rule, pub, vs, directSet, proofs), from = (r.from && r.from.in) ? r.from.in.slice().sort() : [], tid = this._safeTidFor(vs.byTargetTid.get(pub), pub, idx);
        if (r.out === "in") ins.push({ pub, tid, arbiters: from, ...(directSet.has(pub) ? { hand: true } : {}) }); else if (from.length && r.need === 1) almost.push({ pub, tid, arbiters: from, need: 1 });
      }
      return { rule, in: ins, almost };
    }
    async _reconcileAuto() {
      const doc = await this._autoDoc(), rules = doc.rules, idx = await this._idx();
      if (!rules.length) {
        let drop = 0;
        for (const [pub, info] of idx.pubToInfo) if (info.via && (info.autoRule || (info.autoRules && info.autoRules.length)) && info.traceid) { await this.setPeer(info.traceid, pub, [], { _system: true }).catch(() => {}); drop++; }
        return drop;
      }
      const vs = await this._ensureVouchStore(), maxSteps = rules.reduce((m, r) => Math.max(m, r.maxSteps || 1), 1);
      const depthOf = new Map(), validAuto = new Map();
      for (const p of this._activeDirectSet(idx)) depthOf.set(p, 0);
      for (let step = 1; step <= maxSteps; step++) {
        const allowed = new Set(); for (const [p, d] of depthOf) if (d < step) allowed.add(p);
        let grew = false;
        for (const rule of rules) {
          if (step > (rule.maxSteps || 1)) continue;
          const cands = new Set();
          for (const it of rule.arbiters) { const arb = Array.isArray(it) ? it[0] : it; if (allowed.has(arb) && vs.bySrc.has(arb)) for (const t of vs.bySrc.get(arb).keys()) cands.add(t); }
          for (const [p, info] of idx.pubToInfo) if (info.autoRule === rule.id || (info.autoRules && info.autoRules.includes(rule.id))) cands.add(p);
          for (const pub of cands) {
            if (pub === this.id.pubHex || depthOf.get(pub) === 0) continue;
            const known = idx.pubToInfo.get(pub);
            if (known && !known.via) continue; // direct hand NEVER overwritten!
            const proofs = await this._gatherProofsFor(pub, known);
            const r = await this._tallyAutoRule(rule, pub, vs, allowed, proofs);
            if (r.out !== "in") continue;
            const from = (r.from && r.from.in) ? r.from.in.slice().sort() : [], cap = parseCap(await this._clampAutoCap(rule, from));
            let ent = validAuto.get(pub);
            if (!ent) {
              ent = { tid: this._safeTidFor(vs.byTargetTid.get(pub), pub, idx), tags: new Set(), viaAll: new Set(), rules: new Set(), proofs: new Map(), depth: step, at: rule.at || "", cap: null, when: (known && known.autoWhen) || U.now() };
              validAuto.set(pub, ent);
            }
            ent.tags.add(rule.toTag); ent.rules.add(rule.id); for (const a of from) ent.viaAll.add(a);
            for (const pr of (r.usedProofs || [])) ent.proofs.set(pr.arbiter + SEP + pr.tag, pr);
            if (cap && (!ent.cap || lawIsWider(cap, ent.cap))) ent.cap = cap;
            if (!depthOf.has(pub)) { depthOf.set(pub, step); grew = true; }
          }
        }
        if (!grew) break;
      }
      let changed = 0;
      for (const [pub, info] of idx.pubToInfo) if (info.via && (info.autoRule || (info.autoRules && info.autoRules.length)) && !validAuto.has(pub) && info.traceid) { await this.setPeer(info.traceid, pub, [], { _system: true }).catch(() => {}); changed++; }
      for (const [pub, ent] of validAuto) {
        const cur = idx.pubToInfo.get(pub), nextTags = [...ent.tags].sort(), nextVia = [...ent.viaAll].sort(), nextRules = [...ent.rules].sort(), nextProofs = [...ent.proofs.values()], nextCap = ent.cap ? formatCap(ent.cap) : "";
        const curTags = [...(idx.pubToTags.get(pub) || [])].filter((t) => !isThreadTag(t) && !this._systemTags.has(t)).sort();
        const same = cur && JSON.stringify(curTags) === JSON.stringify(nextTags) && JSON.stringify(cur.viaAll || []) === JSON.stringify(nextVia) && JSON.stringify(cur.autoRules || []) === JSON.stringify(nextRules) && formatCap(cur.cap) === nextCap && (cur.autoProofs ? cur.autoProofs.length : 0) === nextProofs.length;
        if (!same) {
          await this.setPeer(ent.tid, pub, nextTags, { via: nextVia[0], viaAll: nextVia, autoRule: nextRules[0], autoRules: nextRules, autoWhen: ent.when, ...(nextProofs.length ? { autoProofs: nextProofs } : {}), depth: ent.depth, at: ent.at, cap: nextCap }).catch(() => {});
          changed++;
        }
      }
      return changed;
    }

    async reconcileDerived() {
      if (this._derivedBusy) return 0;
      this._derivedBusy = true;
      let dropped = 0;
      try {
        dropped += await this._reconcileAuto();
        for (let pass = 0; pass <= (this.trustDepth | 0); pass++) {
          const idx = await this._idx();
          const kill = [];
          for (const [pub, info] of idx.pubToInfo) {
            if (!info.via || info.autoRule) continue;
            const src = idx.pubToInfo.get(info.via);
            if (!src || !src.path) { kill.push([pub, info]); continue; }
            if (!(await this.trustLawAt(info.at, info.via))) kill.push([pub, info]);
          }
          if (!kill.length) break;
          for (const [pub, info] of kill) {
            if (!info.traceid) continue;
            await this.setPeer(info.traceid, pub, [], { _system: true }).catch(() => {});
            dropped++;
          }
        }
      } finally { this._derivedBusy = false; }
      return dropped;
    }

    async isVoter(path, pubHex) {
      if (pubHex === this.id.pubHex) return true;
      return (await this.votersFor(path)).voters.has(pubHex);
    }

    /** Claim signer audit — same pairing as modes: strictest letter, both-sides roster ∩. */
    async auditClaim(claim, peerPub, opts = {}) {
      const dir = opts.dir === "req" ? "req" : "sup";
      const peerMode = opts.peerMode || "E";
      const jobRoot = opts.jobRoot == null ? "" : String(opts.jobRoot);
      const path = claim && claim.path;
      if (!path) return { ok: false, reason: "no-path" };
      const scope = await this.accessAt(path, peerPub, { dir, jobRoot, peerMode });
      if (!scope.ok) return scope;
      const job = opts.job || null;
      const theirPolicy = opts.theirPolicy || null;
      if (dir === "req") {
        const cover = advertisedAt(theirPolicy, path);
        if (cover && cover.ok === false) return cover;
      } else if (opts.scopeTag && !isEveryone(opts.scopeTag) && peerPub !== this.id.pubHex) {
        if (!(await this.peerInTag(opts.scopeTag, peerPub)))
          return { ok: false, reason: "scope-fence", at: path, tag: opts.scopeTag };
      }
      let theirAudit = (job && job.theirAudit) || null;
      if (theirPolicy && theirPolicy.paths) {
        const theirs = indexPathEntries(theirPolicy.paths);
        const resolved = resolveAt(theirs, path);
        if (resolved && !resolved.cut && resolved.collapsed && resolved.collapsed.audit)
          theirAudit = resolved.collapsed.audit;
      }
      const myAudit = (job && job.myAudit) || (job && job.audit) || scope.audit;
      const audit = strictestAudit(myAudit, theirAudit);
      if (!audit) return { ok: false, reason: "no-audit", scope };
      const Audit = window.LT && LT.Audit;
      if (!Audit || !Audit.filterClaim) return { ok: false, reason: "no-audit" };
      let peerRoster = null;
      if (theirAudit === "R" && theirPolicy && theirPolicy.rosters) {
        const tag = (scope && scope.tag) || (job && job.theirTag) || (job && job.myTag);
        const list = (tag && theirPolicy.rosters[tag]) || theirPolicy.rosters.everyone;
        if (list) peerRoster = new Set(list.map((e) => e && e.pub).filter(Boolean));
      }
      return Audit.filterClaim(claim, {
        trust: this, peerPub, dir, scope, audit, job, myAudit, theirAudit, peerRoster,
      });
    }
  }

  // Shared display helpers (exported once on LT for relation.js & sense.js — zero copies).
  function presetRank() { const m = new Map(), list = (window.LT && window.LT.TAG_PRESETS) || []; for (let i = 0; i < list.length; i++) m.set(list[i].tag, { rank: i, label: list[i].label || list[i].tag }); return m; }
  const tagLabel = (tag) => (isEveryone(tag) ? "Everyone" : ((presetRank().get(tag) || {}).label || tag));
  const shortName = (tid, pub) => { const t = String(tid || "").trim(); return t ? (t.split("@")[0] || t) : String(pub || "").slice(0, 8); };

  window.LT = Object.assign(window.LT, {
    Trust, parsePathTag, formatPathTag, parsePathTagList, fillPathTag, canRequest, canSupply,
    indexPathEntries, resolveAt, advertisedAt, tagAtPolicy, clockDonor, normCaps, normPipe, pipeStance,
    XFERS: ["L", "D"], AUDITS: ["O", "R"], DEFAULT_AUDIT,
    EVERYONE, isEveryone, modeRank, xferDir, lawShape, collapseTagLaws, resolvePeerHit, clampLaw, parseCap, formatCap,
    subsumeJobs, jobDominates,
    threadTag, isThreadTag, THREAD_PREFIX, presetRank, tagLabel, shortName,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/trust.js", __lt_core_trust);
})();
