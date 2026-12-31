// foundation/native-host.js — EUSNative host contract on Node sockets (NW.js, station/server
// nodes, local probes). Same contract as any native shell's bridge (e.g. an iOS NativeTransport):
//   on(type, fn) → off · invoke(method, params) · p2p.{listen, dial, send, sendBin, close}
//   events: p2p.open {conn, inbound} · p2p.msg {conn, b64|bin} · p2p.close {conn}
//           p2p.drain {conn, pending} · p2p.path {}
// Wire: 4-byte little-endian length per message. The page never sees the prefix, so every
// host delivers exactly the byte-blobs it was handed — DataChannel message semantics.
// `sendBin` / `bin` is the zero-base64 lane; hosts that cannot pass bytes (WKWebView) omit it.
// UDP uses the same logical frames, fragmented inside the host (7-byte header per datagram).
"use strict";
const net = require("net");
const dgram = require("dgram");
const os = require("os");

const MAX_FRAME = 8 << 20;
const PATH_POLL_MS = 5000;
const UDP_VER = 2;
const UDP_HDR = 7;
const UDP_DG_MAX = 1200;
const UDP_RX_MAX = 8;
const UDP_RX_TTL = 30000;

function localAddrs(opts) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.internal && !opts.loopback) continue;
      const ip = String(a.address || "").split("%")[0];
      if (!ip || ip.startsWith("fe80")) continue;
      if (a.family === "IPv6" || a.family === 6) out.unshift(ip); else out.push(ip);
    }
  }
  if (opts.loopback && !out.includes("127.0.0.1")) out.push("127.0.0.1");
  return out;
}

/**
 * opts.loopback: advertise 127.0.0.1 / ::1 (local probes, single-machine meshes).
 * opts.addrs: fixed candidate list (overrides interface scan, e.g. a station's public IP).
 * opts.bin: offer the zero-base64 lane (default true).
 * opts.udp: bind a UDP lane alongside TCP (default true on Node).
 */
function createNativeHost(opts = {}) {
  const listeners = Object.create(null);
  const conns = new Map(); // conn → tcp state
  const udpConns = new Map(); // conn → udp state
  let server = null;
  let port = 0;
  let udpSock = null;
  let udpPort = 0;
  let seq = 0;
  let udpMsgSeq = 0;
  let lastPath = "";
  const useBin = opts.bin !== false;
  const useUdp = opts.udp !== false;

  const fire = (m) => setImmediate(() => { for (const fn of listeners[m.type] || []) { try { fn(m); } catch (_) {} } });
  const candidates = () => (Array.isArray(opts.addrs) ? opts.addrs.slice() : localAddrs(opts));

  function drainSoon(id, c, map) {
    if (c.drainTimer) return;
    c.drainTimer = setImmediate(() => {
      c.drainTimer = null;
      if (map.has(id)) for (const fn of listeners["p2p.drain"] || []) {
        try { fn({ type: "p2p.drain", conn: id, pending: c.pending }); } catch (_) {}
      }
    });
  }

  function deliverPayload(id, payload) {
    if (useBin) fire({ type: "p2p.msg", conn: id, bin: new Uint8Array(payload) });
    else fire({ type: "p2p.msg", conn: id, b64: payload.toString("base64") });
  }

  function adopt(id, sock, inbound) {
    const c = { kind: "tcp", sock, buf: Buffer.alloc(0), pending: 0, drainTimer: null, open: false };
    conns.set(id, c);
    sock.setNoDelay(true);
    const opened = () => { c.open = true; fire({ type: "p2p.open", conn: id, inbound }); };
    if (inbound) opened(); else sock.once("connect", opened);
    sock.on("data", (chunk) => {
      c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk;
      while (c.buf.length >= 4) {
        const len = c.buf.readUInt32LE(0);
        if (len > MAX_FRAME) { sock.destroy(); return; }
        if (c.buf.length < 4 + len) break;
        const payload = c.buf.subarray(4, 4 + len);
        c.buf = c.buf.subarray(4 + len);
        deliverPayload(id, payload);
      }
    });
    const gone = () => {
      if (!conns.has(id)) return;
      conns.delete(id);
      if (c.drainTimer) clearImmediate(c.drainTimer);
      fire({ type: "p2p.close", conn: id });
    };
    sock.on("close", gone);
    sock.on("error", () => sock.destroy());
  }

  // An outbound UDP conn stays closed until the far host acks a probe: UDP "dial" proves
  // nothing, and the page adopts the first conn that opens.
  function adoptUdp(id, remote, inbound, probing) {
    let c = udpConns.get(id);
    if (!c) {
      c = {
        kind: "udp", remote, pending: 0, drainTimer: null, open: !probing,
        rx: new Map(), buf: Buffer.alloc(0), msgId: 0,
      };
      udpConns.set(id, c);
      if (c.open) fire({ type: "p2p.open", conn: id, inbound: !!inbound });
    } else if (remote) c.remote = remote;
    return c;
  }

  function openUdp(id, c) {
    if (c.open) return;
    c.open = true;
    fire({ type: "p2p.open", conn: id, inbound: false });
  }

  function probeUdp(id, c) {
    const probe = Buffer.alloc(UDP_HDR);
    probe[0] = UDP_VER;
    const tries = [0, 300, 1000, 2500];
    for (const ms of tries) {
      setTimeout(() => {
        if (c.open || udpConns.get(id) !== c || !udpSock) return;
        try { udpSock.send(probe, c.remote.port, c.remote.address); } catch (_) {}
      }, ms);
    }
  }

  function udpEmitFrame(id, c, frameBuf) {
    c.buf = c.buf.length ? Buffer.concat([c.buf, frameBuf]) : frameBuf;
    while (c.buf.length >= 4) {
      const len = c.buf.readUInt32LE(0);
      if (len > MAX_FRAME) { c.buf = Buffer.alloc(0); return; }
      if (c.buf.length < 4 + len) break;
      const payload = c.buf.subarray(4, 4 + len);
      c.buf = c.buf.subarray(4 + len);
      deliverPayload(id, payload);
    }
  }

  function onUdpDatagram(msg, rinfo) {
    if (msg.length < UDP_HDR || msg[0] !== UDP_VER) return;
    const msgId = msg.readUInt16LE(1);
    const idx = msg.readUInt16LE(3);
    const cnt = msg.readUInt16LE(5);
    const chunk = msg.subarray(UDP_HDR);
    const remoteKey = rinfo.address + ":" + rinfo.port;
    let id = null;
    for (const [cid, st] of udpConns) {
      if (st.remote && st.remote.address === rinfo.address && st.remote.port === rinfo.port) {
        id = cid; break;
      }
    }
    if (cnt === 0) {
      // Reachability probe from a dialer (iOS host waits for this before opening its pipe).
      if (msgId === 0 && udpSock) {
        const ack = Buffer.alloc(UDP_HDR);
        ack[0] = UDP_VER;
        ack.writeUInt16LE(1, 1);
        udpSock.send(ack, rinfo.port, rinfo.address);
      }
      if (msgId === 1 && id) openUdp(id, udpConns.get(id));
      return;
    }
    if (!id) id = "udp-in-" + remoteKey.replace(/[^\w.-]/g, "_");
    const c = adoptUdp(id, { address: rinfo.address, port: rinfo.port }, !udpConns.has(id));
    openUdp(id, c);
    let rx = c.rx.get(msgId);
    if (!rx) {
      const now = Date.now();
      for (const [k, v] of c.rx) {
        if (now - v.ts > UDP_RX_TTL) c.rx.delete(k);
      }
      if (c.rx.size >= UDP_RX_MAX) {
        const oldest = c.rx.keys().next().value;
        if (oldest !== undefined) c.rx.delete(oldest);
      }
      rx = { parts: new Array(cnt), got: 0, ts: now };
      c.rx.set(msgId, rx);
    }
    if (rx.parts[idx]) return;
    rx.parts[idx] = chunk;
    rx.got++;
    if (rx.got < cnt) return;
    c.rx.delete(msgId);
    const frame = Buffer.concat(rx.parts);
    udpEmitFrame(id, c, frame);
  }

  function writeTcp(id, payload) {
    const c = conns.get(id);
    if (!c || c.sock.destroyed) return { ok: false };
    const head = Buffer.alloc(4);
    head.writeUInt32LE(payload.length, 0);
    c.pending += payload.length;
    c.sock.write(head);
    c.sock.write(payload, () => {
      c.pending = Math.max(0, c.pending - payload.length);
      drainSoon(id, c, conns);
    });
    return { ok: true };
  }

  function writeUdp(id, payload) {
    const c = udpConns.get(id);
    if (!c || !c.remote || !udpSock) return { ok: false };
    const frame = Buffer.concat([Buffer.alloc(4), payload]);
    frame.writeUInt32LE(payload.length, 0);
    const chunkMax = UDP_DG_MAX - UDP_HDR;
    const msgId = (++udpMsgSeq) & 0xffff;
    const cnt = Math.max(1, Math.ceil(frame.length / chunkMax));
    c.pending += payload.length;
    for (let i = 0; i < cnt; i++) {
      const slice = frame.subarray(i * chunkMax, Math.min(frame.length, (i + 1) * chunkMax));
      const dg = Buffer.alloc(UDP_HDR + slice.length);
      dg[0] = UDP_VER;
      dg.writeUInt16LE(msgId, 1);
      dg.writeUInt16LE(i, 3);
      dg.writeUInt16LE(cnt, 5);
      slice.copy(dg, UDP_HDR);
      udpSock.send(dg, c.remote.port, c.remote.address);
    }
    c.pending = Math.max(0, c.pending - payload.length);
    drainSoon(id, c, udpConns);
    return { ok: true };
  }

  function write(id, payload) {
    if (udpConns.has(id)) return writeUdp(id, payload);
    return writeTcp(id, payload);
  }

  let listening = null;
  const p2p = {
    listen() {
      if (!listening) {
        listening = new Promise((resolve) => {
          server = net.createServer((sock) => adopt("in-" + (++seq), sock, true));
          server.on("error", () => resolve(false));
          server.listen({ port: opts.port || 0, host: "::", ipv6Only: false }, () => {
            port = server.address().port;
            if (useUdp) {
              udpSock = dgram.createSocket("udp4");
              udpSock.on("message", onUdpDatagram);
              udpSock.on("error", () => {});
              udpSock.bind(0, () => {
                udpPort = udpSock.address().port;
                resolve(true);
              });
            } else resolve(true);
          });
        });
      }
      return listening.then((ok) => {
        if (!ok) return { ok: false };
        const addrs = candidates();
        const out = { ok: true, proto: "tcp", port, addrs };
        if (useUdp && udpPort) {
          out.udp = { proto: "udp", port: udpPort, addrs };
        }
        return out;
      });
    },
    dial(conn, host, p, proto) {
      const pr = String(proto || "tcp").toLowerCase();
      if (pr === "udp" && useUdp && udpSock) {
        if (!udpConns.has(conn)) probeUdp(conn, adoptUdp(conn, { address: host, port: p | 0 }, false, true));
        return Promise.resolve({ ok: true, conn, proto: "udp" });
      }
      if (!conns.has(conn)) adopt(conn, net.connect({ host, port: p }), false);
      return Promise.resolve({ ok: true, conn, proto: "tcp" });
    },
    send(conn, b64) { return Promise.resolve(write(conn, Buffer.from(String(b64 || ""), "base64"))); },
    sendBin(conn, u8) { return Promise.resolve(write(conn, Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength))); },
    close(conn) {
      const tc = conns.get(conn);
      if (tc) tc.sock.destroy();
      if (udpConns.has(conn)) {
        const uc = udpConns.get(conn);
        if (uc && uc.drainTimer) clearImmediate(uc.drainTimer);
        udpConns.delete(conn);
        fire({ type: "p2p.close", conn });
      }
      return Promise.resolve({ ok: true });
    },
  };
  if (!useBin) delete p2p.sendBin;

  const pathTimer = setInterval(() => {
    const now = candidates().join(",");
    if (lastPath && now !== lastPath) fire({ type: "p2p.path" });
    lastPath = now;
    const t = Date.now();
    for (const c of udpConns.values()) {
      for (const [mid, rx] of [...c.rx.entries()]) {
        if (t - rx.ts > UDP_RX_TTL) c.rx.delete(mid);
      }
    }
  }, PATH_POLL_MS);
  if (pathTimer.unref) pathTimer.unref();
  lastPath = candidates().join(",");

  const caps = ["p2p.tcp", "p2p.lan", ...(useBin ? ["p2p.bin"] : []), ...(useUdp ? ["p2p.udp"] : [])];
  const methods = {
    ping: () => ({ pong: true, t: Date.now() }),
    info: () => ({
      puppet: true, platform: "node", version: process.versions.node,
      capabilities: caps,
    }),
    "p2p.listen": () => p2p.listen(),
    "p2p.dial": (q) => p2p.dial(q.conn, q.host, q.port, q.proto),
    "p2p.send": (q) => p2p.send(q.conn, q.b64),
    "p2p.close": (q) => p2p.close(q.conn),
  };
  if (useBin) methods["p2p.sendBin"] = (q) => p2p.sendBin(q.conn, q.bin);

  return {
    puppet: true,
    p2p,
    on(type, fn) {
      (listeners[type] || (listeners[type] = [])).push(fn);
      return () => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); };
    },
    invoke(method, params) {
      const fn = methods[method];
      if (!fn) return Promise.reject(new Error("unknown method: " + method));
      try { return Promise.resolve(fn(params || {})); } catch (e) { return Promise.reject(e); }
    },
    info() { return this.invoke("info"); },
    shutdown() {
      clearInterval(pathTimer);
      for (const c of conns.values()) c.sock.destroy();
      conns.clear();
      udpConns.clear();
      if (udpSock) { try { udpSock.close(); } catch {} udpSock = null; }
      if (server) server.close();
      server = null;
    },
  };
}

module.exports = { createNativeHost };
