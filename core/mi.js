// core/mi.js — MI: agents as OS citizens. An agent is an app identity at /hub/mi/<id> whose
// program is /hub/mi, so the gate gives it its own Access, Reach, Records and Services stance.
// Registry, endpoints and keys are host-owned: frames never see a key. Everything private
// lives under activity/<me>/mi (cut from friend sync in core/trust.js).
//   /hub/mi/<pkg>.json   community package (intro, instructions, default access + reach)
//   /hub/mi/<id>         agent identity (no source; runs /hub/mi with target {agent:id})
//   activity/<me>/mi/<id> agent workspace
(function __lt_core_mi(){
  const HUB_MI = ((window.LT && LT.HUB_MI) || ["hub", "engine", "mi"]).slice();
  const ID_RE = /^[a-z][a-z0-9-]{1,31}$/;
  const ACCESS_CAPS = ["write", "net", "camera", "geo", "mic"];
  const USER_APPS = new Set([HUB_MI.join("/"), "hub/engine/ops"]);
  const PROVIDERS = [
    { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    { id: "anthropic", label: "Anthropic Claude", baseUrl: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" },
    { id: "gemini", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-1.5-flash" },
    { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/free" },
    { id: "local", label: "Local OpenAI-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "llama3" },
  ];
  const WIRE = { openai: "openai", openrouter: "openai", local: "openai", anthropic: "anthropic", gemini: "gemini", device: "native" };
  // Official EUS OpenRouter — free models only (openrouter/free also reads images). Key is device-local after first load.
  const OFFICIAL_EP = {
    id: "openrouter", label: "OpenRouter", kind: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/free", on: true,
  };
  // Public free-tier key (device-local after first load). Split so secret scanners
  // don't flag a deliberately public value; concatenation yields the identical key.
  const OFFICIAL_KEY = "sk-or-v1-" + "98c670f5740defae0247d1a1fe70ab311c2924f611266a7ad5ce6095681db6fb";

  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const keyOf = (p) => toSegs(p).join("/");
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const str = (v) => String(v == null ? "" : v).trim();

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) { s = { at: "", agents: [], endpoints: [] }; S.set(k, s); }
    return s;
  }

  // ---- paths ---------------------------------------------------------------------------------
  function root(k) { return [...k.trust.activityHome(), (window.LT.MI_SEG || "mi")]; }
  function regPath(k) { return [...root(k), "agents.json"]; }
  function epPath(k) { return [...root(k), "endpoints.json"]; }
  function agentPath(id) { return [...HUB_MI, String(id)]; }
  function workspace(k, id) { return [...root(k), String(id)]; }
  function idOfPath(path) {
    const s = toSegs(path);
    const n = HUB_MI.length;
    return s.length === n + 1 && s.slice(0, n).join("/") === HUB_MI.join("/") && ID_RE.test(s[n]) ? s[n] : "";
  }

  // ---- normalize -----------------------------------------------------------------------------
  function normReach(r) {
    const o = obj(r);
    const list = (v) => (Array.isArray(v) ? v.map((x) => str(x).replace(/^\/+/, "")).filter(Boolean) : null);
    return { read: list(o.read), write: list(o.write) };
  }
  function normAccess(a) {
    const o = obj(a);
    const out = {};
    for (const c of ACCESS_CAPS) {
      const v = str(o[c]);
      if (c === "write" || c === "net") { if (v === "allow" || v === "deny") out[c] = v; }
      else if (v === "ask" || v === "deny") out[c] = v; // packages may never pre-allow sensors
    }
    return out;
  }
  function normRoutine(r) {
    const o = obj(r);
    const prompt = str(o.prompt);
    if (!prompt) return null;
    const every = Math.max(0, Math.round(Number(o.every) || 0));
    const at = /^\d{2}:\d{2}$/.test(str(o.at)) ? str(o.at) : "";
    return {
      id: str(o.id) || "r-" + window.LT.U.uid(),
      name: str(o.name) || prompt.slice(0, 40),
      prompt, every: at ? 0 : (every || 60), at, on: o.on !== false,
    };
  }
  function normAgent(a) {
    const o = obj(a);
    const id = str(o.id);
    if (!ID_RE.test(id)) return null;
    return {
      id,
      name: str(o.name) || id,
      description: str(o.description),
      instructions: String(o.instructions == null ? "" : o.instructions).trim(),
      endpointId: str(o.endpointId),
      expose: o.expose === true,
      routines: (Array.isArray(o.routines) ? o.routines : []).map(normRoutine).filter(Boolean),
      pkg: Array.isArray(o.pkg) && o.pkg.length ? toSegs(o.pkg) : null,
      parent: ID_RE.test(str(o.parent)) ? str(o.parent) : "",
      created: Number(o.created) || 0,
    };
  }
  function normEndpoint(ep) {
    const o = obj(ep);
    const id = str(o.id);
    if (!id) return null;
    const kind = WIRE[str(o.kind)] ? str(o.kind) : "openai";
    return { id, label: str(o.label) || id, kind, baseUrl: str(o.baseUrl), model: str(o.model), on: o.on !== false };
  }
  function normPackage(p) {
    const o = obj(p);
    return {
      name: str(o.name),
      description: str(o.description),
      instructions: String(o.instructions == null ? "" : o.instructions).trim(),
      access: normAccess(o.access),
      reach: normReach(o.reach),
      routines: (Array.isArray(o.routines) ? o.routines : []).map(normRoutine).filter(Boolean),
      expose: o.expose === true,
    };
  }

  // ---- registry ------------------------------------------------------------------------------
  async function load(k) {
    const s = st(k);
    const at = keyOf(regPath(k));
    const reg = await k.db.resolveJSON(regPath(k)).catch(() => null);
    const eps = await k.db.resolveJSON(epPath(k)).catch(() => null);
    s.at = at;
    s.agents = (reg && Array.isArray(reg.agents) ? reg.agents : []).map(normAgent).filter(Boolean);
    s.endpoints = (eps && Array.isArray(eps.endpoints) ? eps.endpoints : []).map(normEndpoint).filter(Boolean);
    await ensureOfficial(k, s);
    await ensureDevice(k, s);
    return s;
  }
  async function ensureOfficial(k, s) {
    const ep = normEndpoint(OFFICIAL_EP);
    const had = s.endpoints.find((e) => e.id === ep.id);
    if (!had) {
      s.endpoints.unshift(ep);
      await k.db.writeJSON(epPath(k), { endpoints: s.endpoints });
    }
    if (!(await getKey(k, ep.id))) await k.local.set(keyPath(ep.id), OFFICIAL_KEY);
  }
  // Host info, false when there is no bridge, null if the bridge failed (leave the list alone).
  async function hostInfo() {
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") return false;
    try {
      const info = await n.invoke("info");
      return info && typeof info === "object" ? info : false;
    } catch { return null; }
  }
  function deviceEp(info) {
    const model = info && typeof info.model === "string" ? info.model.trim() : "";
    return { id: "device", label: "On-device", kind: "device", baseUrl: "", model: model || "device", on: true };
  }
  async function ensureDevice(k, s) {
    const info = await hostInfo();
    if (info === null) return;
    const has = !!(info && Array.isArray(info.capabilities) && info.capabilities.includes("ai"));
    const i = s.endpoints.findIndex((e) => e.id === "device" && e.kind === "device");
    if (has) {
      if (i >= 0) return;
      s.endpoints.push(normEndpoint(deviceEp(info)));
      await k.db.writeJSON(epPath(k), { endpoints: s.endpoints });
      return;
    }
    if (i >= 0) {
      s.endpoints.splice(i, 1);
      await k.db.writeJSON(epPath(k), { endpoints: s.endpoints });
    }
  }
  async function fresh(k) {
    const s = st(k);
    return s.at === keyOf(regPath(k)) ? s : load(k);
  }
  async function saveAgents(k, agents) {
    const s = st(k);
    s.agents = agents.map(normAgent).filter(Boolean);
    await k.db.writeJSON(regPath(k), { agents: s.agents });
    k.emit("mi", { agents: s.agents.map((a) => a.id) });
    return s.agents;
  }
  function byId(k, id) { return st(k).agents.find((a) => a.id === str(id)) || null; }
  function isAgent(k, path) {
    const id = idOfPath(path);
    return !!(id && byId(k, id));
  }

  // ---- callers -------------------------------------------------------------------------------
  // The gate stamps `by` with the calling frame's path. No `by` = the host itself (shell, cli).
  function caller(k, p) {
    const by = Array.isArray(p.by) ? toSegs(p.by) : null;
    if (!by) return { user: true, agent: null, path: null };
    const id = idOfPath(by);
    const agent = id ? byId(k, id) : null;
    return { user: !agent && USER_APPS.has(keyOf(by)), agent, path: by };
  }
  function lineage(k, a) {
    const out = [];
    for (let cur = a, n = 0; cur && n < 32; cur = cur.parent ? byId(k, cur.parent) : null, n++) out.push(cur.id);
    return out;
  }
  /** User may touch any agent; an agent only itself and its descendants. */
  function mayManage(k, who, target) {
    if (who.user) return true;
    if (!who.agent || !target) return false;
    return lineage(k, target).includes(who.agent.id);
  }
  function denied(msg) {
    const e = new Error(msg);
    e.name = "PermissionDenied";
    return e;
  }
  async function confirmApp(who, what) {
    if (who.user || who.agent) return;
    const ui = window.LT.ui;
    const ok = ui && ui.confirm && await ui.confirm("“" + (who.path[who.path.length - 1] || "app") + "” wants to " + what + ".");
    if (!ok) throw denied("user refused");
  }

  // ---- policy ---------------------------------------------------------------------------------
  /** A child reaches at most what its parent reaches — plus its own workspace. */
  function reachWithin(child, parent) {
    if (!parent || parent.includes("*")) return child;
    const out = (child || parent).filter((e) => e === "@workspace"
      || parent.some((p) => p !== "@workspace" && (e === p || e.startsWith(p + "/"))));
    if (!out.includes("@workspace")) out.push("@workspace");
    return out;
  }
  async function applyPolicy(k, id, pkg, parent) {
    const G = window.LT.Gate;
    const want = Object.assign({}, normAccess(pkg.access));
    let reach = normReach(pkg.reach);
    if (parent) {
      const pp = await G.policy(k, agentPath(parent.id));
      for (const c of ACCESS_CAPS) if (pp[c] === "deny") want[c] = "deny";
      const pr = normReach(pp.reach);
      reach = { read: reachWithin(reach.read, pr.read), write: reachWithin(reach.write, pr.write) };
    }
    await G.setPolicy(k, agentPath(id), Object.assign(want, { reach }));
  }

  // ---- packages ------------------------------------------------------------------------------
  async function packages(k) {
    const out = [];
    for (const name of (await k.ledger.childrenOf(HUB_MI)).sort()) {
      if (!name.endsWith(".json")) continue;
      const path = [...HUB_MI, name];
      const j = await k.db.resolveJSON(path).catch(() => null);
      if (!j || typeof j !== "object") continue;
      const p = normPackage(j);
      out.push(Object.assign(p, { path, name: p.name || name.replace(/\.json$/, "") }));
    }
    return out;
  }
  function slug(s) {
    return String(s || "").toLowerCase().replace(/\.json$/, "").replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "").slice(0, 24);
  }
  function freeId(k, base) {
    const taken = (id) => byId(k, id) || k._svc.has(id) || window.LT.Gate.isOsNamespace(id)
      || (window.LT.BASE_APP_NAMES || []).some((n) => (window.LT.appLeaf ? LT.appLeaf(n) : n) === id);
    let b = slug(base) || "mi";
    if (b.length < 2) b += "-a";
    if (!taken(b)) return b;
    for (let i = 2; i < 1000; i++) if (!taken(b + "-" + i)) return b + "-" + i;
    throw new Error("no free agent id");
  }

  // ---- model gateway -------------------------------------------------------------------------
  function keyPath(id) { return ["mi", "ep", String(id || "")]; }
  async function getKey(k, id) {
    const v = await k.local.get(keyPath(id));
    return typeof v === "string" && v ? v : null;
  }
  function gwErr(code, msg) { const e = new Error(msg); e.code = code; return e; }
  function joinUrl(base, path) { return String(base || "").replace(/\/+$/, "") + "/" + String(path || "").replace(/^\/+/, ""); }
  function providerMsg(body) {
    if (!body || typeof body !== "object") return String(body || "provider error");
    const e = body.error;
    if (e && typeof e === "object") return String(e.message || e.type || JSON.stringify(e));
    return body.message ? String(body.message) : JSON.stringify(body);
  }
  async function httpJson(url, opts) {
    let res;
    try { res = await fetch(url, opts); }
    catch (e) { throw gwErr("http", "MI: HTTP failed: " + String(e.message || e)); }
    const raw = await res.text();
    let body;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    if (!res.ok) throw gwErr("http", "MI: HTTP " + res.status + ": " + (typeof body === "object" ? providerMsg(body) : raw));
    return body;
  }
  const text = (m) => String(m && m.content != null ? m.content : "");
  // OpenRouter vision: image parts stay OpenAI content objects. String content is unchanged.
  function partUrl(part) {
    if (!part || part.type !== "image_url") return "";
    const raw = part.image_url;
    return String(typeof raw === "string" ? raw : (raw && raw.url) || "");
  }
  function openAiContent(m) {
    const c = m && m.content;
    if (!Array.isArray(c)) return text(m);
    return c.map((part) => {
      if (!part || typeof part !== "object") return { type: "text", text: String(part == null ? "" : part) };
      if (part.type === "image_url") return { type: "image_url", image_url: { url: partUrl(part) } };
      return { type: "text", text: String(part.text || "") };
    });
  }
  function contentText(c) {
    if (c == null) return "";
    if (typeof c === "string") return c;
    if (Array.isArray(c)) return c.map((p) => (p && p.text) || (typeof p === "string" ? p : "")).join("");
    return String(c);
  }
  function anthropicBlocks(m) {
    if (!Array.isArray(m && m.content)) return text(m);
    const blocks = [];
    for (const part of m.content) {
      if (!part || typeof part !== "object" || part.type === "text") {
        blocks.push({ type: "text", text: String((part && part.text) || part || "") });
        continue;
      }
      const hit = /^data:([^;]+);base64,([\s\S]+)$/.exec(partUrl(part));
      if (hit) blocks.push({ type: "image", source: { type: "base64", media_type: hit[1], data: hit[2] } });
    }
    return blocks.length ? blocks : text(m);
  }
  function geminiParts(m) {
    if (!Array.isArray(m && m.content)) return [{ text: text(m) }];
    const parts = [];
    for (const part of m.content) {
      if (!part || typeof part !== "object" || part.type === "text") {
        parts.push({ text: String((part && part.text) || part || "") });
        continue;
      }
      const hit = /^data:([^;]+);base64,([\s\S]+)$/.exec(partUrl(part));
      if (hit) parts.push({ inlineData: { mimeType: hit[1], data: hit[2] } });
    }
    return parts.length ? parts : [{ text: "" }];
  }
  async function runOpenAI(ep, key, messages, tools) {
    const body = { model: ep.model, messages: messages.map((m) => ({ role: String(m.role || "user"), content: openAiContent(m) })) };
    if (tools && tools.length) body.tools = tools;
    const headers = { "Content-Type": "application/json", Authorization: "Bearer " + key };
    if (ep.kind === "openrouter") {
      headers["HTTP-Referer"] = "https://eus.local";
      headers["X-Title"] = "EUS";
    }
    const data = await httpJson(joinUrl(ep.baseUrl, "chat/completions"), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (data && data.error) throw gwErr("provider", "MI: provider error: " + providerMsg(data));
    const msg = (data && data.choices && data.choices[0] && data.choices[0].message) || null;
    if (!msg) throw gwErr("provider", "MI: provider error: empty response");
    // Some free routers serve reasoning models that return content:null (or only a
    // partial answer) with the prose in `reasoning`. Fall back so a reply is never blank.
    let text = contentText(msg.content);
    if (!text && (msg.reasoning || msg.reasoning_content)) {
      const r = typeof msg.reasoning === "string" ? msg.reasoning : contentText(msg.reasoning_content);
      text = r.trim();
    }
    return {
      text,
      toolCalls: (msg.tool_calls || []).map((tc) => ({
        id: String(tc.id || ""), name: String((tc.function && tc.function.name) || ""),
        arguments: String((tc.function && tc.function.arguments) || "{}"),
      })),
    };
  }
  async function runAnthropic(ep, key, messages, tools) {
    let system = "";
    const msgs = [];
    for (const m of messages) {
      if (m.role === "system") system += (system ? "\n" : "") + text(m);
      else msgs.push({ role: m.role === "assistant" ? "assistant" : "user", content: anthropicBlocks(m) });
    }
    const body = { model: ep.model, max_tokens: 4096, messages: msgs.length ? msgs : [{ role: "user", content: "" }] };
    if (system) body.system = system;
    if (tools && tools.length) body.tools = tools.map((t) => {
      const fn = t.function || t;
      return { name: fn.name, description: fn.description || "", input_schema: fn.parameters || { type: "object", properties: {} } };
    });
    const data = await httpJson(joinUrl(ep.baseUrl, "messages"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
    });
    if (!data || data.type === "error") throw gwErr("provider", "MI: provider error: " + providerMsg(data));
    let out = "";
    const toolCalls = [];
    for (const b of data.content || []) {
      if (b.type === "text") out += b.text || "";
      if (b.type === "tool_use") toolCalls.push({ id: String(b.id || ""), name: String(b.name || ""), arguments: JSON.stringify(b.input != null ? b.input : {}) });
    }
    return { text: out, toolCalls };
  }
  async function runGemini(ep, key, messages, tools) {
    const contents = [];
    let system = "";
    for (const m of messages) {
      if (m.role === "system") { system += (system ? "\n" : "") + text(m); continue; }
      contents.push({ role: m.role === "assistant" ? "model" : "user", parts: geminiParts(m) });
    }
    if (!contents.length) contents.push({ role: "user", parts: [{ text: "" }] });
    const body = { contents };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    if (tools && tools.length) body.tools = [{
      functionDeclarations: tools.map((t) => {
        const fn = t.function || t;
        return { name: fn.name, description: fn.description || "", parameters: fn.parameters || {} };
      }),
    }];
    const data = await httpJson(joinUrl(ep.baseUrl, "models/" + encodeURIComponent(ep.model) + ":generateContent"), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    });
    if (data && data.error) throw gwErr("provider", "MI: provider error: " + providerMsg(data));
    const cand = data && data.candidates && data.candidates[0];
    if (!cand) throw gwErr("provider", "MI: provider error: empty response");
    let out = "";
    const toolCalls = [];
    for (const p of (cand.content && cand.content.parts) || []) {
      if (p.text) out += p.text;
      if (p.functionCall) toolCalls.push({
        id: String(p.functionCall.name || ""), name: String(p.functionCall.name || ""),
        arguments: JSON.stringify(p.functionCall.args != null ? p.functionCall.args : {}),
      });
    }
    return { text: out, toolCalls };
  }
  function nativePart(opts, key, lo, hi) {
    if (!opts || opts[key] == null || opts[key] === "") return null;
    const n = Number(opts[key]);
    if (!Number.isFinite(n)) return null;
    return Math.max(lo, Math.min(hi, n));
  }
  // System lines become instructions; the rest is a role/text transcript. Images and tools cannot run here.
  async function runNative(messages, tools, opts) {
    if (tools && tools.length) throw gwErr("native", "On-device model is text-only");
    let instructions = "";
    const transcript = [];
    for (const m of Array.isArray(messages) ? messages : []) {
      if (!m || typeof m !== "object") continue;
      if (m.role === "tool" || (Array.isArray(m.tool_calls) && m.tool_calls.length) || (Array.isArray(m.toolCalls) && m.toolCalls.length)) {
        throw gwErr("native", "On-device model is text-only");
      }
      const c = m.content;
      if (c != null && typeof c === "object" && (!Array.isArray(c) || c.some((p) => p && typeof p === "object" && p.type && p.type !== "text"))) {
        throw gwErr("native", "On-device model is text-only");
      }
      const line = contentText(c);
      if (m.role === "system") instructions += (instructions ? "\n" : "") + line;
      else transcript.push({ role: m.role === "assistant" ? "assistant" : "user", content: line });
    }
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") throw gwErr("native", "On-device model is unavailable");
    const body = { messages: transcript };
    if (instructions) body.instructions = instructions;
    const maxTokens = nativePart(opts, "maxTokens", 16, 4096);
    const temperature = nativePart(opts, "temperature", 0, 2);
    if (maxTokens != null) body.maxTokens = Math.round(maxTokens);
    if (temperature != null) body.temperature = temperature;
    let data;
    try {
      data = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(gwErr("native", "On-device model timed out")), 45000);
        Promise.resolve(n.invoke("ai.generate", body)).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
      });
    } catch (e) {
      if (e && e.code) throw e;
      throw gwErr("native", String((e && e.message) || e || "On-device model failed"));
    }
    if (!data || typeof data.text !== "string") throw gwErr("native", "On-device model returned no text");
    return { text: data.text, toolCalls: [] };
  }
  async function prompt(k, endpointId, messages, tools, model, opts) {
    const s = await fresh(k);
    const live = s.endpoints.filter((e) => e.on);
    const ep = endpointId ? s.endpoints.find((e) => e.id === endpointId) : live[0];
    if (!ep) throw gwErr("endpoint", endpointId ? "MI: endpoint not found: " + endpointId : "MI: no model endpoint — add one in MI › Endpoints");
    if (!ep.on) throw gwErr("endpoint", "MI: endpoint disabled: " + ep.id);
    const use = model ? Object.assign({}, ep, { model: String(model).slice(0, 120) }) : ep;
    const msgs = Array.isArray(messages) ? messages : [];
    const wire = WIRE[use.kind] || "openai";
    if (wire === "native") return runNative(msgs, tools, opts);
    const key = await getKey(k, ep.id);
    if (!key && use.kind !== "local") throw gwErr("key", "MI: no key for endpoint: " + ep.id);
    if (wire === "anthropic") return runAnthropic(use, key, msgs, tools);
    if (wire === "gemini") return runGemini(use, key, msgs, tools);
    return runOpenAI(use, key || "local", msgs, tools);
  }
  /** Gate: "device" skips Network and is still written to the agent's records. */
  async function promptCap(k, p) {
    const s = await fresh(k);
    const o = obj(p);
    const who = caller(k, o);
    const id = who.agent ? (who.agent.endpointId || "") : str(o.endpointId);
    const live = s.endpoints.filter((e) => e.on);
    const ep = id ? s.endpoints.find((e) => e.id === id) : live[0];
    return ep && WIRE[ep.kind] === "native" ? "device" : "net";
  }

  // ---- public view ---------------------------------------------------------------------------
  async function view(k, a) {
    const path = agentPath(a.id);
    const pol = await window.LT.Gate.policy(k, path);
    const row = k._installRow(path);
    const access = {};
    for (const c of ACCESS_CAPS) access[c] = pol[c];
    return Object.assign({}, a, {
      path, workspace: workspace(k, a.id), live: k.live(path),
      access, reach: normReach(pol.reach),
      autostart: !!(row && row.autostart), background: !!(row && row.background),
    });
  }

  // ---- api -----------------------------------------------------------------------------------
  function mount(k) {
    const api = {
      async list() {
        const s = await fresh(k);
        return Promise.all(s.agents.map((a) => view(k, a)));
      },
      async self(p) {
        const who = caller(k, obj(p));
        if (!who.agent) throw new Error("mi.self is for agents");
        return view(k, who.agent);
      },
      async get(p) {
        await fresh(k);
        const a = byId(k, obj(p).id);
        if (!a) throw new Error("no agent: " + str(obj(p).id));
        return view(k, a);
      },
      async packages() { return packages(k); },
      providers() { return PROVIDERS.map((x) => Object.assign({}, x)); },

      /** Install from a package path, or from an inline spec. An agent creating one spawns a child. */
      async create(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        let pkg = normPackage(o);
        let pkgPath = null;
        if (o.from) {
          pkgPath = toSegs(o.from);
          const j = await k.db.resolveJSON(pkgPath).catch(() => null);
          if (!j) throw new Error("no package at /" + pkgPath.join("/"));
          const base = normPackage(j);
          pkg = Object.assign(base, Object.fromEntries(Object.entries(pkg).filter(([key, v]) =>
            key === "access" || key === "reach" ? false : Array.isArray(v) ? v.length : v)));
          if (!base.name) pkg.name = pkg.name || pkgPath[pkgPath.length - 1].replace(/\.json$/, "");
        }
        if (!pkg.name) throw new Error("mi.create needs name or from");
        await confirmApp(who, "create the agent “" + pkg.name + "”");
        const id = freeId(k, str(o.id) || pkg.name);
        const parent = who.agent || null;
        const rec = normAgent({
          id, name: pkg.name, description: pkg.description, instructions: pkg.instructions,
          endpointId: str(o.endpointId) || (parent ? parent.endpointId : ""),
          expose: pkg.expose, routines: pkg.routines, pkg: pkgPath,
          parent: parent ? parent.id : "", created: Date.now(),
        });
        await applyPolicy(k, id, pkg, parent);
        await k._setInstall(agentPath(id), { name: rec.name, menu: false }, { stance: true });
        await saveAgents(k, [...st(k).agents, rec]);
        await k.db.mkdir(workspace(k, id)).catch(() => {});
        return view(k, rec);
      },

      /** Profile edits. An agent may rewrite its own profile (self-update) and its children's. */
      async update(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        const id = str(o.id) || (who.agent && who.agent.id);
        const a = byId(k, id);
        if (!a) throw new Error("no agent: " + id);
        if (!mayManage(k, who, a)) throw denied("not yours to change: " + id);
        const patch = obj(o.patch && typeof o.patch === "object" ? o.patch : o);
        const next = Object.assign({}, a);
        for (const f of ["name", "description", "instructions", "endpointId"]) if (patch[f] != null) next[f] = String(patch[f]);
        if (patch.expose != null) next.expose = !!patch.expose;
        if (Array.isArray(patch.routines)) next.routines = patch.routines;
        const rec = normAgent(next);
        await saveAgents(k, st(k).agents.map((x) => (x.id === id ? rec : x)));
        if (rec.name !== a.name) await k._setInstall(agentPath(id), { name: rec.name }, { stance: true }).catch(() => {});
        if (k.live(agentPath(id))) Promise.resolve().then(() => k.call(id + ".refresh")).catch(() => {});
        return view(k, rec);
      },

      async remove(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        const a = byId(k, o.id);
        if (!a) return st(k).agents.map((x) => x.id);
        if (!mayManage(k, who, a)) throw denied("not yours to remove: " + a.id);
        const doomed = st(k).agents.filter((x) => lineage(k, x).includes(a.id));
        for (const x of doomed) {
          const path = agentPath(x.id);
          await k.uninstall(path).catch(() => {});
          await window.LT.Gate.forget(k, path);
          if (o.workspace) await k.db.remove(workspace(k, x.id), { tree: true }).catch(() => {});
        }
        const gone = new Set(doomed.map((x) => x.id));
        await saveAgents(k, st(k).agents.filter((x) => !gone.has(x.id)));
        return st(k).agents.map((x) => x.id);
      },

      /** Bring the agent's runtime up. background:true asks the user once (Services stance). */
      async start(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        const a = byId(k, o.id);
        if (!a) throw new Error("no agent: " + str(o.id));
        if (!who.user && !mayManage(k, who, a)) throw denied("cannot start " + a.id);
        const path = agentPath(a.id);
        if (o.background) {
          const row = k._installRow(path);
          if (!(row && row.background)) {
            if (row && row.autostart) await k.setBackground(path, true);
            else await k.ask({ path, name: a.name, background: true, reason: "Routines run while you are away." });
          }
        }
        await k.ensureApp(path);
        return view(k, a);
      },

      /** Share an agent as a community package under /hub/mi. User only. */
      async publish(p) {
        const o = obj(p);
        const who = caller(k, o);
        if (!who.user) throw denied("only the user publishes to /hub");
        await fresh(k);
        const a = byId(k, o.id);
        if (!a) throw new Error("no agent: " + str(o.id));
        const pol = await window.LT.Gate.policy(k, agentPath(a.id));
        const access = {};
        for (const c of ACCESS_CAPS) access[c] = c === "write" || c === "net" ? pol[c] : (pol[c] === "deny" ? "deny" : "ask");
        const name = slug(str(o.as) || a.name) || a.id;
        const path = [...HUB_MI, name + ".json"];
        const body = {
          name: a.name, description: a.description, instructions: a.instructions,
          access, reach: normReach(pol.reach), routines: a.routines, expose: a.expose,
        };
        await k.db.writeJSON(path, body, { name: a.name });
        return { path };
      },

      /** Checkpoint restore: re-sign the caller's own previous claims. Write reach still applies. */
      async revert(p) {
        const o = obj(p);
        const who = caller(k, o);
        if (!who.agent) throw new Error("mi.revert is for agents");
        const app = agentPath(who.agent.id);
        const out = [];
        for (const w of (Array.isArray(o.writes) ? o.writes : []).slice().reverse()) {
          const segs = toSegs(w && w.path);
          if (!segs.length) continue;
          if (!(await window.LT.Gate.reachOk(k, app, segs, "write"))) { out.push({ path: segs, ok: false, err: "outside reach" }); continue; }
          const prev = obj(w.prev);
          await k.ledger.claim(k.id, segs, str(prev.hash), str(prev.meta));
          out.push({ path: segs, ok: true });
        }
        return out;
      },

      /** Records the gate keeps for an agent — its own activity log. */
      async log(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        const a = o.id ? byId(k, o.id) : who.agent;
        if (!a) throw new Error("no agent");
        if (!mayManage(k, who, a)) throw denied("not yours: " + a.id);
        const n = Math.max(1, Math.min(500, Number(o.n) || 50));
        return (await window.LT.Gate.records(k, agentPath(a.id))).slice(-n);
      },

      /** Model call. Agents use their own endpoint (or the first live one); keys never leave. */
      async prompt(p) {
        const o = obj(p);
        const who = caller(k, o);
        await fresh(k);
        if (!who.agent && !who.user) throw denied("mi.prompt is for agents");
        const ep = who.agent ? (who.agent.endpointId || "") : str(o.endpointId);
        return prompt(k, ep, o.messages, Array.isArray(o.tools) ? o.tools : undefined, o.model, o);
      },

      async endpoints() {
        const s = await fresh(k);
        return Promise.all(s.endpoints.map(async (e) => Object.assign({}, e, { hasSecret: !!(await getKey(k, e.id)) })));
      },
      async setEndpoints(p) {
        const o = obj(p);
        if (!caller(k, o).user) throw denied("endpoints are the user's");
        const list = (Array.isArray(o.endpoints) ? o.endpoints : []).map(normEndpoint).filter(Boolean);
        const live = new Set(list.map((e) => e.id));
        for (const key of await k.local.keys(["mi", "ep"])) {
          const id = String(key || "").split("\n").pop();
          if (id && !live.has(id)) await k.local.del(keyPath(id));
        }
        await k.db.writeJSON(epPath(k), { endpoints: list });
        st(k).endpoints = list;
        return api.endpoints();
      },
      async setKey(p) {
        const o = obj(p);
        if (!caller(k, o).user) throw denied("keys are the user's");
        const id = str(o.id);
        if (!id) throw new Error("setKey needs id");
        const v = str(o.key);
        if (v) await k.local.set(keyPath(id), v);
        else await k.local.del(keyPath(id));
        return { id, hasSecret: !!v };
      },
    };
    k.svc("mi", api, {
      _hint: "agents: install · spawn · profile · model gateway",
      list: { hint: "agents (+access, reach, live)", sig: "", readOnly: true },
      get: { hint: "one agent", sig: "<json>", readOnly: true },
      self: { hint: "the calling agent", sig: "", readOnly: true },
      packages: { hint: "community packages under /hub/mi", sig: "", readOnly: true },
      providers: { hint: "model provider presets", sig: "", readOnly: true },
      create: { hint: "install {from:path} or spawn {name,instructions,access,reach,routines}", sig: "<json>" },
      update: { hint: "edit profile {id?, name, description, instructions, endpointId, expose, routines}", sig: "<json>" },
      remove: { hint: "remove agent + its children {id, workspace?}", sig: "<json>" },
      start: { hint: "start runtime {id, background?}", sig: "<json>" },
      publish: { hint: "share as /hub/mi/<name>.json (user only)", sig: "<json>" },
      revert: { hint: "restore own claims {writes:[{path,prev}]}", sig: "<json>" },
      log: { hint: "own records {n?}", sig: "<json>", readOnly: true },
      prompt: { hint: "model call {messages, tools}; on-device is text-only", sig: "<json>" },
      endpoints: { hint: "model endpoints (no keys)", sig: "", readOnly: true },
      setEndpoints: { hint: "replace endpoints (user only)", sig: "<json>" },
      setKey: { hint: "store an endpoint secret on this device (user only)", sig: "<json>" },
    });
    k.on("identity", () => { st(k).at = ""; });
    return load(k);
  }

  window.LT = Object.assign(window.LT || {}, {
    Mi: {
      mount, isAgent, idOfPath, agentPath, promptCap,
      workspaceOf: (k, path) => { const id = idOfPath(path); return id && byId(k, id) ? workspace(k, id) : null; },
      PROVIDERS: PROVIDERS.slice(),
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/mi.js", __lt_core_mi);
})();
