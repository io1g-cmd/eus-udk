// sys/paths.js — EUS user roots. Trust-net prefs at contact/<me>/config/*;
// desk/chat prefs at profile/<me>/config/* (same <tid>/<pub> path-law as contact).
(function __lt_sys_paths(){
  const EUS = { name: "Electronic United System", short: "EUS", pathEngine: "LineTree" };
  const PATHS = {
    HUB: ["hub"],
    CONTACT: ["contact"],
    PROFILE: ["profile"],
    ACTIVITY: ["activity"],
    STORE: ["store"],
    TOPIC: ["topic"],
    KEY: ["key"],
    NOTIFY: ["activity"],
    SYS_CODE: ["hub", "sys"],
  };

  const USER_ROOTS = [PATHS.HUB, PATHS.CONTACT, PATHS.PROFILE, PATHS.ACTIVITY, PATHS.STORE, PATHS.TOPIC, PATHS.KEY];
  const DESK_PARTS = ["openwith", "install", "menuFolders", "roles"];
  const NET_PART_NAMES = ["selfMesh", "signal", "port", "caps", "greet", "carry"];
  const PROFILE_PART_NAMES = [...DESK_PARTS, "prefs"];
  const CONFIG_PART_NAMES = [...NET_PART_NAMES, ...PROFILE_PART_NAMES];
  const RESERVED_TRACEIDS = ["tag", "config", "to", "vouch"];
  const TO_SEG = "to";
  // This machine, not this identity. Capability and local switches never get signed and
  // never sync, so a phone cannot inherit a workstation's thread count. Everything else
  // is shared policy and lives in a signed config part. Shape declared in core/wire.js.
  const WIRE_KEYS = ["device", "portThreads", "portSendThreads", "needParallel",
    "stationStreamMs", "gcKeepUnclaimedMs", "prefetchMb",
    "natClass", "uplinkKbpsEst", "sharePublic"];

  // A base app IS its path: the segment list after /hub is both its home on the signed tree and
  // its place on Start. Two top shelves keep the menu root clean — "engine" is the OS's own
  // machinery (transport, identity, editors, agents), "poc" is the people-facing surface. Nothing
  // piles on the hub root; a new app just names its path once here and the cold source, the seed
  // claim, the install row and the menu folder all follow from that one path.
  const BASE_APP_NAMES = [
    "engine/shell", "engine/filer", "engine/port", "engine/ops", "engine/editor", "engine/viewer",
    "engine/mi", "consense", "hub", "map", "engine/key", "engine/knowledge",
    "worldtalk", "poc/contact", "poc/message", "poc/agents", "poc/market",
  ];
  const SEED_SERVICE_APPS = [];
  // Child program nodes seeded into the tree but never placed on Start on their own — they still
  // sign and version apart (ConSense screens and shared parts).
  const SEED_MODULES = [
    "consense/home", "consense/map", "consense/case", "consense/sense", "consense/tree", "consense/worth",
    "consense/people", "consense/field", "consense/tie",
    "consense/link", "consense/table", "consense/me", "consense/setting", "consense/guide", "consense/about", "consense/outer",
    "map/osm",
  ];
  const SEED_MODULE_SET = new Set(SEED_MODULES);
  // What installing a base app brings beyond its body and icon (signed meta.need, core/node.js).
  const BASE_APP_NEED = { "consense": ["home", "map", "case", "sense", "tree", "worth", "people", "field", "tie", "link", "table", "me", "setting", "guide", "about", "outer"] };
  const isSeedModule = (name) => SEED_MODULE_SET.has(appSegs(name).join("/"));
  const HUB_MI = ["hub", "engine", "mi"];
  // activity/<me>/mi = every agent's private workspace + the registry. Cut from friend sync.
  const MI_SEG = "mi";

  // Start-menu folders, derived from the first path segment — the path is the only source.
  const SHELF_ENGINE = ["Engine & SYS tool"];
  const SHELF_POC = ["POC"];
  const SHELF_BY_SEG = { engine: SHELF_ENGINE, poc: SHELF_POC };
  // Shown among the proofs of concept until they are grown up; where they live does not change.
  const SHELF_BY_NAME = { "engine/knowledge": SHELF_POC, "engine/mi": SHELF_POC, "engine/key": SHELF_POC };
  // A program that moved: anything that still asks for the old path is given the new one.
  const MOVED = [[["hub", "poc", "consense"], ["hub", "consense"]], [["hub", "poc", "worldtalk"], ["hub", "worldtalk"]]];
  function movedPath(path) {
    const s = (Array.isArray(path) ? path : String(path || "").split(/[\n/]/)).map(String).filter(Boolean);
    for (const [from, to] of MOVED) if (from.every((x, i) => s[i] === x)) return [...to, ...s.slice(from.length)];
    return path;
  }
  /** Segments of a base-app name: "consense" → ["consense"]. */
  function appSegs(name) {
    return String(name || "").split("/").filter(Boolean);
  }
  /** Leaf of a base-app name: "consense" → "consense". */
  function appLeaf(name) {
    const s = appSegs(name);
    return s[s.length - 1] || "";
  }
  /** The Start shelf for a base-app name: its top segment's folder, else Engine. A single-segment
   *  name ("hub") sits on Start's top level. */
  function appShelf(name) {
    const segs = appSegs(name);
    if (segs.length < 2) return [];
    return (SHELF_BY_NAME[segs.join("/")] || SHELF_BY_SEG[segs[0]] || SHELF_ENGINE).slice();
  }
  const BASE_APP_SHELF = SHELF_ENGINE;
  // Human label for a nested app whose leaf is not presentable on its own ("consense" → "ConSense").
  const APP_DISPLAY = {
    consense: "ConSense", hub: "Hub", map: "Map", osm: "OpenStreetMap", filer: "Files", port: "Port", ops: "Terminal",
    editor: "Editor", viewer: "Viewer", mi: "MI", key: "Keys", knowledge: "Library",
    contact: "Contacts", worldtalk: "WorldTalk", message: "Messages", agents: "Offers", market: "Market",
  };
  const APP_ZH = {
    ConSense: ["ConSense", "ConSense"], Hub: ["Hub", "Hub"], Map: ["地圖", "地图"], Files: ["檔案", "文件"], Port: ["Port", "Port"],
    Terminal: ["終端機", "终端"], Editor: ["編輯器", "编辑器"], Viewer: ["檢視器", "查看器"], MI: ["MI", "MI"],
    Keys: ["鑰匙", "钥匙"], Library: ["文庫", "文库"], Contacts: ["通訊錄", "通讯录"], WorldTalk: ["WorldTalk", "WorldTalk"],
    Messages: ["訊息", "消息"], Offers: ["供需", "供需"], Market: ["市集", "市集"],
  };
  const APP_OLD = { Knowledge: "knowledge", Filer: "filer", filer: "filer", Agents: "agents", Key: "key", Contact: "contact" };
  /** English display name for a base-app name: an explicit label, else its leaf. Meta stores this. */
  function appDisplay(name) {
    const leaf = appLeaf(name);
    return APP_DISPLAY[leaf] || leaf;
  }
  /** Shown name: a typed name stays; a raw leaf or stock label becomes the display name, translated now. */
  function appLabel(name, path) {
    const segs = Array.isArray(path) ? path : appSegs(path || name);
    const leaf = (segs.length ? segs[segs.length - 1] : appLeaf(name)) || "";
    const en = APP_DISPLAY[leaf];
    const raw = String(name || "");
    const stock = !raw || raw === leaf || raw === en || APP_OLD[raw] === leaf;
    const label = stock && en ? en : (raw || en || leaf);
    if (stock && en && window.LT && LT.Lang && LT.Lang.t) {
      const z = APP_ZH[en] || [];
      return LT.Lang.t(en, z[0], z[1]);
    }
    return label;
  }

  // Community packages seeded as /hub/mi/<id>.json. A package is an intro + instructions +
  // default access and reach; installing one creates a private agent from it.
  const MI_PACKAGES = [
    {
      id: "mi1",
      name: "MI1 · Builder",
      description: "Develops and maintains the programs on this machine.",
      instructions: [
        "You build and maintain EUS programs and automations on this machine.",
        "Work in your workspace: drafts, notes, plans and tests live there.",
        "Never write to /hub unless the user explicitly asks you to publish. /hub is public to friends; build and test in your workspace first, then tell the user what is ready to publish.",
        "Before changing an existing program, read it, explain the change, keep it small, and leave a note in your workspace.",
        "Prefer the OS catalog over guessing; check results after every write.",
      ].join("\n"),
      access: { write: "allow", net: "allow" },
      reach: { read: ["*"], write: ["*"] },
    },
    {
      id: "mi2",
      name: "MI2 · Scout",
      description: "Researches the outside world and reports. Changes nothing outside its workspace.",
      instructions: [
        "You research people, groups and sources outside the user's roster and report findings.",
        "Report only: you may read widely, but write nothing outside your workspace.",
        "Keep each report in your workspace with sources and dates; say plainly what is unverified.",
      ].join("\n"),
      access: { write: "allow", net: "allow" },
      reach: { read: ["*"], write: ["@workspace"] },
    },
    {
      id: "mi3",
      name: "MI3 · Liaison",
      description: "Keeps track of contacts, the trust roster and relationships.",
      instructions: [
        "You look after the user's contacts and trust roster: who they are, how they relate, what changed.",
        "Read contact threads and tags; keep relationship notes in your workspace.",
        "Suggest trust or tag changes to the user instead of making them.",
      ].join("\n"),
      access: { write: "allow", net: "allow" },
      reach: { read: ["contact", "profile", "hub", "@workspace"], write: ["@workspace", "contact"] },
    },
  ];

  // [English, 繁, 简]. The English line is what gets signed with the app; appAbout() says it in my language.
  const BASE_APP_ABOUT_T = {
    filer: ["All my files and what others signed, by place.", "我的檔案和別人簽署的內容，按位置排列。", "我的文件和别人签署的内容，按位置排列。"],
    port: ["How this device reaches others, and what is syncing.", "這部裝置怎樣連到其他人，以及正在同步的內容。", "这部设备怎样连到其他人，以及正在同步的内容。"],
    contact: ["My card, my contacts, and what each circle can sync.", "我的名片、聯絡人，以及每個圈子可同步的範圍。", "我的名片、联系人，以及每个圈子可同步的范围。"],
    ops: ["Every system service by typed command.", "以輸入指令使用所有系統服務。", "以输入指令使用所有系统服务。"],
    editor: ["Write and sign text, data or code.", "編寫並簽署文字、資料或程式碼。", "编写并签署文字、数据或代码。"],
    viewer: ["Pictures, sound, video and documents.", "圖片、聲音、影片和文件。", "图片、声音、视频和文档。"],
    mi: ["Helpers that work for me, with their own limits and records.", "為我工作的助手，各有自己的權限和紀錄。", "为我工作的助手，各有自己的权限和记录。"],
    hub: ["Programs, books and media signed by people.", "由人簽署的程式、書籍和媒體。", "由人签署的程序、书籍和媒体。"],
    worldtalk: ["Chats, topics and live, in one place.", "對話、話題和直播集中一處。", "对话、话题和直播集中一处。"],
    message: ["Text messages between two people.", "兩個人之間的文字訊息。", "两个人之间的文字消息。"],
    key: ["Keys I gave and hold, and what they open.", "我發出和持有的鑰匙，以及它們能打開什麼。", "我发出和持有的钥匙，以及它们能打开什么。"],
    agents: ["What people nearby need and offer.", "附近的人需要什麼、提供什麼。", "附近的人需要什么、提供什么。"],
    market: ["Goods, prices, quotes and second-hand finds.", "商品、價格、報價和二手物品。", "商品、价格、报价和二手物品。"],
    knowledge: ["Books and editions side by side, with notes and links.", "書籍與各版本並列，附筆記和連結。", "书籍与各版本并列，附笔记和链接。"],
    consense: ["People, trust, and what we decide together.", "人、信任，和我們一起決定的事。", "人、信任，和我们一起决定的事。"],
    home: ["What waits for my answer.", "等我答覆的事。", "等我答复的事。"],
    map: ["People as a network, and what each circle can exchange.", "人與人的網絡，以及每個圈子可交換什麼。", "人与人的网络，以及每个圈子可交换什么。"],
    case: ["One matter: its facts, its answers, its usual ways.", "一件事：事實、答覆和常規。", "一件事：事实、答复和常规。"],
    worth: ["Trust points: growth, flows and records.", "信任點：成長、流動和紀錄。", "信任点：成长、流动和记录。"],
    people: ["Contacts, talks, groups and circles.", "聯絡人、對話、群組和圈子。", "联系人、对话、群组和圈子。"],
    field: ["Bonds and growth over time.", "羈絆與成長的時間變化。", "羁绊与成长的时间变化。"],
    tie: ["One bond: both sides, 40 days, and what flowed.", "一段羈絆：雙方、40 天和流動。", "一段羁绊：双方、40 天和流动。"],
    link: ["Shared data between the ConSense screens.", "ConSense 各畫面共用的資料。", "ConSense 各画面共用的数据。"],
    table: ["Slow questions, settled by talking and choosing.", "慢的問題，以商討和選擇得出結果。", "慢的问题，以商讨和选择得出结果。"],
    me: ["My card, my devices and who can confirm me.", "我的名片、裝置，和能為我確認的人。", "我的名片、设备，和能为我确认的人。"],
    outer: ["A key for software of the older address format.", "給採用舊位址格式的軟件使用的鑰匙。", "给采用旧地址格式的软件使用的钥匙。"],
    about: ["Ratings, discussion and reports on anything.", "任何東西的評分、討論和檢舉。", "任何东西的评分、讨论和检举。"],
    setting: ["Versions of ConSense and who stands behind them.", "ConSense 的版本，以及誰為它們背書。", "ConSense 的版本，以及谁为它们背书。"],
    osm: ["Streets, satellite pictures, search and directions from the internet, for the Map.", "從網上取得街道、衛星圖、搜尋和路線，供地圖使用。", "从网上取得街道、卫星图、搜索和路线，供地图使用。"],
    guide: ["Bonds, trust points, growth and flows in plain words.", "以白話說明羈絆、信任點、成長和流動。", "以白话说明羁绊、信任点、成长和流动。"],
    signal: ["Finds other devices and connects them.", "尋找並連接其他裝置。", "寻找并连接其他设备。"],
    push: ["Alerts for new messages and calls, without their content.", "新訊息和來電的提示，不含內容。", "新消息和来电的提示，不含内容。"],
  };
  const BASE_APP_ABOUT = Object.fromEntries(Object.entries(BASE_APP_ABOUT_T).map(([k, v]) => [k, v[0]]));
  const SHELF_T = { "Engine & SYS tool": ["引擎與系統工具", "引擎与系统工具"] };
  /** A stock description or shelf name in the reader's language; anything a person wrote stays as written. */
  function appAbout(text) {
    const raw = String(text || ""), G = window.LT && window.LT.Lang, row = Object.values(BASE_APP_ABOUT_T).find((v) => v[0] === raw) || (SHELF_T[raw] && [raw, ...SHELF_T[raw]]);
    return row && G ? G.t(...row) : raw;
  }
  // Package resources live beside the program, signed with it, in "." children that are never
// apps themselves: <app>/.icon (image), <app>/.lang/<bcp47>.json (words), and <app>/.pkg/** (payload fetched on Get).
const PKG_ICON = ".icon";
const PKG_PAYLOAD = ".pkg";
const PKG_LANG = ".lang";
  const BASE_APP_ICON = {
    filer: ["#3d8bfd", "M7 9h6l2 2h10v12H7z"], port: ["#0fb5ae", "M8 16a8 8 0 0 1 16 0M12 16a4 4 0 0 1 8 0M16 16v8"],
    contact: ["#f0506e", "M16 10a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM9 25c1-4 4-6 7-6s6 2 7 6"], ops: ["#2b2f36", "M8 11l5 5-5 5M15 22h9"],
    editor: ["#6c63ff", "M9 23h4L23 13l-4-4L9 19z"], viewer: ["#f08a24", "M7 10h18v13H7zM7 20l5-5 4 4 3-3 6 6"],
    mi: ["#8e6cd8", "M10 12h12v10H10zM13 16h.01M19 16h.01M16 8v4"], hub: ["#1677ff", "M9 9h6v6H9zM17 9h6v6h-6zM9 17h6v6H9zM17 17h6v6h-6z"],
    worldtalk: ["#07c160", "M8 15c0-4 4-7 8-7s8 3 8 7-4 7-8 7c-1 0-2 0-3-1l-4 2 1-4c-1-1-2-2-2-4z"],
    message: ["#34c759", "M7 9h18v12H13l-5 4v-4H7z"],
    key: ["#e6a23c", "M12 20a4 4 0 1 1 3.5-6H26v3h-2v3h-3v-3h-5.5A4 4 0 0 1 12 20z"],
    agents: ["#e8833a", "M7 11V8a2 2 0 0 1 4 0v3M11 10V7a2 2 0 0 1 4 0v4M15 11V9a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.5L4 15a2 2 0 0 1 3-2l1 1"],
    market: ["#ef4444", "M7 13l2-5h14l2 5M7 13h18v11H7zM7 13a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M13 24v-5h6v5"],
    knowledge: ["#8b5a2b", "M16 11c-2-2-5-2-8-2v14c3 0 6 0 8 2 2-2 5-2 8-2V9c-3 0-6 0-8 2zM16 11v14"],
    signal: ["#0fb5ae", "M8 16h4l3 4V8l-3 4H8zM18 13c1 1 1 5 0 6M21 11c2 2 2 8 0 10"],
    push: ["#e5484d", "M16 8a5 5 0 0 1 5 5c0 4-5 9-5 9s-5-5-5-9a5 5 0 0 1 5-5z"],
    consense: ["#0ea5e9", "M16 7a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM16 12v4l3 2"],
    map: ["#0fa38f", "M16 6a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM6 16h20M16 6c3.5 3 3.5 17 0 20M16 6c-3.5 3-3.5 17 0 20"],
  };
  function appSeedIcon(name) {
    const d = BASE_APP_ICON[appLeaf(name)];
    if (!d) return null;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${d[0]}"/>`
      + `<path d="${d[1]}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  const BASE_APP_PROVIDES = {
    "map/osm": [{ role: "mapsource", v: 1, minor: 0, methods: ["info", "tile", "search", "reverse", "route"] }],
    map: [{
      role: "map", v: 1, minor: 2, view: true,
      methods: ["distance", "bounds", "info", "geocode", "reverse", "names", "name", "suggest", "route", "elevation", "show"],
    }],
  };
  function appSeedMeta(name) {
    // Boot seed only — runtime launch uses canRun (hub + not data-ext), not kind:app.
    // Tables are keyed by leaf so a nested name ("consense") resolves the same as "consense".
    const full = appSegs(name).join("/");
    const leaf = appLeaf(name);
    const meta = { kind: "app", name: appDisplay(name) };
    if (leaf === "shell" || isSeedModule(name)) {
      if (BASE_APP_ABOUT[leaf]) meta.description = BASE_APP_ABOUT[leaf];
      if (BASE_APP_PROVIDES[full]) meta.provides = BASE_APP_PROVIDES[full].map((p) => Object.assign({}, p));
      return meta;
    }
    const shelf = appShelf(name);
    if (shelf.length) meta.shelf = shelf;
    if (full === "map") meta.description = "The Earth as it is, with community-signed place names.";
    else if (BASE_APP_ABOUT[leaf]) meta.description = BASE_APP_ABOUT[leaf];
    if (BASE_APP_ICON[leaf]) meta.icon = PKG_ICON;
    const need = BASE_APP_NEED[full];
    if (need) meta.need = need.slice();
    if (BASE_APP_PROVIDES[full]) meta.provides = BASE_APP_PROVIDES[full].map((p) => Object.assign({}, p));
    return meta;
  }

  /** MI packages are plain JSON files under /hub/mi — extension, not a meta.kind. */
  function miPackagePath(id) {
    return [...HUB_MI, String(id || "").trim() + ".json"];
  }

  function makeConfigParts() {
    // A base-app name may be nested ("consense"); split into real path segments so the
    // hub node is /hub/consense, never a single segment holding a slash.
    const opener = (n) => ["hub", ...String(n).split("/").filter(Boolean)];
    return {
      selfMesh: true,
      signal: {
        signalUrl: "wss://euss.myeus.com",
        signals: ["wss://euss.myeus.com"],
        iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
        // EUSS may replace iceServers after login and advertise a GPRS-rate WSS bridge.
        opsBridgeUrl: "",
      },
      // Clocks and limits only: what the network may expect of me, identical on every
      // device I own. How hard this machine pushes is a WIRE_KEY, not a covenant.
      port: {
        dwellMs: 10000,
        freqGraceMs: 5000,
        claimRateLimit: { windowMs: 10000, max: 300 },
        portAutoStart: true,
        // How far an introduction may travel from me. Nobody trusts unconditionally past a
        // handful of hops, and the clamp usually ends the walk first; 0 keeps trust literal.
        trustDepth: 5,
        // Claims/min accepted on port.live. 0 turns announce off. Not a path-law.
        live: 240,
      },
      // What this identity offers. relay.offer stays the wire flag; signal[] and push are roles.
      // pushVia is the provider this node registered with. Null until a token is registered.
      caps: { region: "", roles: [], relay: { offer: false, maxFanout: 32 }, signal: [], push: null, pushVia: null, uptime: "desktop" },
      // Constitutional handshake volume policy. Wire-integrity caps (string sizes) are
      // fixed in net/greet.js — only pace lives here, and greet clamps whatever it reads.
      greet: {
        maxPaths: 64,
        maxFrames: 3,
        gapMs: 15000,
        windowMs: 10000,
        windowNew: 12,
      },
      // How bytes travel — one ordered list, read top to bottom. Two layers stay apart:
      //   `ref` is the invariant locator in signed meta carry[] — same for every reader
      //   (a URL, a CID, a holder pub). It never names your gateway or credentials.
      //   `at` is yours alone, on each lane: how you resolve that ref (gateway, upload URL,
      //   Basic auth). It never rides in a claim; only your signed config carries it.
      // A lane says what it is (`kind`), whether it runs (`on`), the largest payload it will
      // carry (`upto`, 0 = any), how long one attempt may take, your resolver (`at`), whether
      // my own writes go there (`push`), and whether it may run alongside the lane above (`with`).
      //   Order is preference: the first lane that covers the size goes first.
      //   `with` is how a small payload races wide — a stalled 4 KB fetch costs a whole round —
      //   while a huge one walks the list one lane at a time, because a second attempt there is
      //   a second full download.
      //   An unsized payload is not a small one: it can only use `upto: 0` lanes, which is why
      //   a peer lane must always be among them — a friend's own copy has to stay reachable.
      //   Fetching is safe wherever the bytes come from, because the hash in the claim is what
      //   admits them, so the read lanes start on. Publishing needs an endpoint you typed, so
      //   each lane's own `push` is the only switch — off by default, and an off lane never pushes.
      carry: {
        defaultExpiryMs: 86400000, maxConcurrent: 3,
        gateways: ["https://gateway.pinata.cloud", "https://ipfs.4everland.io", "https://ipfs.filebase.io"],
        route: { prefer: "auto", largeBytes: 1048576 },
        lanes: [
          { kind: "rtc", on: true, upto: 0, timeoutMs: 30000, with: false, push: false, at: {} },
          { kind: "station", on: true, upto: 0, timeoutMs: 60000, with: true, push: false, at: {} },
          { kind: "ipfs", on: true, upto: 67108864, timeoutMs: 30000, with: true, push: false, at: { gateway: "https://gateway.pinata.cloud" } },
          { kind: "http", on: true, upto: 0, timeoutMs: 600000, with: false, push: false, at: {} },
        ],
      },
      prefs: { pushProvider: null },
      roles: {},
      openwith: {
        txt: opener("engine/editor"), md: opener("engine/editor"), json: opener("engine/editor"), js: opener("engine/editor"),
        css: opener("engine/editor"), html: opener("engine/editor"), py: opener("engine/editor"), sh: opener("engine/editor"), yml: opener("engine/editor"), yaml: opener("engine/editor"), ts: opener("engine/editor"),
        png: opener("engine/viewer"), jpg: opener("engine/viewer"), jpeg: opener("engine/viewer"), gif: opener("engine/viewer"), webp: opener("engine/viewer"), svg: opener("engine/viewer"), avif: opener("engine/viewer"),
        mp3: opener("engine/viewer"), wav: opener("engine/viewer"), m4a: opener("engine/viewer"), ogg: opener("engine/viewer"), flac: opener("engine/viewer"),
        mp4: opener("engine/viewer"), webm: opener("engine/viewer"), mov: opener("engine/viewer"), pdf: opener("engine/viewer"), csv: opener("engine/viewer"),
      },
      install: BASE_APP_NAMES.filter((n) => appLeaf(n) !== "shell")
        .map((n) => Object.assign({ name: appDisplay(n), path: opener(n) }, (() => { const s = appShelf(n); return s.length ? { shelf: s } : {}; })())),
      // Start-menu folders (signed). Placement lives on install[].shelf; these make the two
      // folders appear on an empty Start so the layout is fixed before any app lands.
      menuFolders: [SHELF_ENGINE.slice(), SHELF_POC.slice()],
    };
  }

  const DEFAULTS = {
    device: "desktop",
    // contact stays open — a friend should be able to read who we are. It is the clock
    // that relaxes: the handshake carries the terms both sides must agree on, and any
    // later change is pushed the moment it happens, so this job no longer has to be the
    // thing that keeps a peer's policy current. Monthly is a courtesy sync, not a lifeline.
    defaultPathTags: {
      hub: ["E:3600:L:O:friend"],
      contact: ["E:2592000:D:O:friend"],
      profile: ["E:86400:D:O:friend"],
      activity: [],
      store: ["E:3600:L:O:friend"],
      // The public square: catalog only (claims), bodies fetched when looked at, and audit O so
      // friends forward what they hold — that is how strangers' topics reach a phone at all.
      topic: ["E:1800:L:O:friend"],
      // Grants and marks are meant to be checked by people who never met the signer, so friends
      // carry them on (audit O) like a certificate, bodies included — they are small.
      // Bonded peers sync only echo marks and signed words under key/ (audit veto + home cuts).
      key: ["E:3600:D:O:friend", "E:300:D:O:bond"],
    },
    filerPath: ["hub", "engine", "filer"],
    shellPath: ["hub", "engine", "shell"],
    portPath: ["hub", "engine", "port"],
  };

  // Starter tags: they mean something before any data exists, or on a machine kept offline.
  // A tag is a roster; its laws say which of my paths those people sync and vote on, and how
  // often. `share` = listed in my vouch by default (friends see I trust them under it).
  // Laws are adopted once, the first time somebody gets the tag; after that the user owns them.
  const TAG_PRESETS = [
    { tag: "friend", label: "Friends", hint: "Two-way: contact card, profile, Topics, store overflow, and the /hub catalog", share: true,
      laws: {
        hub: "E:3600:L:O:friend",
        contact: "E:2592000:D:O:friend",
        profile: "E:86400:D:O:friend",
        topic: "E:1800:L:O:friend",
        store: "E:3600:L:O:friend",
        key: "E:3600:D:O:friend",
      } },
    { tag: "follow", label: "Following", hint: "One-way: you read their Topics; they get nothing of yours", share: false,
      laws: { topic: "R:3600:L:O:follow" } },
    { tag: "family", label: "Family", hint: "Profile, contact card and Topics, kept fresh", share: false,
      laws: { profile: "E:3600:D:O:family", contact: "E:3600:D:O:family", topic: "E:900:L:O:family" } },
    { tag: "hub", label: "Hub provider", hint: "Their /hub programs download and count as votes", share: true,
      laws: { hub: "E:3600:D:O:hub" } },
    { tag: "work", label: "Work", hint: "A label — no sync of its own", share: false, laws: {} },
    { tag: "bond", label: "Bonds", hint: "Echo marks and signed words between bonded peers — no other data", share: false,
      laws: { key: "E:300:D:O:bond" } },
  ];
  /** Tags that say "I read you", not "let us connect" — never shown as a friend request. */
  const FOLLOW_TAGS = ["follow", "hub"];

  const BOOT_ABI = 222;
  // Public half only. The secret stays in private/ and is never seeded.
  const FOUNDATION = { tid: "foundation@myeus", pub: "b5439349483f843de300d714fca422e6310e929881e4fb7a777a5fcef97c647e" };

  function miRoot(activityHome) {
    return [...activityHome, MI_SEG];
  }

  window.LT = Object.assign(window.LT || {}, {
    EUS, PATHS, USER_ROOTS, WIRE_KEYS, DEFAULTS, RESERVED_TRACEIDS, TO_SEG, MI_SEG, miRoot, FOUNDATION,
    CONFIG_PART_NAMES, NET_PART_NAMES, PROFILE_PART_NAMES, DESK_PARTS,
    CONFIG_DEFAULTS: makeConfigParts(), BOOT_ABI, BASE_APP_NAMES, SEED_SERVICE_APPS, SEED_MODULES, isSeedModule, MOVED, movedPath, appShelf, BASE_APP_SHELF, appSeedMeta, appSeedIcon,
    SHELF_ENGINE, SHELF_POC, SHELF_BY_SEG, appShelf, appLeaf, appSegs, appDisplay, appLabel, appAbout, APP_DISPLAY,
    PKG_ICON, PKG_PAYLOAD, PKG_LANG,
    HUB_MI, MI_PACKAGES, miPackagePath, TAG_PRESETS, FOLLOW_TAGS,
  });
  if (window.LT && LT.registerSource) LT.registerSource("sys/paths.js", __lt_sys_paths);
})();
