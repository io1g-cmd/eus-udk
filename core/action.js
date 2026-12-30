// core/action.js — what a program offers inside a conversation. A program signs `chatAction` in its meta
// (one or several); every place where people talk — ConSense, WorldTalk, a game's own chat — shows the
// same list from here, opens it the same way, and tells it who is on the other side. A program may
// answer with one card to the conversation that opened it; I see it first and it goes only if I say so.
(function __lt_core_action() {
  const L = () => window.LT, PUB = /^[0-9a-f]{64}$/, obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), str = (v, n) => String(v == null ? "" : v).slice(0, n), key = (p) => [].concat(p || []).join("/");
  const OPEN_MS = 6 * 3600000;
  function __chat_actions() {
    const BUILTINS = [
      { id: "media", label: "Album", icon: "🖼", scope: "both" },
      { id: "camera", label: "Camera", icon: "📷", scope: "both" },
      { id: "file", label: "File", icon: "📁", scope: "both" },
      { id: "loc", label: "Location", icon: "📍", scope: "both" },
      { id: "card", label: "Contact card", icon: "👤", scope: "both" },
      { id: "share", label: "Share screen", icon: "🖥", scope: "direct" },
      { id: "help", label: "Remote help", icon: "🤝", scope: "direct" },
      { id: "form", label: "Form", icon: "☰", scope: "both" },
    ];
    const RESERVED = { media: 1, album: 1, camera: 1, file: 1, loc: 1, location: 1, card: 1, form: 1, share: 1, help: 1 };
    function idOk(id) { return typeof id === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(id); }
    function scopeOk(s) { return s === "direct" || s === "group" || s === "both"; }
    function fits(scope, chat) { return scope === "both" || scope === chat; }
    function pathOk(p) {
      return Array.isArray(p) && p.length >= 2 && p.length <= 8 && p[0] === "hub" && p.every((s) => typeof s === "string" && !!s && s.length <= 80 && s.indexOf("/") < 0 && s.indexOf("\n") < 0);
    }
    function clean(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "shape" };
      const id = String(raw.id || "");
      if (!idOk(id)) return { ok: false, reason: "id" };
      if (RESERVED[id]) return { ok: false, reason: "reserved" };
      const scope = raw.scope || "both";
      if (!scopeOk(scope)) return { ok: false, reason: "scope" };
      // One plain word, or one per language: { en: "Play", "zh-TW": "…" }.
      const said = raw.label && typeof raw.label === "object" && !Array.isArray(raw.label) ? Object.keys(raw.label).slice(0, 24).map((l) => [String(l).slice(0, 8), String(raw.label[l]).trim()]) : [["en", String(raw.label || "").trim()]];
      if (!said.length || said.some((x) => !x[1] || x[1].length > 40 || /[<>]/.test(x[1]))) return { ok: false, reason: "label" };
      const label = said.length === 1 && said[0][0] === "en" ? said[0][1] : Object.fromEntries(said);
      const icon = String(raw.icon || "✦").slice(0, 8);
      const open = raw.open && typeof raw.open === "object" ? raw.open : null;
      const path = open && (Array.isArray(open.path) ? open.path : open.app);
      if (!pathOk(path)) return { ok: false, reason: "open" };
      const cmd = open.cmd != null ? String(open.cmd).slice(0, 40) : "";
      if (cmd.indexOf("<") >= 0) return { ok: false, reason: "cmd" };
      return { ok: true, action: { id: id, label: label, icon: icon, scope: scope, open: { path: path.slice(), cmd: cmd } } };
    }
    function acceptManifest(meta, trust) {
      if (!trust || !trust.signed || !trust.installed) return { ok: false, reason: "untrusted" };
      return clean(meta && (Array.isArray(meta.chatAction) ? meta.chatAction[0] : meta.chatAction));
    }
    /** Everything one signed program offers, at most six. */
    function acceptAll(meta, trust) {
      const l = meta && meta.chatAction ? [].concat(meta.chatAction).slice(0, 6) : [];
      return l.map((x) => acceptManifest({ chatAction: x }, trust)).filter((x) => x.ok).map((x) => x.action);
    }
    function acceptCall(spec, trust) {
      if (!trust || !trust.installed || (!trust.signed && !trust.consent)) return { ok: false, reason: trust && trust.installed ? "consent" : "untrusted" };
      const got = clean(spec && (spec.chatAction || spec));
      if (!got.ok) return got;
      const app = trust.app || [];
      if (app.length && got.action.open.path.join("/") !== app.join("/")) return { ok: false, reason: "app" };
      return got;
    }
    function visible(list, chat) {
      const where = chat === "group" ? "group" : "direct";
      const out = [];
      for (const a of list || []) {
        if (!a || !fits(a.scope || "both", where)) continue;
        out.push(a);
      }
      return out;
    }
    function merge(base, extra) {
      const seen = {};
      const out = [];
      for (const a of base || []) {
        if (!a || seen[a.id]) continue;
        seen[a.id] = 1;
        out.push(a);
      }
      for (const a of extra || []) {
        if (!a || seen[a.id] || RESERVED[a.id]) continue;
        seen[a.id] = 1;
        out.push(a);
      }
      return out;
    }
    function builtins() {
      return BUILTINS.map((a) => Object.assign({}, a));
    }
    return { builtins: builtins, acceptManifest: acceptManifest, acceptAll: acceptAll, acceptCall: acceptCall, visible: visible, merge: merge, fits: fits, RESERVED: RESERVED };
  }
  const rules = __chat_actions(), S = new WeakMap();
  const st = (k) => { let s = S.get(k); if (!s) S.set(k, (s = { extra: [], open: new Map(), cards: new Map() })); return s; };
  const say = (l) => { if (!l || typeof l !== "object") return String(l || ""); const c = L().Lang ? L().Lang.code() : "en"; return String(l[c] || l[c.toLowerCase()] || l[c.split("-")[0]] || l.en || Object.values(l)[0] || ""); };
  const signedOf = async (k, path) => { const i = await k.db.inspect(path).catch(() => null); return !!(i && ((i.own && i.own.hash) || (i.claims || []).some((c) => c && (c.hash || c.pub)))); };
  const target = (t) => { const o = obj(t); return PUB.test(String(o.pub || "")) ? { pub: o.pub, tid: str(o.tid, 128) } : o.gid ? { gid: str(o.gid, 80), name: str(o.name, 80), n: Number(o.n) || 0 } : null; };

  /** {chat: direct|group, apps?: only what programs add} → tiles, each with its label in my language. */
  async function list(k, p) {
    const o = obj(p), out = [];
    for (const r of (await k.listMenu().catch(() => [])) || []) {
      const meta = await k.db.meta(r.path).catch(() => null); if (!meta || !meta.chatAction) continue;
      out.push(...rules.acceptAll(meta, { signed: await signedOf(k, r.path), installed: true }));
    }
    const all = rules.merge(o.apps ? [] : rules.builtins(), out.concat(st(k).extra));
    return (o.chat ? rules.visible(all, o.chat) : all).map((a) => Object.assign({}, a, { label: say(a.label) }));
  }
  /** A program adding one while it runs. What it did not sign is asked about first. */
  async function register(k, p) {
    const spec = obj(p), raw = obj(spec.chatAction || spec), path = [].concat((Array.isArray(spec._by) && spec._by.length && !/worldtalk$/.test(key(spec._by)) ? spec._by : null) || spec.app || (raw.open && raw.open.path) || spec.path || []);
    const installed = ((await k.listMenu().catch(() => [])) || []).some((r) => key(r.path) === key(path)), meta = installed ? await k.db.meta(path).catch(() => null) : null, signed = installed && (await signedOf(k, path));
    const same = [].concat((meta && meta.chatAction) || []).some((m) => String(m.id) === String(raw.id) && String(m.scope || "") === String(raw.scope || m.scope || "")); let consent = false;
    if (installed && signed && !same) {
      if (!L().ui || typeof L().ui.choice !== "function") throw new Error("consent");
      const pick = await L().ui.choice("“" + ((meta && meta.name) || key(path)) + "” wants to add a chat action.", [{ id: "allow", label: "Allow" }, { id: "deny", label: "Don't allow" }]);
      consent = pick === "allow" || pick === 0;
    }
    const got = rules.acceptCall(raw, { installed, signed: signed && same, consent, app: path }); if (!got.ok) throw new Error(got.reason || "action");
    const s = st(k); s.extra = s.extra.filter((x) => x.id !== got.action.id).concat(got.action); if (k.emit) k.emit("action", { t: "list" });
    return { ok: true, id: got.action.id };
  }
  /** Open one for a conversation: the program gets { cmd, arg: { to, arg } }, and nothing else about me. */
  async function open(k, p) {
    const o = obj(p), to = target(o.to), hit = o.id ? (await list(k, {})).find((a) => a.id === o.id) : null, path = hit ? hit.open && hit.open.path : [].concat(o.path || []).map(String), cmd = hit ? hit.open && hit.open.cmd : str(o.cmd, 40);
    if (!path || path[0] !== "hub" || path.length < 2) throw new Error("no such action");
    if (to) st(k).open.set(key(path), { to, from: key(o._by || o.from), until: Date.now() + OPEN_MS });
    await k.call("shell.open", [path, { cmd: cmd || "", arg: Object.assign({}, to ? { to } : {}, o.arg !== undefined ? { arg: o.arg } : {}) }]);
    return { ok: true };
  }
  /** One card back into the conversation that opened it: {title, text?, cmd?, arg?}. */
  async function card(k, p) {
    const o = obj(p), at = [].concat(o._by || []), s = st(k), was = s.open.get(key(at)); if (!was || was.until < Date.now()) throw new Error("no conversation opened this");
    const body = { wt: "app", path: at, title: str(o.title, 80).trim(), text: str(o.text, 400).trim(), cmd: str(o.cmd, 40), arg: o.arg === undefined ? undefined : o.arg }; if (!body.title) throw new Error("a card needs a title"); if (JSON.stringify(body).length > 4096) throw new Error("card too large");
    const t = (e, a, b) => (L().Lang ? L().Lang.t(e, a, b) : e), whom = was.to.gid ? was.to.name || was.to.gid : was.to.tid || was.to.pub.slice(0, 8), meta = await k.db.meta(at).catch(() => null), nm = L().appLabel ? L().appLabel((meta && meta.name) || at[at.length - 1], at) : at[at.length - 1];
    const yes = L().ui && L().ui.confirm ? await L().ui.confirm([t("Send to", "送給", "发给") + " " + whom, body.title + (body.text ? "\n" + body.text : ""), t("Asked by", "提出者", "提出者") + " " + nm + " /" + key(at)].join("\n\n")) : false;
    if (!yes) return { ok: false };
    // Between two people it goes by itself; a group's own program knows its members, and takes it from here.
    if (was.to.pub) { await k.post(await k.trust.chatRoot(was.to.pub, was.to.tid), JSON.stringify(body), was.to.pub); return { ok: true }; }
    const id = Math.random().toString(36).slice(2, 12); s.cards.set(id, { to: was.to, from: was.from, body: JSON.stringify(body) }); if (s.cards.size > 20) s.cards.delete(s.cards.keys().next().value);
    if (k.emit) k.emit("action", { t: "card", id }); return { ok: true };
  }
  /** Only the program that opened it can take what came back. */
  function take(k, p) { const o = obj(p), s = st(k), c = s.cards.get(String(o.id || "")); if (!c || c.from !== key(o._by || o.from)) return null; s.cards.delete(String(o.id)); return { to: c.to, body: c.body }; }
  /** A card as someone else sent it: only the shape is trusted. */
  function readCard(w) { const o = obj(w), path = Array.isArray(o.path) ? o.path.map(String).slice(0, 8) : []; return o.wt === "app" && path[0] === "hub" && path.length > 1 && path.every((x) => x && x.length <= 80 && !/[\/\n]/.test(x)) && str(o.title, 80).trim() ? { path, title: str(o.title, 80), text: str(o.text, 400), cmd: str(o.cmd, 40), arg: o.arg } : null; }

  function mount(k) {
    k.svc("action", { list: (p) => list(k, p), register: (p) => register(k, p), open: (p) => open(k, p), card: (p) => card(k, p), take: (p) => take(k, p) }, {
      _hint: "what programs offer inside a conversation",
      list: { hint: "tiles for a conversation {chat: direct|group, apps?}", sig: "<json>", readOnly: true },
      register: { hint: "add one while running {id, label, icon, scope, open: {path, cmd}, app}", sig: "<json>" },
      open: { hint: "open one for a conversation {id | path, to: {tid,pub}|{gid,name}, cmd?, arg?}", sig: "<json>" },
      take: { hint: "for the program that opened it: a card waiting for its group {id}", sig: "<json>" },
      card: { hint: "send one card back to the conversation that opened this program; the person says yes first {title, text?, cmd?, arg?}", sig: "<json>" },
    });
  }
  window.LT = Object.assign(window.LT || {}, { Action: { mount, rules, readCard } });
  if (window.LT && LT.registerSource) LT.registerSource("core/action.js", __lt_core_action);
})();
