// Plain text from wikitext: sections, infobox facts, internal links. Templates are dropped.
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

function xmlText(s) {
  return String(s || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref\b[^>]*\/>/gi, "")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<[^>]+>/g, "");
}

function scanTemplates(s, on) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{" && s[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      while (j < s.length && depth) {
        if (s[j] === "{" && s[j + 1] === "{") { depth++; j += 2; continue; }
        if (s[j] === "}" && s[j + 1] === "}") { depth--; j += 2; continue; }
        j++;
      }
      const inner = s.slice(i + 2, Math.max(i + 2, j - 2));
      out += on(inner);
      i = j - 1;
      continue;
    }
    out += s[i];
  }
  return out;
}

function templateName(inner) {
  const line = inner.split("|")[0] || "";
  return clean(line).replace(/^[\s:]+/, "").toLowerCase();
}

function keepTemplate(inner) {
  const name = templateName(inner);
  if (name === "lang" || name === "wikt-lang") {
    const parts = inner.split("|");
    return parts.slice(2).join("|") || parts[1] || "";
  }
  return "";
}

function infoboxFacts(inner) {
  const facts = [];
  const lines = inner.split("\n").slice(1);
  for (const line of lines) {
    const m = /^\s*\|\s*([^=|]+?)\s*=\s*([\s\S]*)$/.exec(line);
    if (!m) continue;
    const k = clean(m[1]);
    if (!k || /^(image|caption|alt|name|native_name|imagesize)$/i.test(k)) continue;
    const v = clean(stripInline(m[2]));
    if (!v || v.length > 240) continue;
    facts.push({ k, v });
    if (facts.length >= 12) break;
  }
  return facts;
}

const MEDIA_NS = /^(?:file|image|檔案|文件|图像|圖像|category|分类|分類)\s*:/i;

function scanDelim(s, open, close, on) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith(open, i)) {
      let depth = 1;
      let j = i + open.length;
      while (j < s.length && depth) {
        if (s.startsWith(open, j)) { depth++; j += open.length; continue; }
        if (s.startsWith(close, j)) { depth--; j += close.length; continue; }
        j++;
      }
      out += on(s.slice(i + open.length, Math.max(i + open.length, j - close.length)));
      i = j - 1;
      continue;
    }
    out += s[i];
  }
  return out;
}

function dropBlocks(s) {
  let t = String(s || "");
  t = t.replace(/<gallery\b[^>]*>[\s\S]*?<\/gallery>/gi, " ");
  t = t.replace(/<imagemap\b[^>]*>[\s\S]*?<\/imagemap>/gi, " ");
  t = t.replace(/<ref\b[^>]*\/>/gi, " ");
  t = t.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, " ");
  t = scanDelim(t, "{|", "|}", () => " ");
  t = scanDelim(t, "[[", "]]", (inner) => (MEDIA_NS.test(String(inner).split("|")[0].replace(/_/g, " ").trim()) ? " " : "[[" + inner + "]]"));
  return t;
}

function stripInline(s) {
  let t = xmlText(dropBlocks(s));
  t = t.replace(/\{\{[^{}]*\}\}/g, " ");
  t = scanDelim(t, "[[", "]]", (inner) => {
    if (MEDIA_NS.test(String(inner).split("|")[0].replace(/_/g, " ").trim())) return " ";
    const body = String(inner).split("|");
    const target = (body[0] || "").split("#")[0];
    const label = body.length > 1 ? body.slice(1).join("|") : target;
    return label;
  });
  t = t.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/g, "$1");
  t = t.replace(/\[https?:\/\/[^\]]+\]/g, "");
  t = t.replace(/'{2,}/g, "");
  return clean(t);
}

function linksOf(raw) {
  const links = [];
  const kept = dropBlocks(raw);
  const re = /\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/gi;
  let m;
  while ((m = re.exec(kept))) {
    const title = clean(m[1].replace(/_/g, " "));
    if (!title) continue;
    links.push({ title, anchor: clean(m[2] || ""), t: clean(m[3] || title) });
    if (links.length >= 30) break;
  }
  return links;
}

export function slug(s) {
  const t = String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-+|-+$/g, "");
  return (t || "s").slice(0, 48);
}

/** @returns {{ facts: {k:string,v:string}[], sections: {anchor:string,title:string,paras:{text:string,links:{title:string,anchor:string,t:string}[]}[]}[] }} */
export function parseWiki(src) {
  const facts = [];
  let body = String(src || "").replace(/^\uFEFF/, "");
  if (/^\s*#redirect/i.test(body)) return { facts, sections: [], redirect: true };
  body = scanTemplates(body, (inner) => {
    const name = templateName(inner);
    if (/^infobox\b/.test(name) && facts.length < 12) facts.push(...infoboxFacts(inner).slice(0, 12 - facts.length));
    return keepTemplate(inner);
  });
  body = xmlText(dropBlocks(body));
  const sections = [];
  let cur = { anchor: "0", title: "", paras: [] };
  const pushPara = (raw) => {
    const links = linksOf(raw);
    const text = stripInline(raw);
    if (text.length < 2) return;
    cur.paras.push({ text: text.slice(0, 4000), links });
  };
  for (const line of body.split("\n")) {
    const h = /^(={2,4})\s*(.+?)\s*\1\s*$/.exec(line.trim());
    if (h) {
      if (cur.paras.length || cur.title) sections.push(cur);
      cur = { anchor: slug(h[2]), title: stripInline(h[2]).slice(0, 160), paras: [] };
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    pushPara(line);
    if (cur.paras.length > 80) break;
  }
  if (cur.paras.length || cur.title) sections.push(cur);
  return { facts, sections: sections.filter((s) => s.paras.length || s.title).slice(0, 40) };
}

export function articleUnits(qid, parsed, titleToQ) {
  const q = (title) => {
    if (!titleToQ) return "";
    return titleToQ.get(title) || titleToQ.get(title.toLowerCase()) || "";
  };
  const linkOf = (l) => {
    const id = q(l.title);
    return id ? { k: id, t: l.t || l.title } : null;
  };
  const u = [];
  let n = 0;
  for (const sec of parsed.sections || []) {
    const anchor = sec.anchor && sec.anchor !== "0" ? sec.anchor : "0";
    if (sec.title && anchor !== "0") u.push({ k: `${qid}#${anchor}`, t: sec.title, s: "section" });
    let i = 0;
    for (const p of sec.paras || []) {
      i++;
      n++;
      const links = (p.links || []).map(linkOf).filter(Boolean);
      const unit = { k: `${qid}#${anchor}.${i}`, t: p.text, s: anchor === "0" && !sec.title ? "para" : "para" };
      if (links.length) unit.links = links.slice(0, 12);
      u.push(unit);
      if (n >= 80) return u;
    }
  }
  return u;
}
