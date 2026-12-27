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
  const DESK_PARTS = ["openwith", "install", "menuFolders"];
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
    "engine/mi", "hub", "engine/key", "engine/knowledge",
    "poc/contact", "poc/worldtalk", "poc/message", "poc/agents", "poc/market", "poc/consense",
  ];
  const SEED_SERVICE_APPS = [];
  // Child program nodes seeded into the tree but never placed on Start on their own — they still
  // sign and version apart (ConSense's Home and Setting screens).
  const SEED_MODULES = ["poc/consense/home", "poc/consense/setting"];
  const SEED_MODULE_SET = new Set(SEED_MODULES);
  // What installing a base app brings beyond its body and icon (signed meta.need, core/node.js).
  const BASE_APP_NEED = { "poc/consense": ["home", "setting"] };
  const isSeedModule = (name) => SEED_MODULE_SET.has(appSegs(name).join("/"));
  const HUB_MI = ["hub", "engine", "mi"];
  // activity/<me>/mi = every agent's private workspace + the registry. Cut from friend sync.
  const MI_SEG = "mi";

  // Start-menu folders, derived from the first path segment — the path is the only source.
  const SHELF_ENGINE = ["Engine & SYS tool"];
  const SHELF_POC = ["POC"];
  const SHELF_BY_SEG = { engine: SHELF_ENGINE, poc: SHELF_POC };
  /** Segments of a base-app name: "poc/consense" → ["poc","consense"]. */
  function appSegs(name) {
    return String(name || "").split("/").filter(Boolean);
  }
  /** Leaf of a base-app name: "poc/consense" → "consense". */
  function appLeaf(name) {
    const s = appSegs(name);
    return s[s.length - 1] || "";
  }
  /** The Start shelf for a base-app name: its top segment's folder, else Engine. A single-segment
   *  name ("hub") sits on Start's top level. */
  function appShelf(name) {
    const segs = appSegs(name);
    if (segs.length < 2) return [];
    return (SHELF_BY_SEG[segs[0]] || SHELF_ENGINE).slice();
  }
  const BASE_APP_SHELF = SHELF_ENGINE;
  // Human label for a nested app whose leaf is not presentable on its own ("consense" → "ConSense").
  const APP_DISPLAY = { consense: "ConSense" };
  /** Display name for a base-app name: an explicit label, else its leaf. */
  function appDisplay(name) {
    const leaf = appLeaf(name);
    return APP_DISPLAY[leaf] || leaf;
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

  const BASE_APP_ABOUT = {
    filer: "Every signed path on this identity, seen by consensus, by you, or by any signer.",
    port: "How this identity meets peers: signal, lanes, sync jobs and their clocks.",
    contact: "Your contact card, the people you tag and what each tag lets them sync.",
    ops: "Command line over every OS service, for people and agents.",
    editor: "Edit a text, JSON or code path and sign it.",
    viewer: "Open images, sound, video and documents.",
    mi: "Agents that work for you under their own Access and Records.",
    hub: "Programs your circle signed — get them, back a version, manage your Start.",
    worldtalk: "Chats, Topic and contacts in one place.",
    message: "Phone-style text messages over your signed chat threads.",
    key: "Keys you give and hold, the roles they open on machines that trust their issuer, and what this identity is doing on each device.",
    agents: "Everyone needs, everyone offers: asks, offers, menus, rides and deliveries matched on the square.",
    market: "Buy and sell goods: catalogs with variants, stock and volume prices, quotes, and second-hand finds near you.",
    knowledge: "Humanity's living knowledge: works and editions side by side, notes, links, and search.",
    consense: "The reference modular app: a launcher with Home and Setting as signed child nodes, and the version standing of this program.",
    home: "ConSense Home screen: rising versions across the circle.",
    setting: "ConSense Setting screen: version standing for ConSense and its sub-apps.",
    signal: "EUSS signaling: login, list, connect, and the emergency bridge.",
    push: "New message and incoming call alerts. No message content. Peer-to-peer to this identity.",
  };
  // Package resources live beside the program, signed with it, in "." children that are never
  // apps themselves: <app>/.icon (image) and <app>/.pkg/** (payload fetched on Get).
  const PKG_ICON = ".icon";
  const PKG_PAYLOAD = ".pkg";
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
  };
  function appSeedIcon(name) {
    const d = BASE_APP_ICON[appLeaf(name)];
    if (!d) return null;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${d[0]}"/>`
      + `<path d="${d[1]}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  function appSeedMeta(name) {
    // Boot seed only — runtime launch uses canRun (hub + not data-ext), not kind:app.
    // Tables are keyed by leaf so a nested name ("poc/consense") resolves the same as "consense".
    const leaf = appLeaf(name);
    const meta = { kind: "app", name: appDisplay(name) };
    if (leaf === "shell" || isSeedModule(name)) {
      if (BASE_APP_ABOUT[leaf]) meta.description = BASE_APP_ABOUT[leaf];
      return meta;
    }
    const shelf = appShelf(name);
    if (shelf.length) meta.shelf = shelf;
    if (BASE_APP_ABOUT[leaf]) meta.description = BASE_APP_ABOUT[leaf];
    if (BASE_APP_ICON[leaf]) meta.icon = PKG_ICON;
    const need = BASE_APP_NEED[appSegs(name).join("/")];
    if (need) meta.need = need.slice();
    return meta;
  }

  /** MI packages are plain JSON files under /hub/mi — extension, not a meta.kind. */
  function miPackagePath(id) {
    return [...HUB_MI, String(id || "").trim() + ".json"];
  }

  function makeConfigParts() {
    // A base-app name may be nested ("poc/consense"); split into real path segments so the
    // hub node is /hub/poc/consense, never a single segment holding a slash.
    const opener = (n) => ["hub", ...String(n).split("/").filter(Boolean)];
    return {
      selfMesh: false,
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
      key: ["E:3600:D:O:friend"],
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
  ];
  /** Tags that say "I read you", not "let us connect" — never shown as a friend request. */
  const FOLLOW_TAGS = ["follow", "hub"];

  const BOOT_ABI = 200;
  // Public half only. The secret stays in private/ and is never seeded.
  const FOUNDATION = { tid: "foundation@myeus", pub: "b5439349483f843de300d714fca422e6310e929881e4fb7a777a5fcef97c647e" };

  function miRoot(activityHome) {
    return [...activityHome, MI_SEG];
  }

  window.LT = Object.assign(window.LT || {}, {
    EUS, PATHS, USER_ROOTS, WIRE_KEYS, DEFAULTS, RESERVED_TRACEIDS, TO_SEG, MI_SEG, miRoot, FOUNDATION,
    CONFIG_PART_NAMES, NET_PART_NAMES, PROFILE_PART_NAMES, DESK_PARTS,
    CONFIG_DEFAULTS: makeConfigParts(), BOOT_ABI, BASE_APP_NAMES, SEED_SERVICE_APPS, SEED_MODULES, isSeedModule, BASE_APP_SHELF, appSeedMeta, appSeedIcon,
    SHELF_ENGINE, SHELF_POC, SHELF_BY_SEG, appShelf, appLeaf, appSegs, appDisplay, APP_DISPLAY,
    PKG_ICON, PKG_PAYLOAD,
    HUB_MI, MI_PACKAGES, miPackagePath, TAG_PRESETS, FOLLOW_TAGS,
  });
  if (window.LT && LT.registerSource) LT.registerSource("sys/paths.js", __lt_sys_paths);
})();
