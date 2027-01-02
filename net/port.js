// net/port.js — trust-gated sticky DataChannel pipe（黏連灌管）
// dwell>freq → sticky session; want→blob→want. Empty peer → backoff nextDue.
//
// STANDING — diplomacy / job clock (do not "simplify" away):
//   1) Miss backoff = MIN positive job freq for that peer, capped 2s–30s.
//      Never MAX-of-all-paths (contact monthly must not freeze hub/profile).
//   2) onStance → _pushTerms: push to live sessions AND pull known jobs' nextDue to now
//      so a path-law edit re-meets; EUSS presence alone is not enough without a visit.
//   3) Jobs known but _peerPolicy missing → policy miss: full port.policy on next visit;
//      _installJobs(theirs=null) after a known peer resets nextDue to now (no stale month lock).
//   4) Consensus job.freq = max(myLaw, theirLaw); myFreq is local only. Stale theirLaw
//      is fixed by (2)/(3), not by inventing a lower freq unilaterally.
(function __lt_net_port(){
  const { U } = window.LT;
  const CHUNK = 16 * 1024;
  const BATCH = 200;
  const SELF_BATCH = 500;
  const SELF_FACT_ROOTS = new Set(["contact", "profile", "activity", "key"]);
  const SELF_CATALOG_ROOTS = new Set(["hub", "store", "topic"]);
  const SELF_FREQ = 300;
  const SMALL_FACT_RE = /(^|\n)(\.ask|\.r|\.round|\.result|\.cosign)(\n|$)/;
  const COSIGN_LEAF_RE = /(^|\n)\.cosign$/;
  const INLINE_MAX = 16 * 1024;
  const VIOLATIONS_BAN = 8;
  const POLICY_SIG_MAX = 4096; // peers whose held terms we remember across meetings
  const MAX_POLICY_ASK = 2;    // "I missed the body" is worth answering twice, not forever
  const WANT_SCAN = 256;       // need-hashes examined per meeting; a want frame carries ≤ 64
  const TICK_CHUNKS = 256;     // ≤ 4 MB per want round, asked and served
  const ITEM_CHUNKS = 64;      // one body gets ≤ 1 MB of a round, so a huge one cannot own the pipe
  const FIRST_CHUNKS = 4;      // first ask of an unsized body: small ones land, big ones learn total
  const PLAN_SCAN = 16;        // ready items one carrier pass examines
  const PLAN_WAIT_MS = 2000;   // the visit wheel waits this long on a carrier pass, then moves on
  const PLAN_COOL_MS = 10000;  // a wheel pass that found no way for an item lets the next ones try
  const BACKOFF_MS = 2000;
  const BACKOFF_MAX_MS = 10 * 60 * 1000;
  const STALL_TRIES = 3;
  const FULL_HOLD_MS = 10 * 60 * 1000;
  const PF_STALE_MS = 7 * 86400000; // a prefetch untouched this long may make room for a newer one
  const PF_FREE_SHARE = 0.25;  // prefetch never takes more than this share of free storage
  const DEMAND_RETRY_MS = 60000; // one read asks once a minute, however often it repeats
  const CAPACITY_MS = 5 * 60000;
  const AGE_PER_MIN = 2e4;     // waiting counts against _wantRank heads: meta ≈ 100 min, asked ≈ 200 min
  const CLS = ["dynamic", "installed", "prefetch"];
  const fullErr = (e) => /quota|ENOSPC|no space|disk full/i.test(String(e && (e.name + " " + e.message)));

  /**
   * Download order. Class first, always: 0 dynamic (people, chats, keys, live), 1 hub content that
   * is installed or asked for, 2 the rest of hub — only when nothing of 0/1 is in flight or ready
   * for the same call, inside a device quota, first to be evicted. Within a class lanes (path groups)
   * take turns and waiting raises an item, so nothing starves. Failures back off per item (store,
   * no route) or per item+peer (silent, corrupt), so one bad holder or body never holds the queue.
   */
  class Sched {
    static laneOf(path) {
      const s = String(path || "").split("\n");
      return s.slice(0, s[0] === "hub" ? 2 : 3).join("/");
    }
    constructor(o) {
      this.has = o.has;
      this.classOf = o.classOf;
      this.rank = o.rank || (() => 0);
      this.laneOf = o.laneOf;
      this.epoch = o.epoch || (() => 0);
      this.quota = o.quota || (() => Infinity);
      this.persist = o.persist || (() => {});
      this.now = o.now || (() => Date.now());
      this.items = new Map();
      this.lanes = new Map();  // lane → { turn, n }
      this.pf = new Map();     // prefetched hash → { size, at, path }, oldest touch first
      this.pfBytes = 0;
      this.fullAt = 0;
      this.stats = { bytes: [0, 0, 0], done: [0, 0, 0], preempted: 0, evicted: 0, evictedBytes: 0, fails: 0 };
    }
    static backoff(n) { return Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** Math.min(16, Math.max(0, n - 1))); }
    item(hash) {
      let it = this.items.get(hash);
      if (it || !this.has(hash)) return it || null;
      const lane = this.laneOf(hash);
      it = { hash, lane, since: this.now(), tries: 0, nextAt: 0, planAt: 0, miss: new Map(), wanted: new Set(),
        busy: 0, got: 0, lastAt: 0, why: "", ep: null, cls: 0, score: 0 };
      this.items.set(hash, it);
      const l = this.lanes.get(lane);
      if (l) l.n++;
      else this.lanes.set(lane, { turn: this.now(), n: 1 });
      return it;
    }
    _forget(hash) {
      const it = this.items.get(hash);
      if (!it) return;
      this.items.delete(hash);
      const l = this.lanes.get(it.lane);
      if (l && --l.n <= 0) this.lanes.delete(it.lane);
    }
    _cls(it, ep) {
      if (it.ep !== ep) {
        it.ep = ep;
        it.cls = this.classOf(it.hash);
        it.score = this.rank(it.hash);
      }
      return it.cls;
    }
    clsOf(hash) {
      const it = this.item(hash);
      return it ? this._cls(it, this.epoch()) : this.classOf(hash);
    }
    _active(it) { return it.busy > 0 || it.wanted.size > 0; }
    _ready(it, now, o) {
      if (it.busy || it.nextAt > now) return false;
      if (o.plan && now - it.planAt < PLAN_COOL_MS) return false;
      if (o.peer) {
        if (it.wanted.has(o.peer)) return false;
        const m = it.miss.get(o.peer);
        if (m && m.until > now) return false;
      }
      return !o.accept || o.accept(it.hash);
    }
    isFull(now = this.now()) { return !!this.fullAt && now - this.fullAt < FULL_HOLD_MS; }
    pfOpen(now = this.now()) { return !this.isFull(now) && this.pfBytes < this.quota(); }
    /** Hashes to fetch now, best first. o: { peer, accept(hash), limit, plan }. */
    order(hashes, o = {}) {
      const now = this.now();
      const ep = this.epoch();
      const limit = o.limit || Infinity;
      const buckets = [new Map(), new Map(), new Map()];
      let hiActive = false;
      for (const h of hashes) {
        const it = this.item(h);
        if (!it) continue;
        const c = this._cls(it, ep);
        if (c < 2 && this._active(it)) hiActive = true;
        if (!this._ready(it, now, o)) continue;
        let xs = buckets[c].get(it.lane);
        if (!xs) { xs = []; buckets[c].set(it.lane, xs); }
        xs.push(it);
      }
      if (buckets[0].size || buckets[1].size || hiActive || !this.pfOpen(now)) buckets[2].clear();
      const out = [];
      const turn = (lane) => (this.lanes.get(lane) || { turn: 0 }).turn;
      const val = (it) => it.score + (now - it.since) / 60000 * AGE_PER_MIN;
      for (const b of buckets) {
        const lanes = [...b.entries()].sort((x, y) => turn(x[0]) - turn(y[0]))
          .map(([, xs]) => xs.sort((x, y) => val(y) - val(x)));
        for (let i = 0; out.length < limit; i++) {
          let any = false;
          for (const xs of lanes) {
            if (i >= xs.length) continue;
            any = true;
            out.push(xs[i].hash);
            if (out.length >= limit) break;
          }
          if (!any) break;
        }
      }
      return out;
    }
    /** order(...).length > 0 without the sort — stops at the first ready 0/1 item. */
    any(hashes, o = {}) {
      const now = this.now();
      const ep = this.epoch();
      let low = false, hiActive = false;
      for (const h of hashes) {
        const it = this.item(h);
        if (!it) continue;
        const c = this._cls(it, ep);
        if (c < 2 && this._active(it)) hiActive = true;
        if (!this._ready(it, now, o)) continue;
        if (c < 2) return true;
        low = true;
      }
      return low && !hiActive && this.pfOpen(now);
    }
    start(hashes, peer) {
      const now = this.now();
      for (const h of hashes) {
        const it = this.item(h);
        if (!it) continue;
        const l = this.lanes.get(it.lane);
        if (l) l.turn = now;
        if (peer) it.wanted.add(peer);
        else it.busy++;
      }
    }
    finish(hash) {
      const it = this.items.get(hash);
      if (it) it.busy = Math.max(0, it.busy - 1);
    }
    planned(hash) {
      const it = this.items.get(hash);
      if (it) it.planAt = this.now();
    }
    got(hash, n, peer) {
      const it = this.item(hash);
      if (!it) return;
      it.got += n;
      it.lastAt = this.now();
      it.tries = 0;
      it.nextAt = 0;
      it.why = "";
      if (peer) it.miss.delete(peer);
      this.stats.bytes[this._cls(it, this.epoch())] += n;
    }
    /** A want round ended: what it asked of `peer` and never saw a byte of backs off for that peer. */
    settle(hashes, peer, since, halted, baseMs) {
      for (const h of hashes || []) {
        const it = this.items.get(h);
        if (!it) continue;
        it.wanted.delete(peer);
        if (!halted && it.lastAt < since) this.miss(h, peer, "silent", baseMs);
      }
    }
    miss(hash, peer, why, baseMs) {
      const it = this.item(hash);
      if (!it) return;
      const m = it.miss.get(peer) || { n: 0, until: 0 };
      m.n++;
      const step = baseMs > 0 ? Math.min(BACKOFF_MAX_MS, baseMs * 2 ** Math.min(16, Math.max(0, m.n - 1))) : Sched.backoff(m.n);
      m.until = this.now() + step;
      it.miss.set(peer, m);
      it.why = why;
      this.stats.fails++;
    }
    fail(hash, why) {
      const it = this.item(hash);
      if (!it) return;
      it.tries++;
      it.nextAt = this.now() + Sched.backoff(it.tries);
      it.why = why;
      this.stats.fails++;
    }
    /** A new holder showed up: the next carrier pass may look again at once. */
    wake(hash) {
      const it = this.items.get(hash);
      if (it) it.planAt = 0;
    }
    /** Body landed. Returns its class; a prefetch joins the evictable pool, anything else leaves it. */
    done(hash, size, path) {
      const it = this.items.get(hash);
      const c = it ? this._cls(it, this.epoch()) : this.classOf(hash, path);
      this._forget(hash);
      this.stats.done[c]++;
      const old = this.pf.get(hash);
      if (old) { this.pf.delete(hash); this.pfBytes -= old.size; }
      if (c === 2) {
        const rec = { size: Number.isFinite(Number(size)) && Number(size) > 0 ? Math.floor(Number(size)) : 0, at: this.now(), path: path || (old && old.path) || "" };
        this.pf.set(hash, rec);
        this.pfBytes += rec.size;
        this.persist(hash, rec);
      } else if (old) this.persist(hash, null);
      return c;
    }
    drop(hash) { this._forget(hash); }
    pfLoad(hash, rec) {
      if (this.pf.has(hash) || !rec) return;
      const r = { size: Number.isFinite(Number(rec.size)) && Number(rec.size) > 0 ? Math.floor(Number(rec.size)) : 0, at: +rec.at || 0, path: String(rec.path || "") };
      this.pf.set(hash, r);
      this.pfBytes += r.size;
    }
    touch(hash) {
      const r = this.pf.get(hash);
      if (!r || this.now() - r.at < 60000) return;
      this.pf.delete(hash);
      r.at = this.now();
      this.pf.set(hash, r);
      this.persist(hash, r);
    }
    /**
     * Least recently used prefetches out until the pool is ≤ limit (and, if given, touched before
     * `olderThan`). Anything now installed or asked for leaves the pool instead — never deleted.
     */
    evict(limit, olderThan = Infinity) {
      const out = [];
      for (const [h, r] of this.pf) {
        if (this.pfBytes <= limit || r.at >= olderThan) break;
        this.pf.delete(h);
        this.pfBytes -= r.size;
        this.persist(h, null);
        if (this.classOf(h, r.path) < 2) continue;
        out.push(h);
        this.stats.evicted++;
        this.stats.evictedBytes += r.size;
      }
      return out;
    }
    full() { this.fullAt = this.now(); }
    _stalled(it) {
      let m = it.tries;
      for (const x of it.miss.values()) if (x.n > m) m = x.n;
      return m >= STALL_TRIES;
    }
    status(hashes) {
      const now = this.now();
      const ep = this.epoch();
      for (const h of [...this.items.keys()]) if (!this.has(h)) this._forget(h);
      const classes = CLS.map((name, i) => ({
        name, queued: 0, ready: 0, active: 0, stalled: 0, bytes: this.stats.bytes[i], done: this.stats.done[i],
      }));
      const stalled = [];
      for (const h of hashes || this.items.keys()) {
        const it = this.item(h);
        if (!it) continue;
        const row = classes[this._cls(it, ep)];
        row.queued++;
        if (this._active(it)) row.active++;
        else if (it.nextAt <= now) row.ready++;
        if (!this._stalled(it)) continue;
        row.stalled++;
        if (stalled.length < 16) stalled.push({
          hash: h, cls: CLS[it.cls], why: it.why, tries: it.tries,
          peers: [...it.miss.entries()].map(([pub, m]) => ({ pub, n: m.n, retryIn: Math.max(0, m.until - now) })),
          retryIn: Math.max(0, it.nextAt - now),
        });
      }
      return {
        classes,
        prefetch: {
          bytes: this.pfBytes, quota: this.quota(), entries: this.pf.size, open: this.pfOpen(now),
          evicted: this.stats.evicted, evictedBytes: this.stats.evictedBytes,
        },
        full: this.isFull(now) ? { since: this.fullAt, resumeIn: FULL_HOLD_MS - (now - this.fullAt) } : null,
        preempted: this.stats.preempted,
        fails: this.stats.fails,
        stalled,
      };
    }
  }

  const BUNDLED_WAIT_MS = 1500;
  const BUNDLED_MISS_MS = 60000;
  const bundledManifests = new Map();
  const bundledMisses = new Map();
  const seededCatalogs = new WeakMap();
  function bundledSources() { return (window.LT && LT.BUNDLED_SOURCES) || []; }
  function bundledHit(segs) {
    return bundledSources().find((s) => {
      const pre = s.prefix || [];
      return segs.length > pre.length && pre.every((x, i) => segs[i] === x);
    }) || null;
  }
  async function readBundled(src, rel, opts) {
    const read = (opts && opts.read) || (src && src.read);
    if (typeof read === "function") {
      const b = await read(rel, src);
      if (b == null) return null;
      if (typeof b === "string") return U.utf8(b);
      return U.toU8(b);
    }
    const base = String((src && src.dir) || "").replace(/\/$/, "");
    if (!base) return null;
    const parts = String(rel).split("/").filter(Boolean);
    if (typeof location !== "undefined" && /^https?:$/.test(location.protocol)) {
      const url = base + "/" + parts.map(encodeURIComponent).join("/");
      const missedAt = bundledMisses.get(url);
      if (missedAt && (Date.now() - missedAt) < BUNDLED_MISS_MS) return null;
      try {
        const r = await fetch(url);
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
        bundledMisses.set(url, Date.now());
        return null;
      } catch { bundledMisses.set(url, Date.now()); return null; }
    }
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") return null;
    try {
      const r = await n.invoke("bundle.read", { path: base + "/" + parts.join("/") });
      return bundledBytes(r);
    } catch { return null; }
  }
  function bundledBytes(r) {
    if (!r || !r.found) return null;
    if (r.raw) return U.toU8(r.raw);
    const b64 = String(r.b64 || "");
    if (b64.startsWith("eusblob:")) {
      const bag = typeof window !== "undefined" && window.__EUS_BLOBS;
      const id = b64.slice("eusblob:".length);
      const raw = bag && bag[id];
      if (bag && raw) delete bag[id];
      return raw ? U.toU8(raw) : null;
    }
    if (!b64) return null;
    try { return U.unb64(b64); } catch { return null; }
  }
  function fullTwin(src) {
    const dir = String((src && src.dir) || "").replace(/\/$/, "");
    if (!dir || dir.endsWith("-full")) return null;
    const base = dir.split("/").pop();
    if (base !== "knowledge" && base !== "library") return null;
    return Object.assign({}, src, { dir: dir + "-full" });
  }
  async function loadBundledManifest(src, opts) {
    if (opts && opts.manifest) return opts.manifest;
    const key = (src.prefix || []).join("/") + "\n" + (src.dir || "");
    if (!(opts && opts.read) && !src.read && bundledManifests.has(key)) return bundledManifests.get(key);
    const bytes = await readBundled(src, "manifest.json", opts);
    if (!bytes) return null;
    try {
      const json = JSON.parse(U.text(bytes));
      if (!(opts && opts.read) && !src.read) bundledManifests.set(key, json);
      return json;
    } catch { return null; }
  }
  /** Peer miss: bytes from a host bundle, checked against the manifest sha256, then signed here. */
  async function bundledFill(k, path, opts) {
    const o = opts || {};
    const segs = Array.isArray(path) ? path.map(String).filter(Boolean) : String(path || "").split(/[\n/]/).filter(Boolean);
    const listed = (o.sources || bundledSources()).filter((s) => {
      const pre = s.prefix || [];
      return segs.length > pre.length && pre.every((x, i) => segs[i] === x);
    });
    const sources = o.manifest ? listed.slice(0, 1) : listed;
    if (!o.manifest) for (const s of listed) { const twin = fullTwin(s); if (twin) sources.push(twin); }
    if (!sources.length || !k || !k.db) return { ok: false, reason: "prefix" };
    let signed = 0, skipped = 0, mismatch = 0, missing = 0, checked = 0, saw = false;
    for (const src of sources) {
      const rel = segs.slice((src.prefix || []).length).join("/");
      const man = await loadBundledManifest(src, o);
      if (!man || !man.files) continue;
      const list = o.subtree
        ? Object.keys(man.files).filter((r) => r === rel || r.startsWith(rel + "/"))
        : (man.files[rel] ? [rel] : []);
      if (!list.length) continue;
      saw = true;
      checked = list.length;
      for (const r of list) {
        const ent = man.files[r] || {};
        const node = [...(src.prefix || []), ...r.split("/").filter(Boolean)];
        const verdict = await k.db.verdict(node).catch(() => null);
        if (verdict && verdict.hash && await k.blobs.has(verdict.hash)) { skipped++; continue; }
        const bytes = await readBundled(src, ent.file || r, o);
        if (!bytes) { missing++; continue; }
        const hash = U.hex(await U.sha256(bytes));
        if (!ent.sha256 || hash !== ent.sha256) { mismatch++; continue; }
        const claim = await k.db.write(node, bytes, ent.meta || { kind: "data", mime: "application/json" });
        if (claim && claim.hash === hash) signed++;
        else mismatch++;
      }
      break;
    }
    if (!saw) return { ok: false, reason: "manifest", signed, skipped, mismatch, missing, checked };
    return { ok: mismatch === 0 && missing === 0 && (signed > 0 || skipped > 0), signed, skipped, mismatch, missing, checked };
  }
  async function seedBundledCatalog(db, opts) {
    const o = opts || {};
    const wantPre = Array.isArray(o.prefix) && o.prefix.length ? o.prefix.join("/") : "";
    const sources = (o.sources || bundledSources()).filter((src) => {
      if (o.boot && src && src.lazy) return false;
      if (wantPre && (src.prefix || []).join("/") !== wantPre) return false;
      return true;
    });
    const seedOpts = o.claimTs != null ? { claimTs: o.claimTs } : null;
    const useMemo = !o.read && !o.manifest && !o.sources && db;
    let doneSet = useMemo ? seededCatalogs.get(db) : null;
    if (useMemo && !doneSet) { doneSet = new Set(); seededCatalogs.set(db, doneSet); }
    let n = 0, skipped = 0;
    const apps = [];
    for (const src of sources) {
      const sk = (src.prefix || []).join("/") + "\n" + (src.dir || "");
      if (doneSet && doneSet.has(sk)) continue;
      const man = await loadBundledManifest(src, o);
      if (doneSet) doneSet.add(sk);
      if (!man || !man.files) continue;
      for (const [rel, ent] of Object.entries(man.files)) {
        if (!ent || !ent.seed) continue;
        const node = [...(src.prefix || []), ...rel.split("/").filter(Boolean)];
        if (ent.install && ent.meta && ent.meta.kind === "app") {
          apps.push({ name: String(ent.meta.name || node[node.length - 1] || "app"), path: node, shelf: ent.meta.shelf });
        }
        const verdict = await db.verdict(node).catch(() => null);
        if (verdict && verdict.hash && (!ent.sha256 || verdict.hash === ent.sha256)) { skipped++; continue; }
        const bytes = await readBundled(src, ent.file || rel, o);
        if (!bytes) continue;
        const hash = U.hex(await U.sha256(bytes));
        if (ent.sha256 && hash !== ent.sha256) continue;
        await db.write(node, bytes, ent.meta || null, seedOpts);
        n++;
      }
    }
    if (apps.length) window.LT._bundledApps = apps;
    return { n, skipped, apps };
  }

  class Port {
    constructor(kernel) {
      this.k = kernel;
      this.running = false;
      this.log = [];
      this.maxLog = 500;
      this.stats = {
        rounds: 0, claimsIn: 0, claimsOut: 0, blobsIn: 0, blobsOut: 0, rejected: 0, banned: 0, refused: 0,
        liveOut: 0, liveIn: 0, liveSkipped: 0, liveDropped: 0, relayed: 0,
      };
      this._sessions = new Map();
      this._peerPolicy = new Map();
      this._jobs = new Map();
      this._jobsByPeer = new Map();
      this._sticky = new Set();
      this._blacklist = new Map();
      this._busy = new Set();
      this._lastPull = new Map();
      this._lastServe = new Map();
      this._sendActive = 0;
      this._sendQ = [];
      this._probeAt = new Map();
      this._tagged = new Set();
      // need: pathPrefix → { path, subtree, ts }; hash → need meta
      this._needs = new Map();       // pathKey → { path, subtree }
      this._needHashes = new Map();  // hash → { path, subtree }
      this._needPathRefs = new Map(); // pathKey → count of hashes in _needHashes for this path (O(1) stale check)
      this._demand = new Map();      // hash → when a read asked for it (class 1 until it lands)
      this._capacity = null;         // navigator.storage estimate {free, quota, usage, at}
      this._hashPeers = new Map();   // hash → Set(peerPub) who offered claims
      this._hashSids = new Map();    // hash → Set(sid) for multi-device own-identity holders
      this._hashPaths = new Map();   // hash → content path
      this._hashScope = new Map();   // hash → supplier roster tag at accept (relay fence)
      this._publicHashes = new Set(); // verified public hashes (e.g. public GitHub repo files) eligible for sharePublic serving
      this._directWants = new Map();  // hash -> Set({ peers, onDone }) for one-shot wantHash requests
      this._needsLoaded = false;
      this._capsCache = new Map(); // pub → normCaps + { ts, src }
      this._holderScore = new Map(); // pub → { ok, fail, bytes, last }
      this._stripePlan = new Map();  // hash → sticky stripe
      this._holderWantAt = new Map();
      this._carryChosen = new Map(); // hash → planner-selected carrier kind (snapshot)
      this._carryFrom = new Map(); // hash → { kind, ref } where the bytes actually arrived
      this._carryRetired = new Map(); // hash → Set(entry id) for single-use carriers
      this._rawAt = new Map(); // peer\0jobPath → last raw pass, for rows whose raw clock is slower
      this._urlFetchActive = 0;
      this._sealedPending = new Map(); // plaintextHash → { cipher, iv, contentHash }
      this._discoverAt = new Map(); // pub → last EUSS discover attempt
      this._capsWatchOff = null;
      this._sentPolicySig = new Map(); // pub → hash of the terms they already hold
      this._frameQ = new Map(); // pub → tail of that peer's in-order handling chain
      this._haltEp = new Map(); // pub → halts received; a want serves only while its epoch holds
      this._lowAbort = new Set(); // stop() of each class-2 carrier race, called when 0/1 work arrives
      this._clsEpoch = 0;
      this._instSrc = null;
      this._instSys = [];
      this._instClosure = [];
      this._instRootKeys = new Set();
      this._planBusy = null;
      this._rootCursor = new Map(); // sessKey\0root -> { epoch, seq, count, xor }
      this._selfDue = new Map();    // sid -> nextDue ms (per own-device catch-up schedule)
      this._selfMissBackoff = new Map(); // sid -> backoff ms while _needHashes non-empty
      this._selfStanceCache = null;
      this._bw = {
        downCap: 0, upCap: 0,
        downTokens: 0, upTokens: 0,
        downAt: U.now(), upAt: U.now(),
        downWin: [], upWin: [],
        downTotal: 0, upTotal: 0,
        peerOff: false,
      };
      this._syncProg = { active: false, phase: "idle", done: 0, total: 0, pct: 100, usable: true, peer: "" };
      this.sched = new Sched({
        has: (h) => this._needHashes.has(h),
        classOf: (h, path) => this._schedClass(h, path),
        rank: (h) => this._wantRank(h),
        laneOf: (h) => Sched.laneOf(this._needPath(h)),
        epoch: () => { const a = this._schedEpoch(), b = this.pace ? this.pace.turn : 0, e = this._epAt; return e && e.a === a && e.b === b ? e : (this._epAt = { a, b }); },
        quota: () => this._pfQuota(),
        persist: (h, rec) => {
          const op = rec ? this.k.local.set(["pf", h], rec) : this.k.local.del(["pf", h]);
          Promise.resolve(op).catch(() => null);
        },
        now: () => U.now(),
      });
      if (kernel.blobs) kernel.blobs.onRead = (h) => this.sched.touch(h);
      kernel.frames.on("port", (peer, h, payload) => this._onFrame(peer, h, payload));
      this._lowBattery = false;
      this._upWindow = null;
      const nav = typeof navigator !== "undefined" ? navigator : null;
      if (nav && typeof nav.getBattery === "function") {
        nav.getBattery().then((b) => {
          const mark = () => { this._lowBattery = !!(b && b.level <= 0.2 && !b.charging); };
          mark();
          b.addEventListener("levelchange", mark);
          b.addEventListener("chargingchange", mark);
        }).catch(() => {});
      }
      // Entry: any local path-law / roster edit. Must stay wired — see _pushTerms standing notes.
      kernel.trust.onStance(() => this._pushTerms());
      if (kernel.on) {
        kernel.on("peer", (peer) => {
          if (!peer || !peer.authed) return;
          if (this.live) this.live.onPeerReady(peer);
          if (!this._isSelf(peer.pub) || !this._selfMeshOn()) return;
          this._onSelfPeer(peer).catch(() => {});
        });
      }
      this._nudgeAt = new Map();
      this.pace = (window.LT && LT.Pace) ? new LT.Pace(this) : null;
      this.live = (window.LT && LT.Live) ? new LT.Live(this) : null;
      if (kernel.p2p) {
        const prevUpgrade = kernel.p2p.onUpgrade;
        kernel.p2p.onUpgrade = (peer) => {
          if (typeof prevUpgrade === "function") prevUpgrade(peer);
          if (this.live) this.live.onPeerReady(peer);
        };
      }
    }

    _sessKey(peerOrPub, sid) {
      if (peerOrPub && typeof peerOrPub === "object") {
        const pub = peerOrPub.pub || "";
        const s = sid != null ? sid : peerOrPub.sid;
        return this._isSelf(pub) && s ? (pub + "#" + s) : pub;
      }
      const pub = String(peerOrPub || "");
      return this._isSelf(pub) && sid ? (pub + "#" + sid) : pub;
    }
    _isSmallFactPath(path) {
      return SMALL_FACT_RE.test(String(path || ""));
    }
    _findPeer(pub, sid) {
      if (sid && this.k.p2p && this.k.p2p.peers) {
        const exact = this.k.p2p.peers.get(sid);
        if (exact && exact.authed && (!pub || exact.pub === pub)) return exact;
      }
      if (sid && this.k.p2p && typeof this.k.p2p.peersFor === "function") {
        const hit = this.k.p2p.peersFor(pub).find((p) => p.sid === sid);
        if (hit) return hit;
      }
      return this.k.p2p && this.k.p2p.byPub ? this.k.p2p.byPub.get(pub) : null;
    }
    _selfAuthedPeers() {
      const me = this.k.id.pubHex;
      if (this.k.p2p && typeof this.k.p2p.peersFor === "function") return this.k.p2p.peersFor(me);
      const p = this.k.p2p && this.k.p2p.byPub ? this.k.p2p.byPub.get(me) : null;
      return p && p.authed ? [p] : [];
    }
    async _onSelfPeer(peer) {
      const me = this.k.id.pubHex;
      if (![...this._jobs.values()].some((j) => j.peer === me)) {
        const st = await this._myStance(me);
        await this._installJobs(me, st.policy, this._peerPolicy.get(me) || st.policy);
      }
      if (peer && peer.sid) this._selfDue.set(peer.sid, 0);
      if (this.running && peer && peer.sid) {
        const sk = this._sessKey(peer);
        const go = () => {
          if (!this.running || !peer.authed) return;
          if (!this._busy.has(sk) && !this._sessions.has(sk)) {
            this._runVisit({ pub: me, sid: peer.sid }, null, 0).catch(() => {});
          }
        };
        // Avoid simultaneous-open glare when both own devices connect at the same instant.
        const myKey = String(this.k._deviceId || (this.k.p2p && this.k.p2p.sid) || "");
        const peerTag = String(peer.sid || "");
        if (myKey && peerTag && myKey > peerTag) {
          const t = setTimeout(go, 120);
          if (t && typeof t.unref === "function") t.unref();
        } else {
          go();
        }
      }
    }
    syncProgress() {
      return Object.assign({}, this._syncProg);
    }
    _emitProgress(patch) {
      this._syncProg = Object.assign({}, this._syncProg, patch);
      if (this.k && this.k.emit) this.k.emit("sync.progress", this.syncProgress());
    }

    /** Cached pubs offering relay (from last policy/visit). */
    stationPeers() {
      const out = new Set();
      for (const [pub] of this._capsCache) if (this._relayOffer(pub)) out.add(pub);
      for (const [pub] of this._peerPolicy) if (this._relayOffer(pub)) out.add(pub);
      return [...out];
    }

    _capsOf(pub) {
      return this._capsCache.get(pub) || ((this._peerPolicy.get(pub) || {}).pipe || {}).caps || null;
    }
    /** Relay / Signal / Push. Old caps with relay.offer still count as Relay. */
    _roles(pub) {
      const c = this._capsOf(pub) || {};
      const relay = c.relay === true || !!(c.relay && c.relay.offer);
      const signal = Array.isArray(c.signal) ? c.signal.slice() : [];
      const push = c.push && c.push.topic ? { topic: String(c.push.topic) } : null;
      return { relay, signal, push };
    }
    _relayOffer(pub) {
      return this._roles(pub).relay;
    }

    /** UI-facing { offer, region } derived from caps — keeps blue dots working. */
    _capsDot(pub) {
      const c = this._capsCache.get(pub);
      if (c) return { offer: !!(c.relay && c.relay.offer), region: c.region || "" };
      const pc = (this._peerPolicy.get(pub) || {}).pipe?.caps;
      return pc ? { offer: !!(pc.relay && pc.relay.offer), region: pc.region || "" } : null;
    }

    /**
     * Observed reach wins over declared wire natClass — ICE tells the truth when live;
     * wire natClass is the fallback for self or offline peers (merge point for planner soft score).
     */
    _peerNatClass(pub) {
      const peer = this.k.p2p.byPub.get(pub);
      if (peer && peer.reach) {
        if (peer.reach === "public" || peer.reach === "native") return "nat1";
        if (peer.reach === "bridge") return "relay";
        if (peer.reach === "nat") return "nat2";
      }
      const reach = this.k.p2p.reachOf(pub);
      if (reach === "public" || reach === "native") return "nat1";
      if (reach === "bridge") return "relay";
      if (reach === "nat") return "nat2";
      if (pub === this.k.id.pubHex) {
        const nc = String(this.k.config.natClass || "unknown");
        return (window.LT.NAT_CLASSES || []).includes(nc) ? nc : "unknown";
      }
      return "unknown";
    }

    /**
     * Contact roster dots:
     *   green  = public peer
     *   blue   = public peer offering Relay (path-reachable holder)
     *   yellow = live but restricted (NAT / 4G / TURN / EUSS bridge / signal-only)
     *   gray   = offline / no reaction
     */
    dotOf(pub) {
      const reach = this.k.p2p.reachOf(pub);
      const station = this._relayOffer(pub);
      if (reach === "offline") return { color: "gray", reach, station };
      const direct = reach === "public" || reach === "native";
      if (direct && station) return { color: "blue", reach, station };
      if (direct) return { color: "green", reach, station };
      return { color: "yellow", reach, station };
    }
    dots(pubs) {
      const list = Array.isArray(pubs) ? pubs : [];
      const out = {};
      for (const pub of list) if (pub) out[pub] = this.dotOf(pub);
      return out;
    }

    /**
     * Channel / holder status for UI. Direct P2P first; station = mutual-trust need holders.
     * path: contact/<tid>/<pub>/config/caps relay.offer.
     */
    snapshot() {
      const now = U.now();
      const presence = this.k.p2p.listPresence();
      const authed = [...this.k.p2p.byPub.values()].filter((p) => p.authed);
      const busy = [...this._busy];
      const sessions = [...this._sessions.entries()].map(([pub, s]) => ({
        pub, initiator: !!s.initiator, pulling: !!(s.pulling && s.pulling.length),
      }));
        const jobs = [...this._jobs.values()].map((j) => ({
        peer: j.peer,
        path: j.path,
        freq: j.freq,
        myFreq: j.myFreq | 0,
        canReq: !!j.canReq,
        canSup: !!j.canSup,
        autoBlob: !!j.autoBlob,
        known: !!j.known,
        trust: !!j.trust,
        myMode: j.myMode || "",
        theirMode: j.theirMode || "",
        myTag: j.myTag || "",
        xfer: j.xfer || (j.autoBlob ? "D" : "L"),
        dueIn: Math.max(0, j.nextDue - now),
        station: this._relayOffer(j.peer),
      }));
      const needs = [...this._needs.values()].map((e) => ({
        path: e.path, subtree: !!e.subtree, hashes: [...this._needHashes.entries()]
          .filter(([, m]) => m.path === e.path || (e.subtree && (m.path || "").startsWith(e.path)))
          .map(([h]) => h),
      }));
      const needHashes = [...this._needHashes.keys()].map((h) => {
        const holders = [...(this._hashPeers.get(h) || [])];
        const stations = holders.filter((p) => this._relayOffer(p));
        let route = "seek";
        const chosen = this._carryChosen.get(h);
        if (chosen) route = chosen;
        else if (holders.some((p) => this.k.p2p.byPub.get(p)?.authed)) route = "rtc";
        else if (stations.length) route = "station";
        else if (holders.length) route = "tagged";
        return { hash: h, holders, stations, route, carryKindUsed: chosen || null };
      });
      const channels = presence.map((p) => {
        const peer = this.k.p2p.byPub.get(p.pub);
        const st = this._capsDot(p.pub);
        const jobN = jobs.filter((j) => j.peer === p.pub).length;
        let mode = "presence";
        if (peer && peer.authed) mode = "direct";
        else if (st && st.offer) mode = "station-offer";
        return {
          sid: p.sid, pub: p.pub, traceid: p.traceid,
          mode, authed: !!(peer && peer.authed), busy: this._busy.has(p.pub),
          jobs: jobN, station: st, roles: this._roles(p.pub),
          // greet may have installed stance; a live meeting is a separate port.policy round
          known: !!this._peerPolicy.get(p.pub),
          meeting: this._sessions.has(p.pub),
        };
      });
      // also include tagged offline relay offers
      for (const [pub, c] of this._capsCache) {
        if (!c.relay || !c.relay.offer || channels.some((ch) => ch.pub === pub)) continue;
        channels.push({
          sid: null, pub, traceid: "", mode: "station-cached",
          authed: false, busy: false, jobs: jobs.filter((j) => j.peer === pub).length, station: this._capsDot(pub),
          roles: this._roles(pub),
          known: !!this._peerPolicy.get(pub), meeting: false,
        });
      }
      return {
        running: this.running,
        visitWorkers: this.k.config.portThreads || 2,
        sendSlots: this._sendLimit(),
        sendActive: this._sendActive,
        sendQueued: this._sendQ.length,
        signalUrl: this.k.config.signalUrl || "",
        signals: (this.k.p2p && this.k.p2p.signal && this.k.p2p.signal.urls) || this.k.config.signals || [],
        signalActive: (this.k.p2p && this.k.p2p.signal && this.k.p2p.signal.url) || "",
        iceServers: (this.k.p2p.opts && this.k.p2p.opts.iceServers) || this.k.config.iceServers || [],
        euss: !!(this.k.p2p.signal && this.k.p2p.signal.euss),
        loggedIn: this.k.p2p._loggedIn !== false,
        bridge: this.k.p2p._bridge || null,
        bridgeQueued: this.k.p2p.bridgeBacklog ? this.k.p2p.bridgeBacklog() : 0,
        signalPaused: !!(this.k.p2p.signal && this.k.p2p.signal.paused),
        stats: Object.assign({}, this.stats),
        presence: presence.length,
        authed: authed.length,
        busy, sessions, jobs, needs, needHashes, channels,
        // greet.hi seeds stance; port.policy is the covenant that opens dwell jobs
        policies: this._peerPolicy.size,
        stationPeers: this.stationPeers(),
        stationStreamMs: this._streamGap(),
        needParallel: this._needParallel(),
        sched: this.schedStatus(),
        greet: this.k.greet ? this.k.greet.report() : null,
        holders: {
          scores: [...this._holderScore.entries()].map(([pub, s]) => ({
            pub, ok: s.ok, fail: s.fail, bytes: s.bytes, last: s.last || 0,
          })),
          plans: [...this._stripePlan.entries()].slice(0, 24).map(([hash, pl]) => ({
            hash,
            peers: [...(pl.at || new Map()).entries()].map(([p, n]) => ({ pub: p, n })),
          })),
        },
        logTail: this.log.slice(-40),
      };
    }

    /** Yield between want bursts — data plane is DC fill; keep this near 0 for realtime. */
    _streamGap() {
      const v = this.k.config.stationStreamMs;
      if (v === false || v === 0) return 0;
      // light/mobile may set 16–50; desktop realtime default 0
      return Math.max(0, v == null ? 0 : (+v || 0));
    }
    /** Stripe width across holders — independent of visit workers (iOS: 1 visit, N lanes). */
    _needParallel() {
      const raw = this.k.config.needParallel;
      const n = raw == null ? 3 : Math.floor(+raw || 3);
      return Math.max(1, Math.min(8, n));
    }
    /** Max job freq for peer — STREAM / sticky only. Do NOT use for miss backoff. */
    _peerFreqMs(peerPub) {
      let freq = 0;
      for (const j of this._jobs.values()) {
        if (j.peer !== peerPub) continue;
        if ((j.freq | 0) > freq) freq = j.freq | 0;
      }
      return freq > 0 ? freq * 1000 : 0;
    }
    /**
     * DO NOT REGRESS: miss wait = min positive freq, clamp [2s, 30s].
     * Using max (or raw _peerFreqMs) once froze all paths for contact's monthly clock.
     */
    _missBackoffMs(peerPub) {
      let minFreq = 0;
      for (const j of this._jobs.values()) {
        if (j.peer !== peerPub) continue;
        const f = j.freq | 0;
        if (f <= 0) continue;
        if (!minFreq || f < minFreq) minFreq = f;
      }
      const ms = minFreq > 0 ? minFreq * 1000 : 2000;
      return Math.min(30000, Math.max(2000, ms));
    }
    /**
     * DO NOT REGRESS: known jobs + empty _peerPolicy ⇒ must full-exchange on visit.
     * Otherwise consensus freq stays on a ghost theirLaw (e.g. 86400 after peer set 8).
     */
    _peerNeedsPolicy(pub) {
      if (this._peerPolicy.get(pub)) return false;
      return [...this._jobs.values()].some((j) => j.peer === pub && j.known);
    }
    _isStream(s, peerPub) {
      const dwell = (s && s.dwell) || this._dwell();
      const freqMs = this._peerFreqMs(peerPub);
      return freqMs > 0 && dwell > freqMs;
    }

    _pathCoversNeed(path) {
      if (!path) return false;
      if (this._pathNeeded(path)) return true;
      for (const e of this._needs.values()) {
        if (path === e.path || path.startsWith(e.path + "\n") || e.path.startsWith(path + "\n")) return true;
      }
      for (const [h, m] of this._needHashes) {
        const p = m.path || this._hashPaths.get(h) || "";
        if (p && (path === p || path.startsWith(p + "\n") || p.startsWith(path + "\n"))) return true;
      }
      return false;
    }

    /** Holds something the scheduler would ask of it now — gated prefetch does not count. */
    _peerHoldsNeed(pub, sid) {
      const sk = this._sessKey(pub, sid);
      return this.sched.any(this._needHashes.keys(), {
        peer: sk, accept: (h) => !!(this._hashPeers.get(h) && this._hashPeers.get(h).has(pub)),
      });
    }

    _holderTouch(pub, ev) {
      if (!pub) return;
      let s = this._holderScore.get(pub);
      if (!s) { s = { ok: 0, fail: 0, bytes: 0, last: 0 }; this._holderScore.set(pub, s); }
      s.last = U.now();
      if (ev.fail) s.fail++;
      if (ev.ok) s.ok++;
      if (ev.bytes) s.bytes += ev.bytes;
    }

    _holderRank(holders) {
      return holders.slice().sort((a, b) => {
        const tier = (p) => {
          let t = this._isSelf(p) ? 8 : 0; // my own device has it: never fetched twice from afar
          if (this.pace) t += this.pace.weight(p) * 3;
          if (this.k.p2p.byPub.get(p)?.authed) t += 4;
          if (this._relayOffer(p)) t += 2;
          if (this._sticky.has(p) || this._sidOf(p)) t += 1;
          const nc = this._peerNatClass(p);
          if (nc === "nat1") t += 1;
          else if (nc === "nat2") t += 0;
          const uplink = p === this.k.id.pubHex ? (this.k.config.uplinkKbpsEst | 0) : 0;
          if (uplink > 0) t += Math.min(2, Math.floor(uplink / 10000));
          return t;
        };
        const ta = tier(a), tb = tier(b);
        if (ta !== tb) return tb - ta;
        const sa = this._holderScore.get(a) || { ok: 0, fail: 0 };
        const sb = this._holderScore.get(b) || { ok: 0, fail: 0 };
        return ((sb.ok + 1) / (sb.fail + 1)) - ((sa.ok + 1) / (sa.fail + 1));
      });
    }

    /**
     * Peer dial/auth failed. Backoff via _missBackoffMs only — never _peerFreqMs.
     * Demotes holder score; does not ban (strikes are separate).
     */
    _holderMiss(pub) {
      this._holderTouch(pub, { fail: true });
      const wait = this._missBackoffMs(pub);
      if (!this._needFanAt) this._needFanAt = new Map();
      this._needFanAt.set(pub, U.now());
      for (const j of this._jobs.values()) {
        if (j.peer === pub) j.nextDue = Math.max(j.nextDue, U.now() + wait);
      }
    }

    async _readCaps(pub) {
      if (pub === this.k.id.pubHex) {
        const caps = LT.normCaps(this.k.config.caps);
        if (this._sharePublic()) {
          if (!caps.roles.includes("serve")) caps.roles = caps.roles.concat("serve");
          caps.relay = Object.assign({}, caps.relay, { offer: true });
        }
        const entry = Object.assign({}, caps, { ts: U.now(), src: "self" });
        this._capsCache.set(pub, entry);
        return entry;
      }
      try {
        const info = await this.k.trust.peerInfo(pub);
        const tryPaths = [
          ["contact", info.traceid || pub.slice(0, 10), pub, "config", "caps"],
        ];
        for (const segs of tryPaths) {
          const j = await this.k.db.resolveJSON(segs).catch(() => null);
          if (j && typeof j === "object") {
            this._capsCache.set(pub, Object.assign({}, LT.normCaps(j), { ts: j.ts || 0, src: "signed" }));
            return this._capsCache.get(pub);
          }
        }
      } catch {}
      return this._capsCache.get(pub) || null;
    }

    _log(msg) {
      this.log.push({ ts: U.now(), msg });
      if (this.log.length > this.maxLog) this.log.splice(0, this.log.length - this.maxLog);
    }
    _jobKey(pub, jobId) { return pub + "\0" + jobId; }
    _pathKey(pub, path) { return pub + "\0" + path; }
    _grace() { return this.k.config.freqGraceMs || 5000; }
    _sendLimit() {
      const v = this.k.config.portSendThreads;
      if (v === "auto" || v == null) return this.k.config.portThreads || 2;
      return Math.max(0, +v || 0);
    }
    _peerKnown(pub) {
      const p = this._peerPolicy.get(pub);
      return !!(p && p._known);
    }
    _dwell() { return this.k.config.dwellMs || 12000; }
    /** Terms I advertise. One builder so every policy I emit says the same thing. */
    _pipe() { return LT.pipeStance(this.k.config); }
    /**
     * Their terms, taken conservatively: a peer may make a meeting shorter, never longer.
     * Their section is unsigned advice, so it can only ever make me gentler — it never
     * relaxes anything I enforce locally.
     */
    _peerDwell(pub) {
      const p = this._peerPolicy.get(pub);
      const theirs = (p && p.pipe && p.pipe.dwellMs) | 0;
      return theirs > 0 ? Math.min(this._dwell(), theirs) : this._dwell();
    }

    // ---- Need API (realtime data demand; independent of L/D auto) ------------------------
    async _ensureNeeds() {
      if (this._needsLoaded) return;
      this._needsLoaded = true;
      const local = this.k.local;
      for (const e of await local.needPaths().catch(() => [])) {
        if (!e || !e.path) continue;
        this._needs.set(e.path, { path: e.path, subtree: !!e.subtree, ts: e.ts || U.now() });
      }
      for (const e of await local.needHashes().catch(() => [])) {
        if (!e || !e.hash) continue;
        const p = e.path || "";
        this._needHashes.set(e.hash, { path: p, subtree: !!e.subtree });
        if (p) {
          this._hashPaths.set(e.hash, p);
          this._needPathRefs.set(p, (this._needPathRefs.get(p) || 0) + 1);
        }
      }
      const pf = [];
      for (const key of await local.keys(["pf"]).catch(() => [])) {
        const h = key.split("\n").pop();
        const rec = await local.get(["pf", h]).catch(() => null);
        if (rec && await this.k.blobs.has(h)) pf.push([h, rec]);
        else local.del(["pf", h]).catch(() => null);
      }
      for (const [h, rec] of pf.sort((a, b) => (+a[1].at || 0) - (+b[1].at || 0))) this.sched.pfLoad(h, rec);
      this._clsEpoch++;
    }
    _dropNeedHash(hash) {
      if (!hash) return;
      const was = this._needHashes.get(hash);
      if (was && was.path) {
        const n = (this._needPathRefs.get(was.path) || 0) - 1;
        if (n > 0) this._needPathRefs.set(was.path, n);
        else this._needPathRefs.delete(was.path);
      }
      this._needHashes.delete(hash);
      this.sched.drop(hash);
      this.k.local.dropNeedHash(hash).catch(() => null);
      if (this._needHashes.size === 0 && this._selfMissBackoff && this._selfMissBackoff.size) {
        const nextAt = U.now() + SELF_FREQ * 1000;
        for (const sid of this._selfMissBackoff.keys()) this._selfDue.set(sid, nextAt);
        this._selfMissBackoff.clear();
      }
    }

    // ---- scheduling: class, quota, preemption -------------------------------------------
    _needPath(hash) { return (this._needHashes.get(hash) || {}).path || this._hashPaths.get(hash) || ""; }
    /**
     * Installed means a closure, never a subtree (core/node.js): the body, its .icon, and what the
     * running version's signed meta.need lists. Everything else under an installed node is its own
     * unit — demanded when read, or prefetch inside the device budget.
     */
    _schedEpoch() {
      const inst = this.k.config && this.k.config.install;
      if (inst !== this._instSrc) {
        this._instSrc = inst;
        const sys = [(LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"]];
        const roots = (Array.isArray(inst) ? inst.map((e) => e && e.path) : [])
          .concat([(LT.DEFAULTS && LT.DEFAULTS.shellPath) || ["hub", "engine", "shell"]])
          .filter((p) => Array.isArray(p) && p.length);
        this._instSys = sys.map((p) => ({ path: p, tree: true }));
        this._instClosure = this._instSys.concat(roots.flatMap((p) => [{ path: p, tree: false }]));
        this._instRootKeys = new Set(roots.map((p) => p.join("\n")));
        this._clsEpoch++;
        this._refreshInstClosure(roots).catch(() => null);
      }
      return this._clsEpoch;
    }
    async _refreshInstClosure(roots) {
      const N = LT.Node;
      if (!N) return;
      const out = this._instSys.slice();
      for (const p of roots) {
        const meta = await this.k.db.meta(p).catch(() => null);
        out.push(...N.closureOf(p, meta));
      }
      this._instClosure = out;
      this._clsEpoch++;
    }
    /** A new version of an installed node may declare a different closure. */
    _noteInstalledClaim(path) {
      if (!this._instRootKeys || !this._instRootKeys.has(path)) return;
      clearTimeout(this._instT);
      this._instT = setTimeout(() => {
        this._refreshInstClosure([...this._instRootKeys].map((k) => k.split("\n"))).catch(() => null);
      }, 1000);
    }
    /** 0 = not hub (dynamic), 1 = hub meta (titles), read, asked for, or in an installed closure, 2 = hub prefetch. */
    _schedClass(hash, path) {
      const p = path || this._needPath(hash);
      if (p !== "hub" && !p.startsWith("hub\n")) return 0;
      this._schedEpoch();
      const nh = this._needHashes.get(hash);
      if ((nh && nh.meta) || this._demand.has(hash) || this._pathNeeded(p) || COSIGN_LEAF_RE.test(p)) return 1;
      if (LT.Node ? LT.Node.closureCovers(this._instClosure, p) : false) return 1;
      return 2;
    }
    /** Someone read a /hub body that is not here: fetch that one body, ahead of prefetch. */
    demand(hash, segs) {
      if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return false;
      const at = this._demand.get(hash);
      if (at && U.now() - at < DEMAND_RETRY_MS) return false;
      const path = Array.isArray(segs) ? segs.join("\n") : String(segs || "");
      this._demand.set(hash, U.now());
      (async () => {
        await this._ensureNeeds();
        if (await this.k.blobs.has(hash)) { this._demand.delete(hash); return; }
        this._registerNeedHash(hash, path);
        this._clsEpoch++;
        this._kickNeedHolders();
        await this._planNeed();
      })().catch(() => null);
      return true;
    }
    /**
     * Prefetch budget is what this device can really spare, not what kind of device it claims to
     * be: the preset's ceiling, cut to a share of free storage, and nothing on a metered link or a
     * low battery. A phone and a station run the same law; their circumstances set the number.
     */
    _pfQuota() {
      const mb = this.k.config.prefetchMb;
      const ceiling = (mb == null ? 1024 : Math.max(0, +mb || 0)) * 1048576;
      if (this._meteredDown()) return 0;
      const free = this._capacity && this._capacity.free;
      return free > 0 ? Math.min(ceiling, Math.floor(free * PF_FREE_SHARE)) : ceiling;
    }
    _meteredDown() {
      if (String(((this._carryCfg().route) || {}).prefer || "auto") === "peer") return false;
      if (this._lowBattery) return true;
      const c = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
      if (!c) return false;
      return String(c.type || "").toLowerCase() === "cellular" || !!c.saveData;
    }
    async _measureCapacity() {
      const st = typeof navigator !== "undefined" && navigator.storage;
      if (!st || typeof st.estimate !== "function") return;
      const e = await st.estimate().catch(() => null);
      if (!e || !(e.quota > 0)) return;
      this._capacity = { free: Math.max(0, e.quota - (e.usage || 0)), quota: e.quota, usage: e.usage || 0, at: U.now() };
    }
    capacity() {
      return Object.assign({ metered: this._meteredDown(), prefetchQuota: this._pfQuota(), prefetchBytes: this.sched.pfBytes }, this._capacity || {});
    }
    async _pfKeep() {
      const q = this._pfQuota();
      const out = this.sched.pfBytes > q ? this.sched.evict(q)
        : this.sched.pfBytes >= q ? this.sched.evict(q * 0.9, U.now() - PF_STALE_MS) : [];
      for (const h of out) await this.k.blobs.del(h).catch(() => null);
      if (out.length) this._log(`prefetch evicted ${out.length}`);
    }
    _landed(hash, size) {
      this._demand.delete(hash);
      if (this.sched.done(hash, size, this._needPath(hash)) === 2) this._pfKeep().catch(() => null);
    }
    _storeErr(e, hash) {
      const full = fullErr(e);
      this.sched.fail(hash, full ? "full" : "store");
      if (full) return this._onFull();
      this._log(`store err ${String(hash).slice(0, 10)}…: ${e && e.message}`);
    }
    /** Device full: prefetch stops and gives back room; 0/1 keep going, each item on its own backoff. */
    async _onFull() {
      const first = !this.sched.isFull() || U.now() - this.sched.fullAt > 5000;
      this.sched.full();
      if (!first) return;
      this._log("store full: prefetch paused, evicting");
      this._preempt(1);
      for (const h of this.sched.evict(this.sched.pfBytes / 2)) await this.k.blobs.del(h).catch(() => null);
      for (const it of this.sched.items.values()) {
        if (it.cls === 2 && it.got) { it.got = 0; await this.k.blobs.clearPartial(it.hash).catch(() => null); }
      }
    }
    /** Work of class `cls` arrived: rounds carrying anything lower stop at the next chunk. */
    _preempt(cls) {
      for (const s of this._sessions.values()) {
        if (s.done || !s.wanting || s.halted || !(s.wantCls > cls)) continue;
        s.halted = true;
        this.sched.stats.preempted++;
        try { s.peer.send({ t: "port.halt" }); } catch {}
      }
      if (cls < 2) {
        for (const stop of this._lowAbort) stop();
        this._lowAbort.clear();
      }
    }
    /** Set device-local transfer caps (bytes/sec, 0 = unlimited) and peer-want toggle. Does not touch control, facts, or media. */
    setLimits(o = {}) {
      if (o.downCapBps != null) {
        const v = Math.max(0, Math.floor(Number(o.downCapBps) || 0));
        this._bwRefill("down", U.now()); this._bw.downCap = v; // what was already taken over the limit stays owed
        this._bw.downTokens = v ? Math.min(0, this._bw.downTokens || 0) : 0;
        this._bw.downAt = U.now();
      }
      if (o.upCapBps != null) {
        const v = Math.max(0, Math.floor(Number(o.upCapBps) || 0));
        this._bwRefill("up", U.now()); this._bw.upCap = v;
        this._bw.upTokens = v ? Math.min(0, this._bw.upTokens || 0) : 0;
        this._bw.upAt = U.now();
      }
      if (o.peerOff != null) this._bw.peerOff = !!o.peerOff;
      return this.transferStats();
    }
    _bwCap(dir) {
      const explicit = dir === "up" ? this._bw.upCap : this._bw.downCap;
      if (explicit > 0) return explicit;
      const c = this._carryCfg();
      const cfgVal = dir === "up" ? Number(c.upCapBps) : Number(c.downCapBps);
      return Number.isFinite(cfgVal) && cfgVal > 0 ? Math.floor(cfgVal) : 0;
    }
    _bwPeerOff() {
      return !!(this._bw.peerOff || this._carryCfg().peerOff);
    }
    _bwRefill(dir, now, maxBurst) {
      const cap = this._bwCap(dir);
      if (cap <= 0) return Infinity;
      const kTok = dir + "Tokens", kAt = dir + "At";
      const dt = Math.max(0, now - (this._bw[kAt] || now));
      this._bw[kAt] = now;
      const burst = maxBurst != null ? maxBurst : CHUNK;
      this._bw[kTok] = Math.min(burst, (this._bw[kTok] || 0) + (dt / 1000) * cap);
      return this._bw[kTok];
    }
    async _bwWait(dir, bytes, stoppedFn) {
      const cap = this._bwCap(dir);
      if (cap <= 0) return true;
      const need = Math.max(0, bytes | 0);
      const kTok = dir + "Tokens";
      while (this.running) {
        if (stoppedFn && stoppedFn()) return false;
        const avail = this._bwRefill(dir, U.now());
        if (avail >= need) {
          this._bw[kTok] -= need;
          return true;
        }
        const waitMs = Math.max(5, Math.min(40, Math.ceil(((need - avail) / cap) * 1000)));
        await U.sleep(waitMs);
      }
      return false;
    }
    _bwRecordStats(dir, bytes) {
      const n = Math.max(0, bytes | 0);
      if (!n) return;
      const now = U.now();
      const win = dir === "up" ? this._bw.upWin : this._bw.downWin;
      win.push({ at: now, bytes: n });
      const cut = now - 2000;
      while (win.length && win[0].at < cut) win.shift();
      if (dir === "up") this._bw.upTotal += n;
      else this._bw.downTotal += n;
    }
    _bwNote(dir, bytes) {
      const n = Math.max(0, bytes | 0);
      if (!n) return;
      const now = U.now();
      if (dir === "down" && this._bwCap("down") > 0) {
        this._bwRefill("down", now);
        this._bw.downTokens -= n;
      }
      this._bwRecordStats(dir, n);
    }
    /** Token-bucket consumer usable by HTTP/IPFS carriers even if P2P port is idle/stopped. */
    async _bwConsume(dir, bytes, stoppedFn) {
      const n = Math.max(0, bytes | 0);
      if (!n) return true;
      this._bwRecordStats(dir, n);
      const cap = this._bwCap(dir);
      if (cap <= 0) return !(stoppedFn && stoppedFn());
      const kTok = dir + "Tokens";
      const smallBurst = Math.min(CHUNK, Math.max(4096, Math.floor(cap * 0.12)));
      this._bwRefill(dir, U.now(), smallBurst);
      this._bw[kTok] -= n;
      while (this._bw[kTok] < 0) {
        if (stoppedFn && stoppedFn()) return false;
        const waitMs = Math.max(5, Math.min(40, Math.ceil((-this._bw[kTok] / cap) * 1000)));
        await U.sleep(waitMs);
        this._bwRefill(dir, U.now(), smallBurst);
      }
      return !(stoppedFn && stoppedFn());
    }
    registerPublicHash(hash) {
      const h = String(hash || "").toLowerCase();
      if (/^[0-9a-f]{64}$/.test(h)) this._publicHashes.add(h);
    }
    unregisterPublicHash(hash) {
      this._publicHashes.delete(String(hash || "").toLowerCase());
    }
    /** Ask connected authenticated peers for one content-addressed blob by SHA-256 hash. */
    async wantHash(hash, segs, opts = {}) {
      const h = String(hash || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(h)) return { ok: false, reason: "bad_hash" };
      if (await this.k.blobs.has(h).catch(() => false)) return { ok: true, source: "cache" };
      if (this._bwPeerOff()) return { ok: false, reason: "peer_off" };
      const holders = new Set(this._hashPeers.get(h) || []);
      const peers = [];
      for (const [pub, peer] of this.k.p2p.byPub) {
        if (!peer || !peer.authed || this._claimsOnly(peer)) continue;
        if (holders.has(pub)) peers.unshift(peer);
        else peers.push(peer);
      }
      if (!peers.length) return { ok: false, reason: "no_peers" };
      const path = Array.isArray(segs) ? segs.join("\n") : String(segs || "");
      const timeoutMs = Math.max(200, Number(opts.timeoutMs) || 2500);
      const signal = opts.signal;
      if (signal && signal.aborted) return { ok: false, reason: "aborted" };
      this._registerNeedHash(h, path);
      const prog = await this.k.blobs.progress(h).catch(() => null);
      const have = (prog && Array.isArray(prog.have)) ? prog.have : [];
      const pendingPeers = new Set(peers.map((p) => this._sessKey(p)));
      let offStored = null;
      let timer = null;
      let onAbort = null;
      return new Promise((resolve) => {
        let done = false;
        const finish = (res) => {
          if (done) return;
          done = true;
          if (timer) clearTimeout(timer);
          if (offStored) { try { offStored(); } catch {} }
          if (signal && onAbort) { try { signal.removeEventListener("abort", onAbort); } catch {} }
          const set = this._directWants.get(h);
          if (set) { set.delete(waiter); if (!set.size) this._directWants.delete(h); }
          if (!res.ok) this._dropNeedHash(h);
          resolve(res);
        };
        const waiter = {
          onPeerDone(sk, served) {
            if (!served) {
              pendingPeers.delete(sk);
              if (!pendingPeers.size) finish({ ok: false, reason: "miss" });
            }
          },
        };
        let set = this._directWants.get(h);
        if (!set) { set = new Set(); this._directWants.set(h, set); }
        set.add(waiter);
        if (typeof this.k.blobs.onStored === "function") {
          offStored = this.k.blobs.onStored((storedHash) => {
            if (storedHash === h) finish({ ok: true, source: "peer" });
          });
        }
        if (signal) {
          onAbort = () => finish({ ok: false, reason: "aborted" });
          signal.addEventListener("abort", onAbort, { once: true });
        }
        timer = setTimeout(() => finish({ ok: false, reason: "timeout" }), timeoutMs);
        for (const peer of peers) {
          try { peer.send({ t: "port.want", wants: [{ hash: h, have }] }); }
          catch { pendingPeers.delete(this._sessKey(peer)); }
        }
        if (!pendingPeers.size) finish({ ok: false, reason: "no_peers" });
      });
    }
    transferStats() {
      const now = U.now();
      const cut = now - 2000;
      const rateOf = (win) => {
        while (win.length && win[0].at < cut) win.shift();
        if (!win.length) return 0;
        let sum = 0;
        for (const e of win) sum += e.bytes;
        const span = Math.max(0.5, (now - win[0].at) / 1000);
        return Math.round(sum / Math.min(2.0, span));
      };
      return {
        downBps: rateOf(this._bw.downWin),
        upBps: rateOf(this._bw.upWin),
        downTotal: this._bw.downTotal,
        upTotal: this._bw.upTotal,
        downCapBps: this._bwCap("down"),
        upCapBps: this._bwCap("up"),
        peerOff: this._bwPeerOff(),
      };
    }

    _sendWants(peer, s, wants) {
      const sk = this._sessKey(peer);
      const hashes = wants.map((w) => w.hash);
      s.gotBytes = 0;
      s.wanting = hashes;
      s.wantAt = U.now();
      s.halted = false;
      s.wantCls = hashes.reduce((m, h) => Math.max(m, this.sched.clsOf(h)), 0);
      this.sched.start(hashes, sk);
      this._holderWantAt.set(peer.pub, s.wantAt);
      const cap = this._bwCap("down");
      if (cap > 0) {
        this._bwWait("down", 0, () => !!(s.done || !peer.authed)).then((ok) => {
          if (ok && !s.done && peer.authed) peer.send({ t: "port.want", wants });
        });
        return;
      }
      peer.send({ t: "port.want", wants });
    }
    _settleWants(peer, s) {
      if (!s || !s.wanting) return;
      // Own devices may momentarily serve 0 while a claim races 50ms ahead of its blob; retry gently at 300ms.
      const baseMs = this._isSelf(peer && peer.pub) ? 300 : 0;
      this.sched.settle(s.wanting, this._sessKey(peer), s.wantAt || 0, !!s.halted, baseMs);
      s.wanting = null;
      s.halted = false;
    }
    _livePubs() {
      const out = new Set(this._sticky);
      for (const p of this.k.p2p.listPresence()) if (p.pub) out.add(p.pub);
      for (const [pub, p] of this.k.p2p.byPub) if (p && p.authed) out.add(pub);
      return out;
    }
    schedStatus() { return this.sched.status(this._needHashes.keys()); }
    /** User/system: need blobs for path (or subtree). Works under listen (L) too. */
    async need(path, opts = {}) {
      const segs = Array.isArray(path) ? path.map(String).filter(Boolean) : String(path || "").split(/[\n/]/).filter(Boolean);
      if (Port._needHooks && Port._needHooks.size) {
        for (const fn of Port._needHooks) {
          const r = await fn(this.k, segs, opts || {});
          if (r && r.handled) return r;
        }
      }
      await this._ensureNeeds();
      const p = Array.isArray(path) ? path.join("\n") : String(path || "");
      this._needs.set(p, { path: p, subtree: !!opts.subtree, ts: U.now() });
      this._clsEpoch++;
      await this.k.local.addNeedPath(p, !!opts.subtree).catch(() => null);
      await this.k.ledger.each(p, async (c) => {
        if (!c.hash) return;
        if (!opts.subtree && c.path !== p) return;
        if (opts.subtree && c.path !== p && !c.path.startsWith(p + "\n")) return;
        if (c.pub && (c.pub !== this.k.id.pubHex || this._selfMeshOn())) this._noteHashPeer(c.hash, c.pub, c.path);
        if (await this.k.blobs.has(c.hash)) {
          await this._tryUnsealPending(c.hash).catch(() => null);
          return;
        }
        this._registerNeedHash(c.hash, c.path);
        if (c.meta && /^[0-9a-f]{64}$/i.test(c.meta) && await this.k.blobs.has(c.meta))
          await this._ensureSealedKeyNeed(c.hash, c.path, await this.k.blobs.getJSON(c.meta).catch(() => null));
        // Offline ledger replay: meta may be absent even when claim is local.
        if (c.meta && /^[0-9a-f]{64}$/i.test(c.meta) && !(await this.k.blobs.has(c.meta)))
          this._registerNeedHash(c.meta, c.path);
      });
      this._log(`need ${opts.subtree ? "tree " : ""}${p.replace(/\n/g, "/") || "/"}`);
      const instantBundled = this._armBundled(p, opts);
      if (instantBundled) await instantBundled;
      let satisfiedLocally = false;
      if (instantBundled && !opts.subtree) {
        const localClaims = await this.k.ledger.at(p.split("\n")).catch(() => []);
        let hasAny = false, missing = false;
        for (const c of localClaims) {
          if (!c || !c.hash) continue;
          hasAny = true;
          if (!(await this.k.blobs.has(c.hash))) { missing = true; break; }
          if (c.meta && /^[0-9a-f]{64}$/i.test(c.meta) && !(await this.k.blobs.has(c.meta))) { missing = true; break; }
        }
        satisfiedLocally = hasAny && !missing;
      }
      if (!satisfiedLocally) {
        for (const e of [...this._needs.values()]) {
          if (e.path.includes("\n.keys\n")) this._nudgeNeedPull(e.path);
        }
        for (const j of this._jobs.values()) {
          if (p === j.path || p.startsWith(j.path + "\n") || (opts.subtree && j.path.startsWith(p + "\n")))
            j.nextDue = 0;
        }
        this._nudgeResponderNeed(p);
        this._nudgeNeedPull(p);
        this._kickNeedHolders();
      }
      if (this._needHashes.size) {
        await this._planNeed().catch(() => null);
        if (this._sealedPending.size) {
          this._kickNeedHolders();
          await this._planNeed().catch(() => null);
        }
      }
      return this.needStatus();
    }
    _carryCfg() { return this.k.config.carry || {}; }
    _maxConcurrent() {
      const n = this._carryCfg().maxConcurrent;
      return Math.max(1, Math.min(8, n == null ? 3 : (+n || 3)));
    }
    _laneKey(lane, entry) { return LT.Carry.laneKey(lane, entry); }
    _laneIsDown(lane, entry, opts) { return LT.Carry.laneIsDown(lane, entry, opts); }
    _laneFail(lane, entry) { LT.Carry.laneFail(lane, entry); }
    _laneSuccess(lane, entry) { LT.Carry.laneSuccess(lane, entry); }
    carryLaneStatus() {
      return LT.Carry.laneStatus(this._carryCfg().lanes || []);
    }
    _rememberCarry(hash, kind, ref) {
      const row = { kind: String(kind || ""), ref: String(ref || "") };
      this._carryChosen.set(hash, row.kind);
      this._carryFrom.set(hash, row);
      if (this.k && this.k.local) this.k.local.set(["pkg", "from", hash], row).catch(() => null);
    }
    carrySource(hash) {
      return (this._carryFrom && this._carryFrom.get(hash)) || null;
    }
    // Kernel validates and orders the ladder; unsized payloads may only use open (upto 0) lanes.
    _avoidUpload() {
      const prefer = String(((this._carryCfg().route) || {}).prefer || "auto");
      if (prefer === "peer") return false;
      if (this._lowBattery) return true;
      const c = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
      if (!c) return false;
      const t = String(c.type || "").toLowerCase();
      return t === "cellular" || t === "none" || !!c.saveData;
    }
    _sharePublic() {
      return !!(this.k.config.sharePublic) && !this._avoidUpload();
    }
    _pathPublic(path) {
      const p = String(path || "");
      if (!p || p.startsWith("contact") || p.startsWith("profile") || p.startsWith("activity") || p.startsWith("key")) return false;
      return p === "hub" || p.startsWith("hub\n") || p === "topic" || p.startsWith("topic\n") || p === "public" || p.startsWith("public\n");
    }
    _peerOnline(hash) {
      const set = hash && this._hashPeers.get(hash);
      if (!set) return false;
      for (const pub of set) {
        const live = this.k.p2p.byPub.get(pub);
        if (live && live.authed) return true;
      }
      return false;
    }
    _preferIpfs(size, path, hash) {
      const route = this._carryCfg().route || {};
      const prefer = String(route.prefer || "auto");
      if (prefer === "ipfs") return true;
      if (prefer === "peer") return false;
      if (this._avoidUpload()) return true;
      const largeN = (Number.isFinite(Number(route.largeBytes)) && Number(route.largeBytes) > 0) ? Math.floor(Number(route.largeBytes)) : (LT.Carry.RAW_BLOCK || (1 << 20));
      const large = size != null && Number.isFinite(size) && size >= largeN;
      return !!(large && this._pathPublic(path) && !this._peerOnline(hash));
    }
    _lanesFor(size, path, hash) {
      const lanes = this._carryCfg().lanes || [];
      const safeUpto = (l) => (Number.isFinite(Number(l.upto)) && Number(l.upto) > 0 ? Math.floor(Number(l.upto)) : 0);
      const live = (l) => l.on && !this._laneIsDown(l, null, { laneOnly: true });
      const fit = size != null && Number.isFinite(size)
        ? lanes.filter((l) => live(l) && (safeUpto(l) === 0 || size <= safeUpto(l)))
        : lanes.filter((l) => live(l) && safeUpto(l) === 0);
      if (!this._preferIpfs(size, path, hash)) return fit;
      const url = [], peer = [], rest = [];
      for (const l of fit) {
        const cls = (LT.Carry.get(l.kind) || {}).cls;
        if (cls === "url") url.push(l);
        else if (cls === "peer") peer.push(l);
        else rest.push(l);
      }
      return url.concat(rest, peer);
    }
    _laneBatches(lanes) {
      const batches = [];
      let cur = [];
      let curCls = null;
      for (const l of lanes) {
        const adapter = LT.Carry.get(l.kind);
        const cls = adapter ? adapter.cls : null;
        if (cur.length && cls !== curCls) {
          batches.push(cur);
          cur = [];
        }
        cur.push(l);
        curCls = cls;
      }
      if (cur.length) batches.push(cur);
      return batches;
    }
    /** Claim carry[] normalized; cap ≤ MAX_ENTRIES via round-robin across signers (own/trusted first). */
    async resolveCarry(hash) {
      const pathKey = (this._needHashes.get(hash) || {}).path || this._hashPaths.get(hash) || "";
      if (!pathKey) return { size: null, entries: [], waiting: [] };
      const segs = pathKey.split("\n").filter(Boolean);
      const claims = await this.k.ledger.at(segs);
      const cap = LT.Carry.MAX_ENTRIES;
      const myPub = this.k.id && this.k.id.pubHex ? String(this.k.id.pubHex).toLowerCase() : "";
      let voters = new Set();
      if (this.k.trust && typeof this.k.trust.votersFor === "function") {
        const vf = await this.k.trust.votersFor(segs).catch(() => null);
        if (vf && vf.voters) voters = vf.voters;
      }
      const rankOf = (pub) => {
        const p = String(pub || "").toLowerCase();
        if (myPub && p === myPub) return 0;
        if (voters.has(p)) return 1;
        return 2;
      };

      const buckets = [];
      const waiting = [];
      let size = null;
      for (const c of claims) {
        if (c.hash !== hash || !c.meta) continue;
        const meta = await this.k.blobs.getJSON(c.meta);
        if (!meta) continue;
        if (size == null && meta.size != null && Number.isFinite(Number(meta.size)) && Number(meta.size) >= 0) {
          size = Math.floor(Number(meta.size));
        }
        if (!Array.isArray(meta.carry)) continue;
        const list = [];
        const localSeen = new Set();
        for (const raw of meta.carry) {
          if (!raw || !raw.kind) continue;
          const adapter = LT.Carry.get(raw.kind);
          if (!adapter) {
            const f = LT.Carry.normForeign(raw);
            if (f && !waiting.some((w) => w.id === f.id)) waiting.push(f);
            continue;
          }
          const norm = adapter.normalize(raw);
          if (!norm) continue;
          const eid = norm.id || LT.Carry.entryId(norm);
          if (localSeen.has(eid)) continue;
          localSeen.add(eid);
          if (!norm.id) norm.id = eid;
          list.push(norm);
        }
        if (list.length) buckets.push({ pub: String(c.pub || ""), rank: rankOf(c.pub), list, idx: 0 });
      }
      // Prioritize own -> trusted voters -> other signers, then round-robin so no single spammer crowds out others
      buckets.sort((a, b) => (a.rank - b.rank) || (a.pub < b.pub ? -1 : a.pub > b.pub ? 1 : 0));
      const out = [];
      const seen = new Set();
      let progressed = true;
      while (out.length < cap && progressed) {
        progressed = false;
        for (const b of buckets) {
          if (out.length >= cap) break;
          while (b.idx < b.list.length) {
            const cand = b.list[b.idx++];
            if (seen.has(cand.id)) continue;
            seen.add(cand.id);
            out.push(cand);
            progressed = true;
            break;
          }
        }
      }
      const rawMax = LT.Carry.RAW_BLOCK || (1 << 20);
      if (!out.length && !waiting.length && size > 0 && size <= rawMax) {
        const cid = LT.Carry.cidOf(hash);
        const adapter = LT.Carry.get("ipfs");
        const norm = cid && adapter ? adapter.normalize({ kind: "ipfs", ref: cid }) : null;
        if (norm && !seen.has(norm.id)) { norm._synth = true; out.push(norm); }
      }
      return { size, entries: out.slice(0, cap), waiting: waiting.slice(0, cap) };
    }
    _holderKind(pub) {
      if (this.k.p2p.byPub.get(pub)?.authed) return "rtc";
      if (this._relayOffer(pub)) return "station";
      return "rtc";
    }
    _retireCarryEntry(hash, entry) {
      if (!hash || !entry || !entry.id) return;
      let set = this._carryRetired.get(hash);
      if (!set) { set = new Set(); this._carryRetired.set(hash, set); }
      set.add(entry.id);
    }
    /** Merge point: P2P fan + URL race ordered by lane batches. */
    async _planNeed(opts = {}) {
      if (!this._needHashes.size) return false;
      await this._pfKeep().catch(() => null);
      const plan = !!opts.wheel;
      for (const hash of this.sched.order(this._needHashes.keys(), { limit: PLAN_SCAN, plan })) {
        const { size, entries } = await this.resolveCarry(hash);
        const peers = this._hashPeers.get(hash) || new Set();
        if (!entries.length && !peers.size) {
          if (plan) this.sched.planned(hash);
          continue;
        }
        const hasLivePeer = [...peers].some((p) => {
          const lp = this.k.p2p && this.k.p2p.byPub ? this.k.p2p.byPub.get(p) : null;
          return !!(lp && lp.authed);
        });
        const batches = this._laneBatches(this._lanesFor(size, this._needPath(hash), hash));
        let attempted = false;
        for (const batch of batches) {
          const lane = batch[0];
          const adapter = LT.Carry.get(lane && lane.kind);
          if (!adapter) continue;
          if (adapter.cls === "peer") {
            const p2pKinds = new Set(batch.map((l) => l.kind));
            if (p2pKinds.size && await this._planP2PKinds(p2pKinds)) { attempted = true; return true; }
          } else if (adapter.cls === "url") {
            // Do not lock `busy=1` on a 30s synthesized IPFS gateway fetch while a live authed peer holds this hash.
            const urlEntries = hasLivePeer ? entries.filter((e) => !e._synth) : entries;
            if (urlEntries.length && await this._planUrlRace(hash, batch, batch, urlEntries)) { attempted = true; return true; }
          }
        }
        if (await this._planNative(hash, size, entries)) return true;
        // Only apply the 10s wheel cooldown when no live authed peer holds this hash;
        // per-peer miss backoff in Sched already paces live peers.
        if (plan && !attempted && !hasLivePeer) this.sched.planned(hash);
      }
      return false;
    }
    /** Host carriers need no lane; a lane of the same kind switched off still keeps them quiet. */
    async _planNative(hash, size, entries) {
      if (this._urlFetchActive >= this._maxConcurrent()) return false;
      const lanes = this._carryCfg().lanes || [];
      const retired = this._carryRetired.get(hash) || new Set();
      const entry = entries.find((e) => {
        const a = LT.Carry.get(e.kind);
        const lane = lanes.find((l) => l.kind === e.kind);
        return a && a.cls === "native" && !retired.has(e.id) && (!lane || lane.on);
      });
      if (!entry) return false;
      const meta = await this._claimMetaForHash(hash);
      const sealed = !!(meta && meta.sealed);
      this._urlFetchActive++;
      this.sched.start([hash]);
      try {
        const got = await LT.Carry.get(entry.kind).fetch(entry, { hash: sealed ? meta.cipherHash : hash, size });
        const ok = got && got.ok ? await this._verifyCarryBytes(hash, got.bytes, meta, entry) : false;
        if (!ok) this._retireCarryEntry(hash, entry);
        return ok;
      } catch (e) {
        this._retireCarryEntry(hash, entry);
        if (fullErr(e)) await this._storeErr(e, hash);
        return false;
      } finally {
        this._urlFetchActive--;
        this.sched.finish(hash);
      }
    }
    async _planP2PKinds(kinds) {
      const kindSet = kinds instanceof Set ? kinds : new Set([kinds]);
      const parallel = this._needParallel();
      if (parallel < 1 || !kindSet.size) return false;
      const matchKind = (p) => {
        const hk = this._holderKind(p);
        return kindSet.has(hk);
      };
      const rank = new Map(); // sk → { pub, sid, cls }
      const skip = new Set();
      for (const h of this.sched.order(this._needHashes.keys(), { limit: WANT_SCAN })) {
        const cls = this.sched.clsOf(h);
        for (const p of this._hashPeers.get(h) || []) {
          const candSids = this._isSelf(p)
            ? (() => {
                const hs = this._hashSids.get(h);
                const liveSelf = this._selfAuthedPeers().map((x) => x.sid).filter(Boolean);
                const prio = hs ? liveSelf.filter((sid) => hs.has(sid)) : [];
                const rest = liveSelf.filter((sid) => !prio.includes(sid));
                return prio.length || rest.length ? prio.concat(rest) : [this._sidOf(p)];
              })()
            : [this._sidOf(p)];
          for (const targetSid of candSids) {
            const sk = this._sessKey(p, targetSid);
            if (skip.has(sk) || (rank.has(sk) && rank.get(sk).cls <= cls)) continue;
            const live = this._sessions.get(sk);
            const lastFan = (this._needFanAt && this._needFanAt.get(sk)) || 0;
            const reqJobs = [...this._jobs.values()].filter((j) => j.peer === p && j.canReq);
            const peerObj = this._findPeer(p, targetSid);
            const isAuthed = !!(peerObj && peerObj.authed);
            const dueBlocked = !this._isSelf(p) && cls > 1 && reqJobs.length > 0 && reqJobs.every((j) => j.nextDue > U.now());
            if (this._skipPeer(p) || this._busy.has(sk) || !matchKind(p)
              || (live && !live.done && (live.stream || live.pumping || live.wanting))
              || (!isAuthed && U.now() - lastFan < 3000) || dueBlocked) { skip.add(sk); continue; }
            if (!this.sched.order([h], { peer: sk, limit: 1 }).length) continue;
            rank.set(sk, { pub: p, sid: targetSid, cls });
          }
        }
      }
      if (!rank.size) return false;
      let targets = [...rank.values()].sort((a, b) => a.cls - b.cls);
      targets = targets.slice(0, parallel);
      if (!targets.length) return false;
      if (!this._needFanAt) this._needFanAt = new Map();
      for (const t of targets) {
        const sk = this._sessKey(t.pub, t.sid);
        this._needFanAt.set(sk, U.now());
        for (const [h, peers] of this._hashPeers) {
          if (this._needHashes.has(h) && peers.has(t.pub)) this._rememberCarry(h, this._holderKind(t.pub), t.pub);
        }
      }
      await Promise.all(targets.map((t, i) =>
        this._runVisit({ pub: t.pub, sid: t.sid || this._sidOf(t.pub) }, null, i)));
      return true;
    }
    async _claimMetaForHash(hash) {
      const pathKey = (this._needHashes.get(hash) || {}).path || this._hashPaths.get(hash) || "";
      if (!pathKey) return null;
      const segs = pathKey.split("\n").filter(Boolean);
      for (const c of await this.k.ledger.at(segs)) {
        if (c.hash !== hash || !c.meta) continue;
        const meta = await this.k.blobs.getJSON(c.meta);
        if (meta) return meta;
      }
      return null;
    }
    async _sealedKeyVerdict(contentPath, contentHash) {
      const kp = LT.Seal.keyPath(contentPath, contentHash);
      const segs = (Array.isArray(contentPath) ? contentPath : String(contentPath || "").split("\n")).filter(Boolean);
      let author = null;
      for (const c of await this.k.ledger.at(segs)) {
        if (c.hash === contentHash) { author = c.pub; break; }
      }
      if (author) {
        const own = await this.k.db.claimOf(kp, author);
        if (own && own.hash) return own;
      }
      return this.k.trust.best(kp, { requireOwnIfSolo: false });
    }
    async _ensureSealedKeyNeed(contentHash, contentPath, meta) {
      if (!meta || !meta.sealed || !window.LT.Seal) return;
      const kpSegs = LT.Seal.keyPath(contentPath, contentHash);
      const kp = kpSegs.join("\n");
      this._needs.set(kp, { path: kp, subtree: false, ts: U.now() });
      this._clsEpoch++;
      this.k.local.addNeedPath(kp, false).catch(() => null);
      const kv = await this._sealedKeyVerdict(contentPath, contentHash);
      if (kv && kv.hash) {
        if (!(await this.k.blobs.has(kv.hash))) this._registerNeedHash(kv.hash, kp);
        return;
      }
    }
    async _tryUnsealPending(plaintextHash) {
      const pending = this._sealedPending.get(plaintextHash);
      if (!pending) {
        if (await this.k.blobs.has(plaintextHash)) {
          this._dropNeedHash(plaintextHash);
          return true;
        }
        return false;
      }
      const pathKey = (this._needHashes.get(plaintextHash) || {}).path || this._hashPaths.get(plaintextHash) || "";
      if (!pathKey || !window.LT.Seal) return false;
      const kp = LT.Seal.keyPath(pathKey, plaintextHash);
      const kv = await this._sealedKeyVerdict(pathKey, plaintextHash);
      if (!kv || !kv.hash) return false;
      const keyBytes = await this.k.blobs.get(kv.hash);
      if (!keyBytes || keyBytes.length !== 32) return false;
      try {
        const plain = await LT.Seal.openBytes(pending.cipher, keyBytes, pending.iv);
        const got = await this.k.blobs.put(plain);
        const expect = pending.contentHash || plaintextHash;
        if (got !== expect) { await this.k.blobs.del(got); return false; }
        this._sealedPending.delete(plaintextHash);
        this._landed(plaintextHash, plain.length);
        this._dropNeedHash(plaintextHash);
        this._dropNeedHash(kv.hash);
        this._stripePlan.delete(plaintextHash);
        this.stats.blobsIn++;
        this._log(`sealed open ${expect.slice(0, 10)}…`);
        return true;
      } catch { return false; }
    }
    async _verifyCarryBytes(hash, bytes, meta, entry) {
      if (!this._needHashes.has(hash)) return false;
      const kind = entry.kind;
      if (bytes == null) {
        if (!(await this.k.blobs.has(hash))) return false;
        if (!meta || !meta.sealed) {
          this.stats.blobsIn++;
          this._landed(hash, Number.isFinite(Number(meta && meta.size)) && Number(meta && meta.size) > 0 ? Math.floor(Number(meta.size)) : 0);
          this._dropNeedHash(hash);
          this._stripePlan.delete(hash);
          this._rememberCarry(hash, kind, entry && entry.ref);
          this._log(`${kind} done ${hash.slice(0, 10)}…`);
          return true;
        }
        bytes = await this.k.blobs.get(hash);
      }
      // A sealed push puts the cipher on the carrier, so size describes the plaintext we will
      // only hold after unsealing; cipherSize is what the wire is allowed to deliver.
      const wireSize = meta && meta.sealed ? meta.cipherSize : meta && meta.size;
      if (Number.isFinite(Number(wireSize)) && Number(wireSize) >= 0 && bytes.length !== Math.floor(Number(wireSize))) return false;
      if (meta && meta.sealed) {
        const cipherHash = U.hex(await U.sha256(bytes));
        if (cipherHash !== String(meta.cipherHash || "").toLowerCase()) return false;
        const iv = meta.iv ? U.unhex(meta.iv) : null;
        if (!iv || iv.length !== 12) return false;
        this._sealedPending.set(hash, {
          cipher: bytes,
          iv,
          contentHash: String(meta.contentHash || hash).toLowerCase(),
        });
        await this._ensureSealedKeyNeed(hash, (this._needHashes.get(hash) || {}).path || this._hashPaths.get(hash) || "", meta);
        this._kickNeedHolders();
        if (await this._tryUnsealPending(hash)) {
          this._rememberCarry(hash, kind, entry && entry.ref);
          this._log(`${kind} sealed done ${hash.slice(0, 10)}…`);
          return true;
        }
        return false;
      }
      if (await LT.Carry.ingest(this.k.blobs, hash, bytes)) {
        this.stats.blobsIn++;
        this._landed(hash, bytes.length);
        this._dropNeedHash(hash);
        this._stripePlan.delete(hash);
        this._rememberCarry(hash, kind, entry && entry.ref);
        this._log(`${kind} done ${hash.slice(0, 10)}…`);
        return true;
      }
      return false;
    }
    _pickLaneForEntry(entry, urlLanes) {
      const candidates = urlLanes.filter((l) => l.kind === entry.kind);
      if (!candidates.length) return null;
      let originMatch = null;
      let kindFallback = null;
      for (const l of candidates) {
        if (LT.Carry.entryLaneHostMatch(entry, l)) {
          if (!originMatch || (l.timeoutMs | 0) > (originMatch.timeoutMs | 0)) originMatch = l;
        } else if (!kindFallback || (l.timeoutMs | 0) > (kindFallback.timeoutMs | 0)) {
          kindFallback = l;
        }
      }
      return originMatch || kindFallback;
    }
    async _raceCarryEntries(hash, entries, urlLanes) {
      if (!entries.length || !this._needHashes.has(hash)) return false;
      const meta = await this._claimMetaForHash(hash);
      const controllers = entries.map(() => new AbortController());
      let yielded = false;
      const yieldNow = () => { yielded = true; for (const c of controllers) c.abort(); };
      if (this.sched.clsOf(hash) === 2) this._lowAbort.add(yieldNow);
      this.sched.start([hash]);
      const runOne = async (entry, sig) => {
        const lane = this._pickLaneForEntry(entry, urlLanes);
        const adapter = LT.Carry.get(entry.kind);
        if (!adapter) return false;
        const loc = LT.Carry.locate(entry, lane);
        if (!loc || !loc.url) return false;
        const laneTmo = lane ? lane.timeoutMs | 0 : adapter.timeoutMs;
        const tmo = Math.min(laneTmo, adapter.timeoutMs);
        this._urlFetchActive++;
        try {
          // A sealed carrier holds ciphertext: the stream is checked against cipherHash and the
          // bytes go on to unseal; only plaintext ever stays in the blob store.
          const sealed = !!(meta && meta.sealed);
          const wireHash = sealed ? String(meta.cipherHash || "").toLowerCase() : hash;
          const got = await LT.Carry.fetchEntry(entry, lane, {
            k: this.k, force: this.sched.clsOf(hash) !== 2,
            timeoutMs: tmo, signal: sig, contentHash: wireHash || undefined, blobs: this.k.blobs,
          });
          if (!got.ok) {
            if (yielded) return false;
            if (lane && got.lane) this._laneFail(lane, entry);
            if (entry.once || got.reason === "hash") this._retireCarryEntry(hash, entry);
            return false;
          }
          let wire = got.ingested ? null : got.bytes;
          if (got.ingested && sealed) {
            wire = await this.k.blobs.get(got.hash);
            await this.k.blobs.del(got.hash).catch(() => {});
            if (!wire) return false;
          }
          const ok = await this._verifyCarryBytes(hash, wire, meta, entry);
          if (!ok) {
            // A source that delivered wrong bytes is retired for this hash even when reusable
            this._retireCarryEntry(hash, entry);
          } else if (lane) {
            this._laneSuccess(lane, entry);
          }
          return ok;
        } finally {
          this._urlFetchActive--;
        }
      };
      // A loser that throws still has to count as settled, or the last rejection leaves
      // this promise unresolved and the need wheel waits on it forever.
      const race = new Promise((resolve) => {
        let settled = 0;
        let won = false;
        entries.forEach((entry, i) => {
          runOne(entry, controllers[i].signal).catch((e) => { if (fullErr(e)) this._storeErr(e, hash); return false; }).then((ok) => {
            if (won) return;
            if (ok) {
              won = true;
              for (let j = 0; j < controllers.length; j++) {
                if (j !== i) controllers[j].abort();
              }
              resolve(true);
            } else {
              settled++;
              if (settled >= entries.length) resolve(false);
            }
          });
        });
      });
      return race.finally(() => {
        this.sched.finish(hash);
        this._lowAbort.delete(yieldNow);
      });
    }
    async _planUrlRace(hash, urlLanes, laneBatch, allEntries) {
      if (this._urlFetchActive >= this._maxConcurrent()) return false;
      const retired = this._carryRetired.get(hash) || new Set();
      const urlKindSet = new Set(urlLanes.map((l) => l.kind));
      const candidates = allEntries.filter((e) => {
        if (!urlKindSet.has(e.kind)) return false;
        if (retired.has(e.id)) return false;
        const lane = this._pickLaneForEntry(e, urlLanes);
        if (lane && this._laneIsDown(lane, e)) return false;
        return true;
      });
      if (!candidates.length) return false;
      const reusable = [];
      const singleUse = [];
      for (const e of candidates) {
        if (e.once) singleUse.push(e);
        else reusable.push(e);
      }
      const raceWide = laneBatch.some((l) => l.with);
      const slots = this._maxConcurrent() - this._urlFetchActive;
      if (slots <= 0) return false;
      let fetchBatch;
      if (raceWide) {
        const pool = [];
        if (singleUse.length) pool.push(singleUse[0]);
        for (const e of reusable) pool.push(e);
        fetchBatch = pool.slice(0, Math.min(pool.length, slots));
      } else {
        const pick = singleUse.length ? singleUse[0] : reusable[0];
        fetchBatch = pick ? [pick] : [];
      }
      if (!fetchBatch.length) return false;
      // Each entry names only its kind; pick the lane whose upload origin matches the entry
      // URL so credentials never ride to a stranger's host. Among equally-eligible lanes the
      // longest timeoutMs wins; a kind-only fallback still fetches, but without auth.
      return await this._raceCarryEntries(hash, fetchBatch, urlLanes);
    }
    _kickNeedHolders() {
      const pubs = new Set();
      for (const h of this.sched.order(this._needHashes.keys(), { limit: WANT_SCAN })) {
        for (const pub of this._hashPeers.get(h) || []) {
          if (pub !== this.k.id.pubHex || this._selfMeshOn()) pubs.add(pub);
        }
      }
      for (const pub of pubs) {
        if (this._isSelf(pub)) {
          for (const p of this._selfAuthedPeers()) if (p.sid) this._selfDue.set(p.sid, 0);
        } else {
          this.noticePeer(pub).catch(() => null);
        }
        for (const x of this._jobs.values()) if (x.peer === pub && x.canReq) x.nextDue = 0;
      }
    }
    _nudgeNeedPull(path) {
      const now = U.now();
      const byPeer = new Map();
      for (const j of this._jobs.values()) {
        if (!j.canReq) continue;
        if (path !== j.path && !path.startsWith(j.path + "\n") && !j.path.startsWith(path + "\n")) continue;
        const peer = this.k.p2p.byPub.get(j.peer);
        if (!peer || !peer.authed) continue;
        const ck = j.peer + "\0" + j.path;
        if (now - (this._nudgeAt.get(ck) || 0) < 1500) continue;
        this._nudgeAt.set(ck, now);
        let list = byPeer.get(peer);
        if (!list) { list = []; byPeer.set(peer, list); }
        list.push(j.path);
      }
      for (const [peer, rawPaths] of byPeer) {
        // Prefer the most specific covering job root(s) so we never pull both "hub" and "hub\nad33" redundantly.
        const uniq = [...new Set(rawPaths)].sort((a, b) => b.length - a.length);
        const pruned = [];
        for (const r of uniq) {
          if (!pruned.some((d) => d === r || d.startsWith(r + "\n"))) pruned.push(r);
        }
        const sk = this._sessKey(peer);
        const have = {};
        if (this.k.ledger && typeof this.k.ledger.rootDigest === "function") {
          for (const r of pruned) {
            if (r.includes("\n")) continue;
            const cur = this._rootCursor.get(sk + "\0" + r);
            if (cur && cur.epoch && cur.seq > 0) have[r] = { epoch: cur.epoch, seq: cur.seq, count: cur.count || 0, xor: cur.xor || "" };
          }
        }
        peer.send({ t: "port.wantpaths", paths: pruned, have });
      }
    }
    _nudgeResponderNeed(path) {
      for (const [pub, s] of this._sessions) {
        if (!s || s.done || s.initiator) continue;
        const peer = this.k.p2p.byPub.get(pub);
        if (!peer || !peer.authed) continue;
        const pol = this._peerPolicy.get(pub);
        if (pol) {
          const adv = (window.LT.advertisedAt || (() => null))(pol, path);
          if (adv && !adv.ok) continue;
        }
        const roots = [];
        for (const j of this._jobs.values()) {
          if (j.peer !== pub || !j.canReq) continue;
          if (path === j.path || path.startsWith(j.path + "\n")) roots.push(j.path);
        }
        if (!roots.length) continue;
        peer.send({ t: "port.wantpaths", paths: roots });
        s.pulling = [...new Set([...(s.pulling || []), ...roots])];
      }
    }
    async clearNeed(path) {
      await this._ensureNeeds();
      const p = Array.isArray(path) ? path.join("\n") : String(path || "");
      this._needs.delete(p);
      this._clsEpoch++;
      await this.k.local.dropNeedPath(p).catch(() => null);
      for (const [h, m] of [...this._needHashes.entries()]) {
        if (m.path === p || (m.subtree && (m.path === p || m.path.startsWith(p + "\n")))) {
          this._dropNeedHash(h);
        }
      }
    }
    _jobsFor(pub) {
      if (this._jobsByPeer.has(pub)) return this._jobsByPeer.get(pub);
      const out = [];
      for (const j of this._jobs.values()) if (j.peer === pub) out.push(j);
      this._jobsByPeer.set(pub, out);
      return out;
    }
    /** Numeric port.policy live field, or null when the peer did not advertise one. */
    _normLive(v) {
      if (v == null || v === "") return null;
      const n = Math.floor(Number(v));
      if (!Number.isFinite(n) || n < 0) return null;
      return Math.min(100000, n);
    }
    /**
     * Same serve gate as port.wantpaths: accessAt, then auditClaim, then _relayOk.
     * jobs are this peer's canSup rows. One place so live cannot drift from the pipe.
     */
    async _serveClaimOk(peerPub, claim, jobs) {
      if (!claim || !claim.path) return false;
      for (const j of jobs || []) {
        if (!(claim.path === j.path || claim.path.startsWith(j.path + "\n"))) continue;
        const a = await this.k.trust.accessAt(claim.path, peerPub, {
          dir: "sup", jobRoot: j.path, peerMode: j.theirMode || j.myMode || "E",
        });
        if (!a.ok) continue;
        const scopeTag = await this._scopeTagForServe(claim.hash, claim.path, claim.pub);
        const aud = await this.k.trust.auditClaim(claim, peerPub, {
          dir: "sup", jobRoot: j.path, peerMode: j.theirMode || j.myMode || "E", job: j,
          theirPolicy: this._peerPolicy.get(peerPub),
          scopeTag,
        });
        if (aud.ok && this._relayOk(claim, peerPub)) return true;
      }
      return false;
    }
    /** autoBlob roots without stamping the raw clock — live must not consume a port round. */
    _autoRootsQuiet(pub) {
      const s = new Set();
      for (const j of this._jobsFor(pub)) {
        if (!j.canReq || !j.autoBlob) continue;
        if (j.blobFreq) {
          const at = this._rawAt.get(j.peer + "\0" + j.path) || 0;
          if (U.now() - at < j.blobFreq * 1000) continue;
        }
        s.add(j.path);
      }
      return s;
    }
    /** Unsolicited inline body: autoBlob, own-device small fact, an open need, or class-2 prefetch that still fits. */
    async _keepLiveBody(peerPub, claim, size) {
      const path = claim && claim.path || "";
      const sz = Number.isFinite(Number(size)) && Number(size) > 0 ? Math.floor(Number(size)) : 0;
      if (this._isSelf(peerPub) && this._selfMeshOn() && sz <= INLINE_MAX) return true;
      if (this._isSmallFactPath(path) && sz <= INLINE_MAX) return true;
      for (const j of this._jobsFor(peerPub)) {
        if (!j.canReq || !j.autoBlob) continue;
        if (path === j.path || path.startsWith(j.path + "\n")) return true;
      }
      if (this._pathNeeded(path) || (claim.hash && this._needHashes.has(claim.hash))) return true;
      if (this.sched.isFull() || !this.sched.pfOpen()) return false;
      if (this._schedClass(claim.hash, path) !== 2) return false;
      return this.sched.pfBytes + sz <= this._pfQuota();
    }
    /**
     * port.claims ingest, also used by port.live (no session). o.live counts liveIn;
     * o.hasBody means the bytes are already stored so we do not also queue a fetch.
     */
    async _ingestPipeClaims(peer, claims, o = {}) {
      const autoRoots = o.autoRoots || new Set();
      const session = o.session || null;
      const isSelf = this._isSelf(peer.pub);
      const fromKey = o.fromKey || this._sessKey(peer);
      await this._ensureNeeds();
      const list = claims || [];
      if (isSelf && !o.live && list.length && typeof this.k.ledger.mergeBatch === "function") {
        const jobs = this._jobsFor(peer.pub).filter((j) => j.canReq);
        const admitted = [];
        for (const c of list) {
          const job = jobs.find((j) => c.path === j.path || c.path.startsWith(j.path + "\n"));
          if (!job) { this.stats.rejected++; continue; }
          if (!this._relayOk(c, peer.pub)) { this.stats.rejected++; continue; }
          admitted.push(c);
        }
        const mergedList = await this.k.ledger.mergeBatch(admitted, { noRateLimit: true });
        const relaySmall = mergedList.length <= 32;
        const touchedPaths = new Set();
        for (const c of mergedList) {
          this.stats.claimsIn++;
          this._noteInstalledClaim(c.path);
          this._noteClaimScope(c, this._peerPolicy.get(peer.pub));
          if (this.live && relaySmall) this.live.noteMerged(c, o.hop | 0, fromKey);
          touchedPaths.add(c.path);
        }
        if (mergedList.length && !relaySmall) {
          for (const p of this._selfAuthedPeers()) if (p.sid && p.sid !== peer.sid) this._selfDue.set(p.sid, 0);
        }
        if (touchedPaths.size && this._needPathRefs.size) {
          for (const p of touchedPaths) {
            if (!this._needPathRefs.has(p)) continue;
            const cur = await this.k.ledger.at(p.split("\n")).catch(() => []);
            const keep = new Set();
            for (const r of cur) { if (r.hash) keep.add(r.hash); if (r.meta) keep.add(r.meta); }
            this._prunePathNeeds(p, keep);
          }
        }
        const mergedSigs = new Set(mergedList.map((x) => x.sig));
        for (const c of admitted) {
          if (session) {
            session.rxPaths = session.rxPaths || new Set();
            session.rxPaths.add(c.path);
          }
          // Never queue blobs for older claims rejected by mergeBatch; only note/fetch current claims.
          let current = mergedSigs.has(c.sig);
          if (!current && (c.hash || c.meta)) {
            const cur = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
            current = cur.some((r) => r.pub === c.pub && r.sig === c.sig);
          }
          if (!current) continue;
          if (c.hash) {
            this._noteHashPeer(c.hash, peer.pub, c.path, peer.sid);
            const wantBlob = autoRoots.has(c.path) || [...autoRoots].some((r) => c.path.startsWith(r + "\n"))
              || this._isSmallFactPath(c.path) || this._pathNeeded(c.path) || this._needHashes.has(c.hash);
            if (wantBlob) {
              if (await this.k.blobs.has(c.hash)) {
                if (this._needHashes.has(c.hash)) this._dropNeedHash(c.hash);
              } else {
                const cur2 = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
                if (cur2.some((r) => r.pub === c.pub && r.sig === c.sig)) {
                  this._registerNeedHash(c.hash, c.path, { ts: c.ts });
                }
              }
            }
          }
          if (c.meta && /^[0-9a-f]{64}$/i.test(c.meta)) {
            this._noteHashPeer(c.meta, peer.pub, c.path, peer.sid);
            if (await this.k.blobs.has(c.meta)) {
              if (this._needHashes.has(c.meta)) this._dropNeedHash(c.meta);
            } else {
              const cur2 = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
              if (cur2.some((r) => r.pub === c.pub && r.sig === c.sig)) {
                this._registerNeedHash(c.meta, c.path, { ts: c.ts, meta: true });
              }
            }
          }
        }
        return;
      }
      let addedNeed = false;
      for (const c of list) {
        const job = this._jobsFor(peer.pub).find((j) =>
          j.canReq && (c.path === j.path || c.path.startsWith(j.path + "\n")));
        if (!job) { this.stats.rejected++; continue; }
        const aud = await this.k.trust.auditClaim(c, peer.pub, {
          dir: "req", jobRoot: job.path, peerMode: job.theirMode || job.myMode || "E", job,
          theirPolicy: this._peerPolicy.get(peer.pub),
        });
        if (!aud.ok) { this.stats.rejected++; continue; }
        if (!this._relayOk(c, peer.pub)) { this.stats.rejected++; continue; }
        const merged = await this.k.ledger.merge(c, isSelf ? { noRateLimit: true } : undefined);
        if (merged) {
          this.stats.claimsIn++;
          this._noteInstalledClaim(c.path);
          if (o.live) this.stats.liveIn++;
          this._noteClaimScope(c, this._peerPolicy.get(peer.pub));
          if (this.live) this.live.noteMerged(c, o.hop | 0, fromKey);
          if (this._needPathRefs.has(c.path)) {
            const cur = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
            const keep = new Set();
            for (const r of cur) { if (r.hash) keep.add(r.hash); if (r.meta) keep.add(r.meta); }
            this._prunePathNeeds(c.path, keep);
          }
        }
        if (session) {
          session.rxPaths = session.rxPaths || new Set();
          session.rxPaths.add(c.path);
        }
        // Only note/fetch blobs for claims that are current in the ledger (never superseded claims).
        let current = !!merged;
        if (!current && (c.hash || c.meta)) {
          const cur = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
          current = cur.some((r) => r.pub === c.pub && r.sig === c.sig);
        }
        if (!current) continue;
        if (c.hash) {
          this._noteHashPeer(c.hash, peer.pub, c.path, peer.sid);
          const wantBlob = autoRoots.has(c.path) || [...autoRoots].some((r) => c.path.startsWith(r + "\n"))
            || (isSelf && this._isSmallFactPath(c.path))
            || COSIGN_LEAF_RE.test(String(c.path || ""))
            || this._pathNeeded(c.path) || this._needHashes.has(c.hash);
          if (wantBlob) {
            if (await this.k.blobs.has(c.hash)) {
              if (this._needHashes.has(c.hash)) this._dropNeedHash(c.hash);
            } else {
              const cur2 = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
              if (cur2.some((r) => r.pub === c.pub && r.sig === c.sig)) {
                this._registerNeedHash(c.hash, c.path, { ts: c.ts });
                addedNeed = true;
              }
            }
          }
        }
        if (c.meta && /^[0-9a-f]{64}$/i.test(c.meta)) {
          this._noteHashPeer(c.meta, peer.pub, c.path, peer.sid);
          if (await this.k.blobs.has(c.meta)) {
            if (this._needHashes.has(c.meta)) this._dropNeedHash(c.meta);
          } else {
            const cur2 = await this.k.ledger.at(c.path.split("\n")).catch(() => []);
            if (cur2.some((r) => r.pub === c.pub && r.sig === c.sig)) {
              this._registerNeedHash(c.meta, c.path, { ts: c.ts, meta: true });
              addedNeed = true;
            }
          }
        }
      }
      if (o.live && addedNeed) {
        this._kickNeedHolders();
        this._planNeed().catch(() => null);
      }
    }
    _relayOk(claim, counterpartPub) {
      const author = claim && claim.pub;
      if (!author || author === this.k.id.pubHex || counterpartPub === this.k.id.pubHex) return true;
      const segs = String(claim.path || "").split("\n").filter(Boolean);
      const pubRe = /^[0-9a-f]{64}$/i;
      if (segs[0] === "contact" && pubRe.test(segs[2] || "") && segs[2] !== this.k.id.pubHex)
        return counterpartPub === segs[2];
      return true;
    }
    _pathNeeded(contentPath) {
      for (const e of this._needs.values()) {
        if (contentPath === e.path) return true;
        if (e.subtree && (contentPath === e.path || contentPath.startsWith(e.path + "\n"))) return true;
      }
      return false;
    }
    async refreshJobs() {
      const pubs = new Set([...this._jobs.values()].map((j) => j.peer));
      try { for (const p of await this.k.trust.taggedPubs()) pubs.add(p); } catch {}
      for (const pub of pubs) {
        if (this._skipPeer(pub)) continue;
        await this._installJobs(pub, (await this._myStance(pub)).policy, this._peerPolicy.get(pub) || null);
      }
    }

    /** After a tag change: recompute jobs, and dial only if we now have something to say. */
    async noticePeer(pub) {
      if (!pub || this._skipPeer(pub)) return false;
      const tags = await this.k.trust.tagsOf(pub).catch(() => []);
      await this._installJobs(pub, (await this._myStance(pub)).policy,
        this._peerPolicy.get(pub) || null);
      // Untagged (or just untagged): no stance to deliver — never dial someone we dropped.
      if (!tags.length) return false;
      if (this.k.p2p.byPub.get(pub)?.authed) return true;
      if (!this._sidOf(pub) && this.k.p2p.signal && this.k.p2p.signal.euss) {
        const info = await this.k.trust.peerInfo(pub).catch(() => null);
        const tid = (info && info.traceid) || "";
        if (tid) this.k.p2p.connectTidPub(tid, pub, 8000).catch(() => null);
      }
      return true;
    }
    readCaps(pub) { return this._readCaps(pub || this.k.id.pubHex); }
    policyOf(pub) { return this._peerPolicy.get(pub) || null; }
    /**
     * Install peer stance into _peerPolicy. Used by greet.hi (diplomacy, no dwell) and by
     * port.policy (covenant round that may open jobs). Same store, two frames — do not
     * collapse them; greet never carries rosters, meetings do.
     */
    applyPolicy(peer, policy) { return this._applyPeerPolicy(peer, policy); }
    skipPeer(pub) { return this._skipPeer(pub); }
    async noteNeed(hash, path, pub) {
      const key = Array.isArray(path) ? path.join("\n") : String(path || "");
      if (pub) {
        this._noteHashPeer(hash, pub, key);
        await this._readCaps(pub).catch(() => null);
        // Covenant before _planNeed: holder note must not race noticePeer install.
        await this.noticePeer(pub).catch(() => null);
      }
      this._registerNeedHash(hash, key);
    }
    async needStatus() {
      await this._ensureNeeds();
      const items = [];
      for (const e of this._needs.values()) {
        const hashes = [];
        for (const [h, m] of this._needHashes) {
          if (m.path === e.path || (e.subtree && (m.path === e.path || m.path.startsWith(e.path + "\n")))) {
            const prog = await this.k.blobs.progress(h);
            const { waiting } = await this.resolveCarry(h);
            hashes.push(Object.assign({ path: m.path, waiting: [...new Set(waiting.map((w) => w.kind))] }, prog || { hash: h, pct: 0 }));
          }
        }
        // Also surface partials under need even before hash registered this session
        items.push({ path: e.path, subtree: e.subtree, hashes });
      }
      const partials = await this.k.blobs.allPartials();
      return { needs: items, partials, jobs: this._jobs.size };
    }

    _noteHashPeer(hash, peerPub, contentPath, sid) {
      if (!hash || !peerPub) return;
      let set = this._hashPeers.get(hash);
      if (!set) { set = new Set(); this._hashPeers.set(hash, set); }
      set.add(peerPub);
      if (sid && this._isSelf(peerPub)) {
        let sset = this._hashSids.get(hash);
        if (!sset) { sset = new Set(); this._hashSids.set(hash, sset); }
        sset.add(sid);
      }
      if (contentPath) this._hashPaths.set(hash, contentPath);
      this.sched.wake(hash);
    }
    _noteClaimScope(claim, supplierPolicy) {
      if (!claim || !claim.hash) return;
      const tag = (claim.pub && claim.pub !== this.k.id.pubHex && supplierPolicy)
        ? (window.LT.tagAtPolicy || (() => null))(supplierPolicy, claim.path)
        : null;
      if (tag) {
        this._hashScope.set(claim.hash, tag);
        if (claim.meta) this._hashScope.set(claim.meta, tag);
      }
    }
    async _scopeTagForServe(hash, contentPath, claimPub) {
      let tag = this._hashScope.get(hash);
      if (tag) return tag;
      if (!claimPub || claimPub === this.k.id.pubHex) {
        const segs = String(contentPath || "").split("\n").filter(Boolean);
        const pt = await this.k.trust.pathTagsFor(segs);
        tag = (pt && !pt.cut && pt.collapsed && pt.collapsed.tag) || null;
      } else {
        const pol = this._peerPolicy.get(claimPub);
        tag = (window.LT.tagAtPolicy || (() => null))(pol, contentPath);
      }
      if (tag) this._hashScope.set(hash, tag);
      return tag || null;
    }
    /** Radio-class links name hashes; bodies come by carry sources, never down the link itself. */
    _claimsOnly(peer) { return !!(peer && peer.dc && peer.dc.claimsOnly); }
    /** A job whose raw row runs slower than its claims row pulls bodies only when that clock is due. */
    _rawDue(j) {
      if (!j.blobFreq) return true;
      const key = j.peer + "\0" + j.path;
      const at = this._rawAt.get(key) || 0;
      if (U.now() - at < j.blobFreq * 1000) return false;
      this._rawAt.set(key, U.now());
      return true;
    }
    _prunePathNeeds(path, keepHashes) {
      if (!path || !this._needHashes.size) return;
      for (const [h, m] of [...this._needHashes.entries()]) {
        if ((m.path || this._hashPaths.get(h) || "") !== path) continue;
        if (keepHashes && keepHashes.has(h)) continue;
        this._dropNeedHash(h);
        this._stripePlan.delete(h);
      }
    }
    _registerNeedHash(hash, contentPath, hint) {
      if (!hash) return;
      const path = contentPath || this._hashPaths.get(hash) || "";
      const was = this._needHashes.get(hash);
      const h = hint || {};
      if (was && was.path && was.path !== path) {
        const prevN = (this._needPathRefs.get(was.path) || 0) - 1;
        if (prevN > 0) this._needPathRefs.set(was.path, prevN);
        else this._needPathRefs.delete(was.path);
      }
      if ((!was || was.path !== path) && path) {
        this._needPathRefs.set(path, (this._needPathRefs.get(path) || 0) + 1);
      }
      this._needHashes.set(hash, { path, subtree: false, ts: h.ts || (was && was.ts) || 0, meta: !!(h.meta || (was && was.meta)) });
      this.k.local.addNeedHash(hash, path, false).catch(() => null);
      if (!was) this._preempt(this.sched.clsOf(hash));
    }

    start() {
      if (this.running) return;
      this.running = true;
      this._ensureNeeds().catch(() => {});
      const n = this.k.config.portThreads || 2;
      for (let i = 0; i < n; i++) this._wheel(i);
      this._measureCapacity().catch(() => {});
      clearInterval(this._capT);
      this._capT = setInterval(() => this._measureCapacity().catch(() => {}), CAPACITY_MS);
      this._log(`port started (visitWorkers=${n} sendSlots=${this._sendLimit()})`);
      this._readCaps(this.k.id.pubHex).catch(() => {});
      // Self caps are derived from config; re-read when caps part changes.
      if (this._capsWatchOff) { this._capsWatchOff(); this._capsWatchOff = null; }
      try {
        const cfgPath = this.k.trust.configPartPath("caps");
        this._capsWatchOff = this.k.db.watch(cfgPath, () => {
          this._readCaps(this.k.id.pubHex).catch(() => {});
        });
      } catch { /* ignore */ }
    }
    stop() {
      this.running = false;
      clearInterval(this._capT);
      clearTimeout(this._instT);
      this._log("port stopped");
      if (this._capsWatchOff) {
        this._capsWatchOff();
        this._capsWatchOff = null;
      }
    }

    /**
     * Local stance moved (trust.onStance). Respect boundary: only live authed sessions
     * get an immediate port.policy body; we never broadcast to strangers.
     * DO NOT REGRESS the nextDue pull — without it, offline-but-tagged peers keep a stale
     * due (e.g. +30d after a miss) and never learn the new freq until a manual nudge.
     * Greet.pushTerms covers authed known peers outside a Port session.
     */
    _pushTerms() {
      const now = U.now();
      const sent = new Set();
      for (const s of this._sessions.values()) {
        if (!s.done && s.peer && s.peer.authed) {
          sent.add(s.peer.pub);
          this._sendPolicy(s.peer).catch(() => {});
        }
      }
      if (this.k && this.k.p2p && this.k.p2p.byPub) {
        for (const [pub, peer] of this.k.p2p.byPub) {
          if (sent.has(pub) || !peer || !peer.authed || !this._tagged.has(pub)) continue;
          this._sendPolicy(peer, { full: true }).catch(() => {});
        }
      }
      this._probeAt.clear();
      for (const j of this._jobs.values()) j.nextDue = Math.min(j.nextDue, now);
    }

    async _wheel(visitWorker) {
      while (this.running) {
        await this._seedTaggedPresence().catch(() => {}); // rules on their way to a new device: this turn sends nobody anything, the next one asks again
        if (!this.running) return;
        // Fan need across needParallel holders（多源並開）
        if (visitWorker === 0 && this._needHashes.size) {
          if (!this._planBusy) {
            this._planBusy = this._planNeed({ wheel: true }).catch(() => false)
              .finally(() => { this._planBusy = null; });
          }
          const handled = await Promise.race([this._planBusy, U.sleep(PLAN_WAIT_MS)]);
          if (!this.running) return;
          if (handled === true) { await U.sleep(500); continue; }
        }
        if (!this.running) return;
        const job = this._pickJob();
        if (!job) {
          const probe = this._pickProbe();
          if (!probe) { await U.sleep(1500); continue; }
          await this._runVisit(probe, null, visitWorker);
          await U.sleep(400); // probe cooldown — never spin
          continue;
        }
        await this._runVisit({ pub: job.peer, sid: job._sid || this._sidOf(job.peer) }, job, visitWorker);
        await U.sleep(50); // yield between visits
      }
    }

    _sidOf(pub) {
      const sticky = this.k.p2p.byPub.get(pub);
      if (sticky && sticky.authed) return sticky.sid;
      const p = this.k.p2p.listPresence().find((x) => x.pub === pub);
      return p && p.sid;
    }

    _banned(pub) {
      const b = this._blacklist.get(pub);
      if (!b) return false;
      if (b.until && U.now() < b.until) return true;
      if (b.until && U.now() >= b.until) this._blacklist.delete(pub);
      return false;
    }
    _strike(pub, why) {
      if (this._isSelf(pub)) return;
      if (!this._peerKnown(pub)) {
        this._log(`no-strike (unknown law) ${pub.slice(0, 8)}: ${why}`);
        return;
      }
      const b = this._blacklist.get(pub) || { strikes: 0, until: 0 };
      b.strikes++;
      this._log(`strike ${pub.slice(0, 8)} (${b.strikes}): ${why}`);
      if (b.strikes >= VIOLATIONS_BAN) {
        b.until = U.now() + 30 * 60 * 1000;
        this.stats.banned++;
        this._log(`ban ${pub.slice(0, 8)} 30m`);
      }
      this._blacklist.set(pub, b);
    }

    _selfMeshOn() { return !!this.k.config.selfMesh; }
    _isSelf(pub) { return pub && pub === this.k.id.pubHex; }
    _skipPeer(pub) {
      if (!pub || this._banned(pub)) return true;
      if (this._isSelf(pub) && !this._selfMeshOn()) return true;
      // Denied peers are skipped unless a system-derived tag (e.g. bond) grants narrow path-law sync.
      if (this.k.p2p._denyDirect && this.k.p2p._denyDirect.has(pub) && !(this.k.trust && this.k.trust.hasSystemTag && this.k.trust.hasSystemTag(pub))) return true;
      return false;
    }

    async _seedTaggedPresence() {
      const wasRunning = this.running;
      let pubs;
      try { pubs = new Set(await this.k.trust.taggedPubs()); } catch { return; }
      if (wasRunning && !this.running) return;
      // everyone = passive guest service — no proactive dial (no peer list to initiate)
      this._tagged = pubs;
      const now = U.now();
      for (const pub of pubs) {
        if (this._skipPeer(pub)) continue;
        if (this._peerKnown(pub)) continue;
        if (![...this._jobs.values()].some((j) => j.peer === pub)) {
          const st = await this._myStance(pub);
          if (wasRunning && !this.running) return;
          await this._installJobs(pub, st.policy, null);
          if (wasRunning && !this.running) return;
        }
        // Discover must not stall the only visit worker (iOS: 1 thread).
        if (!this._sidOf(pub) && this.k.p2p.signal && this.k.p2p.signal.euss) {
          const last = this._discoverAt.get(pub) || 0;
          if (now - last < 12000) continue;
          this._discoverAt.set(pub, now);
          this.k.trust.peerInfo(pub).then((info) => {
            const tid = (info && info.traceid) || "";
            if (!tid || this._busy.has(pub) || this._sidOf(pub)) return;
            this.k.p2p.listByTraceid(tid, 2000).catch(() => {});
            this.k.p2p.connectTidPub(tid, pub, 5000).catch(() => null);
          }).catch(() => {});
        }
      }
      if (this._selfMeshOn()) {
        const me = this.k.id.pubHex;
        const sids = new Set();
        for (const p of this.k.p2p.listPresence()) if (p.pub === me && p.sid) sids.add(p.sid);
        for (const p of this._selfAuthedPeers()) if (p.sid) sids.add(p.sid);
        if (sids.size) {
          if (![...this._jobs.values()].some((j) => j.peer === me)) {
            await this._installJobs(me, (await this._myStance(me)).policy, null);
          }
          for (const sid of sids) {
            if (!this._selfDue.has(sid)) this._selfDue.set(sid, 0);
          }
        }
      } else if (this.k && this.k.id) {
        this.dropPeerJobs(this.k.id.pubHex);
      }
    }

    _pickSelfSid(now) {
      if (!this._selfMeshOn()) return null;
      const me = this.k.id.pubHex;
      const cands = new Set();
      for (const p of this._selfAuthedPeers()) if (p.sid) cands.add(p.sid);
      for (const p of this.k.p2p.listPresence()) if (p.pub === me && p.sid) cands.add(p.sid);
      let bestSid = null, bestDue = Infinity;
      for (const sid of cands) {
        const sk = this._sessKey(me, sid);
        if (this._busy.has(sk)) continue;
        const live = this._sessions.get(sk);
        if (live && !live.done) continue;
        const due = this._selfDue.has(sid) ? this._selfDue.get(sid) : 0;
        if (due <= now && due < bestDue) { bestDue = due; bestSid = sid; }
      }
      return bestSid;
    }

    _pickJob() {
      const now = U.now();
      let best = null;
      const selfSid = this._pickSelfSid(now);
      for (const j of this._jobs.values()) {
        if (this._isSelf(j.peer)) {
          if (!selfSid) continue;
        } else {
          if (j.nextDue > now) continue;
        }
        const sk = this._isSelf(j.peer) ? this._sessKey(j.peer, selfSid) : j.peer;
        if (this._skipPeer(j.peer) || this._busy.has(sk)) continue;
        // Do NOT require prior auth/sid: tagged peers get jobs before EUSS dial.
        // Skipping them deadlocks with _pickProbe (which also skips peers that already have jobs).
        // _runVisit dials via connectTidPub when needed.
        const live = this._sessions.get(sk);
        if (live && !live.done) continue; // pipe owns this peer until dwell ends
        const connected = this._isSelf(j.peer)
          ? !!selfSid
          : !!(this._sidOf(j.peer) || this._sticky.has(j.peer) || this.k.p2p.byPub.get(j.peer)?.authed);
        const needBoost = this._needHashes.size && this._peerHoldsNeed(j.peer) ? 1 : 0;
        const connBoost = connected ? 1 : 0;
        const pick = this._isSelf(j.peer) ? Object.assign({}, j, { _sid: selfSid }) : j;
        if (!best) { best = pick; best._needBoost = needBoost; best._connBoost = connBoost; continue; }
        const bb = best._needBoost || 0;
        if (needBoost !== bb) {
          if (needBoost > bb) { best = pick; best._needBoost = needBoost; best._connBoost = connBoost; }
          continue;
        }
        const cb = best._connBoost || 0;
        if (connBoost !== cb) {
          if (connBoost > cb) { best = pick; best._needBoost = needBoost; best._connBoost = connBoost; }
          continue;
        }
        if (j.nextDue < best.nextDue || (j.nextDue === best.nextDue && j.canReq && !best.canReq)) {
          best = pick; best._needBoost = needBoost; best._connBoost = connBoost;
        }
      }
      const g = this._groups();
      if (g && best) {
        const due = [];
        for (const j of this._jobs.values()) {
          if (j.nextDue > now || this._skipPeer(j.peer) || this._busy.has(j.peer)) continue;
          const liveJ = this._sessions.get(j.peer);
          if (liveJ && !liveJ.done) continue;
          due.push(j);
        }
        if (due.length > 1) {
          const pub = g.pickPeer(due.map((j) => j.peer));
          const chosen = due.find((j) => j.peer === pub);
          if (chosen) return chosen;
        }
      }
      return best;
    }

    _pickProbe() {
      const busy = this._busy;
      const now = U.now();
      const cands = this.k.p2p.listPresence().filter((p) =>
        !busy.has(p.pub) && !this._skipPeer(p.pub) && (now - (this._probeAt.get(p.pub) || 0) > 3000));
      if (!cands.length) return null;
      cands.sort((a, b) => (this._probeAt.get(a.pub) || 0) - (this._probeAt.get(b.pub) || 0));
      for (const p of cands) {
        // Jobs own the covenant clock — never probe-bypass freq.
        if ([...this._jobs.values()].some((j) => j.peer === p.pub)) continue;
        const meshMate = this._selfMeshOn() && this._isSelf(p.pub);
        // Known-but-jobless peers are not probed: the greet already told us their stance,
        // and it produced nothing to meet about. Dialling them would be pure noise.
        if (this._tagged.has(p.pub) || meshMate) {
          this._probeAt.set(p.pub, now);
          return p;
        }
      }
      return null;
    }

    async _runVisit(target, focusJob, threadN) {
      if (!target || !target.pub) return;
      const sk0 = this._sessKey(target.pub, target.sid);
      if (this._busy.has(sk0)) return;
      if (this._skipPeer(target.pub)) return;
      const gCap = this._groups();
      const cap = gCap ? gCap.maxSessions() : 0;
      if (cap > 0 && !this._sessions.has(sk0)) {
        let n = 0;
        for (const s of this._sessions.values()) if (s && !s.done) n++;
        if (n >= cap) return;
      }
      // Sticky DC already filling — do not re-enter
      const live = this._sessions.get(sk0);
      if (live && !live.done && (live.stream || live.pumping || live.wanting)) return;

      this._busy.add(sk0);
      try {
        let peer = this._findPeer(target.pub, target.sid);
        if (!peer || !peer.authed) {
          let sid = target.sid || this._sidOf(target.pub);
          if (!sid && this.k.p2p.signal && this.k.p2p.signal.euss) {
            const info = await this.k.trust.peerInfo(target.pub);
            const tid = info.traceid || "";
            if (tid) {
              peer = await this.k.p2p.connectTidPub(tid, target.pub, 8000);
              sid = peer && peer.sid;
            }
          }
          if (!peer || !peer.authed) {
            if (!sid) {
              this._holderMiss(target.pub);
              return;
            }
            peer = await this.k.p2p.connect(sid, 8000);
          }
        }
        if (!peer || !peer.authed) {
          this._holderMiss(target.pub);
          return;
        }

        // Reuse open session on sticky DC; re-send policy if roster/path-law changed
        const sk = this._sessKey(peer);
        let s = this._sessions.get(sk);
        if (s && s.done) { this._sessions.delete(sk); s = null; }
        // Policy miss: force full body (hash-only would leave both sides on ghost terms).
        const policyMiss = this._peerNeedsPolicy(peer.pub);
        if (policyMiss) this._sentPolicySig.delete(sk);
        if (!s) {
          this.stats.rounds++;
          this._log(`pipe#${threadN} ${peer.traceid || peer.pub.slice(0, 8)}${focusJob ? " @" + focusJob.path : ""}`);
          s = this._session(peer, true);
          await this._sendPolicy(peer, policyMiss ? { full: true } : {});
          this._readCaps(peer.pub).catch(() => {});
        } else {
          // Terms first, work second, in that order on one ordered channel — the peer
          // installs the new baseline before it reads the request that depends on it,
          // so consensus costs a frame rather than a whole round trip.
          await this._sendPolicy(peer, policyMiss ? { full: true } : {});
          await this._work(peer, s);
        }
        if (!s.done) await new Promise((r) => s.waiters.push(r));
      } catch (e) {
        this._log(`pipe#${threadN} err: ${e.message}`);
      } finally {
        this._busy.delete(sk0);
      }
    }

    /** What a pass does once the terms are settled: fill a known need, else pull what is due. */
    async _work(peer, s) {
      if (this._needHashes.size && this._peerHoldsNeed(peer.pub)) {
        s.stream = this._isStream(s, peer.pub);
        await this._pumpWant(peer, s);
      } else {
        await this._pullDue(peer, s);
      }
    }

    _session(peer, asInitiator) {
      const sk = this._sessKey(peer);
      let s = this._sessions.get(sk);
      if (s && !s.done) return s;
      if (s && s.done) this._sessions.delete(sk);
      const base = this._peerDwell(peer.pub);
      const dwell = (this._needHashes.size && this._peerHoldsNeed(peer.pub))
        ? Math.min(base, 12000) : base;
      s = {
        peer, sk, initiator: !!asInitiator, done: false, gotPolicy: false, sentPolicy: false,
        rx: new Map(), dwell, waiters: [], gotBytes: 0, stream: false, pumping: false, wanting: null,
      };
      this._sessions.set(sk, s);
      s.timer = setTimeout(() => this._end(peer), Math.max(0, dwell));
      return s;
    }
    _end(peer, opts = {}) {
      const sk = this._sessKey(peer);
      const s = this._sessions.get(sk);
      if (!s || s.done) return;
      s.done = true;
      clearTimeout(s.timer);
      this._settleWants(peer, s);
      if (!opts.silent) {
        try { peer.send({ t: "port.bye" }); } catch {}
      }
      this._sessions.delete(sk);
      // Meeting over → schedule next by covenant freq (initiator or dwell timeout).
      if (s.initiator && !opts.keepDue) this._scheduleNext(peer.pub, s, peer.sid);
      const keep = [...this._jobs.values()].some((j) =>
        j.peer === peer.pub && j.freq > 0 && j.freq * 1000 <= s.dwell);
      if (keep) this._sticky.add(peer.pub);
      else this._sticky.delete(peer.pub);
      // Only the meeting stance carries rosters — a greet cannot, so this is the first
      // moment his circle is actually on hand to derive relations from.
      const settled = [...this._jobs.values()].some((j) => j.peer === peer.pub && j.trust)
        ? this.k.trust.propagate(peer.pub, this.policyOf(peer.pub)).catch(() => null)
        : Promise.resolve(null);
      settled.finally(() => { for (const w of s.waiters.splice(0)) w(); });
    }

    /** Freq clocks the *next* meeting after this one ends. Every job with this peer advances — leftover due=0 jobs must not spin. */
    _scheduleNext(peerPub, s, sid) {
      const now = U.now();
      if (this._isSelf(peerPub) && sid) {
        if (this._needHashes.size > 0) {
          const prev = this._selfMissBackoff.get(sid) || 200;
          this._selfDue.set(sid, now + prev);
          this._selfMissBackoff.set(sid, Math.min(4000, Math.round(prev * 1.6)));
        } else {
          this._selfMissBackoff.delete(sid);
          this._selfDue.set(sid, now + SELF_FREQ * 1000);
        }
      }
      for (const j of this._jobs.values()) {
        if (j.peer !== peerPub || !j.canReq) continue;
        const floor = this._jobIntervalMs(peerPub, j.path, "req") || this._dwell();
        const law = Math.max((j.freq | 0) * 1000, floor);
        const wait = this.pace ? this.pace.wait(j, law) : law;
        j.nextDue = Math.max(j.nextDue, now + wait);
      }
    }

    /**
     * My meeting stance, rosters included, cached against the trust epoch.
     * For own devices (selfMesh): small signed-fact roots (contact, profile, activity, key) travel
     * with bodies (D); large-byte roots (hub, store, topic) travel catalog-first (L, bodies on demand).
     * Catch-up clock is SELF_FREQ while port.live delivers writes in < 2s with near-zero idle traffic.
     */
    async _myStance(peerPub) {
      if (!this._isSelf(peerPub)) {
        return this.k.trust.stanceFor(peerPub, this._pipe(), { rosters: true });
      }
      const pipe = this._pipe();
      const pipeSig = U.canon(pipe);
      const ep = this.k.trust.stanceEpoch;
      if (this._selfStanceCache && this._selfStanceCache.ep === ep && this._selfStanceCache.pipeSig === pipeSig) {
        return this._selfStanceCache.res;
      }
      const base = await this.k.trust.stanceFor(peerPub, pipe, { rosters: true });
      const paths = (base.policy.paths || []).map((e) => {
        const xfer = SELF_CATALOG_ROOTS.has(e.path) ? "L" : "D";
        const freq = SELF_FREQ;
        return {
          path: e.path, mode: "E", freq, xfer, audit: "O", tag: "self",
          raw: `E:${freq}:${xfer}:O:self`,
        };
      });
      const policy = Object.assign({}, base.policy, { paths });
      const sig = U.hex(await U.sha256(U.utf8(U.canon(policy))));
      const res = { policy, sig };
      this._selfStanceCache = { ep, pipeSig, res };
      return res;
    }

    /**
     * Open every meeting with the hash of my terms, and spend bytes on the body only when
     * this peer is not already holding that exact hash. The remembered hash outlives the
     * session, so a sticky pair that meets every few seconds stops re-sending an identical
     * policy forever. If the peer disagrees it answers port.policyask and we send in full,
     * which is what makes a dropped push heal itself instead of leaving the pair desynced.
     */
    async _sendPolicy(peer, opts = {}) {
      const sk = this._sessKey(peer);
      const s = this._sessions.get(sk);
      if (!s) return false;
      const { policy, sig } = await this._myStance(peer.pub);
      const fresh = !!opts.full || this._sentPolicySig.get(sk) !== sig;
      // live is outside the stance hash: a budget change must not look like a new covenant.
      let liveN = this.live ? this.live.advertise() : null;
      const gLive = this._groups();
      if (gLive && liveN != null) liveN = gLive.liveAdvertised(peer.pub, liveN);
      const sameLive = liveN == null || s.liveN === liveN;
      if (!fresh && s.sentPolicy && s.policySig === sig && sameLive) return false;
      s.sentPolicy = true;
      s.policySig = sig;
      const frame = { t: "port.policy", sig, policy: fresh ? policy : undefined, claims: [], fin: true };
      if (liveN != null) frame.live = liveN;
      const sent = peer.send(frame);
      // A body that never left must not be remembered as delivered.
      if (sent === false) { s.sentPolicy = false; return false; }
      if (liveN != null) s.liveN = liveN;
      if (fresh) this._rememberPolicySig(sk, sig);
      return fresh;
    }
    _rememberPolicySig(pub, sig) {
      if (this._sentPolicySig.size >= POLICY_SIG_MAX && !this._sentPolicySig.has(pub)) {
        this._sentPolicySig.delete(this._sentPolicySig.keys().next().value);
      }
      this._sentPolicySig.set(pub, sig);
    }

    dropPeerJobs(peerPub) {
      if (!peerPub) return;
      for (const [k, j] of this._jobs) if (j.peer === peerPub) this._jobs.delete(k);
      this._jobsByPeer.delete(peerPub);
    }

    async _installJobs(peerPub, mine, theirs) {
      if (this._skipPeer(peerPub)) { this.dropPeerJobs(peerPub); return []; }
      const jobs = this.k.trust.consensusJobs(mine, theirs);
      const now = U.now();
      // Snapshot first — delete-then-get was always wiping nextDue → visit storms.
      const old = new Map();
      for (const [k, j] of this._jobs) if (j.peer === peerPub) old.set(k, j);
      // DO NOT keep month-long nextDue when peer policy was dropped but jobs were known.
      const policyMiss = !theirs && [...old.values()].some((j) => j.known);
      for (const k of old.keys()) this._jobs.delete(k);
      const stored = [];
      for (const j of jobs) {
        const key = this._jobKey(peerPub, j.id);
        const prev = old.get(key);
        let nextDue = now;
        if (policyMiss) nextDue = now;
        else if (prev) {
          if (prev.freq === j.freq) nextDue = prev.nextDue ?? now;
          else nextDue = Math.min(prev.nextDue ?? now, now + Math.max(0, j.freq | 0) * 1000);
        }
        const row = Object.assign({}, j, { peer: peerPub, nextDue });
        this._jobs.set(key, row);
        stored.push(row);
      }
      if (stored.length) this._jobsByPeer.set(peerPub, stored);
      else this._jobsByPeer.delete(peerPub);
      return jobs;
    }

    /**
     * greet and meetings hash different payloads of the same stance (greet omits rosters),
     * so each records its hash under its own field and carries the other one forward —
     * otherwise alternating the two would make each invalidate the other's cache.
     */
    async _applyPeerPolicy(peer, policy, msig) {
      const prev = this._peerPolicy.get(peer.pub);
      policy._seen = U.now();
      policy._known = true;
      policy.pipe = LT.normPipe(policy.pipe);
      // A greet stance is roster-free by design. Letting it inherit the meeting hash would
      // freeze that gap in place — the next meeting would see a match and never resend the
      // rosters R-audit needs. Drop the hash instead and pay one full exchange to restore.
      if (msig) policy._msig = msig;
      else if (prev && prev._msig && !(prev.rosters && !policy.rosters)) policy._msig = prev._msig;
      if (!policy._sig && prev && prev._sig) policy._sig = prev._sig;
      // live is outside the stance. A greet replaces the policy and does not carry it.
      if ((policy.live == null || policy.live === "") && prev && prev.live != null && prev.live !== "") policy.live = prev.live;
      this._peerPolicy.set(peer.pub, policy);
      this._noteCaps(peer.pub, policy.pipe.caps);
      return this._installJobs(peer.pub, (await this._myStance(peer.pub)).policy, policy);
    }

    /**
     * A peer told us its caps. This is what lets relay discovery work without
     * first syncing the peer's whole contact subtree — but it is unsigned, so the signed
     * copy under contact/<them>/config/caps still wins whenever we actually hold it.
     */
    _noteCaps(pub, caps) {
      if (!caps) return;
      const have = this._capsCache.get(pub);
      if (have && have.src === "signed") return;
      this._capsCache.set(pub, Object.assign({}, LT.normCaps(caps), { ts: U.now(), src: "peer" }));
    }

    _floorWait(interval) {
      if (interval <= 0) return 0;
      const g = Math.min(this._grace(), interval >> 1);
      return interval - g;
    }
    /**
     * The deepest job covering `path` sets its clock — the same nearest-ancestor rule the
     * path-law itself resolves by. A coarse root job (profile, daily) must not slow a more
     * specific law beneath it (a chat thread at seconds). "Slower side wins" is the
     * two-peer negotiation inside one job's freq, already folded in there.
     */
    _jobIntervalMs(peerPub, path, side) {
      let best = null;
      for (const j of this._jobs.values()) {
        if (j.peer !== peerPub) continue;
        if (side === "req" ? !j.canReq : !j.canSup) continue;
        if (path !== j.path && !path.startsWith(j.path + "\n")) continue;
        if (!best || j.path.length > best.path.length) best = j;
      }
      if (!best) return 0;
      const freq = best.freq | 0;
      return freq > 0 ? freq * 1000 : this._dwell();
    }
    /** Group weights. Null unless the operator turned the scheduler on. Does not touch path laws. */
    _groups() {
      const g = this.k && this.k.groups;
      if (!g || typeof g.enabled !== "function" || !g.enabled()) return null;
      return g;
    }
    _byteOk(dir, n) {
      const g = this._groups();
      if (!g || typeof g.allowBytes !== "function") return true;
      return g.allowBytes(dir, n | 0);
    }
    _upCapOk(n) {
      if (!this._byteOk("up", n)) return false;
      const kbps = this.k.config.uplinkKbpsEst | 0;
      if (kbps <= 0) return true;
      const now = U.now();
      if (!this._upWindow || now - this._upWindow.t >= 1000) this._upWindow = { t: now, n: 0 };
      const cap = Math.floor(kbps * 1000 / 8);
      if (this._upWindow.n + n > cap) return false;
      this._upWindow.n += n;
      return true;
    }
    async _shareHubOk(hash, contentPath) {
      if (!this._sharePublic()) return false;
      const p = String(contentPath || "");
      if (p !== "hub" && !p.startsWith("hub\n")) return false;
      if (p.split("\n").some((s) => s.startsWith("."))) return false;
      if (!(await this.k.blobs.has(hash))) return false;
      const tags = await this.k.trust.pathTagsFor(p.split("\n")).catch(() => null);
      const tag = tags && tags.collapsed && tags.collapsed.tag;
      return !!(LT.isEveryone && LT.isEveryone(tag));
    }
    _storeOk(n) {
      const g = this._groups();
      if (!g || typeof g.allowStore !== "function") return true;
      return g.allowStore(n | 0);
    }
    _allowServe(peerPub, path, sid) {
      const sk = this._sessKey(peerPub, sid);
      const live = this._sessions.get(sk) || this._sessions.get(peerPub);
      // Inside a meeting: fill DC — freq only gates the *next* meeting, not piece batches.
      if (live && !live.done) return true;
      const gap = this._floorWait(this._jobIntervalMs(peerPub, path, "sup") || 0);
      const due = gap <= 0 || U.now() >= (this._lastServe.get(this._pathKey(sk, path)) || 0) + gap;
      if (!due) return false;
      const g = this._groups();
      if (!g) return true;
      return g.admit(peerPub);
    }

    async _waitServe(peerPub, path, sid) {
      for (let i = 0; i < 40; i++) {
        if (this._allowServe(peerPub, path, sid)) return true;
        await U.sleep(16);
      }
      return this._allowServe(peerPub, path, sid);
    }

    /** Next want batch on sticky DC（會見內續灌） */
    async _pumpWant(peer, s) {
      if (!s || s.done || s.pumping) return;
      s.pumping = true;
      try {
        const wants = await this._buildWants(peer.pub, [...this._needHashes.keys()], peer.sid);
        if (!wants.length) {
          // Other holders may still owe stripes — end meeting, do not demote this peer.
          if (this._needHashes.size || (s.gotBytes | 0) || (s.rxPaths && s.rxPaths.size))
            this._finishPull(peer, s);
          else { this._holderMiss(peer.pub); this._end(peer); }
          return;
        }
        this._sendWants(peer, s, wants);
      } finally {
        s.pumping = false;
      }
    }

    async _pullDue(peer, s) {
      if (!s.initiator) return;
      if (![...this._jobs.values()].some((j) => j.peer === peer.pub && j.known)) return;
      const now = U.now();
      const isSelf = this._isSelf(peer.pub);
      const sk = this._sessKey(peer);
      const selfDueAt = isSelf && peer.sid ? (this._selfDue.has(peer.sid) ? this._selfDue.get(peer.sid) : 0) : 0;
      const due = [...this._jobs.values()].filter((j) =>
        j.peer === peer.pub && (isSelf && peer.sid ? selfDueAt <= now : j.nextDue <= now));
      const pull = due.filter((j) => j.canReq);
      for (const j of due.filter((j) => !j.canReq)) {
        const floor = this._jobIntervalMs(peer.pub, j.path, "sup") || this._dwell();
        j.nextDue = now + floor;
      }
      const paths = [...new Set(pull.map((j) => j.path))];
      await this._ensureNeeds();
      for (const j of this._jobs.values()) {
        if (j.peer !== peer.pub || !j.canReq) continue;
        if ([...this._needs.values()].some((e) =>
          e.path === j.path || e.path.startsWith(j.path + "\n") || (e.subtree && j.path.startsWith(e.path + "\n"))))
          paths.push(j.path);
      }
      const uniqPaths = [...new Set(paths)];
      if (!uniqPaths.length) {
        if (this._needHashes.size && this._peerHoldsNeed(peer.pub, peer.sid)) {
          s.stream = this._isStream(s, peer.pub);
          await this._pumpWant(peer, s);
          return;
        }
        this._end(peer);
        return;
      }
      s.stream = this._isStream(s, peer.pub);
      const okPaths = [];
      for (const path of uniqPaths) {
        const interval = this._jobIntervalMs(peer.pub, path, "req");
        const last = this._lastPull.get(this._pathKey(sk, path)) || 0;
        const forced = this._pathCoversNeed(path) || (isSelf && peer.sid && selfDueAt === 0);
        // Need hashes: fill this meeting; freq schedules the next meeting only.
        if (forced) {
          okPaths.push(path);
          continue;
        }
        if (interval > 0 && now < last + this._floorWait(interval)) {
          for (const j of this._jobs.values()) {
            if (j.peer === peer.pub && j.canReq && j.path === path)
              j.nextDue = Math.max(j.nextDue, last + this._floorWait(interval));
          }
          continue;
        }
        okPaths.push(path);
      }
      if (!okPaths.length) {
        if (this._needHashes.size && this._peerHoldsNeed(peer.pub, peer.sid)) {
          s.stream = this._isStream(s, peer.pub);
          await this._pumpWant(peer, s);
          return;
        }
        this._end(peer);
        return;
      }
      // Attach compact per-root digest + cursor so converged peers transfer 0 claims and 0 bytes.
      const have = {};
      if (this.k.ledger && typeof this.k.ledger.rootDigest === "function") {
        for (const path of okPaths) {
          if (path.includes("\n")) continue;
          const dig = await this.k.ledger.rootDigest(path);
          const cur = this._rootCursor.get(sk + "\0" + path);
          have[path] = {
            count: dig.count, xor: dig.xor,
            epoch: cur ? cur.epoch : "", seq: cur ? cur.seq : 0,
          };
        }
      }
      peer.send({ t: "port.wantpaths", paths: okPaths, have });
      s.pulling = okPaths;
    }

    _enqueueSend(fn, peerPub) {
      const lim = this._sendLimit();
      if (lim <= 0) return false;
      if (this._sendActive >= lim && this._sendQ.length >= lim * 4) {
        this.stats.refused++;
        return false;
      }
      this._sendQ.push(peerPub ? { fn, pub: String(peerPub).toLowerCase(), at: U.now() } : fn);
      this._pumpSend();
      return true;
    }
    _pumpSend() {
      const lim = this._sendLimit();
      while (this._sendActive < lim && this._sendQ.length) {
        let job = this._sendQ[0];
        const g = this._groups();
        if (g && this._sendQ.some((x) => x && typeof x === "object" && x.fn)) {
          job = g.takeSend(this._sendQ);
          if (!job) job = this._sendQ.shift();
        } else {
          // Serving: who is near or in sight first; twenty seconds of waiting outweigh any distance.
          let best = 0, v = -1; const now = U.now();
          if (this.pace) this._sendQ.forEach((x, i) => { const w = x && x.pub ? this.pace.weight(x.pub) + (now - x.at) / 20000 : 2; if (w > v) { v = w; best = i; } });
          job = this._sendQ.splice(best, 1)[0];
        }
        const fn = typeof job === "function" ? job : job && job.fn;
        if (typeof fn !== "function") continue;
        this._sendActive++;
        Promise.resolve()
          .then(fn)
          .catch((e) => this._log("send err: " + e.message))
          .finally(() => { this._sendActive--; this._pumpSend(); });
      }
    }

    /** Stripe among needParallel holders（≥2 holder 才切條；單源全缺塊） */
    /**
     * A backlog can outlive us, so order matters more than speed. First what someone asked for,
     * then meta (tiny, and it is what makes a body findable at all), then the newest. Only the top
     * of the list is examined per meeting; the rest waits its turn without costing a lookup.
     */
    _wantRank(hash) {
      const m = this._needHashes.get(hash) || {};
      const p = m.path || this._hashPaths.get(hash) || "";
      let s = 0;
      if (this._pathNeeded(p)) s += 4e6;
      if (m.meta) s += 2e6;
      // Bytes follow the same circle as claims: what is near me, or in sight, before what is merely newer.
      if (this.pace) { const q = p.split("\n"); s += 1.9e6 * this.pace.weight(/^[0-9a-f]{64}$/.test(q[2] || "") ? q[2] : "-", p); }
      if (m.ts) s += Math.max(0, 1e6 - (U.now() - m.ts) / 60000);
      return s;
    }
    /**
     * One want round for this peer, in scheduler order, inside TICK_CHUNKS; every item names the
     * exact chunks it wants (≤ ITEM_CHUNKS), so the round ends at a known chunk and the next one
     * is planned afresh — that boundary is where higher classes take over.
     */
    async _buildWants(peerPub, candidateHashes, sid) {
      if (this._bwPeerOff() && !this._isSelf(peerPub)) return [];
      const sk = this._sessKey(peerPub, sid);
      const parallel = this._needParallel();
      const live = this._livePubs();
      const reach = (hash) => {
        const hs = [...(this._hashPeers.get(hash) || [])].filter((p) => p === peerPub || live.has(p));
        return hs.length ? hs : [peerPub];
      };
      const order = this.sched.order(candidateHashes, { peer: sk, accept: (h) => reach(h).includes(peerPub) });
      // Larger batches under single send slot = fewer wantdone RTTs, better 4G fill.
      const cap = Math.min(64, Math.max(8, (this._sendLimit() || 1) * 8));
      const wants = [];
      const downCap = this._bwCap("down");
      let budget = downCap > 0 ? Math.max(1, Math.min(TICK_CHUNKS, Math.floor((downCap * 0.15) / CHUNK) || 1)) : TICK_CHUNKS;
      let scanned = 0;
      for (const hash of order) {
        if (wants.length >= cap || budget <= 0 || scanned++ >= WANT_SCAN) break;
        if (await this.k.blobs.has(hash)) {
          this._dropNeedHash(hash);
          this._stripePlan.delete(hash);
          continue;
        }
        // Drop hashes superseded by newer claims so stale needs never stall convergence.
        const nhPath = this._needPath(hash);
        if (nhPath) {
          const curClaims = await this.k.ledger.at(nhPath.split("\n")).catch(() => null);
          if (Array.isArray(curClaims) && curClaims.length && !curClaims.some((c) => c.hash === hash || c.meta === hash)) {
            this._dropNeedHash(hash);
            this._stripePlan.delete(hash);
            continue;
          }
        }
        const prog = await this.k.blobs.progress(hash);
        // Team width = min(needParallel, reachable). Keep current peer on the team.
        let stripe = this._holderRank(reach(hash)).slice(0, Math.max(1, parallel));
        if (!stripe.includes(peerPub)) {
          stripe = this._holderRank([...stripe.slice(0, Math.max(0, parallel - 1)), peerPub]);
        }
        const stripeOn = parallel > 1 && stripe.length > 1;
        const lim = Math.min(ITEM_CHUNKS, budget);
        const only = [];
        if (!prog || !prog.total) {
          // First contact: only one peer probes total (avoid N× full blast).
          if (stripeOn && stripe[0] !== peerPub) continue;
          for (let i = 0; i < Math.min(FIRST_CHUNKS, lim); i++) only.push(i);
        } else {
          const have = new Set(prog.have || []);
          let missing = 0;
          for (let i = 0; i < prog.total && only.length < lim; i++) {
            if (have.has(i)) continue;
            missing++;
            if (!stripeOn || stripe[i % stripe.length] === peerPub) only.push(i);
          }
          if (!missing) {
            if ((await this.k.blobs.assemble(hash)) === hash) {
              this._landed(hash, prog.total * CHUNK);
              this._dropNeedHash(hash);
            } else this.sched.fail(hash, "corrupt");
            this._stripePlan.delete(hash);
            continue;
          }
          if (stripeOn) {
            const left = prog.total - have.size;
            this._stripePlan.set(hash, { key: stripe.join(","), total: prog.total,
              at: new Map(stripe.map((p) => [p, Math.ceil(left / stripe.length)])), ts: U.now() });
          }
        }
        if (!only.length) continue;
        budget -= only.length;
        wants.push({ hash, have: [], only });
      }
      return wants;
    }

    async _auditPipeClaim(peer, claim, dir) {
      const need = dir === "req" ? "canReq" : "canSup";
      const theirPolicy = this._peerPolicy.get(peer.pub) || null;
      const jobs = [...this._jobs.values()].filter((j) => j.peer === peer.pub && j[need]);
      for (const j of jobs) {
        if (!(claim.path === j.path || claim.path.startsWith(j.path + "\n"))) continue;
        const aud = await this.k.trust.auditClaim(claim, peer.pub, {
          dir, jobRoot: j.path, peerMode: j.theirMode || j.myMode || "E", job: j, theirPolicy,
        });
        if (aud.ok) return aud;
      }
      return { ok: false, reason: "no-job" };
    }

    /**
     * Frames from one peer are handled in the order they arrived. The channel already
     * delivers them in order, but the handlers are async, so a want could overtake the
     * policy that authorises it and be refused under terms that were already replaced.
     * One promise chain per peer is the cheapest way to make arrival order mean something.
     */
    _onFrame(peer, h, payload) {
      // Blob parts carry their own sequence number, so they own their ordering and must
      // not queue behind control frames — that is the whole throughput of the pipe.
      if (h && h.t === "port.blob") {
        return this._handleFrame(peer, h, payload).catch((e) => this._log(`frame port.blob: ${e.message}`));
      }
      const sk = this._sessKey(peer);
      const prev = this._frameQ.get(sk) || Promise.resolve();
      const next = prev
        .then(() => this._handleFrame(peer, h, payload))
        .catch((e) => this._log(`frame ${h && h.t}: ${e.message}`))
        .finally(() => { if (this._frameQ.get(sk) === next) this._frameQ.delete(sk); });
      this._frameQ.set(sk, next);
      return next;
    }

    async _handleFrame(peer, h, payload) {
      if (this._banned(peer.pub)) { try { peer.send({ t: "port.bye" }); } catch {} return; }
      const sk = this._sessKey(peer);
      // Bye must not open a fresh dwell — that was trapping both sides as responders.
      if (h.t === "port.bye") { this._end(peer, { silent: true }); return; }
      if (h.t === "port.halt") { this._haltEp.set(sk, (this._haltEp.get(sk) | 0) + 1); return; }
      // Live announce must not open a dwell. The receiver fetches the body on its own clock.
      if (h.t === "port.attn") { if (this.pace) this.pace.onShared(peer, h); return; }
      if (h.t === "port.live") {
        if (this.live) await this.live.ingest(peer, h, payload);
        return;
      }
      if (h.t === "port.live.ack") {
        if (this.live) this.live.onAck(peer, h);
        return;
      }
      const s = this._session(peer, false);

      if (h.t === "port.policy") {
        let advanced = false, body = false;
        if (h.fin) {
          const sig = String(h.sig || "");
          const cached = this._peerPolicy.get(peer.pub);
          if (h.policy) {
            const liveN = this._normLive(h.live);
            if (liveN != null) h.policy.live = liveN;
            s.jobs = await this._applyPeerPolicy(peer, h.policy, sig);
            advanced = true; body = true;
          } else if (sig && cached && cached._msig === sig) {
            // Same terms as last meeting: skip the body, still open this round's jobs.
            const liveN = this._normLive(h.live);
            if (liveN != null) cached.live = liveN;
            s.jobs = await this._installJobs(peer.pub, (await this._myStance(peer.pub)).policy, cached);
            advanced = true;
          } else if ((s.asks = (s.asks | 0) + 1) <= MAX_POLICY_ASK) {
            peer.send({ t: "port.policyask" });
          }
          if (advanced) {
            s.gotPolicy = true;
            // Only a new body makes a responder resend; a cache hit must not ping-pong.
            if (!s.initiator && body) s.sentPolicy = false;
            if (this.live) this.live.onPeerReady(peer);
          }
        }
        for (const c of h.claims || []) {
          if (!c.path || !this.k.trust.isDiplomacyPath(c.path)) {
            this._strike(peer.pub, "non-stance claim in policy");
            this.stats.rejected++;
            continue;
          }
          const aud = await this._auditPipeClaim(peer, c, "req");
          if (!aud.ok) { this.stats.rejected++; continue; }
          if (await this.k.ledger.merge(c)) this.stats.claimsIn++;
        }
        if (advanced) {
          await this._sendPolicy(peer);
          if (s.initiator && s.sentPolicy) await this._pullDue(peer, s);
        }
      } else if (h.t === "port.policyask") {
        // Bounded: a peer that keeps claiming it missed the body is not worth more rounds.
        if ((s.answers = (s.answers | 0) + 1) > MAX_POLICY_ASK) {
          this._strike(peer.pub, "policyask loop");
          return;
        }
        await this._sendPolicy(peer, { full: true });
      } else if (h.t === "port.wantpaths") {
        const allowed = new Set(
          [...this._jobs.values()].filter((j) => j.peer === peer.pub && j.canSup).map((j) => j.path)
        );
        if (!allowed.size) {
          await this._installJobs(peer.pub, (await this._myStance(peer.pub)).policy,
            this._peerPolicy.get(peer.pub) || null);
          for (const j of this._jobs.values()) if (j.peer === peer.pub && j.canSup) allowed.add(j.path);
        }
        const paths = [];
        for (const path of h.paths || []) {
          const supplyRoot = [...allowed].find((a) => path === a || path.startsWith(a + "\n"));
          if (!supplyRoot) { this._strike(peer.pub, "want path not in covenant: " + path); continue; }
          // Catalog (claims) is always allowed when in covenant; blob freq enforced on port.want.
          paths.push(supplyRoot);
        }
        if (!paths.length) return;
        const uniq = [...new Set(paths)];
        const isSelf = this._isSelf(peer.pub);
        const have = (h.have && typeof h.have === "object") ? h.have : {};
        const ok = this._enqueueSend(async () => {
          const claims = [];
          const cursors = {};
          const coverJobs = [...this._jobs.values()].filter((j) => j.peer === peer.pub && j.canSup);
          const hasDig = this.k.ledger && typeof this.k.ledger.rootDigest === "function";
          for (const path of uniq) {
            const hv = !path.includes("\n") && have[path] ? have[path] : null;
            const dig = hasDig && !path.includes("\n") ? await this.k.ledger.rootDigest(path) : null;
            if (dig) cursors[path] = { epoch: dig.epoch, seq: dig.seq, count: dig.count, xor: dig.xor };
            // Identical root digest -> zero claims to send.
            if (dig && hv && hv.count === dig.count && hv.xor === dig.xor) continue;
            // Same boot epoch with cursor -> delta claims only.
            if (dig && hv && hv.epoch && hv.epoch === dig.epoch && hv.seq > 0 && typeof this.k.ledger.sinceSeq === "function") {
              const delta = await this.k.ledger.sinceSeq(path, hv.seq);
              for (const c of delta) {
                if (!(c.path === path || c.path.startsWith(path + "\n"))) continue;
                if (isSelf || await this._serveClaimOk(peer.pub, c, coverJobs)) {
                  claims.push(c);
                  if (c.hash) this._hashPaths.set(c.hash, c.path);
                  if (c.meta) this._hashPaths.set(c.meta, c.path);
                }
              }
              continue;
            }
            await this.k.ledger.each(path, async (c) => {
              if (!(c.path === path || c.path.startsWith(path + "\n"))) return;
              // Head/tail ACL — never leak fenced subtrees (onlyme etc.). Own devices pass all roots.
              if (isSelf || await this._serveClaimOk(peer.pub, c, coverJobs)) {
                claims.push(c);
                if (c.hash) this._hashPaths.set(c.hash, c.path);
                if (c.meta) this._hashPaths.set(c.meta, c.path);
              }
            });
          }
          // Co-ship <path>/.cosign rules right beside any public path claims (even on delta syncs!)
          // and send .cosign claims FIRST in the batch so viewers see the rule with the path's claims.
          if (claims.length) {
            const seenSig = new Set(claims.map((c) => c && c.sig).filter(Boolean));
            const checkedCosign = new Set();
            const extraCosign = [];
            for (const c of claims) {
              const cp = String((c && c.path) || "");
              if (!cp || COSIGN_LEAF_RE.test(cp)) continue;
              if (!cp.startsWith("hub\n") && !cp.startsWith("topic\n") && !cp.startsWith("public\n")) continue;
              const nodeKey = cp + "\n.cosign";
              if (checkedCosign.has(nodeKey)) continue;
              checkedCosign.add(nodeKey);
              const cClaims = await this.k.ledger.at(nodeKey.split("\n")).catch(() => []);
              if (!cClaims.length) continue;
              // Prioritize signer's own .cosign claim, bounded to 8 per path so floods never bloat a pull.
              const prioritized = cClaims.filter((x) => x && x.hash).sort((a, b) => ((a.pub === c.pub ? 0 : 1) - (b.pub === c.pub ? 0 : 1)) || ((b.ts || 0) - (a.ts || 0))).slice(0, 8);
              for (const rc of prioritized) {
                const full = Object.assign({ path: nodeKey }, rc);
                if (seenSig.has(full.sig)) continue;
                if (isSelf || await this._serveClaimOk(peer.pub, full, coverJobs)) {
                  seenSig.add(full.sig);
                  extraCosign.push(full);
                  if (full.hash) this._hashPaths.set(full.hash, full.path);
                  if (full.meta) this._hashPaths.set(full.meta, full.path);
                }
              }
            }
            if (extraCosign.length) claims.unshift(...extraCosign);
            else if (!isSelf && claims.length > 1) {
              claims.sort((a, b) => (COSIGN_LEAF_RE.test(String(a.path || "")) ? 0 : 1) - (COSIGN_LEAF_RE.test(String(b.path || "")) ? 0 : 1));
            }
          }
          // Own-device priority: small core facts first, then .ask/.r/.round/.cosign, then catalog — newest first.
          if (isSelf && claims.length > 1) {
            const tierOf = (p) => {
              const i = p.indexOf("\n");
              const r = i === -1 ? p : p.slice(0, i);
              if (SELF_FACT_ROOTS.has(r)) return 0;
              if (SMALL_FACT_RE.test(p)) return 1;
              return 2;
            };
            claims.sort((a, b) => (tierOf(a.path) - tierOf(b.path)) || ((b.ts || 0) - (a.ts || 0)));
          }
          // Count what left the machine, not what we meant to send. A frame the channel
          // cannot carry (closed DC, or a bridge outbox already at its backpressure cap)
          // returns false; a counter that ignores that reports a delivery that never happened.
          const step = isSelf ? SELF_BATCH : BATCH;
          let out = 0;
          for (let i = 0; i < claims.length || i === 0; i += step) {
            const part = claims.slice(i, i + step);
            const fin = i + step >= claims.length;
            const frame = { t: "port.claims", claims: part, fin };
            if (claims.length) { frame.total = claims.length; frame.sent = out + part.length; }
            if (fin && Object.keys(cursors).length) frame.cursors = cursors;
            if (!peer.send(frame)) {
              this._log(`claims undeliverable to ${peer.pub.slice(0, 8)} (${part.length} held back)`);
              break;
            }
            out += part.length;
          }
          this.stats.claimsOut += out;
        }, peer.pub);
        if (!ok) peer.send({ t: "port.refuse", reason: "send-overload" });
      } else if (h.t === "port.claims") {
        if (!s.rawRoots) s.rawRoots = new Set(
          [...this._jobs.values()].filter((j) => j.peer === peer.pub && j.canReq && j.autoBlob && this._rawDue(j)).map((j) => j.path)
        );
        const batchList = h.claims || [];
        const total = Number(h.total) || 0;
        if (this._isSelf(peer.pub) && total > 0) {
          if (!s.syncTotal) {
            s.syncTotal = total;
            s.syncDone = 0;
            this._emitProgress({ active: true, phase: "claims", done: 0, total, pct: 0, usable: false, peer: sk });
          }
        }
        await this._ingestPipeClaims(peer, batchList, { session: s, autoRoots: s.rawRoots, hop: 0, fromKey: sk });
        if (this._isSelf(peer.pub) && s.syncTotal) {
          s.syncDone = Math.min(s.syncTotal, (s.syncDone || 0) + batchList.length);
          const pct = Math.min(100, Math.floor((s.syncDone * 100) / Math.max(1, s.syncTotal)));
          // Usable as soon as core fact roots (tier 0) + newest batch have arrived, or finished.
          const sawNonCore = batchList.some((c) => {
            const i = String(c.path || "").indexOf("\n");
            const r = i === -1 ? String(c.path || "") : String(c.path || "").slice(0, i);
            return !SELF_FACT_ROOTS.has(r);
          });
          const usable = !!(h.fin || sawNonCore || s.syncDone >= Math.min(SELF_BATCH, s.syncTotal));
          this._emitProgress({
            active: !h.fin, phase: h.fin ? "ready" : "claims",
            done: s.syncDone, total: s.syncTotal, pct, usable, peer: sk,
          });
        }
        if (h.fin && h.cursors && typeof h.cursors === "object") {
          for (const [root, cur] of Object.entries(h.cursors)) {
            if (cur && typeof cur === "object") this._rootCursor.set(sk + "\0" + root, cur);
          }
        }
        if (h.fin && s.initiator) {
          // Seed need-hashes from local ledger (claims may already be present from listen round).
          for (const e of this._needs.values()) {
            await this.k.ledger.each(e.path || "", async (c) => {
              if (!c.hash) return;
              if (!e.subtree && c.path !== e.path) return;
              if (e.subtree && c.path !== e.path && !c.path.startsWith(e.path + "\n")) return;
              this._noteHashPeer(c.hash, peer.pub, c.path, peer.sid);
              if (!(await this.k.blobs.has(c.hash))) this._registerNeedHash(c.hash, c.path);
            });
          }
          const cand = this._claimsOnly(peer) ? [] : [...this._needHashes.keys()];
          const wants = await this._buildWants(peer.pub, cand, peer.sid);
          if (!wants.length) { this._finishPull(peer, s); return; }
          s.stream = this._isStream(s, peer.pub);
          this._sendWants(peer, s, wants);
        } else if (h.fin && !s.initiator && this._needHashes.size && !this._claimsOnly(peer)) {
          const wants = await this._buildWants(peer.pub, [...this._needHashes.keys()], peer.sid);
          if (wants.length) this._sendWants(peer, s, wants);
        }
      } else if (h.t === "port.want") {
        const cover = [...this._jobs.values()].filter((j) => j.peer === peer.pub && j.canSup);
        const share = this._sharePublic() && !this._claimsOnly(peer);
        if (this._claimsOnly(peer) || (!cover.length && !share)) {
          peer.send({ t: "port.refuse", reason: "no-supply" });
          return;
        }
        const servePath = cover.length ? cover[0].path : "hub";
        if (cover.length && !this._allowServe(peer.pub, servePath, peer.sid)) {
          // Wait in send slot instead of refuse+strike storm
        }
        const list = h.wants || (h.hashes || []).map((hash) => ({ hash, have: [] }));
        const ep = this._haltEp.get(sk) | 0;
        const halted = () => (this._haltEp.get(sk) | 0) !== ep;
        const ok = this._enqueueSend(async () => {
          if (cover.length) await this._waitServe(peer.pub, servePath, peer.sid);
          let served = 0;
          let stalled = false;
          let cut = false;
          const roots = cover.length ? [...new Set(cover.map((j) => j.path))] : ["hub"];
          for (const w of list.slice(0, 64)) {
            if (halted()) { cut = true; break; }
            let contentPath = this._hashPaths.get(w.hash) || "";
            if (!contentPath) {
              for (const root of roots) {
                await this.k.ledger.each(root, (c) => {
                  if (contentPath) return;
                  if (c.hash === w.hash || c.meta === w.hash) contentPath = c.path;
                });
                if (contentPath) break;
              }
              if (contentPath) this._hashPaths.set(w.hash, contentPath);
            }
            const pubShare = !!(share && this._publicHashes && this._publicHashes.has(w.hash) && await this.k.blobs.has(w.hash));
            if (!contentPath && !pubShare) continue;
            let allowed = pubShare;
            if (!allowed && contentPath) {
              const at = await this.k.ledger.at(contentPath);
              const theirs = this._peerPolicy.get(peer.pub);
              for (const row of at || []) {
                if (row.hash !== w.hash && row.meta !== w.hash) continue;
                const c = Object.assign({ path: contentPath }, row);
                for (const j of cover) {
                  if (!(contentPath === j.path || contentPath.startsWith(j.path + "\n"))) continue;
                  const scopeTag = await this._scopeTagForServe(c.hash || w.hash, contentPath, c.pub);
                  const aud = await this.k.trust.auditClaim(c, peer.pub, {
                    dir: "sup", jobRoot: j.path, peerMode: j.theirMode || j.myMode || "E", job: j,
                    theirPolicy: theirs,
                    scopeTag,
                  });
                  if (aud.ok && this._relayOk(c, peer.pub)) { allowed = true; break; }
                }
                if (allowed) break;
              }
            }
            let viaShare = pubShare;
            if (!allowed && share && contentPath) {
              viaShare = await this._shareHubOk(w.hash, contentPath);
              allowed = viaShare;
            }
            if (!allowed) continue;
            // Magic: incomplete OK — send only pieces we actually hold
            const have = new Set(w.have || []);
            // Returns false when the part could not be put on the wire, so `served` stays
            // honest and the peer is not told we shipped bytes it will never see.
            const push = (seq, totalN, bytes) =>
              peer.sendAsync
                ? peer.sendAsync({ t: "port.blob", hash: w.hash, seq, total: totalN }, bytes)
                : Promise.resolve(peer.send({ t: "port.blob", hash: w.hash, seq, total: totalN }, bytes));
            const full = await this.k.blobs.get(w.hash);
            let seqs = w.only && w.only.length ? w.only : null;
            let total = 0;
            if (full) total = Math.max(1, Math.ceil(full.length / CHUNK));
            else {
              const prog = await this.k.blobs.progress(w.hash);
              total = (prog && prog.total) | 0;
              const held = (prog && prog.have) || [];
              const heldSet = new Set(held);
              seqs = seqs ? seqs.filter((q) => heldSet.has(q | 0)) : held;
              // A friend asked for bytes I hold the claim for but not the body: the ask becomes
              // mine, so the next holder I reach fills it and the friend's next visit gets it.
              // Never adopt an own device's miss for a catalog-only (L) root — light devices must not pull unrequested large files.
              const adoptSelf = !this._isSelf(peer.pub)
                || cover.some((j) => j.autoBlob && (contentPath === j.path || contentPath.startsWith(j.path + "\n")));
              if (adoptSelf && !this._needHashes.has(w.hash)) {
                this._registerNeedHash(w.hash, contentPath, { ts: U.now() });
                this._kickNeedHolders();
              }
            }
            const n = seqs ? seqs.length : total;
            const upCapNow = this._bwCap("up");
            const batchCap = upCapNow > 0 ? Math.max(1, Math.min(TICK_CHUNKS, Math.ceil((upCapNow * 0.25) / CHUNK))) : TICK_CHUNKS;
            for (let k = 0; k < n; k++) {
              const seq = seqs ? seqs[k] | 0 : k;
              if (seq < 0 || seq >= total || have.has(seq)) continue;
              if (served >= batchCap || halted()) { cut = true; break; }
              let bytes;
              if (full) bytes = full.subarray(seq * CHUNK, (seq + 1) * CHUNK);
              else {
                const part = await this.k.blobs.readPart(w.hash, seq, CHUNK);
                if (!part) continue;
                bytes = part.bytes;
              }
              if (!(viaShare ? this._upCapOk(bytes.length) : this._byteOk("up", bytes.length))) { cut = true; break; }
              if (!(await this._bwWait("up", bytes.length, halted))) { cut = true; break; }
              if (!(await push(seq, total, bytes))) { stalled = true; break; }
              this._bwNote("up", bytes.length);
              served++;
            }
            if (stalled || cut) break;
          }
          this._lastServe.set(this._pathKey(sk, servePath), U.now());
          this.stats.blobsOut += served;
          if (stalled) this._log(`blob send stalled to ${peer.pub.slice(0, 8)} after ${served}`);
          peer.send({ t: "port.wantdone", served: served | 0, cut });
        }, peer.pub);
        if (!ok) peer.send({ t: "port.refuse", reason: "send-overload" });
      } else if (h.t === "port.blob") {
        // Bodies nobody here asked for are not stored — a peer cannot fill this disk unasked.
        if (!this._needHashes.has(h.hash)) return;
        if (this.sched.isFull() && this.sched.clsOf(h.hash) === 2) return;
        const part = U.toU8(payload);
        if (!this._byteOk("down", part.length) || !this._storeOk(part.length)) return;
        this._bwNote("down", part.length);
        try {
          await this.k.blobs.putPart(h.hash, h.seq | 0, h.total | 0, part);
        } catch (e) { return this._storeErr(e, h.hash); }
        if (s) s.gotBytes = (s.gotBytes || 0) + part.length;
        this.sched.got(h.hash, part.length, sk);
        this._holderTouch(peer.pub, {
          ok: true,
          bytes: part.length,
        });
        const prog = await this.k.blobs.progress(h.hash);
        if (prog && prog.done) {
          let got = null;
          try { got = await this.k.blobs.assemble(h.hash); } catch (e) { return this._storeErr(e, h.hash); }
          if (got !== h.hash) {
            this.sched.fail(h.hash, "corrupt");
            this.sched.miss(h.hash, sk, "corrupt");
          } else {
            this.stats.blobsIn++;
            for (const plainHash of [...this._sealedPending.keys()])
              await this._tryUnsealPending(plainHash).catch(() => null);
            for (const [plainHash, nm] of this._needHashes) {
              const pathKey = nm.path || this._hashPaths.get(plainHash) || "";
              if (!pathKey) continue;
              for (const c of await this.k.ledger.at(pathKey.split("\n").filter(Boolean))) {
                if (c.hash !== plainHash || c.meta !== h.hash) continue;
                const meta = await this.k.blobs.getJSON(h.hash).catch(() => null);
                if (meta && meta.sealed) await this._ensureSealedKeyNeed(plainHash, pathKey, meta);
              }
            }
            if (await this.k.blobs.has(h.hash) && !this._sealedPending.has(h.hash)) {
              this._landed(h.hash, prog.total * CHUNK);
              this._dropNeedHash(h.hash);
              this._stripePlan.delete(h.hash);
            }
            this._log(`blob done ${h.hash.slice(0, 10)}…`);
            // Initiator need met — end meeting early instead of burning dwell (RPC + portThreads=1).
            const more = (s && s.wanting || []).some((x) => x !== h.hash && this._needHashes.has(x));
            if (s && s.initiator && !s.done && !more && !this._peerHoldsNeed(peer.pub, peer.sid)) this._finishPull(peer, s);
          }
        }
      } else if (h.t === "port.wantdone") {
        if (this._directWants && this._directWants.size) {
          for (const set of [...this._directWants.values()]) {
            for (const w of [...set]) w.onPeerDone(sk, h.served | 0);
          }
        }
        if (!s) return;
        if (h.cut) s.halted = true;
        const halted = !!s.halted;
        const asked = s.wanting ? s.wanting.slice() : [];
        this._settleWants(peer, s);
        if (s.initiator || asked.length) {
          if (!halted && !(h.served | 0) && !(s.gotBytes | 0)) {
            if (this._isSelf(peer.pub) && peer.sid) {
              for (const hh of asked) {
                const hs = this._hashSids.get(hh);
                if (hs && hs.size > 1) hs.delete(peer.sid);
                this.sched.wake(hh);
              }
            }
            this._holderMiss(peer.pub);
            if (s.initiator) this._end(peer);
            return;
          }
          if (this._needHashes.size && !s.done) {
            const gap = this._streamGap();
            const kick = () => {
              const cur = this._sessions.get(sk);
              if (cur && !cur.done && cur === s) this._pumpWant(peer, s);
            };
            if (gap <= 0) queueMicrotask(kick);
            else setTimeout(kick, gap);
            return;
          }
          if (s.initiator) this._finishPull(peer, s);
        }
      } else if (h.t === "port.refuse") {
        if (this._directWants && this._directWants.size) {
          for (const set of [...this._directWants.values()]) {
            for (const w of [...set]) w.onPeerDone(sk, 0);
          }
        }
        this._holderMiss(peer.pub);
        this._log(`refused by ${peer.pub.slice(0, 8)}: ${h.reason || ""} ${h.path || ""}`);
        if (s && s.initiator) this._end(peer);
      }
    }

    _armBundled(p, opts) {
      const segs = String(p || "").split("\n").filter(Boolean);
      if (!bundledHit(segs)) return null;
      const wait = opts && opts.bundledMs != null ? +opts.bundledMs : BUNDLED_WAIT_MS;
      const sub = !!(opts && opts.subtree);
      if (wait <= 0) {
        return bundledFill(this.k, segs, { subtree: sub }).catch(() => null);
      }
      if (!this._bundledArm) this._bundledArm = new Map();
      const prev = this._bundledArm.get(p);
      if (prev) clearTimeout(prev);
      const t = setTimeout(() => {
        if (this._bundledArm) this._bundledArm.delete(p);
        bundledFill(this.k, segs, { subtree: sub }).catch(() => {});
      }, wait);
      this._bundledArm.set(p, t);
      return null;
    }
    _finishPull(peer, s) {
      const now = U.now();
      const sk = this._sessKey(peer);
      const pulled = new Set(s.pulling || []);
      for (const path of pulled) this._lastPull.set(this._pathKey(sk, path), now);
      s.stream = this._isStream(s, peer.pub);
      // nextDue via _end → _scheduleNext (single place)
      this._end(peer);
    }
  }

  Port._needHooks = new Set();
  Port.registerNeedHook = (fn) => {
    if (typeof fn !== "function") throw new Error("registerNeedHook requires fn");
    Port._needHooks.add(fn);
    return () => Port._needHooks.delete(fn);
  };

  window.LT.BUNDLED_SOURCES = window.LT.BUNDLED_SOURCES || [
    { prefix: ["hub", "engine", "knowledge"], dir: "packs/knowledge", lazy: true },
  ];
  window.LT = Object.assign(window.LT, { Port, Sched, bundledFill, seedBundledCatalog });
  if (window.LT && LT.registerSource) LT.registerSource("net/port.js", __lt_net_port);
})();
