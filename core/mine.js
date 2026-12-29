// core/mine.js — one identity across own devices (self) and granted devices (thing).
// Reuses existing primitives: Port selfMesh, Activity live/notify, Key grants/revokes, QR.
//   self  — holds my identity key; syncs via Port _myStance(me) + Live.
//   thing — holds its own key + a scoped key.grant from me (on/can/until); cut off by key.revoke.
// Both forms are equal choices. Changes emit event "mine".
(function __lt_core_mine(){
  const MINE_SEG = "mine";
  const PREFIX = "eus-mine:";
  const CODE_MAX = 16384;
  const INVITE_TTL_MS = 15 * 60 * 1000;
  const CLAIM_WAIT_MS = 10000;
  const PUB_RE = /^[0-9a-f]{64}$/;
  const CATALOG_ROOTS = new Set(["hub", "store", "topic"]);
  const STAR_ROOTS = ["contact", "profile", "topic", "hub", "store", "key"];

  const L = () => window.LT;
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n || 120);
  const toSegs = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map((x) => String(x).trim()).filter(Boolean);
  const under = (p, base) => base === "*" || p === base || p.startsWith(base + "/");

  function normOn(v) {
    if (v == null || v === "") return [];
    if (v === "*") return ["*"];
    const arr = (Array.isArray(v) ? v : [v]).map((x) => {
      if (x === "*") return "*";
      return toSegs(x).join("/");
    }).filter(Boolean);
    if (!arr.length) return [];
    if (arr.includes("*")) return ["*"];
    return [...new Set(arr)].sort().slice(0, 16);
  }
  function normCan(v) {
    if (v == null || v === "") return [];
    if (v === "*") return ["*"];
    const arr = (Array.isArray(v) ? v : [v]).map(lc).filter((x) => x === "*" || /^[a-z][a-z0-9-]{0,31}$/.test(x));
    if (!arr.length) return [];
    if (arr.includes("*")) return ["*"];
    return [...new Set(arr)].sort().slice(0, 16);
  }
  function canWriteVerbs(can) {
    const list = Array.isArray(can) ? can : [];
    return list.includes("*") || list.includes("write") || list.includes("answer");
  }
  function canAnswerVerbs(can) {
    const list = Array.isArray(can) ? can : [];
    return list.includes("*") || list.includes("answer") || list.includes("write");
  }

  function encodeCode(payload) {
    const b = U().b64(U().utf8(U().canon(payload)));
    return PREFIX + b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decodeCode(raw) {
    if (raw && typeof raw === "object") return raw;
    let s = String(raw == null ? "" : raw).trim();
    if (s.startsWith(PREFIX)) s = s.slice(PREFIX.length);
    if (!s || s.length > CODE_MAX) return null;
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    try { return JSON.parse(U().text(U().unb64(s))); } catch { return null; }
  }
  function makeQrSvg(text) {
    try {
      if (L().QR && typeof L().QR.svg === "function" && typeof window !== "undefined" && typeof window.qrcode === "function") {
        return L().QR.svg(text, 200);
      }
    } catch {}
    return null;
  }

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        pending: new Map(),     // inviteId -> { id, nonce, label, role, on, can, until, createdAt, expAt, used }
        claiming: new Map(),    // inviteId -> { resolve, reject, timer }
        peerMeta: new Map(),    // linkKey -> { id, pub, kind, label, seen, holds, roots }
        seenMoves: new Set(),   // move ids already emitted
        waitMoves: new Set(),   // blob hashes of move-* claims awaiting body
        owner: null,            // thing-side owner binding
        unsubs: [],
      };
      S.set(k, s);
    }
    return s;
  }

  function myDevId(k) {
    return (L().Activity && typeof L().Activity.deviceId === "function") ? L().Activity.deviceId(k) : (k._deviceId || "d0");
  }
  function myDevLabel(k) {
    return (L().Activity && typeof L().Activity.deviceLabel === "function") ? L().Activity.deviceLabel(k) : (k._deviceLabel || "Device");
  }
  function linkKeyOf(k, peer) {
    if (!peer || !peer.pub) return "";
    return (peer.pub === k.id.pubHex && peer.sid) ? (peer.pub + "#" + peer.sid) : peer.pub;
  }
  function authedPeers(k) {
    if (!k.p2p) return [];
    if (typeof k.p2p.authedPeers === "function") return k.p2p.authedPeers();
    return [...(k.p2p.byPub ? k.p2p.byPub.values() : [])].filter((p) => p && p.authed && p.pub);
  }
  function mineRoot(k) { return [...k.trust.activityHome(), MINE_SEG]; }
  function thingDocPath(k, pub) { return [...mineRoot(k), lc(pub)]; }
  function notifyRoot(k) { return [...k.trust.activityHome(), (L().NOTIFY_SEG || "notify")]; }

  async function localHolds(k) {
    const stL = k.ledger && typeof k.ledger.stats === "function" ? await k.ledger.stats() : null;
    const bytes = k.blobs && typeof k.blobs.totalBytes === "function" ? await k.blobs.totalBytes() : 0;
    return {
      holds: { claims: stL ? stL.claims : 0, bytes: bytes | 0 },
      roots: stL ? stL.roots : {},
    };
  }

  function computeBehind(myStats, remote) {
    if (!remote) return null;
    const rRoots = remote.roots && typeof remote.roots === "object" ? remote.roots : null;
    const rClaims = remote.holds && typeof remote.holds.claims === "number" ? remote.holds.claims : null;
    if (rRoots && Object.keys(rRoots).length) {
      let missing = 0;
      let diff = false;
      const myRoots = (myStats && myStats.roots) || {};
      const keys = new Set([...Object.keys(myRoots), ...Object.keys(rRoots)]);
      for (const root of keys) {
        const a = myRoots[root] || { count: 0, xor: "00000000000000000000000000000000" };
        const b = rRoots[root] || { count: 0, xor: "00000000000000000000000000000000" };
        if (a.count > b.count) missing += (a.count - b.count);
        if (a.count !== b.count || a.xor !== b.xor) diff = true;
      }
      if (!diff) return 0;
      return missing > 0 ? missing : 1;
    }
    if (rClaims != null) {
      const mine = myStats && myStats.holds ? myStats.holds.claims : 0;
      return Math.max(0, mine - rClaims);
    }
    return null;
  }

  // ---- lightweight mine.hi presence exchange over authenticated P2P -------------------------
  async function sendHi(k, peer) {
    if (!peer || !peer.authed || typeof peer.send !== "function" || !k.id) return;
    const isSelf = peer.pub === k.id.pubHex;
    const s = st(k);
    const isOwner = !!(s.owner && s.owner.owner === peer.pub);
    let isThing = false;
    if (!isSelf && !isOwner) {
      const doc = await k.db.resolveJSON(thingDocPath(k, peer.pub)).catch(() => null);
      isThing = !!(doc && doc.pub === peer.pub);
    }
    if (!isSelf && !isOwner && !isThing) return;
    const h = await localHolds(k);
    try {
      peer.send({
        t: "mine.hi",
        id: isOwner ? k.id.pubHex : myDevId(k),
        kind: isOwner ? "thing" : "self",
        label: (isOwner && s.owner && s.owner.label) ? s.owner.label : myDevLabel(k),
        holds: h.holds,
        roots: isSelf ? h.roots : undefined,
        ts: U().now(),
      });
    } catch {}
  }

  // ---- open/close path laws for a thing role ------------------------------------------------
  function lawTargets(on) {
    const list = normOn(on);
    if (list.includes("*")) return STAR_ROOTS.map((r) => [r]);
    return list.map((p) => toSegs(p)).filter((segs) => segs.length > 0);
  }
  async function openRolePaths(k, role, on, can, isHolderSide) {
    const write = canWriteVerbs(can);
    const mode = isHolderSide ? (write ? "E" : "R") : (write ? "E" : "S");
    for (const segs of lawTargets(on)) {
      const xfer = CATALOG_ROOTS.has(segs[0]) && segs.length === 1 ? "L" : "D";
      await k.trust.setTagLaw(segs, role, { mode, freq: 300, xfer, audit: "O" });
    }
  }
  async function closeRolePaths(k, role) {
    const doc = await k.trust.readPolicyDoc().catch(() => ({}));
    let dirty = false;
    for (const [pathKey, raw] of Object.entries(obj(doc))) {
      if (!Array.isArray(raw)) continue;
      const kept = raw.filter((s) => {
        const t = L().parsePathTag(s);
        return !(t && t.tag === role);
      });
      if (kept.length !== raw.length) {
        if (kept.length) doc[pathKey] = kept;
        else delete doc[pathKey];
        dirty = true;
      }
    }
    if (dirty) {
      await k.trust.writePolicyDoc(doc);
      await k.trust.reconcileDerived();
    }
  }

  /** Drop Port jobs & live sessions for a revoked thing immediately. */
  async function severThingOnPort(k, pub) {
    if (!k.port || !pub) return;
    const p = lc(pub);
    for (const [jk, j] of [...k.port._jobs.entries()]) {
      if (j.peer === p) k.port._jobs.delete(jk);
    }
    k.port._jobsByPeer.delete(p);
    k.port._sticky.delete(p);
    const livePeer = k.p2p && k.p2p.byPub ? k.p2p.byPub.get(p) : null;
    if (livePeer && livePeer.authed) {
      const sess = k.port._sessions.get(p);
      if (sess && !sess.done) {
        await k.port._sendPolicy(livePeer, { full: true }).catch(() => {});
        k.port._end(livePeer);
      } else if (k.greet && typeof k.greet.nudge === "function") {
        k.greet.nudge(p);
      }
    }
  }

  // ---- devices() ----------------------------------------------------------------------------
  async function devices(k) {
    const s = st(k);
    const me = k.id.pubHex;
    const myId = myDevId(k);
    const myLabel = myDevLabel(k);
    const mineStats = await localHolds(k);
    const now = U().now();
    const out = [];
    const seenSelf = new Map();

    // 1. This device (here)
    seenSelf.set(myId, {
      id: myId, label: myLabel, kind: "self", here: true, online: true,
      seen: now, behind: 0, holds: mineStats.holds,
    });

    // 2. Live self peers currently authed
    const onlineSelfIds = new Set([myId]);
    const onlinePubs = new Set();
    for (const p of authedPeers(k)) {
      if (p.pub !== me) { onlinePubs.add(lc(p.pub)); continue; }
      const lk = linkKeyOf(k, p);
      const pm = s.peerMeta.get(lk);
      const devId = (pm && pm.id) || p._mineDev || p.sid || "";
      if (!devId || devId === myId) continue;
      onlineSelfIds.add(devId);
      seenSelf.set(devId, {
        id: devId,
        label: (pm && pm.label) || "Device",
        kind: "self",
        here: false,
        online: true,
        seen: (pm && pm.seen) || now,
        behind: computeBehind(mineStats, pm),
        holds: (pm && pm.holds) || { claims: 0, bytes: 0 },
      });
    }

    // 3. Self devices from signed activity/<me>/live/<dev>
    const liveBase = [...k.trust.activityHome(), "live"];
    for (const dev of await k.ledger.childrenOf(liveBase).catch(() => [])) {
      if (!dev || dev === myId) continue;
      const doc = await k.db.resolveJSON([...liveBase, dev]).catch(() => null);
      if (!doc || typeof doc !== "object") continue;
      const prev = seenSelf.get(dev);
      const isOnline = onlineSelfIds.has(dev);
      const holds = (prev && prev.holds && (prev.holds.claims || prev.holds.bytes))
        ? prev.holds
        : (doc.holds && typeof doc.holds === "object"
          ? { claims: Number(doc.holds.claims) || 0, bytes: Number(doc.holds.bytes) || 0 }
          : { claims: 0, bytes: 0 });
      const seen = Math.max(prev ? prev.seen : 0, Number(doc.ts) || 0);
      const remoteRef = (prev && prev.behind != null) ? null : { holds: doc.holds || null, roots: doc.roots || null };
      const behind = prev && prev.behind != null ? prev.behind : computeBehind(mineStats, remoteRef);
      seenSelf.set(dev, {
        id: dev,
        label: (prev && prev.label && prev.label !== "Device") ? prev.label : str(doc.label || "Device", 60),
        kind: "self",
        here: false,
        online: isOnline,
        seen,
        behind,
        holds,
      });
    }
    for (const row of seenSelf.values()) out.push(row);

    // 4. Thing devices from activity/<me>/mine/<pub> and live key.issued() grants
    const seenThings = new Map();
    const issued = k._svc && k._svc.has("key") ? await k.call("key.issued").catch(() => []) : [];
    const byPubGrant = new Map();
    for (const g of issued) {
      if (!g || !PUB_RE.test(g.sub || "")) continue;
      if (!byPubGrant.has(g.sub) || (g.ok && !byPubGrant.get(g.sub).ok)) byPubGrant.set(g.sub, g);
    }
    for (const sub of await k.ledger.childrenOf(mineRoot(k)).catch(() => [])) {
      const pub = lc(sub);
      if (!PUB_RE.test(pub)) continue;
      const doc = await k.db.resolveJSON(thingDocPath(k, pub)).catch(() => null);
      if (!doc || typeof doc !== "object") continue;
      const g = issued.find((x) => x.sub === pub && x.role === doc.role) || byPubGrant.get(pub) || null;
      const pm = s.peerMeta.get(pub);
      seenThings.set(pub, {
        id: pub,
        label: str(doc.label || (g && g.note) || "Thing", 60),
        kind: "thing",
        here: false,
        online: onlinePubs.has(pub),
        seen: Math.max(pm ? pm.seen : 0, Number(doc.addedAt) || 0, g ? (g.ts || 0) : 0),
        behind: null,
        grant: {
          path: (g && g.path) || doc.grantPath || ["key", k.id.traceid, me, "to", pub, doc.role || "thing"],
          role: (g && g.role) || doc.role || "",
          on: (g && g.on) || doc.on || ["*"],
          can: (g && g.can) || doc.can || ["*"],
          until: (g && g.exp) != null ? g.exp : (Number(doc.until) || 0),
          ok: g ? !!g.ok : false,
        },
        holds: (pm && pm.holds) || { claims: 0, bytes: 0 },
      });
    }
    // Include any thing-* grants issued directly via key.grant even if no mine doc yet
    for (const g of issued) {
      if (!g || !g.ok || !String(g.role || "").startsWith("thing-") || seenThings.has(g.sub)) continue;
      const pm = s.peerMeta.get(g.sub);
      seenThings.set(g.sub, {
        id: g.sub,
        label: str(g.note || "Thing", 60),
        kind: "thing",
        here: false,
        online: onlinePubs.has(g.sub),
        seen: Math.max(pm ? pm.seen : 0, g.ts || 0),
        behind: null,
        grant: { path: g.path, role: g.role, on: g.on, can: g.can, until: g.exp || 0, ok: !!g.ok },
        holds: (pm && pm.holds) || { claims: 0, bytes: 0 },
      });
    }
    for (const row of seenThings.values()) out.push(row);

    out.sort((a, b) => (a.here ? -1 : b.here ? 1 : (a.kind === b.kind ? (b.seen - a.seen) : (a.kind === "self" ? -1 : 1))));
    return out;
  }

  // ---- add() & take() (one-time code / QR for a thing's own granted key) --------------------
  async function add(k, p) {
    const o = obj(p);
    const label = str(o.label || "Thing", 60) || "Thing";
    const on = normOn(o.on);
    const can = normCan(o.can);
    if (!on.length) throw new Error("mine.add requires on paths");
    if (!can.length) throw new Error("mine.add requires can verbs");
    const now = U().now();
    const until = o.until != null && Number(o.until) > 0
      ? Math.floor(Number(o.until))
      : (o.ttl != null && Number(o.ttl) > 0 ? now + Math.floor(Number(o.ttl)) : 0);
    const rand = U().uid().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8);
    const id = "t" + rand;
    const role = ("thing-" + rand).slice(0, 32);
    const nonceBytes = new Uint8Array(16);
    crypto.getRandomValues(nonceBytes);
    const nonce = U().hex(nonceBytes);
    const inv = {
      id, nonce, label, role, on, can, until,
      createdAt: now, expAt: now + (Number(o.inviteTtl) > 0 ? Number(o.inviteTtl) : INVITE_TTL_MS),
      used: false,
    };
    st(k).pending.set(id, inv);
    if (k.local) await k.local.set(["mine", "pending", id], inv).catch(() => {});
    const payload = {
      v: 1, t: "mine.add", id, nonce,
      iss: k.id.pubHex, tid: k.id.traceid,
      label, on, can, until,
    };
    const code = encodeCode(payload);
    const qr = makeQrSvg(code);
    return { id, code, qr, label, on, can, until, role };
  }

  async function loadPending(k, id) {
    const s = st(k);
    let inv = s.pending.get(id);
    if (!inv && k.local) {
      inv = await k.local.get(["mine", "pending", id]).catch(() => null);
      if (inv) s.pending.set(id, inv);
    }
    return inv || null;
  }

  async function onClaimFrame(k, peer, h) {
    if (!peer || !peer.authed || !PUB_RE.test(lc(peer.pub))) return;
    const id = String(h.id || "");
    const replyErr = (why) => { try { peer.send({ t: "mine.granted", id, ok: false, why }); } catch {} };
    if (lc(peer.pub) === k.id.pubHex) return replyErr("same identity key");
    const inv = await loadPending(k, id);
    if (!inv) return replyErr("unknown code");
    if (inv.used) return replyErr("code already used");
    if (inv.expAt && U().now() > inv.expAt) return replyErr("code expired");
    if (String(h.nonce || "") !== inv.nonce) return replyErr("invalid code");

    // Mark used before any await so concurrent replay cannot succeed.
    inv.used = true;
    if (k.local) await k.local.set(["mine", "pending", id], inv).catch(() => {});

    const sub = lc(peer.pub);
    const subTid = str(peer.traceid || h.tid || ("thing-" + sub.slice(0, 8)), 80);
    const g = await k.call("key.grant", {
      to: sub, tid: subTid, role: inv.role,
      on: inv.on, can: inv.can, exp: inv.until, depth: 0, note: inv.label,
    });
    // Tag & open granted paths immediately so Port builds jobs on the very next frame.
    await k.trust.tagUser(inv.role, sub, { traceid: subTid });
    await openRolePaths(k, inv.role, inv.on, inv.can, false);

    const record = {
      id: sub, pub: sub, tid: subTid, label: inv.label,
      role: inv.role, grantPath: g.path, on: g.on, can: g.can, until: g.exp || 0,
      addedAt: U().now(),
    };
    await k.db.writeJSON(thingDocPath(k, sub), record);

    if (k.port) {
      await k.port._installJobs(sub, (await k.port._myStance(sub)).policy, k.port._peerPolicy.get(sub) || null).catch(() => {});
      // Defer hub's outbound wheel briefly so the thing initiates a clean policy round after installing its grant.
      const defer = U().now() + 2000;
      for (const j of k.port._jobs.values()) if (j.peer === sub) j.nextDue = Math.max(j.nextDue, defer);
    }

    try {
      peer.send({
        t: "mine.granted", id, ok: true,
        token: g.token, path: g.path, role: inv.role, label: inv.label,
        on: g.on, can: g.can, until: g.exp || 0,
        owner: k.id.pubHex, ownerTid: k.id.traceid,
      });
    } catch {}
    k.emit("mine", { t: "add", id: sub, kind: "thing", label: inv.label, role: inv.role, on: g.on, can: g.can, until: g.exp || 0 });
  }

  async function take(k, raw) {
    const o = typeof raw === "string" ? decodeCode(raw) : (raw && raw.code ? decodeCode(raw.code) : decodeCode(raw));
    if (!o || o.v !== 1 || o.t !== "mine.add" || !PUB_RE.test(lc(o.iss)) || !o.id || !o.nonce) {
      throw new Error("mine.take: invalid code");
    }
    const iss = lc(o.iss);
    if (iss === k.id.pubHex) throw new Error("mine.take: device already holds this identity key");
    let peer = (k.p2p && k.p2p.byPub && k.p2p.byPub.get(iss)) || null;
    if (!peer || !peer.authed) {
      peer = k.reach ? await k.reach(iss, o.tid, CLAIM_WAIT_MS) : null;
    }
    if (!peer || !peer.authed) throw new Error("mine.take: issuer unreachable");

    const s = st(k);
    const granted = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        s.claiming.delete(o.id);
        reject(new Error("mine.take: timed out waiting for grant"));
      }, CLAIM_WAIT_MS);
      if (timer && typeof timer.unref === "function") timer.unref();
      s.claiming.set(o.id, { resolve, reject, timer });
      const sent = peer.send({ t: "mine.claim", id: o.id, nonce: o.nonce, tid: k.id.traceid, label: myDevLabel(k) });
      if (sent === false) {
        clearTimeout(timer);
        s.claiming.delete(o.id);
        reject(new Error("mine.take: failed to send claim"));
      }
    });

    if (!granted || !granted.ok || !granted.token) {
      throw new Error("mine.take: " + ((granted && granted.why) || "rejected"));
    }
    const check = await k.call("key.verify", { token: granted.token, anchors: [iss], need: { sub: k.id.pubHex } });
    if (!check || !check.ok) throw new Error("mine.take: invalid grant (" + ((check && check.why) || "bad") + ")");

    await k.call("key.anchor", { pub: iss, tid: granted.ownerTid || o.tid, note: "owner" });
    await k.call("key.keep", { token: granted.token, anchors: [iss] });
    await k.trust.tagUser(granted.role, iss, { traceid: granted.ownerTid || o.tid });
    await openRolePaths(k, granted.role, granted.on, granted.can, true);

    const binding = {
      owner: iss, ownerTid: granted.ownerTid || o.tid || "",
      role: granted.role, token: granted.token, path: granted.path,
      label: granted.label || o.label || "Thing",
      on: granted.on, can: granted.can, until: granted.until || 0,
      takenAt: U().now(),
    };
    s.owner = binding;
    if (k.local) await k.local.set(["mine", "owner"], binding).catch(() => {});

    if (k.port) {
      k.port._sentPolicySig.delete(iss);
      k.port._peerPolicy.delete(iss);
      for (const lk of [...k.port._lastPull.keys()]) if (lk.startsWith(iss + "\0")) k.port._lastPull.delete(lk);
      await k.port.noticePeer(iss).catch(() => {});
      for (const j of k.port._jobs.values()) if (j.peer === iss) j.nextDue = 0;
      await k.port._runVisit({ pub: iss, sid: peer.sid }, null, 0).catch(() => {});
    }
    sendHi(k, peer).catch(() => {});
    k.emit("mine", { t: "take", owner: iss, role: binding.role, label: binding.label, on: binding.on, can: binding.can, until: binding.until });
    return {
      ok: true, owner: iss, ownerTid: binding.ownerTid,
      role: binding.role, label: binding.label, on: binding.on, can: binding.can, until: binding.until,
      token: binding.token,
    };
  }

  // ---- cut({ id }) (revoke a thing at once) -------------------------------------------------
  async function cut(k, p) {
    const rawId = typeof p === "string" ? p : String(obj(p).id || "");
    const target = lc(rawId);
    if (!target) throw new Error("mine.cut needs {id}");

    // Find thing record by pub or grant path
    let pub = PUB_RE.test(target) ? target : "";
    let doc = pub ? await k.db.resolveJSON(thingDocPath(k, pub)).catch(() => null) : null;
    const issued = k._svc && k._svc.has("key") ? await k.call("key.issued").catch(() => []) : [];
    let grant = null;
    if (pub) {
      grant = issued.find((g) => g.sub === pub && (!doc || g.role === doc.role)) || issued.find((g) => g.sub === pub) || null;
    } else {
      grant = issued.find((g) => Array.isArray(g.path) && g.path.join("/") === rawId) || null;
      if (grant) {
        pub = grant.sub;
        doc = await k.db.resolveJSON(thingDocPath(k, pub)).catch(() => null);
      }
    }
    if (!pub) throw new Error("mine.cut: unknown device " + rawId);
    const role = (doc && doc.role) || (grant && grant.role) || "";
    const grantPath = (grant && grant.path) || (doc && doc.grantPath) || (role ? ["key", k.id.traceid, k.id.pubHex, "to", pub, role] : null);

    // 1. Signed revoke in key/
    if (grantPath) await k.call("key.revoke", { path: grantPath }).catch(() => {});
    // 2. Remove role tag and role path laws immediately
    if (role) {
      await k.trust.untagUser(role, pub).catch(() => {});
      await closeRolePaths(k, role).catch(() => {});
    }
    // 3. Remove signed thing record so all own devices see it cut
    await k.db.remove(thingDocPath(k, pub)).catch(() => {});
    // 4. Push signed revoke + cut notice to the thing if connected, then drop Port jobs/session
    const revClaim = grantPath ? await k.db.claimOf(grantPath, k.id.pubHex).catch(() => null) : null;
    const peer = k.p2p && k.p2p.byPub ? k.p2p.byPub.get(pub) : null;
    if (peer && peer.authed) {
      if (revClaim) {
        try {
          peer.send({
            t: "key.news",
            items: [{ c: { path: grantPath.join("\n"), pub: k.id.pubHex, hash: "", meta: revClaim.meta || "", ts: revClaim.ts, sig: revClaim.sig } }],
          });
        } catch {}
      }
      try { peer.send({ t: "mine.cut", owner: k.id.pubHex, role, path: grantPath }); } catch {}
    }
    await severThingOnPort(k, pub);
    st(k).peerMeta.delete(pub);
    k.emit("mine", { t: "cut", id: pub, role });
    return { ok: true, id: pub, role };
  }

  // ---- move({ to, open: { path, target } }) -------------------------------------------------
  function deliverMove(k, mv) {
    if (!mv || !mv.id) return;
    const s = st(k);
    if (s.seenMoves.has(mv.id)) return;
    const meDev = myDevId(k);
    if (mv.from === meDev) return;
    if (mv.to && mv.to !== "*" && mv.to !== meDev) return;
    s.seenMoves.add(mv.id);
    if (s.seenMoves.size > 256) s.seenMoves.delete(s.seenMoves.values().next().value);
    k.emit("mine", {
      t: "move",
      id: mv.id,
      from: mv.from || "",
      fromLabel: mv.fromLabel || "",
      to: mv.to || "*",
      open: mv.open || null,
      ts: mv.ts || U().now(),
    });
  }

  async function move(k, p) {
    const o = obj(p);
    const to = str(o.to || "*", 80) || "*";
    const rawOpen = obj(o.open);
    const openPath = toSegs(rawOpen.path);
    if (!openPath.length) throw new Error("mine.move needs open.path");
    const open = { path: openPath };
    if (rawOpen.target !== undefined) open.target = rawOpen.target;
    const ts = U().now();
    const id = "move-" + ts + "-" + U().uid().slice(0, 6);
    const from = myDevId(k);
    const fromLabel = myDevLabel(k);
    const doc = { id, kind: "move", to, from, fromLabel, ts, open };
    st(k).seenMoves.add(id);

    // Persist in activity/<me>/notify/<id> so offline/waking own devices receive it via selfMesh.
    await k.db.writeJSON([...notifyRoot(k), id], doc);
    // Direct frame to connected own devices for immediate handoff.
    const me = k.id.pubHex;
    for (const peer of authedPeers(k)) {
      if (peer.pub !== me) continue;
      const lk = linkKeyOf(k, peer);
      const pm = st(k).peerMeta.get(lk);
      if (to !== "*" && pm && pm.id && pm.id !== to) continue;
      try { peer.send({ t: "mine.move", id, to, from, fromLabel, ts, open }); } catch {}
    }
    return { ok: true, id, to, from, open, ts };
  }

  // ---- Thing acting on a matter: attributable to me + that thing ----------------------------
  async function activeOwnerGrant(k, pathSegs, needCan) {
    const s = st(k);
    const b = s.owner || (k.local ? await k.local.get(["mine", "owner"]).catch(() => null) : null);
    if (!b || !b.token || !PUB_RE.test(lc(b.owner))) return null;
    s.owner = b;
    const pStr = pathSegs.join("/");
    const r = await k.call("key.verify", { token: b.token, anchors: [b.owner], need: { sub: k.id.pubHex, on: [pStr] } });
    if (!r || !r.ok) return { ok: false, why: (r && r.why) || "grant invalid", binding: b };
    if (needCan && !canAnswerVerbs(r.can)) return { ok: false, why: "grant does not cover answer/write", binding: b };
    return { ok: true, r, binding: b };
  }

  /** Answer a matter; on a thing device, embeds the signed owner grant so any reader attributes me + thing. */
  async function answer(k, p) {
    const o = obj(p);
    const segs = toSegs(o.path);
    const act = str(o.act, 48);
    if (!segs.length || !act) throw new Error("mine.answer needs {path, act}");
    const g = await activeOwnerGrant(k, segs, true);
    if (!g) {
      // Self device: delegate directly to matter.answer when mounted, else write standard answer path.
      if (k._svc && k._svc.has("matter")) {
        return k.call("matter.answer", { paths: [segs], act, args: o.args, note: o.note });
      }
      const ts = U().now();
      const ansDoc = { act, args: obj(o.args), note: str(o.note || "", 500), ts, batch: "m-" + ts };
      await k.db.writeJSON([...segs, ".r", k.id.pubHex], ansDoc);
      return { ok: true, path: segs, act, by: k.id.pubHex, for: k.id.pubHex };
    }
    if (!g.ok) throw new Error("mine.answer: " + g.why);
    const ts = U().now();
    const b = g.binding;
    const ansPath = [...segs, ".r", k.id.pubHex];
    const ansDoc = {
      act, args: obj(o.args), note: str(o.note || "", 500), ts,
      batch: "m-" + ts + "-" + U().uid().slice(0, 5),
      for: b.owner, by: k.id.pubHex, byLabel: b.label, key: b.token,
    };
    const meta = { key: b.token, for: b.owner, by: k.id.pubHex, label: b.label, role: b.role };
    await k.db.writeJSON(ansPath, ansDoc, meta);
    if (k.pushClaim) k.pushClaim(ansPath, { pub: b.owner, tid: b.ownerTid }).catch(() => {});
    return { ok: true, path: segs, act, for: b.owner, by: k.id.pubHex, label: b.label, role: b.role };
  }

  /** Verify who an answer at <matter>/.r/<pub> is attributable to (me alone or me + thing). */
  async function attribution(k, p) {
    const o = typeof p === "string" || Array.isArray(p) ? { path: p } : obj(p);
    const segs = toSegs(o.path);
    if (!segs.length) throw new Error("mine.attribution needs path");
    const wantPub = o.pub ? lc(o.pub) : "";
    const pubs = wantPub ? [wantPub] : await k.ledger.childrenOf([...segs, ".r"]).catch(() => []);
    const out = [];
    for (const rawPub of pubs) {
      const pub = lc(rawPub);
      if (!PUB_RE.test(pub)) continue;
      const ansPath = [...segs, ".r", pub];
      const c = await k.db.claimOf(ansPath, pub).catch(() => null);
      if (!c || !c.hash) continue;
      const doc = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!doc || !doc.act) continue;
      const meta = c.meta ? await k.blobs.getJSON(c.meta).catch(() => null) : null;
      const tok = (meta && meta.key) || doc.key || "";
      if (tok) {
        const owner = lc((meta && meta.for) || doc.for || k.id.pubHex);
        const r = await k.call("key.verify", {
          token: tok,
          anchors: [owner],
          need: { sub: pub, on: [segs.join("/")] },
        });
        const verbOk = !!(r && r.ok && canAnswerVerbs(r.can));
        out.push({
          ok: verbOk,
          why: !r || !r.ok ? ((r && r.why) || "invalid grant") : (!verbOk ? "grant does not cover answer/write" : undefined),
          kind: "thing",
          for: owner,
          by: pub,
          label: str((meta && meta.label) || doc.byLabel || "", 60),
          role: (r && r.role) || (meta && meta.role) || "",
          act: doc.act,
          ts: doc.ts || c.ts,
        });
      } else {
        out.push({
          ok: true,
          kind: "self",
          for: pub,
          by: pub,
          act: doc.act,
          ts: doc.ts || c.ts,
        });
      }
    }
    return wantPub ? (out[0] || null) : out;
  }

  // ---- frame & ledger handlers --------------------------------------------------------------
  async function onFrame(k, peer, h) {
    if (!peer || !peer.authed || !h || !k.id) return;
    const s = st(k);
    if (h.t === "mine.hi") {
      const lk = linkKeyOf(k, peer);
      const id = peer.pub === k.id.pubHex ? str(h.id || peer.sid || "", 40) : lc(peer.pub);
      if (peer.pub === k.id.pubHex && id) peer._mineDev = id;
      s.peerMeta.set(lk, {
        id, pub: lc(peer.pub),
        kind: peer.pub === k.id.pubHex ? "self" : "thing",
        label: str(h.label || "Device", 60),
        seen: U().now(),
        holds: h.holds && typeof h.holds === "object"
          ? { claims: Number(h.holds.claims) || 0, bytes: Number(h.holds.bytes) || 0 }
          : { claims: 0, bytes: 0 },
        roots: h.roots && typeof h.roots === "object" ? h.roots : null,
      });
      k.emit("mine", { t: "device", id, kind: peer.pub === k.id.pubHex ? "self" : "thing", online: true });
      return;
    }
    if (h.t === "mine.claim") return onClaimFrame(k, peer, h);
    if (h.t === "mine.granted") {
      const waiter = s.claiming.get(String(h.id || ""));
      if (waiter) {
        clearTimeout(waiter.timer);
        s.claiming.delete(String(h.id || ""));
        waiter.resolve(h);
      }
      return;
    }
    if (h.t === "mine.move") {
      if (peer.pub !== k.id.pubHex) return;
      deliverMove(k, h);
      return;
    }
    if (h.t === "mine.cut") {
      if (s.owner && lc(h.owner) === s.owner.owner) {
        const role = s.owner.role;
        s.owner = null;
        if (k.local) await k.local.del(["mine", "owner"]).catch(() => {});
        if (role) {
          await k.trust.untagUser(role, lc(h.owner)).catch(() => {});
          await closeRolePaths(k, role).catch(() => {});
        }
        await severThingOnPort(k, lc(h.owner));
        k.emit("mine", { t: "cut", id: k.id.pubHex, owner: lc(h.owner), role });
      }
    }
  }

  async function onNotifyClaim(k, path, pub, rec) {
    if (!rec || !rec.hash || pub !== k.id.pubHex) return;
    const segs = String(path || "").split("\n");
    const nRoot = notifyRoot(k);
    if (segs.length !== nRoot.length + 1) return;
    const leaf = segs[segs.length - 1];
    if (!leaf.startsWith("move-")) return;
    const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!doc) { st(k).waitMoves.add(rec.hash); return; }
    if (doc.kind === "move") deliverMove(k, doc);
  }

  async function onKeyRevokeSynced(k, path, pub, rec) {
    if (pub !== k.id.pubHex || (rec && rec.hash)) return;
    const segs = String(path || "").split("\n");
    if (segs.length === 6 && segs[0] === "key" && segs[2] === k.id.pubHex && segs[3] === "to") {
      const sub = lc(segs[4]);
      const role = segs[5];
      if (String(role || "").startsWith("thing-") && PUB_RE.test(sub)) {
        await k.trust.untagUser(role, sub).catch(() => {});
        await closeRolePaths(k, role).catch(() => {});
        await severThingOnPort(k, sub);
        k.emit("mine", { t: "cut", id: sub, role });
      }
    }
  }

  async function mount(k) {
    const s = st(k);
    if (L().Activity && typeof L().Activity.ensureDeviceId === "function") {
      await L().Activity.ensureDeviceId(k).catch(() => {});
    }
    if (k.local) {
      const savedOwner = await k.local.get(["mine", "owner"]).catch(() => null);
      if (savedOwner && PUB_RE.test(lc(savedOwner.owner))) s.owner = savedOwner;
    }
    if (k.frames) {
      s.unsubs.push(k.frames.on("mine", (peer, h) => { onFrame(k, peer, h).catch(() => {}); }));
    }
    if (k.on) {
      s.unsubs.push(k.on("peer", (peer) => { sendHi(k, peer).catch(() => {}); }));
      s.unsubs.push(k.on("sync.progress", (prog) => { k.emit("mine", Object.assign({ t: "progress" }, prog)); }));
      s.unsubs.push(k.on("identity", () => {
        for (const u of s.unsubs) { try { u(); } catch {} }
        s.unsubs = [];
        S.delete(k);
      }));
    }
    if (k.db && k.db.watch) {
      s.unsubs.push(k.db.watch(notifyRoot(k), (path, pub, rec) => {
        onNotifyClaim(k, path, pub, rec).catch(() => {});
      }));
      s.unsubs.push(k.db.watch(["key"], (path, pub, rec) => {
        onKeyRevokeSynced(k, path, pub, rec).catch(() => {});
      }));
    }
    // When a blob arrives after a move-* claim, re-check only waited hashes (O(1) hot path).
    if (k.blobs && k.blobs.onStored) {
      s.unsubs.push(k.blobs.onStored(async (hash) => {
        if (!s.waitMoves.has(hash)) return;
        s.waitMoves.delete(hash);
        const doc = await k.blobs.getJSON(hash).catch(() => null);
        if (doc && doc.kind === "move" && doc.id) deliverMove(k, doc);
      }));
    }

    // On a thing device, let PathDB resolve owner's claims inside active granted paths
    // even on non-home paths (like topic/car/*) where community best() would require 2 votes.
    if (k.db) {
      const prevLens = k.db.lens;
      k.db.lens = async (segs, v) => {
        const res = prevLens ? await prevLens(segs, v).catch(() => v) : v;
        if (res && res.hash) return res;
        if (!s.owner || !s.owner.token) return res;
        const g = await activeOwnerGrant(k, segs, false).catch(() => null);
        if (!g || !g.ok) return res;
        const ownC = await k.db.claimOf(segs, s.owner.owner).catch(() => null);
        if (!ownC || !ownC.hash) return res;
        return { hash: ownC.hash, meta: ownC.meta, votes: 1, total: 1, author: s.owner.owner, ts: ownC.ts, granted: true };
      };
    }

    // Debounced mine.hi refresh after ledger changes so behind counts stay fresh with 0 idle traffic.
    let hiTimer = 0;
    let lastHiSig = "";
    const bumpHi = () => {
      if (hiTimer) return;
      hiTimer = setTimeout(async () => {
        hiTimer = 0;
        if (!k.id) return;
        const peers = authedPeers(k).filter((p) => p.pub === k.id.pubHex);
        if (!peers.length) return;
        const h = await localHolds(k);
        const sig = U().canon(h);
        if (sig === lastHiSig) return;
        lastHiSig = sig;
        for (const p of peers) sendHi(k, p).catch(() => {});
      }, 350);
      if (hiTimer && typeof hiTimer.unref === "function") hiTimer.unref();
    };
    if (k.db && k.db.watch) {
      s.unsubs.push(k.db.watch("", () => bumpHi()));
    }
    s.unsubs.push(() => { if (hiTimer) { clearTimeout(hiTimer); hiTimer = 0; } });

    const api = {
      devices: () => devices(k),
      add: (p) => add(k, p),
      take: (code) => take(k, code),
      cut: (p) => cut(k, p),
      move: (p) => move(k, p),
      answer: (p) => answer(k, p),
      attribution: (p) => attribution(k, p),
      progress: () => (k.port && k.port.syncProgress ? k.port.syncProgress() : { active: false, phase: "idle", done: 0, total: 0, pct: 100, usable: true }),
      on: (a, b) => {
        const fn = typeof a === "function" ? a : b;
        if (typeof fn !== "function") throw new Error("mine.on needs fn");
        return k.on("mine", fn);
      },
    };
    k.svc("mine", api, {
      _hint: "my devices — own identity devices (self) and granted devices (thing)",
      devices: { hint: "list own devices and granted things with online state, holds and behind count", sig: "", readOnly: true },
      add: { hint: "create a one-time code/QR to grant a device its own key {label, on:[paths], can:[verbs], until?}", sig: "<json>" },
      take: { hint: "redeem a one-time code on the new device {code}", sig: "<code>" },
      cut: { hint: "revoke a granted thing at once {id}", sig: "<json>" },
      move: { hint: "continue on another own device {to, open:{path, target?}}", sig: "<json>" },
      answer: { hint: "answer a matter (on a thing, attaches owner grant for attribution) {path, act, args?, note?}", sig: "<json>" },
      attribution: { hint: "verify who an answer is attributable to {path, pub?}", sig: "<json>", readOnly: true },
      progress: { hint: "current own-device sync progress", sig: "", readOnly: true },
      on: { hint: "subscribe to mine events", sig: "<fn>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Mine: { mount, encodeCode, decodeCode, PREFIX },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/mine.js", __lt_core_mine);
})();
