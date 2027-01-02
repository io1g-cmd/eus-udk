// core/boot.js — EUS bootrom opens stores; after seed, every unlock runs signed-tree code (not website files).
// Cold SOURCES/fetch exist only to preload into hub/sys under file:// / CSP / first identity.
(function __lt_core_boot(){
  // Modules re-applied from signed tree on unlock / reloadSystem (community latest in-store).
  const RUNTIME_MODULES = [
    "sys/paths.js", "sys/theme.js", "sys/lang.js",
    "core/local.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/ui.js", "core/cli.js", "core/camera.js", "core/sign.js", "core/qr.js",
    "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js", "core/topic.js", "core/media.js", "core/remote.js", "core/activity.js", "core/pkg.js", "core/github.js", "core/github-panel.js", "core/lock-panel.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/outer-net.js", "core/wallet.js", "core/matter.js", "core/lock.js", "core/round.js", "core/layer.js", "core/relation.js", "core/relate.js", "core/social.js", "core/action.js", "core/sense.js", "core/about.js", "core/like.js", "core/devices.js", "core/mine.js", "core/mapkit.js", "core/place.js", "core/able.js",
    "net/native.js", "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
  ];

  const SEED_SYS_FILES = [
    "linetree.js", "vendor/leaflet.js", "sys/paths.js", "sys/theme.js", "sys/lang.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/boot.js", "core/vault.js", "core/restore.js",
    "core/wire.js", "core/ui.js", "core/cli.js", "core/camera.js", "core/sign.js", "core/qr.js",
    "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js", "core/topic.js", "core/media.js", "core/remote.js", "core/activity.js", "core/pkg.js", "core/github.js", "core/github-panel.js", "core/lock-panel.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/outer-net.js", "core/wallet.js", "core/matter.js", "core/lock.js", "core/round.js", "core/layer.js", "core/relation.js", "core/relate.js", "core/social.js", "core/action.js", "core/sense.js", "core/about.js", "core/like.js", "core/devices.js", "core/mine.js", "core/mapkit.js", "core/place.js", "core/able.js",
    "net/native.js", "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
  ];
  // Apps land on Start; modules are child program nodes (e.g. ConSense's Home/Setting) that are
  // seeded into the tree and versioned apart but never placed on Start on their own.
  const SEED_APPS = ((window.LT && LT.BASE_APP_NAMES) || []).concat((window.LT && LT.SEED_SERVICE_APPS) || []).concat((window.LT && LT.SEED_MODULES) || []);

  async function openCore(identity) {
    const suffix = identity.pubHex.slice(0, 16);
    // The signed `port` part owns this clock, but config lives in the tree we have not
    // opened yet. Start on the shipped default; kernel re-applies the real one on unlock.
    const rateLimit = ((window.LT.CONFIG_DEFAULTS || {}).port || {}).claimRateLimit;
    const ledger = await window.LT.Ledger.open("lt-claims-" + suffix, { rateLimit });
    const blobs = await window.LT.BlobStore.open("lt-blobs-" + suffix);
    const local = await window.LT.Local.open(window.LT.Local.dbName(identity.pubHex));
    const trust = new window.LT.Trust(ledger, blobs, identity);
    const db = new window.LT.PathDB(ledger, blobs, trust, identity);
    return { ledger, blobs, local, trust, db };
  }

  function canFetch() {
    return typeof location !== "undefined" && (location.protocol === "http:" || location.protocol === "https:");
  }

  // SOURCES from <script> tags = exact runnable cold text (file:// stand-in for fetch).
  const _once = new Map(); // while starting, one file is read once however many ask
  async function fetchLocal(rel) {
    const packed = window.LT.SOURCES && window.LT.SOURCES[rel];
    if (typeof packed === "string") return packed;
    if (!_once.has(rel)) { _once.set(rel, readLocal(rel)); const t = setTimeout(() => _once.delete(rel), 15000); if (t && t.unref) t.unref(); }
    return _once.get(rel);
  }
  async function readLocal(rel) {
    const hostFiles = window.__EUS_HOST_FILES;
    if (hostFiles && typeof hostFiles[rel] === "string") return hostFiles[rel];
    if (typeof window.__EUS_HOST_READ === "function") {
      try {
        const bytes = window.__EUS_HOST_READ(rel);
        if (bytes) return new TextDecoder().decode(bytes);
      } catch { /* fall through */ }
    }
    if (canFetch()) {
      try {
        const r = await fetch(rel);
        if (r.ok) return await r.text();
      } catch { /* fall through */ }
    }
    return null;
  }

  async function fetchLocalBytes(rel) {
    const packed = window.LT.SOURCES && window.LT.SOURCES[rel];
    if (typeof packed === "string") return window.LT.U.utf8(packed);
    const hostFiles = window.__EUS_HOST_FILES;
    if (hostFiles && typeof hostFiles[rel] === "string") return window.LT.U.utf8(hostFiles[rel]);
    if (typeof window.__EUS_HOST_READ === "function") {
      try {
        const bytes = window.__EUS_HOST_READ(rel);
        if (bytes) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      } catch { /* fall through */ }
    }
    if (canFetch()) {
      try {
        const r = await fetch(rel);
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
      } catch { /* fall through */ }
    }
    return null;
  }

  // Lazy bundled-app payload hydration: never read at boot; fetched & signed on first read of hub/<app>/.pkg/**.
  const _hydratingPkg = new Map();
  const _hydratingMiss = new Set();
  async function hydrateBundledPkg(db, segs) {
    if (!Array.isArray(segs) || segs.length < 4 || segs[0] !== "hub" || segs[2] !== ".pkg") return undefined;
    // Disk folder uses "pkg/" (no leading dot) so static HTTP servers (launch.mjs, GitHub Pages) serve it cleanly.
    const rel = [segs[0], segs[1], "pkg", ...segs.slice(3)].join("/");
    if (_hydratingMiss.has(rel)) return undefined;
    let p = _hydratingPkg.get(rel);
    if (!p) {
      p = (async () => {
        const bytes = await fetchLocalBytes(rel);
        if (!bytes) { _hydratingMiss.add(rel); return undefined; }
        const ext = rel.split(".").pop().toLowerCase();
        const mime = ext === "json" ? "application/json" : ext === "js" ? "text/javascript" : "application/octet-stream";
        const pageAbi = Number(window.LT.BOOT_ABI) || 0;
        await db.write(segs, bytes, { kind: "data", mime, builtin: pageAbi }, { claimTs: window.LT.U.seedClaimTs() }).catch(() => {});
        return bytes;
      })().finally(() => _hydratingPkg.delete(rel));
      _hydratingPkg.set(rel, p);
    }
    return p;
  }

  /** Payload this device already took from an older image is renewed with the system, so engine and data never come from two. */
  async function renewBundledPkg(db, abi, seedOpts) {
    const walk = async (segs, depth) => {
      for (const c of await db.ledger.childrenOf(segs).catch(() => [])) {
        const p = [...segs, c], meta = await db.meta(p).catch(() => null), was = Number(meta && meta.builtin) || 0;
        if (was && was < abi) {
          const bytes = await fetchLocalBytes([p[0], p[1], "pkg", ...p.slice(3)].join("/"));
          if (bytes) await db.write(p, bytes, Object.assign({}, meta, { builtin: abi }), seedOpts);
        }
        if (depth < 4) await walk(p, depth + 1);
      }
    };
    for (const a of SEED_APPS) if (!String(a).includes("/")) await walk(["hub", String(a), ".pkg"], 0);
  }

  const globalEval = (0, eval);

  /** Write cold preload into signed tree only when empty or BOOT_ABI behind this page. */
  async function seedSysIfNeeded(db) {
    const PATHS = window.LT.PATHS;
    const U = window.LT.U;
    const abiPath = [...PATHS.SYS_CODE, "boot.abi"];
    const treeAbi = Number(await db.resolveText(abiPath).catch(() => "0")) || 0;
    const pageAbi = Number(window.LT.BOOT_ABI) || 0;
    const hasKernel = await db.resolve([...PATHS.SYS_CODE, "kernel.js"]) !== undefined;
    const seedTs = U.seedClaimTs();
    const seedOpts = { claimTs: seedTs };
    const catalog = () => (window.LT.seedBundledCatalog
      ? window.LT.seedBundledCatalog(db, Object.assign({ boot: true }, seedOpts)).catch(() => null)
      : null);
    if (hasKernel && treeAbi && treeAbi < pageAbi) window.LT._seededFrom = treeAbi;
    if (hasKernel && treeAbi >= pageAbi) return { seeded: false, treeAbi, pageAbi, catalog: await catalog() };
    for (const f of SEED_SYS_FILES) {
      const src = await fetchLocal(f);
      if (src !== null) await db.write([...PATHS.SYS_CODE, ...f.split("/")], U.utf8(src), { kind: "sys-code", builtin: pageAbi }, seedOpts);
    }
    for (const a of SEED_APPS) {
      const src = await fetchLocal(`hub/${a}.js`);
      const segs = String(a).split("/").filter(Boolean);
      const leaf = segs[segs.length - 1] || a;
      if (src !== null) {
        const meta = window.LT.appSeedMeta(a);
        // Mark the ABI-bundled version so version stats can exclude it from popularity: a
        // builtin version is what the shipped image carried, not something the circle chose.
        await db.write([...PATHS.HUB, ...segs], U.utf8(src), Object.assign({}, meta, { builtin: pageAbi }), seedOpts);
      }
      const icon = window.LT.appSeedIcon ? window.LT.appSeedIcon(leaf) : null;
      if (icon) await db.write([...PATHS.HUB, ...segs, window.LT.PKG_ICON || ".icon"], U.utf8(icon), { kind: "icon", mime: "image/svg+xml" }, seedOpts);
    }
    // A folder is a node too: its signed name is what Hub and Start both show.
    for (const [seg, shelf] of Object.entries(window.LT.SHELF_BY_SEG || {})) {
      await db.writeJSON([...PATHS.HUB, seg], { name: shelf[0] }, { kind: "dir", name: shelf[0], builtin: pageAbi }, seedOpts);
    }
    for (const pkg of (window.LT.MI_PACKAGES || [])) {
      const body = Object.assign({}, pkg);
      delete body.id;
      await db.writeJSON(window.LT.miPackagePath(pkg.id), body, { name: pkg.name }, seedOpts);
    }
    if (window.LT.Rule && LT.Rule.SHIPPED_RULE && LT.Rule.SHIPPED_PATH) {
      await db.writeJSON(LT.Rule.SHIPPED_PATH, LT.Rule.SHIPPED_RULE, { kind: "rule", name: LT.Rule.SHIPPED_RULE.name, builtin: pageAbi }, seedOpts);
    }
    if (window.LT.Parts && LT.Parts.BUILT_IN_CONTRACTS && LT.Parts.contractPath) {
      for (const c of Object.values(LT.Parts.BUILT_IN_CONTRACTS)) {
        await db.writeJSON(LT.Parts.contractPath(c.role, c.major), c, { kind: "contract", name: c.role + "@" + c.major, builtin: pageAbi }, seedOpts);
      }
    }
    if (treeAbi) await renewBundledPkg(db, pageAbi, seedOpts);
    const cat = await catalog();
    await db.writeText(abiPath, String(pageAbi), { kind: "sys-abi" }, seedOpts);
    return { seeded: true, treeAbi, pageAbi, catalog: cat };
  }

  // Always prefer signed-tree. Cold/fetch only if that path has no signed claim yet.
  async function loadDynamic(db, relPaths, opts = {}) {
    const force = !!opts.force;
    const report = [];
    const list = relPaths || RUNTIME_MODULES;
    for (const rel of list) {
      const segs = [...(window.LT.PATHS.SYS_CODE || ["hub", "sys"]), ...rel.split("/")];
      let src = null, from = null;
      try { src = await db.resolveText(segs); if (src) from = "signed-tree"; } catch (e) {
        report.push({ rel, from: "ERROR", error: String(e.message || e) });
        continue;
      }
      if (!src) {
        src = await fetchLocal(rel);
        from = src ? (canFetch() ? "fetch" : "cold-register") : null;
      }
      if (!src) {
        report.push({ rel, from: "ERROR", error: "missing source" });
        continue;
      }
      if (from === "cold-register" && !force && window.LT._coldRan && window.LT._coldRan.has(rel)) {
        report.push({ rel, from: "cold-memory" });
        continue;
      }
      try {
        globalEval(src);
        report.push({ rel, from });
      } catch (e) {
        report.push({ rel, from: "ERROR", error: String(e.message || e) });
      }
    }
    return report;
  }

  /** Re-apply signed RUNTIME_MODULES (community / last self-sign in tree). */
  async function reloadBase(db, relPaths) {
    return loadDynamic(db, relPaths || RUNTIME_MODULES, { force: true });
  }

  /** After signed modules re-eval, rebuild Trust/PathDB so unlock uses tree constructors. */
  function refreshCore(core, identity) {
    core.trust = new window.LT.Trust(core.ledger, core.blobs, identity);
    core.db = new window.LT.PathDB(core.ledger, core.blobs, core.trust, identity);
    return core;
  }

  async function bootIdentityFile(json, password) {
    const id = await window.LT.Identity.openPack(json, password);
    if (!window.LT.Kernel) {
      window.LT.Identity.wipe(id);
      throw new Error("kernel missing");
    }
    return window.LT.Kernel.boot(id);
  }
  async function bootIdentityEnv(env) {
    const e = env || (typeof process !== "undefined" ? process.env : null);
    if (!e || !e.EUS_IDENTITY) return null;
    const fs = await import("node:fs");
    const text = fs.readFileSync(e.EUS_IDENTITY, "utf8");
    const pass = e.EUS_IDENTITY_PASS;
    return bootIdentityFile(text, pass ? pass : undefined);
  }

  window.LT = Object.assign(window.LT, {
    openCore, loadDynamic, fetchLocal, fetchLocalBytes, hydrateBundledPkg, reloadBase, seedSysIfNeeded, refreshCore,
    canFetch, RUNTIME_MODULES, SEED_SYS_FILES, SEED_APPS,
    bootIdentityFile, bootIdentityEnv,
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/boot.js", __lt_core_boot);
})();
