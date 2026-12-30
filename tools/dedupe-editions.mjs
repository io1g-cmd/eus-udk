#!/usr/bin/env node
// Group edition folders that carry the same translation. Primaries stay visible.
// Other pinned copies stay on disk and are listed as sources. CAR roots are not touched.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pack = path.join(root, "packs/knowledge-full");
const manPath = path.join(pack, "manifest.json");
const stPath = "/Users/f/Project/NetKeyboard/.cache/phonetic/STCharacters.txt";
const st = new Map();
if (fs.existsSync(stPath)) {
  for (const line of fs.readFileSync(stPath, "utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [s, rest] = line.split("\t");
    if (!s || !rest) continue;
    for (const t of rest.split(" ")) if (t && !st.has(t)) st.set(t, s);
  }
}
const simp = (s) => [...String(s || "")].map((ch) => st.get(ch) || ch).join("");
const norm = (s) => simp(String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replace(/찌/g, "지")).replace(/[^\p{L}]+/gu, "");
const ANCHOR = "Gen.1.1 Gen.1.2 Gen.1.3 Exod.20.13 Ps.23.1 Ps.1.1 Isa.53.5 Matt.1.1 Matt.5.3 Matt.6.9 Mark.1.1 Luke.1.1 John.1.1 John.3.16 Acts.1.1 Rom.1.1 Rom.8.28 1Cor.13.4 Rev.1.1 Rev.22.21".split(" ");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function verseMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length >= 8 && l.endsWith(s)) return true;
  if (s.length >= 12 && s.length >= l.length * 0.8 && l.includes(s)) return true;
  return false;
}
function loadEdition(rel, ent) {
  const file = path.join(pack, ent.file || rel);
  const body = JSON.parse(fs.readFileSync(file, "utf8"));
  const got = {};
  const raw = {};
  if (body.shape !== "archive") {
    for (const c of body.chunks || []) {
      const cf = path.join(pack, rel, ".pkg", "c", c.id);
      if (!fs.existsSync(cf)) continue;
      let chunk;
      try { chunk = JSON.parse(fs.readFileSync(cf, "utf8")); } catch { continue; }
      if (!chunk.pages) continue;
      for (const p of chunk.pages) for (const u of p.u || []) if (u && ANCHOR.includes(u.k) && !got[u.k]) { got[u.k] = norm(u.t); raw[u.k] = String(u.t || "").replace(/\s+/g, " ").trim(); }
    }
  }
  return { rel, file, body, got, raw, id: body.id || rel.split("/").pop() };
}
function sim(a, b) {
  const keys = ANCHOR.filter((k) => a.got[k] && b.got[k]);
  let hit = 0;
  for (const k of keys) if (verseMatch(a.got[k], b.got[k])) hit++;
  return { n: keys.length, hit, ratio: keys.length ? hit / keys.length : 0 };
}
function titleOf(body) {
  return typeof body.title === "string" ? body.title : (body.title && body.title.en) || body.id || "";
}
function score(row) {
  const b = row.body;
  const license = b.license && (b.license.id || b.license.name) ? 1 : 0;
  return (b.units || 0) * 1e12 + ((b.layers || []).length) * 1e9 + license * 1e8 + (b.bytes || 0);
}
function hansScore(text) {
  const s = String(text || "");
  const simpN = (s.match(/[这爱创国门为圣还说会]/g) || []).length;
  const tradN = (s.match(/[這愛創國門為聖還說會]/g) || []).length;
  return simpN - tradN;
}

const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
const rows = [];
for (const [rel, ent] of Object.entries(man.files)) {
  if (!ent.meta || ent.meta.kind !== "edition" || !rel.includes("/bible/")) continue;
  rows.push(loadEdition(rel, ent));
}
const live = rows.filter((r) => r.body.shape !== "archive");
const parent = new Map(live.map((r) => [r.id, r.id]));
const find = (x) => (parent.get(x) === x ? x : parent.set(x, find(parent.get(x))).get(x));
for (let i = 0; i < live.length; i++) {
  for (let j = i + 1; j < live.length; j++) {
    const s = sim(live[i], live[j]);
    const han = /[\u4e00-\u9fff]/.test((live[i].got["John.3.16"] || "") + (live[j].got["John.3.16"] || ""));
    if ((s.n >= 6 && s.ratio >= 0.855) || (han && s.hit >= 11 && s.ratio >= 0.55)) parent.set(find(live[i].id), find(live[j].id));
  }
}
const groups = new Map();
for (const r of live) {
  const g = find(r.id);
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(r);
}
const report = [];
for (const list of groups.values()) {
  list.sort((a, b) => score(b) - score(a));
  const primary = list[0];
  const alts = list.slice(1);
  for (const row of list) {
    delete row.body.role;
    delete row.body.of;
    delete row.body.sources;
  }
  if (alts.length) {
    primary.body.sources = alts.map((a) => ({
      id: a.id,
      title: titleOf(a.body),
      lang: a.body.lang || "",
      units: a.body.units || 0,
      bytes: a.body.bytes || 0,
    }));
    for (const a of alts) {
      a.body.role = "source";
      a.body.of = primary.id;
    }
  }
  const sample = (primary.raw && (primary.raw["Gen.1.1"] || primary.raw["John.1.1"])) || "";
  if (primary.body.lang && String(primary.body.lang).startsWith("zh")) {
    const d = hansScore(sample);
    if (d > 0) { primary.body.lang = "zh-Hans"; primary.body.langName = "简体中文"; }
    else if (d < 0) { primary.body.lang = "zh-Hant"; primary.body.langName = "繁體中文"; }
  }
  report.push({
    id: primary.id,
    title: titleOf(primary.body),
    lang: primary.body.lang,
    units: primary.body.units,
    sources: alts.map((a) => a.id),
  });
}
const shown = [...groups.values()].map((list) => list[0]);
const byTitle = new Map();
for (const row of shown) {
  const key = norm(titleOf(row.body)) + "|" + (row.body.lang || "");
  if (!byTitle.has(key)) byTitle.set(key, []);
  byTitle.get(key).push(row);
}
for (const list of byTitle.values()) {
  if (list.length < 2) continue;
  for (const row of list) {
    const line = (row.raw && row.raw["Gen.1.1"]) || "";
    if (line && !row.body.sub) row.body.sub = line.slice(0, 22);
  }
}
for (const row of rows) {
  const buf = Buffer.from(JSON.stringify(row.body));
  fs.writeFileSync(row.file, buf);
  const ent = man.files[row.rel];
  ent.sha256 = sha(buf);
  ent.size = buf.length;
  if (ent.meta) {
    ent.meta.lang = row.body.lang || ent.meta.lang || "";
    ent.meta.name = row.body.abbrev || ent.meta.name;
  }
}
const catPath = path.join(pack, "catalog.json");
const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
const editions = [];
for (const [rel, ent] of Object.entries(man.files)) {
  if (!ent.meta || ent.meta.kind !== "edition") continue;
  const body = JSON.parse(fs.readFileSync(path.join(pack, ent.file || rel), "utf8"));
  if (body.role === "source") continue;
  editions.push({
    path: rel,
    name: ent.meta.name,
    lang: body.lang || ent.meta.lang,
    license: (body.license && body.license.id) || ent.meta.license || "",
    size: body.bytes || ent.meta.size || 0,
    sources: (body.sources || []).map((s) => s.id),
  });
}
editions.sort((a, b) => a.path.localeCompare(b.path));
cat.editions = editions;
cat.bytes = editions.reduce((n, e) => n + (e.size || 0), 0);
delete cat.excluded;
fs.writeFileSync(catPath, JSON.stringify(cat, null, 1));
fs.writeFileSync(manPath, JSON.stringify(man));
report.sort((a, b) => a.id.localeCompare(b.id));
console.log(JSON.stringify(report.filter((r) => r.sources.length), null, 1));
console.log("shown", editions.length);
