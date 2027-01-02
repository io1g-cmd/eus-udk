// kernel.js — EUS identity kernel: stores + Port. Unsigned bootrom opens IDB; programs run from
// signed hub/sys after unlock (loadDynamic). Diplomacy: contact/<me>/tag + contact/<me>/to/<peer>/.
(function __lt_kernel(){
  const { U, PATHS, DEFAULTS, USER_ROOTS, CONFIG_DEFAULTS, DEVICE_PRESETS, DESK_PARTS } = window.LT;
  const REBUILD_LOGIN_WAIT_MS = 3000; // grace for EUSS login when swapping the P2P stack
  // Parts that sign only what the user changed; everything else follows CONFIG_DEFAULTS.
  const OVERRIDE_PARTS = new Set(["signal", "port", "greet", "caps"]);
  // Former shipped defaults that older trees signed verbatim — read as "follow the default".
  const RETIRED_DEFAULTS = { "signal.signalUrl": "wss://euss.dahusida.cc" };
  function signalOpts(cfg) {
    const primary = String((cfg && cfg.signalUrl) || "").trim();
    let urls = Array.isArray(cfg && cfg.signals) ? cfg.signals.map((u) => String(u || "").trim()).filter((u) => /^wss?:\/\//i.test(u)) : [];
    if (/^wss?:\/\//i.test(primary)) urls = [primary, ...urls.filter((u) => u !== primary)];
    const seen = new Set();
    urls = urls.filter((u) => (seen.has(u) ? false : (seen.add(u), true)));
    return { signalUrl: urls[0] || "", signals: urls, iceServers: cfg && cfg.iceServers };
  }

  // ---- typed frame dispatcher ("port.*", "post.*", app channels) -----------------------------
  // multi-listener (Set) per prefix so several apps can share a channel without clobbering each
  // other's handler — a single-slot Map here previously meant the second `frames.on("chat", …)`
  // would silently replace the first, a latent footgun once more than one app hooks the same prefix.
  class Frames {
    constructor() { this.h = new Map(); } // prefix -> Set<fn>
    on(prefix, fn) {
      let set = this.h.get(prefix);
      if (!set) { set = new Set(); this.h.set(prefix, set); }
      set.add(fn);
      return () => set.delete(fn);
    }
    dispatch(peer, header, payload) {
      const set = this.h.get(String(header.t || "").split(".")[0]);
      if (set) for (const fn of set) fn(peer, header, payload);
    }
  }

  // System files self-signed into hub/sys at first seed (see boot.seedSysIfNeeded).
  class Kernel {
    // core: optional pre-opened { ledger, blobs, trust, db } from LT.openCore (avoids rebuilding).
    static async boot(identity, core) {
      const k = new Kernel();
      k.id = identity;
      k.frames = new Frames();
      const c = core || (await window.LT.openCore(identity));
      k.ledger = c.ledger; k.blobs = c.blobs; k.local = c.local; k.trust = c.trust; k.db = c.db;

      await k._firstBoot();
      k.config = await k.resolveConfig();
      k._applyConfigToCore();
      // traceid lives on identity (+ vault); contact/<tid>/<pub> is the trust-profile home.

      k.p2p = new window.LT.P2P(identity, signalOpts(k.config));
      k.trust._deniedFilter = (pub) => !!(k.p2p && k.p2p._denyDirect && k.p2p._denyDirect.has(pub));
      k.p2p._tagAllowed = (pub) => k.trust.hasSystemTag(pub);
      k.p2p.onFrame = (peer, h, payload) => {
        // A denied peer wearing a system tag (e.g. bond) may only reach that tag's fast channel
        // or Port sync (whose policyFor/accessAt is narrowed strictly to system tags + audit veto).
        const pfx = String((h && h.t) || "").split(".")[0];
        if (peer && peer.pub && k.p2p._denyDirect && k.p2p._denyDirect.has(peer.pub)) {
          if (pfx !== "port" && !(pfx === "bond" && k.trust.hasSystemTag(peer.pub, "bond"))) return;
        }
        k.frames.dispatch(peer, h, payload);
      };
      k.frames.on("post", (peer, h, payload) => k._onPostFrame(peer, h, payload));
      k._bindPush(k.p2p);

      k._bus = new Map();
      k.port = new window.LT.Port(k);
      // Reading a /hub body that is not here yet is how it gets fetched (core/node.js).
      k.db.onMiss = (segs, hash) => {
        if (segs[0] === PATHS.HUB[0] && k.port.demand) k.port.demand(hash, segs);
      };
      k.greet = new window.LT.Greet(k);
      k.p2p.onPeer = (peer) => {
        if (peer && peer.pub && k.p2p._denyDirect && k.p2p._denyDirect.has(peer.pub)) {
          if (k.trust.hasSystemTag(peer.pub, "bond") && window.LT.Bond && window.LT.Bond.onPeer) window.LT.Bond.onPeer(k, peer);
          return;
        }
        try { k.greet.onAuthed(peer); } catch {}
        k.emit("peer", peer);
      };
      k._svc = new Map();
      k._docs = new Map(); // ns → { _hint?, method → { hint, sig } }
      k._hosts = new Map();
      k._sessionRoot = null;
      k._bgNative = new Map(); // pathKey → { path, name, on, lock, menu, native }
      k._appShelf = new Map(); // pathKey → { metaHash, shelf: string[] }
      k.db.watch(PATHS.HUB, (path) => k._invalidateAppShelf(path));
      k._mountDbSvc();
      k._mountPeople();
      k.trust._onIntroduced = (viaPub, pubs) => { k._introNotice(viaPub, pubs).catch(() => {}); };
      k._mountCameraSvc();
      k._mountSignSvc();
      k._mountIdentity();
      if (!window.LT.Gate) throw new Error("core/gate.js missing — reload sys");
      window.LT.Gate.mount(k);
      if (window.LT.Parts) window.LT.Parts.mount(k);
      if (!window.LT.Mi) throw new Error("core/mi.js missing — reload sys");
      await window.LT.Mi.mount(k);
      if (!window.LT.Topic) throw new Error("core/topic.js missing — reload sys");
      await window.LT.Topic.mount(k);
      if (window.LT.Media) k._media = window.LT.Media.mount(k);
      if (window.LT.Remote) k._remote = window.LT.Remote.mount(k);
      if (window.LT.Activity) window.LT.Activity.mount(k);
      if (window.LT.Pkg) window.LT.Pkg.mount(k);
      if (window.LT.GitHub) window.LT.GitHub.mount(k);
      if (window.LT.Trend) window.LT.Trend.mount(k);
      if (window.LT.Market) await window.LT.Market.mount(k);
      if (window.LT.Key) await window.LT.Key.mount(k);
      if (window.LT.Bond) await window.LT.Bond.mount(k);
      if (window.LT.Cosign) await window.LT.Cosign.mount(k);
      if (window.LT.Outer) window.LT.Outer.mount(k);
      if (window.LT.OuterNet) await window.LT.OuterNet.mount(k);
      if (window.LT.Wallet) await window.LT.Wallet.mount(k);
      if (window.LT.Able) window.LT.Able.mount(k);
      if (window.LT.Matter) await window.LT.Matter.mount(k);
      if (window.LT.Lock) await window.LT.Lock.mount(k);
      if (window.LT.Round) await window.LT.Round.mount(k);
      if (window.LT.Layer) await window.LT.Layer.mount(k);
      if (window.LT.Relation) window.LT.Relation.mount(k);
      const savedDenied = k.local && typeof k.local.get === "function" ? await k.local.get(["net", "denied"]).catch(() => null) : null;
      if (Array.isArray(savedDenied) && savedDenied.length && k.p2p && typeof k.p2p.deny === "function") k.p2p.deny(savedDenied);
      await k.trust._localTrustIndex().catch(() => {});
      if (window.LT.Social) window.LT.Social.mount(k);
      if (window.LT.Action) window.LT.Action.mount(k);
      if (window.LT.Sense) window.LT.Sense.mount(k);
      if (window.LT.About) window.LT.About.mount(k);
      if (window.LT.Place && window.LT.Place.mount) await window.LT.Place.mount(k).catch((e) => console.warn("place", e));
      if (window.LT.Like) await window.LT.Like.mount(k);
      k._bindSignal(k.p2p);
      await k.startBg();
      if (k.config.portAutoStart) k.port.start();
      k._mountNet();
      k._mountCarry();
      k._mountMarks();
      if (window.LT.Devices) window.LT.Devices.mount(k);
      if (window.LT.Mine) await window.LT.Mine.mount(k);
      if (window.LT.Lang && LT.Lang.mount) await LT.Lang.mount(k);
      k._watchSyncedConfig();
      k._gcTimer = setInterval(() => {
        k.db.purge({ keepMs: k.config.gcKeepUnclaimedMs }).catch((e) => console.error("gc", e));
      }, 5 * 60 * 1000);
      if (k._gcTimer && typeof k._gcTimer.unref === "function") k._gcTimer.unref();
      return k;
    }

    /**
     * Community contract — one way to publish commands:
     *   kernel.svc(ns, api, docs?)
     * docs: { _hint: "area blurb", method: { hint, sig, readOnly? } | "hint" }
     *   sig tokens drive ops UI: "" = no arg; "<path>" / "<pub…>" / "<tid>" …
     *   readOnly: true = method only reads; bare hint strings cannot carry it (mutating).
     * catalog() is the only truth ops/tooling reads. Missing docs still list+run
     *   (ops shows "no docs"; hasDocs=false). Empty sig = bare Go; `<…>` tokens need args.
     * catalog({ readOnly: true }) returns only readOnly cmds. call(ref, params, { readOnly: true })
     *   refuses undeclared methods before they run.
     * Method names starting with `_` are private (svcList/catalog skip; call throws).
     * Re-register merges docs (new keys win; omit a key to keep the old one) so
     * chrome placeholders and real UIs can share one ns without wiping _hint/sig.
     * svc(ns, null) clears both api and docs.
     */
    svc(ns, api, docs) {
      const name = String(ns || "").trim();
      if (!name) throw new Error("svc needs namespace");
      if (api == null) {
        this._svc.delete(name);
        this._docs.delete(name);
        this.emit("svc", { ns: name, on: false });
        return null;
      }
      this._svc.set(name, api);
      if (docs && typeof docs === "object") {
        const neu = this._normDocs(docs);
        const old = this._docs.get(name) || {};
        this._docs.set(name, Object.assign({}, old, neu));
      } else if (!this._docs.has(name)) {
        this._docs.set(name, {});
      }
      this.emit("svc", { ns: name, on: true });
      return api;
    }
    _normDocs(docs) {
      const out = {};
      for (const [k, v] of Object.entries(docs || {})) {
        if (v == null) continue;
        if (typeof v === "string") out[k] = { hint: v, sig: "" };
        else out[k] = {
          hint: String(v.hint || ""),
          sig: v.sig != null ? String(v.sig) : "",
          readOnly: v.readOnly === true,
        };
      }
      return out;
    }
    _methodReadOnly(ns, method) {
      const d = (this._docs.get(ns) || {})[method];
      return !!(d && d.readOnly === true);
    }
    svcList() {
      const out = {};
      for (const [ns, api] of this._svc) {
        out[ns] = Object.keys(api || {}).filter((k) => typeof api[k] === "function" && !k.startsWith("_"));
      }
      return out;
    }
    /** Single OS command catalog for ops / tooling. Skips `_`-prefixed helpers. */
    catalog(opts) {
      const readOnlyView = !!(opts && opts.readOnly);
      const areas = [];
      const cmds = [];
      for (const [ns, api] of this._svc) {
        const docs = this._docs.get(ns) || {};
        const methods = Object.keys(api || {})
          .filter((k) => typeof api[k] === "function" && !k.startsWith("_"))
          .sort();
        let n = 0;
        for (const m of methods) {
          if (ns === "identity" && (m === "export" || m === "import")) continue;
          const d = docs[m];
          const readOnly = !!(d && d.readOnly === true);
          if (readOnlyView && !readOnly) continue;
          n++;
          const hasDocs = !!d;
          cmds.push({
            key: ns + "." + m,
            ns,
            method: m,
            hint: (d && d.hint) || "",
            sig: (d && d.sig) || "",
            hasDocs,
            readOnly,
          });
        }
        if (!n) continue;
        areas.push({ id: ns, hint: (docs._hint && docs._hint.hint) || "", n });
      }
      areas.sort((a, b) => a.id.localeCompare(b.id));
      cmds.sort((a, b) => a.key.localeCompare(b.key));
      return { areas, cmds };
    }
    async call(ref, params, opts) {
      const s = String(ref || "").trim();
      const i = s.indexOf(".");
      const ns = i < 0 ? "ops" : s.slice(0, i);
      const method = i < 0 ? s : s.slice(i + 1);
      const api = this._svc.get(ns);
      if (!api) throw new Error("no svc: " + ns + " (mount app or register)");
      if (method.startsWith("_")) throw new Error("private: " + ns + "." + method);
      if (opts && opts.readOnly && !this._methodReadOnly(ns, method))
        throw new Error("readOnly: " + ns + "." + method);
      if (ns === "identity" && (method === "export" || method === "import") && !(opts && opts.fromHost))
        throw new Error("not available");
      const fn = api[method];
      if (typeof fn !== "function") throw new Error("unknown: " + ns + "." + method);
      if (this._able) this._able.saw(ns + "." + method, params);
      const prevCtx = this._currentCallCtx;
      if (opts && opts._ctx) this._currentCallCtx = opts._ctx;
      const passCtx = !!(opts && opts._ctx && !window.LT.Gate.isOsNamespace(ns) && !api._ltSandbox);
      try {
        if (params == null) return passCtx ? fn.call(api, undefined, opts._ctx) : fn.call(api);
        if (typeof params !== "object") return passCtx ? fn.call(api, params, opts._ctx) : fn.call(api, params);
        if (Array.isArray(params)) {
          if (passCtx) {
            return params.length <= 1 ? fn.call(api, params[0], opts._ctx) : fn.apply(api, params.concat(opts._ctx));
          }
          return params.length ? fn.apply(api, params) : fn.call(api);
        }
        return passCtx ? fn.call(api, params, opts._ctx) : fn.call(api, params);
      } finally {
        this._currentCallCtx = prevCtx;
      }
    }
    /** Use a versioned capability role (e.g. kernel.use("map", { v: 1 })). */
    use(role, opts) {
      if (!window.LT.Parts) throw new Error("core/parts.js missing — reload sys");
      return window.LT.Parts.makeHandle(this, role, opts, null, []);
    }
    /** Load a signed shared module running inside the caller (by role/version or /hub path). */
    module(roleOrPath, opts) {
      if (!window.LT.Parts) throw new Error("core/parts.js missing — reload sys");
      return window.LT.Parts.loadModule(this, roleOrPath, opts);
    }
    _mountDbSvc() {
      const db = this.db;
      const api = {};
      for (const k of ["inspect", "verdict", "resolve", "resolveText", "resolveJSON", "write", "writeText", "writeJSON", "writeStream", "remove", "endorse", "mkdir", "meta", "purge", "view", "claimOf", "list"]) {
        if (typeof db[k] === "function") api[k] = (...a) => db[k](...a);
      }
      this.svc("db", api, {
        _hint: "path store",
        inspect: { hint: "inspect path", sig: "<path>", readOnly: true },
        verdict: { hint: "best hash", sig: "<path>", readOnly: true },
        resolve: { hint: "bytes", sig: "<path>", readOnly: true },
        resolveText: { hint: "utf8", sig: "<path>", readOnly: true },
        resolveJSON: { hint: "json", sig: "<path>", readOnly: true },
        write: { hint: "write bytes", sig: "<path>" },
        writeText: { hint: "write text", sig: "<path> <text>" },
        writeJSON: { hint: "write json", sig: "<path>" },
        writeStream: { hint: "stream large bytes into blobs", sig: "<path>" },
        remove: { hint: "empty-sign delete (opts.tree = descendants)", sig: "<path> [opts]" },
        endorse: { hint: "endorse hash", sig: "<path>" },
        list: { hint: "list children", sig: "<path>", readOnly: true },
        meta: { hint: "path meta", sig: "<path>", readOnly: true },
        mkdir: { hint: "ensure folder", sig: "<path>" },
        purge: { hint: "free space: drop blobs no signed path uses + old revoked claims (Settings › System › Free up space)", sig: "[opts.dryRun] [opts.keepMs]" },
        view: { hint: "view text", sig: "<path>", readOnly: true },
        claimOf: { hint: "claim at path", sig: "<path>", readOnly: true },
      });
    }
    _mountPeople() {
      this.svc("people", {
        directory: () => this.trust.directory(),
        introduced: () => this.trust.introduced(),
        set: async (tid, pub, tags) => {
          const list = Array.isArray(tags) ? tags : (tags == null ? [] : [tags]);
          const before = new Set(await this.trust.allTags());
          const r = await this.trust.setPeer(tid, pub, list);
          for (const t of list) if (!before.has(t)) await this.trust.adoptTag(t);
          await this.trust.publishVouch();
          try { this.greet && this.greet.nudge(pub); } catch {}
          this._pushRosterSoon();
          return r;
        },
        link: async (tid, pub, tag, opts) => {
          const fresh = !(await this.trust.allTags()).includes(tag);
          const r = await this.trust.linkPeer(tid, pub, tag, opts);
          if (fresh) await this.trust.adoptTag(tag);
          await this.trust.publishVouch();
          try { this.greet && this.greet.nudge(pub); } catch {}
          this._pushRosterSoon();
          return r;
        },
        meet: async (cardOrOpts, tagArg) => {
          const o = cardOrOpts && typeof cardOrOpts === "object" && !Array.isArray(cardOrOpts) ? cardOrOpts : { card: cardOrOpts, tag: tagArg };
          const raw = String(o.card || o.text || "").trim();
          const parsed = window.LT && LT.QR && typeof LT.QR.parseCard === "function" ? LT.QR.parseCard(raw) : null;
          const tid = parsed ? parsed.tid : String(o.tid || "").trim();
          const pub = parsed ? parsed.pub : String(o.pub || "").trim().toLowerCase();
          if (!pub || !/^[0-9a-f]{64}$/.test(pub)) throw new Error("people.meet requires valid card text or 64-hex pub");
          const tag = String(o.tag || o.circle || "friend").trim() || "friend";
          const fresh = !(await this.trust.allTags()).includes(tag);
          await this.trust.linkPeer(tid || (pub.slice(0, 8) + "@x"), pub, tag);
          if (fresh) await this.trust.adoptTag(tag);
          await this.trust.publishVouch();
          try { this.greet && this.greet.nudge(pub); } catch {}
          this._pushRosterSoon();
          let live = false;
          if (o.reach !== false) {
            const p = await this.reach(pub, tid || undefined, Number(o.ms) || 6000).catch(() => null);
            live = !!(p && p.authed);
          }
          return { ok: true, tid: tid || (pub.slice(0, 8) + "@x"), pub, tag, live };
        },
        circle: (pub, tid) => this.trust.circle(pub, {
          tid, rosters: (p) => { const pol = this.port && this.port.policyOf(p); return pol && pol.rosters; },
        }),
        refreshCircle: async (pub, tid) => {
          const paths = [];
          for (const p of (await this.trust.directory()).people) {
            if (p.tid && !p.via) paths.push(["contact", p.tid, p.pub, "vouch"]);
          }
          if (pub && tid) paths.push(["contact", String(tid), String(pub).toLowerCase(), "vouch"]);
          for (const path of paths.slice(0, 256)) await this.port.need(path).catch(() => null);
          setTimeout(() => { for (const path of paths) this.port.clearNeed(path).catch(() => null); }, 90000);
          return { asked: Math.min(paths.length, 256) };
        },
        impressions: (pubs) => this.trust.impressions(Array.isArray(pubs) ? pubs : [pubs]),
        look: (p) => this.call("relation.look", p),
        tags: () => this.trust.tagCatalog(),
        setLaw: (path, tag, patch) => this.trust.setTagLaw(toSegs(path), tag, patch == null ? null : patch),
        share: (tag, on) => this.trust.setVouchShare(tag, !!on),
        incoming: () => this.incomingTags(),
        tagsOf: (pub) => this.trust.tagsOf(pub),
        tagged: () => this.trust.taggedPubs(),
        search: (tid) => this.p2p.listByTraceid(String(tid || "").trim()),
        card: () => ({
          tid: this.id.traceid,
          pub: this.id.pubHex,
          text: (window.LT.QR && LT.QR.packCard)
            ? LT.QR.packCard(this.id.traceid, this.id.pubHex)
            : this.id.traceid + "/" + this.id.pubHex,
        }),
        ids: () => this.listTraceids(),
      }, {
        _hint: "tag / allow / deny peers",
        directory: { hint: "people directory", sig: "", readOnly: true },
        introduced: { hint: "derived by middleman", sig: "", readOnly: true },
        set: { hint: "set peer tags", sig: "<tid> <pub> [tags]" },
        link: { hint: "link peer tag", sig: "<tid> <pub> <tag>" },
        meet: { hint: "parse contact card text, add to circle (default friend), and dial peer", sig: "<card|json> [tag]" },
        circle: { hint: "how my contacts trust one person, per tag of mine", sig: "<pub> [tid]", readOnly: true },
        refreshCircle: { hint: "pull my contacts' vouch lists now", sig: "[pub] [tid]" },
        impressions: { hint: "glance per pub: my tags + how many contacts vouch (level 0–5)", sig: "<pubs>", readOnly: true },
        look: { hint: "fader read model for up to 500 pubs {pubs, at?} (alias of relation.look)", sig: "<json>", readOnly: true },
        tags: { hint: "tags: members, laws (path + clock), shared in vouch", sig: "", readOnly: true },
        setLaw: { hint: "one tag's law at one path {freq,mode,xfer,audit} | null; row L|D = claims row or bodies row of a two-row tag, {row,off:true} drops one", sig: "<path> <tag> [json]" },
        share: { hint: "list a tag in my vouch (friends see it)", sig: "<tag> <on>" },
        incoming: { hint: "incoming tags", sig: "", readOnly: true },
        tagged: { hint: "tagged pubs", sig: "", readOnly: true },
        tagsOf: { hint: "tags of pub", sig: "<pub>", readOnly: true },
        search: { hint: "search by tid", sig: "<tid>", readOnly: true },
        card: { hint: "my card", sig: "", readOnly: true },
        ids: { hint: "local tid list", sig: "", readOnly: true },
      });
    }
    _mountCameraSvc() {
      const Cam = window.LT && LT.Camera;
      if (!Cam || typeof Cam.open !== "function") throw new Error("core/camera.js missing — reload sys");
      this.svc("camera", {
        open: (opts) => Cam.open(opts || {}),
        devices: () => Cam.devices(),
        plugins: () => Cam.plugins(),
      }, {
        _hint: "OS camera shell + frame plugins",
        open: { hint: "open camera UI", sig: "<plugin> [title]" },
        devices: { hint: "video inputs", sig: "", readOnly: true },
        plugins: { hint: "registered plugins", sig: "", readOnly: true },
      });
    }
    _mountIdentity() {
      const Id = window.LT && window.LT.Identity;
      if (!Id || typeof Id.pack !== "function" || typeof Id.openPack !== "function")
        throw new Error("core/identity.js missing — reload sys");
      this.svc("identity", {
        export: (opts) => Id.pack(this.id, opts && typeof opts === "object" ? opts.password : undefined),
        import: async (opts) => {
          const doc = opts && typeof opts === "object" && (opts.doc != null || opts.json != null)
            ? (opts.doc != null ? opts.doc : opts.json) : opts;
          const password = opts && typeof opts === "object" ? opts.password : undefined;
          const id = await Id.openPack(doc, password);
          const out = { traceid: id.traceid, pub: id.pubHex };
          Id.wipe(id);
          return out;
        },
      }, {
        _hint: "identity file — host only, never an app or ops RPC",
        export: { hint: "write the identity file (host)", sig: "[password]" },
        import: { hint: "read an identity file (host)", sig: "<file> [password]" },
      });
    }
    _mountSignSvc() {
      const Sign = window.LT && LT.Sign;
      if (!Sign || typeof Sign.open !== "function") throw new Error("core/sign.js missing — reload sys");
      this.svc("sign", {
        open: (opts) => Sign.open(this, opts || {}),
      }, {
        _hint: "package catalog — Accept pin · Install = accept + shelf",
        open: { hint: "open Sign UI", sig: "[root] [action=sign|install] [kinds] [exts] [modes] [title]" },
      });
    }
    _mountNet() {
      const port = this.port;
      const p2p = this.p2p;
      this.svc("net", {
        snapshot: () => port.snapshot(),
        start: () => { port.start(); return { running: true }; },
        stop: () => { port.stop(); return { running: false }; },
        need: (path, opts) => port.need(toSegs(path), opts && typeof opts === "object" ? opts : {}),
        clearNeed: (path) => port.clearNeed(toSegs(path)),
        needStatus: () => port.needStatus(),
        sched: () => port.schedStatus(),
        capacity: () => port.capacity(),
        presence: () => p2p.listPresence(),
        retry: () => this.retrySignal(),
        refresh: () => port.refreshJobs(),
        readCaps: (pub) => port.readCaps(pub),
        deny: (...a) => { const d = p2p.deny(a.length === 1 && Array.isArray(a[0]) ? a[0] : a); if (this.local && this.local.set) this.local.set(["net", "denied"], d).catch(() => {}); this.trust.bumpStance(); return { denyDirect: d }; },
        allow: (...a) => { const d = p2p.allow(a.length === 1 && Array.isArray(a[0]) ? a[0] : a); if (this.local && this.local.set) this.local.set(["net", "denied"], d).catch(() => {}); this.trust.bumpStance(); return { denyDirect: d }; },
        denied: () => p2p.denied(),
        noteNeed: async (hash, pub, path) => { await port.noteNeed(hash, path, pub); return true; },
        policyOf: (pub) => port.policyOf(pub),
        stationPeers: () => port.stationPeers(),
        dots: (pubs) => port.dots(Array.isArray(pubs) ? pubs : []),
        dotOf: (pub) => port.dotOf(String(pub || "")),
        greet: () => this.greet ? this.greet.report() : null,
        nudge: (pub) => { if (this.greet) this.greet.nudge(String(pub || "")); return true; },
        reach: async (pubOrOpts, tidArg, msArg) => {
          const o = pubOrOpts && typeof pubOrOpts === "object" && !Array.isArray(pubOrOpts) ? pubOrOpts : { pub: pubOrOpts, tid: tidArg, ms: msArg };
          const pub = String(o.pub || "").trim().toLowerCase();
          if (!pub) throw new Error("net.reach requires pub");
          let tid = String(o.tid || "").trim();
          if (!tid && this.trust && typeof this.trust.peerInfo === "function") {
            const info = await this.trust.peerInfo(pub).catch(() => null);
            tid = (info && info.traceid) || "";
          }
          const p = await this.reach(pub, tid || undefined, Number(o.ms) || 8000).catch(() => null);
          return { ok: !!(p && p.authed), pub, sid: (p && p.sid) || "" };
        },
        config: () => this.netConfig(),
        self: () => this._selfReach(),
        live: () => (port && port.live ? port.live.advertise() : (this.config && this.config.live != null ? Math.max(0, Math.floor(Number(this.config.live)) || 0) : 240)),
        setLive: async (n) => {
          const v = Math.max(0, Math.min(100000, Math.floor(Number(n)) || 0));
          await this.setConfig({ live: v });
          if (port && port.live) {
            for (const s of port._sessions.values()) {
              if (!s.done && s.peer && s.peer.authed) port._sendPolicy(s.peer).catch(() => {});
            }
          }
          return port && port.live ? port.live.advertise() : v;
        },
        pace: (o) => (port.pace ? port.pace.set(o, o && o.by) : null),
        flush: (o) => (port.pace ? port.pace.flush(o) : null),
        paceStats: () => (port.pace ? port.pace.status() : null),
      }, {
        _hint: "port / need / peers (need ≠ app.ask)",
        self: { hint: "how this device reaches the network: color green|blue|yellow|red + radio links up", sig: "", readOnly: true },
        need: { hint: "request path data over p2p", sig: "<path>" },
        clearNeed: { hint: "drop need", sig: "<path>" },
        needStatus: { hint: "need progress", sig: "", readOnly: true },
        sched: { hint: "download queue by class (dynamic, installed, prefetch): bytes, stalled, prefetch quota", sig: "", readOnly: true },
        capacity: { hint: "what this device can spare: free storage, metered link, prefetch quota and use", sig: "", readOnly: true },
        snapshot: { hint: "port snapshot", sig: "", readOnly: true },
        start: { hint: "start port", sig: "" },
        stop: { hint: "stop port", sig: "" },
        presence: { hint: "online peers", sig: "", readOnly: true },
        retry: { hint: "retry signal", sig: "" },
        refresh: { hint: "refresh jobs", sig: "" },
        reach: { hint: "dial peer by pub (optional tid, ms) until live authed session", sig: "<pub|json> [tid] [ms]" },
        readCaps: { hint: "read peer caps", sig: "<pub>", readOnly: true },
        deny: { hint: "deny direct", sig: "<pub…>" },
        allow: { hint: "allow direct", sig: "<pub…>" },
        denied: { hint: "denied list", sig: "", readOnly: true },
        noteNeed: { hint: "note holder", sig: "<hash> <pub> [path]" },
        policyOf: { hint: "policy of pub", sig: "<pub>", readOnly: true },
        stationPeers: { hint: "station peers", sig: "", readOnly: true },
        dots: { hint: "roster reach dots", sig: "<pubs>", readOnly: true },
        dotOf: { hint: "one peer reach dot", sig: "<pub>", readOnly: true },
        greet: { hint: "handshake stats + caps", sig: "", readOnly: true },
        nudge: { hint: "re-greet authed peer", sig: "<pub>" },
        config: { hint: "net config parts, where each is stored", sig: "", readOnly: true },
        live: { hint: "live claims/min this device accepts (0 = off)", sig: "", readOnly: true },
        setLive: { hint: "set live claims/min (0 = off)", sig: "<n>" },
        pace: { hint: "who and where this app is looking at {space?, at?, nearKm?, farKm?, focus?: [pub|{pub,w}], peers?: [{pub,at}], things?: [{path,at}], ttlMs?, clear?} or a place scope", sig: "<json>" },
        flush: { hint: "read what waits from a peer or path, then send mine at once {pub?, path?}", sig: "<json>" },
        paceStats: { hint: "attention per peer, spaces, claims waiting, flushes", sig: "", readOnly: true },
      });
    }
    _mountCarry() {
      const C = window.LT && window.LT.Carry;
      if (!C) return;
      const k = this;
      C.attachHost(window.EUSNative).then((kinds) => { if (kinds.length) k.emit("carry", { kinds }); }).catch(() => {});
      this.svc("carry", {
        status: () => {
          const reg = C.registry;
          const stand = k.port && k.port.carryLaneStatus ? k.port.carryLaneStatus() : [];
          const src = stand.length ? stand : (k.config.carry.lanes || []).map((l) => ({
            kind: l.kind, at: Object.assign({}, l.at || {}), downFor: 0, fails: 0,
          }));
          return {
            defaultExpiryMs: reg ? reg.defaultExpiryMs : 0,
            kinds: C.kinds(),
            lanes: src.map((l) => ({
              kind: l.kind,
              at: C.stripAtSecrets(l.at),
              downFor: l.downFor || 0,
              fails: l.fails || 0,
              hasSecret: k._laneHasSecret(l),
            })),
          };
        },
        suggest: async () => k._carrySuggest(),
        kinds: () => C.kinds().map((kind) => {
          const a = C.get(kind);
          return {
            kind, cls: a.cls, what: a.what, at: a.at,
            maxBytes: a.maxBytes, timeoutMs: a.timeoutMs, reusable: a.reusable,
          };
        }),
        testFetch: async (url) => {
          const got = await k._fetchUrl(url);
          return { bytes: got.bytes.length };
        },
        import: async (o) => {
          const { url, path, mime } = Object.assign({}, o);
          const got = await k._fetchUrl(url);
          const segs = toSegs(path || ["profile", k.id.traceid, k.id.pubHex, "web", k._urlName(url)]);
          const meta = { mime: mime || k._mimeOf(url), source: String(url).trim(), carry: [{ kind: "http", ref: String(url).trim() }] };
          const c = await k.db.write(segs, got.bytes, meta);
          return { path: segs, hash: c.hash, size: got.bytes.length, mime: meta.mime };
        },
        refresh: async (...a) => {
          const segs = pathOf(a);
          const cur = await k.db.claimOf(segs, k.id.pubHex);
          const meta = cur && cur.meta ? await k.blobs.getJSON(cur.meta) : null;
          if (!meta || !meta.source) throw new Error("no source to refresh from");
          const got = await k._fetchUrl(meta.source);
          const hash = U.hex(await U.sha256(got.bytes));
          if (hash === cur.hash) return { path: segs, changed: false, hash };
          const keep = Object.assign({}, meta);
          delete keep.size;
          keep.carry = [{ kind: "http", ref: meta.source }];
          await k.db.write(segs, got.bytes, keep);
          return { path: segs, changed: true, hash, size: got.bytes.length };
        },
        publish: async (...a) => {
          const spec = a[0] && typeof a[0] === "object" && !Array.isArray(a[0]) ? a[0] : null;
          const segs = pathOf(a);
          const rawVia = spec && spec.via != null ? spec.via : "";
          const viaList = C.normalizeVia ? C.normalizeVia(rawVia, k.config && k.config.carry) : [String(rawVia || "peers")];
          const cur = await k.db.claimOf(segs, k.id.pubHex);
          const bytes = cur && cur.hash ? await k.blobs.get(cur.hash) : null;
          if (!bytes) throw new Error("publish needs your own copy at this path");
          const extList = viaList.filter((x) => x !== "peers");
          if (!extList.length) return { path: segs, hash: cur.hash, links: [], via: viaList };
          const reg = C.registry;
          const pushed = reg ? await reg.pushAll(cur.hash, bytes, rawVia ? { via: extList } : undefined) : [];
          if (!pushed.length) {
            if (viaList.includes("peers") && Array.isArray(rawVia)) return { path: segs, hash: cur.hash, links: [], via: ["peers"] };
            throw new Error(extList.length === 1 && extList[0] === "ipfs"
              ? "no pinning service: add an IPFS pinning endpoint and token in Port"
              : "no lane publishes: turn on push for a lane in Port");
          }
          const meta = Object.assign({}, cur.meta ? await k.blobs.getJSON(cur.meta) : {});
          delete meta.size;
          meta.carry = (meta.carry || []).concat(pushed.map((e) => clean({ kind: e.kind, ref: e.ref, exp: e.exp }))).slice(-C.MAX_ENTRIES);
          await k.db.write(segs, bytes, meta);
          return { path: segs, hash: cur.hash, links: pushed.map((e) => k._entryLink(e)).filter(Boolean), via: viaList };
        },
        addSource: async (o) => {
          const segs = toSegs(obj(o).path);
          const e = C.fromUri(obj(o).uri);
          if (!segs.length || !e) throw new Error("addSource needs {path, uri} — uri is a standard address (https:, ipfs:, magnet:, …)");
          const v = await k.db.verdict(segs);
          const hash = String(obj(o).hash || (v && v.hash) || "").toLowerCase();
          if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("nothing at this path to add a source for");
          const mine = await k.db.claimOf(segs, k.id.pubHex);
          const from = mine && mine.hash === hash ? mine.meta : (v && v.hash === hash ? v.meta : "");
          const meta = Object.assign({}, from ? await k.blobs.getJSON(from).catch(() => null) : {});
          meta.carry = (Array.isArray(meta.carry) ? meta.carry : []).filter((x) => !(x.kind === e.kind && x.ref === e.ref)).concat([e]).slice(-C.MAX_ENTRIES);
          if (!meta.kind && obj(o).kind) meta.kind = String(obj(o).kind);
          if (!meta.mime && obj(o).mime) meta.mime = String(obj(o).mime);
          if (!(Number(meta.size) > 0) && Number.isFinite(Number(obj(o).size)) && Number(obj(o).size) > 0) meta.size = Math.floor(Number(obj(o).size));
          await k.ledger.claim(k.id, segs, hash, await k.blobs.putJSON(meta));
          return { path: segs, hash, source: e, here: C.get(e.kind) ? C.get(e.kind).cls : undefined };
        },
        sources: async (...a) => {
          const segs = pathOf(a);
          const out = [];
          for (const c of await k.ledger.at(segs)) {
            const meta = c.hash && c.meta ? await k.blobs.getJSON(c.meta).catch(() => null) : null;
            for (const e of (meta && Array.isArray(meta.carry) ? meta.carry : [])) {
              if (!e || !e.kind || out.some((x) => x.kind === e.kind && x.ref === e.ref)) continue;
              const a = C.get(e.kind);
              out.push(clean({ kind: String(e.kind), ref: String(e.ref || "").slice(0, 512), hash: c.hash, by: c.pub,
                link: k._entryLink(e), here: a ? a.cls : undefined, exp: e.exp }));
            }
          }
          return out;
        },
      }, {
        _hint: "how bytes travel: one ordered list of lanes",
        status: { hint: "carry config summary", sig: "", readOnly: true },
        suggest: { hint: "adoptable lanes from contacts, ranked by use", sig: "", readOnly: true },
        kinds: { hint: "registered carrier adapters", sig: "", readOnly: true },
        testFetch: { hint: "guard-checked GET probe", sig: "<url>" },
        import: { hint: "web → EUS: fetch a URL, sign it at a path; the URL rides along as a source anyone may fetch from (the hash decides)", sig: "<json:{url,path?,mime?}>" },
        refresh: { hint: "re-fetch my copy's source; a new hash signs a new version", sig: "<path>" },
        publish: { hint: "EUS → web: push my copy. via peers | ipfs | both; default is every lane with push on", sig: "<path | json:{path,via}>" },
        addSource: { hint: "sign one more place these bytes can be fetched from — any standard address; devices without that carrier keep it until they have one", sig: "<json:{path,uri,hash?}>" },
        sources: { hint: "where a path's bytes may come from: carry entries, with links and whether this device speaks the kind", sig: "<path>", readOnly: true },
      });
    }
    /**
     * The roster-dot language, said about me: green = reached directly, blue = direct and relaying
     * for friends, yellow = only through NAT punching or a relay, red = nobody and no signal.
     * `radio` counts link devices up; they add a way to talk, they do not change the color.
     */
    _selfReach() {
      const p2p = this.p2p;
      const live = [...p2p.byPub.values()].filter((p) => p.authed);
      const fast = live.filter((p) => !(p.dc && p.dc.claimsOnly));
      const nc = String(this.config.natClass || "unknown");
      const direct = fast.some((p) => p.reach === "public" || p.reach === "native") || nc === "nat1";
      const signal = !!p2p._loggedIn && !!(p2p.signal && p2p.signal.euss);
      const relay = !!((this.config.caps || {}).relay || {}).offer || !!this.config.sharePublic;
      const color = !signal && !fast.length ? "red" : direct ? (relay ? "blue" : "green") : "yellow";
      let radio = 0;
      try { radio = this._svc.has("hw") ? this._svc.get("hw").links().length : 0; } catch {}
      return { color, signal, peers: fast.length, direct, relay, natClass: nc, radio, radioPeers: live.length - fast.length };
    }
    async _fetchUrl(url) {
      const C = window.LT.Carry;
      const u = String(url || "").trim();
      if (!C.mayFetchUrl(u)) throw new Error("only public https:// addresses can be fetched");
      const got = await C.fetchEntry({ kind: "http", ref: u, id: C.entryId({ kind: "http", ref: u }) }, { kind: "http", at: {} }, {});
      if (!got.ok) throw new Error("fetch failed: " + got.reason);
      return got;
    }
    _urlName(url) {
      let name = "";
      try { const u = new URL(String(url)); name = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || u.hostname); } catch {}
      return name.replace(/[\n/\\]/g, "_").replace(/^\.+/, "").slice(0, 120) || "page";
    }
    _mimeOf(url) {
      const ext = this.leafExt([this._urlName(url)]);
      const M = { html: "text/html", htm: "text/html", js: "text/javascript", mjs: "text/javascript", json: "application/json", css: "text/css",
        txt: "text/plain", md: "text/markdown", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
        svg: "image/svg+xml", pdf: "application/pdf", mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", epub: "application/epub+zip" };
      return M[ext] || "application/octet-stream";
    }
    /** A carry entry as something a person can open; null for kinds that are not addresses. */
    _entryLink(e) {
      const lane = (this.config.carry.lanes || []).find((l) => l.kind === "ipfs" && l.at && l.at.gateway);
      if (e.kind === "http") return String(e.ref);
      if (e.kind === "ipfs") return (lane ? String(lane.at.gateway).replace(/\/$/, "") : "https://gateway.pinata.cloud") + "/ipfs/" + e.ref;
      if (/^[a-z][a-z0-9+.-]*:/i.test(String(e.ref || ""))) return String(e.ref);
      return null;
    }
    /** One bookmark list per identity, shared by every app and every device I own. */
    _mountMarks() {
      const k = this;
      const at = () => [...k.trust.activityHome(), "marks"];
      const read = async () => { const v = await k.db.resolveJSON(at()).catch(() => null); return Array.isArray(v && v.list) ? v.list : []; };
      const norm = (o) => {
        const ref = typeof o === "string" ? o : String(obj(o).ref || obj(o).url || "");
        const r = Array.isArray(obj(o).path) ? "/" + o.path.join("/") : ref.trim();
        if (!r || r.length > 2048) throw new Error("bookmark needs a path or a URL");
        return clean({ ref: r, title: String(obj(o).title || "").slice(0, 200) || undefined, folder: String(obj(o).folder || "").slice(0, 80) || undefined, at: U.now() });
      };
      const save = async (list) => { await k.db.writeJSON(at(), { list: list.slice(0, 500) }); k.emit("marks", { n: list.length }); return list; };
      this.svc("marks", {
        list: () => read(),
        add: async (o) => { const m = norm(o); const list = (await read()).filter((x) => x.ref !== m.ref); list.unshift(m); await save(list); return m; },
        remove: async (o) => { const ref = norm(o).ref; const list = await read(); const next = list.filter((x) => x.ref !== ref); if (next.length !== list.length) await save(next); return next.length !== list.length; },
        has: async (o) => (await read()).some((x) => x.ref === norm(o).ref),
      }, {
        _hint: "bookmarks shared by every app: an EUS path (/root/…) or a URL",
        list: { hint: "all bookmarks, newest first", sig: "", readOnly: true },
        has: { hint: "is this path or URL bookmarked", sig: "<ref>", readOnly: true },
        add: { hint: "bookmark {ref|path, title, folder}", sig: "<json>" },
        remove: { hint: "drop a bookmark", sig: "<ref>" },
      });
    }
    on(ev, fn) {
      if (typeof fn !== "function") throw new Error("on needs fn");
      const name = String(ev || "");
      if (!this._bus.has(name)) this._bus.set(name, new Set());
      this._bus.get(name).add(fn);
      return () => this._bus.get(name).delete(fn);
    }
    emit(ev, data) {
      if (this._able) this._able.heard(ev, data);
      const set = this._bus.get(String(ev || ""));
      if (!set) return;
      for (const fn of set) {
        try { fn(data); } catch (e) { console.error("emit", ev, e); }
      }
    }
    appStatePath(name) {
      const n = String(name || "").replace(/\.json$/i, "").replace(/[^a-z0-9_-]/gi, "");
      if (!n) throw new Error("appStatePath needs name");
      return [...this.trust.profileHome(), "config", n];
    }

    // User-tree seed. OS stack seeding is boot.seedSysIfNeeded (before signed loadDynamic).
    async _firstBoot() {
      if (!window.LT.seedSysIfNeeded) throw new Error("seedSysIfNeeded missing");
      await window.LT.seedSysIfNeeded(this.db);
      const seedOpts = { claimTs: U.seedClaimTs() };
      const names = window.LT.CONFIG_PART_NAMES;
      if (!names || !names.length) throw new Error("CONFIG_PART_NAMES missing");
      for (const name of names) {
        const segs = this.trust.configPartPath(name);
        if (await this.db.resolve(segs) === undefined) {
          if (CONFIG_DEFAULTS[name] === undefined) throw new Error("no default for config/" + name);
          await this.db.writeJSON(segs, OVERRIDE_PARTS.has(name) ? {} : CONFIG_DEFAULTS[name], null, seedOpts);
        } else if (OVERRIDE_PARTS.has(name)) {
          const doc = await this.readConfigPart(name);
          if (U.canon(doc) !== U.canon(this._overrides(name, doc))) await this.writeConfigPart(name, doc);
        }
      }
      if (window.LT.Wire && !window.LT.Wire.has(this.id.pubHex))
        window.LT.Wire.save(this.id.pubHex, {
          device: (window.LT.isNw && LT.isNw()) ? "workstation" : DEFAULTS.device,
        });
      if (await this.db.resolve(this.trust.policyPath()) === undefined) {
        const defaults = DEFAULTS.defaultPathTags;
        if (!defaults) throw new Error("defaultPathTags missing");
        const doc = {};
        for (const [root, tags] of Object.entries(defaults)) doc[root] = tags;
        await this.trust.writePolicyDoc(doc, seedOpts);
      }
      await this._followMoves().catch((e) => console.warn("moves", e));
      await this._installBundledApps().catch((e) => console.warn("bundled apps", e));
      await this._seedFoundation();
    }
    async _installBundledApps() {
      const apps = window.LT && Array.isArray(window.LT._bundledApps) ? window.LT._bundledApps : [];
      if (!apps.length) return;
      const cur = await this.listInstall().catch(() => []);
      const have = new Set(cur.map((e) => e.path.join("\n")));
      for (const a of apps) {
        const key = toSegs(a.path).join("\n");
        if (!key || have.has(key)) continue;
        await this.install({ name: a.name, path: a.path, shelf: a.shelf || undefined });
        have.add(key);
      }
    }
    /** Programs that moved keep their place in this person's menu; what I signed at the old path goes. */
    async _followMoves() {
      const LT = window.LT, from = LT._seededFrom || 0; LT._seededFrom = 0;
      const list = await this.readConfigPart("install");
      if (!Array.isArray(list)) return;
      let touched = false;
      const seen = new Set(), out = [];
      for (const e of list) {
        const row = this._normInstall(e), to = toSegs(LT.movedPath(row.path));
        if (to.join("\n") !== row.path.join("\n")) { row.path = to; delete row.shelf; touched = true; }
        // Once, when the system itself grew past the version that changed the shelves.
        const base = to[0] === "hub" ? to.slice(1).join("/") : "";
        if (from && from < 210 && ["engine/knowledge", "engine/mi", "engine/key"].includes(base) && (!row.shelf || row.shelf.join() === LT.BASE_APP_SHELF.join())) { row.shelf = LT.appShelf(base); touched = true; }
        const key = row.path.join("\n");
        if (seen.has(key)) { touched = true; continue; }
        seen.add(key); out.push(row);
      }
      if (touched) await this.writeConfigPart("install", out);
      for (const [old, now] of LT.MOVED) {
        // What it kept on this device, and what I allowed it, go along.
        for (const pre of [["app"], ["os", "perm"], ["os", "audit"]]) for (const key of new Set([[...pre, ...old].join("\n"), ...((await this.local.keys([...pre, ...old]).catch(() => [])) || [])])) {
          const p = String(key).split("\n"), at = pre.length; if (!old.every((x, i) => p[at + i] === x) || (await this.local.get(p).catch(() => null)) == null) continue;
          const to = [...pre, ...now, ...p.slice(at + old.length)]; if ((await this.local.get(to).catch(() => null)) == null) await this.local.set(to, await this.local.get(p));
          await this.local.del(p).catch(() => {});
        }
        const mine = [];
        await this.ledger.each(old.join("\n"), (c) => { if (c.hash && c.pub === this.id.pubHex) mine.push(String(c.path).split("\n")); });
        for (const p of mine) if (old.every((x, i) => p[i] === x)) await this.db.remove(p).catch(() => {});
      }
    }

    _foundationContactKey() { return ["os", "foundation-contact"]; }
    async _seedFoundation() {
      const f = window.LT && LT.FOUNDATION;
      if (!f || !f.pub || !f.tid || !this.trust || !this.local) return;
      const mine = String(this.id.pubHex || "").toLowerCase();
      const pub = String(f.pub).toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(pub) || pub === mine) return;
      const mark = await this.local.get(this._foundationContactKey()).catch(() => null);
      if (mark && mark.decided) return;
      const tags = await this.trust.tagsOf(pub);
      const people = tags.filter((t) => !(window.LT.isThreadTag && LT.isThreadTag(t)));
      if (!people.length) {
        await this.trust.setPeer(f.tid, pub, ["chat", "hub"], { laws: false });
        const raw = "E:15:D:O:" + (window.LT.threadTag ? LT.threadTag(pub) : ("p:" + pub));
        const to = (window.LT && LT.TO_SEG) || "to";
        await this.trust.setPathTags(this.trust.chatPath(f.tid, pub), [raw]);
        await this.trust.setPathTags(["profile", f.tid, pub, to, this.id.traceid, mine], [raw]);
        await this.trust.adoptTag("hub");
      }
      await this.local.set(this._foundationContactKey(), { decided: true });
    }

    async readConfigPart(name) {
      if (!(window.LT.CONFIG_PART_NAMES || []).includes(name)) throw new Error("unknown config part: " + name);
      const segs = this.trust.configPartPath(name);
      const v = await this.trust.bestOwn(segs);
      if (!v) return undefined;
      const j = await this.blobs.getJSON(v.hash);
      if (j === undefined) throw new Error("config blob missing: " + name);
      return j;
    }

    _carrySecretStoreKey() { return ["carry", "secrets"]; }

    async _readLaneSecrets() {
      const raw = await this.local.get(this._carrySecretStoreKey());
      return (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    }

    async _saveLaneSecrets(map) {
      this._carrySecrets = map;
      await this.local.set(this._carrySecretStoreKey(), map);
    }

    _stripCarryForSign(carryDoc) {
      const C = window.LT.Carry;
      const secrets = {};
      const lanes = (carryDoc.lanes || []).map((l) => {
        const at = l.at && typeof l.at === "object" && !Array.isArray(l.at) ? Object.assign({}, l.at) : {};
        const key = C.laneKey({ kind: l.kind, at });
        const prev = (this._carrySecrets || {})[key] || {};
        const sec = Object.assign({}, prev);
        let secret = false;
        if (at.user) { sec.user = at.user; secret = true; }
        if (at.pass) { sec.pass = at.pass; secret = true; }
        if (at.token) { sec.token = at.token; secret = true; }
        delete at.user;
        delete at.pass;
        delete at.token;
        if (secret || sec.user || sec.pass || sec.token) secrets[key] = sec;
        return Object.assign({}, l, { at });
      });
      return { doc: Object.assign({}, carryDoc, { lanes }), secrets };
    }

    _mergeLaneSecrets(lanes, map) {
      const C = window.LT.Carry;
      return (lanes || []).map((l) => {
        const sec = map[C.laneKey(l)];
        if (!sec) return l;
        const at = Object.assign({}, l.at || {});
        if (sec.user !== undefined) at.user = sec.user;
        if (sec.pass !== undefined) at.pass = sec.pass;
        if (sec.token !== undefined) at.token = sec.token;
        return Object.assign({}, l, { at });
      });
    }

    _laneHasSecret(lane) {
      const sec = (this._carrySecrets || {})[window.LT.Carry.laneKey(lane)];
      return !!(sec && (sec.user || sec.pass || sec.token));
    }

    async _carrySuggest() {
      const C = window.LT.Carry;
      const mine = new Set();
      for (const l of (this.config.carry.lanes || [])) {
        if (!l.on) continue;
        const adapter = C.get(l.kind);
        if (!adapter || adapter.cls === "peer") continue;
        mine.add(C.laneKey(l));
      }
      const counts = new Map();
      const seen = new Map();
      let dir;
      try { dir = this.trust.directory(); } catch { dir = []; }
      for (const row of dir) {
        const tid = String(row.traceid || row.tid || "").trim();
        const pub = String(row.pub || "").trim();
        if (!tid || !pub) continue;
        const peerKey = tid + "\0" + pub;
        const segs = [...this.trust.peerHome(tid, pub), "config", "carry"];
        let doc;
        try { doc = await this.db.resolveJSON(segs); } catch { continue; }
        if (!doc || !Array.isArray(doc.lanes)) continue;
        for (const l of doc.lanes) {
          if (!l || !l.on) continue;
          const kind = String(l.kind || "");
          const adapter = C.get(kind);
          if (!adapter || adapter.cls === "peer") continue;
          const at = C.stripAtSecrets(l.at);
          const idKey = C.laneKey({ kind, at });
          let peers = seen.get(idKey);
          if (!peers) { peers = new Set(); seen.set(idKey, peers); }
          if (peers.has(peerKey)) continue;
          peers.add(peerKey);
          let entry = counts.get(idKey);
          if (!entry) {
            entry = { kind, at: Object.assign({}, at), users: 0 };
            counts.set(idKey, entry);
          }
          entry.users++;
        }
      }
      return [...counts.values()]
        .map((e) => ({
          kind: e.kind,
          at: e.at,
          users: e.users,
          mine: mine.has(C.laneKey({ kind: e.kind, at: e.at })),
        }))
        .sort((a, b) => b.users - a.users);
    }
    /**
     * Where every net setting actually lives, with its signed value. Answers the two
     * questions a settings screen must not fudge: does this follow me to my other devices,
     * and can a friend read it? Net parts sit under my contact home, so a peer holding the
     * matching path-law syncs them like any other file; the device tier is localStorage and
     * does not travel. Desk parts belong to the shell, not here. Read-only — writing still
     * goes through setConfig so nothing skips signing.
     */
    async netConfig() {
      const out = [];
      for (const name of window.LT.NET_PART_NAMES || []) {
        const segs = this.trust.configPartPath(name);
        const law = await this.trust.pathTagsFor(segs).catch(() => null);
        const signed = await this.readConfigPart(name).catch(() => undefined);
        out.push({
          part: name,
          scope: "signed",
          path: segs,
          law: law && !law.cut ? (law.tags || []).map((t) => t.raw) : [],
          at: law && law.at != null ? String(law.at).split("\n") : null,
          value: OVERRIDE_PARTS.has(name) ? this._pickPart(name, this._overrides(name, signed)) : signed,
          signed,
        });
      }
      out.push({
        part: "device", scope: "local", path: null, law: [], at: null,
        value: window.LT.Wire.load(this.id.pubHex),
      });
      return out;
    }

    async writeConfigPart(name, value) {
      if (!(window.LT.CONFIG_PART_NAMES || []).includes(name)) throw new Error("unknown config part: " + name);
      if (name === "carry") {
        const { doc, secrets } = this._stripCarryForSign(value);
        const cur = await this._readLaneSecrets();
        const live = new Set();
        for (const l of doc.lanes || []) {
          const key = window.LT.Carry.laneKey(l);
          live.add(key);
          if (secrets[key]) cur[key] = secrets[key];
          else delete cur[key];
        }
        for (const k of Object.keys(cur)) if (!live.has(k)) delete cur[k];
        await this._saveLaneSecrets(cur);
        value = doc;
      }
      if (OVERRIDE_PARTS.has(name)) value = this._overrides(name, value);
      if (name === "selfMesh") return this.db.writeJSON(this.trust.configPartPath(name), !!value, { explicit: true });
      return this.db.writeJSON(this.trust.configPartPath(name), value);
    }

    /** Existing identities seeded under the old false default follow the new true default; explicit false stays false. */
    async _resolveSelfMesh(raw) {
      if (raw === undefined || raw === null) return CONFIG_DEFAULTS.selfMesh !== false;
      if (raw !== false) return !!raw;
      const sm = await this.trust.bestOwn(this.trust.configPartPath("selfMesh")).catch(() => null);
      if (!sm) return CONFIG_DEFAULTS.selfMesh !== false;
      if (sm.meta) {
        const meta = await this.blobs.getJSON(sm.meta).catch(() => null);
        if (meta && meta.explicit === true) return false;
      }
      if (sm.ts <= U.now() - 30 * 86400000) {
        const refs = [
          this.trust.policyPath(),
          this.trust.configPartPath("openwith"),
          this.trust.configPartPath("menuFolders"),
          this.trust.configPartPath("prefs"),
          this.trust.configPartPath("carry"),
          [...PATHS.SYS_CODE, "boot.abi"],
        ];
        for (const p of refs) {
          const c = await this.trust.bestOwn(p).catch(() => null);
          if (c && Math.abs((c.ts || 0) - (sm.ts || 0)) <= 5000) return true;
        }
      }
      return false;
    }

    /** Refresh runtime config when another own device syncs a newer signed config part. Local wire & secrets stay untouched. */
    _watchSyncedConfig() {
      const waitHashes = new Set();
      let timer = 0;
      const refresh = () => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = 0;
          if (!this.id) return;
          const prev = this.config ? U.canon(this.config) : "";
          const gen = (this._cfgGen = (this._cfgGen || 0) + 1);
          this.resolveConfig().then((next) => {
            if (!this.id || gen !== this._cfgGen) return;
            const changed = U.canon(next) !== prev;
            this.config = next;
            this._applyConfigToCore();
            if (changed) this.emit("config", this.config);
          }).catch(() => {});
        }, 60);
        if (timer && typeof timer.unref === "function") timer.unref();
      };
      const onCfg = (path, pub, rec) => {
        if (!this.id || pub !== this.id.pubHex || !rec || !rec.hash) return;
        if (!this.trust.isConfigPath(path)) return;
        this.blobs.has(rec.hash).then((has) => {
          if (has) refresh();
          else waitHashes.add(rec.hash);
        }).catch(() => {});
      };
      this._cfgWatchOffs = [
        this.db.watch([...this.trust.home(), "config"], onCfg),
        this.db.watch([...this.trust.profileHome(), "config"], onCfg),
      ];
      if (this.blobs && this.blobs.onStored) {
        this._cfgWatchOffs.push(this.blobs.onStored((hash) => {
          if (!waitHashes.has(hash)) return;
          waitHashes.delete(hash);
          refresh();
        }));
      }
    }

    /**
     * Signed keys that equal the shipped default are not signed at all, so a later default
     * (a new EUSS, new clocks) reaches everyone who never chose otherwise.
     */
    _overrides(name, doc) {
      const dflt = CONFIG_DEFAULTS[name];
      const out = {};
      for (const k of Object.keys(dflt)) {
        if (!doc || doc[k] === undefined) continue;
        if (RETIRED_DEFAULTS[name + "." + k] === doc[k]) continue;
        if (U.canon(doc[k]) !== U.canon(dflt[k])) out[k] = doc[k];
      }
      return out;
    }

    /**
     * A part holds exactly the keys its default declares. Anything else is a key from an
     * older shape or another tier, and is dropped on both read and write — the tree is the
     * record, so we would rather carry nothing than carry a value nobody owns.
     */
    _pickPart(name, doc) {
      const dflt = CONFIG_DEFAULTS[name];
      const out = Object.assign({}, dflt);
      for (const k of Object.keys(dflt)) if (doc && doc[k] !== undefined) out[k] = doc[k];
      return out;
    }

    _normGateways(list) {
      const dflt = (CONFIG_DEFAULTS.carry && CONFIG_DEFAULTS.carry.gateways) || [];
      const out = [];
      for (const g of (Array.isArray(list) ? list : [])) {
        const s = String(g || "").trim().replace(/\/$/, "");
        if (!s || out.includes(s)) continue;
        try { if (new URL(s).protocol !== "https:") continue; } catch { continue; }
        if (window.LT.Carry && !LT.Carry.mayFetchUrl(s + "/ipfs/b")) continue;
        out.push(s);
        if (out.length >= 8) break;
      }
      return out.length ? out : dflt.slice();
    }
    _normRoute(route) {
      const d = (CONFIG_DEFAULTS.carry && CONFIG_DEFAULTS.carry.route) || { prefer: "auto", largeBytes: 1048576 };
      const r = route && typeof route === "object" ? route : {};
      const prefer = r.prefer === "peer" || r.prefer === "ipfs" || r.prefer === "auto" ? r.prefer : d.prefer;
      let large = Math.floor(Number(r.largeBytes));
      if (!Number.isFinite(large) || large < 1) large = d.largeBytes;
      return { prefer, largeBytes: large };
    }
    _applyGateways(carry) {
      const gws = this._normGateways(carry.gateways);
      carry.gateways = gws;
      carry.route = this._normRoute(carry.route);
      carry.lanes = (carry.lanes || []).map((l) => {
        if (l.kind !== "ipfs") return l;
        const at = Object.assign({}, l.at || {}, { gateways: gws.slice() });
        if (!at.gateway) at.gateway = gws[0] || "";
        return Object.assign({}, l, { at });
      });
      return carry.lanes;
    }
    /**
     * The one list of ways bytes may travel, in the order I would rather use them. A kind
     * nobody registered is a typo, not a policy; the first lane cannot run "alongside the
     * one above" because there is none; and something has to be willing to carry a payload
     * whose size the claim never declared, or an unsized need has nowhere to go at all.
     */
    _normLanes(lanes) {
      if (!Array.isArray(lanes) || !lanes.length) throw new Error("carry.lanes must be a non-empty array");
      const reg = window.LT.Carry;
      const known = new Set(reg ? reg.kinds() : []);
      const out = lanes.map((l, i) => {
        const at = "carry.lanes[" + i + "]";
        if (!l || typeof l !== "object") throw new Error(at + " must be object");
        const kind = String(l.kind || "");
        if (known.size && !known.has(kind)) throw new Error("unknown carrier kind: " + kind);
        const upto = Math.floor(Number(l.upto));
        if (!Number.isFinite(upto) || upto < 0) throw new Error(at + ".upto must be ≥ 0 (0 = any size)");
        const timeoutMs = Math.floor(Number(l.timeoutMs));
        if (!Number.isFinite(timeoutMs) || timeoutMs < 250) throw new Error(at + ".timeoutMs must be ≥ 250");
        let endpoint = l.at && typeof l.at === "object" && !Array.isArray(l.at) ? l.at : {};
        if (kind === "ipfs" && endpoint.gateways) {
          endpoint = Object.assign({}, endpoint);
          delete endpoint.gateways;
        }
        const name = String(l.name || "").trim().slice(0, 80);
        const row = {
          kind, upto, timeoutMs, at: endpoint,
          on: !!l.on, push: !!l.push, with: i > 0 && !!l.with,
        };
        if (name) row.name = name;
        return row;
      });
      const open = out.filter((l) => l.on && l.upto === 0);
      if (!open.length) throw new Error("carry.lanes needs one live lane with upto 0 for unsized payloads");
      if (reg && !open.some((l) => (reg.get(l.kind) || {}).cls === "peer"))
        throw new Error("carry.lanes: a peer lane must stay live at upto 0");
      return out;
    }

    /** Config parts that own runtime state elsewhere: push registry, claim clock, trust reach. */
    _applyConfigToCore() {
      if (window.LT.Carry) LT.Carry.setRegistry(new LT.Carry.CarryRegistry(this.config.carry));
      this.ledger.setRateLimit(this.config.claimRateLimit);
      const depth = Math.floor(Number(this.config.trustDepth));
      this.trust.trustDepth = Number.isFinite(depth) && depth >= 0 ? Math.min(16, depth) : 5;
      if (this.port && !this.config.selfMesh && this.id && typeof this.port.dropPeerJobs === "function") {
        this.port.dropPeerJobs(this.id.pubHex);
      }
    }

    /**
     * Two tiers, no overlap. Wire = this machine (preset, then its local overrides).
     * Signed parts = policy this identity carries to every device and shows its peers.
     * They are merged in that order and never compete for the same key.
     */
    async resolveConfig() {
      const need = async (name) => {
        const v = await this.readConfigPart(name);
        if (v === undefined) throw new Error("unsigned config missing: " + name);
        return v;
      };
      const rawSelfMesh = await this.readConfigPart("selfMesh").catch(() => undefined);
      const selfMesh = await this._resolveSelfMesh(rawSelfMesh);
      const signedSignal = await need("signal");
      const signal = this._pickPart("signal", signedSignal);
      // A tree that only pinned signalUrl keeps that one server. signals is opt-in.
      if (!signedSignal || signedSignal.signals === undefined) {
        const u = String(signal.signalUrl || "").trim();
        signal.signals = /^wss?:\/\//i.test(u) ? [u] : [];
      }
      const port = this._pickPart("port", await need("port"));
      const prefs = this._pickPart("prefs", await need("prefs"));
      const caps = this._pickPart("caps", await need("caps"));
      const greet = this._pickPart("greet", await need("greet"));
      const carry = this._pickPart("carry", await need("carry"));
      if (Array.isArray(carry.lanes)) {
        carry.lanes = carry.lanes.map((l) => Object.assign({}, l, {
          at: window.LT.Carry.stripAtSecrets(l.at),
        }));
      }
      carry.lanes = this._normLanes(carry.lanes);
      this._applyGateways(carry);
      this._carrySecrets = await this._readLaneSecrets();
      carry.lanes = this._mergeLaneSecrets(carry.lanes, this._carrySecrets);
      const desk = {};
      for (const k of DESK_PARTS) {
        let v = await need(k);
        if (k === "install") v = (v || []).map((e) => this._normInstall(e)).filter((e) => e.path.length);
        if (k === "menuFolders") v = (v || []).map((s) => this._normMenuFolder(s)).filter((s) => s.length);
        desk[k] = v;
      }
      const local = this._localWire ? Object.assign({}, this._localWire) : window.LT.Wire.load(this.id.pubHex);
      if (!DEVICE_PRESETS[local.device]) throw new Error("unknown device: " + local.device);
      return Object.assign({}, DEVICE_PRESETS[local.device], local, port, signal, prefs, {
        selfMesh: !!selfMesh,
        caps,
        greet, carry,
        ...desk, desk,
      });
    }

    async setConfig(patch) {
      const p = patch;
      if (!p || typeof p !== "object") throw new Error("setConfig needs object");

      const wire = {};
      for (const k of window.LT.WIRE_KEYS) if (p[k] !== undefined) wire[k] = p[k];
      if (Object.keys(wire).length) window.LT.Wire.save(this.id.pubHex, wire);

      if (p.selfMesh !== undefined) await this.writeConfigPart("selfMesh", !!p.selfMesh);

      if (p.signalUrl !== undefined || p.signals !== undefined || p.iceServers !== undefined || p.signal !== undefined
          || p.opsBridgeUrl !== undefined) {
        const cur = this._pickPart("signal", await this.readConfigPart("signal"));
        if (p.signal !== undefined) {
          if (!p.signal || typeof p.signal !== "object") throw new Error("signal must be object");
          Object.assign(cur, p.signal);
        }
        if (p.signals !== undefined) {
          if (!Array.isArray(p.signals)) throw new Error("signals must be array");
          const urls = [];
          for (const u of p.signals) {
            const s = String(u || "").trim();
            if (!s) continue;
            if (!/^wss?:\/\//i.test(s)) throw new Error("signal must be ws:// or wss://");
            if (!urls.includes(s)) urls.push(s);
          }
          if (!urls.length) throw new Error("signals needs a url");
          cur.signals = urls.slice(0, 8);
          cur.signalUrl = urls[0];
        }
        if (p.signalUrl !== undefined) {
          cur.signalUrl = String(p.signalUrl).trim();
          if (cur.signalUrl && !/^wss?:\/\//i.test(cur.signalUrl)) throw new Error("signalUrl must be ws:// or wss://");
          const rest = (Array.isArray(cur.signals) ? cur.signals : []).filter((u) => u !== cur.signalUrl);
          cur.signals = [cur.signalUrl, ...rest].filter(Boolean);
        }
        if (p.iceServers !== undefined) {
          if (!Array.isArray(p.iceServers)) throw new Error("iceServers must be array");
          cur.iceServers = p.iceServers;
        }
        if (p.opsBridgeUrl !== undefined) {
          const u = String(p.opsBridgeUrl).trim();
          if (u && !/^wss?:\/\//i.test(u)) throw new Error("opsBridgeUrl must be ws:// or wss://");
          cur.opsBridgeUrl = u;
        }
        await this.writeConfigPart("signal", cur);
        if (p.signals !== undefined || p.signalUrl !== undefined) {
          const caps = this._pickPart("caps", await this.readConfigPart("caps"));
          caps.signal = (cur.signals || []).slice(0, 4);
          await this.writeConfigPart("caps", caps);
        }
      }

      const portKeys = ["dwellMs", "freqGraceMs", "claimRateLimit", "portAutoStart", "trustDepth", "live"];
      if (p.port !== undefined || portKeys.some((k) => p[k] !== undefined)) {
        const cur = this._pickPart("port", await this.readConfigPart("port"));
        if (p.port !== undefined) {
          if (!p.port || typeof p.port !== "object") throw new Error("port must be object");
          Object.assign(cur, p.port);
        }
        for (const k of portKeys) if (p[k] !== undefined) cur[k] = p[k];
        if (p.live !== undefined) {
          const n = Math.floor(Number(p.live));
          cur.live = Number.isFinite(n) && n > 0 ? Math.min(100000, n) : 0;
        }
        await this.writeConfigPart("port", this._pickPart("port", cur));
      }

      if (p.greet !== undefined) {
        if (!p.greet || typeof p.greet !== "object") throw new Error("greet must be object");
        const cur = this._pickPart("greet", await this.readConfigPart("greet"));
        await this.writeConfigPart("greet", this._pickPart("greet", Object.assign(cur, p.greet)));
      }

      if (p.caps !== undefined) {
        if (!p.caps || typeof p.caps !== "object") throw new Error("caps must be object");
        const cur = this._pickPart("caps", await this.readConfigPart("caps"));
        const next = Object.assign({}, cur, p.caps);
        if (p.caps.relay !== undefined) {
          if (!p.caps.relay || typeof p.caps.relay !== "object") throw new Error("caps.relay must be object");
          next.relay = Object.assign({}, cur.relay || {}, p.caps.relay);
        }
        if (p.caps.roles !== undefined) {
          if (!Array.isArray(p.caps.roles)) throw new Error("caps.roles must be array");
          next.roles = p.caps.roles;
        }
        if (p.caps.signal !== undefined) {
          if (!Array.isArray(p.caps.signal)) throw new Error("caps.signal must be array");
          next.signal = p.caps.signal;
        }
        if (p.caps.push !== undefined) {
          if (p.caps.push && typeof p.caps.push !== "object") throw new Error("caps.push must be object");
          next.push = p.caps.push;
        }
        if (p.caps.pushVia !== undefined) {
          if (p.caps.pushVia == null) next.pushVia = null;
          else {
            const via = this._normPushVia(p.caps.pushVia);
            if (!via) throw new Error("caps.pushVia needs tid and pub");
            next.pushVia = via;
          }
        }
        if (p.caps.relay === true) next.relay = Object.assign({}, cur.relay || {}, { offer: true });
        await this.writeConfigPart("caps", this._pickPart("caps", next));
      }

      if (p.carry !== undefined) {
        if (!p.carry || typeof p.carry !== "object") throw new Error("carry must be object");
        const cur = this._pickPart("carry", await this.readConfigPart("carry"));
        const next = Object.assign({}, cur, p.carry);
        if (p.carry.lanes !== undefined) next.lanes = this._normLanes(p.carry.lanes);
        if (p.carry.gateways !== undefined) next.gateways = this._normGateways(p.carry.gateways);
        if (p.carry.route !== undefined) next.route = this._normRoute(p.carry.route);
        await this.writeConfigPart("carry", this._pickPart("carry", next));
      }

      if (p.pushProvider !== undefined || p.prefs !== undefined) {
        const cur = this._pickPart("prefs", await this.readConfigPart("prefs"));
        if (p.prefs !== undefined) {
          if (!p.prefs || typeof p.prefs !== "object") throw new Error("prefs must be object");
          Object.assign(cur, p.prefs);
        }
        if (p.pushProvider !== undefined) cur.pushProvider = p.pushProvider;
        if (cur.pushProvider != null) {
          const spec = cur.pushProvider;
          if (!spec || typeof spec !== "object") throw new Error("pushProvider must be object");
          const pub = String(spec.pub || "").toLowerCase();
          const tid = String(spec.tid || "").trim();
          if (!/^[0-9a-f]{64}$/.test(pub) || !tid) throw new Error("pushProvider needs tid and pub");
          cur.pushProvider = { tid: tid, pub: pub };
        }
        await this.writeConfigPart("prefs", this._pickPart("prefs", cur));
      }

      if (p.desk !== undefined && (!p.desk || typeof p.desk !== "object")) throw new Error("desk must be object");
      for (const k of DESK_PARTS) {
        let v = p[k];
        if (v === undefined && p.desk) v = p.desk[k];
        if (v === undefined) continue;
        if (k === "install") {
          if (!Array.isArray(v)) throw new Error("install must be array");
          v = v.map((e) => this._normInstall(e)).filter((e) => e.path.length);
        }
        if (k === "menuFolders") {
          if (!Array.isArray(v)) throw new Error("menuFolders must be array");
          v = v.map((s) => this._normMenuFolder(s)).filter((s) => s.length);
        }
        await this.writeConfigPart(k, v);
      }

      const before = this.config ? U.canon(LT.pipeStance(this.config)) : null;
      const gen = (this._cfgGen = (this._cfgGen || 0) + 1);
      const nextCfg = await this.resolveConfig();
      if (gen === this._cfgGen) {
        this.config = nextCfg;
        this._applyConfigToCore();
      }

      if (p.signalUrl !== undefined || p.signals !== undefined || p.iceServers !== undefined || p.signal !== undefined) {
        await this._rebuildP2P();
      }
      // A pipe term is part of what a peer agreed to, so changing it is the same event as
      // editing a path-law. One announcement; greet and port each answer for their scope.
      if (before !== null && before !== U.canon(LT.pipeStance(this.config))) {
        this.trust.bumpStance();
      }
      this.emit("config", this.config);
      return this.config;
    }

    async startSession(root) {
      if (!root) throw new Error("startSession needs root");
      this._sessionRoot = root;
      root.innerHTML = "";
      const shell = this._shellPath();
      await this.run(shell, root, shell);
    }
    async reloadSystem() {
      if (!window.LT.reloadBase) throw new Error("reloadBase missing");
      const report = await window.LT.reloadBase(this.db);
      const failed = report.filter((r) => r.from === "ERROR");
      if (failed.length) throw new Error("reload failed: " + failed.map((r) => r.rel + " " + (r.error || "")).join("; "));
      try { if (this.port && this.port.running) this.port.stop(); } catch {}
      if (this._gcTimer) clearInterval(this._gcTimer);
      const fresh = window.LT.refreshCore({ ledger: this.ledger, blobs: this.blobs, local: this.local }, this.id);
      const next = await Kernel.boot(this.id, fresh);
      window.kernel = next;
      if (window.LT.cli && window.LT.cli.attach) window.LT.cli.attach(next);
      if (this._sessionRoot) await next.startSession(this._sessionRoot);
      return report;
    }

    async halt() {
      try { await this._pushUnreg(); } catch {}
      // End every timer, watcher, and mounted module BEFORE wiping `this.id`.
      try { if (this.trust && this.trust.stop) this.trust.stop(); } catch {}
      try { if (this._pushRosterT) clearTimeout(this._pushRosterT); } catch {}
      try { if (this._gcTimer) clearInterval(this._gcTimer); } catch {}
      this._gcTimer = 0;
      try { if (this._cfgWatchOffs) for (const off of this._cfgWatchOffs) off(); } catch {}
      this._cfgWatchOffs = null;
      try { if (window.LT.Activity && LT.Activity.stop) LT.Activity.stop(this); } catch {}
      try { if (this.port && this.port.live) this.port.live.stop(); } catch {}
      try { if (this.port && this.port.running) this.port.stop(); } catch {}
      try { this.emit("identity", { halted: true }); } catch {}
      try { if (this.db && this.db._watchers) this.db._watchers.clear(); } catch {}
      try { if (this.ledger) this.ledger.onChange = null; } catch {}
      try { if (this.p2p && this.p2p._helloTimer) clearInterval(this.p2p._helloTimer); } catch {}
      try { if (this.p2p && this.p2p.signal) this.p2p.signal.close(); } catch {}
      try { if (this.ledger && this.ledger.tree) this.ledger.tree.close(); } catch {}
      try { if (this.blobs && this.blobs.tree) this.blobs.tree.close(); } catch {}
      this._sessionRoot = null;
      window.LT.Identity.wipe(this.id);
      this.id = null;
      if (window.kernel === this) window.kernel = null;
      try { if (window.LT.cli && window.LT.cli.detach) window.LT.cli.detach(); } catch {}
    }

    /** Switch this live kernel in-place to a new identity + core WITHOUT losing open windows (#root). */
    async switchIdentityInPlace(newId, newCore, opts = {}) {
      if (!newId || !newCore || !newCore.ledger || !newCore.blobs || !newCore.local) {
        throw new Error("switchIdentityInPlace requires newId and newCore");
      }
      const oldId = this.id;
      const oldLedger = this.ledger, oldBlobs = this.blobs, oldLocal = this.local;
      try { if (this.trust && this.trust._stanceTimer) { clearTimeout(this.trust._stanceTimer); this.trust._stanceTimer = null; } } catch {}
      try { if (this.port && this.port.live) this.port.live.stop(); } catch {}
      try { if (this.port && this.port.running) this.port.stop(); } catch {}
      try { if (this.p2p && this.p2p._helloTimer) clearInterval(this.p2p._helloTimer); } catch {}
      try { if (this.p2p && this.p2p.close) this.p2p.close(); else if (this.p2p && this.p2p.signal) this.p2p.signal.close(); } catch {}

      this.id = newId;
      this.ledger = newCore.ledger;
      this.blobs = newCore.blobs;
      this.local = newCore.local;
      this.trust = newCore.trust;
      this.db = newCore.db;
      this.db.onMiss = (segs, hash) => {
        if (segs[0] === PATHS.HUB[0] && this.port && this.port.demand) this.port.demand(hash, segs);
      };

      // Preserve machine-local wire overrides (signal server, ICE, etc.) across in-place key move!
      try {
        if (window.LT.Wire && typeof window.LT.Wire.load === "function" && typeof window.LT.Wire.save === "function") {
          const oldWire = window.LT.Wire.load(oldId.pubHex);
          if (oldWire && Object.keys(oldWire).length) window.LT.Wire.save(newId.pubHex, oldWire);
        }
      } catch {}

      this.config = await this.resolveConfig();
      this._applyConfigToCore();
      try { if (this._cfgWatchOffs) for (const off of this._cfgWatchOffs) off(); } catch {}
      this._watchSyncedConfig();
      this.port = new window.LT.Port(this);
      this.greet = new window.LT.Greet(this);
      this.emit("identity", { pub: newId.pubHex, tid: newId.traceid, movedFrom: oldId.pubHex });

      // Reload stateful OS modules on the new stores without disturbing #root open windows
      if (window.LT.Pkg) window.LT.Pkg.mount(this);
      if (window.LT.GitHub) window.LT.GitHub.mount(this);
      if (window.LT.Bond) await window.LT.Bond.mount(this).catch(() => {});
      if (window.LT.Wallet) await window.LT.Wallet.mount(this).catch(() => {});
      if (window.LT.Lock) await window.LT.Lock.mount(this).catch(() => {});
      if (window.LT.Mine) window.LT.Mine.mount(this);
      if (window.LT.Cosign) await window.LT.Cosign.mount(this).catch(() => {});

      if (!opts.skipP2P) await this._rebuildP2P().catch(() => {});
      try { if (oldLedger && oldLedger.tree && oldLedger !== newCore.ledger) oldLedger.tree.close(); } catch {}
      try { if (oldBlobs && oldBlobs.tree && oldBlobs !== newCore.blobs) oldBlobs.tree.close(); } catch {}
      try { if (oldLocal && oldLocal.tree && oldLocal !== newCore.local) oldLocal.tree.close(); } catch {}
      if (!opts.keepOldSeed) { try { window.LT.Identity.wipe(oldId); } catch {} }
      return { ok: true, oldPub: oldId.pubHex, newPub: newId.pubHex, newTid: newId.traceid };
    }

    _shellPath() {
      return toSegs((window.LT.DEFAULTS && LT.DEFAULTS.shellPath) || ["hub", "engine", "shell"]);
    }
    _isShell(path) {
      return this._appKey(path) === this._appKey(this._shellPath());
    }
    // ---- install (= pin/menu) + service stance (ask → autostart|background → running → kiosk) ----
    // /hub = public library (programs, docs, any non-private share).
    // install = signed into this environment → user-facing "apps" (start menu / dock).
    // Stance (ask → autostart|background|running|kiosk) ≠ install. canRun = runnable /hub path.
    _normInstall(e) {
      const path = toSegs(e && e.path);
      const row = { path, name: String((e && e.name) || (path[path.length - 1] || "app")) };
      if (e && e.on != null) row.on = !!e.on;
      if (e && e.menu === false) row.menu = false;
      if (e && e.lock) row.lock = true;
      if (e && e.native) row.native = true;
      // Profile-local Start-menu folder; falls back to hub meta.shelf when absent.
      if (e && Array.isArray(e.shelf)) row.shelf = e.shelf.map((s) => String(s || "").trim()).filter(Boolean);
      if (e && e.background) {
        row.background = true;
        row.autostart = true;
      } else if (e && e.autostart != null) {
        row.autostart = !!e.autostart;
      }
      if (e && e.kiosk != null) row.kiosk = !!e.kiosk;
      if (e && e.hideFab != null) row.hideFab = !!e.hideFab;
      return row;
    }
    _bgLocked(path) {
      const key = this._appKey(path);
      const nat = this._bgNative.get(key);
      if (nat && nat.lock) return true;
      const row = ((this.config && this.config.install) || []).find((e) => this._appKey(e.path) === key);
      return !!(row && row.lock);
    }
    _appKey(path) { return toSegs(path).join("\n"); }
    _invalidateAppShelf(path) {
      const segs = toSegs(path);
      if (!segs.length || segs[0] !== "hub") return;
      if (segs.length === 1) this._appShelf.clear();
      else this._appShelf.delete(segs.join("\n"));
    }
    async _appShelfSegs(path) {
      const key = this._appKey(path);
      const v = await this.db.verdict(path);
      const metaHash = (v && v.meta) || "";
      const hit = this._appShelf.get(key);
      if (hit && hit.metaHash === metaHash) return hit.shelf;
      const meta = await this.db.meta(path);
      const shelf = meta && Array.isArray(meta.shelf) ? meta.shelf : [];
      this._appShelf.set(key, { metaHash, shelf });
      return shelf;
    }
    async _writeInstall(list) {
      await this.writeConfigPart("install", list.map((e) => this._normInstall(e)).filter((e) => e.path.length));
      this.config = await this.resolveConfig();
      const next = await this.listInstall();
      this.emit("install", next);
      return next;
    }
    _normMenuFolder(shelf) {
      return (Array.isArray(shelf) ? shelf : []).map((s) => String(s || "").trim()).filter(Boolean);
    }
    async listMenuFolders() {
      const list = await this.readConfigPart("menuFolders");
      if (list != null && !Array.isArray(list)) throw new Error("menuFolders is not an array");
      return (list || []).map((s) => this._normMenuFolder(s)).filter((s) => s.length);
    }
    async _writeMenuFolders(list) {
      const seen = new Set();
      const out = [];
      for (const s of (list || []).map((x) => this._normMenuFolder(x)).filter((x) => x.length)) {
        const k = s.join("\n");
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(s);
      }
      await this.writeConfigPart("menuFolders", out);
      this.config = await this.resolveConfig();
      this.emit("install", await this.listInstall());
      return out;
    }
    /** Persist an empty Start-menu shelf (and all prefixes). Signed menuFolders config. */
    async ensureMenuFolder(shelf) {
      const s = this._normMenuFolder(shelf);
      if (!s.length) throw new Error("ensureMenuFolder needs shelf");
      const list = await this.listMenuFolders();
      let dirty = false;
      const next = list.slice();
      for (let i = 1; i <= s.length; i++) {
        const pref = s.slice(0, i);
        const pk = pref.join("\n");
        if (next.some((x) => x.join("\n") === pk)) continue;
        next.push(pref);
        dirty = true;
      }
      return dirty ? this._writeMenuFolders(next) : next;
    }
    /** Rewrite shelf prefix on install rows + menuFolders. */
    async renameMenuShelf(oldShelf, newName) {
      const old = this._normMenuFolder(oldShelf);
      const name = String(newName || "").trim();
      if (!old.length) throw new Error("renameMenuShelf needs shelf");
      if (!name || name.includes("/") || name.includes("\n")) throw new Error("bad folder name");
      const neu = [...old.slice(0, -1), name];
      const oldKey = old.join("\n");
      const neuKey = neu.join("\n");
      if (oldKey === neuKey) return { shelf: neu };
      const folders = (await this.listMenuFolders()).map((s) => {
        const k = s.join("\n");
        if (k === oldKey) return neu.slice();
        if (k.startsWith(oldKey + "\n")) return [...neu, ...s.slice(old.length)];
        return s;
      });
      await this._writeMenuFolders(folders);
      const list = await this.listInstall();
      let dirty = false;
      for (const e of list) {
        if (!Array.isArray(e.shelf) || !e.shelf.length) continue;
        const k = e.shelf.join("\n");
        if (k === oldKey) { e.shelf = neu.slice(); dirty = true; }
        else if (k.startsWith(oldKey + "\n")) { e.shelf = [...neu, ...e.shelf.slice(old.length)]; dirty = true; }
      }
      if (dirty) await this._writeInstall(list);
      return { shelf: neu };
    }
    /** Drop folder (+ descendants) from menuFolders. Apps under it move to parent shelf. */
    async removeMenuShelf(shelf) {
      const old = this._normMenuFolder(shelf);
      if (!old.length) throw new Error("removeMenuShelf needs shelf");
      const oldKey = old.join("\n");
      const parent = old.slice(0, -1);
      const folders = (await this.listMenuFolders()).filter((s) => {
        const k = s.join("\n");
        return k !== oldKey && !k.startsWith(oldKey + "\n");
      });
      await this._writeMenuFolders(folders);
      const list = await this.listInstall();
      let dirty = false;
      for (const e of list) {
        if (!Array.isArray(e.shelf) || !e.shelf.length) continue;
        const k = e.shelf.join("\n");
        if (k === oldKey || k.startsWith(oldKey + "\n")) {
          e.shelf = parent.slice();
          dirty = true;
        }
      }
      if (dirty) await this._writeInstall(list);
      return { shelf: old, parent };
    }
    async listInstall() {
      const list = await this.readConfigPart("install");
      if (list != null && !Array.isArray(list)) throw new Error("install is not an array");
      return (list || []).map((e) => this._normInstall(e)).filter((e) => e.path.length);
    }
    _installRow(path) {
      const key = this._appKey(path);
      return ((this.config && this.config.install) || []).find((e) => this._appKey(e.path) === key) || null;
    }
    async listMenu() {
      const rows = (await this.listInstall()).filter((e) => e.menu !== false);
      const out = [];
      for (const e of rows) {
        const shelf = Array.isArray(e.shelf) ? e.shelf.slice() : await this._appShelfSegs(e.path);
        const name = window.LT.appLabel ? LT.appLabel(e.name, e.path) : e.name;
        out.push(Object.assign({}, e, { shelf, name }));
      }
      return out;
    }
    async listAutostart() {
      return (await this.listInstall()).filter((e) => e.autostart === true);
    }
    asked(path) {
      const row = this._installRow(path);
      return !!(row && row.autostart != null);
    }
    async listServices() {
      const map = new Map();
      for (const r of await this.listInstall()) {
        if (r.autostart != null || r.kiosk != null) map.set(this._appKey(r.path), r);
      }
      for (const r of this._bgNative.values()) map.set(this._appKey(r.path), r);
      return [...map.values()];
    }
    /** Pin to Start menu. Never grants service stance. Apps stay on /hub; shelf is profile-local. */
    async install(entry) {
      const name = String((entry && entry.name) || "").trim();
      if (!name) throw new Error("install needs name");
      const path = toSegs(entry && entry.path);
      if (!path.length) throw new Error("install needs path");
      if (this._isShell(path)) throw new Error("shell is not installable");
      const list = await this.listInstall();
      const key = path.join("\n");
      const prev = list.find((e) => e.path.join("\n") === key);
      const next = list.filter((e) => e.path.join("\n") !== key);
      const row = { name, path };
      if (prev && prev.on != null) row.on = prev.on;
      if (prev && prev.autostart != null) row.autostart = prev.autostart;
      if (prev && prev.background) row.background = true;
      if (prev && prev.kiosk != null) row.kiosk = prev.kiosk;
      if (prev && prev.hideFab != null) row.hideFab = prev.hideFab;
      if (entry.menu === false) row.menu = false;
      else if (prev && prev.menu === false) delete row.menu;
      if (entry && entry.shelf === null) {
        /* clear profile shelf override — menu falls back to hub meta */
      } else if (Array.isArray(entry.shelf)) {
        row.shelf = entry.shelf.map((s) => String(s || "").trim()).filter(Boolean);
      } else if (prev && Array.isArray(prev.shelf)) {
        row.shelf = prev.shelf.slice();
      }
      next.unshift(row);
      return this._writeInstall(next);
    }
    /** Unpin. A row that still carries a service stance stays (hidden from Start) unless deleting. */
    async uninstall(path, opts) {
      const key = this._appKey(path);
      const o = opts && typeof opts === "object" ? opts : {};
      const del = !!(o.del || o.remove);
      const list = await this.listInstall();
      const row = list.find((e) => e.path.join("\n") === key);
      if (!del && row && (row.autostart != null || row.kiosk != null || row.background)) {
        row.menu = false;
        return this._writeInstall(list);
      }
      const next = list.filter((e) => e.path.join("\n") !== key);
      await this.dropApp(path);
      const out = await this._writeInstall(next);
      if (del) {
        await this.revokeProgram(toSegs(path), { tree: o.tree !== false });
      }
      return out;
    }
    /**
     * Revoke a path (+ optional tree). If leaf has an extension, also revoke the Enter-stem
     * sibling folder (abc.js ↔ /abc) so app + data stay paired — LineTree nav contract.
     */
    async revokeProgram(path, opts) {
      const segs = toSegs(path);
      const tree = !!(opts && (opts.tree || opts.descendants || opts.subtree));
      await this.db.remove(segs, { tree });
      const stem = this.stemPath(segs);
      if (stem) await this.db.remove(stem, { tree: true });
    }
    /** Enter-stem sibling of a file path (abc.js → …/abc), or null. */
    stemPath(path) {
      const segs = toSegs(path);
      const leaf = segs[segs.length - 1] || "";
      const stem = window.LT.PathDB.stem(leaf);
      if (!stem || stem === leaf) return null;
      return [...segs.slice(0, -1), stem];
    }
    /** Endorse community verdict at path and every live descendant path (own co-sign). */
    async endorseTree(path) {
      const segs = toSegs(path);
      const key = LineTree.toPath(segs);
      const paths = new Set([key]);
      await this.ledger.each(key, (c) => {
        if (!c.hash) return;
        if (c.path !== key && !c.path.startsWith(key + "\n")) return;
        paths.add(c.path);
      });
      let n = 0;
      for (const p of paths) {
        const s = p ? p.split("\n") : [];
        const v = await this.db.verdict(s);
        if (!v || !v.hash) continue;
        await this.db.endorse(s, v.hash, v.meta || "");
        n++;
      }
      return { n };
    }
    /**
     * Move own live claims under fromPrefix to toPrefix (exact + descendants).
     * Used by Filer folder / stem-aware moves.
     */
    async moveTree(fromPath, toPath) {
      const from = toSegs(fromPath);
      const to = toSegs(toPath);
      if (!from.length || !to.length) throw new Error("moveTree needs paths");
      const oldKey = from.join("\n");
      const newKey = to.join("\n");
      if (oldKey === newKey) return { n: 0 };
      if (newKey === oldKey || newKey.startsWith(oldKey + "\n")) throw new Error("cannot move into itself");
      const mine = [];
      await this.ledger.each(oldKey, (c) => {
        if (c.pub !== this.id.pubHex || !c.hash) return;
        if (c.path !== oldKey && !c.path.startsWith(oldKey + "\n")) return;
        mine.push(c);
      });
      for (const c of mine) {
        const dest = c.path === oldKey ? newKey : newKey + "\n" + c.path.slice(oldKey.length + 1);
        await this.ledger.claim(this.id, dest.split("\n"), c.hash, c.meta);
      }
      for (const c of mine) {
        await this.ledger.claim(this.id, c.path.split("\n"), "");
      }
      return { n: mine.length };
    }
    async _setInstall(path, patch = {}, opts = {}) {
      const segs = toSegs(path);
      if (!segs.length) throw new Error("_setInstall needs path");
      if (this._isShell(segs)) throw new Error("shell is not installable");
      const stance = !!(opts && opts.stance);
      if (!stance && (patch.on !== undefined || patch.autostart !== undefined || patch.background !== undefined || patch.kiosk !== undefined || patch.hideFab !== undefined)) {
        throw new Error("use want / setAutostart / setBackground / setRunning / setKiosk");
      }
      const list = await this.listInstall();
      const key = segs.join("\n");
      let row = list.find((e) => e.path.join("\n") === key);
      if (!row) {
        row = this._normInstall({
          path: segs, name: patch.name, on: patch.on, autostart: patch.autostart, background: patch.background,
        });
        if (patch.menu == null && patch.kiosk !== undefined) row.menu = false;
        list.unshift(row);
      }
      if (patch.kiosk !== undefined) {
        if (patch.kiosk == null) delete row.kiosk;
        else row.kiosk = !!patch.kiosk;
        if (patch.kiosk !== true && patch.hideFab === undefined) {
          delete row.hideFab;
        }
      }
      if (patch.hideFab !== undefined) {
        if (patch.hideFab == null) delete row.hideFab;
        else row.hideFab = !!patch.hideFab;
      }
      if (patch.name) row.name = String(patch.name);
      if (patch.on !== undefined) row.on = !!patch.on;
      if (patch.menu === false) row.menu = false;
      else if (patch.menu === true) delete row.menu;
      if (patch.lock) row.lock = true;
      else if (patch.lock === false) delete row.lock;
      if (patch.autostart !== undefined) row.autostart = !!patch.autostart;
      if (patch.background !== undefined) {
        if (patch.background) row.background = true;
        else delete row.background;
      }
      await this._writeInstall(list);
      if (patch.on !== undefined || patch.background !== undefined) {
        const live = !!(row.on && (row.background || row.lock));
        if (live) await this.ensureApp(segs).catch((e) => console.error("ensureApp", e));
        else if (patch.on === false || patch.background === false) await this.dropApp(segs);
      }
      return row;
    }
    _granted(path) {
      const row = this._installRow(path);
      return !!(row && row.autostart === true);
    }
    /** Listed in Services: the user (or app.ask / Kiosk consent) has decided something for it. */
    _inServices(path) {
      const row = this._installRow(path);
      return !!(row && (row.autostart != null || row.kiosk != null));
    }
    async setRunning(path, on) {
      const segs = toSegs(path);
      if (this._bgLocked(segs)) throw new Error("session host is locked");
      if (!this._granted(segs)) throw new Error("not in services (ask first)");
      return this._setInstall(segs, { on: !!on }, { stance: true });
    }
    async setAutostart(path, on) {
      const segs = toSegs(path);
      if (this._isShell(segs)) throw new Error("shell autostart is fixed");
      if (!this._inServices(segs)) throw new Error("not in services (ask first)");
      const patch = { autostart: !!on, on: !!on };
      if (!on) patch.background = false;
      await this._setInstall(segs, patch, { stance: true });
      return this._installRow(segs);
    }
    async setBackground(path, on) {
      const segs = toSegs(path);
      if (this._isShell(segs)) throw new Error("shell is always the session host");
      if (!this._inServices(segs)) throw new Error("not in services (ask first)");
      if (on && !(await this.canRun(segs))) throw new Error("background requires a runnable hub program");
      const patch = on ? { background: true, autostart: true, on: true } : { background: false };
      return this._setInstall(segs, patch, { stance: true });
    }
    /** Kiosk = open in full screen. Independent of whether the multitask button may hide. */
    kiosk(path) {
      const row = this._installRow(path);
      return row && row.kiosk != null ? !!row.kiosk : null;
    }
    /** User allowed hiding the button. true | false | null. Cleared when Kiosk is turned off. */
    hideFab(path) {
      const row = this._installRow(path);
      return row && row.hideFab != null ? !!row.hideFab : null;
    }
    async setKiosk(path, on, name) {
      const segs = toSegs(path);
      if (!segs.length) throw new Error("setKiosk needs path");
      if (this._isShell(segs)) throw new Error("shell is always the session host");
      const patch = { kiosk: on == null ? null : !!on };
      if (name && !this._installRow(segs)) patch.name = String(name);
      await this._setInstall(segs, patch, { stance: true });
      this.emit("kiosk", { path: segs, on: this.kiosk(segs) });
      return this.kiosk(segs);
    }
    async setHideFab(path, on) {
      const segs = toSegs(path);
      if (!segs.length) throw new Error("setHideFab needs path");
      await this._setInstall(segs, { hideFab: on == null ? null : !!on }, { stance: true });
      this.emit("kiosk", { path: segs, on: this.kiosk(segs) });
      return this.hideFab(segs);
    }
    async declareShell(opts = {}) {
      const path = toSegs(opts.path || opts);
      if (!this._isShell(path)) throw new Error("declareShell is shell-only");
      const row = {
        path, name: String(opts.name || "shell"),
        on: true, lock: true, menu: false, native: true, autostart: true, background: true,
      };
      this._bgNative.set(this._appKey(path), row);
      this.emit("bg", { path, live: true });
      return row;
    }
    async _ask(msg) {
      return !!(window.LT && LT.ui && typeof LT.ui.confirm === "function" && await LT.ui.confirm(msg));
    }
    /** Confirm once. opts.background ⇒ autostart (/hub only). Stance ≠ install. */
    async ask(opts = {}) {
      const path = toSegs(opts.path || opts);
      if (!path.length) throw new Error("ask needs path");
      if (this._isShell(path)) throw new Error("shell uses declareShell");
      const name = String(opts.name || path[path.length - 1] || "app");
      const asBg = !!opts.background;
      if (asBg && !(await this.canRun(path))) throw new Error("background requires a runnable hub program");
      const row = this._installRow(path);
      if (!row || row.autostart == null) {
        const why = String(opts.reason || "").trim();
        const prompt = asBg
          ? "Allow “" + name + "” as a background service?"
            + (why ? "\n\n" + why : "\n\nIt stays running after login (includes autostart).")
          : "Allow “" + name + "” to autostart?"
            + (why ? "\n\n" + why : "\n\nIt opens at sign-in via /hub run or openwith register.");
        const ok = await this._ask(prompt);
        const patch = { name, autostart: ok, on: ok };
        if (ok && asBg) patch.background = true;
        if (row && row.menu === false) patch.menu = false;
        else if (!row) patch.menu = false;
        if (opts.menu === false) patch.menu = false;
        if (opts.menu === true) delete patch.menu;
        await this._setInstall(path, patch, { stance: true });
        return { autostart: ok, on: ok, background: !!(ok && asBg) };
      }
      return { autostart: !!row.autostart, on: !!row.on, background: !!row.background };
    }
    async restartApp(path) {
      const segs = toSegs(path);
      if (!segs.length) throw new Error("restartApp needs path");
      if (this._isShell(segs)) return this.reloadSystem();
      const key = this._appKey(segs);
      const nat = this._bgNative.get(key);
      const row = (await this.listInstall()).find((e) => this._appKey(e.path) === key);
      const wasOn = nat ? true : !!(row && row.on && row.background);
      await this.dropApp(segs);
      if (wasOn) await this.ensureApp(segs);
      this.emit("bg", { path: segs, live: wasOn });
      return { restarted: true, on: wasOn };
    }
    async startBg() {
      for (const row of await this.listInstall()) {
        if (row.on && row.background && (await this.canRun(row.path))) {
          await this.ensureApp(row.path).catch((e) => console.error("bg", row.name, e));
        }
      }
    }
    live(path) { return this._hosts.has(this._appKey(path)); }
    async dropApp(path) {
      const segs = toSegs(path);
      const key = segs.join("\n");
      const ns = segs[segs.length - 1] || "";
      if (ns && ns !== "shell" && ns !== "notify" && ns !== "app" && ns !== "ops") {
        try { await this.call(ns + ".stop"); } catch {}
        this.svc(ns, null);
      }
      const el = this._hosts.get(key);
      if (el) this.unmount(el);
      if (el && el.remove) el.remove();
      this._hosts.delete(key);
      this.emit("bg", { path: segs, live: false });
    }

    _bindSignal(p2p) {
      if (!p2p || !p2p.signal) return;
      p2p.signal.onPause = (reason) => this.emit("signal.paused", reason);
    }
    _bindPush(p2p) {
      if (!p2p) return;
      p2p.onLogin = () => {
        this._pushReg().catch(() => {});
        this._sendFg();
      };
      if (!this._pushVis && typeof document !== "undefined" && document.addEventListener) {
        this._pushVis = () => { this._sendFg(); this._pushReg().catch(() => {}); };
        document.addEventListener("visibilitychange", this._pushVis);
      }
      const n = typeof window !== "undefined" && window.EUSNative;
      if (n && typeof n.on === "function" && !this._pushOff) {
        this._pushOff = n.on("push.token", () => { this._pushFp = ""; this._pushReg().catch(() => {}); });
      }
    }
    _sendFg() {
      const p2p = this.p2p;
      if (!p2p || !p2p.signal || !p2p.signal.euss || !p2p._loggedIn) return;
      const fg = typeof document === "undefined" || document.visibilityState !== "hidden";
      p2p.signal.send({ type: "state", fg: !!fg });
    }
    _pushRosterSoon() {
      if (this._pushRosterT) clearTimeout(this._pushRosterT);
      const ms = this._pushRosterMs == null ? 10000 : this._pushRosterMs;
      this._pushRosterT = setTimeout(() => {
        this._pushRosterT = 0;
        this._pushReg({ force: true }).catch(() => {});
      }, ms);
    }
    _noChatTag(tag) {
      const s = String(tag || "");
      if (!s || (window.LT.isThreadTag && LT.isThreadTag(s))) return true;
      if (s === "blocked" || s === "ignored" || s === "service") return true;
      const follow = (window.LT && LT.FOLLOW_TAGS) || [];
      return follow.indexOf(s) >= 0;
    }
    async _allowsChat(pub) {
      const p = String(pub || "").toLowerCase();
      if (this._pushBlocked && this._pushBlocked.has(p)) return false;
      const tags = await this.trust.tagsOf(p);
      return tags.some((t) => !this._noChatTag(t));
    }
    async _pushAllowList(salt) {
      const dir = await this.trust.directory();
      const allow = [];
      for (const person of (dir && dir.people) || []) {
        const pub = String(person.pub || "").toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(pub) || pub === String(this.id.pubHex || "").toLowerCase()) continue;
        if (this._pushBlocked && this._pushBlocked.has(pub)) continue;
        const tags = person.tags || [];
        if (!tags.some((t) => !this._noChatTag(t))) continue;
        allow.push(U.hex(await U.sha256(U.utf8(String(salt) + pub))));
        if (allow.length >= 4096) break;
      }
      return allow;
    }
    _normPushVia(raw) {
      if (!raw || typeof raw !== "object") return null;
      const pub = String(raw.pub || "").toLowerCase();
      const tid = String(raw.tid || "").trim();
      if (!/^[0-9a-f]{64}$/.test(pub) || !tid || tid.length > 128) return null;
      return { tid: tid, pub: pub };
    }
    // Host info, then config, then the built-in marker. A host that declares nothing stays on the marker.
    _pushProvider(info) {
      const host = this._normPushVia(info && info.pushProvider);
      if (host) return host;
      const cfg = this._normPushVia(this.config && this.config.pushProvider);
      if (cfg) return cfg;
      return this._normPushVia(window.LT && LT.FOUNDATION);
    }
    _savedPushVia() {
      return this._pushVia || this._normPushVia(this.config && this.config.caps && this.config.caps.pushVia);
    }
    async _recipientPush(pub) {
      let via = null;
      try {
        const caps = this.port && typeof this.port.readCaps === "function" ? await this.port.readCaps(pub) : null;
        via = this._normPushVia(caps && caps.pushVia);
      } catch {}
      if (!via && this.port && typeof this.port.policyOf === "function") {
        const pol = this.port.policyOf(pub);
        via = this._normPushVia(pol && pol.pipe && pol.pipe.caps && pol.pipe.caps.pushVia);
      }
      if (via) return via;
      return this._normPushVia(window.LT && LT.FOUNDATION);
    }
    async _pushReg(opts) {
      const n = typeof window !== "undefined" && window.EUSNative;
      if (!n || !n.invoke || !this.id) return;
      let info;
      try { info = await n.invoke("info"); } catch { return; }
      const f = this._pushProvider(info);
      if (!f || !f.pub || String(this.id.pubHex || "").toLowerCase() === String(f.pub).toLowerCase()) return;
      const caps = info && Array.isArray(info.capabilities) ? info.capabilities : [];
      if (!caps.includes("push.token")) return;
      let tok;
      try { tok = await n.invoke("push.token"); } catch { return; }
      const platRaw = String((tok && tok.platform) || (info && info.platform) || "");
      const platform = platRaw === "android" ? "android" : "ios";
      let token = String(tok && tok.token || "");
      if (platform === "android") {
        token = token.trim();
        if (!/^[A-Za-z0-9_:.+\/=-]{32,4096}$/.test(token)) return;
      } else {
        token = token.toLowerCase();
        if (!/^[0-9a-f]{32,200}$/.test(token)) return;
      }
      const env = platform === "android"
        ? (tok.env === "sandbox" ? "sandbox" : "production")
        : (tok.env === "production" ? "production" : "sandbox");
      const topic = String((tok && (tok.topic || tok.appId)) || (info && (info.topic || info.appId)) || "");
      if (!topic) return;
      const appId = String((tok && tok.appId) || (info && info.appId) || "");
      const allowPubs = [];
      const dir = await this.trust.directory();
      for (const person of (dir && dir.people) || []) {
        const pub = String(person.pub || "").toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(pub)) continue;
        if (this._pushBlocked && this._pushBlocked.has(pub)) continue;
        if ((person.tags || []).some((t) => !this._noChatTag(t))) allowPubs.push(pub);
      }
      allowPubs.sort();
      const fp = [token, env, topic, platform, f.pub, allowPubs.join(",")].join("\n");
      if (!(opts && opts.force) && fp === this._pushFp) return;
      const saltBytes = new Uint8Array(16);
      crypto.getRandomValues(saltBytes);
      const salt = U.hex(saltBytes);
      const allow = await this._pushAllowList(salt);
      let dc = "";
      if (platform === "ios" && caps.includes("devicecheck")) {
        try {
          const d = await n.invoke("devicecheck.token");
          if (d && d.supported !== false && d.token) dc = String(d.token);
        } catch {}
      }
      const frame = { t: "push.reg", token, env, topic, platform, salt, allow };
      if (appId && /^[A-Za-z0-9._-]{1,200}$/.test(appId)) frame.appId = appId;
      if (dc) frame.dc = dc;
      const prev = this._savedPushVia();
      if (prev && prev.pub !== f.pub) {
        try {
          const old = await this.reach(prev.pub, prev.tid, 1500);
          if (old && old.authed) old.send({ t: "push.unreg" });
        } catch {}
      }
      const peer = await this.reach(f.pub, f.tid, 8000).catch(() => null);
      if (!peer || !peer.authed || !this.id) return;
      if (peer.send(frame) === false) return;
      this._pushTok = token;
      this._pushFp = fp;
      this._pushVia = { tid: f.tid, pub: f.pub };
      const cur = this._normPushVia(this.config && this.config.caps && this.config.caps.pushVia);
      if (!cur || cur.pub !== f.pub || cur.tid !== f.tid) {
        try { await this.setConfig({ caps: { pushVia: { tid: f.tid, pub: f.pub } } }); } catch {}
      }
    }
    async _pushUnreg() {
      const via = this._savedPushVia() || this._pushProvider();
      if (this._pushTok && via && via.pub && this.id) {
        try {
          const peer = await this.reach(via.pub, via.tid, 1500);
          if (peer && peer.authed) peer.send({ t: "push.unreg" });
        } catch {}
      }
      this._pushTok = "";
      this._pushFp = "";
      this._pushVia = null;
      const cur = this.config && this.config.caps && this.config.caps.pushVia;
      if (cur != null && this.id) {
        try { await this.setConfig({ caps: { pushVia: null } }); } catch {}
      }
    }
    wake(pub, opts) {
      const to = String(pub || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(to) || to === String(this.id && this.id.pubHex || "").toLowerCase()) return false;
      const kind = opts && opts.kind === "call" ? "call" : "chat";
      this._wakePush(to, kind);
      return true;
    }
    async _wakePush(to, kind) {
      const pub = String(to || "").toLowerCase();
      const mine = String(this.id && this.id.pubHex || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(pub) || pub === mine) return false;
      if (!(await this._allowsChat(pub))) return false;
      const f = await this._recipientPush(pub);
      if (!f || !f.pub) return false;
      const peer = await this.reach(f.pub, f.tid, 8000).catch(() => null);
      if (!peer || !peer.authed) return false;
      peer.send({ t: "push.wake", to: pub, kind: kind === "call" ? "call" : "chat" });
      return true;
    }
    pushBlock(pubs) {
      const set = new Set();
      for (const x of pubs || []) {
        const p = String(x || "").toLowerCase();
        if (/^[0-9a-f]{64}$/.test(p)) set.add(p);
      }
      this._pushBlocked = set;
      this._pushRosterSoon();
      return true;
    }
    _session(pub) {
      const p = String(pub || "").toLowerCase();
      const live = this.p2p && this.p2p.byPub && this.p2p.byPub.get(p);
      if (!live || !live.authed) return null;
      const channel = live.dc;
      if (channel && channel.readyState !== "open") return null;
      return live;
    }
    /** Wake runs off the UI path. No live authed session wakes now; a live one waits for post.ack. */
    _decideWake(pub, peer, delivered, hash, kind) {
      const p = String(pub || "").toLowerCase();
      const mine = String(this.id && this.id.pubHex || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(p) || p === mine) return;
      const knd = kind === "call" ? "call" : "chat";
      if (delivered && peer) this._expectAck(p, hash, knd);
      else this._wakePush(p, knd);
    }
    _afterLive(peer, pub, delivered, hash) {
      const channel = peer && peer.dc;
      const open = !channel || channel.readyState === "open";
      const live = !!(delivered && peer && peer.authed && open);
      this._decideWake(pub, live ? peer : null, live, hash, "chat");
      return !!live;
    }
    _expectAck(pub, hash, kind) {
      if (!hash) return;
      if (!this._ackWait) this._ackWait = new Map();
      const key = String(pub).toLowerCase() + "|" + hash;
      const prev = this._ackWait.get(key);
      if (prev) clearTimeout(prev);
      const knd = kind === "call" ? "call" : "chat";
      const t = setTimeout(() => {
        if (!this._ackWait || this._ackWait.get(key) !== t) return;
        this._ackWait.delete(key);
        this.wake(pub, { kind: knd });
      }, this._pushAckMs == null ? 3000 : this._pushAckMs);
      this._ackWait.set(key, t);
    }
    _noteAck(peer, hash) {
      if (!this._ackWait || !hash) return;
      const key = String(peer && peer.pub || "").toLowerCase() + "|" + hash;
      const t = this._ackWait.get(key);
      if (!t) return;
      clearTimeout(t);
      this._ackWait.delete(key);
    }
    /** Offscreen host so an app can kernel.svc(...) without a tab. */
    async ensureApp(path) {
      const segs = toSegs(path);
      const key = segs.join("\n");
      if (this._hosts.has(key)) return key;
      if (!this._hostJob) this._hostJob = new Map();
      const pending = this._hostJob.get(key);
      if (pending) return pending;
      const job = this._bootHost(segs, key);
      this._hostJob.set(key, job);
      try { return await job; }
      finally { if (this._hostJob.get(key) === job) this._hostJob.delete(key); }
    }
    async _bootHost(segs, key) {
      if (!(await this.canRun(segs))) throw new Error("background host requires a runnable hub program");
      if (this._hosts.has(key)) return key;
      let el;
      if (typeof document !== "undefined" && document.createElement) {
        el = document.createElement("div");
        el.style.display = "none";
        (document.body || document.documentElement).appendChild(el);
      } else {
        el = { innerHTML: "", querySelector() { return null; }, isConnected: false };
      }
      this._hosts.set(key, el);
      try {
        await this.run(segs, el, { service: true });
      } catch (e) {
        if (el.remove) el.remove();
        this._hosts.delete(key);
        throw e;
      }
      this.emit("bg", { path: segs, live: true });
      return key;
    }
    retrySignal() {
      const sig = this.p2p && this.p2p.signal;
      if (!sig || !sig.url) return;
      sig.resume();
      sig.ready.then(() => { if (sig.euss && !this.p2p._loggedIn) this.p2p._doLogin(); });
    }

    async _rebuildP2P() {
      const deny = this.p2p && this.p2p.denied ? this.p2p.denied() : [];
      try { this.port && this.port.stop(); } catch {}
      try { this.p2p && this.p2p.close(); } catch {}
      this.p2p = new window.LT.P2P(this.id, signalOpts(this.config));
      this._bindPush(this.p2p);
      this.p2p.onUpgrade = (peer) => { if (this.port && this.port.live) this.port.live.onPeerReady(peer); };
      this.p2p._tagAllowed = (pub) => this.trust.hasSystemTag(pub);
      this.p2p.onFrame = (peer, h, payload) => {
        const pfx = String((h && h.t) || "").split(".")[0];
        if (peer && peer.pub && this.p2p._denyDirect && this.p2p._denyDirect.has(peer.pub)) {
          if (pfx !== "port" && !(pfx === "bond" && this.trust.hasSystemTag(peer.pub, "bond"))) return;
        }
        this.frames.dispatch(peer, h, payload);
      };
      this.p2p.onPeer = (peer) => {
        if (peer && peer.pub && this.p2p._denyDirect && this.p2p._denyDirect.has(peer.pub)) {
          if (this.trust.hasSystemTag(peer.pub, "bond") && window.LT.Bond && window.LT.Bond.onPeer) window.LT.Bond.onPeer(this, peer);
          return;
        }
        try { this.greet && this.greet.onAuthed(peer); } catch {}
        this.emit("peer", peer);
      };
      this._bindSignal(this.p2p);
      if (deny.length) this.p2p.deny(deny);
      // Saving settings must not hang because a signal server is down; login retries on
      // its own clock, so give it a moment and carry on either way.
      await this.p2p.whenReady(REBUILD_LOGIN_WAIT_MS);
      if (this.config.portAutoStart && this.port) this.port.start();
    }

    async _moveSignedPrefix(oldKey, newKey) {
      const mine = [];
      await this.ledger.each(oldKey, (c) => {
        if (c.pub === this.id.pubHex) mine.push(c);
      });
      for (const c of mine) {
        if (c.path !== oldKey && !c.path.startsWith(oldKey + "\n")) continue;
        const dest = c.path === oldKey ? newKey : newKey + "\n" + c.path.slice(oldKey.length + 1);
        await this.ledger.claim(this.id, dest.split("\n"), c.hash, c.meta);
      }
      for (const c of mine) {
        if (c.path !== oldKey && !c.path.startsWith(oldKey + "\n")) continue;
        await this.ledger.claim(this.id, c.path.split("\n"), "");
      }
    }

    async setTraceid(t, opts = {}) {
      const neu = String(t || "").trim();
      const old = this.id.traceid;
      this.id.setTraceid(neu);
      this.id.traceid = old;
      if (neu === old) return neu;
      const mode = opts.mode || "copy";
      const pub = this.id.pubHex;
      if (mode === "copy") {
        await this._moveSignedPrefix(["contact", old, pub].join("\n"), ["contact", neu, pub].join("\n"));
        await this._moveSignedPrefix(["profile", old, pub].join("\n"), ["profile", neu, pub].join("\n"));
        await this._moveSignedPrefix(["activity", old, pub].join("\n"), ["activity", neu, pub].join("\n"));
      }
      this.id.setTraceid(neu);
      this.trust.invalidateTagIndex();
      this.trust.invalidatePolicy();
      if (mode !== "copy") await this._firstBoot();
      this.config = await this.resolveConfig();
      this._rememberTraceid(old);
      this._rememberTraceid(neu);
      try { if (this.p2p && this.p2p._hello) this.p2p._hello(); } catch {}
      this.emit("identity", { tid: neu, mode });
      return neu;
    }

    _tidStoreKey() { return "lt-traceids:" + this.id.pubHex; }
    _rememberTraceid(tid) {
      const t = String(tid || "").trim();
      if (!t) return;
      try {
        const k = this._tidStoreKey();
        const cur = JSON.parse(localStorage.getItem(k) || "[]");
        const next = [t].concat(cur.filter((x) => x !== t)).slice(0, 24);
        localStorage.setItem(k, JSON.stringify(next));
      } catch { /* ignore */ }
    }
    async listTraceids() {
      const pub = this.id.pubHex;
      const reserved = new Set(window.LT.RESERVED_TRACEIDS || []);
      const found = new Set([this.id.traceid]);
      try {
        for (const t of JSON.parse(localStorage.getItem(this._tidStoreKey()) || "[]")) if (t) found.add(t);
      } catch { /* ignore */ }
      for (const tid of await this.ledger.childrenOf(["contact"])) {
        if (reserved.has(tid)) continue;
        const kids = await this.ledger.childrenOf(["contact", tid]);
        if (!kids.includes(pub)) continue;
        const home = ["contact", tid, pub];
        const mine = this.trust.myEffective(await this.ledger.at(home));
        if (mine && mine.hash) found.add(tid);
        else if ((await this.ledger.childrenOf(home)).length) found.add(tid);
      }
      return [...found].sort((a, b) => (a === this.id.traceid ? -1 : b === this.id.traceid ? 1 : a.localeCompare(b)));
    }

    async desk() {
      const cfg = await this.resolveConfig();
      const desk = {};
      for (const k of DESK_PARTS) desk[k] = cfg[k];
      return desk;
    }
    async writeDesk(patch) {
      if (!patch || typeof patch !== "object") throw new Error("writeDesk needs object");
      const cur = await this.desk();
      const next = {};
      for (const k of DESK_PARTS) {
        next[k] = patch[k] !== undefined ? patch[k] : cur[k];
      }
      return this.setConfig(next);
    }

    pickPath(opts) {
      const list = this.svcList().shell || [];
      if (list.includes("pick")) return this.call("shell.pick", opts || {});
      return Promise.reject(new Error("shell not mounted"));
    }
    pickApp(opts) {
      const list = this.svcList().shell || [];
      if (list.includes("pickApp")) return this.call("shell.pickApp", opts || {});
      if (window.LT.Sign && window.LT.Sign.pickApp) return window.LT.Sign.pickApp(this, opts || {});
      return Promise.reject(new Error("shell not mounted"));
    }
    cameraOpen(opts) {
      const list = this.svcList().camera || [];
      if (list.includes("open")) return this.call("camera.open", opts || {});
      return Promise.reject(new Error("camera not mounted"));
    }
    signOpen(opts) {
      const list = this.svcList().sign || [];
      if (list.includes("open")) return this.call("sign.open", opts || {});
      return Promise.reject(new Error("sign not mounted"));
    }
    async openTab(path, opts) {
      const o = Object.assign({}, opts || {});
      const target = toSegs(path);
      o.mode = await this.launchMode(target);
      const list = this.svcList().shell || [];
      if (list.includes("open")) {
        if (o.mode === "open") o.program = await this.resolveOpener(target);
        return this.call("shell.open", [target, o]);
      }
      if (o.mode === "open") return this.open(target, document.createElement("div"));
      return this.run(target, document.createElement("div"), target);
    }

    async incomingTags() {
      const out = [];
      const myPub = this.id.pubHex;
      const to = window.LT.TO_SEG || "to";
      const rows = [];
      await this.ledger.each("contact", (c) => {
        const segs = c.path.split("\n");
        if (segs[0] !== "contact" || segs[3] !== to) return;
        if (segs.length !== 6 || segs[5] !== myPub) return;
        if (!c.hash || c.pub === myPub) return;
        rows.push({ pub: c.pub, ownerTid: segs[1], ownerPub: segs[2], hash: c.hash, ts: c.ts });
      });
      for (const row of rows) {
        const info = await this.blobs.getJSON(row.hash).catch(() => undefined);
        const theirTags = Array.isArray(info && info.tags) ? info.tags.filter((t) => !LT.isThreadTag(t)) : [];
        const mine = await this.trust.tagsOf(row.pub);
        for (const tag of theirTags) {
          out.push({
            tag, pub: row.pub, ts: row.ts,
            // Folder owner is the inviter; the blob's traceid is the subject (often me).
            traceid: row.ownerTid,
            mutual: mine.includes(tag),
          });
        }
      }
      return out.sort((a, b) => b.ts - a.ts);
    }

    // ---- posts: ANY path can hold signed messages (private chat, BBS topic, comments on a file).
    // msgId is time-ordered so a feed enumerates deterministically. Realtime push is best-effort;
    // Port delivers the same claim later when the peer is offline.
    /** Live authed session to pub: presence first, then dial by traceid. Null when unreachable. */
    async reach(pub, tid, ms) {
      const p = String(pub || "").toLowerCase();
      if (!p) return null;
      const live = this.p2p.byPub.get(p);
      if (live && live.authed) return live;
      const peer = await this.p2p.connectToPub(p, ms || 4000).catch(() => null);
      if (peer || !tid) return peer;
      return this.p2p.connectTidPub(String(tid), p, Math.max(ms || 0, 8000)).catch(() => null);
    }
    _relay(pub, tid, frame, bytes) {
      this.reach(pub, tid, 4000).then((p) => {
        if (!p || !p.authed) return;
        const ch = p.dc;
        if (ch && ch.readyState !== "open") return;
        try { p.send(frame, bytes); } catch {}
      }).catch(() => {});
    }
    /** to = pub | { pub, tid }. Returns after the local write. Wake is decided off this turn. */
    async post(path, textStr, to) {
      const text = String(textStr == null ? "" : textStr);
      if (!text) throw new Error("empty message");
      const t = typeof to === "string" ? { pub: to } : (to || null);
      if (this.port && this.port.pace) await this.port.pace.onActiveWrite(toSegs(path), t && t.pub);
      const msgId = String(U.now()).padStart(14, "0") + "-" + U.uid();
      const body = { from: this.id.traceid, text, ts: U.now() };
      const claim = await this.db.writeJSON([...toSegs(path), msgId], body);
      const pub = t && t.pub ? String(t.pub).toLowerCase() : "";
      const peer = pub ? this._session(pub) : null;
      const bytes = U.utf8(U.canon(body));
      const frame = { t: "post.msg", claim };
      let delivered = false;
      if (peer) {
        try { delivered = peer.send(frame, bytes) !== false; } catch { delivered = false; }
      } else if (pub) this._relay(pub, t.tid, frame, bytes);
      if (pub) this._decideWake(pub, peer, delivered, claim.hash, "chat");
      return { msgId, delivered };
    }
    /** Re-send my signed post at path live (idempotent merge on the other side). */
    async pushClaim(path, to) {
      const segs = toSegs(path);
      if (this.port && this.port.pace) await this.port.pace.onActiveWrite(segs, to && (to.pub || to));
      const rec = await this.db.claimOf(segs, this.id.pubHex).catch(() => null);
      if (!rec || !rec.hash) return false;
      // An endorsement names someone else's bytes; their author holds them, so the claim alone is enough.
      const bytes = await this.blobs.get(rec.hash);
      const t = typeof to === "string" ? { pub: to } : (to || {});
      const claim = { path: LineTree.toPath(segs), pub: this.id.pubHex, hash: rec.hash, meta: rec.meta || "", ts: rec.ts, sig: rec.sig };
      if (this.port && this.port.live) this.port.live.announce(claim, 0);
      const pub = t.pub ? String(t.pub).toLowerCase() : "";
      const peer = pub ? this._session(pub) : null;
      const frame = { t: "post.msg", claim };
      let delivered = false;
      if (peer) {
        try { delivered = peer.send(frame, bytes || null) !== false; } catch { delivered = false; }
      } else if (pub) this._relay(pub, t.tid, frame, bytes || null);
      if (pub) this._decideWake(pub, peer, delivered, rec.hash, "chat");
      return delivered;
    }

    /** Thread listing. Chat lives in a home path, so trust.best already answers by author. */
    async feed(path) {
      const base = toSegs(path);
      const out = [];
      for (const id of await this.ledger.childrenOf(base)) {
        const m = await this.db.resolveJSON([...base, id]).catch(() => undefined);
        if (m && typeof m.text === "string") out.push({ id, ...m });
      }
      return out.sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1));
    }

    /** One inbox note per meeting that actually introduced somebody new. */
    async _introNotice(viaPub, pubs) {
      if (!pubs || !pubs.length) return;
      const nsvc = this._svc.get("notify");
      if (!nsvc || typeof nsvc.push !== "function") return;
      const via = await this.trust.peerInfo(viaPub);
      const n = pubs.length;
      const who = via.traceid || (String(viaPub).slice(0, 12) + "…");
      await nsvc.push({
        id: "intro-" + String(viaPub).slice(0, 16) + "-" + U.now() + "-" + (this._introSeq = (this._introSeq || 0) + 1),
        kind: "intro",
        title: n === 1 ? "Someone new arrived" : (n + " people arrived"),
        body: "Introduction via " + who + " · open Contacts to review",
        open: { path: ["hub", "poc", "contact"], cmd: "" },
      });
    }

    // Live post: same circle as Port (tagged). Merge stores truth; notify only for covenant members.
    async _onPostFrame(peer, h, payload) {
      if (h && h.t === "post.ack") { this._noteAck(peer, h.id); return; }
      if (h.t !== "post.msg" || !h.claim) return;
      if (payload && payload.length) {
        const stored = await this.blobs.put(payload);
        if (stored !== h.claim.hash) { await this.blobs.del(stored); return; }
      } else if (!(await this.blobs.get(h.claim.hash))) return;
      if (!(await this.ledger.merge(h.claim))) return;
      try { if (peer && peer.send) peer.send({ t: "post.ack", id: h.claim.hash }); } catch {}
      const msg = await this.blobs.getJSON(h.claim.hash);
      const notify = (await this.trust.tagsOf(h.claim.pub)).length > 0;
      this.emit("post", { claim: h.claim, msg, peer, notify });
    }

    // At "" only USER_ROOTS (hub|contact|profile|activity|store|topic|key).
    async listStandard(path) {
      path = toSegs(path);
      const real = await this.db.list(path);
      const seen = new Set(real.map((e) => e.name));
      const here = LineTree.toPath(path);
      const extra = [];
      const pool = path.length === 0 ? USER_ROOTS : Object.values(PATHS);
      for (const std of pool) {
        if (!Array.isArray(std) || std.length !== path.length + 1) continue;
        if (LineTree.toPath(std.slice(0, path.length)) !== here) continue;
        const name = std[path.length];
        if (seen.has(name)) continue;
        seen.add(name);
        extra.push({ name, verdict: null, hasChildren: false, isDir: true, standard: true });
      }
      return [...real, ...extra].sort((a, b) => a.name.localeCompare(b.name));
    }

    looksLikeHubProgram(path) {
      const s = toSegs(path);
      if (s[0] === "hub") return s.length >= 2;
      // What I installed from elsewhere lives in my own space and runs in the same sandbox, under the same questions.
      const gh = [...this.trust.activityHome(), "gh"];
      return s.length >= gh.length + 2 && gh.every((x, i) => s[i] === x) && !s.some((x) => x.startsWith("."));
    }
    /** Boot/seed meta only — interaction must not gate on kind:app. */
    async isSeedApp(path) {
      const s = toSegs(path);
      if (!this.looksLikeHubProgram(s)) return false;
      const meta = await this.db.meta(s).catch(() => null);
      return !!(meta && meta.kind === "app");
    }
    /** Data extensions under /hub open via openwith; js, html and extensionless hub paths run. */
    _hubDataExts() {
      return window.LT.Node.hubDataExts();
    }
    /** Content is a hub node an opener displays. kind:app on a program is not content. */
    _isContentMeta(meta) {
      return window.LT.Node.isContentMeta(meta);
    }
    /** Nearest ancestor (not self) whose meta marks content, so a deep link is not a program. */
    async _contentAncestor(segs) {
      for (let i = segs.length - 1; i >= 2; i--) {
        const meta = await this.db.meta(segs.slice(0, i)).catch(() => null);
        if (this._isContentMeta(meta)) return meta;
      }
      return null;
    }
    /**
     * Runnable hub program? Path under /hub, not a dir/file/data marker, not a known data ext,
     * not content (meta.opener or kind shelf|work|edition). kind:app is ignored.
     */
    async canRun(path) {
      const s = toSegs(path);
      if (!this.looksLikeHubProgram(s)) return false;
      const meta = await this.db.meta(s).catch(() => null);
      if (meta && (meta.kind === "dir" || meta.kind === "file" || meta.kind === "data")) return false;
      if (this._isContentMeta(meta)) return false;
      const ext = this.leafExt(s);
      if (ext && this._hubDataExts().has(ext)) return false;
      if (!meta && (await this._contentAncestor(s))) return false;
      return true;
    }
    /** Prefer run for hub programs; otherwise open via openwith/opener. */
    async launchMode(path) {
      return (await this.canRun(path)) ? "run" : "open";
    }
    // opener: leaf extension OPEN hint. Priority: meta.opener > openwith[leafExt] > viewer.
    leafExt(path) {
      return window.LT.Node.leafExt(path);
    }
    async resolveOpener(path) {
      const segs = toSegs(path);
      const meta = await this.db.meta(segs).catch(() => undefined);
      if (meta && Array.isArray(meta.opener) && meta.opener.length) return meta.opener;
      const anc = await this._contentAncestor(segs);
      if (anc && Array.isArray(anc.opener) && anc.opener.length) return anc.opener;
      const ext = this.leafExt(segs);
      const map = ((await this.desk()).openwith) || {};
      if (ext && map[ext]) return map[ext];
      return [...PATHS.HUB, "engine", "viewer"];
    }
    async hasStandardOpener(path) {
      const segs = toSegs(path);
      const meta = await this.db.meta(segs).catch(() => undefined);
      if (meta && Array.isArray(meta.opener) && meta.opener.length) return true;
      const anc = await this._contentAncestor(segs);
      if (anc && Array.isArray(anc.opener) && anc.opener.length) return true;
      const ext = this.leafExt(segs);
      if (!ext) return false;
      const map = ((await this.desk()).openwith) || {};
      return !!map[ext];
    }
    async setExtOpener(ext, openerPath) {
      ext = String(ext || "").replace(/^\./, "").toLowerCase();
      if (!ext || /[\\/\n.]/.test(ext)) throw new Error("bad extension");
      const opener = toSegs(openerPath);
      if (!(await this.canRun(opener))) throw new Error("opener must be a runnable hub program");
      const desk = await this.desk();
      const map = Object.assign({}, desk.openwith);
      map[ext] = opener;
      return this.writeDesk({ openwith: map });
    }
    // run: hub programs that canRun. The shell is the session host and runs in this realm;
    // every other program runs sandboxed (LT.Sandbox) and reaches the kernel through LT.Gate.
    // An agent path (/hub/mi/<id>) runs the /hub/mi program under the agent's own identity.
    async run(programPath, container, target, _retry) {
      programPath = window.LT.movedPath(programPath);
      programPath = toSegs(programPath);
      if (!(await this.canRun(programPath))) throw new Error("only runnable /hub programs may run");
      const agent = (window.LT.Mi && window.LT.Mi.isAgent(this, programPath) && window.LT.Mi.idOfPath(programPath)) || "";
      if (agent && this._hosts.get(this._appKey(programPath)) !== container) {
        await this.ensureApp(programPath);
        return this.run(window.LT.HUB_MI.slice(), container, { cmd: agent });
      }
      const codePath = agent ? window.LT.HUB_MI.slice() : programPath;
      // A background service already owns this program. A second tab (autostart
      // open, or svc.start racing startBg) must not mount another copy.
      const hostEl = this._hosts.get(this._appKey(codePath));
      if (hostEl && hostEl !== container) return;
      const vw = await this.db.view(codePath);
      const v = vw && vw.verdict;
      const src = vw && vw.bytes !== undefined ? U.text(vw.bytes) : undefined;
      const tgt = agent
        ? { agent, service: true }
        : (target != null && typeof target === "object" && !Array.isArray(target))
          ? target
          : toSegs(target != null ? target : programPath);
      if (src === undefined) throw new Error(`/${programPath.join("/")} has no valid signed source`);
      this.unmount(container);
      container._ltApp = LineTree.toPath(programPath);
      container._ltAppHash = v && v.hash;
      if (this._appKey(programPath) === this._appKey(this._shellPath())) {
        if (window.LT.Pkg && this.local) window.LT.Pkg.noteRun(this, programPath, v).catch(() => {});
        return new Function("kernel", "container", "LT", "target", src)(this, container, window.LT, tgt);
      }
      if (!window.LT.Sandbox) throw new Error("core/sandbox.js missing — reload sys");
      try {
        const mounted = await window.LT.Sandbox.mount(this, { path: programPath, hash: v && v.hash, src, container, target: tgt });
        if (window.LT.Pkg && this.local) window.LT.Pkg.noteRun(this, programPath, v).catch(() => {});
        return mounted;
      } catch (e) {
        if (!_retry && v && v.hash && window.LT.Pkg && typeof window.LT.Pkg.noteCrash === "function") {
          const rb = await window.LT.Pkg.noteCrash(this, programPath, v.hash, String((e && e.message) || e), true).catch(() => null);
          if (rb && rb.rolledBack) {
            return this.run(programPath, container, target, true);
          }
        }
        throw e;
      }
    }
    /** Tear down any sandboxed program living in container (before clearing or removing it). */
    unmount(container) {
      if (container && window.LT.Sandbox) window.LT.Sandbox.unmount(container);
    }
    // open: DATA path → resolve opener then run().
    async open(dataPath, container) {
      dataPath = toSegs(dataPath);
      const openerPath = await this.resolveOpener(dataPath);
      return this.run(openerPath, container, dataPath);
    }
    async appUpgraded(container) {
      if (!container._ltApp) return false;
      const vw = await this.db.view(container._ltApp.split("\n"));
      const v = vw && vw.verdict;
      return !!(v && v.hash !== container._ltAppHash);
    }
  }

  const toSegs = (p) => (Array.isArray(p) ? p : String(p).split("\n")).filter(Boolean);
  const obj = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : {});
  const pathOf = (a) => (a.length > 1 && a.every((x) => typeof x === "string") ? toSegs(a) : toSegs(obj(a[0]).path || a[0]));
  const clean = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

  window.LT = Object.assign(window.LT, { Kernel });
  const live = window.kernel;
  if (live && Kernel.prototype.reloadSystem) {
    try { live.reloadSystem = Kernel.prototype.reloadSystem; } catch (_) {}
  }
  if (window.LT && LT.registerSource) LT.registerSource("kernel.js", __lt_kernel);
})();
