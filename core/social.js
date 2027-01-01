// core/social.js — official core commands for everyday social acts (used by WorldTalk, ConSense,
// ops, and MI agents with gate enforcement): send message (DM/group), edit unified profile doc
// (profile/<tid>/<pub>/social.json: name, about, avatar, work, place, langs, link), unified state
// (profile/<tid>/<pub>/config/worldtalk), read marks, mute/pin/block, and groups.
// Uses the exact on-tree paths, document shapes, and live retry frames shared by WorldTalk and
// ConSense so older and newer versions interoperate in both directions with zero migration.
(function __lt_core_social() {
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const CARD_FIELDS = ["work", "place", "langs", "link"];
  const LIVE_LAW_FREQ = 15;
  const LIVE_RETRY_MS = [3000, 10000, 30000, 60000];
  const PENDING_PUSH_MAX = 50;
  const READ_RECEIPT_WRITE_MS = 10000;
  const PROFILE = () => ((window.LT && LT.PATHS && LT.PATHS.PROFILE) || ["profile"]);
  const TO = () => ((window.LT && LT.TO_SEG) || "to");
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.assign({}, v) : {});
  const isThreadTag = (t) => (window.LT && LT.isThreadTag ? LT.isThreadTag(t) : String(t || "").startsWith("p:"));
  const threadTag = (pub) => (window.LT && LT.threadTag ? LT.threadTag(pub) : "p:" + lc(pub));
  const groupTagOf = (gid) => "g-" + gid;
  const peopleTags = (tags) => (tags || []).filter((t) => t && !isThreadTag(t));
  const chatLawTag = (pub) => "E:" + LIVE_LAW_FREQ + ":D:O:" + threadTag(pub);
  const groupLawTag = (gid) => "E:" + LIVE_LAW_FREQ + ":D:O:" + groupTagOf(gid);
  const cleanStr = (v, max) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, max || 200);
  const normMember = (m) => ({ tid: String((m && (m.tid || m.traceid)) || "").trim(), pub: lc(m && m.pub) });
  const unrefT = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  const noticeThread = (key) => (PUB_RE.test(key) ? "wt-" + key.slice(0, 16) : "wt-g-" + key.slice(0, 8));

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        stateQueue: Promise.resolve(),
        lastStateTs: 0,
        lawsEnsured: new Set(),
        pendingPush: new Map(), // pub -> [{ pk, path, tid }]
        lastReceiptAt: new Map(),
        timers: new Set(),
        unwatch: [],
      };
      S.set(k, s);
    }
    return s;
  }

  function socialPath(tid, pub) { return [...PROFILE(), String(tid || ""), lc(pub), "social.json"]; }
  function groupRoot(member, gid) { return [...PROFILE(), String(member.tid || member.traceid || ""), lc(member.pub), "groups", String(gid)]; }
  async function myDmPath(k, peer) {
    if (k.trust && typeof k.trust.chatRoot === "function") return k.trust.chatRoot(lc(peer.pub), String(peer.tid || ""));
    return [...PROFILE(), String(k.id.traceid || ""), lc(k.id.pubHex), TO(), String(peer.tid || ""), lc(peer.pub)];
  }
  function theirDmPath(k, peer) {
    return [...PROFILE(), String(peer.tid || ""), lc(peer.pub), TO(), String(k.id.traceid || ""), lc(k.id.pubHex)];
  }
  function statePath(k) { return k.appStatePath("worldtalk"); }

  // ---- unified state document (unknown-field-preserving, serialized RMW) --------------------
  function normState(raw) {
    const base = obj(raw);
    return Object.assign(base, {
      read: obj(base.read),
      blocked: obj(base.blocked),
      remarks: obj(base.remarks),
      dismissed: obj(base.dismissed),
      hiddenMsgs: obj(base.hiddenMsgs),
      favorites: Array.isArray(base.favorites) ? base.favorites.slice(-500) : [],
      pinned: obj(base.pinned),
      muted: obj(base.muted),
      clearedAt: obj(base.clearedAt),
      drafts: obj(base.drafts),
      readReceipts: !(base.readReceipts === false),
      groups: obj(base.groups),
      seededMe: !!base.seededMe,
      remoteSeen: obj(base.remoteSeen),
      apps: obj(base.apps),
    });
  }

  async function readState(k) {
    const cur = normState(await k.db.resolveJSON(statePath(k)).catch(() => null));
    const leg = Object.keys(cur.blocked || {}).map(lc).filter((p) => PUB_RE.test(p));
    if (leg.length && k.trust && k.trust.setPersonLaw) {
      for (const pub of leg) {
        const tid = cur.blocked[pub] && cur.blocked[pub].tid;
        await k.trust.setPersonLaw(["hub", "worldtalk"], pub, "X:0:D:O").catch(() => {});
        if (tid) { await k.trust.setPersonLaw(await myDmPath(k, { pub, tid }), pub, "X:0:D:O").catch(() => {}); await k.trust.setPersonLaw(theirDmPath(k, { pub, tid }), pub, "X:0:D:O").catch(() => {}); }
        delete cur.blocked[pub];
      }
      if (k.p2p && k.p2p.allow) { const d = k.p2p.allow(leg); if (k.local && k.local.set) k.local.set(["net", "denied"], d).catch(() => {}); if (k.trust.bumpStance) k.trust.bumpStance(); }
      await k.db.writeJSON(statePath(k), cur).catch(() => {});
    }
    return cur;
  }

  function mutateState(k, mutator) {
    const s = st(k);
    const run = s.stateQueue.then(async () => {
      const cur = await readState(k);
      const res = await mutator(cur);
      if (res === false) return cur;
      const claimTs = Math.max(Date.now(), s.lastStateTs + 1);
      s.lastStateTs = claimTs;
      await k.db.writeJSON(statePath(k), cur, null, { claimTs });
      return cur;
    });
    s.stateQueue = run.catch(() => {});
    return run;
  }

  async function setState(k, patch) {
    const p = obj(patch);
    const next = await mutateState(k, (cur) => {
      let changed = false;
      for (const [key, val] of Object.entries(p)) {
        if (val === undefined || key === "_by") continue;
        cur[key] = val;
        changed = true;
      }
      return changed ? undefined : false;
    });
    if (k.emit) k.emit("social", { t: "state" });
    return next;
  }

  async function resolvePeer(k, raw) {
    const pub = lc(typeof raw === "string" ? raw : (raw && (raw.pub || raw.key)));
    if (!PUB_RE.test(pub)) throw new Error("need 64-hex pub");
    if (pub === lc(k.id.pubHex)) return { pub, tid: String(k.id.traceid || "") };
    let tid = typeof raw === "object" && raw ? String(raw.tid || raw.traceid || "").trim() : "";
    if (!tid && k.trust && typeof k.trust.peerInfo === "function") {
      const info = await k.trust.peerInfo(pub).catch(() => null);
      if (info && info.traceid) tid = String(info.traceid);
    }
    if (!tid) {
      const cur = await readState(k);
      if (cur.blocked && cur.blocked[pub] && cur.blocked[pub].tid) tid = String(cur.blocked[pub].tid);
    }
    return { pub, tid };
  }

  async function ensurePathLaw(k, path, raw) {
    if (!k.trust || typeof k.trust.setPathTags !== "function") return false;
    const scope = await k.trust.pathTagsFor(path).catch(() => null);
    const tags = scope && !scope.cut && scope.at === path.join("\n") ? (scope.tags || []) : [];
    if (tags.length === 1 && tags[0].raw === raw) return false;
    await k.trust.setPathTags(path, [raw]);
    return true;
  }

  async function ensureChatLaws(k, peer) {
    const s = st(k);
    const pub = lc(peer && peer.pub);
    if (!peer || !peer.tid || !PUB_RE.test(pub) || pub === lc(k.id.pubHex)) return false;
    if (s.pendingPush.has(pub)) await flushPendingPush(k, pub).catch(() => {});
    if (s.lawsEnsured.has(pub)) return false;
    const raw = chatLawTag(pub);
    const a = await ensurePathLaw(k, await myDmPath(k, peer), raw).catch(() => false);
    const b = await ensurePathLaw(k, theirDmPath(k, peer), raw).catch(() => false);
    s.lawsEnsured.add(pub);
    if ((a || b) && k._svc && k._svc.has("net")) await k.call("net.refresh").catch(() => {});
    return !!(a || b);
  }

  // ---- pending push & live retry of undelivered letters -------------------------------------
  function queuePendingPush(k, pub, fullPath, tid) {
    const p = lc(pub);
    if (!PUB_RE.test(p) || p === lc(k.id.pubHex)) return;
    const s = st(k);
    let q = s.pendingPush.get(p);
    if (!q) { q = []; s.pendingPush.set(p, q); }
    const pk = fullPath.join("\n");
    if (q.some((x) => x.pk === pk)) return;
    q.push({ pk, path: fullPath.slice(), tid: tid || "" });
    if (q.length > PENDING_PUSH_MAX) q.shift();
  }

  async function flushPendingPush(k, pub) {
    const p = lc(pub);
    const s = st(k);
    const q = s.pendingPush.get(p);
    if (!q || !q.length || typeof k.pushClaim !== "function") return;
    const rest = [];
    for (const item of q.slice()) {
      const ok = await k.pushClaim(item.path, { pub: p, tid: item.tid }).catch(() => false);
      if (!ok) rest.push(item);
    }
    if (rest.length) s.pendingPush.set(p, rest);
    else s.pendingPush.delete(p);
  }

  function retryLivePush(k, fullPath, members) {
    if (typeof k.pushClaim !== "function") return;
    const myPub = lc(k.id.pubHex);
    const targets = (members || []).map(normMember).filter((m) => PUB_RE.test(m.pub) && m.pub !== myPub);
    if (!targets.length) return;
    const s = st(k);
    for (const ms of LIVE_RETRY_MS) {
      const id = unrefT(setTimeout(async () => {
        s.timers.delete(id);
        for (const m of targets) {
          await k.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).catch(() => {});
        }
      }, ms));
      s.timers.add(id);
    }
  }

  function randomGid() {
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }

  // ---- 1. Unified profile (profile/<tid>/<pub>/social.json) ---------------------------------
  async function getProfile(k, p) {
    const o = obj(p);
    const peer = o.pub || o.who ? await resolvePeer(k, o.who || { pub: o.pub, tid: o.tid }) : { pub: lc(k.id.pubHex), tid: String(k.id.traceid || "") };
    if (!peer.tid) return { pub: peer.pub, tid: "", name: "", about: "", avatar: null, work: "", place: "", langs: "", link: "" };
    const j = obj(await k.db.resolveJSON(socialPath(peer.tid, peer.pub)).catch(() => null));
    const out = {
      pub: peer.pub,
      tid: peer.tid,
      name: cleanStr(j.name || "", 80),
      about: cleanStr(j.about || "", 140),
      avatar: typeof j.avatar === "string" && /^data:image\//.test(j.avatar) ? j.avatar : null,
    };
    for (const f of CARD_FIELDS) out[f] = cleanStr(j[f] || "", 200);
    return out;
  }

  async function setProfile(k, p) {
    const patch = obj(p);
    const myPub = lc(k.id.pubHex), myTid = String(k.id.traceid || "");
    const path = socialPath(myTid, myPub);
    const cur = obj(await k.db.resolveJSON(path).catch(() => null));
    const next = Object.assign({}, cur, { ts: Date.now() });
    if (patch.name !== undefined) next.name = cleanStr(patch.name, 80);
    if (patch.about !== undefined) next.about = cleanStr(patch.about, 140);
    for (const f of CARD_FIELDS) {
      if (patch[f] !== undefined) next[f] = cleanStr(patch[f], 200);
    }
    if (patch.avatar !== undefined) {
      if (patch.avatar === null || patch.avatar === "") next.avatar = null;
      else if (typeof patch.avatar === "string" && /^data:image\//.test(patch.avatar) && patch.avatar.length <= 512 * 1024) next.avatar = patch.avatar;
      else throw new Error("avatar must be a data:image/* URI <= 512 KB or null");
    }
    await k.db.writeJSON(path, next);
    if (k.emit) k.emit("social", { t: "profile", pub: myPub });
    return getProfile(k, {});
  }

  // ---- 2. Send a message (DM to person or message to group) ---------------------------------
  async function sendMessage(k, p) {
    const o = obj(p);
    const rawText = String(o.text == null ? "" : o.text);
    const text = o.raw ? rawText : rawText.trim().slice(0, 8000);
    if (!text) throw new Error("social.send requires non-empty text");
    let payload = text;
    if (!o.raw && o.reply && typeof o.reply === "object" && o.reply.id) {
      const re = {
        id: cleanStr(o.reply.id, 80),
        snippet: cleanStr(o.reply.snippet || o.reply.text || "", 120),
      };
      if (o.reply.from) re.from = lc(o.reply.from);
      payload = JSON.stringify({ wt: "text", text, re });
    }
    const me = { tid: String(k.id.traceid || ""), pub: lc(k.id.pubHex) };

    if (o.gid) {
      const gid = String(o.gid).trim();
      const stDoc = await readState(k);
      const g = stDoc.groups[gid];
      if (!g) throw new Error("group not found: " + gid);
      const path = groupRoot(me, gid);
      await ensurePathLaw(k, path, groupLawTag(gid)).catch(() => {});
      const r = await k.post(path, payload, null);
      const fullPath = [...path, r.msgId];
      for (const m of (g.members || []).map(normMember)) {
        if (!PUB_RE.test(m.pub) || m.pub === me.pub) continue;
        if (typeof k.pushClaim === "function") {
          k.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).then((ok) => {
            if (!ok) queuePendingPush(k, m.pub, fullPath, m.tid);
          }).catch(() => queuePendingPush(k, m.pub, fullPath, m.tid));
        }
      }
      if (o.retry !== false) retryLivePush(k, fullPath, g.members);
      if (k.emit) k.emit("social", { t: "send", gid, msgId: r.msgId });
      return { ok: true, gid, path: fullPath, msgId: r.msgId, delivered: !!(r && r.delivered) };
    }

    if (!o.to && !o.pub) throw new Error("social.send requires to (person) or gid (group)");
    const peer = await resolvePeer(k, o.to || { pub: o.pub, tid: o.tid });
    if (!peer.tid) throw new Error("missing contact traceid for " + peer.pub.slice(0, 8));
    if (peer.pub !== me.pub) await ensureChatLaws(k, peer);
    const path = await myDmPath(k, peer);
    const target = peer.pub === me.pub ? null : { pub: peer.pub, tid: peer.tid };
    const r = await k.post(path, payload, target);
    const fullPath = [...path, r.msgId];
    if (target && !(r && r.delivered)) queuePendingPush(k, peer.pub, fullPath, peer.tid);
    if (o.retry && target) retryLivePush(k, fullPath, [target]);
    if (k.emit) k.emit("social", { t: "send", to: peer.pub, msgId: r.msgId });
    return { ok: true, to: peer.pub, path: fullPath, msgId: r.msgId, delivered: !!(r && r.delivered) };
  }

  async function listMessages(k, p) {
    const o = obj(p), peer = await resolvePeer(k, o.who || { pub: o.pub || o.to, tid: o.tid });
    const limit = Math.max(1, Math.min(500, Number(o.limit) || 100));
    const mineP = await myDmPath(k, peer);
    const theirP = peer.pub === lc(k.id.pubHex) ? null : theirDmPath(k, peer);
    const readFeed = async (base, dir) => {
      const rows = (await k.feed(base, { limit }).catch(() => [])) || [];
      return rows.map((r) => {
        const b = r && r.body && typeof r.body === "object" ? r.body : (r || {});
        return {
          dir, path: r.path || base, from: b.from || (dir === "out" ? k.id.traceid : peer.tid),
          text: typeof b.text === "string" ? b.text : (typeof r.text === "string" ? r.text : ""),
          ts: Number(b.ts || r.ts || 0),
        };
      });
    };
    const [outR, inR] = await Promise.all([readFeed(mineP, "out"), theirP ? readFeed(theirP, "in") : Promise.resolve([])]);
    const items = [...outR, ...inR].sort((a, b) => a.ts - b.ts).slice(-limit);
    return { pub: peer.pub, tid: peer.tid, items };
  }

  // ---- 3. Read marks & receipts -------------------------------------------------------------
  async function markRead(k, p) {
    const o = obj(p);
    const rawKey = String(o.key || o.gid || o.pub || (o.who && (o.who.pub || o.who)) || "").trim();
    const ts = Number(o.ts) || Date.now();
    if (!rawKey) throw new Error("social.markRead requires key, pub, or gid");
    const stDoc = await readState(k);
    const isGroup = !!stDoc.groups[rawKey];
    const tkey = isGroup ? rawKey : lc(rawKey);
    let updated = false;
    await mutateState(k, (s) => {
      const prev = Number(s.read[tkey]) || 0;
      if (ts <= prev) return false;
      s.read[tkey] = ts;
      updated = true;
    });
    if (updated && k._svc && k._svc.has("notify")) {
      k.call("notify.readThread", noticeThread(tkey)).catch(() => {});
    }
    if (o.receipt && !isGroup && PUB_RE.test(tkey) && tkey !== lc(k.id.pubHex) && stDoc.readReceipts) {
      const s = st(k);
      const now = Date.now();
      if (now - (s.lastReceiptAt.get(tkey) || 0) >= READ_RECEIPT_WRITE_MS) {
        const peer = await resolvePeer(k, { pub: tkey, tid: o.tid }).catch(() => null);
        if (peer && peer.tid) {
          s.lastReceiptAt.set(tkey, now);
          await k.db.writeJSON([...(await myDmPath(k, peer)), "read"], { ts }).catch(() => {});
        }
      }
    }
    return { ok: true, key: tkey, ts, updated };
  }

  // ---- 4. Mute / Pin / Block (unified WorldTalk + ConSense state) ---------------------------
  async function setFlag(k, flag, p) {
    const o = obj(p);
    const stDoc = await readState(k);
    const rawKey = String(o.key || o.gid || o.pub || (o.who && (o.who.pub || o.who)) || "").trim();
    if (!rawKey) throw new Error("social." + flag + " requires key, pub, or gid");
    const tkey = stDoc.groups[rawKey] ? rawKey : lc(rawKey);
    const on = o.on !== undefined ? !!o.on : true;
    await mutateState(k, (s) => {
      if (flag === "pin") {
        if (on) s.pinned[tkey] = Date.now();
        else delete s.pinned[tkey];
      } else {
        if (on) s.muted[tkey] = 1;
        else delete s.muted[tkey];
      }
    });
    if (k.emit) k.emit("social", { t: flag, key: tkey, on });
    return { ok: true, key: tkey, [flag]: on };
  }

  const normPath = (raw) => (Array.isArray(raw) ? raw : String(raw || "").split(/[\n/]/)).map((x) => lc(x)).filter(Boolean);
  const isSysUi = (by) => !Array.isArray(by) || !by.length || (lc(by[0]) === "hub" && (lc(by[1]) === "consense" || (lc(by[1]) === "engine" && (lc(by[2]) === "shell" || lc(by[2]) === "ops"))));
  function blockTarget(o) {
    const by = Array.isArray(o && o._by) ? normPath(o._by) : null, req = o && o.app ? normPath(o.app) : null;
    if (isSysUi(by)) return req && req.length ? req : ["hub", "worldtalk"];
    if (req && req.join("/") !== by.join("/")) { const e = new Error("app can only act on its own block"); e.name = "PermissionDenied"; throw e; }
    return by;
  }
  async function setBlock(k, p) {
    const o = obj(p), target = blockTarget(o), peer = await resolvePeer(k, o.who || { pub: o.pub, tid: o.tid });
    if (peer.pub === lc(k.id.pubHex)) throw new Error("cannot block self");
    const on = o.on !== undefined ? !!o.on : true, spec = on ? "X:0:D:O" : null;
    await k.trust._localTrustIndex().catch(() => {});
    await k.trust.setPersonLaw(target, peer.pub, spec);
    if (target.join("/") === "hub/worldtalk") {
      if (peer.tid) { await k.trust.setPersonLaw(await myDmPath(k, peer), peer.pub, spec).catch(() => {}); await k.trust.setPersonLaw(theirDmPath(k, peer), peer.pub, spec).catch(() => {}); }
      if (on) { st(k).pendingPush.delete(peer.pub); if (k._svc && k._svc.has("notify")) k.call("notify.readThread", noticeThread(peer.pub)).catch(() => {}); }
      else if (peer.tid) await ensureChatLaws(k, peer).catch(() => {});
      if (typeof k.pushBlock === "function") k.pushBlock(k.trust.personCutsAt(target));
    }
    if (k.emit) k.emit("social", { t: "block", path: target.join("/"), pub: peer.pub, on });
    return { ok: true, path: target.join("/"), pub: peer.pub, blocked: on };
  }
  async function listBlocked(k, p) { const t = blockTarget(obj(p)); await k.trust._localTrustIndex().catch(() => {}); return { path: t.join("/"), pubs: k.trust.personCutsAt(t) }; }

  // ---- 5. Groups: create, edit, join, reconcile, leave, list --------------------------------
  async function linkGroupTag(k, m, G) {
    if (!k._svc || !k._svc.has("people")) return;
    const cur = peopleTags(await k.call("people.tagsOf", m.pub).catch(() => []));
    if (cur.includes(G)) return;
    await k.call("people.link", [m.tid, m.pub, G]).catch(() => {});
  }
  async function unlinkGroupTag(k, m, G) {
    const pub = lc(m && m.pub);
    if (!pub || pub === lc(k.id.pubHex) || !k._svc || !k._svc.has("people")) return;
    const cur = peopleTags(await k.call("people.tagsOf", pub).catch(() => []));
    if (!cur.includes(G)) return;
    await k.call("people.set", [String(m.tid || ""), pub, cur.filter((t) => t !== G)]).catch(() => {});
  }

  async function groupJoin(k, p) {
    const o = obj(p);
    const meta = obj(o.meta || o);
    const gid = String(meta.gid || "").trim();
    if (!gid) throw new Error("bad group meta");
    const G = groupTagOf(gid);
    const myPub = lc(k.id.pubHex);
    const members = (meta.members || []).map(normMember).filter((m) => PUB_RE.test(m.pub));
    for (const m of members) if (m.pub !== myPub && m.tid) await linkGroupTag(k, m, G);
    for (const m of members) if (m.tid) await ensurePathLaw(k, groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
    await mutateState(k, (s) => {
      s.groups[gid] = {
        name: String(meta.name || "Group"),
        owner: normMember(meta.owner || {}),
        members,
        joinedAt: (s.groups[gid] && s.groups[gid].joinedAt) || Date.now(),
        metaV: Number(meta.v) || 0,
        metaTs: Number(meta.ts) || 0,
      };
    });
    if (k.emit) k.emit("social", { t: "group.join", gid });
    return { ok: true, gid, name: String(meta.name || "Group"), members };
  }

  async function groupReconcile(k, p) {
    const gid = String(obj(p).gid || p || "").trim();
    if (!gid) return { ok: false, changed: false };
    const stDoc = await readState(k);
    const local = stDoc.groups[gid];
    if (!local || !local.owner || !local.owner.pub) return { ok: false, changed: false };
    const meta = await k.db.resolveJSON([...groupRoot(normMember(local.owner), gid), "meta"]).catch(() => null);
    if (!meta || !Array.isArray(meta.members)) return { ok: false, changed: false };
    const mv = Number(meta.v) || 0, mt = Number(meta.ts) || 0;
    const lv = Number(local.metaV) || 0, lt = Number(local.metaTs) || 0;
    if ((lv && mv < lv) || (lt && mt && mt < lt)) return { ok: false, stale: true, changed: false };
    const G = groupTagOf(gid);
    const myPub = lc(k.id.pubHex);
    const newMembers = meta.members.map(normMember).filter((m) => PUB_RE.test(m.pub));
    const newMap = new Map(newMembers.map((m) => [m.pub, m]));
    if (!newMap.has(myPub)) {
      for (const m of local.members || []) await unlinkGroupTag(k, normMember(m), G);
      await k.trust.setPathTags(groupRoot({ tid: k.id.traceid, pub: myPub }, gid), []).catch(() => {});
      await mutateState(k, (s) => { delete s.groups[gid]; });
      if (k.emit) k.emit("social", { t: "group.removed", gid });
      return { ok: true, removed: true, changed: true };
    }
    const oldMap = new Map((local.members || []).map((m) => [normMember(m).pub, normMember(m)]));
    for (const m of newMembers) {
      if (m.pub === myPub) continue;
      if (!oldMap.has(m.pub) && m.tid) await linkGroupTag(k, m, G);
      if (m.tid) await ensurePathLaw(k, groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
    }
    for (const m of local.members || []) {
      const nm = normMember(m);
      if (!newMap.has(nm.pub) && nm.pub !== myPub) await unlinkGroupTag(k, nm, G);
    }
    const next = Object.assign({}, local, {
      name: String(meta.name || local.name),
      owner: normMember(meta.owner || local.owner),
      members: newMembers,
      metaV: Math.max(lv, mv),
      metaTs: Math.max(lt, mt),
    });
    if (JSON.stringify(next) === JSON.stringify(local)) return { ok: true, changed: false };
    await mutateState(k, (s) => { s.groups[gid] = next; });
    if (k.emit) k.emit("social", { t: "group.edit", gid, name: next.name });
    return { ok: true, changed: true, group: next };
  }

  async function listGroups(k) {
    const stDoc = await readState(k);
    return Object.entries(stDoc.groups || {}).map(([gid, g]) => ({
      gid,
      name: String((g && g.name) || "Group"),
      owner: g && g.owner ? g.owner : null,
      members: Array.isArray(g && g.members) ? g.members : [],
      muted: !!(stDoc.muted && stDoc.muted[gid]),
      pinned: !!(stDoc.pinned && stDoc.pinned[gid]),
    }));
  }

  async function groupCreate(k, p) {
    const o = obj(p);
    const myPub = lc(k.id.pubHex), myTid = String(k.id.traceid || "");
    const me = { tid: myTid, pub: myPub };
    const picked = [];
    const seen = new Set([myPub]);
    for (const raw of (Array.isArray(o.members) ? o.members : (Array.isArray(o.pubs) ? o.pubs : []))) {
      const peer = await resolvePeer(k, raw).catch(() => null);
      if (!peer || !peer.tid || seen.has(peer.pub)) continue;
      seen.add(peer.pub);
      picked.push(peer);
    }
    const gid = randomGid();
    const name = cleanStr(o.name || "Group", 80) || "Group";
    const members = [me, ...picked];
    const meta = { gid, name, owner: me, members, v: 1, ts: Date.now() };
    await k.db.writeJSON([...groupRoot(me, gid), "meta"], meta);
    await groupJoin(k, { meta });
    const inv = JSON.stringify({ wt: "ginv", gid, name, owner: me, members, v: 1, ts: meta.ts });
    for (const m of picked) {
      await sendMessage(k, { to: m, text: inv, raw: true, retry: true }).catch(() => {});
    }
    if (k.emit) k.emit("social", { t: "group.create", gid, name });
    return { gid, name, owner: me, members };
  }

  async function groupEdit(k, p) {
    const o = obj(p);
    const gid = String(o.gid || "").trim();
    if (!gid) throw new Error("social.groupEdit requires gid");
    const stDoc = await readState(k);
    const g = stDoc.groups[gid];
    if (!g) throw new Error("group not found: " + gid);
    const myPub = lc(k.id.pubHex), myTid = String(k.id.traceid || "");
    const me = { tid: myTid, pub: myPub };
    if (!g.owner || lc(g.owner.pub) !== myPub) throw new Error("only the group owner can edit");
    const metaPath = [...groupRoot(me, gid), "meta"];
    const prevMeta = obj(await k.db.resolveJSON(metaPath).catch(() => null));
    const oldMembers = (Array.isArray(prevMeta.members) ? prevMeta.members : (g.members || []))
      .map(normMember)
      .filter((m) => PUB_RE.test(m.pub));
    const oldByPub = new Map(oldMembers.map((m) => [m.pub, m]));
    const nextName = o.name != null && cleanStr(o.name, 80) ? cleanStr(o.name, 80) : String(g.name || "Group");
    const rmSet = new Set((Array.isArray(o.remove) ? o.remove : []).map((x) => lc(typeof x === "object" ? x.pub : x)).filter((x) => x && x !== myPub));
    const removed = oldMembers.filter((m) => rmSet.has(m.pub));
    const nextMembers = oldMembers.filter((m) => !rmSet.has(m.pub));
    const curSet = new Set(nextMembers.map((m) => m.pub));
    const added = [];
    for (const raw of (Array.isArray(o.add) ? o.add : [])) {
      const peer = await resolvePeer(k, raw).catch(() => null);
      if (!peer || !peer.tid || curSet.has(peer.pub)) continue;
      curSet.add(peer.pub);
      nextMembers.push(peer);
      added.push(peer);
    }
    const nextMeta = Object.assign({}, prevMeta, {
      gid, name: nextName, owner: me, members: nextMembers,
      v: (Number(prevMeta.v) || 1) + 1, ts: Date.now(),
    });
    await k.db.writeJSON(metaPath, nextMeta);
    for (const m of added) {
      const inv = JSON.stringify({ wt: "ginv", gid, name: nextName, owner: me, members: nextMembers, v: nextMeta.v, ts: nextMeta.ts });
      await sendMessage(k, { to: m, text: inv, raw: true, retry: true }).catch(() => {});
    }
    const union = [...new Map([...oldByPub.entries(), ...nextMembers.map((m) => [m.pub, m])]).values()];
    for (const m of union) {
      if (m.pub !== myPub && typeof k.pushClaim === "function") k.pushClaim(metaPath, { pub: m.pub, tid: m.tid }).catch(() => {});
    }
    const gupd = JSON.stringify(nextName !== g.name ? { wt: "gupd", gid, name: nextName } : { wt: "gupd", gid });
    const gPath = groupRoot(me, gid);
    const gr = await k.post(gPath, gupd, null).catch(() => null);
    if (gr && gr.msgId) {
      const fullP = [...gPath, gr.msgId];
      for (const m of union) if (m.pub !== myPub && typeof k.pushClaim === "function") k.pushClaim(fullP, { pub: m.pub, tid: m.tid }).catch(() => {});
      retryLivePush(k, fullP, union);
    }
    await groupJoin(k, { meta: nextMeta });
    const G = groupTagOf(gid);
    for (const m of removed) await unlinkGroupTag(k, m, G);
    if (k.emit) k.emit("social", { t: "group.edit", gid, name: nextName });
    return nextMeta;
  }

  async function groupLeave(k, p) {
    const o = obj(p);
    const gid = String(o.gid || p || "").trim();
    const stDoc = await readState(k);
    const g = stDoc.groups[gid];
    if (!g) return { ok: false, gid };
    const myPub = lc(k.id.pubHex), myTid = String(k.id.traceid || "");
    const me = { tid: myTid, pub: myPub };
    const G = groupTagOf(gid);
    if (g.owner && lc(g.owner.pub) === myPub) {
      const metaPath = [...groupRoot(me, gid), "meta"];
      const prev = obj(await k.db.resolveJSON(metaPath).catch(() => null));
      const rem = (g.members || []).filter((m) => lc(m && m.pub) !== myPub);
      await k.db.writeJSON(metaPath, Object.assign({}, prev, { gid, name: g.name, owner: me, members: rem, v: (Number(prev.v) || 1) + 1, ts: Date.now() })).catch(() => {});
    }
    const gPath = groupRoot(me, gid);
    const gr = await k.post(gPath, JSON.stringify({ wt: "gleave", gid }), null).catch(() => null);
    if (gr && gr.msgId) {
      const fullP = [...gPath, gr.msgId];
      for (const m of (g.members || []).map(normMember)) {
        if (m.pub && m.pub !== myPub && typeof k.pushClaim === "function") k.pushClaim(fullP, { pub: m.pub, tid: m.tid }).catch(() => {});
      }
    }
    for (const m of (g.members || []).map(normMember)) await unlinkGroupTag(k, m, G);
    await k.trust.setPathTags(groupRoot(me, gid), []).catch(() => {});
    await mutateState(k, (s) => { delete s.groups[gid]; });
    if (k.emit) k.emit("social", { t: "group.leave", gid });
    return { ok: true, gid };
  }

  function mount(k) {
    const s = st(k);
    if (k.on) {
      s.unwatch.push(k.on("peer", (peer) => {
        if (peer && peer.pub) flushPendingPush(k, peer.pub).catch(() => {});
      }));
      s.unwatch.push(k.on("identity", () => {
        for (const f of s.unwatch) try { f(); } catch {}
        for (const id of s.timers) clearTimeout(id);
        S.delete(k);
      }));
    }
    k.svc("social", {
      profile: (p) => getProfile(k, p),
      setProfile: (p) => setProfile(k, p),
      state: () => readState(k),
      setState: (p) => setState(k, p),
      send: (p) => sendMessage(k, p),
      messages: (p) => listMessages(k, p),
      markRead: (p) => markRead(k, p),
      ensureLaws: (p) => resolvePeer(k, p).then((peer) => ensureChatLaws(k, peer)),
      mute: (p) => setFlag(k, "mute", p),
      pin: (p) => setFlag(k, "pin", p),
      block: (p) => setBlock(k, p),
      blocked: (p) => listBlocked(k, p),
      groups: () => listGroups(k),
      groupCreate: (p) => groupCreate(k, p),
      groupEdit: (p) => groupEdit(k, p),
      groupJoin: (p) => groupJoin(k, p),
      groupReconcile: (p) => groupReconcile(k, p),
      groupLeave: (p) => groupLeave(k, p),
    }, {
      _hint: "unified everyday social acts (WorldTalk & ConSense compatible): profile, state, messages, read marks, mute/pin/block, and groups",
      profile: { hint: "read my or a peer's unified profile doc {pub?, tid?}", sig: "<json>", readOnly: true },
      setProfile: { hint: "edit my unified profile fields {name?, about?, avatar?, work?, place?, langs?, link?}", sig: "<json>" },
      state: { hint: "read unified WorldTalk/ConSense state document", sig: "", readOnly: true },
      setState: { hint: "patch unified state document (unknown-field-preserving) {read?, remarks?, drafts?, ...}", sig: "<json>" },
      send: { hint: "send a message to a person or group {to|pub|gid, text, reply?, raw?, retry?}", sig: "<json>" },
      messages: { hint: "list direct messages with a peer {pub|to, tid?, limit?}", sig: "<json>", readOnly: true },
      markRead: { hint: "update local read mark and optional receipt {key|pub|gid, ts?, receipt?}", sig: "<json>" },
      ensureLaws: { hint: "ensure live DM thread sync laws with a contact {pub, tid?}", sig: "<json>" },
      mute: { hint: "mute or unmute a person or group {key|pub|gid, on}", sig: "<json>" },
      pin: { hint: "pin or unpin a person or group {key|pub|gid, on}", sig: "<json>" },
      block: { hint: "per-app block/unblock via private path exception {pub, tid?, on, app?}", sig: "<json>" },
      blocked: { hint: "list pubs blocked in this app {app?}", sig: "<json>", readOnly: true },
      groups: { hint: "list my groups with mute/pin flags", sig: "", readOnly: true },
      groupCreate: { hint: "create a group and invite members {name, members}", sig: "<json>" },
      groupEdit: { hint: "edit a group you own {gid, name?, add?, remove?}", sig: "<json>" },
      groupJoin: { hint: "join a group from signed meta {meta}", sig: "<json>" },
      groupReconcile: { hint: "reconcile group membership and name from owner meta {gid}", sig: "<json>" },
      groupLeave: { hint: "leave a group {gid}", sig: "<json>" },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Social: {
      mount, getProfile, setProfile, readState, setState, sendMessage, markRead, ensureChatLaws,
      setFlag, setBlock, listGroups, groupCreate, groupEdit, groupJoin, groupReconcile, groupLeave,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/social.js", __lt_core_social);
})();
