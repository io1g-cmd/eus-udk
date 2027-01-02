// hub/consense — ConSense: where trust is run. Everything on EUS is who × where × what they may
// do × how it is decided; the four screens are those four, from one lamp to a whole world:
//   home  (now)     what asks for my word, whatever program asks, and the ways that answer for me
//   map   (ties)    everyone, as a network to walk and a policy to edit, with its effect shown first
//   table (rounds)  settling matters together at each realm, results carried up level by level
//   me              my name, my key, who acts for me, trust points, versions
// Parts, each signed and versioned on its own: case (one matter) · worth (TP) · people (one person,
// talk) · field · tie · link · setting · guide. Engines: core/matter.js, relation.js, round.js, bond.js.
// Nothing here knows any app: what is shown and what can be pressed is what programs signed.
LT.registerApp("consense", function (kernel, container, LT, target) {
  const SELF = ["hub", "consense"];
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const zh = (en, tw, cn) => {
    if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, tw, cn);
    const L = ((LT.ui && LT.ui.lang) || navigator.language || "").toLowerCase();
    if (L.startsWith("zh")) return (L.includes("cn") || L.includes("hans")) ? (cn || tw) : tw;
    return en;
  };
  const icon = (d, n) => `<svg viewBox="0 0 24 24" width="${n || 22}" height="${n || 22}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const I = {
    home: "M4 11.500L12 4.500l8 7M6.500 10v9h11v-9M12 19v-5",
    map: "M12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM5 7.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 8.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 20.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18.500 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.500 7l3.700 3.300M17.300 7.700l-3.200 2.700M7.500 17.200l2.800-3.400M17 16.700l-3-3",
    people: "M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 19.500c.500-3.500 3-5.500 6.500-5.500s6 2 6.500 5.500M16 5a3.300 3.300 0 0 1 0 6.300M18 14.500c2 .800 3.200 2.500 3.500 5",
    table: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2.500v1M12 20.500v1M2.500 12h1M20.500 12h1M5.300 5.300l.700.700M18 18l.700.700M18.700 5.300l-.700.700M6 18l-.700.700",
    me: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20c.700-4 3.600-6 7.500-6s6.800 2 7.500 6",
    scan: "M4 8V5.500A1.500 1.500 0 0 1 5.500 4H8M16 4h2.500A1.500 1.500 0 0 1 20 5.500V8M20 16v2.500a1.500 1.500 0 0 1-1.500 1.500H16M8 20H5.500A1.500 1.500 0 0 1 4 18.500V16M12 8.500v7M8.500 12h7",
    yes: "M5 12.500l4.500 4.500L19 7.500", next: "M9.500 5.500L16 12l-6.500 6.500", pen: "M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500", talk: "M4.500 6h15v10.500H11L7 20v-3.500H4.500z",
    back: "M14.500 5.500L8 12l6.500 6.500", plus: "M12 5v14M5 12h14", send: "M5 12h13M12.500 6l6 6-6 6",
    find: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15.500 15.500L20 20", call: "M6 4h3l1.500 4.500-2 1.500a11 11 0 0 0 5.500 5.500l1.500-2L20 15v3a2 2 0 0 1-2 2C10.500 20 4 13.500 4 6a2 2 0 0 1 2-2z",
    out: "M7 17L17 7M9 7h8v8", in: "M17 7L7 17M7 9v8h8", crack: "M11 3l2.500 7-4 3L12 21", close: "M6 6l12 12M18 6L6 18",
    photo: "M4 6h16v13H4zM4 16l4.500-4.500 4 4 2.500-2.500L20 17M15.500 9.500h.01", file: "M7 3.500h7l4 4v13H7zM14 3.500v4h4", mic: "M12 4a2.500 2.500 0 0 0-2.500 2.500V12a2.500 2.500 0 0 0 5 0V6.500A2.500 2.500 0 0 0 12 4zM6.500 11.500a5.500 5.500 0 0 0 11 0M12 17v3.500",
    lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v10H5zM12 14v2.500", pin: "M12 21s6.500-6 6.500-11a6.500 6.500 0 0 0-13 0c0 5 6.500 11 6.500 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", field: "M12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM4.500 5.500h.01M19.500 7h.01M5.500 18.500h.01M18.500 18h.01M6.500 7.200l3.500 3M17.800 8l-3.500 2.600M7 17.300l3.200-3M17 16.800l-2.800-2.500", list: "M8 6.500h12M8 12h12M8 17.500h12M4 6.500h.01M4 12h.01M4 17.500h.01",
    layers: "M12 3.500l8 4.200-8 4.200-8-4.200zM4 12l8 4.200 8-4.200M4 16.300l8 4.200 8-4.200", kin: "M12 20s-7-4.300-7-9.500A3.800 3.800 0 0 1 12 8a3.800 3.800 0 0 1 7 2.500C19 15.700 12 20 12 20z",
    devs: "M3.500 5h12v9h-12zM8 18h3M9.500 14v4M17.500 9h3.500v10h-3.500z", thing: "M7 9h10v9H7zM12 9V5.500M12 4.500h.01M10 13h.01M14 13h.01M4.500 12v3M19.500 12v3",
    team: "M4 19.500v-9h6v9M14 19.500v-15h6v15M2.500 19.500h19M7 13.500h.01M17 8h.01M17 12h.01M17 16h.01", book: "M5 5.500c3-1 5-.500 7 1 2-1.500 4-2 7-1v13c-3-1-5-.500-7 1-2-1.500-4-2-7-1zM12 6.500v13",
  };
  const ic = (n, s) => icon(I[n], s);
  const TABS = [
    { id: "home", label: zh("Now", "此刻", "此刻") }, { id: "map", label: zh("Ties", "關係", "关系") },
    { id: "table", label: zh("Round table", "圓桌", "圆桌") }, { id: "me", label: zh("Me", "我", "我") },
  ];
  const SCREENS = new Set(["home", "map", "people", "table", "me", "worth", "setting", "about", "outer"]);
  const MOD_RE = /^[a-z][a-z0-9_-]{0,31}$/;

  // ---- kit: what every part draws with, so one person or one amount looks the same everywhere ----
  const DAY = 86400000, IN = "#0fa597", OUT = "#e07b2a";
  const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  const fmt = (u, d) => {
    const v = (Number(u) || 0) / 1e6, a = Math.abs(v), n = d != null ? d : a >= 10000 ? 0 : a >= 100 ? 1 : 2;
    return v.toLocaleString("en-US", { minimumFractionDigits: n, maximumFractionDigits: n });
  };
  // The language itself, never a word to be looked up: a code goes in no word list.
  const lang = () => String((LT.Lang && LT.Lang.code && LT.Lang.code()) || navigator.language || "en");
  const big = (n) => { const L = lang(); return n < 10000 ? Number(n).toLocaleString("en-US") : new Intl.NumberFormat(L, { notation: "compact", maximumFractionDigits: 1 }).format(n); };
  /** Words a program signed: plain, or one per language. */
  // Fixed words the engines use for roots, circles and states: said in the reader's language.
  const SAID = { Programs: ["程式", "程序"], Contacts: ["聯絡人", "联系人"], Profile: ["個人資料", "个人资料"], Activity: ["活動", "活动"], Store: ["儲存", "存储"], Topics: ["言論", "言论"], Keys: ["鑰匙", "钥匙"], Friends: ["朋友", "朋友"], Family: ["家人", "家人"], Following: ["關注", "关注"], Work: ["工作", "工作"], "Hub provider": ["Hub 提供者", "Hub 提供者"], Everyone: ["所有人", "所有人"], Bonds: ["羈絆", "羁绊"], "More circles": ["更多圈子", "更多圈子"], "Direct contacts": ["直接認識", "直接认识"], Unvouched: ["未有人認識", "未有人认识"], "40+ days": ["40 天以上", "40 天以上"], "Growing (<40d)": ["成長中（未滿 40 天）", "成长中（未满 40 天）"], Paused: ["休息中", "休息中"], Faded: ["褪色", "褪色"], chat: ["對話", "对话"],
    "tags in path laws have 0 members": ["個圈子有權限但沒有人", "个圈子有权限但没有人"], "paths are open to everyone": ["個領域對所有人開放", "个领域对所有人开放"] };
  const PART = [[/^have reach with no recorded contact for (\d+) days$/, "have reach with no recorded contact for {n} days", "人仍有權限，但 {n} 天沒有往來", "人仍有权限，但 {n} 天没有往来"], [/^grants expire within (\d+) days$/, "grants expire within {n} days", "項授權在 {n} 天內到期", "项授权在 {n} 天内到期"]];
  const said = (s) => { const w = SAID[s]; if (w) return zh(s, w[0], w[1]); for (const [re, en, tw, cn] of PART) { const m = re.exec(s); if (m) return zh(en, tw, cn).replace("{n}", m[1]); } return LT.Lang ? LT.Lang.t(s, s, s) : s; };
  const tx = (v) => { if (v == null || typeof v !== "object" || Array.isArray(v)) return v == null ? "" : said(String(v)); const k = lang().toLowerCase(), z = k.startsWith("zh"); return String(v[k] || v[lang()] || v[k.split("-")[0]] || (z && (v["zh-tw"] || v["zh-cn"])) || (v.en && said(String(v.en))) || Object.values(v)[0] || ""); };
  const ago = (ts) => { const m = Math.max(0, Date.now() - ts); return m < 6e4 ? zh("now", "剛剛", "刚刚") : m < 36e5 ? Math.round(m / 6e4) + "m" : m < DAY ? Math.round(m / 36e5) + "h" : Math.round(m / DAY) + "d"; };
  /** A face: the ring is the first 40 days, the dot is "here now", the crack is a faded key. */
  function face(p, size) {
    const s = size || 48, r = s / 2 - 2, c = 2 * Math.PI * r, n = p.bond ? Math.min(1, p.bond.n / 40) : 0, faded = p.bond && p.bond.state === "faded";
    const name = String(p.name || p.tid || "?").trim(), ch = p.kind === "group" ? ic("people", s * 0.45) : esc([...name][0] || "?").toUpperCase();
    return `<span class="cs-face" style="width:${s}px;height:${s}px;font-size:${Math.round(s * 0.38)}px"><i style="background:${faded ? "var(--lt-border)" : `hsl(${hue(p.pub || p.gid || name)} 42% 45%)`}">${faded ? `<em style="color:var(--lt-danger)">${ic("crack", s * 0.6)}</em>` : ch}</i>`
      + (p.bond && !faded ? `<svg viewBox="0 0 ${s} ${s}" aria-hidden="true"><circle cx="${s / 2}" cy="${s / 2}" r="${r}" fill="none" stroke="var(--lt-border)" stroke-width="2.5"/><circle cx="${s / 2}" cy="${s / 2}" r="${r}" fill="none" stroke="${IN}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${c * n} ${c}" transform="rotate(-90 ${s / 2} ${s / 2})"/></svg>` : "")
      .replace("</i>", /^data:image\//.test(p.avatar || "") && !faded ? `<img src="${esc(p.avatar)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></i>` : "</i>") + (p.online ? "<b></b>" : "") + "</span>";
  }
  /** Which way the room leans: amber is mine to send, teal is theirs. */
  const tug = (b, h) => { const t = Math.max(1, b.rooms.out + b.rooms.in); return `<span class="cs-tug" style="height:${h || 4}px" aria-hidden="true"><i style="width:${b.rooms.out / t * 100}%"></i></span>`; };
  function hold(btn, fn) {
    let t = 0;
    const stop = () => { clearTimeout(t); btn.classList.remove("hold"); };
    const start = () => { if (btn.disabled) return; btn.classList.add("hold"); clearTimeout(t); t = setTimeout(() => { stop(); if (btn.isConnected) fn(); }, 650); };
    btn.onpointerdown = start; btn.onpointerup = btn.onpointerleave = btn.onpointercancel = btn.onblur = btn.onkeyup = stop;
    btn.oncontextmenu = (e) => e.preventDefault();
    btn.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(); } };
  }
  const fail = (e) => { const m = String((e && e.message) || e); if (m !== "cancelled" && LT.ui && LT.ui.alert) LT.ui.alert(m); };
  /** One sheet at a time: from the bottom under a thumb, centred on a desk. Returns { el, close }. */
  let sheetOff = null;
  /** over: on top of the one that is open, which is there again when this one closes. */
  function sheet(title, html, onClose, over) {
    const under = over ? sheetOff : null; if (sheetOff && !over) sheetOff();
    const back = document.activeElement, w = document.createElement("div");
    w.className = "cs-sheet";
    w.innerHTML = `<section role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><b>${esc(title)}</b><button type="button" class="cs-ib" aria-label="${esc(zh("Close", "關閉", "关闭"))}">${ic("close")}</button></header><div class="cs-sheet-bd">${html}</div></section>`;
    const close = () => { if (sheetOff !== close) return; sheetOff = under; w.remove(); if (onClose) onClose(); if (back && back.isConnected && back.focus) back.focus(); };
    sheetOff = close;
    w.onclick = (e) => { if (e.target === w) close(); };
    w.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    w.querySelector("header button").onclick = close;
    root.appendChild(w);
    w.querySelector("header button").focus({ preventScroll: true });
    return { el: w.querySelector(".cs-sheet-bd"), close };
  }

  let toastT = 0;
  function toast(text, label, fn) {
    clearTimeout(toastT); for (const x of root.querySelectorAll(".cs-toast")) x.remove();
    const d = document.createElement("div"); d.className = "cs-toast"; d.setAttribute("role", "status");
    d.innerHTML = `<span>${esc(text)}</span>${fn ? `<button type="button">${esc(label)}</button>` : ""}`; root.appendChild(d);
    if (fn) d.querySelector("button").onclick = () => { d.remove(); Promise.resolve(fn()).catch(fail); };
    toastT = setTimeout(() => d.remove(), 9000);
  }

  container.innerHTML = `
    <style>
      .cs-root{position:relative;display:grid;grid-template:minmax(0,1fr) auto/minmax(0,1fr);height:100%;font:16px/1.45 var(--lt-font,system-ui,sans-serif);color:var(--lt-text,#1c1f24);background:var(--lt-bg,#eef1f4);padding-top:var(--lt-sat,0px);box-sizing:border-box;overflow:hidden}
      .cs-root *{box-sizing:border-box}
      .cs-root button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
      .cs-root input,.cs-root textarea,.cs-root select{font:inherit;font-size:16px;color:inherit}
      .cs-root :focus-visible{outline:2px solid var(--lt-accent,#1a73e8);outline-offset:2px}
      :where(.cs-root) button{padding:0;border-radius:0;font-weight:inherit}.cs-root .cs-nav svg{width:24px;height:24px;flex:none}.cs-root select{width:auto}.cs-root select.cs-in{width:100%}
      .cs-slot{min-height:0;min-width:0;overflow:auto;position:relative;overscroll-behavior:contain}
      .cs-root .cs-nav{display:grid;grid-template-columns:1fr 1fr 64px 1fr 1fr;align-items:center;padding:4px 6px calc(4px + var(--lt-sab,0px));background:var(--lt-surface,#fff);border-top:1px solid var(--lt-border,#dadce0)}
      .cs-root .cs-nav button{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;height:52px;border:0;border-radius:14px;background:none;color:var(--lt-muted,#5c6570);font-size:12px;font-weight:600}
      .cs-root .cs-nav button[aria-current=page]{color:var(--lt-accent,#1a73e8)}
      .cs-root .cs-nav .cs-add{width:52px;margin:auto;border-radius:18px;background:var(--lt-text,#1c1f24);color:var(--lt-surface,#fff)}
      .cs-nav [data-n]:not([data-n=""])::after{content:attr(data-n);position:absolute;top:3px;left:calc(50% + 5px);min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--lt-danger,#d93025);color:#fff;font:650 11px/18px var(--lt-font,sans-serif);text-align:center}
      .cs-root.cs-deep .cs-nav{display:none}
      .cs-tl{display:inline-grid;place-items:center;flex:none;border-radius:28%;overflow:hidden;color:#fff;font-weight:650;line-height:1;vertical-align:middle}.cs-tl img{width:100%;height:100%;object-fit:cover;display:block}
      .cs-fx{display:grid;gap:12px;padding-bottom:8px}.cs-fh{display:flex;align-items:center;gap:14px}.cs-fh b{display:block;font-size:22px}.cs-fx small{color:var(--lt-muted)}.cs-fr{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--lt-border)}.cs-fr .p{flex:1;min-width:0;font:13px/1.5 var(--lt-mono,monospace);overflow-wrap:anywhere;user-select:text}.cs-br{flex:0 1 130px;height:8px;border-radius:4px;background:#aab4bd;overflow:hidden}.cs-br i{display:block;height:100%;background:#0b8f84}.cs-fw{padding:12px 14px;border-radius:14px;background:#e0a02022}.cs-fw.bad{background:#d9302522}
      .cs-note{padding:24px;color:var(--lt-muted,#5c6570)}
      .cs-face{position:relative;display:inline-block;flex:none;font-weight:650;color:#fff}
      .cs-face>i{position:absolute;inset:5px;display:grid;place-items:center;border-radius:50%;font-style:normal;overflow:hidden}
      .cs-face>svg{position:absolute;inset:0;width:100%;height:100%}
      .cs-face>b{position:absolute;right:1px;bottom:1px;width:26%;height:26%;max-width:13px;max-height:13px;border-radius:50%;background:#2fae60;border:2px solid var(--lt-surface,#fff)}
      .cs-face em{display:grid}
      .cs-tug{display:block;border-radius:9px;overflow:hidden;background:${IN}}
      .cs-tug i{display:block;height:100%;background:${OUT}}
      .cs-ib{display:grid;place-items:center;flex:none;width:44px;height:44px;border:0;border-radius:14px;background:none}
      .cs-b{min-height:44px;padding:0 18px;border:1px solid var(--lt-border,#dadce0);border-radius:14px;background:var(--lt-surface,#fff);font-weight:650}
      .cs-root .cs-b.p{border:0;background:var(--lt-text,#1c1f24);color:var(--lt-surface,#fff)}
      .cs-b:disabled{opacity:.4;cursor:default}
      .cs-chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px}
      .cs-chip{flex:none;min-height:38px;padding:0 14px;border:1px solid var(--lt-border,#dadce0);border-radius:19px;background:var(--lt-surface,#fff);font-size:14px;font-weight:600}
      .cs-root .cs-chip[aria-pressed=true]{background:var(--lt-text,#1c1f24);border-color:transparent;color:var(--lt-surface,#fff)}
      .cs-chip small{opacity:.6;margin-left:5px}
      .cs-sheet{position:absolute;inset:0;z-index:20;display:flex;align-items:flex-end;justify-content:center;background:rgba(10,14,20,.45)}
      .cs-sheet>section{width:100%;max-height:88%;display:flex;flex-direction:column;border-radius:22px 22px 0 0;background:var(--lt-surface,#fff);padding-bottom:var(--lt-sab,0px)}
      .cs-sheet header{display:flex;align-items:center;padding:10px 8px 2px 20px}
      .cs-sheet header b{flex:1;font-size:18px}
      .cs-sheet-bd{overflow:auto;padding:8px 20px 20px}
      .cs-in{width:100%;min-height:48px;padding:10px 14px;border:1px solid var(--lt-border,#dadce0);border-radius:14px;background:var(--lt-surface-2,#f7f8fa)}
      .cs-toast{position:absolute;left:12px;right:12px;bottom:calc(74px + var(--lt-sab,0px));z-index:15;display:flex;align-items:center;gap:12px;max-width:520px;margin:0 auto;min-height:52px;padding:4px 8px 4px 18px;border-radius:16px;background:var(--lt-text,#1c1f24);color:var(--lt-surface,#fff)}
      .cs-toast span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cs-toast button{min-height:44px;padding:0 16px;border:0;border-radius:12px;background:none;font-weight:650}
      .cs-crumb{display:flex;align-items:center;gap:0;min-width:0;overflow-x:auto;scrollbar-width:none}.cs-crumb button{flex:none;min-height:44px;padding:0 8px;border:0;background:none;font-weight:600;color:var(--lt-muted);white-space:nowrap}.cs-crumb button:last-of-type{color:var(--lt-text);font-size:20px;font-weight:650}.cs-crumb i{color:var(--lt-border);font-style:normal}
      .num{font-variant-numeric:tabular-nums;unicode-bidi:isolate}[dir=rtl] .hm-tp,[dir=rtl] .ti-ends span,[dir=rtl] .ti-way{direction:ltr}
      @media (min-width:900px){
        .cs-root{grid-template:minmax(0,1fr)/76px minmax(0,1fr)}
        .cs-root .cs-nav,.cs-root.cs-deep .cs-nav{display:flex;flex-direction:column;justify-content:flex-start;gap:8px;order:-1;padding:14px 8px;border:0;border-right:1px solid var(--lt-border,#dadce0)}
        .cs-root .cs-nav button{width:60px;height:58px}
        .cs-root .cs-nav button[aria-current=page]{background:var(--lt-accent-soft,#e8f0fe)}
        .cs-root .cs-nav .cs-add{order:9;margin:auto 0 0;height:52px}
        .cs-sheet{align-items:center}
        .cs-sheet>section{width:min(520px,92%);border-radius:22px}
      }
    </style>
    <div class="cs-root"><main class="cs-slot"></main><nav class="cs-nav">${TABS.map((t, i) => (i === 2 ? `<button type="button" class="cs-add" data-tab="people" data-n="" aria-label="${esc(zh("Talk", "互通", "互通"))}">${ic("talk", 26)}</button>` : "") + `<button type="button" data-tab="${t.id}" data-n="">${ic(t.id)}<span>${esc(t.label)}</span></button>`).join("")}</nav></div>`;
  const root = container.querySelector(".cs-root"), slotEl = container.querySelector(".cs-slot"), navEl = container.querySelector(".cs-nav");

  const mods = new Map();   // id → { id, hash, path, mod }
  const state = { target, pick: null, settingTarget: "" };
  let active = "", activeMod = null, gen = 0, alive = true, link = null;

  function unmountActive() {
    if (sheetOff) sheetOff();
    root.classList.remove("cs-deep");
    if (activeMod && typeof activeMod.unmount === "function") { try { activeMod.unmount(); } catch {} }
    activeMod = null;
  }
  // Resolve one extensionless child from the signed tree. Keyed by (id, hash), so choosing another
  // version of a part reloads only that part.
  async function load(id, force) {
    if (!MOD_RE.test(id)) throw new Error("bad part id");
    const path = [...SELF, id];
    const [verdict, src] = await Promise.all([
      kernel.db.verdict ? kernel.db.verdict(path).catch(() => null) : null,
      kernel.db.resolveText(path),
    ]);
    const hash = (verdict && verdict.hash) || "", cached = mods.get(id);
    if (!force && cached && (!hash || cached.hash === hash)) return cached;
    if (src == null) throw new Error("no signed source at /" + path.join("/"));
    const mod = new Function("kernel", "LT", "target", src)(kernel, LT, target);
    if (!mod || typeof mod !== "object") throw new Error("/" + path.join("/") + " is not a part");
    const rec = { id, hash, path, mod };
    mods.set(id, rec);
    return rec;
  }
  /** People and talk data, opened once and shared by every screen. */
  let linkP = null, linkOff = null; const tagName = new Map();
  const openLink = () => linkP || (linkP = load("link").then((r) => r.mod.open()).then((l) => {
    if (!alive) { l.close(); return l; }
    link = l; linkOff = l.on(badge); badge();
    l.tags().then((ts) => { for (const t of ts) tagName.set(t.tag, t.label); }).catch(() => {}); return l;
  }).catch((e) => { linkP = null; throw e; }));
  let badgeT = 0;
  function badge() {
    clearTimeout(badgeT);
    badgeT = setTimeout(async () => {
      if (!alive || !link) return;
      const c = await link.counts().catch(() => null);
      if (!c || !alive) return;
      const put = (id, n) => { navEl.querySelector(`[data-tab=${id}]`).dataset.n = n > 99 ? "99+" : n > 0 ? n : ""; };
      const v = await kernel.call("matter.view", { at: [], state: "open", limit: 1 }).catch(() => null);
      if (alive) { put("home", v ? v.late || 0 : c.asks); put("people", c.unread || 0); }
    }, 150);
  }

  async function show(id, opts) {
    if (!alive) return;
    const next = SCREENS.has(id) ? id : "home", g = ++gen;
    unmountActive();
    active = next;
    if (opts && "pick" in opts) state.pick = opts.pick;
    if (opts && opts.about) state.about = opts.about;
    for (const b of navEl.querySelectorAll("[data-tab]")) { if (b.dataset.tab === ({ setting: "me", worth: "me", about: state.from || "home", outer: "me" }[next] || next)) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
    slotEl.innerHTML = "";
    slotEl.scrollTop = 0;
    try {
      const [rec, lk] = await Promise.all([load(next, !!(opts && opts.force)), openLink()]);
      if (g !== gen || !alive) return;
      activeMod = rec.mod;
      await rec.mod.render(slotEl, Object.assign({ link: lk }, base, { moduleId: next, moduleHash: rec.hash }));
    } catch (e) {
      if (g === gen && alive) slotEl.innerHTML = `<div class="cs-note" role="alert">${esc(String(e.message || e))}</div>`;
    }
  }
  /** What a card may say, in this order; every line is optional and written by its owner. */
  const PROFILE = [["name", zh("Name", "名字", "名字"), 80], ["about", zh("A line about me", "一句介紹", "一句介绍"), 140], ["work", zh("What I do", "我做什麼", "我做什么"), 120], ["place", zh("Where I am", "所在地", "所在地"), 80], ["langs", zh("Languages", "語言", "语言"), 120], ["link", zh("Link", "連結", "链接"), 200]];
  const TH = { path: zh("Full address", "完整位址", "完整地址"), by: zh("Made by", "出自", "出自"), signed: zh("Signed by", "簽署", "签署"), mine: zh("people I reach", "我連繫到的人", "我联系到的人"), same: zh("Another one has the same name", "另有同名的", "另有同名的"), none: zh("Nobody has signed it", "沒有人簽署", "没有人签署"), look: zh("Is it the real one?", "看真偽", "看真伪") };
  /** The picture of a thing (able.card): its own, its program's, or the first letter of its name. */
  const tile = (c, size) => { const z = size || 40, n = (c && c.name) || "?"; return `<span class="cs-tl" style="width:${z}px;height:${z}px;font-size:${Math.round(z * .44)}px;background:${c && c.icon ? "none" : c && c.pic ? "#0b8f841f" : `hsl(${hue(c && c.path ? c.path.join("/") : n)} 45% 45%)`}">${c && c.icon ? `<img alt="" src="${esc(c.icon)}">` : c && c.pic ? c.pic : esc([...n][0].toUpperCase())}</span>`; };
  /** For whoever wants to be sure: the whole address, who made it, how many of my people stand behind it, and its doubles. */
  const facts = async (path) => {
    const c = await kernel.call("able.card", { path, full: true }).catch(() => null); if (!c) return; const g = c.signed || {}, bar = (x) => `<span class="cs-br"><i style="width:${x.all ? x.mine / x.all * 100 : 0}%"></i></span><small class="num">${x.mine} / ${x.all}</small>`, worse = (c.same || []).some((x) => x.mine > (g.mine || 0));
    sheet(c.name, `<div class="cs-fx"><div class="cs-fh">${tile(c, 64)}<div><b>${esc(c.name)}</b><small>${c.crumbs.map((x) => esc(x.name)).join(" › ")}</small></div></div>${c.by ? `<div class="cs-fr"><small>${esc(TH.by)}</small>${face({ pub: c.by.pub, name: c.by.name }, 32)}<b>${esc(c.by.name)}</b><small>${esc((c.by.tags || []).map((t) => base.tag(t)).join(" · "))}</small></div>` : ""}<div class="cs-fr"><small>${esc(TH.signed)}</small>${g.all ? bar(g) + `<small>${esc(TH.mine)}</small>` + (g.settled ? " ✓" : "") : `<b>${esc(TH.none)}</b>`}</div>${(c.same || []).length ? `<div class="cs-fw${worse ? " bad" : ""}"><b>${esc(TH.same)}</b>${c.same.map((x) => `<div class="cs-fr">${tile(x, 28)}<span class="p">/${esc(x.path.join("/"))}</span>${bar(x)}</div>`).join("")}</div>` : ""}<div class="cs-fr"><small>${esc(TH.path)}</small><span class="p">/${esc(c.path.join("/"))}</span></div></div>`, null, true);
  };
  /** A place in a list, by its real name. What a thing calls its own levels is kept; only a bare address is replaced, where it
   *  stands, when the name is known: nothing is drawn again and nothing waits. */
  const NM = new Map(), ask = new Set(); let askT = 0;
  const lab = (path, label) => {
    const p = (Array.isArray(path) ? path : String(path || "").split("/")).filter(Boolean), leaf = p[p.length - 1] || "", say = String(label == null ? "" : label), key = p.join("/"); if (!leaf || key.includes("~") || (say && say !== leaf)) return esc(say);
    if (!NM.has(key)) { ask.add(key); if (!askT) askT = setTimeout(async () => { askT = 0; const l = [...ask].slice(0, 48); for (const x of l) ask.delete(x); const r = await kernel.call("able.cards", { paths: l.map((x) => x.split("/")) }).catch(() => null); if (!r || !alive) return; l.forEach((x, i) => { if (r[i]) NM.set(x, r[i].name); }); if (NM.size > 3000) NM.clear(); for (const e of root.querySelectorAll("[data-lab]")) { const n = NM.get(e.dataset.lab); if (n && e.textContent !== n) e.textContent = n; } }, 30); }
    return `<span data-lab="${esc(key)}" title="/${esc(key)}">${esc(NM.get(key) || say || leaf)}</span>`;
  };
  const base = {
    lab,
    thing: (path) => kernel.call("able.card", { path }).catch(() => null), tile, facts, lookText: TH.look,
    meetInto, meet: () => openLink().then(meet).catch(fail), fill, profile: PROFILE, go: show, self: SELF.slice(), state, esc, zh, ic, load, sheet, hold, fail,
    wide: () => root.offsetWidth >= 900, deep: (on) => root.classList.toggle("cs-deep", !!on),
    tx, tag: (t) => { const n = tagName.get(t); return tx(n && n !== t ? n : { friend: "Friends", family: "Family", work: "Work", follow: "Following", hub: "Hub provider" }[t] || t); }, toast, kit: { fmt, big, ago, hue, face, tug, IN, OUT, DAY },
    chip: (text, color) => `<span style="display:inline-block;border-radius:6px;padding:1px 7px;font-size:11px;font-weight:600;background:${color}22;color:${color}">${esc(text)}</span>`,
  };

  /** Offer what is already known while typing: realms level by level, roles in use, languages. */
  async function fill(input, kind) {
    const dl = document.createElement("datalist"); dl.id = "cs-dl" + (++fill.n); input.after(dl); input.setAttribute("list", dl.id); input.autocomplete = "off";
    const put = (l) => { dl.innerHTML = [...new Set(l)].filter(Boolean).slice(0, 80).map((v) => `<option value="${esc(v)}"></option>`).join(""); }, call = (m, p) => kernel.call(m, p).catch(() => null);
    if (kind === "langs") return put((LT.Lang ? LT.Lang.list : []).map((x) => x[1]));
    const keys = (await call("key.issued")) || []; if (!input.isConnected) return;
    if (kind === "role") return put([...keys.map((g) => g.role), ...((await call("relation.table", { at: [] })) || { rows: [] }).rows.filter((r) => !r.system && r.tag !== "everyone").map((r) => r.tag)]);
    const base = [...keys.flatMap((g) => [].concat(g.on || [])).filter((x) => x !== "*").map((x) => "/" + [].concat(x).join("/").replace(/^\/+/, "")), ...((await call("relation.table", { at: [] })) || { cols: [] }).cols.map((c) => "/" + [].concat(c.path).join("/"))]; let last = null;
    const more = async () => { const v = input.value, pre = v.slice(0, v.search(/[^\s,]*$/)), seg = v.slice(pre.length).replace(/[^/]*$/, ""); if (seg === last) return; last = seg; const at = seg.split("/").filter(Boolean), kids = at.length ? await kernel.ledger.childrenOf(at).catch(() => []) : []; if (input.isConnected && last === seg) put(at.length ? kids.filter((x) => x[0] !== ".").map((x) => pre + "/" + [...at, x].join("/")) : base.map((x) => pre + x)); };
    input.addEventListener("input", more); await more();
  }
  fill.n = 0;

  /** Meet: my code, theirs by camera or from what was copied, or an address; then on which terms. */
  async function meetInto(el, done) {
    const M = { scan: zh("Scan theirs", "掃對方的碼", "扫对方的码"), paste: zh("Paste", "貼上", "粘贴"), copy: zh("Copy mine", "複製我的", "复制我的"), addr: zh("Their address or card", "對方的位址或名片", "对方的地址或名片"), none: zh("Nobody by that address is here now", "現在找不到這個位址的人", "现在找不到这个地址的人"), known: zh("Already in", "已在", "已在"), same: zh("Same as theirs", "與對方一樣", "与对方一样"), usual: zh("As I usually do", "照我常用", "照我常用"), pick: zh("Choose", "自己選", "自己选"), they: zh("They read", "對方可讀", "对方可读"), i: zh("I read", "我可讀", "我可读"), nothing: zh("nothing", "沒有", "没有"), put: zh("They put me in", "對方把我放在", "对方把我放在"), notYet: zh("They have not added me", "對方還未加入我", "对方还未加入我"), know: (n) => zh(n + " I trust know them", n + " 個我信任的人認識", n + " 个我信任的人认识"), nolink: zh("No link", "無連繫", "无联系"), add: zh("New circle", "新圈子", "新圈子") };
    const card = await kernel.call("people.card").catch(() => null), qr = card ? await kernel.call("qr.svg", [card.text, 200]).catch(() => "") : "";
    el.innerHTML = `<div style="display:grid;gap:12px;justify-items:center">${qr ? `<div style="background:#fff;border-radius:18px;padding:12px;line-height:0">${qr}</div>` : ""}<b style="overflow-wrap:anywhere;text-align:center">${esc((card && card.tid) || "")}</b>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%"><button type="button" class="cs-b" data-a="scan" style="padding:0 6px">${esc(M.scan)}</button><button type="button" class="cs-b" data-a="paste" style="padding:0 6px">${esc(M.paste)}</button><button type="button" class="cs-b" data-a="copy" style="padding:0 6px">${esc(M.copy)}</button></div>
      <form style="display:flex;gap:8px;width:100%"><input class="cs-in" aria-label="${esc(M.addr)}" placeholder="${esc(M.addr)}" autocapitalize="off" autocomplete="off" spellcheck="false"><button class="cs-ib" aria-label="${esc(zh("Find", "尋找", "查找"))}">${ic("find")}</button></form><div data-el="hits" style="width:100%"></div></div>`;
    const hits = el.querySelector("[data-el=hits]"), inp = el.querySelector("input");
    const found = (list) => {
      if (list.length === 1) return terms(list[0]);
      hits.innerHTML = list.map((p, n) => `<button type="button" class="cs-b" data-i="${n}" style="display:flex;align-items:center;gap:10px;width:100%;height:60px;margin-top:8px;text-align:start">${face(p, 40)}<span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(p.name || p.tid)}</span>${ic("plus")}</button>`).join("") || `<p class="cs-note" style="padding:8px 0">${esc(M.none)}</p>`;
      for (const b of hits.querySelectorAll("[data-i]")) b.onclick = () => terms(list[+b.dataset.i]);
    };
    /** One person, and the terms: as they have me, as I usually do, or chosen. Each says what it opens. */
    async function terms(p) {
      const [inc, tab, mine, imp, tags] = await Promise.all([kernel.call("people.incoming").catch(() => []), kernel.call("relation.table", { at: [] }).catch(() => ({ rows: [], cols: [], cells: {} })), kernel.call("people.tagsOf", p.pub).catch(() => []), kernel.call("people.impressions", [[p.pub]]).catch(() => ({})), link.tags().catch(() => [])]); if (!el.isConnected) return;
      const plain = (t) => t && !/^(p:|chat$|follow$|hub$|bond$)/.test(t) && !tab.rows.some((r) => r.tag === t && r.system), theirs = [...new Set((inc || []).filter((x) => x.pub === p.pub).map((x) => x.tag))].filter(plain), have = (mine || []).filter(plain), im = (imp || {})[p.pub] || {};
      const opens = (t) => { const o = [], n = []; for (const c of tab.cols) { const x = tab.cells[t + "\n" + [].concat(c.path).join("/")]; if (!x || !x.mode) continue; if ("SET".includes(x.mode)) o.push(tx(c.label)); if ("RET".includes(x.mode)) n.push(tx(c.label)); } return `${M.they}: ${o.join(", ") || M.nothing} · ${M.i}: ${n.join(", ") || M.nothing}`; };
      let last = []; try { last = JSON.parse(localStorage.getItem("cs-usual") || "[]"); } catch {} const known = new Set(tags.map((t) => t.tag)), usual = last.filter((t) => known.has(t)).slice(0, 1)[0] || [...tags].sort((a, b) => b.n - a.n).filter((t) => t.n).map((t) => t.tag).find(plain) || "friend", name = base.tag;
      const row = (k, title, t) => `<button type="button" class="cs-b" data-k="${k}" data-tag="${esc(t)}" style="display:block;width:100%;height:auto;padding:12px 16px;margin-top:8px;text-align:start"><b>${esc(title)} · ${esc(name(t))}</b><small style="display:block;color:var(--lt-muted);font-weight:500">${esc(opens(t))}</small></button>`;
      const list = [...new Set([...tags.map((t) => t.tag), "friend", "family", "work"])].filter(plain);
      hits.innerHTML = `<div style="display:flex;align-items:center;gap:12px;padding:10px 0">${face(p, 52)}<span style="min-width:0;flex:1"><b style="display:block;font-size:18px;overflow:hidden;text-overflow:ellipsis">${esc(p.name || p.tid)}</b><small style="color:var(--lt-muted)">${esc(im.vouch ? M.know(im.vouch) : M.nolink)} · ${esc(theirs.length ? M.put + " " + theirs.map(name).join(", ") : M.notYet)}${have.length ? " · " + esc(M.known + " " + have.map(name).join(", ")) : ""}</small></span></div>
        ${theirs[0] ? row("same", M.same, theirs[0]) : ""}${row("usual", M.usual, usual)}<button type="button" class="cs-b" data-k="pick" aria-expanded="false" style="width:100%;margin-top:8px;text-align:start"><b>${esc(M.pick)}</b></button><div data-pick hidden>${list.map((t) => row("one", "", t).replace("<b> · ", "<b>")).join("")}<form data-new style="display:flex;gap:8px;margin-top:8px"><input class="cs-in" maxlength="24" aria-label="${esc(M.add)}" placeholder="${esc(M.add)}"><button class="cs-ib" aria-label="${esc(M.add)}">${ic("plus")}</button></form></div>`;
      const take = async (t) => { for (const b of hits.querySelectorAll("button")) b.disabled = true; try { await link.meet(p, [t]); try { localStorage.setItem("cs-usual", JSON.stringify([t, ...last.filter((x) => x !== t)].slice(0, 5))); } catch {} done(p); } catch (e) { fail(e); for (const b of hits.querySelectorAll("button")) b.disabled = false; } };
      for (const b of hits.querySelectorAll("[data-tag]")) b.onclick = () => take(b.dataset.tag);
      hits.querySelector("[data-k=pick]").onclick = (e) => { const d = hits.querySelector("[data-pick]"); d.hidden = !d.hidden; e.currentTarget.setAttribute("aria-expanded", String(!d.hidden)); };
      hits.querySelector("[data-new]").onsubmit = (e) => { e.preventDefault(); const v = e.target.querySelector("input").value.trim(); if (v) take(v); };
      hits.scrollIntoView({ block: "nearest" });
    }
    const look = async (q) => { if (!q) return; try { found(await link.find(q)); } catch (x) { fail(x); } };
    el.querySelector("[data-a=scan]").onclick = async () => { try { const p = await link.scan(); if (p) found([p]); } catch (e) { fail(e); } };
    el.querySelector("[data-a=paste]").onclick = async () => { try { const v = (await kernel.call("device.paste")).trim(); inp.value = v.slice(0, 300); look(v); } catch (e) { inp.focus(); if (!/not available|denied|permission/i.test(String(e.message || e))) fail(e); } };
    el.querySelector("[data-a=copy]").onclick = (e) => kernel.call("device.copy", card.text).then(() => { e.target.textContent = "✓"; setTimeout(() => { if (e.target.isConnected) e.target.textContent = M.copy; }, 1500); }).catch(fail);
    inp.onpaste = () => setTimeout(() => look(inp.value.trim()), 0);
    el.querySelector("form").onsubmit = (e) => { e.preventDefault(); look(inp.value.trim()); };
  }
  function meet() { const s = sheet(zh("Meet someone", "認識新的人", "认识新的人"), "<div></div>"); return meetInto(s.el.firstChild, (p) => { s.close(); show("people", { pick: p.pub }); }); }
  for (const b of navEl.querySelectorAll("[data-tab]")) b.onclick = () => show(b.dataset.tab, { pick: null });

  // What I was doing on another of my devices, offered here; it opens only when I press.
  const unmine = kernel.on("mine", (ev) => {
    if (!alive || !ev || ev.t !== "move" || !ev.open) return;
    const p = [].concat(ev.open.path || []), own = SELF.every((x, i) => p[i] === x), tg = ev.open.target;
    toast(zh("From ", "來自 ", "来自 ") + (ev.fromLabel || ""), zh("Open", "開啟", "打开"), () => (own ? show((tg && tg.tab) || "home", tg && tg.pick ? { pick: tg.pick } : undefined) : kernel.call("shell.open", [p, { target: tg }])));
  });
  let watchT = 0;
  const unwatch = kernel.db && kernel.db.watch
    ? kernel.db.watch(SELF, () => {
        clearTimeout(watchT);
        watchT = setTimeout(async () => {
          if (!alive || !active || !kernel.db.verdict) return;
          const v = await kernel.db.verdict([...SELF, active]).catch(() => null), c = mods.get(active);
          if (alive && (!c || (v && v.hash && v.hash !== c.hash))) show(active, { force: true });
        }, 300);
      })
    : null;

  // A notice, a link or another app may open straight on a person, a group or a screen.
  const t = target && typeof target === "object" && !Array.isArray(target) ? target : {};
  const at = Array.isArray(target) && SELF.every((s, i) => target[i] === s) ? target[SELF.length] : typeof target === "string" ? target : (t.tab || t.cmd);
  const who = t.pub || ((t.cmd === "chat" || t.cmd === "group" || t.cmd === "call") && t.arg) || "";
  if (who) show("people", { pick: String(who) }); else show(SCREENS.has(at) ? at : "home", at === "table" && t.arg ? { about: t.arg.path ? { path: [].concat(t.arg.path).map(String), title: String(t.arg.title || "").slice(0, 120) } : { path: [].concat(t.arg).map(String) } } : (t.pick || t.path || (at === "about" && t.arg)) ? { pick: t.pick || t.path || t.arg } : undefined);
  return () => {
    alive = false;
    gen++;
    clearTimeout(watchT); clearTimeout(badgeT); clearTimeout(toastT);
    unmountActive();
    if (typeof linkOff === "function") linkOff();
    if (link) link.close();
    if (typeof unwatch === "function") unwatch();
    if (typeof unmine === "function") unmine();
  };
});
