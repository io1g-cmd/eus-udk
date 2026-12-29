// hub/consense/worth — trust points. The sky, one live number and its line, then each income,
// each flow with the way it took and each mark, as pictures of the same two colours.
LT.registerApp("consense/worth", function (kernel, LT, target) {
  let offs = [];
  return {
    title: "TP",
    async render(host, ctx) {
      const { esc, zh, ic, kit, link, go, fail, load, sheet, hold } = ctx, { fmt, ago, face, IN, OUT } = kit;
      const T = {
        yes: zh("Yes", "是", "是"), no: zh("No", "否", "否"), reply: zh("Reply", "回覆", "回复"), greet: zh("Greet someone and a star appears", "與人握手，就會亮起一顆星", "与人握手，就会亮起一颗星"),
        know: zh("New key", "新鑰匙", "新钥匙"), key: zh("Their new key", "這個人的新鑰匙", "这个人的新钥匙"), day: zh("Grew together", "一起成長", "一起成长"), fee: zh("Passed through me", "經過我", "经过我"),
        word: zh("Sign your word", "簽下約定", "签下约定"), sign: zh("Hold to sign", "按住簽署", "按住签署"), marks: zh("Marks", "標記", "标记"), field: zh("Open the field", "打開星野", "打开星野"),
        said: zh("Lines I sign that contradict each other fade my key. Anyone can check them.", "若我簽下互相矛盾的內容，我的鑰匙就會褪色。任何人都能驗算。", "若我签下互相矛盾的内容，我的钥匙就会褪色。任何人都能验算。"),
      };
      host.innerHTML = `<style>
        .nw{display:grid;grid-template:minmax(300px,46vh) 92px auto/minmax(0,1fr)}
        .nw-sky{position:relative;min-width:0;overflow:hidden}.nw-time{position:relative;min-width:0;border-bottom:1px solid var(--lt-border)}
        .nw-num{position:absolute;left:18px;top:12px;z-index:1;pointer-events:none}.nw-num b{display:block;font-size:44px;line-height:1.05;letter-spacing:-.02em;font-weight:650}.nw-num em{font-style:normal;font-weight:650;font-size:17px}
        .nw-safe{position:absolute;right:10px;top:10px;z-index:1;display:flex;align-items:center;gap:7px;min-height:44px;padding:0 14px;border:1px solid var(--lt-border);border-radius:22px;background:var(--lt-surface);font-weight:650}.nw-safe i{width:9px;height:9px;border-radius:50%;background:#2fae60}
        .nw-span{position:absolute;right:8px;top:2px;display:flex;z-index:1}.nw-span button{min-width:46px;min-height:38px;border:0;border-radius:12px;background:none;font-size:13px;font-weight:650;color:var(--lt-muted)}.cs-root .nw-span button[aria-pressed=true]{color:var(--lt-text)}
        .nw-s{min-width:0;padding:4px 0 16px}
        .nw-r{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0 12px;align-items:center;width:100%;min-height:66px;padding:8px 16px;border:0;border-bottom:1px solid var(--lt-border);background:none;text-align:left}
        .nw-r.hot{background:var(--lt-surface)}.nw-r .m{min-width:0}.nw-r .m b,.nw-r .m span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nw-r .m b{font-weight:600;font-size:15px}.nw-r .m span{color:var(--lt-muted);font-size:14.5px}.nw-r svg.w{display:block;width:100%;max-width:220px;height:22px;margin-top:3px}
        .nw-r .a{text-align:right;font-weight:650;font-size:18px}.nw-r .a small{display:block;font-size:12.5px;font-weight:500;color:var(--lt-muted)}
        .nw-said{display:flex;align-items:center;gap:6px;padding:8px 16px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--lt-border);color:var(--lt-muted)}.nw-said>svg{flex:none;margin-right:6px}.nw-said button{position:relative;flex:none;border:0;padding:0;background:none;height:46px}.nw-said button>i{position:absolute;right:-3px;top:-3px;min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:var(--lt-danger);color:#fff;font:650 11.500px/19px var(--lt-font,sans-serif);text-align:center}
        .nw-2{display:flex;gap:6px}.nw-2 button{width:48px;height:44px;border:1px solid var(--lt-border);border-radius:14px;background:var(--lt-surface-2);display:grid;place-items:center}
        .nw-word{display:flex;align-items:center;gap:14px;width:calc(100% - 24px);margin:12px;min-height:60px;padding:8px 18px;border:1.500px solid ${IN};border-radius:20px;background:var(--lt-surface);font-weight:650;text-align:left}.nw-word span{flex:1}
        .nw-hold{position:relative;width:100%;height:58px;border:0;border-radius:18px;overflow:hidden;background:var(--lt-text)!important;color:var(--lt-surface)!important;font-weight:650;touch-action:none;user-select:none;-webkit-user-select:none}.nw-hold i{position:absolute;inset:0;background:${IN};transform:scaleX(0);transform-origin:left}.nw-hold.hold i{transform:none;transition:transform .65s linear}.nw-hold span{position:relative}
        @media (min-width:900px){.nw{height:100%;grid-template:minmax(0,1fr) 190px/minmax(0,1fr) 400px}.nw-s{grid-column:2;grid-row:1/3;overflow:auto;border-left:1px solid var(--lt-border);background:var(--lt-surface)}.nw-time{border:0;border-top:1px solid var(--lt-border);background:var(--lt-surface-2)}.nw-num{left:26px;top:20px}.nw-num b{font-size:60px}.nw-num em{font-size:20px}.nw-safe{right:18px;top:18px}}
        @media (min-width:900px) and (max-width:1160px){.nw{grid-template-columns:minmax(0,1fr) 330px}}
      </style><div class="nw"><section class="nw-sky" data-e="sky"><div class="nw-num num"><b data-e="free"></b><em data-e="today"></em></div><button type="button" class="nw-safe num" data-e="safe"></button></section>
        <section class="nw-time" data-e="time"><div class="nw-span num">${[["40", 40], ["365", 365], ["120y", 43830]].map(([l, n]) => `<button type="button" data-span="${n}" aria-pressed="${n === 40}">${l}</button>`).join("")}</div></section><section class="nw-s" data-e="s"></section></div>`;
      const $ = (n) => host.querySelector(`[data-e=${n}]`), F = (await load("field")).mod;
      let people = [], view = null, gen = 0, shown = 40, tw = 0;
      const who = (pub) => people.find((p) => p.pub === pub) || { pub, name: String(pub || "").slice(0, 8) };
      const open = (key, talk) => { ctx.state.talk = !!talk; go("people", { pick: key }); };
      const sky = F.sky($("sky"), { kit, name: (b) => who(b.pub).name || b.name || b.tid, onPick: (pub) => pub && open(pub), inset: ctx.wide() ? 0 : 34, spread: ctx.wide() ? 0 : 0.14 });
      const line = F.time($("time"), { kit, slim: false });
      offs.push(() => { gen++; cancelAnimationFrame(tw); sky.close(); line.close(); });
      for (const b of host.querySelectorAll("[data-span]")) b.onclick = () => { line.span(+b.dataset.span); for (const x of host.querySelectorAll("[data-span]")) x.setAttribute("aria-pressed", String(x === b)); };

      /** The number runs to its new value, so an income is seen arriving. */
      let at = null;
      function count(to) {
        cancelAnimationFrame(tw);
        if (at == null || document.documentElement.getAttribute("data-lt-motion") === "reduce" || at === to) { at = to; $("free").textContent = fmt(to); return; }
        const from = at, t0 = performance.now(), step = (t) => { const u = Math.min(1, (t - t0) / 600), e = 1 - (1 - u) ** 3; at = from + (to - from) * e; $("free").textContent = fmt(at); if (u < 1) tw = requestAnimationFrame(step); else at = to; };
        tw = requestAnimationFrame(step);
      }
      /** The way a flow took: it starts wide and each person it passes keeps a little. */
      function way(f) {
        const n = Math.max(1, (f.route || []).length || f.hops || 1), out = f.dir === "out", c = out ? OUT : IN, X = (i) => 6 + 208 * i / n, h = (i) => 7 - 3.5 * (f.fee ? i / n : 0);
        const up = [], dn = []; for (let i = 0; i <= n; i++) { up.push(X(i) + " " + (11 - h(i))); dn.unshift(X(i) + " " + (11 + h(i))); }
        return `<svg class="w" viewBox="0 0 220 22" preserveAspectRatio="xMinYMid meet" role="img" aria-label="${n}"><path d="M${up.concat(dn).join("L")}Z" fill="${c}" opacity="${f.state === "undone" ? 0.18 : 0.75}"/>${Array.from({ length: n - 1 }, (_, i) => `<circle cx="${X(i + 1)}" cy="11" r="4.500" fill="var(--lt-surface)" stroke="var(--lt-text)" stroke-width="1.800"/>`).join("")}<path d="${out ? "M206 5l8 6-8 6" : "M14 5l-8 6 8 6"}" fill="none" stroke="var(--lt-text)" stroke-width="2"/></svg>`;
      }
      /** A day signed together: forty ticks, today's the bright one. */
      const days = (b) => `<svg class="w" viewBox="0 0 220 22" role="img" aria-label="${b ? b.n : ""}">${[...String((b && b.grid) || "").padStart(40, "0").slice(-40)].map((c, i) => `<rect x="${2 + i * 5.4}" y="${i === 39 ? 2 : 6}" width="3.600" height="${i === 39 ? 18 : 10}" rx="1.500" fill="${c === "1" || i === 39 ? IN : "var(--lt-border)"}"/>`).join("")}</svg>`;

      function stream() {
        const hot = [], out = [];
        for (const e of view.echoes) out.push({ ts: e.ts, p: who(e.who), echo: e });
        const seen = new Set();
        for (const f of view.flows) { seen.add(f.id); out.push({ ts: f.ts, p: who(f.pub), pic: way(f), amt: f.amt, dir: f.dir, fee: f.dir === "out" ? f.fee : 0, off: f.state === "undone" }); }
        for (const g of view.gains || []) if (!seen.has(g.id)) out.push({ ts: g.ts, p: who(g.pub), pic: g.kind === "day" ? days(view.bonds.find((b) => b.pub === g.pub)) : way({ dir: "in", hops: 2 }), amt: g.amt, dir: "in", small: g.kind === "fee", label: g.kind === "day" ? T.day : T.fee });
        return { hot: hot.sort((a, b) => b.ts - a.ts), out: out.sort((a, b) => b.ts - a.ts) };
      }
      const row = (q, i) => {
        const nm = `<b>${esc(q.p.name || q.p.tid)}${q.n > 1 ? ` · ${q.n}` : ""}</b>`;
        if (q.act) return `<div class="nw-r hot">${face(q.p, 46)}<span class="m">${nm}<span>${q.faces ? "●".repeat(Math.min(5, q.faces)) + " " + q.faces + " · " : ""}${esc(q.text)}</span></span><span class="nw-2"><button type="button" data-a="${i}:0" aria-label="${esc(T.no)}">${ic("close")}</button><button type="button" data-a="${i}:1" aria-label="${esc(T.yes)}">${ic("yes")}</button></span></div>`;
        if (q.echo) return `<button type="button" class="nw-r" data-x="${esc(q.echo.id)}">${face(Object.assign({}, q.p, { bond: { state: "faded", n: 0 } }), 46)}<span class="m">${nm}<svg class="w" viewBox="0 0 220 22" role="img" aria-label="${esc((q.echo.rule && q.echo.rule.name) || q.echo.kind || "")}"><path d="M4 6H214M4 16H92l8-5 8 10 8-5H214" fill="none" stroke="var(--lt-danger)" stroke-width="2.500"/></svg></span><span class="a" style="color:var(--lt-danger)">◎ ${q.echo.marks || 1}<small>${esc(ago(q.ts))}</small></span></button>`;
        return `<button type="button" class="nw-r num" data-o="${esc(q.p.pub)}"${q.label ? ` title="${esc(q.label)}"` : ""}>${face(q.p, 46)}<span class="m">${nm}${q.pic}</span><span class="a" style="color:${q.dir === "in" ? IN : OUT};${q.off ? "text-decoration:line-through;opacity:.5" : ""}">${q.dir === "in" ? "+" : "−"}${fmt(q.amt, q.small ? 3 : undefined)}<small>${q.fee ? "−" + fmt(q.fee, 3) + " · " : ""}${esc(ago(q.ts))}</small></span></button>`;
      };
      async function tie() { return (await load("tie")).mod; }
      const echo = async (id) => (await tie()).echo(ctx, id, who);
      function safety() {
        const s = sheet(T.marks, view.echoes.map((e) => row({ ts: e.ts, p: who(e.who), echo: e })).join("") || `<p style="text-align:center;font-size:40px;margin:20px;color:${IN}">◎</p>`);
        for (const b of s.el.querySelectorAll("[data-x]")) b.onclick = () => echo(b.dataset.x).catch(fail);
      }
      async function word() {
        const w = await kernel.call("bond.word", {}).catch(() => ({ rules: [] })), r = (w.rules || []).find((x) => !x.signed) || (w.rules || [])[0];
        const s = sheet(T.word, `<svg viewBox="0 0 320 90" width="100%" height="90" aria-hidden="true"><path d="M10 30H310M10 60H130l12-9 12 18 12-9H310" fill="none" stroke="${IN}" stroke-width="4" stroke-linecap="round"/><path d="M130 60l12-9 12 18 12-9" fill="none" stroke="var(--lt-danger)" stroke-width="4"/></svg><p style="font-size:18px;line-height:1.55;margin:8px 0 6px">${esc(T.said)}</p>${r ? `<code style="font-size:12px;color:var(--lt-muted);overflow-wrap:anywhere">/${esc([].concat(r.path).join("/"))} #${esc(String(r.hash).slice(0, 12))}</code>` : ""}<button type="button" class="nw-hold" style="margin-top:18px"><i></i><span>${esc(T.sign)}</span></button>`);
        if (r) hold(s.el.querySelector(".nw-hold"), () => kernel.call("bond.word", { rule: { path: r.path, hash: r.hash }, sign: true }).then(() => { s.close(); paint().catch(fail); }).catch(fail));
      }
      async function paint() {
        const g = ++gen, [v, ppl] = await Promise.all([kernel.call("bond.view"), link.people()]);
        if (g !== gen || !host.isConnected) return;
        view = v; people = ppl.map((p) => Object.assign({}, p, { bond: v.bonds.find((b) => b.pub === p.pub) || null }));
        count(v.free); $("today").textContent = (v.today < 0 ? "−" : "+") + fmt(Math.abs(v.today)); $("today").style.color = v.today < 0 ? OUT : IN;
        line.set(v); sky.set(v);
        const live = v.bonds.filter((b) => b.state === "live").length;
        $("safe").innerHTML = v.echoes.length ? `<span style="color:var(--lt-danger);display:grid">${ic("crack", 18)}</span>${v.echoes.length}` : `<i></i>${live}/${v.bonds.length}`; $("safe").setAttribute("aria-label", T.marks + " " + v.echoes.length); $("safe").onclick = safety;
        const { hot, out } = stream(), all = hot.concat(out.slice(0, shown));
        $("s").innerHTML = (v.word && !v.word.signed ? `<button type="button" class="nw-word">${ic("pen", 26)}<span>${esc(T.word)}</span>${ic("next")}</button>` : "") + (all.map(row).join("") || `<p class="cs-note" style="text-align:center">${esc(T.greet)}</p>`);
        const S = (q) => $("s").querySelectorAll(q);
        for (const b of S(".nw-word")) b.onclick = () => word().catch(fail);
        for (const b of S("[data-o]")) b.onclick = () => open(b.dataset.o, b.dataset.t);
        for (const b of S("[data-x]")) b.onclick = () => echo(b.dataset.x).catch(fail);
        for (const b of S("[data-a]")) b.onclick = async () => { const [i, j] = b.dataset.a.split(":"); b.disabled = true; try { await all[+i].act[+j](); } catch (e) { fail(e); } paint().catch(fail); };
      }
      const scroller = ctx.wide() ? $("s") : host, more = () => { if (view && scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 300 && shown < view.flows.length + (view.gains || []).length) { shown += 40; paint().catch(() => {}); } };
      scroller.addEventListener("scroll", more, { passive: true });
      let t = 0;
      const soon = () => { clearTimeout(t); t = setTimeout(() => paint().catch(() => {}), 150); };
      offs.push(() => { clearTimeout(t); scroller.removeEventListener("scroll", more); }, link.on(soon), kernel.on("bond", (e) => { if (e && e.t === "flow") for (const f of [].concat(e.flow || [])) sky.spark(f); soon(); }));
      await paint();
    },
    unmount() { for (const f of offs) { try { f(); } catch {} } offs = []; },
  };
});
