// core/pathdb.js — the public path API every app uses (Desktop manage/sign cache db).
// resolve(path) -> best data bytes; write(path, bytes) -> claim+store; remove(path) -> empty-hash claim.
(function __lt_core_pathdb(){
  const { U } = window.LT;

  class PathDB {
    constructor(ledger, blobs, trust, identity) {
      this.ledger = ledger; this.blobs = blobs; this.trust = trust; this.id = identity;
      this._watchers = new Set();
      // Both indexes are built from my own home only, so only my own home may dirty them.
      // Firing on any contact write meant a peer sync wiped the cache — and now that the
      // same signal tells peers my terms moved, a foreign claim must not speak for me.
      ledger.onChange = (path, pub, rec) => {
        const segs = String(path || "").split("\n");
        const home = this.trust.home();
        const mine = segs.length > home.length && home.every((s, i) => segs[i] === s);
        if (mine) {
          // What setPeer is writing right now is already in the index; only news from elsewhere empties it.
          if (segs[home.length] === (window.LT.TO_SEG || "to")) { if (!(this.trust._writing && this.trust._writing.has(segs.join("\n")))) this.trust.invalidateTagIndex(); }
          else if (segs.length >= home.length + 1 && segs[home.length] === "tag") { if (!(this.trust._writing && this.trust._writing.has(segs.join("\n")))) this.trust.invalidatePolicy(); }
        }
        for (const w of this._watchers) if (path === w.path || path.startsWith(w.path + "\n") || w.path === "") {
          try { w.cb(path, pub, rec); } catch {}
        }
      };
    }

    // Community best verdict (votes, hash, meta). opts → trust.best (voters, requireOwnIfSolo, …).
    verdict(path, opts) {
      if (path == null || (typeof path !== "string" && !Array.isArray(path))) return Promise.resolve(null);
      return this.trust.best(path, opts || {});
    }

    _latestByPub(claims) {
      const latest = new Map();
      for (const c of claims || []) {
        const cur = latest.get(c.pub);
        if (!cur || c.ts > cur.ts) latest.set(c.pub, c);
      }
      return latest;
    }

    async _filterCosign(key, claims) {
      if (!claims || !claims.length) return claims || [];
      if (window.LT && LT.Cosign && typeof LT.Cosign.filterClaims === "function") {
        return LT.Cosign.filterClaims(this, key, claims).catch(() => claims);
      }
      return claims;
    }

    /** Latest effective claim by one pub at path (undefined if none / revoked / ignored by self-restraint cosign rule). */
    async claimOf(path, pub) {
      const key = toSegs(path);
      const p = String(pub || "");
      if (!p) return null;
      const raw = await this.ledger.at(key);
      const claims = await this._filterCosign(key, raw);
      const latest = this._latestByPub(claims);
      return latest.get(p) || null;
    }

    /**
     * Unified read model for apps — one call, all lenses.
     * best = community tally; own = my latest; stranger = non-voter claims; community = voter claims.
     */
    async inspect(path, opts = {}) {
      const key = toSegs(path);
      const claims = await this._filterCosign(key, await this.ledger.at(key));
      const { voters, scope } = await this.trust.votersFor(key);
      const latest = this._latestByPub(claims);
      const allLatest = [...latest.values()];
      const best = await this.trust.best(key, opts.best || {});
      const own = latest.get(this.id.pubHex) || null;
      const stranger = allLatest.filter((c) => c.hash && c.pub !== this.id.pubHex && !voters.has(c.pub));
      const community = allLatest.filter((c) => c.hash && voters.has(c.pub));
      const signerPubs = await this.trust.selectorPubs(opts.signers || {});
      const signer = allLatest.filter((c) => c.hash && signerPubs.has(String(c.pub || "").toLowerCase()));
      return {
        path: key,
        best,
        own,
        signer,
        stranger,
        community,
        claims: allLatest,
        voters: [...voters],
        signerPubs: [...signerPubs],
        scope,
        n: allLatest.filter((c) => c.hash).length,
      };
    }

    async _pickVerdict(path, opts = {}) {
      const view = opts.view || opts.mode || "best";
      if (view === "own") return this.trust.bestOwn(path);
      // Explicit author lens. Home paths get this for free from trust.best; use { pub }
      // only to read a specific signer somewhere else (audit, conflict inspection).
      if (view === "pub" || opts.pub) {
        const c = await this.claimOf(path, opts.pub);
        return c && c.hash ? { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, mine: c.pub === this.id.pubHex } : null;
      }
      if (view === "signer") {
        const ins = await this.inspect(path, { signers: opts.signers || {} });
        const c = (ins.signer || []).sort((a, b) => b.ts - a.ts)[0];
        return c && c.hash ? { hash: c.hash, meta: c.meta, votes: 1, signer: true, pub: c.pub, ts: c.ts } : null;
      }
      if (view === "stranger") {
        const ins = await this.inspect(path);
        const c = ins.stranger.sort((a, b) => b.ts - a.ts)[0];
        return c && c.hash ? { hash: c.hash, meta: c.meta, votes: 0, stranger: true, pub: c.pub } : null;
      }
      const v = await this.trust.best(path, opts);
      const seen = this.lens ? await this.lens(toSegs(path), v).catch(() => v) : v;
      // A version this identity chose to try (core/pkg.js track) wins over consensus here only.
      return this.track ? this.track(toSegs(path), seen).catch(() => seen) : seen;
    }

    // Data bytes at path for view (default best). undefined if no verdict or blob missing locally.
    // A read that finds a verdict but no body is demand: onMiss (Port) fetches it, nothing else.
    async _body(path, v) {
      const bytes = await this.blobs.get(v.hash);
      if (bytes === undefined && this.onMiss) {
        try { this.onMiss(toSegs(path), v.hash); } catch { /* demand is best effort */ }
      }
      return bytes;
    }
    async resolve(path, opts) {
      if (path == null || (typeof path !== "string" && !Array.isArray(path))) return undefined;
      const v = await this._pickVerdict(path, opts || {});
      if (!v || !v.hash) {
        const segs = toSegs(path);
        if (segs.length >= 4 && segs[0] === "hub" && segs[2] === ".pkg" && window.LT && typeof window.LT.hydrateBundledPkg === "function") {
          return window.LT.hydrateBundledPkg(this, segs);
        }
        return undefined;
      }
      return this._body(path, v);
    }
    async view(path, opts) {
      if (path == null || (typeof path !== "string" && !Array.isArray(path))) return { verdict: null, bytes: undefined };
      const verdict = await this._pickVerdict(path, opts || {});
      if (!verdict || !verdict.hash) return { verdict: null, bytes: undefined };
      return { verdict, bytes: await this._body(path, verdict) };
    }
    async resolveJSON(path, opts) {
      if (path == null || (typeof path !== "string" && !Array.isArray(path))) return undefined;
      const b = await this.resolve(path, opts);
      return b === undefined ? undefined : JSON.parse(U.text(b));
    }
    async resolveText(path, opts) {
      const b = await this.resolve(path, opts);
      return b === undefined ? undefined : U.text(b);
    }

    /** Port's barrier (net/pace.js): claims already waiting for this path are read before I sign over it. */
    _before(path) {
      try { return this.beforeWrite ? this.beforeWrite(toSegs(path)) : null; } catch { return null; }
    }
    // store bytes + sign claim; meta (JSON) hashed & stored separately per spec
    async write(path, bytes, meta = null, opts = null) {
      await this._before(path);
      const u8 = U.toU8(bytes);
      const hash = await this.blobs.put(u8);
      // Declared size lets a fetcher pick an eligible lane before spending a byte, and lets it
      // reject a carrier that answers with something much larger than advertised.
      const full = meta ? Object.assign({}, meta, { size: u8.length }) : null;
      const metaHash = full ? await this.blobs.putJSON(full) : "";
      const ts = opts && opts.claimTs != null ? opts.claimTs : U.now();
      const claim = await this.ledger.claim(this.id, path, hash, metaHash, ts);
      this._carryAfterWrite(path, hash, full, metaHash, u8).catch((e) => console.warn("carry", e.message || e));
      return claim;
    }

    /** Second claim only after a carrier push returns a locator — failure leaves the first claim intact. */
    async _carryAfterWrite(path, hash, meta, metaHash, bytes) {
      const C = window.LT && window.LT.Carry;
      const reg = C && C.registry;
      if (!reg) return;
      const gate = await C.carryGate(this.trust, path, this.id.pubHex);
      if (!gate) return;
      let pushHash = hash;
      let pushBytes = bytes;
      let sealFields = {};
      if (gate === "sealed") {
        const S = window.LT.Seal;
        if (!S) return;
        const sealed = await S.sealBytes(bytes);
        pushBytes = sealed.cipher;
        pushHash = U.hex(await U.sha256(pushBytes));
        const kp = S.keyPath(path, hash);
        await this.write(kp, sealed.keyRaw);
        sealFields = {
          sealed: true,
          contentHash: hash,
          cipherHash: pushHash,
          iv: U.hex(sealed.iv),
        };
      }
      const pushed = await reg.pushAll(pushHash, pushBytes);
      if (!pushed.length) return;
      const cur = meta != null ? Object.assign({}, meta)
        : (metaHash ? await this.blobs.getJSON(metaHash) : null) || {};
      const fresh = pushed.map((e) => {
        const out = { kind: e.kind, ref: e.ref };
        if (e.exp != null) out.exp = e.exp;
        if (e.once) out.once = true;
        return out;
      });
      const carry = (Array.isArray(cur.carry) ? cur.carry : []).concat(fresh).slice(-C.MAX_ENTRIES);
      // size always describes the bytes at the claim's content hash. A sealed push puts the
      // cipher on the carrier instead, so a URL fetcher needs that length to check against.
      const sizes = { size: bytes.length };
      if (gate === "sealed") sizes.cipherSize = pushBytes.length;
      const neuMeta = Object.assign({}, cur, { carry }, sizes, sealFields);
      const newMetaHash = await this.blobs.putJSON(neuMeta);
      await this.ledger.claim(this.id, path, hash, newMetaHash);
    }
    writeJSON(path, obj, meta, opts) { return this.write(path, U.utf8(U.canon(obj)), meta, opts); }
    writeText(path, s, meta, opts) { return this.write(path, U.utf8(s), meta, opts); }

    /** Large payload: stream into blobs (chunked) then sign claim — avoids one giant RAM buffer. */
    async writeStream(path, source, meta = null, opts = null) {
      await this._before(path);
      let reader = null;
      if (source && typeof source.read === "function") reader = source;
      else if (source && typeof source.getReader === "function") reader = source.getReader();
      else if (source && typeof source.stream === "function") reader = source.stream().getReader();
      if (!reader) throw new Error("writeStream needs a File, ReadableStream, or reader");
      const maxBytes = opts && opts.maxBytes != null ? opts.maxBytes : (512 << 20);
      const got = await this.blobs.ingestFromReader(reader, { maxBytes });
      if (!got) throw new Error("stream ingest failed");
      const hash = got.hash;
      const full = meta ? Object.assign({}, meta, { size: got.size | 0 }) : { size: got.size | 0 };
      const metaHash = await this.blobs.putJSON(full);
      const ts = opts && opts.claimTs != null ? opts.claimTs : U.now();
      const claim = await this.ledger.claim(this.id, path, hash, metaHash, ts);
      // Carry may still materialize once for push lanes; download path stays chunked.
      const bytes = await this.blobs.get(hash);
      if (bytes) this._carryAfterWrite(path, hash, full, metaHash, bytes).catch((e) => console.warn("carry", e.message || e));
      return claim;
    }

    // Create a navigable folder node. LineTree has no inode — a folder is a signed `{kind:"dir"}`
    // marker at that path so the segment appears before it has children. Segment names may contain
    // any character except "\n" (the only hierarchy separator) — including '.'.
    async mkdir(path) {
      const segs = toSegs(path);
      const name = segs[segs.length - 1];
      if (!name) throw new Error("cannot mkdir empty path");
      return this.writeJSON(path, { kind: "dir" }, { kind: "dir" });
    }
    // Live = some pub's latest claim at this path (or below) still has a hash.
    // Empty-hash is a delete marker; those nodes must not look like folders.
    async _hasLive(path, memo) {
      const segs = toSegs(path);
      const k = segs.join("\n");
      if (memo && memo.has(k)) return memo.get(k);
      let live = false;
      const claims = await this._filterCosign(segs, await this.ledger.at(segs));
      for (const c of claims) if (c.hash) { live = true; break; }
      if (!live) {
        for (const name of await this.ledger.childrenOf(segs)) {
          if (await this._hasLive([...segs, name], memo)) { live = true; break; }
        }
      }
      if (memo) memo.set(k, live);
      return live;
    }
    async isDir(path) {
      const j = await this.resolveJSON(path).catch(() => undefined);
      if (j && j.kind === "dir") return true;
      if (await this.verdict(path)) return false;
      const segs = toSegs(path);
      const memo = new Map();
      for (const name of await this.ledger.childrenOf(segs)) {
        if (await this._hasLive([...segs, name], memo)) return true;
      }
      return false;
    }

    // Stem for Enter-navigation: strip one trailing ".ext". Dotfiles (".gitignore") and names
    // without '.' stay unchanged. "report.txt" / "report.pdf" both Enter into segment "report".
    // Open still uses the full leaf name + leafExt; only navigation strips. (進入→無副檔名下層)
    static stem(name) {
      const i = String(name).lastIndexOf(".");
      return i > 0 ? name.slice(0, i) : name;
    }

    static _logoLeafExt(seg) {
      const name = String(seg || "");
      const i = name.lastIndexOf(".");
      if (i <= 0 || i === name.length - 1) return "";
      return name.slice(i + 1).toLowerCase();
    }

    static _assertLogoExt(ext, where) {
      const hint = where ? ` (${where})` : "";
      if (ext === "svg") throw new Error(`SVG logos are not allowed${hint}: SVG can carry script`);
      if (!PathDB._LOGO_IMAGE_EXT.has(ext)) {
        throw new Error(`logo must use a raster image extension png, jpg, jpeg, gif, or webp${hint}${ext ? `, got .${ext}` : ""}`);
      }
    }

    static _normLogoPath(raw) {
      if (!Array.isArray(raw) || raw.length === 0) throw new Error("logo path must be a non-empty segment array");
      const segs = [];
      for (const s of raw) {
        if (typeof s !== "string" || !s || s.includes("\n")) {
          throw new Error("logo path segments must be non-empty strings without newline");
        }
        segs.push(s);
      }
      PathDB._assertLogoExt(PathDB._logoLeafExt(segs[segs.length - 1]), "logoPath");
      return segs;
    }

    static _normLogoUrl(raw) {
      const s = String(raw ?? "").trim();
      if (!s) throw new Error("logoUrl must be a non-empty string");
      if (s.length > 2048) throw new Error("logoUrl exceeds maximum length 2048");
      let u;
      try { u = new URL(s); } catch { throw new Error("logoUrl must be a valid URL"); }
      const proto = u.protocol;
      if (proto === "http:") throw new Error("logoUrl must use https:, not http: (plain HTTP is not allowed for external logos)");
      if (proto === "data:") throw new Error("logoUrl must not use data: URLs");
      if (proto === "blob:") throw new Error("logoUrl must not use blob: URLs");
      if (proto === "javascript:") throw new Error("logoUrl must not use javascript: URLs");
      if (proto !== "https:") throw new Error("logoUrl protocol must be exactly https:");
      // A logo is fetched by every reader; embedded credentials would hand them your secret.
      if (u.username || u.password) throw new Error("logoUrl must not embed credentials");
      const ext = PathDB._logoLeafExt(u.pathname.split("/").pop() || "");
      PathDB._assertLogoExt(ext, "logoUrl pathname");
      return u.href;
    }

    /** Normalize logo meta for storage or render. Prefer logoPath over logoUrl when both are set. */
    static normLogo(logo) {
      if (logo == null || logo === false) return {};
      if (typeof logo !== "object") throw new Error("logo must be an object, null, or false");
      const hasPath = logo.logoPath !== undefined || logo.path !== undefined;
      const hasUrl = logo.logoUrl !== undefined || logo.url !== undefined;
      if (hasPath) {
        const raw = logo.logoPath !== undefined ? logo.logoPath : logo.path;
        return { logoPath: PathDB._normLogoPath(raw) };
      }
      if (hasUrl) {
        const raw = logo.logoUrl !== undefined ? logo.logoUrl : logo.url;
        return { logoUrl: PathDB._normLogoUrl(raw) };
      }
      return {};
    }

    // acknowledge an existing hash at a path (co-sign community data).
    // Strip any ABI builtin marker so an explicit endorsement counts as a real vote.
    async endorse(path, hash, metaHash = "") {
      let mh = metaHash || "";
      if (mh && this.blobs && this.blobs.getJSON && this.blobs.putJSON) {
        const m = await this.blobs.getJSON(mh).catch(() => null);
        if (m && typeof m === "object" && !Array.isArray(m) && m.builtin) {
          const copy = Object.assign({}, m);
          delete copy.builtin;
          const put = await this.blobs.putJSON(copy);
          mh = typeof put === "string" ? put : ((put && put.hash) || "");
        }
      }
      return this.ledger.claim(this.id, path, hash, mh);
    }

    // delete / unsign = empty-hash claim (latest claim wins). opts.tree → own claims under path too.
    // UI Del uses tree; Unsign may pass tree false|true. CLI/ops pass freely. Blobs GC via purge().
    async remove(path, opts) {
      const segs = toSegs(path);
      const tree = !!(opts && (opts.tree || opts.descendants || opts.subtree));
      if (!tree) return this.ledger.claim(this.id, segs, "");
      const key = LineTree.toPath(segs);
      const mine = new Set();
      mine.add(key);
      await this.ledger.each(key, (c) => {
        if (c.pub !== this.id.pubHex) return;
        if (c.path !== key && !c.path.startsWith(key + "\n")) return;
        if (!c.hash) return;
        mine.add(c.path);
      });
      let n = 0;
      for (const p of mine) {
        await this.ledger.claim(this.id, p ? p.split("\n") : [], "");
        n++;
      }
      return { n };
    }

    async meta(path, opts) {
      const v = await this.trust.best(path, opts || {});
      return v && v.meta ? this.blobs.getJSON(v.meta) : undefined;
    }

    // per-file opener override (developer-chosen open handler): merges {opener:[...]} into this file's own
    // meta, re-signed at the SAME data hash — does not touch the data itself, just how it's opened.
    async setOpener(path, openerPath) {
      const v = await this.trust.best(path);
      if (!v) throw new Error("path has no data yet — nothing to attach an opener to");
      const cur = (v.meta && (await this.blobs.getJSON(v.meta))) || {};
      const metaHash = await this.blobs.putJSON(Object.assign({}, cur, { opener: toSegs(openerPath) }));
      return this.ledger.claim(this.id, path, v.hash, metaHash);
    }

    // Claim logo: native logoPath (LineTree image path) preferred over logoUrl (https image only).
    // External logoUrl leaks the reader's IP and access time to that host — use logoPath when possible.
    async setLogoMeta(path, logo) {
      const v = await this.trust.best(path);
      if (!v) throw new Error("path has no data yet — nothing to attach a logo to");
      const cur = (v.meta && (await this.blobs.getJSON(v.meta))) || {};
      const patch = PathDB.normLogo(logo == null || logo === false ? null : logo);
      const next = Object.assign({}, cur);
      delete next.logoPath;
      delete next.logoUrl;
      Object.assign(next, patch);
      const metaHash = await this.blobs.putJSON(next);
      return this.ledger.claim(this.id, path, v.hash, metaHash);
    }

    // directory listing: [{name, verdict, hasChildren, isDir, enterName, hasNavChildren}]
    // Enter on a FILE goes to stem (extension stripped); Enter on a DIR uses the full segment.
    // report.txt + report.pdf both navigate to children under "report". (同名不同副檔名→同一下層)
    async list(path) {
      const parent = toSegs(path);
      const names = await this.ledger.childrenOf(path);
      const memo = new Map();
      const out = [];
      for (const name of names) {
        const child = [...parent, name];
        if (!await this._hasLive(child, memo)) continue;
        const verdict = await this.trust.best(child);
        const kidNames = await this.ledger.childrenOf(child);
        let hasChildren = false;
        for (const k of kidNames) {
          if (await this._hasLive([...child, k], memo)) { hasChildren = true; break; }
        }
        let isDir = hasChildren && !verdict;
        if (verdict) {
          try {
            const j = JSON.parse(U.text(await this.blobs.get(verdict.hash)));
            if (j && j.kind === "dir") isDir = true;
          } catch { /* non-JSON payload = file */ }
        }
        const enterName = isDir ? name : PathDB.stem(name);
        const navPath = [...parent, enterName];
        const hasNavChildren = enterName === name ? hasChildren : await this._hasLive(navPath, memo);
        out.push({ name, verdict, hasChildren, isDir, enterName, hasNavChildren });
      }
      return out;
    }

    watch(path, cb) {
      const w = { path: LineTree.toPath(path), cb };
      this._watchers.add(w);
      return () => this._watchers.delete(w);
    }

    // purge: ONE sweep for both orphan blobs and long-revoked claims — the same call backs the
    // periodic background sweep and the "policy changed → 撤簽 → 清理遺孤非法數據" flow, since
    // revoking a claim is what orphans its data in the first place. dryRun reports counts only.
    async purge(opts = {}) {
      const {
        keepMs = 0,
        revokedAgeMs = 7 * 86400000,
        keepPubs = new Set([this.id.pubHex]),
        dryRun = false,
      } = opts;
      const blobs = await this.blobs.gc(await this.ledger.referencedHashes(), keepMs, dryRun);
      const claims = await this.ledger.pruneRevoked(revokedAgeMs, keepPubs, dryRun);
      return { blobs, claims, dryRun };
    }

    // full claim list at a path incl. non-voters — Desktop detail/signer list (stranger vs community)
  }

  PathDB._LOGO_IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

  const toSegs = (p) => (Array.isArray(p) ? p : String(p).split("\n")).filter(Boolean);

  window.LT = Object.assign(window.LT, { PathDB });
  if (window.LT && LT.registerSource) LT.registerSource("core/pathdb.js", __lt_core_pathdb);
})();
