LT.registerApp("poc/agents", function (kernel, container, LT, target) {
// Agents — the console of an independent runner: go online, take the jobs that fit, run the
// stops, get paid, and let what you do shape what you are offered (core/market.js). No dispatcher
// sits in the middle: your own rules take jobs, the asker's own rules take you. People who need a
// runner post here too; goods, shops and carts live in Market.
const PROFILE = (LT.PATHS && LT.PATHS.PROFILE) || ["profile"];
const $ = (sel) => container.querySelector(sel);
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const PREF = "lt-agents:" + String(kernel.id.pubHex).slice(0, 16);

function L(en, hant, hans) {
  if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? (hans || hant) : en;
}
function Lf(en, vars, hant, hans) {
  if (LT.Lang && LT.Lang.f) return LT.Lang.f(en, vars, hant, hans);
  return L(String(en).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] != null ? vars[k] : "")), hant, hans);
}
const T = {
  ask: L("I need", "我需要", "我需要"), offer: L("I offer", "我提供", "我提供"),
  asks: L("Needs", "需求", "需求"), offers: L("Offers", "供應", "供应"), all: L("All", "全部", "全部"),
  say: L("What do you need — or what can you do?", "需要甚麼？或你能做甚麼？", "需要什么？或你能做什么？"),
  here: L("Here", "這裡", "这里"), anywhere: L("Anywhere", "不限地點", "不限地点"), route: L("Route", "路線", "路线"),
  now: L("Now", "現在", "现在"), today: L("Today", "今天", "今天"), anytime: L("Any time", "不限時間", "不限时间"),
  price: L("Price", "價錢", "价钱"), give: L("Give", "彈性", "弹性"), open: L("Open price", "價錢可議", "价钱可议"),
  hands: L("Hands", "人手", "人手"), post: L("Post", "發出", "发出"), cancel: L("Cancel", "取消", "取消"),
  answer: L("Answer", "回應", "回应"), take: L("Take it", "成交", "成交"), accept: L("Accept", "接受", "接受"),
  matches: L("Matches", "配對", "配对"), plan: L("Plan", "組合", "组合"), close: L("Withdraw", "撤回", "撤回"),
  online: L("Online", "上線中", "上线中"), offline: L("Offline", "離線", "离线"), goOnline: L("Go online", "上線", "上线"),
  skip: L("Skip", "略過", "略过"), save: L("Save", "儲存", "储存"), navigate: L("Navigate", "導航", "导航"),
  message: L("Message", "訊息", "讯息"), deal: L("Deal", "成交", "成交"),
};
const TABS = [["hire", L("Get work done", "找人做事", "找人做事"), "hand"], ["find", L("Work", "工作", "工作"), "bolt"], ["mine", L("My activity", "我的動態", "我的动态"), "layers"]];
const FIND = [["go", L("Console", "控制版", "控制台"), "target"], ["jobs", L("Jobs", "工作", "工作"), "list"], ["route", L("Route", "路線", "路线"), "route"], ["earn", L("Pay", "收入", "收入"), "coin"], ["me", L("Me", "我的", "我的"), "user"]];
const FIND_TABS = ["go", "jobs", "route", "earn", "me"];
const TEMPLATES = [
  ["errand", L("Errand", "代勞", "代劳"), { role: "do", title: "Run an errand", deliver: "It is done, and you tell me what happened.", caps: ["errand"] }],
  ["deliver", L("Delivery", "送遞", "送递"), { role: "carry", title: "Deliver something", deliver: "Handed to the person I name.", caps: ["carry"] }],
  ["fix", L("Fix", "維修", "维修"), { role: "fix", title: "Fix something", deliver: "It works again. A photo is enough.", caps: ["fix"] }],
  ["teach", L("Lesson", "教學", "教学"), { role: "teach", title: "Teach me something", deliver: "One session, and notes I can keep.", caps: ["teach"] }],
  ["research", L("Research", "查找", "查找"), { role: "ai", title: "Look something up", deliver: "A short written answer.", caps: ["research"] }],
];
const STEPS = [["accepted", L("Agreed", "已成交", "已成交")], ["underway", L("Underway", "進行中", "进行中")],
  ["delivered", L("Delivered", "已送達", "已送达")], ["done", L("Done", "完成", "完成")]];
// Where a fresh runner starts. What they actually do, and what is asked for around them, soon outranks these.
const HANDS = [
  ["carry", L("Deliver", "送遞", "送递")], ["ride", L("Ride", "載人", "载人")], ["do", L("Errand", "代勞", "代劳")],
  ["fix", L("Fix", "維修", "维修")], ["teach", L("Teach", "教學", "教学")], ["ai", L("AI / API", "AI / API", "AI / API")], ["make", L("Make", "製作", "制作")],
];
const PER = [["once", L("per job", "每單", "每单")], ["km", "/km"], ["hour", L("/hour", "/小時", "/小时")], ["day", L("/day", "/日", "/日")],
  ["item", L("/item", "/件", "/件")], ["seat", L("/seat", "/位", "/位")]];
const TTLS = [[3.6e6, "1h"], [86400000, L("1 day", "1 天", "1 天")], [3 * 86400000, L("3 days", "3 天", "3 天")],
  [7 * 86400000, L("1 week", "1 週", "1 周")], [30 * 86400000, L("1 month", "1 個月", "1 个月")]];
const ROLE_MAX = 5;
const REFRESH_MS = 20000;
const GEO_MS = 60000;

const I = {
  hand: "M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V11M16 11V8.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L4.5 14a1.6 1.6 0 0 1 2.5-2l1 1",
  store: "M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6",
  pin: "M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  coin: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2",
  people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c.8-3.4 3.2-5 6-5s5.2 1.6 6 5M16 5.5a3 3 0 0 1 0 5.5M18 15c1.5.6 2.6 2.2 3 5",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4.2-6 8-6s7 2 8 6",
  route: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a4 4 0 0 1 4-4h2M18 9v6a4 4 0 0 1-4 4h-2",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z",
  chat: "M5 18l-1 3 4-2c1.2.6 2.6 1 4 1 4.4 0 8-3.1 8-7s-3.6-7-8-7-8 3.1-8 7c0 1.8.7 3.4 1 5z",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  plus: "M12 5v14M5 12h14", x: "M6 6l12 12M18 6L6 18", check: "M5 12l5 5 9-10",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
  chain: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  bolt: "M13 3L5 13h6l-1 8 8-10h-6z",
  nav: "M3 11l18-8-8 18-2-8z",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z",
  up: "M12 19V5M5 12l7-7 7 7",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
};
const ROLE_ICON = { make: "store", carry: "route", ride: "route", do: "hand", fix: "spark", teach: "people", ai: "spark" };
function ico(name, size) {
  const z = size || 18;
  return `<svg class="ag-i" width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[name] || I.spark}"/></svg>`;
}
function roleLabel(r) { const h = HANDS.find((x) => x[0] === r); return h ? h[1] : String(r || ""); }
function hue(s) { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }

const STYLE = `
.ag{--ask:#e8833a;--offer:#0fa38f;--ok:#1fae6a;--near:#e6a23c;--far:#d93025;--run:#0b7f70;position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:14px var(--lt-font);overflow:hidden}
.ag *{box-sizing:border-box}
.ag button{font:inherit;color:inherit;cursor:pointer}
.ag-i{flex:none;display:inline-block;vertical-align:-3px}
.ag-hd{flex:none;display:flex;align-items:center;gap:8px;padding:calc(10px + var(--lt-sat,0px)) 12px 8px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border)}
.ag-brand{flex:1;min-width:0;font-weight:800;font-size:18px;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-brand small{font-weight:600;font-size:12px;color:var(--lt-muted);margin-left:6px;letter-spacing:0}
.ag-status{flex:none;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:999px;padding:6px 10px;font-size:12px;font-weight:700;white-space:nowrap}
.ag-status i{width:8px;height:8px;border-radius:50%;background:var(--lt-muted)}
.ag-status.on{background:var(--run);border-color:var(--run);color:#fff}.ag-status.on i{background:#7dffc4;box-shadow:0 0 0 3px rgba(125,255,196,.25)}
.ag-post{flex:none;display:inline-flex;align-items:center;gap:4px;border:0;background:var(--ask);color:#fff;border-radius:999px;padding:7px 12px;font-size:13px;font-weight:700;white-space:nowrap}
.ag-body{flex:1;min-height:0;display:flex;flex-direction:column}
.ag-wrap{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.ag-main{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.ag-page{max-width:760px;margin:0 auto;padding:10px 12px 28px;min-width:0}
.ag-nav{flex:none;display:flex;background:var(--lt-surface);border-top:1px solid var(--lt-border);padding-bottom:var(--lt-sab,0px)}
.ag-nav button{flex:1;min-width:0;border:0;background:transparent;display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 0 6px;font-size:11px;font-weight:600;color:var(--lt-muted);position:relative}
.ag-nav button.on{color:var(--lt-accent)}
.ag-nav em{position:absolute;top:3px;left:calc(50% + 6px);min-width:16px;height:16px;border-radius:8px;background:var(--far);color:#fff;font:700 10px/16px var(--lt-font);font-style:normal;padding:0 4px}
.ag-live{position:absolute;top:5px;left:calc(50% + 8px);width:9px;height:9px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 2px var(--lt-surface)}
.ag-br{display:none}@media (max-width:560px){.ag-br{display:block;flex-basis:100%;height:0}}
.ag-bar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:10px 12px;background:color-mix(in srgb,var(--lt-bg) 92%,transparent);backdrop-filter:blur(8px);overflow-x:auto;scrollbar-width:none}
.ag-bar::-webkit-scrollbar{display:none}
.ag-pill{flex:none;border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:999px;padding:6px 12px;font-size:13px;font-weight:600;white-space:nowrap;display:inline-flex;gap:5px;align-items:center}
.ag-sub{display:flex;margin:0 -12px 10px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border)}
.ag-sub button{flex:1;min-width:0;border:0;background:transparent;display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 0 7px;font-size:11px;font-weight:650;color:var(--lt-muted)}
.ag-sub button.on{color:var(--lt-accent)}
.ag-pill.on{background:var(--lt-text);border-color:var(--lt-text);color:var(--lt-surface)}
.ag-pill.ask.on{background:var(--ask);border-color:var(--ask);color:#fff}.ag-pill.offer.on{background:var(--offer);border-color:var(--offer);color:#fff}
.ag-pill small{opacity:.7;font-weight:500}
.ag-seg{display:inline-flex;flex:none;border:1px solid var(--lt-border);border-radius:999px;overflow:hidden;background:var(--lt-surface)}
.ag-seg button{border:0;background:transparent;padding:6px 11px;display:flex;align-items:center;gap:4px;color:var(--lt-muted);font-size:13px;font-weight:600;white-space:nowrap}
.ag-seg button.on{background:var(--lt-text);color:var(--lt-surface)}
.ag-sp{flex:1}
.ag-h{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.06em;margin:18px 2px 8px}
.ag-h:first-child{margin-top:4px}
.ag-h .ag-sp{flex:1}
.ag-h button{text-transform:none;letter-spacing:0}
.ag-empty{padding:36px 20px;text-align:center;color:var(--lt-muted);line-height:1.6}
.ag-empty b{display:block;color:var(--lt-text);font-size:16px;margin-bottom:4px}
.ag-tag{display:inline-flex;align-items:center;gap:3px;padding:1px 7px;border-radius:7px;font-size:11px;font-weight:700;background:var(--lt-surface-2);color:var(--lt-muted);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.ag-tag.ok{background:color-mix(in srgb,var(--ok) 15%,transparent);color:var(--ok)}
.ag-tag.near{background:color-mix(in srgb,var(--near) 18%,transparent);color:#b07b12}
.ag-tag.run{background:color-mix(in srgb,var(--run) 14%,transparent);color:var(--run)}
.ag-badge{display:inline-flex;align-items:center;gap:3px;padding:1px 7px;border-radius:7px;font-size:11px;font-weight:700;background:#1c2b4a;color:#cfe0ff;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.ag-btn{flex:1;border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:14px;min-height:46px;padding:0 14px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;min-width:0}
.ag-btn.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
.ag-btn.ask{background:var(--ask);border-color:var(--ask);color:#fff}.ag-btn.offer{background:var(--offer);border-color:var(--offer);color:#fff}
.ag-btn.ok{background:var(--ok);border-color:var(--ok);color:#fff}
.ag-btn.run{background:var(--run);border-color:var(--run);color:#fff}
.ag-btn:disabled{opacity:.45;cursor:default}
.ag-btn.sm{flex:none;min-height:36px;border-radius:10px;font-size:13px;padding:0 11px}
.ag-btn.big{min-height:56px;font-size:17px;border-radius:16px}
.ag-x{flex:none;border:0;background:var(--lt-surface-2);width:36px;height:36px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center}
.ag-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--lt-border);min-width:0}
.ag-row:last-child{border-bottom:0}
.ag-row>.lab{flex:none;width:28px;color:var(--lt-muted);display:flex;justify-content:center}
.ag-row>.val{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ag-chip{border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:10px;padding:7px 10px;font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:5px;max-width:100%}
.ag-chip.on{border-color:var(--lt-accent);background:var(--lt-accent-soft);color:var(--lt-accent)}
.ag-chip small{font-weight:600;font-size:10px;opacity:.75}
.ag-chip .rm{border:0;background:transparent;padding:0 0 0 2px;margin-right:-4px;display:inline-flex;opacity:.6}
.ag-in{border:1px solid var(--lt-border);border-radius:10px;padding:8px 10px;background:var(--lt-surface-2);color:var(--lt-text);font:14px var(--lt-font);min-width:0;max-width:100%}
.ag-in.num{width:88px}
.ag-in.grow{flex:1}
.ag-card{position:relative;display:flex;gap:12px;padding:12px 14px 12px 16px;background:var(--lt-surface);border-radius:16px;box-shadow:0 1px 2px rgba(0,0,0,.06);cursor:pointer;overflow:hidden;min-width:0}
.ag-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c)}
.ag-card.ask{--c:var(--ask)}.ag-card.offer{--c:var(--offer)}
.ag-card .side{flex:none;width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}
.ag-card .body{flex:1;min-width:0}
.ag-card .t{font-weight:700;font-size:15px;line-height:1.3;word-break:break-word}
.ag-card .x{margin-top:3px;color:var(--lt-muted);font-size:13px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ag-card .thumb{flex:none;width:64px;height:64px;border-radius:12px;object-fit:cover}
.ag-card:focus-visible{outline:2px solid var(--lt-accent);outline-offset:2px}
.ag-list{display:grid;grid-template-columns:1fr;gap:10px;min-width:0}
.ag-meta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:7px;font-size:12px;color:var(--lt-muted);align-items:center;min-width:0}
.ag-meta span{display:inline-flex;align-items:center;gap:3px;min-width:0}
.ag-meta .pr{color:var(--lt-text);font-weight:700}
.ag-who{display:inline-flex;align-items:center;gap:5px;min-width:0}
.ag-who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-av{flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700;overflow:hidden}
.ag-av img{width:100%;height:100%;object-fit:cover}
.ag-dots{display:inline-flex;gap:2px}.ag-dots i{width:5px;height:5px;border-radius:50%;background:var(--lt-border)}.ag-dots i.on{background:var(--ok)}
.ag-chain{display:inline-flex;align-items:center;gap:2px}
.ag-chain b{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:7px;background:var(--lt-surface-2);color:var(--lt-text)}
.ag-chain i{width:8px;height:2px;background:var(--lt-border)}
.ag-fit{display:flex;gap:3px;align-items:flex-end;height:20px}
.ag-fit i{width:6px;border-radius:2px;background:var(--lt-accent);opacity:.85}
.ag-hero{position:relative;display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:var(--lt-surface);box-shadow:0 1px 3px rgba(0,0,0,.08);min-width:0}
.ag-hero.on{background:linear-gradient(135deg,#0fa38f,#0b6f62);color:#fff}
.ag-hero .body{flex:1;min-width:0}.ag-hero .body b{display:block;font-size:18px}.ag-hero .body>span{display:block;font-size:12px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-hero .earn{flex:none;text-align:right}.ag-hero .earn b{display:block;font-size:24px;font-variant-numeric:tabular-nums}.ag-hero .earn span{font-size:11px;opacity:.85}
.ag-switch{flex:none;width:62px;height:36px;border-radius:18px;border:0;background:var(--lt-border);position:relative;transition:background .2s}
.ag-switch i{position:absolute;left:3px;top:3px;width:30px;height:30px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);transition:left .2s}
.ag-switch.on{background:rgba(255,255,255,.35)}.ag-switch.on i{left:29px}
.ag-switch.sm{width:46px;height:28px}.ag-switch.sm i{width:22px;height:22px}.ag-switch.sm.on i{left:21px}.ag-switch.sm.on{background:var(--ok)}
.ag-golive{margin-top:12px}
.ag-sum{margin-top:8px;font-size:12px;color:var(--lt-muted);display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}
.ag-sum button{border:0;background:transparent;color:var(--lt-accent);font-weight:700;padding:0;font-size:12px}
.ag-hint{display:flex;align-items:center;gap:10px;margin-top:10px;padding:10px 12px;border-radius:14px;background:color-mix(in srgb,var(--ask) 10%,var(--lt-surface));font-size:13px;min-width:0}
.ag-hint>span{flex:1;min-width:0}
.ag-hint b{font-weight:800}
.ag-rule{display:flex;align-items:center;gap:10px;margin-top:10px;padding:10px 12px;border-radius:14px;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.05);min-width:0;cursor:pointer}
.ag-rule .body{flex:1;min-width:0}.ag-rule .body b{display:block;font-size:14px}.ag-rule .body small{display:block;color:var(--lt-muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-offer{position:relative;margin:0 0 10px;padding:14px;border-radius:18px;background:var(--lt-surface);box-shadow:0 0 0 2px var(--ok),0 6px 20px rgba(0,0,0,.08);overflow:hidden;min-width:0;transition:transform .2s,opacity .2s}
.ag-offer .cd{position:absolute;left:0;top:0;height:4px;background:var(--ok);transition:width 1s linear}
.ag-offer .top{display:flex;align-items:baseline;gap:10px;min-width:0}
.ag-offer .fare{font-size:28px;font-weight:800;font-variant-numeric:tabular-nums}
.ag-offer .top span{min-width:0;font-size:12px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-offer .t{font-weight:700;font-size:15px;margin-top:4px;word-break:break-word}
.ag-offer .pl{font-size:13px;color:var(--lt-muted);margin-top:2px;word-break:break-word}
.ag-offer .acts{display:flex;gap:8px;margin-top:12px}
.ag-offer .acts .ok{flex:2}
.ag-active{margin:0 0 10px;padding:14px;border-radius:18px;background:var(--lt-surface);box-shadow:0 0 0 2px var(--run);min-width:0}
.ag-active .k{font-size:12px;font-weight:700;color:var(--run);text-transform:uppercase;letter-spacing:.05em}
.ag-active .w{font-size:20px;font-weight:800;margin:4px 0;word-break:break-word}
.ag-active .s{font-size:13px;color:var(--lt-muted);word-break:break-word}
.ag-active .acts{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.ag-active .acts .ok{flex:2;min-width:140px}
.ag-job,.ag-stop{position:relative;display:flex;align-items:stretch;gap:10px;padding:12px;margin:0 0 8px;border-radius:16px;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.06);transition:transform .2s,opacity .2s;touch-action:pan-y;min-width:0}
.ag-job .body,.ag-stop .body{flex:1;min-width:0;cursor:pointer}
.ag-job .body>b,.ag-stop .body>b{display:block;font-size:15px;margin:1px 0 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-job .body>span,.ag-stop .body>span,.ag-stop .body>small{display:flex;flex-wrap:wrap;gap:3px 10px;align-items:center;font-size:12px;color:var(--lt-muted);margin-top:2px;min-width:0}
.ag-stop .body>small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-job .m i{font-style:normal;display:inline-flex;align-items:center;gap:3px}
.ag-job .pl,.ag-stop .pl{display:block!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-job .side{flex:none;display:flex;flex-direction:column;align-items:flex-end;justify-content:center;gap:2px;width:92px}
.ag-job .side b{font-size:20px;font-variant-numeric:tabular-nums;line-height:1.1}.ag-job .side small{font-size:11px;color:var(--lt-muted)}
.ag-job .side .ag-btn{margin-top:6px;min-height:40px;width:100%;padding:0 8px}
.ag-skip{position:absolute;top:-6px;left:-6px;width:26px!important;height:26px!important;background:var(--lt-surface)!important;box-shadow:0 1px 3px rgba(0,0,0,.2)}
.ag-job.sent{box-shadow:0 0 0 1.5px var(--near)}
.ag-job.gone,.ag-stop.gone,.ag-offer.gone{transform:translateX(-110%);opacity:0}
.ag-stop .n{flex:none;width:30px;height:30px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:var(--lt-surface-2);font-weight:800;align-self:center}
.ag-stop.now{box-shadow:0 0 0 2px var(--run)}.ag-stop.now .n{background:var(--run);color:#fff}
.ag-stop.in{box-shadow:0 0 0 2px var(--ask)}
.ag-stop .acts{flex:none;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end;max-width:52%}
.ag-stack{display:flex;align-items:center;gap:10px;margin:0 0 10px;padding:12px;border-radius:16px;background:color-mix(in srgb,var(--near) 12%,var(--lt-surface));min-width:0}
.ag-stack .body{flex:1;min-width:0}.ag-stack .body b{display:block}.ag-stack .body small{display:block;color:var(--lt-muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-map{position:relative;height:200px;border-radius:16px;overflow:hidden;margin:0 0 10px;background:#dfe7df}
.ag-map.tall{height:calc(100vh - 210px);min-height:300px;max-height:640px}
.ag-imap{position:relative;height:180px;border-radius:14px;overflow:hidden;margin:0 0 10px;background:#dfe7df}
.ag-cmap{position:relative;width:100%;height:220px;border-radius:14px;overflow:hidden;margin-top:8px;background:#dfe7df}
.ag-pickmap{position:relative;height:300px;border-radius:14px;overflow:hidden;margin-bottom:10px;background:#dfe7df}
.ag-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.ag-kpi{padding:12px;border-radius:16px;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.05);min-width:0}
.ag-kpi b{display:block;font-size:20px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-kpi span{display:block;font-size:11px;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-kpi.big{grid-column:1/-1;background:linear-gradient(135deg,#0fa38f,#0b6f62);color:#fff}.ag-kpi.big b{font-size:32px}.ag-kpi.big span{color:rgba(255,255,255,.85)}
.ag-chart{display:flex;align-items:flex-end;gap:6px;height:120px;padding:10px 12px 0;border-radius:16px;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.05)}
.ag-chart div{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:3px;font-size:10px;color:var(--lt-muted)}
.ag-chart i{display:block;width:100%;max-width:28px;border-radius:6px 6px 2px 2px;background:var(--offer);min-height:2px}
.ag-chart div.on i{background:var(--run)}.ag-chart div.on{color:var(--lt-text);font-weight:700}
.ag-box{padding:12px 14px;border-radius:16px;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.05);min-width:0}
.ag-chips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.ag-rate{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100px,100%),1fr));gap:8px}
.ag-rate label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--lt-muted);min-width:0}
.ag-rate .ag-in{width:100%}
.ag-me{display:flex;align-items:center;gap:12px}
.ag-me .body{flex:1;min-width:0}.ag-me .body b{display:block;font-size:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-saved{font-size:12px;color:var(--lt-muted);text-transform:none;letter-spacing:0;font-weight:600}
.ag-qty{display:inline-flex;align-items:center;gap:8px}
.ag-round{width:34px;height:34px;border-radius:50%;border:0;background:var(--offer);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:18px}
.ag-round.ghost{background:var(--lt-surface-2);color:var(--lt-text)}
.ag-sheet{position:absolute;inset:0;z-index:1500;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.32);animation:agFade .15s}
@keyframes agFade{from{opacity:0}}
.ag-sheet-in{width:100%;max-width:640px;max-height:92%;display:flex;flex-direction:column;background:var(--lt-surface);border-radius:20px 20px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.2);animation:agUp .2s ease-out;padding-bottom:var(--lt-sab,0px);min-width:0}
@keyframes agUp{from{transform:translateY(30px)}}
.ag-sheet-hd{flex:none;display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--lt-border);min-width:0}
.ag-sheet-hd b{flex:1;min-width:0;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-sheet-bd{flex:1;min-height:0;overflow:auto;padding:14px;min-width:0}
.ag-sheet-ft{flex:none;display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--lt-border);flex-wrap:wrap}
.ag-say-box{display:flex;flex-direction:column;gap:8px;border:1.5px solid var(--lt-border);border-radius:18px;background:var(--lt-surface-2);padding:8px 8px 8px 14px}
.ag-say-box:focus-within{border-color:var(--lt-accent);box-shadow:0 0 0 3px var(--lt-accent-soft)}
.ag-say-box textarea{width:100%;border:0;outline:0;background:transparent;resize:none;font:16px var(--lt-font);line-height:1.4;padding:4px 0;max-height:140px;color:var(--lt-text)}
.ag-sides{display:flex;gap:8px}
.ag-side{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:14px;padding:9px 12px;font-weight:700;color:#fff;min-height:44px}
.ag-side:disabled{filter:grayscale(1) opacity(.45);cursor:default}
.ag-side.ask{background:var(--ask)}.ag-side.offer{background:var(--offer)}
.ag-pulse{display:flex;flex-wrap:wrap;gap:12px;align-items:center;min-height:22px;padding:8px 4px 0;font-size:12px;color:var(--lt-muted)}
.ag-pulse:empty{display:none}
.ag-pulse b{color:var(--lt-text)}
.ag-pulse i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px;vertical-align:0}
.ag-pulse .a i{background:var(--ask)}.ag-pulse .o i{background:var(--offer)}
.ag-pulse button{border:0;background:transparent;padding:0;font-size:12px;color:var(--lt-accent);font-weight:600}
.ag-band{position:relative;height:46px;margin:6px 0 2px}
.ag-band .axis{position:absolute;left:0;right:0;top:20px;height:6px;border-radius:3px;background:var(--lt-surface-2)}
.ag-band .b{position:absolute;height:10px;border-radius:5px;opacity:.85}
.ag-band .b.ask{top:8px;background:var(--ask)}.ag-band .b.offer{top:28px;background:var(--offer)}
.ag-band .ov{position:absolute;top:4px;bottom:4px;border-radius:6px;background:color-mix(in srgb,var(--ok) 22%,transparent);border:1.5px solid var(--ok)}
.ag-band .deal{position:absolute;top:0;bottom:0;width:2px;background:var(--ok)}
.ag-band .deal span{position:absolute;bottom:-16px;left:50%;transform:translateX(-50%);font-size:11px;font-weight:800;color:var(--ok);white-space:nowrap}
.ag-meter-st{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:20px;font-size:13px}
.ag-step{display:flex;gap:4px;margin:10px 0}
.ag-step div{flex:1;min-width:0;text-align:center;font-size:11px;font-weight:700;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-step div::before{content:"";display:block;height:5px;border-radius:3px;background:var(--lt-surface-2);margin-bottom:5px}
.ag-step div.on{color:var(--ok)}.ag-step div.on::before{background:var(--ok)}
.ag-step.cx div::before{background:var(--far)!important}
.ag-deal{background:var(--lt-surface);border-radius:16px;padding:12px 14px;margin:0 0 10px;box-shadow:0 1px 2px rgba(0,0,0,.06);min-width:0}
.ag-deal .hd{display:flex;align-items:center;gap:8px;min-width:0}.ag-deal .hd>b{flex:1;min-width:0;font-size:15px;overflow:hidden;text-overflow:ellipsis}
.ag-deal .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center}
.ag-proof{display:block;width:100%;max-height:220px;object-fit:cover;border-radius:12px;margin-top:8px}
.ag-msgs{display:flex;flex-direction:column;gap:6px;padding:8px 0}
.ag-msg{max-width:78%;padding:8px 11px;border-radius:14px;background:var(--lt-surface-2);font-size:14px;line-height:1.4;align-self:flex-start;white-space:pre-wrap;word-break:break-word}
.ag-msg.me{align-self:flex-end;background:var(--lt-accent);color:#fff}
.ag-stars{display:flex;gap:2px}.ag-stars button{border:0;background:transparent;padding:2px;color:var(--lt-border)}.ag-stars button.on{color:#f5b301}
.ag-stars button.on svg path{fill:currentColor}
.ag-code{display:flex;flex-direction:column;align-items:center;gap:6px;margin:8px 0;padding:12px;border-radius:14px;background:color-mix(in srgb,var(--ok) 12%,transparent)}
.ag-code small{font-size:12px;color:var(--lt-muted);text-align:center}.ag-code b{font-size:30px;letter-spacing:.2em;font-variant-numeric:tabular-nums;color:var(--ok)}
.ag-qr{width:150px;height:150px;border-radius:10px;overflow:hidden;background:#fff}.ag-qr svg{width:100%;height:100%;display:block}
.ag-codein{width:100%;text-align:center;font-size:34px!important;letter-spacing:.5em;font-variant-numeric:tabular-nums;padding:12px!important}
.ag-toast{position:absolute;left:50%;bottom:76px;transform:translateX(-50%);z-index:1600;display:flex;align-items:center;gap:12px;max-width:calc(100% - 24px);background:#1c1f24;color:#fff;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:var(--lt-shadow);animation:agFade .2s}
.ag-toast button{border:0;background:transparent;color:#7dd3ff;font-weight:800;padding:0}
.ag-choose{display:flex;flex-direction:column;gap:12px;padding:12px 4px 24px}
.ag-choose h2{margin:8px 0 0;font-size:22px;letter-spacing:-.02em}
.ag-choose p{margin:0 0 8px;color:var(--lt-muted);line-height:1.5}
.ag-choose button.ag-pick{display:flex;flex-direction:column;align-items:flex-start;gap:6px;text-align:left;border:0;border-radius:18px;padding:16px;background:var(--lt-surface);box-shadow:0 1px 3px rgba(0,0,0,.08);min-height:88px}
.ag-choose button.ag-pick b{font-size:18px}
.ag-choose button.ag-pick span{color:var(--lt-muted);font-size:14px;line-height:1.45;font-weight:500}
.ag-tree{list-style:none;margin:0;padding:0}
.ag-tree li{margin:4px 0;padding:6px 8px 6px 10px;border-left:2px solid var(--lt-border);font-size:13px}
.ag-role.emp{background:color-mix(in srgb,var(--ask) 16%,transparent);color:var(--ask)}
.ag-role.hunt{background:color-mix(in srgb,var(--offer) 16%,transparent);color:var(--offer)}
@media (prefers-color-scheme: dark){.ag-hint{background:color-mix(in srgb,var(--ask) 16%,var(--lt-surface))}}
@media (max-width:420px){.ag-brand small{display:none}.ag-job .side{width:84px}.ag-kpi b{font-size:18px}}
@media (min-width:900px){
  .ag-body{flex-direction:row-reverse}
  .ag-nav{flex-direction:column;width:96px;border-top:0;border-right:1px solid var(--lt-border);padding:10px 0;gap:4px}
  .ag-nav button{flex:none;padding:12px 0}
  .ag-hd{padding-left:20px;padding-right:20px}
  .ag-page{padding:16px 20px 32px}
  .ag-list.grid{grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}
  .ag-sheet{align-items:center}.ag-sheet-in{border-radius:20px;max-height:86%}
  .ag-toast{bottom:24px}
}
`;

container.innerHTML = `<style>${STYLE}</style><div class="ag" tabindex="-1">
  <div class="ag-hd"><div class="ag-brand">Agents<small>${esc(L("get it done, or do it", "找人做，或自己接", "找人做，或自己接"))}</small></div>
    <button type="button" class="ag-status" id="ag-status" data-tab="go"></button>
    <button type="button" class="ag-post" data-act="post">${ico("plus", 14)}${esc(T.post)}</button></div>
  <div class="ag-body"><div class="ag-wrap"><div class="ag-main" id="ag-main"></div></div><nav class="ag-nav" id="ag-nav"></nav></div>
</div>`;

const ui = {
  tab: "hire", find: loadPref("find", "go"), asAgent: loadPref("asAgent", ""), hireN: 0, seg: loadPref("seg", "fits"), view: loadPref("view", "list"), sort: "best",
  side: "", scope: "all", place: LT.Place.scope({ me: true, km: 5 }), here: null,
  duty: null, today: null, jobs: [], run: [], inbox: [], heat: null, deals: null, mine: null, held: null, roleTop: null,
  dealBy: new Map(), dismissed: new Set(), offerSeen: null, scroll: {}, maps: {}, paintSeq: 0, seen: new Set(),
  rateRole: "", badge: 0, geo: { on: false, off: null, at: 0 }, stale: false,
};
function loadPref(k, def) { try { const v = localStorage.getItem(PREF + ":" + k); return v == null ? def : v; } catch { return def; } }
function savePref(k, v) { try { localStorage.setItem(PREF + ":" + k, typeof v === "string" ? v : JSON.stringify(v)); } catch {} }
{
  const saved = loadPref("tab", "");
  const legacy = { go: "go", jobs: "jobs", route: "route", earn: "earn", me: "me" };
  if (legacy[saved]) { ui.tab = "find"; ui.find = legacy[saved]; }
  else if (saved === "hire" || saved === "find" || saved === "mine") ui.tab = saved;
  if (!FIND_TABS.includes(ui.find)) ui.find = "go";
}
const call = (m, p) => kernel.call("market." + m, p);
const placeReady = LT.Place.load(kernel, "agents", ui.place).then((s) => { ui.place = s; }, () => {});
/** Where I look on the square: my spot while it is known, else the place I chose; null = anywhere. */
function lookAt() { return LT.Place.query(ui.place, ui.here).near || null; }
function toast(msg, action) {
  for (const old of container.querySelectorAll(".ag-toast")) old.remove();
  const t = document.createElement("div");
  t.className = "ag-toast";
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ""}`;
  if (action) t.querySelector("button").onclick = () => { t.remove(); action.fn(); };
  $(".ag").appendChild(t);
  setTimeout(() => t.remove(), action ? 5000 : 2400);
}
function fail(e) { toast(String((e && e.message) || e)); }
function buzz() { try { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); } catch {} }
function openMarket(key) { return kernel.call("shell.open", [["hub", "poc", "market"], { cmd: "open", arg: { key } }]).catch(fail); }
function openUrl(url) { return kernel.call("device.openUrl", url).catch(() => { try { window.open(url, "_blank", "noopener"); } catch {} }); }

// ---- formatting ---------------------------------------------------------------------------
function curOf() { return (ui.today && ui.today.cur) || (ui.duty && ui.duty.rate && ui.duty.rate.cur) || "HKD"; }
function money(p, amt) {
  if (!p && amt == null) return "";
  const a = amt != null ? amt : p.amt;
  const cur = (p && p.cur) || curOf();
  const sym = { HKD: "HK$", USD: "$", TWD: "NT$", CNY: "¥", JPY: "¥", EUR: "€", GBP: "£" }[cur] || cur + " ";
  const per = p && p.per && p.per !== "once" && amt == null ? ((PER.find((x) => x[0] === p.per) || [])[1] || "") : "";
  return sym + (Math.round(a * 100) / 100).toLocaleString() + per;
}
const cash = (amt) => money({ cur: curOf() }, amt == null ? 0 : Math.round(amt * 100) / 100);
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return L("now", "剛剛", "刚刚");
  if (s < 3600) return Math.floor(s / 60) + L("m", "分", "分");
  if (s < 86400) return Math.floor(s / 3600) + L("h", "小時", "小时");
  return Math.floor(s / 86400) + L("d", "天", "天");
}
function clock(ms) { const m = Math.floor(Math.max(0, ms) / 60000); return m < 60 ? m + "m" : Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0"); }
function whenText(w) {
  if (!w) return "";
  const f = new Date(w.from), t = new Date(w.to);
  const day = (d) => { const n = new Date(); return d.toDateString() === n.toDateString() ? T.today : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
  const hm = (d) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return day(f) + " " + hm(f) + (w.to > w.from ? "–" + (day(t) === day(f) ? "" : day(t) + " ") + hm(t) : "");
}
function placeText(c) {
  if (c.route) return (c.route.a.label || "A") + " → " + (c.route.b.label || "B");
  if (c.at) return c.at.label || L("on the map", "地圖上", "地图上");
  return T.anywhere;
}
function kmText(d) { return d == null ? "" : d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(d < 10 ? 1 : 0) + " km"; }
const jobsN = (n) => (n === 1 ? Lf("{n} job", { n }, "{n} 單", "{n} 单") : Lf("{n} jobs", { n }, "{n} 單", "{n} 单"));
function trustDots(imp) {
  const lv = (imp && imp.level) || 0;
  return `<span class="ag-dots" title="trust">${[1, 2, 3, 4, 5].map((n) => `<i class="${lv >= n ? "on" : ""}"></i>`).join("")}</span>`;
}
function repHtml(rep) { return rep && rep.n ? `<span>${ico("star", 12)}${rep.avg} (${rep.n})</span>` : ""; }
const social = new Map();
async function socialOf(tid, pub) {
  if (social.has(pub)) return social.get(pub);
  const j = await kernel.db.resolveJSON([...PROFILE, tid, pub, "social.json"]).catch(() => null);
  const row = { name: (j && j.name) || "", avatar: (j && typeof j.avatar === "string" && j.avatar.startsWith("data:")) ? j.avatar : "" };
  social.set(pub, row);
  return row;
}
function av(a, size) {
  const z = size || 20;
  const s = social.get(a.pub);
  const inner = s && s.avatar ? `<img alt="" src="${esc(s.avatar)}">` : esc(String((s && s.name) || a.tid || "?").slice(0, 1).toUpperCase());
  return `<span class="ag-av" data-av="${esc(a.pub)}" style="width:${z}px;height:${z}px;font-size:${Math.round(z * 0.45)}px;background:hsl(${hue(a.tid || a.pub)},45%,45%)">${inner}</span>`;
}
function nameOf(a) { const s = social.get(a.pub); return (s && s.name) || a.tid || String(a.pub || "").slice(0, 8); }
// A guild or fleet is a key: whoever holds a live grant from an issuer this device trusts wears its badge.
const badges = new Map(), warming = new Set();
function badgeHtml(pub) {
  const b = badges.get(pub);
  return `<span data-badge="${esc(pub)}">${b ? `<span class="ag-badge">${ico("shield", 11)}${esc(b)}</span>` : ""}</span>`;
}
function warm(people) {
  const todo = [...new Map(people.filter((a) => a && a.pub && !warming.has(a.pub) && (!social.has(a.pub) || !badges.has(a.pub))).map((a) => [a.pub, a])).values()];
  if (!todo.length) return;
  for (const a of todo) warming.add(a.pub);
  Promise.all(todo.map(async (a) => {
    if (!social.has(a.pub)) await socialOf(a.tid, a.pub).catch(() => {});
    if (!badges.has(a.pub)) {
      const r = await kernel.call("key.check", { pub: a.pub }).catch(() => null);
      const top = r && r.ok && r.chain && r.chain[0];
      badges.set(a.pub, top ? L("Member of ", "成員 · ", "成员 · ") + (top.issTid || String(r.root).slice(0, 8)) : "");
    }
  })).then(() => {
    for (const a of todo) {
      warming.delete(a.pub);
      for (const el of container.querySelectorAll(`[data-av="${CSS.escape(a.pub)}"]`)) el.outerHTML = av(a, parseInt(el.style.width, 10));
      for (const el of container.querySelectorAll(`[data-nm="${CSS.escape(a.pub)}"]`)) el.textContent = nameOf(a);
      for (const el of container.querySelectorAll(`[data-badge="${CSS.escape(a.pub)}"]`)) el.outerHTML = badgeHtml(a.pub);
    }
  }).catch(() => {});
}
function whoHtml(a, size) {
  return `<span class="ag-who">${av(a, size || 18)}<b data-nm="${esc(a.pub)}">${esc(nameOf(a))}</b></span>`;
}
function chainHtml(c) {
  const roles = c.roles && c.roles.length ? c.roles.map((r) => r.role) : null;
  if (!roles) return "";
  return `<span class="ag-chain">${roles.map((r, i) => (i ? "<i></i>" : "") + `<b title="${esc(roleLabel(r))}">${ico(ROLE_ICON[r] || "spark", 13)}</b>`).join("")}<i></i><b>${ico("pin", 13)}</b></span>`;
}
function isGoods(c) { return c && (c.kind === "goods" || !!c.menu || !!c.cart); }
function cardHtml(c, opt) {
  const o = opt || {};
  const thumb = (c.media && c.media[0]) || "";
  const dist = c.dist != null ? kmText(c.dist) : o.fit && o.fit.km != null ? kmText(o.fit.km) : "";
  const meta = [
    c.price ? `<span class="pr">${esc(money(c.price))}</span>` : "",
    `<span>${ico(c.route ? "route" : c.at ? "pin" : "globe", 13)}${esc(placeText(c))}${dist ? " · " + esc(dist) : ""}</span>`,
    c.when ? `<span>${ico("clock", 13)}${esc(whenText(c.when))}</span>` : "",
    c.role ? `<span class="ag-tag">${esc(roleLabel(c.role))}</span>` : "",
    c.agent ? `<span class="ag-tag">${ico("spark", 11)}AI · ${esc(c.agent.name || c.agent.id)}</span>` : "",
    c.of ? `<span class="ag-tag">${ico("layers", 11)}${esc(L("part", "分項", "分项"))}${c.depth ? " " + c.depth : ""}</span>` : "",
    chainHtml(c),
    isGoods(c) ? `<span class="ag-tag">${ico("store", 11)}Market</span>` : "",
    c.bids ? `<span>${ico("chat", 13)}${c.bids}</span>` : "",
    c.accepted ? `<span class="ag-tag ok">${ico("check", 11)} ${esc(T.take)}</span>` : "",
  ].filter(Boolean).join("");
  return `<div class="ag-card ${esc(c.side)}" data-act="open" data-key="${esc(c.key)}" role="button" tabindex="0">
    <div class="side">${ico(c.side === "ask" ? "hand" : "store", 20)}</div>
    <div class="body"><div class="t">${esc(c.title || String(c.text || "").slice(0, 60))}</div>${c.text && c.title ? `<div class="x">${esc(c.text)}</div>` : ""}
      <div class="ag-meta">${meta}</div>
      <div class="ag-meta">${whoHtml(c.author)}${trustDots(c.imp)}${repHtml(c.rep)}${badgeHtml(c.author.pub)}<span>${esc(ago(c.ts))}</span>${o.fit ? fitBars(o.fit) : ""}</div></div>
    ${thumb ? `<img class="thumb" alt="" src="${esc(thumb)}">` : ""}</div>`;
}
/** Five bars: meaning · place · time · price · trust — how a match fits, at a glance. */
function fitBars(f) {
  const v = [f.sim, f.geo, f.time, f.price ? f.price.fit : 0.8, ((f.trust || 0) + 1) / 6];
  const tip = [L("meaning", "意思", "意思"), L("place", "地點", "地点"), L("time", "時間", "时间"), L("price", "價錢", "价钱"), L("trust", "信任", "信任")];
  return `<span class="ag-fit" title="${esc(tip.join(" · "))}">${v.map((x) => `<i style="height:${Math.max(3, Math.round(Math.min(1, x) * 20))}px"></i>`).join("")}</span>`
    + (f.price && f.price.status === "near" ? `<span class="ag-tag near">${esc(L("near", "接近", "接近"))} ${Math.round(f.price.gap * 100)}%</span>` : "");
}

// ---- maps ---------------------------------------------------------------------------------
// Every map is the OS map engine (LT.MapKit). A tab's map outlives its repaints: the element is
// lifted out before the tab redraws and dropped back into its slot, keeping pan, zoom and tiles.
const DEFAULT_AT = { lat: 22.2819, lng: 114.1582 };
function zoomForKm(r) { return Math.max(3, Math.min(17, Math.floor(14.4 - Math.log2(Math.max(0.2, r))))); }
async function mapInto(el, opt) {
  if (!el) return null;
  try { return await LT.MapKit.view(kernel, el, Object.assign({ locate: true, onError: fail }, opt)); }
  catch (e) { el.innerHTML = `<div class="ag-empty" style="padding:24px">${esc(L("Map unavailable", "地圖暫不可用", "地图暂不可用"))}</div>`; return null; }
}
function liftMaps() { for (const m of Object.values(ui.maps)) if (m.el && m.el.parentNode) m.el.remove(); }
function dropMaps(keep) {
  for (const [name, m] of Object.entries(ui.maps)) {
    if (keep && keep.includes(name)) continue;
    if (m.view) m.view.destroy();
    m.dead = true;
    delete ui.maps[name];
  }
}
function mapSlot(main, name, opt) {
  const slot = main.querySelector(`[data-map="${name}"]`);
  if (!slot) return null;
  let m = ui.maps[name];
  if (m) { slot.replaceWith(m.el); if (m.view) setTimeout(() => m.view && m.view.map.invalidateSize(), 0); return m; }
  const el = document.createElement("div");
  el.className = slot.className;
  slot.replaceWith(el);
  m = ui.maps[name] = { el, view: null, pins: null, me: null };
  mapInto(el, opt).then((v) => {
    if (m.dead) { if (v) v.destroy(); return; }
    m.view = v;
    if (v && m.pins) v.pins(m.pins);
    if (v && (m.me || ui.here)) v.me(m.me || ui.here);
  });
  return m;
}
function setPins(m, list) { if (!m) return; m.pins = list; if (m.view) m.view.pins(list); }
function intentMap(el, c) {
  const at = c.route ? c.route.a : c.at;
  if (!at) { el.remove(); return null; }
  return mapInto(el, c.route
    ? { route: { a: c.route.a, b: c.route.b }, me: ui.here || null }
    : { center: c.at, zoom: c.r ? undefined : 16, point: Object.assign({}, c.at), pointColor: c.side === "ask" ? "#e8833a" : "#0fa38f",
      radius: c.r ? { km: c.r, editable: false } : undefined, me: ui.here || null });
}
async function hereOnce() {
  const p = await kernel.call("geo.once");
  ui.here = { lat: p.lat, lng: p.lng };
  call("here", ui.here).catch(() => {});
  return { lat: p.lat, lng: p.lng, label: T.here };
}
/** Navigation is somebody else's job: hand the stop to the phone's own maps. */
function navigate(at) {
  if (!at) return;
  const ll = at.lat + "," + at.lng;
  const sh = sheet(`${ico("nav", 18)} ${esc(T.navigate)}`, `<div style="color:var(--lt-muted);margin-bottom:10px">${esc(at.label || ll)}</div>
    <div style="display:flex;flex-direction:column;gap:8px">
      <button type="button" class="ag-btn" data-u="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ll)}">Google Maps</button>
      <button type="button" class="ag-btn" data-u="https://maps.apple.com/?daddr=${encodeURIComponent(ll)}">Apple Maps</button>
      <button type="button" class="ag-btn" data-u="geo:${ll}?q=${encodeURIComponent(ll + (at.label ? "(" + at.label + ")" : ""))}">${esc(L("Other map app", "其他地圖 App", "其他地图 App"))}</button></div>`);
  for (const b of sh.querySelectorAll("[data-u]")) b.onclick = () => { openUrl(b.dataset.u); sh.done(); };
}

// ---- sheets -------------------------------------------------------------------------------
const sheets = [];
function sheet(title, body, foot, onClose) {
  const el = document.createElement("div");
  el.className = "ag-sheet";
  el.innerHTML = `<div class="ag-sheet-in" role="dialog"><div class="ag-sheet-hd"><b>${title}</b><button type="button" class="ag-x" data-x aria-label="close">${ico("x", 16)}</button></div>
    <div class="ag-sheet-bd">${body}</div>${foot ? `<div class="ag-sheet-ft">${foot}</div>` : ""}</div>`;
  el.done = () => {
    if (el.closed) return;
    el.closed = true;
    if (el.onGone) el.onGone();
    el.remove();
    const i = sheets.indexOf(el);
    if (i >= 0) sheets.splice(i, 1);
    if (!sheets.length && ui.stale) { ui.stale = false; paintMain(); }
  };
  el.close = () => { if (el.closed) return; el.done(); if (onClose) onClose(); };
  el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) el.close(); });
  $(".ag").appendChild(el);
  sheets.push(el);
  return el;
}

// ---- post: for people who need a runner (or offer a skill) ---------------------------------------
function postSheet(seedText) {
  const sh = sheet(`${ico("plus", 18)} ${esc(L("Need a hand?", "需要人手？", "需要人手？"))}`,
    `<div class="ag-say-box"><textarea id="ag-q" rows="3" placeholder="${esc(T.say)}" enterkeyhint="send">${esc(seedText || "")}</textarea>
      <div class="ag-sides"><button type="button" class="ag-side ask" data-side="ask" disabled>${ico("hand", 16)}${esc(T.ask)}</button>
      <button type="button" class="ag-side offer" data-side="offer" disabled>${ico("store", 16)}${esc(T.offer)}</button></div></div>
    <div class="ag-pulse" id="ag-pulse"></div>
    <div style="font-size:12px;color:var(--lt-muted);margin-top:10px">${esc(L("Selling things? Shops, menus and carts are in Market.", "要賣東西？商店、菜單和購物車都在 Market。", "要卖东西？商店、菜单和购物车都在 Market。"))}
      <button type="button" class="ag-btn sm" style="margin-left:6px" id="ag-to-mk">${ico("store", 13)}Market</button></div>`);
  const q = sh.querySelector("#ag-q");
  let t = 0, seq = 0, preview = { o: [], a: [] };
  const sync = () => {
    for (const b of sh.querySelectorAll("[data-side]")) b.disabled = !q.value.trim();
    clearTimeout(t);
    t = setTimeout(pulse, 350);
  };
  const pulse = async () => {
    const text = q.value.trim();
    const el = sh.querySelector("#ag-pulse");
    if (!text || !el) { if (el) el.innerHTML = ""; return; }
    const mine = ++seq;
    const base = { text, at: lookAt() || ui.here || undefined, kind: "work" };
    const [o, a] = await Promise.all([
      call("match", { draft: Object.assign({ side: "ask" }, base), limit: 50 }).catch(() => []),
      call("match", { draft: Object.assign({ side: "offer" }, base), limit: 50 }).catch(() => []),
    ]);
    if (mine !== seq || sh.closed) return;
    preview = { o, a };
    el.innerHTML = `<span class="o"><i></i><b>${o.length}</b> ${esc(L("can do this", "人可以做", "人可以做"))}</span><span class="a"><i></i><b>${a.length}</b> ${esc(L("want this", "人也在找", "人也在找"))}</span>`
      + (o.length || a.length ? `<button type="button" id="ag-peek">${esc(L("See them", "看看", "看看"))}</button>` : "");
    const pk = el.querySelector("#ag-peek");
    if (pk) pk.onclick = () => {
      const list = preview.o.concat(preview.a).sort((x, y) => y.fit.score - x.fit.score).slice(0, 30);
      sheet(esc(text), `<div class="ag-list">${list.map((h) => cardHtml(h.card, { fit: h.fit })).join("")}</div>`);
      warm(list.map((h) => h.card.author));
    };
  };
  q.addEventListener("input", sync);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && q.value.trim()) { e.preventDefault(); go("ask"); } });
  const go = (side) => { const text = q.value.trim(); sh.done(); compose(side, { text }); };
  for (const b of sh.querySelectorAll("[data-side]")) b.onclick = () => go(b.dataset.side);
  sh.querySelector("#ag-to-mk").onclick = () => { sh.done(); kernel.call("shell.open", [["hub", "poc", "market"]]).catch(fail); };
  sync();
  setTimeout(() => q.focus(), 60);
}
function compose(side, seed) {
  const text = (seed && seed.text) || "";
  const d = Object.assign({
    side, title: "", text, role: "", roles: [], place: lookAt() || ui.here ? "here" : "any", at: lookAt() || ui.here, route: null, r: side === "ask" ? 3 : 8,
    when: null, whenMode: "any", price: { amt: "", per: "once", cur: curOf(), flex: 0.15 }, ttl: side === "ask" ? 3 * 86400000 : 30 * 86400000, instant: side === "ask",
  }, seed || {});
  if (!d.title) { const first = text.split(/\n|[。.!?！？]/)[0]; d.title = first.slice(0, 80); d.text = text.length > d.title.length ? text : ""; }
  const sh = sheet(`${ico(side === "ask" ? "hand" : "store", 18)} ${esc(side === "ask" ? T.ask : T.offer)}`, `<div id="ag-cmp"></div>`,
    `<button type="button" class="ag-btn" data-x>${esc(T.cancel)}</button><button type="button" class="ag-btn ${side}" id="ag-send">${esc(T.post)}</button>`);
  const box = sh.querySelector("#ag-cmp");
  const draftBody = () => {
    const b = { side: d.side, kind: "work", title: d.title, text: d.text, role: d.role || undefined, ttl: d.ttl };
    if (d.place === "here" || d.place === "pick") { if (d.at) { b.at = d.at; b.r = d.r; } }
    else if (d.place === "route" && d.route && d.route.a && d.route.b) b.route = d.route;
    else b.remote = true;
    if (d.when) b.when = d.when;
    if (d.price.amt !== "" && Number(d.price.amt) >= 0) b.price = { amt: Number(d.price.amt), per: d.price.per, cur: d.price.cur, flex: d.price.flex };
    if (d.side === "ask" && d.roles.length) b.roles = d.roles;
    return b;
  };
  let liveT = 0;
  const cm = { el: null, view: null, mode: "" };
  sh.onGone = () => { if (cm.view) cm.view.destroy(); clearTimeout(liveT); clearTimeout(pT); };
  const mapMode = () => (d.place === "here" || d.place === "pick" ? "point" : d.place === "route" ? "route" : "");
  const mountMap = () => {
    const slot = box.querySelector("[data-mapslot]");
    const mode = mapMode();
    if (!slot) return;
    if (!mode) { if (cm.view) cm.view.destroy(); Object.assign(cm, { el: null, view: null, mode: "" }); slot.remove(); return; }
    if (cm.el && cm.mode === mode) { slot.replaceWith(cm.el); if (cm.view) setTimeout(() => cm.view && cm.view.map.invalidateSize(), 0); return; }
    if (cm.view) cm.view.destroy();
    cm.el = document.createElement("div");
    cm.el.className = "ag-cmap";
    cm.mode = mode;
    cm.view = null;
    slot.replaceWith(cm.el);
    const start = d.at || lookAt() || ui.here || DEFAULT_AT;
    const mine = cm.el;
    const keepView = (v) => { if (cm.el === mine && !sh.closed) cm.view = v; else if (v) v.destroy(); };
    if (mode === "point") {
      if (!d.at) d.at = { lat: start.lat, lng: start.lng, label: start.label || "" };
      mapInto(cm.el, {
        center: d.at, pick: true, pinColor: d.side === "ask" ? "#e8833a" : "#0fa38f",
        radius: { km: d.r, onChange: (r) => { d.r = r; paintSoon(); } },
        onMove: (c) => { d.at = Object.assign({}, d.at, c); paintSoon(); },
        onLocate: (g) => { d.at = Object.assign({ label: T.here }, g); paintSoon(); },
      }).then(keepView);
    } else {
      if (!d.route || !d.route.a || !d.route.b) {
        const a = { lat: start.lat, lng: start.lng, label: start.label || "" };
        d.route = { a, b: { lat: +(a.lat + 0.012).toFixed(5), lng: +(a.lng + 0.022).toFixed(5), label: "" } };
      }
      mapInto(cm.el, { route: { a: d.route.a, b: d.route.b, editable: true, onChange: (rt) => { d.route = { a: Object.assign({}, d.route.a, rt.a), b: Object.assign({}, d.route.b, rt.b) }; paintSoon(); } }, me: ui.here || null })
        .then(keepView);
    }
  };
  const roleChoices = () => {
    const top = (ui.roleTop || []).map((r) => r.token);
    return [...new Set(top.concat(HANDS.map(([k]) => k)))].slice(0, 10);
  };
  const paint = () => {
    if (cm.el && cm.el.parentNode) cm.el.remove();
    const b = draftBody();
    const fake = Object.assign({ key: "draft", author: { pub: kernel.id.pubHex, tid: kernel.id.traceid }, ts: Date.now(), imp: { level: 5 }, rep: null, bids: 0 }, b, { text: b.text || "" });
    const place = `<div class="val">${[["here", T.here, "target"], ["pick", L("Pick", "選點", "选点"), "pin"], ["route", T.route, "route"], ["any", T.anywhere, "globe"]]
      .map(([k, l, i]) => `<button type="button" class="ag-chip${d.place === k ? " on" : ""}" data-place="${k}">${ico(i, 14)}${esc(l)}</button>`).join("")}
      ${d.place === "here" || d.place === "pick" ? `<input class="ag-in grow" data-k="plabel" value="${esc((d.at && d.at.label) || "")}" placeholder="${esc(L("Name this place", "地點名稱", "地点名称"))}"><span class="ag-tag">${esc(kmText(d.r))}</span>` : ""}
      ${d.place === "route" ? `<input class="ag-in grow" data-k="alabel" value="${esc((d.route && d.route.a && d.route.a.label) || "")}" placeholder="A · ${esc(L("from", "起點", "起点"))}"><input class="ag-in grow" data-k="blabel" value="${esc((d.route && d.route.b && d.route.b.label) || "")}" placeholder="B · ${esc(L("to", "終點", "终点"))}">` : ""}</div>`;
    const when = `<div class="val">${[["any", T.anytime], ["now", T.now], ["today", T.today], ["pick", L("Pick…", "選時間…", "选时间…")]]
      .map(([k, l]) => `<button type="button" class="ag-chip${d.whenMode === k ? " on" : ""}" data-when="${k}">${esc(l)}</button>`).join("")}
      ${d.whenMode === "pick" ? `<input class="ag-in" type="datetime-local" data-k="wfrom"><input class="ag-in" type="datetime-local" data-k="wto">` : ""}</div>`;
    const price = `<div class="val"><input class="ag-in num" type="number" min="0" step="1" inputmode="decimal" placeholder="${esc(T.open)}" data-k="amt" value="${esc(d.price.amt)}">
      <select class="ag-in" data-k="per">${PER.map(([k, l]) => `<option value="${k}"${d.price.per === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
      <select class="ag-in" data-k="cur">${["HKD", "USD", "TWD", "CNY", "JPY", "EUR"].map((c) => `<option${d.price.cur === c ? " selected" : ""}>${c}</option>`).join("")}</select>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--lt-muted);width:100%">${esc(T.give)} ±<b data-flexv>${Math.round(d.price.flex * 100)}%</b>
        <input type="range" min="0" max="50" step="5" value="${Math.round(d.price.flex * 100)}" data-k="flex" style="flex:1;min-width:0"></label></div>`;
    const hands = d.side === "ask" ? `<div class="ag-row"><span class="lab">${ico("people")}</span><div class="val" style="flex-direction:column;align-items:stretch">
      <div class="ag-chips">${roleChoices().map((k) => `<button type="button" class="ag-chip${d.role === k ? " on" : ""}" data-hand="${esc(k)}">${ico(ROLE_ICON[k] || "spark", 14)}${esc(roleLabel(k))}</button>`).join("")}
        <button type="button" class="ag-chip" data-hand="">${ico("plus", 14)}${esc(L("Other", "其他", "其他"))}</button></div>
      ${d.roles.map((r, i) => `<div style="display:flex;gap:6px;align-items:center;margin-top:6px;min-width:0"><span class="ag-tag">${i + 1}</span><b style="flex:none;font-size:13px">${esc(roleLabel(r.role))}</b>
        <input class="ag-in grow" data-role="${i}" value="${esc(r.need)}" placeholder="${esc(L("what exactly", "具體內容", "具体内容"))}">
        <button type="button" class="ag-x" data-unrole="${i}">${ico("x", 14)}</button></div>`).join("")}
      ${d.roles.length > 1 ? `<div style="font-size:12px;color:var(--lt-muted);margin-top:6px">${esc(L("Each hand is matched in turn — a delivery picks up where the one before it is.", "每個人手依次配對 — 送遞會從上一位所在處接手。", "每个人手依次配对 — 送递会从上一位所在处接手。"))}</div>` : ""}
      </div></div>
      <label class="ag-row" style="cursor:pointer"><span class="lab">${ico("bolt")}</span><div class="val" style="flex-direction:column;align-items:flex-start;gap:2px">
        <b>${esc(L("Instant", "即時接單", "即时接单"))}</b><small style="color:var(--lt-muted)">${esc(L("Your device takes the first runner whose price fits — no tapping", "你的裝置自動接受第一位價錢合適的人", "你的设备自动接受第一位价钱合适的人"))}</small></div>
        <input type="checkbox" data-k="instant"${d.instant ? " checked" : ""}></label>` : "";
    box.innerHTML = `<div class="ag-list" style="margin-bottom:8px">${cardHtml(fake)}</div>
      <input class="ag-in" style="width:100%;font-weight:700;font-size:16px" data-k="title" value="${esc(d.title)}" placeholder="${esc(L("Headline", "標題", "标题"))}">
      <textarea class="ag-in" style="width:100%;margin-top:6px;min-height:64px" data-k="text" placeholder="${esc(L("Details (optional)", "詳情（可選）", "详情（可选）"))}">${esc(d.text)}</textarea>
      <div class="ag-row" style="flex-wrap:wrap"><span class="lab">${ico("pin")}</span>${place}<div data-mapslot style="width:100%"></div></div>
      <div class="ag-row"><span class="lab">${ico("clock")}</span>${when}</div>
      <div class="ag-row"><span class="lab">${ico("coin")}</span>${price}</div>
      ${hands}
      <div class="ag-row"><span class="lab">${ico("spark")}</span><div class="val"><span style="font-size:12px;color:var(--lt-muted)">${esc(L("Stays up", "有效期", "有效期"))}</span>
        ${TTLS.map(([ms, l]) => `<button type="button" class="ag-chip${d.ttl === ms ? " on" : ""}" data-ttl="${ms}">${esc(l)}</button>`).join("")}</div></div>
      <div id="ag-live" class="ag-pulse" style="padding:10px 2px 0"></div>`;
    mountMap();
    bind();
    clearTimeout(liveT);
    liveT = setTimeout(async () => {
      const hits = await call("match", { draft: draftBody(), limit: 50 }).catch(() => []);
      const el = box.querySelector("#ag-live");
      if (el) el.innerHTML = `<span class="${d.side === "ask" ? "o" : "a"}"><i></i><b>${hits.length}</b> ${esc(d.side === "ask" ? L("runners would fit this", "位接單者合適", "位接单者合适") : L("are looking for this", "個需求在找", "个需求在找"))}</span>`;
    }, 300);
  };
  const keep = () => {
    for (const el of box.querySelectorAll("[data-k]")) {
      const k = el.dataset.k, v = el.value;
      if (k === "title" || k === "text") d[k] = v;
      else if (k === "plabel" && d.at) d.at = Object.assign({}, d.at, { label: v.trim() });
      else if ((k === "alabel" || k === "blabel") && d.route) d.route[k[0]] = Object.assign({}, d.route[k[0]], { label: v.trim() });
      else if (k === "amt") d.price.amt = v;
      else if (k === "per" || k === "cur") d.price[k] = v;
      else if (k === "flex") d.price.flex = Number(v) / 100;
      else if (k === "instant") d.instant = el.checked;
      else if (k === "wfrom" || k === "wto") {
        const f = box.querySelector('[data-k="wfrom"]').value, t = box.querySelector('[data-k="wto"]').value;
        if (f) d.when = { from: new Date(f).getTime(), to: t ? new Date(t).getTime() : new Date(f).getTime() + 3.6e6 };
      }
    }
    for (const el of box.querySelectorAll("[data-role]")) d.roles[+el.dataset.role].need = el.value;
  };
  function bind() {
    for (const el of box.querySelectorAll("input,textarea,select")) {
      el.addEventListener(el.type === "range" ? "input" : "change", () => { keep(); if (el.type === "range") { const v = box.querySelector("[data-flexv]"); if (v) v.textContent = el.value + "%"; } paintSoon(); });
    }
    for (const b of box.querySelectorAll("[data-place]")) b.onclick = async () => {
      keep();
      const k = b.dataset.place;
      if (k === "here") {
        try { d.at = await hereOnce(); } catch (e) { fail(e); return; }
        if (cm.view && cm.mode === "point") cm.view.setCenter(d.at, zoomForKm(d.r));
      }
      d.place = k;
      paint();
    };
    for (const b of box.querySelectorAll("[data-when]")) b.onclick = () => {
      keep();
      d.whenMode = b.dataset.when;
      const now = Date.now();
      if (d.whenMode === "any") d.when = null;
      else if (d.whenMode === "now") d.when = { from: now, to: now + 2 * 3.6e6 };
      else if (d.whenMode === "today") { const e = new Date(); e.setHours(23, 59, 0, 0); d.when = { from: now, to: e.getTime() }; }
      paint();
    };
    for (const b of box.querySelectorAll("[data-hand]")) b.onclick = async () => {
      keep();
      let role = b.dataset.hand;
      if (!role) { role = String((await LT.ui.prompt(L("Name the hand you need", "需要的人手是", "需要的人手是"), "")) || "").trim().toLowerCase(); if (!role) return; }
      if (!d.roles.length && d.role === role) { d.role = ""; return paint(); }
      if (!d.role) { d.role = role; return paint(); }
      if (!d.roles.length) d.roles.push({ role: d.role, need: d.title });
      const r = { role, need: "" };
      if (role === "carry") { r.from = "prev"; r.to = "me"; r.need = L("deliver it to me", "送到我這裡", "送到我这里"); }
      d.roles.push(r);
      paint();
    };
    for (const b of box.querySelectorAll("[data-unrole]")) b.onclick = () => { keep(); d.roles.splice(+b.dataset.unrole, 1); if (d.roles.length === 1) { d.role = d.roles[0].role; d.roles = []; } paint(); };
    for (const b of box.querySelectorAll("[data-ttl]")) b.onclick = () => { keep(); d.ttl = Number(b.dataset.ttl); paint(); };
  }
  let pT = 0;
  const paintSoon = () => { clearTimeout(pT); pT = setTimeout(() => { if (sh.closed) return; const bd = sh.querySelector(".ag-sheet-bd"); const y = bd.scrollTop; paint(); bd.scrollTop = y; }, 250); };
  sh.querySelector("#ag-send").onclick = async () => {
    keep();
    const btn = sh.querySelector("#ag-send");
    btn.disabled = true;
    try {
      const body = draftBody();
      if (body.roles && body.roles.length > 1 && body.price) {
        const carriers = body.roles.filter((x) => x.role === "carry").length, others = body.roles.length - carriers;
        body.roles = body.roles.map((r) => Object.assign({}, r, { share: r.role === "carry" ? (others ? 0.25 : 1) / Math.max(1, carriers) : (carriers ? 0.75 : 1) / Math.max(1, others) }));
      }
      const made = await call("post", body);
      if (d.side === "ask" && d.instant) await call("instant", { key: made.key, on: true }).catch(() => {});
      sh.done();
      ui.mine = null;
      toast(L("Posted — matching now", "已發出 — 正在配對", "已发出 — 正在配对"));
      openIntent(made.key, { matches: true });
    } catch (e) { btn.disabled = false; fail(e); }
  };
  paint();
}

// ---- the price band -----------------------------------------------------------------------
/** What the asker would pay (up to its ceiling) against what the runner would take (down to its floor). */
function bandHtml(m, cur) {
  if (!m || m.status === "open" || m.status === "cur" || m.ceil == null) {
    return `<div class="ag-meter-st"><span class="ag-tag">${esc(m && m.status === "cur" ? L("different currency", "貨幣不同", "货币不同") : T.open)}</span>${m && m.deal != null ? esc(money({ cur }, m.deal)) : ""}</div>`;
  }
  const lo = Math.min(m.ask, m.floor) * 0.85, hi = Math.max(m.offer, m.ceil) * 1.12;
  const x = (v) => ((v - lo) / (hi - lo)) * 100;
  const askL = x(Math.max(lo, m.ask * 0.85)), askR = x(m.ceil);
  const offL = x(m.floor), offR = x(Math.max(m.offer * 1.1, m.floor));
  const ov = m.status === "ok" ? `<div class="ov" style="left:${offL}%;width:${Math.max(1, askR - offL)}%"></div>` : "";
  const deal = m.deal != null ? `<div class="deal" style="left:${x(m.deal)}%"><span>${esc(money({ cur: m.cur || cur }, m.deal))}</span></div>` : "";
  const st = m.status === "ok" ? `<span class="ag-tag ok">${ico("check", 11)} ${esc(L("prices meet", "價錢吻合", "价钱吻合"))}</span>`
    : m.status === "near" ? `<span class="ag-tag near">${esc(L("close — counter it", "接近 — 可還價", "接近 — 可还价"))} ${Math.round(m.gap * 100)}%</span>`
    : `<span class="ag-tag">${esc(L("too far apart", "差距太大", "差距太大"))}</span>`;
  return `<div class="ag-band"><div class="axis"></div><div class="b ask" style="left:${askL}%;width:${Math.max(1, askR - askL)}%"></div>
    <div class="b offer" style="left:${offL}%;width:${Math.max(1, offR - offL)}%"></div>${ov}${deal}</div>
    <div class="ag-meter-st">${st}<span style="color:var(--lt-muted);font-size:12px">${esc(L("need", "需求", "需求"))} ≤ ${esc(money({ cur: m.cur }, m.ceil))} · ${esc(L("offer", "供應", "供应"))} ≥ ${esc(money({ cur: m.cur }, m.floor))}</span></div>`;
}

// ---- one intent ----------------------------------------------------------------------------
async function openIntent(key, opt) {
  const o = opt || {};
  let c;
  try { c = await call("get", { key }); } catch (e) { return fail(e); }
  if (isGoods(c)) return openMarket(c.key);
  ui.seen.add(c.key);
  await socialOf(c.author.tid, c.author.pub).catch(() => {});
  const side = c.side;
  const job = (ui.jobs || []).find((h) => h.card.key === c.key);
  const sh = sheet(`${ico(side === "ask" ? "hand" : "store", 18)} ${esc(c.title || side)}`, `<div class="ag-imap" id="ag-it-map"></div><div id="ag-it"></div>`, "");
  const box = sh.querySelector("#ag-it");
  let mapView = null;
  Promise.resolve(intentMap(sh.querySelector("#ag-it-map"), c)).then((v) => { mapView = v; if (sh.closed && v) v.destroy(); });
  sh.onGone = () => { if (mapView) mapView.destroy(); };
  const foot = document.createElement("div");
  foot.className = "ag-sheet-ft";
  sh.querySelector(".ag-sheet-in").appendChild(foot);
  const myPrice = { amt: job && job.job.fare != null ? job.job.fare : c.price ? c.price.amt : "", flex: 0.1 };
  let meter = null, rule = null;
  if (c.mine && side === "ask") rule = await call("instant", { key: c.key }).catch(() => null);
  const paint = async () => {
    const parts = [];
    parts.push(`<div class="ag-meta" style="margin:0 0 8px">${whoHtml(c.author, 28)}${trustDots(c.imp)}${repHtml(c.rep)}${badgeHtml(c.author.pub)}<span>${esc(ago(c.ts))}</span>
      ${c.expired ? `<span class="ag-tag">${esc(L("closed", "已截止", "已截止"))}</span>` : `<span>${esc(L("until", "至", "至"))} ${esc(new Date(c.exp).toLocaleDateString())}</span>`}</div>`);
    if (c.text) parts.push(`<div style="white-space:pre-wrap;line-height:1.5;margin-bottom:8px;word-break:break-word">${esc(c.text)}</div>`);
    if (c.deliver) parts.push(`<div class="ag-box" style="margin-bottom:8px"><b>${esc(L("Done when", "完成標準", "完成标准"))}</b><div style="margin-top:4px;white-space:pre-wrap">${esc(c.deliver)}</div></div>`);
    if ((c.caps || []).length) parts.push(`<div class="ag-chips" style="margin-bottom:8px">${c.caps.map((x) => `<span class="ag-tag">${esc(x)}</span>`).join("")}${c.vis && c.vis !== "public" ? `<span class="ag-tag">${esc(c.vis === "circle" ? L("Circle", "圈子", "圈子") : L("Specific people", "指定的人", "指定的人"))}</span>` : ""}${c.free ? `<span class="ag-tag">${esc(L("Free", "免費", "免费"))}</span>` : ""}</div>`);
    const tree = await call("chain", { key: c.key }).catch(() => null);
    if (tree && tree.nodes && tree.nodes.length > 1) parts.push(`<div class="ag-h">${esc(L("Cooperation", "合作鏈", "合作链"))} · ${esc(L("depth", "深度", "深度"))} ${tree.depth}</div><ul class="ag-tree">${tree.nodes.map((n) => `<li style="margin-left:${n.depth * 14}px"><b>${esc(n.title || L("Part", "分項", "分项"))}</b> <span class="ag-tag">${esc(n.step || L("open", "待接", "待接"))}</span>${n.split ? `<span class="ag-tag">${Math.round(n.split * 100)}%</span>` : ""}${n.flag ? `<span class="ag-tag">${esc(n.flag)}</span>` : ""}${n.agent ? `<span class="ag-tag">AI</span>` : ""}</li>`).join("")}</ul>`);
    if (c.media && c.media.length) parts.push(`<div style="display:flex;gap:6px;overflow-x:auto;margin:6px 0">${c.media.map((m) => `<img alt="" src="${esc(m)}" style="height:120px;border-radius:12px">`).join("")}</div>`);
    parts.push(`<div class="ag-meta" style="margin:4px 0 10px">${c.price ? `<span class="pr">${esc(money(c.price))}</span><span>± ${Math.round((c.price.flex || 0) * 100)}%</span>` : `<span>${esc(T.open)}</span>`}
      <span>${ico(c.route ? "route" : c.at ? "pin" : "globe", 13)}${esc(placeText(c))}</span>${c.when ? `<span>${ico("clock", 13)}${esc(whenText(c.when))}</span>` : ""}${c.role ? `<span class="ag-tag">${esc(roleLabel(c.role))}</span>` : ""}${chainHtml(c)}</div>`);
    if (job) parts.push(`<div class="ag-meta" style="margin:-4px 0 10px"><span class="pr">${esc(L("For you", "給你", "给你"))} ${esc(cash(job.job.fare))}</span>
      ${job.job.pickupKm != null ? `<span>${ico("target", 12)}${esc(kmText(job.job.pickupKm))}</span>` : ""}<span>${ico("clock", 12)}~${job.job.minutes} min</span>${job.job.perHour != null ? `<span>${esc(cash(Math.round(job.job.perHour)))}/h</span>` : ""}</div>`);
    if (c.roles && c.roles.length) parts.push(`<div class="ag-h">${esc(T.hands)}</div>` + c.roles.map((r, i) => `<div class="ag-row"><span class="lab"><span class="ag-tag">${i + 1}</span></span><div class="val"><b>${esc(roleLabel(r.role))}</b><span style="color:var(--lt-muted)">${esc(r.need)}</span></div></div>`).join(""));
    if (c.mine && rule && side === "ask" && !c.accepted && !c.expired) parts.push(`<label class="ag-rule"><span>${ico("bolt")}</span><div class="body"><b>${esc(L("Instant", "即時接單", "即时接单"))}</b>
      <small>${esc(L("Take the first runner whose price fits", "自動接受第一位價錢合適的人", "自动接受第一位价钱合适的人"))}</small></div><input type="checkbox" id="ag-inst"${rule.on ? " checked" : ""}></label>`);
    for (const v of c.deals || (c.deal ? [c.deal] : [])) { ui.dealBy.set(v.key, v); parts.push(dealHtml(v)); }
    if (c.mine && c.answers && c.answers.length) {
      parts.push(`<div class="ag-h">${esc(L("Runners", "接單者", "接单者"))} · ${c.answers.length}</div>`);
      for (const a of c.answers) {
        const taken = c.accepted && c.accepted.bid === a.id;
        parts.push(`<div class="ag-row" style="flex-direction:column;align-items:stretch"><div style="display:flex;gap:8px;align-items:center;min-width:0">${av(a.author, 28)}
            <div style="flex:1;min-width:0"><b data-nm="${esc(a.author.pub)}" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(nameOf(a.author))}</b>
              <span class="ag-meta" style="margin-top:2px">${trustDots(a.imp)}${repHtml(a.rep)}${badgeHtml(a.author.pub)}${a.eta ? `<span>${ico("clock", 12)}~${a.eta} min</span>` : ""}</span></div>
            ${a.price ? `<b>${esc(money(a.price))}</b>` : ""}${a.agent ? `<span class="ag-tag">${ico("spark", 11)}AI</span>` : ""}${taken ? `<span class="ag-tag ok">${ico("check", 11)}</span>` : (!c.accepted && !a.declined ? `<button type="button" class="ag-btn sm ok" data-acc="${esc(a.id)}">${esc(T.accept)}</button><button type="button" class="ag-btn sm" data-no="${esc(a.id)}">${esc(L("Decline", "拒絕", "拒绝"))}</button>` : "")}<button type="button" class="ag-btn sm" data-pre="${esc(c.key)}" data-pre-pub="${esc(a.author.pub)}" data-pre-tid="${esc(a.author.tid)}">${ico("chat", 14)}</button></div>
          ${a.text ? `<div style="margin:6px 0 0 36px;color:var(--lt-muted);word-break:break-word">${esc(a.text)}</div>` : ""}
          <div style="margin:4px 0 0 36px">${bandHtml(a.meter, (c.price || a.price || {}).cur)}</div></div>`);
      }
    } else if (!c.mine && !c.deal && !c.expired) {
      const theirs = c.price || null;
      const mine = myPrice.amt === "" ? null : { amt: Number(myPrice.amt), flex: myPrice.flex, cur: (theirs || {}).cur || curOf(), per: "once" };
      const askP = side === "ask" ? theirs : mine, offP = side === "ask" ? mine : theirs;
      meter = askP && offP ? await call("meter", { ask: Object.assign({ price: askP }, c.route ? { route: c.route } : {}), offer: { price: offP } }).catch(() => null) : null;
      parts.push(`<div class="ag-h">${esc(side === "ask" ? L("Your price", "你的價錢", "你的价钱") : L("What you would pay", "你願付", "你愿付"))}</div>
        <div style="display:flex;gap:8px;align-items:center;min-width:0"><input class="ag-in num" type="number" min="0" inputmode="decimal" id="ag-my" value="${esc(myPrice.amt)}" placeholder="${esc(T.open)}">
        <label style="flex:1;min-width:0;display:flex;gap:6px;align-items:center;font-size:12px;color:var(--lt-muted)">± <b id="ag-myf">${Math.round(myPrice.flex * 100)}%</b><input type="range" id="ag-myflex" min="0" max="50" step="5" value="${Math.round(myPrice.flex * 100)}" style="flex:1;min-width:0"></label></div>
        ${meter ? bandHtml(meter, (theirs || {}).cur) : ""}
        <textarea class="ag-in" id="ag-note" style="width:100%;margin-top:10px" placeholder="${esc(L("A word with your answer", "附一句話", "附一句话"))}"></textarea>`);
    }
    box.innerHTML = parts.join("");
    warm([c.author, ...(c.answers || []).map((a) => a.author)]);
    fillQr(box);
    bindIntent();
    paintFoot();
  };
  const paintFoot = () => {
    const btns = [];
    if (c.mine) {
      btns.push(`<button type="button" class="ag-btn" data-ia="matches">${ico("target", 16)}${esc(T.matches)}</button>`);
      if (side === "ask" && c.roles && c.roles.length) btns.push(`<button type="button" class="ag-btn" data-ia="plan">${ico("chain", 16)}${esc(T.plan)}</button>`);
      if (!c.accepted && !c.expired) {
        btns.push(`<button type="button" class="ag-btn sm" data-ia="edit">${esc(L("Edit", "修改", "修改"))}</button>`);
        btns.push(`<button type="button" class="ag-btn sm" data-ia="close">${esc(T.close)}</button>`);
      }
    } else if (c.deal && c.deal.role === "provider" && c.deal.step !== "done" && c.deal.step !== "cancelled") {
      btns.push(`<button type="button" class="ag-btn" data-ia="delegate">${ico("layers", 16)}${esc(L("Delegate part…", "分派一部分…", "分派一部分…"))}</button>`);
    }
    if (!c.mine && !c.deal && !c.expired) {
      if (side === "ask" && job) btns.push(job.sent ? `<button type="button" class="ag-btn" data-ia="untake">${esc(L("Withdraw", "撤回", "撤回"))}</button>`
        : `<button type="button" class="ag-btn offer" data-ia="take">${ico("check", 16)}${esc(L("Take", "接單", "接单"))} · ${esc(cash(myPrice.amt === "" ? job.job.fare : Number(myPrice.amt)))}</button>`);
      else {
        const ok = meter && meter.status === "ok";
        btns.push(`<button type="button" class="ag-btn ${side === "ask" ? "offer" : "ask"}" data-ia="answer">${ico(side === "ask" ? "store" : "hand", 16)}${esc(ok ? T.take + " · " + money({ cur: (c.price || {}).cur }, meter.deal) : T.answer)}</button>`);
      }
    }
    foot.innerHTML = btns.join("");
    foot.style.display = btns.length ? "" : "none";
    for (const b of foot.querySelectorAll("[data-ia]")) b.onclick = () => act(b.dataset.ia, b);
  };
  const reload = () => call("get", { key: c.key }).then((n) => { c = n; return paint(); });
  const bindIntent = () => {
    const my = box.querySelector("#ag-my"), mf = box.querySelector("#ag-myflex");
    let t = 0;
    const re = () => { clearTimeout(t); t = setTimeout(() => { const bd = sh.querySelector(".ag-sheet-bd"); const y = bd.scrollTop; paint().then(() => { bd.scrollTop = y; }); }, 280); };
    if (my) my.oninput = () => { myPrice.amt = my.value; re(); };
    if (mf) mf.oninput = () => { myPrice.flex = Number(mf.value) / 100; box.querySelector("#ag-myf").textContent = mf.value + "%"; re(); };
    const inst = box.querySelector("#ag-inst");
    if (inst) inst.onchange = async () => {
      try { rule = await call("instant", { key: c.key, on: inst.checked }); await reload(); } catch (e) { inst.checked = !inst.checked; fail(e); }
    };
    for (const b of box.querySelectorAll("[data-no]")) b.onclick = async () => {
      b.disabled = true;
      try { await call("decline", { re: c.key, bid: b.dataset.no }); toast(L("Declined", "已拒絕", "已拒绝")); await reload(); }
      catch (e) { b.disabled = false; fail(e); }
    };
    for (const b of box.querySelectorAll("[data-pre]")) b.onclick = () => openThread(b.dataset.pre, { pub: b.dataset.prePub, tid: b.dataset.preTid });
    for (const b of box.querySelectorAll("[data-acc]")) b.onclick = async () => {
      b.disabled = true;
      try { await call("accept", { re: c.key, bid: b.dataset.acc }); toast(T.deal); ui.deals = null; await reload(); }
      catch (e) { b.disabled = false; fail(e); }
    };
  };
  sh.refresh = reload;
  const act = async (a, btn) => {
    if (a === "matches") return showMatches(c);
    if (a === "plan") return showPlan(c);
    if (a === "edit") { sh.done(); return taskSheet(taskSeed(c)); }
    if (a === "delegate") { sh.done(); return taskSheet({ ofKey: c.key, ofTitle: c.title || "" }); }
    if (a === "close") {
      if (!(await LT.ui.confirm(L("Withdraw it?", "撤回？", "撤回？")))) return;
      try { await call("close", { key: c.key }); sh.done(); ui.mine = null; paintMain(); } catch (e) { fail(e); }
      return;
    }
    btn.disabled = true;
    try {
      if (a === "take") {
        await takeJob(c.key, myPrice.amt === "" ? undefined : Number(myPrice.amt), (box.querySelector("#ag-note") || {}).value);
        sh.done();
        return;
      }
      if (a === "untake") { await untakeJob(c.key); sh.done(); return; }
      if (a === "answer") {
        const note = box.querySelector("#ag-note");
        const price = myPrice.amt === "" ? null : { amt: meter && meter.status === "ok" ? meter.deal : Number(myPrice.amt), flex: myPrice.flex, cur: (c.price || {}).cur || curOf(), per: "once" };
        await call("bid", { re: c.key, text: note ? note.value : "", price, agent: ui.asAgent ? { id: ui.asAgent } : undefined });
        toast(L("Sent — they will see it now", "已送出 — 對方即時可見", "已送出 — 对方即时可见"));
        sh.done();
      }
    } catch (e) { btn.disabled = false; fail(e); }
  };
  await paint();
  if (o.matches) showMatches(c);
}
async function showMatches(c) {
  const hits = await call("match", { key: c.key, limit: 40 }).catch(() => []);
  const sh = sheet(`${ico("target", 18)} ${esc(T.matches)} · ${hits.length}`, hits.length
    ? `<div class="ag-list">${hits.map((h) => cardHtml(h.card, { fit: h.fit })).join("")}</div>`
    : `<div class="ag-empty"><b>${esc(L("No one yet", "暫時未有", "暂时未有"))}</b>${esc(L("It is out now. Runners nearby see it as it lands.", "已發出，附近的接單者會即時看到。", "已发出，附近的接单者会实时看到。"))}</div>`);
  warm(hits.map((h) => h.card.author));
  sh.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act=open]");
    if (!el) return;
    e.stopPropagation();
    const h = hits.find((x) => x.card.key === el.dataset.key);
    if (h) reachOut(c, h); else openIntent(el.dataset.key);
  }, true);
}
/** From my intent to theirs in one tap: my price meets theirs, the answer carries both. */
function reachOut(mine, h) {
  const m = h.fit.price;
  const sh = sheet(`${esc(h.card.title)}`, `${cardHtml(h.card, { fit: h.fit })}<div class="ag-h">${esc(T.price)}</div>${bandHtml(m, (mine.price || {}).cur)}
    <textarea class="ag-in" id="ag-ro" style="width:100%;margin-top:10px" placeholder="${esc(L("A word", "附一句話", "附一句话"))}">${esc(mine.title)}</textarea>`,
    `<button type="button" class="ag-btn" data-act="open" data-key="${esc(h.card.key)}">${esc(L("View", "查看", "查看"))}</button><button type="button" class="ag-btn ${mine.side}" id="ag-ro-go">${esc(m.status === "ok" ? T.take + " · " + money({ cur: m.cur }, m.deal) : T.answer)}</button>`);
  sh.querySelector("#ag-ro-go").onclick = async () => {
    try {
      const price = m.deal != null ? { amt: m.deal, cur: m.cur || (mine.price || {}).cur || curOf(), per: "once", flex: 0 } : mine.price || null;
      await call("bid", { re: h.card.key, text: sh.querySelector("#ag-ro").value, price, offer: mine.side === "offer" ? mine.path : undefined });
      toast(L("Sent", "已送出", "已送出"));
      sh.done();
    } catch (e) { fail(e); }
  };
}
async function showPlan(c) {
  const p = await call("plan", { key: c.key }).catch(() => ({ bundles: [] }));
  const rows = (p.bundles || []).map((b, i) => `<div class="ag-box" style="margin:0 0 10px">
    <div style="display:flex;align-items:center;gap:8px"><b style="flex:1">${esc(L("Option", "方案", "方案"))} ${i + 1}</b><span class="ag-tag ${b.status === "ok" ? "ok" : b.status === "near" ? "near" : ""}">${esc(money(c.price, b.total))}${b.budget ? " / " + esc(money(c.price, b.budget)) : ""}</span></div>
    ${b.legs.map((l, j) => `<div class="ag-row"><span class="lab"><span class="ag-tag">${j + 1}</span></span><div class="val" style="flex-wrap:nowrap">${av(l.card.author, 24)}
      <div style="flex:1;min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l.card.title)}</b><small style="color:var(--lt-muted)">${esc(roleLabel(l.role))} · ${esc(nameOf(l.card.author))}${l.fit.km != null ? " · " + esc(kmText(l.fit.km)) : ""}</small></div>
      <b>${l.amt != null ? esc(money(c.price, l.amt)) : "—"}</b></div></div>`).join("")}
    <button type="button" class="ag-btn ask" style="width:100%;margin-top:8px" data-bundle="${i}">${ico("chain", 16)}${esc(L("Ask all of them", "一併邀請", "一并邀请"))}</button></div>`).join("");
  const sh = sheet(`${ico("chain", 18)} ${esc(T.plan)}`, rows || `<div class="ag-empty"><b>${esc(L("Not every hand is here yet", "人手未齊", "人手未齐"))}</b>${esc(p.missing ? roleLabel(p.missing) : "")}</div>`);
  warm((p.bundles || []).flatMap((b) => b.legs.map((l) => l.card.author)));
  for (const b of sh.querySelectorAll("[data-bundle]")) b.onclick = async () => {
    const bundle = p.bundles[+b.dataset.bundle];
    b.disabled = true;
    try {
      for (const l of bundle.legs) {
        await call("bid", { re: l.card.key, text: c.title + " · " + roleLabel(l.role) + (l.need ? " · " + l.need : ""),
          price: l.amt != null ? { amt: l.amt, cur: (c.price || {}).cur || curOf(), per: "once", flex: 0 } : null });
      }
      toast(L("Asked", "已邀請", "已邀请") + " · " + bundle.legs.length);
      sh.done();
    } catch (e) { b.disabled = false; fail(e); }
  };
}

// ---- deals: steps, proof, chat, ratings ----------------------------------------------------------
function dealHtml(v) {
  const idx = STEPS.findIndex((s) => s[0] === v.step);
  const peer = { pub: v.peer.pub, tid: v.peer.tid };
  const live = v.step !== "done" && v.step !== "cancelled";
  const next = live && idx < STEPS.length - 1 ? STEPS[idx + 1] : null;
  const canNext = next && (v.role === "provider" ? next[0] !== "done" || v.step === "delivered" : next[0] === "done" || v.step === "delivered");
  return `<div class="ag-deal" data-deal="${esc(v.key)}">
    <div class="hd">${av(peer, 28)}<b>${esc(nameOf(peer))}<small style="display:block;color:var(--lt-muted);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.role === "client" ? L("your runner", "你的接單者", "你的接单者") : L("your client", "你的客人", "你的客人"))} · ${esc(v.intent.title)}</small></b>
      ${badgeHtml(peer.pub)}${(v.intent && v.intent.agent) || (v.answer && v.answer.agent) ? `<span class="ag-tag">${ico("spark", 11)}AI</span>` : ""}<span class="ag-tag ag-role ${v.role === "client" ? "emp" : "hunt"}">${esc(v.role === "client" ? L("Employer", "僱主", "雇主") : L("Hunter", "接單", "接单"))}</span>${v.price != null ? `<b style="flex:none;font-size:16px">${esc(money(v.intent.price || v.answer.price, v.price))}</b>` : ""}</div>
    <div class="ag-step${v.step === "cancelled" ? " cx" : ""}">${STEPS.map(([k, l], i) => `<div class="${i <= idx ? "on" : ""}">${esc(l)}</div>`).join("")}</div>
    ${v.role === "client" && v.code && live ? `<div class="ag-code"><small>${esc(L("Hand-off code — show the QR or say it when it arrives", "交收碼 — 送到時出示 QR 或說出", "交收码 — 送到时出示 QR 或说出"))}</small><div class="ag-qr" data-qr="EUS-HANDOFF:${esc(v.code)}"></div><b>${esc(v.code.split("").join(" "))}</b></div>` : ""}
    ${v.role === "provider" && v.needCode && live && v.step !== "delivered" ? `<div class="ag-row"><span class="lab">${ico("qr")}</span><div class="val">${esc(L("Hand-off needs the client's 4-digit code", "交收須輸入客人的 4 位交收碼", "交收须输入客人的 4 位交收码"))}${v.codeHash ? "" : `<small style="display:block;color:var(--lt-muted)">${esc(L("Code check still on its way", "交收碼核對資料傳送中", "交收码核对资料传送中"))}</small>`}</div></div>` : ""}
    ${v.drop ? `<div class="ag-row"><span class="lab">${ico("pin")}</span><div class="val">${esc(v.drop.label || (v.drop.lat + ", " + v.drop.lng))}${v.note ? " · " + esc(v.note) : ""}</div></div>` : v.note ? `<div style="font-size:13px;color:var(--lt-muted)">${esc(v.note)}</div>` : ""}
    ${v.photo ? `<img class="ag-proof" alt="proof" src="${esc(v.photo)}">` : ""}
    ${v.changes ? `<div class="ag-hint">${esc(L("Changes requested", "請修改", "请修改"))}: ${esc(v.changes)}</div>` : ""}
    ${v.dispute ? `<div class="ag-hint">${esc(L("Disputed", "有爭議", "有争议"))}: ${esc(v.dispute)}</div>` : ""}
    ${(v.intent.miles || []).length && v.role === "client" ? `<div class="ag-chips" style="margin-top:8px">${v.intent.miles.map((m) => `<button type="button" class="ag-chip" data-mile="${esc(m.id)}" data-key="${esc(v.intentKey)}">${ico("check", 12)}${esc(m.title)}</button>`).join("")}</div>` : ""}
    <div class="acts">
      ${canNext ? `<button type="button" class="ag-btn sm ok" data-step="${esc(next[0])}">${ico("check", 14)}${esc(v.role === "client" && next[0] === "done" ? L("Accept delivery", "驗收", "验收") : next[1])}</button>` : ""}
      ${v.role === "client" && v.step === "delivered" ? `<button type="button" class="ag-btn sm" data-revise="${esc(v.key)}">${esc(L("Request changes", "要求修改", "要求修改"))}</button>` : ""}
      <button type="button" class="ag-btn sm" data-chat="${esc(v.key)}">${ico("chat", 14)}${esc(T.message)}</button>
      <button type="button" class="ag-btn sm" data-wt="${esc(peer.pub)}">${esc(L("WorldTalk", "WorldTalk", "WorldTalk"))}</button>
      ${v.role === "provider" && live ? `<button type="button" class="ag-btn sm" data-del="${esc(v.intentKey)}">${ico("layers", 14)}${esc(L("Delegate part…", "分派一部分…", "分派一部分…"))}</button>` : ""}
      ${live ? `<button type="button" class="ag-btn sm" data-flag="${esc(v.key)}">${esc(L("Dispute", "爭議", "争议"))}</button>` : ""}
      ${live ? `<button type="button" class="ag-btn sm" data-step="cancelled">${esc(T.cancel)}</button>` : ""}
      ${v.step === "done" || v.step === "delivered" ? `<span class="ag-stars" title="${esc(L("Rate", "評分", "评分"))}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="${v.rated.me >= n ? "on" : ""}" data-rate="${n}" aria-label="${n}">${ico("star", 20)}</button>`).join("")}</span>` : ""}
    </div></div>`;
}
function fillQr(root) {
  for (const el of root.querySelectorAll("[data-qr]:not([data-done])")) {
    el.dataset.done = "1";
    kernel.call("qr.svg", [el.dataset.qr, 150]).then((svg) => { el.innerHTML = svg; }).catch(() => el.remove());
  }
}
/** Proof at the door: the client's code (typed, or scanned off their screen) and/or a photo. */
function proofSheet(v) {
  return new Promise((resolve) => {
    const st = { code: "", photo: "" };
    const sh = sheet(`${ico("check", 18)} ${esc(L("Hand off", "交收", "交收"))}`,
      `${v.needCode ? `<div style="text-align:center;color:var(--lt-muted);margin-bottom:10px">${esc(L("Scan the client's QR, or type their 4-digit code", "掃描客人的 QR，或輸入 4 位交收碼", "扫描客人的 QR，或输入 4 位交收码"))}</div>
        <input class="ag-in ag-codein" id="ag-cp" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="one-time-code">
        <button type="button" class="ag-btn" style="width:100%;margin-top:8px" id="ag-scan">${ico("qr", 16)}${esc(L("Scan QR", "掃描 QR", "扫描 QR"))}</button>` : ""}
      <label class="ag-btn" style="width:100%;margin-top:8px">${ico("camera", 16)}${esc(L("Photo proof", "相片證明", "相片证明"))}<input type="file" accept="image/*" capture="environment" id="ag-ph" style="display:none"></label>
      <img class="ag-proof" id="ag-ph-img" alt="" style="display:none">`,
      `<button type="button" class="ag-btn" data-x>${esc(T.cancel)}</button><button type="button" class="ag-btn ok" id="ag-cp-ok"${v.needCode ? " disabled" : ""}>${esc(STEPS[2][1])}</button>`, () => resolve(null));
    const ok = sh.querySelector("#ag-cp-ok"), inp = sh.querySelector("#ag-cp");
    const ready = () => { ok.disabled = v.needCode && st.code.length !== 4; };
    if (inp) {
      inp.oninput = () => { inp.value = inp.value.replace(/\D/g, "").slice(0, 4); st.code = inp.value; ready(); };
      setTimeout(() => inp.focus(), 50);
      sh.querySelector("#ag-scan").onclick = async () => {
        try {
          const r = await kernel.call("camera.open", { plugin: "qr", title: L("Client's hand-off QR", "客人的交收 QR", "客人的交收 QR") });
          const m = String((r && r.value) || "").match(/(\d{4})\s*$/);
          if (!m) return toast(L("That QR is not a hand-off code", "這不是交收碼", "这不是交收码"));
          st.code = inp.value = m[1];
          ready();
        } catch (e) { if (!e || e.name !== "AbortError") fail(e); }
      };
    }
    sh.querySelector("#ag-ph").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      st.photo = await thumb(f).catch(() => "");
      const img = sh.querySelector("#ag-ph-img");
      if (st.photo) { img.src = st.photo; img.style.display = ""; }
    };
    ok.onclick = () => { sh.done(); resolve({ code: st.code || undefined, photo: st.photo || undefined }); };
  });
}
async function thumb(file) {
  const bmp = await createImageBitmap(file);
  for (const [side, qual] of [[320, 0.62], [240, 0.55], [160, 0.5]]) {
    const s = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(bmp.width * s));
    cv.height = Math.max(1, Math.round(bmp.height * s));
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const url = cv.toDataURL("image/jpeg", qual);
    if (url.length <= 23000) return url;
  }
  return "";
}
async function stepDeal(key, step) {
  const v = ui.dealBy.get(key);
  if (step === "cancelled" && !(await LT.ui.confirm(L("Cancel this job? The other side is told.", "取消這單？對方會收到通知。", "取消这单？对方会收到通知。")))) return;
  let extra = {};
  if (step === "delivered" && v && v.role === "provider") { extra = await proofSheet(v); if (!extra) return; }
  try {
    await call("step", Object.assign({ key, step }, extra));
    if (step === "delivered" && v && v.role === "provider") toast(L("Delivered — rate your client", "已送達 — 為客人評分", "已送达 — 为客人评分"));
    if (step === "cancelled") toast(L("Cancelled", "已取消", "已取消"));
    ui.deals = null;
    refreshAll();
  } catch (e) { fail(e); }
}
async function openChat(key) {
  const sh = sheet(`${ico("chat", 18)} ${esc(T.message)}`, `<div class="ag-msgs" id="ag-msgs"></div>`,
    `<input class="ag-in grow" id="ag-say" placeholder="${esc(T.message)}" enterkeyhint="send"><button type="button" class="ag-btn pri" style="flex:none" id="ag-say-go">${ico("chat", 16)}</button>`);
  const draw = async () => {
    const list = await call("talk", { key }).catch(() => []);
    const box = sh.querySelector("#ag-msgs");
    if (!box || sh.closed) return;
    box.innerHTML = list.map((m) => `<div class="ag-msg${m.me ? " me" : ""}">${esc(m.text)}</div>`).join("") || `<div class="ag-empty">${esc(L("Say hello", "打個招呼", "打个招呼"))}</div>`;
    const bd = sh.querySelector(".ag-sheet-bd");
    bd.scrollTop = bd.scrollHeight;
  };
  const send = async () => {
    const inp = sh.querySelector("#ag-say");
    const t = inp.value.trim();
    if (!t) return;
    inp.value = "";
    try { await call("say", { key, text: t }); draw(); } catch (e) { fail(e); }
  };
  sh.querySelector("#ag-say-go").onclick = send;
  sh.querySelector("#ag-say").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } };
  const off = kernel.on("market", (ev) => { if ((ev.changes || []).some((x) => x.t === "deal")) draw(); });
  sh.onGone = () => off();
  draw();
}

// ---- runner actions ---------------------------------------------------------------------------
async function takeJob(key, fare, text) {
  const r = await call("take", { key, fare, text: text || undefined, agent: ui.asAgent ? { id: ui.asAgent } : undefined });
  ui.dismissed.add(key);
  toast(L("Sent — waiting for the asker", "已送出 — 等候對方確認", "已送出 — 等候对方确认") + (r.price ? " · " + money(r.price) : ""));
  refreshAll();
  return r;
}
async function untakeJob(key) {
  await call("untake", { key });
  toast(L("Withdrawn", "已撤回", "已撤回"));
  refreshAll();
}
async function skipJob(key, el) {
  if (el) el.classList.add("gone");
  ui.dismissed.add(key);
  await call("skip", { key }).catch(() => {});
  toast(L("Skipped", "已略過", "已略过"), { label: L("Undo", "復原", "复原"), fn: async () => { ui.dismissed.delete(key); await call("skip", { key, undo: true }).catch(() => {}); refreshAll(); } });
  setTimeout(refreshAll, 220);
}
async function setOnline(on) {
  if (!on && ui.run.length && !(await LT.ui.confirm(L("Go offline? You keep the jobs you have; no new ones arrive.", "離線？手上的工作保留，不會再收到新工作。", "离线？手上的工作保留，不会再收到新工作。")))) return;
  for (const b of container.querySelectorAll("[data-online]")) b.disabled = true;
  try {
    ui.duty = await call("duty", { on });
    ui.offerSeen = null;
    ui.dismissed.clear();
    syncGeo();
    paintStatus();
    toast(on ? L("You are online", "你已上線", "你已上线") : L("You are offline", "你已離線", "你已离线"));
  } catch (e) { fail(e); }
  paintMain();
}

// ---- location: only while online ---------------------------------------------------------------
function onPos(p) {
  if (!p || typeof p.lat !== "number") return;
  ui.here = { lat: p.lat, lng: p.lng };
  ui.geo.at = Date.now();
  call("here", ui.here).catch(() => {});
  for (const m of Object.values(ui.maps)) { m.me = ui.here; if (m.view) m.view.me(ui.here); }
}
function syncGeo() {
  const want = !!(ui.duty && ui.duty.on) && container.isConnected;
  if (want === ui.geo.on) return;
  ui.geo.on = want;
  if (want) {
    ui.geo.off = kernel.on("geo.pos", onPos);
    kernel.call("geo.watch", [true]).catch(() => {});
    kernel.call("geo.once").then(onPos).catch(() => {});
  } else {
    if (ui.geo.off) ui.geo.off();
    ui.geo.off = null;
    kernel.call("geo.watch", [false]).catch(() => {});
  }
}

function localDt(v) {
  const n = typeof v === "number" ? v : Date.parse(v || "");
  if (!n) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  const p = (x) => String(x).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
}
function taskSeed(c) {
  return {
    edit: c.key, title: c.title || "", text: c.text || "", deliver: c.deliver || "", role: c.role || "",
    caps: c.caps || [], free: !!c.free, amt: c.price ? c.price.amt : "", cur: (c.price && c.price.cur) || curOf(),
    vis: c.vis || "public", who: c.who || [], miles: (c.miles || []).map((m) => m.title),
    deadline: c.deadline || (c.when && c.when.to) || "", agent: (c.agent && c.agent.id) || "", photos: c.photos || [],
  };
}
async function myAgents() { return (await kernel.call("mi.list").catch(() => [])) || []; }
function agentBar(list) {
  if (!list.length) return "";
  return `<div class="ag-chips" style="margin:0 0 10px"><button type="button" class="ag-chip${ui.asAgent ? "" : " on"}" data-as="">${esc(L("Myself", "我自己", "我自己"))}</button>${list.map((a) => `<button type="button" class="ag-chip${ui.asAgent === a.id ? " on" : ""}" data-as="${esc(a.id)}">${ico("spark", 12)}AI · ${esc(a.name || a.id)}</button>`).join("")}</div>`;
}
async function openThread(key, peer) {
  const sh = sheet(`${ico("chat", 18)} ${esc(T.message)}`, `<div class="ag-msgs" id="ag-msgs"></div>`,
    `<input class="ag-in grow" id="ag-say" placeholder="${esc(T.message)}" enterkeyhint="send"><button type="button" class="ag-btn" id="ag-wt">${esc(L("WorldTalk", "WorldTalk", "WorldTalk"))}</button><button type="button" class="ag-btn pri" style="flex:none" id="ag-say-go">${ico("chat", 16)}</button>`);
  const draw = async () => {
    const rows = await call("chats", { key }).catch(() => []);
    const hit = rows.find((r) => r.peer && r.peer.pub === peer.pub) || rows[0];
    const box = sh.querySelector("#ag-msgs");
    if (!box || sh.closed) return;
    const msgs = (hit && hit.msgs) || [];
    box.innerHTML = msgs.map((m) => `<div class="ag-msg${m.me ? " me" : ""}">${esc(m.text)}</div>`).join("") || `<div class="ag-empty">${esc(L("Say hello", "打個招呼", "打个招呼"))}</div>`;
  };
  const send = async () => {
    const inp = sh.querySelector("#ag-say");
    const text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    try { await call("chat", { key, text, to: peer }); draw(); } catch (e) { fail(e); }
  };
  sh.querySelector("#ag-say-go").onclick = send;
  sh.querySelector("#ag-wt").onclick = () => kernel.call("shell.open", [["hub", "poc", "worldtalk"], { cmd: "chat", arg: peer.pub }]).catch(fail);
  sh.querySelector("#ag-say").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } };
  draw();
}
function taskSheet(seed) {
  const s = Object.assign({
    edit: "", ofKey: "", ofTitle: "", title: "", text: "", deliver: "", role: "", caps: [], free: false,
    amt: "", cur: curOf(), vis: "public", who: [], miles: [], deadline: "", agent: "", photos: [], draft: "",
  }, seed || {});
  const sh = sheet(`${ico(s.ofKey ? "layers" : "hand", 18)} ${esc(s.ofKey ? L("Delegate a part", "分派一部分", "分派一部分") : s.edit ? L("Edit task", "修改任務", "修改任务") : L("Get work done", "找人做事", "找人做事"))}`, `<div id="ag-task"></div>`,
    `<button type="button" class="ag-btn" id="ag-draft">${esc(L("Save draft", "存草稿", "存草稿"))}</button><button type="button" class="ag-btn ask" id="ag-go">${esc(s.edit ? T.save : T.post)}</button>`);
  const box = sh.querySelector("#ag-task");
  const read = () => {
    const g = (k) => (box.querySelector(`[data-k="${k}"]`) || {}).value || "";
    s.title = g("title").trim();
    s.text = g("text");
    s.deliver = g("deliver");
    s.amt = g("amt");
    s.cur = g("cur") || s.cur;
    s.deadline = g("deadline");
    s.free = !!(box.querySelector("[data-k=free]") || {}).checked;
    return s;
  };
  const body = () => {
    read();
    const b = {
      side: "ask", kind: "work", title: s.title, text: s.text, deliver: s.deliver, role: s.role || undefined,
      caps: s.caps, vis: s.vis, who: s.vis === "people" ? s.who : [], miles: s.miles.map((t) => ({ title: t })),
      free: s.free, remote: true, agent: s.agent ? { id: s.agent } : undefined,
    };
    if (!s.free && s.amt !== "" && Number(s.amt) >= 0) b.price = { amt: Number(s.amt), cur: s.cur, per: "once", flex: 0.15 };
    if (s.deadline) b.deadline = new Date(s.deadline).getTime();
    if (s.photos.length) b.photos = s.photos;
    return b;
  };
  const paint = async () => {
    const agents = await myAgents();
    const who = s.who.length ? s.who.length + " " + L("people", "人", "人") : L("Choose people", "選人", "选人");
    box.innerHTML = `${s.ofTitle ? `<div class="ag-hint">${esc(L("Part of", "屬於", "属于"))}: <b>${esc(s.ofTitle)}</b></div>` : ""}
      ${s.edit || s.ofKey ? "" : `<div class="ag-chips" style="margin-bottom:8px">${TEMPLATES.map(([id, l]) => `<button type="button" class="ag-chip" data-tpl="${id}">${esc(l)}</button>`).join("")}</div>`}
      <input class="ag-in" style="width:100%;font-weight:700" data-k="title" value="${esc(s.title)}" placeholder="${esc(L("What needs doing?", "要做的是甚麼？", "要做的是什么？"))}">
      <textarea class="ag-in" style="width:100%;margin-top:6px;min-height:64px" data-k="text" placeholder="${esc(L("Describe it in plain words", "用白話說明", "用白话说明"))}">${esc(s.text)}</textarea>
      <textarea class="ag-in" style="width:100%;margin-top:6px;min-height:52px" data-k="deliver" placeholder="${esc(L("Done when… (how you will accept it)", "完成時是怎樣…（你如何驗收）", "完成时是怎样…（你如何验收）"))}">${esc(s.deliver)}</textarea>
      <div class="ag-h">${esc(L("Skills needed", "需要的能力", "需要的能力"))}</div>
      <div class="ag-chips">${HANDS.map(([k, l]) => `<button type="button" class="ag-chip${s.role === k || s.caps.includes(k) ? " on" : ""}" data-cap="${k}">${esc(l)}</button>`).join("")}</div>
      <div class="ag-h">${esc(L("Reward", "報酬", "报酬"))}</div>
      <div class="ag-chips"><label class="ag-chip${s.free ? " on" : ""}"><input type="checkbox" data-k="free"${s.free ? " checked" : ""}> ${esc(L("Free / no reward", "免費", "免费"))}</label>
        <input class="ag-in num" data-k="amt" type="number" min="0" value="${esc(s.amt)}" placeholder="${esc(L("Amount", "金額", "金额"))}"${s.free ? " disabled" : ""}>
        <select class="ag-in" data-k="cur">${["HKD", "USD", "TWD", "CNY", "JPY", "EUR"].map((c) => `<option${s.cur === c ? " selected" : ""}>${c}</option>`).join("")}</select>
        ${s.ofKey ? `<label class="ag-chip">${esc(L("Split", "分成", "分成"))} <input class="ag-in num" data-k="split" type="number" min="0" max="100" value="${esc(s.split == null ? "" : Math.round(s.split * 100))}" placeholder="%"></label>` : ""}</div>
      <div class="ag-h">${esc(L("Deadline", "期限", "期限"))}</div>
      <input class="ag-in" type="datetime-local" data-k="deadline" value="${esc(localDt(s.deadline))}">
      <div class="ag-h">${esc(L("Who can see it", "誰能看到", "谁能看到"))}</div>
      <div class="ag-chips">${[["public", L("Everyone", "所有人", "所有人")], ["circle", L("My circle", "我的圈子", "我的圈子")], ["people", L("Specific people", "指定的人", "指定的人")]].map(([k, l]) => `<button type="button" class="ag-chip${s.vis === k ? " on" : ""}" data-vis="${k}">${esc(l)}</button>`).join("")}
        ${s.vis === "people" ? `<button type="button" class="ag-chip" data-who>${esc(who)}</button>` : ""}</div>
      ${agents.length ? `<div class="ag-h">${esc(L("Post as", "以誰發出", "以谁发出"))}</div><div class="ag-chips"><button type="button" class="ag-chip${s.agent ? "" : " on"}" data-ag="">${esc(L("Myself", "我自己", "我自己"))}</button>${agents.map((a) => `<button type="button" class="ag-chip${s.agent === a.id ? " on" : ""}" data-ag="${esc(a.id)}">${ico("spark", 12)}AI · ${esc(a.name || a.id)}</button>`).join("")}</div>` : ""}
      <div class="ag-h">${esc(L("Milestones", "階段", "阶段"))}</div>
      <div class="ag-chips">${s.miles.map((m, i) => `<span class="ag-chip">${esc(m)}<button type="button" class="rm" data-unmile="${i}">${ico("x", 12)}</button></span>`).join("")}<button type="button" class="ag-chip" data-mile-add>${ico("plus", 12)}${esc(L("Add", "新增", "新增"))}</button></div>
      <div class="ag-h">${esc(L("Attachments", "附件", "附件"))}</div>
      <label class="ag-btn sm">${ico("camera", 14)}${esc(L("Add photo", "加圖片", "加图片"))}<input type="file" accept="image/*" id="ag-file" style="display:none"></label>
      ${s.photos.length ? `<div class="ag-meta">${s.photos.length} ${esc(L("attached", "張已加", "张已加"))}</div>` : ""}`;
    box.querySelector("[data-k=free]").onchange = () => { s.free = box.querySelector("[data-k=free]").checked; paint(); };
    for (const b of box.querySelectorAll("[data-cap]")) b.onclick = () => { read(); const k = b.dataset.cap; s.role = s.role === k ? "" : k; if (!s.caps.includes(k)) s.caps.push(k); else s.caps = s.caps.filter((x) => x !== k); paint(); };
    for (const b of box.querySelectorAll("[data-vis]")) b.onclick = () => { read(); s.vis = b.dataset.vis; paint(); };
    for (const b of box.querySelectorAll("[data-ag]")) b.onclick = () => { read(); s.agent = b.dataset.ag; paint(); };
    for (const b of box.querySelectorAll("[data-tpl]")) b.onclick = () => { const t = TEMPLATES.find((x) => x[0] === b.dataset.tpl); if (!t) return; Object.assign(s, t[2], { caps: (t[2].caps || []).slice() }); paint(); };
    for (const b of box.querySelectorAll("[data-unmile]")) b.onclick = () => { read(); s.miles.splice(+b.dataset.unmile, 1); paint(); };
    const add = box.querySelector("[data-mile-add]");
    if (add) add.onclick = async () => { const t = String((await LT.ui.prompt(L("Milestone", "階段名稱", "阶段名称"), "")) || "").trim(); if (!t) return; read(); s.miles.push(t); paint(); };
    const whoBtn = box.querySelector("[data-who]");
    if (whoBtn) whoBtn.onclick = () => pickPeople((p) => { if (!s.who.includes(p.pub)) s.who.push(p.pub); paint(); });
    const file = box.querySelector("#ag-file");
    if (file) file.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const pic = await thumb(f).catch(() => "");
      if (pic) { read(); s.photos = s.photos.concat([pic]).slice(0, 4); paint(); }
    };
  };
  sh.querySelector("#ag-draft").onclick = async () => {
    try {
      const b = body();
      const saved = await call("drafts", Object.assign({ id: s.draft || undefined }, b, { miles: s.miles, agent: s.agent }));
      s.draft = (saved[0] && saved[0].id) || s.draft;
      toast(L("Draft saved on this device", "草稿已存在這部裝置", "草稿已存在这部设备"));
    } catch (e) { fail(e); }
  };
  sh.querySelector("#ag-go").onclick = async () => {
    const btn = sh.querySelector("#ag-go");
    btn.disabled = true;
    try {
      read();
      const splitEl = box.querySelector("[data-k=split]");
      const b = body();
      if (!b.title) throw new Error(L("Add a title", "請寫標題", "请写标题"));
      let made;
      if (s.ofKey) {
        if (splitEl && splitEl.value !== "") b.split = Math.max(0, Math.min(100, Number(splitEl.value) || 0)) / 100;
        made = await call("delegate", Object.assign({ key: s.ofKey }, b));
      } else if (s.edit) made = await call("edit", Object.assign({ key: s.edit }, b));
      else made = await call("post", b);
      if (s.draft) await call("drafts", { drop: s.draft }).catch(() => {});
      sh.done();
      toast(s.edit ? L("Saved", "已儲存", "已储存") : L("Posted", "已發出", "已发出"));
      ui.tab = "hire";
      openIntent(made.key);
    } catch (e) { btn.disabled = false; fail(e); }
  };
  paint();
}
async function pickPeople(done) {
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const people = ((dir && dir.people) || []).filter((p) => p.pub && p.pub !== kernel.id.pubHex);
  const sh = sheet(esc(L("Specific people", "指定的人", "指定的人")), people.length ? people.slice(0, 80).map((p) => `<button type="button" class="ag-btn" style="width:100%;margin-bottom:6px" data-pp="${esc(p.pub)}">${esc(p.tid || p.pub.slice(0, 8))}</button>`).join("") : `<div class="ag-empty">${esc(L("Add them as a contact first.", "請先加為聯絡人。", "请先加为联系人。"))}</div>`);
  for (const b of sh.querySelectorAll("[data-pp]")) b.onclick = () => { const p = people.find((x) => x.pub === b.dataset.pp); sh.done(); if (p) done(p); };
}
function showChooser() {
  const main = $("#ag-main");
  main.innerHTML = `<div class="ag-page"><div class="ag-choose"><h2>${esc(L("What do you want to do?", "你想做哪一件？", "你想做哪一件？"))}</h2>
    <p>${esc(L("You can do both, at the same time. Switch any time from the menu.", "兩件事可以同時做。隨時可以從選單切換。", "两件事可以同时做。随时可以从菜单切换。"))}</p>
    <button type="button" class="ag-pick" data-role="hire"><b>${esc(L("Get work done", "找人做事", "找人做事"))}</b><span>${esc(L("You have something that needs doing. Write it down. People offer to help. You choose one, follow the work, and pay when it is finished.", "你有一件事要人做。寫下來。別人來申請。你選一位，看進度，做完再給報酬。", "你有一件事要人做。写下来。别人来申请。你选一位，看进度，做完再给报酬。"))}</span></button>
    <button type="button" class="ag-pick" data-role="find"><b>${esc(L("Work", "工作", "工作"))}</b><span>${esc(L("You want to earn. Jobs that fit you show up. Take one, do it, and get paid. You can hand part of it to someone else.", "你想賺一筆。適合你的工作會出現。接下一件，做完就有報酬。也可以把其中一部分交給別人。", "你想赚一笔。适合你的工作会出现。接下一件，做完就有报酬。也可以把其中一部分交给别人。"))}</span></button></div></div>`;
  paintNav();
}
async function paintHire() {
  const [mine, inbox, drafts, agents] = await Promise.all([
    call("mine").catch(() => []), call("inbox", { kind: "work" }).catch(() => []), call("drafts").catch(() => []), myAgents(),
  ]);
  const tasks = mine.filter((c) => c.side === "ask" && !isGoods(c) && !(ui.duty && Object.values(ui.duty.offers || {}).includes(c.key)));
  const live = tasks.filter((c) => !c.expired);
  ui.hireN = inbox.length;
  warm(inbox.map((x) => x.answer.author));
  const offers = inbox.map((x) => `<div class="ag-stop in"><div class="body" data-act="open" data-key="${esc(x.intent.key)}"><small>${esc(x.intent.title)} · ${esc(ago(x.answer.ts))}</small>
      <b>${esc(nameOf(x.answer.author))}${x.answer.agent ? " · AI" : ""}</b>
      <span>${trustDots(x.answer.imp)}${repHtml(x.answer.rep)}${x.answer.imp && x.answer.imp.vouch ? `<span class="ag-tag">${esc(L("circle", "圈子", "圈子"))} ${x.answer.imp.vouch}</span>` : ""}${x.answer.price ? " · " + esc(money(x.answer.price)) : ""}</span></div>
    <div class="acts"><button type="button" class="ag-btn sm ok" data-acc-in data-in="${esc(x.intent.key)}|${esc(x.answer.id)}">${esc(T.accept)}</button>
      <button type="button" class="ag-btn sm" data-pre="${esc(x.intent.key)}" data-pre-pub="${esc(x.answer.author.pub)}" data-pre-tid="${esc(x.answer.author.tid)}">${ico("chat", 14)}</button></div></div>`).join("");
  return `${agentBar(agents)}<div class="ag-hero"><div class="body"><b>${esc(L("Get work done", "找人做事", "找人做事"))}</b><span>${esc(L("Post what you need. Offers land here.", "寫下你的需要。申請會出現在這裡。", "写下你的需要。申请会出现在这里。"))}</span></div></div>
    <button type="button" class="ag-btn ask big" style="width:100%;margin-top:12px" data-act="post">${ico("plus", 18)}${esc(L("Post a task", "發出任務", "发出任务"))}</button>
    <div class="ag-h">${esc(L("Start from a template", "從範本開始", "从范本开始"))}</div>
    <div class="ag-chips">${TEMPLATES.map(([id, l]) => `<button type="button" class="ag-chip" data-tpl="${id}">${esc(l)}</button>`).join("")}</div>
    ${drafts.length ? `<div class="ag-h">${esc(L("Drafts", "草稿", "草稿"))}</div><div class="ag-box">${drafts.map((d) => `<div class="ag-row"><div class="val" style="flex-wrap:nowrap"><b style="flex:1;min-width:0">${esc(d.title || L("Untitled", "未命名", "未命名"))}</b>
      <button type="button" class="ag-btn sm" data-draft="${esc(d.id)}">${esc(L("Open", "打開", "打开"))}</button>
      <button type="button" class="ag-x" data-draft-x="${esc(d.id)}" aria-label="delete">${ico("x", 14)}</button></div></div>`).join("")}</div>` : ""}
    ${inbox.length ? `<div class="ag-h">${esc(L("Offers", "申請", "申请"))} · ${inbox.length}</div>${offers}` : `<div class="ag-empty" style="padding:18px 8px"><b>${esc(L("No offers yet", "還沒有申請", "还没有申请"))}</b>${esc(L("When someone offers to do your task, they show up here with their reputation.", "有人申請做你的任務時，會連同口碑一起出現在這裡。", "有人申请做你的任务时，会连同口碑一起出现在这里。"))}</div>`}
    ${live.length ? `<div class="ag-h">${esc(L("Your tasks", "你的任務", "你的任务"))} · ${live.length}</div><div class="ag-list">${live.map((c) => cardHtml(c)).join("")}</div>` : ""}`;
}
async function paintActivity() {
  const [deals, mine] = await Promise.all([call("deals").catch(() => []), call("mine").catch(() => [])]);
  ui.deals = deals;
  for (const v of deals) ui.dealBy.set(v.key, v);
  const work = deals.filter((v) => !isGoods(v.intent));
  warm(work.map((v) => v.peer));
  const posts = mine.filter((c) => c.side === "ask" && !isGoods(c) && !(ui.duty && Object.values((ui.duty || {}).offers || {}).includes(c.key)));
  return `<div class="ag-h">${esc(L("Both roles, together", "兩個身份一起看", "两个身份一起看"))}</div>
    ${work.length ? work.map(dealHtml).join("") : `<div class="ag-empty"><b>${esc(L("Nothing in motion", "還沒有進行中的事", "还没有进行中的事"))}</b>${esc(L("Tasks you post and jobs you take both land here.", "你發出的任務和你接的工作都會在這裡。", "你发出的任务和你接的工作都会在这里。"))}</div>`}
    ${posts.length ? `<div class="ag-h">${esc(L("Posted", "已發出", "已发出"))}</div><div class="ag-list">${posts.slice(0, 12).map((c) => cardHtml(c)).join("")}</div>` : ""}`;
}

// ---- painting ---------------------------------------------------------------------------------
function paintStatus() {
  const el = $("#ag-status");
  const on = !!(ui.duty && ui.duty.on);
  el.className = "ag-status" + (on ? " on" : "");
  el.innerHTML = `<i></i>${esc(on ? T.online : T.offline)}${on && ui.duty.since ? ` <span data-since="${ui.duty.since}">${esc(clock(Date.now() - ui.duty.since))}</span>` : ""}`;
}
function paintNav() {
  const on = !!(ui.duty && ui.duty.on);
  $("#ag-nav").innerHTML = TABS.map(([k, l, i]) => `<button type="button" class="${ui.tab === k ? "on" : ""}" data-tab="${k}">${ico(i, 22)}<span>${esc(l)}</span>${k === "find" && ui.badge ? `<em>${ui.badge}</em>` : ""}${k === "hire" && ui.hireN ? `<em>${ui.hireN}</em>` : ""}${k === "find" && on ? `<i class="ag-live"></i>` : ""}</button>`).join("");
}
function refreshAll() {
  if (ui.tab === "me" || (document.activeElement && $("#ag-main").contains(document.activeElement) && /input|select|textarea/i.test(document.activeElement.tagName))) return;
  if (sheets.length) { ui.stale = true; for (const s of sheets) if (s.refresh) s.refresh().catch(() => {}); return; } paintMain(); }
async function paintMain() {
  const main = $("#ag-main");
  const seq = ++ui.paintSeq;
  const tab = ui.tab;
  const y = main.scrollTop;
  const sub = tab === "find" ? ui.find : tab;
  const paint = { hire: paintHire, mine: paintActivity, go: paintGo, jobs: paintJobs, route: paintRoute, earn: paintEarn, me: paintMe }[sub];
  const html = await paint().catch((e) => { console.warn("agents", e); return `<div class="ag-empty">${esc((e && e.message) || e)}</div>`; });
  if (seq !== ui.paintSeq || !container.isConnected) return;
  liftMaps();
  const findBar = tab === "find" ? `<nav class="ag-sub">${FIND.map(([k, l, i]) => `<button type="button" class="${ui.find === k ? "on" : ""}" data-tab="${k}">${ico(i, 20)}<span>${esc(l)}</span></button>`).join("")}</nav>` : "";
  main.innerHTML = `<div class="ag-page">${findBar}${html}</div>`;
  if (after[sub]) after[sub](main);
  dropMaps(Object.keys(ui.maps).filter((n) => main.contains(ui.maps[n].el)));
  fillQr(main);
  main.scrollTop = ui.restore != null ? ui.restore : y;
  ui.restore = null;
  paintStatus();
  paintNav();
}
const after = {};

/** Everything a runner needs at a glance: the switch, the job in hand, the offers coming in. */
async function loadRunner() {
  const [duty, today, jobs, run, inbox] = await Promise.all([
    call("duty", {}).catch(() => ui.duty),
    call("today").catch(() => ui.today),
    call("jobs", { at: ui.here || undefined, sort: ui.sort }).catch(() => []),
    call("stops", { at: ui.here || undefined }).catch(() => []),
    call("inbox", { kind: "work" }).catch(() => []),
  ]);
  ui.duty = duty || ui.duty;
  ui.today = today || ui.today;
  ui.jobs = jobs;
  ui.run = run;
  ui.inbox = inbox.filter((x) => !x.answer.cart);
  ui.badge = new Set(run.map((x) => x.key)).size;
  for (const x of run) ui.dealBy.set(x.deal.key, x.deal);
  syncGeo();
  const fresh = jobs.filter((h) => h.offerUntil > Date.now() && !ui.dismissed.has(h.card.key));
  if (ui.offerSeen && ui.duty && ui.duty.on && fresh.some((h) => !ui.offerSeen.has(h.card.key))) buzz();
  ui.offerSeen = new Set(jobs.map((h) => h.card.key));
  warm(jobs.map((h) => h.card.author).concat(run.map((x) => x.deal.peer), ui.inbox.map((x) => x.answer.author)));
}
function stopWord(x) {
  return { pickup: L("Pick up", "取件", "取件"), drop: L("Drop off", "送達", "送达"), work: L("Job", "工作", "工作"), finish: L("Finish", "完成", "完成") }[x.kind] || x.kind;
}
function stopAct(x) {
  if (x.kind === "pickup") return ["underway", L("Picked up", "已取件", "已取件")];
  if (x.kind === "work") return ["underway", L("Start", "開始", "开始")];
  return ["delivered", x.kind === "finish" ? L("Finished", "已完成", "已完成") : L("Delivered", "已送達", "已送达")];
}
function stopWhere(x) {
  const v = x.deal;
  if (x.kind === "drop") return (v.drop && v.drop.label) || (x.at && x.at.label) || placeText({ at: x.at });
  return (x.at && x.at.label) || placeText(v.intent);
}
function activeHtml(x, n) {
  const v = x.deal;
  const [step, label] = stopAct(x);
  return `<div class="ag-active" data-deal="${esc(v.key)}"><div class="k">${esc(stopWord(x))}${n > 1 ? ` · 1/${n}` : ""}${x.km != null ? ` · ${esc(kmText(x.km))}` : ""}${x.min != null ? ` · ~${x.min} min` : ""}</div>
    <div class="w">${esc(stopWhere(x))}</div>
    <div class="s">${esc(v.intent.title)} · ${esc(nameOf(v.peer))}${v.price != null ? " · " + esc(money(v.intent.price || v.answer.price, v.price)) : ""}${x.kind === "drop" && v.note ? " · " + esc(v.note) : ""}</div>
    <div class="acts">${x.at ? `<button type="button" class="ag-btn" data-nav="${esc(v.key)}|${esc(x.kind)}">${ico("nav", 16)}${esc(T.navigate)}</button>` : ""}
      <button type="button" class="ag-btn ok" data-step="${step}" data-key="${esc(v.key)}">${ico("check", 16)}${esc(label)}</button>
      <button type="button" class="ag-x" data-chat="${esc(v.key)}" aria-label="message">${ico("chat", 16)}</button></div></div>`;
}
function offerHtml(h) {
  const j = h.job, c = h.card;
  const left = Math.max(0, Math.ceil((h.offerUntil - Date.now()) / 1000));
  return `<div class="ag-offer" data-job="${esc(c.key)}" data-until="${h.offerUntil}"><i class="cd" style="width:${Math.min(100, left / 45 * 100)}%"></i>
    <div class="top"><b class="fare">${j.fare != null ? esc(cash(Math.round(j.fare))) : "—"}</b><span>${j.perHour != null ? esc(cash(Math.round(j.perHour))) + "/h · " : ""}${j.pickupKm != null ? esc(kmText(j.pickupKm)) + " " + esc(L("away", "外", "外")) + " · " : ""}${j.tripKm ? esc(kmText(j.tripKm)) + " · " : ""}~${j.minutes} min</span></div>
    <div class="t">${esc(c.title || c.text)}</div><div class="pl">${ico(c.route ? "route" : "pin", 13)} ${esc(placeText(c))}</div>
    <div class="ag-meta">${whoHtml(c.author)}${repHtml(c.rep)}${badgeHtml(c.author.pub)}<span class="ag-tag">${esc(roleLabel(h.role))}</span>${h.fits ? `<span class="ag-tag ok">${esc(L("fits your rules", "符合你的規則", "符合你的规则"))}</span>` : ""}${j.onWay ? `<span class="ag-tag run">${esc(L("on your way", "順路", "顺路"))} +${esc(kmText(j.addKm))}</span>` : ""}</div>
    <div class="acts"><button type="button" class="ag-btn" data-skip="${esc(c.key)}">${esc(T.skip)}</button>
      <button type="button" class="ag-btn ok big" data-take="${esc(c.key)}">${esc(T.accept)} · <span data-left>${left}</span>s</button></div></div>`;
}
function rulesLine(d) {
  const a = (d && d.auto) || {};
  return a.on ? `≥ ${cash(a.minFare || 0)} · ${L("pickup", "取件", "取件")} ≤ ${kmText(a.maxPickupKm || 3)} · ${L("up to", "最多", "最多")} ${d.cap || 1}` : L("You choose each job", "每單由你決定", "每单由你决定");
}
function heatHtml(h) {
  if (!h || !h.total) return `<div class="ag-hint">${ico("target")}<span>${esc(L("Quiet around you right now. Asks land here the moment they are posted nearby.", "附近暫時安靜，有人發出需求會即時出現。", "附近暂时安静，有人发出需求会实时出现。"))}</span></div>`;
  const spot = h.spots[0];
  return `<div class="ag-hint">${ico("target")}<span><b>${h.total}</b> ${esc(L(h.total === 1 ? "ask around you" : "asks around you", "個附近需求", "个附近需求"))}${spot ? ` · ${esc(L("most near", "最多在", "最多在"))} <b>${esc(spot.label || kmText(spot.km))}</b> (${spot.n})` : ""}
    · ${h.roles.slice(0, 3).map((r) => esc(roleLabel(r.role)) + " " + r.n).join(" · ")}</span><button type="button" class="ag-btn sm" data-tab="jobs">${esc(L("See", "查看", "查看"))}</button></div>`;
}
async function paintGo() {
  await loadRunner();
  const d = ui.duty || {}, t = ui.today || { earned: 0, done: 0, onlineToday: 0 };
  ui.heat = await call("heat", { at: ui.here || (d.area && !d.area.follow ? d.area : undefined) || lookAt() || undefined, km: Math.max(3, (d.area && d.area.r) || 5) * 2 }).catch(() => null);
  const on = !!d.on;
  const roles = (d.roles || []).map(roleLabel).join(" · ");
  const area = d.area && !d.area.follow ? (d.area.label || L("my area", "我的範圍", "我的范围")) + " · " + kmText(d.area.r || 5) : L("follows me", "跟隨我", "跟随我") + " · " + kmText((d.area && d.area.r) || 5);
  const hero = `<div class="ag-hero${on ? " on" : ""}"><button type="button" class="ag-switch${on ? " on" : ""}" data-online="${on ? "off" : "on"}" aria-label="${esc(on ? T.offline : T.goOnline)}"><i></i></button>
    <div class="body"><b>${esc(on ? T.online : T.offline)}${on && d.since ? ` · <span data-since="${d.since}">${esc(clock(Date.now() - d.since))}</span>` : ""}</b><span>${esc(roles)} · ${esc(area)}</span></div>
    <div class="earn"><b>${esc(cash(t.earned))}</b><span>${t.done} ${esc(L("done today", "今日完成", "今日完成"))}</span></div></div>`;
  if (!on) {
    return hero + `<button type="button" class="ag-btn offer big ag-golive" style="width:100%" data-online="on">${ico("bolt", 20)}${esc(T.goOnline)}</button>
      <div class="ag-sum"><span>${esc(rulesLine(d))}</span><button type="button" data-tab="me">${esc(L("Edit shift", "編輯", "编辑"))}</button></div>
      ${heatHtml(ui.heat)}
      ${ui.run.length ? `<div class="ag-h">${esc(L("Still in hand", "手上工作", "手上工作"))}</div>${activeHtml(ui.run[0], ui.run.length)}` : ""}`;
  }
  const offers = ui.jobs.filter((h) => h.offerUntil > Date.now() && !ui.dismissed.has(h.card.key)).slice(0, 3);
  const waiting = ui.jobs.filter((h) => h.sent);
  const parts = [hero];
  parts.push(`<div class="ag-rule" data-tab="me"><span>${ico("spark")}</span><div class="body"><b>${esc(L("Auto-accept", "自動接單", "自动接单"))} · ${esc(d.auto && d.auto.on ? L("on", "開", "开") : L("off", "關", "关"))}</b><small>${esc(rulesLine(d))}</small></div>
    <button type="button" class="ag-switch sm${d.auto && d.auto.on ? " on" : ""}" data-auto aria-label="auto-accept"><i></i></button></div>`);
  if (ui.run.length) parts.push(`<div class="ag-h">${esc(L("Now", "現在", "现在"))}<span class="ag-sp"></span><button type="button" class="ag-btn sm" data-tab="route">${esc(L("Route", "路線", "路线"))} · ${ui.run.length}</button></div>${activeHtml(ui.run[0], ui.run.length)}`);
  if (offers.length) parts.push(`<div class="ag-h">${esc(L("Offered to you", "給你的工作", "给你的工作"))}</div>` + offers.map(offerHtml).join(""));
  if (ui.inbox.length) parts.push(`<div class="ag-h">${esc(L("Booked you", "指定找你", "指定找你"))} · ${ui.inbox.length}</div>` + ui.inbox.map((x) => `<div class="ag-stop in" data-in="${esc(x.intent.key)}|${esc(x.answer.id)}">
      <span class="n">${av(x.answer.author, 26)}</span>
      <div class="body"><small><b data-nm="${esc(x.answer.author.pub)}">${esc(nameOf(x.answer.author))}</b> · ${esc(ago(x.answer.ts))}</small>
        <b>${esc(x.answer.text || x.answer.title || x.intent.title)}</b><span>${x.answer.price ? esc(money(x.answer.price)) : esc(T.open)}${x.meter && x.meter.status === "near" ? " · " + esc(L("near your price", "接近你的價", "接近你的价")) : ""}</span></div>
      <div class="acts"><button type="button" class="ag-btn sm ok" data-acc-in>${esc(T.accept)}</button><button type="button" class="ag-x" data-dec-in aria-label="decline">${ico("x", 16)}</button></div></div>`).join(""));
  if (waiting.length) parts.push(`<div class="ag-h">${esc(L("Waiting for the asker", "等候對方確認", "等候对方确认"))} · ${waiting.length}</div>` + waiting.map((h) => jobHtml(h)).join(""));
  if (!ui.run.length && !offers.length && !waiting.length) parts.push(`<div class="ag-h">${esc(L("Around you", "你附近", "你附近"))}</div>${heatHtml(ui.heat)}
    ${ui.jobs.length ? `<button type="button" class="ag-btn" style="width:100%;margin-top:10px" data-tab="jobs">${ico("list", 16)}${esc(L("Open jobs", "可接工作", "可接工作"))} · ${ui.jobs.length}</button>` : ""}`);
  else parts.push(heatHtml(ui.heat));
  return parts.join("");
}

function jobHtml(h) {
  const j = h.job, c = h.card;
  return `<div class="ag-job${h.sent ? " sent" : ""}" data-job="${esc(c.key)}">
    <div class="body" data-act="open" data-key="${esc(c.key)}"><b>${esc(c.title || c.text)}</b>
      <span class="m">${j.pickupKm != null ? `<i>${ico("target", 12)}${esc(kmText(j.pickupKm))}</i>` : ""}${j.tripKm ? `<i>${ico("route", 12)}${esc(kmText(j.tripKm))}</i>` : ""}<i>${ico("clock", 12)}~${j.minutes} min</i>
        <span class="ag-tag">${esc(roleLabel(h.role))}</span>${h.fits ? `<span class="ag-tag ok">${ico("check", 10)}${esc(L("rules", "規則", "规则"))}</span>` : ""}${j.onWay ? `<span class="ag-tag run">${esc(L("on your way", "順路", "顺路"))}</span>` : ""}${h.sent ? `<span class="ag-tag near">${esc(L("sent", "已送出", "已送出"))} ${esc(ago(h.sent.ts))}</span>` : ""}</span>
      <span class="pl">${esc(placeText(c))}</span>
      <span>${whoHtml(c.author, 16)}${repHtml(c.rep)}${badgeHtml(c.author.pub)}</span></div>
    <div class="side"><b>${j.fare != null ? esc(cash(Math.round(j.fare))) : "—"}</b><small>${j.perHour != null ? esc(cash(Math.round(j.perHour))) + "/h" : ""}</small>
      ${h.sent ? `<button type="button" class="ag-btn sm" data-untake="${esc(c.key)}">${esc(L("Withdraw", "撤回", "撤回"))}</button>` : `<button type="button" class="ag-btn offer" data-take="${esc(c.key)}">${esc(L("Take", "接單", "接单"))}</button>`}</div>
    ${h.sent ? "" : `<button type="button" class="ag-x ag-skip" data-skip="${esc(c.key)}" aria-label="${esc(T.skip)}">${ico("x", 13)}</button>`}</div>`;
}
async function paintJobs() {
  const seg = `<span class="ag-seg">${[["fits", L("For me", "適合我", "适合我")], ["square", L("Square", "廣場", "广场")], ["mine", L("My posts", "我發出的", "我发出的")]]
    .map(([k, l]) => `<button type="button" class="${ui.seg === k ? "on" : ""}" data-seg="${k}">${esc(l)}</button>`).join("")}</span>`;
  if (ui.seg === "square") return paintSquare(seg);
  if (ui.seg === "mine") return paintMine(seg);
  await loadRunner();
  const d = ui.duty || {};
  const list = ui.jobs;
  const bar = `<div class="ag-bar" style="margin:-10px -12px 6px">${seg}<span class="ag-br"></span><span class="ag-sp"></span>
    ${[["best", L("Best", "最好", "最好")], ["near", L("Near", "最近", "最近")], ["pay", L("Pay", "最高價", "最高价")]].map(([k, l]) => `<button type="button" class="ag-pill${ui.sort === k ? " on" : ""}" data-jsort="${k}">${esc(l)}</button>`).join("")}
    <span class="ag-seg">${[["list", "list"], ["map", "pin"]].map(([k, i]) => `<button type="button" class="${ui.view === k ? "on" : ""}" data-jview="${k}" aria-label="${k}">${ico(i, 15)}</button>`).join("")}</span></div>`;
  const offline = d.on ? "" : `<div class="ag-hint">${ico("bolt")}<span>${esc(L("You are offline — jobs are not offered to you, but you can still take these.", "你已離線 — 不會收到派單，但仍可接這些工作。", "你已离线 — 不会收到派单，但仍可接这些工作。"))}</span><button type="button" class="ag-btn sm offer" data-online="on">${esc(T.goOnline)}</button></div>`;
  const stack = list.find((h) => h.stack);
  const stackHtml = stack ? `<div class="ag-stack">${ico("layers", 20)}<div class="body"><b>${esc(L("Stack 2 jobs", "合併 2 單", "合并 2 单"))} · ${esc(cash(Math.round(stack.stack.fare)))}</b>
    <small>${esc(stack.card.title)} + ${esc(stack.stack.title)} · ${esc(kmText(stack.stack.km))} · ${esc(L("saves", "省", "省"))} ${esc(kmText(stack.stack.saveKm))}</small></div>
    <button type="button" class="ag-btn sm ok" data-stack="${esc(stack.card.key)}|${esc(stack.stack.key)}">${esc(L("Take both", "兩單都接", "两单都接"))}</button></div>` : "";
  if (ui.view === "map") return bar + offline + `<div class="ag-map tall" data-map="jobs"></div>` + stackHtml;
  return bar + offline + stackHtml + (list.length ? list.map(jobHtml).join("")
    : `<div class="ag-empty"><b>${esc(L("No jobs that fit right now", "暫時沒有合適的工作", "暂时没有合适的工作"))}</b>${esc(L("They arrive by themselves. More roles or a wider area bring more.", "工作會自動出現。多選角色或擴大範圍會有更多。", "工作会自动出现。多选角色或扩大范围会有更多。"))}
      <div style="margin-top:12px"><button type="button" class="ag-btn sm" data-tab="me">${esc(L("Roles & area", "角色與範圍", "角色与范围"))}</button></div></div>`);
}
after.jobs = (main) => {
  const m = mapSlot(main, "jobs", { center: ui.here || lookAt() || DEFAULT_AT, zoom: 13, me: ui.here || null });
  if (m) setPins(m, ui.jobs.map((h) => {
    const g = h.job.pickup;
    return g ? { lat: g.lat, lng: g.lng, to: h.job.drop, color: h.sent ? "#e6a23c" : "#e8833a", label: h.job.fare != null ? cash(Math.round(h.job.fare)) : "", onClick: () => openIntent(h.card.key) } : null;
  }).filter(Boolean));
  for (const el of main.querySelectorAll(".ag-job[data-job]")) if (!el.classList.contains("sent")) swipeAway(el, () => skipJob(el.dataset.job, el));
};
after.go = (main) => { for (const el of main.querySelectorAll(".ag-job[data-job]")) if (!el.classList.contains("sent")) swipeAway(el, () => skipJob(el.dataset.job, el)); };
/** Swipe a job left to let it go (touch, pen or mouse drag). */
function swipeAway(el, done) {
  let x0 = null, dx = 0;
  el.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; x0 = e.clientX; dx = 0; });
  el.addEventListener("pointermove", (e) => { if (x0 == null) return; dx = Math.min(0, e.clientX - x0); if (dx < -6) { el.style.transform = `translateX(${dx}px)`; el.style.opacity = String(1 + dx / 300); } });
  const end = () => { if (x0 == null) return; x0 = null; if (dx < -90) done(); else { el.style.transform = ""; el.style.opacity = ""; } dx = 0; };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("pointerleave", end);
  el.addEventListener("click", (e) => { if (el.style.transform) e.stopPropagation(); }, true);
}
// Remote work has no place and stays in view wherever I look.
function feedQuery() { return Object.assign({ kind: "work", side: ui.side || undefined, sort: "smart", scope: ui.scope, limit: 80 }, LT.Place.query(ui.place, ui.here), { remote: undefined }); }
async function paintSquare(seg) {
  const r = await call("feed", feedQuery()).catch(() => ({ items: [] }));
  const items = r.items.filter((c) => !isGoods(c));
  warm(items.map((c) => c.author));
  return `<div class="ag-bar" style="margin:-10px -12px 6px">${seg}
      ${[["", T.all], ["ask", T.asks], ["offer", T.offers]].map(([k, l]) => `<button type="button" class="ag-pill ${k}${ui.side === k ? " on" : ""}" data-fside="${k}">${esc(l)}</button>`).join("")}
      <button type="button" class="ag-pill${ui.place.name || ui.place.km ? " on" : ""}" data-act="loc">${ico(ui.place.name || ui.place.km ? "pin" : "globe", 13)}${esc(LT.Place.text(ui.place))} ▾</button>
      <button type="button" class="ag-pill${ui.scope === "circle" ? " on" : ""}" data-fscope>${ico("people", 13)}${esc(L("Circle", "圈子", "圈子"))}</button></div>
    ${items.length ? `<div class="ag-list grid">${items.map((c) => cardHtml(c)).join("")}</div>`
      : `<div class="ag-empty"><b>${esc(L("Quiet here", "這裡很安靜", "这里很安静"))}</b>${esc(L("Post what you need — runners around you see it as it lands.", "發出你的需要 — 附近的接單者即時看到。", "发出你的需要 — 附近的接单者实时看到。"))}
        <div style="margin-top:12px"><button type="button" class="ag-btn sm ask" data-act="post">${ico("plus", 14)}${esc(T.post)}</button></div></div>`}`;
}
async function paintMine(seg) {
  const [mine, deals] = await Promise.all([call("mine").catch(() => []), call("deals").catch(() => [])]);
  ui.mine = mine.filter((c) => !isGoods(c));
  ui.deals = deals;
  for (const v of deals) ui.dealBy.set(v.key, v);
  const asClient = deals.filter((v) => v.role === "client" && !isGoods(v.intent) && v.step !== "done" && v.step !== "cancelled");
  const live = ui.mine.filter((c) => !c.expired && !(ui.duty && Object.values(ui.duty.offers || {}).includes(c.key))), past = ui.mine.filter((c) => c.expired);
  warm(asClient.map((v) => v.peer).concat(ui.mine.map((c) => c.author)));
  return `<div class="ag-bar" style="margin:-10px -12px 6px">${seg}<span class="ag-sp"></span><button type="button" class="ag-pill ask on" data-act="post">${ico("plus", 13)}${esc(T.post)}</button></div>
    ${asClient.length ? `<div class="ag-h">${esc(L("Your runners", "你的接單者", "你的接单者"))} · ${asClient.length}</div>${asClient.map(dealHtml).join("")}` : ""}
    ${live.length ? `<div class="ag-h">${esc(L("Out now", "進行中", "进行中"))} · ${live.length}</div><div class="ag-list grid">${live.map((c) => cardHtml(c)).join("")}</div>`
      : `<div class="ag-empty"><b>${esc(L("Nothing out yet", "暫時未有發出", "暂时未有发出"))}</b>${esc(L("Need something carried, fixed, taught or done? Post it; runners nearby answer.", "需要送遞、維修、教學或代勞？發出後附近的接單者會回應。", "需要送递、维修、教学或代劳？发出后附近的接单者会回应。"))}</div>`}
    ${past.length ? `<div class="ag-h">${esc(L("Closed", "已截止", "已截止"))}</div><div class="ag-list grid" style="opacity:.6">${past.map((c) => cardHtml(c)).join("")}</div>` : ""}`;
}

async function paintRoute() {
  const [run, deals] = await Promise.all([call("stops", { at: ui.here || undefined }).catch(() => []), call("deals").catch(() => [])]);
  ui.run = run;
  ui.deals = deals;
  ui.badge = new Set(run.map((x) => x.key)).size;
  for (const v of deals) ui.dealBy.set(v.key, v);
  const mine = deals.filter((v) => v.role === "provider" && !isGoods(v.intent));
  const handed = mine.filter((v) => v.step === "delivered" || (v.step === "done" && !v.rated.me && Date.now() - (v.ts || 0) < 86400000));
  warm(mine.map((v) => v.peer));
  if (!run.length && !handed.length) return `<div class="ag-empty"><b>${esc(L("No stops yet", "未有站點", "未有站点"))}</b>${esc(L("Jobs you take line up here in the best order from where you are.", "你接的工作會按你所在位置排成最佳次序。", "你接的工作会按你所在位置排成最佳次序。"))}
    <div style="margin-top:12px"><button type="button" class="ag-btn sm offer" data-tab="jobs">${ico("list", 14)}${esc(L("Jobs", "工作", "工作"))}</button></div></div>`;
  const total = run.reduce((n, x) => n + (x.km || 0), 0);
  return `${run.length ? `<div class="ag-map" data-map="route"></div>
    <div class="ag-h">${esc(L("Stops", "站點", "站点"))} · ${run.length}<span class="ag-sp"></span><span class="ag-saved">${esc(kmText(total))}</span></div>
    ${run.map((x, i) => {
      const v = x.deal;
      const [step, label] = stopAct(x);
      return `<div class="ag-stop${i === 0 ? " now" : ""}" data-deal="${esc(v.key)}"><span class="n">${i + 1}</span>
        <div class="body" data-act="deal" data-key="${esc(v.key)}"><small>${esc(stopWord(x))}${x.km != null ? " · " + esc(kmText(x.km)) : ""}${x.min != null ? " · ~" + x.min + " min" : ""}</small><b>${esc(stopWhere(x))}</b>
          <span class="pl">${esc(v.intent.title)} · ${esc(nameOf(v.peer))}${x.kind === "drop" && v.note ? " · " + esc(v.note) : ""}</span></div>
        <div class="acts">${x.at ? `<button type="button" class="ag-x" data-nav="${esc(v.key)}|${esc(x.kind)}" aria-label="${esc(T.navigate)}">${ico("nav", 16)}</button>` : ""}
          ${i === 0 ? `<button type="button" class="ag-btn sm ok" data-step="${step}" data-key="${esc(v.key)}">${esc(label)}</button>` : ""}
          <button type="button" class="ag-x" data-chat="${esc(v.key)}" aria-label="${esc(T.message)}">${ico("chat", 16)}</button></div></div>`;
    }).join("")}` : ""}
    ${handed.length ? `<div class="ag-h">${esc(L("Handed off", "已交收", "已交收"))} · ${handed.length}</div>${handed.map(dealHtml).join("")}` : ""}`;
}
after.route = (main) => {
  const m = mapSlot(main, "route", { center: ui.here || (ui.run[0] && ui.run[0].at) || DEFAULT_AT, zoom: 13, me: ui.here || null });
  if (!m) return;
  setPins(m, ui.run.map((x, i) => (x.at ? { lat: x.at.lat, lng: x.at.lng, color: i === 0 ? "#0b7f70" : "#2b2f36", label: String(i + 1) } : null)).filter(Boolean));
  if (m.view && !m.fitted) { m.fitted = true; m.view.fit(ui.run.map((x) => x.at).concat(ui.here ? [ui.here] : [])); }
};

async function paintEarn() {
  const [t, deals] = await Promise.all([call("today").catch(() => null), call("deals").catch(() => [])]);
  ui.today = t || ui.today || { earned: 0, done: 0, week: 0, weekDone: 0, onlineToday: 0, roles: [], days: [], rep: { n: 0 } };
  const e = ui.today;
  const hours = (e.onlineToday || 0) / 3.6e6;
  const max = Math.max(1, ...(e.days || []).map((x) => x.earned));
  const day = (ts) => new Date(ts).toLocaleDateString(undefined, { weekday: "narrow" });
  const done = deals.filter((v) => v.role === "provider" && (v.step === "done" || v.step === "delivered") && !isGoods(v.intent)).slice(0, 20);
  warm(done.map((v) => v.peer));
  return `<div class="ag-kpis"><div class="ag-kpi big"><b>${esc(cash(e.earned))}</b><span>${esc(L("today", "今日", "今日"))} · ${esc(jobsN(e.done))}</span></div>
      <div class="ag-kpi"><b>${esc(clock(e.onlineToday || 0))}</b><span>${esc(L("online today", "今日在線", "今日在线"))}</span></div>
      <div class="ag-kpi"><b>${hours >= 0.05 ? esc(cash(Math.round(e.earned / hours))) : "—"}</b><span>${esc(L("per hour online", "每在線小時", "每在线小时"))}</span></div>
      <div class="ag-kpi"><b>${e.rep && e.rep.n ? "★ " + e.rep.avg : "—"}</b><span>${e.rep && e.rep.n ? e.rep.n + " " + esc(L("ratings", "評分", "评分")) : esc(L("no ratings yet", "未有評分", "未有评分"))}</span></div></div>
    <div class="ag-h">${esc(L("Last 7 days", "最近 7 日", "最近 7 日"))}<span class="ag-sp"></span><span class="ag-saved">${esc(cash(e.week || 0))} · ${esc(jobsN(e.weekDone || 0))}</span></div>
    <div class="ag-chart">${(e.days || []).map((x, i, all) => `<div class="${i === all.length - 1 ? "on" : ""}"><span>${x.earned ? esc(String(Math.round(x.earned))) : ""}</span><i style="height:${Math.round(x.earned / max * 80)}px"></i>${esc(day(x.day))}</div>`).join("")}</div>
    ${(e.roles || []).length ? `<div class="ag-h">${esc(L("By role", "按角色", "按角色"))}</div><div class="ag-box">${e.roles.map((r) => `<div class="ag-row"><span class="lab">${ico(ROLE_ICON[r.role] || "spark")}</span><div class="val"><b style="flex:1;min-width:0">${esc(roleLabel(r.role))}</b><span style="color:var(--lt-muted)">${r.done}</span><b>${esc(cash(r.earned))}</b></div></div>`).join("")}</div>` : ""}
    <div class="ag-h">${esc(L("Recent jobs", "最近工作", "最近工作"))}</div>
    ${done.length ? `<div class="ag-box">${done.map((v) => `<div class="ag-row" data-act="deal" data-key="${esc(v.key)}" style="cursor:pointer"><span class="lab">${av(v.peer, 24)}</span><div class="val" style="flex-wrap:nowrap">
      <div style="flex:1;min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.intent.title)}</b><small style="color:var(--lt-muted)">${esc(nameOf(v.peer))} · ${esc(ago(v.ts))}${v.rated.them ? " · ★" + v.rated.them : ""}</small></div>
      <b>${v.price != null ? esc(money(v.intent.price || v.answer.price, v.price)) : "—"}</b></div></div>`).join("")}</div>` : `<div class="ag-empty" style="padding:20px">${esc(L("Finished jobs show here.", "完成的工作會在這裡。", "完成的工作会在这里。"))}</div>`}`;
}

// ---- me: what I do, where, for how much, under whose name -------------------------------------------
async function loadRoles() {
  ui.roleTop = await kernel.call("trend.top", { ns: "role", seed: HANDS, n: 18 }).catch(() => HANDS.map(([token, label]) => ({ token, label, seed: true })));
  return ui.roleTop;
}
async function paintMe() {
  const [duty, top, held, t] = await Promise.all([
    call("duty", {}).catch(() => ui.duty), loadRoles(), kernel.call("key.held").catch(() => []), call("today").catch(() => ui.today),
  ]);
  ui.duty = duty || ui.duty || { roles: ["carry"], rate: {}, rates: {}, auto: {}, cap: 1 };
  ui.today = t || ui.today;
  ui.held = (held || []).filter((g) => g.ok && g.anchored && g.iss !== kernel.id.pubHex);
  const d = ui.duty;
  const me = { pub: kernel.id.pubHex, tid: kernel.id.traceid };
  await socialOf(me.tid, me.pub).catch(() => {});
  const rep = (ui.today && ui.today.rep) || { n: 0 };
  const picked = d.roles || [];
  const rest = top.filter((r) => !picked.includes(r.token));
  const rate = Object.assign({ amt: 6, per: "km", base: 15, min: 25, flex: 0.2, cur: "HKD" }, d.rate || {}, ui.rateRole ? (d.rates || {})[ui.rateRole] || {} : {});
  const own = ui.rateRole && (d.rates || {})[ui.rateRole];
  const follow = !d.area || d.area.follow;
  const r = (d.area && d.area.r) || 5;
  const wk = (ui.today && ui.today.weekDone) || 0;
  const n = (k) => Math.max(rate.min || 0, (rate.base || 0) + (Number(rate.amt) || 0) * (rate.per === "km" ? k : rate.per === "hour" ? k / 12 : 1));
  return `<div class="ag-box ag-me">${av(me, 48)}<div class="body"><b>${esc(nameOf(me))}</b>
      <div class="ag-meta" style="margin-top:4px">${rep.n ? `<span>${ico("star", 12)}${rep.avg} (${rep.n})</span>` : `<span>${esc(L("No ratings yet", "未有評分", "未有评分"))}</span>`}<span>${esc(jobsN(wk) + " · " + L("this week", "本週", "本周"))}</span></div>
      <div class="ag-meta" style="margin-top:4px">${ui.held.length ? ui.held.slice(0, 4).map((g) => `<span class="ag-badge">${ico("shield", 11)}${esc(L("Member of ", "成員 · ", "成员 · ") + (g.issTid || g.iss.slice(0, 8)))}${g.role && g.role !== "member" ? " · " + esc(g.role) : ""}</span>`).join("")
        : `<span>${esc(L("No guild or fleet key yet — anyone can run solo.", "未有公會或車隊鑰匙 — 獨立接單也可以。", "未有公会或车队钥匙 — 独立接单也可以。"))}</span>`}</div></div></div>
    <div class="ag-h">${esc(L("I do", "我做", "我做"))}<span class="ag-sp"></span><span class="ag-saved" id="ag-saved"></span></div>
    <div class="ag-box"><div class="ag-chips">${picked.map((k) => `<span class="ag-chip on">${ico(ROLE_ICON[k] || "spark", 14)}${esc(roleLabel(k))}<button type="button" class="rm" data-unrole="${esc(k)}" aria-label="remove">${ico("x", 12)}</button></span>`).join("")}</div>
      <div style="font-size:12px;color:var(--lt-muted);margin:10px 0 6px">${esc(L("Suggested for you — what you do and what is asked around you rise here", "為你推薦 — 你常做的和附近常被需要的會排前", "为你推荐 — 你常做的和附近常被需要的会排前"))}</div>
      <div class="ag-chips">${rest.map((x) => `<button type="button" class="ag-chip" data-role="${esc(x.token)}">${ico(ROLE_ICON[x.token] || "spark", 14)}${esc(roleLabel(x.token) || x.label)}${!x.seed && x.seen > x.mine ? `<small>${ico("up", 10)}</small>` : ""}${x.mine > 0 && !HANDS.some(([k]) => k === x.token) ? `<span class="rm" data-forget="${esc(x.token)}" role="button" aria-label="forget">${ico("x", 12)}</span>` : ""}</button>`).join("")}
        <button type="button" class="ag-chip" data-role="">${ico("plus", 14)}${esc(L("Any word", "任何字詞", "任何字词"))}</button></div></div>
    <div class="ag-h">${esc(L("Where", "範圍", "范围"))}</div>
    <div class="ag-box"><div class="ag-chips"><span class="ag-seg"><button type="button" class="${follow ? "on" : ""}" data-area="follow">${ico("target", 14)}${esc(L("Follow me", "跟隨我", "跟随我"))}</button><button type="button" class="${follow ? "" : "on"}" data-area="fixed">${ico("pin", 14)}${esc(!follow && d.area.label ? d.area.label : L("Fixed area", "固定範圍", "固定范围"))} ▾</button></span>
      ${[1, 3, 5, 10, 25].map((k) => `<button type="button" class="ag-chip${Math.abs(r - k) < 0.05 ? " on" : ""}" data-r="${k}">${k} km</button>`).join("")}</div>
      ${follow ? `<div style="font-size:12px;color:var(--lt-muted);margin-top:8px">${esc(L("Your working area moves with you; your exact position never leaves this device.", "工作範圍跟著你移動；你的精確位置不會離開這部裝置。", "工作范围跟着你移动；你的精确位置不会离开这部设备。"))}</div>` : `<div class="ag-map" data-map="me-area" style="margin:10px 0 0"></div>`}</div>
    <div class="ag-h">${esc(L("Rate card", "收費", "收费"))}</div>
    <div class="ag-box"><div class="ag-chips" style="margin-bottom:10px"><button type="button" class="ag-chip${ui.rateRole ? "" : " on"}" data-rrole="">${esc(L("Default", "預設", "预设"))}</button>
      ${picked.map((k) => `<button type="button" class="ag-chip${ui.rateRole === k ? " on" : ""}" data-rrole="${esc(k)}">${esc(roleLabel(k))}${(d.rates || {})[k] ? " •" : ""}</button>`).join("")}</div>
      <div class="ag-rate"><label>${esc(L("Base", "起步", "起步"))}<input class="ag-in" type="number" min="0" inputmode="decimal" data-rf="base" value="${esc(rate.base || 0)}"></label>
        <label>${esc(L("Per", "計法", "计法"))}<select class="ag-in" data-rf="per">${PER.map(([k, l]) => `<option value="${k}"${rate.per === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
        <label>${esc(L("Rate", "單價", "单价"))}<input class="ag-in" type="number" min="0" step="0.5" inputmode="decimal" data-rf="amt" value="${esc(rate.amt)}"></label>
        <label>${esc(L("Minimum", "最低", "最低"))}<input class="ag-in" type="number" min="0" inputmode="decimal" data-rf="min" value="${esc(rate.min || 0)}"></label>
        <label>${esc(T.give)} ±%<input class="ag-in" type="number" min="0" max="50" data-rf="flex" value="${Math.round((rate.flex || 0) * 100)}"></label></div>
      <div class="ag-meta"><span class="ag-tag" id="ag-rex">${esc(`3 km → ${cash(n(3))} · 8 km → ${cash(n(8))}`)}</span>${own ? `<button type="button" class="ag-btn sm" data-rdefault>${esc(L("Use default", "用預設", "用预设"))}</button>` : ""}</div></div>
    <div class="ag-h">${esc(L("Auto-accept", "自動接單", "自动接单"))}</div>
    <div class="ag-box"><label class="ag-row" style="cursor:pointer;padding-top:0"><div class="val" style="flex-direction:column;align-items:flex-start;gap:2px"><b>${esc(L("Take fitting jobs the moment they land", "合適的工作一出現就接", "合适的工作一出现就接"))}</b>
        <small style="color:var(--lt-muted)">${esc(L("Your rules answer for you, at the meter's price", "你的規則代你以計價器價格回應", "你的规则代你以计价器价格回应"))}</small></div><input type="checkbox" data-auto-on${d.auto && d.auto.on ? " checked" : ""}></label>
      <div class="ag-rate"><label>${esc(L("Min fare", "最低車資", "最低车资"))}<input class="ag-in" type="number" min="0" inputmode="decimal" data-autof="minFare" value="${esc((d.auto && d.auto.minFare) || 0)}"></label>
        <label>${esc(L("Pickup ≤ km", "取件 ≤ km", "取件 ≤ km"))}<input class="ag-in" type="number" min="0.2" step="0.5" inputmode="decimal" data-autof="maxPickupKm" value="${esc((d.auto && d.auto.maxPickupKm) || 3)}"></label></div>
      <div class="ag-row" style="padding-bottom:0"><div class="val"><b style="flex:1">${esc(L("Jobs at once", "同時接", "同时接"))}</b>
        <span class="ag-qty"><button type="button" class="ag-round ghost" data-cap="-1" aria-label="less">−</button><b id="ag-cap">${d.cap || 1}</b><button type="button" class="ag-round" data-cap="1" aria-label="more">+</button></span></div></div></div>
    <div class="ag-h">${esc(L("Headline", "簡介", "简介"))}</div>
    <div class="ag-box"><input class="ag-in" style="width:100%" data-title value="${esc(d.title || "")}" placeholder="${esc(L("e.g. Bike courier, fast in Wan Chai", "例如：灣仔單車速遞", "例如：湾仔单车速递"))}"></div>
    <div class="ag-h">${esc(L("This device", "本機", "本机"))}</div>
    <div class="ag-box"><button type="button" class="ag-btn" style="width:100%" data-act="hold">${ico("globe", 15)}${esc(L("What this device holds", "本機持有", "本机持有"))}</button></div>`;
}
after.me = (main) => {
  const d = ui.duty || {};
  const area = d.area && !d.area.follow ? d.area : null;
  if (area) mapSlot(main, "me-area", {
    center: area, pick: true, pinColor: "#1a73e8", me: ui.here || null,
    radius: { km: area.r || 5, onChange: (r) => saveSoon({ area: Object.assign({}, (ui.duty || {}).area, { r }) }) },
    onMove: (c) => { const a = (ui.duty || {}).area; if (!a || a.follow || LT.MapKit.km(a, c) > 0.03) saveSoon({ area: Object.assign({}, a, c, { label: "" }) }); },
    onLocate: (g) => { ui.here = g; saveSoon({ area: Object.assign({}, (ui.duty || {}).area, g, { label: T.here }) }); },
  });
  const rex = main.querySelector("#ag-rex");
  const readRate = () => {
    const out = {};
    for (const el of main.querySelectorAll("[data-rf]")) {
      const f = el.dataset.rf;
      out[f] = f === "per" ? el.value : f === "flex" ? Math.max(0, Math.min(50, Number(el.value) || 0)) / 100 : Math.max(0, Number(el.value) || 0);
    }
    const n = (k) => Math.max(out.min || 0, (out.base || 0) + out.amt * (out.per === "km" ? k : out.per === "hour" ? k / 12 : 1));
    if (rex) rex.textContent = `3 km → ${cash(n(3))} · 8 km → ${cash(n(8))}`;
    return out;
  };
  for (const el of main.querySelectorAll("[data-rf]")) el.addEventListener("input", () => {
    const rate = readRate();
    saveSoon(ui.rateRole ? { rates: { [ui.rateRole]: rate } } : { rate });
  });
  const auto = () => {
    const a = { on: !!(main.querySelector("[data-auto-on]") || {}).checked };
    for (const el of main.querySelectorAll("[data-autof]")) a[el.dataset.autof] = Math.max(0, Number(el.value) || 0);
    saveSoon({ auto: a });
  };
  for (const el of main.querySelectorAll("[data-autof]")) el.addEventListener("input", auto);
  const on = main.querySelector("[data-auto-on]");
  if (on) on.addEventListener("change", auto);
  const title = main.querySelector("[data-title]");
  if (title) title.addEventListener("input", () => saveSoon({ title: title.value }));
};
/** Shift settings save themselves; edits within a moment travel as one change. */
let saveT = 0, pending = null;
function mergePatch(a, b) {
  const out = Object.assign({}, a, b);
  if (a && a.rates && b.rates) out.rates = Object.assign({}, a.rates, b.rates);
  return out;
}
function saveSoon(patch, now) {
  pending = mergePatch(pending, patch);
  ui.duty = Object.assign({}, ui.duty, patch, patch.rates ? { rates: Object.assign({}, (ui.duty || {}).rates, patch.rates) } : {});
  const el = $("#ag-saved");
  if (el) el.textContent = L("Saving…", "儲存中…", "储存中…");
  clearTimeout(saveT);
  return new Promise((resolve) => {
    saveT = setTimeout(async () => {
      const p = pending;
      pending = null;
      try {
        ui.duty = await call("duty", p);
        const s = $("#ag-saved");
        if (s) s.textContent = L("Saved", "已儲存", "已储存") + (ui.duty.on ? " · " + L("live", "已生效", "已生效") : "");
      } catch (e) { fail(e); }
      paintStatus();
      resolve(ui.duty);
    }, now ? 0 : 700);
  });
}
async function setRoles(roles) {
  await saveSoon({ roles: roles.slice(0, ROLE_MAX) }, true);
  await new Promise((r) => setTimeout(r, 80));
  paintMain();
}

// ---- where I look on the square ---------------------------------------------------------------------
async function locSheet(anchor) {
  const s = await LT.Place.picker(kernel, anchor, { key: "agents", value: ui.place, here: ui.here, tier: 5 });
  if (!s) return;
  ui.place = s;
  paintMain();
}
/** My working area is a place scope too: follow me, a pin and reach, or a name people here use. */
async function areaSheet(anchor) {
  const a = (ui.duty || {}).area || { follow: true, r: 5 };
  const value = a.follow ? { me: true, km: a.r || 5 } : a.label && !LT.Place.generic(a.label) ? { name: a.label, at: a, km: a.r || 5 } : { at: a, km: a.r || 5 };
  const s = await LT.Place.picker(kernel, anchor, { value, here: ui.here, tiers: [0.5, 1, 3, 5, 10, 25, 50, 100, 300], tier: 5, anywhere: false, title: L("Working area", "工作範圍", "工作范围"), ok: T.save });
  if (!s) return;
  const r = s.km || a.r || 5;
  const at = s.at || lookAt() || ui.here || DEFAULT_AT;
  await saveSoon({ area: s.me ? { follow: true, r } : { lat: at.lat, lng: at.lng, label: s.name || at.label || "", r } }, true);
  paintMain();
}
/** What this device holds of the square: all of it, or only the cells around where I look. */
async function holdSheet() {
  const st0 = await call("status").catch(() => null);
  const at = lookAt() || ui.here || DEFAULT_AT;
  const sh = sheet(`${ico("globe", 18)} ${esc(L("This device holds", "本機持有", "本机持有"))}`,
    `<div style="font-size:13px;color:var(--lt-muted)">${st0 ? esc(`${st0.asks} ${T.asks} · ${st0.offers} ${T.offers} · ${st0.bids} ${L("answers", "回應", "回应")} · ${st0.learned} ${L("learned", "已學詞彙", "已学词汇")}`) : ""}</div>
    <label class="ag-row" style="cursor:pointer"><span class="lab">${ico("target")}</span><div class="val" style="flex-direction:column;align-items:flex-start"><b>${esc(L("Only my corner", "只持有我的範圍", "只持有我的范围"))}</b>
      <small style="color:var(--lt-muted)">${esc(L("Sync just the cells around where you look and the words you post — for a phone in a busy world.", "只同步你所看地點周圍的格子和你用過的詞 — 適合繁忙世界中的手機。", "只同步你所看地点周围的格子和你用过的词 — 适合繁忙世界中的手机。"))}</small></div><input type="checkbox" id="ag-focus"${st0 && st0.focus ? " checked" : ""}></label>`);
  sh.querySelector("#ag-focus").onchange = async (ev) => {
    try { await call("focus", { on: ev.target.checked, near: at }); toast(ev.target.checked ? L("Holding my corner", "只持有我的範圍", "只持有我的范围") : L("Holding the square", "持有整個廣場", "持有整个广场")); }
    catch (err) { fail(err); ev.target.checked = !ev.target.checked; }
  };
}

// ---- events -----------------------------------------------------------------------------------
function setTab(tab) {
  if (!TABS.some(([k]) => k === tab)) return;
  const main = $("#ag-main");
  ui.scroll[ui.tab] = main.scrollTop;
  ui.tab = tab;
  savePref("tab", tab);
  ui.restore = ui.scroll[tab] || 0;
  paintNav();
  paintMain();
}
function dealSheet(key) {
  const v = ui.dealBy.get(key);
  if (!v) return openIntent(key);
  const sh = sheet(`${ico("check", 18)} ${esc(v.intent.title)}`, `<div id="ag-dl">${dealHtml(v)}</div>`);
  warm([v.peer]);
  fillQr(sh);
  sh.refresh = async () => {
    const all = await call("deals").catch(() => []);
    const n = all.find((x) => x.key === key);
    if (!n || sh.closed) return;
    ui.dealBy.set(key, n);
    sh.querySelector("#ag-dl").innerHTML = dealHtml(n);
    fillQr(sh);
  };
}
container.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tab],[data-act],[data-online],[data-auto],[data-take],[data-untake],[data-skip],[data-stack],[data-step],[data-nav],[data-chat],[data-rate],[data-acc-in],[data-dec-in],[data-seg],[data-jsort],[data-jview],[data-fside],[data-fscope],[data-role],[data-unrole],[data-forget],[data-area],[data-r],[data-rrole],[data-rdefault],[data-cap],[data-as],[data-tpl],[data-draft],[data-draft-x],[data-pre],[data-revise],[data-flag],[data-wt],[data-del],[data-mile]");
  if (!t || !container.contains(t)) return;
  const inSheet = !!t.closest(".ag-sheet");
  const ds = t.dataset;
  const dealKey = () => ds.key || (t.closest("[data-deal]") || {}).dataset?.deal;
  if (ds.step) return stepDeal(dealKey(), ds.step);
  if (ds.chat != null) return openChat(ds.chat || dealKey());
  if (ds.rate) {
    try { await call("rate", { key: dealKey(), rate: Number(ds.rate) }); toast(L("Thanks", "多謝評分", "多谢评分")); refreshAll(); } catch (err) { fail(err); }
    return;
  }
  if (ds.act === "open") { e.stopPropagation(); return openIntent(ds.key); }
  if (ds.pre) return openThread(ds.pre, { pub: ds.prePub, tid: ds.preTid });
  if (ds.wt) return kernel.call("shell.open", [["hub", "poc", "worldtalk"], { cmd: "chat", arg: ds.wt }]).catch(fail);
  if (ds.del) return taskSheet({ ofKey: ds.del });
  if (ds.revise) {
    const text = String((await LT.ui.prompt(L("What should change?", "要改甚麼？", "要改什么？"), "")) || "").trim();
    if (!text) return;
    try { await call("revise", { key: ds.revise, text }); toast(L("Sent back", "已退回修改", "已退回修改")); refreshAll(); } catch (err) { fail(err); }
    return;
  }
  if (ds.flag) {
    const text = String((await LT.ui.prompt(L("What happened?", "發生了甚麼？", "发生了什么？"), "")) || "").trim();
    if (!text) return;
    try { await call("dispute", { key: ds.flag, text }); toast(L("Dispute opened", "已提出爭議", "已提出争议")); refreshAll(); } catch (err) { fail(err); }
    return;
  }
  if (ds.mile) {
    try { await call("mile", { key: ds.key || dealKey(), id: ds.mile }); toast(L("Milestone updated", "階段已更新", "阶段已更新")); refreshAll(); } catch (err) { fail(err); }
    return;
  }
  if (inSheet) return;
  if (ds.role === "hire" || ds.role === "find") { savePref("chose", "1"); return setTab(ds.role); }
  if (ds.as != null) { ui.asAgent = ds.as; savePref("asAgent", ui.asAgent); return paintMain(); }
  if (ds.tpl) { const tpl = TEMPLATES.find((x) => x[0] === ds.tpl); return taskSheet(tpl ? Object.assign({ caps: (tpl[2].caps || []).slice() }, tpl[2]) : {}); }
  if (ds.draft) {
    const list = await call("drafts").catch(() => []);
    const d = list.find((x) => x.id === ds.draft);
    if (!d) return;
    return taskSheet({ draft: d.id, title: d.title, text: d.text, deliver: d.deliver, caps: d.caps || [], free: !!d.free, amt: d.price ? d.price.amt : "", cur: (d.price && d.price.cur) || curOf(), vis: d.vis || "public", who: d.who || [], miles: d.miles || [], role: d.role, agent: d.agent || "", deadline: d.deadline || "" });
  }
  if (ds.draftX) { await call("drafts", { drop: ds.draftX }).catch(fail); return paintMain(); }
  if (ds.tab) {
    if (FIND_TABS.includes(ds.tab)) {
      ui.find = ds.tab;
      savePref("find", ui.find);
      if (ui.tab !== "find") setTab("find"); else paintMain();
      return;
    }
    if (ds.tab !== ui.tab) setTab(ds.tab); else if (t.closest(".ag-status")) paintMain();
    return;
  }
  if (ds.online) return setOnline(ds.online === "on");
  if (ds.auto != null) {
    e.stopPropagation();
    const a = Object.assign({}, (ui.duty || {}).auto, { on: !((ui.duty || {}).auto || {}).on });
    t.classList.toggle("on", a.on);
    await saveSoon({ auto: a }, true);
    return paintMain();
  }
  if (ds.take) { t.disabled = true; try { await takeJob(ds.take); } catch (err) { t.disabled = false; fail(err); } return; }
  if (ds.untake) { t.disabled = true; try { await untakeJob(ds.untake); } catch (err) { t.disabled = false; fail(err); } return; }
  if (ds.skip) return skipJob(ds.skip, t.closest(".ag-job,.ag-offer"));
  if (ds.stack) {
    t.disabled = true;
    try { for (const key of ds.stack.split("|")) await call("take", { key }); toast(L("Both sent", "兩單已送出", "两单已送出")); refreshAll(); }
    catch (err) { t.disabled = false; fail(err); }
    return;
  }
  if (ds.nav) {
    const [key, kind] = ds.nav.split("|");
    const x = ui.run.find((s) => s.key === key && s.kind === kind);
    return navigate(x && x.at);
  }
  if (ds.accIn != null || ds.decIn != null) {
    const [re, bid] = t.closest("[data-in]").dataset.in.split("|");
    t.disabled = true;
    try { await call(ds.accIn != null ? "accept" : "decline", { re, bid }); toast(ds.accIn != null ? T.deal : L("Declined", "已拒絕", "已拒绝")); refreshAll(); }
    catch (err) { t.disabled = false; fail(err); }
    return;
  }
  if (ds.seg) { ui.seg = ds.seg; savePref("seg", ui.seg); ui.restore = 0; return paintMain(); }
  if (ds.jsort) { ui.sort = ds.jsort; return paintMain(); }
  if (ds.jview) { ui.view = ds.jview; savePref("view", ui.view); return paintMain(); }
  if (ds.fside != null) { ui.side = ds.fside; return paintMain(); }
  if (ds.fscope != null) { ui.scope = ui.scope === "circle" ? "all" : "circle"; return paintMain(); }
  const roles = ((ui.duty || {}).roles || []).slice();
  if (ds.forget) {
    e.stopPropagation();
    await kernel.call("trend.forget", { ns: "role", token: ds.forget }).catch(fail);
    return paintMain();
  }
  if (ds.role != null) {
    let r = ds.role;
    if (!r) { r = String((await LT.ui.prompt(L("What do you do? Any word works.", "你做甚麼？任何字詞都可以。", "你做什么？任何字词都可以。"), "")) || "").trim().toLowerCase(); if (!r) return; }
    if (roles.includes(r)) return;
    if (roles.length >= ROLE_MAX) return toast(L("Up to 5 at once — remove one first", "最多 5 個 — 請先移除一個", "最多 5 个 — 请先移除一个"));
    return setRoles(roles.concat([r]));
  }
  if (ds.unrole) {
    if (roles.length <= 1) return toast(L("Keep at least one", "至少保留一個", "至少保留一个"));
    if (ui.rateRole === ds.unrole) ui.rateRole = "";
    return setRoles(roles.filter((x) => x !== ds.unrole));
  }
  if (ds.area === "fixed") return areaSheet(t);
  if (ds.area) {
    await saveSoon({ area: { follow: true, r: ((ui.duty || {}).area || {}).r || 5 } }, true);
    return paintMain();
  }
  if (ds.r) {
    const a = Object.assign({ follow: true }, (ui.duty || {}).area, { r: Number(ds.r) });
    await saveSoon({ area: a }, true);
    const m = ui.maps["me-area"];
    if (m && m.view) { m.view.setRadius(a.r); m.view.zoomFor(a.r); }
    return paintMain();
  }
  if (ds.rrole != null) { ui.rateRole = ds.rrole; return paintMain(); }
  if (ds.rdefault != null) { await saveSoon({ rates: { [ui.rateRole]: null } }, true); return paintMain(); }
  if (ds.cap) {
    const cap = Math.max(1, Math.min(12, ((ui.duty || {}).cap || 1) + Number(ds.cap)));
    $("#ag-cap").textContent = cap;
    return saveSoon({ cap });
  }
  if (ds.act === "post") return ui.tab === "find" ? postSheet() : taskSheet();
  if (ds.act === "loc") return locSheet(t);
  if (ds.act === "hold") return holdSheet();
  if (ds.act === "deal") return dealSheet(ds.key);
});
container.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && sheets.length) { e.preventDefault(); sheets[sheets.length - 1].close(); return; }
  if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches(".ag-card[data-key]")) { e.preventDefault(); e.target.click(); }
});

// ---- live: one listener, one clock ------------------------------------------------------------------
let liveT = 0, ticks = 0;
const offLive = kernel.on("market", (ev) => {
  if (!container.isConnected) return teardown();
  const ch = (ev && ev.changes) || [];
  if (ch.some((x) => x.t === "auto")) { buzz(); toast(L("Your rules took a job", "你的規則已代你接單", "你的规则已代你接单")); }
  clearTimeout(liveT);
  liveT = setTimeout(refreshAll, 600);
});
const tick = setInterval(() => {
  if (!container.isConnected) return teardown();
  const now = Date.now();
  for (const el of container.querySelectorAll("[data-since]")) el.textContent = clock(now - Number(el.dataset.since));
  for (const el of container.querySelectorAll(".ag-offer[data-until]")) {
    const left = Math.ceil((Number(el.dataset.until) - now) / 1000);
    const n = el.querySelector("[data-left]"), bar = el.querySelector(".cd");
    if (n) n.textContent = String(Math.max(0, left));
    if (bar) bar.style.width = Math.max(0, Math.min(100, left / 45 * 100)) + "%";
    if (left <= 0 && !el.classList.contains("gone")) { el.classList.add("gone"); ui.dismissed.add(el.dataset.job); setTimeout(() => el.remove(), 220); }
  }
  ticks++;
  const on = !!(ui.duty && ui.duty.on);
  if (on && ui.geo.on && now - ui.geo.at > GEO_MS) { ui.geo.at = now; kernel.call("geo.once").then(onPos).catch(() => {}); }
  const liveTab = ui.tab === "hire" || (ui.tab === "find" && (ui.find === "go" || ui.find === "jobs" || ui.find === "route"));
  if (on && ticks % (REFRESH_MS / 1000) === 0 && liveTab && !sheets.length && !container.querySelector(".ag-main :focus")) paintMain();
}, 1000);
function teardown() {
  clearInterval(tick);
  clearTimeout(liveT);
  clearTimeout(saveT);
  offLive();
  if (ui.geo.on) { ui.geo.on = false; if (ui.geo.off) ui.geo.off(); kernel.call("geo.watch", [false]).catch(() => {}); }
  dropMaps();
}

/** A notification or another app can land on one screen: {cmd: job|deal|tab|post|online, arg}. */
function land(t) {
  if (!t || typeof t !== "object" || Array.isArray(t) || !t.cmd) return;
  const arg = t.arg && typeof t.arg === "object" ? t.arg : { key: t.arg };
  if (t.cmd === "job" || t.cmd === "open") { if (arg.key) openIntent(String(arg.key)); return; }
  if (t.cmd === "deal") { setTab("route"); if (arg.key) setTimeout(() => (ui.dealBy.has(arg.key) ? dealSheet(arg.key) : openIntent(arg.key)), 400); return; }
  if (t.cmd === "tab") { setTab(String(arg.key || arg.tab || "hire")); return; }
  if (t.cmd === "post" || t.cmd === "ask") { taskSheet(arg.text ? { text: arg.text, title: arg.text } : {}); return; }
  if (t.cmd === "online") setOnline(arg.on !== false);
}

paintNav();
call("duty", {}).then((d) => { ui.duty = d; syncGeo(); paintStatus(); paintNav(); }).catch(() => {});
loadRoles();
if (!loadPref("chose", "") && !loadPref("tab", "")) showChooser();
else placeReady.then(paintMain).then(() => land(target));
});
