// core/key.js — key/: authority that travels.
// A tag is first-hand: I say who you are to me, on my device. A key is second-hand: someone this
// node trusts (an anchor) signs who you are, you carry it, and nodes that never met you check it
// offline and treat you so — nobody at the far end confirms anything.
//   key/<tid>/<pub>/to/<sub>/<role>   a grant: <pub> lets <sub> act as <role> on paths `on` with verbs
//                                    `can`, re-grantable `depth` more levels, until `exp` (0 = open)
//   key/<tid>/<pub>/own/<digest>       a mark: <pub> holds the thing with this digest (md5, sha-256 …)
//                                    or handed it on (`owner` names who has it now, `from` who it came from)
// A grant carries the grant it stands on (`up`), so a whole chain leaves as one token. Where a valid
// grant applies (rooted at an anchor, covering a place this node stands for):
//   · its holder wears <role> as a people tag, so the path laws in place (E:…:crew) decide what they
//     sync — the same rule that decides what a friend sees;
//   · key.check answers "may this key do it" for any app;
//   · with "write", what they sign on the issuer's profile reads as the issuer's own.
// A grant holds as far as this node has heard. A revoke or a narrower re-grant is a signed claim like
// any other and counts whoever brings it — a friend's sync, the holder, a stranger. When a grant ends,
// its holder is back to whatever this node's own tags say about them, and so is what they wrote.
// Apps sign only with the "Sign keys" access, asked once like the camera.
// Changes leave as k.emit("key", { t: grant · revoke · held · own · expired · roles · shown, path | pub }).
(function __lt_core_key(){
  const ROOT = ["key"];
  const TO = "to";
  const OWN = "own";
  const PUB_RE = /^[0-9a-f]{64}$/;
  const ROLE_RE = /^[a-z][a-z0-9-]{0,31}$/;
  const DIGEST_RE = /^[0-9a-f]{32,128}$/;
  const NOT_ROLES = new Set(["self", "everyone"]);
  const OWNER_ROLES = new Set(["owner", "co-owner"]);
  const DEPTH_MAX = 16;
  const LIST_MAX = 16;
  const SKEW_MS = 5 * 60000;
  const TOKEN = "eus-key:";
  const TOKEN_MAX = 96000;
  const DEFAULT_LAW = "E:3600:D:O:friend";
  const SWEEP_MS = 5 * 60000;
  const TAG_DEBOUNCE_MS = 400;
  const MESH_MAX = 2000;
  const SIG_MEMO = 5000;
  const SIG_OK = new Set();

  const L = () => window.LT;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const str = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n || 200);
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const int = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };

  function pathOf(v) {
    if (v === "*") return "*";
    return (Array.isArray(v) ? v : String(v == null ? "" : v).split(/[\n/]/)).map((x) => String(x).trim()).filter(Boolean).join("/");
  }
  function listOf(v, norm) {
    const a = (Array.isArray(v) ? v : (v == null || v === "" ? [] : [v])).map(norm).filter(Boolean);
    return [...new Set(a)].slice(0, LIST_MAX);
  }
  const verb = (x) => { const s = lc(x); return s === "*" || ROLE_RE.test(s) ? s : ""; };
  const onList = (v) => { const a = listOf(v, pathOf); return !a.length || a.includes("*") ? ["*"] : a.sort(); };
  const canList = (v) => { const a = listOf(v, verb); return !a.length || a.includes("*") ? ["*"] : a.sort(); };
  const under = (p, base) => base === "*" || p === base || p.startsWith(base + "/");
  const onWithin = (on, up) => on.every((p) => (p === "*" ? up.includes("*") : up.some((b) => under(p, b))));
  const canWithin = (can, up) => up.includes("*") || (!can.includes("*") && can.every((c) => up.includes(c)));
  const minExp = (a, b) => (!a ? b : !b ? a : Math.min(a, b));
  const same = (a, b) => L().U.canon(a) === L().U.canon(b);
  function clean(o) {
    const out = {};
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "" && v !== null) out[k] = v;
    return out;
  }

  // ---- links: one signed grant, self-contained ---------------------------------------------
  const linkOf = (c, b) => ({ c: { path: c.path, pub: c.pub, hash: c.hash, meta: c.meta || "", ts: c.ts, sig: c.sig }, b });
  function encode(link) {
    const b = L().U.b64(L().U.utf8(L().U.canon(link)));
    return TOKEN + b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decode(t) {
    if (t && typeof t === "object") return t;
    let s = String(t == null ? "" : t).trim();
    if (s.startsWith(TOKEN)) s = s.slice(TOKEN.length);
    if (!s || s.length > TOKEN_MAX) return null;
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    try { return JSON.parse(L().U.text(L().U.unb64(s))); } catch { return null; }
  }
  const bad = (why) => ({ ok: false, why });
  /** The ledger's own claim signature, checked as any merge would; remembered once good. */
  async function sigOk(c) {
    const { U, Identity } = L();
    const memo = U.canon([c.path, c.pub, c.hash, c.meta || "", c.ts, c.sig]);
    if (SIG_OK.has(memo)) return true;
    let good = false;
    try { good = await Identity.verify(c.pub, U.utf8(U.canon({ path: c.path, hash: c.hash, meta: c.meta || "", ts: c.ts, pub: c.pub })), c.sig); } catch {}
    if (good) { if (SIG_OK.size >= SIG_MEMO) SIG_OK.clear(); SIG_OK.add(memo); }
    return good;
  }

  /** Pure check of one link and everything it stands on: shape, hash, signature, time, narrowing. */
  async function checkLink(link, at, left) {
    const { U } = L();
    if (left < 0) return bad("chain too long");
    const c = obj(link && link.c), b = obj(link && link.b);
    if (typeof c.path !== "string" || !PUB_RE.test(c.pub || "") || typeof c.sig !== "string" || typeof c.hash !== "string" || !Number.isFinite(c.ts))
      return bad("not a key claim");
    const segs = c.path.split("\n");
    if (segs.length !== 6 || segs[0] !== ROOT[0] || segs[2] !== c.pub || segs[3] !== TO) return bad("not a grant path");
    if (b.v !== 1 || b.t !== "grant" || b.iss !== c.pub || b.sub !== segs[4] || b.role !== segs[5]) return bad("grant does not match its path");
    if (!Array.isArray(b.on) || !same(b.on, onList(b.on)) || !Array.isArray(b.can) || !same(b.can, canList(b.can))
      || b.depth !== int(b.depth, 0, DEPTH_MAX, -1) || !(Number(b.exp) >= 0)) return bad("malformed grant");
    if (U.hex(await U.sha256(U.utf8(U.canon(b)))) !== c.hash) return bad("grant altered");
    if (!(await sigOk(c))) return bad("signature");
    if (b.nbf && at + SKEW_MS < b.nbf) return bad("not yet valid");
    if (b.exp && at > b.exp) return bad("expired");
    let root = b.iss, chain = [], exp = b.exp || 0;
    if (b.up != null) {
      const p = await checkLink(b.up, at, left - 1);
      if (!p.ok) return bad("upstream " + p.why);
      if (p.sub !== b.iss) return bad("upstream names someone else");
      if (p.depth < 1 || b.depth > p.depth - 1) return bad("not re-grantable that far");
      if (!onWithin(b.on, p.on)) return bad("reaches past upstream paths");
      if (!canWithin(b.can, p.can)) return bad("does more than upstream allows");
      root = p.root; chain = p.chain; exp = minExp(exp, p.exp);
    }
    chain = chain.concat([clean({ iss: b.iss, issTid: b.issTid, sub: b.sub, subTid: b.subTid, role: b.role, path: c.path, hash: c.hash, ts: c.ts })]);
    return { ok: true, root, iss: b.iss, sub: b.sub, role: b.role, on: b.on, can: b.can, depth: b.depth, exp, chain };
  }
  /** What a verifier needs — role (any of), paths, verbs, subject. "" = met. */
  function shortOf(r, need) {
    const n = obj(need);
    if (n.sub && lc(n.sub) !== r.sub) return "someone else";
    if (n.role != null && n.role !== "" && !listOf(n.role, lc).includes(r.role)) return "role";
    if (n.on != null && n.on !== "" && !onWithin(onList(n.on), r.on)) return "path";
    if (n.can != null && n.can !== "" && !canWithin(canList(n.can), r.can)) return "verb";
    return "";
  }

  // ---- index -------------------------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) { s = { grants: new Map(), own: new Map(), wait: new Set(), asked: new Map(), live: new Set(), vouch: new Map(), ready: null, sync: Promise.resolve(), tagT: 0, expT: 0, sweepT: 0, loaded: false }; S.set(k, s); }
    return s;
  }
  const keyOf = (segs) => segs.join("\n");
  const grantPath = (k, sub, role) => [...ROOT, k.id.traceid, k.id.pubHex, TO, sub, role];
  const ownPath = (k, digest) => [...ROOT, k.id.traceid, k.id.pubHex, OWN, digest];

  async function ingest(k, c) {
    const segs = String(c.path || "").split("\n");
    if (segs[0] !== ROOT[0] || c.pub !== segs[2]) return null;
    const s = st(k);
    const isGrant = segs.length === 6 && segs[3] === TO;
    const isOwn = segs.length === 5 && segs[3] === OWN && DIGEST_RE.test(segs[4]);
    if (!isGrant && !isOwn) return null;
    const map = isGrant ? s.grants : (s.own.get(segs[4]) || s.own.set(segs[4], new Map()).get(segs[4]));
    const at = isGrant ? c.path : c.pub;
    const cur = map.get(at);
    if (cur && cur.c.ts > c.ts) return null;
    s.wait.delete(c.path + "\n" + c.pub);
    if (!c.hash) { map.delete(at); return isGrant ? "revoke" : "own"; }
    if (cur && cur.c.hash === c.hash) { cur.c = linkOf(c, cur.b).c; return null; }
    const b = await k.blobs.getJSON(c.hash).catch(() => null);
    if (!b) { s.wait.add(c.path + "\n" + c.pub); return null; }
    if (isGrant ? (b.t !== "grant" || b.iss !== c.pub || b.sub !== segs[4] || b.role !== segs[5])
      : (b.t !== "own" || b.of !== segs[4] || !PUB_RE.test(b.owner || ""))) return null;
    map.set(at, linkOf(c, b));
    if (isGrant && b.exp && s.loaded) s.live.add(c.path);
    return isGrant ? (b.sub === k.id.pubHex ? "held" : "grant") : "own";
  }
  async function loadAll(k) {
    const list = [];
    await k.ledger.each(ROOT, (c) => { list.push(c); });
    for (const c of list) await ingest(k, c).catch(() => {});
    st(k).loaded = true;
    retag(k);
  }
  async function onClaim(k, path, pub, rec) {
    const s = st(k);
    await s.ready;
    const c = Object.assign({ path: String(path), pub }, rec || {});
    const t = await ingest(k, c).catch(() => null);
    if (!t) return;
    if (t !== "own") s.vouch.clear();
    k.emit("key", { t, path: String(path).split("\n") });
    if (t === "held" && s.loaded) {
      const b = s.grants.get(String(path)).b;
      notice(k, "key-" + rec.hash.slice(0, 16), (await nameOf(k, b.iss, b.issTid)) + " made you " + b.role, scopeText(b)).catch(() => {});
    }
    if (t === "own" && s.loaded && pub !== k.id.pubHex && rec && rec.hash) {
      const x = (s.own.get(String(path).split("\n")[4]) || new Map()).get(pub);
      if (x && x.b.owner === k.id.pubHex) {
        notice(k, "key-own-" + rec.hash.slice(0, 16), (await nameOf(k, pub)) + " is handing you " + (x.b.note || x.b.of.slice(0, 12) + "…"), "Take it in Key & Activity").catch(() => {});
      }
    }
    if (t !== "own") retag(k);
  }
  const scopeText = (b) => (b.on[0] === "*" ? "Everything they hold" : b.on.join(", ")) + (b.exp ? " · until " + new Date(b.exp).toLocaleString() : "");
  async function notice(k, id, title, body) {
    const nsvc = k._svc && k._svc.get("notify");
    if (!nsvc || typeof nsvc.push !== "function") return;
    await nsvc.push({ id, kind: "key", title, body, open: { path: ["hub", "engine", "key"], cmd: "keys" } });
  }

  /** A link as this node knows it now: the pure check, then any newer word from each signer. */
  async function verifyLink(k, link, at) {
    const r = await checkLink(link, at, DEPTH_MAX);
    if (!r.ok) return r;
    for (const x of r.chain) {
      const rec = await k.db.claimOf(x.path.split("\n"), x.iss).catch(() => null);
      if (rec && rec.ts > x.ts && rec.hash !== x.hash) return bad(rec.hash ? "replaced by its signer" : "revoked");
    }
    return r;
  }
  async function anchorSet(k, given) {
    if (given != null) return new Set(listOf(given, (x) => (PUB_RE.test(lc(x)) ? lc(x) : "")));
    const saved = obj(await k.local.get(["key", "anchors"]).catch(() => null));
    return new Set([k.id.pubHex, ...Object.keys(saved)]);
  }
  async function judge(k, link, o) {
    const at = o.at != null ? Number(o.at) : L().U.now();
    const r = await verifyLink(k, link, at);
    if (!r.ok) return Object.assign(r, { anchored: false });
    const anchors = await anchorSet(k, o.anchors);
    r.anchored = anchors.has(r.root);
    const short = shortOf(r, o.need);
    r.ok = r.anchored && !short;
    if (!r.anchored) r.why = "nobody I trust started this chain";
    else if (short) r.why = "does not cover the " + short;
    return r;
  }

  // ---- roles become rosters ------------------------------------------------------------------
  function retag(k) {
    const s = st(k);
    if (!s.loaded) return;
    clearTimeout(s.tagT);
    s.tagT = unref(setTimeout(() => { s.sync = s.sync.then(() => syncTags(k)).catch((e) => console.warn("key tags", e.message || e)); }, TAG_DEBOUNCE_MS));
  }
  /** Does a grant from a trusted start apply on this machine? Mine always; others where they cover a place of mine. */
  function appliesHere(r, me, here) {
    return r.root === me || !here.length || here.some((p) => onWithin([p], r.on));
  }
  async function syncTags(k) {
    const s = st(k);
    const me = k.id.pubHex, now = L().U.now();
    const anchors = await anchorSet(k);
    const here = await hereOf(k);
    const want = new Map(), live = new Set();
    let next = 0;
    for (const link of s.grants.values()) {
      const r = await verifyLink(k, link, now);
      if (r.ok && r.exp) { next = next ? Math.min(next, r.exp) : r.exp; live.add(link.c.path); }
      else if (!r.ok && s.live.has(link.c.path) && /expired/.test(r.why)) k.emit("key", { t: "expired", path: link.c.path.split("\n") });
      if (link.b.sub === me || !r.ok || !anchors.has(r.root) || !appliesHere(r, me, here)) continue;
      const w = want.get(r.sub) || { tid: link.b.subTid || "", roles: new Set() };
      w.roles.add(r.role);
      want.set(r.sub, w);
    }
    s.live = live;
    clearTimeout(s.expT);
    if (next) s.expT = unref(setTimeout(() => retag(k), Math.min(Math.max(0, next - now) + 50, 2 ** 31 - 1)));
    const had = obj(await k.local.get(["key", "tagged"]).catch(() => null));
    const out = {};
    const fresh = (p) => p.finally(() => k.trust.invalidateTagIndex());
    for (const [pub, w] of want) {
      const mine = new Set(Array.isArray(had[pub]) ? had[pub] : []);
      const tags = new Set(await k.trust.tagsOf(pub).catch(() => []));
      const keep = [];
      for (const role of w.roles) {
        if (mine.has(role)) { keep.push(role); continue; }
        if (tags.has(role)) continue;
        const tid = (await k.trust.peerInfo(pub)).traceid || w.tid;
        if (!tid) continue;
        try { await fresh(k.trust.tagUser(role, pub, { traceid: tid })); keep.push(role); } catch {}
      }
      if (keep.length) out[pub] = keep;
    }
    for (const [pub, roles] of Object.entries(had)) {
      for (const role of Array.isArray(roles) ? roles : []) {
        if (!(out[pub] || []).includes(role)) await fresh(k.trust.untagUser(role, pub)).catch(() => {});
      }
    }
    await k.local.set(["key", "tagged"], out);
    k.emit("key", { t: "roles" });
  }
  /** Roles keys gave people on this machine right now: { pub: [role] }. */
  async function roles(k) { return obj(await k.local.get(["key", "tagged"]).catch(() => null)); }
  /** What each role opens on this machine: my path laws that name it. { role: [{path, mode}] } */
  async function opens(k, p) {
    const want = lc(obj(p).role);
    const doc = await k.trust.readPolicyDoc().catch(() => ({}));
    const out = {};
    for (const [key, laws] of Object.entries(obj(doc))) {
      for (const raw of Array.isArray(laws) ? laws : []) {
        const t = L().parsePathTag(raw);
        if (!t || !ROLE_RE.test(t.tag) || (want && t.tag !== want)) continue;
        (out[t.tag] = out[t.tag] || []).push({ path: key.split("\n"), mode: t.mode });
      }
    }
    return out;
  }
  /** Open (or close, mode null) one of my paths to a role: S they read · E they read and sync theirs. */
  async function open(k, p) {
    const o = obj(p);
    const role = lc(o.role);
    if (!ROLE_RE.test(role) || NOT_ROLES.has(role)) throw new Error("key.open needs a role");
    const segs = (Array.isArray(o.path) ? o.path : String(o.path || "").split(/[\n/]/)).map(String).filter(Boolean);
    if (!segs.length) throw new Error("key.open needs a path");
    const mode = o.mode == null ? null : String(o.mode).toUpperCase();
    if (mode && !["S", "E"].includes(mode)) throw new Error("mode S (they read) or E (both ways)");
    await k.trust.setTagLaw(segs, role, mode ? { mode, freq: 300, xfer: "D", audit: "O" } : null);
    return opens(k, { role });
  }

  // ---- shown on arrival: a stranger proves what they may do, nobody asked to confirm ---------
  // When a peer authenticates and I trust starts other than myself, I name them (and my places);
  // the peer answers with the grants it holds that root there. A grant only counts for the key
  // that presents it — the authenticated peer must be its subject. I also name the grant paths my
  // keys stand on; whatever newer word the peer holds from their signers (a revoke, a narrower
  // grant) comes back and holds here as if the signer had said it in person. Until that word
  // arrives, what I last heard stands.
  const ASK_GAP_MS = 60000;
  const SHOW_MAX = 8;
  const RELY_MAX = 64;
  /** Every grant path my keys stand on, with the newest word I have from its signer. */
  async function relyOn(k) {
    const at = new Map();
    for (const link of st(k).grants.values()) {
      for (let l = link; l && l.c && at.size < RELY_MAX; l = obj(l.b).up) {
        if (l.c.pub === k.id.pubHex || at.has(l.c.path)) continue;
        const c = await k.db.claimOf(l.c.path.split("\n"), l.c.pub).catch(() => null);
        at.set(l.c.path, Math.max(l.c.ts, c ? c.ts : 0));
      }
    }
    return [...at];
  }
  async function askPeer(k, peer) {
    const s = st(k);
    if (!peer || !peer.authed || !peer.pub || typeof peer.send !== "function") return;
    await s.ready;
    const now = L().U.now();
    if (now - (s.asked.get(peer.pub) || 0) < ASK_GAP_MS) return;
    const anchors = [...(await anchorSet(k))].filter((p) => p !== k.id.pubHex && p !== peer.pub);
    const rely = await relyOn(k);
    if (!anchors.length && !rely.length) return;
    s.asked.set(peer.pub, now);
    try { peer.send({ t: "key.ask", anchors: anchors.slice(0, 32), here: (await hereOf(k)).slice(0, 16), rely }); } catch {}
  }
  /** Newer word from a grant's signer counts whoever carries it: the signature is the authority. */
  async function newsFor(k, rely) {
    const out = [];
    for (const [p, ts] of (Array.isArray(rely) ? rely : []).slice(0, RELY_MAX)) {
      const segs = String(p).split("\n");
      if (segs.length !== 6 || segs[0] !== ROOT[0] || segs[3] !== TO || !PUB_RE.test(segs[2])) continue;
      const c = await k.db.claimOf(segs, segs[2]).catch(() => null);
      if (!c || !(c.ts > Number(ts))) continue;
      out.push({ c: { path: segs.join("\n"), pub: segs[2], hash: c.hash || "", meta: c.meta || "", ts: c.ts, sig: c.sig },
        b: c.hash ? await k.blobs.getJSON(c.hash).catch(() => undefined) : undefined });
    }
    return out;
  }
  async function takeNews(k, items) {
    const { U } = L();
    for (const x of (Array.isArray(items) ? items : []).slice(0, RELY_MAX)) {
      const c = obj(obj(x).c), segs = String(c.path || "").split("\n");
      if (segs.length !== 6 || segs[0] !== ROOT[0] || segs[3] !== TO || c.pub !== segs[2]) continue;
      if (c.hash && (!x.b || U.hex(await U.sha256(U.utf8(U.canon(x.b)))) !== c.hash)) continue;
      if (c.hash) await k.blobs.putJSON(x.b);
      await k.ledger.merge(c).catch(() => false);
    }
  }
  async function onFrame(k, peer, h) {
    if (!peer || !peer.authed || !h) return;
    const s = st(k);
    await s.ready;
    if (h.t === "key.ask") {
      const want = new Set(listOf(h.anchors, (x) => (PUB_RE.test(lc(x)) ? lc(x) : "")));
      const here = listOf(h.here, pathOf);
      const now = L().U.now(), tokens = [];
      for (const link of s.grants.values()) {
        if (tokens.length >= SHOW_MAX) break;
        if (link.b.sub !== k.id.pubHex) continue;
        const r = await verifyLink(k, link, now);
        if (r.ok && want.has(r.root) && appliesHere(r, "", here)) tokens.push(encode(link));
      }
      if (tokens.length) try { peer.send({ t: "key.show", tokens }); } catch {}
      const news = await newsFor(k, h.rely);
      if (news.length) try { peer.send({ t: "key.news", items: news }); } catch {}
      return;
    }
    if (h.t === "key.news") return takeNews(k, h.items);
    if (h.t === "key.show") {
      const got = [];
      for (const t of (Array.isArray(h.tokens) ? h.tokens : []).slice(0, SHOW_MAX)) {
        const link = decode(t);
        if (!link || obj(link.b).sub !== peer.pub) continue;
        const r = await keep(k, { link });
        if (r.ok && appliesHere(r, k.id.pubHex, await hereOf(k))) got.push(r.role);
      }
      if (!got.length) return;
      k.emit("key", { t: "shown", pub: peer.pub, roles: got });
      notice(k, "key-in-" + peer.pub.slice(0, 16), (await nameOf(k, peer.pub, peer.traceid)) + " arrived as " + [...new Set(got)].join(", "), "Recognised by a key you trust").catch(() => {});
    }
  }

  async function nameOf(k, pub, tid) {
    if (pub === k.id.pubHex) return "you";
    return tid || (await k.trust.peerInfo(pub)).traceid || pub.slice(0, 12) + "…";
  }
  async function hereOf(k) {
    const v = await k.local.get(["key", "here"]).catch(() => null);
    return Array.isArray(v) ? v.map(pathOf).filter((p) => p && p !== "*") : [];
  }
  /** The places this machine stands for. A grant from a trusted start applies here when it covers one; none = all. */
  async function setHere(k, p) {
    const on = obj(p).on;
    await k.local.set(["key", "here"], on === "*" || on == null ? [] : onList(on).filter((x) => x !== "*"));
    retag(k);
    return hereOf(k);
  }
  /** Grants I hold that could carry a new one: covering paths and verbs, re-grantable. */
  async function heldCover(k, on, can, depth) {
    const now = L().U.now();
    const out = [];
    for (const link of st(k).grants.values()) {
      if (link.b.sub !== k.id.pubHex) continue;
      const r = await verifyLink(k, link, now);
      if (r.ok && r.depth >= depth + 1 && (!on || onWithin(on, r.on)) && (!can || canWithin(can, r.can))) out.push({ link, r });
    }
    return out.sort((a, b) => a.r.chain.length - b.r.chain.length);
  }

  async function grant(k, p) {
    const o = obj(p);
    const me = k.id;
    const sub = lc(o.to);
    if (!PUB_RE.test(sub)) throw new Error("key.grant needs to: <pub>");
    if (sub === me.pubHex) throw new Error("a grant names somebody else");
    const role = lc(o.role || "member");
    if (!ROLE_RE.test(role) || NOT_ROLES.has(role)) throw new Error("role is a-z 0-9 - (not self or everyone)");
    const depth = int(o.depth, 0, DEPTH_MAX, 0);
    let up = null;
    if (o.via) {
      const on = o.on != null ? onList(o.on) : null, can = o.can != null ? canList(o.can) : null;
      const pick = o.via === "auto" ? (await heldCover(k, on, can, depth))[0]
        : (await heldCover(k, on, can, depth)).find((x) => x.link.c.path === keyOf(String(o.via).split(/[\n/]/).filter(Boolean)));
      if (!pick) throw new Error("no grant I hold covers that");
      up = pick.link;
    }
    const now = L().U.now();
    const exp = o.exp != null ? int(o.exp, 0, 8.64e15, 0) : (o.ttl != null ? now + int(o.ttl, 0, 8.64e15, 0) : 0);
    const tid = str(o.tid, 80) || (await k.trust.peerInfo(sub)).traceid || "";
    const b = clean({
      v: 1, t: "grant", iss: me.pubHex, issTid: me.traceid, sub, subTid: tid, role, iat: now,
      on: o.on != null ? onList(o.on) : (up ? up.b.on : ["*"]),
      can: o.can != null ? canList(o.can) : (up ? up.b.can : ["*"]),
      depth, exp: exp > 0 ? exp : 0, nbf: o.nbf != null ? int(o.nbf, 0, 8.64e15, 0) : undefined,
      note: str(o.note, 200), up: up || undefined,
    });
    if (up) {
      if (!onWithin(b.on, up.b.on) || !canWithin(b.can, up.b.can) || b.depth > up.b.depth - 1) throw new Error("reaches past the grant it stands on");
      if (up.b.exp && (!b.exp || b.exp > up.b.exp)) b.exp = up.b.exp;
    }
    const segs = grantPath(k, sub, role);
    const c = await k.db.writeJSON(segs, b);
    const link = linkOf(c, b);
    st(k).grants.set(c.path, link);
    if (b.exp) st(k).live.add(c.path);
    k.emit("key", { t: "grant", path: segs });
    retag(k);
    k.pushClaim && k.pushClaim(segs, { pub: sub, tid }).catch(() => {});
    return { path: segs, token: encode(link), role, sub, on: b.on, can: b.can, depth: b.depth, exp: b.exp };
  }
  async function revoke(k, p) {
    const o = obj(p);
    let segs = o.path ? String(Array.isArray(o.path) ? o.path.join("\n") : o.path).split(/[\n/]/).filter(Boolean) : null;
    if (!segs && o.to) segs = grantPath(k, lc(o.to), lc(o.role || "member"));
    if (!segs || segs[0] !== ROOT[0] || segs[2] !== k.id.pubHex) throw new Error("only my own grants and marks can be revoked");
    const link = st(k).grants.get(keyOf(segs));
    await k.db.remove(segs);
    st(k).grants.delete(keyOf(segs));
    k.emit("key", { t: "revoke", path: segs });
    retag(k);
    if (link) k.pushClaim && k.pushClaim(segs, { pub: link.b.sub, tid: link.b.subTid }).catch(() => {});
    return true;
  }

  async function rowOf(k, link, now) {
    const r = await verifyLink(k, link, now);
    const b = link.b;
    return clean({
      path: link.c.path.split("\n"), iss: b.iss, issTid: b.issTid, sub: b.sub, subTid: b.subTid || (await k.trust.peerInfo(b.sub)).traceid,
      role: b.role, on: b.on, can: b.can, depth: b.depth, exp: r.ok ? r.exp : b.exp, note: b.note, ts: link.c.ts,
      ok: r.ok, why: r.ok ? undefined : r.why, root: r.ok ? r.root : undefined, rootTid: r.ok ? r.chain[0].issTid : undefined, chain: r.ok ? r.chain.length : undefined,
    });
  }
  async function issued(k) {
    const now = L().U.now(), out = [];
    for (const link of st(k).grants.values()) if (link.b.iss === k.id.pubHex) out.push(await rowOf(k, link, now));
    return out.sort((a, b) => b.ts - a.ts);
  }
  async function held(k) {
    const now = L().U.now(), out = [];
    const anchors = await anchorSet(k);
    for (const link of st(k).grants.values()) {
      if (link.b.sub !== k.id.pubHex) continue;
      const row = await rowOf(k, link, now);
      row.anchored = !!row.root && anchors.has(row.root);
      out.push(row);
    }
    return out.sort((a, b) => b.ts - a.ts);
  }
  function linkAt(k, p) {
    const o = obj(p);
    const at = o.path || o.id || (typeof p === "string" || Array.isArray(p) ? p : "");
    const segs = String(Array.isArray(at) ? at.join("\n") : at).split(/[\n/]/).filter(Boolean);
    const link = st(k).grants.get(keyOf(segs));
    if (!link) throw new Error("no such grant here");
    return link;
  }
  async function verify(k, p) {
    const o = obj(p);
    const link = decode(o.token != null ? o.token : o.link);
    if (!link) return Object.assign(bad("unreadable token"), { anchored: false });
    return judge(k, link, o);
  }
  /** Can <pub> do this, by any grant this node holds — as far as this node has heard. */
  async function check(k, p) {
    const o = obj(p);
    const pub = lc(o.pub);
    if (!PUB_RE.test(pub)) throw new Error("key.check needs pub");
    let last = null;
    for (const link of st(k).grants.values()) {
      if (link.b.sub !== pub) continue;
      const r = await judge(k, link, o);
      if (r.ok) return Object.assign(r, { path: link.c.path.split("\n"), token: encode(link) });
      last = r;
    }
    return last || Object.assign(bad("no grant for that key here"), { anchored: false });
  }

  // ---- writing as the issuer -----------------------------------------------------------------
  // A grant that names "write" (never implied by *) on the issuer's own profile paths lets its
  // holder sign there with their own key, the token riding in the claim's meta. Each reader takes
  // that later version as the issuer's own for as long as the key holds — as far as that reader
  // has heard. Once it lapses or the revoke arrives, the claim is just the holder's again: seen
  // the way that reader sees the holder (a friend, a stranger), and the path reads as the issuer
  // last signed it. contact/ and key/ never take a key: rosters and authority stay first-hand.
  const FOR_ROOTS = new Set(["profile"]);
  const FOR_MS = 15000;
  const segsOf = (v) => String(Array.isArray(v) ? v.join("\n") : v == null ? "" : v).split(/[\n/]/).map((x) => x.trim()).filter(Boolean);
  const authorOf = (k, segs) => (FOR_ROOTS.has(segs[0]) ? k.trust.pathAuthor(segs) : null);
  async function vouch(k, c, segs, author) {
    const s = st(k), now = L().U.now();
    const id = c.sig + "|" + author;
    const m = s.vouch.get(id);
    if (m && m.until > now) return m.r;
    const meta = obj(await k.blobs.getJSON(c.meta).catch(() => null));
    const link = meta.key ? decode(meta.key) : null;
    let r = link ? await judge(k, link, { anchors: [author], need: { sub: lc(c.pub), on: [segs.join("/")], can: ["write"] } }) : bad("no key");
    if (r.ok && !r.can.includes("write")) r = bad("the key does not name write");
    if (s.vouch.size >= SIG_MEMO) s.vouch.clear();
    s.vouch.set(id, { r, until: Math.min(now + FOR_MS, r.ok && r.exp ? r.exp : Infinity) });
    return r;
  }
  /** The read lens PathDB asks: the owner's latest, or a later version a key of theirs vouches for. */
  async function lens(k, segs, v) {
    const author = authorOf(k, segs);
    if (!author) return v;
    let own = 0;
    const others = [];
    for (const c of await k.ledger.at(segs)) {
      if (lc(c.pub) === author) own = Math.max(own, c.ts);
      else if (c.hash && c.meta) others.push(c);
    }
    for (const c of others.sort((a, b) => b.ts - a.ts)) {
      if (c.ts <= own) break;
      const r = await vouch(k, c, segs, author);
      if (r.ok) return { hash: c.hash, meta: c.meta, votes: 1, total: 1, author, by: lc(c.pub), byTid: r.chain[r.chain.length - 1].subTid || "", ts: c.ts, mine: lc(c.pub) === k.id.pubHex };
    }
    return v;
  }
  async function writeFor(k, p) {
    const o = obj(p);
    const segs = segsOf(o.path);
    const author = authorOf(k, segs);
    if (!author) throw new Error("key.write signs on someone's profile paths");
    if (author === k.id.pubHex) throw new Error("that path is yours — write it directly");
    const pick = (await heldCover(k, [segs.join("/")], ["write"], -1)).find((x) => x.r.root === author && x.r.can.includes("write"));
    if (!pick) throw new Error("no key from them lets you write there");
    const { U } = L();
    const bytes = o.json !== undefined ? U.utf8(U.canon(o.json)) : o.b64 != null ? U.unb64(String(o.b64)) : U.utf8(String(o.text == null ? "" : o.text));
    await k.db.write(segs, bytes, { key: encode(pick.link), byTid: k.id.traceid });
    k.pushClaim && k.pushClaim(segs, { pub: author, tid: segs[1] }).catch(() => {});
    return { path: segs, for: author, exp: pick.r.exp };
  }
  /** Whose word a path reads as here, whose hand wrote it, and hands whose keys no longer hold. */
  async function whose(k, p) {
    const segs = segsOf(obj(p).path || p);
    const author = authorOf(k, segs);
    if (!author) return { path: segs, author: k.trust.pathAuthor(segs) };
    const v = await lens(k, segs, null);
    const lapsed = [];
    for (const c of await k.ledger.at(segs)) {
      const pub = lc(c.pub);
      if (pub === author || !c.hash || !c.meta || (v && pub === v.by)) continue;
      const r = await vouch(k, c, segs, author);
      if (!r.ok && r.why !== "no key") lapsed.push({ pub, tags: await k.trust.tagsOf(pub), why: r.why, ts: c.ts });
    }
    return clean({ path: segs, author, by: v ? v.by : undefined, byTid: v ? v.byTid : undefined, ts: v ? v.ts : undefined, lapsed: lapsed.length ? lapsed : undefined });
  }

  /** Who a key answers to: grants it signed itself as owner / co-owner. solo = exactly one. */
  async function owners(k, p) {
    const o = obj(p);
    const of = lc(o.of || o.pub || k.id.pubHex);
    if (!PUB_RE.test(of)) throw new Error("key.owners needs of: <pub>");
    const now = L().U.now(), out = [];
    for (const link of st(k).grants.values()) {
      if (link.b.iss !== of || !OWNER_ROLES.has(link.b.role) || link.b.up) continue;
      const r = await verifyLink(k, link, now);
      if (r.ok) out.push(clean({ pub: r.sub, tid: link.b.subTid || (await k.trust.peerInfo(r.sub)).traceid, role: r.role, on: r.on, exp: r.exp }));
    }
    return { of, owners: out, solo: out.length === 1 ? out[0].pub : null };
  }
  async function anchors(k) {
    const saved = obj(await k.local.get(["key", "anchors"]).catch(() => null));
    const out = [{ pub: k.id.pubHex, tid: k.id.traceid, me: true }];
    for (const [pub, v] of Object.entries(saved)) out.push(clean(Object.assign({ pub }, obj(v))));
    return out;
  }
  async function anchor(k, p) {
    const o = obj(p);
    const pub = lc(o.pub);
    if (!PUB_RE.test(pub)) throw new Error("key.anchor needs pub");
    if (pub === k.id.pubHex) return anchors(k);
    const saved = obj(await k.local.get(["key", "anchors"]).catch(() => null));
    if (o.on === false) delete saved[pub];
    else {
      const tid = str(o.tid, 80) || (await k.trust.peerInfo(pub)).traceid || "";
      saved[pub] = clean({ tid, note: str(o.note, 120), ts: L().U.now() });
    }
    await k.local.set(["key", "anchors"], saved);
    retag(k);
    return anchors(k);
  }
  /** Keep a token's chain here, so it travels on by Port like any grant I hold. */
  async function keep(k, p) {
    const o = obj(p);
    const link = decode(o.token != null ? o.token : o.link);
    if (!link) return Object.assign(bad("unreadable token"), { anchored: false });
    const r = await judge(k, link, o);
    if (!r.chain) return r;
    const { U } = L();
    for (let x = link; x; x = x.b && x.b.up) {
      await k.blobs.put(U.utf8(U.canon(x.b)));
      if (await k.ledger.merge(x.c)) await ingest(k, x.c).catch(() => {});
    }
    retag(k);
    return r;
  }

  // ---- marks: who holds the thing with this digest ------------------------------------------
  // A taker keeps the giver's signed hand-over as `proof`, so a giver who later hands the same
  // thing to someone else cannot undo it: of two hand-overs, the giver's earlier one stands.
  async function handOk(x, giver, of) {
    const { U } = L();
    const p = obj(x.b.proof), c = obj(p.c), b = obj(p.b);
    if (c.pub !== giver || b.t !== "own" || b.of !== of || b.owner !== x.c.pub || typeof c.path !== "string" || typeof c.sig !== "string") return false;
    const segs = c.path.split("\n");
    if (segs.length !== 5 || segs[0] !== ROOT[0] || segs[2] !== giver || segs[3] !== OWN || segs[4] !== of) return false;
    if (U.hex(await U.sha256(U.utf8(U.canon(b)))) !== c.hash) return false;
    return sigOk(c);
  }
  const digestOf = (v) => { const d = lc(v); if (!DIGEST_RE.test(d)) throw new Error("of: a hex digest (md5, sha-1, sha-256 …)"); return d; };
  async function ownerOf(k, p) {
    const o = obj(p);
    const of = digestOf(o.of || o.hash || o.id || (typeof p === "string" ? p : ""));
    const recs = st(k).own.get(of) || new Map();
    const anchors = await anchorSet(k, o.anchors);
    const firsts = [...recs.values()].filter((x) => !x.b.from).sort((a, b) => a.c.ts - b.c.ts);
    if (!firsts.length) return { of, owner: null, history: [] };
    const start = firsts.find((x) => anchors.has(x.c.pub)) || firsts[0];
    let cur = start.c.pub;
    const history = [cur], seen = new Set(history);
    for (;;) {
      const takers = [];
      for (const x of recs.values()) {
        if (x.b.from === cur && !seen.has(x.c.pub) && (await handOk(x, cur, of))) takers.push(x);
      }
      if (!takers.length) break;
      takers.sort((a, b) => a.b.proof.c.ts - b.b.proof.c.ts);
      cur = takers[0].c.pub; history.push(cur); seen.add(cur);
    }
    const tail = recs.get(cur);
    const pending = tail && tail.b.owner !== cur ? tail.b.owner : null;
    return clean({
      of, owner: cur, ownerTid: tail && tail.b.ownerTid, first: start.c.pub, anchored: anchors.has(start.c.pub),
      contested: firsts.length > 1 ? firsts.map((x) => x.c.pub) : undefined, pending, note: tail && tail.b.note,
      history, mine: cur === k.id.pubHex,
    });
  }
  async function markWrite(k, of, b) {
    const segs = ownPath(k, of);
    const c = await k.db.writeJSON(segs, b);
    const map = st(k).own.get(of) || st(k).own.set(of, new Map()).get(of);
    map.set(c.pub, linkOf(c, b));
    k.emit("key", { t: "own", path: segs });
    return segs;
  }
  async function mark(k, p) {
    const o = obj(p);
    const of = digestOf(o.of || o.hash);
    const now = await ownerOf(k, { of });
    if (now.owner && now.owner !== k.id.pubHex) throw new Error("already held by " + (now.ownerTid || now.owner.slice(0, 12) + "…"));
    const mine = (st(k).own.get(of) || new Map()).get(k.id.pubHex);
    const b = clean({ v: 1, t: "own", of, owner: k.id.pubHex, ownerTid: k.id.traceid, from: mine && mine.b.from, proof: mine && mine.b.proof, note: str(o.note, 200) || (mine && mine.b.note) });
    await markWrite(k, of, b);
    return ownerOf(k, { of });
  }
  async function give(k, p) {
    const o = obj(p);
    const of = digestOf(o.of || o.hash);
    const to = lc(o.to);
    if (!PUB_RE.test(to) || to === k.id.pubHex) throw new Error("key.give needs to: <someone else's pub>");
    const now = await ownerOf(k, { of });
    if (now.owner !== k.id.pubHex) throw new Error("not mine to give");
    const mine = st(k).own.get(of).get(k.id.pubHex);
    const tid = str(o.tid, 80) || (await k.trust.peerInfo(to)).traceid || "";
    const segs = await markWrite(k, of, clean({ v: 1, t: "own", of, owner: to, ownerTid: tid, from: mine.b.from, proof: mine.b.proof, note: mine.b.note }));
    k.pushClaim && k.pushClaim(segs, { pub: to, tid }).catch(() => {});
    return ownerOf(k, { of });
  }
  async function take(k, p) {
    const o = obj(p);
    const of = digestOf(o.of || o.hash);
    const now = await ownerOf(k, { of });
    if (now.pending !== k.id.pubHex) throw new Error("nobody is handing that to me");
    const from = now.owner;
    const prev = st(k).own.get(of).get(from);
    const segs = await markWrite(k, of, clean({ v: 1, t: "own", of, owner: k.id.pubHex, ownerTid: k.id.traceid, from, proof: prev, note: prev.b.note }));
    k.pushClaim && k.pushClaim(segs, { pub: from, tid: (await k.trust.peerInfo(from)).traceid }).catch(() => {});
    return ownerOf(k, { of });
  }

  /** Digests I touch: held, being handed on by me, or being handed to me. */
  async function marks(k) {
    const me = k.id.pubHex, out = [];
    for (const [of, recs] of st(k).own) {
      if (![...recs.values()].some((x) => x.c.pub === me || x.b.owner === me)) continue;
      const r = await ownerOf(k, { of });
      if (r.owner === me || r.pending === me || (r.history || []).includes(me)) {
        out.push(Object.assign(r, { state: r.owner === me ? (r.pending ? "handing" : "held") : r.pending === me ? "offered" : "gone" }));
      }
    }
    return out;
  }

  /** Every grant this node knows, as a graph — the organisation drawn as it really is. */
  async function mesh(k, p) {
    const o = obj(p);
    const now = L().U.now();
    const anchorsNow = await anchorSet(k);
    const nodes = new Map(), edges = [];
    const node = async (pub, tid) => {
      if (!nodes.has(pub)) nodes.set(pub, clean({ pub, tid: tid || (pub === k.id.pubHex ? k.id.traceid : (await k.trust.peerInfo(pub)).traceid), me: pub === k.id.pubHex || undefined, anchor: anchorsNow.has(pub) || undefined }));
      else if (tid && !nodes.get(pub).tid) nodes.get(pub).tid = tid;
    };
    for (const link of st(k).grants.values()) {
      if (edges.length >= MESH_MAX) break;
      const r = await verifyLink(k, link, now);
      if (!r.ok && !o.all) continue;
      const b = link.b;
      if (o.role && b.role !== lc(o.role)) continue;
      await node(b.iss, b.issTid);
      await node(b.sub, b.subTid);
      edges.push(clean({ from: b.iss, to: b.sub, role: b.role, on: b.on, can: b.can, depth: b.depth, exp: r.ok ? r.exp : b.exp, ok: r.ok, why: r.ok ? undefined : r.why, root: r.ok ? r.root : undefined, path: link.c.path.split("\n") }));
    }
    if (o.root) {
      const from = lc(o.root), keepN = new Set([from]), keepE = [];
      let grew = true;
      while (grew) { grew = false; for (const e of edges) if (keepN.has(e.from) && !keepN.has(e.to)) { keepN.add(e.to); grew = true; } }
      for (const e of edges) if (keepN.has(e.from) && keepN.has(e.to)) keepE.push(e);
      return { nodes: [...nodes.values()].filter((n) => keepN.has(n.pub)), edges: keepE };
    }
    return { nodes: [...nodes.values()], edges };
  }

  async function ensureLaw(k) {
    const doc = await k.trust.readPolicyDoc().catch(() => null);
    if (!doc || Object.prototype.hasOwnProperty.call(doc, ROOT[0])) return;
    doc[ROOT[0]] = [DEFAULT_LAW];
    await k.trust.writePolicyDoc(doc);
  }
  async function sweep(k) {
    const s = st(k);
    for (const w of [...s.wait]) {
      const i = w.lastIndexOf("\n");
      const path = w.slice(0, i), pub = w.slice(i + 1);
      const rec = (await k.ledger.at(path.split("\n")).catch(() => [])).find((x) => x.pub === pub);
      if (rec) await onClaim(k, path, pub, rec);
      else s.wait.delete(w);
    }
    retag(k);
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) k.db.watch(ROOT, (path, pub, rec) => { onClaim(k, path, pub, rec).catch(() => {}); });
    if (k.blobs && k.blobs.onStored) {
      s.unblob = k.blobs.onStored(() => {
        if (s.wait.size) sweep(k).catch(() => {});
      });
    }
    if (k.db) k.db.lens = (segs, v) => lens(k, segs, v);
    if (k.on) {
      k.on("identity", () => {
        clearTimeout(s.tagT); clearTimeout(s.expT); clearInterval(s.sweepT);
        if (s.unblob) s.unblob();
        S.delete(k);
      });
      k.on("peer", (peer) => { askPeer(k, peer).catch(() => {}); });
    }
    if (k.frames) k.frames.on("key", (peer, h) => { onFrame(k, peer, h).catch(() => {}); });
    s.ready = loadAll(k).catch((e) => console.warn("key load", e.message || e));
    s.sweepT = unref(setInterval(() => { sweep(k).catch(() => {}); }, SWEEP_MS));
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    const api = {
      grant: ready(grant), revoke: ready(revoke), issued: ready(issued), held: ready(held),
      token: ready(async (k2, p) => encode(linkAt(k2, p))),
      verify: ready(verify), check: ready(check), owners: ready(owners),
      anchors: ready(anchors), anchor: ready(anchor), keep: ready(keep), here: ready(hereOf), setHere: ready(setHere), roles: ready(roles),
      opens: ready(opens), open: ready(open),
      mark: ready(mark), give: ready(give), take: ready(take), ownerOf: ready(ownerOf), marks: ready(marks),
      mesh: ready(mesh),
      write: ready(writeFor), whose: ready(whose),
    };
    k.svc("key", api, {
      _hint: "signed authority machines act on with nobody there to ask: grants (who acts as what, on which paths, how many levels down) and marks (who holds a digest). A grant from a key this machine trusts makes its holder that role here — a people tag my path laws already obey — the moment they connect and show it, until it expires or is revoked. Changes arrive as event \"key\"",
      grant: { hint: "let someone act for me {to:<pub>, tid, role, on:[paths]|*, can:[verbs]|*, depth, exp|ttl, note, via:auto|<grant path>}", sig: "<json>" },
      revoke: { hint: "take back a grant {path} or {to, role}", sig: "<json>" },
      issued: { hint: "grants I signed, with whether each still holds", sig: "", readOnly: true },
      held: { hint: "grants made to me, the chain each stands on and whether I trust its start", sig: "", readOnly: true },
      token: { hint: "one grant and its whole chain as a portable token {path}", sig: "<json>", readOnly: true },
      verify: { hint: "check a token offline {token, need{role, on, can, sub}, anchors:[pubs], at}", sig: "<json>", readOnly: true },
      check: { hint: "may this key do it, by any grant held here {pub, need{role, on, can}, anchors}", sig: "<json>", readOnly: true },
      owners: { hint: "who a key answers to — owner / co-owner grants it signed {of:<pub>}; solo = the one owner", sig: "<json>", readOnly: true },
      anchors: { hint: "keys whose chains I accept (me first)", sig: "", readOnly: true },
      anchor: { hint: "trust or drop a chain start {pub, tid, note, on:false}", sig: "<json>" },
      keep: { hint: "keep a token's chain here so it syncs on {token}", sig: "<json>" },
      here: { hint: "places this machine stands for; others' grants apply here when they cover one (none = any)", sig: "", readOnly: true },
      setHere: { hint: "set the places this machine stands for {on:[paths]|*}", sig: "<json>" },
      roles: { hint: "roles keys give people on this machine now {pub:[role]}", sig: "", readOnly: true },
      opens: { hint: "my paths each role opens {role} → {role:[{path, mode}]}", sig: "<json>", readOnly: true },
      open: { hint: "open one of my paths to a role {role, path, mode:S (they read)|E (both ways)|null (close)}", sig: "<json>" },
      marks: { hint: "digests I hold, hand on, or am being handed", sig: "", readOnly: true },
      mark: { hint: "sign that I hold a digest {of:<hex>, note}", sig: "<json>" },
      give: { hint: "hand a digest I hold to someone {of, to, tid}", sig: "<json>" },
      take: { hint: "accept a digest handed to me {of}", sig: "<json>" },
      ownerOf: { hint: "who holds a digest now, its history, any contest {of, anchors}", sig: "<json>", readOnly: true },
      mesh: { hint: "grants as a graph {root, role, all}", sig: "<json>", readOnly: true },
      write: { hint: "sign on the issuer's profile path by their key naming write {path, json|text|b64}; readers take it as the issuer's while the key holds, as the writer's own after", sig: "<json>" },
      whose: { hint: "whose word a profile path reads as {path} → {author, by (a key holder's hand, while it holds), lapsed:[{pub, tags, why}]}", sig: "<json>", readOnly: true },
    });
    return ensureLaw(k);
  }

  window.LT = Object.assign(window.LT || {}, {
    Key: { mount, checkLink, encode, decode, ROOT, DEFAULT_LAW },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/key.js", __lt_core_key);
})();
