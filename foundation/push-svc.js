// Push alerts for one operator identity. Handshakes stay on EUSS.
// This program never sends a reply frame. Callers must not log key material.
// APNS_* and FCM_* are optional. A platform with no keys stays registered and is not sent.
// ios uses APNs. android uses FCM HTTP v1. Tokens are kept per platform.
"use strict";

const WINDOW_MS = 40 * 1000;
const WINDOW_MAX = 8;
const BAN_WINDOWS = 3;
const BAN_SPAN_MS = 10 * 60 * 1000;
const BAN_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TOKENS = 5;
const MAX_ALLOW = 4096;
const JWT_TTL_SEC = 50 * 60;

function b64url(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  const btoaFn = typeof btoa === "function" ? btoa : (x) => Buffer.from(x, "binary").toString("base64");
  return btoaFn(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlText(s) {
  return b64url(new TextEncoder().encode(s));
}

function pemDer(pem) {
  const body = String(pem || "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const atobFn = typeof atob === "function" ? atob : (x) => Buffer.from(x, "base64").toString("binary");
  const bin = atobFn(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const keyCache = new Map();
async function importKey(pem) {
  let k = keyCache.get(pem);
  if (k) return k;
  k = await crypto.subtle.importKey("pkcs8", pemDer(pem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  keyCache.set(pem, k);
  return k;
}

const rsaCache = new Map();
async function importRsa(pem) {
  let k = rsaCache.get(pem);
  if (k) return k;
  k = await crypto.subtle.importKey("pkcs8", pemDer(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  rsaCache.set(pem, k);
  return k;
}

function platOf(rec) {
  return rec && rec.platform === "android" ? "android" : "ios";
}
function tokenKey(rec) {
  return platOf(rec) + "\n" + rec.token;
}
function tokenOk(token, platform) {
  if (platform === "android") return /^[A-Za-z0-9_:.+\/=-]{32,4096}$/.test(token);
  return /^[0-9a-f]{32,200}$/.test(token);
}

const jwtCache = new Map();
async function signJwt(pem, kid, iss, nowSec) {
  const cacheKey = kid + "\n" + iss + "\n" + pem;
  const hit = jwtCache.get(cacheKey);
  if (hit && nowSec < hit.exp) return hit.token;
  const input = b64urlText(JSON.stringify({ alg: "ES256", kid })) + "." + b64urlText(JSON.stringify({ iss, iat: nowSec }));
  const key = await importKey(pem);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input)));
  const token = input + "." + b64url(sig);
  jwtCache.set(cacheKey, { token, exp: nowSec + JWT_TTL_SEC });
  return token;
}

async function sha256hex(text) {
  const dig = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let s = "";
  for (let i = 0; i < dig.length; i++) s += dig[i].toString(16).padStart(2, "0");
  return s;
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

function createPushService(opts) {
  const opt = opts || {};
  const now = () => Number(opt.now ? opt.now() : Date.now());
  const request = opt.request;
  const read = opt.read || (async () => "");
  const write = opt.write || (async () => {});
  const env = opt.env || (async () => ({}));
  const allowSkip = opt.allowSandboxWithoutDeviceCheck || (async () => true);
  const regs = new Map();
  const byToken = new Map();
  const bans = new Map();
  const abuse = new Map();
  const recip = new Map();
  const sentTo = { n: 0 };
  const ignored = { n: 0 };
  let ready = Promise.resolve();

  function blank() {
    regs.clear(); byToken.clear(); bans.clear(); abuse.clear(); recip.clear();
  }
  function dump() {
    const out = { regs: {}, bans: {}, abuse: {}, sent: sentTo.n, ignored: ignored.n };
    for (const [pub, row] of regs) out.regs[pub] = row;
    for (const [pub, until] of bans) out.bans[pub] = until;
    for (const [pub, a] of abuse) out.abuse[pub] = { t0: a.t0, n: a.n, marked: !!a.marked, exceeded: a.exceeded || [] };
    return out;
  }
  function loadObj(raw) {
    blank();
    let o = null;
    try { o = JSON.parse(raw || ""); } catch { o = null; }
    if (!o || typeof o !== "object") return;
    sentTo.n = Number(o.sent) || 0;
    ignored.n = Number(o.ignored) || 0;
    for (const [pub, row] of Object.entries(o.regs || {})) {
      const p = String(pub).toLowerCase();
      const tokens = [];
      for (const t of Array.isArray(row) ? row : []) {
        if (!t || !t.token) continue;
        const platform = t.platform === "android" ? "android" : "ios";
        const token = platform === "android" ? String(t.token) : String(t.token).toLowerCase();
        if (!tokenOk(token, platform)) continue;
        const rec = {
          token,
          platform,
          env: t.env === "production" ? "production" : "sandbox",
          topic: String(t.topic || ""),
          salt: String(t.salt || ""),
          allow: Array.isArray(t.allow) ? t.allow.map((x) => String(x).toLowerCase()) : [],
          ts: Number(t.ts) || 0,
        };
        if (t.appId) rec.appId = String(t.appId);
        tokens.push(rec);
        byToken.set(tokenKey(rec), p);
      }
      if (tokens.length) regs.set(p, tokens);
    }
    for (const [pub, until] of Object.entries(o.bans || {})) bans.set(String(pub).toLowerCase(), Number(until) || 0);
    for (const [pub, a] of Object.entries(o.abuse || {})) {
      if (!a || typeof a !== "object") continue;
      abuse.set(String(pub).toLowerCase(), {
        t0: Number(a.t0) || 0, n: Number(a.n) || 0, marked: !!a.marked,
        exceeded: Array.isArray(a.exceeded) ? a.exceeded.map(Number).filter((x) => Number.isFinite(x)) : [],
      });
    }
  }
  async function save() {
    try { await write(JSON.stringify(dump())); } catch { /* disk full stays in memory */ }
  }
  ready = (async () => { try { loadObj(await read()); } catch { blank(); } })();

  function dropToken(token, platform) {
    const plat = platform === "android" ? "android" : "ios";
    const t = plat === "android" ? String(token || "") : String(token || "").toLowerCase();
    const key = plat + "\n" + t;
    const pub = byToken.get(key);
    if (!pub) return;
    byToken.delete(key);
    const row = (regs.get(pub) || []).filter((r) => tokenKey(r) !== key);
    if (row.length) regs.set(pub, row);
    else regs.delete(pub);
  }

  function bind(pub, rec) {
    const key = tokenKey(rec);
    const prev = byToken.get(key);
    if (prev && prev !== pub) {
      const left = (regs.get(prev) || []).filter((r) => tokenKey(r) !== key);
      if (left.length) regs.set(prev, left);
      else regs.delete(prev);
    }
    byToken.set(key, pub);
    let row = (regs.get(pub) || []).filter((r) => tokenKey(r) !== key);
    row.push(rec);
    const plat = platOf(rec);
    let n = 0;
    for (let i = 0; i < row.length; i++) if (platOf(row[i]) === plat) n++;
    while (n > MAX_TOKENS) {
      const i = row.findIndex((r) => platOf(r) === plat);
      const old = row[i];
      row.splice(i, 1);
      if (byToken.get(tokenKey(old)) === pub) byToken.delete(tokenKey(old));
      n--;
    }
    regs.set(pub, row);
  }

  function senderSlot(pub, t) {
    const until = bans.get(pub) || 0;
    if (until > t) return "ban";
    if (until) bans.delete(pub);
    let a = abuse.get(pub);
    if (!a || t - a.t0 >= WINDOW_MS) {
      const exceeded = ((a && a.exceeded) || []).filter((x) => t - x < BAN_SPAN_MS);
      a = { t0: t, n: 0, marked: false, exceeded };
    }
    if (a.n >= WINDOW_MAX) {
      if (!a.marked) {
        a.marked = true;
        a.exceeded = a.exceeded.filter((x) => t - x < BAN_SPAN_MS);
        a.exceeded.push(a.t0);
        if (a.exceeded.length >= BAN_WINDOWS) bans.set(pub, t + BAN_MS);
      }
      abuse.set(pub, a);
      return bans.has(pub) && bans.get(pub) > t ? "ban" : "cap";
    }
    a.n += 1;
    abuse.set(pub, a);
    return "ok";
  }

  function recipSlot(pub, t) {
    let a = recip.get(pub);
    if (!a || t - a.t0 >= WINDOW_MS) a = { t0: t, n: 0 };
    if (a.n >= WINDOW_MAX) { recip.set(pub, a); return false; }
    a.n += 1;
    recip.set(pub, a);
    return true;
  }

  async function deviceCheck(dc, envName, keys) {
    const host = envName === "production"
      ? "https://api.devicecheck.apple.com"
      : "https://api.development.devicecheck.apple.com";
    const nowSec = Math.floor(now() / 1000);
    const jwt = await signJwt(keys.DEVICECHECK_KEY_PEM, keys.DEVICECHECK_KEY_ID, keys.APNS_TEAM_ID, nowSec);
    const body = JSON.stringify({ device_token: dc, transaction_id: uuid(), timestamp: now() });
    const res = await request({
      url: host + "/v1/validate_device_token",
      method: "POST",
      headers: { authorization: "bearer " + jwt, "content-type": "application/json" },
      body,
    });
    return !!(res && res.status === 200);
  }

  async function onReg(from, frame) {
    const pub = String(from || "").toLowerCase();
    const platform = frame.platform === "android" ? "android" : (frame.platform == null || frame.platform === "" || frame.platform === "ios" ? "ios" : "");
    const token = platform === "android" ? String(frame.token || "").trim() : String(frame.token || "").toLowerCase();
    let envName = frame.env === "production" ? "production" : (frame.env === "sandbox" ? "sandbox" : "");
    if (!envName && platform === "android") envName = "production";
    const topic = String(frame.topic || frame.appId || "");
    const salt = String(frame.salt || "");
    const dc = frame.dc ? String(frame.dc) : "";
    if (!platform || !/^[0-9a-f]{64}$/.test(pub) || !tokenOk(token, platform)) return;
    if (!envName || !/^[A-Za-z0-9._-]{1,200}$/.test(topic) || salt.length < 8 || salt.length > 128) return;
    const allow = [];
    const seen = new Set();
    for (const x of Array.isArray(frame.allow) ? frame.allow : []) {
      const h = String(x || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(h) || seen.has(h)) continue;
      seen.add(h);
      allow.push(h);
      if (allow.length >= MAX_ALLOW) break;
    }
    if (platform === "ios") {
      const keys = await env(["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_KEY_PEM", "DEVICECHECK_KEY_ID", "DEVICECHECK_KEY_PEM"]);
      if (envName === "production") {
        if (!dc || !keys.DEVICECHECK_KEY_PEM || !keys.DEVICECHECK_KEY_ID || !keys.APNS_TEAM_ID) return;
        if (!(await deviceCheck(dc, envName, keys))) return;
      } else if (dc) {
        if (!keys.DEVICECHECK_KEY_PEM || !keys.DEVICECHECK_KEY_ID || !keys.APNS_TEAM_ID) return;
        if (!(await deviceCheck(dc, envName, keys))) return;
      } else if (!(await allowSkip())) return;
    }
    const rec = { token, platform, env: envName, topic, salt, allow, ts: now() };
    const appId = String(frame.appId || "");
    if (appId && /^[A-Za-z0-9._-]{1,200}$/.test(appId)) rec.appId = appId;
    bind(pub, rec);
    await save();
  }

  function fcmError(res) {
    let code = "";
    let message = String(res && res.message || "");
    try {
      const j = JSON.parse((res && res.body) || "{}");
      const err = j && j.error && typeof j.error === "object" ? j.error : null;
      if (err) {
        if (!message) message = String(err.message || "");
        const details = Array.isArray(err.details) ? err.details : [];
        const hit = details.find((d) => d && d.errorCode);
        code = String((hit && hit.errorCode) || err.status || "");
      }
    } catch { /* body is not JSON */ }
    if (!code) code = String(res && res.reason || "");
    return { code, message };
  }

  function badDevice(res, rec) {
    if (!res) return false;
    if (platOf(rec) === "android") {
      const parsed = fcmError(res);
      if (parsed.code === "UNREGISTERED") return true;
      if (parsed.code === "INVALID_ARGUMENT" && /token/i.test(parsed.message)) return true;
      return false;
    }
    if (res.status === 410) return true;
    const reason = String(res.reason || "");
    return reason === "BadDeviceToken" || reason === "Unregistered";
  }

  const fcmAuth = new Map();
  function parseSa(raw) {
    let o = null;
    try { o = JSON.parse(String(raw || "")); } catch { o = null; }
    if (!o || typeof o !== "object") return null;
    const email = String(o.client_email || "");
    const pem = String(o.private_key || "");
    const kid = String(o.private_key_id || "");
    if (!/@/.test(email) || pem.indexOf("PRIVATE KEY") < 0) return null;
    return { email, pem, kid };
  }
  async function fcmAccess(sa, nowSec) {
    const hit = fcmAuth.get(sa.email);
    if (hit && nowSec < hit.exp) return hit.token;
    const header = { alg: "RS256", typ: "JWT" };
    if (sa.kid) header.kid = sa.kid;
    const claims = {
      iss: sa.email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    };
    const input = b64urlText(JSON.stringify(header)) + "." + b64urlText(JSON.stringify(claims));
    const key = await importRsa(sa.pem);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, new TextEncoder().encode(input)));
    const assertion = input + "." + b64url(sig);
    const body = "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + encodeURIComponent(assertion);
    const res = await request({
      url: "https://oauth2.googleapis.com/token",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res || res.status < 200 || res.status >= 300) return "";
    let parsed = null;
    try { parsed = JSON.parse(res.body || "{}"); } catch { parsed = null; }
    const access = parsed && parsed.access_token ? String(parsed.access_token) : "";
    if (!access) return "";
    const ttl = Math.max(60, Math.min(3600, Number(parsed.expires_in) || 3600));
    fcmAuth.set(sa.email, { token: access, exp: nowSec + ttl - 60 });
    return access;
  }

  async function deliverFcm(rec, from, fromTid, kind) {
    if (!request) return { status: 0, reason: "noop" };
    const keys = await env(["FCM_PROJECT_ID", "FCM_SA_JSON"]);
    const project = String(keys.FCM_PROJECT_ID || "");
    const sa = parseSa(keys.FCM_SA_JSON);
    if (!/^[A-Za-z0-9-]{4,80}$/.test(project) || !sa) return { status: 0, reason: "noop" };
    const nowSec = Math.floor(now() / 1000);
    const access = await fcmAccess(sa, nowSec);
    if (!access) return { status: 0, reason: "noop" };
    const title = String(fromTid || "").slice(0, 80) || from.slice(0, 8);
    const text = kind === "call" ? "Incoming call" : "New message";
    const open = { path: ["hub", "poc", "worldtalk"], cmd: kind === "call" ? "call" : "chat", arg: from };
    const payload = {
      message: {
        token: rec.token,
        notification: { title, body: text },
        data: {
          sound: "default",
          category: "wake",
          "thread-id": from.slice(0, 16),
          open: JSON.stringify(open),
        },
        android: {
          priority: "HIGH",
          collapse_key: from,
          notification: { sound: "default", tag: from.slice(0, 16), channel_id: "wake" },
        },
      },
    };
    const res = await request({
      url: "https://fcm.googleapis.com/v1/projects/" + project + "/messages:send",
      method: "POST",
      headers: { authorization: "Bearer " + access, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res || { status: 0, reason: "" };
  }

  async function deliver(rec, from, fromTid, kind) {
    if (platOf(rec) === "android") return deliverFcm(rec, from, fromTid, kind);
    return deliverApns(rec, from, fromTid, kind);
  }

  async function deliverApns(rec, from, fromTid, kind) {
    const keys = await env(["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_KEY_PEM"]);
    if (!keys.APNS_KEY_PEM || !keys.APNS_KEY_ID || !keys.APNS_TEAM_ID || !request) return { status: 0, reason: "noop" };
    const host = rec.env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
    const nowSec = Math.floor(now() / 1000);
    const jwt = await signJwt(keys.APNS_KEY_PEM, keys.APNS_KEY_ID, keys.APNS_TEAM_ID, nowSec);
    const payload = {
      aps: {
        alert: { title: String(fromTid || "").slice(0, 80) || from.slice(0, 8), body: kind === "call" ? "Incoming call" : "New message" },
        sound: "default",
        category: "wake",
        "thread-id": from.slice(0, 16),
      },
      open: { path: ["hub", "poc", "worldtalk"], cmd: kind === "call" ? "call" : "chat", arg: from },
    };
    const res = await request({
      url: host + "/3/device/" + rec.token,
      method: "POST",
      headers: {
        authorization: "bearer " + jwt,
        "apns-topic": rec.topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-collapse-id": from,
      },
      body: JSON.stringify(payload),
    });
    return res || { status: 0, reason: "" };
  }

  async function onWake(from, fromTid, frame) {
    const sender = String(from || "").toLowerCase();
    const to = String(frame && frame.to || "").toLowerCase();
    const kind = frame && frame.kind === "call" ? "call" : (frame && frame.kind === "chat" ? "chat" : "");
    if (!/^[0-9a-f]{64}$/.test(sender) || !/^[0-9a-f]{64}$/.test(to) || sender === to || !kind) { ignored.n++; return; }
    const row = regs.get(to);
    if (!row || !row.length) { ignored.n++; return; }
    const matched = [];
    for (const rec of row) {
      const h = await sha256hex(String(rec.salt) + sender);
      if (rec.allow.includes(h)) matched.push(rec);
    }
    if (!matched.length) { ignored.n++; return; }
    const t = now();
    const slot = senderSlot(sender, t);
    if (slot !== "ok") { ignored.n++; await save(); return; }
    if (!recipSlot(to, t)) { ignored.n++; await save(); return; }
    let delivered = false;
    for (const rec of matched) {
      const res = await deliver(rec, sender, fromTid, kind);
      if (badDevice(res, rec)) { dropToken(rec.token, rec.platform); continue; }
      if (res && res.status >= 200 && res.status < 300) { sentTo.n++; delivered = true; }
    }
    if (!delivered) ignored.n++;
    await save();
  }

  async function onFrame(from, tid, frame) {
    await ready;
    try {
      if (!frame || typeof frame !== "object") return;
      if (frame.t === "push.unreg") {
        const pub = String(from || "").toLowerCase();
        const row = regs.get(pub) || [];
        for (const rec of row) byToken.delete(tokenKey(rec));
        regs.delete(pub);
        await save();
        return;
      }
      if (frame.t === "push.reg") { await onReg(from, frame); return; }
      if (frame.t === "push.wake") { await onWake(from, tid, frame); return; }
    } catch { /* silent */ }
  }

  function stats() {
    let n = 0;
    for (const row of regs.values()) n += row.length;
    let liveBans = 0;
    const t = now();
    for (const until of bans.values()) if (until > t) liveBans++;
    return { registrations: n, sent: sentTo.n, ignored: ignored.n, bans: liveBans };
  }

  return { ready, onFrame, stats, _regs: regs, _bans: bans };
}

if (typeof module !== "undefined" && module.exports) module.exports = { createPushService, sha256hex };
