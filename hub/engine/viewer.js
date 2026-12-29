LT.registerApp("engine/viewer", function (kernel, container, LT, target) {
// hub/viewer — look at one signed path, and step through its folder. Images zoom, pan, pinch
// and rotate; video, audio and PDF play in place; Markdown renders, JSON folds, CSV becomes a
// table, code gets line numbers, anything else shows as hex. A path not here yet can be
// fetched from peers right from this screen.
if (!Array.isArray(target) || !target.length) { container.textContent = "viewer: no target path"; return; }
const zh = (en, hant, hans) => {
  if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? hans : en;
};
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MIME = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon", avif: "image/avif",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac", opus: "audio/ogg",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4", pdf: "application/pdf",
};
const TEXT = new Set(["txt", "md", "markdown", "json", "js", "mjs", "ts", "css", "html", "htm", "xml", "csv", "tsv", "log", "py", "sh", "yml", "yaml", "toml", "swift", "c", "h", "cpp", "go", "rs", "java", "kt", "sql", "ini", "env"]);
const extOf = (n) => { const s = String(n || ""); const i = s.lastIndexOf("."); return i > 0 ? s.slice(i + 1).toLowerCase() : ""; };
function prettyDir(p) {
  const d = p.slice(0, -1);
  if (d[1] === kernel.id.traceid && d[2] === kernel.id.pubHex) return [d[0], "~", ...d.slice(3)].join(" › ");
  return d.map((s) => (/^[0-9a-f]{64}$/.test(s) ? s.slice(0, 6) + "…" : s)).join(" › ");
}
const fmt = (n) => !n ? "0 B" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(2) + " GB";

container.innerHTML = `<style>
  .vw{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font);position:relative}
  .vw-tb{flex:none;display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .vw-tb .nm{flex:1;min-width:0;display:flex;flex-direction:column;padding:0 6px}
  .vw-tb .nm b{font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .vw-tb .nm small{color:var(--lt-muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .vw-tb button{flex:none;height:32px;min-width:32px;padding:0 8px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
  .vw-tb button:hover:not(:disabled){background:var(--lt-surface-2);border-color:var(--lt-border)}
  .vw-tb button:disabled{opacity:.3;cursor:default}
  .vw-tb .zoom{min-width:48px;font:12px var(--lt-mono)}
  .vw-tb .img-only{display:none}
  .vw.img .vw-tb .img-only{display:inline-block}
  .vw-bd{flex:1;min-height:0;position:relative;overflow:auto}
  .vw.img .vw-bd,.vw.media .vw-bd,.vw.pdf .vw-bd{overflow:hidden}
  .vw-stage{position:absolute;inset:0;overflow:hidden;touch-action:none;cursor:grab;background-color:var(--lt-surface-2);
    background-image:linear-gradient(45deg,color-mix(in srgb,var(--lt-border) 60%,transparent) 25%,transparent 25%,transparent 75%,color-mix(in srgb,var(--lt-border) 60%,transparent) 75%),linear-gradient(45deg,color-mix(in srgb,var(--lt-border) 60%,transparent) 25%,transparent 25%,transparent 75%,color-mix(in srgb,var(--lt-border) 60%,transparent) 75%);
    background-size:20px 20px;background-position:0 0,10px 10px}
  .vw-stage.drag{cursor:grabbing}
  .vw-stage img{position:absolute;left:50%;top:50%;max-width:none;transform-origin:center;user-select:none;-webkit-user-drag:none;image-rendering:auto;transition:transform .12s ease-out}
  .vw-stage.drag img,.vw-stage.pinch img{transition:none}
  .vw-media{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#000}
  .vw-media video{max-width:100%;max-height:100%}
  .vw-audio{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:20px;background:linear-gradient(160deg,color-mix(in srgb,#8b5cf6 25%,var(--lt-bg)),var(--lt-bg))}
  .vw-audio .disc{width:min(220px,50vw);aspect-ratio:1;border-radius:24px;display:flex;align-items:center;justify-content:center;background:linear-gradient(145deg,#8b5cf6,#ec4899);color:#fff;font-size:64px;box-shadow:0 20px 50px -20px rgba(0,0,0,.5)}
  .vw-audio b{font-size:16px;max-width:90%;text-align:center;word-break:break-all}
  .vw-audio audio{width:min(420px,90%)}
  .vw-pdf{position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff}
  .vw-doc{max-width:860px;margin:0 auto;padding:22px 26px 60px;line-height:1.65;user-select:text;-webkit-user-select:text}
  .vw-doc h1,.vw-doc h2,.vw-doc h3{line-height:1.25;margin:1.2em 0 .5em}
  .vw-doc pre{background:var(--lt-surface-2);padding:12px;border-radius:8px;overflow:auto;font:12.5px/1.5 var(--lt-mono)}
  .vw-doc code{font-family:var(--lt-mono);font-size:.92em;background:var(--lt-surface-2);padding:1px 4px;border-radius:4px}
  .vw-doc pre code{background:none;padding:0}
  .vw-doc img{max-width:100%}
  .vw-doc blockquote{margin:0;padding:2px 14px;border-left:3px solid var(--lt-border);color:var(--lt-muted)}
  .vw-code{display:flex;font:12.5px/20px var(--lt-mono);user-select:text;-webkit-user-select:text;min-height:100%}
  .vw-code .g{flex:none;position:sticky;left:0;padding:10px 10px 30px;text-align:right;color:var(--lt-muted);background:var(--lt-surface-2);border-right:1px solid var(--lt-border);white-space:pre;user-select:none}
  .vw-code pre{flex:1;margin:0;padding:10px 14px 30px;white-space:pre;background:var(--lt-surface)}
  .vw-code.wrap pre{white-space:pre-wrap;word-break:break-word}
  .vw-code.wrap .g{display:none}
  .vw-json{padding:12px 16px;font:12.5px/1.6 var(--lt-mono);user-select:text;-webkit-user-select:text}
  .vw-json details{margin-left:14px}
  .vw-json summary{cursor:pointer;margin-left:-14px;list-style:none}
  .vw-json summary::before{content:"▸ ";color:var(--lt-muted)}
  .vw-json details[open]>summary::before{content:"▾ "}
  .vw-json .k{color:#e45649}.vw-json .s{color:#50a14f}.vw-json .n{color:#986801}.vw-json .b{color:#a626a4}.vw-json .m{color:var(--lt-muted)}
  .vw-table{border-collapse:collapse;font-size:12.5px;margin:12px;user-select:text;-webkit-user-select:text}
  .vw-table th,.vw-table td{border:1px solid var(--lt-border);padding:5px 9px;text-align:left;white-space:nowrap;max-width:360px;overflow:hidden;text-overflow:ellipsis}
  .vw-table th{position:sticky;top:0;background:var(--lt-surface-2);font-weight:700}
  .vw-table tr:nth-child(even) td{background:color-mix(in srgb,var(--lt-surface-2) 50%,transparent)}
  .vw-hex{padding:12px 16px;font:12px/1.6 var(--lt-mono);white-space:pre;user-select:text;-webkit-user-select:text}
  .vw-hex .o{color:var(--lt-muted)}
  .vw-msg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;color:var(--lt-muted)}
  .vw-msg b{color:var(--lt-text);font-size:16px}
  .vw-msg button{height:36px;padding:0 16px;border:0;border-radius:9px;background:var(--lt-accent);color:#fff;font:inherit;font-weight:650;cursor:pointer}
  .vw-bar{width:min(320px,80%);height:6px;border-radius:3px;background:var(--lt-surface-2);overflow:hidden}
  .vw-bar i{display:block;height:100%;background:var(--lt-accent);transition:width .4s}
  .vw-info{position:absolute;right:0;top:0;bottom:0;z-index:5;width:min(320px,100%);display:none;flex-direction:column;gap:10px;padding:14px;overflow:auto;background:var(--lt-surface);border-left:1px solid var(--lt-border);box-shadow:-10px 0 30px -18px rgba(0,0,0,.4);user-select:text;-webkit-user-select:text}
  .vw-info.on{display:flex}
  .vw-info h5{margin:6px 0 0;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--lt-muted)}
  .vw-info .kv{display:grid;grid-template-columns:76px minmax(0,1fr);gap:4px 8px;font-size:12px}
  .vw-info .kv span{color:var(--lt-muted)}
  .vw-info code{font:11px var(--lt-mono);word-break:break-all}
  .vw-st{flex:none;display:flex;gap:14px;padding:4px 12px;border-top:1px solid var(--lt-border);background:var(--lt-surface);font:11.5px var(--lt-mono);color:var(--lt-muted)}
  .vw-st .sp{flex:1}
</style>
<div class="vw" id="vw">
  <div class="vw-tb">
    <button type="button" id="vw-prev" title="${esc(zh("Previous", "上一個", "上一个"))} (←)">‹</button>
    <div class="nm"><b id="vw-name"></b><small id="vw-where"></small></div>
    <button type="button" class="img-only" id="vw-zo" title="−">−</button><button type="button" class="img-only zoom" id="vw-zl" title="${esc(zh("Fit / 100%", "適合 / 100%", "适合 / 100%"))}">fit</button><button type="button" class="img-only" id="vw-zi" title="+">+</button>
    <button type="button" class="img-only" id="vw-rot" title="${esc(zh("Rotate", "旋轉", "旋转"))}">↻</button>
    <button type="button" id="vw-wrap" style="display:none" title="${esc(zh("Wrap lines", "自動換行", "自动换行"))}">↩</button>
    <button type="button" id="vw-edit" style="display:none" title="${esc(zh("Edit", "編輯", "编辑"))}">✎</button>
    <button type="button" id="vw-dl" title="${esc(zh("Save to device", "存到裝置", "保存到设备"))}">⤓</button>
    <button type="button" id="vw-inf" title="${esc(zh("Info", "資訊", "信息"))} (i)">ⓘ</button>
    <button type="button" id="vw-next" title="${esc(zh("Next", "下一個", "下一个"))} (→)">›</button>
  </div>
  <div class="vw-bd" id="vw-bd"></div>
  <div class="vw-st"><span id="vw-s1"></span><span id="vw-s2"></span><span class="sp"></span><span id="vw-s3"></span></div>
  <aside class="vw-info" id="vw-info"></aside>
</div>`;
const $ = (id) => container.querySelector("#" + id);
const vw = $("vw"), bd = $("vw-bd");
let path = target.slice();
let siblings = [];
let url = "";
let bytesNow = null;
let img = { z: 1, fit: 1, x: 0, y: 0, r: 0, w: 0, h: 0, mode: "fit" };
let needT = 0;

function kindOf(name, mime) {
  const x = extOf(name);
  const m = mime || MIME[x] || "";
  if (m.startsWith("image/")) return "img";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m === "application/pdf") return "pdf";
  if (x === "md" || x === "markdown") return "md";
  if (x === "json") return "json";
  if (x === "csv" || x === "tsv") return "csv";
  if (TEXT.has(x)) return "code";
  return "";
}
function looksText(b) {
  const n = Math.min(b.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) { const c = b[i]; if (c === 0) return false; if (c < 9 || (c > 13 && c < 32)) bad++; }
  return bad < n * 0.02;
}
function md(src) {
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>")
    .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img alt="$1" src="$2">').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  let out = "", code = false, list = "";
  const end = () => { if (list) { out += `</${list}>`; list = ""; } };
  for (const l of src.split("\n")) {
    if (/^\s*```/.test(l)) { end(); out += code ? "</code></pre>" : "<pre><code>"; code = !code; continue; }
    if (code) { out += esc(l) + "\n"; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { end(); out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; continue; }
    const li = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(l);
    if (li) { const k = /\d/.test(li[1]) ? "ol" : "ul"; if (list !== k) { end(); out += `<${k}>`; list = k; } out += `<li>${inline(li[2])}</li>`; continue; }
    end();
    if (/^\s*>/.test(l)) out += `<blockquote>${inline(l.replace(/^\s*>\s?/, ""))}</blockquote>`;
    else if (/^\s*(---|\*\*\*)\s*$/.test(l)) out += "<hr>";
    else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  end();
  return out + (code ? "</code></pre>" : "");
}
function jsonHtml(v, k, depth) {
  const key = k != null ? `<span class="k">${esc(JSON.stringify(k))}</span>: ` : "";
  if (v === null) return `<div>${key}<span class="b">null</span></div>`;
  if (typeof v === "string") return `<div>${key}<span class="s">${esc(JSON.stringify(v))}</span></div>`;
  if (typeof v === "number") return `<div>${key}<span class="n">${v}</span></div>`;
  if (typeof v === "boolean") return `<div>${key}<span class="b">${v}</span></div>`;
  const arr = Array.isArray(v);
  const ents = arr ? v.map((x, i) => [i, x]) : Object.entries(v);
  const sum = arr ? `[${ents.length}]` : `{${ents.length}}`;
  return `<details${depth < 2 ? " open" : ""}><summary>${key}<span class="m">${sum}</span></summary>${ents.slice(0, 2000).map(([kk, x]) => jsonHtml(x, arr ? null : kk, depth + 1)).join("")}${ents.length > 2000 ? `<div class="m">… ${ents.length - 2000}</div>` : ""}</details>`;
}
function csvRows(text, sep) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length && rows.length < 2001; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function hex(b) {
  const n = Math.min(b.length, 64 * 1024);
  let out = "";
  for (let o = 0; o < n; o += 16) {
    const chunk = b.subarray(o, Math.min(n, o + 16));
    const h = [...chunk].map((x) => x.toString(16).padStart(2, "0")).join(" ").padEnd(47, " ");
    const a = [...chunk].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : ".")).join("");
    out += `<span class="o">${o.toString(16).padStart(8, "0")}</span>  ${esc(h)}  ${esc(a)}\n`;
  }
  return out + (b.length > n ? `\n… ${fmt(b.length - n)} more` : "");
}

// ---- image stage ----------------------------------------------------------------------------
function paintImg() {
  const el = bd.querySelector(".vw-stage img");
  if (!el) return;
  const s = img.mode === "fit" ? img.fit : img.z;
  el.style.transform = `translate(calc(-50% + ${img.x}px), calc(-50% + ${img.y}px)) rotate(${img.r}deg) scale(${s})`;
  $("vw-zl").textContent = img.mode === "fit" ? "fit" : Math.round(img.z * 100) + "%";
}
function fitImg() {
  const stage = bd.querySelector(".vw-stage");
  if (!stage || !img.w) return;
  const rot = img.r % 180 !== 0;
  const w = rot ? img.h : img.w, h = rot ? img.w : img.h;
  img.fit = Math.min(1, (stage.clientWidth - 24) / w, (stage.clientHeight - 24) / h);
}
function zoomTo(z, cx, cy) {
  const stage = bd.querySelector(".vw-stage");
  const cur = img.mode === "fit" ? img.fit : img.z;
  const nz = Math.max(0.05, Math.min(32, z));
  if (stage && cx != null) {
    const r = stage.getBoundingClientRect();
    const ox = cx - r.left - r.width / 2 - img.x, oy = cy - r.top - r.height / 2 - img.y;
    img.x -= ox * (nz / cur - 1);
    img.y -= oy * (nz / cur - 1);
  }
  img.z = nz;
  img.mode = "z";
  paintImg();
}
function bindStage(stage) {
  const pts = new Map();
  let last = null, pinch = 0, pinchZ = 1;
  stage.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch {}
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); pinchZ = img.mode === "fit" ? img.fit : img.z; stage.classList.add("pinch"); }
    else { last = { x: e.clientX, y: e.clientY }; stage.classList.add("drag"); }
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      zoomTo(pinchZ * Math.hypot(a.x - b.x, a.y - b.y) / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    if (!last) return;
    img.x += e.clientX - last.x;
    img.y += e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    paintImg();
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) stage.classList.remove("pinch"); if (!pts.size) { last = null; stage.classList.remove("drag"); } };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const cur = img.mode === "fit" ? img.fit : img.z;
      zoomTo(cur * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX, e.clientY);
    } else { img.x -= e.deltaX; paintImg(); }
  }, { passive: false });
  stage.addEventListener("dblclick", (e) => {
    if (img.mode === "fit") zoomTo(1, e.clientX, e.clientY);
    else { img.mode = "fit"; img.x = 0; img.y = 0; paintImg(); }
  });
}

// ---- show ------------------------------------------------------------------------------------
async function show() {
  clearInterval(needT);
  if (url) { URL.revokeObjectURL(url); url = ""; }
  bytesNow = null;
  const name = path[path.length - 1] || "";
  $("vw-name").textContent = name;
  $("vw-where").textContent = prettyDir(path);
  vw.className = "vw";
  $("vw-wrap").style.display = "none";
  $("vw-edit").style.display = "none";
  $("vw-s1").textContent = "";
  $("vw-s2").textContent = "";
  $("vw-s3").textContent = "";
  paintNav();
  const meta = await kernel.db.meta(path).catch(() => null) || {};
  const bytes = await kernel.db.resolve(path).catch(() => undefined);
  if (bytes === undefined) return showMissing(meta);
  bytesNow = bytes;
  $("vw-s3").textContent = fmt(bytes.length);
  let kind = kindOf(name, meta.mime);
  if (!kind) kind = looksText(bytes) ? "code" : "hex";
  const mime = meta.mime || MIME[extOf(name)] || (kind === "img" ? "image/png" : "application/octet-stream");
  if (["img", "video", "audio", "pdf"].includes(kind)) url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  if (kind === "img") {
    vw.classList.add("img");
    bd.innerHTML = `<div class="vw-stage"><img alt="" draggable="false"></div>`;
    const el = bd.querySelector("img");
    img = { z: 1, fit: 1, x: 0, y: 0, r: 0, w: 0, h: 0, mode: "fit" };
    el.onload = () => { img.w = el.naturalWidth; img.h = el.naturalHeight; fitImg(); paintImg(); $("vw-s1").textContent = img.w + " × " + img.h; };
    el.onerror = () => { bd.innerHTML = `<div class="vw-msg"><b>${esc(zh("Can't show this image", "無法顯示此圖片", "无法显示此图片"))}</b></div>`; };
    el.src = url;
    bindStage(bd.querySelector(".vw-stage"));
  } else if (kind === "video") {
    vw.classList.add("media");
    bd.innerHTML = `<div class="vw-media"><video controls playsinline autoplay></video></div>`;
    const v = bd.querySelector("video");
    v.src = url;
    v.onloadedmetadata = () => { $("vw-s1").textContent = v.videoWidth + " × " + v.videoHeight; $("vw-s2").textContent = Math.round(v.duration) + "s"; };
  } else if (kind === "audio") {
    vw.classList.add("media");
    bd.innerHTML = `<div class="vw-audio"><div class="disc">♪</div><b>${esc(name)}</b><audio controls autoplay></audio></div>`;
    const a = bd.querySelector("audio");
    a.src = url;
    a.onloadedmetadata = () => { $("vw-s2").textContent = Math.round(a.duration) + "s"; };
  } else if (kind === "pdf") {
    vw.classList.add("pdf");
    bd.innerHTML = `<iframe class="vw-pdf" title="PDF"></iframe>`;
    bd.querySelector("iframe").src = url;
  } else if (kind === "hex") {
    bd.innerHTML = `<div class="vw-hex">${hex(bytes)}</div>`;
    $("vw-s1").textContent = zh("binary", "二進位", "二进制");
  } else {
    const text = new TextDecoder().decode(bytes);
    $("vw-edit").style.display = "";
    $("vw-s1").textContent = text.split("\n").length + " " + zh("lines", "行", "行");
    if (kind === "md") bd.innerHTML = `<article class="vw-doc">${md(text)}</article>`;
    else if (kind === "json") {
      try { bd.innerHTML = `<div class="vw-json">${jsonHtml(JSON.parse(text), null, 0)}</div>`; }
      catch (e) { showCode(text); $("vw-s2").textContent = "JSON ✕ " + String(e.message).slice(0, 50); }
    } else if (kind === "csv") {
      const rows = csvRows(text, extOf(name) === "tsv" ? "\t" : ",");
      const [h, ...rest] = rows;
      bd.innerHTML = `<table class="vw-table"><thead><tr>${(h || []).map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c) => `<td title="${esc(c)}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      $("vw-s2").textContent = rest.length + " " + zh("rows", "列", "行");
    } else showCode(text);
  }
}
function showCode(text) {
  $("vw-wrap").style.display = "";
  const lines = text.split("\n");
  bd.innerHTML = `<div class="vw-code"><div class="g">${lines.map((_, i) => i + 1).join("\n")}</div><pre>${esc(text)}</pre></div>`;
}
async function showMissing(meta) {
  const size = Number(meta && meta.size) || 0;
  bd.innerHTML = `<div class="vw-msg"><b>${esc(zh("Not on this device yet", "尚未在這部裝置上", "尚未在这台设备上"))}</b>
    <span>${esc(size ? fmt(size) + " · " : "")}${esc(zh("Its signers hold it; fetch it from them.", "簽署者持有它，可向他們取得。", "签署者持有它，可向他们获取。"))}</span>
    <div class="vw-bar"><i id="vw-pg" style="width:0%"></i></div><button type="button" id="vw-need">${esc(zh("Download", "下載", "下载"))}</button></div>`;
  const tick = async () => {
    const v = await kernel.db.verdict(path).catch(() => null);
    if (!v || !v.hash) return;
    if (await kernel.blobs.has(v.hash).catch(() => false)) { clearInterval(needT); return show(); }
    const p = await kernel.blobs.progress(v.hash).catch(() => null);
    const bar = $("vw-pg");
    if (bar && p && p.total) bar.style.width = p.pct + "%";
  };
  $("vw-need").onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = zh("Fetching…", "取得中…", "获取中…");
    await kernel.call("net.need", [path, { subtree: false }]).catch(() => {});
    needT = setInterval(tick, 1200);
  };
  tick();
}

// ---- folder stepping, info, actions --------------------------------------------------------
async function loadSiblings() {
  const dir = path.slice(0, -1);
  const entries = await kernel.listStandard(dir).catch(() => []);
  siblings = entries.filter((e) => e.verdict && !e.isDir && !e.standard && kindOf(e.name)).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  paintNav();
}
function paintNav() {
  const i = siblings.indexOf(path[path.length - 1]);
  $("vw-prev").disabled = i <= 0;
  $("vw-next").disabled = i < 0 || i >= siblings.length - 1;
  if (i >= 0 && siblings.length > 1) $("vw-where").textContent = prettyDir(path) + " · " + (i + 1) + "/" + siblings.length;
}
function stepTo(d) {
  const i = siblings.indexOf(path[path.length - 1]);
  const n = siblings[i + d];
  if (!n) return;
  path = [...path.slice(0, -1), n];
  show();
  if ($("vw-info").classList.contains("on")) paintInfo();
}
async function paintInfo() {
  const box = $("vw-info");
  const ins = await kernel.db.inspect(path, {}).catch(() => ({}));
  const meta = await kernel.db.meta(path).catch(() => null) || {};
  const best = ins.best || {};
  const latest = new Map();
  for (const c of (ins.claims || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0))) if (!latest.has(c.pub)) latest.set(c.pub, c);
  const rows = [];
  for (const c of latest.values()) {
    const info = c.pub === kernel.id.pubHex ? { traceid: kernel.id.traceid } : await kernel.trust.peerInfo(c.pub).catch(() => null);
    rows.push(`<div class="kv"><span>${esc(c.pub === kernel.id.pubHex ? zh("You", "你", "你") : (info && info.traceid) || c.pub.slice(0, 10) + "…")}</span><code>${c.hash ? (c.hash === best.hash ? "✓ " : "") + esc(c.hash.slice(0, 12)) : esc(zh("revoked", "已撤回", "已撤回"))} · ${esc(new Date(c.ts || 0).toLocaleString())}</code></div>`);
  }
  box.innerHTML = `<div style="display:flex;align-items:center"><b style="flex:1">${esc(zh("Info", "資訊", "信息"))}</b><button type="button" class="fx" id="vw-ix" style="border:0;background:transparent;color:inherit;font-size:16px;cursor:pointer">✕</button></div>
    <div class="kv"><span>${esc(zh("Path", "路徑", "路径"))}</span><code>/${esc(path.join("/"))}</code>
      <span>${esc(zh("Size", "大小", "大小"))}</span><code>${esc(bytesNow ? fmt(bytesNow.length) : meta.size ? fmt(meta.size) : "—")}</code>
      ${meta.mime ? `<span>MIME</span><code>${esc(meta.mime)}</code>` : ""}
      <span>Hash</span><code>${esc(best.hash || "—")}</code></div>
    <h5>${esc(zh("Signed by", "簽署者", "签署者"))}</h5>${rows.join("") || `<code>—</code>`}
    ${Object.keys(meta).length ? `<h5>Meta</h5><code style="white-space:pre-wrap">${esc(JSON.stringify(meta, null, 2))}</code>` : ""}`;
  box.querySelector("#vw-ix").onclick = () => box.classList.remove("on");
}
$("vw-prev").onclick = () => stepTo(-1);
$("vw-next").onclick = () => stepTo(1);
$("vw-zi").onclick = () => zoomTo((img.mode === "fit" ? img.fit : img.z) * 1.25);
$("vw-zo").onclick = () => zoomTo((img.mode === "fit" ? img.fit : img.z) / 1.25);
$("vw-zl").onclick = () => { if (img.mode === "fit") zoomTo(1); else { img.mode = "fit"; img.x = 0; img.y = 0; paintImg(); } };
$("vw-rot").onclick = () => { img.r = (img.r + 90) % 360; fitImg(); paintImg(); };
$("vw-wrap").onclick = () => { const c = bd.querySelector(".vw-code"); if (c) c.classList.toggle("wrap"); };
$("vw-edit").onclick = () => kernel.call("shell.open", [path, { title: path[path.length - 1], program: ["hub", "engine", "editor"], mode: "open" }]).catch((e) => LT.ui.alert(String(e.message || e)));
$("vw-dl").onclick = () => {
  if (!bytesNow) return LT.ui.alert(zh("Not downloaded yet", "尚未下載", "尚未下载"));
  const u = URL.createObjectURL(new Blob([bytesNow]));
  const a = document.createElement("a");
  a.href = u; a.download = path[path.length - 1] || "file"; a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
};
$("vw-inf").onclick = () => { const b = $("vw-info"); b.classList.toggle("on"); if (b.classList.contains("on")) paintInfo(); };
container.tabIndex = 0;
container.addEventListener("keydown", (e) => {
  if (e.target.closest("input,textarea")) return;
  if (e.key === "ArrowLeft") { e.preventDefault(); stepTo(-1); }
  else if (e.key === "ArrowRight") { e.preventDefault(); stepTo(1); }
  else if (vw.classList.contains("img") && (e.key === "+" || e.key === "=")) $("vw-zi").click();
  else if (vw.classList.contains("img") && e.key === "-") $("vw-zo").click();
  else if (vw.classList.contains("img") && e.key === "0") { img.mode = "fit"; img.x = 0; img.y = 0; paintImg(); }
  else if (e.key === "i") $("vw-inf").click();
});
// Swipe left/right on touch steps through the folder (not while zoomed into an image).
let sw = null;
bd.addEventListener("touchstart", (e) => { if (e.touches.length === 1) sw = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
bd.addEventListener("touchend", (e) => {
  if (!sw) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - sw.x, dy = t.clientY - sw.y;
  sw = null;
  if (vw.classList.contains("img") && img.mode !== "fit") return;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) stepTo(dx < 0 ? 1 : -1);
});
if (window.ResizeObserver) new ResizeObserver(() => { if (vw.classList.contains("img")) { fitImg(); paintImg(); } }).observe(bd);
kernel.db.watch(path, () => { if (!bytesNow) show(); });
show();
loadSiblings();
container.focus();
});
