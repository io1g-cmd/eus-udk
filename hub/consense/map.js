// hub/consense/map — ties. Above, everyone as a network that can be walked: groups open into
// smaller groups until there are faces, so a family and a million people are read the same way.
// Below, the policy itself: circles down the side, the places of life across the top (each says itself
// how it divides, so a home, a city of millions and a game are walked alike), what is mine in one column, each square saying who
// sends what to whom and how often. A change shows who gains and who loses before it is signed.
LT.registerApp("consense/map", function (kernel, LT, target) {
  let offs = [];
  const IN = "#0fa597", OUT = "#e07b2a";
  return {
    title: "Ties",
    async render(host, ctx) {
      const { esc, zh, ic, kit, fail, sheet, tx, state, link } = ctx, { big, face, hue, ago } = kit;
      const T = {
        as: { net: zh("Net", "圖", "图"), lines: zh("List", "清單", "清单") }, find: zh("Find anyone", "找任何人", "找任何人"), lens: { circle: zh("Circles", "圈子", "圈子"), intro: zh("Introduced by", "介紹人", "介绍人"), vouch: zh("Known by", "互相認識", "互相认识"), bond: zh("Bonds", "羈絆", "羁绊"), key: zh("Acts for", "授權", "授权"), beyond: zh("Not met yet", "未認識", "未认识") }, reach1: zh("Known by most", "最多人認識", "最多人认识"), nob: zh("When people you trust let you see their circles, whoever they know appears here.", "你信任的人開放圈子給你看，他們認識的人就會在這裡出現。", "你信任的人开放圈子给你看，他们认识的人就会在这里出现。"),
        all: zh("Everyone", "所有人", "所有人"), root: zh("Everything", "全部領域", "全部领域"), enter: zh("Open", "進入", "进入"), none: zh("Nothing", "不往來", "不往来"), s: zh("They read mine", "對方讀我的", "对方读我的"), r: zh("I read theirs", "我讀對方的", "我读对方的"), e: zh("Both ways", "雙向", "双向"), t: zh("Both, and they may introduce others", "雙向，並可引介他人", "双向，并可引介他人"),
        mine: zh("My own data", "我的資料", "我的资料"), rest: zh("more", "其他", "其他"), mix: (a, b) => zh(a + " of " + b + " open", "開放 " + a + "／" + b, "开放 " + a + "／" + b), seek: zh("Find a place or thing", "找地方或東西", "找地方或东西"),
        manage: zh("People and circles", "人與圈子", "人与圈子"),
        net: zh("Network", "關係網", "关系网"), pol: zh("Who may exchange what", "往來權限", "往来权限"), axis: zh("Circle / realm", "圈子／領域", "圈子／领域"), n: zh("People", "人數", "人数"), on: zh("Here now", "在線", "在线"), grp: zh("Groups", "組數", "组数"), top: zh("Largest", "最大一組", "最大一组"), part: zh("Of all", "佔全部", "占全部"), ln: zh("Links", "連繫", "联系"), rl: zh("realms", "領域", "领域"), M: { S: zh("Out", "給出", "给出"), R: zh("In", "讀入", "读入"), E: zh("Both", "雙向", "双向"), T: zh("Both+", "雙向＋引介", "双向＋引介") }, vou: zh("Know them", "人認識", "人认识"),
        facts: zh("Worth seeing", "值得一看", "值得一看"), why: zh("Because", "因為", "因为"), reach: zh("What is open between us", "彼此開放了什麼", "彼此开放了什么"), talk: zh("Bond and talk", "羈絆與對話", "羁绊与对话"),
      };
      const CLOCK = [[15, zh("Live", "即時", "即时")], [60, "1m"], [900, "15m"], [3600, "1h"], [86400, zh("Daily", "每日", "每日")], [604800, zh("Weekly", "每週", "每周")], [2592000, zh("Monthly", "每月", "每月")]];
      const pc = (a, b) => { const v = a / Math.max(1, b) * 100; return (v > 0 && v < 1 ? "<1" : Math.round(v)) + "%"; };
      const LENS = ["circle", "beyond", "vouch", "intro", "bond", "key"];
      const Tr = (await ctx.load("tree")).mod.make(ctx);
      host.innerHTML = `${Tr.CSS}<style>
        .mp{display:grid;grid-template:auto minmax(320px,48vh) auto auto/minmax(0,1fr)}.mp-top{padding:10px 12px 6px;display:grid;gap:6px}
        .mp-find{display:flex;align-items:center;gap:8px;height:46px;padding:0 14px;border-radius:23px;background:var(--lt-surface);border:1px solid var(--lt-border);color:var(--lt-muted)}.mp-find input{flex:1;min-width:0;border:0;outline:0!important;background:none}
        .mp-net{position:relative;overflow:hidden;min-width:0}.mp-net canvas{position:absolute;inset:0;width:100%;height:100%;cursor:pointer}.mp-cr{position:absolute;left:8px;top:0;right:8px;z-index:1}.mp-sum{position:absolute;right:16px;top:8px;z-index:1;font-weight:650;font-size:20px;pointer-events:none}
        .mp-pick{position:absolute;left:10px;right:10px;bottom:10px;z-index:1;display:flex;align-items:center;gap:12px;min-height:60px;padding:6px 8px 6px 14px;border-radius:18px;background:var(--lt-surface);border:1px solid var(--lt-border)}.mp-pick[hidden]{display:none}.mp-pick>span{flex:1;min-width:0}.mp-pick b,.mp-pick small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mp-pick small{color:var(--lt-muted);white-space:normal;line-height:1.35}
        .mp-pol{min-width:0;background:var(--lt-surface);border-top:1px solid var(--lt-border)}.mp-tb{overflow:auto;max-width:100%}.mp-tb table{border-collapse:separate;border-spacing:0}.mp-tb th,.mp-tb td{padding:0;border-bottom:1px solid var(--lt-border)}
        .mp-tb thead th{position:sticky;top:0;z-index:2;background:var(--lt-surface);font-weight:600;font-size:13px}.mp-tb th:first-child{position:sticky;left:0;z-index:3;background:var(--lt-surface);text-align:left}.mp-tb thead button{display:block;width:92px;min-height:48px;padding:4px;border:0;background:none;font-size:13px;line-height:1.2;font-weight:600;overflow-wrap:anywhere}
        .mp-rw{display:flex;align-items:center;gap:8px;width:126px;min-height:54px;padding:4px 8px 4px 14px;border:0;background:none;text-align:left}.mp-rw i{flex:none;width:11px;height:11px;border-radius:50%}.mp-rw span{min-width:0}.mp-rw b,.mp-rw small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14.5px;font-weight:600}.mp-rw small{font-weight:500;font-size:12.5px;color:var(--lt-muted)}.mp tr[aria-selected=true] th,.mp tr[aria-selected=true] td{background:var(--lt-accent-soft)}
        .mp-c{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:92px;height:64px;padding:0;border:0;background:none}.mp-c small{font-size:11.5px;line-height:1.15;color:var(--lt-muted);max-width:88px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;text-align:center}.mp-tt{display:flex;align-items:baseline;gap:10px;padding:12px 14px 0;font-size:17px;font-weight:650}.mp-tt small{font-size:13.5px;font-weight:550;color:var(--lt-muted)}.mp-st{display:flex;gap:20px;padding:2px 16px 0;overflow-x:auto;scrollbar-width:none}.mp-st span{flex:none;font-size:12.5px;color:var(--lt-muted)}.mp-st b{display:block;font-size:17px;font-weight:650;color:var(--lt-text)}.mp-c.up{opacity:.36}
        .mp-lg{position:sticky;left:0;display:grid;grid-template-columns:1fr 1fr;gap:4px 14px;max-width:min(100vw,560px);padding:10px 14px;font-size:13.5px;color:var(--lt-muted)}.mp-lg span{display:flex;align-items:center;gap:8px}
        .mp-h{padding:12px 14px 24px;background:var(--lt-surface)}.mp-h h2{font-size:15px;margin:4px 0 8px;color:var(--lt-muted);font-weight:650}.mp-hs{display:grid;gap:8px}.mp-hs button{display:flex;align-items:center;gap:12px;width:100%;min-height:54px;padding:8px 14px;border:1px solid var(--lt-border);border-radius:16px;background:none;text-align:left}.mp-hs b{font-size:20px;min-width:58px}
        .mp-re{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:center;min-height:58px;width:100%;padding:6px 0;border:0;border-bottom:1px solid var(--lt-border);background:none;text-align:left}.mp-re b,.mp-re small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mp-re small{color:var(--lt-muted)}
        @media (min-width:900px){.mp{height:100%;grid-template:auto minmax(0,1fr) auto/minmax(0,1.050fr) minmax(0,1fr)}.mp-top{grid-column:1;display:flex;flex-wrap:wrap;align-items:center}.mp-find{width:260px}.mp-net{grid-column:1;grid-row:2/4}.mp-pol{grid-column:2;grid-row:1/3;overflow:hidden;display:flex;flex-direction:column;border:0;border-left:1px solid var(--lt-border)}.mp-tb{flex:1}.mp-h{grid-column:2;grid-row:3;max-height:230px;overflow:auto;border-left:1px solid var(--lt-border);border-top:1px solid var(--lt-border)}.mp-hs{grid-template-columns:1fr 1fr}}
      </style><div class="mp"><div class="mp-top"><div class="mp-tt" style="padding:4px 4px 0">${esc(T.net)}</div><label class="mp-find">${ic("find", 20)}<input data-e="q" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" autocomplete="off"></label><div class="cs-chips" data-e="lens"></div><div class="mp-st num" data-e="st" style="padding:4px 4px 0"></div></div>
        <section class="mp-net" data-e="net"><canvas role="img"></canvas><div data-e="ln" hidden style="position:absolute;inset:44px 0 0;overflow:auto;padding:0 6px"></div><button type="button" class="cs-chip" data-e="as" style="position:absolute;right:12px;top:4px;z-index:2"></button><div class="mp-cr cs-crumb" data-e="cr"></div><div class="mp-pick" data-e="pick" hidden></div></section>
        <section class="mp-pol"><div class="mp-tt">${esc(T.pol)}<small class="num" data-e="ps" style="flex:1"></small><button type="button" class="cs-chip" data-e="mg">${esc(T.manage)}</button></div><div class="cs-crumb" data-e="at" style="padding:4px 6px"></div><div class="mp-tb" data-e="tb"></div></section><section class="mp-h" data-e="h"></section></div>`;
      const $ = (n) => host.querySelector(`[data-e=${n}]`), cv = host.querySelector("canvas"), net = $("net");
      let lens = state.lens || "circle", focus = "", at = [], map = null, table = null, spots = [], picked = "", row = "", alive = true, raf = 0, g1 = 0, g2 = 0, anim = 1, animT = 0;
      offs.push(() => { if (tree) tree.close(); alive = false; cancelAnimationFrame(raf); });

      /** The square: out above, in below; filled = everything, hollow = titles; dots = how often. */
      function glyph(c, s, bare) {
        if (!c || !c.mode) return `<svg width="${s || 44}" height="${s || 34}" viewBox="0 0 44 34" aria-hidden="true"><path d="M17 17h10" stroke="var(--lt-border)" stroke-width="2.500" stroke-linecap="round"/></svg>`;
        const out = "SET".includes(c.mode), inn = "RET".includes(c.mode), full = c.body !== "L", f = c.freq <= 60 ? 4 : c.freq <= 3600 ? 3 : c.freq <= 86400 ? 2 : 1;
        const ar = (y, dir, col) => `<path d="${dir > 0 ? `M7 ${y - 4}h20v-3.500l8 7.500-8 7.500V${y + 4}H7z` : `M37 ${y - 4}H17v-3.500l-8 7.500 8 7.500V${y + 4}h20z`}" fill="${full ? col : "none"}" stroke="${col}" stroke-width="1.800" stroke-linejoin="round"/>`;
        return `<svg width="${s || 44}" height="${bare ? 32 : s || 38}" viewBox="0 0 44 ${bare ? 33 : 40}" aria-hidden="true">${out && inn ? `<g transform="translate(0 -1) scale(1 .78)">${ar(11, 1, OUT)}${ar(29, -1, IN)}</g>` : out ? ar(16, 1, OUT) : ar(16, -1, IN)}${c.mode === "T" ? `<circle cx="40" cy="6" r="3.500" fill="#b25fa8"/>` : ""}${bare ? "" : Array.from({ length: f }, (_, i) => `<circle cx="${22 - (f - 1) * 3.500 + i * 7}" cy="36.500" r="2" fill="var(--lt-muted)"/>`).join("")}</svg>`;
      }
      const clock = (f) => (CLOCK.find(([n]) => n >= f) || CLOCK[CLOCK.length - 1])[1], brief = (c) => (!c || !c.mode ? T.none : T.M[c.mode] + (c.mode === "T" ? "" : " · " + clock(c.freq)));
      const say = (c) => (!c || !c.mode ? T.none : { S: T.s, R: T.r, E: T.e, T: T.t }[c.mode]);

      // ---- the network ----
      /** Biggest first, each at the nearest free spot of a spiral: steady for the same data. */
      function pack(nodes, w, h) {
        // Radius grows slowly with size: a family of nine stays readable beside seven hundred thousand.
        const v = (n) => Math.pow(n.size || n.n || 1, 0.42), out = [], sum = nodes.reduce((s, n) => s + v(n), 0) || 1, area = w * h * 0.5, kx = Math.max(0.6, w / h), top = Math.min(w, h) * 0.24;
        const core = nodes.some((n) => n.beyond) ? (n) => (n.beyond ? 1 : 0) : () => 0; // mine in the middle, those I have not met around them
        for (const n of [...nodes].sort((a, b) => core(a) - core(b) || (b.size || b.n || 1) - (a.size || a.n || 1) || (b.n || 1) - (a.n || 1) || (a.id < b.id ? -1 : 1))) {
          const r = Math.max(n.kind === "person" ? 15 : Math.min(22, top), Math.min(top, Math.sqrt(area * v(n) / sum / Math.PI)));
          for (let i = 0; i < 4000; i++) {
            const a = i * 0.45, d = 3.1 * Math.sqrt(i) * 2, x = w / 2 + Math.cos(a) * d * kx, y = h / 2 + 12 + Math.sin(a) * d;
            if (i < 3999 && out.some((o) => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r + (n.kind !== "person" && r < 34 ? 30 : n.beyond || o.n.beyond ? 20 : 9)) ** 2)) continue;
            out.push({ n, x, y, r }); break;
          }
        }
        const s = Math.min(1, ...out.map((o) => Math.min((w / 2 - 8) / (Math.abs(o.x - w / 2) + o.r), (h / 2 - 30) / (Math.abs(o.y - h / 2 - 12) + o.r))));
        for (const o of out) { o.x = w / 2 + (o.x - w / 2) * s; o.y = h / 2 + 12 + (o.y - h / 2 - 12) * s; o.r *= s; }
        return out;
      }
      function draw(t) {
        raf = 0;
        const w = net.clientWidth, h = net.clientHeight, z = Math.min(3, window.devicePixelRatio || 1); if (!w || !h || !map) return;
        if (cv.width !== Math.round(w * z) || cv.height !== Math.round(h * z) || !spots.length) { cv.width = Math.round(w * z); cv.height = Math.round(h * z); spots = pack(map.nodes, w, h); }
        const g = cv.getContext("2d"), css = getComputedStyle(host), C = (n, d) => css.getPropertyValue(n).trim() || d, text = C("--lt-text", "#1c1f24"), card = C("--lt-surface", "#fff"), font = C("--lt-font", "sans-serif"), by = new Map(spots.map((s) => [s.n.id, s]));
        if (anim < 1) { anim = Math.min(1, (t - animT) / 260); }
        const e = 1 - (1 - anim) ** 3;
        g.setTransform(z, 0, 0, z, 0, 0); g.clearRect(0, 0, w, h); g.translate(w / 2, h / 2); g.scale(0.7 + 0.3 * e, 0.7 + 0.3 * e); g.translate(-w / 2, -h / 2); g.globalAlpha = e;
        const wm = Math.max(1, ...map.links.map((l) => l.w || 1)), near = new Set([picked]);
        for (const l of map.links) { if (l.a === picked) near.add(l.b); if (l.b === picked) near.add(l.a); }
        for (const l of map.links) {
          const a = by.get(l.a), b = by.get(l.b); if (!a || !b) continue;
          const on = !picked || l.a === picked || l.b === picked, mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.16, my = (a.y + b.y) / 2 - (b.x - a.x) * 0.16;
          g.globalAlpha = e * (on ? 0.5 : 0.07); g.strokeStyle = C("--lt-muted", "#889"); g.lineWidth = 0.6 + 2.6 * Math.sqrt((l.w || 1) / wm); g.beginPath(); g.moveTo(a.x, a.y); g.quadraticCurveTo(mx, my, b.x, b.y); g.stroke();
        }
        g.textAlign = "center"; g.textBaseline = "middle";
        for (const s of spots) {
          const n = s.n, hh = n.hue != null ? n.hue : hue(n.id), live = n.n ? (n.live || 0) / n.n : 0; g.globalAlpha = e * (picked && !near.has(n.id) ? 0.22 : 1);
          g.fillStyle = card; g.beginPath(); g.arc(s.x, s.y, s.r, 0, 7); g.fill();
          g.fillStyle = `hsl(${hh} 42% 47% / ${n.kind === "person" ? 1 : 0.24})`; g.beginPath(); g.arc(s.x, s.y, s.r, 0, 7); g.fill();
          if (n.kind !== "person") { g.strokeStyle = `hsl(${hh} 42% 47%)`; g.lineWidth = Math.max(2, s.r * 0.08); g.beginPath(); g.arc(s.x, s.y, s.r - g.lineWidth / 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * live); if (live) g.stroke(); }
          else if (n.beyond) { g.lineWidth = 3; g.strokeStyle = C("--lt-border", "#dde"); g.beginPath(); g.arc(s.x, s.y, s.r + 4, 0, 7); g.stroke(); g.strokeStyle = "#0b8f84"; g.beginPath(); g.arc(s.x, s.y, s.r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, n.vouch / Math.max(1, n.of))); g.stroke(); }
          else if (n.live) { g.fillStyle = "#2fae60"; g.beginPath(); g.arc(s.x + s.r * 0.72, s.y + s.r * 0.72, Math.max(3, s.r * 0.22), 0, 7); g.fill(); }
          if (n.id === picked) { g.strokeStyle = text; g.lineWidth = 2.5; g.beginPath(); g.arc(s.x, s.y, s.r + 4, 0, 7); g.stroke(); }
          const lab = tx(n.label), fit = Math.floor(s.r * 2 / 7.2);
          if (n.kind === "person") { g.fillStyle = "#fff"; g.font = `650 ${Math.round(s.r * 0.8)}px ${font}`; g.fillText([...lab][0] || "?", s.x, s.y + 1); if (s.r > 17) { g.fillStyle = text; g.font = `600 11.5px ${font}`; g.fillText([...lab].slice(0, 9).join(""), s.x, s.y + s.r + 9); } }
          else if (s.r <= 34) { g.fillStyle = text; g.font = `600 12px ${font}`; g.lineWidth = 3; g.strokeStyle = C("--lt-bg", "#eef1f4"); const l2 = [...lab].slice(0, 9).join("") + " " + big(n.n); g.strokeText(l2, s.x, s.y + s.r + 9); g.fillText(l2, s.x, s.y + s.r + 9); }
          else { g.fillStyle = text; const f1 = Math.max(12, Math.min(19, s.r * 0.32)); g.font = `650 ${f1}px ${font}`; g.fillText([...lab].slice(0, Math.max(2, Math.floor(fit * 12 / f1 / (/[\u3000-\u9fff]/.test(lab) ? 1.7 : 1)))).join(""), s.x, s.y - (s.r > 26 ? f1 * 0.5 : 0)); if (s.r > 26) { g.font = `600 ${Math.max(11.5, f1 * 0.8)}px ${font}`; g.fillText(big(n.n) + (s.r > 44 ? " · " + pc(n.n, map.total) : ""), s.x, s.y + f1 * 0.75); } }
        }
        // The picked one says how strongly it is tied to each neighbour.
        if (picked) for (const l of map.links) { if (l.a !== picked && l.b !== picked) continue; const a = by.get(l.a), b = by.get(l.b); if (!a || !b) continue; const x = (a.x + b.x) / 2 + (b.y - a.y) * 0.08, y = (a.y + b.y) / 2 - (b.x - a.x) * 0.08; g.globalAlpha = e; g.font = `650 12px ${font}`; g.lineWidth = 4; g.strokeStyle = C("--lt-bg", "#eef1f4"); g.strokeText(big(l.w || 1), x, y); g.fillStyle = text; g.fillText(big(l.w || 1), x, y); }
        g.globalAlpha = 1;
        if (anim < 1) paint();
      }
      // The same people as lines: what the picture shows, for a small or weak screen, and to any depth.
      let tree = null;
      function asLines() {
        const on = state.lines === undefined ? false : state.lines; $("as").textContent = on ? T.as.net : T.as.lines; $("ln").hidden = !on; cv.style.visibility = on ? "hidden" : ""; if (tree) { tree.close(); tree = null; $("ln").innerHTML = ""; } if (!on) return;
        const L = lens; tree = Tr.mount($("ln"), { ref: focus, scroll: $("ln"), source: async (r, _f, _a, q) => { const m = await kernel.call("relation.map", { lens: L, focus: r || undefined, q, limit: 160 }); return { crumbs: m.crumbs.map((c) => ({ ref: c.id, label: c.label })), facets: [], total: m.total, kids: m.nodes.map((n) => ({ ref: n.kind === "person" ? "@" + n.pub : n.id, label: n.label, n: n.n || 1, more: n.kind !== "person" })) }; }, onPick: (r) => { if (r[0] === "@") person(r.slice(1)).catch(fail); else { focus = r; loadMap(1).catch(fail); } } });
        tree.show(focus).catch(fail);
      }
      const paint = () => { if (!raf && alive) raf = requestAnimationFrame(draw); };
      const ro = new ResizeObserver(() => { spots = []; paint(); }), mo = new MutationObserver(paint); ro.observe(net); mo.observe(document.documentElement, { attributes: true }); offs.push(() => { ro.disconnect(); mo.disconnect(); });
      async function loadMap(keep) {
        const g = ++g1, m = await kernel.call("relation.map", { lens, focus: focus || undefined, q: $("q").value.trim() || undefined, limit: lens === "beyond" ? (ctx.wide() ? 48 : 20) : ctx.wide() ? 160 : 70 }); if (g !== g1 || !alive) return;
        map = m; spots = []; picked = ""; anim = document.documentElement.getAttribute("data-lt-motion") === "reduce" ? 1 : 0; animT = performance.now(); pickBar();
        cv.setAttribute("aria-label", m.nodes.slice(0, 12).map((n) => tx(n.label) + " " + (n.n || 1)).join(", "));
        const on = m.nodes.reduce((s, n) => s + (n.live || 0), 0), all = m.nodes.reduce((s, n) => s + (n.n || 1), 0) || 1, met = lens === "beyond", top = met && m.nodes[0], first = m.nodes.reduce((a, n) => ((n.n || 1) > (a ? a.n || 1 : 0) ? n : a), null), sum = met ? [[T.n, big(m.total)], top && top.beyond && [T.reach1, tx(top.label) + " " + big(top.vouch) + "/" + big(m.of)]].filter(Boolean) : [[T.n, big(m.total)], [T.on, big(on) + " · " + Math.round(on / all * 100) + "%"], [T.grp, big(m.nodes.filter((n) => n.kind !== "person").length)], first && first.kind !== "person" && [T.top, tx(first.label) + " " + Math.round((first.n || 1) / all * 100) + "%"]].filter(Boolean);
        $("st").innerHTML = sum.map(([l, v]) => `<span>${esc(l)}<b>${esc(v)}</b></span>`).join("");
        $("cr").innerHTML = [{ id: "", label: T.all }, ...m.crumbs].map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-id="${esc(c.id)}">${esc(tx(c.label))}</button>`).join("");
        for (const b of $("cr").querySelectorAll("button")) b.onclick = () => { focus = b.dataset.id; loadMap().catch(fail); };
        $("lens").innerHTML = LENS.map((l) => `<button type="button" class="cs-chip" data-l="${l}" aria-pressed="${l === lens}">${esc(T.lens[l])}</button>`).join("");
        for (const b of $("lens").children) b.onclick = () => { lens = state.lens = b.dataset.l; focus = ""; loadMap().catch(fail); };
        let nb = net.querySelector("[data-nob]"); if (nb) nb.remove(); if (met && !m.nodes.length) net.insertAdjacentHTML("beforeend", `<p data-nob class="cs-note" style="position:absolute;inset:40% 32px auto;text-align:center">${esc(T.nob)}</p>`);
        paint(); if (!keep) asLines();
      }
      function pickBar() {
        const n = map && map.nodes.find((x) => x.id === picked), el = $("pick"); el.hidden = !n; if (!n) return;
        el.innerHTML = `${n.kind === "person" ? face({ pub: n.pub, name: tx(n.label), online: !!n.live, bond: n.bond }, 44) : `<i style="width:14px;height:14px;border-radius:50%;flex:none;background:hsl(${n.hue != null ? n.hue : hue(n.id)} 42% 47%)"></i>`}<span><b>${esc(tx(n.label))}</b><small class="num">${n.kind === "person" ? esc((n.tags || []).map(tx).join(" · ") || "") + (n.vouch ? " · " + big(n.vouch) + " " + esc(T.vou) : "") : `${esc(T.n)} ${big(n.n)} · ${esc(T.part)} ${pc(n.n, map.total)} · ${esc(T.on)} ${Math.round((n.live || 0) / Math.max(1, n.n) * 100)}% · ${esc(T.ln)} ${big(map.links.reduce((s, l) => s + (l.a === n.id || l.b === n.id ? l.w || 1 : 0), 0))}`}</small></span><button type="button" class="cs-b">${esc(T.enter)}</button>`;
        el.querySelector(".cs-b").onclick = () => enter(n);
      }
      const enter = (n) => { if (n.beyond) relate({ who: { pub: n.pub, tid: n.tid } }).catch(fail); else if (n.kind === "person") person(n.pub).catch(fail); else { focus = n.id; loadMap().catch(fail); } };
      cv.onclick = (e) => {
        const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, s = spots.map((o) => ({ o, d: Math.hypot(o.x - x, o.y - y) - o.r })).sort((a, b) => a.d - b.d)[0], hit = s && s.d < 12 ? s.o.n : null;
        if (hit && hit.id === picked) return enter(hit);
        picked = hit ? hit.id : ""; if (hit && lens === "circle" && hit.kind === "group") { row = hit.id.replace(/^tag:/, ""); marks(); } pickBar(); paint();
      };
      $("mg").onclick = () => relate({}).catch(fail);
      $("as").onclick = () => { state.lines = !state.lines; asLines(); };
      let qt = 0; $("q").oninput = () => { clearTimeout(qt); qt = setTimeout(() => { focus = ""; loadMap().catch(fail); }, 180); }; offs.push(() => clearTimeout(qt));

      // ---- the policy ----
      const cell = (tag, path) => table.cells[tag + "\n" + [].concat(path).join("/")] || null;
      function marks() { for (const r of $("tb").querySelectorAll("tr[data-r]")) r.setAttribute("aria-selected", String(r.dataset.r === row)); }
      const MINE = "~", said = new Map();
      async function loadTable() {
        const g = ++g2, P = await kernel.call("relation.places", { at, limit: ctx.wide() ? 11 : 9 }), q = P.cols.flatMap((c) => c.group || [c.path]), t = q.length ? await kernel.call("relation.table", { paths: q }) : await kernel.call("relation.table", { at }); if (g !== g2 || !alive) return; t.cols = P.cols; table = t;
        for (const c of P.crumbs || []) said.set(c.ref, c.label); for (const c of P.cols) if (c.group) c.label = T.mine;
        for (const c of P.cols) said.set("/" + c.path.join("/"), c.label);
        $("at").innerHTML = [T.root, ...at].map((c, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-n="${i}">${i && ctx.lab ? ctx.lab(at.slice(0, i), tx(said.get("/" + at.slice(0, i).join("/")) || c)) : esc(tx(c))}</button>`).join("") + `<button type="button" data-seek aria-label="${esc(T.seek)}" title="${esc(T.seek)}">${ic("find", 18)}</button>`;
        for (const b of $("at").querySelectorAll("[data-n]")) b.onclick = () => { at = at.slice(0, +b.dataset.n); loadTable().catch(fail); };
        const seek = () => { const s = sheet(T.seek, "<div data-x></div>"), x = s.el.querySelector("[data-x]"); Tr.finder(x, { at, lens: "matter", onPick: (to, l) => { said.set("/" + to.join("/"), l); at = to; loadTable().catch(fail); } }); }; $("at").querySelector("[data-seek]").onclick = seek;
        $("tb").innerHTML = `<table><thead><tr><th style="padding-left:14px;font-size:12.5px;color:var(--lt-muted)">${esc(T.axis)}</th>${t.cols.map((c, i) => `<th scope="col"><button type="button" data-col="${i}" title="${esc(tx(c.label))}">${esc(tx(c.label))}${c.n ? " ›" : ""}${c.wait ? `<small class="num" style="display:block;font-weight:500;color:var(--lt-muted)">${big(c.wait)}</small>` : ""}</button></th>`).join("")}${P.rest ? `<th scope="col"><button type="button" data-rest>${esc(T.rest)}<small class="num" style="display:block;font-weight:500;color:var(--lt-muted)">+${big(P.rest)}</small></button></th>` : ""}</tr></thead><tbody>${t.rows.map((r) => `<tr data-r="${esc(r.tag)}"><th scope="row"><button type="button" class="mp-rw" data-row="${esc(r.tag)}"><i style="background:hsl(${hue("tag:" + r.tag)} 42% 47%)"></i><span><b>${esc(tx(r.label))}</b><small class="num">${big(r.n)}</small></span></button></th>${t.cols.map((c, i) => { if (c.group) { const l = c.group.map((p) => cell(r.tag, p)).filter((y) => y && y.mode); return `<td><button type="button" class="mp-c" data-in="${i}" aria-label="${esc(tx(r.label) + " · " + T.mine + ": " + T.mix(l.length, c.group.length))}">${glyph(l[0], 0, 1)}<small>${esc(l.length ? T.mix(l.length, c.group.length) : T.none)}</small></button></td>`; } const x = cell(r.tag, c.path); return `<td><button type="button" class="mp-c${x && !x.own ? " up" : ""}" data-c="${esc(r.tag)}|${i}" aria-label="${esc(tx(r.label) + " · " + tx(c.label) + ": " + say(x))}">${glyph(x, 0, 1)}<small>${esc(brief(x))}</small></button></td>`; }).join("")}${P.rest ? "<td></td>" : ""}</tr>`).join("")}</tbody></table><div class="mp-lg">${[["S", T.s], ["R", T.r], ["E", T.e], ["T", T.t]].map(([m, l]) => `<span>${glyph({ mode: m, freq: 15, body: "D" }, 34, 1)}${esc(l)}</span>`).join("")}</div>`;
        for (const b of $("tb").querySelectorAll("[data-col]")) b.onclick = () => { const c = t.cols[+b.dataset.col]; if (c.n) { at = [].concat(c.path); loadTable().catch(fail); } };
        for (const b of $("tb").querySelectorAll("[data-in]")) b.onclick = () => { at = [MINE]; loadTable().catch(fail); }; const rs = $("tb").querySelector("[data-rest]"); if (rs) rs.onclick = seek;
        for (const b of $("tb").querySelectorAll("[data-row]")) b.onclick = () => { row = b.dataset.row; marks(); if (lens !== "circle" || focus) { lens = "circle"; focus = ""; loadMap().then(() => { picked = "tag:" + row; pickBar(); paint(); }).catch(fail); } else { picked = "tag:" + row; pickBar(); paint(); } };
        for (const b of $("tb").querySelectorAll("[data-c]")) b.onclick = () => { const [tag, i] = b.dataset.c.split("|"); edit(t.rows.find((r) => r.tag === tag), t.cols[+i]); };
        $("ps").textContent = big(t.rows.length) + " × " + big(t.cols.length);
        marks();
      }
      /** One square, a circle or a person: the system's own panel does the choosing and the signing. */
      const relate = (o) => kernel.call("relation.open", o).then((r) => { if (r && r.changed) return Promise.all([o.who ? link.settle([].concat(o.who).map((x) => x.pub)) : null, refresh()]); });
      const edit = (r, c) => relate({ circle: r.tag, at: [[].concat(c.path)] }).catch(fail);
      // ---- one person: every reach with the one reason that makes it so ----
      async function person(pub) {
        const p = await kernel.call("relation.person", { pub }); if (!alive) return;
        const nm = p.name || p.tid || String(pub).slice(0, 8), s = sheet(nm, `<div style="display:flex;align-items:center;gap:14px;margin-bottom:14px">${face({ pub, name: nm, bond: p.bond }, 64)}<span style="min-width:0"><span style="color:var(--lt-muted)">${esc((p.tags || []).map(ctx.tag).join(" · "))}</span><br><small class="num">● ${(p.vouchers || []).length}/${p.of || 0}${(p.via || []).length ? " · " + esc(p.via.map((v) => tx(v.name || v.tid || v)).join(" › ")) : ""}</small></span></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><button type="button" class="cs-b" data-t>${esc(T.talk)}</button><button type="button" class="cs-b" data-mg>${esc(T.manage)}</button></div><h3 style="font-size:15px;margin:20px 0 4px">${esc(T.reach)}</h3>${(p.reach || []).map((r, i) => `<button type="button" class="mp-re" data-r="${i}"><b>${esc(tx(r.label) || [].concat(r.path).join("/"))}</b>${glyph({ mode: r.they !== "none" && r.me !== "none" ? "E" : r.they !== "none" ? "S" : r.me !== "none" ? "R" : null, freq: r.freq, body: "D" }, 38)}<small>${esc(T.why)} ${esc(tx(r.why.name))} · /${esc([].concat(r.why.at || []).join("/"))}</small></button>`).join("")}`);
        s.el.querySelector("[data-t]").onclick = () => ctx.go("people", { pick: pub });
        const who = { pub, tid: p.tid || "" }; s.el.querySelector("[data-mg]").onclick = () => { s.close(); relate({ who }).catch(fail); };
        for (const b of s.el.querySelectorAll("[data-r]")) b.onclick = () => { s.close(); relate({ who, at: [[].concat(p.reach[+b.dataset.r].path)] }).catch(fail); };
      }
      async function health() {
        const f = await kernel.call("relation.health").catch(() => []); if (!alive) return;
        $("h").innerHTML = f.length ? `<h2>${esc(T.facts)}</h2><div class="mp-hs">${f.map((x, i) => `<button type="button" data-i="${i}"><b class="num">${esc(x.n != null ? big(x.n) : x.v)}</b><span>${esc(tx(x.text))}</span></button>`).join("")}</div>` : "";
        for (const b of $("h").querySelectorAll("[data-i]")) b.onclick = () => { const x = f[+b.dataset.i]; if (x.find) { $("q").value = ""; lens = x.find.lens || "circle"; focus = x.find.focus || ""; loadMap().catch(fail); host.scrollTop = 0; } if (x.at) { at = [].concat(x.at); loadTable().catch(fail); } };
      }
      const refresh = () => Promise.all([loadMap(), loadTable(), health()]);
      let rt = 0; offs.push(kernel.on("relation", () => { clearTimeout(rt); rt = setTimeout(() => refresh().catch(() => {}), 400); }), () => clearTimeout(rt));
      await refresh();
      if (state.pick && /^[0-9a-f]{64}$/.test(state.pick)) person(state.pick).catch(fail);
    },
    unmount() { for (const f of offs) { try { f(); } catch {} } offs = []; },
  };
});
