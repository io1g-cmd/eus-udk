LT.registerApp("engine/filer", function (kernel, container, LT, target) {
// hub/filer — the signed tree, managed like a real file manager, and a reader for the web.
// Frames cannot embed other sites (frame-src 'none'); pages are fetched and shown as text.
// Every row is a path; what it holds depends on the view (consensus, mine, a chosen signer
// set, strangers, all claims). Desk mode: multi-select, clipboard, rename, duplicate, drag,
// import, export, sign / unsign, need, path laws, install, properties. Pick mode (shell.pick)
// reuses the same list and stays on EUS paths.
const { USER_ROOTS } = LT;
const pick = target && target.pick ? target : null;
const pickMode = pick ? (pick.mode || "any") : "";
const pickAllowSkip = !!(pick && pick.allowSkip);
const start = (target && Array.isArray(target.start) && target.start) || (pick && pick.start);
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const zh = (en, hant, hans) => {
  if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? hans : en;
};
const VIEWS = [["best", zh("Consensus", "共識", "共识")], ["own", zh("Mine", "我的", "我的")], ["signer", zh("Signers…", "指定簽署者…", "指定签署者…")], ["stranger", zh("Strangers", "陌生人", "陌生人")], ["all", zh("All claims", "全部宣告", "全部声明")]];
const ROOT_HINT = {
  hub: zh("Programs", "程式", "程序"), contact: zh("Contact cards", "名片", "名片"), profile: zh("Profiles & chats", "個人與聊天", "个人与聊天"),
  activity: zh("Private workspace", "私有工作區", "私有工作区"), store: zh("Long words & media", "長文與媒體", "长文与媒体"), topic: zh("Public square", "公共廣場", "公共广场"), key: zh("Grants & holdings", "授權與持有", "授权与持有"),
};
const BM_KEY = "filer-bm:" + String(kernel.id.pubHex || "").slice(0, 16);
const HIST_KEY = ["filer", "history"];
const HIST_MAX = 200;

const st = {
  cwd: Array.isArray(start) ? start.slice() : [], back: [], fwd: [], view: "best",
  sel: new Set(), anchor: "", rows: [], q: "", sort: { key: "name", dir: 1 }, layout: "list",
  clip: null, props: "", side: false, seq: 0, signers: { tags: [], tids: [], keys: [] },
  web: null, page: null, loaded: "", marks: [], hist: [], sug: -1,
};
const segsOf = (name) => [...st.cwd, name];
const keyOf = (segs) => segs.join("\n");
const fmtSize = (n) => {
  n = Number(n) || 0;
  if (!n) return "";
  if (n < 1024) return n + " B";
  const u = ["KB", "MB", "GB", "TB"]; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + u[i];
};
const fmtTime = (ts) => {
  if (!ts) return "";
  const d = new Date(ts), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString();
};
const extOf = (name) => { const n = String(name || ""); const i = n.lastIndexOf("."); return i > 0 ? n.slice(i + 1).toLowerCase() : ""; };
const KIND_OF_EXT = {
  img: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"], vid: ["mp4", "webm", "mov", "m4v", "mkv"],
  aud: ["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"], code: ["js", "mjs", "ts", "json", "css", "html", "py", "sh", "swift", "rs", "go", "c", "h", "cpp", "java", "kt", "yaml", "yml", "toml", "xml", "sql"],
  doc: ["txt", "md", "csv", "log", "rtf"], pdf: ["pdf"], zip: ["zip", "gz", "tar", "7z", "rar", "bin", "dmg"],
};
function kindOf(r) {
  if (r.dir && !r.data) return "dir";
  if (r.app) return "app";
  const x = extOf(r.name);
  for (const [k, list] of Object.entries(KIND_OF_EXT)) if (list.includes(x)) return k;
  const m = String((r.meta && r.meta.mime) || "");
  if (m.startsWith("image/")) return "img";
  if (m.startsWith("video/")) return "vid";
  if (m.startsWith("audio/")) return "aud";
  return "file";
}
const ICON = {
  dir: ["#4a8cf7", "▰"], app: ["#16a34a", "▶"], img: ["#f59e0b", "▣"], vid: ["#ef4444", "▶"], aud: ["#8b5cf6", "♪"],
  code: ["#0ea5e9", "</>"], doc: ["#64748b", "≡"], pdf: ["#dc2626", "PDF"], zip: ["#a16207", "▤"], file: ["#94a3b8", "·"],
};
function icoHtml(r) {
  const k = kindOf(r);
  const [c, g] = ICON[k];
  if (k === "dir") return `<span class="fx-ico dir" style="--c:${c}"><i></i>${r.data ? "<b>•</b>" : ""}</span>`;
  const x = extOf(r.name).slice(0, 4).toUpperCase();
  return `<span class="fx-ico" style="--c:${c}"><em>${esc(k === "file" && x ? x : g)}</em></span>`;
}

const STYLE = `
  .fx{display:flex;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font);position:relative;user-select:none;-webkit-user-select:none}
  .fx-side{flex:none;width:200px;display:flex;flex-direction:column;gap:2px;padding:10px 8px;overflow:auto;background:var(--lt-surface-2);border-right:1px solid var(--lt-border)}
  .fx-side h4{margin:12px 8px 4px;font-size:11px;font-weight:700;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.06em}
  .fx-side h4:first-child{margin-top:2px}
  .fx-side button{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
  .fx-side button:hover{background:color-mix(in srgb,var(--lt-accent) 8%,transparent)}
  .fx-side button.on{background:color-mix(in srgb,var(--lt-accent) 16%,transparent);color:var(--lt-accent);font-weight:600}
  .fx-side button small{margin-left:auto;color:var(--lt-muted);font-size:11px;font-weight:400}
  .fx-side .me{margin-top:auto;padding:8px;font:11px var(--lt-mono);color:var(--lt-muted);word-break:break-all}
  .fx-main{position:relative;flex:1;min-width:0;display:flex;flex-direction:column}
  .fx-tb{flex:none;display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .fx-tb button{flex:none;min-width:32px;height:32px;padding:0 8px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
  .fx-tb button:hover:not(:disabled){background:var(--lt-surface-2);border-color:var(--lt-border)}
  .fx-tb button:disabled{opacity:.35;cursor:default}
  .fx-tb button.on{color:var(--lt-accent);border-color:var(--lt-accent)}
  .fx-tb .pri{background:var(--lt-accent);color:#fff;font-weight:600}
  .fx-tb .pri:hover:not(:disabled){background:var(--lt-accent);filter:brightness(1.05)}
  .fx-crumb{flex:1;min-width:80px;position:relative;height:32px}
  .fx-crumb input{width:100%;height:32px;box-sizing:border-box;padding:0 10px;border:0;border-radius:8px;background:var(--lt-surface-2);color:inherit;font:12px var(--lt-mono);outline:none}
  .fx-crumb input.ghost{color:transparent}
  .fx-trail{position:absolute;z-index:2;left:0;right:0;top:0;height:32px;display:flex;align-items:center;padding:0 8px;overflow:hidden;pointer-events:none}
  .fx-trail[hidden]{display:none!important}
  .fx-trail button{pointer-events:auto;max-width:46%;border:0;background:transparent;color:inherit;font:12px var(--lt-mono);padding:0;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-trail button:hover{color:var(--lt-accent)}
  .fx-trail button:last-of-type{font-weight:700}
  .fx-trail .sep{color:var(--lt-muted);padding:0 1px}
  .fx-sug{position:absolute;z-index:70;left:0;right:0;top:calc(100% + 4px);max-height:260px;overflow:auto;padding:4px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface);box-shadow:0 12px 32px rgba(0,0,0,.22)}
  .fx-sug[hidden]{display:none!important}
  .fx-sug button{display:flex;gap:8px;align-items:center;width:100%;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:12px var(--lt-mono);text-align:left;cursor:pointer}
  .fx-sug button.on,.fx-sug button:hover{background:color-mix(in srgb,var(--lt-accent) 12%,transparent)}
  .fx-sug b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-sug small{margin-left:auto;color:var(--lt-muted);font-size:10px;flex:none}
  .fx-bbar{flex:none;display:flex;gap:4px;overflow:auto;padding:4px 8px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .fx-bbar:empty{display:none}
  .fx-bbar button{flex:none;max-width:180px;height:26px;padding:0 8px;border:0;border-radius:999px;background:var(--lt-surface-2);color:inherit;font:12px inherit;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-bbar button.on{color:var(--lt-accent);font-weight:700}
  .fx-web{flex:none;display:flex;flex-wrap:wrap;gap:6px;padding:6px 10px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .fx-web[hidden]{display:none!important}
  .fx-read{max-width:760px;margin:0 auto;padding:18px 16px 48px;line-height:1.55;user-select:text;-webkit-user-select:text}
  .fx-read h1{font-size:22px;margin:0 0 12px}
  .fx-read h2,.fx-read h3{margin:14px 0 6px}
  .fx-read p{margin:0 0 10px}
  .fx-read img{max-width:100%;height:auto;border-radius:8px}
  .fx-read a{color:var(--lt-accent);cursor:pointer}
  .fx-read pre{margin:0 0 10px;padding:8px;border-radius:7px;background:var(--lt-surface-2);font:12px var(--lt-mono);white-space:pre-wrap;word-break:break-word}
  .fx-src small{display:block;color:#d97706}
  .fx-q{flex:0 1 180px;min-width:80px;height:32px;box-sizing:border-box;padding:0 10px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:inherit;font:inherit;font-size:16px}
  @media (min-width:700px){.fx-q{font-size:13px}}
  .fx-view{flex:none;height:32px;padding:0 6px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:inherit;font:inherit}
  .fx-signers{flex:none;display:none;gap:6px;padding:6px 10px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .fx-signers.on{display:flex;flex-wrap:wrap}
  .fx-signers input{flex:1;min-width:120px;height:30px;padding:0 8px;border:1px solid var(--lt-border);border-radius:7px;background:var(--lt-surface-2);color:inherit;font:12px var(--lt-mono)}
  .fx-head{flex:none;display:grid;grid-template-columns:minmax(0,1fr) 110px 80px 96px;gap:8px;padding:6px 14px 6px 50px;border-bottom:1px solid var(--lt-border);font-size:11px;font-weight:700;color:var(--lt-muted);background:var(--lt-surface)}
  .fx-head button{border:0;background:transparent;color:inherit;font:inherit;text-align:left;padding:0;cursor:pointer}
  .fx-head button.on{color:var(--lt-accent)}
  .fx-list{flex:1;min-height:0;overflow:auto;outline:none;position:relative}
  .fx-list.drop{box-shadow:inset 0 0 0 2px var(--lt-accent)}
  .fx-row{display:grid;grid-template-columns:30px minmax(0,1fr) 110px 80px 96px;gap:8px;align-items:center;min-height:38px;padding:2px 14px 2px 12px;border-bottom:1px solid color-mix(in srgb,var(--lt-border) 55%,transparent);cursor:default}
  .fx-row:hover{background:color-mix(in srgb,var(--lt-accent) 5%,transparent)}
  .fx-row.sel{background:color-mix(in srgb,var(--lt-accent) 16%,transparent)}
  .fx-row.cut{opacity:.45}
  .fx-row.over{box-shadow:inset 0 0 0 2px var(--lt-accent)}
  .fx-row .nm{min-width:0;display:flex;flex-direction:column}
  .fx-row .nm b{display:flex;align-items:center;gap:8px;min-width:0;font-weight:500}
  .fx-row .nm b .fx-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-in{flex:none;padding:1px 6px;border-radius:999px;background:color-mix(in srgb,var(--lt-accent) 14%,transparent);color:var(--lt-muted);font-size:10px;font-style:normal;font-weight:550;letter-spacing:.01em}
  .fx-row .nm small{display:none;color:var(--lt-muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-row .c{font-size:12px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-row .c.warn{color:#d97706}
  .fx-row input.rn{width:100%;box-sizing:border-box;height:26px;padding:0 6px;border:1.5px solid var(--lt-accent);border-radius:6px;background:var(--lt-surface);color:inherit;font:inherit;font-size:16px;outline:none}
  .fx-ico{position:relative;width:28px;height:28px;border-radius:7px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--c) 16%,transparent);color:var(--c);font-weight:800;font-size:10px}
  .fx-ico em{font-style:normal}
  .fx-ico.dir{background:transparent}
  .fx-ico.dir i{position:absolute;inset:5px 2px 3px;border-radius:4px;background:var(--c)}
  .fx-ico.dir i::before{content:"";position:absolute;left:0;top:-3px;width:45%;height:5px;border-radius:3px 3px 0 0;background:var(--c)}
  .fx-ico.dir b{position:absolute;right:-2px;bottom:-2px;width:10px;height:10px;border-radius:50%;background:#16a34a;color:transparent;box-shadow:0 0 0 2px var(--lt-surface)}
  .fx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:6px;padding:10px}
  .fx-grid .fx-row{display:flex;flex-direction:column;align-items:center;gap:6px;min-height:0;padding:12px 6px;border:0;border-radius:10px;text-align:center}
  .fx-grid .fx-row .c{display:none}
  .fx-grid .fx-ico{width:52px;height:52px;border-radius:12px;font-size:14px}
  .fx-grid .fx-ico.dir i{inset:9px 4px 6px;border-radius:6px}
  .fx-grid .fx-row .nm{align-items:center;max-width:100%}
  .fx-grid .fx-row .nm b{white-space:normal;word-break:break-all;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .fx-grid .fx-row .nm b .fx-name{white-space:normal}
  .fx-grid .fx-row .nm small{display:block}
  .fx-empty{padding:48px 16px;text-align:center;color:var(--lt-muted);line-height:1.6}
  .fx-empty-acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px}
  .fx-empty-acts button{height:32px;padding:0 12px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:var(--lt-text);font:inherit;cursor:pointer}
  .fx-empty-acts button:hover:not(:disabled){border-color:var(--lt-accent);color:var(--lt-accent)}
  .fx-empty-acts button:disabled{opacity:.4;cursor:default}
  .fx-status{flex:none;display:flex;gap:12px;align-items:center;padding:5px 12px;border-top:1px solid var(--lt-border);background:var(--lt-surface);font-size:11.5px;color:var(--lt-muted)}
  .fx-status .sp{flex:1}
  .fx-up{display:none;background:#d97706!important;color:#fff!important}
  .fx-menu{position:fixed;z-index:80;min-width:210px;max-height:80vh;overflow:auto;padding:5px;border-radius:10px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:0 14px 40px rgba(0,0,0,.25)}
  .fx-menu button{display:flex;align-items:center;gap:10px;width:100%;padding:7px 10px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
  .fx-menu button:hover:not(:disabled){background:color-mix(in srgb,var(--lt-accent) 12%,transparent)}
  .fx-menu button:disabled{opacity:.4;cursor:default}
  .fx-menu button kbd{margin-left:auto;font:10.5px var(--lt-mono);color:var(--lt-muted)}
  .fx-menu button.danger{color:#dc2626}
  .fx-menu hr{border:0;border-top:1px solid var(--lt-border);margin:4px 2px}
  .fx-props{flex:none;width:320px;display:none;flex-direction:column;border-left:1px solid var(--lt-border);background:var(--lt-surface);overflow:auto;user-select:text;-webkit-user-select:text}
  .fx-props.on{display:flex}
  .fx-props .hd{position:sticky;top:0;display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border)}
  .fx-props .hd b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fx-props .hd button{border:0;background:transparent;color:inherit;font-size:16px;cursor:pointer}
  .fx-props section{padding:10px 12px;border-bottom:1px solid var(--lt-border)}
  .fx-props h5{margin:0 0 6px;font-size:11px;font-weight:700;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.05em}
  .fx-kv{display:grid;grid-template-columns:84px minmax(0,1fr);gap:4px 8px;font-size:12px}
  .fx-kv span{color:var(--lt-muted)}
  .fx-kv code{font:11.5px var(--lt-mono);word-break:break-all}
  .fx-props pre{margin:0;padding:8px;border-radius:7px;background:var(--lt-surface-2);font:11px var(--lt-mono);white-space:pre-wrap;word-break:break-all;max-height:220px;overflow:auto}
  .fx-sig{display:flex;align-items:center;gap:8px;padding:5px 0;font-size:12px}
  .fx-sig code{font:11px var(--lt-mono);color:var(--lt-muted)}
  .fx-sig .win{color:var(--lt-accent);font-weight:700}
  .fx-law{display:flex;gap:6px;margin-top:6px}
  .fx-law input{flex:1;min-width:0;height:30px;padding:0 8px;border:1px solid var(--lt-border);border-radius:7px;background:var(--lt-surface-2);color:inherit;font:12px var(--lt-mono)}
  .fx-btn{height:30px;padding:0 10px;border:1px solid var(--lt-border);border-radius:7px;background:var(--lt-surface);color:inherit;font:inherit;font-size:12px;cursor:pointer}
  .fx-btn.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
  .fx-acts{display:flex;flex-wrap:wrap;gap:6px}
  .fx-imp{position:absolute;inset:0;z-index:60;display:flex;flex-direction:column;background:var(--lt-surface)}
  .fx-imp .hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border)}
  .fx-imp .hd b{flex:1}
  .fx-imp .list{flex:1;overflow:auto;padding:8px 10px}
  .fx-imp .it{display:flex;gap:10px;align-items:center;padding:10px;border:1px solid var(--lt-border);border-radius:10px;margin:0 0 6px;cursor:pointer}
  .fx-imp .it.on{border-color:var(--lt-accent);background:color-mix(in srgb,var(--lt-accent) 10%,transparent)}
  .fx-imp .it small{display:block;color:var(--lt-muted);font:11px var(--lt-mono)}
  .fx-pickbar{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .fx-pickbar b{flex:1;font-size:15px}
  .fx-pickbar button{height:34px;padding:0 14px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface-2);color:inherit;font:inherit;font-weight:600;cursor:pointer}
  .fx-pickbar button.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
  .fx-pickbar button:disabled{opacity:.45}
  .fx-mb{display:none!important}
  @media (max-width:720px){
    .fx-side{position:absolute;z-index:30;left:0;top:0;bottom:0;box-shadow:8px 0 24px rgba(0,0,0,.2);display:none}
    .fx.side .fx-side{display:flex}
    .fx-mb{display:inline-flex!important}
    .fx-head{display:none}
    .fx-row{grid-template-columns:34px minmax(0,1fr) auto;min-height:52px}
    .fx-row .c{display:none}
    .fx-row .c.m{display:block}
    .fx-row .nm small{display:block}
    .fx-props{position:absolute;z-index:40;inset:0;width:auto}
    /* Two rows: where you are (nav + path), then what to do (filter, view, new). */
    .fx-tb{flex-wrap:wrap;row-gap:6px;padding:6px 8px}
    .fx-tb button{min-width:36px;height:36px;padding:0 6px}
    .fx-crumb{flex:1 1 140px;min-width:0;height:36px}
    .fx-crumb input{height:36px;font-size:16px}
    .fx-trail{height:36px}
    .fx-trail button{font-size:16px}
    .fx-q{order:10;flex:1 1 120px;min-width:0;height:36px}
    .fx-view{order:11;flex:0 1 auto;max-width:42%;height:36px}
    #fx-layout{order:12}#fx-new{order:13}.fx-up{order:14}
  }
  .fx-sheet{position:absolute;inset:0;z-index:70;display:flex;flex-direction:column;background:var(--lt-surface,#fff);color:var(--lt-text,#1c1915)}
  .fx-sheet .hd,.fx-sheet .ft{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border)}
  .fx-sheet .ft{border-bottom:0;border-top:1px solid var(--lt-border);justify-content:flex-end}
  .fx-sheet .hd b{flex:1;font-size:16px}
  .fx-sheet .bd{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
  .fx-rec{display:flex;flex-direction:column;gap:4px}
  .fx-rec>span{font-size:11px;font-weight:650;color:var(--lt-muted)}
  .fx-chips{display:flex;flex-wrap:wrap;gap:6px}
  .fx-chips button{border:1px solid var(--lt-border);border-radius:999px;background:var(--lt-surface-2);color:inherit;font:inherit;font-size:12px;padding:6px 10px;cursor:pointer}
  .fx-chips button.on{border-color:var(--lt-accent);color:var(--lt-accent);font-weight:650}
  .fx-types{display:flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:10px;background:var(--lt-surface-2)}
  .fx-types button{flex:1 1 30%;border:0;border-radius:8px;background:transparent;color:var(--lt-text);font:600 13px var(--lt-font,inherit);padding:8px 10px;white-space:nowrap;cursor:pointer}
  .fx-types button.on{background:var(--lt-surface,#fff);color:var(--lt-text);box-shadow:0 1px 2px rgba(0,0,0,.12)}
  .fx-seg{display:flex;flex-direction:column;gap:4px}
  .fx-seg-row{display:flex;flex-wrap:nowrap;gap:2px;padding:2px;border-radius:10px;background:var(--lt-surface-2)}
  .fx-seg-row button{flex:1 1 50%;min-width:0;border:0;border-radius:8px;background:transparent;color:var(--lt-muted);font:600 13px var(--lt-font,inherit);padding:8px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
  .fx-seg-row button.on{background:var(--lt-surface,#fff);color:var(--lt-text);box-shadow:0 1px 2px rgba(0,0,0,.12)}
  .fx-hint{margin:0;font-size:12px;line-height:1.3;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .fx-sheet label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--lt-muted)}
  .fx-sheet input,.fx-sheet textarea,.fx-sheet select{box-sizing:border-box;width:100%;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;padding:8px 10px}
  @media (min-width:700px){.fx-sheet input,.fx-sheet textarea,.fx-sheet select{font-size:13px}}
  .fx-sheet textarea{min-height:120px;font-family:var(--lt-mono);resize:vertical}
  .fx-sheet .pair{display:flex;gap:8px;flex-wrap:wrap}
  .fx-sheet .pair label{flex:1;min-width:140px}
  .fx-under{display:flex;flex-direction:column;gap:2px;margin-top:-6px;padding:0 10px}
  .fx-sheet .fx-path{margin:0;font-family:var(--lt-font,inherit);font-size:12px;line-height:1.35;font-weight:400;font-variant-numeric:tabular-nums;color:var(--lt-muted);word-break:break-all}
  .fx-warn{margin:0;color:#d97706;font-family:var(--lt-font,inherit);font-size:12px;line-height:1.35}
  .fx-sheet [hidden]{display:none!important}
`;

container.innerHTML = `<style>${STYLE}</style>
<div class="fx" id="fx">
  ${pick ? "" : `<nav class="fx-side" id="fx-side"></nav>`}
  <div class="fx-main" id="fx-main">
    ${pick ? `<div class="fx-pickbar"><button type="button" id="fx-x">${esc(zh("Cancel", "取消", "取消"))}</button><b>${esc(pickMode === "dir" ? zh("Choose folder", "選擇資料夾", "选择文件夹") : pickMode === "file" ? zh("Choose file", "選擇檔案", "选择文件") : zh("Choose", "選擇", "选择"))}</b>
      ${pickAllowSkip ? `<button type="button" id="fx-skip">${esc(zh("Skip", "略過", "跳过"))}</button>` : ""}<button type="button" class="pri" id="fx-ok" disabled>${esc(zh("Select", "選取", "选取"))}</button></div>` : ""}
    <div class="fx-tb">
      ${pick ? "" : `<button type="button" class="fx-mb" id="fx-mb" title="Places">☰</button>`}
      <button type="button" id="fx-back" title="Back (⌘[)">‹</button><button type="button" id="fx-fwd" title="Forward (⌘])">›</button><button type="button" id="fx-reload" title="Reload">↻</button><button type="button" id="fx-home" title="Home">⌂</button><button type="button" id="fx-upb" title="Up (⌘↑)">↑</button>
      <div class="fx-crumb" id="fx-crumb"><div class="fx-trail" id="fx-trail" hidden></div><input id="fx-addr" spellcheck="false" autocomplete="off" aria-label="Address"><div class="fx-sug" id="fx-sug" hidden></div></div>
      ${pick ? "" : `<button type="button" id="fx-star" title="Bookmark">☆</button>`}
      <input class="fx-q" id="fx-q" placeholder="${esc(zh("Filter", "篩選", "筛选"))}" spellcheck="false">
      ${pick ? `<button type="button" id="fx-new" title="${esc(zh("New folder", "新資料夾", "新建文件夹"))}">＋▰</button>` : `<select class="fx-view" id="fx-view">${VIEWS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select>
      <button type="button" id="fx-layout" title="List / grid">▦</button><button type="button" id="fx-new" title="${esc(zh("New", "新增", "新建"))}">＋</button>
      <button type="button" class="fx-up" id="fx-selfup">${esc(zh("Update Filer", "更新 Filer", "更新 Filer"))}</button>`}
    </div>
    ${pick ? "" : `<div class="fx-bbar" id="fx-bbar"></div><div class="fx-web" id="fx-web" hidden>
      <button type="button" class="fx-btn" id="fx-save">${esc(zh("Save to EUS", "存到 EUS", "存到 EUS"))}</button>
      <button type="button" class="fx-btn" id="fx-getapp">${esc(zh("Install as app", "安裝為程式", "安装为程序"))}</button>
      <button type="button" class="fx-btn" id="fx-out">${esc(zh("Open outside", "在外部開啟", "在外部打开"))}</button>
      <button type="button" class="fx-btn" id="fx-copyl">${esc(zh("Copy link", "複製連結", "复制链接"))}</button>
    </div><div class="fx-signers" id="fx-signers"><input id="fx-s-tags" placeholder="tags, comma"><input id="fx-s-tids" placeholder="TraceIDs, comma"><input id="fx-s-keys" placeholder="keys, comma"></div>`}
    <div class="fx-head" id="fx-head">${[["name", zh("Name", "名稱", "名称")], ["state", zh("Signed", "簽署", "签署")], ["size", zh("Size", "大小", "大小")], ["time", zh("Modified", "修改", "修改")]].map(([k, l]) => `<button type="button" data-sort="${k}">${esc(l)}</button>`).join("")}</div>
    <div class="fx-list" id="fx-list" tabindex="0"></div>
    <div class="fx-status" id="fx-status"></div>
    </div>
  ${pick ? "" : `<aside class="fx-props" id="fx-props"></aside>`}
  </div>`;
const $ = (id) => container.querySelector("#" + id);
const fx = $("fx");

// ---- data ---------------------------------------------------------------------------------
function readOpts() {
  if (pick || st.view === "best") return {};
  if (st.view === "signer") return { view: "signer", signers: st.signers };
  return { view: st.view };
}
function viewHash(s) {
  const v = pick ? "best" : st.view;
  if (v === "own") return s.own && s.own.hash;
  if (v === "signer") return s.signer[0] && s.signer[0].hash;
  if (v === "stranger") return s.stranger[0] && s.stranger[0].hash;
  return s.cons && s.cons.hash;
}
function showEntry(r) {
  const v = pick ? "best" : st.view;
  if (v === "all" || v === "best") return true;
  if (r.dir) return true;
  if (v === "own") return !!r.s.own;
  if (v === "signer") return r.s.signer.length > 0;
  if (v === "stranger") return r.s.stranger.length > 0;
  return true;
}
async function readRow(e) {
  const segs = segsOf(e.name);
  const ins = await kernel.db.inspect(segs, pick ? {} : { signers: st.signers }).catch(() => ({}));
  const s = { cons: e.verdict || ins.best, own: ins.own, signer: ins.signer || [], stranger: ins.stranger, n: ins.n || 0, scope: ins.scope, claims: ins.claims || [] };
  const r = {
    name: e.name, segs, e, s,
    dir: !!(e.isDir || e.standard || e.hasChildren || e.hasNavChildren),
    enter: e.enterName || (e.isDir || e.standard ? e.name : LT.PathDB.stem(e.name)),
    ts: Math.max(0, ...s.claims.map((c) => c.ts || 0)),
  };
  r.hash = viewHash(s);
  r.data = !!(r.hash && !e.isDir && !e.standard);
  if (r.data) {
    r.meta = await kernel.db.meta(segs).catch(() => null) || {};
    r.size = Number(r.meta.size) || 0;
    r.local = await kernel.blobs.has(r.hash).catch(() => false);
    if (!r.local) r.prog = await kernel.blobs.progress(r.hash).catch(() => null);
    else if (!r.size) {
      // Older writes carry no size in meta; the bytes here are the answer.
      const b = await kernel.blobs.get(r.hash).catch(() => null);
      if (b) r.size = b.length;
    }
    r.app = kernel.looksLikeHubProgram(segs) && (!extOf(e.name) || /^(js|html|htm)$/.test(extOf(e.name)));
  }
  return r;
}
function stateText(r) {
  if (r.dir && !r.data) return r.s.n ? r.s.n + " sig" : "";
  const bits = [];
  if (r.s.own) bits.push(zh("mine", "我", "我"));
  if (r.s.cons && r.s.cons.votes >= 2) bits.push(r.s.cons.votes + " ✓");
  else if (r.s.n > 1) bits.push(r.s.n + " sig");
  return bits.join(" · ");
}
function sortRows(rows) {
  const { key, dir } = st.sort;
  const f = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    size: (a, b) => (a.size || 0) - (b.size || 0),
    time: (a, b) => (a.ts || 0) - (b.ts || 0),
    state: (a, b) => (a.s.n || 0) - (b.s.n || 0),
  }[key];
  return rows.sort((a, b) => (b.dir && !b.data) - (a.dir && !a.data) || dir * f(a, b) || a.name.localeCompare(b.name));
}

// ---- location (one stack for EUS folders and web pages) ------------------------------------
function place() { return { web: st.web || null, segs: st.cwd.slice() }; }
function samePlace(a, b) {
  if (!a || !b || !!a.web !== !!b.web) return false;
  return a.web ? a.web === b.web : keyOf(a.segs || []) === keyOf(b.segs || []);
}
function applyPlace(p) {
  st.web = p && p.web ? p.web : null;
  st.cwd = ((p && p.segs) || []).slice();
  if (!st.web) { st.page = null; st.loaded = ""; }
  else if (st.loaded !== st.web) { st.page = null; st.loaded = ""; }
  st.sel.clear();
  st.anchor = "";
  if (st.web) { st.props = ""; const box = $("fx-props"); if (box) box.classList.remove("on"); }
  if (window.matchMedia && matchMedia("(max-width:720px)").matches) fx.classList.remove("side");
  render();
}
function go(next, opts) {
  const dest = { web: null, segs: (next || []).slice() };
  if (samePlace(place(), dest)) return;
  if (!(opts && opts.hist === false)) { st.back.push(place()); st.fwd = []; }
  applyPlace(dest);
  remember("/" + dest.segs.join("/"), dest.segs[dest.segs.length - 1] || "/");
}
function goWeb(url, opts) {
  if (pick) return;
  url = String(url || "").trim();
  if (!url) return;
  const dest = { web: url, segs: st.cwd.slice() };
  if (samePlace(place(), dest)) { st.loaded = ""; return render(); }
  if (!(opts && opts.hist === false)) { st.back.push(place()); st.fwd = []; }
  applyPlace(dest);
}
function goBack() { if (!st.back.length) return; st.fwd.push(place()); applyPlace(st.back.pop()); }
function goFwd() { if (!st.fwd.length) return; st.back.push(place()); applyPlace(st.fwd.pop()); }
function goUp() { if (!st.web && st.cwd.length) go(st.cwd.slice(0, -1)); }
function goHome() { go([]); }
function reload() { if (st.web) { st.loaded = ""; return render(); } render(); }

function homeish() {
  return st.cwd.length >= 3 && st.cwd[1] === kernel.id.traceid && st.cwd[2] === kernel.id.pubHex
    && ["profile", "activity", "store", "contact"].includes(st.cwd[0]);
}
function locText() {
  if (st.web) return st.web;
  if (!st.cwd.length) return "/";
  if (homeish()) return "/" + st.cwd[0] + "/~" + (st.cwd.length > 3 ? "/" + st.cwd.slice(3).join("/") : "");
  return "/" + st.cwd.join("/");
}
function curRef() { return st.web || ("/" + st.cwd.join("/")); }
function expandTilde(path) {
  const out = [];
  for (const p of String(path || "").split("/").filter((x) => x !== "")) {
    if (p === "~") out.push(kernel.id.traceid, kernel.id.pubHex);
    else out.push(p);
  }
  return out;
}
function fileExts() { return new Set(Object.values(KIND_OF_EXT).flat()); }
function isBareDomain(s) {
  if (/\s/.test(s)) return false;
  const m = String(s).match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d{2,5})?(\/\S*)?$/i);
  if (!m || !/[a-z]/i.test(m[1].split(".").pop())) return false;
  const labels = m[1].split(".");
  if (labels.length === 2 && !m[3] && fileExts().has(labels.pop().toLowerCase())) return false;
  return true;
}
function parseOmni(raw) {
  let s = String(raw || "").trim();
  if (!s) return { kind: "stay" };
  if (/^eus:/i.test(s)) return { kind: "eus", segs: expandTilde(s.replace(/^eus:\/*/i, "/")) };
  if (/^https?:\/\//i.test(s)) return { kind: "web", url: s };
  if (s.startsWith("//")) return { kind: "web", url: "https:" + s };
  if (s.startsWith("/")) return { kind: "eus", segs: expandTilde(s) };
  const head = s.split("/")[0];
  if (USER_ROOTS.some((r) => r[0] === head) && !/\s/.test(s)) return { kind: "eus", segs: expandTilde("/" + s) };
  if (isBareDomain(s)) return { kind: "web", url: "https://" + s };
  return { kind: "filter", q: s };
}
function labelOf(ref) {
  if (/^https?:/i.test(ref)) { try { return new URL(ref).hostname; } catch { return ref; } }
  const segs = String(ref || "").split("/").filter(Boolean);
  return segs[segs.length - 1] || "/";
}
function fileNameFromUrl(url) {
  try {
    const u = new URL(url);
    const name = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || u.hostname);
    return name.replace(/[\n/\\]/g, "_").replace(/^\.+/, "").slice(0, 120) || "page";
  } catch { return "page"; }
}
function appLeaf(url) {
  const leaf = fileNameFromUrl(url);
  return /\.(js|html|htm)$/i.test(leaf) ? leaf.slice(0, 80) : "";
}

function paintOmni() {
  const a = $("fx-addr");
  if (!a) return;
  if (document.activeElement !== a) a.value = locText();
  paintTrail();
}
function paintTrail() {
  const trail = $("fx-trail");
  const addr = $("fx-addr");
  if (!trail || !addr) return;
  if (st.web || document.activeElement === addr) {
    trail.hidden = true;
    addr.classList.remove("ghost");
    return;
  }
  const parts = [[]];
  let html = `<button type="button" data-i="0">/</button>`;
  st.cwd.forEach((name, i) => {
    parts.push(st.cwd.slice(0, i + 1));
    html += `${i ? `<span class="sep">/</span>` : ""}<button type="button" data-i="${i + 1}">${esc(name)}</button>`;
  });
  trail.innerHTML = html;
  for (const b of trail.querySelectorAll("button")) b.onmousedown = (e) => {
    e.preventDefault();
    go(parts[+b.dataset.i]);
  };
  trail.hidden = false;
  addr.classList.add("ghost");
}
function hideSug() { const b = $("fx-sug"); if (b) { b.hidden = true; b.innerHTML = ""; } st.sug = -1; }
function suggestions(q) {
  const s = String(q || "").trim().toLowerCase();
  const out = [];
  const push = (ref, title, kind) => {
    if (!ref || out.some((x) => x.ref === ref)) return;
    if (pick && /^https?:/i.test(ref)) return;
    out.push({ ref, title: title || labelOf(ref), kind });
  };
  const hit = (ref, title) => !s || String(ref).toLowerCase().includes(s) || String(title || "").toLowerCase().includes(s);
  for (const m of st.marks) if (hit(m.ref, m.title)) push(m.ref, m.title, "bookmark");
  for (const h of st.hist) if (hit(h.ref, h.title)) push(h.ref, h.title, "history");
  for (const r of USER_ROOTS) {
    const ref = "/" + r[0];
    if (hit(ref, ROOT_HINT[r[0]] || r[0])) push(ref, "/" + r[0], "root");
  }
  return out.slice(0, 12);
}
function paintSug() {
  const box = $("fx-sug");
  const addr = $("fx-addr");
  if (!box || !addr) return;
  const items = document.activeElement === addr ? suggestions(addr.value) : [];
  if (!items.length) { hideSug(); return; }
  box.hidden = false;
  box.innerHTML = items.map((it, i) => `<button type="button" data-ref="${esc(it.ref)}" class="${i === st.sug ? "on" : ""}"><b>${esc(it.title)}</b><small>${esc(it.kind)}</small></button>`).join("");
  for (const b of box.querySelectorAll("button")) b.onmousedown = (e) => { e.preventDefault(); hideSug(); openRef(b.dataset.ref); addr.blur(); paintOmni(); };
}
function commitOmni(raw) {
  const q = parseOmni(raw);
  const addr = $("fx-addr");
  if (q.kind === "stay") { if (addr) addr.value = locText(); return; }
  if (q.kind === "web") {
    if (pick) { if (addr) addr.value = locText(); return; }
    return goWeb(q.url);
  }
  if (q.kind === "eus") return go(q.segs);
  st.q = q.q || "";
  const inp = $("fx-q"); if (inp) inp.value = st.q;
  if (st.web) go(st.cwd.slice());
  else paintList();
}
function openRef(ref) {
  if (!ref) return;
  if (/^https?:\/\//i.test(ref)) return goWeb(ref);
  if (/^eus:/i.test(ref)) return go(expandTilde(ref.replace(/^eus:\/*/i, "/")));
  if (ref.startsWith("/")) return go(expandTilde(ref));
  go(String(ref).split("/").filter(Boolean));
}
function wireOmni() {
  const addr = $("fx-addr");
  if (!addr) return;
  addr.onfocus = () => { addr.select(); st.sug = -1; paintTrail(); paintSug(); };
  addr.oninput = () => { st.sug = -1; paintSug(); };
  addr.onkeydown = (e) => {
    const buttons = [...($("fx-sug") && !$("fx-sug").hidden ? $("fx-sug").querySelectorAll("button") : [])];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!buttons.length) return;
      e.preventDefault();
      st.sug = e.key === "ArrowDown" ? Math.min(buttons.length - 1, st.sug + 1) : Math.max(0, st.sug - 1);
      buttons.forEach((b, i) => b.classList.toggle("on", i === st.sug));
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); hideSug(); addr.value = locText(); addr.blur(); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      if (st.sug >= 0 && buttons[st.sug]) { openRef(buttons[st.sug].dataset.ref); hideSug(); addr.blur(); paintOmni(); return; }
      commitOmni(addr.value);
      hideSug();
      addr.blur();
      paintOmni();
    }
  };
  addr.onblur = () => setTimeout(() => { if (document.activeElement !== addr) { hideSug(); paintOmni(); } }, 160);
}

async function histLoad() {
  try {
    const v = kernel.local && kernel.local.get ? await kernel.local.get(HIST_KEY) : await kernel.call("local.get", [HIST_KEY]);
    return Array.isArray(v) ? v.slice(0, HIST_MAX) : [];
  } catch { return []; }
}
async function remember(ref, title) {
  ref = String(ref || "");
  if (!ref || ref === "/") return;
  const row = { ref, title: String(title || labelOf(ref)).slice(0, 200), at: Date.now() };
  st.hist = [row, ...(st.hist || []).filter((x) => x.ref !== ref)].slice(0, HIST_MAX);
  try {
    if (kernel.local && kernel.local.set) await kernel.local.set(HIST_KEY, st.hist);
    else await kernel.call("local.set", [HIST_KEY, st.hist]);
  } catch {}
}
async function migrateMarks() {
  let raw = null;
  try { raw = localStorage.getItem(BM_KEY); } catch { return; }
  if (raw == null) return;
  let list = [];
  try { list = JSON.parse(raw); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  for (const p of list) {
    const segs = Array.isArray(p) ? p.map(String).filter(Boolean) : String(p || "").split("/").filter(Boolean);
    if (segs.length) await kernel.call("marks.add", { path: segs, title: segs[segs.length - 1] || "/" });
  }
  try { localStorage.removeItem(BM_KEY); } catch {}
}
async function reloadMarks() {
  st.marks = await kernel.call("marks.list").catch(() => st.marks) || [];
  paintMarks();
  paintStar();
}
async function toggleStar() {
  const ref = curRef();
  const title = st.web ? ((st.page && st.page.title) || ref) : (st.cwd[st.cwd.length - 1] || "/");
  if (st.marks.some((m) => m.ref === ref)) await kernel.call("marks.remove", ref);
  else await kernel.call("marks.add", { ref, title });
  await reloadMarks();
}
function paintStar() {
  const b = $("fx-star");
  if (!b) return;
  const on = st.marks.some((m) => m.ref === curRef());
  b.classList.toggle("on", on);
  b.textContent = on ? "★" : "☆";
}
function popup(x, y, items) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "fx-menu";
  m.innerHTML = items.map((it, i) => `<button type="button" data-i="${i}" class="${it.danger ? "danger" : ""}">${esc(it.label)}</button>`).join("");
  container.appendChild(m);
  const rr = m.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(window.innerWidth - rr.width - 6, x)) + "px";
  m.style.top = Math.max(6, Math.min(window.innerHeight - rr.height - 6, y)) + "px";
  for (const b of m.querySelectorAll("[data-i]")) b.onclick = () => { closeMenu(); items[+b.dataset.i].fn(); };
  setTimeout(() => document.addEventListener("pointerdown", function away(e) { if (!m.contains(e.target)) { closeMenu(); document.removeEventListener("pointerdown", away, true); } }, true), 0);
}
function removeMark(m, x, y) {
  popup(x, y, [{ label: zh("Remove", "移除", "移除"), danger: true, fn: async () => { await kernel.call("marks.remove", m.ref); await reloadMarks(); } }]);
}
function paintMarks() {
  const bar = $("fx-bbar");
  if (!bar) return;
  const here = curRef();
  bar.innerHTML = st.marks.map((m, i) => `<button type="button" data-m="${i}" class="${m.ref === here ? "on" : ""}" title="${esc(m.ref)}">${esc(m.title || labelOf(m.ref))}</button>`).join("");
  for (const b of bar.querySelectorAll("[data-m]")) {
    const m = st.marks[+b.dataset.m];
    if (!m) continue;
    b.onclick = () => openRef(m.ref);
    b.oncontextmenu = (e) => { e.preventDefault(); removeMark(m, e.clientX, e.clientY); };
  }
}
function paintSide() {
  const side = $("fx-side");
  if (!side) return;
  const here = st.web ? "\0" : keyOf(st.cwd);
  const btn = (segs, label, hint) => `<button type="button" data-go="${esc(segs.join("/"))}" class="${keyOf(segs) === here ? "on" : ""}" title="/${esc(segs.join("/"))}">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ""}</button>`;
  const homes = [
    [kernel.trust.home(), zh("My card", "我的名片", "我的名片")],
    [kernel.trust.profileHome(), zh("My profile", "我的資料", "我的资料")],
    [kernel.trust.activityHome ? kernel.trust.activityHome() : ["activity", kernel.id.traceid, kernel.id.pubHex], zh("My activity", "我的 Activity", "我的 Activity")],
    [["store", kernel.id.traceid, kernel.id.pubHex], zh("My store", "我的 Store", "我的 Store")],
  ];
  side.innerHTML = `<h4>${esc(zh("Roots", "根", "根"))}</h4>${USER_ROOTS.map((r) => btn(r, "/" + r[0], ROOT_HINT[r[0]] || "")).join("")}
    <h4>${esc(zh("Mine", "我的", "我的"))}</h4>${homes.map(([p, l]) => btn(p, l, "")).join("")}
    <div class="me">${esc(kernel.id.traceid)}<br>${esc(kernel.id.pubHex.slice(0, 16))}…</div>`;
  for (const b of side.querySelectorAll("[data-go]")) b.onclick = () => go(b.dataset.go.split("/").filter(Boolean));
}
function paintChrome() {
  paintOmni();
  paintMarks();
  paintStar();
  paintSide();
  $("fx-back").disabled = !st.back.length;
  $("fx-fwd").disabled = !st.fwd.length;
  $("fx-upb").disabled = !!st.web || !st.cwd.length;
  const web = $("fx-web");
  if (web) web.hidden = !st.web;
  if ($("fx-head")) $("fx-head").style.display = st.web || st.layout === "grid" ? "none" : "";
  for (const id of ["fx-q", "fx-view", "fx-layout", "fx-new"]) { const el = $(id); if (el) el.hidden = !!st.web; }
  paintWebActs();
}

// ---- render ---------------------------------------------------------------------------------
async function render() {
  const seq = ++st.seq;
  paintChrome();
  const list = $("fx-list");
  if (st.web) {
    if (st.loaded !== st.web) await loadWeb(seq);
    else paintReader();
    paintStatus();
    return;
  }
  if (!st.rows.length || st.rowsAt !== keyOf(st.cwd)) list.innerHTML = `<div class="fx-empty">…</div>`;
  const entries = await kernel.listStandard(st.cwd).catch(() => []);
  if (seq !== st.seq) return;
  const rows = [];
  for (const e of entries) {
    const r = await readRow(e);
    if (seq !== st.seq) return;
    if (showEntry(r)) rows.push(r);
  }
  st.rows = sortRows(rows);
  st.rowsAt = keyOf(st.cwd);
  paintList();
}
function visibleRows() {
  const q = st.q.trim().toLowerCase();
  return q ? st.rows.filter((r) => r.name.toLowerCase().includes(q)) : st.rows;
}
function paintList() {
  if (st.web) return;
  const list = $("fx-list");
  const rows = visibleRows();
  const head = $("fx-head");
  head.style.display = st.layout === "grid" ? "none" : "";
  for (const b of head.querySelectorAll("[data-sort]")) {
    const on = b.dataset.sort === st.sort.key;
    b.classList.toggle("on", on);
    b.textContent = b.textContent.replace(/ [▲▼]$/, "") + (on ? (st.sort.dir > 0 ? " ▲" : " ▼") : "");
  }
  if (!rows.length) {
    const title = st.q ? zh("No match", "沒有符合", "没有匹配") : st.view === "best" || pick ? zh("Empty folder", "空資料夾", "空文件夹") : zh("Nothing in this view", "此檢視沒有內容", "此视图没有内容");
    const acts = st.q ? "" : `<div class="fx-empty-acts">
      <button type="button" data-e="dir">${esc(zh("New folder", "新資料夾", "新建文件夹"))}</button>
      <button type="button" data-e="file">${esc(zh("New text file", "新文字檔", "新建文本文件"))}</button>
      <button type="button" data-e="paste"${st.clip ? "" : " disabled"}>${esc(zh("Paste", "貼上", "粘贴"))}</button>
      <button type="button" data-e="up">${esc(zh("Upload", "上傳", "上传"))}</button>
    </div>`;
    list.innerHTML = `<div class="fx-empty">${esc(title)}${acts}</div>`;
    for (const b of list.querySelectorAll("[data-e]")) b.onclick = () => {
      const a = b.dataset.e;
      if (a === "dir") newItem("dir");
      else if (a === "file") newItem("file");
      else if (a === "paste") paste();
      else pickImport(false);
    };
    paintStatus();
    paintPickOk();
    return;
  }
  const cut = st.clip && st.clip.mode === "cut" ? new Set(st.clip.items.map(keyOf)) : new Set();
  const html = rows.map((r) => {
    const miss = r.data && !r.local;
    const size = r.data ? (miss ? (r.prog && r.prog.total ? r.prog.pct + "%" : zh("missing", "未下載", "未下载")) : fmtSize(r.size)) : "";
    const sub = [stateText(r), r.data ? size : "", fmtTime(r.ts)].filter(Boolean).join(" · ");
    const inside = !!(r.data && r.e && r.e.hasNavChildren);
    return `<div class="fx-row${st.sel.has(r.name) ? " sel" : ""}${cut.has(keyOf(r.segs)) ? " cut" : ""}" data-n="${esc(r.name)}" draggable="${pick ? "false" : "true"}">
      ${icoHtml(r)}<div class="nm"><b><span class="fx-name">${esc(r.name)}</span>${inside ? `<i class="fx-in" title="has items inside">has items inside</i>` : ""}</b><small>${esc(sub)}</small></div>
      <div class="c">${esc(stateText(r))}</div><div class="c${miss ? " warn" : ""}">${esc(size)}</div><div class="c">${esc(fmtTime(r.ts))}</div>
      <div class="c m" style="display:none"></div></div>`;
  }).join("");
  list.innerHTML = st.layout === "grid" ? `<div class="fx-grid">${html}</div>` : html;
  bindRows();
  paintStatus();
  paintPickOk();
  if (st.props) paintProps();
}
function paintStatus() {
  const el = $("fx-status");
  if (st.web) {
    const p = st.page;
    el.innerHTML = `<span>${esc((p && p.mime) || "…")}</span>${p && p.size ? `<span>${esc(fmtSize(p.size))}</span>` : ""}<span class="sp"></span><span>${esc(st.web)}</span>`;
    return;
  }
  const rows = visibleRows();
  const sel = rows.filter((r) => st.sel.has(r.name));
  const bytes = (sel.length ? sel : rows).reduce((n, r) => n + (r.size || 0), 0);
  const missing = rows.filter((r) => r.data && !r.local).length;
  el.innerHTML = `<span>${rows.length} ${esc(zh("items", "項", "项"))}</span>${sel.length ? `<span>${sel.length} ${esc(zh("selected", "已選", "已选"))}</span>` : ""}<span>${fmtSize(bytes)}</span>
    ${missing ? `<span style="color:#d97706">${missing} ${esc(zh("not downloaded", "未下載", "未下载"))}</span>` : ""}<span class="sp"></span>
    ${st.clip ? `<span>${esc(st.clip.mode === "cut" ? zh("Cut", "剪下", "剪切") : zh("Copied", "已複製", "已复制"))}: ${st.clip.items.length}</span>` : ""}
    <span>${esc((VIEWS.find(([k]) => k === st.view) || [])[1] || "")}</span>`;
}

// ---- web reader (scripts in the page are never run) -----------------------------------------
const READER_SKIP = new Set(["script", "style", "noscript", "iframe", "object", "embed", "template", "svg", "canvas", "form", "nav", "footer"]);
function httpsUrl(raw, base) {
  try { const u = new URL(raw, base); return u.protocol === "https:" ? u.href : ""; } catch { return ""; }
}
function linkUrl(raw, base) {
  const h = String(raw || "").trim();
  if (!h || h.startsWith("#") || /^(javascript|data):/i.test(h)) return "";
  if (/^eus:/i.test(h)) return h;
  try { const u = new URL(h, base); if (u.protocol === "http:" || u.protocol === "https:") return u.href; } catch {}
  return "";
}
function parseReader(html, base) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const title = ((doc.querySelector("title") || {}).textContent || "").replace(/\s+/g, " ").trim();
  const blocks = [];
  const blockish = /^(p|div|section|article|main|ul|ol|li|h[1-6]|pre|blockquote|table|thead|tbody|tr|td|th|figure|header|address|dl|dt|dd)$/i;
  function partsOf(node) {
    const parts = [];
    const walk = (n) => {
      if (n.nodeType === 3) { const s = n.textContent.replace(/[ \t\f\v]+/g, " "); if (s) parts.push({ k: "t", s }); return; }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toLowerCase();
      if (READER_SKIP.has(tag)) return;
      if (tag === "br") { parts.push({ k: "t", s: "\n" }); return; }
      if (tag === "img") {
        const src = httpsUrl(n.getAttribute("src") || "", base);
        if (src) parts.push({ k: "img", src, alt: n.getAttribute("alt") || "" });
        return;
      }
      if (tag === "a") {
        const href = linkUrl(n.getAttribute("href") || "", base);
        const s = n.textContent.replace(/\s+/g, " ").trim();
        if (href && s) parts.push({ k: "a", href, s });
        else if (s) parts.push({ k: "t", s });
        return;
      }
      for (const c of n.childNodes) walk(c);
    };
    walk(node);
    return parts;
  }
  function pushParts(tag, parts) {
    if (!parts.some((p) => p.k !== "t" || String(p.s || "").trim())) return;
    if (tag === "pre") blocks.push({ t: "pre", text: parts.map((p) => p.s || "").join("").trim() });
    else if (/^h[1-6]$/.test(tag)) blocks.push({ t: "h", lv: +tag[1], text: parts.map((p) => p.s || "").join("").replace(/\s+/g, " ").trim() });
    else blocks.push({ t: "p", parts });
  }
  function walk(node) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const s = n.textContent.replace(/\s+/g, " ").trim();
        if (s) blocks.push({ t: "p", parts: [{ k: "t", s }] });
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      if (READER_SKIP.has(tag)) continue;
      const kids = [...n.children].some((c) => blockish.test(c.tagName));
      if (/^h[1-6]$/.test(tag) || tag === "pre" || tag === "p" || tag === "li" || tag === "blockquote" || tag === "img" || !kids) pushParts(/^h[1-6]$/.test(tag) || tag === "pre" ? tag : "p", partsOf(n));
      else walk(n);
    }
  }
  walk(doc.body || doc);
  return { title, blocks: blocks.slice(0, 400) };
}
function partsHtml(parts) {
  return (parts || []).map((p) => p.k === "a" ? `<a href="#" data-href="${esc(p.href)}">${esc(p.s)}</a>` : p.k === "img" ? `<img src="${esc(p.src)}" alt="${esc(p.alt || "")}">` : esc(p.s || "")).join("");
}
function looksHtml(mime, text) {
  if (/javascript|ecmascript|json|css|image\/|audio\/|video\/|pdf|zip|octet-stream/i.test(mime || "")) return false;
  if (/html|xml/i.test(mime || "")) return true;
  const head = String(text || "").slice(0, 400).trim().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}
function follow(href) {
  if (/^eus:/i.test(href)) return go(expandTilde(href.replace(/^eus:\/*/i, "/")));
  if (/^https?:/i.test(href)) return goWeb(href);
}
function paintReader() {
  const list = $("fx-list");
  const p = st.page;
  if (!p) { list.innerHTML = `<div class="fx-empty">…</div>`; return; }
  if (p.err) { list.innerHTML = `<div class="fx-empty">${esc(p.err)}</div>`; return; }
  if (p.kind !== "html") {
    list.innerHTML = `<div class="fx-read"><h1>${esc(p.title || p.url)}</h1><div class="fx-kv"><span>${esc(zh("Type", "類型", "类型"))}</span><code>${esc(p.mime || "unknown")}</code><span>${esc(zh("Size", "大小", "大小"))}</span><code>${esc(fmtSize(p.size) || "—")}</code></div>${p.preview ? `<pre>${esc(p.preview)}</pre>` : ""}</div>`;
    return;
  }
  const body = (p.blocks || []).map((b) => b.t === "h" ? `<h${Math.min(3, b.lv || 2)}>${esc(b.text)}</h${Math.min(3, b.lv || 2)}>` : b.t === "pre" ? `<pre>${esc(b.text)}</pre>` : `<p>${partsHtml(b.parts)}</p>`).join("");
  list.innerHTML = `<div class="fx-read"><h1>${esc(p.title || p.url)}</h1>${body || `<p>${esc(zh("No readable text", "沒有可讀文字", "没有可读文字"))}</p>`}</div>`;
}
function paintWebActs() {
  const b = $("fx-getapp");
  if (!b) return;
  b.style.display = st.web && appLeaf(st.web) ? "" : "none";
}
async function fetchView(url) {
  try {
    const res = await fetch(url, { credentials: "omit", redirect: "follow" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const mime = ((res.headers.get("content-type") || "").split(";")[0] || "").trim();
    const buf = new Uint8Array(await res.arrayBuffer());
    return { mime, size: buf.length, text: new TextDecoder("utf-8", { fatal: false }).decode(buf), finalUrl: res.url || url };
  } catch (err) {
    const name = fileNameFromUrl(url).replace(/[^a-z0-9._-]+/gi, "_").slice(0, 80) || "page";
    const home = kernel.trust.activityHome ? kernel.trust.activityHome() : ["activity", kernel.id.traceid, kernel.id.pubHex];
    // The frame fetch is CORS-bound. The OS fetch signs a cache copy when the frame cannot.
    const got = await kernel.call("carry.import", { url, path: [...home, "web", "cache", name] });
    const bytes = await kernel.db.resolve(got.path).catch(() => null);
    if (!bytes) throw err;
    return { mime: got.mime || "", size: got.size || bytes.length, text: new TextDecoder("utf-8", { fatal: false }).decode(bytes), finalUrl: url };
  }
}
async function loadWeb(seq) {
  const url = st.web;
  $("fx-list").innerHTML = `<div class="fx-empty">…</div>`;
  let got;
  try { got = await fetchView(url); }
  catch (e) {
    if (seq !== st.seq) return;
    st.page = { url, err: String((e && e.message) || e), kind: "err" };
    st.loaded = url;
    remember(url, url);
    paintReader();
    paintStatus();
    return;
  }
  if (seq !== st.seq) return;
  const mime = got.mime || "";
  if (looksHtml(mime, got.text)) {
    const parsed = parseReader(got.text, got.finalUrl || url);
    st.page = { url, title: parsed.title || fileNameFromUrl(url), mime: mime || "text/html", size: got.size, kind: "html", blocks: parsed.blocks };
      } else {
    const textual = /text|json|javascript|xml|svg/i.test(mime);
    st.page = { url, title: fileNameFromUrl(url), mime: mime || "application/octet-stream", size: got.size, kind: "file", preview: textual ? String(got.text || "").slice(0, 2000) : "" };
  }
  st.loaded = url;
  remember(url, st.page.title);
  paintReader();
  paintStar();
  paintOmni();
  paintWebActs();
  paintStatus();
}
async function saveWeb() {
  const url = st.web;
  if (!url) return;
  let path;
  try {
    const d = await kernel.call("shell.pick", { mode: "dir", start: st.cwd.length ? st.cwd : kernel.trust.profileHome() });
    if (!d || !d.length) return;
    path = [...d, fileNameFromUrl(url)];
  } catch { path = null; }
  try {
    const got = await kernel.call("carry.import", path ? { url, path } : { url });
    await LT.ui.alert(zh("Saved to ", "已儲存到 ", "已保存到 ") + "/" + (got.path || []).join("/"));
  } catch (e) { fail(e); }
}
async function installWeb() {
  const url = st.web;
  const leaf = appLeaf(url || "");
  if (!leaf) return;
  try {
    const got = await kernel.call("carry.import", { url, path: ["hub", leaf] });
    const name = leaf.replace(/\.(js|html|htm)$/i, "") || leaf;
    if (typeof kernel.install === "function") await kernel.install({ name, path: got.path });
    else await kernel.call("app.install", { name, path: got.path });
    await LT.ui.alert(zh("Installed ", "已安裝 ", "已安装 ") + leaf);
  } catch (e) { fail(e); }
}
async function checkUpdate(segs) {
  try {
    const r = await kernel.call("carry.refresh", { path: segs });
    await LT.ui.alert(r && r.changed ? zh("Updated", "已更新", "已更新") : zh("Up to date", "已是最新", "已是最新"));
      render();
  } catch (e) { fail(e); }
}
async function askVia(rows) {
  let big = false;
  let pub = false;
  for (const r of rows) {
    if ((r.size || 0) > 50 * 1024 * 1024) big = true;
    const pt = await kernel.trust.pathTagsFor(r.segs).catch(() => null);
    const tag = pt && pt.collapsed && pt.collapsed.tag;
    if (tag && LT.isEveryone && LT.isEveryone(tag)) pub = true;
  }
  const cellular = !!(typeof navigator !== "undefined" && navigator.connection && (/cellular|none/i.test(String(navigator.connection.type || "")) || navigator.connection.saveData));
  const sources = LT.Carry && LT.Carry.listSources ? LT.Carry.listSources(kernel.config.carry) : [{ id: "peers", label: "Peers" }, { id: "ipfs", label: "IPFS" }];
  const path0 = rows[0] && rows[0].segs ? rows[0].segs : st.cwd;
  const defList = LT.Carry && LT.Carry.sourcesForPath ? LT.Carry.sourcesForPath(path0, {
    size: big ? (50 * 1024 * 1024 + 1) : 1, public: pub,
    route: kernel.config.carry && kernel.config.carry.route, cfg: kernel.config.carry,
    cellular, lowBattery: !!LT._lowBattery,
  }) : ["peers"];
  const labelOf = (s) => s.id === "peers" ? zh("Peers", "同伴", "同伴") : s.label;
  const opts = sources.map((s) => ({ id: s.id, label: labelOf(s) }));
  if (sources.length > 1) opts.push({ id: sources.map((s) => s.id).join(","), label: zh("All sources", "全部來源", "全部来源") });
  const pref0 = defList[0];
  const idx = opts.findIndex((o) => o.id === pref0);
  if (idx > 0) opts.unshift(opts.splice(idx, 1)[0]);
  const pick = await LT.ui.choice(zh("Distribute via", "發佈途徑", "发布途径"), opts);
  if (pick == null || pick === false) return "";
  const chosen = typeof pick === "number" ? ((opts[pick] && opts[pick].id) || "") : String(pick);
  return chosen ? (LT.Carry && LT.Carry.normalizeVia ? LT.Carry.normalizeVia(chosen, kernel.config.carry) : chosen) : "";
}
async function publishRows(rows, via) {
  const how = via || await askVia(rows);
  if (!how || (Array.isArray(how) && !how.length)) return;
  const links = [];
  for (const r of rows.filter((x) => x.data)) {
    try {
      const out = await kernel.call("carry.publish", { path: r.segs, via: how });
      for (const u of (out && out.links) || []) links.push(u);
    } catch (e) { await fail(r.name + ": " + ((e && e.message) || e)); }
  }
  const onlyPeers = Array.isArray(how) ? (how.length === 1 && how[0] === "peers") : how === "peers";
  if (onlyPeers && !links.length) {
    await LT.ui.alert(zh("Shared with peers.", "已與同伴分享。", "已与同伴分享。"));
    return;
  }
  if (!links.length) return;
  const host = document.createElement("div");
  host.className = "fx-imp";
  $("fx-main").appendChild(host);
  host.innerHTML = `<div class="hd"><b>${esc(zh("Published", "已發佈", "已发布"))}</b><button type="button" class="fx-btn" data-a="x">${esc(zh("Close", "關閉", "关闭"))}</button></div>
    <div class="list">${links.map((u, i) => `<div class="it"><div style="flex:1;min-width:0"><b>${esc(u)}</b></div><button type="button" class="fx-btn" data-c="${i}">${esc(zh("Copy", "複製", "复制"))}</button></div>`).join("")}</div>`;
  host.querySelector("[data-a=x]").onclick = () => host.remove();
  for (const b of host.querySelectorAll("[data-c]")) b.onclick = () => copyText(links[+b.dataset.c]);
}

// ---- selection & input -----------------------------------------------------------------------
function rowByName(n) { return st.rows.find((r) => r.name === n) || null; }
function selected() { return visibleRows().filter((r) => st.sel.has(r.name)); }
function selectOnly(n) { st.sel = new Set(n ? [n] : []); st.anchor = n || ""; }
function selectRange(n) {
  const names = visibleRows().map((r) => r.name);
  const a = names.indexOf(st.anchor || n), b = names.indexOf(n);
  if (a < 0 || b < 0) return selectOnly(n);
  st.sel = new Set(names.slice(Math.min(a, b), Math.max(a, b) + 1));
}
function repaintSel() {
  for (const el of $("fx-list").querySelectorAll(".fx-row")) el.classList.toggle("sel", st.sel.has(el.dataset.n));
  paintStatus();
  paintPickOk();
  if (st.props && st.sel.size === 1) { st.props = [...st.sel][0]; paintProps(); }
}
const touchy = () => window.matchMedia && matchMedia("(pointer:coarse)").matches;
function bindRows() {
  for (const el of $("fx-list").querySelectorAll(".fx-row")) {
    const r = rowByName(el.dataset.n);
    el.onclick = (e) => {
      if (e.metaKey || e.ctrlKey) { st.sel.has(r.name) ? st.sel.delete(r.name) : st.sel.add(r.name); st.anchor = r.name; return repaintSel(); }
      if (e.shiftKey) { selectRange(r.name); return repaintSel(); }
      if (touchy() && st.sel.size > 1) { st.sel.has(r.name) ? st.sel.delete(r.name) : st.sel.add(r.name); return repaintSel(); }
      if (touchy() || pick) { selectOnly(r.name); repaintSel(); if (!pick || r.dir) activate(r); return; }
      selectOnly(r.name); repaintSel();
    };
    el.ondblclick = () => activate(r);
    el.oncontextmenu = (e) => { e.preventDefault(); if (!st.sel.has(r.name)) { selectOnly(r.name); repaintSel(); } openMenu(e.clientX, e.clientY, el); };
    if (!pick) {
      el.ondragstart = (e) => {
        if (!st.sel.has(r.name)) { selectOnly(r.name); repaintSel(); }
        e.dataTransfer.setData("text/x-eus-paths", JSON.stringify(selected().map((x) => x.segs)));
        e.dataTransfer.effectAllowed = "move";
      };
      el.ondragover = (e) => { if (e.dataTransfer.types.includes("text/x-eus-paths")) { e.preventDefault(); el.classList.add("over"); } };
      el.ondragleave = () => el.classList.remove("over");
      el.ondrop = async (e) => {
        el.classList.remove("over");
        const raw = e.dataTransfer.getData("text/x-eus-paths");
        if (!raw) return;
        e.preventDefault();
        e.stopPropagation();
        const items = JSON.parse(raw).filter((p) => keyOf(p) !== keyOf(r.segs));
        await moveItems(items, [...st.cwd, r.enter]);
      };
    }
  }
}
function activate(r) {
  if (!r) return;
  if (pick) {
    if (pickMode !== "dir" && r.data && !r.e.isDir) return finishPick(r.segs);
    return go([...st.cwd, r.enter]);
  }
  if (r.data) return openPath(r.segs, r.name);
  go([...st.cwd, r.enter]);
}
function openInside(r) {
  if (!r) return;
  go([...st.cwd, r.enter]);
}
function openPath(segs, title, program) {
  if (program) return kernel.call("shell.open", [segs, { title, program, mode: "open" }]).catch((e) => fail(e));
  return kernel.openTab(segs, { title }).catch((e) => fail(e));
}
async function fail(e) { await LT.ui.alert(String((e && e.message) || e)); }

// ---- operations -------------------------------------------------------------------------------
async function uniqueName(dir, base) {
  const taken = new Set(await kernel.ledger.childrenOf(dir).catch(() => []));
  if (!taken.has(base)) return base;
  const i = base.lastIndexOf(".");
  const stem = i > 0 ? base.slice(0, i) : base, ext = i > 0 ? base.slice(i) : "";
  for (let n = 2; n < 999; n++) { const c = `${stem} ${n}${ext}`; if (!taken.has(c)) return c; }
  return stem + " " + Date.now() + ext;
}
async function copyTree(from, to) {
  let n = 0;
  const bytes = await kernel.db.resolve(from, readOpts()).catch(() => undefined);
  if (bytes !== undefined) {
    const meta = await kernel.db.meta(from).catch(() => null);
    if (!(meta && meta.kind === "dir")) { await kernel.db.write(to, bytes, meta || null); n++; }
    else { await kernel.db.mkdir(to); n++; }
  }
  for (const e of await kernel.listStandard(from).catch(() => [])) n += await copyTree([...from, e.name], [...to, e.name]);
  return n;
}
async function moveItems(items, dest) {
  try {
    for (const p of items) {
      const name = p[p.length - 1];
      if (keyOf(dest).startsWith(keyOf(p))) throw new Error(zh("Cannot move a folder into itself", "不能把資料夾移進自己", "不能把文件夹移进自身"));
      const to = [...dest, await uniqueName(dest, name)];
      await kernel.moveTree(p, to);
      const stem = kernel.stemPath(p);
      if (stem && (await kernel.ledger.childrenOf(stem).catch(() => [])).length) await kernel.moveTree(stem, [...dest, LT.PathDB.stem(to[to.length - 1])]);
    }
    st.sel.clear();
      render();
  } catch (e) { fail(e); }
}
async function paste() {
  if (!st.clip || !st.clip.items.length) return;
  const dest = st.cwd.slice();
  if (st.clip.mode === "cut") { await moveItems(st.clip.items, dest); st.clip = null; return; }
  try {
    let n = 0;
    for (const p of st.clip.items) n += await copyTree(p, [...dest, await uniqueName(dest, p[p.length - 1])]);
      render();
    LT.ui.alert(zh("Copied ", "已複製 ", "已复制 ") + n);
  } catch (e) { fail(e); }
}
async function rename(r) {
  const el = $("fx-list").querySelector(`.fx-row[data-n="${CSS.escape(r.name)}"] .nm b`);
  if (!el) return;
  const inp = document.createElement("input");
  inp.className = "rn";
  inp.value = r.name;
  el.replaceWith(inp);
  inp.focus();
  const dot = r.name.lastIndexOf(".");
  inp.setSelectionRange(0, dot > 0 && !r.dir ? dot : r.name.length);
  let done = false;
  const commit = async (ok) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    if (!ok || !v || v === r.name) return paintList();
    if (/[\n/]/.test(v)) { await fail(zh("A name cannot contain / or a line break", "名稱不能含 / 或換行", "名称不能含 / 或换行")); return paintList(); }
    if ((await kernel.ledger.childrenOf(st.cwd).catch(() => [])).includes(v)) { await fail(zh("That name is taken", "名稱已被使用", "名称已被使用")); return paintList(); }
    try {
      await kernel.moveTree(r.segs, segsOf(v));
      const stem = kernel.stemPath(r.segs);
      if (stem && (await kernel.ledger.childrenOf(stem).catch(() => [])).length) await kernel.moveTree(stem, segsOf(LT.PathDB.stem(v)));
      selectOnly(v);
      render();
    } catch (e) { fail(e); paintList(); }
  };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") commit(true); if (e.key === "Escape") commit(false); };
  inp.onblur = () => commit(true);
}
async function del(rows) {
  if (!rows.length) return;
  const stems = rows.map((r) => kernel.stemPath(r.segs)).filter(Boolean);
  const msg = rows.length === 1
    ? zh("Delete “", "刪除「", "删除「") + rows[0].name + zh("”? Your claims under it are revoked.", "」？會撤回你在其下的宣告。", "」？会撤回你在其下的声明。")
    : zh("Delete ", "刪除 ", "删除 ") + rows.length + zh(" items? Your claims under them are revoked.", " 項？會撤回你在其下的宣告。", " 项？会撤回你在其下的声明。");
  let alsoStem = false;
  if (stems.length) {
    const pick2 = await LT.ui.choice(msg, [
      { id: "here", label: zh("Delete them", "刪除", "删除") },
      { id: "stem", label: zh("Delete them and their data folders", "連同資料夾一起刪除", "连同数据文件夹一起删除") },
    ]);
    if (pick2 == null) return;
    alsoStem = pick2 === "stem" || pick2 === 1;
  } else if (!(await LT.ui.confirm(msg))) return;
  try {
    for (const r of rows) {
      if (alsoStem && kernel.stemPath(r.segs)) await kernel.revokeProgram(r.segs, { tree: true });
      else await kernel.db.remove(r.segs, { tree: true });
    }
    st.sel.clear();
    render();
  } catch (e) { fail(e); }
}
async function newItem(kind) {
  const base = kind === "dir" ? zh("New folder", "新資料夾", "新建文件夹") : zh("untitled.txt", "未命名.txt", "未命名.txt");
  const name = await uniqueName(st.cwd, base);
  try {
    if (kind === "dir") await kernel.db.mkdir(segsOf(name));
    else await kernel.db.writeText(segsOf(name), "");
    selectOnly(name);
    await render();
    const r = rowByName(name);
    if (r) rename(r);
  } catch (e) { fail(e); }
}

// ---- new --------------------------------------------------------------------------------------
const NEW_KEY = ["filer", "new"];
const NEW_TYPES = [
  { id: "text", label: () => zh("Text", "文字", "文本"), ext: "txt", mime: "text/plain", edit: "plain" },
  { id: "md", label: () => zh("Markdown", "Markdown", "Markdown"), ext: "md", mime: "text/markdown", edit: "md" },
  { id: "json", label: () => zh("JSON", "JSON", "JSON"), ext: "json", mime: "application/json", edit: "json" },
  { id: "dir", label: () => zh("Folder", "資料夾", "文件夹"), ext: "", mime: "", edit: "" },
  { id: "link", label: () => zh("Link", "連結", "链接"), ext: "", mime: "", edit: "url" },
  { id: "upload", label: () => zh("Upload file(s)", "上傳檔案", "上传文件"), ext: "", mime: "", edit: "" },
  { id: "template", label: () => zh("From template", "從範本", "从模板"), ext: "", mime: "", edit: "plain" },
];
const TEMPLATES = [
  { id: "blank", name: "Blank", type: "text", mime: "text/plain", body: "" },
  { id: "note", name: "Note", type: "md", mime: "text/markdown", body: "# Title\n\n" },
  { id: "record", name: "JSON object", type: "json", mime: "application/json", body: "{\n  \"title\": \"\"\n}\n" },
];
const typeSpec = (id) => NEW_TYPES.find((t) => t.id === id) || NEW_TYPES[0];
const tplSpec = (id) => TEMPLATES.find((t) => t.id === id) || null;
function editKind(type, tpl) {
  if (type === "template") return (tplSpec(tpl) || TEMPLATES[0]).type;
  return type;
}
function extOfType(type, tpl) {
  const id = editKind(type, tpl);
  return (typeSpec(id).ext) || "";
}
function defaultStem(type, tpl) {
  if (type === "dir") return "New folder";
  if (type === "link") return "link";
  if (type === "template") return ((tplSpec(tpl) || TEMPLATES[0]).name || "untitled").toLowerCase().replace(/\s+/g, "-");
  return "untitled";
}
// EUS segments are newline-separated, so a name cannot contain / or a line break.
function nameIssue(raw) {
  const s = String(raw || "");
  if (!s.trim()) return "";
  if (s === "." || s === "..") return zh("That name is not allowed", "這個名稱不可用", "这个名称不可用");
  if (/[\\/\n\r\0]/.test(s) || /[\u0000-\u001f]/.test(s)) return zh("A name cannot contain / or a line break", "名稱不能包含 / 或換行", "名称不能包含 / 或换行");
  return "";
}
function withExt(type, tpl, raw) {
  const ext = extOfType(type, tpl);
  let name = String(raw || "").trim();
  if (!name) name = defaultStem(type, tpl);
  if (!ext || type === "link") return name;
  if (name.toLowerCase().endsWith("." + ext)) return name;
  return name.replace(/\.[A-Za-z0-9]+$/, "") + "." + ext;
}
function leafFromUrl(url) {
  try {
    const leaf = new URL(url).pathname.split("/").filter(Boolean).pop() || "link";
    return decodeURIComponent(leaf).replace(/[\\/\n\r\0]/g, "") || "link";
  } catch { return "link"; }
}
function draftSegs(name) {
  // Drafts stay under activity — private to this identity — until signed onto the destination.
  return [...kernel.trust.activityHome(), "filer", "drafts", name];
}
async function loadNewPrefs() {
  try {
    const v = kernel.local && kernel.local.get ? await kernel.local.get(NEW_KEY) : null;
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}
async function saveNewPrefs(patch) {
  if (!kernel.local || !kernel.local.set) return;
  const cur = await loadNewPrefs();
  const next = Object.assign({}, cur, patch);
  if (patch.folder) {
    next.folders = [patch.folder, ...(cur.folders || [])].filter((x, i, a) => x && a.indexOf(x) === i).slice(0, 6);
    delete next.folder;
  }
  if (patch.template) {
    next.templates = [patch.template, ...(cur.templates || [])].filter((x, i, a) => x && a.indexOf(x) === i).slice(0, 6);
    delete next.template;
  }
  await kernel.local.set(NEW_KEY, next);
}
function splitPath(s) { return String(s || "").split("/").filter((x) => x && x !== "." && x !== ".."); }
async function openNew(preset) {
  for (const old of container.querySelectorAll(".fx-sheet")) old.remove();
  const prefs = await loadNewPrefs();
  const initType = (preset && preset.type) || prefs.type || "text";
  const carrySources = LT.Carry && LT.Carry.listSources ? LT.Carry.listSources(kernel.config.carry) : [{ id: "peers", label: "Peers" }, { id: "ipfs", label: "IPFS" }];
  const initVia = prefs.via
    ? (LT.Carry && LT.Carry.normalizeVia ? LT.Carry.normalizeVia(prefs.via, kernel.config.carry) : [String(prefs.via)])
    : (LT.Carry && LT.Carry.sourcesForPath ? LT.Carry.sourcesForPath(st.cwd, {
        size: 1, public: st.cwd[0] === "hub" || st.cwd[0] === "topic",
        route: kernel.config.carry && kernel.config.carry.route, cfg: kernel.config.carry,
      }) : ["peers"]);
  const state = {
    type: typeSpec(initType).id,
    tpl: (preset && preset.template) || (prefs.templates && prefs.templates[0]) || "note",
    dest: st.cwd.slice(),
    sign: prefs.sign === "draft" ? "draft" : "now",
    via: new Set(initVia),
    mimeTouched: false,
    taken: new Set(),
  };
  const host = document.createElement("div");
  host.className = "fx-sheet";
  host.innerHTML = `<div class="hd"><button type="button" class="fx-btn" data-x>${esc(zh("Cancel", "取消", "取消"))}</button><b>${esc(zh("New", "新增", "新建"))}</b></div>
    <div class="bd">
      <div class="fx-rec" data-folders hidden><span>${esc(zh("Recent folders", "最近的資料夾", "最近的文件夹"))}</span><div class="fx-chips" data-folder-chips></div></div>
      <div class="fx-rec" data-templates hidden><span>${esc(zh("Templates", "範本", "模板"))}</span><div class="fx-chips" data-template-chips></div></div>
      <div class="fx-types" data-types>${NEW_TYPES.map((t) => `<button type="button" data-type="${t.id}">${esc(t.label())}</button>`).join("")}</div>
      <div data-tpls class="fx-chips"></div>
      <label data-name>${esc(zh("Name", "名稱", "名称"))}<input id="fx-new-name" spellcheck="false" autocomplete="off"></label>
      <label data-url>${esc(zh("URL", "URL", "URL"))}<input id="fx-new-url" inputmode="url" spellcheck="false" placeholder="https://"></label>
      <div class="fx-under"><div class="fx-path" id="fx-new-path"></div><div class="fx-warn" id="fx-new-warn" hidden></div><div class="fx-path" id="fx-new-stem" hidden></div></div>
      <label data-body>${esc(zh("Content", "內容", "内容"))}<textarea id="fx-new-body" spellcheck="false"></textarea></label>
      <div class="fx-warn" id="fx-new-json"></div>
      <div class="pair" data-props>
        <label>MIME<input id="fx-new-mime" spellcheck="false"></label>
        <label>${esc(zh("Short description", "簡短說明", "简短说明"))}<input id="fx-new-desc" maxlength="240"></label>
        <label>${esc(zh("Preferred opener", "偏好開啟程式", "首选打开程序"))}<select id="fx-new-open"><option value="">${esc(zh("Default", "預設", "默认"))}</option></select></label>
      </div>
      <div class="fx-seg" data-sign>
        <div class="fx-seg-row" role="radiogroup">
          <button type="button" data-sign-v="now">${esc(zh("Sign now", "現在簽署", "现在签署"))}</button>
          <button type="button" data-sign-v="draft">${esc(zh("Save as draft", "存成草稿", "存成草稿"))}</button>
        </div>
        <p class="fx-hint">${esc(zh("Drafts stay private under Activity until signed.", "草稿在簽署前只留在 Activity，不公開。", "草稿在签署前只留在 Activity，不公开。"))}</p>
      </div>
      <div data-via><span style="font-size:12px;color:var(--lt-muted);display:block;margin-bottom:4px">${esc(zh("Distribute via (multi-select)", "發佈來源（可多選）", "发布来源（可多选）"))}</span><div class="fx-chips" id="fx-new-via">${carrySources.map((s) => `<label class="fx-btn" style="display:inline-flex;align-items:center;gap:5px"><input type="checkbox" data-via-k="${esc(s.id)}" ${state.via.has(s.id) ? "checked" : ""}>${esc(s.id === "peers" ? zh("Peers", "同伴", "同伴") : s.label)}</label>`).join("")}</div></div>
    </div>
    <div class="ft"><button type="button" class="fx-btn" data-x>${esc(zh("Cancel", "取消", "取消"))}</button><button type="button" class="fx-btn pri" id="fx-new-go">${esc(zh("Create", "建立", "创建"))}</button></div>`;
  ($("fx-main") || container).appendChild(host);
  const q = (sel) => host.querySelector(sel);
  const nameEl = q("#fx-new-name");
  const bodyEl = q("#fx-new-body");
  const urlEl = q("#fx-new-url");
  const mimeEl = q("#fx-new-mime");
  const tpls = q("[data-tpls]");
  /** Programs that open a file of this name, the likeliest first. */
  let opFor = ""; const openers = async () => { const fin = finalName(), ext = (/\.[^.]+$/.exec(fin) || [""])[0]; if (opFor === "*" + ext) return; opFor = "*" + ext; const l = await kernel.call("able.choices", { path: state.dest.concat(fin), t: "opener", limit: 12 }).catch(() => []), sel = q("#fx-new-open"), was = sel && sel.value; if (!sel || opFor !== "*" + ext) return; sel.innerHTML = `<option value="">${esc(zh("Default", "預設", "默认"))}${l[0] ? " · " + esc(l[0].name) : ""}</option>` + l.map((c) => `<option value="${esc(c.v.join("/"))}">${esc(c.name)}</option>`).join(""); sel.value = was || ""; };
  const paintChips = () => {
    const folders = prefs.folders || [];
    const recentIds = prefs.templates || [];
    const recentTpls = recentIds.map((id) => tplSpec(id)).filter(Boolean);
    const folderRow = q("[data-folders]");
    const tplRow = q("[data-templates]");
    q("[data-folder-chips]").innerHTML = folders.map((f) => `<button type="button" data-chip="folder" data-v="${esc(f)}" title="/${esc(f)}">${esc(f.split("/").pop())}</button>`).join("");
    if (folders.length) kernel.call("able.cards", { paths: folders.map((f) => f.split("/")) }).then((l) => { [...host.querySelectorAll("[data-chip=folder]")].forEach((b, i) => { const c = l[i]; if (c) b.textContent = (c.pic ? c.pic + " " : "") + c.name; }); }).catch(() => {});
    q("[data-template-chips]").innerHTML = recentTpls.map((t) => `<button type="button" data-chip="tpl" data-v="${esc(t.id)}" class="on">${esc(t.name)}</button>`).join("");
    folderRow.hidden = !folders.length;
    tplRow.hidden = !recentTpls.length;
    for (const b of host.querySelectorAll("[data-chip]")) b.onclick = () => {
      const v = b.dataset.v;
      if (b.dataset.chip === "folder") { state.dest = splitPath(v); refreshTaken(); }
      else { state.type = "template"; state.tpl = v; applyTemplate(false); }
      sync();
    };
  };
  const applyTemplate = (keepName) => {
    const t = tplSpec(state.tpl) || TEMPLATES[0];
    state.tpl = t.id;
    if (!keepName && !nameEl.value.trim()) nameEl.value = "";
    bodyEl.value = t.body;
    if (!state.mimeTouched) mimeEl.value = t.mime;
    sync();
  };
  const finalName = () => {
    if (state.type === "link") {
      const typed = nameEl.value.trim();
      return typed || leafFromUrl(urlEl.value.trim());
    }
    return withExt(state.type, state.tpl, nameEl.value);
  };
  const jsonIssue = () => {
    if (editKind(state.type, state.tpl) !== "json") return "";
    const raw = bodyEl.value.trim();
    if (!raw) return "";
    try { JSON.parse(raw); return ""; }
    catch (e) { return zh("JSON is not valid: ", "JSON 不正確：", "JSON 不正确：") + (e.message || e); }
  };
  function sync() {
    const fin = finalName(); openers().catch(() => {});
    const issue = nameIssue(nameEl.value);
    const where = state.sign === "draft" ? draftSegs(fin) : state.dest.concat(fin);
    q("#fx-new-path").textContent = "/" + where.join("/");
    const clash = !issue && state.sign !== "draft" && state.taken.has(fin) ? zh("Something already has this name", "已經有同樣的名稱", "已经有同样的名称") : "";
    const warnEl = q("#fx-new-warn");
    warnEl.textContent = issue || clash;
    warnEl.hidden = !(issue || clash);
    let stem = "";
    if (state.type !== "dir" && state.type !== "upload" && LT.PathDB && LT.PathDB.stem) {
      const s = LT.PathDB.stem(fin);
      if (s && s !== fin) stem = zh("Children of this file live in ", "此檔的子項在 ", "此文件的子项在 ") + "/" + state.dest.concat(s).join("/") + "/";
    }
    const stemEl = q("#fx-new-stem");
    stemEl.textContent = stem;
    stemEl.hidden = !stem;
    q("#fx-new-json").textContent = jsonIssue();
    for (const b of host.querySelectorAll("[data-type]")) b.classList.toggle("on", b.dataset.type === state.type);
    const spec = typeSpec(editKind(state.type, state.tpl));
    const showEdit = spec.edit === "plain" || spec.edit === "md" || spec.edit === "json";
    q("[data-body]").hidden = !showEdit || state.type === "upload";
    q("[data-url]").hidden = state.type !== "link";
    q("[data-name]").hidden = state.type === "upload";
    q("[data-props]").hidden = state.type === "dir" || state.type === "upload" || state.type === "link";
    q("[data-sign]").hidden = state.type === "upload";
    q("[data-via]").hidden = state.type === "dir" || state.type === "upload" || state.sign === "draft";
    q("[data-tpls]").hidden = state.type !== "template";
    if (!state.mimeTouched && state.type !== "template") mimeEl.value = typeSpec(state.type).mime || mimeEl.value;
    for (const b of host.querySelectorAll("[data-sign-v]")) b.classList.toggle("on", b.dataset.signV === state.sign);
    for (const cb of host.querySelectorAll("[data-via-k]")) cb.checked = state.via.has(cb.dataset.viaK);
    nameEl.placeholder = defaultStem(state.type, state.tpl) + (extOfType(state.type, state.tpl) ? "" : "");
    const go = q("#fx-new-go");
    if (state.type === "upload") go.textContent = zh("Choose files…", "選擇檔案…", "选择文件…");
    else go.textContent = state.type === "dir" ? zh("Create folder", "建立資料夾", "创建文件夹") : state.sign === "draft" ? zh("Save draft", "儲存草稿", "保存草稿") : zh("Create", "建立", "创建");
    const url = urlEl.value.trim();
    const urlBad = state.type === "link" && !/^https:\/\//i.test(url);
    go.disabled = state.type !== "upload" && !!(issue || clash || jsonIssue() || urlBad || (state.type === "template" && !tplSpec(state.tpl)));
    if (urlBad && url) { warnEl.textContent = zh("Link needs an https URL", "連結需要 https URL", "链接需要 https URL"); warnEl.hidden = false; }
    tpls.innerHTML = TEMPLATES.map((t) => `<button type="button" data-tpl="${t.id}" class="${t.id === state.tpl ? "on" : ""}">${esc(t.name)}</button>`).join("");
    for (const b of tpls.querySelectorAll("[data-tpl]")) b.onclick = () => { state.tpl = b.dataset.tpl; applyTemplate(false); };
  }
  async function refreshTaken() {
    state.taken = new Set(await kernel.ledger.childrenOf(state.dest).catch(() => []));
    sync();
  }
  paintChips();
  for (const b of host.querySelectorAll("[data-type]")) b.onclick = () => {
    state.type = b.dataset.type;
    if (state.type === "template") applyTemplate(true);
    else if (!state.mimeTouched) mimeEl.value = typeSpec(state.type).mime || "";
    sync();
  };
  for (const b of host.querySelectorAll("[data-sign-v]")) b.onclick = () => { state.sign = b.dataset.signV; sync(); };
  for (const cb of host.querySelectorAll("[data-via-k]")) cb.onchange = () => {
    if (cb.checked) state.via.add(cb.dataset.viaK);
    else if (state.via.size > 1) state.via.delete(cb.dataset.viaK);
    else cb.checked = true;
  };
  nameEl.oninput = sync;
  urlEl.oninput = sync;
  bodyEl.oninput = sync;
  mimeEl.oninput = () => { state.mimeTouched = true; };
  for (const b of host.querySelectorAll("[data-x]")) b.onclick = () => host.remove();
  q("#fx-new-go").onclick = async () => {
    if (state.type === "upload") { host.remove(); pickImport(false); return; }
    const fin = finalName();
    const issue = nameIssue(nameEl.value) || jsonIssue();
    if (issue || q("#fx-new-go").disabled) return;
    const segs = state.sign === "draft" ? draftSegs(fin) : state.dest.concat([fin]);
    const desc = (q("#fx-new-desc").value || "").trim();
    const opener = (q("#fx-new-open").value || "").split("/").filter(Boolean);
    const meta = {};
    if (mimeEl.value.trim()) meta.mime = mimeEl.value.trim();
    if (desc) meta.description = desc;
    if (opener.length) meta.opener = opener;
    const fileMeta = Object.keys(meta).length ? meta : null;
    q("#fx-new-go").disabled = true;
    try {
      const chosenVia = [...state.via];
      if (state.type === "dir") {
        await kernel.db.mkdir(segs);
        if (state.sign === "now" && kernel.endorseTree) await kernel.endorseTree(segs);
      } else if (state.type === "link") {
        const got = await kernel.call("carry.import", { url: urlEl.value.trim(), path: segs });
        const at = (got && got.path) || segs;
        if (state.sign === "now") await publishRows([{ data: true, segs: at, name: fin, size: (got && got.size) || 0 }], chosenVia);
      } else {
        const claim = await kernel.db.writeText(segs, bodyEl.value, fileMeta);
        if (state.sign === "now" && claim && claim.hash && kernel.db.endorse) await kernel.db.endorse(segs, claim.hash, "");
        if (state.sign === "now") await publishRows([{ data: true, segs, name: fin, size: bodyEl.value.length }], chosenVia);
      }
      await saveNewPrefs({
        type: state.type, via: chosenVia, sign: state.sign,
        folder: state.dest.join("/"),
        template: state.type === "template" ? state.tpl : undefined,
      });
      host.remove();
      if (state.sign !== "draft" && keyOf(state.dest) === keyOf(st.cwd)) selectOnly(fin);
      else if (state.sign === "draft") LT.ui.alert(zh("Saved as a draft under Activity.", "已存成 Activity 裡的草稿。", "已存成 Activity 里的草稿。"));
      render();
    } catch (e) { q("#fx-new-go").disabled = false; fail(e); }
  };
  if (state.type === "template") {
    const t = tplSpec(state.tpl);
    if (t) { bodyEl.value = t.body; mimeEl.value = t.mime; }
  }
  sync();
  refreshTaken();
  nameEl.focus();
}
function download(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function exportRows(rows) {
  for (const r of rows.filter((x) => x.data)) {
    const b = await kernel.db.resolve(r.segs, readOpts()).catch(() => undefined);
    if (b === undefined) { await fail(r.name + ": " + zh("not downloaded yet — Need it first", "尚未下載，請先 Need", "尚未下载，请先 Need")); continue; }
    download(r.name, b);
  }
}
async function signRows(rows) {
  let n = 0;
  for (const r of rows) {
    if (r.dir && !r.data) { const x = await kernel.endorseTree(r.segs); n += (x && x.n) || 0; }
    else if (r.s.cons && r.s.cons.hash) { await kernel.db.endorse(r.segs, r.s.cons.hash, r.s.cons.meta || ""); n++; }
  }
  LT.ui.alert(zh("Signed ", "已簽署 ", "已签署 ") + n);
  render();
}
async function unsignRows(rows) {
  if (!(await LT.ui.confirm(zh("Withdraw your signature from ", "撤回你對以下的簽署：", "撤回你对以下的签署：") + rows.map((r) => r.name).join(", ") + "?"))) return;
  for (const r of rows) await kernel.db.remove(r.segs, { tree: !!(r.dir && !r.data) });
  render();
}
async function needRows(rows) {
  let n = 0;
  for (const r of rows) {
    const x = await kernel.call("net.need", [r.segs, { subtree: !!r.dir }]).catch(() => null);
    n += ((x && x.needs) || []).reduce((a, y) => a + (y.hashes || []).length, 0);
  }
  LT.ui.alert(n ? zh("Fetching ", "正在取得 ", "正在获取 ") + n : zh("Everything is already here", "全部已在本機", "全部已在本机"));
  render();
}
async function copyText(text) {
  const via = kernel.call("device.copy", text).catch(() => {});
  try { await navigator.clipboard.writeText(text); } catch {}
  await via;
}
async function copyPath(rows) { return copyText(rows.map((r) => "/" + r.segs.join("/")).join("\n")); }
function copyEus(rows) { return copyText(rows.map((r) => "eus:/" + r.segs.join("/")).join("\n")); }

// ---- context menu ---------------------------------------------------------------------------
function closeMenu() { for (const m of container.querySelectorAll(".fx-menu")) m.remove(); }
async function openMenu(x, y) {
  closeMenu();
  const rows = selected();
  const one = rows.length === 1 ? rows[0] : null;
  const pinned = new Set((await kernel.listInstall().catch(() => [])).map((e) => keyOf(e.path)));
  const items = [];
  const add = (label, fn, o) => items.push(Object.assign({ label, fn }, o || {}));
  const sep = () => items.push({ sep: true });
  if (!rows.length) {
    add(zh("New…", "新增…", "新建…"), () => openNew());
    add(zh("Paste", "貼上", "粘贴"), () => paste(), { kbd: "⌘V", disabled: !st.clip });
    add(zh("Upload", "上傳", "上传"), () => pickImport(false));
    add(zh("Refresh", "重新整理", "刷新"), () => reload());
    add(zh("Properties of folder", "資料夾內容", "文件夹属性"), () => { st.props = "."; paintProps(); });
  } else if (one) {
    add(one.data ? (one.app ? zh("Run", "執行", "运行") : zh("Open", "開啟", "打开")) : zh("Open folder", "開啟資料夾", "打开文件夹"), () => activate(one), { kbd: "↵" });
    add(zh("Open inside", "進入內部", "进入内部"), () => openInside(one), { kbd: "⇧↵" });
    if (one.data && !one.app) {
      add(zh("Open in Editor", "以 Editor 開啟", "用 Editor 打开"), () => openPath(one.segs, one.name, ["hub", "engine", "editor"]));
      add(zh("Open in Viewer", "以 Viewer 開啟", "用 Viewer 打开"), () => openPath(one.segs, one.name, ["hub", "engine", "viewer"]));
    }
    sep();
  }
  if (rows.length) {
    if (one) add(zh("Rename", "重新命名", "重命名"), () => rename(one), { kbd: "F2" });
    add(zh("Copy", "複製", "复制"), () => { st.clip = { mode: "copy", items: rows.map((r) => r.segs) }; paintList(); }, { kbd: "⌘C" });
    add(zh("Cut", "剪下", "剪切"), () => { st.clip = { mode: "cut", items: rows.map((r) => r.segs) }; paintList(); }, { kbd: "⌘X" });
  }
  if (rows.length) add(zh("Paste", "貼上", "粘贴"), () => paste(), { kbd: "⌘V", disabled: !st.clip });
  if (rows.length) {
    add(zh("Duplicate", "建立副本", "创建副本"), async () => { for (const r of rows) await copyTree(r.segs, segsOf(await uniqueName(st.cwd, r.name))); render(); }, { kbd: "⌘D" });
    add(zh("Move to…", "移到…", "移到…"), async () => { const d = await kernel.call("shell.pick", { mode: "dir", start: st.cwd }); if (d) moveItems(rows.map((r) => r.segs), d); });
    sep();
    if (rows.some((r) => r.data)) add(zh("Download", "下載到裝置", "下载到设备"), () => exportRows(rows));
    add(zh("Copy path", "複製路徑", "复制路径"), () => copyPath(rows));
    add(zh("Copy EUS link", "複製 EUS 連結", "复制 EUS 链接"), () => copyEus(rows));
    if (rows.some((r) => r.data)) add(zh("Distribute via…", "發佈途徑…", "发布途径…"), () => publishRows(rows));
    if (one && one.meta && one.meta.source) add(zh("Check for update", "檢查更新", "检查更新"), () => checkUpdate(one.segs));
    sep();
    add(zh("Sign (back it)", "簽署（背書）", "签署（背书）"), () => signRows(rows));
    if (rows.some((r) => r.s.own)) add(zh("Withdraw my signature", "撤回我的簽署", "撤回我的签署"), () => unsignRows(rows));
    if (rows.some((r) => (r.data && !r.local) || r.dir)) add(zh("Need (fetch from peers)", "Need（向同伴取得）", "Need（向同伴获取）"), () => needRows(rows));
    if (one && one.app) add(pinned.has(keyOf(one.segs)) ? zh("Remove from Start", "從 Start 移除", "从 Start 移除") : zh("Add to Start", "加到 Start", "加到 Start"), async () => {
      if (pinned.has(keyOf(one.segs))) await kernel.uninstall(one.segs, {}); else await kernel.install({ name: one.name, path: one.segs });
  render();
    });
    sep();
    if (one) add(zh("Properties", "內容", "属性"), () => { st.props = one.name; paintProps(); }, { kbd: "⌘I" });
    add(zh("Delete", "刪除", "删除"), () => del(rows), { kbd: "⌫", danger: true });
  }
  const m = document.createElement("div");
  m.className = "fx-menu";
  m.innerHTML = items.map((it, i) => it.sep ? "<hr>" : `<button type="button" data-i="${i}"${it.disabled ? " disabled" : ""} class="${it.danger ? "danger" : ""}">${esc(it.label)}${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ""}</button>`).join("").replace(/^(<hr>)+|(<hr>)+$/g, "").replace(/(<hr>){2,}/g, "<hr>");
  container.appendChild(m);
  const rr = m.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(window.innerWidth - rr.width - 6, x)) + "px";
  m.style.top = Math.max(6, Math.min(window.innerHeight - rr.height - 6, y)) + "px";
  for (const b of m.querySelectorAll("[data-i]")) b.onclick = () => { closeMenu(); items[+b.dataset.i].fn(); };
  setTimeout(() => document.addEventListener("pointerdown", function away(e) { if (!m.contains(e.target)) { closeMenu(); document.removeEventListener("pointerdown", away, true); } }, true), 0);
}

// ---- properties -------------------------------------------------------------------------------
async function paintProps() {
  const box = $("fx-props");
  if (!box) return;
  if (!st.props) { box.classList.remove("on"); return; }
  const r = st.props === "." ? null : rowByName(st.props);
  const segs = r ? r.segs : st.cwd;
  box.classList.add("on");
  const scope = await kernel.trust.pathTagsFor(segs).catch(() => null);
  const here = LineTree.toPath(segs);
  const lawHere = scope && scope.at === here;
  const law = scope ? (scope.cut ? "[] (cut)" : (scope.raw || scope.tags || []).map((t) => t.raw || t).join(", ")) : "";
  const ins = r ? await kernel.db.inspect(segs, {}).catch(() => ({})) : {};
  const claims = ((ins && ins.claims) || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const latest = new Map();
  for (const c of claims) if (!latest.has(c.pub)) latest.set(c.pub, c);
  const sigs = [];
  for (const c of latest.values()) {
    const info = c.pub === kernel.id.pubHex ? { traceid: kernel.id.traceid } : await kernel.trust.peerInfo(c.pub).catch(() => null);
    sigs.push({ c, tid: (info && info.traceid) || "" });
  }
  const win = r && r.s.cons && r.s.cons.hash;
  const stem = r ? kernel.stemPath(segs) : null;
  const meta = (r && r.meta) || await kernel.db.meta(segs).catch(() => null) || null;
  const source = meta && meta.source ? String(meta.source) : "";
  const srcs = await kernel.call("carry.sources", { path: segs }).catch(() => []);
  const needCarrier = zh("needs a carrier this device doesn't have", "此裝置沒有能取此來源的載體", "此设备没有能取此来源的载体");
  box.innerHTML = `<div class="hd">${r ? icoHtml(r) : ""}<b>${esc(r ? r.name : "/" + st.cwd.join("/"))}</b><button type="button" data-x>✕</button></div>
    <section><h5>${esc(zh("General", "一般", "常规"))}</h5><div class="fx-kv">
      <span>${esc(zh("Path", "路徑", "路径"))}</span><code>/${esc(segs.join("/"))}</code>
      ${r ? `<span>${esc(zh("Kind", "類型", "类型"))}</span><code>${esc(kindOf(r))}${r.meta && r.meta.mime ? " · " + esc(r.meta.mime) : ""}</code>` : ""}
      ${r && r.data ? `<span>${esc(zh("Size", "大小", "大小"))}</span><code>${esc(fmtSize(r.size) || "—")}</code>
      <span>${esc(zh("Here", "本機", "本机"))}</span><code>${r.local ? "✓ " + esc(zh("downloaded", "已下載", "已下载")) : r.prog && r.prog.total ? r.prog.pct + "%" : esc(zh("missing", "未下載", "未下载"))}</code>
      <span>Hash</span><code>${esc(r.hash || "")}</code>` : ""}
      ${source ? `<span>${esc(zh("Source", "來源", "来源"))}</span><code>${esc(source)}</code>` : ""}
      ${stem ? `<span>${esc(zh("Data", "資料", "数据"))}</span><code>/${esc(stem.join("/"))}/</code>` : ""}
    </div>${source ? `<div class="fx-acts" style="margin-top:8px"><button type="button" class="fx-btn" data-p="refresh">${esc(zh("Check for update", "檢查更新", "检查更新"))}</button></div>` : ""}</section>
    ${srcs && srcs.length ? `<section><h5>${esc(zh("Sources", "來源", "来源"))}</h5>${srcs.map((s) => `<div class="fx-sig fx-src"><b>${esc(s.kind)}</b><code>${esc(s.link || s.ref || "")}</code>${s.here ? "" : `<small>${esc(needCarrier)}</small>`}</div>`).join("")}</section>` : ""}
    ${r && sigs.length ? `<section><h5>${esc(zh("Signers", "簽署者", "签署者"))} · ${sigs.length}${r.s.cons && r.s.cons.votes ? " · " + r.s.cons.votes + "/" + (r.s.cons.total || sigs.length) + " ✓" : ""}</h5>
      ${sigs.map(({ c, tid }) => `<div class="fx-sig"><span class="${c.hash && c.hash === win ? "win" : ""}">${c.hash && c.hash === win ? "✓" : c.hash ? "·" : "✕"}</span><b>${esc(c.pub === kernel.id.pubHex ? zh("You", "你", "你") : tid || c.pub.slice(0, 10) + "…")}</b>
        <code>${esc(c.hash ? c.hash.slice(0, 10) : zh("revoked", "已撤回", "已撤回"))} · ${esc(fmtTime(c.ts))}</code></div>`).join("")}</section>` : ""}
    <section><h5>${esc(zh("Path rule", "路徑規則", "路径规则"))}</h5>
      <div class="fx-kv"><span>${esc(zh("In force", "生效", "生效"))}</span><code>${esc(law || zh("none", "無", "无"))}</code>
        ${scope && !lawHere ? `<span>${esc(zh("From", "來自", "来自"))}</span><code>/${esc(String(scope.at || "").split("\n").join("/"))}</code>` : ""}</div>
      <button type="button" class="fx-btn pri" data-law="pick" style="width:100%;margin-bottom:6px">${esc(zh("Who may see this", "誰可以看到", "谁可以看到"))}…</button>
      <div class="fx-law"><input id="fx-law" placeholder="E:3600:L:O:friend" value="${esc(lawHere ? law.replace(" (cut)", "") : "")}" spellcheck="false"><button type="button" class="fx-btn pri" data-law="set">${esc(zh("Set", "設定", "设置"))}</button></div>
      <div class="fx-acts" style="margin-top:6px"><button type="button" class="fx-btn" data-law="cut">${esc(zh("Cut here", "在此截斷", "在此截断"))}</button>${lawHere ? `<button type="button" class="fx-btn" data-law="clear">${esc(zh("Inherit", "改為沿用", "改为沿用"))}</button>` : ""}</div></section>
    ${r && r.meta && Object.keys(r.meta).length ? `<section><h5>Meta</h5><pre>${esc(JSON.stringify(r.meta, null, 2))}</pre></section>` : ""}
    ${r ? `<section><div class="fx-acts">${r.data ? `<button type="button" class="fx-btn pri" data-p="open">${esc(zh("Open", "開啟", "打开"))}</button>` : ""}
      ${r.data && !r.local ? `<button type="button" class="fx-btn" data-p="need">${esc(zh("Need", "Need", "Need"))}</button>` : ""}
      <button type="button" class="fx-btn" data-p="sign">${esc(zh("Sign", "簽署", "签署"))}</button><button type="button" class="fx-btn" data-p="path">${esc(zh("Copy path", "複製路徑", "复制路径"))}</button><button type="button" class="fx-btn" data-p="eus">${esc(zh("Copy EUS link", "複製 EUS 連結", "复制 EUS 链接"))}</button></div></section>` : ""}`;
  box.querySelector("[data-x]").onclick = () => { st.props = ""; box.classList.remove("on"); };
  const lawSet = async (how) => {
    try {
      if (how === "pick") await kernel.call("relation.open", { at: [segs] });
      else if (how === "clear") await kernel.trust.clearPathTags(segs);
      else if (how === "cut") await kernel.trust.setPathTags(segs, []);
      else {
        const tags = $("fx-law").value.split(",").map((x) => x.trim()).filter(Boolean);
        const bad = tags.filter((x) => !LT.parsePathTag(x));
        if (bad.length) throw new Error(zh("Not a path rule: ", "不是有效的規則：", "不是有效的规则：") + bad.join("; ") + "\nmode:freq:xfer:audit:tag");
        await kernel.trust.setPathTags(segs, tags);
      }
      paintProps();
    } catch (e) { fail(e); }
  };
  for (const b of box.querySelectorAll("[data-law]")) b.onclick = () => lawSet(b.dataset.law);
  for (const b of box.querySelectorAll("[data-p]")) b.onclick = () => {
    const a = b.dataset.p;
    if (a === "open") activate(r);
    else if (a === "need") needRows([r]);
    else if (a === "sign") signRows([r]);
    else if (a === "path") copyPath([r]);
    else if (a === "eus") copyEus([r]);
    else if (a === "refresh") checkUpdate(segs);
  };
}

// ---- import --------------------------------------------------------------------------------
  function relSegs(file, rootPrefix) {
    const rel = String((file && (file.webkitRelativePath || file.name)) || "");
    let parts = rel.split(/[/\\]/).map((s) => s.replace(/\n/g, "")).filter((s) => s && s !== "." && s !== "..");
    if (rootPrefix && parts[0] === rootPrefix) parts = parts.slice(1);
    return parts;
  }
  /** Group picked files into app packages (foo.js + foo/**) and loose files — LineTree stem contract. */
  function buildImportPackages(fileList, rootPrefix) {
    const entries = [];
    for (const f of fileList) {
      if (!f || f.size == null) continue;
      const segs = relSegs(f, rootPrefix);
    if (segs.length) entries.push({ file: f, segs, key: segs.join("/") });
    }
    const byTop = new Map();
  for (const e of entries) { if (!byTop.has(e.segs[0])) byTop.set(e.segs[0], []); byTop.get(e.segs[0]).push(e); }
  const out = [];
    const used = new Set();
    for (const [top, group] of byTop) {
    if (!/\.js$/i.test(top) || !group.some((e) => e.segs.length === 1)) continue;
      const stem = LT.PathDB.stem(top);
    const files = group.concat(byTop.get(stem) || []);
      for (const e of files) used.add(e.key);
    out.push({ id: "app:" + stem, kind: "app", title: top, sub: files.length + " files · program + /" + stem + "/", files });
    }
    for (const [top, group] of byTop) {
    const rest = group.filter((e) => !used.has(e.key));
    if (!rest.length) continue;
    const one = rest.length === 1 && rest[0].segs.length === 1;
    out.push({ id: (one ? "file:" : "dir:") + top, kind: one ? "file" : "dir", title: top, sub: one ? fmtSize(rest[0].file.size) : rest.length + " files", files: rest });
  }
  return out.sort((a, b) => (a.kind === "app" ? -1 : 0) - (b.kind === "app" ? -1 : 0) || a.title.localeCompare(b.title));
}
function openImport(fileList) {
      const first = [...fileList].find((f) => f && f.webkitRelativePath);
  const prefix = first ? String(first.webkitRelativePath).split(/[/\\]/)[0] : "";
  const pkgs = buildImportPackages(fileList, prefix);
  if (!pkgs.length) return LT.ui.alert(zh("Nothing to import", "沒有可匯入的東西", "没有可导入的内容"));
  const on = new Set(pkgs.map((p) => p.id));
    const host = document.createElement("div");
  host.className = "fx-imp";
  container.querySelector(".fx-main").appendChild(host);
  const paint = () => {
    const total = pkgs.filter((p) => on.has(p.id)).reduce((n, p) => n + p.files.length, 0);
    const bytesIn = pkgs.filter((p) => on.has(p.id)).reduce((n, p) => n + p.files.reduce((a, f) => a + (f.file.size || 0), 0), 0);
    const viaDef = LT.Carry.suggestVia({
      size: bytesIn, public: st.cwd[0] === "hub" || st.cwd[0] === "topic",
      route: kernel.config.carry && kernel.config.carry.route,
      cellular: !!(typeof navigator !== "undefined" && navigator.connection && (/cellular|none/i.test(String(navigator.connection.type || "")) || navigator.connection.saveData)),
      lowBattery: !!LT._lowBattery,
    });
    host.innerHTML = `<div class="hd"><button type="button" class="fx-btn" data-a="x">${esc(zh("Cancel", "取消", "取消"))}</button><b>${esc(zh("Import into ", "匯入到 ", "导入到 "))}/${esc(st.cwd.join("/"))}</b>
      <span class="fx-btn" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">${esc(zh("Distribute via", "發佈途徑", "发布途径"))} ${(LT.Carry && LT.Carry.listSources ? LT.Carry.listSources(kernel.config.carry) : [{ id: "peers", label: "Peers" }, { id: "ipfs", label: "IPFS" }]).map((s) => `<label style="display:inline-flex;align-items:center;gap:3px"><input type="checkbox" data-via-k="${esc(s.id)}"${(Array.isArray(viaDef) ? viaDef.includes(s.id) : viaDef === s.id) ? " checked" : ""}>${esc(s.id === "peers" ? zh("Peers", "同伴", "同伴") : s.label)}</label>`).join("")}</span>
      <button type="button" class="fx-btn pri" data-a="go"${total ? "" : " disabled"}>${esc(zh("Import ", "匯入 ", "导入 "))}${total}</button></div>
      <div class="list">${pkgs.map((p, i) => `<div class="it${on.has(p.id) ? " on" : ""}" data-i="${i}">${icoHtml({ name: p.title, dir: p.kind === "dir", data: false, app: p.kind === "app" })}<div><b>${esc(p.title)}</b><small>${esc(p.kind)} · ${esc(p.sub)}</small></div></div>`).join("")}</div>`;
    host.querySelector("[data-a=x]").onclick = () => host.remove();
    for (const el of host.querySelectorAll("[data-i]")) el.onclick = () => { const id = pkgs[+el.dataset.i].id; on.has(id) ? on.delete(id) : on.add(id); paint(); };
    host.querySelector("[data-a=go]").onclick = async (e) => {
      e.target.disabled = true;
      let n = 0;
      const errs = [];
      const files = pkgs.filter((p) => on.has(p.id)).flatMap((p) => p.files);
      const via = [...host.querySelectorAll("[data-via-k]:checked")].map((x) => x.dataset.viaK);
      if (!via.length) via.push("peers");
      const published = [];
      for (const f of files) {
        e.target.textContent = `${n}/${files.length}`;
        try {
          if (kernel.db.writeStream && f.file.size > 4 * 1024 * 1024) await kernel.db.writeStream([...st.cwd, ...f.segs], f.file, { mime: f.file.type || undefined });
          else await kernel.db.write([...st.cwd, ...f.segs], new Uint8Array(await f.file.arrayBuffer()), f.file.type ? { mime: f.file.type } : null);
          n++;
          published.push({ data: true, segs: [...st.cwd, ...f.segs], name: f.segs[f.segs.length - 1], size: f.file.size || 0 });
        } catch (err) { errs.push(f.key + ": " + (err.message || err)); }
      }
      host.remove();
      render();
      if (published.length) await publishRows(published, via);
      if (errs.length) fail((n ? n + " imported\n" : "") + errs.slice(0, 8).join("\n"));
    };
  };
    paint();
  }
function pickImport(folder) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.multiple = true;
  if (folder) inp.setAttribute("webkitdirectory", "");
  inp.onchange = () => { if (inp.files && inp.files.length) openImport(inp.files); };
    inp.click();
  }

// ---- pick mode ------------------------------------------------------------------------------
function finishPick(path) {
  if (!pick) return;
  const done = typeof pick.resolve === "function" ? pick.resolve : (typeof pick.done === "function" ? pick.done : null);
  if (!done) return;
  if (path === false || path == null) return done(path === false ? false : null);
  done(Array.isArray(path) ? path.filter(Boolean) : String(path || "").split("/").filter(Boolean));
}
function paintPickOk() {
  if (!pick) return;
  const ok = $("fx-ok");
  const one = selected()[0];
  if (pickMode === "dir") ok.disabled = !st.cwd.length && !(one && one.dir);
  else if (pickMode === "file") ok.disabled = !(one && one.data);
  else ok.disabled = !(one || st.cwd.length);
}
if (pick) {
  $("fx-x").onclick = () => finishPick(null);
  if (pickAllowSkip) $("fx-skip").onclick = () => finishPick(false);
  $("fx-ok").onclick = () => {
    const one = selected()[0];
    if (pickMode === "file") return one && one.data ? finishPick(one.segs) : null;
    if (pickMode === "dir") return finishPick(one && one.dir ? [...st.cwd, one.enter] : st.cwd);
    finishPick(one ? one.segs : st.cwd);
  };
}

// ---- toolbar & keys --------------------------------------------------------------------------
$("fx-back").onclick = goBack;
$("fx-fwd").onclick = goFwd;
$("fx-reload").onclick = () => reload();
$("fx-home").onclick = () => goHome();
$("fx-upb").onclick = goUp;
wireOmni();
$("fx-q").oninput = (e) => { st.q = e.target.value; if (!st.web) paintList(); };
for (const b of $("fx-head").querySelectorAll("[data-sort]")) b.onclick = () => {
  if (st.sort.key === b.dataset.sort) st.sort.dir *= -1; else st.sort = { key: b.dataset.sort, dir: 1 };
  st.rows = sortRows(st.rows);
  paintList();
};
if (pick) $("fx-new").onclick = () => newItem("dir");
else {
  $("fx-mb").onclick = () => fx.classList.toggle("side");
  $("fx-view").onchange = (e) => { st.view = e.target.value; $("fx-signers").classList.toggle("on", st.view === "signer"); render(); };
  for (const k of ["tags", "tids", "keys"]) $("fx-s-" + k).onchange = (e) => {
    st.signers[k] = e.target.value.split(",").map((x) => x.trim()).filter(Boolean).map((x) => (k === "keys" ? x.toLowerCase() : x));
    render();
  };
  $("fx-layout").onclick = () => { st.layout = st.layout === "list" ? "grid" : "list"; $("fx-layout").textContent = st.layout === "list" ? "▦" : "☰"; paintList(); };
  $("fx-new").onclick = () => openNew();
  $("fx-star").onclick = () => toggleStar().catch(fail);
  $("fx-save").onclick = () => saveWeb();
  $("fx-getapp").onclick = () => installWeb();
  $("fx-out").onclick = () => { if (st.web) kernel.call("device.openUrl", st.web).catch(fail); };
  $("fx-copyl").onclick = () => { if (st.web) copyText(st.web); };
  const list = $("fx-list");
  list.oncontextmenu = (e) => { if (st.web || e.target.closest(".fx-row")) return; e.preventDefault(); st.sel.clear(); repaintSel(); openMenu(e.clientX, e.clientY, e.target); };
  list.onclick = (e) => {
    const a = e.target.closest && e.target.closest("a[data-href]");
    if (a) { e.preventDefault(); follow(a.getAttribute("data-href")); return; }
    if (!e.target.closest(".fx-row")) { st.sel.clear(); repaintSel(); }
  };
  list.ondragover = (e) => { if (st.web) return; if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); list.classList.add("drop"); } };
  list.ondragleave = (e) => { if (e.target === list) list.classList.remove("drop"); };
  list.ondrop = (e) => {
    list.classList.remove("drop");
    if (st.web) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); openImport(e.dataTransfer.files); }
  };
  (function watchUpgrade() {
    if (!kernel.app) return;
    const off = kernel.db.watch(kernel.app.path, async () => {
      const v = await kernel.db.verdict(kernel.app.path).catch(() => null);
      if (!v || v.hash === kernel.app.hash) return;
      off();
      const b = $("fx-selfup");
      b.style.display = "inline-block";
      b.onclick = () => kernel.reload();
    });
  })();
  }
  container.addEventListener("keydown", (e) => {
  if (e.target.closest("input,textarea,select")) return;
  const mod = e.metaKey || e.ctrlKey;
  const rows = visibleRows();
  const names = rows.map((r) => r.name);
  const cur = names.indexOf(st.anchor);
  const step = (d) => {
      e.preventDefault();
    const n = names[Math.max(0, Math.min(names.length - 1, (cur < 0 ? (d > 0 ? -1 : names.length) : cur) + d))];
    if (!n) return;
    if (e.shiftKey) { selectRange(n); st.anchor = n; } else selectOnly(n);
    repaintSel();
    const el = $("fx-list").querySelector(`.fx-row[data-n="${CSS.escape(n)}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  };
  if (e.key === "ArrowDown") return step(1);
  if (e.key === "ArrowUp" && !mod) return step(-1);
  if (e.key === "ArrowUp" && mod) { e.preventDefault(); return goUp(); }
  if (e.key === "Enter" && e.shiftKey) { const r = rowByName(st.anchor); if (r) { e.preventDefault(); openInside(r); } return; }
  if (e.key === "Enter" || (e.key === "ArrowDown" && mod)) { const r = rowByName(st.anchor); if (r) { e.preventDefault(); activate(r); } return; }
  if (e.key === "Backspace" && !mod && pick) { e.preventDefault(); return goUp(); }
  if (mod && e.key === "[") { e.preventDefault(); return goBack(); }
  if (mod && e.key === "]") { e.preventDefault(); return goFwd(); }
  if (e.key === "/" || (mod && e.key === "f")) { e.preventDefault(); return $("fx-q").focus(); }
  if (mod && e.key === "l") { e.preventDefault(); const a = $("fx-addr"); a.focus(); a.select(); return; }
  if (pick) return;
  if (mod && e.key === "a") { e.preventDefault(); st.sel = new Set(names); return repaintSel(); }
  if (e.key === "Escape") { st.sel.clear(); closeMenu(); return repaintSel(); }
  if (e.key === "F2") { const r = rowByName(st.anchor); if (r) { e.preventDefault(); rename(r); } return; }
  if (mod && e.key === "c") { e.preventDefault(); const s = selected(); if (s.length) { st.clip = { mode: "copy", items: s.map((r) => r.segs) }; paintList(); } return; }
  if (mod && e.key === "x") { e.preventDefault(); const s = selected(); if (s.length) { st.clip = { mode: "cut", items: s.map((r) => r.segs) }; paintList(); } return; }
  if (mod && e.key === "v") { e.preventDefault(); return paste(); }
  if (mod && e.key === "d") { e.preventDefault(); const s = selected(); (async () => { for (const r of s) await copyTree(r.segs, segsOf(await uniqueName(st.cwd, r.name))); render(); })(); return; }
  if (mod && e.shiftKey && (e.key === "n" || e.key === "N")) { e.preventDefault(); return openNew({ type: "dir" }); }
  if (mod && e.key === "n") { e.preventDefault(); return openNew({ type: "text" }); }
  if (mod && e.key === "i") { e.preventDefault(); st.props = st.anchor || "."; return paintProps(); }
  if (e.key === "Delete" || (e.key === "Backspace" && mod)) { e.preventDefault(); return del(selected()); }
});

let rerender = 0;
kernel.db.watch("", () => { clearTimeout(rerender); rerender = setTimeout(render, 800); });
kernel.on("install", () => { clearTimeout(rerender); rerender = setTimeout(render, 40); });
if (typeof kernel.on === "function") { try { kernel.on("marks", () => reloadMarks()); } catch {} }
(async () => {
  try { await migrateMarks(); } catch {}
  const prev = st.hist.slice();
  const loaded = await histLoad();
  const seen = new Set();
  st.hist = [...prev, ...loaded].filter((x) => x && x.ref && !seen.has(x.ref) && seen.add(x.ref)).slice(0, HIST_MAX);
  if (prev.length) {
    try {
      if (kernel.local && kernel.local.set) await kernel.local.set(HIST_KEY, st.hist);
      else await kernel.call("local.set", [HIST_KEY, st.hist]);
    } catch {}
  }
  await reloadMarks();
})();
render();
$("fx-list").focus();
});
