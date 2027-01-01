// core/media.js — OS media: calls (n-person mesh) and LIVE (stage + relay tree).
// Apps are sandboxed with no camera or microphone, so capture, WebRTC and every <video> live
// here in the host; apps drive it through kernel.call("media.*") and hear back on event "media".
// Signalling rides the authed EUS peer session (frames "av.*"); only the media is WebRTC.
//
// Call   a P2P mesh up to Layout.TREE_AT people, then the same relay shape as LIVE: each device
//        keeps a parent and a few children and forwards a subscribed stream it already has.
//        A newcomer offers to the people it is told about (roster from the member it joined
//        through), so a pair never glares. Each device carries what it can: it links to the
//        best-ranked people up to its own link budget (the rest stay on the roster and link when
//        they speak, share, are pinned, or scroll on screen), and over every link it tells the
//        sender what to send — full video for the focus, a small low-fps one for visible tiles,
//        none for tiles off screen or past its measured decode budget, and at large sizes audio
//        only from the loudest. A layout is this screen only; it is never what the others see.
//        Everyone reports their own voice level and camera motion over the link, so ranking costs
//        O(1) per device and works for streams it doesn't take.
// LIVE   one owner + a stage of seats. The owner mixes the stage into one portrait
//        stream (canvas + WebAudio) and feeds a tree: every viewer may re-forward to `cap`
//        children, so a star with 10k viewers uploads to a handful. A join walks down the tree
//        toward free capacity (av.hop); a viewer whose parent drops rejoins and keeps its subtree.
//        Chat and hearts flow up the tree to the owner and back down; the first hop stamps the
//        sender from the authed session. Another LIVE's owner can take a seat (merge / PK):
//        both trees then carry the same mixed stage.
(function __lt_core_media(){
  const RING_MS = 40000;
  // Payload sizes, not head counts: a ring carries a sample of who else is in, the roster on join
  // carries everyone, in frames.
  const RING_PEERS = 64;
  const ROSTER_CHUNK = 200;
  const PULSE_MS = 300;
  const TUNE_MS = 2000;
  const SPEAK = 0.14;
  const JOIN_GRACE_MS = 8000;
  const LINK_HOLD_MS = 10000;
  const DROP_BACK_MS = 20000;
  const FOCUS_HOLD_MS = 2500;
  const TILE_DWELL_MS = 4000;
  const AUDIO_ALL = 12, AUDIO_TOP = 8;
  const THUMB_SIDE = 240, THUMB_FPS = 12, THUMB_BPS = 180000;
  const GAP = 6;
  const HOPS_MAX = 6;
  const DOWN_MS = 8000;
  const CONNECT_MS = 20000;
  const REPORT_MS = 3000;
  const HEART_MS = 500;
  const CHAT_KEEP = 80;
  const CALL_BPS = 900000;
  const LIVE_BPS = 1400000;
  const MIX_W = 540, MIX_H = 960, MIX_FPS = 24;
  const SHARE_W = 1280, SHARE_H = 720, SHARE_BPS = 2500000;
  const STYLE_ID = "lt-media-style";
  const LIVE_SUBJECT = "Live";
  const PROFILE = (window.LT && LT.PATHS && LT.PATHS.PROFILE) || ["profile"];

  const PUB_RE = /^[0-9a-f]{64}$/;
  const ROOM_RE = /^[0-9a-f]{16}$/;
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const initials = (s) => (String(s || "?").replace(/@.*/, "").trim().slice(0, 2) || "?").toUpperCase();
  const nameOf = (p) => { const a = Array.isArray(p) ? p : String(p || "").split("/"); return str(a.filter(Boolean).pop() || "", 40); };
  function whoOf(v) {
    const o = obj(v);
    const pub = String(o.pub || (typeof v === "string" ? v : "")).toLowerCase();
    if (!PUB_RE.test(pub)) return null;
    const w = { pub, tid: str(o.tid || o.traceid, 80) };
    const name = str(o.name, 60);
    if (name && name !== w.tid && name !== "?") w.name = name;
    return w;
  }
  // People are shown by name: what the app calls them (remarks), else what they call themselves
  // (profile / announced on the authed session). The TraceID is only the last resort.
  const NAMES = new Map();
  const PINNED = new Set();
  const asked = new Set();
  let lookup = null;
  function nameIs(pub, name, pin) {
    const n = str(name, 60);
    if (!pub || !n || (PINNED.has(pub) && !pin)) return;
    NAMES.set(pub, n);
    if (pin) PINNED.add(pub);
  }
  function label(w) {
    if (!w) return "?";
    const n = NAMES.get(w.pub) || w.name;
    if (n) return n;
    if (lookup && w.pub && !asked.has(w.pub)) { asked.add(w.pub); lookup(w); }
    return w.tid || (w.pub || "").slice(0, 8) || "?";
  }
  /** Who an app hands in: its name for them wins over what they announce. */
  function whoIn(v) {
    const w = whoOf(v);
    if (w && w.name) nameIs(w.pub, w.name, true);
    return w;
  }

  // ---- capture --------------------------------------------------------------------------------
  function mediaErr(e) {
    const n = e && e.name;
    if (n === "NotAllowedError" || n === "PermissionDeniedError") return new Error("camera or microphone permission denied");
    if (n === "NotFoundError" || n === "DevicesNotFoundError") return new Error("no camera or microphone found");
    if (n === "NotReadableError" || n === "TrackStartError") return new Error("camera or microphone in use");
    if (n === "SecurityError") return new Error("capture blocked (needs https)");
    return new Error((e && e.message) || "capture failed");
  }
  const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const camSpec = (facing) => ({ facingMode: { ideal: facing || "user" }, width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 24, max: 30 } });
  async function capture(video, facing) {
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) throw new Error("no camera or microphone API (needs https)");
    try { return await md.getUserMedia({ audio: AUDIO, video: video ? camSpec(facing) : false }); }
    catch (e) {
      if (video) { try { return await md.getUserMedia({ audio: AUDIO, video: true }); } catch {} }
      throw mediaErr(e);
    }
  }
  async function camTrack(facing) {
    const md = navigator.mediaDevices;
    const s = await md.getUserMedia({ audio: false, video: camSpec(facing) }).catch(() => md.getUserMedia({ audio: false, video: true }));
    return s.getVideoTracks()[0] || null;
  }
  function stopStream(s) { if (s) for (const t of s.getTracks()) { try { t.stop(); } catch {} } }
  function track(s, kind) { return (s && (kind === "audio" ? s.getAudioTracks() : s.getVideoTracks())[0]) || null; }

  // ---- one WebRTC pipe to one person for one room ---------------------------------------------
  // One call link carries audio, camera and screen. The three transceivers are added once
  // (a later replaceTrack must not renegotiate the others away). Screen is the second video m-line.
  function assignTracks(cur, patch) {
    const o = { a: cur && cur.a || null, v: cur && cur.v || null, s: cur && cur.s || null };
    if (patch && Object.prototype.hasOwnProperty.call(patch, "a")) o.a = patch.a;
    if (patch && Object.prototype.hasOwnProperty.call(patch, "v")) o.v = patch.v;
    if (patch && Object.prototype.hasOwnProperty.call(patch, "s")) o.s = patch.s;
    return o;
  }
  function applySend(link, a, v, s, nArgs) {
    const patch = {};
    if (nArgs >= 1) patch.a = a;
    if (nArgs >= 2) patch.v = v;
    if (nArgs >= 3) patch.s = s;
    link._want = assignTracks(link._want || { a: null, v: null, s: null }, patch);
    return {
      a: (link.a && link._want.a) || null,
      v: (link.v && link._want.v) || null,
      s: link._want.s || null,
    };
  }
  function sessionTracks(local, share, camOn) {
    const scr = share && track(share.stream || share, "video");
    if (scr && "contentHint" in scr && !scr.contentHint) scr.contentHint = "detail";
    return { a: track(local, "audio"), v: camOn ? track(local, "video") : null, s: scr || null };
  }
  // stage: "" | "call" | "live" (hosting or on stage) | "watch". want: "call" | "live".
  // Watching a LIVE is not a stage: a call may park it muted. Hosting and a call cannot share a device.
  function decideStage(stage, want) {
    const c = stage || "";
    if (want !== "call" && want !== "live") return { ok: false, ask: false, park: false };
    if (c === "watch" && want === "call") return { ok: true, ask: false, park: true };
    if (!c || c === "watch") return { ok: true, ask: false, park: false };
    if (c === want) return { ok: true, ask: false, park: false, same: true };
    return { ok: false, ask: true, park: false, from: c, to: want };
  }

  class Link {
    constructor(room, peer, o) {
      this.room = room; this.peer = peer; this.id = o.id || rid(); this.as = o.as || "call";
      this.rid = o.rid || room.id;
      this.offerer = !!o.offer; this.dir = o.dir || "sendrecv"; this.bps = o.bps || CALL_BPS;
      this.stream = new MediaStream(); this.screenStream = null; this.ice = []; this.dc = null; this.up = false; this.dead = false;
      this._in = [];
      // What the far side asked me to send: v 0 none · 1 thumbnail · 2 full; a 0|1.
      this.v = o.v == null ? 2 : o.v; this.a = 1; this.want = null; this.at = Date.now();
      this.sub = { free: 0, n: 0 };
      const pc = this.pc = new RTCPeerConnection({ iceServers: room.m.ice() });
      pc.onicecandidate = (e) => { if (e.candidate) room.m.signal(peer, { t: "av.ice", room: this.rid, link: this.id, as: this.as, c: e.candidate.toJSON() }); };
      pc.ontrack = (e) => { this._in.push(e); this.takeTracks(); room.onTrack(this); };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        clearTimeout(this._down);
        if (s === "connected") { this.cap(); if (!this.up) { this.up = true; room.onUp(this); } }
        else if (s === "failed" || s === "closed") this.fail();
        else if (s === "disconnected") this._down = setTimeout(() => this.fail(), DOWN_MS);
      };
      pc.ondatachannel = (e) => this.bind(e.channel);
      const early = room.m.iceWait.get(this.id);
      if (early) { this.ice.push(...early.c); room.m.iceWait.delete(this.id); }
      if (this.offerer) {
        this.ta = pc.addTransceiver("audio", { direction: this.dir });
        this.tv = pc.addTransceiver("video", { direction: this.dir });
        // Screen m-line exists from the first offer so later share/camera toggles are replaceTrack only.
        if (o.screen) this.ts = pc.addTransceiver("video", { direction: this.dir });
        if (o.ctl) this.bind(pc.createDataChannel("ctl", { ordered: true }));
      }
    }
    takeTracks() {
      const pc = this.pc;
      if (!pc || !pc.getTransceivers) return;
      const vids = pc.getTransceivers().filter((t) => t.receiver && t.receiver.track && t.receiver.track.kind === "video");
      if (vids[0] && !this.tv) this.tv = vids[0];
      if (vids[1] && !this.ts) this.ts = vids[1];
      for (const e of this._in.splice(0)) {
        const screen = e.track.kind === "video" && (e.transceiver === this.ts || (vids[1] && e.transceiver === vids[1]));
        if (screen) { this.screenStream = new MediaStream([e.track]); continue; }
        for (const t of this.stream.getTracks()) if (t.kind === e.track.kind && t !== e.track) this.stream.removeTrack(t);
        if (!this.stream.getTracks().includes(e.track)) this.stream.addTrack(e.track);
      }
    }
    async offer() {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      this.room.m.signal(this.peer, { t: "av.sdp", room: this.rid, link: this.id, as: this.as, sdp: this.pc.localDescription.toJSON() });
    }
    async onSdp(sdp, tracks) {
      const pc = this.pc;
      await pc.setRemoteDescription(sdp);
      if (sdp.type === "offer") {
        const vids = [];
        for (const t of pc.getTransceivers()) {
          const kind = t.receiver && t.receiver.track && t.receiver.track.kind;
          if (kind === "audio" && !this.ta) this.ta = t;
          if (kind === "video") vids.push(t);
          try { t.direction = this.dir; } catch {}
        }
        if (!this.tv && vids[0]) this.tv = vids[0];
        if (!this.ts && vids[1]) this.ts = vids[1];
        this.takeTracks();
        if (tracks) await this.send(tracks.a, tracks.v, tracks.s);
        await pc.setLocalDescription(await pc.createAnswer());
        this.room.m.signal(this.peer, { t: "av.sdp", room: this.rid, link: this.id, as: this.as, sdp: pc.localDescription.toJSON() });
      } else this.takeTracks();
      for (const c of this.ice.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    }
    onIce(c) { if (!this.pc.remoteDescription) this.ice.push(c); else this.pc.addIceCandidate(c).catch(() => {}); }
    async send(a, v, s) {
      const w = applySend(this, a, v, s, arguments.length);
      try { if (this.ta && this.ta.sender.track !== w.a) await this.ta.sender.replaceTrack(w.a); } catch {}
      try { if (this.tv && this.tv.sender.track !== w.v) await this.tv.sender.replaceTrack(w.v); } catch {}
      try { if (this.ts && this.ts.sender.track !== w.s) await this.ts.sender.replaceTrack(w.s); } catch {}
      this.cap();
    }
    cap() { this.capOne(this.tv && this.tv.sender, false); this.capOne(this.ts && this.ts.sender, true); }
    capOne(s, screen) {
      if (!s || !s.getParameters || !s.track) return;
      const slot = screen ? "capKeyS" : "capKey";
      try {
        const st = s.track.getSettings ? s.track.getSettings() : {};
        const key = [this.v, this.bps, this.fpsCap || 0, s.track.id, st.width, st.height, screen ? 1 : 0].join();
        if (key === this[slot]) return;
        const p = s.getParameters();
        const e = p.encodings && p.encodings[0];
        if (!e) return;
        this[slot] = key;
        const lo = !screen && (this.v === 1 || (this.v === 2 && this.fpsCap));
        const scale = lo ? Math.max(1, Math.min(st.width || 640, st.height || 640) / THUMB_SIDE) : 1;
        const bps = lo ? Math.min(THUMB_BPS, this.bps) : this.bps, fps = lo ? (this.fpsCap || THUMB_FPS) : undefined;
        if (e.maxBitrate === bps && (e.scaleResolutionDownBy || 1) === scale && e.maxFramerate === fps) return;
        e.maxBitrate = bps; e.scaleResolutionDownBy = scale;
        if (fps) e.maxFramerate = fps; else delete e.maxFramerate;
        s.setParameters(p).catch(() => { this[slot] = ""; });
      } catch {}
    }
    bind(dc) {
      this.dc = dc;
      dc.onmessage = (e) => {
        let j = null;
        try { j = JSON.parse(e.data); } catch {}
        if (j && typeof j === "object") this.room.onCtl(this, j);
      };
      dc.onopen = () => this.room.onCtlOpen(this);
    }
    ctl(j) {
      const dc = this.dc;
      if (dc && dc.readyState === "open") { try { dc.send(JSON.stringify(j)); return true; } catch {} }
      return false;
    }
    fail() { if (this.dead) return; this.close(); this.room.onDown(this); }
    close() {
      this.dead = true;
      clearTimeout(this._down);
      try { this.dc && this.dc.close(); } catch {}
      try { this.pc.close(); } catch {}
    }
  }

  // ---- stage mixer: N sources → one portrait video + one audio bus (+ per-seat mix-minus) ----
  class Mixer {
    constructor() {
      this.cv = document.createElement("canvas");
      this.cv.width = MIX_W; this.cv.height = MIX_H;
      this.g = this.cv.getContext("2d");
      this.tiles = [];
      this.full = null;
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ac = AC ? new AC() : null;
      this.bus = this.ac ? this.ac.createMediaStreamDestination() : null;
      this.nodes = new Map();
      this.minus = new Map();
      const vt = this.cv.captureStream ? this.cv.captureStream(MIX_FPS).getVideoTracks()[0] : null;
      this.out = { a: this.bus ? track(this.bus.stream, "audio") : null, v: vt };
      this.timer = setInterval(() => this.draw(), Math.round(1000 / MIX_FPS));
    }
    resume() { if (this.ac && this.ac.state === "suspended") this.ac.resume().catch(() => {}); }
    /** tiles: [{ key, stream, name }] drawn in order; full: one stream drawn edge to edge instead. */
    setVideo(tiles, full) {
      const keep = new Map(this.tiles.map((t) => [t.key, t]));
      this.tiles = tiles.map((t) => {
        const was = keep.get(t.key);
        if (was && was.stream === t.stream) { was.name = t.name; return was; }
        if (was) { try { was.el.srcObject = null; } catch {} keep.delete(t.key); }
        const el = document.createElement("video");
        el.muted = true; el.playsInline = true; el.autoplay = true;
        el.setAttribute("playsinline", "");
        el.srcObject = t.stream;
        el.play().catch(() => {});
        return { key: t.key, stream: t.stream, name: t.name, el };
      });
      for (const [k, t] of keep) if (!this.tiles.some((x) => x.key === k)) { try { t.el.srcObject = null; } catch {} }
      if (full !== undefined) {
        if (this.full && (!full || this.full.stream !== full)) { try { this.full.el.srcObject = null; } catch {} this.full = null; }
        if (full && !this.full) {
          const el = document.createElement("video");
          el.muted = true; el.playsInline = true; el.autoplay = true;
          el.srcObject = full;
          el.play().catch(() => {});
          this.full = { stream: full, el };
        }
      }
    }
    /** srcs: [{ key, stream }] — every source with an audio track goes to the bus. */
    setAudio(srcs) {
      if (!this.ac) return;
      for (const n of this.nodes.values()) { try { n.node.disconnect(); } catch {} }
      const next = new Map();
      for (const s of srcs) {
        if (!track(s.stream, "audio")) continue;
        const was = this.nodes.get(s.key);
        const node = was && was.stream === s.stream ? was.node : this.ac.createMediaStreamSource(s.stream);
        next.set(s.key, { stream: s.stream, node });
      }
      this.nodes = next;
      for (const [key, n] of next) {
        n.node.connect(this.bus);
        for (const [mk, d] of this.minus) if (mk !== key) n.node.connect(d);
      }
    }
    /** The bus without one source — what that seat hears, so nobody hears themselves. */
    minusTrack(key) {
      if (!this.ac) return null;
      let d = this.minus.get(key);
      if (!d) {
        d = this.ac.createMediaStreamDestination();
        this.minus.set(key, d);
        for (const [k, n] of this.nodes) if (k !== key) n.node.connect(d);
      }
      return track(d.stream, "audio");
    }
    dropMinus(key) {
      const d = this.minus.get(key);
      if (!d) return;
      for (const n of this.nodes.values()) { try { n.node.disconnect(d); } catch {} }
      this.minus.delete(key);
    }
    cover(el, x, y, w, h) {
      const vw = el.videoWidth, vh = el.videoHeight;
      if (!vw || !vh || el.readyState < 2) return false;
      const s = Math.max(w / vw, h / vh);
      const sw = w / s, sh = h / s;
      this.g.drawImage(el, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, h);
      return true;
    }
    /** A shared screen / file takes the frame (16:9), the stage shrinks to corner bubbles. */
    setShare(sh) {
      if (this.share) { try { this.share.el.srcObject = null; } catch {} this.share = null; }
      if (sh) {
        const el = document.createElement("video");
        el.muted = true; el.playsInline = true; el.autoplay = true; el.setAttribute("playsinline", "");
        el.srcObject = sh.stream;
        el.play().catch(() => {});
        this.share = { stream: sh.stream, el };
      }
      const w = sh ? SHARE_W : MIX_W, h = sh ? SHARE_H : MIX_H;
      if (this.cv.width !== w) { this.cv.width = w; this.cv.height = h; }
    }
    contain(el, x, y, w, h) {
      const vw = el.videoWidth, vh = el.videoHeight;
      if (!vw || !vh || el.readyState < 2) return false;
      const s = Math.min(w / vw, h / vh);
      this.g.drawImage(el, x + (w - vw * s) / 2, y + (h - vh * s) / 2, vw * s, vh * s);
      return true;
    }
    draw() {
      const g = this.g;
      g.fillStyle = "#0b0d10";
      g.fillRect(0, 0, this.cv.width, this.cv.height);
      if (this.full) { this.cover(this.full.el, 0, 0, this.cv.width, this.cv.height); return; }
      if (this.share) {
        const W = this.cv.width, H = this.cv.height;
        this.contain(this.share.el, 0, 0, W, H);
        const pw = Math.round(W * 0.12), ph = Math.round(pw * 4 / 3);
        this.tiles.slice(0, 6).forEach((t, i) => {
          const x = W - (pw + 10) * (i + 1) - 6, y = H - ph - 16;
          if (this.cover(t.el, x, y, pw, ph)) { g.strokeStyle = "rgba(255,255,255,.7)"; g.lineWidth = 2; g.strokeRect(x, y, pw, ph); }
        });
        return;
      }
      const n = this.tiles.length;
      let rects;
      if (n <= 1) rects = [[0, 0, MIX_W, MIX_H]];
      else if (n === 2) rects = [[0, 0, MIX_W, MIX_H / 2], [0, MIX_H / 2, MIX_W, MIX_H / 2]];
      else if (n === 3) rects = [[0, 0, MIX_W, MIX_H / 2], [0, MIX_H / 2, MIX_W / 2, MIX_H / 2], [MIX_W / 2, MIX_H / 2, MIX_W / 2, MIX_H / 2]];
      else {
        const cols = n <= 6 ? 2 : n <= 12 ? 3 : 4, rows = Math.ceil(n / cols);
        const w = MIX_W / cols, h = MIX_H / rows;
        rects = this.tiles.map((_, i) => [(i % cols) * w, Math.floor(i / cols) * h, w, h]);
      }
      this.tiles.forEach((t, i) => {
        const [x, y, w, h] = rects[i];
        if (!this.cover(t.el, x, y, w, h)) {
          g.fillStyle = "#1b1f24"; g.fillRect(x, y, w, h);
          g.fillStyle = "#cfd6de"; g.font = "600 44px system-ui"; g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText(initials(t.name), x + w / 2, y + h / 2);
        }
        if (n > 1) {
          g.strokeStyle = "#0b0d10"; g.lineWidth = 4; g.strokeRect(x, y, w, h);
          g.font = "600 18px system-ui"; g.textAlign = "left"; g.textBaseline = "alphabetic";
          const tw = g.measureText(t.name).width;
          g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(x + 10, y + h - 38, tw + 16, 26);
          g.fillStyle = "#fff"; g.fillText(t.name, x + 18, y + h - 19);
        }
      });
    }
    async thumb() {
      const c = document.createElement("canvas");
      c.width = 90; c.height = 160;
      c.getContext("2d").drawImage(this.cv, 0, 0, 90, 160);
      const big = document.createElement("canvas");
      big.width = 270; big.height = 480;
      big.getContext("2d").drawImage(this.cv, 0, 0, 270, 480);
      const bytes = await new Promise((res) => big.toBlob((b) => (b ? b.arrayBuffer().then((x) => res(new Uint8Array(x))) : res(null)), "image/jpeg", 0.7));
      return { thumb: c.toDataURL("image/jpeg", 0.6), bytes };
    }
    stop() {
      clearInterval(this.timer);
      for (const t of this.tiles) { try { t.el.srcObject = null; } catch {} }
      if (this.full) { try { this.full.el.srcObject = null; } catch {} }
      if (this.share) { try { this.share.el.srcObject = null; } catch {} }
      if (this.out.v) { try { this.out.v.stop(); } catch {} }
      if (this.ac) this.ac.close().catch(() => {});
    }
  }

  // ---- host chrome ----------------------------------------------------------------------------
  const ICON = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    micOff: '<path d="M9 6a3 3 0 0 1 6 0v6M15 12a3 3 0 0 1-5.2 2"/><path d="M5 11a7 7 0 0 0 11.6 5.3M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/>',
    cam: '<rect x="3" y="7" width="12" height="10" rx="2"/><path d="M15 11l6-3v8l-6-3z"/>',
    camOff: '<rect x="3" y="7" width="12" height="10" rx="2"/><path d="M15 11l6-3v8l-6-3zM3 3l18 18"/>',
    flip: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/>',
    end: '<path d="M3 14c5-5 13-5 18 0l-2.5 2.5-3.5-1.5v-2.5a10 10 0 0 0-6 0V15l-3.5 1.5z" fill="currentColor"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" fill="currentColor"/>',
    min: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
    more: '<circle cx="5" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="19" cy="12" r="1.7" fill="currentColor"/>',
    share: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M12 13V7M9 10l3-3 3 3"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    heart: '<path d="M12 21s-7-4.4-9.3-9A5.3 5.3 0 0 1 12 6.4 5.3 5.3 0 0 1 21.3 12C19 16.6 12 21 12 21z" fill="currentColor"/>',
    hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2.5-4.2a1.5 1.5 0 0 1 2.5-1.6L8 15"/>',
    merge: '<path d="M7 4v6a5 5 0 0 0 5 5h0a5 5 0 0 1 5 5v0M17 4v6a5 5 0 0 1-5 5"/><path d="M4 7l3-3 3 3M14 7l3-3 3 3"/>',
    send: '<path d="M4 12l16-8-6 16-2-7z" fill="currentColor"/>',
    layout: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k] || ""}</svg>`;
  const btn = (a, icon, text, cls) => `<button type="button" data-a="${a}" class="${cls || ""}" aria-label="${esc(text)}">${svg(icon)}<em>${esc(text)}</em></button>`;

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = `
      .lt-av,.lt-live{position:fixed;inset:0;z-index:100020;background:#0b0d10;color:#fff;font:14px var(--lt-font,system-ui,sans-serif);display:flex;flex-direction:column;overflow:hidden;user-select:none;-webkit-user-select:none;padding:var(--lt-sat,0px) var(--lt-sar,0px) var(--lt-sab,0px) var(--lt-sal,0px)}
      .lt-av button,.lt-live button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
      .lt-av-hd{flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px;min-height:48px}
      .lt-av-hd div{flex:1;min-width:0;text-align:center}
      .lt-av-hd b{display:block;font-size:17px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-av-hd small{display:block;font-size:12px;opacity:.7;margin-top:2px}
      .lt-av-hd button{flex:none;width:40px;height:40px;border:0;border-radius:50%;background:rgba(255,255,255,.12);display:flex;align-items:center;justify-content:center}
      .lt-av-hd button em{display:none}
      .lt-av-grid{flex:1;min-height:0;position:relative;overflow:hidden}
      .lt-av-grid.scroll{overflow:auto}
      .lt-av-spacer{width:1px;pointer-events:none}
      .lt-av-guide{position:absolute;background:#7eb6ff;pointer-events:none;z-index:30}
      .lt-av-guide.h{left:0;right:0;height:1px}
      .lt-av-guide.v{top:0;bottom:0;width:1px}
      .lt-av-tile{position:absolute;left:0;top:0;background:#1b1f24;border-radius:14px;overflow:hidden;min-height:0;min-width:0;cursor:pointer;transition:box-shadow .2s;will-change:transform}
      .lt-av-tile .rz{display:none;position:absolute;right:0;bottom:0;width:28px;height:28px;z-index:2;touch-action:none}
      .lt-av-tile .rz::after{content:"";position:absolute;right:6px;bottom:6px;width:10px;height:10px;border-right:2px solid rgba(255,255,255,.8);border-bottom:2px solid rgba(255,255,255,.8)}
      .lt-av.canvas .lt-av-tile{touch-action:none;cursor:grab}
      .lt-av.canvas .lt-av-tile .rz{display:block}
      .lt-av-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
      .lt-av-tile video.mirror{transform:scaleX(-1)}
      .lt-av-tile .ini{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
      .lt-av-tile .ini span{width:min(84px,42%);aspect-ratio:1;border-radius:50%;background:#2c333b;display:flex;align-items:center;justify-content:center;font-size:clamp(13px,3.2vmin,30px);font-weight:600;color:#dfe5ea}
      .lt-av-tile .nm{position:absolute;left:8px;bottom:8px;font-size:12px;background:rgba(0,0,0,.5);padding:3px 9px;border-radius:10px;max-width:calc(100% - 16px);box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-av-tile .st{position:absolute;left:0;right:0;top:50%;margin-top:min(56px,24%);text-align:center;font-size:12px;opacity:.75}
      .lt-av-tile.vid .ini,.lt-av-tile.vid .st{display:none}
      .lt-av-tile.fit video{object-fit:contain}
      .lt-av-tile.talk{box-shadow:inset 0 0 0 3px #30a46c}
      .lt-av-tile.pinned .nm::before{content:"\\1F4CC  "}
      .lt-av-tile.small .st{display:none}
      .lt-av-tile.small .nm{font-size:10px;padding:2px 6px;left:4px;bottom:4px}
      .lt-av-tile.more{display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:600;background:#262b31}
      .lt-av-ears{display:none}
      .lt-sheet .ppl{max-height:62vh;overflow:auto;background:rgba(36,39,44,.97);border-radius:14px;padding:6px 0}
      .lt-sheet .ppl b{display:block;padding:8px 16px;font-size:13px;opacity:.7}
      .lt-sheet .ppl button{display:flex;width:100%;height:44px;align-items:center;gap:8px;padding:0 16px;border-radius:0;background:none;font-size:15px;text-align:left}
      .lt-sheet .ppl button small{flex:1;text-align:right;opacity:.6;font-size:12px}
      .lt-sheet .ppl button i{font-style:normal;font-size:12px;color:#30a46c}
      .lt-sheet .ppl p{margin:6px 16px;font-size:12px;opacity:.6}
      .lt-sheet{position:absolute;inset:0;z-index:6;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.35)}
      .lt-sheet>div{width:min(420px,100%);box-sizing:border-box;padding:0 8px calc(8px + var(--lt-sab,0px));display:flex;flex-direction:column;gap:6px}
      .lt-sheet button{height:50px;border:0;border-radius:14px;background:rgba(36,39,44,.97);font-size:16px}
      .lt-sheet button.red{color:#ff6b6b}
      .lt-sheet button.alt{margin-top:4px;font-weight:600}
      .lt-live.min{inset:auto;right:12px;bottom:calc(76px + var(--lt-sab,0px));width:108px;height:192px;border-radius:16px;box-shadow:0 10px 32px rgba(0,0,0,.45);cursor:pointer}
      .lt-live.min>:not(.lt-live-v){display:none}
      .lt-live.min::after{content:"LIVE";position:absolute;left:6px;top:6px;background:#e5484d;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:700}
      .lt-live-v.wide{object-fit:contain}
      .lt-av-pip{border-radius:12px;box-shadow:0 6px 20px rgba(0,0,0,.4)}
      .lt-av-ctl{flex:none;display:flex;justify-content:center;flex-wrap:wrap;gap:14px 18px;padding:14px 12px 20px}
      .lt-av-ctl button,.lt-ring-ctl button{display:flex;flex-direction:column;align-items:center;gap:6px;border:0;background:none;padding:0;min-width:58px}
      .lt-av-ctl button svg,.lt-ring-ctl button svg{width:58px;height:58px;padding:16px;box-sizing:border-box;border-radius:50%;background:rgba(255,255,255,.16)}
      .lt-av-ctl button.on svg{background:#fff;color:#111}
      .lt-av-ctl button.end svg,.lt-ring-ctl .end svg{background:#e5484d;color:#fff}
      .lt-ring-ctl .ok svg{background:#30a46c;color:#fff}
      .lt-av-ctl em,.lt-ring-ctl em{font-style:normal;font-size:11px;opacity:.85}
      .lt-av.min{inset:auto;right:12px;bottom:calc(76px + var(--lt-sab,0px));width:112px;height:150px;padding:0;border-radius:16px;box-shadow:0 10px 32px rgba(0,0,0,.45);cursor:pointer}
      .lt-av.min .lt-av-hd,.lt-av.min .lt-av-ctl{display:none}
      .lt-av.min .lt-av-tile{border-radius:0}
      .lt-av.min .lt-av-tile .nm{font-size:10px}
      .lt-av-unmute{position:absolute;left:50%;top:40%;transform:translateX(-50%);z-index:3;border:0;border-radius:20px;background:#fff;color:#111 !important;padding:10px 18px;font-weight:600}
      .lt-ring{position:fixed;left:50%;top:calc(10px + var(--lt-sat,0px));transform:translateX(-50%);z-index:100025;width:min(420px,calc(100vw - 20px));box-sizing:border-box;background:rgba(24,27,31,.96);color:#fff;border-radius:22px;padding:16px;box-shadow:0 16px 48px rgba(0,0,0,.5);font:14px var(--lt-font,system-ui,sans-serif);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
      .lt-ring-top{display:flex;align-items:center;gap:12px}
      .lt-ring-top span{flex:none;width:48px;height:48px;border-radius:50%;background:#2c333b;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:18px}
      .lt-ring-top div{min-width:0}
      .lt-ring-top b{display:block;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-ring-top small{opacity:.7}
      .lt-ring-ctl{display:flex;justify-content:space-around;margin-top:14px}
      .lt-ring-ctl button{color:#fff}
      .lt-ring-ctl button svg{width:52px;height:52px;padding:14px}
      .lt-live{padding:0}
      .lt-live-v{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
      .lt-live-v.mirror{transform:scaleX(-1)}
      .lt-live-shade{position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom,rgba(0,0,0,.45),transparent 22%,transparent 55%,rgba(0,0,0,.6))}
      .lt-live-top{position:absolute;left:0;right:0;top:0;padding:calc(10px + var(--lt-sat,0px)) calc(12px + var(--lt-sar,0px)) 0 calc(12px + var(--lt-sal,0px));display:flex;align-items:center;gap:8px;z-index:3}
      .lt-live-host{display:flex;align-items:center;gap:8px;background:rgba(0,0,0,.35);border-radius:22px;padding:4px 12px 4px 4px;min-width:0;max-width:60%}
      .lt-live-host span{flex:none;width:32px;height:32px;border-radius:50%;background:#e5484d;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px}
      .lt-live-host div{min-width:0}
      .lt-live-host b{display:block;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-live-host small{display:block;font-size:11px;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-live-tag{flex:none;background:#e5484d;border-radius:6px;padding:2px 7px;font-size:11px;font-weight:700;letter-spacing:.04em}
      .lt-live-n{flex:none;background:rgba(0,0,0,.35);border-radius:12px;padding:3px 9px;font-size:12px}
      .lt-live-top .sp{flex:1}
      .lt-live-top button{flex:none;width:36px;height:36px;border:0;border-radius:50%;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}
      .lt-live-top button svg{width:20px;height:20px}
      .lt-live-top button em{display:none}
      .lt-live-rail{position:absolute;right:calc(8px + var(--lt-sar,0px));top:calc(60px + var(--lt-sat,0px));bottom:calc(84px + var(--lt-sab,0px));display:flex;flex-direction:column;gap:14px;z-index:3;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:none;-webkit-mask-image:linear-gradient(to bottom,transparent,#000 18px);mask-image:linear-gradient(to bottom,transparent,#000 18px);padding-top:18px}
      .lt-live-rail::-webkit-scrollbar{display:none}
      .lt-live-rail>:first-child{margin-top:auto}
      .lt-live:has(.lt-live-pip) .lt-live-rail{top:calc(236px + var(--lt-sat,0px))}
      .lt-live-rail button{flex:none}
      .lt-live-rail button{display:flex;flex-direction:column;align-items:center;gap:3px;border:0;background:none;padding:0;min-width:52px;text-shadow:0 1px 3px rgba(0,0,0,.6)}
      .lt-live-rail button svg{width:46px;height:46px;padding:11px;box-sizing:border-box;border-radius:50%;background:rgba(0,0,0,.32)}
      .lt-live-rail button.on svg{background:#fff;color:#111}
      .lt-live-rail button[data-a=heart] svg{color:#ff4d6d}
      .lt-live-rail em{font-style:normal;font-size:11px}
      .lt-live-rail .badge{position:absolute;margin:-4px 0 0 30px;background:#e5484d;border-radius:9px;font-size:10px;padding:1px 5px;font-style:normal}
      .lt-live-chat{position:absolute;left:calc(12px + var(--lt-sal,0px));right:84px;bottom:calc(66px + var(--lt-sab,0px));max-height:34%;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;gap:5px;z-index:2;-webkit-mask-image:linear-gradient(to bottom,transparent,#000 30%);mask-image:linear-gradient(to bottom,transparent,#000 30%)}
      .lt-live-chat p{margin:0;align-self:flex-start;max-width:100%;background:rgba(0,0,0,.32);border-radius:12px;padding:5px 10px;font-size:13px;line-height:1.35;word-break:break-word}
      .lt-live-chat p b{font-weight:600;opacity:.75;margin-right:6px}
      .lt-live-chat p.sys{background:rgba(229,72,77,.35)}
      .lt-live-bar{position:absolute;left:0;right:0;bottom:0;padding:8px calc(12px + var(--lt-sar,0px)) calc(10px + var(--lt-sab,0px)) calc(12px + var(--lt-sal,0px));display:flex;gap:8px;z-index:3}
      .lt-live-bar input{flex:1;min-width:0;height:42px;border:0;border-radius:21px;background:rgba(255,255,255,.18);color:#fff;padding:0 16px;font:inherit;font-size:16px;outline:none}
      .lt-live-bar input::placeholder{color:rgba(255,255,255,.7)}
      .lt-live-bar button{flex:none;width:42px;height:42px;border:0;border-radius:50%;background:#e5484d;display:flex;align-items:center;justify-content:center}
      .lt-live-bar button em{display:none}
      .lt-live-hearts{position:absolute;right:calc(14px + var(--lt-sar,0px));bottom:calc(150px + var(--lt-sab,0px));width:60px;height:55%;pointer-events:none;z-index:2}
      .lt-live-hearts i{position:absolute;bottom:0;left:18px;width:26px;height:26px;color:#ff4d6d;animation:lt-heart 1.8s ease-out forwards}
      @keyframes lt-heart{0%{transform:translate(0,0) scale(.6);opacity:0}10%{opacity:1}100%{transform:translate(var(--dx,0px),-360px) scale(1.2);opacity:0}}
      .lt-live-card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(340px,calc(100vw - 40px));box-sizing:border-box;background:rgba(18,20,24,.82);border-radius:20px;padding:20px;z-index:4;text-align:center;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
      .lt-live-card h3{margin:0 0 6px;font-size:18px}
      .lt-live-card p{margin:0 0 14px;font-size:13px;opacity:.8}
      .lt-live-card input{width:100%;box-sizing:border-box;height:44px;border:0;border-radius:12px;background:rgba(255,255,255,.14);color:#fff;padding:0 14px;font:inherit;font-size:16px;margin-bottom:12px;outline:none}
      .lt-live-card .go{width:100%;height:48px;border:0;border-radius:24px;background:#e5484d;font-weight:700;font-size:16px;letter-spacing:.02em}
      .lt-live-card .alt{margin-top:10px;width:100%;height:40px;border:0;border-radius:20px;background:rgba(255,255,255,.14)}
      .lt-live-card .row{display:flex;gap:8px;align-items:center;text-align:left;padding:8px 0;border-top:1px solid rgba(255,255,255,.1)}
      .lt-live-card .row div{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-live-card .row button{flex:none;border:0;border-radius:14px;padding:7px 12px;background:rgba(255,255,255,.16)}
      .lt-live-card .row button.ok{background:#30a46c}
      .lt-live-hint{position:absolute;left:50%;top:calc(64px + var(--lt-sat,0px));transform:translateX(-50%);z-index:3;background:rgba(0,0,0,.4);border-radius:12px;padding:4px 12px;font-size:12px;opacity:.9;pointer-events:none;transition:opacity .6s}
      .lt-live-pip{position:absolute;right:calc(12px + var(--lt-sar,0px));top:calc(60px + var(--lt-sat,0px));width:96px;aspect-ratio:9/16;border-radius:12px;object-fit:cover;z-index:3;transform:scaleX(-1);box-shadow:0 6px 20px rgba(0,0,0,.4)}
      .lt-live-focus{position:absolute;left:calc(12px + var(--lt-sal,0px));right:84px;bottom:calc(118px + var(--lt-sab,0px));z-index:3;display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;touch-action:pan-x}
      .lt-live-focus::-webkit-scrollbar{display:none}
      .lt-live-focus button{flex:none;border:0;border-radius:14px;background:rgba(0,0,0,.4);padding:6px 10px;font-size:12px;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-live-focus button.main{background:#fff;color:#111;font-weight:700}
    `;
    document.head.appendChild(s);
  }

  function attach(el, stream, muted) {
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream || null;
    el.muted = !!muted;
    el.playsInline = true;
    el.setAttribute("playsinline", "");
    const p = el.play && el.play();
    return p && p.catch ? p.catch(() => "blocked") : Promise.resolve();
  }
  // ---- share: the EUS screen, another window, or a video / image file stands in for the camera
  // An engine without getDisplayMedia (iOS WKWebView) may get a screen source from its host as
  // LT.screenSource { available(), start(kind) → { stream, stop } | null }; core only sees a stream.
  const webScreen = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  const hostScreen = () => { const s = window.LT && LT.screenSource; return s && s.available && s.available() ? s : null; };
  const canScreen = () => webScreen() || !!hostScreen();
  function pickFile() {
    return new Promise((res) => {
      const i = document.createElement("input");
      i.type = "file"; i.accept = "video/*,image/*";
      i.onchange = () => res((i.files && i.files[0]) || null);
      i.addEventListener("cancel", () => res(null));
      i.click();
    });
  }
  /** Files go through a canvas: every engine can capture a canvas, not every one a <video>. */
  async function fileShare(file) {
    const isV = /^video\//.test(file.type);
    const url = URL.createObjectURL(file);
    const el = document.createElement(isV ? "video" : "img");
    el.src = url;
    try {
      if (isV) {
        el.loop = true; el.playsInline = true; el.setAttribute("playsinline", "");
        await new Promise((ok, no) => { el.onloadedmetadata = ok; el.onerror = () => no(new Error("can't play that video")); });
      } else await el.decode();
    } catch (e) { URL.revokeObjectURL(url); throw e; }
    const w0 = isV ? el.videoWidth : el.naturalWidth, h0 = isV ? el.videoHeight : el.naturalHeight;
    const s = Math.min(1, 1280 / Math.max(w0 || 1, h0 || 1));
    const cv = document.createElement("canvas");
    cv.width = Math.max(2, Math.round(w0 * s) & ~1); cv.height = Math.max(2, Math.round(h0 * s) & ~1);
    const g = cv.getContext("2d");
    const draw = () => { try { g.drawImage(el, 0, 0, cv.width, cv.height); } catch {} };
    draw();
    const timer = setInterval(draw, isV ? 33 : 250);
    const stream = cv.captureStream(isV ? 30 : 4);
    let ac = null;
    if (isV) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        try {
          ac = new AC();
          const d = ac.createMediaStreamDestination();
          ac.createMediaElementSource(el).connect(d);
          const t = track(d.stream, "audio");
          if (t) stream.addTrack(t);
        } catch {}
      }
      el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
    }
    return {
      kind: "file", name: str(file.name, 80), stream,
      stop() { clearInterval(timer); try { el.pause && el.pause(); } catch {} el.removeAttribute("src"); URL.revokeObjectURL(url); stopStream(stream); if (ac) ac.close().catch(() => {}); },
    };
  }
  /** kind: "eus" (this screen) | "screen" (pick a window / display) | "file". null if cancelled. */
  async function getShare(kind) {
    if (kind === "file") { const f = await pickFile(); return f ? fileShare(f) : null; }
    if (!canScreen()) throw new Error("screen sharing isn't available here");
    const self = kind === "eus";
    const budget = self && window.LT && LT.captureBudget;
    if (self && hostScreen()) {
      try {
        const h = await hostScreen().start("eus");
        if (h && h.stream) return { kind, name: "EUS", stream: h.stream, stop: () => h.stop() };
      } catch {}
    }
    if (!webScreen()) {
      const h = await hostScreen().start(self ? "eus" : "screen");
      return h && h.stream ? { kind, name: self ? "EUS" : "Screen", stream: h.stream, stop: () => h.stop() } : null;
    }
    let s;
    try {
      const video = {
        frameRate: { ideal: budget ? budget.fps : 30, max: budget ? budget.fps : 30 },
        width: { ideal: budget ? budget.w : 1920 },
        height: { ideal: budget ? budget.h : 1080 },
      };
      if (self) video.displaySurface = "browser";
      s = await navigator.mediaDevices.getDisplayMedia({
        // Own-tab audio would loop the call / stage back into itself.
        video, audio: !self,
        preferCurrentTab: self, selfBrowserSurface: self ? "include" : "exclude", surfaceSwitching: "include",
      });
    } catch (e) { if (e && e.name === "NotAllowedError") return null; throw mediaErr(e); }
    return { kind, name: self ? "EUS" : "Screen", stream: s, stop: () => stopStream(s) };
  }
  const clamp01 = (n) => { n = Number(n); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0; };
  /** App / region share: CropTarget when the browser can crop the captured tab, else a canvas crop. */
  async function cropShare(sh, norm) {
    const n = norm || {};
    const x = clamp01(n.x), y = clamp01(n.y);
    const w = n.w == null ? 1 : clamp01(n.w), h = n.h == null ? 1 : clamp01(n.h);
    const full = x <= 0.01 && y <= 0.01 && w >= 0.98 && h >= 0.98;
    const src = track(sh.stream, "video");
    if (n.el && src && typeof src.cropTo === "function" && typeof window.CropTarget !== "undefined" && window.CropTarget.fromElement) {
      try { await src.cropTo(await window.CropTarget.fromElement(n.el)); return sh; } catch {}
    }
    if (full) return sh;
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.srcObject = new MediaStream(src ? [src] : []);
    v.style.cssText = "position:fixed;left:-9999px;width:16px;height:16px;pointer-events:none";
    document.body.appendChild(v);
    try { await v.play(); } catch {}
    const cv = document.createElement("canvas");
    const g = cv.getContext("2d");
    const draw = () => {
      const vw = v.videoWidth || 2, vh = v.videoHeight || 2;
      const sw = Math.max(2, Math.round(w * vw)), shh = Math.max(2, Math.round(h * vh));
      if (cv.width !== sw) cv.width = sw;
      if (cv.height !== shh) cv.height = shh;
      try { g.drawImage(v, Math.round(x * vw), Math.round(y * vh), sw, shh, 0, 0, sw, shh); } catch {}
    };
    draw();
    const timer = setInterval(draw, 66);
    const stream = cv.captureStream(15);
    return {
      kind: sh.kind, name: sh.name, stream,
      stop() { clearInterval(timer); try { v.remove(); } catch {} sh.stop(); stopStream(stream); },
    };
  }
  async function captureScoped(opts) {
    const o = opts || {};
    const scope = o.scope || "eus";
    const sh = await getShare(scope === "screen" ? "screen" : "eus");
    if (!sh) return null;
    if (scope === "app" || scope === "region") return cropShare(sh, o);
    return sh;
  }
  /** Mic + shared sound as one track (LIVE mixes shared sound; a call keeps the mic track). */
  function mixAudio(a, b) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !b) return null;
    const ac = new AC();
    const d = ac.createMediaStreamDestination();
    for (const t of [a, b]) if (t) ac.createMediaStreamSource(new MediaStream([t])).connect(d);
    return { track: track(d.stream, "audio"), stop: () => ac.close().catch(() => {}) };
  }
  const shareItems = (on) => [
    ...(canScreen() ? [["share-eus", "Share EUS screen"], ["share-screen", webScreen() ? "Share a window or screen" : "Share the whole screen"]] : []),
    ["share-file", "Share a video or image"],
    ...(on ? [["share-stop", "Stop sharing", "red"]] : []),
  ];
  /** Bottom sheet; its buttons bubble their data-a to the owner UI's click handler. */
  function sheet(root, items) {
    const old = root.querySelector(".lt-sheet");
    if (old) { old.remove(); return; }
    const el = document.createElement("div");
    el.className = "lt-sheet";
    el.innerHTML = `<div>${items.map(([a, t, c]) => `<button type="button" data-a="${a}" class="${c || ""}">${esc(t)}</button>`).join("")}<button type="button" class="alt" data-a="sheet-x">Cancel</button></div>`;
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("button")) el.remove(); });
    root.appendChild(el);
  }
  async function shareTo(room, kind) {
    if (kind === "stop") return room.setShare(null);
    let sh = null;
    try { sh = await getShare(kind); } catch (e) { if (LT.ui && LT.ui.alert) LT.ui.alert(String(e.message || e)); return; }
    if (!sh) return;
    if (room.ended) return sh.stop();
    const v = track(sh.stream, "video");
    if (v) v.addEventListener("ended", () => { if (room.share === sh) room.setShare(null); });
    room.setShare(sh);
  }

  function fmtDur(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }

  // ---- ringtone (WebAudio, no asset) -----------------------------------------------------------
  function ringtone() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return () => {};
    let ac = null;
    try { ac = new AC(); } catch { return () => {}; }
    const beep = () => {
      const t = ac.currentTime;
      for (const [f, d] of [[880, 0], [660, 0.18]]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16);
        o.start(t + d); o.stop(t + d + 0.17);
      }
    };
    beep();
    const id = setInterval(beep, 1600);
    return () => { clearInterval(id); ac.close().catch(() => {}); };
  }

  // ---- capacity: where this device starts; calls then re-measure while they run --------------
  function capacity() {
    const phone = !!(window.LT && LT.chrome && LT.chrome.isPhone && LT.chrome.isPhone());
    const cores = navigator.hardwareConcurrency || 4;
    const c = navigator.connection;
    const slow = !!(c && (c.saveData || /2g|3g/.test(String(c.effectiveType || ""))));
    return {
      phone,
      links: slow ? 6 : phone ? 16 : Math.max(8, Math.min(48, cores * 4)),
      video: slow ? 1 : phone ? 4 : Math.max(2, Math.min(12, cores)),
      up: slow ? 600000 : phone ? 3500000 : 8000000,
    };
  }
  /** Seats the owner's device can decode and mix at once. */
  const stageMax = () => Math.min(16, capacity().video + 1);

  /** My own voice level and camera motion, measured once here and told to every link. */
  class Meter {
    constructor() {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { this.ac = AC ? new AC() : null; } catch { this.ac = null; }
      this.cv = document.createElement("canvas"); this.cv.width = 32; this.cv.height = 18;
      this.g = this.cv.getContext("2d", { willReadFrequently: true });
      this.v = document.createElement("video"); this.v.muted = true; this.v.playsInline = true; this.v.setAttribute("playsinline", "");
      this.a = null; this.vt = null; this.src = null; this.an = null; this.prev = null; this.m = 0; this.at = 0;
    }
    use(a, v) {
      if (this.ac && a !== this.a) {
        this.a = a;
        try { if (this.src) this.src.disconnect(); } catch {}
        this.src = null;
        if (a) {
          if (!this.an) {
            this.an = this.ac.createAnalyser(); this.an.fftSize = 512; this.buf = new Float32Array(512);
            // Some engines only pull nodes that reach the destination.
            const z = this.ac.createGain(); z.gain.value = 0; this.an.connect(z); z.connect(this.ac.destination);
          }
          try { this.src = this.ac.createMediaStreamSource(new MediaStream([a])); this.src.connect(this.an); } catch { this.src = null; }
        }
      }
      if (v !== this.vt) {
        this.vt = v; this.prev = null; this.m = 0;
        this.v.srcObject = v ? new MediaStream([v]) : null;
        if (v) this.v.play().catch(() => {});
      }
    }
    level() {
      if (!this.src || !this.a || !this.a.enabled) return 0;
      if (this.ac.state === "suspended") this.ac.resume().catch(() => {});
      this.an.getFloatTimeDomainData(this.buf);
      let s = 0;
      for (const x of this.buf) s += x * x;
      const db = 10 * Math.log10(s / this.buf.length + 1e-10);
      return Math.max(0, Math.min(1, (db + 55) / 40));
    }
    /** Mean luma change on a 32×18 sample, once a second; the frame is scaled down off the main
     *  thread where createImageBitmap can resize. */
    motion() {
      const now = Date.now();
      if (now - this.at < 1000 || this.busy) return this.m;
      this.at = now;
      if (!this.vt || !this.vt.enabled || this.v.readyState < 2) return (this.m = 0);
      if (!window.createImageBitmap) { this.diff(this.v); return this.m; }
      this.busy = true;
      createImageBitmap(this.v, { resizeWidth: 32, resizeHeight: 18, resizeQuality: "low" })
        .then((b) => { this.diff(b); b.close(); }).catch(() => {}).finally(() => { this.busy = false; });
      return this.m;
    }
    diff(src) {
      try { this.g.drawImage(src, 0, 0, 32, 18); } catch { return; }
      const d = this.g.getImageData(0, 0, 32, 18).data;
      const y = new Uint8Array(576);
      for (let i = 0; i < 576; i++) y[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
      if (this.prev) {
        let s = 0;
        for (let i = 0; i < 576; i++) s += Math.abs(y[i] - this.prev[i]);
        this.m = Math.min(1, s / 576 / 24);
      }
      this.prev = y;
      return this.m;
    }
    stop() { try { this.v.srcObject = null; } catch {} if (this.ac) this.ac.close().catch(() => {}); }
  }

  /** cols × rows for n tiles in w × h, largest tiles first (aspect kept between 3:4 and 4:3). */
  function fit(n, w, h) {
    let best = { cols: 1, rows: Math.max(1, n), s: -1, tw: w, th: h };
    for (let cols = 1; cols <= Math.max(1, n); cols++) {
      const rows = Math.max(1, Math.ceil(n / cols));
      const tw = (w - GAP * (cols - 1)) / cols, th = (h - GAP * (rows - 1)) / rows;
      const s = Math.min(tw, th * 4 / 3) * Math.min(th, tw * 4 / 3);
      if (s > best.s) best = { cols, rows, s, tw, th };
    }
    return best;
  }
  const slotsIn = (w, h, mw, mh) => Math.max(0, Math.floor((w + GAP) / (mw + GAP))) * Math.max(0, Math.floor((h + GAP) / (mh + GAP)));
  const TREE_AT = 8, TREE_DEGREE = 3, TREE_EXTRA = 4, LOW_FPS = 8, LOW_BPS = 120000;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  // Pure geometry. A saved layout is this device's private activity state — applying it never
  // changes the frames anyone else decodes.
  const Layout = {
    TREE_AT, TREE_DEGREE, TREE_EXTRA, GAP, LOW_FPS,
    tree(ids, degree) {
      const d = Math.max(1, degree | 0 || TREE_DEGREE);
      const list = (Array.isArray(ids) ? ids : []).map(String);
      const parent = {}, kids = {};
      for (const id of list) { parent[id] = null; kids[id] = []; }
      for (let i = 1; i < list.length; i++) {
        const p = list[Math.floor((i - 1) / d)];
        parent[list[i]] = p;
        kids[p].push(list[i]);
      }
      return { root: list[0] || null, parent, kids, degree: d };
    },
    stageOrder(ids, saved) {
      const all = (Array.isArray(ids) ? ids : []).map(String);
      const have = new Set(all);
      const first = (Array.isArray(saved) ? saved : []).map(String).filter((id, i, a) => have.has(id) && a.indexOf(id) === i);
      return first.concat(all.filter((id) => !first.includes(id)));
    },
    snap(rect, peers, box, thr) {
      const t = thr == null ? 8 : thr;
      const W = Math.max(1, box.w), H = Math.max(1, box.h);
      let x = rect.x, y = rect.y;
      const guides = [];
      const xs = [0, (W - rect.w) / 2, W - rect.w];
      const ys = [0, (H - rect.h) / 2, H - rect.h];
      for (const p of peers || []) {
        if (!p || p.id === rect.id) continue;
        xs.push(p.x, p.x + p.w, p.x - rect.w, p.x + p.w - rect.w, p.x + (p.w - rect.w) / 2);
        ys.push(p.y, p.y + p.h, p.y - rect.h, p.y + p.h - rect.h, p.y + (p.h - rect.h) / 2);
      }
      let best = t + 1, nx = x;
      for (const c of xs) { const d = Math.abs(c - x); if (d < best) { best = d; nx = c; } }
      if (best <= t) { x = nx; guides.push({ x1: Math.round(x), y1: 0, x2: Math.round(x), y2: H }); }
      best = t + 1; let ny = y;
      for (const c of ys) { const d = Math.abs(c - y); if (d < best) { best = d; ny = c; } }
      if (best <= t) { y = ny; guides.push({ x1: 0, y1: Math.round(y), x2: W, y2: Math.round(y) }); }
      return { x, y, w: rect.w, h: rect.h, guides };
    },
    norm(tiles, box) {
      const w = (box && box.w) || 1, h = (box && box.h) || 1, out = {};
      for (const t of tiles || []) {
        if (!t || t.id == null) continue;
        out[t.id] = { x: r3(t.x / w), y: r3(t.y / h), w: r3(t.w / w), h: r3(t.h / h), z: t.z || 1 };
      }
      return { tiles: out };
    },
    _tile(p, x, y, w, h, z, flags) {
      return {
        id: p.id, x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(1, w)), h: Math.round(Math.max(1, h)), z: z || 1,
        me: !!p.me, focus: !!(flags && flags.focus), pip: !!(flags && flags.pip),
        talking: !!p.talking, pinned: !!p.pinned, share: !!p.share, cam: !!p.cam, on: true, q: 0,
      };
    },
    _grid(list, box, scroll, forceVirtual) {
      const n = list.length;
      const out = { tiles: [], contentH: box.h, virtual: false, omitted: 0 };
      if (!n) return out;
      const small = Math.min(box.w, box.h) < 520;
      const minW = small ? 96 : 160, minH = small ? 96 : 110;
      const fitted = fit(n, box.w, box.h);
      if (!forceVirtual && n <= 12 && fitted.tw >= minW * 0.85 && fitted.th >= minH * 0.85) {
        list.forEach((p, i) => {
          const col = i % fitted.cols, row = Math.floor(i / fitted.cols);
          out.tiles.push(this._tile(p, col * (fitted.tw + GAP), row * (fitted.th + GAP), fitted.tw, fitted.th, 1));
        });
        return out;
      }
      const cols = Math.max(1, Math.floor((box.w + GAP) / (minW + GAP)));
      const tw = (box.w - GAP * (cols - 1)) / cols, th = minH;
      const rows = Math.ceil(n / cols);
      out.contentH = rows * th + Math.max(0, rows - 1) * GAP;
      out.virtual = out.contentH > box.h + 1;
      const y0 = scroll, y1 = scroll + box.h, over = th + GAP;
      list.forEach((p, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        const y = row * (th + GAP);
        if (out.virtual && (y + th < y0 - over || y > y1 + over)) { out.omitted++; return; }
        out.tiles.push(this._tile(p, col * (tw + GAP), y, tw, th, 1));
      });
      return out;
    },
    _speaker(people, focus, me, box, stripIds) {
      const W = box.w, H = box.h;
      const small = Math.min(W, H) < 520;
      const mw = small ? 96 : 160, mh = small ? 96 : 110;
      const land = W > H * 1.15;
      const fW = land ? Math.round(W * 0.7) : W, fH = land ? H : Math.round(H * 0.6);
      const rW = Math.max(1, land ? W - fW - GAP : W), rH = Math.max(1, land ? H : H - fH - GAP);
      const railX = land ? fW + GAP : 0, railY = land ? 0 : fH + GAP;
      const cap = Math.max(1, slotsIn(rW, rH, mw, mh));
      const pool = people.filter((p) => p !== focus && !(me && p === me));
      let strip;
      if (Array.isArray(stripIds)) strip = stripIds.map((id) => pool.find((p) => p.id === id)).filter(Boolean).slice(0, Math.max(0, cap));
      else strip = pool.slice(0, pool.length + 1 > cap ? Math.max(0, cap - 2) : pool.length);
      const moreN = Math.max(0, pool.length - strip.length);
      const showMore = moreN > 0 && cap >= 2;
      const cells = strip.slice();
      if (me) cells.push(me);
      const n = Math.max(1, cells.length + (showMore ? 1 : 0));
      const f = fit(n, rW, rH);
      const tiles = [];
      if (focus) tiles.push(this._tile(focus, 0, 0, land ? fW : W, land ? H : fH, 1, { focus: true }));
      cells.forEach((p, i) => {
        const col = i % f.cols, row = Math.floor(i / f.cols);
        tiles.push(this._tile(p, railX + col * (f.tw + GAP), railY + row * (f.th + GAP), f.tw, f.th, 1, { focus: p === focus }));
      });
      let more = null;
      if (showMore) {
        const i = cells.length, col = i % f.cols, row = Math.floor(i / f.cols);
        more = { n: moreN, x: Math.round(railX + col * (f.tw + GAP)), y: Math.round(railY + row * (f.th + GAP)), w: Math.round(f.tw), h: Math.round(f.th) };
      }
      const shown = new Set(tiles.map((t) => t.id));
      return { tiles, more, omitted: people.filter((p) => !shown.has(p.id)).length };
    },
    _quality(tiles, ctx) {
      const score = (t) => (t.focus ? 1e7 : 0) + (t.share ? 1e6 : 0) + (t.pinned ? 1e5 : 0) + (t.talking ? 1e4 : 0) + t.w * t.h;
      const order = tiles.slice().sort((a, b) => score(b) - score(a));
      let quota = ctx.vMax;
      const gridish = ctx.kind === "grid" || ctx.kind === "solo" || ctx.kind === "canvas";
      for (const t of order) {
        const big = !!t.focus && !gridish;
        const large = big || t.pip || t.share || Math.min(t.w, t.h) * ctx.dpr >= 360;
        if (t.me) {
          t.q = (!t.cam && !t.share) ? 0 : ctx.low || ctx.kind === "mini" ? 1 : large ? 2 : 1;
          continue;
        }
        if (!t.cam && !t.share) { t.q = 0; continue; }
        if (ctx.kind === "mini") { t.q = 1; continue; }
        if (ctx.low) { t.q = (t.talking || t.pinned || t.share || t.focus) ? 1 : 0; continue; }
        if (quota > 0 || t.share || big) { t.q = large ? 2 : 1; quota--; }
        else t.q = 0;
      }
    },
    place(input) {
      const src = input || {};
      const box = { w: Math.max(1, (src.box && +src.box.w) || 1), h: Math.max(1, (src.box && +src.box.h) || 1) };
      const people = (Array.isArray(src.people) ? src.people : []).map((p, i) => ({
        id: String(p && p.id != null ? p.id : i),
        talking: !!(p && p.talking), pinned: !!(p && p.pinned), share: !!(p && p.share),
        me: !!(p && p.me), cam: p && p.cam !== false && !!(p && (p.cam || p.me || p.share)),
        _i: i,
      }));
      // cam defaults: explicit false stays off; missing cam counts as on so tests can omit it.
      for (let i = 0; i < people.length; i++) {
        const raw = src.people[i];
        people[i].cam = !!(raw && (raw.cam || raw.share)) || (raw && raw.cam == null && !raw.share);
        if (raw && raw.cam === false && !raw.share) people[i].cam = false;
      }
      const modeIn = ["auto", "grid", "speaker", "canvas"].includes(src.mode) ? src.mode : "auto";
      const low = !!src.low, mini = !!src.mini, dpr = src.dpr > 0 ? src.dpr : 1;
      const vMax = src.vMax == null ? 8 : Math.max(0, src.vMax | 0);
      const scroll = Math.max(0, +src.scroll || 0);
      const me = people.find((p) => p.me) || null;
      const others = people.filter((p) => !p.me);
      const anyShare = people.some((p) => p.share), anyPin = others.some((p) => p.pinned);
      let focusId = src.focus && people.some((p) => p.id === src.focus && !p.me) ? String(src.focus) : "";
      if (!focusId) {
        const pin = others.find((p) => p.pinned);
        const sh = others.find((p) => p.share);
        const talk = others.find((p) => p.talking);
        focusId = (pin && pin.id) || (sh && sh.id) || (talk && talk.id) || (others[0] && others[0].id) || "";
      }
      const focus = people.find((p) => p.id === focusId) || null;
      let kind = modeIn;
      if (mini) kind = "mini";
      else if (modeIn === "auto") {
        if (!others.length) kind = "solo";
        else if (others.length === 1 && !anyShare && !anyPin) kind = "pip";
        else if (others.length <= 3 && !anyPin && !anyShare) kind = "grid";
        else kind = "speaker";
      }
      const tiles = [];
      let more = null, contentH = box.h, virtual = false, omitted = 0;
      if (kind === "mini") {
        const p = focus || me || people[0];
        if (p) tiles.push(this._tile(p, 0, 0, box.w, box.h, 1, { focus: !p.me }));
        omitted = Math.max(0, people.length - tiles.length);
      } else if (kind === "solo") {
        const p = me || people[0];
        if (p) tiles.push(this._tile(p, 0, 0, box.w, box.h, 1, {}));
      } else if (kind === "pip") {
        const them = focus || others[0];
        if (them) tiles.push(this._tile(them, 0, 0, box.w, box.h, 1, { focus: true }));
        if (me) {
          const pw = Math.round(Math.min(box.w * 0.28, 120)), ph = Math.round(pw * 4 / 3);
          tiles.push(this._tile(me, box.w - pw - 8, 8, pw, ph, 3, { pip: true }));
        }
      } else if (kind === "canvas") {
        const custom = (src.custom && src.custom.tiles) || (src.custom && !src.custom.tiles ? src.custom : {}) || {};
        const missing = [];
        for (const p of people) {
          const c = custom[p.id];
          if (!c || typeof c !== "object" || c.x == null) { missing.push(p); continue; }
          const w = clamp((+c.w || 0.25) * box.w, 72, box.w), h = clamp((+c.h || 0.3) * box.h, 72, box.h);
          const x = clamp((+c.x || 0) * box.w, 0, Math.max(0, box.w - 24));
          const y = clamp((+c.y || 0) * box.h, 0, Math.max(0, box.h - 24));
          tiles.push(this._tile(p, x, y, w, h, +c.z || 1, { focus: p.id === focusId }));
        }
        if (missing.length) {
          const parked = this._grid(missing, box, scroll, people.length > 12);
          for (const t of parked.tiles) tiles.push(t);
          contentH = Math.max(box.h, parked.contentH);
          virtual = parked.virtual;
          omitted += parked.omitted;
        }
      } else if (kind === "speaker") {
        const geom = this._speaker(people, focus, me, box, src.strip);
        tiles.push(...geom.tiles);
        more = geom.more;
        omitted = geom.omitted;
      } else {
        const order = [];
        if (focus) order.push(focus);
        for (const p of others) if (p !== focus) order.push(p);
        if (me && !order.includes(me)) order.push(me);
        const g = this._grid(order, box, scroll, false);
        tiles.push(...g.tiles);
        contentH = g.contentH;
        virtual = g.virtual;
        omitted = g.omitted;
        if (focus) for (const t of tiles) if (t.id === focus.id) t.focus = true;
      }
      this._quality(tiles, { low, dpr, vMax, kind });
      return { mode: kind, tiles, more, contentH, virtual, omitted, focus: focusId };
    },
  };

  function layoutKey(pub) { return ["activity", String(pub || ""), "media", "layouts"]; }
  function liveFocusKey(pub) { return ["activity", String(pub || ""), "media", "live-focus"]; }
  function kvGet(k, key) {
    if (!k || !k.local || !k.local.get) return Promise.resolve(null);
    return Promise.resolve(k.local.get(key)).catch(() => null);
  }
  function kvSet(k, key, val) {
    if (!k || !k.local || !k.local.set) return Promise.resolve(false);
    return Promise.resolve(k.local.set(key, val)).then(() => true, () => false);
  }

  // ---- calls ----------------------------------------------------------------------------------
  class Call {
    constructor(m, o) {
      this.m = m; this.kind = "call"; this.id = o.id || rid();
      this.video = !!o.video; this.title = str(o.title, 80); this.gid = str(o.gid, 80); this.app = str(o.app, 40) || "EUS";
      this.host = o.host;
      this.peers = new Map();
      for (const w of o.peers || []) if (w && w.pub !== m.me().pub) this.person(w, o.state || "ring");
      this.local = null; this.mic = true; this.cam = this.video; this.facing = "user";
      this.t0 = 0; this.ended = false; this.links = new Map();
      this.dev = capacity(); this.vMax = this.dev.video; this.up = this.dev.up;
      this.pins = []; this.focus = null; this.focusAt = 0; this.shown = []; this.swapAt = 0;
      this.stats = new Map(); this.okAt = Date.now(); this.downAt = 0; this.lag = 0;
      this.lv = 0; this.spokeAt = 0; this.sent = null;
      this.topo = "mesh"; this.treeMap = null; this.visIds = new Set(); this.carry = new Map();
      this.lowPin = null; this.battLevel = null; this.battCharge = true; this.pressure = ""; this.netBad = false;
    }
    person(w, state) {
      let p = this.peers.get(w.pub);
      if (!p) {
        p = { who: w, state: state || "on", link: null, mic: true, cam: this.video, share: false,
          lv: 0, mo: 0, spokeAt: 0, talkAt: 0, dropAt: 0, askAt: 0, back: 0, onAt: 0, at: Date.now() };
        this.peers.set(w.pub, p);
      }
      return p;
    }
    snap() {
      return {
        room: this.id, kind: "call", video: this.video, title: this.title, gid: this.gid, app: this.app,
        since: this.t0, mic: this.mic, cam: this.cam,
        share: !!this.share, count: this.on().length + 1, focus: this.focus ? this.focus.who.pub : "",
        peers: [...this.peers.values()].map((p) => ({ pub: p.who.pub, tid: p.who.tid, name: label(p.who), state: p.state, linked: !!p.link, share: !!p.share })),
      };
    }
    tracks() {
      // Mic stays on the audio transceiver. Screen audio is not mixed in, so a share toggle cannot replace it.
      return sessionTracks(this.local, this.share, this.cam);
    }
    sendAll() {
      const tr = this.tracks();
      if (this.topo === "tree") this.refreshBus();
      for (const p of this.peers.values()) {
        const l = p.link;
        if (!l || l.fwd) continue;
        l.send(this.outAudio(p.who.pub, tr.a), tr.v, tr.s);
      }
    }
    outAudio(pub, mine) {
      if (this.topo !== "tree" || !this.bus || !this.isStructural(pub)) return mine;
      return this.bus.minusTrack(pub) || this.bus.out.a || mine;
    }
    setShare(sh) {
      if (this.share && this.share !== sh) this.share.stop();
      if (this.mixA) { this.mixA.stop(); this.mixA = null; }
      this.share = sh || null;
      if (this.m.holdScreen) this.m.holdScreen(this, !!this.share);
      this.retune();
      this.sendAll();
      this.broadcastMute(true);
      this.ui && this.ui.paint(true);
    }
    async start() {
      this.local = await capture(this.video, this.facing);
      if (!this.cam) for (const t of this.local.getVideoTracks()) t.enabled = false;
      this.meter = new Meter();
      this.ui = new CallUI(this);
      this.watchPower();
      this.ui.paint();
      this.pulseT = setInterval(() => this.pulse(), 100);
      this.tuneT = setInterval(() => this.tune().catch(() => {}), TUNE_MS);
      let t = performance.now();
      this.lagT = setInterval(() => {
        const n = performance.now();
        if (document.visibilityState === "visible") this.lag += Math.max(0, n - t - 250);
        t = n;
      }, 250);
    }
    on() { return [...this.peers.values()].filter((p) => p.state === "on"); }
    linked() { return [...this.peers.values()].filter((p) => p.link && !p.link.dead); }
    link(p, offer, id) {
      const l = new Link(this, p.who, { offer, id, as: "call", dir: "sendrecv", bps: this.share ? SHARE_BPS : CALL_BPS, ctl: true, v: 1, screen: true });
      if (p.link) { this.links.delete(p.link.id); p.link.close(); }
      p.link = l;
      this.links.set(l.id, l);
      return l;
    }
    unlink(p, tell) {
      const l = p.link;
      p.dropAt = Date.now();
      if (!l) return;
      p.link = null;
      this.links.delete(l.id); this.stats.delete(l.id); this.carry.delete(l.id);
      l.close();
      if (tell) this.m.signal(p.who, { t: "av.drop", room: this.id, link: l.id });
      this.changed();
    }

    // ---- ranking: pins, then a share, then who spoke lately, then who moves, then who's live
    score(p) {
      const talk = p.spokeAt ? Math.max(0, 1 - (Date.now() - p.spokeAt) / 30000) : 0;
      return (this.pins.includes(p.who.pub) ? 1e7 : 0) + (p.share ? 1e6 : 0) + talk * 1000 + p.lv * 300 + p.mo * 150
        + (p.cam ? 30 : 0) + (p.link && p.link.up ? 10 : 0);
    }
    ranked(list) { return list.slice().sort((a, b) => this.score(b) - this.score(a) || a.at - b.at); }
    talking(p, now) { return !!(p.talkAt && now - p.spokeAt < 800); }
    pin(pub) {
      const i = this.pins.indexOf(pub);
      if (i >= 0) this.pins.splice(i, 1); else if (this.peers.has(pub)) this.pins.unshift(pub);
      this.manage();
      this.ui && this.ui.paint();
    }
    /** The big tile: my pin, else the latest share, else the active speaker — who must hold the
     *  floor ~0.4 s to take it and keeps it FOCUS_HOLD_MS unless clearly out-talked. */
    pickFocus(people) {
      const now = Date.now();
      const set = (p) => { if (p !== this.focus) { this.focus = p; this.focusAt = now; } return p; };
      for (const pub of this.pins) { const p = people.find((x) => x.who.pub === pub); if (p) return set(p); }
      const sharer = people.filter((p) => p.share).sort((a, b) => (b.shareAt || 0) - (a.shareAt || 0))[0];
      if (sharer) return set(sharer);
      const cur = this.focus && people.includes(this.focus) ? this.focus : null;
      const talk = people.filter((p) => this.talking(p, now) && now - p.talkAt > 400).sort((a, b) => b.lv - a.lv)[0];
      if (talk && talk !== cur && (!cur || (now - this.focusAt > FOCUS_HOLD_MS && (!this.talking(cur, now) || talk.lv > cur.lv * 1.5)))) return set(talk);
      return cur || set(this.ranked(people)[0] || null);
    }
    /** Who fills the other tiles. Tiles keep their place; one swap a second at most, and only when
     *  the newcomer clearly outranks a tile that has been up TILE_DWELL_MS — no flicker. */
    pickShown(pool, slots) {
      const now = Date.now();
      const keep = this.shown.filter((p) => pool.includes(p));
      while (keep.length > slots) keep.splice(keep.indexOf(this.ranked(keep).pop()), 1);
      const rest = this.ranked(pool.filter((p) => !keep.includes(p)));
      while (keep.length < slots && rest.length) { const p = rest.shift(); p.shownAt = now; keep.push(p); }
      if (rest.length && now - this.swapAt > 1000) {
        const best = rest[0];
        const worst = keep.filter((p) => now - (p.shownAt || 0) > TILE_DWELL_MS && !this.pins.includes(p.who.pub))
          .sort((a, b) => this.score(a) - this.score(b))[0];
        if (worst && this.score(best) > this.score(worst) * 1.5 + 50) { keep[keep.indexOf(worst)] = best; best.shownAt = now; this.swapAt = now; }
      }
      this.shown = keep;
      return keep;
    }

    /** Mesh while the room is small. Above TREE_AT the same parent/child shape as LIVE, plus a
     *  few direct links for whoever is pinned, speaking, sharing, or on screen. */
    linkWant() {
      const on = this.on();
      if (on.length + 1 <= TREE_AT) { this.topo = "mesh"; this.treeMap = null; return this.ranked(on).slice(0, this.dev.links); }
      this.topo = "tree";
      const me = this.m.me().pub;
      const host = (this.host && this.host.pub) || me;
      const all = new Set([me, host, ...on.map((p) => p.who.pub)]);
      const ids = [host, ...[...all].filter((id) => id !== host).sort()];
      const t = Layout.tree(ids, TREE_DEGREE);
      this.treeMap = t;
      const idsWant = new Set();
      if (t.parent[me]) idsWant.add(t.parent[me]);
      for (const k of t.kids[me] || []) idsWant.add(k);
      const now = Date.now();
      let extra = 0;
      for (const p of this.ranked(on)) {
        const hot = this.pins.includes(p.who.pub) || p.share || this.talking(p, now) || (this.visIds && this.visIds.has(p.who.pub));
        if (!hot || idsWant.has(p.who.pub)) continue;
        if (extra >= TREE_EXTRA) break;
        idsWant.add(p.who.pub);
        extra++;
      }
      return on.filter((p) => idsWant.has(p.who.pub));
    }
    isStructural(pub) {
      const t = this.treeMap;
      if (!t || this.topo !== "tree") return false;
      const me = this.m.me().pub;
      return t.parent[me] === pub || (t.kids[me] || []).includes(pub);
    }
    ensureBus() {
      if (this.bus) return;
      this.bus = new Mixer();
      clearInterval(this.bus.timer);
      this.bus.timer = 0;
    }
    refreshBus() {
      if (this.topo !== "tree") return;
      this.ensureBus();
      const now = Date.now();
      const srcs = [];
      const ranked = this.ranked(this.linked());
      const loud = ranked.filter((p) => p.share || this.pins.includes(p.who.pub) || this.talking(p, now) || now - p.spokeAt < 10000).slice(0, AUDIO_TOP);
      const use = loud.length ? loud : ranked.slice(0, AUDIO_TOP);
      for (const p of use) if (p.link && p.link.stream) srcs.push({ key: p.who.pub, stream: p.link.stream });
      const sig = srcs.map((s) => s.key).join();
      if (sig !== this.busSig) { this.busSig = sig; this.bus.setAudio(srcs); }
    }
    // ---- budgets
    /** Links follow rank: dial the best-ranked I lack (smaller key dials, the other asks), and past
     *  my link budget let go of the lowest-ranked link that has had LINK_HOLD_MS. */
    manage() {
      if (this.ended) return;
      const now = Date.now();
      for (const p of this.linked()) if (!p.link.up && now - p.link.at > CONNECT_MS) p.link.fail();
      const wantList = this.linkWant();
      const want = new Set(wantList);
      const cap = this.topo === "tree" ? wantList.length : this.dev.links;
      for (const p of want) {
        if (p.link && !p.link.dead) continue;
        const eager = p.share || this.pins.includes(p.who.pub) || this.talking(p, now) || (this.visIds && this.visIds.has(p.who.pub));
        if (!eager && now - p.onAt < JOIN_GRACE_MS) continue;
        const back = p.back || DROP_BACK_MS;
        if (now - p.dropAt < back || now - p.askAt < back) continue;
        p.askAt = now;
        if (this.m.me().pub < p.who.pub) this.dial(p).catch((e) => console.warn("call dial", e));
        else this.m.signal(p.who, { t: "av.want", room: this.id });
      }
      const linked = this.linked();
      if (linked.length <= cap) return;
      const drop = linked.filter((p) => !want.has(p) && now - p.link.at > LINK_HOLD_MS && !p.share && !this.pins.includes(p.who.pub))
        .sort((a, b) => this.score(a) - this.score(b))[0];
      if (drop) this.unlink(drop, true);
    }
    /** My upload split: full-video subscribers share what is left after the thumbnails. */
    retune() {
      const low = this.lowOn();
      const ls = this.linked().map((p) => p.link);
      const hi = ls.filter((l) => l.v === 2 && !low).length, lo = ls.filter((l) => l.v === 1 || low).length;
      const base = low ? LOW_BPS : this.share ? SHARE_BPS : CALL_BPS;
      const per = Math.round(Math.max(low ? LOW_BPS : THUMB_BPS, Math.min(base, (this.up - lo * (low ? LOW_BPS : THUMB_BPS)) / Math.max(1, hi || 1))));
      for (const l of ls) { l.fpsCap = low ? LOW_FPS : 0; l.bps = low ? Math.min(LOW_BPS, per) : per; l.capKey = ""; l.cap(); }
    }
    /** What I take from each link — vis: pub → 0 | 1 | 2 from the layout. Off screen or hidden: no
     *  video. Many links, or a tree: audio only from the loudest, the pinned, a sharer and recent speakers. */
    subscribe(vis) {
      this.linkWant();
      const now = Date.now();
      const ls = this.linked();
      const loudN = this.topo === "tree" || ls.length > AUDIO_ALL;
      const loud = loudN ? new Set(this.ranked(ls).slice(0, AUDIO_TOP)) : null;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      const low = this.lowOn();
      for (const p of ls) {
        let v = hidden ? 0 : vis.get(p.who.pub) || 0;
        if (low) v = (v > 0 && (this.talking(p, now) || this.pins.includes(p.who.pub) || p.share)) ? 1 : 0;
        const a = !loud || loud.has(p) || p.share || this.pins.includes(p.who.pub) || now - p.spokeAt < 10000 ? 1 : 0;
        const l = p.link;
        if (l.fwd) continue;
        if (l.want && l.want.v === v && l.want.a === a && !l.want.who) continue;
        if (l.ctl({ t: "sub", v, a })) l.want = { v, a };
      }
      if (this.topo === "tree") { this.refreshBus(); this.relayAsk(vis, low, hidden); }
    }
    relayAsk(vis, low, hidden) {
      const me = this.m.me().pub;
      const parentPub = this.treeMap && this.treeMap.parent[me];
      const parent = parentPub && this.peers.get(parentPub);
      if (!parent || !parent.link) return;
      const now = Date.now();
      const ask = new Map(vis);
      for (const p of this.ranked(this.on()).slice(0, AUDIO_TOP)) {
        if (p.share || this.pins.includes(p.who.pub) || this.talking(p, now) || now - p.spokeAt < 10000) {
          if (!ask.has(p.who.pub)) ask.set(p.who.pub, 0);
        }
      }
      for (const [pub, v0] of ask) {
        if (pub === me) continue;
        const p = this.peers.get(pub);
        if (p && p.link) continue;
        let v = hidden ? 0 : (v0 | 0);
        if (low && v > 1) v = 1;
        const a = 1;
        const prev = parent.link.ask && parent.link.ask[pub];
        if (prev && prev.v === v && prev.a === a) continue;
        if (parent.link.ctl({ t: "sub", v, a, who: pub })) {
          parent.link.ask = parent.link.ask || {};
          parent.link.ask[pub] = { v, a };
        }
      }
    }
    forward(l, who, j) {
      const v = Math.max(0, Math.min(2, j.v | 0)), a = j.a === 0 ? 0 : 1;
      const src = this.peers.get(who);
      if (src && src.link && src.link.up && src.link !== l) {
        l.fwd = who; l.v = v; l.a = a;
        l.ctl({ t: "carry", who });
        const s = src.link.stream;
        const scr = src.link.screenStream && track(src.link.screenStream, "video");
        l.send(a ? track(s, "audio") : null, v ? track(s, "video") : null, v ? scr : null);
        return;
      }
      if (j.hop) return;
      const me = this.m.me().pub, t = this.treeMap;
      if (!t) return;
      for (const id of [t.parent[me], ...(t.kids[me] || [])].filter(Boolean)) {
        const q = this.peers.get(id);
        if (!q || !q.link || q.link === l) continue;
        q.link.ctl({ t: "sub", v, a, who, hop: 1 });
      }
    }
    deliver(l) {
      const tr = this.tracks();
      l.send(this.outAudio(l.peer.pub, tr.a), tr.v, tr.s);
    }
    lowOn() {
      if (this.lowPin === true) return true;
      const forced = this.forceLow();
      if (this.lowPin === false) return forced;
      return forced || this.autoLow();
    }
    forceLow() {
      return !!(this.dev && this.dev.phone && typeof document !== "undefined" && document.visibilityState === "hidden");
    }
    autoLow() {
      if (this.battLevel != null && this.battLevel < 0.2) return true;
      if (this.battLevel != null && !this.battCharge && this.battLevel < 0.3) return true;
      const c = typeof navigator !== "undefined" && navigator.connection;
      if (c && (c.saveData || /2g|3g/.test(String(c.effectiveType || "")))) return true;
      if (this.pressure === "serious" || this.pressure === "critical") return true;
      if (this.netBad) return true;
      return false;
    }
    watchPower() {
      const nav = typeof navigator !== "undefined" ? navigator : null;
      if (nav && nav.getBattery) nav.getBattery().then((b) => {
        if (this.ended) return;
        this._batt = b;
        const pull = () => { this.battLevel = b.level; this.battCharge = !!b.charging; this.schedule(); };
        b.addEventListener("levelchange", pull);
        b.addEventListener("chargingchange", pull);
        this._battPull = pull;
        pull();
      }).catch(() => {});
      const PO = typeof window !== "undefined" && window.PressureObserver;
      if (!PO) return;
      try {
        const o = new PO((recs) => {
          const last = recs && recs[recs.length - 1];
          this.pressure = last && last.state || "";
          this.schedule();
        });
        this._pressure = o;
        for (const src of ["cpu", "thermals"]) { try { const r = o.observe(src); if (r && r.catch) r.catch(() => {}); } catch {} }
      } catch {}
    }
    /** Every TUNE_MS: decode drops, decode time, loss, encoder limits and main-thread lag move my
     *  video budget down fast and back up slowly. */
    async tune() {
      if (this.ended) return;
      const now = Date.now();
      let dec = 0, drop = 0, dt = 0, lost = 0, got = 0, cpu = false, bw = false;
      for (const p of this.linked()) {
        const l = p.link;
        if (!l.up) continue;
        let r;
        try { r = await l.pc.getStats(); } catch { continue; }
        const cur = { dec: 0, drop: 0, dt: 0, lost: 0, got: 0, rtt: 0, avail: null };
        r.forEach((s) => {
          if (s.type === "inbound-rtp") {
            cur.lost += Math.max(0, s.packetsLost || 0); cur.got += s.packetsReceived || 0;
            if (s.kind === "video") { cur.dec += s.framesDecoded || 0; cur.drop += s.framesDropped || 0; cur.dt += s.totalDecodeTime || 0; }
          } else if (s.type === "outbound-rtp" && s.kind === "video") {
            if (s.qualityLimitationReason === "cpu") cpu = true;
            if (s.qualityLimitationReason === "bandwidth") bw = true;
          } else if (s.type === "candidate-pair" && (s.nominated || s.state === "succeeded")) {
            if (s.currentRoundTripTime) cur.rtt = s.currentRoundTripTime;
            if (s.availableOutgoingBitrate != null) cur.avail = s.availableOutgoingBitrate;
          }
        });
        const was = this.stats.get(l.id);
        if (was) {
          dec += Math.max(0, cur.dec - was.dec); drop += Math.max(0, cur.drop - was.drop); dt += Math.max(0, cur.dt - was.dt);
          lost += Math.max(0, cur.lost - was.lost); got += Math.max(0, cur.got - was.got);
        }
        this.stats.set(l.id, cur);
      }
      let rtt = 0, rttN = 0, avail = null;
      for (const cur of this.stats.values()) {
        if (cur.rtt) { rtt += cur.rtt; rttN++; }
        if (cur.avail != null) avail = cur.avail;
      }
      const rttMs = rttN ? (rtt / rttN) * 1000 : 0;
      const loss = got > 0 ? lost / (lost + got) : 0;
      this.netBad = rttMs > 400 || (got > 200 && loss > 0.06) || (avail >= 1000 && avail < 200000) || cpu;
      const lag = this.lag; this.lag = 0;
      const bad = (dec + drop > 30 && drop / (dec + drop) > 0.12) || (dec > 30 && dt / dec > 0.03)
        || (got > 200 && loss > 0.06) || cpu || lag > 400 || this.netBad;
      if (bad && now - this.downAt > 4000) { this.vMax = Math.max(1, this.vMax - 1); this.downAt = now; this.okAt = now; }
      else if (!bad && now - this.okAt > 10000) { this.vMax = Math.min(25, this.vMax + 1); this.okAt = now; }
      this.up = bw ? Math.max(this.dev.up / 4, this.up * 0.8) : Math.min(this.dev.up, this.up * 1.05);
      this.stat = { vMax: this.vMax, lag: Math.round(lag), dec, drop, cpu, bw, rtt: Math.round(rttMs), loss, avail, low: this.lowOn(), topo: this.topo };
      this.retune();
      this.manage();
      this.ui && this.ui.paint();
    }
    /** My level and motion, 10×/s measured, sent when they change (else every 2 s) with up to
     *  three people I hear talking — so a room learns who speaks even across links it lacks. */
    pulse() {
      if (this.ended || !this.local) return;
      this.meter.use(this.mic ? track(this.local, "audio") : null, !this.share && this.cam ? track(this.local, "video") : null);
      this.lv = Math.max(this.meter.level(), this.lv * 0.8);
      const mo = this.meter.motion();
      const now = Date.now();
      if (this.lv > SPEAK) this.spokeAt = now;
      this.ui && this.ui.selfTalk(this.lv > SPEAK);
      const s = this.sent;
      if (s && (now - s.at < PULSE_MS || (Math.abs(s.l - this.lv) < 0.04 && Math.abs(s.m - mo) < 0.05 && now - s.at < 2000))) return;
      this.sent = { at: now, l: this.lv, m: mo };
      const ls = this.linked();
      const hot = ls.filter((p) => this.talking(p, now)).sort((a, b) => b.lv - a.lv).slice(0, 3).map((p) => p.who.pub);
      const j = { t: "p", l: Math.round(this.lv * 100) / 100, m: Math.round(mo * 100) / 100, hot };
      for (const p of ls) p.link.ctl(j);
    }
    schedule() {
      if (this.paintT || this.ended) return;
      this.paintT = setTimeout(() => { this.paintT = 0; if (!this.ended && this.ui) this.ui.paint(); }, 150);
    }
    async dial(p) {
      const l = this.link(p, true);
      const tr = this.tracks();
      await l.send(tr.a, tr.v, tr.s);
      await l.offer();
    }
    async onSignal(op, from, h) {
      let p = this.peers.get(from.pub);
      // Only someone rung into this room knows its id: a member I wasn't told about may still join.
      if (!p && (op === "join" || op === "sdp" || op === "want")) p = this.person(from, "on");
      if (op === "join") {
        if (p.state !== "on") p.onAt = Date.now();
        p.state = "on";
        if (!this.t0) this.t0 = Date.now();
        const joined = [this.m.me(), ...this.ranked(this.on().filter((x) => x !== p)).map((x) => x.who)];
        for (let i = 0; i < joined.length; i += ROSTER_CHUNK) this.m.signal(from, { t: "av.roster", room: this.id, joined: joined.slice(i, i + ROSTER_CHUNK) });
        this.changed();
      } else if (op === "roster") {
        // The newcomer dials, best-ranked first, up to what this device carries; the rest link
        // later by rank (manage) — members never dial a newcomer, so a pair never glares.
        const now = Date.now();
        const added = [];
        for (const w of (Array.isArray(h.joined) ? h.joined : []).map(whoOf).filter(Boolean)) {
          if (w.pub === this.m.me().pub) continue;
          const q = this.person(w, "on");
          if (q.state !== "on") q.onAt = now;
          q.state = "on";
          added.push(q);
        }
        const want = new Set(this.linkWant());
        for (const q of added) {
          if ((q.link && !q.link.dead) || !want.has(q)) continue;
          q.askAt = now;
          this.dial(q).catch((e) => console.warn("call dial", e));
        }
        if (!this.t0) this.t0 = Date.now();
        this.changed();
      } else if (op === "sdp") {
        const sdp = obj(h.sdp);
        let l = this.links.get(h.link);
        if (!l && sdp.type === "offer") {
          const mine = p.link;
          // Both dialled at once: the smaller key's offer stands.
          if (mine && !mine.dead && mine.offerer && !mine.up && this.m.me().pub < from.pub) return;
          l = this.link(p, false, str(h.link, 40)); p.state = "on"; if (!this.t0) this.t0 = Date.now();
        }
        if (l) await l.onSdp(sdp, sdp.type === "offer" ? this.tracks() : null).catch((e) => console.warn("call sdp", e));
        this.changed();
      } else if (op === "want") {
        if (p.state !== "on") { p.state = "on"; p.onAt = Date.now(); }
        if (p.link && !p.link.dead) return;
        const want = this.linkWant();
        const cap = this.topo === "tree" ? Math.max(want.length, 1) : this.dev.links;
        if (this.linked().length >= cap && !want.includes(p)) return this.m.signal(from, { t: "av.drop", room: this.id });
        p.askAt = Date.now();
        this.dial(p).catch((e) => console.warn("call dial", e));
      } else if (op === "drop") {
        if (!p || (p.link && h.link && p.link.id !== h.link)) return;
        this.unlink(p, false);
        p.back = Math.min(120000, (p.back || DROP_BACK_MS / 2) * 2);
        this.changed();
      } else if (op === "ice") {
        const l = this.links.get(h.link);
        if (l) l.onIce(h.c);
      } else if (op === "leave" || op === "decline" || op === "busy") {
        if (!p) return;
        p.state = op === "leave" ? "left" : op === "busy" ? "busy" : "declined";
        if (p.link) { this.links.delete(p.link.id); p.link.close(); p.link = null; }
        this.changed();
        this.checkEnd(op === "busy" ? "Busy" : op === "decline" ? "Declined" : "Call ended");
      } else if (op === "mute") {
        if (!p) return;
        if (h.share && !p.share) p.shareAt = Date.now();
        p.mic = h.mic !== false; p.cam = !!h.cam; p.share = !!h.share;
        if (p.share && !p.link) this.manage();
        this.ui && this.ui.paint();
      } else if (op === "gone") {
        if (p && p.state !== "on") p.state = "left";
        this.retryJoin("Call ended");
        this.changed();
      }
    }
    isHost() { return !!(this.host && this.host.pub === this.m.me().pub); }
    checkEnd(why) {
      const host = this.isHost();
      const live = [...this.peers.values()].some((p) => p.state === "on" || (host && p.state === "ring"));
      if (!live) this.end(why, true);
    }
    /** The member I joined through is gone: try another one I was rung with. */
    retryJoin(why) {
      this.tried = this.tried || new Set([this.host && this.host.pub]);
      const next = [...this.peers.values()].find((p) => !this.tried.has(p.who.pub));
      if (!next || this.on().some((p) => p.link && p.link.up)) return this.checkEnd(why);
      this.tried.add(next.who.pub);
      this.m.signal(next.who, { t: "av.join", room: this.id });
    }
    onTrack() { this.schedule(); }
    onUp(l) {
      for (const p of this.peers.values()) if (p.link === l) { p.fails = 0; p.back = 0; if (p.state === "lost") p.state = "on"; }
      this.schedule();
    }
    /** A failed link is redialled by rank with backoff; only after a few misses is the person gone. */
    onDown(l) {
      this.links.delete(l.id); this.stats.delete(l.id); this.carry.delete(l.id);
      const now = Date.now();
      for (const p of this.peers.values()) {
        if (p.link !== l) continue;
        p.link = null; p.dropAt = now;
        p.fails = (p.fails || 0) + 1;
        p.back = Math.min(60000, 2000 * 2 ** p.fails);
        if (p.state === "on" && p.fails > 4) p.state = "lost";
      }
      this.changed();
      this.checkEnd("Connection lost");
    }
    mineState() { return { mic: this.mic, cam: this.cam || !!this.share, share: !!this.share }; }
    onCtlOpen(l) {
      l.ctl(Object.assign({ t: "mute" }, this.mineState()));
      this.sent = null;
      this.ui && this.ui.paint();
    }
    onCtl(l, j) {
      const p = this.peers.get(l.peer.pub);
      if (!p || p.link !== l) return;
      if (j && typeof j.t === "string" && j.t.startsWith("rc.")) {
        try { this.m.k.emit("media-ctl", { peer: l.peer, frame: j, room: this.id }); } catch {}
        return;
      }
      if (j.t === "sub") {
        const who = typeof j.who === "string" ? j.who : "";
        if (who && who !== this.m.me().pub) { this.forward(l, who, j); return; }
        l.fwd = "";
        l.v = Math.max(0, Math.min(2, j.v | 0)); l.a = j.a === 0 ? 0 : 1;
        if (this.lowOn()) { l.v = Math.min(l.v, 1); l.fpsCap = LOW_FPS; }
        this.deliver(l);
        this.retune();
      } else if (j.t === "carry") {
        const who = str(j.who, 80);
        if (who) { this.carry.set(l.id, who); this.schedule(); }
      } else if (j.t === "layout") {
        if (this.host && l.peer.pub === this.host.pub && !this.isHost() && this.ui) this.ui.offerLayout(j);
      } else if (j.t === "mute") {
        this.onSignal("mute", l.peer, j);
      } else if (j.t === "p") {
        const now = Date.now();
        p.lv = Math.max(0, Math.min(1, +j.l || 0)); p.mo = Math.max(0, Math.min(1, +j.m || 0));
        if (p.lv > SPEAK) { p.spokeAt = now; if (!p.talkAt) p.talkAt = now; }
        else if (p.talkAt && now - p.spokeAt > 800) p.talkAt = 0;
        for (const pub of Array.isArray(j.hot) ? j.hot.slice(0, 3) : []) {
          const q = this.peers.get(String(pub));
          if (q && q !== p && !q.link) q.spokeAt = now;
        }
        this.schedule();
      }
    }
    changed() {
      this.schedule();
      if (!this.emitT) this.emitT = setTimeout(() => { this.emitT = 0; if (!this.ended) this.m.emit(this); }, 120);
    }
    toggleMic() {
      this.mic = !this.mic;
      for (const t of this.local.getAudioTracks()) t.enabled = this.mic;
      this.broadcastMute();
    }
    async toggleCam() {
      this.cam = !this.cam;
      let v = track(this.local, "video");
      if (this.cam && !v) {
        v = await camTrack(this.facing).catch(() => null);
        if (!v) { this.cam = false; return; }
        this.local.addTrack(v);
        this.video = true;
      }
      if (v) v.enabled = this.cam;
      this.sendAll();
      this.broadcastMute();
    }
    async flip() {
      const old = track(this.local, "video");
      if (!old) return;
      this.facing = this.facing === "user" ? "environment" : "user";
      const v = await camTrack(this.facing).catch(() => null);
      if (!v) return;
      this.local.removeTrack(old); try { old.stop(); } catch {}
      this.local.addTrack(v);
      v.enabled = this.cam;
      this.sendAll();
      this.ui && this.ui.paint(true);
    }
    /** Over the link where there is one; a share also reaches people I'm not linked with, so they
     *  link to me and put it up. */
    broadcastMute(all) {
      const j = this.mineState();
      for (const p of this.on()) {
        if (p.link && p.link.ctl(Object.assign({ t: "mute" }, j))) continue;
        if (all || p.link) this.m.signal(p.who, Object.assign({ t: "av.mute", room: this.id }, j));
      }
      this.changed();
    }
    end(why, quiet) {
      if (this.ended) return;
      this.ended = true;
      clearTimeout(this.ringT); clearTimeout(this.paintT); clearTimeout(this.emitT);
      clearInterval(this.pulseT); clearInterval(this.tuneT); clearInterval(this.lagT);
      if (this.meter) this.meter.stop();
      if (this.bus) { this.bus.stop(); this.bus = null; }
      if (this._batt && this._battPull) {
        try { this._batt.removeEventListener("levelchange", this._battPull); this._batt.removeEventListener("chargingchange", this._battPull); } catch {}
      }
      if (this._pressure) { try { this._pressure.disconnect(); } catch {} }
      for (const p of this.peers.values()) {
        if (!quiet && (p.state === "on" || p.state === "lost")) this.m.signal(p.who, { t: "av.leave", room: this.id });
        if (!quiet && p.state === "ring" && this.host && this.host.pub === this.m.me().pub) this.m.signal(p.who, { t: "av.cancel", room: this.id });
        if (p.link) p.link.close();
      }
      if (this.share) { this.share.stop(); this.share = null; }
      if (this.mixA) { this.mixA.stop(); this.mixA = null; }
      stopStream(this.local);
      this.local = null;
      if (this.ui) this.ui.close(why || "Call ended");
      this.m.done(this);
    }
  }

  class CallUI {
    constructor(c) {
      ensureStyle();
      this.c = c;
      const root = this.root = document.createElement("div");
      root.className = "lt-av";
      root.innerHTML = `
        <div class="lt-av-hd">${btn("min", "min", "Minimize")}<div><b></b><small></small></div><span style="width:40px"></span></div>
        <div class="lt-av-grid"></div>
        <div class="lt-av-ctl"></div>
        <div class="lt-av-ears"></div>`;
      document.body.appendChild(root);
      this.grid = root.querySelector(".lt-av-grid");
      this.ears = root.querySelector(".lt-av-ears");
      this.tiles = new Map();
      this.mode = "auto";
      this.custom = null;
      this.presets = [];
      this.moreEl = document.createElement("div");
      this.moreEl.className = "lt-av-tile more";
      this.moreEl.dataset.a = "people";
      this.moreEl.dataset.id = "+";
      this.spacer = document.createElement("div");
      this.spacer.className = "lt-av-spacer";
      this.gH = document.createElement("div"); this.gH.className = "lt-av-guide h"; this.gH.hidden = true;
      this.gV = document.createElement("div"); this.gV.className = "lt-av-guide v"; this.gV.hidden = true;
      this.grid.append(this.spacer, this.gH, this.gV);
      this.pipCorner = "tr";
      try {
        const saved = localStorage.getItem("lt-av-pip");
        if (/^(tl|tr|bl|br)$/.test(saved || "")) this.pipCorner = saved;
      } catch {}
      const k = c.m && c.m.k;
      if (k && k.local) k.local.get(["media", "pip"]).then((v) => {
        if (/^(tl|tr|bl|br)$/.test(v || "") && v !== this.pipCorner) { this.pipCorner = v; this.paint(); }
      }).catch(() => {});
      root.addEventListener("click", (e) => {
        if (this.suppressClick) { this.suppressClick = false; return; }
        if (root.classList.contains("min")) { root.classList.remove("min"); this.paint(); return; }
        const b = e.target.closest("[data-a]");
        if (!b) return;
        const a = b.dataset.a;
        if (a === "min") { root.classList.add("min"); this.paint(); }
        else if (a === "pin") { if (this.mode === "canvas") this.front(b.dataset.pub || b.dataset.id); else c.pin(b.dataset.pub); }
        else if (a === "people") this.people();
        else if (a === "layout") this.layoutSheet();
        else if (a === "mode-auto" || a === "mode-grid" || a === "mode-speaker" || a === "mode-canvas") { this.mode = a.slice(5); this.paint(); }
        else if (a === "low-auto") { c.lowPin = null; c.retune(); this.paint(); }
        else if (a === "low-on") { c.lowPin = true; c.retune(); this.paint(); }
        else if (a === "low-off") { c.lowPin = false; c.retune(); this.paint(); }
        else if (a === "preset-save") this.askPreset();
        else if (a === "preset-load") this.presetSheet();
        else if (a.startsWith("use-")) this.usePreset(a.slice(4) | 0);
        else if (a === "layout-share") this.shareLayout();
        else if (a === "mic") c.toggleMic();
        else if (a === "cam") c.toggleCam();
        else if (a === "flip") c.flip();
        else if (a === "share") sheet(root, shareItems(!!c.share));
        else if (a.startsWith("share-")) shareTo(c, a.slice(6));
        else if (a === "end") c.end();
        else if (a === "unmute") { for (const t of this.tiles.values()) if (t.au) attach(t.au, t.stream, false); if (this.busAu) attach(this.busAu, this.busStream, false); b.remove(); }
      });
      this.grid.addEventListener("scroll", () => { if (!this.drag && !this.pipHold) c.schedule(); }, { passive: true });
      this.grid.addEventListener("pointerdown", (e) => this.onPtrDown(e));
      this.onDocMove = (e) => this.onPtrMove(e);
      this.onDocUp = (e) => this.onPtrUp(e);
      document.addEventListener("pointermove", this.onDocMove);
      document.addEventListener("pointerup", this.onDocUp);
      document.addEventListener("pointercancel", this.onDocUp);
      kvGet(c.m.k, layoutKey(c.m.me().pub)).then((doc) => { if (doc && Array.isArray(doc.presets)) this.presets = doc.presets.slice(0, 12); });
      this.tick = setInterval(() => this.paintHd(), 1000);
      this.onVis = () => c.schedule();
      document.addEventListener("visibilitychange", this.onVis);
      this.ro = window.ResizeObserver ? new ResizeObserver(() => c.schedule()) : null;
      if (this.ro) this.ro.observe(this.grid);
    }
    paintHd() {
      const c = this.c;
      const on = c.on();
      const ringing = [...c.peers.values()].some((p) => p.state === "ring");
      const all = [...c.peers.values()];
      const names = c.title || all.slice(0, 3).map((p) => label(p.who)).join(", ") + (all.length > 3 ? " +" + (all.length - 3) : "");
      const sub = on.length && c.t0
        ? (c.video ? "Video call" : "Voice call") + " · " + fmtDur(Date.now() - c.t0) + (c.peers.size > 1 ? " · " + (on.length + 1) + " people" : "") + (c.lowOn() ? " · Saving data" : "") + (c.topo === "tree" ? " · Relay" : "")
        : ringing ? (c.host && c.host.pub === c.m.me().pub ? "Calling…" : "Connecting…") : "Connecting…";
      if (this.hd !== names + "\n" + sub) {
        this.hd = names + "\n" + sub;
        this.root.querySelector(".lt-av-hd b").textContent = names;
        this.root.querySelector(".lt-av-hd small").textContent = sub;
      }
    }
    /** Tiles exist only for people I hear (linked) or show; audio plays from its own element so
     *  it keeps going while the tile is off screen. */
    tile(key, who, self) {
      let t = this.tiles.get(key);
      if (!t) {
        const el = document.createElement("div");
        el.className = "lt-av-tile";
        el.innerHTML = `<video playsinline autoplay muted></video><div class="ini"><span></span></div><div class="st"></div><div class="nm"></div><i class="rz" data-a="resize"></i>`;
        el.dataset.id = key;
        t = { el, v: el.querySelector("video"), au: null, stream: null, shown: null, self, key };
        t.v.muted = true;
        if (!self) {
          el.dataset.a = "pin"; el.dataset.pub = key;
          t.au = document.createElement("audio"); t.au.autoplay = true;
          this.ears.appendChild(t.au);
        }
        this.tiles.set(key, t);
      }
      const nm = self ? "You" : label(who);
      if (t.nm !== nm) { t.nm = nm; t.el.querySelector(".ini span").textContent = initials(label(who)); t.el.querySelector(".nm").textContent = nm; }
      return t;
    }
    hear(t, stream) {
      if (!t.au || t.stream === stream) return;
      t.stream = stream;
      attach(t.au, stream, false).then((r) => {
        if (r === "blocked" && !this.root.querySelector("[data-a=unmute]")) {
          this.root.insertAdjacentHTML("beforeend", '<button type="button" class="lt-av-unmute" data-a="unmute">Tap to hear</button>');
        }
      });
    }
    show(t, stream) { if (t.shown !== stream) { t.shown = stream; attach(t.v, stream, true); } }
    hide(t) { if (t.shown) { t.shown = null; try { t.v.srcObject = null; } catch {} } t.el.remove(); }
    drop(key) {
      const t = this.tiles.get(key);
      if (!t) return;
      this.hide(t);
      if (t.au) { try { t.au.srcObject = null; } catch {} t.au.remove(); }
      this.tiles.delete(key);
    }
    selfTalk(on) { const t = this.tiles.get("me"); if (t && t.talk !== on) { t.talk = on; t.el.classList.toggle("talk", on); } }
    box() { return { w: Math.max(1, this.grid.clientWidth), h: Math.max(1, this.grid.clientHeight) }; }
    savePip(corner) {
      this.pipCorner = corner;
      try { localStorage.setItem("lt-av-pip", corner); } catch {}
      const k = this.c.m && this.c.m.k;
      if (k && k.local) k.local.set(["media", "pip"], corner).catch(() => {});
    }
    // Self-view stays inside the video grid, so the control bar under it stays clear. Same drag helper as app floats.
    placePip(el, spec) {
      const F = window.LT && LT.ui && LT.ui.float;
      if (!F) return;
      const box = this.box();
      const b = F.at(this.pipCorner || "tr", spec.w, spec.h, box, 8, { t: 8, r: 8, b: 8, l: 8 });
      this.put(el, { x: b.x, y: b.y, w: spec.w, h: spec.h, z: spec.z || 3 });
      if (el._pipBound) return;
      el._pipBound = true;
      el.style.touchAction = "none";
      F.bind({
        handle: el,
        snap: "corner",
        pad: 8,
        avoid: () => ({ t: 8, r: 8, b: 8, l: 8 }),
        box: () => this.box(),
        read: () => {
          const r = el.getBoundingClientRect();
          const g = this.grid.getBoundingClientRect();
          return { x: F.px(r.left - g.left), y: F.px(r.top - g.top), w: F.px(r.width), h: F.px(r.height) };
        },
        write: (b) => { this.pipHold = true; this.put(el, { x: b.x, y: b.y, w: b.w, h: b.h, z: 4 }); },
        onEnd: (b, meta) => {
          this.pipHold = false;
          this.suppressClick = true;
          this.savePip((meta && meta.corner) || F.nearest(b, this.box()));
          this.paint();
        },
      });
    }
    put(el, t) {
      const tr = `translate3d(${t.x | 0}px,${t.y | 0}px,0)`;
      if (el._tr !== tr) { el._tr = tr; el.style.transform = tr; }
      const w = (t.w | 0) + "px", h = (t.h | 0) + "px", z = String(t.z || 1);
      if (el.style.width !== w) el.style.width = w;
      if (el.style.height !== h) el.style.height = h;
      if (el.style.zIndex !== z) el.style.zIndex = z;
    }
    streamFor(pub) {
      const c = this.c;
      for (const [id, who] of c.carry) if (who === pub) {
        const l = c.links.get(id);
        if (l && l.stream) return l.stream;
      }
      const p = c.peers.get(pub);
      if (!p || !p.link) return null;
      const carried = c.carry.get(p.link.id);
      if (carried && carried !== pub) return null;
      return p.link.stream;
    }
    hearBus(trackA) {
      if (!this.busAu) { this.busAu = document.createElement("audio"); this.busAu.autoplay = true; this.ears.appendChild(this.busAu); }
      const stream = trackA ? new MediaStream([trackA]) : null;
      if (this.busStream === trackA) return;
      this.busStream = trackA;
      attach(this.busAu, stream, false).then((r) => {
        if (r === "blocked" && !this.root.querySelector("[data-a=unmute]")) {
          this.root.insertAdjacentHTML("beforeend", '<button type="button" class="lt-av-unmute" data-a="unmute">Tap to hear</button>');
        }
      });
    }
    paint(reattach) {
      const c = this.c;
      if (c.ended || this.drag || this.pipHold) return;
      this.paintHd();
      const now = Date.now();
      const host = c.isHost();
      const people = [];
      for (const p of c.peers.values()) {
        if (p.state === "on" || p.state === "lost" || (p.state === "ring" && (host || c.peers.size === 1))) people.push(p);
        else this.drop(p.who.pub);
      }
      const mine = c.share ? c.share.stream : c.local;
      const me = this.tile("me", c.m.me(), true);
      if (reattach) { me.shown = null; try { me.v.srcObject = null; } catch {} }
      me.v.classList.toggle("mirror", !c.share && c.facing === "user");
      me.el.classList.toggle("fit", !!c.share);
      const meName = c.share ? "You · sharing" : "You";
      if (me.el.querySelector(".nm").textContent !== meName) me.el.querySelector(".nm").textContent = meName;
      const meSt = c.mic ? "" : "Muted";
      if (me.el.querySelector(".st").textContent !== meSt) me.el.querySelector(".st").textContent = meSt;

      const mini = this.root.classList.contains("min");
      const box = this.box();
      const rows = [{ id: "me", me: true, cam: !!(c.share || (c.cam && track(c.local, "video"))), share: !!c.share, talking: c.lv > SPEAK, pinned: false }];
      for (const p of people) rows.push({ id: p.who.pub, cam: !!p.cam, share: !!p.share, talking: c.talking(p, now), pinned: c.pins.includes(p.who.pub) });
      let focusId, strip;
      const speakerish = !mini && this.mode !== "grid" && this.mode !== "canvas" && (this.mode === "speaker" || (this.mode === "auto" && (people.length > 3 || c.pins.length || people.some((p) => p.share) || !!c.share)));
      if (speakerish && people.length) {
        const focusP = c.pickFocus(people);
        focusId = focusP && focusP.who.pub;
        const small = Math.min(box.w, box.h) < 520;
        const land = box.w > box.h * 1.15;
        const fW = land ? Math.round(box.w * 0.7) : box.w, fH = land ? box.h : Math.round(box.h * 0.6);
        const rW = Math.max(1, land ? box.w - fW - GAP : box.w), rH = Math.max(1, land ? box.h : box.h - fH - GAP);
        const cap = Math.max(1, slotsIn(rW, rH, small ? 96 : 160, small ? 96 : 110));
        const pool = people.filter((p) => p !== focusP);
        const over = pool.length + 1 > cap;
        strip = c.pickShown(pool, over ? Math.max(0, cap - 2) : pool.length).map((p) => p.who.pub);
      }
      const lay = Layout.place({
        people: rows, box, mode: this.mode || "auto", custom: this.custom, mini,
        low: c.lowOn(), vMax: c.vMax, dpr: window.devicePixelRatio || 1, scroll: this.grid.scrollTop,
        focus: focusId, strip,
      });
      this.lastLay = lay;
      this.lastNorm = Layout.norm(lay.tiles, box).tiles;
      this.root.classList.toggle("canvas", this.mode === "canvas");
      const vis = new Map();
      const byId = new Map(lay.tiles.map((t) => [t.id, t]));
      for (const t of lay.tiles) if (!t.me) vis.set(t.id, t.q | 0);
      c.visIds = new Set([...vis].filter(([, q]) => q > 0).map(([id]) => id));
      c.subscribe(vis);
      if (c.topo === "tree") c.manage();

      const want = [];
      const placeEl = (el, spec) => { this.put(el, spec); want.push(el); };
      for (const p of people) {
        const spec = byId.get(p.who.pub);
        if (!spec) continue;
        const t = this.tile(p.who.pub, p.who, false);
        const stream = (p.share && p.link && p.link.screenStream) ? p.link.screenStream : this.streamFor(p.who.pub);
        const q = spec.q | 0;
        const hasV = q > 0 && !!stream && stream.getVideoTracks().some((x) => x.readyState === "live");
        this.show(t, q > 0 ? stream : null);
        t.el.classList.toggle("vid", hasV);
        t.el.classList.toggle("fit", !!p.share);
        t.el.classList.toggle("talk", c.talking(p, now));
        t.el.classList.toggle("pinned", c.pins.includes(p.who.pub));
        t.el.classList.toggle("small", Math.min(spec.w, spec.h) < 140);
        const st = p.state === "ring" ? "Ringing…" : p.state === "lost" || (!p.link && p.fails) ? "Reconnecting…" : !stream ? "Listening" : !p.mic ? "Muted" : p.cam && !q ? "Video paused" : "";
        const se = t.el.querySelector(".st");
        if (se.textContent !== st) se.textContent = st;
        placeEl(t.el, spec);
      }
      const meSpec = byId.get("me");
      if (meSpec) {
        this.show(me, meSpec.q > 0 ? mine : null);
        me.el.classList.toggle("vid", meSpec.q > 0 && (!!c.share || (c.cam && !!track(c.local, "video"))));
        me.el.classList.toggle("lt-av-pip", !!meSpec.pip);
        me.el.classList.toggle("small", Math.min(meSpec.w, meSpec.h) < 140);
        me.el.classList.toggle("talk", c.lv > SPEAK);
        placeEl(me.el, meSpec);
        if (meSpec.pip) this.placePip(me.el, meSpec);
      }
      if (lay.more) {
        this.moreEl.textContent = "+" + lay.more.n;
        this.moreEl.setAttribute("aria-label", lay.more.n + " more — show everyone");
        placeEl(this.moreEl, lay.more);
      }
      const keep = new Set([this.spacer, this.gH, this.gV]);
      let ref = this.grid.firstElementChild;
      for (const el of want) {
        while (ref && keep.has(ref)) ref = ref.nextElementSibling;
        if (el === ref) ref = ref.nextElementSibling;
        else this.grid.insertBefore(el, ref);
      }
      while (ref) { const n = ref.nextElementSibling; if (!keep.has(ref) && !want.includes(ref)) ref.remove(); ref = n; }
      this.grid.classList.toggle("scroll", !!lay.virtual && this.mode !== "canvas");
      const ch = lay.virtual && this.mode !== "canvas" ? lay.contentH + "px" : "0px";
      if (this.spacer.style.height !== ch) this.spacer.style.height = ch;

      if (c.topo === "tree" && c.bus && c.bus.out && c.bus.out.a) this.hearBus(c.bus.out.a);
      else if (this.busAu && this.busStream) { this.busStream = null; try { this.busAu.srcObject = null; } catch {} }
      for (const p of people) {
        const t = this.tiles.get(p.who.pub);
        if (t && !want.includes(t.el)) { this.hide(t); if (!p.link) this.drop(p.who.pub); }
        if (c.topo !== "tree" && p.link && !c.carry.get(p.link.id)) this.hear(this.tile(p.who.pub, p.who, false), p.link.stream);
      }

      const ctl = btn("mic", c.mic ? "mic" : "micOff", c.mic ? "Mute" : "Unmute", c.mic ? "" : "on") +
        btn("cam", c.cam ? "cam" : "camOff", c.cam ? "Camera off" : "Camera", c.cam ? "" : "on") +
        (c.cam && !c.share ? btn("flip", "flip", "Flip") : "") +
        btn("share", "share", c.share ? "Sharing" : "Share", c.share ? "on" : "") +
        btn("layout", "layout", "Layout", this.mode !== "auto" ? "on" : "") +
        btn("end", "end", "End", "end");
      if (ctl !== this.ctlHtml) { this.ctlHtml = ctl; this.root.querySelector(".lt-av-ctl").innerHTML = ctl; }
    }
    onPtrDown(e) {
      if (this.mode !== "canvas" || this.root.classList.contains("min")) return;
      const tile = e.target.closest(".lt-av-tile");
      if (!tile || !tile.dataset.id || tile.dataset.id === "+") return;
      const r = tile.getBoundingClientRect();
      const corner = (r.right - e.clientX) < 36 && (r.bottom - e.clientY) < 36;
      const kind = corner || e.target.closest(".rz") ? "resize" : "move";
      this.drag = { kind, id: tile.dataset.id, px: e.clientX, py: e.clientY, rect: this.rectOf(tile) };
      this.dragMoved = false;
      try { tile.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    }
    rectOf(el) {
      const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(el.style.transform || "");
      return { id: el.dataset.id, x: m ? +m[1] : 0, y: m ? +m[2] : 0, w: el.offsetWidth || parseFloat(el.style.width) || 0, h: el.offsetHeight || parseFloat(el.style.height) || 0 };
    }
    onPtrMove(e) {
      if (!this.drag || typeof this.drag !== "object") return;
      const dx = e.clientX - this.drag.px, dy = e.clientY - this.drag.py;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
      const box = this.box();
      const rect = { id: this.drag.id, x: this.drag.rect.x, y: this.drag.rect.y, w: this.drag.rect.w, h: this.drag.rect.h };
      if (this.drag.kind === "resize") { rect.w = Math.max(72, rect.w + dx); rect.h = Math.max(72, rect.h + dy); }
      else { rect.x += dx; rect.y += dy; }
      const peers = [];
      for (const t of this.tiles.values()) if (t.key !== this.drag.id && t.el.parentNode === this.grid) peers.push(this.rectOf(t.el));
      const snapped = this.drag.kind === "move" ? Layout.snap(rect, peers, box) : { x: rect.x, y: rect.y, guides: [] };
      rect.x = snapped.x; rect.y = snapped.y;
      const el = this.tiles.get(this.drag.id) && this.tiles.get(this.drag.id).el;
      if (el) this.put(el, rect);
      this.guides(snapped.guides || []);
      this.drag.live = rect;
      e.preventDefault();
    }
    onPtrUp() {
      if (!this.drag) return;
      if (this.dragMoved && this.drag.live) {
        this.suppressClick = true;
        const box = this.box();
        const id = this.drag.id;
        const base = Object.assign({}, (this.custom && this.custom.tiles) || this.lastNorm || {});
        const t = this.drag.live;
        const prev = base[id] || {};
        base[id] = { x: r3(t.x / box.w), y: r3(t.y / box.h), w: r3(Math.max(72, t.w) / box.w), h: r3(Math.max(72, t.h) / box.h), z: prev.z || 2 };
        this.custom = { tiles: base };
      }
      this.drag = null;
      this.guides([]);
      this.paint();
    }
    guides(list) {
      const h = (list || []).find((g) => g.y1 === g.y2);
      const v = (list || []).find((g) => g.x1 === g.x2);
      this.gH.hidden = !h; this.gV.hidden = !v;
      if (h) this.gH.style.top = h.y1 + "px";
      if (v) this.gV.style.left = v.x1 + "px";
    }
    front(id) {
      if (!id) return;
      const box = this.box();
      const tiles = Object.assign({}, (this.custom && this.custom.tiles) || this.lastNorm || {});
      let z = 2;
      for (const v of Object.values(tiles)) z = Math.max(z, (v.z || 1) + 1);
      const el = this.tiles.get(id) && this.tiles.get(id).el;
      const r = el ? this.rectOf(el) : { x: 16, y: 16, w: 160, h: 120 };
      const prev = tiles[id] || { x: r3(r.x / box.w), y: r3(r.y / box.h), w: r3((r.w || 160) / box.w), h: r3((r.h || 120) / box.h) };
      tiles[id] = Object.assign({}, prev, { z });
      this.custom = { tiles };
      this.mode = "canvas";
      this.paint();
    }
    layoutSheet() {
      const c = this.c;
      const mark = (on) => on ? " · on" : "";
      const items = [
        ["mode-auto", "Auto" + mark(this.mode === "auto")],
        ["mode-grid", "Grid" + mark(this.mode === "grid")],
        ["mode-speaker", "Speaker" + mark(this.mode === "speaker")],
        ["mode-canvas", "Canvas" + mark(this.mode === "canvas")],
        ["low-auto", "Automatic" + mark(c.lowPin == null)],
        ["low-on", "Save data on" + mark(c.lowPin === true)],
        ["low-off", "Save data off" + mark(c.lowPin === false)],
        ["preset-save", "Save layout"],
        ["preset-load", "My layouts"],
      ];
      if (c.isHost()) items.push(["layout-share", "Share my layout"]);
      sheet(this.root, items);
    }
    askPreset() {
      const ui = window.LT && LT.ui;
      const ask = ui && ui.prompt ? ui.prompt("Name this layout", "My layout") : Promise.resolve("My layout");
      Promise.resolve(ask).then((name) => { if (name) this.savePreset(name); }).catch(() => {});
    }
    savePreset(name) {
      const n = str(name, 40);
      if (!n) return;
      const tiles = (this.custom && this.custom.tiles) || this.lastNorm;
      if (!tiles) return;
      this.presets = [{ name: n, tiles, at: Date.now() }, ...this.presets.filter((p) => p.name !== n)].slice(0, 12);
      kvSet(this.c.m.k, layoutKey(this.c.m.me().pub), { presets: this.presets });
    }
    presetSheet() {
      const items = this.presets.length
        ? this.presets.map((p, i) => ["use-" + i, p.name])
        : [["sheet-x", "No saved layouts yet"]];
      sheet(this.root, items);
    }
    usePreset(i) {
      const p = this.presets[i];
      if (!p || !p.tiles) return;
      this.mode = "canvas";
      this.custom = { tiles: p.tiles };
      this.paint();
    }
    shareLayout() {
      const c = this.c;
      if (!c.isHost()) return;
      const tiles = (this.custom && this.custom.tiles) || this.lastNorm;
      if (!tiles) return;
      const j = { t: "layout", tiles };
      let n = 0;
      for (const p of c.linked()) if (p.link && p.link.ctl(j)) n++;
      const ui = window.LT && LT.ui;
      if (ui && ui.alert) ui.alert(n ? "Layout sent. Each person chooses whether to use it." : "Nobody is connected yet.");
    }
    offerLayout(j) {
      const tiles = j && j.tiles;
      if (!tiles || typeof tiles !== "object") return;
      const ui = window.LT && LT.ui;
      const go = () => { this.mode = "canvas"; this.custom = { tiles }; this.paint(); };
      if (ui && ui.confirm) ui.confirm("Apply this layout on your screen? It changes only what you see.").then((ok) => { if (ok) go(); });
    }
    /** Everyone in the call, best-ranked first; tap to pin. */
    people() {
      const c = this.c;
      const old = this.root.querySelector(".lt-sheet");
      if (old) { old.remove(); return; }
      const list = c.ranked(c.on());
      const now = Date.now();
      const rows = list.slice(0, 300).map((p) => `<button type="button" data-a="pin" data-pub="${p.who.pub}">${esc(label(p.who))}<small>${
        p.share ? "Sharing" : c.talking(p, now) ? "Speaking" : !p.mic ? "Muted" : p.link ? "" : "Listening"}</small>${c.pins.includes(p.who.pub) ? "<i>Pinned</i>" : ""}</button>`).join("");
      const el = document.createElement("div");
      el.className = "lt-sheet";
      el.innerHTML = `<div><div class="ppl"><b>${list.length + 1} people · tap to pin</b>${rows}${list.length > 300 ? `<p>and ${list.length - 300} more</p>` : ""}</div><button type="button" class="alt" data-a="sheet-x">Done</button></div>`;
      el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("button")) el.remove(); });
      this.root.appendChild(el);
    }
    close(why) {
      clearInterval(this.tick);
      document.removeEventListener("visibilitychange", this.onVis);
      if (this.onDocMove) document.removeEventListener("pointermove", this.onDocMove);
      if (this.onDocUp) { document.removeEventListener("pointerup", this.onDocUp); document.removeEventListener("pointercancel", this.onDocUp); }
      if (this.ro) this.ro.disconnect();
      for (const t of this.tiles.values()) { try { t.v.srcObject = null; } catch {} if (t.au) { try { t.au.srcObject = null; } catch {} } }
      const ui = window.LT && LT.ui;
      if (why && ui && ui.alert && why !== "Call ended") ui.alert(why);
      this.root.remove();
    }
  }

  // ---- LIVE -----------------------------------------------------------------------------------
  class Live {
    constructor(m, o) {
      this.m = m; this.kind = "live"; this.id = o.id || rid(); this.role = o.role;
      this.host = o.host; this.title = str(o.title, 120); this.path = o.path || null; this.app = str(o.app, 40) || "EUS";
      this.links = new Map();
      this.parent = null; this.kids = new Map(); this.seats = new Map(); this.stageLink = null; this.guest = null;
      this.chat = []; this.seen = new Set(); this.viewers = 0; this.heartsOut = 0; this.raised = new Map();
      this.local = null; this.mic = true; this.cam = true; this.facing = "user";
      this.cap = m.relayCap(); this.ended = false; this.on = false; this.hops = 0; this.t0 = 0; this.stage = [];
      this.reportT = setInterval(() => this.report(), REPORT_MS);
      this.heartT = setInterval(() => this.flushHearts(), HEART_MS);
    }
    get owner() { return this.role === "owner"; }
    snap() {
      return { room: this.id, kind: "live", role: this.role, title: this.title, host: this.host, path: this.path,
        on: this.on, viewers: this.viewers, seats: this.stage, since: this.t0 };
    }
    // ---- owner
    async preview() {
      this.local = await capture(true, this.facing);
      this.mixer = new Mixer();
      const back = this.mixer.minusTrack("me");
      if (back) {
        this.monitor = document.createElement("audio");
        this.monitor.autoplay = true;
        attach(this.monitor, new MediaStream([back]), false);
      }
      this.remix();
    }
    remix() {
      if (!this.mixer) return;
      const me = this.m.me();
      if (this.guest && this.guest.link) {
        this.mixer.setVideo([], this.guest.link.stream);
        this.mixer.setAudio([{ key: "me", stream: this.local }, { key: "guest", stream: this.guest.link.stream }]);
      } else {
        const tiles = this.share && !this.cam ? [] : [{ key: "me", stream: this.local, name: label(me) }];
        const srcs = [{ key: "me", stream: this.local }];
        if (this.share && track(this.share.stream, "audio")) srcs.push({ key: "share", stream: this.share.stream });
        for (const s of this.seats.values()) {
          if (!s.link) continue;
          tiles.push({ key: s.who.pub, stream: s.link.stream, name: label(s.who) });
          srcs.push({ key: s.who.pub, stream: s.link.stream });
        }
        this.mixer.setVideo(tiles, null);
        this.mixer.setAudio(srcs);
        for (const s of this.seats.values()) if (s.link) s.link.send(this.mixer.minusTrack(s.who.pub), this.mixer.out.v);
      }
      this.stage = [me, ...[...this.seats.values()].map((s) => s.who)];
      this.down({ t: "stage", seats: this.stage, merged: this.guest ? { title: this.guest.title, host: this.guest.host } : null });
      this.ui && this.ui.paint();
    }
    setShare(sh) {
      if (this.share && this.share !== sh) this.share.stop();
      // Merged into another stage, my viewers see theirs — nothing of mine to share into.
      const ok = this.owner && !this.guest;
      this.share = ok ? sh || null : null;
      if (sh && !ok) sh.stop();
      if (this.m.holdScreen) this.m.holdScreen(this, !!this.share);
      if (!this.mixer) return;
      this.mixer.setShare(this.share);
      for (const l of this.kids.values()) { l.bps = this.share ? SHARE_BPS : LIVE_BPS; l.cap(); }
      this.remix();
    }
    async goLive(title) {
      this.title = str(title, 120) || this.title || "LIVE";
      this.on = true; this.t0 = Date.now();
      this.mixer.resume();
      this.ui && this.ui.paint();
      this.m.emit(this);
      try {
        const shot = await this.mixer.thumb().catch(() => null);
        const media = shot && shot.bytes ? [{ mime: "image/jpeg", bytes: shot.bytes, thumb: shot.thumb, w: 270, h: 480, name: "live.jpg" }] : [];
        const card = await this.m.k.call("topic.post", { kind: "live", subject: LIVE_SUBJECT, text: this.title, media, live: { room: this.id, title: this.title, at: this.t0 } });
        this.path = card && card.path ? card.path : null;
      } catch (e) { console.warn("live card", e); }
      this.m.emit(this);
    }
    // ---- viewer
    async join(to) {
      this.pending = to || this.host;
      this.m.signal(this.pending, { t: "av.join", room: this.id, as: "tree" });
      clearTimeout(this.joinT);
      this.joinT = setTimeout(() => { if (!this.parent && !this.ended) this.ui && this.ui.gone("This LIVE is not reachable right now."); }, 12000);
    }
    out() {
      if (this.mixer) return this.mixer.out;
      const src = this.stageLink ? null : this.parent;
      return src ? { a: track(src.stream, "audio"), v: track(src.stream, "video") } : { a: null, v: null };
    }
    viewStream() {
      if (this.owner) return null;
      if (this.stageLink) return this.stageLink.stream;
      return this.parent ? this.parent.stream : null;
    }
    async accept(from) {
      const l = new Link(this, from, { offer: true, dir: "sendonly", ctl: true, as: "tree", bps: this.share ? SHARE_BPS : LIVE_BPS });
      this.links.set(l.id, l);
      this.kids.set(l.id, l);
      const o = this.out();
      await l.send(o.a, o.v);
      await l.offer();
    }
    onJoin(from, h) {
      if (this.ended || (this.owner && !this.on)) return this.m.signal(from, { t: "av.gone", room: this.id });
      if (this.stageLink && !this.owner) return this.m.signal(from, { t: "av.hop", room: this.id, to: this.host, n: (h.n | 0) + 1 });
      const free = this.cap - this.kids.size;
      if (free > 0) return this.accept(from).catch((e) => console.warn("live accept", e));
      let best = null;
      for (const l of this.kids.values()) if (l.up && l.sub.free > 0 && (!best || l.sub.free > best.sub.free)) best = l;
      if (best && best.peer.pub !== from.pub) return this.m.signal(from, { t: "av.hop", room: this.id, to: best.peer, n: (h.n | 0) + 1 });
      if (this.owner && this.kids.size < this.cap * 2) return this.accept(from).catch(() => {});
      this.m.signal(from, this.owner ? { t: "av.full", room: this.id } : { t: "av.hop", room: this.id, to: this.host, n: (h.n | 0) + 1 });
    }
    async onSignal(op, from, h) {
      if (op === "join") return this.onJoin(from, h);
      if (op === "hop") {
        const to = whoOf(h.to);
        if (this.parent || this.stageLink) return;
        if (!to || ++this.hops > HOPS_MAX) return this.ui && this.ui.gone("This LIVE is full right now.");
        return this.join(to);
      }
      if (op === "full" || op === "gone") { if (!this.parent && !this.stageLink) this.ui && this.ui.gone(op === "full" ? "This LIVE is full right now." : "This LIVE has ended."); return; }
      if (op === "sdp") {
        const sdp = obj(h.sdp);
        let l = this.links.get(h.link);
        if (!l && sdp.type === "offer") {
          if (h.as === "tree") {
            if (!this.pending || this.pending.pub !== from.pub || this.stageLink || this.owner) return;
            l = new Link(this, from, { id: str(h.link, 40), offer: false, dir: "recvonly", as: "tree" });
            if (this.parent) this.parent.close();
            this.parent = l; this.pending = null; this.hops = 0;
            clearTimeout(this.joinT);
          } else if (h.as === "seat") {
            const expect = this.seatOffer;
            if (!expect || expect.pub !== from.pub) return;
            l = new Link(this, from, { id: str(h.link, 40), rid: str(h.room, 40), offer: false, dir: "sendrecv", as: "seat", bps: CALL_BPS });
            this.seatOffer = null;
            if (this.owner) { if (this.share) this.setShare(null); this.guest = { link: l, host: from, title: expect.title, room: h.room }; }
            else { if (this.stageLink) this.stageLink.close(); this.stageLink = l; }
          } else return;
          this.links.set(l.id, l);
        }
        if (!l) return;
        const tracks = sdp.type === "offer" && l.as === "seat" ? { a: track(this.local, "audio"), v: track(this.local, "video") } : null;
        await l.onSdp(sdp, tracks).catch((e) => console.warn("live sdp", e));
        return;
      }
      if (op === "ice") { const l = this.links.get(h.link); if (l) l.onIce(h.c); return; }
      if (op === "sit") return this.onSit(from, h);
      if (op === "seat") return this.onSeatInvite(from, h);
      if (op === "unsit") {
        const s = this.seats.get(from.pub);
        if (s) { this.dropSeat(s); return; }
        if (this.stageLink && from.pub === this.host.pub) this.leaveStage("The host ended your seat.");
        return;
      }
    }
    // stage (owner side)
    onSit(from, h) {
      if (!this.owner || !this.on) return;
      const invited = this.invited && this.invited.get(from.pub);
      if (!invited) return;
      this.invited.delete(from.pub);
      if (this.seats.size >= stageMax() - 1) return this.m.signal(from, { t: "av.full", room: this.id });
      const l = new Link(this, from, { offer: true, dir: "sendrecv", ctl: true, as: "seat", bps: CALL_BPS });
      this.links.set(l.id, l);
      this.seats.set(from.pub, { who: from, link: l, merge: str(h.merge, 40) });
      l.send(this.mixer.minusTrack(from.pub), this.mixer.out.v).then(() => l.offer()).catch((e) => console.warn("seat offer", e));
      this.sys((h.merge ? "LIVE merged with " : "") + label(from) + (h.merge ? "" : " joined the stage"));
    }
    invite(who, merge) {
      if (!this.owner || !this.on) return;
      if (this.seats.size >= stageMax() - 1) return LT.ui && LT.ui.alert("The stage is full (" + stageMax() + ") — this device can't mix more.");
      (this.invited || (this.invited = new Map())).set(who.pub, Date.now());
      this.raised.delete(who.pub);
      this.m.signal(who, { t: "av.seat", room: this.id, title: this.title, merge: !!merge });
      this.ui && this.ui.paint();
    }
    dropSeat(s) {
      this.seats.delete(s.who.pub);
      if (s.link) { this.links.delete(s.link.id); s.link.close(); }
      this.mixer && this.mixer.dropMinus(s.who.pub);
      this.m.signal(s.who, { t: "av.unsit", room: this.id });
      this.remix();
    }
    // stage (seat side): a viewer, or the owner of another LIVE merging in
    async onSeatInvite(from, h) {
      if (this.owner && !h.merge) return;
      if (!this.owner && from.pub !== this.host.pub) return;
      const ui = window.LT && LT.ui;
      const ask = this.owner
        ? label(from) + " invites your LIVE to merge into theirs. Your viewers will see the shared stage."
        : label(from) + " invites you onto the stage. Your camera and microphone go live to everyone watching.";
      const ok = ui && ui.confirm ? await ui.confirm(ask) : false;
      if (!ok || this.ended) return;
      if (!this.owner) {
        try { this.local = this.local || await capture(true, this.facing); }
        catch (e) { if (ui) ui.alert(String(e.message || e)); return; }
        for (const l of this.kids.values()) { l.ctl({ t: "move" }); l.close(); }
        this.kids.clear();
        if (this.parent) { this.parent.close(); this.parent = null; }
      }
      this.seatOffer = { pub: from.pub, title: str(h.title, 120) };
      this.m.signal(from, { t: "av.sit", room: h.room, merge: this.owner ? this.id : "" });
      this.ui && this.ui.paint();
    }
    leaveStage(why) {
      if (this.owner && this.guest) {
        const g = this.guest;
        this.guest = null;
        this.links.delete(g.link.id); g.link.close();
        this.m.signal(g.host, { t: "av.unsit", room: g.room });
        this.remix();
        if (why) this.sys(why);
        return;
      }
      if (!this.stageLink) return;
      const l = this.stageLink;
      this.stageLink = null;
      this.links.delete(l.id); l.close();
      this.m.signal(this.host, { t: "av.unsit", room: this.id });
      stopStream(this.local); this.local = null;
      if (why) this.sys(why);
      this.join(this.host);
      this.ui && this.ui.paint();
    }
    // ---- tree traffic
    onTrack(l) {
      if (l === this.parent) for (const k of this.kids.values()) { const o = this.out(); k.send(o.a, o.v); }
      if (this.owner && (this.seats.has(l.peer.pub) || (this.guest && this.guest.link === l))) this.remix();
      this.ui && this.ui.paint();
    }
    onUp(l) {
      if (l === this.parent || l === this.stageLink) this.ui && this.ui.paint();
      if (this.owner && this.guest && this.guest.link === l) { this.remix(); this.sys("Merged with " + label(this.guest.host)); }
    }
    onDown(l) {
      this.links.delete(l.id);
      if (this.kids.delete(l.id)) return;
      if (l === this.parent) {
        this.parent = null;
        if (!this.ended) this.join(this.host);
        return;
      }
      if (l === this.stageLink) { this.stageLink = null; if (!this.ended) { this.sys("Stage connection lost"); this.join(this.host); } return; }
      if (this.guest && this.guest.link === l) { this.guest = null; this.remix(); this.sys("Merge ended"); return; }
      for (const s of this.seats.values()) if (s.link === l) { this.seats.delete(s.who.pub); this.remix(); this.sys(label(s.who) + " left the stage"); }
    }
    onCtlOpen(l) { if (this.kids.has(l.id)) { l.ctl({ t: "stage", seats: this.stage, title: this.title }); l.ctl({ t: "n", v: this.viewers }); for (const c of this.chat.slice(-12)) l.ctl(c); } }
    down(j) { for (const l of this.kids.values()) l.ctl(j); for (const s of this.seats.values()) if (s.link) s.link.ctl(j); }
    up(j) {
      if (this.owner) return this.onUp2(j, null);
      const l = this.stageLink || this.parent;
      if (l) l.ctl(j);
    }
    onCtl(l, j) {
      const fromBelow = this.kids.has(l.id) || [...this.seats.values()].some((s) => s.link === l);
      if (fromBelow) {
        if (j.t === "sub") { l.sub = { free: Math.max(0, j.free | 0), n: Math.max(0, j.n | 0) }; return; }
        if ((j.t === "chat" || j.t === "raise" || j.t === "heart") && !j.hop) {
          const nm = str(obj(j.by).name, 60) || NAMES.get(l.peer.pub);
          j.by = nm ? { pub: l.peer.pub, tid: l.peer.tid, name: nm } : { pub: l.peer.pub, tid: l.peer.tid };
          j.hop = 1;
        }
        if (this.owner) return this.onUp2(j, l);
        if (j.t === "chat" || j.t === "raise" || j.t === "heart") this.up(j);
        return;
      }
      if (l !== this.parent && l !== this.stageLink && !(this.guest && this.guest.link === l)) return;
      if (this.guest && this.guest.link === l) return;
      if (j.t === "chat") this.addChat(j);
      else if (j.t === "hearts") this.ui && this.ui.hearts(Math.min(8, j.n | 0));
      else if (j.t === "n") { this.viewers = j.v | 0; this.ui && this.ui.paintTop(); }
      else if (j.t === "stage") { this.stage = (Array.isArray(j.seats) ? j.seats : []).map(whoOf).filter(Boolean); if (j.title) this.title = str(j.title, 120); this.ui && this.ui.paintTop(); }
      else if (j.t === "end") { this.down(j); this.ui && this.ui.gone("This LIVE has ended."); this.keepUi = true; this.close(); return; }
      else if (j.t === "move") { if (this.parent === l) { this.parent.close(); this.parent = null; this.join(this.host); } return; }
      if (j.t !== "move") for (const k of this.kids.values()) k.ctl(j);
    }
    onUp2(j, l) {
      if (j.t === "chat") {
        const c = { t: "chat", id: str(j.id, 24) || rid(), by: whoOf(j.by) || this.m.me(), text: str(j.text, 300), ts: Date.now() };
        if (!c.text) return;
        this.addChat(c);
        this.down(c);
      } else if (j.t === "heart") {
        const n = Math.max(1, Math.min(50, j.n | 0));
        this.heartsOut += n;
        this.ui && this.ui.hearts(Math.min(8, n));
      } else if (j.t === "raise") {
        const w = whoOf(j.by);
        if (w && !this.seats.has(w.pub)) { this.raised.set(w.pub, w); this.ui && this.ui.paint(); }
      }
    }
    addChat(c) {
      if (!c || !c.id || this.seen.has(c.id)) return;
      this.seen.add(c.id);
      this.chat.push(c);
      if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
      this.ui && this.ui.paintChat();
    }
    sys(text) { const c = { t: "chat", id: rid(), sys: true, text: str(text, 200), ts: Date.now() }; this.addChat(c); if (this.owner) this.down(c); }
    say(text) {
      const t = str(text, 300);
      if (!t) return;
      const c = { t: "chat", id: rid(), by: this.m.me(), text: t, ts: Date.now(), hop: this.owner ? 1 : 0 };
      this.addChat(c);
      if (this.owner) this.down(c); else this.up(c);
    }
    heart() { this.myHearts = (this.myHearts || 0) + 1; this.ui && this.ui.hearts(1); }
    raise() { this.up({ t: "raise", hop: 0, by: this.m.me() }); this.raisedMine = true; this.ui && this.ui.paint(); }
    flushHearts() {
      if (this.myHearts) { const n = this.myHearts; this.myHearts = 0; if (!this.owner) this.up({ t: "heart", n, hop: 0 }); }
      if (this.owner && this.heartsOut) { const n = this.heartsOut; this.heartsOut = 0; this.down({ t: "hearts", n }); }
    }
    report() {
      if (this.owner) {
        let n = 0;
        for (const l of this.kids.values()) n += l.sub.n || 1;
        this.viewers = n;
        this.down({ t: "n", v: n });
        this.ui && this.ui.paintTop();
        return;
      }
      if (!this.parent) return;
      let free = Math.max(0, this.cap - this.kids.size), n = 1;
      for (const l of this.kids.values()) { free += l.sub.free; n += l.sub.n || 1; }
      this.parent.ctl({ t: "sub", free, n });
    }
    // ---- controls
    toggleMic() { this.mic = !this.mic; for (const t of (this.local ? this.local.getAudioTracks() : [])) t.enabled = this.mic; this.ui && this.ui.paint(); }
    toggleCam() {
      this.cam = !this.cam;
      for (const t of (this.local ? this.local.getVideoTracks() : [])) t.enabled = this.cam;
      if (this.share) this.remix(); else this.ui && this.ui.paint();
    }
    async flip() {
      const old = track(this.local, "video");
      if (!old) return;
      this.facing = this.facing === "user" ? "environment" : "user";
      const v = await camTrack(this.facing).catch(() => null);
      if (!v) return;
      this.local.removeTrack(old); try { old.stop(); } catch {}
      this.local.addTrack(v);
      if (this.mixer) { this.mixer.tiles = this.mixer.tiles.filter((t) => t.key !== "me"); this.remix(); }
      if (this.stageLink) this.stageLink.send(track(this.local, "audio"), v);
      if (this.guest) this.guest.link.send(track(this.local, "audio"), v);
      this.ui && this.ui.paint(true);
    }
    async close() {
      if (this.ended) return;
      this.ended = true;
      clearInterval(this.reportT); clearInterval(this.heartT); clearTimeout(this.joinT);
      if (this.owner && this.on) this.down({ t: "end" });
      if (this.stageLink) this.m.signal(this.host, { t: "av.unsit", room: this.id });
      if (this.guest) this.m.signal(this.guest.host, { t: "av.unsit", room: this.guest.room });
      for (const s of this.seats.values()) this.m.signal(s.who, { t: "av.unsit", room: this.id });
      setTimeout(() => { for (const l of this.links.values()) l.close(); this.links.clear(); }, 300);
      if (this.monitor) { try { this.monitor.srcObject = null; } catch {} this.monitor = null; }
      if (this.mixer) this.mixer.stop();
      if (this.share) { this.share.stop(); this.share = null; }
      stopStream(this.local); this.local = null;
      const path = this.owner ? this.path : null;
      this.m.done(this);
      this.ui = null;
      if (path) await this.m.endCard(path).catch(() => {});
    }
  }

  class LiveUI {
    constructor(m, feed, index) {
      ensureStyle();
      this.m = m; this.feed = feed || []; this.index = index | 0; this.live = null;
      const root = this.root = document.createElement("div");
      root.className = "lt-live";
      root.innerHTML = `
        <video class="lt-live-v" playsinline autoplay></video>
        <div class="lt-live-shade"></div>
        <div class="lt-live-top"></div>
        <div class="lt-live-hearts"></div>
        <div class="lt-live-chat"></div>
        <div class="lt-live-rail"></div>
        <div class="lt-live-bar"><input type="text" maxlength="300" enterkeyhint="send" placeholder="Say something…">${btn("send", "send", "Send")}</div>`;
      document.body.appendChild(root);
      this.v = root.querySelector(".lt-live-v");
      this.input = root.querySelector("input");
      this.input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); this.send(); } });
      root.addEventListener("click", (e) => this.onClick(e));
      this.v.addEventListener("resize", () => this.v.classList.toggle("wide", this.v.videoWidth > this.v.videoHeight));
      this.focusOrder = [];
      this.focusSaved = {};
      kvGet(m.k, liveFocusKey(m.me().pub)).then((doc) => { if (doc && typeof doc === "object") this.focusSaved = doc; this.paintFocus(); });
      let lastTap = 0;
      this.v.addEventListener("pointerup", () => { const t = Date.now(); if (t - lastTap < 320 && this.live && !this.mini) this.live.heart(); lastTap = t; });
      let y0 = null;
      root.addEventListener("pointerdown", (e) => { y0 = this.mini || e.target.closest("button,input,.lt-live-card,.lt-sheet,.lt-live-rail") ? null : e.clientY; });
      root.addEventListener("pointerup", (e) => {
        if (y0 == null) return;
        const dy = e.clientY - y0; y0 = null;
        if (Math.abs(dy) > 90 && this.feed.length > 1 && this.live && !this.live.owner && !this.live.stageLink) this.swipe(dy < 0 ? 1 : -1);
      });
    }
    bindLive(l) {
      this.live = l;
      l.ui = this;
      this.root.querySelector(".lt-live-chat").innerHTML = "";
      const card = this.root.querySelector(".lt-live-card");
      if (card) card.remove();
      this.paint(true);
    }
    swipe(dir) {
      const n = this.feed.length;
      this.index = (this.index + dir + n) % n;
      this.m.watchAt(this, this.index);
      this.hint("");
    }
    hint(t) {
      let h = this.root.querySelector(".lt-live-hint");
      if (!t) { if (h) h.remove(); return; }
      if (!h) { h = document.createElement("div"); h.className = "lt-live-hint"; this.root.appendChild(h); }
      h.textContent = t;
      clearTimeout(this.hintT);
      this.hintT = setTimeout(() => { if (h) h.style.opacity = "0"; }, 2600);
    }
    send() { const t = this.input.value; this.input.value = ""; if (this.live) this.live.say(t); }
    get mini() { return this.root.classList.contains("min"); }
    minimize(on) { this.root.classList.toggle("min", !!on); if (on && document.activeElement === this.input) this.input.blur(); }
    more() {
      const l = this.live;
      const items = [];
      if (!(l.owner && !l.on)) items.push(["min", "Minimize"]);
      if (l.owner && !l.guest) items.push(...shareItems(!!l.share));
      items.push(["x", l.owner ? (l.on ? "End LIVE" : "Discard") : "Leave", "red"]);
      sheet(this.root, items);
    }
    async onClick(e) {
      if (this.mini) { this.minimize(false); return; }
      const b = e.target.closest("[data-a]");
      if (!b || !this.live) return;
      const l = this.live, a = b.dataset.a;
      if (a === "more") return this.more();
      if (a === "min") return this.minimize(true);
      if (a.startsWith("share-")) return shareTo(l, a.slice(6));
      if (a === "x") {
        if (l.owner && l.on && LT.ui && LT.ui.confirm && !(await LT.ui.confirm("End your LIVE for everyone?"))) return;
        return this.m.leave();
      }
      if (a === "send") return this.send();
      if (a === "heart") return l.heart();
      if (a === "raise") return l.stageLink ? l.leaveStage("You left the stage") : l.raise();
      if (a === "mic") return l.toggleMic();
      if (a === "cam") return l.toggleCam();
      if (a === "flip") return l.flip();
      if (a === "go") { const t = this.root.querySelector(".lt-live-card input"); this.root.querySelector(".lt-live-card").remove(); return l.goLive(t ? t.value : ""); }
      if (a === "next") return this.swipe(1);
      if (a === "req") return this.requests();
      if (a === "merge") return this.merge();
      if (a === "unmerge") return l.leaveStage("Merge ended");
      if (a === "seat-ok") { const w = l.raised.get(b.dataset.pub); if (w) l.invite(w); return this.requests(); }
      if (a === "seat-no") { l.raised.delete(b.dataset.pub); return this.requests(); }
      if (a === "seat-drop") { const s = l.seats.get(b.dataset.pub); if (s) l.dropSeat(s); return this.requests(); }
      if (a === "merge-to") {
        const it = this.m.feed.find((x) => x.host && x.host.pub === b.dataset.pub);
        if (it) { l.invite(it.host, true); l.sys("Merge invite sent to " + label(it.host)); }
        const c = this.root.querySelector(".lt-live-card"); if (c) c.remove();
        return;
      }
      if (a === "close-card") { const c = this.root.querySelector(".lt-live-card"); if (c) c.remove(); }
    }
    card(html) {
      const old = this.root.querySelector(".lt-live-card");
      if (old) old.remove();
      this.root.insertAdjacentHTML("beforeend", `<div class="lt-live-card">${html}</div>`);
    }
    requests() {
      const l = this.live;
      const rows = [...l.raised.values()].map((w) => `<div class="row"><div>✋ ${esc(label(w))}</div><button type="button" data-a="seat-no" data-pub="${w.pub}">Decline</button><button type="button" class="ok" data-a="seat-ok" data-pub="${w.pub}">Invite</button></div>`).join("");
      const seats = [...l.seats.values()].map((s) => `<div class="row"><div>🎙 ${esc(label(s.who))}${s.merge ? " · LIVE" : ""}</div><button type="button" data-a="seat-drop" data-pub="${s.who.pub}">Remove</button></div>`).join("");
      this.card(`<h3>Stage</h3><p>${l.seats.size + 1} / ${stageMax()} on stage. Viewers who tap ✋ show up here.</p>${seats}${rows || '<p style="margin:10px 0 0">No requests yet.</p>'}<button type="button" class="alt" data-a="close-card">Done</button>`);
    }
    merge() {
      const l = this.live;
      const me = this.m.me().pub;
      const other = this.m.feed.filter((x) => x.host && x.host.pub !== me && x.room !== l.id);
      const rows = other.map((x) => `<div class="row"><div>🔴 ${esc(x.title || "LIVE")} · ${esc(label(x.host))}</div><button type="button" class="ok" data-a="merge-to" data-pub="${x.host.pub}">Invite</button></div>`).join("");
      this.card(`<h3>Merge LIVEs</h3><p>Invite another LIVE onto your stage. Both audiences see the same split screen; each keeps its own chat.</p>${rows || '<p style="margin:10px 0 0">No other LIVE is on right now.</p>'}<button type="button" class="alt" data-a="close-card">Cancel</button>`);
    }
    paintFocus() {
      const l = this.live;
      let bar = this.root.querySelector(".lt-live-focus");
      if (!l || l.owner || !l.stage || l.stage.length < 2) { if (bar) bar.remove(); return; }
      const ids = l.stage.map((w) => w.pub);
      const saved = this.focusOrder.length ? this.focusOrder : (this.focusSaved && this.focusSaved[l.id]);
      const order = Layout.stageOrder(ids, saved);
      this.focusOrder = order;
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "lt-live-focus";
        bar.addEventListener("pointerdown", (e) => this.focusDown(e));
        bar.addEventListener("pointermove", (e) => this.focusMove(e));
        bar.addEventListener("pointerup", () => { this.focusDrag = null; });
        bar.addEventListener("pointercancel", () => { this.focusDrag = null; });
        this.root.appendChild(bar);
      }
      const html = order.map((pub, i) => {
        const w = l.stage.find((x) => x.pub === pub);
        return `<button type="button" data-i="${i}" class="${i === 0 ? "main" : ""}">${i === 0 ? "Main · " : ""}${esc(label(w || pub))}</button>`;
      }).join("");
      if (bar.dataset.html !== html) { bar.dataset.html = html; bar.innerHTML = html; }
    }
    focusDown(e) {
      const b = e.target.closest("button");
      if (!b) return;
      this.focusDrag = { i: b.dataset.i | 0 };
      e.stopPropagation();
    }
    focusMove(e) {
      if (!this.focusDrag || !this.live) return;
      const bar = this.root.querySelector(".lt-live-focus");
      if (!bar) return;
      const hit = [...bar.querySelectorAll("button")].find((b) => {
        const r = b.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right;
      });
      if (!hit) return;
      const j = hit.dataset.i | 0;
      if (j === this.focusDrag.i) return;
      const order = this.focusOrder.slice();
      const [item] = order.splice(this.focusDrag.i, 1);
      order.splice(j, 0, item);
      this.focusOrder = order;
      this.focusDrag.i = j;
      this.focusSaved = this.focusSaved || {};
      this.focusSaved[this.live.id] = order.slice();
      kvSet(this.m.k, liveFocusKey(this.m.me().pub), this.focusSaved);
      this.paintFocus();
      this.paintTop();
    }
    paintTop() {
      const l = this.live;
      if (!l) return;
      const ids = (l.stage || []).map((w) => w.pub);
      const saved = !l.owner && ids.length > 1 ? (this.focusOrder.length ? this.focusOrder : (this.focusSaved && this.focusSaved[l.id])) : null;
      const order = saved ? Layout.stageOrder(ids, saved) : ids;
      const main = (order[0] && l.stage.find((w) => w.pub === order[0])) || (l.owner ? this.m.me() : l.host);
      const others = order.slice(1).map((pub) => l.stage.find((w) => w.pub === pub)).filter(Boolean);
      this.root.querySelector(".lt-live-top").innerHTML = `
        <div class="lt-live-host"><span>${esc(initials(label(main)))}</span><div><b>${esc(label(main))}</b><small>${esc(l.title || "LIVE")}${others.length ? " · with " + esc(others.map(label).join(", ")) : ""}</small></div></div>
        ${l.on || !l.owner ? '<span class="lt-live-tag">LIVE</span>' : ""}
        <span class="lt-live-n">👁 ${l.viewers}</span><span class="sp"></span>${btn("more", "more", "More")}`;
    }
    paintChat() {
      const l = this.live;
      if (!l) return;
      this.root.querySelector(".lt-live-chat").innerHTML = l.chat.slice(-10).map((c) =>
        c.sys ? `<p class="sys">${esc(c.text)}</p>` : `<p><b>${esc(label(c.by))}</b>${esc(c.text)}</p>`).join("");
    }
    hearts(n) {
      const box = this.root.querySelector(".lt-live-hearts");
      for (let i = 0; i < n; i++) {
        const el = document.createElement("i");
        el.innerHTML = svg("heart");
        el.style.setProperty("--dx", Math.round((Math.random() - 0.5) * 60) + "px");
        el.style.animationDelay = i * 90 + "ms";
        box.appendChild(el);
        setTimeout(() => el.remove(), 2000 + i * 90);
      }
    }
    paint(reattach) {
      const l = this.live;
      if (!l) return;
      this.paintTop();
      this.paintChat();
      this.paintFocus();
      if (l.owner) {
        if (this.v.parentNode) this.v.replaceWith(l.mixer.cv);
        l.mixer.cv.className = "lt-live-v" + (l.share ? " wide" : "");
      } else {
        if (!this.v.parentNode) { const cv = this.root.querySelector("canvas.lt-live-v"); if (cv) cv.replaceWith(this.v); }
        const s = l.viewStream();
        if (reattach) this.v.srcObject = null;
        if (s) attach(this.v, s, false).then((r) => { if (r === "blocked") this.hint("Tap to hear"); });
      }
      let pip = this.root.querySelector(".lt-live-pip");
      if (l.stageLink && l.local) {
        if (!pip) { pip = document.createElement("video"); pip.className = "lt-live-pip"; this.root.appendChild(pip); }
        attach(pip, l.local, true);
      } else if (pip) pip.remove();
      const stageMe = l.owner || !!l.stageLink;
      const reqN = l.raised.size;
      let rail = "";
      if (stageMe) {
        rail += btn("mic", l.mic ? "mic" : "micOff", l.mic ? "Mute" : "Unmute", l.mic ? "" : "on");
        rail += btn("cam", l.cam ? "cam" : "camOff", l.cam ? "Camera" : "Off", l.cam ? "" : "on");
        rail += btn("flip", "flip", "Flip");
      }
      if (l.owner && l.on) {
        rail += btn("req", "hand", "Stage").replace("</em>", "</em>" + (reqN ? `<i class="badge">${reqN}</i>` : ""));
        rail += l.guest ? btn("unmerge", "merge", "Unmerge", "on") : btn("merge", "merge", "Merge");
      }
      if (!l.owner) rail += btn("raise", "hand", l.stageLink ? "Leave stage" : l.raisedMine ? "Requested" : "Join", l.stageLink || l.raisedMine ? "on" : "");
      rail += btn("heart", "heart", "Like");
      this.root.querySelector(".lt-live-rail").innerHTML = rail;
      if (l.owner && !l.on && !this.root.querySelector(".lt-live-card")) {
        this.card(`<h3>Go LIVE</h3><p>Everyone you reach — friends first, then theirs — can watch. Viewers relay to each other, so your upload stays small.</p><input type="text" maxlength="120" placeholder="Add a title" value="${esc(l.title)}"><button type="button" class="go" data-a="go">Go LIVE</button>`);
      }
      if (!l.owner && this.feed.length > 1 && !this.swHint) { this.swHint = true; this.hint("Swipe up for the next LIVE"); }
    }
    gone(why) {
      if (!this.live) return;
      this.card(`<h3>${esc(why || "This LIVE has ended.")}</h3><p>${esc(this.live.title || "")}</p>${this.feed.length > 1 ? '<button type="button" class="go" data-a="next">Next LIVE</button>' : ""}<button type="button" class="alt" data-a="x">Close</button>`);
    }
    close() {
      try { this.v.srcObject = null; } catch {}
      this.root.remove();
    }
  }

  // ---- manager --------------------------------------------------------------------------------
  function mount(k) {
    const m = {
      k, cur: null, watching: null, screenHeld: null, invites: new Map(), feed: [], ring: null, nm: "",
      me: () => (m.nm ? { pub: k.id.pubHex, tid: k.id.traceid, name: m.nm } : { pub: k.id.pubHex, tid: k.id.traceid }),
      async myName() {
        if (!k.id || !k.db) return m.nm;
        const j = await Promise.resolve().then(() => k.db.resolveJSON([...PROFILE, k.id.traceid, k.id.pubHex, "social.json"])).catch(() => null);
        m.nm = str(j && j.name, 60) || m.nm;
        if (m.nm) NAMES.set(k.id.pubHex, m.nm);
        return m.nm;
      },
      repaint() {
        const r = m.cur;
        if (!r || r.ended || !r.ui) return;
        if (r.kind === "call") r.ui.paint();
        else if (r.owner) r.remix();
        else { r.ui.paintTop(); r.ui.paintChat(); }
      },
      ice: () => (k.p2p && k.p2p.opts && k.p2p.opts.iceServers) || k.config.iceServers || [],
      relayCap() {
        const phone = !!(window.LT && LT.chrome && LT.chrome.isPhone && LT.chrome.isPhone());
        const c = navigator.connection;
        if (c && (c.saveData || /2g|3g/.test(String(c.effectiveType || "")))) return 1;
        return phone ? 2 : 4;
      },
      // Per-person queue: offer, answer and candidates must land in the order they were made.
      q: new Map(),
      iceWait: new Map(),
      signal(to, h) {
        const w = whoOf(to);
        if (!w) return Promise.resolve(false);
        if (m.nm && !h.nm) h = Object.assign({ nm: m.nm }, h);
        const go = async () => {
          const p = await k.reach(w.pub, w.tid, 6000).catch(() => null);
          return !!(p && p.authed && p.send(h) !== false);
        };
        const next = (m.q.get(w.pub) || Promise.resolve()).then(go, go);
        m.q.set(w.pub, next.catch(() => false));
        return next;
      },
      bufIce(id, c) {
        const now = Date.now();
        for (const [key, v] of m.iceWait) if (now - v.at > 20000) m.iceWait.delete(key);
        const v = m.iceWait.get(id) || { at: now, c: [] };
        if (v.c.length < 40) v.c.push(c);
        m.iceWait.set(id, v);
      },
      emit(r) { try { k.emit("media", r && !r.ended ? r.snap() : { room: r ? r.id : "", kind: r ? r.kind : "", ended: true }); } catch {} },
      done(r) {
        if (m.cur === r) m.cur = null;
        if (m.watching === r) m.watching = null;
        if (m.screenHeld === r) m.screenHeld = null;
        if (r.kind === "live" && r.ui && m.liveUi === r.ui && !m.swapping && !r.keepUi) { r.ui.close(); m.liveUi = null; }
        if (r.kind === "call" && m.watching && !m.watching.ended) muteWatch(m.watching, true);
        m.emit(r);
      },
      async endCard(path) {
        const segs = Array.isArray(path) ? path : String(path).split(/[\n/]/).filter(Boolean);
        const rec = await k.db.claimOf(segs, k.id.pubHex);
        if (!rec || !rec.hash) return;
        const b = await k.blobs.getJSON(rec.hash);
        if (!b || !b.live) return;
        b.live = Object.assign({}, b.live, { end: Date.now() });
        await k.db.writeJSON(segs, b);
      },
      leave() {
        const r = m.cur;
        if (!r) { if (m.liveUi) { m.liveUi.close(); m.liveUi = null; } return; }
        if (r.kind === "call") r.end();
        else { r.close(); if (m.liveUi) { m.liveUi.close(); m.liveUi = null; } }
      },
      watchAt(ui, i) {
        const it = ui.feed[i];
        if (!it) return;
        m.swapping = true;
        if (m.cur && m.cur.kind === "live") m.cur.close();
        m.swapping = false;
        const l = new Live(m, { id: it.room, role: "viewer", host: it.host, title: it.title, path: it.path });
        m.cur = l;
        ui.bindLive(l);
        l.join(it.host);
        m.emit(l);
      },
      busy() { return !!(m.cur && !m.cur.ended && (m.cur.kind === "call" || m.cur.owner || m.cur.stageLink)); },
      show() {
        const r = m.cur;
        const root = r && !r.ended && r.ui && r.ui.root;
        if (root) root.classList.remove("min");
        return !!root;
      },
    };
    let paintT = 0;
    lookup = (w) => {
      if (!w.tid || !k.db) return;
      Promise.resolve().then(() => k.db.resolveJSON([...PROFILE, w.tid, w.pub, "social.json"])).then((j) => {
        if (!j || !j.name) return;
        nameIs(w.pub, j.name);
        clearTimeout(paintT);
        paintT = setTimeout(() => m.repaint(), 50);
      }).catch(() => {});
    };
    m.myName();

    function onRing(from, h) {
      const id = str(h.room, 40);
      if (!ROOM_RE.test(id)) return;
      const appPath = Array.isArray(h.appPath) && h.appPath.length ? h.appPath : ["hub", str(h.app, 40) || "worldtalk"];
      if (window.LT && LT.Gate && typeof LT.Gate.hears === "function" && !LT.Gate.hears(k, appPath, from.pub)) return;
      if (m.cur && m.cur.id === id) return;
      if (m.busy()) return m.signal(from, { t: "av.busy", room: id });
      const peers = (Array.isArray(h.peers) ? h.peers : []).slice(0, RING_PEERS).map(whoOf).filter(Boolean);
      if (!peers.some((p) => p.pub === from.pub)) peers.push(from);
      const inv = { room: id, from, peers, video: !!h.video, title: str(h.title, 80), gid: str(h.gid, 80), app: str(h.app, 40) || "EUS", at: Date.now() };
      m.invites.set(id, inv);
      if (typeof document !== "undefined") showRing(inv);
      try { k.emit("media", { t: "ring", room: id, from, video: inv.video, gid: inv.gid, title: inv.title }); } catch {}
    }
    function showRing(inv) {
      closeRing();
      ensureStyle();
      const el = document.createElement("div");
      el.className = "lt-ring";
      const who = inv.title || label(inv.from);
      el.innerHTML = `<div class="lt-ring-top"><span>${esc(initials(who))}</span><div><b>${esc(who)}</b><small>${esc(inv.app)} · ${inv.video ? "Video call" : "Voice call"}${inv.title ? " · " + esc(label(inv.from)) : ""}</small></div></div>
        <div class="lt-ring-ctl">${btn("no", "end", "Decline", "end")}${inv.video ? btn("voice", "phone", "Voice only", "ok") : ""}${btn("yes", inv.video ? "cam" : "phone", "Accept", "ok")}</div>`;
      document.body.appendChild(el);
      const stopTone = ringtone();
      const t = setTimeout(() => { closeRing(); }, RING_MS);
      m.ring = { el, inv, stop: () => { stopTone(); clearTimeout(t); el.remove(); } };
      el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-a]");
        if (!b) return;
        closeRing();
        if (inv.noted) k.call("notify.mark", ["call-" + inv.room, "read"]).catch(() => {});
        if (b.dataset.a === "no") { for (const w of inv.peers) if (w.pub !== m.me().pub) m.signal(w, { t: "av.decline", room: inv.room }); return; }
        answer(inv, b.dataset.a === "yes" && inv.video).catch((err) => LT.ui && LT.ui.alert(String(err.message || err)));
      });
      // Visible: the ring card is the notice. Hidden: the shell decides (phone banner or inbox).
      if (document.visibilityState !== "visible") {
        inv.noted = true;
        k.call("notify.push", { id: "call-" + inv.room, kind: "call", app: inv.app, title: who, body: (inv.video ? "Video call" : "Voice call") + " · " + inv.app }).catch(() => {});
      }
    }
    function closeRing() { if (m.ring) { m.ring.stop(); m.ring = null; } }
    async function answer(inv, video) {
      if (m.cur) m.leave();
      const c = new Call(m, { id: inv.room, video, title: inv.title, gid: inv.gid, app: inv.app, host: inv.from, peers: inv.peers, state: "ring" });
      const h = c.peers.get(inv.from.pub);
      if (h) h.state = "on";
      m.cur = c;
      try { await c.start(); } catch (e) { m.cur = null; m.signal(inv.from, { t: "av.decline", room: inv.room }); throw e; }
      m.signal(inv.from, { t: "av.join", room: inv.room });
      m.emit(c);
      return c.snap();
    }

    k.frames.on("av", (peer, h) => {
      if (!peer || !peer.authed || !h || typeof h.t !== "string") return;
      const from = { pub: peer.pub, tid: peer.traceid || "" };
      if (h.nm) { nameIs(from.pub, h.nm); from.name = NAMES.get(from.pub); }
      const op = h.t.slice(3);
      if (op === "ring") return onRing(from, h);
      if (op === "cancel") {
        m.invites.delete(String(h.room));
        if (m.ring && m.ring.inv.room === h.room) { closeRing(); if (LT.ui && LT.ui.alert) LT.ui.alert("Missed call from " + label(from)); }
        return;
      }
      const r = m.cur;
      const watch = m.watching && !m.watching.ended ? m.watching : null;
      if (op === "ice") {
        const id = str(h.link, 40);
        for (const room of [r, watch]) {
          if (!room || room.ended || !room.links) continue;
          const l = room.links.get(id);
          if (l && l.peer.pub === from.pub) { l.onIce(h.c); return; }
        }
        if (id) m.bufIce(id, h.c);
        return;
      }
      if (watch && watch.id === h.room) return Promise.resolve(watch.onSignal(op, from, h)).catch((e) => console.warn("av watch", e));
      if (r && !r.ended && r.id === h.room) return Promise.resolve(r.onSignal(op, from, h)).catch((e) => console.warn("av", op, e));
      // A merge invite or a stage reply for my own LIVE arrives under the other room's id.
      if (r && r.kind === "live" && r.owner && (op === "seat" || op === "sdp" || op === "unsit")) {
        if (op === "unsit" && r.guest && r.guest.room === h.room) return r.leaveStage("Merge ended");
        if (op === "seat" || (r.guest && r.guest.room === h.room) || (op === "sdp" && r.seatOffer)) {
          return Promise.resolve(r.onSignal(op, from, h)).catch((e) => console.warn("av merge", op, e));
        }
      }
      if (op === "join") m.signal(from, { t: "av.gone", room: h.room });
    });

    function muteWatch(r, hear) {
      if (!r) return;
      const streams = [];
      if (r.parent && r.parent.stream) streams.push(r.parent.stream);
      try { const s = r.viewStream && r.viewStream(); if (s) streams.push(s); } catch {}
      for (const s of streams) for (const t of s.getAudioTracks()) t.enabled = !!hear;
      if (r.ui && r.ui.v) r.ui.v.muted = !hear;
    }
    m.stageOf = () => {
      const r = m.cur;
      if (r && !r.ended && r.kind === "call") return "call";
      if (r && !r.ended && r.kind === "live" && (r.owner || r.stageLink)) return "live";
      if ((r && !r.ended && r.kind === "live") || (m.watching && !m.watching.ended)) return "watch";
      return "";
    };
    m.holdScreen = (owner, on) => {
      if (!on) { if (m.screenHeld === owner) m.screenHeld = null; return; }
      const prev = m.screenHeld;
      m.screenHeld = owner;
      if (prev && prev !== owner && typeof prev.setShare === "function") prev.setShare(null);
    };
    m.claimStage = async (want) => {
      const d = decideStage(m.stageOf(), want);
      if (d.ask) {
        const q = d.from === "live"
          ? "You're hosting a LIVE. End it and start the call?"
          : want === "live"
            ? "You're in a call. End it and go LIVE?"
            : "You're already in a call. End it and call this person?";
        let ok = false;
        try {
          if (typeof m.ask === "function") ok = !!(await m.ask({ from: d.from, to: want, q }));
          else if (window.LT && LT.ui && LT.ui.confirm) ok = !!(await LT.ui.confirm(q));
        } catch { ok = false; }
        if (!ok) return { ok: false, ask: true, from: d.from, to: want, q };
        m.leave();
        return { ok: true, switched: true, from: d.from, to: want };
      }
      if (d.park && m.cur && m.cur.kind === "live") {
        m.watching = m.cur;
        m.cur = null;
        muteWatch(m.watching, false);
        return { ok: true, park: true };
      }
      if (want === "live" && m.watching && !m.watching.ended) {
        try { m.watching.close(); } catch {}
        m.watching = null;
      }
      return { ok: true, same: !!d.same };
    };
    const by = (o) => nameOf(o && o.by) || "EUS";
    const api = {
      /** { peers:[{pub,tid}], video, title, gid } — ring them; resolves once I am in the call UI. */
      async call(p) {
        const claimed = await m.claimStage("call");
        if (!claimed.ok) throw new Error("stayed on the LIVE");
        const o = obj(p);
        m.myName();
        const peers = (Array.isArray(o.peers) ? o.peers : [o.peer || o]).map((x) => whoIn(x)).filter(Boolean)
          .filter((w, i, a) => w.pub !== m.me().pub && a.findIndex((x) => x.pub === w.pub) === i);
        if (!peers.length) throw new Error("call needs someone to call");
        if (m.busy()) throw new Error("already in a call");
        if (m.cur) m.leave();
        const c = new Call(m, { video: !!o.video, title: o.title, gid: o.gid, app: by(o), host: m.me(), peers });
        m.cur = c;
        try { await c.start(); } catch (e) { m.cur = null; throw e; }
        const all = [m.me(), ...peers].slice(0, RING_PEERS);
        for (const w of peers) {
          const live = k.p2p && k.p2p.byPub && k.p2p.byPub.get(w.pub);
          const open = !!(live && live.authed && (!live.dc || live.dc.readyState === "open"));
          m.signal(w, { t: "av.ring", room: c.id, video: c.video, title: c.title, gid: c.gid, app: c.app, appPath: Array.isArray(o.appPath) ? o.appPath : (Array.isArray(o.by) ? o.by : undefined), peers: all })
            .then((ok) => { if (!ok) { const q = c.peers.get(w.pub); if (q && q.state === "ring") { q.state = "unreachable"; c.changed(); c.checkEnd("Not reachable right now"); } } });
          if (!open && typeof k.wake === "function") k.wake(w.pub, { kind: "call" });
          else setTimeout(() => {
            const q = c.peers.get(w.pub);
            if (q && q.state === "ring" && typeof k.wake === "function") k.wake(w.pub, { kind: "call" });
          }, 3000);
        }
        c.ringT = setTimeout(() => {
          for (const q of c.peers.values()) if (q.state === "ring") { q.state = "missed"; m.signal(q.who, { t: "av.cancel", room: c.id }); }
          c.changed();
          c.checkEnd("No answer");
        }, RING_MS);
        m.emit(c);
        return c.snap();
      },
      /** Join a call I was rung for (late join into an ongoing group call). */
      async join(p) {
        const id = str(obj(p).room || p, 40);
        const inv = m.invites.get(id);
        if (!inv) throw new Error("that call is over");
        closeRing();
        return answer(inv, obj(p).video != null ? !!obj(p).video : inv.video);
      },
      /** Open the Go LIVE preview; resolves { room } at once (event "media" says when on air). */
      async live(p) {
        const claimed = await m.claimStage("live");
        if (!claimed.ok) throw new Error("stayed in the call");
        const o = obj(p);
        if (m.busy()) throw new Error("already in a call or LIVE");
        if (m.cur) m.leave();
        const l = new Live(m, { role: "owner", host: m.me(), title: o.title, app: by(o) });
        m.cur = l;
        try { await l.preview(); } catch (e) { m.cur = null; l.close(); throw e; }
        if (m.liveUi) m.liveUi.close();
        m.liveUi = new LiveUI(m, [], 0);
        m.liveUi.bindLive(l);
        m.emit(l);
        return { room: l.id };
      },
      /** { lives:[{room, host:{pub,tid}, title, path}], index } — the vertical feed. */
      watch(p) {
        const o = obj(p);
        // Hosting and watching are either/or: while I'm on air, "watch" brings my own LIVE back.
        if (m.cur && !m.cur.ended && m.cur.kind === "live" && m.cur.owner) { m.show(); return { room: m.cur.id, hosting: true }; }
        const feed = (Array.isArray(o.lives) ? o.lives : []).map((x) => ({
          room: str(obj(x).room, 40), host: whoIn(obj(x).host), title: str(obj(x).title, 120), path: obj(x).path || null,
        })).filter((x) => ROOM_RE.test(x.room) && x.host && x.host.pub !== m.me().pub).slice(0, 100);
        if (!feed.length) throw new Error("no LIVE to watch");
        if (m.busy()) throw new Error("already in a call or LIVE");
        m.feed = feed.concat(m.feed.filter((x) => !feed.some((y) => y.room === x.room))).slice(0, 100);
        if (m.liveUi) m.liveUi.close();
        m.liveUi = new LiveUI(m, feed, Math.max(0, Math.min(feed.length - 1, o.index | 0)));
        m.watchAt(m.liveUi, m.liveUi.index);
        return { room: feed[m.liveUi.index].room };
      },
      /** Lives the app currently shows — used for merge picks. */
      feed(p) {
        const list = (Array.isArray(obj(p).lives) ? p.lives : []).map((x) => ({
          room: str(obj(x).room, 40), host: whoIn(obj(x).host), title: str(obj(x).title, 120), path: obj(x).path || null,
        })).filter((x) => ROOM_RE.test(x.room) && x.host);
        m.feed = list.slice(0, 100);
        return m.feed.length;
      },
      state: () => (m.cur && !m.cur.ended ? m.cur.snap() : null),
      invites: () => [...m.invites.values()].filter((x) => Date.now() - x.at < 2 * 3600000).map((x) => ({
        room: x.room, from: x.from, video: x.video, title: x.title, gid: x.gid, at: x.at,
      })),
      show() { return m.show(); },
      end() { m.leave(); return true; },
      /** {kind: "screen" | "eus" | "file" | "stop"} — share into my call or LIVE; the OS picker asks. */
      async share(p) {
        const r = m.cur;
        if (!r || r.ended || !(r.kind === "call" || r.owner)) throw new Error("no call or LIVE to share into");
        const kind = str(obj(p).kind || (typeof p === "string" ? p : ""), 10) || "screen";
        if (!["screen", "eus", "file", "stop"].includes(kind)) throw new Error("share kind: screen, eus, file or stop");
        await shareTo(r, kind);
        return { sharing: !!r.share };
      },
      /** Voice call with this person, or the call already open with them. One stage per device. */
      async ensureCall(p) {
        const o = obj(p);
        const peer = whoIn(o.peer || o.to || o);
        if (!peer) throw new Error("needs a person");
        if (m.cur && !m.cur.ended && m.cur.kind === "call" && m.cur.peers && m.cur.peers.has(peer.pub)) return m.cur.snap();
        if (m.stageOf() === "call") {
          const q = "You're already in a call. End it and call this person?";
          let ok = false;
          try {
            if (typeof m.ask === "function") ok = !!(await m.ask({ from: "call", to: "call", q }));
            else if (window.LT && LT.ui && LT.ui.confirm) ok = !!(await LT.ui.confirm(q));
          } catch { ok = false; }
          if (!ok) throw new Error("already in a call");
          m.leave();
        }
        return api.call({ peers: [peer], video: !!o.video, title: o.title, app: o.app });
      },
      /** Put a screen on the current call (or take it off). Does not touch the mic or camera transceivers. */
      async setScreen(p) {
        const r = m.cur;
        if (!r || r.ended || typeof r.setShare !== "function") throw new Error("no call");
        if (p && typeof p === "object" && p.stream && typeof p.stop === "function") {
          r.setShare(p);
          return { sharing: true, room: r.id };
        }
        const o = obj(p);
        if (!o.kind || o.kind === "stop") { r.setShare(null); return { sharing: false, room: r.id }; }
        const sh = await captureScoped(o);
        if (!sh) return { sharing: false, room: r.id };
        r.setShare(sh);
        return { sharing: true, room: r.id };
      },
      /** ctl frame on the call link with pub — remote pointer and input ride this, not a second session. */
      ctl(p, j) {
        const o = j ? { pub: p, msg: j } : obj(p);
        const pub = String(o.pub || "");
        const msg = o.msg || o.frame;
        const r = m.cur && !m.cur.ended && m.cur.kind === "call" ? m.cur : null;
        const person = r && r.peers && r.peers.get(pub);
        return !!(msg && person && person.link && person.link.ctl(msg));
      },
    };
    k.svc("media", api, {
      _hint: "calls (n-person, voice/video) and LIVE (stage, merge, relay tree) — host-rendered; event \"media\"",
      call: { hint: "ring people {peers:[{pub,tid}], video, title, gid}", sig: "<json>" },
      join: { hint: "join a call I was rung for", sig: "<room>" },
      live: { hint: "open Go LIVE {title}", sig: "[json]" },
      watch: { hint: "watch {lives:[{room,host,title,path}], index}", sig: "<json>" },
      feed: { hint: "lives on screen (merge picks)", sig: "<json>" },
      state: { hint: "current call / LIVE", sig: "", readOnly: true },
      invites: { hint: "calls I was rung for", sig: "", readOnly: true },
      show: { hint: "bring a minimized call / LIVE back", sig: "" },
      end: { hint: "hang up / leave", sig: "" },
      share: { hint: "share a screen / file into my call or LIVE {kind}", sig: "[json]" },
      ensureCall: { hint: "voice call with this person, or the one already open {peer|to}", sig: "<json>" },
      setScreen: { hint: "screen track on the current call {kind:eus|screen|region|app|stop, rect?}", sig: "<json>" },
      ctl: { hint: "send a ctl frame on the call link {pub, msg}", sig: "<json>" },
    });
    return m;
  }

  /** Host-side screen source: { stream, stop } | null (cancelled) — the same picker calls use. */
  const screen = (kind) => getShare(kind === "eus" ? "eus" : "screen");
  window.LT = Object.assign(window.LT || {}, {
    Media: { mount, LIVE_SUBJECT, screen, capture: captureScoped, Layout, decideStage, assignTracks, applySend, sessionTracks },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/media.js", __lt_core_media);
})();
