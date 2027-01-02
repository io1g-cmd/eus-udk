// hub/consense/home — Now: everything on EUS that asks for my word, one matter one line. On top,
// whose matter it is: mine, each circle's places, each program's; on a desk these stand side by side.
// The line says what, where, how many signatures are still missing, and has one thing to press;
// pressed open, it is the whole card its own program signed. A million and one are handled the same.
LT.registerApp("consense/home", function (kernel, LT, target) {
  let offs = [];
  return {
    title: "Now",
    async render(host, ctx) {
      const { esc, zh, ic, kit, link, go, fail, load, tx, state } = ctx, { fmt, big, hue, ago } = kit;
      const T = {
        first: zh("Meet your first person", "認識第一個人", "认识第一个人"), hub: zh("See what is in Hub", "看看 Hub 有什麼", "看看 Hub 有什么"),
        me: zh("Me", "我", "我"), every: zh("All", "全部", "全部"), soon: zh("Now", "現在", "现在"), later: zh("No hurry", "不急", "不急"), world: zh("My world", "我的世界", "我的世界"), open: zh("Waiting", "等我", "等我"), done: zh("My word", "我答過", "我答过"), auto: zh("By my ways", "常規代答", "常规代答"), none: zh("Nothing here asks for your word", "這裡沒有等你的事", "这里没有等你的事"),
        sort: { due: zh("Soonest", "先到期", "先到期"), weight: zh("Weightiest", "最要緊", "最要紧"), size: zh("Largest", "最多", "最多"), new: zh("Newest", "最新", "最新") }, ways: zh("My ways", "我的常規", "我的常规"), drop: zh("Stop", "停用", "停用"), undo: zh("Undo", "復原", "复原"), more: zh("more", "更多", "更多"), find: zh("Find", "搜尋", "搜索"), tp: zh("Trust points", "信任點", "信任点"), answered: zh("answered", "件已答", "件已答"),
      };
      const Se = (await load("sense")).mod.make(ctx), Tr = (await load("tree")).mod.make(ctx), C = (await load("case")).mod.make(ctx, Se), wide = ctx.wide();
      host.innerHTML = `${C.CSS}${Se.CSS}${Tr.CSS}<style>
        .hm{display:grid;grid-template:auto auto auto minmax(0,1fr)/minmax(0,1fr);max-width:100%}
        .hm-top{display:flex;align-items:center;gap:6px;padding:8px 8px 4px 10px;min-width:0}.hm-top .cs-crumb{flex:1}.hm-tp{flex:none;display:flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border:1px solid var(--lt-border);border-radius:22px;background:var(--lt-surface);font-weight:650}.hm-tp em{font-style:normal;color:#0fa597;font-size:13px}
        .hm-w{margin:2px 8px 8px;padding:4px;border-radius:16px;background:var(--lt-surface)}
        .hm-f{padding:0 12px 8px;display:flex;gap:8px;align-items:center;min-width:0}.hm-f .cs-chips{flex:1}.hm-f select{flex:none;min-height:40px;max-width:40%;border:0;background:none;font-weight:600;font-size:15px;color:var(--lt-muted)}
        .hm-l{padding:0 12px 24px;min-width:0}.hm-r{display:none}.hm-l h2{margin:14px 4px 6px;font-size:14px;font-weight:600;color:var(--lt-muted)}.hm-g{border-radius:18px;background:var(--lt-surface);overflow:hidden}
        .hm-s{display:flex;gap:6px;padding:4px 10px 10px;overflow-x:auto;scrollbar-width:none}.cs-root .hm-s button{flex:1 0 auto;min-width:64px;max-width:150px;min-height:54px;padding:5px 12px;border:0;border-bottom:3px solid transparent;border-radius:14px;background:none;font-size:14px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hm-s b{display:block;font-size:18px;font-weight:650;color:var(--lt-text)}.cs-root .hm-s button[aria-pressed=true]{background:var(--lt-surface);border-bottom-color:var(--c,var(--lt-text))}
        .hm-c{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(300px,1fr);gap:12px;overflow-x:auto;align-items:start}.hm-c>section{min-width:0}.cs-root .hm-c header{display:flex;justify-content:space-between;width:100%;padding:12px 6px 8px;border:0;border-top:4px solid var(--c);background:none;font-size:18px;font-weight:650;text-align:start}.hm-c header span{color:var(--lt-muted)}
        .hm-a{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:center;min-height:62px;padding:8px 14px;border-radius:16px;background:var(--lt-surface);margin-bottom:8px}.hm-a b,.hm-a small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hm-a small{color:var(--lt-muted)}
        @media (min-width:900px){.hm{height:100%;grid-template:auto minmax(0,1fr)/minmax(0,1fr) minmax(340px,420px)}.hm-top{grid-column:1/3;padding:12px 20px 8px;border-bottom:1px solid var(--lt-border)}.hm-m{grid-column:1;grid-row:2;overflow:auto;min-width:0;padding:10px 8px 0}.hm-m.one>*{max-width:760px;margin-left:auto;margin-right:auto}.hm-r{display:block;grid-column:2;grid-row:2;overflow:auto;border-left:1px solid var(--lt-border);background:var(--lt-surface);padding:14px 18px}.hm.no-r .hm-r{display:none}.hm.no-r .hm-m{grid-column:1/3}}
        @media (min-width:900px) and (max-width:1220px){.hm{grid-template-columns:minmax(0,1fr)}.hm .hm-m,.hm .hm-top{grid-column:1}.hm-r{display:none}}
        @media (min-width:900px){.hm.no-r{grid-template-columns:310px minmax(0,1fr)}.hm.no-r .hm-r,.hm.no-s .hm-side{display:none}.hm.no-r .hm-m{grid-column:2/-1}.hm.no-s .hm-m{grid-column-start:1}}
      </style><div class="hm"><header class="hm-top"><div class="cs-crumb" data-e="cr"></div><button type="button" class="hm-tp num" data-e="tp" title="${esc(T.tp)}"></button></header><div class="hm-m one" data-e="m" data-scroll><nav class="hm-s num" data-e="si"></nav><div class="hm-w" data-e="w"></div><div class="hm-f"><div class="cs-chips" data-e="st"></div><select data-e="so" aria-label="${esc(T.sort.due)}">${Object.entries(T.sort).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></div><section class="hm-l" data-e="l"></section></div><aside class="hm-r" data-e="r" data-scroll></aside></div>`;
      const plain = (r) => (/^(\/[^~]*)?$/.test(r) ? r.split("/").filter(Boolean) : []);
      const $ = (n) => host.querySelector(`[data-e=${n}]`), side = $("r");
      let ref = state.ref || "", part = state.side || "", parts = [], tree = false, at = [], show = "open", sort = "due", view = null, gen = 0, next = null, busy = false, one = null, alive = true;
      offs.push(() => { alive = false; if (one) one.close(); });

      /** My world as lines: each line one level, divided the way that thing says it divides. */
      const lines = Tr.mount($("w"), { lens: "matter", rows: wide ? 12 : 6, onPick: (r) => walk(r) });
      offs.push(() => lines.close());
      function walk(r) { ref = state.ref = r || ""; $("m").scrollTop = 0; host.scrollTop = 0; paint().catch(fail); }
      async function world(force) {
        const v = await lines.show(ref, force); if (!alive) return v;
        // Places are walked when asked for: pressing where I am unfolds them.
        $("w").style.display = (tree || ref) && (v.kids.length || (v.facets || []).length) ? "" : "none"; return v;
      }

      const quiet = () => { const a = document.activeElement; return (a && host.contains(a) && (/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) || a.closest(".ca-in"))) || !!host.querySelector("[data-meet][data-used],.hold"); }; // a button being held is never taken from under the thumb
      async function paint(soft) {
        const g = ++gen, [v, b, sd] = await Promise.all([kernel.call("matter.view", { at: plain(ref), ref: ref || undefined, side: (!ref && part) || undefined, state: show, sort, limit: 20 }), kernel.call("bond.view").catch(() => null), kernel.call("matter.sides", { state: "open" }).catch(() => [])]);
        if (g !== gen || !alive) return;
        view = v; next = v.next; at = v.at || []; state.at = at; parts = sd || []; const all = parts.reduce((q, x) => q + x.n, 0);
        $("si").style.display = !ref && parts.length > 1 ? "" : "none"; $("si").innerHTML = [{ id: "", n: all }, ...parts].map((x) => `<button type="button" data-s="${esc(x.id)}" style="--c:${x.id ? tone(x.id) : "var(--lt-text)"}" aria-pressed="${part === x.id}">${esc(x.id ? name(x) : T.every)}<b>${big(x.n)}</b></button>`).join("");
        for (const x of $("si").children) x.onclick = () => { part = state.side = x.dataset.s; paint().catch(fail); };
        const w = await world(!!soft).catch(() => null); if (g !== gen || !alive) return;
        if (b) $("tp").innerHTML = `${fmt(b.free)}<em>${b.today < 0 ? "−" : "+"}${fmt(Math.abs(b.today))}</em>`;
        $("cr").innerHTML = [{ ref: "", label: T.world }, ...((w && w.crumbs) || [])].map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-r="${esc(c.ref)}">${ctx.lab ? ctx.lab(c.ref, tx(c.label)) : esc(tx(c.label))}</button>`).join("");
        for (const x of $("cr").querySelectorAll("button")) x.onclick = () => { const r = x.dataset.r; if (r === ref) { tree = !tree; world().catch(fail); } else walk(r); }; $("cr").scrollLeft = 1e4;
        $("st").innerHTML = [["open", T.open, v.total], ["done", T.done], ["auto", T.auto], ["ways", T.ways]].map(([k, l, n]) => `<button type="button" class="cs-chip" data-k="${k}" aria-pressed="${show === k}">${esc(l)}${n != null && show === "open" ? `<small class="num">${big(n)}</small>` : ""}</button>`).join("");
        for (const x of $("st").children) x.onclick = () => { show = x.dataset.k; paint().catch(fail); };
        // A desk opens only the columns that have something in them.
        const hm = host.querySelector(".hm"), cols = wide && show === "open" && !ref && !part && parts.length > 1; hm.classList.toggle("no-r", show !== "open" || !v.piles.length); $("m").classList.toggle("one", !cols);
        if (soft && quiet()) return;
        if (!soft || show !== "open") $("l").innerHTML = "";
        if (show === "ways") return ways();
        if (show !== "open") return log();
        const known = await ahead(v.piles); if (g !== gen || !alive || (soft && quiet())) return;
        $("l").innerHTML = ""; last = null; if (cols) await columns(g); else v.piles.forEach((p, i) => add(p, known[i])); if (g !== gen || !alive) return;
        // Someone new, with nobody yet: the beginning is a person, not an empty page.
        if (!v.piles.length && !ref && !(await link.people()).some((x) => x.kind === "dm" && !(LT.FOUNDATION && x.pub === LT.FOUNDATION.pub))) { if (g !== gen || !alive) return; $("l").innerHTML = `<div style="max-width:420px;margin:10px auto"><h2 style="font-size:20px;text-align:center;margin:0 0 14px">${esc(T.first)}</h2><div data-meet></div><button type="button" class="cs-b" data-hub style="width:100%;margin-top:12px">${esc(T.hub)}</button></div>`; $("l").querySelector("[data-hub]").onclick = () => kernel.call("shell.open", [["hub", "hub"], {}]).catch(fail); $("l").querySelector("[data-meet]").addEventListener("pointerdown", (e) => { e.currentTarget.dataset.used = 1; }); ctx.meetInto($("l").querySelector("[data-meet]"), (p) => go("people", { pick: p.pub })).catch(fail); }
        else if (!v.piles.length) $("l").innerHTML = `<p class="cs-note" style="text-align:center;padding:48px 16px">${esc(T.none)}</p>`;
        else if (wide && side.offsetWidth) openOne(v.piles[0]);
      }
      const name = (x) => (x.id === "me" ? T.me : x.tag ? ctx.tag(x.tag) : tx((x.app || {}).name) || x.id.slice(4)), tone = (id) => (id === "me" ? "#3d5afe" : `hsl(${hue(id)} 48% 44%)`), hot = (p) => { const d = p.due || (p.one || p).due; return !!p.late || (!!d && d - Date.now() < 864e5); };
      let last = null;
      /** On a desk: whose matters they are, side by side. */
      async function columns(g) {
        const got = await Promise.all(parts.slice(0, 12).map((x) => kernel.call("matter.view", { at: [], side: x.id, state: show, sort, limit: 12 }).catch(() => ({ piles: [] })))); if (g !== gen || !alive) return;
        next = null; $("l").innerHTML = `<div class="hm-c">${parts.slice(0, 12).map((x, i) => `<section style="--c:${tone(x.id)}"><button type="button" data-c="${esc(x.id)}" style="display:contents"><header>${esc(name(x))}<span class="num">${big(x.n)}</span></header></button><div class="hm-g" data-i="${i}"></div></section>`).join("")}</div>`;
        for (const b of $("l").querySelectorAll("[data-c]")) b.onclick = () => { part = state.side = b.dataset.c; paint().catch(fail); };
        got.forEach((v, i) => { const at2 = $("l").querySelector(`[data-i="${i}"]`); for (const p of v.piles) put(at2, p); });
      }
      const mark = (p) => { for (const x of $("l").querySelectorAll(".ca")) x.classList.toggle("on", x.dataset.key === p.key); };
      function openPile(p) {
        if (!wide || side.offsetWidth === 0) return C.list(p, {});
        if (one) one.close();
        mark(p);
        side.innerHTML = `<b style="font-size:17px">${esc(tx(p.one.text))}</b><div class="num" style="color:var(--lt-muted);margin:4px 0 10px">×${big(p.n)}</div><div data-x></div>`; side.scrollTop = 0;
        one = C.list(p, {}, side.querySelector("[data-x]"));
      }
      /** The first cards wait a blink for their numbers; a slow read never holds the screen. */
      const ahead = (ps) => Promise.all(ps.map((p) => Promise.race([Se.read(p), new Promise((r) => setTimeout(r, 200))])));
      const gone = (el) => () => { if (el) { el.style.transition = "opacity .2s"; el.style.opacity = "0"; } setTimeout(() => paint().catch(() => {}), 160); };
      function put(at2, p, sense) { const el = C.row(at2, p, { sense, tone: `hsl(${hue(String([].concat(p.at || (p.one || p).at || [])[0] || ""))} 48% 44%)`, onOpen: openOne, onDone: (r) => gone(el)(r) }); return el; }
      /** In order of time there are two heaps, now and no hurry; in any other order there is one. */
      function add(p, sense) {
        const k = sort !== "due" ? "" : hot(p) ? T.soon : T.later; if (!last || last.k !== k) { $("l").insertAdjacentHTML("beforeend", `${k ? `<h2>${esc(k)}</h2>` : ""}<div class="hm-g"></div>`); last = { k, el: $("l").lastElementChild }; } put(last.el, p, sense);
      }
      /** The whole matter: beside the list on a desk, over it on a phone. */
      function openOne(p) {
        const desk = wide && side.offsetWidth, s = desk ? null : ctx.sheet(tx(p.atLabel) || [].concat((p.one || p).at || []).slice(-1)[0] || "", "<div data-x></div>"), at2 = desk ? side : s.el.querySelector("[data-x]"); if (desk) { if (one) { one.close(); one = null; } mark(p); side.innerHTML = ""; side.scrollTop = 0; }
        C.card(at2, p, { onOpen: openPile, onLook: (q) => Se.open(q), onDone: () => { if (s) s.close(); gone()(); } });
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
        $("l").innerHTML = r.items.map((w, i) => `<div class="hm-a">${C.app(w.app || { name: w.match.kind }, 38)}<span style="min-width:0"><b>${esc(tx(w.text) || w.match.kind)} → ${esc(tx(w.label) || w.then.act || "")}</b><small>${ctx.lab ? ctx.lab(w.match.at, "") : esc([].concat(w.match.at).slice(-1)[0] || "")} · <span class="num">${big(w.used || 0)}</span> ${esc(T.answered)}</small></span><button type="button" class="cs-b" data-d="${i}">${esc(T.drop)}</button></div>`).join("") || `<p class="cs-note">—</p>`;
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
