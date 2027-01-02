// hub/hub.js — Hub: programs as a store you can trust and a manager for what you keep.
// Standing is never a company's ranking: each signature on a program is a vote, your circle
// weighs the signers, and the version most of them back is the one that runs. Browse follows the
// /hub path itself: every layer is a collection page (its runnable apps + deeper sets), listed one
// layer at a time so a huge hub is never walked. A package's payload downloads with visible,
// resumable progress (core/pkg.js).
LT.registerApp("hub", function (kernel, container, LT) {
  const Sign = LT.Sign;
  const HUB = ((LT.PATHS && LT.PATHS.HUB) || ["hub"]).slice();
  const SHELL_KEY = ((LT.DEFAULTS && LT.DEFAULTS.shellPath) || [...HUB, "engine", "shell"]).join("\n");
  const PROFILE = (LT.PATHS && LT.PATHS.PROFILE) || ["profile"];
  const PAGE = 48;
  const me = kernel.id.pubHex;
  const about = (text) => (LT.appAbout ? LT.appAbout(text) : text);
  const shown = (name, path) => (LT.appLabel ? LT.appLabel(name, path) : name);
  const zh = (en, hant, hans) => {
    if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
    const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
    if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
    return l.startsWith("zh") ? hans : en;
  };
  const MAIN = zh("Main", "主要", "主要");
  const SCOPES = [["all", zh("All", "全部", "全部")], ["circle", zh("Circle", "圈子", "圈子")], ["world", zh("World", "世界", "世界")], ["mine", zh("Mine", "我的", "我的")]];
  const SORTS = [["trust", zh("Trusted", "最可信", "最可信")], ["popular", zh("Most backed", "最多背書", "最多背书")], ["new", zh("Newest", "最新", "最新")], ["name", zh("Name", "名稱", "名称")]];
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const hue = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  const tint = (s) => `background:linear-gradient(145deg,hsl(${hue(s)},55%,52%),hsl(${(hue(s) + 40) % 360},50%,38%))`;
  const key = (p) => p.join("\n");
  const ago = (ts) => {
    const s = Math.max(0, (Date.now() - (Number(ts) || 0)) / 1000);
    if (!ts) return "";
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    if (s < 86400 * 60) return Math.floor(s / 86400) + "d";
    return new Date(ts).toLocaleDateString();
  };
  function i18nText(v) {
    if (v == null) return "";
    if (typeof v !== "object") return String(v);
    const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
    if (/^zh-(hant|hk|tw|mo)/.test(l) && v["zh-Hant"]) return String(v["zh-Hant"]);
    if (l.startsWith("zh") && (v["zh-Hans"] || v["zh-Hant"])) return String(v["zh-Hans"] || v["zh-Hant"]);
    return String(v.en || v["zh-Hant"] || v["zh-Hans"] || "");
  }
  const bytes = (n) => {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    const u = ["KB", "MB", "GB", "TB"];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + u[i];
  };
  const SEEN_KEY = "hub-seen:" + String(me).slice(0, 16);
  const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") || {}; } catch { return {}; } };
  const markSeen = (path, hash) => { const s = seen(); s[key(path)] = hash; try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch {} };

  const st = { tab: "browse", layer: HUB.slice(), shown: PAGE, top: false, scope: "all", sort: "trust", lsort: "recent", q: "", open: "",
    ufilter: "all", upioneer: "", ushown: 40, ufresh: false, pub: null };
  const RISE_DAYS = 40;
  const UFILTERS = [["all", zh("All", "全部", "全部")], ["installed", zh("Installed", "已安裝", "已安装")], ["trying", zh("Trying", "試用中", "试用中")]];
  const people = new Map();
  const pkgs = new Map(); // path key → pkg.info
  const prog = new Map(); // path key → pkg.progress
  const items = new Map(); // path key → readItem | null
  const layers = new Map(); // layer key → { path, names, entries: Map(name → entry | null), self }
  const titles = new Map(); // path key → display name (breadcrumbs)
  const icons = new Map(); // path key → icon data URL | "" (set mosaics)

  container.innerHTML = `<style>
    .hb{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:14px var(--lt-font);position:relative}
    .hb-hd{flex:none;display:flex;align-items:center;gap:10px;padding:12px 14px 4px;background:var(--lt-surface)}
    .hb-hd b{font-size:24px;font-weight:800;letter-spacing:-.02em}
    .hb-hd .sp{flex:1}
    .hb-q{flex:0 1 320px;min-width:120px;border:0;border-radius:10px;padding:9px 12px;background:var(--lt-surface-2);color:inherit;font:inherit}
    .hb-tabs{flex:none;display:flex;gap:4px;padding:4px 10px 0;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);overflow-x:auto;scrollbar-width:none}
    .hb-tabs::-webkit-scrollbar{display:none}
    .hb-tabs button{flex:none;white-space:nowrap;border:0;background:transparent;color:var(--lt-muted);font:inherit;font-weight:700;padding:9px 14px;cursor:pointer;border-bottom:2px solid transparent}
    .hb-tabs button.on{color:var(--lt-accent);border-bottom-color:var(--lt-accent)}
    .hb-tabs .badge{display:inline-block;min-width:16px;padding:0 5px;margin-left:4px;border-radius:8px;background:var(--lt-accent);color:#fff;font-size:11px;line-height:16px}
    .hb-bar{flex:none;display:flex;flex-direction:column;gap:8px;padding:10px 12px 8px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
    .hb-chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}
    .hb-chips button{flex:none;border:1px solid var(--lt-border);border-radius:999px;padding:6px 14px;background:var(--lt-surface);color:var(--lt-text);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
    .hb-chips button.on{background:var(--lt-text);border-color:var(--lt-text);color:var(--lt-bg)}
    .hb-chips.small button{padding:4px 10px;font-size:12px;font-weight:600;color:var(--lt-muted)}
    .hb-chips.small button.on{background:var(--lt-accent-soft,#e8f0fe);border-color:var(--lt-accent);color:var(--lt-accent)}
    .hb-bd{flex:1;min-height:0;overflow:auto;padding:4px 0 24px}
    .hb-sec{display:flex;align-items:baseline;gap:8px;margin:18px 16px 8px}
    .hb-sec b{font-size:19px;font-weight:800}
    .hb-sec span{color:var(--lt-muted);font-size:12px}
    .hb-crumb{display:flex;align-items:center;gap:2px;margin:10px 12px 0;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
    .hb-crumb button{border:0;background:transparent;color:var(--lt-accent);font:inherit;font-weight:650;padding:4px 6px;border-radius:6px;cursor:pointer}
    .hb-crumb button:last-child{color:var(--lt-text);cursor:default}
    .hb-crumb i{color:var(--lt-muted);font-style:normal}
    .hb-hero2{position:relative;display:flex;align-items:center;gap:16px;margin:8px 16px 4px;padding:18px;border-radius:18px;color:#fff;overflow:hidden;min-height:96px}
    .hb-hero2 .t{flex:1;min-width:0}
    .hb-hero2 .t > b{display:block;font-size:26px;font-weight:800;letter-spacing:-.02em;overflow:hidden;text-overflow:ellipsis}
    .hb-hero2 p{margin:4px 0 0;font-size:13px;opacity:.92;line-height:1.45}
    .hb-hero2 small{display:block;margin-top:8px;font-size:12px;opacity:.85}
    .hb-hero2 .acts{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap}
    .hb-hero2 .hb-get{background:#fff;color:#111}
    .hb-hero2 .hb-btn{background:rgba(255,255,255,.18);border-color:rgba(255,255,255,.4);color:#fff}
    .hb-hero2 > .hb-ico{width:84px;height:84px;border-radius:20px;font-size:32px;box-shadow:0 4px 14px rgba(0,0,0,.25)}
    .hb-art{flex:none;display:grid;grid-template-columns:repeat(2,42px);gap:6px}
    .hb-art .hb-ico{width:42px;height:42px;border-radius:11px;font-size:16px;box-shadow:0 2px 8px rgba(0,0,0,.22)}
    .hb-sets{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin:0 16px}
    .hb-set{display:flex;align-items:center;gap:12px;min-width:0;padding:12px;border-radius:14px;background:var(--lt-surface);border:1px solid var(--lt-border);cursor:pointer;color:inherit;font:inherit;text-align:left}
    .hb-set:hover{border-color:var(--lt-accent)}
    .hb-set .hb-nm b{font-size:14.5px}
    .hb-mos{flex:none;width:52px;height:52px;border-radius:13px;display:grid;grid-template-columns:1fr 1fr;gap:3px;padding:4px;box-sizing:border-box;background:var(--lt-surface-2)}
    .hb-mos span{border-radius:5px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800;overflow:hidden}
    .hb-mos img{width:100%;height:100%;object-fit:cover}
    .hb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;margin:0 16px}
    .hb-tile{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px;border-radius:14px;background:var(--lt-surface);border:1px solid var(--lt-border);cursor:pointer;user-select:none}
    .hb-tile:hover{border-color:color-mix(in srgb,var(--lt-accent) 50%,var(--lt-border))}
    .hb-tile .top{display:flex;gap:12px;align-items:center;min-width:0}
    .hb-tile .hb-nm span{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
    .hb-tile .bot{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:6px;min-width:0}
    .hb-tile .bot .sp{flex:1}
    .hb-in{flex:none;border:0;border-radius:999px;padding:5px 10px;background:var(--lt-surface-2);color:var(--lt-text);font:inherit;font-size:12px;font-weight:700;cursor:pointer}
    .hb-more{display:block;margin:16px auto 0;border:1px solid var(--lt-border);border-radius:999px;padding:8px 18px;background:var(--lt-surface);color:inherit;font:inherit;font-weight:650;cursor:pointer}
    .hb-list{margin:0 16px;border-radius:14px;background:var(--lt-surface);overflow:hidden}
    .hb-item{display:flex;align-items:center;gap:12px;padding:10px 12px;border-bottom:1px solid var(--lt-border);cursor:pointer;user-select:none}
    .hb-item:last-child{border-bottom:0}
    .hb-item:hover{background:var(--lt-surface-2)}
    .hb-ico{flex:none;width:52px;height:52px;border-radius:13px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:20px;overflow:hidden;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.1)}
    .hb-ico img{width:100%;height:100%;object-fit:cover}
    .hb-nm{flex:1;min-width:0}
    .hb-nm b{display:block;font-size:15px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .hb-nm span{display:block;margin-top:2px;font-size:12.5px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .hb-nm .row2{display:flex;align-items:center;gap:6px;margin-top:4px}
    .hb-faces{display:inline-flex}
    .hb-faces .hb-av{margin-left:-5px;border:1.5px solid var(--lt-surface)}
    .hb-faces .hb-av:first-child{margin-left:0}
    .hb-av{flex:none;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:9px;overflow:hidden}
    .hb-av img{width:100%;height:100%;object-fit:cover}
    .hb-ring{font-size:11.5px;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .hb-ring b{color:var(--lt-text)}
    .hb-abt{display:flex;gap:12px;font-size:13px;font-weight:600;color:var(--lt-muted)}.hb-abt:empty{display:none}
    .hb-get{flex:none;min-width:64px;border:0;border-radius:999px;padding:6px 14px;font:inherit;font-weight:800;font-size:13px;cursor:pointer;background:var(--lt-surface-2);color:var(--lt-accent);position:relative;overflow:hidden}
    .hb-get.pri{background:var(--lt-accent);color:#fff}
    .hb-get .fill{position:absolute;left:0;top:0;bottom:0;background:color-mix(in srgb,var(--lt-accent) 25%,transparent);pointer-events:none}
    .hb-get span{position:relative}
    .hb-kind{flex:none;padding:1px 7px;border-radius:999px;background:var(--lt-surface-2);color:var(--lt-muted);font-size:10px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
    .hb-upd{flex:none;padding:1px 7px;border-radius:999px;background:#ff9500;color:#fff;font-size:10px;font-weight:800}
    .hb-warn{flex:none;padding:1px 7px;border-radius:999px;border:1px solid #e6a23c;color:#e6a23c;font-size:10px;font-weight:700}
    .hb-empty{padding:48px 16px;text-align:center;color:var(--lt-muted);line-height:1.6}
    .hb-acts{display:none;gap:6px;flex-wrap:wrap;padding:0 12px 12px 76px;border-bottom:1px solid var(--lt-border)}
    .hb-acts.on{display:flex}
    .hb-btn{border:1px solid var(--lt-border);border-radius:9px;padding:7px 12px;background:var(--lt-surface);color:inherit;font:inherit;font-size:13px;font-weight:650;cursor:pointer}
    .hb-btn.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
    .hb-btn.danger{color:#d9363e}
    .hb-bar2{height:4px;border-radius:2px;background:var(--lt-surface-2);overflow:hidden;margin-top:6px}
    .hb-bar2 i{display:block;height:100%;background:var(--lt-accent);transition:width .4s}
    .hb-sheet{position:absolute;inset:0;z-index:40;background:rgba(0,0,0,.35);display:flex;justify-content:flex-end}
    .hb-sheet-in{width:min(560px,100%);height:100%;overflow:auto;background:var(--lt-bg);box-shadow:-10px 0 30px rgba(0,0,0,.2);padding:0 16px 28px;box-sizing:border-box}
    .hb-sheet-hd{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:12px 0;background:var(--lt-bg)}
    .hb-sheet-hd .sp{flex:1}
    .hb-hero{display:flex;gap:16px;align-items:center;margin:4px 0 14px}
    .hb-hero .hb-ico{width:96px;height:96px;border-radius:22px;font-size:36px}
    .hb-hero b{display:block;font-size:22px;font-weight:800}
    .hb-hero span{display:block;font-size:13px;color:var(--lt-muted);margin-top:2px}
    .hb-hero .hb-get{margin-top:10px;padding:7px 22px;font-size:14px}
    .hb-facts{display:grid;grid-template-columns:repeat(4,1fr);gap:0;margin:0 0 16px;padding:10px 0;border-top:1px solid var(--lt-border);border-bottom:1px solid var(--lt-border);text-align:center}
    .hb-facts div{padding:0 4px;border-left:1px solid var(--lt-border)}
    .hb-facts div:first-child{border-left:0}
    .hb-facts small{display:block;font-size:10.5px;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.04em}
    .hb-facts b{display:block;font-size:16px;margin-top:3px}
    .hb-h{margin:18px 0 8px;font-size:17px;font-weight:800}
    .hb-card{border:1px solid var(--lt-border);border-radius:12px;padding:12px;margin:0 0 8px;background:var(--lt-surface)}
    .hb-ver{display:flex;align-items:center;gap:8px}
    .hb-ver.win{color:var(--lt-accent)}
    .hb-ver code{font:11px var(--lt-mono);color:var(--lt-muted)}
    .hb-ver .sp{flex:1}
    .hb-signer{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--lt-border)}
    .hb-signer:first-child{border-top:0}
    .hb-ctx{position:fixed;z-index:60;min-width:170px;padding:6px;border-radius:12px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:0 12px 30px rgba(0,0,0,.25)}
    .hb-ctx button{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;padding:8px 10px;border-radius:8px;cursor:pointer}
    .hb-ctx button:hover{background:var(--lt-surface-2)}
    .hb-note{margin:12px 16px 0;color:var(--lt-muted);font-size:12.5px;line-height:1.5}
    .hb-rise{margin:0 16px 10px;display:flex;flex-direction:column;gap:8px}
    .hb-rise .top{display:flex;gap:12px;align-items:center;min-width:0}
    .hb-rise .hb-ico{width:44px;height:44px;border-radius:11px;font-size:17px}
    .hb-rise p{margin:0;font-size:13px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
    .hb-rise .acts{display:flex;gap:6px;flex-wrap:wrap}
    .hb-seg{display:inline-flex;margin-left:auto;padding:2px;border-radius:10px;background:var(--lt-surface-2)}
    .hb-seg button{border:0;border-radius:8px;min-height:36px;padding:0 14px;background:transparent;color:var(--lt-muted);font:inherit;font-size:13px;font-weight:650;cursor:pointer}
    .hb-seg button.on{background:var(--lt-surface);color:var(--lt-text);box-shadow:0 1px 3px rgba(0,0,0,.16)}
    .hb-up .prog{position:relative;flex:none;width:52px;height:52px}
    .hb-up .prog>svg{position:absolute;inset:0;transform:rotate(-90deg)}.hb-up .prog .hb-ico{position:absolute;inset:7px;width:38px;height:38px;border-radius:50%;font-size:15px}
    .hb-up .prog i{position:absolute;right:-4px;top:-4px;min-width:20px;height:20px;box-sizing:border-box;padding:0 5px;border-radius:10px;background:var(--lt-text);color:var(--lt-bg);font:700 11px/20px var(--lt-font);text-align:center}
    .hb-up .hb-get{min-height:36px}.hb-dots{flex:none;width:40px;height:40px;border:0;border-radius:50%;background:transparent;color:var(--lt-muted);font:700 18px/1 var(--lt-font);cursor:pointer}
    .hb-go{display:flex;align-items:center;gap:12px;width:calc(100% - 32px);min-height:56px;margin:14px 16px 0;padding:8px 14px;border:0;border-radius:14px;background:var(--lt-surface);color:inherit;font:inherit;text-align:start;cursor:pointer}.hb-go b{flex:1;min-width:0;font-weight:650}.hb-go small{display:block;color:var(--lt-muted);font-weight:400;font-variant-numeric:tabular-nums}
    .hb-in2{display:grid;gap:14px}.hb-in2 label{display:grid;gap:5px;font-size:13px;color:var(--lt-muted)}.hb-in2 input,.hb-in2 select{min-height:44px;border:1px solid var(--lt-border);border-radius:12px;padding:0 12px;background:var(--lt-surface);color:var(--lt-text);font:inherit;font-size:16px}.hb-in2 .ck{display:flex;align-items:center;gap:10px;min-height:44px;color:var(--lt-text);font-size:15px}.hb-in2 .ck input{width:20px;min-height:20px;height:20px}
    .hb-fine{display:flex;align-items:center;gap:10px;margin:0 16px;padding:14px;border-radius:14px;background:var(--lt-surface);color:var(--lt-muted);font-weight:600}
    @media (max-width:520px){.hb-up{gap:8px}.hb-seg button{padding:0 11px}}
    .hb-votes{flex:none;text-align:center;min-width:52px}
    .hb-votes b{display:block;font-size:20px;font-weight:800;line-height:1}
    .hb-votes small{font-size:10.5px;color:var(--lt-muted)}
    .hb-tag{flex:none;padding:1px 7px;border-radius:999px;background:var(--lt-accent-soft,#e8f0fe);color:var(--lt-accent);font-size:10.5px;font-weight:800}
    .hb-nm .hb-tag{display:inline-block;margin:0 0 0 4px;vertical-align:2px;white-space:nowrap;font-size:10.5px;color:var(--lt-accent)}
    .hb-form{margin:0 16px;display:flex;flex-direction:column;gap:12px}
    .hb-form label{display:flex;flex-direction:column;gap:5px;font-size:12.5px;font-weight:700;color:var(--lt-muted)}
    .hb-form input,.hb-form textarea,.hb-form select{border:1px solid var(--lt-border);border-radius:10px;padding:9px 11px;background:var(--lt-surface);color:var(--lt-text);font:inherit;font-size:16px;font-weight:400;min-width:0}
    .hb-form textarea{min-height:96px;resize:vertical;font-family:var(--lt-mono);font-size:13px}
    .hb-form .two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .hb-form .seg{display:flex;gap:6px;flex-wrap:wrap}
    .hb-form .hint{font-size:12px;font-weight:400;color:var(--lt-muted)}
    .hb-form .err{color:#d9363e;font-weight:600}
    .hb-pick{max-height:220px;overflow:auto;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface)}
    .hb-pick button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;color:inherit;font:12.5px var(--lt-mono);padding:8px 10px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .hb-pick button:last-child{border-bottom:0}
    .hb-pick button.on{background:var(--lt-accent-soft,#e8f0fe);color:var(--lt-accent)}
    @media (max-width:520px){.hb-form .two{grid-template-columns:1fr}}
  </style>
  <div class="hb">
    <div class="hb-hd"><b>Hub</b><span class="sp"></span><input class="hb-q" id="hb-q" placeholder="${esc(zh("Search this layer", "搜尋這一層", "搜索这一层"))}  /" spellcheck="false"></div>
    <div class="hb-tabs" id="hb-tabs"><button type="button" data-tab="browse" class="on">${esc(zh("Browse", "瀏覽", "浏览"))}</button><button type="button" data-tab="installed">${esc(zh("Mine", "我的", "我的"))}<span class="badge" id="hb-dl" style="display:none"></span></button><button type="button" data-tab="updates">${esc(zh("New versions", "新版本", "新版本"))}</button><button type="button" data-tab="publish">${esc(zh("Publish", "發佈", "发布"))}</button></div>
    <div class="hb-bar" id="hb-bar"></div>
    <div class="hb-bd" id="hb-bd"><div class="hb-empty">…</div></div>
  </div>`;
  const $ = (s) => container.querySelector(s);
  const root = $(".hb");

  // ---- people & packages -------------------------------------------------------------------
  async function person(pub) {
    if (people.has(pub)) return people.get(pub);
    const info = await kernel.trust.peerInfo(pub).catch(() => null);
    const tid = (info && info.traceid) || (pub === me ? kernel.id.traceid : "");
    const s = tid ? await kernel.db.resolveJSON([...PROFILE, tid, pub, "social.json"]).catch(() => null) : null;
    const row = { pub, tid, name: (s && s.name) || "", avatar: s && typeof s.avatar === "string" && s.avatar.startsWith("data:") ? s.avatar : "", imp: null };
    people.set(pub, row);
    return row;
  }
  /** Load people we have not met yet, with how my circle sees them. */
  async function meet(pubs) {
    const fresh = [...new Set(pubs)].filter((p) => !people.has(p));
    if (!fresh.length) return;
    const imps = await kernel.trust.impressions(fresh).catch(() => ({}));
    await Promise.all(fresh.map(async (pub) => { const p = await person(pub); p.imp = imps[pub] || null; }));
  }
  const face = (p, z) => `<span class="hb-av" title="${esc(p.name || p.tid || p.pub.slice(0, 10))}" style="width:${z || 18}px;height:${z || 18}px;background:hsl(${hue(p.tid || p.pub)},45%,42%)">${p.avatar ? `<img alt="" src="${esc(p.avatar)}">` : esc(String(p.name || p.tid || p.pub).slice(0, 2).toUpperCase())}</span>`;
  const label = (p) => p.pub === me ? zh("You", "你", "你") : (p.name || p.tid || p.pub.slice(0, 10) + "…");
  async function pkg(path) {
    const k = key(path);
    if (pkgs.has(k)) return pkgs.get(k);
    const info = await kernel.call("pkg.info", { path }).catch(() => null);
    pkgs.set(k, info);
    return info;
  }
  async function progress(path, fresh) {
    const k = key(path);
    if (!fresh && prog.has(k)) return prog.get(k);
    const p = await kernel.call("pkg.progress", { path }).catch(() => null);
    prog.set(k, p);
    return p;
  }
  function iconHtml(it, cls) {
    const info = pkgs.get(key(it.path));
    const img = info && info.icon;
    return `<span class="hb-ico ${cls || ""}" style="${tint(it.name)}">${img ? `<img alt="" src="${esc(img)}">` : esc(String(it.name).slice(0, 1).toUpperCase())}</span>`;
  }

  // ---- catalog ------------------------------------------------------------------------------
  async function readItem(path, parent) {
    const one = { requireOwnIfSolo: false }, meta = await kernel.db.meta(path, one).catch(() => null);
    const ins = await kernel.db.inspect(path).catch(() => null);
    const latest = new Map();
    for (const c of (ins && ins.claims) || []) {
      const cur = latest.get(c.pub);
      if (!cur || c.ts > cur.ts) latest.set(c.pub, c);
    }
    const signers = [...latest.values()].filter((c) => c.hash);
    if (!signers.length || (meta && meta.kind === "dir")) return null;
    const best = await kernel.trust.best(path, one).catch(() => null);
    const versions = [];
    const seenH = new Map();
    for (const c of signers) {
      const v = seenH.get(c.hash) || { hash: c.hash, meta: c.meta, pubs: [], ts: 0 };
      v.pubs.push(c.pub);
      v.ts = Math.max(v.ts, c.ts || 0);
      if (!seenH.has(c.hash)) { seenH.set(c.hash, v); versions.push(v); }
    }
    versions.sort((a, b) => b.pubs.length - a.pubs.length || b.ts - a.ts);
    return {
      path, parent: parent || null, meta: meta || {}, kids: [],
      name: (meta && meta.name) || path[path.length - 1],
      desc: about(String((meta && (meta.description || meta.desc)) || "").slice(0, 240)),
      shelf: Array.isArray(meta && meta.shelf) ? meta.shelf : [],
      signers: signers.map((c) => c.pub), versions,
      win: best && best.hash ? best.hash : (versions[0] && versions[0].hash),
      ts: Math.max(0, ...signers.map((c) => c.ts || 0)),
    };
  }
  async function item(path, parent) {
    const k = key(path);
    if (items.has(k)) return items.get(k);
    const it = await readItem(path, parent);
    items.set(k, it);
    if (it) await Promise.all([meet(it.signers), pkg(path)]);
    return it;
  }
  /** One /hub layer; children are classified only as they are shown (Sign.hubEntry). */
  async function layer(path) {
    const k = key(path);
    if (layers.has(k)) return layers.get(k);
    const [names, self] = await Promise.all([
      Sign.hubNames(kernel, path),
      path.length > HUB.length ? Sign.hubEntry(kernel, path) : null,
    ]);
    const L = { path: path.slice(), names, entries: new Map(), self };
    if (self && self.content) {
      const body = await kernel.db.resolveJSON(path).catch(() => null);
      self.name = i18nText(body && (body.name || body.title)) || self.name;
      self.desc = i18nText(body && (body.description || body.desc)) || self.desc;
    }
    if (self) titles.set(k, self.name);
    if (self && self.app) self.it = await item(path);
    layers.set(k, L);
    return L;
  }
  async function classify(L, names) {
    const parent = L.self && L.self.app && L.self.it ? L.self.it : null;
    await Promise.all(names.filter((n) => !L.entries.has(n)).map(async (n) => {
      const e = await Sign.hubEntry(kernel, [...L.path, n]);
      if (e && e.app) {
        e.it = await item(e.path, parent);
        if (e.it) e.it.kids = e.kids;
        else e.app = false;
      }
      if (e && e.content) {
        const body = await kernel.db.resolveJSON(e.path).catch(() => null);
        const name = i18nText(body && (body.name || body.title)) || e.name;
        const desc = i18nText(body && (body.description || body.desc)) || e.desc;
        e.name = name;
        e.desc = desc;
        e.it = {
          path: e.path, parent, meta: e.meta || {}, kids: e.kids, name, desc,
          shelf: [], signers: [], versions: [], win: e.hash || "", ts: 0,
          content: true, kind: e.kind, opener: e.opener,
        };
      }
      const keep = e && (e.app || e.content || e.kids.length) ? e : null;
      if (keep) titles.set(key(e.path), e.name);
      L.entries.set(n, keep);
    }));
  }
  function invalidate() {
    items.clear();
    layers.clear();
    pkgs.clear();
  }
  function standing(it) {
    let level = 0, circle = 0, mine = false;
    for (const pub of it.signers) {
      const imp = (people.get(pub) || {}).imp;
      if (pub === me) mine = true;
      if (imp) { level += imp.level || 0; if (!imp.me && ((imp.mine && imp.mine.length) || imp.vouch)) circle++; }
    }
    return { level, circle, mine, n: it.signers.length };
  }
  async function installedMap() {
    const list = await kernel.listMenu().catch(() => []);
    return new Map(list.map((e) => [key(e.path), e]));
  }
  /** Where the program lives on Start: mine if I placed it, else its author's. */
  function catOf(it, have) {
    const row = have && have.get(key(it.path));
    const shelf = row && Array.isArray(row.shelf) ? row.shelf : it.shelf;
    return shelf && shelf.length ? shelf.map(about).join(" › ") : MAIN;
  }
  const isNew = (it) => { const s = seen()[key(it.path)]; return !!(s && it.win && s !== it.win); };
  const signerText = (it) => it.signers.map((p) => { const x = people.get(p); return x ? x.name + " " + x.tid : ""; }).join(" ");

  // ---- bar ----------------------------------------------------------------------------------
  function paintBar() {
    const bar = $("#hb-bar");
    const chips = (name, list, on, cls) => `<div class="hb-chips ${cls || ""}">${list.map(([k, l]) => `<button type="button" data-${name}="${esc(k)}" class="${on === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
    if (st.tab === "browse") bar.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap">${chips("scope", SCOPES, st.scope, "small")}${chips("sort", SORTS, st.sort, "small")}</div>`;
    else if (st.tab === "updates") bar.innerHTML = chips("ufilter", UFILTERS, st.ufilter, "small");
    else bar.innerHTML = "";
    bar.style.display = bar.innerHTML ? "" : "none";
    for (const b of bar.querySelectorAll("[data-ufilter]")) b.onclick = () => { st.ufilter = b.dataset.ufilter; paint(); };
    for (const b of bar.querySelectorAll("[data-scope]")) b.onclick = () => { st.scope = b.dataset.scope; paint(); };
    for (const b of bar.querySelectorAll("[data-sort]")) b.onclick = () => { st.sort = b.dataset.sort; paint(); };
    for (const b of bar.querySelectorAll("[data-lsort]")) b.onclick = () => { st.lsort = b.dataset.lsort; paint(); };
  }

  // What people say about a thing is one part shared with ConSense (hub/consense/about).
  let aboutP = null; const abouts = new Map();
  const aboutPart = () => aboutP || (aboutP = kernel.db.resolveText(["hub", "consense", "about"]).then((src) => (src ? new Function("kernel", "LT", "target", src)(kernel, LT, null).make({ esc, zh }) : null)).catch(() => null));
  /** Ratings and talk beside each tile, read after the page is drawn. */
  async function fillAbout(bd) {
    const els = [...bd.querySelectorAll("[data-ab]")]; if (!els.length) return;
    const part = await aboutPart(), need = [...new Set(els.map((e) => e.dataset.ab))];
    for (let i = 0; i < need.length; i += 60) { const r = await kernel.call("about.many", { paths: need.slice(i, i + 60).map((k) => k.split("\n")) }).catch(() => null); for (const a of Array.isArray(r) ? r : (r && r.items) || []) abouts.set(key(a.path), a); }
    let hid = 0; bd = els[0].closest("#hb-bd") || bd; // the page is drawn aside and then moved in
    for (const e of els) { const a = abouts.get(e.dataset.ab), t = e.closest(".hb-tile"); if (part) e.innerHTML = part.brief(a); const h = !!(a && a.reports && a.reports.hidden); if (h) hid++; if (t) t.style.display = h && !st.hidden ? "none" : ""; }
    // What I chose not to see is counted, never silently missing.
    if (hid && !bd.querySelector("[data-hid]")) { const b = document.createElement("button"); b.type = "button"; b.className = "hb-more"; b.dataset.hid = 1; b.textContent = hid + " " + (st.hidden ? zh("hidden by me · put away", "項由我隱藏 · 收起", "项由我隐藏 · 收起") : zh("hidden by me · show", "項由我隱藏 · 顯示", "项由我隐藏 · 显示")); b.onclick = () => { st.hidden = !st.hidden; b.remove(); fillAbout(bd); }; bd.appendChild(b); }
  }
  function getBtn(it, have) {
    const got = have.has(key(it.path));
    const p = prog.get(key(it.path));
    if (p && p.active && !p.complete && p.total) {
      const pct = Math.floor(100 * p.have / p.total);
      return `<button type="button" class="hb-get" data-get><i class="fill" style="width:${pct}%"></i><span>${pct}%</span></button>`;
    }
    if (got && isNew(it)) return `<button type="button" class="hb-get pri" data-get><span>${esc(zh("Update", "更新", "更新"))}${p && p.total ? " · " + esc(bytes(p.total)) : ""}</span></button>`;
    const label = got ? zh("Open", "開啟", "打开") : zh("Get", "取得", "获取");
    const sz = !got && p && p.total ? " · " + bytes(p.total) : "";
    return `<button type="button" class="hb-get${got ? "" : " pri"}" data-get><span>${esc(label + sz)}</span></button>`;
  }
  function ringHtml(it, have) {
    const s = it.s || standing(it);
    const faces = it.signers.slice(0, 3).map((p) => face(people.get(p) || { pub: p }, 16)).join("");
    return `<span class="hb-faces">${faces}</span><span class="hb-ring">${s.circle ? `<b>${s.circle}</b> ${esc(zh("in your circle", "位在你圈子", "位在你圈子"))}` : s.n + " " + esc(zh("signed", "簽署", "签署"))}</span>
      ${it.versions.length > 1 ? `<span class="hb-warn" title="${esc(zh("Signers disagree on the version", "簽署者對版本有分歧", "签署者对版本有分歧"))}">${it.versions.length}×</span>` : ""}${have.has(key(it.path)) && isNew(it) ? `<span class="hb-upd">NEW</span>` : ""}`;
  }
  function itemHtml(it, have) {
    return `<div class="hb-item" tabindex="0" data-k="${esc(key(it.path))}">${iconHtml(it)}
      <div class="hb-nm"><b>${esc(it.name)}</b><span>${esc(it.desc)}</span><div class="row2">${ringHtml(it, have)}</div></div>
      ${getBtn(it, have)}</div>`;
  }
  function tileHtml(it, have) {
    const inside = it.kids && it.kids.length
      ? `<button type="button" class="hb-in" data-in="${esc(key(it.path))}" title="${esc(zh("Open this layer", "進入這一層", "进入这一层"))}">${it.kids.length} ${esc(zh("inside", "項內含", "项内含"))} ›</button>` : "";
    return `<div class="hb-tile" tabindex="0" data-k="${esc(key(it.path))}">
      <div class="top">${iconHtml(it)}<div class="hb-nm"><b>${esc(shown(it.name, it.path))}</b><span>${esc(it.desc || zh("No description", "沒有說明", "没有说明"))}</span></div></div>
      <div class="hb-abt" data-ab="${esc(key(it.path))}"></div><div class="bot">${ringHtml(it, have)}<span class="sp"></span>${inside}${getBtn(it, have)}</div></div>`;
  }
  function keepBtn(path) {
    const p = prog.get(key(path));
    if (p && p.active && !p.complete && p.total) {
      const pct = Math.min(100, Math.floor(100 * p.have / p.total));
      return `<button type="button" class="hb-get" data-keep><i class="fill" style="width:${pct}%"></i><span>${pct}%</span></button>`;
    }
    if (p && p.blocked === "wifi") return `<button type="button" class="hb-get" data-keep><span>${esc(zh("Wi-Fi", "Wi-Fi", "Wi-Fi"))}</span></button>`;
    if (p && p.complete && p.files) return `<button type="button" class="hb-get" data-keep><span>${esc(zh("On device", "在裝置上", "在设备上"))}</span></button>`;
    const sz = p && p.total ? " · " + bytes(p.total) : "";
    return `<button type="button" class="hb-get" data-keep><span>${esc(zh("Keep offline", "離線保存", "离线保存") + sz)}</span></button>`;
  }
  function contentHtml(e) {
    const it = e.it || e;
    const inside = e.kids && e.kids.length
      ? `<button type="button" class="hb-in" data-in="${esc(key(e.path))}">${e.kids.length} ${esc(zh("inside", "項內含", "项内含"))} ›</button>` : "";
    return `<div class="hb-tile" tabindex="0" data-k="${esc(key(e.path))}" data-content="1">
      <div class="top">${iconHtml(it)}<div class="hb-nm"><b>${esc(shown(it.name, it.path))}</b><span>${esc(it.desc || zh("No description", "沒有說明", "没有说明"))}</span></div></div>
      <div class="hb-abt" data-ab="${esc(key(e.path))}"></div><div class="bot"><span class="hb-kind">${esc(e.kind || "content")}</span><span class="sp"></span>${inside}
        <button type="button" class="hb-get pri" data-open><span>${esc(zh("Open", "開啟", "打开"))}</span></button>${keepBtn(e.path)}</div></div>`;
  }
  function setHtml(e) {
    const mos = e.kids.slice(0, 4).map((n) => {
      const src = icons.get(key([...e.path, n]));
      return `<span data-mos="${esc(key([...e.path, n]))}" style="${tint(n)}">${src ? `<img alt="" src="${esc(src)}">` : esc(n.slice(0, 1).toUpperCase())}</span>`;
    }).join("");
    const acts = e.content ? `<span class="hb-kind">${esc(e.kind || "shelf")}</span><button type="button" class="hb-get pri" data-open><span>${esc(zh("Open", "開啟", "打开"))}</span></button>${keepBtn(e.path)}` : `<span class="hb-ring">›</span>`;
    return `<div class="hb-set" data-set="${esc(key(e.path))}"><span class="hb-mos">${mos}</span>
      <span class="hb-nm"><b>${esc(shown(e.name, e.path))}</b><span>${esc(e.desc || (e.kids.length + " " + zh("inside", "項內含", "项内含")))}</span></span>${acts}</div>`;
  }
  async function fillMosaics() {
    for (const el of $("#hb-bd").querySelectorAll("[data-mos]")) {
      const k = el.dataset.mos;
      if (icons.has(k)) continue;
      icons.set(k, "");
      const src = await kernel.call("pkg.icon", { path: k.split("\n") }).catch(() => null);
      if (!src) continue;
      icons.set(k, src);
      for (const x of $("#hb-bd").querySelectorAll(`[data-mos="${CSS.escape(k)}"]`)) x.innerHTML = `<img alt="" src="${esc(src)}">`;
    }
  }

  // ---- browse: one /hub layer as a collection page ------------------------------------------
  function go(path) {
    st.layer = path.slice();
    st.shown = PAGE;
    st.q = "";
    $("#hb-q").value = "";
    st.top = true;
    if (st.tab !== "browse") setTab("browse");
    else paint();
  }
  function crumbHtml() {
    const out = [];
    for (let i = HUB.length; i <= st.layer.length; i++) {
      const p = st.layer.slice(0, i);
      out.push(`<button type="button" data-go="${i}">${esc(i === HUB.length ? "Hub" : (titles.get(key(p)) || p[p.length - 1]))}</button>`);
    }
    return `<nav class="hb-crumb">${out.join("<i>›</i>")}</nav>`;
  }
  function heroHtml(L, apps, sets, contents, more, have) {
    const top = L.path.length === HUB.length;
    const selfApp = L.self && L.self.app && L.self.it ? L.self.it : null;
    const selfContent = L.self && L.self.content ? L.self : null;
    const name = top ? "Hub" : (titles.get(key(L.path)) || L.path[L.path.length - 1]);
    const desc = top ? "" : ((selfApp && selfApp.desc) || (selfContent && selfContent.desc) || "");
    const missing = apps.filter((it) => !have.has(key(it.path)));
    const n = (c, word) => `${c}${more ? "+" : ""} ${word}`, one = (c) => c === 1 && !more;
    const count = `${n(apps.length, one(apps.length) ? zh("app", "個程式", "个程序") : zh("apps", "個程式", "个程序"))} · ${n(sets.length, one(sets.length) ? zh("set", "個集合", "个集合") : zh("sets", "個集合", "个集合"))}${contents.length ? " · " + n(contents.length, one(contents.length) ? zh("text", "項內容", "项内容") : zh("texts", "項內容", "项内容")) : ""}`;
    const art = selfApp ? iconHtml(selfApp) : `<span class="hb-art">${apps.slice(0, 4).map((it) => iconHtml(it)).join("")}</span>`;
    const acts = [
      selfApp ? getBtn(selfApp, have).replace('class="hb-get', 'data-self class="hb-get') : "",
      selfContent ? `<button type="button" class="hb-btn" data-self-open>${esc(zh("Open", "開啟", "打开"))}</button>` : "",
      selfContent ? keepBtn(L.path).replace("data-keep", "data-self-keep") : "",
      selfApp ? `<button type="button" class="hb-btn" data-self-info>${esc(zh("Details", "詳情", "详情"))}</button>` : "",
      missing.length > 1 ? `<button type="button" class="hb-btn" data-getall>${esc(zh("Get all", "全部取得", "全部获取"))} (${missing.length})</button>` : "",
    ].join("");
    return `<div class="hb-hero2" style="${tint(top ? "hub" : key(L.path))}"><div class="t"><b>${esc(name)}</b>${desc ? `<p>${esc(desc)}</p>` : ""}<small>${esc(count)}</small>${acts ? `<div class="acts">${acts}</div>` : ""}</div>${art}</div>`;
  }
  let moreIO = null;
  async function paintBrowse(bd) {
    paintBar();
    const L = await layer(st.layer);
    const have = await installedMap();
    const q = st.q.trim().toLowerCase();
    const text = (n) => {
      const e = L.entries.get(n);
      return (n + " " + (e ? e.name + " " + e.desc + (e.it ? " " + signerText(e.it) : "") : "")).toLowerCase();
    };
    const want = q ? L.names.filter((n) => text(n).includes(q)) : L.names;
    const page = want.slice(0, st.shown);
    await classify(L, page);
    const list = page.map((n) => L.entries.get(n)).filter(Boolean);
    const shelfSet = (e) => !e.app && e.kids.length && (!e.content || e.kind === "shelf");
    let sets = list.filter(shelfSet);
    // The first page opens its plain folders: a program is never hidden one press behind a folder.
    const folders = [];
    if (L.path.length === HUB.length) {
      for (const e of L.names.map((n) => L.entries.get(n)).filter((x) => x && shelfSet(x) && !x.content)) {
        const sub = await layer(e.path);
        await classify(sub, sub.names.slice(0, PAGE));
        const inn = sub.names.map((n) => sub.entries.get(n)).filter((x) => x && x.app).map((x) => Object.assign(x.it, { s: standing(x.it) }))
          .filter((it) => !q || (it.name + " " + it.desc + " " + signerText(it)).toLowerCase().includes(q)).filter((i) => st.scope === "circle" ? i.s.circle || i.s.mine : st.scope === "world" ? !i.s.circle && !i.s.mine : st.scope === "mine" ? i.s.mine : true);
        // Grouped the way Start groups them, so both show one picture.
        for (const it of inn) { const label = (it.shelf && it.shelf[0]) || e.name; let g = folders.find((x) => x.label === label); if (!g) folders.push(g = { label, e, apps: [], more: false }); if (label === e.name) g.e = e; g.apps.push(it); }
        const own = folders.find((x) => x.e === e); if (own && sub.names.length > PAGE) own.more = true;
      }
      for (const g of folders) g.apps.sort((a, b) => a.name.localeCompare(b.name));
      const open = new Set(folders.map((x) => x.e));
      sets = sets.filter((e) => !open.has(e));
    }
    const contents = list.filter((e) => e.content && !shelfSet(e));
    let apps = list.filter((e) => e.app).map((e) => Object.assign(e.it, { s: standing(e.it) }));
    if (st.scope === "circle") apps = apps.filter((i) => i.s.circle || i.s.mine);
    else if (st.scope === "world") apps = apps.filter((i) => !i.s.circle && !i.s.mine);
    else if (st.scope === "mine") apps = apps.filter((i) => i.s.mine);
    apps.sort({
      trust: (a, b) => b.s.level - a.s.level || b.s.n - a.s.n || a.name.localeCompare(b.name),
      popular: (a, b) => b.s.n - a.s.n || b.s.level - a.s.level,
      new: (a, b) => b.ts - a.ts,
      name: (a, b) => a.name.localeCompare(b.name),
    }[st.sort]);
    const more = want.length > st.shown;
    await Promise.all([...contents, ...sets.filter((e) => e.content), ...apps].map((e) => progress(e.path || (e.it && e.it.path))));
    const inFolders = folders.flatMap((x) => x.apps);
    await Promise.all(inFolders.map((it) => progress(it.path)));
    const empty = !apps.length && !folders.length && !sets.length && !contents.length
      ? `<div class="hb-empty">${esc(q ? zh("No match in this layer.", "這一層沒有符合的項目。", "这一层没有匹配的项目。")
        : st.scope === "circle" ? zh("Nothing your circle signed here yet. Try World — or trust a friend as a Hub provider.", "你的圈子還沒簽署這裡的程式。試試「世界」，或把朋友設為 Hub 提供者。", "你的圈子还没签署这里的程序。试试「世界」，或把朋友设为 Hub 提供者。")
        : zh("Nothing here.", "這裡沒有東西。", "这里没有东西。"))}</div>` : "";
    bd.innerHTML = crumbHtml() + heroHtml(L, [...apps, ...inFolders], sets, contents, more, have)
      + (sets.length ? `<div class="hb-sec"><b>${esc(zh("Sets", "集合", "集合"))}</b><span>${sets.length}${more ? "+" : ""}</span></div><div class="hb-sets">${sets.map(setHtml).join("")}</div>` : "")
      + (contents.length ? `<div class="hb-sec"><b>${esc(zh("Content", "內容", "内容"))}</b><span>${contents.length}${more ? "+" : ""}</span></div><div class="hb-grid">${contents.map(contentHtml).join("")}</div>` : "")
      + (apps.length ? `<div class="hb-sec"><b>${esc(zh("Apps", "程式", "程序"))}</b><span>${apps.length}${more ? "+" : ""}</span></div><div class="hb-grid">${apps.map((it) => tileHtml(it, have)).join("")}</div>` : "")
      + folders.map((x) => `<div class="hb-sec"><button type="button" data-set="${esc(key(x.e.path))}" style="background:none;color:inherit;padding:0;font:inherit;border:0"><b>${esc(about(x.label))} ›</b></button><span>${x.apps.length}${x.more ? "+" : ""}</span></div><div class="hb-grid">${x.apps.map((it) => tileHtml(it, have)).join("")}</div>`).join("")
      + empty
      + (more ? `<button type="button" class="hb-more" data-more>${esc(zh("More", "更多", "更多"))} (${want.length - st.shown})</button>` : "");
    for (const b of bd.querySelectorAll("[data-go]")) b.onclick = () => { if (+b.dataset.go !== st.layer.length) go(st.layer.slice(0, +b.dataset.go)); };
    for (const b of bd.querySelectorAll("[data-set]")) b.onclick = (ev) => {
      if (ev.target.closest("[data-open],[data-keep]")) return;
      go(b.dataset.set.split("\n"));
    };
    bindContent(bd, [...sets.filter((e) => e.content), ...contents]);
    if (L.self && L.self.content) {
      const open = bd.querySelector("[data-self-open]");
      const keep = bd.querySelector("[data-self-keep]");
      if (open) open.onclick = () => openContent(L.self);
      if (keep) keep.onclick = () => keepOffline(L.self);
    }
    const self = L.self && L.self.app && L.self.it;
    if (self) {
      bd.querySelector("[data-self]").onclick = () => primary(self, have);
      bd.querySelector("[data-self-info]").onclick = () => openDetail(self);
    }
    const ga = bd.querySelector("[data-getall]");
    if (ga) ga.onclick = () => getAll([...apps, ...inFolders].filter((it) => !have.has(key(it.path))));
    bindItems(bd, [...apps, ...inFolders], have);
    fillAbout(bd).catch(() => {});
    const mb = bd.querySelector("[data-more]");
    if (mb) mb.onclick = () => { st.shown += PAGE; paint(); };
  }
  function openContent(e) {
    const name = (e.it && e.it.name) || e.name;
    kernel.openTab(e.path, { title: name }).catch((err) => LT.ui.alert(String(err.message || err)));
  }
  async function keepOffline(e) {
    const p = prog.get(key(e.path));
    try {
      if (p && p.active && !p.complete) await kernel.call("pkg.pause", { path: e.path });
      else {
        const r = await kernel.call("pkg.keep", { path: e.path });
        if (r && r.blocked === "wifi") await LT.ui.alert(zh("Waiting for Wi-Fi. This item is over the Wi-Fi-only size.", "等候 Wi-Fi。此項目超過僅限 Wi-Fi 的大小。", "等候 Wi-Fi。此项目超过仅限 Wi-Fi 的大小。"));
      }
    } catch (err) { LT.ui.alert(String(err.message || err)); }
    await progress(e.path, true);
    paint();
  }
  function bindContent(bd, list) {
    const by = new Map(list.map((e) => [key(e.path), e]));
    for (const el of bd.querySelectorAll("[data-content],[data-set]")) {
      const id = el.dataset.k || el.dataset.set;
      const e = by.get(id);
      if (!e || !e.content) continue;
      const open = el.querySelector("[data-open]");
      const keep = el.querySelector("[data-keep]");
      if (open) open.onclick = (ev) => { ev.stopPropagation(); openContent(e); };
      if (keep) keep.onclick = (ev) => { ev.stopPropagation(); keepOffline(e); };
      if (el.dataset.content) {
        el.onclick = (ev) => { if (ev.target.closest("[data-open],[data-keep],[data-in]")) return; openContent(e); };
        const inside = el.querySelector("[data-in]");
        if (inside) inside.onclick = (ev) => { ev.stopPropagation(); go(e.path); };
      }
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        contentMenu(e, ev.clientX, ev.clientY);
      });
    }
  }
  function bindItems(bd, list, have) {
    for (const el of bd.querySelectorAll("[data-k]")) {
      const it = list.find((x) => key(x.path) === el.dataset.k);
      if (!it) continue;
      el.onclick = (e) => { if (e.target.closest("[data-get],[data-in]")) return; openDetail(it); };
      el.onkeydown = (e) => { if (e.key === "Enter" && e.target === el) openDetail(it); };
      el.querySelector("[data-get]").onclick = (e) => { e.stopPropagation(); primary(it, have); };
      const inside = el.querySelector("[data-in]");
      if (inside) inside.onclick = (e) => { e.stopPropagation(); go(it.path); };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        const got = have.has(key(it.path));
        placeCtx(programItems(it, got ? have.get(key(it.path)) : null, { got, after: () => paint() }), e.clientX, e.clientY);
      };
    }
  }

  // ---- actions -----------------------------------------------------------------------------
  function openApp(it) {
    markSeen(it.path, it.win);
    kernel.call("shell.open", [it.path, { title: it.name }]).catch((e) => LT.ui.alert(String(e.message || e)));
  }
  async function primary(it, have) {
    const got = have.has(key(it.path));
    const p = prog.get(key(it.path));
    if (p && p.active && !p.complete && p.total) { await kernel.call("pkg.pause", { path: it.path }).catch(() => {}); await progress(it.path, true); return paint(); }
    if (got && isNew(it)) { await act(it.path, "get-now").catch(tell); markSeen(it.path, it.win); return paint(); }
    if (got) return openApp(it);
    return getApp(it);
  }
  /** Everything done to a program goes through one door, and says what it will do before it does it. */
  async function act(path, action, extra) {
    const r = await kernel.call("pkg.act", Object.assign({ path, action }, extra || {}));
    if (r && r.ok === false) throw new Error(r.error || r.reason || action);
    return r;
  }
  const tell = (e) => { const m = String((e && e.message) || e); if (m !== "cancelled") LT.ui.alert(m); };
  async function getAll(list) {
    for (const it of list) { try { await act(it.path, "install"); markSeen(it.path, it.win); } catch (e) { tell(e); break; } }
    paint();
  }
  const getApp = (it) => getAll([it]);
  async function removeApp(it, row) {
    const p = await kernel.call("pkg.plan", { path: it.path, action: "remove" }).catch(() => null) || {}, saved = p.savedDataBytes || 0;
    const say = [zh("Remove", "移除", "移除") + " " + it.name, p.bytesFreed ? zh("Frees", "釋放", "释放") + " " + bytes(p.bytesFreed) : "", zh("What you saved in it stays.", "你在裡面的存檔會保留。", "你在里面的存档会保留。"), row && row.backed && row.backed.mine ? zh("Your public support stays.", "你的公開支持不變。", "你的公开支持不变。") : ""].filter(Boolean).join("\n");
    const pick = saved ? await LT.ui.choice(say, [{ id: "go", label: zh("Remove", "移除", "移除") }, { id: "all", label: zh("Remove, and delete what I saved", "移除，存檔也刪除", "移除，存档也删除") + " · " + bytes(saved) }]) : (await LT.ui.confirm(say)) ? "go" : null;
    if (pick == null) return false;
    await act(it.path, "remove"); if (pick === "all" || pick === 1) await act(it.path, "remove-data");
    invalidate();
    return true;
  }
  async function move(it, row) {
    const shelf = await Sign.pickShelf(kernel, { start: (row && row.shelf) || it.shelf || [] });
    if (shelf === null) return;
    await kernel.install({ name: (row && row.name) || it.name, path: it.path, shelf: Array.isArray(shelf) ? shelf : null });
  }
  function placeCtx(rows, x, y) {
    for (const m of container.querySelectorAll(".hb-ctx")) m.remove();
    const m = document.createElement("div");
    m.className = "hb-ctx";
    m.innerHTML = rows.map(([l], i) => `<button type="button" data-i="${i}">${esc(l)}</button>`).join("");
    root.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x)) + "px";
    m.style.top = Math.max(8, Math.min(window.innerHeight - r.height - 8, y)) + "px";
    const close = () => { m.remove(); document.removeEventListener("pointerdown", away, true); };
    const away = (e) => { if (!m.contains(e.target)) close(); };
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
    for (const b of m.querySelectorAll("[data-i]")) b.onclick = () => { close(); rows[+b.dataset.i][1](); };
  }
  /** One menu for an installed program: tile, detail ⋯, and Installed row. */
  function programItems(it, row, opt) {
    opt = opt || {};
    const got = opt.got != null ? opt.got : true;
    const p = prog.get(key(it.path)) || {};
    const after = async () => { if (opt.after) await opt.after(); };
    const items = [];
    if (!got) {
      items.push([zh("Get", "取得", "获取"), () => getApp(it)]);
      items.push([zh("Details", "詳情", "详情"), () => openDetail(it)]);
      if (it.kids && it.kids.length) items.push([zh("Open this layer", "進入這一層", "进入这一层"), () => go(it.path)]);
      return items;
    }
    items.push([zh("Open", "開啟", "打开"), () => openApp(it)]);
    items.push([zh("Details", "詳情", "详情"), () => { if (opt.skipDetails) return; openDetail(it); }]);
    items.push([zh("Move on Start", "在 Start 上移動", "在 Start 上移动"), async () => { await move(it, row); await after(); }]);
    items.push([zh("Access", "權限", "权限"), () => kernel.call("perm.panel", [it.path, { focus: "access" }]).catch(() => {})]);
    items.push([zh("Records", "記錄", "记录"), () => kernel.call("perm.panel", [it.path, { focus: "records" }]).catch(() => {})]);
    if (p.files && !p.complete) items.push([p.active ? zh("Pause", "暫停", "暂停") : zh("Resume", "續傳", "续传"), async () => {
      await kernel.call(p.active ? "pkg.pause" : "pkg.get", { path: it.path }).catch((e) => LT.ui.alert(String(e.message || e)));
      await progress(it.path, true);
      await after();
    }]);
    if (isNew(it)) items.push([zh("Update", "更新", "更新"), async () => {
      await act(it.path, "get-now").catch(tell);
      markSeen(it.path, it.win);
      await after();
    }]);
    items.push([zh("Remove", "移除", "移除"), async () => {
      if (!(await removeApp(it))) return;
      if (opt.onRemove) await opt.onRemove();
      else await after();
    }]);
    return items;
  }
  function shareLink(path) {
    const link = "eus:/" + (path || []).join("/");
    const via = kernel.call("device.copy", link).catch(() => {});
    const clip = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(link).catch(() => {}) : Promise.resolve();
    return Promise.all([via, clip]);
  }
  function contentProps(e) {
    for (const s of container.querySelectorAll(".hb-sheet")) s.remove();
    const it = e.it || e;
    const sheet = document.createElement("div");
    sheet.className = "hb-sheet";
    sheet.innerHTML = `<div class="hb-sheet-in"><div class="hb-sheet-hd"><button type="button" class="hb-btn" data-x>✕</button><span class="sp"></span></div>
      <div class="hb-hero"><div style="min-width:0"><b>${esc(it.name || e.name || "")}</b><span>${esc(e.kind || "content")}</span></div></div>
      <div class="hb-card"><p style="margin:0 0 8px"><b>${esc(zh("Path", "路徑", "路径"))}</b><br><code>/${esc((e.path || []).join("/"))}</code></p>
        <p style="margin:0 0 8px"><b>${esc(zh("Kind", "類型", "类型"))}</b><br>${esc(e.kind || "content")}</p>
        <p style="margin:0"><b>${esc(zh("Description", "說明", "说明"))}</b><br>${esc(it.desc || e.desc || zh("No description", "沒有說明", "没有说明"))}</p></div></div>`;
    root.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelector("[data-x]").onclick = close;
    sheet.onclick = (ev) => { if (ev.target === sheet) close(); };
  }
  async function backContent(e) {
    const hash = e.hash || (e.it && e.it.win) || "";
    if (!hash) return LT.ui.alert(zh("Nothing to back yet", "還沒有可背書的版本", "还没有可背书的版本"));
    try {
      await kernel.db.endorse(e.path, hash, "");
      LT.ui.alert(zh("Backed", "已背書", "已背书"));
    } catch (err) { LT.ui.alert(String(err.message || err)); }
  }
  function contentMenu(e, x, y, host) {
    const p = prog.get(key(e.path));
    const offline = p && (p.complete || p.have) ? zh("Keep offline", "離線保存", "离线保存") : zh("Get", "取得", "获取");
    placeCtx([
      [zh("Open", "開啟", "打开"), () => openContent(e)],
      [offline, () => keepOffline(e)],
      [zh("Back this", "背書此版", "背书此版"), () => backContent(e)],
      [zh("Share link", "分享連結", "分享链接"), () => shareLink(e.path)],
      [zh("Properties", "內容", "属性"), () => contentProps(e)],
    ], x, y);
  }

  // ---- detail ------------------------------------------------------------------------------
  async function openDetail(it) {
    for (const s of container.querySelectorAll(".hb-sheet")) s.remove();
    const sheet = document.createElement("div");
    sheet.className = "hb-sheet";
    root.appendChild(sheet);
    let timer = 0, said = null;
    const close = () => { clearInterval(timer); if (said) said.live.close(); sheet.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    sheet.onclick = (e) => { if (e.target === sheet) close(); };
    const draw = async () => {
      const fresh = (await readItem(it.path, it.parent)) || it;
      Object.assign(it, fresh, { kids: it.kids });
      pkgs.delete(key(it.path));
      const info = await pkg(it.path) || {};
      const p = await progress(it.path, true) || {};
      const imps = it.signers.length ? await kernel.trust.impressions(it.signers).catch(() => ({})) : {};
      for (const pub of it.signers) { const x = await person(pub); x.imp = imps[pub] || null; }
      const have = await installedMap();
      const row = have.get(key(it.path));
      const s = standing(it);
      const tr = await kernel.call("pkg.track", { path: it.path }).catch(() => null);
      const here = tr ? await kernel.db.verdict(it.path).catch(() => null) : null;
      // Single source of truth for version popularity: pkg.versions() excludes ABI builtin copies
      // from mainstream/rising and separates independent signatures of the exact same hash.
      const vs = await kernel.call("pkg.versions", { path: it.path }).catch(() => null);
      const runsHere = (vs && vs.runsHere) || (here && here.hash) || it.win;
      const mainHash = (vs && vs.main && vs.main.hash) || "";
      const vrows = (vs && Array.isArray(vs.versions) && vs.versions.length)
        ? vs.versions
        : it.versions.map((v) => ({
            hash: v.hash, version: "", votes: v.pubs.length, recent: 0, ts: v.ts,
            builtin: 0, builtinCount: 0, pubs: v.pubs, mine: v.pubs.includes(me),
            main: v.hash === it.win, isRising: false, ran: null, runsHere: v.hash === runsHere, meta: v.meta || "",
          }));
      const localOnly = (vs && Array.isArray(vs.localOnly)) ? vs.localOnly : [];
      // Where the thing itself says how a version settles, show how far each one is.
      const sd = await kernel.call("about.standing", { path: it.path }).catch(() => null), stand = new Map();
      if (sd && sd.settle) for (const v of sd.versions || []) stand.set(v.hash, `<div class="hb-note" style="margin:6px 0 0">${esc(v.settled ? zh("Settled", "已定", "已定") : zh("Not settled", "未定", "未定"))} · ${v.trustHeads}/${Math.max(2, sd.settle.min || 0)} ${esc(zh("people I reach", "位我連繫到的人", "位我联系到的人"))} · ${Math.round((v.share || 0) * 100)}% · ${v.days || 0}/${sd.settle.days || 0} ${esc(zh("days", "天", "天"))}</div>`);
      const L = await layer(it.path);
      const peek = L.names.slice(0, 12);
      await classify(L, peek);
      const kids = peek.map((n) => L.entries.get(n)).filter((e) => e && e.app).map((e) => e.it);
      const deeper = L.names.length > kids.length;
      const pct = p.total ? Math.floor(100 * p.have / p.total) : (p.complete ? 100 : 0);
      const relOf = (segs) => {
        const at = it.path.length;
        const same = segs.slice(0, at).join("\n") === it.path.join("\n");
        return same ? segs.slice(at).join("/") : "/" + segs.join("/");
      };
      const brings = (p.entries || []).map((e) => {
        const r = relOf(e.path);
        return `<span class="hb-tag">${esc(r ? r + (e.tree ? "/**" : "") : zh("this", "本體", "本体"))}</span>`;
      }).join(" ");
      const inClosure = (segs) => (p.entries || []).some((e) => key(e.path) === key(segs) || (e.tree && key(segs).startsWith(key(e.path) + "\n")));
      const closureNote = `<div class="hb-note" style="margin:8px 0 0">${esc(p.tree ? zh("Keeping everything inside:", "保存其內全部：", "保存其内全部：") : zh("Getting this brings only:", "取得時只下載：", "获取时只下载："))} ${brings}</div>`;
      const dl = p.files ? `<div class="hb-card"><div style="display:flex;align-items:center;gap:8px"><b style="flex:1">${p.complete ? esc(zh("Downloaded", "已下載", "已下载")) : p.active ? esc(zh("Downloading", "下載中", "下载中")) : esc(zh("Not downloaded", "尚未下載", "尚未下载"))}</b>
          <span class="hb-ring">${bytes(p.have)} / ${bytes(p.total)} · ${p.done}/${p.files} ${esc(zh("files", "個檔案", "个文件"))}</span></div>
          <div class="hb-bar2"><i style="width:${pct}%"></i></div>
          <div style="margin-top:8px"><button type="button" class="hb-btn" data-dl>${p.blocked === "wifi" ? esc(zh("Waiting for Wi-Fi", "等候 Wi-Fi", "等候 Wi-Fi")) : p.active ? esc(zh("Pause", "暫停", "暂停")) : p.complete ? esc(zh("Downloaded", "已下載", "已下载")) : esc(zh("Download", "下載", "下载"))}</button>
          ${p.complete ? "" : `<button type="button" class="hb-btn" data-cancel>${esc(zh("Cancel", "取消", "取消"))}</button>`}
          <button type="button" class="hb-btn" data-rm>${esc(zh("Remove data", "移除資料", "移除数据"))}</button>
          ${s.mine ? `<button type="button" class="hb-btn" data-dist>${esc(zh("Distribute via", "發佈途徑", "发布途径"))}</button>` : ""}
          <span class="hb-ring" style="margin-left:8px">${esc((Array.isArray(p.from) ? p.from.join(", ") : (p.from || "")) || zh("Resumes on its own after a restart.", "重開後會自動續傳。", "重启后会自动续传。"))}</span></div>${closureNote}</div>` : "";
      const signerRow = (pub) => {
        const x = people.get(pub) || { pub };
        const imp = x.imp || {};
        const isProvider = (imp.mine || []).includes("hub");
        return `<div class="hb-signer">${face(x, 34)}<div class="hb-nm"><b>${esc(label(x))}</b><span>${esc(x.tid ? "TraceID " + x.tid : x.pub.slice(0, 16) + "…")}${imp.vouch ? " · " + imp.vouch + " " + esc(zh("in your circle vouch", "位圈子背書", "位圈子背书")) : ""}</span></div>
          ${pub !== me && x.tid && !isProvider ? `<button type="button" class="hb-btn" data-provider="${esc(pub)}">${esc(zh("Trust as provider", "設為提供者", "设为提供者"))}</button>` : ""}</div>`;
      };
      sheet.innerHTML = `<div class="hb-sheet-in">
        <div class="hb-sheet-hd"><button type="button" class="hb-btn" data-x>✕</button><span class="sp"></span>${row ? `<button type="button" class="hb-btn" data-more>⋯</button>` : ""}</div>
        <div class="hb-hero">${iconHtml(it)}<div style="min-width:0"><b>${esc(it.name)}</b><span>${esc(catOf(it, have))}${it.parent ? " · ↳ " + esc(it.parent.name) : ""}</span>
          ${getBtn(it, have).replace('class="hb-get', 'data-main class="hb-get')}</div></div>
        <div class="hb-facts">
          <div><small>${esc(zh("Signed", "簽署", "签署"))}</small><b>${s.n}</b></div>
          <div><small>${esc(zh("Circle", "圈子", "圈子"))}</small><b>${s.circle}</b></div>
          <div><small>${esc(zh("Size", "大小", "大小"))}</small><b>${bytes(p.total || 0)}</b></div>
          <div><small>${esc(zh("Opened", "開啟", "打开"))}</small><b>${(info.usage && info.usage.n) || 0}</b></div>
        </div>
        ${it.desc ? `<p style="margin:0 0 12px;line-height:1.55">${esc(it.desc)}</p>` : ""}
        ${dl}
        <div class="hb-h">${esc(zh("What people say", "大家怎麼說", "大家怎么说"))}</div><div data-about></div>
        ${kids.length || deeper ? `<div class="hb-h">${esc(zh("Inside", "內含", "内含"))}</div>${kids.length ? `<div class="hb-list" style="margin:0">${kids.map((k) => {
          const html = itemHtml(Object.assign(k, { s: standing(k) }), have);
          return inClosure(k.path) && !have.has(key(k.path))
            ? html.replace(/<button type="button" class="hb-get[^"]*" data-get>[\s\S]*?<\/button>/, `<span class="hb-tag">${esc(zh("Included", "已包含", "已包含"))}</span>`)
            : html;
        }).join("")}</div>` : ""}
          <div class="hb-note" style="margin:8px 0 0">${esc(zh("Each item inside is its own unit: it installs on its own, and arrives when opened.", "內含的每一項都是獨立單位：可各自安裝，打開時才下載。", "内含的每一项都是独立单位：可各自安装，打开时才下载。"))}</div>
          <div style="margin-top:8px">${deeper ? `<button type="button" class="hb-btn" data-layer>${esc(zh("Browse inside", "瀏覽內含", "浏览内含"))} ›</button>` : ""}
          <button type="button" class="hb-btn" data-keeptree>${esc(p.tree ? zh("Keep only what it needs", "只保存所需", "只保存所需") : zh("Keep everything inside…", "保存其內全部…", "保存其内全部…"))}</button></div>` : ""}
        <div class="hb-h">${esc(zh("Versions", "版本", "版本"))}</div>
        ${!mainHash ? `<div class="hb-note" style="margin:0 0 8px">${esc(zh("No mainstream version yet — built-in copies are excluded from popularity.", "還沒有主流版本 — 內建版本不計入流行度。", "还没有主流版本 — 内建版本不计入流行度。"))}</div>` : ""}
        ${vrows.map((v) => {
          const faces = (v.pubs || []).slice(0, 6).map((x) => face(people.get(x) || { pub: x }, 20)).join("");
          const isMain = !!(mainHash && v.hash === mainHash);
          const tags = [
            isMain ? `<span class="hb-ring"><b>${esc(zh("mainstream", "主流", "主流"))}</b></span>` : "",
            v.isRising ? `<span class="hb-tag">${esc(zh("rising", "上升", "上升"))}${v.recent ? " +" + v.recent : ""}</span>` : "",
            v.builtin ? `<span class="hb-tag">${esc(zh("built-in", "內建", "内建"))} ABI ${esc(String(v.builtin))}</span>` : "",
            v.mine ? `<span class="hb-tag">${esc(zh("I back", "我支持", "我支持"))}</span>` : "",
            v.hash === runsHere ? `<span class="hb-tag">${esc(zh("runs here", "本機使用", "本机使用"))}</span>` : "",
            v.ran ? `<span class="hb-ring">${esc(zh("ran", "跑過", "跑过"))} ×${v.ran.n}</span>` : "",
          ].join("");
          const label = v.version ? "v" + v.version : v.hash.slice(0, 12);
          return `<div class="hb-card"><div class="hb-ver${isMain ? " win" : ""}" style="flex-wrap:wrap"><span class="hb-faces">${faces}</span>
            <b>${v.votes}</b>${tags}<span class="sp"></span>
            ${tr && v.hash === runsHere ? `<button type="button" class="hb-btn" data-untrack>${esc(zh("Back to main", "回到主版本", "回到主版本"))}</button>` : v.hash !== runsHere ? `<button type="button" class="hb-btn" data-tryv="${esc(v.hash)}">${esc(zh("Try", "試用", "试用"))}</button>` : ""}
            ${v.mine ? `<button type="button" class="hb-btn" data-withdraw>${esc(zh("Withdraw", "撤回", "撤回"))}</button>` : `<button type="button" class="hb-btn" data-back="${esc(v.hash)}">${esc(zh("Back this", "背書此版", "背书此版"))}</button>`}${isMain ? "" : `<button type="button" class="hb-btn" data-put="${esc(v.hash)}">${esc(zh("Put it to discussion", "提出討論", "提出讨论"))}</button>`}</div>${stand.get(v.hash) || ""}
          <code>${esc(label)} · ${esc(v.hash.slice(0, 16))}… · ${ago(v.ts)}</code></div>`;
        }).join("")}
        ${localOnly.length ? `<div class="hb-h">${esc(zh("Previously run here", "本機曾執行版本", "本机曾执行版本"))}</div>
          <div class="hb-card">${localOnly.map((h) => `<div class="hb-ver"><code>${esc(h.version ? "v" + h.version : String(h.hash || "").slice(0, 12))} · ${esc(String(h.hash || "").slice(0, 16))}… · ×${Number(h.n) || 0} · ${ago(h.last)}</code>${h.builtin ? `<span class="hb-tag">${esc(zh("built-in", "內建", "内建"))}</span>` : ""}</div>`).join("")}</div>` : ""}
        <div class="hb-h">${esc(zh("Signed by", "簽署者", "签署者"))}</div>
        <div class="hb-card">${it.signers.map(signerRow).join("")}</div>
      </div>`;
      const q = (sel) => sheet.querySelector(sel);
      // Kept alive while the rest of the page is drawn again: a half-written word is never lost.
      if (said) q("[data-about]").replaceWith(said.el); else { const el = q("[data-about]"); aboutPart().then((part) => { if (part && el.isConnected) { said = { el, live: part.mount(el, { path: it.path, onAbout: (a) => abouts.set(key(it.path), a) }) }; } }); }
      for (const b of sheet.querySelectorAll("[data-put]")) b.onclick = async () => { const text = await LT.ui.prompt(zh("What does this version change?", "這個版本改了什麼？", "这个版本改了什么？")); if (text == null) return; try { await kernel.call("about.propose", { path: it.path, hash: b.dataset.put, text: String(text) }); if (said) said.live.refresh(); draw(); } catch (e) { LT.ui.alert(String(e.message || e)); } };
      q("[data-x]").onclick = close;
      const mainBtn = q("[data-main]");
      if (mainBtn) mainBtn.onclick = async () => { await primary(it, have); draw(); };
      const dlb = q("[data-dl]");
      if (dlb) dlb.onclick = async () => {
        const r = await kernel.call(p.active ? "pkg.pause" : "pkg.keep", { path: it.path }).catch((e) => { LT.ui.alert(String(e.message || e)); return null; });
        if (r && r.blocked === "wifi") await LT.ui.alert(zh("Waiting for Wi-Fi. This item is over the Wi-Fi-only size.", "等候 Wi-Fi。此項目超過僅限 Wi-Fi 的大小。", "等候 Wi-Fi。此项目超过仅限 Wi-Fi 的大小。"));
        draw();
      };
      const cancelb = q("[data-cancel]");
      if (cancelb) cancelb.onclick = async () => { await kernel.call("pkg.cancel", { path: it.path }).catch((e) => LT.ui.alert(String(e.message || e))); draw(); };
      const rmb = q("[data-rm]");
      if (rmb) rmb.onclick = async () => { await kernel.call("pkg.remove", { path: it.path }).catch((e) => LT.ui.alert(String(e.message || e))); draw(); };
      const dist = q("[data-dist]");
      if (dist) dist.onclick = async () => {
        const pub = !!(it.path && (it.path[0] === "hub" || it.path[0] === "topic"));
        const sources = LT.Carry && LT.Carry.listSources ? LT.Carry.listSources(kernel.config.carry) : [{ id: "peers", label: "Peers" }, { id: "ipfs", label: "IPFS" }];
        const defList = LT.Carry && LT.Carry.sourcesForPath ? LT.Carry.sourcesForPath(it.path, {
          size: p.total || 0, public: pub,
          route: kernel.config.carry && kernel.config.carry.route, cfg: kernel.config.carry,
          cellular: !!(navigator.connection && /cellular|none/i.test(String(navigator.connection.type || ""))) || !!(navigator.connection && navigator.connection.saveData),
          lowBattery: !!LT._lowBattery,
        }) : ["peers"];
        const opts = sources.map((s) => ({ id: s.id, label: s.id === "peers" ? zh("Peers", "同伴", "同伴") : s.label }));
        if (sources.length > 1) opts.push({ id: sources.map((s) => s.id).join(","), label: zh("All sources", "全部來源", "全部来源") });
        const idx = opts.findIndex((o) => o.id === defList[0]);
        if (idx > 0) opts.unshift(opts.splice(idx, 1)[0]);
        const pick = await LT.ui.choice(zh("Distribute via", "發佈途徑", "发布途径"), opts);
        const raw = typeof pick === "number" ? (opts[pick] && opts[pick].id) : (typeof pick === "string" ? pick : "");
        if (!raw) return;
        const chosen = LT.Carry && LT.Carry.normalizeVia ? LT.Carry.normalizeVia(raw, kernel.config.carry) : raw;
        try {
          const out = await kernel.call("carry.publish", { path: it.path, via: chosen });
          const links = (out && out.links) || [];
          await LT.ui.alert(links.length ? links.join("\n") : zh("Shared with peers.", "已與同伴分享。", "已与同伴分享。"));
        } catch (e) { LT.ui.alert(String(e.message || e)); }
      };
      const lb = q("[data-layer]");
      if (lb) lb.onclick = () => { close(); go(it.path); };
      const kt = q("[data-keeptree]");
      if (kt) kt.onclick = async () => {
        try {
          if (p.tree) await kernel.call("pkg.keep", { path: it.path, tree: false });
          else {
            const all = await kernel.call("pkg.progress", { path: it.path, tree: true });
            const ok = await LT.ui.confirm(zh("Keep everything inside", "保存其內全部", "保存其内全部") + " /" + it.path.join("/") + "\n"
              + all.files + " " + zh("files", "個檔案", "个文件") + " · " + bytes(all.total));
            if (!ok) return;
            const r = await kernel.call("pkg.keep", { path: it.path, tree: true });
            if (r && r.blocked === "wifi") await LT.ui.alert(zh("Waiting for Wi-Fi. This item is over the Wi-Fi-only size.", "等候 Wi-Fi。此項目超過僅限 Wi-Fi 的大小。", "等候 Wi-Fi。此项目超过仅限 Wi-Fi 的大小。"));
          }
        } catch (e) { LT.ui.alert(String(e.message || e)); }
        draw();
      };
      if (q("[data-more]")) q("[data-more]").onclick = (ev) => {
        ev.stopPropagation();
        const b = ev.currentTarget.getBoundingClientRect();
        placeCtx(programItems(it, row, {
          got: true, skipDetails: true, after: () => draw(),
          onRemove: async () => { close(); paint(); },
        }), b.left, b.bottom);
      };
      for (const b of sheet.querySelectorAll("[data-back]")) b.onclick = async () => {
        const v = vrows.find((x) => x.hash === b.dataset.back);
        if (!v) return;
        try { await kernel.db.endorse(it.path, v.hash, v.meta || ""); invalidate(); draw(); } catch (e) { LT.ui.alert(String(e.message || e)); }
      };
      for (const b of sheet.querySelectorAll("[data-tryv]")) b.onclick = async () => {
        const v = vrows.find((x) => x.hash === b.dataset.tryv);
        if (!v) return;
        const spec = { path: it.path, hash: v.hash };
        if (v.pubs && v.pubs[0]) spec.pub = v.pubs[0];
        try { await kernel.call("pkg.track", spec); invalidate(); draw(); } catch (e) { LT.ui.alert(String(e.message || e)); }
      };
      const ut = q("[data-untrack]");
      if (ut) ut.onclick = async () => { try { await kernel.call("pkg.track", { path: it.path, off: true }); invalidate(); draw(); } catch (e) { LT.ui.alert(String(e.message || e)); } };
      const w = q("[data-withdraw]");
      if (w) w.onclick = async () => { try { await kernel.db.remove(it.path); invalidate(); draw(); } catch (e) { LT.ui.alert(String(e.message || e)); } };
      for (const b of sheet.querySelectorAll("[data-provider]")) b.onclick = async () => {
        const x = people.get(b.dataset.provider);
        try { await kernel.call("people.link", [x.tid, x.pub, "hub"]); people.delete(x.pub); invalidate(); draw(); }
        catch (e) { LT.ui.alert(String(e.message || e)); }
      };
      for (const el of sheet.querySelectorAll(".hb-item[data-k]")) {
        const k = kids.find((x) => key(x.path) === el.dataset.k);
        if (!k) continue;
        el.onclick = (e) => { if (!e.target.closest("[data-get]")) openDetail(k); };
        const gb = el.querySelector("[data-get]");
        if (gb) gb.onclick = async (e) => { e.stopPropagation(); await primary(k, have); draw(); };
      }
    };
    sheet.innerHTML = `<div class="hb-sheet-in"><div class="hb-empty">…</div></div>`;
    await draw();
    timer = setInterval(() => { const p = prog.get(key(it.path)); if (p && p.active && !p.complete && sheet.isConnected) draw(); }, 2500);
  }

  // ---- mine: every program on this device, one row, one main button, one source of truth (pkg.status) ----
  const POLICIES = [["auto", zh("Automatic", "自動", "自动")], ["ask", zh("Ask me", "先問我", "先问我")], ["off", zh("Off", "不更新", "不更新")]];
  const left = (s) => (!s || !isFinite(s) ? "" : s < 60 ? Math.ceil(s) + "s" : s < 3600 ? Math.ceil(s / 60) + "m" : Math.round(s / 3600) + "h");
  let mineAt = null, mineBusy = false, mineAgain = false;
  const paintLibrary = async (bd) => { paintBar(); if (!mineAt) mineAt = document.createElement("div"); bd.append(mineAt); if (mineAt.childNodes.length) fillMine(); else await fillMine(); };
  async function fillMine() {
    if (mineBusy) { mineAgain = true; return; }
    mineBusy = true;
    try {
      const box = mineAt, q = st.q.trim();
      const [r, pol] = await Promise.all([kernel.call("pkg.status", { filter: "installed", q, limit: 500, fast: true }).catch((e) => ({ err: String((e && e.message) || e) })), kernel.call("pkg.updatePolicy", {}).catch(() => null)]);
      if (r.err) { if (!box.childNodes.length) box.innerHTML = `<div class="hb-empty">…</div>`; console.warn("Hub", r.err); setTimeout(() => { if (st.tab === "installed" && container.isConnected) fillMine(); }, 1500); return; }
      const own = (pol && pol.byPath) || {}, def = (pol && pol.default) || "auto", sum = (r && r.summary) || {};
      const old = (x) => !!(x.runs && x.runs.hash && x.newest && x.newest.hash && x.newest.hash !== x.runs.hash), here = (x) => !!(x.openable || (x.runs && x.runs.hash));
      const moving = (x) => x.phase === "downloading" || x.phase === "checking" || (x.bytes > 0 && x.got < x.bytes && (x.can || []).includes("pause") && (old(x) || !here(x)));
      const rows = ((r && r.items) || []).slice(), rank = (x) => (x.phase === "failed" ? 0 : old(x) && x.morePower ? 1 : old(x) ? 2 : !here(x) ? 3 : 4);
      await Promise.all(rows.map((x) => pkg(x.path))); rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
      const badge = $("#hb-dl"), n = rows.filter((x) => rank(x) < 3).length; badge.style.display = n ? "" : "none"; badge.textContent = String(n);
      const C = 2 * Math.PI * 24, lim = st.upAll ? rows.length : 60;
      const note = (x) => x.phase === "failed" ? zh("The new one did not start. The old one is back.", "新版起不來，已退回舊版", "新版起不来，已退回旧版")
        : x.newest && x.newest.needsAbi ? zh("Update EUS first", "要先更新 EUS", "要先更新 EUS")
        : old(x) && x.morePower ? zh("Asks for more", "要更多權限", "要更多权限")
        : x.phase === "paused" ? zh("Paused", "已暫停", "已暂停")
        : moving(x) ? [bytes(x.got) + " / " + bytes(x.bytes), x.speed ? bytes(x.speed) + "/s" : "", left(x.eta)].filter(Boolean).join(" · ")
        : x.runs && x.runs.why === "pinned" ? zh("Kept at this version", "固定在此版", "固定在此版") : x.runs && x.runs.why === "github" ? "GitHub" : x.runs && x.runs.why === "following" ? zh("Following one person", "跟隨某人", "跟随某人") : "";
      const row = (x, i) => {
        const up = old(x), ready = up && x.bytes > 0 && x.got >= x.bytes, part = up || !here(x) ? (ready ? 1 : x.bytes ? Math.min(1, x.got / x.bytes) : 0) : 1, warn = x.phase === "failed" || (up && x.morePower);
        const go = !here(x) ? (moving(x) ? "" : zh("Install", "安裝", "安装")) : !up || (x.newest && x.newest.needsAbi) || (x.runs && x.runs.why === "pinned") ? zh("Open", "開啟", "打开") : x.phase === "failed" ? zh("Try again", "再試", "再试") : x.morePower ? zh("Review", "查看", "查看") : ready ? zh("Switch", "換新版", "换新版") : zh("Get it now", "優先下載", "优先下载");
        const ver = up ? esc(verLabel(x.runs.version, x.runs.hash)) + " → " + esc(verLabel(x.newest.version, x.newest.hash)) : x.runs && x.runs.version ? esc("v" + x.runs.version) : "", say = note(x), mode = own[key(x.path)] ? (POLICIES.find((p) => p[0] === own[key(x.path)]) || [])[1] : "";
        return `<div class="hb-item hb-up" data-up="${i}"><span class="prog">${up || moving(x) ? `<svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" fill="none" stroke="var(--lt-border)" stroke-width="3"/><circle cx="26" cy="26" r="24" fill="none" stroke="${warn ? "#e6a23c" : "#0fa597"}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${C * part} ${C}"/></svg>` : ""}${iconHtml({ path: x.path, name: x.name })}${up && x.newest.behind > 1 ? `<i title="${esc(zh("versions behind", "落後代數", "落后代数"))}">${x.newest.behind > 99 ? "99+" : x.newest.behind}</i>` : ""}</span>
          <div class="hb-nm"><b>${esc(x.name)}${x.backed && x.backed.mine ? ` <span class="hb-tag">${esc(zh("Supported", "已支持", "已支持"))}</span>` : ""}</b><span>${ver}${mode ? " · " + esc(mode) : ""}</span>${say ? `<span>${esc(say)}</span>` : ""}</div>
          ${go ? `<button type="button" class="hb-get${ready && !warn ? " pri" : ""}" data-upgo="${i}">${esc(go)}</button>` : ""}<button type="button" class="hb-dots" data-upmore="${i}" aria-label="${esc(zh("More", "更多", "更多"))}">⋯</button></div>`;
      };
      const busy = sum.active || sum.queued;
      if (box !== mineAt) { mineAgain = true; return; }
      box.innerHTML = `<button type="button" class="hb-go" data-log><b>${busy ? esc(zh("Downloading", "下載中", "下载中")) + " " + ((sum.active || 0) + (sum.queued || 0)) : esc(zh("Nothing is running", "現在沒有下載", "现在没有下载"))}<small>${esc([sum.speed ? bytes(sum.speed) + "/s" : "", left(sum.eta), zh("What was done", "做過什麼", "做过什么")].filter(Boolean).join(" · "))}</small></b><span aria-hidden="true">›</span></button>
        <div class="hb-sec" style="align-items:center;flex-wrap:wrap"><b>${esc(zh("On this device", "這台裝置", "这台设备"))}</b><span>${rows.length || ""}</span><button type="button" class="hb-dots" data-set aria-label="${esc(zh("Settings", "設定", "设置"))}" style="margin-left:auto"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></button><div class="hb-seg" role="group" aria-label="${esc(zh("Updates", "更新", "更新"))}" style="margin-left:0">${POLICIES.map(([k, l]) => `<button type="button" data-uppol="${k}" aria-pressed="${def === k}" class="${def === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div></div>`
        + (rows.length ? `<div class="hb-list">${rows.slice(0, lim).map(row).join("")}</div>${rows.length > lim ? `<button type="button" class="hb-more" data-upall>${esc(zh("All", "全部", "全部"))} ${rows.length}</button>` : ""}` : `<div class="hb-empty">${esc(q ? zh("None", "沒有", "没有") : zh("Nothing here yet", "還沒有程式", "还没有程序"))}</div>`);
      const run = async (fn) => { try { await fn(); } catch (e) { tell(e); } fillMine(); }, openIt = (x) => openApp({ path: x.path, name: x.name, win: x.runs && x.runs.hash });
      const change = async (x) => {
        if (x.morePower && old(x)) { const l = await kernel.call("pkg.updates", { path: x.path }).catch(() => []), asks = (l && l[0] && l[0].asks) || []; if (!(await LT.ui.confirm(x.name + "  " + verLabel(x.runs.version, x.runs.hash) + " → " + verLabel(x.newest.version, x.newest.hash) + "\n\n+ " + (asks.length ? asks.join("\n+ ") : zh("more access than before", "比以前更多的權限", "比以前更多的权限"))))) return; }
        await act(x.path, x.bytes > 0 && x.got >= x.bytes ? "switch" : "get-now");
      };
      for (const b of box.querySelectorAll("[data-uppol]")) b.onclick = () => { for (const y of box.querySelectorAll("[data-uppol]")) { y.classList.toggle("on", y === b); y.setAttribute("aria-pressed", y === b); } run(() => kernel.call("pkg.updatePolicy", { policy: b.dataset.uppol })); };
      for (const el of box.querySelectorAll("[data-up]")) el.onclick = (ev) => { if (ev.target.closest("button")) return; const x = rows[+el.dataset.up]; if (here(x)) openIt(x); };
      for (const b of box.querySelectorAll("[data-upgo]")) b.onclick = () => { const x = rows[+b.dataset.upgo]; if (!here(x)) return run(() => act(x.path, "install")); if (b.textContent === zh("Open", "開啟", "打开")) return openIt(x); b.disabled = true; run(() => change(x)); };
      const menu = (x, px, py) => {
        const can = new Set(x.can || []), mode = own[key(x.path)] || "", set = (policy) => run(() => kernel.call("pkg.updatePolicy", policy ? { path: x.path, policy } : { path: x.path, clear: true })), does = (a, l, extra) => (can.has(a) ? [l, () => run(() => act(x.path, a, extra))] : null);
        placeCtx([
          here(x) ? [zh("Open", "開啟", "打开"), () => openIt(x)] : null, [zh("Details", "詳情", "详情"), async () => { const it = await item(x.path); if (it) openDetail(it); }],
          moving(x) ? does("pause", zh("Pause", "暫停", "暂停")) : null, does("resume", zh("Resume", "續傳", "续传")),
          does("rollback", zh("Go back one version", "退回上一版", "退回上一版")), can.has("unpin") ? does("unpin", zh("Stop keeping this version", "不再固定版本", "不再固定版本")) : does("pin", zh("Keep this version", "固定在此版", "固定在此版")),
          x.source === "github" ? null : x.backed && x.backed.mine ? does("unback", zh("Withdraw my support", "收回公開支持", "收回公开支持")) : does("back", zh("Support in public", "公開支持此版", "公开支持此版")),
          ...POLICIES.filter(([k]) => k !== mode).map(([k, l]) => [zh("Updates", "更新", "更新") + ": " + l, () => set(k)]), mode ? [zh("Updates: same as the others", "更新：跟其他一樣", "更新：跟其他一样"), () => set("")] : null,
          old(x) ? [zh("Skip this version", "略過此版", "略过此版"), () => run(() => kernel.call("pkg.update", { path: x.path, skip: true }))] : null,
          [zh("Access", "權限", "权限"), () => kernel.call("perm.panel", [x.path, { focus: "access" }]).catch(() => {})],
          can.has("remove") ? [zh("Remove", "移除", "移除"), () => run(() => removeApp({ path: x.path, name: x.name }, x))] : null,
        ].filter(Boolean), px, py);
      };
      for (const b of box.querySelectorAll("[data-upmore]")) b.onclick = (ev) => { ev.stopPropagation(); const r0 = b.getBoundingClientRect(); menu(rows[+b.dataset.upmore], r0.right, r0.bottom); };
      for (const el of box.querySelectorAll("[data-up]")) el.addEventListener("contextmenu", (ev) => { ev.preventDefault(); menu(rows[+el.dataset.up], ev.clientX, ev.clientY); });
      const ua = box.querySelector("[data-upall]"); if (ua) ua.onclick = () => { st.upAll = true; fillMine(); };
      box.querySelector("[data-log]").onclick = journal; box.querySelector("[data-set]").onclick = settings;
    } finally { mineBusy = false; if (mineAgain) { mineAgain = false; if (st.tab === "installed") fillMine(); } }
  }
  function side(title, html) {
    for (const x of container.querySelectorAll(".hb-sheet")) x.remove();
    const el = document.createElement("div"); el.className = "hb-sheet"; el.innerHTML = `<div class="hb-sheet-in"><div class="hb-sheet-hd"><button type="button" class="hb-btn" data-x aria-label="${esc(zh("Close", "關閉", "关闭"))}">✕</button><b style="font-size:18px">${esc(title)}</b></div><div data-in>${html}</div></div>`;
    root.appendChild(el); const close = () => el.remove(); el.querySelector("[data-x]").onclick = close; el.onclick = (e) => { if (e.target === el) close(); };
    return { el, at: el.querySelector("[data-in]"), close };
  }
  const DID = { install: zh("Installed", "已安裝", "已安装"), "get-now": zh("Got the new version", "取得新版", "取得新版"), switch: zh("Switched version", "換了版本", "换了版本"), update: zh("Switched version", "換了版本", "换了版本"), rollback: zh("Went back", "退回舊版", "退回旧版"), remove: zh("Removed", "已移除", "已移除"), "remove-data": zh("Deleted what was saved", "刪除存檔", "删除存档"), back: zh("Supported", "公開支持", "公开支持"), unback: zh("Support withdrawn", "收回支持", "收回支持"), pin: zh("Kept at a version", "固定版本", "固定版本"), unpin: zh("Stopped keeping a version", "取消固定", "取消固定"), pause: zh("Paused", "已暫停", "已暂停"), resume: zh("Resumed", "續傳", "续传"), cancel: zh("Cancelled", "已取消", "已取消"), evict: zh("Cleared to save space", "為省空間清走", "为省空间清走") };
  /** What was done here, by me or by itself, newest first; what can be undone, can be undone here. */
  async function journal() {
    const s = side(zh("What was done", "做過什麼", "做过什么"), "…"), draw = async () => {
      const r = await kernel.call("pkg.activity", { limit: 100 }).catch(() => null), l = (r && r.entries) || []; await Promise.all(l.map((e) => (e.path ? pkg(e.path) : null)));
      const nm = (p) => { const i = p && pkgs.get(key(p)); return (i && i.name) || (p && p[p.length - 1]) || ""; };
      s.at.innerHTML = l.length ? `<div class="hb-list" style="margin:0">${l.map((e, i) => `<div class="hb-item" style="cursor:default"><div class="hb-nm"><b>${esc(nm(e.path))}</b><span>${esc(DID[e.action] || e.action)} · ${esc(e.by === "auto" ? zh("by itself", "自動", "自动") : zh("by me", "我", "我"))} · ${esc(ago(e.at))}</span></div>${e.undo && !e.undone ? `<button type="button" class="hb-btn" data-un="${i}">${esc(zh("Undo", "復原", "复原"))}</button>` : ""}</div>`).join("")}</div>` : `<div class="hb-empty">${esc(zh("Nothing yet", "還沒有", "还没有"))}</div>`;
      for (const b of s.at.querySelectorAll("[data-un]")) b.onclick = async () => { b.disabled = true; try { await kernel.call("pkg.act", { action: "undo", id: l[+b.dataset.un].id }); } catch (e) { tell(e); } invalidate(); await draw(); fillMine(); };
    }; await draw();
  }
  /** For those who want the reins: limits, where from, when, how much room. Every field saves by itself. */
  async function settings() {
    const v = await kernel.call("pkg.settings", {}).catch(() => null); if (!v) return; const MB = 1048576, src = v.sources || {}, hrs = Array.isArray(v.allowedHours) ? v.allowedHours : v.allowedHours && v.allowedHours.from != null ? [v.allowedHours.from, v.allowedHours.to] : null;
    const num = (n, l, x, ph) => `<label>${esc(l)}<input type="number" min="0" step="any" name="${n}" value="${x || ""}" placeholder="${esc(ph)}"></label>`, none = zh("No limit", "不限", "不限");
    const dynSrc = [["peer", zh("From other people", "由其他人直傳", "由其他人直传")], ["http", zh("From websites", "由網站", "由网站")], ["ipfs", "IPFS"]];
    if (LT.Carry && LT.Carry.listSources) {
      for (const cs of LT.Carry.listSources(kernel.config && kernel.config.carry)) {
        if (cs.id !== "peers" && cs.id !== "http" && cs.id !== "ipfs" && cs.id !== "s3ipfs" && cs.canFetch) dynSrc.push([cs.id, cs.label]);
      }
    }
    const s = side(zh("Settings", "設定", "设置"), `<form class="hb-in2">${num("downCapBps", zh("Download, MB a second", "下載上限（MB/秒）", "下载上限（MB/秒）"), v.downCapBps / MB, none)}${num("upCapBps", zh("Upload to others, MB a second", "上傳給別人上限（MB/秒）", "上传给别人上限（MB/秒）"), v.upCapBps / MB, none)}${num("maxConcurrent", zh("At the same time", "同時下載幾個", "同时下载几个"), v.maxConcurrent, "3")}${num("diskBudgetBytes", zh("Room on this device, GB", "最多佔用空間（GB）", "最多占用空间（GB）"), v.diskBudgetBytes / MB / 1024, none)}${num("keepOld", zh("Old versions to keep", "保留幾個舊版", "保留几个旧版"), v.keepOld, "0")}${num("wifiMinBytes", zh("Wi-Fi only above, MB", "超過多少 MB 只用 Wi-Fi", "超过多少 MB 只用 Wi-Fi"), v.wifiMinBytes / MB, none)}
      <div>${dynSrc.map(([k, l]) => `<label class="ck"><input type="checkbox" data-src="${esc(k)}" ${src[k] !== false ? "checked" : ""}> ${esc(l)}</label>`).join("")}</div>
      <button type="button" class="hb-btn" data-gh style="justify-self:start">${esc(zh("Install from GitHub", "從 GitHub 安裝", "从 GitHub 安装"))}…</button></form>`);
    const mul = { downCapBps: MB, upCapBps: MB, diskBudgetBytes: MB * 1024, wifiMinBytes: MB, maxConcurrent: 1, keepOld: 1 }, save = (o) => kernel.call("pkg.settings", o).catch(tell);
    s.at.querySelector("form").onsubmit = (e) => e.preventDefault();
    for (const i of s.at.querySelectorAll("input[name]")) i.onchange = () => save({ [i.name]: Math.max(0, Math.round((+i.value || 0) * mul[i.name])) });
    for (const c of s.at.querySelectorAll("[data-src]")) c.onchange = () => { src[c.dataset.src] = c.checked; save({ sources: Object.assign({}, src) }); };
    s.at.querySelector("[data-gh]").onclick = () => { s.close(); kernel.call("github.open", {}).then(() => { invalidate(); fillMine(); }).catch(tell); };
  }

  // ---- updates: versions rising outside the main one ----------------------------------------
  const short = (h) => String(h || "").slice(0, 8);
  const verLabel = (v, hash) => (v ? "v" + v : "#" + short(hash));
  async function paintUpdates(bd) {
    paintBar();
    const [r, tracked, have] = await Promise.all([
      kernel.call("pkg.rising", { days: RISE_DAYS, limit: st.ushown, fresh: st.ufresh }).catch((e) => ({ rows: [], pioneers: [], more: 0, err: String(e.message || e) })),
      kernel.call("pkg.track", {}).catch(() => []),
      installedMap(),
    ]);
    st.ufresh = false;
    const rows0 = r.rows || [];
    await meet([...rows0.flatMap((x) => x.pubs || []), ...rows0.map((x) => x.author), ...(r.pioneers || []).map((p) => p.pub), ...(tracked || []).map((t) => t.pub).filter(Boolean)].filter(Boolean));
    await Promise.all([...rows0.map((x) => pkg(x.path)), ...(tracked || []).map((t) => pkg(t.path))]);
    const q = st.q.trim().toLowerCase();
    let rows = rows0;
    if (st.ufilter === "installed") rows = rows.filter((x) => have.has(key(x.path)));
    if (st.ufilter === "trying") rows = rows.filter((x) => x.trying);
    if (st.upioneer) rows = rows.filter((x) => x.author === st.upioneer);
    if (q) rows = rows.filter((x) => (x.name + " " + x.version + " " + x.notes + " " + label(people.get(x.author) || { pub: x.author })).toLowerCase().includes(q));
    const nameOf = (path) => { const info = pkgs.get(key(path)); return (info && info.name) || path[path.length - 1]; };
    const trying = (tracked || []).map((t, i) => {
      const who = t.pub ? people.get(t.pub) || { pub: t.pub } : null;
      const what = t.hash ? zh("Pinned", "固定版本", "固定版本") + " #" + short(t.hash) : zh("Following", "跟隨", "跟随") + " " + label(who);
      return `<div class="hb-item" data-tk="${i}">${iconHtml({ path: t.path, name: nameOf(t.path) })}<div class="hb-nm"><b>${esc(nameOf(t.path))}</b><span>${esc(what)} · ${esc(ago(t.at))}</span></div>
        <button type="button" class="hb-btn" data-main-back="${i}">${esc(zh("Back to main", "回到主版本", "回到主版本"))}</button></div>`;
    }).join("");
    const pion = (r.pioneers || []).filter((p) => p.backers > 0 || p.versions > 1).slice(0, 10);
    const card = (x, i) => {
      const who = people.get(x.author) || { pub: x.author };
      const faces = (x.pubs || []).slice(0, 5).map((p) => face(people.get(p) || { pub: p }, 18)).join("");
      const main = x.main ? `${esc(zh("Main", "主版本", "主版本"))} ${esc(verLabel(x.main.version, x.main.hash))} · ${x.main.votes}` : esc(zh("No main version yet", "還沒有主版本", "还没有主版本"));
      return `<div class="hb-card hb-rise" data-ri="${i}">
        <div class="top">${iconHtml({ path: x.path, name: x.name })}<div class="hb-nm"><b>${esc(x.name)} <span class="hb-tag">${esc(verLabel(x.version, x.hash))}</span></b>
          <span>${esc(zh("by", "作者", "作者"))} ${esc(label(who))} · ${esc(ago(x.first === Infinity ? x.ts : x.first))}${x.trying ? " · " + esc(zh("you are trying it", "你正在試用", "你正在试用")) : ""}</span></div>
          <span class="hb-votes"><b>${x.votes}</b><small>${esc(zh("backers", "背書", "背书"))}</small></span></div>
        ${x.notes ? `<p>${esc(x.notes)}</p>` : ""}
        <div class="row2" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="hb-faces">${faces}</span>
          <span class="hb-ring"><b>+${x.recent}</b> ${esc(zh("in " + RISE_DAYS + " days", RISE_DAYS + " 天內", RISE_DAYS + " 天内"))} · ${main}</span></div>
        <div class="acts">
          ${x.mine ? `<button type="button" class="hb-btn" data-unback="${i}">${esc(zh("Withdraw", "撤回", "撤回"))}</button>` : `<button type="button" class="hb-btn pri" data-backv="${i}">${esc(zh("Back this", "背書此版", "背书此版"))}</button>`}
          ${x.trying ? `<button type="button" class="hb-btn" data-untry="${i}">${esc(zh("Back to main", "回到主版本", "回到主版本"))}</button>` : `<button type="button" class="hb-btn" data-try="${i}">${esc(zh("Try this version", "試用此版本", "试用此版本"))}</button>`}
          ${x.author && x.author !== me ? `<button type="button" class="hb-btn" data-follow="${i}">${esc(zh("Follow", "跟隨", "跟随"))} ${esc(label(who))}</button>` : ""}
          <button type="button" class="hb-btn" data-det="${i}">${esc(zh("Details", "詳情", "详情"))}</button>
        </div></div>`;
    };
    bd.innerHTML = ""
      + (r.err ? `<div class="hb-empty">${esc(r.err)}</div>` : "")
      + (trying ? `<div class="hb-sec"><b>${esc(zh("You are trying", "你正在試用", "你正在试用"))}</b><span>${tracked.length}</span></div><div class="hb-list">${trying}</div>` : "")
      + (pion.length ? `<div class="hb-sec"><b>${esc(zh("Pioneers", "先驅者", "先驱者"))}</b></div><div class="hb-chips small" style="margin:0 16px">${pion.map((p) => `<button type="button" data-pion="${esc(p.pub)}" class="${st.upioneer === p.pub ? "on" : ""}">${esc(label(people.get(p.pub) || { pub: p.pub }))} · ${p.backers}</button>`).join("")}</div>` : "")
      + `<div class="hb-sec"><b>${esc(zh("Rising", "上升中", "上升中"))}</b><span>${rows.length}${r.more ? "+" : ""}</span></div>`
      + (rows.length ? rows.map(card).join("") : `<div class="hb-empty">${esc(zh(
        "Nothing is rising right now. New versions people back show up here.",
        "目前沒有上升中的版本。有人背書的新版本會出現在這裡。",
        "目前没有上升中的版本。有人背书的新版本会出现在这里。"))}</div>`)
      + (r.more ? `<button type="button" class="hb-more" data-umore>${esc(zh("More", "更多", "更多"))}</button>` : "");
    const act = async (fn) => { try { await fn(); } catch (e) { if (String(e.message || e) !== "cancelled") LT.ui.alert(String(e.message || e)); } st.ufresh = true; invalidate(); paint(); };
    const at = (attr, el) => rows[+el.getAttribute(attr)];
    for (const b of bd.querySelectorAll("[data-backv]")) b.onclick = () => act(() => { const x = at("data-backv", b); return kernel.db.endorse(x.path, x.hash, x.meta || ""); });
    for (const b of bd.querySelectorAll("[data-unback]")) b.onclick = () => act(() => kernel.db.remove(at("data-unback", b).path));
    for (const b of bd.querySelectorAll("[data-try]")) b.onclick = () => act(async () => {
      const x = at("data-try", b);
      await kernel.call("pkg.track", { path: x.path, hash: x.hash, pub: x.author });
      await LT.ui.alert(zh("This device now runs " + x.name + " " + verLabel(x.version, x.hash) + ". Reopen the app to start it.", "這台裝置現在使用 " + x.name + " " + verLabel(x.version, x.hash) + "。重新開啟程式即可使用。", "这台设备现在使用 " + x.name + " " + verLabel(x.version, x.hash) + "。重新打开程序即可使用。"));
    });
    for (const b of bd.querySelectorAll("[data-untry]")) b.onclick = () => act(() => kernel.call("pkg.track", { path: at("data-untry", b).path, off: true }));
    for (const b of bd.querySelectorAll("[data-follow]")) b.onclick = () => act(() => { const x = at("data-follow", b); return kernel.call("pkg.track", { path: x.path, pub: x.author }); });
    for (const b of bd.querySelectorAll("[data-det]")) b.onclick = async () => { const x = at("data-det", b); const it = await item(x.path); if (it) openDetail(it); };
    for (const b of bd.querySelectorAll("[data-main-back]")) b.onclick = () => act(() => kernel.call("pkg.track", { path: tracked[+b.dataset.mainBack].path, off: true }));
    for (const b of bd.querySelectorAll("[data-pion]")) b.onclick = () => { st.upioneer = st.upioneer === b.dataset.pion ? "" : b.dataset.pion; paint(); };
    const um = bd.querySelector("[data-umore]");
    if (um) um.onclick = () => { st.ushown += 40; paint(); };
    for (const el of bd.querySelectorAll("[data-ri]")) el.addEventListener("contextmenu", (ev) => {
      if (ev.target.closest("button")) return;
      ev.preventDefault();
      const x = rows[+el.dataset.ri];
      const i = +el.dataset.ri;
      placeCtx([
        x.mine ? [zh("Withdraw", "撤回", "撤回"), () => bd.querySelector(`[data-unback="${i}"]`).click()] : [zh("Back this", "背書此版", "背书此版"), () => bd.querySelector(`[data-backv="${i}"]`).click()],
        x.trying ? [zh("Back to main", "回到主版本", "回到主版本"), () => bd.querySelector(`[data-untry="${i}"]`).click()] : [zh("Try this version", "試用此版本", "试用此版本"), () => bd.querySelector(`[data-try="${i}"]`).click()],
        [zh("Details", "詳情", "详情"), () => bd.querySelector(`[data-det="${i}"]`).click()],
        [zh("Share link", "分享連結", "分享链接"), () => shareLink(x.path)],
      ], ev.clientX, ev.clientY);
    });
  }

  // ---- publish: a program from the workspace, in the standard package shape --------------
  const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/i;
  const slugify = (s) => String(s || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);
  const splitRel = (s) => String(s || "").split("/").map((x) => slugify(x)).filter(Boolean);
  const bump = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(String(v || "")); return m ? m[1] + "." + m[2] + "." + (+m[3] + 1) : "0.1.0"; };
  async function scanWorkspace() {
    const home = ["activity", kernel.id.traceid, kernel.id.pubHex];
    const out = { home, src: [], img: [], dirs: [] };
    const queue = [home];
    let n = 0;
    while (queue.length && n < 800) {
      const p = queue.shift();
      n++;
      const kids = await kernel.ledger.childrenOf(p).catch(() => []);
      if (kids.length && p.length > home.length) out.dirs.push(p);
      for (const name of kids) {
        if (!name || name.startsWith(".")) continue;
        const c = [...p, name];
        if (/\.(m?js)$/i.test(name)) out.src.push(c);
        else if (/\.(png|jpe?g|webp|svg)$/i.test(name)) out.img.push(c);
        queue.push(c);
      }
    }
    return out;
  }
  async function paintPublish(bd) {
    paintBar();
    if (!st.pub) st.pub = { mode: "new", from: "", source: "", paste: false, slug: "", target: "", name: "", desc: "", version: "0.1.0", notes: "", shelf: "", icon: "", payload: "", ws: null, msg: "", done: null };
    const P = st.pub;
    if (!P.ws) P.ws = await scanWorkspace().catch(() => ({ home: [], src: [], img: [], dirs: [] }));
    const have = await installedMap();
    if (!P.was) { P.was = (await kernel.call("able.usual", { op: "pkg.publish" }).catch(() => null)) || {}; try { const ts = new Map(); for (const p of P.ws.src) ts.set(key(p), Math.max(0, ...(await kernel.ledger.at(p).catch(() => [])).map((c) => c.ts || 0))); P.ws.src.sort((a, b) => ts.get(key(b)) - ts.get(key(a))); } catch {} }
    const before = (P.was.path || []).map((p) => key([].concat(p))), at = (r) => { const i = before.indexOf(key(r.path)); return i < 0 ? 999 : i; };
    const mine = [...have.values()].filter((r) => r.path[0] === HUB[0] && key(r.path) !== SHELL_KEY).sort((a, b) => at(a) - at(b)), twice = new Set(mine.map((r) => r.name).filter((n, i, l) => l.indexOf(n) !== i));
    const rel = (p) => "/" + p.join("/");
    const short2 = (p) => rel(p.slice(P.ws.home.length)) || "/";
    const pick = (list, on, attr) => list.length
      ? `<div class="hb-pick">${list.map((p, i) => `<button type="button" data-${attr}="${i}" class="${key(p) === on ? "on" : ""}" title="${esc(rel(p))}">${esc(short2(p))}</button>`).join("")}</div>`
      : `<div class="hint">${esc(zh("Nothing in your workspace yet.", "工作區裡還沒有。", "工作区里还没有。"))}</div>`;
    if (P.done) {
      bd.innerHTML = `<div class="hb-note">${esc(zh("Published. It is one version among others: it becomes the main one when people back it.", "已發佈。它是眾多版本之一，有人背書才會成為主版本。", "已发布。它是众多版本之一，有人背书才会成为主版本。"))}</div>
        <div class="hb-card" style="margin:12px 16px"><b>${esc(P.done.name)} ${esc(verLabel(P.done.version, P.done.hash))}</b><br><code>${esc(rel(P.done.path))}</code></div>
        <div class="hb-form"><div class="seg">
          <button type="button" class="hb-btn pri" data-pd-updates>${esc(zh("See it in Updates", "在「更新」查看", "在「更新」查看"))}</button>
          <button type="button" class="hb-btn" data-pd-table>${esc(zh("Ask others to use it", "請大家決定用這版", "请大家决定用这版"))}</button>
          <button type="button" class="hb-btn" data-pd-dist>${esc(zh("Distribute via", "發佈途徑", "发布途径"))}</button>
          <button type="button" class="hb-btn" data-pd-again>${esc(zh("Publish another", "再發佈一個", "再发布一个"))}</button></div></div>`;
      bd.querySelector("[data-pd-updates]").onclick = () => { st.ufresh = true; setTab("updates"); };
      bd.querySelector("[data-pd-table]").onclick = () => kernel.call("shell.open", [["hub", "consense"], { cmd: "table", arg: { path: P.done.path, title: P.done.name + " " + P.done.version + "?" } }]).catch((e) => LT.ui.alert(String(e.message || e)));
      bd.querySelector("[data-pd-again]").onclick = () => { st.pub = null; paint(); };
      bd.querySelector("[data-pd-dist]").onclick = async () => {
        const sources = LT.Carry && LT.Carry.listSources ? LT.Carry.listSources(kernel.config.carry) : [{ id: "peers", label: "Peers" }, { id: "ipfs", label: "IPFS" }];
        const opts = sources.map((s) => ({ id: s.id, label: s.id === "peers" ? zh("Peers", "同伴", "同伴") : s.label }));
        if (sources.length > 1) opts.push({ id: sources.map((s) => s.id).join(","), label: zh("All sources", "全部來源", "全部来源") });
        const pickd = await LT.ui.choice(zh("Distribute via", "發佈途徑", "发布途径"), opts);
        const raw = typeof pickd === "number" ? (opts[pickd] && opts[pickd].id) : pickd;
        if (!raw) return;
        const via = LT.Carry && LT.Carry.normalizeVia ? LT.Carry.normalizeVia(raw, kernel.config.carry) : raw;
        try {
          const out = await kernel.call("carry.publish", { path: P.done.path, via });
          await LT.ui.alert(((out && out.links) || []).join("\n") || zh("Shared with peers.", "已與同伴分享。", "已与同伴分享。"));
        } catch (e) { LT.ui.alert(String(e.message || e)); }
      };
      return;
    }
    bd.innerHTML = `<div class="hb-note">${esc(zh(
      "Sign a program from your private workspace onto /hub. A new app gets its own path. A version of an existing app sits beside the others and rises when people back it. Agents can prepare the same publish; you confirm each one.",
      "把私人工作區裡的程式簽署到 /hub。新程式有自己的路徑；現有程式的新版本會和其他版本並列，有人背書就會上升。代理（MI）也能準備同樣的發佈，每次都由你確認。",
      "把私人工作区里的程序签署到 /hub。新程序有自己的路径；现有程序的新版本会和其他版本并列，有人背书就会上升。代理（MI）也能准备同样的发布，每次都由你确认。"))}</div>
      <div class="hb-h" style="margin:16px 16px 8px">${esc(zh("1 · Source", "1 · 原始碼", "1 · 源代码"))}</div>
      <div class="hb-form">
        <div class="seg"><button type="button" class="hb-btn${P.paste ? "" : " pri"}" data-src-ws>${esc(zh("From workspace", "從工作區", "从工作区"))}</button><button type="button" class="hb-btn${P.paste ? " pri" : ""}" data-src-paste>${esc(zh("Paste code", "貼上程式碼", "粘贴代码"))}</button></div>
        ${P.paste ? `<label>${esc(zh("Program body", "程式本體", "程序本体"))}<textarea data-f="source" spellcheck="false" placeholder="container.textContent = 'Hello';">${esc(P.source)}</textarea><span class="hint">function (kernel, container, LT, target) { … }</span></label>` : pick(P.ws.src, P.from, "src")}
      </div>
      <div class="hb-h" style="margin:16px 16px 8px">${esc(zh("2 · Where", "2 · 位置", "2 · 位置"))}</div>
      <div class="hb-form">
        <div class="seg"><button type="button" class="hb-btn${P.mode === "new" ? " pri" : ""}" data-mode="new">${esc(zh("New app", "新程式", "新程序"))}</button><button type="button" class="hb-btn${P.mode === "version" ? " pri" : ""}" data-mode="version">${esc(zh("New version of an app", "現有程式的新版本", "现有程序的新版本"))}</button></div>
        ${P.mode === "new"
          ? `<label>${esc(zh("Path", "路徑", "路径"))}<input data-f="slug" value="${esc(P.slug)}" placeholder="poc/my-app" autocapitalize="off" spellcheck="false"><span class="hint">/hub/${esc(splitRel(P.slug).join("/") || "…")}</span></label>`
          : `<label>${esc(zh("App", "程式", "程序"))}<select data-f="target"><option value="">${esc(zh("Choose…", "選擇…", "选择…"))}</option>${mine.map((r) => `<option value="${esc(key(r.path))}"${key(r.path) === P.target ? " selected" : ""}>${esc(r.name)}${twice.has(r.name) ? " — " + esc(rel(r.path)) : ""}</option>`).join("")}</select></label>`}
        <div class="hint" data-exists></div>
      </div>
      <div class="hb-h" style="margin:16px 16px 8px">${esc(zh("3 · Details", "3 · 資料", "3 · 资料"))}</div>
      <div class="hb-form">
        <div class="two"><label>${esc(zh("Name", "名稱", "名称"))}<input data-f="name" value="${esc(P.name)}"></label><label>${esc(zh("Version", "版本", "版本"))}<input data-f="version" value="${esc(P.version)}" autocapitalize="off" spellcheck="false"></label></div>
        <label>${esc(zh("Description", "說明", "说明"))}<input data-f="desc" value="${esc(P.desc)}"></label>
        <label>${esc(zh("What changed", "這版改了什麼", "这版改了什么"))}<textarea data-f="notes" style="font-family:inherit;font-size:16px;min-height:64px">${esc(P.notes)}</textarea></label>
        <label>${esc(zh("Start folder (optional)", "Start 資料夾（可選）", "Start 文件夹（可选）"))}<input data-f="shelf" value="${esc(P.shelf)}" placeholder="Games › Puzzles" list="hb-shelves"><datalist id="hb-shelves">${[...new Set([...(P.was.shelf || []).map((x) => [].concat(x).join(" › ")), ...mine.map((r) => [].concat(r.shelf || (r.meta && r.meta.shelf) || []).join(" › "))])].filter(Boolean).slice(0, 20).map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
        <label>${esc(zh("Icon (optional)", "圖示（可選）", "图标（可选）"))}</label>${P.ws.img.length ? pick(P.ws.img, P.icon, "img") : `<div class="hint">${esc(zh("Put a png, jpeg, webp or svg in your workspace to use it.", "把 png、jpeg、webp 或 svg 放進工作區即可使用。", "把 png、jpeg、webp 或 svg 放进工作区即可使用。"))}</div>`}
        <label>${esc(zh("Payload folder (optional)", "附帶資料夾（可選）", "附带文件夹（可选）"))}</label>${P.ws.dirs.length ? pick(P.ws.dirs, P.payload, "dir") : `<div class="hint">—</div>`}
        <div class="err" data-msg>${esc(P.msg)}</div>
        <div class="seg"><button type="button" class="hb-btn pri" data-publish>${esc(zh("Sign and publish", "簽署並發佈", "签署并发布"))}</button><button type="button" class="hb-btn" data-rescan>${esc(zh("Rescan workspace", "重新掃描工作區", "重新扫描工作区"))}</button></div>
      </div>`;
    // paint() moves these nodes out of `bd` into #hb-bd, so later reads must follow them.
    const formRoot = () => (bd.querySelector("[data-f], [data-publish], [data-exists], [data-pd-updates]") ? bd : ($("#hb-bd") || bd));
    const read = () => {
      for (const el of formRoot().querySelectorAll("[data-f]")) P[el.dataset.f] = el.value;
      if (P.mode === "new") P.slug = splitRel(P.slug).join("/");
    };
    const exists = async () => {
      read();
      const box = formRoot().querySelector("[data-exists]");
      const segs = splitRel(P.slug);
      const path = P.mode === "new" ? (segs.length ? [...HUB, ...segs] : null) : (P.target ? P.target.split("\n") : null);
      if (!box || !path) { if (box) box.textContent = ""; return; }
      const best = await kernel.db.verdict(path).catch(() => null);
      pkgs.delete(key(path));
      const info = await pkg(path);
      const live = formRoot();
      if (best && best.hash) {
        box.textContent = zh("Already on Hub: ", "Hub 上已有：", "Hub 上已有：") + ((info && info.name) || path[path.length - 1]) + (info && info.version ? " v" + info.version : "") + zh(". Yours is published as another version.", "。你的會以另一個版本發佈。", "。你的会以另一个版本发布。");
        if (!P.name && info && info.name) { P.name = info.name; const n = live.querySelector("[data-f=name]"); if (n) n.value = P.name; }
        if (info && info.version && (!P.version || P.version === "0.1.0")) { P.version = bump(info.version); const v = live.querySelector("[data-f=version]"); if (v) v.value = P.version; }
        if (!P.desc && info && info.description) { P.desc = info.description; const d = live.querySelector("[data-f=desc]"); if (d) d.value = P.desc; }
      } else box.textContent = path.length > 1 ? zh("New path.", "新路徑。", "新路径。") : "";
    };
    for (const el of bd.querySelectorAll("[data-f]")) el.addEventListener("change", () => { exists(); });
    bd.querySelector("[data-src-ws]").onclick = () => { read(); P.paste = false; paint(); };
    bd.querySelector("[data-src-paste]").onclick = () => { read(); P.paste = true; paint(); };
    for (const b of bd.querySelectorAll("[data-mode]")) b.onclick = () => { read(); P.mode = b.dataset.mode; paint(); };
    for (const b of bd.querySelectorAll("[data-src]")) b.onclick = () => {
      read();
      const p = P.ws.src[+b.dataset.src];
      P.from = key(p);
      // The same name is already a program here: most likely this is its next version.
      const leaf = slugify(p[p.length - 1].replace(/\.m?js$/i, "")), twin = !P.slug && !P.target && mine.find((r) => r.path[r.path.length - 1] === leaf); if (twin) { P.mode = "version"; P.target = key(twin.path); }
      if (P.mode === "new" && !P.slug) P.slug = leaf;
      if (!P.name && !twin) P.name = p[p.length - 1].replace(/\.m?js$/i, "");
      paint();
    };
    for (const b of bd.querySelectorAll("[data-img]")) b.onclick = () => { read(); const k2 = key(P.ws.img[+b.dataset.img]); P.icon = P.icon === k2 ? "" : k2; paint(); };
    for (const b of bd.querySelectorAll("[data-dir]")) b.onclick = () => { read(); const k2 = key(P.ws.dirs[+b.dataset.dir]); P.payload = P.payload === k2 ? "" : k2; paint(); };
    bd.querySelector("[data-rescan]").onclick = () => { read(); P.ws = null; paint(); };
    bd.querySelector("[data-publish]").onclick = async (ev) => {
      read();
      const btn = ev.currentTarget;
      const segs = splitRel(P.slug);
      const path = P.mode === "new" ? [...HUB, ...segs] : (P.target ? P.target.split("\n") : []);
      const fail = (m) => { P.msg = m; const box = formRoot().querySelector("[data-msg]"); if (box) box.textContent = m; };
      if (P.mode === "new" && (!segs.length || !segs.every((x) => SLUG_RE.test(x)))) return fail(zh("Give it a path: segments of letters, digits, . _ -", "請填路徑：每層限字母、數字、. _ -", "请填路径：每层限字母、数字、. _ -"));
      if (path.length < 2) return fail(zh("Choose the app this is a version of.", "請選擇這是哪個程式的新版本。", "请选择这是哪个程序的新版本。"));
      if (!P.paste && !P.from) return fail(zh("Choose the source file.", "請選擇原始碼檔案。", "请选择源代码文件。"));
      if (P.paste && !P.source.trim()) return fail(zh("Paste the program body.", "請貼上程式本體。", "请粘贴程序本体。"));
      if (!String(P.version || "").trim()) return fail(zh("Give it a version.", "請填版本。", "请填版本。"));
      const ok = await LT.ui.confirm(zh("Publish ", "發佈 ", "发布 ") + (P.name || path[path.length - 1]) + " v" + P.version + "\n/" + path.join("/") + "\n\n" + zh(
        "Friends who sync /hub will see it. It becomes the main version only if people back it.",
        "同步 /hub 的朋友會看到它。只有大家背書，它才會成為主版本。",
        "同步 /hub 的朋友会看到它。只有大家背书，它才会成为主版本。"));
      if (!ok) return;
      btn.disabled = true;
      btn.textContent = zh("Publishing…", "發佈中…", "发布中…");
      try {
        const out = await kernel.call("pkg.publish", {
          path,
          from: P.paste ? undefined : P.from.split("\n"),
          source: P.paste ? P.source : undefined,
          name: P.name, version: P.version, description: P.desc, notes: P.notes,
          shelf: P.shelf ? P.shelf.split(/›|>|\//).map((s) => s.trim()).filter(Boolean) : undefined,
          icon: P.icon ? P.icon.split("\n") : undefined,
          payload: P.payload ? P.payload.split("\n") : undefined,
        });
        P.done = { path, name: P.name || path[path.length - 1], version: P.version, hash: out && out.hash };
        P.msg = "";
        invalidate();
        paint();
      } catch (e) {
        btn.disabled = false;
        btn.textContent = zh("Sign and publish", "簽署並發佈", "签署并发布");
        fail(String(e.message || e));
      }
    };
    exists();
  }

  // ---- frame -------------------------------------------------------------------------------
  let painting = 0;
  async function paint() {
    const my = ++painting;
    const bd = $("#hb-bd");
    const y = st.top ? 0 : bd.scrollTop;
    st.top = false;
    const out = document.createElement("div");
    try {
      if (st.tab === "installed") await paintLibrary(out);
      else if (st.tab === "updates") await paintUpdates(out);
      else if (st.tab === "publish") await paintPublish(out);
      else await paintBrowse(out);
    } catch (e) { out.innerHTML = `<div class="hb-empty">${esc(String(e.message || e))}</div>`; }
    if (my !== painting) return;
    bd.replaceChildren(...out.childNodes);
    bd.scrollTop = y;
    if (moreIO) moreIO.disconnect();
    const mb = bd.querySelector("[data-more]");
    if (mb && typeof IntersectionObserver === "function") {
      moreIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { moreIO.disconnect(); mb.click(); } }, { root: bd, rootMargin: "200px" });
      moreIO.observe(mb);
    }
    if (st.tab === "browse") fillMosaics();
  }
  function setTab(tab) {
    st.tab = tab;
    for (const x of container.querySelectorAll("[data-tab]")) x.classList.toggle("on", x.dataset.tab === tab);
    $("#hb-q").placeholder = (tab === "browse" ? zh("Search this layer", "搜尋這一層", "搜索这一层") : zh("Search", "搜尋", "搜索")) + "  /";
    paint();
  }
  for (const b of container.querySelectorAll("[data-tab]")) b.onclick = () => setTab(b.dataset.tab);
  let qt = 0;
  $("#hb-q").oninput = (e) => { st.q = e.target.value; st.shown = PAGE; clearTimeout(qt); qt = setTimeout(paint, 180); };
  const onKey = (e) => {
    if (!container.isConnected) return document.removeEventListener("keydown", onKey);
    const typing = /input|textarea|select/i.test((document.activeElement || {}).tagName || "");
    if (e.key === "/" && !typing) { e.preventDefault(); $("#hb-q").focus(); }
    else if (e.key === "Backspace" && !typing && st.tab === "browse" && st.layer.length > HUB.length && !container.querySelector(".hb-sheet")) { e.preventDefault(); go(st.layer.slice(0, -1)); }
  };
  document.addEventListener("keydown", onKey);
  let wt = 0;
  const off = kernel.db.watch(HUB, () => {
    clearTimeout(wt);
    wt = setTimeout(() => {
      invalidate();
      if (st.tab === "updates") st.ufresh = true;
      if (!container.querySelector(".hb-sheet") && st.tab !== "publish") paint();
    }, 800);
  });
  let ut = 0;
  const moved = () => { if (st.tab !== "installed" || !mineAt || ut) return; ut = setTimeout(() => { ut = 0; if (st.tab === "installed" && !container.querySelector(".hb-ctx")) fillMine(); }, 400); };
  const offs = typeof kernel.on === "function" ? [kernel.on("pkg.status", moved), kernel.on("pkg.update", moved)] : [];
  const tick = setInterval(async () => {
    if (st.tab !== "browse" || container.querySelector(".hb-sheet")) return;
    const live = [...prog.entries()].filter(([, p]) => p && p.active && !p.complete);
    if (!live.length) return;
    for (const [k] of live) await progress(k.split("\n"), true);
    paint();
  }, 2500);
  paint();
  return () => { clearInterval(tick); if (moreIO) moreIO.disconnect(); document.removeEventListener("keydown", onKey); if (typeof off === "function") off(); for (const f of offs) if (typeof f === "function") f(); clearTimeout(ut); };
});
