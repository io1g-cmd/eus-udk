// core/sign.js — package catalog on /hub: Sign (accept pin) · Install (accept + shelf).
(function __lt_core_sign(){
  const STYLE_ID = "lt-sign-style";
  // Sign: Accepted / Trust circle / Strangers.
  // Install: Installed / All — only these two sort pages.
  const MODES_SIGN = ["accepted", "circle", "strangers"];
  const MODES_INSTALL = ["placed", "all"];
  const MODE_LABEL = {
    accepted: "Accepted",
    circle: "Trust circle",
    strangers: "Strangers",
    placed: "Installed",
    all: "All",
  };
  const MODE_HINT = {
    accepted: "Pinned in Start — Unaccept removes the pin.",
    circle: "Authors in your roster — not yet accepted.",
    strangers: "Everyone else on this catalog — not yet accepted.",
    placed: "Already installed (pin + shelf collect).",
    all: "Everything under this catalog — Install or Uninstall.",
  };
  const ACTION_HINT = {
    install: "Install pins the /hub program path to Start — data under its Enter-stem folder is separate paths.",
    sign: "Accept / Unaccept only (path stays on /hub).",
  };

  function esc(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  }
  function shortPub(pub) {
    const p = String(pub || "");
    return p.length > 12 ? p.slice(0, 6) + "…" + p.slice(-4) : p;
  }
  function toSegs(p) {
    if (Array.isArray(p)) return p.filter(Boolean).map(String);
    if (p == null || p === "") return [];
    return String(p).split("\n").filter(Boolean);
  }
  function underRoot(path, root) {
    if (!Array.isArray(path) || path.length < root.length) return false;
    for (let i = 0; i < root.length; i++) if (path[i] !== root[i]) return false;
    return true;
  }
  function buildSkip(root, extra) {
    const skip = new Set(["shell"]);
    for (const n of (extra || [])) if (n) skip.add(String(n));
    if (root.length) skip.add(root[root.length - 1]);
    return skip;
  }
  function normExt(x) {
    return String(x || "").replace(/^\./, "").trim().toLowerCase();
  }
  function leafExt(path) {
    const name = Array.isArray(path) ? (path[path.length - 1] || "") : String(path || "");
    if (!name.includes(".")) return "";
    return name.split(".").pop().toLowerCase();
  }
  function listOpt(v) {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    if (v == null || v === "" || v === "any") return null;
    return [String(v)];
  }
  function matchEntry(path, meta, cfg) {
    if (meta && meta.kind === "dir") return false;
    if (cfg.kinds) {
      const k = (meta && meta.kind) || "";
      if (!cfg.kinds.includes(k)) return false;
    }
    if (cfg.exts) {
      const ext = leafExt(path);
      if (!cfg.exts.includes(ext)) return false;
    }
    return true;
  }
  function modesForAction(action, requested) {
    const allowed = action === "install" ? MODES_INSTALL : MODES_SIGN;
    if (!Array.isArray(requested) || !requested.length) return allowed.slice();
    const hit = allowed.filter((m) => requested.includes(m));
    return hit.length ? hit : allowed.slice();
  }
  function normOpts(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const root = toSegs(o.root);
    const action = o.action === "sign" ? "sign" : "install";
    const modes = modesForAction(action, o.modes);
    const kinds = listOpt(o.kinds != null ? o.kinds : o.kind);
    const extsRaw = listOpt(o.exts != null ? o.exts : o.ext);
    return {
      root: root.length ? root : ["hub"],
      action,
      modes,
      title: String(o.title || (action === "sign" ? "Sign" : "Install")),
      skip: buildSkip(root.length ? root : ["hub"], o.skip),
      kinds,
      exts: extsRaw ? extsRaw.map(normExt).filter(Boolean) : null,
      page: Number.isFinite(o.page) && o.page > 0 ? (o.page | 0) : 48,
      resolve: typeof o.resolve === "function" ? o.resolve : (typeof o.done === "function" ? o.done : null),
      once: !!o.once,
      overlay: !!o.overlay,
      onDone: typeof o.onDone === "function" ? o.onDone : null,
      onCancel: typeof o.onCancel === "function" ? o.onCancel : null,
    };
  }

  function ensureStyle() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = `
      .lt-sign{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
      .lt-sign-overlay{position:fixed;inset:0;z-index:100025;height:auto;min-height:0}
      .lt-sign-hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
      .lt-sign-hd b{flex:1;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-sign-hd button{flex:none;border:1px solid var(--lt-border);background:var(--lt-surface-2);color:var(--lt-text);border-radius:8px;padding:7px 12px;cursor:pointer;font:inherit;font-weight:600;min-height:36px}
      .lt-sign-modes{flex:none;display:flex;gap:0;border-bottom:1px solid var(--lt-border)}
      .lt-sign-modes button{border:0;border-radius:0;padding:8px 14px;background:transparent;font-weight:600;cursor:pointer;color:inherit;font:inherit}
      .lt-sign-modes button.on{color:var(--lt-accent);box-shadow:inset 0 -2px 0 var(--lt-accent)}
      .lt-sign-bd{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column}
      .lt-sign-bar{flex:none;display:flex;gap:8px;align-items:center;margin-bottom:10px}
      .lt-sign-bar input{flex:1;min-width:120px;box-sizing:border-box;border:1px solid var(--lt-border);border-radius:8px;padding:7px 10px;background:var(--lt-surface-2);color:inherit;font:inherit}
      .lt-sign-hint{flex:none;color:var(--lt-muted);font-size:12px;margin-bottom:8px}
      .lt-sign-rows{flex:1;min-height:0;overflow:auto}
      .lt-sign-row{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--lt-border);border-radius:8px;margin:6px 0;background:var(--lt-surface)}
      .lt-sign-row .body{flex:1;min-width:0}
      .lt-sign-row .body b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-sign-row .meta{color:var(--lt-muted);font-size:11px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-sign-badge{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;font:600 10px var(--lt-mono);vertical-align:middle;border:1px solid var(--lt-border);color:var(--lt-muted)}
      .lt-sign-badge.data{border-color:#3cb37155;color:#3cb371}
      .lt-sign-acts{display:flex;gap:6px;flex:none;flex-wrap:wrap;justify-content:flex-end}
      .lt-sign-btn{background:var(--lt-accent);color:#fff;border:0;border-radius:8px;padding:6px 12px;font-weight:600;cursor:pointer;font:inherit}
      .lt-sign-btn.ghost{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border)}
      .lt-sign-btn:disabled{opacity:.45;cursor:default}
      .lt-sign-empty,.lt-sign-cap{color:var(--lt-muted);font-size:12px;padding:12px 4px}
      .lt-sign-shelf{position:fixed;inset:0;z-index:100045;display:flex;flex-direction:column;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
      .lt-sign-shelf .lt-sign-hd button.primary{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent)}
      .lt-sign-shelf .lt-sign-hd button.primary:disabled{opacity:.45;cursor:default}
      .lt-sign-shelf-crumb{flex:none;display:flex;gap:6px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--lt-border);flex-wrap:wrap}
      .lt-sign-shelf-crumb input{flex:1;min-width:120px;box-sizing:border-box;border:1px solid var(--lt-border);border-radius:8px;padding:7px 10px;background:var(--lt-surface-2);color:inherit;font:12px var(--lt-mono)}
      .lt-sign-shelf-tools{flex:none;display:flex;gap:6px;padding:0 12px 8px;align-items:center;border-bottom:1px solid var(--lt-border)}
      .lt-sign-shelf-tools input{flex:1;min-width:0;border:1px solid var(--lt-border);border-radius:8px;padding:7px 10px;background:var(--lt-surface-2);color:inherit;font:inherit}
      .lt-sign-shelf-list{flex:1;min-height:0;overflow:auto;padding:8px 12px}
      .lt-sign-shelf-row{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--lt-border);border-radius:8px;margin:4px 0;background:var(--lt-surface);cursor:pointer}
      .lt-sign-shelf-row:hover{border-color:var(--lt-accent)}
      .lt-pick{position:fixed;inset:0;z-index:100045;display:flex;flex-direction:column;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
      .lt-pick .lt-sign-hd button.primary{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent)}
      .lt-pick .lt-sign-hd button.primary:disabled{opacity:.45;cursor:default}
      .lt-pick-crumb{flex:none;display:flex;align-items:center;gap:2px;padding:8px 10px 4px;overflow-x:auto;scrollbar-width:none;white-space:nowrap}
      .lt-pick-crumb button{border:0;background:transparent;color:var(--lt-accent);font:inherit;font-weight:650;padding:4px 6px;border-radius:6px;cursor:pointer}
      .lt-pick-crumb button:last-child{color:var(--lt-text);cursor:default}
      .lt-pick-crumb i{color:var(--lt-muted);font-style:normal}
      .lt-pick .lt-sign-shelf-tools{padding-top:4px}
      .lt-pick-bd{flex:1;min-height:0;overflow:auto;padding:4px 12px 20px}
      .lt-pick-sec{margin:12px 2px 6px;font-size:12px;font-weight:700;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.05em}
      .lt-pick-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
      .lt-pick-tile{position:relative;display:flex;align-items:center;gap:10px;min-width:0;padding:10px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);color:inherit;font:inherit;text-align:left;cursor:pointer}
      .lt-pick-tile:hover{border-color:var(--lt-accent)}
      .lt-pick-tile.on{border-color:var(--lt-accent);box-shadow:0 0 0 2px var(--lt-accent)}
      .lt-pick-tile .nm{flex:1;min-width:0}
      .lt-pick-tile b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650}
      .lt-pick-tile small{display:block;color:var(--lt-muted);font-size:11px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-pick-ico{flex:none;width:40px;height:40px;border-radius:10px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:16px;overflow:hidden}
      .lt-pick-ico img{width:100%;height:100%;object-fit:cover}
      .lt-pick-mosaic{flex:none;width:40px;height:40px;border-radius:10px;display:grid;grid-template-columns:1fr 1fr;gap:2px;padding:3px;box-sizing:border-box;background:var(--lt-surface-2)}
      .lt-pick-mosaic span{border-radius:4px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:8px;font-weight:800}
      .lt-pick-in{flex:none;border:0;border-radius:8px;padding:4px 8px;background:var(--lt-surface-2);color:var(--lt-accent);font:inherit;font-weight:700;cursor:pointer}
      .lt-pick-more{display:block;margin:12px auto 0;border:1px solid var(--lt-border);border-radius:8px;padding:7px 14px;background:var(--lt-surface);color:inherit;font:inherit;cursor:pointer}
    `;
    document.head.appendChild(s);
  }

  async function shelfIndex(kernel) {
    const kids = new Map(); // prefixKey → Set(childName)
    const ensure = (key) => {
      if (!kids.has(key)) kids.set(key, new Set());
      return kids.get(key);
    };
    ensure("");
    const base = (window.LT && LT.BASE_APP_SHELF) ? LT.BASE_APP_SHELF.slice() : ["Engine & SYS tool"];
    if (base.length) ensure("").add(base[0]);
    for (let i = 1; i < base.length; i++) ensure(base.slice(0, i).join("\n")).add(base[i]);
    const menu = await kernel.listMenu().catch(() => []);
    for (const e of menu) {
      const s = Array.isArray(e.shelf) ? e.shelf : [];
      if (!s.length) continue;
      ensure("").add(s[0]);
      for (let i = 1; i < s.length; i++) ensure(s.slice(0, i).join("\n")).add(s[i]);
    }
    const folders = (kernel.listMenuFolders
      ? await kernel.listMenuFolders().catch(() => [])
      : []) || [];
    for (const s of folders) {
      if (!Array.isArray(s) || !s.length) continue;
      ensure("").add(s[0]);
      for (let i = 1; i < s.length; i++) ensure(s.slice(0, i).join("\n")).add(s[i]);
    }
    return kids;
  }

  /** Pick a Start-menu shelf (profile-local). false=Skip, null=Cancel, string[]=shelf. */
  function pickShelf(kernel, opts) {
    const o = opts || {};
    ensureStyle();
    return new Promise(async (resolve) => {
      let cwd = Array.isArray(o.start) ? o.start.slice() : ((window.LT && LT.BASE_APP_SHELF) ? LT.BASE_APP_SHELF.slice() : []);
      let filter = "";
      let index = await shelfIndex(kernel);
      const host = document.createElement("div");
      host.className = "lt-sign-shelf";
      document.body.appendChild(host);

      function done(v) {
        try { host.remove(); } catch {}
        resolve(v);
      }

      function paint() {
        const key = cwd.join("\n");
        const names = [...(index.get(key) || [])].sort((a, b) => a.localeCompare(b));
        const q = filter.trim().toLowerCase();
        const shown = q ? names.filter((n) => n.toLowerCase().includes(q)) : names;
        host.innerHTML = `
          <div class="lt-sign-hd">
            <button type="button" data-a="cancel">Cancel</button>
            <b>Move to folder</b>
            <button type="button" data-a="skip">Skip</button>
            <button type="button" class="primary" data-a="ok">Select</button>
          </div>
          <div class="lt-sign-shelf-crumb">
            <button type="button" class="lt-sign-btn ghost" data-a="back" style="margin-top:0"${cwd.length ? "" : " disabled"}>◀</button>
            <input data-el="addr" readonly value="${esc(cwd.length ? "/" + cwd.join("/") : "Start menu")}">
          </div>
          <div class="lt-sign-shelf-tools">
            <input data-el="q" placeholder="Search…" value="${esc(filter)}" spellcheck="false">
            <button type="button" class="lt-sign-btn ghost" data-a="mkdir" style="margin-top:0">＋ Folder</button>
          </div>
          <div class="lt-sign-shelf-list" data-el="list">${shown.length
            ? shown.map((n) => `<div class="lt-sign-shelf-row" data-name="${esc(n)}"><span>›</span><b>${esc(n)}</b></div>`).join("")
            : `<div class="lt-sign-empty">${q ? "No match" : "No folders here. Choose Select, or add one with ＋ Folder"}</div>`}</div>`;
        host.querySelector("[data-a=cancel]").onclick = () => done(null);
        host.querySelector("[data-a=skip]").onclick = () => done(false);
        host.querySelector("[data-a=ok]").onclick = () => {
          done(cwd.slice());
        };
        host.querySelector("[data-a=back]").onclick = () => {
          if (!cwd.length) return;
          cwd = cwd.slice(0, -1);
          paint();
        };
        host.querySelector("[data-el=q]").oninput = (ev) => {
          filter = String(ev.target.value || "");
          paint();
        };
        host.querySelector("[data-a=mkdir]").onclick = async () => {
          const ui = window.LT && LT.ui;
          const n = ui && ui.prompt ? await ui.prompt("Folder name") : null;
          if (n == null) return;
          const name = String(n).trim();
          if (!name) {
            if (ui && ui.alert) await ui.alert("Give the folder a name");
            return;
          }
          if (name.includes("/") || name.includes("\n")) {
            if (ui && ui.alert) await ui.alert("A folder name cannot contain /");
            return;
          }
          const next = [...cwd, name];
          if (kernel.ensureMenuFolder) {
            try { await kernel.ensureMenuFolder(next); }
            catch (e) { if (ui && ui.alert) await ui.alert(String(e.message || e)); return; }
            index = await shelfIndex(kernel);
          } else {
            const set = index.get(cwd.join("\n")) || new Set();
            set.add(name);
            index.set(cwd.join("\n"), set);
            index.set(next.join("\n"), index.get(next.join("\n")) || new Set());
          }
          cwd = next;
          filter = "";
          paint();
        };
        for (const row of host.querySelectorAll(".lt-sign-shelf-row")) {
          row.onclick = () => {
            cwd = [...cwd, row.dataset.name];
            filter = "";
            paint();
          };
        }
      }
      paint();
    });
  }

  // ---- /hub layers (core/node.js owns what a node is; host and guest share it) ------------
  const hubRoot = () => ((window.LT && LT.PATHS && LT.PATHS.HUB) || ["hub"]).slice();
  /** Child names of one layer that may hold a program, content file, or deeper layer, sorted. */
  function hubNames(kernel, layer) {
    return window.LT.Node.hubNames(kernel, layer);
  }
  /** app: signed and runnable · content: opener/kind/data-ext · dir: folder or empty placeholder. */
  function hubEntry(kernel, path) {
    return window.LT.Node.nodeOf(kernel, path);
  }
  const hueOf = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };

  /**
   * The one public app picker. Starts at the /hub root and walks it layer by layer; only runnable
   * apps can be chosen. opts: {title, start, other (offer any EUS path via shell.pick)}. → path | null
   */
  function pickApp(kernel, opts) {
    const o = opts || {};
    ensureStyle();
    const ROOT = hubRoot();
    const PAGE = 60;
    const start = toSegs(o.start);
    return new Promise((resolve) => {
      let cwd = start.length > ROOT.length && underRoot(start, ROOT) ? start : ROOT.slice();
      let q = "", sel = null, names = [], shown = PAGE, gen = 0, installed = new Set();
      const entries = new Map(); // path key → entry | null
      const label = new Map();
      const icons = new Map();
      const host = document.createElement("div");
      host.className = "lt-pick";
      host.setAttribute("data-sh-hold", "1");
      host.innerHTML = `
        <div class="lt-sign-hd"><button type="button" data-a="cancel">Cancel</button><b>${esc(o.title || "Choose an app")}</b><button type="button" class="primary" data-a="ok" disabled>Select</button></div>
        <div class="lt-pick-crumb" data-el="crumb"></div>
        <div class="lt-sign-shelf-tools"><input data-el="q" placeholder="Search this layer…" spellcheck="false">${o.other ? `<button type="button" class="lt-sign-btn ghost" data-a="other">Other path…</button>` : ""}</div>
        <div class="lt-pick-bd" data-el="bd"></div>`;
      document.body.appendChild(host);
      const $ = (s) => host.querySelector(s);
      const bd = $("[data-el=bd]");
      const okBtn = $("[data-a=ok]");
      const onKey = (e) => {
        if (host.style.visibility === "hidden") return;
        if (e.key === "Escape") { e.stopPropagation(); done(null); }
        else if (e.key === "Enter" && sel && e.target.tagName !== "INPUT") done(sel);
      };
      document.addEventListener("keydown", onKey, true);
      function done(v) {
        gen++;
        document.removeEventListener("keydown", onKey, true);
        try { host.remove(); } catch {}
        resolve(v ? v.slice() : null);
      }
      const k = (p) => p.join("\n");
      const tint = (s) => `background:linear-gradient(145deg,hsl(${hueOf(s)},55%,52%),hsl(${(hueOf(s) + 40) % 360},50%,38%))`;
      const icon = (e) => {
        const src = icons.get(k(e.path));
        return `<span class="lt-pick-ico" data-ico="${esc(k(e.path))}" style="${tint(e.name)}">${src ? `<img alt="" src="${esc(src)}">` : esc(e.name.slice(0, 1).toUpperCase())}</span>`;
      };
      const mosaic = (e) => `<span class="lt-pick-mosaic">${e.kids.slice(0, 4).map((n) => `<span style="${tint(n)}">${esc(n.slice(0, 1).toUpperCase())}</span>`).join("")}</span>`;
      async function loadIcons(list) {
        for (const e of list) {
          const key = k(e.path);
          if (icons.has(key)) continue;
          icons.set(key, "");
          const src = await kernel.call("pkg.icon", { path: e.path }).catch(() => null);
          if (!src) continue;
          icons.set(key, src);
          const el = bd.querySelector(`[data-ico="${CSS.escape(key)}"]`);
          if (el) el.innerHTML = `<img alt="" src="${esc(src)}">`;
        }
      }
      function crumb() {
        const parts = [];
        for (let i = ROOT.length; i <= cwd.length; i++) {
          const p = cwd.slice(0, i);
          parts.push(`<button type="button" data-go="${i}">${esc(i === ROOT.length ? "Hub" : (label.get(k(p)) || p[p.length - 1]))}</button>`);
        }
        $("[data-el=crumb]").innerHTML = parts.join("<i>›</i>");
        for (const b of host.querySelectorAll("[data-go]")) b.onclick = () => go(cwd.slice(0, +b.dataset.go));
      }
      function go(path) {
        cwd = path.slice();
        q = "";
        $("[data-el=q]").value = "";
        shown = PAGE;
        load();
      }
      function pick(e) {
        sel = e.path.slice();
        okBtn.disabled = false;
        for (const t of bd.querySelectorAll(".lt-pick-tile.on")) t.classList.remove("on");
        const t = bd.querySelector(`.lt-pick-tile[data-k="${CSS.escape(k(e.path))}"]`);
        if (t) t.classList.add("on");
      }
      async function load() {
        const my = ++gen;
        crumb();
        bd.innerHTML = `<div class="lt-sign-empty">…</div>`;
        installed = new Set((await kernel.listInstall().catch(() => [])).map((e) => k(e.path)));
        names = await hubNames(kernel, cwd);
        if (my === gen) await paint(my);
      }
      async function paint(my) {
        const ql = q.trim().toLowerCase();
        const match = (n) => {
          if (!ql) return true;
          const e = entries.get(k([...cwd, n]));
          return (n + " " + (e ? e.name + " " + e.desc : "")).toLowerCase().includes(ql);
        };
        const want = names.filter(match);
        const page = want.slice(0, shown);
        await Promise.all(page.map(async (n) => {
          const p = [...cwd, n];
          if (!entries.has(k(p))) entries.set(k(p), await hubEntry(kernel, p));
          const e = entries.get(k(p));
          if (e) label.set(k(p), e.name);
        }));
        if (my !== gen) return;
        crumb();
        const list = page.map((n) => entries.get(k([...cwd, n]))).filter((e) => e && (e.app || (e.kids.length && (!e.content || e.kind === "shelf"))));
        const sets = list.filter((e) => !e.app);
        const apps = list.filter((e) => e.app);
        const setHtml = (e) => `<button type="button" class="lt-pick-tile" data-set="${esc(k(e.path))}">${mosaic(e)}<span class="nm"><b>${esc(e.name)}</b><small>${e.kids.length} inside</small></span><span>›</span></button>`;
        const appHtml = (e) => `<div class="lt-pick-tile${sel && k(sel) === k(e.path) ? " on" : ""}" tabindex="0" data-k="${esc(k(e.path))}">${icon(e)}<span class="nm"><b>${esc(e.name)}</b><small>${esc(installed.has(k(e.path)) ? "Installed" : (e.desc || "Not installed"))}</small></span>${e.kids.length ? `<button type="button" class="lt-pick-in" data-in="${esc(k(e.path))}" title="Inside">›</button>` : ""}</div>`;
        bd.innerHTML = (sets.length ? `<div class="lt-pick-sec">Sets</div><div class="lt-pick-grid">${sets.map(setHtml).join("")}</div>` : "")
          + (apps.length ? `<div class="lt-pick-sec">Apps</div><div class="lt-pick-grid">${apps.map(appHtml).join("")}</div>` : "")
          + (!sets.length && !apps.length ? `<div class="lt-sign-empty">${ql ? "No match in this layer" : "No apps here"}</div>` : "")
          + (want.length > shown ? `<button type="button" class="lt-pick-more" data-a="more">More (${want.length - shown})</button>` : "");
        const byKey = new Map(list.map((e) => [k(e.path), e]));
        for (const t of bd.querySelectorAll("[data-set]")) t.onclick = () => go(byKey.get(t.dataset.set).path);
        for (const t of bd.querySelectorAll(".lt-pick-tile[data-k]")) {
          const e = byKey.get(t.dataset.k);
          t.onclick = (ev) => { if (!ev.target.closest("[data-in]")) pick(e); };
          t.ondblclick = (ev) => { if (!ev.target.closest("[data-in]")) done(e.path); };
        }
        for (const b of bd.querySelectorAll("[data-in]")) b.onclick = (ev) => { ev.stopPropagation(); go(byKey.get(b.dataset.in).path); };
        const more = bd.querySelector("[data-a=more]");
        if (more) more.onclick = () => { shown += PAGE; paint(++gen); };
        loadIcons(apps);
      }
      $("[data-a=cancel]").onclick = () => done(null);
      okBtn.onclick = () => { if (sel) done(sel); };
      let qt = 0;
      $("[data-el=q]").oninput = (ev) => { q = String(ev.target.value || ""); shown = PAGE; clearTimeout(qt); qt = setTimeout(() => paint(++gen), 150); };
      const other = $("[data-a=other]");
      if (other) other.onclick = async () => {
        host.style.visibility = "hidden";
        const p = await kernel.call("shell.pick", { mode: "any" }).catch(() => null);
        host.style.visibility = "";
        if (Array.isArray(p) && p.length) done(p);
      };
      load();
    });
  }

  async function packageAuthor(kernel, path) {
    const v = await kernel.trust.best(path).catch(() => null);
    if (!v) return "";
    if (v.author) return String(v.author).toLowerCase();
    const s = v.signers && v.signers[0];
    return s && s.pub ? String(s.pub).toLowerCase() : "";
  }

  async function trustPubSet(kernel) {
    const set = new Set();
    const me = String(kernel.id.pubHex || "").toLowerCase();
    if (me) set.add(me);
    const dir = await kernel.trust.directory().catch(() => ({ people: [] }));
    for (const p of (dir.people || [])) {
      const pub = String(p.pub || "").toLowerCase();
      if (pub) set.add(pub);
    }
    return set;
  }

  async function rowHasData(kernel, path) {
    const v = await kernel.trust.best(path).catch(() => null);
    if (!v || !v.hash) return false;
    return !!(await kernel.blobs.has(v.hash));
  }

  async function listCatalogEntries(kernel, root, skip, cfg) {
    const names = await kernel.ledger.childrenOf(root);
    const out = [];
    for (const id of names.sort()) {
      if (skip.has(id)) continue;
      const path = [...root, id];
      const v = await kernel.trust.best(path).catch(() => null);
      if (!v || !v.hash) continue;
      const meta = await kernel.db.meta(path).catch(() => null);
      if (!matchEntry(path, meta, cfg)) continue;
      out.push({
        id,
        path,
        meta,
        kind: (meta && meta.kind) || "",
        ext: leafExt(path),
        name: (meta && meta.name) || id,
        author: await packageAuthor(kernel, path),
      });
    }
    return out;
  }

  async function enrichRows(kernel, rows) {
    const out = [];
    for (const r of rows) {
      const hasData = await rowHasData(kernel, r.path);
      out.push(Object.assign({}, r, { hasData }));
    }
    out.sort((a, b) => {
      if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
      return String(a.name).localeCompare(String(b.name));
    });
    return out;
  }

  async function buildCatalog(kernel, cfg, mode, filter) {
    const q = String(filter || "").trim().toLowerCase();
    const install = await kernel.listInstall();
    const pinned = new Map(install.map((e) => [e.path.join("\n"), e]));
    const needTrust = mode === "circle" || mode === "strangers";
    const trusted = needTrust ? await trustPubSet(kernel) : null;
    let rows;

    if (mode === "accepted" || mode === "placed") {
      rows = [];
      for (const e of install) {
        if (!e.path || !underRoot(e.path, cfg.root) || e.path.length === cfg.root.length) continue;
        const leaf = e.path[e.path.length - 1];
        if (cfg.skip.has(leaf)) continue;
        const meta = await kernel.db.meta(e.path).catch(() => null);
        if (!matchEntry(e.path, meta, cfg)) continue;
        rows.push({
          id: leaf,
          path: e.path.slice(),
          meta,
          kind: (meta && meta.kind) || "",
          ext: leafExt(e.path),
          name: e.name || (meta && meta.name) || leaf,
          author: await packageAuthor(kernel, e.path),
          pinned: true,
        });
      }
    } else if (mode === "all") {
      // Install-mode full catalog: pinned and not — buttons adapt per row.
      rows = await listCatalogEntries(kernel, cfg.root, cfg.skip, cfg);
      for (const r of rows) r.pinned = pinned.has(r.path.join("\n"));
    } else {
      rows = await listCatalogEntries(kernel, cfg.root, cfg.skip, cfg);
      rows = rows.filter((r) => {
        const key = r.path.join("\n");
        if (pinned.has(key)) return false;
        const inCircle = !!(r.author && trusted.has(r.author));
        return mode === "circle" ? inCircle : !inCircle;
      });
      for (const r of rows) r.pinned = false;
    }

    if (q) {
      rows = rows.filter((r) =>
        (r.name + " " + r.id + " " + r.kind + " " + r.ext + " " + r.path.join("/") + " " + r.author).toLowerCase().includes(q));
    }
    rows = await enrichRows(kernel, rows);
    const total = rows.length;
    return { rows: rows.slice(0, cfg.page), total, capped: total > cfg.page };
  }

  function afterAcceptMode(cfg) {
    if (cfg.action === "install" && cfg.modes.includes("placed")) return "placed";
    if (cfg.modes.includes("accepted")) return "accepted";
    return cfg.modes[0];
  }

  async function isPinned(kernel, path) {
    const key = path.join("\n");
    return (await kernel.listInstall()).some((e) => e.path && e.path.join("\n") === key);
  }

  async function signPackage(kernel, row, shelf) {
    const path = row.path;
    if (!path || !path.length) throw new Error("sign needs path");
    if (path[0] !== "hub") throw new Error("collectable paths live under /hub");
    const meta = row.meta || await kernel.db.meta(path).catch(() => null);
    const name = (meta && meta.name) || row.id || path[path.length - 1];
    const entry = { name, path };
    if (Array.isArray(shelf)) entry.shelf = shelf.slice();
    await kernel.install(entry);
    return { action: "sign", path: path.slice(), name, shelf: entry.shelf || null };
  }

  /** Install: pick Start-menu shelf, then pin. Cancel leaves nothing. Skip = pin only. */
  async function installPackage(kernel, row) {
    const path = row.path;
    if (!path || !path.length) throw new Error("install needs path");
    if (path[0] !== "hub") throw new Error("collectable paths live under /hub");
    const meta = row.meta || await kernel.db.meta(path).catch(() => null);
    const name = (meta && meta.name) || row.id || path[path.length - 1];
    const shelf = await pickShelf(kernel, {
      start: (window.LT && LT.BASE_APP_SHELF) ? LT.BASE_APP_SHELF.slice() : ["Engine & SYS tool"],
    });
    if (shelf === null) return null; // Cancel
    const entry = { name, path };
    if (Array.isArray(shelf)) entry.shelf = shelf.slice();
    await kernel.install(entry);
    if (shelf === false) return { action: "sign", path: path.slice(), name };
    return { action: "install", path: path.slice(), name, shelf };
  }

  /** Unpin from Start menu. Optional hub revoke via opts.del (see kernel.uninstall). */
  async function uninstallPackage(kernel, path, opts) {
    await kernel.uninstall(path, opts);
    return { action: "uninstall", path: path.slice() };
  }
  async function unsignPackage(kernel, path, opts) {
    return uninstallPackage(kernel, path, opts);
  }

  function mountUI(kernel, container, rawOpts) {
    const cfg = normOpts(rawOpts);
    ensureStyle();
    let destroyed = false;
    let mode = cfg.modes[0];
    let filter = "";
    let paintTimer = 0;

    container.innerHTML = "";
    const root = document.createElement("div");
    root.className = "lt-sign" + (cfg.overlay ? " lt-sign-overlay" : " lt-sign-mount");
    root.innerHTML = (cfg.overlay || cfg.title
      ? `<div class="lt-sign-hd">${cfg.overlay ? `<button type="button" data-a="close">Close</button>` : ""}<b>${esc(cfg.title)}</b></div>`
      : "")
      + `<div class="lt-sign-modes" data-el="modes"></div>`
      + `<div class="lt-sign-bd">`
      + `<div class="lt-sign-bar"><input data-el="q" placeholder="Search packages…" spellcheck="false"></div>`
      + `<div class="lt-sign-hint" data-el="hint"></div>`
      + `<div class="lt-sign-rows" data-el="rows"></div>`
      + `</div>`;
    container.appendChild(root);

    const $modes = root.querySelector("[data-el=modes]");
    const $q = root.querySelector("[data-el=q]");
    const $hint = root.querySelector("[data-el=hint]");
    const $rows = root.querySelector("[data-el=rows]");

    function emitAction(result) {
      if (cfg.resolve) cfg.resolve(result);
      if (cfg.once && result != null) {
        if (cfg.onDone) cfg.onDone(result);
        destroy();
      }
    }

    function close(result) {
      if (destroyed) return;
      if (result == null) {
        if (cfg.onCancel) cfg.onCancel();
      } else if (cfg.onDone) {
        cfg.onDone(result);
      }
      if (cfg.resolve && result == null) cfg.resolve(null);
      destroy();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(paintTimer);
      try { root.remove(); } catch {}
    }

    function paintModes() {
      $modes.innerHTML = cfg.modes.map((m) =>
        `<button type="button" data-mode="${esc(m)}" class="${m === mode ? "on" : ""}">${esc(MODE_LABEL[m] || m)}</button>`
      ).join("");
      for (const b of $modes.querySelectorAll("button")) {
        b.onclick = () => { mode = b.dataset.mode; paintModes(); kickPaint(); };
      }
    }

    function actHtml(row) {
      if (row.pinned) {
        const p = esc(row.path.join("\n"));
        const lab = cfg.action === "install" ? "Uninstall" : "Unaccept";
        const os = cfg.action === "install"
          ? `<button type="button" class="lt-sign-btn ghost" data-act="records" data-path="${p}">Records</button>`
            + `<button type="button" class="lt-sign-btn ghost" data-act="access" data-path="${p}">Access</button>`
          : "";
        return os + `<button type="button" class="lt-sign-btn ghost" data-act="unsign" data-path="${p}">${lab}</button>`;
      }
      if (cfg.action === "install") {
        return `<button type="button" class="lt-sign-btn" data-act="install" data-id="${esc(row.id)}">Install</button>`;
      }
      return `<button type="button" class="lt-sign-btn" data-act="sign" data-id="${esc(row.id)}">Accept</button>`;
    }

    async function paintRows() {
      if (destroyed) return;
      $hint.textContent = (MODE_HINT[mode] || "") + " " + (ACTION_HINT[cfg.action] || "");
      const { rows, total, capped } = await buildCatalog(kernel, cfg, mode, filter);
      if (destroyed) return;
      if (!rows.length) {
        const rootLab = "/" + cfg.root.join("/");
        const empty = {
          accepted: "Nothing accepted under " + rootLab + ".",
          placed: "Nothing installed under " + rootLab + ".",
          all: "No entries under " + rootLab + ".",
          circle: "No unaccepted entries under " + rootLab + " from your trust circle.",
          strangers: "No stranger entries under " + rootLab + " yet.",
        };
        $rows.innerHTML = `<div class="lt-sign-empty">${esc(empty[mode] || "None")}</div>`;
        return;
      }
      $rows.innerHTML = rows.map((r) =>
        `<div class="lt-sign-row">`
        + `<div class="body"><b>${esc(r.name)}`
        + `<span class="lt-sign-badge${r.hasData ? " data" : ""}">${r.hasData ? "data" : "hash only"}</span></b>`
        + `<div class="meta">/${esc(r.path.join("/"))}${r.ext ? " · ." + esc(r.ext) : ""}${r.kind ? " · " + esc(r.kind) : ""}${r.author ? " · " + esc(shortPub(r.author)) : ""}</div></div>`
        + `<div class="lt-sign-acts">${actHtml(r)}</div></div>`
      ).join("") + (capped
        ? `<div class="lt-sign-cap">Showing ${cfg.page} of ${total} — refine search.</div>` : "");

      let catalogRows = rows;
      for (const btn of $rows.querySelectorAll("button[data-act]")) {
        btn.onclick = async () => {
          const act = btn.dataset.act;
          try {
            if (act === "records" || act === "access") {
              const path = String(btn.dataset.path || "").split("\n").filter(Boolean);
              await kernel.call("perm.panel", [path, { focus: act }]);
              return;
            }
            if (act === "unsign") {
              const path = String(btn.dataset.path || "").split("\n").filter(Boolean);
              const ui = window.LT && LT.ui;
              let opts = {};
              if (cfg.action === "install" && ui && ui.choice) {
                const choice = await ui.choice("Uninstall " + path.join("/"), [
                  { id: "unpin", label: "Remove from Start menu only" },
                  { id: "del", label: "Uninstall and delete hub path (+ descendants)" },
                ]);
                if (choice == null) return;
                if (choice === "del" || choice === 1) opts = { del: true, tree: true };
              } else if (ui && ui.confirm && !(await ui.confirm((cfg.action === "install" ? "Uninstall " : "Unaccept ") + path.join("/") + "?"))) {
                return;
              }
              const result = await uninstallPackage(kernel, path, opts);
              emitAction(result);
              kickPaint();
              return;
            }
            const row = catalogRows.find((r) => r.id === btn.dataset.id);
            if (!row) return;
            if (act === "sign") {
              const result = await signPackage(kernel, row);
              mode = afterAcceptMode(cfg);
              emitAction(result);
              paintModes();
              kickPaint();
              return;
            }
            if (act === "install") {
              const result = await installPackage(kernel, row);
              if (!result) return;
              mode = afterAcceptMode(cfg);
              emitAction(result);
              paintModes();
              kickPaint();
            }
          } catch (e) {
            const ui = window.LT && LT.ui;
            if (ui && ui.alert) await ui.alert(String(e.message || e));
          }
        };
      }
    }

    function kickPaint() {
      clearTimeout(paintTimer);
      paintTimer = setTimeout(() => paintRows(), 120);
    }

    paintModes();
    $q.value = filter;
    $q.oninput = (ev) => { filter = String(ev.target.value || ""); kickPaint(); };

    const closeBtn = root.querySelector("[data-a=close]");
    if (closeBtn) {
      closeBtn.onclick = () => close(null);
    }

    kickPaint();

    return {
      destroy,
      refresh: kickPaint,
    };
  }

  function mount(kernel, container, opts) {
    if (!kernel) throw new Error("Sign.mount needs kernel");
    if (!container) throw new Error("Sign.mount needs container");
    return mountUI(kernel, container, opts || {});
  }

  function open(kernel, opts) {
    if (typeof document === "undefined" || !document.body) return Promise.reject(new Error("Sign.open needs DOM"));
    if (!kernel) return Promise.reject(new Error("Sign.open needs kernel"));
    ensureStyle();
    const host = document.createElement("div");
    document.body.appendChild(host);
    return new Promise((resolve) => {
      let settled = false;
      const settle = (r) => {
        if (settled) return;
        settled = true;
        try { host.remove(); } catch {}
        resolve(r);
      };
      mountUI(kernel, host, Object.assign({}, opts || {}, {
        overlay: true,
        onDone: settle,
        onCancel: () => settle(null),
      }));
    });
  }

  window.LT = Object.assign(window.LT || {}, { Sign: { mount, open, pickShelf, pickApp, hubNames, hubEntry } });
  if (window.LT && LT.registerSource) LT.registerSource("core/sign.js", __lt_core_sign);
})();
