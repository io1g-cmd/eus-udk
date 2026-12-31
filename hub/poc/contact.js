LT.registerApp("poc/contact", function (kernel, container, LT, target) {
// Thin entry to the system People & Circles panel (relation.open / relation.pick).
// Keeps only what has no equivalent there: my QR card, live TraceID search + QR scan,
// incoming non-mutual invites list, live reachability dots (net.dots/dotOf), and quick chat via social.send.
const { PATHS } = LT;
const PUB_RE = /^[0-9a-f]{64}$/i;
const zh = (en, tw, cn) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, tw, cn) : en);

container.innerHTML = `
  <style>
    .ct{display:flex;height:100%;font:13px var(--lt-font);color:var(--lt-text);background:var(--lt-surface)}
    .ct-side{width:268px;border-right:1px solid var(--lt-border);display:flex;flex-direction:column;background:var(--lt-surface-2);min-width:220px}
    .ct-pad{padding:10px}
    .ct-side button,.ct-main button{background:var(--lt-surface);color:var(--lt-text);border:1px solid var(--lt-border);border-radius:6px;padding:5px 9px;cursor:pointer}
    .ct-side button:hover,.ct-main button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
    .ct-side button.pri,.ct-main button.pri{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent);font-weight:600}
    .ct-main{flex:1;display:flex;flex-direction:column;min-width:0}
    .ct-chat{flex:1;display:flex;flex-direction:column;min-height:0}
    .ct-msgs{flex:1;overflow:auto;padding:10px}
    .ct-compose{display:flex;padding:8px;gap:6px;border-top:1px solid var(--lt-border)}
    .ct-compose input,.ct-side input{border:1px solid var(--lt-border);border-radius:8px;padding:7px 10px;background:var(--lt-surface);color:inherit}
    .ct-compose input{flex:1}
    .ct-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}
    .ct-person{padding:7px 8px;cursor:pointer;border-radius:8px;margin:2px 0}
    .ct-person:hover,.ct-person.on{background:var(--lt-accent-soft,#e8f0fe)}
    .ct-inv{padding:8px;border:1px solid var(--lt-border);border-radius:8px;margin:6px 0;background:var(--lt-surface)}
    .ct-mute{color:var(--lt-muted)}
    .ct-dot{font-size:11px;margin-right:4px}
    .ct-dot-green{color:#22a06b} .ct-dot-blue{color:#2d6cdf}
    .ct-dot-yellow{color:#c9a227} .ct-dot-gray{color:var(--lt-muted,#9aa0a6)}
    .ct-leg{font-size:10px;color:var(--lt-muted);line-height:1.5;padding:0 10px 6px}
    .ct-qr{background:#fff;border-radius:8px;padding:6px;display:inline-block}
    .ct-qr svg{display:block}
    .ct-hd{font-weight:600;color:var(--lt-ok)}
    .ct-flash{font-size:11px;min-height:16px}
    .ct-scroll{flex:1;overflow:auto;padding:0 10px 10px}
    .ct-lab{font-size:11px;color:var(--lt-muted);margin:8px 0 4px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
  </style>
  <div class="ct">
    <div class="ct-side">
      <div class="ct-pad">
        <div class="ct-lab">${zh("Me", "我", "我")}</div>
        <div id="c-qr" class="ct-qr"></div>
        <div class="ct-mute" id="c-pub" style="font:10px var(--lt-mono);word-break:break-all;margin-top:4px"></div>
        <div class="ct-row">
          <button type="button" class="pri" id="c-open">${zh("People & circles", "人脈與圈子", "人脉与圈子")}</button>
          <button type="button" id="c-pick">${zh("Pick", "挑選", "挑选")}</button>
        </div>
        <div class="ct-lab">${zh("Find", "搜尋", "搜索")}</div>
        <input id="c-q" placeholder="traceid or eus1/…/pub" style="width:100%;box-sizing:border-box">
        <div class="ct-row">
          <button type="button" class="pri" id="c-search">${zh("Search", "搜尋", "搜索")}</button>
          <button type="button" id="c-scan">${zh("Scan", "掃描", "扫描")}</button>
        </div>
        <div id="c-hits"></div>
        <div class="ct-flash" id="c-msg"></div>
      </div>
      <div class="ct-lab" style="padding:0 10px">${zh("Invites", "邀請", "邀请")}</div>
      <div class="ct-scroll" id="c-inv"></div>
      <div class="ct-lab" style="padding:0 10px">${zh("Live status", "線上狀態", "在线状态")}</div>
      <div class="ct-leg">● green public · blue station · yellow limited · gray away</div>
      <div class="ct-scroll" id="c-list"></div>
    </div>
    <div class="ct-main">
      <div class="ct-pad" style="border-bottom:1px solid var(--lt-border);display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div style="min-width:0">
          <div class="ct-hd" id="c-head">${zh("Contacts", "聯絡人", "联系人")}</div>
          <div class="ct-mute" id="c-sub" style="overflow:hidden;text-overflow:ellipsis"></div>
        </div>
        <button type="button" id="c-manage" style="display:none">${zh("Circles & access", "圈子與權限", "圈子与权限")}</button>
      </div>
      <div class="ct-chat" id="c-chat">
        <div class="ct-msgs" id="c-msgs"></div>
        <div class="ct-compose">
          <input id="c-in" placeholder="${zh("Message in their profile thread…", "在對方個人對話中傳訊…", "在对方个人对话中发消息…")}">
          <button type="button" class="pri" id="c-send">${zh("Send", "送出", "发送")}</button>
        </div>
      </div>
    </div>
  </div>`;

const $ = (id) => container.querySelector("#" + id);
const flash = (ok, msg) => {
  const el = $("c-msg");
  el.style.color = ok ? "var(--lt-ok)" : "var(--lt-danger)";
  el.textContent = msg || "";
};
let cur = null;

const dotTip = (d) => (d.color === "blue" ? "public · station"
  : d.color === "green" ? "public"
  : d.color === "yellow" ? ("limited · " + (d.reach || "nat"))
  : "away");

function parseHit(s) {
  const c = LT.QR && LT.QR.parseCard ? LT.QR.parseCard(s) : null;
  if (c) return c;
  const t = String(s || "").trim();
  return PUB_RE.test(t) ? { tid: "", pub: t.toLowerCase() } : { tid: t, pub: "" };
}

async function openPanel(who) {
  try {
    await kernel.call("relation.open", who ? { who: Array.isArray(who) ? who : [who] } : {});
    await Promise.all([paintRoster(), paintInvites(), paintPeer()]);
  } catch (e) {
    flash(false, String((e && e.message) || e));
  }
}

$("c-open").onclick = () => openPanel(cur ? { pub: cur.pub, tid: cur.traceid } : null);
$("c-manage").onclick = () => cur && openPanel({ pub: cur.pub, tid: cur.traceid });
$("c-pick").onclick = async () => {
  try {
    const res = await kernel.call("relation.pick", { title: zh("Pick a person", "挑選聯絡人", "挑选联系人") });
    const first = res && ((Array.isArray(res.people) && res.people[0]) || (Array.isArray(res) && res[0]));
    if (first && first.pub) {
      cur = { pub: String(first.pub).toLowerCase(), traceid: first.tid || first.traceid || "" };
      await Promise.all([paintRoster(), paintPeer()]);
    }
  } catch (e) {
    flash(false, String((e && e.message) || e));
  }
};

async function paintMe() {
  $("c-pub").textContent = kernel.id.pubHex;
  const card = LT.QR && LT.QR.packCard ? LT.QR.packCard(kernel.id.traceid, kernel.id.pubHex) : kernel.id.pubHex;
  $("c-qr").innerHTML = await kernel.call("qr.svg", [card, 148]).catch(() => "");
}

$("c-search").onclick = async () => {
  const hit = parseHit($("c-q").value);
  const box = $("c-hits"); box.innerHTML = "";
  if (!hit.tid && !hit.pub) return flash(false, "need traceid or card");
  flash(true, "searching…");
  let pubs = hit.pub ? [{ pub: hit.pub }] : [];
  if (hit.tid) pubs = pubs.concat((await kernel.call("people.search", hit.tid).catch(() => [])) || []);
  const seen = new Set(), live = [];
  for (const p of pubs) {
    const pub = String((p && p.pub) || "").toLowerCase();
    if (!PUB_RE.test(pub) || seen.has(pub) || pub === kernel.id.pubHex) continue;
    seen.add(pub);
    live.push({ tid: hit.tid || (p.traceid || p.tid || ""), pub });
  }
  if (!live.length) return flash(false, "no live match — paste a card or wait for hello");
  flash(true, live.length + " found");
  for (const p of live) {
    const el = document.createElement("div");
    el.className = "ct-inv";
    el.innerHTML = `<div>${p.tid || "?"} <small class="ct-mute">${p.pub.slice(0, 12)}…</small></div>
      <div class="ct-row"><button type="button" class="pri" data-a="open">${zh("Open in circles", "開啟圈子設定", "打开圈子设置")}</button></div>`;
    el.querySelector("[data-a=open]").onclick = () => { box.innerHTML = ""; openPanel(p); };
    box.appendChild(el);
  }
};
$("c-q").onkeydown = (e) => { if (e.key === "Enter") $("c-search").onclick(); };

$("c-scan").onclick = async () => {
  try {
    const r = await kernel.cameraOpen({ plugin: "qr", title: zh("Scan contact card", "掃描聯絡人名片", "扫描联系人名片") });
    const raw = r && r.value;
    if (!raw) throw new Error("empty scan");
    const c = parseHit(raw);
    if (!c.tid && !c.pub) throw new Error("not an EUS card");
    $("c-q").value = raw;
    await $("c-search").onclick();
  } catch (e) {
    if (e && e.name === "AbortError") return;
    flash(false, String((e && e.message) || e));
  }
};

async function paintRoster() {
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const pubs = (dir.people || []).map((p) => p.pub);
  const dots = await kernel.call("net.dots", [pubs]).catch(() => ({}));
  const list = $("c-list"); list.innerHTML = "";
  for (const p of dir.people || []) {
    const el = document.createElement("div");
    el.className = "ct-person" + (cur && cur.pub === p.pub ? " on" : "");
    const d = (dots && dots[p.pub]) || { color: "gray", reach: "offline" };
    el.innerHTML = `<span class="ct-dot ct-dot-${d.color}" title="${dotTip(d)}">●</span> ${p.tid}`;
    el.onclick = () => { cur = { pub: p.pub, traceid: p.tid }; paintRoster(); paintPeer(); };
    list.appendChild(el);
  }
}

async function paintInvites() {
  const box = $("c-inv"); box.innerHTML = "";
  const incoming = await kernel.call("people.incoming").catch(() => []);
  const pending = (incoming || []).filter((t) => !t.mutual);
  if (!pending.length) { box.innerHTML = `<div class="ct-mute" style="padding:8px">none</div>`; return; }
  const byPub = new Map();
  for (const t of pending) {
    const row = byPub.get(t.pub) || { pub: t.pub, tid: t.traceid, tags: [] };
    if (!row.tags.includes(t.tag)) row.tags.push(t.tag);
    byPub.set(t.pub, row);
  }
  for (const row of byPub.values()) {
    const el = document.createElement("div");
    el.className = "ct-inv";
    el.innerHTML = `<b>${row.tid || row.pub.slice(0, 10)}</b>
      <div class="ct-mute">${row.tags.join(" · ")}</div>
      <div class="ct-row"><button type="button" class="pri" data-a="open">${zh("Review in circles", "在圈子面板檢視", "在圈子面板查看")}</button></div>`;
    el.querySelector("[data-a=open]").onclick = () => openPanel({ pub: row.pub, tid: row.tid });
    box.appendChild(el);
  }
}

async function paintPeer() {
  if (!cur) {
    $("c-head").textContent = zh("Contacts", "聯絡人", "联系人");
    $("c-sub").textContent = zh("Pick a person, search a live traceid, or open People & circles.", "挑選聯絡人、搜尋線上 TraceID，或開啟人脈與圈子。", "挑选联系人、搜索在线 TraceID，或打开人脉与圈子。");
    $("c-manage").style.display = "none";
    $("c-msgs").innerHTML = "";
    return;
  }
  $("c-manage").style.display = "";
  const dot = await kernel.call("net.dotOf", cur.pub).catch(() => ({ color: "gray", reach: "offline" }));
  $("c-head").textContent = (cur.traceid || cur.pub.slice(0, 10)) + " · " + dotTip(dot);
  $("c-sub").textContent = cur.pub;
  const minePath = await kernel.trust.chatRoot(cur.pub, cur.traceid);
  const theirsPath = [...PATHS.PROFILE, cur.traceid, cur.pub, LT.TO_SEG || "to", kernel.id.traceid, kernel.id.pubHex];
  const mine = (await kernel.feed(minePath).catch(() => [])).map((m) => Object.assign({}, m, { dir: "out" }));
  const theirs = (await kernel.feed(theirsPath).catch(() => [])).map((m) => Object.assign({}, m, { dir: "in" }));
  const box = $("c-msgs"); box.innerHTML = "";
  for (const m of [...mine, ...theirs].sort((a, b) => a.ts - b.ts)) {
    const d = document.createElement("div");
    d.style.color = m.dir === "out" ? "var(--lt-accent)" : "var(--lt-warn)";
    d.style.margin = "4px 0";
    d.textContent = `[${new Date(m.ts).toLocaleTimeString()}] ${m.dir === "out" ? "me" : cur.traceid}: ${m.text}`;
    box.appendChild(d);
  }
  box.scrollTop = box.scrollHeight;
}

$("c-send").onclick = async () => {
  if (!cur) return flash(false, "pick a person");
  const text = String($("c-in").value || "").trim();
  if (!text) return flash(false, "empty message");
  try {
    const r = await kernel.call("social.send", { to: { pub: cur.pub, tid: cur.traceid }, text });
    $("c-in").value = "";
    flash(true, r && r.delivered ? "delivered" : "signed · away");
    paintPeer();
  } catch (e) { flash(false, String((e && e.message) || e)); }
};
$("c-in").onkeydown = (e) => { if (e.key === "Enter") $("c-send").onclick(); };

kernel.on("post", ({ notify }) => { if (notify && cur) paintPeer(); });
kernel.on("identity", () => { paintMe(); paintRoster(); paintInvites(); paintPeer(); });

const tick = setInterval(() => {
  if (!container.isConnected) return clearInterval(tick);
  paintRoster(); paintInvites();
}, 4000);
paintMe(); paintRoster(); paintInvites(); paintPeer();
if (target && target.pub) { cur = { pub: String(target.pub).toLowerCase(), traceid: target.tid || target.traceid || "" }; paintPeer(); }
});
