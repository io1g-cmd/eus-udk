// Still frames from the incoming call track on the service host.
// The call stays the one media session. This file does not open another.
(function (factory) {
  const api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  const host = typeof window !== "undefined" ? window : globalThis;
  host.LT = host.LT || {};
  host.LT.HostCapture = api;
})(function () {
  const sources = new Map();

  function keyOf(pub) {
    return String(pub || "").toLowerCase();
  }

  function setSource(pub, source) {
    const key = keyOf(pub);
    if (!key) throw new Error("capture needs a person");
    if (source) sources.set(key, source);
    else sources.delete(key);
    return { pub: key, on: !!source };
  }

  function clearSource(pub) {
    if (pub) sources.delete(keyOf(pub));
    else sources.clear();
  }

  function incoming(pub) {
    const key = keyOf(pub);
    if (key && sources.has(key)) return sources.get(key);
    if (typeof document === "undefined") return null;
    const nodes = document.querySelectorAll(".lt-av-tile[data-pub]");
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (key && String(el.dataset.pub || "").toLowerCase() !== key) continue;
      const video = el.querySelector("video");
      const stream = video && video.srcObject;
      const tracks = stream && stream.getVideoTracks ? stream.getVideoTracks() : [];
      if (video && (tracks[0] || video.videoWidth)) return { video: video, track: tracks[0] || null };
    }
    return null;
  }

  function snap(canvas, beat) {
    const url = canvas.toDataURL("image/jpeg", 0.7);
    const comma = url.indexOf(",");
    return {
      k: beat && beat.k,
      mime: "image/jpeg",
      b64: comma >= 0 ? url.slice(comma + 1) : url,
      w: canvas.width,
      h: canvas.height,
      at: Date.now(),
    };
  }

  function drawVideo(video, beat) {
    const w = video.videoWidth || 320;
    const h = video.videoHeight || 240;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("no picture");
    g.drawImage(video, 0, 0, w, h);
    return snap(canvas, beat);
  }

  function grab(source, beat) {
    if (source && typeof source.grab === "function") return Promise.resolve(source.grab(beat));
    if (source && source.canvas && typeof source.canvas.toDataURL === "function") {
      return Promise.resolve(snap(source.canvas, beat));
    }
    const video = source && source.video;
    if (video && video.videoWidth) return Promise.resolve(drawVideo(video, beat));
    const track = source && (source.track || (source.kind === "video" ? source : null));
    if (!track || typeof document === "undefined" || typeof MediaStream !== "function") {
      return Promise.reject(new Error("no picture"));
    }
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.srcObject = new MediaStream([track]);
    const played = v.play ? v.play() : null;
    return Promise.resolve(played).catch(() => {}).then(() => new Promise((resolve) => {
      const finish = () => resolve(drawVideo(v, beat));
      if (v.videoWidth) finish();
      else setTimeout(finish, 60);
    }));
  }

  return { grab, incoming, setSource, clearSource };
});
