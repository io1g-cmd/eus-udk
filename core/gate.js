// core/gate.js — OS gate. Every request from a sandboxed app lands here tagged with the app
// that sent it (the host knows which frame posted, so apps hold no key and ask for nothing).
// Default is monitor: allowed and recorded. Camera, location and microphone ask once.
// Policy and records are device-local (kernel.local), never signed, never synced.
// Kiosk (hide the multitask button) is a signed service stance on the install row, owned by
// Services; the gate only asks once when an app first requests fab:false.
(function __lt_core_gate(){
  const RECORD_MAX = 500;
  const FLUSH_MS = 1500;
  const NOTICE_MS = 10000;
  // reach = { read, write }: path roots the app may touch ("*" everything, "@workspace" its own
  // private folder). null = everything. Agents get theirs from their package.
  const DEFAULTS = { write: "allow", net: "allow", camera: "ask", geo: "ask", mic: "ask", key: "ask", bond: "ask", outer: "ask", hw: "ask", clip: "ask", ties: "ask", reach: null, record: true };
  const ASK = new Set(["camera", "geo", "mic", "key", "bond", "outer", "hw", "clip", "ties"]);
  const SWITCH = new Set(["write", "net"]);
  const LABEL = { civic: "Speak outside its own place", write: "Write data", net: "Network", camera: "Camera", geo: "Location", mic: "Microphone", key: "Sign keys", bond: "Bonds & TP", outer: "Outer key", hw: "Devices", ties: "People & circles", kiosk: "Hide button", reach: "Reach" };
  const NEED = { camera: "use the camera", ties: "change who is in your circles and what they may exchange with you", clip: "read what you copied", geo: "use your location", mic: "use the microphone",
    key: "sign keys and holdings as you — machines that trust you will act on them",
    bond: "use your bonds to send TP or sign lines as you",
    outer: "make outer keys and sign plain text with them",
    hw: "use devices you lent to apps in Port (Bluetooth, radio, serial)",
    kiosk: "hide the multitask button. Kiosk stays on either way — you can turn it off in Services" };
  /** Shell-only calls: an app must never grant itself a stance. */
  const HOST_ONLY = new Set(["app.kiosk", "app.autostart", "app.background", "app.running", "device.taps", "device.unnotify", "device.badge", "identity.export", "identity.import"]);
  /** Hardware is registered in one place; other apps only borrow what Port lends. */
  const PORT_ONLY = new Set(["hw.scan", "hw.register", "hw.forget"]);
  const RECORDED = new Set(["civic", "write", "net", "camera", "geo", "mic", "key", "bond", "outer", "hw", "clip", "ties", "kiosk", "reach", "device", "system"]);
  /** Namespaces the OS owns. An app publishes exactly one namespace: its own name. */
  const OS_NS = new Set(["db", "people", "camera", "sign", "net", "carry", "app", "shell", "notify",
    "geo", "mic", "qr", "device", "session", "perm", "mi", "topic", "activity", "pkg", "market", "media", "key", "bond", "outer", "matter", "round", "layer", "relation", "action", "sense", "about", "trend", "marks", "hw", "mine", "svc", "remote", "lang"]);
  /** Peer frame channels the OS speaks (chat, sync, greet, call/LIVE signalling, keys shown, bonds) — never an app's. */
  const OS_FRAMES = new Set(["post", "port", "greet", "av", "auth1", "auth2", "key", "bond", "mine"]);
  /** Capture calls: microphone always, camera too when the call or LIVE carries video. */
  const MEDIA_CAPTURE = { "media.call": (o) => !!o.video, "media.join": (o) => o.video !== false, "media.live": () => true };

  // Guest-callable kernel surface. Name = the live kernel method with the same dotted name.
  // cap: read | local | shell (counted only) · write | net | device | system (recorded).
  const OPS = {
    "db.inspect": "read", "db.verdict": "read", "db.resolve": "read", "db.resolveText": "read",
    "db.resolveJSON": "read", "db.list": "read", "db.meta": "read", "db.view": "read", "db.claimOf": "read",
    "db.write": "write", "db.writeText": "write", "db.writeJSON": "write", "db.writeStream": "write", "db.remove": "write",
    "db.endorse": "write", "db.mkdir": "write", "db.purge": "write",
    "trust.pathTagsFor": "read", "trust.chatRoot": "read", "trust.peerInfo": "read", "trust.accessAt": "read",
    "trust.tagsOf": "read", "trust.best": "read", "trust.directory": "read", "trust.impressions": "read",
    "trust.setPathTags": "ties", "trust.clearPathTags": "ties", "trust.linkPeer": "ties",
    "blobs.has": "read", "blobs.progress": "read", "blobs.get": "read", "blobs.put": "write",
    "ledger.at": "read", "ledger.childrenOf": "read",
    "greet.caps": "read", "greet.nudge": "net",
    feed: "read", catalog: "read", svcList: "read", desk: "read", netConfig: "read",
    listInstall: "read", listMenu: "read", listMenuFolders: "read", listStandard: "read",
    listServices: "read", listAutostart: "read", incomingTags: "read", listTraceids: "read",
    canRun: "read", launchMode: "read", resolveOpener: "read", hasStandardOpener: "read",
    asked: "read", live: "read", kiosk: "read",
    post: "write", pushClaim: "net",
    install: "write", uninstall: "write", revokeProgram: "write", endorseTree: "write", moveTree: "write",
    ensureMenuFolder: "write", renameMenuShelf: "write", removeMenuShelf: "write",
    writeDesk: "write", setExtOpener: "write", setConfig: "write",
    ask: "shell", ensureApp: "write", openTab: "shell",
    "peer.send": "net", "peer.online": "read",
    "local.get": "local", "local.set": "local", "local.del": "local", "local.keys": "local",
  };
  const CALL_CAPS = { "net.pace": "local", "camera.open": "camera", "device.paste": "clip", "relation.open": "shell", "relation.pick": "shell", "action.open": "shell", "action.card": "shell", "action.take": "shell", "relation.apply": "ties", "relation.undo": "ties", "relation.circle": "ties", "people.set": "ties", "people.link": "ties", "people.setLaw": "ties", "people.share": "ties", "geo.once": "geo", "geo.watch": "geo", "mic.start": "mic", "mi.prompt": "net", "hw.open": "hw", "hw.send": "hw" };
  /** Reads that show whom an app has on screen; net/pace.js lets those people through first. */
  const LOOKS = /^(db\.(resolve\w*|list|meta|view)|trust\.peerInfo|people\.circle|topic\.(thread|get|person))$/;
  const paceOf = (k) => (k.port && k.port.pace) || null;
  const EVENT_CAPS = { "geo.pos": "geo", "hw.msg": "hw" };

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = { pol: new Map(), rec: new Map(), reads: new Map(), dirty: new Set(), flushT: 0, asking: new Map(), noticed: new Map(),
        geo: new Set(), mic: "" };
      S.set(k, s);
    }
    return s;
  }
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  // Service programs are hub paths the operator allowlisted in local ["os","svc"] on this device.
  // A row is {path, enabled, port, manager?}. The manager is row.manager, or the parent of path.
  function pathList(v) {
    if (Array.isArray(v)) {
      const s = v.map((x) => String(x || "")).filter(Boolean);
      return s.length ? s : null;
    }
    if (typeof v === "string" && v.trim()) {
      const s = v.split(/[\n/]/).map(String).filter(Boolean);
      return s.length ? s : null;
    }
    return null;
  }
  function samePath(a, b) { return keyOf(a) === keyOf(b); }
  function parseSvcRows(config) {
    const rows = [];
    if (!config || typeof config !== "object" || Array.isArray(config)) return rows;
    for (const [key, val] of Object.entries(config)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const path = pathList(val.path);
      if (!path || path[0] !== "hub" || path.length < 2) continue;
      const manager = pathList(val.manager) || path.slice(0, -1);
      if (!manager.length || manager[0] !== "hub") continue;
      rows.push({ key, path, manager });
    }
    return rows;
  }
  function svcRows(k) { return st(k).svcRows || []; }
  async function refreshSvc(k) {
    const config = (await k.local.get(["os", "svc"]).catch(() => null)) || {};
    const rows = parseSvcRows(config);
    st(k).svcRows = rows;
    return rows;
  }
  function isProg(k, path) { return svcRows(k).some((r) => samePath(r.path, path)); }
  function isMgr(k, path) { return svcRows(k).some((r) => samePath(r.manager, path)); }
  async function isServiceProgram(k, path) {
    if (!k || !k.local) return false;
    await refreshSvc(k);
    return isProg(k, path);
  }
  function serviceNamespaces(k) {
    const names = new Set();
    for (const r of svcRows(k)) {
      for (const p of [r.path, r.manager]) {
        const n = p[p.length - 1];
        if (n && !OS_NS.has(n)) names.add(n);
      }
    }
    return names;
  }
  function ownNodeApp(k, path) {
    if (isProg(k, path) || isMgr(k, path)) return true;
    return !!(window.LT.Mi && LT.Mi.isAgent(k, path));
  }
  function resolveServicePath(q, config) {
    const direct = pathList(q && q.path);
    if (direct && direct[0] === "hub" && direct.length >= 2) return direct;
    const name = String((q && q.name) || "").replace(/[^a-z0-9_-]/gi, "");
    if (!name) return null;
    const hit = parseSvcRows(config).find((r) => r.key === name || r.path[r.path.length - 1] === name);
    return hit ? hit.path.slice() : null;
  }
  function serviceRowKey(path, config) {
    const hit = parseSvcRows(config).find((r) => samePath(r.path, path));
    return hit ? hit.key : path.join("/");
  }
  const DASH_SVC = new Set(["svc.status", "svc.config", "svc.start", "svc.stop", "svc.log"]);
  const HOST_SVC = new Set(["svc.ws.listen", "svc.ws.send", "svc.ws.close", "svc.http2.request", "svc.file.read", "svc.file.write", "svc.env", "svc.report", "svc.start", "svc.stop", "svc.peer.on", "svc.peer.send"]);
  const keyOf = (path) => toSegs(path).join("/");
  const nameOf = (path) => { const s = toSegs(path); return s[s.length - 1] || "app"; };

  const comesWith = (key) => ((window.LT && LT.SEED_APPS) || (window.LT && LT.BASE_APP_NAMES) || []).some((n) => "hub/" + String(n) === key || String(n) === key || (LT.appPath && keyOf(LT.appPath(n)) === key));
  /** Writing my contact records by path is changing my circles, whatever the call is named. */
  const tiesPath = (k, op, args) => {
    if (!/^db\.(write|writeText|writeJSON|writeStream|remove|endorse|purge)$/.test(op === "call" ? String(args[0] || "") : op)) return false;
    const p = op === "call" ? args[1] : args[0], s = toSegs(op === "call" ? (Array.isArray(p) ? (Array.isArray(p[0]) || String(p[0]).includes("/") ? p[0] : p) : p && p.path) : p);
    return s[0] === "contact" && s[2] === k.id.pubHex && (s[3] === "to" || s[3] === "tag");
  };
  async function policy(k, path) {
    const s = st(k);
    const key = keyOf(path);
    if (!s.pol.has(key)) {
      const saved = await k.local.get(["os", "perm", ...toSegs(path)]).catch(() => null);
      // The programs this system comes with run its contacts; anything else asks, or opens relation.open.
      s.pol.set(key, Object.assign({}, DEFAULTS, comesWith(key) ? { ties: "allow" } : {}, saved && typeof saved === "object" ? saved : {}));
    }
    return s.pol.get(key);
  }
  async function setPolicy(k, path, patch) {
    const p = await policy(k, path);
    for (const [c, v] of Object.entries(patch || {})) {
      if (c === "record") p.record = !!v;
      else if (c === "reach") p.reach = normReach(v);
      else if (c === "realms") p.realms = normRealms(v);
      else if (SWITCH.has(c) && (v === "allow" || v === "deny")) p[c] = v;
      else if (ASK.has(c) && (v === "ask" || v === "allow" || v === "deny")) p[c] = v;
    }
    await k.local.set(["os", "perm", ...toSegs(path)], Object.assign({}, p));
    for (const c of ["geo", "mic"]) if (p[c] !== "allow") await release(k, path, c);
    return Object.assign({}, p);
  }

  // Hardware is shared; each app only holds its own share. Location stays on while any app
  // watches; the microphone has one owner, and only that app may stop or discard the take.
  async function release(k, path, only) {
    const s = st(k);
    const key = keyOf(path);
    if ((!only || only === "geo") && s.geo.delete(key) && !s.geo.size) {
      await Promise.resolve(k.call("geo.watch", [false])).catch(() => {});
    }
    if ((!only || only === "mic") && s.mic === key) {
      s.mic = "";
      await Promise.resolve(k.call("mic.cancel")).catch(() => {});
    }
  }
  function deviceOp(k, app, ref, params) {
    const s = st(k);
    const list = Array.isArray(params) ? params : [params];
    if (ref === "geo.watch") {
      const v = list[0];
      const on = v && typeof v === "object" ? !!v.on : !!v;
      return { cap: on ? "geo" : "read", run: async () => {
        if (!on) {
          await release(k, app.path, "geo");
          return { on: false };
        }
        if (!s.geo.has(app.key)) {
          const first = !s.geo.size;
          s.geo.add(app.key);
          if (first) {
            try { await k.call("geo.watch", [true]); } catch (e) { s.geo.delete(app.key); throw e; }
          }
        }
        return { on: true };
      } };
    }
    if (ref === "mic.start") {
      return { cap: "mic", run: async () => {
        if (s.mic && s.mic !== app.key) throw new Error("microphone busy");
        const out = await k.call(ref, params);
        s.mic = app.key;
        return out;
      } };
    }
    if (ref === "mic.stop" || ref === "mic.cancel") {
      return { cap: "read", run: async () => {
        if (s.mic !== app.key) return ref === "mic.stop" ? null : false;
        s.mic = "";
        return k.call(ref, params);
      } };
    }
    return null;
  }
  /** Sync view of a loaded policy (sandbox mounts load it first). */
  function cached(k, path) { return st(k).pol.get(keyOf(path)) || DEFAULTS; }
  async function forget(k, path) {
    const s = st(k);
    const key = keyOf(path);
    await release(k, path);
    s.pol.delete(key);
    s.rec.delete(key);
    s.reads.delete(key);
    await k.local.del(["os", "perm", ...toSegs(path)]).catch(() => {});
    await k.local.del(["os", "audit", ...toSegs(path)]).catch(() => {});
  }

  // ---- realms: where a program may speak, and who speaks as me ---------------------------------
  // The gate knows the frame, so nothing is declared: inside its own path a program runs its own
  // affairs unasked, since only that program acts on them. Anywhere else it is a guest: the system
  // asks, for this once or for that realm until a day. A voice given as me is pressed by me: a
  // program never holds it, except a helper of mine inside a realm I gave it.
  const CIVIC_SEG = new Set([".ask", ".round", ".r", ".layer"]);
  const REALM_DAYS = 40, REALM_MAX = 64, NO_MS = 10 * 60000;
  const SPEAK = new Set(["matter.raise", "round.open", "round.add", "round.seat", "round.say", "round.close", "round.live", "layer.set"]);
  const VOICE = new Set(["matter.answer", "matter.pass", "matter.undo", "matter.way"]);
  function normRealms(v) {
    return (Array.isArray(v) ? v : []).map((r) => ({ at: toSegs(r && r.at), until: Number(r && r.until) || 0 })).filter((r) => r.at.length && r.until > Date.now()).slice(-REALM_MAX);
  }
  const plain = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const within = (segs, root) => root.length <= segs.length && root.every((x, i) => x === segs[i]);
  /** null = nothing civic here; else what it touches: { kind: "raw" | "speak" | "voice", at: [segs], ref, o }. */
  function civicOf(k, op, args) {
    const ref = op === "call" ? String(args[0] || "").trim() : op, list = op === "call" ? (Array.isArray(args[1]) ? args[1] : [args[1]]) : args;
    if (op === "call" && (SPEAK.has(ref) || VOICE.has(ref))) {
      const o = Object.assign({}, plain(list[0]), ref === "matter.raise" ? plain(list[1]) : {});
      if (ref === "matter.way" && !o.save && !o.drop && !o.flush) return null;
      const at = [o.at, o.path, o.up, ...[].concat(o.matter ? [o.matter] : []), ...(Array.isArray(o.agenda) ? o.agenda : []), ...(Array.isArray(o.matters) ? o.matters : []), ...(Array.isArray(o.paths) ? o.paths : [])].filter((x) => x != null && x !== "").map(toSegs).filter((x) => x.length);
      for (const s of Array.isArray(o.seats) ? o.seats : o.seat ? [o.seat] : []) { const p = plain(s).round || plain(s).path || plain(s).realm; if (p) at.push(toSegs(p)); }
      return { kind: VOICE.has(ref) ? "voice" : "speak", at, ref, o, vague: !!(o.pile || o.piles || o.batch || o.save || o.drop || o.flush) };
    }
    if (op === "call" && /^(matter|round|layer|people|relation|topic)\./.test(ref)) return null;
    const p0 = plain(list[0]), cand = [list[0], op === "moveTree" || ref === "db.move" ? list[1] : null, op === "call" && Array.isArray(args[1]) ? args[1] : null, p0.path, p0.to, p0.from, ...(Array.isArray(p0.paths) ? p0.paths : [])];
    const at = cand.filter((x) => typeof x === "string" || (Array.isArray(x) && x.every((y) => typeof y === "string"))).map(toSegs).filter((s) => s.some((x) => CIVIC_SEG.has(x)));
    return at.length ? { kind: "raw", at, ref, o: p0 } : null;
  }
  const say3 = (en, tw, cn) => (window.LT.Lang && LT.Lang.t ? LT.Lang.t(en, tw, cn) : en);
  const lang1 = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? String(v[String((window.LT.Lang && LT.Lang.code && LT.Lang.code()) || "en").toLowerCase()] || v.en || Object.values(v)[0] || "") : "");
  async function civicOk(k, app, pol, c) {
    if (comesWith(app.key)) return true;
    const own = c.at.length > 0 && !c.vague && c.at.every((s) => within(s, app.path));
    if (c.kind === "raw") {
      if (own && !c.at.some((s) => s.includes(".r"))) return true;
      throw denied("civic");
    }
    const helper = !!(LT.Mi && LT.Mi.isAgent && LT.Mi.isAgent(k, app.path));
    const table = c.kind === "voice" && own && LT.Round && LT.Round.onTable ? (await Promise.all(c.at.map((p) => LT.Round.onTable(k, p)))).some(Boolean) : false;
    if (own && !table) return true;
    const realms = normRealms(pol.realms), far = c.at.filter((s) => !within(s, app.path));
    if (!c.vague && (c.kind === "speak" || helper) && !table && far.length && far.every((s) => realms.some((r) => within(s, r.at)))) return true;
    const s = st(k), spot = (far[0] || c.at[0] || []).filter(Boolean), cut = spot.findIndex((x) => x.startsWith(".")), realm = cut > 0 ? spot.slice(0, cut) : spot, no = app.key + "\n" + c.kind + "\n" + realm.join("/");
    if (!s.civicNo) s.civicNo = new Map();
    if ((s.civicNo.get(no) || 0) > Date.now()) return false;
    const busy = app.key + "\ncivic"; if (s.asking.has(busy)) return null; // each one is its own question, never answered by another's press
    const one = c.kind === "voice" && c.at[0] ? await k.call("matter.get", { path: c.at[0] }).catch(() => null) : null;
    const what = c.kind === "voice" ? lang1(one && one.text) || c.ref : lang1(c.o.title) || lang1(c.o.text) || lang1(plain(c.o.body).text) || c.ref;
    const act = c.kind === "voice" && one ? lang1(((one.acts || []).find((x) => x.id === c.o.act) || {}).label) || String(c.o.act || "") : "";
    const more = c.at.length > 1 && c.kind === "voice" ? " ×" + c.at.length : "";
    const text = "“" + app.name + "” → /" + realm.join("/") + "\n" + String(what).slice(0, 160) + more + (act ? "\n✓ " + act.slice(0, 60) : "");
    const stand = !c.vague && realm.length && (c.kind === "speak" || helper) && far.length;
    const choices = [{ id: "once", label: c.kind === "voice" ? say3("Sign", "簽署", "签署") : say3("This once", "這一次", "这一次") }].concat(stand ? [{ id: "here", label: say3("Here, " + REALM_DAYS + " days", "此處 " + REALM_DAYS + " 天內", "此处 " + REALM_DAYS + " 天内") }] : [], [{ id: "no", label: say3("No", "不要", "不要") }]);
    const id = app.key.replace(/\//g, "-") + "-civic-" + (s.civicN = (s.civicN || 0) + 1); let ext = null; const extP = new Promise((r) => { ext = r; });
    if (!s.pendingAsks) s.pendingAsks = new Map();
    s.pendingAsks.set(id, { id, app: app.path.slice(), name: app.name, cap: "civic", label: LABEL.civic, need: text, ts: Date.now(), resolve: (v) => ext(v === "allow" ? "once" : v === "deny" ? "no" : v) });
    if (k.emit) k.emit("gate.ask", { id, app: app.path.slice(), cap: "civic", open: true });
    const p = (async () => {
      const ui = window.LT && LT.ui, pick = await Promise.race([ui && typeof ui.choice === "function" ? ui.choice(text, choices) : new Promise(() => {}), extP]);
      if (pick === "here" && stand) { await setPolicy(k, app.path, { realms: realms.filter((r) => !within(r.at, realm)).concat({ at: realm, until: Date.now() + REALM_DAYS * 864e5 }) }); return true; }
      if (pick === "once") return true;
      if (pick === "no") { s.civicNo.set(no, Date.now() + NO_MS); return false; }
      return null;
    })().finally(() => { s.asking.delete(busy); s.pendingAsks.delete(id); if (k.emit) k.emit("gate.ask", { id, app: app.path.slice(), cap: "civic", open: false }); });
    s.asking.set(busy, p); return p;
  }

  // ---- reach ---------------------------------------------------------------------------------
  function normReach(v) {
    if (!v || typeof v !== "object") return null;
    const list = (x) => (Array.isArray(x) ? x.map((e) => String(e || "").trim().replace(/^\/+/, "")).filter(Boolean) : null);
    const out = { read: list(v.read), write: list(v.write) };
    return out.read || out.write ? out : null;
  }
  function reachRoots(k, appPath, list) {
    if (!Array.isArray(list) || list.includes("*")) return null;
    return list.map((e) => (e === "@workspace"
      ? ((LT.Mi && LT.Mi.workspaceOf(k, appPath)) || k.appStatePath(nameOf(appPath)))
      : toSegs(e)));
  }
  function inRoots(segs, roots) {
    return roots.some((r) => r.length <= segs.length && r.every((x, i) => x === segs[i]));
  }
  function reachCheck(k, appPath, pol, segs, mode) {
    if (!pol.reach) return true;
    const roots = reachRoots(k, appPath, pol.reach[mode]);
    return !roots || inRoots(segs, roots);
  }
  async function reachOk(k, appPath, path, mode) {
    return reachCheck(k, toSegs(appPath), await policy(k, appPath), toSegs(path), mode === "write" ? "write" : "read");
  }
  /** Path-less writes (config, trust links…) need unlimited write reach — except asking the OS
   *  about agents (mi.*), telling the user (notify.*) or messaging an agent. */
  function reachExempt(k, op, args) {
    if (op !== "call") return false;
    const ns = String(args[0] || "").split(".")[0];
    return ns === "mi" || ns === "notify" || !!(LT.Mi && LT.Mi.isAgent(k, ["hub", "engine", "mi", ns]));
  }

  async function loadRecords(k, path) {
    const s = st(k);
    const key = keyOf(path);
    if (!s.rec.has(key)) {
      const saved = await k.local.get(["os", "audit", ...toSegs(path)]).catch(() => null);
      if (!s.rec.has(key)) s.rec.set(key, Array.isArray(saved) ? saved.slice(-RECORD_MAX) : []);
    }
    return s.rec.get(key);
  }
  function flushSoon(k) {
    const s = st(k);
    if (s.flushT) return;
    s.flushT = setTimeout(async () => {
      s.flushT = 0;
      const keys = [...s.dirty];
      s.dirty.clear();
      for (const key of keys) {
        await k.local.set(["os", "audit", ...key.split("/")], s.rec.get(key) || []).catch(() => {});
      }
    }, FLUSH_MS);
  }
  function record(k, app, pol, entry) {
    if (!pol.record) return;
    const s = st(k);
    const list = s.rec.get(app.key);
    if (!list) return;
    list.push(Object.assign({ ts: Date.now() }, entry));
    if (list.length > RECORD_MAX) list.splice(0, list.length - RECORD_MAX);
    s.dirty.add(app.key);
    flushSoon(k);
  }
  function count(k, app, op) {
    const s = st(k);
    let m = s.reads.get(app.key);
    if (!m) { m = new Map(); s.reads.set(app.key, m); }
    m.set(op, (m.get(op) || 0) + 1);
  }
  async function records(k, path) {
    return (await loadRecords(k, path)).slice();
  }
  async function clearRecords(k, path) {
    const s = st(k);
    const key = keyOf(path);
    s.rec.set(key, []);
    s.reads.delete(key);
    await k.local.set(["os", "audit", ...toSegs(path)], []).catch(() => {});
  }

  function hint(v) {
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string")) return "/" + v.join("/");
    if (typeof v === "string" && (v.includes("/") || v.includes("\n"))) return "/" + toSegs(v).join("/");
    return "";
  }
  function pathHint(op, args) {
    if (op === "call") {
      const p = args[1];
      return Array.isArray(p) ? hint(p[0]) || hint(p) : hint(p);
    }
    return hint(args[0]);
  }

  function callCap(k, ref, params) {
    const s = String(ref || "").trim();
    const i = s.indexOf(".");
    const ns = i < 0 ? "ops" : s.slice(0, i);
    const m = i < 0 ? s : s.slice(i + 1);
    if (s === "geo.watch") {
      const on = Array.isArray(params) ? params[0] : (params && typeof params === "object" ? params.on : params);
      return on ? "geo" : "read";
    }
    if (s === "bond.word") {
      const o = Array.isArray(params) ? params[0] : params;
      return (o && typeof o === "object" && (o.sign || o.adopt != null)) ? "bond" : "read";
    }
    if (CALL_CAPS[s]) return CALL_CAPS[s];
    if (ns === "shell" || ns === "perm") return "shell";
    if (ns === "device") return "device";
    if (ns === "session" || ns === "remote") return "system";
    if (k._methodReadOnly(ns, m)) return "read";
    if (ns === "net") return "net";
    if (ns === "key") return "key";
    if (ns === "bond") return "bond";
    if (ns === "outer") return "outer";
    return "write";
  }

  /** Shell chrome requests are about the calling app, whatever is focused right now. */
  function withCaller(app, ref, params) {
    const list = Array.isArray(params) ? params.slice() : (params === undefined ? [] : [params]);
    const at = ref === "shell.desktop" ? 0 : 1;
    if (ref === "shell.fullscreen" && !list.length) list.push(undefined);
    const o = list[at] && typeof list[at] === "object" && !Array.isArray(list[at]) ? list[at] : {};
    list[at] = Object.assign({}, o, { app: app.path.slice() });
    return list;
  }
  function ownPath(app, path, op) {
    if (keyOf(path) !== app.key) throw new Error(op + " is limited to the app's own path /" + app.key);
  }

  function resolveOp(k, app, pol, op, args) {
    if (op === "call") {
      const ref = String(args[0] || "").trim();
      if (ref === "app.ask") {
        const p = args[1];
        ownPath(app, Array.isArray(p) ? (p[0] && p[0].path) || p[0] : (p && p.path) || p, "app.ask");
      }
      if (HOST_ONLY.has(ref)) return { cap: "read", run: null };
      const nsDot = ref.indexOf(".");
      const nsName = nsDot < 0 ? "" : ref.slice(0, nsDot);
      if (nsName && nsName !== "svc" && serviceNamespaces(k).has(nsName)) {
        if (!ownNodeApp(k, app.path)) throw new Error(nsName + " is limited to this node's apps and agents");
        const params = args[1] == null ? undefined : args[1];
        const method = ref.slice(nsName.length + 1);
        const cap = k._methodReadOnly(nsName, method) ? "read" : "write";
        return { cap, run: () => k.call(ref, params) };
      }
      if (ref.startsWith("svc.")) {
        const prog = isProg(k, app.path);
        const dash = isMgr(k, app.path);
        if (!prog && !(dash && DASH_SVC.has(ref))) throw new Error("svc is limited to service programs");
        if (dash && !prog && !DASH_SVC.has(ref)) throw new Error("svc is limited to service programs");
        return { cap: "read", run: async () => {
          if (HOST_SVC.has(ref)) {
            const n = native();
            const info = n ? await n.invoke("info").catch(() => null) : null;
            const caps = info && Array.isArray(info.capabilities) ? info.capabilities : [];
            if (!caps.includes("svc")) throw new Error("needs a service host");
          }
          let params = args[1] == null ? undefined : args[1];
          const stamp = ref.startsWith("svc.ws") || ref.startsWith("svc.http") || ref.startsWith("svc.file") || ref === "svc.env"
            || ref === "svc.report" || ref === "svc.log" || ref === "svc.http2.request";
          if (prog && stamp) {
            const svc = app.path[app.path.length - 1];
            params = Object.assign({}, params && typeof params === "object" && !Array.isArray(params) ? params : {}, { svc });
          }
          return k.call(ref, params);
        } };
      }
      if (PORT_ONLY.has(ref) && app.key !== (LT.DEFAULTS.portPath || ["hub", "engine", "port"]).join("/")) throw new Error(ref + " belongs to Port");
      let params = args[1] == null ? undefined : args[1];
      const dev = deviceOp(k, app, ref, params);
      if (dev) return dev;
      if (ref === "shell.fullscreen" || ref === "shell.desktop" || ref === "shell.open") params = withCaller(app, ref, params);
      if (ref.startsWith("media.")) {
        const o = Array.isArray(params) ? params[0] : params;
        const base = o && typeof o === "object" && !Array.isArray(o) ? o : (o == null ? {} : { room: o });
        const p = Object.assign({}, base, { by: app.path.slice() });
        const cam = MEDIA_CAPTURE[ref];
        if (cam) {
          return { cap: "mic", run: async () => {
            if (cam(p)) {
              const ok = await allowed(k, app, pol, "camera");
              record(k, app, pol, { op: ref, cap: "camera", ok: !!ok, err: ok ? undefined : "denied" });
              if (!ok) { if (ok === false) notice(k, app, "camera"); throw denied("camera"); }
            }
            return k.call(ref, p);
          } };
        }
        params = p;
      }
      if (ref === "pkg.track" || ref === "pkg.publish") {
        const o = Array.isArray(params) ? params[0] : params;
        params = Object.assign({}, o && typeof o === "object" && !Array.isArray(o) ? o : {}, { by: app.path.slice() });
      }
      if (ref === "net.pace") {
        const o = Array.isArray(params) ? params[0] : params;
        params = Object.assign({}, o && typeof o === "object" ? o : {}, { by: app.key });
      }
      if (ref.startsWith("mi.")) {
        const o = Array.isArray(params) ? params[0] : params;
        params = Object.assign({}, o && typeof o === "object" && !Array.isArray(o) ? o : (o == null ? {} : { id: o }), { by: app.path.slice() });
      }
      if (ref.startsWith("bond.") || ref.startsWith("outer.") || ref.startsWith("matter.") || ref.startsWith("round.") || ref === "relation.open" || ref === "relation.pick" || ref.startsWith("action.")) {
        if (ref === "matter.raise" && Array.isArray(params) && params.length >= 2) {
          const opts = params[1] && typeof params[1] === "object" && !Array.isArray(params[1]) ? Object.assign({}, params[1]) : {};
          opts._by = app.path.slice();
          params = [params[0], opts];
        } else {
          const o = Array.isArray(params) ? params[0] : params;
          const clean = o && typeof o === "object" && !Array.isArray(o) ? Object.assign({}, o) : {};
          clean._by = app.path.slice();
          params = clean;
        }
      }
      // On-device model: no Network switch. Still recorded (cap "device" is in the MI log).
      if (ref === "mi.prompt") {
        return {
          cap: "net",
          capAsync: async () => {
            try { return await window.LT.Mi.promptCap(k, params); }
            catch { return "net"; }
          },
          run: () => k.call(ref, params),
        };
      }
      // The request is kept either way; the shell hides the button only while the stance is true,
      // so a later Services change applies without the app asking again.
      if (ref === "shell.fullscreen" && params[1].fab === false) {
        return { cap: "shell", run: async () => {
          if (k.kiosk(app.path) === true) {
            const ok = await hideFabAllowed(k, app);
            record(k, app, pol, { op: ref, cap: "kiosk", at: "fab:false", ok, err: ok ? undefined : "denied" });
          }
          return k.call(ref, params);
        } };
      }
      return { cap: callCap(k, ref, args[1]), run: () => k.call(ref, params) };
    }
    const cap = OPS[op];
    if (!cap) return { cap: "read", run: null };
    if (op.startsWith("local.")) return { cap, run: () => localOp(k, app, op.slice(6), args) };
    if (op === "peer.send") return { cap, run: () => peerSend(k, app, args) };
    if (op === "peer.online") {
      return { cap, run: () => {
        const p = k.p2p && k.p2p.byPub.get(String(args[0] || "").toLowerCase());
        return !!(p && p.authed);
      } };
    }
    if (op === "ask") {
      const o = args[0];
      ownPath(app, (o && typeof o === "object" && !Array.isArray(o)) ? o.path : o, "ask");
    }
    if (op === "ensureApp") {
      ownPath(app, args[0], "ensureApp");
      const row = k._installRow(toSegs(args[0]));
      if (!(row && row.on && row.background)) throw new Error("background service not granted for /" + app.key);
    }
    if (op === "post" && pol.net === "deny") args = [args[0], args[1], null];
    const dot = op.lastIndexOf(".");
    const obj = dot < 0 ? k : k[op.slice(0, dot)];
    const fn = obj && obj[dot < 0 ? op : op.slice(dot + 1)];
    if (typeof fn !== "function") return { cap, run: null };
    return { cap, run: () => fn.apply(obj, args) };
  }

  function localBase(app) { return ["app", ...app.path]; }
  function keySegs(key) {
    const p = LineTree.toPath(key == null ? "" : key);
    return p.split("\n").filter(Boolean);
  }
  async function localOp(k, app, m, args) {
    const base = localBase(app);
    if (m === "keys") {
      const pre = base.join("\n") + "\n";
      const all = await k.local.keys([...base, ...(args[0] == null ? [] : keySegs(args[0]))]);
      return all.filter((x) => x.startsWith(pre)).map((x) => x.slice(pre.length));
    }
    const segs = keySegs(args[0]);
    if (!segs.length) throw new Error("local key required");
    if (m === "get") return k.local.get([...base, ...segs]);
    if (m === "set") return k.local.set([...base, ...segs], args[1]);
    if (m === "del") return k.local.del([...base, ...segs]);
    throw new Error("unknown local." + m);
  }

  async function peerSend(k, app, args) {
    const [pub, frame, bytes, opts] = args;
    const t = String((frame && frame.t) || "");
    if (!t.startsWith(app.name + ".")) throw new Error("frame.t must start with “" + app.name + ".”");
    if (OS_FRAMES.has(app.name)) throw new Error("frame channel reserved by the OS: " + app.name);
    const o = opts && typeof opts === "object" ? opts : {};
    if (paceOf(k)) await paceOf(k).onActiveWrite("", pub);
    const peer = o.live
      ? k.p2p && k.p2p.byPub.get(String(pub || "").toLowerCase())
      : await k.reach(pub, o.tid, o.ms);
    return !!(peer && peer.authed && peer.send(frame, bytes == null ? undefined : bytes) !== false);
  }

  async function consent(k, app, cap, save) {
    const s = st(k);
    const key = app.key + "\n" + cap;
    if (s.asking.has(key)) return s.asking.get(key);
    if (!s.pendingAsks) s.pendingAsks = new Map();
    const id = app.key.replace(/\//g, "-") + "-" + cap;
    let extResolve = null;
    const extPromise = new Promise((res) => { extResolve = res; });
    s.pendingAsks.set(id, {
      id, app: app.path.slice(), name: app.name, cap, label: LABEL[cap] || cap,
      need: NEED[cap] || cap, ts: Date.now(), resolve: extResolve,
    });
    if (k.emit) k.emit("gate.ask", { id, app: app.path.slice(), cap, open: true });
    const p = (async () => {
      const ui = window.LT && LT.ui;
      const uiPromise = ui && typeof ui.choice === "function"
        ? ui.choice("“" + app.name + "” wants to " + NEED[cap] + ".", [
          { id: "allow", label: "Allow" },
          { id: "deny", label: "Don't allow" },
        ])
        : Promise.resolve(false);
      const pick = await Promise.race([uiPromise, extPromise]);
      if (pick == null) return null;
      const yes = pick === true || pick === "allow" || pick === 0;
      if (save) await save(yes);
      else await setPolicy(k, app.path, { [cap]: yes ? "allow" : "deny" });
      return yes;
    })().finally(() => {
      s.asking.delete(key);
      if (s.pendingAsks) s.pendingAsks.delete(id);
      if (k.emit) k.emit("gate.ask", { id, app: app.path.slice(), cap, open: false });
    });
    s.asking.set(key, p);
    return p;
  }
  function pendingAsks(k) {
    const s = st(k);
    if (!s.pendingAsks) return [];
    return [...s.pendingAsks.values()].map(({ id, app, name, cap, label, need, ts }) => ({ id, app: app.slice(), name, cap, label, need, ts }));
  }
  async function resolveAsk(k, id, allow) {
    const s = st(k);
    const rec = s.pendingAsks && s.pendingAsks.get(String(id || ""));
    if (!rec) return false;
    rec.resolve(allow === "here" ? "here" : allow ? "allow" : "deny");
    return true;
  }
  async function hideFabAllowed(k, app) {
    if (k.kiosk(app.path) !== true) return false;
    const v = k.hideFab(app.path);
    if (v != null) return v;
    return consent(k, app, "kiosk", (yes) => k.setHideFab(app.path, yes));
  }
  async function allowed(k, app, pol, cap) {
    if (SWITCH.has(cap)) return pol[cap] !== "deny";
    if (!ASK.has(cap)) return true;
    if (pol[cap] === "allow") return true;
    if (pol[cap] === "deny") return false;
    return consent(k, app, cap);
  }
  function notice(k, app, cap) {
    const s = st(k);
    const key = app.key + "\n" + cap;
    const now = Date.now();
    if (now - (s.noticed.get(key) || 0) < NOTICE_MS) return;
    s.noticed.set(key, now);
    const ui = window.LT && LT.ui;
    if (ui && ui.alert) ui.alert(app.name + ": " + (cap === "reach" ? "outside its reach" : LABEL[cap] + " is off") + " — Access");
  }
  function denied(cap) {
    const e = new Error("permission denied: " + (LABEL[cap] || cap));
    e.name = "PermissionDenied";
    e.kind = cap;
    return e;
  }

  /** One guest request. app = { path, name, key } from the frame that sent it. */
  async function exec(k, app, op, args) {
    await refreshSvc(k);
    const a = Array.isArray(args) ? args : [];
    const pol = await policy(k, app.path);
    await loadRecords(k, app.path);
    const resolved = resolveOp(k, app, pol, String(op || ""), a);
    const run = resolved.run;
    let cap = resolved.cap;
    if (!run) throw new Error("not available to apps: " + op);
    if (typeof resolved.capAsync === "function") cap = await resolved.capAsync();
    if (tiesPath(k, String(op || ""), a)) cap = "ties";
    const label = op === "call" ? String(a[0] || "") : String(op);
    const mode = cap === "read" ? "read" : cap === "write" || cap === "ties" ? "write" : "";
    if (mode && pol.reach) {
      const at = pathHint(op, a);
      const out = at ? !reachCheck(k, app.path, pol, toSegs(at), mode)
        : mode === "write" && !!reachRoots(k, app.path, pol.reach.write) && !reachExempt(k, op, a);
      if (out) {
        notice(k, app, "reach");
        record(k, app, pol, { op: label, cap: "reach", at, ok: false, err: "outside " + mode + " reach" });
        throw denied("reach");
      }
    }
    const civic = civicOf(k, String(op || ""), a);
    if (civic) {
      let yes = false, why = "denied";
      try { yes = await civicOk(k, app, pol, civic); if (yes === null) why = "dismissed"; } catch (e) { if (e.kind !== "civic") throw e; }
      if (!yes) { record(k, app, pol, { op: label, cap: "civic", at: civic.at[0] ? "/" + civic.at[0].join("/") : "", ok: false, err: why }); throw denied("civic"); }
    }
    const ok = await allowed(k, app, pol, cap);
    if (!ok) {
      // null = the user closed the sheet: policy stays Ask, so no "is off" notice.
      if (ok === false) notice(k, app, cap);
      record(k, app, pol, { op: label, cap, at: pathHint(op, a), ok: false, err: ok === null ? "dismissed" : "denied" });
      throw denied(cap);
    }
    if (!RECORDED.has(cap)) {
      count(k, app, label);
      if (LOOKS.test(label) && paceOf(k)) paceOf(k).noteCall(app.key, op, a);
      return run();
    }
    try {
      const v = await run();
      record(k, app, pol, { op: label, cap, at: pathHint(op, a), ok: true });
      return v;
    } catch (e) {
      record(k, app, pol, { op: label, cap, at: pathHint(op, a), ok: false, err: String((e && e.message) || e).slice(0, 160) });
      throw e;
    }
  }
  function eventOk(k, app, ev) {
    if (String(ev || "").startsWith("svc.")) return isProg(k, app.path);
    const cap = EVENT_CAPS[String(ev || "")];
    if (!cap) return true;
    if (cached(k, app.path)[cap] !== "allow") return false;
    return cap !== "geo" || st(k).geo.has(app.key);
  }

  // ---- OS device services (host-only hardware; apps reach them through the gate) ----------
  function native() {
    const n = window.EUSNative;
    return n && typeof n.invoke === "function" ? n : null;
  }
  function geoErr(kind) {
    const e = new Error(kind === "denied" ? "Location permission denied" : "Enable location in settings");
    e.name = "GeoBlocked";
    e.kind = kind;
    return e;
  }
  function mountGeo(k) {
    let on = false;
    let unsub = null;
    let browserId = null;
    const emit = (pos) => {
      if (!pos || typeof pos.lat !== "number") return;
      if (paceOf(k)) paceOf(k).setSelf("earth", pos);
      k.emit("geo.pos", { lat: pos.lat, lng: pos.lng, acc: pos.acc != null ? pos.acc : null, ts: pos.ts || Date.now() });
    };
    k.svc("geo", {
      async once() {
        const n = native();
        if (n) {
          const r = await n.invoke("geo.once");
          if (r && r.denied) throw geoErr("denied");
          if (r && r.needsSetting) throw geoErr("settings");
          if (r && typeof r.lat === "number") return Object.assign({ lat: r.lat, lng: r.lng, acc: r.acc != null ? r.acc : null }, typeof r.city === "string" && r.city ? { city: r.city.slice(0, 80) } : {});
        }
        if (!navigator.geolocation) throw new Error("location unavailable");
        return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
          (e) => reject(e && e.code === 1 ? geoErr("denied") : new Error((e && e.message) || "position failed")),
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }));
      },
      async watch(want) {
        const v = want && typeof want === "object" ? !!want.on : !!want;
        const n = native();
        if (v && !on) {
          if (n) {
            if (n.on && !unsub) unsub = n.on("geo.pos", emit);
            let r;
            try { r = await n.invoke("geo.watch", { on: true }); }
            catch (e) {
              if (unsub) { try { unsub(); } catch {} unsub = null; }
              throw e;
            }
            if (r && (r.denied || r.needsSetting)) {
              if (unsub) { try { unsub(); } catch {} unsub = null; }
              throw geoErr(r.denied ? "denied" : "settings");
            }
          } else if (navigator.geolocation) {
            browserId = navigator.geolocation.watchPosition(
              (p) => emit({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
              () => {
                if (browserId != null && navigator.geolocation) navigator.geolocation.clearWatch(browserId);
                browserId = null;
                on = false;
              }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
          } else throw new Error("location unavailable");
          on = true;
        } else if (!v && on) {
          if (n) {
            try { await n.invoke("geo.watch", { on: false }); } catch {}
            if (unsub) { try { unsub(); } catch {} unsub = null; }
          }
          if (browserId != null && navigator.geolocation) navigator.geolocation.clearWatch(browserId);
          browserId = null;
          on = false;
        }
        return { on };
      },
    }, {
      _hint: "location (asks the user once per app)",
      once: { hint: "one position {lat,lng,acc}", sig: "" },
      watch: { hint: "live positions → event geo.pos", sig: "<on>" },
    });
  }
  function mountMic(k) {
    let rec = null;
    const end = () => {
      if (!rec) return;
      try { rec.stream.getTracks().forEach((t) => t.stop()); } catch {}
      clearTimeout(rec.cap);
    };
    k.svc("mic", {
      async start(opts) {
        if (rec) throw new Error("microphone busy");
        const md = navigator.mediaDevices;
        if (!md || !md.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("microphone unavailable");
        const stream = await md.getUserMedia({ audio: true });
        const mime = MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "";
        const r = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        const chunks = [];
        const t0 = Date.now();
        r.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
        const done = new Promise((resolve) => {
          r.onstop = async () => {
            const type = r.mimeType || mime || "audio/webm";
            const blob = new Blob(chunks, { type });
            resolve({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: type, ms: Date.now() - t0 });
          };
        });
        r.start();
        const maxMs = Math.max(1000, Math.min(600000, Number(opts && opts.maxMs) || 60000));
        rec = { r, stream, done, cap: setTimeout(() => { if (r.state === "recording") r.stop(); }, maxMs) };
        return { on: true, mime: r.mimeType || mime };
      },
      async stop() {
        if (!rec) return null;
        const cur = rec;
        if (cur.r.state === "recording") cur.r.stop();
        const out = await cur.done;
        end();
        rec = null;
        return out;
      },
      cancel() {
        if (!rec) return false;
        try { if (rec.r.state === "recording") rec.r.stop(); } catch {}
        end();
        rec = null;
        return true;
      },
    }, {
      _hint: "microphone recording (asks the user once per app)",
      start: { hint: "start recording", sig: "[opts.maxMs]" },
      stop: { hint: "stop → {bytes,mime,ms}", sig: "" },
      cancel: { hint: "discard recording", sig: "" },
    });
  }
  function copyText(text) {
    const s = String(text == null ? "" : text);
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(s).then(() => true);
    const ta = document.createElement("textarea");
    ta.value = s;
    ta.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return Promise.resolve(ok);
  }
  function mountDevice(k) {
    let caps = null;
    // Banners go to one outlet (host shell or browser adapter, see LT.Native.outlet); a
    // browser's capabilities follow its live permission, so only a host's are cached.
    const outlet = () => (LT.Native && typeof LT.Native.outlet === "function" ? LT.Native.outlet() : native());
    const capsOf = (o) => o.invoke("info").then((i) => (i && Array.isArray(i.capabilities) ? i.capabilities : []), () => []);
    const hostCaps = () => {
      const n = native();
      if (!n) { const o = outlet(); return o ? capsOf(o) : Promise.resolve([]); }
      if (!caps) caps = capsOf(n);
      return caps;
    };
    const withCap = async (cap, fn) => ((await hostCaps()).includes(cap) ? fn(outlet()) : false);
    const permit = (method) => {
      const o = outlet();
      if (!o) return Promise.resolve("unsupported");
      return o.invoke(method).then((r) => (r && r.state) || (r && r.granted ? "granted" : "default"), () => "unsupported");
    };
    const o0 = outlet();
    if (o0 && typeof o0.on === "function") o0.on("notify.open", () => k.emit("notify.tap"));
    k.svc("device", {
      async info() {
        const n = native();
        return {
          native: !!n,
          platform: n ? "native" : "browser",
          phone: !!(window.LT && LT.chrome && LT.chrome.isPhone && LT.chrome.isPhone()),
          capabilities: (await hostCaps()).slice(),
        };
      },
      notify(note) {
        const o = note && typeof note === "object" ? note : {};
        return withCap("notify.local", async (n) => {
          const p = { id: String(o.id || Date.now()), title: String(o.title || ""), body: String(o.body || "") };
          if (o.thread) p.thread = String(o.thread).slice(0, 64);
          if (o.open && typeof o.open === "object") p.open = o.open;
          if (o.silent) p.silent = true;
          await n.invoke("notify.local", p);
          return true;
        });
      },
      unnotify(ids) {
        const p = ids === "*" ? { all: true } : { ids: (Array.isArray(ids) ? ids : [ids]).filter((x) => x != null).map(String) };
        return withCap("notify.cancel", async (n) => { await n.invoke("notify.cancel", p); return true; });
      },
      badge(count) {
        return withCap("notify.badge", async (n) => { await n.invoke("notify.badge", { n: Math.max(0, Number(count) | 0) }); return true; });
      },
      async taps() {
        const r = await withCap("notify.open", (n) => n.invoke("notify.take"));
        return Array.isArray(r) ? r : [];
      },
      notifyState: () => permit("notify.permission"),
      notifyAllow: () => permit("notify.requestPermission"),
      async settings() {
        const n = native();
        if (!n) return false;
        await n.invoke("shell.settings");
        return true;
      },
      copy: (text) => copyText(text),
      /** What the person copied, read once, at his press. */
      async paste() { if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error("clipboard not available"); return String(await navigator.clipboard.readText()).slice(0, 20000); },
      openUrl(url) {
        const u = String(url || "").trim();
        if (!/^(https?:|mailto:|tel:|sms:)/i.test(u)) throw new Error("openUrl allows http(s), mailto, tel, sms");
        window.open(u, "_blank", "noopener");
        return true;
      },
    }, {
      _hint: "this device: banner, settings, clipboard, links",
      info: { hint: "native host? phone? capabilities", sig: "", readOnly: true },
      notify: { hint: "system banner (host shell or browser); same id replaces", sig: "<json>" },
      unnotify: { hint: "remove system banners", sig: "<id[]|*>" },
      badge: { hint: "app icon badge", sig: "<n>" },
      taps: { hint: "take tapped banners → [{id,open}] (shell)", sig: "" },
      notifyState: { hint: "system banners allowed? granted|denied|default|unsupported", sig: "", readOnly: true },
      notifyAllow: { hint: "ask the user to allow system banners (browsers: from a tap)", sig: "" },
      settings: { hint: "open host settings", sig: "" },
      copy: { hint: "copy text", sig: "<text>" },
      openUrl: { hint: "open link outside EUS", sig: "<url>" },
    });
    k.svc("qr", {
      svg: (text, px) => LT.QR.svg(String(text == null ? "" : text), Number(px) || 180),
    }, {
      _hint: "QR rendering",
      svg: { hint: "QR code as SVG markup", sig: "<text> [px]", readOnly: true },
    });
    k.svc("session", {
      quit: () => (LT.quitNow ? LT.quitNow(k) : false),
      drop: () => (LT.dropNow ? LT.dropNow(k) : false),
    }, {
      _hint: "this sign-in",
      quit: { hint: "sign out", sig: "" },
      drop: { hint: "delete this identity from the device (asks first)", sig: "" },
    });
    k.svc("perm", {
      panel: (path, opts) => panel(k, path, opts),
    }, {
      _hint: "per-app access and records (OS sheet; only the user changes it)",
      panel: { hint: "open Access & records for an app", sig: "<path>" },
    });
  }
  function mountSvc(k) {
    refreshSvc(k).catch(() => {});
    const n0 = native();
    if (n0 && typeof n0.on === "function") {
      n0.on("svc.ws", (ev) => k.emit("svc.ws", ev));
    }
    k.svc("svc", {
      async status() {
        const n = native();
        const info = n ? await n.invoke("info").catch(() => null) : null;
        const caps = info && Array.isArray(info.capabilities) ? info.capabilities : [];
        const config = (await k.local.get(["os", "svc"]).catch(() => null)) || {};
        st(k).svcRows = parseSvcRows(config);
        let live = null;
        if (caps.includes("svc")) live = await n.invoke("svc.status").catch(() => null);
        return { host: caps.includes("svc"), config, live };
      },
      async config(patch) {
        const cur = (await k.local.get(["os", "svc"]).catch(() => null)) || {};
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) return cur;
        const next = Object.assign({}, cur);
        for (const [key, val] of Object.entries(patch)) {
          if (key === "svc") continue;
          if (val && typeof val === "object" && !Array.isArray(val)) next[key] = Object.assign({}, next[key], val);
          else next[key] = val;
        }
        await k.local.set(["os", "svc"], next);
        st(k).svcRows = parseSvcRows(next);
        return next;
      },
      async start(q) {
        const cur = (await k.local.get(["os", "svc"]).catch(() => null)) || {};
        const path = resolveServicePath(q, cur);
        if (!path) throw new Error("need service");
        const name = path[path.length - 1];
        const key = serviceRowKey(path, cur);
        const prev = cur[key] && typeof cur[key] === "object" && !Array.isArray(cur[key]) ? cur[key] : {};
        const row = Object.assign({}, prev, { enabled: true, path: path.slice() });
        if (q && q.port) row.port = Number(q.port) | 0;
        const manager = pathList(q && q.manager);
        if (manager) row.manager = manager;
        cur[key] = row;
        await k.local.set(["os", "svc"], cur);
        st(k).svcRows = parseSvcRows(cur);
        await k._setInstall(path, { name, on: true, autostart: true, background: true, menu: false }, { stance: true });
        await k.ensureApp(path);
        return { on: true, path };
      },
      async stop(q) {
        const cur = (await k.local.get(["os", "svc"]).catch(() => null)) || {};
        const path = resolveServicePath(q, cur);
        if (!path) throw new Error("need service");
        const name = path[path.length - 1];
        const key = serviceRowKey(path, cur);
        const n = native();
        if (n) {
          await n.invoke("svc.ws.close", { svc: name }).catch(() => {});
        }
        const prev = cur[key] && typeof cur[key] === "object" && !Array.isArray(cur[key]) ? cur[key] : {};
        cur[key] = Object.assign({}, prev, { enabled: false, path: path.slice() });
        await k.local.set(["os", "svc"], cur);
        st(k).svcRows = parseSvcRows(cur);
        await k.dropApp(path);
        return { on: false };
      },
      async verify(q) {
        const Id = window.LT && window.LT.Identity;
        if (!Id || typeof Id.verify !== "function") throw new Error("verify unavailable");
        return !!(await Id.verify(q && q.pub, q && q.msg, q && q.sig));
      },
      "ws.listen": (q) => native().invoke("svc.ws.listen", q || {}),
      "ws.send": (q) => native().invoke("svc.ws.send", q || {}),
      "ws.close": (q) => native().invoke("svc.ws.close", q || {}),
      "http2.request": (q) => native().invoke("svc.http2.request", q || {}),
      "file.read": (q) => native().invoke("svc.file.read", q || {}),
      "file.write": (q) => native().invoke("svc.file.write", q || {}),
      env: (q) => native().invoke("svc.env", q || {}),
      report: (q) => native().invoke("svc.report", q || {}),
      log: (q) => native().invoke("svc.log", q || {}),
      "peer.on"(ns) {
        const name = String((ns && ns.ns) || ns || "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!name) throw new Error("need namespace");
        if (!k._peerSvc) k._peerSvc = new Map();
        if (k._peerSvc.has(name)) return { ns: name };
        const off = k.frames.on(name, (peer, h) => {
          k.emit("svc.peer", {
            ns: name,
            from: peer && peer.pub ? String(peer.pub).toLowerCase() : "",
            tid: peer && (peer.traceid || peer.tid) ? String(peer.traceid || peer.tid) : "",
            frame: h && typeof h === "object" ? h : {},
          });
        });
        k._peerSvc.set(name, off);
        return { ns: name };
      },
      "peer.send"(a, b) {
        const obj = a && typeof a === "object" && !Array.isArray(a) ? a : { pub: a, frame: b };
        const pub = String(obj.pub || "").toLowerCase();
        const frame = obj.frame;
        if (!/^[0-9a-f]{64}$/.test(pub) || !frame || typeof frame !== "object") throw new Error("need pub and frame");
        k.reach(pub, obj.tid, 8000).then((peer) => {
          if (peer && peer.authed) peer.send(frame);
        }).catch(() => {});
        return { ok: true };
      },
    }, {
      _hint: "host service sockets, files, and env — allowlisted service programs only",
      status: { hint: "host svc capability, config, live listeners", sig: "", readOnly: true },
      config: { hint: "device service rows {path, enabled, port, manager?}", sig: "<json>" },
      start: { hint: "start an allowlisted service program", sig: "<path|name> [port]" },
      stop: { hint: "stop an allowlisted service program", sig: "<path|name>" },
      verify: { hint: "Ed25519 check for an EUSS login", sig: "<pub> <msg> <sig>", readOnly: true },
      "ws.listen": { hint: "WebSocket server", sig: "<port>" },
      "ws.send": { hint: "send text on a connection", sig: "<conn> <data>" },
      "ws.close": { hint: "close a connection or listener", sig: "<conn|id|svc>" },
      "http2.request": { hint: "HTTPS/HTTP2 request", sig: "<url>" },
      "file.read": { hint: "read a file in this service's data dir", sig: "<name>", readOnly: true },
      "file.write": { hint: "write a file in this service's data dir", sig: "<name> <text>" },
      env: { hint: "whitelisted env keys", sig: "<keys>", readOnly: true },
      report: { hint: "publish metrics", sig: "<metrics>" },
      log: { hint: "append or read service logs", sig: "[line]" },
      "peer.on": { hint: "receive p2p frames whose type starts with this namespace", sig: "<ns>" },
      "peer.send": { hint: "send one p2p frame to a pub; no reply is waited on", sig: "<pub> <frame>" },
    });
  }
  function mount(k) {
    mountGeo(k);
    mountMic(k);
    mountDevice(k);
    mountSvc(k);
  }

  // ---- OS sheet: Access & records -----------------------------------------------------------
  const STYLE_ID = "lt-gate-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = `
      .lt-gate{position:fixed;inset:0;z-index:100050;background:rgba(28,31,36,.42);display:flex;align-items:flex-end;justify-content:center;padding:12px 12px max(12px,var(--lt-sab,0px));font:13px var(--lt-font,system-ui,sans-serif);color:var(--lt-text,#1c1f24)}
      .lt-gate-card{width:100%;max-width:520px;max-height:min(86vh,720px);display:flex;flex-direction:column;background:var(--lt-surface,#fff);border-radius:14px;box-shadow:var(--lt-shadow,0 8px 28px rgba(0,0,0,.2));overflow:hidden}
      .lt-gate-hd{flex:none;display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--lt-border,#dadce0)}
      .lt-gate-hd b{flex:1;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-gate-hd .sub{font:11px var(--lt-mono,monospace);color:var(--lt-muted,#5c6570)}
      .lt-gate button{border:1px solid var(--lt-border,#dadce0);background:var(--lt-surface-2,#f7f8fa);color:inherit;border-radius:8px;padding:7px 12px;cursor:pointer;font:inherit;font-weight:600}
      .lt-gate-bd{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch}
      .lt-gate-sec{display:flex;align-items:center;gap:8px;padding:12px 14px 6px;font-weight:700;color:var(--lt-muted,#5c6570);text-transform:uppercase;font-size:11px;letter-spacing:.04em}
      .lt-gate-sec span{flex:1}
      .lt-gate-row{display:flex;align-items:center;gap:10px;padding:8px 14px;border-top:1px solid var(--lt-border,#eee)}
      .lt-gate-row .nm{flex:1;font-weight:600}
      .lt-gate-row .nm i{display:block;font-style:normal;font-weight:400;font-size:11px;color:var(--lt-muted,#5c6570)}
      .lt-gate-row select{font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--lt-border,#dadce0);background:var(--lt-surface-2,#f7f8fa);color:inherit}
      .lt-gate-row input[type=checkbox]{width:20px;height:20px;accent-color:var(--lt-accent,#1a73e8)}
      .lt-gate-reads{padding:4px 14px 8px;font:11px var(--lt-mono,monospace);color:var(--lt-muted,#5c6570);white-space:pre-wrap;word-break:break-word}
      .lt-gate-log{padding:0 0 10px}
      .lt-gate-log div{display:grid;grid-template-columns:64px 1fr auto;gap:8px;padding:6px 14px;border-top:1px solid var(--lt-border,#f0f0f0);font:11px var(--lt-mono,monospace)}
      .lt-gate-log div .op{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-gate-log div .op small{display:block;color:var(--lt-muted,#5c6570)}
      .lt-gate-log div.bad .st{color:var(--lt-danger,#d93025)}
      .lt-gate-log div .st{color:var(--lt-ok,#1e8e3e)}
      .lt-gate-empty{padding:10px 14px;color:var(--lt-muted,#5c6570)}
    `;
    document.head.appendChild(s);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  }
  function when(ts) {
    const d = new Date(ts || 0);
    const pad = (n) => String(n).padStart(2, "0");
    const today = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
    return d.toDateString() === today.toDateString() ? hm : (d.getMonth() + 1) + "/" + d.getDate() + " " + hm.slice(0, 5);
  }
  async function panel(k, path, opts) {
    const segs = toSegs(path);
    if (!segs.length) throw new Error("perm.panel needs an app path");
    if (typeof document === "undefined" || !document.body) throw new Error("perm.panel needs DOM");
    ensureStyle();
    const key = keyOf(segs);
    const name = nameOf(segs);
    const pol = await policy(k, segs);
    await loadRecords(k, segs);
    return new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "lt-gate";
      el.innerHTML = `<div class="lt-gate-card">
        <div class="lt-gate-hd"><div style="flex:1;min-width:0"><b>${esc(name)}</b><div class="sub">/${esc(key)}</div></div><button type="button" data-a="x">Close</button></div>
        <div class="lt-gate-bd">
          <div class="lt-gate-sec" data-sec="access"><span>Access</span></div>
          <div data-el="caps"></div>
          <div class="lt-gate-sec" data-sec="records"><span>Records</span><label style="display:flex;align-items:center;gap:6px;text-transform:none;font-weight:600;letter-spacing:0"><input type="checkbox" data-el="rec"> Record</label><button type="button" data-a="clear">Clear</button></div>
          <div class="lt-gate-reads" data-el="reads"></div>
          <div class="lt-gate-log" data-el="log"></div>
        </div></div>`;
      const close = () => {
        clearInterval(tick);
        el.remove();
        resolve(Object.assign({}, cached(k, segs)));
      };
      const capsEl = el.querySelector("[data-el=caps]");
      const paintCaps = () => {
        const p = cached(k, segs);
        capsEl.innerHTML = ["write", "net", "camera", "geo", "mic", "key", "bond", "outer", "hw", "clip", "ties"].map((c) => {
          const why = c === "net" ? "<i>Internet and peers · applies next time the app opens</i>"
            : c === "write" ? "<i>Signed writes with your key</i>"
            : c === "key" ? "<i>Grants and holdings others' machines act on, with nobody there to ask</i>"
            : c === "bond" ? "<i>Send TP across your bonds or sign lines as you</i>"
            : c === "outer" ? "<i>Make outer keys and sign plain text with them</i>"
            : c === "hw" ? "<i>Only devices you lent to apps in Port</i>" : "";
          const ctl = SWITCH.has(c)
            ? `<input type="checkbox" data-cap="${c}"${p[c] !== "deny" ? " checked" : ""}>`
            : `<select data-cap="${c}">${["ask", "allow", "deny"].map((v) =>
                `<option value="${v}"${p[c] === v ? " selected" : ""}>${v === "ask" ? "Ask" : v === "allow" ? "Allow" : "Deny"}</option>`).join("")}</select>`;
          return `<div class="lt-gate-row"><div class="nm">${esc(LABEL[c])}${why}</div>${ctl}</div>`;
        }).join("") + ["read", "write"].map((m) => {
          const list = p.reach && Array.isArray(p.reach[m]) ? p.reach[m] : null;
          return `<div class="lt-gate-row"><div class="nm">${m === "read" ? "Read reach" : "Write reach"}<i>Paths, comma separated · * everything · @workspace own folder</i></div>`
            + `<input type="text" data-reach="${m}" value="${esc(list ? list.join(", ") : "*")}" style="flex:1;min-width:0;font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--lt-border,#dadce0);background:var(--lt-surface-2,#f7f8fa);color:inherit"></div>`;
        }).join("");
        const own = normRealms(p.realms);
        if (own.length) capsEl.insertAdjacentHTML("beforeend", own.map((r, i) => `<div class="lt-gate-row"><div class="nm">/${esc(r.at.join("/"))}<i>${esc(LABEL.civic)} · ${Math.ceil((r.until - Date.now()) / 864e5)}d</i></div><button type="button" data-realm="${i}">×</button></div>`).join(""));
        for (const b of capsEl.querySelectorAll("[data-realm]")) b.onclick = async () => { own.splice(+b.dataset.realm, 1); await setPolicy(k, segs, { realms: own }); paintCaps(); };
        for (const inp of capsEl.querySelectorAll("[data-cap]")) {
          inp.onchange = async () => {
            const c = inp.dataset.cap;
            const v = inp.type === "checkbox" ? (inp.checked ? "allow" : "deny") : inp.value;
            await setPolicy(k, segs, { [c]: v });
          };
        }
        for (const inp of capsEl.querySelectorAll("[data-reach]")) {
          inp.onchange = async () => {
            const read = capsEl.querySelector("[data-reach=read]").value;
            const write = capsEl.querySelector("[data-reach=write]").value;
            const parse = (s) => {
              const l = String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
              return !l.length || l.includes("*") ? null : l;
            };
            await setPolicy(k, segs, { reach: { read: parse(read), write: parse(write) } });
            paintCaps();
          };
        }
      };
      const recEl = el.querySelector("[data-el=rec]");
      const readsEl = el.querySelector("[data-el=reads]");
      const logEl = el.querySelector("[data-el=log]");
      const paintLog = () => {
        const p = cached(k, segs);
        recEl.checked = !!p.record;
        const reads = st(k).reads.get(key);
        if (reads && reads.size) {
          const rows = [...reads.entries()].sort((a, b) => b[1] - a[1]);
          const n = rows.reduce((t, r) => t + r[1], 0);
          readsEl.textContent = "Reads this session: " + n + " · " + rows.slice(0, 6).map(([op, c]) => op + " ×" + c).join(" · ");
        } else readsEl.textContent = "";
        const list = (st(k).rec.get(key) || []).slice().reverse();
        logEl.innerHTML = list.length
          ? list.slice(0, 300).map((r) => `<div class="${r.ok ? "" : "bad"}"><span>${esc(when(r.ts))}</span><span class="op">${esc(r.op)}${r.at ? `<small>${esc(r.at)}</small>` : ""}</span><span class="st">${r.ok ? "ok" : esc(r.err || "failed")}</span></div>`).join("")
          : `<div class="lt-gate-empty">${p.record ? "No writes, network or device use recorded yet." : "Recording is off."}</div>`;
      };
      recEl.onchange = async () => { await setPolicy(k, segs, { record: recEl.checked }); paintLog(); };
      el.querySelector("[data-a=clear]").onclick = async () => { await clearRecords(k, segs); paintLog(); };
      el.querySelector("[data-a=x]").onclick = close;
      el.addEventListener("click", (e) => { if (e.target === el) close(); });
      paintCaps();
      paintLog();
      const capsSig = () => JSON.stringify(cached(k, segs));
      let lastCaps = capsSig();
      const tick = setInterval(() => {
        paintLog();
        const sig = capsSig();
        if (sig !== lastCaps && !capsEl.contains(document.activeElement)) { lastCaps = sig; paintCaps(); }
      }, 2000);
      document.body.appendChild(el);
      const focus = opts && typeof opts === "object" ? opts.focus : opts;
      if (focus === "records") {
        const sec = el.querySelector("[data-sec=records]");
        if (sec) sec.scrollIntoView({ block: "start" });
      }
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Gate: {
      mount, exec, eventOk, policy, setPolicy, panel, clearRecords, records, forget, reachOk, release,
      pendingAsks, resolveAsk,
      opNames: () => Object.keys(OPS),
      isOsNamespace: (ns) => OS_NS.has(String(ns || "")),
      isServiceProgram,
      isOsFrame: (ch) => OS_FRAMES.has(String(ch || "")),
      protectedEl(el) {
        if (!el || typeof el.closest !== "function") return false;
        if (el.closest("[data-lt-protect],[data-lt-hostonly]")) return true;
        const btn = el.closest("[data-call]");
        return !!(btn && HOST_ONLY.has(String(btn.getAttribute("data-call") || "")));
      },
      DEFAULTS: Object.assign({}, DEFAULTS),
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/gate.js", __lt_core_gate);
})();
