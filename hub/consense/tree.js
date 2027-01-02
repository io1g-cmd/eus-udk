// hub/consense/tree — the line tree: one line is one level, any line may open into more. How a
// thing divides is said by the thing itself (its signed .layer): a game by region, side, season or
// the games inside it; walk into one of those and the lines are that game's own. Places, people and
// round tables all use these same lines. Only lines on screen exist, so a weak phone can hold a
// million of them: plain text, one bar, no canvas.
LT.registerApp("consense/tree", function (kernel, LT, target) {
  const H = 38;
  function make(ctx) {
    const { esc, zh, kit, tx, sheet, fail } = ctx, { big } = kit;
    const T = { all: zh("Everything", "全部", "全部"), more: (n) => zh(n + " lines", "共 " + n + " 行", "共 " + n + " 行"), find: zh("Find", "搜尋", "搜索"), claimed: zh("Says it belongs here", "自稱屬於此處", "自称属于此处"), loose: zh("Not placed", "未歸類", "未归类"), path: zh("Path", "路徑", "路径") };
    const CSS = `<style>
      .lt-t{position:relative;min-width:0}.lt-t .in{position:relative}.lt-t .ln{position:absolute;left:0;right:0;height:${H}px;display:grid;grid-template-columns:auto minmax(0,1fr) minmax(40px,24%) auto;align-items:center;gap:0 8px;width:100%;padding:0 10px 0 0;border:0;border-radius:10px;background:none;text-align:left;overflow:hidden}
      .cs-root .lt-t .ln[aria-current=true]{background:var(--lt-accent-soft)}.lt-t .gd{align-self:stretch;display:block;background:repeating-linear-gradient(90deg,transparent 0 9px,var(--lt-border) 9px 10.500px,transparent 10.500px 18px)}
      .lt-t .tw{display:inline-grid;place-items:center;width:26px;height:${H}px;margin-left:-4px;color:var(--lt-muted);font-size:17px}.lt-t .nm{display:flex;align-items:center;min-width:0;gap:6px}.lt-t .nm b{font-weight:600;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lt-t .nm small{flex:none;font-size:12px;color:var(--lt-muted)}.lt-t .ob{flex:none;width:9px;height:9px;border-radius:3px;background:var(--lt-text);opacity:.75}
      .lt-t .br{position:relative;height:6px;border-radius:3px;background:var(--lt-border);overflow:hidden}.lt-t .br u{position:absolute;inset:0 auto 0 0;border-radius:3px;background:#5b7fd4}.lt-t .br i{position:absolute;inset:0 auto 0 0;background:var(--lt-danger)}.lt-t .n{font-size:13.5px;font-weight:600;min-width:44px;text-align:right}
      .lt-t .fc{position:absolute;left:0;right:0;height:${H}px;display:flex;align-items:center;gap:4px;overflow-x:auto;scrollbar-width:none}.lt-t .fc button{flex:none;height:30px;padding:0 11px;border:0;border-radius:15px;background:none;color:var(--lt-muted);font-size:13.5px;font-weight:600}.cs-root .lt-t .fc button[aria-pressed=true]{background:var(--lt-surface-2);color:var(--lt-text);box-shadow:inset 0 0 0 1px var(--lt-border)}
      .lt-m{display:block;width:100%;height:34px;border:0;background:none;color:var(--lt-muted);font-weight:600;font-size:13.5px}
    </style>`;
    /** Places and tables: the object's own layers; until an object says so, the lines of its path. */
    const bySay = (lens) => async (ref, facet, after, q) => {
      const r = await kernel.call("layer.tree", { ref: ref || undefined, facet, lens, after, q, limit: 200 }).catch(() => null); if (r) return r;
      const at = ref ? ref.replace(/^\//, "").split("/") : [], v = await kernel.call("matter.view", { at, state: "open", limit: 1 });
      return { self: { ref }, facets: [], crumbs: v.crumbs.map((c) => ({ ref: "/" + c.path.join("/"), label: c.label })), total: v.total, late: v.late, kids: v.kids.filter((k) => !q || tx(k.label).toLowerCase().includes(q.toLowerCase())).map((k) => ({ ref: "/" + k.path.join("/"), label: k.label, n: k.n, late: k.late, more: true })), next: null };
    };
    /** o: { source, ref, rows (0 = all), onPick(ref, line), open } — inline it stays short; the whole tree is one press away. */
    function mount(host, o) {
      const box = document.createElement("div"); box.className = "lt-t num"; box.innerHTML = `<div class="in"></div>`; host.appendChild(box);
      const src = o.source || bySay(o.lens || "matter"), node = new Map(), face = new Map(), inn = box.firstChild; let ref = o.ref || "", lines = [], dead = false, gen = 0, q = "";
      const scroller = o.scroll || null;
      async function fetch(r, force) { const f = face.get(r), k = r + "\u0001" + (f || "") + "\u0001" + q; const c = node.get(r); if (!force && c && c.k === k) return c; const v = await src(r, f, null, q || undefined); const x = { k, v, open: true }; node.set(r, x); if (!f && v.facet) { face.set(r, v.facet); x.k = r + "\u0001" + v.facet + "\u0001" + q; } return x; }
      /** Opened lines only, flattened: this list is all that is ever walked when drawing. */
      function flat() {
        const out = [], seen = new Set();
        const walk = (r, d) => {
          const x = node.get(r); if (!x || !x.open || seen.has(r) || d > 40) return; seen.add(r); const v = x.v, top = Math.max(1, ...v.kids.map((k) => k.n || 0));
          if ((v.facets || []).length > 1) out.push({ fc: v.facets, on: v.facet, ref: r, d });
          for (const k of v.kids) { out.push({ k, d, top, open: !!(node.get(k.ref) && node.get(k.ref).open) }); if (node.get(k.ref)) walk(k.ref, d + 1); }
          if (v.loose) out.push({ k: { ref: "", label: T.loose, n: v.loose }, d, top, still: true }); if (v.claimed) out.push({ k: { ref: "", label: T.claimed, n: v.claimed }, d, top, still: true });
          if (v.next) out.push({ next: v.next, ref: r, d });
        };
        walk(o.rows ? ref : "", 0); return out;
      }
      function draw() {
        if (dead) return; lines = flat();
        const cap = o.rows && lines.length > o.rows + 1 ? o.rows : lines.length; box.style.height = ""; inn.style.height = cap * H + "px";
        const y0 = scroller ? Math.max(0, scroller.scrollTop - box.offsetTop) : 0, h = scroller ? scroller.clientHeight : 1e9, a = Math.max(0, Math.floor(y0 / H) - 4), b = Math.min(cap, Math.ceil((y0 + h) / H) + 4);
        inn.innerHTML = lines.slice(a, b).map((l, i) => {
          const y = (a + i) * H, pad = l.d * 18;
          if (l.fc) return `<div class="fc" style="top:${y}px;padding-left:${pad + 8}px">${l.fc.map((f) => `<button type="button" data-fc="${esc(l.ref)}" data-f="${esc(f.id)}" aria-pressed="${f.id === l.on}">${esc(tx(f.label) || T.path)}</button>`).join("")}</div>`;
          if (l.next) return `<button type="button" class="ln" data-nx="${a + i}" style="top:${y}px"><span class="gd" style="width:${pad}px"></span><span class="nm" style="padding-left:12px"><b>+</b></span></button>`;
          const k = l.k, v = Math.sqrt((k.n || 0) / l.top) * 100;
          return `<button type="button" class="ln" data-i="${a + i}" data-p="${esc(k.ref)}" ${l.still ? "disabled" : ""} aria-expanded="${l.open}" aria-current="${!!k.ref && k.ref === ref}" style="top:${y}px" aria-label="${esc(tx(k.label))} ${k.n || 0}"><span style="display:flex;align-self:stretch"><span class="gd" style="width:${pad}px"></span><span class="tw" data-tw>${k.more ? (l.open ? "▾" : "▸") : "·"}</span></span><span class="nm">${k.object ? `<span class="ob"></span>` : ""}<b>${ctx.lab ? ctx.lab(k.ref, tx(k.label)) : esc(tx(k.label))}</b>${k.kind ? `<small>${esc(tx(k.kind))}</small>` : ""}</span><span class="br"><u style="width:${Math.max(2, v)}%"></u>${k.late ? `<i style="width:${Math.max(3, k.late / Math.max(1, k.n) * v)}%"></i>` : ""}</span><span class="n">${big(k.n || 0)}</span></button>`;
        }).join("");
        let m = box.querySelector(".lt-m"); if (cap < lines.length) { if (!m) { m = document.createElement("button"); m.type = "button"; m.className = "lt-m"; box.appendChild(m); m.onclick = whole; } m.textContent = T.more(big(lines.length)); } else if (m) m.remove();
        for (const e of inn.querySelectorAll("[data-fc]")) e.onclick = () => { face.set(e.dataset.fc, e.dataset.f); if (o.onFacet) o.onFacet(e.dataset.fc, e.dataset.f); fetch(e.dataset.fc).then(draw).catch(fail); };
        for (const e of inn.querySelectorAll("[data-i]")) e.onclick = (ev) => { const l = lines[+e.dataset.i], fold = ev.target.closest("[data-tw]") && !o.rows; if (fold && l.open) { node.get(l.k.ref).open = false; return draw(); } if (!fold) { ref = l.k.ref; o.onPick(ref, l.k); } if (l.k.more) fetch(l.k.ref).then((x) => { x.open = true; draw(); }).catch(fail); else draw(); };
        for (const e of inn.querySelectorAll("[data-nx]")) e.onclick = async () => { const l = lines[+e.dataset.nx], x = node.get(l.ref), v = await src(l.ref, face.get(l.ref), l.next, q || undefined).catch(() => null); if (v) { x.v = Object.assign({}, x.v, { kids: x.v.kids.concat(v.kids), next: v.next }); draw(); } };
      }
      /** The whole tree over the screen, opened down to where I am. */
      function whole() {
        const s = sheet(T.all, `<input class="cs-in" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" style="margin-bottom:8px"><div data-x style="min-height:60vh"></div>`, () => t.close());
        const t = mount(s.el.querySelector("[data-x]"), Object.assign({}, o, { rows: 0, ref, scroll: s.el, faces: face, onPick: (r, k) => { ref = r; if (!k.more) s.close(); o.onPick(r, k); } })); let w = 0;
        s.el.querySelector("input").oninput = (e) => { clearTimeout(w); w = setTimeout(() => t.find(e.target.value.trim()), 160); };
      }
      async function show(r, force) {
        const g = ++gen; ref = r || ""; const x = await fetch(ref, force); if (g !== gen || dead) return x && x.v; x.open = true;
        if (!o.rows) { const up = ["", ...(x.v.crumbs || []).map((c) => c.ref)].filter((c) => c !== ref); await Promise.all(up.map((c) => fetch(c, force).then((y) => { y.open = true; }))); if (g !== gen || dead) return x.v; }
        // A line with a single line under it is only a corridor: walk through it.
        for (let y = x, n = 0; n < 6 && y.v.kids.length === 1 && y.v.kids[0].more && !y.v.kids[0].object && !y.v.loose; n++) { const nx = await fetch(y.v.kids[0].ref, force).catch(() => null); if (!nx || g !== gen || dead) break; nx.open = true; y = nx; }
        draw(); return x.v;
      }
      if (o.faces) for (const [k, v] of o.faces) face.set(k, v);
      const on = () => requestAnimationFrame(draw); if (scroller) scroller.addEventListener("scroll", on, { passive: true });
      return { show, draw, facet: (r) => face.get(r || ref), find: (v) => { q = v; node.clear(); return show("").catch(fail); }, refresh: () => { const keep = [...node.keys()].filter((r) => node.get(r).open).slice(0, 40); return Promise.all(keep.map((r) => fetch(r, true).catch(() => {}))).then(draw); }, close() { dead = true; if (scroller) scroller.removeEventListener("scroll", on); } };
    }
    /**
     * Find one realm among any number: what is under my hand first, then a word, then at most seven
     * choices a step, each the question that tells them apart best. o: { at, lens, onPick(at, label) }.
     * Only a real place is ever picked; a side or a season narrows the way and is shown as such.
     */
    function finder(host, o) {
      const F = { find: zh("Find a place or thing", "找地方或東西", "找地方或东西"), rest: zh("others", "其他", "其他"), here: zh("Here", "就這裡", "就这里"), says: zh("says so itself", "自稱", "自称") };
      const pathOf = (r) => String(r || "").split("~")[0].split("/").filter(Boolean), names = new Map(); let ref = o.at && o.at.length ? "/" + o.at.join("/") : "", q = "", gen = 0, dead = false, timer = 0, facet = "";
      host.innerHTML = `<style>.fd{display:grid;gap:8px;min-width:0}.fd-c{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:8px}.fd button.it{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:10px;min-height:54px;padding:7px 10px;border:2px solid transparent;border-radius:16px;background:var(--lt-surface-2,#f7f8fa);text-align:start;overflow:hidden}.fd button.it u{position:absolute;inset:auto auto 0 0;height:3px;background:#5b7fd4;opacity:.7}.fd .it b,.fd .it small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fd .it b{font-size:15px;font-weight:600}.fd .it small{font-size:12.5px;color:var(--lt-muted)}.fd .tl{display:grid;place-items:center;width:34px;height:34px;border-radius:11px;color:#fff;font-weight:650}.fd-r{display:grid;gap:6px}.fd-q{display:flex;gap:6px;align-items:center;overflow-x:auto;scrollbar-width:none}</style><div class="fd"><input class="cs-in" type="search" autocomplete="off" aria-label="${esc(F.find)}" placeholder="${esc(F.find)}"><div data-w></div><div data-o></div></div>`;
      const inp = host.querySelector("input"), W = host.querySelector("[data-w]"), O = host.querySelector("[data-o]");
      const tile = (l, k) => `<span class="tl" style="background:hsl(${kit.hue(k)} 45% 45%)">${esc([...String(l || "?")][0].toUpperCase())}</span>`;
      const item = (x, sub, bar) => `<button type="button" class="it" data-ref="${esc(x.ref)}" data-at="${esc(pathOf(x.ref).join("/"))}">${tile(tx(x.label), x.ref)}<span style="min-width:0"><b>${esc(tx(x.label))}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${bar ? `<u style="width:${Math.max(3, Math.min(100, bar * 100))}%"></u>` : ""}</button>`;
      const say = () => { const at = pathOf(ref); o.onPick(at, names.get("/" + at.join("/")) || at[at.length - 1] || "", ref); };
      const go = (r, l) => { if (l) names.set(r, l); ref = r; q = inp.value = ""; facet = ""; say(); paint().catch(fail); };
      /** Pictures and real names, when they arrive; the shape of the list does not move. */
      const dress = async () => { const bs = [...O.querySelectorAll("[data-ref]")].filter((b) => b.dataset.at && !b.dataset.ref.includes("~")), l = bs.length && ctx.tile ? await kernel.call("able.cards", { paths: bs.map((b) => b.dataset.at.split("/")) }).catch(() => null) : null; if (!l) return; bs.forEach((b, i) => { const c = l[i], t = b.querySelector(".tl"); if (!c || !b.isConnected || !t) return; t.outerHTML = ctx.tile(c, 36); b.querySelector("b").textContent = c.name; }); };
      const wire = () => { dress().catch(() => {}); for (const b of O.querySelectorAll("[data-ref]")) b.onclick = () => go(b.dataset.ref, b.querySelector("b").textContent); };
      async function paint() {
        const g = ++gen;
        if (q) {
          const r = await kernel.call("layer.find", { q, from: ref || undefined, limit: 12 }).catch(() => null); if (g !== gen || dead) return; const l = (r && r.items) || [];
          W.innerHTML = ""; O.className = "fd-r"; O.innerHTML = l.map((x) => { const up = (x.crumbs || []).slice(0, -1).map((c) => tx(c.label)).join(" › "); return item(x, [up, [].concat(x.why || []).includes("claimed") ? F.says : ""].filter(Boolean).join(" · ")); }).join("") || `<p class="cs-note" style="padding:10px 0">—</p>`; wire(); return;
        }
        const [nx, tr] = await Promise.all([kernel.call("layer.next", { ref: ref || undefined, facet: facet || undefined, lens: o.lens }).catch(() => null), kernel.call("layer.tree", { ref: ref || undefined, limit: 7 }).catch(() => null)]); if (g !== gen || dead) return;
        let kids = (nx && nx.choices) || []; if (!kids.length) kids = (tr && tr.kids) || [];
        // Where nothing has been asked yet the index is silent: what I may reach there still counts.
        if (kids.length < 7 && !ref.includes("~")) { const t = await kernel.call("relation.table", { at: pathOf(ref) }).catch(() => null), own = new Set(["contact", "profile", "activity", "key"]), have = new Set(kids.map((k) => k.ref)); if (g !== gen || dead) return; for (const c of (t && t.cols) || []) { const p = [].concat(c.path), r = "/" + p.join("/"); if (p.length > pathOf(ref).length && !(p.length === 1 && own.has(p[0])) && !have.has(r)) kids = kids.concat({ ref: r, label: c.label }); } }
        for (const c of (tr && tr.crumbs) || []) names.set(c.ref, tx(c.label)); const cr = (tr && tr.crumbs) || pathOf(ref).map((x, i, a) => ({ ref: "/" + a.slice(0, i + 1).join("/"), label: x }));
        W.innerHTML = ref ? `<div class="cs-crumb"><button type="button" data-to="" aria-label="${esc(T.all)}">${ctx.ic("back", 18)}</button>${cr.map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-to="${esc(c.ref)}">${ctx.lab ? ctx.lab(c.ref, names.get(c.ref) || tx(c.label)) : esc(names.get(c.ref) || tx(c.label))}</button>`).join("")}</div>` : ""; for (const b of W.querySelectorAll("[data-to]")) b.onclick = () => go(b.dataset.to);
        const fs = ((tr && tr.facets) || []).filter((f) => tx(f.label)), on = (nx && nx.facet) || "";
        O.className = ""; O.innerHTML = (fs.length > 1 ? `<div class="fd-q" style="padding-bottom:8px">${fs.map((f) => `<button type="button" class="cs-chip" data-fa="${esc(f.id)}" aria-pressed="${f.id === on}">${esc(tx(f.label))}</button>`).join("")}</div>` : "") + `<div class="fd-c">${kids.slice(0, 9).map((k) => item(k, k.n ? big(k.n) : "", k.share)).join("")}${nx && nx.rest ? `<button type="button" class="it" data-rest>${tile("…", "rest")}<span><b>${esc(F.rest)}</b><small>${big(nx.rest)}</small></span></button>` : ""}</div>`; wire();
        for (const b of O.querySelectorAll("[data-fa]")) b.onclick = () => { facet = b.dataset.fa; paint().catch(fail); };
        const more = O.querySelector("[data-rest]"); let after = nx && nx.next; if (more) more.onclick = async () => { const m = await kernel.call("layer.next", { ref: ref || undefined, facet: on || undefined, lens: o.lens, limit: 24, after }).catch(() => null); if (g !== gen || !m) return; more.insertAdjacentHTML("beforebegin", (m.choices || []).map((k) => item(k, k.n ? big(k.n) : "", k.share)).join("")); after = m.next; if (after) more.querySelector("small").textContent = big(m.rest || 0); else more.remove(); wire(); };
      }
      inp.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { q = inp.value.trim(); paint().catch(fail); }, 120); };
      inp.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const b = O.querySelector("[data-ref]"); if (b && q) b.click(); else if (inp.value.trim().startsWith("/")) go("/" + pathOf(inp.value.trim()).join("/")); } };
      const p = paint().catch(fail); return { ready: p, set: (at) => { ref = at.length ? "/" + at.join("/") : ""; return paint(); }, name: (r) => names.get(r), close() { dead = true; clearTimeout(timer); } };
    }
    /** One thing out of all there is, for any field that wants one: what is likeliest here stands first (able.choices), a word finds
     *  the rest, and whoever knows the address may still write it. o: { at, op, k, onPick(path, name) } */
    function choose(title, o) {
      const s = ctx.sheet(title, `<div class="fd"><div class="fd-c" data-l></div></div><div data-f style="margin-top:12px"></div>`, null, true), l = s.el.querySelector("[data-l]"), take = (v, n) => { s.close(); o.onPick(v, n); };
      kernel.call("able.choices", { path: o.at || [], t: "path", op: o.op, k: o.k, limit: 6 }).catch(() => []).then((r) => { if (!l.isConnected) return; l.innerHTML = r.map((c, i) => `<button type="button" class="it" data-c="${i}">${ctx.tile(c, 36)}<span style="min-width:0"><b>${esc(c.name)}</b><small>${esc(c.sub || "")}</small></span></button>`).join(""); for (const b of l.querySelectorAll("[data-c]")) b.onclick = () => take(r[+b.dataset.c].v, r[+b.dataset.c].name); });
      let at = [], name = ""; const f = s.el.querySelector("[data-f]"); finder(f, { at: [], lens: "matter", onPick: (p, n) => { at = p; name = n; go.disabled = !p.length; go.textContent = p.length ? zh("Use", "用", "用") + " " + n : zh("Choose", "選擇", "选择"); } });
      f.insertAdjacentHTML("afterend", `<button type="button" class="cs-b p" data-go disabled style="width:100%;margin-top:12px;min-height:52px">${esc(zh("Choose", "選擇", "选择"))}</button>`); const go = s.el.querySelector("[data-go]"); go.onclick = () => take(at, name); return s;
    }
    return { mount, finder, choose, CSS, T, bySay };
  }
  return { title: "Lines", make };
});
