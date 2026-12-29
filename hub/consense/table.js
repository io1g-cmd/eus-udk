// hub/consense/table — round tables. Every realm, from a kitchen to a world, has its own; each
// settles the matters on its agenda by a rule written as data, and its result goes up as one voice
// to the table above. Any level can be opened and counted again by anyone.
LT.registerApp("consense/table", function (kernel, LT, target) {
  let offs = [];
  return {
    title: "Round table",
    async render(host, ctx) {
      const { esc, zh, ic, kit, fail, load, sheet, tx, state } = ctx, { big, face, hue, ago } = kit;
      const T = {
        world: zh("All tables", "所有圓桌", "所有圆桌"), live: zh("Live now", "進行中", "进行中"), open: zh("Open", "開放中", "开放中"), soon: zh("Coming", "將開始", "将开始"), done: zh("Settled", "已定", "已定"), new: zh("Open a table", "開一桌", "开一桌"), title: zh("What it is about", "主題", "主题"), where: zh("Realm", "領域", "领域"), who: zh("Who sits", "誰入座", "谁入座"), rule: zh("Settled by", "怎樣算定", "怎样算定"), days: zh("Open for", "開放多久", "开放多久"), up: zh("Result goes up to", "結果上呈", "结果上呈"),
        rules: { each: zh("Each for themselves", "各人為自己", "各人为自己"), half: zh("More than half", "過半", "过半"), "two-thirds": zh("Two thirds", "三分之二", "三分之二"), all: zh("Everyone", "全體", "全体") }, here: zh("here", "在座", "在座"), items: zh("items", "項", "项"), say: zh("Say something", "說點什麼", "说点什么"), send: zh("Send", "送出", "发送"), close: zh("Sign the result", "簽署結果", "签署结果"), join: zh("Take a seat", "入座", "入座"), none: zh("No table here yet", "這裡還沒有圓桌", "这里还没有圆桌"), below: zh("From below", "下層結果", "下层结果"), left: zh("left", "後結束", "后结束"), add: zh("Open", "開桌", "开桌"), minutes: zh("Result", "結果", "结果"), stands: zh("Settled", "已定", "已定"), need: (n) => zh(n + " more needed", "還差 " + n, "还差 " + n), st: { counted: zh("Counted", "已計入", "已计入"), claimed: zh("Not yet checked: not counted", "未能驗算，未計入", "未能验算，未计入"), contradicting: zh("Contradicts itself: not counted", "前後矛盾，未計入", "前后矛盾，未计入"), missing: zh("No result yet", "未有結果", "未有结果") }, nowhere: zh("Nowhere", "不上呈", "不上呈"),
      };
      const C = (await load("case")).mod.make(ctx), Tr = (await load("tree")).mod.make(ctx);
      host.innerHTML = `${C.CSS}${Tr.CSS}<style>
        .rt{max-width:1180px;margin:0 auto;padding:8px 12px 28px}.rt-top{display:flex;align-items:center;gap:8px}.rt-top .cs-crumb{flex:1}.rt-add{flex:none;display:grid;place-items:center;width:46px;height:46px;border:0;border-radius:15px;background:var(--lt-text)!important;color:var(--lt-surface)!important}
        .rt-kids{margin:4px 0 12px;padding:4px;border-radius:16px;background:var(--lt-surface)}
        .rt h2{font-size:15px;color:var(--lt-muted);font-weight:650;margin:16px 4px 8px}.rt-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
        .rt-c{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;align-items:center;padding:14px;border:0;border-radius:20px;background:var(--lt-surface);text-align:left;min-height:104px}.rt-c b{font-size:17px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.rt-c small{color:var(--lt-muted);font-size:14px}
        .rt-hd{display:flex;gap:16px;align-items:center;margin:4px 4px 14px}.rt-hd h1{font-size:23px;margin:0 0 4px;line-height:1.3;overflow-wrap:anywhere}.rt-2{display:grid;gap:14px}.rt-say{padding:10px 0;border-bottom:1px solid var(--lt-border);overflow-wrap:anywhere}.rt-say b{font-size:14px;color:var(--lt-muted);margin-right:8px}
        .rt-in{display:flex;gap:8px;padding:12px 0}.rt-up{display:flex;align-items:center;gap:10px;padding:12px 14px;border:1.500px dashed var(--lt-border);border-radius:16px;margin:10px 0;width:100%;background:none;text-align:left}.rt-res{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border-radius:16px;background:#0fa59722;color:var(--lt-text);font-weight:650;font-size:14px;margin:0 0 10px}
        .rt form.n{display:grid;gap:14px}.rt-l{display:grid;gap:6px;font-size:14px;color:var(--lt-muted)}
        @media (min-width:900px){.rt{padding:14px 24px 32px}.rt-2{grid-template-columns:minmax(0,1.500fr) minmax(280px,1fr)}.rt-2>aside{background:var(--lt-surface);border-radius:20px;padding:16px 18px;align-self:start}}
      </style><div class="rt"></div>`;
      const box = host.querySelector(".rt"); let at = state.at || [], ref = state.ref || "", lines = null, one = null, gen = 0, alive = true; offs.push(() => { alive = false; if (lines) lines.close(); });

      /** A table seen from above: who sits, how much of the agenda is settled, how it links up. */
      function ring(r, s) {
        const n = Math.max(1, r.items || 1), k = Math.min(n, 24), c = s / 2, seats = Math.min(14, Math.max(3, Math.round(Math.log2((r.of || 3) + 1) * 1.6))), here = Math.round(seats * Math.min(1, (r.here || 0) / Math.max(1, r.of || 1))), h = hue([].concat(r.at || r.path).join("/"));
        const arc = (i) => { const a0 = -Math.PI / 2 + i * 2 * Math.PI / k + 0.05, a1 = -Math.PI / 2 + (i + 1) * 2 * Math.PI / k - 0.05, R = s * 0.27; return `<path d="M${c + Math.cos(a0) * R} ${c + Math.sin(a0) * R}A${R} ${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${c + Math.cos(a1) * R} ${c + Math.sin(a1) * R}" fill="none" stroke="${i < Math.round((r.done || 0) / n * k) ? "#0fa597" : "var(--lt-border)"}" stroke-width="${s * 0.09}"/>`; };
        return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${s * 0.2}" fill="hsl(${h} 45% 50% / .28)"/>${Array.from({ length: k }, (_, i) => arc(i)).join("")}${Array.from({ length: seats }, (_, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / seats; return `<circle cx="${c + Math.cos(a) * s * 0.42}" cy="${c + Math.sin(a) * s * 0.42}" r="${s * 0.05}" fill="${i < Math.max(here, r.here ? 1 : 0) ? "#2fae60" : "var(--lt-border)"}"/>`; }).join("")}<text x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central" font-size="${s * 0.19}" font-weight="650" fill="var(--lt-text)">${r.done || 0}/${n}</text></svg>`;
      }
      const when = (r) => (r.state === "done" ? ago(r.closes) : r.state === "soon" ? ago(2 * Date.now() - r.opens) : r.closes ? ago(2 * Date.now() - r.closes) + " " + T.left : "");
      const crumbs = (list) => `<div class="cs-crumb">${[{ label: T.world }, ...list].map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-n="${i}" data-r="${esc(c.ref || "")}">${esc(tx(c.label))}</button>`).join("")}</div>`;
      const go = (r) => { ref = state.ref = r; at = state.at = /^(\/[^~]*)?$/.test(r) ? r.split("/").filter(Boolean) : at; one = null; paint().catch(fail); };
      const wire = () => { for (const b of box.querySelectorAll("[data-n]")) b.onclick = () => { ref = b.dataset.r || ""; go(ref).catch(fail); }; const a = box.querySelector(".rt-add"); if (a) a.onclick = () => create({ at }); };
      async function paint() {
        const g = ++gen; if (one) return round(g);
        const [list] = await Promise.all([kernel.call("round.list", { at, ref: ref || undefined })]); if (g !== gen || !alive) return;
        const by = (s) => list.filter((r) => r.state === s), sec = (s, l) => { const x = by(s); return x.length ? `<h2>${esc(l)} · ${big(x.length)}</h2><div class="rt-g">${x.slice(0, 60).map((r) => `<button type="button" class="rt-c" data-r="${esc([].concat(r.path).join("\n"))}">${ring(r, 84)}<span style="min-width:0"><b>${esc(tx(r.title))}</b><small>${esc(tx(r.atLabel))}<br><span class="num">● ${big(r.here || 0)}/${big(r.of || 0)}${r.kids ? " · ⑂ " + big(r.kids) : ""} · ${esc(when(r))}</span></small></span></button>`).join("")}</div>` : ""; };
        box.innerHTML = `<div class="rt-top">${crumbs([])}<button type="button" class="rt-add" aria-label="${esc(T.new)}" title="${esc(T.new)}">${ic("plus")}</button></div><div class="rt-kids"></div>${sec("live", T.live) + sec("open", T.open) + sec("soon", T.soon) + sec("done", T.done) || `<p class="cs-note">${esc(T.none)}</p>`}`;
        wire();
        if (lines) lines.close(); lines = Tr.mount(box.querySelector(".rt-kids"), { lens: "round", rows: ctx.wide() ? 8 : 4, onPick: go }); lines.show(ref).then((v) => { if (g !== gen || !alive || !v) return; const c = box.querySelector(".rt-top .cs-crumb"); if (c) { c.outerHTML = crumbs(v.crumbs || []); wire(); } }).catch(() => {});
        for (const b of box.querySelectorAll("[data-r]")) b.onclick = () => { one = b.dataset.r.split("\n"); host.scrollTop = 0; paint().catch(fail); };
      }
      async function round(g) {
        const r = await kernel.call("round.get", { path: one }); if (g !== gen || !alive) return; if (!r) { one = null; return paint(); }
        const typed = (box.querySelector("[data-say]") || {}).value || "";
        box.innerHTML = `<div class="rt-top"><button type="button" class="cs-ib" data-back aria-label="${esc(T.world)}">${ic("back")}</button><span style="flex:1"></span>${r.live ? `<button type="button" class="cs-b" data-join>${ic("mic", 18)} ${esc(T.join)}</button>` : ""}</div><div class="rt-hd">${ring(r, 108)}<div style="min-width:0"><h1>${esc(tx(r.title))}</h1><span style="color:var(--lt-muted)">${esc(tx(r.atLabel))} · ${esc(T.rules[r.rule && r.rule.pass] || (r.rule && r.rule.pass && r.rule.pass.n) || "")} · ${esc(when(r))}</span><div style="display:flex;align-items:center;gap:4px;margin-top:8px">${(r.who || []).slice(0, 8).map((w) => face({ pub: w.pub, name: w.name, online: w.here }, 34)).join("")}<small class="num" style="margin-left:6px">${big(r.here || 0)}/${big(r.of || 0)}</small></div></div></div>
          <div class="rt-2"><section data-ag></section><aside>${r.up ? `<button type="button" class="rt-up" data-up>↑ <span><small>${esc(T.up)}</small><br><b>${esc(tx(r.up.title || r.up.label))}</b></span></button>` : ""}${(r.kids || []).length ? `<h2>${esc(T.below)} · ${big(r.kidsN || r.kids.length)}</h2>${r.kids.slice(0, 12).map((k) => `<button type="button" class="ca-li" data-k="${esc([].concat(k.path).join("\n"))}" style="width:100%;border-width:0 0 1px;background:none;text-align:left">${ring(k, 46)}<span style="min-width:0"><b>${esc(tx(k.title || k.atLabel))}</b><small class="num">${big(k.of || 0)} · ${esc(T.st[k.status] || T.st[k.result ? "counted" : "missing"])}</small></span><b style="${k.status === "contradicting" ? "color:var(--lt-danger)" : k.status === "claimed" ? "opacity:.5" : ""}">${esc(k.status === "contradicting" ? "✕" : k.status === "missing" || k.result === k.status ? "…" : tx(k.result) || "…")}</b></button>`).join("")}` : ""}<h2>${esc(T.say)}</h2>${(r.said || []).slice(-30).map((m) => `<div class="rt-say"><b>${esc(m.name)}</b>${esc(m.text)}</div>`).join("")}<form class="rt-in"><input class="cs-in" data-say aria-label="${esc(T.say)}" placeholder="${esc(T.say)}" value="${esc(typed)}"><button class="cs-ib" aria-label="${esc(T.send)}">${ic("send")}</button></form>${r.mayClose ? `<button type="button" class="cs-b" data-close style="width:100%">${esc(T.close)}</button>` : ""}</aside></div>`;
        const ag = box.querySelector("[data-ag]");
        for (const m of r.agenda) {
          const t = m.tally || {}, x = Object.assign({}, m, { need: { got: t.got, of: t.of, for: t.for, rule: r.rule } }), won = t.passed && m.acts.find((a) => a.id === t.passed), w = document.createElement("div");
          w.innerHTML = won ? `<span class="rt-res">✓ ${esc(T.stands)} · ${esc(tx(won.label))}</span>` : t.need ? `<span class="rt-res" style="background:var(--lt-border)">${esc(T.need(big(t.need)))}</span>` : ""; ag.appendChild(w);
          C.card(w, x, { onDone: () => paint().catch(fail) });
        }
        box.querySelector("[data-back]").onclick = () => { one = null; paint().catch(fail); };
        const q = (n) => box.querySelector(`[data-${n}]`), open = (p) => { one = [].concat(p); host.scrollTop = 0; paint().catch(fail); };
        if (q("up")) q("up").onclick = () => r.up.round && open(r.up.round); for (const b of box.querySelectorAll("[data-k]")) b.onclick = () => open(b.dataset.k.split("\n"));
        if (q("join")) q("join").onclick = () => kernel.call("round.live", { path: one }).catch(fail); if (q("close")) q("close").onclick = () => kernel.call("round.close", { path: one }).then(() => paint()).catch(fail);
        box.querySelector(".rt-in").onsubmit = (e) => { e.preventDefault(); const i = q("say"), v = i.value.trim(); if (!v) return; i.value = ""; kernel.call("round.say", { path: one, text: v }).then(() => paint()).catch((x) => { i.value = v; fail(x); }); };
      }
      async function create(from) {
        const tb = await kernel.call("relation.table", { at: [] }).catch(() => ({ rows: [] })), segs = [].concat(from.at || []), s = sheet(T.new, `<form class="n rt" style="display:grid;gap:14px;padding:0"><label class="rt-l">${esc(T.title)}<input class="cs-in" name="title" required maxlength="160" value="${esc(from.title || "")}"></label><label class="rt-l">${esc(T.where)}<input class="cs-in" name="at" required value="/${esc(segs.join("/"))}"></label><label class="rt-l">${esc(T.who)}<select class="cs-in" name="who">${tb.rows.map((r) => `<option value="${esc(r.tag)}">${esc(tx(r.label))} · ${big(r.n)}</option>`).join("")}</select></label><label class="rt-l">${esc(T.rule)}<select class="cs-in" name="rule">${Object.entries(T.rules).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label><label class="rt-l">${esc(T.days)}<select class="cs-in" name="days"><option value="0.042">1h</option><option value="1">1d</option><option value="7">7d</option><option value="40">40d</option></select></label><label class="rt-l">${esc(T.up)}<select class="cs-in" name="up"><option value="">${esc(T.nowhere)}</option>${segs.slice(0, -1).map((_, i) => `<option>/${esc(segs.slice(0, segs.length - 1 - i).join("/"))}</option>`).join("")}</select></label><button class="cs-b">${esc(T.add)}</button></form>`), f = s.el.querySelector("form"), P = (v) => v.split("/").map((x) => x.trim()).filter(Boolean);
        ctx.fill(f.elements.at, "path").catch(() => {});
        f.onsubmit = async (e) => { e.preventDefault(); const v = f.elements; try { const r = await kernel.call("round.open", { title: v.title.value.trim(), at: P(v.at.value), who: { tag: v.who.value }, rule: { pass: v.rule.value, by: "person" }, opens: Date.now(), closes: Date.now() + v.days.value * 864e5, up: v.up.value ? P(v.up.value) : null, agenda: from.paths || [], pile: from.pile }); s.close(); one = r && r.path; paint().catch(fail); } catch (x) { fail(x); } };
      }
      let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(() => { const a = document.activeElement; if (!(a && box.contains(a) && (a.value || a.closest(".ca-in")))) paint().catch(() => {}); }, 700); };
      offs.push(() => clearTimeout(t), kernel.on("round", soon));
      const from = state.agenda, about = state.about; state.agenda = state.about = null;
      await paint(); if (from) create(from); else if (about) create({ at: about, title: "/" + about.join("/"), paths: [about] });
    },
    unmount() { for (const f of offs) { try { f(); } catch {} } offs = []; },
  };
});
