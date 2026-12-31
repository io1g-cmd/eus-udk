// core/relate.js — the system's own panel for who × where × what, as the file picker is for paths.
// Any program may open it, on nothing, on some realms, on a circle, or on people it already knows;
// the program draws none of it and learns only that something was signed. What is pressed is held
// here, its effect shown from the real rules, and nothing changes until the person signs.
//   relation.open({ who?, circle?, at?, title? }) -> { changed, batch }
//   relation.pick({ title?, many?, circle? })     -> [{ tid, pub, name }] | null
// Every act it signs is relation.apply / relation.circle: the same for ops, mi and any helper.
(function __lt_core_relate() {
  const L = () => window.LT, t = (en, a, b) => (L().Lang ? L().Lang.t(en, a, b) : en);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const PUB = /^[0-9a-f]{64}$/, lc = (s) => String(s || "").toLowerCase(), segs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const OUT = "#e07b2a", IN = "#0fa597", hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  const inner = (x) => /^(g-|p:)/.test(x); // a group's own tag and the one-person tag are not circles
  const PAGE = 40;

  const CSS = `
    .lt-rel{position:fixed;inset:0;z-index:100050;display:flex;align-items:flex-end;justify-content:center;background:rgba(10,14,20,.45);font:16px/1.4 var(--lt-font,system-ui,sans-serif);color:var(--lt-text,#1c1f24)}
    .lt-rel *{box-sizing:border-box}.lt-rel button,.lt-rel input,.lt-rel select{font:inherit;color:inherit}.lt-rel button{cursor:pointer;-webkit-tap-highlight-color:transparent}.lt-rel :focus-visible{outline:2px solid var(--lt-accent,#1a73e8);outline-offset:-2px}
    .lt-rel>section{display:flex;flex-direction:column;width:100%;height:min(92%,900px);border-radius:22px 22px 0 0;background:var(--lt-bg,#eef1f4);overflow:hidden}
    .rl-hd{display:flex;align-items:center;gap:4px;min-height:56px;padding:6px 8px;background:var(--lt-surface,#fff)}.rl-hd b{flex:1;min-width:0;padding:0 8px;font-size:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rl-i[hidden]{display:none!important}.rl-i{flex:none;width:44px;height:44px;border:0;border-radius:14px;background:none;display:grid;place-items:center}
    .rl-bd{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:10px 12px 20px}.rl-bd>*{max-width:720px;margin-inline:auto}
    .rl-find{display:block;width:100%;min-height:46px;padding:0 16px;border:1px solid var(--lt-border,#dadce0);border-radius:23px;background:var(--lt-surface,#fff);font-size:16px!important}
    .rl-seg{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:10px 0}.rl-wrap{display:flex;flex-wrap:wrap;gap:8px}
    .rl-chip{flex:none;min-height:40px;padding:0 14px;border:1px solid var(--lt-border,#dadce0);border-radius:20px;background:var(--lt-surface,#fff);font-weight:600;font-size:15px}.rl-chip[aria-pressed=true]{background:var(--lt-text,#1c1f24);border-color:transparent;color:var(--lt-surface,#fff)}.rl-chip small{opacity:.65;margin-inline-start:6px}
    .rl-h{display:flex;align-items:baseline;gap:8px;margin:18px auto 8px;font-size:14px;font-weight:650;color:var(--lt-muted,#5c6570)}.rl-h span{flex:1}
    .rl-set{border-radius:18px;background:var(--lt-surface,#fff);overflow:hidden}
    .rl-r{display:flex;align-items:center;gap:12px;width:100%;min-height:62px;padding:8px 14px;border:0;border-bottom:1px solid var(--lt-border,#dadce0);background:none;text-align:start}.rl-set>:last-child,.rl-set>:last-child>.rl-r{border-bottom:0}
    .rl-r>span{flex:1;min-width:0}.rl-r b,.rl-r small{display:block;overflow:hidden;text-overflow:ellipsis}.rl-r b{font-weight:600;white-space:nowrap}.rl-r small{font-size:13.5px;color:var(--lt-muted,#5c6570);line-height:1.35}.rl-r[data-new]{box-shadow:inset 3px 0 ${IN}}[dir=rtl] .rl-r[data-new]{box-shadow:inset -3px 0 ${IN}}
    .rl-f{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:50%;color:#fff;font-weight:650}
    .rl-x{padding:4px 14px 14px;border-bottom:1px solid var(--lt-border,#dadce0);background:var(--lt-surface-2,#f7f8fa)}.rl-o{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.rl-o button{display:flex;align-items:center;gap:8px;min-height:50px;padding:6px 10px;border:1.5px solid var(--lt-border,#dadce0);border-radius:14px;background:var(--lt-surface,#fff);text-align:start;font-size:14.5px;font-weight:600}.rl-o button[aria-pressed=true]{border-color:var(--lt-text,#1c1f24)}
    .rl-s{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:10px}.rl-s label{font-size:13px;color:var(--lt-muted,#5c6570)}.rl-s select{display:block;width:100%;min-height:44px;margin-top:3px;padding:0 10px;border:1px solid var(--lt-border,#dadce0);border-radius:12px;background:var(--lt-surface,#fff);color:var(--lt-text);font-size:16px}
    .rl-ft{display:flex;align-items:center;gap:10px;padding:10px 14px calc(10px + var(--lt-sab,0px));background:var(--lt-surface,#fff);border-top:1px solid var(--lt-border,#dadce0)}.rl-ft[hidden]{display:none}.rl-ft>span{flex:1;min-width:0;font-size:14px;line-height:1.35}
    .rl-b{min-height:46px;padding:0 18px;border:1px solid var(--lt-border,#dadce0);border-radius:14px;background:var(--lt-surface,#fff);font-weight:650}.rl-b:disabled{opacity:.45}.rl-w{width:100%;margin-top:10px}.rl-n{padding:22px 4px;text-align:center;color:var(--lt-muted,#5c6570)}.rl-num{font-variant-numeric:tabular-nums;unicode-bidi:isolate}
    @media (min-width:760px){.lt-rel{align-items:center}.lt-rel>section{width:min(760px,94%);height:min(860px,90%);border-radius:22px}.rl-o{grid-template-columns:repeat(3,1fr)}}`;

  const words = () => ({
    title: t("People and circles", "人與圈子", "人与圈子"), circles: t("Circles", "圈子", "圈子"), people: t("People", "人", "人"), find: t("Find", "搜尋", "搜索"), back: t("Back", "返回", "返回"), close: t("Close", "關閉", "关闭"),
    newC: t("New circle", "新圈子", "新圈子"), cname: t("Name of the circle", "圈子名稱", "圈子名称"), add: t("Add people", "加入成員", "加入成员"), rename: t("Rename", "改名", "改名"), drop: t("Remove this circle", "移除這個圈子", "移除这个圈子"), out: t("Take out", "移出", "移出"), more: t("More", "更多", "更多"), none: t("Nobody here yet", "這裡還沒有人", "这里还没有人"), nothing: t("Nothing", "不往來", "不往来"),
    open: t("What is open", "開放了什麼", "开放了什么"), put: t("They put me in", "對方把我放在", "对方把我放在"), known: t("Known by people I trust", "我信任的人也認識", "我信任的人也认识"), stranger: t("Not in my contacts", "不在我的聯絡人內", "不在我的联系人内"), every: t("Everyone", "所有人", "所有人"),
    same: t("As above", "跟上層", "跟上层"), asC: t("As their circles", "跟所屬圈子", "跟所属圈子"), only: t("Only this person", "只限此人", "只限此人"), s: t("They read mine", "對方讀我的", "对方读我的"), r: t("I read theirs", "我讀對方的", "我读对方的"), e: t("Both ways", "雙向", "双向"), tt: t("Both, and they may introduce others", "雙向，並可引介他人", "双向，并可引介他人"),
    often: t("How often", "多久一次", "多久一次"), what: t("What", "內容", "内容"), all: t("Everything", "全文", "全文"), l: t("Titles only", "只有目錄", "只有目录"), ld: t("Titles first, the rest daily", "先目錄，內容每日一次", "先目录，内容每日一次"), voice: t("Whose word", "接受誰的簽名", "接受谁的签名"), o: t("Also from others", "也收他人的", "也收他人的"), rr: t("Only our own", "只收雙方的", "只收双方的"),
    gain: t("Gain", "會得到", "会得到"), lose: t("Lose", "會失去", "会失去"), no: t("No one is affected", "沒有人受影響", "没有人受影响"), sign: t("Sign", "簽署", "签署"), cancel: t("Cancel", "取消", "取消"), done: t("Changed", "已更改", "已更改"), undo: t("Undo", "復原", "复原"), redo: t("Redo", "重做", "重做"), merge: t("Join into another circle", "併入另一個圈子", "并入另一个圈子"), by: t("Asked by", "提出者", "提出者"), choose: t("Choose", "選擇", "选择"), self: t("Fills itself", "自動入圈", "自动入圈"), any: t("In any of", "屬於任何一個", "属于任何一个"), every2: t("And in all of", "並同時屬於", "并同时属于"), not: t("But not in", "但不屬於", "但不属于"), bond: t("Our bond", "羈絆天數", "羁绊天数"), anyd: t("Any length", "不限", "不限"), byhand: t("Chosen by hand", "由我逐一選人", "由我逐一选人"), share: t("People I trust can see who is in it", "我信任的人可看到成員", "我信任的人可看到成员"), intro: t("may introduce others", "人可引介他人", "人可引介他人"),
  });
  const CLOCK = () => [[15, t("Live", "即時", "即时")], [60, "1m"], [900, "15m"], [3600, "1h"], [86400, t("Daily", "每日", "每日")], [604800, t("Weekly", "每週", "每周")], [2592000, t("Monthly", "每月", "每月")]];
  const NAMED = { Programs: ["程式", "程序"], Contacts: ["聯絡人", "联系人"], Profile: ["個人資料", "个人资料"], Activity: ["活動", "活动"], Store: ["儲存", "存储"], Topics: ["言論", "言论"], Keys: ["鑰匙", "钥匙"], Friends: ["朋友", "朋友"], Family: ["家人", "家人"], Following: ["關注", "关注"], Work: ["工作", "工作"], "Hub provider": ["Hub 提供者", "Hub 提供者"], Everyone: ["所有人", "所有人"], Bonds: ["羈絆", "羁绊"], chat: ["對話", "对话"] };
  const say = (s) => (NAMED[s] ? t(s, ...NAMED[s]) : String(s == null ? "" : s));
  const icon = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const BACK = icon("M14.5 5.500L8 12l6.500 6.500"), X = icon("M6 6l12 12M18 6L6 18"), GO = icon("M9.500 5.500L16 12l-6.500 6.500"), BACKARC = icon("M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3"), FWDARC = icon("M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3");
  const face = (n, k) => `<i class="rl-f" style="font-style:normal;background:hsl(${hue(k)} 42% 45%)">${esc(([...String(n || "?")][0] || "?").toUpperCase())}</i>`;
  /** Out above, in below; hollow = titles only. */
  function glyph(c) {
    if (!c || !c.mode) return `<svg width="38" height="30" viewBox="0 0 44 34" style="flex:none" aria-hidden="true"><path d="M17 17h10" stroke="var(--lt-border)" stroke-width="2.500" stroke-linecap="round"/></svg>`;
    const o = "SET".includes(c.mode), i = "RET".includes(c.mode), full = c.body !== "L", ar = (y, d, col) => `<path d="${d > 0 ? `M7 ${y - 4}h20v-3.500l8 7.500-8 7.500V${y + 4}H7z` : `M37 ${y - 4}H17v-3.500l-8 7.500 8 7.500V${y + 4}h20z`}" fill="${full ? col : "none"}" stroke="${col}" stroke-width="1.800" stroke-linejoin="round"/>`;
    return `<svg width="38" height="30" viewBox="0 0 44 34" style="flex:none" aria-hidden="true">${o && i ? `<g transform="translate(0 -1) scale(1 .85)">${ar(11, 1, OUT)}${ar(29, -1, IN)}</g>` : o ? ar(17, 1, OUT) : ar(17, -1, IN)}${c.mode === "T" ? `<circle cx="40" cy="5" r="3.500" fill="#b25fa8"/>` : ""}</svg>`;
  }

  const live = new WeakMap(); // kernel → close(): one panel at a time
  function panel(k, title, by) {
    const prev = live.get(k); if (prev) prev();
    if (!document.getElementById("lt-rel-css")) { const st = document.createElement("style"); st.id = "lt-rel-css"; st.textContent = CSS; document.head.appendChild(st); }
    const T = words(), el = document.createElement("div"), was = document.activeElement; el.className = "lt-rel"; el.setAttribute("data-sh-hold", "1");
    el.innerHTML = `<section role="dialog" aria-modal="true" aria-label="${esc(title)}"><header class="rl-hd"><button type="button" class="rl-i" data-a="back" aria-label="${esc(T.back)}" hidden>${BACK}</button><b></b><button type="button" class="rl-i" data-a="x" aria-label="${esc(T.close)}">${X}</button></header>${by ? `<div style="padding:0 16px 8px;background:var(--lt-surface);font-size:13px;color:var(--lt-muted)">${esc(T.by)} ${esc(by)}</div>` : ""}<div class="rl-bd"></div><footer class="rl-ft" hidden></footer></section>`;
    document.body.appendChild(el);
    return { el, T, bd: el.querySelector(".rl-bd"), ft: el.querySelector(".rl-ft"), hd: el.querySelector(".rl-hd b"), back: el.querySelector("[data-a=back]"), x: el.querySelector("[data-a=x]"), off() { el.remove(); if (was && was.isConnected && was.focus) was.focus(); } };
  }
  const caller = (o) => (Array.isArray(o._by) && o._by.length ? "/" + o._by.join("/") : "");
  const person = (x) => { const p = x && typeof x === "object" ? x : { pub: x }; return { pub: lc(p.pub || p.key), tid: String(p.tid || p.traceid || "").slice(0, 128) }; };
  const fail = (e) => { const m = String((e && e.message) || e); if (L().ui && L().ui.alert) L().ui.alert(m); };

  /** A list of people that stays quick at any size: found by the engine, drawn a page at a time. */
  function peopleList(k, T, box, o) {
    let next = null, gen = 0, q = "";
    const load = async (more) => {
      const g = ++gen, r = await k.call("relation.find", { q, where: o.circle ? { tags: [o.circle] } : {}, limit: PAGE, after: more ? next : undefined }); if (g !== gen || !box.isConnected) return;
      next = r.next; if (!more) box.innerHTML = ""; const old = box.querySelector("[data-more]"); if (old) old.remove();
      const items = r.items.concat(more || q ? [] : (o.extra || []).filter((p) => !r.items.some((x) => x.pub === p.pub)));
      for (const p of items) { const d = document.createElement("div"); d.innerHTML = o.row(p); const b = d.firstElementChild; box.appendChild(b); o.bind(b, p); }
      if (!box.children.length) box.innerHTML = `<p class="rl-n">${esc(T.none)}</p>`;
      if (next) { const b = document.createElement("button"); b.type = "button"; b.className = "rl-r"; b.dataset.more = 1; b.innerHTML = `<span><b>${esc(T.more)}</b></span><small class="rl-num">${box.children.length} / ${r.total}</small>`; b.onclick = () => load(true).catch(fail); box.appendChild(b); }
      if (o.total) o.total(r.total);
    };
    load().catch(fail); return { find: (v) => { q = v; load().catch(fail); }, again: () => load().catch(fail) };
  }
  const finder = (bd, T, fn) => { const i = bd.querySelector(".rl-find"); let w = 0; if (i) i.oninput = () => { clearTimeout(w); w = setTimeout(() => fn(i.value.trim()), 140); }; };

  function pick(k, p) {
    const o = Object.assign({}, p && typeof p === "object" ? p : {}), P = panel(k, o.title || words().choose, caller(o)), { T, bd, ft } = P, got = new Map();
    return new Promise((res) => {
      const end = (v) => { live.delete(k); P.off(); res(v); }; live.set(k, () => end(null)); P.x.onclick = () => end(null); P.el.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); end(null); } };
      P.hd.textContent = String(o.title || T.choose).slice(0, 80); bd.innerHTML = `<input class="rl-find" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" autocomplete="off"><div class="rl-set" style="margin-top:10px"></div>`;
      const foot = () => { ft.hidden = !o.many; if (!o.many) return; ft.innerHTML = `<span class="rl-num">${got.size}</span><button type="button" class="rl-b">${esc(T.choose)}</button>`; const b = ft.querySelector("button"); b.disabled = !got.size; b.onclick = () => end([...got.values()]); }; foot();
      const list = peopleList(k, T, bd.querySelector(".rl-set"), { circle: o.circle, row: (x) => `<button type="button" class="rl-r" aria-pressed="${got.has(x.pub)}">${face(x.name, x.pub)}<span><b>${esc(x.name)}</b><small>${esc(x.tid)}</small></span><i style="font-style:normal">${got.has(x.pub) ? "✓" : ""}</i></button>`, bind: (b, x) => { b.onclick = () => { const v = { tid: x.tid, pub: x.pub, name: x.name }; if (!o.many) return end([v]); if (got.has(x.pub)) got.delete(x.pub); else got.set(x.pub, v); b.setAttribute("aria-pressed", String(got.has(x.pub))); b.lastElementChild.textContent = got.has(x.pub) ? "✓" : ""; foot(); }; } });
      finder(bd, T, list.find); P.x.focus({ preventScroll: true });
    });
  }

  function open(k, p) {
    const o = Object.assign({}, p && typeof p === "object" ? p : {}), who = [].concat(o.who || []).map(person).filter((x) => PUB.test(x.pub) && x.pub !== k.id.pubHex).slice(0, 5000);
    const at = (Array.isArray(o.at) && Array.isArray(o.at[0]) ? o.at : Array.isArray(o.at) && o.at.some((x) => String(x).includes("/")) ? o.at : o.at ? [o.at] : []).map(segs).filter((x) => x.length).slice(0, 32);
    const P = panel(k, o.title || words().title, caller(o)), { T, bd, ft } = P, clocks = CLOCK();
    const tags = new Map(), laws = new Map(), info = new Map(); // what is pressed but not signed
    let whole = null, stack = [], result = { changed: 0, batch: null }, last = null, gen = 0, eff = 0, effT = 0, opened = "", names = new Map();
    const lk = (path, tag) => path.join("/") + "\n" + tag, changes = () => (whole ? whole.changes : [...laws.values(), ...[...tags].map(([pub, l]) => ({ pub, tid: (info.get(pub) || {}).tid || "", tags: l }))]);
    const label = (tag) => say(names.get(tag) || tag), clock = (f) => (clocks.find(([n]) => n >= f) || clocks[clocks.length - 1])[1];
    const brief = (c) => (!c || !c.mode ? T.nothing : { S: T.s, R: T.r, E: T.e, T: T.tt }[c.mode] + " · " + clock(c.freq) + (c.later ? " · " + T.ld : c.body === "L" ? " · " + T.l : ""));
    const tagsNow = (x) => tags.get(x.pub) || x.tags || [];
    function put(x, tag, on) { // one person in or out of one circle
      const base = (info.get(x.pub) || x).tags || [], cur = tagsNow(Object.assign({}, x, { tags: base })), nx = on ? [...new Set([...cur, tag])] : cur.filter((y) => y !== tag); if (!info.has(x.pub)) info.set(x.pub, { pub: x.pub, tid: x.tid, name: x.name, tags: base });
      if (nx.slice().sort().join("\n") === base.slice().sort().join("\n")) tags.delete(x.pub); else tags.set(x.pub, nx); whole = null; foot();
    }
    const head = (h, side) => `<div class="rl-h"><span>${esc(h)}</span>${side || ""}</div>`;
    const inRow = (x, tag) => { const on = tagsNow(x).includes(tag); return `<button type="button" class="rl-r" aria-pressed="${on}"${tags.has(x.pub) ? " data-new" : ""}>${face(x.name, x.pub)}<span><b>${esc(x.name)}</b><small>${esc(tagsNow(x).filter((y) => !inner(y)).map(label).join(" · ") || x.tid)}</small></span><i style="font-style:normal">${on ? "✓" : "+"}</i></button>`; };
    const ruleText = (r) => [r.any.length && r.any.map(label).join(" / "), r.all.length && "+ " + r.all.map(label).join(" + "), r.not.length && "− " + r.not.map(label).join(" − "), r.days && T.bond + " ≥ " + r.days].filter(Boolean).join(" · ");
    const go = (v) => { stack.push(v); opened = ""; paint().catch(fail); };

    return new Promise((res) => {
      const end = () => { live.delete(k); clearTimeout(effT); off(); P.off(); res(result); }, back = () => { if (stack.length > 1) { stack.pop(); opened = ""; paint().catch(fail); } else end(); };
      const off = k.on ? k.on("relation", () => { if (!changes().length && !opened) paint(true).catch(() => {}); }) : () => {};
      live.set(k, end); P.x.onclick = end; P.back.onclick = back; P.el.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); back(); } };
      stack = [who.length > 1 ? { v: "many" } : who.length ? { v: "person", x: who[0] } : o.circle ? { v: "circle", tag: String(o.circle) } : { v: "home", seg: "circles" }];
      paint().catch(fail); P.x.focus({ preventScroll: true });
    });

    /** The effect, from the real rules, then one signature for all of it. */
    function foot() {
      const ch = changes(), n = ch.length; clearTimeout(effT); ft.hidden = !n && !last;
      if (!n) { if (last) { ft.innerHTML = `<span role="status"><b>${esc(T.done)}</b></span><button type="button" class="rl-b">${esc(T.undo)}</button>`; ft.querySelector("button").onclick = async (e) => { e.target.disabled = true; try { await k.call("relation.undo", { batch: last }); last = null; result = { changed: 0, batch: null }; info.clear(); foot(); await paint(); } catch (x) { fail(x); } }; } return; }
      last = null; ft.innerHTML = `<span data-e>…</span><button type="button" class="rl-b" data-c>${esc(T.cancel)}</button><button type="button" class="rl-b" data-s>${esc(T.sign)} · <span class="rl-num">${n}</span></button>`;
      ft.querySelector("[data-c]").onclick = () => { tags.clear(); laws.clear(); whole = null; foot(); paint().catch(fail); };
      ft.querySelector("[data-s]").onclick = async (e) => {
        for (const b of ft.querySelectorAll("button")) b.disabled = true;
        try { const w = whole, r = w && w.act ? await k.call("relation.circle", w.act) : await k.call("relation.apply", { changes: ch }); result = { changed: result.changed + n, batch: r.batch }; last = r.batch; tags.clear(); laws.clear(); info.clear(); whole = null; if (w && w.after) w.after(); foot(); await paint(); } catch (x) { for (const b of ft.querySelectorAll("button")) b.disabled = false; fail(x); }
      };
      effT = setTimeout(async () => { const g = ++eff, r = await k.call("relation.preview", { changes: ch }).catch(() => null), el = ft.querySelector("[data-e]"); if (!r || g !== eff || !el) return; const side = (x, l, c) => (x.people ? `<b class="rl-num" style="color:${c}">${esc(l)} ${x.people}</b> ` : ""); el.innerHTML = (side(r.gain, T.gain, IN) + side(r.lose, T.lose, OUT) || esc(T.no)) + (r.introduces ? `<br><span class="rl-num">${r.introduces}</span> ${esc(T.intro)}` : ""); }, 120);
    }
    /** Realms as rows; one opens into its choices. `tag` is whose rule is written. */
    async function realms(box, v, tag, read) {
      const one = tag.startsWith("p:"), base = { tags: [tag], only: one, deep: true, changes: [...laws.values()] }, own = await k.call("relation.table", Object.assign(v.at ? { at: v.at } : at.length ? { paths: at } : { at: [] }, base)); if (!box.isConnected) return;
      const cells = read ? await read(own.cols.map((c) => c.path)) : null; if (!box.isConnected) return;
      box.innerHTML = "";
      own.cols.forEach((c, i) => {
        const key = lk(c.path, tag), mine = own.cells[tag + "\n" + c.path.join("/")] || null, c0 = cells ? cells[i] : mine, d = document.createElement("div"), full = "/" + c.path.join("/"), why = one ? (c0 && c0.mode ? (c0.why ? label(c0.why) : T.only) + " · " : "") : mine && !mine.own && mine.mode ? T.same + " · " : "";
        d.innerHTML = `<div class="rl-r"${laws.has(key) ? " data-new" : ""} style="padding:0;gap:0"><button type="button" class="rl-r" data-o aria-expanded="${opened === key}" style="border:0;flex:1;min-width:0">${glyph(c0)}<span><b>${esc(say(c.label))}</b><small>${esc(why + brief(c0))}${c.path.length > 1 || at.length ? "<br>" + esc(full) : ""}</small></span></button>${c.n ? `<button type="button" class="rl-i" data-d aria-label="${esc(T.more + " " + full)}">${GO}</button>` : ""}</div>${opened === key ? `<div class="rl-x"></div>` : ""}`;
        d.querySelector("[data-o]").onclick = () => { opened = opened === key ? "" : key; realms(box, v, tag, read).catch(fail); };
        if (c.n) d.querySelector("[data-d]").onclick = () => go(Object.assign({}, v, { at: c.path }));
        box.appendChild(d); if (opened !== key) return;
        const has = !!(mine && mine.own && mine.mode), cur = { mode: mine ? mine.mode : null, freq: (mine && mine.freq) || 3600, body: mine && mine.later ? "LD" : (mine && mine.body) || "D", voice: (mine && mine.voice) || "O" }, x = d.querySelector(".rl-x");
        const up = laws.has(key) ? laws.get(key).patch == null : one ? !has : !(mine && mine.own), set = (patch) => { laws.set(key, { path: c.path, tag, keep: true, ...(one ? { only: true } : {}), patch }); whole = null; foot(); realms(box, v, tag, read).catch(fail); };
        const patch = (m) => { const n = Object.assign({}, cur, m); return n.mode ? { mode: n.mode, freq: n.freq, xfer: n.body === "L" ? "L" : "D", audit: n.voice, ...(n.body === "LD" ? { later: Math.max(86400, n.freq + 1) } : {}) } : { mode: null }; };
        const opt = (on, m, l) => `<button type="button" data-m="${m}" aria-pressed="${on}">${glyph(m === "up" ? null : { mode: m || null, body: "D" })}<span>${esc(l)}</span></button>`;
        x.innerHTML = `<div class="rl-o">${opt(up, "up", one ? T.asC : T.same)}${one ? "" : opt(!up && !cur.mode, "", T.nothing)}${opt(!up && cur.mode === "S", "S", T.s)}${opt(!up && cur.mode === "R", "R", T.r)}${opt(!up && cur.mode === "E", "E", T.e)}${one ? "" : opt(!up && cur.mode === "T", "T", T.tt)}</div>${!up && cur.mode ? `<div class="rl-s"><label>${esc(T.often)}<select data-f="freq">${clocks.map(([n, l]) => `<option value="${n}"${clock(cur.freq) === l ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label><label>${esc(T.what)}<select data-f="body">${[["D", T.all], ["L", T.l], ["LD", T.ld]].map(([n, l]) => `<option value="${n}"${cur.body === n ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label><label>${esc(T.voice)}<select data-f="voice">${[["O", T.o], ["R", T.rr]].map(([n, l]) => `<option value="${n}"${cur.voice === n ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>` : ""}`;
        for (const b of x.querySelectorAll("[data-m]")) b.onclick = () => set(b.dataset.m === "up" ? null : patch({ mode: b.dataset.m || null }));
        for (const s of x.querySelectorAll("[data-f]")) s.onchange = () => set(patch({ [s.dataset.f]: s.dataset.f === "freq" ? +s.value : s.value }));
      });
    }

    async function paint(soft) {
      const v = stack[stack.length - 1], g = ++gen; P.back.hidden = stack.length < 2; const y = bd.scrollTop;
      const table = await k.call("relation.table", { at: [] }); if (g !== gen) return; for (const r of table.rows) names.set(r.tag, r.label);
      const rows = table.rows.filter((r) => !inner(r.tag)), usable = rows.filter((r) => !r.system && !r.rule && r.tag !== "everyone"), trail = v.at ? " › " + v.at.join(" › ") : "";
      if (v.v === "home") {
        P.hd.textContent = String(o.title || T.title).slice(0, 80);
        const col = at[0] || null, cell = col ? await k.call("relation.table", { paths: [col], changes: [...laws.values()] }) : null; if (g !== gen) return;
        bd.innerHTML = `<input class="rl-find" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" autocomplete="off"><div class="rl-seg">${["circles", "people"].map((s) => `<button type="button" class="rl-chip" data-s="${s}" aria-pressed="${v.seg === s}">${esc(T[s])}</button>`).join("")}</div>${col ? `<p style="margin:0 auto 8px;color:var(--lt-muted);font-size:14px;overflow-wrap:anywhere">/${esc(col.join("/"))}</p>` : ""}<div class="rl-set"></div>${v.seg === "circles" ? `<form style="display:flex;gap:8px;margin-top:12px"><input class="rl-find" name="n" maxlength="48" required aria-label="${esc(T.newC)}" placeholder="${esc(T.newC)}" autocomplete="off"><button class="rl-b">+</button></form>` : ""}`;
        for (const b of bd.querySelectorAll("[data-s]")) b.onclick = () => { v.seg = b.dataset.s; paint().catch(fail); };
        k.call("relation.history").then((H) => { const seg = bd.querySelector(".rl-seg"); if (!seg || g !== gen || !H || !(H.undo.length || H.redo.length)) return; const w = document.createElement("span"); w.style.cssText = "margin-inline-start:auto;display:flex"; w.innerHTML = [["undo", BACKARC], ["redo", FWDARC]].map(([n, i]) => `<button type="button" class="rl-i" data-h="${n}" aria-label="${esc(T[n])}" title="${esc(T[n])}"${H[n].length ? "" : " disabled style=\"opacity:.3\""}>${i}</button>`).join(""); seg.appendChild(w); for (const b of w.querySelectorAll("button")) b.onclick = async () => { b.disabled = true; try { await k.call("relation." + b.dataset.h, {}); info.clear(); last = null; result = { changed: result.changed + 1, batch: null }; foot(); await paint(true); } catch (x) { fail(x); } }; }).catch(() => {});
        const box = bd.querySelector(".rl-set"), opens = (r) => { const c = cell && cell.cells[r.tag + "\n" + col.join("/")]; if (cell) return [glyph(c), brief(c)]; const l = table.cols.filter((x) => (table.cells[r.tag + "\n" + x.path.join("/")] || {}).mode).map((x) => say(x.label)); return ["", l.join(" · ") || T.nothing]; };
        const circles = (q) => { box.innerHTML = rows.filter((r) => !q || (r.tag + " " + label(r.tag)).toLowerCase().includes(q.toLowerCase())).map((r) => { const [ic, tx] = opens(r); return `<button type="button" class="rl-r" data-t="${esc(r.tag)}">${ic || face(label(r.tag), "tag:" + r.tag)}<span><b>${esc(label(r.tag))}</b><small>${esc(tx)}</small></span><small class="rl-num">${r.n}</small></button>`; }).join("") || `<p class="rl-n">${esc(T.none)}</p>`; for (const b of box.querySelectorAll("[data-t]")) b.onclick = () => go({ v: "circle", tag: b.dataset.t }); };
        if (v.seg === "circles") { circles(""); finder(bd, T, circles); bd.querySelector("form").onsubmit = (e) => { e.preventDefault(); const n = e.target.n.value.trim().replace(/[\n/:]/g, " "); if (!n || inner(n)) return; go({ v: "circle", tag: n }); }; }
        else finder(bd, T, peopleList(k, T, box, { row: (x) => `<button type="button" class="rl-r">${face(x.name, x.pub)}<span><b>${esc(x.name)}</b><small>${esc((x.tags || []).filter((y) => !inner(y)).map(label).join(" · ") || x.tid)}</small></span></button>`, bind: (b, x) => { b.onclick = () => go({ v: "person", x }); } }).find);
      } else if (v.v === "circle") {
        const r = rows.find((x) => x.tag === v.tag), ruled = !!(r && r.rule), sys = v.tag === "everyone" || (r && r.system), fixed = sys || ruled; P.hd.textContent = label(v.tag) + trail;
        bd.innerHTML = `${head(T.open)}<div class="rl-set" data-l></div>${v.at || v.tag === "everyone" ? "" : `${head(T.people, `<b class="rl-num" data-n></b>`)}${sys ? "" : `<button type="button" class="rl-set rl-r" data-rule style="margin-bottom:10px;border:0"><span><b>${esc(ruled ? T.self : T.byhand)}</b><small>${esc(ruled ? ruleText(r.rule) : "")}</small></span>${GO}</button>`}${fixed ? "" : `<button type="button" class="rl-b" data-add style="width:100%;margin-bottom:10px">${esc(T.add)}</button>`}<input class="rl-find" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" autocomplete="off"><div class="rl-set" data-m style="margin-top:10px"></div>${sys || !r ? "" : `<label class="rl-set rl-r" style="margin-top:14px;cursor:pointer"><span><b>${esc(T.share)}</b></span><input type="checkbox" role="switch" style="width:22px;height:22px"${r.share ? " checked" : ""}></label><form style="display:flex;gap:8px;margin-top:14px"><input class="rl-find" name="n" maxlength="48" required aria-label="${esc(T.cname)}" value="${esc(v.tag)}" autocomplete="off"><button class="rl-b">${esc(T.rename)}</button></form><button type="button" class="rl-b rl-w" data-merge>${esc(T.merge)}</button><button type="button" class="rl-b rl-w" data-drop>${esc(T.drop)}</button>`}`}`;
        await realms(bd.querySelector("[data-l]"), v, v.tag); const box = bd.querySelector("[data-m]"); if (!box || g !== gen) return;
        const extra = [...tags].filter(([, l]) => l.includes(v.tag)).map(([pub]) => info.get(pub)), list = peopleList(k, T, box, { circle: v.tag, extra, total: (n) => { const e = bd.querySelector("[data-n]"); if (e) e.textContent = n; }, row: (x) => `<div class="rl-r" style="padding:0;gap:0"${tags.has(x.pub) ? " data-new" : ""}><button type="button" class="rl-r" style="border:0;flex:1;min-width:0" data-p>${face(x.name, x.pub)}<span><b${tagsNow(x).includes(v.tag) ? "" : ` style="text-decoration:line-through"`}>${esc(x.name)}</b><small>${esc(x.tid)}</small></span></button>${fixed ? "" : `<button type="button" class="rl-i" data-out aria-label="${esc(T.out + " " + x.name)}">${tagsNow(x).includes(v.tag) ? X : "+"}</button>`}</div>`, bind: (b, x) => { b.querySelector("[data-p]").onclick = () => go({ v: "person", x }); const u = b.querySelector("[data-out]"); if (u) u.onclick = () => { put(x, v.tag, !tagsNow(x).includes(v.tag)); list.again(); }; } });
        finder(bd, T, list.find); const q = (s) => bd.querySelector(s); if (q("[data-add]")) q("[data-add]").onclick = () => go({ v: "add", tag: v.tag }); if (q("[data-rule]")) q("[data-rule]").onclick = () => go({ v: "rule", tag: v.tag, r: Object.assign({ any: [], all: [], not: [], days: 0 }, r && r.rule), had: ruled });
        if (q("[role=switch]")) q("[role=switch]").onchange = (e) => k.call("people.share", [v.tag, e.target.checked]).catch((x) => { e.target.checked = !e.target.checked; fail(x); });
        const act = async (a, after) => { try { const d = await k.call("relation.circle", Object.assign({ dry: true }, a)); tags.clear(); laws.clear(); whole = { changes: d.changes, act: a, after }; foot(); } catch (x) { fail(x); } };
        if (q("form")) q("form").onsubmit = (e) => { e.preventDefault(); const n = e.target.n.value.trim(); if (n && n !== v.tag) act({ tag: v.tag, rename: n }, () => { v.tag = n; }); }; if (q("[data-merge]")) q("[data-merge]").onclick = () => go({ v: "merge", tag: v.tag, n: (r && r.n) || 0 }); if (q("[data-drop]")) q("[data-drop]").onclick = () => act({ tag: v.tag, drop: true }, () => { stack = stack.length > 1 ? stack.slice(0, -1) : [{ v: "home", seg: "circles" }]; });
      } else if (v.v === "merge") {
        // Two circles as two rounds that become one; who gains and who loses shows below before it is signed.
        P.hd.textContent = label(v.tag) + " →"; const pool = rows.filter((x) => x.tag !== v.tag && x.tag !== "everyone" && !x.system && !x.rule), R1 = (n) => Math.max(16, Math.min(46, 14 + Math.log2((n || 0) + 1) * 5)), pic = (a, c, on) => { const x = R1(a), y = R1(c); return `<svg width="${on ? 150 : 96}" height="96" viewBox="0 0 ${on ? 150 : 96} 96" aria-hidden="true" style="flex:none"><circle cx="${on ? 62 : 48}" cy="48" r="${x}" fill="hsl(${hue("tag:" + v.tag)} 45% 50% / .55)"/>${on ? `<circle cx="${62 + x * 0.8}" cy="48" r="${y}" fill="hsl(${hue("tag:" + on)} 45% 50% / .55)"/>` : ""}</svg>`; };
        bd.innerHTML = `<div style="display:flex;justify-content:center;padding:6px 0">${pic(v.n, (pool.find((x) => x.tag === v.into) || {}).n, v.into)}</div><div class="rl-set">${pool.map((x) => `<button type="button" class="rl-r" data-t="${esc(x.tag)}" aria-pressed="${v.into === x.tag}">${face(label(x.tag), "tag:" + x.tag)}<span><b>${esc(label(x.tag))}</b></span><small class="rl-num">${x.n}${v.into === x.tag ? " + " + v.n : ""}</small><i style="font-style:normal">${v.into === x.tag ? "✓" : ""}</i></button>`).join("") || `<p class="rl-n">${esc(T.none)}</p>`}</div>`;
        for (const b of bd.querySelectorAll("[data-t]")) b.onclick = async () => { v.into = b.dataset.t; try { const a = { tag: v.tag, mergeInto: v.into }, d = await k.call("relation.circle", Object.assign({ dry: true }, a)); tags.clear(); laws.clear(); whole = { changes: d.changes, act: a, after: () => { stack = [{ v: "home", seg: "circles" }, { v: "circle", tag: v.into }]; } }; foot(); paint(true).catch(fail); } catch (x) { fail(x); } };
      } else if (v.v === "rule") {
        // Which circles it holds, and what else is asked. Its effect on everyone shows below before it is signed.
        P.hd.textContent = T.self + " · " + label(v.tag); const pool = rows.filter((x) => x.tag !== v.tag && x.tag !== "everyone"), part = (k2, h) => `${head(h)}<div class="rl-wrap">${pool.map((x) => `<button type="button" class="rl-chip" data-k="${k2}" data-t="${esc(x.tag)}" aria-pressed="${v.r[k2].includes(x.tag)}">${esc(label(x.tag))}<small class="rl-num">${x.n}</small></button>`).join("")}</div>`;
        bd.innerHTML = `${part("any", T.any)}${part("all", T.every2)}${part("not", T.not)}${head(T.bond)}<div class="rl-wrap">${[[0, T.anyd], [7, "7d"], [40, "40d"], [180, "180d"], [365, "1y"], [1095, "3y"]].map(([n, l]) => `<button type="button" class="rl-chip" data-d="${n}" aria-pressed="${v.r.days === n}">${esc(l)}</button>`).join("")}</div>${v.had ? `<button type="button" class="rl-b rl-w" data-hand style="margin-top:22px">${esc(T.byhand)}</button>` : ""}`;
        const put2 = async (rule) => { try { if (rule && !rule.any.length && !rule.all.length && !rule.days) { whole = null; foot(); return; } const a = { tag: v.tag, rule }, d = await k.call("relation.circle", Object.assign({ dry: true }, a)); tags.clear(); laws.clear(); whole = { changes: d.changes, act: a, after: () => { stack.pop(); } }; foot(); } catch (x) { fail(x); } };
        for (const b of bd.querySelectorAll("[data-k]")) b.onclick = () => { const l = v.r[b.dataset.k], x = b.dataset.t; v.r = Object.assign({}, v.r, { any: v.r.any.filter((y) => y !== x), all: v.r.all.filter((y) => y !== x), not: v.r.not.filter((y) => y !== x) }); if (!l.includes(x)) v.r[b.dataset.k] = [...v.r[b.dataset.k], x]; paint(true).catch(fail); put2(v.r); };
        for (const b of bd.querySelectorAll("[data-d]")) b.onclick = () => { v.r = Object.assign({}, v.r, { days: +b.dataset.d }); paint(true).catch(fail); put2(v.r); };
        if (bd.querySelector("[data-hand]")) bd.querySelector("[data-hand]").onclick = () => put2(null);
      } else if (v.v === "add") {
        P.hd.textContent = T.add + " · " + label(v.tag); bd.innerHTML = `<input class="rl-find" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}" autocomplete="off"><div class="rl-set" style="margin-top:10px"></div>`;
        const bind = (b, x) => { b.onclick = () => { put(x, v.tag, !tagsNow(x).includes(v.tag)); const d = document.createElement("div"); d.innerHTML = inRow(x, v.tag); const n = d.firstElementChild; b.replaceWith(n); bind(n, x); n.focus({ preventScroll: true }); }; }; finder(bd, T, peopleList(k, T, bd.querySelector(".rl-set"), { row: (x) => inRow(x, v.tag), bind }).find);
      } else if (v.v === "many") {
        const all = await Promise.all(who.map(async (x) => { if (!info.has(x.pub)) { const tg = await k.call("people.tagsOf", x.pub).catch(() => []); info.set(x.pub, { pub: x.pub, tid: x.tid, name: x.tid.split("@")[0] || x.pub.slice(0, 8), tags: (tg || []).filter((y) => !y.startsWith("p:")) }); } return info.get(x.pub); })); if (g !== gen) return;
        P.hd.textContent = T.people + " · " + all.length; bd.innerHTML = `${head(T.circles)}<div class="rl-wrap">${usable.map((r) => { const n = all.filter((x) => tagsNow(x).includes(r.tag)).length; return `<button type="button" class="rl-chip" data-t="${esc(r.tag)}" aria-pressed="${n === all.length}">${esc(label(r.tag))}<small class="rl-num">${n}/${all.length}</small></button>`; }).join("")}</div>${head(T.people)}<div class="rl-set">${all.slice(0, 200).map((x, i) => `<button type="button" class="rl-r" data-i="${i}">${face(x.name, x.pub)}<span><b>${esc(x.name)}</b><small>${esc(tagsNow(x).filter((y) => !inner(y)).map(label).join(" · "))}</small></span></button>`).join("")}</div>`;
        for (const b of bd.querySelectorAll("[data-t]")) b.onclick = () => { const on = !all.every((x) => tagsNow(x).includes(b.dataset.t)); for (const x of all) put(x, b.dataset.t, on); paint(true).catch(fail); }; for (const b of bd.querySelectorAll("[data-i]")) b.onclick = () => go({ v: "person", x: all[+b.dataset.i] });
      } else {
        const x = v.x, [r, c, inc] = await Promise.all([k.call("relation.person", { pub: x.pub }), k.call("people.circle", [x.pub, x.tid]).catch(() => null), k.call("people.incoming").catch(() => [])]); if (g !== gen) return;
        // The address a program gives is only its word; what my own records say comes first.
        const tid = r.tid || x.tid || "", name = r.tid ? r.name : tid.split("@")[0] || x.pub.slice(0, 8), known = r.tags.length > 0, X0 = { pub: x.pub, tid, name, tags: r.tags }; if (!tags.has(x.pub)) info.set(x.pub, X0);
        const theirs = [...new Set((inc || []).filter((y) => y.pub === x.pub).map((y) => y.tag))].filter((y) => y && !inner(y)), now = tagsNow(X0), tally = (c && c.tally) || {}, list = [...new Set([...usable.map((y) => y.tag), ...now.filter((y) => !inner(y) && !rows.some((z) => z.tag === y && (z.system || z.rule)))])].sort((a, b) => (tally[b] || 0) - (tally[a] || 0)); P.hd.textContent = name + trail;
        bd.innerHTML = `${v.at ? "" : `<div style="display:flex;align-items:center;gap:12px;padding:6px 4px">${face(name, x.pub)}<span style="min-width:0;flex:1"><b style="display:block;overflow-wrap:anywhere">${esc(tid || name)}</b><small class="rl-num" style="color:var(--lt-muted)">${esc(x.pub.slice(0, 4) + " " + x.pub.slice(4, 8) + " … " + x.pub.slice(-4))}${known ? "" : " · " + esc(T.stranger)}</small></span></div>${r.of ? `<p style="margin:4px auto;color:var(--lt-muted);font-size:14px">${esc(T.known)} · <span class="rl-num">${r.vouchers.length}/${r.of}</span></p>` : ""}${theirs.length ? `<p style="margin:4px auto;color:var(--lt-muted);font-size:14px">${esc(T.put)} · ${esc(theirs.map(label).join(" · "))}</p>` : ""}${head(T.circles)}<div class="rl-wrap">${list.map((y) => `<button type="button" class="rl-chip" data-t="${esc(y)}" aria-pressed="${now.includes(y)}">${esc(label(y))}${tally[y] ? `<small class="rl-num" title="${esc(T.known)}">${tally[y]}</small>` : ""}</button>`).join("")}<button type="button" class="rl-chip" data-new>+</button></div>${now.some((y) => rows.some((z) => z.tag === y && z.rule)) ? `<p style="margin:8px auto 0;color:var(--lt-muted);font-size:14px">${esc(T.self)} · ${esc(now.filter((y) => rows.some((z) => z.tag === y && z.rule)).map(label).join(" · "))}</p>` : ""}`}${head(T.open)}<div class="rl-set" data-l></div>`;
        for (const b of bd.querySelectorAll("[data-t]")) b.onclick = () => { put(X0, b.dataset.t, !tagsNow(X0).includes(b.dataset.t)); paint(true).catch(fail); };
        const nw = bd.querySelector("[data-new]"); if (nw && nw.tagName === "BUTTON") nw.onclick = async () => { const n = String((await L().ui.prompt(T.newC)) || "").trim().replace(/[\n/:]/g, " ").slice(0, 48); if (n && !inner(n)) { put(X0, n, true); paint(true).catch(fail); } };
        await realms(bd.querySelector("[data-l]"), v, "p:" + x.pub, async (paths) => (await k.call("relation.person", { pub: x.pub, paths, changes: [...laws.values(), { pub: x.pub, tags: tagsNow(X0) }] })).now);
      }
      if (soft && g === gen) bd.scrollTop = y; else if (g === gen) bd.scrollTop = 0;
    }
  }

  window.LT = Object.assign(window.LT || {}, { Relate: { panel, open, pick } });
  if (window.LT && LT.registerSource) LT.registerSource("core/relate.js", __lt_core_relate);
})();
