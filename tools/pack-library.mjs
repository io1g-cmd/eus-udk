#!/usr/bin/env node
/**
 * tools/pack-library.mjs — builds EUS Knowledge packs (format eus.library/3) for hub/knowledge.
 *
 *   node tools/pack-library.mjs [--set=starter|full] [--bible[=id,id…]] [--wiki=N] [--wiki-zh=N]
 *       [--out=dir] [--src=biblemax dir] [--dump=bz2] [--rate-ms=1100] [--chunk-kb=64] [--refresh]
 *
 * Paths have no extensions. A directory node keeps its JSON body in <node>/.body.
 * Payload of an edition is <edition>/.pkg/toc and <edition>/.pkg/c/<chunk>.
 * manifest.json maps each hub-relative path to {file, sha256, size, seed, meta}.
 * seed:true is the catalog (shelves, works, editions, tocs). Chunks are seed:false.
 * Every edition folder under the corpus is packed. The license rides on the edition.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { spawn, spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { parseWiki, articleUnits } from "./wiki-text.mjs";

const ARGS = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  return m ? [m[1], m[2] === undefined ? "1" : m[2]] : [a, "1"];
}));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(ARGS.out || path.join(ROOT, "packs", "knowledge"));
const SRC = path.resolve(ARGS.src || "/Users/f/Project/biblemax");
const RAW = path.join(SRC, "corpus", "raw");
const CHUNK = (Number(ARGS["chunk-kb"]) || 64) * 1024;
const FORMAT = "eus.library/3";
const SET = ARGS.set || "";
const CATALOG_ONLY = SET === "starter" || ARGS.catalog === "1";
const STARTER_IDS = ["en-kjv", "en-web", "zh-cuv", "zh-cuvs"];
const CACHE = path.join(ROOT, "packs", ".cache");
const logp = (s) => {
  console.log(s);
  try { fs.appendFileSync("/tmp/library-bench/progress.log", new Date().toISOString() + " " + s + "\n"); } catch { /* progress log is optional */ }
};
const OPENER = ["hub", "engine", "knowledge"];
const PLACE = { bible: ["religion", "christianity"], wiki: ["reference", "encyclopedias"] };
const SHELVES = [
  { path: ["religion"], order: 1, icon: "📖", name: { en: "Religion", "zh-Hant": "宗教", "zh-Hans": "宗教" }, description: { en: "Sacred texts and traditions", "zh-Hant": "經典與傳統", "zh-Hans": "经典与传统" } },
  { path: ["religion", "christianity"], order: 1, icon: "✝", name: { en: "Christianity", "zh-Hant": "基督教", "zh-Hans": "基督教" }, description: { en: "Christian scripture", "zh-Hant": "基督教經典", "zh-Hans": "基督教经典" } },
  { path: ["reference"], order: 2, icon: "📚", name: { en: "Reference", "zh-Hant": "參考", "zh-Hans": "参考" }, description: { en: "Works for looking things up", "zh-Hant": "查考用的著作", "zh-Hans": "查考用的著作" } },
  { path: ["reference", "encyclopedias"], order: 1, icon: "📚", name: { en: "Encyclopedias", "zh-Hant": "百科全書", "zh-Hans": "百科全书" }, description: { en: "Surveys of knowledge", "zh-Hant": "知識的總覽", "zh-Hans": "知识的总览" } },
];
const LANG_NAME = {
  en: "English", "zh-Hant": "繁體中文", "zh-Hans": "简体中文", lzh: "Classical Chinese",
  he: "Hebrew", grc: "Ancient Greek", zh: "中文",
};
let MAN = { format: FORMAT, prefix: ["hub", "engine", "knowledge"], files: {} };
const NOW = new Date().toISOString();

// ---- books --------------------------------------------------------------------------------
// USFM code | OSIS | English | 和合本 | 和合本(简) | 思高 | Hebrew. Rows follow the Catholic canon so
// each source's own order decides its TOC; deuterocanon rows only exist where a source has them.
const BOOK_ROWS = `GEN|Gen|Genesis|創世記|创世记|創世紀|בראשית
EXO|Exod|Exodus|出埃及記|出埃及记|出谷紀|שמות
LEV|Lev|Leviticus|利未記|利未记|肋未紀|ויקרא
NUM|Num|Numbers|民數記|民数记|戶籍紀|במדבר
DEU|Deut|Deuteronomy|申命記|申命记|申命紀|דברים
JOS|Josh|Joshua|約書亞記|约书亚记|若蘇厄書|יהושע
JDG|Judg|Judges|士師記|士师记|民長紀|שופטים
RUT|Ruth|Ruth|路得記|路得记|盧德傳|רות
1SA|1Sam|1 Samuel|撒母耳記上|撒母耳记上|撒慕爾紀上|שמואל א
2SA|2Sam|2 Samuel|撒母耳記下|撒母耳记下|撒慕爾紀下|שמואל ב
1KI|1Kgs|1 Kings|列王紀上|列王纪上|列王紀上|מלכים א
2KI|2Kgs|2 Kings|列王紀下|列王纪下|列王紀下|מלכים ב
1CH|1Chr|1 Chronicles|歷代志上|历代志上|編年紀上|דברי הימים א
2CH|2Chr|2 Chronicles|歷代志下|历代志下|編年紀下|דברי הימים ב
EZR|Ezra|Ezra|以斯拉記|以斯拉记|厄斯德拉上|עזרא
NEH|Neh|Nehemiah|尼希米記|尼希米记|厄斯德拉下|נחמיה
TOB|Tob|Tobit|||多俾亞傳|
JDT|Jdt|Judith|||友弟德傳|
EST|Esth|Esther|以斯帖記|以斯帖记|艾斯德爾傳|אסתר
1MA|1Macc|1 Maccabees|||瑪加伯上|
2MA|2Macc|2 Maccabees|||瑪加伯下|
JOB|Job|Job|約伯記|约伯记|約伯傳|איוב
PSA|Ps|Psalms|詩篇|诗篇|聖詠集|תהלים
PRO|Prov|Proverbs|箴言|箴言|箴言|משלי
ECC|Eccl|Ecclesiastes|傳道書|传道书|訓道篇|קהלת
SNG|Song|Song of Solomon|雅歌|雅歌|雅歌|שיר השירים
WIS|Wis|Wisdom|||智慧篇|
SIR|Sir|Sirach|||德訓篇|
ISA|Isa|Isaiah|以賽亞書|以赛亚书|依撒意亞|ישעיהו
JER|Jer|Jeremiah|耶利米書|耶利米书|耶肋米亞|ירמיהו
LAM|Lam|Lamentations|耶利米哀歌|耶利米哀歌|耶肋米亞哀歌|איכה
BAR|Bar|Baruch|||巴路克|
1ES|1Esd|1 Esdras||||
3MA|3Macc|3 Maccabees||||
4MA|4Macc|4 Maccabees||||
ODE|Ode|Odes||||
PSS|PsSol|Psalms of Solomon||||
EJE|EpJer|Epistle of Jeremiah||||
SUS|Sus|Susanna||||
BEL|Bel|Bel and the Dragon||||
ESB|EsdB|Esdras B||||
EZK|Ezek|Ezekiel|以西結書|以西结书|厄則克耳|יחזקאל
DAN|Dan|Daniel|但以理書|但以理书|達尼爾|דניאל
HOS|Hos|Hosea|何西阿書|何西阿书|歐瑟亞|הושע
JOL|Joel|Joel|約珥書|约珥书|岳厄爾|יואל
AMO|Amos|Amos|阿摩司書|阿摩司书|亞毛斯|עמוס
OBA|Obad|Obadiah|俄巴底亞書|俄巴底亚书|亞北底亞|עובדיה
JON|Jonah|Jonah|約拿書|约拿书|約納|יונה
MIC|Mic|Micah|彌迦書|弥迦书|米該亞|מיכה
NAM|Nah|Nahum|那鴻書|那鸿书|納鴻|נחום
HAB|Hab|Habakkuk|哈巴谷書|哈巴谷书|哈巴谷|חבקוק
ZEP|Zeph|Zephaniah|西番雅書|西番雅书|索福尼亞|צפניה
HAG|Hag|Haggai|哈該書|哈该书|哈蓋|חגי
ZEC|Zech|Zechariah|撒迦利亞書|撒迦利亚书|匝加利亞|זכריה
MAL|Mal|Malachi|瑪拉基書|玛拉基书|瑪拉基亞|מלאכי
MAT|Matt|Matthew|馬太福音|马太福音|瑪竇福音|
MRK|Mark|Mark|馬可福音|马可福音|馬爾谷福音|
LUK|Luke|Luke|路加福音|路加福音|路加福音|
JHN|John|John|約翰福音|约翰福音|若望福音|
ACT|Acts|Acts|使徒行傳|使徒行传|宗徒大事錄|
ROM|Rom|Romans|羅馬書|罗马书|羅馬人書|
1CO|1Cor|1 Corinthians|哥林多前書|哥林多前书|格林多前書|
2CO|2Cor|2 Corinthians|哥林多後書|哥林多后书|格林多後書|
GAL|Gal|Galatians|加拉太書|加拉太书|迦拉達書|
EPH|Eph|Ephesians|以弗所書|以弗所书|厄弗所書|
PHP|Phil|Philippians|腓立比書|腓立比书|斐理伯書|
COL|Col|Colossians|歌羅西書|歌罗西书|哥羅森書|
1TH|1Thess|1 Thessalonians|帖撒羅尼迦前書|帖撒罗尼迦前书|得撒洛尼前書|
2TH|2Thess|2 Thessalonians|帖撒羅尼迦後書|帖撒罗尼迦后书|得撒洛尼後書|
1TI|1Tim|1 Timothy|提摩太前書|提摩太前书|弟茂德前書|
2TI|2Tim|2 Timothy|提摩太後書|提摩太后书|弟茂德後書|
TIT|Titus|Titus|提多書|提多书|弟鐸書|
PHM|Phlm|Philemon|腓利門書|腓利门书|費肋孟書|
HEB|Heb|Hebrews|希伯來書|希伯来书|希伯來書|
JAS|Jas|James|雅各書|雅各书|雅各伯書|
1PE|1Pet|1 Peter|彼得前書|彼得前书|伯多祿前書|
2PE|2Pet|2 Peter|彼得後書|彼得后书|伯多祿後書|
1JN|1John|1 John|約翰一書|约翰一书|若望一書|
2JN|2John|2 John|約翰二書|约翰二书|若望二書|
3JN|3John|3 John|約翰三書|约翰三书|若望三書|
JUD|Jude|Jude|猶大書|犹大书|猶達書|
REV|Rev|Revelation|啟示錄|启示录|若望默示錄|`;
const BOOKS = BOOK_ROWS.split("\n").map((l, i) => {
  const [code, osis, en, cuv, cuvs, sb, he] = l.split("|");
  return { code, osis, en, cuv, cuvs, sb, he, i, nt: i >= BOOK_ROWS.split("\n").findIndex((x) => x.startsWith("MAT|")) };
});
const BY_CODE = new Map(BOOKS.map((b) => [b.code, b]));
const BY_OSIS = new Map(BOOKS.map((b) => [b.osis, b]));
const scrollName = (en) => en.replace(/^1 /, "I ").replace(/^2 /, "II ").replace(/^3 /, "III ").replace(/^Revelation$/, "Revelation of John");
const BY_SCROLL = new Map(BOOKS.map((b) => [scrollName(b.en), b]));
const TANAKH = [
  ["TORAH", "תורה · Torah", "GEN EXO LEV NUM DEU"],
  ["NEVIIM", "נביאים · Nevi'im", "JOS JDG 1SA 2SA 1KI 2KI ISA JER EZK HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL"],
  ["KETUVIM", "כתובים · Ketuvim", "PSA PRO JOB SNG RUT LAM ECC EST DAN EZR NEH 1CH 2CH"],
];

// ---- sources ------------------------------------------------------------------------------
const rd = (rel) => fs.readFileSync(path.join(RAW, rel), "utf8").replace(/^\uFEFF/, "");
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function fromCsv(rel) {
  const rows = parseCsv(rd(rel));
  const out = [];
  for (const r of rows.slice(1)) {
    if (r.length < 4) continue;
    const b = BY_SCROLL.get(r[0]);
    if (!b) throw new Error(rel + ": unknown book " + r[0]);
    out.push({ b: b.code, c: +r[1], v: +r[2], t: r.slice(3).join(",") });
  }
  return out;
}
function fromScrollJson(rel) {
  const rows = JSON.parse(rd(rel)).resultset.row;
  const DEUT = new Set("TOB JDT 1MA 2MA WIS SIR BAR 1ES 3MA 4MA ODE PSS EJE SUS BEL ESB".split(" "));
const order = BOOKS.filter((b) => !DEUT.has(b.code));
  return rows.map(({ field: [, b, c, v, t] }) => ({ b: order[b - 1].code, c, v, t }));
}
function fromMidvash(rel) {
  const out = [];
  for (const bk of JSON.parse(rd(rel)).books) {
    const b = BY_OSIS.get(bk.book);
    if (!b) throw new Error(rel + ": unknown book " + bk.book);
    for (const ch of bk.chapters) for (const v of ch.verses) out.push({ b: b.code, c: ch.chapter, v: v.number, t: v.text });
  }
  return out;
}
function fromJsonl(rel) {
  return rd(rel).split("\n").filter(Boolean).map((l) => {
    const j = JSON.parse(l);
    return { b: j.code, c: j.chapter, v: j.verse, t: j.text };
  });
}
const SBL_FILES = "Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev".split(" ");
const SBL_TITLES = new Map();
function fromSblgnt() {
  const out = [];
  for (const f of SBL_FILES) {
    const lines = rd(`el/el-sblgnt/data/sblgnt/text/${f}.txt`).split("\n");
    const b = BY_OSIS.get(f);
    SBL_TITLES.set(b.code, clean(lines[0]));
    for (const l of lines.slice(1)) {
      const m = /^\S+ (\d+):(\d+)\t(.*)$/.exec(l);
      if (m) out.push({ b: b.code, c: +m[1], v: +m[2], t: m[3] });
    }
  }
  return out;
}
const LXX_FILE = {
  "01.Genesis.txt": "GEN", "02.Exodus.txt": "EXO", "03.Leviticus.txt": "LEV", "04.Numeri.txt": "NUM", "05.Deuteronomium.txt": "DEU",
  "06.Josue.txt": "JOS", "08.Judices.txt": "JDG", "10.Ruth.txt": "RUT", "11.Regnorum_I.txt": "1SA", "12.Regnorum_II.txt": "2SA",
  "13.Regnorum_III.txt": "1KI", "14.Regnorum_IV.txt": "2KI", "15.Paralipomenon_I.txt": "1CH", "16.Paralipomenon_II.txt": "2CH",
  "17.Esdras_A.txt": "1ES", "18.Esdras_B.txt": "ESB", "19.Esther.txt": "EST", "20.Judith.txt": "JDT", "21.Tobias.txt": "TOB",
  "23.Machabaeorum_i.txt": "1MA", "24.Machabaeorum_ii.txt": "2MA", "25.Machabaeorum_iii.txt": "3MA", "26.Machabaeorum_iv.txt": "4MA",
  "27.Psalmi.txt": "PSA", "28.Odae.txt": "ODE", "29.Proverbia.txt": "PRO", "31.Canticum.txt": "SNG", "32.Job.txt": "JOB",
  "33.Sapientia_Salomonis.txt": "WIS", "34.Ecclesiasticus.txt": "SIR", "35.Psalmi_Salomonis.txt": "PSS", "36.Osee.txt": "HOS",
  "37.Amos.txt": "AMO", "38.Michaeas.txt": "MIC", "39.Joel.txt": "JOL", "40.Abdias.txt": "OBA", "41.Jonas.txt": "JON",
  "42.Nahum.txt": "NAM", "43.Habacuc.txt": "HAB", "44.Sophonias.txt": "ZEP", "45.Aggaeus.txt": "HAG", "46.Zacharias.txt": "ZEC",
  "47.Malachias.txt": "MAL", "48.Isaias.txt": "ISA", "49.Jeremias.txt": "JER", "50.Baruch.txt": "BAR",
  "51.Threni_seu_Lamentationes.txt": "LAM", "52.Epistula_Jeremiae.txt": "EJE", "53.Ezechiel.txt": "EZK",
  "55.Susanna_Theodotionis_versio.txt": "SUS", "57.Daniel_Theodotionis_versio.txt": "DAN", "59.Bel_et_Draco_Theodotionis_versio.txt": "BEL",
};
function fromLxx() {
  const out = [];
  for (const [file, code] of Object.entries(LXX_FILE)) {
    let cur = "", words = [];
    const flush = () => {
      const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(cur);
      if (m && words.length) out.push({ b: code, c: +m[2], v: +m[3], t: words.join(" ") });
      words = [];
    };
    for (const line of rd("el/el-lxx/data/" + file).split("\n")) {
      const s = line.trim();
      const i = s.indexOf(" ");
      if (i < 1) continue;
      const id = s.slice(0, i);
      if (id !== cur) { flush(); cur = id; }
      const w = s.slice(i + 1).trim();
      if (w) words.push(w);
    }
    flush();
  }
  return out;
}
const TR_FILE = {
  MT: "MAT", MR: "MRK", LU: "LUK", JOH: "JHN", AC: "ACT", RO: "ROM", "1CO": "1CO", "2CO": "2CO", GA: "GAL", EPH: "EPH",
  PHP: "PHP", COL: "COL", "1TH": "1TH", "2TH": "2TH", "1TI": "1TI", "2TI": "2TI", TIT: "TIT", PHM: "PHM", HEB: "HEB",
  JAS: "JAS", "1PE": "1PE", "2PE": "2PE", "1JO": "1JN", "2JO": "2JN", "3JO": "3JN", JUDE: "JUD", RE: "REV",
};
function fromTr() {
  const out = [];
  for (const [file, code] of Object.entries(TR_FILE)) {
    let heading = "";
    for (const line of rd("el/el-tr1550/unicode/" + file + ".txt").split("\n")) {
      const s = line.trim();
      if (!s) continue;
      const h = /^\[(.+)\]$/.exec(s);
      if (h) { heading = clean(h[1]); continue; }
      const m = /^(\d+):(\d+)\s+(.*)$/.exec(s);
      if (!m) continue;
      const u = { b: code, c: +m[1], v: +m[2], t: m[3] };
      if (heading) { u.h = heading; heading = ""; }
      out.push(u);
    }
  }
  return out;
}
const fixHebrew = (t) => t.replace(/ ־ /g, "־").replace(/\s+׃/g, "׃");
/** WEB carries footnotes inline as {…}; they become the unit's notes. */
function splitNotes(u) {
  const f = [];
  const t = u.t.replace(/\\"/g, '"').replace(/\{([^{}]*)\}/g, (_, n) => { f.push(clean(n)); return ""; });
  u.t = t;
  return f.length ? Object.assign(u, { t, f }) : u;
}
/** 【…】 at the head of a verse is an editor's section heading, not scripture. */
function splitHeading(u) {
  const m = /^【([^】]+)】\s*(.*)$/.exec(u.t);
  return m ? Object.assign(u, { h: m[1], t: m[2] }) : u;
}

const PD = (note) => ({ id: "public-domain", name: "Public domain", note });
const SRC_SCROLL = { name: "scrollmapper/bible_databases", url: "https://github.com/scrollmapper/bible_databases" };
const BIBLE = [
  { id: "en-kjv", title: "King James Version", abbr: "KJV", lang: "en", year: 1769, load: () => fromScrollJson("en/en-kjv/t_kjv.json"),
    expect: /created the heaven and the earth/, license: PD("Public domain outside the UK; Crown letters patent apply in the UK."), source: SRC_SCROLL },
  { id: "en-web", title: "World English Bible", abbr: "WEB", lang: "en", year: 2000, load: () => fromScrollJson("en/en-web/t_web.json").map(splitNotes),
    expect: /God.*created the heavens/, license: PD("Dedicated to the public domain by its translators; 'World English Bible' is a trademark."), source: SRC_SCROLL },
  { id: "en-asv", title: "American Standard Version", abbr: "ASV", lang: "en", year: 1901, load: () => fromCsv("en/en-asv-csv/ASV.csv"),
    expect: /created the heavens/, license: PD(), source: SRC_SCROLL },
  { id: "en-ylt", title: "Young's Literal Translation", abbr: "YLT", lang: "en", year: 1898, load: () => fromCsv("en/en-ylt-csv/YLT.csv"),
    expect: /God's preparing/, license: PD(), source: SRC_SCROLL },
  { id: "en-darby", title: "Darby Translation", abbr: "Darby", lang: "en", year: 1890, load: () => fromCsv("en/en-darby-csv/Darby.csv"),
    expect: /created the heavens/, license: PD(), source: SRC_SCROLL },
  { id: "en-bbe", title: "Bible in Basic English", abbr: "BBE", lang: "en", year: 1965, load: () => fromCsv("en/en-bbe-csv/BBE.csv"),
    expect: /At the first God made/, license: PD("Distributed as public domain (CrossWire); not renewed in the US."), source: SRC_SCROLL },
  { id: "en-bsb", title: "Berean Standard Bible", abbr: "BSB", lang: "en", year: 2023, load: () => fromCsv("en/en-bsb/BSB.csv"),
    expect: /created the heavens/, license: PD("Dedicated to the public domain on 30 April 2023."), source: SRC_SCROLL },
  { id: "zh-cuv", title: "和合本", sub: "Chinese Union Version (Traditional)", abbr: "和合本", lang: "zh-Hant", year: 1919, names: "cuv",
    load: () => fromMidvash("zh/zh-cuv-midvash/cuv.json").map(splitHeading), expect: /創造/,
    license: PD("1919; public domain in most jurisdictions. Hong Kong Bible Society claims rights in some regions."), source: { name: "midvash/bible-data", url: "https://github.com/midvash/bible-data" } },
  { id: "zh-cuvs", title: "和合本（简体）", sub: "Chinese Union Version (Simplified)", abbr: "和合本简", lang: "zh-Hans", year: 1919, names: "cuvs",
    load: () => fromMidvash("zh/zh-cuvs-midvash/cuvs.json").map(splitHeading), expect: /创造/,
    license: PD("1919; public domain in most jurisdictions. Hong Kong Bible Society claims rights in some regions."), source: { name: "midvash/bible-data", url: "https://github.com/midvash/bible-data" } },
  { id: "zh-cuvl", title: "文理和合譯本", sub: "Chinese Union Version (Classical / Wenli)", abbr: "文理", lang: "lzh", year: 1919, names: "cuv",
    load: () => fromCsv("zh/zh-cuvl/ChiUnL.csv").map(splitHeading), expect: /上帝創造天地/, license: PD(), source: SRC_SCROLL },
  { id: "he-wlc", title: "תנ״ך · Westminster Leningrad Codex", sub: "Hebrew Bible (WLC 4.x)", abbr: "WLC", lang: "he", dir: "rtl", names: "he", tanakh: true, map: "wlc-kjv", morph: "wlc",
    load: () => fromJsonl("he/he-wlc-jsonl/wlc.jsonl").map((u) => Object.assign(u, { t: fixHebrew(u.t) })), expect: /^ב[\u0591-\u05C7]*ְ?[\u0591-\u05C7]*ר/,
    license: PD("The WLC text is public domain."), source: { name: "Westminster Leningrad Codex via crizin/bible-db; WLC→KJV verse map from openscriptures/morphhb", url: "https://github.com/openscriptures/morphhb" } },
  { id: "el-sblgnt", title: "SBL Greek New Testament", abbr: "SBLGNT", lang: "grc", year: 2010, names: "sbl", load: fromSblgnt, expect: /Βίβλος γενέσεως/, at: "MAT.1.1",
    license: { id: "CC-BY-4.0", name: "Creative Commons Attribution 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
    attribution: "SBL Greek New Testament. Copyright © 2010 Society of Biblical Literature and Logos Bible Software.",
    source: { name: "LogosBible/SBLGNT", url: "https://github.com/LogosBible/SBLGNT" } },
  { id: "el-byz", title: "Byzantine Textform 2018", sub: "Robinson–Pierpont", abbr: "BYZ", lang: "grc", year: 2018, names: "sbl",
    load: () => fromJsonl("el/el-byz/byz.jsonl").map((u) => Object.assign(u, { t: u.t.replace(/¶/g, "") })), expect: /Βίβλος γενέσεως/, at: "MAT.1.1",
    license: PD("Released to the public domain by Robinson and Pierpont."), source: { name: "Byzantine RP2018 via crizin/bible-db", url: "https://github.com/byztxt/byzantine-majority-text" }, morph: "byz" },
  { id: "el-lxx", title: "Septuagint (Swete)", abbr: "LXX", lang: "grc", year: 1894, map: "wlc-kjv",
    load: fromLxx, expect: /ἐποίησεν/,
    license: { id: "CC-BY-SA-4.0", name: "Creative Commons Attribution-ShareAlike 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", note: "Swete's edition is public domain; this digital text is CC BY-SA 4.0." },
    attribution: "The Old Testament in Greek According to the Septuagint, Henry Barclay Swete. Digital text © the editors of github.com/nathans/lxx-swete, CC BY-SA 4.0, from the Open Greek and Latin Project.",
    source: { name: "nathans/lxx-swete", url: "https://github.com/nathans/lxx-swete" } },
  { id: "el-tr1550", title: "Textus Receptus (Stephanus 1550)", abbr: "TR1550", lang: "grc", year: 1550,
    load: fromTr, expect: /βιβλος γενεσεως/, at: "MAT.1.1",
    license: PD("Stephanus 1550 is public domain."), source: { name: "byztxt/greektext-stephens", url: "https://github.com/byztxt/greektext-stephens" } },
];
const GROUP_TITLES = {
  en: ["Old Testament", "New Testament"], "zh-Hant": ["舊約", "新約"], lzh: ["舊約", "新約"], "zh-Hans": ["旧约", "新约"], grc: ["Παλαιὰ Διαθήκη", "Καινὴ Διαθήκη"],
};
const NUM_TITLE = { "zh-Hant": (b, c) => (b === "PSA" ? `第 ${c} 篇` : `第 ${c} 章`), "zh-Hans": (b, c) => (b === "PSA" ? `第 ${c} 篇` : `第 ${c} 章`), lzh: (b, c) => (b === "PSA" ? `第 ${c} 篇` : `第 ${c} 章`) };

function bookTitle(spec, code) {
  const b = BY_CODE.get(code);
  if (spec.names === "sbl") return SBL_TITLES.get(code) || b.en;
  return (spec.names && b[spec.names]) || b.en;
}

/** WLC verse map: native Hebrew reference → KJV reference, as alignment keys. */
function verseMap() {
  const xml = rd("he/he-wlc-morph/wlc/VerseMap.xml");
  const map = new Map();
  for (const m of xml.matchAll(/<verse wlc="([^"]+)" kjv="([^"]+)"/g)) map.set(m[1], m[2]);
  return map;
}
function profile(units) {
  const p = new Map();
  for (const u of units) {
    const b = p.get(u.b) || p.set(u.b, new Map()).get(u.b);
    b.set(u.c, Math.max(b.get(u.c) || 0, u.v));
  }
  const out = new Map();
  for (const [b, m] of p) out.set(b, [...m.entries()].map(([c, n]) => c + ":" + n).join(","));
  return out;
}

// ---- writing ------------------------------------------------------------------------------
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const relPosix = (rel) => rel.split(path.sep).join("/");
function putBytes(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return { b: buf.length, h: sha(buf) };
}
function put(file, obj) { return putBytes(file, Buffer.from(JSON.stringify(obj))); }
function forgetPrefix(rel) {
  for (const k of Object.keys(MAN.files)) if (k === rel || k.startsWith(rel + "/")) delete MAN.files[k];
}
function remember(rel, file, hash, size, meta, seed) {
  MAN.files[rel] = { file, sha256: hash, size, seed: !!seed, meta };
}
function writeNode(rel, body, meta) {
  const disk = relPosix(rel) + "/.body";
  const f = put(path.join(OUT, rel, ".body"), body);
  remember(relPosix(rel), disk, f.h, f.b, meta, true);
  return f;
}
function enOf(v) { return v && typeof v === "object" ? (v.en || "") : String(v || ""); }
function writeShelves() {
  for (const s of SHELVES) {
    const rel = s.path.join("/");
    const body = { name: s.name, description: s.description, order: s.order, icon: s.icon };
    writeNode(rel, body, { kind: "shelf", opener: OPENER, name: enOf(s.name) });
  }
}
/** Chunks never span a group (book / letter), and close once they pass the size target. */
function chunkPages(pages, idOf) {
  const chunks = [];
  let cur = null;
  for (const p of pages) {
    const size = Buffer.byteLength(JSON.stringify(p));
    if (!cur || cur.group !== p.group || cur.size + size > CHUNK) {
      cur = { group: p.group, pages: [], size: 0 };
      chunks.push(cur);
    }
    cur.pages.push(p);
    cur.size += size;
  }
  for (const c of chunks) c.id = idOf(c);
  return chunks;
}
function editionRel(workId, verId) {
  return [...(PLACE[workId] || []), workId, verId].join("/");
}
function writeLayer(rel, layer) {
  const base = rel + "/.layers/" + layer.id;
  const pages = [...layer.pages.entries()].filter(([, e]) => e && Object.keys(e).length);
  let total = 0;
  for (const [, entries] of pages) total += Buffer.byteLength(JSON.stringify(entries));
  const body = { id: layer.id, title: layer.title, kind: layer.kind, by: "edition", scope: "edition" };
  if (layer.license) body.license = layer.license;
  if (total < 180000) {
    body.entries = {};
    for (const [, entries] of pages) Object.assign(body.entries, entries);
  } else {
    body.chunks = [];
    for (const [pid, entries] of pages) {
      const crel = base + "/.pkg/c/" + pid;
      const buf = Buffer.from(JSON.stringify({ entries }));
      const f = CATALOG_ONLY ? { b: buf.length, h: sha(buf) } : putBytes(path.join(OUT, rel, ".layers", layer.id, ".pkg", "c", pid), buf);
      if (!CATALOG_ONLY) remember(crel, crel, f.h, f.b, { kind: "data", mime: "application/json" }, false);
      body.chunks.push({ id: pid, sha256: f.h, size: f.b });
    }
  }
  writeNode(base, body, { kind: "layer", opener: OPENER, name: layer.id, layer: layer.kind });
  return layer.id;
}
function writeEdition(work, ver, pages, nodes, alias) {
  const rel = editionRel(work.id, ver.id);
  forgetPrefix(rel);
  const dir = path.join(OUT, rel);
  fs.rmSync(dir, { recursive: true, force: true });
  const chunks = chunkPages(pages, ver.chunkId);
  const at = new Map();
  const listed = [];
  const dataMeta = { kind: "data", mime: "application/json" };
  for (const c of chunks) {
    const body = { v: ver.id, c: c.id, pages: c.pages.map(({ group, ...p }) => p) };
    const crel = rel + "/.pkg/c/" + c.id;
    const buf = Buffer.from(JSON.stringify(body));
    const f = CATALOG_ONLY ? { b: buf.length, h: sha(buf) } : putBytes(path.join(dir, ".pkg", "c", c.id), buf);
    if (!CATALOG_ONLY) remember(crel, crel, f.h, f.b, dataMeta, false);
    listed.push({ id: c.id, sha256: f.h, size: f.b });
    for (const p of c.pages) at.set(p.id, c.id);
  }
  const mark = (list) => { for (const n of list) { if (n.kids) mark(n.kids); else n.c = at.get(n.id); } };
  mark(nodes);
  const tocRel = rel + "/.pkg/toc";
  const toc = put(path.join(dir, ".pkg", "toc"), { format: FORMAT, v: ver.id, nodes, alias });
  remember(tocRel, tocRel, toc.h, toc.b, dataMeta, true);
  const units = pages.reduce((n, p) => n + p.u.length, 0);
  const bytes = listed.reduce((n, c) => n + c.size, 0) + toc.b;
  const layerIds = [];
  for (const layer of ver.layers || []) if (layer.pages && layer.pages.size) layerIds.push(writeLayer(rel, layer));
  const edition = {
    format: FORMAT, work: work.id, id: ver.id, title: ver.title, sub: ver.sub, abbrev: ver.abbr, lang: ver.lang, langName: LANG_NAME[ver.lang] || ver.lang, dir: ver.dir || "ltr",
    year: ver.year, license: ver.license, attribution: ver.attribution, source: ver.source, made: NOW,
    pages: pages.length, units, bytes, chunks: listed, map: ver.map, shape: ver.shape, layers: layerIds.length ? layerIds : undefined,
  };
  for (const k of Object.keys(edition)) if (edition[k] === undefined) delete edition[k];
  writeNode(rel, edition, {
    kind: "edition", opener: OPENER, name: ver.abbr || ver.title || ver.id,
    lang: ver.lang, license: (ver.license && ver.license.id) || "", size: bytes,
  });
  console.log(`  ${rel}: ${pages.length} pages, ${units} units, ${chunks.length} chunks, ${(bytes / 1048576).toFixed(2)} MB`);
  return { id: ver.id, title: ver.title, sub: ver.sub, abbrev: ver.abbr, lang: ver.lang, license: ver.license && ver.license.id, bytes, chunks: listed.length };
}
function writeWork(work) {
  const rel = [...(PLACE[work.id] || []), work.id].join("/");
  const title = enOf(work.doc.title) || work.id;
  const f = writeNode(rel, work.doc, { kind: "work", opener: OPENER, name: title, scheme: work.doc.scheme || "" });
  return { p: rel + "/.body", ...f, rel, title: work.doc.title };
}
const writeVersion = writeEdition;

function wikiDoc() {
  return {
    format: FORMAT, id: "wiki", labels: false, shape: "article", scheme: "entry",
    title: { en: "Wikipedia", "zh-Hant": "維基百科", "zh-Hans": "维基百科" },
    description: { en: "Encyclopedia articles aligned by Wikidata item. Text is CC BY-SA.", "zh-Hant": "以維基數據條目對齊的百科。文字為 CC BY-SA。", "zh-Hans": "以维基数据条目对齐的百科。文字为 CC BY-SA。" },
    structure: "An article's entry key is its Wikidata QID. Sections use QID#anchor and paragraphs QID#anchor.n. The same QID lines up editions.",
    orders: [{ id: "topic", title: { en: "By topic", "zh-Hant": "依主題", "zh-Hans": "依主题" }, kind: "list" }],
    layers: [],
  };
}
function adoptWikiV1() {
  const v1 = path.join(OUT, "wiki", "simple-lite");
  if (!fs.existsSync(path.join(v1, "toc.json"))) return false;
  const toc = JSON.parse(fs.readFileSync(path.join(v1, "toc.json"), "utf8"));
  toc.format = FORMAT;
  const old = JSON.parse(fs.readFileSync(path.join(v1, "version.json"), "utf8"));
  const rel = editionRel("wiki", old.id);
  forgetPrefix(rel);
  const dir = path.join(OUT, rel);
  fs.rmSync(dir, { recursive: true, force: true });
  const dataMeta = { kind: "data", mime: "application/json" };
  const order = new Map((old.chunks || []).map((c, i) => [c.id, i]));
  const names = fs.readdirSync(path.join(v1, "c")).filter((n) => n.endsWith(".json"));
  names.sort((a, b) => (order.get(a.replace(/\.json$/, "")) ?? 0) - (order.get(b.replace(/\.json$/, "")) ?? 0));
  const listed = [];
  for (const name of names) {
    const id = name.replace(/\.json$/, "");
    const buf = fs.readFileSync(path.join(v1, "c", name));
    const crel = rel + "/.pkg/c/" + id;
    const f = CATALOG_ONLY ? { b: buf.length, h: sha(buf) } : putBytes(path.join(dir, ".pkg", "c", id), buf);
    if (!CATALOG_ONLY) remember(crel, crel, f.h, f.b, dataMeta, false);
    listed.push({ id, sha256: f.h, size: f.b });
  }
  const tocPut = put(path.join(dir, ".pkg", "toc"), toc);
  remember(rel + "/.pkg/toc", rel + "/.pkg/toc", tocPut.h, tocPut.b, dataMeta, true);
  const bytes = listed.reduce((n, c) => n + c.size, 0) + tocPut.b;
  writeNode(rel, {
    format: FORMAT, work: "wiki", id: old.id, title: old.title, sub: old.sub, abbrev: old.abbr,
    lang: old.lang, dir: old.dir || "ltr", license: old.license, attribution: old.attribution, source: old.source,
    made: NOW, pages: old.pages, units: old.units, bytes, chunks: listed,
  }, { kind: "edition", opener: OPENER, name: old.abbr || old.id, lang: old.lang, license: (old.license && old.license.id) || "", size: bytes });
  writeWork({ id: "wiki", doc: wikiDoc() });
  console.log(`  adopted ${rel}: ${listed.length} chunks, ${(bytes / 1048576).toFixed(2)} MB`);
  return true;
}

// ---- Bible --------------------------------------------------------------------------------
const T0 = -188628912000;
const YEAR = Math.round(365.25 * 86400);
const tsYear = (y) => T0 + Math.round(Number(y) * YEAR);
const ERA = [
  ["creation", "Creation", "創造", "创造"], ["patriarchs", "Patriarchs", "列祖", "列祖"], ["exodus", "Exodus", "出埃及", "出埃及"],
  ["conquest", "Conquest", "征服", "征服"], ["judges", "Judges", "士師", "士师"], ["united", "United kingdom", "聯合王國", "联合王国"],
  ["divided", "Divided kingdom", "分國", "分国"], ["exile", "Exile", "被擄", "被掳"], ["return", "Return", "歸回", "归回"],
  ["between", "Between the testaments", "兩約之間", "两约之间"], ["gospel", "Gospel", "福音", "福音"], ["church", "Early church", "初期教會", "初期教会"],
];
const ANCHORS = [
  ["Gen", 1, 0, "creation"], ["Gen", 2, 0.02, "patriarchs"], ["Gen", 6, 1656, "patriarchs"], ["Gen", 12, 2083, "patriarchs"], ["Gen", 37, 2250, "patriarchs"],
  ["Exod", 1, 2513, "exodus"], ["Lev", 1, 2514, "exodus"], ["Num", 1, 2514, "exodus"], ["Deut", 1, 2552, "exodus"],
  ["Josh", 1, 2553, "conquest"], ["Judg", 1, 2573, "judges"], ["Ruth", 1, 2700, "judges"],
  ["1Sam", 1, 2830, "united"], ["2Sam", 1, 2900, "united"], ["1Kgs", 1, 2969, "united"], ["1Kgs", 12, 3029, "divided"],
  ["2Kgs", 1, 3100, "divided"], ["2Kgs", 17, 3300, "divided"], ["2Kgs", 25, 3416, "exile"],
  ["1Chr", 1, 2830, "united"], ["2Chr", 1, 3029, "divided"], ["2Chr", 36, 3416, "exile"],
  ["Ezra", 1, 3468, "return"], ["Neh", 1, 3550, "return"], ["Esth", 1, 3483, "return"],
  ["Job", 1, 2100, "patriarchs"], ["Ps", 1, 2900, "united"], ["Prov", 1, 2970, "united"], ["Eccl", 1, 3000, "united"], ["Song", 1, 2980, "united"],
  ["Isa", 1, 3240, "divided"], ["Jer", 1, 3375, "divided"], ["Lam", 1, 3416, "exile"], ["Ezek", 1, 3409, "exile"], ["Dan", 1, 3398, "exile"],
  ["Hos", 1, 3200, "divided"], ["Joel", 1, 3300, "divided"], ["Amos", 1, 3210, "divided"], ["Obad", 1, 3416, "exile"], ["Jonah", 1, 3180, "divided"],
  ["Mic", 1, 3250, "divided"], ["Nah", 1, 3360, "divided"], ["Hab", 1, 3390, "divided"], ["Zeph", 1, 3380, "divided"],
  ["Hag", 1, 3484, "return"], ["Zech", 1, 3484, "return"], ["Mal", 1, 3580, "return"],
  ["Tob", 1, 3450, "between"], ["Jdt", 1, 3460, "between"], ["Wis", 1, 3600, "between"], ["Sir", 1, 3610, "between"], ["Bar", 1, 3418, "exile"],
  ["1Macc", 1, 3700, "between"], ["2Macc", 1, 3710, "between"], ["1Esd", 1, 3468, "return"], ["3Macc", 1, 3720, "between"], ["4Macc", 1, 3730, "between"],
  ["Ode", 1, 3000, "united"], ["PsSol", 1, 3650, "between"], ["EpJer", 1, 3418, "exile"], ["Sus", 1, 3400, "exile"], ["Bel", 1, 3402, "exile"], ["EsdB", 1, 3468, "return"],
  ["Matt", 1, 3998, "gospel"], ["Mark", 1, 4026, "gospel"], ["Luke", 1, 3996, "gospel"], ["John", 1, 4027, "gospel"], ["Acts", 1, 4030, "church"],
  ["Rom", 1, 4057, "church"], ["1Cor", 1, 4056, "church"], ["2Cor", 1, 4057, "church"], ["Gal", 1, 4052, "church"], ["Eph", 1, 4061, "church"],
  ["Phil", 1, 4061, "church"], ["Col", 1, 4061, "church"], ["1Thess", 1, 4052, "church"], ["2Thess", 1, 4053, "church"],
  ["1Tim", 1, 4065, "church"], ["2Tim", 1, 4067, "church"], ["Titus", 1, 4066, "church"], ["Phlm", 1, 4061, "church"], ["Heb", 1, 4063, "church"],
  ["Jas", 1, 4045, "church"], ["1Pet", 1, 4062, "church"], ["2Pet", 1, 4066, "church"], ["1John", 1, 4090, "church"], ["2John", 1, 4090, "church"],
  ["3John", 1, 4090, "church"], ["Jude", 1, 4066, "church"], ["Rev", 1, 4095, "church"],
];
function placeChapter(osis, ch) {
  let hit = null;
  for (const a of ANCHORS) if (a[0] === osis && a[1] <= ch) hit = a;
  if (!hit) return { ts: tsYear(3800) + ch * 86400, band: "between" };
  return { ts: tsYear(hit[2]) + (ch - hit[1]) * 86400, band: hit[3] };
}
function addBag(map, page, key, item) {
  const bag = map.get(page) || map.set(page, {}).get(page);
  (bag[key] = bag[key] || []).push(item);
}
function morphWlc(vmap) {
  const dir = path.join(RAW, "he/he-wlc-morph/wlc");
  const pages = new Map();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".xml") || f === "VerseMap.xml") continue;
    const xml = fs.readFileSync(path.join(dir, f), "utf8");
    for (const block of xml.split("<verse ").slice(1)) {
      const idm = /osisID="([^"]+)"/.exec(block);
      if (!idm) continue;
      const end = block.indexOf("</verse>");
      const body = block.slice(0, end < 0 ? 6000 : end);
      const words = [];
      for (const w of body.matchAll(/<w\b([^>]*)>([^<]*)<\/w>/g)) {
        const surface = clean(w[2].replace(/\//g, ""));
        if (!surface) continue;
        const lemma = /lemma="([^"]*)"/.exec(w[1]);
        const morph = /morph="([^"]*)"/.exec(w[1]);
        const item = { w: surface };
        if (lemma) {
          item.l = lemma[1];
          const nums = lemma[1].match(/\d+/g);
          if (nums) item.s = nums[nums.length - 1];
        }
        if (morph) item.m = morph[1];
        words.push(item);
        if (words.length >= 50) break;
      }
      if (!words.length) continue;
      const native = idm[1];
      const shared = vmap.get(native) || native;
      const page = native.slice(0, native.lastIndexOf("."));
      const bag = pages.get(page) || pages.set(page, {}).get(page);
      bag[shared] = words;
    }
  }
  return pages;
}
function morphByz() {
  const pages = new Map();
  for (const line of rd("el/el-byz/byz_words.jsonl").split("\n")) {
    if (!line) continue;
    const j = JSON.parse(line);
    const b = BY_CODE.get(j.code);
    if (!b) continue;
    const key = `${b.osis}.${j.chapter}.${j.verse}`;
    const page = `${b.osis}.${j.chapter}`;
    const bag = pages.get(page) || pages.set(page, {}).get(page);
    const list = bag[key] || (bag[key] = []);
    if (list.length >= 50) continue;
    const item = { w: j.surface };
    if (j.morph) item.m = j.morph;
    if (Array.isArray(j.strong) && j.strong.length) item.s = j.strong.join(",");
    list.push(item);
  }
  return pages;
}
function buildBible(only) {
  const vmap = verseMap();
  const loaded = new Map();
  const load = (spec) => {
    if (!loaded.has(spec.id)) {
      const units = spec.load().map((u) => Object.assign(u, { t: clean(u.t) })).filter((u) => u.t || u.h);
      const first = units.find((u) => `${u.b}.${u.c}.${u.v}` === (spec.at || "GEN.1.1"));
      if (!first || !spec.expect.test(first.t)) throw new Error(`${spec.id}: source text does not look like this version (${first ? first.t.slice(0, 60) : "no first verse"})`);
      loaded.set(spec.id, units);
    }
    return loaded.get(spec.id);
  };
  const specs = BIBLE.filter((s) => !only || only.includes(s.id));
  const chapters = new Map();
  const noteCh = (osis, ch) => {
    const set = chapters.get(osis) || chapters.set(osis, new Set()).get(osis);
    set.add(ch);
  };
  let wlcMorph = null, byzMorph = null;
  const work = {
    id: "bible",
    doc: {
      format: FORMAT, id: "bible", labels: true, shape: "rows", scheme: "entry",
      title: { en: "Bible", "zh-Hant": "聖經", "zh-Hans": "圣经" },
      description: { en: "Editions of one work, read side by side.", "zh-Hant": "同一作品的各個版本，可對照閱讀。", "zh-Hans": "同一作品的各个版本，可对照阅读。" },
      structure: "Entry keys are OSIS references such as Gen.1.1. A map under .maps translates an edition's own numbering onto those keys. .orders holds canonical and historical reading orders. Notes, headings, and morphology are layers under each edition.",
      orders: [
        { id: "canon", title: { en: "Canonical", "zh-Hant": "書卷序", "zh-Hans": "书卷序" }, kind: "list" },
        { id: "history", title: { en: "Historical", "zh-Hant": "歷史時序", "zh-Hans": "历史时序" }, kind: "time" },
      ],
      maps: [{ id: "wlc-kjv", title: { en: "Hebrew numbering to standard", "zh-Hant": "希伯來編號對照", "zh-Hans": "希伯来编号对照" }, from: "wlc", to: "kjv" }],
      layers: [
        { id: "notes", title: { en: "Notes", "zh-Hant": "註", "zh-Hans": "注" }, kind: "note" },
        { id: "headings", title: { en: "Headings", "zh-Hant": "標題", "zh-Hans": "标题" }, kind: "heading" },
        { id: "morph", title: { en: "Morphology", "zh-Hant": "詞形", "zh-Hans": "词形" }, kind: "morph" },
      ],
    },
  };
  const out = [];
  for (const spec of specs) {
    const units = load(spec);
    const byPage = new Map();
    const bookOrder = [];
    const notes = new Map();
    const heads = new Map();
    const alias = {};
    for (const u of units) {
      const book = BY_CODE.get(u.b);
      const native = `${book.osis}.${u.c}.${u.v}`;
      const shared = spec.map && vmap.has(native) ? vmap.get(native) : native;
      const pid = `${book.osis}.${u.c}`;
      const sharedPage = shared.slice(0, shared.lastIndexOf("."));
      noteCh(sharedPage.slice(0, sharedPage.lastIndexOf(".")), +sharedPage.slice(sharedPage.lastIndexOf(".") + 1));
      const unit = { k: native, t: u.t };
      if (shared !== native) unit.n = String(u.v);
      if (u.h) addBag(heads, pid, shared, { t: u.h });
      if (u.f) for (const t of u.f) addBag(notes, pid, shared, { t });
      if (!byPage.has(pid)) {
        byPage.set(pid, { id: pid, group: u.b, u: [] });
        if (!bookOrder.includes(u.b)) bookOrder.push(u.b);
      }
      byPage.get(pid).u.push(unit);
      if (sharedPage !== pid && !(alias[sharedPage] || []).includes(pid)) (alias[sharedPage] = alias[sharedPage] || []).push(pid);
    }
    const pages = [...byPage.values()];
    const chTitle = NUM_TITLE[spec.lang] || ((b, c) => String(c));
    const bookNode = (code) => {
      const b = BY_CODE.get(code);
      return {
        id: b.osis, t: bookTitle(spec, code),
        kids: pages.filter((p) => p.group === code).map((p) => ({ id: p.id, t: chTitle(code, p.id.split(".")[1]) })),
      };
    };
    let nodes;
    if (spec.tanakh) {
      nodes = TANAKH.map(([id, t, list]) => ({ id, t, kids: list.split(" ").filter((c) => bookOrder.includes(c)).map(bookNode) }));
    } else {
      const g = GROUP_TITLES[spec.lang] || GROUP_TITLES.en;
      nodes = [
        { id: "OT", t: g[0], kids: bookOrder.filter((c) => !BY_CODE.get(c).nt).map(bookNode) },
        { id: "NT", t: g[1], kids: bookOrder.filter((c) => BY_CODE.get(c).nt).map(bookNode) },
      ].filter((n) => n.kids.length);
    }
    const layers = [];
    if (notes.size) layers.push({ id: "notes", title: { en: "Notes", "zh-Hant": "註", "zh-Hans": "注" }, kind: "note", pages: notes });
    if (heads.size) layers.push({ id: "headings", title: { en: "Headings", "zh-Hant": "標題", "zh-Hans": "标题" }, kind: "heading", pages: heads });
    if (spec.morph === "wlc") {
      wlcMorph = wlcMorph || morphWlc(vmap);
      layers.push({ id: "morph", title: { en: "Morphology", "zh-Hant": "詞形", "zh-Hans": "词形" }, kind: "morph", pages: wlcMorph, license: { id: "CC-BY-4.0", name: "Creative Commons Attribution 4.0", note: "Open Scriptures Hebrew Morphology. The consonantal text is public domain." } });
    }
    if (spec.morph === "byz") {
      byzMorph = byzMorph || morphByz();
      layers.push({ id: "morph", title: { en: "Morphology", "zh-Hant": "詞形", "zh-Hans": "词形" }, kind: "morph", pages: byzMorph, license: PD("Released with the Robinson–Pierpont text.") });
    }
    const ver = Object.assign({}, spec, { layers, chunkId: (c) => `${c.pages[0].id}-${c.pages[c.pages.length - 1].id.split(".")[1]}` });
    out.push(writeVersion(work, ver, pages, nodes, alias));
  }
  const workRel = [...PLACE.bible, "bible"].join("/");
  writeNode(workRel + "/.maps/wlc-kjv", {
    id: "wlc-kjv", title: { en: "Hebrew numbering to standard", "zh-Hant": "希伯來編號對照", "zh-Hans": "希伯来编号对照" },
    from: "wlc", to: "kjv", pairs: [...vmap.entries()],
  }, { kind: "map", opener: OPENER, name: "wlc-kjv" });
  const bookNodes = [];
  const timed = [];
  for (const b of BOOKS) {
    const set = chapters.get(b.osis);
    if (!set || !set.size) continue;
    const kids = [...set].sort((a, c) => a - c).map((c) => {
      const id = `${b.osis}.${c}`;
      const at = placeChapter(b.osis, c);
      timed.push({ id, t: b.en + " " + c, ts: at.ts, band: at.band });
      return { id, t: String(c) };
    });
    bookNodes.push({ id: b.osis, t: b.en, nt: b.nt, kids });
  }
  const eraTitle = (id) => {
    const row = ERA.find((e) => e[0] === id);
    return { en: row[1], "zh-Hant": row[2], "zh-Hans": row[3] };
  };
  writeNode(workRel + "/.orders/canon", {
    id: "canon", kind: "list", title: { en: "Canonical", "zh-Hant": "書卷序", "zh-Hans": "书卷序" },
    nodes: [
      { id: "OT", t: { en: "Old Testament", "zh-Hant": "舊約", "zh-Hans": "旧约" }, kids: bookNodes.filter((n) => !n.nt).map(({ nt, ...n }) => n) },
      { id: "NT", t: { en: "New Testament", "zh-Hant": "新約", "zh-Hans": "新约" }, kids: bookNodes.filter((n) => n.nt).map(({ nt, ...n }) => n) },
    ].filter((n) => n.kids.length),
  }, { kind: "order", opener: OPENER, name: "canon" });
  const bands = ERA.map(([id]) => {
    const leaves = timed.filter((x) => x.band === id).sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
    if (!leaves.length) return null;
    return { id, t: eraTitle(id), from: leaves[0].ts, to: leaves[leaves.length - 1].ts, kids: leaves };
  }).filter(Boolean);
  writeNode(workRel + "/.orders/history", {
    id: "history", kind: "time", title: { en: "Historical", "zh-Hant": "歷史時序", "zh-Hans": "历史时序" },
    anchor: { key: "Gen.1.3", ts: T0 },
    bands: bands.map(({ kids, ...b }) => b),
    ranges: [{ from: "Gen.1.3", ts: T0, band: "creation" }].concat(ANCHORS.filter((a) => !(a[0] === "Gen" && a[1] === 1)).map((a) => ({ from: `${a[0]}.${a[1]}.1`, ts: tsYear(a[2]), band: a[3] }))),
    nodes: bands,
  }, { kind: "order", opener: OPENER, name: "history" });
  return { id: "bible", path: ["bible"], title: work.doc.title, work: writeWork(work), versions: out };
}

// ---- Wikipedia ----------------------------------------------------------------------------
const UA = "EUS-LineTree-library-pack/1 (offline reader pack builder; https://www.mediawiki.org/wiki/API:Etiquette)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastReq = 0;
async function getJson(url) {
  const gap = Number(ARGS["rate-ms"]) || 1100;
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = lastReq + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    const r = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" } }).catch((e) => ({ ok: false, status: 0, e }));
    if (r.ok) {
      const j = await r.json();
      if (!(j && j.error && j.error.code === "maxlag")) return j;
    }
    if (r.status === 404) return null;
    const retry = Number(r.headers && r.headers.get && r.headers.get("retry-after")) || 0;
    await sleep(Math.max(retry * 1000, 2000 * 2 ** attempt));
  }
  throw new Error("giving up on " + url);
}
const META = "https://meta.wikimedia.org/w/api.php";
const LIST = "List of articles every Wikipedia should have/Expanded";
async function wikitext(page) {
  const j = await getJson(`${META}?${new URLSearchParams({ action: "parse", page, prop: "wikitext", format: "json", formatversion: "2", maxlag: "5" })}`);
  return (j && j.parse && j.parse.wikitext) || "";
}
/** The meta list of articles every Wikipedia should have, by topic: core (bold) items first, topics taken in turn. */
async function vitalItems() {
  const index = await wikitext(LIST);
  const subs = [...index.matchAll(/\[\[(List of articles every Wikipedia should have\/Expanded\/[^\]|]+)\]\]/g)].map((m) => m[1])
    .filter((s, i, a) => a.indexOf(s) === i && !/\/(Quotas|Count)$/.test(s));
  const topics = [];
  for (const sub of subs) {
    const text = await wikitext(sub);
    const core = [], rest = [];
    for (const m of text.matchAll(/^#\s*('{3})?\s*\[\[d:(Q\d+)\|([^\]]+)\]\]/gm)) (m[1] ? core : rest).push({ q: m[2], label: m[3] });
    topics.push({ name: sub.split("/").pop(), items: core.concat(rest) });
    console.log(`  list ${sub.split("/").pop()}: ${core.length + rest.length}`);
  }
  const out = [], seen = new Set();
  for (let i = 0; topics.some((t) => i < t.items.length); i++) {
    for (const t of topics) {
      const it = t.items[i];
      if (it && !seen.has(it.q)) { seen.add(it.q); out.push({ q: it.q, group: t.name }); }
    }
  }
  return out;
}
async function sitelinks(items, site, want) {
  const out = [];
  for (let i = 0; i < items.length && out.length < want; i += 50) {
    const batch = items.slice(i, i + 50);
    const j = await getJson(`https://www.wikidata.org/w/api.php?${new URLSearchParams({ action: "wbgetentities", ids: batch.map((x) => x.q).join("|"), props: "sitelinks", sitefilter: site, format: "json", maxlag: "5" })}`);
    for (const it of batch) {
      const e = j && j.entities && j.entities[it.q];
      const t = e && e.sitelinks && e.sitelinks[site] && e.sitelinks[site].title;
      if (t) out.push(Object.assign({ title: t }, it));
    }
    console.log(`  sitelinks ${Math.min(i + 50, items.length)}: ${out.length} on ${site}`);
  }
  return out;
}
function unescapeXml(s) {
  return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
}
function scanDump(file, onPage) {
  return new Promise((resolve, reject) => {
    const child = spawn("bunzip2", ["-c", file], { stdio: ["ignore", "pipe", "inherit"] });
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let i;
      while ((i = buf.indexOf("</page>")) >= 0) {
        const j = buf.lastIndexOf("<page>", i);
        if (j >= 0) onPage(buf.slice(j, i + 7));
        buf = buf.slice(i + 7);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => (code ? reject(new Error("bunzip2 exit " + code)) : resolve()));
  });
}
async function dumpTexts(titles) {
  const file = ARGS.dump || "/tmp/library-bench/simplewiki-pages-articles.xml.bz2";
  if (!fs.existsSync(file) || fs.statSync(file).size < 350000000) return null;
  const want = new Set(titles);
  const got = new Map();
  const redir = new Map();
  logp("scanning simplewiki dump for " + want.size + " titles");
  const take = (page, into) => {
    if (!page.includes("<ns>0</ns>")) return;
    const tm = /<title>([^<]*)<\/title>/.exec(page);
    if (!tm) return;
    const title = unescapeXml(tm[1]);
    if (!into.has(title)) return;
    const textM = /<text[^>]*>([\s\S]*?)<\/text>/.exec(page);
    const text = textM ? unescapeXml(textM[1]) : "";
    const red = /^\s*#redirect\s*\[\[([^\]|#]+)/i.exec(text);
    if (red) redir.set(title, red[1].replace(/_/g, " ").trim());
    else if (text) got.set(title, text);
  };
  await scanDump(file, (page) => take(page, want));
  const more = new Set([...redir.values()].filter((t) => !got.has(t)));
  if (more.size) await scanDump(file, (page) => take(page, more));
  for (const [from, to] of redir) if (got.has(to) && !got.has(from)) got.set(from, got.get(to));
  logp("dump hit " + [...got.keys()].filter((t) => want.has(t) || [...redir.keys()].includes(t)).length);
  return got;
}
function wtPath(lang, q) { return path.join(CACHE, "wt", lang, q + ".txt"); }
function readWt(lang, q) {
  const p = wtPath(lang, q);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}
function writeWt(lang, q, text) {
  const p = wtPath(lang, q);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
async function fetchWt(host, batch) {
  const q = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", prop: "revisions", rvprop: "content", rvslots: "main",
    redirects: "1", maxlag: "5", titles: batch.map((x) => x.title).join("|"),
  });
  const j = await getJson(`https://${host}/w/api.php?${q}`);
  const byTitle = new Map();
  for (const p of (j && j.query && j.query.pages) || []) {
    const rev = p.revisions && p.revisions[0];
    const slot = rev && rev.slots && rev.slots.main;
    const text = (slot && (slot.content || slot["*"])) || (rev && (rev.content || rev["*"])) || "";
    if (p.title && text && !/^\s*#redirect/i.test(text)) byTitle.set(p.title, text);
  }
  const redirected = new Map();
  for (const r of (j && j.query && j.query.redirects) || []) if (r.from && r.to) redirected.set(r.from, r.to);
  const out = new Map();
  for (const x of batch) {
    const title = redirected.get(x.title) || x.title;
    if (byTitle.has(title)) out.set(x.q, byTitle.get(title));
    else if (byTitle.has(x.title)) out.set(x.q, byTitle.get(x.title));
  }
  return out;
}
function editionPages(linked, lang, titleToQ, host, n) {
  const list = [];
  for (const x of linked) {
    if (list.length >= n) break;
    const raw = readWt(lang, x.q);
    if (!raw) continue;
    const parsed = parseWiki(raw);
    const u = articleUnits(x.q, parsed, titleToQ);
    if (!u.length) continue;
    const page = {
      id: x.q, t: x.title, group: x.group || "Topics",
      src: `https://${host}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, "_"))}`,
      u,
    };
    if (parsed.facts && parsed.facts.length) page.facts = parsed.facts;
    list.push(page);
  }
  return list;
}
async function buildWiki(n, zhN) {
  const cacheFile = path.join(CACHE, "wiki-index.json");
  let cache = {};
  if (!ARGS.refresh && fs.existsSync(cacheFile)) cache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  const need = Math.max(n, zhN || 0);
  const want = Math.ceil(need * 1.2);
  if (!(cache.items && cache.items.length)) cache.items = await vitalItems();
  if (!(cache.simple && cache.simple.length >= Math.min(want, cache.items.length))) cache.simple = await sitelinks(cache.items, "simplewiki", want);
  if (zhN && !(cache.zh && cache.zh.length >= Math.min(Math.ceil(zhN * 1.2), cache.items.length))) cache.zh = await sitelinks(cache.items, "zhwiki", Math.ceil(zhN * 1.2));
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify({ items: cache.items, simple: cache.simple, zh: cache.zh || [] }));
  const simple = cache.simple.slice(0, Math.ceil(n * 1.15));
  const missingSimple = simple.filter((x) => !readWt("simple", x.q));
  const dumped = missingSimple.length ? await dumpTexts(missingSimple.map((x) => x.title)).catch((e) => { logp("dump " + e.message); return null; }) : null;
  if (dumped) {
    for (const x of missingSimple) {
      const text = dumped.get(x.title);
      if (text) writeWt("simple", x.q, text);
    }
  }
  const still = simple.filter((x) => !readWt("simple", x.q));
  for (let i = 0; i < still.length; i += 20) {
    const batch = still.slice(i, i + 20);
    const got = await fetchWt("simple.wikipedia.org", batch);
    for (const [q, text] of got) writeWt("simple", q, text);
    logp(`simple wikitext ${Math.min(i + 20, still.length)}/${still.length}`);
  }
  const zh = zhN ? (cache.zh || []).slice(0, Math.ceil(zhN * 1.15)) : [];
  const stillZh = zh.filter((x) => !readWt("zh", x.q));
  for (let i = 0; i < stillZh.length; i += 15) {
    const batch = stillZh.slice(i, i + 15);
    const got = await fetchWt("zh.wikipedia.org", batch);
    for (const [q, text] of got) writeWt("zh", q, text);
    logp(`zh wikitext ${Math.min(i + 15, stillZh.length)}/${stillZh.length}`);
  }
  const titleToQ = new Map();
  for (const x of simple.concat(zh)) {
    titleToQ.set(x.title, x.q);
    titleToQ.set(x.title.toLowerCase(), x.q);
  }
  const work = { id: "wiki", doc: wikiDoc() };
  const versions = [];
  const make = (id, title, abbr, lang, host, linked, count, sub) => {
    const list = editionPages(linked, lang === "zh" ? "zh" : "simple", titleToQ, host, count);
    const about = {
      id: "about", t: "Attribution", group: "About",
      u: [
        { k: "about.1", t: `Text from ${host}, available under CC BY-SA 4.0. Authors are listed on each article's history page.` },
        { k: "about.2", t: "License: Creative Commons Attribution-ShareAlike 4.0 International. https://creativecommons.org/licenses/by-sa/4.0/" },
        { k: "about.3", t: "Simple English text is taken from the pages-articles dump when it is present, otherwise from the MediaWiki API. Chinese text is the matching articles for the same Wikidata items." },
      ],
    };
    list.unshift(about);
    const groups = ["About", ...new Set(linked.map((x) => x.group))].filter((g) => list.some((p) => p.group === g));
    const nodes = groups.map((g) => ({ id: "T-" + g.replace(/[^A-Za-z0-9]+/g, "-"), t: g, kids: list.filter((p) => p.group === g).map((p) => ({ id: p.id, t: p.t })) }));
    const used = new Set();
    const ver = {
      id, title, abbr, sub, lang: lang === "simple" ? "en" : lang, shape: "article",
      license: { id: "CC-BY-SA-4.0", name: "Creative Commons Attribution-ShareAlike 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" },
      attribution: `Text from ${host}, CC BY-SA 4.0. See the Attribution page and each article's source link.`,
      source: { name: host, url: `https://${host}`, via: "Wikimedia pages-articles dump and/or MediaWiki Action API; Wikidata sitelinks", fetched: NOW.slice(0, 10) },
      chunkId: (c) => {
        const g = String(c.group || "t").replace(/[^A-Za-z0-9]+/g, "").slice(0, 12) || "t";
        let id = g + "-" + c.pages[0].id, i = 2;
        while (used.has(id)) id = g + "-" + c.pages[0].id + "-" + i++;
        used.add(id);
        return id;
      },
    };
    versions.push(writeVersion(work, ver, list, nodes, {}));
    return nodes;
  };
  const nodes = make("simple", "Simple English Wikipedia", "Simple", "simple", "simple.wikipedia.org", simple, n, `${n} articles from the list every Wikipedia should have`);
  if (zhN) make("zh", "中文维基百科", "中文", "zh", "zh.wikipedia.org", zh, zhN, "Chinese articles for the same Wikidata items");
  const workRel = [...PLACE.wiki, "wiki"].join("/");
  writeNode(workRel + "/.orders/topic", {
    id: "topic", kind: "list", title: { en: "By topic", "zh-Hant": "依主題", "zh-Hans": "依主题" }, nodes,
  }, { kind: "order", opener: OPENER, name: "topic" });
  return { id: "wiki", path: ["wiki"], title: work.doc.title, work: writeWork(work), versions };
}
// ---- remaining corpus folders -------------------------------------------------------------
const BOOK_ALIAS = new Map();
function aliasBook(name, code) {
  const k = String(name || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
  if (k && !BOOK_ALIAS.has(k)) BOOK_ALIAS.set(k, code);
}
for (const b of BOOKS) {
  for (const n of [b.code, b.osis, b.en, scrollName(b.en), b.cuv, b.cuvs, b.sb, b.he]) if (n) aliasBook(n, b.code);
}
for (const [n, code] of Object.entries({
  ge: "GEN", ex: "EXO", exo: "EXO", exod: "EXO", le: "LEV", nu: "NUM", de: "DEU", deut: "DEU",
  jos: "JOS", jdg: "JDG", judg: "JDG", ru: "RUT", "1sam": "1SA", "2sam": "2SA", "1kgs": "1KI", "2kgs": "2KI",
  "1chr": "1CH", "2chr": "2CH", ne: "NEH", ps: "PSA", pr: "PRO", ec: "ECC", so: "SNG", sos: "SNG",
  ezk: "EZK", joe: "JOL", ob: "OBA", na: "NAM", nah: "NAM", zep: "ZEP", zec: "ZEC",
  mt: "MAT", mk: "MRK", mr: "MRK", lk: "LUK", lu: "LUK", jn: "JHN", joh: "JHN", ac: "ACT", ro: "ROM",
  "1co": "1CO", "2co": "2CO", php: "PHP", "1th": "1TH", "2th": "2TH", "1ti": "1TI", "2ti": "2TI",
  phm: "PHM", "1pe": "1PE", "2pe": "2PE", "1jo": "1JN", "2jo": "2JN", "3jo": "3JN", re: "REV",
  "1esd": "1ES", "1macc": "1MA", "2macc": "2MA", "3macc": "3MA", "4macc": "4MA",
})) aliasBook(n, code);
function resolveBook(name) {
  const k = String(name || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
  return BOOK_ALIAS.get(k) || null;
}
function plainVerse(t) {
  let s = String(t || "");
  const heads = [];
  s = s.replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_, h) => { heads.push(clean(h.replace(/<[^>]+>/g, " "))); return " "; });
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  s = s.replace(/\(\[[\d.]+\][^)]{0,120}\)/g, " ");
  s = s.replace(/\*p/g, "");
  return { t: clean(s), h: heads.filter(Boolean).join(" ") };
}
function walkFiles(dir) {
  const out = [];
  const rec = (d) => {
    for (const name of fs.readdirSync(d)) {
      if (name.startsWith(".")) continue;
      const p = path.join(d, name);
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) rec(p);
      else out.push({ abs: p, name, size: st.size, rel: path.relative(dir, p) });
    }
  };
  if (fs.existsSync(dir)) rec(dir);
  return out;
}
function pushUnit(out, b, c, v, t, h) {
  const book = resolveBook(b);
  const plain = plainVerse(t);
  if (!book || !c || !v || !plain.t) return;
  const u = { b: book, c: +c, v: +v, t: plain.t };
  if (h || plain.h) u.h = clean(h || plain.h);
  out.push(u);
}
function unitsFromJsonl(abs) {
  const text = fs.readFileSync(abs, "utf8");
  if (!text.trim()) return [];
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { return []; }
    if (j.code != null && j.chapter != null && j.verse != null) pushUnit(out, j.code, j.chapter, j.verse, j.text);
    else if (j.engs != null && j.chap != null) pushUnit(out, j.engs, j.chap, j.verse || j.sec, j.text || j.bible_text);
    else return [];
  }
  return out;
}
function unitsFromBooks(abs) {
  let data;
  try { data = JSON.parse(fs.readFileSync(abs, "utf8")); } catch { return []; }
  if (!data || !Array.isArray(data.books)) return [];
  const out = [];
  for (const bk of data.books) {
    for (const ch of bk.chapters || []) for (const v of ch.verses || []) pushUnit(out, bk.book, ch.chapter, v.number, v.text);
  }
  return out;
}
function unitsFromNumbered(abs) {
  let data;
  try { data = JSON.parse(fs.readFileSync(abs, "utf8")); } catch { return []; }
  if (!Array.isArray(data) || !data.length || typeof data[0].book !== "number" || data[0].chapter == null) return [];
  const books = BOOKS.filter((b) => b.cuv);
  const out = [];
  for (const row of data) {
    const b = books[row.book - 1];
    if (!b) continue;
    const plain = plainVerse(row.text);
    const note = plainVerse(row.comment || "").t;
    if (!plain.t) continue;
    const u = { b: b.code, c: row.chapter, v: row.verse, t: plain.t };
    if (note) u.f = [note];
    out.push(u);
  }
  return out;
}
function unitsFromCrawled(abs) {
  let data;
  try { data = JSON.parse(fs.readFileSync(abs, "utf8")); } catch { return []; }
  if (!Array.isArray(data) || !data.length || !data[0].r) return [];
  const out = [];
  let head = "";
  for (const row of data) {
    const parts = String(row.r || "").split(":");
    const plain = plainVerse(row.t);
    const v = parts.length >= 4 ? +parts[3] : 0;
    if (parts.length < 4 || !v) { if (plain.t) head = plain.t; continue; }
    const before = out.length;
    pushUnit(out, parts[1], parts[2], v, plain.t, head);
    if (out.length > before) head = "";
  }
  return out;
}
function unitsFromCsvFile(abs) {
  let rows;
  try { rows = parseCsv(fs.readFileSync(abs, "utf8")); } catch { return []; }
  const out = [];
  for (const r of rows.slice(1)) {
    if (r.length < 4) continue;
    pushUnit(out, r[0], r[1], r[2], r.slice(3).join(","));
  }
  return out;
}
function unitsFromSqlite(abs) {
  const py = [
    "import sqlite3, json, sys",
    "con = sqlite3.connect(sys.argv[1])",
    "best = None",
    "for (t,) in con.execute(\"SELECT name FROM sqlite_master WHERE type='table'\"):",
    "    cols = [r[1].lower() for r in con.execute('PRAGMA table_info(' + t + ')')]",
    "    def pick(*names):",
    "        return next((n for n in names if n in cols), None)",
    "    b, c, v, txt = pick('engs','code','book'), pick('chap','chapter'), pick('sec','verse'), pick('txt','text')",
    "    if not (b and c and v and txt):",
    "        continue",
    "    rows = list(con.execute('SELECT \"' + b + '\",\"' + c + '\",\"' + v + '\",\"' + txt + '\" FROM \"' + t.replace('\"','') + '\"'))",
    "    if best is None or len(rows) > len(best):",
    "        best = rows",
    "if not best:",
    "    sys.exit(2)",
    "for b, c, v, t in best:",
    "    if t is None: continue",
    "    sys.stdout.write(json.dumps({'b': str(b).strip(), 'c': int(c), 'v': int(v), 't': t}, ensure_ascii=False) + '\\n')",
  ].join("\n");
  const run = spawnSync("python3", ["-c", py, abs], { encoding: "utf8", maxBuffer: 64 * 1048576 });
  if (run.status !== 0 || !run.stdout) return [];
  const out = [];
  for (const line of run.stdout.split("\n")) {
    if (!line) continue;
    const j = JSON.parse(line);
    pushUnit(out, j.b, j.c, j.v, j.t);
  }
  return out;
}
function unitsFromOsis(abs) {
  const xml = fs.readFileSync(abs, "utf8");
  if (!xml.includes("osisID")) return [];
  const out = [];
  for (const m of xml.matchAll(/<verse\b[^>]*osisID=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/verse>/g)) {
    const id = m[1].split(".");
    if (id.length < 3) continue;
    pushUnit(out, id[0], id[1], id[2], m[2]);
  }
  return out;
}
function unitsFromFhl(files) {
  const out = [];
  for (const f of files) {
    if (!f.rel.includes("fhl" + path.sep) && !f.rel.startsWith("fhl/")) continue;
    if (!f.name.endsWith(".json") || f.size > 2000000) continue;
    let data;
    try { data = JSON.parse(fs.readFileSync(f.abs, "utf8")); } catch { continue; }
    for (const row of data.record || []) pushUnit(out, row.engs, row.chap, row.sec, row.bible_text);
  }
  return out;
}
function unitsFromChapters(files) {
  const chapters = files.filter((f) => /\.(md|html)$/.test(f.name) && f.size < 2000000);
  if (chapters.length < 20) return [];
  const protestant = BOOKS.filter((b) => b.cuv);
  const folders = [...new Set(chapters.map((f) => f.rel.split(path.sep)[0] === f.rel ? "" : path.dirname(f.rel).split(path.sep).pop()))];
  const nums = folders.filter((d) => /^\d+$/.test(d)).sort((a, b) => +a - +b);
  const byNum = new Map();
  if (nums.length >= 60 && nums.length <= protestant.length) nums.forEach((n, i) => byNum.set(n, protestant[i].code));
  const out = [];
  for (const f of chapters) {
    const folder = path.dirname(f.rel).split(path.sep).pop();
    const ch = +(f.name.match(/^(\d+)/) || [])[1] || 0;
    let text = fs.readFileSync(f.abs, "utf8");
    if (f.name.endsWith(".html")) {
      text = text.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, "\n");
    }
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let book = byNum.get(folder) || null;
    const title = (lines[0] || "").replace(/^#+\s*/, "");
    const named = title.split(/[-–—]/)[0].trim();
    if (!book && named) book = resolveBook(named);
    if (!book || !ch) continue;
    if (f.name.endsWith(".html")) {
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d+$/.test(lines[i]) && !/^\d+$/.test(lines[i + 1])) pushUnit(out, book, ch, lines[i], lines[i + 1]);
      }
    } else {
      for (const line of lines) {
        const m = /^(\d+)\s+(.+)$/.exec(line);
        if (m) pushUnit(out, book, ch, m[1], m[2]);
      }
    }
  }
  return out;
}
function unitsFromMorph(files) {
  const out = [];
  for (const f of files) {
    if (!f.name.endsWith(".xml") || f.name === "VerseMap.xml" || f.size > 5000000) continue;
    const xml = fs.readFileSync(f.abs, "utf8");
    if (!xml.includes("<w") || !xml.includes("osisID")) continue;
    for (const block of xml.split("<verse ").slice(1)) {
      const idm = /osisID="([^"]+)"/.exec(block);
      if (!idm) continue;
      const end = block.indexOf("</verse>");
      const body = block.slice(0, end < 0 ? block.length : end);
      const words = [...body.matchAll(/<w\b[^>]*>([^<]*)<\/w>/g)].map((w) => w[1].replace(/\//g, "")).filter(Boolean);
      const id = idm[1].split(".");
      if (id.length < 3 || !words.length) continue;
      pushUnit(out, id[0], id[1], id[2], words.join(" "));
    }
  }
  return out;
}
function bestUnits(dir, files) {
  let best = [];
  const take = (list) => { if (list && list.length > best.length) best = list; };
  for (const f of files) {
    if (f.size > 40 * 1048576 || f.size === 0) continue;
    if (f.name.endsWith(".jsonl")) take(unitsFromJsonl(f.abs));
    else if (f.name.endsWith(".json") && !f.name.startsWith("_")) {
      take(unitsFromBooks(f.abs));
      if (best.length < 8000) take(unitsFromCrawled(f.abs));
      if (best.length < 8000) take(unitsFromNumbered(f.abs));
    } else if (f.name.endsWith(".csv")) take(unitsFromCsvFile(f.abs));
    else if (/\.(db|sqlite)$/i.test(f.name)) take(unitsFromSqlite(f.abs));
    else if (f.name.endsWith(".xml")) take(unitsFromOsis(f.abs));
    if (best.length >= 8000) break;
  }
  if (best.length < 8000) take(unitsFromFhl(files));
  if (best.length < 8000) take(unitsFromChapters(files));
  if (best.length < 8000) take(unitsFromMorph(files));
  return best;
}
const REST_NAMED = {
  "en-esv": ["English Standard Version", "ESV", "en", 2001],
  "en-niv": ["New International Version", "NIV", "en", 2011],
  "en-nasb": ["New American Standard Bible", "NASB", "en", 1995],
  "en-nlt": ["New Living Translation", "NLT", "en", 2015],
  "en-nkjv": ["New King James Version", "NKJV", "en", 1982],
  "en-asv-csv": ["American Standard Version", "ASV", "en", 1901],
  "en-bbe-csv": ["Bible in Basic English", "BBE", "en", 1965],
  "en-darby-csv": ["Darby Translation", "Darby", "en", 1890],
  "en-ylt-csv": ["Young's Literal Translation", "YLT", "en", 1898],
  "zh-rcuv": ["和合本修訂版", "和合修", "zh-Hant", 2010],
  "zh-ncv": ["新譯本", "新譯本", "zh-Hant", 1992],
  "zh-tcv": ["現代中文譯本", "現代", "zh-Hant", 1979],
  "zh-tcv2019": ["現代中文譯本 2019", "現代2019", "zh-Hant", 2019],
  "zh-lzz": ["呂振中譯本", "呂振中", "zh-Hant", 1970],
  "zh-lzz-fhl": ["呂振中譯本", "呂振中", "zh-Hant", 1970],
  "zh-sigao": ["思高聖經", "思高", "zh-Hant", 1968],
  "zh-sigao-fhl": ["思高聖經", "思高", "zh-Hant", 1968],
  "zh-chisb": ["思高聖經", "思高", "zh-Hant", 1968],
  "zh-cuv-csv": ["和合本", "和合本", "zh-Hant", 1919],
  "ko-krv": ["개역한글", "개역", "ko", 1961],
  "ko-krv-jsonl": ["개역한글", "개역", "ko", 1961],
  "ko-fhl": ["개역한글", "개역", "ko", 1961],
  "he-bhs-fhl": ["Biblia Hebraica Stuttgartensia", "BHS", "he", 1977],
  "he-wlc-jsonl": ["Westminster Leningrad Codex", "WLC", "he", null],
  "he-wlc-morph": ["Westminster Leningrad Codex", "WLC", "he", null],
  "el-fhlwh": ["Westcott–Hort", "WH", "grc", 1881],
  "el-lxx-fhl": ["Septuagint", "LXX", "grc", null],
  "el-tr-midvash": ["Textus Receptus", "TR", "grc", 1550],
};
function specForFolder(id, dir) {
  const row = REST_NAMED[id];
  let lang = row ? row[2] : (id.startsWith("zh-") ? "zh-Hant" : id.startsWith("ko-") ? "ko" : id.startsWith("he-") ? "he" : id.startsWith("el-") ? "grc" : "en");
  const spec = {
    id, title: row ? row[0] : id, abbr: row ? row[1] : id, lang, year: row ? row[3] : undefined,
    dir: lang === "he" ? "rtl" : "ltr",
    map: id.startsWith("he-") || id.includes("lxx") ? "wlc-kjv" : undefined,
    source: { name: "biblemax", path: path.relative(RAW, dir).split(path.sep).join("/") },
  };
  const meta = path.join(dir, "metadata.json");
  if (fs.existsSync(meta)) {
    try {
      const m = JSON.parse(fs.readFileSync(meta, "utf8"));
      if (m.name) spec.title = m.name;
      if (m.shortName) spec.abbr = m.shortName;
      if (m.language === "zh") {
        const hans = /simplified|简/i.test(String(m.name || "") + String(m.slug || ""));
        spec.lang = hans ? "zh-Hans" : "zh-Hant";
        spec.dir = "ltr";
      }
      if (m.year) spec.year = m.year;
    } catch { /* metadata is optional */ }
  }
  return spec;
}
function emitUnits(spec, units, vmap) {
  const byPage = new Map();
  const bookOrder = [];
  const notes = new Map();
  const heads = new Map();
  const alias = {};
  for (const u of units) {
    const book = BY_CODE.get(u.b);
    if (!book) continue;
    const native = `${book.osis}.${u.c}.${u.v}`;
    const shared = spec.map && vmap.has(native) ? vmap.get(native) : native;
    const pid = `${book.osis}.${u.c}`;
    const sharedPage = shared.slice(0, shared.lastIndexOf("."));
    const unit = { k: native, t: u.t };
    if (shared !== native) unit.n = String(u.v);
    if (u.h) addBag(heads, pid, shared, { t: u.h });
    if (u.f) for (const t of u.f) if (t) addBag(notes, pid, shared, { t });
    if (!byPage.has(pid)) {
      byPage.set(pid, { id: pid, group: u.b, u: [] });
      if (!bookOrder.includes(u.b)) bookOrder.push(u.b);
    }
    byPage.get(pid).u.push(unit);
    if (sharedPage !== pid && !(alias[sharedPage] || []).includes(pid)) (alias[sharedPage] = alias[sharedPage] || []).push(pid);
  }
  const pages = [...byPage.values()];
  const chTitle = NUM_TITLE[spec.lang] || ((b, c) => String(c));
  const bookNode = (code) => {
    const b = BY_CODE.get(code);
    return { id: b.osis, t: bookTitle(spec, code), kids: pages.filter((p) => p.group === code).map((p) => ({ id: p.id, t: chTitle(code, p.id.split(".")[1]) })) };
  };
  const g = GROUP_TITLES[spec.lang] || GROUP_TITLES.en;
  const nodes = [
    { id: "OT", t: g[0], kids: bookOrder.filter((c) => !BY_CODE.get(c).nt).map(bookNode) },
    { id: "NT", t: g[1], kids: bookOrder.filter((c) => BY_CODE.get(c).nt).map(bookNode) },
  ].filter((n) => n.kids.length);
  const layers = [];
  if (heads.size) layers.push({ id: "headings", title: { en: "Headings", "zh-Hant": "標題", "zh-Hans": "标题" }, kind: "heading", pages: heads });
  if (notes.size) layers.push({ id: "notes", title: { en: "Notes", "zh-Hant": "註", "zh-Hans": "注" }, kind: "note", pages: notes });
  const ver = Object.assign({}, spec, { layers, chunkId: (c) => `${c.pages[0].id}-${c.pages[c.pages.length - 1].id.split(".")[1]}` });
  return writeVersion({ id: "bible" }, ver, pages, nodes, alias);
}
function writeArchive(spec, files) {
  const rel = editionRel("bible", spec.id);
  forgetPrefix(rel);
  const dir = path.join(OUT, rel);
  fs.rmSync(dir, { recursive: true, force: true });
  const listed = [];
  const lines = [];
  for (const f of files) {
    const id = "f-" + f.rel.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-70);
    const buf = fs.readFileSync(f.abs);
    const crel = rel + "/.pkg/c/" + id;
    const put = putBytes(path.join(dir, ".pkg", "c", id), buf);
    remember(crel, crel, put.h, put.b, { kind: "data", mime: "application/octet-stream" }, false);
    listed.push({ id, sha256: put.h, size: put.b });
    lines.push({ k: id, t: f.rel.split(path.sep).join("/") + " · " + put.b + " bytes" });
  }
  const index = { v: spec.id, c: "index", pages: [{ id: "index", u: lines }] };
  const ibuf = Buffer.from(JSON.stringify(index));
  const irel = rel + "/.pkg/c/index";
  const ip = putBytes(path.join(dir, ".pkg", "c", "index"), ibuf);
  remember(irel, irel, ip.h, ip.b, { kind: "data", mime: "application/json" }, false);
  listed.unshift({ id: "index", sha256: ip.h, size: ip.b });
  const toc = put(path.join(dir, ".pkg", "toc"), { format: FORMAT, v: spec.id, nodes: [{ id: "index", t: "Files" }], alias: {}, archive: true });
  remember(rel + "/.pkg/toc", rel + "/.pkg/toc", toc.h, toc.b, { kind: "data", mime: "application/json" }, true);
  const bytes = listed.reduce((n, c) => n + c.size, 0) + toc.b;
  const edition = {
    format: FORMAT, work: "bible", id: spec.id, title: spec.title, sub: "Archive of the source files", abbrev: spec.abbr,
    lang: spec.lang, langName: LANG_NAME[spec.lang] || spec.lang, dir: spec.dir || "ltr", year: spec.year, source: spec.source,
    made: NOW, shape: "archive", pages: 1, units: lines.length, bytes, chunks: listed,
  };
  for (const k of Object.keys(edition)) if (edition[k] === undefined) delete edition[k];
  writeNode(rel, edition, { kind: "edition", opener: OPENER, name: spec.abbr || spec.id, lang: spec.lang, license: "", size: bytes });
  console.log(`  archive ${rel}: ${files.length} files, ${(bytes / 1048576).toFixed(2)} MB`);
  return { id: spec.id, title: spec.title, lang: spec.lang, bytes, units: lines.length, archive: true };
}
function patchPackedBlurb(pack) {
  const rel = "religion/christianity/bible";
  const manPath = path.join(pack, "manifest.json");
  if (!fs.existsSync(manPath)) return;
  const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
  const ent = man.files[rel];
  if (!ent) return;
  const file = path.join(pack, ent.file || rel + "/.body");
  const body = JSON.parse(fs.readFileSync(file, "utf8"));
  body.description = { en: "Editions of one work, read side by side.", "zh-Hant": "同一作品的各個版本，可對照閱讀。", "zh-Hans": "同一作品的各个版本，可对照阅读。" };
  const buf = Buffer.from(JSON.stringify(body));
  fs.writeFileSync(file, buf);
  ent.sha256 = sha(buf);
  ent.size = buf.length;
  fs.writeFileSync(manPath, JSON.stringify(man));
}
function publishRemaining() {
  const manFile = path.join(OUT, "manifest.json");
  MAN = JSON.parse(fs.readFileSync(manFile, "utf8"));
  const have = new Set(Object.entries(MAN.files).filter(([, e]) => e.meta && e.meta.kind === "edition").map(([k]) => k.split("/").pop()));
  const vmap = verseMap();
  const archives = [];
  const empty = [];
  const made = [];
  const langs = fs.readdirSync(RAW).filter((n) => fs.statSync(path.join(RAW, n)).isDirectory());
  for (const lang of langs) {
    for (const id of fs.readdirSync(path.join(RAW, lang))) {
      const dir = path.join(RAW, lang, id);
      if (!fs.statSync(dir).isDirectory() || have.has(id)) continue;
      const files = walkFiles(dir).filter((f) => !f.name.endsWith(".digest") && f.name !== "_source.json");
      const bytes = files.reduce((n, f) => n + f.size, 0);
      if (!bytes) { empty.push(id); console.log("  empty " + id); continue; }
      const spec = specForFolder(id, dir);
      let units = [];
      try { units = bestUnits(dir, files); } catch (e) { console.log("  parse " + id + " " + e.message); }
      if (spec.id.startsWith("ko-fhl")) units = units.map((u) => Object.assign(u, { t: u.t.replace(/ {2,}/g, "\u0001").replace(/ /g, "").replace(/\u0001/g, " ") }));
      if (units.length >= 200) {
        const row = emitUnits(spec, units, vmap);
        made.push(row);
      } else {
        const row = writeArchive(spec, files);
        archives.push(id);
        made.push(row);
      }
    }
  }
  flushManifest();
  patchPackedBlurb(OUT);
  const starterCat = path.join(ROOT, "packs", "knowledge", "catalog.json");
  if (fs.existsSync(starterCat)) {
    const j = JSON.parse(fs.readFileSync(starterCat, "utf8"));
    delete j.excluded;
    fs.writeFileSync(starterCat, JSON.stringify(j, null, 1));
  }
  patchPackedBlurb(path.join(ROOT, "packs", "knowledge"));
  const note = { made: made.map((m) => m.id), archives, empty };
  fs.mkdirSync("/tmp/knowledge", { recursive: true });
  fs.appendFileSync("/tmp/knowledge/progress.log", new Date().toISOString() + " rest " + JSON.stringify(note) + "\n");
  console.log(JSON.stringify(note));
}

// ---- main ---------------------------------------------------------------------------------
function catalogSummary() {
  const editions = [];
  for (const [rel, ent] of Object.entries(MAN.files)) {
    if (!ent.meta || ent.meta.kind !== "edition") continue;
    editions.push({ path: rel, name: ent.meta.name, lang: ent.meta.lang, license: ent.meta.license, size: ent.meta.size || ent.size || 0 });
  }
  editions.sort((a, b) => a.path.localeCompare(b.path));
  return {
    format: FORMAT, made: NOW, set: SET || "custom",
    shelves: SHELVES.map((s) => ({ path: s.path.join("/"), name: s.name.en, order: s.order })),
    editions,
    bytes: editions.reduce((n, e) => n + e.size, 0),
  };
}
function isChunkRel(rel) { return rel.includes("/.pkg/c/"); }
function stripChunks() {
  const manFile = path.join(OUT, "manifest.json");
  const man = JSON.parse(fs.readFileSync(manFile, "utf8"));
  let n = 0, bytes = 0;
  for (const [rel, ent] of Object.entries(man.files || {})) {
    if (!isChunkRel(rel)) continue;
    const file = path.join(OUT, ent.file || rel);
    if (fs.existsSync(file)) fs.rmSync(file);
    bytes += ent.size || 0;
    delete man.files[rel];
    n++;
  }
  fs.writeFileSync(manFile, JSON.stringify(man));
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) {
        if (name === "c" && path.basename(path.dirname(p)) === ".pkg") fs.rmSync(p, { recursive: true, force: true });
        else walk(p);
      }
    }
  };
  walk(OUT);
  console.log(`stripped ${n} chunks, ${(bytes / 1048576).toFixed(2)} MB from ${OUT}`);
}
function flushManifest() {
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(MAN));
  fs.writeFileSync(path.join(OUT, "catalog.json"), JSON.stringify(catalogSummary(), null, 1));
}
function mirrorCatalog() {
  const fullDir = path.join(ROOT, "packs", "knowledge-full");
  const man = JSON.parse(fs.readFileSync(path.join(fullDir, "manifest.json"), "utf8"));
  const next = { format: man.format || FORMAT, prefix: man.prefix || ["hub", "engine", "knowledge"], files: {} };
  const keep = new Set(["manifest.json", "catalog.json"]);
  for (const [rel, ent] of Object.entries(man.files || {})) {
    if (isChunkRel(rel) || ent.seed === false) continue;
    const fileRel = ent.file || rel;
    const from = path.join(fullDir, fileRel);
    const to = path.join(OUT, fileRel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    next.files[rel] = Object.assign({}, ent, { seed: true });
    keep.add(fileRel);
  }
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(next));
  const drop = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else {
        const rel = path.relative(OUT, p);
        if (!keep.has(rel)) drop.push(p);
      }
    }
  };
  walk(OUT);
  if (drop.length) spawnSync("rm", ["-f", ...drop], { stdio: "inherit" });
  logp("mirrored catalog " + Object.keys(next.files).length + " seed files, removed " + drop.length);
}
function yearEnds(epoch) {
  const civil = String(epoch && epoch.calendar && epoch.calendar.creation_day1_civil || "");
  const m = /^(\d+)/.exec(civil.trim());
  const bc = /bc/i.test(civil);
  return { t0: Number(epoch && epoch.calendar && epoch.calendar.GODSPEAKS_END), origin: m ? Number(m[1]) : 0, bc };
}
function yearName(ts, ends) {
  const year = 365.25 * 86400;
  const off = (Number(ts) - ends.t0) / year;
  const n = Math.round(ends.origin - off);
  const abs = Math.abs(n);
  const era = n >= 0 ? (ends.bc ? "BC" : "AD") : (ends.bc ? "AD" : "BC");
  return { n, abs, era };
}
function spanText(from, to, ends) {
  if (!Number.isFinite(ends.t0) || !ends.origin) return "";
  const a = yearName(Math.min(from, to), ends);
  const b = yearName(Math.max(from, to), ends);
  if (a.era === b.era) return a.abs === b.abs ? "c. " + a.abs + " " + a.era : "c. " + a.abs + "–" + b.abs + " " + a.era;
  return "c. " + a.abs + " " + a.era + "–" + b.abs + " " + b.era;
}
function patchJson(pack, rel, edit) {
  const manPath = path.join(pack, "manifest.json");
  const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
  const ent = man.files[rel];
  if (!ent) return false;
  const file = path.join(pack, ent.file || rel);
  const body = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!edit(body)) return false;
  const buf = Buffer.from(JSON.stringify(body));
  fs.writeFileSync(file, buf);
  ent.sha256 = sha(buf);
  ent.size = buf.length;
  fs.writeFileSync(manPath, JSON.stringify(man));
  return true;
}
function annotatePack(pack) {
  const epochPath = path.join("/Users/f/Project/biblemax", "canon", "epoch.json");
  const epoch = fs.existsSync(epochPath) ? JSON.parse(fs.readFileSync(epochPath, "utf8")) : {};
  const ends = yearEnds(epoch);
  const man = JSON.parse(fs.readFileSync(path.join(pack, "manifest.json"), "utf8"));
  let n = 0;
  for (const [rel, ent] of Object.entries(man.files || {})) {
    if (!ent.meta) continue;
    if (ent.meta.kind === "edition") {
      if (patchJson(pack, rel, (body) => {
        const name = LANG_NAME[body.lang] || body.langName || body.lang;
        if (!name || body.langName === name) return false;
        body.langName = name;
        return true;
      })) n++;
    }
    if (ent.meta.kind === "shelf") {
      const shelf = SHELVES.find((s) => s.path.join("/") === rel);
      if (shelf && patchJson(pack, rel, (body) => {
        if (body.icon === shelf.icon) return false;
        body.icon = shelf.icon;
        return true;
      })) n++;
    }
    if (ent.meta.kind === "order" && rel.endsWith("/.orders/history")) {
      if (patchJson(pack, rel, (body) => {
        if (!Array.isArray(body.bands)) return false;
        let changed = false;
        for (const b of body.bands) {
          const span = spanText(b.from, b.to, ends);
          if (span && b.span !== span) { b.span = span; changed = true; }
          if (b.unit !== "chapters") { b.unit = "chapters"; changed = true; }
        }
        return changed;
      })) n++;
    }
  }
  logp("annotated " + n + " catalog nodes in " + pack);
}
function foldTerm(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f\u0591-\u05c7]/g, "").toLowerCase();
}
function termsOfText(text) {
  const words = foldTerm(text).split(/[^a-z0-9\u4e00-\u9fff]+/).filter((w) => w.length >= 2 && w.length <= 48);
  const out = [];
  for (const w of words) {
    if (out.length >= 24) break;
    out.push(w);
    if (/[\u4e00-\u9fff]/.test(w)) {
      for (let i = 0; i < w.length - 1 && out.length < 24; i++) out.push(w.slice(i, i + 2));
    }
  }
  return out;
}
function shardOfTerm(term) {
  let h = 2166136261;
  for (const c of foldTerm(term)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return ((h >>> 0) % 256).toString(16).padStart(2, "0");
}
function buildIndexes(pack) {
  const manPath = path.join(pack, "manifest.json");
  const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
  const byWork = new Map();
  for (const [rel, ent] of Object.entries(man.files || {})) {
    if (!ent.meta || ent.meta.kind !== "edition") continue;
    const work = rel.split("/").slice(0, -1).join("/");
    if (!byWork.has(work)) byWork.set(work, []);
    byWork.get(work).push(rel);
  }
  let files = 0, bytes = 0;
  for (const [work, rels] of byWork) {
    const shards = new Map();
    const add = (term, key) => {
      const id = shardOfTerm(term);
      let bag = shards.get(id);
      if (!bag) { bag = new Map(); shards.set(id, bag); }
      let list = bag.get(term);
      if (!list) { list = []; bag.set(term, list); }
      if (list.length >= 16 || list.includes(key)) return;
      list.push(key);
    };
    for (const rel of rels) {
      const body = JSON.parse(fs.readFileSync(path.join(pack, (man.files[rel] && man.files[rel].file) || rel), "utf8"));
      for (const c of body.chunks || []) {
        const crel = rel + "/.pkg/c/" + c.id;
        const cent = man.files[crel];
        if (!cent) continue;
        const file = path.join(pack, cent.file || crel);
        if (!fs.existsSync(file)) continue;
        let chunk;
        try { chunk = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
        for (const p of chunk.pages || []) for (const u of p.u || []) {
          if (!u || !u.k) continue;
          for (const t of termsOfText(u.t || "")) add(t, String(u.k));
        }
      }
    }
    for (const [id, bag] of shards) {
      const terms = {};
      for (const [term, keys] of bag) terms[term] = keys;
      const buf = Buffer.from(JSON.stringify({ format: "eus.knowledge/1", shard: id, terms }));
      const rel = work + "/.pkg/ix/" + id;
      fs.mkdirSync(path.dirname(path.join(pack, rel)), { recursive: true });
      fs.writeFileSync(path.join(pack, rel), buf);
      man.files[rel] = { file: rel, sha256: sha(buf), size: buf.length, seed: false, meta: { kind: "data", mime: "application/json" } };
      files++;
      bytes += buf.length;
    }
    logp("index " + work + " shards " + shards.size);
  }
  fs.writeFileSync(manPath, JSON.stringify(man));
  logp("index files " + files + " " + (bytes / 1048576).toFixed(1) + " MB");
}
async function main() {
  if (ARGS.rest === "1") { publishRemaining(); return; }
  if (ARGS.index === "1") { buildIndexes(OUT); return; }
  if (ARGS.annotate === "1") { annotatePack(OUT); return; }
  if (ARGS["mirror-catalog"] === "1") { mirrorCatalog(); return; }
  if (ARGS["strip-chunks"] === "1") { stripChunks(); return; }
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(CACHE, { recursive: true });
  const ids = SET === "starter" ? STARTER_IDS : (ARGS.bible && ARGS.bible !== "1" && ARGS.bible !== "0" ? String(ARGS.bible).split(",") : null);
  const wantBible = ARGS.bible === "0" ? false : !!(ARGS.bible || SET || !ARGS.wiki);
  const manFile = path.join(OUT, "manifest.json");
  if (!wantBible && fs.existsSync(manFile)) {
    MAN = JSON.parse(fs.readFileSync(manFile, "utf8"));
    MAN.format = FORMAT;
    for (const rel of Object.keys(MAN.files)) if (rel === "reference" || rel.startsWith("reference/")) delete MAN.files[rel];
  } else MAN = { format: FORMAT, prefix: ["hub", "engine", "knowledge"], files: {} };
  let wikiN = 0;
  if (ARGS.wiki != null) wikiN = ARGS.wiki === "1" ? (SET === "full" ? 10000 : 2000) : Math.max(0, Number(ARGS.wiki) || 0);
  else if (SET === "starter") wikiN = 2000;
  else if (SET === "full") wikiN = 10000;
  const zhN = ARGS["wiki-zh"] != null ? Number(ARGS["wiki-zh"]) || 0 : (SET === "full" ? 10000 : 0);
  if (wantBible) fs.rmSync(path.join(OUT, "religion"), { recursive: true, force: true });
  if (wikiN) fs.rmSync(path.join(OUT, "reference"), { recursive: true, force: true });
  writeShelves();
  if (wantBible) {
    logp("Bible " + (SET || "custom") + " from " + RAW);
    buildBible(ids);
    flushManifest();
  }
  if (wikiN) {
    logp("Wikipedia simple=" + wikiN + " zh=" + zhN);
    await buildWiki(wikiN, zhN);
  }
  flushManifest();
  const cat = catalogSummary();
  fs.rmSync(path.join(OUT, "bible"), { recursive: true, force: true });
  fs.rmSync(path.join(OUT, "wiki"), { recursive: true, force: true });
  for (const e of cat.editions) console.log(`${e.path}: ${e.lang} ${e.license} ${(e.size / 1048576).toFixed(2)} MB`);
  console.log(`shelves: ${cat.shelves.map((s) => s.path).join(" | ")}`);
  console.log(`editions ${cat.editions.length}, ${(cat.bytes / 1048576).toFixed(2)} MB`);
  console.log("pack → " + OUT);
}
main().catch((e) => { console.error(e); process.exit(1); });
