LT.registerApp("engine/shell", function (kernel, container, LT, target) {
// hub/shell.js — mounts notify + app + shell; kernel keeps install/ensureApp.
// SHELL_DOCS is the shell.* brief; svc() merges docs on re-register (stub → full UI).
if (LT.theme && LT.theme.apply) LT.theme.apply();
const { U, DEFAULTS } = LT;
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
const shown = (name, path) => (LT.appLabel ? LT.appLabel(name, path) : (name || (path && path[path.length - 1]) || "app"));
const FILER = (DEFAULTS && DEFAULTS.filerPath) || ["hub", "engine", "filer"];
const SHELL_PATH = (DEFAULTS && DEFAULTS.shellPath) || ["hub", "engine", "shell"];
const PORT_PATH = (DEFAULTS && DEFAULTS.portPath) || ["hub", "engine", "port"];
const MIN_TAB = 96;
const TAB_IDEAL = 160;
const LIVE_SOFT = 6;
const TTL = 24 * 3600 * 1000;
const BANNER_MS = 7000;
const SEEN = "seen";
const CHROME = { notify: 1, config: 1 };
const SHELL_DOCS = {
  _hint: "session UI",
  open: { hint: "open path (run|openwith); from an app: keeps full screen, Back returns to that app", sig: "<path>" },
  pick: { hint: "modal picker → path", sig: "" },
  pickApp: { hint: "choose a runnable /hub app, layer by layer from the hub root → path; opts.other offers any path", sig: "[opts]" },
  panel: { hint: "panel: apps(=installed hub)|notify|service|desk; desk page: id|look|open|sys", sig: "<name> [page]" },
  desk: { hint: "desk snapshot", sig: "", readOnly: true },
  writeDesk: { hint: "patch desk parts", sig: "<json>" },
  fullscreen: { hint: "status | enter/leave full screen; opts.fab:false asks once (Services › Kiosk)", sig: "[on] [opts.fab]", readOnly: false },
  desktop: { hint: "leave fullscreen → show taskbar (Meta Space); keeps the Kiosk stance", sig: "" },
};
const uid = () => "t" + U.now().toString(36) + Math.random().toString(36).slice(2, 6);
const service = !!(target && typeof target === "object" && !Array.isArray(target) && target.service);
let notifyApiRef = null;
let notifyUi = null;
// Device-local, per identity (the local store is per identity): phone banners are about this device.
const NOTIFY_PREFS = ["shell", "notify"];
const notifyApp = (note) => String((note && note.app)
  || (note && note.open && Array.isArray(note.open.path) && note.open.path[0] === "hub" && note.open.path[note.open.path.length - 1]) || "");
function notifyAppPath(app) {
  const leaf = String(app || "");
  const hit = menuCatalog.find((c) => c.path && c.path[c.path.length - 1] === leaf);
  if (hit) return hit.path.slice();
  const base = (LT.BASE_APP_NAMES || []).find((n) => (LT.appLeaf ? LT.appLeaf(n) : n) === leaf);
  return base ? ["hub", ...(LT.appSegs ? LT.appSegs(base) : [base])] : ["hub", leaf];
}
function notifyPrefs(j) {
  const o = j && typeof j === "object" ? j : {};
  const only = (m, v) => Object.fromEntries(Object.entries(m && typeof m === "object" ? m : {}).filter(([, x]) => x === v));
  return { native: o.native !== false, always: o.always === true, dnd: Math.max(0, Number(o.dnd) || 0), mute: only(o.mute, true), banners: only(o.banners, false) };
}
const notifyMuted = (note, p) => !!(p.mute["kind:" + ((note && note.kind) || "")] || p.mute["app:" + notifyApp(note)]);
/** Phone banner allowed by prefs (DND only delays, so it is not part of this). Ongoing ignores mute. */
const notifyNativeOk = (note, p) => p.native && p.banners[notifyApp(note)] !== false && note.banner !== false
  && (note.kind === "ongoing" || !notifyMuted(note, p));
/** env = { hidden, caps, now, prefs } → where this note goes. In-app while visible; system banner
 *  when hidden (or always, by choice). */
// Only what a person must know now interrupts: a message, a call, an invite, an order or job
// addressed to them, or an app's explicit urgent note. Everything else waits in the inbox.
const NOTIFY_LOUD = new Set(["chat", "call", "invite", "market", "agents"]);
function notifyRoute(note, env) {
  const p = env.prefs;
  const ongoing = note.kind === "ongoing";
  // Loud kinds, or urgent:true, may interrupt. A missing kind is not a free pass.
  if (!ongoing && !NOTIFY_LOUD.has(note.kind) && note.urgent !== true) return { toast: false, native: false };
  if (!ongoing && notifyMuted(note, p)) return { toast: false, native: false };
  const quiet = !ongoing && p.dnd > env.now;
  // A full-screen app covers the in-app toast, so a chat goes to the system banner on a phone host even in front.
  const native = !quiet && (!!env.hidden || p.always || note.kind === "chat") && (env.caps || []).includes("notify.local") && notifyNativeOk(note, p);
  return { toast: !quiet && !native && !ongoing, native };
}

function makeNotify() {
  const prefPath = () => kernel.appStatePath("notify");
  const nid = (raw) => String(raw || "").trim().replace(/[\n\u0001]/g, "").slice(0, 80);
  const hidden = () => typeof document !== "undefined" && document.visibilityState !== "visible";
  const api = {
    _off: null, _gcTimer: 0, _scanTimer: 0, _busy: false, _unpause: null, _offTap: null, _offId: null,
    _prefs: null, _badgeN: -1,
    /** id → ongoing note (session only: the app that owns it ends it or dies with it). */
    _ongoing: new Map(),
    /** id → { note, sig } phone banners this session put up. */
    _native: new Map(),
    _root() { return [...kernel.trust.activityHome(), LT.NOTIFY_SEG || "notify"]; },
    _itemPath(id) { return [...api._root(), nid(id)]; },
    _seenPath(id) { return [...api._itemPath(id), SEEN]; },
    async push(note, bodyArg) {
      const n = note && typeof note === "object" && !Array.isArray(note)
        ? note
        : { title: String(note || ""), body: bodyArg != null ? String(bodyArg) : "" };
      const id = nid(n.id) || (String(U.now()) + "-" + U.uid());
      // Two programs may tell of the same signed message; the first one is the notice.
      if (id.startsWith("msg-")) {
        const told = api._told || (api._told = new Set());
        if (told.has(id)) return id;
        told.add(id);
        if (told.size > 500) told.delete(told.values().next().value);
      }
      const body = {
        id,
        title: String(n.title || ""),
        body: String(n.body != null ? n.body : (n.text || "")),
        ts: U.now(),
        kind: String(n.kind || ""),
        open: n.open && typeof n.open === "object" ? {
          path: Array.isArray(n.open.path) ? n.open.path.filter(Boolean) : [],
          cmd: n.open.cmd != null ? String(n.open.cmd) : "",
          arg: n.open.arg != null ? n.open.arg : "",
        } : null,
      };
      if (n.app) body.app = String(n.app).slice(0, 40);
      if (n.thread) body.thread = String(n.thread).slice(0, 64);
      if (n.banner === false) body.banner = false;
      if (n.urgent === true) body.urgent = true;
      if (body.kind === "ongoing") {
        const s = n.stop && typeof n.stop === "object" ? n.stop : null;
        body.stop = s && typeof s.svc === "string" && typeof s.op === "string" ? { svc: s.svc, op: s.op, arg: s.arg != null ? s.arg : null } : null;
        const prev = api._ongoing.get(id);
        if (prev) body.ts = prev.ts;
        api._ongoing.set(id, body);
        if (hidden()) await api._deliver(body);
        api._changed();
        return id;
      }
      // iOS freezes timers in the background; the scan's 200 ms wait would land after we are visible again.
      if (hidden()) await api._deliver(body).catch(() => {});
      await kernel.db.writeJSON(api._itemPath(id), body);
      return id;
    },
    ongoing() { return [...api._ongoing.values()].sort((a, b) => a.ts - b.ts).map((o) => Object.assign({}, o)); },
    async end(id) {
      const key = nid(id);
      if (!api._ongoing.delete(key)) return false;
      await api._unmirror([key]);
      api._changed();
      return true;
    },
    /** The ongoing item's own Stop: only into an app's namespace, never an OS service. */
    async halt(id) {
      const o = api._ongoing.get(nid(id));
      if (!o) return false;
      const s = o.stop;
      if (s) {
        if ((LT.Gate && LT.Gate.isOsNamespace(s.svc)) || !/^[A-Za-z][\w-]*$/.test(s.svc) || !/^[A-Za-z]\w*$/.test(s.op)) throw new Error("stop must call the app's own service");
        await kernel.call(s.svc + "." + s.op, s.arg == null ? [] : [s.arg]);
      }
      await api.end(o.id);
      return true;
    },
    async prefs() {
      if (!api._prefs) api._prefs = notifyPrefs(await kernel.local.get(NOTIFY_PREFS).catch(() => null));
      const p = api._prefs;
      return { native: p.native, always: p.always, dnd: p.dnd, mute: Object.assign({}, p.mute), banners: Object.assign({}, p.banners) };
    },
    /** patch: { native, always (system banners even while visible), dnd (until ms, 0 off), mute: { "kind:x"|"app:y": bool }, banners: { app: bool } } */
    async setPrefs(patch) {
      const q = patch && typeof patch === "object" ? patch : {};
      const next = await api.prefs();
      if ("native" in q) next.native = !!q.native;
      if ("always" in q) next.always = !!q.always;
      if ("dnd" in q) next.dnd = Math.max(0, Number(q.dnd) || 0);
      for (const [key, v] of Object.entries(q.mute || {})) { if (v) next.mute[key] = true; else delete next.mute[key]; }
      for (const [app, v] of Object.entries(q.banners || {})) { if (v === false) next.banners[app] = false; else delete next.banners[app]; }
      api._prefs = notifyPrefs(next);
      await kernel.local.set(NOTIFY_PREFS, api._prefs);
      if (!api._prefs.native) await api._unmirror("*");
      else await api._unmirror([...api._native].filter(([, m]) => !notifyNativeOk(m.note, api._prefs)).map(([id]) => id));
      if (hidden()) for (const o of api._ongoing.values()) await api._deliver(o);
      api._changed();
      api._kick();
      return api.prefs();
    },
    async _env() {
      const caps = await Promise.resolve(kernel.call("device.info")).then((i) => (i && i.capabilities) || [], () => []);
      return { hidden: hidden(), caps, now: U.now(), prefs: (await api.prefs(), api._prefs) };
    },
    async _deliver(note, row) {
      const env = await api._env();
      const r = notifyRoute(note, env);
      if (r.native) await api._mirror(note);
      else if (r.toast && row) await api._pop(row);
      return r;
    },
    async _mirror(note) {
      const sig = note.title + "\n" + note.body;
      const had = api._native.get(note.id);
      if (had && had.sig === sig) return false;
      api._native.set(note.id, { note, sig });
      const ok = await kernel.call("device.notify", {
        id: note.id, title: note.title || "Notify", body: note.body || "",
        thread: note.thread || note.kind || notifyApp(note),
        open: note.open || null,
        silent: note.kind === "ongoing",
      }).catch(() => false);
      if (!ok) api._native.delete(note.id);
      return !!ok;
    },
    /** "*" = every banner this app has on the phone (also ones from earlier sessions). */
    async _unmirror(ids) {
      if (ids === "*") api._native.clear();
      else {
        ids = ids.filter(Boolean);
        if (!ids.length) return;
        for (const id of ids) api._native.delete(id);
      }
      await kernel.call("device.unnotify", ids === "*" ? ids : [ids]).catch(() => {});
    },
    _changed() {
      if (notifyUi && typeof notifyUi.changed === "function") notifyUi.changed();
    },
    async _taps() {
      const taps = await kernel.call("device.taps").catch(() => []);
      for (const t of Array.isArray(taps) ? taps : []) {
        const id = nid(t && t.id);
        const open = t && t.open && typeof t.open === "object" ? t.open : null;
        if (!id && !open) continue;
        if (!id) { api._open(open); continue; }
        const o = api._ongoing.get(id);
        if (!o) await api.mark(id, "read").catch(() => {});
        api._open(open || (o && o.open));
      }
    },
    _onVis() {
      if (!hidden()) { api._taps().catch(() => {}); return; }
      for (const o of api._ongoing.values()) api._deliver(o).catch(() => {});
    },
    async list() {
      const ids = await kernel.ledger.childrenOf(api._root());
      const out = [];
      for (const id of ids) {
        if (id === SEEN) continue;
        const ins = await kernel.db.inspect(api._itemPath(id));
        const live = (ins.claims || []).filter((c) => c.hash).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0] || null;
        const rec = (ins.best && ins.best.hash) ? ins.best : live;
        if (!rec || !rec.hash) continue;
        const note = await kernel.blobs.getJSON(rec.hash).catch(() => null);
        if (!note || typeof note !== "object" || note.kind === "dir") continue;
        const seenIns = await kernel.db.inspect(api._seenPath(id));
        let seen = null;
        if (seenIns.own && seenIns.own.hash)
          seen = await kernel.blobs.getJSON(seenIns.own.hash).catch(() => null);
        const own = ins.own && ins.own.hash ? ins.own : null;
        out.push({
          id, note, hash: rec.hash,
          pub: rec.pub || (own && own.pub) || "",
          ts: rec.ts || note.ts || 0,
          seen: seen && typeof seen === "object" ? seen : null,
          mine: !!(own && own.hash),
        });
      }
      return out.sort((a, b) => (b.ts - a.ts) || String(a.id).localeCompare(String(b.id)));
    },
    /** state: read | unread (= pushed: counted, not toasted again). Read takes the phone banner down. */
    async mark(id, state) {
      await api._mark(id, state);
      if (state === "read") await api._unmirror([nid(id)]);
    },
    async _mark(id, state) {
      const st = state === "read" ? "read" : "pushed";
      const ins = await kernel.db.inspect(api._itemPath(id));
      const live = (ins.claims || []).filter((c) => c.hash).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
      const rec = (ins.best && ins.best.hash) ? ins.best : live;
      if (!rec) return;
      await kernel.db.writeJSON(api._seenPath(id), { state: st, ts: U.now(), hash: (rec && rec.hash) || "" });
    },
    async markInboxRead() {
      const rows = await api.list();
      for (const row of rows) if (!(row.seen && row.seen.state === "read" && row.seen.hash === row.hash)) await api._mark(row.id, "read");
      await api._unmirror(rows.map((r) => r.id));
    },
    /** A conversation was read in its app: its notes are read and leave the system tray. */
    async readThread(thread) {
      const t = String(thread || "").slice(0, 64);
      if (!t) return 0;
      const rows = (await api.list()).filter((r) => r.note && r.note.thread === t && !(r.seen && r.seen.state === "read"));
      for (const r of rows) await api._mark(r.id, "read");
      await api._unmirror(rows.map((r) => r.id));
      return rows.length;
    },
    async removeMine(id) {
      const own = await kernel.db.claimOf(api._itemPath(id), kernel.id.pubHex);
      if (!own || !own.hash) return false;
      await kernel.db.remove(api._itemPath(id));
      await kernel.db.remove(api._seenPath(id)).catch(() => {});
      await api._unmirror([nid(id)]);
      return true;
    },
    /** Tray "Clear all": delete own notes, mark the rest (signed by others) read. */
    async clear() {
      const rows = await api.list();
      for (const r of rows) {
        if (r.mine) {
          await kernel.db.remove(api._itemPath(r.id));
          await kernel.db.remove(api._seenPath(r.id)).catch(() => {});
        } else await api._mark(r.id, "read");
      }
      await api._unmirror(rows.map((r) => r.id));
      return rows.length;
    },
    async sweepOn() {
      const j = await kernel.db.resolveJSON(prefPath()).catch(() => null);
      if (j && typeof j === "object" && j.sweep24h !== undefined) return !!j.sweep24h;
      return true;
    },
    async setSweep(on) {
      const cur = Object.assign({ sweep24h: true }, (await kernel.db.resolveJSON(prefPath()).catch(() => null)) || {});
      cur.sweep24h = !!on;
      await kernel.db.writeJSON(prefPath(), cur);
      if (cur.sweep24h) await api.gc();
      return cur.sweep24h;
    },
    async gc(now) {
      if (!(await api.sweepOn())) return 0;
      const cut = (now || U.now()) - TTL;
      const me = kernel.id.pubHex;
      let n = 0;
      const sweep = async (path) => {
        for (const c of await kernel.ledger.at(path)) {
          if (!c.ts || c.ts >= cut) continue;
          if (c.pub === me) {
            if (c.hash) { await kernel.db.remove(path); n++; }
          } else if (await kernel.ledger.dropLocal(path, c.pub)) n++;
        }
      };
      for (const id of await kernel.ledger.childrenOf(api._root())) {
        if (id === SEEN) continue;
        await sweep(api._itemPath(id));
        await sweep(api._seenPath(id));
      }
      return n;
    },
    _pendingToast(rows) {
      return (rows || []).filter((r) => {
        if (!r.seen || !r.seen.state) return true;
        if (r.seen.hash && r.seen.hash !== r.hash) return true;
        if (r.seen.state === "read" || r.seen.state === "pushed") return false;
        return true;
      });
    },
    /** Unread and not muted: what the tray badge shows. */
    async unread(rows) {
      const p = (await api.prefs(), api._prefs);
      return (Array.isArray(rows) ? rows : await api.list()).filter((r) => !(r.seen && r.seen.state === "read") && !notifyMuted(r.note, p)).length;
    },
    start() {
      api.stop();
      api._off = kernel.db.watch(api._root(), () => api._kick());
      api._gcTimer = setInterval(() => api.gc().catch((e) => console.error("notify gc", e)), 10 * 60 * 1000);
      api.gc().catch(() => {});
      api._kick();
      api._offTap = kernel.on("notify.tap", () => api._taps().catch(() => {}));
      api._offId = kernel.on("identity", () => {
        api._prefs = null;
        api._badgeN = -1;
        api._ongoing.clear();
        api._unmirror("*").catch(() => {});
        api._changed();
      });
      if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", api._onVis);
      api._taps().catch(() => {});
      // A host shell may prompt without a tap but only while in front, and banners are needed
      // once it is not; browsers ask from a tap instead (tray switch, app settings).
      Promise.resolve(kernel.call("device.info")).then(async (i) => {
        if (i && i.native && !hidden() && (await kernel.call("device.notifyState")) === "default") await kernel.call("device.notifyAllow");
      }).catch(() => {});
      api._unpause = kernel.on("signal.paused", (reason) => {
        api.push({
          id: "sys-signal",
          kind: "signal-paused",
          title: "Signal paused",
          body: String(reason || "offline"),
          open: { path: PORT_PATH.slice(), cmd: "retry-signal" },
        }).catch((e) => console.error("notify", e));
      });
    },
    stop() {
      if (api._off) { api._off(); api._off = null; }
      if (api._unpause) { api._unpause(); api._unpause = null; }
      if (api._offTap) { api._offTap(); api._offTap = null; }
      if (api._offId) { api._offId(); api._offId = null; }
      if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", api._onVis);
      clearInterval(api._gcTimer);
      clearTimeout(api._scanTimer);
      api._gcTimer = 0;
      api._scanTimer = 0;
    },
    _kick() {
      clearTimeout(api._scanTimer);
      api._scanTimer = setTimeout(() => api._scan().catch((e) => console.error("notify", e)), 200);
    },
    async _scan() {
      if (api._busy) { api._kick(); return; }
      api._busy = true;
      try {
        const rows = await api.list();
        await Promise.all(api._pendingToast(rows).map(async (row) => {
          await api._mark(row.id, "pushed");
          await api._deliver(Object.assign({}, row.note, { id: row.id }), row);
        }));
        const n = (await api.prefs()).native ? await api.unread(rows) : 0;
        if (n !== api._badgeN) {
          api._badgeN = n;
          await kernel.call("device.badge", n).catch(() => {});
        }
      } finally { api._busy = false; }
    },
    _pop(row) {
      if (notifyUi && typeof notifyUi.pop === "function") {
        notifyUi.pop(row);
        return Promise.resolve();
      }
      const note = row.note || {};
      const canOpen = !!(note.open && ((note.open.path && note.open.path.length) || note.open.cmd === "retry-signal"));
      const ui = LT.ui;
      if (!ui || typeof ui.banner !== "function") return Promise.resolve();
      return ui.banner({
        title: note.title || "Notify",
        body: note.body || "",
        ms: BANNER_MS,
        onOpen: canOpen ? () => api._open(note.open) : undefined,
        onInbox: () => api._open(null),
        onDismiss: () => api.mark(row.id, "read").catch(() => {}),
      });
    },
    _open(open) {
      if (open && open.cmd === "retry-signal") kernel.call("net.retry").catch(() => {});
      const path = open && Array.isArray(open.path) && open.path.length ? open.path : null;
      if (path) {
        const opts = { title: path[path.length - 1], cmd: (open && open.cmd) || "", arg: (open && open.arg) || "" };
        if (kernel.openTab) kernel.openTab(path, opts);
        else kernel.call("shell.open", [path, opts]).catch(() => {});
        return;
      }
      kernel.call("shell.panel", "notify").catch(() => {});
    },
  };
  return api;
}

function mountChrome() {
  if (!(kernel.svcList().notify || []).includes("push")) {
    const api = makeNotify();
    notifyApiRef = api;
    kernel.svc("notify", api, {
      _hint: "inbox · ongoing items · phone banners when hidden",
      push: { hint: "push note {id,kind,title,body,app,open}; kind:ongoing + stop:{svc,op,arg} pins until end", sig: "<title> [body]" },
      end: { hint: "end ongoing item", sig: "<id>" },
      ongoing: { hint: "ongoing items", sig: "", readOnly: true },
      halt: { hint: "run an ongoing item's Stop", sig: "<id>" },
      list: { hint: "list notes", sig: "", readOnly: true },
      unread: { hint: "unread, not muted", sig: "", readOnly: true },
      mark: { hint: "mark note read|unread", sig: "<id> [state]" },
      markInboxRead: { hint: "mark all read", sig: "" },
      readThread: { hint: "conversation read in its app → its notes read, system banners gone", sig: "<thread>" },
      removeMine: { hint: "delete own note", sig: "<id>" },
      clear: { hint: "delete own notes, mark others read", sig: "" },
      prefs: { hint: "mute · dnd · phone banners (this device)", sig: "", readOnly: true },
      setPrefs: { hint: "patch prefs", sig: "<json>" },
      sweepOn: { hint: "24h sweep?", sig: "", readOnly: true },
      setSweep: { hint: "toggle 24h sweep", sig: "<on>" },
      gc: { hint: "run sweep now", sig: "" },
      start: { hint: "start watcher", sig: "" },
      stop: { hint: "stop watcher", sig: "" },
    });
    api.start();
  }
  // app.* — install pin + stance: autostart|background → running · kiosk (may hide fab)
  kernel.svc("app", {
    list: () => kernel.listServices(),
    installs: () => kernel.listInstall(),
    menu: () => kernel.listMenu(),
    install: (entry) => kernel.install(entry || {}),
    uninstall: (path, opts) => kernel.uninstall(path, opts),
    ensureFolder: (shelf) => kernel.ensureMenuFolder(shelf),
    renameFolder: (shelf, name) => kernel.renameMenuShelf(shelf, name),
    removeFolder: (shelf) => kernel.removeMenuShelf(shelf),
    folders: () => kernel.listMenuFolders(),
    ask: (opts) => kernel.ask(opts || {}),
    asked: (path) => kernel.asked(path),
    autostart: (path, on) => kernel.setAutostart(path, on),
    background: (path, on) => kernel.setBackground(path, !!on),
    running: (path, on) => kernel.setRunning(path, on),
    kiosk: (path, on) => kernel.setKiosk(path, on),
    restart: (path) => kernel.restartApp(path),
    live: (path) => kernel.live(path),
    async count() {
      return (await kernel.listServices()).filter((r) => r.on && r.background && !r.lock && kernel.live(r.path)).length;
    },
  }, {
    _hint: "/hub library · install pin · service stance",
    ask: { hint: "ask user once (≠ net.need)", sig: "<path> [name] [reason] [background]" },
    install: { hint: "pin Start menu", sig: "<path> [name]" },
    uninstall: { hint: "unpin (+opts.del hub revoke)", sig: "<path> [opts]" },
    ensureFolder: { hint: "persist empty Start-menu shelf", sig: "<shelf[]>" },
    renameFolder: { hint: "rename Start-menu shelf", sig: "<shelf[]> <name>" },
    removeFolder: { hint: "drop Start-menu shelf", sig: "<shelf[]>" },
    folders: { hint: "empty Start-menu shelves", sig: "", readOnly: true },
    installs: { hint: "all install rows", sig: "", readOnly: true },
    menu: { hint: "Start menu pins", sig: "", readOnly: true },
    list: { hint: "granted services", sig: "", readOnly: true },
    autostart: { hint: "open at sign-in", sig: "<path> <on>" },
    background: { hint: "keep running in background (/hub only)", sig: "<path> <on>" },
    running: { hint: "power switch", sig: "<path> <on>" },
    kiosk: { hint: "open in full screen (shell only)", sig: "<path> <on|null>" },
    restart: { hint: "restart host", sig: "<path>" },
    live: { hint: "host live?", sig: "<path>", readOnly: true },
    count: { hint: "live background count", sig: "", readOnly: true },
    asked: { hint: "stance asked?", sig: "<path>", readOnly: true },
  });
  if (!(kernel.svcList().shell || []).includes("open")) {
    kernel.svc("shell", {
      open: () => Promise.resolve(null),
      pick: () => Promise.reject(new Error("shell UI not mounted")),
      panel: () => false,
    }, SHELL_DOCS);
  }
}
mountChrome();
kernel.declareShell({ path: SHELL_PATH, name: "shell" })
  .catch((e) => console.error("shell declareShell", e));
if (service) return;

container.innerHTML = `
<style>
  .sh{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font);padding-top:var(--lt-sat,0px);box-sizing:border-box}
  .sh.is-fs .sh-bar{display:none}
  .lt-typing .sh-bar,.lt-typing .sh-cap{display:none!important}
  .sh-desk{flex:1;min-height:0;position:relative}
  .sh-stage{position:absolute;inset:0;background:var(--lt-surface)}
  .sh-pane{position:absolute;inset:0;display:none;overflow:auto;background:var(--lt-surface)}
  .sh-pane.on{display:block}
  .sh-up{position:absolute;z-index:5;top:calc(10px + var(--lt-sat,0px));left:50%;transform:translateX(-50%);display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;align-items:center;gap:4px 10px;width:min(360px,calc(100% - 24px));min-height:52px;padding:6px 6px 6px 12px;border-radius:18px;background:var(--lt-surface);color:var(--lt-text);border:1px solid var(--lt-border);box-shadow:0 8px 28px rgba(0,0,0,.22);animation:shUp .28s ease-out}
  .sh-up b,.sh-up small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sh-up b{font-size:15px;font-variant-numeric:tabular-nums}.sh-up small{font-size:12.5px;color:var(--lt-muted)}.sh-up small:empty{display:none}
  .sh-up button{display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:14px;background:none;color:inherit;cursor:pointer}.sh-up [data-u=go]{background:var(--lt-text);color:var(--lt-surface)}.sh-up [data-u=go]:disabled{opacity:.45}.sh-pane.float .sh-up{top:48px}
  @keyframes shUp{from{opacity:0;translate:0 -14px}}@media (prefers-reduced-motion:reduce){.sh-up{animation:none}}
  .sh-scrim{display:none;position:absolute;inset:0;z-index:39;background:transparent;-webkit-tap-highlight-color:transparent;transition:background .15s}
  .sh-scrim.on{display:block}
  .sh-grab{display:none}
  .sh-menu .row,.sh-tab,.sh-tk,.sh-nt,.sh-bar,.sh-float-bar{-webkit-touch-callout:none}
  .sh-menu .row,.sh-tab,.sh-tk{-webkit-user-select:none;user-select:none}
  .sh-menu-list.dragging .row{transition:transform .12s ease}
  .sh-menu-list.dragging .row.drag{transition:none;position:relative;z-index:2;background:var(--lt-surface);box-shadow:var(--lt-shadow);cursor:grabbing}
  .sh-menu .row.kb{background:var(--lt-accent-soft);box-shadow:inset 0 0 0 2px var(--lt-accent)}
  .sh-menu .hint{padding:14px 12px;color:var(--lt-muted);font-size:12px;text-align:center}
  .sh-bar{flex:none;display:flex;align-items:stretch;height:var(--lt-bar-h,44px);padding:0 var(--lt-sar,0px) var(--lt-sab,0px) var(--lt-sal,0px);box-sizing:border-box;background:var(--lt-bar);border-top:1px solid var(--lt-bar-edge);box-shadow:0 -1px 0 #fff8 inset}
  .sh-start{flex:none;width:48px;margin:4px;border-radius:10px;background:var(--lt-surface);color:var(--lt-text);cursor:pointer;display:flex;align-items:center;justify-content:center;border:1px solid var(--lt-border);box-shadow:0 1px 2px rgba(0,0,0,.06);padding:0}
  .sh-start svg{display:block}
  .sh-start:hover,.sh-start.on{background:var(--lt-accent-soft);border-color:var(--lt-accent);color:var(--lt-accent)}
  .sh-tabs{display:flex;flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin;gap:2px;padding:4px 4px 4px 0;-webkit-overflow-scrolling:touch}
  .sh-tabs::-webkit-scrollbar{height:3px}
  .sh-tab{display:flex;align-items:center;gap:8px;flex:0 0 auto;height:100%;padding:0 12px;border-radius:8px;border:1px solid transparent;cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;box-sizing:border-box;background:transparent}
  .sh-tab:hover{background:#fff8;border-color:#fff6}
  .sh-tab.on{background:var(--lt-surface);border-color:var(--lt-border);box-shadow:0 1px 2px rgba(0,0,0,.06)}
  .sh-tab .nm{flex:1;min-width:0;overflow:hidden;white-space:nowrap;font-size:12px;color:var(--lt-muted)}
  .sh-tab.on .nm{color:var(--lt-text);font-weight:600}
  .sh-tab>*{pointer-events:none}
  .sh-tabs.dragging .sh-tab{transition:transform .18s ease}
  .sh-tabs.dragging .sh-tab.drag{transition:none;position:relative;z-index:2;background:var(--lt-surface);border-color:var(--lt-border);box-shadow:var(--lt-shadow);cursor:grabbing}
  .sh-ico{position:relative;flex:none;width:14px;height:14px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:1.5px}
  .sh-ico i{display:block;background:transparent;border:1.5px solid var(--lt-accent);border-radius:1px;box-sizing:border-box;opacity:.9}
  .sh-ico .run{display:none;position:absolute;top:-3px;right:-3px;width:7px;height:7px;border-radius:50%;background:var(--lt-ok);box-shadow:0 0 0 1px var(--lt-surface)}
  .sh-ico.run-on .run{display:block}
  .sh-ico.img{display:block;width:18px;height:18px}
  .sh-ico.img img{display:block;width:100%;height:100%;object-fit:contain;border-radius:4px}
  .sh-menu{display:none;position:absolute;z-index:40;left:8px;bottom:calc(8px + var(--lt-bar-h,44px));width:min(360px,46vw);max-height:min(62vh,480px);padding:0;border-radius:12px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:var(--lt-shadow);flex-direction:column;overflow:hidden}
  .sh-menu.on{display:flex}
  .sh-menu-search{flex:none;display:flex;gap:6px;align-items:center;padding:10px 10px 8px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface-2)}
  .sh-menu-search input{flex:1;min-width:0;box-sizing:border-box;border:1px solid var(--lt-border);border-radius:8px;padding:8px 10px;background:var(--lt-surface);color:var(--lt-text);font:13px var(--lt-font);outline:none}
  .sh-menu-search input:focus{border-color:var(--lt-accent);box-shadow:0 0 0 2px var(--lt-accent-soft)}
  .sh-back,.sh-ico-btn{flex:none;width:36px;height:36px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:var(--lt-muted);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
  .sh-back{display:none;font:600 18px/1 var(--lt-font);color:var(--lt-text)}
  .sh-title{display:none;flex:1;min-width:0;font:600 14px var(--lt-font);color:var(--lt-text);padding:0 4px}
  .sh-ico-btn{position:relative}
  .sh-ico-btn:hover,.sh-ico-btn.on,.sh-back:hover{border-color:var(--lt-accent);color:var(--lt-accent);background:var(--lt-accent-soft)}
  .sh-ico-btn svg{display:block}
  .sh-ico-btn .sh-ico{width:14px;height:14px}
  .sh-ico-btn .bdg{display:none;position:absolute;top:-5px;right:-5px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--lt-danger);color:#fff;font:700 10px/16px var(--lt-font);box-sizing:border-box}
  .sh-ico-btn .bdg.on{display:block}
  .sh-ico-btn .nd{display:none;position:absolute;top:4px;right:4px;width:7px;height:7px;border-radius:50%;box-shadow:0 0 0 1px var(--lt-surface)}
  .sh-ico-btn .nd.green,.sh-ico-btn .nd.blue,.sh-ico-btn .nd.yellow,.sh-ico-btn .nd.red{display:block}
  .sh-ico-btn .nd.green{background:var(--lt-ok)}.sh-ico-btn .nd.blue{background:#3b82f6}.sh-ico-btn .nd.yellow{background:#e6a23c}.sh-ico-btn .nd.red{background:var(--lt-danger)}
  .sh-ico-btn .bdg.on~.nd{display:none}
  .sh-ico-btn .wv{display:none;position:absolute;left:2px;bottom:2px;color:var(--lt-accent)}
  .sh-ico-btn .wv.on{display:block}
  .sh-menu-list{flex:1;min-height:0;overflow:auto;padding:6px;scrollbar-width:thin;-webkit-overflow-scrolling:touch}
  .sh-menu-list::-webkit-scrollbar{width:6px}
  .sh-menu .row{display:flex;align-items:center;gap:10px;width:100%;padding:11px 10px;border:0;border-radius:8px;background:transparent;color:var(--lt-text);text-align:left;cursor:pointer;box-sizing:border-box}
  .sh-menu .row:hover{background:var(--lt-accent-soft)}
  .sh-menu .row.chrome{border-top:1px solid var(--lt-border);border-bottom:1px solid var(--lt-border);border-radius:0;margin:4px 0;padding:12px 10px;cursor:default}
  .sh-menu .row.chrome:hover{background:transparent}
  .sh-menu .row.chrome.go{cursor:pointer}
  .sh-menu .row.chrome.go:hover{background:var(--lt-accent-soft)}
  .sh-menu .row.shelf{cursor:pointer}
  .sh-menu .row.shelf .sh-shelf-ico{flex:none;width:14px;height:14px;display:flex;align-items:center;justify-content:center;color:var(--lt-accent);font:600 16px/1 var(--lt-font);opacity:.85}
  .sh-menu .row.shelf .lab{font-weight:600}
  .sh-menu .lab .ctx{display:block;margin-top:2px;font-size:11px;font-weight:400;color:var(--lt-muted);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .sh-menu .lab{flex:1;min-width:0;overflow:hidden;white-space:nowrap;font-size:13px}
  .sh-menu .act{flex:none;width:28px;height:28px;border:0;border-radius:6px;background:var(--lt-surface-2);color:var(--lt-muted);cursor:pointer;font-size:14px;display:inline-flex;align-items:center;justify-content:center}
  .sh-menu .act.rel{background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-menu .row.on{background:var(--lt-accent-soft)}
  .sh-desk-ed .sh-nact{display:flex;padding:2px 10px 8px}
  .sh-nt{display:flex;flex-direction:column;gap:4px;padding:10px 12px;margin:0 0 8px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface);cursor:pointer;text-align:left;width:100%;box-sizing:border-box;color:inherit;font:13px var(--lt-font);position:relative}
  .sh-nt:hover{border-color:var(--lt-accent)}
  .sh-nt.fresh{border-color:var(--lt-accent);background:var(--lt-accent-soft)}
  .sh-nt.sel{border-color:var(--lt-accent);background:var(--lt-accent-soft)}
  .sh-nt .hd{display:flex;gap:8px;align-items:center}
  .sh-nt .hd b{flex:1;min-width:0;font-weight:600}
  .sh-nt .st{font-size:11px;color:var(--lt-muted);flex:none}
  .sh-nt .bd{color:var(--lt-muted);white-space:pre-wrap;line-height:1.4}
  .sh-nact{display:none;width:100%;flex-wrap:wrap;gap:4px;padding:4px 0 0}
  .sh-nt.sel .sh-nact{display:flex}
  .sh-nact button{font-size:11px;margin:0;background:var(--lt-surface);color:var(--lt-text);border:1px solid var(--lt-border);border-radius:6px;cursor:pointer;padding:4px 8px}
  .sh-nact button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
  .sh-nact button.pri{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent)}
  .sh-nact button.pri:hover{filter:brightness(1.05)}
  .sh-nact button.del:hover{border-color:var(--lt-danger);color:var(--lt-danger)}
  .sh-nstack{position:fixed;right:12px;bottom:calc(8px + var(--lt-bar-h,44px));z-index:2147483645;display:flex;flex-direction:column-reverse;gap:8px;max-width:min(360px,calc(100vw - 24px));pointer-events:none}
  .sh-nhd{position:sticky;top:-6px;z-index:1;display:flex;align-items:center;gap:8px;margin:-6px -6px 6px;padding:6px 6px 6px 12px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);font-size:12px;color:var(--lt-muted)}
  .sh-nhd span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-more{flex:none;width:32px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--lt-muted);cursor:pointer;font:700 16px/1 var(--lt-font);letter-spacing:1px;display:inline-flex;align-items:center;justify-content:center;padding:0;-webkit-tap-highlight-color:transparent}
  .sh-more:hover,.sh-more.on{background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-nt .hd .sh-more{margin:-6px -8px -6px 0}
  .sh-nt.ongo{border-color:var(--lt-ok);cursor:default}
  .sh-nt.ongo .sh-nact{display:flex}
  .sh-nt.muted{opacity:.62}
  .sh-npop{pointer-events:auto;padding:12px 14px;border-radius:12px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:var(--lt-shadow);font:13px var(--lt-font)}
  .sh-npop .hd{display:flex;gap:8px;align-items:baseline;margin-bottom:4px}
  .sh-npop .hd b{flex:1;font-weight:600;font-size:13px}
  .sh-npop .st{font-size:11px;color:var(--lt-muted)}
  .sh-npop .bd{color:var(--lt-muted);white-space:pre-wrap;line-height:1.4;margin-bottom:8px;max-height:120px;overflow:auto}
  .sh-npop .sh-nact{display:flex;padding:0}
  .sh-tk{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;margin:0 0 8px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface)}
  .sh-tk{cursor:pointer}
  .sh-tk:hover,.sh-tk.edit{border-color:var(--lt-accent)}
  .sh-tk.lock{cursor:default}
  .sh-tk.lock:hover{border-color:var(--lt-border)}
  .sh-tk .marks{flex:none;display:flex;gap:3px;min-width:3.4em;justify-content:flex-start;padding:4px 2px}
  .sh-tk .marks i{font-style:normal;font-size:14px;line-height:1;opacity:.35;width:1em;text-align:center}
  .sh-tk .marks i.on{opacity:1;color:var(--lt-accent)}
  .sh-tk.lock .marks i.on{color:var(--lt-muted)}
  .sh-tk .nm{flex:1;min-width:0;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-tk-note{flex:none;font-size:11px;color:var(--lt-muted)}
  .sh-tk-act{flex:none;display:flex;align-items:center;gap:6px}
  .sh-tk-act button{border:0;background:var(--lt-surface-2);color:var(--lt-muted);border-radius:6px;width:28px;height:28px;cursor:pointer;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}
  .sh-tk-act button:hover{color:var(--lt-accent);background:var(--lt-accent-soft)}
  .sh-tk-act button.rel{color:var(--lt-accent)}
  .sh-tk-modes{display:none;flex:1 1 100%;gap:6px;padding-top:4px}
  .sh-tk.edit .sh-tk-modes{display:flex;flex-wrap:wrap}
  .sh-tk-modes button{flex:1;min-width:96px;display:flex;align-items:center;justify-content:center;gap:6px;min-height:40px;padding:8px 10px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface-2);color:var(--lt-muted);cursor:pointer;font:12px var(--lt-font)}
  .sh-tk-modes button i{font-style:normal;font-size:16px;line-height:1;opacity:.45}
  .sh-tk-modes button b{font-weight:600}
  .sh-tk-modes button.on{border-color:var(--lt-accent);background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-tk-modes button.on i{opacity:1}
  .sh-tk-add{display:block;width:100%;box-sizing:border-box;margin:4px 0 8px;border:1px dashed var(--lt-border);border-radius:10px;padding:10px 12px;background:transparent;color:var(--lt-accent);font:12px var(--lt-font);font-weight:600;cursor:pointer;text-align:center}
  .sh-tk-add:hover{border-color:var(--lt-accent);background:var(--lt-accent-soft)}
  .sh-sw{flex:none;position:relative;width:36px;height:20px;border:0;border-radius:10px;background:var(--lt-border);cursor:pointer;padding:0}
  .sh-sw.on{background:var(--lt-ok)}
  .sh-sw i{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);pointer-events:none}
  .sh-sw.on i{left:18px}
  .sh-desk-ed{display:flex;flex-direction:column}
  .sh-desk-ed .sec{font-size:11px;color:var(--lt-muted);font-weight:600;letter-spacing:.02em;padding:10px 10px 2px}
  .sh-id{margin:0 6px 8px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);overflow:hidden}
  .sh-id-hd{padding:12px 12px 4px}
  .sh-id-hd .who{font-weight:650;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-id-hd .sub{margin-top:4px;font:11px var(--lt-mono);color:var(--lt-muted);word-break:break-all;cursor:pointer}
  .sh-id-hd .sub:hover{color:var(--lt-accent)}
  .sh-id-flags{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
  .sh-id-flags span{font:600 10px var(--lt-font);padding:2px 7px;border-radius:999px;border:1px solid var(--lt-border);color:var(--lt-muted)}
  .sh-id-flags span.on{color:var(--lt-accent);border-color:var(--lt-accent)}
  .sh-id-note{padding:6px 12px 8px;font-size:11px;line-height:1.4;color:var(--lt-muted)}
  .sh-id-acts{display:flex;flex-wrap:wrap;gap:6px;padding:0 10px 10px}
  .sh-id-acts button{flex:1 1 88px;min-height:32px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface-2);color:var(--lt-text);cursor:pointer;font:12px var(--lt-font);font-weight:600}
  .sh-id-acts button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
  .sh-id-acts button.danger{color:var(--lt-danger)}
  .sh-id-acts button.danger:hover{border-color:var(--lt-danger);color:var(--lt-danger)}
  .sh-id-row{display:flex;align-items:center;gap:8px;padding:8px 10px;border-top:1px solid var(--lt-border)}
  .sh-id-row .body{flex:1;min-width:0}
  .sh-id-row .nm{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-id-row .meta{font:11px var(--lt-mono);color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-id-row button{flex:none;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:var(--lt-text);cursor:pointer;font:12px var(--lt-font);font-weight:600;padding:6px 10px}
  .sh-id-row button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
  .sh-id-row button.danger:hover{border-color:var(--lt-danger);color:var(--lt-danger)}
  .sh-id-row.now .nm{color:var(--lt-accent)}
  .sh-id-add{display:block;width:calc(100% - 12px);box-sizing:border-box;margin:0 6px 8px;border:1px dashed var(--lt-border);border-radius:10px;padding:9px 12px;background:transparent;color:var(--lt-accent);font:12px var(--lt-font);font-weight:600;cursor:pointer;text-align:center}
  .sh-id-add:hover{background:var(--lt-accent-soft);border-color:var(--lt-accent)}
  .sh-chip{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface-2);margin:0 6px 6px}
  .sh-chip span{flex:1;min-width:0}
  .sh-chip button,.sh-add{border:0;background:transparent;color:var(--lt-faint);cursor:pointer;font-size:16px;line-height:1;padding:2px 6px}
  .sh-chip button.fs{font-size:14px;color:var(--lt-muted)}
  .sh-chip button.fs.on{color:var(--lt-accent)}
  .sh-add{align-self:flex-start;border:1px dashed var(--lt-border);border-radius:8px;padding:6px 10px;font-size:12px;color:var(--lt-accent);background:transparent;cursor:pointer;margin:0 6px 8px}
  .sh-toast{position:fixed;left:50%;bottom:calc(12px + var(--lt-bar-h,44px));transform:translateX(-50%);z-index:100001;display:none;padding:8px 14px;border-radius:8px;background:var(--lt-text);color:#fff;pointer-events:none;font-size:13px;box-shadow:var(--lt-shadow)}
  .sh-cap{display:none;position:fixed;top:10px;right:10px;bottom:auto;z-index:2147483000;align-items:center;gap:6px;max-width:56vw;padding:6px 10px;border-radius:999px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:var(--lt-shadow);font-size:12px;color:var(--lt-text);pointer-events:auto;touch-action:none;user-select:none;-webkit-tap-highlight-color:transparent}
  .sh-cap.on{display:flex}
  .sh-edge{display:none;position:fixed;right:0;top:0;bottom:0;width:14px;z-index:2147482999;touch-action:none}
  .sh-edge.on{display:block}
  .sh-cap .t{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:28vw;font-weight:600;pointer-events:none}
  .sh-cap button{border:0;border-radius:999px;padding:6px 12px;background:var(--lt-surface-2);color:var(--lt-text);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-width:36px;min-height:36px;pointer-events:auto;touch-action:manipulation}
  .sh-cap button:hover,.sh-cap button:active{background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-cap .ico-min{display:block;width:10px;height:2px;background:currentColor;border-radius:1px;pointer-events:none}
  .sh-cap .fab{display:none;width:36px;height:36px;min-width:36px;padding:0;background:var(--lt-surface)}
  .sh-cap .fab .sh-ico{width:14px;height:14px}
  .sh-cap.mini{padding:0;gap:0;max-width:none;cursor:grab}
  .sh-cap.mini.drag{cursor:grabbing}
  .sh-cap.mini .t,.sh-cap.mini [data-a]{display:none}
  .sh-cap.mini .fab{display:inline-flex}
  .sh-ctx{display:none;position:fixed;z-index:100003;min-width:148px;padding:4px;border-radius:10px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:var(--lt-shadow)}
  .sh-ctx.on{display:block}
  .sh-ctx button{display:flex;width:100%;align-items:center;gap:8px;border:0;background:transparent;color:var(--lt-text);padding:8px 10px;border-radius:6px;cursor:pointer;font:16px var(--lt-font);text-align:left;min-height:44px}
  .sh-ctx button:hover{background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-ctx button[data-a="x"]:hover{background:#fce8e6;color:var(--lt-danger)}
  .sh-ctx{overflow:auto;overscroll-behavior:contain;box-sizing:border-box}
  .sh-ctx .sec{padding:8px 10px 2px;font-size:11px;font-weight:600;color:var(--lt-muted)}
  .sh-ctx hr{border:0;border-top:1px solid var(--lt-border);margin:4px 2px}
  .sh-ctx .lab{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-ctx .ck{flex:none;color:var(--lt-accent);font-weight:700}
  .sh-ctx .sh-sw{display:inline-block;pointer-events:none}
  .sh-ctx button.danger:hover{background:#fce8e6;color:var(--lt-danger)}
  .sh-ctx .ico-min{display:inline-block;width:11px;height:2px;background:currentColor;border-radius:1px;vertical-align:middle}
  .sh-slide{display:flex;align-items:center;gap:10px;padding:12px 12px 2px}
  .sh-slide input[type=range]{flex:1;min-width:0;height:28px;margin:0;padding:0;accent-color:var(--lt-accent);background:transparent}
  .sh-slide .v{flex:none;min-width:3.4em;border:0;background:transparent;color:var(--lt-text);font:600 13px var(--lt-mono);text-align:right;cursor:pointer;padding:4px 0}
  .sh-look{display:flex;align-items:center;gap:10px;margin:8px 6px;padding:10px 12px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface)}
  .sh-look .body{flex:1;min-width:0}
  .sh-look .nm{font-weight:600}
  .sh-look .meta{margin-top:2px;font-size:11px;color:var(--lt-muted);line-height:1.35}
  .sh-pane.float{inset:auto;z-index:20;flex-direction:column;overflow:hidden;box-sizing:border-box;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:12px;box-shadow:var(--lt-shadow);min-width:280px;min-height:200px}
  .sh-pane.float.on{display:flex}
  .sh-pane.float.focus{border-color:var(--lt-accent);box-shadow:0 14px 36px rgba(0,0,0,.22)}
  .sh-pane.float>iframe{flex:1 1 auto;width:100%;min-height:0;border:0}
  .sh-float-bar{flex:none;height:40px;display:flex;align-items:center;gap:6px;padding:0 4px 0 10px;background:var(--lt-bar);border-bottom:1px solid var(--lt-bar-edge);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
  .sh-float-bar .grab{display:none;flex:none;width:28px;height:4px;border-radius:2px;background:var(--lt-border)}
  .sh-float-bar .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 14px/1.2 var(--lt-font)}
  .sh-float-bar button{flex:none;width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:var(--lt-text);cursor:pointer;font:600 16px/1 var(--lt-font);padding:0}
  .sh-float-bar button:hover{background:var(--lt-accent-soft);color:var(--lt-accent)}
  .sh-float-bar button[data-a="x"]:hover{background:#fce8e6;color:var(--lt-danger)}
  .sh-float-rz{position:absolute;right:0;bottom:0;width:18px;height:18px;z-index:4;cursor:nwse-resize;touch-action:none}
  .sh-float-rz::after{content:"";position:absolute;right:4px;bottom:4px;width:8px;height:8px;border-right:2px solid var(--lt-muted);border-bottom:2px solid var(--lt-muted)}
  @media (max-width:899px){ .sh-float-bar .grab{display:block} .sh-pane.float{min-width:140px;min-height:160px} }
  .sh-shield{display:none;position:absolute;inset:0;z-index:80;background:transparent}
  .sh-shield.on{display:block}
  .sh-stage.sh-gesturing iframe{pointer-events:none}
  .sh-tab.min .nm{opacity:.55}
  @media (orientation: landscape){
    .sh-menu{left:8px;width:min(360px,42vw)}
  }
  @media (orientation: portrait) and (max-width:720px){
    .sh-menu{left:3%;right:3%;width:auto;bottom:calc(8px + var(--lt-bar-h,44px));max-height:86vh;padding:0 10px 10px;transition:transform .18s ease}
    .sh-menu .row{padding:14px 12px;font-size:15px}
    .sh-scrim.on{background:rgba(20,22,26,.18)}
    .sh-grab{display:block;position:relative;flex:none;height:22px;touch-action:none;cursor:grab}
    .sh-grab::after{content:"";position:absolute;left:50%;top:8px;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:var(--lt-border)}
    .sh-cap{max-width:62vw}
  }
  .sh-move{position:fixed;z-index:100004;inset:0;background:rgba(20,22,26,.28);display:flex;align-items:flex-end;justify-content:center;padding:12px 12px calc(12px + var(--lt-sab,0px));box-sizing:border-box}
  .sh-move-card{width:min(420px,100%);max-height:min(78vh,640px);display:flex;flex-direction:column;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:14px;box-shadow:var(--lt-shadow);overflow:hidden;color:var(--lt-text);font:13px var(--lt-font)}
  .sh-move-hd,.sh-move-ft{flex:none;display:flex;align-items:center;gap:8px;padding:8px 10px}
  .sh-move-hd{border-bottom:1px solid var(--lt-border)}
  .sh-move-hd b{flex:1;text-align:center;font-size:14px}
  .sh-move-hd button,.sh-move-ft button{border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface);color:var(--lt-text);font:600 13px var(--lt-font);min-height:36px;padding:6px 10px;cursor:pointer}
  .sh-move-hd button.pri,.sh-move-ft button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
  .sh-move-hd button.pri{background:var(--lt-accent);color:#fff}
  .sh-move-path{flex:none;padding:8px 12px 0;color:var(--lt-muted);font-size:12px}
  .sh-move-list{flex:1;min-height:140px;overflow:auto;padding:4px 8px 8px}
  .sh-move .row{display:flex;align-items:center;gap:10px;width:100%;padding:11px 10px;border:0;border-radius:8px;background:transparent;color:var(--lt-text);text-align:left;cursor:pointer;box-sizing:border-box;font:13px var(--lt-font)}
  .sh-move .row.folder{font-weight:600}
  .sh-move .row.placing{outline:2px solid var(--lt-accent);background:var(--lt-accent-soft);cursor:grab;touch-action:none}
  .sh-move .row.drag{position:relative;z-index:2;box-shadow:var(--lt-shadow);cursor:grabbing}
  .sh-move-ft{border-top:1px solid var(--lt-border);padding-bottom:calc(10px + var(--lt-sab,0px))}
  .sh-move-ft button{flex:1}
  .sh-move-ft button:disabled{opacity:.4;cursor:default}
</style>
<div class="sh" id="sh-root">
  <div class="sh-desk"><div class="sh-stage" id="sh-stage"><div class="sh-shield" id="sh-shield"></div></div><div class="sh-scrim" id="sh-scrim"></div></div>
  <div class="sh-bar">
    <button type="button" class="sh-start" id="sh-plus" title="Menu" aria-label="Menu"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/></svg></button>
    <div class="sh-tabs" id="sh-tabs"></div>
  </div>
  <div class="sh-menu" id="sh-menu">
    <div class="sh-grab" id="sh-grab" aria-hidden="true"></div>
    <div class="sh-menu-search">
      <button type="button" class="sh-back" id="sh-back" title="Back">‹</button>
      <input id="sh-q" type="search" placeholder="Search apps…" autocomplete="off" spellcheck="false">
      <div class="sh-title" id="sh-title"></div>
      <button type="button" class="sh-ico-btn" id="sh-nt" title="Notify" aria-label="Notify">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>
        <span class="bdg" id="sh-nt-n"></span><span class="nd" id="sh-nt-d"></span>
        <svg class="wv" id="sh-nt-w" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 8a3 3 0 0 1 4 0M2 6a6 6 0 0 1 8 0"/><circle cx="6" cy="10" r=".9" fill="currentColor" stroke="none"/></svg>
      </button>
      <button type="button" class="sh-ico-btn" id="sh-bg" title="Services" aria-label="Services">
        <span class="sh-ico run-on" aria-hidden="true"><i></i><i></i><i></i><i></i><span class="run"></span></span>
        <span class="bdg" id="sh-bg-n"></span>
      </button>
      <button type="button" class="sh-ico-btn" id="sh-gear" title="Settings" aria-label="Settings">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
      </button>
    </div>
    <div class="sh-menu-list" id="sh-menu-list"></div>
  </div>
</div>
<div class="sh-toast" id="sh-toast"></div>
<div class="sh-nstack" id="sh-nstack"></div>
<div class="sh-cap" id="sh-cap"><button type="button" class="fab" title="Show" aria-label="Show"><span class="sh-ico" aria-hidden="true"><i></i><i></i><i></i><i></i></span></button><span class="t" id="sh-cap-t"></span></div>
<div class="sh-ctx" id="sh-ctx"></div>
`;

const TAB_MENU = () => `
  <button type="button" data-a="float" title="${tr("Float", "浮動", "浮动")}">▢ <span>${tr("Float", "浮動", "浮动")}</span></button>
  <button type="button" data-a="fill" title="${tr("Full screen", "全螢幕", "全屏")}">⛶ <span>${tr("Full screen", "全螢幕", "全屏")}</span></button>
  <button type="button" data-a="min" title="${tr("Minimize", "縮到最小", "缩到最小")}"><span class="ico-min" aria-hidden="true"></span> <span>${tr("Minimize", "縮到最小", "缩到最小")}</span></button>
  <button type="button" data-a="down" title="${tr("Hide", "隱藏", "隐藏")}"><span class="ico-min" aria-hidden="true"></span> <span>${tr("Hide", "隱藏", "隐藏")}</span></button>
  <button type="button" data-a="x" title="${tr("Close", "關閉", "关闭")}">✕ <span>${tr("Close", "關閉", "关闭")}</span></button>
`;
const MENU_APP_CTX = () => `
  <button type="button" data-a="float" title="${tr("Float", "浮動", "浮动")}">▢ <span>${tr("Float", "浮動", "浮动")}</span></button>
  <button type="button" data-a="access" title="${tr("Access and records", "權限與記錄", "权限与记录")}">⚙ <span>${tr("Access & records", "權限與記錄", "权限与记录")}</span></button>
  <button type="button" data-a="move" title="${tr("Move to folder", "移到資料夾", "移到文件夹")}">↗ <span>${tr("Move to folder…", "移到資料夾…", "移到文件夹…")}</span></button>
  <button type="button" data-a="unpin" title="${tr("Uninstall", "解除安裝", "卸载")}">✕ <span>${tr("Uninstall", "解除安裝", "卸载")}</span></button>
  <button type="button" data-a="unpin-del" title="${tr("Uninstall and delete hub", "解除安裝並刪除", "卸载并删除")}">⌫ <span>${tr("Uninstall + delete", "解除安裝並刪除", "卸载并删除")}</span></button>
`;
const MENU_SHELF_CTX = () => `
  <button type="button" data-a="mkdir" title="${tr("New folder", "新資料夾", "新文件夹")}">＋ <span>${tr("New folder", "新資料夾", "新文件夹")}</span></button>
  <button type="button" data-a="rename" title="${tr("Rename", "重新命名", "重命名")}">✎ <span>${tr("Rename", "重新命名", "重命名")}</span></button>
  <button type="button" data-a="rmdir" title="${tr("Remove folder", "移除資料夾", "移除文件夹")}">⌫ <span>${tr("Remove folder", "移除資料夾", "移除文件夹")}</span></button>
`;
const MENU_ROOT_CTX = () => `
  <button type="button" data-a="mkdir" title="${tr("New folder", "新資料夾", "新文件夹")}">＋ <span>${tr("New folder", "新資料夾", "新文件夹")}</span></button>
`;
const DESK_CTX = () => `
  <button type="button" data-a="settings" title="${tr("Settings", "設定", "设置")}">⚙ <span>${tr("Settings", "設定", "设置")}</span></button>
  <button type="button" data-a="reload" title="${tr("Reload shell", "重新載入介面", "重新载入界面")}">↻ <span>${tr("Reload shell", "重新載入介面", "重新载入界面")}</span></button>
`;
const FLOAT_CTX = () => `
  <button type="button" data-a="dock" title="${tr("Dock", "停駐", "停驻")}">− <span>${tr("Dock", "停駐", "停驻")}</span></button>
  <button type="button" data-a="big" title="${tr("Large", "放大", "放大")}">□ <span>${tr("Large", "放大", "放大")}</span></button>
  <button type="button" data-a="fill" title="${tr("Full screen", "全螢幕", "全屏")}">⛶ <span>${tr("Full screen", "全螢幕", "全屏")}</span></button>
  <button type="button" data-a="x" title="${tr("Close", "關閉", "关闭")}">✕ <span>${tr("Close", "關閉", "关闭")}</span></button>
`;

const root = container.querySelector("#sh-root");
const tabsEl = container.querySelector("#sh-tabs");
const stage = container.querySelector("#sh-stage");
const shieldEl = container.querySelector("#sh-shield");
const menu = container.querySelector("#sh-menu");
const menuList = container.querySelector("#sh-menu-list");
const menuQ = container.querySelector("#sh-q");
const toastEl = container.querySelector("#sh-toast");
const nstackEl = container.querySelector("#sh-nstack");
const startBtn = container.querySelector("#sh-plus");
const ctx = container.querySelector("#sh-ctx");
const ntBtn = container.querySelector("#sh-nt");
const bgBtn = container.querySelector("#sh-bg");
const gearBtn = container.querySelector("#sh-gear");
const backBtn = container.querySelector("#sh-back");
const titleEl = container.querySelector("#sh-title");
const ntBadge = container.querySelector("#sh-nt-n");
const ntReach = container.querySelector("#sh-nt-d");
const ntWave = container.querySelector("#sh-nt-w");
const bgBadge = container.querySelector("#sh-bg-n");
const scrim = container.querySelector("#sh-scrim");
const grab = container.querySelector("#sh-grab");
ctx.innerHTML = TAB_MENU();
const coarse = () => (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches)
  || (navigator.maxTouchPoints || 0) > 0;
function menuBgCtx(x, y, t) {
  if (menuView !== "apps" || (t && t.closest && t.closest(".row"))) return;
  const prefix = menuShelfPath.slice();
  if (prefix.length) openMenuCtx("menu-shelf", { shelfPath: prefix, name: prefix[prefix.length - 1] }, x, y, t);
  else openMenuCtx("menu-root", { shelfPath: [] }, x, y, t);
}
menuList.addEventListener("contextmenu", (ev) => {
  if (menuView !== "apps" || ev.target.closest(".row")) return;
  ev.preventDefault();
  menuBgCtx(ev.clientX, ev.clientY, ev.target);
});
function openDeskCtx(x, y, t) {
  if (t && t.closest && t.closest(".sh-pane,.sh-tab,.sh-start,button,a,input,iframe")) return;
  openMenuCtx("desk", {}, x, y, t);
}
stage.addEventListener("contextmenu", (ev) => {
  if (ev.target.closest(".sh-pane")) return;
  ev.preventDefault();
  openDeskCtx(ev.clientX, ev.clientY, ev.target);
});
const barEl = root.querySelector(".sh-bar");
function openBarCtx(x, y, t) {
  if (t && t.closest && t.closest(".sh-tab,.sh-start,button")) return;
  openMenuCtx("desk", {}, x, y, t);
}
barEl.addEventListener("contextmenu", (ev) => {
  if (ev.target.closest(".sh-tab,.sh-start,button")) return;
  ev.preventDefault();
  openBarCtx(ev.clientX, ev.clientY, ev.target);
});
const sessions = [];
const WIN_KEY = ["shell", "win"];
let winMem = {};
let winZ = 12;
let cascadeN = 0;
kernel.local.get(WIN_KEY).then((v) => {
  if (v && typeof v === "object" && !Array.isArray(v)) winMem = Object.assign({}, v, winMem);
}).catch(() => {});
let activeId = null;
let stageId = null;
let menuOpen = false;
let menuView = "apps";
let deskPage = "";
let menuShelfPath = [];
let menuHere = [];
const ORDER_KEY = ["shell", "order"];
let menuOrder = {};
function saveMenuOrder() {
  clearTimeout(saveMenuOrder._t);
  saveMenuOrder._t = setTimeout(() => { kernel.local.set(ORDER_KEY, menuOrder).catch(() => {}); }, 40);
}
function setMenuShelf(path) {
  menuShelfPath = (path || []).slice();
  if (!menuShelfPath.length) return;
  menuHere = menuShelfPath.slice();
  kernel.local.set(["shell", "menuHere"], menuHere).catch(() => {});
}
kernel.local.get(ORDER_KEY).then((v) => {
  if (v && typeof v === "object" && !Array.isArray(v)) menuOrder = v;
  if (menuOpen && menuView === "apps") renderApps(menuQ.value);
}).catch(() => {});
kernel.local.get(["shell", "menuHere"]).then((v) => {
  if (Array.isArray(v)) menuHere = v.map(String);
}).catch(() => {});
let menuRows = [];
let menuCatalog = [];
let menuFolders = [];
let inboxOpened = false;
let prevId = null;
let selNotifyId = null;
let ctxMode = "tab"; // tab | menu-app | menu-shelf | menu-root | notify
let ctxTarget = null;
let kbIndex = -1; // keyboard highlight in the Start list

function notifyCanOpen(note) {
  const open = note && note.open;
  return !!(open && ((open.path && open.path.length) || open.cmd === "retry-signal"));
}
function openNotifyNote(note) {
  if (notifyApiRef && typeof notifyApiRef._open === "function") notifyApiRef._open(note && note.open);
}
async function dismissNotify(id) {
  await kernel.call("notify.mark", [id, "read"]);
  paintBadges();
}
/** The browser's full-screen element when it is not the whole page (e.g. a video). */
function fsLayer() {
  const f = document.fullscreenElement;
  return f && f !== document.documentElement ? f : null;
}
function nstackHost() {
  return fsLayer() || nstackEl;
}
function mkNact(label, cls, fn) {
  const b = document.createElement("button");
  b.type = "button";
  if (cls) b.className = cls;
  b.textContent = label;
  b.onclick = (e) => { e.stopPropagation(); fn(); };
  return b;
}
function showNotifyPop(row) {
  if (menuOpen && menuView === "notify") return;
  const note = row.note || {};
  const canOpen = notifyCanOpen(note);
  const host = nstackHost();
  const el = document.createElement("div");
  el.className = "sh-npop";
  el.innerHTML = `<div class="hd"><b></b><span class="st"></span></div><div class="bd"></div><div class="sh-nact"></div>`;
  el.querySelector("b").textContent = note.title || "Notify";
  el.querySelector(".st").textContent = ago(row.ts || note.ts);
  el.querySelector(".bd").textContent = note.body || "";
  const act = el.querySelector(".sh-nact");
  const closePop = () => {
    clearTimeout(autoT);
    el.remove();
  };
  if (canOpen) {
    act.appendChild(mkNact("Open", "pri", () => {
      openNotifyNote(note);
      dismissNotify(row.id).catch(() => {});
      closePop();
    }));
  }
  act.appendChild(mkNact("Inbox", "", () => {
    showPanel("notify").catch(() => {});
    closePop();
  }));
  act.appendChild(mkNact("Dismiss", "", () => {
    dismissNotify(row.id).catch(() => {});
    closePop();
  }));
  let autoT = setTimeout(closePop, BANNER_MS);
  el.onmouseenter = () => clearTimeout(autoT);
  el.onmouseleave = () => { autoT = setTimeout(closePop, BANNER_MS); };
  host.appendChild(el);
}
notifyUi = {
  pop: showNotifyPop,
  changed() {
    clearTimeout(notifyUi._t);
    notifyUi._t = setTimeout(() => {
      paintBadges();
      if (menuOpen && menuView === "notify") renderNotify();
      if (ctx.classList.contains("on") && ctxMode === "notify" && ctxTarget) openNotifyCtx(ctxTarget).catch(() => {});
    }, 60);
  },
};
document.addEventListener("fullscreenchange", () => {
  if (!nstackEl) return;
  const host = fsLayer() || container;
  if (host !== nstackEl.parentNode && nstackEl.parentNode) host.appendChild(nstackEl);
});

function pathKey(p) { return (Array.isArray(p) ? p : []).filter(Boolean).join("\n"); }
function isShellPath(p) { return pathKey(p) === pathKey(SHELL_PATH); }
function isChromeApp(p) {
  return Array.isArray(p) && p[0] === "hub" && CHROME[p[1]];
}
function clipName(raw, max = 14) {
  const t = String(raw || "").trim() || "app";
  if (t.length <= max) return t;
  const head = Math.max(3, Math.ceil((max - 1) * 0.45));
  const tail = Math.max(3, max - 1 - head);
  return t.slice(0, head) + "…" + t.slice(-tail);
}
/** What a window is called: a program by the name the menu uses, a file by its own. */
function nameIn(title, path) {
  const leaf = (path && path[path.length - 1]) || "", raw = String(title || leaf), i = raw.indexOf(" · ");
  if (i > 0) { const prog = raw.slice(0, i); return shown(prog, [prog]) + raw.slice(i); }
  return !title || raw.toLowerCase() === leaf.toLowerCase() ? shown(leaf, path) : shown(raw, path);
}
function tabLabel(title, path) {
  return clipName(nameIn(title, path) || "app", 14);
}
// The same signed .icon Hub shows (pkg.icon), cached per path; the grid glyph stands in until it lands.
const ICON_TTL_MS = 10 * 60 * 1000;
const appIcons = new Map(); // path key → { url, at }
let iconRepaintT = 0;
function iconRepaint() {
  clearTimeout(iconRepaintT);
  iconRepaintT = setTimeout(() => {
    paintTabs();
    if (menuOpen && menuView === "apps") renderApps(menuQ.value);
  }, 60);
}
function iconOf(path) {
  const k = pathKey(path);
  if (!k) return "";
  const hit = appIcons.get(k);
  if (hit && Date.now() - hit.at < ICON_TTL_MS) return hit.url;
  if (!hit || !hit.pending) {
    appIcons.set(k, { url: hit ? hit.url : "", at: hit ? hit.at : 0, pending: true });
    kernel.call("pkg.icon", { path }).then((url) => {
      const prev = appIcons.get(k);
      const next = typeof url === "string" && url.startsWith("data:image/") ? url : "";
      appIcons.set(k, { url: next, at: Date.now() });
      if (!prev || prev.url !== next) iconRepaint();
    }).catch(() => appIcons.set(k, { url: "", at: Date.now() }));
  }
  return hit ? hit.url : "";
}
function icoHtml(running, path) {
  const url = path ? iconOf(path) : "";
  if (url) return `<span class="sh-ico img${running ? " run-on" : ""}" aria-hidden="true"><img src="${url.replace(/"/g, "&quot;")}" alt=""><span class="run"></span></span>`;
  return `<span class="sh-ico${running ? " run-on" : ""}" aria-hidden="true"><i></i><i></i><i></i><i></i><span class="run"></span></span>`;
}
function toast(msg, ms = 1600) {
  toastEl.textContent = msg;
  toastEl.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.style.display = "none"; }, ms);
}
function activeSess() { return sessions.find((x) => x.id === activeId) || null; }

// In real full screen, ask the browser for the keyboard (Keyboard Lock API): ⌘W, Ctrl+Tab and
// friends then reach EUS instead of closing the browser tab. Escape is still the user's way out.
let keysLocked = false;
function lockKeys() {
  const kb = navigator.keyboard;
  if (!kb || typeof kb.lock !== "function" || !document.fullscreenElement) return;
  kb.lock().then(() => { keysLocked = true; document.documentElement.setAttribute("data-lt-locked", "1"); }).catch(() => {});
}
function unlockKeys() {
  const kb = navigator.keyboard;
  if (kb && typeof kb.unlock === "function") { try { kb.unlock(); } catch {} }
  keysLocked = false;
  document.documentElement.removeAttribute("data-lt-locked");
}

/** onUserExit: the user (not an app) left full screen — Esc twice or the browser's own exit. */
function makeCap(el, onUserExit) {
  const IDLE = 3200, PAD = 8, TRIES = 5, TRIES_MS = 4000;
  el.insertAdjacentHTML("afterbegin", `<button type="button" data-a="back" title="Back" aria-label="Back" style="display:none">‹</button>`);
  el.insertAdjacentHTML("beforeend", `
    <button type="button" data-a="unfs" title="Desktop" aria-label="Desktop">▦</button>
    <button type="button" data-a="down" title="Hide"><span class="ico-min" aria-hidden="true"></span></button>
    <button type="button" data-a="x" title="Quit">✕</button>
  `);
  const tEl = el.querySelector(".t");
  const backEl = el.querySelector("[data-a=back]");
  // Emergency exit while the button is hidden. Touch: pull in from the right edge 5 times.
  // Keyboard: press Esc 5 times. Either brings the button back for this full screen.
  const edge = document.createElement("div");
  edge.className = "sh-edge";
  let edgeX = null, pulls = [];
  const tally = (list) => { const t = Date.now(); list.push(t); while (list.length && t - list[0] > TRIES_MS) list.shift(); return list.length >= TRIES; };
  edge.addEventListener("pointerdown", (e) => { edgeX = e.clientX; });
  edge.addEventListener("pointermove", (e) => {
    if (edgeX == null || edgeX - e.clientX < 30) return;
    edgeX = null;
    if (tally(pulls)) { pulls = []; reveal(); }
  });
  edge.addEventListener("pointerup", () => { edgeX = null; });
  edge.addEventListener("pointercancel", () => { edgeX = null; });
  function reveal() {
    if (!fs || live) return;
    fabForce = true;
    show();
    toast("Multitask button is back");
  }
  function syncEdge() {
    const on = fs && !live && !fabOn() && coarse();
    edge.classList.toggle("on", on);
    if (on && edge.parentElement !== el.parentElement && el.parentElement) el.parentElement.appendChild(edge);
  }
  let fs = false, live = false, mini = false, x = null, y = null, fabX = null, fabY = null;
  try {
    const p = window.LT && LT.chrome && LT.chrome.fabPos && LT.chrome.fabPos();
    if (p) { x = p.x; y = p.y; fabX = p.x; fabY = p.y; }
  } catch {}
  let idleT = 0, peekT = 0, escs = [], lock = 0;
  // The button is how anyone leaves full screen, so it is always there. The only way it goes
  // away is an app asking to hide it and the user saying yes (Services › Kiosk) — fabForce.
  let fabForce = null;
  function fabOn() {
    return fabForce != null ? !!fabForce : true;
  }
  function status() {
    return { on: !!fs, fab: fabForce };
  }
  function topPad() {
    try {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lt-sat"));
      return (Number.isFinite(v) ? v : 0) + 8;
    } catch { return 10; }
  }
  function size() {
    return { w: el.offsetWidth || (mini ? 36 : 200), h: el.offsetHeight || 36 };
  }
  // Measured while mini so the anchor matches the real pill (border included), 36 until then.
  let fabW = 36;
  function miniFabW() {
    return fabW;
  }
  function expandedLeft(w) {
    const V = LT.chrome.vp();
    const aL = fabX != null ? fabX : (x != null ? x : V.w - miniFabW() - 10);
    const aR = aL + miniFabW();
    if (aL + w <= V.w - PAD) return aL;
    return Math.max(PAD, aR - w);
  }
  function place() {
    const host = fs ? (fsLayer() || document.body) : container;
    if (el.parentElement !== host) host.appendChild(el);
  }
  function pos() {
    if (!live) return;
    const V = LT.chrome.vp();
    if (fabX == null || fabY == null) {
      fabX = V.w - miniFabW() - 10;
      fabY = Math.max(10, topPad());
    }
    if (mini) {
      if (!pid) { x = fabX; y = fabY; }
    } else {
      void el.offsetWidth;
      const ew = el.offsetWidth || 200;
      x = expandedLeft(ew);
      y = fabY;
    }
    const s = size();
    x = Math.max(PAD, Math.min(x, V.w - s.w - PAD));
    y = Math.max(PAD, Math.min(y, V.h - s.h - PAD));
    if (mini) { fabX = x; fabY = y; fabW = s.w || fabW; }
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.style.right = "auto";
    el.style.bottom = "auto";
  }
  function armIdle() {
    clearTimeout(idleT);
    idleT = 0;
    if (!fs || !live || mini) return;
    idleT = setTimeout(() => { if (fs && live && !mini) setMini(true); }, IDLE);
  }
  function setMini(on) {
    if (!live) return;
    mini = !!on;
    el.classList.toggle("mini", mini);
    el.classList.remove("drag");
    void el.offsetWidth;
    if (mini) { x = fabX; y = fabY; }
    pos();
    if (mini) { clearTimeout(idleT); idleT = 0; }
    else armIdle();
  }
  function show() {
    live = true; mini = false;
    el.classList.add("on");
    el.classList.remove("mini", "drag");
    void el.offsetWidth;
    pos();
    armIdle();
    syncEdge();
  }
  function hide() {
    live = mini = false;
    clearTimeout(idleT); idleT = 0;
    clearTimeout(peekT); peekT = 0;
    el.classList.remove("on", "mini", "drag");
    syncEdge();
  }
  function sync(title, back) {
    if (title != null && tEl) tEl.textContent = title;
    if (back !== undefined) {
      backEl.style.display = back ? "" : "none";
      backEl.title = back ? "Back to " + back : "Back";
      backEl.setAttribute("aria-label", backEl.title);
    }
    root.classList.toggle("is-fs", fs);
    place();
    if (!fs) { hide(); return; }
    if (fabOn() && !live) show();
    el.classList.toggle("on", live);
    el.classList.toggle("mini", live && mini);
    if (live) pos();
    syncEdge();
  }
  function set(on, opts) {
    on = !!on;
    // fab:false = hide floating chrome while full screen. fab:null = clear force (use OS/chrome default).
    if (opts && "fab" in opts) {
      if (!on || opts.fab === null) fabForce = null;
      else fabForce = !!opts.fab;
    } else if (!on) fabForce = null;
    if (on === fs) { sync(); if (opts && "fab" in opts) applyFab(); return; }
    fs = on;
    // The whole page, not #root: dialogs, asks and call overlays mount on body and must stay visible.
    const host = document.documentElement;
    const nwWin = window.__EUS_WIN;
    if (fs) {
      // True OS-level fullscreen on desktop host (covers Windows taskbar / macOS menu bar),
      // falling back to Browser Fullscreen API on web.
      if (nwWin && typeof nwWin.setFullscreen === "function") {
        nwWin.setFullscreen(true);
        if (fabOn()) lockKeys();
      } else if (fabOn() && host.requestFullscreen) {
        Promise.resolve(host.requestFullscreen()).then(lockKeys, () => {});
      }
      sync();
    } else {
      unlockKeys();
      if (nwWin && typeof nwWin.setFullscreen === "function" && nwWin.isFullscreen()) nwWin.setFullscreen(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      sync();
    }
  }
  function armPeek() {
    if (!fs || fabOn() || live) return;
    clearTimeout(peekT);
    peekT = setTimeout(() => {
      peekT = 0;
      if (fs && !live && !coarse() && (document.hidden || !document.hasFocus())) show();
    }, IDLE);
  }
  let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, pid = 0;
  el.addEventListener("pointerup", (e) => {
    if (pid && e.pointerId === pid) {
      pid = 0;
      el.classList.remove("drag");
      if (!moved && mini) setMini(false);
      else if (moved) {
        fabX = x; fabY = y;
        if (window.LT && LT.chrome) LT.chrome.set({ fabPos: { x, y } });
      }
      return;
    }
    const btn = e.target.closest("[data-a]");
    if (!btn || mini) return;
    e.preventDefault();
    e.stopPropagation();
    const now = U.now();
    if (now - lock < 450) return;
    lock = now;
    runOp(btn.getAttribute("data-a"));
    if (fs && live) armIdle();
  });
  el.addEventListener("pointerdown", (e) => {
    if (!live || e.button) return;
    if (!mini) { armIdle(); return; }
    e.preventDefault();
    pid = e.pointerId; moved = false;
    sx = e.clientX; sy = e.clientY;
    ox = x == null ? LT.chrome.px(el.getBoundingClientRect().left) : x;
    oy = y == null ? LT.chrome.px(el.getBoundingClientRect().top) : y;
    el.classList.add("drag");
    el.setPointerCapture(pid);
  });
  el.addEventListener("pointermove", (e) => {
    if (!pid || e.pointerId !== pid) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) moved = true;
    if (!moved) return;
    x = ox + LT.chrome.px(dx); y = oy + LT.chrome.px(dy);
    pos();
  });
  el.addEventListener("pointercancel", (e) => {
    if (!pid || e.pointerId !== pid) return;
    pid = 0;
    el.classList.remove("drag");
  });
  window.addEventListener("blur", armPeek);
  window.addEventListener("focus", () => { clearTimeout(peekT); peekT = 0; });
  document.addEventListener("visibilitychange", () => { if (document.hidden) armPeek(); });
  document.addEventListener("fullscreenchange", () => {
    if (window.__EUS_WIN && window.__EUS_WIN.isFullscreen()) return;
    const left = fs && !document.fullscreenElement;
    if (left) { fs = false; fabForce = null; unlockKeys(); }
    sync();
    if (left && onUserExit) onUserExit();
  });
  window.addEventListener("eus-win-fs", (e) => {
    const isFs = !!(e && e.detail && e.detail.fullscreen);
    if (!isFs && fs) {
      fs = false; fabForce = null; unlockKeys(); sync();
      if (onUserExit) onUserExit();
    } else if (isFs && !fs) {
      fs = true; sync();
    }
  });
  const onEsc = () => {
    if (!fs) return false;
    if (tally(escs)) {
      escs = [];
      set(false);
      if (onUserExit) onUserExit();
    }
    return true;
  };
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !fs) return;
    e.stopPropagation();
    e.preventDefault();
    onEsc();
  }, true);
  // Escape pressed inside an app frame counts too, so the way out works wherever focus is.
  window.addEventListener("lt-guest-key", (e) => { if (e.detail && e.detail.key === "Escape") onEsc(); });
  window.addEventListener("resize", () => {
    if (live && !mini) void el.offsetWidth;
    if (live) pos();
  });
  function applyFab() {
    if (!fs) return;
    if (fabOn()) { if (!live) show(); }
    else hide();
  }
  return { get on() { return fs; }, set, sync, applyFab, status, reveal };
}

const cap = makeCap(container.querySelector("#sh-cap"), () => {
  const key = activeAppKey();
  if (key && kernel.kiosk(key.split("\n")) === true) return;
  rememberFs(false);
});
/** Per app: its own shell.fullscreen request { on, fab }. Keyed by the calling app (the gate
 *  names it), so a request made while mounting lands on that app and applies when it gains focus.
 *  The user's own enter/leave overrides `on` for that app until it asks again. */
const chromeByApp = new Map();
function rememberFs(on) {
  const key = activeAppKey();
  if (!key) return;
  chromeByApp.set(key, Object.assign({}, chromeByApp.get(key) || {}, { on: !!on }));
}
function activeAppKey() {
  const s = activeSess();
  return s && s.path ? pathKey(s.path) : "";
}
function chromeWant(key) { return (key && chromeByApp.get(key)) || null; }
function fabOptsFor(key) {
  const r = chromeWant(key);
  if (!r || r.fab == null) return undefined;
  if (r.fab === false && kernel.hideFab(key.split("\n")) !== true) return undefined;
  return { fab: r.fab };
}
/** Focus changes may enter full screen (the app's Kiosk stance or own request) but never
 *  leave it: only the user does that (Desktop, Esc ×5, the browser's exit, Quit with no way back).
 *  A float stays a float: kiosk and chromeWant do not pull it into full screen. */
function applyChromeForActive() {
  const s = activeSess();
  if (s && s.floated) {
    if (cap.on) cap.set(false);
    return;
  }
  const key = activeAppKey();
  if (!key) { if (cap.on) cap.set(false); return; }
  const r = chromeWant(key);
  const kiosk = kernel.kiosk(key.split("\n")) === true;
  const on = r && r.on != null ? !!r.on : kiosk;
  if (cap.on || (on && !menuOpen)) cap.set(true, fabOptsFor(key) || { fab: null });
}
/** The session that opened s through shell.open, while it is still around. */
function openerOf(s) {
  const o = s && s.opener ? sessions.find((x) => x.id === s.opener) : null;
  return o && o.id !== s.id ? o : null;
}
function callerSession(app) {
  if (!Array.isArray(app) || !app.length) return null;
  const k = pathKey(app);
  const own = sessions.filter((x) => pathKey(x.path) === k);
  return own.find((x) => x.id === activeId) || own.sort((a, b) => b.lastFocus - a.lastFocus)[0] || null;
}
function chrome() {
  const s = activeSess();
  const o = openerOf(s);
  cap.sync(s ? clipName(tabLabel(s.title, s.path), 18) : "", o ? clipName(tabLabel(o.title, o.path), 14) : "");
}

function runOp(a) {
  closeCtx();
  if (a === "float") { const s = activeSess(); if (s) floatSession(s); return; }
  if (a === "fill") { const s = activeSess(); if (s) fillSession(s, true); return; }
  if (a === "min") { if (activeId) minimizeSession(activeId); return; }
  if (a === "unfs") {
    rememberFs(false);
    cap.set(false);
    return;
  }
  const wasFs = cap.on;
  if (a === "fs") {
    const next = !cap.on;
    rememberFs(next);
    cap.set(next, next ? fabOptsFor(activeAppKey()) : undefined);
    return;
  }
  const back = openerOf(activeSess());
  if (back) back.docked = true;
  if (a === "back") {
    if (back) focusSession(back.id);
    return;
  }
  if (a === "x" && activeId) killSession(activeId);
  else if (a === "down" && activeId) hideToBackground(activeId);
  if (back) focusSession(back.id);
  else if (wasFs) cap.set(false);
}
function syncScrim() { scrim.classList.toggle("on", menuOpen || ctx.classList.contains("on")); }
function closeCtx() {
  ctx.classList.remove("on");
  ctxMode = "tab";
  ctxTarget = null;
  syncScrim();
}
let armPtr = null, armAt = 0, ctxOpenedAt = 0, opsLock = 0;
function showCtx(x, y, opts) {
  ctxOpenedAt = Date.now();
  opsLock = 0;
  const pad = 8;
  const ox = (opts && opts.ox) || 0;
  const oy = (opts && opts.oy) || 0;
  const V = LT.chrome.vp();
  ctx.style.maxHeight = (V.h - 2 * pad) + "px";
  ctx.style.maxWidth = (V.w - 2 * pad) + "px";
  ctx.classList.add("on");
  syncScrim();
  const w = ctx.offsetWidth || 160;
  const h = ctx.offsetHeight || 120;
  let left = (opts && opts.right ? LT.chrome.px(opts.right) - w : LT.chrome.px(x)) + ox;
  let top = (opts && opts.up ? LT.chrome.px(opts.up) - h : LT.chrome.px(y)) + oy;
  // Anchored under a button: open upward when it would not fit below.
  if (opts && opts.flip != null && top + h > V.h - pad) top = LT.chrome.px(opts.flip) - h;
  left = Math.max(pad, Math.min(left, V.w - w - pad));
  top = Math.max(pad, Math.min(top, V.h - h - pad));
  ctx.style.left = left + "px";
  ctx.style.top = top + "px";
}
function showTabMenu(el, x, y) {
  ctxMode = "tab";
  ctxTarget = null;
  ctx.innerHTML = TAB_MENU();
  showCtx(x, y, { oy: -8, up: el.getBoundingClientRect().top });
}
function openMenuCtx(mode, target, x, y) {
  ctxMode = mode;
  ctxTarget = target;
  let html = "";
  if (mode === "menu-app") html = MENU_APP_CTX();
  else if (mode === "menu-shelf") html = MENU_SHELF_CTX();
  else if (mode === "menu-root") html = MENU_ROOT_CTX();
  else if (mode === "desk") html = DESK_CTX();
  else if (mode === "tab") html = TAB_MENU();
  ctx.innerHTML = html;
  showCtx(x, y);
}
async function refreshMenuUi() {
  await buildMenuRows();
  if (menuOpen && menuView === "apps") renderApps(menuQ.value);
  syncHeader();
}
async function runMenuCtx(a) {
  const target = ctxTarget;
  closeCtx();
  try {
    if (a === "mkdir") {
      const base = (target && target.shelfPath) ? target.shelfPath.slice() : menuShelfPath.slice();
      const n = await LT.ui.prompt("Folder name");
      if (n == null) return;
      const name = String(n).trim();
      if (!name) return LT.ui.alert("Give the folder a name");
      if (name.includes("/") || name.includes("\n")) return LT.ui.alert("A folder name cannot contain /");
      await kernel.ensureMenuFolder([...base, name]);
      setMenuShelf([...base, name]);
      await refreshMenuUi();
      return;
    }
    if (a === "rename" && target && target.shelfPath) {
      const cur = target.shelfPath.slice();
      const n = await LT.ui.prompt("Rename folder", cur[cur.length - 1] || "");
      if (n == null) return;
      const name = String(n).trim();
      if (!name) return LT.ui.alert("Give the folder a name");
      if (name.includes("/") || name.includes("\n")) return LT.ui.alert("A folder name cannot contain /");
      const r = await kernel.renameMenuShelf(cur, name);
      setMenuShelf((r && r.shelf) ? r.shelf.slice() : [...cur.slice(0, -1), name]);
      await refreshMenuUi();
      return;
    }
    if (a === "rmdir" && target && target.shelfPath) {
      const cur = target.shelfPath.slice();
      const ok = await LT.ui.confirm("Remove folder \"" + (cur[cur.length - 1] || "") + "\"?\nApps inside move to the parent shelf.");
      if (!ok) return;
      await kernel.removeMenuShelf(cur);
      if (shelfPrefixMatch(menuShelfPath, cur) && menuShelfPath.length >= cur.length) {
        setMenuShelf(cur.slice(0, -1));
      }
      await refreshMenuUi();
      return;
    }
    if (a === "float" && target && target.path) {
      const path = target.path.slice();
      const name = target.name;
      closeMenu();
      await openSession(path, { title: name, window: true });
      return;
    }
    if (a === "access" && target && target.path) {
      await LT.Gate.panel(kernel, target.path, { focus: "access" });
      return;
    }
    if (a === "move" && target && target.path) {
      const row = (await kernel.listInstall()).find((e) => pathKey(e.path) === pathKey(target.path));
      const name = (row && row.name) || target.name || target.path[target.path.length - 1];
      const sess = findSession(target.path);
      const picked = await pickMove({ path: target.path.slice(), name, running: !!(sess && !sess.suspended) });
      if (!picked) return;
      await kernel.install({ name, path: target.path, shelf: picked.shelf.slice() });
      storeFolderOrder(picked.shelf, picked.ids);
      const id = "a:" + pathKey(target.path);
      const dest = picked.shelf.join("\n");
      for (const k of Object.keys(menuOrder)) {
        if (k === dest || !Array.isArray(menuOrder[k])) continue;
        if (menuOrder[k].includes(id)) menuOrder[k] = menuOrder[k].filter((x) => x !== id);
      }
      saveMenuOrder();
      await refreshMenuUi();
      return;
    }
    if (a === "settings") { await showPanel("desk"); return; }
    if (a === "reload") { await reloadChrome(); return; }
    if ((a === "unpin" || a === "unpin-del") && target && target.path) {
      const del = a === "unpin-del";
      if (del) {
        const ok = await LT.ui.confirm("Uninstall and delete hub path (with descendants)?");
        if (!ok) return;
      }
      await kernel.uninstall(target.path, { del, tree: del });
      await refreshMenuUi();
    }
  } catch (err) {
    await LT.ui.alert(String(err.message || err));
  }
}

/** Reorder taskbar tabs: mouse drags at once; touch drags after a long press (menu closes). */
function bindTabDrag(el, s) {
  let sx = 0, down = false, armed = false, drag = null, pid = null, t0 = 0, dropAt = 0;
  el.addEventListener("click", (e) => {
    if (Date.now() - dropAt > 400) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    down = true; sx = e.clientX; pid = e.pointerId; t0 = Date.now();
    armed = e.pointerType === "mouse";
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  });
  el.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
  el.addEventListener("pointermove", (e) => {
    if (!down || e.pointerId !== pid) return;
    if (e.pointerType === "mouse" && !(e.buttons & 1)) { end(e); return; }
    if (!armed && Date.now() - t0 >= 480) armed = true;
    const dx = e.clientX - sx;
    if (!drag) {
      if (!armed || Math.abs(dx) < 6) return;
      closeCtx();
      const tabs = [...tabsEl.children];
      drag = { tabs, from: tabs.indexOf(el), to: tabs.indexOf(el), rects: tabs.map((x) => x.getBoundingClientRect()) };
      try { el.setPointerCapture(pid); } catch {}
      tabsEl.classList.add("dragging");
      el.classList.add("drag");
    }
    e.preventDefault();
    const r = drag.rects[drag.from];
    const mid = r.left + r.width / 2 + dx;
    let to = 0;
    drag.rects.forEach((q, i) => { if (i !== drag.from && q.left + q.width / 2 < mid) to++; });
    drag.to = to;
    const step = LT.chrome.px(r.width) + 2;
    drag.tabs.forEach((x, i) => {
      if (x === el) x.style.transform = "translateX(" + LT.chrome.px(dx) + "px)";
      else if (drag.from < to && i > drag.from && i <= to) x.style.transform = "translateX(" + -step + "px)";
      else if (drag.from > to && i >= to && i < drag.from) x.style.transform = "translateX(" + step + "px)";
      else x.style.transform = "";
    });
  });
  function end(e) {
    if (e.pointerId !== pid) return;
    down = false; armed = false;
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
    if (!drag) return;
    const { from, to, tabs } = drag;
    drag = null;
    tabsEl.classList.remove("dragging");
    el.classList.remove("drag");
    for (const x of tabs) x.style.transform = "";
    dropAt = Date.now();
    if (from !== to) {
      const order = sessions.filter((x) => x.docked && x !== s);
      order.splice(to, 0, s);
      let j = 0;
      for (let i = 0; i < sessions.length; i++) if (sessions[i].docked) sessions[i] = order[j++];
    }
    paintTabs();
  }
  el.addEventListener("lostpointercapture", (e) => { if (drag) end(e); });
}

/** Tabs are kept per session (not rebuilt), so a press or drag survives a repaint mid-gesture. */
/** Activity › Live: what is open on this device (titles and paths only, never contents). */
function reportActivity() {
  clearTimeout(reportActivity._t);
  reportActivity._t = setTimeout(() => {
    const apps = sessions.map((s) => ({ title: s.title || "", path: s.path || [], active: s.id === activeId }));
    kernel.call("activity.report", { apps }).catch(() => {});
  }, 1500);
}
function paintTabs() {
  reportActivity();
  const front = stageFront();
  const docked = sessions.filter((s) => s.docked && !s.floated);
  const keep = new Set(docked.map((s) => s._tab).filter(Boolean));
  for (const el of [...tabsEl.children]) if (!keep.has(el)) el.remove();
  const avail = Math.max(80, tabsEl.clientWidth || 280);
  const n = Math.max(1, docked.length);
  let w = Math.min(TAB_IDEAL, Math.max(MIN_TAB, Math.floor(avail / n)));
  docked.forEach((s, i) => {
    const el = s._tab || makeTab(s);
    el.className = "sh-tab" + (front && s.id === front.id && !s.minimized ? " on" : "") + (s.minimized ? " min" : "") + (el.classList.contains("drag") ? " drag" : "");
    el.style.width = w + "px";
    el.title = "/" + (s.path || []).join("/");
    const html = `${icoHtml(!s.suspended || kernel.live(s.path), s.path)}<span class="nm">${clipName(nameIn(s.title, s.path), Math.max(8, Math.floor(w / 8)))}</span>`;
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
    if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null);
  });
  for (const s of sessions) if (s.floated) syncFloatChrome(s);
  chrome();
}
function makeTab(s) {
  const el = document.createElement("div");
  s._tab = el;
  el.addEventListener("click", (ev) => {
    if (s.id === activeId) {
      if (ctx.classList.contains("on") && ctxMode === "tab") closeCtx();
      else {
        const r = el.getBoundingClientRect();
        showTabMenu(el, ev.clientX || r.left + r.width / 2, ev.clientY || r.bottom);
      }
    } else {
      closeCtx();
      focusSession(s.id);
    }
  });
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    focusSession(s.id);
    showTabMenu(el, ev.clientX, ev.clientY);
  });
  bindTabDrag(el, s);
  el.addEventListener("auxclick", (ev) => {
    if (ev.button !== 1) return;
    ev.preventDefault();
    killSession(s.id);
  });
  return el;
}

/** Phones (viewport < 900) keep one float; desktop and tablet keep as many as you open. */
function phoneFloat() {
  const w = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth || 0;
  return w < 900;
}
function floatMin() { return phoneFloat() ? { w: 140, h: 160 } : { w: 280, h: 200 }; }
function stageBox() {
  return { w: stage.clientWidth || 1, h: stage.clientHeight || 1 };
}
function clampBounds(b) {
  return LT.ui.float.clamp(b, stageBox(), floatMin());
}
function defaultBounds() {
  const box = stageBox();
  if (phoneFloat()) {
    const w = Math.round(Math.min(220, Math.max(156, box.w * 0.48)));
    const h = Math.round(Math.min(320, Math.max(200, box.h * 0.36)));
    return clampBounds({ x: box.w - w - 10, y: 10, w, h });
  }
  const w = Math.max(280, Math.min(560, Math.round(box.w * 0.46) || 420));
  const h = Math.max(200, Math.min(440, Math.round(box.h * 0.62) || 320));
  const o = (cascadeN++ % 5) * 28;
  return clampBounds({ x: Math.round((box.w - w) / 2) - 20 + o, y: Math.round((box.h - h) / 2) - 12 + o, w, h });
}
function largeBounds() {
  const box = stageBox();
  const w = Math.max(floatMin().w, Math.round(box.w * 0.86));
  const h = Math.max(floatMin().h, Math.round(box.h * 0.86));
  return clampBounds({ x: Math.round((box.w - w) / 2), y: Math.round((box.h - h) / 2), w, h });
}
function applyBounds(s, b) {
  s.bounds = { x: b.x, y: b.y, w: b.w, h: b.h };
  s.pane.style.left = b.x + "px";
  s.pane.style.top = b.y + "px";
  s.pane.style.width = b.w + "px";
  s.pane.style.height = b.h + "px";
  const fr = s.pane.querySelector("iframe");
  if (fr && s.bar) {
    const bar = s.bar.offsetHeight || 40;
    fr.style.height = Math.max(1, b.h - bar) + "px";
    fr.style.width = "100%";
  }
}
function rememberBounds(s) {
  if (!s || !s.path || !s.bounds) return;
  const b = s.free || s.bounds;
  winMem[pathKey(s.path)] = { x: b.x, y: b.y, w: b.w, h: b.h, big: !!s.big };
  clearTimeout(rememberBounds._t);
  rememberBounds._t = setTimeout(() => { kernel.local.set(WIN_KEY, winMem).catch(() => {}); }, 180);
}
function placeNotice() {
  clearTimeout(placeNotice._t);
  placeNotice._t = setTimeout(() => { try { window.dispatchEvent(new Event("lt-chrome")); } catch {} }, 40);
}
function shield(on, cursor) {
  shieldEl.classList.toggle("on", !!on);
  shieldEl.style.cursor = on ? (cursor || "default") : "";
  stage.classList.toggle("sh-gesturing", !!on);
}
function raiseFloat(s) {
  if (!s || !s.floated) return;
  s.z = ++winZ;
  s.pane.style.zIndex = String(s.z);
}
function syncFloatChrome(s) {
  if (!s || !s.bar) return;
  const nm = s.bar.querySelector(".nm");
  if (nm) nm.textContent = nameIn(s.title, s.path);
  const big = s.bar.querySelector("[data-a=big]");
  if (big) {
    big.textContent = s.big ? "❐" : "□";
    big.title = s.big ? "Normal" : "Large";
    big.setAttribute("aria-label", big.title);
  }
}
function stageFront() {
  const hit = stageId && sessions.find((s) => s.id === stageId && s.docked && !s.floated && !s.minimized && !s.suspended);
  if (hit) return hit;
  const list = sessions.filter((s) => s.docked && !s.floated && !s.minimized && !s.suspended);
  list.sort((a, b) => b.lastFocus - a.lastFocus);
  return list[0] || null;
}
// The iframe stays in this pane. Moving the pane (or the iframe) reloads srcdoc, and the guest never receives boot again, so the float is blank.
function releaseChrome(s) {
  if (!s) return;
  if (s._unbind) { try { s._unbind(); } catch {} }
  s._unbind = null;
  s.bar = null;
  s.rz = null;
}
function bindFloatDrag(s) {
  if (!s || !s.bar || !s.rz) return;
  if (s._unbind) { try { s._unbind(); } catch {} s._unbind = null; }
  s._unbind = LT.ui.float.bind({
    handle: s.bar,
    resize: s.rz,
    ignore: "[data-a]",
    min: floatMin(),
    snap: "none",
    box: stageBox,
    read: () => s.bounds || defaultBounds(),
    write: (b) => { s.big = false; applyBounds(s, b); syncFloatChrome(s); },
    onStart() { shield(true, "grabbing"); if (s.id !== activeId) focusSession(s.id); else raiseFloat(s); },
    onEnd(b) { shield(false); s.free = { x: b.x, y: b.y, w: b.w, h: b.h }; rememberBounds(s); placeNotice(); },
  });
}
function ensureChrome(s) {
  if (s.bar) return;
  const bar = document.createElement("div");
  bar.className = "sh-float-bar";
  bar.innerHTML = `<span class="grab" aria-hidden="true"></span><span class="nm"></span><button type="button" data-a="dock" title="Dock" aria-label="Dock">−</button><button type="button" data-a="big" title="Large" aria-label="Large">□</button><button type="button" data-a="x" title="Close" aria-label="Close">✕</button>`;
  s.pane.insertBefore(bar, s.pane.firstChild);
  s.bar = bar;
  const rz = document.createElement("div");
  rz.className = "sh-float-rz";
  s.pane.appendChild(rz);
  s.rz = rz;
  bindFloatDrag(s);
  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-a]");
    if (!btn || !s.bar || !s.bar.contains(btn)) return;
    e.stopPropagation();
    const act = btn.getAttribute("data-a");
    if (act === "dock") dockFloat(s, true);
    else if (act === "big") toggleBig(s);
    else if (act === "x") killSession(s.id);
  });
  bar.addEventListener("contextmenu", (ev) => {
    if (ev.target.closest("button")) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (s.id !== activeId) focusSession(s.id);
    ctxMode = "float";
    ctxTarget = { id: s.id };
    ctx.innerHTML = FLOAT_CTX();
    const lab = ctx.querySelector("[data-a=big] span");
    if (lab) lab.textContent = s.big ? tr("Normal", "一般", "一般") : tr("Large", "放大", "放大");
    showCtx(ev.clientX, ev.clientY);
  });
}
function dockFloat(s, focus) {
  if (!s || !s.floated) return;
  s.floated = false;
  s.big = false;
  s.pane.classList.remove("float", "focus");
  s.pane.style.left = s.pane.style.top = s.pane.style.width = s.pane.style.height = s.pane.style.zIndex = "";
  const fr = s.pane.querySelector("iframe");
  if (fr) fr.style.height = "100%";
  if (s._unbind) { s._unbind(); s._unbind = null; }
  if (s.bar) { s.bar.remove(); s.bar = null; }
  if (s.rz) { s.rz.remove(); s.rz = null; }
  if (focus !== false) focusSession(s.id);
  else { paintPanes(); paintTabs(); }
  placeNotice();
}
function toggleBig(s) {
  if (!s || !s.floated) return;
  if (s.big) {
    s.big = false;
    applyBounds(s, clampBounds(s.free || defaultBounds()));
  } else {
    if (s.bounds) s.free = { x: s.bounds.x, y: s.bounds.y, w: s.bounds.w, h: s.bounds.h };
    s.big = true;
    applyBounds(s, largeBounds());
  }
  syncFloatChrome(s);
  rememberBounds(s);
  placeNotice();
}
function floatSession(s, bounds) {
  if (!s) return;
  const capN = phoneFloat() ? 1 : 99;
  const others = sessions.filter((x) => x.floated && x !== s);
  while (others.length >= capN) dockFloat(others.shift(), false);
  s.minimized = false;
  s.docked = true;
  s.floated = true;
  s.pane.classList.add("float", "on");
  ensureChrome(s);
  const mem = !bounds && winMem[pathKey(s.path)];
  if (bounds) {
    s.big = !!bounds.big;
    const b = clampBounds(bounds);
    if (!s.big) s.free = b;
    applyBounds(s, s.big ? largeBounds() : b);
  } else if (mem && mem.big) {
    s.free = clampBounds(mem);
    s.big = true;
    applyBounds(s, largeBounds());
  } else {
    const b = clampBounds(mem || s.free || defaultBounds());
    s.big = false;
    s.free = b;
    applyBounds(s, b);
  }
  syncFloatChrome(s);
  raiseFloat(s);
  if (cap.on) { rememberFs(false); cap.set(false); }
  focusSession(s.id);
  rememberBounds(s);
  placeNotice();
}
function fillSession(s, fs) {
  if (!s) return;
  if (s.floated) dockFloat(s, false);
  s.minimized = false;
  s.docked = true;
  if (fs) {
    rememberFs(true);
    cap.set(true, fabOptsFor(pathKey(s.path)) || { fab: null });
  }
  focusSession(s.id);
  placeNotice();
}
function minimizeSession(id) {
  const s = sessions.find((x) => x.id === id);
  if (!s || s.floated) return;
  const was = activeId === id;
  s.minimized = true;
  const nextId = was ? pickReturn(id) : null;
  if (was) setActive(nextId);
  else { paintPanes(); paintTabs(); }
}
function reflowWindows() {
  const capN = phoneFloat() ? 1 : 99;
  const floats = sessions.filter((s) => s.floated).sort((a, b) => (b.z || 0) - (a.z || 0));
  while (floats.length > capN) dockFloat(floats.pop(), false);
  for (const s of floats) {
    if (!s.floated || !s.bounds) continue;
    applyBounds(s, s.big ? largeBounds() : clampBounds(s.bounds));
    bindFloatDrag(s);
  }
  placeNotice();
}

function paintPanes() {
  const front = stageFront();
  for (const s of sessions) {
    const show = s.floated || s === front;
    s.pane.classList.toggle("on", !!(show && !s.suspended));
    s.pane.classList.toggle("focus", !!(s.floated && s.id === activeId && !s.minimized));
  }
  chrome();
}

/**
 * A newer version is on its way: the old one is already running, and this small line over it says so —
 * how far the new one is, from which to which, get it now, or not now. It never holds the app back.
 */
async function updateLine(sess) {
  const path = (sess.path || []).slice(), pane = sess.pane;
  if (path[0] !== "hub" || sess._upOff === path.join("/")) return;
  const r0 = await kernel.call("pkg.launchCheck", { path }).catch(() => null);
  if (!r0 || !r0.outdated || !pane.isConnected || pane.querySelector(".sh-up")) return;
  const bar = document.createElement("div"), C = 2 * Math.PI * 13; bar.className = "sh-up"; bar.setAttribute("role", "status");
  const tr3 = (a, b, c) => (LT.Lang && LT.Lang.t ? LT.Lang.t(a, b, c) : a), I = { get: "M12 4v11M7 11l5 5 5-5M5 20h14", go: "M19 12a7 7 0 1 1-2.2-5.100M19 4v4h-4", ask: "M12 4l8 15H4zM12 10v4M12 16.500v.500", x: "M7 7l10 10M17 7L7 17" };
  const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const say = (v, h) => String(v || String(h || "").slice(0, 6) || "?").slice(0, 14);
  let r = r0, off = null, t = 0, asked = false;
  const end = () => { if (off) off(); off = null; clearTimeout(t); bar.remove(); };
  const draw = () => {
    if (!pane.isConnected || !bar.isConnected) return end();
    if (!r || !r.outdated && r.from && r.to && r.from.hash === r.to.hash || !r || r.state === "applied" || r.state === "up-to-date") return end();
    const ready = r.state === "ready", ask = r.state === "needs-approval" || (r.morePower && r.morePower.length), p = ready ? 1 : r.bytes ? Math.min(1, (r.got || 0) / r.bytes) : 0;
    const act = ask ? tr3("What it asks for", "它多要了什麼", "它多要了什么") : ready ? tr3("Open the new version", "開啟新版", "打开新版") : tr3("Get it now", "優先下載", "优先下载");
    bar.innerHTML = `<svg class="ring" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="13" fill="none" stroke="var(--lt-border)" stroke-width="3"/><circle cx="16" cy="16" r="13" fill="none" stroke="${ask ? "#e6a23c" : "#0fa597"}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${C * p} ${C}" transform="rotate(-90 16 16)"/><text x="16" y="16" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="currentColor">${r.behind > 99 ? "99+" : r.behind > 0 ? r.behind : ""}</text></svg><span><b></b><small></small></span><button type="button" data-u="go" aria-label="${act}" title="${act}">${svg(ask ? I.ask : ready ? I.go : I.get)}</button><button type="button" data-u="x" aria-label="${tr3("Not now", "稍後", "稍后")}">${svg(I.x)}</button>`;
    bar.querySelector("b").textContent = say(r.from && r.from.version, r.from && r.from.hash) + " → " + say(r.to && r.to.version, r.to && r.to.hash);
    bar.querySelector("small").textContent = String((r.to && r.to.notes) || "").replace(/\s+/g, " ").slice(0, 80) || (r.bytes && !ready ? (Math.round((r.got || 0) / 1048576 * 10) / 10) + " / " + (Math.round(r.bytes / 1048576 * 10) / 10) + " MB" : "");
    bar.querySelector("[data-u=x]").onclick = () => { sess._upOff = path.join("/"); kernel.call("pkg.update", { path, later: true }).catch(() => {}); end(); };
    const go = bar.querySelector("[data-u=go]"); if (asked && !ready) go.disabled = true;
    go.onclick = async () => {
      if (ask) { const list = (r.asks || []).join(" · "); const ok = LT.ui && LT.ui.choice ? await LT.ui.choice(say(r.from.version, r.from.hash) + " → " + say(r.to.version, r.to.hash) + "\n+ " + list, [{ id: "y", label: tr3("Allow and open", "同意並開啟", "同意并打开") }, { id: "n", label: tr3("Keep the old one", "留在舊版", "留在旧版") }]) : "n"; if (ok !== "y") return; }
      asked = true; go.disabled = true; try { r = Object.assign({}, r, await kernel.call("pkg.update", { path, now: true })); } catch (x) { asked = false; bar.querySelector("small").textContent = String((x && x.message) || x).slice(0, 80); return; } draw();
    };
  };
  pane.appendChild(bar); draw();
  off = kernel.on("pkg.update", (ev) => { if (!ev || pathKey(ev.path || []) !== pathKey(path)) return; clearTimeout(t); t = setTimeout(async () => { const l = await kernel.call("pkg.updates", { path }).catch(() => null), n = Array.isArray(l) ? l[0] : l && l.items ? l.items[0] : l; if (n) { r = Object.assign({}, n, { outdated: n.from && n.to && n.from.hash !== n.to.hash }); draw(); } else end(); }, 200); });
}

async function mountApp(sess, mode) {
  clearSessionTimers(sess);
  kernel.unmount(sess.pane);
  releaseChrome(sess);
  sess.pane.innerHTML = "";
  sess.suspended = false;
  try {
    const m = mode || sess.mode || "run";
    if (m === "open" && sess.target && sess.target.length)
      await kernel.run(sess.path, sess.pane, sess.target);
    else
      await kernel.run(sess.path, sess.pane, sess.launch || sess.path);
    updateLine(sess).catch(() => {});
  } catch (e) {
    // Hub path looked runnable but source isn't a program → open with opener.
    if ((mode || sess.mode || "run") === "run" && !sess._fellBackOpen) {
      try {
        sess._fellBackOpen = true;
        const data = (sess.path || []).slice();
        const opener = await kernel.resolveOpener(data);
        sess.mode = "open";
        sess.target = data;
        sess.path = opener;
        sess.title = (opener[opener.length - 1] || "app") + " · " + (data[data.length - 1] || "file");
        await kernel.run(sess.path, sess.pane, sess.target);
        paintTabs();
        return;
      } catch (e2) {
        sess.pane.textContent = String(e2.message || e2);
        return;
      }
    }
    sess.pane.textContent = String(e.message || e);
  } finally {
    if (sess.floated) {
      ensureChrome(sess);
      if (sess.bounds) applyBounds(sess, sess.bounds);
    }
  }
  sess.lastFocus = U.now();
}

function clearSessionTimers(sess) {
  if (sess.timers) {
    for (const id of sess.timers) clearTimeout(id);
    sess.timers.clear();
  }
}

function findSession(path, opts = {}) {
  const mode = opts.mode === "open" ? "open" : "run";
  if (mode === "open") {
    const tk = pathKey(path);
    return sessions.find((s) => s.mode === "open" && s.target && pathKey(s.target) === tk
      && (!opts.program || pathKey(s.path) === pathKey(opts.program)));
  }
  const k = pathKey(path);
  return sessions.find((s) => s.mode !== "open" && pathKey(s.path) === k);
}

function setActive(id) {
  const s = id ? sessions.find((x) => x.id === id) : null;
  activeId = s ? s.id : null;
  if (s) {
    // Back after a while (left running overnight): the same quiet line, at most once in ten minutes.
    if (!s.suspended && U.now() - (s._upAt || 0) > 600000) { s._upAt = U.now(); if (s.pane.firstChild) updateLine(s).catch(() => {}); }
    s.lastFocus = U.now();
    if (s.minimized) s.minimized = false;
    if (!s.floated) stageId = s.id;
    if (s.suspended) mountApp(s, s.mode || "run");
    if (s.floated) raiseFloat(s);
  }
  paintPanes();
  paintTabs();
}

function pickReturn(closedId) {
  const ok = (s) => !!(s && s.id !== closedId && s.docked && !s.floated);
  const o = openerOf(sessions.find((x) => x.id === closedId));
  if (ok(o)) return o.id;
  const prev = sessions.find((x) => x.id === prevId);
  if (ok(prev)) return prev.id;
  const i = sessions.findIndex((x) => x.id === closedId);
  const left = i > 0 ? sessions[i - 1] : null;
  const right = i >= 0 ? sessions[i + 1] : null;
  if (ok(left)) return left.id;
  if (ok(right)) return right.id;
  const x = sessions.find((t) => ok(t));
  return x ? x.id : null;
}

function insertSession(s, afterId) {
  const i = sessions.findIndex((x) => x.id === afterId);
  if (i >= 0) sessions.splice(i + 1, 0, s);
  else sessions.push(s);
}

/** One door to every setting in the OS: port hosts the panel, this is how you get there. */
function openSettings(opts = {}) {
  return openSession(PORT_PATH, Object.assign({}, opts, { title: "Settings", cmd: "settings" }));
}

async function openSession(path, opts = {}) {
  if (LT.movedPath) path = LT.movedPath(path);
  path = Array.isArray(path) ? path.filter(Boolean) : String(path || "").split("/").filter(Boolean);
  if (!path.length || isShellPath(path)) return null;
  const fromId = activeId;
  const by = callerSession(opts.app);
  const mode = await kernel.launchMode(path);
  let programPath = path;
  let targetPath = null;
  const launch = opts.cmd ? { cmd: String(opts.cmd), arg: opts.arg } : null;
  let title = opts.title || path[path.length - 1];
  if (mode === "open") {
    targetPath = path;
    programPath = opts.program || await kernel.resolveOpener(targetPath);
    if (isShellPath(programPath)) return null;
    if (isChromeApp(programPath)) {
      if (programPath[1] === "config") return openSettings(opts);
      return showPanel(programPath[1]);
    }
    const prog = programPath[programPath.length - 1] || "app";
    const file = opts.title || targetPath[targetPath.length - 1] || "file";
    title = prog + " · " + file;
  } else if (isChromeApp(programPath)) {
    if (programPath[1] === "config") return openSettings(opts);
    return showPanel(programPath[1]);
  }
  let s = findSession(mode === "open" ? targetPath : programPath, { mode, program: programPath });
  if (s) {
    s.docked = true;
    s.title = title;
    s.opener = by && by.id !== s.id ? by.id : null;
    // Asking for a screen has to land on that screen, even in a session already open.
    s.launch = launch;
    if (s.suspended || launch) await mountApp(s, s.mode || mode);
    if (opts.window) floatSession(s);
    else focusSession(s.id);
    return s;
  }
  const pane = document.createElement("div");
  pane.className = "sh-pane";
  stage.appendChild(pane);
  s = {
    id: uid(), path: programPath, target: targetPath, launch, title, pane,
    docked: true, suspended: false, lastFocus: U.now(), mode,
    timers: new Set(), opener: by ? by.id : null,
  };
  insertSession(s, fromId);
  await mountApp(s, mode);
  if (opts.window) floatSession(s);
  else focusSession(s.id);
  pressureCheck();
  return s;
}

function focusSession(id) {
  if (!id) return;
  if (activeId && activeId !== id) prevId = activeId;
  setActive(id);
  try { applyChromeForActive(); } catch {}
}

function suspendSession(s) {
  if (!s || s.suspended) return;
  clearSessionTimers(s);
  kernel.unmount(s.pane);
  releaseChrome(s);
  s.pane.innerHTML = "";
  s.suspended = true;
  if (s.floated) ensureChrome(s);
  if (activeId === s.id) setActive(pickReturn(s.id));
  else { paintPanes(); paintTabs(); }
}

function killSession(id) {
  const i = sessions.findIndex((x) => x.id === id);
  if (i < 0) return;
  const s = sessions[i];
  const was = activeId === id;
  const nextId = was ? pickReturn(id) : null;
  clearSessionTimers(s);
  kernel.unmount(s.pane);
  releaseChrome(s);
  s.pane.innerHTML = "";
  s.pane.remove();
  sessions.splice(i, 1);
  if (stageId === id) stageId = null;
  if (s.path && !sessions.some((x) => pathKey(x.path) === pathKey(s.path))) chromeByApp.delete(pathKey(s.path));
  if (prevId === id) prevId = null;
  if (was) setActive(nextId);
  else { paintPanes(); paintTabs(); }
}

function hideToBackground(id) {
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  if (s.floated) dockFloat(s, false);
  const was = activeId === id;
  const nextId = was ? pickReturn(id) : null;
  s.docked = false;
  if (prevId === id) prevId = null;
  if (was) setActive(nextId);
  else { paintPanes(); paintTabs(); }
}

function pressureCheck() {
  const live = () => sessions.filter((s) => !s.suspended);
  if (live().length <= LIVE_SOFT) return;
  const victims = live()
    .filter((s) => s.id !== activeId && !s.floated)
    .sort((a, b) => {
      if (a.docked !== b.docked) return a.docked ? 1 : -1;
      return a.lastFocus - b.lastFocus;
    });
  while (live().length > LIVE_SOFT && victims.length) suspendSession(victims.shift());
}

function killOldestBackground() {
  const bg = sessions
    .filter((s) => s.id !== activeId)
    .sort((a, b) => {
      if (a.docked !== b.docked) return a.docked ? 1 : -1;
      return a.lastFocus - b.lastFocus;
    });
  if (bg.length) killSession(bg[0].id);
}

async function reloadChrome() {
  closeMenu();
  try {
    toast("Reloading shell…");
    await kernel.reloadSystem();
    toast("reloaded");
  } catch (e) { toast(String(e.message || e), 3200); }
}

function closeMenu() {
  menuOpen = false;
  menuView = "apps";
  deskPage = "";
  menuShelfPath = [];
  kbIndex = -1;
  menu.classList.remove("on");
  menu.style.transform = "";
  syncScrim();
  if (startBtn) startBtn.classList.remove("on");
  ntBtn.classList.remove("on");
  bgBtn.classList.remove("on");
  gearBtn.classList.remove("on");
  backBtn.style.display = "none";
  menuQ.style.display = "";
  titleEl.style.display = "none";
  try { applyChromeForActive(); } catch {}
}

function ago(ts) {
  const d = Math.max(0, U.now() - (Number(ts) || 0));
  if (d < 45000) return "just now";
  if (d < 3600000) return Math.floor(d / 60000) + "m";
  if (d < 86400000) return Math.floor(d / 3600000) + "h";
  return Math.floor(d / 86400000) + "d";
}
function setBadge(el, n) {
  const v = Number(n) || 0;
  el.textContent = v > 99 ? "99+" : String(v);
  el.classList.toggle("on", v > 0);
}
function syncHeader() {
  const subView = menuView !== "apps";
  const inShelf = menuView === "apps" && menuShelfPath.length > 0;
  const searching = menuView === "apps" && String(menuQ.value || "").trim().length > 0;
  backBtn.style.display = subView || inShelf ? "flex" : "none";
  menuQ.style.display = menuView === "apps" ? "" : "none";
  titleEl.style.display = subView || (inShelf && !searching) ? "block" : "none";
  titleEl.textContent = menuView === "notify" ? "Notify"
    : menuView === "service" ? "Services"
    : menuView === "desk" ? (deskPage === "id" ? "Identity" : deskPage === "look" ? "Appearance" : deskPage === "open" ? "Open with" : deskPage === "sys" ? "System" : "Settings")
    : inShelf ? menuShelfPath[menuShelfPath.length - 1] : "";
  startBtn.classList.toggle("on", menuOpen);
  ntBtn.classList.toggle("on", menuOpen && menuView === "notify");
  bgBtn.classList.toggle("on", menuOpen && menuView === "service");
  gearBtn.classList.toggle("on", menuOpen && menuView === "desk");
}
async function paintBadges() {
  let n = 0, b = 0;
  try { n = await kernel.call("notify.unread"); } catch {}
  try { b = await kernel.call("app.count"); } catch {}
  setBadge(ntBadge, n);
  setBadge(bgBadge, b);
  paintReach();
  syncHeader();
}
const REACH_SAY = { green: "Reached directly", blue: "Reached directly · relaying for friends", yellow: "Through NAT or a relay", red: "Offline" };
async function paintReach() {
  let r = null;
  try { r = await kernel.call("net.self"); } catch {}
  ntReach.className = "nd " + (r ? r.color : "");
  ntWave.classList.toggle("on", !!(r && r.radio));
  ntBtn.title = r ? "Notify · " + REACH_SAY[r.color] + (r.radio ? " · radio link up" + (r.radioPeers ? " (" + r.radioPeers + " heard)" : "") : "") : "Notify";
}
setInterval(() => { if (menuOpen) paintReach(); }, 5000);

async function buildMenuRows() {
  const list = (await kernel.listMenu()).filter((c) => !isShellPath(c.path) && !isChromeApp(c.path));
  menuCatalog = list.map((c) => {
    const p = c.path || [];
    return {
      kind: "app",
      name: c.name || p[p.length - 1],
      path: p,
      shelf: Array.isArray(c.shelf) ? c.shelf : [],
      running: !!(c.on && kernel.live(c.path)),
      sess: findSession(p) || null,
    };
  });
  try { menuFolders = await kernel.listMenuFolders(); }
  catch { menuFolders = []; }
  const active = sessions
    .filter((s) => !isShellPath(s.path) && !s.suspended)
    .sort((a, b) => b.lastFocus - a.lastFocus);
  const seen = new Set(active.map((s) => pathKey(s.path)));
  const rows = [];
  for (const s of active) {
    const cat = menuCatalog.find((c) => pathKey(c.path) === pathKey(s.path));
    rows.push({
      kind: "app",
      name: s.title,
      path: s.path,
      shelf: cat ? cat.shelf : [],
      running: true,
      sess: s,
    });
  }
  for (const c of menuCatalog) {
    const k = pathKey(c.path);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(c);
  }
  menuRows = rows;
}

function shelfPrefixMatch(shelf, prefix) {
  if (prefix.length > shelf.length) return false;
  for (let i = 0; i < prefix.length; i++) if (shelf[i] !== prefix[i]) return false;
  return true;
}
function shelfExact(shelf, prefix) {
  return shelf.length === prefix.length && shelfPrefixMatch(shelf, prefix);
}
function subShelves(prefix) {
  const seen = new Set();
  const out = [];
  const consider = (s) => {
    if (!shelfPrefixMatch(s, prefix) || s.length <= prefix.length) return;
    const name = s[prefix.length];
    if (seen.has(name)) return;
    seen.add(name);
    out.push(name);
  };
  for (const c of menuCatalog) consider(c.shelf || []);
  for (const s of menuFolders) consider(s);
  out.sort((a, b) => a.localeCompare(b));
  return out;
}
function appsOnShelf(prefix) {
  return menuCatalog.filter((c) => shelfExact(c.shelf || [], prefix));
}

function hay(r) {
  const shelf = (r.shelf && r.shelf.length) ? r.shelf.join("/") + " " : "";
  return (r.name + " " + shelf + (r.path || []).join("/")).toLowerCase();
}

function rowId(r) {
  if (!r) return "";
  if (r.kind === "shelf") return "f:" + r.name;
  return "a:" + pathKey(r.path || []);
}
function rowGroup(r, prefix) {
  if (!r || r.kind === "shelf") return "folder";
  if (!prefix || !prefix.length) return r.running ? "run" : "app";
  return "app";
}
function applyUserOrder(items, prefix) {
  const list = menuOrder[prefix.join("\n")] || [];
  const rank = new Map();
  list.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  return items.map((item, i) => ({ item, i, r: rank.has(rowId(item)) ? rank.get(rowId(item)) : 1e9 }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}
function writeGroupOrder(prefix, groupIds) {
  const key = prefix.join("\n");
  const set = new Set(groupIds);
  const prev = Array.isArray(menuOrder[key]) ? menuOrder[key] : [];
  const next = [];
  let done = false;
  for (const id of prev) {
    if (set.has(id)) { if (!done) { next.push(...groupIds); done = true; } }
    else next.push(id);
  }
  if (!done) next.push(...groupIds);
  const seen = new Set();
  menuOrder[key] = next.filter((id) => id && !seen.has(id) && seen.add(id));
  saveMenuOrder();
}
function storeFolderOrder(prefix, ids) {
  const seen = new Set();
  menuOrder[prefix.join("\n")] = ids.filter((id) => id && !seen.has(id) && seen.add(id));
  saveMenuOrder();
}
function moveStartPath() {
  if (menuOpen && menuView === "apps") return menuShelfPath.slice();
  return menuHere.slice();
}
function shelfBuckets(prefix, movingKey) {
  const running = [];
  const folders = subShelves(prefix).map((name) => ({ kind: "shelf", name, shelfPath: [...prefix, name] }));
  const apps = [];
  const seen = new Set();
  if (!prefix.length) {
    const active = sessions
      .filter((s) => !isShellPath(s.path) && !s.suspended)
      .sort((a, b) => b.lastFocus - a.lastFocus);
    for (const s of active) {
      const k = pathKey(s.path);
      if (movingKey && k === movingKey) continue;
      const cat = menuCatalog.find((c) => pathKey(c.path) === k);
      running.push({
        kind: "app", name: s.title, path: s.path,
        shelf: cat ? cat.shelf : [], running: true, sess: s,
      });
      seen.add(k);
    }
    for (const c of menuCatalog) {
      if ((c.shelf || []).length || seen.has(pathKey(c.path))) continue;
      if (movingKey && pathKey(c.path) === movingKey) continue;
      apps.push(c);
    }
  } else {
    for (const c of appsOnShelf(prefix)) {
      if (movingKey && pathKey(c.path) === movingKey) continue;
      const sess = findSession(c.path);
      apps.push(Object.assign({}, c, { running: c.running || !!sess, sess: sess || c.sess }));
    }
  }
  return {
    run: applyUserOrder(running, prefix),
    folder: applyUserOrder(folders, prefix),
    app: applyUserOrder(apps, prefix),
  };
}
function pickMove(moving) {
  let cwd = moveStartPath();
  let slot = 0;
  const host = document.createElement("div");
  host.className = "sh-move";
  host.setAttribute("data-sh-hold", "1");
  document.body.appendChild(host);
  return new Promise((resolve) => {
    let alive = true;
    function done(v) {
      if (!alive) return;
      alive = false;
      document.removeEventListener("keydown", onKey, true);
      try { host.remove(); } catch {}
      resolve(v);
    }
    function onKey(e) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      done(null);
    }
    document.addEventListener("keydown", onKey, true);
    function groupName() { return (!cwd.length && moving.running) ? "run" : "app"; }
    function idsOf(groups) {
      const seq = !cwd.length ? ["run", "folder", "app"] : ["folder", "app"];
      const ids = [];
      for (const g of seq) for (const r of groups[g] || []) ids.push(rowId(r));
      return ids;
    }
    function paint() {
      const g = groupName();
      const groups = shelfBuckets(cwd, pathKey(moving.path));
      const list = groups[g].slice();
      slot = Math.max(0, Math.min(slot, list.length));
      const item = { kind: "app", name: moving.name, path: moving.path, running: !!moving.running, placing: true, shelf: cwd.slice() };
      list.splice(slot, 0, item);
      groups[g] = list;
      const seq = !cwd.length ? ["run", "folder", "app"] : ["folder", "app"];
      const pathLabel = cwd.length ? cwd.join(" / ") : "Start menu";
      host.innerHTML = `<div class="sh-move-card" data-cwd="${cwd.join("/")}">
        <div class="sh-move-hd"><button type="button" data-a="cancel">Cancel</button><b>Move to folder</b><button type="button" class="pri" data-a="ok">Place</button></div>
        <div class="sh-move-path" id="sh-move-path"></div>
        <div class="sh-move-list" id="sh-move-list"></div>
        <div class="sh-move-ft"><button type="button" data-a="up" aria-label="Move up">Up</button><button type="button" data-a="down" aria-label="Move down">Down</button>${cwd.length ? `<button type="button" data-a="back">Back</button>` : ""}</div>
      </div>`;
      host.querySelector("#sh-move-path").textContent = pathLabel;
      const box = host.querySelector("#sh-move-list");
      for (const name of seq) {
        for (const r of groups[name]) {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "row" + (r.kind === "shelf" ? " folder" : "") + (r.placing ? " placing" : "");
          el.dataset.group = r.placing ? g : (r.kind === "shelf" ? "folder" : name);
          el.dataset.oid = rowId(r);
          if (r.kind === "shelf") el.dataset.shelf = r.shelfPath.join("\n");
          const full = r.kind === "shelf" ? (r.name || "folder") : shown(r.name, r.path);
          el.innerHTML = r.kind === "shelf"
            ? `<span class="sh-shelf-ico" aria-hidden="true">›</span><span class="lab">${clipName(full, 22)}</span>`
            : `${icoHtml(!!r.running, r.path)}<span class="lab">${clipName(full, 22)}</span>`;
          box.appendChild(el);
        }
      }
      const up = host.querySelector("[data-a=up]");
      const down = host.querySelector("[data-a=down]");
      up.disabled = slot <= 0;
      down.disabled = slot >= list.length - 1;
      host.querySelector("[data-a=cancel]").onclick = () => done(null);
      host.querySelector("[data-a=ok]").onclick = () => done({ shelf: cwd.slice(), ids: idsOf(groups), slot });
      const back = host.querySelector("[data-a=back]");
      if (back) back.onclick = () => { cwd = cwd.slice(0, -1); slot = 1e9; paint(); };
      up.onclick = () => { if (slot > 0) { slot -= 1; paint(); } };
      down.onclick = () => { if (slot < list.length - 1) { slot += 1; paint(); } };
      for (const el of box.querySelectorAll(".row.folder")) {
        el.onclick = () => {
          cwd = String(el.dataset.shelf || "").split("\n").filter(Boolean);
          slot = 1e9;
          paint();
        };
      }
      const place = box.querySelector(".row.placing");
      if (place) bindPlaceDrag(place, g, () => paint());
    }
    function bindPlaceDrag(place, g, repaint) {
      let pid = null, sy = 0, drag = false, drop = slot;
      place.addEventListener("pointerdown", (e) => {
        if (e.button) return;
        e.stopPropagation();
        pid = e.pointerId; sy = e.clientY; drag = false; drop = slot;
        try { place.setPointerCapture(pid); } catch {}
        const move = (ev) => {
          if (ev.pointerId !== pid) return;
          const rows = [...host.querySelectorAll('.row[data-group="' + g + '"]')];
          const from = rows.indexOf(place);
          if (from < 0) return;
          if (!drag && Math.abs(ev.clientY - sy) < 4) return;
          drag = true;
          place.classList.add("drag");
          const rects = rows.map((el) => el.getBoundingClientRect());
          let to = 0;
          rects.forEach((r, i) => { if (i !== from && r.top + r.height / 2 < ev.clientY) to++; });
          drop = to;
          const h = rects[from].height + 2;
          const dy = ev.clientY - (rects[from].top + rects[from].height / 2);
          rows.forEach((el, i) => {
            if (el === place) el.style.transform = "translateY(" + dy + "px)";
            else if (from < to && i > from && i <= to) el.style.transform = "translateY(" + -h + "px)";
            else if (from > to && i >= to && i < from) el.style.transform = "translateY(" + h + "px)";
            else el.style.transform = "";
          });
        };
        const end = (ev) => {
          if (ev.pointerId !== pid) return;
          window.removeEventListener("pointermove", move, true);
          window.removeEventListener("pointerup", end, true);
          window.removeEventListener("pointercancel", end, true);
          if (!drag) return;
          slot = drop;
          repaint();
        };
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
      });
    }
    paint();
  });
}
function bindMenuDrag(row, open, group, oid) {
  row.dataset.group = group;
  row.dataset.oid = oid;
  let drag = false, pid = null, sx = 0, sy = 0, armed = false, timer = 0, dropAt = 0;
  row.addEventListener("click", (e) => {
    if (Date.now() - dropAt > 400) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  row.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (drag || Date.now() - dropAt < 500) return;
    open(ev.clientX, ev.clientY, row);
  });
  row.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
  row.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    drag = false; armed = false;
    pid = e.pointerId; sx = e.clientX; sy = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(() => { armed = true; }, 480);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  });
  function peers() { return [...menuList.querySelectorAll('.row[data-group="' + group + '"]')]; }
  function move(e) {
    if (e.pointerId !== pid) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!armed) {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(timer);
      return;
    }
    const rows = peers();
    const from = rows.indexOf(row);
    if (from < 0) return;
    if (!drag) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag = true;
      closeCtx();
      row.classList.add("drag");
      menuList.classList.add("dragging");
      try { row.setPointerCapture(pid); } catch {}
    }
    e.preventDefault();
    const rects = rows.map((el) => el.getBoundingClientRect());
    let to = 0;
    rects.forEach((r, i) => { if (i !== from && r.top + r.height / 2 < e.clientY) to++; });
    row._drop = to;
    const h = (rects[from] ? rects[from].height : 40) + 2;
    const shift = e.clientY - (rects[from].top + rects[from].height / 2);
    rows.forEach((el, i) => {
      if (el === row) el.style.transform = "translateY(" + shift + "px)";
      else if (from < to && i > from && i <= to) el.style.transform = "translateY(" + -h + "px)";
      else if (from > to && i >= to && i < from) el.style.transform = "translateY(" + h + "px)";
      else el.style.transform = "";
    });
  }
  function end(e) {
    if (e.pointerId !== pid) return;
    clearTimeout(timer);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
    const was = drag;
    const to = row._drop;
    drag = false; armed = false; pid = null;
    row.classList.remove("drag");
    menuList.classList.remove("dragging");
    for (const el of menuList.querySelectorAll(".row")) el.style.transform = "";
    if (was) {
      dropAt = Date.now();
      const rows = peers();
      const from = rows.indexOf(row);
      if (from >= 0 && to != null && to !== from) {
        const order = rows.map((el) => el.dataset.oid);
        const [id] = order.splice(from, 1);
        order.splice(to, 0, id);
        writeGroupOrder(menuShelfPath.slice(), order);
        renderApps(menuQ.value);
      }
    }
  }
}

function shelfCtxHtml(r) {
  if (!r.shelf || !r.shelf.length) return "";
  return `<span class="ctx">${r.shelf.join(" / ")}</span>`;
}

function renderAppRow(r, prefix) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "row";
  const full = shown(r.name, r.path);
  let act = "";
  if (r.running && r.sess && !r.sess.docked) {
    act = `<span class="act" data-a="kill" title="Quit">×</span>`;
  }
  row.title = full + (r.path && r.path.length ? "\n/" + r.path.join("/") : "");
  row.innerHTML = `${icoHtml(!!r.running, r.path)}<span class="lab">${clipName(full, 22)}${shelfCtxHtml(r)}</span>${act}`;
  row.addEventListener("click", async (ev) => {
    const a = ev.target.closest("[data-a]");
    const actName = a && a.getAttribute("data-a");
    if (actName === "kill" && r.sess) {
      ev.preventDefault();
      ev.stopPropagation();
      killSession(r.sess.id);
      await buildMenuRows();
      renderApps(menuQ.value);
      return;
    }
    closeMenu();
    if (r.sess) {
      r.sess.docked = true;
      if (r.sess.suspended) await mountApp(r.sess, r.sess.mode || "run");
      focusSession(r.sess.id);
    } else await openSession(r.path, { title: r.name });
  });
  if (r.path && r.path.length) {
    const appCtx = (x, y, el) => openMenuCtx("menu-app", { path: r.path, name: r.name, shelf: r.shelf || [] }, x, y, el || row);
    if (prefix) bindMenuDrag(row, appCtx, rowGroup(r, prefix), rowId(r));
    else {
      row.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        appCtx(ev.clientX, ev.clientY);
      });
    }
  }
  return row;
}

function renderShelfRow(name, shelfPath, prefix) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "row shelf";
  row.innerHTML = `<span class="sh-shelf-ico" aria-hidden="true">›</span><span class="lab">${clipName(name, 22)}</span>`;
  row.addEventListener("click", (ev) => {
    ev.stopPropagation();
    setMenuShelf(shelfPath);
    menuQ.value = "";
    renderApps("");
    syncHeader();
  });
  const shelfCtx = (x, y, el) => openMenuCtx("menu-shelf", { shelfPath: shelfPath.slice(), name }, x, y, el || row);
  const rec = { kind: "shelf", name, shelfPath };
  if (prefix) bindMenuDrag(row, shelfCtx, "folder", rowId(rec));
  else {
    row.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      shelfCtx(ev.clientX, ev.clientY);
    });
  }
  return row;
}

function renderApps(filter) {
  const q = String(filter || "").trim().toLowerCase();
  menuList.innerHTML = "";
  kbIndex = -1;
  if (q) {
    const rows = menuRows.filter((r) => hay(r).includes(q));
    if (!rows.length) {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "No match";
      menuList.appendChild(hint);
      return;
    }
    for (const r of rows) menuList.appendChild(renderAppRow(r));
    return;
  }
  const prefix = menuShelfPath.slice();
  const isRoot = !prefix.length;
  const buckets = shelfBuckets(prefix, "");
  const rows = isRoot ? [...buckets.run, ...buckets.folder, ...buckets.app] : [...buckets.folder, ...buckets.app];
  if (!rows.length) {
    const hint = document.createElement("div");
    hint.className = "hint";
    const how = coarse() ? "Long-press" : "Right-click";
    hint.textContent = isRoot ? how + " to create a folder" : "Empty — " + how.toLowerCase() + " to manage";
    menuList.appendChild(hint);
    return;
  }
  for (const r of rows) {
    menuList.appendChild(r.kind === "shelf" ? renderShelfRow(r.name, r.shelfPath, prefix) : renderAppRow(r, prefix));
  }
}

const nCaps = () => kernel.call("device.info").then((i) => (i && i.capabilities) || [], () => []);
function appName(app) {
  const hit = menuCatalog.find((c) => c.path[0] === "hub" && c.path[c.path.length - 1] === app);
  return (hit && hit.name) || app;
}
function clock(ts) {
  const d = new Date(ts);
  const t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : "tomorrow " + t;
}
function tomorrowAt8() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
}
function muteLabel(key) {
  const [k, v] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  return k === "app" ? appName(v) : "“" + v + "” notices";
}
function ntNode(title, st, body) {
  const el = document.createElement("div");
  el.innerHTML = `<div class="hd"><b></b><span class="st"></span></div><div class="bd"></div><div class="sh-nact"></div>`;
  el.querySelector("b").textContent = title;
  el.querySelector(".st").textContent = st;
  el.querySelector(".bd").textContent = body || "";
  return el;
}
/** '…' anchored under the button; the same button closes it again. */
function moreBtn(title, target) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sh-more";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.textContent = "…";
  const key = target.kind + ":" + (target.id || "");
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  b.onclick = (e) => {
    e.stopPropagation();
    if (ctx.classList.contains("on") && ctxMode === "notify" && ctxTarget && ctxTarget.key === key) { closeCtx(); return; }
    const r = b.getBoundingClientRect();
    openNotifyCtx(Object.assign({ key, x: r.left, y: r.bottom, right: r.right, flip: r.top }, target)).catch((err) => console.error("notify menu", err));
  };
  return b;
}
function bindNotifyCtx(el, target) {
  const at = (x, y) => openNotifyCtx(Object.assign({ key: target.kind + ":" + target.id, x, y, _el: el }, target)).catch(() => {});
  el.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); at(e.clientX, e.clientY); });
}
function paintCtxItems(items) {
  ctx.innerHTML = "";
  for (const it of items) {
    if (it.sec || it.hr) {
      const d = document.createElement(it.hr ? "hr" : "div");
      if (it.sec) { d.className = "sec"; d.textContent = it.sec; }
      ctx.appendChild(d);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("data-a", it.a);
    if (it.v != null) b.setAttribute("data-v", it.v);
    if (it.danger) b.className = "danger";
    b.innerHTML = `<span class="lab"></span>${it.on != null ? `<span class="sh-sw${it.on ? " on" : ""}"><i></i></span>` : it.ck ? `<span class="ck">✓</span>` : ""}`;
    b.querySelector(".lab").textContent = it.label;
    if (it.on != null) b.setAttribute("aria-pressed", it.on ? "true" : "false");
    ctx.appendChild(b);
  }
}
async function openNotifyCtx(t) {
  const [p, caps, rows, ongo] = await Promise.all([
    kernel.call("notify.prefs"), nCaps(), kernel.call("notify.list"), kernel.call("notify.ongoing"),
  ]);
  const sys = caps.includes("notify.local");
  const phone = sys || caps.includes("notify.ask");
  const items = [];
  const bannerSw = (app, label) => {
    if (sys && p.native && app) items.push({ a: "banner", v: app, label, on: p.banners[app] !== false });
  };
  if (t.kind === "tray") {
    const dndOn = p.dnd > U.now();
    items.push({ a: "allread", label: "Mark all read" }, { a: "clear", label: "Clear all", danger: true });
    items.push({ hr: 1 }, { sec: "Do not disturb" + (dndOn ? " · until " + clock(p.dnd) : "") });
    items.push({ a: "dnd", v: "1h", label: "For 1 hour" }, { a: "dnd", v: "tomorrow", label: "Until tomorrow 8:00" });
    if (dndOn) items.push({ a: "dnd", v: "off", label: "Turn off" });
    if (phone) {
      items.push({ hr: 1 }, { a: "native", label: "System notifications", on: sys && p.native });
      if (sys && p.native) items.push({ a: "always", label: "Also while open", on: p.always });
      const apps = new Set([...rows.map((r) => notifyApp(r.note)), ...ongo.map(notifyApp), ...Object.keys(p.banners)].filter(Boolean));
      if (sys && p.native && apps.size) items.push({ sec: "System banners by app" });
      for (const app of [...apps].sort()) bannerSw(app, appName(app));
    }
    const muted = Object.keys(p.mute);
    if (muted.length) items.push({ hr: 1 }, { sec: "Muted" });
    for (const key of muted) items.push({ a: "unmute", v: key, label: "Unmute " + muteLabel(key) });
    if (ongo.length) items.push({ hr: 1 }, { sec: "Background" });
    for (const o of ongo) items.push({ a: "stop", v: o.id, label: "Stop · " + (o.title || appName(notifyApp(o)) || "item"), danger: true });
  } else if (t.ongoing) {
    const o = ongo.find((x) => x.id === t.id);
    if (!o) { closeCtx(); return; }
    const app = notifyApp(o);
    if (o.open || app) items.push({ a: "open", label: app ? "Open " + appName(app) : "Open" });
    if (o.stop) items.push({ a: "stop", v: o.id, label: "Stop", danger: true });
    bannerSw(app, "System banners · " + appName(app));
  } else {
    const r = rows.find((x) => x.id === t.id);
    if (!r) { closeCtx(); return; }
    const note = r.note || {};
    const app = notifyApp(note);
    const read = !!(r.seen && r.seen.state === "read");
    if (notifyCanOpen(note)) items.push({ a: "open", label: "Open" });
    items.push({ a: read ? "unread" : "read", label: read ? "Mark unread" : "Mark read" });
    for (const key of [note.kind && "kind:" + note.kind, app && "app:" + app].filter(Boolean)) {
      items.push({ a: p.mute[key] ? "unmute" : "mute", v: key, label: (p.mute[key] ? "Unmute " : "Mute ") + muteLabel(key) });
    }
    bannerSw(app, "System banners · " + appName(app));
    if (r.mine) items.push({ hr: 1 }, { a: "del", label: "Delete", danger: true });
  }
  ctxMode = "notify";
  ctxTarget = t;
  paintCtxItems(items);
  showCtx(t.x, t.y, t.right ? { right: t.right, flip: t.flip } : undefined);
}
/** Switch-like choices keep the menu open and repaint it in place. */
async function runNotifyCtx(a, v) {
  const t = ctxTarget;
  if (!t) return;
  const keep = a === "native" || a === "always" || a === "banner" || a === "mute" || a === "unmute" || a === "dnd";
  if (!keep) closeCtx();
  try {
    if (a === "allread") await kernel.call("notify.markInboxRead");
    else if (a === "clear") await kernel.call("notify.clear");
    else if (a === "dnd") await kernel.call("notify.setPrefs", { dnd: v === "1h" ? U.now() + 3600 * 1000 : v === "tomorrow" ? tomorrowAt8() : 0 });
    else if (a === "native") {
      // Not allowed yet: this tap is the user gesture browsers require to ask.
      const had = (await nCaps()).includes("notify.local");
      const on = had ? !(await kernel.call("notify.prefs")).native : (await kernel.call("device.notifyAllow")) === "granted";
      await kernel.call("notify.setPrefs", { native: on });
    }
    else if (a === "always") await kernel.call("notify.setPrefs", { always: !(await kernel.call("notify.prefs")).always });
    else if (a === "banner") await kernel.call("notify.setPrefs", { banners: { [v]: (await kernel.call("notify.prefs")).banners[v] === false } });
    else if (a === "mute" || a === "unmute") await kernel.call("notify.setPrefs", { mute: { [v]: a === "mute" } });
    else if (a === "stop") await kernel.call("notify.halt", v);
    else if (a === "read" || a === "unread") await kernel.call("notify.mark", [t.id, a]);
    else if (a === "del") await kernel.call("notify.removeMine", t.id);
    else if (a === "open") {
      closeMenu();
      const note = t.note || {};
      if (t.ongoing) openNotifyNote({ open: note.open || { path: notifyAppPath(notifyApp(note)) } });
      else { openNotifyNote(note); await dismissNotify(t.id); }
      return;
    }
  } catch (e) { await LT.ui.fail(e); }
  if (keep && ctx.classList.contains("on") && ctxTarget === t) await openNotifyCtx(t);
  if (menuOpen && menuView === "notify") renderNotify();
  paintBadges();
}

async function renderNotify() {
  const tok = (renderNotify.tok = (renderNotify.tok || 0) + 1);
  if (!menuList.querySelector(".sh-nhd")) menuList.innerHTML = "";
  await kernel.call("notify.gc");
  if (!inboxOpened) { inboxOpened = true; await kernel.call("notify.markInboxRead"); }
  const [rows, ongo, p, caps] = await Promise.all([
    kernel.call("notify.list"), kernel.call("notify.ongoing"), kernel.call("notify.prefs"), nCaps(),
  ]);
  if (tok !== renderNotify.tok || !menuOpen || menuView !== "notify") return;
  const frag = document.createDocumentFragment();
  const hd = document.createElement("div");
  hd.className = "sh-nhd";
  const n = rows.filter((r) => !(r.seen && r.seen.state === "read") && !notifyMuted(r.note, p)).length;
  const bits = [n ? n + " unread" : rows.length ? "All read" : "No notifications"];
  if (p.dnd > U.now()) bits.push("Do not disturb until " + clock(p.dnd));
  if (caps.includes("notify.local") && !p.native) bits.push("System banners off");
  else if (caps.includes("notify.ask")) bits.push("System banners not allowed yet");
  hd.innerHTML = "<span></span>";
  hd.firstChild.textContent = bits.join(" · ");
  hd.appendChild(moreBtn("Notification options", { kind: "tray" }));
  frag.appendChild(hd);
  for (const o of ongo) {
    const app = notifyApp(o);
    const el = ntNode(o.title || appName(app) || "Running", ago(o.ts), o.body);
    el.className = "sh-nt ongo";
    const target = { kind: "item", id: o.id, ongoing: true, note: o };
    el.querySelector(".hd").appendChild(moreBtn("More", target));
    const act = el.querySelector(".sh-nact");
    if (o.open || app) act.appendChild(mkNact("Open", "", () => { closeMenu(); openNotifyNote({ open: o.open || { path: notifyAppPath(app) } }); }));
    if (o.stop) act.appendChild(mkNact("Stop", "pri", () => kernel.call("notify.halt", o.id).catch((e) => LT.ui.fail(e))));
    bindNotifyCtx(el, target);
    frag.appendChild(el);
  }
  for (const r of rows) {
    const note = r.note || {};
    const unread = !(r.seen && r.seen.state === "read");
    const canOpen = notifyCanOpen(note);
    const el = ntNode(note.title || "Notify", ago(r.ts), note.body);
    el.className = "sh-nt" + (unread ? " fresh" : "") + (selNotifyId === r.id ? " sel" : "") + (notifyMuted(note, p) ? " muted" : "");
    const target = { kind: "item", id: r.id, note };
    el.querySelector(".hd").appendChild(moreBtn("More", target));
    bindNotifyCtx(el, target);
    const act = el.querySelector(".sh-nact");
    if (canOpen) {
      act.appendChild(mkNact("Open", "pri", async () => {
        closeMenu();
        openNotifyNote(note);
        await dismissNotify(r.id);
        selNotifyId = null;
        renderNotify();
      }));
    }
    act.appendChild(mkNact("Dismiss", "", async () => {
      await dismissNotify(r.id);
      if (selNotifyId === r.id) selNotifyId = null;
      renderNotify();
    }));
    if (r.mine) {
      act.appendChild(mkNact("Delete", "del", async () => {
        await kernel.call("notify.removeMine", r.id);
        if (selNotifyId === r.id) selNotifyId = null;
        renderNotify();
        paintBadges();
      }));
    }
    el.onclick = async (ev) => {
      if (ev.target.closest(".sh-nact")) return;
      if (selNotifyId === r.id) {
        if (canOpen) {
          closeMenu();
          openNotifyNote(note);
          await dismissNotify(r.id);
        } else {
          await dismissNotify(r.id);
          selNotifyId = null;
        }
        renderNotify();
      } else {
        selNotifyId = r.id;
        renderNotify();
      }
    };
    frag.appendChild(el);
  }
  menuList.replaceChildren(frag);
}

async function restartBgApp(r) {
  try {
    if (isShellPath(r.path)) await reloadChrome();
    else await kernel.restartApp(r.path);
    renderServices();
    paintBadges();
    paintTabs();
  } catch (e) {
    await LT.ui.fail(e);
  }
}

let serviceEditKey = "";

async function toggleTaskMode(r, mode) {
  if (r.lock) return;
  try {
    if (mode === "auto") {
      await kernel.call("app.autostart", [r.path, !serviceBoot(r)]);
    } else if (mode === "kiosk") {
      await kernel.call("app.kiosk", [r.path, r.kiosk !== true]);
    } else if (mode === "bg") {
      await kernel.call("app.background", [r.path, !r.background]);
    }
    await renderServices();
    paintBadges();
  } catch (e) { await LT.ui.fail(e); }
}

/** Opens at sign-in. For a background row `on` is its power switch, not part of this. */
function serviceBoot(r) {
  return r.autostart === true && (!!r.background || r.on !== false);
}
let servicesPaint = 0;
async function renderServices() {
  const my = ++servicesPaint;
  const rows = await kernel.call("app.list");
  if (my !== servicesPaint || !(menuOpen && menuView === "service")) return;
  menuList.innerHTML = "";
  if (serviceEditKey && !rows.some((r) => pathKey(r.path) === serviceEditKey)) serviceEditKey = "";
  const bgRows = rows.filter((r) => r.background || r.lock);
  const autoRows = rows.filter((r) => !r.background && !r.lock);
  function paintRow(r) {
    const el = document.createElement("div");
    const key = pathKey(r.path);
    const locked = !!r.lock;
    const boot = locked || serviceBoot(r);
    const bg = !!(r.background || locked);
    const kiosk = r.kiosk === true;
    const name = r.name || pathLabel(r.path);
    const editing = !locked && serviceEditKey === key;
    const prog = !locked && kernel.looksLikeHubProgram(r.path);
    el.className = "sh-tk" + (editing ? " edit" : "") + (locked ? " lock" : "");
    el.title = "/" + (r.path || []).join("/");
    const marks = `<i class="${boot ? "on" : ""}">↑</i>${prog || locked ? `<i class="${kiosk ? "on" : ""}">⛶</i>` : ""}<i class="${bg ? "on" : ""}">◉</i>`;
    if (locked) {
      el.innerHTML = `<span class="marks">${marks}</span><span class="nm"></span><span class="sh-tk-note">Always on</span>`;
      el.querySelector(".nm").textContent = name;
      menuList.appendChild(el);
      return;
    }
    const down = bg && r.on && !kernel.live(r.path);
    const note = down ? `<span class="sh-tk-note">Stopped</span>` : "";
    const rsBtn = bg && r.on ? `<button type="button" class="rel" data-a="rs" title="Restart">↻</button>` : "";
    const swBtn = bg ? `<button type="button" class="sh-sw${r.on ? " on" : ""}" data-a="sw" title="${r.on ? "On" : "Off"}"><i></i></button>` : "";
    const kioskMode = prog
      ? `<button type="button" data-m="kiosk" class="${kiosk ? "on" : ""}" title="Opens full screen. The app may then ask to hide the multitask button."><i>⛶</i><b>Kiosk</b></button>`
      : "";
    const bgMode = prog
      ? `<button type="button" data-m="bg" class="${bg ? "on" : ""}"><i>◉</i><b>Keep running</b></button>`
      : "";
    el.innerHTML = `<span class="marks">${marks}</span><span class="nm"></span>${note}<span class="sh-tk-act">${rsBtn}${swBtn}</span><div class="sh-tk-modes"><button type="button" data-m="auto" class="${boot ? "on" : ""}"><i>↑</i><b>Open at sign-in</b></button>${kioskMode}${bgMode}</div>`;
    el.querySelector(".nm").textContent = name;
    el.onclick = (ev) => {
      if (ev.target.closest(".sh-tk-act,.sh-tk-modes")) return;
      serviceEditKey = editing ? "" : key;
      renderServices();
    };
    el.querySelectorAll("[data-m]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        toggleTaskMode(r, btn.getAttribute("data-m"));
      };
    });
    const rs = el.querySelector("[data-a=rs]");
    if (rs) rs.onclick = (ev) => { ev.stopPropagation(); restartBgApp(r); };
    const sw = el.querySelector("[data-a=sw]");
    if (sw) {
      sw.onclick = async (ev) => {
        ev.stopPropagation();
        try { await kernel.call("app.running", [r.path, !r.on]); } catch (e) { await LT.ui.fail(e); return; }
        await renderServices();
        paintBadges();
        paintTabs();
      };
    }
    menuList.appendChild(el);
  }
  for (const r of bgRows) paintRow(r);
  for (const r of autoRows) paintRow(r);
  const add = document.createElement("button");
  add.type = "button";
  add.className = "sh-tk-add";
  add.textContent = "+";
  add.onclick = async () => {
    const p = await pickServicePath();
    if (!p || isShellPath(p)) return;
    const name = pathLabel(p);
    try {
      if (!kernel.asked(p)) {
        const r = await kernel.call("app.ask", [{ path: p, name }]);
        if (!(r && r.autostart)) return;
      } else {
        const row = (await kernel.listInstall()).find((e) => pathKey(e.path) === pathKey(p));
        if (!(row && row.autostart)) await kernel.call("app.autostart", [p, true]);
      }
      serviceEditKey = pathKey(p);
      if (menuOpen && menuView === "service") await renderServices();
      else await showPanel("service");
      paintBadges();
    } catch (e) { await LT.ui.fail(e); }
  };
  menuList.appendChild(add);
}

function pathLabel(p) {
  const segs = Array.isArray(p) ? p : [];
  return segs[segs.length - 1] || segs.join("/") || "app";
}
async function pickServicePath() {
  try {
    const p = await kernel.pickApp({ title: "Open at sign-in", other: true });
    return Array.isArray(p) && p.length ? p : null;
  } catch { return null; }
}
async function pickAppProgram() {
  try {
    const p = await kernel.pickApp({ title: "Open with" });
    if (!Array.isArray(p) || !p.length) return null;
    if (!(await kernel.canRun(p))) {
      await LT.ui.fail(new Error("opener must be a runnable hub program"));
      return null;
    }
    return p;
  } catch { return null; }
}
async function deskAct(work, okMsg) {
  try {
    const ok = await work();
    if (ok !== false && okMsg) toast(okMsg);
    return ok;
  } catch (e) {
    await LT.ui.fail(e);
    return false;
  }
}
async function saveDesk(patch) {
  try {
    await kernel.writeDesk(patch);
    toast("Saved");
    renderDesk();
  } catch (e) {
    await LT.ui.fail(e);
  }
}

async function proveTid(tid, mode) {
  const ok = await LT.tidNow(kernel, tid, mode);
  if (ok) {
    toast((mode === "copy" ? "home → " : mode === "new" ? "fresh TraceID " : "TraceID → ") + tid);
    renderDesk();
  }
  return ok;
}

function idBtn(label, cls, fn) {
  const b = document.createElement("button");
  b.type = "button";
  if (cls) b.className = cls;
  b.textContent = label;
  b.onclick = (ev) => { ev.stopPropagation(); fn(); };
  return b;
}

async function copyText(text, okMsg) {
  const t = String(text || "");
  if (!t) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(t);
    else {
      const ta = document.createElement("textarea");
      ta.value = t;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast(okMsg || "Copied");
  } catch (e) { await LT.ui.fail(e); }
}

function shareCard() {
  const tid = kernel.id.traceid || "";
  const pub = kernel.id.pubHex || "";
  return (window.LT.QR && LT.QR.packCard) ? LT.QR.packCard(tid, pub) : ("eus1/" + tid + "/" + pub);
}
function shortKey(pub) {
  const p = String(pub || "");
  if (p.length <= 16) return p || "—";
  return p.slice(0, 8) + "…" + p.slice(-4);
}

function idCard(title, note) {
  const card = document.createElement("div");
  card.className = "sh-id";
  if (title) {
    const hd = document.createElement("div");
    hd.className = "sh-id-hd";
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = title;
    hd.appendChild(who);
    card.appendChild(hd);
  }
  if (note) {
    const n = document.createElement("div");
    n.className = "sh-id-note";
    n.textContent = note;
    card.appendChild(n);
  }
  return card;
}

function idRow(name, meta, buttons) {
  const row = document.createElement("div");
  row.className = "sh-id-row";
  const body = document.createElement("div");
  body.className = "body";
  const nm = document.createElement("div");
  nm.className = "nm";
  nm.textContent = name;
  body.appendChild(nm);
  if (meta) {
    const m = document.createElement("div");
    m.className = "meta";
    m.textContent = meta;
    body.appendChild(m);
  }
  row.appendChild(body);
  for (const b of buttons || []) row.appendChild(b);
  return row;
}

function identityFileName(tid) {
  const s = String(tid || "identity").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120);
  return (s || "identity") + ".eus-identity.json";
}
async function saveHostFile(name, text) {
  const blob = new Blob([text], { type: "application/json" });
  try {
    const file = typeof File === "function" ? new File([blob], name, { type: "application/json" }) : null;
    if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return;
    }
  } catch (e) {
    if (e && e.name === "AbortError") return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function askExportForm(tid) {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "lt-ui-mask";
    mask.setAttribute("data-lt-protect", "1");
    mask.innerHTML = `<div class="lt-ui-box"><p></p><input data-f="word" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="EXPORT"><input data-f="p1" type="password" autocomplete="new-password" placeholder="Password (optional)"><input data-f="p2" type="password" autocomplete="new-password" placeholder="Password again"><div class="row"><button type="button" class="sec" data-a="no">Cancel</button><button type="button" data-a="ok">Continue</button></div></div>`;
    const p = mask.querySelector("p");
    const word = mask.querySelector('[data-f="word"]');
    const p1 = mask.querySelector('[data-f="p1"]');
    const p2 = mask.querySelector('[data-f="p2"]');
    p.textContent = "Type EXPORT or your TraceID. A password is optional. Leave both password fields blank to export without one.";
    const done = (v) => { mask.remove(); resolve(v); };
    const submit = () => {
      const w = word.value;
      if (w !== "EXPORT" && w !== tid) { p.textContent = "Type EXPORT or your TraceID exactly."; return; }
      if (p1.value !== p2.value) { p.textContent = "Those passwords do not match."; return; }
      done({ password: p1.value });
    };
    mask.querySelector('[data-a="ok"]').onclick = submit;
    mask.querySelector('[data-a="no"]').onclick = () => done(null);
    mask.onkeydown = (e) => {
      if (e.key === "Escape") done(null);
      if (e.key === "Enter") { e.preventDefault(); submit(); }
    };
    document.body.appendChild(mask);
    word.focus();
  });
}
async function copyIdentityClipboard(text) {
  if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("clipboard not available");
  await navigator.clipboard.writeText(text);
}
async function exportIdentity() {
  const warned = await LT.ui.confirm("Anyone who has this export can act as you. Never send it to anyone, including support.");
  if (!warned) return;
  const via = await LT.ui.choice("Export identity to?", [
    { id: "file", label: "File" },
    { id: "clipboard", label: "Clipboard (clear it after you paste)" },
  ]);
  if (via == null) return;
  const tid = kernel.id.traceid || "";
  const form = await askExportForm(tid);
  if (!form) return;
  try {
    const doc = await kernel.call("identity.export", { password: form.password || undefined }, { fromHost: true });
    const body = JSON.stringify(doc, null, 2);
    if (via === "clipboard") {
      await copyIdentityClipboard(body);
      toast("Identity on clipboard — paste, then clear");
    } else {
      await saveHostFile(identityFileName(doc.traceid), body);
      toast("Identity file saved");
    }
  } catch (e) { await LT.ui.fail(e); }
}

/** This identity, its TraceIDs, and other identities on this device. */
async function renderIdentity(wrap) {
  const me = LT.Restore.suffix(kernel.id);
  const packs = await LT.Restore.packages();
  const mine = packs.find((r) => r.suffix === me) || { suffix: me, vault: false, pub: kernel.id.pubHex };
  const others = packs.filter((r) => r.suffix !== me);
  const tid = kernel.id.traceid || mine.tid || "";
  const tids = (await kernel.call("people.ids")) || [];
  const pub = kernel.id.pubHex || mine.pub || "";

  const sec = (t) => {
    const d = document.createElement("div");
    d.className = "sec";
    d.textContent = t;
    wrap.appendChild(d);
  };

  sec("Identity");
  const you = idCard(tid || "No TraceID", "One identity signs every claim. A TraceID is only the home under that identity — contact, profile and activity move with the TraceID, not the signer.");
  const hd = you.querySelector(".sh-id-hd");
  const sub = document.createElement("div");
  sub.className = "sub";
  sub.textContent = "eus1/" + (tid || "…") + "/…  ·  tap to copy";
  sub.title = shareCard();
  sub.onclick = () => copyText(shareCard(), "Card copied");
  hd.appendChild(sub);
  const flags = document.createElement("div");
  flags.className = "sh-id-flags";
  const pin = document.createElement("span");
  pin.className = mine.vault ? "on" : "";
  pin.textContent = mine.vault ? "PIN" : "No PIN";
  flags.appendChild(pin);
  const seal = document.createElement("span");
  seal.textContent = mine.locked ? "Sealed" : "Open on this device";
  if (mine.locked) seal.className = "on";
  flags.appendChild(seal);
  hd.appendChild(flags);
  const acts = document.createElement("div");
  acts.className = "sh-id-acts";
  acts.setAttribute("data-lt-protect", "1");
  acts.appendChild(idBtn("Export identity…", "", () => exportIdentity()));
  acts.appendChild(idBtn(mine.vault ? "Change PIN" : "Set PIN", "", async () => {
    await deskAct(() => LT.rekeyNow(kernel), "PIN saved");
    if (window.kernel) renderDesk();
  }));
  acts.appendChild(idBtn("Lock device", "", async () => { closeMenu(); await LT.lockoutNow(kernel); }));
  acts.appendChild(idBtn("Sign out", "", async () => { closeMenu(); await LT.quitNow(kernel); }));
  acts.appendChild(idBtn("Remove from device", "danger", () => LT.dropNow(kernel, me)));
  you.appendChild(acts);
  wrap.appendChild(you);

  sec("TraceIDs on this identity");
  const names = idCard("", "Switching a TraceID stays on this identity. Moving a home rewrites contact, profile and activity under the new TraceID. A fresh TraceID leaves the old home where it is.");
  const now = idRow(tid || "—", "current home", []);
  now.classList.add("now");
  names.appendChild(now);
  for (const t of (tids || []).filter((x) => x && x !== tid)) {
    names.appendChild(idRow(t, "other home", [
      idBtn("Use", "", () => proveTid(t, "switch")),
    ]));
  }
  wrap.appendChild(names);
  const addName = document.createElement("button");
  addName.type = "button";
  addName.className = "sh-id-add";
  addName.textContent = "+ TraceID";
  addName.onclick = async () => {
    const t = await LT.ui.prompt("New TraceID", tid);
    if (t == null) return;
    const neu = String(t).trim();
    if (!neu || neu === tid) return;
    const how = await LT.ui.choice("What should happen to the current home?", [
      { id: "copy", label: "Move home to this TraceID" },
      { id: "new", label: "Keep the old home, start empty" },
    ]);
    if (how == null) return;
    const mode = how === "new" || how === 1 ? "new" : "copy";
    await proveTid(neu, mode);
  };
  wrap.appendChild(addName);

  sec("Other identities on this device");
  const keys = idCard("", "Another identity is another signer. Using it leaves this session. Removing an identity deletes its local stores and PIN wrap on this device.");
  if (!others.length) {
    const empty = document.createElement("div");
    empty.className = "sh-id-note";
    empty.textContent = "No other identities stored here. Sign out to open or create one.";
    keys.appendChild(empty);
  }
  for (const row of others) {
    const traceid = row.tid || (row.tids && row.tids[0]) || "No TraceID";
    const bits = LT.Restore.flags(row).join(" · ");
    keys.appendChild(idRow(traceid, shortKey(row.pub || row.suffix) + (bits ? " · " + bits : ""), [
      idBtn("Use", "", async () => {
        closeMenu();
        await deskAct(() => LT.switchNow(kernel, row.suffix));
      }),
      idBtn("Remove", "danger", async () => {
        const ok = await LT.dropNow(kernel, row.suffix);
        if (ok && window.kernel) renderDesk();
      }),
    ]));
  }
  wrap.appendChild(keys);
}

function lookCss() {
  if (!document.getElementById("sh-look-css")) {
    const s = document.createElement("style");
    s.id = "sh-look-css";
    s.textContent = `
      .sh-lk{display:flex;flex-direction:column;gap:2px;padding:6px 6px 14px}
      .sh-lk h4{margin:14px 8px 6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--lt-muted)}
      .sh-lk .card{display:flex;flex-direction:column;gap:0;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);overflow:hidden}
      .sh-lk .it{display:flex;align-items:center;gap:10px;padding:10px 12px;border-top:1px solid var(--lt-border)}
      .sh-lk .it:first-child{border-top:0}
      .sh-lk .it .t{flex:1;min-width:0}
      .sh-lk .it .t b{display:block;font-weight:600;font-size:14px}
      .sh-lk .it .t small{display:block;color:var(--lt-muted);font-size:12px;margin-top:1px}
      .sh-lk .seg{flex:none;display:inline-flex;border:1px solid var(--lt-border);border-radius:9px;overflow:hidden}
      .sh-lk .seg button{border:0;background:transparent;color:var(--lt-text);font:inherit;font-size:12.5px;padding:6px 10px;cursor:pointer;min-height:32px}
      .sh-lk .seg button.on{background:var(--lt-accent);color:var(--lt-surface);font-weight:600}
      .sh-lk .size{display:flex;align-items:center;gap:10px;padding:12px}
      .sh-lk .size input{flex:1;min-width:0;accent-color:var(--lt-accent)}
      .sh-lk .size b{min-width:3.4em;text-align:right;font:600 14px var(--lt-mono)}
      .sh-lk .prev{margin:0 12px 12px;padding:12px;border-radius:10px;background:var(--lt-surface-2);font-size:15px;line-height:1.45}
      .sh-lk .prev a{color:var(--lt-accent)}
      .sh-lk .prev button{margin-top:8px;border:1px solid var(--lt-border);background:var(--lt-surface);color:var(--lt-text);border-radius:8px;padding:6px 12px;font:inherit}
      .sh-lk .keys{padding:10px 12px;font-size:12.5px;line-height:1.7;color:var(--lt-muted)}
      .sh-lk .keys kbd{display:inline-block;min-width:1.4em;padding:0 5px;border:1px solid var(--lt-border);border-bottom-width:2px;border-radius:5px;background:var(--lt-surface-2);color:var(--lt-text);font:11.5px var(--lt-mono);text-align:center}
      .sh-lk .reset{margin:12px 6px 0;border:1px solid var(--lt-border);background:var(--lt-surface);color:var(--lt-text);border-radius:10px;padding:10px;font:inherit;cursor:pointer}
      .sh-lk .sys{padding:8px 12px;font-size:12px;color:var(--lt-muted)}
      .sh-lk .do{flex:none;white-space:nowrap;border:1px solid var(--lt-border);background:var(--lt-surface);color:var(--lt-accent);border-radius:9px;padding:6px 12px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;min-height:32px}
      .sh-lk .do:hover{background:var(--lt-accent-soft)}
      .sh-lk .do:disabled{opacity:.5;cursor:default}
      .sh-lk .bar{height:6px;margin:0 12px 12px;border-radius:3px;background:var(--lt-surface-2);overflow:hidden}
      .sh-lk .bar i{display:block;height:100%;background:var(--lt-accent)}
    `;
    document.head.appendChild(s);
  }
}

/** Appearance & accessibility — this browser only. One page for every screen; a phone just
 *  starts larger. "System" follows the OS (and iOS's own accessibility switches on the host). */
function renderLook(wrap) {
  const chrome = window.LT && LT.chrome;
  if (!chrome || !chrome.get) return;
  lookCss();
  const g = chrome.get();
  const box = document.createElement("div");
  box.className = "sh-lk";
  const L = {
    system: tr("System", "系統", "系统"), light: tr("Light", "淺色", "浅色"), dark: tr("Dark", "深色", "深色"),
    normal: tr("Normal", "一般", "一般"), more: tr("More", "較高", "较高"), full: tr("Full", "完整", "完整"),
    reduce: tr("Reduce", "減少", "减少"), off: tr("Off", "關", "关"), on: tr("On", "開", "开"), auto: tr("Auto", "自動", "自动"),
  };
  const seg = (k, list) => `<span class="seg" data-k="${k}">${list.map((v) => `<button type="button" data-v="${v}" class="${g[k] === v ? "on" : ""}">${L[v] || v}</button>`).join("")}</span>`;
  const item = (title, sub, ctl) => `<div class="it"><div class="t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}</div>${ctl}</div>`;
  const s = g.sys || {};
  const sysBits = [s.bold && "Bold Text", s.textScale && s.textScale !== 1 && "Larger Text " + Math.round(s.textScale * 100) + "%", s.reduceMotion && "Reduce Motion", s.contrast && "Increase Contrast", s.buttonShapes && "Button Shapes", s.voiceOver && "VoiceOver"].filter(Boolean);
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  box.innerHTML = `
    <h4>${tr("Size", "大小", "大小")}</h4>
    <div class="card"><div class="size"><span aria-hidden="true">A</span><input type="range" min="${chrome.range.min}" max="${chrome.range.max}" step="${chrome.range.step}" value="${g.scale}" aria-label="${tr("Size", "大小", "大小")}"><span aria-hidden="true" style="font-size:20px">A</span><b data-v>${g.scale}%</b></div>
      <div class="prev">${tr("The quick brown fox jumps over the lazy dog.", "敏捷的狐狸跳過懶狗。", "敏捷的狐狸跳过懒狗。")} <a href="#" onclick="return false">${tr("A link", "連結", "链接")}</a><br><button type="button">${tr("A button", "按鈕", "按钮")}</button></div>
      ${item(tr("Default for this screen", "此畫面的預設", "此画面的默认"), (g.phone ? tr("Phone", "手機", "手机") : tr("Computer", "電腦", "电脑")) + " " + tr("starts at", "起始為", "起始为") + " " + g.defaultScale + "%", `<span class="seg"><button type="button" data-reset-size>${tr("Use", "使用", "使用")} ${g.defaultScale}%</button></span>`)}</div>
    <h4>${tr("Look", "外觀", "外观")}</h4>
    <div class="card">${item(tr("Theme", "主題", "主题"), tr("System follows light / dark of the device", "跟隨裝置的淺色／深色", "跟随设备的浅色／深色"), seg("theme", chrome.choices.theme))}
      ${item(tr("Language", "語言", "语言"), "", `<select data-lang-pick aria-label="${tr("Language", "語言", "语言")}"></select>`)}
      ${item(tr("Contrast", "對比", "对比"), tr("Darker text and borders", "較深的文字與邊框", "较深的文字与边框"), seg("contrast", chrome.choices.contrast))}
      ${item(tr("Bold text", "粗體字", "粗体字"), "", seg("bold", chrome.choices.bold))}</div>
    <h4>${tr("Accessibility", "輔助使用", "辅助功能")}</h4>
    <div class="card">${item(tr("Motion", "動態", "动态"), tr("Reduce turns animations off", "減少會關閉動畫", "减少会关闭动画"), seg("motion", chrome.choices.motion))}
      ${item(tr("Larger touch targets", "較大的觸控目標", "较大的触控目标"), tr("Buttons at least 44 points", "按鈕至少 44 點", "按钮至少 44 点"), seg("targets", chrome.choices.targets))}
      ${item(tr("Underline links, outline buttons", "連結加底線、按鈕加框", "链接加底线、按钮加框"), tr("So they do not rely on colour", "不只靠顏色分辨", "不只靠颜色分辨"), seg("links", chrome.choices.links))}
      ${item(tr("Focus ring", "焦點框", "焦点框"), tr("Auto shows it for keyboard and controller", "自動在鍵盤與控制器時顯示", "自动在键盘与控制器时显示"), seg("focus", chrome.choices.focus))}
      ${sysBits.length ? `<div class="sys">${tr("Following the device:", "跟隨裝置：", "跟随设备：")} ${sysBits.join(" · ")}</div>` : ""}</div>
    <h4>${tr("Keyboard, touchpad, controller", "鍵盤、觸控板、控制器", "键盘、触控板、控制器")}</h4>
    <div class="card"><div class="keys">
      <kbd>⌘</kbd>/<kbd>Ctrl</kbd> <kbd>K</kbd> Start · <kbd>1</kbd>–<kbd>9</kbd> go to app · <kbd>Ctrl</kbd> <kbd>Tab</kbd> next app · <kbd>⇧</kbd> <kbd>F</kbd> full screen<br>
      Full screen holds the keyboard where the browser allows it: <kbd>⌘</kbd> <kbd>W</kbd> closes the app, not the tab. <kbd>Esc</kbd> ×5 always leaves.<br>
      Touchpad: two fingers sideways move between layers and pages; pinch zooms images.<br>
      Controller${pads.length ? " (" + pads.length + " connected)" : ""}: stick / D-pad move · <kbd>A</kbd> choose · <kbd>B</kbd> back · <kbd>X</kbd> menu · <kbd>Y</kbd> Start · <kbd>LB</kbd>/<kbd>RB</kbd> switch app · <kbd>LT</kbd>/<kbd>RT</kbd> page · <kbd>Select</kbd> full screen
    </div></div>
    <button type="button" class="reset" data-reset-all>${tr("Reset appearance", "重設外觀", "重设外观")}</button>`;
  wrap.appendChild(box);
  const range = box.querySelector("input[type=range]");
  const val = box.querySelector("[data-v]");
  range.oninput = () => { val.textContent = chrome.set({ scale: +range.value }).scale + "%"; };
  box.querySelector("[data-reset-size]").onclick = () => { const n = chrome.set({ scale: null }).scale; range.value = String(n); val.textContent = n + "%"; };
  for (const sg of box.querySelectorAll(".seg[data-k]")) {
    for (const b of sg.querySelectorAll("button")) b.onclick = () => {
      chrome.set({ [sg.dataset.k]: b.dataset.v });
      for (const x of sg.querySelectorAll("button")) x.classList.toggle("on", x === b);
    };
  }
  const langSel = box.querySelector("[data-lang-pick]");
  if (langSel) {
    const curLang = (LT.Lang && LT.Lang.code && LT.Lang.code()) || "en";
    kernel.call("lang.list").then((rows) => {
      langSel.innerHTML = "";
      const autoOpt = document.createElement("option");
      autoOpt.value = "";
      autoOpt.textContent = tr("Automatic", "自動", "自动");
      langSel.appendChild(autoOpt);
      for (const r of (Array.isArray(rows) ? rows : [])) {
        const o = document.createElement("option");
        o.value = r.code;
        o.textContent = r.name || r.code;
        if (r.code === curLang) o.selected = true;
        langSel.appendChild(o);
      }
    }).catch(() => {});
    langSel.onchange = () => { kernel.call("lang.set", langSel.value).catch(() => {}); };
  }
  box.querySelector("[data-reset-all]").onclick = () => { chrome.set({ reset: true }); wrap.innerHTML = ""; renderLook(wrap); };
}

async function renderDesk() {
  menuList.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "sh-desk-ed";
  const cmd = (lab, fn) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "row";
    row.innerHTML = `<span class="lab"></span>`;
    row.querySelector(".lab").textContent = lab;
    row.onclick = fn;
    wrap.appendChild(row);
  };
  const go = (page) => {
    deskPage = page;
    renderDesk();
    syncHeader();
  };

  if (!deskPage) {
    cmd("Identity", () => go("id"));
    cmd("Appearance", () => go("look"));
    cmd("Open with", () => go("open"));
    cmd("System", () => go("sys"));
    menuList.appendChild(wrap);
    return;
  }

  if (deskPage === "id") {
    await renderIdentity(wrap);
    menuList.appendChild(wrap);
    return;
  }

  if (deskPage === "look") {
    renderLook(wrap);
    menuList.appendChild(wrap);
    return;
  }

  const desk = await kernel.desk();
  const ow = desk.openwith && typeof desk.openwith === "object" ? desk.openwith : {};

  if (deskPage === "open") {
    const owBox = document.createElement("div");
    wrap.appendChild(owBox);
    for (const [ext, opener] of Object.entries(ow)) {
      const chip = document.createElement("div");
      chip.className = "sh-chip";
      chip.innerHTML = `<span></span><button type="button" title="Remove">×</button>`;
      chip.querySelector("span").textContent = "." + ext + " → " + pathLabel(opener);
      chip.querySelector("button").onclick = () => {
        const next = Object.assign({}, ow);
        delete next[ext];
        saveDesk({ openwith: next });
      };
      owBox.appendChild(chip);
    }
    const owAdd = document.createElement("button");
    owAdd.type = "button";
    owAdd.className = "sh-add";
    owAdd.textContent = "+ Type";
    owAdd.onclick = async () => {
      const raw = await LT.ui.prompt("File type (e.g. txt)");
      if (raw == null) return;
      const ext = String(raw).trim().replace(/^\./, "").toLowerCase();
      if (!ext) return;
      const p = await pickAppProgram();
      if (!p) return;
      saveDesk({ openwith: Object.assign({}, ow, { [ext]: p }) });
    };
    wrap.appendChild(owAdd);
    menuList.appendChild(wrap);
    return;
  }

  await renderSystem(wrap);
  menuList.appendChild(wrap);
}

function fmtBytes(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return v + " B";
  const u = ["KB", "MB", "GB", "TB"];
  let x = v / 1024, i = 0;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return (x < 10 ? x.toFixed(1) : Math.round(x)) + " " + u[i];
}
/** Settings › System: what the system is, where its code comes from, the space it uses and what
 *  runs by itself. Developer-level detail (paths, raw calls, logs) stays in Ops. */
async function renderSystem(wrap) {
  lookCss();
  const box = document.createElement("div");
  box.className = "sh-lk";
  const ZH = {"Software":["軟件","软件"],"Reload system code":["重新載入系統程式","重新加载系统程序"],"Runs the signed system code again, e.g. after an update was signed. Open apps restart; nothing is deleted.":["再次執行已簽署的系統程式。開着的程式會重開，不會刪除任何東西。","再次运行已签署的系统程序。打开的程序会重开，不会删除任何东西。"],"Reload":["重新載入","重新加载"],"Storage":["儲存空間","存储空间"],"Space used":["已用空間","已用空间"],"This browser does not report it.":["此瀏覽器沒有提供。","此浏览器没有提供。"],"Keep data on this device":["在此裝置保留資料","在此设备保留数据"],"On. The browser will not clear EUS data when space runs low.":["已開啟。空間不足時，瀏覽器不會清除 EUS 資料。","已开启。空间不足时，浏览器不会清除 EUS 数据。"],"Asks the browser not to clear EUS data when space runs low.":["要求瀏覽器在空間不足時不要清除 EUS 資料。","要求浏览器在空间不足时不要清除 EUS 数据。"],"Free up space":["釋放空間","释放空间"],"Deletes stored files that no signed path uses anymore and old delete marks from others. Nothing you can still open is removed. EUS also does this by itself every few minutes.":["刪除再沒有路徑使用的檔案。仍能打開的都不會刪。EUS 平時也會自動做。","删除不再有路径使用的文件。仍能打开的都不会删。EUS 平时也会自动做。"],"Check":["檢查","检查"],"Apps that run by themselves":["自動執行的程式","自动运行的程序"],"Background and sign-in":["背景與登入時","后台与登录时"],"Choose which apps do, and which open full screen.":["選擇哪些程式自動執行、哪些全螢幕開啟。","选择哪些程序自动运行、哪些全屏打开。"],"Manage":["管理","管理"],"Advanced":["進階","高级"],"Network and sync":["網絡與同步","网络与同步"],"Peers, relays and how much this device shares (Port).":["連線、中繼，以及此裝置分享多少（Port）。","连接、中继，以及此设备分享多少（Port）。"],"Command line":["命令列","命令行"],"For developers: inspect paths, services, calls and logs (Ops).":["供開發者查看路徑、服務、呼叫與紀錄（Ops）。","供开发者查看路径、服务、调用与记录（Ops）。"],"Open":["開啟","打开"]}, T = (s) => { const z = ZH[s] || []; return z.length ? tr(s, z[0], z[1]) : tr(s); };
  const item = (title, sub, act) => `<div class="it"><div class="t"><b>${T(title)}</b><small data-sub>${T(sub)}</small></div>${act ? `<button type="button" class="do" data-a="${act[0]}">${T(act[1])}</button>` : ""}</div>`;
  const abi = Number(LT.BOOT_ABI) || 0;
  const treeAbi = Number(await kernel.db.resolveText([...LT.PATHS.SYS_CODE, "boot.abi"]).catch(() => "0")) || 0;
  const st = typeof navigator !== "undefined" && navigator.storage ? navigator.storage : null;
  const est = st && st.estimate ? await st.estimate().catch(() => null) : null;
  const kept = st && st.persisted ? await st.persisted().catch(() => null) : null;
  const apps = await kernel.call("app.list").catch(() => []);
  const bgN = apps.filter((r) => !r.lock && r.background && r.on !== false).length;
  const bootN = apps.filter((r) => !r.lock && serviceBoot(r)).length;
  const where = await LT.Place.home(kernel), esc = (s) => String(s).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const pct = est && est.quota ? Math.min(100, Math.max(1, Math.round((est.usage / est.quota) * 100))) : 0;
  box.innerHTML = `
    <h4>${T("Software")}</h4>
    <div class="card">
      ${item(tr("System version", "系統版本", "系统版本") + " " + abi + (treeAbi && treeAbi !== abi ? " · " + treeAbi : ""), tr("Runs from your own signed copy, not from this website.", "由你自己簽署的一份執行，不靠這個網站。", "由你自己签署的一份运行，不靠这个网站。"))}
      ${item("Reload system code", "Runs the signed system code again, e.g. after an update was signed. Open apps restart; nothing is deleted.", ["reload", "Reload"])}
    </div>
    <h4>${T("Storage")}</h4>
    <div class="card">
      ${item("Space used", est ? `${fmtBytes(est.usage)} / ${fmtBytes(est.quota)}` : "This browser does not report it.")}
      ${est ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ""}
      ${kept != null ? item("Keep data on this device", kept ? "On. The browser will not clear EUS data when space runs low." : "Asks the browser not to clear EUS data when space runs low.", kept ? null : ["persist", "Turn on"]) : ""}
      ${item("Free up space", "Deletes stored files that no signed path uses anymore and old delete marks from others. Nothing you can still open is removed. EUS also does this by itself every few minutes.", ["purge", "Check"])}
    </div>
    <h4>${T("Apps that run by themselves")}</h4>
    <div class="card">
      ${item("Background and sign-in", (bgN || bootN ? `${bgN} · ${bootN}.` : tr("Nothing starts by itself yet.", "暫時沒有。", "暂时没有。")) + " " + T("Choose which apps do, and which open full screen."), ["service", "Manage"])}
    </div>
    <h4>${T("Where I am")}</h4>
    <div class="card">
      ${item(where.off ? "Not used" : esc(where.label || T("Where I am")), where.off ? "Everyone counts as equally near." : where.set ? "You chose this. What is near comes first; what is far may come a little later." : "Guessed from this device's clock and language, without asking for your location. What is near comes first; what is far may come a little later.", ["wherepick", "Change"])}
      ${where.off ? "" : item("Tell people I know my region", where.share ? "On. They get a rough region hundreds of km wide, never a spot, and it is not stored." : "Off. Nobody is told, so others cannot put you first when you are near.", ["whereshare", where.share ? "Turn off" : "Turn on"])}
      ${item(where.off ? "Use a region" : "Do not use any region", where.off ? "Guess it again from the clock and language." : "Nothing is guessed and nothing is told.", ["whereoff", where.off ? "Turn on" : "Turn off"])}
    </div>
    <h4>${T("Advanced")}</h4>
    <div class="card">
      ${item("Network and sync", "Peers, relays and how much this device shares (Port).", ["net", "Open"])}
      ${item("Command line", "For developers: inspect paths, services, calls and logs (Ops).", ["ops", "Open"])}
    </div>`;
  const on = (a, fn) => { const b = box.querySelector(`[data-a=${a}]`); if (b) b.onclick = () => fn(b); };
  on("reload", async () => {
    if (!(await LT.ui.confirm("Reload system code? Open apps will restart."))) return;
    closeMenu();
    try { await kernel.reloadSystem(); } catch (e) { await LT.ui.fail(e); }
  });
  const place = async (patch) => { await LT.Place.home(kernel, patch); renderDesk(); };
  on("wherepick", async (b) => {
    const s = await LT.Place.picker(kernel, b, { key: "home", value: { at: where, km: 300 }, here: where, tier: 300, ok: LT.Lang.t("Use", "使用", "使用") });
    const at = s && (s.at || s.nat);
    if (at) await place({ at: { lat: at.lat, lng: at.lng, label: s.name || at.label || "" }, off: false });
    else if (s) await place({ at: null });
  });
  on("whereshare", () => place({ share: !where.share }));
  on("whereoff", () => place({ off: !where.off }));
  on("persist", async (b) => {
    const ok = await st.persist().catch(() => false);
    if (!ok) { toast("The browser did not allow it", 2400); return; }
    renderDesk();
  });
  on("purge", async (b) => {
    b.disabled = true;
    try {
      const opts = { keepMs: kernel.config.gcKeepUnclaimedMs };
      const dry = await kernel.db.purge(Object.assign({ dryRun: true }, opts));
      if (!dry.blobs && !dry.claims) { toast("Nothing to free up"); return; }
      const what = [dry.blobs && plural(dry.blobs, "unused file"), dry.claims && plural(dry.claims, "old delete mark")].filter(Boolean).join(" and ");
      if (!(await LT.ui.confirm(`Delete ${what}? Nothing you can still open is removed.`))) return;
      const before = est ? est.usage : 0;
      await kernel.db.purge(opts);
      const after = st && st.estimate ? await st.estimate().catch(() => null) : null;
      toast(after && before > after.usage ? "Freed " + fmtBytes(before - after.usage) : "Done", 2400);
      if (menuOpen && menuView === "desk" && deskPage === "sys") renderDesk();
    } catch (e) { await LT.ui.fail(e); }
    finally { b.disabled = false; }
  });
  on("service", () => showPanel("service"));
  on("net", () => { closeMenu(); openSettings().catch((e) => LT.ui.fail(e)); });
  on("ops", () => { closeMenu(); openSession(["hub", "engine", "ops"]).catch((e) => LT.ui.fail(e)); });
  wrap.appendChild(box);
}

async function renderMenu() {
  if (menuView === "notify") await renderNotify();
  else if (menuView === "service") await renderServices();
  else if (menuView === "desk") await renderDesk();
  else {
    await buildMenuRows();
    renderApps(menuQ.value);
  }
  paintBadges();
}

async function showPanel(view) {
  const next = view === "notify" || view === "service" || view === "desk" ? view : "apps";
  if (next !== "desk") deskPage = "";
  if (next !== "apps" || menuView !== "apps") menuShelfPath = [];
  menuView = next;
  if (menuView !== "notify") selNotifyId = null;
  menuOpen = true;
  menu.classList.add("on");
  syncScrim();
  if (!menuQ._wired) {
    menuQ._wired = true;
    menuQ.addEventListener("input", () => {
      if (menuView === "apps") {
        renderApps(menuQ.value);
        syncHeader();
      }
    });
    menuQ.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closeMenu(); }
    });
  }
  if (menuView === "apps") menuQ.value = menuQ.value;
  else menuQ.value = "";
  await renderMenu();
  // Phones: no keyboard until the user taps search.
  if (menuView === "apps" && !coarse()) setTimeout(() => menuQ.focus(), 30);
  return true;
}

/** Start toggles from any panel: open → apps, open (any view) → close. */
async function openCollectMenu() {
  if (menuOpen) { closeMenu(); paintBadges(); return; }
  await showPanel("apps");
}

function toggleTray(view) {
  if (menuOpen && menuView === view) return showPanel("apps");
  return showPanel(view);
}

kernel.svc("shell", {
  open: (path, opts) => openSession(path, opts || {}),
  pick: (opts) => new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.setAttribute("data-sh-hold", "1");
    overlay.style.cssText = "position:fixed;inset:0;z-index:100040;background:var(--lt-bg);display:flex;flex-direction:column";
    document.body.appendChild(overlay);
    const done = (v) => { kernel.unmount(overlay); overlay.remove(); resolve(v); };
    kernel.run(FILER, overlay, {
      pick: true,
      mode: (opts && opts.mode) || "any",
      start: (opts && opts.start) || [],
      allowSkip: !!(opts && opts.allowSkip),
      resolve: done, done,
    }).catch((e) => { overlay.textContent = String(e); });
  }),
  pickApp: (opts) => LT.Sign.pickApp(kernel, opts || {}),
  panel: (name, page) => {
    const view = String(name || "apps");
    if (view === "desk" && page) deskPage = String(page);
    return showPanel(view);
  },
  desk: () => kernel.desk(),
  writeDesk: (patch) => kernel.writeDesk(patch),
  // opts.app = caller (set by the gate for sandboxed apps); host callers mean the focused app.
  fullscreen: (on, opts) => {
    const o = opts && typeof opts === "object" && !Array.isArray(opts) ? opts : {};
    const active = activeAppKey();
    const key = Array.isArray(o.app) ? pathKey(o.app) : active;
    const req = Object.assign({}, (key && chromeByApp.get(key)) || {});
    const kiosk = !!(key && kernel.kiosk(key.split("\n")) === true);
    if (on === undefined) return { on: !!cap.on && key === active, fab: req.fab, kiosk };
    req.on = !!on;
    if ("fab" in o) req.fab = !!o.fab;
    if (key) chromeByApp.set(key, req);
    if (key === active) {
      const s = activeSess();
      if (s && s.floated) { if (cap.on) cap.set(false); }
      else cap.set(req.on, fabOptsFor(key));
    }
    return { on: !!cap.on && key === active, fab: req.fab, kiosk };
  },
  maximize: (on) => {
    const w = window.__EUS_WIN;
    if (!w) return { ok: false, maximized: false };
    if (on === undefined) return { ok: true, maximized: w.isMaximized() };
    if (on === "toggle") w.toggleMaximize();
    else if (on) w.maximize();
    else w.unmaximize();
    return { ok: true, maximized: w.isMaximized() };
  },
  /** Leave full screen → show taskbar. Same intent as an app’s “Meta Space” button. */
  desktop: (opts) => {
    const o = opts && typeof opts === "object" && !Array.isArray(opts) ? opts : {};
    const key = Array.isArray(o.app) ? pathKey(o.app) : activeAppKey();
    const req = key && chromeByApp.get(key);
    if (req) req.on = false;
    cap.set(false);
    return { on: false };
  },
}, SHELL_DOCS);

startBtn.onclick = (e) => { e.stopPropagation(); closeCtx(); openCollectMenu(); };
backBtn.onclick = (e) => {
  e.stopPropagation();
  if (menuView === "desk" && deskPage) {
    deskPage = "";
    renderDesk();
    syncHeader();
    return;
  }
  if (menuView !== "apps") {
    menuShelfPath = [];
    showPanel("apps");
    return;
  }
  if (menuShelfPath.length) {
    setMenuShelf(menuShelfPath.slice(0, -1));
    menuQ.value = "";
    renderApps("");
    syncHeader();
    return;
  }
  showPanel("apps");
};
ntBtn.onclick = (e) => { e.stopPropagation(); toggleTray("notify"); };
bgBtn.onclick = (e) => { e.stopPropagation(); toggleTray("service"); };
gearBtn.onclick = (e) => { e.stopPropagation(); toggleTray("desk"); };

ctx.addEventListener("pointerup", (e) => {
  // The release of the right-click that opened the menu must not pick an item.
  if (e.button !== 0) return;
  const btn = e.target.closest("[data-a]");
  if (!btn) return;
  // The pointer that opened the menu is still down on whatever item appeared under it.
  if (e.pointerId === armPtr && ctxOpenedAt >= armAt) return;
  e.preventDefault();
  e.stopPropagation();
  const now = U.now();
  if (now - opsLock < 450) return;
  opsLock = now;
  const a = btn.getAttribute("data-a");
  if (ctxMode === "tab") runOp(a);
  else if (ctxMode === "float") {
    const s = sessions.find((x) => ctxTarget && x.id === ctxTarget.id) || activeSess();
    closeCtx();
    if (!s) return;
    if (a === "dock") dockFloat(s, true);
    else if (a === "big") toggleBig(s);
    else if (a === "fill") fillSession(s, true);
    else if (a === "x") killSession(s.id);
  }
  else if (ctxMode === "notify") runNotifyCtx(a, btn.getAttribute("data-v"));
  else runMenuCtx(a);
});

// Menus close only on: finishing (opening something), Start again, a tap outside, or Escape.
// Sandboxed apps swallow their own taps, so the scrim is the "outside" over the app area.
document.addEventListener("pointerdown", (e) => {
  armPtr = e.pointerId;
  armAt = Date.now();
  const t = e.target;
  if (t.closest(".lt-ui-mask,[data-sh-hold],.lt-gate,.lt-cam,.sh-move")) return;
  if (ctx.classList.contains("on") && !ctx.contains(t) && !t.closest(".sh-tab.on")) closeCtx();
  if (!menuOpen) return;
  if (menu.contains(t) || ctx.contains(t) || t.closest("#sh-plus")) return;
  closeMenu();
});
scrim.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
  closeCtx();
  closeMenu();
});

function kbRows() { return [...menuList.querySelectorAll("button.row:not(.chrome)")]; }
function kbMove(d) {
  const rows = kbRows();
  if (!rows.length) return;
  rows.forEach((r) => r.classList.remove("kb"));
  kbIndex = kbIndex < 0 ? (d > 0 ? 0 : rows.length - 1) : (kbIndex + d + rows.length) % rows.length;
  rows[kbIndex].classList.add("kb");
  rows[kbIndex].scrollIntoView({ block: "nearest" });
}
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (e.key === "Escape") {
    if (ctx.classList.contains("on")) { e.preventDefault(); closeCtx(); return; }
    if (menuOpen) { e.preventDefault(); closeMenu(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && String(e.key).toLowerCase() === "k") {
    e.preventDefault();
    openCollectMenu();
    return;
  }
  if (!menuOpen || menuView !== "apps") return;
  const inField = e.target && e.target.matches && e.target.matches("input,textarea,select") && e.target !== menuQ;
  if (inField) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); kbMove(e.key === "ArrowDown" ? 1 : -1); return; }
  if (e.key === "Enter") {
    const rows = kbRows();
    const r = rows[kbIndex >= 0 ? kbIndex : 0];
    if (r) { e.preventDefault(); r.click(); }
    return;
  }
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement !== menuQ) menuQ.focus();
});

// ---- system shortcuts ---------------------------------------------------------------------------
// Same keys whether focus is on the shell or inside an app (apps forward them, core/sandbox.js):
//   ⌘/Ctrl+1…9 go to that app · Ctrl+Tab / Ctrl+Shift+Tab next / previous · ⌘/Ctrl+K Start
//   ⌘/Ctrl+Shift+F full screen · ⌘/Ctrl+W close the app (only while full screen holds the keyboard)
function dockedSessions() { return sessions.filter((s) => s.docked && !s.floated); }
function cycleApp(d) {
  const list = dockedSessions();
  if (list.length < 2) return;
  const i = list.findIndex((s) => s.id === activeId);
  focusSession(list[(i + d + list.length) % list.length].id);
}
function systemKey(k) {
  const mod = k.ctrl || k.meta;
  const key = String(k.key || "");
  if (k.ctrl && key === "Tab") { cycleApp(k.shift ? -1 : 1); return true; }
  if (mod && !k.alt && /^[1-9]$/.test(key)) {
    const s = dockedSessions()[+key - 1];
    if (s) { if (menuOpen) closeMenu(); focusSession(s.id); }
    return true;
  }
  if (mod && !k.shift && !k.alt && key.toLowerCase() === "k") { openCollectMenu(); return true; }
  if (key === "F11" || (mod && k.shift && key.toLowerCase() === "f")) { toggleFullscreen(); return true; }
  if (k.alt && key === "F10" && window.__EUS_WIN && window.__EUS_WIN.toggleMaximize) { window.__EUS_WIN.toggleMaximize(); return true; }
  if (mod && !k.shift && key.toLowerCase() === "w" && keysLocked) { if (activeId) killSession(activeId); return true; }
  if (k.meta && !k.ctrl && !k.alt && !k.shift && /^Arrow(Left|Right|Up|Down)$/.test(key)) {
    const s = activeSess();
    if (!s || !s.floated || !s.bounds) return false;
    const box = stageBox();
    const b = { x: s.bounds.x, y: s.bounds.y, w: s.bounds.w, h: s.bounds.h };
    if (key === "ArrowLeft") b.x = 0;
    else if (key === "ArrowRight") b.x = box.w - b.w;
    else if (key === "ArrowUp") b.y = 0;
    else b.y = box.h - b.h;
    s.big = false;
    s.free = clampBounds(b);
    applyBounds(s, s.free);
    syncFloatChrome(s);
    rememberBounds(s);
    return true;
  }
  return false;
}
function toggleFullscreen() {
  const on = !cap.on;
  rememberFs(on);
  if (on) cap.set(true, fabOptsFor(activeAppKey()) || { fab: null });
  else cap.set(false);
}
window.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  const k = { key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey };
  if (String(e.key).toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && !e.shiftKey) return; // handled below
  if (systemKey(k)) e.preventDefault();
}, true);
window.addEventListener("lt-guest-key", (e) => { if (e.detail && e.detail.key !== "Escape") systemKey(e.detail); });

// ---- controllers -------------------------------------------------------------------------------
// Standard mapping: stick / D-pad move focus · A choose · B back · X menu (like right-click)
// · Y or Start opens Start · LB / RB switch apps · LT / RT page · right stick scrolls
// · Select toggles full screen · Home shows Meta Space. Repeats like a held arrow key.
const pad = { on: false, prev: [], rep: new Map(), raf: 0, axisDir: "" };
function padTarget() {
  if (menuOpen || !activeId) return null;
  const s = activeSess();
  return s && s.pane ? s.pane : null;
}
function padSend(msg) {
  document.documentElement.setAttribute("data-lt-input", "pad");
  const pane = padTarget();
  if (pane && window.LT.Sandbox && LT.Sandbox.pad(pane, msg)) return;
  hostPad(msg);
}
/** Spatial focus for the shell's own surfaces (Start, panels) — same rules as inside apps. */
function hostPad(m) {
  const scope = menuOpen ? menu : container;
  const list = [...scope.querySelectorAll("button,a[href],input,select,[tabindex]:not([tabindex='-1']),.row")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && !el.disabled && getComputedStyle(el).visibility !== "hidden";
  });
  const cur = scope.contains(document.activeElement) && document.activeElement !== document.body ? document.activeElement : null;
  if (m.action === "move") {
    if (!cur) { const f = list[0]; if (f) { if (!f.matches("button,a,input,select,[tabindex]")) f.tabIndex = -1; f.focus(); } return; }
    const a = cur.getBoundingClientRect();
    let best = null, bs = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - (a.left + a.width / 2), dy = r.top + r.height / 2 - (a.top + a.height / 2);
      const ok = m.dir === "right" ? dx > 4 : m.dir === "left" ? dx < -4 : m.dir === "down" ? dy > 4 : dy < -4;
      if (!ok) continue;
      const s = (m.dir === "left" || m.dir === "right") ? Math.abs(dx) + Math.abs(dy) * 2.2 : Math.abs(dy) + Math.abs(dx) * 2.2;
      if (s < bs) { bs = s; best = el; }
    }
    if (best) { if (!best.matches("button,a,input,select,[tabindex]")) best.tabIndex = -1; best.focus(); best.scrollIntoView({ block: "nearest" }); }
  } else if (m.action === "activate") { if (cur) cur.click(); }
  else if (m.action === "menu") {
    const t = cur || list[0] || scope;
    if (!t || (t.closest && t.closest("input,textarea,select,[contenteditable]"))) return;
    const r = t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height / 2, 30) }));
  }
  else if (m.action === "back") { if (menuOpen) closeMenu(); }
  else if (m.action === "scroll") { (menuOpen ? menuList : stage).scrollBy({ top: m.dy || 0 }); }
}
function padButton(i) {
  if (i === 0) return padSend({ action: "activate" });
  if (i === 1) return padSend({ action: "back" });
  if (i === 2) return padSend({ action: "menu" });
  if (i === 3 || i === 9) return menuOpen ? closeMenu() : showPanel("apps");
  if (i === 4) return cycleApp(-1);
  if (i === 5) return cycleApp(1);
  if (i === 6) return padSend({ action: "scroll", dy: -Math.round(window.innerHeight * 0.8) });
  if (i === 7) return padSend({ action: "scroll", dy: Math.round(window.innerHeight * 0.8) });
  if (i === 8) return toggleFullscreen();
  if (i === 16) { if (cap.on) cap.set(false); return; }
  const dir = { 12: "up", 13: "down", 14: "left", 15: "right" }[i];
  if (dir) padSend({ action: "move", dir });
}
function padLoop() {
  pad.raf = 0;
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  if (!pads.length) { pad.on = false; return; }
  const g = pads[0];
  const now = performance.now();
  const held = (id, down, fire) => {
    const r = pad.rep.get(id);
    if (!down) { pad.rep.delete(id); return; }
    if (!r) { pad.rep.set(id, { next: now + 380 }); fire(); return; }
    if (now >= r.next) { r.next = now + 110; fire(); }
  };
  g.buttons.forEach((b, i) => {
    const down = !!(b && (b.pressed || b.value > 0.5));
    if ([12, 13, 14, 15].includes(i)) held("b" + i, down, () => padButton(i));
    else if (down && !pad.prev[i]) padButton(i);
    pad.prev[i] = down;
  });
  const [lx = 0, ly = 0, rx = 0, ry = 0] = g.axes || [];
  const dz = 0.5;
  const sdir = Math.abs(lx) > Math.abs(ly) ? (lx > dz ? "right" : lx < -dz ? "left" : "") : (ly > dz ? "down" : ly < -dz ? "up" : "");
  if (sdir !== pad.axisDir) pad.rep.delete("stick");
  pad.axisDir = sdir;
  held("stick", !!sdir, () => padSend({ action: "move", dir: sdir }));
  if (Math.abs(ry) > 0.2 || Math.abs(rx) > 0.2) padSend({ action: "scroll", dy: Math.round(ry * 28), dx: Math.round(rx * 28) });
  pad.raf = requestAnimationFrame(padLoop);
}
window.addEventListener("gamepadconnected", (e) => {
  toast("Controller: " + String((e.gamepad && e.gamepad.id) || "connected").replace(/\s*\(.*\)$/, "").slice(0, 40));
  pad.on = true;
  if (!pad.raf) pad.raf = requestAnimationFrame(padLoop);
});
window.addEventListener("gamepaddisconnected", () => { if (!navigator.getGamepads || ![...navigator.getGamepads()].some(Boolean)) pad.on = false; });

grab.addEventListener("pointerdown", (e) => {
  const y0 = e.clientY;
  const id = e.pointerId;
  try { grab.setPointerCapture(id); } catch {}
  menu.style.transition = "none";
  const move = (ev) => { const dy = Math.max(0, ev.clientY - y0); menu.style.transform = dy ? "translateY(" + dy + "px)" : ""; };
  const up = (ev) => {
    grab.removeEventListener("pointermove", move);
    grab.removeEventListener("pointerup", up);
    grab.removeEventListener("pointercancel", up);
    menu.style.transition = "";
    if (ev.type === "pointerup" && ev.clientY - y0 > 70) closeMenu();
    else menu.style.transform = "";
  };
  grab.addEventListener("pointermove", move);
  grab.addEventListener("pointerup", up);
  grab.addEventListener("pointercancel", up);
});

tabsEl.addEventListener("wheel", (e) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    tabsEl.scrollLeft += e.deltaY;
    e.preventDefault();
  }
}, { passive: false });
function bindDragScroll(el, axis, skip) {
  let ox = 0, oy = 0, startX = 0, startY = 0, dragging = false, armed = false;
  el.addEventListener("pointerdown", (e) => {
    if (e.button || e.target.closest("input,button,.act" + (skip ? "," + skip : ""))) return;
    armed = true; dragging = false;
    startX = e.clientX; startY = e.clientY;
    ox = e.clientX + el.scrollLeft;
    oy = e.clientY + el.scrollTop;
  });
  el.addEventListener("pointermove", (e) => {
    if (!armed) return;
    const dx = Math.abs(e.clientX - startX);
    const dy = Math.abs(e.clientY - startY);
    if (!dragging && (dx > 6 || dy > 6)) {
      dragging = true;
      el.setPointerCapture(e.pointerId);
    }
    if (!dragging) return;
    e.preventDefault();
    if (axis === "x") el.scrollLeft = ox - e.clientX;
    else el.scrollTop = oy - e.clientY;
  });
  const end = () => {
    if (dragging) el._ltDragAt = Date.now();
    armed = false; dragging = false;
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  // A drag that ends on a row must not also open it.
  el.addEventListener("click", (e) => {
    if (Date.now() - (el._ltDragAt || 0) < 350) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}
bindDragScroll(tabsEl, "x", ".sh-tab");
bindDragScroll(menuList, "y");

window.addEventListener("error", () => killOldestBackground());
window.addEventListener("unhandledrejection", () => killOldestBackground());

window.addEventListener("keydown", async (e) => {
  if (!(e.ctrlKey && e.shiftKey && (e.key === "A" || e.key === "a"))) return;
  const s = activeSess();
  if (!s || isShellPath(s.path) || !kernel.install) return;
  e.preventDefault();
  // Install pin = data path when open-mode, else the /hub program.
  const pin = (s.mode === "open" && s.target && s.target.length) ? s.target : s.path;
  if (isShellPath(pin)) return;
  await kernel.install({ name: s.title, path: pin });
  toast("Installed");
});

window.addEventListener("resize", () => { paintTabs(); reflowWindows(); });

if (kernel.on) {
  kernel.on("bg", () => { paintTabs(); paintBadges(); });
  kernel.on("kiosk", () => {
    applyChromeForActive();
    if (menuOpen && menuView === "service") renderServices();
  });
  kernel.on("install", () => {
    paintTabs();
    paintBadges();
    if (menuOpen && menuView === "apps") refreshMenuUi();
    if (menuOpen && menuView === "service") renderServices();
  });
}
kernel.db.watch((LT.PATHS && LT.PATHS.ACTIVITY) || ["activity"], () => {
  clearTimeout(paintBadges._t);
  paintBadges._t = setTimeout(() => {
    paintBadges();
    if (menuOpen && menuView === "notify") renderNotify();
  }, 400);
});
paintTabs();
paintBadges();

// Host prefer (EUSNative.info().prefer.kiosk) = pre-registered: autostart + Kiosk without asking.
// Only fills stances the user has never set; a user's "off" in Services stays off.
async function applyHostKiosk() {
  const N = window.EUSNative;
  if (!N || typeof N.invoke !== "function") return;
  const info = await N.invoke("info").catch(() => null);
  const pref = info && info.prefer;
  const path = pref && Array.isArray(pref.kiosk) ? pref.kiosk : null;
  if (!path || !path.length || !(await kernel.canRun(path))) return;
  if (!kernel.asked(path)) {
    const patch = { name: String(pref.name || pathLabel(path)), autostart: true, on: true };
    if (!kernel._installRow(path)) patch.menu = false;
    await kernel._setInstall(path, patch, { stance: true });
  }
  if (kernel.kiosk(path) == null) await kernel.setKiosk(path, true);
  if (kernel.hideFab(path) == null) await kernel.setHideFab(path, true);
}

// Autostart opens granted paths; the first Kiosk app takes focus and opens full screen.
// Hiding the button is a separate app request (asked once; forgotten when Kiosk is turned off).
async function bootOpenAutostart() {
  await applyHostKiosk().catch((e) => console.error("host kiosk", e));
  const rows = (await kernel.listAutostart()).filter((r) => r.on && r.autostart && !r.background && !isShellPath(r.path) && !isChromeApp(r.path));
  let kioskSess = null;
  for (const r of rows) {
    try {
      const s = await openSession(r.path, { title: r.name || pathLabel(r.path) });
      if (s && !kioskSess && r.kiosk === true) kioskSess = s;
    } catch (e) { console.error("autostart open", r.name, e); }
  }
  if (kioskSess) focusSession(kioskSess.id);
}
bootOpenAutostart().catch((e) => console.error("bootOpenAutostart", e));

window.LT = window.LT || {};
LT.shellRemote = {
  apps() {
    return sessions.filter((s) => s.docked && s.pane && s.pane.isConnected).map((s) => {
      const b = s.pane.getBoundingClientRect();
      return { id: s.id, title: s.title || pathLabel(s.path), path: s.path.slice(), rect: { x: b.x, y: b.y, w: b.width, h: b.height } };
    });
  },
  hit(nx, ny, scope) {
    const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
    let x = nx * vw, y = ny * vh;
    if (scope && scope.scope === "region" && scope.rect) {
      x = scope.rect.x * vw + nx * scope.rect.w * vw;
      y = scope.rect.y * vh + ny * scope.rect.h * vh;
    } else if (scope && scope.scope === "app" && scope.rect) {
      x = scope.rect.x + nx * scope.rect.w;
      y = scope.rect.y + ny * scope.rect.h;
    }
    return { x, y, el: document.elementFromPoint(x, y) };
  },
};
window.addEventListener("lt-lang", () => {
  for (const s of sessions) if (!s.suspended) mountApp(s).catch(() => {});
});
});
