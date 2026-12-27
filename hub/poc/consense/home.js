// hub/poc/consense/home — the Home screen of ConSense. A child node of the launcher: it
// carries no extension yet holds a program body. The launcher evaluates this into a module
// object { render, unmount }. Home shows what the consensus surface is reaching for right now.
LT.registerApp("poc/consense/home", function (kernel, LT, target) {
  let alive = true;

  return {
    title: "Home",
    async render(host, ctx) {
      alive = true;
      const { esc, zh, go, modulePath, moduleHash, state } = ctx;
      const modInfo = "/" + modulePath.join("/") + (moduleHash ? " · #" + moduleHash.slice(0, 8) : "");
      host.innerHTML = `
        <header style="margin-bottom:14px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div>
            <h2 style="margin:0 0 4px;font-size:20px">${esc(zh("ConSense · Home", "ConSense · 首頁", "ConSense · 首页"))}</h2>
            <p style="margin:0;color:var(--lt-muted,#5c6570);font-size:13px">${esc(zh("What your circle is backing right now.", "你的圈子正在支持什麼。", "你的圈子正在支持什么。"))} · <code>${esc(modInfo)}</code></p>
          </div>
          <button type="button" data-go-setting style="border:1px solid var(--lt-border,#dadce0);border-radius:8px;padding:6px 12px;background:var(--lt-surface,#fff);color:inherit;cursor:pointer;font-weight:600">${esc(zh("Versions", "版本態勢", "版本态势"))} ›</button>
        </header>
        <div data-el="body" style="opacity:.6">${esc(zh("Loading…", "載入中…", "载入中…"))}</div>`;
      const jump = host.querySelector("[data-go-setting]");
      if (jump) jump.onclick = () => { if (state) state.settingTarget = ""; go("setting"); };
      const body = host.querySelector("[data-el=body]");
      let view = { rows: [], pioneers: [] };
      try { view = await kernel.call("pkg.rising", { limit: 8 }); } catch {}
      if (!alive) return;
      const rows = view.rows || [];
      body.style.opacity = "1";
      if (!rows.length) {
        body.innerHTML = `<div style="color:var(--lt-muted,#5c6570)">${esc(zh("Nothing rising yet. Back a version and it appears here.", "還沒有上升中的版本。支持一個版本就會出現在這裡。", "还没有上升中的版本。支持一个版本就会出现在这里。"))}</div>`;
        return;
      }
      body.innerHTML = `<ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px">${rows.map((r) => `
        <li style="border:1px solid var(--lt-border,#e3e6ea);border-radius:10px;padding:10px 12px">
          <b>${esc(r.name)}</b> ${esc(r.version ? "v" + r.version : "#" + String(r.hash || "").slice(0, 8))}
          <span style="color:var(--lt-muted,#5c6570);font-size:12px">· +${r.recent} ${esc(zh("new", "新支持", "新支持"))} · ${r.votes} ${esc(zh("total", "總支持", "总支持"))}</span>
          <div style="font-size:12px;color:var(--lt-muted,#5c6570);margin-top:2px">/${esc((r.path || []).join("/"))}</div>
        </li>`).join("")}</ul>`;
    },
    unmount() { alive = false; },
  };
});
