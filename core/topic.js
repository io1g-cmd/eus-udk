// core/topic.js — Topic: the public square on LineTree paths.
//   /topic/<subject>/<post>/<reply>/<reply>/…   every level is a post of its own
//   <post> = <ts14>-<pub12>-<rand4>              time-ordered, names its author
//   <post>/.m/<i>                               media bytes (image, voice, file)
//   <post>/.r/<pub>                             one person's light touch: vote · rsvp · emoji · accept
// "." children are never replies. A subject is just a path: everyone who opens "the same"
// subject lands on the same node. Content is the author's own claim (the id names him) — nobody
// else can rewrite it. A heart is LineTree's endorse: another signature on the same hash.
// Sync carries claims (catalog); bodies and media are pulled when looked at, so a phone never
// holds it all. A body carries its own previews (thumbs, waveform peaks, link meta) so a post
// can be seen before anything heavy is fetched.
//
// Index. Nothing here walks the whole square per call. Four caches, all kept true by one
// db.watch on /topic (claims land synchronously, so a read right after a write is fresh):
//   kids   parent → its post ids, ascending (ids are time-ordered, so "new" is keyset paging)
//   stat   post   → author claim, heart signers, touch count, reply count (no body read)
//   card   post   → the rendered body + touches (trust is applied on the way out, never cached)
//   stir   path   → newest activity anywhere below it (ripples up from every new post)
// Ranking scores stats only — over the newest WINDOW ids plus the last LEADERS of that level —
// and reads bodies just for the page asked for. Ranked pages come from a short-lived snapshot
// so "more" never reshuffles under the reader.
// Changes leave as one batched event: k.emit("topic", { changes: [{ t, path }] }) with
// t = post · gone · heart · touch · ready (a body that was missing has arrived).
(function __lt_core_topic(){
  const ROOT = ["topic"];
  const TALK = ".talk";
  const PRIVATE_ROOTS = new Set(["contact", "key", "activity"]);
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const POST_RE = /^\d{14}-[0-9a-f]{12}-[0-9a-z]{4}$/;
  const PUB_RE = /^[0-9a-f]{64}$/;
  const MEDIA = ".m";
  const TOUCH = ".r";
  const PAGE = 30;
  const WINDOW = 300;          // newest ids ranked per level
  const LEADERS = 60;          // last best of a level, kept in the next ranking
  const DEEP_SCAN = 3000;      // ids examined per "new" page when a scope filters most out
  const SNAP_MS = 30000;
  const CARD_MS = 120000;
  const FLUSH_MS = 300;
  const WAIT_MS = 2500;
  const TOUCH_MAX = 2000;
  const TEXT_MAX = 5000;
  /** Keep this much on the claim so phones can skim; the rest lives under /store. */
  const TEXT_INLINE = 800;
  const MEDIA_MAX = 6;
  const MEDIA_BYTES = 8 * 1024 * 1024;
  const VIDEO_BYTES = 64 * 1024 * 1024;
  const THUMB_MAX = 24000;
  const NEED_MS = 120000;
  const LIVE_MS = 600000;
  const SORTS = new Set(["smart", "hearts", "trust", "new"]);
  const SCOPES = new Set(["circle", "world", "mine", "all"]);
  const EMOJI = ["🔥", "😂", "😮", "👏", "🤔", "😢"];
  const RSVP = ["going", "maybe", "no"];

  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const keyOf = (segs) => segs.join("\n");
  const isPost = (seg) => POST_RE.test(String(seg || ""));
  const authorPrefix = (seg) => String(seg).split("-")[1] || "";
  const idTs = (seg) => Number(String(seg).slice(0, 14)) || 0;
  const httpsUrl = (u, n) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u).slice(0, n || 600) : "");
  function subjectSeg(title) {
    return String(title || "").replace(/[\n/\\]/g, " ").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 60);
  }
  function hasBadSeg(segs) { return segs.some((s) => !s || BAD_SEG.has(s) || s.includes("\0") || s.length > 120); }
  function isPrivate(segs) { return segs.length > 0 && PRIVATE_ROOTS.has(segs[0]); }
  function homeOf(segs) {
    if (!Array.isArray(segs) || segs.length < 2 || hasBadSeg(segs)) return null;
    if (segs.includes(MEDIA) || segs.includes(TOUCH)) return null;
    if (segs[0] === ROOT[0]) {
      if (segs.includes(TALK)) return null;
      return { square: true, len: 2, root: segs.slice(0, 2), subject: segs[1], about: null };
    }
    if (isPrivate(segs)) return null;
    const ti = segs.indexOf(TALK);
    if (ti < 1 || segs.indexOf(TALK, ti + 1) !== -1) return null;
    return { square: false, len: ti + 1, root: segs.slice(0, ti + 1), subject: segs[ti - 1], about: segs.slice(0, ti) };
  }
  function talkRootOf(about) {
    const segs = toSegs(about);
    if (!segs.length || hasBadSeg(segs)) throw new Error("invalid about path");
    if (isPrivate(segs)) throw new Error("talk is not allowed on private paths");
    if (segs[0] === ROOT[0] || segs.includes(TALK) || segs.includes(MEDIA) || segs.includes(TOUCH)) {
      throw new Error("invalid about path");
    }
    return [...segs, TALK];
  }
  function inTopic(segs) { return !!homeOf(segs); }
  function isPostPath(segs) { const h = homeOf(segs); return !!h && segs.length > h.len && isPost(segs[segs.length - 1]); }
  function geoOf(v) {
    const g = obj(v);
    const lat = Number(g.lat), lng = Number(g.lng);
    return g.lat != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } : null;
  }

  // ---- kinds --------------------------------------------------------------------------------
  // What a post carries beyond text, media and an optional link. A new kind = one entry here
  // (validate + shape) and one renderer in the app; nothing else in the square changes.
  const hasMime = (media, pre) => media.some((m) => m.mime.startsWith(pre));
  const KINDS = {
    note: { in: (o) => { if (!str(o.text, TEXT_MAX)) throw new Error("say something"); return {}; } },
    photo: { in: (o, m) => { if (!hasMime(m, "image/") && !hasMime(m, "video/")) throw new Error("add a photo or video"); return {}; } },
    voice: { in: (o, m) => { if (!hasMime(m, "audio/")) throw new Error("record something"); return {}; } },
    link: { in: (o) => { if (!o.link) throw new Error("add a link"); return {}; } },
    question: { in: (o) => { if (!str(o.text, TEXT_MAX)) throw new Error("ask the question"); return {}; } },
    poll: {
      in: (o) => {
        const options = (Array.isArray(obj(o.poll).options) ? o.poll.options : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 6);
        if (options.length < 2) throw new Error("a poll needs two choices");
        return { poll: { options } };
      },
    },
    event: {
      in: (o) => {
        const e = obj(o.event);
        const at = Number(e.at);
        if (!Number.isFinite(at) || at <= 0) throw new Error("an event needs a time");
        const out = { title: str(e.title, 120), at, place: str(e.place, 160) };
        const geo = geoOf(e.geo);
        if (geo) out.geo = geo;
        return { event: out };
      },
    },
    place: {
      in: (o) => {
        const p = obj(o.place);
        const geo = geoOf(p);
        if (!geo) throw new Error("a place needs coordinates");
        return { place: Object.assign(geo, { label: str(p.label, 120) }) };
      },
    },
    echo: {
      in: (o) => {
        const path = toSegs(obj(o.echo).path);
        if (!isPostPath(path)) throw new Error("echo needs a post");
        return { echo: { path } };
      },
    },
    portal: {
      in: (o) => {
        const title = str(obj(o.portal).title, 80);
        const seg = subjectSeg(title);
        if (!seg) throw new Error("a portal needs a topic to open onto");
        return { portal: { seg, title } };
      },
    },
    file: { in: (o, m) => { if (!m.length) throw new Error("attach a file"); return {}; } },
    // A LIVE leaves its card here: real-time while on, then the replies carry on as a topic.
    live: {
      in: (o) => {
        const l = obj(o.live);
        const room = str(l.room, 16);
        if (!/^[0-9a-f]{16}$/.test(room)) throw new Error("a live needs its room");
        return { live: { room, title: str(l.title, 120), at: Number(l.at) || Date.now(), end: Number(l.end) || 0 } };
      },
    },
  };
  function kindOf(b) {
    if (KINDS[b.kind]) return b.kind;
    const m = Array.isArray(b.media) ? b.media : [];
    if (m.some((x) => /^(image|video)\//.test(String(x && x.mime)))) return "photo";
    if (m.some((x) => String(x && x.mime).startsWith("audio/"))) return "voice";
    if (b.link) return "link";
    return "note";
  }
  /** Preview fields a media entry may carry: a tiny inline image, its size, voice peaks. */
  function mediaPreview(x) {
    const out = {};
    const t = String(x.thumb || "");
    if (t.length <= THUMB_MAX && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(t)) out.thumb = t;
    const w = Math.round(Number(x.w)), h = Math.round(Number(x.h));
    if (w > 0 && h > 0 && w <= 20000 && h <= 20000) { out.w = w; out.h = h; }
    if (Array.isArray(x.peaks)) {
      const p = x.peaks.slice(0, 48).map((v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0))));
      if (p.length >= 8) out.peaks = p;
    }
    return out;
  }
  function linkOf(l) {
    const url = String(obj(l).url || "").trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(url)) return null;
    const out = { url: url.slice(0, 1000), title: str(l.title), desc: str(l.desc, 300), site: str(l.site, 80) };
    const image = httpsUrl(l.image);
    if (image) out.image = image;
    return out;
  }

  // ---- index --------------------------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        needs: new Map(), kids: new Map(), stat: new Map(), card: new Map(), stir: new Map(),
        leaders: new Map(), snap: new Map(), roots: null, live: [], scan: null,
        queue: new Map(), flushT: 0, waiting: new Map(), waitT: 0, waitBusy: false,
        off: null,
      };
      S.set(k, s);
    }
    return s;
  }
  /** Local view filter from app state (apps.topic.<pub>=false); never mutates tags, deny, or bonds. */
  async function hiddenSet(k) {
    const s = st(k);
    if (s.off) return s.off;
    const set = new Set();
    const p = typeof k.appStatePath === "function" ? k.appStatePath("worldtalk") : null;
    const j = p && k.db ? await k.db.resolveJSON(p).catch(() => null) : null;
    const m = j && j.apps && j.apps.topic;
    if (m && typeof m === "object" && !Array.isArray(m)) {
      const me = String((k.id && k.id.pubHex) || "").toLowerCase();
      for (const [pub, v] of Object.entries(m)) {
        const x = String(pub || "").toLowerCase();
        if (v === false && x && x !== me) set.add(x);
      }
    }
    s.off = set;
    return set;
  }
  /** Fetch what the user is looking at, then forget the request. */
  function needSoon(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    if (s.needs.has(key) || !k.port) return;
    s.needs.set(key, setTimeout(() => {
      s.needs.delete(key);
      k.port.clearNeed(segs).catch(() => null);
    }, NEED_MS));
    k.port.need(segs).catch(() => null);
  }
  function lowerBound(arr, v) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; }
    return lo;
  }
  /** Post ids under a parent, ascending. Built once, then kept by the watch. */
  async function kidsOf(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    let ids = s.kids.get(key);
    if (!ids) {
      ids = (await k.ledger.childrenOf(segs)).filter(isPost).sort();
      s.kids.set(key, ids);
    }
    return ids;
  }
  async function rootNames(k) {
    const s = st(k);
    if (!s.roots) s.roots = new Set((await k.ledger.childrenOf(ROOT)).filter((n) => !n.startsWith(".")));
    return [...s.roots];
  }
  function stirOf(s, segs) { return s.stir.get(keyOf(segs)) || 0; }

  function emit(k, t, segs) {
    const s = st(k);
    s.queue.set(t + "|" + keyOf(segs), { t, path: segs.slice() });
    if (s.flushT) return;
    s.flushT = setTimeout(() => {
      s.flushT = 0;
      const changes = [...s.queue.values()];
      s.queue.clear();
      if (changes.length && k.emit) k.emit("topic", { changes });
    }, FLUSH_MS);
  }
  function forget(s, segs) {
    const key = keyOf(segs);
    s.stat.delete(key);
    s.card.delete(key);
  }
  /** Every claim under /topic or <path>/.talk passes here once, the moment it is stored. */
  function onClaim(k, path, pub, rec) {
    const s = st(k);
    const segs = String(path || "").split("\n");
    const isSq = segs[0] === ROOT[0];
    if (isSq && segs.length === 2) { if (s.roots) s.roots.add(segs[1]); return; }
    const m = segs.indexOf(MEDIA);
    if (m >= 0) return;
    const r = segs.indexOf(TOUCH);
    if (r >= 0) {
      const post = segs.slice(0, r);
      if (!isPostPath(post)) return;
      forget(s, post);
      emit(k, "touch", post);
      return;
    }
    const h = homeOf(segs);
    if (!h || segs.length <= h.len || !isPost(segs[segs.length - 1])) return;
    const seg = segs[segs.length - 1];
    const parent = segs.slice(0, -1);
    forget(s, segs);
    if (h.square) s.scan = null;
    if (!String(pub || "").toLowerCase().startsWith(authorPrefix(seg))) { emit(k, "heart", segs); return; }
    if (h.square && s.roots) s.roots.add(segs[1]);
    const ids = s.kids.get(keyOf(parent));
    if (ids) { const i = lowerBound(ids, seg); if (ids[i] !== seg) ids.splice(i, 0, seg); }
    forget(s, parent);
    if (!rec || !rec.hash) { emit(k, "gone", segs); return; }
    const now = Date.now();
    for (let i = h.len; i < segs.length; i++) s.stir.set(keyOf(segs.slice(0, i)), now);
    if (h.square) {
      s.live.push(segs.slice());
      if (s.live.length > 600) s.live.splice(0, s.live.length - 600);
    }
    emit(k, "post", segs);
  }
  /** A body we could not show yet: tell the app the moment its bytes are here. */
  function waitFor(k, segs, hash) {
    const s = st(k);
    const key = keyOf(segs);
    if (!s.waiting.has(key)) s.waiting.set(key, { segs: segs.slice(), hash, since: Date.now() });
    if (s.waitT) return;
    s.waitT = setInterval(() => {
      if (s.waitBusy) return;
      s.waitBusy = true;
      (async () => {
        try {
          for (const [key, w] of [...s.waiting]) {
            if (await k.blobs.has(w.hash).catch(() => false)) {
              s.waiting.delete(key);
              s.card.delete(key);
              emit(k, "ready", w.segs);
            } else if (Date.now() - w.since > NEED_MS) s.waiting.delete(key);
          }
          if (!s.waiting.size) { clearInterval(s.waitT); s.waitT = 0; }
        } finally { s.waitBusy = false; }
      })();
    }, WAIT_MS);
  }

  /** The author's latest claim at a post path, every other signer of the same hash. */
  /** Hand my new claim straight to the post's author; the catalog gets there too, a dwell later. */
  async function tellAuthor(k, post, mine) {
    if (!k.pushClaim || !isPostPath(post)) return;
    const c = await claimsAt(k, post);
    if (!c || !c.own || c.own.pub === k.id.pubHex) return;
    const b = obj(await k.blobs.getJSON(c.own.hash).catch(() => null));
    await k.pushClaim(mine, { pub: c.own.pub, tid: str(b.from, 80) });
  }
  async function claimsAt(k, segs) {
    const pre = authorPrefix(segs[segs.length - 1]);
    let own = null;
    const others = [];
    for (const c of await k.ledger.at(keyOf(segs))) {
      const pub = String(c.pub || "").toLowerCase();
      if (pub.startsWith(pre) && (!own || c.ts > own.ts)) own = Object.assign({}, c, { pub });
      else others.push(Object.assign({}, c, { pub }));
    }
    if (!own || !own.hash) return null;
    const latest = new Map();
    for (const c of others) if (!latest.has(c.pub) || c.ts > latest.get(c.pub).ts) latest.set(c.pub, c);
    const hearts = [...latest.values()].filter((c) => c.hash === own.hash).map((c) => c.pub);
    return { own, hearts, mine: hearts.includes(k.id.pubHex) };
  }
  /** What ranking needs, without opening the body. null = gone or never there. */
  async function statOf(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    if (s.stat.has(key)) return s.stat.get(key);
    const c = await claimsAt(k, segs);
    const out = !c ? null : {
      segs, seg: segs[segs.length - 1], pub: c.own.pub, hash: c.own.hash, meta: c.own.meta || "", ts: idTs(segs[segs.length - 1]),
      hearts: c.hearts, mine: c.mine,
      touchN: (await k.ledger.childrenOf([...segs, TOUCH])).filter((p) => PUB_RE.test(p)).length,
      replies: (await kidsOf(k, segs)).length,
    };
    s.stat.set(key, out);
    return out;
  }
  /** A path only one pub may speak at (its last segment, or the given pub). */
  async function ownerJSON(k, segs, pub) {
    let own = null;
    for (const c of await k.ledger.at(keyOf(segs))) {
      if (String(c.pub || "").toLowerCase() === pub && (!own || c.ts > own.ts)) own = c;
    }
    if (!own || !own.hash) return null;
    const b = await k.blobs.getJSON(own.hash).catch(() => null);
    if (!b) needSoon(k, segs);
    return b;
  }
  /** Everyone's light touches on one post, folded into counts. */
  async function touches(k, segs, authorPub) {
    const out = { n: 0, votes: [], rsvp: { going: 0, maybe: 0, no: 0 }, emoji: {}, accepted: "", mine: {} };
    const pubs = (await k.ledger.childrenOf([...segs, TOUCH])).filter((p) => PUB_RE.test(p)).slice(0, TOUCH_MAX);
    for (const pub of pubs) {
      const b = obj(await ownerJSON(k, [...segs, TOUCH, pub], pub));
      if (!Object.keys(b).length) continue;
      out.n++;
      if (Number.isInteger(b.vote) && b.vote >= 0 && b.vote < 6) out.votes[b.vote] = (out.votes[b.vote] || 0) + 1;
      if (RSVP.includes(b.rsvp)) out.rsvp[b.rsvp]++;
      for (const e of (Array.isArray(b.emoji) ? b.emoji : []).slice(0, EMOJI.length)) {
        if (EMOJI.includes(e)) out.emoji[e] = (out.emoji[e] || 0) + 1;
      }
      if (pub === authorPub && isPost(b.accept)) out.accepted = b.accept;
      if (pub === k.id.pubHex) out.mine = { vote: b.vote, rsvp: b.rsvp, emoji: Array.isArray(b.emoji) ? b.emoji : [], accept: b.accept || "" };
    }
    return out;
  }

  // ---- trust --------------------------------------------------------------------------------
  function weightOf(imp) {
    if (!imp) return 1;
    if (imp.me) return 1;
    if (imp.mine && imp.mine.length) return 4;
    return 1 + Math.min(3, imp.vouch * 0.5);
  }
  function inScope(scope, imp) {
    if (scope === "mine") return !!(imp && imp.me);
    if (scope === "circle") return !!(imp && (imp.me || (imp.mine && imp.mine.length)));
    if (scope === "world") return !(imp && (imp.me || (imp.mine && imp.mine.length)));
    return true;
  }
  async function impsOf(k, stats) {
    const pubs = new Set();
    for (const x of stats) if (x) { pubs.add(x.pub); for (const h of x.hearts) pubs.add(h); }
    return pubs.size ? k.trust.impressions([...pubs]) : {};
  }
  function scoreOf(x, imps, now) {
    const heartWeight = x.hearts.reduce((n, p) => n + weightOf(imps[p]), 0);
    const ageH = Math.max(0, (now - x.ts) / 3.6e6);
    const heart = heartWeight + x.touchN * 0.25;
    const author = weightOf(imps[x.pub]);
    return {
      smart: (2 * Math.log2(1 + heart) + Math.log2(1 + x.replies) + author) / Math.pow(ageH + 2, 1.15),
      hearts: heartWeight + x.hearts.length * 0.001,
      trust: author * 10 + heart,
      new: x.ts,
    };
  }

  // ---- cards --------------------------------------------------------------------------------
  async function glimpse(k, segs) {
    const c = await claimsAt(k, segs);
    if (!c) return null;
    const h = homeOf(segs);
    const b = obj(await k.blobs.getJSON(c.own.hash).catch(() => null));
    if (!Object.keys(b).length) needSoon(k, segs);
    const m = (Array.isArray(b.media) ? b.media : []).find((x) => x && x.thumb);
    const out = {
      path: segs.slice(), seg: segs[segs.length - 1],
      subjectSeg: h ? (h.about ? h.about.join("/") : segs[1]) : segs[1],
      depth: h ? segs.length - h.len : segs.length - 2,
      author: { pub: c.own.pub, tid: str(b.from, 80) }, kind: kindOf(b),
      text: str(b.text, 240), subject: str(b.subject, 80), hearts: c.hearts.length,
      thumb: m ? mediaPreview(m).thumb || "" : "",
    };
    if (h && h.about) out.about = h.about.slice();
    return out;
  }
  /** The body-side of a card: cached until a claim at the post (or under .r) changes it. */
  async function cardBase(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    const hit = s.card.get(key);
    if (hit && Date.now() - hit.at < CARD_MS) return hit.v;
    const x = await statOf(k, segs);
    if (!x) return null;
    const h = homeOf(segs);
    const body = await k.blobs.getJSON(x.hash).catch(() => null);
    if (!body) { needSoon(k, segs); waitFor(k, segs, x.hash); }
    const b = obj(body);
    const kind = kindOf(b);
    const ids = await kidsOf(k, segs);
    const lastKid = ids.length ? idTs(ids[ids.length - 1]) : 0;
    const out = {
      path: segs.slice(), seg: x.seg, depth: h ? segs.length - h.len : segs.length - 2, kind,
      author: { pub: x.pub, tid: str(b.from, 80) },
      ts: Number(b.ts) || x.ts,
      pending: !body,
      subject: str(b.subject, 80),
      text: String(b.text || "").slice(0, TEXT_MAX),
      store: b.store && typeof b.store === "object" ? {
        text: Array.isArray(b.store.text) ? b.store.text.slice() : null,
        full: Number(b.store.full) || 0,
      } : null,
      link: b.link ? linkOf(b.link) : null,
      media: (Array.isArray(b.media) ? b.media : []).slice(0, MEDIA_MAX).map((m, i) => {
        const row = Object.assign({
          i, mime: str(m && m.mime, 80), size: Number(m && m.size) || 0, dur: Number(m && m.dur) || 0, name: str(m && m.name, 120),
        }, mediaPreview(obj(m)));
        if (Array.isArray(m && m.store)) row.store = m.store.slice();
        return row;
      }),
      replies: ids.length,
      kids: { n: ids.length, last: lastKid, dots: ids.slice(-4).reverse().map(authorPrefix) },
      touch: await touches(k, segs, x.pub),
    };
    if (kind === "poll" && b.poll) out.poll = { options: (b.poll.options || []).map((v) => str(v, 80)) };
    if (kind === "live" && b.live) out.live = { room: str(b.live.room, 16), title: str(b.live.title, 120), at: Number(b.live.at) || 0, end: Number(b.live.end) || 0 };
    if (kind === "event" && b.event) {
      out.event = { title: str(b.event.title, 120), at: Number(b.event.at) || 0, place: str(b.event.place, 160) };
      const geo = geoOf(b.event.geo);
      if (geo) out.event.geo = geo;
    }
    if (b.place && geoOf(b.place)) out.place = { lat: Number(b.place.lat), lng: Number(b.place.lng), label: str(b.place.label, 120) };
    if (kind === "portal" && b.portal) {
      const seg = subjectSeg(b.portal.seg || b.portal.title);
      out.portal = { seg, title: str(b.portal.title, 80), posts: seg ? (await kidsOf(k, [...ROOT, seg])).length : 0 };
    }
    if (kind === "echo" && b.echo) {
      const p = toSegs(b.echo.path);
      out.echo = isPostPath(p) ? (await glimpse(k, p)) || { path: p, gone: true } : null;
    }
    if (isPost(b.follows)) out.follows = (await glimpse(k, [...segs.slice(0, -1), b.follows])) || null;
    if (kind === "question" && out.touch.accepted) out.answer = await glimpse(k, [...segs, out.touch.accepted]);
    if (h && h.about) out.about = h.about.slice();
    if (body) s.card.set(key, { at: Date.now(), v: out });
    return out;
  }
  /** A card as the reader sees it: base + who I trust among its author and hearts, + activity. */
  async function card(k, segs, imps) {
    const x = await statOf(k, segs);
    if (!x) return null;
    const base = await cardBase(k, segs);
    if (!base) return null;
    const im = imps || (await impsOf(k, [x]));
    const stir = Math.max(stirOf(st(k), segs), base.kids.last);
    return Object.assign({}, base, {
      hearts: x.hearts.length, hearted: x.mine,
      heartWeight: x.hearts.reduce((n, p) => n + weightOf(im[p]), 0),
      imp: im[x.pub] || null,
      stir, live: Date.now() - Math.max(stir, base.ts) < LIVE_MS,
      score: scoreOf(x, im, Date.now()),
    });
  }
  async function cards(k, statsList) {
    const imps = await impsOf(k, statsList);
    const out = [];
    for (const x of statsList) { const c = x && (await card(k, x.segs, imps)); if (c) out.push(c); }
    return out;
  }

  // ---- levels -------------------------------------------------------------------------------
  // Cursor: "s:<seg>" continues the newest-first walk below that id; "o:<n>" is the n-th entry
  // of the ranked snapshot. Callers treat it as opaque.
  function cursorOf(v) {
    const s = String(v == null ? "" : v);
    if (s.startsWith("s:") && isPost(s.slice(2))) return { seg: s.slice(2), off: 0 };
    if (s.startsWith("o:")) return { seg: "", off: Math.max(0, Number(s.slice(2)) || 0) };
    return { seg: "", off: Math.max(0, Number(s) || 0) };
  }
  async function level(k, segs, o) {
    const s = st(k);
    const off = await hiddenSet(k);
    const ids = await kidsOf(k, segs);
    const total = ids.length;
    const cur = cursorOf(o.after);
    if (o.sort === "new") {
      let i = cur.seg ? lowerBound(ids, cur.seg) - 1 : ids.length - 1;
      const picked = [];
      let scanned = 0;
      while (i >= 0 && picked.length < o.limit && scanned < DEEP_SCAN) {
        const stats = [];
        for (let j = i; j >= 0 && stats.length < 40; j--) stats.push(await statOf(k, [...segs, ids[j]]));
        const imps = o.scope === "all" ? {} : await impsOf(k, stats);
        for (const x of stats) {
          i--;
          scanned++;
          if (x && !off.has(x.pub) && inScope(o.scope, imps[x.pub])) picked.push(x);
          if (picked.length >= o.limit) break;
        }
      }
      return { items: await cards(k, picked), total, next: i >= 0 ? "s:" + ids[i + 1] : null };
    }
    const sk = keyOf(segs) + "|" + o.scope + "|" + o.sort;
    let snap = cur.off > 0 ? s.snap.get(sk) : null;
    if (!snap || Date.now() - snap.at > SNAP_MS) {
      const cand = new Set(ids.slice(-WINDOW));
      for (const id of s.leaders.get(sk) || []) cand.add(id);
      const stats = [];
      for (const id of cand) { const x = await statOf(k, [...segs, id]); if (x) stats.push(x); }
      const imps = await impsOf(k, stats);
      const now = Date.now();
      const ranked = stats.filter((x) => !off.has(x.pub) && inScope(o.scope, imps[x.pub]))
        .map((x) => ({ x, sc: scoreOf(x, imps, now)[o.sort] }))
        .sort((a, b) => b.sc - a.sc).map((r) => r.x);
      s.leaders.set(sk, ranked.slice(0, LEADERS).map((x) => x.seg));
      snap = { at: Date.now(), list: ranked };
      s.snap.set(sk, snap);
    }
    const at = cur.off;
    const page = snap.list.slice(at, at + o.limit);
    return { items: await cards(k, page), total, next: at + o.limit < snap.list.length ? "o:" + (at + o.limit) : null };
  }

  function subjectRank(row, sort, now) {
    const ageH = Math.max(0, (now - row.last) / 3.6e6);
    const smart = Math.log2(2 + row.posts) / Math.pow(ageH + 2, 1.15);
    return sort === "new" ? row.last : sort === "hearts" ? row.posts : smart;
  }
  /** Subjects: counted from the index, bodies read only for the rows on this page. */
  async function subjects(k, o) {
    const s = st(k);
    const off = await hiddenSet(k);
    const offPre = off.size ? new Set([...off].map((p) => p.slice(0, 12))) : null;
    const now = Date.now();
    const pre = k.id.pubHex.slice(0, 12);
    const rows = [];
    for (const name of (await rootNames(k)).slice(0, 5000)) {
      const segs = [...ROOT, name];
      const ids = await kidsOf(k, segs);
      if (!ids.length) continue;
      let posts = ids.length;
      if (o.scope === "mine") posts = ids.filter((id) => authorPrefix(id) === pre).length;
      else if (o.scope !== "all") {
        const stats = [];
        for (const id of ids.slice(-24)) stats.push(await statOf(k, [...segs, id]));
        const imps = await impsOf(k, stats);
        posts = stats.filter((x) => x && !off.has(x.pub) && inScope(o.scope, imps[x.pub])).length;
      } else if (offPre) {
        let vis = 0;
        for (const id of ids) {
          if (!offPre.has(authorPrefix(id))) { vis++; continue; }
          const x = await statOf(k, [...segs, id]);
          if (x && !off.has(x.pub)) vis++;
        }
        posts = vis;
      }
      if (!posts) continue;
      rows.push({ segs, name, posts, last: Math.max(idTs(ids[ids.length - 1]), stirOf(s, segs)) });
    }
    rows.sort((a, b) => subjectRank(b, o.sort, now) - subjectRank(a, o.sort, now));
    const at = cursorOf(o.after).off;
    const out = [];
    for (const r of rows.slice(at, at + o.limit)) {
      const ids = await kidsOf(k, r.segs);
      const stats = [];
      for (const id of ids.slice(-8).reverse()) { const x = await statOf(k, [...r.segs, id]); if (x && !off.has(x.pub)) stats.push(x); }
      const top = await cards(k, stats);
      const kinds = {};
      for (const c of top) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
      let title = (top.find((c) => c.subject) || {}).subject || "";
      if (!title && ids.length) title = ((await cardBase(k, [...r.segs, ids[0]])) || {}).subject || "";
      const thumb = top.map((c) => (c.media.find((m) => m.thumb) || {}).thumb).find(Boolean) || "";
      out.push({
        kind: "subject", path: r.segs, seg: r.name, title: title || r.name, posts: r.posts, last: r.last,
        live: now - r.last < LIVE_MS, top: top.slice(0, 3), kinds, thumb,
        dots: ids.slice(-5).reverse().map(authorPrefix),
        score: { smart: subjectRank(r, "smart", now), hearts: r.posts, trust: r.posts, new: r.last },
      });
    }
    return { items: out, total: rows.length, next: at + o.limit < rows.length ? "o:" + (at + o.limit) : null, now };
  }

  /**
   * Scan: what is alive across the whole square, deliberately mixed. Candidates are the most
   * active subjects' newest posts and their newest replies, plus everything that arrived since
   * boot; stats rank them, then the mix spreads them so no subject takes more than three places
   * and no kind runs three in a row. Bodies are read for the final picks only.
   */
  async function scan(k, o) {
    const s = st(k);
    const sk = o.scope + "|" + o.sort + "|" + o.limit;
    if (s.scan && s.scan.key === sk && Date.now() - s.scan.at < SNAP_MS) return s.scan.v;
    const active = [];
    for (const name of await rootNames(k)) {
      const ids = await kidsOf(k, [...ROOT, name]);
      if (ids.length) active.push({ name, last: Math.max(idTs(ids[ids.length - 1]), stirOf(s, [...ROOT, name])) });
    }
    active.sort((a, b) => b.last - a.last);
    const cand = new Map();
    const add = (segs) => { const key = keyOf(segs); if (!cand.has(key)) cand.set(key, segs); };
    for (const a of active.slice(0, 60)) {
      const segs = [...ROOT, a.name];
      const ids = await kidsOf(k, segs);
      for (const id of ids.slice(-6)) {
        add([...segs, id]);
        for (const r of (await kidsOf(k, [...segs, id])).slice(-2)) add([...segs, id, r]);
      }
    }
    for (const p of s.live.slice(-200)) add(p);
    const stats = [];
    for (const segs of cand.values()) { const x = await statOf(k, segs); if (x) stats.push(x); }
    const off = await hiddenSet(k);
    const imps = await impsOf(k, stats);
    const now = Date.now();
    const pool = stats.filter((x) => !off.has(x.pub) && inScope(o.scope, imps[x.pub]))
      .map((x) => ({ x, sc: scoreOf(x, imps, now)[o.sort] })).sort((a, b) => b.sc - a.sc).map((r) => r.x);
    const out = [];
    const per = new Map();
    for (const x of pool) {
      if (out.length >= o.limit * 2) break;
      const subj = x.segs[1];
      if ((per.get(subj) || 0) >= 3) continue;
      per.set(subj, (per.get(subj) || 0) + 1);
      out.push(x);
    }
    const made = await cards(k, out);
    const titles = new Map();
    const mixed = [];
    const held = [];
    const push = async (c) => {
      if (!titles.has(c.path[1])) titles.set(c.path[1], ((await cardBase(k, [...ROOT, c.path[1], (await kidsOf(k, [...ROOT, c.path[1]]))[0]])) || {}).subject || c.path[1]);
      mixed.push(Object.assign(c, { where: { seg: c.path[1], title: titles.get(c.path[1]) } }));
    };
    for (const c of made) {
      if (mixed.length >= o.limit) break;
      const n = mixed.length;
      if (n >= 2 && mixed[n - 1].kind === c.kind && mixed[n - 2].kind === c.kind) { held.push(c); continue; }
      await push(c);
      while (held.length && mixed.length < o.limit && mixed[mixed.length - 1].kind !== held[0].kind) await push(held.shift());
    }
    for (const c of held) if (mixed.length < o.limit) await push(c);
    const v = { items: mixed };
    s.scan = { key: sk, at: Date.now(), v };
    return v;
  }

  function opts(p) {
    const o = obj(p);
    const path = o.path ? toSegs(o.path) : (o.about ? talkRootOf(o.about) : ROOT);
    return {
      path,
      scope: SCOPES.has(o.scope) ? o.scope : "all",
      sort: SORTS.has(o.sort) ? o.sort : "smart",
      limit: Math.max(1, Math.min(100, Number(o.limit) || PAGE)),
      after: o.after,
      depth: Math.max(1, Math.min(12, Number(o.depth) || 3)),
    };
  }

  async function thread(k, segs, o, d) {
    const lv = await level(k, segs, Object.assign({}, o, { after: 0 }));
    if (d <= 1) return lv.items;
    for (const c of lv.items) c.children = c.replies ? await thread(k, c.path, o, d - 1) : [];
    return lv.items;
  }

  const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'_-]{2,}|[\u3400-\u9fff]{2,4}/gu;
  function keywords(texts) {
    const n = new Map();
    for (const t of texts) {
      for (const w of String(t).toLowerCase().match(WORD_RE) || []) n.set(w, (n.get(w) || 0) + 1);
    }
    return [...n.entries()].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w]) => w);
  }

  function mount(k) {
    if (k.db && k.db.watch) {
      k.db.watch("", (path, pub, rec) => {
        if (!path) return;
        const ps = String(path);
        if (ps !== ROOT[0] && !ps.startsWith(ROOT[0] + "\n") && !ps.includes("\n" + TALK + "\n") && !ps.endsWith("\n" + TALK)) return;
        onClaim(k, ps, pub, rec);
      });
      k.db.watch(["profile"], (path) => {
        const wp = typeof k.appStatePath === "function" ? k.appStatePath("worldtalk").join("\n") : "";
        if (!wp || String(path) !== wp) return;
        const s = st(k);
        s.off = null;
        s.snap.clear();
        s.scan = null;
        emit(k, "filter", ROOT);
      });
    }
    if (k.on) k.on("identity", () => S.delete(k));
    const api = {
      list: (p) => {
        const o = opts(p);
        if (o.path.length === 1 && o.path[0] === ROOT[0]) return subjects(k, o);
        if (isPrivate(o.path)) throw new Error("talk is not allowed on private paths");
        if (!inTopic(o.path)) throw new Error("topic.list needs a /topic or /.talk path");
        return level(k, o.path, o);
      },
      scan: (p) => scan(k, Object.assign(opts(p), { limit: Math.max(1, Math.min(80, Number(obj(p).limit) || 40)) })),
      kinds: () => ({ kinds: Object.keys(KINDS), emoji: EMOJI.slice(), rsvp: RSVP.slice() }),
      async get(p) {
        const segs = toSegs(obj(p).path || p);
        if (isPrivate(segs)) throw new Error("talk is not allowed on private paths");
        if (!isPostPath(segs)) throw new Error("not a post");
        return card(k, segs);
      },
      /** Several cards at once — what the app asks for after a change event. */
      async many(p) {
        const out = [];
        const stats = [];
        for (const path of (Array.isArray(obj(p).paths) ? p.paths : []).slice(0, 60)) {
          const segs = toSegs(path);
          if (isPostPath(segs)) stats.push(await statOf(k, segs));
        }
        for (const c of await cards(k, stats.filter(Boolean))) out.push(c);
        return out;
      },
      thread(p) {
        const o = opts(p);
        if (isPrivate(o.path)) throw new Error("talk is not allowed on private paths");
        if (!inTopic(o.path)) throw new Error("topic.thread needs a /topic or /.talk path");
        return thread(k, o.path, o, o.depth);
      },
      /** Ancestors of a post, nearest last; `limit` keeps only the nearest (a branch can be deep). */
      async trail(p) {
        const segs = toSegs(obj(p).path || p);
        if (isPrivate(segs)) throw new Error("talk is not allowed on private paths");
        const h = homeOf(segs);
        if (!h) throw new Error("not under /topic or /.talk");
        const lim = Math.max(1, Math.min(500, Number(obj(p).limit) || 500));
        const out = [];
        for (let i = Math.max(h.len + 1, segs.length - lim); i < segs.length; i++) {
          const g = await glimpse(k, segs.slice(0, i));
          if (g) out.push(g);
        }
        const res = { subject: h.about ? h.about.join("/") : segs[1], depth: segs.length - h.len, posts: out };
        if (h.about) res.about = h.about.slice();
        return res;
      },
      /**
       * { kind, subject | about | parent, follows, text, link {url,title,desc,image,site},
       *   media [{mime,bytes,dur,name,thumb,w,h,peaks}], + kind fields }
       * follows = a sibling post this one carries on from (same parent, same level).
       */
      async post(p) {
        const o = obj(p);
        const text = String(o.text == null ? "" : o.text).slice(0, TEXT_MAX);
        const rawUrl = o.link && String(o.link.url || "").trim();
        if (rawUrl && !/^https?:\/\//i.test(rawUrl)) throw new Error("links must be http(s)");
        const link = rawUrl ? linkOf(o.link) : null;
        const media = (Array.isArray(o.media) ? o.media : []).slice(0, MEDIA_MAX).map((m) => {
          const x = obj(m);
          const bytes = x.bytes instanceof Uint8Array ? x.bytes : new Uint8Array(x.bytes || []);
          const cap = String(x.mime || "").startsWith("video/") ? VIDEO_BYTES : MEDIA_BYTES;
          if (!bytes.length || bytes.length > cap) throw new Error("media must be 1 B – " + Math.round(cap / 1048576) + " MB");
          return Object.assign({ bytes, mime: str(x.mime || "application/octet-stream", 80), dur: Number(x.dur) || 0, name: str(x.name, 120) }, mediaPreview(x));
        });
        const kind = KINDS[o.kind] ? o.kind : kindOf({ media, link });
        const extra = KINDS[kind].in(Object.assign({}, o, { text, link }), media);
        let parent = o.parent ? toSegs(o.parent) : null;
        let subject = "";
        if (parent && parent.length) {
          if (isPrivate(parent)) throw new Error("talk is not allowed on private paths");
          if (o.subject) subject = str(o.subject, 80);
        } else if (o.about) {
          parent = talkRootOf(o.about);
          if (o.subject) subject = str(o.subject, 80);
        } else {
          subject = str(o.subject, 80);
          const seg = subjectSeg(subject);
          if (!seg) throw new Error("a new topic needs a subject");
          parent = [...ROOT, seg];
        }
        if (!inTopic(parent)) throw new Error("parent must be under /topic or /.talk");
        let follows = "";
        if (o.follows) {
          follows = String(o.follows);
          if (!isPost(follows) || !(await kidsOf(k, parent)).includes(follows)) throw new Error("follows must be a post at the same level");
        }
        const id = String(window.LT.U.tick()).padStart(14, "0") + "-" + k.id.pubHex.slice(0, 12) + "-" + Math.random().toString(36).slice(2, 6).padEnd(4, "0");
        const path = [...parent, id];
        const storeRoot = (window.LT.PATHS && window.LT.PATHS.STORE) || ["store"];
        const storeHome = [...storeRoot, k.id.traceid, k.id.pubHex, "topic", id];
        const meta = [];
        for (let i = 0; i < media.length; i++) {
          const m = media[i];
          // Heavy media → /store; tiny thumbs stay on the claim. Small bits still ride .m for locality.
          const heavy = m.bytes.length > 256 * 1024 || String(m.mime).startsWith("video/");
          const mediaPath = heavy ? [...storeHome, "m", String(i)] : [...path, MEDIA, String(i)];
          await k.db.write(mediaPath, m.bytes, { mime: m.mime });
          const row = { mime: m.mime, size: m.bytes.length, dur: m.dur, name: m.name };
          if (heavy) row.store = mediaPath;
          for (const f of ["thumb", "w", "h", "peaks"]) if (m[f] != null) row[f] = m[f];
          meta.push(row);
        }
        let inline = text;
        let storeText = null;
        if (text.length > TEXT_INLINE) {
          inline = text.slice(0, TEXT_INLINE);
          storeText = [...storeHome, "word.txt"];
          await k.db.write(storeText, new TextEncoder().encode(text), { mime: "text/plain; charset=utf-8" });
        }
        const body = Object.assign({ v: 3, kind, from: k.id.traceid, ts: Date.now(), text: inline }, extra);
        // A place may ride on any post (a photo taken somewhere); the place kind owns it otherwise.
        if (kind !== "place" && kind !== "event" && o.place) {
          const geo = geoOf(o.place);
          if (geo) body.place = Object.assign(geo, { label: str(obj(o.place).label, 120) });
        }
        if (storeText) body.store = { text: storeText, full: text.length };
        if (subject) body.subject = subject;
        if (link) body.link = link;
        if (follows) body.follows = follows;
        if (meta.length) body.media = meta;
        await k.db.writeJSON(path, body);
        tellAuthor(k, parent, path).catch(() => {});
        return api.get({ path });
      },
      async heart(p) {
        const o = obj(p);
        const segs = toSegs(o.path);
        if (!isPostPath(segs)) throw new Error("not a post");
        const c = await claimsAt(k, segs);
        if (!c) throw new Error("post gone");
        if (c.own.pub === k.id.pubHex) throw new Error("that is your own post");
        if (o.on === false) await k.ledger.claim(k.id, segs, "");
        else { await k.db.endorse(segs, c.own.hash, c.own.meta || ""); tellAuthor(k, segs, segs).catch(() => {}); }
        return api.get({ path: segs });
      },
      /** Light touch, one record per person: { vote: i|null } · { rsvp: going|maybe|no|null } · { emoji } toggles · { accept: seg|"" } */
      async touch(p) {
        const o = obj(p);
        const segs = toSegs(o.path);
        if (!isPostPath(segs)) throw new Error("not a post");
        const c = await claimsAt(k, segs);
        if (!c) throw new Error("post gone");
        const b = obj(await k.blobs.getJSON(c.own.hash).catch(() => null));
        const kind = kindOf(b);
        const at = [...segs, TOUCH, k.id.pubHex];
        const cur = Object.assign({}, obj(await ownerJSON(k, at, k.id.pubHex)));
        if ("vote" in o) {
          if (kind !== "poll") throw new Error("not a poll");
          if (o.vote == null) delete cur.vote;
          else {
            const v = Number(o.vote);
            if (!Number.isInteger(v) || v < 0 || v >= ((b.poll && b.poll.options) || []).length) throw new Error("no such choice");
            cur.vote = v;
          }
        }
        if ("rsvp" in o) {
          if (kind !== "event") throw new Error("not an event");
          if (o.rsvp == null) delete cur.rsvp;
          else if (!RSVP.includes(o.rsvp)) throw new Error("rsvp: going | maybe | no");
          else cur.rsvp = o.rsvp;
        }
        if ("emoji" in o) {
          if (!EMOJI.includes(o.emoji)) throw new Error("emoji: " + EMOJI.join(" "));
          const set = new Set(Array.isArray(cur.emoji) ? cur.emoji : []);
          if (set.has(o.emoji)) set.delete(o.emoji); else set.add(o.emoji);
          cur.emoji = [...set];
        }
        if ("accept" in o) {
          if (kind !== "question" || c.own.pub !== k.id.pubHex) throw new Error("only the asker accepts an answer");
          const a = String(o.accept || "");
          if (a && !isPost(a)) throw new Error("accept a reply");
          if (a) cur.accept = a; else delete cur.accept;
        }
        cur.ts = Date.now();
        await k.db.writeJSON(at, cur);
        tellAuthor(k, segs, at).catch(() => {});
        return api.get({ path: segs });
      },
      async remove(p) {
        const segs = toSegs(obj(p).path || p);
        const seg = segs[segs.length - 1];
        if (!isPostPath(segs) || authorPrefix(seg) !== k.id.pubHex.slice(0, 12)) throw new Error("only the author removes a post");
        await k.ledger.claim(k.id, segs, "");
        return true;
      },
      async media(p) {
        const o = obj(p);
        const post = toSegs(o.path);
        const i = Number(o.i) || 0;
        const base = await cardBase(k, post);
        const row = base && Array.isArray(base.media) ? base.media.find((m) => m.i === i) : null;
        const segs = row && Array.isArray(row.store) && row.store.length
          ? row.store.slice()
          : [...post, MEDIA, String(i)];
        const bytes = await k.db.resolve(segs).catch(() => undefined);
        if (!bytes) { needSoon(k, segs); return null; }
        return bytes;
      },
      /** Full Word body when the claim only kept an inline excerpt (body.store.text). */
      async word(p) {
        const segs = toSegs(obj(p).path || p);
        const base = await cardBase(k, segs);
        if (!base) return null;
        if (!base.store || !base.store.text) return base.text || "";
        const bytes = await k.db.resolve(base.store.text).catch(() => undefined);
        if (!bytes) { needSoon(k, base.store.text); return base.text || ""; }
        try { return new TextDecoder().decode(bytes); } catch { return base.text || ""; }
      },
      /** 起底 — everything my data says about one person on the square. */
      async person(p) {
        const o = obj(p);
        const pub = String(o.pub || "").toLowerCase();
        if (!PUB_RE.test(pub)) throw new Error("need pub");
        const pre = pub.slice(0, 12);
        const paths = [];
        await k.ledger.each(ROOT.join("\n"), (c) => {
          if (String(c.pub || "").toLowerCase() !== pub || !c.hash) return;
          const segs = String(c.path).split("\n");
          if (isPostPath(segs) && authorPrefix(segs[segs.length - 1]) === pre) paths.push(segs);
        });
        paths.sort((a, b) => (b[b.length - 1] < a[a.length - 1] ? -1 : 1));
        const imps = await k.trust.impressions([pub]);
        const recent = [];
        for (const segs of paths.slice(0, 40)) {
          const c = await card(k, segs, imps);
          if (c) recent.push(c);
        }
        const kinds = {};
        for (const c of recent) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
        const tid = String(o.tid || (recent.find((c) => c.author.tid) || {}).author?.tid || "");
        const oldest = paths[paths.length - 1];
        return {
          pub, tid, imp: imps[pub],
          circle: await k.trust.circle(pub, { tid }).catch(() => null),
          posts: paths.length, subjects: new Set(paths.map((s) => s[1])).size, kinds,
          hearts: recent.reduce((n, c) => n + c.hearts, 0),
          since: oldest ? idTs(oldest[oldest.length - 1]) : 0,
          keywords: keywords(recent.map((c) => c.subject + " " + c.text)),
          recent: recent.slice(0, 20),
        };
      },
      async search(p) {
        const o = obj(p);
        const q = String(o.q || "").trim().toLowerCase();
        if (!q) return { subjects: [], posts: [] };
        const subjectsHit = (await rootNames(k)).filter((n) => n.includes(q)).slice(0, 20).map((n) => ({ path: [...ROOT, n], seg: n }));
        const hits = [];
        await k.ledger.each(ROOT.join("\n"), (c) => {
          if (hits.length > 4000 || !c.hash) return;
          const segs = String(c.path).split("\n");
          if (!isPostPath(segs) || !String(c.pub || "").startsWith(authorPrefix(segs[segs.length - 1]))) return;
          hits.push({ segs, hash: c.hash });
        });
        const found = [];
        for (const h of hits) {
          if (found.length >= 40) break;
          const b = obj(await k.blobs.getJSON(h.hash).catch(() => null));
          const hay = [b.text, b.subject, b.event && b.event.title, b.place && b.place.label, b.link && b.link.title,
            ...((b.poll && b.poll.options) || [])].join(" ").toLowerCase();
          if (hay.includes(q)) found.push(h.segs);
        }
        const stats = [];
        for (const segs of found) stats.push(await statOf(k, segs));
        const off = await hiddenSet(k);
        const scope = SCOPES.has(o.scope) ? o.scope : "all";
        return { subjects: subjectsHit, posts: (await cards(k, stats.filter(Boolean))).filter((c) => !off.has(c.author.pub) && inScope(scope, c.imp)) };
      },
      /** Who sees my Topics (or a node's .talk): friends/inherited (default) or anyone who asks (public, passive). */
      async audience(p) {
        const o = obj(p);
        const target = o.about ? talkRootOf(o.about) : ROOT;
        const scope = await k.trust.pathTagsFor(target);
        return { public: !!(scope && !scope.cut && scope.tags.some((t) => t.tag === "everyone")) };
      },
      async setAudience(p) {
        const o = obj(p);
        const target = o.about ? talkRootOf(o.about) : ROOT;
        const on = !!o.public;
        const law = on ? { mode: "S", freq: 86400, xfer: "L", audit: "O" } : null;
        if (o.about) {
          const about = target.slice(0, -1);
          const key = keyOf(target);
          const rawStrs = (sc) => (sc && !sc.cut && Array.isArray(sc.raw)
            ? sc.raw.map((t) => (typeof t === "string" ? t : t && t.raw)).filter(Boolean) : []);
          const doc = await k.trust.readPolicyDoc().catch(() => ({}));
          if (on && !Object.prototype.hasOwnProperty.call(doc, key)) {
            const parentScope = await k.trust.pathTagsFor(about).catch(() => null);
            const inherited = rawStrs(parentScope);
            if (inherited.length) {
              doc[key] = inherited;
              await k.trust.writePolicyDoc(doc);
            }
          }
          await k.trust.setTagLaw(target, "everyone", law);
          if (!on) {
            const curDoc = await k.trust.readPolicyDoc().catch(() => ({}));
            const parentScope = await k.trust.pathTagsFor(about).catch(() => null);
            const curList = Array.isArray(curDoc[key]) ? curDoc[key].slice().sort().join("\0") : null;
            const parList = rawStrs(parentScope).sort().join("\0");
            if (curList !== null && curList === parList) {
              delete curDoc[key];
              await k.trust.writePolicyDoc(curDoc);
              await k.trust.reconcileDerived();
            }
          }
          return api.audience({ about: o.about });
        }
        await k.trust.setTagLaw(ROOT, "everyone", law);
        // Overflow words and heavy media live under /store — same audience as the posts they finish.
        const storeRoot = (window.LT.PATHS && window.LT.PATHS.STORE) || ["store"];
        await k.trust.setTagLaw([...storeRoot, k.id.traceid, k.id.pubHex, "topic"], "everyone", law);
        return api.audience();
      },
    };
    k.svc("topic", api, {
      _hint: "the public square: subjects · posts · replies at any depth; changes arrive as event \"topic\"",
      list: { hint: "rank one level {path, scope:circle|world|mine|all, sort:smart|hearts|trust|new, limit, after:cursor}", sig: "<json>", readOnly: true },
      scan: { hint: "mixed live signals across every subject {scope, sort, limit}", sig: "<json>", readOnly: true },
      kinds: { hint: "post kinds, emoji, rsvp values", sig: "", readOnly: true },
      get: { hint: "one post card", sig: "<json>", readOnly: true },
      many: { hint: "several cards {paths}", sig: "<json>", readOnly: true },
      thread: { hint: "subtree as a list {path, depth, scope, sort}", sig: "<json>", readOnly: true },
      trail: { hint: "ancestors of a post {path, limit}", sig: "<json>", readOnly: true },
      post: { hint: "{kind, subject|about|parent, follows, text, link, media, poll|event|place|echo|portal}", sig: "<json>" },
      heart: { hint: "heart / unheart {path, on}", sig: "<json>" },
      touch: { hint: "vote · rsvp · emoji · accept {path, …}", sig: "<json>" },
      remove: { hint: "delete my post {path}", sig: "<json>" },
      media: { hint: "media bytes {path, i}", sig: "<json>", readOnly: true },
      word: { hint: "full text of a post whose words overflowed to /store {path}", sig: "<json>", readOnly: true },
      person: { hint: "everything known about one person {pub, tid}", sig: "<json>", readOnly: true },
      search: { hint: "subjects and posts {q, scope}", sig: "<json>", readOnly: true },
      audience: { hint: "are my topics (or {about} node's .talk) public?", sig: "<json>", readOnly: true },
      setAudience: { hint: "friends or public {public, about?}", sig: "<json>" },
    });
    return ensureLaw(k);
  }
  /** Identities older than /topic get its default law once. */
  async function ensureLaw(k) {
    const doc = await k.trust.readPolicyDoc().catch(() => null);
    if (!doc || Object.prototype.hasOwnProperty.call(doc, ROOT[0])) return;
    doc[ROOT[0]] = ((window.LT.DEFAULTS && LT.DEFAULTS.defaultPathTags && LT.DEFAULTS.defaultPathTags.topic) || []).slice();
    if (doc[ROOT[0]].length) await k.trust.writePolicyDoc(doc);
  }

  window.LT = Object.assign(window.LT || {}, { Topic: { mount, isPost, isPostPath, inTopic, homeOf, talkRootOf, isPrivate, TALK, subjectSeg, KINDS: Object.keys(KINDS) } });
  if (window.LT && LT.registerSource) LT.registerSource("core/topic.js", __lt_core_topic);
})();
