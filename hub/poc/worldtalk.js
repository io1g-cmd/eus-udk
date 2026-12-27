function __wt_takeover() {
  let reg = null;
  const bound = new WeakSet();
  function directPath(path, authorPub, mePub, meTid) {
    const segs = Array.isArray(path) ? path.map(String) : String(path == null ? "" : path).split("\n");
    const host = typeof window !== "undefined" ? window : globalThis;
    const to = (host.LT && host.LT.TO_SEG) || "to";
    const pubEq = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
    return segs.length === 7 && segs[0] === "profile" && segs[3] === to
      && pubEq(segs[2], authorPub) && pubEq(segs[5], mePub)
      && String(segs[4]) === String(meTid || "");
  }
  function isDirect(ev, kernel) {
    if (!ev || ev.gid || ev.group) return false;
    const claim = ev.claim;
    if (!claim || !claim.path) return ev.direct === true;
    const me = kernel && kernel.id;
    const author = (claim && claim.pub) || (ev.peer && ev.peer.pub) || "";
    return directPath(claim.path, author, me && me.pubHex, me && me.traceid);
  }
  function register(appId, handler, kernel) {
    const id = String(appId || "").trim();
    if (!id || typeof handler !== "function") throw new Error("chat takeover needs an app and a handler");
    reg = { appId: id, handler };
    if (kernel && typeof kernel.on === "function" && !bound.has(kernel)) {
      bound.add(kernel);
      kernel.on("post", (ev) => { route(kernel, ev); });
    }
    return { appId: id };
  }
  function unregister(appId) {
    if (reg && reg.appId === String(appId || "")) reg = null;
  }
  function route(kernel, ev) {
    if (!reg) return { delivered: false, reason: "none", appId: "" };
    const me = kernel && kernel.id && kernel.id.pubHex;
    if (!isDirect(ev, kernel)) return { delivered: false, reason: "group", appId: reg.appId };
    const fromPub = String((ev.peer && ev.peer.pub) || (ev.claim && ev.claim.pub) || (ev.from && ev.from.pub) || "").toLowerCase();
    if (!fromPub || (me && fromPub === String(me).toLowerCase())) return { delivered: false, reason: "self", appId: reg.appId };
    const text = ev.msg && ev.msg.text != null ? String(ev.msg.text) : String(ev.text || "");
    let form = ev.form || null;
    if (!form) {
      try {
        const j = JSON.parse(text);
        if (j && typeof j.wt === "string") form = j;
      } catch (e) {}
    }
    const tid = (ev.peer && (ev.peer.traceid || ev.peer.tid)) || (ev.from && ev.from.tid) || "";
    const send = (payload) => {
      const body = typeof payload === "string" ? payload : JSON.stringify(payload);
      if (typeof ev.send === "function") return ev.send(body);
      if (kernel && kernel.post && kernel.trust && kernel.trust.chatPath) return kernel.post(kernel.trust.chatPath(tid, fromPub), body);
      return null;
    };
    Promise.resolve(reg.handler({ from: { pub: fromPub, tid }, text, form, direct: true, send })).catch(() => {});
    return { delivered: true, reason: "", appId: reg.appId };
  }
  return { register, unregister, route, directPath, current: () => (reg ? reg.appId : "") };
}
window.LT = window.LT || {};
window.LT.ChatTakeover = __wt_takeover();

LT.registerApp("poc/worldtalk", function (kernel, container, LT, target) {
const { PATHS, USER_ROOTS } = LT;
const service = !!(target && typeof target === "object" && !Array.isArray(target) && target.service);
if (service) return;

// Full screen only under Kiosk (set in Services, or by a host such as the iOS app); then ask to
// hide the multitask button — the user may say no. Otherwise the window stays as the user left it.
void kernel.call("shell.fullscreen").then((s) =>
  s && s.kiosk ? kernel.call("shell.fullscreen", [true, { fab: false }]) : null
).catch(() => {});

const $ = (id) => container.querySelector("#" + id);
const PUB_RE = /^[0-9a-f]{64}$/i;
const AUTO_PREVIEW_MAX = 20 * 1024 * 1024;
const SEND_FILE_MAX = 200 * 1024 * 1024;
const TEXT_SHOW_MAX = 4000;
const LIVE_POST_INTERVAL_MS = 15000;
const SCROLL_STICK_PX = 80;
const GROUP_GAP_MS = 5 * 60 * 1000;
const VOICE_AUTO_MAX = 5 * 1024 * 1024;
const VOICE_MAX_MS = 60000;
const VOICE_MIN_MS = 1000;
const TYPING_SEND_MS = 3000;
const TYPING_SHOW_MS = 5000;
const READ_RECEIPT_WRITE_MS = 10000;
const CHAT_SEARCH_DEBOUNCE_MS = 300;
const EMOJI_CHARS = "😀😃😄😁😆😅🤣😂🙂🙃😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🤫🤔🤐🤨😐😑😶😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕😟🙁☹️😮😯😲😳🥺😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡🤬👍👎👏🙌🙏💪❤️🔥✨🎉";

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
function zhLabel(en, hant, hans) {
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? hans : en;
}
function __wt_desk() {
  const STEPS = { doc_front: 1, doc_back: 1, doc_mrz_closeup: 1, face_center: 1, turn_left: 1, turn_right: 1, look_up: 1, blink: 1, smile: 1, hold_doc_by_face: 1, show_fingers: 1, say_digits: 1 };
  const RENDER = { "menu": 1, "kyc.challenge": 1, "kyc.progress": 1, "kyc.result": 1, "intake.progress": 1, "intake.result": 1 };
  const FORM_TYPES = { text: 1, long: 1, number: 1, date: 1, choice: 1, multi: 1, check: 1, signature: 1, photo: 1, guided: 1 };
  const FORM_MIME = { "image/jpeg": 1, "image/png": 1, "image/webp": 1, "image/heic": 1, "application/pdf": 1 };
  const FORM_CAP = { fields: 12, title: 120, intro: 800, label: 80, hint: 200, options: 12, option: 80, consent: 2500, steps: 12, value: 4000, attachments: 16, file: 8 * 1024 * 1024, rate: 4, rateMs: 10 * 60 * 1000 };
  const formSeen = new Map();
  const menuSeen = new Map();
  function parse(text) {
    const t = String(text || "").trim();
    if (!t.startsWith("{")) return null;
    try {
      const j = JSON.parse(t);
      if (j && typeof j === "object" && !Array.isArray(j) && typeof j.wt === "string") return j;
    } catch (e) {}
    return null;
  }
  function asMsg(v) {
    if (v && typeof v === "object") return v;
    return parse(v);
  }
  function preview(text) {
    const msg = asMsg(text);
    if (!msg || typeof msg.wt !== "string") return "";
    if (msg.wt === "menu") return "[Menu]";
    if (msg.wt === "form" || msg.wt === "form.progress" || msg.wt === "form.close" || msg.wt === "form.remind") return "[Form]";
    if (msg.wt === "form.reply") return "[Form reply]";
    if (msg.wt.startsWith("kyc.")) return "[Verification]";
    if (msg.wt.startsWith("intake.")) return "[Hub submission]";
    return "";
  }
  function strOk(v, max) {
    return typeof v === "string" && !!v.trim() && v.length <= max;
  }
  function validate(wt) {
    const msg = asMsg(wt);
    if (!msg) return { ok: false, reason: "shape" };
    const t = msg.wt;
    if (t === "menu") return validateMenu(msg);
    if (t === "kyc.start") {
      if (msg.consent != null && msg.consent !== true) return { ok: false, type: t, reason: "consent" };
      if (typeof msg.lang !== "string" || !strOk(msg.lang, 32)) return { ok: false, type: t, reason: "lang" };
      return { ok: true, type: t };
    }
    if (t === "form") return validateForm(msg);
    if (t === "form.reply") return validateReply(msg);
    if (t === "form.progress" || t === "form.close" || t === "form.remind") return validateNotice(msg);
    if (t === "kyc.challenge") {
      if (!strOk(msg.id, 80)) return { ok: false, type: t, reason: "id" };
      if (typeof msg.nonce !== "string" || !msg.nonce.trim() || msg.nonce.length > 32) return { ok: false, type: t, reason: "nonce" };
      if (!Number.isFinite(Number(msg.expires))) return { ok: false, type: t, reason: "expires" };
      if (!Array.isArray(msg.steps) || !msg.steps.length || msg.steps.length > 24) return { ok: false, type: t, reason: "steps" };
      for (const s of msg.steps) {
        if (!s || !STEPS[s.k]) return { ok: false, type: t, reason: "step" };
        if (s.say != null && (typeof s.say !== "string" || s.say.length > 240)) return { ok: false, type: t, reason: "say" };
        if (s.holdMs != null && !(Number.isFinite(Number(s.holdMs)) && Number(s.holdMs) >= 0 && Number(s.holdMs) <= 120000)) return { ok: false, type: t, reason: "hold" };
        if (s.k === "show_fingers" && !(Number.isInteger(s.n) && s.n >= 1 && s.n <= 10)) return { ok: false, type: t, reason: "n" };
      }
      if (msg.beats != null) {
        if (!Array.isArray(msg.beats) || msg.beats.length > 64) return { ok: false, type: t, reason: "beats" };
        for (const b of msg.beats) {
          if (typeof b === "number") {
            if (!Number.isFinite(b) || b < 0) return { ok: false, type: t, reason: "beat" };
            continue;
          }
          if (!b || typeof b !== "object") return { ok: false, type: t, reason: "beat" };
          if (b.step != null && !(Number.isInteger(b.step) && b.step >= 0 && b.step < msg.steps.length)) return { ok: false, type: t, reason: "beat" };
          if (b.at != null && !(Number.isFinite(Number(b.at)) && Number(b.at) >= 0)) return { ok: false, type: t, reason: "beat" };
        }
      }
      return { ok: true, type: t };
    }
    if (t === "kyc.submit") {
      if (!strOk(msg.id, 80)) return { ok: false, type: t, reason: "id" };
      if (!Array.isArray(msg.frames) || !msg.frames.length || msg.frames.length > 64) return { ok: false, type: t, reason: "frames" };
      for (const f of msg.frames) {
        if (!f || typeof f.step !== "string" || !strOk(f.step, 40) || !Array.isArray(f.path) || !Number.isFinite(Number(f.ts))) return { ok: false, type: t, reason: "frame" };
      }
      if (!msg.device || typeof msg.device.cam !== "string" || msg.device.cam.length > 160) return { ok: false, type: t, reason: "device" };
      return { ok: true, type: t };
    }
    if (t === "kyc.progress") {
      if (!strOk(msg.id, 80) || !strOk(msg.stage, 40) || typeof msg.text !== "string" || msg.text.length > 240) return { ok: false, type: t, reason: "progress" };
      return { ok: true, type: t };
    }
    if (t === "kyc.result") {
      if (!strOk(msg.id, 80) || typeof msg.ok !== "boolean") return { ok: false, type: t, reason: "result" };
      if (msg.reason != null && (typeof msg.reason !== "string" || msg.reason.length > 240)) return { ok: false, type: t, reason: "reason" };
      if (msg.retryAt != null && !Number.isFinite(Number(msg.retryAt))) return { ok: false, type: t, reason: "retryAt" };
      if (msg.personIdShort != null && (typeof msg.personIdShort !== "string" || msg.personIdShort.length > 32)) return { ok: false, type: t, reason: "person" };
      return { ok: true, type: t };
    }
    if (t === "intake.oath") {
      if (!Array.isArray(msg.path) || msg.path.length < 2 || msg.path.length > 16 || msg.path[0] !== "hub") return { ok: false, type: t, reason: "path" };
      if (!msg.path.every((s) => typeof s === "string" && !!s && s.length <= 80 && s.indexOf("\n") < 0 && s.indexOf("/") < 0)) return { ok: false, type: t, reason: "path" };
      if (!strOk(msg.title, 80)) return { ok: false, type: t, reason: "title" };
      if (typeof msg.description !== "string" || !msg.description.trim() || msg.description.length > 2000) return { ok: false, type: t, reason: "description" };
      const d = msg.declaration;
      if (!d || typeof d !== "object" || typeof d.original !== "boolean" || typeof d.rights !== "boolean" || typeof d.appleGuidelines !== "boolean" || typeof d.noIllegal !== "boolean") return { ok: false, type: t, reason: "declaration" };
      if (typeof d.text !== "string" || !d.text.trim() || d.text.length > 80) return { ok: false, type: t, reason: "text" };
      if (!Number.isFinite(Number(msg.ts))) return { ok: false, type: t, reason: "ts" };
      return { ok: true, type: t };
    }
    if (t === "intake.progress") {
      if (!strOk(msg.id, 80) || !strOk(msg.stage, 40) || typeof msg.text !== "string" || msg.text.length > 240) return { ok: false, type: t, reason: "progress" };
      if (msg.pct != null && !(Number.isFinite(Number(msg.pct)) && Number(msg.pct) >= 0 && Number(msg.pct) <= 100)) return { ok: false, type: t, reason: "pct" };
      if (msg.keepOnline != null && typeof msg.keepOnline !== "boolean") return { ok: false, type: t, reason: "keepOnline" };
      return { ok: true, type: t };
    }
    if (t === "intake.result") {
      if (!strOk(msg.id, 80) || typeof msg.ok !== "boolean") return { ok: false, type: t, reason: "result" };
      if (msg.reason != null && (typeof msg.reason !== "string" || msg.reason.length > 240)) return { ok: false, type: t, reason: "reason" };
      if (msg.retryAt != null && !Number.isFinite(Number(msg.retryAt))) return { ok: false, type: t, reason: "retryAt" };
      return { ok: true, type: t };
    }
    return { ok: false, reason: "type" };
  }
  function keyOk(k) { return typeof k === "string" && /^[a-z][a-z0-9_]{0,31}$/.test(k); }
  function captureReason(steps, beats) {
    if (!Array.isArray(steps) || !steps.length || steps.length > FORM_CAP.steps) return "steps";
    for (const s of steps) {
      if (!s || !STEPS[s.k]) return "step";
      if (s.say != null && (typeof s.say !== "string" || s.say.length > 240)) return "say";
      if (s.holdMs != null && !(Number.isFinite(Number(s.holdMs)) && Number(s.holdMs) >= 0 && Number(s.holdMs) <= 120000)) return "hold";
      if (s.k === "show_fingers" && !(Number.isInteger(s.n) && s.n >= 1 && s.n <= 10)) return "n";
    }
    if (beats != null) {
      if (!Array.isArray(beats) || beats.length > 64) return "beats";
      for (const b of beats) {
        if (typeof b === "number") {
          if (!Number.isFinite(b) || b < 0) return "beat";
          continue;
        }
        if (!b || typeof b !== "object") return "beat";
        if (b.step != null && !(Number.isInteger(b.step) && b.step >= 0 && b.step < steps.length)) return "beat";
        if (b.at != null && !(Number.isFinite(Number(b.at)) && Number(b.at) >= 0)) return "beat";
      }
    }
    return "";
  }
  function pathOk(path) {
    return Array.isArray(path) && path.length >= 1 && path.length <= 24 && path.every((s) => typeof s === "string" && !!s && s.length <= 80 && s.indexOf("\n") < 0 && s.indexOf("/") < 0);
  }
  function valueOk(v) {
    if (typeof v === "string") return v.length <= FORM_CAP.value;
    if (typeof v === "boolean") return true;
    if (typeof v === "number") return Number.isFinite(v);
    if (!Array.isArray(v) || v.length > 24) return false;
    for (const item of v) {
      if (typeof item === "string") { if (item.length > FORM_CAP.option) return false; continue; }
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      if (typeof item.step !== "string" || item.step.length > 40) return false;
      if (item.path != null && !(typeof item.path === "string" ? item.path.length > 0 && item.path.length <= 240 : pathOk(item.path))) return false;
      if (!Number.isFinite(Number(item.ts))) return false;
    }
    return true;
  }
  function plain(v, max, empty) {
    if (v == null || v === "") return !!empty;
    return typeof v === "string" && v.length <= max && v.indexOf("<") < 0 && v.indexOf(">") < 0;
  }
  function formIdSeg(id) {
    return String(id || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "form";
  }
  function formFileSegs(thread, id, k, n) {
    return (Array.isArray(thread) ? thread : []).concat(["forms", formIdSeg(id), String(k) + "-" + String(n)]);
  }
  function fieldScope(f) {
    if (!f || typeof f !== "object") return "both";
    if (f.type === "guided" || (f.type === "photo" && f.identity === true)) return "direct";
    if (f.scope === "direct" || f.scope === "group" || f.scope === "both") return f.scope;
    return "both";
  }
  function formFits(form, chat) {
    const msg = asMsg(form);
    if (!msg || !Array.isArray(msg.fields)) return false;
    const where = chat === "group" ? "group" : "direct";
    if (msg.chat === "direct" && where === "group") return false;
    if (msg.chat === "group" && where === "direct") return false;
    for (const f of msg.fields) {
      const s = fieldScope(f);
      if (where === "group" && s === "direct") return false;
      if (where === "direct" && s === "group") return false;
    }
    return true;
  }
  function validateForm(msg) {
    const t = "form";
    if (msg.v !== 3) return { ok: false, type: t, reason: "v" };
    if (!strOk(msg.id, 80)) return { ok: false, type: t, reason: "id" };
    if (!strOk(msg.title, FORM_CAP.title) || !plain(msg.title, FORM_CAP.title)) return { ok: false, type: t, reason: "title" };
    if (msg.intro != null && !plain(msg.intro, FORM_CAP.intro, true)) return { ok: false, type: t, reason: "intro" };
    if (msg.chat != null && msg.chat !== "direct" && msg.chat !== "group") return { ok: false, type: t, reason: "chat" };
    if (msg.audience != null && msg.audience !== "sender" && msg.audience !== "group") return { ok: false, type: t, reason: "audience" };
    if (msg.closed != null && typeof msg.closed !== "boolean") return { ok: false, type: t, reason: "closed" };
    if (!Array.isArray(msg.fields) || !msg.fields.length || msg.fields.length > FORM_CAP.fields) return { ok: false, type: t, reason: "fields" };
    const seen = {};
    for (const f of msg.fields) {
      if (!f || !keyOk(f.k) || seen[f.k] || !FORM_TYPES[f.type] || !strOk(f.label, FORM_CAP.label) || !plain(f.label, FORM_CAP.label)) return { ok: false, type: t, reason: "field" };
      seen[f.k] = 1;
      if (f.required != null && typeof f.required !== "boolean") return { ok: false, type: t, reason: "required" };
      if (f.hint != null && !plain(f.hint, FORM_CAP.hint, true)) return { ok: false, type: t, reason: "hint" };
      if (f.identity != null && typeof f.identity !== "boolean") return { ok: false, type: t, reason: "identity" };
      if (f.scope != null && f.scope !== "direct" && f.scope !== "group" && f.scope !== "both") return { ok: false, type: t, reason: "scope" };
      if (fieldScope(f) === "direct" && f.scope && f.scope !== "direct") return { ok: false, type: t, reason: "scope" };
      if (f.type === "choice" || f.type === "multi") {
        if (!Array.isArray(f.options) || !f.options.length || f.options.length > FORM_CAP.options) return { ok: false, type: t, reason: "options" };
        if (!f.options.every((op) => plain(op, FORM_CAP.option) && !!String(op).trim())) return { ok: false, type: t, reason: "options" };
      } else if (f.options != null) return { ok: false, type: t, reason: "options" };
      if (f.type === "guided") {
        const why = captureReason(f.steps, f.beats);
        if (why) return { ok: false, type: t, reason: why };
        if (f.nonce != null && (typeof f.nonce !== "string" || f.nonce.length > 32)) return { ok: false, type: t, reason: "nonce" };
      }
    }
    if (msg.chat === "group" && msg.fields.some((f) => fieldScope(f) === "direct")) return { ok: false, type: t, reason: "scope" };
    if (msg.consent != null) {
      if (!msg.consent || !plain(msg.consent.text, FORM_CAP.consent) || !String(msg.consent.text || "").trim() || msg.consent.required !== true) return { ok: false, type: t, reason: "consent" };
    }
    if (msg.submitLabel != null && !plain(msg.submitLabel, 40, true)) return { ok: false, type: t, reason: "submitLabel" };
    if (msg.expires != null && !Number.isFinite(Number(msg.expires))) return { ok: false, type: t, reason: "expires" };
    if (JSON.stringify(msg).length > 24000) return { ok: false, type: t, reason: "size" };
    return { ok: true, type: t };
  }
  function validateNotice(msg) {
    const t = msg.wt;
    if (msg.v !== 3) return { ok: false, type: t, reason: "v" };
    if (!strOk(msg.id, 80)) return { ok: false, type: t, reason: "id" };
    if (!Number.isFinite(Number(msg.ts))) return { ok: false, type: t, reason: "ts" };
    if (t === "form.progress" && msg.phase !== "opened") return { ok: false, type: t, reason: "phase" };
    return { ok: true, type: t };
  }
  function validateReply(msg) {
    const t = "form.reply";
    if (msg.v !== 3) return { ok: false, type: t, reason: "v" };
    if (!strOk(msg.id, 80)) return { ok: false, type: t, reason: "id" };
    if (!msg.values || typeof msg.values !== "object" || Array.isArray(msg.values)) return { ok: false, type: t, reason: "values" };
    const keys = Object.keys(msg.values);
    if (keys.length > 16) return { ok: false, type: t, reason: "values" };
    for (const k of keys) {
      if (!keyOk(k) || !valueOk(msg.values[k])) return { ok: false, type: t, reason: "value" };
    }
    if (!Array.isArray(msg.files) || msg.files.length > FORM_CAP.attachments) return { ok: false, type: t, reason: "files" };
    for (const a of msg.files) {
      if (!a || !keyOk(a.k) || !pathOk(a.path)) return { ok: false, type: t, reason: "file" };
      if (!FORM_MIME[String(a.mime || "").toLowerCase()]) return { ok: false, type: t, reason: "mime" };
      const size = Number(a.size);
      if (!Number.isFinite(size) || size < 0 || size > FORM_CAP.file) return { ok: false, type: t, reason: "size" };
      if (typeof a.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(a.sha256)) return { ok: false, type: t, reason: "sha256" };
    }
    if (msg.consentAt != null && !Number.isFinite(Number(msg.consentAt))) return { ok: false, type: t, reason: "consentAt" };
    if (!Number.isFinite(Number(msg.ts))) return { ok: false, type: t, reason: "ts" };
    return { ok: true, type: t };
  }
  function validateMenu(msg) {
    const t = "menu";
    if (!Array.isArray(msg.items) || !msg.items.length || msg.items.length > 8) return { ok: false, type: t, reason: "items" };
    for (const it of msg.items) {
      if (!it || !strOk(it.label, 80) || !plain(it.label, 80)) return { ok: false, type: t, reason: "item" };
      const hasSend = it.send != null && it.send !== "";
      const hasForm = it.form != null;
      if (hasSend === hasForm) return { ok: false, type: t, reason: "item" };
      if (hasSend) {
        if (typeof it.send === "string") {
          if (it.send.length > 4000) return { ok: false, type: t, reason: "send" };
        } else if (!it.send || typeof it.send !== "object" || Array.isArray(it.send) || JSON.stringify(it.send).length > 8000) {
          return { ok: false, type: t, reason: "send" };
        }
      }
      if (hasForm) {
        const form = it.form;
        if (!form || form.wt !== "form" || form.v !== 3) return { ok: false, type: t, reason: "form" };
        const why = validateForm(form);
        if (!why.ok) return { ok: false, type: t, reason: why.reason || "form" };
      }
    }
    if (JSON.stringify(msg).length > 24000) return { ok: false, type: t, reason: "size" };
    return { ok: true, type: t };
  }
  function menuGate(wt, senderPub, opts) {
    const msg = asMsg(wt);
    const valid = validate(msg);
    if (!msg || msg.wt !== "menu") return { render: false, collapsed: false, reason: "type", valid: valid };
    if (!valid.ok) return { render: false, collapsed: false, invalid: true, reason: valid.reason, valid: valid, wt: msg };
    const o = opts || {};
    const pub = String(senderPub || "").toLowerCase();
    const me = String(o.me || "").toLowerCase();
    if (o.self || (me && pub === me)) return { render: true, collapsed: false, warn: "", role: "sender", valid: valid, wt: msg };
    if (!o.contact) return { render: false, collapsed: true, warn: "stranger", valid: valid, wt: msg };
    const now = Number(o.now) || 0;
    let hits = menuSeen.get(pub) || [];
    hits = hits.filter((h) => now - h.at < FORM_CAP.rateMs);
    const id = "menu:" + String(msg.title || msg.items.map((it) => it.label).join("|")).slice(0, 80);
    const known = hits.find((h) => h.id === id);
    if (!known && hits.length >= FORM_CAP.rate) {
      menuSeen.set(pub, hits);
      return { render: false, collapsed: true, warn: "rate", valid: valid, wt: msg };
    }
    if (!known) hits.push({ id: id, at: now });
    menuSeen.set(pub, hits);
    return { render: true, collapsed: false, warn: "", valid: valid, wt: msg };
  }
  // A form from me is never a stranger card. Only a sender who is not me and not a contact stays collapsed.
  function formGate(wt, senderPub, opts) {
    const msg = asMsg(wt);
    const valid = validate(msg);
    if (!msg || msg.wt !== "form") return { render: false, collapsed: false, reason: "type", valid: valid };
    if (!valid.ok) return { render: false, collapsed: false, invalid: true, reason: valid.reason, valid: valid, wt: msg };
    const o = opts || {};
    const pub = String(senderPub || "").toLowerCase();
    const me = String(o.me || "").toLowerCase();
    if (o.self || (me && pub === me)) return { render: true, collapsed: false, warn: "", role: "sender", valid: valid, wt: msg };
    if (!o.contact) return { render: false, collapsed: true, warn: "stranger", valid: valid, wt: msg };
    const now = Number(o.now) || 0;
    let hits = formSeen.get(pub) || [];
    hits = hits.filter((h) => now - h.at < FORM_CAP.rateMs);
    const known = hits.find((h) => h.id === msg.id);
    if (!known && hits.length >= FORM_CAP.rate) {
      formSeen.set(pub, hits);
      return { render: false, collapsed: true, warn: "rate", valid: valid, wt: msg };
    }
    if (!known) hits.push({ id: msg.id, at: now });
    formSeen.set(pub, hits);
    return { render: true, collapsed: false, warn: "", valid: valid, wt: msg };
  }
  // Desk cards are not reserved for the official marker. Any direct sender with a real pub can show one.
  function accept(wt, senderPub, _extra) {
    const msg = asMsg(wt);
    const label = preview(msg || "");
    if (!msg || !label) return { render: false, preview: "" };
    const fromDesk = !!RENDER[msg.wt];
    const pub = String(senderPub || "").toLowerCase();
    const from = /^[0-9a-f]{64}$/.test(pub);
    void _extra;
    const valid = validate(msg);
    return {
      render: !!(from && fromDesk && valid.ok),
      invalid: !!(from && fromDesk && !valid.ok),
      ignore: !!(fromDesk && !from),
      preview: label,
      valid: valid,
      wt: msg,
    };
  }
  function track(people, events) {
    const rows = (people || []).map((p) => {
      const who = String(p.pub || "").toLowerCase();
      const mine = (events || []).filter((e) => String(e.pub || "").toLowerCase() === who);
      const sub = mine.filter((e) => e.phase === "submitted").sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
      const opened = mine.filter((e) => e.phase === "opened" || e.phase === "submitted").sort((a, b) => (a.ts || 0) - (b.ts || 0))[0];
      const phase = sub ? "submitted" : opened ? "opened" : "sent";
      return { pub: who, tid: p.tid || p.traceid || "", phase: phase, ts: (sub || opened || {}).ts || 0, reply: sub && sub.reply || null };
    });
    return {
      sent: rows.length,
      opened: rows.filter((r) => r.phase !== "sent").length,
      submitted: rows.filter((r) => r.phase === "submitted").length,
      rows: rows,
    };
  }
  function choiceSummary(form, replies) {
    const out = [];
    for (const f of (form && form.fields) || []) {
      if (f.type !== "choice" && f.type !== "multi") continue;
      const counts = {};
      for (const op of f.options || []) counts[String(op)] = 0;
      for (const r of replies || []) {
        const v = r && r.values && r.values[f.k];
        const list = f.type === "multi" ? (Array.isArray(v) ? v : []) : (v == null || v === "" ? [] : [v]);
        for (const item of list) counts[String(item)] = (counts[String(item)] || 0) + 1;
      }
      out.push({ k: f.k, label: f.label || f.k, counts: counts });
    }
    return out;
  }
  function csvCell(s) {
    const t = String(s == null ? "" : s);
    let i = 0;
    let quote = false;
    let out = "";
    for (; i < t.length; i++) {
      const c = t.charAt(i);
      if (c === '"') { quote = true; out += '""'; }
      else { if (c === "," || c === "\n") quote = true; out += c; }
    }
    return quote ? '"' + out + '"' : out;
  }
  function csv(form, rows) {
    const fields = (form && form.fields) || [];
    const lines = [[ "person" ].concat(fields.map((f) => f.label || f.k)).map(csvCell).join(",")];
    for (const row of rows || []) {
      const vals = (row.reply && row.reply.values) || row.values || {};
      const cells = [row.tid || row.pub || ""].concat(fields.map((f) => {
        const v = vals[f.k];
        if (Array.isArray(v)) return v.map((x) => (x && x.step) || x).join("; ");
        if (v === true) return "yes";
        if (v === false) return "no";
        return v == null ? "" : String(v);
      }));
      lines.push(cells.map(csvCell).join(","));
    }
    return lines.join("\n");
  }
  function templates() {
    return [
      {
        id: "rsvp", title: "RSVP", intro: "Can you come?",
        fields: [
          { k: "name", type: "text", label: "Name", required: true },
          { k: "coming", type: "choice", label: "Can you come?", required: true, options: ["Yes", "No", "Maybe"] },
          { k: "note", type: "long", label: "Note" },
        ],
      },
      {
        id: "survey", title: "Survey", intro: "A few questions. Nothing is sent until you submit.",
        fields: [
          { k: "one", type: "choice", label: "Pick one", required: true, options: ["A", "B", "C"] },
          { k: "many", type: "multi", label: "Pick any", options: ["Red", "Blue"] },
          { k: "why", type: "long", label: "Why" },
        ],
      },
      {
        id: "consent", title: "Consent", intro: "Read this before you continue. You can stop before you submit.",
        chat: "direct",
        fields: [
          { k: "name", type: "text", label: "Full name", required: true },
          { k: "doc", type: "photo", label: "Photo of your identity document", required: true, identity: true, scope: "direct" },
          { k: "agree", type: "check", label: "I have read this and I agree", required: true },
        ],
        consent: { text: "What we collect: your name and a photo of your identity document. Who receives it: only the person who sent this form. How to withdraw: ask them before you submit, or tell them afterwards.", required: true },
      },
    ];
  }
  return {
    parse: parse, preview: preview, validate: validate, accept: accept,
    formGate: formGate, menuGate: menuGate, formFileSegs: formFileSegs, formFits: formFits, fieldScope: fieldScope,
    track: track, choiceSummary: choiceSummary, csv: csv, templates: templates,
    FORM_MIME: FORM_MIME, FORM_CAP: FORM_CAP,
  };
}
function __wt_actions() {
  const BUILTINS = [
    { id: "media", label: "Album", icon: "🖼", scope: "both" },
    { id: "camera", label: "Camera", icon: "📷", scope: "both" },
    { id: "file", label: "File", icon: "📁", scope: "both" },
    { id: "loc", label: "Location", icon: "📍", scope: "both" },
    { id: "card", label: "Contact card", icon: "👤", scope: "both" },
    { id: "share", label: "Share screen", icon: "🖥", scope: "direct" },
    { id: "help", label: "Remote help", icon: "🤝", scope: "direct" },
    { id: "form", label: "Form", icon: "☰", scope: "both" },
  ];
  const RESERVED = { media: 1, album: 1, camera: 1, file: 1, loc: 1, location: 1, card: 1, form: 1, share: 1, help: 1 };
  function idOk(id) { return typeof id === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(id); }
  function scopeOk(s) { return s === "direct" || s === "group" || s === "both"; }
  function fits(scope, chat) { return scope === "both" || scope === chat; }
  function pathOk(p) {
    return Array.isArray(p) && p.length >= 2 && p.length <= 8 && p[0] === "hub" && p.every((s) => typeof s === "string" && !!s && s.length <= 80 && s.indexOf("/") < 0 && s.indexOf("\n") < 0);
  }
  function clean(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "shape" };
    const id = String(raw.id || "");
    if (!idOk(id)) return { ok: false, reason: "id" };
    if (RESERVED[id]) return { ok: false, reason: "reserved" };
    const scope = raw.scope || "both";
    if (!scopeOk(scope)) return { ok: false, reason: "scope" };
    const label = String(raw.label || "").trim();
    if (!label || label.length > 40 || label.indexOf("<") >= 0 || label.indexOf(">") >= 0) return { ok: false, reason: "label" };
    const icon = String(raw.icon || "✦").slice(0, 8);
    const open = raw.open && typeof raw.open === "object" ? raw.open : null;
    const path = open && (Array.isArray(open.path) ? open.path : open.app);
    if (!pathOk(path)) return { ok: false, reason: "open" };
    const cmd = open.cmd != null ? String(open.cmd).slice(0, 40) : "";
    if (cmd.indexOf("<") >= 0) return { ok: false, reason: "cmd" };
    return { ok: true, action: { id: id, label: label, icon: icon, scope: scope, open: { path: path.slice(), cmd: cmd } } };
  }
  function acceptManifest(meta, trust) {
    if (!trust || !trust.signed || !trust.installed) return { ok: false, reason: "untrusted" };
    return clean(meta && meta.chatAction);
  }
  function acceptCall(spec, trust) {
    if (!trust || !trust.installed || (!trust.signed && !trust.consent)) return { ok: false, reason: trust && trust.installed ? "consent" : "untrusted" };
    const got = clean(spec && (spec.chatAction || spec));
    if (!got.ok) return got;
    const app = trust.app || [];
    if (app.length && got.action.open.path.join("/") !== app.join("/")) return { ok: false, reason: "app" };
    return got;
  }
  function visible(list, chat) {
    const where = chat === "group" ? "group" : "direct";
    const out = [];
    for (const a of list || []) {
      if (!a || !fits(a.scope || "both", where)) continue;
      out.push(a);
    }
    return out;
  }
  function merge(base, extra) {
    const seen = {};
    const out = [];
    for (const a of base || []) {
      if (!a || seen[a.id]) continue;
      seen[a.id] = 1;
      out.push(a);
    }
    for (const a of extra || []) {
      if (!a || seen[a.id] || RESERVED[a.id]) continue;
      seen[a.id] = 1;
      out.push(a);
    }
    return out;
  }
  function builtins() {
    return BUILTINS.map((a) => Object.assign({}, a));
  }
  return { builtins: builtins, acceptManifest: acceptManifest, acceptCall: acceptCall, visible: visible, merge: merge, fits: fits, RESERVED: RESERVED };
}
function __wt_zoom() {
  const MIN = 1;
  const MAX = 4;
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function dist(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function pinch(scale, d0, d1) {
    if (!(d0 > 0) || !(d1 > 0)) return clamp(scale, MIN, MAX);
    return clamp(scale * (d1 / d0), MIN, MAX);
  }
  function wheel(scale, deltaY) {
    const factor = deltaY < 0 ? 1.12 : 1 / 1.12;
    return clamp(scale * factor, MIN, MAX);
  }
  function doubleTap(scale) { return scale > 1.05 ? MIN : 2; }
  function pan(x, y, dx, dy, scale, viewW, viewH, imgW, imgH) {
    const w = imgW * scale;
    const h = imgH * scale;
    const maxX = Math.max(0, (w - viewW) / 2);
    const maxY = Math.max(0, (h - viewH) / 2);
    return { x: clamp(x + dx, -maxX, maxX), y: clamp(y + dy, -maxY, maxY), maxX: maxX, maxY: maxY };
  }
  function gesture(dx, dy, scale) {
    if (scale > 1.05) return "pan";
    if (dy > 72 && dy > Math.abs(dx) * 1.2) return "close";
    if (dx <= -48 && Math.abs(dx) > Math.abs(dy) * 1.15) return "next";
    if (dx >= 48 && Math.abs(dx) > Math.abs(dy) * 1.15) return "prev";
    return "";
  }
  return { MIN: MIN, MAX: MAX, clamp: clamp, dist: dist, pinch: pinch, wheel: wheel, doubleTap: doubleTap, pan: pan, gesture: gesture };
}
function __wt_recv() {
  const WAIT_MS = 15000;
  const WOKE_MS = 2 * 60 * 1000;
  function placeholder(spec) {
    if (!spec || !spec.empty || spec.done) return "";
    const now = Number(spec.now);
    const started = Number(spec.started);
    if (Number.isFinite(started) && Number.isFinite(now) && now - started >= WAIT_MS) return "";
    if (spec.launch) return "receiving";
    const woke = Number(spec.wokeAt);
    if (Number.isFinite(woke) && woke > 0 && Number.isFinite(now) && now >= woke && now - woke <= WOKE_MS) return "receiving";
    return "";
  }
  return { WAIT_MS: WAIT_MS, WOKE_MS: WOKE_MS, placeholder: placeholder };
}
function __wt_requests() {
  const TWO_WAY = { friend: 1, family: 1, chat: 1 };
  function split(incoming, mineByPub, followTags) {
    const follow = new Set(followTags || ["follow", "hub"]);
    const byPub = new Map();
    const fans = new Map();
    for (const t of incoming || []) {
      if (!t || !t.pub) continue;
      const into = follow.has(t.tag) ? fans : t.mutual ? null : byPub;
      if (!into) continue;
      const row = into.get(t.pub) || { pub: t.pub, tid: t.traceid || t.tid || "", tags: [], ts: t.ts || 0 };
      row.tags.push(t.tag);
      if ((t.ts || 0) > row.ts) row.ts = t.ts || 0;
      if (t.traceid || t.tid) row.tid = t.traceid || t.tid;
      into.set(t.pub, row);
    }
    const mine = mineByPub || {};
    for (const pub of [...byPub.keys()]) {
      const row = byPub.get(pub);
      const have = (mine[pub] || []).some((tag) => !!tag);
      const two = row.tags.filter((tag) => TWO_WAY[tag]);
      if (have && !two.length) {
        byPub.delete(pub);
        continue;
      }
      if (have) row.tags = two.slice();
      fans.delete(pub);
    }
    return { requests: [...byPub.values()], followers: [...fans.values()] };
  }
  return { split: split, TWO_WAY: TWO_WAY };
}
function __wt_notify() {
  const HIDDEN = { "form.progress": 1, "form.close": 1, "form.remind": 1 };
  function phase(wt, priorPos) {
    if (wt && HIDDEN[wt.wt]) return "skip";
    if (!wt || wt.wt !== "live") return "show";
    const lat = Number(wt.lat), lng = Number(wt.lng);
    const hasPos = Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
    if (!hasPos) return "skip";
    return priorPos > 0 ? "skip" : "start";
  }
  return { phase: phase, HIDDEN: HIDDEN };
}
const desk = __wt_desk();
const actions = __wt_actions();
const reqMath = __wt_requests();
const notifyMath = __wt_notify();
const runtimeActions = [];
const recvMath = __wt_recv();
const wokeAt = new Map();
const reaching = new Set();
let launchCatch = null;
let recvWait = null;
function statePath() { return kernel.appStatePath("worldtalk"); }
const TID_CAP = zhLabel(
  "Your address on EUS, like an email — friends find you by it. It is not your name; you can hold several.",
  "你在 EUS 的位址，像電郵一樣，朋友靠它找到你。它不是你的名字，你可以有多個。",
  "你在 EUS 的地址，像邮箱一样，朋友靠它找到你。它不是你的名字，你可以有多个。");
const ME_LABEL = zhLabel("Me", "我", "我");
const ME_SEED_TEXT = zhLabel("User started using WorldTalk.", "用戶開始使用WorldTalk。", "用户开始使用WorldTalk。");

const SUPPORT_EMAIL = "fongka2@hotmail.com";

async function readState() {
  const j = await kernel.db.resolveJSON(statePath()).catch(() => null);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.assign({}, v) : {});
  const fav = j && j.favorites;
  return {
    read: obj(j && j.read),
    blocked: obj(j && j.blocked),
    remarks: obj(j && j.remarks),
    dismissed: obj(j && j.dismissed),
    hiddenMsgs: obj(j && j.hiddenMsgs),
    favorites: Array.isArray(fav) ? fav.slice(-500) : [],
    pinned: obj(j && j.pinned),
    muted: obj(j && j.muted),
    clearedAt: obj(j && j.clearedAt),
    drafts: obj(j && j.drafts),
    readReceipts: !(j && j.readReceipts === false),
    groups: obj(j && j.groups),
    seededMe: !!(j && j.seededMe),
    remoteSeen: obj(j && j.remoteSeen),
  };
}
async function writeState(partial) {
  const st = await readState();
  const next = {
    read: partial.read !== undefined ? partial.read : st.read,
    blocked: partial.blocked !== undefined ? partial.blocked : st.blocked,
    remarks: partial.remarks !== undefined ? partial.remarks : st.remarks,
    dismissed: partial.dismissed !== undefined ? partial.dismissed : st.dismissed,
    hiddenMsgs: partial.hiddenMsgs !== undefined ? partial.hiddenMsgs : st.hiddenMsgs,
    favorites: partial.favorites !== undefined ? partial.favorites : st.favorites,
    pinned: partial.pinned !== undefined ? partial.pinned : st.pinned,
    muted: partial.muted !== undefined ? partial.muted : st.muted,
    clearedAt: partial.clearedAt !== undefined ? partial.clearedAt : st.clearedAt,
    drafts: partial.drafts !== undefined ? partial.drafts : st.drafts,
    readReceipts: partial.readReceipts !== undefined ? partial.readReceipts : st.readReceipts,
    groups: partial.groups !== undefined ? partial.groups : st.groups,
    seededMe: partial.seededMe !== undefined ? partial.seededMe : st.seededMe,
    remoteSeen: partial.remoteSeen !== undefined ? partial.remoteSeen : st.remoteSeen,
  };
  await kernel.db.writeJSON(statePath(), next);
  return next;
}

function peopleTags(tags) { return (tags || []).filter((t) => !LT.isThreadTag(t)); }
function isGroupTag(t) { return String(t || "").startsWith("g-"); }
function isContactRow(p) {
  const t = peopleTags(p.tags || []);
  if (!t.some((x) => x === "friend" || x === "chat")) return false;
  return true;
}
const socialCache = new Map(); // pub → { name, avatar }
function selfPeer() { return { traceid: kernel.id.traceid, pub: kernel.id.pubHex }; }
function isSelf(peer) { return !!peer && peer.pub === kernel.id.pubHex; }
function officialBadge(pub) {
  const f = LT.FOUNDATION;
  if (!f || String(pub || "").toLowerCase() !== String(f.pub || "").toLowerCase()) return "";
  return `<span class="wt-official">Official</span>`;
}
function displayNameSync(pub, tid) {
  const key = String(pub || "").toLowerCase();
  if (key === kernel.id.pubHex) {
    const r = stateCache && stateCache.remarks && stateCache.remarks[key];
    if (r && String(r).trim()) return String(r).trim();
    const s = socialCache.get(key);
    const base = (s && s.name) || tid || kernel.id.traceid || "?";
    return "(" + ME_LABEL + ") " + base;
  }
  const r = stateCache && stateCache.remarks && stateCache.remarks[pub];
  if (r && String(r).trim()) return String(r).trim();
  const s = socialCache.get(key);
  if (s && s.name) return s.name;
  return tid || "?";
}
/** First Chats row: notes-to-self with a one-line seed so an empty home is not blank. */
async function ensureMeSeed() {
  const st = await ensureState();
  if (st.seededMe) return;
  const me = selfPeer();
  const msgs = await loadThreadFeeds(me).catch(() => []);
  if (!msgs.length) {
    const path = await myThread(me);
    await postLive(path, ME_SEED_TEXT, me.pub).catch(() => {});
  }
  st.seededMe = true;
  stateCache = st;
  await writeState({ seededMe: true });
}
function socialPath(tid, pub) {
  return [...PATHS.PROFILE, tid || "?", String(pub || "").toLowerCase(), "social.json"];
}
async function loadSocial(tid, pub) {
  const key = String(pub || "").toLowerCase();
  if (!key || !PUB_RE.test(key)) return null;
  if (socialCache.has(key)) return socialCache.get(key);
  const j = await kernel.db.resolveJSON(socialPath(tid, key)).catch(() => null);
  const row = j && typeof j === "object"
    ? { name: String(j.name || "").trim().slice(0, 80), avatar: j.avatar || null, about: String(j.about || "").trim().slice(0, 140) }
    : { name: "", avatar: null, about: "" };
  socialCache.set(key, row);
  return row;
}
async function saveMySocial(patch) {
  const path = socialPath(kernel.id.traceid, kernel.id.pubHex);
  const cur = (await kernel.db.resolveJSON(path).catch(() => null)) || {};
  const next = Object.assign({}, cur, patch || {}, { ts: Date.now() });
  if (next.name != null) next.name = String(next.name).trim().slice(0, 80);
  await kernel.db.writeJSON(path, next);
  socialCache.set(kernel.id.pubHex, { name: next.name || "", avatar: next.avatar || null, about: next.about || "" });
  return next;
}
function sectionLetterName(name) {
  const t = String(name || "").trim();
  if (!t) return "#";
  const c = t[0].toUpperCase();
  if (/[A-Z]/.test(c)) return c;
  if (/[\u4e00-\u9fff]/.test(t[0])) return "#";
  return "#";
}
function incomingTagSig(tags) { return peopleTags(tags).slice().sort().join(","); }
function isIncomingDismissed(st, pub, tags) {
  const d = st.dismissed && st.dismissed[pub];
  if (!d) return false;
  return d.sig === incomingTagSig(tags);
}
const FOLLOW_TAGS = new Set(LT.FOLLOW_TAGS || ["follow", "hub"]);
async function acceptFriend(tid, pub) {
  await kernel.call("people.link", [tid, pub, "friend"]);
  await ensureChatLaws({ traceid: tid, pub: String(pub || "").toLowerCase() });
  await greetAccepted(tid, pub);
}
const ACCEPT_TEXT = zhLabel("I've accepted your friend request. Now let's chat!", "我已通過你的朋友驗證請求，現在我們可以開始聊天了。", "我通过了你的朋友验证请求，现在我们可以开始聊天了。");
/** Both sides see the chat open the moment a request is accepted. */
async function greetAccepted(tid, pub) {
  const peer = { traceid: tid, pub: String(pub || "").toLowerCase() };
  if (!tid || !PUB_RE.test(peer.pub) || peer.pub === kernel.id.pubHex) return;
  await postLive(await myThread(peer), ACCEPT_TEXT, peer.pub, { retry: true }).catch(() => {});
  stateCache = null;
}
function dotLegend(dot) {
  const c = dot && dot.color;
  if (c === "green") return "Direct · public";
  if (c === "blue") return "Relay";
  if (c === "yellow") return "Restricted · " + (dot.reach || "bridge");
  return "Offline";
}
function xferDirLabel(dir) {
  if (dir === "S") return "Send only";
  if (dir === "R") return "Receive only";
  if (dir === "E") return "Exchange";
  return String(dir || "?");
}
async function tagsOfPeer(pub) {
  return peopleTags(await kernel.call("people.tagsOf", pub).catch(() => []));
}
/** An empty list makes EUS revoke the whole relation; only Delete contact may do that. */
async function setPeerTags(tid, pub, tags) {
  const list = peopleTags(tags);
  if (!list.length) list.push("chat");
  await kernel.call("people.set", [tid, pub, list]);
  stateCache = null;
}

function randomGid() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
function groupTagOf(gid) { return "g-" + gid; }
function groupRoot(member, gid) {
  return [...PATHS.PROFILE, member.traceid || member.tid, String(member.pub || "").toLowerCase(), "groups", gid];
}
function normMember(m) {
  return { tid: m.tid || m.traceid || "", pub: String(m.pub || "").toLowerCase() };
}
function memberKey(m) { return normMember(m).pub; }
// Chat and group paths would otherwise inherit profile's daily clock, so a missed live push
// could wait a day for Port. Both sides advertise the same short law; the slower side still
// sets the meeting clock, so a peer that does not run WorldTalk is never sped up.
const LIVE_LAW_FREQ = 15;
function groupLawTag(gid) { return "E:" + LIVE_LAW_FREQ + ":D:O:" + groupTagOf(gid); }
function chatLawTag(pub) { return "E:" + LIVE_LAW_FREQ + ":D:O:" + LT.threadTag(pub); }
/** Every law write re-announces my stance to all peers, so only write what actually changes. */
async function ensurePathLaw(path, raw) {
  const scope = await kernel.trust.pathTagsFor(path).catch(() => null);
  const tags = scope && !scope.cut && scope.at === path.join("\n") ? scope.tags || [] : [];
  if (tags.length === 1 && tags[0].raw === raw) return false;
  await kernel.trust.setPathTags(path, [raw]);
  return true;
}
async function ensureChatLaws(peer) {
  if (!peer || !PUB_RE.test(peer.pub || "") || !peer.traceid || peer.pub === kernel.id.pubHex) return;
  const raw = chatLawTag(peer.pub);
  await ensurePathLaw(await myThread(peer), raw).catch(() => {});
  await ensurePathLaw(theirThread(peer), raw).catch(() => {});
}
async function ensureAllChatLaws() {
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  for (const p of dir.people || []) {
    if (!isContactRow(p) || isBlocked(p.pub)) continue;
    const peer = peerOf(p);
    await ensureChatLaws(peer);
    // Older builds pinned a standing need on both chat paths; Port re-pulls the covering
    // profile root on every visit while one exists. The chat laws make it unnecessary.
    await kernel.call("net.clearNeed", [await myThread(peer)]).catch(() => {});
    await kernel.call("net.clearNeed", [theirThread(peer)]).catch(() => {});
  }
}
/** One-shot "pull now": a need left standing makes every later visit re-pull its whole root. */
async function pullNow(path) {
  await kernel.call("net.need", [path]).catch(() => {});
  await kernel.call("net.clearNeed", [path]).catch(() => {});
}
function noteWoke(pub) {
  const p = String(pub || "").toLowerCase();
  if (!PUB_RE.test(p) || p === kernel.id.pubHex || reaching.has(p)) return;
  wokeAt.set(p, Date.now());
}
function threadKey(peer, gid) { return gid ? "g:" + gid : (peer && peer.pub) || ""; }
function isLaunchThread(peer, gid) {
  if (!launchCatch) return false;
  if (gid) return launchCatch.kind === "group" && launchCatch.id === gid;
  return launchCatch.kind === "chat" && peer && launchCatch.id === peer.pub;
}
function threadWokeAt(peer, gid) {
  if (peer && peer.pub) return wokeAt.get(peer.pub) || 0;
  const g = gid && stateCache && stateCache.groups && stateCache.groups[gid];
  let best = 0;
  for (const m of (g && g.members) || []) {
    const t = wokeAt.get(normMember(m).pub) || 0;
    if (t > best) best = t;
  }
  return best;
}
function recvSpec(peer, gid) {
  const key = threadKey(peer, gid);
  const wait = recvWait && recvWait.key === key ? recvWait : null;
  const woke = threadWokeAt(peer, gid);
  return {
    empty: true,
    launch: isLaunchThread(peer, gid) && !(wait && wait.done),
    wokeAt: wait && wait.done && woke <= wait.started ? 0 : woke,
    now: Date.now(),
    started: wait && !wait.done ? wait.started : Date.now(),
    done: false,
  };
}
function receivingHtml() {
  return `<div class="wt-empty wt-recv" data-recv="1"><i class="wt-spin" aria-hidden="true"></i><div>${esc(zhLabel("Receiving messages…", "正在接收訊息…", "正在接收消息…"))}</div></div>`;
}
function emptyThreadHtml(peer, gid) {
  if (recvMath.placeholder(recvSpec(peer, gid)) === "receiving") return receivingHtml();
  return `<div class="wt-empty">No messages yet.</div>`;
}
// A push open paints before the waking message is on disk. Reach first, then pull, and keep the row until that settles or 15s.
async function catchUpThread(peer, gid) {
  const key = threadKey(peer, gid);
  if (!key || (recvWait && recvWait.key === key && !recvWait.done)) return;
  const started = Date.now();
  const deadline = started + recvMath.WAIT_MS;
  recvWait = { key, started, done: false };
  const still = () => container.isConnected && screen === "thread" && (gid ? curGid === gid : !!(cur && peer && cur.pub === peer.pub));
  const work = (async () => {
    if (peer && peer.pub && peer.pub !== kernel.id.pubHex) {
      if (!peer.traceid && kernel.trust && kernel.trust.peerInfo) {
        const info = await kernel.trust.peerInfo(peer.pub).catch(() => null);
        if (info && info.traceid) peer.traceid = info.traceid;
      }
      reaching.add(peer.pub);
      try { if (typeof kernel.reach === "function") await kernel.reach(peer.pub, peer.traceid || "", 8000); } catch (e) {}
      reaching.delete(peer.pub);
      if (peer.traceid) await pullNow(theirThread(peer));
      await pullNow(await myThread(peer));
    }
    if (gid) {
      const st = await ensureState();
      const members = (st.groups && st.groups[gid] && st.groups[gid].members) || [];
      for (const m of members) {
        const nm = normMember(m);
        if (!nm.pub || nm.pub === kernel.id.pubHex) continue;
        reaching.add(nm.pub);
        try { if (typeof kernel.reach === "function") await kernel.reach(nm.pub, nm.tid, 8000); } catch (e) {}
        reaching.delete(nm.pub);
        await pullNow(groupRoot(nm, gid));
      }
      await pullNow(groupRoot({ tid: kernel.id.traceid, pub: kernel.id.pubHex }, gid));
    }
  })();
  await Promise.race([
    work,
    new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now()))),
  ]);
  while (Date.now() < deadline && still()) {
    const msgs = gid ? await loadGroupThreadFeeds(gid).catch(() => []) : await loadThreadFeeds(peer).catch(() => []);
    if (msgs.length) break;
    const left = deadline - Date.now();
    if (left <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(400, left)));
  }
  if (!recvWait || recvWait.key !== key || recvWait.started !== started) return;
  if (!still() && Date.now() < deadline) { recvWait = null; return; }
  recvWait.done = true;
  if (launchCatch && ((peer && launchCatch.kind === "chat" && launchCatch.id === peer.pub) || (gid && launchCatch.kind === "group" && launchCatch.id === gid))) launchCatch = null;
  if ($("wt-msgs") && screen === "thread" && (gid ? curGid === gid : cur && peer && cur.pub === peer.pub)) await paintThreadBody();
}
/**
 * kernel.post pushes once; delivered only means a session object existed. Re-send the same
 * signed claim on a short schedule so a reconnecting peer still gets it live (merge is idempotent).
 */
const LIVE_RETRY_MS = [3000, 10000, 30000, 60000];
function retryLivePush(fullPath, members) {
  const targets = (members || []).map(normMember).filter((m) => PUB_RE.test(m.pub) && m.pub !== kernel.id.pubHex);
  if (!targets.length) return;
  LIVE_RETRY_MS.forEach((ms) => setTimeout(async () => {
    if (!container.isConnected) return;
    for (const m of targets) await kernel.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).catch(() => {});
  }, ms));
}
/** path is my 1:1 thread (…/to/<tid>/<pub>), so the peer's tid is its second-to-last segment. */
async function postLive(path, text, pub, opts) {
  const target = pub === kernel.id.pubHex ? null : { pub, tid: path[path.length - 1] === pub ? path[path.length - 2] : "" };
  const r = await kernel.post(path, text, target);
  const fullPath = [...path, r.msgId];
  // Port delivers every message on its chat-law clock; only flow-gating ones (invites) also
  // re-push live, so a member who reconnects can join without waiting for the next pull.
  if (opts && opts.retry && target) retryLivePush(fullPath, [target]);
  return r;
}
async function readGroupMeta(owner, gid) {
  return kernel.db.resolveJSON([...groupRoot(normMember(owner), gid), "meta"]).catch(() => null);
}
async function postGroupLive(path, text, members, opts) {
  const r = await kernel.post(path, text, null);
  const fullPath = [...path, r.msgId];
  const myPub = kernel.id.pubHex;
  for (const m of (members || []).map(normMember)) {
    if (!m.pub || m.pub === myPub) continue;
    kernel.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).catch(() => {});
  }
  if (opts && opts.retry) retryLivePush(fullPath, members);
  return r;
}
async function linkGroupTag(m, G) {
  if ((await tagsOfPeer(m.pub)).includes(G)) return;
  await kernel.call("people.link", [m.tid, m.pub, G]).catch(() => {});
}
async function joinGroupMeta(meta) {
  const gid = String(meta.gid || "");
  if (!gid) throw new Error("bad group meta");
  const G = groupTagOf(gid);
  const members = (meta.members || []).map(normMember);
  const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
  for (const m of members) {
    if (m.pub === me.pub) continue;
    await linkGroupTag(m, G);
  }
  for (const m of members) {
    await ensurePathLaw(groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
  }
  const st = await ensureState();
  st.groups[gid] = {
    name: String(meta.name || "Group"),
    owner: normMember(meta.owner || {}),
    members,
    joinedAt: st.groups[gid] && st.groups[gid].joinedAt ? st.groups[gid].joinedAt : Date.now(),
  };
  stateCache = st;
  await writeState({ groups: st.groups });
  stateCache = null;
}
async function reconcileGroupFromOwner(gid) {
  const st = await ensureState();
  const local = st.groups[gid];
  if (!local || !local.owner || !local.owner.pub) return;
  const meta = await readGroupMeta(local.owner, gid);
  if (!meta || !meta.members) return;
  const G = groupTagOf(gid);
  const oldMap = new Map((local.members || []).map((m) => [memberKey(m), normMember(m)]));
  const newMembers = (meta.members || []).map(normMember);
  const newMap = new Map(newMembers.map((m) => [memberKey(m), m]));
  for (const m of newMembers) {
    if (m.pub === kernel.id.pubHex) continue;
    if (!oldMap.has(m.pub)) await linkGroupTag(m, G);
    await ensurePathLaw(groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
  }
  for (const m of local.members || []) {
    if (!newMap.has(m.pub) && m.pub !== kernel.id.pubHex) {
      const tags = peopleTags(await kernel.call("people.tagsOf", m.pub).catch(() => []));
      const rest = tags.filter((t) => t !== G);
      if (rest.length) await kernel.call("people.set", [m.tid, m.pub, rest]).catch(() => {});
      else await kernel.call("people.set", [m.tid, m.pub, []]).catch(() => {});
    }
  }
  const next = Object.assign({}, local, {
    name: String(meta.name || local.name),
    owner: normMember(meta.owner || local.owner),
    members: newMembers,
  });
  if (JSON.stringify(next) === JSON.stringify(local)) return;
  st.groups[gid] = next;
  stateCache = st;
  await writeState({ groups: st.groups });
  stateCache = null;
}
async function leaveGroup(gid) {
  const st = await ensureState();
  const g = st.groups[gid];
  if (!g) return;
  const G = groupTagOf(gid);
  const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
  try {
    await postGroupLive(groupRoot(me, gid), JSON.stringify({ wt: "gleave", gid }), g.members);
  } catch {}
  for (const m of g.members || []) {
    if (m.pub === me.pub) continue;
    const tags = peopleTags(await kernel.call("people.tagsOf", m.pub).catch(() => []));
    const rest = tags.filter((t) => t !== G);
    if (rest.length) await kernel.call("people.set", [m.tid, m.pub, rest]).catch(() => {});
    else await kernel.call("people.set", [m.tid, m.pub, []]).catch(() => {});
  }
  await kernel.trust.setPathTags(groupRoot(me, gid), []).catch(() => {});
  delete st.groups[gid];
  stateCache = st;
  await writeState({ groups: st.groups });
  stateCache = null;
}
async function loadGroupThreadFeeds(gid) {
  const st = await ensureState();
  const g = st.groups[gid];
  if (!g) return [];
  const hidden = (st.hiddenMsgs && st.hiddenMsgs[gid]) || {};
  const cleared = (st.clearedAt && st.clearedAt[gid]) || 0;
  const mePub = kernel.id.pubHex;
  const all = [];
  for (const m of g.members || []) {
    const nm = normMember(m);
    for (const msg of await kernel.feed(groupRoot(nm, gid))) {
      const text = String(msg.text || "");
      if (!text.trim() || msg.ts <= cleared || hidden[msg.id]) continue;
      all.push(Object.assign({}, msg, {
        dir: nm.pub === mePub ? "out" : "in",
        sender: nm,
        storePath: groupRoot(nm, gid),
      }));
    }
  }
  all.sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1));
  for (const msg of all) {
    const wt = parseWt(msg.text);
    if (wt && wt.wt === "gupd" && wt.gid === gid) reconcileGroupFromOwner(gid).catch(() => {});
    if (wt && wt.wt === "gleave" && wt.gid === gid) reconcileGroupFromOwner(gid).catch(() => {});
  }
  return all;
}
function groupAvatarHtml(members, size) {
  const sz = size || 48;
  const ms = (members || []).slice(0, 4);
  while (ms.length < 4) ms.push({ tid: "?", pub: "?" });
  const cell = Math.floor(sz / 2) - 1;
  let h = `<div class="wt-gav" style="width:${sz}px;height:${sz}px">`;
  for (const m of ms) {
    const tid = personTid(m.pub, m.tid || m.traceid);
    if (isFoundationPub(m.pub)) h += `<div class="wt-gav-cell wt-av-eus" style="width:${cell}px;height:${cell}px;font-size:10px">EUS</div>`;
    else h += `<div class="wt-gav-cell" style="width:${cell}px;height:${cell}px;background:hsl(${hueFromStr(tid || "?")},45%,42%)">${esc(avatarInitials(tid || "?"))}</div>`;
  }
  h += "</div>";
  return h;
}
function threadDraftKey() { return curGid || (cur && cur.pub) || ""; }
function messageMentionsMe(text) {
  const tid = kernel.id.traceid;
  return text.includes("@" + tid);
}
async function postToCurrentThread(body) {
  if (curGid) {
    const st = await ensureState();
    const g = st.groups[curGid];
    if (!g) throw new Error("group gone");
    const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
    return postGroupLive(groupRoot(me, curGid), body, g.members, { retry: true });
  }
  if (!cur) throw new Error("no thread");
  return postLive(await myThread(cur), body, cur.pub);
}
async function createGroupFromPick(name, pickedPeers) {
  const gid = randomGid();
  const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
  const members = [me].concat(pickedPeers.map((p) => normMember(p)));
  const meta = { gid, name: String(name || "Group").trim(), owner: me, members, v: 1, ts: Date.now() };
  await kernel.db.writeJSON([...groupRoot(me, gid), "meta"], meta);
  const inv = JSON.stringify({ wt: "ginv", gid, name: meta.name, owner: me, members });
  await joinGroupMeta(meta);
  for (const p of pickedPeers) {
    if (p.pub === me.pub) continue;
    const peer = peerOf(p);
    await ensureChatLaws(peer);
    await postLive(await myThread(peer), inv, peer.pub, { retry: true }).catch(() => {});
  }
  return gid;
}
function appendMentionHtml(text, bubble) {
  const myTid = kernel.id.traceid;
  const re = /@([^\s@]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) bubble.appendChild(document.createTextNode(text.slice(last, m.index)));
    const span = document.createElement("span");
    span.className = "wt-mention-at" + (m[1] === myTid ? " wt-mention-me" : "");
    span.textContent = "@" + m[1];
    bubble.appendChild(span);
    last = m.index + m[0].length;
  }
  if (last < text.length) bubble.appendChild(document.createTextNode(text.slice(last)));
}

// Blocked pubs: no direct connections (net.deny), no friend tag (sync stops), hidden from
// chats and notifications. Kept in signed app state so it survives restarts and devices.
let blockedSet = new Set();
async function loadBlocked() {
  const st = await readState();
  blockedSet = new Set(Object.keys(st.blocked || {}));
  if (blockedSet.size) await kernel.call("net.deny", [...blockedSet]).catch(() => {});
  if (typeof kernel.pushBlock === "function") kernel.pushBlock([...blockedSet]);
}
function isBlocked(pub) { return blockedSet.has(String(pub || "").toLowerCase()); }
async function blockPeer(peer) {
  const st = await readState();
  st.blocked[peer.pub] = { tid: peer.traceid || "", ts: Date.now() };
  await writeState({ blocked: st.blocked });
  blockedSet.add(peer.pub);
  await kernel.call("net.deny", [peer.pub]).catch(() => {});
  if (typeof kernel.pushBlock === "function") kernel.pushBlock([...blockedSet]);
  if (peer.traceid) await kernel.call("people.set", [peer.traceid, peer.pub, []]).catch(() => {});
  stateCache = null;
}
async function unblockPeer(pub) {
  const st = await readState();
  delete st.blocked[pub];
  await writeState({ blocked: st.blocked });
  blockedSet.delete(pub);
  await kernel.call("net.allow", [pub]).catch(() => {});
  if (typeof kernel.pushBlock === "function") kernel.pushBlock([...blockedSet]);
  stateCache = null;
}
async function reportPeer(peer) {
  const msgs = (await loadThreadFeeds(peer).catch(() => [])).filter((m) => m.dir === "in").slice(-20);
  const lines = msgs.map((m) => new Date(m.ts).toISOString() + "  " + String(m.text || "").slice(0, 300));
  const body = [
    "Reported TraceID: " + (peer.traceid || "?"),
    "Public key: " + peer.pub,
    "Reporter: " + kernel.id.traceid,
    "",
    "Recent messages from this person:",
    ...lines,
    "",
    "Reason:",
  ].join("\n");
  const url = "mailto:" + SUPPORT_EMAIL + "?subject=" + encodeURIComponent("WorldTalk report: " + (peer.traceid || peer.pub.slice(0, 12)))
    + "&body=" + encodeURIComponent(body.slice(0, 6000));
  kernel.call("device.openUrl", url).catch(() => {});
}

function peerOf(p) {
  const pub = String(p.pub || "").toLowerCase();
  const tid = p.tid || p.traceid || "";
  return { traceid: tid, pub };
}
function theirThread(peer) {
  const to = LT.TO_SEG || "to";
  return [...PATHS.PROFILE, peer.traceid, peer.pub, to, kernel.id.traceid, kernel.id.pubHex];
}
async function myThread(peer) {
  return kernel.trust.chatRoot(peer.pub, peer.traceid);
}
function filterVisibleMsgs(msgs, peer, st) {
  const cleared = (st.clearedAt && st.clearedAt[peer.pub]) || 0;
  const hidden = (st.hiddenMsgs && st.hiddenMsgs[peer.pub]) || {};
  return msgs.filter((m) => {
    const text = String(m.text || "");
    if (!text.trim()) return false;
    if (m.ts <= cleared) return false;
    if (hidden[m.id]) return false;
    return true;
  });
}

async function loadThreadFeeds(peer, opts) {
  const st = await ensureState();
  const minePath = await myThread(peer);
  const theirsPath = theirThread(peer);
  if (opts && opts.pull) {
    await pullNow(minePath);
    await pullNow(theirsPath);
  }
  const mine = (await kernel.feed(minePath)).map((m) => Object.assign({}, m, { dir: "out" }));
  // Notes to self: both directions are the same path.
  const inTid = personTid(peer.pub, peer.traceid);
  const theirs = isSelf(peer) ? [] : (await kernel.feed(theirsPath)).map((m) => Object.assign({}, m, {
    dir: "in",
    sender: { pub: peer.pub, tid: inTid, traceid: inTid },
  }));
  return filterVisibleMsgs([...mine, ...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1)), peer, st);
}

function clipPreview(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > 72 ? t.slice(0, 69) + "…" : t;
}
function previewText(text) {
  const deskLabel = desk.preview(text);
  if (deskLabel) return deskLabel;
  const wt = parseWt(text);
  if (!wt) return clipPreview(text);
  if (wt.wt === "file") {
    const m = String(wt.mime || "");
    return m.startsWith("image/") ? "[Photo]" : m.startsWith("video/") ? "[Video]" : "[File] " + clipPreview(wt.name);
  }
  if (wt.wt === "loc") {
    const lat = Number(wt.lat), lng = Number(wt.lng);
    const at = validLatLng(lat, lng) ? lat.toFixed(4) + "," + lng.toFixed(4) : "pin";
    return "[Location] " + clipPreview(wt.label || at);
  }
  if (wt.wt === "live") {
    if (wt.until && wt.until <= Date.now()) return "[Live location ended]";
    return "[Live location]";
  }
  if (wt.wt === "text") return clipPreview(wt.text);
  if (wt.wt === "voice") return "[Voice]";
  if (wt.wt === "card") return "[Contact] " + clipPreview(wt.tid);
  if (wt.wt === "ginv") return "[Group invite] " + clipPreview(wt.name);
  if (wt.wt === "remote.help" || wt.wt === "remote.go") return "[Remote help]";
  return clipPreview(text);
}
function richPreview(text) { return previewText(text); }

function parseWt(text) {
  return desk.parse(text);
}

function pathKey(path) {
  return (Array.isArray(path) ? path : []).join("\n");
}

function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}
function calendarDay(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "today";
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "yesterday";
  return "";
}
function dayLabel(ts) {
  const k = calendarDay(ts);
  if (k === "today") return zhLabel("Today", "今天", "今天");
  if (k === "yesterday") return zhLabel("Yesterday", "昨天", "昨天");
  const d = new Date(ts);
  const now = new Date();
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
}
function weChatListTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return zhLabel("Yesterday", "昨天", "昨天");
  const days = (now - d) / 86400000;
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  return (d.getMonth() + 1) + "/" + d.getDate();
}

function hueFromStr(s) {
  let h = 0;
  const t = String(s || "");
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return h % 360;
}

function avatarInitials(tid) {
  const t = String(tid || "?").trim();
  if (!t) return "?";
  if (/[\u4e00-\u9fff]/.test(t[0])) return t[0];
  const latin = t.replace(/[^a-zA-Z]/g, "");
  if (latin.length >= 2) return (latin[0] + latin[1]).toUpperCase();
  return t.slice(0, 2).toUpperCase();
}
function isFoundationPub(pub) {
  const f = LT.FOUNDATION;
  return !!(f && String(pub || "").toLowerCase() === String(f.pub || "").toLowerCase());
}
function personTid(pub, tid) {
  void pub;
  return tid || "";
}
function avatarHtml(pub, tid) {
  if (isFoundationPub(pub)) return `<div class="wt-av wt-av-eus">EUS</div>`;
  const t = personTid(pub, tid) || "?";
  return `<div class="wt-av" style="background:hsl(${hueFromStr(t)},45%,42%)">${esc(avatarInitials(t))}</div>`;
}
function paintAvatar(el, pub, tid) {
  const t = personTid(pub, tid) || "?";
  el.className = "wt-av" + (isFoundationPub(pub) ? " wt-av-eus" : "");
  el.style.background = isFoundationPub(pub) ? "" : ("hsl(" + hueFromStr(t) + ",45%,42%)");
  el.textContent = isFoundationPub(pub) ? "EUS" : avatarInitials(t);
}

function validLatLng(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function validWtStrings(wt) {
  if (wt.wt === "file") {
    const mime = String(wt.mime || "");
    const name = String(wt.name || "");
    return mime.length <= 256 && name.length <= 256;
  }
  return true;
}

function validIncomingFilePath(path, sender) {
  if (!Array.isArray(path) || path.some((s) => typeof s !== "string")) return false;
  const pub = String(sender.pub || "").toLowerCase();
  const want = [...PATHS.PROFILE, sender.traceid, pub];
  if (path.length < want.length + 1) return false;
  for (let i = 0; i < want.length; i++) {
    if (path[i] !== want[i]) return false;
  }
  return path.includes("att");
}

function fmtSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return b + " B";
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
  return (b / (1024 * 1024)).toFixed(1) + " MB";
}

function unreadCount(msgs, lastReadTs) {
  const mark = typeof lastReadTs === "number" ? lastReadTs : 0;
  let n = 0;
  for (const m of msgs) {
    if (m.dir === "in" && m.ts > mark) n++;
  }
  return n;
}

const blobCache = new Map();
const fileFetchState = new Map();

async function fetchFileBytes(path, onProgress) {
  const key = pathKey(path);
  let bytes = await kernel.db.resolve(path).catch(() => undefined);
  if (bytes) return bytes;
  if (!fileFetchState.has(key)) {
    fileFetchState.set(key, (async () => {
      await kernel.call("net.need", [path]);
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        bytes = await kernel.db.resolve(path).catch(() => undefined);
        if (bytes) return bytes;
        if (onProgress) onProgress("Downloading…");
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new Error("download timed out");
    })());
  }
  try {
    return await fileFetchState.get(key);
  } finally {
    fileFetchState.delete(key);
  }
}

function blobUrlFor(path, bytes, mime) {
  const key = pathKey(path);
  const prev = blobCache.get(key);
  if (prev) return prev;
  const url = URL.createObjectURL(new Blob([bytes], { type: mime || "application/octet-stream" }));
  blobCache.set(key, url);
  return url;
}

function parseHit(s) {
  if (LT.QR && LT.QR.parseCard) {
    const c = LT.QR.parseCard(s);
    if (c) return c;
  }
  const t = String(s || "").trim();
  if (PUB_RE.test(t)) return { tid: "", pub: t.toLowerCase() };
  return { tid: t, pub: "" };
}

function cardTextFromKernel(c) {
  return (c && c.text) ? c.text : kernel.id.traceid + "/" + kernel.id.pubHex;
}

function hasNative() {
  return kernel.env.native;
}

function openLocationSettings() {
  kernel.call("device.settings").catch(() => {});
}

class GeoBlocked extends Error {
  constructor(kind) {
    super(kind === "denied" ? "Location permission denied" : "Enable location in settings");
    this.kind = kind;
  }
}

function geoErr(e) {
  if (e && e.name === "GeoBlocked") return new GeoBlocked(e.kind);
  if (e && e.name === "PermissionDenied") return new GeoBlocked("denied");
  return e;
}

async function geoOnce() {
  try { return await kernel.call("geo.once"); } catch (e) { throw geoErr(e); }
}

const liveShares = new Map();
const livePostFails = new Map();
let lastGeoPos = null;
let geoWatching = false;
let offGeoPos = null;

function anyLiveActive() {
  const now = Date.now();
  for (const v of liveShares.values()) {
    if (v.until > now) return true;
  }
  return false;
}

async function stopGeoIfIdle() {
  if (anyLiveActive() || !geoWatching) return;
  geoWatching = false;
  await kernel.call("geo.watch", false).catch(() => {});
}

function onGeoPos(pos) {
  if (!pos || typeof pos.lat !== "number") return;
  lastGeoPos = { lat: pos.lat, lng: pos.lng, acc: pos.acc != null ? pos.acc : null, ts: pos.ts || Date.now() };
  const now = Date.now();
  for (const [pub, share] of liveShares) {
    if (share.until <= now) continue;
    if (now - share.lastPostAt < LIVE_POST_INTERVAL_MS) continue;
    share.lastPostAt = now;
    postLiveToPeer(share.peer, lastGeoPos.lat, lastGeoPos.lng, lastGeoPos.acc, share.until);
  }
}

async function ensureGeoWatch() {
  if (!offGeoPos) offGeoPos = kernel.on("geo.pos", onGeoPos);
  try { await kernel.call("geo.watch", true); } catch (e) { throw geoErr(e); }
  geoWatching = true;
}

async function postLiveToPeer(peer, lat, lng, acc, until) {
  try {
    const body = JSON.stringify({ wt: "live", lat, lng, acc, until });
    await postLive(await myThread(peer), body, peer.pub);
    livePostFails.set(peer.pub, 0);
  } catch (e) {
    const n = (livePostFails.get(peer.pub) || 0) + 1;
    livePostFails.set(peer.pub, n);
    if (n >= 3 && screen === "thread" && cur && cur.pub === peer.pub) showLiveFailNote();
  }
}

function showLiveFailNote() {
  const box = $("wt-msgs");
  if (!box || box.querySelector(".wt-live-fail")) return;
  const el = document.createElement("div");
  el.className = "wt-live-fail wt-flash";
  el.textContent = "Live update failed";
  box.appendChild(el);
}

async function startLiveShare(peer, durationMs) {
  const pos = await geoOnce();
  const until = Date.now() + durationMs;
  await ensureGeoWatch();
  await postLiveToPeer(peer, pos.lat, pos.lng, pos.acc, until);
  const pub = peer.pub;
  const prev = liveShares.get(pub);
  if (prev && prev.stopTimer) clearTimeout(prev.stopTimer);
  const share = {
    peer,
    until,
    lastPostAt: Date.now(),
    stopTimer: setTimeout(() => stopLiveShare(pub), durationMs + 500),
  };
  liveShares.set(pub, share);
  const upto = new Date(until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  kernel.call("notify.push", {
    id: liveNoteId(pub), kind: "ongoing", app: "worldtalk",
    title: "Sharing live location",
    body: "With " + displayNameSync(pub, peer.traceid) + " · until " + upto,
    open: { path: ["hub", "poc", "worldtalk"] },
    stop: { svc: "worldtalk", op: "stopLive", arg: pub },
  }).catch(() => {});
  if (screen === "thread" && cur && cur.pub === pub) paintThreadBody().catch(() => {});
}

const liveNoteId = (pub) => "wt-live-" + pub.slice(0, 16);
kernel.svc("worldtalk", {
  stopLive: (pub) => stopLiveShare(String(pub || "").toLowerCase()),
  sendForm: (spec) => sendFormTo(spec),
  actions: () => listChatActions(),
  registerAction: (spec) => registerChatAction(spec),
}, {
  _hint: "WorldTalk session",
  stopLive: { hint: "stop sharing live location with a contact", sig: "<pub>" },
  sendForm: { hint: "send a form to a person or a group", sig: "<json>" },
  actions: { hint: "chat + actions, each with a direct/group/both scope", sig: "", readOnly: true },
  registerAction: { hint: "add a chat action from an installed app {id, label, icon, scope, open:{path, cmd}, app}", sig: "<json>" },
});

async function stopLiveShare(pub) {
  const share = liveShares.get(pub);
  if (!share) return;
  if (share.stopTimer) clearTimeout(share.stopTimer);
  liveShares.delete(pub);
  kernel.call("notify.end", liveNoteId(pub)).catch(() => {});
  const peer = share.peer;
  const body = JSON.stringify({ wt: "live", until: Date.now() });
  try {
    await postLive(await myThread(peer), body, peer.pub);
  } catch {}
  await stopGeoIfIdle();
  if (screen === "thread" && cur && cur.pub === pub) paintThreadBody().catch(() => {});
}

function showGeoBlocked(el) {
  if (!el) return;
  el.innerHTML = `<div class="wt-flash">${esc(zhLabel(
    "Enable location access to share.",
    "請開啟位置權限才能分享。",
    "请开启位置权限才能分享。"
  ))} ${
    hasNative() ? `<button type="button" class="wt-link" id="wt-geo-settings">${esc(zhLabel("Location sharing settings", "位置分享設定", "位置分享设置"))}</button>` : ""
  }</div>`;
  const btn = el.querySelector("#wt-geo-settings");
  if (btn) btn.onclick = () => openLocationSettings();
}

let mainTab = "chats";
/** Interact tab: "topic" (lasting talk) · "live" (real-time, OS media). */
let interactView = "topic";
let lvAuto = false;
let lvCache = { at: 0, items: [], on: 0 };
let screen = "list";
let cur = null;
let curGid = null;
let chatRowGid = null;
let newGroupPick = new Set();
let roster = [];
let listRows = [];
let listRowsInflight = null;
let listRowsQueued = false;
let lastListChatsSig = "";
let pendingIncomingRows = [];
let followerRows = [];
let nfShowAll = false;
let contactQ = "";
let sending = false;
let lastSendHint = null;
let stateCache = null;
let attachOpen = false;
let addFriendHits = null;
let profilePeer = null;
let curTag = "";
let tagBack = "tags";
let trustPeer = null;   // { pub, traceid, theirs?, back }
let trustPick = null;   // Set of tags while choosing
let trustOpen = "";     // scope tag whose vouchers are expanded
let threadStickBottom = true;
let threadJustSent = false;
let offKeyboard = null;
let pendingReply = null;
let actionMsg = null;
let chatRowPeer = null;
let forwardPayload = null;
let voiceMode = false;
let emojiOpen = false;
let chatSearchQ = "";
let chatSearchTimer = null;
let chatSearchCache = new Map();
let typingPeerUntil = new Map();
let lastTypingSentAt = 0;
let lastReadReceiptWriteAt = 0;
let threadReadMarkerTs = 0;
let readOnMsgId = null;
let voiceRecording = null;
let playingVoiceEl = null;
let onWtFrames = null;

container.innerHTML = `
  <style>
    .wt{--wt-bg:#ededed;--wt-bar:#f7f7f7;--wt-cell:#fff;--wt-sep:#e5e5e5;--wt-text:#000;--wt-muted:#888;--wt-green:#07c160;--wt-out:#95ec69;--wt-out-text:#000;--wt-badge:#fa5151;--wt-link:#576b95;position:relative;display:flex;flex-direction:column;height:100%;min-height:0;font:17px -apple-system,'PingFang SC','PingFang TC',sans-serif;color:var(--wt-text);background:var(--wt-bg);box-sizing:border-box;overscroll-behavior:none}
    .wt,.wt *{box-sizing:border-box}
    :root[data-lt-theme=dark] .wt{--wt-bg:#111;--wt-bar:#1e1e1e;--wt-cell:#2c2c2c;--wt-sep:#2e2e2e;--wt-text:rgba(255,255,255,.9);--wt-muted:#888;--wt-out:#3eb575;--wt-out-text:rgba(255,255,255,.92);--wt-link:#7d90a9}
    :root[data-lt-theme=dark] .wt-cell:active{background:rgba(255,255,255,.08)}
    :root[data-lt-contrast=more] .wt{--wt-muted:#3c3c3c;--wt-sep:#8a8a8a}
    :root[data-lt-theme=dark][data-lt-contrast=more] .wt{--wt-text:#fff;--wt-muted:#d0d0d0;--wt-sep:#8a8a8a}
    .wt-main{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
    .wt-hd{flex:none;display:flex;align-items:center;gap:4px;padding:0 8px;padding-top:var(--lt-sat,0px);min-height:calc(44px + var(--lt-sat,0px));border-bottom:.5px solid var(--wt-sep);background:var(--wt-bar)}
    .wt-hd h1{flex:1;margin:0;font-size:17px;font-weight:600;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-hd .wt-hd-side{width:44px;min-width:44px;display:flex;align-items:center;justify-content:center}
    .wt-hd .wt-hd-side.right{justify-content:flex-end}
    .wt-hd .wt-hd-side.right.wt-hd-actions{width:auto;min-width:44px;max-width:80px;gap:4px;padding-right:4px}
    .wt-hd button{min-height:44px;min-width:44px;padding:0;border:0;background:transparent;color:var(--wt-text);cursor:pointer;font:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .wt-hd button:active{opacity:.55}
    .wt-hd .wt-title-wrap{flex:1;display:flex;align-items:center;justify-content:center;gap:4px;min-width:0;overflow:hidden}
    .wt-hd .wt-title-wrap h1{flex:0 1 auto}
    .wt-seg{flex:1;display:flex;justify-content:center;min-width:0}
    .wt-seg>div{display:inline-flex;background:rgba(127,127,127,.15);border-radius:9px;padding:2px}
    .wt-hd .wt-seg button{min-height:30px;min-width:76px;padding:0 14px;border-radius:7px;font-size:15px;font-weight:600;color:var(--wt-muted)}
    .wt-hd .wt-seg button.on{background:var(--wt-cell);color:var(--wt-text);box-shadow:0 1px 3px rgba(0,0,0,.14)}
    .wt-hd .wt-seg button i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#fa5151;margin-left:6px;vertical-align:middle}
    .wt-hd .wt-golive{min-width:0;min-height:30px;height:30px;padding:0 11px;border-radius:15px;background:#fa5151;color:#fff;font-size:13px;font-weight:700;letter-spacing:.02em}
    .wt-hd .wt-place{display:inline-flex;align-items:center;gap:3px;min-width:0;max-width:100%;min-height:30px;height:30px;padding:0 8px;border-radius:15px;background:rgba(127,127,127,.15);font-size:12px;font-weight:600}
    .wt-hd .wt-place span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-hd .wt-place.on{background:color-mix(in srgb,var(--wt-green) 18%,transparent);color:var(--wt-text)}
    .wt-hd .wt-hd-side.right.wt-hd-actions.calls{max-width:140px}
    .wt-hd .wt-call{min-width:36px;font-size:19px;line-height:1}
    .wt-hd .wt-call svg{width:22px;height:22px;vertical-align:middle}
    .wt-callbar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:#30a46c;color:#fff;font-size:14px;cursor:pointer;flex:none}
    .wt-callbar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lv-wrap{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:12px 10px calc(16px + var(--lt-sab,0px))}
    .lv-go{display:flex;align-items:center;gap:12px;width:100%;border:0;border-radius:16px;padding:14px 16px;background:linear-gradient(135deg,#fa5151,#ff8a3d);color:#fff;text-align:left;cursor:pointer;font:inherit}
    .lv-go>span{flex:none;width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.22);display:flex;align-items:center;justify-content:center}
    .lv-go>span i{width:14px;height:14px;border-radius:50%;background:#fff}
    .lv-go b{display:block;font-size:17px}
    .lv-go small{display:block;opacity:.92;font-size:13px;line-height:1.35;margin-top:2px}
    .lv-sec{font-size:13px;color:var(--wt-muted);margin:16px 4px 8px;display:flex;align-items:center;gap:6px}
    .lv-sec i{width:7px;height:7px;border-radius:50%;background:#fa5151}
    .lv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,46%),1fr));gap:8px}
    .lv-card{position:relative;aspect-ratio:9/14;border-radius:12px;overflow:hidden;background:#2a2d33 center/cover no-repeat;color:#fff;border:0;padding:0;text-align:left;cursor:pointer;font:inherit}
    .lv-card::after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgba(0,0,0,.35),transparent 30%,transparent 50%,rgba(0,0,0,.72))}
    .lv-card .tag{position:absolute;left:8px;top:8px;z-index:1;background:#fa5151;border-radius:5px;padding:2px 6px;font-size:11px;font-weight:700;letter-spacing:.04em}
    .lv-card.end{aspect-ratio:9/10;opacity:.85}
    .lv-card.end .tag{background:rgba(0,0,0,.5);font-weight:600}
    .lv-card .ini{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:36px;font-weight:700;opacity:.55}
    .lv-card .who{position:absolute;left:9px;right:9px;bottom:9px;z-index:1;font-size:12px;line-height:1.3;opacity:.92}
    .lv-card .who b{display:block;font-size:14px;line-height:1.3;margin-bottom:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;opacity:1}
    .lv-empty{color:var(--wt-muted);text-align:center;font-size:14px;line-height:1.5;padding:22px 16px;border:1px dashed var(--wt-sep);border-radius:14px}
    .tp-lv{position:relative;display:flex;align-items:center;gap:12px;border-radius:12px;overflow:hidden;background:#2a2d33;color:#fff;padding:10px;margin:4px 0}
    .tp-lv img{flex:none;width:54px;height:84px;object-fit:cover;border-radius:8px}
    .tp-lv div{flex:1;min-width:0}
    .tp-lv b{display:block;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-lv small{opacity:.8;font-size:12px}
    .tp-lv button{flex:none;border:0;border-radius:16px;padding:7px 14px;background:#fa5151;color:#fff;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
    .tp-lv.end button{background:rgba(255,255,255,.18);font-weight:600}
    .wt-scroll{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;background:var(--wt-bg)}
    .wt-empty{color:var(--wt-muted);text-align:center;padding:32px 20px;line-height:1.5;font-size:15px}
    .wt-recv{display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--wt-text);font-size:17px}
    .wt-spin{width:28px;height:28px;border:3px solid var(--wt-sep);border-top-color:var(--wt-green);border-radius:50%;animation:wtSpin .8s linear infinite}
    @keyframes wtSpin{to{transform:rotate(360deg)}}
    .wt-empty-hint{margin:16px auto 0;max-width:320px;font-size:13px}
    .wt-row{display:flex;align-items:center;gap:12px;padding:10px 16px;min-height:68px;border-bottom:.5px solid var(--wt-sep);cursor:pointer;touch-action:manipulation;background:var(--wt-cell)}
    .wt-row:active{opacity:.85}
    .wt-av{flex:none;width:48px;height:48px;border-radius:4px;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:18px}
    .wt-av-eus,.wt-gav-cell.wt-av-eus,.tp-av.wt-av-eus{background:linear-gradient(145deg,#1a73e8,#6c63ff);color:#fff;font-weight:800;letter-spacing:.02em}
    .wt-row-main{flex:1;min-width:0}
    .wt-row-top{display:flex;align-items:center;gap:8px}
    .wt-row-top b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:17px;font-weight:400}
    .wt-row-top time{flex:none;font-size:12px;color:var(--wt-muted)}
    .wt-preview{font-size:14px;color:var(--wt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:4px}
    .wt-badge{flex:none;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--wt-badge);color:#fff;font-size:11px;font-weight:600;line-height:18px;text-align:center}
    .wt-dot{font-size:8px;line-height:1}
    .wt-dot-green{color:#07c160}.wt-dot-blue{color:#576b95}.wt-dot-yellow{color:#c9a227}.wt-dot-gray{color:var(--wt-muted)}
    .wt-nav{flex:none;display:flex;height:calc(49px + var(--lt-sab,0px));padding-bottom:var(--lt-sab,0px);background:#f7f7f7;border-top:.5px solid rgba(0,0,0,.15)}
    .wt-nav button{position:relative;flex:1;height:49px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border:0;background:transparent;color:#191919;font:10px -apple-system,'PingFang SC','PingFang TC',sans-serif;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .wt-nav button:active{opacity:.65}
    .wt-nav button span{flex:none;line-height:1;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-nav svg{flex:none;display:block;width:26px;height:26px;min-width:26px;min-height:26px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round}
    .wt-nav button.on{color:#07c160}
    .wt-nav button.on svg{fill:currentColor;stroke:currentColor}
    .wt-nav button.on svg .wt-ico-cut{stroke:#f7f7f7;fill:#f7f7f7}
    .wt-nav .wt-tab-badge{position:absolute;top:3px;left:calc(50% + 6px);min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#fa5151;color:#fff;font-size:11px;font-weight:600;line-height:18px;text-align:center}
    :root[data-lt-theme=dark] .wt-nav{background:#1e1e1e;border-top-color:rgba(255,255,255,.12)}
    :root[data-lt-theme=dark] .wt-nav button{color:#d5d5d5}
    :root[data-lt-theme=dark] .wt-nav button.on svg .wt-ico-cut{stroke:#1e1e1e;fill:#1e1e1e}
    .wt-me-hd{display:flex;flex-direction:column;align-items:center;padding:24px 16px;background:var(--wt-cell);margin-bottom:8px}
    .wt-me-hd .wt-av{width:64px;height:64px;font-size:22px;margin-bottom:12px}
    .wt-me-hd .wt-me-id,.wt-profile-id{font-size:13px;color:var(--wt-muted);margin-top:4px;word-break:break-all;overflow-wrap:anywhere;max-width:100%;padding:0 12px;text-align:center}
    .wt-me-qr-btn{position:absolute;top:8px;right:8px;min-width:44px;min-height:44px;border:0;background:transparent;font-size:20px;color:var(--wt-text);cursor:pointer}
    .wt-section-hd{position:sticky;top:0;z-index:2;padding:4px 16px;font-size:14px;color:var(--wt-muted);background:var(--wt-bg);border-bottom:.5px solid var(--wt-sep)}
    .wt-cells{margin:8px 0;background:var(--wt-cell);border-top:.5px solid var(--wt-sep);border-bottom:.5px solid var(--wt-sep)}
    .wt-cell{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:0 16px;border:0;border-bottom:.5px solid var(--wt-sep);background:transparent;color:var(--wt-text);font:17px -apple-system,'PingFang SC',sans-serif;text-align:left;cursor:pointer;touch-action:manipulation}
    .wt-cell:last-child{border-bottom:0}
    .wt-cell:active{background:rgba(0,0,0,.06)}
    .wt-cell .wt-cell-ico{flex:none;width:24px;height:24px;color:#07c160;object-fit:cover;border-radius:6px}
    .wt-cell .wt-letter{display:flex;align-items:center;justify-content:center;background:#07c160;color:#fff;font:700 13px/1 system-ui,sans-serif}
    .wt-cell span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-cell .wt-chev{color:var(--wt-muted);font-size:18px}
    .wt-thread-col{display:flex;flex-direction:column;flex:1;min-height:0;background:var(--wt-bg)}
    .wt-msgs{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:8px 12px;display:flex;flex-direction:column;gap:0}
    .wt-ts{align-self:center;font-size:12px;color:var(--wt-muted);padding:8px 0;margin:8px 0}
    .wt-day{align-self:center;font-size:12px;color:var(--wt-muted);padding:4px 0;margin:8px 0}
    .wt-msg-row{display:flex;align-items:flex-end;gap:8px;margin:4px 0;max-width:100%}
    .wt-msg-row.out{flex-direction:row-reverse;align-self:flex-end}
    .wt-msg-row.in{align-self:flex-start}
    .wt-msg-row .wt-av{width:40px;height:40px;font-size:14px;flex:none}
    .wt-msg-stack{display:flex;flex-direction:column;gap:2px;max-width:calc(100% - 48px)}
    .wt-msg-row.out .wt-msg-stack{align-items:flex-end}
    .wt-msg-row.in .wt-msg-stack{align-items:flex-start}
    .wt-tree{background:var(--wt-cell);margin-bottom:8px}
    .wt-tree-row{display:flex;align-items:center;gap:6px;min-height:52px;padding:4px 12px 4px calc(6px + var(--dep) * 18px);border-bottom:.5px solid var(--wt-sep)}
    .wt-tree-row.has{background:color-mix(in srgb,var(--wt-green) 6%,transparent)}
    .wt-tree-row.more{min-height:36px;color:var(--wt-muted);font-size:13px;padding-left:calc(40px + var(--dep) * 18px)}
    .wt-tree-tw{flex:none;width:28px;height:28px;border:0;background:transparent;color:var(--wt-muted);font-size:12px;cursor:pointer;border-radius:6px}
    .wt-tree-tw:hover{background:var(--wt-bg)}
    .wt-tree-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
    .wt-tree-t b{font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-tree-t span{font-size:12px;color:var(--wt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-tree-t span.rows{white-space:normal}
    .wt-tree-t em{font-style:normal}
    .wt-tree-t em.own{color:var(--wt-green);font-weight:600}
    .wt-tree-row select{flex:none;max-width:38%;font:inherit;font-size:13px;padding:4px 6px;border-radius:8px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:inherit}
    .wt-tree-laws{flex:none;display:flex;flex-direction:column;align-items:stretch;gap:4px;max-width:48%}
    .wt-tree-laws select{max-width:none;width:100%}
    .wt-tree-laws button{border:0;background:transparent;color:var(--wt-muted);font:inherit;font-size:12px;text-align:right;cursor:pointer;padding:0}
    .wt-tid-cap{display:block;max-width:320px;margin:4px auto 0;font-size:11.5px;line-height:1.4;color:var(--wt-muted);text-align:center}
    label + .wt-tid-cap{margin:0 0 6px;text-align:left;max-width:none}
    .wt-me-card{display:flex;align-items:center;gap:14px;width:100%;padding:22px 16px 26px;margin:0 0 8px;border:0;background:var(--wt-cell);color:var(--wt-text);font:inherit;text-align:left;cursor:pointer}
    .wt-me-card .wt-av{width:64px;height:64px;font-size:22px;border-radius:8px;flex:none}
    .wt-me-card-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
    .wt-me-card-t b{font-size:21px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-me-card-t span{font-size:13px;color:var(--wt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-me-card-qr{flex:none;color:var(--wt-muted);display:flex}
    .wt-me-card-qr .wt-cell-ico{margin:0}
    .wt-prof-av{display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 0 18px;background:var(--wt-cell);margin-bottom:8px}
    .wt-prof-av .wt-av{width:96px;height:96px;font-size:30px;border-radius:50%;border:0;cursor:pointer;overflow:hidden}
    .wt-prof-av small{font-size:12px;color:var(--wt-muted)}
    .wt-set-t{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left}
    .wt-set-t small{font-size:12px;color:var(--wt-muted);font-weight:400;line-height:1.3}
    .wt-set-v{flex:none;max-width:45%;margin-left:8px;color:var(--wt-muted);font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-tier{display:inline-block;margin-left:6px;padding:0 6px;border-radius:6px;font-style:normal;font-size:10px;font-weight:600;vertical-align:1px}
    .wt-tier.device{color:#8a6d00;background:#ffe58f55}
    .wt-tier.signed{color:#07a050;background:#07c16018}
    .wt-set-slider{display:flex;flex-direction:column;gap:10px;padding:14px 16px;background:var(--wt-cell);margin-bottom:8px}
    .wt-set-slider input{width:100%}
    .wt-bubble{padding:9px 12px;border-radius:4px;line-height:1.45;word-break:break-word;font-size:var(--wt-chat-fs,17px);max-width:100%;position:relative;background:var(--wt-cell);color:var(--wt-text)}
    .wt-bubble.plain{white-space:pre-wrap}
    .wt-msg-row.out .wt-bubble{background:var(--wt-out);color:var(--wt-out-text)}
    .wt-msg-row.in .wt-bubble::before{content:'';position:absolute;left:-6px;bottom:10px;border:6px solid transparent;border-right-color:var(--wt-cell);border-left:0}
    .wt-msg-row.out .wt-bubble::after{content:'';position:absolute;right:-6px;bottom:10px;border:6px solid transparent;border-left-color:var(--wt-out);border-right:0}
    .wt-card{border-radius:4px;overflow:hidden;min-width:180px;max-width:260px}
    .wt-card img,.wt-card video{display:block;max-width:100%;max-height:240px;background:#000;cursor:pointer}
    .wt-card-cap{padding:8px 10px;font-size:14px}
    .wt-card-cap>div:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-card a{color:var(--wt-green);text-decoration:none}
    .wt-card-btn,.wt-card>button,.wt-bubble.wt-card>button{display:flex;align-items:center;justify-content:center;width:100%;margin-top:8px;min-height:44px;line-height:1.2;padding:0 14px;border-radius:4px;border:.5px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);cursor:pointer;font:inherit;font-size:15px;font-weight:600;text-decoration:none;touch-action:manipulation}
    .wt-msg-row.out .wt-bubble.wt-card>button{background:rgba(255,255,255,.22);border-color:rgba(255,255,255,.35);color:var(--wt-out-text)}
    .wt-meta{font-size:11px;color:var(--wt-muted);padding:2px 4px 0;text-align:right}
    .wt-more{border:0;background:none;color:var(--wt-green);font:inherit;padding:4px 0;min-height:44px;cursor:pointer}
    .wt-compose{flex:none;display:flex;gap:8px;padding:8px 10px;padding-bottom:max(8px,var(--lt-sab,0px));border-top:.5px solid var(--wt-sep);background:var(--wt-bar);align-items:flex-end}
    .wt-thread-col.wt-kb-open .wt-compose{padding-bottom:8px}
    .wt-compose textarea{flex:1;min-width:0;min-height:36px;max-height:120px;resize:none;border:0;border-radius:6px;padding:8px 12px;font:inherit;font-size:16px;background:var(--wt-cell);color:inherit;outline:none;line-height:1.35}
    .wt-compose button{min-height:44px;min-width:44px;border-radius:6px;border:0;background:transparent;color:var(--wt-text);font:inherit;font-size:28px;line-height:1;cursor:pointer;touch-action:manipulation;padding:0}
    .wt-compose button.wt-send-btn{background:var(--wt-green);color:#fff;font-size:15px;font-weight:600;padding:0 14px;min-width:56px}
    .wt-compose button:active{opacity:.7}
    .wt-compose button:disabled{opacity:.45;cursor:default}
    .wt-attach{flex:none;display:none;padding:16px 12px 8px;border-top:.5px solid var(--wt-sep);background:var(--wt-bar)}
    .wt-attach.open{display:block}
    .wt-attach-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px 8px}
    .wt-form-templates{display:flex;gap:8px;overflow:auto;margin:0 0 12px}
    .wt-form-templates button{flex:none;min-height:44px;padding:0 14px;border-radius:22px;border:.5px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:16px;font-weight:600}
    .wt-form-status{font-size:15px;color:var(--wt-muted);margin:6px 0}
    .wt-form-stack{display:flex;flex-direction:column;gap:6px;margin:0 0 12px;font-size:16px;font-weight:600}
    .wt-form-stack input,.wt-form-stack textarea{width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:17px;font-weight:400}
    .wt-form-stack textarea{min-height:88px;resize:vertical}
    .wt-form-to{margin:0 0 12px;font-size:16px;color:var(--wt-muted)}
    .wt-qcard{background:var(--wt-cell);border:.5px solid var(--wt-sep);border-radius:10px;padding:8px 12px 12px;margin:0 0 10px}
    .wt-qtop,.wt-qmeta{display:flex;align-items:center;gap:6px}
    .wt-qtop [data-drag],.wt-qtop [data-more]{flex:none;width:44px;height:44px;border:0;border-radius:10px;background:transparent;color:var(--wt-muted);font:inherit;font-size:18px;cursor:pointer}
    .wt-qtop [data-label]{flex:1;min-width:0;min-height:44px;border:0;border-bottom:.5px solid var(--wt-sep);border-radius:0;background:transparent;color:var(--wt-text);font:inherit;font-size:17px;padding:8px 0}
    .wt-qmeta{justify-content:space-between;min-height:44px}
    .wt-qmeta [data-type-pill]{flex:none;max-width:58%;min-height:44px;padding:0 12px;border-radius:22px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-qmeta .wt-switch{flex:none;gap:8px;margin:0}
    .wt-switch{display:flex;align-items:center;justify-content:space-between;min-height:44px;font-size:16px;font-weight:400}
    .wt-switch input{appearance:none;-webkit-appearance:none;width:51px;height:31px;border-radius:16px;border:0;background:var(--wt-sep) radial-gradient(circle at 16px 50%,#fff 13px,transparent 14px) no-repeat;flex:none;margin:0}
    .wt-switch input:checked{background:var(--wt-green) radial-gradient(circle at 35px 50%,#fff 13px,transparent 14px) no-repeat}
    .wt-opt-row{display:flex;align-items:center;gap:8px;min-height:44px}
    .wt-opt-glyph{flex:none;width:22px;text-align:center;color:var(--wt-muted);font-size:16px}
    .wt-opt-row input{flex:1;min-width:0;min-height:44px;border:0;border-bottom:.5px solid var(--wt-sep);border-radius:0;background:transparent;color:var(--wt-text);font:inherit;font-size:17px;padding:8px 0}
    .wt-opt-x{flex:none;width:44px;height:44px;border:0;background:transparent;color:var(--wt-muted);font:inherit;font-size:20px}
    .wt-linkish,.wt-form-add{display:flex;align-items:center;min-height:44px;border:0;background:transparent;color:var(--wt-link);font:inherit;font-size:16px;font-weight:600;padding:0}
    .wt-form-add{justify-content:center;width:100%;margin:4px 0 12px;border:.5px dashed var(--wt-sep);border-radius:10px;font-size:17px}
    .wt-form-menu{display:flex;flex-direction:column;margin:8px 0;background:var(--wt-cell);border:.5px solid var(--wt-sep);border-radius:10px;overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.12)}
    .wt-form-menu button{min-height:44px;border:0;border-bottom:.5px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:17px;text-align:left;padding:0 14px}
    .wt-form-menu button.on{color:var(--wt-green);font-weight:600}
    .wt-status-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}
    .wt-status-chips span{display:inline-flex;align-items:center;min-height:32px;padding:0 10px;border-radius:16px;background:var(--wt-cell);border:.5px solid var(--wt-sep);font-size:15px}
    .wt-person{display:flex;align-items:center;gap:10px;width:100%;min-height:64px;padding:8px 12px;margin:0 0 8px;border:.5px solid var(--wt-sep);border-radius:10px;background:var(--wt-cell);color:var(--wt-text);font:inherit;text-align:left}
    .wt-person .wt-av{width:40px;height:40px;border-radius:8px;font-size:14px}
    .wt-person .nm{flex:1;min-width:0;font-size:17px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-person .pill{flex:none;font-size:13px;font-weight:600;padding:4px 8px;border-radius:10px;background:color-mix(in srgb,var(--wt-green) 16%,var(--wt-cell))}
    .wt-person .when{flex:none;font-size:13px;color:var(--wt-muted)}
    .wt-bar{display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-items:center;margin:8px 0}
    .wt-bar .lab{font-size:16px}
    .wt-bar .track{grid-column:1 / -1;height:8px;border-radius:8px;background:var(--wt-bg);overflow:hidden}
    .wt-bar .track i{display:block;height:100%;background:var(--wt-green)}
    .wt-form-acts{display:flex;gap:8px;margin-top:8px}
    .wt-form-acts button{flex:1;min-height:44px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:16px;font-weight:600}
    #wt-me-apps .wt-set-t{min-width:0}
    #wt-me-apps .wt-set-t small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .wt-attach-tile{display:flex;flex-direction:column;align-items:center;gap:6px;border:0;background:transparent;color:var(--wt-text);font-size:12px;cursor:pointer;min-height:44px;touch-action:manipulation;padding:0;-webkit-tap-highlight-color:transparent}
    .wt-attach-tile:hover,.wt-attach-tile:focus{background:transparent;color:var(--wt-text);outline:none}
    .wt-attach-tile span{width:56px;height:56px;border-radius:12px;background:var(--wt-cell);display:flex;align-items:center;justify-content:center;font-size:22px}
    .wt-attach-tile:active span{opacity:.75}
    .wt-pad{padding:12px 14px}
    .wt-pad input{width:100%;min-height:44px;border:1px solid var(--wt-sep);border-radius:10px;padding:10px 12px;font:inherit;font-size:16px;background:var(--wt-cell);color:inherit;margin:8px 0}
    .wt-pad button{width:100%;min-height:44px;margin-top:8px;border-radius:10px;border:1px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-weight:600;cursor:pointer;touch-action:manipulation}
    .wt-pad button.pri{background:var(--wt-green);color:#fff;border-color:var(--wt-green)}
    .wt-card-me{background:var(--wt-bg);border:1px solid var(--wt-sep);border-radius:12px;padding:12px;margin:12px 14px;font:12px ui-monospace,Menlo,monospace;word-break:break-all;line-height:1.5}
    .wt-flash{font-size:13px;color:var(--wt-muted);padding:8px 14px}
    .wt-link{border:0;background:none;color:var(--wt-link);font:inherit;font-weight:600;cursor:pointer;text-decoration:underline;padding:0;min-height:44px}
    .wt-inv{border:1px solid var(--wt-sep);border-radius:10px;padding:10px;margin:8px 14px;background:var(--wt-bg)}
    .wt-sheet{position:absolute;inset:0;background:rgba(0,0,0,.4);display:none;flex-direction:column;align-items:stretch;justify-content:flex-end;gap:8px;padding:8px 10px max(8px,var(--lt-sab,0px));z-index:50;box-sizing:border-box}
    .wt-sheet.open{display:flex}
    .wt-sheet-panel{width:100%;background:var(--wt-cell);border-radius:12px;overflow:hidden;flex:none;max-height:min(70%,420px);overflow-y:auto}
    .wt-sheet-title{padding:12px 16px 8px;text-align:center;font-weight:600;font-size:13px;color:var(--wt-muted)}
    .wt-sheet-panel button{display:block;width:100%;min-height:56px;border:0;border-bottom:.5px solid var(--wt-sep);background:transparent;font:inherit;font-size:20px;color:var(--wt-text);cursor:pointer;text-align:center;touch-action:manipulation}
    .wt-sheet-panel button:last-child{border-bottom:0}
    .wt-sheet-panel button:active{background:rgba(0,0,0,.05)}
    .wt-sheet-cancel{display:block;width:100%;min-height:56px;border:0;border-radius:12px;background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:20px;font-weight:600;cursor:pointer;flex:none;touch-action:manipulation}
    .wt-sheet-cancel:active{opacity:.85}
    .wt-lightbox{position:absolute;inset:0;z-index:80;background:#000;display:none;touch-action:none;overflow:hidden}
    .wt-lightbox.open{display:block}
    .wt-lb-stage{position:absolute;inset:0;overflow:hidden;touch-action:none;display:flex;align-items:center;justify-content:center}
    .wt-lb-stage img{max-width:100%;max-height:100%;object-fit:contain;transform-origin:center center;touch-action:none;user-select:none;-webkit-user-drag:none}
    .wt-lb-stage video{width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;background:#000}
    .wt-lb-x{position:absolute;top:max(8px,var(--lt-sat,0px));right:8px;z-index:2;min-width:44px;min-height:44px;border:0;border-radius:22px;background:rgba(255,255,255,.18);color:#fff;font-size:20px;cursor:pointer}
    .wt-lb-n{position:absolute;top:max(16px,var(--lt-sat,0px));left:0;right:64px;text-align:center;color:#fff;font-size:15px;pointer-events:none;z-index:2}
    .wt-qr-wrap{display:flex;flex-direction:column;align-items:center;padding:24px 16px;gap:12px}
    .wt-qr-wrap svg{max-width:200px;height:auto}
    .wt-hidden{display:none!important}
    .wt-profile-hd{display:flex;flex-direction:column;align-items:center;padding:28px 16px 20px;background:var(--wt-cell);margin-bottom:8px}
    .wt-profile-hd .wt-av{width:72px;height:72px;font-size:24px;margin-bottom:10px}
    .wt-display-name{font-size:20px;max-width:100%;padding:0 16px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-me-hd .wt-display-name{word-break:break-all;white-space:normal;text-overflow:clip}
    .wt-profile-dot{font-size:13px;color:var(--wt-muted);margin-top:8px;text-align:center}
    .wt-chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 16px}
    .wt-chip{display:inline-block;padding:4px 10px;border-radius:4px;background:var(--wt-bg);font-size:13px;color:var(--wt-muted)}
    .wt-official{display:inline-block;margin-left:6px;padding:0 6px;border-radius:4px;background:var(--wt-bg);color:var(--wt-muted);font-size:11px;font-weight:600;vertical-align:1px}
    .wt-diff{font:12px ui-monospace,Menlo,monospace;white-space:pre-wrap;color:var(--wt-muted);padding:8px 16px;line-height:1.45;word-break:break-word}
    .wt-switch-row{justify-content:space-between}
    .wt-switch-row input{width:51px;height:31px;accent-color:var(--wt-green);flex:none}
    .wt-danger-cell span{color:#fa5151}
    .tp-wrap{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
    .tp-ceil{flex:none;position:relative;z-index:3;padding:8px 10px;background:var(--wt-bar);border-bottom:.5px solid var(--wt-sep)}
    .tp-ceil-root{display:flex;align-items:center;gap:8px}
    .tp-lens{flex:1;display:flex;background:var(--wt-bg);border-radius:11px;padding:2px;min-width:0}
    .tp-lens button{flex:1;min-height:36px;border:0;border-radius:9px;background:transparent;color:var(--wt-muted);font:inherit;font-size:14px;cursor:pointer;white-space:nowrap}
    .tp-lens button.on{background:var(--wt-cell);color:var(--wt-text);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.1)}
    .tp-filter{flex:none;min-height:36px;padding:0 11px;border:0;border-radius:11px;background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
    .tp-roof{--k:#9aa3ad;position:relative;display:flex;align-items:center;gap:8px;min-height:54px;margin-top:calc(var(--edges,0) * 4px);padding:6px 6px 6px 4px;border-radius:15px;background:var(--wt-cell);box-shadow:0 1px 3px rgba(0,0,0,.08);cursor:pointer;touch-action:manipulation}
    .tp-roof .tp-edge{position:absolute;left:calc(var(--n) * 7px);right:calc(var(--n) * 7px);top:calc(var(--n) * -4px);height:12px;border-radius:12px 12px 0 0;background:var(--wt-cell);opacity:calc(.75 - var(--n) * .2);z-index:-1;box-shadow:0 -1px 2px rgba(0,0,0,.06)}
    .tp-up{flex:none;width:30px;height:38px;display:flex;align-items:center;justify-content:center;font-size:24px;color:var(--wt-muted)}
    .tp-roof-t{flex:1;min-width:0;line-height:1.3}
    .tp-roof-t b{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-roof-t span{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--wt-muted)}
    .tp-depth{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:48px;min-height:42px;border:0;border-radius:11px;background:color-mix(in srgb,var(--k) 16%,var(--wt-bg));color:var(--wt-text);font:inherit;cursor:pointer;line-height:1.1}
    .tp-depth b{font-size:16px}
    .tp-depth small{font-size:10px;color:var(--wt-muted)}
    .tp-glyph{flex:none;width:28px;height:28px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#fff;background:var(--k)}
    .tp-feed{position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;scroll-snap-type:y proximity;touch-action:pan-y;overscroll-behavior:contain;outline:none;
      background:radial-gradient(120% 60% at 50% 50%,color-mix(in srgb,var(--wt-green) 5%,transparent),transparent 70%),var(--wt-bg)}
    .tp-feed.in-r{animation:tpInR .3s cubic-bezier(.2,.8,.2,1)}
    .tp-feed.in-l{animation:tpInL .3s cubic-bezier(.2,.8,.2,1)}
    @keyframes tpInR{from{transform:translateX(36%);opacity:0}}
    @keyframes tpInL{from{transform:translateX(-36%);opacity:0}}
    .tp-pad{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:8px;min-height:40px;height:var(--half,40vh);padding:0 16px 12px;box-sizing:border-box}
    .tp-pad.bot{justify-content:flex-start;padding-top:8px}
    .tp-sum{font-size:12px;color:var(--wt-muted);letter-spacing:.02em;text-align:center}
    .tp-pill{min-height:32px;padding:0 14px;border:0;border-radius:16px;background:var(--wt-green);color:#fff;font:inherit;font-size:13px;font-weight:600;box-shadow:0 4px 14px rgba(7,193,96,.35);cursor:pointer}
    .tp-newbar{position:absolute;left:50%;top:10px;z-index:4;transform:translateX(-50%)}
    .tp-list{padding:0 12px}
    .tp-card{--k:#9aa3ad;--far:0;position:relative;margin:0 0 12px;padding:12px 14px 8px;border-radius:18px;background:var(--wt-cell);box-shadow:0 1px 3px rgba(0,0,0,.06);scroll-snap-align:center;cursor:pointer;
      opacity:calc(1 - var(--far) * .5);transform:scale(calc(1 - var(--far) * .035));transition:opacity .25s,transform .25s,box-shadow .35s;-webkit-tap-highlight-color:transparent}
    .tp-list .tp-card:nth-child(n+9){content-visibility:auto;contain-intrinsic-size:auto 220px}
    .tp-card.on{opacity:1;transform:none;box-shadow:0 0 0 1px color-mix(in srgb,var(--k) 55%,transparent),0 0 22px -2px color-mix(in srgb,var(--k) 55%,transparent),0 12px 30px -14px rgba(0,0,0,.4)}
    @property --tpa{syntax:'<angle>';inherits:false;initial-value:0deg}
    .tp-card.on::after{content:"";position:absolute;inset:-1px;border-radius:19px;padding:2px;pointer-events:none;
      background:conic-gradient(from var(--tpa),transparent 0deg,var(--k) 70deg,#bff5ff 110deg,var(--k) 150deg,transparent 220deg,transparent 360deg);
      -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;animation:tpSpin 3.6s linear infinite}
    @keyframes tpSpin{to{--tpa:360deg}}
    .tp-card.fresh{animation:tpFresh 1.6s ease-out}
    @keyframes tpFresh{0%{box-shadow:0 0 0 3px var(--wt-green)}100%{box-shadow:0 1px 3px rgba(0,0,0,.06)}}
    .tp-card.pending{opacity:.7}
    .tp-card.accepted{box-shadow:0 0 0 2px #e6a23c}
    .tp-card.full{cursor:default;scroll-snap-align:none;content-visibility:visible;opacity:1;transform:none}
    .k-note{--k:#3d8bfd}.k-question{--k:#e6a23c}.k-poll{--k:#6c63ff}.k-event{--k:#f0506e}.k-place{--k:#1fae6a}.k-echo{--k:#8e6cd8}.k-portal{--k:#00a2c7}.k-voice{--k:#07c160}.k-photo{--k:#f08a24}.k-link{--k:#0fb5ae}.k-file{--k:#8a8f98}.k-subject{--k:#07c160}.k-live{--k:#fa5151}
    .tp-hd{display:flex;align-items:center;gap:6px;min-width:0;font-size:13px;margin-bottom:6px}
    .tp-hd b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46%}
    .tp-hd time{margin-left:auto;flex:none;display:flex;align-items:center;gap:5px;font-size:12px;color:var(--wt-muted)}
    .tp-kp{flex:none;font-size:11px;font-weight:600;padding:1px 7px;border-radius:8px;color:var(--k);background:color-mix(in srgb,var(--k) 14%,transparent)}
    .tp-dot{flex:none;display:inline-block;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.5)}
    .tp-dots{display:inline-flex}
    .tp-dots .tp-dot{width:14px;height:14px;margin-left:-4px;box-shadow:0 0 0 1.5px var(--wt-cell)}
    .tp-dots .tp-dot:first-child{margin-left:0}
    .tp-live{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--wt-green);box-shadow:0 0 0 0 rgba(7,193,96,.6);animation:tpPing 1.8s infinite}
    @keyframes tpPing{70%{box-shadow:0 0 0 6px rgba(7,193,96,0)}100%{box-shadow:0 0 0 0 rgba(7,193,96,0)}}
    .tp-where{font-size:11px;color:var(--wt-muted);margin:-2px 0 6px;letter-spacing:.03em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-follows{font-size:12px;color:var(--wt-muted);margin:-2px 0 6px;padding-left:8px;border-left:2px solid var(--wt-sep);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-title{font-weight:700;font-size:17px;line-height:1.3;margin:0 0 6px;word-break:break-word}
    .tp-say{font-size:21px;font-weight:600;line-height:1.35;letter-spacing:-.01em;word-break:break-word;margin:2px 0 4px}
    .tp-text{font-size:15px;line-height:1.5;white-space:pre-wrap;word-break:break-word;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden;margin:2px 0}
    .tp-card.full .tp-text{display:block;-webkit-line-clamp:unset}
    .tp-ghost{display:flex;flex-direction:column;gap:6px;padding:4px 0}
    .tp-ghost i{height:12px;border-radius:6px;background:linear-gradient(90deg,var(--wt-bg),var(--wt-sep),var(--wt-bg));background-size:200% 100%;animation:tpShim 1.2s linear infinite}
    .tp-ghost i:last-child{width:60%}
    .tp-wait{font-size:13px;line-height:1.4;color:var(--wt-muted);padding:6px 0}
    @keyframes tpShim{to{background-position:-200% 0}}
    .tp-ph{position:relative;display:grid;gap:3px;margin:2px -4px 6px;border-radius:14px;overflow:hidden;background:var(--wt-bg)}
    .tp-ph.n2{grid-template-columns:1fr 1fr}.tp-ph.n3{grid-template-columns:2fr 1fr;grid-template-rows:1fr 1fr}.tp-ph.n4{grid-template-columns:1fr 1fr}
    .tp-ph.n3 img:first-child{grid-row:span 2}
    .tp-ph img{display:block;width:100%;height:100%;min-height:110px;object-fit:cover;background:linear-gradient(135deg,var(--wt-bg),var(--wt-sep));cursor:zoom-in}
    .tp-ph.n1 img{aspect-ratio:var(--ar,4/3);max-height:420px;min-height:0}
    .tp-ph.n2 img,.tp-ph.n4 img{aspect-ratio:1}
    .tp-ph img:not([data-full]){filter:saturate(1.05)}
    .tp-ph .tp-more-n{position:absolute;right:8px;bottom:8px;padding:2px 8px;border-radius:10px;background:rgba(0,0,0,.55);color:#fff;font-size:12px;pointer-events:none}
    .tp-ph img[data-video]{cursor:pointer;filter:brightness(.82)}
    .tp-ph .tp-play{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:rgba(0,0,0,.5);color:#fff;display:flex;align-items:center;justify-content:center;font-size:19px;pointer-events:none}
    .tp-vbox{position:absolute;inset:0;z-index:70;background:#000;display:flex;align-items:center;justify-content:center}
    .tp-vbox video{max-width:100%;max-height:100%}
    .tp-vbox button{position:absolute;top:max(10px,var(--lt-sat,0px));right:10px;width:40px;height:40px;border:0;border-radius:20px;background:rgba(255,255,255,.18);color:#fff;font-size:18px;cursor:pointer}
    .tp-mapline{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--wt-muted);margin:-2px 0 6px}
    .tp-voice{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:0 14px;border-radius:26px;border:0;margin:4px 0 6px;background:color-mix(in srgb,var(--k) 14%,var(--wt-bg));color:var(--wt-text);font:inherit;cursor:pointer}
    .tp-voice>span{flex:none;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--k);color:#fff;font-size:13px}
    .tp-voice em{flex:none;font-style:normal;font-size:13px;color:var(--wt-muted);font-variant-numeric:tabular-nums}
    .tp-wave{flex:1;display:flex;align-items:center;gap:2px;height:28px}
    .tp-wave i{flex:1;min-height:3px;border-radius:2px;background:var(--k);opacity:.35}
    .tp-wave i.on{opacity:1}
    .tp-lk{display:block;margin:2px -4px 6px;border-radius:14px;overflow:hidden;background:var(--wt-bg);color:var(--wt-text)}
    .tp-lk-img{position:relative;aspect-ratio:1.91/1;background:linear-gradient(135deg,color-mix(in srgb,var(--k) 25%,var(--wt-bg)),var(--wt-bg))}
    .tp-lk-img img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    .tp-lk-img img.x{display:none}
    .tp-lk-in{padding:9px 12px 10px}
    .tp-lk-site{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--wt-muted)}
    .tp-lk-site img{width:16px;height:16px;border-radius:4px}
    .tp-lk-site img.x{display:none}
    .tp-lk b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:15px;line-height:1.35;margin-top:3px}
    .tp-lk p{margin:3px 0 0;font-size:13px;line-height:1.4;color:var(--wt-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .tp-lk-acts{display:flex;gap:8px;padding:0 12px 10px}
    .tp-lk-acts button{flex:1;min-height:36px;border-radius:18px;border:1px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:13px;cursor:pointer}
    .tp-qbox{position:relative;padding:4px 0 2px;overflow:hidden}
    .tp-qbox::before{content:"?";position:absolute;right:-6px;top:-30px;font-size:120px;font-weight:800;color:var(--k);opacity:.1;pointer-events:none}
    .tp-q{position:relative;font-size:19px;font-weight:700;line-height:1.35;word-break:break-word}
    .tp-qst{display:inline-block;margin-top:8px;padding:3px 10px;border-radius:10px;font-size:12px;font-weight:600;color:var(--k);background:color-mix(in srgb,var(--k) 14%,transparent)}
    .tp-qst.open{animation:tpBreath 2.4s ease-in-out infinite}
    @keyframes tpBreath{50%{background:color-mix(in srgb,var(--k) 28%,transparent)}}
    .tp-ans{margin-top:8px;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,#1fae6a 12%,var(--wt-bg));font-size:13px;line-height:1.4}
    .tp-poll{display:flex;flex-direction:column;gap:6px;margin:6px 0 2px}
    .tp-opt{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;padding:0 12px;border-radius:12px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:14px;cursor:pointer;overflow:hidden;text-align:left}
    .tp-opt i{position:absolute;left:0;top:0;bottom:0;background:color-mix(in srgb,var(--k) 22%,transparent);transition:width .5s}
    .tp-opt.lead i{background:color-mix(in srgb,var(--k) 36%,transparent)}
    .tp-opt span,.tp-opt b{position:relative}
    .tp-opt.on{border-color:var(--k);font-weight:600}
    .tp-meta{font-size:12px;color:var(--wt-muted);margin-top:4px}
    .tp-ev{display:flex;gap:12px;align-items:center;margin:2px 0 6px}
    .tp-ev.past{opacity:.6}
    .tp-date{flex:none;width:56px;border-radius:12px;overflow:hidden;text-align:center;background:var(--wt-bg);box-shadow:0 1px 2px rgba(0,0,0,.08)}
    .tp-date small{display:block;background:var(--k);color:#fff;font-size:11px;font-weight:600;padding:2px 0;text-transform:uppercase}
    .tp-date b{display:block;font-size:24px;padding:3px 0 4px}
    .tp-ev .tp-title{margin:0 0 2px}
    .tp-count{display:inline-block;margin-top:3px;padding:1px 8px;border-radius:8px;font-size:12px;font-weight:600;color:var(--k);background:color-mix(in srgb,var(--k) 14%,transparent)}
    .tp-count.now{color:#fff;background:var(--k)}
    .tp-rsvp{display:flex;gap:6px;margin:6px 0 2px}
    .tp-rsvp button{flex:1;min-height:34px;border-radius:17px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:13px;cursor:pointer}
    .tp-rsvp button.on{background:var(--k);border-color:var(--k);color:#fff}
    .tp-mini{position:relative;height:150px;margin:2px -4px 6px;border-radius:14px;overflow:hidden;background:#dfe7df}
    .tp-mini img{position:absolute;width:256px;height:256px;max-width:none;pointer-events:none}
    :root[data-lt-theme=dark] .tp-mini img{filter:invert(1) hue-rotate(180deg) brightness(.9) contrast(.9)}
    .tp-mini .tp-pin{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-22px 0 0 -11px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--k,#f0506e);box-shadow:0 2px 6px rgba(0,0,0,.35);z-index:1}
    .tp-mini .tp-pin::after{content:"";position:absolute;left:7px;top:7px;width:8px;height:8px;border-radius:50%;background:#fff}
    .tp-mini-l{position:absolute;left:8px;bottom:8px;right:8px;z-index:1;display:flex;flex-direction:column;align-items:flex-start;pointer-events:none}
    .tp-mini-l b{padding:3px 9px;border-radius:9px;background:rgba(255,255,255,.92);color:#111;font-size:13px;box-shadow:0 1px 4px rgba(0,0,0,.18)}
    .tp-attr{position:absolute;right:4px;bottom:2px;z-index:1;font-size:9px;color:rgba(0,0,0,.55);background:rgba(255,255,255,.6);padding:0 3px;border-radius:3px;pointer-events:none}
    .tp-map{position:relative;height:260px;margin:4px -4px 8px;border-radius:14px;overflow:hidden;touch-action:none}
    .wt-card .tp-mini{width:236px;max-width:100%;height:130px;margin:0;border-radius:0}
    .wt-loc{cursor:pointer;padding:0!important;overflow:hidden}
    .wt-loc .wt-card-cap{display:flex;flex-direction:column;gap:2px}
    .wt-loc small{font-size:12px;opacity:.75}
    .wt-loc .live{color:var(--wt-green);font-weight:600}
    .wt-mapsheet{position:absolute;inset:0;z-index:60;display:flex;flex-direction:column;background:var(--wt-bg)}
    .wt-mapsheet-hd{display:flex;align-items:center;gap:8px;padding:calc(8px + var(--lt-sat,0px)) 12px 8px;background:var(--wt-cell);border-bottom:.5px solid var(--wt-sep)}
    .wt-mapsheet-hd button{min-width:44px;min-height:44px;border:0;background:none;color:var(--wt-text);font-size:26px;cursor:pointer}
    .wt-mapsheet-hd b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:17px}
    .wt-mapsheet-hd small{font-size:12px;opacity:.7;white-space:nowrap}
    .wt-mapsheet-map{flex:1;min-height:0}
    .wt-mapsheet-ft{display:flex;flex-direction:column;gap:8px;padding:12px 14px calc(12px + var(--lt-sab,0px));background:var(--wt-cell);border-top:.5px solid var(--wt-sep)}
    .wt-mapsheet-ft input{min-height:44px;padding:0 12px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit}
    .wt-mapsheet-ft button{min-height:44px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-weight:600;cursor:pointer}
    .wt-mapsheet-ft button.pri{background:var(--wt-green);border-color:var(--wt-green);color:#fff}
    .wt-mapsheet-ft .row{display:flex;gap:8px;align-items:center}
    .wt-mapsheet-ft .row>*{flex:1}
    .wt-mapsheet-ft .row>span{flex:none;font-size:13px;opacity:.8}
    .wt-mapsheet-ft .who{font-size:14px;line-height:1.45}
    .tp-echo{margin:4px 0 6px;padding:9px 11px;border-radius:12px;border-left:3px solid var(--k);background:var(--wt-bg);cursor:pointer;font-size:14px;display:flex;gap:10px;align-items:center}
    .tp-echo img{flex:none;width:44px;height:44px;border-radius:8px;object-fit:cover}
    .tp-echo.gone{color:var(--wt-muted);cursor:default}
    .tp-portal{position:relative;display:flex;gap:14px;align-items:center;margin:2px -4px 6px;padding:16px 14px;border-radius:14px;cursor:pointer;color:#fff;overflow:hidden;background:radial-gradient(120% 140% at 0% 0%,#7fe3ff,transparent 50%),linear-gradient(135deg,#062a40,#00a2c7 70%)}
    .tp-portal>span{flex:none;width:42px;height:42px;border-radius:50%;border:3px solid rgba(255,255,255,.9);box-shadow:0 0 18px rgba(127,227,255,.95),inset 0 0 12px rgba(255,255,255,.7);animation:tpOrb 3s ease-in-out infinite}
    @keyframes tpOrb{50%{transform:scale(1.08);box-shadow:0 0 28px rgba(127,227,255,1),inset 0 0 16px rgba(255,255,255,.9)}}
    .tp-portal small{display:block;opacity:.8;font-size:11px;text-transform:uppercase;letter-spacing:.08em}
    .tp-portal b{display:block;font-size:17px}
    .tp-portal em{display:block;font-style:normal;font-size:12px;opacity:.85;margin-top:2px}
    .tp-file{display:flex;gap:12px;align-items:center;width:100%;margin:2px 0 6px;padding:10px 12px;border-radius:12px;border:0;background:var(--wt-bg);color:var(--wt-text);font:inherit;text-align:left;cursor:pointer}
    .tp-file>span{flex:none;width:42px;height:48px;border-radius:8px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;box-sizing:border-box;background:linear-gradient(160deg,var(--k),color-mix(in srgb,var(--k) 60%,#000));color:#fff;font-size:10px;font-weight:700;letter-spacing:.04em}
    .tp-file b{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-file small{color:var(--wt-muted);font-size:12px}
    .tp-accepted{margin-top:4px;font-size:12px;font-weight:600;color:#e6a23c}
    .tp-ft{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;margin-top:6px;font-size:13px;color:var(--wt-muted)}
    .tp-heart,.tp-emo,.tp-act{border:0;background:transparent;color:var(--wt-muted);font:inherit;font-size:13px;padding:2px 8px;min-height:30px;border-radius:15px;cursor:pointer}
    .tp-heart.on{color:#fa5151}
    .tp-heart:disabled{cursor:default;opacity:.55}
    .tp-emo{background:var(--wt-bg)}
    .tp-emo.on{background:color-mix(in srgb,var(--wt-green) 18%,transparent);color:var(--wt-text)}
    .tp-emo.add{background:transparent;opacity:.7}
    .tp-emo-pick{display:inline-flex;gap:2px;padding:2px;border-radius:16px;background:var(--wt-bg)}
    .tp-emo-pick button{border:0;background:transparent;font-size:18px;min-width:32px;min-height:32px;cursor:pointer;border-radius:16px}
    .tp-deep{margin-left:auto;display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 4px 0 8px;border:0;border-radius:16px;background:transparent;color:var(--wt-muted);font:inherit;font-size:13px;cursor:pointer}
    .tp-deep em{display:none;font-style:normal;font-weight:600;color:var(--k);padding:0 6px}
    .tp-card.on .tp-deep{background:color-mix(in srgb,var(--k) 12%,transparent);color:var(--wt-text)}
    .tp-card.on .tp-deep em{display:inline}
    .tp-deep.pulse{animation:tpPulse 1.2s ease-out}
    @keyframes tpPulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--k) 70%,transparent)}100%{box-shadow:0 0 0 12px transparent}}
    .tp-subj{padding:14px 16px 10px}
    .tp-subj-bg{position:absolute;inset:0;border-radius:inherit;clip-path:inset(0 round 18px);background-size:cover;background-position:center;filter:blur(18px) saturate(1.3);opacity:.28;pointer-events:none}
    .tp-subj-in{position:relative}
    .tp-subj-t{font-size:22px;font-weight:800;letter-spacing:-.01em;line-height:1.25;word-break:break-word}
    .tp-subj-top{margin-top:6px;font-size:14px;line-height:1.4;color:var(--wt-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .tp-subj-top b{color:var(--wt-text);font-weight:600}
    .tp-subj-top .tp-dot{width:14px;height:14px;vertical-align:-2px}
    .tp-constel{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0 2px}
    .tp-constel span{display:inline-flex;align-items:center;gap:3px;font-size:12px;padding:2px 8px;border-radius:10px;color:var(--k);background:color-mix(in srgb,var(--k) 13%,transparent);font-weight:600}
    .tp-more{display:block;width:calc(100% - 24px);min-height:42px;margin:4px 12px 12px;border:1px dashed var(--wt-sep);border-radius:12px;background:transparent;color:var(--wt-link);font:inherit;cursor:pointer}
    .tp-empty{padding:24px 16px;color:var(--wt-muted);font-size:14px;line-height:1.55;text-align:center}
    /* In-place answers. A focused card grows two handles where the answer will really live:
       a slot right below it (same layer) and a tab on its right edge (the layer inside it). */
    .tp-list .tp-card:not(.full){transition:opacity .25s,transform .25s,box-shadow .35s,margin-bottom .22s}
    .tp-list .tp-card.on:not(.full):not(.answering){margin-bottom:58px}
    .tp-ans-al,.tp-ans-dp{position:absolute;display:none;align-items:center;justify-content:center;gap:8px;border:0;font:inherit;cursor:pointer;color:var(--wt-green);-webkit-tap-highlight-color:transparent}
    .tp-list .tp-card.on:not(.answering) .tp-ans-al,.tp-list .tp-card.on:not(.answering) .tp-ans-dp{display:flex;animation:tpAnsIn .22s ease-out}
    @keyframes tpAnsIn{from{opacity:0;transform:translateY(-4px)}}
    .tp-ans-al{left:0;right:0;bottom:-48px;height:38px;border-radius:14px;border:1.5px dashed color-mix(in srgb,var(--wt-green) 70%,transparent);background:color-mix(in srgb,var(--wt-green) 7%,var(--wt-bg));font-size:13px;font-weight:600}
    .tp-ans-al .tp-av{width:20px;height:20px;font-size:9px}
    .tp-ans-al small{font-weight:400;color:var(--wt-muted);max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-ans-dp{right:-11px;top:50%;width:30px;min-height:76px;margin-top:-38px;flex-direction:column;gap:4px;padding:8px 0;border-radius:15px 0 0 15px;background:var(--wt-green);color:#fff;box-shadow:-4px 0 14px -6px rgba(0,0,0,.35);font-size:11px;font-weight:700}
    .tp-ans-dp b{font-size:16px;line-height:1}
    .tp-ans-dp span{writing-mode:vertical-rl;letter-spacing:.08em}
    .tp-ans-dp em{font-style:normal;font-weight:600;opacity:.9}
    .tp-ans-al:hover,.tp-ans-dp:hover{filter:brightness(1.05)}
    .tp-subj .tp-ans-dp{right:-11px}
    .tp-top-slot{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;margin:0 0 12px;border-radius:14px;border:1.5px dashed color-mix(in srgb,var(--wt-green) 70%,transparent);background:color-mix(in srgb,var(--wt-green) 7%,var(--wt-bg));color:var(--wt-green);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
    .tp-host{margin:0 0 14px;animation:tpAnsIn .2s ease-out}
    .tp-host.top{margin:0 0 14px}
    .tp-host.deep{margin-left:28px;position:relative}
    .tp-host.deep::before{content:"";position:absolute;left:-20px;top:-14px;width:14px;height:40px;border-left:2px solid var(--wt-green);border-bottom:2px solid var(--wt-green);border-radius:0 0 0 8px;opacity:.6}
    .tp-inline .tp-sheet-in{max-height:none;overflow:visible;border-radius:16px;padding:0 12px 6px;border:2px solid var(--wt-green);box-shadow:0 10px 30px -16px rgba(0,0,0,.45)}
    .tp-inline .tp-sheet-hd{position:static;min-height:44px}
    .tp-inline .tp-bar{position:static}
    .tp-inline-hd{display:flex;align-items:center;gap:8px;min-width:0;font-size:13px;font-weight:600;color:var(--wt-green)}
    .tp-inline-hd .tp-av{width:20px;height:20px;font-size:9px}
    .tp-inline-hd small{color:var(--wt-muted);font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-rows .tp-host,.tp-room-root .tp-host{margin:6px 12px 12px calc(var(--d,0) * 16px + 12px)}
    .tp-rows .tp-host.deep,.tp-room-root .tp-host.deep{margin-left:calc(var(--d,0) * 16px + 40px)}
    .tp-room-root .tp-acts{padding:8px 4px 4px}
    .tp-mm{flex:none;position:relative;width:34px;height:30px}
    .tp-mm i{position:absolute;height:8px;border-radius:3px;background:currentColor}
    .tp-mm .a{left:0;top:2px;width:22px;opacity:.45}
    .tp-mm .g{border:1.5px dashed var(--wt-green);background:color-mix(in srgb,var(--wt-green) 22%,transparent)}
    .tp-mm.along .g{left:0;top:16px;width:22px;height:10px}
    .tp-mm.deeper .g{left:10px;top:16px;width:22px;height:10px}
    .tp-mm.deeper::before{content:"";position:absolute;left:4px;top:10px;width:5px;height:11px;border-left:1.5px solid var(--wt-muted);border-bottom:1.5px solid var(--wt-muted);border-radius:0 0 0 3px;opacity:.7}
    .tp-mm.topic .g{left:4px;top:4px;width:26px;height:22px;border-radius:6px}
    .tp-card.grab{transition:none!important;z-index:5}
    .tp-ghost-slot{position:relative;margin:-4px 0 12px;height:58px;border-radius:16px;border:2px dashed var(--wt-green);background:color-mix(in srgb,var(--wt-green) 10%,transparent);display:flex;align-items:center;justify-content:center;transition:margin-left .15s,opacity .15s;pointer-events:none}
    .tp-ghost-slot.deeper{margin-left:36px}
    .tp-ghost-slot.deeper::before{content:"";position:absolute;left:-24px;top:-10px;width:16px;height:36px;border-left:2px solid var(--wt-green);border-bottom:2px solid var(--wt-green);border-radius:0 0 0 8px;opacity:.7}
    .tp-ctx{position:fixed;z-index:90;min-width:180px;padding:6px;border-radius:12px;background:var(--wt-cell);box-shadow:0 10px 30px rgba(0,0,0,.25);border:.5px solid var(--wt-sep)}
    .tp-ctx button{display:flex;align-items:center;gap:10px;width:100%;min-height:38px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--wt-text);font:inherit;font-size:14px;cursor:pointer;text-align:left}
    .tp-ctx button:hover{background:var(--wt-bg)}
    .tp-room{padding:0 0 24px;background:var(--wt-bg)}
    .tp-path{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;padding:10px 14px 4px;font-size:12px;color:var(--wt-muted)}
    .tp-path button{border:0;background:transparent;color:var(--wt-link);font:inherit;padding:2px 4px;cursor:pointer;max-width:70vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-room-root{padding:6px 10px 0}
    .tp-room-hd{display:flex;align-items:center;gap:8px;padding:14px 14px 6px;font-size:13px;color:var(--wt-muted)}
    .tp-room-hd .tp-lens{flex:none;margin-left:auto}
    .tp-room-hd .tp-lens button{min-height:30px;padding:0 10px;font-size:12px}
    .tp-rows{background:var(--wt-cell);border-top:.5px solid var(--wt-sep);border-bottom:.5px solid var(--wt-sep)}
    .tp-row{position:relative;padding:0 0 0 calc(var(--d) * 16px);border-bottom:.5px solid var(--wt-sep)}
    .tp-row::before{content:"";position:absolute;left:calc(var(--d) * 16px - 8px);top:0;bottom:0;width:2px;background:color-mix(in srgb,var(--wt-green) 35%,transparent);display:var(--rail,none)}
    .tp-row .tp-card{margin:0;border-radius:0;box-shadow:none;background:transparent;padding:12px 14px 4px}
    .tp-row .tp-card.on::after{display:none}
    .tp-row.flash .tp-card{animation:tpFresh 1.6s ease-out}
    .tp-acts{display:flex;gap:6px;flex-wrap:wrap;padding:0 14px 10px}
    .tp-acts button{min-height:32px;padding:0 12px;border-radius:16px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:13px;cursor:pointer}
    .tp-acts button.pri{border-color:color-mix(in srgb,var(--wt-green) 60%,transparent);color:var(--wt-green);font-weight:600}
    .tp-acts button.open{background:color-mix(in srgb,var(--wt-green) 14%,transparent)}
    .tp-sheet{position:absolute;inset:0;z-index:55;background:rgba(0,0,0,.4);display:flex;align-items:flex-end}
    .tp-sheet-in{width:100%;max-height:92%;overflow:auto;background:var(--wt-cell);border-radius:18px 18px 0 0;padding:0 14px max(14px,var(--lt-sab,0px));box-sizing:border-box}
    .tp-sheet-hd{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;min-height:52px;background:var(--wt-cell)}
    .tp-sheet-hd b{flex:1;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-sheet-hd button{min-height:36px;padding:0 12px;border-radius:9px;border:0;background:transparent;color:var(--wt-text);font:inherit;cursor:pointer}
    .tp-sheet-hd button.pri{background:var(--wt-green);color:#fff;font-weight:600}
    .tp-place{position:relative;display:flex;flex-direction:column;gap:6px;margin:4px 0 12px;padding:10px;border-radius:16px;background:var(--wt-bg);user-select:none;touch-action:none}
    .tp-place .src{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;background:var(--wt-cell);font-size:13px;color:var(--wt-muted);min-width:0}
    .tp-place .src .ex{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-place .zones{display:grid;grid-template-columns:1fr 1fr;gap:6px}
    .tp-place .zone{position:relative;height:44px;border-radius:12px;border:2px dashed var(--wt-sep);cursor:pointer;transition:border-color .15s,background .15s}
    .tp-place .zone.along::after{content:"";position:absolute;left:10px;right:10px;top:50%;height:10px;margin-top:-5px;border-radius:4px;background:var(--wt-sep)}
    .tp-place .zone.deeper{margin-left:14px}
    .tp-place .zone.deeper::before{content:"";position:absolute;left:-14px;top:-8px;width:10px;height:28px;border-left:2px solid var(--wt-sep);border-bottom:2px solid var(--wt-sep);border-radius:0 0 0 6px}
    .tp-place .zone.deeper::after{content:"";position:absolute;left:10px;right:10px;top:50%;height:10px;margin-top:-5px;border-radius:4px;background:var(--wt-sep)}
    .tp-place .zone.on{border-color:var(--wt-green);background:color-mix(in srgb,var(--wt-green) 12%,transparent)}
    .tp-place .zone.on::after{background:var(--wt-green)}
    .tp-place .zone.deeper.on::before{border-color:var(--wt-green)}
    .tp-place-one{margin:4px 0 12px;padding:10px 12px;border-radius:14px;background:var(--wt-bg);display:flex;align-items:center;gap:10px;font-size:13px;color:var(--wt-muted)}
    .tp-subj-in-put{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;border:0;border-bottom:1.5px solid var(--wt-sep);padding:8px 2px;font:inherit;font-size:22px;font-weight:750;background:transparent;color:inherit;outline:none}
    .tp-subj-in-put:focus{border-color:var(--wt-green)}
    .tp-cv{display:flex;flex-direction:column;gap:10px;margin:0 0 10px}
    .tp-cv-media{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;border-radius:14px;overflow:hidden}
    .tp-cv-media.n1{grid-template-columns:1fr}
    .tp-cv-media.n2{grid-template-columns:1fr 1fr}
    .tp-cv-media .cell{position:relative;aspect-ratio:1;background:var(--wt-bg);overflow:hidden}
    .tp-cv-media.n1 .cell{aspect-ratio:var(--ar,1.333)}
    .tp-cv-media .cell img{width:100%;height:100%;object-fit:cover;display:block}
    .tp-cv-media .cell .vid{position:absolute;left:6px;bottom:6px;padding:1px 6px;border-radius:6px;background:rgba(0,0,0,.6);color:#fff;font-size:11px}
    .tp-cv-media .cell button,.tp-cv-x{position:absolute;top:6px;right:6px;width:26px;height:26px;border:0;border-radius:13px;background:rgba(0,0,0,.55);color:#fff;cursor:pointer;font-size:13px;z-index:2}
    .tp-cv-block{position:relative}
    .tp-cv-voice{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .tp-cv-voice span{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:16px;background:color-mix(in srgb,#f0a020 16%,var(--wt-bg));font-size:13px}
    .tp-cv-voice span button{border:0;background:transparent;color:var(--wt-muted);cursor:pointer}
    .tp-cv-text{width:100%;min-height:96px;border:0;border-radius:14px;padding:12px 14px;background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:16px;line-height:1.45;resize:vertical;box-sizing:border-box;outline:none}
    .tp-cv-count{position:absolute;right:10px;bottom:8px;font-size:11px;color:var(--wt-muted);pointer-events:none}
    .tp-cv-count.over{color:#e6a23c}
    .tp-cv-files{display:flex;flex-direction:column;gap:6px}
    .tp-cv-files .tp-file{margin:0}
    .tp-bar{position:sticky;bottom:0;z-index:3;display:flex;gap:4px;padding:8px 0 4px;background:var(--wt-cell);border-top:.5px solid var(--wt-sep);overflow-x:auto;scrollbar-width:none}
    .tp-bar button{flex:none;min-width:48px;height:50px;padding:0 4px;border-radius:12px;border:1px solid transparent;background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:17px;cursor:pointer;touch-action:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
    .tp-bar button small{font-size:10px;color:var(--wt-muted);line-height:1}
    .tp-bar button.on small{color:var(--wt-green)}
    .tp-bar button.on{border-color:var(--wt-green);color:var(--wt-green);background:color-mix(in srgb,var(--wt-green) 12%,var(--wt-bg))}
    .tp-bar button.rec{background:#fa5151;color:#fff}
    .tp-bar button.cancel{background:#999;color:#fff}
    .tp-bar button:hover{border-color:var(--wt-sep)}
    .tp-kind-chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--wt-muted)}
    .tp-vid{position:relative;display:block;width:100%;border-radius:14px;overflow:hidden;background:#000;margin:2px 0 6px}
    .tp-vid video,.tp-vid img{display:block;width:100%;max-height:70vh;object-fit:contain;background:#000}
    .tp-vid .play{position:absolute;left:50%;top:50%;width:54px;height:54px;margin:-27px 0 0 -27px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;pointer-events:none}
    .tp-kinds{display:flex;gap:6px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}
    .tp-kinds button{flex:none;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:60px;padding:7px 4px;border-radius:13px;border:1.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:11px;cursor:pointer}
    .tp-kinds button span{width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#fff;background:var(--k)}
    .tp-kinds button.on{border-color:var(--k);background:color-mix(in srgb,var(--k) 12%,var(--wt-bg));font-weight:600}
    .tp-in{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;border:1px solid var(--wt-sep);border-radius:11px;padding:10px 12px;font:inherit;font-size:16px;background:var(--wt-bg);color:inherit;resize:vertical}
    .tp-att{display:none}
    .tp-card{transition:opacity .18s,transform .22s}
    .tp-wrap.hold .tp-feed{opacity:.92}
    .tp-av{width:28px;height:28px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fff;flex:none;overflow:hidden;background:hsl(200,40%,45%)}
    .tp-av img{width:100%;height:100%;object-fit:cover}
    .tp-trust{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--wt-muted);margin-left:6px}
    .tp-trust b{color:var(--wt-text);font-weight:650}
    .tp-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}
    .tp-tools button{flex:1;min-height:44px;border-radius:11px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:14px;cursor:pointer;touch-action:none}
    .tp-tools button.cancel{color:#fa5151}
    .tp-pick-l{display:flex;flex-direction:column;gap:0;margin:0 0 10px;border-radius:12px;overflow:hidden;border:1px solid var(--wt-sep)}
    .tp-pick-l button{min-height:46px;border:0;border-bottom:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:15px;text-align:left;padding:0 12px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tp-pick-l button:last-child{border-bottom:0}
    .tp-pick-l button.on{font-weight:700;color:var(--wt-green)}
    .tp-seg{display:flex;background:var(--wt-bg);border-radius:10px;padding:2px;margin:0 0 12px}
    .tp-seg button{flex:1;min-height:34px;border:0;border-radius:8px;background:transparent;color:var(--wt-muted);font:inherit;font-size:13px;cursor:pointer}
    .tp-seg button.on{background:var(--wt-cell);color:var(--wt-text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}
    .tp-lbl{font-size:12px;color:var(--wt-muted);margin:4px 2px 6px}
    .wt-imp{flex:none;display:inline-flex;align-items:center;gap:1px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;font-size:11px;font-weight:600;line-height:18px;color:#fff;background:#b8b8b8;margin-left:6px}
    .wt-imp.l0{background:transparent;color:var(--wt-muted);padding:0 2px}
    .wt-imp.l1{background:#9cc9a8}.wt-imp.l2{background:#4fb36d}.wt-imp.l3{background:#22a35a}.wt-imp.l4{background:#0d8f4a}.wt-imp.l5{background:var(--wt-link)}
    .wt-tr-sum{padding:14px 16px 6px;font-size:15px;line-height:1.45}
    .wt-tr-sum b{font-size:28px;font-weight:600;margin-right:4px}
    .wt-tr-sum .wt-preview{white-space:normal}
    .wt-tr-refresh{float:right;min-width:44px;min-height:36px;border:0;background:transparent;color:var(--wt-link);font:inherit;font-size:14px;cursor:pointer}
    .wt-scope{display:grid;grid-template-columns:minmax(64px,30%) 1fr auto;align-items:center;gap:10px;min-height:44px;padding:0 16px;border-top:.5px solid var(--wt-sep);cursor:pointer;touch-action:manipulation}
    .wt-scope .nm{font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-scope .bar{position:relative;height:8px;border-radius:4px;background:var(--wt-bg);overflow:hidden}
    .wt-scope .bar u{position:absolute;inset:0 auto 0 0;background:var(--wt-sep)}
    .wt-scope .bar i{position:absolute;inset:0 auto 0 0;background:var(--wt-green);border-radius:4px}
    .wt-scope .n{font-size:13px;color:var(--wt-muted);font-variant-numeric:tabular-nums}
    .wt-scope-who{padding:4px 16px 10px;font-size:13px;color:var(--wt-muted);line-height:1.6}
    .wt-scope-who b{color:var(--wt-text);font-weight:500}
    .wt-find-hd{padding:12px 16px 4px;font-size:13px;color:var(--wt-muted);line-height:1.4}
    .wt-find-card{margin:8px 14px;padding:12px 14px;border-radius:10px;background:var(--wt-cell);border:.5px solid var(--wt-sep)}
    .wt-find-card .wt-find-top{display:flex;align-items:center;gap:10px;margin-bottom:8px}
    .wt-find-card .wt-find-top b{font-size:16px;font-weight:600}
    .wt-find-card .wt-find-rank{flex:none;min-width:28px;height:28px;border-radius:14px;background:var(--wt-bg);color:var(--wt-muted);font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center}
    .wt-find-card .wt-find-rank.top{background:var(--wt-green);color:#fff}
    .wt-find-card .wt-scope{padding-left:0;padding-right:0;border-top-color:transparent;min-height:36px}
    .wt-find-card .wt-scope + .wt-scope{border-top:.5px solid var(--wt-sep)}
    .wt-find-card .wt-find-go{width:100%;min-height:44px;margin-top:10px;border-radius:8px;border:0;background:var(--wt-green);color:#fff;font:inherit;font-weight:600;cursor:pointer}
    .wt-tags{display:flex;flex-wrap:wrap;gap:8px;padding:12px 16px}
    .wt-tag{min-height:36px;padding:0 14px;border-radius:18px;border:1px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:15px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .wt-tag.on{background:var(--wt-green);border-color:var(--wt-green);color:#fff}
    .wt-tag.sug:not(.on){border-style:dashed;border-color:var(--wt-green);color:var(--wt-green)}
    .wt-tag.add{color:var(--wt-link);border-style:dashed}
    .wt-tag-hints{padding:0 16px 12px;font-size:13px;color:var(--wt-muted);line-height:1.6}
    .wt-tag-hints b{color:var(--wt-text);font-weight:500}
    .wt-tr-quick{display:flex;gap:8px;padding:0 16px 12px}
    .wt-tr-quick button{flex:1;min-height:40px;border-radius:8px;border:1px solid var(--wt-sep);background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:15px;cursor:pointer}
    .wt-tr-quick button:disabled{opacity:.45;cursor:default}
    .wt-tr-go{padding:8px 16px 24px}
    .wt-tr-go button{width:100%;min-height:48px;border-radius:8px;border:0;background:var(--wt-green);color:#fff;font:inherit;font-weight:600;cursor:pointer}
    .wt-tr-go button:disabled{opacity:.45;cursor:default}
    .wt-cell select{flex:none;max-width:52%;min-height:36px;border:0;background:transparent;color:var(--wt-muted);font:inherit;font-size:15px;text-align:right;direction:rtl}
    .wt-cell small{display:block;font-size:12px;color:var(--wt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-note{padding:8px 16px;font-size:13px;color:var(--wt-muted);line-height:1.5}
    .wt-chat-search{flex:none;padding:8px 12px;background:var(--wt-bar);border-bottom:.5px solid var(--wt-sep)}
    .wt-chat-search input{width:100%;min-height:44px;border:0;border-radius:8px;padding:8px 12px;font:inherit;font-size:16px;background:var(--wt-cell);color:inherit;outline:none}
    .wt-draft{color:#fa5151}
    .wt-muted-dot{color:var(--wt-badge);font-size:10px;margin-left:4px}
    .wt-row-pin{flex:none;font-size:12px;color:var(--wt-muted)}
    .wt-quote{border-left:3px solid var(--wt-green);padding:4px 8px;margin-bottom:6px;opacity:.85;font-size:14px;cursor:pointer}
    .wt-quote-from{font-size:12px;color:var(--wt-muted);margin-bottom:2px}
    .wt-voice{display:flex;align-items:center;gap:8px;min-width:72px;max-width:220px;cursor:pointer;min-height:44px;padding:4px 0}
    .wt-voice-bar{flex:1;height:4px;background:rgba(0,0,0,.15);border-radius:2px;position:relative}
    .wt-msg-row.out .wt-voice-bar{background:rgba(0,0,0,.2)}
    .wt-voice-dur{font-size:13px;min-width:28px}
    .wt-emoji-panel{flex:none;display:none;padding:8px;border-top:.5px solid var(--wt-sep);background:var(--wt-bar);max-height:180px;overflow:auto}
    .wt-emoji-panel.open{display:block}
    .wt-emoji-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(40px,1fr));gap:4px}
    .wt-emoji-grid button{min-height:44px;min-width:44px;border:0;background:transparent;font-size:24px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .wt-emoji-grid button:active{opacity:.55}
    .wt-voice-hold{flex:1;min-height:44px;border-radius:6px;background:var(--wt-cell);display:flex;align-items:center;justify-content:center;font-size:15px;color:var(--wt-muted);user-select:none;touch-action:none}
    .wt-voice-hold.cancel{background:#fdecea;color:#fa5151}
    .wt-reply-bar{flex:none;display:none;padding:6px 12px;background:var(--wt-bar);border-top:.5px solid var(--wt-sep);align-items:center;gap:8px;font-size:14px}
    .wt-reply-bar.open{display:flex}
    .wt-reply-bar button{min-height:44px;min-width:44px;border:0;background:transparent;font:inherit;cursor:pointer}
    .wt-typing{font-size:12px;color:var(--wt-muted);text-align:center;width:100%}
    .wt-read-meta{font-size:11px;color:var(--wt-muted);padding:2px 4px 0}
    .wt-gav{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:2px;border-radius:4px;overflow:hidden;flex:none}
    .wt-gav-cell{display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#fff}
    .wt-sender-name{font-size:12px;color:var(--wt-muted);padding:0 4px 2px;max-width:calc(100% - 48px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-msg-row.out .wt-sender-name{text-align:right;margin-left:auto}
    .wt-mention-at{color:#576b95;font-weight:600}
    .wt-mention-me{background:rgba(250,81,81,.15);border-radius:2px}
    .wt-ginv-card{padding:10px;border:.5px solid var(--wt-sep);border-radius:8px;margin:4px 0;background:var(--wt-bg)}
    .wt-ginv-card button{margin-top:8px;min-height:44px;width:100%;border:0;border-radius:6px;background:var(--wt-green);color:#fff;font:inherit;font-weight:600}
    .wt-mention-pop{position:absolute;bottom:100%;left:0;right:0;max-height:160px;overflow:auto;background:var(--wt-cell);border:.5px solid var(--wt-sep);border-radius:8px;margin-bottom:4px;z-index:5}
    .wt-mention-pop button{display:block;width:100%;min-height:44px;border:0;border-bottom:.5px solid var(--wt-sep);background:transparent;text-align:left;padding:0 12px;font:inherit}
    .wt-compose{position:relative}
    .wt-bubble.wt-desk-bubble{background:var(--wt-cell);color:var(--wt-text);padding:0;border:.5px solid var(--wt-sep);border-radius:10px;max-width:min(100%,440px);overflow:hidden}
    .wt-msg-row.in .wt-bubble.wt-desk-bubble::before{border-right-color:var(--wt-cell)}
    .wt-msg-row.out .wt-bubble.wt-desk-bubble{background:var(--wt-cell);color:var(--wt-text)}
    .wt-msg-row.out .wt-bubble.wt-desk-bubble::after{border-left-color:var(--wt-cell)}
    .wt-desk{padding:12px 14px 14px;font-size:16px;line-height:1.4;background:var(--wt-cell);color:var(--wt-text)}
    .wt-desk-title{font-size:17px;font-weight:600;line-height:1.3;margin:0 0 6px}
    .wt-desk p{margin:6px 0;font-size:15px;line-height:1.4;color:var(--wt-text)}
    .wt-desk .wt-desk-muted{font-size:13px;color:var(--wt-muted)}
    .wt-desk-btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:8px;border-radius:8px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text);font:inherit;font-size:17px;font-weight:600;cursor:pointer;touch-action:manipulation}
    .wt-desk-btn.pri{background:var(--wt-green);color:#fff;border-color:var(--wt-green)}
    .wt-desk-btn:disabled{background:var(--wt-bg);color:var(--wt-muted);border-color:var(--wt-sep);cursor:default}
    .wt-desk-btn.pri:disabled{background:color-mix(in srgb,var(--wt-green) 45%,#fff);color:#fff}
    .wt-desk-btn:focus{outline:2px solid var(--wt-green);outline-offset:2px}
    .wt-desk-ok{display:inline-block;background:var(--wt-green);color:#fff;padding:4px 10px;border-radius:8px;font-weight:600;font-size:15px}
    .wt-desk-bar{height:8px;background:var(--wt-bg);border:0;border-radius:8px;overflow:hidden;margin-top:10px}
    .wt-desk-bar>i{display:block;height:100%;background:var(--wt-green);width:0}
    .wt-desk-bar>i.unk{width:36%;animation:wt-desk-ind 1.1s ease-in-out infinite}
    @keyframes wt-desk-ind{from{margin-left:0}to{margin-left:64%}}
    .wt-desk-banner{display:flex;align-items:flex-start;gap:8px;margin-top:10px;padding-top:10px;border-top:.5px solid var(--wt-sep);background:transparent;color:var(--wt-text);font-weight:400;font-size:15px;line-height:1.35;border-radius:0}
    .wt-info{flex:none;width:22px;height:22px;color:var(--wt-green)}
    .wt-form-sheet{position:absolute;inset:0;z-index:70;display:flex;flex-direction:column;background:var(--wt-bg);color:var(--wt-text);font:17px -apple-system,'PingFang SC','PingFang TC',sans-serif}
    .wt-form-sheet button,.wt-form-sheet input,.wt-form-sheet textarea{font-family:-apple-system,'PingFang SC','PingFang TC',sans-serif}
    .wt-form-hd{flex:none;display:flex;align-items:center;gap:8px;min-height:52px;padding:calc(8px + var(--lt-sat,0px)) 8px 8px;background:var(--wt-cell);border-bottom:.5px solid var(--wt-sep)}
    .wt-form-hd button{min-width:44px;min-height:44px;border:0;background:none;color:var(--wt-link);font:inherit;font-size:17px;font-weight:600;cursor:pointer}
    .wt-form-hd b{flex:1;min-width:0;font-size:17px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .wt-form-body{flex:1;min-height:0;overflow:auto;padding:12px 16px 8px;-webkit-overflow-scrolling:touch;font-size:17px;line-height:1.4}
    .wt-form-id b{font-size:17px}
    .wt-form-tid{font-size:15px;color:var(--wt-muted);margin-top:2px;word-break:break-all}
    .wt-form-who{font-size:16px;line-height:1.4;margin:0 0 12px;padding:12px 14px;background:var(--wt-cell);border:.5px solid var(--wt-sep);border-radius:10px}
    .wt-form-field{margin:0 0 10px;padding:12px 14px;background:var(--wt-cell);border:.5px solid var(--wt-sep);border-radius:10px}
    .wt-form-field .wt-fl{display:block;font-size:17px;font-weight:600;margin:0 0 8px}
    .wt-req{color:#c00;font-style:normal;font-weight:700;font-size:13px;margin-left:6px}
    .wt-form-hint{display:block;font-size:15px;color:var(--wt-muted);font-weight:400;margin-top:2px}
    .wt-form-field input[type=text],.wt-form-field input[type=number],.wt-form-field input[type=date],.wt-form-field textarea{width:100%;box-sizing:border-box;min-height:44px;font:inherit;font-size:17px;padding:10px 12px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text)}
    .wt-form-field textarea{min-height:88px;resize:vertical}
    .wt-form-opt{display:flex;align-items:center;gap:12px;min-height:44px;font-size:17px;font-weight:400;margin:4px 0}
    .wt-form-opt input{width:22px;height:22px;flex:none}
    .wt-sig{display:block;width:100%;height:140px;border-radius:10px;border:.5px solid var(--wt-sep);background:var(--wt-cell);touch-action:none}
    .wt-form-foot{flex:none;display:flex;gap:8px;padding:10px 16px calc(12px + var(--lt-sab,0px));background:var(--wt-cell);border-top:.5px solid var(--wt-sep)}
    .wt-form-foot button{flex:1;min-height:44px;border-radius:10px;font:inherit;font-size:17px;font-weight:600;cursor:pointer}
    .wt-form-foot button.pri,.wt-form-foot button:only-child{border:0;background:var(--wt-green);color:#fff}
    .wt-form-foot button.sec{border:.5px solid var(--wt-sep);background:var(--wt-bg);color:var(--wt-text)}
    .wt-form-foot button:disabled{opacity:.45}
    .wt-form-warn{font-size:17px;line-height:1.45}
    .wt-form-when{font-size:15px;line-height:1.3;color:var(--wt-muted);margin:0 0 8px}
    .wt-form-thumbs{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
    .wt-form-thumbs figure{margin:0;width:148px}
    .wt-form-thumbs img{width:96px;height:96px;object-fit:cover;border-radius:8px;background:#111}
    .wt-form-thumbs figcaption{font-size:13px;line-height:1.3;margin-top:4px}
    .wt-form-field select{min-height:44px;font:inherit;margin:0 8px 8px 0}
    .wt-sheet.open:has(.wt-desk-sheet){padding:0;gap:0}
    .wt-desk-sheet{flex:0 1 auto;min-height:0;max-height:100%;width:100%;display:flex;flex-direction:column;overflow:hidden;background:var(--wt-cell);color:var(--wt-text);border-radius:12px 12px 0 0}
    .wt-desk-sheet-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px 16px 8px;-webkit-overflow-scrolling:touch}
    .wt-desk-sheet h2{font-size:17px;margin:0 0 8px;font-weight:600}
    .wt-desk-sheet p{font-size:15px;line-height:1.4;margin:8px 0;color:var(--wt-text)}
    .wt-desk-sheet label{display:flex;gap:12px;align-items:flex-start;font-size:16px;line-height:1.35;margin:12px 0}
    .wt-desk-sheet input[type=checkbox]{width:22px;height:22px;flex:none;margin-top:2px}
    .wt-desk-sheet input[type=text],.wt-desk-sheet textarea{width:100%;font-size:16px;padding:10px 12px;border:.5px solid var(--wt-sep);border-radius:8px;box-sizing:border-box;background:var(--wt-cell);color:var(--wt-text)}
    .wt-desk-sheet-foot{flex:none;display:flex;flex-direction:column;gap:8px;padding:10px 16px calc(12px + var(--lt-sab,0px));border-top:.5px solid var(--wt-sep);background:var(--wt-cell)}
    .wt-desk-sheet-foot button{width:100%;min-height:44px;border-radius:8px;font:inherit;font-size:17px;font-weight:600;cursor:pointer;touch-action:manipulation}
    .wt-desk-sheet-foot button.pri{background:var(--wt-green);color:#fff;border:0}
    .wt-desk-sheet-foot button.pri:disabled{background:color-mix(in srgb,var(--wt-green) 45%,#fff);color:#fff}
    .wt-desk-sheet-foot button[data-cancel]{background:var(--wt-bg);color:var(--wt-text);border:.5px solid var(--wt-sep)}
    .wt-desk-pick{display:block;width:100%;text-align:left;min-height:44px;padding:10px 12px;margin:6px 0;border:.5px solid var(--wt-sep);border-radius:8px;background:var(--wt-cell);color:var(--wt-text);font:inherit;font-size:16px;font-weight:600;cursor:pointer}
    .wt-desk-pick.on{background:color-mix(in srgb,var(--wt-green) 14%,var(--wt-cell));border-color:var(--wt-green);color:var(--wt-text)}
  </style>
  <div class="wt">
    <header class="wt-hd" id="wt-hd"></header>
    <div class="wt-main" id="wt-main"></div>
    <nav class="wt-nav" id="wt-nav">
      <button type="button" data-tab="chats">
        <svg viewBox="0 0 26 26"><path d="M13 4C7.5 4 3 7.7 3 12.3c0 2.6 1.5 4.9 3.8 6.4L6 22l3.6-1.9c1.1.3 2.2.5 3.4.5 5.5 0 10-3.7 10-8.3S18.5 4 13 4z"/><circle class="wt-ico-cut" cx="9" cy="12.3" r="1"/><circle class="wt-ico-cut" cx="13" cy="12.3" r="1"/><circle class="wt-ico-cut" cx="17" cy="12.3" r="1"/></svg>
        <span>Chats</span><i class="wt-tab-badge wt-hidden" id="wt-tab-badge"></i>
      </button>
      <button type="button" data-tab="topic">
        <svg viewBox="0 0 26 26"><circle cx="6" cy="7" r="2.6"/><circle cx="18" cy="7" r="2.6"/><circle cx="12" cy="19" r="2.6"/><path d="M8.4 8.3 10.6 16.6M15.6 8.3 13.4 16.6M8.6 7h6.8"/></svg>
        <span>Interact</span>
      </button>
      <button type="button" data-tab="contacts">
        <svg viewBox="0 0 26 26"><circle cx="11" cy="9" r="4.2"/><path d="M3.5 21.5c.6-4 3.7-6.5 7.5-6.5s6.9 2.5 7.5 6.5z"/><path class="wt-ico-cut" d="M18 6.8a3.6 3.6 0 0 1 0 6.6M20.5 15.6c1.3 1 2.1 2.9 2.4 5.9"/></svg>
        <span>Contacts</span><i class="wt-tab-badge wt-hidden" id="wt-contacts-tab-badge"></i>
      </button>
      <button type="button" data-tab="me">
        <svg viewBox="0 0 26 26"><circle cx="13" cy="9" r="4.5"/><path d="M4.5 22c.7-4.3 4.1-7 8.5-7s7.8 2.7 8.5 7z"/></svg>
        <span>Me</span>
      </button>
    </nav>
    <input type="file" id="wt-file-media" class="wt-hidden" accept="image/*,video/*">
    <input type="file" id="wt-file-camera" class="wt-hidden" accept="image/*" capture="environment">
    <input type="file" id="wt-file-any" class="wt-hidden">
    <div class="wt-lightbox" id="wt-lightbox"><div class="wt-lb-stage" id="wt-lb-stage"></div><div class="wt-lb-n" id="wt-lb-n"></div><button type="button" class="wt-lb-x" id="wt-lb-x" aria-label="Close">✕</button></div>
    <div class="wt-sheet" id="wt-chats-sheet">
      <div class="wt-sheet-panel">
        <button type="button" id="wt-sheet-add">${esc(zhLabel("Add friend", "新增朋友", "添加朋友"))}</button>
        <button type="button" id="wt-sheet-new-group">${esc(zhLabel("New group", "發起群組", "发起群聊"))}</button>
        <button type="button" id="wt-sheet-scan">${esc(zhLabel("Scan", "掃一掃", "扫一扫"))}</button>
      </div>
      <button type="button" class="wt-sheet-cancel" id="wt-chats-sheet-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-thread-sheet">
      <div class="wt-sheet-panel">
        <button type="button" id="wt-sheet-stop-live" class="wt-hidden">${esc(zhLabel("Stop live location", "停止即時位置", "停止实时位置"))}</button>
        <button type="button" id="wt-sheet-contact">${esc(zhLabel("Contact info", "聯絡人資料", "联系人资料"))}</button>
        <button type="button" id="wt-sheet-group-info" class="wt-hidden">${esc(zhLabel("Group info", "群組資料", "群资料"))}</button>
        <button type="button" id="wt-sheet-report">${esc(zhLabel("Report", "投訴", "投诉"))}</button>
        <button type="button" id="wt-sheet-block" style="color:#fa5151">${esc(zhLabel("Block", "封鎖", "拉黑"))}</button>
      </div>
      <button type="button" class="wt-sheet-cancel" id="wt-thread-sheet-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-group-sheet">
      <div class="wt-sheet-panel">
        <button type="button" id="wt-group-mute">${esc(zhLabel("Mute", "訊息免打擾", "消息免打扰"))}</button>
        <button type="button" id="wt-group-pin">${esc(zhLabel("Pin to top", "置頂", "置顶"))}</button>
        <button type="button" id="wt-group-leave" style="color:#fa5151">${esc(zhLabel("Leave group", "退出群組", "退出群聊"))}</button>
      </div>
      <button type="button" class="wt-sheet-cancel" id="wt-group-sheet-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-msg-sheet">
      <div class="wt-sheet-panel">
        <button type="button" id="wt-msg-copy">${esc(zhLabel("Copy", "複製", "复制"))}</button>
        <button type="button" id="wt-msg-reply">${esc(zhLabel("Reply", "回覆", "回复"))}</button>
        <button type="button" id="wt-msg-forward">${esc(zhLabel("Forward", "轉發", "转发"))}</button>
        <button type="button" id="wt-msg-fav">${esc(zhLabel("Favorite", "收藏", "收藏"))}</button>
        <button type="button" id="wt-msg-recall">${esc(zhLabel("Recall", "撤回", "撤回"))}</button>
        <button type="button" id="wt-msg-hide">${esc(zhLabel("Delete for me", "刪除", "删除"))}</button>
      </div>
      <button type="button" class="wt-sheet-cancel" id="wt-msg-sheet-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-forward-sheet">
      <div class="wt-sheet-panel" id="wt-forward-list"></div>
      <button type="button" class="wt-sheet-cancel" id="wt-forward-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-chat-row-sheet">
      <div class="wt-sheet-panel">
        <button type="button" id="wt-chat-pin">${esc(zhLabel("Pin to top", "置頂", "置顶"))}</button>
        <button type="button" id="wt-chat-mute">${esc(zhLabel("Mute", "訊息免打擾", "消息免打扰"))}</button>
        <button type="button" id="wt-chat-delete">${esc(zhLabel("Delete chat", "刪除聊天", "删除聊天"))}</button>
      </div>
      <button type="button" class="wt-sheet-cancel" id="wt-chat-row-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
    <div class="wt-sheet" id="wt-card-pick-sheet">
      <div class="wt-sheet-panel" id="wt-card-pick-list"></div>
      <button type="button" class="wt-sheet-cancel" id="wt-card-pick-cancel">${esc(zhLabel("Cancel", "取消", "取消"))}</button>
    </div>
  </div>`;

for (const b of container.querySelectorAll(".wt-nav button")) {
  b.onclick = () => {
    mainTab = b.dataset.tab;
    if (mainTab === "chats") {
      if (screen !== "thread") screen = "list";
    } else {
      cur = null;
      curGid = null;
      if (mainTab === "contacts" && ["add", "newfriends", "followers", "myqr", "profile", "trust", "perms", "tags", "tag", "introduced", "blocked"].includes(screen)) { /* keep */ }
      if (mainTab === "topic") screen = ["troom", "tperson", "tsearch"].includes(screen) ? screen : "list";
      else if (mainTab === "me" && ["blocked"].includes(screen)) { /* keep */ }
      else screen = "list";
      attachOpen = false;
    }
    paintAll();
  };
}

function closeSheets() {
  for (const id of ["wt-chats-sheet", "wt-thread-sheet", "wt-msg-sheet", "wt-forward-sheet", "wt-chat-row-sheet", "wt-card-pick-sheet", "wt-group-sheet"]) {
    const el = $(id);
    if (el) el.classList.remove("open");
  }
}

$("wt-chats-sheet-cancel").onclick = () => closeSheets();
$("wt-thread-sheet-cancel").onclick = () => closeSheets();
$("wt-chats-sheet").onclick = (e) => { if (e.target === $("wt-chats-sheet")) closeSheets(); };
$("wt-thread-sheet").onclick = (e) => { if (e.target === $("wt-thread-sheet")) closeSheets(); };
const zoomMath = __wt_zoom();
bindLightbox();

$("wt-sheet-add").onclick = () => {
  closeSheets();
  mainTab = "contacts";
  screen = "add";
  paintAll();
};
$("wt-sheet-new-group").onclick = () => {
  closeSheets();
  mainTab = "chats";
  screen = "newgroup";
  newGroupPick = new Set();
  paintAll();
};
$("wt-sheet-group-info").onclick = () => {
  closeSheets();
  if (!curGid) return;
  screen = "groupinfo";
  paintAll();
};
$("wt-group-sheet-cancel").onclick = () => closeSheets();
$("wt-group-sheet").onclick = (e) => { if (e.target === $("wt-group-sheet")) closeSheets(); };
$("wt-group-pin").onclick = async () => {
  const gid = curGid;
  closeSheets();
  if (!gid) return;
  const st = await ensureState();
  if (st.pinned[gid]) delete st.pinned[gid];
  else st.pinned[gid] = Date.now();
  stateCache = st;
  await writeState({ pinned: st.pinned });
  paintChatsList();
};
$("wt-group-mute").onclick = async () => {
  const gid = curGid;
  closeSheets();
  if (!gid) return;
  const st = await ensureState();
  if (st.muted[gid]) delete st.muted[gid];
  else st.muted[gid] = 1;
  stateCache = st;
  await writeState({ muted: st.muted });
  paintChatsList();
};
$("wt-group-leave").onclick = async () => {
  const gid = curGid;
  closeSheets();
  if (!gid) return;
  if (!confirm("Leave this group?")) return;
  await leaveGroup(gid);
  curGid = null;
  screen = "list";
  paintAll();
};
$("wt-sheet-scan").onclick = async () => {
  closeSheets();
  try {
    const r = await kernel.cameraOpen({ plugin: "qr", title: "Scan WorldTalk card" });
    if (r && r.value) await handleScanned(r.value);
  } catch (e) {
    if (e && e.name === "AbortError") return;
    alert(String(e.message || e));
  }
};
/** A card (any form) opens their trust page; any other link opens outside; plain text goes to Add friend. */
async function handleScanned(raw) {
  const s = String(raw || "").trim();
  if (!s) return;
  const c = LT.QR && LT.QR.parseCard ? LT.QR.parseCard(s) : null;
  if (c && c.pub) {
    if (c.pub === kernel.id.pubHex) return alert(zhLabel("That is your own card.", "這是你自己的名片。", "这是你自己的名片。"));
    if (!c.tid) {
      const info = await kernel.trust.peerInfo(c.pub).catch(() => null);
      c.tid = (info && info.traceid) || "";
    }
    if (c.tid) return openTrust({ pub: c.pub, traceid: c.tid }, { back: "list", from: "qr" });
  }
  if (/^https?:\/\//i.test(s)) {
    if (confirm(zhLabel("Open this link?\n", "開啟此連結？\n", "打开此链接？\n") + s.slice(0, 200))) kernel.call("device.openUrl", s).catch((e) => alert(String((e && e.message) || e)));
    return;
  }
  mainTab = "contacts";
  screen = "add";
  addFriendHits = null;
  await paintAll();
  const q = $("wt-add-q");
  if (!q) return;
  q.value = c && c.tid ? c.tid : s;
  await runAddSearch();
}
$("wt-sheet-stop-live").onclick = () => {
  closeSheets();
  if (cur) stopLiveShare(cur.pub);
};
$("wt-sheet-contact").onclick = () => {
  closeSheets();
  if (!cur) return;
  profilePeer = cur;
  mainTab = "contacts";
  screen = "profile";
  paintAll();
};
$("wt-sheet-report").onclick = async () => {
  closeSheets();
  if (!cur) return;
  const peer = cur;
  await reportPeer(peer);
  if (!isBlocked(peer.pub) && confirm("Also block " + (peer.traceid || "this person") + "?")) {
    await blockPeer(peer);
    screen = "list";
    cur = null;
    paintAll();
  }
};
$("wt-sheet-block").onclick = async () => {
  closeSheets();
  if (!cur) return;
  const peer = cur;
  if (isBlocked(peer.pub)) {
    await unblockPeer(peer.pub);
    paintAll();
    return;
  }
  if (!confirm("Block " + (peer.traceid || "this person") + "? They can no longer reach you and their messages are hidden.")) return;
  await blockPeer(peer);
  screen = "list";
  cur = null;
  paintAll();
};

$("wt-file-camera").onchange = () => sendFileFromInput($("wt-file-camera"), true);

$("wt-msg-sheet-cancel").onclick = () => closeSheets();
$("wt-msg-sheet").onclick = (e) => { if (e.target === $("wt-msg-sheet")) closeSheets(); };
$("wt-forward-cancel").onclick = () => closeSheets();
$("wt-forward-sheet").onclick = (e) => { if (e.target === $("wt-forward-sheet")) closeSheets(); };
$("wt-chat-row-cancel").onclick = () => closeSheets();
$("wt-chat-row-sheet").onclick = (e) => { if (e.target === $("wt-chat-row-sheet")) closeSheets(); };
$("wt-card-pick-cancel").onclick = () => closeSheets();
$("wt-card-pick-sheet").onclick = (e) => { if (e.target === $("wt-card-pick-sheet")) closeSheets(); };

$("wt-msg-copy").onclick = async () => {
  const ctx = actionMsg;
  closeSheets();
  if (!ctx) return;
  const wt = parseWt(ctx.m.text);
  let t = ctx.m.text;
  if (wt && wt.wt === "text") t = wt.text;
  else if (wt) t = richPreview(ctx.m.text);
  try { await kernel.call("device.copy", String(t || "")); } catch { alert("Copy failed"); }
};
$("wt-msg-reply").onclick = () => {
  const ctx = actionMsg;
  closeSheets();
  if (!ctx || (!cur && !curGid)) return;
  pendingReply = { id: ctx.m.id, from: msgAuthorPub(ctx.m, cur), snippet: msgSnippet(ctx.m, cur) };
  updateReplyBar();
  const ta = $("wt-in");
  if (ta) ta.focus();
};
$("wt-msg-forward").onclick = () => {
  const ctx = actionMsg;
  if (!ctx) return;
  forwardPayload = ctx.m;
  closeSheets();
  openForwardPicker();
};
$("wt-msg-fav").onclick = async () => {
  const ctx = actionMsg;
  closeSheets();
  if (!ctx) return;
  const st = await ensureState();
  let favs = (st.favorites || []).slice();
  favs.push({ id: ctx.m.id, from: msgAuthorPub(ctx.m, cur || ctx.peer), ts: ctx.m.ts, text: ctx.m.text });
  if (favs.length > 500) favs = favs.slice(-500);
  st.favorites = favs;
  stateCache = st;
  await writeState({ favorites: favs });
};
$("wt-msg-recall").onclick = async () => {
  const ctx = actionMsg;
  closeSheets();
  if (!ctx || ctx.m.dir !== "out") return;
  if (!cur && !curGid) return;
  try {
    if (curGid) {
      const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
      await kernel.db.remove([...groupRoot(me, curGid), ctx.m.id]);
    } else {
      await kernel.db.remove([...(await myThread(cur)), ctx.m.id]);
    }
    const wt = parseWt(ctx.m.text);
    if (wt && (wt.wt === "file" || wt.wt === "voice") && validIncomingFilePath(wt.path, { pub: kernel.id.pubHex, traceid: kernel.id.traceid })) {
      await kernel.db.remove(wt.path).catch(() => {});
    }
    await paintThreadBody();
  } catch (e) {
    alert(String(e.message || e));
  }
};
$("wt-msg-hide").onclick = async () => {
  const ctx = actionMsg;
  closeSheets();
  if (!ctx || (!cur && !curGid)) return;
  const st = await ensureState();
  const hk = curGid || cur.pub;
  if (!st.hiddenMsgs[hk]) st.hiddenMsgs[hk] = {};
  st.hiddenMsgs[hk][ctx.m.id] = 1;
  stateCache = st;
  await writeState({ hiddenMsgs: st.hiddenMsgs });
  await paintThreadBody();
};

$("wt-chat-pin").onclick = async () => {
  const key = chatRowGid || chatRowPeer;
  closeSheets();
  if (!key) return;
  const st = await ensureState();
  if (st.pinned[key]) delete st.pinned[key];
  else st.pinned[key] = Date.now();
  stateCache = st;
  await writeState({ pinned: st.pinned });
  paintChatsList();
};
$("wt-chat-mute").onclick = async () => {
  const key = chatRowGid || chatRowPeer;
  closeSheets();
  if (!key) return;
  const st = await ensureState();
  if (st.muted[key]) delete st.muted[key];
  else st.muted[key] = 1;
  stateCache = st;
  await writeState({ muted: st.muted });
  paintChatsList();
};
$("wt-chat-delete").onclick = async () => {
  const key = chatRowGid || chatRowPeer;
  closeSheets();
  if (!key) return;
  const st = await ensureState();
  st.clearedAt[key] = Date.now();
  stateCache = st;
  await writeState({ clearedAt: st.clearedAt });
  paintChatsList();
};

async function ensureState() {
  if (!stateCache) {
    stateCache = await readState();
    for (const id of Object.keys(stateCache.remoteSeen || {})) remoteGoSeen.add(id);
  }
  return stateCache;
}

/** Inbox thread of a chat (key = peer pub or group id): read here → its banners go. */
function noticeThread(key) {
  return PUB_RE.test(key) ? "wt-" + key.slice(0, 16) : "wt-g-" + key.slice(0, 8);
}
async function markReadForThread(key, msgs) {
  let maxIn = 0;
  for (const m of msgs) {
    if (m.dir === "in" && m.ts > maxIn) maxIn = m.ts;
  }
  if (!maxIn) return;
  const st = await ensureState();
  const prev = st.read[key] || 0;
  if (maxIn <= prev) return;
  st.read[key] = maxIn;
  stateCache = st;
  await writeState({ read: st.read });
  kernel.call("notify.readThread", noticeThread(key)).catch(() => {});
}
async function markReadForPeer(peer, msgs) {
  return markReadForThread(peer.pub, msgs);
}

async function markReadReceipt(peer, msgs) {
  const st = await ensureState();
  if (!st.readReceipts) return;
  let maxIn = 0;
  for (const m of msgs) {
    if (m.dir === "in" && m.ts > maxIn) maxIn = m.ts;
  }
  if (!maxIn) return;
  const curMark = await kernel.db.resolveJSON([...theirThread(peer), "read"]).catch(() => null);
  const prevTs = curMark && typeof curMark.ts === "number" ? curMark.ts : 0;
  if (maxIn <= prevTs) return;
  const now = Date.now();
  if (now - lastReadReceiptWriteAt < READ_RECEIPT_WRITE_MS) return;
  lastReadReceiptWriteAt = now;
  await kernel.db.writeJSON([...(await myThread(peer)), "read"], { ts: maxIn });
}

async function loadPeerReadMarker(peer) {
  const st = await ensureState();
  if (!st.readReceipts) return 0;
  const j = await kernel.db.resolveJSON([...theirThread(peer), "read"]).catch(() => null);
  return j && typeof j.ts === "number" ? j.ts : 0;
}

function computeReadOnMsgId(msgs, readMarkerTs) {
  readOnMsgId = null;
  if (!readMarkerTs) return;
  for (const m of msgs) {
    if (m.dir === "out" && m.ts <= readMarkerTs) readOnMsgId = m.id;
  }
}

async function saveCurrentDraft() {
  const key = threadDraftKey();
  if (!key) return;
  const ta = $("wt-in");
  const v = ta ? String(ta.value || "") : "";
  const st = await ensureState();
  if (String(v).trim()) st.drafts[key] = v;
  else delete st.drafts[key];
  stateCache = st;
  await writeState({ drafts: st.drafts });
}

function msgSnippet(m, peer) {
  const wt = parseWt(m.text);
  if (wt && wt.wt === "text") return String(wt.text || "").slice(0, 80);
  return richPreview(m.text).slice(0, 80);
}

function msgAuthorPub(m, peer) {
  if (m && m.dir === "out") return kernel.id.pubHex;
  if (m && m.sender && m.sender.pub) return m.sender.pub;
  return (peer && peer.pub) || "";
}

function bindContextMenu(el, fn) {
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    fn(e);
  });
}

function scrollToMsg(msgId) {
  const el = $("wt-msgs") && $("wt-msgs").querySelector('[data-msg-id="' + msgId + '"]');
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
}

function sendTypingFrame() {
  if (screen !== "thread") return;
  const now = Date.now();
  if (now - lastTypingSentAt < TYPING_SEND_MS) return;
  lastTypingSentAt = now;
  if (curGid) {
    const st = stateCache;
    const g = st && st.groups && st.groups[curGid];
    if (!g) return;
    for (const m of g.members || []) {
      if (m.pub === kernel.id.pubHex) continue;
      kernel.peer.send(m.pub, { t: "worldtalk.typing", gid: curGid }, null, { live: true }).catch(() => {});
    }
    return;
  }
  if (!cur || isSelf(cur)) return;
  kernel.peer.send(cur.pub, { t: "worldtalk.typing" }, null, { live: true }).catch(() => {});
}

function isMutedKey(key) {
  return !!(stateCache && stateCache.muted && stateCache.muted[key]);
}
function isMutedPub(pub) { return isMutedKey(pub); }

async function isChatContactPub(pub) {
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  return (dir.people || []).some((p) => p.pub === pub && isContactRow(p));
}

function shouldMarkRead() {
  return mainTab === "chats" && screen === "thread" && (cur || curGid) && document.visibilityState === "visible";
}

function listRowsSignature(rows) {
  return rows.map((r) => `${r.kind || "dm"}:${r.gid || r.peer.pub}:${r.sortTs}:${r.unread}:${r.preview}:${r.pinned || 0}:${r.draft || ""}:${r.muted ? 1 : 0}`).join("|");
}

function refreshTypingHint() {
  const el = $("wt-typing-hint");
  if (!el) return;
  if (curGid) {
    const until = typingPeerUntil.get("g:" + curGid) || 0;
    el.classList.toggle("wt-hidden", until <= Date.now());
    return;
  }
  if (!cur) return;
  const until = typingPeerUntil.get(cur.pub) || 0;
  el.classList.toggle("wt-hidden", until <= Date.now());
}

async function openForwardPicker() {
  const box = $("wt-forward-list");
  if (!box) return;
  await buildListRows();
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const contacts = (dir.people || []).filter((p) => !isBlocked(p.pub) && isContactRow(p)).map(peerOf);
  const seen = new Set();
  const targets = [];
  for (const r of listRows) {
    if (seen.has(r.peer.pub)) continue;
    seen.add(r.peer.pub);
    targets.push(r.peer);
  }
  for (const p of contacts) {
    if (!seen.has(p.pub)) targets.push(p);
  }
  box.innerHTML = targets.map((p) => `<button type="button" data-fwd-pub="${esc(p.pub)}">${esc(displayNameSync(p.pub, p.traceid))}</button>`).join("");
  $("wt-forward-sheet").classList.add("open");
  for (const btn of box.querySelectorAll("[data-fwd-pub]")) {
    btn.onclick = () => forwardToPeer(btn.getAttribute("data-fwd-pub"));
  }
}

async function forwardToPeer(pub) {
  closeSheets();
  const m = forwardPayload;
  forwardPayload = null;
  if (!m || !pub) return;
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const rec = (dir.people || []).find((x) => x.pub === pub);
  const peer = rec ? peerOf(rec) : { pub, traceid: "" };
  if (!peer.traceid) {
    try {
      const info = await kernel.trust.peerInfo(pub);
      if (info && info.traceid) peer.traceid = info.traceid;
    } catch {}
  }
  if (!peer.traceid) { alert("Need contact traceid to forward"); return; }
  const wt = parseWt(m.text);
  try {
    if (!wt) {
      await postLive(await myThread(peer), m.text, peer.pub);
    } else if (wt.wt === "text") {
      await postLive(await myThread(peer), JSON.stringify({ wt: "text", text: wt.text }), peer.pub);
    } else if (wt.wt === "loc" || wt.wt === "card") {
      await postLive(await myThread(peer), m.text, peer.pub);
    } else if (wt.wt === "file" || wt.wt === "voice") {
      let bytes = await kernel.db.resolve(wt.path).catch(() => undefined);
      if (!bytes) bytes = await fetchFileBytes(wt.path);
      const attId = Date.now() + "-" + Math.random().toString(36).slice(2, 10);
      const root = await kernel.trust.chatRoot(peer.pub, peer.traceid);
      const path = [...root, "att", attId];
      await kernel.db.write(path, new Uint8Array(bytes), { kind: "file", name: wt.name, mime: wt.mime });
      const payload = Object.assign({}, wt, { path });
      await postLive(await myThread(peer), JSON.stringify(payload), peer.pub);
    }
  } catch (e) {
    alert(String(e.message || e));
  }
}

async function openContactCardPicker() {
  const box = $("wt-card-pick-list");
  if (!box || (!cur && !curGid)) return;
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const people = (dir.people || []).filter((p) => !isBlocked(p.pub) && isContactRow(p) && p.pub !== kernel.id.pubHex && (!cur || p.pub !== cur.pub));
  if (!people.length) {
    alert("No contacts to share");
    return;
  }
  box.innerHTML = people.map((p) => `<button type="button" data-card-pub="${esc(p.pub)}" data-card-tid="${esc(p.tid || "")}">${esc(displayNameSync(p.pub, p.tid))}</button>`).join("");
  $("wt-card-pick-sheet").classList.add("open");
  for (const btn of box.querySelectorAll("[data-card-pub]")) {
    btn.onclick = async () => {
      closeSheets();
      const tid = btn.getAttribute("data-card-tid");
      const pub = btn.getAttribute("data-card-pub");
      await postToCurrentThread(JSON.stringify({ wt: "card", tid, pub }));
      await paintThreadBody();
    };
  }
}

function updateReplyBar() {
  const bar = $("wt-reply-bar");
  const txt = $("wt-reply-text");
  if (!bar) return;
  if (!pendingReply) {
    bar.classList.remove("open");
    return;
  }
  bar.classList.add("open");
  if (txt) txt.textContent = pendingReply.snippet || "";
}

async function refreshPendingIncoming() {
  const st = await ensureState();
  const incoming = await kernel.call("people.incoming").catch(() => []);
  const pubs = [...new Set((incoming || []).map((t) => t && t.pub).filter(Boolean))];
  const mineByPub = {};
  await Promise.all(pubs.map(async (pub) => {
    mineByPub[pub] = await tagsOfPeer(pub).catch(() => []);
  }));
  const split = reqMath.split(incoming, mineByPub, [...FOLLOW_TAGS]);
  const rows = split.requests.filter((r) => !isBlocked(r.pub) && !isIncomingDismissed(st, r.pub, r.tags));
  const imps = rows.length ? await kernel.call("people.impressions", [rows.map((r) => r.pub)]).catch(() => ({})) : {};
  for (const r of rows) r.imp = imps[r.pub] || { level: 0, vouch: 0, mine: [] };
  // A thousand requests read best with the vouched-for first: circle backing, then recency.
  pendingIncomingRows = rows.sort((a, b) => (b.imp.vouch - a.imp.vouch) || (b.ts - a.ts));
  followerRows = split.followers.filter((r) => !isBlocked(r.pub)).sort((a, b) => b.ts - a.ts);
  paintContactsTabBadge();
}

async function buildListRowsInner() {
  stateCache = null;
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  roster = (dir.people || []).map(peerOf).filter((p) => !isBlocked(p.pub) && !isSelf(p)).concat([selfPeer()]);
  const st = await ensureState();
  const rows = [];
  await Promise.all(roster.map(async (peer) => {
    const msgs = await loadThreadFeeds(peer);
    const draft = (st.drafts && st.drafts[peer.pub]) || "";
    if (!msgs.length && !String(draft).trim() && !isSelf(peer)) return;
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    const preview = String(draft).trim()
      ? "[Draft] " + String(draft).replace(/\s+/g, " ").trim().slice(0, 60)
      : (last ? richPreview(last.text) : (isSelf(peer) ? ME_SEED_TEXT : ""));
    rows.push({
      kind: "dm",
      peer,
      last,
      preview,
      draft: String(draft).trim(),
      rel: last ? weChatListTime(last.ts) : "",
      unread: unreadCount(msgs, st.read[peer.pub]),
      sortTs: last ? last.ts : (isSelf(peer) ? 1 : 0),
      pinned: (st.pinned && st.pinned[peer.pub]) || 0,
      muted: !!(st.muted && st.muted[peer.pub]),
    });
  }));
  for (const gid of Object.keys(st.groups || {})) {
    await reconcileGroupFromOwner(gid).catch(() => {});
    const g = (await ensureState()).groups[gid];
    if (!g) continue;
    const msgs = await loadGroupThreadFeeds(gid);
    const draft = (st.drafts && st.drafts[gid]) || "";
    if (!msgs.length && !String(draft).trim() && !(g && g.joinedAt)) continue;
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    let preview = String(draft).trim()
      ? "[Draft] " + String(draft).replace(/\s+/g, " ").trim().slice(0, 60)
      : (last ? richPreview(last.text) : "");
    if (last && last.dir === "in" && last.sender) {
      preview = displayNameSync(last.sender.pub, last.sender.tid) + ": " + preview;
    } else if (last && last.dir === "out") {
      preview = "You: " + preview;
    }
    rows.push({
      kind: "group",
      gid,
      group: g,
      last,
      preview,
      draft: String(draft).trim(),
      rel: last ? weChatListTime(last.ts) : "",
      unread: unreadCount(msgs, st.read[gid]),
      sortTs: last ? last.ts : 0,
      pinned: (st.pinned && st.pinned[gid]) || 0,
      muted: !!(st.muted && st.muted[gid]),
    });
  }
  rows.sort((a, b) => {
    const ap = a.pinned || 0;
    const bp = b.pinned || 0;
    if (ap && !bp) return -1;
    if (!ap && bp) return 1;
    if (ap && bp && ap !== bp) return bp - ap;
    return b.sortTs - a.sortTs;
  });
  listRows = rows;
  paintTabBadge();
  await refreshPendingIncoming();
  return rows;
}

async function buildListRows() {
  if (listRowsInflight) {
    listRowsQueued = true;
    return listRowsInflight;
  }
  listRowsInflight = (async () => {
    try {
      return await buildListRowsInner();
    } finally {
      listRowsInflight = null;
      if (listRowsQueued) {
        listRowsQueued = false;
        await buildListRows();
      }
    }
  })();
  return listRowsInflight;
}

function paintNav() {
  const tabTxt = {
    chats: zhLabel("Chats", "聊天", "聊天"),
    topic: zhLabel("Interact", "交互", "交互"),
    contacts: zhLabel("Contacts", "通訊錄", "通讯录"),
    me: zhLabel("Me", "我", "我"),
  };
  for (const b of container.querySelectorAll(".wt-nav button")) {
    b.classList.toggle("on", b.dataset.tab === mainTab);
    const span = b.querySelector("span");
    if (span && tabTxt[b.dataset.tab]) span.textContent = tabTxt[b.dataset.tab];
  }
  // Tab bar stays up except while the keyboard is open (see applyKeyboardInset).
  const kb = kernel.env && kernel.env.kb;
  $("wt-nav").style.display = kb > 0 ? "none" : "flex";
  paintTabBadge();
}

function paintTabBadge() {
  const el = $("wt-tab-badge");
  if (!el) return;
  let n = 0;
  let dot = false;
  for (const r of listRows) {
    if (r.muted) { if (r.unread > 0) dot = true; continue; }
    n += r.unread || 0;
  }
  el.textContent = n > 99 ? "99+" : String(n);
  el.classList.toggle("wt-hidden", n <= 0 && !dot);
  if (n <= 0 && dot) el.textContent = "•";
}

function paintContactsTabBadge() {
  const el = $("wt-contacts-tab-badge");
  if (!el) return;
  const n = pendingIncomingRows.length;
  el.textContent = n > 99 ? "99+" : String(n);
  el.classList.toggle("wt-hidden", n <= 0);
}

function chevronBtn(id) {
  return `<div class="wt-hd-side"><button type="button" id="${id}" aria-label="Back"><svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 2L2 10l8 8"/></svg></button></div>`;
}

function paintHeader() {
  const hd = $("wt-hd");
  if (mainTab === "chats" && screen === "thread" && curGid) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    const title = g ? g.name : "Group";
    hd.innerHTML = `${chevronBtn("wt-back")}<div class="wt-title-wrap"><div style="min-width:0;text-align:center"><h1 id="wt-hd-title">${esc(title)}</h1><div class="wt-typing wt-hidden" id="wt-typing-hint">typing…</div></div></div>
      <div class="wt-hd-side right wt-hd-actions calls">${callBtns()}<button type="button" id="wt-more" aria-label="More">⋯</button></div>`;
    bindCallBtns(hd);
    $("wt-back").onclick = () => { saveCurrentDraft().catch(() => {}); pendingReply = null; curGid = null; screen = "list"; attachOpen = false; voiceMode = false; paintAll(); };
    refreshTypingHint();
    const ht = $("wt-hd-title");
    if (ht) ht.onclick = () => { screen = "groupinfo"; paintAll(); };
    $("wt-more").onclick = () => {
      const st = stateCache || {};
      $("wt-group-pin").textContent = (st.pinned && st.pinned[curGid]) ? zhLabel("Unpin", "取消置頂", "取消置顶") : zhLabel("Pin to top", "置頂", "置顶");
      $("wt-group-mute").textContent = (st.muted && st.muted[curGid]) ? zhLabel("Unmute", "取消靜音", "取消静音") : zhLabel("Mute", "訊息免打擾", "消息免打扰");
      $("wt-group-sheet").classList.add("open");
    };
    return;
  }
  if (mainTab === "chats" && screen === "thread" && cur) {
    hd.innerHTML = `${chevronBtn("wt-back")}<div class="wt-title-wrap"><div style="min-width:0;text-align:center"><h1>${esc(displayNameSync(cur.pub, cur.traceid))}${officialBadge(cur.pub)}</h1><div class="wt-typing wt-hidden" id="wt-typing-hint">typing…</div></div></div>
      <div class="wt-hd-side right wt-hd-actions calls"><span class="wt-dot wt-dot-gray" id="wt-hd-dot">●</span>${isSelf(cur) ? "" : callBtns()}<button type="button" id="wt-more" aria-label="More">⋯</button></div>`;
    bindCallBtns(hd);
    $("wt-back").onclick = () => { saveCurrentDraft().catch(() => {}); pendingReply = null; cur = null; screen = "list"; attachOpen = false; voiceMode = false; paintAll(); };
    refreshTypingHint();
    $("wt-more").onclick = () => {
      const stop = $("wt-sheet-stop-live");
      if (stop) stop.classList.toggle("wt-hidden", !liveShares.has(cur.pub));
      $("wt-sheet-group-info").classList.add("wt-hidden");
      for (const id of ["wt-sheet-contact", "wt-sheet-report", "wt-sheet-block"]) $(id).classList.toggle("wt-hidden", isSelf(cur));
      $("wt-sheet-block").textContent = isBlocked(cur.pub) ? zhLabel("Unblock", "解除封鎖", "解除拉黑") : zhLabel("Block", "封鎖", "拉黑");
      $("wt-thread-sheet").classList.add("open");
    };
    kernel.call("net.dotOf", cur.pub).then((dot) => {
      const el = $("wt-hd-dot");
      if (!el || !cur) return;
      el.className = "wt-dot wt-dot-" + (dot.color || "gray");
    }).catch(() => {});
    return;
  }
  if (mainTab === "chats" && screen === "newgroup") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>New group</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "chats" && screen === "groupinfo" && curGid) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(g ? g.name : "Group")}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "thread"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "add") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Add friend", "新增朋友", "添加朋友"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; addFriendHits = null; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "newfriends") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("New Friends", "新的朋友", "新的朋友"))}</h1><div class="wt-hd-side right"><button type="button" id="wt-chats-plus" aria-label="Add">+</button></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    const nfPlus = $("wt-chats-plus");
    if (nfPlus) nfPlus.onclick = () => $("wt-chats-sheet").classList.add("open");
    return;
  }
  if (mainTab === "contacts" && screen === "myqr") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("My QR", "我的 QR", "我的二维码"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "profile" && profilePeer) {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(displayNameSync(profilePeer.pub, profilePeer.traceid))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; profilePeer = null; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "trust" && trustPeer) {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Trust & tags", "信任與標籤", "信任与标签"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { mainTab = trustPeer.tab || "contacts"; screen = trustPeer.back || "list"; trustPeer = null; trustPick = null; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "perms" && profilePeer) {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("What they can access", "對方可存取的內容", "对方可访问的内容"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "profile"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "followers") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Followers", "關注者", "关注者"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "tags") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Tags", "標籤", "标签"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "tag") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(tagMeta(curTag).label)}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = tagBack === "trust" && trustPeer ? "trust" : tagBack === "list" ? "list" : "tags"; paintAll(); };
    return;
  }
  if (mainTab === "contacts" && screen === "introduced") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("People you may know", "你可能認識的人", "你可能认识的人"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (screen === "blocked") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Blocked", "已封鎖", "已屏蔽"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => {
      screen = mainTab === "me" && setPage === "privacy" ? "set" : "list";
      mainTab = mainTab === "me" ? "me" : "contacts";
      paintAll();
    };
    return;
  }
  if (mainTab === "topic" && ["troom", "tperson", "tsearch"].includes(screen)) {
    const t = { troom: zhLabel("Thread", "討論串", "讨论串"), tperson: "Who is this", tsearch: "Search" }[screen];
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${t}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "topic") {
    const seg = `<div class="wt-seg"><div>${[["topic", zhLabel("Topic", "話題", "话题")], ["live", "LIVE"]].map(([k, l]) =>
      `<button type="button" data-iv="${k}" class="${interactView === k ? "on" : ""}">${esc(l)}${k === "live" && lvCache.on ? "<i></i>" : ""}</button>`).join("")}</div></div>`;
    const place = `<div class="wt-hd-side" style="width:76px;justify-content:flex-start">${tpPlaceBtn()}</div>`;
    if (interactView === "live") {
      hd.innerHTML = `${place}${seg}<div class="wt-hd-side right" style="width:76px"><button type="button" class="wt-golive" id="lv-hd-go">${esc(zhLabel("Go LIVE", "開播", "开播"))}</button></div>`;
      $("lv-hd-go").onclick = () => goLive();
    } else {
      hd.innerHTML = `${place}${seg}<div class="wt-hd-side right" style="width:76px"><button type="button" id="tp-search" aria-label="Search">⌕</button></div>`;
    }
    for (const b of hd.querySelectorAll("[data-iv]")) b.onclick = () => { if (interactView !== b.dataset.iv) { interactView = b.dataset.iv; lvAuto = interactView === "live"; paintAll(); } };
    $("tp-place").onclick = (e) => tpPickPlace(e.currentTarget);
    if (interactView === "live") return;
    $("tp-search").onclick = () => { screen = "tsearch"; paintAll(); };
    return;
  }
  if (mainTab === "me" && screen === "favorites") {
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(zhLabel("Favorites", "收藏", "收藏"))}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { screen = "list"; paintAll(); };
    return;
  }
  if (mainTab === "me" && (screen === "meprof" || screen === "set")) {
    const t = screen === "meprof" ? zhLabel("Profile", "個人資料", "个人资料") : setPage ? SET_PAGES[setPage] : zhLabel("Settings", "設定", "设置");
    hd.innerHTML = `${chevronBtn("wt-back")}<h1>${esc(t)}</h1><div class="wt-hd-side"></div>`;
    $("wt-back").onclick = () => { if (screen === "set" && setPage) setPage = ""; else screen = "list"; paintAll(); };
    return;
  }
  const titles = {
    chats: zhLabel("Chats", "聊天", "聊天"),
    contacts: zhLabel("Contacts", "通訊錄", "通讯录"),
    me: zhLabel("Me", "我", "我"),
  };
  let right = "";
  if (mainTab === "chats" && screen === "list") {
    right = `<div class="wt-hd-side right"><button type="button" id="wt-chats-plus" aria-label="Add">+</button></div>`;
  } else {
    right = `<div class="wt-hd-side"></div>`;
  }
  hd.innerHTML = `<div class="wt-hd-side"></div><h1>${esc(titles[mainTab] || "WorldTalk")}</h1>${right}`;
  const plus = $("wt-chats-plus");
  if (plus) plus.onclick = () => $("wt-chats-sheet").classList.add("open");
}

function latestLiveTsByDir(msgs) {
  let inTs = 0;
  let outTs = 0;
  for (const m of msgs) {
    const wt = parseWt(m.text);
    if (!wt || wt.wt !== "live") continue;
    if (m.dir === "in" && m.ts > inTs) inTs = m.ts;
    if (m.dir === "out" && m.ts > outTs) outTs = m.ts;
  }
  return { in: inTs, out: outTs };
}

function renderPlainBubble(bubble, text, allowMention) {
  bubble.classList.add("plain");
  const t = String(text || "");
  if (allowMention && t.includes("@")) {
    appendMentionHtml(t, bubble);
    return;
  }
  if (t.length <= TEXT_SHOW_MAX) {
    bubble.textContent = t;
    return;
  }
  bubble.textContent = t.slice(0, TEXT_SHOW_MAX);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "wt-more";
  btn.textContent = "Show more";
  btn.onclick = () => {
    bubble.textContent = t;
  };
  bubble.appendChild(document.createElement("br"));
  bubble.appendChild(btn);
}

const lb = { items: [], index: 0, scale: 1, x: 0, y: 0, load: null, mode: "image", seq: 0 };
function closeLightbox() {
  const box = $("wt-lightbox");
  const stage = $("wt-lb-stage");
  if (stage) {
    const v = stage.querySelector("video");
    if (v) { try { v.pause(); } catch (e) {} }
  }
  if (box) box.classList.remove("open");
}
function paintLightboxImage() {
  const stage = $("wt-lb-stage");
  const img = stage && stage.querySelector("img");
  if (!img) return;
  img.style.transform = "translate(" + lb.x + "px," + lb.y + "px) scale(" + lb.scale + ")";
}
function showLightboxItem() {
  const stage = $("wt-lb-stage");
  const item = lb.items[lb.index];
  if (!stage) return;
  const old = stage.querySelector("video");
  if (old) { try { old.pause(); } catch (e) {} }
  stage.innerHTML = "";
  lb.scale = 1;
  lb.x = 0;
  lb.y = 0;
  const n = $("wt-lb-n");
  if (n) n.textContent = lb.items.length > 1 ? (lb.index + 1) + " / " + lb.items.length : "";
  if (!item) return;
  const seq = ++lb.seq;
  if (String(item.mime || "").startsWith("video/")) {
    lb.mode = "video";
    const v = document.createElement("video");
    v.controls = true;
    v.autoplay = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    if (item.thumb) v.poster = item.thumb;
    stage.appendChild(v);
    Promise.resolve(lb.load ? lb.load(item) : item.thumb).then((url) => {
      if (seq !== lb.seq || !url) return;
      v.src = url;
      v.play().catch(() => {});
    });
    return;
  }
  lb.mode = "image";
  const img = document.createElement("img");
  img.alt = item.name || "";
  img.draggable = false;
  if (item.thumb) img.src = item.thumb;
  stage.appendChild(img);
  Promise.resolve(lb.load ? lb.load(item) : item.thumb).then((url) => {
    if (seq !== lb.seq || !url) return;
    img.src = url;
  });
}
function stepLightbox(dir) {
  const next = lb.index + dir;
  if (next < 0 || next >= lb.items.length) return;
  lb.index = next;
  showLightboxItem();
}
function openLightboxItems(items, index, load) {
  const box = $("wt-lightbox");
  if (!box) return;
  lb.items = items || [];
  lb.index = Math.max(0, Math.min(lb.items.length - 1, index || 0));
  lb.load = load;
  box.classList.add("open");
  showLightboxItem();
}
function openLightbox(url) {
  openLightboxItems([{ mime: "image/jpeg", thumb: url }], 0, () => url);
}
function bindLightbox() {
  const stage = $("wt-lb-stage");
  const box = $("wt-lightbox");
  if (!stage || !box || stage.dataset.bound) return;
  stage.dataset.bound = "1";
  const pts = new Map();
  let pinchD = 0, pinchScale = 1, panX = 0, panY = 0, down = null, moved = 0, lastTap = 0;
  const point = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const sizes = () => {
    const img = stage.querySelector("img");
    return { vw: stage.clientWidth || 1, vh: stage.clientHeight || 1, iw: (img && img.offsetWidth) || 1, ih: (img && img.offsetHeight) || 1 };
  };
  stage.addEventListener("pointerdown", (e) => {
    if (!box.classList.contains("open")) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    pts.set(e.pointerId, point(e));
    moved = 0;
    if (pts.size === 1) { down = point(e); panX = lb.x; panY = lb.y; }
    else if (pts.size === 2 && lb.mode === "image") {
      const pair = [...pts.values()];
      pinchD = zoomMath.dist(pair[0], pair[1]);
      pinchScale = lb.scale;
    }
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    const p = point(e);
    pts.set(e.pointerId, p);
    moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    if (lb.mode !== "image") return;
    if (pts.size >= 2 && pinchD > 0) {
      const pair = [...pts.values()];
      lb.scale = zoomMath.pinch(pinchScale, pinchD, zoomMath.dist(pair[0], pair[1]));
      const s = sizes();
      const c = zoomMath.pan(0, 0, lb.x, lb.y, lb.scale, s.vw, s.vh, s.iw, s.ih);
      lb.x = c.x; lb.y = c.y;
      paintLightboxImage();
      e.preventDefault();
      return;
    }
    if (pts.size === 1 && down && lb.scale > 1.05) {
      const s = sizes();
      const c = zoomMath.pan(panX, panY, p.x - down.x, p.y - down.y, lb.scale, s.vw, s.vh, s.iw, s.ih);
      lb.x = c.x; lb.y = c.y;
      paintLightboxImage();
    }
    if (lb.mode === "image") e.preventDefault();
  });
  stage.addEventListener("pointerup", (e) => {
    const start = down;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinchD = 0;
    if (pts.size === 0 && start) {
      const p = point(e);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      if (lb.mode === "image") {
        const g = zoomMath.gesture(dx, dy, lb.scale);
        if (g === "close") closeLightbox();
        else if (g === "next") stepLightbox(1);
        else if (g === "prev") stepLightbox(-1);
        else if (moved < 14) {
          const now = Date.now();
          if (now - lastTap < 280) {
            lb.scale = zoomMath.doubleTap(lb.scale);
            if (lb.scale === 1) { lb.x = 0; lb.y = 0; }
            paintLightboxImage();
            lastTap = 0;
          } else lastTap = now;
        }
      } else if (start.y < stage.clientHeight * 0.35) {
        const g = zoomMath.gesture(dx, dy, 1);
        if (g === "close") closeLightbox();
        else if (g === "next") stepLightbox(1);
        else if (g === "prev") stepLightbox(-1);
      }
    }
    if (!pts.size) down = null;
  });
  stage.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); if (!pts.size) down = null; });
  stage.addEventListener("wheel", (e) => {
    if (!box.classList.contains("open") || lb.mode !== "image") return;
    e.preventDefault();
    lb.scale = zoomMath.wheel(lb.scale, e.deltaY);
    if (lb.scale === 1) { lb.x = 0; lb.y = 0; }
    else {
      const s = sizes();
      const c = zoomMath.pan(0, 0, lb.x, lb.y, lb.scale, s.vw, s.vh, s.iw, s.ih);
      lb.x = c.x; lb.y = c.y;
    }
    paintLightboxImage();
  }, { passive: false });
  // A sandboxed WKWebView iframe scrolls unless touchmove is cancelled.
  stage.addEventListener("touchmove", (e) => {
    if (box.classList.contains("open") && lb.mode === "image") e.preventDefault();
  }, { passive: false });
  const x = $("wt-lb-x");
  if (x) x.onclick = (e) => { e.stopPropagation(); closeLightbox(); };
  document.addEventListener("keydown", (e) => {
    if (!box.classList.contains("open")) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowRight") stepLightbox(1);
    if (e.key === "ArrowLeft") stepLightbox(-1);
  });
}

function renderFileCard(wt, dir, bubble, senderPeer) {
  bubble.classList.add("wt-card");
  if (dir === "in" && senderPeer && !validIncomingFilePath(wt.path, senderPeer)) {
    bubble.textContent = "Invalid attachment";
    return;
  }
  if (!validWtStrings(wt)) {
    bubble.textContent = "Invalid attachment";
    return;
  }
  const path = wt.path;
  const mime = String(wt.mime || "");
  const name = wt.name || "file";
  const size = wt.size || 0;
  const cap = document.createElement("div");
  cap.className = "wt-card-cap";
  cap.innerHTML = `<div>${esc(name)}</div><div style="opacity:.85;font-size:12px">${esc(fmtSize(size))}</div><div class="wt-file-status" style="font-size:12px;margin-top:4px"></div>`;
  bubble.appendChild(cap);
  const statusEl = cap.querySelector(".wt-file-status");
  const mediaWrap = document.createElement("div");
  bubble.insertBefore(mediaWrap, cap);

  async function showBytes(bytes) {
    statusEl.textContent = "";
    const url = blobUrlFor(path, bytes, mime);
    if (mime.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = name;
      img.onclick = () => openLightbox(url);
      mediaWrap.appendChild(img);
    } else if (mime.startsWith("video/")) {
      const vid = document.createElement("video");
      vid.src = url;
      vid.controls = true;
      mediaWrap.appendChild(vid);
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.className = "wt-card-btn";
      a.textContent = "Open";
      cap.appendChild(a);
    }
  }

  async function download() {
    statusEl.textContent = "Downloading…";
    try {
      const bytes = await fetchFileBytes(path, (t) => { statusEl.textContent = t; });
      await showBytes(bytes);
    } catch (e) {
      statusEl.textContent = String(e.message || e);
    }
  }

  (async () => {
    const local = await kernel.db.resolve(path).catch(() => undefined);
    if (local) {
      await showBytes(local);
      return;
    }
    if (mime.startsWith("image/") && size > 0 && size <= AUTO_PREVIEW_MAX && devPrefs().autoMedia) {
      await download();
      return;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wt-card-btn";
    btn.textContent = "Download";
    btn.onclick = () => download();
    cap.appendChild(btn);
  })();
}

function renderLocCard(wt, bubble) {
  bubble.classList.add("wt-card");
  const lat = Number(wt.lat);
  const lng = Number(wt.lng);
  if (!validLatLng(lat, lng) || !validWtStrings(wt)) {
    bubble.textContent = "Invalid location";
    return;
  }
  const label = String(wt.label || "").slice(0, 120);
  bubble.classList.add("wt-loc");
  bubble.innerHTML = tpMiniMap(lat, lng, "") + `<div class="wt-card-cap"><div>${esc(label || zhLabel("Pinned place", "已標記地點", "已标记地点"))}</div>
    <small>${esc(lat.toFixed(5))}, ${esc(lng.toFixed(5))}</small></div>`;
  bubble.onclick = () => showPlace({ lat, lng, label });
}

/** The latest fix only; tapping follows the share live on the OS map. */
function renderLiveCard(wt, bubble, peer) {
  bubble.classList.add("wt-card");
  const until = Number(wt.until) || 0;
  const ended = until <= Date.now();
  const lat = Number(wt.lat);
  const lng = Number(wt.lng);
  const hasPos = validLatLng(lat, lng);
  if ((wt.lat != null || wt.lng != null) && !hasPos) {
    bubble.textContent = "Invalid live location";
    return;
  }
  const hhmm = until ? new Date(until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  bubble.classList.add("wt-loc");
  bubble.innerHTML = (hasPos && !ended ? tpMiniMap(lat, lng, "") : "") + `<div class="wt-card-cap">
    <div>${ended ? esc(zhLabel("Live location ended", "即時位置已結束", "实时位置已结束")) : `<span class="live">● </span>${esc(zhLabel("Live location", "即時位置", "实时位置"))}`}</div>
    ${ended ? "" : `<small>${esc(zhLabel("until", "至", "至"))} ${esc(hhmm)} · ${esc(zhLabel("tap to follow", "點按即時追蹤", "点按实时追踪"))}</small>`}</div>`;
  if (peer) bubble.onclick = () => followLive(peer);
}

function renderTextRich(wt, bubble, peer, nameMap) {
  bubble.classList.add("plain");
  if (wt.re && wt.re.id) {
    const q = document.createElement("div");
    q.className = "wt-quote";
    let fromLabel = "…";
    if (wt.re.from === kernel.id.pubHex) fromLabel = "You";
    else if (peer && wt.re.from === peer.pub) fromLabel = displayNameSync(peer.pub, peer.traceid);
    else if (nameMap && nameMap.get(wt.re.from)) fromLabel = nameMap.get(wt.re.from);
    q.innerHTML = `<div class="wt-quote-from">${esc(fromLabel)}</div><div>${esc(wt.re.snippet || "")}</div>`;
    q.onclick = () => scrollToMsg(wt.re.id);
    bubble.appendChild(q);
  }
  const t = String(wt.text || "");
  if (curGid && t.includes("@")) {
    appendMentionHtml(t, bubble);
    return;
  }
  if (t.length <= TEXT_SHOW_MAX) {
    const span = document.createElement("span");
    span.textContent = t;
    bubble.appendChild(span);
    return;
  }
  bubble.appendChild(document.createTextNode(t.slice(0, TEXT_SHOW_MAX)));
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "wt-more";
  btn.textContent = "Show more";
  btn.onclick = () => { bubble.textContent = t; };
  bubble.appendChild(document.createElement("br"));
  bubble.appendChild(btn);
}

const remoteGoSeen = new Set();
function markRemoteGoSeen(id) {
  const key = String(id || "");
  if (!key || remoteGoSeen.has(key)) return;
  remoteGoSeen.add(key);
  ensureState().then((st) => {
    if (!st.remoteSeen) st.remoteSeen = {};
    if (st.remoteSeen[key]) return;
    st.remoteSeen[key] = Date.now();
    stateCache = st;
    return writeState({ remoteSeen: st.remoteSeen });
  }).catch(() => {});
}
function remoteScopeWords(scope) {
  if (scope === "app") return zhLabel("one open app", "一個打開的程式", "一个打开的程序");
  if (scope === "region") return zhLabel("one area of the screen", "畫面上的一塊", "画面上的一块");
  return zhLabel("the whole screen", "整個畫面", "整个画面");
}
async function shareScreenWith(peer, scope) {
  const to = { pub: peer.pub, tid: personTid(peer.pub, peer.traceid || peer.tid) };
  const body = { to };
  if (scope) { body.scope = scope.scope || "eus"; body.app = scope.app || null; body.rect = scope.rect || null; }
  return kernel.call("remote.share", body);
}
async function askRemoteHelp() {
  if (!cur || curGid) return;
  const scope = await kernel.call("remote.pick", { why: "help" });
  if (!scope) return;
  await postToCurrentThread(JSON.stringify({
    wt: "remote.help", scope: scope.scope || "eus", app: scope.app || null, rect: scope.rect || null,
  }));
}
function renderRemoteCard(wt, bubble, m, peer) {
  bubble.classList.add("wt-card");
  const words = remoteScopeWords(wt.scope);
  if (wt.wt === "remote.help" && m.dir === "in" && !curGid) {
    bubble.innerHTML = `<div>${esc(zhLabel("Can you look at their screen and help?", "可以看一下對方的畫面並幫忙嗎？", "可以看一下对方的画面并帮忙吗？"))} (${esc(words)})</div><button type="button">${esc(zhLabel("Yes, I'll look", "好，我來看看", "好，我来看看"))}</button>`;
    bubble.querySelector("button").onclick = async () => {
      try {
        await kernel.call("remote.acceptHelp", { to: { pub: peer.pub, tid: personTid(peer.pub, peer.traceid || peer.tid) }, scope: wt.scope, app: wt.app, rect: wt.rect });
        await postToCurrentThread(JSON.stringify({ wt: "remote.go", scope: wt.scope || "eus", app: wt.app || null, rect: wt.rect || null }));
      } catch (e) { alert(String(e.message || e)); }
    };
    return;
  }
  if (wt.wt === "remote.go" && m.dir === "in" && !curGid) {
    bubble.innerHTML = `<div>${esc(zhLabel("They're ready. You choose what they can see. Nothing starts until you say yes.", "對方準備好了。你決定讓對方看哪裡。你說可以之前不會開始。", "对方准备好了。你决定让对方看哪里。你说可以之前不会开始。"))} (${esc(words)})</div><button type="button">${esc(zhLabel("Share my screen", "分享我的畫面", "分享我的画面"))}</button>`;
    bubble.querySelector("button").onclick = () => {
      shareScreenWith(peer, wt).catch((e) => alert(String(e.message || e)));
    };
    markRemoteGoSeen(m.id);
    return;
  }
  bubble.textContent = wt.wt === "remote.help"
    ? zhLabel("You asked them to look at " + words + ".", "你請對方看" + words + "。", "你请对方看" + words + "。")
    : zhLabel("You said you would look.", "你說你會看看。", "你说你会看看。");
}
function renderGinvCard(wt, bubble) {
  bubble.classList.add("wt-card");
  const n = (wt.members || []).length;
  bubble.innerHTML = `<div class="wt-ginv-card"><div>Group invitation: ${esc(String(wt.name || "Group"))} (${n} members)</div>
    <button type="button">Join</button></div>`;
  bubble.querySelector("button").onclick = async () => {
    try {
      await joinGroupMeta({ gid: wt.gid, name: wt.name, owner: wt.owner, members: wt.members });
      await reconcileGroupFromOwner(wt.gid);
      openGroupThread(wt.gid);
    } catch (e) {
      alert(String(e.message || e));
    }
  };
}

function renderContactCard(wt, bubble, peer) {
  bubble.classList.add("wt-card");
  const tid = String(wt.tid || "?");
  const pub = String(wt.pub || "").toLowerCase();
  bubble.innerHTML = `<div class="wt-card-cap"><div>Contact card</div><div style="font-size:15px;margin-top:6px">${esc(tid)}</div></div>`;
  bubble.style.cursor = "pointer";
  bubble.onclick = async () => {
    const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
    const rec = (dir.people || []).find((x) => x.pub === pub && isContactRow(x));
    if (rec) {
      profilePeer = Object.assign({}, peerOf(rec), { tags: rec.tags || [] });
      mainTab = "contacts";
      screen = "profile";
      paintAll();
      return;
    }
    mainTab = "contacts";
    screen = "add";
    addFriendHits = null;
    paintAll();
    const q = $("wt-add-q");
    if (q) q.value = tid || pub;
    if (tid) await runAddSearch();
  };
}

function renderVoiceCard(wt, dir, bubble, senderPeer) {
  bubble.classList.add("wt-card");
  if (dir === "in" && senderPeer && !validIncomingFilePath(wt.path, senderPeer)) {
    bubble.textContent = "Invalid voice";
    return;
  }
  const path = wt.path;
  const mime = String(wt.mime || "audio/mp4");
  const dur = Number(wt.dur) || 1;
  const width = Math.min(220, 72 + dur * 4);
  bubble.style.minWidth = width + "px";
  const row = document.createElement("div");
  row.className = "wt-voice";
  row.innerHTML = `<span aria-hidden="true">▶</span><div class="wt-voice-bar"></div><span class="wt-voice-dur">${esc(String(Math.round(dur)))}"</span>`;
  bubble.appendChild(row);
  const statusEl = document.createElement("div");
  statusEl.style.fontSize = "12px";
  statusEl.style.opacity = "0.85";
  bubble.appendChild(statusEl);

  async function playBlob(bytes) {
    if (playingVoiceEl && playingVoiceEl !== row) {
      playingVoiceEl._audio && playingVoiceEl._audio.pause();
    }
    playingVoiceEl = row;
    const url = blobUrlFor(path, bytes, mime);
    let audio = row._audio;
    if (!audio) {
      audio = new Audio(url);
      row._audio = audio;
      audio.onended = () => { if (playingVoiceEl === row) playingVoiceEl = null; };
    }
    audio.currentTime = 0;
    audio.play().catch(() => alert("Playback failed"));
  }

  row.onclick = async () => {
    let bytes = await kernel.db.resolve(path).catch(() => undefined);
    if (!bytes) {
      statusEl.textContent = "Downloading…";
      try {
        bytes = await fetchFileBytes(path, (t) => { statusEl.textContent = t; });
      } catch (e) {
        statusEl.textContent = String(e.message || e);
        return;
      }
    }
    statusEl.textContent = "";
    await playBlob(bytes);
  };

  (async () => {
    const local = await kernel.db.resolve(path).catch(() => undefined);
    const size = Number(wt.size) || 0;
    if (local && size <= VOICE_AUTO_MAX) {
      row._bytes = local;
      return;
    }
    if (size > 0 && size <= VOICE_AUTO_MAX) {
      try {
        const bytes = await fetchFileBytes(path);
        row._bytes = bytes;
      } catch {}
    }
  })();
}

function uiLang() {
  return String((navigator.languages && navigator.languages[0]) || navigator.language || "en").slice(0, 32);
}
function localWhen(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n)) return "";
  try { return new Date(n).toLocaleString(); } catch (e) { return ""; }
}
function formWhen(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n)) return "";
  const d = new Date(n);
  const hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const k = calendarDay(n);
  if (k === "today" || k === "yesterday") return dayLabel(n) + " " + hm;
  if (/^zh/i.test(uiLang())) return (d.getMonth() + 1) + "/" + d.getDate() + " " + hm;
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return mon + " " + d.getDate() + " " + hm;
}
function kycSay(step) {
  if (step && step.say) return String(step.say);
  const n = step && step.n;
  const k = step && step.k;
  if (k === "doc_front") return zhLabel("Hold the front of your document in the frame.", "請把證件正面放進框內。", "请把证件正面放进框内。");
  if (k === "doc_back") return zhLabel("Hold the back of your document in the frame.", "請把證件背面放進框內。", "请把证件背面放进框内。");
  if (k === "doc_mrz_closeup") return zhLabel("Move closer so the lines of letters at the bottom fill the frame.", "請靠近，讓底部的字母行填滿框。", "请靠近，让底部的字母行填满框。");
  if (k === "face_center") return zhLabel("Look straight at the camera.", "請直視鏡頭。", "请直视镜头。");
  if (k === "turn_left") return zhLabel("Slowly turn your head to your left.", "請慢慢把頭轉向左邊。", "请慢慢把头转向左边。");
  if (k === "turn_right") return zhLabel("Slowly turn your head to your right.", "請慢慢把頭轉向右邊。", "请慢慢把头转向右边。");
  if (k === "look_up") return zhLabel("Slowly look up a little.", "請慢慢微微抬頭。", "请慢慢微微抬头。");
  if (k === "blink") return zhLabel("Blink once, slowly.", "請慢慢眨一次眼。", "请慢慢眨一次眼。");
  if (k === "smile") return zhLabel("Give a small smile.", "請輕輕微笑。", "请轻轻微笑。");
  if (k === "hold_doc_by_face") return zhLabel("Hold your document beside your face. Keep the numbers on screen.", "請把證件放在臉旁。請讓數字留在畫面裡。", "请把证件放在脸旁。请让数字留在画面里。");
  if (k === "show_fingers") return zhLabel("Hold up " + n + " fingers.", "請伸出 " + n + " 隻手指。", "请伸出 " + n + " 只手指。");
  if (k === "say_digits") return zhLabel("Say the numbers on the screen out loud.", "請大聲讀出螢幕上的數字。", "请大声读出屏幕上的数字。");
  return "";
}
function deskBtn(label, cls) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls || "wt-desk-btn";
  b.textContent = label;
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  return b;
}
function renderMenuBubble(wt, bubble, m, peer) {
  bubble.classList.add("wt-desk-bubble");
  const box = document.createElement("div");
  box.className = "wt-desk";
  box.setAttribute("data-desk", "menu");
  const sender = formSender(m, peer);
  const pub = m.dir === "out" ? kernel.id.pubHex : sender.pub;
  const self = m.dir === "out" || String(pub).toLowerCase() === String(kernel.id.pubHex).toLowerCase();
  bubble.appendChild(box);
  const opts = { now: Date.now(), me: kernel.id.pubHex, self: self };
  const paint = (gate) => {
    if (!box.isConnected) return;
    box.textContent = "";
    if (!gate || !gate.render) {
      const h = document.createElement("div");
      h.className = "wt-desk-title";
      h.textContent = zhLabel("Menu", "選單", "菜单");
      box.appendChild(h);
      const p = document.createElement("p");
      p.textContent = gate && gate.invalid
        ? zhLabel("This message could not be shown.", "這則訊息無法顯示。", "这条消息无法显示。")
        : zhLabel("This menu is hidden.", "這個選單已隱藏。", "这个菜单已隐藏。");
      box.appendChild(p);
      return;
    }
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    h.textContent = wt.title ? String(wt.title) : zhLabel("Menu", "選單", "菜单");
    box.appendChild(h);
    for (const it of wt.items) {
      const b = deskBtn(it.label);
      b.onclick = () => onMenuItem(it, sender);
      box.appendChild(b);
    }
  };
  if (self) {
    paint(desk.menuGate(wt, pub, Object.assign({ contact: true }, opts)));
    return;
  }
  isChatContactPub(pub).then((contact) => {
    paint(desk.menuGate(wt, pub, Object.assign({ contact: !!contact }, opts)));
  }).catch(() => paint({ collapsed: true, warn: "stranger" }));
}
async function onMenuItem(it, sender) {
  if ((!cur && !curGid) || !it) return;
  try {
    if (it.form) {
      const who = sender && sender.pub
        ? sender
        : (cur
          ? { pub: cur.pub, tid: cur.traceid || cur.tid || "", traceid: cur.traceid || cur.tid || "" }
          : { pub: kernel.id.pubHex, tid: kernel.id.traceid, traceid: kernel.id.traceid });
      const msgs = curGid ? await loadGroupThreadFeeds(curGid) : await loadThreadFeeds(cur);
      openFormSheet(it.form, who, msgs);
      return;
    }
    const text = typeof it.send === "string" ? it.send : JSON.stringify(it.send);
    await postToCurrentThread(text);
    threadJustSent = true;
    await paintThreadBody();
  } catch (e) { alert(String((e && e.message) || e)); }
}
function renderDeskBubble(wt, bubble, m, peer) {
  if (wt && wt.wt === "menu") {
    renderMenuBubble(wt, bubble, m, peer);
    return;
  }
  const pub = m.dir === "out" ? kernel.id.pubHex : ((m.sender && m.sender.pub) || (peer && peer.pub) || "");
  const gate = desk.accept(wt, pub);
  if (!gate.render) {
    if (gate.invalid) {
      bubble.classList.add("wt-desk-bubble");
      bubble.innerHTML = '<div class="wt-desk" data-desk="invalid"><div class="wt-desk-title">' + esc(zhLabel("Message", "訊息", "消息")) + '</div><p>' + esc(zhLabel("This message could not be shown.", "這則訊息無法顯示。", "这条消息无法显示。")) + "</p></div>";
      return;
    }
    renderPlainBubble(bubble, gate.preview || m.text, false);
    return;
  }
  bubble.classList.add("wt-desk-bubble");
  paintDesk(bubble, gate.wt, m.dir === "out" ? null : (peer || (m.sender || null)));
}
function paintDesk(bubble, wt, peer) {
  const box = document.createElement("div");
  box.className = "wt-desk";
  box.setAttribute("data-desk", wt.wt);
  if (wt.wt === "kyc.challenge") {
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    h.textContent = zhLabel("Verify your identity", "驗證身份", "验证身份");
    box.appendChild(h);
    const p = document.createElement("p");
    p.textContent = zhLabel("We will take a photo of your document and a few photos of you. Go slowly. You can retake one step.", "我們會拍一張證件照，以及幾張你做動作的照片。請慢慢來。其中一步可以重拍一次。", "我们会拍一张证件照，以及几张你做动作的照片。请慢慢来。其中一步可以重拍一次。");
    box.appendChild(p);
    const b = deskBtn(zhLabel("Start", "開始", "开始"), "wt-desk-btn pri");
    const exp = Number(wt.expires);
    const arm = () => {
      const dead = Date.now() >= exp;
      b.disabled = dead;
      if (dead) b.textContent = zhLabel("This check has expired", "這次驗證已過期", "这次验证已过期");
    };
    arm();
    const tid = setInterval(() => {
      if (!b.isConnected) { clearInterval(tid); return; }
      arm();
    }, 500);
    b.onclick = () => { if (Date.now() >= exp) { arm(); return; } startKyc(wt, peer); };
    box.appendChild(b);
  } else if (wt.wt === "kyc.progress") {
    box.classList.add("wt-desk-inline");
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    h.textContent = String(wt.text || wt.stage || "");
    box.appendChild(h);
  } else if (wt.wt === "kyc.result" || wt.wt === "intake.result") {
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    h.textContent = wt.wt === "kyc.result"
      ? zhLabel("Identity check", "身份驗證", "身份验证")
      : zhLabel("Hub submission", "Hub 提交", "Hub 提交");
    box.appendChild(h);
    if (wt.ok) {
      const badge = document.createElement("div");
      badge.className = "wt-desk-ok";
      badge.textContent = wt.wt === "kyc.result" ? zhLabel("Verified", "已驗證", "已验证") : zhLabel("Submitted", "已提交", "已提交");
      box.appendChild(badge);
      if (wt.personIdShort) {
        const p = document.createElement("p");
        p.className = "wt-desk-muted";
        p.textContent = zhLabel("Reference", "參考編號", "参考编号") + " " + wt.personIdShort;
        box.appendChild(p);
      }
    } else {
      const p = document.createElement("p");
      p.textContent = String(wt.reason || zhLabel("Not accepted.", "未通過。", "未通过。"));
      box.appendChild(p);
      if (wt.retryAt) {
        const w = document.createElement("p");
        w.textContent = zhLabel("Try again after", "請於此時間之後再試", "请在此时间之后再试") + " " + localWhen(wt.retryAt);
        box.appendChild(w);
      }
    }
  } else if (wt.wt === "intake.progress") {
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    h.textContent = String(wt.text || wt.stage || "");
    box.appendChild(h);
    const bar = document.createElement("div");
    bar.className = "wt-desk-bar";
    const fill = document.createElement("i");
    if (wt.pct == null || wt.pct === "") fill.className = "unk";
    else fill.style.width = Math.max(0, Math.min(100, Number(wt.pct))) + "%";
    bar.appendChild(fill);
    box.appendChild(bar);
    if (wt.keepOnline) {
      const ban = document.createElement("div");
      ban.className = "wt-desk-banner";
      ban.innerHTML = '<svg class="wt-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"></circle><circle cx="12" cy="8" r="1.3" fill="currentColor"></circle><path d="M12 11.2v5.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path></svg><span>'
        + esc(zhLabel("Keep WorldTalk open and online", "請保持 WorldTalk 開啟並連線", "请保持 WorldTalk 开启并联网")) + "</span>";
      box.appendChild(ban);
    }
  }
  bubble.appendChild(box);
}
async function blobBytes(blob) {
  if (blob instanceof Uint8Array) return blob;
  if (blob && typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  throw new Error("empty photo");
}
async function startKyc(wt, peer) {
  if (Date.now() >= Number(wt.expires)) return;
  const who = (peer && peer.pub) ? peer : cur;
  if (!who || !who.pub || curGid) return;
  try {
    const steps = (wt.steps || []).map((s) => Object.assign({}, s, { say: kycSay(s) }));
    const facing = String((steps[0] && steps[0].k) || "").startsWith("doc_") ? "environment" : "user";
    const r = await kernel.cameraOpen({
      plugin: "guided",
      title: zhLabel("Verify your identity", "驗證身份", "验证身份"),
      facing: facing,
      script: { id: wt.id, nonce: String(wt.nonce || ""), expires: Number(wt.expires), steps: steps, beats: wt.beats || [] },
      ui: {
        start: zhLabel("Start", "開始", "开始"),
        next: zhLabel("Next", "下一步", "下一步"),
        retake: zhLabel("Retake this step", "重拍這一步", "重拍这一步"),
      },
    });
    const value = r && r.value ? r.value : r;
    const shots = value && value.frames;
    if (!shots || !shots.length) throw new Error(zhLabel("No photos were taken.", "沒有拍到照片。", "没有拍到照片。"));
    const frames = [];
    let i = 0;
    const tid = who.traceid || who.tid || "";
    for (const f of shots) {
      i++;
      const bytes = await blobBytes(f.blob);
      const path = desk.formFileSegs(await kernel.trust.chatRoot(who.pub, tid), wt.id, "capture", i);
      await kernel.db.write(path, bytes, { kind: "file", name: "capture-" + i + ".jpg", mime: "image/jpeg" });
      if (kernel.pushClaim) Promise.resolve(kernel.pushClaim(path, { pub: who.pub, tid: tid })).catch(() => {});
      frames.push({ step: String(f.step || ""), path: path, ts: Number(f.ts) || Date.now() });
    }
    await postToCurrentThread(JSON.stringify({
      wt: "kyc.submit",
      id: wt.id,
      frames: frames,
      device: { cam: String((value.device && value.device.cam) || "") },
    }));
    threadJustSent = true;
    await paintThreadBody();
  } catch (e) {
    if (e && e.name === "AbortError") return;
    if (e && e.name === "ExpiredError") {
      alert(zhLabel("This check has expired.", "這次驗證已過期。", "这次验证已过期。"));
      return;
    }
    alert(String((e && e.message) || e));
  }
}
async function listMyHubItems() {
  const out = [];
  const seen = new Set();
  async function walk(path, depth) {
    if (depth > 4 || out.length >= 40) return;
    let names = [];
    try {
      names = LT.Sign && LT.Sign.hubNames ? await LT.Sign.hubNames(kernel, path) : await kernel.ledger.childrenOf(path);
    } catch (e) { names = []; }
    for (const n of names || []) {
      if (!n || String(n).charAt(0) === ".") continue;
      const segs = path.concat([String(n)]);
      const key = segs.join("\n");
      if (seen.has(key)) continue;
      seen.add(key);
      const ins = await kernel.db.inspect(segs).catch(() => null);
      const meta = await kernel.db.meta(segs).catch(() => null);
      const mine = !!(ins && ins.own && ins.own.hash);
      const runnable = kernel.canRun ? await kernel.canRun(segs).catch(() => false) : false;
      const kind = meta && meta.kind;
      if (mine && meta && kind !== "dir" && (kind === "app" || kind === "shelf" || kind === "work" || kind === "edition" || runnable || meta.name)) {
        out.push({ path: segs, title: String(meta.name || n), description: String((meta && (meta.description || meta.desc)) || "") });
      }
      if (out.length < 40) await walk(segs, depth + 1);
    }
  }
  await walk(["hub"], 0);
  return out;
}
function formSender(m, peer) {
  if (m && m.dir === "out") return { pub: kernel.id.pubHex, tid: kernel.id.traceid, traceid: kernel.id.traceid };
  const s = (m && m.sender) || peer || {};
  const pub = String(s.pub || (peer && peer.pub) || "").toLowerCase();
  const tid = personTid(pub, s.tid || s.traceid || (peer && (peer.traceid || peer.tid)) || "");
  return { pub: pub, tid: tid, traceid: tid };
}
function formForReply(msgs, id) {
  const want = String(id || "");
  if (!want || !msgs) return null;
  for (let i = 0; i < msgs.length; i++) {
    const row = parseWt(msgs[i].text);
    if (row && row.wt === "form" && String(row.id || "") === want) return row;
  }
  return null;
}
function renderFormBubble(wt, bubble, m, peer, form, msgs) {
  bubble.classList.add("wt-desk-bubble");
  const box = document.createElement("div");
  box.className = "wt-desk";
  box.setAttribute("data-desk", wt.wt);
  box.setAttribute("data-form-id", String(wt.id || ""));
  if (wt.wt === "form.reply") {
    const h = document.createElement("div");
    h.className = "wt-desk-title";
    const name = form && form.title ? String(form.title) : "";
    h.textContent = zhLabel("Submitted", "已提交", "已提交") + (name ? " · " + name : "");
    box.appendChild(h);
    const when = document.createElement("p");
    when.className = "wt-form-when";
    when.textContent = formWhen(wt.ts);
    box.appendChild(when);
    const b = deskBtn(zhLabel("Open", "開啟", "打开"), "wt-desk-btn pri");
    b.onclick = () => openSubmitted(wt, form);
    box.appendChild(b);
    bubble.appendChild(box);
    return;
  }
  const valid = desk.validate(wt);
  if (!valid.ok) {
    box.innerHTML = '<div class="wt-desk-title">' + esc(zhLabel("Form", "表單", "表单")) + '</div><p>' + esc(zhLabel("This message could not be shown.", "這則訊息無法顯示。", "这条消息无法显示。")) + "</p>";
    bubble.appendChild(box);
    return;
  }
  const sender = formSender(m, peer);
  const pub = m.dir === "out" ? kernel.id.pubHex : sender.pub;
  const self = m.dir === "out" || String(pub).toLowerCase() === String(kernel.id.pubHex).toLowerCase();
  bubble.appendChild(box);
  const opts = { now: Date.now(), me: kernel.id.pubHex, self: self };
  if (self) {
    paintFormCard(box, wt, desk.formGate(wt, pub, Object.assign({ contact: true }, opts)), sender, msgs);
    return;
  }
  isChatContactPub(pub).then((contact) => {
    if (!box.isConnected) return;
    paintFormCard(box, wt, desk.formGate(wt, pub, Object.assign({ contact: !!contact }, opts)), sender, msgs);
  }).catch(() => paintFormCard(box, wt, { collapsed: true, warn: "stranger" }, sender, msgs));
}
function formClosed(wt, msgs) {
  if (wt && wt.closed) return true;
  if (wt && Number.isFinite(Number(wt.expires)) && Date.now() >= Number(wt.expires)) return true;
  for (const m of msgs || []) {
    const row = parseWt(m.text);
    if (row && row.wt === "form.close" && String(row.id || "") === String(wt && wt.id || "")) return true;
  }
  return false;
}
function formReminded(wt, msgs) {
  for (const m of msgs || []) {
    const row = parseWt(m.text);
    if (row && row.wt === "form.remind" && String(row.id || "") === String(wt && wt.id || "")) return true;
  }
  return false;
}
function formPeople() {
  if (curGid) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    return ((g && g.members) || []).filter((m) => m.pub !== kernel.id.pubHex).map((m) => ({ pub: m.pub, tid: m.tid || m.traceid || "" }));
  }
  if (!cur || isSelf(cur)) return [];
  return [{ pub: cur.pub, tid: cur.traceid || cur.tid || "" }];
}
async function collectFormEvents(formId) {
  const want = String(formId || "");
  const events = [];
  function take(msgs) {
    for (const m of msgs || []) {
      const row = parseWt(m.text);
      if (!row || String(row.id || "") !== want) continue;
      const from = m.dir === "out" ? kernel.id.pubHex : ((m.sender && m.sender.pub) || "");
      if (!from || String(from).toLowerCase() === String(kernel.id.pubHex).toLowerCase()) continue;
      if (row.wt === "form.reply") events.push({ pub: String(from).toLowerCase(), phase: "submitted", ts: Number(row.ts) || m.ts || 0, reply: row });
      if (row.wt === "form.progress" && row.phase === "opened") events.push({ pub: String(from).toLowerCase(), phase: "opened", ts: Number(row.ts) || m.ts || 0 });
    }
  }
  if (curGid) {
    for (const p of formPeople()) {
      take(await loadThreadFeeds({ pub: p.pub, traceid: p.tid }).catch(() => []));
    }
    take(await loadGroupThreadFeeds(curGid).catch(() => []));
  } else if (cur) {
    take(await loadThreadFeeds(cur).catch(() => []));
  }
  const seen = new Map();
  for (const e of events) {
    const k = e.pub + ":" + e.phase;
    const prev = seen.get(k);
    if (!prev || (e.reply && !prev.reply) || (e.ts || 0) >= (prev.ts || 0)) seen.set(k, e);
  }
  return [...seen.values()];
}
function formStatusText(tr) {
  if (!tr || !tr.rows) return zhLabel("Sent", "已送出", "已送出");
  if (tr.rows.length <= 1 && !curGid) {
    const phase = (tr.rows[0] && tr.rows[0].phase) || "sent";
    if (phase === "submitted") return zhLabel("Submitted", "已提交", "已提交");
    if (phase === "opened") return zhLabel("Opened", "已開啟", "已打开");
    return zhLabel("Sent", "已送出", "已送出");
  }
  return zhLabel("Sent", "已送出", "已送出") + " " + tr.sent
    + " · " + zhLabel("Opened", "已開啟", "已打开") + " " + tr.opened
    + " · " + zhLabel("Submitted", "已提交", "已提交") + " " + tr.submitted;
}
function paintFormCard(box, wt, gate, sender, msgs) {
  box.innerHTML = "";
  const h = document.createElement("div");
  h.className = "wt-desk-title";
  h.textContent = gate.collapsed ? zhLabel("Form", "表單", "表单") : String(wt.title || "");
  box.appendChild(h);
  if (gate.collapsed) {
    const p = document.createElement("p");
    p.className = "wt-form-warn";
    p.setAttribute("data-form-warn", gate.warn || "stranger");
    p.textContent = gate.warn === "rate"
      ? zhLabel("Too many forms from this person right now. This one stays closed.", "這個人的表單太多，這一張先保持關閉。", "这个人的表单太多，这一张先保持关闭。")
      : zhLabel("This form is from someone who is not a contact. It stays closed.", "這張表單來自非聯絡人，保持關閉。", "这张表单来自非联系人，保持关闭。");
    box.appendChild(p);
    return;
  }
  const where = curGid ? "group" : "direct";
  if (gate.role !== "sender" && !desk.formFits(wt, where)) {
    const p = document.createElement("p");
    p.textContent = zhLabel("This form is only for a direct chat.", "這張表單只用於一對一聊天。", "这张表单只用于一对一聊天。");
    box.appendChild(p);
    return;
  }
  if (wt.intro) {
    const p = document.createElement("p");
    p.textContent = String(wt.intro).slice(0, 180);
    box.appendChild(p);
  }
  if (formReminded(wt, msgs) && !formClosed(wt, msgs)) {
    const r = document.createElement("p");
    r.className = "wt-form-when";
    r.textContent = zhLabel("Reminder", "提醒", "提醒");
    box.appendChild(r);
  }
  if (formClosed(wt, msgs)) {
    const c = document.createElement("p");
    c.className = "wt-form-when";
    c.textContent = zhLabel("Closed", "已關閉", "已关闭");
    box.appendChild(c);
  }
  if (gate.role === "sender") {
    const st = document.createElement("p");
    st.className = "wt-form-status";
    st.setAttribute("data-form-status", "");
    st.textContent = zhLabel("Sent", "已送出", "已送出");
    box.appendChild(st);
    collectFormEvents(wt.id).then((ev) => {
      if (!st.isConnected) return;
      st.textContent = formStatusText(desk.track(formPeople(), ev));
    }).catch(() => {});
  }
  const b = deskBtn(zhLabel("Open", "開啟", "打开"), "wt-desk-btn pri");
  b.onclick = () => {
    if (gate.role === "sender") openSenderSheet(wt, msgs);
    else openFormSheet(wt, sender, msgs);
  };
  box.appendChild(b);
}
async function postToPeer(peer, body) {
  const p = { pub: String(peer.pub || "").toLowerCase(), traceid: peer.traceid || peer.tid || "" };
  return postLive(await myThread(p), body, p.pub);
}
const formOpened = new Set();
function openFormSheet(wt, sender, msgs) {
  const host = container.querySelector(".wt") || container;
  const name = displayNameSync(sender.pub, sender.tid);
  const tid = sender.tid || sender.traceid || "";
  const groupVisible = wt.audience === "group";
  const who = groupVisible
    ? zhLabel(
      "Who receives this: " + name + ", and everyone in this group can see the answers.",
      "誰會收到：" + name + "，而且這個群組裡的人都能看到回答。",
      "谁会收到：" + name + "，而且这个群里的人都能看到回答。")
    : zhLabel(
      "Who receives this: only " + name + ". Your answers go back as a signed message to them. No one else gets a copy.",
      "誰會收到：只有 " + name + "。你的回答會以簽章訊息回給對方。其他人不會收到副本。",
      "谁会收到：只有 " + name + "。你的回答会以签名消息回给对方。其他人不会收到副本。");
  const el = document.createElement("div");
  el.className = "wt-form-sheet";
  el.setAttribute("data-form-sheet", "");
  el.innerHTML = '<div class="wt-form-hd"><button type="button" data-cancel>' + esc(zhLabel("Close", "關閉", "关闭")) + '</button><b>' + esc(wt.title || "") + '</b></div>'
    + '<div class="wt-form-body"><div class="wt-person" style="cursor:default"><span data-av></span><span class="nm">' + esc(name) + officialBadge(sender.pub) + '</span></div><div class="wt-form-tid">' + esc(zhLabel("TraceID", "TraceID", "TraceID")) + " " + esc(tid) + "</div>"
    + '<p class="wt-form-who">' + esc(who) + "</p>"
    + (wt.intro ? '<div class="wt-form-field"><p style="margin:0">' + esc(wt.intro) + "</p></div>" : "")
    + '<div data-fields></div></div>'
    + '<div class="wt-form-foot"><button type="button" class="pri" data-submit disabled>' + esc(wt.submitLabel || zhLabel("Submit", "提交", "提交")) + "</button></div>";
  host.appendChild(el);
  paintAvatar(el.querySelector("[data-av]"), sender.pub, tid);
  const close = () => { try { el.remove(); } catch (e) {} };
  el.querySelector("[data-cancel]").onclick = close;
  const fields = el.querySelector("[data-fields]");
  const values = {};
  const files = {};
  const dead = formClosed(wt, msgs);
  const openKey = String(wt.id || "") + ":" + String(sender.pub || "");
  if (!formOpened.has(openKey) && sender.pub && sender.pub !== kernel.id.pubHex) {
    formOpened.add(openKey);
    const note = { wt: "form.progress", v: 3, id: wt.id, phase: "opened", ts: Date.now() };
    if (desk.validate(note).ok) postToPeer(sender, JSON.stringify(note)).catch(() => {});
  }
  function reqMark(on) { return on ? ' <em class="wt-req">' + esc(zhLabel("Required", "必填", "必填")) + "</em>" : ""; }
  function fieldHead(f) {
    const wrap = document.createElement("div");
    wrap.className = "wt-form-field";
    wrap.setAttribute("data-k", f.k);
    const lab = document.createElement("div");
    lab.className = "wt-fl";
    lab.innerHTML = esc(f.label || f.k) + reqMark(!!f.required);
    if (f.hint) lab.innerHTML += '<span class="wt-form-hint">' + esc(f.hint) + "</span>";
    wrap.appendChild(lab);
    fields.appendChild(wrap);
    return wrap;
  }
  for (const f of wt.fields || []) {
    const wrap = fieldHead(f);
    if (f.type === "text" || f.type === "long" || f.type === "number" || f.type === "date") {
      const input = (f.type === "long" || f.k === "description") ? document.createElement("textarea") : document.createElement("input");
      if (input.tagName === "INPUT") input.type = f.type === "number" ? "number" : (f.type === "date" ? "date" : "text");
      input.maxLength = f.type === "long" || f.k === "description" ? desk.FORM_CAP.value : 500;
      input.setAttribute("data-k", f.k);
      input.addEventListener("input", () => { values[f.k] = input.value; sync(); });
      wrap.appendChild(input);
      if (f.k === "path") {
        listMyHubItems().then((items) => {
          if (!wrap.isConnected || !items.length) return;
          for (const it of items) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "wt-desk-pick";
            b.textContent = it.title;
            b.onclick = () => {
              input.value = it.path.join("/");
              values.path = input.value;
              const title = fields.querySelector("[data-k='title']");
              if (title && !title.value) { title.value = it.title; values.title = it.title; }
              const desc = fields.querySelector("[data-k='description']");
              if (desc && !desc.value && it.description) { desc.value = it.description; values.description = it.description; }
              sync();
            };
            wrap.appendChild(b);
          }
        }).catch(() => {});
      }
    } else if (f.type === "choice" || f.type === "multi") {
      for (const op of f.options || []) {
        const row = document.createElement("label");
        row.className = "wt-form-opt";
        const input = document.createElement("input");
        input.type = f.type === "choice" ? "radio" : "checkbox";
        input.name = "f-" + f.k;
        input.addEventListener("change", () => {
          if (f.type === "choice") values[f.k] = op;
          else {
            const picked = [...wrap.querySelectorAll("input:checked")].map((x) => x.dataset.op);
            values[f.k] = picked;
          }
          sync();
        });
        input.dataset.op = op;
        row.appendChild(input);
        row.appendChild(document.createTextNode(op));
        wrap.appendChild(row);
      }
    } else if (f.type === "check") {
      const row = document.createElement("label");
      row.className = "wt-form-opt";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.addEventListener("change", () => { values[f.k] = input.checked; sync(); });
      row.appendChild(input);
      row.appendChild(document.createTextNode(f.label || ""));
      const head = wrap.querySelector(".wt-fl");
      if (head) head.remove();
      wrap.insertBefore(row, wrap.firstChild);
      const mark = document.createElement("div");
      mark.className = "wt-fl";
      mark.innerHTML = reqMark(!!f.required);
      wrap.appendChild(mark);
    } else if (f.type === "signature") {
      const canvas = document.createElement("canvas");
      canvas.className = "wt-sig";
      canvas.width = 600;
      canvas.height = 280;
      wrap.appendChild(canvas);
      bindSignature(canvas, () => { files[f.k] = canvas; values[f.k] = "signed"; sync(); });
    } else if (f.type === "photo") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.hidden = true;
      const b = deskBtn(zhLabel("Add a photo", "加入照片", "加入照片"));
      b.onclick = () => input.click();
      input.onchange = () => {
        const file = input.files && input.files[0];
        if (!file) return;
        files[f.k] = file;
        values[f.k] = "sent";
        b.textContent = file.name || zhLabel("Photo added", "已加入照片", "已加入照片");
        sync();
      };
      wrap.appendChild(b);
      wrap.appendChild(input);
    } else if (f.type === "guided") {
      const b = deskBtn(zhLabel("Take photos", "拍照", "拍照"), "wt-desk-btn pri");
      b.onclick = async () => {
        if (dead) return;
        try {
          const facing = String((f.steps && f.steps[0] && f.steps[0].k) || "").startsWith("doc_") ? "environment" : "user";
          const r = await kernel.cameraOpen({
            plugin: "guided",
            title: wt.title || zhLabel("Photos", "照片", "照片"),
            facing: facing,
            script: { id: wt.id, nonce: String(f.nonce || ""), expires: Number(wt.expires) || (Date.now() + 300000), steps: f.steps || [], beats: f.beats || [] },
            ui: { start: zhLabel("Start", "開始", "开始"), next: zhLabel("Next", "下一步", "下一步"), retake: zhLabel("Retake this step", "重拍這一步", "重拍这一步") },
          });
          const value = r && r.value ? r.value : r;
          const shots = (value && value.frames) || [];
          if (!shots.length) throw new Error(zhLabel("No photos were taken.", "沒有拍到照片。", "没有拍到照片。"));
          files[f.k] = shots.map((shot) => ({ blob: shot.blob, step: shot.step, ts: shot.ts }));
          values[f.k] = "sent";
          values.cam = String((value.device && value.device.cam) || "");
          b.textContent = zhLabel("Photos taken", "已拍照", "已拍照");
          sync();
        } catch (e) {
          if (e && (e.name === "AbortError" || e.name === "ExpiredError")) return;
          alert(String((e && e.message) || e));
        }
      };
      wrap.appendChild(b);
    }
  }
  let consentBox = null;
  if (wt.consent && wt.consent.text) {
    const wrap = document.createElement("div");
    wrap.className = "wt-form-field";
    const p = document.createElement("p");
    p.textContent = wt.consent.text;
    wrap.appendChild(p);
    const row = document.createElement("label");
    row.className = "wt-form-opt";
    consentBox = document.createElement("input");
    consentBox.type = "checkbox";
    consentBox.setAttribute("data-consent", "");
    row.appendChild(consentBox);
    row.appendChild(document.createTextNode(zhLabel("I have read this and I agree", "我已閱讀並同意", "我已阅读并同意")));
    if (wt.consent.required) row.appendChild(Object.assign(document.createElement("em"), { className: "wt-req", textContent: zhLabel("Required", "必填", "必填") }));
    wrap.appendChild(row);
    consentBox.addEventListener("change", sync);
    fields.appendChild(wrap);
  }
  const submit = el.querySelector("[data-submit]");
  function filled(f) {
    const v = values[f.k];
    if (f.type === "check") return v === true;
    if (f.type === "multi") return Array.isArray(v) && v.length > 0;
    if (f.type === "number") return v !== "" && v != null && Number.isFinite(Number(v));
    if (f.type === "photo" || f.type === "signature" || f.type === "guided") return !!files[f.k];
    return String(v || "").trim().length > 0;
  }
  function sync() {
    const need = (wt.fields || []).filter((f) => f.required);
    const okFields = need.every(filled);
    const okConsent = !(wt.consent && wt.consent.required) || !!(consentBox && consentBox.checked);
    submit.disabled = dead || !okFields || !okConsent;
    if (dead) submit.textContent = zhLabel("This form has expired", "這張表單已過期", "这张表单已过期");
  }
  sync();
  submit.onclick = async () => {
    sync();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await sendFormReply(wt, sender, values, files, !!(consentBox && consentBox.checked));
      close();
      threadJustSent = true;
      if (curGid || (cur && cur.pub === sender.pub)) await paintThreadBody();
    } catch (e) {
      submit.disabled = false;
      alert(String((e && e.message) || e));
    }
  };
}
function bindSignature(canvas, onInk) {
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  let drawing = false;
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
  };
  canvas.addEventListener("pointerdown", (e) => {
    drawing = true;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    onInk();
  });
  canvas.addEventListener("pointerup", () => { drawing = false; });
}
async function sha256hex(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function storeFormFile(sender, id, k, n, bytes, mime) {
  const type = String(mime || "").toLowerCase();
  if (!desk.FORM_MIME[type]) throw new Error("unsupported file");
  if (bytes.byteLength > desk.FORM_CAP.file) throw new Error("file is too large");
  const thread = await kernel.trust.chatRoot(sender.pub, sender.tid || sender.traceid);
  const path = desk.formFileSegs(thread, id, k, n);
  const ext = type === "application/pdf" ? "pdf" : (type.split("/")[1] || "bin");
  await kernel.db.write(path, bytes, { kind: "file", name: k + "-" + n + "." + ext, mime: type });
  if (kernel.pushClaim) Promise.resolve(kernel.pushClaim(path, { pub: sender.pub, tid: sender.tid || sender.traceid })).catch(() => {});
  return { k: k, path: path, mime: type, size: bytes.byteLength, sha256: await sha256hex(bytes) };
}
async function sendFormReply(wt, sender, values, files, agreed) {
  const stored = [];
  const out = {};
  let n = 0;
  for (const f of wt.fields || []) {
    if (f.type === "guided") {
      const shots = files[f.k] || [];
      const frames = [];
      for (const shot of shots) {
        n++;
        const bytes = await blobBytes(shot.blob);
        stored.push(await storeFormFile(sender, wt.id, f.k, n, bytes, "image/jpeg"));
        frames.push({ step: String(shot.step || ""), ts: Number(shot.ts) || Date.now() });
      }
      out[f.k] = frames;
    } else if (f.type === "photo" || f.type === "signature") {
      const file = files[f.k];
      if (!file) continue;
      n++;
      const bytes = f.type === "signature"
        ? await blobBytes(await new Promise((res) => file.toBlob(res, "image/png")))
        : await blobBytes(file);
      const mime = f.type === "signature" ? "image/png" : (file.type || "image/jpeg");
      stored.push(await storeFormFile(sender, wt.id, f.k, n, bytes, mime));
      out[f.k] = "sent";
    } else if (f.type === "number") {
      if (values[f.k] !== "" && values[f.k] != null) out[f.k] = Number(values[f.k]);
    }
    else if (f.type === "check") out[f.k] = values[f.k] === true;
    else if (f.type === "multi") out[f.k] = values[f.k] || [];
    else out[f.k] = String(values[f.k] || "").slice(0, f.type === "long" ? desk.FORM_CAP.value : 500);
  }
  if (values.cam) out.cam = String(values.cam).slice(0, 160);
  const reply = {
    wt: "form.reply",
    v: 3,
    id: wt.id,
    values: out,
    files: stored,
    ts: Date.now(),
  };
  if (wt.consent) reply.consentAt = agreed ? Date.now() : 0;
  const check = desk.validate(reply);
  if (!check.ok) throw new Error(check.reason || "form");
  await postToPeer(sender, JSON.stringify(reply));
  if (wt.audience === "group" && curGid) await postToCurrentThread(JSON.stringify(reply));
}
function showAnswer(parent, label, value) {
  const row = document.createElement("div");
  row.className = "wt-form-field";
  const lab = document.createElement("div");
  lab.className = "wt-fl";
  lab.textContent = label;
  const p = document.createElement("p");
  p.textContent = value === true ? zhLabel("Yes", "是", "是") : value === false ? zhLabel("No", "否", "否") : String(value == null ? "" : value);
  row.appendChild(lab);
  row.appendChild(p);
  parent.appendChild(row);
}
function optionText(field, value) {
  const opts = (field && field.options) || [];
  const hit = opts.find((op) => String(op) === String(value));
  return hit != null ? String(hit) : String(value == null ? "" : value);
}
function stepCaption(field, stepKey) {
  const steps = (field && field.steps) || [];
  const row = steps.find((s) => s && s.k === stepKey);
  const say = row && row.say ? String(row.say) : kycSay(row || { k: stepKey });
  return say || "";
}
async function thumbFigure(file, caption) {
  const fig = document.createElement("figure");
  if (file && file.path) {
    const bytes = await kernel.db.resolve(file.path).catch(() => null);
    if (bytes && String(file.mime || "").indexOf("image/") === 0) {
      const img = document.createElement("img");
      img.alt = caption || "";
      img.src = URL.createObjectURL(new Blob([bytes], { type: file.mime || "image/jpeg" }));
      fig.appendChild(img);
    } else if (bytes) {
      const p = document.createElement("p");
      p.textContent = String(file.mime || "");
      fig.appendChild(p);
    }
  }
  if (caption) {
    const cap = document.createElement("figcaption");
    cap.textContent = caption;
    fig.appendChild(cap);
  }
  return fig;
}
async function openSubmitted(wt, form) {
  const host = container.querySelector(".wt") || container;
  const el = document.createElement("div");
  el.className = "wt-form-sheet";
  el.setAttribute("data-form-sheet", "");
  el.setAttribute("data-submitted", "");
  const title = (form && form.title) || zhLabel("Submitted", "已提交", "已提交");
  el.innerHTML = '<div class="wt-form-hd"><button type="button" data-cancel>' + esc(zhLabel("Close", "關閉", "关闭")) + '</button><b>' + esc(title) + "</b></div><div class='wt-form-body' data-body></div>";
  host.appendChild(el);
  el.querySelector("[data-cancel]").onclick = () => { try { el.remove(); } catch (e) {} };
  const body = el.querySelector("[data-body]");
  const chips = document.createElement("div");
  chips.className = "wt-status-chips";
  const chip = document.createElement("span");
  chip.textContent = zhLabel("Submitted", "已提交", "已提交") + (formWhen(wt.ts) ? " · " + formWhen(wt.ts) : "");
  chips.appendChild(chip);
  body.appendChild(chips);
  const values = wt.values || {};
  const files = wt.files || [];
  for (const f of (form && form.fields) || []) {
    const v = values[f.k];
    if (f.type === "guided" || f.type === "photo" || f.type === "signature") {
      const mine = files.filter((file) => file && file.k === f.k);
      const row = document.createElement("div");
      row.className = "wt-form-field";
      const lab = document.createElement("div");
      lab.className = "wt-fl";
      lab.textContent = f.label || "";
      const grid = document.createElement("div");
      grid.className = "wt-form-thumbs";
      row.appendChild(lab);
      row.appendChild(grid);
      body.appendChild(row);
      if (f.type === "guided") {
        const frames = Array.isArray(v) ? v : [];
        const n = Math.max(frames.length, mine.length);
        for (let i = 0; i < n; i++) {
          const frame = frames[i] || {};
          grid.appendChild(await thumbFigure(mine[i], stepCaption(f, frame.step)));
        }
      } else {
        for (const file of mine) grid.appendChild(await thumbFigure(file, ""));
      }
      continue;
    }
    if (f.type === "choice") {
      if (v == null || v === "") continue;
      showAnswer(body, f.label, optionText(f, v));
    } else if (f.type === "multi") {
      const list = Array.isArray(v) ? v : [];
      if (!list.length) continue;
      showAnswer(body, f.label, list.map((item) => optionText(f, item)).join(", "));
    } else if (f.type === "check") {
      showAnswer(body, f.label, v === true);
    } else if (v != null && String(v) !== "") {
      showAnswer(body, f.label, v);
    }
  }
  if (form && form.consent && Number(wt.consentAt)) {
    const agreed = document.createElement("p");
    agreed.textContent = zhLabel("Agreed", "已同意", "已同意") + " · " + formWhen(wt.consentAt);
    body.appendChild(agreed);
  }
}
async function sendFormTo(spec) {
  const to = (spec && spec.to) || {};
  const form = spec && spec.form;
  const valid = desk.validate(form);
  if (!valid.ok) throw new Error(valid.reason || "form");
  const gid = (spec && spec.gid) || to.gid || "";
  if (!desk.formFits(form, gid ? "group" : "direct")) throw new Error("scope");
  if (gid) {
    const st = await ensureState();
    const g = st.groups && st.groups[gid];
    if (!g) throw new Error("group");
    const me = { tid: kernel.id.traceid, pub: kernel.id.pubHex };
    await postGroupLive(groupRoot(me, gid), JSON.stringify(form), g.members, { retry: true });
    return { id: form.id };
  }
  const peer = { pub: String(to.pub || "").toLowerCase(), traceid: to.tid || to.traceid || "", tid: to.tid || to.traceid || "" };
  if (!/^[0-9a-f]{64}$/.test(peer.pub)) throw new Error("form needs a person");
  await postToPeer(peer, JSON.stringify(form));
  return { id: form.id };
}
async function postFormNotice(wt, kind) {
  const body = { wt: kind, v: 3, id: wt.id, ts: Date.now() };
  const check = desk.validate(body);
  if (!check.ok) throw new Error(check.reason || kind);
  await postToCurrentThread(JSON.stringify(body));
}
function openSenderSheet(wt, msgs) {
  const host = container.querySelector(".wt") || container;
  const el = document.createElement("div");
  el.className = "wt-form-sheet";
  el.setAttribute("data-form-sheet", "");
  el.setAttribute("data-track", "");
  el.innerHTML = '<div class="wt-form-hd"><button type="button" data-cancel>' + esc(zhLabel("Close", "關閉", "关闭")) + '</button><b>' + esc(wt.title || "") + '</b><button type="button" data-more aria-label="' + esc(zhLabel("More", "更多", "更多")) + '">⋯</button></div>'
    + '<div class="wt-form-body" data-body></div>';
  host.appendChild(el);
  el.querySelector("[data-cancel]").onclick = () => { try { el.remove(); } catch (e) {} };
  const body = el.querySelector("[data-body]");
  const people = formPeople();
  function closeMenu() {
    const old = el.querySelector(".wt-form-menu");
    if (old) old.remove();
  }
  collectFormEvents(wt.id).then((ev) => {
    if (!body.isConnected) return;
    const tr = desk.track(people, ev);
    const chips = document.createElement("div");
    chips.className = "wt-status-chips";
    chips.setAttribute("data-form-status", "");
    for (const bit of [
      zhLabel("Sent", "已送出", "已送出") + " " + tr.sent,
      zhLabel("Opened", "已開啟", "已打开") + " " + tr.opened,
      zhLabel("Submitted", "已提交", "已提交") + " " + tr.submitted,
    ]) {
      const s = document.createElement("span");
      s.textContent = bit;
      chips.appendChild(s);
    }
    body.appendChild(chips);
    const phaseWord = (phase) => phase === "submitted" ? zhLabel("Submitted", "已提交", "已提交") : phase === "opened" ? zhLabel("Opened", "已開啟", "已打开") : zhLabel("Sent", "已送出", "已送出");
    for (const row of tr.rows) {
      const line = document.createElement("button");
      line.type = "button";
      line.className = "wt-person";
      line.setAttribute("data-person", row.pub);
      const av = document.createElement("span");
      paintAvatar(av, row.pub, row.tid);
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = row.tid || row.pub.slice(0, 8);
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = phaseWord(row.phase);
      line.appendChild(av);
      line.appendChild(nm);
      line.appendChild(pill);
      if (row.ts) {
        const when = document.createElement("span");
        when.className = "when";
        when.textContent = formWhen(row.ts);
        line.appendChild(when);
      }
      if (row.reply) line.onclick = () => openSubmitted(row.reply, wt);
      body.appendChild(line);
    }
    const sum = desk.choiceSummary(wt, tr.rows.map((r) => (r.reply && r.reply.values) ? { values: r.reply.values } : { values: {} }));
    for (const s of sum) {
      const block = document.createElement("div");
      block.className = "wt-form-field";
      block.setAttribute("data-summary", s.k);
      const lab = document.createElement("div");
      lab.className = "wt-fl";
      lab.textContent = s.label;
      block.appendChild(lab);
      const total = Object.keys(s.counts).reduce((n, k) => n + (s.counts[k] || 0), 0);
      for (const k of Object.keys(s.counts)) {
        const n = s.counts[k] || 0;
        const pct = total ? Math.round(100 * n / total) : 0;
        const bar = document.createElement("div");
        bar.className = "wt-bar";
        const name = document.createElement("div");
        name.className = "lab";
        name.textContent = k + " " + n + " · " + pct + "%";
        const track = document.createElement("div");
        track.className = "track";
        const fill = document.createElement("i");
        fill.style.width = pct + "%";
        track.appendChild(fill);
        bar.appendChild(name);
        bar.appendChild(track);
        block.appendChild(bar);
      }
      body.appendChild(block);
    }
    if (!formClosed(wt, msgs)) {
      const acts = document.createElement("div");
      acts.className = "wt-form-acts";
      const remind = document.createElement("button");
      remind.type = "button";
      remind.textContent = zhLabel("Remind", "提醒", "提醒");
      remind.onclick = async () => {
        try { await postFormNotice(wt, "form.remind"); el.remove(); threadJustSent = true; await paintThreadBody(); }
        catch (e) { alert(String((e && e.message) || e)); }
      };
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = zhLabel("Close form", "關閉表單", "关闭表单");
      close.onclick = async () => {
        try { await postFormNotice(wt, "form.close"); el.remove(); threadJustSent = true; await paintThreadBody(); }
        catch (e) { alert(String((e && e.message) || e)); }
      };
      acts.appendChild(remind);
      acts.appendChild(close);
      body.appendChild(acts);
    }
    el.querySelector("[data-more]").onclick = () => {
      if (el.querySelector(".wt-form-menu")) { closeMenu(); return; }
      const menu = document.createElement("div");
      menu.className = "wt-form-menu";
      const exp = document.createElement("button");
      exp.type = "button";
      exp.setAttribute("data-export", "");
      exp.textContent = zhLabel("Export CSV", "匯出 CSV", "导出 CSV");
      exp.onclick = async () => {
        closeMenu();
        const text = desk.csv(wt, tr.rows);
        try { await kernel.call("device.copy", text); } catch (e) {}
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
        a.download = "form-" + String(wt.id || "export") + ".csv";
        a.click();
      };
      menu.appendChild(exp);
      body.insertBefore(menu, body.firstChild);
    };
  }).catch((e) => { body.textContent = String((e && e.message) || e); });
}
const FORM_PICK = [
  { id: "text", label: ["Short text", "短文字", "短文字"], scope: "both" },
  { id: "long", label: ["Long text", "長文字", "长文字"], scope: "both" },
  { id: "number", label: ["Number", "數字", "数字"], scope: "both" },
  { id: "date", label: ["Date", "日期", "日期"], scope: "both" },
  { id: "choice", label: ["Single choice", "單選", "单选"], scope: "both" },
  { id: "multi", label: ["Multiple choice", "多選", "多选"], scope: "both" },
  { id: "check", label: ["Checkbox", "勾選", "勾选"], scope: "both" },
  { id: "photo", label: ["Photo", "照片", "照片"], scope: "both" },
  { id: "identity", label: ["Photo of identity", "證件照片", "证件照片"], scope: "direct" },
  { id: "signature", label: ["Signature", "簽名", "签名"], scope: "both" },
  { id: "guided", label: ["Guided capture", "引導拍攝", "引导拍摄"], scope: "direct" },
];
function composerToLine() {
  if (curGid) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    const n = ((g && g.members) || []).length;
    const name = (g && g.name) || zhLabel("group", "群組", "群组");
    return zhLabel("To: " + name + " · " + n + " members", "給：" + name + " · " + n + " 人", "给：" + name + " · " + n + " 人");
  }
  const name = cur ? displayNameSync(cur.pub, cur.traceid || cur.tid) : "";
  return zhLabel("To: " + name, "給：" + name, "给：" + name);
}
function openFormComposer() {
  if (!cur && !curGid) return;
  const where = curGid ? "group" : "direct";
  const host = container.querySelector(".wt") || container;
  const el = document.createElement("div");
  el.className = "wt-form-sheet";
  el.setAttribute("data-form-sheet", "");
  el.setAttribute("data-composer", "");
  const picks = FORM_PICK.filter((t) => t.scope === "both" || t.scope === where);
  const tmpls = desk.templates().filter((t) => desk.formFits(Object.assign({ wt: "form", v: 3, id: "t", title: t.title, fields: t.fields, chat: t.chat }, t.consent ? { consent: t.consent } : {}), where));
  const toLine = composerToLine();
  el.innerHTML = '<div class="wt-form-hd"><button type="button" data-cancel>' + esc(zhLabel("Close", "關閉", "关闭")) + '</button><b>' + esc(zhLabel("New form", "新表單", "新表单")) + '</b></div>'
    + '<div class="wt-form-body" data-editor><p class="wt-form-to">' + esc(toLine) + '</p><div class="wt-form-templates" data-templates></div>'
    + '<label class="wt-form-stack">' + esc(zhLabel("Title", "標題", "标题")) + '<input data-title maxlength="120"></label>'
    + '<label class="wt-form-stack">' + esc(zhLabel("Description", "說明", "说明")) + '<textarea data-intro maxlength="800"></textarea></label>'
    + '<div data-rows></div><button type="button" class="wt-form-add" data-add>' + esc(zhLabel("+ Add question", "+ 加一題", "+ 加一题")) + '</button>'
    + (where === "group" ? '<label class="wt-switch">' + esc(zhLabel("Responses visible to the group", "回答對群組可見", "回答对群可见")) + '<input type="checkbox" data-audience></label>' : "")
    + '<label class="wt-form-stack">' + esc(zhLabel("Consent", "同意說明", "同意说明")) + '<textarea data-consent maxlength="2500"></textarea></label></div>'
    + '<div class="wt-form-body" data-preview-body hidden></div>'
    + '<div class="wt-form-foot"><button type="button" class="sec" data-preview>' + esc(zhLabel("Preview", "預覽", "预览")) + '</button><button type="button" class="pri" data-submit>' + esc(zhLabel("Send", "送出", "送出")) + "</button></div>";
  host.appendChild(el);
  const close = () => { try { el.remove(); } catch (e) {} };
  el.querySelector("[data-cancel]").onclick = close;
  const rows = el.querySelector("[data-rows]");
  const tmplBox = el.querySelector("[data-templates]");
  for (const t of tmpls) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("data-template", t.id);
    b.textContent = t.title;
    b.onclick = () => applyTemplate(t);
    tmplBox.appendChild(b);
  }
  function typeName(id) {
    const hit = FORM_PICK.find((t) => t.id === id);
    return hit ? zhLabel(hit.label[0], hit.label[1], hit.label[2]) : id;
  }
  function closeMenus() {
    for (const m of el.querySelectorAll(".wt-form-menu")) m.remove();
  }
  function bindDrag(row) {
    const handle = row.querySelector("[data-drag]");
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const move = (ev) => {
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        const over = under && under.closest ? under.closest("[data-field]") : null;
        if (!over || over === row || !rows.contains(over)) return;
        const r = over.getBoundingClientRect();
        rows.insertBefore(row, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }
  function glyphFor(type) { return type === "multi" ? "☐" : "○"; }
  function paintOptions(row, seed) {
    let box = row.querySelector("[data-options]");
    if (!box) {
      box = document.createElement("div");
      box.setAttribute("data-options", "");
      row.appendChild(box);
    }
    const paintOpt = (text) => {
      const line = document.createElement("div");
      line.className = "wt-opt-row";
      const g = document.createElement("span");
      g.className = "wt-opt-glyph";
      g.setAttribute("data-glyph", "");
      g.textContent = glyphFor(row.getAttribute("data-type"));
      const input = document.createElement("input");
      input.setAttribute("data-option", "");
      input.maxLength = 80;
      input.value = text || "";
      input.placeholder = zhLabel("Option", "選項", "选项");
      const x = document.createElement("button");
      x.type = "button";
      x.className = "wt-opt-x";
      x.setAttribute("aria-label", zhLabel("Remove option", "移除選項", "移除选项"));
      x.textContent = "×";
      x.onclick = () => line.remove();
      line.appendChild(g);
      line.appendChild(input);
      line.appendChild(x);
      box.appendChild(line);
    };
    for (const op of seed) paintOpt(op);
    if (!row.querySelector("[data-add-opt]")) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "wt-linkish";
      add.setAttribute("data-add-opt", "");
      add.textContent = zhLabel("+ Add option", "+ 加選項", "+ 加选项");
      add.onclick = () => { if (box.querySelectorAll("[data-option]").length < desk.FORM_CAP.options) paintOpt(""); };
      row.appendChild(add);
    }
  }
  function setType(row, type) {
    row.setAttribute("data-type", type);
    const pill = row.querySelector("[data-type-pill]");
    if (pill) pill.textContent = typeName(type);
    if (type === "choice" || type === "multi") {
      if (!row.querySelector("[data-options]")) paintOptions(row, ["", ""]);
      else for (const g of row.querySelectorAll("[data-glyph]")) g.textContent = glyphFor(type);
    } else {
      const box = row.querySelector("[data-options]");
      const add = row.querySelector("[data-add-opt]");
      if (box) box.remove();
      if (add) add.remove();
    }
  }
  function snapshot(row) {
    return {
      type: row.getAttribute("data-type") || "text",
      label: row.querySelector("[data-label]").value,
      required: !!row.querySelector("[data-req]").checked,
      options: [...row.querySelectorAll("[data-option]")].map((n) => n.value),
    };
  }
  function addField(spec, before) {
    if (rows.children.length >= desk.FORM_CAP.fields) return;
    const s = spec || { type: "text", label: "", required: false, options: ["", ""] };
    const row = document.createElement("div");
    row.className = "wt-qcard";
    row.setAttribute("data-field", "");
    row.setAttribute("data-type", s.type);
    const top = document.createElement("div");
    top.className = "wt-qtop";
    const drag = document.createElement("button");
    drag.type = "button";
    drag.setAttribute("data-drag", "");
    drag.setAttribute("aria-label", zhLabel("Reorder", "排序", "排序"));
    drag.textContent = "⋮⋮";
    const label = document.createElement("input");
    label.setAttribute("data-label", "");
    label.maxLength = 80;
    label.placeholder = zhLabel("Question", "題目", "题目");
    label.value = s.label || "";
    const pill = document.createElement("button");
    pill.type = "button";
    pill.setAttribute("data-type-pill", "");
    pill.textContent = typeName(s.type);
    pill.onclick = () => openTypeMenu(row, pill);
    const more = document.createElement("button");
    more.type = "button";
    more.setAttribute("data-more", "");
    more.setAttribute("aria-label", zhLabel("More", "更多", "更多"));
    more.textContent = "⋯";
    more.onclick = () => openCardMenu(row, more);
    top.appendChild(drag);
    top.appendChild(label);
    top.appendChild(more);
    const meta = document.createElement("div");
    meta.className = "wt-qmeta";
    const reqLab = document.createElement("label");
    reqLab.className = "wt-switch";
    reqLab.appendChild(document.createTextNode(zhLabel("Required", "必填", "必填")));
    const req = document.createElement("input");
    req.type = "checkbox";
    req.setAttribute("data-req", "");
    req.checked = !!s.required;
    reqLab.appendChild(req);
    meta.appendChild(pill);
    meta.appendChild(reqLab);
    row.appendChild(top);
    row.appendChild(meta);
    if (before) rows.insertBefore(row, before);
    else rows.appendChild(row);
    if (s.type === "choice" || s.type === "multi") paintOptions(row, (s.options && s.options.length) ? s.options : ["", ""]);
    bindDrag(row);
  }
  function openTypeMenu(row, anchor) {
    closeMenus();
    const menu = document.createElement("div");
    menu.className = "wt-form-menu";
    for (const t of picks) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = typeName(t.id);
      if (row.getAttribute("data-type") === t.id) b.className = "on";
      b.onclick = () => { setType(row, t.id); menu.remove(); };
      menu.appendChild(b);
    }
    row.appendChild(menu);
  }
  function openCardMenu(row, anchor) {
    closeMenus();
    const menu = document.createElement("div");
    menu.className = "wt-form-menu";
    const dup = document.createElement("button");
    dup.type = "button";
    dup.textContent = zhLabel("Duplicate", "複製", "复制");
    dup.onclick = () => { menu.remove(); addField(snapshot(row), row.nextSibling); };
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = zhLabel("Delete", "刪除", "删除");
    del.onclick = () => { menu.remove(); row.remove(); };
    menu.appendChild(dup);
    menu.appendChild(del);
    row.appendChild(menu);
  }
  function applyTemplate(t) {
    el.querySelector("[data-title]").value = t.title || "";
    el.querySelector("[data-intro]").value = t.intro || "";
    el.querySelector("[data-consent]").value = (t.consent && t.consent.text) || "";
    rows.innerHTML = "";
    for (const f of t.fields || []) {
      const type = f.identity ? "identity" : f.type;
      if (!picks.some((p) => p.id === type)) continue;
      addField({ type: type, label: f.label, required: f.required, options: f.options });
    }
  }
  function showPicker() {
    const old = el.querySelector("[data-type-picker]");
    if (old) { old.remove(); return; }
    const box = document.createElement("div");
    box.className = "wt-form-menu";
    box.setAttribute("data-type-picker", "");
    for (const t of picks) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-pick", t.id);
      b.textContent = zhLabel(t.label[0], t.label[1], t.label[2]);
      b.onclick = () => { box.remove(); addField({ type: t.id, label: "", required: false, options: ["", ""] }); };
      box.appendChild(b);
    }
    el.querySelector("[data-add]").insertAdjacentElement("afterend", box);
  }
  el.querySelector("[data-add]").onclick = showPicker;
  function readForm() {
    const title = el.querySelector("[data-title]").value.trim();
    const intro = el.querySelector("[data-intro]").value.trim();
    const fields = [];
    let i = 0;
    let direct = false;
    for (const row of rows.children) {
      i++;
      const label = row.querySelector("[data-label]").value.trim();
      if (!label) continue;
      const picked = row.getAttribute("data-type");
      const field = { k: "f" + i, type: picked === "identity" ? "photo" : picked, label: label, required: !!row.querySelector("[data-req]").checked };
      if (picked === "identity") { field.identity = true; field.scope = "direct"; direct = true; }
      if (picked === "guided") {
        field.scope = "direct";
        field.steps = [{ k: "face_center", holdMs: 1000 }];
        direct = true;
      }
      if (picked === "choice" || picked === "multi") {
        field.options = [...row.querySelectorAll("[data-option]")].map((n) => n.value.trim()).filter(Boolean).slice(0, desk.FORM_CAP.options);
      }
      fields.push(field);
    }
    const consent = el.querySelector("[data-consent]").value.trim();
    const aud = el.querySelector("[data-audience]");
    const form = { wt: "form", v: 3, id: "f-" + Date.now().toString(36), title: title, fields: fields };
    if (intro) form.intro = intro;
    if (where === "group" && aud && aud.checked) form.audience = "group";
    if (fields.some((f) => desk.fieldScope(f) === "direct")) form.chat = "direct";
    if (consent) form.consent = { text: consent, required: true };
    return form;
  }
  function showPreview() {
    const form = readForm();
    const valid = desk.validate(form);
    if (!valid.ok) { alert(valid.reason || "form"); return; }
    const pane = el.querySelector("[data-preview-body]");
    pane.innerHTML = "";
    pane.hidden = false;
    el.querySelector("[data-editor]").hidden = true;
    const h = document.createElement("h2");
    h.textContent = form.title;
    pane.appendChild(h);
    if (form.intro) {
      const p = document.createElement("p");
      p.textContent = form.intro;
      pane.appendChild(p);
    }
    for (const f of form.fields) {
      const row = document.createElement("div");
      row.className = "wt-form-field";
      row.textContent = f.label + (f.required ? " · " + zhLabel("Required", "必填", "必填") : "");
      pane.appendChild(row);
    }
    const back = document.createElement("button");
    back.type = "button";
    back.className = "wt-form-add";
    back.textContent = zhLabel("Back", "返回", "返回");
    back.setAttribute("data-back", "");
    back.onclick = () => {
      pane.hidden = true;
      el.querySelector("[data-editor]").hidden = false;
      pane.innerHTML = "";
      el._preview = null;
    };
    pane.appendChild(back);
    el._preview = form;
  }
  el.querySelector("[data-preview]").onclick = showPreview;
  el.querySelector("[data-submit]").onclick = async () => {
    const form = readForm();
    el._preview = null;
    const valid = desk.validate(form);
    if (!valid.ok) { alert(valid.reason || "form"); return; }
    if (!desk.formFits(form, where)) { alert("scope"); return; }
    try {
      if (curGid) await sendFormTo({ gid: curGid, form: form });
      else await sendFormTo({ to: { pub: cur.pub, tid: cur.traceid || cur.tid }, form: form });
      close();
      threadJustSent = true;
      await paintThreadBody();
    } catch (e) { alert(String((e && e.message) || e)); }
  };
}

function renderMessages(msgs, peer) {
  const box = $("wt-msgs");
  if (!box) return;
  const wasBottom = box.scrollHeight - box.scrollTop - box.clientHeight < SCROLL_STICK_PX;
  const stick = wasBottom || threadJustSent;
  box.innerHTML = "";
  threadJustSent = false;
  if (!msgs.length) {
    box.innerHTML = emptyThreadHtml(peer, curGid);
    return;
  }
  const groupMode = !!curGid;
  const nameMap = new Map();
  if (groupMode) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    for (const mem of (g && g.members) || []) nameMap.set(mem.pub, displayNameSync(mem.pub, mem.tid));
  }
  const liveLatest = latestLiveTsByDir(msgs);
  let lastTs = 0;
  let lastDay = "";
  let rowEl = null;
  let stackEl = null;
  let lastRowKey = "";

  const myTid = kernel.id.traceid;

  function newRow(m) {
    const dir = m.dir;
    const sender = m.sender || peer;
    const rowKey = dir + ":" + (sender ? sender.pub : "");
    rowEl = document.createElement("div");
    rowEl.className = "wt-msg-row " + (dir === "out" ? "out" : "in");
    const av = document.createElement("div");
    const avPub = dir === "out" ? kernel.id.pubHex : ((sender && sender.pub) || (peer && peer.pub) || "");
    const tid = dir === "out" ? myTid : personTid(avPub, sender && (sender.tid || sender.traceid));
    paintAvatar(av, avPub, tid);
    if (groupMode && sender && dir === "in") {
      av.style.cursor = "pointer";
      av.onclick = async () => {
        const dirR = await kernel.call("people.directory").catch(() => ({ people: [] }));
        const rec = (dirR.people || []).find((x) => x.pub === sender.pub && isContactRow(x));
        if (rec) {
          profilePeer = peerOf(rec);
          profilePeer.tags = rec.tags;
          mainTab = "contacts";
          screen = "profile";
          paintAll();
          return;
        }
        if (confirm("Add " + displayNameSync(sender.pub, sender.tid) + " as friend?")) {
          mainTab = "contacts";
          screen = "add";
          addFriendHits = null;
          paintAll();
          const q = $("wt-add-q");
          if (q) q.value = sender.tid || sender.pub;
          if (sender.tid) await runAddSearch();
        }
      };
    }
    stackEl = document.createElement("div");
    stackEl.className = "wt-msg-stack";
    rowEl.appendChild(av);
    rowEl.appendChild(stackEl);
    box.appendChild(rowEl);
    lastRowKey = rowKey;
    if (groupMode && dir === "in" && sender) {
      const sn = document.createElement("div");
      sn.className = "wt-sender-name";
      sn.textContent = displayNameSync(sender.pub, sender.tid);
      stackEl.appendChild(sn);
    }
  }

  for (const m of msgs) {
    const wt = parseWt(m.text);
    if (wt && (wt.wt === "gupd" || wt.wt === "gleave" || wt.wt === "form.progress" || wt.wt === "form.close" || wt.wt === "form.remind")) continue;
    if (wt && wt.wt === "file" && Array.isArray(wt.path) && wt.path.indexOf("forms") >= 0) continue;
    if (wt && wt.wt === "live") {
      const latest = m.dir === "in" ? liveLatest.in : liveLatest.out;
      if (m.ts !== latest) continue;
    }
    if (lastTs && m.ts - lastTs > GROUP_GAP_MS) {
      const ts = document.createElement("div");
      ts.className = "wt-ts";
      ts.textContent = new Date(m.ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
      box.appendChild(ts);
    }
    const dk = dayKey(m.ts);
    if (dk !== lastDay) {
      lastDay = dk;
      const sep = document.createElement("div");
      sep.className = "wt-day";
      sep.textContent = dayLabel(m.ts);
      box.appendChild(sep);
    }
    const rowKey = m.dir + ":" + (m.sender ? m.sender.pub : (peer ? peer.pub : ""));
    if (rowKey !== lastRowKey || !rowEl) newRow(m);
    lastTs = m.ts;
    const bubble = document.createElement("div");
    bubble.className = "wt-bubble";
    bubble.setAttribute("data-msg-id", m.id);
    const filePeer = groupMode ? (m.sender || { pub: kernel.id.pubHex, traceid: kernel.id.traceid }) : peer;
    if (!wt) {
      renderPlainBubble(bubble, m.text, groupMode);
    } else if (wt.wt === "text") {
      renderTextRich(wt, bubble, peer, nameMap);
    } else if (wt.wt === "file") {
      renderFileCard(wt, m.dir, bubble, filePeer);
    } else if (wt.wt === "voice") {
      renderVoiceCard(wt, m.dir, bubble, filePeer);
    } else if (wt.wt === "loc") {
      renderLocCard(wt, bubble);
    } else if (wt.wt === "live") {
      renderLiveCard(wt, bubble, groupMode ? null : peer);
    } else if (wt.wt === "card") {
      renderContactCard(wt, bubble, peer);
    } else if (wt.wt === "ginv") {
      renderGinvCard(wt, bubble);
    } else if (wt.wt === "remote.help" || wt.wt === "remote.go") {
      renderRemoteCard(wt, bubble, m, filePeer);
    } else if (wt.wt === "form" || wt.wt === "form.reply") {
      renderFormBubble(wt, bubble, m, filePeer, wt.wt === "form.reply" ? formForReply(msgs, wt.id) : null, msgs);
    } else if (desk.preview(wt)) {
      renderDeskBubble(wt, bubble, m, filePeer);
    } else {
      renderPlainBubble(bubble, m.text, groupMode);
    }
    bindContextMenu(bubble, () => {
      actionMsg = { m, peer, gid: curGid };
      const recallBtn = $("wt-msg-recall");
      if (recallBtn) recallBtn.classList.toggle("wt-hidden", m.dir !== "out");
      $("wt-msg-sheet").classList.add("open");
    });
    stackEl.appendChild(bubble);
    if (m.id === readOnMsgId) {
      const rm = document.createElement("div");
      rm.className = "wt-read-meta";
      rm.textContent = "Read";
      stackEl.appendChild(rm);
    }
  }

  if (lastSendHint && msgs.length && msgs[msgs.length - 1].dir === "out" && stackEl) {
    const meta = document.createElement("div");
    meta.className = "wt-meta";
    meta.textContent = lastSendHint;
    stackEl.appendChild(meta);
  }
  if (stick) box.scrollTop = box.scrollHeight;
}

async function filterRowsForSearch(rows, q) {
  const needle = String(q || "").trim().toLowerCase();
  if (!needle) return rows;
  const out = [];
  for (const r of rows) {
    if (r.kind === "group") {
      const name = String(r.group && r.group.name || "").toLowerCase();
      if (name.includes(needle)) { out.push(r); continue; }
      let hay = chatSearchCache.get("g:" + r.gid);
      if (hay === undefined) {
        const msgs = await loadGroupThreadFeeds(r.gid);
        hay = msgs.map((m) => richPreview(m.text)).join(" ").toLowerCase();
        chatSearchCache.set("g:" + r.gid, hay);
      }
      if (hay.includes(needle)) out.push(r);
      continue;
    }
    const name = displayNameSync(r.peer.pub, r.peer.traceid).toLowerCase();
    if (name.includes(needle)) { out.push(r); continue; }
    let hay = chatSearchCache.get(r.peer.pub);
    if (hay === undefined) {
      const msgs = await loadThreadFeeds(r.peer);
      hay = msgs.map((m) => richPreview(m.text)).join(" ").toLowerCase();
      chatSearchCache.set(r.peer.pub, hay);
    }
    if (hay.includes(needle)) out.push(r);
  }
  return out;
}

function bindChatRowGestures(el, pub, gid) {
  let sx = 0;
  let sy = 0;
  el.addEventListener("touchstart", (e) => {
    const t = e.changedTouches[0];
    sx = t.clientX;
    sy = t.clientY;
  }, { passive: true });
  el.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0];
    if (sx - t.clientX > 60 && Math.abs(t.clientY - sy) < 40) openChatRowSheet(pub, gid);
  }, { passive: true });
  bindContextMenu(el, () => openChatRowSheet(pub, gid));
}

function openChatRowSheet(pub, gid) {
  chatRowPeer = pub || null;
  chatRowGid = gid || null;
  const key = gid || pub;
  const st = stateCache || {};
  const pinBtn = $("wt-chat-pin");
  const muteBtn = $("wt-chat-mute");
  if (pinBtn) pinBtn.textContent = (st.pinned && st.pinned[key]) ? zhLabel("Unpin", "取消置頂", "取消置顶") : zhLabel("Pin to top", "置頂", "置顶");
  if (muteBtn) muteBtn.textContent = (st.muted && st.muted[key]) ? zhLabel("Unmute", "取消靜音", "取消静音") : zhLabel("Mute", "訊息免打擾", "消息免打扰");
  $("wt-chat-row-sheet").classList.add("open");
}

async function paintChatsList() {
  const main = $("wt-main");
  const rows = await buildListRows();
  const filtered = await filterRowsForSearch(rows, chatSearchQ);
  if (mainTab !== "chats" || screen !== "list") return;
  const sig = listRowsSignature(filtered) + "|" + chatSearchQ;
  const existing = $("wt-list");
  if (existing && sig === lastListChatsSig && mainTab === "chats" && screen === "list") {
    return;
  }
  lastListChatsSig = sig;
  main.innerHTML = `<div class="wt-chat-search"><input id="wt-chat-q" type="search" placeholder="Search" aria-label="Search chats" value="${esc(chatSearchQ)}"></div><div class="wt-scroll" id="wt-list"></div>`;
  const qIn = $("wt-chat-q");
  if (qIn) {
    qIn.oninput = () => {
      chatSearchQ = qIn.value;
      chatSearchTimer && clearTimeout(chatSearchTimer);
      chatSearchTimer = setTimeout(() => { chatSearchCache.clear(); paintChatsList(); }, CHAT_SEARCH_DEBOUNCE_MS);
    };
  }
  const box = $("wt-list");
  if (!filtered.length) {
    box.innerHTML = `<div class="wt-empty">${chatSearchQ ? "No matches." : "No chats yet.<br>Add friends in Contacts." + newDeviceHintHtml()}</div>`;
    return;
  }
  box.innerHTML = filtered.map((r) => {
    let badge = "";
    if (r.unread > 0) {
      badge = r.muted
        ? `<span class="wt-muted-dot" title="Muted">🔕 ●</span>`
        : `<span class="wt-badge">${r.unread > 99 ? "99+" : r.unread}</span>`;
    }
    const pin = r.pinned ? `<span class="wt-row-pin">📌</span>` : "";
    const prevClass = r.draft ? "wt-preview wt-draft" : "wt-preview";
    if (r.kind === "group") {
      const g = r.group;
      return `<div class="wt-row" data-gid="${esc(r.gid)}">
        ${groupAvatarHtml(g.members, 48)}
        <div class="wt-row-main">
          <div class="wt-row-top"><b>${esc(g.name || "Group")}</b>${pin}<time>${esc(r.rel)}</time></div>
          <div class="${prevClass}">${esc(r.preview)}</div>
        </div>${badge}</div>`;
    }
    const tid = personTid(r.peer.pub, r.peer.traceid);
    return `<div class="wt-row" data-pub="${esc(r.peer.pub)}">
      ${avatarHtml(r.peer.pub, tid)}
      <div class="wt-row-main">
        <div class="wt-row-top"><b>${esc(displayNameSync(r.peer.pub, r.peer.traceid))}</b>${officialBadge(r.peer.pub)}${pin}<time>${esc(r.rel)}</time></div>
        <div class="${prevClass}">${esc(r.preview)}</div>
      </div>${badge}</div>`;
  }).join("");
  for (const el of box.querySelectorAll(".wt-row[data-pub]")) {
    const pub = el.getAttribute("data-pub");
    el.onclick = () => {
      const row = roster.find((p) => p.pub === pub);
      if (row) openThread(row);
    };
    bindChatRowGestures(el, pub, null);
  }
  for (const el of box.querySelectorAll(".wt-row[data-gid]")) {
    const gid = el.getAttribute("data-gid");
    el.onclick = () => openGroupThread(gid);
    bindChatRowGestures(el, null, gid);
  }
}

function syncComposeButtons() {
  const ta = $("wt-in");
  const plus = $("wt-plus");
  const send = $("wt-send");
  if (!ta || !plus || !send) return;
  if (voiceMode) {
    plus.classList.remove("wt-hidden");
    send.classList.add("wt-hidden");
    return;
  }
  const has = !!String(ta.value || "").trim();
  plus.classList.toggle("wt-hidden", has);
  send.classList.toggle("wt-hidden", !has);
}

function applyKeyboardInset(kb) {
  const n = Math.max(0, Number(kb) || 0);
  const nav = $("wt-nav");
  // Keyboard + shell dock already claim the bottom. Keeping the app tab bar would
  // stack three chrome rows and hide the focused field (topic compose, chat, …).
  if (nav) nav.style.display = n > 0 ? "none" : "flex";
  const col = $("wt-thread-col");
  if (col && screen === "thread") {
    col.style.paddingBottom = n ? n + "px" : "";
    col.classList.toggle("wt-kb-open", n > 0);
    const box = $("wt-msgs");
    if (box && threadStickBottom) box.scrollTop = box.scrollHeight;
  }
}

function bindKeyboard() {
  if (offKeyboard) return;
  offKeyboard = kernel.on("keyboard", ({ kb }) => applyKeyboardInset(kb));
  applyKeyboardInset(kernel.env && kernel.env.kb);
}

function unbindKeyboard() {
  if (!offKeyboard) return;
  offKeyboard();
  offKeyboard = null;
  applyKeyboardInset(0);
  const col = $("wt-thread-col");
  if (col) {
    col.style.paddingBottom = "";
    col.classList.remove("wt-kb-open");
  }
}

function actionLabel(a, heldRemote) {
  if (a && a.id === "help" && heldRemote) return zhLabel("View their screen", "看對方畫面", "看对方画面");
  if (a && a.id === "help") return zhLabel("Ask for help", "請人幫忙", "请人帮忙");
  if (a && a.id === "share") return zhLabel("Show my screen", "分享我的畫面", "分享我的画面");
  const en = { media: "Album", camera: "Camera", file: "File", loc: "Location", card: "Contact card", form: "Form", share: "Share screen", help: "Remote help" };
  const hant = { media: "相簿", camera: "相機", file: "檔案", loc: "位置", card: "名片", form: "表單", share: "分享畫面", help: "遠程協助" };
  const hans = { media: "相册", camera: "相机", file: "文件", loc: "位置", card: "名片", form: "表单", share: "分享画面", help: "远程协助" };
  if (en[a.id]) return zhLabel(en[a.id], hant[a.id], hans[a.id]);
  return a.label || a.id;
}
async function manifestActions() {
  const rows = await kernel.listMenu().catch(() => []);
  const out = [];
  for (const r of rows || []) {
    const meta = await kernel.db.meta(r.path).catch(() => null);
    if (!meta || !meta.chatAction) continue;
    const ins = await kernel.db.inspect(r.path).catch(() => null);
    const signed = !!(ins && ((ins.own && ins.own.hash) || (ins.claims || []).some((c) => c && (c.hash || c.pub))));
    const got = actions.acceptManifest(meta, { signed: signed, installed: true });
    if (got.ok) out.push(got.action);
  }
  return out;
}
async function listChatActions() {
  const extra = await manifestActions();
  return actions.merge(actions.builtins(), extra.concat(runtimeActions));
}
async function registerChatAction(spec) {
  const raw = spec && (spec.chatAction || spec) || {};
  const path = Array.isArray(spec && spec.app) ? spec.app : (raw.open && raw.open.path) || (spec && spec.path) || [];
  const rows = await kernel.listMenu().catch(() => []);
  const key = path.join("/");
  const installed = (rows || []).some((r) => (r.path || []).join("/") === key);
  const meta = installed ? await kernel.db.meta(path).catch(() => null) : null;
  const ins = installed ? await kernel.db.inspect(path).catch(() => null) : null;
  const signedBody = !!(ins && ((ins.own && ins.own.hash) || (ins.claims || []).some((c) => c && (c.hash || c.pub))));
  const manifest = meta && meta.chatAction;
  const same = !!(manifest && String(manifest.id) === String(raw.id) && String(manifest.scope || "") === String(raw.scope || manifest.scope || ""));
  let consent = false;
  if (installed && signedBody && !same) {
    const ui = LT.ui;
    if (!ui || typeof ui.choice !== "function") throw new Error("consent");
    const pick = await ui.choice("“" + ((meta && meta.name) || key) + "” wants to add a chat action.", [
      { id: "allow", label: "Allow" },
      { id: "deny", label: "Don't allow" },
    ]);
    consent = pick === "allow" || pick === 0;
  }
  const got = actions.acceptCall(raw, { installed: installed, signed: signedBody && same, consent: consent, app: path });
  if (!got.ok) throw new Error(got.reason || "action");
  runtimeActions.push(got.action);
  if (screen === "thread") paintThreadView().catch(() => {});
  return { ok: true, id: got.action.id };
}
async function remoteGrantFor(peer) {
  if (!peer || !peer.pub) return false;
  const held = await kernel.call("key.held").catch(() => []);
  return (held || []).some((g) => g && g.ok && g.role === "remote" && String(g.iss || "").toLowerCase() === String(peer.pub).toLowerCase()
    && (!g.can || g.can.indexOf("view") >= 0 || g.can.indexOf("*") >= 0));
}
async function paintThreadView() {
  const st = await ensureState();
  const draftKey = threadDraftKey();
  const draft = (st.drafts && draftKey && st.drafts[draftKey]) || "";
  const chat = curGid ? "group" : "direct";
  const heldRemote = chat === "direct" && await remoteGrantFor(cur);
  const tiles = actions.visible(await listChatActions().catch(() => actions.builtins()), chat);
  const tileHtml = tiles.map((a) => `<button type="button" class="wt-attach-tile" data-att="${esc(a.id)}"><span>${esc(a.icon || "✦")}</span>${esc(actionLabel(a, heldRemote))}</button>`).join("");
  const main = $("wt-main");
  main.innerHTML = `
    <div class="wt-thread-col" id="wt-thread-col">
      <div class="wt-msgs" id="wt-msgs"></div>
      <div class="wt-attach${attachOpen ? " open" : ""}" id="wt-attach">
        <div class="wt-attach-grid">${tileHtml}</div>
      </div>
      <div class="wt-emoji-panel${emojiOpen ? " open" : ""}" id="wt-emoji-panel"><div class="wt-emoji-grid" id="wt-emoji-grid"></div></div>
      <div class="wt-reply-bar${pendingReply ? " open" : ""}" id="wt-reply-bar"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" id="wt-reply-text"></span><button type="button" id="wt-reply-clear" aria-label="Cancel reply">×</button></div>
      <div class="wt-compose">
        <button type="button" id="wt-mode-toggle" aria-label="Voice">${voiceMode ? "⌨" : "🎤"}</button>
        <button type="button" id="wt-emoji-btn" aria-label="Emoji">☺</button>
        <textarea id="wt-in" rows="1" placeholder="Message" aria-label="Message"${voiceMode ? ' class="wt-hidden"' : ""}></textarea>
        <div id="wt-voice-hold" class="wt-voice-hold${voiceMode ? "" : " wt-hidden"}">Hold to talk</div>
        <button type="button" id="wt-plus" aria-label="Attach">+</button>
        <button type="button" id="wt-send" class="wt-send-btn wt-hidden">Send</button>
      </div>
    </div>`;

  threadStickBottom = true;
  const msgsBox = $("wt-msgs");
  msgsBox.addEventListener("scroll", () => {
    threadStickBottom = msgsBox.scrollHeight - msgsBox.scrollTop - msgsBox.clientHeight < SCROLL_STICK_PX;
  });
  const catching = recvMath.placeholder(recvSpec(cur, curGid)) === "receiving";
  if (catching) {
    msgsBox.innerHTML = receivingHtml();
    catchUpThread(cur, curGid);
  }

  let msgs;
  if (curGid) {
    msgs = await loadGroupThreadFeeds(curGid);
    threadReadMarkerTs = 0;
    readOnMsgId = null;
  } else {
    msgs = await loadThreadFeeds(cur, catching ? null : { pull: true });
    threadReadMarkerTs = await loadPeerReadMarker(cur);
    computeReadOnMsgId(msgs, threadReadMarkerTs);
  }
  if (!msgsBox.isConnected) return;
  renderMessages(msgs, cur);
  if (shouldMarkRead()) {
    if (curGid) await markReadForThread(curGid, msgs);
    else {
      await markReadForPeer(cur, msgs);
      await markReadReceipt(cur, msgs);
    }
  }
  if (!msgsBox.isConnected) return;

  const ta = $("wt-in");
  if (ta && draft) {
    ta.value = draft;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
  }
  updateReplyBar();
  const eg = $("wt-emoji-grid");
  if (eg) {
    eg.innerHTML = Array.from(EMOJI_CHARS).map((ch) => `<button type="button" data-em="${esc(ch)}">${esc(ch)}</button>`).join("");
    for (const b of eg.querySelectorAll("[data-em]")) {
      b.onclick = () => insertEmojiAtCursor(b.getAttribute("data-em"));
    }
  }
  $("wt-reply-clear").onclick = () => { pendingReply = null; updateReplyBar(); };
  $("wt-emoji-btn").onclick = () => {
    emojiOpen = !emojiOpen;
    if (emojiOpen) {
      attachOpen = false;
      const att = $("wt-attach");
      if (att) att.classList.remove("open");
    }
    $("wt-emoji-panel").classList.toggle("open", emojiOpen);
  };
  $("wt-mode-toggle").onclick = () => {
    voiceMode = !voiceMode;
    paintThreadView();
  };
  bindVoiceHold($("wt-voice-hold"));

  $("wt-plus").onclick = () => {
    attachOpen = !attachOpen;
    if (attachOpen) {
      emojiOpen = false;
      const ep = $("wt-emoji-panel");
      if (ep) ep.classList.remove("open");
    }
    $("wt-attach").classList.toggle("open", attachOpen);
  };
  for (const b of container.querySelectorAll("#wt-attach [data-att]")) {
    b.onclick = () => {
      const k = b.getAttribute("data-att");
      attachOpen = false;
      const panel = $("wt-attach");
      if (panel) panel.classList.remove("open");
      if (k === "album" || k === "media") $("wt-file-media").click();
      else if (k === "camera") $("wt-file-camera").click();
      else if (k === "file") $("wt-file-any").click();
      else if (k === "location" || k === "loc") pickLocation();
      else if (k === "card") openContactCardPicker();
      else if (k === "share" && cur && !curGid) shareScreenWith(cur).catch((e) => alert(String(e.message || e)));
      else if (k === "help" && cur && !curGid) {
        const peer = cur;
        if (heldRemote) kernel.call("remote.view", { to: { pub: peer.pub, tid: peer.traceid || peer.tid || "" } }).catch((e) => alert(String(e.message || e)));
        else askRemoteHelp().catch((e) => alert(String(e.message || e)));
      }
      else if (k === "form" && (cur || curGid)) openFormComposer();
      else {
        const hit = tiles.find((a) => a.id === k);
        if (hit && hit.open && hit.open.path) kernel.call("shell.open", [hit.open.path, { cmd: hit.open.cmd || "" }]).catch((e) => alert(String(e.message || e)));
      }
    };
  }
  $("wt-send").onclick = () => doSend();
  if (ta) {
    ta.addEventListener("focus", () => {
      if (attachOpen) { attachOpen = false; $("wt-attach") && $("wt-attach").classList.remove("open"); }
      if (emojiOpen) { emojiOpen = false; $("wt-emoji-panel") && $("wt-emoji-panel").classList.remove("open"); }
    });
    ta.addEventListener("input", () => {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
    syncComposeButtons();
    sendTypingFrame();
    if (curGid) updateMentionPicker(ta);
    });
  }
  syncComposeButtons();
  if (ta) ta.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && devPrefs().enterSend) { e.preventDefault(); doSend(); }
  };
  bindKeyboard();
}

function openThread(peer) {
  cur = peer;
  curGid = null;
  mainTab = "chats";
  screen = "thread";
  attachOpen = false;
  lastSendHint = null;
  paintAll();
}

function openGroupThread(gid) {
  cur = null;
  curGid = gid;
  mainTab = "chats";
  screen = "thread";
  attachOpen = false;
  lastSendHint = null;
  paintAll();
}

function updateMentionPicker(ta) {
  const compose = ta && ta.closest(".wt-compose");
  if (!compose || !curGid) return;
  let pop = compose.querySelector(".wt-mention-pop");
  const v = ta.value;
  const pos = ta.selectionStart;
  const before = v.slice(0, pos);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) {
    if (pop) pop.remove();
    return;
  }
  const q = before.slice(at + 1).toLowerCase();
  const g = stateCache && stateCache.groups && stateCache.groups[curGid];
  if (!g) return;
  const hits = (g.members || []).filter((m) => m.pub !== kernel.id.pubHex && (!q || (m.tid || "").toLowerCase().includes(q)));
  if (!hits.length) { if (pop) pop.remove(); return; }
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "wt-mention-pop";
    compose.insertBefore(pop, compose.firstChild);
  }
  pop.innerHTML = hits.map((m) => `<button type="button" data-mt="${esc(m.tid)}">${esc(displayNameSync(m.pub, m.tid))}</button>`).join("");
  for (const b of pop.querySelectorAll("[data-mt]")) {
    b.onclick = () => {
      const tid = b.getAttribute("data-mt");
      const nv = v.slice(0, at) + "@" + tid + " " + v.slice(pos);
      ta.value = nv;
      ta.selectionStart = ta.selectionEnd = at + tid.length + 2;
      pop.remove();
      ta.dispatchEvent(new Event("input"));
      ta.focus();
    };
  }
}

async function doSend() {
  if ((!cur && !curGid) || sending) return;
  const ta = $("wt-in");
  const text = String(ta.value || "");
  if (!String(text).trim()) return;
  sending = true;
  const btn = $("wt-send");
  if (btn) btn.disabled = true;
  try {
    const trimmed = String(text).trim();
    let body = trimmed;
    if (pendingReply) {
      body = JSON.stringify({
        wt: "text",
        text: trimmed,
        re: { id: pendingReply.id, from: pendingReply.from, snippet: String(pendingReply.snippet || "").slice(0, 80) },
      });
      pendingReply = null;
      updateReplyBar();
    }
    const r = await postToCurrentThread(body);
    ta.value = "";
    ta.style.height = "";
    syncComposeButtons();
    const st = await ensureState();
    const dk = threadDraftKey();
    if (dk) delete st.drafts[dk];
    stateCache = st;
    await writeState({ drafts: st.drafts });
    lastSendHint = curGid
      ? "Sent to group"
      : isSelf(cur) ? null : (r.delivered
        ? "Saved on your profile · also tried live delivery"
        : "Saved on your profile · they can read it when they sync");
    threadJustSent = true;
    await paintThreadBody();
  } catch (e) {
    lastSendHint = null;
    alert(String(e.message || e));
  } finally {
    sending = false;
    if (btn) btn.disabled = false;
  }
}

async function paintThreadBody() {
  if (mainTab !== "chats" || screen !== "thread" || (!cur && !curGid) || !$("wt-msgs")) return;
  let msgs;
  if (curGid) {
    msgs = await loadGroupThreadFeeds(curGid);
    threadReadMarkerTs = 0;
    readOnMsgId = null;
  } else {
    msgs = await loadThreadFeeds(cur);
    threadReadMarkerTs = await loadPeerReadMarker(cur);
    computeReadOnMsgId(msgs, threadReadMarkerTs);
  }
  renderMessages(msgs, cur);
  if (shouldMarkRead()) {
    if (curGid) await markReadForThread(curGid, msgs);
    else {
      await markReadForPeer(cur, msgs);
      await markReadReceipt(cur, msgs);
    }
  }
}

function insertEmojiAtCursor(ch) {
  const ta = $("wt-in");
  if (!ta || !ch) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const v = ta.value;
  ta.value = v.slice(0, start) + ch + v.slice(end);
  ta.selectionStart = ta.selectionEnd = start + ch.length;
  ta.dispatchEvent(new Event("input"));
  ta.focus();
}

function bindVoiceHold(el, onVoice, idle) {
  if (!el) return;
  const send = onVoice || sendVoice;
  const idleText = idle || "Hold to talk";
  let startY = 0;
  const reset = () => {
    el.textContent = idleText;
    el.classList.remove("cancel");
  };
  // The OS stops recording at VOICE_MAX_MS on its own; mic.stop still returns those bytes.
  const finish = async (v) => {
    voiceRecording = null;
    if (v.cancel) {
      kernel.call("mic.cancel").catch(() => {});
      reset();
      return;
    }
    try {
      const r = await kernel.call("mic.stop");
      if (r && r.bytes && r.ms >= VOICE_MIN_MS) await send(r.bytes, r.ms / 1000, r.mime);
    } catch (err) {
      alert(String((err && err.message) || err));
    }
    reset();
  };
  const onDown = async (e) => {
    e.preventDefault();
    if (voiceRecording) return;
    startY = e.clientY != null ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    el.textContent = "Release to send";
    el.classList.remove("cancel");
    const v = { el, startY, on: false, up: false, cancel: false };
    voiceRecording = v;
    try {
      await kernel.call("mic.start", { maxMs: VOICE_MAX_MS });
    } catch (err) {
      voiceRecording = null;
      reset();
      alert(err && err.name === "PermissionDenied" ? "Microphone permission denied" : String((err && err.message) || err));
      return;
    }
    v.on = true;
    if (v.up) finish(v);
  };
  const onMove = (e) => {
    if (!voiceRecording) return;
    const y = e.clientY != null ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : startY);
    const cancel = startY - y > 60;
    voiceRecording.el.classList.toggle("cancel", cancel);
    voiceRecording.el.textContent = cancel ? "Release to cancel" : "Release to send";
  };
  const onUp = () => {
    const v = voiceRecording;
    if (!v || v.up) return;
    v.up = true;
    v.cancel = v.el.classList.contains("cancel");
    if (v.on) finish(v);
  };
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onUp);
}

async function sendVoice(bytes, durSec, mime) {
  if (!cur && !curGid) return;
  mime = mime || "audio/webm";
  const attId = Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  const attRoot = [...PATHS.PROFILE, kernel.id.traceid, kernel.id.pubHex, "att", attId];
  const path = curGid ? attRoot : [...(await kernel.trust.chatRoot(cur.pub, cur.traceid)), "att", attId];
  const name = "voice-" + attId + (mime.includes("mp4") ? ".m4a" : ".webm");
  await kernel.db.write(path, bytes, { kind: "file", name, mime });
  const payload = { wt: "voice", name, mime, size: bytes.byteLength, path, dur: durSec };
  await postToCurrentThread(JSON.stringify(payload));
  await paintThreadBody();
}

const LIVE_SPANS = [[900000, "15 min"], [3600000, "1 h"], [28800000, "8 h"]];
/** One place to send where you are: pick the spot under the pin, or share it live (1:1 only). */
function pickLocation() {
  if (!cur && !curGid) return;
  const peer = cur, gid = curGid;
  const start = lastGeoPos;
  const live = peer ? `<div class="row"><span>${esc(zhLabel("Share live", "即時共享", "实时共享"))}</span>${LIVE_SPANS.map(([ms, l]) => `<button type="button" data-live="${ms}">${l}</button>`).join("")}</div>` : "";
  const ms = openMapSheet({
    title: zhLabel("Location", "位置", "位置"),
    map: { pick: true, center: start || undefined, zoom: start ? 16 : 12 },
    foot: `<div class="wt-mapsheet-ft"><input data-label maxlength="120" placeholder="${esc(zhLabel("Place name (optional)", "地點名稱（可選）", "地点名称（可选）"))}">
      <button type="button" class="pri" data-send>${esc(zhLabel("Send this place", "傳送此地點", "发送此地点"))}</button>${live}</div>`,
    ready: (v) => {
      if (start) return v.me(start);
      geoOnce().then((p) => { if (mapSheet !== ms) return; v.me(p); v.setCenter(p, 16); }).catch(() => {});
    },
  });
  const q = (s) => ms.el.querySelector(s);
  q("[data-send]").onclick = async () => {
    if (!ms.view) return;
    const c = ms.view.center();
    const label = String(q("[data-label]").value || "").trim().slice(0, 120);
    closeMapSheet();
    if (cur !== peer || curGid !== gid) return;
    await postToCurrentThread(JSON.stringify({ wt: "loc", lat: c.lat, lng: c.lng, label })).catch((e) => alert(String(e.message || e)));
    await paintThreadBody();
  };
  for (const b of ms.el.querySelectorAll("[data-live]")) b.onclick = async () => {
    closeMapSheet();
    try {
      await startLiveShare(peer, Number(b.dataset.live));
      followLive(peer);
    } catch (e) {
      if (e instanceof GeoBlocked) showGeoBlocked($("wt-msgs"));
      else alert(String(e.message || e));
    }
  };
}

function showPlace(p) {
  const ms = openMapSheet({
    title: p.label || zhLabel("Location", "位置", "位置"),
    sub: p.lat.toFixed(5) + ", " + p.lng.toFixed(5),
    map: { center: p, zoom: 16, point: { lat: p.lat, lng: p.lng, label: p.label || "" } },
    foot: `<div class="wt-mapsheet-ft"><button type="button" data-copy>${esc(zhLabel("Copy coordinates", "複製座標", "复制坐标"))}</button></div>`,
    ready: (v) => { if (lastGeoPos) v.me(lastGeoPos); },
  });
  const b = ms.el.querySelector("[data-copy]");
  b.onclick = () => kernel.call("device.copy", p.lat + "," + p.lng).then(() => { b.textContent = "✓"; }).catch(() => {});
}

/** Latest live fix each way in a 1:1 thread. */
async function liveFixes(peer, pull) {
  const out = {};
  for (const m of await loadThreadFeeds(peer, { pull })) {
    const wt = parseWt(m.text);
    if (wt && wt.wt === "live") out[m.dir] = Object.assign({ ts: m.ts }, wt);
  }
  return out;
}
function agoText(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : Math.round(s / 3600) + "h";
}
/** Follow a live share while the map is open: both ends, refreshed in place. */
function followLive(peer) {
  const self = peer.pub === kernel.id.pubHex;
  const ms = openMapSheet({
    title: zhLabel("Live location", "即時位置", "实时位置"),
    map: { zoom: 15, center: lastGeoPos || undefined },
    foot: `<div class="wt-mapsheet-ft"><div class="who" data-who></div><div class="row" data-mine></div></div>`,
    ready: (v) => {
      let framed = false, tick = 0;
      const paint = async () => {
        if (mapSheet !== ms) return;
        if (!ms.el.isConnected) return closeMapSheet();
        const f = await liveFixes(peer, ++tick % 3 === 0).catch(() => ({}));
        if (mapSheet !== ms) return;
        const now = Date.now();
        const lines = [], pins = [];
        for (const [dir, name, color] of [["in", displayNameSync(peer.pub, peer.traceid), "#f0506e"], ["out", zhLabel("You", "你", "你"), "#1a73e8"]]) {
          if (self && dir === "in") continue;
          const x = f[dir];
          const on = !!(x && x.until > now && validLatLng(+x.lat, +x.lng));
          if (on) pins.push({ lat: +x.lat, lng: +x.lng, label: name, color });
          lines.push(`<div><b>${esc(name)}</b> · ${on
            ? `<span style="color:var(--wt-green)">● ${esc(zhLabel("live", "即時", "实时"))}</span> · ${agoText(x.ts)} · ${esc(zhLabel("until", "至", "至"))} ${esc(new Date(+x.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}`
            : esc(zhLabel("not sharing", "未共享", "未共享"))}</div>`);
        }
        v.pins(pins);
        if (lastGeoPos) v.me(lastGeoPos);
        if (!framed && (pins.length || lastGeoPos)) { framed = true; v.fit(lastGeoPos ? [...pins, lastGeoPos] : pins, 56); }
        ms.el.querySelector("[data-who]").innerHTML = lines.join("");
        const mine = ms.el.querySelector("[data-mine]");
        const sharing = liveShares.has(peer.pub);
        const sig = sharing ? "stop" : "start";
        if (mine.dataset.sig === sig) return;
        mine.dataset.sig = sig;
        mine.innerHTML = sharing
          ? `<button type="button" data-stop>${esc(zhLabel("Stop sharing", "停止共享", "停止共享"))}</button>`
          : `<span>${esc(zhLabel("Share live", "即時共享", "实时共享"))}</span>${LIVE_SPANS.map(([n, l]) => `<button type="button" data-live="${n}">${l}</button>`).join("")}`;
        const stop = mine.querySelector("[data-stop]");
        if (stop) stop.onclick = () => stopLiveShare(peer.pub).then(paint);
        for (const b of mine.querySelectorAll("[data-live]")) b.onclick = () => startLiveShare(peer, Number(b.dataset.live)).then(paint).catch((e) => alert(String(e.message || e)));
      };
      paint();
      ms.timer = setInterval(paint, 5000);
    },
  });
}

async function sendFileFromInput(input, mediaOnly) {
  if ((!cur && !curGid) || !input || !input.files || !input.files[0]) return;
  const file = input.files[0];
  input.value = "";
  if (mediaOnly && file.type && !/^(image|video|audio)\//i.test(file.type)) {
    alert("Choose a photo, video or audio file");
    return;
  }
  if (file.size > SEND_FILE_MAX) {
    alert("Max " + Math.round(SEND_FILE_MAX / (1024 * 1024)) + " MB");
    return;
  }
  const attId = Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  const path = curGid
    ? [...PATHS.PROFILE, kernel.id.traceid, kernel.id.pubHex, "att", attId]
    : [...(await kernel.trust.chatRoot(cur.pub, cur.traceid)), "att", attId];
  const meta = { kind: "file", name: file.name, mime: file.type || "application/octet-stream" };
  // Stream into blobs — avoid holding the whole file in a Uint8Array (UDP/disk path from native).
  if (typeof kernel.db.writeStream === "function" && typeof file.stream === "function") {
    await kernel.db.writeStream(path, file, meta, { maxBytes: SEND_FILE_MAX });
  } else {
    const buf = await file.arrayBuffer();
    await kernel.db.write(path, new Uint8Array(buf), meta);
  }
  const payload = {
    wt: "file",
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    path,
  };
  await postToCurrentThread(JSON.stringify(payload));
  await paintThreadBody();
}

$("wt-file-media").onchange = () => sendFileFromInput($("wt-file-media"), true);
$("wt-file-any").onchange = () => sendFileFromInput($("wt-file-any"), false);

async function paintMyQr(main) {
  const card = await kernel.call("people.card").catch(() => null);
  const cardTxt = cardTextFromKernel(card);
  const svg = await kernel.call("qr.svg", [cardTxt, 200]).catch(() => "");
  main.innerHTML = `<div class="wt-scroll"><div class="wt-qr-wrap">${svg}<div>${esc(kernel.id.traceid)}</div><div class="wt-preview">TraceID</div><small class="wt-tid-cap">${esc(TID_CAP)}</small></div></div>`;
}

async function paintNewFriends() {
  const main = $("wt-main");
  await refreshPendingIncoming();
  if (!pendingIncomingRows.length) {
    main.innerHTML = `<div class="wt-scroll"><div class="wt-empty">No friend requests.</div></div>`;
    return;
  }
  const vouched = pendingIncomingRows.filter((r) => r.imp.vouch > 0);
  const others = pendingIncomingRows.filter((r) => !r.imp.vouch);
  const shown = nfShowAll ? pendingIncomingRows : vouched.concat(others.slice(0, 20));
  const dismiss = async (rows) => {
    const st = await ensureState();
    for (const r of rows) st.dismissed[r.pub] = { sig: incomingTagSig(r.tags), ts: Date.now() };
    stateCache = st;
    await writeState({ dismissed: st.dismissed });
  };
  main.innerHTML = `<div class="wt-scroll">
    <div class="wt-note">${pendingIncomingRows.length} requests · ${vouched.length} vouched for by your circle</div>
    <div class="wt-tr-quick">
      <button type="button" id="wt-nf-accept-v"${vouched.length ? "" : " disabled"}>Accept vouched (${vouched.length})</button>
      <button type="button" id="wt-nf-ignore-o"${others.length ? "" : " disabled"}>Ignore unknown (${others.length})</button>
    </div>
    <div id="wt-nf-list"></div>
    ${shown.length < pendingIncomingRows.length ? `<div class="wt-pad"><button type="button" id="wt-nf-more">Show ${pendingIncomingRows.length - shown.length} more</button></div>` : ""}
  </div>`;
  $("wt-nf-accept-v").onclick = async () => {
    if (!confirm("Accept " + vouched.length + " people your circle vouches for?")) return;
    for (const r of vouched) if (r.tid) await acceptFriend(r.tid, r.pub).catch(() => {});
    await refreshPendingIncoming();
    paintAll();
  };
  $("wt-nf-ignore-o").onclick = async () => {
    if (!confirm("Ignore " + others.length + " requests nobody in your circle vouches for?")) return;
    await dismiss(others);
    await refreshPendingIncoming();
    paintAll();
  };
  const more = $("wt-nf-more");
  if (more) more.onclick = () => { nfShowAll = true; paintAll(); };
  const box = $("wt-nf-list");
  for (const row of shown) {
    const tid = row.tid || row.pub.slice(0, 10) + "…";
    const hue = hueFromStr(tid);
    const el = document.createElement("div");
    el.className = "wt-inv";
    el.style.margin = "8px 14px";
    el.innerHTML = `<div class="wt-row" style="border:0;padding:0;min-height:0;background:transparent">
      ${avatarHtml(row.pub, tid)}
      <div class="wt-row-main"><div class="wt-row-top"><b>${esc(tid)}</b>${impBadge(row.imp)}</div>
      <div class="wt-preview">They want: ${esc(peopleTags(row.tags).map((t) => tagMeta(t).label).join(", ") || "friend")}</div>
      <div class="wt-preview">${row.imp.vouch ? row.imp.vouch + " in your circle vouch for them" : "Nobody in your circle knows them"}</div></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">
        <button type="button" class="wt-send-btn" style="min-width:64px;min-height:44px;font-size:14px;border-radius:4px;padding:0 12px" data-act="accept">Accept</button>
        <button type="button" style="min-height:44px;padding:0 12px;border-radius:4px;border:.5px solid var(--wt-sep);background:var(--wt-cell);font:inherit" data-act="apply">Review</button>
        <button type="button" style="min-height:44px;padding:0 12px;border:0;background:transparent;color:var(--wt-muted);font:inherit" data-act="ignore">Ignore</button>
      </div>`;
    el.querySelector("[data-act=accept]").onclick = async () => {
      try {
        if (!row.tid) throw new Error("Need their traceid");
        await acceptFriend(row.tid, row.pub);
        screen = "list";
        await refreshPendingIncoming();
        paintAll();
      } catch (e) {
        alert(String(e.message || e));
      }
    };
    el.querySelector("[data-act=apply]").onclick = () => openTrust({ pub: row.pub, traceid: row.tid }, { theirs: row.tags, back: "newfriends", from: "request" });
    el.querySelector("[data-act=ignore]").onclick = async () => {
      await dismiss([row]);
      await refreshPendingIncoming();
      paintAll();
    };
    box.appendChild(el);
  }
}

/** People who follow me (follow / hub provider). Not requests — they ask for nothing of mine. */
async function paintFollowers() {
  const main = $("wt-main");
  await refreshPendingIncoming();
  const rows = followerRows.slice(0, 300);
  const imps = rows.length ? await kernel.call("people.impressions", [rows.map((r) => r.pub)]).catch(() => ({})) : {};
  main.innerHTML = `<div class="wt-scroll">
    <div class="wt-note">${followerRows.length} people follow you. They read your public Topics; following them back is up to you.</div>
    ${rows.map((r) => {
      const tid = r.tid || r.pub.slice(0, 10) + "…";
      const imp = imps[r.pub] || { level: 0, mine: [] };
      return `<div class="wt-row" data-pub="${esc(r.pub)}" data-tid="${esc(r.tid)}">${avatarHtml(r.pub, tid)}
        <div class="wt-row-main"><div class="wt-row-top"><b>${esc(displayNameSync(r.pub, tid))}</b>${impBadge(imp)}</div>
        <div class="wt-preview">${esc(r.tags.map((t) => tagMeta(t).label).join(", "))}</div></div>
        ${imp.mine && imp.mine.length ? "" : `<button type="button" class="wt-send-btn" style="min-height:40px;padding:0 12px;font-size:14px;border-radius:4px" data-back>Follow back</button>`}</div>`;
    }).join("") || `<div class="wt-empty">No followers yet.</div>`}
  </div>`;
  for (const el of main.querySelectorAll(".wt-row[data-pub]")) {
    const peer = { pub: el.dataset.pub, traceid: el.dataset.tid };
    el.onclick = (e) => { if (!e.target.closest("[data-back]")) openTrust(peer, { back: "followers", from: "topic" }); };
    const b = el.querySelector("[data-back]");
    if (b) b.onclick = async () => {
      try { await setPeerTags(peer.traceid, peer.pub, ["follow"]); paintAll(); } catch (err) { alert(String(err.message || err)); }
    };
  }
}

/** Glance at how much trust stands behind a name: ◆ = mine, number = contacts vouching. */
function impBadge(imp) {
  if (!imp) return "";
  if (imp.me) return `<span class="wt-imp l5">you</span>`;
  const mine = imp.mine && imp.mine.length;
  if (!mine && !imp.vouch) return `<span class="wt-imp l0">○</span>`;
  return `<span class="wt-imp l${imp.level | 0}" title="${mine ? "You trust them" : ""}${mine && imp.vouch ? " · " : ""}${imp.vouch ? imp.vouch + " in your circle vouch" : ""}">${mine ? "◆" : ""}${imp.vouch || ""}</span>`;
}

async function paintProfile() {
  const main = $("wt-main");
  const p = profilePeer;
  if (!p) { screen = "list"; return paintContacts(); }
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const rec = (dir.people || []).find((x) => x.pub === p.pub) || p;
  profilePeer = Object.assign({}, peerOf(rec), { tags: rec.tags || p.tags || [] });
  const peer = profilePeer;
  const dn = displayNameSync(peer.pub, peer.traceid);
  const hue = hueFromStr(peer.traceid || peer.pub);
  await loadTagCatalog();
  const labels = peopleTags(peer.tags).filter((t) => !isGroupTag(t)).map((t) => tagMeta(t).label);
  const dot = await kernel.call("net.dotOf", peer.pub).catch(() => ({ color: "gray" }));
  const circle = await kernel.call("people.circle", [peer.pub, peer.traceid]).catch(() => null);
  const vouchers = (circle && circle.vouchers) || [];
  const ring = circle && circle.people
    ? `<div class="wt-preview" style="margin-top:8px;text-align:center"><b style="font-size:18px;color:var(--wt-text)">${vouchers.length}</b> / ${circle.people} ${esc(zhLabel("of your contacts also trust them", "位聯絡人也信任對方", "位联系人也信任对方"))}
        ${vouchers.length ? `<div class="tp-dots" style="justify-content:center;margin-top:6px">${vouchers.slice(0, 8).map((v) => tpAvatar({ pub: v.pub, tid: v.tid })).join("")}</div>` : ""}</div>`
    : "";
  main.innerHTML = `
    <div class="wt-scroll">
      <div class="wt-profile-hd">
        ${avatarHtml(peer.pub, peer.traceid)}
        <div class="wt-display-name">${esc(dn)}${officialBadge(peer.pub)}</div>
        <div class="wt-profile-id">TraceID: ${esc(peer.traceid || "?")}</div>
        <div class="wt-profile-dot"><span class="wt-dot wt-dot-${esc(dot.color || "gray")}">●</span> ${esc(dotLegend(dot))}</div>
        ${ring}
      </div>
      ${labels.length ? `<div class="wt-chips">${labels.map((t) => `<span class="wt-chip">${esc(t)}</span>`).join("")}</div>` : ""}
      <div class="wt-cells">
        <button type="button" class="wt-cell" id="wt-profile-msg"><span>Messages</span><b class="wt-chev">›</b></button>
        <button type="button" class="wt-cell" id="wt-profile-remark"><span>Set remark</span><b class="wt-chev">›</b></button>
        <button type="button" class="wt-cell" id="wt-profile-labels"><span>Trust &amp; tags</span><b class="wt-chev">›</b></button>
        <button type="button" class="wt-cell" id="wt-profile-perms"><span>What they can access</span><b class="wt-chev">›</b></button>
      </div>
      <div class="wt-cells">
        <button type="button" class="wt-cell wt-danger-cell" id="wt-profile-block"><span>Block</span></button>
        <button type="button" class="wt-cell wt-danger-cell" id="wt-profile-delete"><span>Delete contact</span></button>
      </div>
    </div>`;
  $("wt-profile-msg").onclick = () => openThread(peer);
  $("wt-profile-remark").onclick = async () => {
    const st = await ensureState();
    const prev = (st.remarks && st.remarks[peer.pub]) || "";
    const v = window.prompt("Remark name", prev);
    if (v == null) return;
    const trimmed = String(v).trim();
    if (trimmed) st.remarks[peer.pub] = trimmed;
    else delete st.remarks[peer.pub];
    stateCache = st;
    await writeState({ remarks: st.remarks });
    paintAll();
  };
  $("wt-profile-labels").onclick = () => openTrust(peer, { back: "profile", from: "profile" });
  $("wt-profile-perms").onclick = () => { screen = "perms"; paintAll(); };
  $("wt-profile-block").onclick = async () => {
    if (!confirm("Block " + dn + "?")) return;
    await blockPeer(peer);
    profilePeer = null;
    screen = "list";
    paintAll();
  };
  $("wt-profile-delete").onclick = async () => {
    if (!confirm("Delete " + dn + " from contacts?")) return;
    try {
      await setPeerTags(peer.traceid, peer.pub, []);
      profilePeer = null;
      screen = "list";
      paintAll();
    } catch (e) {
      alert(String(e.message || e));
    }
  };
}

async function paintPerms() {
  const main = $("wt-main");
  const peer = profilePeer;
  if (!peer) { screen = "list"; return paintContacts(); }
  const accessRows = [];
  for (const root of (USER_ROOTS || []).map((r) => (Array.isArray(r) ? r[0] : r))) {
    const acc = await kernel.trust.accessAt([root], peer.pub, { dir: "sup", jobRoot: root, peerMode: "E" });
    accessRows.push({ root, ok: acc.ok });
  }
  main.innerHTML = `
    <div class="wt-scroll">
      <div class="wt-note">What your tags for ${esc(displayNameSync(peer.pub, peer.traceid))} let them sync from you. Change it in Trust &amp; tags.</div>
      <div class="wt-cells">${accessRows.map((r) => `<div class="wt-cell" style="cursor:default"><span>${esc(pathLabel([r.root]))}</span><span style="flex:none;color:${r.ok ? "var(--wt-green)" : "var(--wt-muted)"}">${r.ok ? "Open" : "Fenced"}</span></div>`).join("")}</div>
    </div>`;
}

// ---- Trust & tags -----------------------------------------------------------------------------
// One screen decides who someone is to me: it shows how the people I already trust vouch for
// them (people.circle, per tag of mine), suggests what my circle agrees on, and lets me pick.
// Tags and their sync clocks are managed here too (people.tags / setLaw / share) — no Filer.
const WT_TAGS = {
  chat: { label: "Chat only", hint: "Messages and nothing else" },
};
const FREQS = [[15, "Live"], [60, "Every minute"], [900, "Every 15 min"], [3600, "Hourly"],
  [86400, "Daily"], [604800, "Weekly"], [2592000, "Monthly"]];
const ROOT_LABEL = { hub: "Hub · programs", contact: "Contact card", profile: "Profile", activity: "Activity", store: "Store", topic: "Topic", key: "Keys", notify: "Activity" };
let tagCatCache = null;

function freqLabel(s) {
  if (s == null) return "Inherited";
  const hit = FREQS.find(([n]) => n === s);
  return hit ? hit[1] : s < 3600 ? Math.round(s / 60) + " min" : Math.round(s / 3600) + " h";
}
function pathLabel(path) {
  const segs = path || [];
  const me = [segs[1], segs[2]].join("/") === kernel.id.traceid + "/" + kernel.id.pubHex;
  const base = ROOT_LABEL[segs[0]] || "/" + segs[0];
  const rest = me ? segs.slice(3) : segs.slice(1);
  return rest.length ? base + " › " + rest.join(" › ") : base;
}
function tagMeta(tag, cat) {
  const row = (cat || tagCatCache || []).find((x) => x.tag === tag);
  const p = row && row.preset;
  const wt = WT_TAGS[tag];
  return {
    label: (p && p.label) || (wt && wt.label) || tag,
    hint: (p && p.hint) || (wt && wt.hint) || (row && row.laws.length ? "" : "A label — no sync of its own"),
    row,
  };
}
function pairOf(ls) {
  const claims = (ls || []).find((l) => l.xfer === "L");
  const bodies = (ls || []).find((l) => l.xfer === "D");
  return { claims, bodies, pair: !!(claims && bodies), law: claims && bodies ? claims : ((ls || [])[0] || null) };
}
function lawLine(row) {
  if (!row || !row.laws.length) return "label";
  const by = new Map();
  for (const l of row.laws) {
    const k = (l.path || []).join("/");
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(l);
  }
  return [...by.values()].map((ls) => {
    const p = pairOf(ls);
    const path = (p.claims || p.bodies || ls[0]).path;
    if (p.pair) return pathLabel(path) + " · claims " + freqLabel(p.claims.freq).toLowerCase() + ", bodies " + freqLabel(p.bodies.freq).toLowerCase();
    return pathLabel(ls[0].path) + " " + freqLabel(ls[0].freq).toLowerCase();
  }).join(" · ");
}
async function friendTopicLaws() {
  const cat = await kernel.call("people.tags").catch(() => []);
  const friend = (cat || []).find((t) => t.tag === "friend");
  const laws = ((friend && friend.laws) || []).filter((l) => (l.path || []).join("/") === "topic");
  const p = pairOf(laws);
  return { claims: p.claims, raw: laws.find((l) => l.xfer === "D"), later: p.pair, freq: (p.claims && p.claims.freq) || (laws[0] && laws[0].freq) || 1800 };
}
async function setFriendTopicBodies(later) {
  const cur = await friendTopicLaws();
  if (!cur.claims) await kernel.call("people.setLaw", [["topic"], "friend", { row: "L", mode: "E", freq: cur.freq, audit: "O" }]);
  if (later) await kernel.call("people.setLaw", [["topic"], "friend", { row: "D", mode: "E", freq: 86400, audit: "O" }]);
  else if (cur.raw) await kernel.call("people.setLaw", [["topic"], "friend", { row: "D", off: true }]);
  tagCatCache = null;
}
async function offerTopicBodies() {
  const cur = await friendTopicLaws();
  const pick = await LT.ui.choice("Topic bodies for friends. Now: " + (cur.later ? "bodies later (daily)" : "with claims"), [
    { id: "with", label: "Bodies: with claims" },
    { id: "later", label: "Bodies later (daily)" },
  ]);
  if (pick == null) return;
  await setFriendTopicBodies(pick === "later" || pick === 1);
}
async function loadTagCatalog() {
  tagCatCache = (await kernel.call("people.tags").catch(() => [])).filter((r) => !isGroupTag(r.tag));
  return tagCatCache;
}
/** from: request | topic | search | qr | intro | profile — decides the first guess, never the outcome. */
function openTrust(peer, opts) {
  const o = opts || {};
  trustPeer = {
    pub: String(peer.pub || "").toLowerCase(), traceid: peer.traceid || peer.tid || "",
    theirs: o.theirs || null, back: o.back || screen, from: o.from || "search", tab: mainTab,
  };
  mainTab = "contacts";
  trustPick = null;
  trustOpen = "";
  screen = "trust";
  paintAll();
}
function openTag(tag, back) {
  curTag = tag;
  tagBack = back || screen;
  screen = "tag";
  paintAll();
}
function circleLine(c) {
  if (!c || !c.people) return "Nobody in your circle yet";
  if (!c.vouchers.length) return "No one in your circle vouches for them yet";
  return c.vouchers.length + " of " + c.people + " people you trust vouch for them";
}

async function paintTrust() {
  const main = $("wt-main");
  const p = trustPeer;
  if (!p) { screen = "list"; return paintContacts(); }
  const [circle, cat, dot] = await Promise.all([
    kernel.call("people.circle", [p.pub, p.traceid]).catch(() => null),
    loadTagCatalog(),
    kernel.call("net.dotOf", p.pub).catch(() => ({ color: "gray" })),
  ]);
  const mine = peopleTags(circle ? circle.mine : await tagsOfPeer(p.pub));
  const known = mine.length > 0;
  const keep = mine.filter(isGroupTag);
  const suggest = (circle ? circle.suggest : []).filter((t) => !isGroupTag(t));
  if (!trustPick) {
    const theirs = peopleTags(p.theirs || []).filter((t) => !isGroupTag(t) && !FOLLOW_TAGS.has(t));
    trustPick = new Set(known ? mine.filter((t) => !isGroupTag(t))
      : p.from === "request" && theirs.length ? theirs.concat(suggest)
        : p.from === "topic" ? ["follow"]
          : suggest.length ? suggest : ["friend"]);
  }
  const names = [...new Set(cat.map((r) => r.tag).concat(Object.keys(WT_TAGS), [...trustPick], suggest))];
  const dn = displayNameSync(p.pub, p.traceid);
  const hue = hueFromStr(p.traceid || p.pub);
  const scopes = circle ? circle.scopes : [];
  const scopeHtml = scopes.map((s) => {
    const m = tagMeta(s.tag, cat);
    const open = trustOpen === s.tag;
    const who = open ? circle.vouchers.filter((v) => s.vouch.includes(v.pub)) : [];
    return `<div class="wt-scope" data-scope="${esc(s.tag)}"><span class="nm">${esc(m.label)}</span>`
      + `<span class="bar"><u style="width:${(100 * s.heard / s.size).toFixed(1)}%"></u><i style="width:${(100 * s.vouch.length / s.size).toFixed(1)}%"></i></span>`
      + `<span class="n">${s.vouch.length}/${s.size}</span></div>`
      + (open ? `<div class="wt-scope-who">${who.length ? who.map((v) => `<b>${esc(displayNameSync(v.pub, v.tid))}</b>: ${esc(v.tags.map((t) => tagMeta(t, cat).label).join(", "))}`).join("<br>")
        : "No one here vouches for them."}${s.heard < s.size ? `<br>${s.size - s.heard} haven't shared a vouch list with you yet.` : ""}</div>` : "");
  }).join("");
  const tally = circle ? Object.entries(circle.tally).sort((a, b) => b[1] - a[1]) : [];
  const facts = [
    tally.length ? "They call them " + tally.map(([t, n]) => tagMeta(t, cat).label + " ×" + n).join(", ") : "",
    circle && circle.mutual ? "They vouch for " + circle.mutual.length + " of your contacts" : "",
    p.theirs && p.theirs.length ? "They asked you for " + peopleTags(p.theirs).map((t) => tagMeta(t, cat).label).join(", ") : "",
  ].filter(Boolean);
  const picked = [...trustPick];
  const hints = picked.map((t) => { const m = tagMeta(t, cat); return m.hint ? `<b>${esc(m.label)}</b> · ${esc(m.hint)}` : ""; }).filter(Boolean);
  main.innerHTML = `
    <div class="wt-scroll">
      <div class="wt-profile-hd">
        ${avatarHtml(p.pub, p.traceid)}
        <div class="wt-display-name">${esc(dn)}</div>
        <div class="wt-profile-id">TraceID: ${esc(p.traceid || "?")}</div>
        <div class="wt-profile-dot"><span class="wt-dot wt-dot-${esc(dot.color || "gray")}">●</span> ${esc(dotLegend(dot))}</div>
      </div>
      <div class="wt-section-hd">In your circle</div>
      <div class="wt-cells">
        <div class="wt-tr-sum"><button type="button" class="wt-tr-refresh" id="wt-tr-refresh">Refresh</button>
          ${circle && circle.vouchers.length ? `<b>${circle.vouchers.length}</b>${esc("of " + circle.people + " people you trust vouch for them")}` : esc(circleLine(circle))}
          ${circle && circle.people ? `<div class="wt-preview">Heard from ${circle.heard} of ${circle.people}</div>` : ""}
          ${facts.map((f) => `<div class="wt-preview">${esc(f)}</div>`).join("")}</div>
        ${scopeHtml}
      </div>
      <div class="wt-section-hd">Your trust</div>
      <div class="wt-cells">
        <div class="wt-tags" id="wt-tr-tags">${names.map((t) => `<button type="button" class="wt-tag${trustPick.has(t) ? " on" : ""}${suggest.includes(t) ? " sug" : ""}" data-tag="${esc(t)}">${suggest.includes(t) ? "✦ " : ""}${esc(tagMeta(t, cat).label)}</button>`).join("")}<button type="button" class="wt-tag add" id="wt-tr-new">+ Tag</button></div>
        <div class="wt-tr-quick">
          <button type="button" id="wt-tr-follow"${suggest.length ? "" : " disabled"}>As my circle</button>
          <button type="button" id="wt-tr-only">Just follow</button>
          <button type="button" id="wt-tr-chat">Chat only</button>
        </div>
        ${hints.length ? `<div class="wt-tag-hints">${hints.join("<br>")}</div>` : ""}
      </div>
      <div class="wt-note">✦ = what most of your circle uses. Long-press a tag to set what it syncs and how often.</div>
      <div class="wt-tr-go"><button type="button" id="wt-tr-save"${trustPick.size ? "" : " disabled"}>${known ? "Save" : [...trustPick].every((t) => FOLLOW_TAGS.has(t)) ? "Follow" : "Add to contacts"}</button></div>
    </div>`;
  const repaint = () => { const y = main.querySelector(".wt-scroll").scrollTop; paintTrust().then(() => { const s = main.querySelector(".wt-scroll"); if (s) s.scrollTop = y; }); };
  for (const el of main.querySelectorAll("[data-scope]")) {
    el.onclick = () => { trustOpen = trustOpen === el.dataset.scope ? "" : el.dataset.scope; repaint(); };
  }
  for (const el of main.querySelectorAll("#wt-tr-tags [data-tag]")) {
    const tag = el.dataset.tag;
    el.onclick = () => {
      if (trustPick.has(tag)) trustPick.delete(tag);
      else {
        trustPick.add(tag);
        if (tag === "chat") trustPick.delete("friend");
        else if (tag === "friend") { trustPick.delete("chat"); trustPick.delete("follow"); }
        else if (tag === "follow") trustPick.delete("friend");
      }
      repaint();
    };
    bindContextMenu(el, () => openTag(tag, "trust"));
  }
  $("wt-tr-new").onclick = () => {
    const v = window.prompt("New tag");
    const t = String(v || "").trim();
    if (!t || isGroupTag(t) || LT.isThreadTag(t)) return;
    trustPick.add(t);
    repaint();
  };
  $("wt-tr-follow").onclick = () => { trustPick = new Set(suggest.length ? suggest : ["friend"]); repaint(); };
  $("wt-tr-only").onclick = () => { trustPick = new Set(["follow"]); repaint(); };
  $("wt-tr-chat").onclick = () => { trustPick = new Set(["chat"]); repaint(); };
  $("wt-tr-refresh").onclick = async () => {
    $("wt-tr-refresh").textContent = "Asking…";
    await kernel.call("people.refreshCircle", [p.pub, p.traceid]).catch(() => null);
    setTimeout(() => { if (screen === "trust" && trustPeer === p) repaint(); }, 4000);
  };
  $("wt-tr-save").onclick = async () => {
    try {
      if (!p.traceid) throw new Error("Need their TraceID");
      const tags = [...new Set(keep.concat([...trustPick]))];
      const wasRequest = !known && pendingIncomingRows.some((r) => r.pub === p.pub);
      await setPeerTags(p.traceid, p.pub, tags);
      const chats = tags.some((t) => !FOLLOW_TAGS.has(t));
      if (chats) await ensureChatLaws({ traceid: p.traceid, pub: p.pub });
      if (chats && wasRequest) await greetAccepted(p.traceid, p.pub);
      await refreshPendingIncoming();
      profilePeer = Object.assign(peerOf({ pub: p.pub, tid: p.traceid }), { tags });
      trustPeer = null;
      trustPick = null;
      screen = "profile";
      paintAll();
    } catch (e) {
      alert(String(e.message || e));
    }
  };
}

async function paintTags() {
  const main = $("wt-main");
  const cat = await loadTagCatalog();
  main.innerHTML = `<div class="wt-scroll">
    <div class="wt-note">A tag is a group of people. What it syncs, and how often, decides whose data you take and whose votes count.</div>
    <div class="wt-cells" id="wt-tag-list"></div>
    <div class="wt-cells"><button type="button" class="wt-cell" id="wt-tag-new"><span style="color:var(--wt-link)">New tag</span></button></div></div>`;
  const box = $("wt-tag-list");
  for (const row of cat) {
    const m = tagMeta(row.tag, cat);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wt-cell";
    btn.innerHTML = `<span>${esc(m.label)}${row.shared ? " 👁" : ""}<small>${esc(lawLine(row))}</small></span><span class="wt-preview" style="flex:none;margin:0">${row.members}</span><b class="wt-chev">›</b>`;
    btn.onclick = () => openTag(row.tag, "tags");
    box.appendChild(btn);
  }
  $("wt-tag-new").onclick = () => {
    const t = String(window.prompt("New tag") || "").trim();
    if (!t || isGroupTag(t) || LT.isThreadTag(t)) return;
    openTag(t, "tags");
  };
}

// ---- tag laws as a tree ---------------------------------------------------------------------
// Every path a tag can reach, from the six roots down as far as the tree goes. A row says in
// words what the path is (not just its folder name), and whether this tag syncs it by its own
// law here or inherits one from above. Homes (<tid>/<pub>) fold into one row named by person.
const TREE_ROOT_HINT = {
  hub: zhLabel("Programs anyone can install", "大家可安裝的程式", "大家可安装的程序"),
  contact: zhLabel("Who you are, to friends", "你對朋友的名片", "你对朋友的名片"),
  profile: zhLabel("Your social self and chats", "社交形象與聊天", "社交形象与聊天"),
  activity: zhLabel("Private live workspace", "私有的即時工作區", "私有的实时工作区"),
  store: zhLabel("Long words and media", "長文與媒體", "长文与媒体"),
  topic: zhLabel("The public square", "公共廣場", "公共广场"),
  key: zhLabel("Who may act for whom", "誰可代誰行事", "谁可代谁行事"),
};
const TREE_HOME_HINT = {
  contact: { config: zhLabel("Network settings", "網絡設定", "网络设置"), tag: zhLabel("Your trust laws", "你的信任法條", "你的信任法条"), vouch: zhLabel("Who you vouch for", "你為誰背書", "你为谁背书"), to: zhLabel("Relations", "關係", "关系") },
  profile: { "social.json": zhLabel("Name, photo, about", "名稱、頭像、簡介", "名称、头像、简介"), config: zhLabel("App & desk settings", "App 與桌面設定", "App 与桌面设置"), to: zhLabel("Chats", "聊天", "聊天"), groups: zhLabel("Groups", "群組", "群组"), att: zhLabel("Attachments", "附件", "附件") },
  activity: { notify: zhLabel("Inbox", "收件匣", "收件箱"), mi: zhLabel("Agents", "代理", "代理"), live: zhLabel("Live devices", "即時裝置", "实时设备"), port: zhLabel("Sync summary", "同步摘要", "同步摘要"), transfer: zhLabel("Transfers", "傳輸", "传输") },
  store: { topic: zhLabel("Topic overflow & media", "話題長文與媒體", "话题长文与媒体") },
  key: { to: zhLabel("Grants you signed", "你簽出的授權", "你签出的授权"), own: zhLabel("Things you hold", "你持有的物件", "你持有的物件") },
};
const tagTree = { open: new Set(), kids: new Map() };
async function treeKids(path) {
  const key = path.join("/");
  if (tagTree.kids.has(key)) return tagTree.kids.get(key);
  let names = (await kernel.ledger.childrenOf(path).catch(() => [])).filter((n) => n && !n.startsWith("."));
  // A TraceID folder whose only children are pubs is a home: fold it into one row per person.
  const rows = [];
  const homeRoot = path.length === 1 && ["contact", "profile", "activity", "store"].includes(path[0]);
  if (homeRoot) {
    for (const tid of names) {
      const pubs = (await kernel.ledger.childrenOf([...path, tid]).catch(() => [])).filter((p) => PUB_RE.test(p));
      for (const pub of pubs) rows.push({ path: [...path, tid, pub], home: { tid, pub } });
    }
    rows.sort((a, b) => (b.home.pub === kernel.id.pubHex) - (a.home.pub === kernel.id.pubHex) || a.home.tid.localeCompare(b.home.tid));
  } else {
    names = names.sort();
    for (const n of names) rows.push({ path: [...path, n] });
  }
  tagTree.kids.set(key, rows);
  return rows;
}
function treeLabel(node) {
  const p = node.path;
  if (p.length === 1) return { title: ROOT_LABEL[p[0]] || p[0], hint: TREE_ROOT_HINT[p[0]] || "" };
  if (node.home) {
    const me = node.home.pub === kernel.id.pubHex;
    return { title: me ? zhLabel("Mine", "我的", "我的") : displayNameSync(node.home.pub, node.home.tid), hint: "TraceID " + node.home.tid };
  }
  const leaf = p[p.length - 1];
  const homeAt = ["contact", "profile", "activity", "store"].includes(p[0]) && p.length >= 4 ? 3 : -1;
  if (homeAt > 0 && p.length === 4) {
    const h = (TREE_HOME_HINT[p[0]] || {})[leaf];
    if (h) return { title: h, hint: leaf };
  }
  if (p[0] === "topic" && p.length === 2) return { title: "✦ " + leaf, hint: zhLabel("Topic", "話題", "话题") };
  if (p[0] === "hub" && p.length === 2) {
    const about = {
      sys: zhLabel("System code", "系統程式碼", "系统代码"),
      engine: zhLabel("Engine & SYS tool", "引擎與系統工具", "引擎与系统工具"),
      poc: "POC",
    }[leaf];
    return { title: about || leaf, hint: about ? leaf : zhLabel("Program", "程式", "程序") };
  }
  if (PUB_RE.test(leaf)) return { title: displayNameSync(leaf, ""), hint: leaf.slice(0, 10) + "…" };
  return { title: leaf, hint: "" };
}

async function paintTag() {
  const main = $("wt-main");
  const tag = curTag;
  const cat = await loadTagCatalog();
  const m = tagMeta(tag, cat);
  const row = m.row || { tag, members: 0, shared: false, laws: [] };
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const members = (dir.people || []).filter((p) => (p.tags || []).includes(tag) && !isBlocked(p.pub));
  const roots = (USER_ROOTS || []).map((r) => (Array.isArray(r) ? r[0] : r));
  const lawsAt = (path) => row.laws.filter((l) => (l.path || []).join("/") === path.join("/"));
  const inherit = (path) => {
    for (let i = path.length - 1; i >= 1; i--) {
      const from = path.slice(0, i);
      const ls = lawsAt(from);
      if (ls.length) return { laws: ls, from };
    }
    return null;
  };
  // Laws deeper than anything shown still get a row: open their ancestors.
  for (const l of row.laws) for (let i = 1; i < l.path.length; i++) tagTree.open.add(l.path.slice(0, i).join("/"));
  const freqOpts = (law) => FREQS.map(([n, lab]) => `<option value="${n}"${law && law.freq === n ? " selected" : ""}>${esc(lab)}</option>`).join("")
    + (law && !FREQS.some(([n]) => n === law.freq) ? `<option value="${esc(law.freq)}" selected>${esc(freqLabel(law.freq))}</option>` : "");
  const opts = (law, isRoot) => `<option value="${isRoot ? "off" : "inherit"}"${law ? "" : " selected"}>${esc(isRoot ? zhLabel("Off", "關", "关") : zhLabel("Inherit", "沿用上層", "沿用上层"))}</option>` + freqOpts(law);
  const clock = (a, b) => `Claims every ${esc(freqLabel(a.freq))}<br>Bodies every ${esc(freqLabel(b.freq))}`;
  const nodes = [];
  const walk = async (node, depth) => {
    nodes.push({ node, depth });
    if (!tagTree.open.has(node.path.join("/"))) return;
    const kids = await treeKids(node.path);
    for (const k of kids.slice(0, 60)) await walk(k, depth + 1);
    if (kids.length > 60) nodes.push({ more: kids.length - 60, depth: depth + 1 });
  };
  for (const r of roots) await walk({ path: [r] }, 0);
  const rowHtml = (x, i) => {
    if (x.more) return `<div class="wt-tree-row more" style="--dep:${x.depth}">+ ${x.more}</div>`;
    const { node, depth } = x;
    const p = node.path;
    const key = p.join("/");
    const pb = pairOf(lawsAt(p));
    const law = pb.law;
    const up = law ? null : inherit(p);
    const upP = up ? pairOf(up.laws) : null;
    const isRoot = p.length === 1;
    const lab = treeLabel(node);
    const priv = !law && !up && (p[0] === "activity");
    const two = pb.pair || (upP && upP.pair);
    const state = pb.pair
      ? `<em class="own">${clock(pb.claims, pb.bodies)}</em>`
      : law
      ? `<em class="own">${esc(xferDirLabel(law.mode === "T" ? "E" : law.mode))} · ${law.xfer === "D" ? esc(zhLabel("files", "檔案", "文件")) : esc(zhLabel("catalog", "目錄", "目录"))}</em>`
      : upP && upP.pair ? `<em>↑ ${clock(upP.claims, upP.bodies)}</em>`
      : up ? `<em>↑ ${esc(freqLabel(upP.law.freq))} · ${esc(treeLabel({ path: up.from }).title)}</em>`
      : priv ? `<em>🔒 ${esc(zhLabel("private", "私有", "私有"))}</em>` : `<em>${esc(zhLabel("not synced", "不同步", "不同步"))}</em>`;
    const topicFriend = tag === "friend" && key === "topic" && !!law;
    let extra = "";
    if (topicFriend) extra = `<select data-body-mode><option value="with"${pb.pair ? "" : " selected"}>Bodies: with claims</option><option value="later"${pb.pair ? " selected" : ""}>Bodies later (daily)</option></select>`;
    else if (pb.pair) extra = `<select data-tree="${i}" data-row="D">${freqOpts(pb.bodies)}</select><button type="button" data-body-off="${i}">Remove</button>`;
    else if (law && law.xfer === "L") extra = `<button type="button" data-body-add="${i}">Bodies later</button>`;
    const controls = extra
      ? `<div class="wt-tree-laws"><select data-tree="${i}"${pb.pair ? " data-row=\"L\"" : ""}>${opts(law, isRoot)}</select>${extra}</div>`
      : `<select data-tree="${i}">${opts(law, isRoot)}</select>`;
    return `<div class="wt-tree-row${law ? " has" : ""}" style="--dep:${depth}">
      <button type="button" class="wt-tree-tw" data-tw="${esc(key)}">${tagTree.open.has(key) ? "▾" : "▸"}</button>
      <div class="wt-tree-t"><b>${esc(lab.title)}</b><span${two ? " class=\"rows\"" : ""}>${lab.hint ? esc(lab.hint) + " · " : ""}${state}</span></div>
      ${controls}</div>`;
  };
  main.innerHTML = `<div class="wt-scroll">
    ${m.hint ? `<div class="wt-note">${esc(m.hint)}</div>` : ""}
    <div class="wt-section-hd">${esc(zhLabel("What they sync from you", "他們從你這同步甚麼", "他们从你这同步什么"))}</div>
    <div class="wt-tree">${nodes.map(rowHtml).join("")}</div>
    <div class="wt-cells"><label class="wt-cell wt-switch-row"><span>Friends see you vouch with it<small>Listed in your vouch list, so your circle can weigh people</small></span><input type="checkbox" id="wt-tag-share"${row.shared ? " checked" : ""}></label></div>
    <div class="wt-section-hd">${members.length} ${members.length === 1 ? "person" : "people"}</div>
    <div id="wt-tag-members">${members.map((p) => {
      const hue = hueFromStr(p.tid || p.pub);
      return `<div class="wt-row" data-pub="${esc(p.pub)}">${avatarHtml(p.pub, p.tid)}<div class="wt-row-main"><div class="wt-row-top"><b>${esc(displayNameSync(p.pub, personTid(p.pub, p.tid)))}</b></div></div></div>`;
    }).join("")}</div>
    ${members.length || row.laws.length ? `<div class="wt-cells"><button type="button" class="wt-cell wt-danger-cell" id="wt-tag-drop"><span>Remove tag from everyone</span></button></div>` : ""}
  </div>`;
  const keepY = () => { const s = main.querySelector(".wt-scroll"); return s ? s.scrollTop : 0; };
  const repaint = async () => { const y = keepY(); await paintTag(); const s = main.querySelector(".wt-scroll"); if (s) s.scrollTop = y; };
  for (const b of main.querySelectorAll("[data-tw]")) b.onclick = () => {
    const k = b.dataset.tw;
    if (tagTree.open.has(k)) tagTree.open.delete(k); else tagTree.open.add(k);
    repaint();
  };
  for (const sel of main.querySelectorAll("select[data-tree]")) {
    sel.onchange = async () => {
      const path = nodes[+sel.dataset.tree].node.path;
      const v = sel.value;
      if (path[0] === "activity" && v !== "off" && v !== "inherit") {
        const ok = await LT.ui.confirm(zhLabel("Activity is private by default. Let this tag read this part of it?", "Activity 預設私有。要讓此標籤讀取這部分嗎？", "Activity 默认私有。要让此标签读取这部分吗？"));
        if (!ok) return repaint();
      }
      try {
        const patch = v === "off" || v === "inherit" ? null : { freq: +v };
        if (patch && sel.dataset.row) patch.row = sel.dataset.row;
        await kernel.call("people.setLaw", [path, tag, patch]);
      } catch (e) { alert(String(e.message || e)); }
      tagCatCache = null;
      repaint();
    };
  }
  for (const b of main.querySelectorAll("[data-body-add]")) b.onclick = async () => {
    const path = nodes[+b.dataset.bodyAdd].node.path;
    if (path[0] === "activity") {
      const ok = await LT.ui.confirm(zhLabel("Activity is private by default. Let this tag read this part of it?", "Activity 預設私有。要讓此標籤讀取這部分嗎？", "Activity 默认私有。要让此标签读取这部分吗？"));
      if (!ok) return;
    }
    const base = pairOf(lawsAt(path)).law;
    if (!base) return;
    try { await kernel.call("people.setLaw", [path, tag, { row: "D", mode: base.mode, freq: 86400, audit: base.audit }]); }
    catch (e) { alert(String(e.message || e)); }
    tagCatCache = null;
    repaint();
  };
  for (const b of main.querySelectorAll("[data-body-off]")) b.onclick = async () => {
    const path = nodes[+b.dataset.bodyOff].node.path;
    try { await kernel.call("people.setLaw", [path, tag, { row: "D", off: true }]); }
    catch (e) { alert(String(e.message || e)); }
    tagCatCache = null;
    repaint();
  };
  for (const sel of main.querySelectorAll("select[data-body-mode]")) sel.onchange = async () => {
    try { await setFriendTopicBodies(sel.value === "later"); }
    catch (e) { alert(String(e.message || e)); }
    repaint();
  };
  $("wt-tag-share").onchange = async (e) => {
    try { await kernel.call("people.share", [tag, e.target.checked]); } catch (err) { alert(String(err.message || err)); paintAll(); }
  };
  for (const el of main.querySelectorAll(".wt-row[data-pub]")) {
    el.onclick = () => {
      const p = members.find((x) => x.pub === el.dataset.pub);
      if (!p) return;
      profilePeer = Object.assign(peerOf(p), { tags: p.tags });
      screen = "profile";
      paintAll();
    };
  }
  const drop = $("wt-tag-drop");
  if (drop) drop.onclick = async () => {
    if (!confirm("Remove “" + m.label + "” from " + members.length + " people and stop what it syncs?")) return;
    try {
      for (const p of members) await setPeerTags(p.tid, p.pub, peopleTags(p.tags).filter((t) => t !== tag));
      for (const l of row.laws) await kernel.call("people.setLaw", [l.path, tag, null]);
      screen = tagBack === "tag" ? "tags" : tagBack;
      paintAll();
    } catch (e) { alert(String(e.message || e)); }
  };
}

async function paintIntroduced() {
  const main = $("wt-main");
  const view = await kernel.call("people.introduced").catch(() => ({ groups: [] }));
  const groups = view.groups || [];
  if (!groups.length) {
    main.innerHTML = `<div class="wt-scroll"><div class="wt-empty">No suggestions right now.</div></div>`;
    return;
  }
  main.innerHTML = `<div class="wt-scroll" id="wt-intro-scroll"></div>`;
  const box = $("wt-intro-scroll");
  for (const g of groups) {
    const viaLab = g.viaTid || g.via.slice(0, 12) + "…";
    const hd = document.createElement("div");
    hd.className = "wt-section-hd";
    hd.textContent = "Via " + viaLab;
    box.appendChild(hd);
    for (const p of g.people || []) {
      const tid = p.tid || p.pub.slice(0, 12);
      const hue = hueFromStr(tid);
      const el = document.createElement("div");
      el.className = "wt-row";
      el.innerHTML = `${avatarHtml(p.pub, tid)}
        <div class="wt-row-main"><div class="wt-row-top"><b>${esc(tid)}</b></div>
        <div class="wt-preview">${esc((p.tags || []).join(", ") || "untagged")}</div></div>
        <button type="button" class="wt-send-btn" style="min-height:44px;padding:0 14px;font-size:14px;border-radius:4px" data-add>Add</button>`;
      el.querySelector("[data-add]").onclick = () => openTrust({ pub: p.pub, traceid: p.tid }, { back: "introduced", from: "intro" });
      box.appendChild(el);
    }
  }
}

async function paintBlockedList() {
  const main = $("wt-main");
  const st = await ensureState();
  const pubs = Object.keys(st.blocked || {});
  if (!pubs.length) {
    main.innerHTML = `<div class="wt-scroll"><div class="wt-empty">No blocked contacts.</div></div>`;
    return;
  }
  main.innerHTML = `<div class="wt-scroll">${pubs.map((pub) => {
    const row = st.blocked[pub] || {};
    const tid = row.tid || pub.slice(0, 12) + "…";
    const hue = hueFromStr(tid);
    return `<div class="wt-row" data-pub="${esc(pub)}">${avatarHtml(pub, tid)}
      <div class="wt-row-main"><div class="wt-row-top"><b>${esc(tid)}</b></div></div>
      <button type="button" style="min-height:44px;padding:0 12px;border-radius:4px;border:.5px solid var(--wt-sep);background:var(--wt-cell);font:inherit" data-unblock>${esc(zhLabel("Unblock", "解除封鎖", "解除拉黑"))}</button></div>`;
  }).join("")}</div>`;
  for (const el of main.querySelectorAll(".wt-row[data-pub]")) {
    el.querySelector("[data-unblock]").onclick = async () => {
      await unblockPeer(el.getAttribute("data-pub"));
      paintAll();
    };
  }
}

async function paintContacts() {
  const main = $("wt-main");
  if (screen === "myqr") {
    await paintMyQr(main);
    return;
  }
  if (screen === "newfriends") {
    await paintNewFriends();
    return;
  }
  if (screen === "profile") {
    await paintProfile();
    return;
  }
  if (screen === "trust") {
    await paintTrust();
    return;
  }
  if (screen === "perms") {
    await paintPerms();
    return;
  }
  if (screen === "tags") {
    await paintTags();
    return;
  }
  if (screen === "followers") {
    await paintFollowers();
    return;
  }
  if (screen === "tag") {
    await paintTag();
    return;
  }
  if (screen === "introduced") {
    await paintIntroduced();
    return;
  }
  if (screen === "blocked") {
    await paintBlockedList();
    return;
  }
  if (screen === "add") {
    const card = await kernel.call("people.card").catch(() => null);
    const cardTxt = cardTextFromKernel(card);
    const qrSvg = await kernel.call("qr.svg", [cardTxt, 200]).catch(() => "");
    main.innerHTML = `
      <div class="wt-scroll">
        <div class="wt-pad">
          <label class="wt-preview" style="display:block;margin-bottom:4px">${esc(zhLabel("TraceID or card", "TraceID 或完整名片", "TraceID 或完整名片"))}</label><small class="wt-tid-cap">${esc(TID_CAP)}</small>
          <input id="wt-add-q" placeholder="${esc(zhLabel("alex@home  or  alex@home/<key>", "alex@home  或  alex@home/<金鑰>", "alex@home  或  alex@home/<密钥>"))}" aria-label="TraceID or card">
          <button type="button" class="pri" id="wt-add-search">${esc(zhLabel("Search", "搜尋", "搜索"))}</button>
          <button type="button" id="wt-add-scan" style="width:100%;min-height:44px;margin-top:8px">${esc(zhLabel("Scan", "掃一掃", "扫一扫"))}</button>
          <div id="wt-add-hits"></div>
          <div class="wt-flash" id="wt-add-msg"></div>
        </div>
        <div class="wt-qr-wrap">${qrSvg}<div>${esc(kernel.id.traceid)}</div><div class="wt-preview">My QR</div></div>
      </div>`;
    $("wt-add-search").onclick = () => runAddSearch();
    $("wt-add-q").onkeydown = (e) => { if (e.key === "Enter") runAddSearch(); };
    $("wt-add-scan").onclick = async () => {
      try {
        const r = await kernel.cameraOpen({ plugin: "qr", title: "Scan WorldTalk card" });
        if (r && r.value) await handleScanned(r.value);
      } catch (e) {
        if (e && e.name === "AbortError") return;
        msgFlash(false, String(e.message || e));
      }
    };
    if (addFriendHits) paintAddHits(addFriendHits);
    return;
  }

  await refreshPendingIncoming();
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const people = (dir.people || []).filter((p) => !isBlocked(p.pub) && isContactRow(p) && !isSelf(p))
    .concat([{ pub: kernel.id.pubHex, tid: kernel.id.traceid, tags: [] }]);
  const intro = await kernel.call("people.introduced").catch(() => ({ groups: [] }));
  let introCount = 0;
  for (const g of intro.groups || []) introCount += (g.people || []).length;
  const nfBadge = pendingIncomingRows.length
    ? `<span class="wt-badge">${pendingIncomingRows.length > 99 ? "99+" : pendingIncomingRows.length}</span>` : "";
  const introBadge = introCount
    ? `<span class="wt-badge">${introCount > 99 ? "99+" : introCount}</span>` : "";

  const following = (dir.people || []).filter((p) => (p.tags || []).includes("follow") && !isBlocked(p.pub)).length;
  const q = contactQ.trim().toLowerCase();
  const sections = new Map();
  let listed = 0;
  for (const p of people) {
    const dn = displayNameSync(p.pub, p.tid);
    if (q && !String(dn).toLowerCase().includes(q) && !String(p.tid || "").toLowerCase().includes(q)) continue;
    if (++listed > 500) break;
    const letter = sectionLetterName(dn);
    if (!sections.has(letter)) sections.set(letter, []);
    sections.get(letter).push(Object.assign({}, p, { _dn: dn }));
  }
  for (const arr of sections.values()) arr.sort((a, b) => String(a._dn).localeCompare(String(b._dn)));
  const letters = [...sections.keys()].sort((a, b) => (a === "#" ? 1 : b === "#" ? -1 : a.localeCompare(b)));
  const entry = (id, hue, glyph, label, badge) => `<div class="wt-row" id="${id}"><div class="wt-av" style="background:hsl(${hue},45%,42%)">${glyph}</div>
    <div class="wt-row-main"><div class="wt-row-top"><b>${label}</b></div></div>${badge || ""}</div>`;
  const count = (n) => (n ? `<span class="wt-preview" style="margin:0">${n}</span>` : "");

  let body = q ? "" : entry("wt-new-friends", 200, "+", esc(zhLabel("New Friends", "新的朋友", "新的朋友")), nfBadge)
    + entry("wt-followers-entry", 160, "♥", esc(zhLabel("Followers", "關注者", "关注者")), count(followerRows.length))
    + entry("wt-following-entry", 120, "→", esc(zhLabel("Following", "關注中", "关注中")), count(following))
    + entry("wt-labels-entry", 280, "#", esc(zhLabel("Tags", "標籤", "标签")))
    + entry("wt-intro-entry", 40, "?", esc(zhLabel("People you may know", "你可能認識的人", "你可能认识的人")), introBadge);
  if (listed > 500) body += `<div class="wt-note">Showing 500 of ${people.length} — search to narrow.</div>`;
  for (const L of letters) {
    body += `<div class="wt-section-hd">${esc(L)}</div>`;
    for (const p of sections.get(L)) {
      const hue = hueFromStr(p.tid || p.pub);
      body += `<div class="wt-row" data-pub="${esc(p.pub)}">
        ${avatarHtml(p.pub, p.tid)}
        <div class="wt-row-main"><div class="wt-row-top"><b>${esc(p._dn)}</b>${officialBadge(p.pub)}</div></div></div>`;
    }
  }
  if (people.length <= 1) body += `<div class="wt-empty">No contacts yet.${newDeviceHintHtml()}</div>`;
  else if (q && !listed) body += `<div class="wt-empty">No match.</div>`;

  main.innerHTML = `<div class="wt-chat-search"><input id="wt-contact-q" type="search" placeholder="Search contacts" value="${esc(contactQ)}" aria-label="Search contacts"></div><div class="wt-scroll">${body}</div>`;
  const cq = $("wt-contact-q");
  let cqT = 0;
  cq.oninput = () => { clearTimeout(cqT); cqT = setTimeout(() => { contactQ = cq.value; paintContacts().then(() => { const el = $("wt-contact-q"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 200); };
  const nf = $("wt-new-friends");
  if (nf) nf.onclick = () => { screen = "newfriends"; paintAll(); };
  const fe = $("wt-followers-entry");
  if (fe) fe.onclick = () => { screen = "followers"; paintAll(); };
  const fg = $("wt-following-entry");
  if (fg) fg.onclick = () => openTag("follow", "list");
  const le = $("wt-labels-entry");
  if (le) le.onclick = () => { screen = "tags"; paintAll(); };
  const ie = $("wt-intro-entry");
  if (ie) ie.onclick = () => { screen = "introduced"; paintAll(); };
  for (const el of main.querySelectorAll(".wt-row[data-pub]")) {
    el.onclick = () => {
      const pub = el.getAttribute("data-pub");
      const p = people.find((x) => x.pub === pub);
      if (!p) return;
      if (isSelf(p)) return openThread(selfPeer());
      profilePeer = peerOf(p);
      profilePeer.tags = p.tags;
      screen = "profile";
      paintAll();
    };
  }
}

async function runAddSearch() {
  const raw = ($("wt-add-q") && $("wt-add-q").value) || "";
  const hit = parseHit(raw);
  const msg = $("wt-add-msg") || {};
  const box = $("wt-add-hits");
  if (box) box.innerHTML = "";
  if (!hit.tid && !hit.pub) {
    msg.textContent = zhLabel("Enter a TraceID or a full TraceID/key card", "請輸入 TraceID，或完整的 TraceID／金鑰名片", "请输入 TraceID，或完整的 TraceID／密钥名片");
    return;
  }
  // Full card (tid + key): match that key directly — no directory browse.
  if (hit.tid && hit.pub) {
    if (hit.pub === kernel.id.pubHex) {
      msg.textContent = zhLabel("That is you", "那是你自己", "那是你自己");
      addFriendHits = null;
      return;
    }
    msg.textContent = "";
    addFriendHits = null;
    openTrust({ pub: hit.pub, traceid: hit.tid }, { back: "add", from: "qr" });
    return;
  }
  msg.textContent = zhLabel("Looking up…", "正在查找…", "正在查找…");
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
    live.push({ tid: hit.tid || (p.traceid || ""), pub, qr: !!hit.pub });
  }
  if (!live.length) {
    msg.textContent = zhLabel("No one online with that TraceID — try again when they are online, or paste a full TraceID/key card", "此 TraceID 目前沒有線上金鑰 — 等對方上線再試，或貼上完整 TraceID／金鑰名片", "此 TraceID 目前没有在线密钥 — 等对方上线再试，或粘贴完整 TraceID／密钥名片");
    addFriendHits = null;
    return;
  }
  // TraceID-only (or bare key): open a ranked retrieval sheet against the local circle.
  msg.textContent = "";
  const tid = hit.tid || live[0].tid || "";
  const pubsList = live.map((p) => p.pub);
  const [imps, cat] = await Promise.all([
    kernel.call("people.impressions", [pubsList]).catch(() => ({})),
    loadTagCatalog().catch(() => []),
  ]);
  await Promise.all(live.map(async (p) => {
    if (tid) await kernel.call("people.refreshCircle", [p.pub, tid]).catch(() => {});
    const circle = tid ? await kernel.call("people.circle", [p.pub, tid]).catch(() => null) : null;
    p.imp = imps[p.pub] || { level: 0, vouch: 0, mine: [] };
    p.circle = circle;
    p.cat = cat;
    p.score = ((p.imp.level | 0) * 1000) + ((p.imp.vouch | 0) * 10) + (circle && circle.vouchers ? circle.vouchers.length : 0);
  }));
  live.sort((a, b) => b.score - a.score || a.pub.localeCompare(b.pub));
  addFriendHits = { mode: "find", tid, live };
  paintAddHits(addFriendHits);
}

function paintAddHits(pack) {
  const box = $("wt-add-hits");
  if (!box) return;
  box.innerHTML = "";
  const live = Array.isArray(pack) ? pack : (pack && pack.live) || [];
  const tid = Array.isArray(pack) ? (live[0] && live[0].tid) || "" : (pack && pack.tid) || "";
  const findMode = !Array.isArray(pack) && pack && pack.mode === "find";
  if (findMode) {
    const hd = document.createElement("div");
    hd.className = "wt-find-hd";
    hd.textContent = zhLabel(
      live.length + " key" + (live.length === 1 ? "" : "s") + " for " + (tid || "?") + " — ranked by who your contacts already trust",
      (tid || "?") + " 有 " + live.length + " 把線上金鑰 — 依你通訊錄裡的人怎麼看待對方排序",
      (tid || "?") + " 有 " + live.length + " 把在线密钥 — 按你通讯录里的人怎么看待对方排序");
    box.appendChild(hd);
  }
  live.forEach((p, i) => {
    const el = document.createElement("div");
    el.className = findMode ? "wt-find-card" : "wt-inv";
    const imp = p.imp || { level: 0, vouch: 0, mine: [] };
    const circle = p.circle;
    const cat = p.cat || [];
    const scopes = (circle && circle.scopes) || [];
    const tally = circle ? Object.entries(circle.tally || {}).sort((a, b) => b[1] - a[1]).slice(0, 4) : [];
    const scopeHtml = scopes.slice(0, 5).map((s) => {
      const m = tagMeta(s.tag, cat);
      const pct = s.size ? Math.round(100 * s.vouch.length / s.size) : 0;
      return `<div class="wt-scope"><span class="nm">${esc(m.label)}</span>`
        + `<span class="bar"><u style="width:100%"></u><i style="width:${pct}%"></i></span>`
        + `<span class="n">${s.vouch.length}/${s.size}</span></div>`;
    }).join("");
    const whoLine = circle && circle.vouchers && circle.vouchers.length
      ? zhLabel(circle.vouchers.length + " of " + circle.people + " people you know vouch", "你認識的人裡有 " + circle.vouchers.length + "／" + circle.people + " 為對方背書", "你认识的人里有 " + circle.vouchers.length + "／" + circle.people + " 为对方背书")
      : zhLabel("Nobody in your circle has vouched yet", "你的圈子尚未為對方背書", "你的圈子尚未为对方背书");
    const callThem = tally.length
      ? zhLabel("Usually called ", "大家多半叫對方 ", "大家多半叫对方 ") + tally.map(([t, n]) => tagMeta(t, cat).label + "×" + n).join(" · ")
      : "";
    if (findMode) {
      el.innerHTML = `<div class="wt-find-top"><span class="wt-find-rank${i === 0 ? " top" : ""}">${i + 1}</span>
        <div style="min-width:0;flex:1"><b>${esc(p.tid || tid || "?")}</b>${impBadge(imp)}
          <div class="wt-preview">${esc(p.pub.slice(0, 12))}… · ${esc(whoLine)}</div>
          ${callThem ? `<div class="wt-preview">${esc(callThem)}</div>` : ""}</div></div>
        ${scopeHtml || `<div class="wt-preview" style="padding:4px 0">${esc(zhLabel("No trust map yet from your contacts", "通訊錄暫無對方的信任分佈", "通讯录暂无对方的信任分布"))}</div>`}
        <button type="button" class="wt-find-go">${esc(zhLabel("Add friend", "加為好友", "加为好友"))}</button>`;
    } else {
      el.innerHTML = `<div><b>${esc(p.tid || "?")}</b> <span class="wt-preview">${esc(p.pub.slice(0, 14))}…</span>${impBadge(imp)}</div>
        <button type="button" class="pri" style="width:100%;min-height:44px;margin-top:8px;border-radius:10px;border:0;background:var(--wt-green);color:#fff;font:inherit;font-weight:600">${esc(zhLabel("Add friend", "加為好友", "加为好友"))}</button>`;
    }
    el.querySelector("button").onclick = () => {
      if (!p.tid && !tid) return msgFlash(false, zhLabel("Need their TraceID", "需要對方的 TraceID", "需要对方的 TraceID"));
      openTrust({ pub: p.pub, traceid: p.tid || tid }, { back: "add", from: p.qr ? "qr" : "search" });
    };
    box.appendChild(el);
  });
}

function msgFlash(ok, text) {
  const el = $("wt-add-msg");
  if (el) {
    el.style.color = ok ? "var(--wt-green)" : "#fa5151";
    el.textContent = text;
  }
}

function newDeviceHintHtml() {
  return `<div class="wt-empty-hint">${esc(zhLabel(
    "Signed in on a new device? Add one friend you had before — your contacts, chats and apps you shared with them come back from them.",
    "在新裝置登入？加回一位以前的朋友，你的聯絡人、聊天和與他們分享過的應用程式都會從他們那裡回來。",
    "在新设备登录？加回一位以前的朋友，你的联系人、聊天和与他们分享过的应用都会从他们那里回来。"))}</div>`;
}

/** Leave full screen → show EUS taskbar (shell.desktop). Keeps the Kiosk stance. */
async function openMetaSpace() {
  try { await kernel.call("shell.desktop"); } catch (e) { console.error("shell.desktop", e); }
}

// ---- Me & Settings ----------------------------------------------------------------------------
// WeChat's shell (Me: who I am, Meta Space, Favorites, Settings), WhatsApp's order inside
// Settings (each thing in its kind). Two tiers, kept apart and labelled:
//   signed  — follows this key to every device (read receipts, Topic audience, profile)
//   device  — this browser only (banners, text size, Enter-to-send, auto-download)
const DEV_PREF_KEY = "wt-device:" + String(kernel.id.pubHex || "").slice(0, 16);
const DEV_DEFAULTS = { banners: true, previews: true, enterSend: true, autoMedia: true, chatScale: 100 };
function devPrefs() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(DEV_PREF_KEY) || "{}") || {}; } catch {}
  return Object.assign({}, DEV_DEFAULTS, o);
}
function setDevPref(k, v) {
  const p = devPrefs();
  p[k] = v;
  try { localStorage.setItem(DEV_PREF_KEY, JSON.stringify(p)); } catch {}
  applyDevPrefs();
  return p;
}
function applyDevPrefs() {
  const p = devPrefs();
  const wt = container.querySelector(".wt");
  if (wt) wt.style.setProperty("--wt-chat-fs", Math.round(17 * (p.chatScale || 100) / 100) + "px");
}
const ICO = {
  space: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2 2 9.3l6.9-1L12 2z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  disk: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
  qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
  agents: '<path d="M7 11V7a2 2 0 0 1 4 0v4M11 10V6a2 2 0 0 1 4 0v5M15 11V8a2 2 0 0 1 4 0v6a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.5L3 15a2 2 0 0 1 3-2l1 1"/>',
  market: '<path d="M4 10l2-5h12l2 5M4 10h16v10H4zM4 10a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M10 20v-5h4v5"/>',
};
const ico = (k) => `<svg class="wt-cell-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">${ICO[k] || ""}</svg>`;
/** One settings row. kind: go (›) · sw (switch) · val (value + ›) · act (plain button). */
function setRow(o) {
  const sub = o.sub ? `<small>${esc(o.sub)}</small>` : "";
  const tier = o.tier ? `<i class="wt-tier ${o.tier}">${esc(o.tier === "device" ? zhLabel("this device", "本機", "本机") : zhLabel("all devices", "所有裝置", "所有设备"))}</i>` : "";
  const left = `${o.iconHtml || (o.icon ? ico(o.icon) : "")}<span class="wt-set-t">${esc(o.label)}${tier}${sub}</span>`;
  if (o.kind === "sw") return `<label class="wt-cell wt-switch-row">${left}<input type="checkbox" data-set="${esc(o.id)}"${o.on ? " checked" : ""}></label>`;
  if (o.kind === "act") return `<button type="button" class="wt-cell${o.danger ? " wt-danger-cell" : ""}" data-set="${esc(o.id)}">${left}</button>`;
  return `<button type="button" class="wt-cell" data-set="${esc(o.id)}">${left}${o.value != null ? `<span class="wt-set-v">${esc(o.value)}</span>` : ""}<b class="wt-chev">›</b></button>`;
}
const SET_PAGES = {
  account: zhLabel("Account", "帳號", "账号"),
  privacy: zhLabel("Privacy", "私隱", "隐私"),
  chats: zhLabel("Chats", "聊天", "聊天"),
  notify: zhLabel("Notifications", "通知", "通知"),
  storage: zhLabel("Storage and data", "儲存空間與資料", "存储空间与数据"),
  help: zhLabel("Help", "說明", "帮助"),
};
let setPage = "";

function meAppName(row, info) {
  const raw = String((row && row.name) || (info && info.name) || "").trim();
  const pick = raw && raw.indexOf("/") < 0 && raw.indexOf("\n") < 0 ? raw : String((info && info.name) || "").trim();
  const leaf = pick || String((row && row.path && row.path[row.path.length - 1]) || "App");
  if (leaf === leaf.toLowerCase() && leaf.indexOf(" ") < 0) return leaf.charAt(0).toUpperCase() + leaf.slice(1);
  return leaf;
}
function meOneLine(text) {
  const line = String(text || "").split("\n")[0].trim();
  return line.length > 96 ? line.slice(0, 95) + "…" : line;
}
/** Start root, in that order. WorldTalk, Agents and Market are not repeated here. */
async function meRootApps() {
  const rows = await kernel.listMenu().catch(() => []);
  return (rows || []).filter((r) => {
    const p = r.path || [];
    const leaf = p[p.length - 1];
    if (!p.length || leaf === "worldtalk" || leaf === "agents" || leaf === "market") return false;
    return !(Array.isArray(r.shelf) && r.shelf.length);
  });
}
async function paintMe() {
  const main = $("wt-main");
  const tid = kernel.id.traceid;
  const pub = kernel.id.pubHex;
  const social = await loadSocial(tid, pub) || { name: "", avatar: null, about: "" };
  const av = social.avatar && String(social.avatar).startsWith("data:")
    ? `<img alt="" src="${esc(social.avatar)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">` : esc(avatarInitials(tid));
  const rootApps = await meRootApps();
  const rootRows = (await Promise.all(rootApps.map(async (a) => {
    const info = await kernel.call("pkg.info", { path: a.path }).catch(() => null);
    const meta = info ? null : await kernel.db.meta(a.path).catch(() => null);
    const name = meAppName(a, info || meta);
    const icon = info && info.icon
      ? `<img class="wt-cell-ico" alt="" src="${esc(info.icon)}">`
      : `<span class="wt-cell-ico wt-letter">${esc(name.slice(0, 1).toUpperCase())}</span>`;
    const about = meOneLine((info && info.description) || (meta && (meta.description || meta.desc)) || "");
    return setRow({ id: "app:" + (a.path || []).join("/"), iconHtml: icon, label: name, sub: about });
  }))).join("");
  main.innerHTML = `<div class="wt-scroll">
      <button type="button" class="wt-me-card" id="wt-me-card">
        <div class="wt-av" style="background:hsl(${hueFromStr(tid)},45%,42%)">${av}</div>
        <div class="wt-me-card-t"><b>${esc(social.name || tid)}</b><span>TraceID: ${esc(tid)}</span>${social.about ? `<span>${esc(social.about)}</span>` : ""}</div>
        <span class="wt-me-card-qr" id="wt-me-qr" title="QR">${ico("qr")}</span><b class="wt-chev">›</b>
      </button>
      <div class="wt-cells">
        ${setRow({ id: "space", icon: "space", label: "Meta Space", sub: zhLabel("Your whole EUS desktop", "整個 EUS 桌面", "整个 EUS 桌面") })}
        ${setRow({ id: "favorites", icon: "star", label: zhLabel("Favorites", "收藏", "收藏") })}
      </div>
      <div class="wt-cells" id="wt-me-fixed">
        ${setRow({ id: "app:agents", icon: "agents", label: "Agents", sub: zhLabel("Asks, offers, rides and deliveries near you", "附近的需求、服務、搭車與外送", "附近的需求、服务、搭车与外送") })}
        ${setRow({ id: "app:market", icon: "market", label: "Market", sub: zhLabel("Buy and sell near you", "附近買賣", "附近买卖") })}
      </div>
      ${rootRows ? `<div class="wt-cells" id="wt-me-apps">${rootRows}</div>` : `<div class="wt-cells" id="wt-me-apps" hidden></div>`}
      <div class="wt-cells">${setRow({ id: "settings", icon: "gear", label: zhLabel("Settings", "設定", "设置") })}</div>
    </div>`;
  $("wt-me-card").onclick = (e) => {
    if (e.target.closest("#wt-me-qr")) { mainTab = "contacts"; screen = "myqr"; return paintAll(); }
    screen = "meprof"; paintAll();
  };
  main.querySelector('[data-set="space"]').onclick = () => openMetaSpace();
  main.querySelector('[data-set="favorites"]').onclick = () => { screen = "favorites"; paintAll(); };
  for (const a of ["agents", "market"]) main.querySelector(`[data-set="app:${a}"]`).onclick = () => kernel.call("shell.open", [["hub", a]]).catch(() => {});
  for (const a of rootApps) {
    const btn = main.querySelector(`[data-set="app:${esc((a.path || []).join("/"))}"]`);
    if (btn) btn.onclick = () => kernel.call("shell.open", [a.path]).catch(() => {});
  }
  main.querySelector('[data-set="settings"]').onclick = () => { screen = "set"; setPage = ""; paintAll(); };
}

/** Profile: how others see me. Name, photo and a line about me are social; TraceID is the address. */
async function paintMeProfile() {
  const main = $("wt-main");
  const tid = kernel.id.traceid;
  const pub = kernel.id.pubHex;
  const s = await loadSocial(tid, pub) || {};
  const av = s.avatar && String(s.avatar).startsWith("data:")
    ? `<img alt="" src="${esc(s.avatar)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">` : esc(avatarInitials(tid));
  main.innerHTML = `<div class="wt-scroll">
      <div class="wt-prof-av"><button type="button" class="wt-av" id="wt-pf-av" style="background:hsl(${hueFromStr(tid)},45%,42%)">${av}</button>
        <small>${esc(zhLabel("Tap to change", "點按更換", "点按更换"))}</small><input type="file" accept="image/*" class="wt-hidden" id="wt-pf-file"></div>
      <div class="wt-cells">
        ${setRow({ id: "name", label: zhLabel("Name", "名稱", "名称"), value: s.name || "—", sub: zhLabel("What friends see. Not your TraceID.", "朋友看到的名字，不是 TraceID。", "朋友看到的名字，不是 TraceID。") })}
        ${setRow({ id: "about", label: zhLabel("About", "簡介", "简介"), value: s.about || "—" })}
      </div>
      <div class="wt-cells">
        ${setRow({ id: "tid", label: "TraceID", value: tid, sub: zhLabel("Your address on EUS — tap to copy", "你在 EUS 的位址 — 點按複製", "你在 EUS 的地址 — 点按复制") })}
        ${setRow({ id: "qr", icon: "qr", label: zhLabel("My QR code", "我的 QR 碼", "我的二维码") })}
      </div>
    </div>`;
  const q = (id) => main.querySelector(`[data-set="${id}"]`);
  const ask = async (key, label, cur) => {
    const v = await LT.ui.prompt(label, cur || "");
    if (v == null) return;
    await saveMySocial({ [key]: String(v).trim().slice(0, key === "about" ? 140 : 80) });
    paintMeProfile();
  };
  q("name").onclick = () => ask("name", zhLabel("Name", "名稱", "名称"), s.name);
  q("about").onclick = () => ask("about", zhLabel("About", "簡介", "简介"), s.about);
  q("tid").onclick = () => kernel.call("device.copy", tid).then(() => alert("TraceID copied")).catch(() => {});
  q("qr").onclick = () => { mainTab = "contacts"; screen = "myqr"; paintAll(); };
  const file = $("wt-pf-file");
  $("wt-pf-av").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    try {
      const t = await tpThumb(f);
      if (!t.thumb) throw new Error("Could not read that image");
      await saveMySocial({ avatar: t.thumb });
      paintMeProfile();
    } catch (e) { alert(String((e && e.message) || e)); }
  };
}

async function paintSettings() {
  const main = $("wt-main");
  const st = await ensureState();
  const dp = devPrefs();
  let html = "";
  if (!setPage) {
    const sub = {
      account: zhLabel("Identity, security, sign out", "身分、安全、登出", "身份、安全、退出"),
      privacy: zhLabel("Blocked, read receipts, who sees Topic", "封鎖、已讀回條、誰看到話題", "屏蔽、已读回执、谁看到话题"),
      chats: zhLabel("Enter to send, text size, media", "Enter 傳送、字體大小、媒體", "Enter 发送、字体大小、媒体"),
      notify: zhLabel("Banners and previews", "橫幅與預覽", "横幅与预览"),
      storage: zhLabel("Activity, what this device records", "Activity、本機記錄哪些", "Activity、本机记录哪些"),
      help: zhLabel("Report a problem, about", "回報問題、關於", "反馈问题、关于"),
    };
    const icons = { account: "key", privacy: "lock", chats: "chat", notify: "bell", storage: "disk", help: "help" };
    html = `<div class="wt-cells">${Object.keys(SET_PAGES).slice(0, 5).map((k) => setRow({ id: "pg:" + k, icon: icons[k], label: SET_PAGES[k], sub: sub[k] })).join("")}</div>
      <div class="wt-cells">${setRow({ id: "pg:help", icon: "help", label: SET_PAGES.help, sub: sub.help })}</div>`;
  } else if (setPage === "account") {
    html = `<div class="wt-cells">${setRow({ id: "idsec", icon: "key", label: zhLabel("Identity & security", "身分與安全", "身份与安全"), sub: zhLabel("Key, PIN, TraceIDs", "金鑰、PIN、TraceID", "密钥、PIN、TraceID") })}</div>
      <div class="wt-cells">${setRow({ id: "signout", kind: "act", label: zhLabel("Sign out", "登出", "退出登录") })}
        ${setRow({ id: "drop", kind: "act", danger: true, label: zhLabel("Delete account", "刪除帳號", "删除账号") })}</div>
      <div class="wt-note">${esc(zhLabel(
        "Your account lives only on your devices. Deleting it erases your identity, chats and files here; no server keeps a copy. Friends keep what they already received.",
        "你的帳號只存在你的裝置。刪除會清除這裡的身分、聊天與檔案，沒有伺服器保留副本；朋友已收到的仍在他們那裡。",
        "你的账号只存在你的设备。删除会清除这里的身份、聊天与文件，没有服务器保留副本；朋友已收到的仍在他们那里。"))}</div>`;
  } else if (setPage === "privacy") {
    const aud = await kernel.call("topic.audience").catch(() => ({ public: false }));
    const bod = await friendTopicLaws();
    const blocked = Object.keys(st.blocked || {}).length;
    html = `<div class="wt-cells">
        ${setRow({ id: "topicaud", label: zhLabel("Who sees my Topic posts", "誰看到我的話題", "谁看到我的话题"), value: aud.public ? zhLabel("Everyone", "所有人", "所有人") : zhLabel("Friends", "朋友", "朋友"), tier: "signed" })}
        ${setRow({ id: "topicbodies", label: "Topic bodies for friends", value: bod.later ? "Bodies later (daily)" : "Bodies: with claims", tier: "signed" })}
        ${setRow({ id: "rr", kind: "sw", on: st.readReceipts, label: zhLabel("Read receipts", "已讀回條", "已读回执"), sub: zhLabel("Off: you also stop seeing theirs", "關閉後你也看不到對方的", "关闭后你也看不到对方的"), tier: "signed" })}
        ${hasNative() ? setRow({ id: "loc", label: zhLabel("Live location", "即時位置", "实时位置"), tier: "device" }) : ""}
      </div>
      <div class="wt-cells">${setRow({ id: "blocked", label: zhLabel("Blocked", "已封鎖", "已屏蔽"), value: String(blocked) })}</div>`;
  } else if (setPage === "chats") {
    html = `<div class="wt-cells">
        ${setRow({ id: "enterSend", kind: "sw", on: dp.enterSend, label: zhLabel("Enter is send", "Enter 即傳送", "Enter 即发送"), sub: zhLabel("Shift+Enter for a new line", "Shift+Enter 換行", "Shift+Enter 换行"), tier: "device" })}
        ${setRow({ id: "autoMedia", kind: "sw", on: dp.autoMedia, label: zhLabel("Auto-download photos", "自動下載相片", "自动下载照片"), sub: zhLabel("Up to 20 MB", "最多 20 MB", "最多 20 MB"), tier: "device" })}
      </div>
      <div class="wt-set-slider"><span>${esc(zhLabel("Chat text size", "聊天字體大小", "聊天字体大小"))}<i class="wt-tier device">${esc(zhLabel("this device", "本機", "本机"))}</i></span>
        <input type="range" min="85" max="135" step="5" value="${dp.chatScale}" data-slider="chatScale"><div class="wt-bubble" style="display:inline-block;font-size:var(--wt-chat-fs,17px)">${esc(zhLabel("Hello 👋", "你好 👋", "你好 👋"))}</div></div>`;
  } else if (setPage === "notify") {
    const sys = await kernel.call("device.notifyState").catch(() => "unsupported");
    const sysVal = { granted: zhLabel("Allowed", "已允許", "已允许"), default: zhLabel("Tap to allow", "點按以允許", "点按以允许"), denied: zhLabel("Blocked in system settings", "已在系統設定中封鎖", "已在系统设置中屏蔽") }[sys];
    html = `<div class="wt-cells">
        ${sysVal ? setRow({ id: "sysnotify", label: zhLabel("System notifications", "系統通知", "系统通知"), value: sysVal, tier: "device" }) : ""}
        ${setRow({ id: "banners", kind: "sw", on: dp.banners, label: zhLabel("Message banners", "訊息橫幅", "消息横幅"), sub: zhLabel("When WorldTalk is in the background", "WorldTalk 在背景時", "WorldTalk 在后台时"), tier: "device" })}
        ${setRow({ id: "previews", kind: "sw", on: dp.previews, label: zhLabel("Show preview", "顯示預覽", "显示预览"), sub: zhLabel("Message text inside the banner", "橫幅內顯示訊息內容", "横幅内显示消息内容"), tier: "device" })}
      </div>
      <div class="wt-note">${esc(zhLabel("Muting a chat lives in that chat.", "個別聊天的靜音在該聊天內設定。", "单个聊天的免打扰在该聊天内设置。"))}</div>`;
  } else if (setPage === "storage") {
    const pr = await kernel.call("activity.prefs").catch(() => ({}));
    const on = ["live", "port", "transfer"].filter((k) => pr[k]);
    html = `<div class="wt-cells">
        ${setRow({ id: "activity", icon: "disk", label: "Activity", value: on.length + " / 3", sub: zhLabel("What this device writes into your signed activity", "本機寫進已簽署 Activity 的種類", "本机写进已签署 Activity 的种类") })}
        ${setRow({ id: "space2", icon: "space", label: "Meta Space", sub: zhLabel("Filer, Hub, Port and the rest", "Filer、Hub、Port 等", "Filer、Hub、Port 等") })}
      </div>`;
  } else if (setPage === "help") {
    html = `<div class="wt-cells">${setRow({ id: "report", label: zhLabel("Report a problem", "回報問題", "反馈问题") })}</div>
      <div class="wt-note">WorldTalk · EUS ABI ${esc(String(LT.BOOT_ABI || ""))}</div>`;
  }
  main.innerHTML = `<div class="wt-scroll">${html}</div>`;
  applyDevPrefs();
  const on = (id, fn) => { const el = main.querySelector(`[data-set="${id}"]`); if (el) (el.tagName === "INPUT" ? (el.onchange = () => fn(el.checked)) : (el.onclick = fn)); };
  for (const k of Object.keys(SET_PAGES)) on("pg:" + k, () => { setPage = k; paintAll(); });
  on("idsec", async () => {
    try { await kernel.call("shell.desktop"); } catch {}
    try { await kernel.call("shell.panel", ["desk", "id"]); } catch {}
  });
  on("signout", () => kernel.call("session.quit").catch(() => {}));
  on("drop", () => kernel.call("session.drop").catch(() => {}));
  on("topicaud", async () => {
    const pick = await LT.ui.choice(zhLabel("Who sees my Topic posts", "誰看到我的話題", "谁看到我的话题"), [
      { id: "friends", label: zhLabel("Friends", "朋友", "朋友") }, { id: "public", label: zhLabel("Everyone who asks — you never dial out to them", "任何來問的人 — 你不會主動連他們", "任何来问的人 — 你不会主动连他们") },
    ]);
    if (pick == null) return;
    await kernel.call("topic.setAudience", { public: pick === "public" || pick === 1 }).catch((e) => alert(String(e.message || e)));
    paintSettings();
  });
  on("topicbodies", async () => {
    try { await offerTopicBodies(); } catch (e) { alert(String(e.message || e)); }
    paintSettings();
  });
  on("rr", async (v) => { const s = await ensureState(); s.readReceipts = !!v; stateCache = s; await writeState({ readReceipts: s.readReceipts }); });
  on("loc", () => openLocationSettings());
  on("blocked", () => { screen = "blocked"; paintAll(); });
  for (const k of ["enterSend", "autoMedia", "previews"]) on(k, (v) => setDevPref(k, !!v));
  // Browsers ask only inside a tap, so turning banners on is where the system is asked.
  const allowSys = () => kernel.call("device.notifyAllow").catch(() => {}).then(() => { if (setPage === "notify") paintSettings(); });
  on("banners", (v) => { setDevPref("banners", !!v); if (v) allowSys(); });
  on("sysnotify", allowSys);
  const sl = main.querySelector("[data-slider]");
  if (sl) sl.oninput = () => setDevPref(sl.dataset.slider, +sl.value);
  on("activity", () => kernel.call("shell.open", [["hub", "engine", "key"]]).catch(() => {}));
  on("space2", () => openMetaSpace());
  on("report", () => { location.href = "mailto:" + SUPPORT_EMAIL + "?subject=" + encodeURIComponent("WorldTalk problem"); });
}

function openFavorite(f) {
  const host = container.querySelector(".wt") || container;
  const el = document.createElement("div");
  el.className = "wt-sheet open";
  el.setAttribute("data-fav-open", "");
  const text = previewText(f.text) || String(f.text || "");
  el.innerHTML = `<div class="wt-sheet-panel"><div class="wt-preview" data-fav-body style="white-space:pre-wrap;padding:12px">${esc(text)}</div></div><button type="button" class="wt-sheet-cancel" data-cancel>${esc(zhLabel("Close", "關閉", "关闭"))}</button>`;
  host.appendChild(el);
  const close = () => { try { el.remove(); } catch (e) {} };
  el.querySelector("[data-cancel]").onclick = close;
  el.addEventListener("click", (e) => { if (e.target === el) close(); });
}
function openFavMenu(f) {
  const host = container.querySelector(".wt") || container;
  const el = document.createElement("div");
  el.className = "wt-sheet open";
  el.setAttribute("data-fav-menu", "");
  el.innerHTML = `<div class="wt-sheet-panel">
    <button type="button" data-open>${esc(zhLabel("Open", "開啟", "打开"))}</button>
    <button type="button" data-copy>${esc(zhLabel("Copy", "複製", "复制"))}</button>
    <button type="button" data-del style="color:#fa5151">${esc(zhLabel("Delete", "刪除", "删除"))}</button>
  </div><button type="button" class="wt-sheet-cancel" data-cancel>${esc(zhLabel("Cancel", "取消", "取消"))}</button>`;
  host.appendChild(el);
  const close = () => { try { el.remove(); } catch (e) {} };
  el.querySelector("[data-cancel]").onclick = close;
  el.addEventListener("click", (e) => { if (e.target === el) close(); });
  el.querySelector("[data-open]").onclick = () => { close(); openFavorite(f); };
  el.querySelector("[data-copy]").onclick = async () => {
    close();
    try { await kernel.call("device.copy", String(f.text || "")); } catch (e) { alert(zhLabel("Copy failed", "複製失敗", "复制失败")); }
  };
  el.querySelector("[data-del]").onclick = async () => {
    close();
    if (!confirm(zhLabel("Delete this favorite?", "刪除這則收藏？", "删除这条收藏？"))) return;
    const st2 = await ensureState();
    st2.favorites = (st2.favorites || []).filter((x) => x.id !== f.id || x.ts !== f.ts);
    stateCache = st2;
    await writeState({ favorites: st2.favorites });
    paintFavorites();
  };
}
async function paintFavorites() {
  const main = $("wt-main");
  const st = await ensureState();
  const favs = (st.favorites || []).slice().reverse();
  if (!favs.length) {
    main.innerHTML = `<div class="wt-scroll"><div class="wt-empty">${esc(zhLabel("No favorites yet.", "還沒有收藏。", "还没有收藏。"))}</div></div>`;
    return;
  }
  main.innerHTML = `<div class="wt-scroll" id="wt-fav-list"></div>`;
  const box = $("wt-fav-list");
  for (const f of favs) {
    const el = document.createElement("div");
    el.className = "wt-row";
    el.innerHTML = `<div class="wt-row-main"><div class="wt-row-top"><b>${esc(new Date(f.ts).toLocaleString())}</b></div><div class="wt-preview">${esc(richPreview(f.text))}</div></div>`;
    el.onclick = () => openFavorite(f);
    bindContextMenu(el, () => openFavMenu(f));
    box.appendChild(el);
  }
}

async function paintNewGroup() {
  const main = $("wt-main");
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const people = (dir.people || []).filter((p) => !isBlocked(p.pub) && isContactRow(p));
  let body = `<div class="wt-pad"><input id="wt-ng-name" placeholder="Group name" aria-label="Group name">
    <div class="wt-preview" style="margin:8px 0">Pick at least 2 contacts</div></div><div class="wt-scroll" id="wt-ng-list">`;
  for (const p of people) {
    const checked = newGroupPick.has(p.pub) ? " checked" : "";
    body += `<label class="wt-label-check"><input type="checkbox" data-ng-pub="${esc(p.pub)}" data-ng-tid="${esc(p.tid || "")}"${checked}>
      ${esc(displayNameSync(p.pub, p.tid))}</label>`;
  }
  body += `</div><div class="wt-pad"><button type="button" class="pri" id="wt-ng-create">Create</button></div>`;
  main.innerHTML = body;
  for (const inp of main.querySelectorAll("[data-ng-pub]")) {
    inp.onchange = () => {
      const pub = inp.getAttribute("data-ng-pub");
      if (inp.checked) newGroupPick.add(pub);
      else newGroupPick.delete(pub);
    };
  }
  $("wt-ng-create").onclick = async () => {
    const dir2 = await kernel.call("people.directory").catch(() => ({ people: [] }));
    const checkedPubs = new Set();
    for (const inp of main.querySelectorAll("[data-ng-pub]")) {
      if (inp.checked) checkedPubs.add(inp.getAttribute("data-ng-pub"));
    }
    const picked = (dir2.people || []).filter((p) => checkedPubs.has(p.pub) || newGroupPick.has(p.pub)).map(peerOf);
    if (picked.length < 2) { alert("Pick at least 2 contacts"); return; }
    const names = picked.map((p) => displayNameSync(p.pub, p.traceid));
    const defName = names.slice(0, 3).join(", ");
    const nameIn = $("wt-ng-name");
    const name = (nameIn && String(nameIn.value || "").trim()) || defName;
    try {
      const gid = await createGroupFromPick(name, picked);
      newGroupPick = new Set();
      openGroupThread(gid);
    } catch (e) {
      alert(String(e.message || e));
    }
  };
}

async function paintGroupInfo() {
  const main = $("wt-main");
  if (!curGid) { screen = "list"; return paintAll(); }
  const st = await ensureState();
  const g = st.groups[curGid];
  if (!g) { screen = "list"; return paintAll(); }
  await reconcileGroupFromOwner(curGid).catch(() => {});
  const g2 = (await ensureState()).groups[curGid] || g;
  const me = kernel.id.pubHex;
  const isOwner = g2.owner && g2.owner.pub === me;
  let body = `<div class="wt-profile-hd">${groupAvatarHtml(g2.members, 72)}<div style="font-size:20px;margin-top:8px">${esc(g2.name)}</div></div>`;
  if (isOwner) {
    body += `<div class="wt-pad"><input id="wt-gi-name" value="${esc(g2.name)}" aria-label="Group name">
      <button type="button" id="wt-gi-rename">Save name</button></div>`;
  }
  body += `<div class="wt-section-hd">Members (${(g2.members || []).length})</div><div class="wt-scroll" id="wt-gi-members">`;
  for (const m of g2.members || []) {
    const hue = hueFromStr(m.tid);
    body += `<div class="wt-row" data-gi-pub="${esc(m.pub)}">${avatarHtml(m.pub, m.tid)}
      <div class="wt-row-main"><div class="wt-row-top"><b>${esc(displayNameSync(m.pub, m.tid))}</b></div></div>`;
    if (isOwner && m.pub !== me) body += `<button type="button" data-rm="${esc(m.pub)}" style="border:0;background:transparent;color:#fa5151;font:inherit;min-width:44px">Remove</button>`;
    body += `</div>`;
  }
  body += `</div>`;
  if (isOwner) {
    body += `<div class="wt-pad"><button type="button" class="pri" id="wt-gi-add">Add members</button></div>`;
  }
  body += `<div class="wt-pad"><button type="button" id="wt-gi-leave" style="width:100%;min-height:44px;border:0;border-radius:10px;background:var(--wt-cell);color:#fa5151;font:inherit">Leave group</button></div>`;
  main.innerHTML = body;
  const rn = $("wt-gi-rename");
  if (rn) rn.onclick = async () => {
    const name = String($("wt-gi-name").value || "").trim();
    if (!name) return;
    const meta = await readGroupMeta(g2.owner, curGid);
    const next = Object.assign({}, meta || g2, { name, v: ((meta && meta.v) || 1) + 1, ts: Date.now(), gid: curGid, owner: g2.owner, members: g2.members });
    const meM = { tid: kernel.id.traceid, pub: me };
    await kernel.db.writeJSON([...groupRoot(meM, curGid), "meta"], next);
    await postGroupLive(groupRoot(meM, curGid), JSON.stringify({ wt: "gupd", gid: curGid }), g2.members, { retry: true });
    await reconcileGroupFromOwner(curGid);
    paintGroupInfo();
  };
  for (const b of main.querySelectorAll("[data-rm]")) {
    b.onclick = async () => {
      const pub = b.getAttribute("data-rm");
      const members = (g2.members || []).filter((x) => x.pub !== pub);
      const meta = await readGroupMeta(g2.owner, curGid);
      const next = Object.assign({}, meta || {}, { gid: curGid, name: g2.name, owner: g2.owner, members, v: ((meta && meta.v) || 1) + 1, ts: Date.now() });
      const meM = { tid: kernel.id.traceid, pub: me };
      await kernel.db.writeJSON([...groupRoot(meM, curGid), "meta"], next);
      await postGroupLive(groupRoot(meM, curGid), JSON.stringify({ wt: "gupd", gid: curGid }), g2.members, { retry: true });
      await reconcileGroupFromOwner(curGid);
      paintGroupInfo();
    };
  }
  const addBtn = $("wt-gi-add");
  if (addBtn) addBtn.onclick = async () => {
    const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
    const inG = new Set((g2.members || []).map((m) => m.pub));
    const candidates = (dir.people || []).filter((p) => !isBlocked(p.pub) && isContactRow(p) && !inG.has(p.pub));
    if (!candidates.length) { alert("No contacts to add"); return; }
    const picks = candidates.slice(0, 5);
    const pub = prompt("Add by traceid (one contact):", picks[0] && picks[0].tid);
    if (!pub) return;
    const rec = candidates.find((p) => p.tid === pub || p.pub === pub);
    if (!rec) { alert("Not in contacts"); return; }
    const members = (g2.members || []).concat([normMember(rec)]);
    const meta = await readGroupMeta(g2.owner, curGid);
    const next = Object.assign({}, meta || {}, { gid: curGid, name: g2.name, owner: g2.owner, members, v: ((meta && meta.v) || 1) + 1, ts: Date.now() });
    const meM = { tid: kernel.id.traceid, pub: me };
    await kernel.db.writeJSON([...groupRoot(meM, curGid), "meta"], next);
    const inv = JSON.stringify({ wt: "ginv", gid: curGid, name: g2.name, owner: g2.owner, members });
    await ensureChatLaws(peerOf(rec));
    await postLive(await myThread(peerOf(rec)), inv, rec.pub, { retry: true });
    await postGroupLive(groupRoot(meM, curGid), JSON.stringify({ wt: "gupd", gid: curGid }), members, { retry: true });
    await joinGroupMeta(next);
    await reconcileGroupFromOwner(curGid);
    paintGroupInfo();
  };
  $("wt-gi-leave").onclick = async () => {
    if (!confirm("Leave this group?")) return;
    await leaveGroup(curGid);
    curGid = null;
    screen = "list";
    paintAll();
  };
}

// ---- Topic ------------------------------------------------------------------------------------
// Strata. You are always inside one node of the square (core/topic.js). The roof at the top is
// that node — tap it to rise a layer, its badge lists the whole way down. The feed under it is
// what grew inside, centred on whichever card sits in the middle of the screen: the focus, lit
// along its edge. Every node answers two ways: Along (接話) joins the focus at its own layer,
// Deeper (深入) goes under it — so talk grows downward instead of into new topics. Swipe a card
// left to go inside it, right to rise; tap the focus to read it as a plain thread. The root has
// two lenses: Live (mixed signals from everywhere) and Topics (subjects).
// The engine streams changes as "topic" events; they land without moving what you look at.
// Kinds: one TPK entry = glyph, label, hint, peek (feed), full (thread; defaults to peek).
const TP_SCOPES = [["all", "Everyone"], ["circle", "Circle"], ["world", "World"], ["mine", "Mine"]];
const TP_SORTS = [["smart", "Smart"], ["new", "Newest"], ["hearts", "Hearts"], ["trust", "Trusted"]];
const TP_EMOJI = ["🔥", "😂", "😮", "👏", "🤔", "😢"];
const TL = {
  along: zhLabel("Along", "接話", "接话"),
  deeper: zhLabel("Deeper", "深入", "深入"),
  live: zhLabel("Now", "此刻", "此刻"),
  topics: zhLabel("Topics", "話題", "话题"),
  layer: zhLabel("Layer", "層", "层"),
};
const TP_VIEWS = 40;
const tp = {
  lens: "live", scope: "all", sort: "smart", at: ["topic"], place: LT.Place.scope(null), here: null,
  views: new Map(), labels: new Map(), media: new Map(),
  room: null, person: null, q: "", dir: "", off: null,
  queue: { posts: new Set(), touch: new Set(), gone: new Set() }, patchT: 0,
};
const tpK = (segs) => segs.join("/");
const tpSegs = (key) => String(key || "").split("/").filter(Boolean);
function tpViewKey(at) {
  const a = at || tp.at;
  return tp.scope + "|" + tp.sort + "|" + (a.length === 1 ? tp.lens + "|" + JSON.stringify(tp.place) : "") + "|" + tpK(a);
}
function tpView(at) {
  const key = tpViewKey(at);
  let v = tp.views.get(key);
  if (v) { tp.views.delete(key); tp.views.set(key, v); return v; }
  const root = (at || tp.at).length === 1;
  v = { key, at: (at || tp.at).slice(), live: root && tp.lens === "live", place: root && tpPlaced() ? tp.place : null, items: [], next: null, total: 0, top: null, focus: "", loaded: false, loading: false, newKeys: new Set() };
  tp.views.set(key, v);
  while (tp.views.size > TP_VIEWS) tp.views.delete(tp.views.keys().next().value);
  return v;
}
function tpItem(view, key) { return view && view.items.find((c) => tpK(c.path) === key); }

// ---- place: the square's root (and LIVE) is seen through one place scope; inside a topic all shows.
const tpPlaced = () => !!(tp.place.name || tp.place.km);
function tpInPlace(scope, c) {
  if (!scope || !c) return true;
  if (c.kind === "subject") {
    return (!!scope.name && LT.Place.key(c.title).includes(LT.Place.key(scope.name))) || (c.top || []).some((x) => LT.Place.match(scope, x, { here: tp.here }));
  }
  return LT.Place.match(scope, c, { here: tp.here });
}
/** Named spots on cards already here feed the picker beside the square's own names. */
function tpPlaces() {
  const out = [];
  const add = (c) => {
    const g = c && (c.place || (c.event && c.event.geo));
    const name = c && ((c.place && c.place.label) || (c.event && c.event.place));
    if (g && name) out.push({ name, lat: g.lat, lng: g.lng, n: 1 });
  };
  for (const v of tp.views.values()) for (const c of v.items) { add(c); for (const x of c.top || []) add(x); }
  for (const c of lvCache.items) add(c);
  return out;
}
LT.Place.load(kernel, "interact").then((s) => {
  tp.place = s;
  if (s.me) LT.Place.resolve(kernel, s).then((n) => { tp.here = n.at; });
  if (tpPlaced() && mainTab === "topic") paintAll();
}, () => {});
function tpPlaceBtn() {
  return `<button type="button" class="wt-place${tpPlaced() ? " on" : ""}" id="tp-place" aria-label="${esc(zhLabel("Where", "地點", "地点"))}">${tpPlaced() ? `📍<span>${esc(LT.Place.text(tp.place))}</span>` : "🌐"}</button>`;
}
async function tpPickPlace(btn) {
  const s = await LT.Place.picker(kernel, btn, { key: "interact", value: tp.place, here: tp.here, places: tpPlaces, tier: 10 });
  if (!s) return;
  tp.place = s;
  if (s.me && s.at) tp.here = s.at;
  paintAll();
}

function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  if (s < 86400 * 30) return Math.floor(s / 86400) + "d";
  return new Date(ts).toLocaleDateString();
}
function tpName(a) { return a ? displayNameSync(a.pub, a.tid || String(a.pub || "").slice(0, 8)) : ""; }
function tpDomain(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } }
function tpDot(pub) { return `<i class="tp-dot" style="background:hsl(${hueFromStr(String(pub || "").slice(0, 12))},55%,52%)"></i>`; }
function tpAvatar(a) {
  if (!a || !a.pub) return tpDot("");
  if (isFoundationPub(a.pub)) return `<span class="tp-av wt-av-eus">EUS</span>`;
  const soc = socialCache.get(String(a.pub).toLowerCase());
  const hue = hueFromStr(a.tid || a.pub);
  if (soc && soc.avatar) {
    const src = typeof soc.avatar === "string" && soc.avatar.startsWith("data:")
      ? soc.avatar
      : "";
    if (src) return `<span class="tp-av" style="background:hsl(${hue},45%,42%)"><img alt="" src="${esc(src)}"></span>`;
  }
  return `<span class="tp-av" style="background:hsl(${hue},45%,42%)">${esc(avatarInitials(a.tid || a.pub))}</span>`;
}
function tpTrustBits(c) {
  const hearts = c.hearts || 0;
  const ring = c.imp && (c.imp.tags || c.imp.tag) ? 1 : 0;
  if (!hearts && !ring) return "";
  return `<span class="tp-trust">${ring ? "<b>·</b>" : ""}${hearts ? `<b>${hearts}</b>` : ""}</span>`;
}
function tpDots(list) { return (list || []).length ? `<span class="tp-dots">${list.slice(0, 4).map(tpDot).join("")}</span>` : ""; }
function tpExcerpt(c, n) {
  if (!c) return "";
  const K = TPK[c.kind] || TPK.note;
  const t = c.text || c.subject || (c.event && c.event.title) || (c.place && c.place.label) || (c.link && (c.link.title || tpDomain(c.link.url)))
    || (c.poll && c.poll.options && c.poll.options.join(" / ")) || (c.portal && c.portal.title) || K.label;
  return String(t).replace(/\s+/g, " ").slice(0, n || 80);
}
function tpText(s) { return s ? `<div class="tp-text">${esc(s)}</div>` : ""; }
function tpFmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
function tpRemember(c) {
  if (!c || !c.path) return;
  tp.labels.set(tpK(c.path), c.kind === "subject"
    ? { kind: "subject", title: c.title, text: c.posts + " posts" }
    : { kind: c.kind, title: tpName(c.author), text: tpExcerpt(c, 70), pub: c.author.pub });
}

// ---- previews: everything a card shows before anything heavy is fetched ------------------------
function tpTile(z, x, y) {
  const n = 2 ** z;
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${((x % n) + n) % n}`;
}
function tpToPx(lat, lng, z) {
  const n = 256 * 2 ** z;
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}
/** A still map: nine tiles around the point, no script, lazy. */
function tpMiniMap(lat, lng, label) {
  const z = 15;
  const [px, py] = tpToPx(lat, lng, z);
  const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
  let tiles = "";
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    tiles += `<img loading="lazy" alt="" src="${tpTile(z, tx + dx, ty + dy)}" style="left:calc(50% + ${Math.round((tx + dx) * 256 - px)}px);top:calc(50% + ${Math.round((ty + dy) * 256 - py)}px)">`;
  }
  return `<div class="tp-mini">${tiles}<i class="tp-pin"></i>${label ? `<div class="tp-mini-l"><b>${esc(label)}</b></div>` : ""}<small class="tp-attr">Esri · © OSM</small></div>`;
}
/** Every interactive map is the OS map engine (LT.MapKit). */
function wtMap(el, o) {
  return LT.MapKit.view(kernel, el, Object.assign({ locate: true, onError: () => {} }, o)).catch(() => {
    el.innerHTML = `<div class="wt-empty">${esc(zhLabel("Map unavailable", "地圖暫不可用", "地图暂不可用"))}</div>`;
    return null;
  });
}
let mapSheet = null;
function closeMapSheet() {
  const ms = mapSheet;
  if (!ms) return;
  mapSheet = null;
  clearInterval(ms.timer);
  ms.el.remove();
  // Leaflet may still be mid-animation; tear down once it has settled.
  if (ms.view) setTimeout(() => { try { ms.view.map.stop(); ms.view.destroy(); } catch {} }, 400);
}
/** A full-screen map over the app; it outlives thread repaints, so a live share keeps moving. */
function openMapSheet(o) {
  closeMapSheet();
  const el = document.createElement("div");
  el.className = "wt-mapsheet";
  el.innerHTML = `<div class="wt-mapsheet-hd"><button type="button" data-x aria-label="Close">‹</button><b>${esc(o.title)}</b><small>${esc(o.sub || "")}</small></div><div class="wt-mapsheet-map"></div>${o.foot || ""}`;
  container.querySelector(".wt").appendChild(el);
  const ms = mapSheet = { el, view: null, timer: 0 };
  el.querySelector("[data-x]").onclick = closeMapSheet;
  wtMap(el.querySelector(".wt-mapsheet-map"), o.map).then((v) => {
    if (mapSheet !== ms) { if (v) v.destroy(); return; }
    ms.view = v;
    if (v && o.ready) o.ready(v);
  });
  return ms;
}
function tpShot(url) { return "https://s.wordpress.com/mshots/v1/" + encodeURIComponent(url) + "?w=720&h=376"; }
function tpLinkCard(l, full) {
  if (!l) return "";
  const host = tpDomain(l.url);
  return `<div class="tp-lk"><div class="tp-lk-img"><img class="tp-ext" loading="lazy" alt="" src="${esc(l.image || tpShot(l.url))}"></div>
    <div class="tp-lk-in"><div class="tp-lk-site"><img class="tp-ext" alt="" src="https://icons.duckduckgo.com/ip3/${esc(host)}.ico">${esc(l.site || host)}</div>
    <b>${esc(l.title || host)}</b>${l.desc ? `<p>${esc(l.desc)}</p>` : ""}</div>
    ${full ? `<div class="tp-lk-acts"><button type="button" data-lk-open>↗ Open ${esc(host)}</button><button type="button" data-lk-copy>Copy link</button></div>` : ""}</div>`;
}
function tpWave(c, m) {
  let peaks = Array.isArray(m.peaks) && m.peaks.length >= 8 ? m.peaks : null;
  if (!peaks) {
    let h = 0;
    for (const ch of String(c.seg) + m.i) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    peaks = [];
    for (let i = 0; i < 32; i++) { h = (h * 1103515245 + 12345) >>> 0; peaks.push(20 + (h % 70)); }
  }
  const step = peaks.length / 32;
  let bars = "";
  for (let i = 0; i < 32; i++) bars += `<i style="height:${Math.max(10, peaks[Math.floor(i * step)] || 10)}%"></i>`;
  return bars;
}
function tpPhotos(c, full) {
  const imgs = c.media.filter((m) => m.mime.startsWith("image/") || m.mime.startsWith("video/"));
  if (!imgs.length) return "";
  const shown = imgs.slice(0, full ? 6 : 4);
  const n = Math.min(shown.length, 4);
  const one = shown[0];
  const ar = one.w && one.h ? Math.max(0.62, Math.min(1.9, one.w / one.h)).toFixed(3) : "1.333";
  const solo = shown.length === 1 && one.mime.startsWith("video/");
  return `<div class="tp-ph n${full ? Math.min(shown.length, 2) : n}" style="--ar:${ar}">${shown.map((m) => m.mime.startsWith("video/")
    ? `<img data-video="${m.i}" alt=""${m.thumb ? ` src="${m.thumb}"` : ""}>`
    : `<img data-media="${m.i}" alt=""${m.thumb ? ` src="${m.thumb}"` : ""}>`).join("")}${solo ? `<span class="tp-play">▶</span>` : ""}${imgs.length > shown.length ? `<span class="tp-more-n">+${imgs.length - shown.length}</span>` : ""}</div>`;
}
/** One place, shown the same way on every card: media › link › map › voice › text. */
function tpStack(c, full) {
  const voice = c.media.filter((m) => m.mime.startsWith("audio/")).map((m) =>
    `<button type="button" class="tp-voice" data-voice="${m.i}"><span>▶</span><span class="tp-wave">${tpWave(c, m)}</span><em>${Math.max(1, Math.round(m.dur))}″</em></button>`).join("");
  const files = c.media.filter((m) => !/^(image|video|audio)\//.test(m.mime)).map((m) =>
    `<button type="button" class="tp-file" data-file="${m.i}"><span>${esc(tpFileExt(m))}</span><div style="min-width:0"><b>${esc(m.name || "file")}</b><small>${esc(m.mime)} · ${tpFmtSize(m.size)}</small></div></button>`).join("");
  const p = c.place;
  const map = p && Number.isFinite(p.lat)
    ? (full ? `<div class="tp-map" data-slip="${p.lat},${p.lng}"></div>${p.label ? `<div class="tp-mapline">⌖ ${esc(p.label)}</div>` : ""}` : tpMiniMap(p.lat, p.lng, p.label || ""))
    : "";
  const t = c.text || "";
  const more = c.store && c.store.full > t.length;
  const bare = !c.media.length && !c.link && !map;
  const text = bare && t.length <= 90 && !t.includes("\n") && !more ? `<div class="tp-say">${esc(t)}</div>` : tpText(full || t.length <= 280 ? t : t.slice(0, 280) + "…");
  const word = more ? (full ? `<button type="button" class="tp-act" data-word>··· ${c.store.full - t.length}</button>` : `<div class="tp-meta">··· ${c.store.full - t.length}</div>`) : "";
  return tpPhotos(c, full) + tpLinkCard(c.link, full) + map + voice + text + word + files;
}
function tpWhen(at) {
  const d = new Date(at);
  return { mon: d.toLocaleDateString(undefined, { month: "short" }), day: d.getDate(), time: d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }) };
}
function tpCountdown(at) {
  const ms = at - Date.now();
  const abs = Math.abs(ms);
  const span = abs < 3600e3 ? Math.round(abs / 60e3) + "m" : abs < 86400e3 ? Math.floor(abs / 3600e3) + "h " + Math.round((abs % 3600e3) / 60e3) + "m" : Math.floor(abs / 86400e3) + "d " + Math.round((abs % 86400e3) / 3600e3) + "h";
  if (ms > 0) return { text: "in " + span, cls: ms < 3 * 3600e3 ? "now" : "" };
  if (ms > -3 * 3600e3) return { text: "happening now", cls: "now" };
  return { text: "ended " + span + " ago", cls: "" };
}
function tpEventHtml(c, full) {
  const e = c.event || {};
  const w = tpWhen(e.at || 0);
  const cd = tpCountdown(e.at || 0);
  const r = c.touch.rsvp;
  const mine = c.touch.mine.rsvp;
  const map = e.geo ? (full ? `<div class="tp-map" data-slip="${e.geo.lat},${e.geo.lng}"></div>` : tpMiniMap(e.geo.lat, e.geo.lng, e.place)) : "";
  return `<div class="tp-ev${e.at < Date.now() - 3 * 3600e3 ? " past" : ""}"><div class="tp-date"><small>${esc(w.mon)}</small><b>${w.day}</b></div>
    <div style="min-width:0"><div class="tp-title">${esc(e.title || "Event")}</div><div class="tp-meta">${esc(w.time)}${e.place ? " · " + esc(e.place) : ""}</div><span class="tp-count ${cd.cls}">${esc(cd.text)}</span></div></div>
    ${map}${full ? tpText(c.text) : tpText(c.text && c.text.slice(0, 160))}
    <div class="tp-rsvp">${[["going", "Going"], ["maybe", "Maybe"], ["no", "Can't"]].map(([k, l]) => `<button type="button" data-rsvp="${k}" class="${mine === k ? "on" : ""}">${l}${r[k] ? " · " + r[k] : ""}</button>`).join("")}</div>`;
}
function tpLiveHtml(c) {
  const l = c.live || {};
  const on = lvOn(c);
  const thumb = c.media && c.media[0] && c.media[0].thumb;
  const mine = c.author.pub === kernel.id.pubHex;
  const what = on ? (mine ? zhLabel("You are LIVE", "你正在直播", "你正在直播") : zhLabel("LIVE now", "正在直播", "正在直播"))
    : zhLabel("LIVE ended", "直播已結束", "直播已结束") + (l.end && l.at ? " · " + Math.max(1, Math.round((l.end - l.at) / 60000)) + " min" : "");
  return `<div class="tp-lv${on ? "" : " end"}">${thumb ? `<img alt="" src="${thumb}">` : ""}<div><b>${esc(l.title || c.text || "LIVE")}</b><small>● ${esc(what)}</small></div>${on && !mine ? `<button type="button" data-lv-watch="${esc(l.room || "")}" data-pub="${esc(c.author.pub)}" data-tid="${esc(c.author.tid || "")}" data-title="${esc(l.title || c.text || "")}" data-path="${esc(c.path.join("/"))}">${esc(zhLabel("Watch", "觀看", "观看"))}</button>` : ""}</div>`;
}
function tpPollHtml(c) {
  const opts = (c.poll && c.poll.options) || [];
  const total = opts.reduce((n, _, i) => n + (c.touch.votes[i] || 0), 0);
  const top = Math.max(0, ...opts.map((_, i) => c.touch.votes[i] || 0));
  const mine = c.touch.mine.vote;
  return tpText(c.text) + `<div class="tp-poll">${opts.map((o, i) => {
    const n = c.touch.votes[i] || 0;
    const pct = total ? Math.round((100 * n) / total) : 0;
    return `<button type="button" class="tp-opt${mine === i ? " on" : ""}${total && n === top ? " lead" : ""}" data-vote="${i}"><i style="width:${pct}%"></i><span>${esc(o)}</span><b>${total ? pct + "%" : ""}</b></button>`;
  }).join("")}</div><div class="tp-meta">${total} vote${total === 1 ? "" : "s"}${mine == null ? " · tap to vote" : ""}</div>`;
}
function tpFileExt(m) {
  const e = String(m.name || "").split(".").pop();
  return (e && e.length <= 5 && e !== m.name ? e : String(m.mime).split("/").pop() || "file").slice(0, 5).toUpperCase();
}

const tpPeek = (c) => tpStack(c, false);
const tpFull = (c) => tpStack(c, true);
const tpMediaOnly = (c, full) => tpStack(Object.assign({}, c, { text: "", store: null }), full);
const TPK = {
  note: { glyph: "✎", label: "Word", hint: "Write…", peek: tpPeek, full: tpFull },
  photo: { glyph: "◫", label: "Photo", hint: "Say something about it…", peek: tpPeek, full: tpFull },
  voice: { glyph: "◉", label: "Voice", hint: "Add words (optional)…", peek: tpPeek, full: tpFull },
  link: { glyph: "⛓", label: "Link", hint: "Why it matters…", peek: tpPeek, full: tpFull },
  place: { glyph: "⌖", label: "Place", hint: "About this place…", peek: tpPeek, full: tpFull },
  file: { glyph: "▣", label: "File", hint: "What is it…", peek: tpPeek, full: tpFull },
  question: {
    glyph: "?", label: "Question", hint: "Ask…",
    peek: (c) => tpMediaOnly(c, false) + `<div class="tp-qbox"><div class="tp-q">${esc(c.text)}</div>${c.answer
      ? `<div class="tp-ans">✓ <b>${esc(tpName(c.answer.author))}</b> · ${esc(tpExcerpt(c.answer, 110))}</div>`
      : `<span class="tp-qst${c.replies ? "" : " open"}">${c.replies ? "→ " + c.replies : "?"}</span>`}</div>`,
  },
  poll: { glyph: "▤", label: "Poll", hint: "Ask…", peek: (c) => tpMediaOnly(c, false) + tpPollHtml(c), full: (c) => tpMediaOnly(c, true) + tpPollHtml(c) },
  event: { glyph: "◷", label: "Event", hint: "Details…", peek: (c) => tpMediaOnly(Object.assign({}, c, { place: null }), false) + tpEventHtml(c, false), full: (c) => tpMediaOnly(Object.assign({}, c, { place: null }), true) + tpEventHtml(c, true) },
  echo: {
    glyph: "↻", label: "Echo", hint: "Add your take…",
    peek: (c) => {
      const e = c.echo;
      const inner = !e ? "" : e.gone ? `<div class="tp-echo gone">That post is gone.</div>`
        : `<div class="tp-echo" data-warp="${esc(e.path.join("/"))}">${e.thumb ? `<img alt="" src="${e.thumb}">` : ""}<div style="min-width:0"><div class="tp-meta" style="margin:0 0 2px">${esc((TPK[e.kind] || TPK.note).glyph)} ${esc(tpName(e.author))} · ✦ ${esc(e.subjectSeg)}</div>${esc(tpExcerpt(e, 140))}</div></div>`;
      return tpStack(c, false) + inner;
    },
  },
  live: {
    glyph: "●", label: "LIVE", hint: "Say something…",
    peek: (c) => tpLiveHtml(c),
    full: (c) => tpLiveHtml(c),
  },
  portal: {
    glyph: "◎", label: "Portal", hint: "Why go there…",
    peek: (c) => `<div class="tp-portal" data-warp="${esc("topic/" + ((c.portal && c.portal.seg) || ""))}"><span></span><div><small>✦</small><b>${esc((c.portal && c.portal.title) || "")}</b><em>${(c.portal && c.portal.posts) || 0}</em></div></div>${tpStack(c, false)}`,
  },
};
function tpSubjectHtml(c) {
  const kinds = Object.entries(c.kinds || {}).map(([k, n]) => `<span class="k-${esc(k)}">${esc((TPK[k] || TPK.note).glyph)}${n > 1 ? " " + n : ""}</span>`).join("");
  const top = (c.top || [])[0];
  return `<div class="tp-card tp-subj k-subject" data-k="${esc(tpK(c.path))}">
    ${c.thumb ? `<div class="tp-subj-bg" style="background-image:url('${c.thumb}')"></div>` : ""}
    <div class="tp-subj-in"><div class="tp-hd"><span class="tp-kp">✦ Topic</span><time>${c.live ? `<i class="tp-live"></i>` : ""}${ago(c.last)}</time></div>
    <div class="tp-subj-t">${esc(c.title)}</div>
    ${top ? `<div class="tp-subj-top">${tpDot(top.author.pub)} <b>${esc(tpName(top.author))}</b> ${esc(tpExcerpt(top, 110))}</div>` : ""}
    <div class="tp-constel">${kinds}</div>
    <div class="tp-ft"><button type="button" class="tp-deep" data-dive title="→">${tpDots(c.dots)}<span>${c.posts}</span></button></div></div>
    ${tpHandles(c)}</div>`;
}
/** The two answers a focused card offers, drawn where each will land. */
function tpHandles(c) {
  const subj = c.kind === "subject";
  const n = subj ? c.posts : (c.kids ? c.kids.n : c.replies) || 0;
  const al = subj
    ? `<button type="button" class="tp-ans-al" data-ans="along"><span class="tp-mm topic"><i class="a"></i><i class="g"></i></span>${esc(zhLabel("New topic", "開新話題", "开新话题"))}</button>`
    : `<button type="button" class="tp-ans-al" data-ans="along"><span class="tp-mm along"><i class="a"></i><i class="g"></i></span>${esc(TL.along)}<small>${tpAvatar(c.author)}</small></button>`;
  const dp = `<button type="button" class="tp-ans-dp" data-ans="deeper" title="${esc(TL.deeper)}"><b>›</b><span>${esc(TL.deeper)}</span>${n ? `<em>${n}</em>` : ""}</button>`;
  return al + dp;
}
/** o: { where, full (thread view), accepted } */
function tpCardHtml(c, o) {
  const opt = o || {};
  if (c.kind === "subject") return tpSubjectHtml(c);
  const K = TPK[c.kind] || TPK.note;
  const emoji = Object.entries(c.touch.emoji || {}).filter(([, n]) => n);
  const mineE = new Set(c.touch.mine.emoji || []);
  const mine = c.author.pub === kernel.id.pubHex;
  const kids = c.kids || { n: c.replies, dots: [] };
  return `<div class="tp-card k-${esc(c.kind)}${c.pending ? " pending" : ""}${opt.full ? " full" : ""}${opt.accepted ? " accepted" : ""}" data-k="${esc(tpK(c.path))}">
    <div class="tp-hd" data-who>${tpAvatar(c.author)}<b>${esc(tpName(c.author))}</b>${tpTrustBits(c)}${impBadge(c.imp)}<span class="tp-kp">${esc(K.glyph)}</span><time>${c.live ? `<i class="tp-live"></i>` : ""}${ago(c.ts)}</time></div>
    ${opt.where ? `<div class="tp-where">✦ ${esc(opt.where)}${c.depth > 1 ? " · " + (c.depth) : ""}</div>` : ""}
    ${c.follows ? `<div class="tp-follows">${tpAvatar(c.follows.author)} ${esc(tpExcerpt(c.follows, 60))}</div>` : ""}
    ${c.subject && c.depth === 1 && c.kind !== "question" ? `<div class="tp-title">${esc(c.subject)}</div>` : ""}
    <div class="tp-body">${c.pending ? `<div class="tp-ghost"><i></i><i></i><i></i></div>` : (opt.full && K.full ? K.full(c) : K.peek(c))}</div>
    ${opt.accepted ? `<div class="tp-accepted">✓</div>` : ""}
    <div class="tp-ft">
      <button type="button" class="tp-heart${c.hearted ? " on" : ""}" data-heart${mine ? " disabled" : ""}>♥${c.hearts ? " " + c.hearts : ""}</button>
      ${emoji.map(([e, n]) => `<button type="button" class="tp-emo${mineE.has(e) ? " on" : ""}" data-emoji="${e}">${e} ${n}</button>`).join("")}
      <button type="button" class="tp-emo add" data-emoji-pick>☺</button>
      ${opt.full ? `<button type="button" class="tp-act" data-echo>↻</button>` : `<button type="button" class="tp-deep" data-dive title="→">${tpDots(kids.dots)}<span>${kids.n || ""}</span></button>`}
    </div>${opt.full ? "" : tpHandles(c)}</div>`;
}

/** Right-click / hold-and-release on a card: the same two ways to answer, plus the light touches. */
function tpCardMenu(c, x, y) {
  for (const old of container.querySelectorAll(".tp-ctx")) old.remove();
  const post = c.kind !== "subject";
  const mine = post && c.author.pub === kernel.id.pubHex;
  const rows = [];
  const mm = (w) => `<span class="tp-mm ${w}"><i class="a"></i><i class="g"></i></span>`;
  const answer = (way) => {
    const el = $("tp-feed") && $("tp-feed").querySelector(`#tp-list > .tp-card[data-k="${CSS.escape(tpK(c.path))}"]`);
    if (el && screen === "list") return tpAnswer(c, way, el);
    tpCompose(c.kind === "subject" && way === "along" ? { way: "topic" } : { way, focus: c });
  };
  const lab = (t) => `<small style="color:var(--wt-muted);font-size:12px">${esc(t)}</small>`;
  if (post) {
    rows.push(["along", mm("along") + tpAvatar(c.author) + lab(TL.along), () => answer("along")]);
    rows.push(["deeper", mm("deeper") + tpAvatar(c.author) + lab(TL.deeper), () => answer("deeper")]);
    if (!mine) rows.push(["heart", `<span style="width:34px;text-align:center;color:#fa5151">${c.hearted ? "♥" : "♡"}</span>` + lab(c.hearts ? String(c.hearts) : ""), () => kernel.call("topic.heart", { path: c.path, on: !c.hearted }).then(() => tpRefreshNow(tpK(c.path))).catch((e) => alert(String(e.message || e)))]);
    rows.push(["dive", `<span style="width:34px;text-align:center">→</span>` + lab(zhLabel("Go inside", "進入", "进入") + (c.replies ? " · " + c.replies : "")), () => tpDive(c)]);
    rows.push(["room", `<span style="width:34px;text-align:center">☰</span>` + lab(zhLabel("Read as thread", "以串閱讀", "以串阅读")), () => tpOpenRoom(c.path)]);
    rows.push(["echo", `<span style="width:34px;text-align:center">↻</span>` + lab(zhLabel("Echo", "轉述", "转述")), () => tpCompose({ way: "topic", kind: "echo", echo: c, subject: c.path[1] || "" })]);
    rows.push(["who", `<span style="width:34px;display:flex;justify-content:center">${tpAvatar(c.author)}</span>` + lab(tpName(c.author)), () => tpOpenPerson(c.author)]);
    if (mine) rows.push(["del", `<span style="width:34px;text-align:center;color:#fa5151">✕</span>` + lab(zhLabel("Delete", "刪除", "删除")), async () => { if (confirm("Delete this post?")) await kernel.call("topic.remove", { path: c.path }).catch((e) => alert(String(e.message || e))); }]);
  } else {
    rows.push(["along", mm("topic") + lab(zhLabel("New topic", "開新話題", "开新话题")), () => answer("along")]);
    rows.push(["deeper", mm("deeper") + lab("✦ " + c.title), () => answer("deeper")]);
    rows.push(["dive", `<span style="width:34px;text-align:center">→</span>` + lab(zhLabel("Go inside", "進入", "进入") + " · " + (c.posts || 0)), () => tpDive(c)]);
  }
  const m = document.createElement("div");
  m.className = "tp-ctx";
  m.innerHTML = rows.map(([k, h]) => `<button type="button" data-c="${k}">${h}</button>`).join("");
  container.querySelector(".wt").appendChild(m);
  const W = window.innerWidth, H = window.innerHeight;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(W - r.width - 8, x)) + "px";
  m.style.top = Math.max(8, Math.min(H - r.height - 8, y)) + "px";
  const close = () => { m.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key); };
  const away = (e) => { if (!m.contains(e.target)) close(); };
  const key = (e) => { if (e.key === "Escape") close(); };
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key); }, 0);
  for (const b of m.querySelectorAll("[data-c]")) b.onclick = () => { const row = rows.find((x) => x[0] === b.dataset.c); close(); if (row) row[2](); };
}

/** Wire every interactive bit inside one rendered card. */
function tpBindCard(el, c, refresh) {
  if (!el || !c) return;
  if (c.pending) {
    const ghost = el.querySelector(".tp-ghost");
    carrierWait(c.path).then((msg) => {
      if (!msg || !ghost || !ghost.isConnected) return;
      ghost.className = "tp-wait";
      ghost.textContent = msg;
    });
  }
  for (const img of el.querySelectorAll("img.tp-ext")) img.onerror = () => img.classList.add("x");
  if (c.kind === "subject") return;
  if (c.author) loadSocial(c.author.tid, c.author.pub).then((s) => {
    if (!s || (!s.name && !s.avatar) || !el.isConnected) return;
    const b = el.querySelector(".tp-hd b");
    if (b && s.name) b.textContent = s.name;
    const av = el.querySelector(".tp-hd .tp-av");
    if (av && s.avatar && String(s.avatar).startsWith("data:")) av.innerHTML = `<img alt="" src="${esc(s.avatar)}">`;
  }).catch(() => {});
  const wordBtn = el.querySelector("[data-word]");
  if (wordBtn) wordBtn.onclick = async (e) => {
    e.stopPropagation();
    wordBtn.textContent = "…";
    const full = await kernel.call("topic.word", { path: c.path }).catch(() => null);
    if (full != null) {
      const body = el.querySelector(".tp-body");
      if (body) {
        const t = body.querySelector(".tp-text,.tp-say");
        if (t) t.textContent = full;
        else body.insertAdjacentHTML("afterbegin", tpText(full));
      }
      wordBtn.remove();
    } else wordBtn.textContent = (await carrierWait(c.store && c.store.text)) || "Read full Word";
  };
  function openTopicMedia(i) {
    const items = (c.media || []).filter((m) => String(m.mime || "").startsWith("image/") || String(m.mime || "").startsWith("video/"));
    let at = items.findIndex((m) => m.i === i);
    if (at < 0) at = 0;
    openLightboxItems(items, at, async (item) => {
      const url = await tpMediaUrl(c, item.i);
      if (!url) alert((await mediaWait(c, item.i)) || "Still fetching — try again in a moment");
      return url;
    });
  }
  for (const img of el.querySelectorAll("img[data-media], img[data-video]")) {
    img.onclick = (e) => {
      e.stopPropagation();
      const i = img.dataset.media != null ? +img.dataset.media : +img.dataset.video;
      openTopicMedia(i);
    };
  }
  if (el.classList.contains("full")) tpUpgrade(el, c);
  for (const s of el.querySelectorAll("[data-slip]")) {
    const [lat, lng] = s.dataset.slip.split(",").map(Number);
    wtMap(s, { center: { lat, lng }, zoom: 15, point: { lat, lng } });
  }
  for (const b of el.querySelectorAll("[data-voice]")) {
    b.onclick = async (e) => {
      e.stopPropagation();
      const url = await tpMediaUrl(c, +b.dataset.voice);
      if (!url) { b.querySelector("em").textContent = (await mediaWait(c, +b.dataset.voice)) || "…"; return; }
      if (tp.audio) { try { tp.audio.pause(); } catch {} }
      const a = new Audio(url);
      tp.audio = a;
      const bars = [...b.querySelectorAll(".tp-wave i")];
      b.firstElementChild.textContent = "❚❚";
      a.ontimeupdate = () => { const p = a.duration ? a.currentTime / a.duration : 0; bars.forEach((x, i) => x.classList.toggle("on", i / bars.length <= p)); };
      a.onended = a.onpause = () => { b.firstElementChild.textContent = "▶"; bars.forEach((x) => x.classList.remove("on")); };
      a.play().catch(() => { b.firstElementChild.textContent = "▶"; });
    };
  }
  for (const b of el.querySelectorAll("[data-file]")) {
    b.onclick = async (e) => {
      e.stopPropagation();
      const m = c.media[+b.dataset.file];
      const url = await tpMediaUrl(c, m.i);
      if (!url) return alert((await mediaWait(c, m.i)) || "Still fetching — try again in a moment");
      const a = document.createElement("a");
      a.href = url;
      a.download = m.name || "file";
      a.click();
    };
  }
  const act = async (fn) => { try { await fn(); if (refresh) refresh(); } catch (err) { alert(String((err && err.message) || err)); } };
  const h = el.querySelector("[data-heart]");
  if (h) h.onclick = (e) => { e.stopPropagation(); act(() => kernel.call("topic.heart", { path: c.path, on: !c.hearted })); };
  for (const b of el.querySelectorAll("[data-emoji]")) b.onclick = (e) => { e.stopPropagation(); act(() => kernel.call("topic.touch", { path: c.path, emoji: b.dataset.emoji })); };
  const pick = el.querySelector("[data-emoji-pick]");
  if (pick) pick.onclick = (e) => {
    e.stopPropagation();
    const row = document.createElement("div");
    row.className = "tp-emo-pick";
    row.innerHTML = TP_EMOJI.map((x) => `<button type="button">${x}</button>`).join("");
    pick.replaceWith(row);
    for (const b of row.querySelectorAll("button")) b.onclick = (ev) => { ev.stopPropagation(); act(() => kernel.call("topic.touch", { path: c.path, emoji: b.textContent })); };
  };
  for (const b of el.querySelectorAll("[data-vote]")) b.onclick = (e) => {
    e.stopPropagation();
    const v = +b.dataset.vote;
    act(() => kernel.call("topic.touch", { path: c.path, vote: c.touch.mine.vote === v ? null : v }));
  };
  for (const b of el.querySelectorAll("[data-rsvp]")) b.onclick = (e) => {
    e.stopPropagation();
    act(() => kernel.call("topic.touch", { path: c.path, rsvp: c.touch.mine.rsvp === b.dataset.rsvp ? null : b.dataset.rsvp }));
  };
  const echo = el.querySelector("[data-echo]");
  if (echo) echo.onclick = (e) => { e.stopPropagation(); tpCompose({ way: "topic", kind: "echo", echo: c, subject: c.path[1] || "" }); };
  for (const w of el.querySelectorAll("[data-warp]")) w.onclick = (e) => { e.stopPropagation(); tpWarp(w.dataset.warp.split("/")); };
  const lo = el.querySelector("[data-lk-open]");
  if (lo && c.link) lo.onclick = (e) => { e.stopPropagation(); tpLeave(c.link.url); };
  const lc = el.querySelector("[data-lk-copy]");
  if (lc && c.link) lc.onclick = (e) => { e.stopPropagation(); kernel.call("device.copy", c.link.url).then(() => { lc.textContent = "Copied"; }).catch(() => {}); };
}
/** Leaving the square is always the reader's explicit choice. */
function tpLeave(url) {
  if (!confirm("Leave WorldTalk to open " + tpDomain(url) + "?")) return;
  kernel.call("device.openUrl", url).catch((e) => alert(String((e && e.message) || e)));
}
/** Swap thumbs for the real images — only for what is in focus or opened. */
function tpUpgrade(el, c) {
  for (const img of el.querySelectorAll("img[data-media]:not([data-full])")) {
    img.dataset.full = "1";
    tpMediaUrl(c, +img.dataset.media).then(async (url) => {
      if (url) { img.src = url; return; }
      delete img.dataset.full;
      const msg = await mediaWait(c, +img.dataset.media);
      if (!msg || !img.isConnected) return;
      const n = document.createElement("div");
      n.className = "tp-wait";
      n.textContent = msg;
      img.replaceWith(n);
    });
  }
}
async function carrierWait(path) {
  const segs = Array.isArray(path) ? path.filter(Boolean) : [];
  if (!segs.length) return "";
  const src = await kernel.call("carry.sources", [segs]).catch(() => []);
  const list = Array.isArray(src) ? src : [];
  if (!list.length || list.some((e) => e.here != null)) return "";
  const kinds = [...new Set(list.map((e) => e.kind).filter(Boolean))];
  return kinds.length ? "Waiting for a carrier (" + kinds.join(", ") + ")" : "";
}
async function mediaWait(c, i) {
  const m = ((c && c.media) || []).find((x) => x.i === i) || {};
  return (await carrierWait(m.store)) || carrierWait(c && c.path);
}
async function tpMediaUrl(c, i) {
  const key = c.path.join("/") + "#" + i;
  if (tp.media.has(key)) return tp.media.get(key);
  const bytes = await kernel.call("topic.media", { path: c.path, i }).catch(() => null);
  if (!bytes) return null;
  const m = c.media.find((x) => x.i === i) || {};
  const url = URL.createObjectURL(new Blob([bytes], { type: m.mime || "application/octet-stream" }));
  tp.media.set(key, url);
  return url;
}

// ---- strata: roof · feed · dock ----------------------------------------------------------------
// ---- LIVE (Interact › LIVE) and calls — media is the OS's (kernel media.*); this is the app face.
const LV_PATH = ["topic", "live"];
const LV_FRESH_MS = 12 * 3600e3;
const lvOn = (c) => !!(c && c.live && !c.live.end && Date.now() - (c.live.at || c.ts) < LV_FRESH_MS);
const lvHue = (pub) => parseInt(String(pub || "0").slice(0, 4), 16) % 360;
function lvFeedOf(list) {
  return list.map((c) => ({ room: c.live.room, host: { pub: c.author.pub, tid: c.author.tid, name: tpName(c.author) }, title: c.live.title || c.text || "", path: c.path }));
}
// Same "smart" order as Topic (hearts, replies, who you talk with, freshness) — the feed is
// ranked on this device from what reached it, not by a server.
async function lvFetch() {
  const r = await kernel.call("topic.list", { path: LV_PATH, scope: "all", sort: "smart", limit: 60 }).catch(() => ({ items: [] }));
  const items = (r.items || []).filter((c) => c.kind === "live" && c.live);
  lvCache = { at: Date.now(), items, on: items.filter((c) => lvOn(c) && c.author.pub !== kernel.id.pubHex).length };
  return items;
}
function lvCardHtml(c, attr) {
  const thumb = c.media && c.media[0] && c.media[0].thumb;
  const on = lvOn(c);
  const bg = thumb ? `background-image:url('${thumb}')` : `background:linear-gradient(160deg,hsl(${lvHue(c.author.pub)} 55% 42%),hsl(${(lvHue(c.author.pub) + 40) % 360} 60% 22%))`;
  return `<button type="button" class="lv-card${on ? "" : " end"}" ${attr} style="${bg}">
    ${thumb ? "" : `<span class="ini">${esc(String(tpName(c.author) || "?").slice(0, 2).toUpperCase())}</span>`}
    <span class="tag">${on ? "LIVE" : esc(zhLabel("Ended", "已結束", "已结束")) + " · " + esc(ago(c.live.end || c.ts))}</span>
    <span class="who"><b>${esc(c.live.title || c.text || "LIVE")}</b>${esc(tpName(c.author))}${c.replies ? " · 💬 " + c.replies : ""}</span></button>`;
}
async function goLive() {
  await kernel.call("media.live", {}).catch((e) => alert(String((e && e.message) || e)));
}
async function paintLive() {
  const main = $("wt-main");
  if (!main.querySelector("#lv-wrap")) main.innerHTML = `<div class="lv-wrap" id="lv-wrap"><div class="wt-empty">…</div></div>`;
  const items = await lvFetch();
  if (mainTab !== "topic" || interactView !== "live") return;
  const wrap = $("lv-wrap");
  if (!wrap) return;
  const me = kernel.id.pubHex;
  const scoped = tpPlaced() ? tp.place : null;
  const allOn = items.filter((c) => lvOn(c) && c.author.pub !== me);
  const on = allOn.filter((c) => tpInPlace(scoped, c));
  const past = items.filter((c) => !lvOn(c) && tpInPlace(scoped, c)).slice(0, 12);
  const feed = lvFeedOf(on);
  kernel.call("media.feed", { lives: feed }).catch(() => {});
  const st = await kernel.call("media.state").catch(() => null);
  const hosting = !!(st && st.kind === "live" && st.role === "owner");
  // Enter LIVE and it plays: the top-ranked one opens straight into the swipe feed.
  const auto = lvAuto && !hosting && !st && feed.length;
  lvAuto = false;
  wrap.innerHTML = `<button type="button" class="lv-go" id="lv-go"><span><i></i></span><div><b>${esc(hosting ? zhLabel("You're LIVE", "你正在直播", "你正在直播") : zhLabel("Go LIVE", "開始直播", "开始直播"))}</b><small>${esc(hosting
      ? zhLabel("Tap to return. While you host, watching others waits until you end.", "點按返回。直播期間，看別人的直播要等你結束。", "点按返回。直播期间，看别人的直播要等你结束。")
      : zhLabel(
      "Real time with friends — and theirs. Viewers relay to each other, so one phone can reach a crowd.",
      "與朋友即時見面，再由朋友傳開。觀眾互相轉播，一部手機也能面向人群。",
      "与朋友实时见面，再由朋友传开。观众互相转播，一部手机也能面向人群。"))}</small></div></button>
    <div class="lv-sec"><i></i>${esc(zhLabel("LIVE now", "正在直播", "正在直播"))}${scoped ? " · " + esc(LT.Place.text(scoped)) : ""} · ${on.length}</div>
    ${on.length ? `<div class="lv-grid">${on.map((c, i) => lvCardHtml(c, `data-lv-i="${i}"`)).join("")}</div>`
      : scoped && allOn.length ? `<div class="lv-empty">${esc(zhLabel(allOn.length + " LIVE elsewhere or without a place.", allOn.length + " 個直播在別處或未標地點。", allOn.length + " 个直播在别处或未标地点。"))} <button type="button" class="wt-link" id="lv-any">${esc(zhLabel("Show anywhere", "顯示全部", "显示全部"))}</button></div>`
      : `<div class="lv-empty">${esc(zhLabel("No one is LIVE right now. Be the first — your friends see it here.", "暫時沒有人在直播。做第一個吧，朋友會在這裡看到。", "暂时没有人在直播。做第一个吧，朋友会在这里看到。"))}</div>`}
    ${past.length ? `<div class="lv-sec">${esc(zhLabel("Earlier — the talk carries on in Topic", "稍早 — 討論延續在話題", "稍早 — 讨论延续在话题"))}</div>
      <div class="lv-grid">${past.map((c, i) => lvCardHtml(c, `data-lv-past="${i}"`)).join("")}</div>` : ""}`;
  $("lv-go").onclick = () => (hosting ? kernel.call("media.show").catch(() => {}) : goLive());
  const any = $("lv-any");
  if (any) any.onclick = () => { tp.place = LT.Place.scope(null); LT.Place.save(kernel, "interact", tp.place); paintAll(); };
  if (auto) kernel.call("media.watch", { lives: feed, index: 0 }).catch(() => {});
  for (const b of wrap.querySelectorAll("[data-lv-i]")) {
    b.onclick = () => kernel.call("media.watch", { lives: feed, index: +b.dataset.lvI }).catch((e) => alert(String((e && e.message) || e)));
  }
  for (const b of wrap.querySelectorAll("[data-lv-past]")) {
    b.onclick = () => { const c = past[+b.dataset.lvPast]; if (c) { interactView = "topic"; tpOpenRoom(c.path); } };
  }
  const tab = container.querySelector('.wt-hd [data-iv="live"]');
  if (tab) tab.innerHTML = "LIVE" + (lvCache.on ? "<i></i>" : "");
}
container.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-lv-watch]");
  if (!b) return;
  e.stopPropagation();
  e.preventDefault();
  const one = { room: b.dataset.lvWatch, host: { pub: b.dataset.pub, tid: b.dataset.tid, name: displayNameSync(b.dataset.pub, b.dataset.tid) }, title: b.dataset.title, path: b.dataset.path.split("/") };
  const rest = lvFeedOf(lvCache.items.filter((c) => lvOn(c) && c.author.pub !== kernel.id.pubHex)).filter((x) => x.room !== one.room);
  kernel.call("media.watch", { lives: [one, ...rest], index: 0 }).catch((err) => alert(String((err && err.message) || err)));
}, true);
let offMedia = kernel.on("media", (ev) => {
  if (!container.isConnected) return;
  if (ev && (ev.kind === "live" || ev.t === "ring") && mainTab === "topic" && interactView === "live" && screen === "list") paintLive().catch(() => {});
});

const CALL_ICON = {
  voice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="7" width="12" height="10" rx="2"/><path d="M15 11l6-3v8l-6-3z"/></svg>',
};
function callBtns() {
  return `<button type="button" class="wt-call" data-call="voice" aria-label="Voice call">${CALL_ICON.voice}</button><button type="button" class="wt-call" data-call="video" aria-label="Video call">${CALL_ICON.video}</button>`;
}
function bindCallBtns(root) {
  for (const b of root.querySelectorAll("[data-call]")) b.onclick = () => startCall(b.dataset.call === "video");
}
async function startCall(video) {
  let peers = [];
  let title = "";
  let gid = "";
  if (curGid) {
    const g = stateCache && stateCache.groups && stateCache.groups[curGid];
    const me = kernel.id.pubHex;
    peers = ((g && g.members) || []).map(normMember).filter((m) => m.pub && m.pub !== me && !isBlocked(m.pub))
      .map((m) => Object.assign({}, m, { name: displayNameSync(m.pub, m.tid || m.traceid) }));
    title = g ? g.name : "Group";
    gid = curGid;
    const inv = (await kernel.call("media.invites").catch(() => [])).find((x) => x.gid === gid);
    if (inv) return kernel.call("media.join", { room: inv.room, video }).catch((e) => alert(String((e && e.message) || e)));
  } else if (cur) {
    peers = [{ pub: cur.pub, tid: cur.traceid || "", name: displayNameSync(cur.pub, cur.traceid) }];
  }
  if (!peers.length) return alert(zhLabel("No one to call yet.", "還沒有可以通話的人。", "还没有可以通话的人。"));
  await kernel.call("media.call", { peers, video, title, gid }).catch((e) => alert(String((e && e.message) || e)));
}

async function paintTopic() {
  const main = $("wt-main");
  const view = tpView();
  const dir = tp.dir;
  // Prefetch before swapping the shell — avoids empty flash when diving/rising layers.
  if (!view.loaded) await tpFetch(view);
  await tpEnsureFocus(view);
  if (mainTab !== "topic" || screen !== "list") return;
  const warm = $("tp-wrap");
  if (warm) warm.classList.add("hold");
  main.innerHTML = `<div class="tp-wrap"><div class="tp-ceil" id="tp-ceil"></div>
    <div class="tp-newbar" id="tp-newbar"></div><div class="tp-feed${dir ? " in-" + dir : ""}" id="tp-feed" tabindex="0"></div></div>`;
  tp.dir = "";
  tpListen();
  tpPaintCeil();
  if (!$("tp-feed")) return;
  tpPaintFeed(view);
}
async function tpFetch(view, more) {
  if (view.loading || (more && view.next == null)) return [];
  view.loading = true;
  let r;
  // A place scope reads wider pages: most of the square is placeless and falls out here.
  const wide = view.place ? 100 : 0;
  if (view.live) r = more ? { items: [], next: null } : await kernel.call("topic.scan", { scope: tp.scope, sort: tp.sort, limit: wide || 60 }).catch(() => ({ items: [] }));
  else r = await kernel.call("topic.list", { path: view.at, scope: tp.scope, sort: tp.sort, limit: wide || 30, after: more ? view.next : undefined }).catch(() => ({ items: [], next: null }));
  view.loading = false;
  view.loaded = true;
  const have = new Set(view.items.map((c) => tpK(c.path)));
  const add = (r.items || []).filter((c) => !have.has(tpK(c.path)) && tpInPlace(view.place, c));
  view.items = more ? view.items.concat(add) : add;
  view.next = r.next == null ? null : r.next;
  view.total = r.total == null || view.place ? view.items.length : r.total;
  for (const c of add) tpRemember(c);
  return add;
}
/** The card I came back to (or warped to) must be in the feed even if ranking left it out. */
async function tpEnsureFocus(view) {
  const key = view.focus;
  if (!key || tpItem(view, key)) return;
  const segs = tpSegs(key);
  const c = segs.length >= 3 ? await kernel.call("topic.get", { path: segs }).catch(() => null) : null;
  if (c) { view.items.unshift(c); tpRemember(c); }
}
function tpTopHtml(view) {
  const what = view.place ? (view.live ? "Now" : view.total + " topics") + " · 📍 " + LT.Place.text(view.place)
    : view.live ? "Now across the square" : view.at.length === 1 ? view.total + " topics"
    : view.total + (view.at.length === 2 ? " post" : " repl") + (view.at.length === 2 ? (view.total === 1 ? "" : "s") : view.total === 1 ? "y" : "ies") + " · " + TL.layer + " " + (view.at.length - 1);
  return `<div class="tp-sum">${esc(what)} · ${esc(tpLabel(TP_SORTS, tp.sort))}</div>`;
}
function tpLabel(list, k) { return (list.find(([x]) => x === k) || list[0])[1]; }
function tpCardFor(view, c) { return tpCardHtml(c, { where: view.live || c.path.length - 1 !== view.at.length ? (c.where && c.where.title) || c.path[1] : "" }); }
function tpPaintFeed(view) {
  const feed = $("tp-feed");
  if (!feed) return;
  const empty = !view.items.length && view.at.length === 1 && view.place
    ? `<div class="tp-empty">${esc(zhLabel("Nothing with a place in " + LT.Place.text(view.place) + " yet — widen the place, or post one here.", "「" + LT.Place.text(view.place) + "」暫時未有帶地點的內容 — 擴大範圍，或在此發一則。", "「" + LT.Place.text(view.place) + "」暂时未有带地点的内容 — 扩大范围，或在此发一则。"))}</div>`
    : !view.items.length && view.at.length === 1 && tp.scope !== "all"
    ? `<div class="tp-empty">${tp.scope === "mine" ? "You have not posted yet." : "Quiet here — widen to Everyone."}</div>` : "";
  const slot = view.at.length === 1 || !view.items.length
    ? `<button type="button" class="tp-top-slot" data-top><span class="tp-mm ${view.at.length === 1 ? "topic" : "deeper"}"><i class="a"></i><i class="g"></i></span>${esc(view.at.length === 1 ? zhLabel("New topic", "開新話題", "开新话题") : zhLabel("Be the first here", "成為第一則", "成为第一则"))}</button>`
    : "";
  feed.innerHTML = `<div class="tp-pad top" id="tp-top">${tpTopHtml(view)}</div>
    <div class="tp-list" id="tp-list">${slot}${view.items.map((c) => tpCardFor(view, c)).join("")}</div>${empty}
    <div class="tp-pad bot" id="tp-bot"><div class="tp-sum" id="tp-end">${view.next != null ? "…" : view.items.length ? "· end of this layer ·" : ""}</div></div>`;
  tpPads(feed);
  for (const el of feed.querySelectorAll("#tp-list > .tp-card")) tpBindFeedCard(el, view);
  tpBindTop(view);
  if (!feed.dataset.bound) { feed.dataset.bound = "1"; tpBindFeed(feed); }
  const target = (view.focus && feed.querySelector(`.tp-card[data-k="${CSS.escape(view.focus)}"]`)) || null;
  if (view.top != null && !view.recenter) feed.scrollTop = view.top;
  else tpCenter(target || feed.querySelector("#tp-list > .tp-card"), false);
  view.recenter = false;
  tpFocusScan(view);
  const top = feed.querySelector("[data-top]");
  if (top) top.onclick = () => { top.remove(); tpComposeTop(view, null); };
  if (tp.pending && tp.pending.at === tpK(view.at)) {
    const p = tp.pending;
    tp.pending = null;
    const s = feed.querySelector("[data-top]");
    if (s) s.remove();
    tpComposeTop(view, p.focus);
  }
}
/** Re-read one card now (after my own tap) instead of waiting for the change stream. */
function tpRefreshNow(key) {
  tp.queue.touch.add(key);
  clearTimeout(tp.patchT);
  tpApply();
}
function tpBindFeedCard(el, view) {
  const c = tpItem(view, el.dataset.k);
  tpBindCard(el, c, () => tpRefreshNow(el.dataset.k));
  const dive = el.querySelector("[data-dive]");
  if (dive) dive.onclick = (e) => { e.stopPropagation(); tpDive(c); };
  const who = el.querySelector("[data-who]");
  if (who && c && c.author) who.onclick = (e) => { if (el.classList.contains("on")) { e.stopPropagation(); tpOpenPerson(c.author); } };
  for (const b of el.querySelectorAll("[data-ans]")) b.onclick = (e) => { e.stopPropagation(); tpAnswer(c, b.dataset.ans, el); };
}

// ---- answering in place ---------------------------------------------------------------------
// Alongside: the composer opens in the slot under the card and the post is put there.
// Under it: we step into the card's layer and the composer opens at its top — where it lands.
function tpAnswer(c, way, el) {
  if (!c) return;
  const view = tpView();
  if (way === "deeper") {
    tp.pending = { at: tpK(c.path), focus: c };
    tpDive(c);
    return;
  }
  for (const old of container.querySelectorAll(".tp-host")) old.remove();
  for (const a of container.querySelectorAll(".tp-card.answering")) a.classList.remove("answering");
  const host = document.createElement("div");
  host.className = "tp-host";
  el.after(host);
  el.classList.add("answering");
  const done = () => el.classList.remove("answering");
  const opts = c.kind === "subject" ? { way: "topic", inline: host, onClose: done } : { way: "along", focus: c, inline: host, onClose: done };
  tpCompose(opts, (made) => {
    done();
    if (c.kind === "subject") { tpWarp(made.path); return; }
    const i = view.items.findIndex((x) => tpK(x.path) === tpK(c.path));
    if (!view.items.some((x) => tpK(x.path) === tpK(made.path))) view.items.splice(i < 0 ? 0 : i + 1, 0, made);
    view.total++;
    view.newKeys.delete(tpK(made.path));
    view.focus = tpK(made.path);
    view.recenter = true;
    tpPaintFeed(view);
    const nel = $("tp-feed") && $("tp-feed").querySelector(`.tp-card[data-k="${CSS.escape(tpK(made.path))}"]`);
    if (nel) nel.classList.add("fresh");
  });
  requestAnimationFrame(() => host.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}
/** The first post of a layer (or a new topic) is written at the top, where it will show. */
function tpComposeTop(view, focus) {
  const list = $("tp-list");
  if (!list) return;
  for (const old of container.querySelectorAll(".tp-host")) old.remove();
  const host = document.createElement("div");
  host.className = "tp-host top" + (focus && view.at.length > 1 ? " deep" : "");
  list.prepend(host);
  const opts = view.at.length === 1
    ? { way: "topic", inline: host }
    : focus ? { way: "deeper", focus, inline: host } : { way: "along", at: view.at, inline: host };
  tpCompose(opts, (made) => {
    if (view.at.length === 1) { tpWarp(made.path); return; }
    if (!view.items.some((x) => tpK(x.path) === tpK(made.path))) view.items.unshift(made);
    view.total++;
    view.focus = tpK(made.path);
    view.recenter = true;
    tpPaintFeed(view);
    const nel = $("tp-feed") && $("tp-feed").querySelector(`.tp-card[data-k="${CSS.escape(tpK(made.path))}"]`);
    if (nel) nel.classList.add("fresh");
  });
  const feed = $("tp-feed");
  if (feed) feed.scrollTop = Math.max(0, host.offsetTop - 12);
}
/** Arrivals float under the roof — the feed itself never jumps to show them. */
function tpBindTop(view) {
  const bar = $("tp-newbar");
  const ceil = $("tp-ceil");
  if (!bar) return;
  const n = view.newKeys.size;
  bar.style.top = ((ceil ? ceil.offsetHeight : 0) + 10) + "px";
  bar.innerHTML = n ? `<button type="button" class="tp-pill" data-fresh>↑ ${n} new</button>` : "";
  const b = bar.querySelector("[data-fresh]");
  if (!b) return;
  b.onclick = () => {
    const feed = $("tp-feed");
    const first = [...feed.querySelectorAll("#tp-list > .tp-card")].find((el) => view.newKeys.has(el.dataset.k));
    tpCenter(first || feed.querySelector("#tp-list > .tp-card"), true);
  };
}
/** Room above the first card and below the last so either can sit in the middle. */
function tpPads(feed) {
  const cards = feed.querySelectorAll("#tp-list > .tp-card");
  const H = feed.clientHeight;
  const pad = (el) => Math.max(48, Math.round(H / 2 - (el ? el.offsetHeight : 120) / 2 - 6));
  const top = $("tp-top"), bot = $("tp-bot");
  if (top) top.style.height = pad(cards[0]) + "px";
  if (bot) bot.style.height = pad(cards[cards.length - 1]) + "px";
}
function tpCenter(el, smooth) {
  const feed = $("tp-feed");
  if (!feed) return;
  if (!el) { feed.scrollTop = 0; return; }
  const top = el.offsetTop - (feed.clientHeight - el.offsetHeight) / 2;
  if (smooth) feed.scrollTo({ top, behavior: "smooth" }); else feed.scrollTop = top;
}
/** The card whose middle is nearest the screen's middle is the focus. */
function tpFocusScan(view) {
  const feed = $("tp-feed");
  if (!feed) return;
  const H = feed.clientHeight;
  const mid = feed.scrollTop + H / 2;
  const els = feed.querySelectorAll("#tp-list > .tp-card");
  let best = null, bd = Infinity;
  const far = [];
  for (const el of els) {
    const top = el.offsetTop, h = el.offsetHeight;
    if (top + h < feed.scrollTop - H || top > feed.scrollTop + 2 * H) continue;
    const d = Math.abs(top + h / 2 - mid);
    far.push([el, Math.min(1, d / H)]);
    if (d < bd) { bd = d; best = el; }
  }
  for (const [el, f] of far) el.style.setProperty("--far", f.toFixed(2));
  const key = best ? best.dataset.k : "";
  const prev = feed.querySelector("#tp-list > .tp-card.on");
  if (prev && prev !== best) prev.classList.remove("on");
  if (!best) return;
  best.classList.add("on");
  if (view.focus === key && prev === best) return;
  view.focus = key;
  if (view.newKeys.delete(key)) tpBindTop(view);
  const c = tpItem(view, key);
  if (c && c.kind !== "subject") tpUpgrade(best, c);
}
function tpBindFeed(feed) {
  const cur = () => tpView();
  let raf = 0;
  let lastH = feed.clientHeight;
  if (window.ResizeObserver) new ResizeObserver(() => {
    if (!feed.isConnected || feed.clientHeight === lastH) return;
    lastH = feed.clientHeight;
    tpPads(feed);
    tpCenter(feed.querySelector("#tp-list > .tp-card.on"), false);
  }).observe(feed);
  feed.addEventListener("scroll", () => {
    if (raf) return;
    raf = requestAnimationFrame(async () => {
      raf = 0;
      const view = cur();
      tpFocusScan(view);
      view.top = feed.scrollTop;
      if (feed.scrollTop < feed.clientHeight || feed.scrollTop + 2 * feed.clientHeight > feed.scrollHeight) tpPads(feed);
      if (view.next != null && !view.loading && feed.scrollTop + feed.clientHeight > feed.scrollHeight - 900) {
        const add = await tpFetch(view, true);
        const list = $("tp-list");
        if (!list || cur() !== view) return;
        list.insertAdjacentHTML("beforeend", add.map((c) => tpCardFor(view, c)).join(""));
        for (const c of add) { const el = list.querySelector(`.tp-card[data-k="${CSS.escape(tpK(c.path))}"]`); if (el) tpBindFeedCard(el, view); }
        const end = $("tp-end");
        if (end) end.textContent = view.next != null ? "…" : "· end of this layer ·";
        tpPads(feed);
      }
    });
  }, { passive: true });
  let g = null;
  let hold = null; // press-and-hold on the focus: drag down = alongside, drag right = under it
  const dropHold = () => {
    if (!hold) return;
    clearTimeout(hold.t);
    if (hold.slot) hold.slot.remove();
    if (hold.card) { hold.card.classList.remove("grab"); hold.card.style.translate = ""; }
    hold = null;
  };
  feed.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    if (e.target.closest("button,a,input,select,textarea,.lt-map,video")) return;
    const card = e.target.closest("#tp-list > .tp-card");
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, card, h: false, dx: 0 };
    if (card && card.classList.contains("on")) {
      hold = { id: e.pointerId, card, x: e.clientX, y: e.clientY, on: false, way: "along", t: 0, slot: null };
      hold.t = setTimeout(() => {
        if (!hold || hold.card !== card) return;
        hold.on = true;
        g = null;
        card.classList.add("grab");
        try { feed.setPointerCapture(e.pointerId); } catch {}
        if (navigator.vibrate) { try { navigator.vibrate(8); } catch {} }
        const slot = document.createElement("div");
        slot.className = "tp-ghost-slot along";
        card.after(slot);
        hold.slot = slot;
      }, 380);
    }
  });
  feed.addEventListener("pointermove", (e) => {
    if (hold && hold.id === e.pointerId) {
      const dx = e.clientX - hold.x, dy = e.clientY - hold.y;
      if (!hold.on) {
        if (Math.hypot(dx, dy) > 9) { clearTimeout(hold.t); hold = null; }
      } else {
        e.preventDefault();
        const c = tpItem(cur(), hold.card.dataset.k);
        const canDeep = !!c;
        hold.way = canDeep && dx > 36 && dx > Math.abs(dy) * 0.7 ? "deeper" : "along";
        hold.moved = hold.moved || Math.hypot(dx, dy) > 14;
        hold.slot.className = "tp-ghost-slot " + hold.way;
        hold.card.style.translate = `${Math.round(Math.max(-8, Math.min(28, dx * 0.25)))}px ${Math.round(Math.max(-6, Math.min(18, dy * 0.2)))}px`;
        return;
      }
    }
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.h) {
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.6) { g.h = true; if (hold) { clearTimeout(hold.t); hold = null; } }
      else { if (Math.abs(dy) > 12) g = null; return; }
    }
    g.dx = dx;
    const t = (dx < 0 && g.card) || $("tp-list");
    if (t) { t.style.transition = "none"; t.style.translate = `${Math.round(dx * 0.55)}px 0`; }
  });
  const end = (e) => {
    if (hold && hold.id === e.pointerId) {
      const hh = hold;
      if (hh.on) {
        const c = tpItem(cur(), hh.card.dataset.k);
        const way = hh.way;
        const moved = hh.moved;
        dropHold();
        if (!c || !moved) return;
        feed.dataset.swiped = "1";
        setTimeout(() => { delete feed.dataset.swiped; }, 400);
        tpAnswer(c, way, hh.card);
        return;
      }
      clearTimeout(hh.t);
      hold = null;
    }
    if (!g || g.id !== e.pointerId) return;
    const gg = g;
    g = null;
    if (!gg.h) return;
    for (const t of [gg.card, $("tp-list")]) if (t) { t.style.transition = "translate .2s"; t.style.translate = ""; }
    feed.dataset.swiped = "1";
    setTimeout(() => { delete feed.dataset.swiped; }, 60);
    const view = cur();
    if (gg.dx < -70 && gg.card) tpDive(tpItem(view, gg.card.dataset.k));
    else if (gg.dx > 70) tpRise();
  };
  feed.addEventListener("pointerup", end);
  feed.addEventListener("pointercancel", () => { dropHold(); if (g) { for (const t of [g.card, $("tp-list")]) if (t) t.style.translate = ""; } g = null; });
  // Desktop: right-click a card for the same choices; two-finger sideways swipe walks layers.
  feed.addEventListener("contextmenu", (e) => {
    if (feed.dataset.swiped) { e.preventDefault(); return; }
    const el = e.target.closest("#tp-list > .tp-card");
    if (!el || e.target.closest("a,input,textarea")) return;
    const c = tpItem(cur(), el.dataset.k);
    if (!c) return;
    e.preventDefault();
    if (!el.classList.contains("on")) tpCenter(el, true);
    tpCardMenu(c, e.clientX, e.clientY);
  });
  let wx = 0, wAt = 0, wLock = 0;
  feed.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.4) { wx = 0; return; }
    e.preventDefault();
    const now = Date.now();
    if (now < wLock) return;
    if (now - wAt > 220) wx = 0;
    wAt = now;
    wx += e.deltaX;
    if (Math.abs(wx) < 90) return;
    wLock = now + 700;
    const dir = wx;
    wx = 0;
    const view = cur();
    if (dir > 0) { const c = tpItem(view, view.focus); if (c) tpDive(c); }
    else tpRise();
  }, { passive: false });
  feed.addEventListener("click", (e) => {
    if (feed.dataset.swiped || e.target.closest("button,a,input,[data-warp],.lt-map")) return;
    const el = e.target.closest("#tp-list > .tp-card");
    if (!el) return;
    const view = cur();
    const c = tpItem(view, el.dataset.k);
    if (!c) return;
    if (!el.classList.contains("on")) return tpCenter(el, true);
    if (c.kind === "subject") tpDive(c); else tpOpenRoom(c.path);
  });
  feed.addEventListener("keydown", (e) => {
    const view = cur();
    const els = [...feed.querySelectorAll("#tp-list > .tp-card")];
    const at = els.findIndex((x) => x.classList.contains("on"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); tpCenter(els[Math.max(0, Math.min(els.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))], true); }
    else if (e.key === "ArrowRight") { e.preventDefault(); const c = tpItem(view, view.focus); if (c) tpDive(c); }
    else if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); tpRise(); }
    else if (e.key === "Enter") { const c = tpItem(view, view.focus); if (c) { if (c.kind === "subject") tpDive(c); else tpOpenRoom(c.path); } }
  });
}
function tpDive(c) {
  if (!c || !c.path) return;
  const v = tpView();
  v.focus = tpK(c.path);
  tpRemember(c);
  tp.at = c.path.slice();
  tp.dir = "r";
  paintTopic();
}
function tpRise(to) {
  if (tp.at.length === 1) return;
  const from = tp.at.slice();
  tp.at = to ? to.slice() : from.slice(0, -1);
  const v = tpView();
  v.focus = tpK(from.slice(0, tp.at.length + 1));
  v.recenter = true;
  tp.dir = "l";
  paintTopic();
}
/** Go to where a post (or subject) lives: among its siblings, in focus. */
function tpWarp(path) {
  const segs = (path || []).filter(Boolean);
  if (segs[0] !== "topic" || segs.length < 2) return;
  if (segs.length === 2) tp.at = segs.slice();
  else {
    tp.at = segs.slice(0, -1);
    const v = tpView();
    v.focus = tpK(segs);
    v.recenter = true;
  }
  tp.dir = "r";
  mainTab = "topic";
  screen = "list";
  paintAll();
}

function tpPaintCeil() {
  const el = $("tp-ceil");
  if (!el) return;
  const filter = `<button type="button" class="tp-filter" data-filter>${esc(tpLabel(TP_SCOPES, tp.scope))} · ${esc(tpLabel(TP_SORTS, tp.sort))} ▾</button>`;
  if (tp.at.length === 1) {
    el.innerHTML = `<div class="tp-ceil-root"><div class="tp-lens">${[["live", "✦ " + TL.live], ["topics", "☰ " + TL.topics]].map(([k, l]) =>
      `<button type="button" data-lens="${k}" class="${tp.lens === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>${filter}</div>`;
    for (const b of el.querySelectorAll("[data-lens]")) b.onclick = () => { if (tp.lens !== b.dataset.lens) { tp.lens = b.dataset.lens; paintTopic(); } };
  } else {
    const key = tpK(tp.at);
    const lab = tp.labels.get(key) || (tp.at.length === 2 ? { kind: "subject", title: tp.at[1], text: "" } : null);
    const layer = tp.at.length - 1;
    const edges = Math.min(3, layer - 1);
    const K = lab && lab.kind !== "subject" ? TPK[lab.kind] || TPK.note : null;
    el.innerHTML = `<div class="tp-roof k-${esc((lab && lab.kind) || "note")}" data-rise style="--edges:${edges}">
      ${Array.from({ length: edges }, (_, i) => `<i class="tp-edge" style="--n:${i + 1}"></i>`).join("")}
      <span class="tp-up">‹</span><span class="tp-glyph">${esc(K ? K.glyph : "✦")}</span>
      <div class="tp-roof-t"><b>${esc(lab ? (lab.kind === "subject" ? lab.title : lab.title || "") : "…")}</b><span>${esc(lab ? (lab.kind === "subject" ? zhLabel("Topic", "話題", "话题") : lab.text) : "")}</span></div>
      <button type="button" class="tp-depth" data-trail><b>${layer}</b><small>${esc(TL.layer)}</small></button>
      <button type="button" class="tp-filter" data-filter aria-label="Filter">▾</button></div>`;
    el.querySelector("[data-rise]").onclick = (e) => { if (!e.target.closest("button")) tpRise(); };
    el.querySelector("[data-trail]").onclick = () => tpOpenTrail();
    if (!lab && tp.at.length >= 3) {
      kernel.call("topic.get", { path: tp.at }).then((c) => { if (c && tpK(tp.at) === key) { tpRemember(c); tpPaintCeil(); } }).catch(() => {});
    }
  }
  el.querySelector("[data-filter]").onclick = () => tpOpenFilter();
}
function tpSheet(title, inner) {
  const sheet = document.createElement("div");
  sheet.className = "tp-sheet";
  sheet.innerHTML = `<div class="tp-sheet-in"><div class="tp-sheet-hd"><button type="button" data-x>Close</button><b>${esc(title)}</b><span style="width:56px"></span></div>${inner}</div>`;
  sheet.onclick = (e) => { if (e.target === sheet) sheet.remove(); };
  sheet.querySelector("[data-x]").onclick = () => sheet.remove();
  container.querySelector(".wt").appendChild(sheet);
  return sheet;
}
function tpOpenFilter() {
  const seg = (name, list, on) => `<div class="tp-lbl">${name}</div><div class="tp-seg">${list.map(([k, l]) => `<button type="button" data-${name.toLowerCase()}="${k}" class="${on === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
  const sheet = tpSheet("Whose · Order", seg("Whose", TP_SCOPES, tp.scope) + seg("Order", TP_SORTS, tp.sort)
    + `<div class="tp-lbl">Mine</div><div class="tp-seg"><button type="button" data-aud>👁 Who sees my topics</button></div>`);
  for (const b of sheet.querySelectorAll("[data-whose]")) b.onclick = () => { tp.scope = b.dataset.whose; sheet.remove(); paintTopic(); };
  for (const b of sheet.querySelectorAll("[data-order]")) b.onclick = () => { tp.sort = b.dataset.order; sheet.remove(); paintTopic(); };
  sheet.querySelector("[data-aud]").onclick = async () => {
    sheet.remove();
    const cur = await kernel.call("topic.audience").catch(() => ({ public: false }));
    const pick = await LT.ui.choice("Who sees your topics? Now: " + (cur.public ? "anyone who asks" : "friends"), [
      { id: "friends", label: "Friends only" }, { id: "public", label: "Public — anyone can read (you never dial out to them)" },
    ]);
    if (pick == null) return;
    await kernel.call("topic.setAudience", { public: pick === "public" || pick === 1 }).catch((e) => alert(String(e.message || e)));
    try { await offerTopicBodies(); } catch (e) { alert(String(e.message || e)); }
  };
}
/** The whole way down from the square to here; any step is one tap. */
async function tpOpenTrail() {
  const at = tp.at.slice();
  const sheet = tpSheet(TL.layer + " " + (at.length - 1), `<div class="tp-pick-l" data-list><button type="button" disabled>…</button></div>`);
  const tr = await kernel.call("topic.trail", { path: at, limit: 80 }).catch(() => ({ posts: [], depth: at.length - 2 }));
  const rows = [[["topic"], "⌂ " + zhLabel("The square", "廣場", "广场")], [["topic", at[1]], "✦ " + ((tp.labels.get(tpK(["topic", at[1]])) || {}).title || at[1])]];
  const skipped = Math.max(0, at.length - 3 - (tr.posts || []).length);
  if (skipped) rows.push([null, `⋯ ${skipped} ${TL.layer.toLowerCase()}s`]);
  for (const g of tr.posts || []) rows.push([g.path, `${(TPK[g.kind] || TPK.note).glyph} ${tpName(g.author)} · ${tpExcerpt(g, 50)}`]);
  if (at.length >= 3) {
    const me = tp.labels.get(tpK(at));
    rows.push([at, `${(TPK[(me && me.kind) || "note"] || TPK.note).glyph} ${me ? me.title + " · " + me.text : "here"}`]);
  }
  const box = sheet.querySelector("[data-list]");
  if (!box) return;
  box.innerHTML = rows.map(([p, l], i) => `<button type="button" data-i="${i}"${p ? "" : " disabled"} class="${p && tpK(p) === tpK(at) ? "on" : ""}" style="padding-left:${12 + Math.min(i, 8) * 6}px">${esc(l)}</button>`).join("");
  for (const b of box.querySelectorAll("[data-i]")) b.onclick = () => {
    const p = rows[+b.dataset.i][0];
    sheet.remove();
    if (!p || tpK(p) === tpK(at)) return;
    tpRise(p);
  };
}

// ---- live: the engine's change stream, folded in without moving the camera ---------------------
function tpListen() {
  if (tp.off) return;
  tp.off = kernel.on("topic", (ev) => {
    for (const ch of (ev && ev.changes) || []) {
      const key = tpK(ch.path || []);
      if (ch.t === "post") tp.queue.posts.add(key);
      else if (ch.t === "gone") tp.queue.gone.add(key);
      else tp.queue.touch.add(key);
    }
    clearTimeout(tp.patchT);
    tp.patchT = setTimeout(tpApply, 250);
  });
}
async function tpApply() {
  if (!container.isConnected) return;
  const q = tp.queue;
  tp.queue = { posts: new Set(), touch: new Set(), gone: new Set() };
  const shown = new Set();
  for (const v of tp.views.values()) for (const c of v.items) shown.add(tpK(c.path));
  if (tp.room) for (const k of tpRoomKeys(tp.room)) shown.add(k);
  const refresh = new Set();
  const pulse = new Set();
  for (const key of [...q.touch]) if (shown.has(key)) refresh.add(key);
  for (const key of [...q.posts, ...q.gone]) {
    const segs = tpSegs(key);
    for (let i = 2; i < segs.length; i++) {
      const anc = tpK(segs.slice(0, i));
      if (shown.has(anc)) { refresh.add(anc); pulse.add(anc); }
    }
  }
  const arrivals = [];
  for (const key of q.posts) {
    const parent = tpK(tpSegs(key).slice(0, -1));
    const wanted = [...tp.views.values()].some((v) => v.loaded && (v.live || tpK(v.at) === parent) && !tpItem(v, key))
      || (tp.room && tp.room.groups.has(parent));
    if (wanted) arrivals.push(key);
  }
  const ask = [...new Set([...refresh, ...arrivals])].filter((k) => tpSegs(k).length >= 3);
  const got = ask.length ? await kernel.call("topic.many", { paths: ask.map(tpSegs) }).catch(() => []) : [];
  const byKey = new Map(got.map((c) => [tpK(c.path), c]));
  for (const c of got) tpRemember(c);
  for (const v of tp.views.values()) {
    v.items = v.items.filter((c) => !q.gone.has(tpK(c.path))).map((c) => byKey.get(tpK(c.path)) && refresh.has(tpK(c.path)) ? Object.assign(byKey.get(tpK(c.path)), { where: c.where }) : c);
    if (!v.loaded) continue;
    const fresh = arrivals.filter((k) => (v.live || tpK(v.at) === tpK(tpSegs(k).slice(0, -1))) && byKey.has(k) && !tpItem(v, k));
    if (!fresh.length) continue;
    const add = fresh.map((k) => byKey.get(k)).filter((c) => (tp.scope !== "mine" || c.author.pub === kernel.id.pubHex) && tpInPlace(v.place, c));
    for (const c of add) { if (v.live) c.where = { seg: c.path[1], title: (tp.labels.get(tpK(c.path.slice(0, 2))) || {}).title || c.path[1] }; v.newKeys.add(tpK(c.path)); }
    v.items = add.concat(v.items);
    v.total += add.length;
    if (v.live && v.items.length > 160) v.items.length = 160;
  }
  if (mainTab !== "topic") return;
  if (screen === "list") tpPatchFeed(refresh, q.gone, pulse);
  else if (screen === "troom" && tp.room) tpRoomApply(tp.room, byKey, refresh, arrivals, q.gone);
}
/** Keep the focused card where it is on screen while things change around it. */
function tpAnchored(scroller, sel, mutate) {
  const top = scroller.getBoundingClientRect().top;
  const ref = sel.split("|").map((s) => scroller.querySelector(s)).find(Boolean)
    || [...scroller.querySelectorAll(".tp-row,.tp-room-root")].find((el) => el.getBoundingClientRect().bottom > top);
  const before = ref ? ref.getBoundingClientRect().top : 0;
  mutate();
  if (ref && ref.isConnected) scroller.scrollTop += ref.getBoundingClientRect().top - before;
}
function tpPatchFeed(refresh, gone, pulse) {
  const feed = $("tp-feed");
  const list = $("tp-list");
  if (!feed || !list) return;
  const view = tpView();
  tpAnchored(feed, "#tp-list > .tp-card.on", () => {
    for (const key of gone) { const el = list.querySelector(`.tp-card[data-k="${CSS.escape(key)}"]`); if (el) el.remove(); }
    for (const key of refresh) {
      const el = list.querySelector(`.tp-card[data-k="${CSS.escape(key)}"]`);
      const c = tpItem(view, key);
      if (!el || !c) continue;
      const on = el.classList.contains("on");
      el.outerHTML = tpCardFor(view, c);
      const nel = list.querySelector(`.tp-card[data-k="${CSS.escape(key)}"]`);
      if (on) nel.classList.add("on");
      tpBindFeedCard(nel, view);
      if (on && c.kind !== "subject") tpUpgrade(nel, c);
      if (pulse.has(key)) { const d = nel.querySelector(".tp-deep"); if (d) d.classList.add("pulse"); }
    }
    const inDom = new Set([...list.querySelectorAll(":scope > .tp-card")].map((el) => el.dataset.k));
    const add = view.items.filter((c) => !inDom.has(tpK(c.path)) && view.newKeys.has(tpK(c.path)));
    if (add.length) {
      list.insertAdjacentHTML("afterbegin", add.map((c) => tpCardFor(view, c)).join(""));
      for (const c of add) { const el = list.querySelector(`.tp-card[data-k="${CSS.escape(tpK(c.path))}"]`); if (el) { el.classList.add("fresh"); tpBindFeedCard(el, view); } }
    }
    const top = $("tp-top");
    if (top) top.innerHTML = tpTopHtml(view);
    tpPads(feed);
  });
  tpBindTop(view);
  if (!list.querySelector(".tp-card.on")) tpFocusScan(view);
}

// ---- composer --------------------------------------------------------------------------------
// One composer for every layer. You add elements (media, link, place, voice, poll, event…) and
// the canvas shows them in the order the card will: media › link › map › voice › words › the
// rest. The kind is read off what you added — nobody picks "Photo" before choosing a photo.
// Where it lands is shown, not named: the focus card on top, the slot below it (alongside, a
// rival take) or tucked under it to the right (built on it). Tap or drag between the two.
const TP_INLINE_SOFT = 800;
const TP_VIDEO_MAX = 64 * 1024 * 1024;
const TP_FILE_MAX = 8 * 1024 * 1024;
const TP_TOOLS = [
  ["media", "◫"], ["link", "⛓"], ["place", "⌖"], ["voice", "◉"],
  ["poll", "▤"], ["event", "◷"], ["question", "?"], ["portal", "◎"], ["file", "▣"],
];
function tpToolName(k) {
  return {
    media: zhLabel("Photo", "相片", "照片"), link: zhLabel("Link", "連結", "链接"), place: zhLabel("Place", "地點", "地点"),
    voice: zhLabel("Hold", "按住說", "按住说"), poll: zhLabel("Poll", "投票", "投票"), event: zhLabel("Event", "活動", "活动"),
    question: zhLabel("Ask", "提問", "提问"), portal: zhLabel("Portal", "傳送門", "传送门"), file: zhLabel("File", "檔案", "文件"),
  }[k] || k;
}
/** First frame + size of a video, as a small inline preview. */
async function tpVideoThumb(file) {
  try {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "metadata"; v.src = url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(res, 4000); });
    try { v.currentTime = Math.min(0.5, (v.duration || 1) / 3); await new Promise((r) => { v.onseeked = r; setTimeout(r, 1500); }); } catch {}
    const s = Math.min(1, 220 / Math.max(v.videoWidth || 1, v.videoHeight || 1));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round((v.videoWidth || 160) * s));
    cv.height = Math.max(1, Math.round((v.videoHeight || 90) * s));
    cv.getContext("2d").drawImage(v, 0, 0, cv.width, cv.height);
    const thumb = cv.toDataURL("image/jpeg", 0.55);
    URL.revokeObjectURL(url);
    return { thumb: thumb.length <= 24000 ? thumb : undefined, w: v.videoWidth || 0, h: v.videoHeight || 0, dur: v.duration || 0 };
  } catch { return {}; }
}
async function tpMediaItem(file) {
  const type = file.type || "";
  if (type.startsWith("video/")) {
    if (file.size > TP_VIDEO_MAX) throw new Error("Videos up to " + Math.round(TP_VIDEO_MAX / 1048576) + " MB");
    return Object.assign({ mime: type, bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }, await tpVideoThumb(file));
  }
  if (type.startsWith("image/")) {
    const bytes = await tpShrink(file);
    return Object.assign({ mime: bytes.length === file.size ? type : "image/jpeg", bytes, name: file.name }, await tpThumb(file));
  }
  if (file.size > TP_FILE_MAX) throw new Error("Files up to " + Math.round(TP_FILE_MAX / 1048576) + " MB");
  return { mime: type || "application/octet-stream", bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
}

function tpCompose(opts, after) {
  const o = opts || {};
  const f = o.focus || null;
  const post = !!(f && f.kind !== "subject");
  const st = { way: o.way || "along", on: new Set(), options: ["", ""], meta: null, metaFor: "", busy: false };
  if (st.way === "along" && f && !post) st.way = "topic";
  if (st.way === "along" && !f && !o.at) st.way = "topic";
  const preset = { link: "link", place: "place", poll: "poll", event: "event", question: "question", portal: "portal" };
  if (preset[o.kind]) st.on.add(preset[o.kind]);
  const att = [];
  const keep = { subject: o.subject || "", text: "" };
  let picker = null;
  const inline = o.inline || null;
  const sheet = document.createElement("div");
  sheet.className = inline ? "tp-inline" : "tp-sheet";
  const dest = () => {
    if (st.way === "topic") return { subject: true };
    if (st.way === "deeper") return { parent: f.path };
    if (post) return { parent: f.path.slice(0, -1), follows: f.seg };
    return { parent: o.at };
  };
  // Inline, the composer already sits where the post will land; it only says so in a line.
  const inlineHd = () => {
    const mm = st.way === "topic" ? "topic" : st.way === "deeper" ? "deeper" : "along";
    const what = st.way === "topic" ? zhLabel("New topic", "開新話題", "开新话题")
      : st.way === "deeper" ? TL.deeper : f ? TL.along : zhLabel("First here", "此層第一則", "此层第一则");
    const who = post ? `${tpAvatar(f.author)}<small>${esc(tpExcerpt(f, 40))}</small>` : f ? `<small>✦ ${esc(f.title || "")}</small>` : "";
    return `<span class="tp-inline-hd"><span class="tp-mm ${mm}"><i class="a"></i><i class="g"></i></span>${esc(what)}${who}</span>`;
  };
  const has = (pre) => att.some((a) => a.mime.startsWith(pre));
  const kindNow = () => {
    if (o.echo) return "echo";
    for (const k of ["poll", "event", "question", "portal"]) if (st.on.has(k)) return k;
    if (has("image/") || has("video/")) return "photo";
    if (has("audio/")) return "voice";
    if (st.on.has("place")) return "place";
    if (st.on.has("link") && String(keep.url || "").trim()) return "link";
    if (att.length) return "file";
    return "note";
  };
  const placeHtml = () => {
    if (post && !o.echo) {
      return `<div class="tp-place" data-place>
        <div class="src">${tpAvatar(f.author)}<span class="ex">${esc(tpExcerpt(f, 70))}</span></div>
        <div class="zones"><div class="zone along${st.way === "along" ? " on" : ""}" data-way="along" title="${esc(TL.along)}"></div>
          <div class="zone deeper${st.way === "deeper" ? " on" : ""}" data-way="deeper" title="${esc(TL.deeper)}"></div></div></div>`;
    }
    if (st.way === "topic") {
      return `<input class="tp-subj-in-put" data-k="subject" maxlength="80" placeholder="${esc(zhLabel("Topic", "話題", "话题"))}">`;
    }
    if (st.way === "deeper" && f) return `<div class="tp-place-one"><span class="tp-mm deeper"><i class="a"></i><i class="g"></i></span>✦ ${esc(f.title || "")}</div>`;
    return `<div class="tp-place-one"><span class="tp-mm along"><i class="a"></i><i class="g"></i></span></div>`;
  };
  const canvasHtml = () => {
    const kind = kindNow();
    const vis = att.map((a, i) => [a, i]).filter(([a]) => a.mime.startsWith("image/") || a.mime.startsWith("video/"));
    const n = vis.length;
    const one = vis[0] && vis[0][0];
    const ar = one && one.w && one.h ? Math.max(0.62, Math.min(1.9, one.w / one.h)).toFixed(3) : "1.333";
    const media = n ? `<div class="tp-cv-media n${Math.min(n, 3)}" style="--ar:${ar}">${vis.map(([a, i]) =>
      `<div class="cell">${a.thumb ? `<img alt="" src="${a.thumb}">` : ""}${a.mime.startsWith("video/") ? `<span class="vid">▶ ${Math.max(1, Math.round(a.dur || 0))}″</span>` : ""}<button type="button" data-rm="${i}">✕</button></div>`).join("")}</div>` : "";
    const link = st.on.has("link") ? `<div class="tp-cv-block"><input class="tp-in" data-k="url" type="url" placeholder="https://…" style="margin:0 0 6px"><div data-meta></div></div>` : "";
    const map = st.on.has("place") ? `<div class="tp-cv-block"><div class="tp-map" data-pick></div>
      <input class="tp-in" data-k="plabel" placeholder="${esc(zhLabel("Place name", "地點名稱", "地点名称"))}" style="margin:0"></div>` : "";
    const voices = att.map((a, i) => [a, i]).filter(([a]) => a.mime.startsWith("audio/"));
    const voice = voices.length ? `<div class="tp-cv-voice">${voices.map(([a, i]) => `<span>◉ ${Math.max(1, Math.round(a.dur || 1))}″ <button type="button" data-rm="${i}">✕</button></span>`).join("")}</div>` : "";
    const len = String(keep.text || "").length;
    const text = `<div class="tp-cv-block"><textarea class="tp-cv-text" data-k="text" placeholder="${esc((TPK[kind] || TPK.note).hint)}"${kind === "question" ? ' style="font-size:19px;font-weight:700"' : ""}></textarea>
      <span class="tp-cv-count${len > TP_INLINE_SOFT ? " over" : ""}" data-count>${len > TP_INLINE_SOFT ? len + " · Store" : len > 200 ? len : ""}</span></div>`;
    const poll = st.on.has("poll") ? `<div class="tp-poll">${st.options.map((_, i) => `<input class="tp-in" data-k="opt${i}" placeholder="${i + 1}" style="margin:0">`).join("")}
      ${st.options.length < 6 ? `<button type="button" class="tp-more" style="width:100%;margin:0" data-addopt>＋</button>` : ""}</div>` : "";
    const event = st.on.has("event") ? `<div class="tp-cv-block"><input class="tp-in" data-k="etitle" placeholder="${esc(zhLabel("What", "活動", "活动"))}">
      <input class="tp-in" data-k="eat" type="datetime-local"><input class="tp-in" data-k="eplace" placeholder="${esc(zhLabel("Where", "地點", "地点"))}" style="margin:0"></div>` : "";
    const portal = st.on.has("portal") ? `<input class="tp-in" data-k="ptitle" placeholder="✦ ${esc(zhLabel("Topic it opens onto", "通往的話題", "通往的话题"))}" style="margin:0">` : "";
    const files = att.map((a, i) => [a, i]).filter(([a]) => !/^(image|video|audio)\//.test(a.mime));
    const fileRow = files.length ? `<div class="tp-cv-files">${files.map(([a, i]) => `<button type="button" class="tp-file" data-rm="${i}"><span>${esc(tpFileExt(a))}</span><div style="min-width:0"><b>${esc(a.name || "file")}</b><small>${tpFmtSize(a.bytes.length)} · ✕</small></div></button>`).join("")}</div>` : "";
    const echo = o.echo ? `<div class="tp-echo">${esc((TPK[o.echo.kind] || TPK.note).glyph)} ${esc(tpName(o.echo.author))} · ${esc(tpExcerpt(o.echo, 140))}</div>` : "";
    return `<div class="tp-cv">${media}${link}${map}${voice}${text}${poll}${event}${portal}${fileRow}${echo}</div>`;
  };
  const toolOn = (k) => k === "media" ? has("image/") || has("video/") : k === "voice" ? has("audio/") : k === "file" ? att.some((a) => !/^(image|video|audio)\//.test(a.mime)) : st.on.has(k);
  const paint = () => {
    const K = TPK[kindNow()] || TPK.note;
    const hd = inline ? inlineHd() : `<b><span class="tp-kind-chip">${esc(K.glyph)} ${esc(K.label)}</span></b>`;
    const place = inline ? (st.way === "topic" ? placeHtml() : "") : placeHtml();
    sheet.innerHTML = `<div class="tp-sheet-in">
      <div class="tp-sheet-hd"><button type="button" data-x>✕</button>${hd}<span style="flex:1"></span><button type="button" data-send class="pri">${esc(zhLabel("Post", "發佈", "发布"))}</button></div>
      ${place}
      ${canvasHtml()}
      ${o.echo ? "" : `<div class="tp-bar">${TP_TOOLS.map(([k, g]) => `<button type="button" data-tool="${k}" class="${toolOn(k) ? "on" : ""}" title="${esc(tpToolName(k))}">${g}<small>${esc(tpToolName(k))}</small></button>`).join("")}</div>`}
      <input type="file" accept="image/*,video/*" multiple class="wt-hidden" data-fileimg><input type="file" multiple class="wt-hidden" data-fileany></div>`;
    bind();
  };
  const q = (s) => sheet.querySelector(s);
  const save = () => { for (const el of sheet.querySelectorAll("[data-k]")) keep[el.dataset.k] = el.value; };
  const refresh = () => { save(); const y = q(".tp-sheet-in") ? q(".tp-sheet-in").scrollTop : 0; paint(); const s = q(".tp-sheet-in"); if (s) s.scrollTop = y; };
  const addFiles = async (files) => {
    for (const file of [...files]) {
      if (att.length >= 6) break;
      try { att.push(await tpMediaItem(file)); } catch (e) { alert(String((e && e.message) || e)); }
    }
    refresh();
  };
  const paintMeta = () => {
    const box = q("[data-meta]");
    if (!box) return;
    const url = String(keep.url || "").trim();
    box.innerHTML = /^https?:\/\//i.test(url) ? tpLinkCard(Object.assign({ url }, st.meta || {}), false) : "";
    for (const img of box.querySelectorAll("img.tp-ext")) img.onerror = () => img.classList.add("x");
  };
  const fetchMeta = async () => {
    const url = String(keep.url || "").trim();
    if (!/^https?:\/\/\S+\.\S+/i.test(url) || st.metaFor === url) return;
    st.metaFor = url;
    st.meta = await tpLinkMeta(url);
    if (st.metaFor === url) paintMeta();
  };
  function bind() {
    for (const el of sheet.querySelectorAll("[data-k]")) if (keep[el.dataset.k] != null) el.value = keep[el.dataset.k];
    q("[data-x]").onclick = close;
    for (const z of sheet.querySelectorAll("[data-way]")) z.onclick = () => { save(); st.way = z.dataset.way; refresh(); };
    const place = q("[data-place]");
    if (place) {
      let px = null;
      place.addEventListener("pointerdown", (e) => { px = e.clientX; });
      place.addEventListener("pointerup", (e) => {
        if (px == null) return;
        const dx = e.clientX - px;
        px = null;
        if (Math.abs(dx) > 30) { save(); st.way = dx > 0 ? "deeper" : "along"; refresh(); }
      });
    }
    for (const b of sheet.querySelectorAll("[data-rm]")) b.onclick = (e) => { e.stopPropagation(); att.splice(+b.dataset.rm, 1); refresh(); };
    for (const b of sheet.querySelectorAll("[data-tool]")) {
      const k = b.dataset.tool;
      if (k === "voice") {
        bindVoiceHold(b, async (bytes, dur, mime) => { att.push({ mime: mime || "audio/mp4", bytes, dur, peaks: await tpPeaks(bytes) }); refresh(); }, "◉ " + tpToolName("voice"));
        continue;
      }
      b.onclick = () => {
        save();
        if (k === "media") return q("[data-fileimg]").click();
        if (k === "file") return q("[data-fileany]").click();
        if (st.on.has(k)) st.on.delete(k);
        else {
          if (["poll", "event", "question", "portal"].includes(k)) for (const x of ["poll", "event", "question", "portal"]) st.on.delete(x);
          st.on.add(k);
        }
        refresh();
      };
    }
    q("[data-fileimg]").onchange = (e) => addFiles(e.target.files);
    q("[data-fileany]").onchange = (e) => addFiles(e.target.files);
    const ta = q('[data-k="text"]');
    if (ta) {
      ta.oninput = () => {
        keep.text = ta.value;
        const n = ta.value.length;
        const c = q("[data-count]");
        if (c) { c.textContent = n > TP_INLINE_SOFT ? n + " · Store" : n > 200 ? String(n) : ""; c.classList.toggle("over", n > TP_INLINE_SOFT); }
        const m = /https?:\/\/[^\s]+/i.exec(ta.value);
        if (m && !st.on.has("link") && !keep.url) { keep.url = m[0]; st.on.add("link"); refresh(); fetchMeta(); }
      };
      ta.onpaste = (e) => {
        const files = [...((e.clipboardData && e.clipboardData.files) || [])];
        if (files.length) { e.preventDefault(); save(); addFiles(files); }
      };
    }
    const url = q('[data-k="url"]');
    if (url) {
      let t = 0;
      url.oninput = () => { save(); paintMeta(); clearTimeout(t); t = setTimeout(fetchMeta, 700); };
      url.onchange = () => { save(); fetchMeta(); };
      paintMeta();
    }
    const pk = q("[data-pick]");
    if (picker) { picker.destroy(); picker = null; }
    if (pk) {
      const had = keep.lat != null;
      const at = had ? { lat: Number(keep.lat), lng: Number(keep.lng) } : lastGeoPos;
      if (at) { keep.lat = String(at.lat); keep.lng = String(at.lng); }
      wtMap(pk, { pick: true, center: at || undefined, zoom: at ? 15 : 11, onMove: (c) => { keep.lat = String(c.lat); keep.lng = String(c.lng); } })
        .then((v) => {
          if (!v) return;
          if (!pk.isConnected) return v.destroy();
          picker = v;
          if (!at) { const c = v.center(); keep.lat = String(c.lat); keep.lng = String(c.lng); }
        });
    }
    const addOpt = q("[data-addopt]");
    if (addOpt) addOpt.onclick = () => { save(); if (st.options.length < 6) st.options.push(""); refresh(); };
    q("[data-send]").onclick = send;
    const first = q('[data-k="subject"]') || q('[data-k="text"]');
    if (first && !("ontouchstart" in window) && !st.focused) { st.focused = true; first.focus(); }
  }
  const onKey = (e) => {
    if (!sheet.isConnected) return;
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
  };
  function close() {
    document.removeEventListener("keydown", onKey);
    sheet.remove();
    if (inline) inline.remove();
    if (o.onClose) o.onClose();
  }
  async function send() {
    if (st.busy) return;
    save();
    const btn = q("[data-send]");
    st.busy = true;
    if (btn) btn.disabled = true;
    try {
      const d = dest();
      const kind = kindNow();
      const body = { kind, text: keep.text || "", media: att.slice() };
      if (d.subject) body.subject = keep.subject || (o.echo ? o.subject : "") || "";
      else body.parent = d.parent;
      if (d.follows) body.follows = d.follows;
      if (st.on.has("link") && String(keep.url || "").trim()) body.link = Object.assign({}, st.meta || {}, { url: String(keep.url).trim() });
      const geo = st.on.has("place") && keep.lat != null ? { lat: Number(keep.lat), lng: Number(keep.lng), label: keep.plabel || "" } : null;
      if (kind === "poll") body.poll = { options: st.options.map((_, i) => keep["opt" + i] || "") };
      if (kind === "event") {
        body.event = { title: keep.etitle || "", at: keep.eat ? new Date(keep.eat).getTime() : 0, place: keep.eplace || "" };
        if (geo) body.event.geo = geo;
      } else if (geo) body.place = geo;
      if (kind === "portal") body.portal = { title: keep.ptitle || "" };
      if (kind === "echo") body.echo = { path: o.echo.path };
      const made = await kernel.call("topic.post", body);
      close();
      if (!made) return;
      tpRemember(made);
      if (after) after(made); else tpWarp(made.path);
    } catch (e) {
      st.busy = false;
      if (btn) btn.disabled = false;
      alert(String((e && e.message) || e));
    }
  }
  sheet.addEventListener("dragover", (e) => { e.preventDefault(); });
  sheet.addEventListener("drop", (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (!files.length) return;
    e.preventDefault();
    save();
    addFiles(files);
  });
  if (!inline) sheet.onclick = (e) => { if (e.target === sheet) close(); };
  document.addEventListener("keydown", onKey);
  if (inline) {
    // Pointer and wheel inside the composer belong to it, not to the feed's gestures.
    for (const ev of ["pointerdown", "wheel", "contextmenu"]) sheet.addEventListener(ev, (e) => e.stopPropagation());
    sheet.addEventListener("click", (e) => e.stopPropagation());
    inline.appendChild(sheet);
  } else container.querySelector(".wt").appendChild(sheet);
  paint();
}
/** Title, summary and picture for a link, asked once by the author; readers never call out. */
async function tpLinkMeta(url) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 7000);
    const r = await fetch("https://api.microlink.io/?url=" + encodeURIComponent(url), { signal: ctl.signal });
    clearTimeout(t);
    const d = ((await r.json()) || {}).data || {};
    return { title: String(d.title || "").slice(0, 200), desc: String(d.description || "").slice(0, 300), image: (d.image && d.image.url) || "", site: String(d.publisher || "").slice(0, 80) };
  } catch { return null; }
}
async function tpShrink(file) {
  const raw = new Uint8Array(await file.arrayBuffer());
  if (raw.length < 600 * 1024) return raw;
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * s);
    cv.height = Math.round(bmp.height * s);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.85));
    return new Uint8Array(await blob.arrayBuffer());
  } catch { return raw; }
}
/** A small inline preview so the feed shows the photo before its bytes arrive. */
async function tpThumb(file) {
  try {
    const bmp = await createImageBitmap(file);
    for (const [side, qual] of [[220, 0.6], [150, 0.5], [96, 0.45]]) {
      const s = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(bmp.width * s));
      cv.height = Math.max(1, Math.round(bmp.height * s));
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      const thumb = cv.toDataURL("image/jpeg", qual);
      if (thumb.length <= 24000) return { thumb, w: bmp.width, h: bmp.height };
    }
    return { w: bmp.width, h: bmp.height };
  } catch { return {}; }
}
/** The real shape of a voice note, 40 bars, from the recording itself. */
async function tpPeaks(bytes) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ac = new AC();
    const buf = await ac.decodeAudioData(bytes.slice().buffer);
    ac.close && ac.close();
    const d = buf.getChannelData(0);
    const n = 40, step = Math.max(1, Math.floor(d.length / n));
    const out = [];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j += 8) s += d[j] * d[j];
      out.push(Math.sqrt(s / (step / 8)));
    }
    const max = Math.max(...out) || 1;
    return out.map((x) => Math.round((100 * x) / max));
  } catch { return null; }
}

// ---- thread: one post read as a plain BBS ------------------------------------------------------
const TP_INLINE = 4;
function tpOpenRoom(path) { tp.room = { path: path.slice(), root: null, groups: new Map(), open: new Set(), sort: "smart", trail: null }; screen = "troom"; paintAll(); }
function tpOpenPerson(a) { tp.person = { pub: a.pub, tid: a.tid }; screen = "tperson"; paintAll(); }
function tpRoomKeys(room) {
  const out = [tpK(room.path)];
  for (const g of room.groups.values()) for (const c of g.items) out.push(tpK(c.path));
  return out;
}
async function tpRoomLoad(room, path, more) {
  const key = tpK(path);
  const g = room.groups.get(key) || { path, items: [], next: null, total: 0 };
  const r = await kernel.call("topic.list", { path, sort: room.sort, scope: "all", limit: 30, after: more ? g.next : undefined }).catch(() => ({ items: [], next: null }));
  const have = new Set(g.items.map((c) => tpK(c.path)));
  g.items = (more ? g.items : []).concat((r.items || []).filter((c) => !more || !have.has(tpK(c.path))));
  g.next = r.next == null ? null : r.next;
  g.total = r.total || g.items.length;
  for (const c of g.items) tpRemember(c);
  room.groups.set(key, g);
  return g;
}
async function paintTopicRoom() {
  const main = $("wt-main");
  const room = tp.room;
  if (!room) { screen = "list"; return paintTopic(); }
  tpListen();
  if (!room.root) {
    main.innerHTML = `<div class="wt-scroll"><div class="tp-empty">Opening…</div></div>`;
    const [root, trail] = await Promise.all([
      kernel.call("topic.get", { path: room.path }).catch(() => null),
      kernel.call("topic.trail", { path: room.path, limit: 4 }).catch(() => ({ posts: [] })),
      tpRoomLoad(room, room.path),
    ]);
    if (tp.room !== room) return;
    room.root = root;
    room.trail = trail;
    if (root) tpRemember(root);
  }
  main.innerHTML = `<div class="tp-wrap"><div class="wt-scroll tp-room" id="tp-room"></div></div>`;
  tpPaintRoom(room);
}
function tpRoomActs() {
  const mm = (w) => `<span class="tp-mm ${w}" style="display:inline-block;vertical-align:middle;transform:scale(.75);margin:-6px -4px"><i class="a"></i><i class="g"></i></span>`;
  return `<button type="button" data-along>${mm("along")} ${esc(TL.along)}</button><button type="button" data-deeper class="pri">${mm("deeper")} ${esc(TL.deeper)}</button>`;
}
/** Thread answers open right under the post they answer, indented one step for "under it". */
function tpRoomAnswer(room, c, way, rowEl, depth) {
  for (const old of container.querySelectorAll(".tp-host")) old.remove();
  const host = document.createElement("div");
  host.className = "tp-host top" + (way === "deeper" ? " deep" : "");
  host.style.setProperty("--d", String(Math.max(0, depth)));
  rowEl.after(host);
  tpCompose({ way, focus: c, inline: host }, (made) => tpRoomAfter(room, made));
  requestAnimationFrame(() => host.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}
function tpRoomRows(room, path, d) {
  const g = room.groups.get(tpK(path));
  if (!g) return "";
  const root = room.root;
  const accepted = root && root.kind === "question" && tpK(path) === tpK(room.path) ? root.touch.accepted : "";
  const asker = !!(root && root.kind === "question" && root.author.pub === kernel.id.pubHex && tpK(path) === tpK(room.path));
  const list = accepted ? g.items.slice().sort((a, b) => (b.seg === accepted) - (a.seg === accepted)) : g.items;
  return list.map((c) => {
    const key = tpK(c.path);
    const open = room.open.has(key);
    const deep = c.replies ? (d >= TP_INLINE ? `<button type="button" data-enter>→ ${c.replies}</button>` : `<button type="button" data-toggle class="${open ? "open" : ""}">↓ ${c.replies}${open ? " ▴" : ""}</button>`) : "";
    return `<div class="tp-row" style="--d:${d - 1};${d > 1 ? "--rail:block" : ""}" data-row="${esc(key)}">${tpCardHtml(c, { full: true, accepted: c.seg === accepted })}
      <div class="tp-acts">${tpRoomActs()}${deep}
      ${asker ? `<button type="button" data-accept>${c.seg === accepted ? "Unaccept" : "✓"}</button>` : ""}${c.author.pub === kernel.id.pubHex ? `<button type="button" data-del>✕</button>` : ""}</div></div>`
      + (open && d < TP_INLINE ? tpRoomRows(room, c.path, d + 1) : "");
  }).join("") + (g.next != null ? `<button type="button" class="tp-more" data-more="${esc(tpK(path))}">More</button>` : "");
}
function tpPaintRoom(room, anchored) {
  const box = $("tp-room");
  if (!box) return;
  const { root, trail } = room;
  const draw = () => {
    const posts = (trail && trail.posts) || [];
    const hidden = Math.max(0, room.path.length - 3 - posts.length);
    box.innerHTML = `<div class="tp-path"><button type="button" data-goto="topic/${esc(room.path[1] || "")}">✦ ${esc((tp.labels.get(tpK(room.path.slice(0, 2))) || {}).title || room.path[1] || "")}</button>
        ${hidden ? `<span>› ⋯${hidden}</span>` : ""}${posts.map((g) => `<span>›</span><button type="button" data-room="${esc(g.path.join("/"))}">${esc(tpName(g.author))}: ${esc(tpExcerpt(g, 28))}</button>`).join("")}
        <span>›</span><button type="button" data-onmap>⌖ ${esc(zhLabel("On the map", "回到地圖", "回到地图"))}</button></div>
      <div class="tp-room-root">${root ? tpCardHtml(root, { full: true }) + `<div class="tp-acts" id="tp-root-acts">${tpRoomActs()}</div>` : `<div class="tp-empty">This post is not here yet.</div>`}</div>
      <div class="tp-room-hd"><span>${((n) => n + (n === 1 ? " reply" : " replies"))((room.groups.get(tpK(room.path)) || { total: 0 }).total)}</span>
        <div class="tp-lens">${[["smart", "Best"], ["new", "Newest"]].map(([k, l]) => `<button type="button" data-sort="${k}" class="${room.sort === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
      <div class="tp-rows">${tpRoomRows(room, room.path, 1) || `<div class="tp-empty">${esc(zhLabel("No replies yet.", "還沒有回覆。", "还没有回复。"))}</div>`}</div>`;
  };
  if (anchored) tpAnchored(box, ".tp-row.keep", draw); else draw();
  tpBindRoom(room, box);
  const ra = $("tp-root-acts");
  if (ra && root) {
    ra.querySelector("[data-along]").onclick = () => tpRoomAnswer(room, root, "along", ra, 0);
    ra.querySelector("[data-deeper]").onclick = () => tpRoomAnswer(room, root, "deeper", ra, 0);
  }
}
function tpBindRoom(room, box) {
  const root = room.root;
  for (const b of box.querySelectorAll("[data-goto]")) b.onclick = () => tpWarp(b.dataset.goto.split("/"));
  for (const b of box.querySelectorAll("[data-room]")) b.onclick = () => tpOpenRoom(b.dataset.room.split("/"));
  box.querySelector("[data-onmap]").onclick = () => tpWarp(room.path);
  for (const b of box.querySelectorAll("[data-sort]")) b.onclick = async () => {
    room.sort = b.dataset.sort;
    room.groups.clear();
    room.open.clear();
    await tpRoomLoad(room, room.path);
    tpPaintRoom(room);
  };
  for (const b of box.querySelectorAll("[data-more]")) b.onclick = async () => { await tpRoomLoad(room, tpSegs(b.dataset.more), true); tpPaintRoom(room, true); };
  if (root) {
    const el = box.querySelector(".tp-room-root .tp-card");
    tpBindCard(el, root, () => tpRefreshNow(tpK(root.path)));
    if (el) bindContextMenu(el, (e) => tpCardMenu(root, e.clientX, e.clientY));
    const who = el && el.querySelector("[data-who]");
    if (who) who.onclick = () => tpOpenPerson(root.author);
  }
  const find = (key) => { for (const g of room.groups.values()) { const c = g.items.find((x) => tpK(x.path) === key); if (c) return c; } return null; };
  for (const row of box.querySelectorAll(".tp-row")) {
    const key = row.dataset.row;
    const c = find(key);
    if (!c) continue;
    const card = row.querySelector(".tp-card");
    tpBindCard(card, c, () => tpRefreshNow(key));
    if (card) bindContextMenu(card, (e) => tpCardMenu(c, e.clientX, e.clientY));
    const who = row.querySelector("[data-who]");
    if (who) who.onclick = (e) => { if (!e.target.closest("button")) tpOpenPerson(c.author); };
    const mark = () => { for (const r of box.querySelectorAll(".tp-row.keep")) r.classList.remove("keep"); row.classList.add("keep"); };
    const depth = Number(getComputedStyle(row).getPropertyValue("--d")) || 0;
    row.querySelector("[data-along]").onclick = () => { mark(); tpRoomAnswer(room, c, "along", row, depth); };
    row.querySelector("[data-deeper]").onclick = () => { mark(); tpRoomAnswer(room, c, "deeper", row, depth + 1); };
    const tg = row.querySelector("[data-toggle]");
    if (tg) tg.onclick = async () => {
      mark();
      if (room.open.has(key)) room.open.delete(key);
      else { room.open.add(key); if (!room.groups.has(key)) await tpRoomLoad(room, c.path); }
      tpPaintRoom(room, true);
    };
    const en = row.querySelector("[data-enter]");
    if (en) en.onclick = () => tpOpenRoom(c.path);
    const acc = row.querySelector("[data-accept]");
    if (acc) acc.onclick = async () => {
      await kernel.call("topic.touch", { path: room.path, accept: c.seg === root.touch.accepted ? "" : c.seg }).catch((e) => alert(String(e.message || e)));
    };
    const del = row.querySelector("[data-del]");
    if (del) del.onclick = async () => { if (confirm("Delete this post?")) await kernel.call("topic.remove", { path: c.path }).catch((e) => alert(String(e.message || e))); };
  }
}
/** After answering inside a thread: show it where it landed, or go to it on the map. */
async function tpRoomAfter(room, made) {
  const parent = made.path.slice(0, -1);
  const pk = tpK(parent);
  if (pk !== tpK(room.path) && !room.groups.has(pk) && !room.groups.has(tpK(parent.slice(0, -1)))) return tpWarp(made.path);
  if (pk !== tpK(room.path)) room.open.add(pk);
  const g = room.groups.get(pk);
  if (g && !g.items.some((c) => tpK(c.path) === tpK(made.path))) { g.items.unshift(made); g.total++; }
  else if (!g) await tpRoomLoad(room, parent);
  tpPaintRoom(room, true);
  const row = $("tp-room") && $("tp-room").querySelector(`.tp-row[data-row="${CSS.escape(tpK(made.path))}"]`);
  if (row) { row.classList.add("flash"); row.scrollIntoView({ block: "center", behavior: "smooth" }); }
}
function tpRoomApply(room, byKey, refresh, arrivals, gone) {
  let changed = false;
  const rk = tpK(room.path);
  if (refresh.has(rk) && byKey.get(rk)) { room.root = byKey.get(rk); changed = true; }
  for (const g of room.groups.values()) {
    const before = g.items.length;
    g.items = g.items.filter((c) => !gone.has(tpK(c.path))).map((c) => (refresh.has(tpK(c.path)) && byKey.get(tpK(c.path))) || c);
    for (const key of arrivals) {
      if (tpK(tpSegs(key).slice(0, -1)) === tpK(g.path) && byKey.get(key) && !g.items.some((c) => tpK(c.path) === key)) { g.items.unshift(byKey.get(key)); g.total++; }
    }
    if (g.items.length !== before) changed = true;
  }
  if (changed || refresh.size) tpPaintRoom(room, true);
}

/** 起底: what my own data says about one person — trust behind them, what they post about. */
async function paintTopicPerson() {
  const main = $("wt-main");
  const a = tp.person;
  if (!a) { screen = "list"; return paintTopic(); }
  main.innerHTML = `<div class="wt-scroll"><div class="tp-empty">Looking…</div></div>`;
  const r = await kernel.call("topic.person", a).catch(() => null);
  if (!r) { main.innerHTML = `<div class="wt-scroll"><div class="tp-empty">Nothing known.</div></div>`; return; }
  await loadTagCatalog();
  const tid = r.tid || a.tid || r.pub.slice(0, 10);
  const social = await loadSocial(tid, r.pub);
  const imp = r.imp || {};
  const vouchers = r.circle ? r.circle.vouchers : [];
  const people = (r.circle && r.circle.people) || 0;
  const kinds = Object.entries(r.kinds || {}).sort((x, y) => y[1] - x[1]);
  const hue = hueFromStr(tid);
  const av = social && social.avatar && String(social.avatar).startsWith("data:")
    ? `<img alt="" src="${esc(social.avatar)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`
    : esc(avatarInitials(tid));
  const ring = people
    ? `<div class="wt-trust-ring" style="margin:8px 0;font-size:13px"><b style="font-size:22px">${vouchers.length}</b><span style="color:var(--wt-muted)"> / ${people} ${esc(zhLabel("in your circle also trust them", "位你信任的人也信任對方", "位你信任的人也信任对方"))}</span>
        ${vouchers.length ? `<div class="tp-dots" style="margin-top:6px">${vouchers.slice(0, 8).map((v) => tpAvatar({ pub: v.pub, tid: v.tid })).join("")}</div>` : ""}</div>`
    : `<div class="wt-preview">${esc(zhLabel("Circle still quiet about them", "圈子裡還沒人為對方背書", "圈子里还没人为对方背书"))}</div>`;
  main.innerHTML = `<div class="wt-scroll">
    <div class="wt-profile-hd">${isFoundationPub(r.pub) ? avatarHtml(r.pub, tid) : `<div class="wt-av" style="background:hsl(${hue},45%,42%)">${av}</div>`}
      <div class="wt-display-name">${esc((social && social.name) || displayNameSync(r.pub, tid))} ${impBadge(imp)}</div>
      <div class="wt-profile-id">${esc(zhLabel("TraceID", "TraceID", "TraceID"))}: ${esc(tid)}</div></div>
    <div class="wt-cells">
      <div class="wt-tr-sum">${imp.me ? "This is you." : imp.mine && imp.mine.length ? "You: " + esc(imp.mine.map((t) => tagMeta(t).label).join(", ")) : "Not in your contacts."}
        ${ring}
        <div class="wt-preview">${r.posts} posts · ${r.subjects} topics · ♥ ${r.hearts}${r.since ? " · " + new Date(r.since).toLocaleDateString() : ""}</div>
        ${kinds.length ? `<div class="tp-constel">${kinds.map(([k, n]) => `<span class="k-${esc(k)}">${esc((TPK[k] || TPK.note).glyph)} ${n}</span>`).join("")}</div>` : ""}</div>
      ${r.keywords.length ? `<div class="wt-tags">${r.keywords.map((w) => `<button type="button" class="wt-tag" data-kw="${esc(w)}">${esc(w)}</button>`).join("")}</div>` : ""}
      ${imp.me ? "" : `<div class="wt-tr-quick"><button type="button" id="tp-p-trust">Trust &amp; tags</button>${imp.mine && imp.mine.length ? `<button type="button" id="tp-p-msg">Message</button>` : ""}</div>`}
    </div>
    <div class="wt-section-hd">Recent</div>
    <div class="tp-list" style="padding-top:4px">${r.recent.map((c) => tpCardHtml(c, { where: c.path[1] })).join("") || `<div class="tp-empty">No posts on hand.</div>`}</div>
  </div>`;
  for (const b of main.querySelectorAll("[data-kw]")) b.onclick = () => { tp.q = b.dataset.kw; screen = "tsearch"; paintAll(); };
  const t = $("tp-p-trust");
  if (t) t.onclick = () => openTrust({ pub: r.pub, traceid: tid }, { back: "list", from: "topic" });
  const m = $("tp-p-msg");
  if (m) m.onclick = () => { mainTab = "chats"; openThread(peerOf({ pub: r.pub, tid })); };
  tpBindPlainList(main, r.recent, () => paintTopicPerson());
}
/** Cards outside the strata (person, search): tap one to go to where it lives. */
function tpBindPlainList(box, list, refresh) {
  for (const el of box.querySelectorAll(".tp-list > .tp-card")) {
    const c = list.find((x) => tpK(x.path) === el.dataset.k);
    if (!c) continue;
    tpBindCard(el, c, refresh);
    const dive = el.querySelector("[data-dive]");
    if (dive) dive.onclick = (e) => { e.stopPropagation(); tp.at = c.path.slice(); tp.dir = "r"; mainTab = "topic"; screen = "list"; paintAll(); };
    el.onclick = (e) => { if (!e.target.closest("button,a,img,[data-warp]")) tpWarp(c.path); };
  }
}

async function paintTopicSearch() {
  const main = $("wt-main");
  main.innerHTML = `<div class="wt-chat-search"><input id="tp-q" type="search" placeholder="Search topics, words, places, polls" value="${esc(tp.q)}"></div><div class="wt-scroll" id="tp-res"></div>`;
  const run = async () => {
    const box = $("tp-res");
    if (!box) return;
    if (!tp.q.trim()) { box.innerHTML = ""; return; }
    const r = await kernel.call("topic.search", { q: tp.q, scope: tp.scope }).catch(() => ({ subjects: [], posts: [] }));
    box.innerHTML = (r.subjects.length ? `<div class="wt-section-hd">Topics</div><div class="wt-cells">${r.subjects.map((s) => `<button type="button" class="wt-cell" data-subj="${esc(s.seg)}"><span>✦ ${esc(s.seg)}</span><b class="wt-chev">›</b></button>`).join("")}</div>` : "")
      + (r.posts.length ? `<div class="wt-section-hd">Posts</div><div class="tp-list" style="padding-top:4px">${r.posts.map((c) => tpCardHtml(c, { where: c.path[1] })).join("")}</div>` : "")
      || `<div class="tp-empty">Nothing on hand matches.</div>`;
    for (const b of box.querySelectorAll("[data-subj]")) b.onclick = () => tpWarp(["topic", b.dataset.subj]);
    tpBindPlainList(box, r.posts, run);
  };
  let t = 0;
  $("tp-q").oninput = (e) => { tp.q = e.target.value; clearTimeout(t); t = setTimeout(run, 250); };
  $("tp-q").focus();
  run();
}

/** Rows are drawn from cached names first; social avatars and display names fill in after. */
async function enhanceFaces() {
  const main = $("wt-main");
  if (!main) return;
  const rows = [...main.querySelectorAll(".wt-row[data-pub]")];
  const hdr = main.querySelector(".wt-profile-hd");
  const peer = (screen === "profile" && profilePeer) || (screen === "trust" && trustPeer) || null;
  const jobs = rows.map((row) => [row, row.dataset.pub, row.dataset.tid || ""]);
  if (hdr && peer && peer.pub) jobs.push([hdr, peer.pub, peer.traceid || peer.tid || ""]);
  for (const [el, pubRaw, tidRaw] of jobs) {
    const pub = String(pubRaw || "").toLowerCase();
    if (!PUB_RE.test(pub)) continue;
    let tid = tidRaw;
    if (!tid) { const info = await kernel.trust.peerInfo(pub).catch(() => null); tid = (info && info.traceid) || ""; }
    if (!tid) continue;
    const s = await loadSocial(tid, pub).catch(() => null);
    if (!s || !el.isConnected) continue;
    const av = el.querySelector(".wt-av");
    if (av && s.avatar && String(s.avatar).startsWith("data:") && !av.querySelector("img")) {
      av.innerHTML = `<img alt="" src="${esc(s.avatar)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
    }
    if (s.name) {
      const nm = el.querySelector(".wt-row-top b, .wt-display-name");
      const remark = stateCache && stateCache.remarks && stateCache.remarks[pub];
      if (nm && !(remark && String(remark).trim()) && nm.firstChild && nm.firstChild.nodeType === 3) nm.firstChild.nodeValue = s.name + " ";
    }
  }
}
async function paintAll() {
  applyDevPrefs();
  await paintAllInner();
  enhanceFaces().catch(() => {});
}
async function paintAllInner() {
  closeSheets();
  bindKeyboard();
  paintNav();
  paintHeader();
  if (mainTab === "chats") {
    if (screen === "thread" && (cur || curGid)) await paintThreadView();
    else if (screen === "newgroup") await paintNewGroup();
    else if (screen === "groupinfo" && curGid) await paintGroupInfo();
    else {
      screen = screen === "add" ? "list" : screen;
      await paintChatsList();
    }
  } else if (mainTab === "topic" && interactView === "live" && !["troom", "tperson", "tsearch"].includes(screen)) {
    screen = "list";
    await paintLive();
  } else if (mainTab === "topic") {
    if (screen === "troom") await paintTopicRoom();
    else if (screen === "tperson") await paintTopicPerson();
    else if (screen === "tsearch") await paintTopicSearch();
    else { screen = "list"; await paintTopic(); }
  } else if (mainTab === "contacts") {
    if (screen === "thread") screen = "list";
    await paintContacts();
  } else if (mainTab === "me") {
    if (screen === "blocked") await paintBlockedList();
    else if (screen === "favorites") await paintFavorites();
    else if (screen === "meprof") await paintMeProfile();
    else if (screen === "set") await paintSettings();
    else await paintMe();
  }
}

async function notifyIncomingGroup(gid, fromPub, text) {
  const st = await ensureState();
  const mention = messageMentionsMe(text);
  if (st.muted && st.muted[gid] && !mention) return;
  const g = st.groups[gid];
  const title = g ? g.name : "Group";
  let sender = fromPub.slice(0, 12) + "…";
  try {
    const info = await kernel.trust.peerInfo(fromPub);
    if (info && info.traceid) sender = info.traceid;
  } catch {}
  const dp = devPrefs();
  const body = dp.previews ? sender + ": " + richPreview(text) : zhLabel("New message", "新訊息", "新消息");
  const id = "wt-g-" + gid.slice(0, 8) + "-" + Date.now();
  try {
    await kernel.call("notify.push", { id, kind: "chat", app: "worldtalk", thread: noticeThread(gid), banner: dp.banners, title, body, open: { path: ["hub", "poc", "worldtalk"], cmd: "group", arg: gid } });
  } catch {}
}

async function notifyIncomingMessage(fromPub, text) {
  const st = await ensureState();
  if (st.muted && st.muted[fromPub]) return;
  const peer = roster.find((p) => p.pub === fromPub) || { pub: fromPub, traceid: fromPub.slice(0, 12) + "…" };
  let title = displayNameSync(fromPub, peer.traceid);
  if (!peer.traceid || peer.traceid.endsWith("…")) {
    try {
      const info = await kernel.trust.peerInfo(fromPub);
      if (info && info.traceid) title = info.traceid;
    } catch {}
  }
  const dp = devPrefs();
  const body = dp.previews ? richPreview(text) : zhLabel("New message", "新訊息", "新消息");
  const id = "wt-" + fromPub.slice(0, 16) + "-" + Date.now();
  try {
    await kernel.call("notify.push", { id, kind: "chat", app: "worldtalk", thread: noticeThread(fromPub), banner: dp.banners, title, body, open: { path: ["hub", "poc", "worldtalk"], cmd: "chat", arg: fromPub } });
  } catch {}
}

function pathLooksGroup(path) {
  const segs = Array.isArray(path) ? path : String(path || "").split("\n").filter(Boolean);
  const i = segs.indexOf("groups");
  if (i < 0 || i + 1 >= segs.length) return null;
  return segs[i + 1];
}

/** A 1:1 message its author wrote to me: profile/<tid>/<author>/to/<myTid>/<me>/<msg>. Topic and other posts never notify. */
function isDirectToMe(path, author) {
  return LT.ChatTakeover.directPath(path, author, kernel.id.pubHex, kernel.id.traceid);
}
const liveStarts = new Set();
async function priorLivePositions(fromPub, until, msgId) {
  const key = String(fromPub || "").toLowerCase() + ":" + String(until);
  if (liveStarts.has(key)) return 1;
  let n = 0;
  const info = await kernel.trust.peerInfo(fromPub).catch(() => null);
  const peer = { pub: String(fromPub || "").toLowerCase(), traceid: (info && info.traceid) || "" };
  const msgs = await loadThreadFeeds(peer).catch(() => []);
  for (const m of msgs) {
    if (msgId && m.id === msgId) continue;
    const w = parseWt(m.text);
    if (!w || w.wt !== "live" || Number(w.until) !== Number(until)) continue;
    if (validLatLng(Number(w.lat), Number(w.lng))) n++;
  }
  return n;
}
if (typeof kernel.on === "function") kernel.on("peer", (peer) => noteWoke(peer && peer.pub));
if (typeof kernel.on === "function") kernel.on("install", () => {
  if (mainTab === "me" && !["blocked", "favorites", "meprof", "set"].includes(screen)) paintMe().catch(() => {});
});

const onPost = kernel.on("post", async (ev) => {
  if (!container.isConnected) return;
  const claim = ev && ev.claim;
  const msg = ev && ev.msg;
  const fromPub = claim && String(claim.pub || "").toLowerCase();
  const myPub = String(kernel.id.pubHex || "").toLowerCase();
  if (fromPub && isBlocked(fromPub)) return;
  const gidFromPath = claim && claim.path && pathLooksGroup(claim.path);
  if (gidFromPath) {
    await reconcileGroupFromOwner(gidFromPath).catch(() => {});
  }
  const toMe = claim && claim.path && isDirectToMe(claim.path, fromPub);
  if (fromPub && fromPub !== myPub && msg && typeof msg.text === "string" && ev.notify && (toMe || gidFromPath)) {
    const wt = parseWt(msg.text);
    let tell = notifyMath.phase(wt, 0) !== "skip";
    if (wt && wt.wt === "live") {
      const until = Number(wt.until) || 0;
      const key = fromPub + ":" + until;
      const prior = liveStarts.has(key) ? 1 : await priorLivePositions(fromPub, until, msg.id);
      tell = notifyMath.phase(wt, prior) === "start";
      if (validLatLng(Number(wt.lat), Number(wt.lng))) liveStarts.add(key);
    }
    if (tell && wt && wt.wt === "ginv" && wt.gid) {
      await notifyIncomingMessage(fromPub, msg.text);
    } else if (tell && gidFromPath) {
      const openVisible = mainTab === "chats" && screen === "thread" && curGid === gidFromPath && document.visibilityState === "visible";
      if (!openVisible) await notifyIncomingGroup(gidFromPath, fromPub, msg.text);
    } else if (tell) {
      const openVisible = mainTab === "chats" && screen === "thread" && cur && cur.pub === fromPub && document.visibilityState === "visible";
      if (!openVisible) await notifyIncomingMessage(fromPub, msg.text);
    }
  }
  if (mainTab === "chats" && screen === "thread" && (cur || curGid)) paintThreadBody();
  if (mainTab === "chats" && screen === "list") paintChatsList();
  else buildListRows().catch(() => {});
});

const onIdentity = kernel.on("identity", () => {
  stateCache = null;
  cur = null;
  curGid = null;
  screen = "list";
  for (const pub of [...liveShares.keys()]) stopLiveShare(pub);
  paintAll();
});

const onVis = () => {
  if (shouldMarkRead() && cur) paintThreadBody();
};
document.addEventListener("visibilitychange", onVis);

const tick = setInterval(() => {
  if (!container.isConnected) {
    clearInterval(tick);
    document.removeEventListener("visibilitychange", onVis);
    unbindKeyboard();
    if (offGeoPos) { offGeoPos(); offGeoPos = null; }
    if (typeof onPost === "function") onPost();
    if (tp.off) { tp.off(); tp.off = null; }
    if (typeof offMedia === "function") { offMedia(); offMedia = null; }
    if (typeof onIdentity === "function") onIdentity();
    if (typeof onWtFrames === "function") onWtFrames();
    for (const url of blobCache.values()) URL.revokeObjectURL(url);
    blobCache.clear();
    for (const [pub, share] of liveShares) {
      if (share.stopTimer) clearTimeout(share.stopTimer);
      kernel.call("notify.end", liveNoteId(pub)).catch(() => {});
    }
    liveShares.clear();
    kernel.svc("worldtalk", null);
    stopGeoIfIdle();
    return;
  }
  if (mainTab === "chats" && screen === "list") paintChatsList();
  if (mainTab === "chats" && screen === "thread" && (cur || curGid)) refreshTypingHint();
}, 5000);

onWtFrames = kernel.peer.on(async (from, frame) => {
  if (!container.isConnected) return;
  if (!frame || frame.t !== "worldtalk.typing") return;
  const pub = String((from && from.pub) || "").toLowerCase();
  if (isBlocked(pub)) return;
  if (frame.gid) {
    typingPeerUntil.set("g:" + frame.gid, Date.now() + TYPING_SHOW_MS);
    if (curGid === frame.gid) refreshTypingHint();
    return;
  }
  if (!(await isChatContactPub(pub))) return;
  typingPeerUntil.set(pub, Date.now() + TYPING_SHOW_MS);
  if (cur && cur.pub === pub) refreshTypingHint();
});

/** Launched from a notice (open.cmd chat|group): land in that conversation. */
async function openLaunchTarget() {
  const arg = target && typeof target === "object" ? String(target.arg || "") : "";
  if (target && target.cmd === "group" && arg) {
    launchCatch = { kind: "group", id: arg };
    return openGroupThread(arg);
  }
  if (target && (target.cmd === "chat" || target.cmd === "call") && PUB_RE.test(arg)) {
    launchCatch = { kind: "chat", id: arg.toLowerCase() };
    const pub = arg.toLowerCase();
    const known = roster.find((p) => p.pub === pub);
    const info = known ? null : await kernel.trust.peerInfo(pub).catch(() => null);
    return openThread(peerOf({ pub, traceid: (known && known.traceid) || (info && info.traceid) || "" }));
  }
  paintAll();
}

loadBlocked().catch(() => {})
  .then(() => ensureMeSeed().catch(() => {}))
  .then(() => openLaunchTarget())
  .then(() => ensureAllChatLaws().catch(() => {}));
});
