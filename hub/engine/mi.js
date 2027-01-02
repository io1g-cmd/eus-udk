LT.registerApp("engine/mi", function (kernel, container, LT, target) {
// MI — agents living in EUS. Two faces of one program:
//   target {agent:id}  the agent itself: runs as /hub/mi/<id> (own Access, Reach, Records),
//                      publishes svc <id> (chat · threads · restore · routines · ask).
//   otherwise          the MI home: agents, chat with checkpoints, routines, profile,
//                      + Agent page (packages + blank + share) and model endpoints.
// Lifecycle, policy and model keys belong to the OS (`mi.*`, core/mi.js).
const { U } = LT;
const tgt = (target && typeof target === "object" && !Array.isArray(target)) ? target : {};
const segs = (p) => (Array.isArray(p) ? p.map(String) : String(p || "").replace(/^\/+/, "").split(/[\n/]/)).filter(Boolean);
const clip = (s, n) => { const t = String(s == null ? "" : s); return t.length > n ? t.slice(0, n) + "…[+" + (t.length - n) + "]" : t; };
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);

if (tgt.agent) return runAgent(String(tgt.agent));
if (tgt.service) return;
return runHome();

// =============================================================================================
// Agent runtime
// =============================================================================================
async function runAgent(id) {
  const MAX_ROUNDS = 24;
  const HISTORY_CHARS = 60000;
  const OUT_CHARS = 12000;
  const WRITE_REFS = new Set(["db.write", "db.writeText", "db.writeJSON", "db.remove", "db.mkdir",
    "ops.putText", "ops.putRand", "ops.removePath"]);
  const PATH_NS = new Set(["db", "ledger", "ops"]);
  const TOOLS = [
    { type: "function", function: {
      name: "eus_can",
      description: "What a path is and what can be done with it, by any program, likeliest first: each act has op, params ready to use, and how (once, each, keep). Ask this before acting on something you do not know; do not guess commands.",
      parameters: { type: "object", properties: { path: { type: "string", description: "e.g. /hub/house/room1/lamp" }, query: { type: "string", description: "optional words to narrow it" } }, required: ["path"] },
    } },
    { type: "function", function: {
      name: "eus_catalog",
      description: "Search the EUS command catalog. Empty query lists the OS areas.",
      parameters: { type: "object", properties: { query: { type: "string", description: "words in a command name or hint" } } },
    } },
    { type: "function", function: {
      name: "eus_call",
      description: "Run one EUS command. args_json is a JSON array of positional arguments, e.g. "
        + "[[\"hub\",\"filer\"]] or [[\"profile\",\"t\",\"p\",\"notes.md\"],\"text\"] or [{\"name\":\"x\"}].",
      parameters: { type: "object", properties: {
        ref: { type: "string", description: "command, e.g. db.list" },
        args_json: { type: "string", description: "JSON array of arguments; [] for none" },
      }, required: ["ref"] },
    } },
  ];

  let self = await kernel.call("mi.self");
  let busy = null;      // { thread, round, phase, stop }
  let pending = 0;
  let queue = Promise.resolve();
  let readOnlyRefs = new Set();

  // ---- threads (device-local to this agent) --------------------------------------------------
  const tkey = (tid) => ["threads", tid];
  async function loadIndex() { const v = await kernel.local.get(["index"]); return Array.isArray(v) ? v : []; }
  async function saveIndex(list) { await kernel.local.set(["index"], list); }
  async function getThread(tid) { return (await kernel.local.get(tkey(tid))) || null; }
  async function putThread(t) {
    t.updated = Date.now();
    await kernel.local.set(tkey(t.id), t);
    const idx = (await loadIndex()).filter((x) => x.id !== t.id);
    idx.unshift({ id: t.id, title: t.title, updated: t.updated, origin: t.origin || "user" });
    await saveIndex(idx.slice(0, 200));
  }

  // ---- tools ---------------------------------------------------------------------------------
  function parseArgs(raw) {
    if (raw && typeof raw === "object") return raw;
    try { return JSON.parse(raw || "{}") || {}; } catch { return { _raw: String(raw || "") }; }
  }
  async function ownClaim(path) {
    const at = await kernel.ledger.at(path.join("\n")).catch(() => []);
    const mine = (at || []).filter((c) => c.pub === kernel.id.pubHex).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
    return mine ? { hash: mine.hash || "", meta: mine.meta || "" } : null;
  }
  async function catalogTool(query) {
    const cat = await kernel.catalog();
    const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return { areas: cat.areas.map((a) => a.id + (a.hint ? " — " + a.hint : "")) };
    const hits = cat.cmds.filter((c) => {
      const hay = (c.key + " " + c.hint + " " + c.sig).toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    return { n: hits.length, cmds: hits.slice(0, 40).map((c) => ({ ref: c.key, sig: c.sig, hint: c.hint, readOnly: c.readOnly })) };
  }
  async function callTool(ref, argsJson, cp) {
    const r = String(ref || "").trim();
    if (!r) return { ok: false, error: "ref required" };
    if (r === "mi.revert") return { ok: false, error: "restores happen through chat checkpoints" };
    let args = [];
    if (argsJson != null && String(argsJson).trim()) {
      try {
        const j = typeof argsJson === "string" ? JSON.parse(argsJson) : argsJson;
        args = Array.isArray(j) ? j : [j];
      } catch (e) { return { ok: false, error: "args_json is not JSON: " + String(e.message || e) }; }
    }
    if (PATH_NS.has(r.split(".")[0]) && typeof args[0] === "string" && args[0].includes("/")) args[0] = segs(args[0]);
    const wpath = WRITE_REFS.has(r) && args[0] != null ? segs(args[0]) : null;
    const prev = wpath && wpath.length ? await ownClaim(wpath) : null;
    try {
      const result = await kernel.call(r, args.length ? args : null);
      if (wpath && wpath.length) cp.writes.push({ path: wpath, prev });
      else if (!readOnlyRefs.has(r)) cp.loose.push(r);
      return { ok: true, result: result === undefined ? null : result };
  } catch (e) {
      return { ok: false, error: String((e && e.message) || e), name: (e && e.name) || "" };
    }
  }
  async function runTool(call, cp) {
    const a = call.args || {};
    if (call.name === "eus_catalog") {
      try { return { ok: true, result: await catalogTool(a.query) }; }
      catch (e) { return { ok: false, error: String(e.message || e) }; }
    }
    if (call.name === "eus_can") {
      try { const r = await kernel.call("able.at", { path: segs(a.path), q: a.query || "", limit: 12 }); return { ok: true, result: { what: r.what, fields: r.fields, acts: r.acts.map(({ op, label, how, hows, params, takes }) => ({ op, label, how, hows, params, takes: takes.map((t) => t.k + ":" + t.t) })), next: r.next.slice(0, 30).map((x) => x.name), events: r.events } }; }
      catch (e) { return { ok: false, error: String(e.message || e) }; }
    }
    if (call.name === "eus_call") return callTool(a.ref, a.args_json != null ? a.args_json : a.args, cp);
    return { ok: false, error: "unknown tool: " + call.name };
  }

  // ---- prompt --------------------------------------------------------------------------------
  function reachText(list) {
    if (!Array.isArray(list) || list.includes("*")) return "everything";
    return list.map((x) => (x === "@workspace" ? "your workspace" : "/" + x)).join(", ");
  }
  function systemPrompt(areas) {
    const a = self;
    const r = a.reach || {};
  return [
      "You are " + a.name + ", an MI agent living inside EUS (Electronic United System) on the user's machine.",
      "Identity: /hub/mi/" + a.id + ". You run sandboxed; every call goes through the OS gate and lands in your Records, which the user audits.",
      "Workspace: " + JSON.stringify(a.workspace) + " — private to the user, never synced to friends. Keep drafts, notes, memory and reports there.",
      "/hub is the public hub friends sync. Do not write to /hub unless the user explicitly asks you to publish; build in your workspace first.",
      "Access: write " + a.access.write + ", network " + a.access.net + ". Read reach: " + reachText(r.read) + ". Write reach: " + reachText(r.write) + ".",
      "A refused call returns an error — explain it instead of retrying blindly.",
      "",
      "How to act:",
      "- eus_can(path) tells what something is and what can be done with it. What touches others is not yours to do: propose it. matter.raise({kind, text, acts:[{id:\"yes\", label, does:{op, params, how}}, {id:\"no\", label}]}, {at:[path]}) puts an act from eus_can to people, and it is done when they sign.",
      "- eus_catalog(query) finds commands; eus_call(ref, args_json) runs one. Paths are arrays of segments, e.g. [\"hub\",\"filer\"].",
      "- mi.update({instructions, name, description, routines}) rewrites your own profile. mi.create({name, instructions}) spawns a helper agent with at most your permissions. mi.log() reads your own records. <agent>.ask({text}) messages another agent.",
      "- Routines: mi.update({routines:[{name, prompt, every: <minutes>} or {name, prompt, at: \"HH:MM\"}]}) schedules work you do on your own.",
      "- Building an app: write the program body (the inside of function (kernel, container, LT, target) { … }) to a .js file in your workspace and test it there. When the user asks to publish, call pkg.publish({path:[\"hub\",\"<name>\"], from:<that file path>, name, version, description, notes}); the user confirms it. To improve an existing app, publish to its path with a higher version — it sits beside the main version until people back it. pkg.rising({}) lists versions people backed in the last 40 days.",
      "- Work step by step, verify results, and finish with a short plain answer.",
      "OS areas: " + areas.join(", "),
      "Now: " + new Date().toString(),
      "",
      "Instructions:",
      a.instructions || "(none)",
  ].join("\n");
}
  // Rows recorded before calls carried ids get stable positional ids; a tool row answers the next open call
  // of the latest ai row, matching the order runTool executed them.
  function callIds(msgs) {
    const ai = new Map(), tool = new Map(), answered = new Set();
    let open = [];
    msgs.forEach((m, i) => {
      if (m.k === "user") open = [];
      else if (m.k === "ai") {
        const list = (m.calls || []).map((c, j) => c.id || "c" + i + "_" + j);
        ai.set(i, list);
        open = list.slice();
      } else if (m.k === "tool") {
        const id = m.id && open.includes(m.id) ? m.id : open[0];
        if (!id) return;
        open = open.filter((x) => x !== id);
        tool.set(i, id);
        answered.add(id);
      }
    });
    return { ai, tool, answered };
  }
  // flat = transcript form for endpoints that drop tool_calls / tool_call_id.
  function toMessages(t, flat) {
  const out = [];
    let size = 0;
    const ids = flat ? null : callIds(t.msgs);
    for (let i = t.msgs.length - 1; i >= 0; i--) {
      const m = t.msgs[i];
      let msg = null;
      if (m.k === "user") msg = { role: "user", content: m.text };
      else if (m.k === "ai" && flat) {
        const calls = (m.calls || []).map((c) => "→ " + c.name + " " + JSON.stringify(c.args)).join("\n");
        msg = { role: "assistant", content: [m.text, calls].filter(Boolean).join("\n") || "(no text)" };
      } else if (m.k === "ai") {
        const list = ids.ai.get(i) || [];
        const calls = (m.calls || []).map((c, j) => ({ c, id: list[j] })).filter((x) => ids.answered.has(x.id));
        msg = { role: "assistant", content: m.text || (calls.length ? "" : "(no text)") };
        if (calls.length) msg.tool_calls = calls.map(({ c, id }) => ({ id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args || {}) } }));
      } else if (m.k === "tool" && flat) msg = { role: "user", content: "Tool result " + m.name + (m.ref ? " " + m.ref : "") + ":\n" + clip(JSON.stringify(m.out), 4000) };
      else if (m.k === "tool" && ids.tool.has(i)) msg = { role: "tool", tool_call_id: ids.tool.get(i), content: clip(JSON.stringify(m.out), 4000) };
      if (!msg) continue;
      size += msg.content.length + (msg.tool_calls ? JSON.stringify(msg.tool_calls).length : 0);
      if (size > HISTORY_CHARS && out.length) break;
      out.unshift(msg);
    }
    while (out.length && out[0].role !== "user") out.shift();
  return out;
}
  let flatTools = false;
  async function prompt(t, system) {
    const ask = (flat) => kernel.call("mi.prompt", { messages: [{ role: "system", content: system }, ...toMessages(t, flat)], tools: TOOLS });
    if (flatTools) return ask(true);
    try { return await ask(false); } catch (e) {
      if (!t.msgs.some((m) => m.k === "tool")) throw e;
      const r = await ask(true);
      flatTools = true;
      return r;
    }
  }

  // ---- turns ---------------------------------------------------------------------------------
  async function prepare(tid, title, text, origin) {
    const t = (await getThread(tid)) || { id: tid, title: clip(title || text, 60), created: Date.now(), origin, msgs: [] };
    const cp = { writes: [], loose: [] };
    t.msgs.push({ k: "user", text, ts: Date.now(), cp, origin });
    busy = { thread: tid, round: 0, phase: "model", stop: false };
    await putThread(t);
    return { t, cp };
  }
  async function loop({ t, cp }) {
    let final = "";
    try {
      self = await kernel.call("mi.self");
  const cat = await kernel.catalog();
      readOnlyRefs = new Set(cat.cmds.filter((c) => c.readOnly).map((c) => c.key));
      const system = systemPrompt(cat.areas.map((a) => a.id));
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        if (busy.stop) { t.msgs.push({ k: "note", text: "Stopped." }); break; }
        busy.round = round;
        busy.phase = "model";
        const resp = await prompt(t, system);
        const calls = ((resp && resp.toolCalls) || []).map((tc) => ({ id: String(tc.id || "") || "c-" + U.uid(), name: tc.name, args: parseArgs(tc.arguments) }));
        t.msgs.push({ k: "ai", text: String((resp && resp.text) || ""), calls, ts: Date.now() });
        await putThread(t);
        if (!calls.length) { final = String((resp && resp.text) || ""); break; }
        for (const c of calls) {
          if (busy.stop) break;
          busy.phase = c.name === "eus_call" ? String(c.args.ref || "call") : c.name;
          const out = await runTool(c, cp);
          let raw = "";
          try { raw = JSON.stringify(out); } catch { raw = String(out); }
          const kept = raw.length > OUT_CHARS ? { ok: out.ok, clipped: clip(raw, OUT_CHARS) } : out;
          t.msgs.push({ k: "tool", id: c.id, name: c.name, ref: c.args.ref || c.args.query || "", ok: out.ok !== false, out: kept, ts: Date.now() });
          await putThread(t);
        }
        if (round === MAX_ROUNDS) t.msgs.push({ k: "note", text: "Stopped after " + MAX_ROUNDS + " rounds." });
      }
    } catch (e) {
      t.msgs.push({ k: "note", text: String((e && e.message) || e), err: true });
    } finally {
      busy = null;
      await putThread(t);
    }
    return final;
  }
  function submit(tid, title, text, origin) {
    pending++;
    const job = async () => { try { return await loop(await prepare(tid, title, text, origin)); } finally { pending--; } };
    const p = queue.then(job, job);
    queue = p.catch(() => {});
    return p;
  }

  // ---- checkpoints ---------------------------------------------------------------------------
  async function restore(tid, at) {
    if (busy || pending) throw new Error("busy — stop the agent first");
    const t = await getThread(tid);
    if (!t) throw new Error("no thread");
    const i = Number(at);
    const m = t.msgs[i];
    if (!m || m.k !== "user") throw new Error("not a checkpoint");
    const writes = [];
    const loose = new Set();
    for (const x of t.msgs.slice(i)) {
      if (x.k !== "user" || !x.cp) continue;
      writes.push(...(x.cp.writes || []));
      for (const r of x.cp.loose || []) loose.add(r);
    }
    const res = writes.length ? await kernel.call("mi.revert", { writes }) : [];
    t.msgs = t.msgs.slice(0, i);
    await putThread(t);
    return { text: m.text, reverted: res.filter((r) => r.ok).length, failed: res.filter((r) => !r.ok), loose: [...loose] };
  }

  // ---- routines ------------------------------------------------------------------------------
  function due(r, last, now) {
    if (!r.on) return false;
    if (r.at) {
      const [h, mm] = r.at.split(":").map(Number);
      const d = new Date(now);
      d.setHours(h, mm, 0, 0);
      return now >= d.getTime() && last < d.getTime();
    }
    return now - last >= Math.max(1, r.every) * 60000;
  }
  async function tick() {
    if (busy || pending) return;
    const now = Date.now();
    for (const r of self.routines || []) {
      const last = Number(await kernel.local.get(["routine", r.id])) || 0;
      if (!last && !r.at) { await kernel.local.set(["routine", r.id], now); continue; }
      if (!due(r, last, now)) continue;
      await kernel.local.set(["routine", r.id], now);
      submit("r-" + r.id, r.name, r.prompt, "routine").catch(() => {});
      return;
    }
  }
  setInterval(() => { tick().catch((e) => console.error("mi routine", id, e)); }, 30000);

  // ---- service -------------------------------------------------------------------------------
  const one = (p) => (p && typeof p === "object" && !Array.isArray(p) ? p : {});
  kernel.svc(id, {
    chat(p) {
      const o = one(p);
      const text = String(o.text || "").trim();
      if (!text) throw new Error("chat needs text");
      if (busy || pending) throw new Error("busy — " + (busy ? busy.phase : "queued work"));
      const tid = String(o.thread || "") || "t-" + U.uid();
      submit(tid, text, text, "user").catch(() => {});
      return { thread: tid };
    },
    async ask(p) {
      if (!self.expose) throw new Error(self.name + " does not take messages from other apps");
      const o = one(p);
      const text = String(o.text || "").trim();
      if (!text) throw new Error("ask needs text");
      return { text: await submit("inbox", "Inbox", text, "ask") };
    },
    async threads() {
      return (await loadIndex()).map((x) => Object.assign({}, x, { running: !!(busy && busy.thread === x.id) }));
    },
    async thread(p) {
      const t = await getThread(String(one(p).id || p || ""));
      if (!t) return null;
      return Object.assign(t, { running: busy && busy.thread === t.id ? { round: busy.round, phase: busy.phase } : null });
    },
    async removeThread(p) {
      const tid = String(one(p).id || p || "");
      if (busy && busy.thread === tid) throw new Error("thread is running");
      await kernel.local.del(tkey(tid));
      await saveIndex((await loadIndex()).filter((x) => x.id !== tid));
      return true;
    },
    restore(p) { const o = one(p); return restore(String(o.thread || ""), o.at); },
    stop() { if (busy) busy.stop = true; return !!busy; },
    status() { return { busy: busy ? { thread: busy.thread, round: busy.round, phase: busy.phase } : null, pending }; },
    async refresh() { self = await kernel.call("mi.self"); return true; },
    run(p) {
      const r = (self.routines || []).find((x) => x.id === String(one(p).routine || p || ""));
      if (!r) throw new Error("no routine");
      submit("r-" + r.id, r.name, r.prompt, "routine").catch(() => {});
      return { thread: "r-" + r.id };
    },
  }, {
    _hint: "agent " + self.name,
    chat: { hint: "start a turn {thread?, text}", sig: "<json>" },
    ask: { hint: "message this agent and wait for its answer {text}", sig: "<json>" },
    threads: { hint: "conversations", sig: "", readOnly: true },
    thread: { hint: "one conversation {id}", sig: "<json>", readOnly: true },
    removeThread: { hint: "delete a conversation {id}", sig: "<json>" },
    restore: { hint: "checkpoint restore {thread, at}", sig: "<json>" },
    stop: { hint: "stop the current turn", sig: "" },
    status: { hint: "busy?", sig: "", readOnly: true },
    refresh: { hint: "reload profile", sig: "" },
    run: { hint: "run a routine now {routine}", sig: "<json>" },
  });
}

// =============================================================================================
// MI home
// =============================================================================================
async function runHome() {
  const $ = (sel) => container.querySelector(sel);
  const call = (ref, p) => kernel.call(ref, p == null ? null : p);
  let cur = null;           // agent id
  let pane = "chat";        // chat | routines | profile
  let thread = "";
  let poll = 0;
  let lastStamp = null;
  let epUI = null;

container.innerHTML = `
<style>
  .mi{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
  .mi-hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .mi-hd b{font-size:15px}
  .mi-hd .sub{color:var(--lt-muted);font-size:11px}
  .mi-hd .sp{flex:1}
  .mi-back{background:transparent;border:0;color:var(--lt-accent);cursor:pointer;font-weight:700;font-size:16px;padding:0 4px}
  .mi-nav{flex:none;display:flex;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .mi-nav button{border:0;padding:9px 14px;background:transparent;font-weight:600;cursor:pointer;color:var(--lt-muted)}
  .mi-nav button.on{color:var(--lt-accent);box-shadow:inset 0 -2px 0 var(--lt-accent)}
  .mi-bd{flex:1;min-height:0;overflow:auto;padding:12px}
  .mi-bd.chat{display:flex;flex-direction:column;padding:0;overflow:hidden}
  .mi-btn{background:var(--lt-accent);color:#fff;border:0;border-radius:8px;padding:7px 12px;font-weight:600;cursor:pointer}
  .mi-btn.ghost{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border)}
  .mi-btn.danger{background:transparent;color:var(--lt-danger);border:1px solid var(--lt-border)}
  .mi-btn:disabled{opacity:.45;cursor:default}
  .mi-mute{color:var(--lt-muted);font-size:12px}
  .mi-card{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--lt-border);border-radius:10px;margin:0 0 8px;background:var(--lt-surface);cursor:pointer}
  .mi-card:hover{border-color:var(--lt-accent)}
  .mi-card .dot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--lt-border)}
  .mi-card .dot.on{background:var(--lt-ok)}
  .mi-card .body{flex:1;min-width:0}
  .mi-card .desc{color:var(--lt-muted);font-size:12px;margin-top:3px}
  .mi-card .tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
  .mi-card .tags span{font-size:11px;padding:1px 6px;border-radius:6px;background:var(--lt-surface-2);color:var(--lt-muted)}
  .mi-row{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
  .mi-field{margin:0 0 12px}
  .mi-field label{display:block;font-size:11px;color:var(--lt-muted);margin-bottom:4px;font-weight:600}
  .mi-field input,.mi-field textarea,.mi-field select{width:100%;box-sizing:border-box;border:1px solid var(--lt-border);border-radius:8px;padding:8px;background:var(--lt-surface-2);color:inherit;font:inherit}
  .mi-field textarea{min-height:90px;resize:vertical}
  .mi-field textarea.big{min-height:220px;font:12px var(--lt-mono)}
  .mi-chk{display:flex;gap:8px;align-items:center;margin:0 0 12px;cursor:pointer}
  .mi-tbar{flex:none;display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--lt-border)}
  .mi-tbar select{flex:1;min-width:0;border:1px solid var(--lt-border);border-radius:8px;padding:6px 8px;background:var(--lt-surface-2);color:inherit;font:inherit}
  .mi-log{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
  .mi-msg{max-width:92%;padding:8px 10px;border-radius:10px;white-space:pre-wrap;word-break:break-word;line-height:1.45}
  .mi-msg.user{align-self:flex-end;background:var(--lt-accent-soft);border:1px solid var(--lt-border)}
  .mi-msg.ai{align-self:flex-start;background:var(--lt-surface);border:1px solid var(--lt-border)}
  .mi-msg.note{align-self:center;font-size:12px;color:var(--lt-muted);background:transparent}
  .mi-msg.note.err{color:var(--lt-danger)}
  .mi-cp{display:flex;justify-content:flex-end;gap:8px;align-items:center;font-size:11px;color:var(--lt-muted)}
  .mi-cp button{border:0;background:transparent;color:var(--lt-accent);cursor:pointer;font:inherit;font-weight:600;padding:0}
  .mi-tool{align-self:flex-start;max-width:92%;font:11px var(--lt-mono);border:1px solid var(--lt-border);border-radius:8px;background:var(--lt-surface-2)}
  .mi-tool summary{cursor:pointer;padding:5px 8px;list-style:none}
  .mi-tool summary::-webkit-details-marker{display:none}
  .mi-tool.bad summary{color:var(--lt-danger)}
  .mi-tool pre{margin:0;padding:6px 8px;border-top:1px solid var(--lt-border);white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto}
  .mi-run{align-self:flex-start;font-size:12px;color:var(--lt-accent)}
  .mi-cmp{flex:none;display:flex;gap:8px;align-items:flex-end;padding:8px 12px max(8px,var(--lt-sab,0px));border-top:1px solid var(--lt-border);background:var(--lt-surface)}
  .mi-cmp textarea{flex:1;min-height:38px;max-height:180px;resize:none;box-sizing:border-box;border:1px solid var(--lt-border);border-radius:10px;padding:9px 10px;background:var(--lt-surface-2);color:inherit;font:inherit}
  .mi-rt{border:1px solid var(--lt-border);border-radius:10px;padding:10px 12px;margin:0 0 8px;background:var(--lt-surface)}
  .mi-rt .top{display:flex;gap:8px;align-items:center}
  .mi-rt .top b{flex:1;min-width:0}
  .mi-rt .p{color:var(--lt-muted);font-size:12px;margin-top:4px;white-space:pre-wrap}
  .mi-kv{font-size:12px;color:var(--lt-muted);margin:0 0 12px;line-height:1.6}
  .mi-kv b{color:var(--lt-text);font-weight:600}
</style>
<div class="mi">
  <div class="mi-hd" id="mi-hd"></div>
  <div class="mi-nav" id="mi-nav"></div>
  <div class="mi-bd" id="mi-bd"></div>
</div>`;

  const hd = $("#mi-hd");
  const nav = $("#mi-nav");
  const bd = $("#mi-bd");
  const fail = (e) => LT.ui.fail ? LT.ui.fail(e) : LT.ui.alert(String((e && e.message) || e));
  function stopPoll() { clearInterval(poll); poll = 0; }

  function reachText(list) {
    if (!Array.isArray(list) || list.includes("*")) return "everything";
    return list.map((x) => (x === "@workspace" ? "workspace" : "/" + x)).join(", ");
  }
  async function agents() { return (await call("mi.list")) || []; }
  async function agent(id) { return (await agents()).find((a) => a.id === id) || null; }

  function paintNav(items, on, go) {
    nav.style.display = items.length ? "" : "none";
    nav.innerHTML = items.map(([k, label]) => `<button type="button" data-k="${k}" class="${k === on ? "on" : ""}">${esc(label)}</button>`).join("");
    for (const b of nav.querySelectorAll("button")) b.onclick = () => go(b.dataset.k);
  }
  function show(view) {
    stopPoll();
    if (epUI) { try { epUI.destroy(); } catch {} epUI = null; }
    bd.className = "mi-bd";
    if (view === "agent") return paintAgent();
    if (view === "new") return paintNew();
    hd.innerHTML = `<b>MI</b><span class="sub">${esc(tr("Agents that live in EUS", "住在 EUS 裡的代理", "住在 EUS 里的代理"))}</span>`;
    paintNav([["agents", tr("Agents", "代理", "代理")], ["endpoints", tr("Endpoints", "端點", "端点")]], view, (k) => show(k));
    if (view === "endpoints") return paintEndpoints();
    return paintAgents();
  }
  function open(id, p) { cur = id; pane = p || "chat"; thread = ""; show("agent"); }

  // ---- agents --------------------------------------------------------------------------------
  async function paintAgents() {
    const list = await agents();
    const eps = await call("mi.endpoints").catch(() => []);
    bd.innerHTML = `
      ${eps.some((e) => e.on && e.hasSecret) || eps.some((e) => e.on && e.kind === "local") ? "" : `<div class="mi-card" id="mi-no-ep"><div class="body"><b>Add a model endpoint</b><div class="desc">Agents think through your own LLM endpoint. Secrets stay on this device.</div></div></div>`}
      <div id="mi-list"></div>
      <div class="mi-row"><button type="button" class="mi-btn ghost" id="mi-new">+ Agent</button></div>`;
    const ep = $("#mi-no-ep");
    if (ep) ep.onclick = () => show("endpoints");
    const box = $("#mi-list");
    box.innerHTML = list.length ? list.map((a) => {
      const tags = [
        a.routines.length && a.routines.length + " routine" + (a.routines.length > 1 ? "s" : ""),
        a.background && "background",
        a.expose && "takes messages",
        a.parent && "child of " + a.parent,
      ].filter(Boolean);
      return `<div class="mi-card" data-id="${esc(a.id)}"><span class="dot${a.live ? " on" : ""}"></span><div class="body">`
        + `<b>${esc(a.name)}</b><div class="desc">${esc(a.description || "—")}</div>`
        + (tags.length ? `<div class="tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : "")
        + `</div></div>`;
    }).join("") : `<div class="mi-mute" style="margin-bottom:10px">No agents yet.</div>`;
    for (const c of box.querySelectorAll(".mi-card")) c.onclick = () => open(c.dataset.id);
    $("#mi-new").onclick = () => show("new");
  }

  // ---- + Agent: blank · community packages · share yours ------------------------------------
  async function paintNew() {
    hd.innerHTML = `<button type="button" class="mi-back" id="mi-back">‹</button><b>New agent</b><span class="sub">Blank, community packages, or share one you have</span>`;
    nav.style.display = "none";
    $("#mi-back").onclick = () => show("agents");
    const pkgs = await call("mi.packages").catch(() => []);
    const mine = await agents();
    const installed = new Set(mine.map((a) => (a.pkg && a.pkg.join("/")) || ""));
    bd.innerHTML = `
      <div class="mi-row"><button type="button" class="mi-btn" id="mi-blank">Blank agent</button><span class="mi-mute">Empty instructions — you fill them in.</span></div>
      <div class="mi-mute" style="margin:14px 0 8px;font-weight:600">Community packages</div>
      <div class="mi-mute" style="margin-bottom:10px">Friends share these under /hub/mi. Installing makes a private copy; access is a starting point you can change.</div>
      <div id="mi-pk"></div>
      <div class="mi-mute" style="margin:18px 0 8px;font-weight:600">Share an agent you have</div>
      <div class="mi-mute" style="margin-bottom:10px">Signs a package to /hub/mi. Instructions, access and routines go public; chats and workspace stay private.</div>
      <div id="mi-share"></div>`;
    $("#mi-blank").onclick = async () => {
      const name = await LT.ui.prompt("Agent name", "");
      if (!name || !String(name).trim()) return;
      try {
        const a = await call("mi.create", { name: String(name).trim(), instructions: "" });
        open(a.id, "profile");
      } catch (e) { fail(e); }
    };
    const box = $("#mi-pk");
    box.innerHTML = pkgs.length ? pkgs.map((p, i) => {
      const r = p.reach || {};
      const on = installed.has(p.path.join("/"));
      return `<div class="mi-card" data-i="${i}" style="cursor:default"><div class="body"><b>${esc(p.name)}</b>`
        + `<div class="desc">${esc(p.description || "—")}</div>`
        + `<div class="tags"><span>/${esc(p.path.join("/"))}</span><span>reads ${esc(reachText(r.read))}</span><span>writes ${esc(reachText(r.write))}</span></div></div>`
        + (on ? `<span class="mi-mute">Installed</span>` : `<button type="button" class="mi-btn" data-i="${i}">Install</button>`)
        + `</div>`;
    }).join("") : `<div class="mi-mute">No packages under /hub/mi.</div>`;
    for (const b of box.querySelectorAll("button[data-i]")) {
      b.onclick = async () => {
        b.disabled = true;
        try { const a = await call("mi.create", { from: pkgs[+b.dataset.i].path }); open(a.id); }
        catch (e) { b.disabled = false; fail(e); }
      };
    }
    const share = $("#mi-share");
    share.innerHTML = mine.length ? mine.map((a) =>
      `<div class="mi-card" style="cursor:default"><div class="body"><b>${esc(a.name)}</b>`
      + `<div class="desc">${esc(a.description || "—")}</div></div>`
      + `<button type="button" class="mi-btn ghost" data-pub="${esc(a.id)}">Share</button></div>`
    ).join("") : `<div class="mi-mute">No agents to share yet.</div>`;
    for (const b of share.querySelectorAll("[data-pub]")) {
      b.onclick = async () => {
        const a = mine.find((x) => x.id === b.dataset.pub);
        if (!a) return;
        if (!(await LT.ui.confirm("Publish “" + a.name + "” as a package under /hub/mi?\n\nFriends who sync /hub will see its instructions, access and routines. Chats and workspace stay private."))) return;
        b.disabled = true;
        try {
          const r = await call("mi.publish", { id: a.id });
          LT.ui.alert("Published /" + r.path.join("/"));
          paintNew();
        } catch (e) { b.disabled = false; fail(e); }
      };
    }
  }

  // ---- endpoints -----------------------------------------------------------------------------
  async function paintEndpoints() {
    const providers = await call("mi.providers");
    const label = Object.fromEntries(providers.map((p) => [p.id, p.label]));
    const fields = () => [
      { k: "label", type: "text", label: "name" },
      { k: "kind", type: "select", options: providers.map((p) => p.id), label: "provider" },
    { k: "baseUrl", type: "text", label: "base URL", span: true },
    { k: "model", type: "text", label: "model", span: true },
      { k: "apiKey", type: "secret", label: "API key", hint: "this device only", from: () => "", to: (v) => ({ _keyDraft: v }) },
    ];
    const toItem = (ep) => ({
    id: ep.id, name: ep.label || ep.id, on: ep.on !== false,
    label: ep.label, kind: ep.kind, baseUrl: ep.baseUrl, model: ep.model,
      note: ep.kind === "device" ? "on this device · text only" : (ep.id === "openrouter" ? "official EUS · $1 · auto" : (ep.hasSecret ? "secret on this device" : "no secret yet")),
      detail: [label[ep.kind] || ep.kind, ep.model, ep.baseUrl].filter(Boolean).join(" · "),
      fields,
    });
    const items = async () => (await call("mi.endpoints")).map(toItem);
    const save = async (list) => {
      for (const it of list) if (it._keyDraft != null && String(it._keyDraft).trim()) await call("mi.setKey", { id: it.id, key: String(it._keyDraft).trim() });
      await call("mi.setEndpoints", { endpoints: list.map((it) => ({ id: it.id, label: it.label || it.name, kind: it.kind, baseUrl: it.baseUrl, model: it.model, on: !!it.on })) });
      return items();
    };
    bd.innerHTML = `<div id="mi-ep"></div>`;
    epUI = LT.ui.settings({
      mount: $("#mi-ep"),
    groups: [{
        part: "endpoints", title: "Model endpoints", fields: [], open: true,
        why: "your LLM interfaces · keys never leave this device",
        note: "An agent uses the endpoint picked in its Profile, else the first live one. OpenRouter is the official default (auto, $1).",
      rows: [{
          items, ordered: true, removable: true, toggleable: true,
          emptyText: "No endpoints — agents cannot think yet",
        addable: {
          label: "Add endpoint",
            choices: () => providers.map((p) => ({ id: p.id, label: p.label })),
          build: async (kind) => {
              const p = providers.find((x) => x.id === kind) || providers[0];
              return toItem({ id: "ep-" + U.uid(), label: p.label, kind: p.id, baseUrl: p.baseUrl, model: p.model, on: true });
            },
          },
          onChange: save,
          onFlush: save,
      }],
    }],
      read: async () => ({ endpoints: await call("mi.endpoints") }),
      where: async () => ({ endpoints: "private MI folder · secrets on this device" }),
      save: async () => { await epUI.row("endpoints").flush(); return "saved"; },
    });
  }

  // ---- one agent -----------------------------------------------------------------------------
  async function paintAgent() {
    const a = await agent(cur);
    if (!a) return show("agents");
    call("mi.start", { id: a.id }).catch((e) => console.error("mi.start", e));
    hd.innerHTML = `<button type="button" class="mi-back" id="mi-back">‹</button><b>${esc(a.name)}</b><span class="sub">${esc(a.description || "")}</span><span class="sp"></span>`
      + `<button type="button" class="mi-btn ghost" id="mi-acc" title="Access, reach and records">Access</button>`;
    $("#mi-back").onclick = () => show("agents");
    $("#mi-acc").onclick = () => call("perm.panel", [a.path]).then(() => (pane === "profile" ? paintAgent() : null)).catch(fail);
    paintNav([["chat", "Chat"], ["routines", "Routines"], ["profile", "Profile"]], pane, (k) => { pane = k; paintAgent(); });
    stopPoll();
    bd.className = "mi-bd";
    if (pane === "routines") return paintRoutines(a);
    if (pane === "profile") return paintProfile(a);
    return paintChat(a);
  }

  // ---- chat ----------------------------------------------------------------------------------
  async function svc(a, m, p) {
    for (let i = 0; i < 20; i++) {
      try { return await call(a.id + "." + m, p); }
      catch (e) {
        if (!/no svc/.test(String(e && e.message))) throw e;
        await call("mi.start", { id: a.id });
        await U.sleep(250);
      }
    }
    throw new Error(a.name + " is not running");
  }
  function renderMsgs(t) {
    if (!t || !t.msgs.length) return `<div class="mi-mute" style="align-self:center;margin-top:24px">Say what you need. Every message is a checkpoint you can restore.</div>`;
    const out = [];
    t.msgs.forEach((m, i) => {
      if (m.k === "user") {
        const n = m.cp ? (m.cp.writes || []).length : 0;
        out.push(`<div class="mi-msg user">${esc(m.text)}</div>`
          + `<div class="mi-cp">${m.origin && m.origin !== "user" ? esc(m.origin) + " · " : ""}${n ? n + " change" + (n > 1 ? "s" : "") + " · " : ""}<button type="button" data-cp="${i}">Restore</button></div>`);
      } else if (m.k === "ai") {
        if (m.text) out.push(`<div class="mi-msg ai">${esc(m.text)}</div>`);
      } else if (m.k === "tool") {
        out.push(`<details class="mi-tool${m.ok ? "" : " bad"}"><summary>${m.ok ? "✓" : "✗"} ${esc(m.name === "eus_can" ? "can " + (m.ref || "") : m.name === "eus_catalog" ? "catalog " + (m.ref || "") : m.ref || m.name)}</summary><pre>${esc(JSON.stringify(m.out, null, 2))}</pre></details>`);
      } else if (m.k === "note") {
        out.push(`<div class="mi-msg note${m.err ? " err" : ""}">${esc(m.text)}</div>`);
      }
    });
    if (t.running) out.push(`<div class="mi-run">● ${esc(t.running.phase === "model" ? "thinking" : t.running.phase)} · round ${t.running.round}</div>`);
    return out.join("");
  }
  async function paintChat(a) {
    bd.className = "mi-bd chat";
    bd.innerHTML = `
      <div class="mi-tbar"><select id="mi-th"></select><button type="button" class="mi-btn ghost" id="mi-tnew">New</button><button type="button" class="mi-btn ghost" id="mi-tdel" title="Delete conversation">✕</button></div>
      <div class="mi-log" id="mi-log"></div>
      <div class="mi-cmp"><textarea id="mi-in" rows="1" placeholder="Message ${esc(a.name)}…"></textarea><button type="button" class="mi-btn" id="mi-send">Send</button></div>`;
    const sel = $("#mi-th");
    const log = $("#mi-log");
    const input = $("#mi-in");
    const send = $("#mi-send");
    let running = false;

    const threads = await svc(a, "threads").catch(() => []);
    if (!thread && threads.length) thread = threads[0].id;
    sel.innerHTML = `<option value="">New conversation</option>` + threads.map((t) =>
      `<option value="${esc(t.id)}"${t.id === thread ? " selected" : ""}>${esc((t.origin === "routine" ? "⟳ " : t.origin === "ask" ? "✉ " : "") + t.title)}</option>`).join("");
    sel.onchange = () => { thread = sel.value; lastStamp = null; refresh(); };
    $("#mi-tnew").onclick = () => { thread = ""; sel.value = ""; lastStamp = null; refresh(); input.focus(); };
    $("#mi-tdel").onclick = async () => {
      if (!thread || !(await LT.ui.confirm("Delete this conversation? Files stay as they are."))) return;
      try { await svc(a, "removeThread", { id: thread }); thread = ""; paintChat(a); } catch (e) { fail(e); }
    };

    function setRunning(on) {
      running = on;
      send.textContent = on ? "Stop" : "Send";
      send.classList.toggle("danger", on);
    }
    async function refresh() {
      const t = thread ? await svc(a, "thread", { id: thread }).catch(() => null) : null;
      const stamp = t ? t.updated + ":" + (t.running ? t.running.round + t.running.phase : "") : "";
      if (stamp !== lastStamp) {
        const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        log.innerHTML = renderMsgs(t);
        if (atEnd || lastStamp == null) log.scrollTop = log.scrollHeight;
        lastStamp = stamp;
        for (const b of log.querySelectorAll("[data-cp]")) b.onclick = () => restoreAt(+b.dataset.cp);
      }
      const st = await svc(a, "status").catch(() => null);
      setRunning(!!(st && (st.busy || st.pending)));
      if (!running && poll) { stopPoll(); paintThreadsSoon(); }
    }
    function paintThreadsSoon() {
      svc(a, "threads").then((list) => {
        const keep = sel.value;
        sel.innerHTML = `<option value="">New conversation</option>` + list.map((t) =>
          `<option value="${esc(t.id)}"${t.id === (thread || keep) ? " selected" : ""}>${esc((t.origin === "routine" ? "⟳ " : t.origin === "ask" ? "✉ " : "") + t.title)}</option>`).join("");
      }).catch(() => {});
    }
    function startPoll() { stopPoll(); poll = setInterval(() => { refresh().catch(() => {}); }, 800); }
    async function restoreAt(i) {
      const t = await svc(a, "thread", { id: thread });
      const later = t.msgs.slice(i).filter((m) => m.k === "user" && m.cp);
      const n = later.reduce((s, m) => s + (m.cp.writes || []).length, 0);
      const loose = [...new Set(later.flatMap((m) => m.cp.loose || []))];
      const ok = await LT.ui.confirm("Restore to before this message?\n\n"
        + (n ? n + " file change" + (n > 1 ? "s" : "") + " will be put back." : "No file changes to put back.")
        + (loose.length ? "\nNot undoable: " + loose.join(", ") : ""));
      if (!ok) return;
      try {
        const r = await svc(a, "restore", { thread, at: i });
        input.value = r.text || "";
        lastStamp = null;
        await refresh();
        input.focus();
        if (r.failed && r.failed.length) LT.ui.alert(r.failed.length + " change(s) could not be restored.");
      } catch (e) { fail(e); }
    }
    async function go() {
      if (running) { await svc(a, "stop").catch(() => {}); return; }
      const text = input.value.trim();
      if (!text) return;
      try {
        const r = await svc(a, "chat", { thread, text });
        input.value = "";
        input.style.height = "";
        thread = r.thread;
        setRunning(true);
        lastStamp = null;
        startPoll();
        paintThreadsSoon();
      } catch (e) { fail(e); }
    }
    send.onclick = go;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); }
    });
    input.addEventListener("input", () => { input.style.height = ""; input.style.height = Math.min(180, input.scrollHeight) + "px"; });
    lastStamp = null;
    await refresh();
    if (running) startPoll();
  }

  // ---- routines ------------------------------------------------------------------------------
  async function paintRoutines(a) {
    const when = (r) => (r.at ? "daily at " + r.at : "every " + r.every + " min");
    bd.innerHTML = `
      <div class="mi-kv">Routines are tasks ${esc(a.name)} runs on its own. They need it running: ${a.background ? "<b>background is on</b>." : "turn on background so they run while MI is closed."}</div>
      ${a.background ? "" : `<div class="mi-row"><button type="button" class="mi-btn ghost" id="mi-bg">Run in background</button></div>`}
      <div id="mi-rts"></div>
      <div class="mi-row"><button type="button" class="mi-btn ghost" id="mi-radd">+ Routine</button></div>`;
    const bg = $("#mi-bg");
    if (bg) bg.onclick = () => call("mi.start", { id: a.id, background: true }).then(paintAgent).catch(fail);
    const box = $("#mi-rts");
    const save = (list) => call("mi.update", { id: a.id, routines: list }).then(paintAgent).catch(fail);
    box.innerHTML = a.routines.length ? a.routines.map((r, i) => `
      <div class="mi-rt"><div class="top"><b>${esc(r.name)}</b><span class="mi-mute">${esc(when(r))}</span>
        <button type="button" class="mi-btn${r.on ? "" : " ghost"}" data-on="${i}">${r.on ? "On" : "Off"}</button>
        <button type="button" class="mi-btn ghost" data-run="${i}">Run</button>
        <button type="button" class="mi-btn ghost" data-ed="${i}">Edit</button>
        <button type="button" class="mi-btn danger" data-rm="${i}">✕</button></div>
        <div class="p">${esc(r.prompt)}</div></div>`).join("") : `<div class="mi-mute" style="margin-bottom:10px">No routines.</div>`;
    const list = a.routines.map((r) => Object.assign({}, r));
    for (const b of box.querySelectorAll("[data-on]")) b.onclick = () => { list[+b.dataset.on].on = !list[+b.dataset.on].on; save(list); };
    for (const b of box.querySelectorAll("[data-rm]")) b.onclick = async () => {
      if (!(await LT.ui.confirm("Delete routine “" + list[+b.dataset.rm].name + "”?"))) return;
      list.splice(+b.dataset.rm, 1);
      save(list);
    };
    for (const b of box.querySelectorAll("[data-run]")) b.onclick = async () => {
      try { const r = await svc(a, "run", { routine: list[+b.dataset.run].id }); thread = r.thread; pane = "chat"; paintAgent(); }
      catch (e) { fail(e); }
    };
    for (const b of box.querySelectorAll("[data-ed]")) b.onclick = () => editRoutine(list[+b.dataset.ed], (r) => { list[+b.dataset.ed] = r; save(list); });
    $("#mi-radd").onclick = () => editRoutine(null, (r) => { list.push(r); save(list); });
  }
  function editRoutine(r, done) {
    const cur0 = r || { name: "", prompt: "", every: 60, at: "", on: true };
    bd.innerHTML = `
      <div class="mi-field"><label>Name</label><input id="mi-rn" value="${esc(cur0.name)}"></div>
      <div class="mi-field"><label>What to do</label><textarea id="mi-rp">${esc(cur0.prompt)}</textarea></div>
      <div class="mi-field"><label>When</label><select id="mi-rw"><option value="every"${cur0.at ? "" : " selected"}>Every N minutes</option><option value="at"${cur0.at ? " selected" : ""}>Daily at a time</option></select></div>
      <div class="mi-field" id="mi-rwe"><label>Minutes</label><input id="mi-re" type="number" min="1" value="${esc(cur0.every || 60)}"></div>
      <div class="mi-field" id="mi-rwa"><label>Time</label><input id="mi-ra" type="time" value="${esc(cur0.at || "09:00")}"></div>
      <div class="mi-row"><button type="button" class="mi-btn" id="mi-rs">Save</button><button type="button" class="mi-btn ghost" id="mi-rc">Cancel</button></div>`;
    const sync = () => { const at = $("#mi-rw").value === "at"; $("#mi-rwe").style.display = at ? "none" : ""; $("#mi-rwa").style.display = at ? "" : "none"; };
    $("#mi-rw").onchange = sync;
    sync();
    $("#mi-rc").onclick = () => paintAgent();
    $("#mi-rs").onclick = () => {
      const prompt = $("#mi-rp").value.trim();
      if (!prompt) return LT.ui.alert("say what the routine should do");
      const at = $("#mi-rw").value === "at";
      done(Object.assign({}, cur0, {
        name: $("#mi-rn").value.trim() || prompt.slice(0, 40), prompt,
        every: at ? 0 : Math.max(1, +$("#mi-re").value || 60), at: at ? $("#mi-ra").value : "",
      }));
    };
  }

  // ---- profile -------------------------------------------------------------------------------
  async function paintProfile(a) {
    const eps = await call("mi.endpoints").catch(() => []);
    const acc = a.access || {};
    bd.innerHTML = `
      <div class="mi-field"><label>Name</label><input id="mi-pn" value="${esc(a.name)}"></div>
      <div class="mi-field"><label>Description</label><input id="mi-pd" value="${esc(a.description)}"></div>
      <div class="mi-field"><label>Instructions</label><textarea id="mi-pi" class="big" placeholder="Who this agent is and how it should work. It can rewrite this itself.">${esc(a.instructions)}</textarea></div>
      <div class="mi-field"><label>Model endpoint</label><select id="mi-pe"><option value="">First live endpoint</option>${eps.map((e) =>
        `<option value="${esc(e.id)}"${a.endpointId === e.id ? " selected" : ""}>${esc(e.label || e.id)}${e.on ? "" : " (off)"}</option>`).join("")}</select></div>
      <label class="mi-chk"><input type="checkbox" id="mi-px"${a.expose ? " checked" : ""}> Other apps and agents may message it (<code>${esc(a.id)}.ask</code>)</label>
      <div class="mi-row"><button type="button" class="mi-btn" id="mi-ps">Save</button><span class="mi-mute" id="mi-pm"></span></div>
      <div class="mi-kv">
        Access: write <b>${esc(acc.write)}</b> · network <b>${esc(acc.net)}</b> · reads <b>${esc(reachText(a.reach && a.reach.read))}</b> · writes <b>${esc(reachText(a.reach && a.reach.write))}</b><br>
        Workspace: <b>/${esc(a.workspace.join("/"))}</b>${a.pkg ? `<br>From package: <b>/${esc(a.pkg.join("/"))}</b>` : ""}${a.parent ? `<br>Spawned by: <b>${esc(a.parent)}</b>` : ""}
      </div>
      <div class="mi-row">
        <button type="button" class="mi-btn ghost" id="mi-pw">Open workspace</button>
        <span class="sp" style="flex:1"></span>
        <button type="button" class="mi-btn danger" id="mi-pr">Remove</button>
      </div>`;
    $("#mi-ps").onclick = async () => {
      try {
        await call("mi.update", {
          id: a.id, name: $("#mi-pn").value, description: $("#mi-pd").value,
          instructions: $("#mi-pi").value, endpointId: $("#mi-pe").value, expose: $("#mi-px").checked,
        });
        $("#mi-pm").textContent = "saved";
        hd.querySelector("b").textContent = $("#mi-pn").value.trim() || a.id;
      } catch (e) { fail(e); }
    };
    $("#mi-pw").onclick = () => {
      const filer = (LT.DEFAULTS && LT.DEFAULTS.filerPath) || ["hub", "engine", "filer"];
      call("shell.open", [filer, { title: a.name, start: a.workspace }]).catch(fail);
    };
    $("#mi-pr").onclick = async () => {
      if (!(await LT.ui.confirm("Remove “" + a.name + "”" + " and any agents it spawned?"))) return;
      const ws = await LT.ui.confirm("Also delete its workspace?\n\n/" + a.workspace.join("/"));
      try { await call("mi.remove", { id: a.id, workspace: ws }); show("agents"); } catch (e) { fail(e); }
    };
  }

  const want = String(tgt.cmd || "").trim();
  if (want && (await agent(want))) open(want);
  else show("agents");

const iv = setInterval(() => {
    if (!container.isConnected) { clearInterval(iv); stopPoll(); if (epUI) epUI.destroy(); }
}, 2000);
}
});
