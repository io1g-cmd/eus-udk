// core/github-panel.js — the system's own quiet panel for programs taken from a public GitHub repo.
// Any program may ask for it to be opened; it is drawn here and every button is the person's own.
//   github.open({ repo? }) -> { changed }
// What comes from there is nobody's vote: it lives in my own space, in the same sandbox as the rest.
(function __lt_core_github_panel() {
  const L = () => window.LT, t = (en, a, b) => (L().Lang ? (L().Lang.sysT || L().Lang.t)(en, a, b) : en);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const size = (n) => { n = Number(n) || 0; const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return (i && n < 100 ? n.toFixed(1) : Math.round(n)) + " " + u[i]; };
  const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  const face = (n) => `<i class="rl-f" style="font-style:normal;border-radius:12px;background:hsl(${hue(n)} 42% 45%)">${esc(([...String(n || "?")][0] || "?").toUpperCase())}</i>`;
  const from = (o) => o.owner + "/" + o.repo + (o.subpath ? "/" + o.subpath : "");

  function open(k, p) {
    const o = p && typeof p === "object" ? p : { repo: p }, T = {
      title: t("Install from GitHub", "從 GitHub 安裝", "从 GitHub 安装"), ph: t("owner/repo or a link", "owner/repo 或連結", "owner/repo 或链接"), look: t("Look", "查看", "查看"), have: t("From GitHub", "來自 GitHub", "来自 GitHub"),
      get: t("Install", "安裝", "安装"), run: t("Open", "開啟", "打开"), up: t("Update", "更新", "更新"), again: t("Check again", "再檢查", "再检查"), drop: t("Remove", "移除", "移除"), data: t("Also delete what I saved in it", "連同我在裡面的存檔一起刪除", "连同我在里面的存档一起删除"), keep: t("Keep", "保留", "保留"),
      self: t("Only on this device. Not a version the community has voted for.", "只裝在這台裝置，不是社區票選的版本。", "只装在这台设备，不是社区票选的版本。"), old: t("Update EUS first", "要先更新 EUS", "要先更新 EUS"), size: t("Size", "大小", "大小"), ver: t("Version", "版本", "版本"), at: t("Exact copy", "固定在", "固定在"), more: t("Asks for more", "要更多權限", "要更多权限"), newest: t("Newest", "已是最新", "已是最新"), files: t("files", "個檔案", "个文件"), openNow: t("Can open now", "現在就能開啟", "现在就能打开"),
    };
    return new Promise((done) => {
      const P = L().Relate.panel(k, T.title, Array.isArray(o._by) && o._by.length ? "/" + o._by.join("/") : ""), bd = P.bd, ft = P.ft; let changed = false, dead = false, off = null, seq = 0, view = "home";
      const end = () => { if (dead) return; dead = true; if (off) off(); P.off(); done({ changed }); };
      const why = (e) => { const m = String((e && e.message) || e), x = /rate|limit/i.test(m) && k._svc && k._svc.has("github") ? t("GitHub allows only so many looks an hour. Try again later.", "GitHub 每小時只准查看若干次，稍後再試。", "GitHub 每小时只准查看若干次，稍后再试。") : /manifest/i.test(m) ? t("This repo holds no EUS program.", "這個倉庫沒有 EUS 程式。", "这个仓库没有 EUS 程序。") : /404|not.?found/i.test(m) ? t("No public repo by that name.", "找不到這個公開倉庫。", "找不到这个公开仓库。") : m.slice(0, 200); return `<p class="rl-n" role="alert">${esc(x)}</p>`; };
      const foot = (h) => { ft.hidden = !h; ft.innerHTML = h || ""; }, q = (s) => P.el.querySelector(s);
      const go = (rec) => { end(); k.call("shell.open", [rec.path]).catch((e) => L().ui.alert(String(e.message || e))); };
      P.hd.textContent = T.title; P.x.onclick = end; P.back.onclick = () => home(); P.el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); if (view === "home") end(); else home(); } });

      async function home(text) {
        view = "home"; const my = ++seq; P.back.hidden = true; P.hd.textContent = T.title; foot("");
        bd.innerHTML = `<form style="display:flex;gap:8px"><input class="rl-find" name="r" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${esc(T.ph)}" placeholder="${esc(T.ph)}" value="${esc(text || "")}"><button class="rl-b" style="flex:none;white-space:nowrap">${esc(T.look)}</button></form><div data-have></div>`;
        bd.querySelector("form").onsubmit = (e) => { e.preventDefault(); const v = e.target.r.value.trim(); if (v) look(v); }; if (!text) bd.querySelector("input").focus({ preventScroll: true });
        const l = await k.call("github.list").catch(() => []); if (my !== seq || dead || !l.length) return;
        const box = bd.querySelector("[data-have]"); box.innerHTML = `<div class="rl-h"><span>${esc(T.have)} · ${l.length}</span></div><div class="rl-set">${l.map((r, i) => `<button type="button" class="rl-r" data-i="${i}">${face(r.name)}<span><b>${esc(r.name)}</b><small>${esc(r.version || r.origin.commit.slice(0, 7))} · ${esc(from(r.origin))}</small></span></button>`).join("")}</div>`;
        for (const b of box.querySelectorAll("[data-i]")) b.onclick = () => mine(l[+b.dataset.i]);
      }
      const facts = (rows) => `<div class="rl-set" style="margin-top:12px">${rows.filter((x) => x[1]).map(([a, b]) => `<div class="rl-r" style="min-height:50px"><span><small>${esc(a)}</small><b style="white-space:normal;overflow-wrap:anywhere">${esc(b)}</b></span></div>`).join("")}</div>`;
      const head = (n, sub) => `<div style="display:flex;align-items:center;gap:14px;padding:10px 4px">${face(n)}<span style="min-width:0"><b style="display:block;font-size:20px">${esc(n)}</b><small style="color:var(--lt-muted)">${esc(sub)}</small></span></div>`;
      async function look(repo) {
        view = "look"; const my = ++seq; P.back.hidden = false; foot(""); bd.innerHTML = '<p class="rl-n">…</p>'; let v;
        try { v = await k.call("github.inspect", { repo }); } catch (e) { if (my === seq && !dead) { await home(repo); bd.querySelector("[data-have]").innerHTML = why(e); } return; }
        if (my !== seq || dead) return; const m = v.manifest, n = (m.files || []).reduce((a, f) => a + (Number(f.size) || 0), 0);
        bd.innerHTML = head(m.name || v.origin.repo, from(v.origin)) + (m.description ? `<p style="margin:4px 4px 0">${esc(String(m.description).slice(0, 400))}</p>` : "") + facts([[T.ver, m.version], [T.size, n ? size(n) + " · " + (m.files || []).length + " " + T.files : ""], [T.at, v.origin.commit.slice(0, 12)]]) + `<p style="margin:12px 4px;color:var(--lt-muted);font-size:14px">${esc(T.self)}</p>`;
        foot(`<span>${v.needsAbi ? esc(T.old) : ""}</span><button type="button" class="rl-b" data-get ${v.needsAbi ? "disabled" : ""} style="background:var(--lt-text);color:var(--lt-surface)">${esc(T.get)}</button>`);
        q("[data-get]").onclick = () => work("github.install", { repo, expect: v.origin.commit }, m.name || v.origin.repo, () => look(repo));
      }
      /** One line that always says how far, how fast and from whom. */
      const progLine = (e) => { const tot = Number(e.total || e.bytes) || 0, got = Number(e.got) || 0, stB = Number(e.startBytes) || 0, stG = Number(e.startGot) || 0; return [e.openable ? T.openNow : "", (!e.openable && stB && stB < tot) ? (size(stG) + " / " + size(stB)) : (size(got) + " / " + size(tot)), e.speed ? size(e.speed) + "/s" : "", e.source || ""].filter(Boolean).join(" · "); };
      async function work(cmd, params, name, back) {
        view = "work"; const my = ++seq; P.back.hidden = true; bd.innerHTML = head(name, "") + '<div style="height:8px;border-radius:4px;background:var(--lt-border);overflow:hidden;margin:14px 4px 8px"><i data-bar style="display:block;height:100%;width:0;background:#0fa597;transition:width .3s"></i></div><p data-line class="rl-num" style="margin:0 4px;color:var(--lt-muted)" role="status">…</p>'; foot("");
        if (off) off(); off = k.on("github.progress", (e) => { if (my !== seq || dead) return; const tot = Number(e.total || e.bytes) || 0, got = Number(e.got) || 0, stB = Number(e.startBytes) || 0, stG = Number(e.startGot) || 0, bar = q("[data-bar]"), line = q("[data-line]"); if (!bar) return; const num = !e.openable && stB && stB < tot ? stG : got, den = !e.openable && stB && stB < tot ? stB : tot; bar.style.width = (den ? Math.min(100, num / den * 100) : 0) + "%"; line.textContent = progLine(e); });
        try {
          const r = await k.call(cmd, params), list = await k.call("github.list"), rec = list.find((x) => r && r.path && x.path.join("/") === r.path.join("/")) || list.find((x) => params.path && x.path.join("/") === params.path.join("/")); changed = true; if (rec && k.install) await k.install({ path: rec.path, name: rec.name }).catch(() => {});
          if (my === seq && !dead && rec) mine(rec);
        } catch (e) { if (my === seq && !dead) { P.back.hidden = false; view = "look"; bd.innerHTML = why(e); foot(`<span></span><button type="button" class="rl-b" data-re>${esc(T.again)}</button>`); q("[data-re]").onclick = back; } }
      }
      async function mine(r, fresh) {
        view = "mine"; const my = ++seq; P.back.hidden = false; P.hd.textContent = r.name;
        const bgInit = r.activeTransfer && r.activeTransfer.t !== "done" ? progLine(Object.assign({ openable: true }, r.activeTransfer)) : "";
        bd.innerHTML = head(r.name, from(r.origin)) + facts([[T.ver, r.version], [T.size, size(r.totalBytes)], [T.at, r.origin.commit.slice(0, 12)]]) + `<p data-bg class="rl-num" style="margin:8px 4px 0;color:var(--lt-muted)" role="status" ${bgInit ? "" : "hidden"}>${esc(bgInit)}</p><div data-new></div><div class="rl-wrap" style="margin-top:14px"><button type="button" class="rl-chip" data-ck>${esc(T.again)}</button><button type="button" class="rl-chip" data-rm style="color:var(--lt-danger,#c5221f)">${esc(T.drop)}</button></div>`;
        if (off) off(); off = k.on("github.progress", (e) => { if (my !== seq || dead || !e.path || e.path.join("/") !== r.path.join("/")) return; const el = q("[data-bg]"); if (!el) return; if (e.t === "done" || e.t === "error") { el.hidden = true; el.textContent = ""; return; } el.hidden = false; el.textContent = progLine(e); });
        foot(`<span>${bgInit ? esc(T.openNow) : ""}</span><button type="button" class="rl-b" data-run style="background:var(--lt-text);color:var(--lt-surface)">${esc(T.run)}</button>`); q("[data-run]").onclick = () => go(r); q("[data-ck]").onclick = () => mine(r, true); q("[data-rm]").onclick = () => remove(r);
        const l = await k.call(fresh ? "github.check" : "github.updates", { path: r.path, fresh: !!fresh }).catch((e) => ({ e })); if (my !== seq || dead) return; const n = bd.querySelector("[data-new]"), u = Array.isArray(l) ? l[0] : null;
        if (l.e) { n.innerHTML = why(l.e); return; } if (!u || !u.to || u.to.hash === u.from.hash) { if (fresh) n.innerHTML = `<p class="rl-n" style="padding:12px 4px">✓ ${esc(T.newest)}</p>`; return; }
        const asks = (u.asks || []).join(" · "); n.innerHTML = `<div class="rl-h"><span>${esc((u.from.version || "") + " → " + (u.to.version || u.to.hash.slice(0, 7)))} · ${esc(size(u.changedBytes != null ? u.changedBytes : u.bytes))}</span></div>${asks ? `<p style="margin:0 4px 8px">${esc(T.more)}: <b>${esc(asks)}</b></p>` : ""}<button type="button" class="rl-b rl-w" data-up>${esc(T.up)}</button>`;
        q("[data-up]").onclick = () => work("github.update", { path: r.path, now: true }, r.name, () => mine(r));
      }
      function remove(r) {
        view = "rm"; seq++; bd.innerHTML = head(r.name, "− " + size(r.totalBytes)) + `<label style="display:flex;gap:12px;align-items:center;min-height:52px;padding:0 4px"><input type="checkbox" data-d style="width:22px;height:22px"> ${esc(T.data)}</label>`;
        foot(`<span></span><button type="button" class="rl-b" data-no>${esc(T.keep)}</button><button type="button" class="rl-b" data-yes style="color:var(--lt-danger,#c5221f)">${esc(T.drop)}</button>`); q("[data-no]").onclick = () => mine(r);
        q("[data-yes]").onclick = async (e) => { e.target.disabled = true; try { await k.call("github.remove", { path: r.path, dropData: q("[data-d]").checked }); if (k.uninstall) await k.uninstall(r.path, { del: true, tree: false }).catch(() => {}); changed = true; home(); } catch (x) { bd.innerHTML = why(x); } };
      }
      if (o.repo) look(String(o.repo)); else home();
    });
  }
  window.LT = Object.assign(window.LT || {}, { GitHubPanel: { open } });
  if (window.LT && LT.registerSource) LT.registerSource("core/github-panel.js", __lt_core_github_panel);
})();
