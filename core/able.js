// core/able.js — what can be done with this. Given any path, of any program, at any depth, it answers what the thing is,
// what may be done with it, what each of those needs, and what I would most likely choose. Nobody has to declare anything:
// it is inferred on this device from what this device has seen, and it is never sent anywhere.
//   done    every call that changed something: which op, the shape of what it was given, on what kind of path
//   data    bodies of the same shape nearby (siblings, children): which fields, which kinds, which values
//   signed  the versions people signed at the path
//   heard   events that happened, for a promise that acts each time
// A screen, an agent or a program asks able.at and only has to let somebody choose. What is chosen is a `does` of a matter
// (core/matter.js): put it to a round table, or sign it alone.
(function __lt_core_able() {
  const PUB = /^[0-9a-f]{64}$/i, OP = /^[A-Za-z][\w-]{0,47}\.[A-Za-z]\w{0,47}$/, HALF = 14 * 864e5, OPS = 300, KEYS = 16, VALS = 12, EVS = 100, READ = 20;
  const QUIET = new Set(["able", "shell", "trend", "like", "sense", "net", "lang", "parts", "place", "notify", "gate", "local", "log", "activity", "mi", "cli", "ops"]);
  const LOOK = /^(get|list|read|info|status|stats|find|search|near|of|top|query|is|has|can|many|view|open|show|scan|standing|places|feed|match)/i;
  const SECRET = /pin$|^pin|pass|secret|seed|priv|token|mnemonic|answer|^q[123]$|cvv|card/i;
  const EV_OFF = new Set(["svc", "config", "identity", "peer", "port", "able", "kb", "geo.pos", "net"]);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), segsOf = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map(String).filter(Boolean);
  const isPath = (v) => (Array.isArray(v) && v.length > 1 && v.every((x) => typeof x === "string" && x && !x.includes("/"))) || (typeof v === "string" && /^\/?[\w@.~-]+([\/\n][^\s\/\n]+)+$/.test(v) && !/^https?:/.test(v));
  const canon = (v) => { try { return JSON.stringify(v); } catch { return ""; } };
  /** The kind of a path: names of people, times and numbers fall away, so what is learned on one holds for its like. */
  const kindSeg = (s) => (PUB.test(s) ? "*pub" : /@/.test(s) ? "*tid" : /^\d{14}-/.test(s) || /^[0-9a-f]{16,}$/i.test(s) || /^r\d_\d+_\d+$/.test(s) ? "*id" : /\d/.test(s) ? s.replace(/\d+/g, "#") : s);
  const patternOf = (p) => segsOf(p).map(kindSeg);
  function alike(a, b) {
    const n = Math.max(a.length, b.length); if (!n) return 0; let i = 0, j = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.min(1, (i + j) / n);
  }
  function typeOf(v, key) {
    if (typeof v === "boolean") return "bool"; if (typeof v === "number") return v > 1e12 && v < 1e13 ? "time" : "num";
    if (typeof v === "string") return PUB.test(v) ? (/hash|meta|sha/i.test(key || "") ? "hash" : "person") : isPath(v) ? "path" : /^\d{4}-\d\d-\d\dT/.test(v) ? "time" : "text";
    if (isPath(v)) return "path"; const o = obj(v); return o.lat != null && o.lng != null ? "place" : Array.isArray(v) ? "list" : "object";
  }
  const S = new WeakMap();
  function st(k) { let s = S.get(k); if (!s) { s = { ops: new Map(), evs: new Map(), t: 0, ready: null }; S.set(k, s); } return s; }
  const fade = (x, now) => x.s * 0.5 ** (Math.max(0, now - x.t) / HALF);
  const bump = (m, key, by, now, max, extra) => { const x = m.get(key) || { s: 0, t: now }; x.s = fade(x, now) + by; x.t = now; if (extra) Object.assign(x, extra); m.set(key, x); if (m.size > max) { let lo = null, v = Infinity; for (const [q, y] of m) { const f = q === key ? Infinity : fade(y, now); if (f < v) { v = f; lo = q; } } m.delete(lo); } return x; };

  const pack = (s) => ({ v: 1, ops: [...s.ops].map(([op, o]) => [op, o.s, o.t, [...o.by].map(([q, f]) => [q, f.type, [...f.vals].map(([c, x]) => [c, +x.s.toFixed(3), x.t])]), [...o.at].map(([q, x]) => [q, +x.s.toFixed(3), x.t])]), evs: [...s.evs].map(([e, x]) => [e, +x.s.toFixed(3), x.t, x.keys]) });
  async function load(k) {
    const s = st(k), d = k.local ? await k.local.get(["able"]).catch(() => null) : null; if (!d || d.v !== 1) return;
    for (const [op, x, t, by, at] of d.ops || []) if (!s.ops.has(op)) s.ops.set(op, { s: x, t, by: new Map((by || []).map(([q, type, vals]) => [q, { type, vals: new Map((vals || []).map(([c, a, b]) => [c, { s: a, t: b }])) }])), at: new Map((at || []).map(([q, a, b]) => [q, { s: a, t: b }])) });
    for (const [e, x, t, keys] of d.evs || []) if (!s.evs.has(e)) s.evs.set(e, { s: x, t, keys });
  }
  function save(k) { const s = st(k); if (s.t || !k.local) return; s.t = setTimeout(() => { s.t = 0; k.local.set(["able"], pack(s)).catch(() => {}); }, 2000); if (s.t && s.t.unref) s.t.unref(); }

  /** One call went by. Costs a few map writes, keeps shapes and short values, never anything that looks secret. */
  function saw(k, op, params) {
    if (!OP.test(op)) return; const [ns, m] = op.split("."); if (QUIET.has(ns) || LOOK.test(m) || (k._methodReadOnly && k._methodReadOnly(ns, m))) return;
    const s = st(k), now = Date.now(), o = s.ops.get(op) || { s: 0, t: now, by: new Map(), at: new Map() }; o.s = fade(o, now) + 1; o.t = now; s.ops.set(op, o);
    const list = params == null ? [] : Array.isArray(params) ? (params.length === 1 && params[0] && typeof params[0] === "object" && !Array.isArray(params[0]) ? Object.entries(params[0]) : params.slice(0, 6).map((v, i) => [String(i), v])) : typeof params === "object" ? Object.entries(params) : [["0", params]];
    for (const [q, v] of list.slice(0, KEYS)) {
      if (q[0] === "_" || v === undefined || v === null || typeof v === "function") continue; const type = SECRET.test(q) ? "secret" : typeOf(v, q), f = o.by.get(q) || { type, vals: new Map() }; f.type = type; o.by.set(q, f);
      if (type === "path") bump(o.at, patternOf(v).join("/"), 1, now, 24);
      if (type !== "secret") { const c = canon(v); if (c && c.length <= 160) bump(f.vals, c, 1, now, VALS); }
    }
    if (s.ops.size > OPS) { let lo = null, v = Infinity; for (const [q, x] of s.ops) { const f = q === op ? Infinity : fade(x, now); if (f < v) { v = f; lo = q; } } s.ops.delete(lo); }
    save(k);
  }
  function heard(k, ev, data) { const e = String(ev || ""); if (!e || EV_OFF.has(e) || e.startsWith("svc.")) return; const s = st(k), now = Date.now(), was = s.evs.get(e); if (was && now - was.t < 250) return; bump(s.evs, e, 1, now, EVS, { keys: Object.keys(obj(data)).filter((q) => !SECRET.test(q)).slice(0, 12) }); save(k); }

  /** Fields of bodies that are alike: what kind each is, and what it has been. */
  function fieldsOf(bodies) {
    const F = new Map(); const walk = (v, pre, d) => { for (const [q, x] of Object.entries(obj(v)).slice(0, 40)) { if (x == null || q === "v" || SECRET.test(q)) continue; const key = pre + q, t = typeOf(x, q); if (t === "object" && d < 2) { walk(x, key + ".", d + 1); continue; } const f = F.get(key) || { k: key, n: 0, types: {}, vals: new Map() }; f.n++; f.types[t] = (f.types[t] || 0) + 1; const c = canon(x); if (c.length <= 160) f.vals.set(c, (f.vals.get(c) || 0) + 1); F.set(key, f); } };
    for (const b of bodies) walk(b, "", 0);
    return [...F.values()].map((f) => { let t = Object.entries(f.types).sort((a, b) => b[1] - a[1])[0][0]; const vals = [...f.vals].sort((a, b) => b[1] - a[1]).map(([c]) => JSON.parse(c)); if (t === "text" && f.n >= 3 && vals.length <= Math.max(1, Math.min(8, f.n / 1.5))) t = "pick"; const o = { k: f.k, t, n: f.n, opts: vals.slice(0, 8) }; if (t === "num") { o.min = Math.min(...vals); o.max = Math.max(...vals); } return o; }).sort((a, b) => b.n - a.n).slice(0, 24);
  }
  const json = async (k, p) => { const b = await k.db.resolve(p).catch(() => undefined); if (!b || b.length > 65536) return null; try { const j = JSON.parse(LT.U.text(b)); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; } };
  const kids = async (k, p) => ((await k.ledger.childrenOf(p).catch(() => [])) || []).filter((x) => x && x[0] !== ".");

  // ---- what a person sees instead of a path: a name, a picture, whose it is, and how to tell it from its double ----
  const T = (en, tw, cn) => (window.LT.Lang && LT.Lang.t ? LT.Lang.t(en, tw, cn) : en);
  // Words programs use for their own acts and fields; a language pack or the program's own hint goes before them.
  const WORDS = { on: ["On", "開關", "开关"], off: ["Off", "關", "关"], open: ["Open", "打開", "打开"], close: ["Close", "關上", "关上"], start: ["Start", "開始", "开始"], stop: ["Stop", "停止", "停止"], turn: ["Turn", "調校", "调校"], dim: ["Dim", "調暗", "调暗"], set: ["Set", "設定", "设置"], level: ["Level", "程度", "程度"], to: ["To", "至", "至"], lock: ["Lock", "上鎖", "上锁"], unlock: ["Unlock", "開鎖", "开锁"], add: ["Add", "加入", "加入"], remove: ["Remove", "移除", "移除"], send: ["Send", "送出", "发送"], move: ["Move", "移動", "移动"], play: ["Play", "播放", "播放"], pause: ["Pause", "暫停", "暂停"], mode: ["Mode", "模式", "模式"], scene: ["Scene", "情景", "情景"], name: ["Name", "名稱", "名称"], title: ["Title", "標題", "标题"], text: ["Text", "內容", "内容"], price: ["Price", "價錢", "价钱"], color: ["Colour", "顏色", "颜色"], colour: ["Colour", "顏色", "颜色"], temp: ["Temperature", "溫度", "温度"], temperature: ["Temperature", "溫度", "温度"], speed: ["Speed", "速度", "速度"], volume: ["Volume", "音量", "音量"], room: ["Room", "房間", "房间"], zone: ["Zone", "區", "区"], door: ["Door", "門", "门"], light: ["Light", "燈", "灯"], time: ["Time", "時間", "时间"], count: ["Count", "數量", "数量"], amount: ["Amount", "數量", "数量"], size: ["Size", "大小", "大小"], who: ["Who", "誰", "谁"], note: ["Note", "備註", "备注"], state: ["State", "狀態", "状态"], status: ["State", "狀態", "状态"], grant: ["Give a key", "給鑰匙", "给钥匙"], revoke: ["Take back a key", "收回鑰匙", "收回钥匙"], link: ["Connect", "連繫", "联系"], delete: ["Delete", "刪除", "删除"], create: ["Create", "建立", "建立"], update: ["Update", "更新", "更新"], feed: ["Feed", "餵", "喂"], water: ["Water", "澆水", "浇水"], house: ["House", "屋", "屋"], lamp: ["Lamp", "燈", "灯"], kitchen: ["Kitchen", "廚房", "厨房"], bedroom: ["Bedroom", "睡房", "卧室"], living: ["Living room", "客廳", "客厅"], garden: ["Garden", "花園", "花园"], window: ["Window", "窗", "窗"], fridge: ["Fridge", "雪櫃", "冰箱"], oven: ["Oven", "焗爐", "烤箱"], robot: ["Robot", "機械人", "机器人"], camera: ["Camera", "鏡頭", "摄像头"], car: ["Car", "車", "车"], bed: ["Bed", "床", "床"], floor: ["Floor", "樓層", "楼层"], valve: ["Valve", "閥門", "阀门"], boiler: ["Boiler", "鍋爐", "锅炉"], station: ["Station", "站", "站"], air: ["Air", "空氣", "空气"], heat: ["Heat", "暖氣", "暖气"], music: ["Music", "音樂", "音乐"], photo: ["Photo", "相片", "照片"], book: ["Book", "書", "书"], game: ["Game", "遊戲", "游戏"], map: ["Map", "地圖", "地图"], shop: ["Shop", "商店", "商店"], street: ["Street", "街", "街"], school: ["School", "學校", "学校"], city: ["City", "城市", "城市"], park: ["Park", "公園", "公园"], office: ["Office", "辦公室", "办公室"], bike: ["Bike", "單車", "自行车"], tool: ["Tool", "工具", "工具"], version: ["Version", "版本", "版本"] };
  // A picture for what has none of its own: from its kind, its name, or what it is in.
  const PICS = [[/lamp|light|bulb|燈|灯/, "💡"], [/door|gate|門|门/, "🚪"], [/fridge|freezer|雪櫃|冰箱/, "🧊"], [/window|窗/, "🪟"], [/lock|鎖|锁/, "🔒"], [/key|匙/, "🔑"], [/robot|機械人|机器人/, "🤖"], [/camera|photo|image|相|照片|鏡頭/, "📷"], [/bike|bicycle|cycle|單車|自行车|自行車/, "🚲"], [/car\b|^car|vehicle|rover|車|车/, "🚗"], [/boiler|valve|pump|heat|鍋爐|锅炉|暖/, "🔥"], [/water|水/, "💧"], [/plant|garden|tree|花|樹|树|植物/, "🌱"], [/air|fan|oxygen|氣|气|氧/, "💨"], [/bed|sleep|床/, "🛏️"], [/oven|kitchen|food|cook|飯|饭|食/, "🍚"], [/music|song|audio|音/, "🎵"], [/video|movie|film|影片|視頻|视频/, "🎬"], [/book|library|書|书/, "📖"], [/game|play|遊戲|游戏/, "🎮"], [/shop|market|offer|goods|店|商|供/, "🛍️"], [/map|place|city|town|landmark|country|earth|地|城|國|国/, "📍"], [/station|space|ship|rocket|太空|站/, "🚀"], [/school|class|學|学/, "🏫"], [/house|home|room|屋|家|房/, "🏠"], [/topic|talk|chat|post|話|话/, "💬"], [/money|pay|bond|錢|钱|付/, "🪙"], [/doc|note|text|file|文|筆記|笔记/, "📄"], [/dog|cat|pet|狗|貓|猫|寵|宠/, "🐾"], [/sensor|meter|temp|溫|温/, "🌡️"], [/screen|tv|display|電視|电视/, "📺"]];
  const pic = (...w) => { for (const x of w) { const s = String(x || "").toLowerCase(); if (s) for (const [re, e] of PICS) if (re.test(s)) return e; } return ""; };
  const word = (s) => { const raw = String(s || "").split(".").pop(), w = WORDS[raw.toLowerCase()] || WORDS[raw.toLowerCase().replace(/s$/, "")], nd = /^([a-zA-Z]{2,})[-_ ]?(\d{1,4})$/.exec(raw); if (w) return T(...w); if (nd && WORDS[nd[1].toLowerCase()]) return T(...WORDS[nd[1].toLowerCase()]) + " " + nd[2]; const l = raw.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim(), g = T(l); return g && g !== l ? g : l.split(" ").map((x) => (WORDS[x.toLowerCase()] ? T(...WORDS[x.toLowerCase()]) : x)).join(" "); };
  const ROOTS = { hub: ["Hub", "Hub", "Hub"], market: ["Market", "市集", "市集"], topic: ["The square", "廣場", "广场"], contact: ["Contacts", "聯絡人", "联系人"], profile: ["Profiles", "個人", "个人"], activity: ["Private", "私人", "私人"], key: ["Keys", "鑰匙", "钥匙"], home: ["Home", "家", "家"] };
  const inLang = (v) => { if (typeof v === "string") return v; const o = obj(v), c = String((window.LT.Lang && LT.Lang.code && LT.Lang.code()) || "en").toLowerCase(); return String(o[c] || Object.entries(o).find(([q]) => q.toLowerCase() === c)?.[1] || o[c.split("-")[0]] || o.en || Object.values(o).find((x) => typeof x === "string") || ""); };
  const person = async (k, pub) => (pub === k.id.pubHex ? T("Me", "我", "我") : String(((await k.trust.peerInfo(pub).catch(() => null)) || {}).traceid || "").split("@")[0] || pub.slice(0, 8));
  async function nameOf(k, p) {
    const s = segsOf(p), leaf = s[s.length - 1] || ""; if (!s.length) return ""; const m = obj(await k.db.meta(s).catch(() => null)); if (m.name || m.title) { const n = inLang(m.name || m.title), a = window.LT.appName ? window.LT.appName(n) : n; if (m.kind !== "map-name") return a || n; }
    if (m.kind === "map-name") { const j = await json(k, s), n = j && inLang(j.name); if (n) return n; }
    if (s.length === 1 && ROOTS[leaf]) return T(...ROOTS[leaf]); if (PUB.test(leaf)) return person(k, leaf); if (/@/.test(leaf)) return leaf.split("@")[0];
    return word(leaf.replace(/^ne-/, "").replace(/-[0-9a-f]{6,}$/, "").replace(/\.\w{1,5}$/, "")) || leaf;
  }
  const plain = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s\u200b-\u200f._\-·]+/g, "").replace(/0/g, "o").replace(/[1|]/g, "l");
  const cards = new WeakMap();
  async function card(k, p) {
    const o = typeof p === "string" || Array.isArray(p) ? { path: p } : obj(p), path = segsOf(o.path), key = path.join("\n") + "\0" + (o.full ? 1 : 0) + "\0" + ((window.LT.Lang && LT.Lang.code && LT.Lang.code()) || ""), C = cards.get(k) || new Map(), hit = C.get(key); if (!path.length) return null; if (hit && Date.now() - hit.t < 8000) return hit.v; cards.set(k, C);
    const R = { path, name: await nameOf(k, path), icon: null, app: null, kind: "", crumbs: [] };
    for (let i = path.length; i > 0 && !R.icon; i--) { const q = path.slice(0, i), ic = k._svc.has("pkg") ? await k.call("pkg.icon", { path: q }).catch(() => null) : null; if (ic) { R.icon = ic; R.app = { path: q, name: await nameOf(k, q), icon: ic }; } }
    // a file wears the face of what opens it
    if (!(R.app && R.app.path.length === path.length) && window.LT.Node && LT.Node.leafExt(path) && k.resolveOpener) { const op = await k.resolveOpener(path).catch(() => null), ic = op && k._svc.has("pkg") ? await k.call("pkg.icon", { path: op }).catch(() => null) : null; if (ic) { R.opener = { path: op, name: await nameOf(k, op), icon: ic }; R.icon = ic; } }
    for (let i = 1; i < path.length; i++) if (!PUB.test(path[i - 1])) R.crumbs.push({ path: path.slice(0, i), name: await nameOf(k, path.slice(0, i)) });
    R.kind = String(obj(await k.db.meta(path).catch(() => null)).kind || ""); if (!R.icon) R.pic = pic(R.kind, R.name, path[path.length - 1], ...path.slice(1, -1).reverse());
    if (o.full) {
      const s = k._svc.has("about") ? await k.call("about.standing", { path }).catch(() => null) : null, best = await k.trust.best(path).catch(() => null), vs = ((s && s.versions) || []).filter((v) => v.hash), v = vs.find((x) => best && x.hash === best.hash) || vs[0];
      const own = k.trust.pathAuthor ? k.trust.pathAuthor(path) : null, by = own || (v && v.author) || ""; R.signed = v ? { all: v.heads, mine: v.trustHeads, settled: !!(best && best.settled) || !!v.settled, me: !!(best && best.mine) } : { all: 0, mine: 0, settled: false, me: false };
      R.by = by ? { pub: by, name: await person(k, by), me: by === k.id.pubHex, tags: by === k.id.pubHex ? [] : [...((await k.trust.tagsOf(by).catch(() => [])) || [])].filter((t) => !/^(g-|p:)/.test(t)) } : null;
      // its double: the same name on another path, beside it or among the programs
      const me = plain(R.name), near = [...(path.length > 1 ? (await kids(k, path.slice(0, -1))).slice(0, 200).map((x) => [...path.slice(0, -1), x]) : []), ...(path[0] === "hub" ? (await kids(k, ["hub"])).slice(0, 300).map((x) => ["hub", x]) : [])], done = new Set([path.join("\n")]); R.same = [];
      for (const q of near) { const id = q.join("\n"); if (done.has(id) || R.same.length > 4) continue; done.add(id); let n = await nameOf(k, q); if (!(await k.trust.best(q).catch(() => null))) { const c = (await k.ledger.at(q).catch(() => [])).filter((x) => x.hash && x.meta).sort((a, b) => b.ts - a.ts)[0], m = c && obj(await k.blobs.getJSON(c.meta).catch(() => null)); if (m && m.name) n = inLang(m.name); } if (me && plain(n) === me) { const t = await k.call("about.standing", { path: q }).catch(() => null), w = ((t && t.versions) || [])[0]; R.same.push({ path: q, name: n, all: w ? w.heads : 0, mine: w ? w.trustHeads : 0 }); } }
      const sc = await k.trust.pathTagsFor(path).catch(() => null); R.tags = [...new Set(((sc && sc.tags) || []).map((t) => t.tag).filter((t) => t && !/^(g-|p:|everyone|self)/.test(t)))];
    }
    C.set(key, { t: Date.now(), v: R }); if (C.size > 400) C.delete(C.keys().next().value); return R;
  }
  /** A `does` in words: who does it, what, with what. The raw op stays beside it for whoever looks. */
  async function tell(k, p) {
    const d = obj(obj(p).does || p), [ns, m] = String(d.op || "").split("."), q = obj(d.params), list = Array.isArray(d.params) ? d.params : null, G = window.LT.Gate, path = segsOf(q.path), args = []; let app = null, text = "";
    const say = async (v) => { if (typeof v === "boolean") return v ? T("On", "開", "开") : T("Off", "關", "关"); if (isPath(v)) return nameOf(k, v); if (typeof v === "string" && PUB.test(v)) return person(k, v); if (v && typeof v === "object") return v.lat != null ? v.label || (+v.lat).toFixed(2) + ", " + (+v.lng).toFixed(2) : Object.values(v).filter((x) => typeof x !== "object").join(" "); const n = typeof v === "string" && /^\$\w+$/.test(v) ? word(v.slice(1)) : v; return typeof n === "string" && /^[a-zA-Z]{2,}[-_ ]?\d{0,4}$/.test(n) ? word(n) : String(n); };
    if (path.length) app = await card(k, path); else { const ow = G && G.svcOwner ? G.svcOwner(k, ns) : null; if (ow && ow.path) app = await card(k, ow.path); }
    // a program nobody can name is known by the thing it is asked about
    const at = segsOf(obj(p).at); if (!app && at.length) app = await card(k, at);
    if (d.op === "db.set") { const meta = q.meta ? obj(await k.blobs.getJSON(q.meta).catch(() => null)) : {}; text = q.hash ? T("Use this version", "用這一版", "用这一版") : T("Remove", "移除", "移除"); if (q.hash) args.push({ k: "", v: String(meta.version || String(q.hash).slice(0, 6)) }); }
    else if (d.op === "db.put") { text = T("Change", "改", "改"); for (const [a, b] of Object.entries(obj(q.set))) args.push({ k: word(a), v: await say(b) }); }
    else { const h = obj((k._docs.get(ns) || {})[m]).hint; text = WORDS[String(m).toLowerCase()] ? word(m) : h ? T(String(h).split(/[{(:—]/)[0].trim().slice(0, 50)) : word(m); for (const [a, b] of list ? list.map((x) => ["", x]) : Object.entries(q)) if (a !== "path" && a !== "meta" && b !== "" && b != null) args.push({ k: a ? word(a) : "", v: await say(b) }); }
    for (const x of args) if (x.k && x.v.startsWith(x.k)) x.k = ""; // "room room 3" is said once
    return { text, args, app: app && { path: app.path, name: app.name, icon: app.icon, pic: app.pic }, service: app ? "" : word(ns), how: d.how || "once", on: d.on ? word(d.on) : "", op: d.op || "" };
  }

  async function at(k, p) {
    const s = st(k); await s.ready; const o = typeof p === "string" || Array.isArray(p) ? { path: p } : obj(p), path = segsOf(o.path), q = String(o.q || "").trim().toLowerCase(), limit = Math.max(1, Math.min(60, Number(o.limit) || 12)), now = Date.now(), guest = !!o._guest; if (!path.length) return { path, what: null, fields: [], acts: [], next: [], events: [] };
    const pat = patternOf(path), par = path.slice(0, -1);
    // what it is: its own word, or that of the nearest thing it is in
    let what = { kind: "", name: path[path.length - 1], of: null }; for (let i = path.length; i > 0; i--) { const m = obj(await k.db.meta(path.slice(0, i)).catch(() => null)); if (!m.kind && !m.name) continue; if (i === path.length) { what.kind = m.kind || ""; what.name = m.name || what.name; } what.of = { path: path.slice(0, i), kind: m.kind || "", name: m.name || path[i - 1] }; break; }
    // the same kind of thing beside it, and what is under it
    const [sib, sub, own] = await Promise.all([par.length ? kids(k, par) : [], kids(k, path), json(k, path)]), like = sib.filter((x) => x !== path[path.length - 1] && kindSeg(x) === kindSeg(path[path.length - 1])).slice(0, READ);
    const near = (like.length ? like : sib.filter((x) => x !== path[path.length - 1]).slice(0, READ)).map((x) => [...par, x]), bodies = (await Promise.all(near.map((x) => json(k, x)))).filter(Boolean); if (own) bodies.unshift(own); const fields = own || !sub.length ? fieldsOf(bodies) : [];
    const acts = [], add = (a) => { if (!q || (a.op + " " + a.label + " " + canon(a.params)).toLowerCase().includes(q)) acts.push(a); };
    // names on every level, so a word that used to mean a neighbour now means this one
    const level = new Map(); for (let i = path.length - 1; i > 0 && i > path.length - 5; i--) for (const x of i === path.length - 1 ? sib : await kids(k, path.slice(0, i))) if (!level.has(x)) level.set(x, path[i]);
    // what has been done to its like, and what the program it belongs to can do
    const G = window.LT.Gate, seen = new Set(), os = (ns) => !!(G && G.isOsNamespace && G.isOsNamespace(ns));
    const offer = (op, x) => {
      const [ns, m] = op.split("."), api = k._svc && k._svc.get(ns); if (!api || typeof api[m] !== "function") return; seen.add(op);
      const d = obj((k._docs.get(ns) || {})[m]), owner = G && G.svcOwner ? G.svcOwner(k, ns) : null, home = owner && owner.path ? segsOf(owner.path) : null; let fit = 0;
      if (x) for (const [pt, y] of x.at) fit = Math.max(fit, alike(pat, pt.split("/")) * Math.min(1, 0.5 + fade(y, now) / 4));
      if (home && home.every((g, i) => path[i] === g)) fit = Math.max(fit, 0.9); if (!os(ns) && path.includes(ns)) fit = Math.max(fit, 0.7);
      const params = {}, takes = []; for (const [key, f] of x ? x.by : []) {
        const vs = [...f.vals].sort((a, b) => fade(b[1], now) - fade(a[1], now)).map(([c]) => { try { return JSON.parse(c); } catch { return undefined; } }).filter((v) => v !== undefined); let v;
        if (f.type === "path") { const l = vs.find((y) => alike(pat, patternOf(y)) > 0.5); v = l !== undefined ? (Array.isArray(l) ? path : "/" + path.join("/")) : vs[0]; }
        else { const h = vs.find((y) => typeof y === "string" && level.has(y)); if (h !== undefined) { v = level.get(h); fit = Math.max(fit, 0.95); } else v = vs[0]; }
        if (!guest && v !== undefined) params[key] = v; takes.push(Object.assign({ k: key, t: f.type === "text" && vs.length > 1 && vs.length < 9 ? "pick" : f.type }, guest ? {} : { v, opts: vs.slice(0, 8) }));
      }
      if (fit < 0.34 && !(q && !os(ns))) return; const use = x ? Math.min(1, fade(x, now) / 6) : 0;
      for (const t of takes) t.name = word(t.k);
      add({ op, label: WORDS[m.toLowerCase()] ? word(m) : d.hint ? T(String(d.hint).split(/[{(:—]/)[0].trim().slice(0, 60)) : word(m), app: home, how: "once", hows: ["once", "each"], params, takes, score: +(fit * (0.45 + 0.55 * use)).toFixed(3), why: x ? "done" : "able" });
    };
    for (const [op, x] of s.ops) offer(op, x); for (const [ns, api] of k._svc || []) if (!QUIET.has(ns) && !os(ns)) for (const m of Object.keys(api || {})) if (typeof api[m] === "function" && m[0] !== "_" && !LOOK.test(m) && !seen.has(ns + "." + m) && !(k._methodReadOnly && k._methodReadOnly(ns, m))) offer(ns + "." + m, null);
    // its own data: any field may be put to another value
    if (own) for (const f of fields.filter((y) => /^(bool|num|pick|person|time|place|text)$/.test(y.t)).slice(0, 12)) { const cur = f.k.split(".").reduce((a, b) => (a == null ? a : a[b]), own), v = f.t === "bool" ? !cur : (f.opts || []).find((y) => canon(y) !== canon(cur)); add({ op: "db.put", label: word(f.k), field: f.k, how: "once", hows: ["once", "each"], params: { path, set: v === undefined ? {} : { [f.k]: v } }, takes: [Object.assign({}, f, { k: "set." + f.k, name: word(f.k), v, cur })], score: +(0.5 + (f.t === "bool" ? 0.15 : 0) + Math.min(0.1, f.n / 100)).toFixed(3), why: "data" }); }
    // the versions people signed here; and nothing at all
    const ins = await k.db.inspect(path).catch(() => null), best = ins && ins.best, by = new Map(); for (const c of (ins && ins.claims) || []) if (c.hash) { const y = by.get(c.hash) || { n: 0, ts: 0, meta: "" }; y.n++; if (c.ts >= y.ts) { y.ts = c.ts; if (c.meta) y.meta = c.meta; } by.set(c.hash, y); }
    for (const [hash, y] of [...by].sort((a, b) => b[1].n - a[1].n || b[1].ts - a[1].ts).slice(0, 6)) { const m = obj(y.meta ? await k.blobs.getJSON(y.meta).catch(() => null) : null), cur = best && best.hash === hash; if (cur && by.size === 1) continue; add({ op: "db.set", label: String(m.version || m.name || hash.slice(0, 8)), how: "keep", hows: ["keep", "once"], params: { path, hash, meta: y.meta }, takes: [], votes: y.n, current: !!cur, ts: y.ts, score: +(cur ? 0.3 : 0.55 + Math.min(0.2, y.n / 20)).toFixed(3), why: "signed" }); }
    if (by.size) add({ op: "db.set", label: "", how: "keep", hows: ["keep"], params: { path, hash: "" }, takes: [], none: true, score: 0.12, why: "signed" });
    acts.sort((a, b) => b.score - a.score);
    return { path, pattern: pat.join("/"), what, fields: guest ? fields.map(({ opts, ...f }) => f) : fields, acts: acts.slice(0, limit), next: sub.slice(0, 60).map((x) => ({ name: x, path: [...path, x] })), events: [...s.evs].sort((a, b) => fade(b[1], now) - fade(a[1], now)).slice(0, 12).map(([on, e]) => ({ on, keys: e.keys || [] })) };
  }

  function mount(k) {
    const s = st(k); s.ready = load(k).catch(() => {}); k._able = { saw: (op, p) => { try { saw(k, op, p); } catch {} }, heard: (e, d) => { try { heard(k, e, d); } catch {} } };
    if (k.on) k.on("identity", () => S.delete(k));
    k.svc("able", { at: (p) => at(k, p), card: (p) => card(k, p), cards: async (p) => { const l = (obj(p).paths || []).slice(0, 48), out = []; for (const x of l) out.push(await card(k, { path: x }).catch(() => null)); return out; }, tell: (p) => tell(k, p), forget: async (op) => { if (op) s.ops.delete(String(op)); else { s.ops.clear(); s.evs.clear(); } if (k.local) await k.local.set(["able"], pack(s)); return true; } }, {
      _hint: "what can be done with any path, inferred on this device: what it is, its fields, acts ready to be a matter's `does`, likeliest first",
      at: { hint: "what this is and what can be done {path, q?, limit?} → {what, fields, acts:[{op, label, how, hows, params, takes, score, why}], next, events}", sig: "<json>", readOnly: true },
      card: { hint: "what a person sees instead of a path {path, full?} → {name, icon, app, opener?, crumbs; full: signed{all,mine,settled}, by, same[] (its doubles), tags}", sig: "<json>", readOnly: true },
      cards: { hint: "the same for many {paths}", sig: "<json>", readOnly: true },
      tell: { hint: "a does in words {does} → {text, args, app, how, on, op}", sig: "<json>", readOnly: true },
      forget: { hint: "forget what was learned here {op?}", sig: "[op]" },
    });
  }
  window.LT = Object.assign(window.LT || {}, { Able: { mount, patternOf, alike, typeOf, fieldsOf } });
  if (window.LT && LT.registerSource) LT.registerSource("core/able.js", __lt_core_able);
})();
