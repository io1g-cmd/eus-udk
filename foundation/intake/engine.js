// Intake queue for a KYC member. Policy review is not a security check.
// The fast pull stays up until the bytes arrive, the diff is endorsed, or the 30 minute clock runs out.
(function __lt_foundation_intake_engine() {
  const DAY = 86400000;

  function create(opts) {
    const o = opts || {};
    const now = typeof o.now === "function" ? o.now : () => Date.now();
    const lim = Object.assign({ intakeMs: 30 * 60 * 1000, timeoutCooldownMs: DAY }, o.limits || {});
    const S = { jobs: [], endorsed: {}, cooldown: {} };
    function t() { return Number(now()); }
    function reply(pub, tid, payload) {
      return Promise.resolve(o.reply ? o.reply(pub, tid, payload) : payload);
    }
    function pathOf(v) {
      if (Array.isArray(v)) return v.map(String).filter(Boolean);
      return String(v || "").split(/[\n/]/).filter(Boolean);
    }
    function keyOf(path) { return path.join("/"); }
    function transition(job, state, text) {
      job.state = state;
      job.updated = t();
      job.history.push({ at: job.updated, state, text: text || "" });
    }
    function progress(job, stage, text) {
      const pct = job.claimed > 0 ? Math.max(0, Math.min(100, Math.floor((job.received / job.claimed) * 100))) : 0;
      return reply(job.pub, job.tid, { wt: "intake.progress", id: job.id, stage, pct, text, keepOnline: true });
    }
    function result(job, ok, reason, retryAt) {
      const body = { wt: "intake.result", id: job.id, ok: !!ok };
      if (!ok && reason) body.reason = reason;
      if (!ok && retryAt) body.retryAt = retryAt;
      job.reason = ok ? "" : (reason || "");
      job.retryAt = retryAt || null;
      return reply(job.pub, job.tid, body);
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
    function claimedOf(wt) {
      const direct = Number(wt && (wt.size || wt.bytes));
      if (direct > 0) return direct;
      const files = Array.isArray(wt && wt.files) ? wt.files : [];
      let n = 0;
      for (let i = 0; i < files.length; i++) n += Number(files[i] && (files[i].size || files[i].bytes)) || 0;
      return n;
    }
    function oathOk(d) {
      return !!(d && d.original === true && d.rights === true && d.appleGuidelines === true && d.noIllegal === true && String(d.text || "").trim());
    }
    function words() {
      const custom = (typeof o.copy === "function" ? o.copy() : o.copy) || {};
      const base = {
        title: "Submit a program",
        intro: "Each pull is reviewed by this node's procedure. Nothing is sent until you press Submit.",
        submitLabel: "Submit",
        consent: [
          "What we collect: the program path, the title, the description, your promise about rights and store rules, and the size you give.",
          "Why: so the Foundation can review the listing the way an app store would.",
          "Who looks: this node's review procedure. A person at this node may also look.",
          "How long: we keep the listing with the endorsement record. The program bytes stay on the Hub path you named.",
          "How to withdraw: send a message in this chat before the review finishes and ask us to stop. After it is endorsed, ask and we can drop this node's endorsement.",
        ].join(" "),
      };
      const out = Object.assign({}, base);
      for (const k of Object.keys(custom)) {
        if (typeof custom[k] === "string" && custom[k].trim()) out[k] = String(custom[k]);
      }
      return out;
    }
    function intakeForm() {
      const w = words();
      return {
        wt: "form",
        v: 3,
        id: "intake-" + t().toString(36) + S.jobs.length.toString(36),
        title: w.title,
        intro: w.intro,
        chat: "direct",
        fields: [
          { k: "path", type: "text", label: "Program path", required: true, hint: "Starts with hub/. Example: hub/my-program" },
          { k: "title", type: "text", label: "Title", required: true },
          { k: "description", type: "text", label: "Description", required: true, hint: "What it does, in plain words." },
          { k: "original", type: "check", label: "I made this, or I have the rights to submit it.", required: true },
          { k: "rights", type: "check", label: "My description is honest.", required: true },
          { k: "apple", type: "check", label: "It follows Apple App Store rules.", required: true },
          { k: "law", type: "check", label: "Nothing illegal, hateful, or sexual involving minors, and nothing that copies someone else's work.", required: true },
          { k: "confirm", type: "text", label: "Type I agree to confirm", required: true, hint: "I agree" },
          { k: "size", type: "number", label: "Size in bytes", required: true, hint: "How big the program is." },
        ],
        consent: { text: w.consent, required: true },
        submitLabel: w.submitLabel,
      };
    }
    function yes(v) { return v === true || v === "yes" || v === "true"; }
    function changedParts(prev, cur) {
      if (!prev) return { title: cur.title, description: cur.description, declaration: cur.declaration };
      const out = {};
      if (prev.title !== cur.title) out.title = { from: prev.title, to: cur.title };
      if (prev.description !== cur.description) out.description = { from: prev.description, to: cur.description };
      if (JSON.stringify(prev.declaration || null) !== JSON.stringify(cur.declaration || null)) {
        out.declaration = { from: prev.declaration || null, to: cur.declaration || null };
      }
      return out;
    }
    function listing(job) {
      return { path: job.path, title: job.title, description: job.description, declaration: job.declaration };
    }
    function open(pub) {
      return S.jobs.find((j) => j.pub === pub && (j.state === "queued" || j.state === "reviewing" || j.state === "pulling" || j.state === "receiving" || j.state === "diff"));
    }
    async function restoreGroup(job, why) {
      if (o.assign) await o.assign({ pub: job.pub, tid: job.tid, group: "kyc", why, by: "mi4" });
    }
    async function fail(job, reason, retryAt) {
      transition(job, "failed", reason);
      if (job.opened) await restoreGroup(job, reason);
      return result(job, false, reason, retryAt);
    }
    async function policy(job) {
      transition(job, "reviewing", "policy");
      await progress(job, "policy", "We are reading your promise. Please stay online.");
      const messages = [
        { role: "system", content: "You review an app listing the way an app store review would. Refuse illegal, hateful, sexual-minor, or IP-infringing content, and refuse a dishonest description. This is not a security review. Reply with JSON only: {\"ok\":bool,\"reason\":string}." },
        { role: "user", content: JSON.stringify(listing(job)) },
      ];
      let verdict = null;
      try {
        const out = await o.llm({ kind: "policy", messages, listing: listing(job) });
        verdict = parseJson(out && out.text || "");
      } catch (e) { verdict = null; }
      job.policy = verdict;
      if (!verdict || verdict.ok !== true) return fail(job, (verdict && verdict.reason) || "policy");
      if (o.openIntake) await o.openIntake({ pub: job.pub, tid: job.tid, path: job.path, why: "intake" });
      job.opened = true;
      job.deadline = t() + lim.intakeMs;
      transition(job, "pulling", "open");
      await progress(job, "pulling", "Please stay online. We are collecting the program now.");
      await measure(job);
      if (job.claimed > 0 && job.received >= job.claimed) return complete(job);
      transition(job, "receiving", "wait");
      return announce(job);
    }
    async function measure(job) {
      let row = null;
      if (typeof o.scan === "function") {
        try { row = await o.scan(job.path, job.pub); } catch (e) { row = null; }
      }
      if (row) {
        const claimed = Number(row.claimed);
        const received = Number(row.received);
        if (claimed > 0) job.claimed = claimed;
        if (Number.isFinite(received) && received >= 0) job.received = received;
      }
      if (Number(job.pushBytes) > job.received) job.received = Number(job.pushBytes);
    }
    function pctOf(job) {
      return job.claimed > 0 ? Math.max(0, Math.min(100, Math.floor((job.received / job.claimed) * 100))) : 0;
    }
    async function announce(job) {
      const pct = pctOf(job);
      if (pct === job.lastPct) return null;
      job.lastPct = pct;
      return progress(job, "receiving", "Please stay online. Received " + pct + " percent.");
    }
    async function poll() {
      const live = S.jobs.filter((j) => j.state === "receiving" || j.state === "pulling");
      for (let i = 0; i < live.length; i++) {
        const job = live[i];
        await measure(job);
        if (job.claimed > 0 && job.received >= job.claimed) {
          await complete(job);
          continue;
        }
        if (job.state === "pulling") transition(job, "receiving", "wait");
        await announce(job);
      }
    }
    async function complete(job) {
      if (job.state === "passed" || job.state === "failed") return null;
      transition(job, "diff", "diff");
      const prev = S.endorsed[keyOf(job.path)] || null;
      const changed = changedParts(prev, listing(job));
      job.changed = changed;
      await progress(job, "diff", "All of it is here. We are looking only at what changed.");
      const messages = [
        { role: "system", content: "Compare this submission with the last endorsed version. You see only the changed parts. Judge intent and the same store rules: no illegal, hateful, sexual-minor, or IP-infringing content, and an honest description. Reply with JSON only: {\"ok\":bool,\"reason\":string}." },
        { role: "user", content: JSON.stringify({ changed, initial: !prev }) },
      ];
      let verdict = null;
      try {
        const out = await o.llm({ kind: "diff", changed, initial: !prev, messages });
        verdict = parseJson(out && out.text || "");
      } catch (e) { verdict = null; }
      job.diff = verdict;
      if (!verdict || verdict.ok !== true) {
        const until = t() + lim.timeoutCooldownMs;
        S.cooldown[job.pub] = { until, reason: "policy" };
        return fail(job, (verdict && verdict.reason) || "policy", until);
      }
      if (o.endorse) await o.endorse(job.path);
      S.endorsed[keyOf(job.path)] = Object.assign({ at: t() }, listing(job));
      job.endorsed = true;
      await restoreGroup(job, "intake done");
      job.opened = false;
      transition(job, "passed", "endorsed");
      return result(job, true);
    }
    async function offer(ev) {
      const pub = pubOf(ev);
      const tid = tidOf(ev);
      if (o.role && (await o.role(pub)) !== "kyc") {
        return reply(pub, tid, { wt: "intake.result", id: "", ok: false, reason: "kyc" });
      }
      const cool = S.cooldown[pub];
      if (cool && cool.until > t()) return reply(pub, tid, { wt: "intake.result", id: "", ok: false, reason: cool.reason || "cooldown", retryAt: cool.until });
      if (open(pub)) return reply(pub, tid, { wt: "intake.result", id: open(pub).id, ok: false, reason: "busy" });
      return reply(pub, tid, intakeForm());
    }
    async function handleReply(ev, wt) {
      const pub = pubOf(ev);
      const tid = tidOf(ev);
      if (!Number.isFinite(Number(wt && wt.consentAt))) {
        return reply(pub, tid, { wt: "intake.result", id: String(wt && wt.id || ""), ok: false, reason: "consent" });
      }
      const v = (wt && wt.values) || {};
      return handle(ev, {
        path: String(v.path || "").split("/").filter(Boolean),
        title: v.title,
        description: v.description,
        declaration: {
          original: yes(v.original),
          rights: yes(v.rights),
          appleGuidelines: yes(v.apple),
          noIllegal: yes(v.law),
          text: String(v.confirm || ""),
        },
        size: Number(v.size) || 0,
        ts: Number(wt && wt.ts) || t(),
      });
    }
    async function handle(ev, wt) {
      const pub = pubOf(ev);
      const tid = tidOf(ev);
      if (o.role && (await o.role(pub)) !== "kyc") {
        return reply(pub, tid, { wt: "intake.result", id: "", ok: false, reason: "kyc" });
      }
      const cool = S.cooldown[pub];
      if (cool && cool.until > t()) return reply(pub, tid, { wt: "intake.result", id: "", ok: false, reason: cool.reason || "cooldown", retryAt: cool.until });
      if (cool) delete S.cooldown[pub];
      if (open(pub)) return reply(pub, tid, { wt: "intake.result", id: open(pub).id, ok: false, reason: "busy" });
      const path = pathOf(wt && wt.path);
      const job = {
        id: "in-" + t().toString(36) + S.jobs.length.toString(36),
        pub, tid, path, title: String(wt && wt.title || "").slice(0, 160),
        description: String(wt && wt.description || "").slice(0, 2000),
        declaration: wt && wt.declaration || null,
        claimed: claimedOf(wt), received: 0, opened: false, endorsed: false,
        state: "queued", at: t(), updated: t(), deadline: 0, reason: "", retryAt: null,
        policy: null, diff: null, changed: null, history: [],
      };
      S.jobs.push(job);
      transition(job, "queued", "oath");
      if (path[0] !== "hub" || path.length < 2) return fail(job, "path");
      if (!oathOk(job.declaration)) return fail(job, "declaration");
      if (!(job.claimed > 0)) return fail(job, "size");
      const pull = typeof o.autoPull === "function" ? await o.autoPull() : o.autoPull === true;
      if (!pull) {
        await progress(job, "queued", "This node reviews each pull. You can leave this chat.");
        return view(job);
      }
      return policy(job);
    }
    async function approve(spec) {
      const job = S.jobs.find((row) => row.id === String(spec && spec.id || ""));
      if (!job) throw new Error("unknown intake");
      if (job.state !== "queued") return view(job);
      return policy(job);
    }
    async function receive(spec) {
      const job = S.jobs.find((row) => row.id === String(spec && spec.id || ""));
      if (!job) throw new Error("unknown intake");
      if (job.state !== "receiving" && job.state !== "pulling") return result(job, false, "busy");
      const n = Number(spec.bytes != null ? spec.bytes : spec.received);
      if (Number.isFinite(n) && n >= 0) job.pushBytes = n;
      await measure(job);
      if (Number(job.pushBytes) > job.received) job.received = Number(job.pushBytes);
      if (job.claimed > 0 && job.received >= job.claimed) return complete(job);
      job.lastPct = null;
      return announce(job);
    }
    async function sweep() {
      await poll();
      const due = S.jobs.filter((j) => (j.state === "pulling" || j.state === "receiving") && j.deadline && t() > j.deadline);
      for (let i = 0; i < due.length; i++) {
        const until = t() + lim.timeoutCooldownMs;
        S.cooldown[due[i].pub] = { until, reason: "timeout" };
        await fail(due[i], "timeout", until);
      }
    }
    function view(job) {
      return {
        id: job.id, pub: job.pub, tid: job.tid, path: job.path, title: job.title,
        description: job.description, declaration: job.declaration, state: job.state,
        claimed: job.claimed, received: job.received, endorsed: !!job.endorsed,
        reason: job.reason || "", retryAt: job.retryAt || null, at: job.at, updated: job.updated,
        policy: job.policy, diff: job.diff, changed: job.changed, history: job.history.slice(),
      };
    }
    return {
      handle, handleReply, offer, receive, sweep, approve,
      list(spec) {
        const state = spec && (spec.status || spec.state);
        return S.jobs.filter((j) => !state || j.state === state).map(view);
      },
      diff(spec) {
        const job = S.jobs.find((row) => row.id === String(spec && (spec.id || spec) || ""));
        if (!job) throw new Error("unknown intake");
        const prev = S.endorsed[keyOf(job.path)] || null;
        return { id: job.id, path: job.path, endorsed: !!job.endorsed, previous: prev, changed: job.changed || changedParts(prev, listing(job)), current: listing(job) };
      },
      async revokeEndorse(spec) {
        const job = S.jobs.find((row) => row.id === String(spec && spec.id || "")) || S.jobs.find((row) => keyOf(row.path) === keyOf(pathOf(spec && spec.path)));
        if (!job) throw new Error("unknown intake");
        if (o.unendorse) await o.unendorse(job.path);
        delete S.endorsed[keyOf(job.path)];
        job.endorsed = false;
        job.history.push({ at: t(), state: job.state, text: "endorse revoked" });
        return { id: job.id, path: job.path, endorsed: false };
      },
      snapshot() { return { jobs: S.jobs, endorsed: S.endorsed, cooldown: S.cooldown }; },
      restore(snap) {
        if (!snap) return;
        S.jobs = snap.jobs || [];
        S.endorsed = snap.endorsed || {};
        S.cooldown = snap.cooldown || {};
      },
    };
  }

  function parseJson(text) {
    const s = String(text || "");
    const i = s.indexOf("{");
    const j = s.lastIndexOf("}");
    if (i < 0 || j < i) throw new Error("no json");
    return JSON.parse(s.slice(i, j + 1));
  }

  const api = { create };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  const host = typeof window !== "undefined" ? window : globalThis;
  host.LT = host.LT || {};
  host.LT.IntakeEngine = api;
  if (host.LT.registerSource) host.LT.registerSource("foundation/intake/engine.js", __lt_foundation_intake_engine);
})();
