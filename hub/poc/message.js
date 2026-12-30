LT.registerApp("poc/message", function (kernel, container, LT, target) {
// Phone-style SMS over signed profile chat threads (two paths per dyad).
const { PATHS } = LT;
const service = !!(target && typeof target === "object" && !Array.isArray(target) && target.service);
if (service) return;

const $ = (id) => container.querySelector("#" + id);
function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
function statePath() { return kernel.appStatePath("message"); }

const DEFAULT_STATE = { read: {} };

async function readState() {
  const j = await kernel.db.resolveJSON(statePath()).catch(() => null);
  const read = (j && j.read && typeof j.read === "object") ? j.read : {};
  return { read: Object.assign({}, read) };
}

async function writeState(partial) {
  const st = await readState();
  const next = { read: partial.read !== undefined ? partial.read : st.read };
  await kernel.db.writeJSON(statePath(), next);
  return next;
}

// Which thread is on screen right now is session state, not user data: signing it would
// mint a claim on every tab focus. It lives in memory and is answered live over svc, so a
// notifier can only be suppressed while this app is actually running and looking at it.
let focusState = { openPub: null, visible: true };
function patchSuppress(patch) {
  focusState = Object.assign({}, focusState, patch);
  return Promise.resolve(focusState);
}

function peerOf(p) {
  return { traceid: p.tid || p.traceid || "", pub: String(p.pub || "").toLowerCase() };
}

function theirThread(peer) {
  const to = LT.TO_SEG || "to";
  return [...PATHS.PROFILE, peer.traceid, peer.pub, to, kernel.id.traceid, kernel.id.pubHex];
}

async function myThread(peer) {
  return kernel.trust.chatRoot(peer.pub, peer.traceid);
}

async function loadThreadFeeds(peer) {
  const mine = (await kernel.feed(await myThread(peer))).map((m) => Object.assign({}, m, { dir: "out" }));
  const theirs = (await kernel.feed(theirThread(peer))).map((m) => Object.assign({}, m, { dir: "in" }));
  return [...mine, ...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1));
}

function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function dayLabel(ts) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (sameDay) return tr("Today", "今天", "今天");
  if (d.toDateString() === y.toDateString()) return tr("Yesterday", "昨天", "昨天");
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
}

function relTime(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h";
  const d = Math.floor(h / 24);
  if (d < 7) return d + "d";
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function previewText(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > 72 ? t.slice(0, 69) + "…" : t;
}

function unreadCount(msgs, lastReadTs) {
  const mark = typeof lastReadTs === "number" ? lastReadTs : 0;
  let n = 0;
  for (const m of msgs) {
    if (m.dir === "in" && m.ts > mark) n++;
  }
  return n;
}

let screen = "list";
let cur = null;
let roster = [];
let listRows = [];
let sending = false;
let lastSendHint = null;
let stateCache = null;

container.innerHTML = `
  <style>
    .ms{display:flex;flex-direction:column;height:100%;min-height:0;font:14px var(--lt-font);color:var(--lt-text);background:var(--lt-surface);box-sizing:border-box}
    .ms *{box-sizing:border-box}
    .ms-hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,var(--lt-sat,0px));border-bottom:1px solid var(--lt-border);background:var(--lt-surface-2);min-height:48px}
    .ms-hd h1{flex:1;margin:0;font-size:16px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ms-hd button{min-height:36px;min-width:36px;padding:0 12px;border-radius:8px;border:1px solid var(--lt-border);background:var(--lt-surface);color:var(--lt-text);cursor:pointer;font:inherit;font-weight:600}
    .ms-hd button.pri{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent)}
    .ms-hd button:disabled{opacity:.45;cursor:default}
    .ms-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
    .ms-scroll{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:0}
    .ms-empty{color:var(--lt-muted);text-align:center;padding:32px 20px;line-height:1.5}
    .ms-row{display:flex;align-items:center;gap:10px;padding:12px 14px;min-height:56px;border-bottom:1px solid var(--lt-border);cursor:pointer;touch-action:manipulation}
    .ms-row:active{background:var(--lt-surface-2)}
    .ms-av{flex:none;width:40px;height:40px;border-radius:50%;background:var(--lt-accent-soft,#e8f0fe);color:var(--lt-accent);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px}
    .ms-row-main{flex:1;min-width:0}
    .ms-row-top{display:flex;align-items:baseline;gap:8px}
    .ms-row-top b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px}
    .ms-row-top time{flex:none;font-size:12px;color:var(--lt-muted)}
    .ms-preview{font-size:13px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
    .ms-badge{flex:none;min-width:22px;height:22px;padding:0 6px;border-radius:999px;background:var(--lt-accent);color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
    .ms-dot{font-size:10px;margin-right:4px}
    .ms-dot-green{color:#22a06b}.ms-dot-blue{color:#2d6cdf}.ms-dot-yellow{color:#c9a227}.ms-dot-gray{color:var(--lt-muted)}
    .ms-msgs{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:12px 10px 8px;display:flex;flex-direction:column;gap:2px}
    .ms-day{align-self:center;font-size:11px;color:var(--lt-muted);padding:8px 12px;margin:6px 0;background:var(--lt-surface-2);border-radius:999px}
    .ms-group{display:flex;flex-direction:column;max-width:88%;gap:2px;margin:4px 0}
    .ms-group.out{align-self:flex-end;align-items:flex-end}
    .ms-group.in{align-self:flex-start;align-items:flex-start}
    .ms-bubble{padding:10px 12px;border-radius:16px;line-height:1.4;word-break:break-word;white-space:pre-wrap;font-size:15px;max-width:100%}
    .ms-group.out .ms-bubble{background:var(--lt-accent);color:#fff;border-bottom-right-radius:4px}
    .ms-group.in .ms-bubble{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border);border-bottom-left-radius:4px}
    .ms-group.run-tight .ms-bubble{border-radius:12px}
    .ms-group.run-tight .ms-bubble:first-child{border-top-left-radius:16px;border-top-right-radius:16px}
    .ms-group.out.run-tight .ms-bubble:not(:last-child){border-bottom-right-radius:12px}
    .ms-group.in.run-tight .ms-bubble:not(:last-child){border-bottom-left-radius:12px}
    .ms-meta{font-size:11px;color:var(--lt-muted);padding:2px 4px 0;max-width:100%;text-align:right}
    .ms-group.in .ms-meta{text-align:left}
    .ms-compose{flex:none;display:flex;gap:8px;padding:10px 12px;padding-bottom:max(10px,var(--lt-sab,0px));border-top:1px solid var(--lt-border);background:var(--lt-surface-2);align-items:flex-end}
    .ms-compose textarea{flex:1;min-width:0;min-height:40px;max-height:120px;resize:none;border:1px solid var(--lt-border);border-radius:18px;padding:10px 14px;font:inherit;background:var(--lt-surface);color:inherit;outline:none;line-height:1.35}
    .ms-compose textarea:focus{border-color:var(--lt-accent)}
    .ms-compose button{min-height:40px;min-width:64px;border-radius:18px;border:0;background:var(--lt-accent);color:#fff;font-weight:700;cursor:pointer;padding:0 14px}
    .ms-compose button:disabled{opacity:.45;cursor:default}
    .ms-search{flex:none;padding:8px 12px;border-bottom:1px solid var(--lt-border)}
    .ms-search input{width:100%;min-height:40px;border:1px solid var(--lt-border);border-radius:10px;padding:8px 12px;font:inherit;background:var(--lt-surface);color:inherit}
    .ms-sub{font-size:11px;color:var(--lt-muted);font:11px var(--lt-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 14px 6px;margin-top:-4px}
  </style>
  <div class="ms">
    <header class="ms-hd" id="ms-hd"></header>
    <div class="ms-body">
      <div class="ms-scroll" id="ms-list-pane"></div>
      <div class="ms-thread" id="ms-thread-pane" style="display:none;flex:1;min-height:0;flex-direction:column">
        <div class="ms-sub" id="ms-thread-sub"></div>
        <div class="ms-msgs" id="ms-msgs"></div>
        <div class="ms-compose">
          <textarea id="ms-in" rows="1" placeholder="${tr("Message", "訊息", "消息")}" aria-label="${tr("Message", "訊息", "消息")}"></textarea>
          <button type="button" id="ms-send" class="pri">${tr("Send", "送出", "发送")}</button>
        </div>
      </div>
      <div class="ms-new" id="ms-new-pane" style="display:none;flex:1;min-height:0;flex-direction:column">
        <div class="ms-search"><input id="ms-q" placeholder="${tr("Search contacts", "搜尋聯絡人", "搜索联系人")}" aria-label="${tr("Search contacts", "搜尋聯絡人", "搜索联系人")}"></div>
        <div class="ms-scroll" id="ms-pick"></div>
      </div>
    </div>
  </div>`;

function paintHeader() {
  const hd = $("ms-hd");
  if (screen === "list") {
    hd.innerHTML = `<h1>${tr("Messages", "訊息", "消息")}</h1><button type="button" class="pri" id="ms-go-new">${tr("New", "新增", "新建")}</button>`;
    $("ms-go-new").onclick = () => { screen = "new"; paintAll(); };
    return;
  }
  if (screen === "new") {
    hd.innerHTML = `<button type="button" id="ms-back">${tr("Back", "返回", "返回")}</button><h1>${tr("New message", "新訊息", "新消息")}</h1>`;
    $("ms-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  const name = cur ? (cur.traceid || cur.pub.slice(0, 10) + "…") : tr("Chat", "聊天", "聊天");
  hd.innerHTML = `<button type="button" id="ms-back">${tr("Back", "返回", "返回")}</button><h1 id="ms-title">${esc(name)}</h1>`;
  $("ms-back").onclick = async () => {
    await patchSuppress({ openPub: null });
    cur = null;
    screen = "list";
    paintAll();
  };
}

function showPanes() {
  $("ms-list-pane").style.display = screen === "list" ? "" : "none";
  $("ms-thread-pane").style.display = screen === "thread" ? "flex" : "none";
  $("ms-new-pane").style.display = screen === "new" ? "flex" : "none";
}

async function ensureState() {
  if (!stateCache) stateCache = await readState();
  return stateCache;
}

async function markReadForPeer(peer, msgs) {
  let maxIn = 0;
  for (const m of msgs) {
    if (m.dir === "in" && m.ts > maxIn) maxIn = m.ts;
  }
  if (!maxIn) return;
  const st = await ensureState();
  const prev = st.read[peer.pub] || 0;
  if (maxIn <= prev) return;
  st.read[peer.pub] = maxIn;
  stateCache = st;
  await writeState({ read: st.read });
}

function shouldMarkRead() {
  return screen === "thread" && cur && document.visibilityState === "visible" && document.hasFocus();
}

function refreshSuppress() {
  return patchSuppress({
    openPub: (screen === "thread" && cur) ? cur.pub : null,
    visible: document.visibilityState === "visible",
  });
}

async function buildListRows() {
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  roster = (dir.people || []).map(peerOf);
  const st = await ensureState();
  const rows = [];
  await Promise.all(roster.map(async (peer) => {
    const msgs = await loadThreadFeeds(peer);
    if (!msgs.length) return;
    const last = msgs[msgs.length - 1];
    const unread = unreadCount(msgs, st.read[peer.pub]);
    rows.push({
      peer,
      last,
      preview: previewText(last.text),
      rel: relTime(last.ts),
      unread,
      sortTs: last.ts,
    });
  }));
  rows.sort((a, b) => b.sortTs - a.sortTs);
  listRows = rows;
  return rows;
}

async function paintList() {
  const box = $("ms-list-pane");
  const rows = await buildListRows();
  if (!rows.length) {
    box.innerHTML = `<div class="ms-empty">No conversations yet.<br><button type="button" class="pri" id="ms-empty-new" style="margin-top:12px;min-height:40px;padding:0 16px;border-radius:8px;border:0;background:var(--lt-accent);color:#fff;font-weight:700;cursor:pointer">Start a message</button></div>`;
    const btn = $("ms-empty-new");
    if (btn) btn.onclick = () => { screen = "new"; paintAll(); };
    return;
  }
  box.innerHTML = rows.map((r) => {
    const initial = (r.peer.traceid || "?").slice(0, 1).toUpperCase();
    const badge = r.unread > 0 ? `<span class="ms-badge">${r.unread > 99 ? "99+" : r.unread}</span>` : "";
    return `<div class="ms-row" data-pub="${esc(r.peer.pub)}">
      <div class="ms-av">${esc(initial)}</div>
      <div class="ms-row-main">
        <div class="ms-row-top"><b>${esc(r.peer.traceid || r.peer.pub.slice(0, 12) + "…")}</b><time>${esc(r.rel)}</time></div>
        <div class="ms-preview">${esc(r.preview)}</div>
      </div>${badge}</div>`;
  }).join("");
  for (const el of box.querySelectorAll(".ms-row")) {
    el.onclick = () => {
      const pub = el.getAttribute("data-pub");
      const row = roster.find((p) => p.pub === pub);
      if (!row) return;
      openThread(row);
    };
  }
}

async function paintNewPicker() {
  const q = String(($("ms-q") && $("ms-q").value) || "").trim().toLowerCase();
  const box = $("ms-pick");
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  let people = (dir.people || []).map(peerOf);
  if (q) {
    people = people.filter((p) =>
      (p.traceid && p.traceid.toLowerCase().includes(q)) || p.pub.includes(q));
  }
  if (!people.length) {
    box.innerHTML = `<div class="ms-empty">${q ? tr("No matches.", "沒有符合的項目。", "没有匹配的项目。") : tr("Add contacts in Contacts first.", "請先在通訊錄加入聯絡人。", "请先在通讯录加入联系人。")}</div>`;
    return;
  }
  box.innerHTML = people.map((p) => {
    const initial = (p.traceid || "?").slice(0, 1).toUpperCase();
    return `<div class="ms-row" data-pub="${esc(p.pub)}">
      <div class="ms-av">${esc(initial)}</div>
      <div class="ms-row-main">
        <div class="ms-row-top"><b>${esc(p.traceid || p.pub.slice(0, 12) + "…")}</b></div>
        <div class="ms-preview ms-mute" style="font:11px var(--lt-mono)">${esc(p.pub.slice(0, 16))}…</div>
      </div></div>`;
  }).join("");
  for (const el of box.querySelectorAll(".ms-row")) {
    el.onclick = () => {
      const pub = el.getAttribute("data-pub");
      const row = people.find((p) => p.pub === pub);
      if (row) openThread(row);
    };
  }
}

function renderMessages(msgs) {
  const box = $("ms-msgs");
  box.innerHTML = "";
  if (!msgs.length) {
    box.innerHTML = `<div class="ms-empty">No messages yet. Say hello.</div>`;
    return;
  }
  let lastDay = "";
  let lastDir = "";
  let groupEl = null;
  let groupCount = 0;

  function flushGroup() {
    groupEl = null;
    groupCount = 0;
    lastDir = "";
  }

  for (const m of msgs) {
    const dk = dayKey(m.ts);
    if (dk !== lastDay) {
      flushGroup();
      lastDay = dk;
      const sep = document.createElement("div");
      sep.className = "ms-day";
      sep.textContent = dayLabel(m.ts);
      box.appendChild(sep);
    }
    if (m.dir !== lastDir) {
      flushGroup();
      lastDir = m.dir;
      groupEl = document.createElement("div");
      groupEl.className = "ms-group " + (m.dir === "out" ? "out" : "in");
      box.appendChild(groupEl);
      groupCount = 0;
    }
    groupCount++;
    if (groupCount > 1) groupEl.classList.add("run-tight");
    const bubble = document.createElement("div");
    bubble.className = "ms-bubble";
    bubble.textContent = m.text;
    groupEl.appendChild(bubble);
  }

  if (lastSendHint && msgs.length && msgs[msgs.length - 1].dir === "out") {
    const meta = document.createElement("div");
    meta.className = "ms-meta";
    meta.textContent = lastSendHint;
    if (groupEl) groupEl.appendChild(meta);
  }

  box.scrollTop = box.scrollHeight;
}

async function paintThread() {
  if (!cur) return;
  $("ms-title").textContent = cur.traceid || cur.pub.slice(0, 10) + "…";
  const dot = await kernel.call("net.dotOf", cur.pub).catch(() => ({ color: "gray" }));
  const tip = dot.color === "blue" ? "public · station"
    : dot.color === "green" ? "public"
    : dot.color === "yellow" ? "limited"
    : "away";
  $("ms-thread-sub").innerHTML = `<span class="ms-dot ms-dot-${dot.color || "gray"}">●</span> ${esc(tip)} · <span style="font:11px var(--lt-mono)">${esc(cur.pub.slice(0, 20))}…</span>`;
  const msgs = await loadThreadFeeds(cur);
  renderMessages(msgs);
  if (shouldMarkRead()) await markReadForPeer(cur, msgs);
}

function openThread(peer) {
  cur = peer;
  screen = "thread";
  lastSendHint = null;
  paintAll();
  refreshSuppress();
}

async function paintAll() {
  paintHeader();
  showPanes();
  if (screen === "list") await paintList();
  else if (screen === "new") await paintNewPicker();
  else if (screen === "thread") await paintThread();
}

async function doSend() {
  if (!cur || sending) return;
  const ta = $("ms-in");
  const text = String(ta.value || "");
  if (!String(text).trim()) return;
  sending = true;
  $("ms-send").disabled = true;
  try {
    const r = await kernel.post(await myThread(cur), text, cur.pub);
    ta.value = "";
    ta.style.height = "";
    // Honest status: signed locally always; live push only means a connection existed at send time.
    lastSendHint = r.delivered
      ? tr("Saved on your profile · also tried live delivery", "已存在你的個人檔 · 也試過即時送達", "已存在你的个人档 · 也试过即时送达")
      : tr("Saved on your profile · they can read it when they sync", "已存在你的個人檔 · 對方同步後即可讀取", "已存在你的个人档 · 对方同步后即可读取");
    await paintThread();
    if (screen === "list") await paintList();
  } catch (e) {
    lastSendHint = null;
    const box = $("ms-msgs");
    const err = document.createElement("div");
    err.className = "ms-empty";
    err.style.color = "var(--lt-danger)";
    err.textContent = String(e.message || e);
    box.prepend(err);
  } finally {
    sending = false;
    $("ms-send").disabled = false;
  }
}

$("ms-send").onclick = () => { doSend(); };
const taIn = $("ms-in");
taIn.addEventListener("input", () => {
  taIn.style.height = "auto";
  taIn.style.height = Math.min(taIn.scrollHeight, 120) + "px";
});
taIn.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    doSend();
  }
};

const onVis = () => {
  refreshSuppress();
  if (shouldMarkRead() && cur) paintThread();
};
document.addEventListener("visibilitychange", onVis);
window.addEventListener("focus", onVis);

const onPost = kernel.on("post", () => {
  if (!container.isConnected) return;
  if (screen === "thread" && cur) paintThread();
  if (screen === "list") paintList();
});
const onIdentity = kernel.on("identity", () => {
  stateCache = null;
  paintAll();
});

const qEl = $("ms-q");
if (qEl) qEl.oninput = () => { if (screen === "new") paintNewPicker(); };

const tick = setInterval(() => {
  if (!container.isConnected) {
    clearInterval(tick);
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("focus", onVis);
    if (typeof onPost === "function") onPost();
    if (typeof onIdentity === "function") onIdentity();
    patchSuppress({ openPub: null, visible: false });
    kernel.svc("message", null);
    return;
  }
}, 2000);

// Live answer for a notifier: absent svc = app not running = always notify.
kernel.svc("message", {
  focus: () => ({
    openPub: focusState.openPub,
    visible: !!focusState.visible && document.visibilityState === "visible",
  }),
}, {
  _hint: "open Message thread (session state, unsigned)",
  focus: { hint: "which peer thread is on screen", sig: "", readOnly: true },
});

paintAll();
refreshSuppress();
});
