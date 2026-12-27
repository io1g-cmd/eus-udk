// hub/poc/consense — ConSense: the launcher (起動器／集結器) for the consensus surface.
// From the Hub's view this node is one app; its screens — Home and Setting — are child nodes
// under it (hub/poc/consense/home, …/setting), each independently signed and versioned.
// From the JS view they are one body: the launcher resolves a child's source from the signed
// tree and evaluates it as a module. A child segment carries no extension yet holds a program,
// which is exactly the path-law this engine is built on — any level may hold data.
LT.registerApp("poc/consense", function (kernel, container, LT, target) {
  const SELF = ["hub", "poc", "consense"];
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const zh = (en, tw, cn) => {
    const L = (LT.ui && LT.ui.lang) || (navigator.language || "").toLowerCase();
    if (L.startsWith("zh")) return (L.includes("cn") || L.includes("hans")) ? (cn || tw) : tw;
    return en;
  };

  const TABS = [
    { id: "home", label: zh("Home", "首頁", "首页") },
    { id: "setting", label: zh("Setting", "設定", "设置") },
  ];
  const MOD_RE = /^[a-z][a-z0-9_-]{0,31}$/;
  const chip = (text, color) =>
    `<span style="display:inline-block;border-radius:6px;padding:1px 7px;font-size:11px;font-weight:600;background:${color}22;color:${color}">${esc(text)}</span>`;
  const sharedState = { settingTarget: "" };

  function routeFrom(t) {
    if (typeof t === "string" && TABS.some((x) => x.id === t)) return t;
    if (t && typeof t === "object" && !Array.isArray(t) && TABS.some((x) => x.id === t.tab)) return t.tab;
    if (Array.isArray(t) && t.length > SELF.length && SELF.every((s, i) => t[i] === s) && TABS.some((x) => x.id === t[SELF.length])) {
      return t[SELF.length];
    }
    return TABS[0].id;
  }

  container.innerHTML = `
    <div class="cs-root" style="display:flex;flex-direction:column;height:100%;font:15px/1.5 system-ui,sans-serif;color:var(--lt-text,#1c1f24);background:var(--lt-bg,#fff)">
      <nav class="cs-tabs" style="display:flex;align-items:center;gap:4px;padding:8px 10px;border-bottom:1px solid var(--lt-border,#dadce0);background:var(--lt-surface,#fff)">
        <div class="cs-tab-btns" style="display:flex;gap:4px;flex:1"></div>
        <span class="cs-mod-badge" style="font:11px ui-monospace,monospace;color:var(--lt-muted,#5c6570);white-space:nowrap"></span>
      </nav>
      <div class="cs-slot" style="flex:1;overflow:auto;padding:14px"></div>
    </div>`;
  const tabsEl = container.querySelector(".cs-tab-btns");
  const badgeEl = container.querySelector(".cs-mod-badge");
  const slotEl = container.querySelector(".cs-slot");

  const mods = new Map();   // id → { id, hash, mod }
  let active = "";
  let activeMod = null;
  let gen = 0;
  let alive = true;

  function paintTabs() {
    tabsEl.innerHTML = TABS.map((t) =>
      `<button type="button" data-tab="${esc(t.id)}" style="border:0;border-radius:8px;padding:7px 14px;cursor:pointer;font-weight:600;background:${active === t.id ? "var(--lt-accent,#1677ff)" : "transparent"};color:${active === t.id ? "#fff" : "inherit"}">${esc(t.label)}</button>`
    ).join("");
    for (const b of tabsEl.querySelectorAll("button")) {
      b.onclick = () => show(b.dataset.tab);
    }
  }

  function unmountActive() {
    if (activeMod && typeof activeMod.unmount === "function") {
      try { activeMod.unmount(); } catch {}
    }
    activeMod = null;
  }

  // Resolve one extensionless child module from the signed tree. Keyed by (id, hash) so
  // switching a sub-app's version in Hub reloads only that screen without restarting ConSense.
  async function load(id, force) {
    if (!MOD_RE.test(id)) throw new Error("bad screen id");
    const path = [...SELF, id];
    const [verdict, src] = await Promise.all([
      kernel.db.verdict ? kernel.db.verdict(path).catch(() => null) : null,
      kernel.db.resolveText(path),
    ]);
    const hash = (verdict && verdict.hash) || "";
    const cached = mods.get(id);
    if (!force && cached && (!hash || cached.hash === hash)) return cached;
    if (src == null) throw new Error("no signed source at /" + path.join("/"));
    const make = new Function("kernel", "LT", "target", src);
    const mod = make(kernel, LT, target);
    if (!mod || typeof mod.render !== "function") throw new Error("/" + path.join("/") + " is not a screen module");
    const rec = { id, hash, path, mod };
    mods.set(id, rec);
    return rec;
  }

  async function show(id, opts) {
    if (!alive) return;
    const nextId = TABS.some((t) => t.id === id) ? id : TABS[0].id;
    const force = !!(opts && opts.force);
    const g = ++gen;
    unmountActive();
    active = nextId;
    paintTabs();
    badgeEl.textContent = "/" + [...SELF, nextId].join("/");
    slotEl.innerHTML = `<div style="opacity:.6">${esc(zh("Loading…", "載入中…", "载入中…"))}</div>`;
    let rec = null;
    try { rec = await load(nextId, force); }
    catch (e) {
      if (g !== gen || !alive) return;
      slotEl.innerHTML = `<div style="color:#b3261e">${esc(String(e.message || e))}</div>`;
      return;
    }
    if (g !== gen || !alive) return;
    badgeEl.textContent = nextId + (rec.hash ? " · #" + rec.hash.slice(0, 8) : "");
    slotEl.innerHTML = "";
    activeMod = rec.mod;
    try {
      await rec.mod.render(slotEl, {
        go: show,
        self: SELF.slice(),
        tabs: TABS.slice(),
        moduleId: nextId,
        modulePath: rec.path.slice(),
        moduleHash: rec.hash,
        state: sharedState,
        esc, zh, chip,
      });
    } catch (e) {
      if (g === gen && alive) slotEl.innerHTML = `<div style="color:#b3261e">${esc(String(e.message || e))}</div>`;
    }
  }

  let watchT = 0;
  const unwatch = kernel.db && kernel.db.watch
    ? kernel.db.watch(SELF, () => {
        clearTimeout(watchT);
        watchT = setTimeout(async () => {
          if (!alive || !active) return;
          const cached = mods.get(active);
          const v = kernel.db.verdict ? await kernel.db.verdict([...SELF, active]).catch(() => null) : null;
          if (!alive) return;
          if (!cached || (v && v.hash && v.hash !== cached.hash)) show(active, { force: true }).catch(() => {});
        }, 300);
      })
    : null;

  paintTabs();
  show(routeFrom(target)).catch(() => {});
  return () => {
    alive = false;
    gen++;
    clearTimeout(watchT);
    unmountActive();
    if (typeof unwatch === "function") unwatch();
  };
});
