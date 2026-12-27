LT.registerApp("engine/port/foundation", function (kernel, container, LT, target) {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  container.innerHTML = `
<style>
  .fd{height:100%;overflow:auto;background:var(--lt-bg);color:var(--lt-text);font:17px/1.45 var(--lt-font);padding:16px}
  .fd h1{font-size:22px;margin:0 0 8px}
  .fd .sub{color:var(--lt-muted);margin:8px 0 0;font-size:15px;line-height:1.45}
  .fd > .sub{margin:0 0 14px}
  .fd .need{padding:14px 16px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);margin:0 0 14px}
  .fd .card{background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:12px;padding:14px 16px;margin:0 0 14px;overflow-x:auto}
  .fd a{color:var(--lt-accent)}
  .fd .row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:12px}
  .fd button{background:var(--lt-accent);color:#fff;border:0;border-radius:10px;padding:10px 16px;min-height:44px;font-size:16px;font-weight:650;cursor:pointer}
  .fd button.ghost{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border)}
  .fd input{border:1px solid var(--lt-border);border-radius:10px;padding:8px 12px;min-height:44px;font-size:16px;background:var(--lt-surface-2);color:inherit}
  .fd input[data-port]{width:5.5rem}
  .fd .row label{display:inline-flex;align-items:center;gap:8px}
  .fd pre{margin:12px 0 0;font:13px/1.4 var(--lt-mono);white-space:pre-wrap;color:var(--lt-muted)}
  .fd .ok{color:var(--lt-accent)}
  .fd table{width:100%;border-collapse:collapse;font-size:15px;margin-top:12px}
  .fd th,.fd td{text-align:left;padding:8px;border-bottom:1px solid var(--lt-border);vertical-align:top}
  .fd select,.fd textarea{border:1px solid var(--lt-border);border-radius:10px;padding:8px 12px;min-height:44px;font-size:16px;background:var(--lt-surface-2);color:inherit}
  .fd textarea{width:100%;box-sizing:border-box;min-height:72px}
  .fd .svc-row,.fd .host-row{display:flex;align-items:center;gap:12px;min-height:48px}
  .fd .svc-name,.fd .host-name{flex:1;min-width:0;font-size:18px}
  .fd .dot{width:12px;height:12px;border-radius:50%;background:#9aa0a6;flex:none;box-shadow:0 0 0 3px rgba(154,160,166,.25)}
  .fd .dot.on{background:#188038;box-shadow:0 0 0 3px rgba(24,128,56,.2)}
  .fd .chip{display:inline-flex;align-items:center;gap:8px;min-height:32px;padding:4px 12px;border-radius:999px;font-size:15px;font-weight:650;background:var(--lt-surface-2);color:var(--lt-muted);border:1px solid var(--lt-border)}
  .fd .chip.on{color:#0d652d;background:#e6f4ea;border-color:#ceead6}
  .fd figure.fd-shot{margin:0;max-width:140px}
  .fd figure.fd-shot img{max-width:120px;max-height:80px;display:block}
  .fd figure.fd-shot figcaption{font-size:13px;line-height:1.3;margin-top:4px}
  @media (prefers-color-scheme: dark){
    .fd .chip.on{color:#81c995;background:#1e3a28;border-color:#2d5a40}
  }
</style>
<div class="fd">
  <h1>Foundation</h1>
  <p class="sub">An ordinary identity that runs a voting node. Verified people are voters. One person, one vote. Their backing decides which submitted hub items this node endorses.</p>
  <div class="row" id="fd-nav">
    <button type="button" class="ghost" data-nav="fd-groups">Members</button>
    <button type="button" class="ghost" data-nav="fd-procedures">Procedures</button>
    <button type="button" class="ghost" data-nav="fd-intake">Submissions</button>
    <button type="button" class="ghost" data-nav="fd-services">Services</button>
    <button type="button" class="ghost" data-nav="fd-resources">Settings</button>
  </div>
  <div id="fd-body"></div>
</div>`;
  const body = container.querySelector("#fd-body");
  let kycFilter = "";
  let liveQ = { schedule: false, waiting: [], review: [], active: null };
  let kycFocus = "";
  let intakeFocus = "";
  const SERVICES = [
    { id: "signal", title: "Signal", about: "EUSS login, list, connect, and the emergency bridge. For anyone who reaches this node. The operator starts it on a service host.", port: true },
    { id: "push", title: "Push", about: "New message and incoming call alerts. No message content. For this identity's apps. The operator runs it on the host.", port: false },
  ];
  const ABOUT = [
    ["signal", "Signal", "EUSS login, list, connect, and the emergency bridge.", "For anyone who reaches this node. The operator starts it on a service host."],
    ["push", "Push", "New message and incoming call alerts. No message content.", "For this identity's apps. The operator runs it on the host."],
    ["groups", "Members", "Verified people are voters on this node. One person, one vote.", "For the operator. The voter tag is not a consensus record of their documents."],
    ["resources", "Resources", "Weights, caps, and which services are on.", "For the operator. Saved on the node and applied live."],
    ["help", "Procedures", "Signed packages under /hub/engine/port/foundation/procedures. Voters endorse the version this node runs.", "For verified members."],
    ["kyc", "Verify my identity", "A check that makes the person a voter.", "For the person. Evidence stays on the host and is shown only in this view."],
    ["intake", "Submissions", "Each pull is reviewed by this node's procedure.", "For the operator. Manual approve, or auto-pull when the leader turns that on."],
    ["audit", "Audit", "Who moved a member, assigned a desk, or called this node.", "For the operator of the node."],
  ];

  return (async () => {
    const kcall = kernel.call.bind(kernel);
    let localHost = false;
    let remote = null;
    let evidence = null;
    let myDev = "";
    const waiters = new Map();
    let hooked = false;
    function hookPeer() {
      if (hooked || !kernel.peer || typeof kernel.peer.on !== "function") return;
      hooked = true;
      kernel.peer.on((from, frame) => {
        if (!frame || frame.t !== "foundation.rpc" || !frame.reply) return;
        const w = waiters.get(frame.id);
        if (!w) return;
        waiters.delete(frame.id);
        clearTimeout(w.timer);
        if (frame.ok) w.resolve(frame.result);
        else w.reject(new Error(frame.error || "rpc failed"));
      });
    }
    function rpc(op, args) {
      hookPeer();
      const id = Math.random().toString(36).slice(2, 10);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiters.delete(id); reject(new Error("rpc timeout")); }, 8000);
        waiters.set(id, { resolve, reject, timer });
        const send = kernel.peer && kernel.peer.send;
        if (typeof send !== "function") {
          clearTimeout(timer); waiters.delete(id); reject(new Error("no peer session")); return;
        }
        Promise.resolve(send.call(kernel.peer, kernel.id.pubHex, {
          t: "foundation.rpc", id, op, args: args == null ? null : args, dev: myDev,
        }, null, { live: true })).then((sent) => {
          if (sent === false) { clearTimeout(timer); waiters.delete(id); reject(new Error("peer not connected")); }
        }).catch((e) => { clearTimeout(timer); waiters.delete(id); reject(e); });
      });
    }
    async function call(name, args) {
      if (name === "device.info" || name === "hw.same" || name === "device.openUrl") return kcall(name, args);
      let result;
      if (localHost) result = await kcall(name, args);
      else result = await rpc(name, args);
      if (name === "foundation.desk.session" || name === "foundation.desk.intakeDiff") evidence = result;
      return result;
    }
    async function refreshMode() {
      const info = await kcall("device.info").catch(() => ({ capabilities: [] }));
      localHost = ((info && info.capabilities) || []).includes("svc");
      const same = await kcall("hw.same").catch(() => ({ self: {}, devices: [] }));
      myDev = (same.self && same.self.id) || myDev;
      const hosts = ((same && same.devices) || []).filter((d) => d && d.svc);
      if (!remote || !hosts.some((h) => h.id === remote.id)) remote = hosts[0] || null;
      return hosts;
    }
    function banner() {
      if (localHost) return "";
      return `<div class="need" id="fd-this-device"><b>This device</b><p class="sub">Services run on a service host. Manage yours below.</p></div>`;
    }
    function remoteCard() {
      return `<section class="card" id="fd-remote"><b>Remote desktop</b><p class="sub">See this node's screen on the call you already use. The operator grants that from the host with eus-remote.</p><div class="row"><button type="button" id="fd-remote-desktop">Remote desktop</button></div><pre id="fd-remote-note"></pre></section>`;
    }
    async function viewDesktop() {
      const me = kernel.id && kernel.id.pubHex;
      const myTid = (kernel.id && kernel.id.traceid) || "";
      const found = window.LT && LT.FOUNDATION;
      const named = found && found.pub ? { pub: found.pub, tid: found.tid || "" } : null;
      const to = named || (me ? { pub: me, tid: myTid } : null);
      if (!to || !to.pub) throw new Error("no node to view");
      await kernel.call("remote.view", { to });
    }
    function bindRemote() {
      const btn = body.querySelector("#fd-remote-desktop");
      if (!btn) return;
      btn.onclick = () => {
        const note = body.querySelector("#fd-remote-note");
        viewDesktop().catch((e) => { if (note) note.textContent = String((e && e.message) || e); });
      };
    }
    function explain() {
      const cards = ABOUT.map((s) => `<section class="card" id="fd-sec-${esc(s[0])}"><b>${esc(s[1])}</b><p class="sub">${esc(s[2])}</p><p class="sub">${esc(s[3])}</p></section>`).join("");
      return cards + `<section class="card" id="fd-explain"><b>Running a node</b><p class="sub">An operator starts Signal and Push, tags members, reviews KYC, and works the intake queue. Any company can run its own Foundation node on a service host.</p><p class="sub"><a id="fd-readme" href="foundation/README.md#running-a-node">foundation/README.md#running-a-node</a></p></section>`;
    }
    function hostBar(hosts) {
      if (localHost || !remote) return "";
      const rows = hosts.map((h) => {
        const on = h.id === remote.id;
        return `<div class="host-row"><span class="dot${on ? " on" : ""}" aria-hidden="true"></span><b class="host-name">${esc(h.label || h.id)}</b><button type="button" class="${on ? "" : "ghost"}" data-host="${esc(h.id)}">Manage</button></div>`;
      }).join("");
      return `<section class="card" id="fd-host">${rows}<p class="sub">This device manages that host over a peer session. Evidence is loaded for this view only.</p></section>`;
    }
    async function paint() {
      const hosts = await refreshMode();
      body.dataset.mode = localHost ? "local" : (remote ? "remote" : "explain");
      if (!localHost && !remote) {
        evidence = null;
        body.innerHTML = banner() + explain() + remoteCard();
        bindRemote();
        return;
      }
      const cfg = await call("svc.config").catch(() => ({}));
      const live = await call("svc.status").catch(() => null);
      const logs = await call("svc.log").catch(() => ({ logs: [] }));
      body.innerHTML = banner() + hostBar(hosts) + '<div id="fd-services"></div>' + SERVICES.map((s) => {
        const row = (cfg && cfg[s.id]) || {};
        const on = row.enabled !== false && row.enabled !== undefined ? !!row.enabled : false;
        const port = row.port || (s.id === "signal" ? 3793 : "");
        const rep = ((live && live.reports) || []).find((r) => r.svc === s.id);
        const listen = ((live && live.listeners) || []).filter((l) => l.svc === s.id);
        const tail = ((logs && logs.logs) || []).find((l) => l.svc === s.id);
        const lines = ((tail && tail.lines) || []).slice(-12).map((l) => l.line).join("\n");
        const m = (rep && rep.metrics) || {};
        const metric = s.id === "push"
          ? ("registrations " + (m.registrations | 0) + "\nwakes sent " + (m.sent | 0) + "\nwakes ignored " + (m.ignored | 0) + "\nbans " + (m.bans | 0))
          : (rep && rep.metrics ? JSON.stringify(rep.metrics) : (listen.length ? JSON.stringify(listen) : "stopped"));
        const skip = row.allowSandboxWithoutDeviceCheck !== false;
        const flag = s.id === "push"
          ? `<label class="row"><input type="checkbox" data-flag ${skip ? "checked" : ""}> allowSandboxWithoutDeviceCheck</label>`
          : "";
        const portField = s.port ? `<label>port <input data-port value="${esc(port)}" inputmode="numeric"></label>` : "";
        return `<section class="card" data-svc="${esc(s.id)}">
          <div class="svc-row"><span class="dot${on ? " on" : ""}" aria-hidden="true"></span><b class="svc-name">${esc(s.title)}</b><span class="chip${on ? " on" : ""}">${on ? "enabled" : "stopped"}</span></div>
          <p class="sub">${esc(s.about)}</p>
          <div class="row">
            ${portField}
            <button type="button" data-act="start">Start</button>
            <button type="button" class="ghost" data-act="stop">Stop</button>
          </div>
          ${flag}
          <pre>${esc(metric)}${lines ? "\n" + esc(lines) : ""}</pre>
        </section>`;
      }).join("") + remoteCard();
      for (const sec of body.querySelectorAll("[data-svc]")) {
        const id = sec.dataset.svc;
        const flag = sec.querySelector("[data-flag]");
        if (flag) flag.onchange = async () => {
          await call("svc.config", { push: { allowSandboxWithoutDeviceCheck: !!flag.checked } });
        };
        sec.querySelector("[data-act=start]").onclick = async () => {
          const portEl = sec.querySelector("[data-port]");
          const port = portEl ? (Number(portEl.value) || 3793) : 0;
          const patch = { enabled: true };
          if (port) patch.port = port;
          if (id === "push") {
            const box = sec.querySelector("[data-flag]");
            patch.allowSandboxWithoutDeviceCheck = box ? !!box.checked : true;
          }
          await call("svc.config", { [id]: patch });
          await call("svc.start", port ? { name: id, port } : { name: id });
          await paint();
        };
        sec.querySelector("[data-act=stop]").onclick = async () => {
          await call("svc.config", { [id]: { enabled: false } });
          await call("svc.stop", { name: id });
          await paint();
        };
      }
      for (const b of container.querySelectorAll("[data-nav]")) {
        b.onclick = () => {
          const el = container.querySelector("#" + b.dataset.nav);
          if (el && el.scrollIntoView) el.scrollIntoView({ block: "start" });
        };
      }
      bindRemote();
      for (const btn of body.querySelectorAll("[data-host]")) {
        btn.onclick = () => {
          const hit = hosts.find((h) => h.id === btn.dataset.host);
          if (hit) remote = hit;
          paint();
        };
      }
      const prevOps = body.querySelector("#fd-ops");
      const typing = prevOps && prevOps.contains(document.activeElement);
      if (typing) prevOps.remove();
      if (!typing) {
        const ops = document.createElement("div");
        ops.id = "fd-ops";
        ops.innerHTML = await opsHtml().catch((e) => `<section class="card"><b>Groups</b><pre>${esc(e && e.message || e)}</pre></section>`);
        body.appendChild(ops);
        bindOps(ops);
      } else body.appendChild(prevOps);
    }
    function when(ms) {
      const n = Number(ms) || 0;
      if (!n) return "";
      try { return new Date(n).toISOString().slice(0, 16).replace("T", " "); } catch { return ""; }
    }
    async function opsHtml() {
      const groups = await call("foundation.groups.list").catch(() => []);
      const cfg = await call("foundation.groups.get").catch(() => ({}));
      let procs = [];
      try {
        const got = await call("foundation.procedures.list");
        if (Array.isArray(got)) procs = got;
      } catch (e) { procs = []; }
      const people = await call("foundation.groups.members").catch(() => []);
      const log = await call("foundation.groups.history", { limit: 12 }).catch(() => []);
      const help = await call("foundation.help.queue").catch(() => ({ tickets: [], desk: {} }));
      const desk = await call("foundation.help.agents").catch(() => ({ packages: [], installed: [], desk: {} }));
      const g = cfg.groups || {};
      const svc = cfg.services || {};
      const names = (desk.installed || []).map((a) => a.id).concat((desk.packages || []).map((p) => p.name)).filter(Boolean);
      const agentOpts = ["", "mi4", ...names].filter((v, i, a) => a.indexOf(v) === i)
        .map((id) => `<option value="${esc(id)}">${esc(id || "(none)")}</option>`).join("");
      const groupRows = (groups || []).map((row) => `<tr>
        <td><input data-gtag="${esc(row.id)}" value="${esc(row.tag)}" size="10"></td>
        <td><input data-glabel="${esc(row.id)}" value="${esc(row.label)}" size="10"></td>
        <td><input data-gweight="${esc(row.id)}" value="${esc(row.baseWeight)}" inputmode="numeric" size="4"></td>
        <td>${row.members | 0}${row.id === "intake" && row.active ? " · boosted" : ""}</td>
      </tr>`).join("");
      const memberRows = (people || []).map((p) => `<tr>
        <td><input type="checkbox" data-pick value="${esc(p.pub)}"></td>
        <td>${esc(p.tid || p.pub.slice(0, 12))}</td>
        <td>${esc(p.group)}</td>
        <td>${esc(p.why)}<div class="sub">${esc(p.by)} ${esc(when(p.at))}</div></td>
      </tr>`).join("");
      const tickets = ((help && help.tickets) || []).map((t) => `<tr><td>${esc(t.tid || String(t.from).slice(0, 12))}</td><td>${esc(t.group)}</td><td>${esc(t.text)}</td></tr>`).join("");
      liveQ = { schedule: false, waiting: [], review: [], active: null };
      try {
        const got = await call("foundation.procedures.queue", { name: "eus-kyc" });
        if (got && typeof got === "object") liveQ = got;
      } catch (e) { liveQ = { schedule: false, waiting: [], review: [], active: null }; }
      const hist = (log || []).map((h) => [when(h.at), h.who, h.what, h.group, h.why].filter(Boolean).join(" ")).join("\n");
      const box = (key, label) => `<label class="row"><input type="checkbox" data-svc-flag="${key}" ${svc[key] !== false ? "checked" : ""}> ${label}</label>`;
      return `<section class="card" id="fd-groups">
        <div class="row"><b>Members</b><span class="sub">Voters are people who verified their identity here. One person, one vote. Documents stay off the signed tree.</span></div>
        <div class="row"><input id="fd-q" placeholder="Search tid, key, or why"><button type="button" class="ghost" id="fd-search">Search</button></div>
        <table><thead><tr><th></th><th>Who</th><th>Group</th><th>Why / when</th></tr></thead><tbody>${memberRows || `<tr><td colspan="4" class="sub">No members yet</td></tr>`}</tbody></table>
        <div class="row">
          <select id="fd-move"><option value="public">public</option><option value="kyc">kyc</option><option value="intake">intake</option></select>
          <button type="button" id="fd-do-move">Move</button>
          <button type="button" class="ghost" id="fd-do-revoke">Revoke</button>
          <input id="fd-why" placeholder="Why">
        </div>
      </section>
      <section class="card" id="fd-procedures">
        <b>Procedures</b>
        <p class="sub">Packages, versions, and the endorsement tally. The identity-check package is data. Pictures stay on this host.</p>
        <pre>${esc((procs || []).map((p) => [p.name, "v" + (p.version || "?"), (p.votes || 0) + " votes", p.hash || ""].join("  ")).join("\n") || "No procedure package yet")}</pre>
        <div class="row">
          <button type="button" id="fd-proc-install">Install eus-kyc</button>
          <button type="button" class="ghost" id="fd-proc-endorse">Endorse</button>
          <label class="row"><input type="checkbox" id="fd-proc-sched" ${liveQ.schedule ? "checked" : ""}> Schedule</label>
        </div>
        <pre id="fd-proc-q">${esc([
          liveQ.active ? "On a call" : "No call in progress",
          "Waiting " + ((liveQ.waiting || []).length),
          "Review " + ((liveQ.review || []).map((s) => s.id).join(", ") || "none"),
        ].join("\n"))}</pre>
        ${(liveQ.review || []).length ? `<div class="row"><button type="button" id="fd-proc-approve">Approve review</button><button type="button" class="ghost" id="fd-proc-deny">Deny review</button></div>` : ""}
      </section>
      <section class="card" id="fd-resources">
        <b>Settings</b>
        <p class="sub">For the operator. Saved on this node. Applied live. Weights share the pipe; an idle group lends its share.</p>
        <label class="row"><input type="checkbox" id="fd-on" ${cfg.enabled ? "checked" : ""}> Weighted serving</label>
        <table><thead><tr><th>Tag</th><th>Label</th><th>Weight</th><th>Members</th></tr></thead><tbody>${groupRows}</tbody></table>
        <label class="row"><input type="checkbox" id="fd-catalog" ${(g.public && g.public.catalog) !== false ? "checked" : ""}> Slow supply of this node's /hub catalog to public</label>
        <div class="row">
          <label>Upload B/s <input id="fd-up" value="${esc((cfg.caps && cfg.caps.upBps) || 0)}" inputmode="numeric" size="8"></label>
          <label>Download B/s <input id="fd-down" value="${esc((cfg.caps && cfg.caps.downBps) || 0)}" inputmode="numeric" size="8"></label>
          <label>Sessions <input id="fd-sess" value="${esc(cfg.maxSessions || 0)}" inputmode="numeric" size="4"></label>
        </div>
        <div class="row">
          <label>Public live / min <input id="fd-live" value="${esc(cfg.live != null ? cfg.live : 240)}" inputmode="numeric" size="6"></label>
          <label>Storage quota <input id="fd-quota" value="${esc(cfg.storageQuota || 0)}" inputmode="numeric" size="8"></label>
          <label>LLM <input id="fd-llm" value="${esc(cfg.llm || "openrouter")}" size="14"></label>
          <label class="row"><input type="checkbox" id="fd-relay" ${cfg.relay ? "checked" : ""}> Relay</label>
        </div>
        <div class="row">
          ${box("signal", "Signal")}${box("push", "Push")}${box("help", "Help")}${box("kyc", "KYC")}${box("intake", "Intake")}
        </div>
        <button type="button" id="fd-save">Apply</button>
      </section>
      <section class="card" id="fd-help">
        <b>Optional chat handler</b>
        <p class="sub">Off unless this node turns help on. A handler receives only direct chats through WorldTalk. It does not pass or fail an identity check.</p>
        <div class="row">
          ${(groups || []).map((row) => `<label>${esc(row.id)} <select data-desk="${esc(row.id)}">${agentOpts}</select></label>`).join("")}
          <button type="button" class="ghost" id="fd-desk">Assign</button>
        </div>
        <table><thead><tr><th>From</th><th>Group</th><th>Text</th></tr></thead><tbody>${tickets || `<tr><td colspan="3" class="sub">Queue empty</td></tr>`}</tbody></table>
      </section>
      <section class="card"><b>Audit</b><pre>${esc(hist)}</pre></section>` + await reviewHtml();
    }
    async function reviewHtml() {
      let sessions = [], intakes = [], cfg = { visionModel: "openrouter/auto", retentionDays: 90 };
      try {
        sessions = await call("foundation.desk.sessions", kycFilter ? { status: kycFilter } : {}) || [];
        intakes = await call("foundation.desk.intake") || [];
        cfg = await call("foundation.desk.config") || cfg;
      } catch (e) {
        return `<section class="card"><b>KYC review</b><pre>${esc(e && e.message || e)}</pre></section>`;
      }
      const rows = sessions.map((s) => `<tr data-kyc="${esc(s.id)}"><td>${esc(s.state)}</td><td>${esc(s.personIdShort || (s.pub || "").slice(0, 8))}</td><td>${esc(s.reason || "")}</td></tr>`).join("");
      const jobs = intakes.map((j) => `<tr data-in="${esc(j.id)}"><td>${esc(j.state)}</td><td>${esc((j.path || []).join("/"))}</td><td>${esc(j.reason || (j.endorsed ? "endorsed" : ""))}</td></tr>`).join("");
      const detail = kycFocus ? await call("foundation.desk.session", { id: kycFocus }).catch((e) => ({ error: String(e && e.message || e) })) : null;
      const diff = intakeFocus ? await call("foundation.desk.intakeDiff", { id: intakeFocus }).catch((e) => ({ error: String(e && e.message || e) })) : null;
      if (!kycFocus && !intakeFocus) evidence = null;
      const stepSay = {
        doc_front: "Hold the front of your ID so it fills the picture.",
        doc_back: "Now show the back of your ID.",
        doc_mrz_closeup: "Move closer so the two lines of letters at the bottom are easy to read.",
        face_center: "Look straight at the camera.",
        turn_left: "Turn your head a little to your left.",
        turn_right: "Turn your head a little to your right.",
        look_up: "Look up a little.",
        blink: "Blink once, slowly.",
        smile: "Give a small smile.",
        hold_doc_by_face: "Hold your ID beside your face.",
        show_fingers: "Hold up your fingers where the camera can see them.",
        say_digits: "Read the digits on the screen out loud.",
      };
      const stepLabel = (step) => {
        const steps = (detail && detail.challenge && detail.challenge.steps) || [];
        const row = steps.find((s) => s && s.k === step);
        if (row && row.say) return String(row.say);
        return stepSay[step] || String(step || "");
      };
      const pics = detail && detail.frames ? detail.frames.map((f) => `<figure class="fd-shot">${f.image ? `<img alt="" src="${esc(f.image)}">` : ""}<figcaption>${esc(stepLabel(f.step))}</figcaption></figure>`).join("") : "";
      const kycCopy = cfg.kycCopy || {};
      const inCopy = cfg.intakeCopy || {};
      const stepLines = kycCopy.steps ? Object.keys(kycCopy.steps).map((k) => k + " | " + kycCopy.steps[k]).join("\n") : "";
      const area = (id, label, val) => `<label>${esc(label)}<textarea id="${id}" rows="3">${esc(val || "")}</textarea></label>`;
      const line = (id, label, val) => `<label>${esc(label)} <input id="${id}" value="${esc(val || "")}" size="28"></label>`;
      return `<section class="card" id="fd-forms">
        <b>Forms</b>
        <p class="sub">KYC and intake wording on this node. Empty fields keep the built-in text. Preview is plain text.</p>
        <b>KYC</b>
        ${line("fd-kyc-title", "Title", kycCopy.title)}
        ${area("fd-kyc-intro", "Intro", kycCopy.intro)}
        ${area("fd-kyc-consent", "Consent", kycCopy.consent)}
        ${line("fd-kyc-submit", "Submit label", kycCopy.submitLabel)}
        ${line("fd-kyc-cap", "Photo label", kycCopy.captureLabel)}
        ${area("fd-kyc-hint", "Photo hint", kycCopy.captureHint)}
        ${area("fd-kyc-steps", "Steps (key | sentence)", stepLines)}
        <b>Intake</b>
        ${line("fd-in-title", "Title", inCopy.title)}
        ${area("fd-in-intro", "Intro", inCopy.intro)}
        ${area("fd-in-consent", "Consent", inCopy.consent)}
        ${line("fd-in-submit", "Submit label", inCopy.submitLabel)}
        <pre id="fd-form-preview"></pre>
        <button type="button" id="fd-forms-save">Save</button>
      </section>
      <section class="card" id="fd-kyc">
        <b>KYC review</b>
        <p class="sub">For the operator. Sessions on this node. Evidence stays on the host and is not kept on this device after you leave the session.</p>
        <div class="row">
          <select id="fd-kyc-filter">
            <option value="">All</option>
            <option value="challenge">Challenge</option>
            <option value="reviewing">Reviewing</option>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
            <option value="expired">Expired</option>
          </select>
          <label>Vision model <input id="fd-vision" value="${esc(cfg.visionModel || "google/gemini-2.5-flash")}" size="28"></label>
          <label>Fallback <input id="fd-vision-fb" value="${esc(cfg.visionFallback || "openai/gpt-4o-mini")}" size="22"></label>
          <label>Keep evidence (days) <input id="fd-keep" value="${esc(cfg.retentionDays || 90)}" inputmode="numeric" size="4"></label>
          <button type="button" class="ghost" id="fd-kyc-cfg">Save</button>
        </div>
        <table><thead><tr><th>State</th><th>Person</th><th>Reason</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="sub">No sessions</td></tr>`}</tbody></table>
        ${detail ? `<div class="row">${pics}</div><pre>${esc(JSON.stringify({ id: detail.id, state: detail.state, personId: detail.personId, reason: detail.reason, mrz: detail.mrz, verdict: detail.verdict, history: detail.history }, null, 2))}</pre>
          <div class="row">
            <button type="button" id="fd-kyc-approve">Approve</button>
            <button type="button" class="ghost" id="fd-kyc-deny">Deny</button>
          </div>` : ""}
      </section>
      <section class="card" id="fd-intake">
        <b>Submissions</b>
        <p class="sub">Each pull is reviewed by this node's procedure. Manual approve waits in this queue. Auto-pull endorses a finished pull without that click.</p>
        <label class="row"><input type="checkbox" id="fd-autopull" ${cfg.autoPull ? "checked" : ""}> Auto-pull updates</label>
        <div class="row"><button type="button" id="fd-in-approve">Approve</button><button type="button" class="ghost" id="fd-autopull-save">Save</button></div>
        <table><thead><tr><th>State</th><th>Path</th><th>Note</th></tr></thead><tbody>${jobs || `<tr><td colspan="3" class="sub">Queue empty</td></tr>`}</tbody></table>
        ${diff ? `<pre>${esc(JSON.stringify(diff, null, 2))}</pre><button type="button" class="ghost" id="fd-in-revoke">Revoke endorsement</button>` : ""}
      </section>`;
    }
    function bindOps(root) {
      if (!root.querySelector("#fd-save")) return;
      const desk = root.querySelectorAll("[data-desk]");
      call("foundation.groups.get").then((cfg) => {
        const d = (cfg && cfg.desk) || {};
        for (const sel of desk) if (d[sel.dataset.desk] != null) sel.value = d[sel.dataset.desk];
      }).catch(() => {});
      const search = root.querySelector("#fd-search");
      if (search) search.onclick = async () => {
        const q = root.querySelector("#fd-q").value;
        const people = await call("foundation.groups.members", { q });
        const tb = root.querySelector("#fd-groups tbody");
        tb.innerHTML = (people || []).map((p) => `<tr>
          <td><input type="checkbox" data-pick value="${esc(p.pub)}"></td>
          <td>${esc(p.tid || p.pub.slice(0, 12))}</td>
          <td>${esc(p.group)}</td>
          <td>${esc(p.why)}<div class="sub">${esc(p.by)} ${esc(when(p.at))}</div></td>
        </tr>`).join("") || `<tr><td colspan="4" class="sub">No match</td></tr>`;
      };
      async function picked() {
        return [...root.querySelectorAll("[data-pick]:checked")].map((el) => el.value);
      }
      root.querySelector("#fd-do-move").onclick = async () => {
        const group = root.querySelector("#fd-move").value;
        const why = root.querySelector("#fd-why").value;
        for (const pub of await picked()) {
          const row = (await call("foundation.groups.members")).find((p) => p.pub === pub);
          await call("foundation.groups.assign", { pub, tid: row && row.tid, group, why });
        }
        await paint();
      };
      root.querySelector("#fd-do-revoke").onclick = async () => {
        const why = root.querySelector("#fd-why").value;
        for (const pub of await picked()) await call("foundation.groups.remove", { pub, why });
        await paint();
      };
      root.querySelector("#fd-save").onclick = async () => {
        const weights = {};
        const tags = {};
        const labels = {};
        for (const id of ["public", "kyc", "intake"]) {
          weights[id] = Number(root.querySelector(`[data-gweight="${id}"]`).value) || 1;
          tags[id] = root.querySelector(`[data-gtag="${id}"]`).value;
          labels[id] = root.querySelector(`[data-glabel="${id}"]`).value;
        }
        const services = {};
        for (const el of root.querySelectorAll("[data-svc-flag]")) services[el.dataset.svcFlag] = !!el.checked;
        await call("foundation.groups.apply", {
          enabled: !!root.querySelector("#fd-on").checked,
          publicCatalog: !!root.querySelector("#fd-catalog").checked,
          weights, tags, labels, services,
          caps: { upBps: Number(root.querySelector("#fd-up").value) || 0, downBps: Number(root.querySelector("#fd-down").value) || 0 },
          maxSessions: Number(root.querySelector("#fd-sess").value) || 0,
          live: Number(root.querySelector("#fd-live").value) || 0,
          storageQuota: Number(root.querySelector("#fd-quota").value) || 0,
          llm: root.querySelector("#fd-llm").value,
          relay: !!root.querySelector("#fd-relay").checked,
        });
        await paint();
      };
      const installPkg = root.querySelector("#fd-proc-install");
      if (installPkg) installPkg.onclick = async () => {
        await call("foundation.procedures.install", { name: "eus-kyc" });
        await paint();
      };
      const endorsePkg = root.querySelector("#fd-proc-endorse");
      if (endorsePkg) endorsePkg.onclick = async () => {
        await call("foundation.procedures.endorse", { name: "eus-kyc" });
        await paint();
      };
      const sched = root.querySelector("#fd-proc-sched");
      if (sched) sched.onchange = async () => {
        await call("foundation.procedures.config", { name: "eus-kyc", schedule: !!sched.checked });
        await paint();
      };
      const approveLive = root.querySelector("#fd-proc-approve");
      if (approveLive) approveLive.onclick = async () => {
        const id = (liveQ.review && liveQ.review[0] && liveQ.review[0].id) || "";
        if (id) await call("foundation.procedures.approve", { id });
        await paint();
      };
      const denyLive = root.querySelector("#fd-proc-deny");
      if (denyLive) denyLive.onclick = async () => {
        const id = (liveQ.review && liveQ.review[0] && liveQ.review[0].id) || "";
        if (id) await call("foundation.procedures.deny", { id });
        await paint();
      };
      root.querySelector("#fd-desk").onclick = async () => {
        for (const sel of root.querySelectorAll("[data-desk]")) {
          await call("foundation.help.assign", { group: sel.dataset.desk, agent: sel.value });
        }
        await paint();
      };
      const filter = root.querySelector("#fd-kyc-filter");
      if (filter) {
        filter.value = kycFilter;
        filter.onchange = () => { kycFilter = filter.value; paint(); };
      }
      const forms = root.querySelector("#fd-forms");
      if (forms) {
        const preview = () => {
          const box = root.querySelector("#fd-form-preview");
          if (!box) return;
          const ids = ["fd-kyc-title", "fd-kyc-intro", "fd-kyc-consent", "fd-kyc-steps", "fd-in-title", "fd-in-intro", "fd-in-consent"];
          box.textContent = ids.map((id) => (root.querySelector("#" + id).value || "").trim()).filter(Boolean).join("\n\n");
        };
        forms.addEventListener("input", preview);
        preview();
        const saveForms = root.querySelector("#fd-forms-save");
        saveForms.onclick = async () => {
          const val = (id) => (root.querySelector(id).value || "").trim();
          const steps = {};
          for (const line of val("#fd-kyc-steps").split("\n")) {
            const i = line.indexOf("|");
            if (i < 1) continue;
            const k = line.slice(0, i).trim();
            const v = line.slice(i + 1).trim();
            if (k && v) steps[k] = v;
          }
          const pack = (pairs) => {
            const out = {};
            for (const [k, id] of pairs) { const v = val(id); if (v) out[k] = v; }
            return out;
          };
          const kycCopy = pack([["title", "#fd-kyc-title"], ["intro", "#fd-kyc-intro"], ["consent", "#fd-kyc-consent"], ["submitLabel", "#fd-kyc-submit"], ["captureLabel", "#fd-kyc-cap"], ["captureHint", "#fd-kyc-hint"]]);
          if (Object.keys(steps).length) kycCopy.steps = steps;
          const intakeCopy = pack([["title", "#fd-in-title"], ["intro", "#fd-in-intro"], ["consent", "#fd-in-consent"], ["submitLabel", "#fd-in-submit"]]);
          await call("foundation.desk.config", { kycCopy, intakeCopy });
          await paint();
        };
      }
      const saveCfg = root.querySelector("#fd-kyc-cfg");
      if (saveCfg) saveCfg.onclick = async () => {
        await call("foundation.desk.config", {
          visionModel: root.querySelector("#fd-vision").value,
          visionFallback: root.querySelector("#fd-vision-fb").value,
          retentionDays: Number(root.querySelector("#fd-keep").value) || 90,
        });
        await paint();
      };
      for (const tr of root.querySelectorAll("[data-kyc]")) tr.onclick = () => { kycFocus = tr.dataset.kyc; paint(); };
      for (const tr of root.querySelectorAll("[data-in]")) tr.onclick = () => { intakeFocus = tr.dataset.in; paint(); };
      const act = async (name, spec) => { await call(name, spec); await paint(); };
      const approve = root.querySelector("#fd-kyc-approve");
      if (approve) approve.onclick = () => act("foundation.desk.approve", { id: kycFocus });
      const deny = root.querySelector("#fd-kyc-deny");
      if (deny) deny.onclick = () => act("foundation.desk.deny", { id: kycFocus });
      const drop = root.querySelector("#fd-in-revoke");
      if (drop) drop.onclick = () => act("foundation.desk.revokeEndorse", { id: intakeFocus });
      const pullSave = root.querySelector("#fd-autopull-save");
      if (pullSave) pullSave.onclick = async () => {
        const box = root.querySelector("#fd-autopull");
        await call("foundation.groups.apply", { autoPull: !!(box && box.checked) });
        await paint();
      };
      const pullOk = root.querySelector("#fd-in-approve");
      if (pullOk) pullOk.onclick = () => act("foundation.desk.approveSubmission", { id: intakeFocus });
    }
    await paint();
    const t = setInterval(() => { if (!container.isConnected) { clearInterval(t); evidence = null; return; } paint().catch(() => {}); }, 4000);
  })();
});
