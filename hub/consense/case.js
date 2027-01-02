// hub/consense/case — one matter, or a pile of the same ones, drawn from its own data. Any
// program or device passes through here: the words, the facts and the buttons are what it signed,
// never something this file knows about. An answer is my signed word on
// the matter; it can stand for this one, for the whole pile, or as a way for what comes later.
LT.registerApp("consense/case", function (kernel, LT, target) {
  const RULES = { each: [1, 1], half: [1, 2], "two-thirds": [2, 3], all: [1, 1] };
  function make(ctx, Se) {
    const { esc, zh, ic, kit, sheet, fail, tx } = ctx, { fmt, ago, face, big, hue } = kit;
    const T = {
      need: (n) => zh(n + " more needed", "還差 " + n, "还差 " + n), see: zh("Look", "看", "看"), all: (n) => zh("Show " + n, "展開 " + n, "展开 " + n), way: zh("Set a way", "定常規", "定常规"), talk: zh("Discuss", "討論", "讨论"), look: zh("Look closer", "細看", "细看"), hop: zh("Reached", "連繫", "联系"), hops: { 0: zh("Any", "不限", "不限"), 1: zh("My people", "我的人", "我的人"), 2: zh("Up to introduced", "至經介紹", "至经介绍"), 3: zh("Up to 3 steps", "至三層", "至三层") }, five: zh("5+ people", "5 人起", "5 人起"), share: zh("Trust share", "信任佔比", "信任占比"), like: zh("Like me", "像我", "像我"), cap: zh("At most", "上限", "上限"), day: zh("a day", "每日", "每日"), shown: zh("Covered: press to see", "已遮蓋，按下查看", "已遮盖，按下查看"), round: zh("Round table", "交圓桌", "交圆桌"), pass: zh("Hand over", "交給", "交给"), ok: zh("Confirm", "確定", "确定"),
      undo: zh("Undo", "復原", "复原"), done: (n) => zh(n + " answered", "已答覆 " + n + " 件", "已答复 " + n + " 件"), know: (n) => zh(n + " I trust know them", n + " 個我信任的人認識", n + " 个我信任的人认识"), stranger: zh("No one I know", "沒有我認識的人", "没有我认识的人"),
      where: zh("Where", "範圍", "范围"), whom: zh("From", "對象", "对象"), when: zh("When", "條件", "条件"), then: zh("Then", "就", "就"), until: zh("Until", "期限", "期限"), any: zh("Anyone", "任何人", "任何人"), all2: zh("Always", "任何情況", "任何情况"), hold: zh("Hold: answers all of them", "按住：一次答覆全部", "按住：一次答复全部"), ever: zh("No end", "不設期限", "不设期限"), keep: zh("Keep this way", "定為常規", "定为常规"),
      past: (n, m) => zh(`Before: ${n} like this, ${m} answered this way`, `以前：${n} 件符合，${m} 件是這樣答`, `以前：${n} 件符合，${m} 件是这样答`), now: (n) => zh(`Now: ${n} are answered at once`, `現在：${n} 件會立即這樣答`, `现在：${n} 件会立即这样答`), about: zh("about ", "約 ", "约 "), left: zh("left", "後到期", "后到期"), late: zh("late", "已過期", "已过期"), one: zh("One by one", "逐件", "逐件"),
    };
    const count = (n) => (n > 1 ? " · " + big(n) : "");
    const val = (f, v) => {
      if (v == null) return "—";
      if (typeof v === "string" && /^[0-9a-f]{40,}$/.test(v)) return v.slice(0, 10) + "…";
      if (f.t === "image") return T.shown; if (f.t === "tp") return fmt(v) + " TP"; if (f.t === "time") return ago(v); if (f.t === "path") return "/" + [].concat(v).join("/").replace(/^\/+/, ""); if (f.t === "bool") return v ? "✓" : "✕";
      if (f.t === "num") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }) + (f.u ? " " + tx(f.u) : ""); return tx(v);
    };
    const show = (f, v) => (f.t === "path" && v && ctx.lab ? ctx.lab(Array.isArray(v) ? v : String(v), "") : esc(val(f, v)));
    /** A fact as a person reads it: its name, its value, and what it was before when it changes. */
    const fact = (f) => {
      const was = f.was !== undefined, num = f.t === "num" || f.t === "tp", up = was && num && f.v > f.was, top = was && num ? Math.max(Math.abs(f.v), Math.abs(f.was)) || 1 : 1;
      if (f.t === "image") return `<div class="ca-f d"><small>${esc(tx(f.k))}</small><button type="button" class="ca-im" data-im="${esc([].concat(f.v).join("\n"))}">${esc(T.shown)}</button></div>`;
      return `<div class="ca-f${was ? " d" : ""}"><small>${esc(tx(f.k))}</small><b class="num">${was ? `<s>${show(f, f.was)}</s> ${num ? (up ? "↗" : "↘") : "→"} ` : ""}${show(f, f.v)}</b>${was && num ? `<span class="ca-b"><i style="width:${Math.abs(f.was) / top * 100}%"></i><i style="width:${Math.abs(f.v) / top * 100}%"></i></span>` : ""}</div>`;
    };
    const app = (a, s) => `<span class="ca-app" style="width:${s || 34}px;height:${s || 34}px;background:hsl(${hue([].concat(a.path || a.name).join("/"))} 45% 42%)">${a.icon && /^<svg/.test(a.icon) ? a.icon : esc([...String(tx(a.name) || "?")][0].toUpperCase())}</span>`;
    const due = (t) => { if (!t) return ""; const d = t - Date.now(); return `<span class="ca-due${d < 36e5 ? " hot" : ""}">${d < 0 ? esc(T.late) : esc(ago(Date.now() - d)) + " " + esc(T.left)}</span>`; };
    /** How a shared matter stands: each act's share, and the line it has to cross. */
    function tally(m) {
      const n = m.need; if (!n || !n.of) return "";
      const r = n.rule || {}, frac = r.pass && r.pass.n ? r.pass.n / n.of : (RULES[r.pass] || [1, 2]).reduce((a, b) => a / b);
      return `<div class="ca-t"><span class="ca-tb">${m.acts.map((a, i) => `<i style="width:${((n.for || {})[a.id] || 0) / n.of * 100}%;background:${tone(i)}"></i>`).join("")}<u style="left:${Math.min(100, frac * 100)}%"></u></span><small class="num">${big(n.got || 0)} / ${big(n.of)}</small></div>`;
    }
    const tone = (i) => ["#0fa597", "#e07b2a", "#5b7fd4", "#b25fa8", "#8a9a3b"][i % 5];
    /** Every signature that is needed is one seat: filled by people I know, filled by others, or empty. Three or three
     *  hundred million are the same ring, and the number in it is how many are still missing. */
    function ring(m, s, size) {
      const z = size || 46, n = m.need || { of: 1, for: {}, rule: { pass: { n: 1 } } }, r = n.rule || {}, of = Math.max(1, n.of || 1), goal = Math.max(1, n.goal || (r.pass && r.pass.n ? r.pass.n : r.pass === "half" || !RULES[r.pass] ? Math.floor(of / 2) + 1 : Math.ceil(of * RULES[r.pass][0] / RULES[r.pass][1])));
      const lead = Object.entries(n.for || {}).sort((a, b) => b[1] - a[1])[0] || ["", 0], got = Math.min(goal, lead[1]), act = s && (s.acts || []).find((a) => a.id === lead[0]), near = Math.min(got, act ? (act.rings || []).reduce((q, x) => q + (x.hop === 0 || x.hop === 1 ? x.n : 0), 0) : 0), left = goal - got, C = 2 * Math.PI * 19, few = goal <= 12, gap = few && goal > 1 ? 5 : 0;
      const arc = (from, to, c) => `<circle cx="23" cy="23" r="19" fill="none" stroke="${c}" stroke-width="5.500" stroke-dasharray="${Math.max(0, (to - from) / goal * C - gap)} ${C}" stroke-dashoffset="${-(from / goal * C + gap / 2)}" transform="rotate(-90 23 23)"/>`, tone2 = (i) => (i < near ? "#0b8f84" : i < got ? "#aab4bd" : "var(--lt-border)");
      return `<svg class="ca-rg" width="${z}" height="${z}" viewBox="0 0 46 46" role="img" aria-label="${esc(T.need(big(left)))}">${few ? Array.from({ length: goal }, (_, i) => arc(i, i + 1, tone2(i))).join("") : arc(0, goal, "var(--lt-border)") + (got > near ? arc(near, got, "#aab4bd") : "") + (near ? arc(0, near, "#0b8f84") : "")}<text x="23" y="23.500" text-anchor="middle" dominant-baseline="central" font-size="${left > 999 ? 11 : 15}" font-weight="650" fill="var(--lt-text)">${big(left)}</text></svg>`;
    }
    /** Mine alone to answer: who asks, and how near they stand. A whole ring is someone in my circles, a part of it how
     *  many of my people know them, a broken one nobody. Something of my own shows the program that speaks. */
    function asker(m, n) {
      const f = m.from || {}, own = !f.pub || f.pub === kernel.id.pubHex, near = (f.tags || []).length > 0, part = near ? 1 : Math.min(0.85, Math.log2(1 + (f.vouch || 0)) / 4), C = 2 * Math.PI * 21, say = own ? tx((m.app || {}).name) : near ? f.tags.map(ctx.tag).join(" · ") : f.vouch ? T.know(f.vouch) : T.stranger;
      return `<span class="ca-rg" role="img" title="${esc(say)}" aria-label="${esc(say)}" style="position:relative;display:grid;place-items:center;width:46px;height:46px">${own ? app(m.app, 38) : face({ pub: f.pub, name: tx(f.name) || f.tid }, 36) + `<svg width="46" height="46" viewBox="0 0 46 46" style="position:absolute;inset:0" aria-hidden="true"><circle cx="23" cy="23" r="21" fill="none" stroke="${part ? "var(--lt-border)" : "#aab4bd"}" stroke-width="2.500" ${part ? "" : 'stroke-dasharray="3 4"'}/>${part ? `<circle cx="23" cy="23" r="21" fill="none" stroke="#0b8f84" stroke-width="3" stroke-dasharray="${part * C} ${C}" transform="rotate(-90 23 23)"/>` : ""}</svg>`}</span>`;
    }
    /** One matter, one line: its ring, what, where, until when, and the one thing to press. Weighty ones open first. */
    function row(host, p, o) {
      const m = p.one || p, a = (m.acts || [])[0], n = p.n || 1, look = !a || (p.weight || m.weight || 0) >= 2 || (a.takes || []).length || p.same === false, el = document.createElement("article"), f = m.from || {}, mine = m.mine && m.mine.act, sel = p.key ? { pile: p.key } : { paths: [m.path] };
      el.className = "ca rw"; el.dataset.key = p.key || m.id;
      el.innerHTML = `<button type="button" class="rw-o" data-open><span data-rg>${m.need && (m.need.of || 1) > 1 ? ring(m, o.sense) : asker(m, n)}</span><span class="rw-t"><b>${esc(tx(m.text))}${n > 1 ? ` <span class="num">× ${big(n)}</span>` : ""}</b><small><i style="background:${o.tone || "var(--lt-muted)"}"></i>${[(m.at || []).length && ctx.lab ? ctx.lab(m.at, tx(p.atLabel)) : esc(tx(p.atLabel) || [].concat(m.at || []).slice(-1)[0] || tx((m.app || {}).name)), n > 1 || f.pub === kernel.id.pubHex ? "" : esc((tx(f.name) || f.tid || "").split("@")[0])].filter(Boolean).join(" · ")}${p.due || m.due ? " · " : ""}${due(p.due || m.due)}</small></span></button><button type="button" class="rw-a${look ? " soft" : n > 1 ? " many" : ""}${!look && mine === a.id ? " me" : ""}" ${look ? "data-look" : `data-act="0"`}${!look && n > 1 ? ` title="${esc(T.hold)}"` : ""}><i></i><span>${esc(look ? T.see : tx(a.label))}</span></button>`;
      const say = async () => { for (const b of el.querySelectorAll("button")) b.disabled = true; try { const r = await kernel.call("matter.answer", Object.assign({ act: a.id, args: {} }, sel)); ctx.toast(tx(a.label) + " · " + T.done(big(r.n)), T.undo, () => kernel.call("matter.undo", { batch: r.batch }).then(() => o.onDone && o.onDone(null))); if (o.onDone) o.onDone(r); } catch (e) { fail(e); for (const b of el.querySelectorAll("button")) b.disabled = false; } };
      const b = el.querySelector(".rw-a"); el.querySelector("[data-open]").onclick = () => o.onOpen(p); if (look) b.onclick = () => o.onOpen(p); else if (n > 1) ctx.hold(b, say); else b.onclick = say;
      host.appendChild(el); if (o.sense === undefined && Se && m.need && (m.need.of || 1) > 1) Se.read(p).then((s) => { const g = el.querySelector("[data-rg]"); if (s && g) g.innerHTML = ring(m, s); }).catch(() => {}); return el;
    }
    const CSS = `<style>
      .ca-rg{display:block;flex:none}.ca.rw{display:flex;align-items:center;gap:8px;margin:0;padding:0 10px 0 0;border-radius:0;border-top:1px solid var(--lt-border);min-height:74px;max-width:100%}.ca.rw:first-child,h2+.ca.rw{border-top:0}.cs-root .rw-o{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center;flex:1;min-width:0;min-height:74px;padding:8px 0 8px 12px;border:0;background:none;text-align:start}.rw-t{min-width:0}.rw-t b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;font-size:16.500px;font-weight:600;line-height:1.32}.rw-t small{display:block;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.500px;color:var(--lt-muted)}.rw-t small i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-inline-end:7px}
      .ca.rw.on{background:var(--lt-accent-soft,#e8f0fe)}.cs-root .rw-a{position:relative;flex:none;min-width:62px;max-width:34%;min-height:44px;padding:0 14px;border:0;border-radius:13px;background:var(--lt-text);color:var(--lt-surface);font-weight:650;overflow:hidden;text-overflow:ellipsis}.cs-root .rw-a.soft{background:var(--lt-surface-2);color:var(--lt-text)}.cs-root .rw-a.me{background:#0b8f84;color:#fff}.ca.rw .rw-a:not(.many) i{display:none}
      .ca{padding:14px 14px 10px;border-radius:20px;background:var(--lt-surface);margin-bottom:10px}.ca.w3{box-shadow:inset 4px 0 0 var(--lt-danger)}.ca.w2{box-shadow:inset 4px 0 0 #e07b2a}
      .ca-h{display:flex;align-items:center;gap:10px;font-size:14px;color:var(--lt-muted)}.ca-h .x{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-h .x b{color:var(--lt-text);font-weight:600}.ca-n{font-weight:650;color:var(--lt-text);font-size:17px}
      .ca-app{display:grid;place-items:center;flex:none;border-radius:10px;color:#fff;font-weight:650;overflow:hidden}.ca-due{flex:none;font-size:13px;font-weight:600}.ca-due.hot{color:var(--lt-danger)}
      .ca h3{margin:10px 0 10px;font-size:18px;font-weight:650;line-height:1.38;overflow-wrap:anywhere}
      .ca-fs{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px 16px;margin-bottom:12px}.ca-f small{display:block;font-size:12.5px;color:var(--lt-muted)}.ca-f b{font-weight:650;font-size:16px;overflow-wrap:anywhere}.ca-f s{color:var(--lt-muted);font-weight:500}.ca-f.d{grid-column:span 2}.ca-b{display:grid;gap:3px;margin-top:5px;max-width:260px}.ca-b i{height:5px;border-radius:3px;background:var(--lt-border)}.ca-b i:last-child{background:#5b7fd4}
      .ca-w{display:flex;align-items:center;gap:8px;margin-bottom:12px;font-size:14px;color:var(--lt-muted);min-width:0}.ca-w .fs{display:flex}.ca-w .fs>*{margin-right:-10px}.ca-w .fs>*:last-child{margin-right:4px}.ca-w b{color:var(--lt-text);font-weight:600}.ca-w span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ca-t{display:flex;align-items:center;gap:10px;margin-bottom:12px}.ca-tb{position:relative;flex:1;display:flex;height:12px;border-radius:6px;background:var(--lt-border);overflow:visible}.ca-tb i{height:100%}.ca-tb i:first-child{border-radius:6px 0 0 6px}.ca-tb u{position:absolute;top:-4px;height:20px;width:2.500px;background:var(--lt-text)}
      .ca-as{display:flex;flex-wrap:wrap;gap:8px}.ca-as button{flex:1 1 auto;min-width:96px;min-height:48px;padding:6px 16px;border:1.500px solid var(--lt-border);border-radius:15px;background:var(--lt-surface-2);font-weight:650}.cs-root .ca-as button[aria-expanded=true]{border-color:var(--lt-text)}.ca-as button.me{border-color:#0fa597}
      .ca .many{position:relative;overflow:hidden;touch-action:manipulation;user-select:none;-webkit-user-select:none}.ca .many i{position:absolute;inset:0;background:#0fa597;opacity:.45;transform:scaleX(0);transform-origin:left}.ca .many.hold i{transform:none;transition:transform .65s linear}.ca .many span{position:relative}
      .ca-in{display:grid;gap:12px;margin-top:12px;padding:14px;border-radius:16px;background:var(--lt-surface-2)}.ca-in label{display:grid;gap:6px;font-size:14px;color:var(--lt-muted)}.ca-in label b{color:var(--lt-text);font-size:22px}.ca-in input[type=range]{width:100%;height:32px;accent-color:#5b7fd4}
      .ca-ft{display:flex;flex-wrap:wrap;gap:2px;margin:8px -6px 0}.ca-ft button{flex:none;min-height:40px;padding:0 11px;border:0;border-radius:12px;background:none;font-size:14px;font-weight:600;color:var(--lt-muted)}
      .ca-st{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px 12px;align-items:center;margin:14px 0}.ca-st>b{font-size:14px;color:var(--lt-muted);font-weight:600}.ca-st .cs-chips{margin:0}
      .ca-im{display:grid;place-items:center;width:100%;min-height:92px;padding:0;border:0;border-radius:12px;overflow:hidden;color:var(--lt-muted);background:repeating-linear-gradient(135deg,var(--lt-surface-2) 0 10px,var(--lt-border) 10px 20px);font-size:14px;font-weight:600}.ca-im img{display:block;max-width:100%;max-height:320px}
      .ca-as button small{display:block;font-size:12.5px;font-weight:550;color:var(--lt-muted)}.ca-who{display:flex;align-items:center;gap:12px;margin:12px 0 4px;min-width:0}.ca-who>span:last-child{min-width:0;flex:1}.ca-who b.n{display:block;font-size:16px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ca-ex{display:block;padding:7px 0;border-bottom:1px solid var(--lt-border);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ca-li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;min-height:60px;border-bottom:1px solid var(--lt-border)}.ca-li b,.ca-li small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-li small{color:var(--lt-muted)}
    </style>`;
    function body(p, slim) {
      const m = p.one || p, f = m.from || {}, n = p.n || 1, more = (p.whoN || 1) - 1;
      return `<header class="ca-h">${app(m.app)}<span class="x">${/^[0-9a-f]{64}$/.test(tx(m.app.name)) ? "" : `<b>${esc(tx(m.app.name))}</b> · `}${(m.at || []).length && ctx.lab ? ctx.lab(m.at, tx(p.atLabel)) : esc(tx(p.atLabel) || "")}</span>${due(p.due || m.due)}${n > 1 ? `<span class="ca-n num">×${big(n)}</span>` : ""}</header>
        ${f.pub || f.name ? `<div class="ca-who">${face({ pub: f.pub || tx(f.name), name: tx(f.name) || f.tid }, 44)}<span><b class="n">${esc((tx(f.name) || f.tid || String(f.pub).slice(0, 8)).split("@")[0])}${more > 0 ? ` <span class="num" style="color:var(--lt-muted);font-weight:600">+${big(more)}</span>` : ""}</b><span data-chain style="display:block;font-size:14px;color:var(--lt-muted)">${esc((f.tags || []).length ? f.tags.map(ctx.tag).join(" · ") : f.vouch ? T.know(f.vouch) : f.role ? tx(f.role) : T.stranger)}</span></span></div>` : ""}<h3>${esc(tx(m.text))}</h3>${(m.facts || []).length ? `<div class="ca-fs">${m.facts.slice(0, slim ? 4 : 12).map(fact).join("")}</div>` : ""}
        <div data-se></div>${tally(m)}`;
    }
    /** p = PILE or MATTER. o: { slim, onDone, onOpen } */
    function card(host, p, o) {
      // Weighty matters are answered one at a time, however many wait behind; the list holds the rest.
      const m = p.one || p, solo = p.n > 1 && (p.weight || 0) >= 2, n = solo ? 1 : p.n || 1, q = solo ? m : p, el = document.createElement("article"), mine = m.mine && m.mine.act;
      o = o || {};
      el.className = "ca w" + (p.weight || m.weight || 0); el.dataset.key = p.key || m.id;
      el.innerHTML = body(p, o.slim) + `<div class="ca-as">${(m.acts || []).map((a, i) => `<button type="button" data-act="${i}"${n > 1 && !(a.takes || []).length ? ` class="many" title="${esc(T.hold)}"` : ""}${mine === a.id ? ` class="me"` : ""}><i></i><span>${esc(tx(a.label))}${p.same === false ? "" : count(n)}<em data-nt="${esc(a.id)}" style="font-style:normal"></em></span></button>`).join("")}</div><div data-in></div>
        <footer class="ca-ft"><button type="button" data-f="look">${esc(T.look)}</button>${p.n > 1 ? `<button type="button" data-f="all">${esc(T.all(big(p.n)))}</button>` : ""}<button type="button" data-f="way">${esc(T.way)}</button><button type="button" data-f="talk">${esc(T.talk)}</button><button type="button" data-f="round">${esc(T.round)}</button><button type="button" data-f="pass">${esc(T.pass)}</button></footer>`;
      const box = el.querySelector("[data-in]"), sel = p.key && !solo ? { pile: p.key } : { paths: [m.path] };
      async function go(a, args) {
        for (const b of el.querySelectorAll("button")) b.disabled = true;
        try {
          const r = await kernel.call("matter.answer", Object.assign({ act: a.id, args }, sel));
          ctx.toast(tx(a.label) + " · " + T.done(big(r.n)), T.undo, () => kernel.call("matter.undo", { batch: r.batch }).then(() => o.onDone && o.onDone(null)));
          if (o.onDone) o.onDone(r);
        } catch (e) { fail(e); for (const b of el.querySelectorAll("button")) b.disabled = false; }
      }
      // One is answered by a tap. Many at once take a held press, so a thumb passing by answers nothing.
      for (const b of el.querySelectorAll("[data-act].many")) ctx.hold(b, () => go(m.acts[+b.dataset.act], {}));
      for (const b of el.querySelectorAll("[data-act]:not(.many)")) b.onclick = () => {
        const a = m.acts[+b.dataset.act], was = b.getAttribute("aria-expanded") === "true";
        for (const x of el.querySelectorAll("[data-act]")) x.removeAttribute("aria-expanded");
        box.innerHTML = "";
        if (!(a.takes || []).length) return go(a, {});
        if (was) return;
        b.setAttribute("aria-expanded", "true");
        takes(box, a, (args) => go(a, args), n > 1, m.at);
      };
      const f = (n2, fn) => { const b = el.querySelector(`[data-f=${n2}]`); if (b) b.onclick = () => { try { const r = fn(); if (r && r.catch) r.catch(fail); } catch (e) { fail(e); } }; };
      f("all", () => (o.onOpen ? o.onOpen(p) : list(p, o))); f("way", () => way(p, null, o)); f("pass", () => pass(q, o));
      f("talk", () => { ctx.state.from = "home"; ctx.go("about", { pick: m.at }); });
      f("round", () => { ctx.state.agenda = q.key ? { pile: q.key, title: tx(m.text), at: p.at || m.at } : { paths: [m.path], title: tx(m.text), at: m.at }; ctx.go("table"); });
      f("look", () => (o.onLook ? o.onLook(p) : Se && Se.open(p)));
      for (const b of el.querySelectorAll("[data-im]")) b.onclick = async () => { if (b.querySelector("img")) { b.textContent = T.shown; return; } const by = await kernel.db.resolve(b.dataset.im.split("\n")).catch(() => null); if (!by || !b.isConnected) return; const u = URL.createObjectURL(new Blob([by])), im = new Image(); im.alt = ""; im.onload = im.onerror = () => URL.revokeObjectURL(u); im.src = u; b.textContent = ""; b.appendChild(im); };
      host.appendChild(el);
      // Numbers never push a button away from under a thumb: they are there before the card is seen,
      // or a card already in view keeps its shape and has them under "look closer".
      const put = (s, full) => { if (!s || !el.isConnected) return; const c = el.querySelector("[data-chain]"); if (c && s.asker) c.innerHTML = Se.chain(s.asker); if (!full) return; el.querySelector("[data-se]").innerHTML = Se.strip(s); f("sense", () => (o.onLook ? o.onLook(p) : Se.open(p))); for (const x of el.querySelectorAll("[data-nt]")) x.innerHTML = Se.note(s, x.dataset.nt); };
      const seen = () => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };
      if (o.sense !== undefined && o.sense) put(o.sense, true); else if (Se) { const io = new IntersectionObserver((es) => { if (!es.some((e) => e.isIntersecting)) return; io.disconnect(); Se.read(p).then((s) => put(s, !seen())).catch(() => {}); }, { rootMargin: "900px" }); io.observe(el); }
      return el;
    }
    /** What an act still wants to know, as plain controls made from its own description. */
    function takes(box, a, done, many, at) {
      const v = {};
      box.innerHTML = `<form class="ca-in">${a.takes.map((t, i) => t.t === "num" ? `<label><span>${esc(tx(t.k))}</span><b class="num" data-o="${i}"></b><input type="range" name="t${i}" min="${+t.min || 0}" max="${+t.max || 100}" step="${+t.step || 1}" value="${t.v != null ? +t.v : +t.min || 0}"></label>`
        : t.t === "pick" ? `<label><span>${esc(tx(t.k))}</span><select class="cs-in" name="t${i}">${(t.opts || []).map((x) => `<option value="${esc(x.id != null ? x.id : x)}">${esc(tx(x.label || x))}</option>`).join("")}</select></label>`
        : t.t === "time" ? `<label><span>${esc(tx(t.k))}</span><input class="cs-in" type="datetime-local" name="t${i}" required></label>` : t.t === "person" ? `<label><span>${esc(tx(t.k))}</span><input name="t${i}" type="hidden"><button type="button" class="cs-b" data-pp="${i}" style="text-align:start">${esc(T.whom)}…</button></label>` : `<label><span>${esc(tx(t.k))}</span><input class="cs-in" name="t${i}" required maxlength="500"></label>`).join("")}<button class="cs-b p">${esc(tx(a.label))}</button></form>`;
      const f = box.querySelector("form"), show = () => a.takes.forEach((t, i) => { const o = box.querySelector(`[data-o="${i}"]`); if (o) o.textContent = f.elements["t" + i].value + (t.u ? " " + tx(t.u) : ""); });
      f.oninput = show; show(); for (const b of f.querySelectorAll("[data-pp]")) b.onclick = () => kernel.call("relation.pick", { title: tx(a.takes[+b.dataset.pp].k), at }).then((l) => { if (l && l[0]) { f.elements["t" + b.dataset.pp].value = l[0].pub; b.textContent = String(l[0].name || l[0].tid).split("@")[0]; } }).catch(fail);
      const btn = f.querySelector("button"); if (many) { btn.type = "button"; btn.classList.add("many"); btn.innerHTML = `<i></i><span>${esc(tx(a.label))}</span>`; ctx.hold(btn, () => f.reportValidity() && f.onsubmit({ preventDefault() {} })); }
      f.onsubmit = (e) => { e.preventDefault(); const miss = [...f.querySelectorAll("[data-pp]")].find((b) => !f.elements["t" + b.dataset.pp].value); if (miss) return miss.click(); a.takes.forEach((t, i) => { const x = f.elements["t" + i].value; v[t.id || (typeof t.k === "string" ? t.k : t.k.en)] = t.t === "num" ? +x : t.t === "time" ? +new Date(x) : x; }); done(v); };
    }
    /** From now on: the same answer for what is like this. Each part widens or narrows by a tap, and
     *  my own past says how well it fits before it is kept. */
    function way(p, actId, o) {
      const m = p.one || p, segs = [].concat(p.at || m.at || []), f = m.from || {}, nums = (m.facts || []).filter((x) => x.t === "num" || x.t === "tp");
      const st = { at: segs.length, who: (f.tags || []).length ? "tag" : f.pub ? "pub" : "any", act: actId || (m.acts[0] && m.acts[0].id), when: null, until: 0, hop: 0, share: 0, like: 0, cap: 0 };
      const chips = (k, list) => `<div class="cs-chips">${list.map(([v, l]) => `<button type="button" class="cs-chip" data-k="${k}" data-v="${esc(v)}" aria-pressed="${String(st[k]) === String(v)}">${k === "at" && ctx.lab ? ctx.lab(l, "") : esc(l)}</button>`).join("")}</div>`;
      const s = sheet(T.way, `<div data-b></div>`), b = s.el.querySelector("[data-b]");
      const spec = () => ({ match: { at: segs.slice(0, st.at), kind: m.kind, from: st.who === "tag" ? { tag: f.tags[0] } : st.who === "pub" ? { pub: f.pub } : { any: true }, when: [st.when && [st.when.k, st.when.op, st.when.v], st.hop && ["~hop", "<=", st.hop], st.share && ["~share:" + st.act, ">=", st.share], st.share && ["~reached", ">=", 5], st.like && ["~like", ">=", st.like / 100]].filter(Boolean) }, then: { act: st.act, args: {} }, until: st.until ? Date.now() + st.until * 864e5 : 0, cap: st.cap ? { n: st.cap, per: "day" } : undefined });
      let g = 0, sn = null;
      async function fits() { const n = ++g, r = await kernel.call("matter.way", { try: spec() }).catch(() => null), x = b.querySelector("[data-try]"); if (n !== g || !x || !r) return; const q = (v) => (r.exact === false ? T.about : "") + big(v), now = r.now || { n: 0, sample: [] };
        x.innerHTML = `<b style="color:var(--lt-text);font-size:17px">${esc(T.now(q(now.n)))}</b>${(now.sample || []).slice(0, 3).map((m2) => `<span class="ca-ex">${esc([tx((m2.from || {}).name), tx(m2.atLabel) || [].concat(m2.at || []).slice(-1)[0], ...(m2.facts || []).slice(0, 2).map((y) => val(y, y.v))].filter(Boolean).join(" · "))}</span>`).join("")}<span style="display:block;margin-top:8px">${esc(T.past(q(r.past ? r.past.n : r.n), big(r.past ? r.past.same : r.same)))}</span>`; }
      function paint() {
        b.innerHTML = `<p style="margin:0 0 6px;font-size:17px;font-weight:650;overflow-wrap:anywhere">${esc(tx(m.text))}</p>
          <div class="ca-st"><b>${esc(T.where)}</b>${chips("at", Array.from({ length: segs.length }, (_, i) => [segs.length - i, "/" + segs.slice(0, segs.length - i).join("/")]))}<b>${esc(T.whom)}</b>${chips("who", [f.pub && ["pub", tx(f.name) || f.tid], ...(f.tags || []).slice(0, 1).map((t) => ["tag", ctx.tag(t)]), ["any", T.any]].filter(Boolean))}
          ${nums.length ? `<b>${esc(T.when)}</b><div class="cs-chips"><button type="button" class="cs-chip" data-w="" aria-pressed="${!st.when}">${esc(T.all2)}</button>${nums.map((x, i) => ["<=", ">="].map((op) => `<button type="button" class="cs-chip" data-w="${i}:${op}" aria-pressed="${!!st.when && st.when.i === i && st.when.op === op}">${esc(tx(x.k))} ${op === "<=" ? "≤" : "≥"} ${esc(val(x, x.v))}</button>`).join("")).join("")}</div>` : ""}
          <b>${esc(T.then)}</b>${chips("act", m.acts.filter((a) => !(a.takes || []).length).map((a) => [a.id, tx(a.label)]))}<b>${esc(T.hop)}</b>${chips("hop", Object.entries(T.hops))}${m.need || (sn && sn.of) ? `<b>${esc(T.share)}</b>${chips("share", [[0, T.hops[0]], ...[50, 66, 80].map((v) => [v, "≥ " + v + "% · " + T.five])])}` : ""}${sn && sn.like ? `<b>${esc(T.like)}</b>${chips("like", [[0, T.hops[0]], [80, "≥ 80%"], [90, "≥ 90%"], [95, "≥ 95%"]])}` : ""}<b>${esc(T.cap)}</b>${chips("cap", [[0, T.hops[0]], [1, "1 " + T.day], [10, "10 " + T.day], [100, "100 " + T.day]])}<b>${esc(T.until)}</b>${chips("until", [[0, T.ever], [1, "1d"], [40, "40d"], [365, "1y"]])}</div>
          <div class="num" data-try style="min-height:132px;color:var(--lt-muted);margin:0 0 14px"></div><button type="button" class="cs-b" data-keep style="width:100%">${esc(T.keep)}</button>`;
        for (const x of b.querySelectorAll("[data-k]")) x.onclick = () => { st[x.dataset.k] = /^(who|act)$/.test(x.dataset.k) === false ? +x.dataset.v : x.dataset.v; paint(); };
        for (const x of b.querySelectorAll("[data-w]")) x.onclick = () => { const [i, op] = x.dataset.w.split(":"); st.when = x.dataset.w ? { i: +i, op, k: typeof nums[+i].k === "string" ? nums[+i].k : nums[+i].k.en, v: nums[+i].v } : null; paint(); };
        b.querySelector("[data-keep]").onclick = () => kernel.call("matter.way", { save: spec() }).then(() => { s.close(); if (o && o.onDone) o.onDone(null); }).catch(fail);
        fits();
      }
      paint(); if (Se) Se.read(p).then((r) => { sn = r; if (r && b.isConnected) paint(); });
    }
    async function pass(p, o) {
      const ppl = (await ctx.link.people()).filter((x) => x.kind === "dm" && !x.blocked), m = p.one || p, s = sheet(T.pass, `<input class="cs-in" type="search" aria-label="${esc(T.whom)}"><div data-h></div>`), i = s.el.querySelector("input");
      const draw = () => { const q = i.value.trim().toLowerCase(), hit = ppl.filter((x) => !q || (x.name + x.tid).toLowerCase().includes(q)).slice(0, 30), h = s.el.querySelector("[data-h]"); h.innerHTML = hit.map((x, n) => `<button type="button" class="ca-li" data-i="${n}" style="width:100%;border-width:0 0 1px;background:none;text-align:left">${face(x, 40)}<span><b>${esc(x.name)}</b></span><span></span></button>`).join(""); for (const b of h.children) b.onclick = () => kernel.call("matter.pass", Object.assign({ to: hit[+b.dataset.i].pub }, p.key ? { pile: p.key } : { paths: [m.path] })).then(() => { s.close(); if (o && o.onDone) o.onDone(null); }).catch(fail); };
      i.oninput = draw; draw();
    }
    /** The pile one by one: only what is on screen is ever fetched. */
    function list(p, o, into) {
      const s = into ? { el: into } : sheet(T.one + " · " + big(p.n), ""), acts = (p.one || p).acts.filter((a) => !(a.takes || []).length).slice(0, 2);
      s.el.innerHTML = `<div data-l></div>`;
      const l = s.el.querySelector("[data-l]"); let after, busy = false, end = false, dead = false;
      async function more() {
        if (busy || end || dead) return; busy = true;
        const r = await kernel.call("matter.list", { pile: p.key, after, limit: 40 }).catch(() => ({ items: [] })); if (dead || !l.isConnected) return;
        after = r.next; end = !r.next;
        for (const m of r.items) {
          const d = document.createElement("div"); d.className = "ca-li";
          d.innerHTML = `${face(Object.assign({}, m.from, { name: tx((m.from || {}).name) }), 40)}<span style="min-width:0"><b>${esc(tx((m.from || {}).name) || "")}</b><small>${esc((m.facts || []).slice(0, 2).map((f) => val(f, f.v)).join(" · ") || tx(m.text))}</small></span><span style="display:flex;gap:6px">${acts.map((a, i) => `<button type="button" class="cs-b" data-a="${i}" style="padding:0 12px">${esc(tx(a.label))}</button>`).join("")}</span>`;
          for (const b of d.querySelectorAll("[data-a]")) b.onclick = () => kernel.call("matter.answer", { paths: [m.path], act: acts[+b.dataset.a].id, args: {} }).then(() => { d.style.opacity = ".4"; for (const x of d.querySelectorAll("button")) x.disabled = true; if (o && o.onOne) o.onOne(); }).catch(fail);
          l.appendChild(d);
        }
        busy = false;
      }
      const sc = into ? into.closest("[data-scroll]") || into : s.el; sc.onscroll = () => { if (sc.scrollTop + sc.clientHeight > sc.scrollHeight - 300) more(); };
      more();
      return { close() { dead = true; } };
    }
    return { card, row, ring, list, way, CSS, app, tally, tone, val, T };
  }
  return { title: "Matter", make };
});
