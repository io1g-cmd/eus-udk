// Foundation Desk. mi4 and the Foundation app share this queue.
// One ticket at a time, in arrival order. KYC and intake go to their engines.
// The AES key stays in the node private config. svc.file holds only ciphertext.
(function __lt_foundation_desk() {
  const VISION_MODEL = "openrouter/free";
  const VISION_FALLBACK = "google/gemma-4-31b-it:free";
  const FILE = "desk/state.enc";
  const HELP = [
    "You are the Foundation help desk.",
    "Use short, plain sentences. Be polite and patient. Many people you help are older.",
    "Answer the question they asked. Do not invent an identity result or a store decision.",
    "Never ask for a password or a secret key.",
  ].join("\n");
  const MENU = {
    wt: "menu",
    items: [
      { label: "Verify my identity", send: "Verify my identity" },
      { label: "Submit a program", send: "Submit a program" },
    ],
  };

  function engine(name, rel) {
    const host = typeof window !== "undefined" ? window : globalThis;
    if (host.LT && host.LT[name]) return host.LT[name];
    if (typeof require === "function") return require(rel);
    throw new Error(name + " missing");
  }

  async function create(opts) {
    const o = opts || {};
    const now = typeof o.now === "function" ? o.now : () => Date.now();
    const files = o.files || memoryFiles();
    const key = await aesKey(o);
    let visionModel = VISION_MODEL;
    let visionFallback = VISION_FALLBACK;
    let retentionDays = 90;
    let kycCopy = null;
    let intakeCopy = null;
    const menuAt = {};
    const pendingForms = new Map();
    const outbox = [];
    const PHOTO_OUTSIDE = "To verify your identity, tap Verify in the menu — photos sent in chat are not used.";
    function markForm(pub, id) {
      const p = String(pub || "").toLowerCase();
      if (!p || !id) return;
      let set = pendingForms.get(p);
      if (!set) { set = new Set(); pendingForms.set(p, set); }
      set.add(String(id));
    }
    function clearForm(pub, id) {
      const p = String(pub || "").toLowerCase();
      const set = pendingForms.get(p);
      if (!set) return;
      set.delete(String(id));
      if (!set.size) pendingForms.delete(p);
    }
    function formPending(pub) {
      const set = pendingForms.get(String(pub || "").toLowerCase());
      return !!(set && set.size);
    }
    async function reply(pub, tid, payload) {
      if (payload && typeof payload === "object" && payload.wt === "form") markForm(pub, payload.id);
      const text = typeof payload === "string" ? payload : JSON.stringify(payload);
      outbox.push({ pub, tid, text, at: Number(now()) });
      if (outbox.length > 80) outbox.splice(0, outbox.length - 80);
      if (o.groups && o.groups.reply) await o.groups.reply({ pub, tid, text });
      return payload;
    }
    async function want(name) {
      if (o[name] === true) return true;
      if (o[name] === false) return false;
      if (typeof o.flags === "function") return !!(await o.flags(name));
      return false;
    }
    const intake = engine("IntakeEngine", "./intake/engine.js").create({
      now, limits: o.limits, reply,
      autoPull: () => want("autoPull"),
      llm: (req) => llm(req),
      role: (pub) => (o.role ? o.role(pub) : (o.groups && o.groups.role ? o.groups.role(pub) : "public")),
      openIntake: (spec) => (o.groups && o.groups.openIntake ? o.groups.openIntake(spec) : null),
      assign: (spec) => (o.groups && o.groups.assign ? o.groups.assign(spec) : null),
      endorse: (path) => (o.endorse ? o.endorse(path) : null),
      unendorse: (path) => (o.unendorse ? o.unendorse(path) : null),
      scan: o.scan,
      copy: () => intakeCopy,
    });
    async function llm(req) {
      if (o.llm) return o.llm(req);
      throw new Error("no model");
    }
    async function persist() {
      const body = await encrypt(key, {
        v: 1,
        visionModel, visionFallback, retentionDays, menuAt, kycCopy, intakeCopy,
        intake: intake.snapshot(),
      });
      await files.write(FILE, body);
    }
    const raw = await files.read(FILE);
    if (raw) {
      const data = await decrypt(key, raw);
      if (data.intake) intake.restore(data.intake);
      if (data.visionModel) visionModel = String(data.visionModel);
      if (data.visionFallback) visionFallback = String(data.visionFallback);
      if (data.retentionDays) retentionDays = Number(data.retentionDays) || 90;
      if (data.menuAt) Object.assign(menuAt, data.menuAt);
      if (data.kycCopy) kycCopy = data.kycCopy;
      if (data.intakeCopy) intakeCopy = data.intakeCopy;
    }
    let tail = Promise.resolve();
    function enqueue(ev) {
      const job = tail.then(() => handle(ev));
      tail = job.then(() => {}, () => {});
      return job;
    }
    function fileWt(wt) {
      return !!(wt && (wt.wt === "file" || wt.wt === "photo" || wt.wt === "image"));
    }
    function engineWt(wt) {
      if (!wt) return false;
      return wt.wt === "kyc.start" || wt.wt === "kyc.submit" || wt.wt === "intake.ask" || wt.wt === "intake.oath";
    }
    async function handle(ev) {
      await intake.sweep();
      const text = String(ev && ev.text || "");
      const wt = parseWt(text);
      const pub = pubOf(ev);
      const tid = tidOf(ev);
      if (o.live && await o.live.handles(pub, wt, text)) {
        if (wt && wt.wt === "form.reply") clearForm(pub, wt.id);
        await o.live.ingest(ev, wt);
        await persist();
        return;
      }
      if (wt && (wt.wt === "form.progress" || wt.wt === "form.close" || wt.wt === "form.remind")) {
        await persist();
        return;
      }
      if (wt && wt.wt === "form.reply") {
        clearForm(pub, wt.id);
        const id = String(wt.id || "");
        if (id.indexOf("intake-") === 0) await intake.handleReply(ev, wt);
        await persist();
        return;
      }
      if (fileWt(wt)) {
        if (!formPending(pub)) await reply(pub, tid, PHOTO_OUTSIDE);
        await persist();
        return;
      }
      if (formPending(pub) && !engineWt(wt)) {
        await persist();
        return;
      }
      if (!wt) await help(ev, text);
      else if (wt.wt === "kyc.start" || wt.wt === "kyc.submit") {
        await persist();
        return;
      } else if (wt.wt === "intake.ask") await intake.offer(ev);
      else if (wt.wt === "intake.oath") await intake.handle(ev, wt);
      else await help(ev, text);
      await persist();
    }
    async function help(ev, text) {
      const pub = pubOf(ev);
      const tid = tidOf(ev);
      if (!(await want("chat"))) return;
      const fresh = !menuAt[pub] || Number(now()) - menuAt[pub] > 86400000;
      if (fresh) {
        menuAt[pub] = Number(now());
        await reply(pub, tid, MENU);
      }
      const canned = "I can help with that. You can also verify your identity, or submit a program, from the menu.";
      await reply(pub, tid, canned);
      // The model call stays off this queue. A slow provider must not hold up the menu or KYC.
      llm({
        kind: "help",
        q: text,
        messages: [
          { role: "system", content: HELP },
          { role: "user", content: text || "Hello" },
        ],
      }).then((out) => {
        const line = out && String(out.text || "").trim();
        if (!line || line === canned) return null;
        return reply(pub, tid, line);
      }).catch((e) => {
        const msg = String(e && e.message || e);
        if (!/prohibited|terms of service|\b403\b/i.test(msg)) return null;
        return reply(pub, tid, "I cannot answer that. Please ask it another way, or use the menu.");
      }).catch(() => {});
    }
    async function liveCall(name, spec) {
      const fn = o.live && o.live[name];
      if (typeof fn !== "function") return name === "list" ? [] : null;
      return fn(spec);
    }
    async function tick() {
      await intake.sweep();
      await tail;
      await persist();
      return { ok: true };
    }
    const api = {
      ingest: enqueue,
      tick,
      sessions: (spec) => liveCall("list", spec),
      session: (spec) => liveCall("session", spec),
      approve: async (spec) => { const row = await liveCall("approve", spec); await persist(); return row; },
      deny: async (spec) => { const row = await liveCall("deny", spec); await persist(); return row; },
      intake: (spec) => intake.list(spec),
      intakeDiff: (spec) => intake.diff(spec),
      revokeEndorse: async (spec) => { const row = await intake.revokeEndorse(spec); await persist(); return row; },
      receive: async (spec) => { const row = await intake.receive(spec); await persist(); return row; },
      approveSubmission: async (spec) => { const row = await intake.approve(spec); await persist(); return row; },
      outbox: () => outbox.slice(),
      async config(spec) {
        if (spec && spec.visionModel) visionModel = String(spec.visionModel).slice(0, 80) || VISION_MODEL;
        if (spec && spec.visionFallback) visionFallback = String(spec.visionFallback).slice(0, 80) || VISION_FALLBACK;
        if (spec && spec.retentionDays != null) retentionDays = Math.max(1, Math.min(3650, Number(spec.retentionDays) || 90));
        if (spec && spec.kycCopy && typeof spec.kycCopy === "object") kycCopy = clipCopy(spec.kycCopy);
        if (spec && spec.intakeCopy && typeof spec.intakeCopy === "object") intakeCopy = clipCopy(spec.intakeCopy);
        if (spec && (spec.visionModel || spec.visionFallback || spec.retentionDays != null || spec.kycCopy || spec.intakeCopy)) await persist();
        return { visionModel, visionFallback, retentionDays, kycCopy, intakeCopy };
      },
    };
    await persist();
    return api;
  }

  function mount(k) {
    let desk = null;
    const ready = create({
      now: () => Date.now(),
      kyc: (typeof window !== "undefined" && window.LT && window.LT.KycId) || null,
      files: hostFiles(k),
      private: {
        get: (name) => k.local.get(["foundation", "desk", name]),
        set: (name, value) => k.local.set(["foundation", "desk", name], value),
      },
      groups: {
        reply: (spec) => k.call("foundation.help.reply", spec),
        assign: (spec) => k.call("foundation.groups.assign", spec),
        remove: (spec) => k.call("foundation.groups.remove", spec),
        openIntake: (spec) => k.call("foundation.help.openIntake", spec),
        role: async (pub) => {
          const rows = await k.call("foundation.groups.members");
          const hit = (rows || []).find((row) => row.pub === pub);
          return hit ? hit.group : "public";
        },
      },
      role: async (pub) => {
        const rows = await k.call("foundation.groups.members");
        const hit = (rows || []).find((row) => row.pub === pub);
        return hit ? hit.group : "public";
      },
      live: (typeof window !== "undefined" && window.LT && window.LT.Procedures && window.LT.Procedures.handler)
        ? window.LT.Procedures.handler(k) : null,
      flags: async (name) => {
        const cfg = await k.call("foundation.groups.get").catch(() => null);
        if (!cfg) return false;
        if (name === "chat") return !!(cfg.services && cfg.services.help);
        if (name === "autoPull") return !!cfg.autoPull;
        return false;
      },
      endorse: async (path) => {
        const v = await k.db.verdict(path);
        if (!v || !v.hash) throw new Error("nothing to endorse");
        await k.db.endorse(path, v.hash, v.meta || "");
        return { hash: v.hash };
      },
      unendorse: (path) => k.db.remove(path),
      llm: async (req) => {
        // Free-only router that also reads images; the paid auto-router was slow and refused plain help questions.
        const model = (req && req.model) || VISION_MODEL;
        const kind = String(req && req.kind || "help").slice(0, 16);
        let last = "empty";
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const out = await k.call("mi.prompt", { messages: req.messages, model });
            const text = out && out.text || "";
            if (text) return { text };
            last = "empty";
          } catch (e) {
            last = String(e && e.message || e).replace(/sk-[A-Za-z0-9_-]+/g, "[key]").replace(/Bearer\s+\S+/gi, "Bearer [key]").slice(0, 180);
          }
          if (/prohibited|terms of service|\b403\b/i.test(last)) break;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
        }
        try {
          const n = window.EUSNative;
          if (n && n.invoke) n.invoke("svc.log", { svc: "foundation", line: "model " + kind + " " + last }).catch(() => {});
        } catch (_) {}
        throw new Error(last || "model");
      },
      sync: kernelSync(k),
      scan: (path, pub) => scanTree(k, path, pub),
    }).then((d) => {
      desk = d;
      const timer = setInterval(() => { if (on()) d.tick().catch(() => {}); }, 4000);
      if (timer.unref) timer.unref();
      return d;
    });
    // Only a node whose operator turned the Foundation app on answers anyone.
    const on = () => !!(k.groups && k.groups.enabled && k.groups.enabled());
    const call = (name) => async (spec) => {
      const d = desk || await ready;
      const fn = d[name];
      if (typeof fn !== "function") throw new Error("unknown desk method");
      return fn(spec);
    };
    k.on("foundation.chat.in", (ev) => { if (on()) ready.then((d) => d.ingest(ev)).catch(() => {}); });
    const prev = k._svc.get("foundation") || {};
    const api = Object.assign({}, prev, {
      "desk.tick": call("tick"),
      "desk.sessions": call("sessions"),
      "desk.session": call("session"),
      "desk.approve": call("approve"),
      "desk.deny": call("deny"),
      "desk.intake": call("intake"),
      "desk.intakeDiff": call("intakeDiff"),
      "desk.revokeEndorse": call("revokeEndorse"),
      "desk.receive": call("receive"),
      "desk.config": call("config"),
      "desk.outbox": call("outbox"),
      "desk.ensureAgent": () => ensureAgent(k),
      "desk.approveSubmission": call("approveSubmission"),
    });
    const CT = window.LT && LT.ChatTakeover;
    if (CT) {
      CT.register("foundation.desk", async (msg) => {
        const cfg = await k.call("foundation.groups.get").catch(() => null);
        if (!cfg || !cfg.enabled) return { skipped: true };
        const from = msg && msg.from || {};
        return k.call("foundation.help.chatIn", {
          from: from.pub, tid: from.tid, text: msg && msg.text || "", attachments: (msg && msg.attachments) || [],
        });
      }, k);
    }
    k.svc("foundation", api, {
      "desk.tick": { hint: "sweep intake clocks", sig: "" },
      "desk.sessions": { hint: "procedure sessions {status?}", sig: "<json>", readOnly: true },
      "desk.session": { hint: "one procedure session, without picture bytes {id}", sig: "<json>", readOnly: true },
      "desk.approve": { hint: "approve a review {id}", sig: "<json>" },
      "desk.deny": { hint: "deny a review {id}", sig: "<json>" },
      "desk.intake": { hint: "intake queue", sig: "<json>", readOnly: true },
      "desk.intakeDiff": { hint: "changed parts {id}", sig: "<json>", readOnly: true },
      "desk.revokeEndorse": { hint: "drop this node's endorsement {id}", sig: "<json>" },
      "desk.receive": { hint: "bytes received for an intake {id, bytes}", sig: "<json>" },
      "desk.config": { hint: "vision model, fallback, evidence retention, and form copy", sig: "<json>" },
      "desk.outbox": { hint: "recent desk replies", sig: "", readOnly: true },
      "desk.ensureAgent": { hint: "install mi4 once and assign public and kyc", sig: "" },
    });
    return { ready };
  }

  function segsOf(path) {
    if (Array.isArray(path)) return path.map(String).filter(Boolean);
    return String(path || "").split(/[\n/]/).filter(Boolean);
  }
  function kernelSync(k) {
    return {
      async need(path) { await k.call("net.need", [segsOf(path)]); },
      async claims(path) { return k.ledger.at(segsOf(path)); },
      async has(hash) { return !!(hash && await k.blobs.has(hash)); },
      async bytes(path, claim) {
        if (claim && claim.hash && await k.blobs.has(claim.hash)) {
          const raw = await k.blobs.get(claim.hash);
          if (raw != null) return raw;
        }
        const via = await k.db.resolve(segsOf(path));
        return via == null ? null : via;
      },
    };
  }
  async function scanTree(k, path, pub) {
    const prefix = k.ledger.constructor.pathKey(segsOf(path));
    const want = String(pub || "").toLowerCase();
    const by = new Map();
    await k.ledger.each(segsOf(path), (c) => {
      const p = String(c.path || "");
      if (p !== prefix && !p.startsWith(prefix + "\n")) return;
      if (!c.hash) return;
      const mine = want && String(c.pub || "").toLowerCase() === want;
      if (!by.has(p) || mine) by.set(p, c);
    });
    let claimed = 0;
    let received = 0;
    for (const c of by.values()) {
      let size = 0;
      if (c.meta && await k.blobs.has(c.meta)) {
        const meta = await k.blobs.getJSON(c.meta).catch(() => null);
        size = Number(meta && meta.size) || 0;
      }
      claimed += size;
      if (c.hash && await k.blobs.has(c.hash)) received += size;
    }
    return { claimed, received, files: by.size };
  }
  async function ensureAgent(k) {
    const cfg = await k.call("foundation.groups.get").catch(() => null);
    if (cfg && cfg.services && cfg.services.help === false) return { id: "", created: false, skipped: "help" };
    const Proc = (typeof window !== "undefined" && window.LT && (LT.Procedures || LT.FoundationProcedures)) || null;
    const pkg = (Proc && Proc.optionalDesk) || ((window.LT && LT.MI_PACKAGES) || []).find((p) => p.id === "mi4");
    const path = window.LT.miPackagePath("mi4");
    const have = await k.db.resolveJSON(path).catch(() => null);
    if (!have && pkg) {
      const body = Object.assign({}, pkg);
      delete body.id;
      await k.db.writeJSON(path, body, { name: pkg.name });
    }
    const installed = await k.call("mi.list");
    const exists = (installed || []).some((a) => a.id === "mi4");
    let created = false;
    if (!exists) {
      await k.call("mi.create", { from: path, id: "mi4" });
      created = true;
    }
    await k.call("foundation.help.assign", { group: "public", agent: "mi4" });
    if (!cfg || !cfg.services || cfg.services.kyc !== false) {
      await k.call("foundation.help.assign", { group: "kyc", agent: "mi4" });
    }
    return { id: "mi4", created };
  }

  function hostFiles(k) {
    return {
      async read(name) {
        const text = await nativeFile(k, "svc.file.read", name);
        if (text != null) return text;
        const saved = await k.local.get(["foundation", "desk", "file", name]);
        return typeof saved === "string" ? saved : "";
      },
      async write(name, text) {
        const ok = await nativeFile(k, "svc.file.write", name, text);
        if (ok) return { ok: true };
        await k.local.set(["foundation", "desk", "file", name], String(text));
        return { ok: true };
      },
    };
  }
  async function nativeFile(k, method, name, text) {
    const n = typeof window !== "undefined" ? window.EUSNative : null;
    if (!n || !n.invoke) return null;
    try {
      const info = await n.invoke("info");
      const caps = info && info.capabilities;
      if (!caps || caps.indexOf("svc") < 0) return null;
      const q = { svc: "foundation", name };
      if (text != null) q.text = String(text);
      const row = await n.invoke(method, q);
      if (method === "svc.file.read") return row && row.text != null ? String(row.text) : "";
      return row || { ok: true };
    } catch (e) { return null; }
  }
  function memoryFiles() {
    const m = new Map();
    return {
      async read(name) { return m.has(name) ? m.get(name) : ""; },
      async write(name, text) { m.set(name, String(text)); },
    };
  }
  function pubOf(ev) {
    const from = ev && ev.from;
    if (from && typeof from === "object") return String(from.pub || "").toLowerCase();
    return String((ev && ev.pub) || "").toLowerCase();
  }
  function tidOf(ev) {
    const from = ev && ev.from;
    if (from && typeof from === "object") return String(from.tid || "");
    return String((ev && ev.tid) || "");
  }
  function clipCopy(src) {
    const keys = ["title", "intro", "consent", "submitLabel", "captureLabel", "captureHint"];
    const caps = { title: 120, intro: 800, consent: 4000, submitLabel: 40, captureLabel: 80, captureHint: 240 };
    const steps = ["doc_front", "doc_back", "doc_mrz_closeup", "face_center", "turn_left", "turn_right", "look_up", "blink", "smile", "hold_doc_by_face", "show_fingers", "say_digits"];
    const out = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof src[k] === "string" && src[k].trim()) out[k] = src[k].trim().slice(0, caps[k]);
    }
    if (src.steps && typeof src.steps === "object") {
      const row = {};
      for (let i = 0; i < steps.length; i++) {
        const k = steps[i];
        if (typeof src.steps[k] === "string" && src.steps[k].trim()) row[k] = src.steps[k].trim().slice(0, 240);
      }
      if (Object.keys(row).length) out.steps = row;
    }
    return out;
  }
  function parseWt(text) {
    const s = String(text || "").trim();
    if (!s || s.charAt(0) !== "{") return null;
    try {
      const j = JSON.parse(s);
      if (j && typeof j.wt === "string") return j;
    } catch (e) {}
    return null;
  }
  async function aesKey(opts) {
    if (opts && opts.aesKey) return normalizeKey(opts.aesKey);
    if (opts && opts.private) {
      let saved = await opts.private.get("aes");
      if (!saved) {
        const fresh = new Uint8Array(32);
        globalThis.crypto.getRandomValues(fresh);
        saved = b64e(fresh);
        await opts.private.set("aes", saved);
      }
      return b64d(saved);
    }
    const fresh = new Uint8Array(32);
    globalThis.crypto.getRandomValues(fresh);
    return fresh;
  }
  function normalizeKey(key) {
    if (key instanceof Uint8Array && key.length === 32) return key;
    if (typeof key === "string" && key.length === 64 && /^[0-9a-f]+$/i.test(key)) {
      const out = new Uint8Array(32);
      for (let i = 0; i < 32; i++) out[i] = parseInt(key.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
    return b64d(String(key));
  }
  async function encrypt(rawKey, obj) {
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const cryptoKey = await globalThis.crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
    const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, utf8(JSON.stringify(obj))));
    return JSON.stringify({ v: 1, iv: b64e(iv), ct: b64e(ct) });
  }
  async function decrypt(rawKey, text) {
    const wrap = JSON.parse(String(text || ""));
    const cryptoKey = await globalThis.crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
    const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(wrap.iv) }, cryptoKey, b64d(wrap.ct));
    return JSON.parse(utf8Decode(new Uint8Array(plain)));
  }
  function utf8(s) { return new TextEncoder().encode(String(s)); }
  function utf8Decode(b) { return new TextDecoder().decode(b); }
  function b64e(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function b64d(s) {
    const bin = atob(String(s || ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const api = { create, mount, VISION_MODEL, VISION_FALLBACK, parseWt };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  const host = typeof window !== "undefined" ? window : globalThis;
  host.LT = host.LT || {};
  host.LT.Desk = api;
  if (host.LT.registerSource) host.LT.registerSource("foundation/desk.js", __lt_foundation_desk);
})();
