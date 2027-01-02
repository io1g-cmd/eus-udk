LT.registerApp("engine/port", function (kernel, container, LT, target) {
// Live trust-pipe map. Data: kernel.call("net.snapshot") — no private Port fields.
// Layout: self at origin, peers on a stable Vogel spiral (no physics). LOD by zoom + cap.
const $ = (id) => container.querySelector("#" + id);
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
const GOLD = 2.399963229728653;
const MAX_PEERS = 180;
const MAX_THREADS = 80;
const MAX_LABELS = 64;

container.innerHTML = `
<style>
  .pt{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
  .pt-bar{flex:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 10px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border)}
  .pt-bar b{font-size:13px}
  .pt-bar button{background:var(--lt-accent);color:#fff;border:0;border-radius:8px;padding:6px 12px;font-weight:600;cursor:pointer}
  .pt-bar button.ghost{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border)}
  .pt-bar button.on{background:var(--lt-accent-soft);color:var(--lt-accent);border-color:var(--lt-accent)}
  .pt-bar input{border:1px solid var(--lt-border);border-radius:8px;padding:6px 8px;background:var(--lt-surface-2);min-width:120px}
  .pt-stat{color:var(--lt-muted);font:11px var(--lt-mono);flex:1;min-width:180px}
  .pt-body{flex:1;min-height:0;display:flex;position:relative}
  .pt-map{flex:1;min-width:0;position:relative;background:
    radial-gradient(ellipse at 50% 50%, #e8f0fe 0%, var(--lt-bg) 62%)}
  .pt-map canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
  .pt-side{flex:none;width:min(320px,38vw);border-left:1px solid var(--lt-border);background:var(--lt-surface);display:flex;flex-direction:column;min-width:0}
  .pt-side .hd{padding:10px 12px;border-bottom:1px solid var(--lt-border);font-weight:600}
  .pt-side .bd{flex:1;overflow:auto;padding:10px 12px;font:12px var(--lt-mono);white-space:pre-wrap;word-break:break-all}
  .pt-side .ft{flex:none;max-height:28%;overflow:auto;border-top:1px solid var(--lt-border);padding:8px;font:10px var(--lt-mono);color:var(--lt-muted);background:var(--lt-surface-2)}
  .pt-cfg{display:none;flex:none;max-height:62%;overflow:auto;padding:0;border-bottom:1px solid var(--lt-border);background:var(--lt-surface-2)}
  .pt-cfg.on{display:block}
  .pt-dev{border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .pt-dev-hd{display:flex;align-items:center;gap:8px;padding:8px 12px}
  .pt-dev-hd b{font-size:12px}
  .pt-dev-hd button,.pt-dev-row button{background:var(--lt-accent);color:#fff;border:0;border-radius:8px;padding:4px 10px;font-weight:600;cursor:pointer}
  .pt-dev-row button.ghost{background:var(--lt-surface-2);color:var(--lt-text);border:1px solid var(--lt-border)}
  .pt-dev-why,.pt-dev-msg,.pt-dev-empty{padding:0 12px 8px;color:var(--lt-muted);font-size:11px;line-height:1.4}
  .pt-dev-h{padding:4px 12px;font-size:11px;font-weight:600;color:var(--lt-muted)}
  .pt-dev-row{display:flex;align-items:center;gap:8px;padding:6px 12px;border-top:1px solid var(--lt-border)}
  .pt-dev-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
  .pt-dev-info span{color:var(--lt-muted);font:11px var(--lt-mono);word-break:break-all}
  .pt-dev-row select{border:1px solid var(--lt-border);border-radius:8px;padding:4px 6px;background:var(--lt-surface-2);color:inherit;font:inherit}
  .pt-need{flex:none;max-height:24%;overflow:auto;border-top:1px solid var(--lt-border);padding:6px 8px;font:11px var(--lt-mono);background:var(--lt-surface)}
  .pt-need:empty{display:none}
  .pt-need-hd{font-weight:600;margin-bottom:4px}
  .pt-need-row{margin:6px 0}
  .pt-need-add{display:flex;gap:4px;margin-top:3px}
  .pt-need-add input{flex:1;min-width:0;border:1px solid var(--lt-border);border-radius:6px;padding:3px 6px;background:var(--lt-surface-2);color:inherit;font:inherit}
  .pt-need-add button{border:1px solid var(--lt-border);border-radius:6px;padding:3px 8px;background:var(--lt-surface-2);color:var(--lt-text);cursor:pointer}
  @media (max-width:720px){
    .pt-body{flex-direction:column}
    .pt-side{width:auto;height:38%;border-left:0;border-top:1px solid var(--lt-border)}
  }
</style>
<div class="pt">
  <div class="pt-bar">
    <b>${tr("Port", "Port", "Port")}</b>
    <button type="button" id="p-toggle"></button>
    <button type="button" class="ghost" id="p-cfg">${tr("settings", "設定", "设置")}</button>
    <button type="button" class="ghost" id="p-retry" style="display:none">${tr("Retry signal", "重試訊號", "重试信号")}</button>
    <button type="button" class="ghost" id="p-fit" title="${tr("Reset view", "重設檢視", "重设视图")}">${tr("fit", "符合", "符合")}</button>
    <button type="button" class="ghost" data-f="all">${tr("all", "全部", "全部")}</button>
    <button type="button" class="ghost" data-f="live">${tr("live", "在線", "在线")}</button>
    <button type="button" class="ghost" data-f="job">${tr("jobs", "工作", "工作")}</button>
    <button type="button" class="ghost" data-f="need">${tr("need", "需求", "需求")}</button>
    <input id="p-q" placeholder="${tr("find traceid / pub", "尋找 TraceID／公鑰", "寻找 TraceID／公钥")}" autocomplete="off">
    <span class="pt-stat" id="p-stat"></span>
    </div>
  <div class="pt-cfg" id="p-cfg-box">
    <div class="pt-dev" id="p-svc">
      <div class="pt-dev-hd"><b>${tr("Services", "服務", "服务")}</b></div>
      <div class="pt-dev-why">${tr("Signal servers, in the order this device tries them. Push is one Foundation service.", "訊號伺服器，依此裝置嘗試的順序。推播是基金會的一項服務。", "信号服务器，依此设备尝试的顺序。推送是基金会的一项服务。")}</div>
      <div id="p-svc-list"></div>
      <div class="pt-dev-row">
        <input id="p-svc-url" placeholder="wss:// or ws://" spellcheck="false">
        <button type="button" id="p-svc-add">${tr("Add", "加入", "加入")}</button>
      </div>
      <div class="pt-dev-h">${tr("Used by your contacts", "聯絡人使用的", "联系人使用的")}</div>
      <div id="p-svc-sug"></div>
      <div class="pt-dev-h">${tr("Push", "推播", "推送")}</div>
      <div class="pt-dev-why">${tr("One push service. This list does not pick a push server.", "一個推播服務。此清單不挑選推播伺服器。", "一个推送服务。此清单不挑选推送服务器。")}</div>
      <div class="pt-dev-h">${tr("Installed", "已安裝", "已安装")}</div>
      <div class="pt-dev-why">${tr("Dashboards installed at /hub/engine/port. Each package adds its own.", "安裝在 /hub/engine/port 的面板。每個套件各自加入。", "安装在 /hub/engine/port 的面板。每个套件各自加入。")}</div>
      <div id="p-port-apps"></div>
      <div class="pt-dev-h">${tr("IPFS gateways", "IPFS 閘道", "IPFS 网关")}</div>
      <div class="pt-dev-why">${tr("Public gateways raced when a need is due. A block of 1 MiB or less is fetched from the claim hash. No Foundation download host.", "需求到期時競速公用閘道。1 MiB 以下的區塊依宣告雜湊取得。沒有基金會下載主機。", "需求到期时竞速公用网关。1 MiB 以下的区块依声明哈希取得。没有基金会下载主机。")}</div>
      <div id="p-gw-list"></div>
      <div class="pt-dev-row">
        <input id="p-gw-url" placeholder="https:// gateway" spellcheck="false">
        <button type="button" id="p-gw-add">${tr("Add", "加入", "加入")}</button>
      </div>
      <div class="pt-dev-h">${tr("Route", "路徑", "路径")}</div>
      <label class="pt-dev-row">${tr("Prefer", "偏好", "偏好")}
        <select id="p-route">
          <option value="auto">${tr("Auto — large public on IPFS, small or private on peers", "自動 — 大型公開走 IPFS，小型或私人走同伴", "自动 — 大型公开走 IPFS，小型或私人走同伴")}</option>
          <option value="ipfs">IPFS</option>
          <option value="peer">${tr("Peers", "同伴", "同伴")}</option>
        </select>
      </label>
      <label class="pt-dev-row"><input type="checkbox" id="p-share"> ${tr("Share public content I have downloaded", "分享我已下載的公開內容", "分享我已下载的公开内容")}</label>
      <div class="pt-dev-why" id="p-share-why">${tr("Peers can fetch public /hub bytes this device already holds, inside the upload cap. Off on phones. Suggested on for desktop and servers.", "同伴可在上傳上限內取得此裝置已有的公開 /hub 位元組。手機預設關閉。建議桌機與伺服器開啟。", "同伴可在上传上限内取得此设备已有的公开 /hub 字节。手机默认关闭。建议台式机与服务器开启。")}</div>
    </div>
    <div class="pt-dev" id="p-dev">
      <div class="pt-dev-hd"><b>${tr("Devices", "裝置", "设备")}</b><button type="button" id="p-dev-scan">${tr("Scan", "掃描", "扫描")}</button></div>
      <div class="pt-dev-why">${tr("Lend to apps: hub apps ask once. Port link: claims on this pipe, bodies by carrier.", "借給程式：Hub 程式詢問一次。Port 連線：宣告走此通道，內容走載體。", "借给程序：Hub 程序询问一次。Port 连线：声明走此通道，内容走载体。")}</div>
      <div class="pt-dev-msg" id="p-dev-msg"></div>
      <div class="pt-dev-h">${tr("Found", "找到", "找到")}</div>
      <div id="p-dev-found"></div>
      <div class="pt-dev-h">${tr("Registered", "已登記", "已登记")}</div>
      <div id="p-dev-reg"></div>
    </div>
    <div id="p-cfg-set"></div>
  </div>
  <div class="pt-body">
    <div class="pt-map" id="p-map">
      <canvas id="p-cv"></canvas>
    </div>
    <div class="pt-side">
      <div class="hd" id="p-hd">self</div>
      <div class="bd" id="p-bd"></div>
      <div class="pt-need" id="p-need"></div>
      <div class="ft" id="p-log"></div>
    </div>
  </div>
</div>`;

const me = kernel.id.pubHex;
const cv = $("p-cv");
const ctx = cv.getContext("2d");
const pos = new Map(); // id → {x,y}
const cam = { x: 0, y: 0, k: 1 };
let snap = null;
let net = { nodes: [], links: [], hidden: 0 };
let filter = "all";
let q = "";
let focus = null;
let expand = false;
let hover = null;
let raf = 0;
let drag = null;

const cmd = target && typeof target === "object" && !Array.isArray(target) ? String(target.cmd || "") : "";
if (cmd === "retry-signal") kernel.call("net.retry").catch(() => {});

/**
 * One group per home, so the screen can tell the truth about where a value lives.
 * "This device" is device-local storage — capability that must not follow you to a phone.
 * Every other group is a signed config part, which is why it does follow you and why a
 * friend holding the path-law can read it. The `where` line prints the real path and its
 * effective law — the same answer net.config gives the CLI.
 * Handshake pace ≠ covenant: greet.hi seeds stance; meetings still exchange port.policy.
 * Adding a setting = adding a row here; there is no second place to edit.
 */
let greetCaps = null;
const liveGreet = (k) => (c) => (greetCaps && greetCaps[k] != null ? greetCaps[k] : (c.greet || {})[k]);

let cfgUI = null;
let carryKinds = null;
let lastScan = null;
let offHw = null;
let needAt = 0;
let needBusy = false;
const HW_ROLES = [["off", "Off"], ["apps", "Lend to apps"], ["link", "Port link"]];
let carryStatus = null;
let pendingAdopts = [];
let carryLaneList = null;
let suggestLaneList = null;
const SUGGEST_EVERY_MS = 15000;
let suggestAt = 0;

function fmtBytes(n) {
  n = Math.floor(Number(n)) | 0;
  if (!n) return "any size";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  const s = i ? (v >= 10 || v === Math.floor(v) ? String(Math.round(v)) : v.toFixed(1)) : String(v);
  return "up to " + s + " " + u[i];
}

function fmtDur(ms) {
  ms = Math.floor(Number(ms)) | 0;
  if (ms < 60000) return Math.round(ms / 1000) + "s";
  if (ms < 3600000) return Math.round(ms / 60000) + "m";
  return Math.round(ms / 3600000) + "h";
}

async function loadCarryKinds() {
  if (carryKinds) return carryKinds;
  const list = await kernel.call("carry.kinds");
  carryKinds = new Map(list.map((k) => [k.kind, k]));
  return carryKinds;
}

function laneSummary(lane, info, idx, st) {
  const bits = [lane.kind];
  bits.push(lane.upto ? fmtBytes(lane.upto) : "any size");
  bits.push(fmtDur(lane.timeoutMs));
  if (lane.on && info && info.cls !== "peer" && lane.push) bits.push("publishes here");
  if (idx > 0 && lane.with) bits.push("races with the lane above");
  if (st && st.hasSecret) bits.push("needs a login");
  if (lane.on && st && st.downFor > 0) {
    const n = st.fails | 0;
    bits.push("resting " + fmtDur(st.downFor) + " after " + n + " failure" + (n === 1 ? "" : "s"));
  }
  const line = bits.join(" · ");
  return lane.on ? line : "off · " + line;
}

function fmtEndpoint(kind, at, kinds) {
  const info = kinds.get(kind) || {};
  const parts = [];
  for (const f of (info.at || [])) {
    if (f.type === "secret" || f.k === "user" || f.k === "pass") continue;
    const v = String((at || {})[f.k] || "").trim();
    if (v) parts.push(v);
  }
  return parts.length ? parts.join(" · ") : kind;
}

function laneAtFieldType(f) {
  if (f.type === "select") return "select";
  if (f.type === "secret") return "secret";
  return "text";
}

function laneFields(item, idx, info) {
  const uptoHint = item.upto ? fmtBytes(item.upto) : "any size";
  const fields = [
    { k: "upto", type: "int", min: 0, label: "largest payload (bytes)", hint: uptoHint },
    { k: "timeoutMs", type: "int", min: 250, label: "attempt timeout (ms)", hint: fmtDur(item.timeoutMs) },
  ];
  if (idx > 0) {
    fields.push({ k: "with", type: "bool", label: "race alongside the lane above",
      hint: "run at the same time as the lane above — first answer wins" });
  }
  if (info && info.cls !== "peer") {
    fields.push({ k: "push", type: "bool", label: "publish my writes here",
      hint: "push my own blobs to this carrier when the path-law allows" });
  }
  for (const f of (info && info.at) || []) {
    fields.push({
      k: f.k, label: f.label, type: laneAtFieldType(f),
      options: f.options, hint: f.hint, span: f.type !== "select",
      from: (it) => f.type === "secret" ? "" : ((it.at || {})[f.k] || ""),
      to: (v, it) => {
        const at = Object.assign({}, it.at || {});
        if (f.type === "secret" && !String(v || "").trim()) delete at[f.k];
        else at[f.k] = v;
        return { at };
      },
    });
  }
  return fields;
}

function laneToItem(lane, idx, kinds, st, opts) {
  const info = kinds.get(lane.kind) || {};
  const pending = !!(opts && opts.pending);
  const id = pending ? "lane-pending-" + idx : "lane-" + idx;
  const detail = laneSummary(lane, info, idx, st);
  const core = {
    id, kind: lane.kind, on: !!lane.on, pending,
    upto: lane.upto | 0, timeoutMs: lane.timeoutMs | 0,
    with: !!lane.with, push: !!lane.push,
    at: Object.assign({}, lane.at || {}),
    name: lane.name || lane.kind, note: info.what || "",
    detail: pending ? detail + " · not saved yet — press Save to adopt this lane" : detail,
    rowOff: !!(lane.on && st && st.downFor > 0),
  };
  core.fields = (it, rowIdx) => laneFields(it, rowIdx != null ? rowIdx : idx, info);
  return core;
}

function itemToLane(item, idx, kinds) {
  const info = kinds.get(item.kind) || {};
  const lane = {
    kind: item.kind, on: !!item.on,
    upto: item.upto | 0, timeoutMs: item.timeoutMs | 0,
    with: idx > 0 && !!item.with,
    push: info.cls !== "peer" ? !!item.push : false,
    at: Object.assign({}, item.at || {}),
  };
  if (item.name && item.name !== item.kind) lane.name = String(item.name).slice(0, 80);
  return lane;
}

async function laneItems() {
  const kinds = await loadCarryKinds();
  let statusLanes = carryStatus && carryStatus.lanes;
  if (!statusLanes) {
    try {
      carryStatus = await kernel.call("carry.status");
      statusLanes = carryStatus.lanes;
    } catch { statusLanes = null; }
  }
  const saved = (kernel.config.carry.lanes || []).map((l, i) => {
    const st = statusLanes && statusLanes[i];
    return laneToItem(l, i, kinds, st);
  });
  return saved.concat(pendingAdopts.map((l, j) =>
    laneToItem(l, saved.length + j, kinds, null, { pending: true })));
}

function myLaneKeys() {
  const C = LT.Carry;
  const keys = new Set();
  for (const l of (kernel.config.carry.lanes || [])) keys.add(C.laneKey(l));
  for (const l of pendingAdopts) keys.add(C.laneKey(l));
  return keys;
}

async function suggestItems() {
  const kinds = await loadCarryKinds();
  let list;
  try { list = await kernel.call("carry.suggest"); }
  catch { list = []; }
  const have = myLaneKeys();
  return list.map((sug) => {
    const at = LT.Carry.stripAtSecrets(sug.at);
    const mine = !!sug.mine || have.has(LT.Carry.laneKey({ kind: sug.kind, at }));
    const users = sug.users | 0;
    const ep = fmtEndpoint(sug.kind, at, kinds);
    const info = kinds.get(sug.kind) || {};
    return {
      id: "sug-" + LT.Carry.laneKey({ kind: sug.kind, at }),
      name: sug.kind,
      note: info.what || "",
      mine,
      detail: ep + " · " + users + " contact" + (users === 1 ? "" : "s")
        + (mine ? " · already in your list" : ""),
      _suggest: { kind: sug.kind, at },
    };
  });
}

async function adoptSuggest(item) {
  const sug = item._suggest;
  if (!sug || item.mine) return;
  const kinds = await loadCarryKinds();
  const info = kinds.get(sug.kind) || {};
  pendingAdopts.push({
    kind: sug.kind, on: true, upto: 0,
    timeoutMs: info.timeoutMs || 30000,
    with: false, push: false,
    at: LT.Carry.stripAtSecrets(sug.at),
  });
  if (carryLaneList) await carryLaneList.refresh(laneItems);
  if (suggestLaneList) await suggestLaneList.refresh(suggestItems);
}

/**
 * Reordering is the main verb on this screen, so a lane edit saves the whole list at once
 * rather than waiting for the Save button that the scalar fields share. The knobs beside it
 * are read from the live config, never from the inputs, so a half-typed number in the box
 * above cannot ride along with a drag.
 */
async function saveLanes(items, meta) {
  const flush = meta && meta.flush;
  const kinds = await loadCarryKinds();
  const c = kernel.config.carry;
  const pending = items.filter((it) => it.pending);
  const toSave = flush ? items : items.filter((it) => !it.pending);
  try {
    await kernel.setConfig({ carry: {
      maxConcurrent: c.maxConcurrent | 0, defaultExpiryMs: c.defaultExpiryMs | 0,
      lanes: toSave.map((it, i) => itemToLane(it, i, kinds)),
    } });
    pendingAdopts = flush ? [] : pending.map((it) => itemToLane(it, 0, kinds));
    await refreshSnap();
  } catch (e) { LT.ui.alert(String(e.message || e)); }
  return laneItems();
}

async function refreshCarryLive() {
  if (!$("p-cfg-box").classList.contains("on") || !carryLaneList) return;
  try { carryStatus = await kernel.call("carry.status"); }
  catch { return; }
  // A standdown counts down by the second, so lane rows ride the panel's own tick. What my
  // contacts run only moves when one of their config parts syncs, and answering it costs a
  // ledger read per person on the roster — that is not a thing to do every 700 ms.
  const dueSuggest = Date.now() - suggestAt >= SUGGEST_EVERY_MS;
  if (dueSuggest) suggestAt = Date.now();
  const kinds = await loadCarryKinds();
  const lanes = kernel.config.carry.lanes || [];
  carryLaneList.mapItems((item, idx) => {
    if (item.pending) return {};
    const lane = lanes[idx];
    if (!lane) return {};
    const info = kinds.get(lane.kind) || {};
    const st = carryStatus.lanes && carryStatus.lanes[idx];
    return {
      detail: laneSummary(lane, info, idx, st),
      rowOff: !!(lane.on && st && st.downFor > 0),
    };
  });
  if (dueSuggest && suggestLaneList) await suggestLaneList.refresh(suggestItems);
}

async function kindRows(cls) {
  const kinds = await loadCarryKinds();
  return [...kinds.values()].filter((k) => k.cls === cls).map((k) => ({
    id: "k-" + k.kind,
    name: k.kind,
    note: cls === "native" ? "from this device's host" : (k.what || ""),
    detail: cls,
    on: true,
  }));
}

const CFG = [
  { part: "device", title: "This device", open: true, why: "what this machine can push — never signed, never synced", fields: [
    { k: "device", type: "select", options: Object.keys(LT.DEVICE_PRESETS), label: "preset",
      hint: "the floor the fields below start from" },
    { k: "portThreads", type: "int", min: 1, max: 16, label: "portThreads", hint: "concurrent peers we meet" },
    { k: "portSendThreads", type: "intAuto", min: 0, max: 64, label: "portSendThreads", hint: "\"auto\" = follow the pipe" },
    { k: "needParallel", type: "int", min: 1, max: 8, label: "needParallel", hint: "holders fetched in parallel" },
    { k: "stationStreamMs", type: "int", min: 0, label: "stationStreamMs", hint: "relay gap; 0 = as fast as it drains" },
    { k: "gcKeepUnclaimedMs", type: "int", min: 0, label: "gcKeepUnclaimedMs", hint: "0 = drop unclaimed blobs at once" },
    { k: "prefetchMb", type: "int", min: 0, label: "prefetchMb", hint: "room for hub content not installed; oldest unused goes first" },
    { k: "natClass", type: "select", options: LT.NAT_CLASSES, label: "natClass",
      hint: "fallback when ICE has not classified yet" },
    { k: "uplinkKbpsEst", type: "int", min: 0, label: "uplinkKbpsEst", hint: "0 = unknown; soft score when set" },
  ] },
  { part: "port", title: "Pipe", open: true, why: "the clock every device of mine keeps with peers", fields: [
    { k: "dwellMs", type: "int", min: 0, label: "dwellMs", hint: "how long one meeting stays open" },
    { k: "freqGraceMs", type: "int", min: 0, label: "freqGraceMs", hint: "slack before a freq is late" },
    { k: "claimRateMax", type: "int", min: 1, label: "claims / 10s", hint: "flood cap on incoming claims",
      from: (c) => (c.claimRateLimit || {}).max, to: (v) => ({ claimRateLimit: { windowMs: 10000, max: v } }) },
    { k: "live", type: "int", min: 0, max: 100000, label: "live / min", hint: "new claims a minute, in and out, all apps together; 0 = off" },
    { k: "portAutoStart", type: "bool", label: "start port on boot" },
    { k: "trustDepth", type: "int", min: 0, max: 16, label: "trustDepth",
      hint: "hops an introduction may travel; 0 = only people I tagged myself" },
  ] },
  { part: "greet", nest: "greet", title: "Handshake",
    why: "greet.hi pace only — meetings still use port.policy", fields: [
    { k: "maxPaths", type: "int", min: 1, max: 256, label: "maxPaths", hint: "path-laws accepted per greet.hi", from: liveGreet("maxPaths") },
    { k: "maxFrames", type: "int", min: 1, max: 8, label: "maxFrames", hint: "frames per direction per link", from: liveGreet("maxFrames") },
    { k: "gapMs", type: "int", min: 0, max: 600000, label: "gapMs", hint: "cooldown before one peer may greet again", from: liveGreet("gapMs") },
    { k: "windowMs", type: "int", min: 1000, max: 600000, label: "windowMs", hint: "flood window", from: liveGreet("windowMs") },
    { k: "windowNew", type: "int", min: 1, max: 256, label: "windowNew", hint: "new strangers admitted per window", from: liveGreet("windowNew") },
  ] },
  { part: "signal", title: "Signal (EUSS)", why: "discovery and ICE only — never carries your content", fields: [
    { k: "signalUrl", type: "text", span: true, re: /^wss?:\/\//i, reWhy: "must be ws:// or wss://", label: "signalUrl",
      hint: "default " + ((((LT.CONFIG_DEFAULTS || {}).signal) || {}).signalUrl || "none") + " — keep it to follow future defaults" },
    { k: "iceServers", type: "json", span: true, label: "iceServers JSON", hint: "array of RTCIceServer" },
  ] },
  { part: "caps", nest: "caps", title: "Capabilities", why: "Relay, Signal, and Push — what this identity offers", fields: [
    { k: "relayOffer", type: "bool", label: "Relay",
      from: (c) => !!((c.caps || {}).relay || {}).offer,
      to: (v) => ({ caps: { relay: { offer: !!v } } }) },
    { k: "region", type: "upper", max: 8, label: "region", hint: "e.g. HK",
      from: (c) => (c.caps || {}).region || "",
      to: (v) => ({ caps: { region: v } }) },
    { k: "pushTopic", type: "text", label: "Push topic", hint: "empty = this identity does not offer Push",
      from: (c) => ((c.caps || {}).push || {}).topic || "",
      to: (v) => ({ caps: { push: v ? { topic: v } : null } }) },
    { k: "uptime", type: "select", options: ["desktop", "mobile", "server"], label: "uptime",
      from: (c) => (c.caps || {}).uptime || "desktop",
      to: (v) => ({ caps: { uptime: v } }) },
    { k: "maxFanout", type: "int", min: 1, max: 256, label: "relay maxFanout",
      from: (c) => ((c.caps || {}).relay || {}).maxFanout ?? 32,
      to: (v) => ({ caps: { relay: { maxFanout: v } } }) },
  ] },
  { part: "carry", nest: "carry", title: "Carry", open: true, why: "how bytes travel — one ordered list",
    note: "Read top to bottom: the first live lanes wide enough for the payload are tried first. "
      + "Reorder to set preference; a lane marked “race alongside the lane above” runs at the same "
      + "time as its neighbour, so small payloads go wide and huge ones walk the list one at a time. "
      + "Adding a contact's lane prefills your list — nothing is adopted until you Save.",
    fields: [
      { k: "maxConcurrent", type: "int", min: 1, max: 8, label: "URL fetches in flight",
        hint: "how many HTTPS carriers may run at once, across every payload" },
      { k: "defaultExpiryMs", type: "int", min: 0, label: "http locator lifetime (ms)",
        hint: "how long a published http link is advertised; 0 = forever" },
    ],
    rows: [
      {
        items: laneItems,
        ordered: true, removable: true, toggleable: true,
        emptyText: "No lanes — nothing can travel",
        addable: {
          label: "Add lane",
          choices: async () => [...(await loadCarryKinds()).values()].map((k) => ({ id: k.kind, label: k.kind + " — " + k.what })),
          build: async (kind) => {
            const kinds = await loadCarryKinds();
            const info = kinds.get(kind) || {};
            return laneToItem({ kind, on: true, upto: 0, timeoutMs: info.timeoutMs || 30000, with: false, push: false, at: {} },
              (kernel.config.carry.lanes || []).length + pendingAdopts.length, kinds);
          },
        },
        onChange: saveLanes,
        onFlush: (items) => saveLanes(items, { flush: true }),
      },
      {
        id: "suggest",
        title: "Used by your contacts",
        note: "Endpoints your contacts run — Add prefills a lane at the bottom; Save to adopt.",
        items: suggestItems,
        toggleable: false,
        emptyText: "No contact is running a configurable lane yet.",
        actions: [{ key: "add", label: "Add", disabled: (it) => !!it.mine }],
        onAction: (key, item) => { if (key === "add") adoptSuggest(item); },
      },
      { id: "kinds-url", title: "URL carriers", items: () => kindRows("url"), toggleable: false, emptyText: "No URL carriers" },
      { id: "kinds-peer", title: "Peer carriers", items: () => kindRows("peer"), toggleable: false, emptyText: "No peer carriers" },
      {
        id: "kinds-native", title: "From this device's host",
        note: "Carriers this device's host provides.",
        items: () => kindRows("native"), toggleable: false,
        emptyText: "This device's host offers no extra carriers",
      },
    ] },
  { part: "selfMesh", title: "Self-mesh", why: "special purpose — sync between your own devices", fields: [
    { k: "selfMesh", type: "bool", label: "mesh my own devices" },
  ] },
];

/** Each group's real home + effective law, so "who can see this" is checkable. */
async function whereLines() {
  const out = {};
  let parts;
  try { parts = await kernel.call("net.config"); }
  catch { return out; }
  for (const r of parts) {
    if (r.scope === "local") {
      const v = r.value || {};
      out[r.part] = "this device only — not signed, not shared"
        + (v.device ? ` · ${v.device}` : "");
      continue;
    }
    let line = "/" + r.path.join("/")
      + (r.law.length ? "  law " + r.law.join(" ") : "  law: none — nobody syncs it");
    if (r.part === "greet") {
      const caps = (await kernel.greet.caps().catch(() => null)) || {};
      line += ` · live ≤${caps.maxFrames}f ≤${caps.maxPaths}p`
        + " · covenant still uses port.policy";
    }
    out[r.part] = line;
  }
  return out;
}

(function settings() {
  cfgUI = LT.ui.settings({
    mount: $("p-cfg-set"),
    groups: CFG,
    read: async () => {
      greetCaps = await kernel.greet.caps().catch(() => null);
      return kernel.config;
    },
    where: whereLines,
    save: async (patch) => {
      await kernel.setConfig(patch);
      await refreshSnap();
      if (patch.portAutoStart && snap && !snap.running) {
        await kernel.call("net.start").catch(() => {});
        await refreshSnap();
      }
      const wire = LT.WIRE_KEYS.some((k) => patch[k] !== undefined);
      const signed = Object.keys(patch).some((k) => !LT.WIRE_KEYS.includes(k));
      return wire && signed ? "saved · device + signed"
        : wire ? "saved · this device only" : "saved · signed";
    },
  });
  carryLaneList = cfgUI.row("carry");
  suggestLaneList = cfgUI.row("carry-suggest");

  // A preset is a floor, not a lock: it fills the device fields so you can see what you
  // are agreeing to, then you may still overrule any of them before saving.
  $("cf-device").onchange = (ev) => {
    const preset = LT.DEVICE_PRESETS[ev.target.value];
    if (!preset) return;
    for (const [k, v] of Object.entries(preset)) {
      const el = $("cf-" + k);
      if (!el || v == null) continue;
      if (el.type === "checkbox") el.checked = !!v;
      else el.value = String(v);
    }
  };

  $("p-cfg").onclick = () => {
    if ($("p-cfg-box").classList.toggle("on")) refreshCfg();
  };
})();

function hwMsg(e) {
  const m = String((e && e.message) || e || "");
  const el = $("p-dev-msg");
  if (el) el.textContent = /no hardware bridge/i.test(m) ? "This device's host has no hardware bridge." : m;
}

function devMeta(d) {
  return [d.kind, d.model, d.mtu ? d.mtu + " B" : "", d.bps ? d.bps + " bps" : ""].filter(Boolean).join(" · ");
}

function devInfo(parent, d) {
  const info = document.createElement("div");
  info.className = "pt-dev-info";
  const name = document.createElement("b");
  name.textContent = d.name || d.id;
  const meta = document.createElement("span");
  meta.textContent = devMeta(d);
  info.append(name, meta);
  parent.append(info);
  return info;
}

async function paintDevices() {
  if (!$("p-cfg-box").classList.contains("on")) return;
  const msg = $("p-dev-msg");
  let reg = [], links = [];
  try { reg = await kernel.call("hw.registry") || []; }
  catch (e) { hwMsg(e); reg = []; }
  try { links = await kernel.call("hw.links") || []; } catch { links = []; }
  const heard = new Map(links.map((l) => [l.id, l.heard || []]));
  const ids = new Set(reg.map((d) => d.id));
  if (lastScan) for (const d of lastScan) d.registered = ids.has(d.id);
  const found = $("p-dev-found");
  found.textContent = "";
  if (!lastScan) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = "Scan to look for hardware.";
    found.append(empty);
  } else if (!lastScan.length) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = msg && msg.textContent ? "" : "No devices found.";
    if (empty.textContent) found.append(empty);
  } else {
    for (const d of lastScan) {
      const row = document.createElement("div");
      row.className = "pt-dev-row";
      devInfo(row, d);
      if (d.registered) {
        const tag = document.createElement("span");
        tag.textContent = "Registered";
        tag.style.color = "var(--lt-muted)";
        row.append(tag);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Register";
        btn.onclick = async () => {
          const role = await LT.ui.choice("Role for " + (d.name || d.id), HW_ROLES.map(([id, label]) => ({ id, label })));
          if (role == null) return;
          try {
            await kernel.call("hw.register", { id: d.id, name: d.name, role, kind: d.kind, model: d.model, mtu: d.mtu, bps: d.bps });
            if (msg) msg.textContent = "";
          } catch (e) { hwMsg(e); }
          paintDevices();
        };
        row.append(btn);
      }
      found.append(row);
    }
  }
  const box = $("p-dev-reg");
  box.textContent = "";
  if (!reg.length) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = "No registered devices.";
    box.append(empty);
  }
  for (const d of reg) {
    const row = document.createElement("div");
    row.className = "pt-dev-row";
    const info = devInfo(row, d);
    if (d.role === "link") {
      const nb = document.createElement("span");
      const h = heard.get(d.id) || [];
      nb.textContent = h.length ? "heard " + h.join(", ") : "no neighbours heard yet";
      info.append(nb);
    }
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", "Role");
    for (const [id, lab] of HW_ROLES) {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = lab;
      if ((d.role || "off") === id) o.selected = true;
      sel.append(o);
    }
    sel.onchange = async () => {
      try {
        await kernel.call("hw.register", { id: d.id, name: d.name, role: sel.value });
        if (msg) msg.textContent = "";
      } catch (e) { hwMsg(e); }
      paintDevices();
    };
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "ghost";
    forget.textContent = "Forget";
    forget.onclick = async () => {
      try { await kernel.call("hw.forget", d.id); if (msg) msg.textContent = ""; }
      catch (e) { hwMsg(e); }
      paintDevices();
    };
    row.append(sel, forget);
    box.append(row);
  }
}

async function scanDevices() {
  const btn = $("p-dev-scan");
  if (btn) btn.disabled = true;
  try {
    lastScan = await kernel.call("hw.scan") || [];
    const msg = $("p-dev-msg");
    if (msg) msg.textContent = "";
  } catch (e) {
    lastScan = [];
    hwMsg(e);
  }
  if (btn) btn.disabled = false;
  paintDevices();
}

async function refreshNeed() {
  const box = $("p-need");
  if (!box || needBusy || !container.isConnected) return;
  if (Date.now() - needAt < 4000) return;
  needBusy = true;
  needAt = Date.now();
  try {
    const st = await kernel.call("net.needStatus");
    const by = new Map();
    for (const n of (st && st.needs) || []) {
      const hashes = n.hashes || [];
      if (!hashes.length && n.path) {
        if (!by.has(n.path)) by.set(n.path, { path: n.path, waiting: new Set(), pct: null });
      }
      for (const h of hashes) {
        const p = h.path || n.path || "";
        if (!p) continue;
        let row = by.get(p);
        if (!row) { row = { path: p, waiting: new Set(), pct: null }; by.set(p, row); }
        for (const w of h.waiting || []) if (w) row.waiting.add(w);
        if (h.pct != null) row.pct = row.pct == null ? h.pct : Math.min(row.pct, h.pct);
      }
    }
    box.textContent = "";
    const items = [...by.values()].slice(0, 12);
    if (!items.length) return;
    const hd = document.createElement("div");
    hd.className = "pt-need-hd";
    hd.textContent = "Need";
    box.append(hd);
    for (const it of items) {
      const segs = String(it.path || "").split("\n").filter(Boolean);
      const wait = [...it.waiting];
      const row = document.createElement("div");
      row.className = "pt-need-row";
      const lab = document.createElement("div");
      const bits = ["/" + segs.join("/")];
      if (it.pct != null) bits.push(it.pct + "%");
      if (wait.length) bits.push("waiting for a carrier: " + wait.join(", "));
      lab.textContent = bits.join(" · ");
      const form = document.createElement("div");
      form.className = "pt-need-add";
      const input = document.createElement("input");
      input.placeholder = "https:, ipfs:, magnet:…";
      input.setAttribute("aria-label", "Source address");
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = "Add source";
      add.onclick = async () => {
        const uri = input.value.trim();
        if (!uri || !segs.length) return;
        try {
          await kernel.call("carry.addSource", { path: segs, uri });
          input.value = "";
          needAt = 0;
          refreshNeed();
        } catch (e) { lab.textContent = String((e && e.message) || e); }
      };
      form.append(input, add);
      row.append(lab, form);
      box.append(row);
    }
  } catch {}
  finally { needBusy = false; }
}

function signalList() {
  const c = kernel.config || {};
  const list = Array.isArray(c.signals) && c.signals.length ? c.signals.slice() : (c.signalUrl ? [c.signalUrl] : []);
  return list.map((u) => String(u || "").trim()).filter((u) => /^wss?:\/\//i.test(u));
}
function testSignal(url) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; resolve(ok); };
    let ws;
    try { ws = new WebSocket(url); } catch { finish(false); return; }
    const t = setTimeout(() => { try { ws.close(); } catch {} finish(false); }, 4000);
    ws.onopen = () => { clearTimeout(t); try { ws.close(); } catch {} finish(true); };
    ws.onerror = () => { clearTimeout(t); finish(false); };
  });
}
async function signalSuggestions() {
  const counts = new Map();
  let pubs = [];
  try {
    const dir = await kernel.call("people.directory");
    const people = Array.isArray(dir) ? dir : (dir && dir.people) || [];
    pubs = people.map((p) => p && p.pub).filter(Boolean);
  } catch {}
  try {
    const tagged = await kernel.call("people.tagged");
    if (Array.isArray(tagged)) pubs = pubs.concat(tagged);
  } catch {}
  const seen = new Set();
  for (const pub of pubs) {
    const p = String(pub || "").toLowerCase();
    if (!p || seen.has(p) || p === kernel.id.pubHex) continue;
    seen.add(p);
    const caps = await kernel.call("net.readCaps", p).catch(() => null);
    for (const u of (caps && caps.signal) || []) {
      if (!/^wss?:\/\//i.test(u)) continue;
      counts.set(u, (counts.get(u) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
}
async function saveSignals(urls) {
  await kernel.setConfig({ signals: urls });
  await refreshSnap();
  paintServices();
  paintGateways();
}
async function paintServices() {
  const box = $("p-svc-list");
  const sug = $("p-svc-sug");
  if (!box) return;
  const urls = signalList();
  box.innerHTML = "";
  urls.forEach((url, i) => {
    const row = document.createElement("div");
    row.className = "pt-dev-row";
    const lab = document.createElement("span");
    lab.textContent = (i + 1) + ". " + url;
    lab.style.flex = "1";
    const up = document.createElement("button");
    up.type = "button"; up.className = "ghost"; up.textContent = "Up";
    up.disabled = i === 0;
    up.onclick = () => { const n = urls.slice(); const t = n[i - 1]; n[i - 1] = n[i]; n[i] = t; saveSignals(n); };
    const rm = document.createElement("button");
    rm.type = "button"; rm.className = "ghost"; rm.textContent = "Remove";
    rm.disabled = urls.length < 2;
    rm.onclick = () => saveSignals(urls.filter((_, j) => j !== i));
    const test = document.createElement("button");
    test.type = "button"; test.className = "ghost"; test.textContent = "Test";
    test.onclick = async () => {
      test.textContent = "…";
      const ok = await testSignal(url);
      test.textContent = ok ? "ok" : "fail";
    };
    row.append(lab, up, test, rm);
    box.append(row);
  });
  if (!urls.length) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = "No signal server.";
    box.append(empty);
  }
  if (!sug) return;
  sug.innerHTML = "";
  const top = await signalSuggestions();
  if (!top.length) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = "No contact has published a signal URL yet.";
    sug.append(empty);
    return;
  }
  for (const [url, n] of top) {
    const row = document.createElement("div");
    row.className = "pt-dev-row";
    const lab = document.createElement("span");
    lab.textContent = url + "  ·  " + n;
    lab.style.flex = "1";
    const add = document.createElement("button");
    add.type = "button"; add.className = "ghost"; add.textContent = urls.includes(url) ? "In list" : "Add";
    add.disabled = urls.includes(url);
    add.onclick = () => saveSignals(urls.concat(url));
    row.append(lab, add);
    sug.append(row);
  }
}

function refreshCfg() {
  carryKinds = null;
  carryStatus = null;
  cfgUI.refresh();
  paintDevices();
  paintServices();
  paintPortApps();
  paintGateways();
}

async function paintPortApps() {
  const box = $("p-port-apps");
  if (!box) return;
  box.innerHTML = "";
  const rows = await kernel.listInstall().catch(() => []);
  const portBase = (LT.DEFAULTS && LT.DEFAULTS.portPath) || ["hub", "engine", "port"];
  const apps = (rows || []).filter((r) => {
    const p = r && r.path;
    return Array.isArray(p) && p.length === portBase.length + 1 && portBase.every((seg, i) => p[i] === seg);
  });
  if (!apps.length) {
    const empty = document.createElement("div");
    empty.className = "pt-dev-empty";
    empty.textContent = "No dashboard installed.";
    box.append(empty);
    return;
  }
  for (const app of apps) {
    const row = document.createElement("div");
    row.className = "pt-dev-row";
    const lab = document.createElement("span");
    lab.textContent = app.name || app.path[app.path.length - 1];
    lab.style.flex = "1";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost";
    open.textContent = "Open";
    open.onclick = () => {
      const path = app.path.slice();
      const title = app.name || path[path.length - 1];
      if (typeof kernel.openTab === "function") kernel.openTab(path, { title });
      else kernel.call("shell.open", [path, { title }]).catch(() => {});
    };
    row.append(lab, open);
    box.append(row);
  }
}
$("p-svc-add").onclick = () => {
  const el = $("p-svc-url");
  const u = String(el.value || "").trim();
  if (!/^wss?:\/\//i.test(u)) { el.placeholder = "must be ws:// or wss://"; return; }
  const urls = signalList();
  if (!urls.includes(u)) urls.push(u);
  el.value = "";
  saveSignals(urls);
};

function gatewayList() {
  const g = kernel.config && kernel.config.carry && kernel.config.carry.gateways;
  return Array.isArray(g) ? g.slice() : [];
}
async function saveGateways(urls) {
  await kernel.setConfig({ carry: { gateways: urls } });
  await refreshSnap();
  paintServices();
  paintGateways();
}
function paintGateways() {
  const box = $("p-gw-list");
  if (!box) return;
  const urls = gatewayList();
  box.innerHTML = "";
  urls.forEach((url, i) => {
    const row = document.createElement("div");
    row.className = "pt-dev-row";
    const lab = document.createElement("span");
    lab.textContent = (i + 1) + ". " + url;
    lab.style.flex = "1";
    const up = document.createElement("button");
    up.type = "button"; up.className = "ghost"; up.textContent = "Up";
    up.disabled = i === 0;
    up.onclick = () => { const n = urls.slice(); const t = n[i - 1]; n[i - 1] = n[i]; n[i] = t; saveGateways(n); };
    const rm = document.createElement("button");
    rm.type = "button"; rm.className = "ghost"; rm.textContent = "Remove";
    rm.onclick = () => saveGateways(urls.filter((_, j) => j !== i));
    row.append(lab, up, rm);
    box.append(row);
  });
  const route = $("p-route");
  if (route) {
    const prefer = (kernel.config.carry.route && kernel.config.carry.route.prefer) || "auto";
    if (LT.Carry && LT.Carry.listSources) {
      for (const s of LT.Carry.listSources(kernel.config.carry)) {
        const val = s.id === "peers" ? "peer" : s.id;
        if (!route.querySelector(`option[value="${val}"]`)) {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = s.label;
          route.appendChild(opt);
        }
      }
    }
    route.value = route.querySelector(`option[value="${prefer}"]`) ? prefer : "auto";
    route.onchange = () => kernel.setConfig({ carry: { route: Object.assign({}, kernel.config.carry.route, { prefer: route.value }) } });
  }
  const share = $("p-share");
  if (share) {
    share.checked = !!kernel.config.sharePublic;
    share.onchange = () => kernel.setConfig({ sharePublic: !!share.checked });
  }
}
const gwAdd = $("p-gw-add");
if (gwAdd) gwAdd.onclick = () => {
  const el = $("p-gw-url");
  const u = String(el.value || "").trim().replace(/\/$/, "");
  if (!/^https:\/\//i.test(u)) { el.placeholder = "must be https://"; return; }
  const urls = gatewayList();
  if (!urls.includes(u)) urls.push(u);
  el.value = "";
  saveGateways(urls);
};

if (cmd === "settings" || cmd === "mesh") {
  $("p-cfg-box").classList.add("on");
  refreshCfg();
}

function paintToggle() {
  const running = !!(snap && snap.running);
  $("p-toggle").textContent = running ? "■ Stop" : "▶ Start";
  $("p-retry").style.display = snap && snap.signalPaused ? "" : "none";
}
let snapBusy = false;
async function refreshSnap() {
  if (snapBusy) return;
  snapBusy = true;
  try {
    snap = await kernel.call("net.snapshot");
    net = netFromSnap(snap);
    layout(net.nodes);
    const st = snap.stats || {};
    $("p-stat").textContent =
      `${snap.running ? "run" : "stop"} · ${snap.authed} live · ${net.nodes.length - 1} peers` +
      (net.hidden ? ` +${net.hidden}` : "") +
      ` · ${(snap.jobs || []).length} threads · stance ${snap.policies | 0}` +
      ` · meet ${(snap.sessions || []).length} · in ${st.claimsIn}/${st.blobsIn}`
      + ((st.liveIn || st.liveOut) ? ` · live ${st.liveIn || 0}/${st.liveOut || 0}` : "");
    $("p-log").textContent = (snap.logTail || []).slice(-12).map((l) =>
      `${new Date(l.ts).toLocaleTimeString()} ${l.msg}`).join("\n");
    if (!focus || focus === me) inspect(null);
    else inspect(net.nodes.find((n) => n.id === focus) || null);
    paintToggle();
  } catch (e) { $("p-stat").textContent = String(e.message || e); }
  snapBusy = false;
}
$("p-toggle").onclick = async () => {
  try {
    const s = snap || await kernel.call("net.snapshot");
    await kernel.call(s.running ? "net.stop" : "net.start");
    await refreshSnap();
  } catch (e) { $("p-stat").textContent = String(e.message || e); }
};
$("p-retry").onclick = async () => {
  try { await kernel.call("net.retry"); await refreshSnap(); }
  catch (e) { $("p-stat").textContent = String(e.message || e); }
};
kernel.on("signal.paused", () => { if (snap) snap.signalPaused = true; paintToggle(); });
paintToggle();
$("p-fit").onclick = () => { cam.x = 0; cam.y = 0; cam.k = 1; tick(false); };
$("p-q").oninput = () => { q = $("p-q").value.trim().toLowerCase(); tick(true); };
for (const b of container.querySelectorAll("[data-f]")) {
  b.onclick = () => {
    filter = b.dataset.f;
    for (const x of container.querySelectorAll("[data-f]")) x.classList.toggle("on", x.dataset.f === filter);
    tick(true);
  };
}
container.querySelector('[data-f="all"]').classList.add("on");

function hashAng(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}
function shortPath(p) { return "/" + String(p || "").replace(/\n/g, "/"); }
function roleWords(n) {
  const r = (n && n.roles) || {};
  const bits = [];
  if (r.relay || (n && n.station)) bits.push("Relay");
  if (r.signal && r.signal.length) bits.push("Signal");
  if (r.push && r.push.topic) bits.push("Push");
  return bits.join(" ");
}
function modeWord(m) {
  if (m === "station-offer" || m === "station-cached") return "Relay";
  return m || "";
}
function passFilter(n) {
  if (n.kind === "me") return true;
  if (filter === "live") return n.authed || n.busy;
  if (filter === "job") return n.jobs > 0;
  if (filter === "need") return n.need;
  return true;
}
function passQuery(n) {
  if (!q) return true;
  return (n.traceid || "").toLowerCase().includes(q) || (n.pub || "").toLowerCase().includes(q);
}

/** snapshot → {nodes, links}. Caps peers; leftover counted as hidden. */
function netFromSnap(s) {
  const nodes = new Map();
  const put = (pub, patch) => {
    let n = nodes.get(pub);
    if (!n) {
      n = { id: pub, kind: "peer", pub, traceid: "", mode: "job", authed: false, busy: false, jobs: 0, need: false, station: false };
      nodes.set(pub, n);
    }
    Object.assign(n, patch);
    return n;
  };
  put(me, { kind: "me", pub: me, traceid: kernel.id.traceid, mode: "self", authed: true });
  for (const c of s.channels || []) {
    put(c.pub, {
      traceid: c.traceid || "", mode: c.mode || "presence",
      authed: !!c.authed, busy: !!c.busy, jobs: c.jobs | 0,
      station: !!(c.station && c.station.offer),
      roles: c.roles || null,
      known: !!c.known, meeting: !!c.meeting,
    });
  }
  const byPeer = new Map();
  for (const j of s.jobs || []) {
    const n = put(j.peer, {});
    n.jobs = (n.jobs | 0) + 1;
    let bag = byPeer.get(j.peer);
    if (!bag) { bag = []; byPeer.set(j.peer, bag); }
    bag.push(j);
  }
  for (const h of s.needHashes || []) {
    for (const p of h.holders || []) put(p, { need: true });
  }
  for (const sess of s.sessions || []) put(sess.pub, { busy: true, authed: true, meeting: true });

  const ranked = [...nodes.values()].filter((n) => n.kind !== "me").sort((a, b) =>
    (b.busy - a.busy) || (b.authed - a.authed) || (b.need - a.need) || (b.jobs - a.jobs));
  const keep = ranked.filter((n) => passFilter(n) && passQuery(n));
  const shown = keep.slice(0, MAX_PEERS);
  const hidden = keep.length - shown.length;
  const show = new Set(shown.map((n) => n.pub));
  show.add(me);

  const links = [];
  for (const [pub, jobs] of byPeer) {
    if (!show.has(pub)) continue;
    const live = !!(nodes.get(pub) && (nodes.get(pub).authed || nodes.get(pub).busy));
    links.push({
      a: me, b: pub, n: jobs.length, live,
      req: jobs.some((j) => j.canReq),
      sup: jobs.some((j) => j.canSup),
      known: jobs.some((j) => j.known),
      trust: jobs.some((j) => j.trust),
      due: Math.min(...jobs.map((j) => j.dueIn | 0)),
      jobs,
    });
  }
  for (const h of (s.needHashes || []).slice(0, 40)) {
    for (const p of (h.holders || []).slice(0, 6)) {
      if (show.has(p) && p !== me && !byPeer.has(p))
        links.push({ a: p, b: me, n: 1, holder: true, live: false, jobs: [] });
    }
  }
  return {
    nodes: [nodes.get(me), ...shown].filter(Boolean),
    links, hidden, byPeer,
  };
}

function layout(nlist) {
  const peers = nlist.filter((n) => n.kind !== "me");
  pos.set(me, { x: 0, y: 0 });
  peers.forEach((n, i) => {
    const r = 72 + 18 * Math.sqrt(i + 1);
    const t = hashAng(n.pub) + i * GOLD * 0.02;
    const want = { x: Math.cos(t) * r, y: Math.sin(t) * r };
    const cur = pos.get(n.pub) || want;
    pos.set(n.pub, { x: cur.x + (want.x - cur.x) * 0.18, y: cur.y + (want.y - cur.y) * 0.18 });
  });
}

function toScreen(p) {
  const w = cv.width, h = cv.height, dpr = Math.max(1, window.devicePixelRatio || 1);
  return { x: w / 2 + (p.x - cam.x) * cam.k * dpr, y: h / 2 + (p.y - cam.y) * cam.k * dpr };
}
function toWorld(sx, sy) {
  const r = cv.getBoundingClientRect(), dpr = Math.max(1, window.devicePixelRatio || 1);
  const x = (sx - r.left) * (cv.width / r.width);
  const y = (sy - r.top) * (cv.height / r.height);
  return { x: cam.x + (x - cv.width / 2) / (cam.k * dpr), y: cam.y + (y - cv.height / 2) / (cam.k * dpr) };
}

function colorFor(n) {
  if (n.kind === "me") return "#1a73e8";
  if (n.busy) return "#1e8e3e";
  if (n.authed) return "#1a73e8";
  if (n.need) return "#e37400";
  if (n.station) return "#5c6570";
  return "#8b939e";
}

function hit(sx, sy) {
  const w = toWorld(sx, sy);
  let best = null, bd = 22 / cam.k;
  for (const n of net.nodes) {
    const p = pos.get(n.id);
    if (!p) continue;
    const d = Math.hypot(p.x - w.x, p.y - w.y);
    const rad = (n.kind === "me" ? 16 : 9) / cam.k + 4 / cam.k;
    if (d < rad && d < bd) { best = n; bd = d; }
  }
  return best;
}

function draw() {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const box = cv.parentElement.getBoundingClientRect();
  const w = Math.max(1, box.width), h = Math.max(1, box.height);
  if (cv.width !== (w * dpr | 0) || cv.height !== (h * dpr | 0)) {
    cv.width = w * dpr | 0; cv.height = h * dpr | 0;
  }
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.save();
  ctx.translate(cv.width / 2, cv.height / 2);
  ctx.scale(cam.k * dpr, cam.k * dpr);
  ctx.translate(-cam.x, -cam.y);

  const t = Date.now() / 1000;
  for (const e of net.links) {
    const a = pos.get(e.a), b = pos.get(e.b);
    if (!a || !b) continue;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const cx = mx - (b.y - a.y) * 0.18, cy = my + (b.x - a.x) * 0.18;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cx, cy, b.x, b.y);
    const hot = focus && (e.a === focus || e.b === focus);
    ctx.strokeStyle = e.holder ? "rgba(227,116,0,.35)" : e.live ? "rgba(26,115,232,.55)" : "rgba(139,147,158,.35)";
    if (hot) ctx.strokeStyle = "rgba(26,115,232,.9)";
    ctx.lineWidth = (e.holder ? 0.8 : Math.min(6, 0.7 + Math.log2(1 + e.n))) / cam.k;
    if (e.live && !e.holder) {
      ctx.setLineDash([6 / cam.k, 8 / cam.k]);
      ctx.lineDashOffset = -t * 18 / cam.k;
    } else ctx.setLineDash(e.holder ? [3 / cam.k, 5 / cam.k] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (expand && focus && focus !== me) {
    const jobs = ((net.byPeer && net.byPeer.get(focus)) || []).slice(0, 24);
    const origin = pos.get(focus);
    if (origin) jobs.forEach((j, i) => {
      const ang = hashAng(j.path || String(i)) + i * 0.4;
      const r = 36 + (i % 6) * 10;
      const x = origin.x + Math.cos(ang) * r, y = origin.y + Math.sin(ang) * r;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(x, y);
      ctx.strokeStyle = "rgba(30,142,62,.45)";
      ctx.lineWidth = 1 / cam.k;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 4 / cam.k, 0, Math.PI * 2);
      ctx.fillStyle = j.trust ? "#1e8e3e" : (j.known ? "#1a73e8" : "#e37400");
      ctx.fill();
    });
  }

  let labels = 0;
  for (const n of net.nodes) {
    const p = pos.get(n.id);
    if (!p) continue;
    const rad = n.kind === "me" ? 14 : (6 + Math.min(8, Math.log2(1 + n.jobs)));
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
    ctx.fillStyle = colorFor(n);
    ctx.globalAlpha = n.kind === "me" || n.busy || n.authed ? 1 : 0.7;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (hover && hover.id === n.id) {
      ctx.strokeStyle = "#1c1f24";
      ctx.lineWidth = 2 / cam.k;
      ctx.stroke();
    }
    if (cam.k >= 0.85 && labels < MAX_LABELS && n.kind !== "me") {
      const lab = n.traceid || n.pub.slice(0, 8);
      ctx.fillStyle = "#5c6570";
      ctx.font = `${Math.max(9, 11 / cam.k)}px ui-monospace, Consolas, monospace`;
      ctx.fillText(lab.slice(0, 18), p.x + rad + 3, p.y + 3);
      labels++;
    }
  }
  ctx.restore();
}

/** Handshake traffic next to the caps actually in force, so a drop count is readable. */
function greetLine(g) {
  if (!g) return "";
  const c = g.caps || {};
  return `greet.hi in ${g.in} out ${g.out} drop ${g.drop} refused ${g.refused}`
    + `  (≤${c.maxFrames}f ≤${c.maxPaths}p gap ${Math.round(c.gapMs / 1000)}s ${c.windowNew}/${Math.round(c.windowMs / 1000)}s)`;
}

function inspect(n) {
  focus = n ? n.id : me;
  const self = !n || n.kind === "me";
  $("p-hd").textContent = self ? (kernel.id.traceid + " (self)") : ((n.traceid || n.pub.slice(0, 10)) + (n.authed ? " · live" : ""));
  if (self) {
    const s = snap || {};
    $("p-bd").textContent = [
      `pub ${me}`,
      `signal ${(s.signals && s.signals.length ? s.signals.join(" → ") : s.signalUrl) || "(none)"}  active ${s.signalActive || s.signalUrl || ""}  euss=${s.euss} login=${s.loggedIn}${s.signalPaused ? " paused" : ""}`,
      `visit ${s.visitWorkers}  send ${s.sendActive}/${s.sendSlots}  need∥${s.needParallel}`,
      `presence ${s.presence}  authed ${s.authed}  jobs ${(s.jobs || []).length}`,
      `selfMesh ${kernel.config.selfMesh ? "on" : "off"}`,
      `layers: greet.hi (diplomacy) → port.policy (covenant) · stance ${s.policies | 0} · meetings ${(s.sessions || []).length}`,
      greetLine(s.greet),
      net.hidden ? `map showing ${net.nodes.length - 1} / ${net.nodes.length - 1 + net.hidden} peers` : "",
  ].filter(Boolean).join("\n");
    return;
  }
  const jobs = ((net.byPeer && net.byPeer.get(n.pub)) || []).slice(0, MAX_THREADS);
  const extra = ((net.byPeer && net.byPeer.get(n.pub)) || []).length - jobs.length;
  const lines = [
    `pub ${n.pub}`,
    `${modeWord(n.mode)}  jobs:${n.jobs}  ${n.authed ? "authed" : "idle"}  ${n.busy ? "busy" : ""} ${n.need ? "need-holder" : ""} ${roleWords(n)}`.replace(/\s+/g, " ").trim(),
    `stance ${n.known ? "known" : "none"} · meeting ${n.meeting ? "open (port.policy)" : "—"} · greet ${n.known && !n.meeting ? "seeded" : (n.meeting ? "then covenant" : "—")}`,
    "",
    ...jobs.map((j) => {
      const dir = (j.canReq ? "↓" : "") + (j.canSup ? "↑" : "");
      const law = [j.myMode, j.xfer || (j.autoBlob ? "D" : "L"), j.myTag].filter(Boolean).join(":");
      return `${j.known ? "✓" : "?"} ${dir} ${j.freq}s ${law}  ${shortPath(j.path)}  due ${j.dueIn}ms`;
    }),
  ];
  if (extra > 0) lines.push(`… +${extra} threads`);
  $("p-bd").textContent = lines.join("\n");
}

function tick(fromTimer) {
  if (!container.isConnected) return;
  if (fromTimer) {
    refreshSnap();
    refreshCarryLive();
  }
  draw();
  const moving = !!(drag || (snap && snap.sessions && snap.sessions.some((x) => x.pulling)));
  if (moving) raf = requestAnimationFrame(() => tick(false));
  else raf = 0;
}

function size() { tick(false); }
new ResizeObserver(size).observe($("p-map"));

cv.addEventListener("wheel", (e) => {
  e.preventDefault();
  const before = toWorld(e.clientX, e.clientY);
  cam.k = Math.min(8, Math.max(0.18, cam.k * (e.deltaY < 0 ? 1.12 : 0.89)));
  const after = toWorld(e.clientX, e.clientY);
  cam.x += before.x - after.x;
  cam.y += before.y - after.y;
  tick(false);
}, { passive: false });

cv.addEventListener("pointerdown", (e) => {
  cv.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, pan: true, moved: false };
});
cv.addEventListener("pointermove", (e) => {
  if (!drag || drag.id !== e.pointerId) {
    hover = hit(e.clientX, e.clientY);
    cv.style.cursor = hover ? "pointer" : "grab";
    tick(false);
    return;
  }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.hypot(dx, dy) > 4) drag.moved = true;
  cam.x -= dx / cam.k;
  cam.y -= dy / cam.k;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!raf) raf = requestAnimationFrame(() => tick(false));
});
cv.addEventListener("pointerup", (e) => {
  if (drag && !drag.moved) {
    const n = hit(e.clientX, e.clientY);
    expand = false;
    inspect(n && n.kind !== "me" ? n : null);
    tick(false);
  }
  drag = null;
});
cv.addEventListener("dblclick", (e) => {
  const n = hit(e.clientX, e.clientY);
  if (n && n.kind !== "me") { focus = n.id; expand = true; inspect(n); tick(false); }
});

$("p-dev-scan").onclick = () => scanDevices();
if (typeof kernel.on === "function") {
  try { offHw = kernel.on("hw", () => { if ($("p-cfg-box").classList.contains("on")) paintDevices(); }); }
  catch { offHw = null; }
}
const iv = setInterval(() => {
  if (!container.isConnected) {
    clearInterval(iv);
    if (raf) cancelAnimationFrame(raf);
    if (cfgUI) cfgUI.destroy();
    if (typeof offHw === "function") offHw();
    return;
  }
  tick(true);
  refreshNeed();
}, 700);
tick(true);
refreshNeed();
});
