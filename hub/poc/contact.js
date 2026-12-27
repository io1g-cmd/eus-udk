LT.registerApp("poc/contact", function (kernel, container, LT, target) {
// Trust manager: roster + invitations + social path-law.
// Chat lives on profile/<me>/to/<peer>/ — a home path, so reads answer by its owner.
const { PATHS, USER_ROOTS } = LT;

function xferDirLabel(dir) {
  if (dir === "S") return "Send only";
  if (dir === "R") return "Receive only";
  if (dir === "E") return "Exchange both ways";
  return String(dir || "?");
}
function lawLines(tags) {
  return (tags || []).map((t) => {
    const dir = t.dir || (t.mode === "T" ? "E" : t.mode);
    const intro = t.intro != null ? t.intro : t.mode === "T";
    const base = `${t.tag}: ${xferDirLabel(dir)} · ${t.freq}s · ${t.xfer} · audit ${t.audit}`;
    return intro
      ? `${base}<div class="ct-intro">Introductions: this peer may vouch for their circle in this scope</div>`
      : base;
  }).join("");
}

container.innerHTML = `
  <style>
    .ct{display:flex;height:100%;font:13px var(--lt-font);color:var(--lt-text);background:var(--lt-surface)}
    .ct-side{width:268px;border-right:1px solid var(--lt-border);display:flex;flex-direction:column;background:var(--lt-surface-2);min-width:220px}
    .ct-pad{padding:10px}
    .ct-side button,.ct-main button{background:var(--lt-surface);color:var(--lt-text);border:1px solid var(--lt-border);border-radius:6px;padding:5px 9px;cursor:pointer}
    .ct-side button:hover,.ct-main button:hover{border-color:var(--lt-accent);color:var(--lt-accent)}
    .ct-side button.pri,.ct-act .pri{background:var(--lt-accent);color:#fff;border-color:var(--lt-accent);font-weight:600}
    .ct-main{flex:1;display:flex;flex-direction:column;min-width:0}
    .ct-tabs{display:flex;gap:0;border-bottom:1px solid var(--lt-border)}
    .ct-tabs button{border:0;border-radius:0;padding:8px 14px;background:transparent;font-weight:600}
    .ct-tabs button.on{color:var(--lt-accent);box-shadow:inset 0 -2px 0 var(--lt-accent)}
    .ct-body{flex:1;overflow:auto;padding:12px}
    .ct-chat{flex:1;display:flex;flex-direction:column;min-height:0}
    .ct-msgs{flex:1;overflow:auto;padding:10px}
    .ct-compose{display:flex;padding:8px;gap:6px;border-top:1px solid var(--lt-border)}
    .ct-compose input,.ct-side input,.ct-main input{border:1px solid var(--lt-border);border-radius:8px;padding:7px 10px;background:var(--lt-surface);color:inherit}
    .ct-compose input{flex:1}
    .ct-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}
    .ct-person{padding:7px 8px;cursor:pointer;border-radius:8px;margin:2px 0}
    .ct-person:hover,.ct-person.on{background:var(--lt-accent-soft,#e8f0fe)}
    .ct-inv{padding:8px;border:1px solid var(--lt-border);border-radius:8px;margin:6px 0;background:var(--lt-surface)}
    .ct-diff{font:11px var(--lt-mono);white-space:pre-wrap;color:var(--lt-muted);margin:6px 0}
    .ct-chip{display:inline-block;border:1px solid var(--lt-border);border-radius:999px;padding:2px 8px;margin:2px;font-size:11px}
    .ct-ok{color:var(--lt-ok)} .ct-warn{color:var(--lt-warn)} .ct-mute{color:var(--lt-muted)}
    .ct-intro{color:var(--lt-text);font-weight:600;margin:4px 0 2px}
    .ct-dot{font-size:11px;margin-right:4px}
    .ct-dot-green{color:#22a06b} .ct-dot-blue{color:#2d6cdf}
    .ct-dot-yellow{color:#c9a227} .ct-dot-gray{color:var(--lt-muted,#9aa0a6)}
    .ct-leg{font-size:10px;color:var(--lt-muted);line-height:1.5;padding:0 10px 8px}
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
        <div class="ct-lab">Me</div>
        <div id="c-qr" class="ct-qr"></div>
        <div class="ct-mute" id="c-pub" style="font:10px var(--lt-mono);word-break:break-all;margin-top:4px"></div>
        <div class="ct-lab">Find</div>
        <input id="c-q" placeholder="traceid or eus1/…/pub" style="width:100%;box-sizing:border-box">
        <div class="ct-row">
          <button type="button" class="pri" id="c-search">Search</button>
          <button type="button" id="c-scan">Scan</button>
        </div>
        <div id="c-hits"></div>
        <div class="ct-flash" id="c-msg"></div>
      </div>
      <div class="ct-lab" style="padding:0 10px">Invites</div>
      <div class="ct-scroll" id="c-inv"></div>
      <div class="ct-lab" style="padding:0 10px">Roster</div>
      <div class="ct-leg">● green public · blue station · yellow limited · gray away</div>
      <div class="ct-scroll" id="c-list"></div>
    </div>
    <div class="ct-main">
      <div class="ct-pad" style="border-bottom:1px solid var(--lt-border)">
        <div class="ct-hd" id="c-head">Trust</div>
        <div class="ct-mute" id="c-sub"></div>
      </div>
      <div class="ct-tabs">
        <button type="button" class="on" data-tab="trust">Trust</button>
        <button type="button" data-tab="paths">Paths</button>
        <button type="button" data-tab="introduced">Introduced</button>
        <button type="button" data-tab="chat">Chat</button>
      </div>
      <div class="ct-body" id="c-trust"></div>
      <div class="ct-body" id="c-paths" style="display:none"></div>
      <div class="ct-body" id="c-introduced" style="display:none"></div>
      <div class="ct-chat" id="c-chat" style="display:none">
        <div class="ct-msgs" id="c-msgs"></div>
        <div class="ct-compose">
          <input id="c-in" placeholder="Message in their profile thread…">
          <button type="button" class="pri" id="c-send">Send</button>
        </div>
      </div>
    </div>
  </div>`;

const $ = (id) => container.querySelector("#" + id);
const PUB_RE = /^[0-9a-f]{64}$/i;
const peopleTags = (tags) => (tags || []).filter((t) => !LT.isThreadTag(t));
const flash = (ok, msg) => {
  const el = $("c-msg");
  el.style.color = ok ? "var(--lt-ok)" : "var(--lt-danger)";
  el.textContent = msg || "";
};
let cur = null, tab = "trust", myTags = [];

function paintTabs() {
  for (const b of container.querySelectorAll(".ct-tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
  $("c-trust").style.display = tab === "trust" ? "" : "none";
  $("c-paths").style.display = tab === "paths" ? "" : "none";
  $("c-introduced").style.display = tab === "introduced" ? "" : "none";
  $("c-chat").style.display = tab === "chat" ? "flex" : "none";
}
for (const b of container.querySelectorAll(".ct-tabs button")) {
  b.onclick = () => {
    tab = b.dataset.tab; paintTabs();
    if (tab === "introduced") paintIntroduced();
    else if (cur) paintPeer();
  };
}

function cardText() { return LT.QR.packCard(kernel.id.traceid, kernel.id.pubHex); }
function parseHit(s) {
  const c = LT.QR.parseCard(s);
  if (c) return c;
  const t = String(s || "").trim();
  if (PUB_RE.test(t)) return { tid: "", pub: t.toLowerCase() };
  return { tid: t, pub: "" };
}

async function paintMe() {
  $("c-pub").textContent = kernel.id.pubHex;
  const box = $("c-qr");
  box.innerHTML = await kernel.call("qr.svg", [cardText(), 148]).catch(() => "");
}

async function linkHit(tid, pub, tag) {
  const t = String(tag || "friend").trim() || "friend";
  await kernel.call("people.link", [tid, pub, t]);
  flash(true, "linked " + tid);
  await paintRoster(); paintInvites();
}

$("c-search").onclick = async () => {
  const hit = parseHit($("c-q").value);
  const box = $("c-hits"); box.innerHTML = "";
  if (!hit.tid && !hit.pub) return flash(false, "need traceid or card");
  flash(true, "searching…");
  let pubs = [];
  if (hit.pub) pubs = [{ pub: hit.pub, sid: "" }];
  if (hit.tid) {
    const found = await kernel.call("people.search", hit.tid).catch(() => []);
    pubs = pubs.concat(found || []);
  }
  const seen = new Set();
  const live = [];
  for (const p of pubs) {
    const pub = String(p.pub || "").toLowerCase();
    if (!PUB_RE.test(pub) || seen.has(pub) || pub === kernel.id.pubHex) continue;
    seen.add(pub);
    live.push({ tid: hit.tid || (p.traceid || ""), pub });
  }
  if (!live.length) { flash(false, "no live match — paste a card or wait for hello"); return; }
  flash(true, live.length + " found");
  for (const p of live) {
    const el = document.createElement("div");
    el.className = "ct-inv";
    el.innerHTML = `<div>${p.tid || "?"} <small class="ct-mute">${p.pub.slice(0, 12)}…</small></div>
      <div class="ct-row"><input data-tag placeholder="tag" value="friend" style="width:90px">
      <button type="button" class="pri" data-a="add">Add</button></div>`;
    el.querySelector("[data-a=add]").onclick = async () => {
      try {
        if (!p.tid) throw new Error("need their traceid");
        await linkHit(p.tid, p.pub, el.querySelector("[data-tag]").value);
        box.innerHTML = "";
      } catch (e) { flash(false, String(e.message || e)); }
    };
    box.appendChild(el);
  }
};
$("c-q").onkeydown = (e) => { if (e.key === "Enter") $("c-search").onclick(); };

$("c-scan").onclick = async () => {
  try {
    const r = await kernel.cameraOpen({ plugin: "qr", title: "Scan contact card" });
    const raw = r && r.value;
    if (!raw) throw new Error("empty scan");
    const c = parseHit(raw);
    if (!c.tid && !c.pub) throw new Error("not an EUS card");
    $("c-q").value = raw;
    await $("c-search").onclick();
  } catch (e) {
    if (e && e.name === "AbortError") return;
    flash(false, String(e.message || e));
  }
};

async function paintRoster() {
  const dir = await kernel.call("people.directory");
  myTags = dir.tags || [];
  const pubs = (dir.people || []).map((p) => p.pub);
  const dots = await kernel.call("net.dots", [pubs]).catch(() => ({}));
  const list = $("c-list"); list.innerHTML = "";
  for (const p of dir.people) {
    const el = document.createElement("div");
    el.className = "ct-person" + (cur && cur.pub === p.pub ? " on" : "");
    const d = (dots && dots[p.pub]) || { color: "gray", reach: "offline", station: false };
    const tip = d.color === "blue" ? "public · station"
      : d.color === "green" ? "public"
      : d.color === "yellow" ? ("limited · " + (d.reach || "nat"))
      : "away";
    const derived = p.via ? ` <span class="ct-chip">↗${p.depth}</span>` : "";
    el.innerHTML = `<span class="ct-dot ct-dot-${d.color}" title="${tip}">●</span> ${p.tid}${derived}
      <div class="ct-mute">${peopleTags(p.tags).join(" · ") || "untagged"}</div>`;
    el.onclick = () => { cur = Object.assign({}, p, { traceid: p.tid }); paintRoster(); paintPeer(); };
    list.appendChild(el);
  }
}

function diffLines(mine, theirs) {
  const a = new Set(peopleTags(mine));
  const b = new Set(peopleTags(theirs));
  const add = [...b].filter((t) => !a.has(t));
  const drop = [...a].filter((t) => !b.has(t));
  const keep = [...a].filter((t) => b.has(t));
  return { add, drop, keep, text: [
    keep.length ? "same  " + keep.join(", ") : "",
    add.length ? "new   " + add.join(", ") : "",
    drop.length ? "mine  " + drop.join(", ") : "",
  ].filter(Boolean).join("\n") || "no tags yet" };
}

async function paintInvites() {
  const box = $("c-inv"); box.innerHTML = "";
  const incoming = await kernel.call("people.incoming");
  const pending = incoming.filter((t) => !t.mutual);
  if (!pending.length) { box.innerHTML = `<div class="ct-mute" style="padding:8px">none</div>`; return; }
  const byPub = new Map();
  for (const t of pending) {
    const row = byPub.get(t.pub) || { pub: t.pub, tid: t.traceid, tags: [], ts: t.ts };
    row.tags.push(t.tag);
    if (t.ts > row.ts) row.ts = t.ts;
    byPub.set(t.pub, row);
  }
  for (const row of byPub.values()) {
    const mine = await kernel.call("people.tagsOf", row.pub);
    const d = diffLines(mine, row.tags);
    const el = document.createElement("div");
    el.className = "ct-inv";
    const opts = [...new Set(["friend"].concat(myTags, row.tags))].map((t) => `<option>${t}</option>`).join("");
    el.innerHTML = `<b>${row.tid || row.pub.slice(0, 10)}</b>
      <div class="ct-diff">${d.text}</div>
      <div class="ct-row">
        <button type="button" class="pri" data-a="apply">Apply</button>
        <select data-tag>${opts}</select>
        <button type="button" data-a="pick">Grant</button>
        <button type="button" data-a="open">Open</button>
      </div>`;
    el.querySelector("[data-a=apply]").onclick = async () => {
      try {
        if (!row.tid) throw new Error("missing their traceid");
        await kernel.call("people.set", [row.tid, row.pub, peopleTags(row.tags)]);
        flash(true, "applied " + row.tags.join(", "));
        await paintInvites(); paintRoster();
      } catch (e) { flash(false, String(e.message || e)); }
    };
    el.querySelector("[data-a=pick]").onclick = async () => {
      try {
        let tag = el.querySelector("[data-tag]").value;
        const custom = await LT.ui.prompt("Tag (blank = selected)", tag);
        if (custom == null) return;
        if (String(custom).trim()) tag = String(custom).trim();
        if (!row.tid) throw new Error("missing their traceid");
        await kernel.call("people.link", [row.tid, row.pub, tag]);
        flash(true, "granted " + tag);
        await paintInvites(); paintRoster();
      } catch (e) { flash(false, String(e.message || e)); }
    };
    el.querySelector("[data-a=open]").onclick = () => {
      cur = { pub: row.pub, traceid: row.tid, tags: mine };
      tab = "trust"; paintTabs(); paintRoster(); paintPeer();
    };
    box.appendChild(el);
  }
}

async function paintIntroduced() {
  const box = $("c-introduced");
  const view = await kernel.call("people.introduced");
  const groups = view.groups || [];
  if (!groups.length) {
    box.innerHTML = `<p class="ct-mute">Nobody has arrived through an introduction yet.</p>`;
    return;
  }
  const rows = [];
  for (const g of groups) {
    const viaLab = g.viaTid || g.via.slice(0, 12) + "…";
    const people = (g.people || []).map((p) => {
      const scope = String(p.at || "").split("\n").join("/") || "?";
      const prem = `${p.depth} hop${p.depth === 1 ? "" : "s"} · /${scope} · ceiling ${p.cap || "none"}`;
      return `<div class="ct-inv">
        <b>${p.tid || p.pub.slice(0, 12)}</b>
        <div class="ct-mute">${prem}</div>
        <div class="ct-row">
          <span class="ct-chip">${(p.tags || []).join(", ") || "untagged"}</span>
        </div>
      </div>`;
    }).join("");
    rows.push(`<div class="ct-lab">Via ${viaLab}</div>${people}`);
  }
  box.innerHTML = rows.join("");
}

async function paintPeer() {
  if (!cur) {
    $("c-head").textContent = "Trust";
    $("c-sub").textContent = "Pick a person, or search a live traceid.";
    $("c-trust").innerHTML = "";
    $("c-paths").innerHTML = "";
    return;
  }
  const dot = await kernel.call("net.dotOf", cur.pub).catch(() => ({ color: "gray", reach: "offline" }));
  const liveLabel = dot.color === "blue" ? "public · station"
    : dot.color === "green" ? "public"
    : dot.color === "yellow" ? ("limited · " + (dot.reach || "nat"))
    : "away";
  $("c-head").textContent = cur.traceid + " · " + liveLabel;
  $("c-sub").textContent = cur.pub;
  const incoming = (await kernel.call("people.incoming")).filter((t) => t.pub === cur.pub).map((t) => t.tag);
  const mine = peopleTags(cur.tags);
  const d = diffLines(mine, incoming);
  const tagOpts = [...new Set(["friend"].concat(myTags, incoming, mine))];
  // A derived contact says where it came from, because that is also what will take it away:
  // drop the introducer and this relation goes with him unless it is made someone's own word.
  const via = cur.via
    ? `<div class="ct-lab">Introduced</div>
       <div class="ct-mute">via ${cur.via.slice(0, 12)}… · ${cur.depth} hop${cur.depth === 1 ? "" : "s"}
         · at /${String(cur.at || "").split("\n").join("/")} · ceiling ${cur.cap || "none"}</div>
       <div class="ct-row">
         <button type="button" id="c-own">Make mine</button>
       </div>`
    : "";
  $("c-trust").innerHTML = `
    <div class="ct-lab">Tags</div>
    <div>${mine.map((t) => `<span class="ct-chip">${t}</span>`).join("") || `<span class="ct-mute">none</span>`}</div>
    <div class="ct-lab">They tagged you</div>
    <div>${incoming.map((t) => `<span class="ct-chip">${t}</span>`).join("") || `<span class="ct-mute">none yet</span>`}</div>
    ${via}
    <div class="ct-diff">${d.text}</div>
    <div class="ct-row">
      <input id="c-newtag" list="c-taglist" placeholder="tag" value="friend" style="width:120px">
      <datalist id="c-taglist">${tagOpts.map((t) => `<option value="${t}">`).join("")}</datalist>
      <button type="button" class="pri" id="c-grant">Grant</button>
      <button type="button" id="c-apply">Apply theirs</button>
    </div>`;
  if (cur.via) {
    $("c-own").onclick = async () => {
      try {
        await kernel.call("people.set", [cur.traceid, cur.pub, mine.length ? mine : ["friend"]]);
        cur = Object.assign({}, cur, { via: "", depth: 0, at: "", cap: "" });
        flash(true, "now yours");
        await paintRoster(); paintPeer();
      } catch (e) { flash(false, String(e.message || e)); }
    };
  }
  $("c-grant").onclick = async () => {
    const tag = String($("c-newtag").value || "").trim();
    if (!tag) return flash(false, "tag empty");
    try {
      await kernel.call("people.link", [cur.traceid, cur.pub, tag]);
      cur.tags = peopleTags(await kernel.call("people.tagsOf", cur.pub));
      flash(true, "granted " + tag);
      await paintRoster(); paintPeer(); paintInvites();
    } catch (e) { flash(false, String(e.message || e)); }
  };
  $("c-apply").onclick = async () => {
    try {
      await kernel.call("people.set", [cur.traceid, cur.pub, incoming.length ? incoming : ["friend"]]);
      cur.tags = peopleTags(await kernel.call("people.tagsOf", cur.pub));
      flash(true, "applied");
      await paintRoster(); paintPeer(); paintInvites();
    } catch (e) { flash(false, String(e.message || e)); }
  };

  const roots = (USER_ROOTS || []).map((r) => Array.isArray(r) ? r[0] : r);
  const rows = [];
  for (const root of roots) {
    const scope = await kernel.trust.pathTagsFor([root]);
    const law = lawLines(scope && scope.tags);
    const acc = await kernel.trust.accessAt([root], cur.pub, { dir: "sup", jobRoot: root, peerMode: "E" });
    rows.push(`<div class="ct-inv"><b>/${root}</b> ${acc.ok ? '<span class="ct-ok">open</span>' : '<span class="ct-mute">fenced</span>'}
      <div class="ct-mute">${law || "inherit"}</div>
      <div class="ct-row"><input data-root="${root}" value="${(scope && scope.tags || []).map((t) => t.raw || "").filter(Boolean).join(",")}" style="flex:1;min-width:120px">
      <button type="button" data-save="${root}">Save</button></div></div>`);
  }
  $("c-paths").innerHTML = `<p class="ct-mute">Path law: S/R/E = transfer direction · T = exchange + introductions (peer may bring their circle).</p>` + rows.join("");
  for (const b of $("c-paths").querySelectorAll("[data-save]")) {
    b.onclick = async () => {
      const root = b.getAttribute("data-save");
      const raw = $("c-paths").querySelector(`[data-root="${root}"]`).value;
      const tags = raw.split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await kernel.trust.setPathTags([root], tags);
        flash(true, "/" + root + " signed");
        paintPeer();
      } catch (e) { flash(false, String(e.message || e)); }
    };
  }
  if (tab === "chat") await paintChat();
}

async function myThread() { return kernel.trust.chatRoot(cur.pub, cur.traceid); }
function theirThread() {
  const to = LT.TO_SEG || "to";
  return [...PATHS.PROFILE, cur.traceid, cur.pub, to, kernel.id.traceid, kernel.id.pubHex];
}
async function paintChat() {
  if (!cur) return;
  const mine = (await kernel.feed(await myThread())).map((m) => Object.assign(m, { dir: "out" }));
  const theirs = (await kernel.feed(theirThread())).map((m) => Object.assign(m, { dir: "in" }));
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
  const text = $("c-in").value;
  if (!String(text).trim()) return flash(false, "empty message");
  try {
    const r = await kernel.post(await myThread(), text, cur.pub);
    $("c-in").value = "";
    flash(true, r.delivered ? "delivered" : "signed · away");
    paintChat();
  } catch (e) { flash(false, String(e.message || e)); }
};
$("c-in").onkeydown = (e) => { if (e.key === "Enter") $("c-send").onclick(); };

kernel.on("post", ({ notify }) => { if (notify && tab === "chat") paintChat(); });
kernel.on("identity", () => { paintMe(); paintRoster(); paintInvites(); });

const tick = setInterval(() => {
  if (!container.isConnected) return clearInterval(tick);
  paintRoster(); paintInvites();
}, 4000);
paintMe(); paintRoster(); paintInvites(); paintPeer();
});
