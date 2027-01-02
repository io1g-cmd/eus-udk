LT.registerApp("poc/market", function (kernel, container, LT, target) {
// Market — goods on the same square as Agents (core/market.js): a second-hand find, a catalog
// with variants, stock and volume prices, or a request for quote. Shelf first, photos first.
const PROFILE = (LT.PATHS && LT.PATHS.PROFILE) || ["profile"];
const $ = (sel) => container.querySelector(sel);
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const ME = kernel.id.pubHex;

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
  home: L("Home", "首頁", "首页"), sell: L("Sell", "賣", "卖"), orders: L("Orders", "訂單", "订单"), store: L("Store", "我的店", "我的店"),
  search: L("Search goods, brands, shops", "搜尋貨品、品牌、商店", "搜索货品、品牌、商店"),
  anywhere: L("Anywhere", "不限地點", "不限地点"), any: L("Any", "不限", "不限"),
  cond: L("Condition", "狀況", "状况"), price: L("Price", "價錢", "价钱"), inStock: L("In stock", "有貨", "有货"),
  buy: L("Buy", "購買", "购买"), offer: L("Make offer", "出價", "出价"), chat: L("Chat", "傾傾", "聊聊"), rfq: L("Request quote", "索取報價", "索取报价"),
  cancel: L("Cancel", "取消", "取消"), save: L("Save", "儲存", "储存"), post: L("List it", "上架", "上架"), edit: L("Edit", "編輯", "编辑"),
  close: L("Close", "下架", "下架"), relist: L("Relist", "重新上架", "重新上架"), del: L("Delete", "刪除", "删除"), send: L("Send", "發送", "发送"),
  accept: L("Accept", "接受", "接受"), decline: L("Decline", "拒絕", "拒绝"), counter: L("Counter", "還價", "还价"),
  sold: L("Sold out", "售罄", "售罄"), left: L("left", "件剩餘", "件剩余"), from: L("from", "起", "起"), quote: L("Quote", "報價", "报价"),
  retry: L("Retry", "重試", "重试"), loading: L("Loading…", "載入中…", "载入中…"), back: L("Back", "返回", "返回"),
};
const STEPS = [["accepted", L("Confirmed", "已確認", "已确认")], ["underway", L("Shipped", "已發貨", "已发货")],
  ["delivered", L("Delivered", "已送達", "已送达")], ["done", L("Received", "已收貨", "已收货")]];
const CONDS = [["new", L("New", "全新", "全新")], ["used", L("Used", "二手", "二手")], ["refurb", L("Refurbished", "翻新", "翻新")]];
const SORTS = [["smart", L("Best match", "最相關", "最相关")], ["new", L("Newest", "最新", "最新")], ["near", L("Nearest", "最近", "最近")],
  ["price", L("Price: low to high", "價錢：低至高", "价钱：低至高")], ["-price", L("Price: high to low", "價錢：高至低", "价钱：高至低")]];
const CAT_NS = "market.cat";
const SEED_CATS = [["fashion", L("Fashion", "服飾", "服饰")], ["electronics", L("Electronics", "電子產品", "电子产品")], ["home", L("Home", "家居", "家居")],
  ["beauty", L("Beauty", "美容", "美容")], ["sports", L("Sports", "運動", "运动")], ["toys", L("Toys", "玩具", "玩具")], ["books", L("Books", "書籍", "书籍")],
  ["food", L("Food", "食品", "食品")], ["bikes", L("Bikes", "單車", "单车")], ["parts", L("Parts", "零件", "零件")]];
const CURS = ["HKD", "USD", "TWD", "CNY", "JPY", "EUR", "GBP"];
// What I usually put in a listing (able.usual), and before the first one the money of where my language says I am.
let USUAL = {}; const learn = () => kernel.call("able.usual", { op: "market.post" }).then((u) => { USUAL = u || {}; }).catch(() => {}); learn();
const homeCur = () => { const r = (String(navigator.language || "").split("-").pop() || "").toUpperCase(); return { HK: "HKD", MO: "HKD", TW: "TWD", CN: "CNY", JP: "JPY", US: "USD", GB: "GBP", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR" }[r] || "HKD"; };
const myCurs = (on) => [...new Set([on, ...(USUAL["price.cur"] || []), homeCur(), ...CURS])].filter((c) => typeof c === "string" && /^[A-Z]{3}$/.test(c));
const STAFF_ROLES = [["staff", L("Staff", "店員", "店员")], ["manager", L("Manager", "經理", "经理")]];
const VERIFY = ["dealer", "brand", "member"];

const I = {
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  tag: "M3 12V4h8l10 10-8 8zM7.5 8.5h.01",
  box: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
  store: "M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6",
  pin: "M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z",
  chat: "M5 18l-1 3 4-2c1.2.6 2.6 1 4 1 4.4 0 8-3.1 8-7s-3.6-7-8-7-8 3.1-8 7c0 1.8.7 3.4 1 5z",
  plus: "M12 5v14M5 12h14", minus: "M5 12h14", x: "M6 6l12 12M18 6L6 18", check: "M5 12l5 5 9-10", back: "M15 5l-7 7 7 7",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c.8-3.4 3.2-5 6-5s5.2 1.6 6 5M16 5.5a3 3 0 0 1 0 5.5M18 15c1.5.6 2.6 2.2 3 5",
  doc: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  sliders: "M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4",
};
function ico(name, size) {
  const z = size || 18;
  return `<svg class="mk-i" width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[name] || I.tag}"/></svg>`;
}
function hue(s) { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }

const STYLE = `
.mk{--ok:#1fae6a;--warn:#e6a23c;--bad:#d93025;--brand:#ef4444;position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:14px var(--lt-font);overflow:hidden}
.mk *{box-sizing:border-box}
.mk button{font:inherit;color:inherit;cursor:pointer}
.mk [hidden]{display:none!important}
.mk-i{flex:none;display:inline-block;vertical-align:-3px}
.mk-body{flex:1;min-height:0;display:flex;flex-direction:column}
.mk-wrap{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.mk-main{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding-bottom:24px}
.mk-nav{flex:none;display:flex;background:var(--lt-surface);border-top:1px solid var(--lt-border);padding-bottom:var(--lt-sab,0px)}
.mk-nav button{flex:1;border:0;background:transparent;display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 0 6px;font-size:11px;font-weight:600;color:var(--lt-muted);position:relative}
.mk-nav button.on{color:var(--brand)}
.mk-nav em{position:absolute;top:3px;left:calc(50% + 6px);min-width:16px;height:16px;border-radius:8px;background:var(--bad);color:#fff;font:700 10px/16px var(--lt-font);font-style:normal;padding:0 4px}
.mk-top{position:sticky;top:0;z-index:3;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);padding-top:var(--lt-sat,0px)}
.mk-hd{display:flex;align-items:center;gap:10px;padding:10px 12px 6px;min-width:0}
.mk-brand{flex:none;font-weight:800;font-size:19px;letter-spacing:-.02em;color:var(--brand)}
.mk-title{flex:1;min-width:0;font-weight:800;font-size:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-search{flex:1;min-width:0;display:flex;align-items:center;gap:6px;border:1.5px solid var(--lt-border);border-radius:999px;background:var(--lt-surface-2);padding:0 12px;height:40px;color:var(--lt-muted)}
.mk-search:focus-within{border-color:var(--brand)}
.mk-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:15px var(--lt-font);color:var(--lt-text)}
.mk-row{display:flex;gap:6px;align-items:center;padding:4px 12px 8px;overflow-x:auto;scrollbar-width:none}
.mk-row::-webkit-scrollbar{display:none}
.mk-pill{flex:none;border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:999px;padding:6px 12px;font-size:13px;font-weight:600;white-space:nowrap;display:inline-flex;gap:5px;align-items:center;color:var(--lt-text)}
.mk-pill.on{background:var(--lt-text);border-color:var(--lt-text);color:var(--lt-surface)}
.mk-pill.hot.on{background:var(--brand);border-color:var(--brand);color:#fff}
select.mk-pill{appearance:none;-webkit-appearance:none;padding-right:12px;max-width:180px}
.mk-seg{display:flex;gap:4px;margin:10px 12px;padding:3px;border-radius:12px;background:var(--lt-surface-2)}
.mk-seg button{flex:1;min-width:0;border:0;background:transparent;border-radius:9px;padding:8px 6px;font-weight:700;font-size:13px;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-seg button.on{background:var(--lt-surface);color:var(--lt-text);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.mk-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:10px 12px}
.mk-card{display:flex;flex-direction:column;min-width:0;border:0;padding:0;text-align:left;background:var(--lt-surface);border-radius:14px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.mk-card:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.mk-ph{position:relative;width:100%;aspect-ratio:1/1;background:hsl(var(--h,0),35%,88%);display:flex;align-items:center;justify-content:center;color:hsl(var(--h,0),30%,45%);overflow:hidden}
.mk-ph img{width:100%;height:100%;object-fit:cover;display:block}
.mk-badge{position:absolute;left:6px;top:6px;padding:2px 7px;border-radius:7px;font-size:11px;font-weight:800;background:rgba(0,0,0,.62);color:#fff}
.mk-badge.bad{background:var(--bad)}.mk-badge.warn{background:var(--warn)}
.mk-cb{padding:8px 10px 10px;min-width:0}
.mk-cb .pr{font-weight:800;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-cb .pr small{font-weight:600;color:var(--lt-muted);font-size:11px}
.mk-cb .t{margin-top:2px;font-size:13px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;min-height:2.7em}
.mk-by{display:flex;align-items:center;gap:5px;margin-top:6px;font-size:11px;color:var(--lt-muted);min-width:0}
.mk-by span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.mk-av{flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700;overflow:hidden}
.mk-av img{width:100%;height:100%;object-fit:cover}
.mk-skel{border-radius:14px;background:var(--lt-surface-2);aspect-ratio:3/4;animation:mkPulse 1.2s infinite alternate}
@keyframes mkPulse{to{opacity:.5}}
.mk-empty{padding:40px 24px;text-align:center;color:var(--lt-muted);line-height:1.6;grid-column:1/-1}
.mk-empty b{display:block;color:var(--lt-text);font-size:16px;margin-bottom:4px}
.mk-err{color:var(--bad);font-size:13px;margin:6px 0}
.mk-err:empty{display:none}
.mk-warn{color:#a86b00;font-size:12px;margin-top:4px}
.mk-btn{flex:1;border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:12px;min-height:44px;padding:0 14px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;min-width:0}
.mk-btn.pri{background:var(--brand);border-color:var(--brand);color:#fff}
.mk-btn.ok{background:var(--ok);border-color:var(--ok);color:#fff}
.mk-btn:disabled{opacity:.45;cursor:default}
.mk-btn.sm{flex:none;min-height:32px;border-radius:9px;font-size:13px;padding:0 10px}
.mk-link{border:0;background:transparent;padding:0;color:var(--brand);font-weight:700;font-size:13px}
.mk-x{flex:none;border:0;background:var(--lt-surface-2);width:34px;height:34px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center}
.mk-x.sm{width:26px;height:26px}
.mk-in{border:1px solid var(--lt-border);border-radius:10px;padding:9px 10px;background:var(--lt-surface-2);color:var(--lt-text);font:15px var(--lt-font);min-width:0;width:100%}
.mk-in:focus{outline:0;border-color:var(--brand)}
.mk-in.num{width:92px;flex:none}
textarea.mk-in{resize:vertical;min-height:72px;line-height:1.4}
.mk-f{display:flex;flex-direction:column;gap:5px;margin:10px 0}
.mk-f>b{font-size:12px;font-weight:700;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.05em}
.mk-line{display:flex;gap:8px;align-items:center;min-width:0;flex-wrap:wrap}
.mk-line>.grow{flex:1;min-width:0}
.mk-chips{display:flex;flex-wrap:wrap;gap:6px}
.mk-chip{border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:10px;padding:7px 11px;font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.mk-chip.on{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 12%,transparent);color:var(--brand)}
.mk-chip.na{color:var(--lt-muted);text-decoration:line-through;border-style:dashed}
.mk-chip small{color:var(--lt-muted);font-weight:500}
.mk-h{font-size:12px;font-weight:800;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.06em;margin:16px 12px 6px}
.mk-box{background:var(--lt-surface);border-radius:16px;padding:12px 14px;margin:0 12px 10px;box-shadow:0 1px 2px rgba(0,0,0,.06);min-width:0}
.mk-box .hd{display:flex;align-items:center;gap:10px;min-width:0}
.mk-box .hd>b:first-child,.mk-box .hd>.nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.mk-box .hd>b:last-child:not(:first-child){flex:none;white-space:nowrap}
.mk-box .hd .nm small{display:block;color:var(--lt-muted);font-weight:500;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-li{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--lt-border);min-width:0}
.mk-li:last-child{border-bottom:0}
.mk-li .th{flex:none;width:48px;height:48px;border-radius:10px;object-fit:cover;background:var(--lt-surface-2);display:flex;align-items:center;justify-content:center;color:var(--lt-muted)}
.mk-li .nm{flex:1;min-width:0}.mk-li .nm b{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-li .nm small{display:block;color:var(--lt-muted);font-size:12px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.mk-tag{display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:7px;font-size:11px;font-weight:700;background:var(--lt-surface-2);color:var(--lt-muted);white-space:nowrap}
.mk-tag.ok{background:color-mix(in srgb,var(--ok) 15%,transparent);color:var(--ok)}
.mk-tag.warn{background:color-mix(in srgb,var(--warn) 18%,transparent);color:#a86b00}
.mk-tag.bad{background:color-mix(in srgb,var(--bad) 13%,transparent);color:var(--bad)}
.mk-step{display:flex;gap:4px;margin:10px 0}
.mk-step div{flex:1;min-width:0;text-align:center;font-size:11px;font-weight:700;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-step div::before{content:"";display:block;height:5px;border-radius:3px;background:var(--lt-surface-2);margin-bottom:5px}
.mk-step div.on{color:var(--ok)}.mk-step div.on::before{background:var(--ok)}
.mk-step.cx div::before{background:var(--bad)!important}
.mk-page{position:absolute;inset:0;z-index:1000;display:flex;flex-direction:column;background:var(--lt-bg);animation:mkIn .18s ease-out}
@keyframes mkIn{from{transform:translateX(24px);opacity:.6}}
.mk-page-bd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch}
.mk-page-ft{flex:none;display:flex;gap:8px;padding:10px 12px calc(10px + var(--lt-sab,0px));background:var(--lt-surface);border-top:1px solid var(--lt-border)}
.mk-car{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;background:var(--lt-surface-2)}
.mk-car::-webkit-scrollbar{display:none}
.mk-car>*{flex:none;width:100%;aspect-ratio:1/1;scroll-snap-align:center;object-fit:cover;display:flex;align-items:center;justify-content:center}
.mk-car-n{position:relative}.mk-car-n span{position:absolute;right:10px;bottom:10px;padding:2px 8px;border-radius:9px;background:rgba(0,0,0,.55);color:#fff;font-size:12px;font-weight:700}
.mk-pad{padding:12px 14px;min-width:0}
.mk-bigpr{font-size:24px;font-weight:800;letter-spacing:-.01em}
.mk-bigpr small{font-size:13px;font-weight:600;color:var(--lt-muted);margin-left:6px}
.mk-name{font-size:18px;font-weight:700;margin:4px 0 8px;line-height:1.3;word-break:break-word}
.mk-ax{margin:12px 0}.mk-ax>b{display:block;font-size:13px;margin-bottom:6px}.mk-ax>b small{color:var(--lt-muted);font-weight:500;margin-left:6px}
.mk-qty{display:inline-flex;align-items:center;border:1px solid var(--lt-border);border-radius:12px;overflow:hidden;flex:none}
.mk-qty button{border:0;background:var(--lt-surface-2);width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center}
.mk-qty input{width:64px;height:40px;border:0;text-align:center;font:700 15px var(--lt-font);background:var(--lt-surface);color:var(--lt-text);-moz-appearance:textfield}
.mk-qty input::-webkit-inner-spin-button,.mk-qty input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.mk-tiers{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.mk-tiers span{border:1px solid var(--lt-border);border-radius:9px;padding:5px 9px;font-size:12px}
.mk-tiers span.on{border-color:var(--ok);color:var(--ok);font-weight:700}
.mk-desc{white-space:pre-wrap;word-break:break-word;line-height:1.5;color:var(--lt-text);margin:10px 0}
.mk-seller{display:flex;align-items:center;gap:10px;padding:12px 0;border-top:1px solid var(--lt-border);margin-top:10px;width:100%;border-left:0;border-right:0;border-bottom:0;background:transparent;text-align:left}
.mk-seller .nm{flex:1;min-width:0}.mk-seller .nm b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mk-seller small{color:var(--lt-muted)}
.mk-grp{margin:12px 0}.mk-grp>b{display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px}.mk-grp>b small{color:var(--lt-muted);font-weight:500}
.mk-grp .sub{margin:8px 0 0 12px;padding-left:10px;border-left:2px solid var(--lt-border)}
.mk-sf{display:flex;align-items:center;gap:12px;padding:14px;min-width:0}
.mk-sf .nm{flex:1;min-width:0}.mk-sf .nm b{display:block;font-size:19px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-sf .nm small{display:block;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis}
.mk-photos{display:flex;gap:8px;flex-wrap:wrap}
.mk-photos .p{position:relative;width:76px;height:76px;border-radius:12px;overflow:hidden;background:var(--lt-surface-2)}
.mk-photos .p img{width:100%;height:100%;object-fit:cover}
.mk-photos .p button{position:absolute;right:3px;top:3px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(0,0,0,.6);color:#fff;display:flex;align-items:center;justify-content:center;padding:0}
.mk-photos label{width:76px;height:76px;border-radius:12px;border:1.5px dashed var(--lt-border);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:11px;color:var(--lt-muted);cursor:pointer}
.mk-mx{width:100%;border-collapse:collapse;font-size:13px}
.mk-mx th{font-size:11px;color:var(--lt-muted);text-align:left;padding:4px;font-weight:700}
.mk-mx td{padding:3px 4px;border-top:1px solid var(--lt-border);vertical-align:middle}
.mk-mx td:first-child{font-weight:600;word-break:break-word}
.mk-mx .mk-in{padding:6px 7px;font-size:13px;border-radius:8px}
.mk-mxw{overflow-x:auto;max-width:100%}
.mk-ed{border:1px dashed var(--lt-border);border-radius:12px;padding:8px;margin:8px 0;min-width:0}
.mk-msgs{display:flex;flex-direction:column;gap:6px;padding:4px 0}
.mk-msg{max-width:80%;padding:8px 11px;border-radius:14px;background:var(--lt-surface-2);line-height:1.4;align-self:flex-start;white-space:pre-wrap;word-break:break-word}
.mk-msg.me{align-self:flex-end;background:var(--brand);color:#fff}
.mk-sheet{position:absolute;inset:0;z-index:1500;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.32);animation:mkFade .15s}
@keyframes mkFade{from{opacity:0}}
.mk-sheet-in{width:100%;max-width:640px;max-height:92%;display:flex;flex-direction:column;background:var(--lt-surface);border-radius:20px 20px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.2);padding-bottom:var(--lt-sab,0px);min-width:0}
.mk-sheet-hd{flex:none;display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--lt-border)}
.mk-sheet-hd b{flex:1;min-width:0;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-sheet-bd{flex:1;min-height:0;overflow:auto;padding:12px 14px}
.mk-sheet-ft{flex:none;display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--lt-border)}
.mk-toast{position:absolute;left:50%;bottom:76px;transform:translateX(-50%);z-index:1600;max-width:90%;background:#1c1f24;color:#fff;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:var(--lt-shadow);animation:mkFade .2s}
.mk-sum{display:flex;justify-content:space-between;gap:10px;padding:6px 0;font-size:14px;min-width:0}
.mk-sum span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.mk-sum.tot{font-size:17px;font-weight:800;border-top:1px solid var(--lt-border);margin-top:4px;padding-top:10px}
@media (min-width:900px){
  .mk-body{flex-direction:row-reverse}
  .mk-nav{flex-direction:column;width:96px;border-top:0;border-right:1px solid var(--lt-border);padding:10px 0;gap:4px}
  .mk-nav button{flex:none;padding:12px 0}
  .mk-grid{grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px;padding:14px 20px}
  .mk-hd,.mk-row{padding-left:20px;padding-right:20px}
  .mk-box{margin-left:20px;margin-right:20px}.mk-h{margin-left:20px}
  .mk-seg{max-width:560px;margin-left:20px}
  .mk-form{max-width:720px}
  .mk-item{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;max-width:1100px;margin:0 auto;padding:16px 20px}
  .mk-item .mk-car{border-radius:16px}
  .mk-page-ft{justify-content:flex-end}.mk-page-ft .mk-btn{flex:none;min-width:140px}.mk-page-ft .mk-btn[data-chat]{min-width:48px}
  .mk-sheet{align-items:center}.mk-sheet-in{border-radius:20px;max-height:86%}
}
`;

container.innerHTML = `<style>${STYLE}</style><div class="mk" tabindex="-1">
  <div class="mk-body"><div class="mk-wrap">${["home", "sell", "orders", "store"].map((t) => `<section class="mk-main" data-tab="${t}"${t === "home" ? "" : " hidden"}></section>`).join("")}</div>
  <nav class="mk-nav" id="mk-nav"></nav></div></div>`;

const ui = {
  tab: "home", q: "", cat: "", place: LT.Place.scope(null), sort: "smart", cond: "", min: null, max: null, stock: false,
  feed: null, next: null, feedErr: "", cats: [], painted: new Set(), stale: new Set(),
  sell: "quick", draft: null, ord: "buying", badge: 0, shop: null, mine: null, full: new Map(),
};
const call = (m, p) => kernel.call("market." + m, p);
const bump = (token, w) => { if (token) kernel.call("trend.bump", { ns: CAT_NS, token, label: catLabel(token), who: ME, w }).catch(() => {}); };
const tabEl = (t) => container.querySelector(`.mk-main[data-tab="${t}"]`);
let prefs = {};
const prefsReady = kernel.local.get(["prefs"]).then((v) => { prefs = Object.assign(v && typeof v === "object" ? v : {}, prefs); }, () => {});
const placeReady = LT.Place.load(kernel, "market").then((s) => {
  ui.place = s;
  if ($("#mk-filters")) paintFilters();
  if (s.me) LT.Place.resolve(kernel, s).then((n) => { if (ui.place === s && n.at && (!s.at || LT.MapKit.km(s.at, n.at) > 0.2)) { ui.place = n; LT.Place.save(kernel, "market", n); loadFeed(); } });
}, () => {});
function pref(k, v) {
  if (v === undefined) return prefs[k] == null ? null : prefs[k];
  prefs[k] = v;
  kernel.local.set(["prefs"], prefs).catch(() => {});
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "mk-toast";
  t.textContent = msg;
  $(".mk").appendChild(t);
  setTimeout(() => t.remove(), 2400);
}
const errText = (e) => String((e && e.message) || e || "");

// ---- formatting ---------------------------------------------------------------------------
function money(cur, amt) {
  if (amt == null || amt === "") return "";
  const c = cur || "HKD";
  const sym = { HKD: "HK$", USD: "$", TWD: "NT$", CNY: "¥", JPY: "¥", EUR: "€", GBP: "£" }[c] || c + " ";
  return sym + (Math.round(amt * 100) / 100).toLocaleString();
}
function curOf(c) { return c.cur || (c.price && c.price.cur) || "HKD"; }
function priceHtml(c) {
  if (c.from != null) return esc(money(curOf(c), c.from)) + (c.upto > c.from ? ` <small>${esc(T.from)}</small>` : "");
  if (c.price && c.price.amt != null) return esc(money(c.price.cur, c.price.amt));
  return esc(T.quote);
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 3600) return Math.max(1, Math.floor(s / 60)) + L("m", "分鐘", "分钟");
  if (s < 86400) return Math.floor(s / 3600) + L("h", "小時", "小时");
  return Math.floor(s / 86400) + L("d", "天", "天");
}
function kmText(d) { return d == null ? "" : d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(d < 10 ? 1 : 0) + " km"; }
function catLabel(t) { const s = SEED_CATS.find((x) => x[0] === String(t || "").toLowerCase()); return s ? s[1] : String(t || ""); }
function condLabel(c) { return (CONDS.find((x) => x[0] === c) || [])[1] || ""; }
const social = new Map();
async function socialOf(tid, pub) {
  if (social.has(pub)) return social.get(pub);
  const j = await kernel.db.resolveJSON([...PROFILE, tid, pub, "social.json"]).catch(() => null);
  const row = { name: (j && j.name) || "", about: (j && typeof j.about === "string" && j.about) || "", avatar: (j && typeof j.avatar === "string" && j.avatar.startsWith("data:")) ? j.avatar : "" };
  social.set(pub, row);
  return row;
}
function av(a, size) {
  const z = size || 18;
  const s = social.get(a.pub);
  const inner = s && s.avatar ? `<img alt="" src="${esc(s.avatar)}">` : esc(String((s && s.name) || a.tid || "?").slice(0, 1).toUpperCase());
  return `<span class="mk-av" data-av="${esc(a.pub)}" style="width:${z}px;height:${z}px;font-size:${Math.round(z * 0.45)}px;background:hsl(${hue(a.tid || a.pub)},45%,45%)">${inner}</span>`;
}
function nameOf(a) { const s = social.get(a.pub); return (s && s.name) || a.tid || String(a.pub || "").slice(0, 8); }
function warmSocial(people) {
  const todo = people.filter((a) => a && a.pub && !social.has(a.pub));
  if (!todo.length) return;
  Promise.all(todo.map((a) => socialOf(a.tid, a.pub))).then(() => {
    for (const a of todo) {
      for (const el of container.querySelectorAll(`[data-av="${CSS.escape(a.pub)}"]`)) el.outerHTML = av(a, parseInt(el.style.width, 10));
      for (const el of container.querySelectorAll(`[data-nm="${CSS.escape(a.pub)}"]`)) el.textContent = nameOf(a);
    }
  }).catch(() => {});
}
function cardHtml(c) {
  const img = (c.photos && c.photos[0]) || c.cover || "";
  const badge = c.left === 0 ? `<span class="mk-badge bad">${esc(T.sold)}</span>` : c.left != null && c.left <= 5 ? `<span class="mk-badge warn">${c.left} ${esc(T.left)}</span>`
    : c.cond && c.cond !== "new" ? `<span class="mk-badge">${esc(condLabel(c.cond))}</span>` : c.menu ? `<span class="mk-badge">${ico("store", 11)} ${c.menu.items || ""}</span>` : "";
  return `<button type="button" class="mk-card" data-open="${esc(c.key)}"><div class="mk-ph" style="--h:${hue(c.title)}">${img ? `<img alt="" loading="lazy" src="${esc(img)}">` : ico(c.menu ? "store" : "tag", 36)}${badge}</div>
    <div class="mk-cb"><div class="pr">${priceHtml(c)}</div><div class="t">${esc(c.title || c.text)}</div>
    <div class="mk-by">${av(c.author, 16)}<span data-nm="${esc(c.author.pub)}">${esc(nameOf(c.author))}</span>${c.dist != null ? `<span>· ${esc(kmText(c.dist))}</span>` : ""}</div></div></button>`;
}
const byHtml = (by) => (by && by.pub ? `<div class="mk-by" data-staffby><span>${esc(L("Updated by ", "更新者：", "更新者："))}<b data-nm="${esc(by.pub)}">${esc(nameOf(by))}</b>${esc(L(" (staff)", "（店員）", "（店员）"))}</span></div>` : "");
async function whoseBy(author, ids) {
  const out = new Map();
  if (!author || !author.tid || !author.pub) return out;
  await Promise.all([...new Set(ids.filter(Boolean))].map(async (id) => {
    const w = await kernel.call("key.whose", { path: ["profile", author.tid, author.pub, "shop", id] }).catch(() => null);
    if (w && w.by) out.set(id, { pub: w.by, tid: w.byTid || "" });
  }));
  return out;
}
const skel = (n) => Array.from({ length: n }, () => `<div class="mk-skel"></div>`).join("");
function empty(title, text, act) { return `<div class="mk-empty"><b>${esc(title)}</b>${esc(text || "")}${act || ""}</div>`; }
function bindOpen(root) { for (const b of root.querySelectorAll("[data-open]")) b.onclick = () => openListing(b.dataset.open); }

// ---- sheets and pages ---------------------------------------------------------------------
const layers = [];
function sheet(title, body, foot, onClose) {
  const el = document.createElement("div");
  el.className = "mk-sheet";
  el.innerHTML = `<div class="mk-sheet-in" role="dialog"><div class="mk-sheet-hd"><b>${title}</b><button type="button" class="mk-x" data-x aria-label="close">${ico("x", 16)}</button></div>
    <div class="mk-sheet-bd">${body}</div>${foot ? `<div class="mk-sheet-ft">${foot}</div>` : ""}</div>`;
  let closed = false;
  el.done = () => {
    if (closed) return;
    closed = true;
    el.remove();
    const i = layers.indexOf(el);
    if (i >= 0) layers.splice(i, 1);
    if (!layers.length) refreshStale();
  };
  el.close = () => { if (closed) return; el.done(); if (onClose) onClose(); };
  el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) el.close(); });
  $(".mk").appendChild(el);
  layers.push(el);
  return el;
}
function page(title) {
  const el = document.createElement("div");
  el.className = "mk-page";
  el.innerHTML = `<div class="mk-top"><div class="mk-hd"><button type="button" class="mk-x" data-back aria-label="${esc(T.back)}">${ico("back", 18)}</button><div class="mk-title">${title}</div></div></div>
    <div class="mk-page-bd"><div class="mk-empty">${esc(T.loading)}</div></div><div class="mk-page-ft" hidden></div>`;
  el.bd = el.querySelector(".mk-page-bd");
  el.ft = el.querySelector(".mk-page-ft");
  el.setTitle = (t) => { el.querySelector(".mk-title").textContent = t; };
  el.close = () => {
    if (!el.isConnected) return;
    el.remove();
    const i = layers.indexOf(el);
    if (i >= 0) layers.splice(i, 1);
    if (!layers.length) refreshStale();
  };
  el.querySelector("[data-back]").onclick = el.close;
  $(".mk").appendChild(el);
  layers.push(el);
  return el;
}
function closeAll() { while (layers.length) { const l = layers[layers.length - 1]; if (l.done) l.done(); else l.close(); } }
async function thumb(file) {
  const bmp = await createImageBitmap(file);
  for (const [side, qual] of [[480, 0.6], [360, 0.55], [240, 0.5]]) {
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

// ---- home: search, categories, filters, grid ----------------------------------------------
function paintHome() {
  const el = tabEl("home");
  el.innerHTML = `<div class="mk-top"><div class="mk-hd"><span class="mk-brand">Market</span>
      <label class="mk-search">${ico("search", 16)}<input id="mk-q" type="search" enterkeyhint="search" placeholder="${esc(T.search)}" value="${esc(ui.q)}"></label></div>
    <div class="mk-row" id="mk-cats"></div><div class="mk-row" id="mk-filters"></div></div>
    <div class="mk-err" id="mk-ferr" style="margin:6px 12px"></div><div class="mk-grid" id="mk-grid"></div><div style="text-align:center" id="mk-more"></div>`;
  let t = 0;
  const q = el.querySelector("#mk-q");
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.q = q.value.trim(); loadFeed(); }, 300); };
  q.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { clearTimeout(t); ui.q = q.value.trim(); loadFeed(); q.blur(); } };
  paintCats();
  paintFilters();
  loadFeed();
}
async function paintCats() {
  ui.cats = await kernel.call("trend.top", { ns: CAT_NS, n: 14, seed: SEED_CATS }).catch(() => SEED_CATS.map(([token, label]) => ({ token, label })));
  const box = $("#mk-cats");
  if (!box) return;
  box.innerHTML = `<button type="button" class="mk-pill hot${ui.cat ? "" : " on"}" data-cat="">${esc(L("For you", "為你推薦", "为你推荐"))}</button>`
    + ui.cats.map((c) => `<button type="button" class="mk-pill hot${ui.cat === c.token ? " on" : ""}" data-cat="${esc(c.token)}">${esc(catLabel(c.token) === c.token ? c.label : catLabel(c.token))}</button>`).join("");
  for (const b of box.querySelectorAll("[data-cat]")) b.onclick = () => {
    ui.cat = ui.cat === b.dataset.cat ? "" : b.dataset.cat;
    if (ui.cat) bump(ui.cat, 0.3);
    for (const x of box.querySelectorAll("[data-cat]")) x.classList.toggle("on", x.dataset.cat === ui.cat);
    loadFeed();
  };
}
function paintFilters() {
  const box = $("#mk-filters");
  const priceOn = ui.min != null || ui.max != null;
  const placed = !!(ui.place.name || ui.place.km);
  box.innerHTML = `<button type="button" class="mk-pill${placed ? " on" : ""}" data-f="place">${ico(placed ? "pin" : "globe", 14)}${esc(LT.Place.text(ui.place))} ▾</button>
    <select class="mk-pill" data-f="sort" aria-label="sort">${SORTS.map(([k, l]) => `<option value="${k}"${ui.sort === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <select class="mk-pill${ui.cond ? " on" : ""}" data-f="cond" aria-label="${esc(T.cond)}"><option value="">${esc(T.cond)}: ${esc(T.any)}</option>${CONDS.map(([k, l]) => `<option value="${k}"${ui.cond === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <button type="button" class="mk-pill${priceOn ? " on" : ""}" data-f="price">${ico("sliders", 14)}${esc(priceOn ? (ui.min != null ? ui.min : 0) + " – " + (ui.max != null ? ui.max : "∞") : T.price)}</button>
    <button type="button" class="mk-pill${ui.stock ? " on" : ""}" data-f="stock">${ico("box", 14)}${esc(T.inStock)}</button>`;
  box.querySelector('[data-f="place"]').onclick = async (e) => {
    const s = await LT.Place.picker(kernel, e.currentTarget, { key: "market", value: ui.place, tiers: LT.Place.WIDE, tier: 30 });
    if (!s) return;
    ui.place = s;
    if (s.km && !s.name && ui.sort === "smart") ui.sort = "near";
    paintFilters();
    loadFeed();
  };
  box.querySelector('[data-f="sort"]').onchange = (e) => { ui.sort = e.target.value; loadFeed(); };
  box.querySelector('[data-f="cond"]').onchange = (e) => { ui.cond = e.target.value; e.target.classList.toggle("on", !!ui.cond); loadFeed(); };
  box.querySelector('[data-f="stock"]').onclick = () => { ui.stock = !ui.stock; paintFilters(); loadFeed(); };
  box.querySelector('[data-f="price"]').onclick = () => {
    const sh = sheet(esc(T.price), `<div class="mk-line"><input class="mk-in grow" id="mk-pmin" type="number" min="0" inputmode="decimal" placeholder="${esc(L("Min", "最低", "最低"))}" value="${ui.min == null ? "" : ui.min}">
      <span>–</span><input class="mk-in grow" id="mk-pmax" type="number" min="0" inputmode="decimal" placeholder="${esc(L("Max", "最高", "最高"))}" value="${ui.max == null ? "" : ui.max}"></div>`,
      `<button type="button" class="mk-btn" id="mk-pclr">${esc(L("Clear", "清除", "清除"))}</button><button type="button" class="mk-btn pri" id="mk-pok">${esc(L("Apply", "套用", "套用"))}</button>`);
    const num = (id) => { const v = sh.querySelector(id).value; return v === "" ? null : Math.max(0, Number(v)); };
    sh.querySelector("#mk-pok").onclick = () => { ui.min = num("#mk-pmin"); ui.max = num("#mk-pmax"); sh.done(); paintFilters(); loadFeed(); };
    sh.querySelector("#mk-pclr").onclick = () => { ui.min = ui.max = null; sh.done(); paintFilters(); loadFeed(); };
  };
}
function feedQuery(after) {
  return Object.assign({
    side: "offer", kind: "goods", q: [ui.q, ui.cat].filter(Boolean).join(" ") || undefined,
    sort: ui.sort, cond: ui.cond || undefined, min: ui.min == null ? undefined : ui.min, max: ui.max == null ? undefined : ui.max, stock: ui.stock || undefined, limit: 40, after,
  }, LT.Place.query(ui.place));
}
let feedSeq = 0;
async function loadFeed(more) {
  const grid = $("#mk-grid"), moreEl = $("#mk-more");
  if (!grid) return;
  const seq = ++feedSeq;
  $("#mk-ferr").textContent = "";
  if (!more) { grid.innerHTML = skel(6); moreEl.innerHTML = ""; }
  try {
    await placeReady;
    const r = await call("feed", feedQuery(more ? ui.next : undefined));
    if (seq !== feedSeq) return;
    ui.feed = more ? ui.feed.concat(r.items) : r.items;
    ui.next = r.next;
    paintGrid();
  } catch (e) {
    if (seq !== feedSeq) return;
    grid.innerHTML = `<div class="mk-empty"><b>${esc(L("Could not load", "載入失敗", "载入失败"))}</b>${esc(errText(e))}<div style="margin-top:10px"><button type="button" class="mk-btn sm" data-retry>${esc(T.retry)}</button></div></div>`;
    grid.querySelector("[data-retry]").onclick = () => loadFeed();
  }
}
function paintGrid() {
  const grid = $("#mk-grid"), moreEl = $("#mk-more");
  if (!grid) return;
  const filtered = ui.q || ui.cat || ui.cond || ui.stock || ui.min != null || ui.max != null || ui.place.name || ui.place.km;
  grid.innerHTML = ui.feed.map(cardHtml).join("") || empty(filtered ? L("Nothing matches", "沒有相符的貨品", "没有相符的货品") : L("No goods here yet", "這裡還沒有貨品", "这里还没有货品"),
    filtered ? L("Try fewer filters or other words.", "試試減少篩選或換個字眼。", "试试减少筛选或换个字眼。") : L("Be the first to list something.", "成為第一個上架的人。", "成为第一个上架的人。"),
    `<div style="margin-top:12px"><button type="button" class="mk-btn pri sm" data-go-sell>${ico("plus", 14)}${esc(T.sell)}</button></div>`);
  moreEl.innerHTML = ui.next != null ? `<button type="button" class="mk-btn sm" data-more>${esc(L("Load more", "載入更多", "载入更多"))}</button>` : "";
  bindOpen(grid);
  const g = grid.querySelector("[data-go-sell]");
  if (g) g.onclick = () => go("sell");
  const m = moreEl.querySelector("[data-more]");
  if (m) m.onclick = () => loadFeed(true);
  warmSocial(ui.feed.map((c) => c.author));
}

// ---- listing: carousel, variants, options, quantity, buy ------------------------------------
async function openListing(key) {
  const pg = page("");
  try {
    const c = await call("get", { key });
    ui.full.set(c.key, c);
    if (c.cat) bump(c.cat, 0.3);
    if (c.side === "ask") return rfqPage(pg, c);
    if (c.menu) { pg.close(); return openStore(c.author, c); }
    const sec = (c.sections || [])[0];
    if (!sec || !sec.items[0]) throw new Error(L("This listing has no goods", "此刊登沒有貨品", "此刊登没有货品"));
    itemPage(pg, c, sec, sec.items[0]);
  } catch (e) { pg.bd.innerHTML = empty(L("Not available", "無法顯示", "无法显示"), errText(e)); }
}
function skuIdOf(axes, opts) { return axes.map((a) => opts[a.name]).join(" / "); }
function itemPage(pg, offer, sec, item) {
  const axes = item.axes || [];
  const skus = (item.skus || []).filter((x) => !x.off);
  const usable = (x) => x.stock == null || x.stock > 0;
  const first = skus.find(usable) || skus[0];
  const st = { sel: Object.assign({}, first ? first.opts : {}), picks: new Set(), qty: Math.max(1, item.moq || 1), q: null };
  for (const g of item.groups || []) if (g.min >= 1 && g.max === 1 && g.opts[0]) st.picks.add(g.id + ":" + g.opts[0].id);
  const photos = (item.img ? [item.img] : []).concat(offer.photos || []).filter((x, i, a) => a.indexOf(x) === i);
  const own = offer.mine;
  pg.setTitle(offer.menu ? nameOf(offer.author) : item.name || offer.title);
  const sku = () => axes.length && axes.every((a) => st.sel[a.name]) ? (item.skus || []).find((x) => x.id === skuIdOf(axes, st.sel)) : null;
  const line = () => { const s = sku(); return { section: sec.id, item: item.id, sku: s ? s.id : undefined, qty: st.qty, picks: [...st.picks] }; };
  const has = (axis, v) => skus.some((x) => x.opts[axis] === v && usable(x) && axes.every((a) => a.name === axis || !st.sel[a.name] || x.opts[a.name] === st.sel[a.name]));
  const unitDiff = () => { const s = sku(); return s && s.price != null && item.price != null ? s.price - item.price : 0; };
  const groupHtml = (groups, prefix) => (groups || []).map((g) => `<div class="mk-grp"><b>${esc(g.label || "")}<small>${g.min ? esc(L("required", "必選", "必选")) : esc(L("optional", "可選", "可选"))}${g.max > 1 ? " · ≤" + g.max : ""}</small></b>
    <div class="mk-chips">${g.opts.map((o) => { const p = prefix + g.id + ":" + o.id; return `<button type="button" class="mk-chip${st.picks.has(p) ? " on" : ""}" data-pick="${esc(p)}" data-one="${g.max === 1 ? 1 : 0}">${esc(o.label)}${o.delta ? ` <small>${o.delta > 0 ? "+" : ""}${esc(money(sec.cur, o.delta))}</small>` : ""}</button>`; }).join("")}</div>
    ${g.opts.filter((o) => o.groups && st.picks.has(prefix + g.id + ":" + o.id)).map((o) => `<div class="sub">${groupHtml(o.groups, prefix + g.id + ":" + o.id + ">")}</div>`).join("")}</div>`).join("");
  pg.bd.innerHTML = `<div class="mk-item"><div>${photos.length ? `<div class="mk-car-n"><div class="mk-car" id="mk-car">${photos.map((p) => `<img alt="" src="${esc(p)}">`).join("")}</div>${photos.length > 1 ? `<span id="mk-carn">1/${photos.length}</span>` : ""}</div>`
      : `<div class="mk-car"><div class="mk-ph" style="--h:${hue(item.name)}">${ico("tag", 64)}</div></div>`}</div>
    <div class="mk-pad"><div class="mk-bigpr" id="mk-ip"></div><div class="mk-name">${esc(item.name || offer.title)}</div>
      <div class="mk-chips">${[offer.cond ? `<span class="mk-tag${offer.cond === "new" ? " ok" : ""}">${esc(condLabel(offer.cond))}</span>` : "", offer.brand ? `<span class="mk-tag">${esc(offer.brand)}</span>` : "",
        offer.cat ? `<span class="mk-tag">${esc(catLabel(offer.cat))}</span>` : "", item.lead ? `<span class="mk-tag">${esc(Lf("Ships in {n} days", { n: item.lead }, "{n} 天內發貨", "{n} 天内发货"))}</span>` : "",
        item.moq > 1 ? `<span class="mk-tag warn">${esc(L("Min. order ", "最少訂購 ", "最少订购 ")) + item.moq}</span>` : ""].join("")}</div><span id="mk-by">${byHtml(sec.by)}</span>
      <div id="mk-iv"></div>
      <div class="mk-f"><b>${esc(L("Quantity", "數量", "数量"))}${item.unit ? " · " + esc(item.unit) : ""}</b><div class="mk-line"><span class="mk-qty"><button type="button" data-q="-1" aria-label="less">${ico("minus", 16)}</button><input id="mk-qn" type="number" inputmode="numeric" min="1" value="${st.qty}"><button type="button" data-q="1" aria-label="more">${ico("plus", 16)}</button></span><span id="mk-left" class="mk-tag"></span></div>
        <div class="mk-tiers" id="mk-tiers"></div></div>
      <div class="mk-err" id="mk-ie"></div>
      ${own ? "" : `<button type="button" class="mk-link" data-rfq>${ico("doc", 14)} ${esc(L("Need a custom or bulk order? Request a quote", "需要訂製或大量訂購？索取報價", "需要订制或大量订购？索取报价"))}</button>`}
      ${item.desc || (!offer.menu && offer.text) ? `<div class="mk-desc">${esc(item.desc || offer.text)}</div>` : ""}
      <button type="button" class="mk-seller" data-store>${av(offer.author, 40)}<span class="nm"><b data-nm="${esc(offer.author.pub)}">${esc(nameOf(offer.author))}</b><small>${offer.rep && offer.rep.n ? `★ ${offer.rep.avg} (${offer.rep.n}) · ` : ""}${esc(L("Visit store", "進入商店", "进入商店"))} ›</small></span></button>
    </div></div>`;
  warmSocial(sec.by ? [offer.author, sec.by] : [offer.author]);
  if (offer.menu && offer.author && offer.author.tid && sec.id) {
    kernel.call("key.whose", { path: ["profile", offer.author.tid, offer.author.pub, "shop", sec.id] }).then((w) => {
      const slot = pg.bd.querySelector("#mk-by");
      if (!slot || !pg.isConnected) return;
      const by = w && w.by ? { pub: w.by, tid: w.byTid || "" } : null;
      slot.innerHTML = byHtml(by);
      if (by) warmSocial([by]);
    }).catch(() => {});
  }
  const car = pg.bd.querySelector("#mk-car");
  if (car && photos.length > 1) car.onscroll = () => { const n = pg.bd.querySelector("#mk-carn"); if (n) n.textContent = (Math.round(car.scrollLeft / car.clientWidth) + 1) + "/" + photos.length; };
  pg.bd.querySelector("[data-store]").onclick = () => openStore(offer.author, offer.menu ? offer : null);
  const rq = pg.bd.querySelector("[data-rfq]");
  if (rq) rq.onclick = () => rfqSheet(offer, item, st);
  const qn = pg.bd.querySelector("#mk-qn");
  qn.onchange = () => { st.qty = Math.max(1, Math.floor(Number(qn.value) || 1)); draw(true); };
  for (const b of pg.bd.querySelectorAll("[data-q]")) b.onclick = () => { st.qty = Math.max(1, st.qty + Number(b.dataset.q)); qn.value = st.qty; draw(true); };
  pg.ft.hidden = false;
  if (own) {
    pg.ft.innerHTML = `<button type="button" class="mk-btn" data-chats>${ico("chat", 16)}${esc(L("Questions", "查詢", "查询"))}</button>${offer.menu ? "" : `<button type="button" class="mk-btn" data-edit>${esc(T.edit)}</button>`}<button type="button" class="mk-btn" data-close>${esc(T.close)}</button>`;
    pg.ft.querySelector("[data-chats]").onclick = () => chatSheet(offer);
    const ed = pg.ft.querySelector("[data-edit]");
    if (ed) ed.onclick = () => { pg.close(); editListing(offer); };
    pg.ft.querySelector("[data-close]").onclick = async () => { if (await closeListing(offer)) pg.close(); };
  } else {
    pg.ft.innerHTML = `<button type="button" class="mk-btn" data-chat aria-label="${esc(T.chat)}" style="flex:none;width:48px">${ico("chat", 18)}</button>
      <button type="button" class="mk-btn" data-offer>${esc(T.offer)}</button><button type="button" class="mk-btn pri" data-buy>${esc(item.quote ? T.rfq : T.buy)}</button>`;
    pg.ft.querySelector("[data-chat]").onclick = () => chatSheet(offer);
    pg.ft.querySelector("[data-offer]").onclick = () => offerSheet(offer, sec, item, line(), st.q);
    pg.ft.querySelector("[data-buy]").onclick = () => item.quote ? rfqSheet(offer, item, st) : checkout(offer, sec, item, line(), st.q);
  }
  let seq = 0;
  // A quantity change leaves the pickers alone: a blur redraw would eat the tap that caused it.
  const draw = async (qtyOnly) => {
    const box = pg.bd.querySelector("#mk-iv");
    if (!box) return;
    if (!qtyOnly) paintPickers(box);
    await reprice();
  };
  const paintPickers = (box) => {
    box.innerHTML = axes.map((a) => `<div class="mk-ax"><b>${esc(a.name)}<small>${esc(st.sel[a.name] || "")}</small></b><div class="mk-chips">${a.values.map((v) =>
      `<button type="button" class="mk-chip${st.sel[a.name] === v ? " on" : ""}${has(a.name, v) ? "" : " na"}" data-ax="${esc(a.name)}" data-v="${esc(v)}">${esc(v)}</button>`).join("")}</div></div>`).join("") + groupHtml(item.groups, "");
    for (const b of box.querySelectorAll("[data-ax]")) b.onclick = () => { st.sel[b.dataset.ax] = st.sel[b.dataset.ax] === b.dataset.v ? "" : b.dataset.v; draw(); };
    for (const b of box.querySelectorAll("[data-pick]")) b.onclick = () => {
      const p = b.dataset.pick;
      if (st.picks.has(p)) { for (const x of [...st.picks]) if (x === p || x.startsWith(p + ">")) st.picks.delete(x); }
      else {
        if (b.dataset.one === "1") {
          const base = p.slice(0, p.lastIndexOf(":") + 1);
          for (const x of [...st.picks]) if (x.startsWith(base) && !x.slice(base.length).includes(">")) st.picks.delete(x);
        }
        st.picks.add(p);
      }
      draw();
    };
  };
  const reprice = async () => {
    const s = sku();
    const left = axes.length ? (s ? s.stock : null) : item.stock;
    const lt = pg.bd.querySelector("#mk-left");
    lt.className = "mk-tag" + (left === 0 ? " bad" : left != null && left <= 5 ? " warn" : "");
    lt.textContent = left == null ? "" : left === 0 ? T.sold : left + " " + T.left;
    lt.hidden = left == null;
    const tiers = item.tiers || [];
    const diff = unitDiff();
    const total = st.qty;
    pg.bd.querySelector("#mk-tiers").innerHTML = tiers.length ? [{ min: Math.max(1, item.moq || 1), price: item.price }].concat(tiers).map((t, i, all) => {
      const hi = all[i + 1] ? all[i + 1].min - 1 : null;
      const on = total >= t.min && (hi == null || total <= hi);
      return `<span class="${on ? "on" : ""}">${t.min}${hi == null ? "+" : hi > t.min ? "–" + hi : ""} · ${esc(money(sec.cur, (t.price || 0) + diff))}</span>`;
    }).join("") : "";
    const my = ++seq;
    const q = await call("price", { sections: [sec], cart: [line()] }).catch((e) => ({ total: null, errors: [errText(e)], lines: [] }));
    if (my !== seq || !pg.isConnected) return;
    st.q = q;
    const each = q.lines[0] && st.qty > 1 && q.total != null ? ` <small>${esc(money(sec.cur, q.total / st.qty))} ${esc(L("each", "每件", "每件"))}</small>` : "";
    pg.bd.querySelector("#mk-ip").innerHTML = q.total != null ? esc(money(sec.cur, q.total)) + each : item.quote ? esc(T.quote) : priceHtml(offer);
    pg.bd.querySelector("#mk-ie").textContent = (q.errors || [])[0] || "";
    const buy = pg.ft.querySelector("[data-buy]");
    if (buy && !item.quote) { buy.disabled = !!(q.errors && q.errors.length); buy.textContent = T.buy + (q.total != null ? " · " + money(sec.cur, q.total) : ""); }
    const of = pg.ft.querySelector("[data-offer]");
    if (of) of.disabled = !!(q.errors && q.errors.some((x) => !/left|stock/.test(x)));
  };
  draw();
}
function linesHtml(q, cur) {
  return (q.lines || []).map((l) => `<div class="mk-sum"><span>${l.qty}× ${esc(l.name)}${l.sku ? " · " + esc(l.sku) : ""}${l.picks && l.picks.length ? ` <small style="color:var(--lt-muted)">${esc(l.picks.join(" · "))}</small>` : ""}</span><b>${esc(money(cur, l.sum))}</b></div>`).join("");
}
function checkout(offer, sec, item, line, q) {
  if (!q || q.errors.length) return;
  const sh = sheet(esc(T.buy), `${linesHtml(q, sec.cur)}<div class="mk-sum tot"><span>${esc(L("Total", "合共", "合共"))}</span><b>${esc(money(sec.cur, q.total))}</b></div>
    <div class="mk-f"><b>${esc(L("Delivery or pick-up", "送貨或自取", "送货或自取"))}</b><textarea class="mk-in" id="mk-cn" rows="2" placeholder="${esc(L("Address, time, how to reach you — only the seller sees it", "地址、時間、聯絡方式 — 只有賣家看到", "地址、时间、联络方式 — 只有卖家看到"))}"></textarea></div><div class="mk-err" id="mk-ce"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-cok">${esc(L("Place order", "落單", "下单"))}</button>`);
  sh.querySelector("#mk-cok").onclick = async (e) => {
    e.target.disabled = true;
    try {
      await call("bid", { re: offer.key, cart: [line], note: sh.querySelector("#mk-cn").value.trim(), title: item.name || offer.title });
      bump(offer.cat, 3);
      closeAll();
      toast(L("Ordered — waiting for the seller", "已落單 — 等候賣家確認", "已下单 — 等候卖家确认"));
      ui.ord = "buying";
      go("orders", true);
    } catch (x) { sh.querySelector("#mk-ce").textContent = errText(x); e.target.disabled = false; }
  };
}
function offerSheet(offer, sec, item, line, q) {
  const list = q && q.total != null ? q.total : null;
  const sh = sheet(esc(T.offer), `${q ? linesHtml(q, sec.cur) : ""}<div class="mk-f"><b>${esc(L("Your price", "你的出價", "你的出价"))}${list != null ? ` · ${esc(L("listed", "標價", "标价"))} ${esc(money(sec.cur, list))}` : ""}</b>
      <input class="mk-in" id="mk-op" type="number" min="0" inputmode="decimal" value="${list != null ? Math.round(list * 0.9) : ""}"></div>
    <div class="mk-f"><b>${esc(L("Message", "訊息", "讯息"))}</b><input class="mk-in" id="mk-ot" placeholder="${esc(L("Optional", "可留空", "可留空"))}"></div><div class="mk-err" id="mk-oe"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-ook">${esc(L("Send offer", "送出出價", "送出出价"))}</button>`);
  sh.querySelector("#mk-ook").onclick = async (e) => {
    const amt = Number(sh.querySelector("#mk-op").value);
    if (!(amt > 0)) { sh.querySelector("#mk-oe").textContent = L("Name a price", "請輸入價錢", "请输入价钱"); return; }
    e.target.disabled = true;
    try {
      await call("bid", { re: offer.key, cart: q && !q.errors.length ? [line] : undefined, price: { amt, cur: sec.cur, flex: 0 }, text: sh.querySelector("#mk-ot").value.trim(), title: item.name || offer.title });
      closeAll();
      toast(L("Offer sent", "已出價", "已出价"));
      ui.ord = "buying";
      go("orders", true);
    } catch (x) { sh.querySelector("#mk-oe").textContent = errText(x); e.target.disabled = false; }
  };
}
function rfqSheet(offer, item, st) {
  const spec = [item.name, ...Object.entries((st && st.sel) || {}).filter(([, v]) => v).map(([k, v]) => k + ": " + v)].join("\n");
  const cur = (offer.sections && offer.sections[0] && offer.sections[0].cur) || (offer.menu && offer.menu[0] && offer.menu[0].cur) || curOf(offer);
  const sh = sheet(esc(T.rfq), `<div class="mk-f"><b>${esc(L("What you need", "你的需要", "你的需要"))}</b><textarea class="mk-in" id="mk-rs" rows="4">${esc(spec)}</textarea></div>
    <div class="mk-line"><label class="mk-f grow"><b>${esc(L("Quantity", "數量", "数量"))}</b><input class="mk-in" id="mk-rq" type="number" min="1" inputmode="numeric" value="${(st && st.qty) || 100}"></label>
      <label class="mk-f grow"><b>${esc(L("Target total", "目標總價", "目标总价"))} (${esc(cur)})</b><input class="mk-in" id="mk-rp" type="number" min="0" inputmode="decimal" placeholder="${esc(L("Optional", "可留空", "可留空"))}"></label></div><div class="mk-err" id="mk-re"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-rok">${esc(T.send)}</button>`);
  sh.querySelector("#mk-rok").onclick = async (e) => {
    const text = sh.querySelector("#mk-rs").value.trim();
    if (!text) { sh.querySelector("#mk-re").textContent = L("Say what you need", "請描述需要", "请描述需要"); return; }
    const amt = Number(sh.querySelector("#mk-rp").value);
    e.target.disabled = true;
    try {
      await call("post", { side: "ask", kind: "goods", title: L("Quote: ", "報價：", "报价：") + (item.name || offer.title), text, qty: Math.max(1, Math.floor(Number(sh.querySelector("#mk-rq").value) || 1)),
        price: amt > 0 ? { amt, cur, flex: 0.2 } : undefined, re: offer.path, cat: offer.cat, ttl: 14 * 86400000 });
      closeAll();
      toast(L("Request sent to the seller", "已向賣家索取報價", "已向卖家索取报价"));
      ui.ord = "buying";
      go("orders", true);
    } catch (x) { sh.querySelector("#mk-re").textContent = errText(x); e.target.disabled = false; }
  };
}
/** Questions before a deal: one thread with the seller, or — on my own listing — every asker. */
function chatSheet(offer, peer0) {
  let peer = peer0 || null;
  const sh = sheet(`${ico("chat", 18)} ${esc(offer.title)}`, `<div id="mk-chat"><div class="mk-empty">${esc(T.loading)}</div></div>`,
    `<input class="mk-in" id="mk-say" style="flex:1" placeholder="${esc(L("Ask about this item", "查詢此貨品", "查询此货品"))}" enterkeyhint="send"><button type="button" class="mk-btn pri" style="flex:none" id="mk-say-go">${esc(T.send)}</button>`);
  const box = sh.querySelector("#mk-chat"), inp = sh.querySelector("#mk-say");
  const draw = async () => {
    const threads = await call("chats", { key: offer.key }).catch((e) => { box.innerHTML = `<div class="mk-err">${esc(errText(e))}</div>`; return null; });
    if (!threads || !sh.isConnected) return;
    const mineOwn = offer.mine;
    if (mineOwn && !peer) {
      sh.querySelector(".mk-sheet-ft").hidden = true;
      box.innerHTML = threads.map((t) => `<button type="button" class="mk-li" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left" data-peer="${esc(t.peer.pub)}">${av(t.peer, 36)}<span class="nm"><b data-nm="${esc(t.peer.pub)}">${esc(nameOf(t.peer))}</b><small>${esc((t.msgs[t.msgs.length - 1] || {}).text || "")}</small></span></button>`).join("")
        || empty(L("No questions yet", "未有查詢", "未有查询"), "");
      warmSocial(threads.map((t) => t.peer));
      for (const b of box.querySelectorAll("[data-peer]")) b.onclick = () => { peer = threads.find((t) => t.peer.pub === b.dataset.peer).peer; draw(); };
      return;
    }
    sh.querySelector(".mk-sheet-ft").hidden = false;
    const t = mineOwn ? threads.find((x) => x.peer.pub === peer.pub) : threads[0];
    const msgs = (t && t.msgs) || [];
    box.innerHTML = `<div class="mk-msgs">${msgs.map((m) => `<div class="mk-msg${m.me ? " me" : ""}">${esc(m.text)}</div>`).join("") || `<div class="mk-empty">${esc(L("Ask the seller anything", "向賣家查詢任何事", "向卖家查询任何事"))}</div>`}</div>`;
    const bd = sh.querySelector(".mk-sheet-bd");
    bd.scrollTop = bd.scrollHeight;
  };
  const send = async () => {
    const text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    try { await call("chat", { key: offer.key, text, to: peer || undefined }); draw(); } catch (e) { toast(errText(e)); inp.value = text; }
  };
  sh.querySelector("#mk-say-go").onclick = send;
  inp.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } };
  const t = setInterval(() => { if (!sh.isConnected) return clearInterval(t); draw(); }, 5000);
  draw();
}
function rfqPage(pg, c) {
  pg.setTitle(c.title);
  pg.bd.innerHTML = `<div class="mk-pad"><div class="mk-box" style="margin:0"><div class="hd">${av(c.author, 36)}<span class="nm"><b data-nm="${esc(c.author.pub)}">${esc(nameOf(c.author))}</b><small>${esc(ago(c.ts))}</small></span></div>
    <div class="mk-desc">${esc(c.text)}</div><div class="mk-chips">${c.qty ? `<span class="mk-tag">× ${c.qty}</span>` : ""}${c.price ? `<span class="mk-tag ok">${esc(L("target", "目標", "目标"))} ${esc(money(c.price.cur, c.price.amt))}</span>` : ""}</div></div></div>`;
  warmSocial([c.author]);
  if (c.mine) return;
  pg.ft.hidden = false;
  pg.ft.innerHTML = `<button type="button" class="mk-btn pri" data-q>${esc(L("Send quote", "發出報價", "发出报价"))}</button>`;
  pg.ft.querySelector("[data-q]").onclick = () => quoteSheet(c);
}
function quoteSheet(c, done) {
  const cur = (c.price && c.price.cur) || "HKD";
  const sh = sheet(esc(L("Quote", "報價", "报价")) + " · " + esc(c.title), `<div class="mk-desc" style="color:var(--lt-muted)">${esc(c.text)}${c.qty ? " · × " + c.qty : ""}</div>
    <div class="mk-line"><label class="mk-f grow"><b>${esc(L("Total price", "總價", "总价"))} (${esc(cur)})</b><input class="mk-in" id="mk-qp" type="number" min="0" inputmode="decimal" value="${c.price ? c.price.amt : ""}"></label>
      <label class="mk-f grow"><b>${esc(L("Lead time (days)", "交貨期（天）", "交货期（天）"))}</b><input class="mk-in" id="mk-ql" type="number" min="0" inputmode="numeric" value="7"></label></div>
    <div class="mk-f"><b>${esc(L("Note", "備註", "备注"))}</b><textarea class="mk-in" id="mk-qt" rows="3" placeholder="${esc(L("Material, finish, what is included", "物料、做工、包含甚麼", "物料、做工、包含什么"))}"></textarea></div><div class="mk-err" id="mk-qe"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-qok">${esc(L("Send quote", "發出報價", "发出报价"))}</button>`);
  sh.querySelector("#mk-qok").onclick = async (e) => {
    const amt = Number(sh.querySelector("#mk-qp").value);
    if (!(amt > 0)) { sh.querySelector("#mk-qe").textContent = L("Name a price", "請輸入價錢", "请输入价钱"); return; }
    e.target.disabled = true;
    try {
      await call("bid", { re: c.key, price: { amt, cur, flex: 0 }, lead: Math.max(0, Number(sh.querySelector("#mk-ql").value) || 0), text: sh.querySelector("#mk-qt").value.trim() || L("Quote", "報價", "报价") });
      sh.done();
      toast(L("Quote sent", "已發出報價", "已发出报价"));
      if (done) done(); else closeAll();
    } catch (x) { sh.querySelector("#mk-qe").textContent = errText(x); e.target.disabled = false; }
  };
}

// ---- storefront ---------------------------------------------------------------------------
async function openStore(author, storeOffer) {
  const pg = page(esc(nameOf(author)));
  try {
    const [s, feed, check] = await Promise.all([
      socialOf(author.tid, author.pub),
      call("feed", { by: author.pub, kind: "goods", side: "offer", sort: "new", limit: 100 }).catch(() => ({ items: [] })),
      author.pub === ME ? null : kernel.call("key.check", { pub: author.pub, need: { role: VERIFY } }).catch(() => null),
    ]);
    const store = storeOffer || await (async () => { const m = feed.items.find((c) => c.menu); return m ? call("get", { key: m.key }) : null; })();
    const listings = feed.items.filter((c) => !c.menu);
    pg.setTitle(s.name || author.tid);
    const sections = (store && store.menu) || [];
    const st = { q: "", sec: "" };
    pg.bd.innerHTML = `<div class="mk-sf">${av(author, 60)}<div class="nm"><b>${esc(s.name || author.tid)}</b><small>${esc(s.about || author.tid)}</small>
        <div class="mk-chips" style="margin-top:6px">${check && check.ok ? `<span class="mk-tag ok">${ico("shield", 12)} ${esc(L("Verified", "已認證", "已认证"))} ${esc(check.role)}${check.path && check.path[1] ? " · " + esc(check.path[1]) : ""}</span>` : ""}
          ${store && store.rep && store.rep.n ? `<span class="mk-tag">★ ${store.rep.avg} (${store.rep.n})</span>` : ""}${author.pub === ME ? `<span class="mk-tag">${esc(L("Your storefront, as buyers see it", "買家看到的你的商店", "买家看到的你的商店"))}</span>` : ""}</div></div></div>
      <div class="mk-row"><label class="mk-search" style="flex:1">${ico("search", 16)}<input id="mk-sq" type="search" placeholder="${esc(L("Search this store", "搜尋此商店", "搜索此商店"))}"></label></div>
      ${sections.length > 1 ? `<div class="mk-row" id="mk-secs"></div>` : ""}<div class="mk-grid" id="mk-sg"></div>`;
    warmSocial([author]);
    const secs = pg.bd.querySelector("#mk-secs");
    let byMap = new Map(), byIds = "", seq = 0;
    const draw = async () => {
      const n = ++seq;
      const ids = sections.map((x) => x.id).join("\n");
      if (ids !== byIds) { byIds = ids; byMap = await whoseBy(author, sections.map((x) => x.id)); }
      if (n !== seq || !pg.isConnected) return;
      const q = st.q.toLowerCase();
      const hit = (t) => !q || String(t || "").toLowerCase().includes(q);
      if (secs) {
        secs.innerHTML = [["", L("All", "全部", "全部")]].concat(sections.map((x) => [x.id, x.title])).map(([id, t]) => `<button type="button" class="mk-pill${st.sec === id ? " on" : ""}" data-sec="${esc(id)}">${esc(t)}</button>`).join("");
        for (const b of secs.querySelectorAll("[data-sec]")) b.onclick = () => { st.sec = b.dataset.sec; draw(); };
      }
      const hand = (x) => byMap.get(x.id) || x.by;
      const items = sections.filter((x) => !st.sec || x.id === st.sec).flatMap((x) => x.items.filter((it) => !it.off && (hit(it.name) || hit(it.desc))).map((it) => ({ x, it })));
      const cards = items.map(({ x, it }) => {
        const skus = (it.skus || []).filter((k) => !k.off);
        const ps = skus.map((k) => (k.price != null ? k.price : it.price)).filter((p) => p != null);
        const lo = ps.length ? Math.min(...ps) : it.price, hi = ps.length ? Math.max(...ps) : it.price;
        const left = skus.length ? skus.reduce((n, k) => (k.stock == null ? n : (n || 0) + k.stock), null) : it.stock;
        return `<button type="button" class="mk-card" data-item="${esc(x.id)}|${esc(it.id)}"><div class="mk-ph" style="--h:${hue(it.name)}">${it.img ? `<img alt="" loading="lazy" src="${esc(it.img)}">` : ico("tag", 36)}${left === 0 ? `<span class="mk-badge bad">${esc(T.sold)}</span>` : left != null && left <= 5 ? `<span class="mk-badge warn">${left} ${esc(T.left)}</span>` : ""}</div>
          <div class="mk-cb"><div class="pr">${it.quote ? esc(T.quote) : esc(money(x.cur, lo)) + (hi > lo ? ` <small>${esc(T.from)}</small>` : "")}</div><div class="t">${esc(it.name)}</div>${skus.length ? `<div class="mk-by"><span>${skus.length} ${esc(L("options", "款式", "款式"))}</span></div>` : ""}${byHtml(hand(x))}</div></button>`;
      }).concat(st.sec ? [] : listings.filter((c) => hit(c.title) || hit(c.text)).map(cardHtml));
      const grid = pg.bd.querySelector("#mk-sg");
      if (!grid) return;
      grid.innerHTML = cards.join("") || empty(q ? L("Nothing matches", "沒有相符的貨品", "没有相符的货品") : L("Nothing listed yet", "暫未上架貨品", "暂未上架货品"), "");
      warmSocial(sections.map(hand).filter(Boolean));
      bindOpen(grid);
      for (const b of grid.querySelectorAll("[data-item]")) b.onclick = () => {
        const [sid, iid] = b.dataset.item.split("|");
        const sec = sections.find((x) => x.id === sid);
        itemPage(page(""), store, sec, sec.items.find((x) => x.id === iid));
      };
    };
    pg.bd.querySelector("#mk-sq").oninput = (e) => { st.q = e.target.value.trim(); draw(); };
    draw();
    if (!store) return;
    let t = 0;
    const off = kernel.on("market", (ev) => {
      if (!pg.isConnected) { off(); return; }
      if (!((ev && ev.changes) || []).some((x) => x.t === "shop" && (!x.key || x.key.includes(author.pub)))) return;
      clearTimeout(t);
      t = setTimeout(async () => {
        const fresh = await call("get", { key: store.key }).catch(() => null);
        if (!fresh || !fresh.menu || !pg.isConnected) return;
        sections.splice(0, sections.length, ...fresh.menu);
        store.menu = fresh.menu;
        byIds = "";
        draw();
      }, 300);
    });
  } catch (e) { pg.bd.innerHTML = empty(L("Store unavailable", "無法開啟商店", "无法开启商店"), errText(e)); }
}

// ---- sell: a quick listing, or the catalog -------------------------------------------------
function newDraft() { return { key: "", title: "", text: "", price: "", cur: (USUAL["price.cur"] || [])[0] || homeCur(), cond: (USUAL.cond || [])[0] || "used", cat: (USUAL.cat || [])[0] || "", photos: [], stock: 1, near: false, at: null }; }
function paintSell() {
  const el = tabEl("sell");
  el.innerHTML = `<div class="mk-top"><div class="mk-hd"><div class="mk-title">${esc(T.sell)}</div></div></div>
    <div class="mk-seg"><button type="button" data-mode="quick" class="${ui.sell === "quick" ? "on" : ""}">${esc(L("Quick listing", "快速刊登", "快速刊登"))}</button><button type="button" data-mode="catalog" class="${ui.sell === "catalog" ? "on" : ""}">${esc(L("Catalog", "產品目錄", "产品目录"))}</button></div>
    <div id="mk-sell"></div>`;
  for (const b of el.querySelectorAll("[data-mode]")) b.onclick = () => { ui.sell = b.dataset.mode; paintSell(); };
  if (ui.sell === "quick") paintQuick(el.querySelector("#mk-sell"));
  else paintCatalog(el.querySelector("#mk-sell"));
}
function paintQuick(box) {
  const d = ui.draft || (ui.draft = newDraft());
  box.innerHTML = `<div class="mk-box mk-form">
    ${d.key ? `<div class="mk-line" style="margin-bottom:6px"><span class="mk-tag warn">${esc(L("Editing", "編輯中", "编辑中"))}</span><span class="grow"></span><button type="button" class="mk-link" data-new>${esc(L("Start a new listing", "改為新刊登", "改为新刊登"))}</button></div>` : ""}
    <div class="mk-f"><b>${esc(L("Photos", "相片", "相片"))} · ${d.photos.length}/6</b><div class="mk-photos" id="mk-ph">${d.photos.map((p, i) => `<div class="p"><img alt="" src="${esc(p)}"><button type="button" data-rmph="${i}" aria-label="remove">${ico("x", 12)}</button></div>`).join("")}
      ${d.photos.length < 6 ? `<label>${ico("camera", 22)}${esc(L("Add", "加入", "加入"))}<input type="file" accept="image/*" multiple id="mk-phin" hidden></label>` : ""}</div></div>
    <div class="mk-f"><b>${esc(L("Title", "標題", "标题"))}</b><input class="mk-in" id="mk-dt" maxlength="120" placeholder="${esc(L("e.g. iPhone 13, 128GB, blue", "例如：iPhone 13 128GB 藍色", "例如：iPhone 13 128GB 蓝色"))}" value="${esc(d.title)}"></div>
    <div class="mk-f"><b>${esc(T.price)}</b><div class="mk-line"><select class="mk-in" id="mk-dc" style="width:auto;flex:none">${myCurs(d.cur).map((c) => `<option${d.cur === c ? " selected" : ""}>${c}</option>`).join("")}</select><input class="mk-in grow" id="mk-dp" type="number" min="0" inputmode="decimal" value="${esc(d.price)}" placeholder="0"></div></div>
    <div class="mk-f"><b>${esc(T.cond)}</b><div class="mk-chips">${CONDS.map(([k, l]) => `<button type="button" class="mk-chip${d.cond === k ? " on" : ""}" data-cond="${k}">${esc(l)}</button>`).join("")}</div></div>
    <div class="mk-f"><b>${esc(L("Category", "類別", "类别"))}</b><div class="mk-chips" id="mk-dcat"></div></div>
    <div class="mk-f"><b>${esc(L("Description", "描述", "描述"))}</b><textarea class="mk-in" id="mk-dx" rows="4" placeholder="${esc(L("Condition, size, what is included, how to hand over", "狀況、尺寸、包括甚麼、如何交收", "状况、尺寸、包括什么、如何交收"))}">${esc(d.text)}</textarea></div>
    <div class="mk-line"><label class="mk-f grow"><b>${esc(L("How many", "數量", "数量"))}</b><input class="mk-in" id="mk-ds" type="number" min="0" inputmode="numeric" value="${esc(d.stock)}"></label>
      <div class="mk-f grow"><b>${esc(L("Where", "地點", "地点"))}</b><button type="button" class="mk-chip${d.near ? " on" : ""}" data-near>${ico(d.near ? "pin" : "globe", 14)}${esc(d.near ? (d.at && d.at.label) || L("Near me", "我附近", "我附近") : T.anywhere)}</button></div></div>
    <div class="mk-err" id="mk-de"></div>
    <div class="mk-line" style="margin-top:8px"><button type="button" class="mk-btn pri" id="mk-dgo">${esc(d.key ? T.save : T.post)}</button></div></div>`;
  const keep = () => {
    d.title = box.querySelector("#mk-dt").value;
    d.price = box.querySelector("#mk-dp").value;
    d.cur = box.querySelector("#mk-dc").value;
    d.text = box.querySelector("#mk-dx").value;
    d.stock = box.querySelector("#mk-ds").value;
  };
  const cats = async () => {
    const words = d.title.trim() ? await call("words", d.title).catch(() => []) : [];
    const top = await kernel.call("trend.top", { ns: CAT_NS, n: 10, seed: SEED_CATS }).catch(() => SEED_CATS.map(([token, label]) => ({ token, label })));
    const seen = new Set();
    const list = [d.cat].concat(USUAL.cat || [], top.map((t) => t.token), words.filter((w) => w.length > 2).slice(0, 3)).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    const el = box.querySelector("#mk-dcat");
    if (!el) return;
    el.innerHTML = list.map((t) => `<button type="button" class="mk-chip${d.cat === t ? " on" : ""}" data-cat="${esc(t)}">${esc(catLabel(t))}</button>`).join("")
      + `<button type="button" class="mk-chip" data-cat="+">${ico("plus", 13)}</button>`;
    for (const b of el.querySelectorAll("[data-cat]")) b.onclick = async () => {
      keep();
      let c = b.dataset.cat;
      if (c === "+") { c = String((await LT.ui.prompt(L("Category", "類別", "类别"), "")) || "").trim().slice(0, 40); if (!c) return; }
      d.cat = d.cat === c ? "" : c;
      cats();
    };
  };
  cats();
  let wt = 0;
  box.querySelector("#mk-dt").oninput = () => { clearTimeout(wt); wt = setTimeout(() => { keep(); cats(); }, 500); };
  for (const b of box.querySelectorAll("[data-cond]")) b.onclick = () => { keep(); d.cond = b.dataset.cond; paintQuick(box); };
  for (const b of box.querySelectorAll("[data-rmph]")) b.onclick = () => { keep(); d.photos.splice(+b.dataset.rmph, 1); paintQuick(box); };
  const nw = box.querySelector("[data-new]");
  if (nw) nw.onclick = () => { ui.draft = newDraft(); paintQuick(box); };
  const fin = box.querySelector("#mk-phin");
  if (fin) fin.onchange = async () => {
    keep();
    for (const f of [...(fin.files || [])].slice(0, 6 - d.photos.length)) { const u = await thumb(f).catch(() => ""); if (u) d.photos.push(u); }
    paintQuick(box);
  };
  box.querySelector("[data-near]").onclick = async () => {
    keep();
    if (d.near) { d.near = false; d.at = null; return paintQuick(box); }
    try {
      const g = await kernel.call("geo.once");
      // Listing inside the named place I browse carries that name, so the square learns it.
      const inName = ui.place.name && ui.place.at && LT.Place.match(ui.place, { at: g });
      d.at = Object.assign({ lat: g.lat, lng: g.lng }, g.city ? { city: g.city } : {}, inName ? { label: ui.place.name } : {});
      d.near = true;
      paintQuick(box);
    }
    catch (e) { box.querySelector("#mk-de").textContent = L("Location unavailable: ", "無法取得位置：", "无法取得位置：") + errText(e); }
  };
  box.querySelector("#mk-dgo").onclick = async (e) => {
    keep();
    const err = box.querySelector("#mk-de");
    const amt = Number(d.price);
    if (!d.title.trim()) { err.textContent = L("Give it a title", "請輸入標題", "请输入标题"); return; }
    if (d.price === "" || !(amt >= 0)) { err.textContent = L("Set a price", "請輸入價錢", "请输入价钱"); return; }
    e.target.disabled = true;
    const body = { side: "offer", kind: "goods", title: d.title.trim(), text: d.text.trim() || d.title.trim(), price: { amt, cur: d.cur, per: "once", flex: 0.1 }, cond: d.cond,
      cat: d.cat || undefined, photos: d.photos, stock: Math.max(0, Math.floor(Number(d.stock) || 0)), at: d.near ? d.at : undefined, r: d.near ? 15 : undefined, ttl: 30 * 86400000 };
    try {
      const c = d.key ? await call("edit", Object.assign({ key: d.key }, body)) : await call("post", body);
      forgetClosed(c.key); await learn();
      ui.draft = null;
      ui.mine = null;
      toast(d.key ? L("Saved", "已儲存", "已储存") : L("Listed", "已上架", "已上架"));
      stale("home", "store");
      paintSell();
      openListing(c.key);
    } catch (x) { err.textContent = errText(x); e.target.disabled = false; }
  };
}
function draftOf(c) {
  return { key: c.key || "", title: c.title || "", text: c.text === c.title ? "" : c.text || "", price: c.price ? c.price.amt : "", cur: (c.price && c.price.cur) || "HKD", cond: c.cond || "used", cat: c.cat || "",
    photos: (c.photos || []).slice(), stock: c.stock != null ? c.stock : c.left != null ? c.left : 1, near: !!c.at, at: c.at || null };
}
async function editListing(c) {
  ui.draft = draftOf(await call("get", { key: c.key }).catch(() => c));
  ui.sell = "quick";
  go("sell", true);
}
async function closeListing(c) {
  if (!(await LT.ui.confirm(L("Take this listing down?", "下架此刊登？", "下架此刊登？")))) return false;
  try {
    const full = await call("get", { key: c.key }).catch(() => c);
    await call("close", { key: c.key });
    if (!full.menu) {
      const keep = (pref("closed") || []).filter((x) => x.key !== c.key);
      keep.unshift(draftOf(full));
      pref("closed", keep.slice(0, 20));
    }
    ui.mine = null;
    stale("home", "store", "sell");
    toast(L("Taken down", "已下架", "已下架"));
    refreshStale();
    return true;
  } catch (e) { toast(errText(e)); return false; }
}
function forgetClosed(key) { pref("closed", (pref("closed") || []).filter((x) => x.key !== key)); }

// ---- catalog: sections, items with variants, SKU matrix, tiers, CSV ----------------------------
async function mine() { if (!ui.mine) ui.mine = await call("mine"); return ui.mine; }
async function paintCatalog(box) {
  box.innerHTML = `<div class="mk-box"><div class="mk-empty" style="padding:20px">${esc(T.loading)}</div></div>`;
  try {
    const [shop, list] = await Promise.all([call("shop", {}), mine()]);
    ui.shop = shop;
    const live = list.find((c) => c.menu && !c.expired);
    const count = shop.reduce((n, s) => n + s.items.length, 0);
    box.innerHTML = `<div class="mk-box"><div class="hd">${ico("store", 22)}<span class="nm"><b>${esc(live ? L("Your store is live", "你的商店已上架", "你的商店已上架") : L("Your store is not on Market yet", "你的商店尚未上架", "你的商店尚未上架"))}</b>
        <small>${count} ${esc(L("items", "件貨品", "件货品"))} · ${shop.length} ${esc(L("sections", "個分類", "个分类"))}${live ? " · " + esc(L("stock and prices update live", "庫存及價錢即時更新", "库存及价钱实时更新")) : ""}</small></span>
        ${live ? `<button type="button" class="mk-btn sm" data-view>${esc(L("View", "查看", "查看"))}</button><button type="button" class="mk-btn sm" data-shut>${esc(T.close)}</button>` : `<button type="button" class="mk-btn sm pri" data-openstore${count ? "" : " disabled"}>${esc(L("Open store", "開店", "开店"))}</button>`}</div></div>
      ${shop.map((s) => `<div class="mk-box"><div class="hd"><b>${esc(s.title)}</b>${s.gate ? `<span class="mk-tag">${esc(s.gate)}</span>` : ""}<button type="button" class="mk-btn sm" data-sec="${esc(s.id)}">${esc(T.edit)}</button></div>
        ${s.items.map((it) => itemRow(s, it)).join("") || `<div class="mk-warn">${esc(L("No items yet", "未有貨品", "未有货品"))}</div>`}</div>`).join("")}
      <div style="padding:0 12px"><button type="button" class="mk-btn" style="width:100%" data-newsec>${ico("plus", 16)}${esc(L("Add a section", "新增分類", "新增分类"))}</button></div>`;
    box.querySelector("[data-newsec]").onclick = () => editSection(null);
    for (const b of box.querySelectorAll("[data-sec]")) b.onclick = () => editSection(shop.find((s) => s.id === b.dataset.sec));
    const v = box.querySelector("[data-view]");
    if (v) v.onclick = () => openStore({ pub: ME, tid: kernel.id.traceid }, null);
    const sh = box.querySelector("[data-shut]");
    if (sh) sh.onclick = async () => { if (await closeListing(live)) paintSell(); };
    const op = box.querySelector("[data-openstore]");
    if (op) op.onclick = () => openStoreSheet();
  } catch (e) { box.innerHTML = `<div class="mk-box"><div class="mk-err">${esc(errText(e))}</div><button type="button" class="mk-btn sm" data-retry>${esc(T.retry)}</button></div>`; box.querySelector("[data-retry]").onclick = () => paintCatalog(box); }
}
function itemRow(s, it) {
  const skus = it.skus || [];
  const stock = skus.length ? skus.reduce((n, k) => (k.stock == null ? n : (n || 0) + k.stock), null) : it.stock;
  return `<div class="mk-li">${it.img ? `<img class="th" alt="" src="${esc(it.img)}">` : `<span class="th">${ico("tag", 18)}</span>`}<span class="nm"><b>${esc(it.name)}${it.off ? ` <span class="mk-tag">${esc(T.sold)}</span>` : ""}</b>
    <small>${it.quote ? esc(T.quote) : esc(money(s.cur, it.price || 0))}${skus.length ? " · " + skus.length + " SKU" : ""}${stock != null ? " · " + stock + " " + esc(T.left) : ""}${(it.tiers || []).length ? " · " + esc(L("volume prices", "批量價", "批量价")) : ""}</small></span></div>`;
}
async function openStoreSheet() {
  const me = await socialOf(kernel.id.traceid, ME);
  const sh = sheet(esc(L("Open your store", "開店", "开店")), `<div class="mk-f"><b>${esc(L("Store name", "店名", "店名"))}</b><input class="mk-in" id="mk-on" value="${esc(me.name || kernel.id.traceid)}"></div>
    <div class="mk-f"><b>${esc(L("What you sell", "你賣甚麼", "你卖什么"))}</b><textarea class="mk-in" id="mk-ot" rows="3"></textarea></div><div class="mk-err" id="mk-oe"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-ook">${esc(L("Open store", "開店", "开店"))}</button>`);
  sh.querySelector("#mk-ook").onclick = async (e) => {
    const title = sh.querySelector("#mk-on").value.trim();
    if (!title) { sh.querySelector("#mk-oe").textContent = L("Name your store", "請輸入店名", "请输入店名"); return; }
    e.target.disabled = true;
    try {
      await call("post", { side: "offer", kind: "goods", menu: true, title, text: sh.querySelector("#mk-ot").value.trim() || title, ttl: 30 * 86400000 });
      ui.mine = null;
      sh.done();
      toast(L("Your store is open", "已開店", "已开店"));
      stale("home", "store");
      paintSell();
    } catch (x) { sh.querySelector("#mk-oe").textContent = errText(x); e.target.disabled = false; }
  };
}
function editSection(sec0, of, saved) {
  const sec = JSON.parse(JSON.stringify(sec0 || { id: "", title: "", note: "", gate: "", cur: "HKD", items: [] }));
  delete sec.by;
  const sh = sheet(esc(sec0 ? sec0.title : L("New section", "新分類", "新分类")), `<div id="mk-se"></div>`,
    `${sec0 && !of ? `<button type="button" class="mk-btn sm" id="mk-se-del">${esc(T.del)}</button>` : ""}<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-se-ok">${esc(T.save)}</button>`);
  const box = sh.querySelector("#mk-se");
  const keep = () => { sec.title = box.querySelector("#mk-st").value; sec.cur = box.querySelector("#mk-sc").value; };
  const draw = () => {
    box.innerHTML = `<div class="mk-line"><input class="mk-in grow" id="mk-st" style="font-weight:700" placeholder="${esc(L("Section name, e.g. T-shirts", "分類名稱，例如 T 恤", "分类名称，例如 T 恤"))}" value="${esc(sec.title)}">
        <select class="mk-in" id="mk-sc" style="width:auto;flex:none">${CURS.map((c) => `<option${sec.cur === c ? " selected" : ""}>${c}</option>`).join("")}</select></div>
      <div style="margin:8px 0">${sec.items.map((it, i) => `<div class="mk-li">${it.img ? `<img class="th" alt="" src="${esc(it.img)}">` : `<span class="th">${ico("tag", 18)}</span>`}
        <span class="nm"><b>${esc(it.name || "—")}</b><small>${esc(money(sec.cur, it.price || 0))}${(it.skus || []).length ? " · " + it.skus.length + " SKU" : ""}${it.stock != null ? " · " + it.stock + " " + esc(T.left) : ""}</small></span>
        <button type="button" class="mk-btn sm" data-it="${i}">${esc(T.edit)}</button><button type="button" class="mk-x sm" data-rm="${i}" aria-label="remove">${ico("x", 12)}</button></div>`).join("") || `<div class="mk-warn">${esc(L("No items yet", "未有貨品", "未有货品"))}</div>`}</div>
      <button type="button" class="mk-btn" style="width:100%" data-add>${ico("plus", 16)}${esc(L("Add item", "新增貨品", "新增货品"))}</button>
      <details style="margin-top:12px"><summary style="cursor:pointer;font-weight:700;font-size:13px">${esc(L("Paste many at once (CSV)", "一次貼上多件（CSV）", "一次贴上多件（CSV）"))}</summary>
        <textarea class="mk-in" id="mk-csv" rows="4" style="margin-top:6px" placeholder="${esc(L("name, price, stock — one per line", "名稱, 價錢, 庫存 — 每行一件", "名称, 价钱, 库存 — 每行一件"))}"></textarea>
        <button type="button" class="mk-btn sm" style="margin-top:6px" data-csv>${esc(L("Add lines", "加入", "加入"))}</button></details>`;
    box.querySelector("[data-add]").onclick = () => { keep(); itemEditor(null, sec.cur, (it) => { sec.items.push(it); draw(); }); };
    for (const b of box.querySelectorAll("[data-it]")) b.onclick = () => { keep(); itemEditor(sec.items[+b.dataset.it], sec.cur, (it) => { sec.items[+b.dataset.it] = it; draw(); }); };
    for (const b of box.querySelectorAll("[data-rm]")) b.onclick = () => { keep(); sec.items.splice(+b.dataset.rm, 1); draw(); };
    box.querySelector("[data-csv]").onclick = () => {
      keep();
      for (const row of box.querySelector("#mk-csv").value.split(/\r?\n/)) {
        const [name, price, stock] = row.split(/\t|,/).map((x) => x.trim());
        if (!name) continue;
        sec.items.push({ name, price: price === "" || isNaN(Number(price)) ? undefined : Number(price), stock: stock === undefined || stock === "" || isNaN(Number(stock)) ? undefined : Math.max(0, Math.floor(Number(stock))), groups: [] });
      }
      draw();
    };
  };
  sh.querySelector("#mk-se-ok").onclick = async (e) => {
    keep();
    if (!sec.title.trim()) { toast(L("Name the section", "請命名分類", "请命名分类")); return; }
    e.target.disabled = true;
    try {
      await call("shopPut", of ? Object.assign({}, sec, { of }) : sec);
      sh.done(); ui.shop = null; stale("home");
      if (saved) saved(); else paintSell();
      toast(L("Saved", "已儲存", "已储存"));
    }
    catch (x) { toast(errText(x)); e.target.disabled = false; }
  };
  const del = sh.querySelector("#mk-se-del");
  if (del) del.onclick = async () => {
    if (!(await LT.ui.confirm(L("Delete this section?", "刪除這個分類？", "删除这个分类？")))) return;
    try { await call("shopDel", { id: sec.id }); sh.done(); ui.shop = null; paintSell(); } catch (x) { toast(errText(x)); }
  };
  draw();
}
function combos(axes) { return axes.reduce((acc, a) => acc.flatMap((o) => a.values.map((v) => Object.assign({}, o, { [a.name]: v }))), [{}]); }
const splitVals = (s) => [...new Set(String(s || "").split(/[,，、;\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, 24);
const numOr = (v) => (v === "" || v == null || isNaN(Number(v)) ? undefined : Number(v));
/** One item: base price, variant axes and their SKU matrix, volume tiers, option groups. */
function itemEditor(it0, cur, done) {
  const it = JSON.parse(JSON.stringify(it0 || { name: "", price: undefined, groups: [] }));
  it.axes = (it.axes || []).map((a) => ({ name: a.name, values: a.values.slice() }));
  it.tiers = it.tiers || [];
  it.groups = it.groups || [];
  const cells = new Map((it.skus || []).map((x) => [x.id || skuIdOf(it.axes, x.opts), { price: x.price, stock: x.stock, code: x.code || "", off: !!x.off }]));
  const sh = sheet(esc(it0 ? it0.name : L("New item", "新貨品", "新货品")), `<div id="mk-ie2"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-ie-ok">${esc(L("Done", "完成", "完成"))}</button>`);
  const box = sh.querySelector("#mk-ie2");
  const axesOn = () => it.axes.filter((a) => a.name.trim() && a.values.length);
  const at = (path) => { const segs = path.split("."); let o = it; for (const s of segs.slice(0, -1)) o = o[/^\d+$/.test(s) ? +s : s]; return [o, segs[segs.length - 1]]; };
  const keep = () => {
    for (const el of box.querySelectorAll("[data-f]")) {
      const [o, f] = at(el.dataset.f);
      if (!o) continue;
      if (el.type === "checkbox") o[f] = el.checked;
      else if (el.type === "number") o[f] = numOr(el.value);
      else o[f] = el.value;
    }
    for (const el of box.querySelectorAll("[data-axn]")) it.axes[+el.dataset.axn].name = el.value.trim();
    for (const el of box.querySelectorAll("[data-axv]")) it.axes[+el.dataset.axv].values = splitVals(el.value);
    for (const el of box.querySelectorAll("[data-sku]")) {
      const c = cells.get(el.dataset.sku) || {};
      c[el.dataset.k] = el.type === "checkbox" ? !el.checked : el.dataset.k === "code" ? el.value.trim() : numOr(el.value);
      cells.set(el.dataset.sku, c);
    }
  };
  const optRows = (opts, path) => opts.map((o, i) => `<div class="mk-line" style="margin:4px 0"><input class="mk-in grow" data-f="${path}.opts.${i}.label" value="${esc(o.label)}" placeholder="${esc(L("Choice", "選項", "选项"))}">
    <input class="mk-in num" type="number" data-f="${path}.opts.${i}.delta" value="${esc(o.delta || "")}" placeholder="+0"><button type="button" class="mk-x sm" data-del="${path}.opts.${i}">${ico("x", 12)}</button></div>`).join("");
  const grpRows = (groups, path) => groups.map((g, i) => `<div class="mk-ed"><div class="mk-line"><input class="mk-in grow" data-f="${path}.${i}.label" value="${esc(g.label)}" placeholder="${esc(L("Option group, e.g. Print", "選項組，例如印花", "选项组，例如印花"))}">
    <label class="mk-line" style="font-size:12px;flex:none">${esc(L("pick", "選", "选"))}<input class="mk-in" type="number" min="0" data-f="${path}.${i}.min" value="${g.min || 0}" style="width:52px">–<input class="mk-in" type="number" min="1" data-f="${path}.${i}.max" value="${g.max || 1}" style="width:52px"></label>
    <button type="button" class="mk-x sm" data-del="${path}.${i}">${ico("x", 12)}</button></div>${optRows(g.opts || [], path + "." + i)}<button type="button" class="mk-btn sm" data-addopt="${path}.${i}">${ico("plus", 13)}${esc(L("Choice", "選項", "选项"))}</button></div>`).join("");
  // The table redraws only when the SKU set changes, keeping the cell that was being tapped.
  let mxSig = null;
  const drawMx = (force) => {
    const ax = axesOn();
    const rows = ax.length ? combos(ax) : [];
    const sig = rows.map((o) => skuIdOf(ax, o)).join("|");
    box.querySelector("#mk-istock").hidden = !!ax.length;
    box.querySelector("#mk-mxf").hidden = !rows.length;
    box.querySelector("#mk-mxn").textContent = "SKU · " + rows.length;
    if (!force && sig === mxSig) return;
    mxSig = sig;
    const a = document.activeElement;
    const was = a && a.dataset && a.dataset.sku != null ? [a.dataset.sku, a.dataset.k] : null;
    const mx = box.querySelector("#mk-mx");
    mx.innerHTML = rows.length ? `<table class="mk-mx"><tr><th>SKU</th><th>${esc(T.price)}</th><th>${esc(L("Stock", "庫存", "库存"))}</th><th>${esc(L("Code", "編號", "编号"))}</th><th>${esc(L("On", "售", "售"))}</th></tr>
      ${rows.map((o) => { const id = skuIdOf(ax, o); const c = cells.get(id) || {}; return `<tr><td>${esc(id)}</td><td><input class="mk-in" type="number" min="0" data-sku="${esc(id)}" data-k="price" value="${c.price == null ? "" : c.price}" placeholder="${esc(it.price == null ? "" : it.price)}" style="width:76px"></td>
        <td><input class="mk-in" type="number" min="0" data-sku="${esc(id)}" data-k="stock" value="${c.stock == null ? "" : c.stock}" style="width:64px"></td><td><input class="mk-in" data-sku="${esc(id)}" data-k="code" value="${esc(c.code || "")}" style="width:76px"></td>
        <td><input type="checkbox" data-sku="${esc(id)}" data-k="off"${c.off ? "" : " checked"}></td></tr>`; }).join("")}</table>` : "";
    const back = was && [...mx.querySelectorAll("[data-sku]")].find((x) => x.dataset.sku === was[0] && x.dataset.k === was[1]);
    if (back) back.focus();
  };
  const draw = () => {
    box.innerHTML = `<div class="mk-line"><input class="mk-in grow" style="font-weight:700" data-f="name" value="${esc(it.name)}" placeholder="${esc(L("Item name", "貨品名稱", "货品名称"))}">
        <label class="mk-chip">${ico("camera", 14)}<input type="file" accept="image/*" id="mk-iimg" hidden>${it.img ? `<img alt="" src="${esc(it.img)}" style="width:22px;height:22px;border-radius:5px;object-fit:cover">` : esc(L("Photo", "相片", "相片"))}</label></div>
      <div class="mk-line" style="margin-top:8px"><label class="mk-f grow"><b>${esc(T.price)} (${esc(cur)})</b><input class="mk-in" type="number" min="0" inputmode="decimal" data-f="price" value="${esc(it.price == null ? "" : it.price)}"></label>
        <label class="mk-f grow" id="mk-istock"><b>${esc(L("Stock", "庫存", "库存"))}</b><input class="mk-in" type="number" min="0" inputmode="numeric" data-f="stock" value="${esc(it.stock == null ? "" : it.stock)}" placeholder="${esc(L("not counted", "不計", "不计"))}"></label>
        <label class="mk-f grow"><b>${esc(L("Unit", "單位", "单位"))}</b><input class="mk-in" data-f="unit" value="${esc(it.unit || "")}" placeholder="${esc(L("pc", "件", "件"))}"></label></div>
      <div class="mk-line"><label class="mk-f grow"><b>${esc(L("Min. order", "最少訂購", "最少订购"))}</b><input class="mk-in" type="number" min="1" data-f="moq" value="${esc(it.moq || "")}" placeholder="1"></label>
        <label class="mk-f grow"><b>${esc(L("Ships in (days)", "發貨（天）", "发货（天）"))}</b><input class="mk-in" type="number" min="0" data-f="lead" value="${esc(it.lead || "")}" placeholder="0"></label></div>
      <textarea class="mk-in" data-f="desc" rows="2" placeholder="${esc(L("Description", "描述", "描述"))}">${esc(it.desc || "")}</textarea>
      <div class="mk-chips" style="margin-top:6px"><label class="mk-chip"><input type="checkbox" data-f="quote"${it.quote ? " checked" : ""}>${esc(L("Price on quote", "報價制", "报价制"))}</label><label class="mk-chip"><input type="checkbox" data-f="off"${it.off ? " checked" : ""}>${esc(T.sold)}</label></div>
      <div class="mk-f"><b>${esc(L("Variants", "款式", "款式"))}</b>${it.axes.map((a, i) => `<div class="mk-line" style="margin:3px 0"><input class="mk-in" style="width:30%;flex:none" data-axn="${i}" value="${esc(a.name)}" placeholder="${esc(L("e.g. Color", "例如 顏色", "例如 颜色"))}">
          <input class="mk-in grow" data-axv="${i}" value="${esc(a.values.join(", "))}" placeholder="${esc(L("Red, Blue, Black", "紅, 藍, 黑", "红, 蓝, 黑"))}"><button type="button" class="mk-x sm" data-rmax="${i}">${ico("x", 12)}</button></div>`).join("")}
        ${it.axes.length < 4 ? `<button type="button" class="mk-btn sm" data-addax>${ico("plus", 13)}${esc(L("Variant", "款式", "款式"))}</button>` : ""}</div>
      <div class="mk-f" id="mk-mxf" hidden><b id="mk-mxn"></b><div class="mk-line"><input class="mk-in grow" type="number" id="mk-bp" placeholder="${esc(T.price)}"><input class="mk-in grow" type="number" id="mk-bs" placeholder="${esc(L("Stock", "庫存", "库存"))}"><button type="button" class="mk-btn sm" data-bulk>${esc(L("Set all", "全部套用", "全部套用"))}</button></div>
        <div class="mk-mxw" id="mk-mx"></div></div>
      <div class="mk-f"><b>${esc(L("Volume prices", "批量價", "批量价"))}</b>${it.tiers.map((t, i) => `<div class="mk-line" style="margin:3px 0"><span style="font-size:13px">${esc(L("from", "滿", "满"))}</span><input class="mk-in grow" type="number" min="2" data-f="tiers.${i}.min" value="${esc(t.min == null ? "" : t.min)}" placeholder="10">
          <span style="font-size:13px">${esc(L("each", "每件", "每件"))}</span><input class="mk-in grow" type="number" min="0" data-f="tiers.${i}.price" value="${esc(t.price == null ? "" : t.price)}"><button type="button" class="mk-x sm" data-del="tiers.${i}">${ico("x", 12)}</button></div>`).join("")}
        ${it.tiers.length < 8 ? `<button type="button" class="mk-btn sm" data-addtier>${ico("plus", 13)}${esc(L("Tier", "級距", "级距"))}</button>` : ""}</div>
      <div class="mk-f"><b>${esc(L("Options", "加購選項", "加购选项"))}</b>${grpRows(it.groups, "groups")}<button type="button" class="mk-btn sm" data-addgrp>${ico("plus", 13)}${esc(L("Option group", "選項組", "选项组"))}</button></div>
      <div class="mk-err" id="mk-iee"></div>`;
    drawMx(true);
    bind();
  };
  const bind = () => {
    box.querySelector("[data-addgrp]").onclick = () => { keep(); it.groups.push({ label: "", min: 0, max: 1, opts: [{ label: "" }] }); draw(); };
    for (const b of box.querySelectorAll("[data-addopt]")) b.onclick = () => { keep(); at(b.dataset.addopt + ".x")[0].opts.push({ label: "" }); draw(); };
    for (const b of box.querySelectorAll("[data-del]")) b.onclick = () => { keep(); const [o, f] = at(b.dataset.del); if (Array.isArray(o)) o.splice(+f, 1); draw(); };
    const ax = box.querySelector("[data-addax]");
    if (ax) ax.onclick = () => { keep(); it.axes.push({ name: "", values: [] }); draw(); };
    for (const b of box.querySelectorAll("[data-rmax]")) b.onclick = () => { keep(); it.axes.splice(+b.dataset.rmax, 1); draw(); };
    for (const el of box.querySelectorAll("[data-axn],[data-axv]")) el.onchange = () => { keep(); setTimeout(drawMx); };
    box.querySelector("[data-bulk]").onclick = () => {
      keep();
      const p = numOr(box.querySelector("#mk-bp").value), s = numOr(box.querySelector("#mk-bs").value);
      for (const o of combos(axesOn())) {
        const id = skuIdOf(axesOn(), o), c = cells.get(id) || {};
        if (p !== undefined) c.price = p;
        if (s !== undefined) c.stock = s;
        cells.set(id, c);
      }
      drawMx(true);
    };
    const tr = box.querySelector("[data-addtier]");
    if (tr) tr.onclick = () => { keep(); it.tiers.push({ min: undefined, price: undefined }); draw(); };
    box.querySelector("#mk-iimg").onchange = async (e) => { keep(); const f = e.target.files && e.target.files[0]; if (f) it.img = await thumb(f).catch(() => it.img); draw(); };
  };
  sh.querySelector("#mk-ie-ok").onclick = () => {
    keep();
    if (!String(it.name || "").trim()) { box.querySelector("#mk-iee").textContent = L("Name the item", "請輸入貨品名稱", "请输入货品名称"); return; }
    const ax = axesOn();
    if (ax.length) {
      it.axes = ax;
      it.skus = combos(ax).map((opts) => { const c = cells.get(skuIdOf(ax, opts)) || {}; return { opts, price: c.price, stock: c.stock, code: c.code || undefined, off: c.off || undefined }; });
      delete it.stock;
    } else { delete it.axes; delete it.skus; }
    it.tiers = it.tiers.filter((t) => t.min >= 2 && t.price != null);
    sh.done();
    done(it);
  };
  draw();
}

// ---- orders: buying, selling, requests -------------------------------------------------------
const isGoods = (c) => c && c.kind === "goods";
async function fullOf(key) {
  if (!ui.full.has(key)) ui.full.set(key, await call("get", { key }));
  return ui.full.get(key);
}
function cartText(c, cart) {
  const secs = Array.isArray(c.menu) ? c.menu : c.sections || [];
  return (cart || []).map((r) => {
    const it = ((secs.find((s) => s.id === r.section) || { items: [] }).items.find((x) => x.id === r.item)) || {};
    return r.qty + "× " + (it.name || c.title) + (r.sku ? " · " + r.sku : "");
  }).join(", ");
}
async function paintOrders() {
  const el = tabEl("orders");
  el.innerHTML = `<div class="mk-top"><div class="mk-hd"><div class="mk-title">${esc(T.orders)}</div></div></div>
    <div class="mk-seg">${[["buying", L("Buying", "買入", "买入")], ["selling", L("Selling", "賣出", "卖出")], ["rfq", L("Requests", "報價請求", "报价请求")]].map(([k, l]) => `<button type="button" data-ord="${k}" class="${ui.ord === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
    <div id="mk-ord"><div class="mk-box"><div class="mk-empty" style="padding:20px">${esc(T.loading)}</div></div></div>`;
  for (const b of el.querySelectorAll("[data-ord]")) b.onclick = () => { ui.ord = b.dataset.ord; paintOrders(); };
  const box = el.querySelector("#mk-ord");
  try {
    if (ui.ord === "rfq") await paintRfq(box);
    else await paintDeals(box, ui.ord === "buying");
  } catch (e) { box.innerHTML = `<div class="mk-box"><div class="mk-err">${esc(errText(e))}</div><button type="button" class="mk-btn sm" data-retry>${esc(T.retry)}</button></div>`; box.querySelector("[data-retry]").onclick = paintOrders; }
}
async function paintDeals(box, buying) {
  const [deals, sent, inbox] = await Promise.all([call("deals"), buying ? call("sent") : [], call("inbox", {})]);
  const mineDeals = deals.filter((v) => isGoods(v.intent) && (v.role === "client") === buying);
  const live = mineDeals.filter((v) => v.step !== "done" && v.step !== "cancelled");
  const past = mineDeals.filter((v) => !live.includes(v));
  const dealt = new Set(deals.map((v) => v.bid));
  const pending = buying ? sent.filter((x) => isGoods(x.intent) && x.state !== "deal" && !dealt.has(x.answer.id)) : [];
  const waiting = inbox.filter((x) => isGoods(x.intent) && (buying ? x.intent.side === "ask" : x.intent.side === "offer"));
  ui.badge = buying ? ui.badge : waiting.length;
  paintNav();
  const shorts = new Map();
  if (!buying) {
    await Promise.all(waiting.map(async (x) => {
      const c = await fullOf(x.intent.key).catch(() => null);
      if (!c || !x.answer.cart) return;
      const q = await call("price", { sections: c.menu || c.sections || [], cart: x.answer.cart }).catch(() => null);
      if (q) shorts.set(x.answer.key, { q, c });
    }));
  }
  await Promise.all(pending.map(async (x) => { x.intent = await fullOf(x.intent.key).catch(() => x.intent); }));
  const people = [];
  const head = (a, sub, right) => { people.push(a); return `<div class="hd">${av(a, 36)}<span class="nm"><b data-nm="${esc(a.pub)}">${esc(nameOf(a))}</b><small>${esc(sub)}</small></span>${right || ""}</div>`; };
  const price = (p) => (p ? `<b>${esc(money(p.cur, p.amt))}</b>` : "");
  const waitHtml = waiting.map((x) => {
    const s = shorts.get(x.answer.key);
    const list = s && s.q.total;
    const isOffer = list != null && x.answer.price && Math.abs(x.answer.price.amt - list) > 0.009;
    const short = s ? s.q.short || [] : [];
    return `<div class="mk-box" data-w="${esc(x.answer.key)}">${head(x.answer.author, (buying ? L("Quote on ", "報價：", "报价：") : "") + x.intent.title + " · " + ago(x.answer.ts), price(x.answer.price))}
      <div style="font-size:13px;margin-top:6px">${esc(x.answer.cart ? cartText(s ? s.c : x.intent, x.answer.cart) : x.answer.text || "")}${x.answer.lead ? ` · <span class="mk-tag">${esc(Lf("Ships in {n} days", { n: x.answer.lead }, "{n} 天內發貨", "{n} 天内发货"))}</span>` : ""}</div>
      ${isOffer ? `<div class="mk-warn">${esc(L("Offer below the list price of ", "低於標價 ", "低于标价 ")) + money(x.answer.price.cur, list)}</div>` : ""}
      ${short.map((m) => `<div class="mk-warn">${esc(m.name)}${m.sku ? " · " + esc(m.sku) : ""}: ${m.left ? esc(L("only ", "只剩 ", "只剩 ")) + m.left + esc(L(" left", " 件", " 件")) : esc(T.sold)} (${esc(L("wants ", "要 ", "要 ")) + m.want})</div>`).join("")}
      ${x.answer.text && x.answer.cart ? `<div class="mk-desc" style="margin:4px 0;font-size:13px">“${esc(x.answer.text)}”</div>` : ""}
      <div class="mk-acts"><button type="button" class="mk-btn sm ok" data-acc>${ico("check", 14)}${esc(T.accept)}</button>${buying ? "" : `<button type="button" class="mk-btn sm" data-ctr>${esc(T.counter)}</button>`}<button type="button" class="mk-btn sm" data-dec>${esc(T.decline)}</button></div><div class="mk-err"></div></div>`;
  }).join("");
  const pendHtml = pending.map((x) => {
    const tag = { open: ["", L("Waiting", "等候中", "等候中")], countered: ["warn", L("Countered", "賣家還價", "卖家还价")], declined: ["bad", L("Declined", "已拒絕", "已拒绝")], closed: ["", L("Closed", "已結束", "已结束")] }[x.state] || ["", x.state];
    return `<div class="mk-box" data-p="${esc(x.answer.key)}">${head(x.intent.author, x.intent.title + " · " + ago(x.answer.ts), price(x.answer.price))}
      <div class="mk-line" style="margin-top:6px"><span class="mk-tag ${tag[0]}">${esc(tag[1])}</span>${x.counter != null ? `<b>${esc(L("Seller asks ", "賣家開價 ", "卖家开价 ")) + money((x.answer.price || {}).cur, x.counter)}</b>` : ""}<span class="grow" style="font-size:12px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.answer.cart ? cartText(x.intent, x.answer.cart) : x.answer.text || "")}</span></div>
      <div class="mk-acts">${x.counter != null ? `<button type="button" class="mk-btn sm ok" data-take>${esc(L("Accept counter", "接受還價", "接受还价"))}</button>` : ""}${x.state === "open" || x.state === "countered" ? `<button type="button" class="mk-btn sm" data-wd>${esc(L("Withdraw", "撤回", "撤回"))}</button>` : ""}
        <button type="button" class="mk-btn sm" data-view>${esc(L("View item", "查看貨品", "查看货品"))}</button></div><div class="mk-err"></div></div>`;
  }).join("");
  const dealHtml = (v) => {
    const idx = STEPS.findIndex((s) => s[0] === v.step);
    const next = v.step === "cancelled" || v.step === "done" ? null : v.role === "provider" ? (idx < 2 ? STEPS[idx + 1] : null) : (idx >= 1 ? STEPS[3] : null);
    return `<div class="mk-box" data-d="${esc(v.key)}">${head(v.peer, v.intent.title + " · " + ago(v.ts || v.answer.ts), v.price != null ? `<b>${esc(money(curOf(v.intent), v.price))}</b>` : "")}
      <div style="font-size:13px;margin-top:6px">${esc(v.answer.cart ? cartText(v.intent, v.answer.cart) : v.intent.side === "ask" ? v.intent.text : v.answer.text || "")}</div>
      ${v.note ? `<div class="mk-warn" style="color:var(--lt-muted)">${ico("pin", 12)} ${esc(v.note)}</div>` : ""}
      <div class="mk-step${v.step === "cancelled" ? " cx" : ""}">${STEPS.map(([, l], i) => `<div class="${i <= idx ? "on" : ""}">${esc(l)}</div>`).join("")}</div>
      <div class="mk-acts">${next ? `<button type="button" class="mk-btn sm ok" data-step="${next[0]}">${ico("check", 14)}${esc(v.role === "provider" ? L("Mark ", "標記", "标记") + next[1].toLowerCase() : L("I received it", "我已收貨", "我已收货"))}</button>` : ""}
        <button type="button" class="mk-btn sm" data-talk>${ico("chat", 14)}${esc(T.chat)}</button>
        ${v.step !== "done" && v.step !== "cancelled" ? `<button type="button" class="mk-btn sm" data-step="cancelled">${esc(T.cancel)}</button>` : ""}
        ${buying && (v.step === "done" || v.step === "cancelled") && v.answer.cart ? `<button type="button" class="mk-btn sm" data-again>${esc(L("Order again", "再訂購", "再订购"))}</button>` : ""}</div><div class="mk-err"></div></div>`;
  };
  box.innerHTML = (waiting.length ? `<div class="mk-h">${esc(buying ? L("Quotes for you", "收到的報價", "收到的报价") : L("New orders", "新訂單", "新订单"))} · ${waiting.length}</div>${waitHtml}` : "")
    + (live.length ? `<div class="mk-h">${esc(L("In progress", "進行中", "进行中"))}</div>${live.map(dealHtml).join("")}` : "")
    + (pending.length ? `<div class="mk-h">${esc(L("Offers and orders sent", "已送出的出價及訂單", "已送出的出价及订单"))}</div>${pendHtml}` : "")
    + (past.length ? `<div class="mk-h">${esc(L("Past", "過往", "过往"))}</div>${past.map(dealHtml).join("")}` : "")
    || `<div class="mk-box">${empty(buying ? L("Nothing bought yet", "暫未購買", "暂未购买") : L("No orders yet", "暫無訂單", "暂无订单"), buying ? L("Orders, offers and quotes you send show up here.", "你的訂單、出價及報價請求會在此顯示。", "你的订单、出价及报价请求会在此显示。") : L("Orders for your listings and store show up here.", "你的貨品及商店的訂單會在此顯示。", "你的货品及商店的订单会在此显示。"))}</div>`;
  warmSocial(people);
  const run = async (root, btn, fn) => {
    const err = root.querySelector(".mk-err");
    err.textContent = "";
    btn.disabled = true;
    try { await fn(); ui.full.clear(); stale("home", "store", "sell"); paintOrders(); } catch (x) { err.textContent = errText(x); btn.disabled = false; }
  };
  const act = (root, fn) => (e) => run(root, e.currentTarget, fn);
  for (const x of waiting) {
    const root = box.querySelector(`[data-w="${CSS.escape(x.answer.key)}"]`);
    root.querySelector("[data-acc]").onclick = act(root, () => call("accept", { re: x.intent.key, bid: x.answer.id, price: x.answer.price ? x.answer.price.amt : undefined }));
    root.querySelector("[data-dec]").onclick = act(root, () => call("decline", { re: x.intent.key, bid: x.answer.id }));
    const ct = root.querySelector("[data-ctr]");
    if (ct) ct.onclick = () => counterSheet(x);
  }
  for (const x of pending) {
    const root = box.querySelector(`[data-p="${CSS.escape(x.answer.key)}"]`);
    const tk = root.querySelector("[data-take]");
    if (tk) tk.onclick = act(root, async () => {
      await call("bid", { re: x.intent.key, cart: x.answer.cart, price: { amt: x.counter, cur: (x.answer.price || {}).cur, flex: 0 }, text: L("OK at your price", "接受你的價錢", "接受你的价钱"), title: x.answer.title });
      await call("close", { key: x.answer.key }).catch(() => {});
    });
    const wd = root.querySelector("[data-wd]");
    if (wd) wd.onclick = act(root, () => call("close", { key: x.answer.key }));
    root.querySelector("[data-view]").onclick = () => openListing(x.intent.key);
  }
  for (const v of mineDeals) {
    const root = box.querySelector(`[data-d="${CSS.escape(v.key)}"]`);
    for (const b of root.querySelectorAll("[data-step]")) b.onclick = async () => {
      if (b.dataset.step === "cancelled" && !(await LT.ui.confirm(L("Cancel this order?", "取消此訂單？", "取消此订单？")))) return;
      let code;
      if (b.dataset.step === "delivered" && v.role === "provider" && v.needCode) {
        code = String((await LT.ui.prompt(L("The buyer's 4-digit hand-off code", "買家的 4 位交收碼", "买家的 4 位交收码"), "")) || "").trim();
        if (!code) return;
      }
      run(root, b, () => call("step", { key: v.key, step: b.dataset.step, code }));
    };
    root.querySelector("[data-talk]").onclick = () => dealChat(v);
    const ag = root.querySelector("[data-again]");
    if (ag) ag.onclick = act(root, async () => { await call("bid", { re: v.intentKey, cart: v.answer.cart, title: v.answer.title }); toast(L("Ordered again", "已再訂購", "已再订购")); });
  }
}
function counterSheet(x) {
  const cur = (x.answer.price || {}).cur || "HKD";
  const sh = sheet(esc(T.counter), `<div class="mk-f"><b>${esc(L("Your price", "你的價錢", "你的价钱"))} (${esc(cur)})</b><input class="mk-in" id="mk-cp" type="number" min="0" value="${x.answer.price ? x.answer.price.amt : ""}"></div><div class="mk-err" id="mk-cpe"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-cpok">${esc(T.send)}</button>`);
  sh.querySelector("#mk-cpok").onclick = async () => {
    const n = Number(sh.querySelector("#mk-cp").value);
    if (!(n > 0)) return;
    try { await call("counter", { re: x.intent.key, bid: x.answer.id, price: n }); sh.done(); toast(L("Counter sent", "已還價", "已还价")); paintOrders(); }
    catch (e) { sh.querySelector("#mk-cpe").textContent = errText(e); }
  };
}
function dealChat(v) {
  const sh = sheet(`${ico("chat", 18)} ${esc(nameOf(v.peer))}`, `<div class="mk-msgs" id="mk-dm"></div>`,
    `<input class="mk-in" id="mk-dsay" style="flex:1" enterkeyhint="send"><button type="button" class="mk-btn pri" style="flex:none" id="mk-dgo2">${esc(T.send)}</button>`);
  const draw = async () => {
    const list = await call("talk", { key: v.key }).catch(() => []);
    const box = sh.querySelector("#mk-dm");
    if (!box) return;
    box.innerHTML = list.map((m) => `<div class="mk-msg${m.me ? " me" : ""}">${esc(m.text)}</div>`).join("") || `<div class="mk-empty">${esc(L("Say hello", "打個招呼", "打个招呼"))}</div>`;
    const bd = sh.querySelector(".mk-sheet-bd");
    bd.scrollTop = bd.scrollHeight;
  };
  const inp = sh.querySelector("#mk-dsay");
  const send = async () => { const t = inp.value.trim(); if (!t) return; inp.value = ""; try { await call("say", { key: v.key, text: t }); draw(); } catch (e) { toast(errText(e)); } };
  sh.querySelector("#mk-dgo2").onclick = send;
  inp.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } };
  const t = setInterval(() => { if (!sh.isConnected) return clearInterval(t); draw(); }, 5000);
  draw();
}
async function paintRfq(box) {
  const list = await call("rfq");
  box.innerHTML = list.map((c) => `<div class="mk-box" data-r="${esc(c.key)}"><div class="hd">${av(c.author, 36)}<span class="nm"><b>${esc(c.title)}</b><small data-nm="${esc(c.author.pub)}">${esc(nameOf(c.author))}</small></span>${c.price ? `<b>${esc(money(c.price.cur, c.price.amt))}</b>` : ""}</div>
    <div class="mk-desc" style="font-size:13px">${esc(c.text)}</div><div class="mk-line">${c.qty ? `<span class="mk-tag">× ${c.qty}</span>` : ""}${c.re ? `<span class="mk-tag ok">${esc(L("asked you", "指名問你", "指名问你"))}</span>` : ""}<span class="grow"></span>
    ${c.deal ? `<span class="mk-tag ok">${esc(L("Taken", "已成交", "已成交"))}</span>` : c.quoted ? `<span class="mk-tag ok">${ico("check", 11)} ${esc(L("Quoted", "已報價", "已报价"))}</span>` : `<button type="button" class="mk-btn sm pri" data-q>${esc(L("Send quote", "發出報價", "发出报价"))}</button>`}</div></div>`).join("")
    || `<div class="mk-box">${empty(L("No requests for quote", "暫無報價請求", "暂无报价请求"), L("Buyers asking for custom or bulk goods that fit your store show up here.", "與你的商店相符的訂製或大量訂購請求會在此顯示。", "与你的商店相符的订制或大量订购请求会在此显示。"))}</div>`;
  warmSocial(list.map((c) => c.author));
  for (const c of list) {
    const b = box.querySelector(`[data-r="${CSS.escape(c.key)}"] [data-q]`);
    if (b) b.onclick = () => quoteSheet(c, paintOrders);
  }
}

// ---- store: storefront, listings, team -------------------------------------------------------
const shopPath = () => [...PROFILE, kernel.id.traceid, ME, "shop"].join("/");
const ordersPath = () => [...PROFILE, kernel.id.traceid, ME, "orders"].join("/");
const isShopGrant = (g) => STAFF_ROLES.some(([r]) => r === g.role) && (g.on || []).some((p) => /\/shop$/.test(p));
async function paintStore() {
  const el = tabEl("store");
  const me = { pub: ME, tid: kernel.id.traceid };
  el.innerHTML = `<div class="mk-top"><div class="mk-hd"><div class="mk-title">${esc(T.store)}</div></div></div><div id="mk-st"><div class="mk-box"><div class="mk-empty" style="padding:20px">${esc(T.loading)}</div></div></div>`;
  const box = el.querySelector("#mk-st");
  try {
    const [s, list, issued, held] = await Promise.all([socialOf(me.tid, ME), (ui.mine = null, mine()), kernel.call("key.issued").catch(() => []), kernel.call("key.held").catch(() => []), prefsReady]);
    const listings = list.filter((c) => isGoods(c) && c.side === "offer" && !c.menu);
    const closed = (pref("closed") || []).filter((d) => !listings.some((c) => c.key === d.key));
    const team = issued.filter(isShopGrant);
    const work = held.filter(isShopGrant);
    box.innerHTML = `<div class="mk-box"><div class="hd">${av(me, 52)}<span class="nm"><b>${esc(s.name || me.tid)}</b><small>${esc(s.about || me.tid)}</small></span><button type="button" class="mk-btn sm" data-sf>${esc(L("Storefront", "店面", "店面"))}</button></div></div>
      <div class="mk-h">${esc(L("My listings", "我的刊登", "我的刊登"))}</div><div class="mk-box">${listings.map((c) => `<div class="mk-li" data-l="${esc(c.key)}">${c.photos && c.photos[0] ? `<img class="th" alt="" src="${esc(c.photos[0])}">` : `<span class="th">${ico("tag", 18)}</span>`}
          <span class="nm"><b>${esc(c.title)}</b><small>${priceHtml(c)}${c.left != null ? " · " + (c.left ? c.left + " " + esc(T.left) : esc(T.sold)) : ""}${c.expired ? " · " + esc(L("expired", "已過期", "已过期")) : ""} · ${c.bids} ${esc(L("replies", "回應", "回应"))}</small></span>
          <button type="button" class="mk-btn sm" data-ed>${esc(T.edit)}</button><button type="button" class="mk-btn sm" data-cl>${esc(T.close)}</button></div>`).join("")
        + closed.map((d, i) => `<div class="mk-li" style="opacity:.7">${d.photos[0] ? `<img class="th" alt="" src="${esc(d.photos[0])}">` : `<span class="th">${ico("tag", 18)}</span>`}<span class="nm"><b>${esc(d.title)}</b><small>${esc(L("taken down", "已下架", "已下架"))}</small></span><button type="button" class="mk-btn sm pri" data-re="${i}">${esc(T.relist)}</button></div>`).join("")
        || `<div class="mk-warn" style="color:var(--lt-muted)">${esc(L("Nothing listed. Sell something from the Sell tab.", "未有刊登。到「賣」分頁上架。", "未有刊登。到「卖」分页上架。"))}</div>`}</div>
      <div class="mk-h">${esc(L("Team", "團隊", "团队"))}</div><div class="mk-box">${team.map((g, i) => `<div class="mk-li">${av({ pub: g.sub, tid: g.subTid }, 36)}<span class="nm"><b data-nm="${esc(g.sub)}">${esc(nameOf({ pub: g.sub, tid: g.subTid }))}</b>
          <small>${esc((STAFF_ROLES.find(([r]) => r === g.role) || [])[1] || g.role)} · ${g.ok ? (g.exp ? esc(L("until ", "至 ", "至 ")) + new Date(g.exp).toLocaleDateString() : esc(L("no end", "無期限", "无期限"))) : esc(g.why || L("not valid", "無效", "无效"))}</small></span>
          <button type="button" class="mk-btn sm" data-renew="${i}">${esc(L("Renew", "續期", "续期"))}</button><button type="button" class="mk-btn sm" data-revoke="${i}">${esc(L("Remove", "移除", "移除"))}</button></div>`).join("")
        || `<div class="mk-warn" style="color:var(--lt-muted)">${esc(L("Give staff a key: they see your store's orders on their own device.", "給店員一把鑰匙：他們可在自己裝置上查看店舖訂單。", "给店员一把钥匙：他们可在自己设备上查看店铺订单。"))}</div>`}
        <div class="mk-acts"><button type="button" class="mk-btn sm" data-add>${ico("people", 14)}${esc(L("Add staff", "新增店員", "新增店员"))}</button></div></div>
      ${work.length ? `<div class="mk-h">${esc(L("Stores I work for", "我工作的商店", "我工作的商店"))}</div><div class="mk-box">${work.map((g, i) => `<div class="mk-li">${av({ pub: g.iss, tid: g.issTid }, 36)}<span class="nm"><b data-nm="${esc(g.iss)}">${esc(nameOf({ pub: g.iss, tid: g.issTid }))}</b>
          <small>${esc((STAFF_ROLES.find(([r]) => r === g.role) || [])[1] || g.role)} · ${g.ok ? (g.exp ? esc(L("until ", "至 ", "至 ")) + new Date(g.exp).toLocaleString() : esc(L("active", "有效", "有效"))) : esc(g.why || L("not valid", "無效", "无效"))}</small></span>
          ${g.ok ? `<button type="button" class="mk-btn sm pri" data-wo="${i}">${esc(L("Open", "開啟", "开启"))}</button>` : ""}${g.ok && g.depth > 0 && (g.can || []).includes("write") ? `<button type="button" class="mk-btn sm" data-wadd="${i}">${esc(L("Add staff", "新增店員", "新增店员"))}</button>` : ""}</div>`).join("")}</div>` : ""}`;
    warmSocial([me].concat(team.map((g) => ({ pub: g.sub, tid: g.subTid })), work.map((g) => ({ pub: g.iss, tid: g.issTid }))));
    keyWake(team.concat(work));
    box.querySelector("[data-sf]").onclick = () => openStore(me, null);
    for (const c of listings) {
      const row = box.querySelector(`[data-l="${CSS.escape(c.key)}"]`);
      row.querySelector("[data-ed]").onclick = () => editListing(c);
      row.querySelector("[data-cl]").onclick = async () => { if (await closeListing(c)) paintStore(); };
      row.querySelector(".nm").onclick = () => openListing(c.key);
    }
    for (const b of box.querySelectorAll("[data-re]")) b.onclick = async () => {
      const d = closed[+b.dataset.re];
      b.disabled = true;
      try {
        await call("post", { side: "offer", kind: "goods", title: d.title, text: d.text || d.title, price: { amt: Number(d.price) || 0, cur: d.cur, per: "once", flex: 0.1 }, cond: d.cond,
          cat: d.cat || undefined, photos: d.photos, stock: Math.max(0, Math.floor(Number(d.stock) || 0)), at: d.at || undefined, r: d.at ? 15 : undefined, ttl: 30 * 86400000 });
        forgetClosed(d.key);
        toast(L("Relisted", "已重新上架", "已重新上架"));
        stale("home");
        paintStore();
      } catch (e) { toast(errText(e)); b.disabled = false; }
    };
    for (const b of box.querySelectorAll("[data-revoke]")) b.onclick = async () => {
      if (!(await LT.ui.confirm(L("Take this key back?", "收回這把鑰匙？", "收回这把钥匙？")))) return;
      try { await kernel.call("key.revoke", { path: team[+b.dataset.revoke].path }); paintStore(); } catch (e) { toast(errText(e)); }
    };
    for (const b of box.querySelectorAll("[data-renew]")) b.onclick = async () => {
      const g = team[+b.dataset.renew];
      try { await grantStaff({ pub: g.sub, tid: g.subTid }, g.role); await kernel.call("key.revoke", { path: g.path }).catch(() => {}); toast(L("Renewed for 90 days", "已續期 90 天", "已续期 90 天")); paintStore(); } catch (e) { toast(errText(e)); }
    };
    box.querySelector("[data-add]").onclick = () => pickPerson((p, role) => grantStaff(p, role).then(paintStore));
    for (const b of box.querySelectorAll("[data-wo]")) b.onclick = () => staffStore(work[+b.dataset.wo]);
    for (const b of box.querySelectorAll("[data-wadd]")) b.onclick = () => {
      const g = work[+b.dataset.wadd];
      pickPerson((p) => kernel.call("key.grant", { to: p.pub, tid: p.tid, role: "staff", on: g.on, can: ["write"], depth: 0, ttl: 90 * 86400000, via: "auto", note: L("Store staff", "店員", "店员") }).then(() => toast(L("Staff added", "已新增店員", "已新增店员"))), true);
    };
  } catch (e) { box.innerHTML = `<div class="mk-box"><div class="mk-err">${esc(errText(e))}</div><button type="button" class="mk-btn sm" data-retry>${esc(T.retry)}</button></div>`; box.querySelector("[data-retry]").onclick = paintStore; }
}
function grantStaff(p, role) {
  const manager = role === "manager";
  return kernel.call("key.grant", { to: p.pub, tid: p.tid, role, on: [shopPath(), ordersPath()], can: ["write"],
    depth: manager ? 1 : 0, ttl: 90 * 86400000, note: L("Store ", "商店", "商店") + role });
}
async function pickPerson(done, staffOnly) {
  const sh = sheet(esc(L("Add staff", "新增店員", "新增店员")), `<label class="mk-search" style="margin-bottom:8px">${ico("search", 16)}<input id="mk-pq" placeholder="${esc(L("Search people", "搜尋聯絡人", "搜索联系人"))}"></label>
    ${staffOnly ? "" : `<div class="mk-chips" id="mk-pr">${STAFF_ROLES.map(([r, l], i) => `<button type="button" class="mk-chip${i ? "" : " on"}" data-role="${r}">${esc(l)}</button>`).join("")}</div>`}<div id="mk-pl"><div class="mk-empty">${esc(T.loading)}</div></div><div class="mk-err" id="mk-pe"></div>`);
  let role = "staff";
  for (const b of sh.querySelectorAll("[data-role]")) b.onclick = () => { role = b.dataset.role; for (const x of sh.querySelectorAll("[data-role]")) x.classList.toggle("on", x === b); };
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const people = (dir.people || []).filter((p) => p.pub !== ME && p.tid);
  await Promise.all(people.slice(0, 200).map((p) => socialOf(p.tid, p.pub).catch(() => null)));
  const draw = () => {
    const q = sh.querySelector("#mk-pq").value.trim().toLowerCase();
    const list = people.filter((p) => !q || nameOf(p).toLowerCase().includes(q) || p.tid.toLowerCase().includes(q)).slice(0, 80);
    sh.querySelector("#mk-pl").innerHTML = list.map((p) => `<button type="button" class="mk-li" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left" data-pp="${esc(p.pub)}">${av(p, 36)}<span class="nm"><b>${esc(nameOf(p))}</b><small>${esc(p.tid)}${p.tags.length ? " · " + esc(p.tags.slice(0, 3).join(", ")) : ""}</small></span></button>`).join("")
      || empty(L("No one found", "找不到聯絡人", "找不到联系人"), L("Add them as a contact first.", "請先加為聯絡人。", "请先加为联系人。"));
    for (const b of sh.querySelectorAll("[data-pp]")) b.onclick = async () => {
      try { await done(people.find((p) => p.pub === b.dataset.pp), role); sh.done(); } catch (e) { sh.querySelector("#mk-pe").textContent = errText(e); }
    };
  };
  sh.querySelector("#mk-pq").oninput = draw;
  draw();
}
let keyT = 0;
function keyWake(grants) {
  clearTimeout(keyT);
  const now = Date.now();
  const next = Math.min(Infinity, ...grants.filter((g) => g.ok && g.exp > now).map((g) => g.exp));
  if (next < Infinity) keyT = setTimeout(() => { stale("store"); refreshStale(); }, Math.min(next - now + 100, 2 ** 31 - 1));
}
function stockSheet(sec0, of, saved) {
  const sec = JSON.parse(JSON.stringify(sec0));
  delete sec.by;
  const rows = sec.items.flatMap((it) => ((it.skus || []).length ? it.skus.map((x) => ({ name: it.name + " · " + (x.id || Object.values(x.opts || {}).join(" / ")), o: x })) : [{ name: it.name, o: it }]));
  const sh = sheet(esc(L("Stock", "庫存", "库存")) + " · " + esc(sec.title), rows.map((r, n) => `<div class="mk-li"><span class="nm"><b>${esc(r.name)}</b></span>
      <label style="display:flex;gap:4px;align-items:center;font-size:12px;flex:none"><input type="checkbox" data-on="${n}"${r.o.off ? "" : " checked"}>${esc(L("On sale", "上架", "上架"))}</label>
      <input class="mk-in" type="number" min="0" inputmode="numeric" data-n="${n}" value="${r.o.stock == null ? "" : r.o.stock}" style="width:76px;flex:none"></div>`).join("")
      + `<div class="mk-err" id="mk-ske"></div>`,
    `<button type="button" class="mk-btn" data-x>${esc(T.cancel)}</button><button type="button" class="mk-btn pri" id="mk-sk-ok">${esc(T.save)}</button>`);
  sh.querySelector("#mk-sk-ok").onclick = async (e) => {
    rows.forEach((r, n) => {
      const v = numOr(sh.querySelector(`[data-n="${n}"]`).value);
      if (v == null) delete r.o.stock; else r.o.stock = Math.max(0, Math.floor(v));
      if (sh.querySelector(`[data-on="${n}"]`).checked) delete r.o.off; else r.o.off = true;
    });
    e.target.disabled = true;
    try { await call("shopPut", Object.assign({}, sec, { of })); sh.done(); toast(L("Stock saved", "已儲存庫存", "已储存库存")); saved(); }
    catch (x) { sh.querySelector("#mk-ske").textContent = errText(x); e.target.disabled = false; }
  };
}
/** Staff mode: the store I work for, as far as my key reaches — its goods and its orders, live. */
function staffStore(g) {
  const of = { pub: g.iss, tid: g.issTid };
  const pg = page(esc(nameOf(of)));
  pg.dataset.staff = g.iss;
  const st = { tab: "orders", w: null, t: 0, exp: 0, seq: 0 };
  const offs = [];
  const stop = () => { clearTimeout(st.t); clearTimeout(st.exp); while (offs.length) offs.pop()(); };
  const soon = () => { clearTimeout(st.t); st.t = setTimeout(draw, 250); };
  const canWrite = () => !!st.w && (st.w.can || []).includes("write");
  const send = async (btn, p) => {
    btn.disabled = true;
    try { await call("act", Object.assign({}, of, p)); toast(L("Sent to the store", "已送交商店", "已送交商店")); } catch (e) { toast(errText(e)); }
    draw();
  };
  const pend = (x) => (x.pending ? `<span class="mk-tag warn" data-pend>${esc(L("Waiting for the store's device", "等待商店裝置處理", "等待商店设备处理"))}</span>`
    : x.err ? `<span class="mk-tag bad" data-acterr>${esc(x.err)}</span>` : "");
  const ordersHtml = (w) => (w.waiting.length ? `<div class="mk-h">${esc(L("New orders", "新訂單", "新订单"))} · ${w.waiting.length}</div>` + w.waiting.map((x, i) => `<div class="mk-box" data-wi="${i}">
      <div class="hd">${av(x.answer.author, 32)}<span class="nm"><b data-nm="${esc(x.answer.author.pub)}">${esc(nameOf(x.answer.author))}</b><small>${esc(x.intent.title)} · ${esc(ago(x.answer.ts))}</small></span>${x.answer.price ? `<b>${esc(money(x.answer.price.cur, x.answer.price.amt))}</b>` : ""}</div>
      <div style="font-size:13px;margin-top:6px">${esc(x.answer.cart ? cartText({ menu: w.sections, title: x.intent.title }, x.answer.cart) : x.answer.text || "")}</div>
      <div class="mk-acts">${pend(x)}${canWrite() && !x.pending ? `<button type="button" class="mk-btn sm ok" data-acc>${ico("check", 14)}${esc(L("Accept", "接受", "接受"))}</button><button type="button" class="mk-btn sm" data-dec>${esc(L("Decline", "拒絕", "拒绝"))}</button>` : ""}</div></div>`).join("") : "")
    + `<div class="mk-h">${esc(T.orders)}</div>` + (w.orders.map((o, i) => {
      const idx = STEPS.findIndex((s) => s[0] === o.step);
      const live = o.step !== "done" && o.step !== "cancelled";
      const next = live && STEPS[idx + 1] && STEPS[idx + 1][0] !== "done" ? STEPS[idx + 1] : null;
      return `<div class="mk-box" data-oi="${i}"><div class="hd">${av(o.buyer || {}, 32)}<span class="nm"><b data-nm="${esc((o.buyer || {}).pub || "")}">${esc(nameOf(o.buyer || {}))}</b><small>${esc(o.title || "")} · ${esc(ago(o.ts))}</small></span>${o.price != null ? `<b>${esc(money(o.cur, o.price))}</b>` : ""}</div>
        <div style="font-size:13px;margin-top:6px">${esc((o.lines || []).map((l) => l.qty + "× " + l.name + (l.sku ? " · " + l.sku : "")).join(", "))}</div>
        <div class="mk-step${o.step === "cancelled" ? " cx" : ""}">${STEPS.map(([, l], j) => `<div class="${j <= idx ? "on" : ""}">${esc(l)}</div>`).join("")}</div>
        <div class="mk-acts">${pend(o)}${canWrite() && live && !o.pending ? `${next ? `<button type="button" class="mk-btn sm ok" data-next="${next[0]}">${ico("check", 14)}${esc(L("Mark ", "標記", "标记") + next[1].toLowerCase())}</button>` : ""}<button type="button" class="mk-btn sm" data-cx>${esc(T.cancel)}</button>` : ""}</div></div>`;
    }).join("") || `<div class="mk-box">${empty(L("No orders yet", "暫無訂單", "暂无订单"), L("Orders arrive when you are connected to the store.", "連線到商店後訂單會同步過來。", "连线到商店后订单会同步过来。"))}</div>`);
  const goodsHtml = (w, by) => w.sections.map((s, i) => `<div class="mk-h">${esc(s.title)}${s.gate ? " · " + esc(s.gate) : ""}</div><div class="mk-box" data-si="${i}">${byHtml(by.get(s.id) || s.by)}${s.items.map((it) => itemRow(s, it)).join("") || `<div class="mk-warn">${esc(L("No items yet", "未有貨品", "未有货品"))}</div>`}
      <div class="mk-acts">${canWrite() ? `<button type="button" class="mk-btn sm" data-sed>${esc(T.edit)}</button><button type="button" class="mk-btn sm" data-sst>${esc(L("Stock", "庫存", "库存"))}</button>` : ""}</div></div>`).join("")
    + (canWrite() ? `<button type="button" class="mk-btn" style="width:100%;margin-top:10px" data-snew>${ico("plus", 16)}${esc(L("New section", "新分類", "新分类"))}</button>` : "")
    || `<div class="mk-box">${empty(L("No goods synced yet", "尚未同步貨品", "尚未同步货品"), "")}</div>`;
  async function draw() {
    if (!pg.isConnected) { stop(); return; }
    const seq = ++st.seq;
    let w;
    try { w = await call("work", of); } catch (e) { pg.bd.innerHTML = empty(L("Could not load", "載入失敗", "载入失败"), errText(e)); return; }
    if (seq !== st.seq) return;
    if (!pg.isConnected) { stop(); return; }
    if (!w.ok) {
      stop();
      for (const l of layers.slice(layers.indexOf(pg)).reverse()) if (l.done) l.done(); else l.close();
      toast(L("Your key to this store is no longer valid", "你在此商店的鑰匙已失效", "你在此商店的钥匙已失效"));
      stale("store");
      refreshStale();
      return;
    }
    st.w = w;
    clearTimeout(st.exp);
    if (w.exp) st.exp = setTimeout(draw, Math.min(Math.max(0, w.exp - Date.now()) + 100, 2 ** 31 - 1));
    const by = st.tab === "goods" ? await whoseBy(of, w.sections.map((s) => s.id)) : new Map();
    if (seq !== st.seq || !pg.isConnected) return;
    const role = (STAFF_ROLES.find(([r]) => r === w.role) || [])[1] || w.role;
    const top = pg.bd.scrollTop;
    pg.bd.innerHTML = `<div class="mk-box" data-staffmode><div class="hd">${av(of, 40)}<span class="nm"><b data-nm="${esc(of.pub)}">${esc(nameOf(of))}</b><small>${esc(L("Staff mode", "店員模式", "店员模式"))} · ${esc(role)}${w.exp ? " · " + esc(L("until ", "至 ", "至 ")) + new Date(w.exp).toLocaleString() : ""}</small></span></div></div>
      <div class="mk-seg">${[["orders", T.orders], ["goods", L("Goods", "貨品", "货品")]].map(([k, l]) => `<button type="button" data-stab="${k}" class="${st.tab === k ? "on" : ""}">${esc(l)}${k === "orders" && w.waiting.length ? ` <em>${w.waiting.length}</em>` : ""}</button>`).join("")}</div>
      <div id="mk-sw">${st.tab === "goods" ? goodsHtml(w, by) : ordersHtml(w)}</div>`;
    pg.bd.scrollTop = top;
    warmSocial([of].concat(w.waiting.map((x) => x.answer.author), w.orders.map((o) => o.buyer).filter(Boolean), [...by.values()], w.sections.map((s) => s.by).filter(Boolean)));
    for (const b of pg.bd.querySelectorAll("[data-stab]")) b.onclick = () => { st.tab = b.dataset.stab; draw(); };
    for (const el of pg.bd.querySelectorAll("[data-wi]")) {
      const x = w.waiting[+el.dataset.wi];
      const acc = el.querySelector("[data-acc]"), dec = el.querySelector("[data-dec]");
      if (acc) acc.onclick = () => send(acc, { id: x.answer.id, act: "accept" });
      if (dec) dec.onclick = () => send(dec, { id: x.answer.id, act: "decline" });
    }
    for (const el of pg.bd.querySelectorAll("[data-oi]")) {
      const o = w.orders[+el.dataset.oi];
      const nx = el.querySelector("[data-next]"), cx = el.querySelector("[data-cx]");
      if (nx) nx.onclick = async () => {
        let code;
        if (nx.dataset.next === "delivered" && /code/i.test(o.err || "")) {
          code = String((await LT.ui.prompt(L("The buyer's 4-digit hand-off code", "買家的 4 位交收碼", "买家的 4 位交收码"), "")) || "").trim();
          if (!code) return;
        }
        send(nx, { id: o.id, act: "step", step: nx.dataset.next, code });
      };
      if (cx) cx.onclick = async () => { if (await LT.ui.confirm(L("Cancel this order?", "取消此訂單？", "取消此订单？"))) send(cx, { id: o.id, act: "cancel" }); };
    }
    for (const el of pg.bd.querySelectorAll("[data-si]")) {
      const s = w.sections[+el.dataset.si];
      const ed = el.querySelector("[data-sed]"), sk = el.querySelector("[data-sst]");
      if (ed) ed.onclick = () => editSection(s, of, draw);
      if (sk) sk.onclick = () => stockSheet(s, of, draw);
    }
    const nw = pg.bd.querySelector("[data-snew]");
    if (nw) nw.onclick = () => editSection(null, of, draw);
  }
  offs.push(kernel.on("market", (ev) => {
    if (!pg.isConnected) { stop(); return; }
    if (((ev && ev.changes) || []).some((x) => ["order", "shop", "bid", "touch", "deal", "post", "gone"].includes(x.t))) soon();
  }));
  offs.push(kernel.on("key", () => { if (!pg.isConnected) stop(); else soon(); }));
  draw();
}

// ---- tabs, live updates, deep links ----------------------------------------------------------
const PAINT = { home: paintHome, sell: paintSell, orders: paintOrders, store: paintStore };
function paintNav() {
  const tabs = [["home", T.home, "home"], ["sell", T.sell, "camera"], ["orders", T.orders, "box"], ["store", T.store, "store"]];
  $("#mk-nav").innerHTML = tabs.map(([k, l, i]) => `<button type="button" class="${ui.tab === k ? "on" : ""}" data-tab="${k}">${ico(i, 22)}${esc(l)}${k === "orders" && ui.badge ? `<em>${ui.badge}</em>` : ""}</button>`).join("");
  for (const b of $("#mk-nav").querySelectorAll("[data-tab]")) b.onclick = () => go(b.dataset.tab);
}
function go(tab, repaint) {
  ui.tab = tab;
  for (const el of container.querySelectorAll(".mk-main")) el.hidden = el.dataset.tab !== tab;
  paintNav();
  if (repaint || !ui.painted.has(tab) || ui.stale.has(tab)) { ui.painted.add(tab); ui.stale.delete(tab); PAINT[tab](); }
}
function stale(...tabs) { for (const t of tabs) if (ui.painted.has(t)) ui.stale.add(t); }
function refreshStale() {
  if (layers.length || !ui.stale.has(ui.tab)) return;
  ui.stale.delete(ui.tab);
  if (ui.tab === "home") loadFeed(); else PAINT[ui.tab]();
}
let liveT = 0;
const offLive = kernel.on("market", (ev) => {
  if (!container.isConnected) { offLive(); return; }
  const ch = (ev && ev.changes) || [];
  if (!ch.length) return;
  ui.full.clear();
  if (ch.some((x) => x.t === "post" || x.t === "gone")) stale("home", "store");
  if (ch.some((x) => x.t === "bid" || x.t === "touch" || x.t === "deal")) { stale("orders"); ui.mine = null; }
  clearTimeout(liveT);
  liveT = setTimeout(() => {
    if (ui.tab === "home" && ui.stale.has("home") && !layers.length && tabEl("home").scrollTop > 200) return;
    refreshStale();
    if (ui.tab !== "orders") call("inbox", {}).then((l) => { ui.badge = l.filter((x) => isGoods(x.intent) && x.intent.side === "offer").length; paintNav(); }).catch(() => {});
  }, 800);
});
const offKey = kernel.on("key", (ev) => {
  if (!container.isConnected) { offKey(); return; }
  if (!ev || ["grant", "revoke", "held", "roles", "expired"].includes(ev.t)) { stale("store"); refreshStale(); }
});
container.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !layers.length) return;
  e.preventDefault();
  layers[layers.length - 1].close();
});

const cmd = target && typeof target === "object" ? String(target.cmd || "") : "";
const arg = target && typeof target === "object" ? target.arg : null;
if (cmd === "sell" && arg && arg.at) { const g = LT.Place.geo(arg.at); if (g) ui.draft = Object.assign(newDraft(), { near: true, at: g }); } // another program says where
go(PAINT[cmd === "tab" ? arg : cmd] ? (cmd === "tab" ? arg : cmd) : "home");
if (cmd === "open" && arg) openListing(String(arg));
if (cmd === "store" && arg) openStore(typeof arg === "string" ? { pub: arg, tid: "" } : arg, null);
call("inbox", {}).then((l) => { ui.badge = l.filter((x) => isGoods(x.intent) && x.intent.side === "offer").length; paintNav(); }).catch(() => {});
});
