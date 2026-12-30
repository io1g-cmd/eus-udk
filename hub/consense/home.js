// hub/consense/home — Now: everything on EUS that asks for my word. On top a picture of my world,
// as lines: each line one level, each thing divided the way it says itself. Under it the
// matters, the same ones in one pile, each with the buttons its own program signed. A million
// matters and one are handled the same way: look, press, and if wanted, from now on.
LT.registerApp("consense/home", function (kernel, LT, target) {
  let offs = [];
  return {
    title: "Now",
    async render(host, ctx) {
      const { esc, zh, ic, kit, link, go, fail, load, tx, state } = ctx, { fmt, big, hue, ago } = kit;
      const T = {
        first: zh("Meet your first person", "認識第一個人", "认识第一个人"), hub: zh("See what is in Hub", "看看 Hub 有什麼", "看看 Hub 有什么"),
        world: zh("My world", "我的世界", "我的世界"), open: zh("Waiting", "等我", "等我"), done: zh("My word", "我答過", "我答过"), auto: zh("By my ways", "常規代答", "常规代答"), none: zh("Nothing here asks for your word", "這裡沒有等你的事", "这里没有等你的事"),
        sort: { due: zh("Soonest", "先到期", "先到期"), weight: zh("Weightiest", "最要緊", "最要紧"), size: zh("Largest", "最多", "最多"), new: zh("Newest", "最新", "最新") }, ways: zh("My ways", "我的常規", "我的常规"), drop: zh("Stop", "停用", "停用"), undo: zh("Undo", "復原", "复原"), more: zh("more", "更多", "更多"), find: zh("Find", "搜尋", "搜索"), tp: zh("Trust points", "信任點", "信任点"), answered: zh("answered", "件已答", "件已答"),
      };
      const Se = (await load("sense")).mod.make(ctx), Tr = (await load("tree")).mod.make(ctx), C = (await load("case")).mod.make(ctx, Se), wide = ctx.wide();
      host.innerHTML = `${C.CSS}${Se.CSS}${Tr.CSS}<style>
        .hm{display:grid;grid-template:auto auto auto minmax(0,1fr)/minmax(0,1fr);max-width:100%}
        .hm-top{display:flex;align-items:center;gap:6px;padding:8px 8px 4px 10px;min-width:0}.hm-top .cs-crumb{flex:1}.hm-tp{flex:none;display:flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border:1px solid var(--lt-border);border-radius:22px;background:var(--lt-surface);font-weight:650}.hm-tp em{font-style:normal;color:#0fa597;font-size:13px}
        .hm-w{margin:2px 8px 8px;padding:4px;border-radius:16px;background:var(--lt-surface)}
        .hm-f{padding:0 12px 8px;display:flex;gap:8px;align-items:center;min-width:0}.hm-f .cs-chips{flex:1}.hm-f select{flex:none;min-height:40px;max-width:40%;border:0;background:none;font-weight:600;font-size:15px;color:var(--lt-muted)}
        .hm-l{padding:0 12px 24px;min-width:0}.hm-side,.hm-r{display:none}
        .hm-a{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:center;min-height:62px;padding:8px 14px;border-radius:16px;background:var(--lt-surface);margin-bottom:8px}.hm-a b,.hm-a small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hm-a small{color:var(--lt-muted)}
        @media (min-width:900px){.hm{height:100%;grid-template:auto auto minmax(0,1fr)/310px minmax(0,1fr) minmax(340px,440px)}.hm-top{grid-column:1/4;padding:12px 20px 8px;border-bottom:1px solid var(--lt-border)}.hm-side{display:block;grid-column:1;grid-row:2/4;overflow:auto;border-right:1px solid var(--lt-border);padding:10px 8px}.hm-m{grid-column:2;grid-row:2/4;overflow:auto;min-width:0;padding-top:12px}.hm-m>*{max-width:760px;margin-left:auto;margin-right:auto}.hm-w{display:none}.hm-r{display:block;grid-column:3;grid-row:2/4;overflow:auto;border-left:1px solid var(--lt-border);background:var(--lt-surface);padding:14px 18px}}
        @media (min-width:900px) and (max-width:1220px){.hm{grid-template-columns:260px minmax(0,1fr)}.hm-r{display:none}}
        @media (min-width:900px){.hm.no-r{grid-template-columns:310px minmax(0,1fr)}.hm.no-r .hm-r,.hm.no-s .hm-side{display:none}.hm.no-r .hm-m{grid-column:2/-1}.hm.no-s .hm-m{grid-column-start:1}}
      </style><div class="hm"><header class="hm-top"><div class="cs-crumb" data-e="cr"></div><button type="button" class="hm-tp num" data-e="tp" title="${esc(T.tp)}"></button></header><aside class="hm-side" data-e="side"></aside><div class="hm-m" data-e="m" data-scroll><div class="hm-w" data-e="w"></div><div class="hm-f"><div class="cs-chips" data-e="st"></div><select data-e="so" aria-label="${esc(T.sort.due)}">${Object.entries(T.sort).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></div><section class="hm-l" data-e="l"></section></div><aside class="hm-r" data-e="r" data-scroll></aside></div>`;
      const plain = (r) => (/^(\/[^~]*)?$/.test(r) ? r.split("/").filter(Boolean) : []);
      const $ = (n) => host.querySelector(`[data-e=${n}]`), side = $("r");
      let ref = state.ref || "", at = [], show = "open", sort = "due", view = null, gen = 0, next = null, busy = false, one = null, alive = true;
      offs.push(() => { alive = false; if (one) one.close(); });

      /** My world as lines: each line one level, divided the way that thing says it divides. */
      const lines = Tr.mount(wide ? $("side") : $("w"), { lens: "matter", rows: wide ? 0 : 4, scroll: wide ? $("side") : null, onPick: (r) => walk(r) });
      offs.push(() => lines.close());
      function walk(r) { ref = state.ref = r || ""; $("m").scrollTop = 0; host.scrollTop = 0; paint().catch(fail); }
      async function world(force) {
        const v = await lines.show(ref, force); if (!alive) return v;
        // A home with a few things in it needs no lines above them: the things themselves are the view.
        $("w").style.display = !wide && ((!ref && view.total <= 24) || (!v.kids.length && !(v.facets || []).length)) ? "none" : ""; return v;
      }

      const quiet = () => { const a = document.activeElement; return (a && host.contains(a) && (/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) || a.closest(".ca-in"))) || !!host.querySelector("[data-meet][data-used]"); };
      async function paint(soft) {
        const g = ++gen, [v, b] = await Promise.all([kernel.call("matter.view", { at: plain(ref), ref: ref || undefined, state: show, sort, limit: 20 }), kernel.call("bond.view").catch(() => null)]);
        if (g !== gen || !alive) return;
        view = v; next = v.next; at = v.at || []; state.at = at;
        const w = await world(!!soft).catch(() => null); if (g !== gen || !alive) return;
        if (b) $("tp").innerHTML = `${fmt(b.free)}<em>${b.today < 0 ? "−" : "+"}${fmt(Math.abs(b.today))}</em>`;
        $("cr").innerHTML = [{ ref: "", label: T.world }, ...((w && w.crumbs) || [])].map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-r="${esc(c.ref)}">${esc(tx(c.label))}</button>`).join("");
        for (const x of $("cr").querySelectorAll("button")) x.onclick = () => walk(x.dataset.r); $("cr").scrollLeft = 1e4;
        $("st").innerHTML = [["open", T.open, v.total], ["done", T.done], ["auto", T.auto], ["ways", T.ways]].map(([k, l, n]) => `<button type="button" class="cs-chip" data-k="${k}" aria-pressed="${show === k}">${esc(l)}${n != null && show === "open" ? `<small class="num">${big(n)}</small>` : ""}</button>`).join("");
        for (const x of $("st").children) x.onclick = () => { show = x.dataset.k; paint().catch(fail); };
        // A desk opens only the columns that have something in them.
        const hm = host.querySelector(".hm"); hm.classList.toggle("no-r", show !== "open" || !v.piles.length); hm.classList.toggle("no-s", !ref && !(w && w.kids.length));
        if (soft && quiet()) return;
        $("l").innerHTML = "";
        if (show === "ways") return ways();
        if (show !== "open") return log();
        const known = await ahead(v.piles); if (g !== gen || !alive) return;
        $("l").innerHTML = ""; v.piles.forEach((p, i) => add(p, known[i]));
        // Someone new, with nobody yet: the beginning is a person, not an empty page.
        if (!v.piles.length && !ref && !(await link.people()).some((x) => x.kind === "dm" && !(LT.FOUNDATION && x.pub === LT.FOUNDATION.pub))) { if (g !== gen || !alive) return; $("l").innerHTML = `<div style="max-width:420px;margin:10px auto"><h2 style="font-size:20px;text-align:center;margin:0 0 14px">${esc(T.first)}</h2><div data-meet></div><button type="button" class="cs-b" data-hub style="width:100%;margin-top:12px">${esc(T.hub)}</button></div>`; $("l").querySelector("[data-hub]").onclick = () => kernel.call("shell.open", [["hub", "hub"], {}]).catch(fail); $("l").querySelector("[data-meet]").addEventListener("pointerdown", (e) => { e.currentTarget.dataset.used = 1; }); ctx.meetInto($("l").querySelector("[data-meet]"), (p) => go("people", { pick: p.pub })).catch(fail); }
        else if (!v.piles.length) $("l").innerHTML = `<p class="cs-note" style="text-align:center;padding:48px 16px">${esc(T.none)}</p>`;
        else if (wide && side.offsetWidth) look(v.piles[0]);
      }
      /** On a desk the reasons sit beside the matter; on a phone they open over it. */
      function look(p) {
        if (!wide || side.offsetWidth === 0) return Se.open(p);
        if (one) { one.close(); one = null; } mark(p);
        side.innerHTML = `<b style="display:block;font-size:17px;margin-bottom:12px">${esc(tx((p.one || p).text))}</b><div data-x></div>`; side.scrollTop = 0;
        Se.lens(side.querySelector("[data-x]"), p).catch(fail);
      }
      const mark = (p) => { for (const x of $("l").querySelectorAll(".ca")) x.style.outline = x.dataset.key === p.key ? "2px solid var(--lt-text)" : ""; };
      function openPile(p) {
        if (!wide || side.offsetWidth === 0) return C.list(p, {});
        if (one) one.close();
        mark(p);
        side.innerHTML = `<b style="font-size:17px">${esc(tx(p.one.text))}</b><div class="num" style="color:var(--lt-muted);margin:4px 0 10px">×${big(p.n)}</div><div data-x></div>`; side.scrollTop = 0;
        one = C.list(p, {}, side.querySelector("[data-x]"));
      }
      /** The first cards wait a blink for their numbers; a slow read never holds the screen. */
      const ahead = (ps) => Promise.all(ps.map((p) => Promise.race([Se.read(p), new Promise((r) => setTimeout(r, 200))])));
      function add(p, sense) {
        const el = C.card($("l"), p, { sense, onOpen: openPile, onLook: look, onDone: () => { el.style.transition = "opacity .2s"; el.style.opacity = "0"; setTimeout(() => paint().catch(() => {}), 160); } });
      }
      async function more() {
        if (busy || !next || show !== "open") return; busy = true;
        const v = await kernel.call("matter.view", { at: plain(ref), ref: ref || undefined, state: show, sort, limit: 20, after: next }).catch(() => null);
        if (v && alive) { next = v.next; const known = await ahead(v.piles); if (alive && show === "open") v.piles.forEach((p, i) => add(p, known[i])); } busy = false;
      }
      async function log() {
        const r = await kernel.call("matter.log", { at, auto: show === "auto" }); if (!alive) return;
        $("l").innerHTML = r.items.map((x, i) => `<div class="hm-a">${C.app(x.app, 38)}<span style="min-width:0"><b>${esc(tx(x.text))}</b><small>${esc(tx(x.act))} · <span class="num">${big(x.n)}</span> ${esc(T.answered)} · ${esc(ago(x.ts))}</small></span><button type="button" class="cs-b" data-u="${i}">${esc(T.undo)}</button></div>`).join("") || `<p class="cs-note">—</p>`;
        for (const b of $("l").querySelectorAll("[data-u]")) b.onclick = () => kernel.call("matter.undo", { batch: r.items[+b.dataset.u].batch }).then(() => paint()).catch(fail);
      }
      async function ways() {
        const r = await kernel.call("matter.way", { list: true }); if (!alive) return;
        $("l").innerHTML = r.items.map((w, i) => `<div class="hm-a">${C.app(w.app || { name: w.match.kind }, 38)}<span style="min-width:0"><b>${esc(tx(w.text) || w.match.kind)} → ${esc(tx(w.label) || w.then.act || "")}</b><small>/${esc([].concat(w.match.at).join("/"))} · <span class="num">${big(w.used || 0)}</span> ${esc(T.answered)}</small></span><button type="button" class="cs-b" data-d="${i}">${esc(T.drop)}</button></div>`).join("") || `<p class="cs-note">—</p>`;
        for (const b of $("l").querySelectorAll("[data-d]")) b.onclick = () => kernel.call("matter.way", { drop: r.items[+b.dataset.d].id }).then(() => paint()).catch(fail);
      }
      $("tp").onclick = () => go("worth"); $("so").onchange = () => { sort = $("so").value; paint().catch(fail); };
      const sc = wide ? $("m") : host, on = () => { if (sc.scrollTop + sc.clientHeight > sc.scrollHeight - 500) more(); };
      sc.addEventListener("scroll", on, { passive: true });
      // Arrivals refresh the counts at once; cards under my eyes stay where they are until I move on.
      let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(() => { if (sc.scrollTop < 40) paint(true).catch(() => {}); }, 900); };
      offs.push(() => { clearTimeout(t); sc.removeEventListener("scroll", on); }, kernel.on("matter", soon), kernel.on("bond", soon));
      await paint();
    },
    unmount() { for (const f of offs) { try { f(); } catch {} } offs = []; },
  };
});
