// foundation/groups.js — service groups for a node that runs the Foundation app.
// Roster tags are contact claims, so the subject receives them. The client ignores those claims as friend requests.
// The scheduler never rewrites path laws.
(function __lt_foundation_groups() {
  const ROLES = ["public", "kyc", "intake"];
  const RANK = { public: 1, kyc: 2, intake: 3 };
  const CFG_KEY = ["foundation", "config"];
  const ACT_KEY = ["activity", "foundation", "groups"];
  const INTAKE_FREQ = 30;
  const KYC_FREQ = 86400;
  const PUBLIC_FREQ = 604800;
  const TAG_RE = /^[a-z][a-z0-9-]{0,31}$/;
  const VOTER = "voter";

  function defaults() {
    return {
      enabled: false,
      live: 240,
      relay: false,
      maxSessions: 0,
      caps: { upBps: 0, downBps: 0 },
      storageQuota: 0,
      llm: "openrouter",
      autoPull: false,
      services: { signal: true, push: true, help: false, kyc: true, intake: true },
      groups: {
        public: { tag: "public", label: "Public", weight: 10, catalog: true },
        kyc: { tag: "kyc", label: "Voters", weight: 90 },
        intake: { tag: "intake", label: "Intake", weight: 90, boost: 4 },
      },
      desk: { public: "", kyc: "", intake: "" },
    };
  }

  function num(v, d, max) {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 0) return d;
    return max ? Math.min(max, n) : n;
  }

  function tagOk(s, fallback) {
    const t = String(s || "").trim().toLowerCase();
    return TAG_RE.test(t) ? t : fallback;
  }

  /** Next group to serve. One waiter takes the whole pipe (work-conserving). */
  function nextSlot(weights, demand, served) {
    const active = Object.keys(demand || {}).filter((g) => (demand[g] | 0) > 0);
    if (!active.length) return null;
    if (active.length === 1) return active[0];
    let best = active[0];
    let score = Infinity;
    for (const g of active) {
      const w = Math.max(1, weights[g] | 0);
      const s = (served[g] || 0) / w;
      if (s < score - 1e-12 || (Math.abs(s - score) <= 1e-12 && (weights[g] | 0) > (weights[best] | 0))) {
        score = s;
        best = g;
      }
    }
    return best;
  }

  function mount(k) {
    if (k.groups) return k.groups;
    const g = {
      k,
      _cfg: defaults(),
      _role: new Map(),
      _meta: new Map(),
      _history: [],
      _tickets: [],
      _intake: new Map(),
      _served: { public: 0, kyc: 0, intake: 0 },
      _up: { tokens: 0, ts: 0 },
      _down: { tokens: 0, ts: 0 },
      _stored: 0,
      _listeners: new Set(),
    };

    function roleId(name) {
      const s = String(name || "").trim().toLowerCase();
      if (ROLES.includes(s)) return s;
      for (const id of ROLES) if (g._cfg.groups[id].tag === s) return id;
      return "";
    }
    function tagOf(id) { return g._cfg.groups[id].tag; }
    function weights() {
      const w = {};
      for (const id of ROLES) {
        const row = g._cfg.groups[id];
        let n = Math.max(1, row.weight | 0);
        if (id === "intake" && intakeHot()) n *= Math.max(1, row.boost | 0);
        w[id] = n;
      }
      return w;
    }
    function intakeHot() {
      if (!g._cfg.services.intake) return false;
      if (g._intake.size) return true;
      for (const role of g._role.values()) if (role === "intake") return true;
      return false;
    }
    function enabled() { return !!g._cfg.enabled; }
    g.enabled = enabled;
    g.weights = weights;
    g.roleOf = (pub) => g._role.get(String(pub || "").toLowerCase()) || "public";

    function envEnable() {
      try {
        return typeof process !== "undefined" && !!process.env && String(process.env.FOUNDATION_ENABLE || "") === "1";
      } catch (_) { return false; }
    }
    async function load() {
      const cfg = await k.local.get(CFG_KEY).catch(() => null);
      const fresh = !(cfg && typeof cfg === "object");
      if (!fresh) {
        g._cfg = mergeCfg(defaults(), cfg);
      }
      const act = await k.local.get(ACT_KEY).catch(() => null);
      if (act && typeof act === "object") {
        g._history = Array.isArray(act.history) ? act.history : [];
        g._tickets = Array.isArray(act.tickets) ? act.tickets : [];
        g._stored = act.stored | 0;
        for (const row of act.meta || []) if (row && row.pub) g._meta.set(row.pub, row);
        for (const row of act.intake || []) if (row && row.pub && Array.isArray(row.path)) g._intake.set(row.pub, row.path);
      }
      await reindex();
      // First boot only. A saved config, including enabled:false, wins after that.
      if (fresh && envEnable()) {
        try { await apply({ enabled: true, by: "boot" }); }
        catch (_) {
          g._cfg.enabled = true;
          await k.local.set(CFG_KEY, g._cfg).catch(() => {});
        }
      }
    }
    function mergeCfg(base, patch) {
      const out = JSON.parse(JSON.stringify(base));
      if (!patch || typeof patch !== "object") return out;
      if (patch.enabled !== undefined) out.enabled = !!patch.enabled;
      if (patch.live !== undefined) out.live = num(patch.live, out.live, 100000);
      if (patch.relay !== undefined) out.relay = !!patch.relay;
      if (patch.maxSessions !== undefined) out.maxSessions = num(patch.maxSessions, 0, 10000);
      if (patch.storageQuota !== undefined) out.storageQuota = num(patch.storageQuota, 0);
      if (patch.llm !== undefined) out.llm = String(patch.llm || "openrouter").slice(0, 64) || "openrouter";
      if (patch.autoPull !== undefined) out.autoPull = !!patch.autoPull;
      if (patch.caps && typeof patch.caps === "object") {
        if (patch.caps.upBps !== undefined) out.caps.upBps = num(patch.caps.upBps, 0);
        if (patch.caps.downBps !== undefined) out.caps.downBps = num(patch.caps.downBps, 0);
      }
      if (patch.services && typeof patch.services === "object") {
        for (const key of Object.keys(out.services)) if (patch.services[key] !== undefined) out.services[key] = !!patch.services[key];
      }
      if (patch.desk && typeof patch.desk === "object") {
        for (const id of ROLES) if (patch.desk[id] !== undefined) out.desk[id] = String(patch.desk[id] || "").slice(0, 32);
      }
      if (patch.publicCatalog !== undefined) out.groups.public.catalog = !!patch.publicCatalog;
      const gw = patch.weights || {};
      const labels = patch.labels || {};
      const tags = patch.tags || {};
      for (const id of ROLES) {
        const row = patch.groups && patch.groups[id];
        if (gw[id] !== undefined) out.groups[id].weight = Math.max(1, num(gw[id], out.groups[id].weight, 100000));
        if (row && row.weight !== undefined) out.groups[id].weight = Math.max(1, num(row.weight, out.groups[id].weight, 100000));
        if (labels[id]) out.groups[id].label = String(labels[id]).slice(0, 40);
        if (row && row.label) out.groups[id].label = String(row.label).slice(0, 40);
        if (tags[id]) out.groups[id].tag = tagOk(tags[id], out.groups[id].tag);
        if (row && row.tag) out.groups[id].tag = tagOk(row.tag, out.groups[id].tag);
        if (id === "public" && row && row.catalog !== undefined) out.groups.public.catalog = !!row.catalog;
        if (id === "intake" && row && row.boost !== undefined) out.groups.intake.boost = Math.max(1, num(row.boost, 4, 100));
        if (id === "intake" && patch.intakeBoost !== undefined) out.groups.intake.boost = Math.max(1, num(patch.intakeBoost, 4, 100));
      }
      return out;
    }
    async function saveAct() {
      const doc = {
        meta: [...g._meta.values()],
        history: g._history.slice(-400),
        tickets: g._tickets.slice(-200),
        intake: [...g._intake.entries()].map(([pub, path]) => ({ pub, path })),
        stored: g._stored | 0,
      };
      let text = JSON.stringify(doc);
      const q = g._cfg.storageQuota | 0;
      if (q > 0 && text.length > q) {
        while (g._history.length > 1 && text.length > q) {
          g._history.shift();
          doc.history = g._history.slice(-400);
          text = JSON.stringify(doc);
        }
      }
      g._stored = text.length;
      doc.stored = g._stored;
      await k.local.set(ACT_KEY, doc);
    }
    async function audit(row) {
      g._history.push({
        at: Date.now(),
        who: String(row.by || "operator").slice(0, 80),
        what: String(row.what || "").slice(0, 40),
        pub: String(row.pub || ""),
        group: String(row.group || ""),
        why: String(row.why || "").slice(0, 200),
      });
      if (g._history.length > 400) g._history.splice(0, g._history.length - 400);
      await saveAct();
    }
    async function reindex() {
      g._role.clear();
      for (const id of ROLES) {
        const set = await k.trust.tagMembers(tagOf(id)).catch(() => null);
        if (!set) continue;
        for (const pub of set) {
          const cur = g._role.get(pub);
          if (!cur || RANK[id] > RANK[cur]) g._role.set(pub, id);
        }
      }
    }
    async function lawMatches(path, tag, spec) {
      const key = path.join("\n");
      const cat = await k.trust.tagCatalog();
      const row = cat.find((t) => t.tag === tag);
      const hit = row && row.laws.find((l) => l.path.join("\n") === key);
      if (!spec) return !hit;
      return !!(hit && hit.mode === spec.mode && hit.freq === spec.freq && hit.xfer === spec.xfer && hit.audit === "O");
    }
    async function putLaw(path, tag, spec) {
      if (await lawMatches(path, tag, spec)) return;
      if (!spec) await k.trust.setTagLaw(path, tag, null);
      else await k.trust.setTagLaw(path, tag, spec);
    }
    async function ensureLaws(prev) {
      const tags = new Set();
      for (const id of ROLES) {
        tags.add(g._cfg.groups[id].tag);
        if (prev && prev.groups) tags.add(prev.groups[id].tag);
      }
      if (!g._cfg.enabled) {
        for (const tag of tags) await putLaw(["hub"], tag, null);
        return;
      }
      if (prev) {
        for (const id of ROLES) {
          const old = prev.groups[id].tag;
          const neu = g._cfg.groups[id].tag;
          if (old === neu) continue;
          const members = await k.trust.tagMembers(old).catch(() => null);
          for (const pub of members || []) {
            const info = await k.trust.peerInfo(pub);
            await k.trust.untagUser(old, pub);
            if (info && info.traceid) await k.trust.tagUser(neu, pub, { traceid: info.traceid });
            g._role.set(pub, id);
          }
          await putLaw(["hub"], old, null);
        }
      }
      const pubTag = tagOf("public");
      if (g._cfg.groups.public.catalog) await putLaw(["hub"], pubTag, { mode: "S", freq: PUBLIC_FREQ, xfer: "L", audit: "O" });
      else await putLaw(["hub"], pubTag, null);
      const kycTag = tagOf("kyc");
      if (g._cfg.services.kyc) await putLaw(["hub"], kycTag, { mode: "R", freq: KYC_FREQ, xfer: "L", audit: "O" });
      else await putLaw(["hub"], kycTag, null);
      if (!g._cfg.services.intake) {
        for (const [pub, path] of [...g._intake]) await clearIntake(pub, path);
      }
    }
    async function clearIntake(pub, path) {
      const p = path || g._intake.get(pub);
      if (p) await putLaw(p, tagOf("intake"), null).catch(() => {});
      g._intake.delete(pub);
    }
    async function applyLive() {
      if (g._cfg.live != null) await k.setConfig({ live: g._cfg.live }).catch(() => {});
      await k.setConfig({ caps: { relay: { offer: !!g._cfg.relay } } }).catch(() => {});
      const cur = await k.call("svc.config").catch(() => ({})) || {};
      const signal = { enabled: !!g._cfg.services.signal };
      const push = { enabled: !!g._cfg.services.push };
      if (!cur.signal || !Array.isArray(cur.signal.path)) signal.path = ["hub", "engine", "port", "foundation", "signal"];
      if (!cur.push || !Array.isArray(cur.push.path)) push.path = ["hub", "engine", "port", "foundation", "push"];
      await k.call("svc.config", { signal, push }).catch(() => {});
      g._served = { public: 0, kyc: 0, intake: 0 };
    }

    async function assign(o) {
      const spec = o && typeof o === "object" ? o : {};
      const role = roleId(spec.group);
      if (!role) throw new Error("unknown group");
      if (role === "kyc" && !g._cfg.services.kyc) throw new Error("kyc is off");
      if (role === "intake" && !g._cfg.services.intake) throw new Error("intake is off");
      const pub = String(spec.pub || "").toLowerCase();
      const tid = String(spec.tid || spec.traceid || "");
      if (!/^[0-9a-f]{64}$/.test(pub) || !tid) throw new Error("assign needs pub and tid");
      const tags = await k.trust.tagsOf(pub);
      for (const id of ROLES) {
        if (id === role) continue;
        if (tags.includes(tagOf(id))) await k.trust.untagUser(tagOf(id), pub);
      }
      if (role !== "intake") await clearIntake(pub);
      await k.trust.tagUser(tagOf(role), pub, { traceid: tid });
      await setVoter(pub, tid, role === "kyc");
      g._role.set(pub, role);
      g._meta.set(pub, { pub, group: role, tag: tagOf(role), why: String(spec.why || ""), at: Date.now(), by: String(spec.by || "operator") });
      await audit({ what: "assign", group: role, pub, why: spec.why || "", by: spec.by });
      return { pub, group: role, tag: tagOf(role) };
    }
    async function remove(o) {
      const spec = o && typeof o === "object" ? o : {};
      const pub = String(spec.pub || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(pub)) throw new Error("remove needs pub");
      const tags = await k.trust.tagsOf(pub);
      let dropped = "";
      for (const id of ROLES) {
        if (!tags.includes(tagOf(id))) continue;
        await k.trust.untagUser(tagOf(id), pub);
        dropped = dropped || id;
      }
      await clearIntake(pub);
      await setVoter(pub, "", false);
      g._role.delete(pub);
      const prev = g._meta.get(pub);
      g._meta.delete(pub);
      await audit({ what: "revoke", group: (prev && prev.group) || dropped, pub, why: spec.why || "", by: spec.by });
      const open = g._tickets.find((t) => t.pub === pub && t.status === "open");
      if (open) open.status = "closed";
      await saveAct();
      return { pub, revoked: true };
    }
    async function setVoter(pub, tid, on) {
      const tags = await k.trust.tagsOf(pub);
      const has = tags.includes(VOTER);
      if (on && !has) {
        if (tid) await k.trust.tagUser(VOTER, pub, { traceid: tid });
      } else if (!on && has) {
        await k.trust.untagUser(VOTER, pub);
      }
    }
    async function noteContact(peer, why) {
      if (!enabled()) return { skipped: "off" };
      const pub = String(peer && peer.pub || "").toLowerCase();
      const tid = String(peer && (peer.traceid || peer.tid) || "");
      if (!/^[0-9a-f]{64}$/.test(pub) || pub === String(k.id.pubHex || "").toLowerCase() || !tid) return { skipped: "peer" };
      const tags = await k.trust.tagsOf(pub);
      const mine = new Set(ROLES.map(tagOf));
      if (tags.some((t) => mine.has(t))) {
        await reindex();
        return { kept: true };
      }
      return assign({ pub, tid, group: "public", why: why || "first contact", by: "node" });
    }
    async function list() {
      const w = weights();
      const out = [];
      for (const id of ROLES) {
        const set = await k.trust.tagMembers(tagOf(id)).catch(() => null);
        const row = g._cfg.groups[id];
        out.push({
          id, tag: row.tag, label: row.label, weight: w[id], baseWeight: row.weight | 0,
          members: set ? set.size : 0,
          catalog: id === "public" ? !!row.catalog : undefined,
          boost: id === "intake" ? (row.boost | 0) : undefined,
          active: id === "intake" ? intakeHot() : undefined,
        });
      }
      return out;
    }
    async function members(o) {
      const spec = o && typeof o === "object" ? o : {};
      const q = String(spec.q || spec.search || "").trim().toLowerCase();
      const want = spec.group ? [roleId(spec.group)].filter(Boolean) : ROLES.slice();
      const rows = [];
      for (const id of want) {
        const set = await k.trust.tagMembers(tagOf(id)).catch(() => null);
        for (const pub of set || []) {
          const info = await k.trust.peerInfo(pub);
          const meta = g._meta.get(pub) || {};
          const tid = (info && info.traceid) || "";
          if (q && !pub.includes(q) && !tid.toLowerCase().includes(q) && !String(meta.why || "").toLowerCase().includes(q)) continue;
          rows.push({
            pub, tid, group: id, tag: tagOf(id),
            why: meta.why || "", at: meta.at || 0, by: meta.by || "",
          });
        }
      }
      rows.sort((a, b) => (b.at - a.at) || a.pub.localeCompare(b.pub));
      return rows;
    }
    function history(o) {
      const spec = o && typeof o === "object" ? o : {};
      const pub = String(spec.pub || "").toLowerCase();
      const limit = Math.max(1, Math.min(400, num(spec.limit, 50, 400)));
      let rows = g._history.slice();
      if (pub) rows = rows.filter((r) => r.pub === pub);
      return rows.slice(-limit).reverse();
    }
    function viewCfg() {
      return JSON.parse(JSON.stringify(g._cfg));
    }
    async function apply(patch) {
      const prev = JSON.parse(JSON.stringify(g._cfg));
      g._cfg = mergeCfg(g._cfg, patch || {});
      await k.local.set(CFG_KEY, g._cfg);
      await ensureLaws(prev);
      await applyLive();
      await audit({ what: "config", why: g._cfg.enabled ? "on" : "off", by: (patch && patch.by) || "operator" });
      return viewCfg();
    }

    function onChat(fn) {
      g._listeners.add(fn);
      return () => g._listeners.delete(fn);
    }
    /** Only a 1:1 message its author wrote to this node: profile/<tid>/<author>/to/<myTid>/<me>/<msg>. */
    function directChat(claim, id) {
      if (!claim || !claim.path) return false;
      const who = id || k.id || {};
      const segs = Array.isArray(claim.path) ? claim.path.map(String) : String(claim.path).split("\n");
      const me = String(who.pubHex || "").toLowerCase();
      const myTid = String(who.traceid || "");
      const to = (window.LT && window.LT.TO_SEG) || "to";
      return segs.length === 7 && segs[0] === "profile" && segs[2] === String(claim.pub || "").toLowerCase()
        && segs[3] === to && segs[4] === myTid && segs[5] === me && !!myTid;
    }
    async function chatIn(ev) {
      const spec = ev && typeof ev === "object" ? ev : {};
      const pub = String(spec.from && spec.from.pub || spec.from || spec.pub || "").toLowerCase();
      const tid = String(spec.from && spec.from.tid || spec.tid || spec.traceid || "");
      if (!/^[0-9a-f]{64}$/.test(pub)) throw new Error("chat.in needs from");
      if (!enabled()) return { queued: false, group: "" };
      if (tid) await noteContact({ pub, traceid: tid }, "chat");
      await reindex();
      const group = g._role.get(pub) || "public";
      const text = String(spec.text || "");
      const attachments = Array.isArray(spec.attachments) ? spec.attachments : [];
      if (!g._cfg.services.help) {
        const event = { from: { pub, tid }, group, text, attachments, ticket: "" };
        k.emit("foundation.chat.in", event);
        for (const fn of g._listeners) { try { fn(event); } catch (_) {} }
        return { queued: false, group, delivered: true };
      }
      let ticket = g._tickets.find((t) => t.pub === pub && t.status === "open");
      if (!ticket) {
        ticket = {
          id: "t" + Date.now().toString(36) + g._tickets.length.toString(36),
          pub, tid, group, text, attachments,
          at: Date.now(), status: "open", messages: [{ text, attachments, at: Date.now() }],
        };
        g._tickets.push(ticket);
      } else {
        ticket.group = group;
        ticket.tid = tid || ticket.tid;
        ticket.text = text;
        ticket.attachments = attachments;
        ticket.messages.push({ text, attachments, at: Date.now() });
      }
      await saveAct();
      const event = { from: { pub, tid: ticket.tid }, group, text, attachments, ticket: ticket.id };
      k.emit("foundation.chat.in", event);
      for (const fn of g._listeners) { try { fn(event); } catch (_) {} }
      return { queued: true, ticket: ticket.id, group };
    }
    function queue() {
      const open = g._tickets.filter((t) => t.status === "open").sort((a, b) => a.at - b.at);
      return {
        tickets: open.map((t) => ({
          id: t.id, from: t.pub, tid: t.tid, group: t.group, text: t.text,
          attachments: t.attachments || [], at: t.at, messages: t.messages.length,
        })),
        desk: Object.assign({}, g._cfg.desk),
      };
    }
    async function agents() {
      const packages = await k.call("mi.packages").catch(() => []);
      const installed = await k.call("mi.list").catch(() => []);
      return { packages, installed, desk: Object.assign({}, g._cfg.desk), llm: g._cfg.llm };
    }
    async function reply(o) {
      const spec = o && typeof o === "object" ? o : {};
      const pub = String(spec.pub || spec.from || "").toLowerCase();
      const tid = String(spec.tid || "");
      const text = String(spec.text || "");
      if (!text) throw new Error("reply needs text");
      const root = await k.trust.chatRoot(pub, tid);
      const live = k.p2p && k.p2p.byPub && k.p2p.byPub.get(pub);
      let sent;
      if (live && live.authed) sent = await k.post(root, text, { pub, tid });
      else {
        const U = window.LT.U;
        const msgId = String(U.now()).padStart(14, "0") + "-" + U.uid();
        await k.db.writeJSON([...root, msgId], { from: k.id.traceid, text, ts: U.now() });
        sent = { msgId, delivered: false };
      }
      const ticket = g._tickets.find((t) => t.pub === pub && t.status === "open");
      if (ticket) ticket.messages.push({ text, attachments: [], at: Date.now(), out: true });
      await saveAct();
      return sent;
    }
    async function openIntake(o) {
      if (!g._cfg.services.intake) throw new Error("intake is off");
      const spec = o && typeof o === "object" ? o : {};
      const path = Array.isArray(spec.path) ? spec.path.map(String).filter(Boolean) : String(spec.path || "").split(/[\n/]/).filter(Boolean);
      if (path[0] !== "hub" || path.length < 2) throw new Error("intake path must be a /hub subtree");
      const row = await assign({ pub: spec.pub, tid: spec.tid || spec.traceid, group: "intake", why: spec.why || "intake", by: spec.by || "intake" });
      await putLaw(path, tagOf("intake"), { mode: "R", freq: INTAKE_FREQ, xfer: "D", audit: "O" });
      g._intake.set(row.pub, path);
      await saveAct();
      await audit({ what: "intake", group: "intake", pub: row.pub, why: path.join("/"), by: spec.by || "intake" });
      return { pub: row.pub, path };
    }

    g.noteContact = noteContact;
    g.assign = assign;
    g.remove = remove;
    g.chatIn = chatIn;
    g.onChat = onChat;
    g.admit = (peerPub) => {
      const q = (k.port && k.port._sendQ) || [];
      const queued = new Set();
      const pub = String(peerPub || "").toLowerCase();
      for (const it of q) {
        if (!it || typeof it !== "object" || !it.pub || it.pub === pub) continue;
        queued.add(g.roleOf(it.pub));
      }
      if (!queued.size) return true;
      const role = g.roleOf(pub);
      const demand = { [role]: 1 };
      for (const r of queued) demand[r] = (demand[r] || 0) + 1;
      const served = Object.assign({}, g._served);
      served[role] = Math.max(0, (served[role] || 0) - 1);
      return nextSlot(weights(), demand, served) === role;
    };
    g.takeSend = (queue) => {
      const demand = {};
      for (const it of queue) {
        if (!it || typeof it !== "object" || !it.fn) continue;
        const role = g.roleOf(it.pub);
        demand[role] = (demand[role] || 0) + 1;
      }
      const role = nextSlot(weights(), demand, g._served);
      if (!role) return null;
      const i = queue.findIndex((it) => it && it.fn && g.roleOf(it.pub) === role);
      if (i < 0) return null;
      const [item] = queue.splice(i, 1);
      g._served[role] = (g._served[role] || 0) + 1;
      return item;
    };
    g.pickPeer = (pubs) => {
      const demand = {};
      for (const p of pubs) demand[g.roleOf(p)] = (demand[g.roleOf(p)] || 0) + 1;
      const role = nextSlot(weights(), demand, g._served);
      if (!role) return pubs[0];
      g._served[role] = (g._served[role] || 0) + 1;
      return pubs.find((p) => g.roleOf(p) === role) || pubs[0];
    };
    g.liveAdvertised = (pub, base) => {
      const role = g.roleOf(pub);
      const w = weights();
      const pubW = Math.max(1, w.public || 10);
      const n = Math.max(0, Math.floor(Number(base) || 0));
      if (role === "public") return n;
      return Math.min(100000, Math.max(0, Math.round(n * (w[role] || pubW) / pubW)));
    };
    g.liveSendRate = (pub, base) => {
      const n = Math.max(0, Math.floor(Number(base) || 0));
      const mine = g.liveAdvertised(pub, n);
      const roles = new Set();
      if (k.p2p && k.p2p.byPub) {
        for (const p of k.p2p.byPub.values()) if (p && p.authed && p.pub) roles.add(g.roleOf(p.pub));
      }
      if (roles.size <= 1) {
        const w = weights();
        const pubW = Math.max(1, w.public || 10);
        const total = Object.values(w).reduce((a, b) => a + b, 0);
        return Math.max(mine, Math.round(n * total / pubW));
      }
      return mine;
    };
    g.maxSessions = () => g._cfg.maxSessions | 0;
    g.allowBytes = (dir, n) => {
      const cap = dir === "up" ? (g._cfg.caps.upBps | 0) : (g._cfg.caps.downBps | 0);
      if (!cap || !n) return true;
      const b = dir === "up" ? g._up : g._down;
      const now = Date.now();
      if (!b.ts) { b.ts = now; b.tokens = cap; }
      b.tokens = Math.min(cap, b.tokens + cap * (now - b.ts) / 1000);
      b.ts = now;
      if (b.tokens < n) return false;
      b.tokens -= n;
      return true;
    };
    g.allowStore = (n) => {
      const q = g._cfg.storageQuota | 0;
      if (!q) return true;
      if ((g._stored | 0) + (n | 0) > q) return false;
      g._stored += n | 0;
      return true;
    };
    g.snapshot = () => ({ served: Object.assign({}, g._served), weights: weights(), enabled: enabled() });

    const api = {
      "groups.list": () => list(),
      "groups.members": (o) => members(o),
      "groups.assign": (o) => assign(o),
      "groups.remove": (o) => remove(o),
      "groups.history": (o) => history(o),
      "groups.get": () => viewCfg(),
      "groups.apply": (o) => apply(o),
      "help.queue": () => queue(),
      "help.agents": () => agents(),
      "help.chatIn": (o) => chatIn(o),
      "help.reply": (o) => reply(o),
      "help.setGroup": (o) => assign(o),
      "help.openIntake": (o) => openIntake(o),
      "help.assign": async (o) => {
        const spec = o && typeof o === "object" ? o : {};
        const role = roleId(spec.group);
        if (!role) throw new Error("unknown group");
        g._cfg.desk[role] = String(spec.agent || "").slice(0, 32);
        await k.local.set(CFG_KEY, g._cfg);
        await audit({ what: "desk", group: role, why: g._cfg.desk[role], by: spec.by });
        return Object.assign({}, g._cfg.desk);
      },
    };
    const RPC_OK = new Set([
      "foundation.groups.list", "foundation.groups.members", "foundation.groups.assign",
      "foundation.groups.remove", "foundation.groups.history", "foundation.groups.get", "foundation.groups.apply",
      "foundation.help.queue", "foundation.help.agents", "foundation.help.assign",
      "foundation.desk.sessions", "foundation.desk.session", "foundation.desk.intake", "foundation.desk.intakeDiff",
      "foundation.desk.config", "foundation.desk.approve", "foundation.desk.deny",
      "foundation.desk.revokeEndorse",
      "foundation.procedures.list", "foundation.procedures.install", "foundation.procedures.active",
      "foundation.procedures.endorse", "foundation.procedures.config", "foundation.procedures.queue",
      "foundation.procedures.session", "foundation.procedures.approve", "foundation.procedures.deny",
      "svc.status", "svc.config", "svc.start", "svc.stop", "svc.log",
    ]);
    async function svcHost() {
      const n = window.EUSNative;
      if (!n || typeof n.invoke !== "function") return false;
      const info = await n.invoke("info").catch(() => null);
      return !!(info && Array.isArray(info.capabilities) && info.capabilities.includes("svc"));
    }
    function rpcReply(peer, id, body) {
      if (!peer || typeof peer.send !== "function" || !id) return;
      try { peer.send(Object.assign({ t: "foundation.rpc", id, reply: true }, body)); } catch (_) {}
    }
    k.frames.on("foundation", (peer, h) => {
      if (!h || h.t !== "foundation.rpc" || h.reply) return;
      const op = String(h.op || "");
      const dev = String(h.dev || "").slice(0, 16);
      const pub = peer && peer.pub ? String(peer.pub).toLowerCase() : "";
      (async () => {
        const same = window.LT.Devices && LT.Devices.verifySame && LT.Devices.verifySame(k, peer, dev);
        if (!same || !RPC_OK.has(op)) {
          await audit({ what: "rpc", why: "rejected " + op.slice(0, 60), by: dev || "?", pub });
          rpcReply(peer, h.id, { ok: false, error: same ? "unknown op" : "not a device of this identity" });
          return;
        }
        if (op.startsWith("svc.") && !(await svcHost())) {
          await audit({ what: "rpc", why: "rejected " + op, by: dev, pub });
          rpcReply(peer, h.id, { ok: false, error: "needs a service host" });
          return;
        }
        await audit({ what: "rpc", why: op, by: dev, pub });
        try {
          const result = await k.call(op, h.args == null ? undefined : h.args);
          rpcReply(peer, h.id, { ok: true, result: result === undefined ? null : result });
        } catch (e) {
          rpcReply(peer, h.id, { ok: false, error: String(e && e.message || e).slice(0, 200) });
        }
      })().catch(() => {});
    });

    k.svc("foundation", api, {
      _hint: "service groups on this node",
      "groups.list": { hint: "groups, weights, member counts", sig: "", readOnly: true },
      "groups.members": { hint: "members {group?, q?}", sig: "<json>", readOnly: true },
      "groups.assign": { hint: "move a peer into a group {pub, tid, group, why?}", sig: "<json>" },
      "groups.remove": { hint: "revoke group tags {pub, why?}", sig: "<json>" },
      "groups.history": { hint: "audit {pub?, limit?}", sig: "<json>", readOnly: true },
      "groups.get": { hint: "private resource config", sig: "", readOnly: true },
      "groups.apply": { hint: "apply resource config live", sig: "<json>" },
      "help.queue": { hint: "open tickets, one per person, arrival order", sig: "", readOnly: true },
      "help.agents": { hint: "packages, installed agents, desk assignment", sig: "", readOnly: true },
      "help.chatIn": { hint: "enqueue {from, tid?, text, attachments?}", sig: "<json>" },
      "help.reply": { hint: "reply {pub, tid, text}", sig: "<json>" },
      "help.setGroup": { hint: "same as groups.assign", sig: "<json>" },
      "help.openIntake": { hint: "pull one /hub subtree {pub, tid, path, why?}", sig: "<json>" },
      "help.assign": { hint: "desk agent for a group {group, agent}", sig: "<json>" },
    });

    const prevPeer = k.p2p && k.p2p.onPeer;
    if (k.p2p) k.p2p.onPeer = (peer) => {
      try { if (prevPeer) prevPeer(peer); } catch (_) {}
      noteContact(peer, "first contact").catch(() => {});
    };
    const CT = window.LT && LT.ChatTakeover;
    if (CT && typeof CT.route === "function" && !CT._eusDirect) {
      const orig = CT.route.bind(CT);
      CT.route = function (kernel, ev) {
        if (!directChat(ev && ev.claim, kernel && kernel.id)) return { delivered: false, reason: "direct", appId: CT.current() };
        return orig(kernel, ev);
      };
      CT._eusDirect = true;
    }
    k.on("post", (ev) => {
      if (CT && typeof CT.current === "function" && CT.current()) return;
      if (!enabled() || !directChat(ev && ev.claim)) return;
      const peer = ev && ev.peer;
      const msg = (ev && ev.msg) || {};
      const text = String(msg.text || "");
      const attachments = msg.attachments || msg.media || [];
      if (!text && !(attachments && attachments.length)) {
        if (peer) noteContact(peer, "chat").catch(() => {});
        return;
      }
      chatIn({
        from: peer && peer.pub,
        tid: (peer && (peer.traceid || peer.tid)) || "",
        text, attachments,
      }).catch(() => {});
    });

    k.groups = g;
    g.ready = load().then(() => pinDashboard(k).catch(() => null));
    return g;
  }

  async function pinDashboard(k) {
    if (!k || typeof k.install !== "function") return null;
    const path = ["hub", "engine", "port", "foundation"];
    const row = typeof k._installRow === "function" ? k._installRow(path) : null;
    if (row) return row;
    return k.install({
      name: "Foundation",
      path,
      shelf: (window.LT && window.LT.BASE_APP_SHELF) ? window.LT.BASE_APP_SHELF.slice() : ["Engine & SYS tool"],
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Groups: { mount, nextSlot, pinDashboard, ROLES, INTAKE_FREQ, KYC_FREQ, PUBLIC_FREQ },
  });
  if (window.LT && LT.registerSource) LT.registerSource("foundation/groups.js", __lt_foundation_groups);
})();
