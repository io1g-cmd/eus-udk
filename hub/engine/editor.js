LT.registerApp("engine/editor", function (kernel, container, LT, target) {
// hub/editor — edit one signed text path. Saving signs a new claim (⌘S). Highlighting is a
// small tokenizer drawn under a transparent textarea, so typing stays native (IME, undo,
// mobile keyboards). Find/replace, auto-indent, comment toggle, JSON format, live preview
// for Markdown / SVG / HTML, and a banner if someone signs a newer version while you type.
if (!Array.isArray(target) || !target.length) { container.textContent = "editor: no target path"; return; }
const path = target.slice();
const name = path[path.length - 1] || "";
const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
const zh = (en, hant, hans) => {
  if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? hans : en;
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Folder of a path, with my own home (<tid>/<pub>) shown as ~. */
function prettyDir(p) {
  const d = p.slice(0, -1);
  if (d[1] === kernel.id.traceid && d[2] === kernel.id.pubHex) return [d[0], "~", ...d.slice(3)].join(" › ");
  return d.map((s) => (/^[0-9a-f]{64}$/.test(s) ? s.slice(0, 6) + "…" : s)).join(" › ");
}
const LANG = {
  js: "js", mjs: "js", cjs: "js", ts: "js", jsx: "js", tsx: "js", json: "json", css: "css", html: "html", htm: "html", svg: "html", xml: "html",
  md: "md", markdown: "md", py: "py", sh: "sh", bash: "sh", zsh: "sh", yml: "yml", yaml: "yml", toml: "yml", swift: "c", c: "c", h: "c", cpp: "c", go: "c", rs: "c", java: "c", kt: "c", sql: "sql",
};
const lang = LANG[ext] || "txt";
const LINE_COMMENT = { js: "//", c: "//", py: "#", sh: "#", yml: "#", sql: "--", css: null, html: null, md: null, json: null, txt: null };
const KW = {
  js: "async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield",
  py: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield",
  sh: "if then else elif fi for in do done while case esac function return export local echo exit",
  c: "auto break case char const continue default do double else enum extern float for goto if int long return short signed sizeof static struct switch typedef union unsigned void volatile while class public private protected func let var import package fn mut impl pub use true false nil null self",
  sql: "select from where and or not insert into values update set delete create table index drop alter join left right inner outer on group by order having limit as null is",
  css: "", json: "true false null", yml: "true false null yes no", html: "", md: "", txt: "",
};
const kwSet = new Set((KW[lang] || "").split(" ").filter(Boolean));
/** One pass over the text: comments, strings, numbers, keywords. Good enough to read by. */
function highlight(src) {
  if (lang === "txt") return esc(src);
  if (lang === "md") {
    return src.split("\n").map((l) => {
      if (/^#{1,6}\s/.test(l)) return `<span class="t-h">${esc(l)}</span>`;
      if (/^\s*```/.test(l)) return `<span class="t-c">${esc(l)}</span>`;
      if (/^\s*([-*+]|\d+\.)\s/.test(l)) return l.replace(/^(\s*(?:[-*+]|\d+\.))(.*)$/, (m, a, b) => `<span class="t-k">${esc(a)}</span>${esc(b)}`);
      if (/^\s*>/.test(l)) return `<span class="t-c">${esc(l)}</span>`;
      return esc(l).replace(/(`[^`]+`)/g, '<span class="t-s">$1</span>').replace(/(\*\*[^*]+\*\*)/g, '<span class="t-k">$1</span>');
    }).join("\n");
  }
  if (lang === "html") {
    return esc(src)
      .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="t-c">$1</span>')
      .replace(/(&lt;\/?)([a-zA-Z][\w:-]*)/g, '$1<span class="t-k">$2</span>')
      .replace(/([\w:-]+)(=)(&quot;|")([^"]*?)("|&quot;)/g, '<span class="t-p">$1</span>$2<span class="t-s">"$4"</span>');
  }
  const lc = LINE_COMMENT[lang];
  let out = "", i = 0;
  const n = src.length;
  const isId = (c) => /[A-Za-z0-9_$]/.test(c);
  while (i < n) {
    const c = src[i];
    if (lc && src.startsWith(lc, i)) {
      const j = src.indexOf("\n", i); const e = j < 0 ? n : j;
      out += `<span class="t-c">${esc(src.slice(i, e))}</span>`; i = e; continue;
    }
    if ((lang === "js" || lang === "c" || lang === "css") && src.startsWith("/*", i)) {
      const j = src.indexOf("*/", i + 2); const e = j < 0 ? n : j + 2;
      out += `<span class="t-c">${esc(src.slice(i, e))}</span>`; i = e; continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c) { if (src[j] === "\\") j++; if (src[j] === "\n" && c !== "`") break; j++; }
      j = Math.min(n, j + 1);
      const s = src.slice(i, j);
      out += `<span class="${lang === "json" && /^\s*:/.test(src.slice(j, j + 3)) ? "t-p" : "t-s"}">${esc(s)}</span>`; i = j; continue;
    }
    if (/[0-9]/.test(c) && !isId(src[i - 1] || "")) {
      const m = /^(0x[0-9a-fA-F]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/.exec(src.slice(i, i + 40));
      if (m) { out += `<span class="t-n">${esc(m[0])}</span>`; i += m[0].length; continue; }
    }
    if (isId(c)) {
      let j = i; while (j < n && isId(src[j])) j++;
      const w = src.slice(i, j);
      if (kwSet.has(lang === "sql" ? w.toLowerCase() : w)) out += `<span class="t-k">${esc(w)}</span>`;
      else if (src[j] === "(") out += `<span class="t-f">${esc(w)}</span>`;
      else out += esc(w);
      i = j; continue;
    }
    if (lang === "css" && c === "#" ) { const m = /^#[0-9a-fA-F]{3,8}\b/.exec(src.slice(i, i + 10)); if (m) { out += `<span class="t-n">${m[0]}</span>`; i += m[0].length; continue; } }
    out += esc(c); i++;
  }
  return out;
}

container.innerHTML = `<style>
  .ed{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:13px var(--lt-font)}
  .ed-tb{flex:none;display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .ed-tb .nm{flex:1;min-width:0;display:flex;align-items:center;gap:6px}
  .ed-tb .nm b{font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ed-tb .nm small{color:var(--lt-muted);font:11px var(--lt-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ed-tb .dot{flex:none;width:8px;height:8px;border-radius:50%;background:transparent}
  .ed-tb .dot.on{background:#f59e0b}
  .ed-tb button{flex:none;height:30px;min-width:30px;padding:0 9px;border:1px solid transparent;border-radius:7px;background:transparent;color:inherit;font:inherit;cursor:pointer}
  .ed-tb button:hover{background:var(--lt-surface-2);border-color:var(--lt-border)}
  .ed-tb button.on{color:var(--lt-accent);border-color:var(--lt-accent)}
  .ed-tb .pri{background:var(--lt-accent);color:#fff;font-weight:650}
  .ed-tb .pri:hover{background:var(--lt-accent);filter:brightness(1.06)}
  .ed-tb .pri:disabled{opacity:.5}
  .ed-lang{flex:none;padding:2px 7px;border-radius:6px;background:var(--lt-surface-2);font:600 10.5px var(--lt-mono);color:var(--lt-muted);text-transform:uppercase}
  .ed-find{flex:none;display:none;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--lt-border);background:var(--lt-surface)}
  .ed-find.on{display:flex;flex-wrap:wrap}
  .ed-find input{flex:1;min-width:120px;height:30px;padding:0 8px;border:1px solid var(--lt-border);border-radius:7px;background:var(--lt-surface-2);color:inherit;font:13px var(--lt-mono)}
  .ed-find button{height:30px;padding:0 8px;border:1px solid var(--lt-border);border-radius:7px;background:var(--lt-surface);color:inherit;font:inherit;font-size:12px;cursor:pointer}
  .ed-find button.on{border-color:var(--lt-accent);color:var(--lt-accent)}
  .ed-find span{font-size:12px;color:var(--lt-muted);min-width:56px}
  .ed-banner{flex:none;display:none;align-items:center;gap:8px;padding:7px 10px;background:#fff7e6;color:#8a5a00;border-bottom:1px solid #f5d28c;font-size:12.5px}
  .ed-banner.on{display:flex}
  .ed-banner button{height:26px;padding:0 9px;border:1px solid #e3b75a;border-radius:6px;background:#fff;color:inherit;cursor:pointer}
  .ed-body{flex:1;min-height:0;display:flex}
  .ed-wrap{flex:1;min-width:0;position:relative;overflow:auto;background:var(--lt-surface)}
  .ed-inner{position:relative;display:flex;min-height:100%}
  .ed-gut{flex:none;position:sticky;left:0;z-index:2;padding:10px 8px 40vh 10px;text-align:right;color:var(--lt-muted);background:var(--lt-surface-2);border-right:1px solid var(--lt-border);font:13px/20px var(--lt-mono);user-select:none;white-space:pre}
  .ed-gut .cur{color:var(--lt-text);font-weight:700}
  .ed-code{position:relative;flex:1;min-width:0}
  .ed-code pre,.ed-code textarea{margin:0;padding:10px 14px 40vh;border:0;font:13px/20px var(--lt-mono);tab-size:2;-moz-tab-size:2;white-space:pre;letter-spacing:0;box-sizing:border-box;min-height:100%}
  .ed-code pre{position:absolute;inset:0;pointer-events:none;color:var(--lt-text);overflow:visible}
  .ed-code textarea{position:relative;display:block;width:100%;resize:none;outline:none;background:transparent;color:transparent;caret-color:var(--lt-text);overflow:hidden;font-size:13px}
  .ed-code textarea::selection{background:color-mix(in srgb,var(--lt-accent) 30%,transparent);color:transparent}
  .ed.wrapon .ed-code pre,.ed.wrapon .ed-code textarea{white-space:pre-wrap;word-break:break-word}
  .ed.wrapon .ed-gut{display:none}
  .ed-code pre.mk{color:transparent}
  .ed-code mark{background:color-mix(in srgb,#fbbf24 45%,transparent);color:transparent;border-radius:2px}
  .ed-code mark.cur{background:#f59e0b}
  .t-k{color:#a626a4}.t-s{color:#50a14f}.t-n{color:#986801}.t-c{color:#a0a1a7;font-style:italic}.t-f{color:#4078f2}.t-p{color:#e45649}.t-h{color:#4078f2;font-weight:700}
  :root[data-lt-theme=dark] .t-k{color:#c678dd}:root[data-lt-theme=dark] .t-s{color:#98c379}:root[data-lt-theme=dark] .t-n{color:#d19a66}:root[data-lt-theme=dark] .t-c{color:#7f848e}:root[data-lt-theme=dark] .t-f{color:#61afef}:root[data-lt-theme=dark] .t-p{color:#e06c75}:root[data-lt-theme=dark] .t-h{color:#61afef}
  .ed-prev{flex:1;min-width:0;display:none;overflow:auto;border-left:1px solid var(--lt-border);background:var(--lt-surface);padding:16px 20px;line-height:1.6;user-select:text}
  .ed.prevon .ed-prev{display:block}
  .ed-prev iframe{width:100%;height:100%;border:0;background:#fff}
  .ed-prev pre{background:var(--lt-surface-2);padding:10px;border-radius:8px;overflow:auto}
  .ed-prev code{font-family:var(--lt-mono);font-size:.92em}
  .ed-prev img{max-width:100%}
  @media (max-width:720px){.ed.prevon .ed-wrap{display:none}.ed-tb .wide{display:none}}
  .ed-st{flex:none;display:flex;gap:14px;align-items:center;padding:4px 12px;border-top:1px solid var(--lt-border);background:var(--lt-surface);font:11.5px var(--lt-mono);color:var(--lt-muted)}
  .ed-st .sp{flex:1}
  .ed-st .bad{color:#dc2626}
  .ed-st .ok{color:#16a34a}
</style>
<div class="ed" id="ed">
  <div class="ed-tb">
    <span class="dot" id="ed-dot" title="${esc(zh("Unsaved changes", "未儲存的變更", "未保存的更改"))}"></span>
    <div class="nm"><b>${esc(name)}</b><small title="/${esc(path.join("/"))}">${esc(prettyDir(path))}</small></div>
    <span class="ed-lang">${esc(lang === "txt" ? ext || "text" : lang)}</span>
    <button type="button" id="ed-find-b" title="${esc(zh("Find", "尋找", "查找"))} (⌘F)">⌕</button>
    <button type="button" id="ed-wrap-b" class="wide" title="${esc(zh("Wrap lines", "自動換行", "自动换行"))}">↩</button>
    ${lang === "json" ? `<button type="button" id="ed-fmt-b" class="wide" title="${esc(zh("Format JSON", "格式化 JSON", "格式化 JSON"))}">{ }</button>` : ""}
    ${["md", "html"].includes(lang) ? `<button type="button" id="ed-prev-b" title="${esc(zh("Preview", "預覽", "预览"))}">◧</button>` : ""}
    <button type="button" class="pri" id="ed-save" title="⌘S">${esc(zh("Sign", "簽署", "签署"))}</button>
  </div>
  <div class="ed-find" id="ed-find"><input id="ed-q" placeholder="${esc(zh("Find", "尋找", "查找"))}" spellcheck="false"><input id="ed-r" placeholder="${esc(zh("Replace", "取代", "替换"))}" spellcheck="false">
    <button type="button" id="ed-case" title="Aa">Aa</button><button type="button" id="ed-re" title="Regex">.*</button><span id="ed-cnt"></span>
    <button type="button" id="ed-prev-m">↑</button><button type="button" id="ed-next-m">↓</button><button type="button" id="ed-rep1">${esc(zh("Replace", "取代", "替换"))}</button><button type="button" id="ed-repa">${esc(zh("All", "全部", "全部"))}</button><button type="button" id="ed-fx">✕</button></div>
  <div class="ed-banner" id="ed-banner"><span style="flex:1">${esc(zh("A newer version was signed while you were editing.", "你編輯期間有人簽署了較新版本。", "你编辑期间有人签署了较新版本。"))}</span>
    <button type="button" id="ed-take">${esc(zh("Load it", "載入新版", "载入新版"))}</button><button type="button" id="ed-keep">${esc(zh("Keep mine", "保留我的", "保留我的"))}</button></div>
  <div class="ed-body"><div class="ed-wrap" id="ed-wrap"><div class="ed-inner"><div class="ed-gut" id="ed-gut">1</div>
    <div class="ed-code"><pre id="ed-mk" class="mk"></pre><pre id="ed-hl"></pre><textarea id="ed-ta" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off"></textarea></div></div></div>
    <div class="ed-prev" id="ed-prev"></div></div>
  <div class="ed-st"><span id="ed-pos">Ln 1, Col 1</span><span id="ed-len"></span><span id="ed-chk"></span><span class="sp"></span><span id="ed-sig"></span><span>UTF-8</span></div>
</div>`;
const $ = (id) => container.querySelector("#" + id);
const ed = $("ed"), ta = $("ed-ta"), hl = $("ed-hl"), mk = $("ed-mk"), gut = $("ed-gut");
const HL_MAX = 300 * 1024;
const st = { base: "", baseHash: "", dirty: false, find: { q: "", cs: false, re: false, hits: [], at: -1 }, wrap: false, prev: false, newer: null, saving: false };

function hits() {
  const f = st.find;
  f.hits = [];
  if (!f.q) return;
  let rx;
  try { rx = new RegExp(f.re ? f.q : f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), f.cs ? "g" : "gi"); } catch { return; }
  const s = ta.value;
  let m;
  while ((m = rx.exec(s)) && f.hits.length < 5000) { if (!m[0].length) { rx.lastIndex++; continue; } f.hits.push([m.index, m.index + m[0].length]); }
}
function paintHl() {
  const s = ta.value;
  hl.innerHTML = (s.length > HL_MAX ? esc(s) : highlight(s)) + "\n";
  // Matches live on their own layer, so the tokenizer always reads whole strings.
  if (st.find.q && st.find.hits.length) {
    let out = "", last = 0;
    st.find.hits.forEach(([a, b], i) => { out += esc(s.slice(last, a)) + `<mark class="${i === st.find.at ? "cur" : ""}">${esc(s.slice(a, b))}</mark>`; last = b; });
    mk.innerHTML = out + esc(s.slice(last)) + "\n";
  } else mk.innerHTML = "";
  const lines = s.split("\n").length;
  if (gut.dataset.n !== String(lines)) { gut.dataset.n = String(lines); gut.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n"); }
  ta.style.height = "0px";
  ta.style.height = Math.max(hl.scrollHeight, $("ed-wrap").clientHeight) + "px";
  ta.style.width = st.wrap ? "100%" : Math.max(hl.scrollWidth, ta.parentElement.clientWidth) + "px";
}
function paintStatus() {
  const s = ta.value;
  const pos = ta.selectionStart;
  const before = s.slice(0, pos);
  const ln = before.split("\n").length;
  const col = pos - before.lastIndexOf("\n");
  const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
  $("ed-pos").textContent = `Ln ${ln}, Col ${col}${sel ? ` (${sel} ${zh("sel", "已選", "已选")})` : ""}`;
  $("ed-len").textContent = s.split("\n").length + " " + zh("lines", "行", "行") + " · " + fmt(new TextEncoder().encode(s).length);
  const chk = $("ed-chk");
  if (lang === "json" && s.trim()) {
    try { JSON.parse(s); chk.textContent = "JSON ✓"; chk.className = "ok"; }
    catch (e) { chk.textContent = "JSON ✕ " + String(e.message).slice(0, 60); chk.className = "bad"; }
  } else chk.textContent = "";
  $("ed-dot").classList.toggle("on", st.dirty);
}
const fmt = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB";
let paintT = 0;
function changed() {
  st.dirty = ta.value !== st.base;
  if (st.find.q) hits();
  cancelAnimationFrame(paintT);
  paintT = requestAnimationFrame(() => { paintHl(); paintStatus(); if (st.prev) paintPreview(); });
}

// ---- editing helpers ------------------------------------------------------------------------
function replaceRange(a, b, text, selA, selB) {
  ta.focus();
  ta.setSelectionRange(a, b);
  if (!document.execCommand || !document.execCommand("insertText", false, text)) ta.setRangeText(text, a, b, "end");
  if (selA != null) ta.setSelectionRange(selA, selB != null ? selB : selA);
  changed();
}
function lineBounds(s, a, b) {
  const ls = s.lastIndexOf("\n", a - 1) + 1;
  let le = s.indexOf("\n", Math.max(a, b - (b > a && s[b - 1] === "\n" ? 1 : 0)));
  if (le < 0) le = s.length;
  return [ls, le];
}
function indentLines(out) {
  const s = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  const [ls, le] = lineBounds(s, a, b);
  const block = s.slice(ls, le);
  const next = block.split("\n").map((l) => out ? l.replace(/^( {1,2}|\t)/, "") : "  " + l).join("\n");
  replaceRange(ls, le, next, ls, ls + next.length);
}
function toggleComment() {
  const mark = LINE_COMMENT[lang];
  const s = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  const [ls, le] = lineBounds(s, a, b);
  const lines = s.slice(ls, le).split("\n");
  let next;
  if (mark) {
    const all = lines.every((l) => !l.trim() || l.trimStart().startsWith(mark));
    next = lines.map((l) => !l.trim() ? l : all ? l.replace(new RegExp("^(\\s*)" + mark.replace(/[/]/g, "\\/") + " ?"), "$1") : l.replace(/^(\s*)/, "$1" + mark + " ")).join("\n");
  } else {
    const [o, c] = lang === "css" ? ["/* ", " */"] : ["<!-- ", " -->"];
    const body = lines.join("\n");
    next = body.trim().startsWith(o.trim()) ? body.replace(o, "").replace(c, "") : o + body + c;
  }
  replaceRange(ls, le, next, ls, ls + next.length);
}
const PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
ta.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === "s") { e.preventDefault(); return save(); }
  if (mod && e.key === "f") { e.preventDefault(); return openFind(); }
  if (mod && e.key === "/") { e.preventDefault(); return toggleComment(); }
  if (mod && e.key === "g") { e.preventDefault(); return step(e.shiftKey ? -1 : 1); }
  if (e.key === "Escape" && $("ed-find").classList.contains("on")) { e.preventDefault(); return closeFind(); }
  if (e.key === "Tab") {
    e.preventDefault();
    if (e.shiftKey || ta.selectionStart !== ta.selectionEnd && ta.value.slice(ta.selectionStart, ta.selectionEnd).includes("\n")) return indentLines(e.shiftKey);
    return replaceRange(ta.selectionStart, ta.selectionEnd, "  ");
  }
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    const s = ta.value, a = ta.selectionStart;
    const ls = s.lastIndexOf("\n", a - 1) + 1;
    const indent = /^[ \t]*/.exec(s.slice(ls, a))[0];
    const prev = s[a - 1], next = s[a];
    const open = /[{[(]$/.test(s.slice(ls, a).trimEnd()) || (lang === "py" && /:$/.test(s.slice(ls, a).trimEnd()));
    if (open && PAIRS[prev] === next) return replaceRange(a, ta.selectionEnd, "\n" + indent + "  " + "\n" + indent, a + indent.length + 3);
    return replaceRange(a, ta.selectionEnd, "\n" + indent + (open ? "  " : ""));
  }
  if (PAIRS[e.key] && !mod && lang !== "txt" && lang !== "md") {
    const a = ta.selectionStart, b = ta.selectionEnd;
    if (a !== b) { e.preventDefault(); const t = ta.value.slice(a, b); return replaceRange(a, b, e.key + t + PAIRS[e.key], a + 1, b + 1); }
    if ((e.key === '"' || e.key === "'" || e.key === "`") && ta.value[a] === e.key) { e.preventDefault(); ta.setSelectionRange(a + 1, a + 1); return; }
    const after = ta.value[a] || "";
    if (/[\s)\]},;:]|^$/.test(after)) { e.preventDefault(); return replaceRange(a, b, e.key + PAIRS[e.key], a + 1); }
  }
  if (/^[)\]}]$/.test(e.key) && ta.value[ta.selectionStart] === e.key && ta.selectionStart === ta.selectionEnd) { e.preventDefault(); ta.setSelectionRange(ta.selectionStart + 1, ta.selectionStart + 1); }
  if (e.key === "Backspace" && ta.selectionStart === ta.selectionEnd) {
    const a = ta.selectionStart;
    if (PAIRS[ta.value[a - 1]] && PAIRS[ta.value[a - 1]] === ta.value[a]) { e.preventDefault(); return replaceRange(a - 1, a + 1, ""); }
  }
});
ta.addEventListener("input", changed);
for (const ev of ["keyup", "click", "select"]) ta.addEventListener(ev, paintStatus);
document.addEventListener("selectionchange", () => { if (document.activeElement === ta) paintStatus(); });

// ---- find / replace -------------------------------------------------------------------------
function openFind() {
  $("ed-find").classList.add("on");
  const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  if (sel && !sel.includes("\n")) $("ed-q").value = sel;
  $("ed-q").focus(); $("ed-q").select();
  runFind();
}
function closeFind() { $("ed-find").classList.remove("on"); st.find.q = ""; st.find.hits = []; paintHl(); ta.focus(); }
function runFind() {
  st.find.q = $("ed-q").value;
  hits();
  st.find.at = st.find.hits.findIndex(([a]) => a >= ta.selectionStart);
  if (st.find.at < 0 && st.find.hits.length) st.find.at = 0;
  $("ed-cnt").textContent = st.find.q ? (st.find.hits.length ? (st.find.at + 1) + "/" + st.find.hits.length : zh("none", "無", "无")) : "";
  paintHl();
}
function step(d) {
  if (!st.find.hits.length) return;
  st.find.at = (st.find.at + d + st.find.hits.length) % st.find.hits.length;
  const [a, b] = st.find.hits[st.find.at];
  ta.setSelectionRange(a, b);
  $("ed-cnt").textContent = (st.find.at + 1) + "/" + st.find.hits.length;
  paintHl();
  const line = ta.value.slice(0, a).split("\n").length;
  $("ed-wrap").scrollTop = Math.max(0, (line - 6) * 20);
}
function replaceOne() {
  if (st.find.at < 0 || !st.find.hits[st.find.at]) return;
  const [a, b] = st.find.hits[st.find.at];
  let rep = $("ed-r").value;
  if (st.find.re) { try { rep = ta.value.slice(a, b).replace(new RegExp(st.find.q, st.find.cs ? "" : "i"), rep); } catch {} }
  replaceRange(a, b, rep, a + rep.length);
  runFind();
}
function replaceAll() {
  if (!st.find.q) return;
  let rx;
  try { rx = new RegExp(st.find.re ? st.find.q : st.find.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), st.find.cs ? "g" : "gi"); } catch { return; }
  const next = ta.value.replace(rx, $("ed-r").value);
  replaceRange(0, ta.value.length, next, 0);
  runFind();
}
$("ed-find-b").onclick = () => ($("ed-find").classList.contains("on") ? closeFind() : openFind());
$("ed-q").oninput = runFind;
$("ed-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === "Escape") closeFind(); };
$("ed-r").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); replaceOne(); } if (e.key === "Escape") closeFind(); };
$("ed-case").onclick = (e) => { st.find.cs = !st.find.cs; e.target.classList.toggle("on", st.find.cs); runFind(); };
$("ed-re").onclick = (e) => { st.find.re = !st.find.re; e.target.classList.toggle("on", st.find.re); runFind(); };
$("ed-prev-m").onclick = () => step(-1);
$("ed-next-m").onclick = () => step(1);
$("ed-rep1").onclick = replaceOne;
$("ed-repa").onclick = replaceAll;
$("ed-fx").onclick = closeFind;

// ---- preview ---------------------------------------------------------------------------------
function md(src) {
  const lines = src.split("\n");
  let out = "", inCode = false, list = "";
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>")
    .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const endList = () => { if (list) { out += `</${list}>`; list = ""; } };
  for (const l of lines) {
    if (/^\s*```/.test(l)) { endList(); out += inCode ? "</code></pre>" : "<pre><code>"; inCode = !inCode; continue; }
    if (inCode) { out += esc(l) + "\n"; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { endList(); out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; continue; }
    const li = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(l);
    if (li) { const kind = /\d/.test(li[1]) ? "ol" : "ul"; if (list !== kind) { endList(); out += `<${kind}>`; list = kind; } out += `<li>${inline(li[2])}</li>`; continue; }
    endList();
    if (/^\s*>/.test(l)) out += `<blockquote>${inline(l.replace(/^\s*>\s?/, ""))}</blockquote>`;
    else if (/^\s*(---|\*\*\*)\s*$/.test(l)) out += "<hr>";
    else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  endList();
  if (inCode) out += "</code></pre>";
  return out;
}
function paintPreview() {
  const box = $("ed-prev");
  if (lang === "md") box.innerHTML = md(ta.value);
  else if (lang === "html") {
    let f = box.querySelector("iframe");
    if (!f) { box.innerHTML = `<iframe sandbox=""></iframe>`; f = box.querySelector("iframe"); }
    f.srcdoc = ta.value;
  }
}
const pb = $("ed-prev-b");
if (pb) pb.onclick = () => { st.prev = !st.prev; ed.classList.toggle("prevon", st.prev); pb.classList.toggle("on", st.prev); if (st.prev) paintPreview(); };
$("ed-wrap-b").onclick = () => { st.wrap = !st.wrap; ed.classList.toggle("wrapon", st.wrap); ta.setAttribute("wrap", st.wrap ? "soft" : "off"); $("ed-wrap-b").classList.toggle("on", st.wrap); paintHl(); };
const fb = $("ed-fmt-b");
if (fb) fb.onclick = () => {
  try { const next = JSON.stringify(JSON.parse(ta.value), null, 2) + "\n"; replaceRange(0, ta.value.length, next, 0); }
  catch (e) { LT.ui.alert("JSON: " + e.message); }
};

// ---- load / save -----------------------------------------------------------------------------
async function signInfo() {
  const ins = await kernel.db.inspect(path, {}).catch(() => null);
  const best = ins && ins.best;
  const mine = ins && ins.own;
  const n = ins ? (ins.n || 0) : 0;
  const el = $("ed-sig");
  if (!best || !best.hash) { el.textContent = zh("not signed yet", "尚未簽署", "尚未签署"); return null; }
  el.textContent = (mine && mine.hash === best.hash ? zh("signed by you", "由你簽署", "由你签署") : n + " " + zh("signer(s)", "位簽署者", "位签署者")) + " · " + String(best.hash).slice(0, 8);
  return best.hash;
}
async function load() {
  const t = await kernel.db.resolveText(path).catch(() => undefined);
  st.base = t === undefined ? "" : t;
  ta.value = st.base;
  st.dirty = false;
  st.baseHash = (await signInfo()) || "";
  $("ed-banner").classList.remove("on");
  changed();
  if (!("ontouchstart" in window)) { ta.focus(); ta.setSelectionRange(0, 0); }
}
async function save() {
  if (st.saving) return;
  if (lang === "json" && ta.value.trim()) {
    try { JSON.parse(ta.value); } catch (e) { if (!(await LT.ui.confirm(zh("This JSON does not parse: ", "這段 JSON 無法解析：", "这段 JSON 无法解析：") + e.message + "\n" + zh("Sign it anyway?", "仍要簽署？", "仍要签署？")))) return; }
  }
  st.saving = true;
  const b = $("ed-save");
  b.disabled = true;
  try {
    const meta = await kernel.db.meta(path).catch(() => null);
    await kernel.db.writeText(path, ta.value, meta && typeof meta === "object" ? meta : null);
    st.base = ta.value;
    st.dirty = false;
    st.baseHash = (await signInfo()) || "";
    $("ed-banner").classList.remove("on");
    b.textContent = "✓ " + zh("Signed", "已簽署", "已签署");
    setTimeout(() => { b.textContent = zh("Sign", "簽署", "签署"); }, 1400);
    paintStatus();
  } catch (e) { LT.ui.alert(String(e.message || e)); }
  st.saving = false;
  b.disabled = false;
}
$("ed-save").onclick = save;
$("ed-take").onclick = () => load();
$("ed-keep").onclick = () => $("ed-banner").classList.remove("on");
kernel.db.watch(path, async () => {
  const v = await kernel.db.verdict(path).catch(() => null);
  if (!v || !v.hash || v.hash === st.baseHash) return;
  if (!st.dirty) return load();
  $("ed-banner").classList.add("on");
});
container.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); save(); }
  if ((e.metaKey || e.ctrlKey) && e.key === "f" && e.target !== ta) { e.preventDefault(); openFind(); }
});
if (window.ResizeObserver) new ResizeObserver(() => paintHl()).observe($("ed-wrap"));
load();
});
