// hub/poc/consense/setting — the Setting screen of ConSense. Also a child node of the
// launcher (no extension, holds a program body), evaluated into { render, unmount }.
// It reports the version standing of ConSense itself: which version is mainstream, which is
// rising, which is the ABI builtin (excluded from popularity), and what this device backed/ran.
LT.registerApp("poc/consense/setting", function (kernel, LT, target) {
  let alive = true;

  return {
    title: "Setting",
    async render(host, ctx) {
      alive = true;
      const { esc, zh, chip, self, state } = ctx;
      const nodes = [
        { id: "", label: "ConSense", path: self.slice() },
        { id: "home", label: zh("Home", "首頁", "首页"), path: [...self, "home"] },
        { id: "setting", label: zh("Setting", "設定", "设置"), path: [...self, "setting"] },
      ];
      let picked = (state && nodes.some((n) => n.id === state.settingTarget)) ? state.settingTarget : "";

      host.innerHTML = `
        <header style="margin-bottom:12px">
          <h2 style="margin:0 0 4px;font-size:20px">${esc(zh("ConSense · Setting", "ConSense · 設定", "ConSense · 设置"))}</h2>
          <p style="margin:0;color:var(--lt-muted,#5c6570);font-size:13px">${esc(zh("Each sub-app signs and versions independently. Built-in copies are excluded from popularity.", "每個子程式獨立簽章與計版，內建版本不計入流行度。", "每个子程序独立签名与计版，内建版本不计入流行度。"))}</p>
        </header>
        <div data-el="pick" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px"></div>
        <div data-el="body" style="opacity:.6">${esc(zh("Loading…", "載入中…", "载入中…"))}</div>`;
      const pickEl = host.querySelector("[data-el=pick]");
      const body = host.querySelector("[data-el=body]");

      function paintPick() {
        pickEl.innerHTML = nodes.map((n) =>
          `<button type="button" data-node="${esc(n.id)}" style="border:1px solid var(--lt-border,#dadce0);border-radius:999px;padding:4px 12px;cursor:pointer;font-size:12.5px;font-weight:600;background:${picked === n.id ? "var(--lt-accent,#1677ff)" : "var(--lt-surface,#fff)"};color:${picked === n.id ? "#fff" : "inherit"}">${esc(n.label)}</button>`
        ).join("");
        for (const b of pickEl.querySelectorAll("button")) {
          b.onclick = () => {
            picked = b.dataset.node;
            if (state) state.settingTarget = picked;
            paintPick();
            paintNode();
          };
        }
      }

      async function paintNode() {
        const node = nodes.find((n) => n.id === picked) || nodes[0];
        body.style.opacity = "0.6";
        let v = null;
        let tr = null;
        try {
          [v, tr] = await Promise.all([
            kernel.call("pkg.versions", { path: node.path }),
            kernel.call("pkg.track", { path: node.path }).catch(() => null),
          ]);
        } catch {}
        if (!alive) return;
        body.style.opacity = "1";
        const versions = (v && v.versions) || [];
        const localOnly = (v && v.localOnly) || [];
        if (!versions.length) {
          body.innerHTML = `<div style="color:var(--lt-muted,#5c6570)">${esc(zh("No signed versions yet.", "還沒有簽章版本。", "还没有签名版本。"))}</div>`;
          return;
        }
        const main = v.main;
        const btnCss = "border:1px solid var(--lt-border,#dadce0);border-radius:8px;padding:4px 10px;background:var(--lt-surface,#fff);color:inherit;cursor:pointer;font-size:12px;font-weight:600";
        const rows = versions.map((r) => {
          const tags = [
            chip(r.votes + " " + zh("signed", "簽署", "签署"), "#475569"),
            r.builtin ? chip(zh("built-in ABI ", "內建 ABI ", "内建 ABI ") + r.builtin, "#8e6cd8") : "",
            r.main ? chip(zh("mainstream", "主流", "主流"), "#0fb5ae") : "",
            r.isRising ? chip(zh("rising +", "上升 +", "上升 +") + r.recent, "#e8833a") : "",
            r.mine ? chip(zh("I back", "我支持", "我支持"), "#1677ff") : "",
            r.runsHere ? chip(zh("runs here", "本機使用", "本机使用"), "#059669") : "",
            r.ran ? chip(zh("ran ×", "跑過 ×", "跑过 ×") + r.ran.n, "#5c6570") : "",
          ].filter(Boolean);
          const acts = [
            tr && r.runsHere ? `<button type="button" data-untrack style="${btnCss}">${esc(zh("Back to main", "回到主版本", "回到主版本"))}</button>`
              : !r.runsHere ? `<button type="button" data-try="${esc(r.hash)}" style="${btnCss}">${esc(zh("Try", "試用", "试用"))}</button>` : "",
            r.mine ? `<button type="button" data-unback style="${btnCss}">${esc(zh("Withdraw", "撤回", "撤回"))}</button>`
              : `<button type="button" data-back="${esc(r.hash)}" style="${btnCss}">${esc(zh("Back this", "背書此版", "背书此版"))}</button>`,
          ].filter(Boolean);
          return `<li style="border:1px solid var(--lt-border,#e3e6ea);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <b>${esc(r.version ? "v" + r.version : zh("unlabelled", "未標版", "未标版"))}</b>
              <span style="font-family:ui-monospace,monospace;font-size:11px;color:var(--lt-muted,#5c6570)">${esc(r.hash.slice(0, 12))}</span>
              <span style="flex:1"></span>
              <span style="display:flex;gap:6px">${acts.join("")}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">${tags.join("")}</div>
          </li>`;
        }).join("");
        const prevHtml = localOnly.length
          ? `<div style="margin-top:12px;font-size:12px;color:var(--lt-muted,#5c6570)"><b>${esc(zh("Previously run here", "本機曾執行", "本机曾执行"))}</b>: ${localOnly.map((h) => esc((h.version ? "v" + h.version : String(h.hash || "").slice(0, 10)) + " ×" + (h.n || 0))).join(" · ")}</div>`
          : "";
        body.innerHTML = `
          <div style="margin-bottom:10px;font-size:13px;color:var(--lt-muted,#5c6570)">
            <code>/${esc(node.path.join("/"))}</code> ·
            ${main ? esc(zh("Mainstream", "主流", "主流")) + ": <b style=\"color:var(--lt-text,#1c1f24)\">" + esc(main.version ? "v" + main.version : main.hash.slice(0, 12)) + "</b> · " + main.votes + " " + esc(zh("backers", "支持者", "支持者"))
                   : esc(zh("No mainstream version yet (only built-in).", "還沒有主流版本（僅內建）。", "还没有主流版本（仅内建）。"))}
          </div>
          <ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px">${rows}</ul>${prevHtml}`;
        const runAct = async (fn) => {
          try { await fn(); } catch (e) { if (String(e.message || e) !== "cancelled" && LT.ui && LT.ui.alert) await LT.ui.alert(String(e.message || e)); }
          paintNode();
        };
        for (const b of body.querySelectorAll("[data-back]")) b.onclick = () => runAct(() => {
          const r = versions.find((x) => x.hash === b.dataset.back);
          return r && kernel.db.endorse(node.path, r.hash, r.meta || "");
        });
        for (const b of body.querySelectorAll("[data-unback]")) b.onclick = () => runAct(() => kernel.db.remove(node.path));
        for (const b of body.querySelectorAll("[data-try]")) b.onclick = () => runAct(() => {
          const r = versions.find((x) => x.hash === b.dataset.try);
          const spec = { path: node.path, hash: r.hash };
          if (r.pubs && r.pubs[0]) spec.pub = r.pubs[0];
          return kernel.call("pkg.track", spec);
        });
        const ut = body.querySelector("[data-untrack]");
        if (ut) ut.onclick = () => runAct(() => kernel.call("pkg.track", { path: node.path, off: true }));
      }

      paintPick();
      await paintNode();
    },
    unmount() { alive = false; },
  };
});
