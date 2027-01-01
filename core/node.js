// core/node.js — what a /hub node is, and what installing one brings. Pure: host and guest frames
// share it, so Hub, Start, Port and every app read the tree by the same law.
//
// The tree is a namespace, never a package. Every segment is a node; a node may hold a body
// (program or content), children, both, or neither (a placeholder folder). The extension never
// decides what a node is — its signed meta does. Being under a parent says where a thing lives and
// who may demand it, not that it comes along: /hub/game/birdly/level/1 is its own unit, and so is a
// mini-map program three maps deep. Installing a node brings exactly its closure:
//   itself · its .icon · whatever this version's signed meta.need lists
// meta.need entries are paths relative to the node; a trailing "**" takes a whole subtree; ".."
// may reach a sibling or an ancestor's data, never out of /hub. Because the list is signed with
// the version, the same consensus that picks the code picks what installing it costs. Anything
// else under the node arrives when it is read, or when someone asks to keep it.
(function __lt_core_node(){
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const NEED_MAX = 64;
  const hubRoot = () => ((window.LT && LT.PATHS && LT.PATHS.HUB) || ["hub"]).slice();
  const sysTop = () => {
    const s = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    return s[s.length - 1];
  };
  const shellPath = () => toSegs((window.LT && LT.DEFAULTS && LT.DEFAULTS.shellPath) || ["hub", "engine", "shell"]);
  const iconSeg = () => ((window.LT && LT.PKG_ICON) || ".icon");

  function leafExt(path) {
    const segs = toSegs(path);
    const name = segs[segs.length - 1] || "";
    if (!name.includes(".")) return "";
    return name.split(".").pop().toLowerCase();
  }
  function hubDataExts() {
    const map = (window.LT && LT.CONFIG_DEFAULTS && LT.CONFIG_DEFAULTS.openwith) || {};
    const s = new Set(Object.keys(map).map((x) => String(x).toLowerCase()));
    for (const x of ["js", "html", "htm"]) s.delete(x);
    return s;
  }
  function isContentMeta(meta) {
    if (!meta || typeof meta !== "object") return false;
    if (Array.isArray(meta.opener) && meta.opener.length) return true;
    return meta.kind === "shelf" || meta.kind === "work" || meta.kind === "edition";
  }

  /** Child names of one layer that can be a node, sorted. Dot-children are a node's own resources. */
  async function hubNames(k, layer) {
    const segs = toSegs(layer);
    const root = hubRoot();
    const top = segs.length === root.length;
    const sk = shellPath().join("\n");
    const names = await k.ledger.childrenOf(segs).catch(() => []);
    return names
      .filter((n) => n && !String(n).startsWith(".") && !(top && n === sysTop()) && [...segs, n].join("\n") !== sk && !(window.LT.movedPath && window.LT.MOVED.some(([from]) => from.join("\n") === [...segs, n].join("\n"))))
      .sort((a, b) => a.localeCompare(b));
  }

  /** app: signed and runnable · content: an opener shows it · dir: children only, or a placeholder. */
  async function nodeOf(k, path) {
    const segs = toSegs(path);
    const id = segs[segs.length - 1] || "";
    const [bestStrict, kids, metaStrict] = await Promise.all([
      k.trust.best(segs).catch(() => null),
      hubNames(k, segs),
      k.db && k.db.meta ? k.db.meta(segs).catch(() => null) : null,
    ]);
    // A single trusted voter's /hub publication must still be discoverable before I sign it too.
    const best = (bestStrict && bestStrict.hash)
      ? bestStrict
      : await k.trust.best(segs, { requireOwnIfSolo: false }).catch(() => null);
    const meta = metaStrict || (best && best.meta
      ? (k.blobs && typeof k.blobs.getJSON === "function"
          ? await k.blobs.getJSON(best.meta).catch(() => null)
          : (k.db && k.db.meta ? await k.db.meta(segs, { requireOwnIfSolo: false }).catch(() => null) : null))
      : null);
    const m = obj(meta);
    const hasBody = !!(best && best.hash);
    const ext = leafExt(segs);
    const openMap = (window.LT && LT.CONFIG_DEFAULTS && LT.CONFIG_DEFAULTS.openwith) || {};
    const openable = !!(ext && hubDataExts().has(ext) && openMap[ext]);
    const explicitDir = m.kind === "dir";
    const explicitData = m.kind === "file" || m.kind === "data";
    const content = hasBody && !explicitDir && (isContentMeta(m) || explicitData || openable);
    const app = hasBody && !explicitDir && !content && !!(k.canRun ? await k.canRun(segs).catch(() => false) : false);
    const dir = !app && !content && (explicitDir || kids.length > 0);
    if (!app && !content && !dir) return null;
    return {
      path: segs, id, app, content, dir, hasContent: app || content, kids,
      hash: (app || content) ? best.hash : "", meta: m,
      kind: content ? String(m.kind || (openable ? "file" : "")) : (dir ? "dir" : String(m.kind || "app")),
      opener: content && Array.isArray(m.opener) ? m.opener : (openable && !isContentMeta(m) ? openMap[ext] : undefined),
      name: String(m.name || id), desc: String(m.description || m.desc || "").slice(0, 240),
      need: needOf(m),
    };
  }

  /** The signed need list, cleaned: strings only, at most NEED_MAX. */
  function needOf(meta) {
    const raw = obj(meta).need;
    return (Array.isArray(raw) ? raw : []).filter((x) => typeof x === "string" && x.trim()).slice(0, NEED_MAX).map((x) => x.trim());
  }

  /** One need entry against its node: {path, tree}, or null if it leaves /hub or names /hub itself. */
  function resolveNeed(base, rel) {
    const root = hubRoot();
    const out = toSegs(base).slice();
    const parts = toSegs(rel);
    let tree = false;
    if (parts[parts.length - 1] === "**") { tree = true; parts.pop(); }
    for (const p of parts) {
      if (p === "**") return null;
      if (p === ".") continue;
      if (p === "..") { out.pop(); continue; }
      out.push(p);
    }
    if (out.length <= root.length || out.slice(0, root.length).join("\n") !== root.join("\n")) return null;
    if (out[root.length] === sysTop()) return null;
    return { path: out, tree };
  }

  /** Ordered start-set entries (files needed before a program can open; defaults to body only). */
  function startOf(meta) {
    const raw = obj(meta).start;
    return (Array.isArray(raw) ? raw : []).filter((x) => typeof x === "string" && x.trim()).slice(0, NEED_MAX).map((x) => x.trim());
  }

  /** What installing this version needs first to become openable: itself + ordered meta.start entries. */
  function startClosureOf(path, meta) {
    const base = toSegs(path);
    const seen = new Map();
    const add = (e) => {
      if (!e) return;
      const key = e.path.join("\n");
      const was = seen.get(key);
      if (!was || (e.tree && !was.tree)) seen.set(key, e);
    };
    add({ path: base, tree: false });
    for (const rel of startOf(meta)) add(resolveNeed(base, rel));
    return [...seen.values()];
  }

  /** What installing this version of the node brings: itself, its icon, and its signed need list. */
  function closureOf(path, meta) {
    const base = toSegs(path);
    const seen = new Map();
    const add = (e) => {
      if (!e) return;
      const key = e.path.join("\n");
      const was = seen.get(key);
      if (!was || (e.tree && !was.tree)) seen.set(key, e);
    };
    add({ path: base, tree: false });
    add({ path: [...base, iconSeg()], tree: false });
    for (const rel of startOf(meta)) add(resolveNeed(base, rel));
    for (const rel of needOf(meta)) add(resolveNeed(base, rel));
    return [...seen.values()];
  }

  /** Does a closure cover this content path? */
  function closureCovers(entries, path) {
    const p = Array.isArray(path) ? path.join("\n") : String(path || "");
    for (const e of entries || []) {
      const key = Array.isArray(e.path) ? e.path.join("\n") : String(e.path || "");
      if (p === key || (e.tree && p.startsWith(key + "\n"))) return true;
    }
    return false;
  }

  window.LT = Object.assign(window.LT || {}, {
    Node: { leafExt, hubDataExts, isContentMeta, hubNames, nodeOf, needOf, startOf, resolveNeed, startClosureOf, closureOf, closureCovers, NEED_MAX },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/node.js", __lt_core_node);
})();
