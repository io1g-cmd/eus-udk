// Procedure packages live at /hub/engine/port/foundation/procedures/<name>.json.
// Voters endorse a version. The tally on that path is the version this node runs.
// KYC records and contacts are not part of the package.
(function __lt_foundation_procedures() {
  const ROOT = ["hub", "engine", "port", "foundation", "procedures"];
  const VOTER = "voter";
  const LAW = "E:3600:L:O:" + VOTER;
  const optionalDesk = {
    id: "mi4",
    name: "Foundation Desk",
    description: "Optional chat handler. Not part of the default procedure.",
    instructions: [
      "You handle direct chats only when this node's procedure names you.",
      "Speak in short, plain sentences.",
      "An identity check or a program submission is not yours to decide. Hand it to the procedure engines.",
      "Never ask for a password or a secret key.",
    ].join("\n"),
    access: { write: "allow", net: "allow" },
    reach: { read: ["hub", "@workspace"], write: ["@workspace"] },
    routines: [
      {
        name: "Help queue",
        every: 1,
        prompt: "Call foundation.desk.tick. Work the help queue in arrival order, one open ticket per person. Answer general help in plain language and send the desk menu. Leave identity checks and program submissions to the procedure engines. Post progress in the chat before you finish each ticket.",
      },
    ],
  };

  function eusPackage() {
    return {
      id: "eus",
      version: 1,
      name: "EUS review",
      voterTag: VOTER,
      verify: {
        id: "kyc",
        label: "Verify my identity",
        purpose: "Become a voter on this node. One person, one vote.",
      },
      submit: {
        id: "intake",
        label: "Submit a program",
        purpose: "Each pull is reviewed by this node's procedure.",
        autoPull: false,
      },
      chat: null,
      guidelines: "",
    };
  }

  function pathOf(name) {
    const n = String(name || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!n) throw new Error("procedure name");
    return ROOT.concat([n + ".json"]);
  }

  function pick(rows, voters) {
    const allow = voters instanceof Set ? voters : new Set(voters || []);
    const tally = new Map();
    for (const r of rows || []) {
      const pub = String(r && r.pub || "").toLowerCase();
      if (!r || !r.hash || !allow.has(pub)) continue;
      const t = tally.get(r.hash) || { hash: r.hash, votes: 0, ts: 0 };
      t.votes += 1;
      t.ts = Math.max(t.ts, Number(r.ts) || 0);
      tally.set(r.hash, t);
    }
    let best = null;
    for (const t of tally.values()) {
      if (!best || t.votes > best.votes || (t.votes === best.votes && t.ts > best.ts)) best = t;
    }
    return best;
  }

  const DAY = 86400000;
  const HOLD = 20 * 60 * 1000;
  const STEP_TYPES = ["form", "schedule", "live-capture", "ai-judge", "manual-approve", "grant", "notify"];

  function bundledPackage(name) {
    const bag = typeof window !== "undefined" && window.__EUS_HOST_FILES;
    const raw = bag && bag["foundation/procedures/" + name + ".json"];
    if (!raw) return null;
    return JSON.parse(String(raw));
  }

  function create(opts) {
    const o = opts || {};
    const now = typeof o.now === "function" ? o.now : () => Date.now();
    const rnd = typeof o.random === "function" ? o.random : Math.random;
    const files = o.files;
    if (!files || typeof files.read !== "function") throw new Error("procedure store");
    const Kyc = o.kyc || (typeof window !== "undefined" && window.LT && window.LT.KycId) || null;
    let bodyCache = o.package || null;
    let state = null;
    let saving = Promise.resolve();
    let ready = null;

    function fileName() {
      const id = o.name || (o.package && o.package.id) || (bodyCache && bodyCache.id) || "procedure";
      return "proc/" + String(id).replace(/[^a-z0-9_-]/gi, "") + "/state.json";
    }
    function save() {
      const job = saving.then(() => files.write(fileName(), JSON.stringify(state)));
      saving = job.then(() => {}, () => {});
      return job;
    }
    async function load() {
      if (state) return state;
      const raw = await files.read(fileName());
      if (raw) {
        try { state = JSON.parse(raw); } catch (e) { state = null; }
      }
      if (!state || typeof state !== "object") {
        state = {
          v: 1, schedule: false, active: null, queue: [], sessions: {},
          cooldown: {}, bans: {}, minor: {}, spoof: {},
          people: { persons: {}, index: {}, pubs: {}, review: [] },
          secret: o.secret || "",
        };
      }
      if (!state.people) state.people = { persons: {}, index: {}, pubs: {}, review: [] };
      if (!state.secret) state.secret = o.secret || hex(16);
      return state;
    }
    function gate() {
      if (!ready) ready = load();
      return ready;
    }
    async function pkg() {
      if (o.package) return o.package;
      if (typeof o.activePackage === "function") {
        const row = await o.activePackage({ name: o.name || "eus-kyc" });
        if (row && row.body) return row.body;
      }
      if (bodyCache) return bodyCache;
      throw new Error("no endorsed procedure");
    }
    function msg(p, key) {
      const m = (p.messages && p.messages[key]) || "";
      return String(m || "");
    }
    function reply(session, payload) {
      const text = typeof payload === "string" ? payload : JSON.stringify(payload);
      if (typeof o.reply === "function") return Promise.resolve(o.reply(session.pub, session.tid, payload));
      return Promise.resolve(text);
    }
    function sleep(ms) {
      if (typeof o.sleep === "function") return Promise.resolve(o.sleep(ms));
      return new Promise((r) => setTimeout(r, ms));
    }
    function shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
      }
      return a;
    }
    function ipKey(ip) {
      let s = String(ip || "").trim();
      if (!s) return "";
      if (s.toLowerCase().startsWith("::ffff:")) s = s.slice(7);
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return s;
      if (s.indexOf(":") < 0) return "";
      const zone = s.indexOf("%");
      if (zone >= 0) s = s.slice(0, zone);
      s = s.toLowerCase();
      const halves = s.split("::");
      if (halves.length > 2) return "";
      const head = halves[0] ? halves[0].split(":") : [];
      const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
      const missing = 8 - head.length - tail.length;
      if (missing < 0) return "";
      const parts = halves.length === 2 ? head.concat(Array(missing).fill("0"), tail) : head;
      if (parts.length !== 8) return "";
      const norm = [];
      for (const p of parts) {
        const h = String(p).replace(/[^0-9a-f]/g, "");
        if (!h || h.length > 4) return "";
        norm.push(h.padStart(4, "0"));
      }
      return norm.slice(0, 4).join(":");
    }
    async function clientKey(pub) {
      let raw = "";
      if (typeof o.ipOf === "function") {
        try {
          const row = await o.ipOf(pub);
          raw = row && typeof row === "object" ? (row.ip || "") : (row || "");
        } catch (e) { raw = ""; }
      }
      return ipKey(raw);
    }
    function beatFrom(item, nonce) {
      const src = typeof item === "string" ? { k: item } : (item || {});
      const beat = {
        k: String(src.k || ""),
        say: String(src.say || src.k || ""),
        spoken: String(src.spoken || src.say || src.k || ""),
        holdMs: Number(src.holdMs) || 2500,
        fixed: !!src.fixed,
        group: String(src.group || ""),
        check: String(src.check || ""),
      };
      if (beat.k === "show_fingers" || beat.k === "show_palm") {
        beat.n = 1 + Math.floor(rnd() * 5);
        const n = String(beat.n);
        beat.say = beat.say.replace(/\{n\}/g, n);
        beat.spoken = beat.spoken.replace(/\{n\}/g, n);
        beat.check = beat.check.replace(/\{n\}/g, n);
      }
      if (beat.k === "read_nonce" || beat.k === "say_digits" || beat.k === "read_digits") {
        beat.nonce = nonce;
        const shown = nonce.split("").join(" ");
        beat.say = beat.say.replace(/\{nonce\}/g, shown);
        beat.spoken = beat.spoken.replace(/\{nonce\}/g, shown);
      }
      return beat;
    }
    function clash(a, b) {
      if (!a || !b) return false;
      const ga = a.group || "";
      const gb = b.group || "";
      return !!(ga && ga === gb);
    }
    function drawApart(pool, cap) {
      const out = [];
      const hold = [];
      for (const item of pool) {
        if (out.length >= cap) break;
        if (clash(out[out.length - 1], item)) { hold.push(item); continue; }
        out.push(item);
      }
      for (const item of hold) {
        if (out.length >= cap) break;
        let at = -1;
        for (let i = 0; i <= out.length; i++) {
          if (clash(out[i - 1], item) || clash(out[i], item)) continue;
          at = i;
          break;
        }
        if (at >= 0) out.splice(at, 0, item);
      }
      return out.slice(0, cap);
    }
    function planBeats(step) {
      let nonce = "";
      for (let i = 0; i < 4; i++) nonce += String(Math.floor(rnd() * 10));
      const fixed = (step.fixed || []).map((item) => beatFrom(Object.assign({}, item, { fixed: true }), nonce));
      const pool = shuffle(step.actions || []);
      const cap = Math.min(7, Number(step.draw && step.draw.max) || 7, pool.length);
      const drawn = drawApart(pool, cap).map((item) => beatFrom(item, nonce));
      const close = (step.close || []).map((item) => beatFrom(Object.assign({}, item, { fixed: true }), nonce));
      return fixed.concat(drawn).concat(close);
    }
    function limits(p) {
      const c = p.cooldowns || {};
      const minor = c.minor || {};
      return {
        minorTries: Number(minor.tries) || 3,
        minorWindow: Number(minor.windowMs) || DAY,
        noShowMs: Number(c.noShow && c.noShow.ms) || HOLD,
        spoofMs: Number(c.spoof && c.spoof.ms) || HOLD,
        banMs: Number(c.repeatSpoof && c.repeatSpoof.ms) || HOLD,
        banOnRepeat: !c.repeatSpoof || c.repeatSpoof.ban !== false,
      };
    }
    function blocked(key, p) {
      if (!key) return null;
      const lim = limits(p);
      const ban = state.bans[key];
      if (ban && ban > now()) return { until: ban, reason: "ban" };
      if (ban) delete state.bans[key];
      const cool = state.cooldown[key];
      if (cool && cool.until > now()) return cool;
      if (cool) delete state.cooldown[key];
      const cut = now() - lim.minorWindow;
      const tries = (state.minor[key] || []).filter((t) => t > cut);
      state.minor[key] = tries;
      if (tries.length >= lim.minorTries) return { until: tries[0] + lim.minorWindow, reason: "minor" };
      return null;
    }
    async function markKey(session) {
      const key = await clientKey(session.pub);
      if (key) session.ipKey = key;
      return session.ipKey || "";
    }
    function quiet(session, until, reason) {
      session.state = reason === "ban" ? "banned" : "cooldown";
      session.reason = reason || "";
      session.retryAt = until || null;
      session.wait = null;
      release(session);
    }
    function release(session) {
      if (!state.active || state.active !== session.id) return;
      state.active = null;
      const nextId = state.queue.shift();
      const next = nextId && state.sessions[nextId];
      if (!next) return;
      next.wait = null;
      Promise.resolve().then(() => run(next)).catch(() => {});
    }
    function terminal(session, p, key, until, reason) {
      session.state = key === "ban" ? "banned" : "cooldown";
      session.reason = reason || key;
      session.retryAt = until || null;
      session.wait = null;
      release(session);
      if (key === "ban") return null;
      return reply(session, msg(p, key) || reason || key);
    }
    function view(s, withToken) {
      if (!s) return null;
      const grant = s.grant ? { role: s.grant.role, path: s.grant.path, exp: s.grant.exp } : null;
      if (grant && withToken) grant.token = s.grant.token;
      return {
        id: s.id, pub: s.pub, tid: s.tid, state: s.state,
        reason: s.reason || "", retryAt: s.retryAt || null,
        personId: s.personId || "", match: s.match || "", decision: s.decision || "",
        beats: (s.beats || []).map((b) => ({ k: b.k, n: b.n, nonce: b.nonce, fixed: !!b.fixed, say: b.say, group: b.group || "" })),
        frames: (s.frames || []).map((f) => ({ k: f.k, at: f.at, file: f.file, w: f.w, h: f.h })),
        grant: grant,
      };
    }
    function findForm(id) {
      const want = String(id || "");
      const all = state.sessions;
      for (const key of Object.keys(all)) {
        if (all[key].formId === want) return all[key];
      }
      return null;
    }
    async function grab(source, beat) {
      if (typeof o.grab === "function") return o.grab(source, beat);
      if (source && typeof source.grab === "function") return source.grab(beat);
      const cap = typeof window !== "undefined" && window.LT && window.LT.HostCapture;
      if (cap) return cap.grab(source, beat);
      throw new Error("no picture");
    }
    async function trackOf(pub) {
      if (typeof o.track === "function") return o.track(pub);
      const cap = typeof window !== "undefined" && window.LT && window.LT.HostCapture;
      return cap ? cap.incoming(pub) : null;
    }
    function parseVerdict(text) {
      const s = String(text || "").trim();
      const a = s.indexOf("{");
      const b = s.lastIndexOf("}");
      if (a < 0 || b < a) throw new Error("verdict");
      const v = JSON.parse(s.slice(a, b + 1));
      if (!v || typeof v !== "object") throw new Error("verdict");
      return v;
    }
    async function ask(model, messages) {
      if (!model || typeof o.llm !== "function") return null;
      try {
        const out = await o.llm({ kind: "kyc", model, messages });
        return parseVerdict(out && out.text);
      } catch (e) { return null; }
    }
    function mrzCheck(fields) {
      if (!Kyc || typeof Kyc.parseMrz !== "function") return { ok: false, error: "no checker" };
      const lines = fields && (fields.mrz || fields.lines);
      if (!lines) return { ok: false, error: "no mrz" };
      try {
        const rec = Kyc.parseMrz(lines, { now: now() });
        return {
          ok: true, format: rec.format, docNumber: rec.docNumber, dob: rec.dob,
          expiry: rec.expiry, sex: rec.sex, nationality: rec.nationality,
        };
      } catch (e) {
        return { ok: false, error: String(e && e.message || e).slice(0, 80) };
      }
    }
    function decide(session, verdict, check, step) {
      const th = step.thresholds || {};
      if (verdict && (verdict.review === true || verdict.decision === "review")) return "review";
      if (verdict && verdict.spoof) return "spoof";
      if (th.requireLive !== false && verdict && !verdict.liveHuman) return "spoof";
      if (!verdict) return "minor";
      if (th.requireMrz !== false && !check.ok) return "minor";
      const conf = Number(verdict.confidence);
      const need = th.confidence == null ? 0.8 : Number(th.confidence);
      const reviewAt = th.review == null ? 0.45 : Number(th.review);
      const unsure = !!(verdict.liveHuman && !verdict.spoof && conf >= reviewAt && conf < need);
      if (th.requireFace !== false && !verdict.faceMatch) return unsure ? "review" : "minor";
      if (!(conf >= need)) return unsure ? "review" : "minor";
      if (th.requireActions !== false) {
        const actions = verdict.actions || {};
        const live = (session.beats || []).filter((b) => !b.fixed);
        for (let i = 0; i < live.length; i++) if (actions[live[i].k] !== true) return "minor";
      }
      if (verdict.docConsistent === false) return "review";
      return "pass";
    }
    async function exec(session, step, p) {
      const type = step && step.type;
      if (STEP_TYPES.indexOf(type) < 0) throw new Error("unknown step");
      if (type === "form") return execForm(session, step);
      if (type === "schedule") return execSchedule(session, step, p);
      if (type === "live-capture") return execLive(session, step, p);
      if (type === "ai-judge") return execJudge(session, step, p);
      if (type === "manual-approve") return execManual(session, step, p);
      if (type === "grant") return execGrant(session, step, p);
      if (type === "notify") {
        await reply(session, step.text || msg(p, "pass"));
        if (session.state === "passed" || session.decision === "pass") release(session);
        return false;
      }
      return false;
    }
    async function execForm(session, step) {
      const id = "live-" + session.id;
      session.formId = id;
      session.state = "consent";
      session.wait = { type: "form", id };
      await reply(session, {
        wt: "form", v: 3, id, chat: step.chat || "direct",
        title: step.title || "Verify my identity",
        intro: step.intro || "",
        fields: step.fields || [],
        consent: step.consent || null,
        submitLabel: step.submitLabel || "I agree",
      });
      return true;
    }
    async function execSchedule(session, step, p) {
      if (!state.schedule) {
        session.state = "closed";
        session.wait = null;
        await reply(session, msg(p, "closed") || "Identity checks are not open right now.");
        return true;
      }
      const block = blocked(await markKey(session), p);
      if (block) {
        quiet(session, block.until, block.reason);
        return true;
      }
      if (state.active && state.active !== session.id) {
        if (state.queue.indexOf(session.id) < 0) state.queue.push(session.id);
        session.state = "queued";
        session.wait = { type: "queue" };
        const n = state.queue.indexOf(session.id) + 1;
        await reply(session, (msg(p, "queued") || "You are number {n} in line.").replace("{n}", String(n)));
        return true;
      }
      state.active = session.id;
      session.state = "calling";
      session.calledAt = now();
      session.wait = null;
      await reply(session, msg(p, "calling") || "We are calling you now.");
      if (typeof o.call === "function") {
        try {
          session.call = await o.call({ to: { pub: session.pub, tid: session.tid }, video: step.video !== false && true, title: "Identity check" });
        } catch (e) {
          session.callError = String(e && e.message || e).slice(0, 120);
        }
      }
      return false;
    }
    async function execLive(session, step, p) {
      if (!session.beats) {
        session.beats = planBeats(step);
        if (p.conductor && p.conductor.kind === "agent" && typeof o.agent === "function") {
          const plan = await o.agent({
            instructions: (p.conductor.agent && p.conductor.agent.instructions) || "",
            beats: session.beats,
          });
          if (plan && Array.isArray(plan.beats) && plan.beats.length) {
            session.beats = plan.beats.slice(0, (step.fixed || []).length + 7);
          }
        }
      }
      const src = await trackOf(session.pub);
      if (!src) {
        session.state = "calling";
        session.wait = { type: "arrive" };
        if (!session.calledAt) session.calledAt = now();
        return true;
      }
      session.state = "live";
      session.wait = null;
      session.frames = session.frames || [];
      const id = (p && p.id) || "procedure";
      for (let i = session.frames.length; i < session.beats.length; i++) {
        const beat = session.beats[i];
        await reply(session, beat.spoken || beat.say);
        await sleep(beat.holdMs || 0);
        let frame = null;
        try { frame = await grab(src, beat); } catch (e) { frame = null; }
        if (!frame || !frame.b64) {
          session.state = "failed";
          session.reason = "minor";
          session.wait = null;
          release(session);
          await reply(session, msg(p, "minor") || "That check did not finish.");
          return true;
        }
        const file = "proc/" + id + "/ev/" + session.id + "/" + i + ".txt";
        try {
          await files.write(file, String(frame.b64));
        } catch (e) {
          session.state = "failed";
          session.reason = "store";
          session.wait = null;
          release(session);
          if (typeof o.log === "function") {
            try { await o.log("procedure private store failed"); } catch (err) {}
          }
          return true;
        }
        session.frames.push({ k: beat.k, at: frame.at || now(), file, w: frame.w, h: frame.h });
      }
      return false;
    }
    async function execJudge(session, step, p) {
      session.state = "judging";
      const beats = (session.beats || []).map((b) => ({ k: b.k, say: b.say, n: b.n, nonce: b.nonce, fixed: !!b.fixed, check: b.check || "" }));
      const content = [
        { type: "text", text: String(step.prompt || "") },
        { type: "text", text: JSON.stringify({ beats }) },
      ];
      for (const frame of session.frames || []) {
        let raw = "";
        try { raw = await files.read(frame.file); } catch (e) { raw = ""; }
        raw = String(raw || "").trim();
        if (!raw) continue;
        const url = raw.indexOf("data:") === 0 ? raw : "data:image/jpeg;base64," + raw;
        content.push({ type: "image_url", image_url: { url: url } });
      }
      const first = await ask(step.model, [{ role: "user", content }]);
      const passed = mrzCheck(first && first.fields);
      content.push({ type: "text", text: JSON.stringify({ mrzCheck: passed }) });
      let verdict = await ask(step.model, [{ role: "user", content }]);
      if (!verdict && step.fallback) verdict = await ask(step.fallback, [{ role: "user", content }]);
      if (!verdict) verdict = first;
      const check = mrzCheck((verdict || first) && (verdict || first).fields);
      const finalCheck = check.ok ? check : passed;
      session.mrzCheck = finalCheck;
      session.verdict = verdict;
      const decision = decide(session, verdict, finalCheck, step);
      session.decision = decision;
      const lim = limits(p);
      if (decision === "spoof") {
        const key = await markKey(session);
        if (key) {
          state.spoof[key] = (state.spoof[key] || 0) + 1;
          if (lim.banOnRepeat && state.spoof[key] >= 2) {
            const until = now() + lim.banMs;
            state.bans[key] = until;
            await terminal(session, p, "ban", until, "spoof");
          } else {
            const until = now() + lim.spoofMs;
            state.cooldown[key] = { until, reason: "spoof" };
            await terminal(session, p, "spoof", until, "spoof");
          }
        } else await terminal(session, p, "spoof", now() + lim.spoofMs, "spoof");
        return true;
      }
      if (decision === "minor") {
        const key = await markKey(session);
        if (key) {
          if (!state.minor[key]) state.minor[key] = [];
          state.minor[key].push(now());
        }
        const again = blocked(key, p);
        session.state = "failed";
        session.reason = "minor";
        session.retryAt = again ? again.until : null;
        session.wait = null;
        release(session);
        await reply(session, msg(p, "minor") || "That check did not finish.");
        return true;
      }
      return false;
    }
    async function execManual(session, step, p) {
      const when = step.when || "review";
      if (when === "review" && session.decision !== "review" && !session.forceReview) return false;
      session.state = "review";
      session.wait = { type: "review" };
      release(session);
      await reply(session, msg(p, "review") || "A person at this node will look at your check.");
      return true;
    }
    async function execGrant(session, step) {
      if (session.decision !== "pass" && !session.approved) return false;
      if (step.enrol !== false && Kyc && typeof Kyc.enroll === "function") {
        const fields = (session.verdict && session.verdict.fields) || {};
        const record = fields.mrz || fields.lines ? { mrz: fields.mrz || fields.lines } : fields;
        const hit = Kyc.enroll(record, { secret: state.secret, store: state.people, now: now() });
        session.personId = hit.personId;
        session.match = hit.match;
        if (hit.status === "revoked") {
          session.state = "failed";
          session.reason = "revoked";
          session.wait = null;
          release(session);
          return true;
        }
        if (hit.match === "possible" && !session.approved) {
          session.decision = "review";
          session.state = "review";
          session.wait = { type: "review", why: "possible" };
          release(session);
          await reply(session, msg(await pkg(), "review"));
          return true;
        }
        if (typeof Kyc.bindAccount === "function") {
          try {
            Kyc.bindAccount(hit.personId, session.pub, { secret: state.secret, store: state.people, now: now() });
          } catch (e) {
            session.state = "failed";
            session.reason = "account";
            session.wait = null;
            release(session);
            await reply(session, "This account is already tied to another person.");
            return true;
          }
        }
      }
      if (typeof o.grant !== "function") throw new Error("grant");
      const granted = await o.grant({
        to: session.pub, tid: session.tid, role: step.role || "voter",
        ttl: step.ttl, note: step.note || "identity check",
      });
      session.grant = {
        role: granted && granted.role, path: granted && granted.path,
        exp: granted && granted.exp, token: granted && granted.token,
      };
      session.state = "passed";
      session.wait = null;
      return false;
    }
    async function run(session) {
      const p = await pkg();
      const steps = p.steps || [];
      for (let i = session.step | 0; i < steps.length; i++) {
        session.step = i;
        const wait = await exec(session, steps[i], p);
        try { await save(); }
        catch (e) {
          session.state = "failed";
          session.reason = "store";
          session.wait = null;
          release(session);
          return view(session, true);
        }
        if (wait) return view(session, true);
        session.step = i + 1;
      }
      if (session.state === "passed") release(session);
      try { await save(); }
      catch (e) {
        session.state = "failed";
        session.reason = "store";
        session.wait = null;
        release(session);
      }
      return view(session, true);
    }
    function blank(pub, tid) {
      return {
        id: "live-" + (state.seq = (state.seq | 0) + 1).toString(36) + "-" + now().toString(36),
        pub: String(pub || "").toLowerCase(), tid: String(tid || ""),
        state: "new", step: 0, at: now(), frames: [], beats: null,
        decision: "", reason: "", retryAt: null, personId: "", match: "",
        wait: null, grant: null, verdict: null, mrzCheck: null,
      };
    }
    async function open(spec) {
      await gate();
      const p = await pkg();
      const pub = String(spec && (spec.pub || spec.to) || "").toLowerCase();
      const tid = String(spec && spec.tid || "");
      if (!pub) throw new Error("person");
      const key = await clientKey(pub);
      const block = blocked(key, p);
      if (block && block.reason === "ban") return null;
      if (state.schedule && block) {
        const s = blank(pub, tid);
        s.ipKey = key;
        state.sessions[s.id] = s;
        quiet(s, block.until, block.reason);
        await save();
        return view(s, true);
      }
      const live = Object.keys(state.sessions).map((id) => state.sessions[id]).find((s) => {
        return s.pub === pub && s.wait && (s.wait.type === "form" || s.wait.type === "queue" || s.wait.type === "arrive" || s.wait.type === "review");
      });
      if (live) return view(live, true);
      const s = blank(pub, tid);
      state.sessions[s.id] = s;
      return run(s);
    }
    async function inbox(ev, wt) {
      await gate();
      const from = ev && ev.from;
      const pub = String((from && from.pub) || (ev && ev.pub) || "").toLowerCase();
      const tid = String((from && from.tid) || (ev && ev.tid) || "");
      const text = String(ev && ev.text || "");
      if (wt && wt.wt === "form.reply") {
        const s = findForm(wt.id);
        if (!s) return null;
        if (s.wait && s.wait.type === "form") {
          if (wt.consentAt == null && wt.consent !== true) {
            await reply(s, "Please agree on the form before the call.");
            await save();
            return view(s, true);
          }
          s.consentAt = wt.consentAt || now();
          s.wait = null;
          s.step = (s.step | 0) + 1;
          return run(s);
        }
        return view(s, true);
      }
      if ((wt && wt.wt === "kyc.start") || (!wt && /verify my identity/i.test(text))) {
        return open({ pub, tid });
      }
      return null;
    }
    function busy(pub) {
      const p = String(pub || "").toLowerCase();
      return Object.keys(state.sessions).some((id) => {
        const s = state.sessions[id];
        return s.pub === p && s.wait;
      });
    }
    async function handles(pub, wt, text) {
      await gate();
      if (busy(pub)) return true;
      if (wt && wt.wt === "form.reply") return String(wt.id || "").indexOf("live-") === 0;
      if (wt && (wt.wt === "kyc.start" || wt.wt === "kyc.submit")) return true;
      if (!wt && /verify my identity/i.test(String(text || ""))) return true;
      return false;
    }
    async function tick() {
      await gate();
      let p = null;
      try { p = await pkg(); } catch (e) { return { ok: false }; }
      const step = (p.steps || []).find((s) => s.type === "schedule") || {};
      const arrive = Number(step.policy && step.policy.arriveMs) || 180000;
      const span = Number(step.policy && step.policy.sessionMs) || 600000;
      const lim = limits(p);
      for (const id of Object.keys(state.sessions)) {
        const s = state.sessions[id];
        if (!s.wait || s.wait.type !== "arrive") continue;
        const late = now() > (s.calledAt || 0) + arrive;
        const hung = now() > (s.calledAt || 0) + span && !(s.frames && s.frames.length);
        if (!late && !hung) continue;
        const until = now() + lim.noShowMs;
        const key = await markKey(s);
        if (key) state.cooldown[key] = { until, reason: "no-show" };
        await terminal(s, p, "noShow", until, "no-show");
      }
      if (!state.active && state.queue.length) {
        const next = state.sessions[state.queue.shift()];
        if (next) { next.wait = null; await run(next); }
      }
      await save();
      return { ok: true };
    }
    async function config(spec) {
      await gate();
      if (spec && spec.schedule != null) state.schedule = !!spec.schedule;
      if (spec && spec.package) bodyCache = spec.package;
      await save();
      return { schedule: !!state.schedule, name: (bodyCache && bodyCache.id) || o.name || "" };
    }
    async function queue() {
      await gate();
      const waiting = state.queue.map((id) => view(state.sessions[id], false)).filter(Boolean);
      const review = Object.keys(state.sessions).map((id) => state.sessions[id]).filter((s) => s.state === "review").map((s) => view(s, false));
      return { schedule: !!state.schedule, active: state.active, waiting, review };
    }
    async function list(spec) {
      await gate();
      const want = spec && spec.status ? String(spec.status) : "";
      return Object.keys(state.sessions).map((id) => view(state.sessions[id], false)).filter((s) => s && (!want || s.state === want));
    }
    async function session(spec) {
      await gate();
      const s = state.sessions[spec && spec.id];
      return view(s, !!(spec && spec.token));
    }
    async function approve(spec) {
      await gate();
      const s = state.sessions[spec && spec.id];
      if (!s || s.state !== "review") throw new Error("not in review");
      const steps = ((await pkg()).steps) || [];
      const cur = steps[s.step | 0];
      s.approved = true;
      s.decision = "pass";
      s.wait = null;
      if (!cur || cur.type !== "grant") s.step = (s.step | 0) + 1;
      return run(s);
    }
    async function deny(spec) {
      await gate();
      const s = state.sessions[spec && spec.id];
      if (!s) throw new Error("no session");
      s.state = "failed";
      s.reason = "denied";
      s.wait = null;
      release(s);
      await save();
      await reply(s, "A person at this node did not approve this check.");
      return view(s, false);
    }
    return { open, inbox, handles, tick, config, queue, list, session, approve, deny, view };
  }

  function logStore(k, line) {
    const n = typeof window !== "undefined" ? window.EUSNative : null;
    if (n && n.invoke) n.invoke("svc.log", { svc: "foundation", line: String(line).slice(0, 180) }).catch(() => {});
  }
  function hostFiles(k) {
    return {
      async read(name) {
        const n = typeof window !== "undefined" ? window.EUSNative : null;
        if (!n || !n.invoke) return "";
        const row = await n.invoke("svc.file.read", { svc: "foundation", name }).catch(() => null);
        if (row && row.text != null) return String(row.text);
        return "";
      },
      async write(name, text) {
        const n = typeof window !== "undefined" ? window.EUSNative : null;
        const row = n && n.invoke
          ? await n.invoke("svc.file.write", { svc: "foundation", name, text: String(text) }).catch(() => null)
          : null;
        if (row && row.ok) return { ok: true };
        logStore(k, "procedure private store failed " + String(name).slice(0, 80));
        throw new Error("private store");
      },
    };
  }

  function hex(n) {
    const b = new Uint8Array(n);
    if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
    let s = "";
    for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
    return s;
  }

  function mount(k) {
    async function publish(spec) {
      const body = spec && spec.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("procedure body");
      const name = spec.name || body.id;
      const path = pathOf(name);
      const stored = Object.assign({}, body);
      stored.id = path[path.length - 1].replace(/\.json$/, "");
      delete stored.secret;
      await k.db.writeJSON(path, stored, { name: String(stored.name || name) });
      await k.trust.adoptTag(VOTER).catch(() => {});
      await k.trust.setPathTags(path, [LAW]);
      const claims = await k.ledger.at(path);
      const mine = String(k.id.pubHex || "").toLowerCase();
      let own = null;
      for (const c of claims) {
        if (String(c.pub || "").toLowerCase() !== mine) continue;
        if (!own || c.ts > own.ts) own = c;
      }
      return { name: stored.id, path, hash: own && own.hash, version: stored.version || 1 };
    }
    async function active(spec) {
      const name = spec && (spec.name || spec.id);
      const path = pathOf(name);
      const claims = await k.ledger.at(path);
      const scope = await k.trust.votersFor(path);
      const voters = scope.voters;
      const latest = new Map();
      for (const c of claims) {
        const pub = String(c.pub || "").toLowerCase();
        if (!voters.has(pub) || !c.hash) continue;
        const cur = latest.get(pub);
        if (!cur || c.ts > cur.ts) latest.set(pub, Object.assign({ pub }, c));
      }
      const winner = pick([...latest.values()], voters);
      if (!winner) return null;
      let body = null;
      try { body = await k.blobs.getJSON(winner.hash); } catch (e) { body = null; }
      return { name: String(name), path, hash: winner.hash, votes: winner.votes, body };
    }
    async function list() {
      const names = await k.db.list(ROOT).catch(() => []);
      const out = [];
      for (const leaf of names || []) {
        if (!String(leaf).endsWith(".json")) continue;
        const name = String(leaf).replace(/\.json$/, "");
        const row = await active({ name }).catch(() => null);
        out.push({ name, hash: row && row.hash, votes: row && row.votes, version: row && row.body && row.body.version });
      }
      return out;
    }
    const runner = create({
      name: "eus-kyc",
      files: hostFiles(k),
      kyc: (typeof window !== "undefined" && window.LT && window.LT.KycId) || null,
      activePackage: (spec) => active(spec),
      reply: (pub, tid, payload) => k.call("foundation.help.reply", {
        pub, tid, text: typeof payload === "string" ? payload : JSON.stringify(payload),
      }),
      call: (spec) => k.call("media.ensureCall", {
        peer: spec.to, to: spec.to, video: spec.video !== false, title: spec.title || "Identity check",
      }),
      ipOf: async (pub) => {
        try {
          const row = await k.call("signal.ipOf", { pub: pub });
          return row && row.ip || "";
        } catch (e) { return ""; }
      },
      grant: (spec) => k.call("key.grant", spec),
      llm: async (req) => {
        const out = await k.call("mi.prompt", { messages: req.messages, model: req.model });
        return { text: (out && out.text) || "" };
      },
    });
    runners.set(k, runner);
    const timer = setInterval(() => {
      const on = k.groups && k.groups.enabled && k.groups.enabled();
      if (on) runner.tick().catch(() => {});
    }, 4000);
    if (timer.unref) timer.unref();
    async function install(spec) {
      let name = (spec && spec.name) || "";
      let body = spec && (spec.package || spec.body);
      if (typeof body === "string") body = JSON.parse(body);
      if (!name) name = (body && body.id) || "eus";
      if (!body && name === "eus") body = eusPackage();
      if (!body) body = bundledPackage(name);
      if (!body || typeof body !== "object") throw new Error("procedure package");
      if (spec && spec.guidelines != null) body.guidelines = String(spec.guidelines);
      return publish({ name, body });
    }
    async function endorse(spec) {
      const name = (spec && spec.name) || "eus-kyc";
      const path = pathOf(name);
      let hash = spec && spec.hash;
      if (!hash) {
        const claims = await k.ledger.at(path);
        const mine = String(k.id.pubHex || "").toLowerCase();
        let own = null;
        for (const c of claims) {
          if (String(c.pub || "").toLowerCase() !== mine || !c.hash) continue;
          if (!own || c.ts > own.ts) own = c;
        }
        if (!own) throw new Error("nothing to endorse");
        hash = own.hash;
      }
      await k.db.endorse(path, hash);
      return active({ name });
    }
    const apiPrev = k._svc.get("foundation") || {};
    k.svc("foundation", Object.assign({}, apiPrev, {
      "procedures.list": () => list(),
      "procedures.publish": (spec) => publish(spec),
      "procedures.active": (spec) => active(spec),
      "procedures.install": (spec) => install(spec),
      "procedures.endorse": (spec) => endorse(spec),
      "procedures.config": (spec) => runner.config(spec),
      "procedures.queue": () => runner.queue(),
      "procedures.session": (spec) => runner.session(spec),
      "procedures.open": (spec) => runner.open(spec),
      "procedures.approve": (spec) => runner.approve(spec),
      "procedures.deny": (spec) => runner.deny(spec),
      "procedures.tick": () => runner.tick(),
    }), {
      "procedures.list": { hint: "procedure packages and the endorsed version", sig: "", readOnly: true },
      "procedures.publish": { hint: "sign a procedure version {name, body}", sig: "<json>" },
      "procedures.active": { hint: "version the voters are running {name}", sig: "<json>", readOnly: true },
      "procedures.install": { hint: "sign a procedure package {name, package|guidelines}", sig: "<json>" },
      "procedures.endorse": { hint: "endorse the signed package {name, hash?}", sig: "<json>" },
      "procedures.config": { hint: "turn the live schedule on or off {name, schedule}", sig: "<json>" },
      "procedures.queue": { hint: "waiting calls and the operator review queue", sig: "", readOnly: true },
      "procedures.session": { hint: "one private session, without picture bytes {id}", sig: "<json>", readOnly: true },
      "procedures.open": { hint: "start an identity check {pub, tid}", sig: "<json>" },
      "procedures.approve": { hint: "approve a review and grant the role {id}", sig: "<json>" },
      "procedures.deny": { hint: "deny a review {id}", sig: "<json>" },
      "procedures.tick": { hint: "advance the call queue and no-show timeouts", sig: "" },
    });
    return { ready: Promise.resolve(), publish, active, list, runner };
  }

  const runners = new WeakMap();
  function handler(kernel) {
    const runner = kernel && runners.get(kernel);
    if (!runner) return { handles: async () => false, ingest: async () => null };
    return {
      handles: (pub, wt, text) => runner.handles(pub, wt, text),
      ingest: (ev, wt) => runner.inbox(ev, wt),
      list: (spec) => runner.list(spec),
      session: (spec) => runner.session(spec),
      approve: (spec) => runner.approve(spec),
      deny: (spec) => runner.deny(spec),
    };
  }

  const api = { mount, pick, eusPackage, pathOf, optionalDesk, VOTER, ROOT, create, handler, STEP_TYPES, bundledPackage };
  window.LT = Object.assign(window.LT || {}, { Procedures: api, FoundationProcedures: api });
  if (window.LT && LT.registerSource) LT.registerSource("foundation/procedures.js", __lt_foundation_procedures);
})();
