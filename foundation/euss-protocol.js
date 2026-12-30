// EUSS wire session: login, list, connect, bridge relay.
// No sockets. server.js and the Signal service program both drive this.
"use strict";

const LIST_CAP = 32;
const LOGIN_SKEW_MS = 5 * 60 * 1000;
const MSG_MAX = 32 * 1024;
const STUN_ICE = [{ urls: ["stun:stun.cloudflare.com:3478"] }];

function lim(now, windowMs, max) {
  const m = new Map();
  return (ip) => {
    const t = now();
    let a = m.get(ip);
    if (!a || t - a.t0 >= windowMs) { a = { t0: t, n: 0 }; m.set(ip, a); }
    if (++a.n > max) return false;
    if (m.size > 20000) for (const [k, v] of m) if (t - v.t0 >= windowMs) m.delete(k);
    return true;
  };
}

function createEuss(opts) {
  const o = opts || {};
  const now = o.now || (() => Date.now());
  const uid = o.uid || (() => Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2));
  const verify = o.verify;
  const bps = Math.max(512, (Number(o.bps) || 3072) | 0);
  const burst = bps * 2;
  const frameMax = Math.min(2048, bps);
  const stun = o.stun || STUN_ICE;
  const rlLogin = lim(now, 60000, 40);
  const rlList = lim(now, 60000, 40);
  const rlConn5 = lim(now, 5000, 20);
  const rlConn60 = lim(now, 60000, 200);
  const rlIce = lim(now, 60000, 30);
  const rlBridgeOpen = lim(now, 60000, 60);
  // Relay (offer/answer/ice/nx) is per pub, not per IP: many users share a NAT.
  // Burst covers a trickle spike plus the offer that follows it; refill is steady-state.
  const RELAY_BURST = 120;
  const RELAY_RATE = 40;
  const relayPubs = new Map();
  const rlRelayIp = lim(now, 1000, 400);
  function relayPubTake(pub) {
    const t = now();
    let b = relayPubs.get(pub);
    if (!b) b = { tokens: RELAY_BURST, t };
    else {
      b.tokens = Math.min(RELAY_BURST, b.tokens + Math.max(0, (t - b.t) / 1000) * RELAY_RATE);
      b.t = t;
    }
    relayPubs.set(pub, b);
    if (relayPubs.size > 20000) for (const [k, v] of relayPubs) if (t - v.t >= 60000) relayPubs.delete(k);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
  function relayPubGive(pub) {
    const b = relayPubs.get(pub);
    if (b) b.tokens = Math.min(RELAY_BURST, b.tokens + 1);
  }

  const sessions = new Map();
  const byTid = new Map();
  const usedLogin = new Map();
  const buckets = new Map();
  const bridges = new Map();
  const ipOf = new Map();
  const log = [];
  let bytesOut = 0;
  let loginOk = 0;

  function note(line) {
    log.push({ t: now(), line: String(line).slice(0, 180) });
    if (log.length > 80) log.shift();
  }
  function bridged(a, b) {
    const x = bridges.get(a), y = bridges.get(b);
    return !!(x && y && x.has(b) && y.has(a));
  }
  function linkBridge(a, b) {
    for (const [p, q] of [[a, b], [b, a]]) {
      let set = bridges.get(p);
      if (!set) { set = new Set(); bridges.set(p, set); }
      set.add(q);
    }
  }
  function unlinkBridge(a, b) {
    for (const [p, q] of [[a, b], [b, a]]) {
      const set = bridges.get(p);
      if (!set) continue;
      set.delete(q);
      if (!set.size) bridges.delete(p);
    }
  }
  function bridgePairs() {
    let n = 0;
    for (const set of bridges.values()) n += set.size;
    return n / 2;
  }
  function addS(s) {
    let set = byTid.get(s.tid);
    if (!set) { set = new Set(); byTid.set(s.tid, set); }
    set.add(s.sid);
  }
  function dropS(s) {
    const replies = [];
    const set = byTid.get(s.tid);
    if (set) { set.delete(s.sid); if (!set.size) byTid.delete(s.tid); }
    sessions.delete(s.sid);
    for (const peerSid of [...(bridges.get(s.sid) || [])]) {
      unlinkBridge(s.sid, peerSid);
      const peer = sessions.get(peerSid);
      if (peer) replies.push({ conn: peer.conn, msg: { type: "bridge_close", from: s.sid, pub: s.pub } });
    }
    buckets.delete(s.pub);
    return replies;
  }
  function paired(a, b) {
    return !!(a && b && a._want.has(b.pub) && b._want.has(a.pub));
  }
  function takeBytes(pub, n) {
    const t = now();
    let b = buckets.get(pub);
    if (!b) b = { tokens: burst, t };
    const elapsed = Math.max(0, (t - b.t) / 1000);
    b.tokens = Math.min(burst, b.tokens + elapsed * bps);
    b.t = t;
    if (n > b.tokens) { buckets.set(pub, b); return false; }
    b.tokens -= n;
    buckets.set(pub, b);
    return true;
  }
  function reply(conn, msg) { return [{ conn, msg }]; }
  function sessByConn(conn) {
    for (const s of sessions.values()) if (s.conn === conn) return s;
    return null;
  }

  async function message(conn, m) {
    if (!m || typeof m !== "object") return [];
    const ip = ipOf.get(conn) || "0.0.0.0";
    let sess = sessByConn(conn);

    if (m.type === "login") {
      if (!rlLogin(ip)) return reply(conn, { type: "err", code: "rate", op: "login" });
      const pub = String(m.pub || "");
      const tid = String(m.tid || "").trim();
      const t = Number(m.t);
      const sig = String(m.sig || "");
      if (!tid || !/^[0-9a-f]{64}$/i.test(pub) || !Number.isFinite(t)) {
        return reply(conn, { type: "err", code: "auth", op: "login" });
      }
      if (Math.abs(now() - t) > LOGIN_SKEW_MS) {
        return reply(conn, { type: "err", code: "expired", op: "login" });
      }
      const ukey = pub + "|" + tid + "|" + t + "|" + sig;
      if (usedLogin.has(ukey)) return reply(conn, { type: "err", code: "reuse", op: "login" });
      let ok = false;
      try { ok = !!(await Promise.resolve(verify(pub, "lt-euss:" + tid + ":" + t, sig))); } catch { ok = false; }
      if (!ok) return reply(conn, { type: "err", code: "auth", op: "login" });
      usedLogin.set(ukey, now() + LOGIN_SKEW_MS);
      if (sess) dropS(sess);
      sess = { conn, sid: uid(), pub, tid, ip, _want: new Set(), hb: now(), fg: false };
      sessions.set(sess.sid, sess);
      addS(sess);
      loginOk++;
      note("login " + tid);
      return reply(conn, { type: "ok", sid: sess.sid });
    }

    if (!sess) return reply(conn, { type: "err", code: "need_login" });
    sess.hb = now();

    if (m.type === "hello") return [];

    if (m.type === "state") { sess.fg = !!m.fg; return []; }

    if (m.type === "ice" && !m.to) {
      if (!rlIce(ip)) return reply(conn, { type: "err", code: "rate", op: "ice" });
      return reply(conn, { type: "ice", iceServers: stun, bridge: { bps, frameMax } });
    }

    if (m.type === "list") {
      if (!rlList(ip)) return reply(conn, { type: "err", code: "rate", op: "list" });
      const tid = String(m.tid || "").trim();
      const pubs = [];
      const seen = new Set();
      for (const sid of byTid.get(tid) || []) {
        if (pubs.length >= LIST_CAP) break;
        const s = sessions.get(sid);
        if (!s || seen.has(s.pub)) continue;
        seen.add(s.pub);
        pubs.push({ pub: s.pub, sid: s.sid });
      }
      return reply(conn, { type: "list", tid, pubs });
    }

    if (m.type === "connect") {
      if (!rlConn5(ip) || !rlConn60(ip)) return reply(conn, { type: "err", code: "rate", op: "connect" });
      const tid = String(m.tid || "").trim();
      const pub = String(m.pub || "");
      let target = null;
      for (const sid of byTid.get(tid) || []) {
        const s = sessions.get(sid);
        if (s && s.pub === pub) { target = s; break; }
      }
      if (!target) return reply(conn, { type: "err", code: "offline", op: "connect" });
      sess._want.add(target.pub);
      if (target._want.has(sess.pub)) {
        return [
          { conn, msg: { type: "paired", tid, pub: target.pub, sid: target.sid } },
          { conn: target.conn, msg: { type: "paired", tid: sess.tid, pub: sess.pub, sid: sess.sid } },
        ];
      }
      return [
        { conn: target.conn, msg: { type: "connect_req", from: sess.sid, pub: sess.pub, tid: sess.tid } },
        { conn, msg: { type: "connect_pend", tid, pub, sid: target.sid } },
      ];
    }

    if (m.type === "connect_ack") {
      if (!rlConn5(ip) || !rlConn60(ip)) return reply(conn, { type: "err", code: "rate", op: "connect" });
      const peer = sessions.get(m.from);
      if (!peer) return [];
      if (!peer._want.has(sess.pub)) return reply(conn, { type: "err", code: "need_pair", op: "connect_ack" });
      sess._want.add(peer.pub);
      peer._want.add(sess.pub);
      return [
        { conn, msg: { type: "paired", tid: peer.tid, pub: peer.pub, sid: peer.sid } },
        { conn: peer.conn, msg: { type: "paired", tid: sess.tid, pub: sess.pub, sid: sess.sid } },
      ];
    }

    if (m.type === "bridge_open") {
      if (!rlBridgeOpen(ip)) return reply(conn, { type: "err", code: "rate", op: "bridge_open" });
      const to = sessions.get(m.to);
      if (!to) return reply(conn, { type: "err", code: "offline", op: "bridge_open" });
      if (!paired(sess, to)) return reply(conn, { type: "err", code: "need_pair", op: "bridge_open" });
      linkBridge(sess.sid, to.sid);
      note("bridge " + sess.sid.slice(0, 6) + " " + to.sid.slice(0, 6));
      return [
        { conn, msg: { type: "bridge_ok", to: to.sid, pub: to.pub, bps } },
        { conn: to.conn, msg: { type: "bridge_ok", to: sess.sid, pub: sess.pub, bps, from: sess.sid } },
      ];
    }

    if (m.type === "bridge") {
      const to = sessions.get(m.to);
      if (!to) return reply(conn, { type: "err", code: "offline", op: "bridge", to: m.to });
      if (!bridged(sess.sid, to.sid)) return reply(conn, { type: "err", code: "need_bridge", op: "bridge", to: m.to });
      const b64 = String(m.b64 || "");
      if (!b64 || b64.length > Math.ceil(frameMax * 4 / 3) + 8) return reply(conn, { type: "err", code: "frame", op: "bridge" });
      let raw;
      try { raw = decodeB64(b64); }
      catch { return reply(conn, { type: "err", code: "frame", op: "bridge" }); }
      if (!raw) return reply(conn, { type: "err", code: "frame", op: "bridge" });
      const approx = Math.floor(b64.length * 3 / 4);
      if (approx > frameMax) return reply(conn, { type: "err", code: "frame", op: "bridge" });
      if (!takeBytes(sess.pub, approx)) return reply(conn, { type: "err", code: "rate", op: "bridge", bps });
      bytesOut += approx;
      return reply(to.conn, { type: "bridge", from: sess.sid, pub: sess.pub, b64 });
    }

    if (m.type === "bridge_close") {
      const mine = bridges.get(sess.sid);
      if (!mine) return [];
      const targets = m.to ? (mine.has(m.to) ? [m.to] : []) : [...mine];
      const out = [];
      for (const peerSid of targets) {
        unlinkBridge(sess.sid, peerSid);
        const peer = sessions.get(peerSid);
        if (peer) out.push({ conn: peer.conn, msg: { type: "bridge_close", from: sess.sid, pub: sess.pub } });
      }
      return out;
    }

    if ((m.type === "offer" || m.type === "answer" || m.type === "ice" || m.type === "nx") && m.to) {
      const pub = String(sess.pub || "");
      if (!relayPubTake(pub)) return [];
      if (!rlRelayIp(ip)) { relayPubGive(pub); return []; }
      const to = sessions.get(m.to);
      if (!to) return [];
      if (!paired(sess, to)) return reply(conn, { type: "err", code: "need_pair", op: m.type });
      return reply(to.conn, Object.assign({}, m, { from: sess.sid }));
    }
    return [];
  }

  return {
    open(conn, ip) { ipOf.set(conn, String(ip || "0.0.0.0")); },
    message,
    close(conn) {
      ipOf.delete(conn);
      const s = sessByConn(conn);
      return s ? dropS(s) : [];
    },
    sweep() {
      const t = now();
      for (const [k, exp] of usedLogin) if (t > exp) usedLogin.delete(k);
    },
    health() {
      return {
        ok: true, service: "euss", sessions: sessions.size, bps, frameMax,
        bridges: bridgePairs(), bytesOut, loginOk, log: log.slice(-40),
      };
    },
    ipOf(pub) {
      const want = String(pub || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(want)) return "";
      let ip = "";
      for (const s of sessions.values()) {
        if (String(s.pub || "").toLowerCase() === want && s.ip) ip = String(s.ip);
      }
      return ip;
    },
  };
}

function decodeB64(b64) {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    if (!buf.length && b64) return null;
    return buf;
  }
  const bin = atob(b64);
  return bin.length ? bin : null;
}

const api = { createEuss, LIST_CAP, LOGIN_SKEW_MS, MSG_MAX, STUN_ICE };
if (typeof module === "object" && module.exports) module.exports = api;
