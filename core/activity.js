// core/activity.js — Activity: my private, live workspace on the tree.
//   activity/<me>/notify/<id>      inbox (shell owns it)
//   activity/<me>/mi/…             agent workspaces (core/mi.js)
//   activity/<me>/live/<device>    what this device is doing now: open apps, link state
//   activity/<me>/port/<device>    sync summary: peers, jobs, needs — counts, not contents
//   activity/<me>/transfer/<device> recent fetches and the lane each took (heavy)
// Which kinds this device meshes (signs into the tree) is a browser-level choice: one key can
// run a public node that keeps heavy kinds local and a laptop that meshes everything. A kind
// off the mesh is still recorded — in this browser's IndexedDB, unsigned, for this device only.
// Sharing is a separate law: the activity root is cut from friend sync, and only a tag law on
// a sub-path (activity/<me>/live …) opens it. Whoever holds my activity sees it read-only.
(function __lt_core_activity(){
  const KINDS = [
    { id: "notify", fixed: true, on: true, heavy: false },
    { id: "mi", fixed: true, on: true, heavy: false },
    { id: "live", on: true, heavy: false, everyMs: 60000 },
    { id: "port", on: true, heavy: false, everyMs: 120000 },
    { id: "transfer", on: false, heavy: true, everyMs: 30000 },
  ];
  const WRITABLE = KINDS.filter((x) => !x.fixed).map((x) => x.id);
  const REFRESH_MS = 10 * 60 * 1000; // re-sign an unchanged snapshot so "last seen" stays true
  const TRANSFER_KEEP = 60;
  const PUB_RE = /^[0-9a-f]{64}$/;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };

  function prefKey(pub) { return "lt-activity:" + String(pub || "").slice(0, 32); }
  function deviceId(k) {
    if (k && k._deviceId) return k._deviceId;
    try {
      let d = localStorage.getItem("lt-device-id");
      if (!d) { d = "d" + Math.random().toString(36).slice(2, 10); localStorage.setItem("lt-device-id", d); }
      return d;
    } catch { return "d0"; }
  }
  async function ensureDeviceId(k) {
    if (!k) return deviceId();
    if (k._deviceId) return k._deviceId;
    let d = "";
    if (k.local) {
      try { d = String((await k.local.get(["os", "device-id"])) || "").trim(); } catch {}
    }
    if (!d) {
      d = "d" + Math.random().toString(36).slice(2, 10);
      if (k.local) await k.local.set(["os", "device-id"], d).catch(() => {});
    }
    k._deviceId = d;
    return d;
  }
  function loadPrefs(pub) {
    let raw = {};
    try { raw = obj(JSON.parse(localStorage.getItem(prefKey(pub)) || "{}")); } catch {}
    const out = {};
    for (const k of KINDS) out[k.id] = k.fixed ? true : (typeof raw[k.id] === "boolean" ? raw[k.id] : k.on);
    return out;
  }
  function savePrefs(pub, patch) {
    const cur = loadPrefs(pub);
    for (const [k, v] of Object.entries(obj(patch))) if (WRITABLE.includes(k)) cur[k] = !!v;
    try { localStorage.setItem(prefKey(pub), JSON.stringify(cur)); } catch {}
    return cur;
  }
  function uaLabel() {
    const ua = String((typeof navigator !== "undefined" && navigator.userAgent) || "");
    if (/iPhone|iPad|iOS/i.test(ua)) return "iOS";
    if (/Android/i.test(ua)) return "Android";
    if (/Mac OS X/i.test(ua)) return "Mac";
    if (/Windows/i.test(ua)) return "Windows";
    if (/Linux/i.test(ua)) return "Linux";
    return "Device";
  }
  let hostLabel = "";
  let hostAsked = false;
  function askHostLabel() {
    if (hostAsked) return;
    hostAsked = true;
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") return;
    n.invoke("info").then((info) => {
      if (!info || typeof info !== "object") return;
      const model = typeof info.model === "string" ? info.model.trim() : "";
      const platform = typeof info.platform === "string" ? info.platform.trim() : "";
      if (model || platform) hostLabel = model || platform;
    }).catch(() => {});
  }
  function deviceLabel(k) {
    if (k && k._deviceLabel) return k._deviceLabel;
    askHostLabel();
    return hostLabel || uaLabel();
  }

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) { s = { timers: [], last: new Map(), apps: [], transfers: [] }; S.set(k, s); }
    return s;
  }
  function kindPath(k, kind, dev) { return [...k.trust.activityHome(), kind, dev || deviceId(k)]; }

  /**
   * A meshed kind is signed into activity/<me> (my devices sync it; whoever I share it with can
   * read it). A kind kept off the mesh still lives — in this browser's own store, unsigned —
   * so this device can look at it without the tree carrying it.
   */
  async function put(k, kind, body) {
    const s = st(k);
    const dev = await ensureDeviceId(k);
    const meshed = loadPrefs(k.id.pubHex)[kind];
    const sig = (meshed ? "m" : "l") + JSON.stringify(body);
    const prev = s.last.get(kind);
    if (prev && prev.sig === sig && Date.now() - prev.at < REFRESH_MS) return false;
    const doc = Object.assign({ ts: Date.now(), device: dev, label: deviceLabel(k) }, body);
    if (meshed) await k.db.writeJSON(kindPath(k, kind, dev), doc);
    else if (k.local) await k.local.set(["activity", kind, dev], doc);
    s.last.set(kind, { sig, at: Date.now() });
    return true;
  }
  function portSummary(k) {
    if (!k.port || !k.port.snapshot) return null;
    try {
      const p = k.port.snapshot();
      return {
        running: !!p.running, presence: p.presence | 0, authed: p.authed | 0,
        jobs: (p.jobs || []).length, needs: (p.needs || []).length, waiting: (p.needHashes || []).length,
        loggedIn: !!p.loggedIn, bridge: !!p.bridge, paused: !!p.signalPaused,
        stats: obj(p.stats),
      };
    } catch { return null; }
  }
  async function holdsSummary(k) {
    try {
      const stL = k.ledger && k.ledger.stats ? await k.ledger.stats() : null;
      const bytes = k.blobs && k.blobs.totalBytes ? await k.blobs.totalBytes() : 0;
      return {
        holds: { claims: stL ? stL.claims : 0, bytes: bytes | 0 },
        roots: stL ? stL.roots : undefined,
      };
    } catch { return { holds: { claims: 0, bytes: 0 } }; }
  }
  async function tick(k, kind) {
    const s = st(k);
    if (!k.id) return;
    if (kind === "live") {
      const port = portSummary(k);
      const h = await holdsSummary(k);
      await put(k, "live", Object.assign({
        apps: s.apps.slice(0, 24),
        link: port ? { online: port.loggedIn && !port.paused, peers: port.authed, presence: port.presence } : null,
        visible: typeof document === "undefined" ? true : document.visibilityState !== "hidden",
      }, h));
    } else if (kind === "port") {
      const port = portSummary(k);
      if (port) await put(k, "port", port);
    } else if (kind === "transfer") {
      try {
        const p = k.port && k.port.snapshot ? k.port.snapshot() : null;
        for (const h of (p && p.needHashes) || []) {
          if (s.transfers.some((t) => t.hash === h.hash && t.route === h.route)) continue;
          s.transfers.unshift({ hash: h.hash, route: h.route, holders: (h.holders || []).length, at: Date.now() });
        }
        s.transfers.length = Math.min(s.transfers.length, TRANSFER_KEEP);
      } catch {}
      await put(k, "transfer", { recent: s.transfers.slice() });
    }
  }
  function stop(k) {
    const s = S.get(k);
    if (!s) return;
    for (const t of s.timers) { clearInterval(t); clearTimeout(t); }
    s.timers = [];
  }
  function schedule(k) {
    const s = st(k);
    for (const t of s.timers) { clearInterval(t); clearTimeout(t); }
    s.timers = [];
    for (const kind of KINDS) {
      if (!kind.everyMs) continue;
      const run = () => tick(k, kind.id).catch((e) => console.warn("activity", kind.id, e && e.message));
      s.timers.push(unref(setInterval(run, kind.everyMs)));
      s.timers.push(unref(setTimeout(() => { if (!s.last.has(kind.id)) run(); }, 4000)));
    }
  }

  /** Activity homes this device holds: mine and anyone who opened theirs to me. */
  async function homes(k) {
    const root = ((window.LT.PATHS && window.LT.PATHS.ACTIVITY) || ["activity"]);
    const out = [];
    for (const tid of await k.ledger.childrenOf(root)) {
      for (const pub of await k.ledger.childrenOf([...root, tid])) {
        if (!PUB_RE.test(pub)) continue;
        const kinds = (await k.ledger.childrenOf([...root, tid, pub])).filter(Boolean);
        out.push({ tid, pub, me: pub === k.id.pubHex && tid === k.id.traceid, kinds });
      }
    }
    return out;
  }
  /** One home, read-only: every device's latest snapshot per kind. */
  async function read(k, p) {
    const o = obj(p);
    const pub = String(o.pub || k.id.pubHex).toLowerCase();
    const tid = String(o.tid || (pub === k.id.pubHex ? k.id.traceid : ""));
    if (!PUB_RE.test(pub) || !tid) throw new Error("activity.read needs {tid, pub}");
    const base = ["activity", tid, pub];
    const out = { tid, pub, me: pub === k.id.pubHex, kinds: {} };
    const prefs = loadPrefs(k.id.pubHex);
    for (const kind of ["live", "port", "transfer"]) {
      const devs = [];
      for (const dev of await k.ledger.childrenOf([...base, kind])) {
        const j = await k.db.resolveJSON([...base, kind, dev]).catch(() => null);
        if (j && typeof j === "object") devs.push(Object.assign({ device: dev, meshed: true }, j));
      }
      // My own off-mesh kinds: this device's copy, never signed.
      if (out.me && !prefs[kind] && k.local) {
        const dev = deviceId(k);
        const j = await k.local.get(["activity", kind, dev]).catch(() => null);
        if (j && typeof j === "object") {
          const at = devs.findIndex((d) => d.device === dev);
          if (at >= 0) devs.splice(at, 1);
          devs.push(Object.assign({ device: dev, meshed: false }, j));
        }
      }
      if (devs.length) out.kinds[kind] = devs.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    }
    const inbox = await k.ledger.childrenOf([...base, (window.LT.NOTIFY_SEG || "notify")]);
    out.inbox = inbox.length;
    const mi = await k.ledger.childrenOf([...base, (window.LT.MI_SEG || "mi")]);
    out.mi = mi.filter((x) => !/\.json$/.test(x)).length;
    return out;
  }
  /** Which of my kinds the people under `tag` may read. A sub-path law, never the whole root. */
  async function sharing(k, tag) {
    const t = String(tag || "friend");
    const out = {};
    for (const kind of ["live", "port", "transfer", "notify", "mi"]) {
      const scope = await k.trust.pathTagsFor([...k.trust.activityHome(), kind]).catch(() => null);
      out[kind] = !!(scope && !scope.cut && scope.tags.some((x) => x.tag === t));
    }
    return out;
  }
  async function share(k, p) {
    const o = obj(p);
    const kind = String(o.kind || "");
    if (!["live", "port", "transfer"].includes(kind)) throw new Error("share live | port | transfer");
    const tag = String(o.tag || "friend");
    await k.trust.setTagLaw([...k.trust.activityHome(), kind], tag, o.on ? { mode: "S", freq: 300, xfer: "D", audit: "O" } : null);
    return sharing(k, tag);
  }

  function mount(k) {
    ensureDeviceId(k).catch(() => {});
    const api = {
      kinds() { return KINDS.map((x) => ({ id: x.id, fixed: !!x.fixed, heavy: !!x.heavy, everyMs: x.everyMs || 0 })); },
      prefs() { return loadPrefs(k.id.pubHex); },
      setPrefs(patch) { const r = savePrefs(k.id.pubHex, patch); schedule(k); return r; },
      device() { return { id: deviceId(k), label: deviceLabel(k) }; },
      /** The shell tells Activity what is open; it never reads app contents. */
      report(p) {
        const apps = (Array.isArray(obj(p).apps) ? p.apps : []).slice(0, 24).map((a) => ({
          title: String(obj(a).title || "").slice(0, 60),
          path: Array.isArray(obj(a).path) ? a.path.slice(0, 6).map(String) : [],
          active: !!obj(a).active,
        }));
        st(k).apps = apps;
        tick(k, "live").catch(() => {});
        return true;
      },
      homes() { return homes(k); },
      read(p) { return read(k, p); },
      sharing(p) { return sharing(k, obj(p).tag); },
      share(p) { return share(k, p); },
      async now() { for (const x of KINDS) if (x.everyMs) await tick(k, x.id).catch(() => {}); return true; },
    };
    k.svc("activity", api, {
      _hint: "my live workspace under activity/<me>: inbox, agents, live device state; kinds are a device choice",
      kinds: { hint: "kinds this device may sign", sig: "", readOnly: true },
      prefs: { hint: "which kinds this device signs (browser-level)", sig: "", readOnly: true },
      setPrefs: { hint: "turn kinds on/off on this device {live, port, transfer}", sig: "<json>" },
      device: { hint: "this device id + label", sig: "", readOnly: true },
      report: { hint: "shell: open apps {apps:[{title,path,active}]}", sig: "<json>" },
      homes: { hint: "activity homes held here (mine + shared with me)", sig: "", readOnly: true },
      read: { hint: "one home, read-only {tid, pub}", sig: "<json>", readOnly: true },
      sharing: { hint: "which kinds a tag may read {tag}", sig: "<json>", readOnly: true },
      share: { hint: "open/close one kind to a tag {kind, tag, on}", sig: "<json>" },
      now: { hint: "sign fresh snapshots now", sig: "" },
    });
    if (k.on) k.on("identity", () => stop(k));
    schedule(k);
  }

  window.LT = Object.assign(window.LT || {}, { Activity: { mount, stop, KINDS: KINDS.map((x) => x.id), deviceId, deviceLabel, ensureDeviceId } });
  if (window.LT && LT.registerSource) LT.registerSource("core/activity.js", __lt_core_activity);
})();
