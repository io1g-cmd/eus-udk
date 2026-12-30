LT.registerApp("engine/key", function (kernel, container, LT) {
// Key — the authority this key gives and holds, drawn as a mesh, and what it is doing,
// device by device, with its private workspace under activity/<me>: inbox, agents. Keys are the
// machine-facing half: they are acted on wherever they are shown, with nobody there to confirm.
const ACT = (LT.PATHS && LT.PATHS.ACTIVITY) || ["activity"];
const PROFILE = (LT.PATHS && LT.PATHS.PROFILE) || ["profile"];
const ME = kernel.id.pubHex;
const $ = (sel) => container.querySelector(sel);
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
const TABS = [["keys", "Keys"], ["mesh", "Mesh"], ["device", "Devices"], ["inbox", "Inbox"], ["agents", "Agents"], ["people", "Others"], ["kinds", "Kinds"]];
const KIND_INFO = {
  notify: ["Inbox", "Notices for you. Always on."],
  mi: ["Agents", "MI workspaces. Always on."],
  live: ["Live", "Open apps and link state of this device, every minute."],
  port: ["Sync", "Peers, jobs and needs — counts only."],
  transfer: ["Transfers", "Every fetch and the lane it took. Heavy on busy public nodes."],
};
const ROLE_SEED = ["staff", "manager", "member", "crew", "owner", "co-owner", "runner", "dealer", "guest"];
const TTL = [[0, "Never"], [3.6e6, "1 hour"], [86400000, "1 day"], [7 * 86400000, "1 week"], [30 * 86400000, "30 days"], [365 * 86400000, "1 year"]];const MODES = [["S", "They read"], ["E", "Both ways"]];
const key = (m, p) => kernel.call("key." + m, p);
const cmd = typeof target !== "undefined" && target && typeof target === "object" ? String(target.cmd || "") : "";
let tab = TABS.some((t) => t[0] === cmd) ? cmd : "keys";
let stale = false;
let viewing = null;
let meshRole = "";
let paintT = 0;

function ago(ts) {
  const s = Math.max(0, (Date.now() - (Number(ts) || 0)) / 1000);
  if (!ts) return "—";
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}
function until(ts) {
  if (!ts) return "no end";
  const s = (ts - Date.now()) / 1000;
  if (s <= 0) return "ended";
  if (s < 3600) return Math.ceil(s / 60) + " min left";
  if (s < 86400) return Math.ceil(s / 3600) + " h left";
  return Math.ceil(s / 86400) + " days left";
}
function hue(s) { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }
const short = (pub) => String(pub || "").slice(0, 10) + "…";
const social = new Map();
async function socialOf(tid, pub) {
  if (social.has(pub)) return social.get(pub);
  const j = tid ? await kernel.db.resolveJSON([...PROFILE, tid, pub, "social.json"]).catch(() => null) : null;
  const row = { name: (j && j.name) || "", avatar: (j && typeof j.avatar === "string" && j.avatar.startsWith("data:")) ? j.avatar : "" };
  social.set(pub, row);
  return row;
}
function av(tid, pub, s, size) {
  const z = size || 36;
  const inner = s && s.avatar ? `<img alt="" src="${esc(s.avatar)}">` : esc(String(tid || pub || "?").slice(0, 2).toUpperCase());
  return `<span class="ac-av" style="width:${z}px;height:${z}px;background:hsl(${hue(tid || pub)},45%,42%)">${inner}</span>`;
}
async function who(pub, tid) {
  if (pub === ME) return { pub, tid: kernel.id.traceid, name: "You", s: await socialOf(kernel.id.traceid, pub) };
  const s = await socialOf(tid, pub);
  return { pub, tid, name: s.name || tid || short(pub), s };
}
const scopeText = (on) => (!on || on[0] === "*" ? "everything" : on.join(", "));
const canText = (can) => (!can || can[0] === "*" ? "any action" : can.join(", "));

container.innerHTML = `<style>
  .ac{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
  .ac *{box-sizing:border-box}
  .ac button{font:inherit;color:inherit;cursor:pointer}
  .ac-hd{flex:none;display:flex;align-items:center;gap:10px;padding:calc(12px + var(--lt-sat,0px)) 14px 0;background:var(--lt-surface)}
  .ac-hd b{font-size:18px;font-weight:750;letter-spacing:-.01em;white-space:nowrap}
  .ac-hd small{min-width:0;color:var(--lt-muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ac-hd .sp{flex:1}
  .ac-btn{border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:9px;padding:7px 11px;font-weight:600;white-space:nowrap}
  .ac-btn.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
  .ac-btn.warn{color:#d93025}
  .ac-btn:disabled{opacity:.5;cursor:default}
  .ac-tabs{flex:none;display:flex;gap:2px;padding:8px 10px 0;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);overflow-x:auto;scrollbar-width:none}
  .ac-tabs::-webkit-scrollbar{display:none}
  .ac-tabs button{border:0;background:transparent;color:var(--lt-muted);font-weight:650;padding:8px 12px;border-bottom:2px solid transparent;white-space:nowrap}
  .ac-tabs button.on{color:var(--lt-accent);border-bottom-color:var(--lt-accent)}
  .ac-bd{flex:1;min-height:0;overflow:auto;padding:12px 12px calc(16px + var(--lt-sab,0px))}
  .ac-card{border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);padding:12px;margin:0 0 10px;min-width:0}
  .ac-card h3{margin:0 0 8px;font-size:14px;display:flex;align-items:center;gap:8px}
  .ac-sec{display:flex;align-items:center;gap:8px;margin:14px 2px 8px;font-weight:750;font-size:13px}
  .ac-sec small{color:var(--lt-muted);font-weight:500}
  .ac-sec .sp{flex:1}
  .ac-dot{width:9px;height:9px;border-radius:50%;background:#aaa;flex:none}
  .ac-dot.on{background:#1fae6a;box-shadow:0 0 0 3px #1fae6a33}
  .ac-meta{color:var(--lt-muted);font-size:12px;line-height:1.45}
  .ac-apps{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .ac-apps span{padding:4px 10px;border-radius:999px;border:1px solid var(--lt-border);background:var(--lt-surface-2);font-size:12px}
  .ac-apps span.on{border-color:var(--lt-accent);color:var(--lt-accent)}
  .ac-nums{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:8px;margin-top:8px}
  .ac-nums div{padding:8px;border-radius:10px;background:var(--lt-surface-2);text-align:center}
  .ac-nums b{display:block;font-size:18px}
  .ac-nums small{color:var(--lt-muted);font-size:11px}
  .ac-row{display:flex;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface);margin:0 0 8px;min-width:0}
  .ac-row.tap{cursor:pointer}
  .ac-row.tap:hover{border-color:var(--lt-accent)}
  .ac-row.dim{opacity:.62}
  .ac-row .t{flex:1;min-width:0}
  .ac-row .t b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ac-row .t>span{display:block;color:var(--lt-muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ac-row .m{flex:none;color:var(--lt-muted);font-size:11px}
  .ac-row.unread .t b::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--lt-accent);margin-right:6px;vertical-align:middle}
  .ac-more{flex:none;border:0;background:transparent;width:32px;height:32px;border-radius:8px;font-size:18px;line-height:1;color:var(--lt-muted)}
  .ac-more:hover{background:var(--lt-surface-2)}
  .ac-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:700;background:var(--lt-surface-2);color:var(--lt-muted);margin-left:6px;vertical-align:1px}
  .ac-pill.ok{background:#1fae6a22;color:#168a53}
  .ac-pill.bad{background:#d9302522;color:#b3261e}
  .ac-av{flex:none;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:12px;overflow:hidden}
  .ac-av img{width:100%;height:100%;object-fit:cover}
  .ac-empty{color:var(--lt-muted);text-align:center;padding:22px 10px;line-height:1.55}
  .ac-ro{display:flex;align-items:center;gap:10px;padding:10px 12px;margin:0 0 10px;border-radius:12px;background:var(--lt-accent-soft,#e8f0fe)}
  .ac-ro .sp{flex:1}
  .ac-kind{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);margin:0 0 8px}
  .ac-kind .t{flex:1;min-width:0}
  .ac-kind .t b{display:flex;align-items:center;gap:6px}
  .ac-kind .t span{display:block;color:var(--lt-muted);font-size:12px;margin-top:2px}
  .ac-heavy{padding:1px 7px;border-radius:999px;border:1px solid #e6a23c;color:#e6a23c;font-size:10px;font-weight:700}
  .ac-sw{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10px;color:var(--lt-muted)}
  .ac-sw input{width:18px;height:18px}
  .ac-acts{display:flex;flex-wrap:wrap;gap:8px}
  .ac-chips{display:flex;flex-wrap:wrap;gap:6px}
  .ac-chip{border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:999px;padding:5px 11px;font-size:12px;font-weight:600}
  .ac-chip.on{background:var(--lt-text);border-color:var(--lt-text);color:var(--lt-surface)}
  .ac-chip i{font-style:normal;opacity:.6;margin-left:4px}
  .ac-chip.x{display:inline-flex;align-items:center;gap:6px;max-width:100%;overflow-wrap:anywhere;background:var(--lt-surface-2)}
  .ac-chip.x b{font-weight:800;opacity:.6}
  .ac-sheet{position:absolute;inset:0;z-index:20;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center}
  .ac-sheet-in{width:min(560px,100%);max-height:92%;display:flex;flex-direction:column;background:var(--lt-surface);border-radius:16px 16px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.2)}
  @media (min-width:700px){.ac-sheet{align-items:center}.ac-sheet-in{border-radius:16px}}
  .ac-sheet-hd{flex:none;display:flex;align-items:center;gap:8px;padding:14px 14px 8px}
  .ac-sheet-hd b{flex:1;font-size:16px}
  .ac-sheet-bd{flex:1;min-height:0;overflow:auto;padding:4px 14px 12px}
  .ac-sheet-ft{flex:none;display:flex;gap:8px;justify-content:flex-end;padding:10px 14px calc(12px + var(--lt-sab,0px));border-top:1px solid var(--lt-border)}
  .ac-f{margin:0 0 14px}
  .ac-f>label{display:block;font-weight:700;margin:0 0 6px}
  .ac-f>label small{font-weight:500;color:var(--lt-muted);margin-left:6px}
  .ac-in{width:100%;min-width:0;font:inherit;font-size:16px;padding:9px 11px;border-radius:10px;border:1px solid var(--lt-border);background:var(--lt-surface-2);color:inherit}
  .ac-in.sm{font-size:13px;padding:7px 9px}
  textarea.ac-in{resize:vertical;min-height:70px;font-size:13px;font-family:ui-monospace,Menlo,monospace}
  .ac-line{display:flex;gap:8px;align-items:center;min-width:0}
  .ac-line>.ac-in{flex:1}
  .ac-pick{max-height:190px;overflow:auto;border:1px solid var(--lt-border);border-radius:10px;margin-top:6px}
  .ac-pick button{display:flex;width:100%;gap:10px;align-items:center;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:8px 10px;text-align:left}
  .ac-pick button:last-child{border-bottom:0}
  .ac-pick button.on{background:var(--lt-accent-soft,#e8f0fe)}
  .ac-pick span:not(.ac-av){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ac-err{color:#b3261e;font-size:12px;margin-top:8px;min-height:1em}
  .ac-qr{display:flex;flex-direction:column;align-items:center;gap:10px;padding:6px 0}
  .ac-qr svg{width:min(240px,70vw);height:auto;background:#fff;border-radius:12px;padding:8px}
  .ac-chain{display:flex;flex-direction:column;gap:6px}
  .ac-chain div{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:var(--lt-surface-2)}
  .ac-menu{position:absolute;z-index:30;min-width:190px;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:6px}
  .ac-menu button{display:block;width:100%;border:0;background:transparent;text-align:left;padding:9px 12px;border-radius:8px;font-weight:600}
  .ac-menu button:hover{background:var(--lt-surface-2)}
  .ac-menu button.warn{color:#d93025}
  .ac-mesh{overflow:auto;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface)}
  .ac-mesh svg{display:block}
  .ac-mesh g.n{cursor:pointer}
  .ac-toast{position:absolute;left:50%;top:calc(12px + var(--lt-sat,0px));transform:translateX(-50%);z-index:40;background:#222;color:#fff;padding:9px 14px;border-radius:10px;font-size:13px;max-width:90%;pointer-events:none}
</style>
<div class="ac">
  <div class="ac-hd"><b>Key &amp; Activity</b><small id="ac-dev"></small><span class="sp"></span><button type="button" class="ac-btn" id="ac-now" aria-label="refresh">↻</button></div>
  <div class="ac-tabs" id="ac-tabs">${TABS.map(([k, l]) => `<button type="button" data-tab="${k}" class="${k === tab ? "on" : ""}">${tr(l, ({ Keys: "鑰匙", Mesh: "網格", Devices: "裝置", Inbox: "收件匣", Agents: "代理", Others: "其他人", Kinds: "種類" })[l] || l, ({ Keys: "钥匙", Mesh: "网格", Devices: "设备", Inbox: "收件箱", Agents: "代理", Others: "其他人", Kinds: "种类" })[l] || l)}</button>`).join("")}</div>
  <div class="ac-bd" id="ac-bd"></div>
</div>`;
const root = $(".ac");

for (const b of container.querySelectorAll("[data-tab]")) b.onclick = () => { tab = b.dataset.tab; viewing = null; paintTabs(); paint(); };
$("#ac-now").onclick = async () => { await kernel.call("activity.now").catch(() => {}); paint(); };
kernel.call("activity.device").then((d) => { $("#ac-dev").textContent = d ? d.label + " · " + d.id : ""; }).catch(() => {});
function paintTabs() { for (const b of container.querySelectorAll("[data-tab]")) b.classList.toggle("on", b.dataset.tab === tab); }
function toast(msg) {
  const t = document.createElement("div");
  t.className = "ac-toast";
  t.textContent = msg;
  root.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}
const errText = (e) => String((e && e.message) || e);

// ---- sheets and menus --------------------------------------------------------------------
function sheet(title, body, foot) {
  closeMenu();
  const el = document.createElement("div");
  el.className = "ac-sheet";
  el.innerHTML = `<div class="ac-sheet-in" role="dialog" aria-label="${esc(title)}"><div class="ac-sheet-hd"><b>${esc(title)}</b><button type="button" class="ac-more" data-x aria-label="close">✕</button></div>
    <div class="ac-sheet-bd">${body}</div>${foot ? `<div class="ac-sheet-ft">${foot}</div>` : ""}</div>`;
  el.close = () => { el.remove(); if (stale && !root.querySelector(".ac-sheet")) { stale = false; paint(); } };
  el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) el.close(); });
  root.appendChild(el);
  return el;
}
let menuEl = null;
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
/** A "…" menu beside its button, kept inside the app whatever the size. items: [label, fn, warn?] */
function menu(btn, items) {
  closeMenu();
  const el = document.createElement("div");
  el.className = "ac-menu";
  el.setAttribute("role", "menu");
  el.innerHTML = items.map(([l, , warn], i) => `<button type="button" role="menuitem" data-i="${i}"${warn ? ' class="warn"' : ""}>${esc(l)}</button>`).join("");
  root.appendChild(el);
  const r = btn.getBoundingClientRect(), box = root.getBoundingClientRect(), m = el.getBoundingClientRect();
  const z = box.width / root.offsetWidth || 1;
  const left = Math.max(6, Math.min((r.right - box.left) / z - m.width / z, root.offsetWidth - m.width / z - 6));
  const below = (r.bottom - box.top) / z + 4;
  const top = below + m.height / z > root.offsetHeight - 6 ? Math.max(6, (r.top - box.top) / z - m.height / z - 4) : below;
  el.style.left = left + "px";
  el.style.top = top + "px";
  el.onclick = (e) => {
    const b = e.target.closest("[data-i]");
    if (!b) return;
    closeMenu();
    Promise.resolve(items[+b.dataset.i][1]()).catch((x) => toast(errText(x)));
  };
  menuEl = el;
}
container.addEventListener("pointerdown", (e) => { if (menuEl && !e.target.closest(".ac-menu") && !e.target.closest(".ac-more")) closeMenu(); }, true);
const rowMenus = new WeakSet();
function armRowMenu(btn) {
  const row = btn.closest(".ac-row");
  if (!row || rowMenus.has(row)) return;
  rowMenus.add(row);
  row.addEventListener("contextmenu", (e) => { e.preventDefault(); btn.click(); });
}
async function copy(text, what) {
  const ok = await kernel.call("device.copy", text).then(() => true).catch(() => false)
    || await navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  toast(ok ? what + " copied" : "Copy failed");
}
async function showToken(title, token, hint) {
  const svg = await kernel.call("qr.svg", [token, 240]).catch(() => "");
  const s = sheet(title, `<div class="ac-qr">${svg || ""}<div class="ac-meta" style="text-align:center">${esc(hint || "Show this to the machine or person who should know.")}</div>
    <textarea class="ac-in" readonly rows="3">${esc(token)}</textarea></div>`, `<button type="button" class="ac-btn" data-copy>Copy</button><button type="button" class="ac-btn pri" data-x>Done</button>`);
  s.querySelector("[data-copy]").onclick = () => copy(token, "Key");
}
async function scanText() {
  const r = await kernel.call("camera.open", { plugin: "qr", title: "Scan a key" }).catch((e) => { toast(errText(e)); return null; });
  return r && r.value ? String(r.value) : "";
}

// ---- people picker -----------------------------------------------------------------------
let people = null;
async function peopleList() {
  if (people) return people;
  const d = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const seen = new Map();
  for (const p of (d && d.people) || []) if (p.pub && p.pub !== ME && !seen.has(p.pub)) seen.set(p.pub, { pub: p.pub, tid: p.tid || "", tags: p.tags || [] });
  people = [...seen.values()];
  for (const p of people) Object.assign(p, await who(p.pub, p.tid));
  return people;
}
/** Picker inside a form: search the people I know, or paste a 64-hex key. Returns get() → {pub, tid}|null. */
async function personField(host, preset) {
  host.innerHTML = `<div class="ac-line"><input class="ac-in" data-q placeholder="Search people or paste a key" autocomplete="off"><button type="button" class="ac-btn" data-scan aria-label="scan">⌗</button></div><div class="ac-pick" data-list></div>`;
  const list = host.querySelector("[data-list]"), q = host.querySelector("[data-q]");
  const all = await peopleList();
  let chosen = preset ? Object.assign({}, preset) : null;
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    const pasted = /^[0-9a-f]{64}$/.test(s) && !all.some((p) => p.pub === s) ? [{ pub: s, tid: "", name: short(s), s: {} }] : [];
    const rows = pasted.concat(all.filter((p) => !s || p.name.toLowerCase().includes(s) || p.tid.toLowerCase().includes(s) || p.pub.startsWith(s))).slice(0, 40);
    if (chosen && !rows.some((p) => p.pub === chosen.pub)) rows.unshift(chosen);
    list.innerHTML = rows.length ? rows.map((p) => `<button type="button" data-pub="${esc(p.pub)}" class="${chosen && chosen.pub === p.pub ? "on" : ""}">${av(p.tid, p.pub, p.s, 26)}<span><b>${esc(p.name || short(p.pub))}</b> <small class="ac-meta">${esc(p.tid || short(p.pub))}</small></span>${chosen && chosen.pub === p.pub ? "✓" : ""}</button>`).join("")
      : `<div class="ac-empty">Nobody yet — paste their key or scan it.</div>`;
    for (const b of list.querySelectorAll("[data-pub]")) b.onclick = () => { chosen = rows.find((p) => p.pub === b.dataset.pub); draw(); };
  };
  q.oninput = draw;
  host.querySelector("[data-scan]").onclick = async () => {
    const t = (await scanText()).trim();
    const pub = (t.match(/[0-9a-f]{64}/i) || [""])[0].toLowerCase();
    if (pub) { q.value = pub; draw(); } else if (t) toast("No key in that code");
  };
  draw();
  return () => (chosen ? { pub: chosen.pub, tid: chosen.tid || "" } : null);
}
/** Chips that toggle, plus free words typed in. Returns get() → string[]. */
function chipField(host, options, picked, opts) {
  const o = opts || {};
  const set = new Set(picked || []);
  const extra = () => [...set].filter((x) => !options.some((p) => p[0] === x));
  const draw = () => {
    host.innerHTML = `<div class="ac-chips">${options.concat(extra().map((x) => [x, x])).map(([v, l, n]) => `<button type="button" class="ac-chip${set.has(v) ? " on" : ""}" data-v="${esc(v)}">${esc(l)}${n ? `<i>${esc(n)}</i>` : ""}</button>`).join("")}</div>
      ${o.free === false ? "" : `<div class="ac-line" style="margin-top:8px"><input class="ac-in sm" data-add placeholder="${esc(o.placeholder || "Add…")}" autocomplete="off"><button type="button" class="ac-btn" data-plus>Add</button></div>`}`;
    for (const b of host.querySelectorAll("[data-v]")) b.onclick = () => {
      const v = b.dataset.v;
      if (o.single) { const was = set.has(v); set.clear(); if (!was || o.required) set.add(v); }
      else if (set.has(v)) set.delete(v); else { if (o.any && v === o.any) set.clear(); else if (o.any) set.delete(o.any); set.add(v); }
      draw();
    };
    const add = host.querySelector("[data-add]");
    if (add) {
      const go = () => {
        const v = (o.norm || ((x) => x.trim()))(add.value);
        if (!v) return;
        if (o.single) set.clear();
        if (o.any) set.delete(o.any);
        set.add(v);
        draw();
        host.querySelector("[data-add]").focus();
      };
      host.querySelector("[data-plus]").onclick = go;
      add.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
    }
  };
  draw();
  return () => [...set];
}
const roleNorm = (v) => String(v || "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 32);
const pathNorm = (v) => String(v || "").trim().replace(/^\/+|\/+$/g, "");

// ---- giving a key ------------------------------------------------------------------------
/** The one sheet for give, edit and renew. pre: { to:{pub,tid}, role, on, can, depth, ttl, via, note } */
async function giveSheet(pre) {
  const p = pre || {};
  const held = (await key("held").catch(() => [])).filter((h) => h.ok && h.depth >= 1);
  const roles = await kernel.call("trend.top", { ns: "key.role", n: 10, seed: ROLE_SEED }).catch(() => ROLE_SEED.map((token) => ({ token, label: token })));
  const s = sheet(p.edit ? "Change key" : "Give a key", `
    <div class="ac-f"><label>To</label><div data-who></div></div>
    <div class="ac-f"><label>As <small>a role — on machines that trust you, it decides what they may open</small></label><div data-role></div></div>
    <div class="ac-f"><label>Where <small>paths or places it covers</small></label><div data-on></div></div>
    <div class="ac-f"><label>May <small>actions it allows — "write" must be named; Anything never signs as you</small></label><div data-can></div></div>
    <div class="ac-f"><label>Pass it on</label><div data-depth></div></div>
    <div class="ac-f"><label>Ends</label><div data-ttl></div></div>
    ${held.length ? `<div class="ac-f"><label>Standing on <small>a key you hold that lets you pass authority on</small></label><div data-via></div><div class="ac-meta" data-viawhy style="margin-top:6px"></div></div>` : ""}
    <div class="ac-f"><label>Note</label><input class="ac-in sm" data-note maxlength="200" value="${esc(p.note || "")}" placeholder="Optional"></div>
    <div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-sign>Sign</button>`);
  const getWho = await personField(s.querySelector("[data-who]"), p.to ? await who(p.to.pub, p.to.tid) : null);
  const getRole = chipField(s.querySelector("[data-role]"), roles.map((r) => [r.token, r.label]), [p.role || "member"], { single: true, required: true, norm: roleNorm, placeholder: "Another role…" });
  const getOn = chipField(s.querySelector("[data-on]"), [["*", "Everything"]], p.on || ["*"], { any: "*", norm: pathNorm, placeholder: "e.g. mars/olympus or profile/…/shop" });
  const getCan = chipField(s.querySelector("[data-can]"), [["*", "Anything"], ["write", "Write as me"]], p.can || ["*"], { any: "*", norm: roleNorm, placeholder: "e.g. dock, sell" });
  const getDepth = chipField(s.querySelector("[data-depth]"), [["0", "No"], ["1", "1 level"], ["2", "2 levels"], ["3", "3 levels"]], [String(p.depth || 0)], { single: true, required: true, free: false });
  const getTtl = chipField(s.querySelector("[data-ttl]"), TTL.map(([v, l]) => [String(v), l]), [String(p.ttl != null ? p.ttl : 0)], { single: true, required: true, free: false });
  const viaEl = s.querySelector("[data-via]");
  const getVia = viaEl ? chipField(viaEl, [["", "My own authority"]].concat(held.map((h) => [h.path.join("/"), h.role + " · from " + (h.issTid || short(h.iss))])), [p.via || ""], { single: true, required: true, free: false }) : () => [p.via || ""];
  const untrusted = new Map();
  for (const h of held) if (!h.anchored) untrusted.set(h.path.join("/"), (await who(h.root, h.rootTid)).name);
  const viaWhy = () => {
    const n = untrusted.get(getVia()[0]);
    s.querySelector("[data-viawhy]").textContent = n ? `This machine does not trust ${n} as a start — that only matters for keys shown here. What you sign stands on ${n}'s chain, so every machine that trusts ${n} accepts it.` : "";
  };
  if (viaEl) { viaEl.addEventListener("click", viaWhy); viaWhy(); }
  s.querySelector("[data-sign]").onclick = async (e) => {
    const err = s.querySelector("[data-err]");
    const to = getWho();
    if (!to) { err.textContent = "Choose who gets it."; return; }
    const ttl = Number(getTtl()[0]) || 0;
    const via = getVia()[0];
    e.target.disabled = true;
    try {
      const r = await key("grant", {
        to: to.pub, tid: to.tid, role: getRole()[0], on: getOn(), can: getCan(), depth: Number(getDepth()[0]) || 0,
        ttl: ttl || undefined, via: via || undefined, note: s.querySelector("[data-note]").value,
      });
      if (p.edit && p.edit.path.join("/") !== r.path.join("/")) await key("revoke", { path: p.edit.path }).catch(() => {});
      kernel.call("trend.bump", { ns: "key.role", token: r.role, w: 2 }).catch(() => {});
      s.close();
      paint();
      showToken("Key signed", r.token, "It already reached them if they are online. Machines that trust you act on it when they show it.");
    } catch (x) { err.textContent = errText(x); e.target.disabled = false; }
  };
}
async function checkSheet() {
  const s = sheet("Check a key", `<div class="ac-f"><label>Key</label><textarea class="ac-in" data-t placeholder="eus-key:…"></textarea></div>
    <div class="ac-acts"><button type="button" class="ac-btn" data-scan>Scan</button></div><div data-out style="margin-top:12px"></div>`,
    `<button type="button" class="ac-btn" data-x>Close</button><button type="button" class="ac-btn" data-keep disabled>Keep here</button><button type="button" class="ac-btn pri" data-go>Check</button>`);
  const t = s.querySelector("[data-t]"), out = s.querySelector("[data-out]"), keepB = s.querySelector("[data-keep]");
  const go = async () => {
    const r = await key("verify", { token: t.value.trim() }).catch((e) => ({ ok: false, why: errText(e) }));
    keepB.disabled = !r.chain;
    out.innerHTML = `<div class="ac-row"><div class="t"><b>${r.ok ? "✓ Valid here" : "✕ " + esc(r.why || "Not valid")}</b>
      <span>${r.chain ? esc(r.role + " · " + scopeText(r.on) + " · " + canText(r.can) + " · " + until(r.exp)) : ""}</span></div></div>${r.chain ? await chainHtml(r.chain) : ""}`;
  };
  s.querySelector("[data-go]").onclick = go;
  s.querySelector("[data-scan]").onclick = async () => { const v = await scanText(); if (v) { t.value = v; go(); } };
  keepB.onclick = async () => { await key("keep", { token: t.value.trim() }).catch((e) => toast(errText(e))); toast("Kept — it syncs on from here"); s.close(); paint(); };
}
async function chainHtml(chain) {
  const rows = [];
  for (const x of chain) {
    const a = await who(x.iss, x.issTid), b = await who(x.sub, x.subTid);
    rows.push(`<div>${av(a.tid, a.pub, a.s, 24)}<span class="ac-meta">${esc(a.name)} → <b>${esc(b.name)}</b> as ${esc(x.role)}</span></div>`);
  }
  return `<div class="ac-chain">${rows.join("")}</div>`;
}
async function trustSheet() {
  const s = sheet("Trust a start", `<div class="ac-meta" style="margin-bottom:12px">Keys that start at this key are acted on here without asking — like a station that trusts Earth.</div>
    <div class="ac-f"><label>Key</label><div data-who></div></div><div class="ac-f"><label>Note</label><input class="ac-in sm" data-note placeholder="e.g. Headquarters"></div><div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Trust</button>`);
  const getWho = await personField(s.querySelector("[data-who]"));
  s.querySelector("[data-go]").onclick = async () => {
    const w = getWho();
    if (!w) { s.querySelector("[data-err]").textContent = "Choose a key."; return; }
    await key("anchor", { pub: w.pub, tid: w.tid, note: s.querySelector("[data-note]").value }).catch((e) => toast(errText(e)));
    s.close();
    paint();
  };
}
async function placeSheet(cur) {
  const s = sheet("This machine stands for", `<div class="ac-meta" style="margin-bottom:12px">Keys from starts you trust apply here when they cover one of these places. None = any.</div><div data-on></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Save</button>`);
  const get = chipField(s.querySelector("[data-on]"), [], cur, { norm: pathNorm, placeholder: "e.g. mars/olympus/station-7" });
  s.querySelector("[data-go]").onclick = async () => { await key("setHere", { on: get().length ? get() : "*" }).catch((e) => toast(errText(e))); s.close(); paint(); };
}
async function openSheet(role) {
  const s = sheet("Open a path to " + role, `<div class="ac-f"><label>Path <small>one of yours; everything below it opens too</small></label><input class="ac-in" data-p value="${esc(PROFILE.concat([kernel.id.traceid, ME]).join("/"))}/"></div>
    <div class="ac-f"><label>Access</label><div data-m></div></div><div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Open</button>`);
  const getM = chipField(s.querySelector("[data-m]"), MODES, ["S"], { single: true, required: true, free: false });
  s.querySelector("[data-go]").onclick = async () => {
    try { await key("open", { role, path: pathNorm(s.querySelector("[data-p]").value), mode: getM()[0] }); s.close(); paint(); }
    catch (e) { s.querySelector("[data-err]").textContent = errText(e); }
  };
}
/** Sign on someone's profile path for them, by their key that names write. */
async function writeSheet(h) {
  const a = await who(h.iss, h.issTid);
  const base = (h.on || []).find((x) => x !== "*") || [...PROFILE, h.issTid || a.tid, h.iss].join("/");
  const s = sheet("Write for " + a.name, `<div class="ac-meta" style="margin-bottom:10px">You sign with your own key; everyone who reads ${esc(a.name)} takes it as theirs while your key holds.</div>
    <div class="ac-f"><label>Path</label><input class="ac-in" data-p value="${esc(base)}"></div>
    <div class="ac-f"><label>Content <small>JSON or text</small></label><textarea class="ac-in" data-c rows="6"></textarea></div><div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Sign for them</button>`);
  const pathEl = s.querySelector("[data-p]"), c = s.querySelector("[data-c]");
  pathEl.onchange = async () => {
    const t = await kernel.db.resolveText(pathNorm(pathEl.value).split("/")).catch(() => undefined);
    if (t !== undefined) c.value = t;
  };
  s.querySelector("[data-go]").onclick = async () => {
    const path = pathNorm(pathEl.value).split("/");
    let json;
    try { json = JSON.parse(c.value); } catch { json = undefined; }
    try {
      await key("write", json !== undefined ? { path, json } : { path, text: c.value });
      s.close();
      toast("Signed for " + a.name);
    } catch (e) { s.querySelector("[data-err]").textContent = errText(e); }
  };
}
async function revokeSheet(g) {
  const b = await who(g.sub, g.subTid);
  const s = sheet("Revoke", `<div class="ac-meta">${esc(b.name)} stops being ${esc(g.role)} everywhere the word reaches — and so does everyone they passed it on to.</div>`,
    `<button type="button" class="ac-btn" data-x>Keep</button><button type="button" class="ac-btn pri" data-go style="background:#d93025;border-color:#d93025">Revoke</button>`);
  s.querySelector("[data-go]").onclick = async () => { await key("revoke", { path: g.path }).catch((e) => toast(errText(e))); s.close(); paint(); };
}
async function markSheet() {
  const s = sheet("Mark something you hold", `<div class="ac-meta" style="margin-bottom:12px">A digest names the thing — a file, a serial, a document. Signing it says you hold it; you can hand it on later.</div>
    <div class="ac-f"><label>Digest</label><div class="ac-line"><input class="ac-in sm" data-d placeholder="md5 / sha-256 hex"><label class="ac-btn">File<input type="file" data-f hidden></label></div></div>
    <div class="ac-f"><label>Name</label><input class="ac-in sm" data-n maxlength="200" placeholder="e.g. Painting #1"></div><div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Sign</button>`);
  s.querySelector("[data-f]").onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const d = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
    s.querySelector("[data-d]").value = [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
    if (!s.querySelector("[data-n]").value) s.querySelector("[data-n]").value = f.name;
  };
  s.querySelector("[data-go]").onclick = async () => {
    try { await key("mark", { of: s.querySelector("[data-d]").value.trim(), note: s.querySelector("[data-n]").value }); s.close(); paint(); }
    catch (e) { s.querySelector("[data-err]").textContent = errText(e); }
  };
}
async function handSheet(m) {
  const s = sheet("Hand on " + (m.note || short(m.of)), `<div class="ac-f"><label>To</label><div data-who></div></div><div class="ac-meta">It stays yours until they take it. Marking it again calls the hand-over back.</div><div class="ac-err" data-err></div>`,
    `<button type="button" class="ac-btn" data-x>Cancel</button><button type="button" class="ac-btn pri" data-go>Hand on</button>`);
  const getWho = await personField(s.querySelector("[data-who]"));
  s.querySelector("[data-go]").onclick = async () => {
    const w = getWho();
    if (!w) { s.querySelector("[data-err]").textContent = "Choose who."; return; }
    try { await key("give", { of: m.of, to: w.pub, tid: w.tid }); s.close(); paint(); }
    catch (e) { s.querySelector("[data-err]").textContent = errText(e); }
  };
}

// ---- Keys tab ----------------------------------------------------------------------------
function status(r) {
  if (r.ok && r.anchored === false) return `<span class="ac-pill bad">start not trusted</span>`;
  if (r.ok) return `<span class="ac-pill ok">valid</span>`;
  return `<span class="ac-pill bad">${esc(r.why || "not valid")}</span>`;
}
const ttlOf = (r) => (r.exp ? Math.max(3.6e6, r.exp - (r.ts || Date.now())) : 0);
async function paintKeys(bd) {
  const [held, issued, anchors, here, roles, opens, marks] = await Promise.all([
    key("held"), key("issued"), key("anchors"), key("here"), key("roles"), key("opens", {}), key("marks"),
  ].map((p) => p.catch(() => null)));
  const roleCount = {};
  for (const list of Object.values(roles || {})) for (const r of list) roleCount[r] = (roleCount[r] || 0) + 1;
  const roleNames = [...new Set(Object.keys(roleCount).concat(Object.keys(opens || {}), (issued || []).filter((g) => g.ok).map((g) => g.role)))].sort();
  const html = [];
  html.push(`<div class="ac-acts"><button type="button" class="ac-btn pri" data-give>+ Give a key</button><button type="button" class="ac-btn" data-check>Check a key</button><button type="button" class="ac-btn" data-mark>Mark a thing</button></div>`);

  html.push(`<div class="ac-sec">Keys you hold<small>${(held || []).length}</small></div>`);
  if (!(held || []).length) html.push(`<div class="ac-empty">Nobody has given you a key yet.</div>`);
  for (const [i, h] of (held || []).entries()) {
    const a = await who(h.iss, h.issTid);
    html.push(`<div class="ac-row${h.ok ? "" : " dim"}">${av(a.tid, a.pub, a.s)}<div class="t"><b>${esc(h.role)} · from ${esc(a.name)}${status(h)}</b>
      <span>${esc(scopeText(h.on))} · ${esc(canText(h.can))} · ${esc(until(h.exp))}${h.chain > 1 ? " · " + h.chain + " levels from the start" : ""}</span></div><button type="button" class="ac-more" data-held="${i}" aria-label="more">⋯</button></div>`);
  }

  html.push(`<div class="ac-sec">Keys you gave<small>${(issued || []).length}</small></div>`);
  if (!(issued || []).length) html.push(`<div class="ac-empty">Give someone a role — staff, crew, co-owner — and every machine that trusts you will know.</div>`);
  for (const [i, g] of (issued || []).entries()) {
    const b = await who(g.sub, g.subTid);
    html.push(`<div class="ac-row${g.ok ? "" : " dim"}">${av(b.tid, b.pub, b.s)}<div class="t"><b>${esc(b.name)} · ${esc(g.role)}${status(g)}</b>
      <span>${esc(scopeText(g.on))} · ${esc(canText(g.can))} · ${esc(until(g.exp))}${g.depth ? " · may pass on " + g.depth : ""}</span></div><button type="button" class="ac-more" data-gave="${i}" aria-label="more">⋯</button></div>`);
  }

  html.push(`<div class="ac-sec">This machine<span class="sp"></span><button type="button" class="ac-btn" data-trust>+ Trust a start</button></div>`);
  html.push(`<div class="ac-row tap" data-place><div class="t"><b>Stands for</b><span>${esc((here || []).length ? here.join(", ") : "Any place")}</span></div><div class="m">Edit ›</div></div>`);
  for (const [i, a] of (anchors || []).entries()) {
    const w = await who(a.pub, a.tid);
    html.push(`<div class="ac-row">${av(w.tid, w.pub, w.s, 30)}<div class="t"><b>${a.me ? "Your own key" : esc(w.name)}</b><span>${a.me ? "Always trusted" : esc(a.note || "Keys starting here are acted on without asking")}</span></div>
      ${a.me ? "" : `<button type="button" class="ac-more" data-anchor="${i}" aria-label="more">⋯</button>`}</div>`);
  }
  html.push(`<div class="ac-sec">Roles here<small>what each role opens on this machine</small></div>`);
  if (!roleNames.length) html.push(`<div class="ac-empty">No roles yet. When a trusted key arrives, its role shows here — open paths to it so it can work.</div>`);
  for (const r of roleNames) {
    const paths = (opens || {})[r] || [];
    html.push(`<div class="ac-card"><h3>${esc(r)}${roleCount[r] ? `<span class="ac-pill">${roleCount[r]} ${roleCount[r] === 1 ? "person" : "people"}</span>` : ""}<span style="flex:1"></span><button type="button" class="ac-btn" data-open="${esc(r)}">+ Path</button></h3>
      <div class="ac-chips">${paths.length ? paths.map((x, j) => `<span class="ac-chip x">${esc("/" + x.path.join("/"))} · ${x.mode === "E" ? "both ways" : "they read"}<b role="button" tabindex="0" data-close="${esc(r)}" data-j="${j}" aria-label="close">✕</b></span>`).join("") : `<span class="ac-meta">Opens nothing yet.</span>`}</div></div>`);
  }

  html.push(`<div class="ac-sec">Things you hold<small>${(marks || []).filter((m) => m.state === "held" || m.state === "handing").length}</small></div>`);
  if (!(marks || []).length) html.push(`<div class="ac-empty">Mark a file or a serial you hold; hand it on like a title.</div>`);
  for (const [i, m] of (marks || []).entries()) {
    const label = { held: "Yours", handing: "Handing on — not taken yet", offered: "Offered to you", gone: "Handed on" }[m.state];
    html.push(`<div class="ac-row${m.state === "gone" ? " dim" : ""}"><div class="t"><b>${esc(m.note || short(m.of))}${m.contested ? `<span class="ac-pill bad">contested</span>` : ""}</b><span>${esc(label)} · ${esc(m.of.slice(0, 16))}…</span></div>
      ${m.state === "offered" ? `<button type="button" class="ac-btn pri" data-take="${i}">Take</button>` : ""}<button type="button" class="ac-more" data-markm="${i}" aria-label="more">⋯</button></div>`);
  }
  bd.innerHTML = html.join("");

  bd.querySelector("[data-give]").onclick = () => giveSheet();
  bd.querySelector("[data-check]").onclick = () => checkSheet();
  bd.querySelector("[data-mark]").onclick = () => markSheet();
  bd.querySelector("[data-trust]").onclick = () => trustSheet();
  bd.querySelector("[data-place]").onclick = () => placeSheet(here || []);
  for (const b of bd.querySelectorAll("[data-held]")) b.onclick = () => {
    const h = held[+b.dataset.held];
    menu(b, [
      ["Show key", async () => showToken(h.role + " key", await key("token", { path: h.path }), "Show it where you arrive. A machine that trusts its start lets you in as " + h.role + ".")],
      ["Copy key", async () => copy(await key("token", { path: h.path }), "Key")],
      ["Where it comes from", async () => sheet("Chain of " + h.role, await chainHtml((await key("verify", { token: await key("token", { path: h.path }) })).chain || []))],
    ].concat(h.ok && (h.can || []).includes("write") ? [["Write for them…", () => writeSheet(h)]] : [],
      h.ok && h.depth >= 1 ? [["Pass it on…", () => giveSheet({ via: h.path.join("/"), on: h.on, can: h.can })]] : []));
  };
  for (const b of bd.querySelectorAll("[data-gave]")) b.onclick = () => {
    const g = issued[+b.dataset.gave];
    const base = { to: { pub: g.sub, tid: g.subTid }, role: g.role, on: g.on, can: g.can, depth: g.depth, note: g.note };
    menu(b, [
      ["Renew", async () => { await key("grant", Object.assign({}, base, { to: g.sub, tid: g.subTid, ttl: ttlOf(g) || undefined })); toast("Renewed"); paint(); }],
      ["Change…", () => giveSheet(Object.assign({}, base, { ttl: ttlOf(g), edit: g }))],
      ["Show key", async () => showToken(g.role + " key", await key("token", { path: g.path }))],
      ["Revoke…", () => revokeSheet(g), true],
    ]);
  };
  for (const b of bd.querySelectorAll("[data-anchor]")) b.onclick = () => {
    const a = anchors[+b.dataset.anchor];
    menu(b, [["Stop trusting", async () => { await key("anchor", { pub: a.pub, on: false }); paint(); }, true]]);
  };
  for (const b of bd.querySelectorAll("[data-open]")) b.onclick = () => openSheet(b.dataset.open);
  for (const b of bd.querySelectorAll("[data-close]")) b.onclick = async () => {
    const x = opens[b.dataset.close][+b.dataset.j];
    await key("open", { role: b.dataset.close, path: x.path, mode: null }).catch((e) => toast(errText(e)));
    paint();
  };
  for (const b of bd.querySelectorAll("[data-take]")) b.onclick = async () => { await key("take", { of: marks[+b.dataset.take].of }).catch((e) => toast(errText(e))); paint(); };
  for (const b of bd.querySelectorAll("[data-markm]")) b.onclick = () => {
    const m = marks[+b.dataset.markm];
    menu(b, [["Copy digest", () => copy(m.of, "Digest")]]
      .concat(m.state === "held" ? [["Hand on…", () => handSheet(m)]] : [])
      .concat(m.state === "handing" ? [["Call it back", async () => { await key("mark", { of: m.of }); paint(); }]] : []));
  };
  for (const b of bd.querySelectorAll("[data-held],[data-gave],[data-anchor],[data-markm]")) armRowMenu(b);
}

// ---- Mesh tab: the organisation as it really is --------------------------------------------
async function paintMesh(bd) {
  const g = await key("mesh", meshRole ? { role: meshRole, all: true } : { all: true }).catch(() => ({ nodes: [], edges: [] }));
  const all = meshRole ? await key("mesh", { all: true }).catch(() => g) : g;
  const roles = [...new Set(all.edges.map((e) => e.role))].sort();
  const chips = `<div class="ac-chips" style="margin-bottom:10px"><button type="button" class="ac-chip${meshRole ? "" : " on"}" data-r="">All</button>${roles.map((r) => `<button type="button" class="ac-chip${meshRole === r ? " on" : ""}" data-r="${esc(r)}">${esc(r)}</button>`).join("")}</div>`;
  if (!g.edges.length) {
    bd.innerHTML = chips + `<div class="ac-empty">No keys to draw yet.<br>Give one in Keys — every level below it appears here.</div>`;
  } else {
    const into = new Map(g.nodes.map((n) => [n.pub, 0]));
    for (const e of g.edges) into.set(e.to, (into.get(e.to) || 0) + 1);
    const level = new Map();
    const roots = g.nodes.filter((n) => !into.get(n.pub) || n.me || n.anchor).map((n) => n.pub);
    for (const r of roots) level.set(r, 0);
    for (let pass = 0; pass < g.nodes.length; pass++) {
      let moved = false;
      for (const e of g.edges) {
        if (!level.has(e.from)) continue;
        const want = level.get(e.from) + 1;
        if (!level.has(e.to) || (level.get(e.to) < want && !roots.includes(e.to) && want < 32)) { level.set(e.to, want); moved = true; }
      }
      if (!moved) break;
    }
    for (const n of g.nodes) if (!level.has(n.pub)) level.set(n.pub, 0);
    const cols = new Map();
    for (const n of g.nodes) { const l = level.get(n.pub); (cols.get(l) || cols.set(l, []).get(l)).push(n); }
    const W = 170, H = 74, P = 40;
    const pos = new Map();
    let rows = 0;
    for (const [l, list] of cols) { list.forEach((n, i) => pos.set(n.pub, { x: P + l * W, y: P + i * H })); rows = Math.max(rows, list.length); }
    const width = P * 2 + (Math.max(...cols.keys()) + 1) * W - 60, height = P * 2 + rows * H - 30;
    const names = new Map();
    for (const n of g.nodes) names.set(n.pub, await who(n.pub, n.tid));
    const edgeSvg = g.edges.map((e, i) => {
      const a = pos.get(e.from), b = pos.get(e.to);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      return `<g><path d="M${a.x + 18},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x - 18},${b.y}" fill="none" stroke="${e.ok ? "var(--lt-accent)" : "#d93025"}" stroke-width="1.6" stroke-dasharray="${e.ok ? "" : "4 4"}" marker-end="url(#ac-arrow)"/>
        <text x="${mx}" y="${my - 5}" text-anchor="middle" font-size="11" fill="var(--lt-muted)" data-e="${i}">${esc(e.role)}</text></g>`;
    }).join("");
    const nodeSvg = g.nodes.map((n) => {
      const p = pos.get(n.pub), w = names.get(n.pub);
      return `<g class="n" data-n="${esc(n.pub)}" tabindex="0" role="button" aria-label="${esc(w.name)}"><circle cx="${p.x}" cy="${p.y}" r="18" fill="hsl(${hue(n.tid || n.pub)},45%,42%)" stroke="${n.me ? "var(--lt-accent)" : n.anchor ? "#e6a23c" : "none"}" stroke-width="3"/>
        <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(String(n.tid || n.pub).slice(0, 2).toUpperCase())}</text>
        <text x="${p.x}" y="${p.y + 32}" text-anchor="middle" font-size="11" fill="var(--lt-text)">${esc(w.name.length > 18 ? w.name.slice(0, 17) + "…" : w.name)}</text></g>`;
    }).join("");
    bd.innerHTML = chips + `<div class="ac-mesh"><svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="ac-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--lt-muted)"/></marker></defs>${edgeSvg}${nodeSvg}</svg></div>
      <div class="ac-meta" style="margin-top:8px">Ring: you · amber: a start you trust · dashed red: broken (expired, revoked, or above it).</div>`;
    for (const el of bd.querySelectorAll("[data-n]")) {
      const open = () => nodeSheet(el.dataset.n, g, names);
      el.onclick = open;
      el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
    }
  }
  for (const b of bd.querySelectorAll("[data-r]")) b.onclick = () => { meshRole = b.dataset.r; paint(); };
}
function nodeSheet(pub, g, names) {
  const w = names.get(pub);
  const out = g.edges.filter((e) => e.from === pub), inn = g.edges.filter((e) => e.to === pub);
  const line = (e, other) => `<div class="ac-row${e.ok ? "" : " dim"}"><div class="t"><b>${esc(e.role)} ${other}</b><span>${esc(scopeText(e.on))} · ${esc(until(e.exp))}${e.ok ? "" : " · " + esc(e.why || "")}</span></div>
    ${e.from === ME ? `<button type="button" class="ac-btn warn" data-rev="${g.edges.indexOf(e)}">Revoke…</button>` : ""}</div>`;
  const s = sheet(w.name, `${inn.length ? `<div class="ac-sec">Acts as</div>${inn.map((e) => line(e, "· from " + esc(names.get(e.from).name))).join("")}` : ""}
    ${out.length ? `<div class="ac-sec">Gave</div>${out.map((e) => line(e, "· to " + esc(names.get(e.to).name))).join("")}` : ""}`,
    `${pub !== ME ? `<button type="button" class="ac-btn" data-trust>Trust as a start</button><button type="button" class="ac-btn pri" data-give>Give a key</button>` : `<button type="button" class="ac-btn" data-x>Close</button>`}`);
  for (const b of s.querySelectorAll("[data-rev]")) b.onclick = () => {
    const e = g.edges[+b.dataset.rev];
    s.close();
    revokeSheet({ sub: e.to, subTid: names.get(e.to).tid, role: e.role, path: e.path });
  };
  const tb = s.querySelector("[data-trust]");
  if (tb) tb.onclick = async () => { await key("anchor", { pub, tid: w.tid }).catch((e) => toast(errText(e))); s.close(); toast("Trusted"); paint(); };
  const gb = s.querySelector("[data-give]");
  if (gb) gb.onclick = () => { s.close(); giveSheet({ to: { pub, tid: w.tid } }); };
}

// ---- Activity tabs -----------------------------------------------------------------------
function deviceCards(r, me) {
  const live = (r.kinds && r.kinds.live) || [];
  const port = new Map(((r.kinds && r.kinds.port) || []).map((p) => [p.device, p]));
  const xfer = new Map(((r.kinds && r.kinds.transfer) || []).map((p) => [p.device, p]));
  const devs = new Set([...live.map((d) => d.device), ...port.keys(), ...xfer.keys()]);
  if (!devs.size) return `<div class="ac-empty">${me ? "No live snapshot yet — it appears within a minute (Kinds › Live)." : "They share no live state with you."}</div>`;
  return [...devs].map((dev) => {
    const l = live.find((d) => d.device === dev) || {};
    const p = port.get(dev);
    const x = xfer.get(dev);
    const fresh = l.ts && Date.now() - l.ts < 3 * 60 * 1000;
    const online = fresh && l.link && l.link.online;
    const apps = (l.apps || []).map((a) => `<span class="${a.active ? "on" : ""}" title="/${esc((a.path || []).join("/"))}">${esc(a.title || (a.path || []).slice(-1)[0] || "app")}</span>`).join("");
    const nums = p ? `<div class="ac-nums"><div><b>${p.authed}</b><small>peers</small></div><div><b>${p.jobs}</b><small>jobs</small></div><div><b>${p.needs}</b><small>needs</small></div><div><b>${p.waiting}</b><small>waiting</small></div></div>` : "";
    const tr = x && x.recent && x.recent.length ? `<div class="ac-meta" style="margin-top:8px">${x.recent.slice(0, 8).map((t) => esc(t.route) + " · " + esc(String(t.hash).slice(0, 8))).join("<br>")}</div>` : "";
    const local = (l.ts && l.meshed === false) || (p && p.meshed === false);
    return `<div class="ac-card"><h3><i class="ac-dot${online ? " on" : ""}"></i>${esc(l.label || (p && p.label) || "Device")} <span class="ac-meta">${esc(dev)} · ${ago(l.ts || (p && p.ts))}${local ? " · this browser only" : ""}</span></h3>
      ${apps ? `<div class="ac-apps">${apps}</div>` : `<div class="ac-meta">${l.ts ? "Nothing open." : ""}</div>`}${nums}${tr}</div>`;
  }).join("");
}
async function paintDevice(bd) {
  const w = viewing || { tid: kernel.id.traceid, pub: ME };
  const me = !viewing;
  const r = await kernel.call("activity.read", w).catch((e) => ({ error: errText(e) }));
  if (r.error) { bd.innerHTML = `<div class="ac-empty">${esc(r.error)}</div>`; return; }
  let head = "";
  if (!me) {
    const s = await socialOf(w.tid, w.pub);
    head = `<div class="ac-ro">${av(w.tid, w.pub, s, 32)}<div><b>${esc(s.name || w.tid)}</b><div class="ac-meta">TraceID ${esc(w.tid)} · read-only</div></div><span class="sp"></span><button type="button" class="ac-btn" id="ac-back">✕</button></div>`;
  }
  bd.innerHTML = head + deviceCards(r, me)
    + `<div class="ac-card"><h3>Workspace</h3><div class="ac-nums"><div><b>${r.inbox}</b><small>inbox</small></div><div><b>${r.mi}</b><small>agents</small></div></div></div>`;
  const back = $("#ac-back");
  if (back) back.onclick = () => { viewing = null; tab = "people"; paintTabs(); paint(); };
}
async function paintInbox(bd) {
  const rows = await kernel.call("notify.list").catch(() => []);
  if (!rows.length) { bd.innerHTML = `<div class="ac-empty">Nothing here.</div>`; return; }
  rows.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  bd.innerHTML = rows.map((r, i) => `<div class="ac-row tap${r.seen && r.seen.state === "read" ? "" : " unread"}" data-i="${i}">
    <div class="t"><b>${esc(r.note.title || r.note.kind || r.id)}</b><span>${esc(r.note.body || "")}</span></div><div class="m">${ago(r.ts)}</div></div>`).join("");
  for (const el of bd.querySelectorAll("[data-i]")) el.onclick = async () => {
    const r = rows[+el.dataset.i];
    await kernel.call("notify.mark", [r.id, "read"]).catch(() => {});
    const o = r.note.open;
    if (o && o.path && o.path.length) kernel.call("shell.open", [o.path, { cmd: o.cmd || "", arg: o.arg }]).catch(() => {});
    paint();
  };
}
async function paintAgents(bd) {
  const at = LT.miRoot(kernel.trust.activityHome());
  const names = (await kernel.ledger.childrenOf(at)).filter((n) => !/\.json$/.test(n));
  if (!names.length) { bd.innerHTML = `<div class="ac-empty">No agent workspaces yet. Install an agent in Hub › MI.</div>`; return; }
  bd.innerHTML = names.map((n) => `<div class="ac-row tap" data-n="${esc(n)}"><span class="ac-av" style="width:32px;height:32px;background:hsl(${hue(n)},40%,45%)">${esc(n.slice(0, 2).toUpperCase())}</span>
    <div class="t"><b>${esc(n)}</b><span>/${esc([...at, n].join("/"))}</span></div><div class="m">›</div></div>`).join("");
  for (const el of bd.querySelectorAll("[data-n]")) el.onclick = () => kernel.call("shell.open", [[...at, el.dataset.n]]).catch(() => {});
}
async function paintPeople(bd) {
  const homes = (await kernel.call("activity.homes").catch(() => [])).filter((h) => !h.me && h.pub !== ME);
  if (!homes.length) {
    bd.innerHTML = `<div class="ac-empty">Nobody has opened their activity to you yet.<br>Ask a friend to share Live in their Kinds.</div>`;
    return;
  }
  const rows = [];
  for (const h of homes) rows.push(Object.assign({ s: await socialOf(h.tid, h.pub) }, h));
  bd.innerHTML = rows.map((h, i) => `<div class="ac-row tap" data-i="${i}">${av(h.tid, h.pub, h.s, 36)}
    <div class="t"><b>${esc(h.s.name || h.tid)}</b><span>${esc(h.kinds.join(" · "))}</span></div><div class="m">›</div></div>`).join("");
  for (const el of bd.querySelectorAll("[data-i]")) el.onclick = () => { const h = rows[+el.dataset.i]; viewing = { tid: h.tid, pub: h.pub }; tab = "device"; paintTabs(); paint(); };
}
async function paintKinds(bd) {
  const kinds = await kernel.call("activity.kinds").catch(() => []);
  const prefs = await kernel.call("activity.prefs").catch(() => ({}));
  const shared = await kernel.call("activity.sharing", { tag: "friend" }).catch(() => ({}));
  bd.innerHTML = `<div class="ac-meta" style="margin:0 2px 10px"><b>Mesh</b> on: signed into your activity tree — your other devices sync it, and anyone you share with can read it.
      <b>Mesh</b> off: still recorded, but only in this browser's own storage, unsigned. This switch itself is a setting of this browser.
      <b>Friends</b>: your friend tag may read that kind.</div>`
    + kinds.map((k) => {
      const [label, hint] = KIND_INFO[k.id] || [k.id, ""];
      const canShare = ["live", "port", "transfer"].includes(k.id);
      return `<div class="ac-kind"><div class="t"><b>${esc(label)}${k.heavy ? `<span class="ac-heavy">heavy</span>` : ""}</b><span>${esc(hint)}</span></div>
        <label class="ac-sw"><input type="checkbox" data-sign="${k.id}"${prefs[k.id] ? " checked" : ""}${k.fixed ? " disabled" : ""}>Mesh</label>
        ${canShare ? `<label class="ac-sw"><input type="checkbox" data-share="${k.id}"${shared[k.id] ? " checked" : ""}>Friends</label>` : `<span class="ac-sw" title="private">🔒</span>`}</div>`;
    }).join("");
  for (const el of bd.querySelectorAll("[data-sign]")) el.onchange = async () => { await kernel.call("activity.setPrefs", { [el.dataset.sign]: el.checked }).catch((e) => toast(errText(e))); paint(); };
  for (const el of bd.querySelectorAll("[data-share]")) el.onchange = async () => {
    await kernel.call("activity.share", { kind: el.dataset.share, tag: "friend", on: el.checked }).catch((e) => toast(errText(e)));
    paint();
  };
}

async function paint() {
  const bd = $("#ac-bd");
  if (!bd) return;
  const y = bd.scrollTop;
  try {
    if (tab === "keys") await paintKeys(bd);
    else if (tab === "mesh") await paintMesh(bd);
    else if (tab === "device") await paintDevice(bd);
    else if (tab === "inbox") await paintInbox(bd);
    else if (tab === "agents") await paintAgents(bd);
    else if (tab === "people") await paintPeople(bd);
    else await paintKinds(bd);
  } catch (e) { bd.innerHTML = `<div class="ac-empty">${esc(errText(e))}</div>`; }
  bd.scrollTop = y;
}
const kick = () => { if (root.querySelector(".ac-sheet")) { stale = true; return; } clearTimeout(paintT); paintT = setTimeout(paint, 400); };
paint();
const offs = [kernel.db.watch(ACT, () => { if (tab !== "keys" && tab !== "mesh") kick(); }), kernel.on("key", () => { people = null; social.clear(); if (tab === "keys" || tab === "mesh") kick(); })];
const timer = setInterval(() => { if (tab === "device" || tab === "keys") kick(); }, 30000);
return () => { clearInterval(timer); for (const off of offs) if (typeof off === "function") off(); };
});
