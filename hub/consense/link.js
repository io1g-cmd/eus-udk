// hub/consense/link — people-and-talk data layer for ConSense.
// Shares WorldTalk's exact threads, message formats and state document so both apps interoperate
// on the same identity with zero migration.
LT.registerApp("consense/link", function (kernel, LT, target) {
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const APP_ID_RE = /^[a-z0-9_-]{1,32}$/i;
  const PROFILE = (LT.PATHS && LT.PATHS.PROFILE) || ["profile"];
  const TO = LT.TO_SEG || "to";
  const FOLLOW_TAGS = new Set(LT.FOLLOW_TAGS || ["follow", "hub"]);
  const TWO_WAY = { friend: 1, family: 1, chat: 1 };
  const HIDDEN_NOTIFY = { "form.progress": 1, "form.close": 1, "form.remind": 1 };
  const LIVE_LAW_FREQ = 15;
  const LIVE_RETRY_MS = [3000, 10000, 30000, 60000];
  const CATCHUP_MS = 15000;
  const CATCHUP_COOL_MS = 5000;
  const PENDING_PUSH_MAX = 50;
  const TYPING_SEND_MS = 3000;
  const TYPING_SHOW_MS = 5000;
  const READ_RECEIPT_WRITE_MS = 10000;
  const AUTO_PREVIEW_MAX = 20 * 1024 * 1024;
  const SEND_FILE_MAX = 200 * 1024 * 1024;
  const VOICE_MAX_MS = 60000;
  const VOICE_MIN_MS = 1000;
  const CONCURRENCY = 16;
  const NOTIFY_MS = 100;
  const PRESENCE_MS = 15000;

  const isThreadTag = (t) => (LT.isThreadTag ? LT.isThreadTag(t) : String(t || "").startsWith("p:"));
  const threadTag = (pub) => (LT.threadTag ? LT.threadTag(pub) : "p:" + pub);
  const isGroupTag = (t) => String(t || "").startsWith("g-");
  const groupTagOf = (gid) => "g-" + gid;
  const peopleTags = (tags) => (tags || []).filter((t) => t && !isThreadTag(t));
  const circleTags = (tags) => peopleTags(tags).filter((t) => !isGroupTag(t));
  const normPub = (p) => String(p || "").trim().toLowerCase();
  const normMember = (m) => ({ tid: String((m && (m.tid || m.traceid)) || "").trim(), pub: normPub(m && m.pub) });
  const pathKey = (p) => (Array.isArray(p) ? p : []).join("\n");
  const asObj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.assign({}, v) : {});

  const zh = (en, tw, cn) => {
    if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, tw, cn);
    const L = ((LT.ui && LT.ui.lang) || (typeof navigator !== "undefined" && navigator.language) || "").toLowerCase();
    if (L.startsWith("zh")) return (L.includes("cn") || L.includes("hans")) ? (cn || tw) : tw;
    return en;
  };

  function validLatLng(lat, lng) {
    return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  }
  function validWtStrings(wt) {
    if (wt && wt.wt === "file") {
      return String(wt.mime || "").length <= 256 && String(wt.name || "").length <= 256;
    }
    return true;
  }
  function validIncomingFilePath(path, sender) {
    if (!Array.isArray(path) || path.some((s) => typeof s !== "string")) return false;
    const pub = normPub(sender && sender.pub);
    const tid = String((sender && (sender.traceid || sender.tid)) || "");
    if (!pub || !tid) return false;
    const want = [...PROFILE, tid, pub];
    if (path.length < want.length + 1) return false;
    for (let i = 0; i < want.length; i++) if (path[i] !== want[i]) return false;
    return path.includes("att");
  }
  function fmtSize(n) {
    const b = Number(n) || 0;
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
    return (b / (1024 * 1024)).toFixed(1) + " MB";
  }
  function parseWt(text) {
    const t = String(text || "").trim();
    if (!t.startsWith("{")) return null;
    try {
      const j = JSON.parse(t);
      if (j && typeof j === "object" && !Array.isArray(j) && typeof j.wt === "string") return j;
    } catch {}
    return null;
  }
  function clipPreview(text) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    return t.length > 72 ? t.slice(0, 69) + "…" : t;
  }
  function previewText(raw) {
    const wt = parseWt(raw);
    if (!wt) return clipPreview(raw);
    const t = wt.wt;
    if (t === "text") return clipPreview(wt.text);
    if (t === "file") {
      const m = String(wt.mime || "");
      if (m.startsWith("image/")) return zh("[Photo]", "[相片]", "[照片]");
      if (m.startsWith("video/")) return zh("[Video]", "[影片]", "[视频]");
      const nm = clipPreview(wt.name);
      return zh("[File]", "[檔案]", "[文件]") + (nm ? " " + nm : "");
    }
    if (t === "voice") return zh("[Voice]", "[語音]", "[语音]");
    if (t === "loc") {
      const lat = Number(wt.lat), lng = Number(wt.lng);
      const at = validLatLng(lat, lng) ? lat.toFixed(4) + "," + lng.toFixed(4) : "";
      const lbl = clipPreview(wt.label || at);
      return zh("[Location]", "[位置]", "[位置]") + (lbl ? " " + lbl : "");
    }
    if (t === "live") {
      return (wt.until && Number(wt.until) <= Date.now())
        ? zh("[Live location ended]", "[即時位置已結束]", "[实时位置已结束]")
        : zh("[Live location]", "[即時位置]", "[实时位置]");
    }
    if (t === "card") {
      const who = clipPreview(wt.tid || wt.pub);
      return zh("[Contact]", "[名片]", "[名片]") + (who ? " " + who : "");
    }
    if (t === "ginv") {
      const nm = clipPreview(wt.name);
      return zh("[Group invite]", "[群組邀請]", "[群组邀请]") + (nm ? " " + nm : "");
    }
    if (t === "gupd") return zh("Group updated", "群組已更新", "群组已更新");
    if (t === "gleave") return zh("Left the group", "離開了群組", "离开了群组");
    if (t === "remote.help" || t === "remote.go") return zh("[Remote help]", "[遠端協助]", "[远程协助]");
    if (t === "menu") return zh("[Menu]", "[選單]", "[菜单]");
    if (t === "form" || t === "form.progress" || t === "form.close" || t === "form.remind") return zh("[Form]", "[表單]", "[表单]");
    if (t === "form.reply") return zh("[Form reply]", "[表單回覆]", "[表单回复]");
    if (t.startsWith("kyc.")) return zh("[Verification]", "[驗證]", "[验证]");
    if (t.startsWith("intake.")) return zh("[Hub submission]", "[Hub 提交]", "[Hub 提交]");
    return clipPreview(raw);
  }
  function incomingTagSig(tags) { return peopleTags(tags).slice().sort().join(","); }
  function isIncomingDismissed(st, pub, tags) {
    const d = st && st.dismissed && st.dismissed[pub];
    return !!(d && d.sig === incomingTagSig(tags));
  }
  function splitRequests(incoming, mineByPub) {
    const byPub = new Map();
    for (const t of incoming || []) {
      const pub = normPub(t && t.pub);
      if (!pub || FOLLOW_TAGS.has(t.tag) || t.mutual) continue;
      const row = byPub.get(pub) || { pub, tid: String(t.traceid || t.tid || ""), tags: [], ts: Number(t.ts) || 0 };
      row.tags.push(t.tag);
      if ((Number(t.ts) || 0) > row.ts) row.ts = Number(t.ts) || 0;
      if (t.traceid || t.tid) row.tid = String(t.traceid || t.tid);
      byPub.set(pub, row);
    }
    for (const [pub, row] of [...byPub.entries()]) {
      const have = (mineByPub[pub] || []).some((tag) => !!tag);
      const two = row.tags.filter((tag) => TWO_WAY[tag]);
      if (have && !two.length) byPub.delete(pub);
      else if (have) row.tags = two.slice();
    }
    return [...byPub.values()];
  }
  function parseHit(s) {
    if (LT.QR && typeof LT.QR.parseCard === "function") {
      const c = LT.QR.parseCard(s);
      if (c) return { tid: String(c.tid || "").trim(), pub: normPub(c.pub) };
    }
    const t = String(s || "").trim();
    if (PUB_RE.test(t)) return { tid: "", pub: t.toLowerCase() };
    return { tid: t, pub: "" };
  }
  function randomGid() {
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }
  function groupRoot(member, gid) {
    const nm = normMember(member);
    return [...PROFILE, nm.tid, nm.pub, "groups", gid];
  }
  function groupLawTag(gid) { return "E:" + LIVE_LAW_FREQ + ":D:O:" + groupTagOf(gid); }
  function chatLawTag(pub) { return "E:" + LIVE_LAW_FREQ + ":D:O:" + threadTag(pub); }
  function noticeThread(key) {
    return PUB_RE.test(key) ? "wt-" + key.slice(0, 16) : "wt-g-" + key.slice(0, 8);
  }
  function tagLabelOf(tag, preset) {
    if (tag === "friend") return zh("Friends", "朋友", "朋友");
    if (tag === "family") return zh("Family", "家人", "家人");
    if (tag === "follow") return zh("Following", "追蹤", "关注");
    if (tag === "hub") return zh("Hub", "Hub", "Hub");
    if (tag === "work") return zh("Work", "工作", "工作");
    if (tag === "chat") return zh("Chat only", "僅對話", "仅对话");
    return (preset && preset.label) || tag;
  }
  async function runPool(items, limit, fn) {
    if (!items.length) return;
    let i = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        await fn(items[idx], idx);
      }
    });
    await Promise.all(workers);
  }

  async function open() {
    const appName = (kernel.app && kernel.app.name) || "consense";
    const mePub = () => normPub(kernel.id && kernel.id.pubHex);
    const meTid = () => String((kernel.id && kernel.id.traceid) || "");
    const selfPeer = () => ({ traceid: meTid(), pub: mePub() });
    const statePath = () => kernel.appStatePath("worldtalk");
    const socialPath = (tid, pub) => [...PROFILE, tid || "?", normPub(pub), "social.json"];
    const theirThread = (peer) => [...PROFILE, peer.traceid, normPub(peer.pub), TO, meTid(), mePub()];
    const myThread = (peer) => kernel.trust.chatRoot(normPub(peer.pub), peer.traceid);

    let closed = false;
    let stateCache = null;
    let stateQueue = Promise.resolve();
    let lastStateTs = 0;
    let ownStateWrites = 0;
    let activeKey = "";

    const subs = new Set();
    const timers = new Set();
    const offs = [];
    const rosterMap = new Map();      // pub -> { pub, tid, tags }
    const socialCache = new Map();    // pub -> { name, avatar, about }
    const threadCache = new Map();    // key -> { kind, raw: RawMsg[], readTs, loaded }
    const onlineSet = new Set();      // live peer pubs
    const typingUntil = new Map();    // key -> expiry ms
    const lastTypingSent = new Map(); // key -> ms
    const lastReceiptSent = new Map();// pub -> { ts, at }
    const lawsEnsured = new Set();    // pub
    const catchUpInflight = new Map();// key -> { gen, p }
    const catchUpAt = new Map();      // key -> ts
    const pendingPush = new Map();    // pub -> [{ path, tid }]
    const blobCache = new Map();      // pathKey -> objectURL
    const imgInflight = new Map();    // pathKey -> Promise
    const fileInflight = new Map();   // pathKey -> Promise
    let playingAudio = null;

    let inboxCache = { requests: [], kin: [] };
    let tagsCache = [];
    let peopleCache = null;
    let peopleDirty = true;
    let notifyT = 0;
    let rosterT = 0;
    let inboxT = 0;
    let presenceT = 0;

    function addTimer(fn, ms) {
      const id = setTimeout(() => {
        timers.delete(id);
        if (!closed) fn();
      }, ms);
      timers.add(id);
      return id;
    }
    function dropTimer(id) {
      clearTimeout(id);
      timers.delete(id);
    }
    function notifySoon() {
      if (closed || notifyT) return;
      notifyT = setTimeout(() => {
        notifyT = 0;
        if (closed) return;
        for (const fn of [...subs]) {
          try { fn(); } catch {}
        }
      }, NOTIFY_MS);
    }

    // ---- state (WorldTalk-compatible, unknown-field-preserving, serialised RMW) ----
    function normState(raw) {
      const base = asObj(raw);
      return Object.assign(base, {
        read: asObj(base.read),
        blocked: asObj(base.blocked),
        remarks: asObj(base.remarks),
        dismissed: asObj(base.dismissed),
        hiddenMsgs: asObj(base.hiddenMsgs),
        favorites: Array.isArray(base.favorites) ? base.favorites.slice(-500) : [],
        pinned: asObj(base.pinned),
        muted: asObj(base.muted),
        clearedAt: asObj(base.clearedAt),
        drafts: asObj(base.drafts),
        readReceipts: !(base.readReceipts === false),
        groups: asObj(base.groups),
        seededMe: !!base.seededMe,
        remoteSeen: asObj(base.remoteSeen),
        apps: asObj(base.apps),
      });
    }
    async function readStateFresh() {
      const j = await kernel.db.resolveJSON(statePath()).catch(() => null);
      return normState(j);
    }
    async function ensureState() {
      if (!stateCache) stateCache = await readStateFresh();
      return stateCache;
    }
    function mutateState(mutator) {
      const run = stateQueue.then(async () => {
        if (closed) return stateCache || normState(null);
        const st = await readStateFresh();
        const res = await mutator(st);
        if (res === false) {
          stateCache = st;
          return st;
        }
        const claimTs = Math.max(Date.now(), lastStateTs + 1);
        lastStateTs = claimTs;
        ownStateWrites++;
        try {
          await kernel.db.writeJSON(statePath(), st, null, { claimTs });
        } finally {
          ownStateWrites--;
        }
        stateCache = st;
        peopleDirty = true;
        return st;
      });
      stateQueue = run.catch(() => {});
      return run;
    }

    function isBlocked(st, pub) {
      return !!(st && st.blocked && st.blocked[normPub(pub)]);
    }
    function isAppOff(st, appId, pub) {
      const p = normPub(pub);
      return !!(st && st.apps && st.apps[appId] && st.apps[appId][p] === false);
    }
    function isTalkOff(st, pub) {
      const p = normPub(pub);
      return isBlocked(st, p) || isAppOff(st, "talk", p);
    }

    // ---- social profiles ----
    const CARD = ["work", "place", "langs", "link"];
    async function loadSocial(tid, pub, force) {
      const key = normPub(pub);
      if (!PUB_RE.test(key)) return { name: "", avatar: null, about: "" };
      if (!force && socialCache.has(key)) return socialCache.get(key);
      const j = await kernel.db.resolveJSON(socialPath(tid, key)).catch(() => null);
      const row = j && typeof j === "object"
        ? { name: String(j.name || "").trim().slice(0, 80), avatar: j.avatar || null, about: String(j.about || "").trim().slice(0, 140), ...Object.fromEntries(CARD.map((k) => [k, String(j[k] || "").trim().slice(0, 200)])) }
        : { name: "", avatar: null, about: "" };
      socialCache.set(key, row);
      return row;
    }
    function displayName(pub, tid) {
      const key = normPub(pub);
      const st = stateCache;
      if (key === mePub()) {
        const r = st && st.remarks && st.remarks[key];
        if (r && String(r).trim()) return String(r).trim();
        const s = socialCache.get(key);
        const base = (s && s.name) || tid || meTid() || "?";
        return "(" + zh("Me", "我", "我") + ") " + base;
      }
      const r = st && st.remarks && st.remarks[key];
      if (r && String(r).trim()) return String(r).trim();
      const s = socialCache.get(key);
      if (s && s.name) return s.name;
      const row = rosterMap.get(key);
      const blk = st && st.blocked && st.blocked[key];
      return (row && row.tid) || tid || (blk && blk.tid) || (key ? key.slice(0, 8) : "?");
    }
    async function resolvePeer(pub) {
      const p = normPub(pub);
      if (p === mePub()) return selfPeer();
      const r = rosterMap.get(p);
      if (r && r.tid) return { pub: p, traceid: r.tid };
      const blk = stateCache && stateCache.blocked && stateCache.blocked[p];
      if (blk && blk.tid) return { pub: p, traceid: String(blk.tid) };
      const info = await kernel.trust.peerInfo(p).catch(() => null);
      return { pub: p, traceid: String((info && info.traceid) || "") };
    }

    // ---- path laws, catch-up & live delivery ----
    async function ensurePathLaw(path, raw) {
      const scope = await kernel.trust.pathTagsFor(path).catch(() => null);
      const tags = scope && !scope.cut && scope.at === path.join("\n") ? (scope.tags || []) : [];
      if (tags.length === 1 && tags[0].raw === raw) return false;
      await kernel.trust.setPathTags(path, [raw]);
      return true;
    }
    async function ensureChatLaws(peer) {
      const pub = normPub(peer && peer.pub);
      if (!PUB_RE.test(pub) || !peer.traceid || pub === mePub() || lawsEnsured.has(pub)) return;
      const raw = chatLawTag(pub);
      const a = await ensurePathLaw(await myThread(peer), raw).catch(() => false);
      const b = await ensurePathLaw(theirThread(peer), raw).catch(() => false);
      lawsEnsured.add(pub);
      if (a || b) await kernel.call("net.refresh").catch(() => {});
    }
    async function pullNow(path, track) {
      if (track) track.push(path);
      await kernel.call("net.need", [path, { subtree: true }]).catch(() => {});
    }
    async function clearNeeds(paths) {
      for (const path of paths) {
        await kernel.call("net.clearNeed", [path]).catch(() => {});
      }
    }
    function queuePendingPush(pub, fullPath, tid) {
      const p = normPub(pub);
      if (!PUB_RE.test(p) || p === mePub()) return;
      let q = pendingPush.get(p);
      if (!q) { q = []; pendingPush.set(p, q); }
      const pk = pathKey(fullPath);
      if (q.some((x) => x.pk === pk)) return;
      q.push({ pk, path: fullPath.slice(), tid: tid || "" });
      if (q.length > PENDING_PUSH_MAX) q.shift();
    }
    async function flushPendingPush(pub) {
      const p = normPub(pub);
      const q = pendingPush.get(p);
      if (!q || !q.length) return;
      const items = q.slice();
      const rest = [];
      for (const item of items) {
        if (closed) return;
        const ok = await kernel.pushClaim(item.path, { pub: p, tid: item.tid }).catch(() => false);
        if (!ok) rest.push(item);
      }
      if (rest.length) pendingPush.set(p, rest);
      else pendingPush.delete(p);
    }
    function retryLivePush(fullPath, members) {
      const my = mePub();
      const targets = (members || []).map(normMember).filter((m) => PUB_RE.test(m.pub) && m.pub !== my);
      if (!targets.length) return;
      for (const ms of LIVE_RETRY_MS) {
        addTimer(async () => {
          for (const m of targets) {
            if (closed) return;
            await kernel.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).catch(() => {});
          }
        }, ms);
      }
    }
    async function postLive(path, text, pub, opts) {
      const p = normPub(pub);
      const tid = path[path.length - 1] === p ? path[path.length - 2] : "";
      const targetPeer = p === mePub() ? null : { pub: p, tid };
      const r = await kernel.post(path, text, targetPeer);
      const fullPath = [...path, r.msgId];
      if (targetPeer && !r.delivered) queuePendingPush(p, fullPath, tid);
      if (opts && opts.retry && targetPeer) retryLivePush(fullPath, [targetPeer]);
      return r;
    }
    async function postGroupLive(path, text, members, opts) {
      const r = await kernel.post(path, text, null);
      const fullPath = [...path, r.msgId];
      const my = mePub();
      for (const m of (members || []).map(normMember)) {
        if (!m.pub || m.pub === my) continue;
        kernel.pushClaim(fullPath, { pub: m.pub, tid: m.tid }).then((ok) => {
          if (!ok && !closed) queuePendingPush(m.pub, fullPath, m.tid);
        }).catch(() => {
          if (!closed) queuePendingPush(m.pub, fullPath, m.tid);
        });
      }
      if (opts && opts.retry) retryLivePush(fullPath, members);
      return r;
    }

    /** Non-blocking catch-up (reach + one-shot pull, bounded 15s) when a talk opens or peer returns. */
    function catchUpThread(key, force) {
      if (closed || !key) return Promise.resolve();
      const k = String(key).trim();
      const my = mePub();
      if (normPub(k) === my) return Promise.resolve();
      const prev = catchUpInflight.get(k);
      if (prev && !force) return prev.p;
      const now = Date.now();
      if (!force && now - (catchUpAt.get(k) || 0) < CATCHUP_COOL_MS) return Promise.resolve();
      catchUpAt.set(k, now);
      const gen = (prev ? prev.gen : 0) + 1;

      const activeNeeds = [];
      const work = (async () => {
        const st = await ensureState();
        if (closed) return;
        if (st.groups[k]) {
          const members = (st.groups[k].members || []).map(normMember);
          for (const m of members) {
            if (closed || !m.pub || m.pub === my) continue;
            if (typeof kernel.reach === "function") await kernel.reach(m.pub, m.tid, 8000).catch(() => {});
            await flushPendingPush(m.pub).catch(() => {});
            await pullNow(groupRoot(m, k), activeNeeds);
          }
          if (!closed) await pullNow(groupRoot({ tid: meTid(), pub: my }, k), activeNeeds);
          return;
        }
        const pub = normPub(k);
        if (!PUB_RE.test(pub) || isBlocked(st, pub)) return;
        const peer = await resolvePeer(pub);
        if (!peer.traceid || closed) return;
        await ensureChatLaws(peer);
        if (typeof kernel.reach === "function") await kernel.reach(pub, peer.traceid, 8000).catch(() => {});
        await flushPendingPush(pub).catch(() => {});
        await pullNow(theirThread(peer), activeNeeds);
        await pullNow(await myThread(peer), activeNeeds);
      })().catch(() => {});

      let tid = 0;
      const beforeCount = (threadCache.get(k) || threadCache.get(normPub(k)) || { raw: [] }).raw.length;
      const isCurrent = () => !closed && catchUpInflight.get(k) && catchUpInflight.get(k).gen === gen;
      const settle = async () => {
        const deadline = Date.now() + CATCHUP_MS;
        let wait = 200;
        while (isCurrent() && Date.now() < deadline) {
          await new Promise((r) => { addTimer(r, Math.min(wait, Math.max(0, deadline - Date.now()))); });
          if (!isCurrent()) return;
          const st = await ensureState();
          let after = 0;
          if (st.groups[k]) {
            const e = await loadGroupThread(k, true).catch(() => null);
            after = e ? e.raw.length : 0;
          } else {
            const pub = normPub(k);
            const peer = await resolvePeer(pub);
            if (peer.traceid) {
              const e = await loadDmThread(peer, { force: true }).catch(() => null);
              after = e ? e.raw.length : 0;
            }
          }
          if (after > beforeCount) {
            peopleDirty = true;
            notifySoon();
            return;
          }
          wait = Math.min(1000, wait * 2);
          if (Date.now() - now > 2000) return;
        }
      };
      const bounded = Promise.race([
        work.then(settle),
        new Promise((r) => { tid = addTimer(r, CATCHUP_MS); }),
      ]).finally(() => {
        if (tid) dropTimer(tid);
        if (catchUpInflight.get(k) && catchUpInflight.get(k).gen === gen) {
          catchUpInflight.delete(k);
          // Clear one-shot needs once the latest pull window settles so Port never keeps re-pulling the root.
          void clearNeeds(activeNeeds);
        }
      });
      catchUpInflight.set(k, { gen, p: bounded });
      return bounded;
    }

    // ---- peer frame abstraction (works in both sandboxed iframe and raw Node kernel) ----
    async function peerSend(pub, frame) {
      const p = normPub(pub);
      if (!PUB_RE.test(p) || p === mePub()) return false;
      if (kernel.peer && typeof kernel.peer.send === "function") {
        return kernel.peer.send(p, frame, null, { live: true }).catch(() => false);
      }
      const live = kernel.p2p && kernel.p2p.byPub && kernel.p2p.byPub.get(p);
      if (live && live.authed && typeof live.send === "function") {
        try { return live.send(frame) !== false; } catch { return false; }
      }
      return false;
    }
    function subscribeFrames(cb) {
      if (kernel.peer && typeof kernel.peer.on === "function") {
        return kernel.peer.on((from, frame) => cb(from, frame));
      }
      if (kernel.frames && typeof kernel.frames.on === "function") {
        const off1 = kernel.frames.on(appName, (peer, frame) => cb(peer, frame));
        const off2 = appName !== "worldtalk" ? kernel.frames.on("worldtalk", (peer, frame) => cb(peer, frame)) : null;
        return () => {
          try { off1 && off1(); } catch {}
          try { off2 && off2(); } catch {}
        };
      }
      return () => {};
    }

    // ---- blobs & lazy image URLs ----
    async function fetchFileBytes(path) {
      const key = pathKey(path);
      let bytes = await kernel.db.resolve(path).catch(() => undefined);
      if (bytes) return bytes;
      if (!fileInflight.has(key)) {
        fileInflight.set(key, (async () => {
          await kernel.call("net.need", [path]).catch(() => {});
          const deadline = Date.now() + 60000;
          while (!closed && Date.now() < deadline) {
            bytes = await kernel.db.resolve(path).catch(() => undefined);
            if (bytes) return bytes;
            await new Promise((r) => addTimer(r, 400));
          }
          throw new Error("download timed out");
        })());
      }
      try {
        return await fileInflight.get(key);
      } finally {
        fileInflight.delete(key);
      }
    }
    function blobUrlFor(path, bytes, mime) {
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function" || typeof Blob === "undefined") return "";
      const key = pathKey(path);
      const prev = blobCache.get(key);
      if (prev) return prev;
      const url = URL.createObjectURL(new Blob([bytes], { type: mime || "application/octet-stream" }));
      blobCache.set(key, url);
      return url;
    }
    function ensureImageUrl(path, mime, size) {
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function" || typeof Blob === "undefined") return "";
      const key = pathKey(path);
      const cached = blobCache.get(key);
      if (cached) return cached;
      if (imgInflight.has(key)) return "";
      const p = (async () => {
        try {
          let bytes = await kernel.db.resolve(path).catch(() => undefined);
          if (!bytes && size > 0 && size <= AUTO_PREVIEW_MAX) {
            bytes = await fetchFileBytes(path).catch(() => undefined);
          }
          if (!closed && bytes) {
            blobUrlFor(path, bytes, mime);
            notifySoon();
          }
        } finally {
          imgInflight.delete(key);
        }
      })();
      imgInflight.set(key, p);
      return "";
    }

    // ---- groups ----
    async function readGroupMeta(owner, gid) {
      return kernel.db.resolveJSON([...groupRoot(normMember(owner), gid), "meta"]).catch(() => null);
    }
    async function linkGroupTag(m, G) {
      const cur = peopleTags(await kernel.call("people.tagsOf", m.pub).catch(() => []));
      if (cur.includes(G)) return;
      await kernel.call("people.link", [m.tid, m.pub, G]).catch(() => {});
    }
    async function unlinkGroupTag(m, G) {
      const nm = normMember(m);
      if (!nm.pub || nm.pub === mePub()) return;
      const tags = peopleTags(await kernel.call("people.tagsOf", nm.pub).catch(() => []));
      if (!tags.includes(G)) return;
      const rest = tags.filter((t) => t !== G);
      await kernel.call("people.set", [nm.tid, nm.pub, rest]).catch(() => {});
    }
    async function joinGroupMeta(meta) {
      const gid = String((meta && meta.gid) || "").trim();
      if (!gid) throw new Error("bad group meta");
      const G = groupTagOf(gid);
      const my = mePub();
      const members = (meta.members || []).map(normMember).filter((m) => PUB_RE.test(m.pub));
      for (const m of members) {
        if (m.pub === my) continue;
        await linkGroupTag(m, G);
      }
      for (const m of members) {
        await ensurePathLaw(groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
      }
      await mutateState((st) => {
        st.groups[gid] = {
          name: String(meta.name || "Group"),
          owner: normMember(meta.owner || {}),
          members,
          joinedAt: st.groups[gid] && st.groups[gid].joinedAt ? st.groups[gid].joinedAt : Date.now(),
          metaV: Number(meta.v) || 0,
          metaTs: Number(meta.ts) || 0,
        };
      });
      await loadGroupThread(gid, true);
      peopleDirty = true;
    }
    async function reconcileGroupFromOwner(gid) {
      const st = await ensureState();
      const local = st.groups[gid];
      if (!local || !local.owner || !local.owner.pub) return;
      const meta = await readGroupMeta(local.owner, gid);
      if (!meta || !Array.isArray(meta.members)) return;
      // Ignore stale owner meta older than the ginv we just joined; pull the newer copy instead.
      const mv = Number(meta.v) || 0, mt = Number(meta.ts) || 0;
      const lv = Number(local.metaV) || 0, lt = Number(local.metaTs) || 0;
      if ((lv && mv < lv) || (lt && mt && mt < lt)) {
        const mp = [...groupRoot(local.owner, gid), "meta"];
        void pullNow(mp).then(() => addTimer(() => { void clearNeeds([mp]); }, 1200));
        return;
      }
      const G = groupTagOf(gid);
      const my = mePub();
      const newMembers = meta.members.map(normMember).filter((m) => PUB_RE.test(m.pub));
      const newMap = new Map(newMembers.map((m) => [m.pub, m]));
      // Removed by the group owner: drop local membership without touching real contact tags.
      if (!newMap.has(my)) {
        for (const m of local.members || []) await unlinkGroupTag(m, G);
        await kernel.trust.setPathTags(groupRoot({ tid: meTid(), pub: my }, gid), []).catch(() => {});
        await mutateState((s) => { delete s.groups[gid]; });
        threadCache.delete(gid);
        peopleDirty = true;
        notifySoon();
        return;
      }
      const oldMap = new Map((local.members || []).map((m) => [normMember(m).pub, normMember(m)]));
      for (const m of newMembers) {
        if (m.pub === my) continue;
        if (!oldMap.has(m.pub)) await linkGroupTag(m, G);
        await ensurePathLaw(groupRoot(m, gid), groupLawTag(gid)).catch(() => {});
      }
      for (const m of local.members || []) {
        const nm = normMember(m);
        if (!newMap.has(nm.pub) && nm.pub !== my) await unlinkGroupTag(nm, G);
      }
      const next = Object.assign({}, local, {
        name: String(meta.name || local.name),
        owner: normMember(meta.owner || local.owner),
        members: newMembers,
        metaV: Math.max(lv, mv),
        metaTs: Math.max(lt, mt),
      });
      if (JSON.stringify(next) === JSON.stringify(local)) return;
      await mutateState((s) => { s.groups[gid] = next; });
      await loadGroupThread(gid, true);
      notifySoon();
    }
    async function leaveGroup(gid) {
      const st = await ensureState();
      const g = st.groups[gid];
      if (!g) return false;
      const G = groupTagOf(gid);
      const me = { tid: meTid(), pub: mePub() };
      const isOwner = !!(g.owner && normPub(g.owner.pub) === me.pub);
      // Owner leaving updates their meta to exclude themselves so remaining members stay in sync
      // without pointing to a non-existent new owner meta (group remains usable but edit-frozen).
      if (isOwner) {
        const meta = await readGroupMeta(me, gid).catch(() => null);
        const remaining = (g.members || []).map(normMember).filter((m) => m.pub && m.pub !== me.pub);
        const nextMeta = Object.assign({}, meta || {}, {
          gid,
          name: g.name,
          owner: me,
          members: remaining,
          v: ((meta && meta.v) || 1) + 1,
          ts: Date.now(),
        });
        await kernel.db.writeJSON([...groupRoot(me, gid), "meta"], nextMeta).catch(() => {});
      }
      try {
        await postGroupLive(groupRoot(me, gid), JSON.stringify({ wt: "gleave", gid }), g.members);
      } catch {}
      for (const m of g.members || []) await unlinkGroupTag(m, G);
      await kernel.trust.setPathTags(groupRoot(me, gid), []).catch(() => {});
      await mutateState((s) => { delete s.groups[gid]; });
      threadCache.delete(gid);
      peopleDirty = true;
      notifySoon();
      return true;
    }

    // ---- thread cache & incremental message merging ----
    function filterVisible(raw, key, st) {
      const cleared = (st.clearedAt && st.clearedAt[key]) || 0;
      const hidden = (st.hiddenMsgs && st.hiddenMsgs[key]) || {};
      const out = [];
      for (const m of raw || []) {
        const text = String((m && m.text) || "");
        if (!text.trim() || (Number(m.ts) || 0) <= cleared || hidden[m.id]) continue;
        out.push(m);
      }
      return out;
    }
    function unreadCount(visible, lastReadTs) {
      const mark = typeof lastReadTs === "number" ? lastReadTs : 0;
      let n = 0;
      for (const m of visible) if (m.dir === "in" && m.ts > mark) n++;
      return n;
    }
    function upsertRawMsg(entry, msg) {
      if (!msg || !msg.id || typeof msg.text !== "string" || !msg.text.trim()) return false;
      const raw = entry.raw;
      const idx = raw.findIndex((x) => x.id === msg.id && x.dir === msg.dir && normPub(x.sender && x.sender.pub) === normPub(msg.sender && msg.sender.pub));
      if (idx >= 0) {
        if (raw[idx].text === msg.text && raw[idx].ts === msg.ts) return false;
        raw[idx] = msg;
      } else {
        raw.push(msg);
      }
      raw.sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return true;
    }
    async function loadDmThread(peer, opts) {
      const pub = normPub(peer && peer.pub);
      const isMe = pub === mePub();
      const existing = threadCache.get(pub);
      if (existing && existing.loaded && !(opts && opts.force)) return existing;
      const minePath = await myThread(peer);
      const hasOut = !opts || opts.hasOut !== false;
      const hasIn = !isMe && (!opts || opts.hasIn !== false) && !!peer.traceid;
      const mine = hasOut ? (await kernel.feed(minePath).catch(() => [])).map((m) => Object.assign({}, m, {
        dir: "out",
        sender: { pub: mePub(), tid: meTid() },
      })) : [];
      const theirs = hasIn ? (await kernel.feed(theirThread(peer)).catch(() => [])).map((m) => Object.assign({}, m, {
        dir: "in",
        sender: { pub, tid: peer.traceid },
      })) : [];
      const raw = [...mine, ...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      let readTs = existing ? existing.readTs : 0;
      if (hasIn && stateCache && stateCache.readReceipts) {
        const rm = await kernel.db.resolveJSON([...theirThread(peer), "read"]).catch(() => null);
        if (rm && typeof rm.ts === "number") readTs = rm.ts;
      }
      const entry = { kind: isMe ? "me" : "dm", raw, readTs, loaded: true };
      threadCache.set(pub, entry);
      return entry;
    }
    async function loadGroupThread(gid, force) {
      const existing = threadCache.get(gid);
      if (existing && existing.loaded && !force) return existing;
      const st = await ensureState();
      const g = st.groups[gid];
      if (!g) return { kind: "group", raw: [], readTs: 0, loaded: true };
      const my = mePub();
      const raw = [];
      for (const m of g.members || []) {
        const nm = normMember(m);
        if (!nm.pub || !nm.tid) continue;
        for (const msg of await kernel.feed(groupRoot(nm, gid)).catch(() => [])) {
          if (!String(msg.text || "").trim()) continue;
          raw.push(Object.assign({}, msg, {
            dir: nm.pub === my ? "out" : "in",
            sender: nm,
          }));
        }
      }
      raw.sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const entry = { kind: "group", raw, readTs: 0, loaded: true };
      threadCache.set(gid, entry);
      return entry;
    }

    function formatMsg(rawMsg) {
      const ts = Number(rawMsg.ts) || 0;
      const dir = rawMsg.dir === "out" ? "out" : "in";
      const sPub = dir === "out" ? mePub() : normPub(rawMsg.sender && rawMsg.sender.pub);
      const sTid = dir === "out" ? meTid() : String((rawMsg.sender && (rawMsg.sender.tid || rawMsg.sender.traceid)) || "");
      const who = { pub: sPub, name: dir === "out" ? displayName(mePub(), meTid()) : displayName(sPub, sTid) };
      const base = { id: String(rawMsg.id || ""), ts, dir, who };
      const wt = parseWt(rawMsg.text);
      if (!wt) return Object.assign(base, { kind: "text", text: String(rawMsg.text || "") });
      const t = wt.wt;
      if (t === "text") {
        const out = Object.assign(base, { kind: "text", text: String(wt.text || "") });
        if (wt.re && wt.re.id) {
          out.re = { id: String(wt.re.id), text: String(wt.re.snippet || wt.re.text || "") };
        }
        return out;
      }
      if (t === "gupd") {
        return Object.assign(base, { kind: "note", text: wt.name ? zh("Group renamed to ", "群組更名為 ", "群组更名为 ") + String(wt.name) : zh("Group updated", "群組已更新", "群组已更新") });
      }
      if (t === "gleave") {
        return Object.assign(base, { kind: "note", text: who.name + " " + zh("left the group", "離開了群組", "离开了群组") });
      }
      if (t === "form.progress" || t === "form.close" || t === "form.remind" || t.startsWith("kyc.") || t.startsWith("intake.")) {
        return Object.assign(base, { kind: "note", text: previewText(rawMsg.text) });
      }
      if (t === "file") {
        const sender = { pub: sPub, traceid: sTid };
        if ((dir === "in" && !validIncomingFilePath(wt.path, sender)) || !validWtStrings(wt)) {
          return Object.assign(base, { kind: "note", text: zh("Invalid attachment", "無效的附件", "无效的附件") });
        }
        const mime = String(wt.mime || "");
        const name = String(wt.name || "file");
        const size = Number(wt.size) || 0;
        if (mime.startsWith("image/")) {
          const url = ensureImageUrl(wt.path, mime, size);
          const item = Object.assign(base, { kind: "image", name, text: zh("[Photo]", "[相片]", "[照片]") + " " + name });
          if (url) item.url = url;
          return item;
        }
        return Object.assign(base, {
          kind: "file",
          name,
          text: (mime.startsWith("video/") ? zh("[Video]", "[影片]", "[视频]") : zh("[File]", "[檔案]", "[文件]")) + " " + name + (size ? " (" + fmtSize(size) + ")" : ""),
        });
      }
      if (t === "voice") {
        const sender = { pub: sPub, traceid: sTid };
        if (dir === "in" && !validIncomingFilePath(wt.path, sender)) {
          return Object.assign(base, { kind: "note", text: zh("Invalid voice", "無效的語音", "无效的语音") });
        }
        const sec = Math.max(1, Math.round(Number(wt.dur) || 1));
        return Object.assign(base, { kind: "voice", name: String(wt.name || "voice"), text: zh("[Voice]", "[語音]", "[语音]") + " " + sec + "s" });
      }
      if (t === "loc") {
        const lat = Number(wt.lat), lng = Number(wt.lng);
        if (!validLatLng(lat, lng)) return Object.assign(base, { kind: "note", text: zh("Invalid location", "無效的位置", "无效的位置") });
        const label = String(wt.label || "").trim().slice(0, 120);
        return Object.assign(base, { kind: "place", name: label, text: zh("[Location]", "[位置]", "[位置]") + " " + (label || (lat.toFixed(4) + ", " + lng.toFixed(4))) });
      }
      if (t === "live") {
        const ended = !wt.until || Number(wt.until) <= Date.now();
        if (ended) return Object.assign(base, { kind: "note", text: zh("Live location ended", "即時位置已結束", "实时位置已结束") });
        return Object.assign(base, { kind: "place", text: zh("[Live location]", "[即時位置]", "[实时位置]") });
      }
      if (t === "card") {
        return Object.assign(base, { kind: "card", text: zh("[Contact]", "[名片]", "[名片]") + " " + String(wt.tid || wt.pub || "") });
      }
      if (t === "app") {
        const c = Array.isArray(wt.path) && wt.path[0] === "hub" && wt.path.length > 1 && String(wt.title || "").trim() ? wt : null;
        return Object.assign(base, c ? { kind: "app", name: String(c.title).slice(0, 80), text: String(c.title).slice(0, 80) + (c.text ? "\n" + String(c.text).slice(0, 400) : "") } : { kind: "note", text: "…" });
      }
      if (t === "ginv") {
        const nm = String(wt.name || zh("Group", "群組", "群组"));
        return Object.assign(base, { kind: "ginv", name: nm, text: zh("Group invite: ", "群組邀請：", "群组邀请：") + nm + " · " + zh("Join", "加入", "加入") });
      }
      return Object.assign(base, { kind: "note", text: previewText(rawMsg.text) });
    }

    // ---- roster, inbox, tags, people cache ----
    async function refreshRoster() {
      const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
      const my = mePub();
      rosterMap.clear();
      for (const p of (dir && dir.people) || []) {
        const pub = normPub(p && p.pub);
        if (!PUB_RE.test(pub) || pub === my) continue;
        const ctags = circleTags(p.tags || []);
        if (!ctags.length) continue;
        rosterMap.set(pub, { pub, tid: String(p.tid || p.traceid || ""), tags: ctags });
      }
      peopleDirty = true;
    }
    async function refreshPresence() {
      const list = await kernel.call("net.presence").catch(() => []);
      const next = new Set();
      for (const p of list || []) {
        const pub = normPub(p && p.pub);
        if (PUB_RE.test(pub)) next.add(pub);
      }
      if (kernel.p2p && kernel.p2p.byPub) {
        for (const [pub, peer] of kernel.p2p.byPub.entries()) {
          if (peer && peer.authed) next.add(normPub(pub));
        }
      }
      let diff = next.size !== onlineSet.size;
      if (!diff) for (const p of next) if (!onlineSet.has(p)) { diff = true; break; }
      if (diff) {
        onlineSet.clear();
        for (const p of next) onlineSet.add(p);
        peopleDirty = true;
        notifySoon();
      }
    }
    async function refreshInbox() {
      const st = await ensureState();
      const [incoming, kinRes] = await Promise.all([
        kernel.call("people.incoming").catch(() => []),
        kernel.call("bond.kin").catch(() => null),
      ]);
      const mineByPub = {};
      for (const t of incoming || []) {
        const pub = normPub(t && t.pub);
        if (!pub || mineByPub[pub]) continue;
        const r = rosterMap.get(pub);
        mineByPub[pub] = r ? r.tags : peopleTags(await kernel.call("people.tagsOf", pub).catch(() => []));
      }
      const rows = splitRequests(incoming, mineByPub)
        .filter((r) => !isBlocked(st, r.pub) && !isIncomingDismissed(st, r.pub, r.tags));
      const imps = rows.length
        ? await kernel.call("people.impressions", [rows.map((r) => r.pub)]).catch(() => ({}))
        : {};
      const requests = rows.map((r) => ({
        pub: r.pub,
        tid: r.tid,
        name: displayName(r.pub, r.tid),
        tags: r.tags,
        ts: r.ts,
        vouch: (imps && imps[r.pub] && imps[r.pub].vouch) | 0,
      })).sort((a, b) => (b.vouch - a.vouch) || (b.ts - a.ts));
      const rawAsks = kinRes && Array.isArray(kinRes.asks) ? kinRes.asks : [];
      const kin = rawAsks.map((a) => Object.assign({}, a, {
        name: (a && a.name) || displayName(a && a.pub, a && a.tid),
      }));
      inboxCache = { requests, kin };
      return inboxCache;
    }
    async function refreshTags() {
      const cat = await kernel.call("people.tags").catch(() => []);
      const st = stateCache || normState(null);
      const counts = new Map();
      for (const p of rosterMap.values()) {
        if (isBlocked(st, p.pub)) continue;
        for (const t of p.tags) counts.set(t, (counts.get(t) || 0) + 1);
      }
      const seen = new Set();
      const out = [];
      for (const row of cat || []) {
        if (!row || !row.tag || isThreadTag(row.tag) || isGroupTag(row.tag)) continue;
        seen.add(row.tag);
        out.push({ tag: row.tag, label: tagLabelOf(row.tag, row.preset), n: counts.get(row.tag) || 0 });
      }
      for (const [tag, n] of counts.entries()) {
        if (!seen.has(tag)) out.push({ tag, label: tagLabelOf(tag, null), n });
      }
      tagsCache = out;
      return out;
    }

    function buildBlockedRows(st) {
      const out = [];
      for (const [rawPub, rec] of Object.entries((st && st.blocked) || {})) {
        const pub = normPub(rawPub);
        if (!PUB_RE.test(pub) || pub === mePub()) continue;
        const tid = String((rec && rec.tid) || (rosterMap.get(pub) && rosterMap.get(pub).tid) || "");
        const alias = String((st.remarks && st.remarks[pub]) || "");
        out.push({
          key: pub,
          kind: "dm",
          pub,
          tid,
          name: displayName(pub, tid),
          alias,
          about: "",
          tags: [],
          online: false,
          last: null,
          unread: 0,
          pinned: false,
          muted: true,
          draft: "",
          blocked: true,
        });
      }
      return out;
    }

    function buildPeopleSync() {
      const st = stateCache || normState(null);
      const my = mePub();
      const myT = meTid();
      const rows = [];

      // Notes-to-self
      const meEntry = threadCache.get(my);
      const meVis = meEntry ? filterVisible(meEntry.raw, my, st) : [];
      const meLastRaw = meVis.length ? meVis[meVis.length - 1] : null;
      const meSoc = socialCache.get(my) || { name: "", about: "" };
      const meName = displayName(my, myT);
      rows.push({
        key: my,
        kind: "me",
        pub: my,
        tid: myT,
        name: meName,
        alias: String((st.remarks && st.remarks[my]) || ""),
        about: meSoc.about || "",
        tags: [],
        online: true,
        last: meLastRaw ? { ts: Number(meLastRaw.ts) || 0, text: previewText(meLastRaw.text), dir: "out" } : null,
        unread: 0,
        pinned: !!(st.pinned && st.pinned[my]),
        muted: false,
        draft: String((st.drafts && st.drafts[my]) || ""),
        _pinTs: Number((st.pinned && st.pinned[my]) || 0),
        _sortTs: meLastRaw ? (Number(meLastRaw.ts) || 0) : 0,
        _lk: meName.toLowerCase(),
      });

      // Contacts (all non-blocked contacts appear even with no messages)
      for (const r of rosterMap.values()) {
        if (isBlocked(st, r.pub)) continue;
        const off = isTalkOff(st, r.pub);
        const entry = !off ? threadCache.get(r.pub) : null;
        const vis = entry ? filterVisible(entry.raw, r.pub, st) : [];
        const lastRaw = vis.length ? vis[vis.length - 1] : null;
        const soc = socialCache.get(r.pub);
        const pinTs = Number((st.pinned && st.pinned[r.pub]) || 0);
        const draft = off ? "" : String((st.drafts && st.drafts[r.pub]) || "");
        const name = displayName(r.pub, r.tid);
        rows.push({
          key: r.pub,
          kind: "dm",
          pub: r.pub,
          tid: r.tid,
          name,
          alias: String((st.remarks && st.remarks[r.pub]) || ""),
          about: (soc && soc.about) || "",
          tags: r.tags.slice(),
          online: onlineSet.has(r.pub),
          last: lastRaw ? { ts: Number(lastRaw.ts) || 0, text: previewText(lastRaw.text), dir: lastRaw.dir } : null,
          unread: off ? 0 : unreadCount(vis, st.read && st.read[r.pub]),
          pinned: !!pinTs,
          muted: off || !!(st.muted && st.muted[r.pub]),
          draft,
          _pinTs: pinTs,
          _sortTs: lastRaw ? (Number(lastRaw.ts) || 0) : (draft.trim() ? 1 : 0),
          _lk: name.toLowerCase(),
        });
      }

      // Groups
      for (const [gid, g] of Object.entries(st.groups || {})) {
        if (!g || typeof g !== "object") continue;
        const entry = threadCache.get(gid);
        const vis = entry ? filterVisible(entry.raw, gid, st) : [];
        const lastRaw = vis.length ? vis[vis.length - 1] : null;
        let last = null;
        if (lastRaw) {
          let text = previewText(lastRaw.text);
          if (lastRaw.dir === "in" && lastRaw.sender) {
            text = displayName(lastRaw.sender.pub, lastRaw.sender.tid) + ": " + text;
          }
          last = { ts: Number(lastRaw.ts) || 0, text, dir: lastRaw.dir };
        }
        const pinTs = Number((st.pinned && st.pinned[gid]) || 0);
        const draft = String((st.drafts && st.drafts[gid]) || "");
        const name = String(g.name || zh("Group", "群組", "群组"));
        rows.push({
          key: gid,
          kind: "group",
          gid,
          mine: !!(g.owner && normPub(g.owner.pub) === my),
          pub: "",
          tid: "",
          name,
          about: "",
          tags: [],
          members: (g.members || []).map((m) => {
            const nm = normMember(m);
            return { pub: nm.pub, tid: nm.tid, name: displayName(nm.pub, nm.tid), me: nm.pub === my };
          }),
          online: false,
          last,
          unread: unreadCount(vis, st.read && st.read[gid]),
          pinned: !!pinTs,
          muted: !!(st.muted && st.muted[gid]),
          draft,
          _pinTs: pinTs,
          _sortTs: last ? last.ts : (Number(g.joinedAt) || 0),
          _lk: name.toLowerCase(),
        });
      }

      rows.sort((a, b) => {
        if (a._pinTs && !b._pinTs) return -1;
        if (!a._pinTs && b._pinTs) return 1;
        if (a._pinTs !== b._pinTs) return b._pinTs - a._pinTs;
        if (a._sortTs !== b._sortTs) return b._sortTs - a._sortTs;
        return a._lk < b._lk ? -1 : a._lk > b._lk ? 1 : 0;
      });
      for (const r of rows) { delete r._pinTs; delete r._sortTs; delete r._lk; }
      peopleCache = rows;
      peopleDirty = false;
      return rows;
    }

    // ---- initial load (only active threads touched; 5k quiet contacts cost 0 thread reads) ----
    async function initialLoad() {
      stateCache = await readStateFresh();
      await Promise.all([
        refreshRoster(),
        refreshPresence(),
        loadSocial(meTid(), mePub(), true),
      ]);
      const [outTidsList, profileTidsList] = await Promise.all([
        kernel.ledger.childrenOf([...PROFILE, meTid(), mePub(), TO]).catch(() => []),
        kernel.ledger.childrenOf(PROFILE).catch(() => []),
      ]);
      const outTids = new Set(outTidsList || []);
      const profileTids = new Set(profileTidsList || []);

      const active = [];
      for (const r of rosterMap.values()) {
        if (isBlocked(stateCache, r.pub)) continue;
        const hasOut = outTids.has(r.tid);
        const hasIn = profileTids.has(r.tid);
        if (hasOut || hasIn) active.push({ peer: { pub: r.pub, traceid: r.tid }, hasOut, hasIn });
      }
      const tasks = [
        () => loadDmThread(selfPeer(), { hasOut: outTids.has(meTid()), hasIn: false }),
        ...active.map((a) => async () => {
          if (a.hasIn) await loadSocial(a.peer.traceid, a.peer.pub).catch(() => {});
          await loadDmThread(a.peer, { hasOut: a.hasOut, hasIn: a.hasIn });
        }),
        ...Object.keys(stateCache.groups || {}).map((gid) => () => loadGroupThread(gid, true)),
      ];
      await runPool(tasks, CONCURRENCY, (fn) => (closed ? null : fn()));
      if (closed) return;
      buildPeopleSync();
      await Promise.all([refreshInbox(), refreshTags()]);
    }

    // ---- incremental event handlers ----
    function scheduleRosterRefresh() {
      if (closed || rosterT) return;
      rosterT = setTimeout(async () => {
        rosterT = 0;
        if (closed) return;
        await refreshRoster();
        await Promise.all([refreshTags(), refreshInbox()]);
        notifySoon();
      }, 60);
    }
    function scheduleInboxRefresh() {
      if (closed || inboxT) return;
      inboxT = setTimeout(async () => {
        inboxT = 0;
        if (closed) return;
        await refreshInbox();
        notifySoon();
      }, 60);
    }
    function parseThreadPath(segs) {
      if (segs[0] !== PROFILE[0]) return null;
      const my = mePub(), myT = meTid();
      if (segs.length === 6 && segs[3] === "groups") {
        return { kind: "group", senderTid: segs[1], senderPub: normPub(segs[2]), gid: segs[4], leaf: segs[5] };
      }
      if (segs.length === 7 && segs[3] === TO) {
        const aPub = normPub(segs[2]), bPub = normPub(segs[5]);
        if (aPub === my && segs[1] === myT && bPub === my && segs[4] === myT) {
          return { kind: "me", peerPub: my, peerTid: myT, dir: "out", leaf: segs[6] };
        }
        if (bPub === my && segs[4] === myT) {
          return { kind: "dm", peerPub: aPub, peerTid: segs[1], dir: "in", leaf: segs[6] };
        }
        if (aPub === my && segs[1] === myT) {
          return { kind: "dm", peerPub: bPub, peerTid: segs[4], dir: "out", leaf: segs[6] };
        }
      }
      return null;
    }
    function maybeNotifyIncoming(key, fromPub, text, isGroup, claim) {
      const st = stateCache;
      if (!st || isTalkOff(st, fromPub) || (st.muted && st.muted[key])) return;
      const wt = parseWt(text);
      if (wt && HIDDEN_NOTIFY[wt.wt]) return;
      const title = isGroup && st.groups[key] ? st.groups[key].name : displayName(fromPub, "");
      const body = isGroup ? displayName(fromPub, "") + ": " + previewText(text) : previewText(text);
      kernel.call("notify.push", {
        id: claim && claim.hash ? "msg-" + String(claim.pub || "").slice(0, 12) + "-" + String(claim.hash).slice(0, 24) : "cs-" + key.slice(0, 16) + "-" + Date.now(),
        kind: "chat",
        app: appName,
        thread: noticeThread(key),
        title,
        body,
        open: { path: ["hub", "consense"], cmd: isGroup ? "group" : "chat", arg: key },
      }).catch(() => {});
    }

    async function handleIncomingPost(ev) {
      if (closed || !ev || !ev.claim || !ev.claim.path) return;
      const segs = Array.isArray(ev.claim.path) ? ev.claim.path : String(ev.claim.path).split("\n");
      const info = parseThreadPath(segs);
      if (!info || info.leaf === "att" || info.leaf === "read") return;
      const st = await ensureState();
      const fromPub = normPub(ev.claim.pub);
      if (fromPub && isBlocked(st, fromPub)) return;
      const msg = ev.msg && typeof ev.msg.text === "string" ? ev.msg : await kernel.db.resolveJSON(segs).catch(() => null);
      if (!msg || typeof msg.text !== "string" || !msg.text.trim()) return;
      const rawMsg = Object.assign({ id: info.leaf }, msg);

      if (info.kind === "group") {
        if (!st.groups[info.gid]) return;
        const entry = threadCache.get(info.gid) || { kind: "group", raw: [], readTs: 0, loaded: true };
        threadCache.set(info.gid, entry);
        const dir = info.senderPub === mePub() ? "out" : "in";
        rawMsg.dir = dir;
        rawMsg.sender = { pub: info.senderPub, tid: info.senderTid };
        if (upsertRawMsg(entry, rawMsg)) {
          peopleDirty = true;
          notifySoon();
        }
        const wt = parseWt(rawMsg.text);
        if (wt && (wt.wt === "gupd" || wt.wt === "gleave") && wt.gid === info.gid) {
          reconcileGroupFromOwner(info.gid).catch(() => {});
        }
        if (ev.notify && dir === "in") maybeNotifyIncoming(info.gid, info.senderPub, rawMsg.text, true, ev.claim);
        return;
      }

      const entry = threadCache.get(info.peerPub) || { kind: info.kind, raw: [], readTs: 0, loaded: true };
      threadCache.set(info.peerPub, entry);
      rawMsg.dir = info.dir;
      rawMsg.sender = info.dir === "out" ? { pub: mePub(), tid: meTid() } : { pub: info.peerPub, tid: info.peerTid };
      const changed = upsertRawMsg(entry, rawMsg);
      if (isTalkOff(st, info.peerPub)) return;
      if (changed) {
        peopleDirty = true;
        notifySoon();
      }
      if (ev.notify && info.dir === "in") maybeNotifyIncoming(info.peerPub, info.peerPub, rawMsg.text, false, ev.claim);
    }

    const pendingWatchBlobs = new Set();
    function watchBlobSettle(segs, onReady) {
      const pk = pathKey(segs);
      if (pendingWatchBlobs.has(pk) || closed) return;
      pendingWatchBlobs.add(pk);
      const delays = [150, 400, 1000, 2000, 4000];
      let i = 0;
      const step = async () => {
        if (closed) { pendingWatchBlobs.delete(pk); return; }
        const m = await kernel.db.resolveJSON(segs).catch(() => null);
        if (m && typeof m.text === "string") {
          pendingWatchBlobs.delete(pk);
          onReady(m);
          return;
        }
        if (i >= delays.length) { pendingWatchBlobs.delete(pk); return; }
        addTimer(step, delays[i++]);
      };
      addTimer(step, delays[i++]);
    }

    async function handleProfileWatch(pathStr) {
      if (closed) return;
      const segs = String(pathStr || "").split("\n").filter(Boolean);
      if (!segs.length) return;
      const sp = statePath();
      if (segs.length === sp.length && sp.every((s, i) => segs[i] === s)) {
        if (ownStateWrites > 0) return;
        stateCache = await readStateFresh();
        peopleDirty = true;
        notifySoon();
        return;
      }
      if (segs.length === 4 && segs[3] === "social.json" && PUB_RE.test(segs[2])) {
        await loadSocial(segs[1], segs[2], true);
        peopleDirty = true;
        notifySoon();
        return;
      }
      const info = parseThreadPath(segs);
      if (!info) return;
      if (info.kind === "group") {
        if (info.leaf === "meta") {
          reconcileGroupFromOwner(info.gid).catch(() => {});
          return;
        }
        if (info.leaf === "att") return;
        const st = await ensureState();
        if (!st.groups[info.gid]) return;
        const m = await kernel.db.resolveJSON(segs).catch(() => null);
        const applyG = (doc) => {
          const entry = threadCache.get(info.gid) || { kind: "group", raw: [], readTs: 0, loaded: true };
          threadCache.set(info.gid, entry);
          const rawMsg = Object.assign({ id: info.leaf }, doc, {
            dir: info.senderPub === mePub() ? "out" : "in",
            sender: { pub: info.senderPub, tid: info.senderTid },
          });
          if (upsertRawMsg(entry, rawMsg)) {
            const wt = parseWt(rawMsg.text);
            if (wt && (wt.wt === "gupd" || wt.wt === "gleave") && wt.gid === info.gid) {
              reconcileGroupFromOwner(info.gid).catch(() => {});
            }
            peopleDirty = true;
            notifySoon();
          }
        };
        if (m && typeof m.text === "string") applyG(m);
        else watchBlobSettle(segs, applyG);
        return;
      }
      if (info.leaf === "read" && info.dir === "in") {
        const rm = await kernel.db.resolveJSON(segs).catch(() => null);
        const ts = rm && typeof rm.ts === "number" ? rm.ts : 0;
        const entry = threadCache.get(info.peerPub);
        if (entry && ts > entry.readTs) {
          entry.readTs = ts;
          notifySoon();
        }
        return;
      }
      if (info.leaf === "att" || info.leaf === "read") return;
      const st = await ensureState();
      if (isBlocked(st, info.peerPub)) return;
      const m = await kernel.db.resolveJSON(segs).catch(() => null);
      const applyDm = (doc) => {
        const entry = threadCache.get(info.peerPub) || { kind: info.kind, raw: [], readTs: 0, loaded: true };
        threadCache.set(info.peerPub, entry);
        const rawMsg = Object.assign({ id: info.leaf }, doc, {
          dir: info.dir,
          sender: info.dir === "out" ? { pub: mePub(), tid: meTid() } : { pub: info.peerPub, tid: info.peerTid },
        });
        if (upsertRawMsg(entry, rawMsg)) {
          peopleDirty = true;
          if (!isTalkOff(stateCache, info.peerPub)) notifySoon();
        }
      };
      if (m && typeof m.text === "string") applyDm(m);
      else watchBlobSettle(segs, applyDm);
    }

    function handleContactWatch(pathStr) {
      if (closed) return;
      const segs = String(pathStr || "").split("\n").filter(Boolean);
      if (segs[0] !== "contact") return;
      const my = mePub(), myT = meTid();
      if (segs[1] === myT && normPub(segs[2]) === my) {
        scheduleRosterRefresh();
        return;
      }
      if (segs.length >= 6 && segs[3] === TO && segs[4] === myT && normPub(segs[5]) === my) {
        scheduleInboxRefresh();
      }
    }

    function handleTypingFrame(from, frame) {
      if (closed || !frame || typeof frame.t !== "string") return;
      if (frame.t !== appName + ".typing" && frame.t !== "consense.typing" && frame.t !== "worldtalk.typing") return;
      const pub = normPub(from && from.pub);
      if (!PUB_RE.test(pub) || pub === mePub()) return;
      if (isTalkOff(stateCache, pub)) return;
      const key = frame.gid ? String(frame.gid) : pub;
      if (!frame.gid && !rosterMap.has(pub)) return;
      const until = Date.now() + TYPING_SHOW_MS;
      typingUntil.set(key, until);
      notifySoon();
      addTimer(() => {
        if ((typingUntil.get(key) || 0) <= Date.now()) {
          typingUntil.delete(key);
          notifySoon();
        }
      }, TYPING_SHOW_MS + 50);
    }

    // Wire events before initial load so nothing arriving during open() is missed.
    if (typeof kernel.on === "function") {
      offs.push(kernel.on("post", (ev) => { handleIncomingPost(ev).catch(() => {}); }));
      offs.push(kernel.on("peer", (peer) => {
        const pub = normPub(peer && peer.pub);
        if (!PUB_RE.test(pub)) return;
        if (!onlineSet.has(pub)) {
          onlineSet.add(pub);
          peopleDirty = true;
          notifySoon();
        }
        flushPendingPush(pub).catch(() => {});
        if (rosterMap.has(pub) && !isBlocked(stateCache, pub)) {
          void catchUpThread(pub, true);
        }
      }));
      offs.push(kernel.on("key", () => scheduleRosterRefresh()));
      offs.push(kernel.on("bond", () => scheduleInboxRefresh()));
      offs.push(kernel.on("action", (ev) => { if (ev && ev.t === "card") kernel.call("action.take", { id: ev.id }).then((c) => (c && c.to.gid ? postBody(c.to.gid, c.body) : null)).catch(() => {}); }));
      offs.push(kernel.on("identity", () => {
        stateCache = null;
        threadCache.clear();
        socialCache.clear();
        lawsEnsured.clear();
        peopleDirty = true;
        initialLoad().then(notifySoon).catch(() => {});
      }));
    }
    offs.push(subscribeFrames(handleTypingFrame));
    if (kernel.db && typeof kernel.db.watch === "function") {
      const w1 = kernel.db.watch(PROFILE, (p) => { handleProfileWatch(p).catch(() => {}); });
      const w2 = kernel.db.watch(["contact"], (p) => handleContactWatch(p));
      if (typeof w1 === "function") offs.push(w1);
      if (typeof w2 === "function") offs.push(w2);
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      const onVis = () => {
        if (!closed && document.visibilityState === "visible" && activeKey) {
          void catchUpThread(activeKey, true);
        }
      };
      document.addEventListener("visibilitychange", onVis);
      offs.push(() => document.removeEventListener("visibilitychange", onVis));
    }
    presenceT = setInterval(() => {
      if (!closed) refreshPresence().catch(() => {});
    }, PRESENCE_MS);
    if (presenceT && typeof presenceT.unref === "function") presenceT.unref();

    await initialLoad();

    // ---- hidden file picker helper (minimal DOM only) ----
    function pickFile(accept) {
      if (typeof document === "undefined" || !document.createElement) {
        return Promise.reject(new Error("file picker unavailable"));
      }
      return new Promise((resolve, reject) => {
        const inp = document.createElement("input");
        inp.type = "file";
        if (accept) inp.accept = accept;
        inp.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
        let settled = false;
        const done = (err, file) => {
          if (settled) return;
          settled = true;
          if (typeof window !== "undefined") window.removeEventListener("focus", onFocus, true);
          inp.remove();
          if (err) reject(err); else resolve(file);
        };
        const onFocus = () => {
          addTimer(() => {
            if (!settled && (!inp.files || !inp.files[0])) done(new Error("cancelled"));
          }, 300);
        };
        inp.onchange = () => done(null, inp.files && inp.files[0] ? inp.files[0] : null);
        inp.oncancel = () => done(new Error("cancelled"));
        if (typeof window !== "undefined") window.addEventListener("focus", onFocus, true);
        (document.body || document.documentElement).appendChild(inp);
        inp.click();
      });
    }

    async function toOf(k) { const st = await ensureState(), g = st.groups[k]; if (g) return { gid: k, name: g.name || "", n: (g.members || []).length }; const p = await resolvePeer(normPub(k)); return { pub: normPub(k), tid: p.traceid || "" }; }
    async function postBody(key, body, opts) {
      const k = String(key || "").trim();
      const st = await ensureState();
      if (st.groups[k]) {
        const g = st.groups[k];
        const me = { tid: meTid(), pub: mePub() };
        const r = await postGroupLive(groupRoot(me, k), body, g.members, { retry: true });
        const ts = Number(String(r.msgId || "").slice(0, 14)) || Date.now();
        const entry = threadCache.get(k) || { kind: "group", raw: [], readTs: 0, loaded: true };
        threadCache.set(k, entry);
        upsertRawMsg(entry, { id: r.msgId, from: me.tid, text: body, ts, dir: "out", sender: me });
        peopleDirty = true;
        notifySoon();
        return r;
      }
      const pub = normPub(k);
      if (!PUB_RE.test(pub)) throw new Error("unknown thread: " + key);
      const peer = await resolvePeer(pub);
      if (!peer.traceid) throw new Error("missing contact address");
      if (pub !== mePub()) await ensureChatLaws(peer);
      const r = await postLive(await myThread(peer), body, pub, opts);
      const ts = Number(String(r.msgId || "").slice(0, 14)) || Date.now();
      const entry = threadCache.get(pub) || { kind: pub === mePub() ? "me" : "dm", raw: [], readTs: 0, loaded: true };
      threadCache.set(pub, entry);
      upsertRawMsg(entry, { id: r.msgId, from: meTid(), text: body, ts, dir: "out", sender: { pub: mePub(), tid: meTid() } });
      peopleDirty = true;
      notifySoon();
      return r;
    }

    async function attPathFor(key) {
      const st = await ensureState();
      const attId = Date.now() + "-" + Math.random().toString(36).slice(2, 10);
      if (st.groups[key]) return [...PROFILE, meTid(), mePub(), "att", attId];
      const peer = await resolvePeer(key);
      if (!peer.traceid) throw new Error("missing contact address");
      return [...(await myThread(peer)), "att", attId];
    }

    // ---- public API ----
    const api = {
      on(fn) {
        if (closed || typeof fn !== "function") return () => {};
        subs.add(fn);
        return () => { subs.delete(fn); };
      },

      close() {
        if (closed) return;
        closed = true;
        clearTimeout(notifyT); notifyT = 0;
        clearTimeout(rosterT); rosterT = 0;
        clearTimeout(inboxT); inboxT = 0;
        clearInterval(presenceT); presenceT = 0;
        for (const id of timers) clearTimeout(id);
        timers.clear();
        for (const off of offs) { try { off(); } catch {} }
        offs.length = 0;
        subs.clear();
        if (playingAudio) { try { playingAudio.pause(); } catch {} playingAudio = null; }
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          for (const url of blobCache.values()) { try { URL.revokeObjectURL(url); } catch {} }
        }
        blobCache.clear();
      },

      async counts() {
        const ppl = peopleDirty || !peopleCache ? buildPeopleSync() : peopleCache;
        let unread = 0;
        for (const p of ppl) if (!p.muted && p.unread > 0) unread += p.unread;
        return {
          asks: (inboxCache.requests ? inboxCache.requests.length : 0) + (inboxCache.kin ? inboxCache.kin.length : 0),
          unread,
        };
      },

      async people(opts) {
        const list = peopleDirty || !peopleCache ? buildPeopleSync() : peopleCache;
        if (opts && opts.includeBlocked) {
          const st = await ensureState();
          return list.concat(buildBlockedRows(st));
        }
        return list.slice();
      },

      async inbox() {
        await refreshInbox();
        return {
          requests: inboxCache.requests.slice(),
          kin: inboxCache.kin.slice(),
        };
      },

      async tags() {
        await refreshTags();
        return tagsCache.slice();
      },

      async thread(key) {
        const k = String(key || "").trim();
        const st = await ensureState();
        activeKey = k;
        const typing = (typingUntil.get(k) || 0) > Date.now();
        if (st.groups[k]) {
          const entry = await loadGroupThread(k, false);
          void catchUpThread(k, false);
          const vis = filterVisible(entry.raw, k, st);
          return { typing, readTs: 0, msgs: vis.map((m) => formatMsg(m)) };
        }
        const pub = normPub(k);
        if (!PUB_RE.test(pub) || isTalkOff(st, pub)) {
          return { typing: false, readTs: 0, msgs: [] };
        }
        const peer = await resolvePeer(pub);
        const entry = threadCache.get(pub) || (peer.traceid ? await loadDmThread(peer) : { kind: "dm", raw: [], readTs: 0, loaded: true });
        if (pub !== mePub()) void catchUpThread(pub, false);
        if (pub !== mePub() && st.readReceipts && peer.traceid && !entry.readTs) {
          const rm = await kernel.db.resolveJSON([...theirThread(peer), "read"]).catch(() => null);
          if (rm && typeof rm.ts === "number") entry.readTs = rm.ts;
        }
        const vis = filterVisible(entry.raw, pub, st);
        return {
          typing,
          readTs: pub === mePub() || !st.readReceipts ? 0 : (entry.readTs || 0),
          msgs: vis.map((m) => formatMsg(m)),
        };
      },

      async send(key, body) {
        const text = String((body && body.text) || "").trim();
        if (!text) return null;
        const re = body && body.re && body.re.id ? body.re : null;
        if (!re) return postBody(key, text);
        const st = await ensureState();
        const k = String(key || "").trim();
        const tkey = st.groups[k] ? k : normPub(k);
        const entry = threadCache.get(tkey);
        const orig = entry && entry.raw.find((m) => m.id === String(re.id));
        const from = normPub(re.from) || (orig ? (orig.dir === "out" ? mePub() : normPub(orig.sender && orig.sender.pub)) : "");
        const snippet = String(re.text != null ? re.text : (re.snippet || "")).slice(0, 80);
        const wire = JSON.stringify({ wt: "text", text, re: { id: String(re.id), from, snippet } });
        return postBody(key, wire);
      },

      async hide(key, id) {
        const k = String(key || "").trim();
        const msgId = String(id || "").trim();
        if (!k || !msgId) return;
        const st = await ensureState();
        const tkey = st.groups[k] ? k : normPub(k);
        await mutateState((s) => {
          const cur = asObj(s.hiddenMsgs[tkey]);
          if (cur[msgId]) return false;
          cur[msgId] = 1;
          s.hiddenMsgs[tkey] = cur;
        });
        peopleDirty = true;
        notifySoon();
      },

      async forward(key, id, toKey) {
        const k = String(key || "").trim();
        const msgId = String(id || "").trim();
        const dest = String(toKey || "").trim();
        if (!k || !msgId || !dest) throw new Error("forward needs source, message id and destination");
        const st = await ensureState();
        const tkey = st.groups[k] ? k : normPub(k);
        const entry = threadCache.get(tkey) || (st.groups[k] ? await loadGroupThread(k) : await loadDmThread(await resolvePeer(tkey)));
        const raw = (entry && entry.raw || []).find((m) => m.id === msgId);
        if (!raw) throw new Error("message not found");
        const wt = parseWt(raw.text);
        if (!wt) return postBody(dest, raw.text);
        if (wt.wt === "text") return postBody(dest, JSON.stringify({ wt: "text", text: wt.text }));
        if (wt.wt === "loc" || wt.wt === "card") return postBody(dest, raw.text);
        if (wt.wt === "file" || wt.wt === "voice") {
          const sender = { pub: normPub(raw.sender && raw.sender.pub), traceid: String((raw.sender && (raw.sender.tid || raw.sender.traceid)) || "") };
          if (raw.dir === "in" && !validIncomingFilePath(wt.path, sender)) throw new Error("invalid attachment path");
          let bytes = await kernel.db.resolve(wt.path).catch(() => undefined);
          if (!bytes) bytes = await fetchFileBytes(wt.path);
          const newPath = await attPathFor(dest);
          await kernel.db.write(newPath, new Uint8Array(bytes), { kind: "file", name: wt.name, mime: wt.mime });
          const payload = Object.assign({}, wt, { path: newPath });
          return postBody(dest, JSON.stringify(payload));
        }
        return postBody(dest, previewText(raw.text));
      },

      async alias(pub, name) {
        const p = normPub(pub);
        if (!PUB_RE.test(p)) throw new Error("bad pub");
        const v = String(name == null ? "" : name).trim().slice(0, 80);
        await mutateState((s) => {
          const prev = String((s.remarks && s.remarks[p]) || "");
          if (v === prev) return false;
          if (v) s.remarks[p] = v;
          else delete s.remarks[p];
        });
        peopleDirty = true;
        notifySoon();
      },

      async read(key) {
        const k = String(key || "").trim();
        const st = await ensureState();
        const isGroup = !!st.groups[k];
        const tkey = isGroup ? k : normPub(k);
        let entry = threadCache.get(tkey);
        if (!entry) {
          entry = isGroup ? await loadGroupThread(k, false) : await loadDmThread(await resolvePeer(tkey));
        }
        const vis = entry ? filterVisible(entry.raw, tkey, st) : [];
        let maxIn = 0;
        for (const m of vis) if (m.dir === "in" && m.ts > maxIn) maxIn = m.ts;
        if (!maxIn) return;
        const prev = (st.read && st.read[tkey]) || 0;
        if (maxIn > prev) {
          await mutateState((s) => {
            if (maxIn <= (s.read[tkey] || 0)) return false;
            s.read[tkey] = maxIn;
          });
          kernel.call("notify.readThread", noticeThread(tkey)).catch(() => {});
          notifySoon();
        }
        if (!isGroup && tkey !== mePub() && st.readReceipts) {
          const last = lastReceiptSent.get(tkey) || { ts: 0, at: 0 };
          const now = Date.now();
          if (maxIn > last.ts && now - last.at >= READ_RECEIPT_WRITE_MS) {
            const peer = await resolvePeer(tkey);
            if (peer.traceid) {
              lastReceiptSent.set(tkey, { ts: maxIn, at: now });
              await kernel.db.writeJSON([...(await myThread(peer)), "read"], { ts: maxIn }).catch(() => {});
            }
          }
        }
      },

      async draft(key, text) {
        const k = String(key || "").trim();
        if (!k) return;
        const st = await ensureState();
        const tkey = st.groups[k] ? k : normPub(k);
        const v = String(text == null ? "" : text);
        const want = v.trim() ? v : "";
        const cur = String((st.drafts && st.drafts[tkey]) || "");
        if (want === cur) return;
        await mutateState((s) => {
          if (want) s.drafts[tkey] = want;
          else delete s.drafts[tkey];
        });
        notifySoon();
      },

      typing(key) {
        if (closed) return;
        const k = String(key || "").trim();
        const st = stateCache;
        if (!k || !st) return;
        const now = Date.now();
        if (now - (lastTypingSent.get(k) || 0) < TYPING_SEND_MS) return;
        lastTypingSent.set(k, now);
        if (st.groups[k]) {
          const my = mePub();
          for (const m of st.groups[k].members || []) {
            const p = normPub(m && m.pub);
            if (p && p !== my && !isTalkOff(st, p)) {
              peerSend(p, { t: appName + ".typing", gid: k });
            }
          }
          return;
        }
        const pub = normPub(k);
        if (!PUB_RE.test(pub) || pub === mePub() || isTalkOff(st, pub)) return;
        peerSend(pub, { t: appName + ".typing" });
      },

      async call(key, video) {
        const k = String(key || "").trim();
        const st = await ensureState();
        let peers = [], title = "", gid = "";
        if (st.groups[k]) {
          const g = st.groups[k];
          const my = mePub();
          peers = (g.members || []).map(normMember)
            .filter((m) => m.pub && m.pub !== my && !isBlocked(st, m.pub))
            .map((m) => Object.assign({}, m, { name: displayName(m.pub, m.tid) }));
          title = g.name || zh("Group", "群組", "群组");
          gid = k;
          const invites = await kernel.call("media.invites").catch(() => []);
          const inv = (invites || []).find((x) => x && x.gid === gid);
          if (inv) return kernel.call("media.join", { room: inv.room, video: !!video });
        } else {
          const pub = normPub(k);
          if (!PUB_RE.test(pub) || pub === mePub()) throw new Error(zh("No one to call.", "沒有可通話的對象。", "没有可通话的对象。"));
          const peer = await resolvePeer(pub);
          peers = [{ pub, tid: peer.traceid, name: displayName(pub, peer.traceid) }];
        }
        if (!peers.length) throw new Error(zh("No one to call yet.", "還沒有可以通話的人。", "还没有可以通话的人。"));
        return kernel.call("media.call", { peers, video: !!video, title, gid });
      },

      /** What programs offer in this conversation: the same list every place where people talk shows. */
      actions: async (key) => { const st = await ensureState(); return (await kernel.call("action.list", { chat: st.groups[key] ? "group" : "direct", apps: true }).catch(() => [])) || []; },
      act: async (key, id) => kernel.call("action.open", { id, to: await toOf(String(key || "").trim()) }),

      async attach(key, kind) {
        const k = String(key || "").trim();
        if (kind === "photo" || kind === "file") {
          const file = await pickFile(kind === "photo" ? "image/*,video/*" : "");
          if (!file) return null;
          if (file.size > SEND_FILE_MAX) throw new Error("Max " + Math.round(SEND_FILE_MAX / (1024 * 1024)) + " MB");
          const path = await attPathFor(k);
          const mime = file.type || "application/octet-stream";
          const meta = { kind: "file", name: file.name, mime };
          let bytes = null;
          if (typeof kernel.db.writeStream === "function" && typeof file.stream === "function") {
            await kernel.db.writeStream(path, file, meta, { maxBytes: SEND_FILE_MAX });
          } else {
            bytes = new Uint8Array(await file.arrayBuffer());
            await kernel.db.write(path, bytes, meta);
          }
          if (mime.startsWith("image/") && bytes) blobUrlFor(path, bytes, mime);
          return postBody(k, JSON.stringify({ wt: "file", name: file.name, mime, size: file.size, path }));
        }
        if (kind === "voice") {
          await kernel.call("mic.start", { maxMs: VOICE_MAX_MS });
          let pick = "send";
          if (LT.ui && typeof LT.ui.choice === "function") {
            pick = await LT.ui.choice(zh("Recording voice…", "正在錄音…", "正在录音…"), [
              { id: "send", label: zh("Send", "送出", "发送") },
              { id: "cancel", label: zh("Cancel", "取消", "取消") },
            ]);
          }
          if (pick !== "send" && pick !== 0) {
            await kernel.call("mic.cancel").catch(() => {});
            return null;
          }
          const rec = await kernel.call("mic.stop");
          if (!rec || !rec.bytes || rec.ms < VOICE_MIN_MS) return null;
          const mime = rec.mime || "audio/webm";
          const path = await attPathFor(k);
          const name = "voice-" + path[path.length - 1] + (mime.includes("mp4") ? ".m4a" : ".webm");
          await kernel.db.write(path, rec.bytes, { kind: "file", name, mime });
          return postBody(k, JSON.stringify({ wt: "voice", name, mime, size: rec.bytes.byteLength, path, dur: rec.ms / 1000 }));
        }
        if (kind === "place") {
          const pos = await kernel.call("geo.once");
          const lat = Number(pos && pos.lat), lng = Number(pos && pos.lng);
          if (!validLatLng(lat, lng)) throw new Error("invalid position");
          const label = String((pos && pos.city) || "").trim().slice(0, 120);
          return postBody(k, JSON.stringify({ wt: "loc", lat, lng, label }));
        }
        throw new Error("unknown attachment kind: " + kind);
      },

      async openItem(key, id) {
        const k = String(key || "").trim();
        const st = await ensureState();
        const tkey = st.groups[k] ? k : normPub(k);
        const entry = threadCache.get(tkey) || (st.groups[k] ? await loadGroupThread(k) : await loadDmThread(await resolvePeer(tkey)));
        const raw = (entry && entry.raw || []).find((m) => m.id === id);
        if (!raw) throw new Error("item not found");
        const wt = parseWt(raw.text);
        if (!wt) return null;

        if (wt.wt === "app") { const c = LT.Action && LT.Action.readCard ? LT.Action.readCard(wt) : { path: [].concat(wt.path || []).map(String), cmd: String(wt.cmd || "").slice(0, 40), arg: wt.arg }; if (c) await kernel.call("action.open", { path: c.path, cmd: c.cmd, arg: c.arg, to: await toOf(tkey) }); return null; }
        if (wt.wt === "ginv") {
          await joinGroupMeta({ gid: wt.gid, name: wt.name, owner: wt.owner, members: wt.members, v: wt.v, ts: wt.ts });
          await reconcileGroupFromOwner(wt.gid).catch(() => {});
          notifySoon();
          return { joined: wt.gid };
        }
        if (wt.wt === "file") {
          const sender = { pub: normPub(raw.sender && raw.sender.pub), traceid: String((raw.sender && (raw.sender.tid || raw.sender.traceid)) || "") };
          if (raw.dir === "in" && !validIncomingFilePath(wt.path, sender)) throw new Error("invalid attachment path");
          const bytes = await fetchFileBytes(wt.path);
          const mime = String(wt.mime || "application/octet-stream");
          const name = String(wt.name || "file");
          const url = blobUrlFor(wt.path, bytes, mime);
          if (mime.startsWith("image/")) {
            notifySoon();
          } else if (url && typeof document !== "undefined" && document.createElement) {
            const a = document.createElement("a");
            a.href = url;
            a.download = name;
            a.style.display = "none";
            (document.body || document.documentElement).appendChild(a);
            a.click();
            a.remove();
          }
          return { url, name, mime, size: bytes.byteLength };
        }
        if (wt.wt === "voice") {
          const sender = { pub: normPub(raw.sender && raw.sender.pub), traceid: String((raw.sender && (raw.sender.tid || raw.sender.traceid)) || "") };
          if (raw.dir === "in" && !validIncomingFilePath(wt.path, sender)) throw new Error("invalid voice path");
          const bytes = await fetchFileBytes(wt.path);
          const url = blobUrlFor(wt.path, bytes, wt.mime || "audio/webm");
          if (url && typeof Audio !== "undefined") {
            if (playingAudio) { try { playingAudio.pause(); } catch {} }
            const audio = new Audio(url);
            playingAudio = audio;
            audio.onended = () => { if (playingAudio === audio) playingAudio = null; };
            await audio.play().catch(() => {});
          }
          return { url, dur: Number(wt.dur) || 0 };
        }
        if (wt.wt === "loc" || wt.wt === "live") {
          const lat = Number(wt.lat), lng = Number(wt.lng);
          if (!validLatLng(lat, lng)) throw new Error("invalid location");
          const mapUrl = "https://www.openstreetmap.org/?mlat=" + lat + "&mlon=" + lng + "#map=16/" + lat + "/" + lng;
          await kernel.call("device.openUrl", mapUrl).catch(() => kernel.call("device.copy", lat + "," + lng).catch(() => {}));
          return { lat, lng, label: String(wt.label || "") };
        }
        if (wt.wt === "card" && wt.pub) {
          await api.meet({ pub: wt.pub, tid: wt.tid });
          return { pub: normPub(wt.pub), tid: String(wt.tid || "") };
        }
        return null;
      },

      async accept(pub, tags) {
        const p = normPub(pub);
        if (!PUB_RE.test(p) || p === mePub()) throw new Error("bad pub");
        await refreshInbox();
        const req = inboxCache.requests.find((r) => r.pub === p);
        const peer = req && req.tid ? { pub: p, traceid: req.tid } : await resolvePeer(p);
        if (!peer.traceid) throw new Error("missing contact address");
        await kernel.call("people.set", [peer.traceid, p, tags && tags.length ? tags : ["friend"]]);
        await ensureChatLaws(peer);
        const greet = zh(
          "I've accepted your friend request. Now let's chat!",
          "我已通過你的朋友驗證請求，現在我們可以開始聊天了。",
          "我通过了你的朋友验证请求，现在我们可以开始聊天了。"
        );
        await postBody(p, greet, { retry: true }).catch(() => {});
        await mutateState((s) => {
          if (!s.dismissed[p]) return false;
          delete s.dismissed[p];
        });
        await refreshRoster();
        await Promise.all([refreshInbox(), refreshTags()]);
        notifySoon();
      },

      async dismiss(pub) {
        const p = normPub(pub);
        if (!PUB_RE.test(p)) return;
        let req = inboxCache.requests.find((r) => r.pub === p);
        if (!req) {
          await refreshInbox();
          req = inboxCache.requests.find((r) => r.pub === p);
        }
        const sig = incomingTagSig(req ? req.tags : []);
        await mutateState((s) => {
          s.dismissed[p] = { sig, ts: Date.now() };
        });
        inboxCache.requests = inboxCache.requests.filter((r) => r.pub !== p);
        notifySoon();
      },

      async meet(who, tags) {
        const p = normPub(who && who.pub);
        let tid = String((who && (who.tid || who.traceid)) || "").trim();
        if (!PUB_RE.test(p) || p === mePub()) throw new Error("bad contact");
        if (!tid) tid = (await resolvePeer(p)).traceid;
        if (!tid) throw new Error("missing contact address");
        const cur = circleTags(await kernel.call("people.tagsOf", p).catch(() => []));
        if (tags && tags.length) await kernel.call("people.set", [tid, p, [...new Set([...cur, ...tags])]]);
        else if (!cur.length) await kernel.call("people.link", [tid, p, "friend"]);
        await ensureChatLaws({ pub: p, traceid: tid });
        await refreshRoster();
        await Promise.all([refreshInbox(), refreshTags()]);
        notifySoon();
        return { pub: p, tid };
      },

      async scan() {
        let r;
        try {
          const opts = { plugin: "qr", title: zh("Scan card", "掃描名片", "扫描名片") };
          r = typeof kernel.cameraOpen === "function"
            ? await kernel.cameraOpen(opts)
            : await kernel.call("camera.open", opts);
        } catch (e) {
          if (e && (e.name === "AbortError" || String(e.message || "") === "cancelled")) return null;
          throw e;
        }
        const val = r && r.value ? String(r.value).trim() : "";
        if (!val) return null;
        const c = parseHit(val);
        if (c.pub && c.pub === mePub()) throw new Error(zh("That is your own card.", "這是你自己的名片。", "这是你自己的名片。"));
        if (c.pub) {
          if (!c.tid) c.tid = (await resolvePeer(c.pub)).traceid;
          return { pub: c.pub, tid: c.tid, name: displayName(c.pub, c.tid) };
        }
        if (c.tid) {
          const hits = await api.find(c.tid);
          return hits[0] || null;
        }
        return null;
      },

      async find(q) {
        const rawQ = String(q || "").trim();
        const hit = parseHit(rawQ);
        if (!hit.tid && !hit.pub) return [];
        const my = mePub();
        const st = await ensureState();
        if (hit.tid && hit.pub) {
          return hit.pub === my ? [] : [{ pub: hit.pub, tid: hit.tid, name: displayName(hit.pub, hit.tid), blocked: isBlocked(st, hit.pub) }];
        }
        const found = [];
        if (hit.pub && hit.pub !== my) {
          const info = await resolvePeer(hit.pub);
          found.push({ pub: hit.pub, tid: info.traceid });
        }
        if (hit.tid) {
          const ql = rawQ.toLowerCase();
          const localHits = [];
          for (const r of rosterMap.values()) {
            if (r.tid.toLowerCase() === ql) localHits.push({ pub: r.pub, tid: r.tid });
          }
          // Legacy WorldTalk-blocked peers stay hidden from the default list, but remain searchable.
          for (const b of buildBlockedRows(st)) {
            if ((b.name + " " + b.tid + " " + b.pub).toLowerCase().includes(ql)) {
              localHits.push({ pub: b.pub, tid: b.tid });
            }
          }
          for (const h of localHits) found.push(h);
          // people.search calls p2p.whenReady() with no bound; cap wait so offline search never hangs.
          let stId = 0;
          const remote = await Promise.race([
            kernel.call("people.search", hit.tid).catch(() => []),
            new Promise((r) => { stId = addTimer(() => r([]), localHits.length ? 300 : 2500); }),
          ]).finally(() => { if (stId) dropTimer(stId); });
          for (const p of remote || []) found.push({ pub: normPub(p && p.pub), tid: hit.tid || String((p && (p.traceid || p.tid)) || "") });
        }
        const seen = new Set();
        const unique = [];
        for (const x of found) {
          if (!PUB_RE.test(x.pub) || x.pub === my || seen.has(x.pub)) continue;
          seen.add(x.pub);
          unique.push(x);
        }
        if (!unique.length) return [];
        const imps = await kernel.call("people.impressions", [unique.map((x) => x.pub)]).catch(() => ({}));
        return unique.map((x) => {
          const imp = (imps && imps[x.pub]) || { level: 0, vouch: 0 };
          return {
            pub: x.pub,
            tid: x.tid,
            name: displayName(x.pub, x.tid),
            blocked: isBlocked(st, x.pub),
            _score: ((imp.level | 0) * 1000) + (imp.vouch | 0),
          };
        }).sort((a, b) => b._score - a._score || a.pub.localeCompare(b.pub))
          .map(({ pub, tid, name, blocked }) => (blocked ? { pub, tid, name, blocked: true } : { pub, tid, name }));
      },

      async group(name, pubs) {
        const my = mePub();
        const me = { tid: meTid(), pub: my };
        const picked = [];
        const seen = new Set([my]);
        for (const rawPub of pubs || []) {
          const p = normPub(rawPub);
          if (!PUB_RE.test(p) || seen.has(p)) continue;
          const peer = await resolvePeer(p);
          if (!peer.traceid) continue;
          seen.add(p);
          picked.push({ tid: peer.traceid, pub: p });
        }
        const gid = randomGid();
        const gname = String(name || "").trim() || zh("Group", "群組", "群组");
        const members = [me, ...picked];
        const meta = { gid, name: gname, owner: me, members, v: 1, ts: Date.now() };
        await kernel.db.writeJSON([...groupRoot(me, gid), "meta"], meta);
        await joinGroupMeta(meta);
        const inv = JSON.stringify({ wt: "ginv", gid, name: gname, owner: me, members });
        for (const m of picked) {
          const peer = { pub: m.pub, traceid: m.tid };
          await ensureChatLaws(peer);
          await postLive(await myThread(peer), inv, m.pub, { retry: true }).catch(() => {});
        }
        peopleDirty = true;
        notifySoon();
        return gid;
      },

      async edit(gid, patch) {
        const k = String(gid || "").trim();
        const st = await ensureState();
        const g = st.groups[k];
        if (!g) throw new Error("group not found");
        const my = mePub();
        if (!g.owner || normPub(g.owner.pub) !== my) throw new Error("only the group owner can edit");
        const me = { tid: meTid(), pub: my };
        const prevMeta = await readGroupMeta(me, k);
        const oldMembers = (prevMeta && Array.isArray(prevMeta.members) ? prevMeta.members : g.members || []).map(normMember);
        const oldByPub = new Map(oldMembers.map((m) => [m.pub, m]));
        const nextName = patch && patch.name != null && String(patch.name).trim()
          ? String(patch.name).trim().slice(0, 80)
          : String(g.name || zh("Group", "群組", "群组"));

        const rmSet = new Set((patch && Array.isArray(patch.remove) ? patch.remove : []).map(normPub).filter((p) => p && p !== my));
        const removed = oldMembers.filter((m) => rmSet.has(m.pub));
        const nextMembers = oldMembers.filter((m) => !rmSet.has(m.pub));
        const curSet = new Set(nextMembers.map((m) => m.pub));
        const added = [];
        for (const rawPub of (patch && Array.isArray(patch.add) ? patch.add : [])) {
          const p = normPub(rawPub);
          if (!PUB_RE.test(p) || curSet.has(p)) continue;
          const peer = await resolvePeer(p);
          if (!peer.traceid) continue;
          const nm = { tid: peer.traceid, pub: p };
          nextMembers.push(nm);
          curSet.add(p);
          added.push(nm);
        }

        const nextMeta = Object.assign({}, prevMeta || {}, {
          gid: k,
          name: nextName,
          owner: me,
          members: nextMembers,
          v: ((prevMeta && prevMeta.v) || 1) + 1,
          ts: Date.now(),
        });
        const metaPath = [...groupRoot(me, k), "meta"];
        await kernel.db.writeJSON(metaPath, nextMeta);
        for (const m of added) {
          const peer = { pub: m.pub, traceid: m.tid };
          await ensureChatLaws(peer);
          const inv = JSON.stringify({ wt: "ginv", gid: k, name: nextName, owner: me, members: nextMembers, v: nextMeta.v, ts: nextMeta.ts });
          await postLive(await myThread(peer), inv, m.pub, { retry: true }).catch(() => {});
        }
        const union = [...new Map([...oldByPub.entries(), ...nextMembers.map((m) => [m.pub, m])]).values()];
        for (const m of union) {
          if (m.pub && m.pub !== my) kernel.pushClaim(metaPath, { pub: m.pub, tid: m.tid }).catch(() => {});
        }
        const gupd = nextName !== g.name ? JSON.stringify({ wt: "gupd", gid: k, name: nextName }) : JSON.stringify({ wt: "gupd", gid: k });
        await postGroupLive(groupRoot(me, k), gupd, union, { retry: true });
        await joinGroupMeta(nextMeta);
        const G = groupTagOf(k);
        for (const m of removed) await unlinkGroupTag(m, G);
        await reconcileGroupFromOwner(k).catch(() => {});
        peopleDirty = true;
        notifySoon();
        return nextMeta;
      },

      leaveGroup,

      async setTags(pub, tags) {
        const p = normPub(pub);
        if (!PUB_RE.test(p) || p === mePub()) throw new Error("bad pub");
        const peer = await resolvePeer(p);
        if (!peer.traceid) throw new Error("missing contact address");
        const clean = [...new Set(circleTags(tags).map((t) => String(t).trim()).filter(Boolean))];
        // Never leave a relation empty — an empty list revokes the whole EUS relation.
        if (!clean.length) clean.push("chat");
        const cur = peopleTags(await kernel.call("people.tagsOf", p).catch(() => []));
        const keepGroup = cur.filter(isGroupTag);
        await kernel.call("people.set", [peer.traceid, p, [...clean, ...keepGroup]]);
        if (clean.some((t) => !FOLLOW_TAGS.has(t))) await ensureChatLaws(peer);
        await refreshRoster();
        await refreshTags();
        notifySoon();
      },

      async relation(pub) {
        const p = normPub(pub);
        const st = await ensureState();
        const peer = await resolvePeer(p);
        const circle = PUB_RE.test(p) ? await kernel.call("people.circle", [p, peer.traceid]).catch(() => null) : null;
        const vouchers = ((circle && circle.vouchers) || []).map((v) => ({
          pub: normPub(v.pub),
          tid: String(v.tid || ""),
          name: displayName(v.pub, v.tid),
        }));
        return {
          apps: [
            { id: "talk", label: zh("Messages", "訊息", "消息"), on: !isTalkOff(st, p) },
            { id: "topic", label: zh("Round table", "圓桌", "圆桌"), on: !isAppOff(st, "topic", p) },
            { id: "market", label: zh("Market", "市集", "集市"), on: !isAppOff(st, "market", p) },
          ],
          vouchers,
          of: (circle && circle.people) | 0,
        };
      },

      async setApp(pub, app, on) {
        const p = normPub(pub);
        const appId = String(app || "").trim().toLowerCase();
        if (!PUB_RE.test(p) || p === mePub()) throw new Error("bad pub");
        if (!APP_ID_RE.test(appId)) throw new Error("bad app id");
        const enable = !!on;
        let legacyBlock = null;
        // Device-scoped per-app switch in state.apps only: never calls people.set([]) or net.deny.
        // Turning 'talk' back on for a legacy WorldTalk block clears that block and calls net.allow.
        await mutateState((s) => {
          if (!s.apps || typeof s.apps !== "object" || Array.isArray(s.apps)) s.apps = {};
          if (!s.apps[appId] || typeof s.apps[appId] !== "object" || Array.isArray(s.apps[appId])) s.apps[appId] = {};
          if (enable) {
            delete s.apps[appId][p];
            if (!Object.keys(s.apps[appId]).length) delete s.apps[appId];
            if (appId === "talk" && s.blocked && s.blocked[p]) {
              legacyBlock = s.blocked[p];
              delete s.blocked[p];
            }
          } else {
            s.apps[appId][p] = false;
          }
        });
        if (appId === "talk" && enable && legacyBlock) {
          await kernel.call("net.allow", [p]).catch(() => {});
          const cur = circleTags(await kernel.call("people.tagsOf", p).catch(() => []));
          const tid = String((legacyBlock && legacyBlock.tid) || (await resolvePeer(p)).traceid || "");
          if (!cur.length && tid) {
            await kernel.call("people.link", [tid, p, "chat"]).catch(() => {});
            await ensureChatLaws({ pub: p, traceid: tid });
          }
          await refreshRoster();
          await refreshTags();
        }
        if (appId === "talk" && !enable) {
          typingUntil.delete(p);
          kernel.call("notify.readThread", noticeThread(p)).catch(() => {});
        }
        peopleDirty = true;
        notifySoon();
      },

      async flag(key, name, on) {
        const k = String(key || "").trim();
        if (name !== "pin" && name !== "mute") throw new Error("unknown flag: " + name);
        const st = await ensureState();
        const tkey = st.groups[k] ? k : normPub(k);
        const enable = !!on;
        await mutateState((s) => {
          if (name === "pin") {
            if (enable) s.pinned[tkey] = Date.now();
            else delete s.pinned[tkey];
          } else {
            if (enable) s.muted[tkey] = 1;
            else delete s.muted[tkey];
          }
        });
        peopleDirty = true;
        notifySoon();
      },

      async me() {
        const my = mePub(), myT = meTid();
        const s = await loadSocial(myT, my);
        return Object.assign({}, s, { pub: my, tid: myT, name: s.name || myT, about: s.about || "" });
      },

      social: (pub, tid) => loadSocial(tid, pub),

      /** After the system panel signed something about these people: their talk path, then my lists. */
      async settle(pubs) {
        for (const pub of (pubs || []).slice(0, 200)) {
          const cur = circleTags(await kernel.call("people.tagsOf", normPub(pub)).catch(() => []));
          if (cur.some((t) => !FOLLOW_TAGS.has(t))) await ensureChatLaws(await resolvePeer(normPub(pub)));
        }
        await refreshRoster(); await refreshTags(); notifySoon();
      },

      async saveMe(patch) {
        const my = mePub(), myT = meTid();
        const p = socialPath(myT, my);
        const cur = asObj(await kernel.db.resolveJSON(p).catch(() => null));
        const next = Object.assign({}, cur, { ts: Date.now() });
        if (patch && patch.name != null) next.name = String(patch.name).trim().slice(0, 80);
        if (patch && patch.about != null) next.about = String(patch.about).trim().slice(0, 140);
        for (const k of CARD) if (patch && patch[k] != null) next[k] = String(patch[k]).trim().slice(0, 200);
        if (patch && patch.avatar !== undefined) next.avatar = /^data:image\//.test(patch.avatar || "") ? patch.avatar : null;
        await kernel.db.writeJSON(p, next);
        await loadSocial(myT, my, true);
        peopleDirty = true;
        notifySoon();
        return { pub: my, tid: myT, name: next.name || myT, about: next.about || "" };
      },
    };

    return api;
  }

  return { open };
});
