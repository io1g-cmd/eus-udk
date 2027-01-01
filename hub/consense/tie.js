// hub/consense/tie — one bond, as a card any screen can place: how it leans, its 40 days, and
// letting something flow. The ribbon narrows by exactly what each step keeps. An echo is shown,
// never asserted: both signed lines side by side, checked again here.
LT.registerApp("consense/tie", function (kernel, LT, target) {
  const LIFE = 43830;
  let made = 0;
  const IN = "#0fa597", OUT = "#e07b2a";
  const CSS = `<style>
      .ti-ends{display:flex;justify-content:space-between;font-weight:650}.ti-ends small{display:block;font-size:12px;font-weight:500;color:var(--lt-muted)}
      .ti-days{display:grid;grid-template-columns:repeat(20,1fr);gap:3px;margin:16px 0 6px}.ti-days i{aspect-ratio:1;border-radius:3px;background:var(--lt-border)}.ti-days i.on{background:${IN}}.ti-days i:last-child{outline:2px solid var(--lt-text);outline-offset:1px}
      .ti-amt{width:100%;border:0;border-bottom:2px solid var(--lt-border);background:none;font-size:40px!important;font-weight:650;text-align:center;padding:4px 0;outline:0!important}.ti-amt:focus{border-color:${OUT}}
      .ti-q{display:flex;gap:6px;margin:12px 0}.ti-q button{flex:1;min-height:42px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface-2);font-weight:650}
      .ti-way{display:block;width:100%;height:84px}.ti-way text{fill:var(--lt-text);font:650 12px var(--lt-font,sans-serif)}.ti-way .q{fill:var(--lt-muted)}
      .ti-go{position:relative;width:100%;height:56px;border:0;border-radius:18px;overflow:hidden;background:var(--lt-text)!important;color:var(--lt-surface)!important;font-weight:650;touch-action:none;user-select:none;-webkit-user-select:none}
      .ti-go i{position:absolute;inset:0;background:${OUT};transform:scaleX(0);transform-origin:left}.ti-go.hold i{transform:none;transition:transform .65s linear}.ti-go span{position:relative;display:flex;align-items:center;justify-content:center;gap:8px}.ti-go:disabled{opacity:.35}
      .ti-msg{min-height:22px;padding-top:6px;font-size:14px;color:var(--lt-danger)}.ti-msg.ok{color:${IN}}
      .ti-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;font:12px/1.5 var(--lt-mono,monospace)}.ti-two div{border:1px solid var(--lt-border);border-radius:12px;padding:10px;overflow-wrap:anywhere}.ti-two mark{background:color-mix(in srgb,var(--lt-danger) 22%,transparent);color:inherit}.ti-two em{font-style:normal;color:${IN};font-weight:650}
      .ti-steps{display:flex;gap:6px;margin:14px 0}.ti-steps i{flex:1;height:6px;border-radius:3px;background:var(--lt-danger)}.ti-steps i.y{background:${IN}}
      .ti input[type=range]{width:100%;height:32px;accent-color:${IN}}</style>`;
  /** An echo: the lines side by side, the rule they break, each step checked again now, and who
   *  marked it by their own hand. */
  async function openEcho(ctx, id, who) {
    const { esc, zh, kit } = ctx, e = await kernel.call("bond.echo", { id }).catch(() => null);
    if (!e) return;
    const a = e.a || {}, b = e.b || null, again = zh("Check again", "再驗一次", "再验一次"), keys = [...new Set([...Object.keys(a), ...Object.keys(b || {})])].filter((x) => x !== "sig");
    const col = (x, y) => keys.map((k) => { const v = JSON.stringify(x[k]), s = esc(v); return `${esc(k)}: ${y && v !== JSON.stringify(y[k]) ? `<mark>${s}</mark>` : k === "seq" || k === "lane" ? `<em>${s}</em>` : s}`; }).join("<br>");
    const marks = (e.marks || []).slice(0, 24).map((m) => `<span title="${esc(m.tid || "")}">${kit.face(who ? who(m.pub) : { pub: m.pub, name: m.tid || m.pub }, 40)}</span>`).join("");
    const s = ctx.sheet(e.tid || String(e.who).slice(0, 12), `<div class="ti">${CSS}<div class="ti-two" style="${b ? "" : "grid-template-columns:1fr"}"><div>${col(a, b)}</div>${b ? `<div>${col(b, a)}</div>` : ""}</div>${e.rule ? `<p style="margin:12px 0 0"><b>${esc(e.rule.name || "")}</b> · ${esc(e.rule.check || e.kind || "")}<br><code style="font-size:12px;color:var(--lt-muted);overflow-wrap:anywhere">/${esc([].concat(e.rule.path || []).join("/"))} #${esc(String(e.rule.hash || "").slice(0, 12))}</code></p>` : ""}<div class="ti-steps" role="img" aria-label="${esc((e.steps || []).map((x) => x.name + " " + x.ok).join(", "))}">${(e.steps || []).map((x) => `<i class="${x.ok ? "y" : ""}" title="${esc(x.name)}"></i>`).join("")}</div>${marks ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:14px">${marks}</div>` : ""}<button type="button" class="cs-b" style="width:100%">${esc(again)}</button></div>`);
    s.el.querySelector(".cs-b").onclick = () => openEcho(ctx, id, who);
  }
  /** One's word: what it says, the rule it names, and a press that holds. */
  async function wordInto(el, ctx, done) {
    const { esc, zh, fail } = ctx, w = await kernel.call("bond.word", {}).catch(() => ({ rules: [] })), r = (w.rules || []).find((x) => !x.signed) || (w.rules || [])[0]; if (!el.isConnected) return;
    el.innerHTML = `<b style="font-size:18px">${esc(zh("First, your word", "先簽下約定", "先签下约定"))}</b><svg viewBox="0 0 320 90" width="100%" height="84" aria-hidden="true"><path d="M10 30H310M10 60H130l12-9 12 18 12-9H310" fill="none" stroke="${IN}" stroke-width="4" stroke-linecap="round"/><path d="M130 60l12-9 12 18 12-9" fill="none" stroke="var(--lt-danger)" stroke-width="4"/></svg><p style="font-size:17px;line-height:1.55;margin:6px 0">${esc(zh("Lines I sign that contradict each other fade my key. Anyone can check them.", "若我簽下互相矛盾的內容，我的鑰匙就會褪色。任何人都能驗算。", "若我签下互相矛盾的内容，我的钥匙就会褪色。任何人都能验算。"))}</p><p style="margin:0 0 6px;color:var(--lt-muted);font-size:14px">${esc(zh("Once, for all that follows.", "只需一次，以後不用再簽。", "只需一次，以后不用再签。"))}</p>${r ? `<code style="font-size:12px;color:var(--lt-muted);overflow-wrap:anywhere">/${esc([].concat(r.path).join("/"))} #${esc(String(r.hash).slice(0, 12))}</code>` : ""}<button type="button" class="ti-go nw-hold" style="margin-top:16px"><i style="background:${IN}"></i><span>${esc(zh("Sign", "簽署", "签署"))}</span></button>`;
    // One press here; the system then shows what is signed and asks the one time it is asked.
    if (r) el.querySelector(".nw-hold").onclick = (e) => { const b = e.currentTarget; b.disabled = true; kernel.call("bond.word", { rule: { path: r.path, hash: r.hash }, sign: true }).then((x) => { if (x && x.ok === false) { if (x.why !== "Cancelled") throw new Error(x.why); return; } return done(); }).catch(fail).finally(() => { b.disabled = false; }); };
  }
  /** o: { ctx, pub, view, flow:bool (only the sending part), onSent } → { set(view), close } */
  function card(host, o) {
    const { esc, zh, ic, kit, hold, fail } = o.ctx, { fmt } = kit;
    const T = {
      amount: zh("Amount", "數量", "数量"), send: zh("Hold to send", "按住送出", "按住送出"), again: zh("Check again", "再驗一次", "再验一次"),
      cap: zh("Most they may owe me", "最多讓對方欠我", "最多让对方欠我"), daily: zh("Most they may add in a day", "對方每日最多新增", "对方每日最多新增"), pause: zh("Rest this bond", "讓羈絆休息", "让羁绊休息"), resume: zh("Wake this bond", "喚醒羈絆", "唤醒羁绊"),
      days: zh("days", "天", "天"), out: zh("I can send", "我可送", "我可送"), in: zh("They can send", "對方可送", "对方可送"), fee: zh("Fee", "費用", "费用"), steps: zh("steps", "層", "层"), over: zh("Over the limit", "超出上限", "超出上限"), pay: zh("Pay", "支付", "支付"), alt: zh("To an outside address", "送到外部位址", "送到外部地址"), say: { "No route with room": zh("No way there with enough room right now", "現在沒有足夠空間的路可到對方", "现在没有足够空间的路可到对方"), "No online bond with room": zh("No one between you is here with enough room", "你們之間暫時沒有人在線而又有足夠空間", "你们之间暂时没有人在线而又有足够空间"), "Not enough room": zh("More than there is room for", "超出目前的空間", "超出目前的空间"), "Peer offline": zh("They are not here right now", "對方現在不在", "对方现在不在"), "Daily pace reached": zh("Reached what may move in a day", "已達每日可移動的數量", "已达每日可移动的数量"), "Bond paused": zh("This bond is resting", "這段羈絆正在休息", "这段羁绊正在休息"), "Timed out": zh("No answer in time. Nothing moved.", "未及時得到回應，沒有任何東西移動。", "未及时得到回应，没有任何东西移动。"), "Quote expired": zh("That way has closed.", "那條路已關閉。", "那条路已关闭。") }, proof: zh("See the two lines", "看兩份簽署", "看两份签署"),
    };
    let view = o.view, amt = 0, quote = null, gen = 0, t = 0, alive = true, busy = false, line = null;
    const grad = "ti-g" + (++made); // a hidden twin would swallow a shared gradient id
    const bond = () => view.bonds.find((b) => b.pub === o.pub), $ = (n) => host.querySelector(`[data-t=${n}]`);
    function paint() {
      // Before the first time: one's word. It is asked for here, where it is needed, and then we are back.
      if (o.flow && view.word && !view.word.signed) { host.innerHTML = `<div class="ti">${CSS}<div data-t="word"></div></div>`; return wordInto($("word"), o.ctx, async () => { view = await kernel.call("bond.view"); if (alive) { paint(); if ($("amt")) $("amt").focus(); } }).catch(fail); }
      const b = bond(), faded = b && b.state === "faded", rest = b && b.state === "paused", max = b ? Math.max(0, Math.min(b.rooms.out, b.pace)) : view.free;
      const about = !b || o.flow ? "" : `${o.F ? `<div data-t="line" style="position:relative;height:128px;margin:0 -8px 12px"></div>` : ""}<div class="ti-ends num"><span style="color:${OUT}">${fmt(b.rooms.out)}<small>${esc(T.out)}</small></span><span style="color:${IN};text-align:right">${fmt(b.rooms.in)}<small>${esc(T.in)}</small></span></div><div style="margin-top:8px">${kit.tug(b, 12)}</div>
        <div class="ti-days" role="img" aria-label="${b.n} ${esc(T.days)}">${[...String(b.grid || "").padStart(40, "0").slice(-40)].map((c) => `<i class="${c === "1" ? "on" : ""}"></i>`).join("")}</div><div class="ti-ends num" style="color:var(--lt-muted);margin-bottom:18px"><span>${b.n} ${esc(T.days)}</span><span>${fmt(b.limit)}</span></div>${b.excess > 0 ? `<div class="ti-ends num" style="color:var(--lt-danger);margin-bottom:14px"><span>${esc(T.over)}</span><span>${fmt(b.excess)}</span></div>` : ""}`;
      const move = faded ? `<button type="button" class="cs-b" data-t="proof" style="width:100%;color:var(--lt-danger)">${esc(T.proof)}</button>` : rest ? "" : `
        <input class="ti-amt num" data-t="amt" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="${esc(T.amount)}" value="${amt ? amt / 1e6 : ""}">
        <div class="ti-q num">${[1, 5, 20].filter((n) => n * 1e6 < max).map((n) => `<button type="button" data-q="${n * 1e6}">${n}</button>`).join("")}<button type="button" data-q="${Math.floor(max / 1e4) * 1e4}">${fmt(max)}</button></div>
        <svg class="ti-way" data-t="way" viewBox="0 0 320 84" role="img"></svg>
        <button type="button" class="ti-go" data-t="go" disabled aria-label="${esc(T.send)}"><i></i><span>${ic("out")}${esc(T.pay)} <b class="num" data-t="sum"></b></span></button><div class="ti-msg" data-t="msg" role="status"></div>${o.flow ? `<button type="button" data-t="alt" style="display:block;margin:10px auto 0;padding:8px 12px;border:0;background:none;color:var(--lt-muted);font-size:13px;min-height:38px">${esc(T.alt)}</button>` : ""}`;
      const care = !b || faded || o.flow ? "" : `<label style="display:block;margin-top:14px;font-size:14px;color:var(--lt-muted)">${esc(T.cap)} <b class="num" data-t="capv">${fmt(b.cap, 0)}</b><input type="range" data-t="cap" min="0" max="1000" value="${Math.round(1000 * Math.log1p(b.cap / 1e6) / Math.log1p(2 * LIFE))}"></label><label style="display:block;margin-top:10px;font-size:14px;color:var(--lt-muted)">${esc(T.daily)} <b class="num" data-t="dayv">${fmt(b.daily, 0)}</b><input type="range" data-t="day" min="0" max="1000" value="${Math.round(1000 * Math.log1p(b.daily / 1e6) / Math.log1p(2 * LIFE))}"></label><button type="button" class="cs-b" data-t="rest" style="width:100%;margin-top:8px">${esc(rest ? T.resume : T.pause)}</button>`;
      if (line) { line.close(); line = null; }
      host.innerHTML = `<div class="ti">${CSS}${about}${move}${care}</div>`;
      if ($("line")) { line = o.F.time($("line"), { kit }); line.span(b.n > 400 ? LIFE : b.n > 40 ? 365 : 40); line.set(view, o.pub); }
      const inp = $("amt"), run = (name, p) => kernel.call(name, p).then(o.onSent).catch(fail);
      if (inp) {
        inp.oninput = () => set(Math.round((parseFloat(inp.value.replace(",", ".")) || 0) * 1e6));
        for (const q of host.querySelectorAll("[data-q]")) q.onclick = () => { inp.value = +q.dataset.q / 1e6 || ""; set(+q.dataset.q); };
        hold($("go"), send); way(); if ($("alt")) $("alt").onclick = () => o.ctx.load("outer").then((m) => m.mod.pay(o.ctx, o.pub)).catch(fail);
      }
      if (faded) $("proof").onclick = () => echo(b.echo);
      if ($("rest")) $("rest").onclick = () => run("bond.pause", { pub: o.pub, on: !rest });
      for (const [el, out, name, arg] of [["cap", "capv", "bond.cap", "cap"], ["day", "dayv", "bond.daily", "pace"]]) {
        if (!$(el)) continue;
        const val = () => Math.round(Math.expm1($(el).value / 1000 * Math.log1p(2 * LIFE))) * 1e6;
        $(el).oninput = () => { $(out).textContent = fmt(val(), 0); };
        $(el).onchange = () => run(name, { pub: o.pub, [arg]: val() });
      }
    }
    function set(v) {
      amt = Math.max(0, v); quote = null; clearTimeout(t); way();
      const g = ++gen;
      if (amt) t = setTimeout(async () => {
        const q = await kernel.call("bond.quote", { to: o.pub, amt }).catch((e) => ({ ok: false, why: String(e.message || e) }));
        if (alive && g === gen) { quote = q; way(); }
      }, 160);
    }
    function way() {
      const el = $("way"), q = quote; if (!el) return;
      $("go").disabled = busy || !(q && q.ok);
      $("sum").textContent = q && q.ok ? fmt(q.send, q.fee ? 3 : undefined) : "";
      if (amt) { $("msg").className = "ti-msg"; $("msg").textContent = q && !q.ok ? T.say[q.why] || q.why || "" : ""; if (q && !q.ok && /rule word/.test(q.why || "") && view.word) { view.word.signed = false; if (o.flow) return paint(); } }
      if (!q || !q.ok) { el.innerHTML = `<path d="M8 40H312" stroke="var(--lt-border)" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round"/>`; return; }
      const n = q.hops.length, X = (i) => 8 + 304 * i / n, pts = [q.send]; for (const p of q.hops) pts.push(pts[pts.length - 1] - p.fee);
      const half = (v) => 4 + 15 * (1 - Math.min(1, (q.send - v) / Math.max(1, q.fee)) * 0.55);
      let up = "", dn = ""; pts.forEach((v, i) => { up += (i ? "L" : "M") + X(i) + " " + (40 - half(v)); dn = "L" + X(i) + " " + (40 + half(v)) + dn; });
      el.innerHTML = `<defs><linearGradient id="${grad}"><stop stop-color="${OUT}"/><stop offset="1" stop-color="${IN}"/></linearGradient></defs><path d="${up}${dn}Z" fill="url(#${grad})" opacity=".85"/>`
        + q.hops.slice(0, -1).map((p, i) => `<circle cx="${X(i + 1)}" cy="40" r="5" fill="var(--lt-surface)" stroke="var(--lt-text)" stroke-width="2"/><text class="q" x="${X(i + 1)}" y="13" text-anchor="middle">${n > 6 ? "" : "−" + fmt(p.fee, 3)}</text>`).join("")
        + `<text x="8" y="78">${fmt(q.send, q.fee ? 3 : undefined)}</text><text x="312" y="78" text-anchor="end">${fmt(q.amt)}</text><text class="q" x="160" y="78" text-anchor="middle">${n} ${esc(T.steps)} · ${esc(T.fee)} ${(q.feePct != null ? q.feePct : q.fee / Math.max(1, q.amt) * 100).toFixed(2)}%</text>`;
      el.setAttribute("aria-label", fmt(q.send, 3) + " → " + fmt(q.amt) + " · " + n);
    }
    async function send() {
      const q = quote; if (!q || !q.ok || busy) return;
      busy = true; way();
      const r = await kernel.call("bond.send", { to: o.pub, amt: q.amt, quote: q.id }).catch((e) => ({ ok: false, why: String(e.message || e) }));
      busy = false; if (!alive) return;
      if (r.ok) { amt = 0; quote = null; if ($("amt")) $("amt").value = ""; }
      way();
      if ($("msg")) { $("msg").className = "ti-msg" + (r.ok ? " ok" : ""); $("msg").textContent = r.ok ? "✓ " + (r.ms < 1000 ? Math.round(r.ms) + "ms" : (r.ms / 1000).toFixed(1) + "s") : T.say[r.why] || r.why || ""; }
      if (r.ok && o.onSent) o.onSent(r);
    }
    const echo = (id) => openEcho(o.ctx, id);
    paint();
    return {
      // Live updates must never take a half-typed amount or a held button away.
      set(v) { view = v; if (!busy && !amt && !host.contains(document.activeElement)) paint(); },
      echo, close() { alive = false; if (line) line.close(); clearTimeout(t); gen++; host.innerHTML = ""; },
    };
  }
  return { title: "Bond", card, echo: openEcho, word: (el, ctx, done) => { el.innerHTML = `<div class="ti">${CSS}<div></div></div>`; return wordInto(el.querySelector(".ti").lastElementChild, ctx, done); } };
});
