// node test/knowledge.mjs — content nodes, eus.library/3 pack, catalog seed, bundled sha256, alignment
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, readdirSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { spawn } from "child_process";
import { createRequire } from "module";
import { articleUnits, parseWiki } from "../tools/wiki-text.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "vendor/qr-scanner.umd.min.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/media.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
  "hub/engine/knowledge.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const opener = ["hub", "engine", "knowledge"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function knowledgeApp() {
  const src = readFileSync(join(root, "hub/engine/knowledge.js"), "utf8");
  const m = src.match(/^LT\.registerApp\("engine\/knowledge",\s*([\s\S]*)\);\s*$/);
  if (!m) throw new Error("knowledge app shape");
  return (0, eval)("(" + m[1] + ")");
}
function diskRead(rel) {
  const p = join(root, "packs/knowledge", rel);
  return existsSync(p) ? readFileSync(p) : null;
}
function stop(k) {
  try { k.port.stop(); } catch {}
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
}

async function main() {
  const libSrc = readFileSync(join(root, "hub/engine/knowledge.js"), "utf8");
  ok(!libSrc.includes("Add texts") && !libSrc.includes("webkitdirectory"), "reader has no add-texts import");
  ok(libSrc.includes('kernel.call("pkg.keep"'), "keep offline uses the download manager");
  ok(!/bible|kjv|Genesis/i.test(libSrc), "reader has no bible-specific code");
  ok(LT.BOOT_ABI >= 157, "BOOT_ABI >= 157");

  const manPath = join(root, "packs/knowledge/manifest.json");
  ok(existsSync(manPath), "pack manifest exists");
  const man = JSON.parse(readFileSync(manPath, "utf8"));
  ok(man.format === "eus.library/3" && man.prefix.join("/") === "hub/engine/knowledge", "pack format v3");
  const files = man.files || {};
  const shelves = Object.entries(files).filter(([, e]) => e.meta && e.meta.kind === "shelf").map(([k]) => k);
  ok(shelves.includes("religion/christianity") && shelves.includes("reference/encyclopedias"), "shelf tree");
  const editions = Object.entries(files).filter(([, e]) => e.meta && e.meta.kind === "edition");
  const editionIds = editions.map(([k]) => k.split("/").pop());
  ok(editionIds.includes("en-kjv") && editionIds.includes("en-web") && editionIds.includes("zh-cuv") && editionIds.includes("zh-cuvs"), "starter editions");
  ok(["en-kjv", "en-web", "zh-cuv", "zh-cuvs"].every((id) => editionIds.includes(id)), "starter seed keeps the reading set");
  ok(editions.some(([k]) => k.split("/").length >= 4), "edition path is nested past three segments");
  const chunkFiles = Object.keys(files).filter((k) => k.includes("/.pkg/c/"));
  ok(chunkFiles.length === 0, "starter bundle lists no chunk files");
  const kj = editions.find(([k]) => k.endsWith("/en-kjv"));
  ok(!!kj, "en-kjv edition");
  const kjBody = JSON.parse(readFileSync(join(root, "packs/knowledge", kj[1].file)));
  const c0 = kjBody.chunks[0];
  const cPath = kj[0] + "/.pkg/c/" + c0.id;
  ok(kjBody.chunks.length > 100 && !files[cPath] && !existsSync(join(root, "packs/knowledge", cPath)), "chunks stay out of the starter bundle");
  const cBytes = readFileSync(join(root, "packs/knowledge-full", cPath));
  const cHash = U.hex(await U.sha256(cBytes));
  ok(cHash === c0.sha256, "edition lists the full-pack chunk hash");
  ok(files[kj[0] + "/.pkg/toc"] && files[kj[0] + "/.pkg/toc"].seed === true, "toc is catalog");
  ok(files["religion/christianity/bible"] && files["religion/christianity/bible"].meta.kind === "work", "work node");
  ok(files["religion/christianity/bible/.maps/wlc-kjv"] && files["religion/christianity/bible/.maps/wlc-kjv"].meta.kind === "map", "starter ships the versification map");
  ok(files["religion/christianity/bible/.orders/canon"] && files["religion/christianity/bible/.orders/history"], "starter ships reading orders");
  ok(files["reference/encyclopedias/wiki/simple"] && files["reference/encyclopedias/wiki/simple"].meta.kind === "edition", "starter wiki edition");

  const id = await LT.deriveIdentity(["lib", "lib", "lib"], "lib@x");
  const k = await LT.Kernel.boot(id);
  stop(k);
  const app = knowledgeApp();

  const shelf = ["hub", "libtest", "shelf"];
  await k.db.writeJSON(shelf, { name: { en: "Shelf" }, order: 1 }, { kind: "shelf", opener, name: "Shelf" });
  ok(!(await k.canRun(shelf)), "content shelf is not runnable");
  ok((await k.launchMode(shelf)) === "open", "content opens");
  ok((await k.resolveOpener(shelf)).join("/") === "hub/engine/knowledge", "content opener is the reader");
  const deep = [...shelf, "GEN.1"];
  ok(!(await k.canRun(deep)), "missing tail under content is not a program");
  ok((await k.resolveOpener(deep)).join("/") === "hub/engine/knowledge", "deep link uses the ancestor opener");
  await k.db.writeJSON(["hub", "libtest", "plain"], "hello", { kind: "doc", name: "plain" });
  ok(await k.canRun(["hub", "libtest", "plain"]), "extensionless hub text stays runnable");
  ok(await k.canRun(["hub", "engine", "knowledge"]), "the reader itself stays runnable");

  const child = [...shelf, "inner"];
  await k.db.writeJSON(child, { name: { en: "Inner" } }, { kind: "shelf", opener, name: "Inner" });
  const entry = await LT.Sign.hubEntry(k, shelf);
  ok(entry && entry.content && entry.kind === "shelf" && entry.opener.join("/") === "hub/engine/knowledge", "hubEntry content item");
  ok(entry.kids.includes("inner") && entry.app === false, "content shelf lists kids and is not an app");

  let layer = ["hub", "engine", "knowledge"];
  for (const n of ["a", "b", "c", "d"]) {
    layer = [...layer, n];
    await k.db.writeJSON(layer, { name: { en: n }, order: 1 }, { kind: "shelf", opener, name: n });
  }
  await k.db.writeJSON([...layer, "book"], { title: { en: "Book" }, scheme: "x" }, { kind: "work", opener, name: "Book", scheme: "x" });
  const deepKids = await app(k, {}, LT, { probe: "shelf", path: layer });
  ok(Array.isArray(deepKids) && deepKids.some((r) => r.meta.kind === "work" && r.path.at(-1) === "book"), "reader walks a shelf four levels down");

  const seedN = Object.values(files).filter((e) => e.seed).length;
  const seeded = await LT.seedBundledCatalog(k.db, {
    sources: [{ prefix: ["hub", "engine", "knowledge"], dir: "packs/knowledge" }],
    read: diskRead,
    claimTs: 1,
  });
  ok(seeded.n === seedN, "catalog seed writes every seed entry (" + seeded.n + "/" + seedN + ")");
  const again = await LT.seedBundledCatalog(k.db, {
    sources: [{ prefix: ["hub", "engine", "knowledge"], dir: "packs/knowledge" }],
    read: diskRead,
    claimTs: 1,
  });
  ok(again.n === 0 && again.skipped === seedN, "catalog seed skips nodes already held");
  const shelfBody = await k.db.resolveJSON(["hub", "engine", "knowledge", "religion"]);
  ok(shelfBody && shelfBody.name && shelfBody.name.en === "Religion" && shelfBody.name["zh-Hant"], "seeded shelf body");
  const workMeta = await k.db.meta(["hub", "engine", "knowledge", "religion", "christianity", "bible"]);
  ok(workMeta && workMeta.kind === "work" && workMeta.scheme && workMeta.opener.join("/") === "hub/engine/knowledge", "seeded work meta");
  const edMeta = await k.db.meta(["hub", "engine", "knowledge", ...kj[0].split("/")]);
  ok(edMeta && edMeta.kind === "edition" && edMeta.lang && edMeta.size > 0, "seeded edition meta");
  ok(await k.db.resolve(["hub", "engine", "knowledge", ...kj[0].split("/"), ".pkg", "toc"]) !== undefined, "toc is seeded");
  ok(await k.db.resolve(["hub", "engine", "knowledge", ...cPath.split("/")]) === undefined, "chunks are not seeded");
  const seededEd = await k.db.resolveJSON(["hub", "engine", "knowledge", ...kj[0].split("/")]);
  ok(seededEd.chunks[0].sha256 === c0.sha256, "seeded edition lists the chunk hash");
  const badSeed = await LT.seedBundledCatalog(k.db, {
    sources: [{
      prefix: ["hub", "bad"],
      dir: "bad",
      read: (rel) => rel === "manifest.json"
        ? U.utf8(JSON.stringify({ files: { x: { file: "x", sha256: "00".repeat(32), seed: true, meta: { kind: "shelf", opener, name: "X" } } } }))
        : U.utf8("{}"),
    }],
    claimTs: 1,
  });
  ok(badSeed.n === 0 && (await k.db.resolve(["hub", "bad", "x"])) === undefined, "seed rejects a sha256 mismatch");

  const good = U.utf8(JSON.stringify({ a: 1 }));
  const goodHash = U.hex(await U.sha256(good));
  const bad = U.utf8(JSON.stringify({ a: 2 }));
  const rel = "zed/.pkg/c/1";
  const manifest = { files: { [rel]: { file: rel, sha256: goodHash, size: good.length, seed: false, meta: { kind: "data", mime: "application/json" } } } };
  const src = { prefix: ["hub", "engine", "knowledge"], dir: "mem" };
  let mode = "bad";
  const read = () => (mode === "bad" ? bad : good);
  const miss = await LT.bundledFill(k, ["hub", "engine", "knowledge", "zed", ".pkg", "c", "1"], { sources: [src], manifest, read });
  ok(miss.mismatch === 1 && miss.signed === 0, "bundled fill refuses a bad sha256");
  ok((await k.db.verdict(["hub", "engine", "knowledge", "zed", ".pkg", "c", "1"]).catch(() => null)) == null, "mismatch writes nothing");
  mode = "good";
  const hit = await LT.bundledFill(k, ["hub", "engine", "knowledge", "zed", ".pkg", "c", "1"], { sources: [src], manifest, read });
  ok(hit.signed === 1 && hit.ok, "bundled fill signs matching bytes");
  const verdict = await k.db.verdict(["hub", "engine", "knowledge", "zed", ".pkg", "c", "1"]);
  ok(verdict && verdict.hash === goodHash, "signed hash is the byte hash");
  ok((await k.db.resolveJSON(["hub", "engine", "knowledge", "zed", ".pkg", "c", "1"])).a === 1, "filled body is the bundle");

  const prevSources = LT.BUNDLED_SOURCES;
  const needRel = "need/.pkg/c/n";
  const needBytes = U.utf8(JSON.stringify({ n: 7 }));
  const needHash = U.hex(await U.sha256(needBytes));
  const needMan = U.utf8(JSON.stringify({ files: { [needRel]: { sha256: needHash, seed: false, meta: { kind: "data", mime: "application/json" } } } }));
  LT.BUNDLED_SOURCES = [{
    prefix: ["hub", "engine", "knowledge"],
    dir: "mem-need",
    read: (r) => (r === "manifest.json" ? needMan : r === needRel ? needBytes : null),
  }];
  await k.port.need(["hub", "engine", "knowledge", "need", ".pkg", "c", "n"], { bundledMs: 0 });
  let saw = false;
  for (let i = 0; i < 50 && !saw; i++) {
    await sleep(20);
    const row = await k.db.resolveJSON(["hub", "engine", "knowledge", "need", ".pkg", "c", "n"]).catch(() => null);
    saw = !!(row && row.n === 7);
  }
  LT.BUNDLED_SOURCES = prevSources;
  ok(saw, "net.need falls back to the bundled source");
  const needV = await k.db.verdict(["hub", "engine", "knowledge", "need", ".pkg", "c", "n"]);
  ok(needV && needV.hash === needHash, "need fallback hash matches the bundle");

  const w = ["hub", "engine", "knowledge", "t", "w"];
  const A = [...w, "a"];
  const B = [...w, "b"];
  const tocOf = (id, alias) => ({ format: "eus.library/3", v: id, nodes: [{ id: "B", t: "Book", kids: [{ id: "B.1", t: "1", c: "c1" }] }], alias: alias || {} });
  const page = (units) => ({ pages: [{ id: "B.1", u: units }] });
  const dataMeta = { kind: "data", mime: "application/json" };
  await k.db.writeJSON([...A, ".pkg", "toc"], tocOf("a"), dataMeta);
  await k.db.writeJSON([...B, ".pkg", "toc"], tocOf("b"), dataMeta);
  await k.db.writeJSON([...A, ".pkg", "c", "c1"], page([{ k: "B.1.1", t: "In the beginning" }, { k: "B.1.2", t: "the earth" }]), dataMeta);
  await k.db.writeJSON([...B, ".pkg", "c", "c1"], page([{ k: "B.1.1", t: "Au commencement" }, { k: "B.1.3", t: "extra" }]), dataMeta);
  const aligned = await app(k, {}, LT, {
    probe: "align",
    pid: "B.1",
    vers: [
      { id: "a", path: A, meta: { abbrev: "A" } },
      { id: "b", path: B, meta: { abbrev: "B" } },
    ],
  });
  ok(aligned.rows.map((r) => r.k).join(",") === "B.1.1,B.1.3,B.1.2", "alignment keeps lead order and inserts the other edition");
  ok(aligned.rows[0].cells[1][0].t === "Au commencement", "shared key lines up");
  ok(aligned.rows[1].extra && aligned.rows[1].cells[0].length === 0, "key only in the second edition is extra");
  ok(aligned.rows[2].cells[1].length === 0 && aligned.rows[2].cells[0][0].t === "the earth", "lead-only key stays empty in the other column");

  const C = [...w, "c"];
  const D = [...w, "d"];
  await k.db.writeJSON([...C, ".pkg", "toc"], tocOf("c"), dataMeta);
  await k.db.writeJSON([...D, ".pkg", "toc"], tocOf("d", { "Joel.2": ["Joel.3"] }), dataMeta);
  await k.db.writeJSON([...C, ".pkg", "c", "c1"], page([{ k: "Joel.2.28", t: "afterward" }]), dataMeta);
  await k.db.writeJSON([...D, ".pkg", "c", "c1"], page([{ k: "Joel.3.1", t: "אחרי כן" }]), dataMeta);
  const mapped = await app(k, {}, LT, {
    probe: "align",
    pid: "B.1",
    maps: { "wlc-kjv": { pairs: [["Joel.3.1", "Joel.2.28"]] } },
    vers: [
      { id: "c", path: C, meta: { abbrev: "C" } },
      { id: "d", path: D, meta: { abbrev: "D", map: "wlc-kjv" } },
    ],
  });
  ok(mapped.rows.length === 1 && mapped.rows[0].k === "Joel.2.28" && mapped.rows[0].cells[1][0].t === "אחרי כן", "versification map aligns a native key onto the shared key");

  const ordered = await app(k, {}, LT, {
    probe: "order",
    order: { kind: "time", nodes: [{ id: "late", ts: 20, band: "b" }, { id: "early", ts: 10, band: "a" }] },
  });
  ok(ordered.ids.join(",") === "early,late" && ordered.kind === "time" && ordered.bands.join(",") === "a,b", "time order sorts by anchor and keeps era bands");

  const layered = await app(k, {}, LT, {
    probe: "layer",
    kinds: { notes: "note", morph: "morph" },
    on: { morph: false },
    layers: { notes: { "B.1.1": [{ t: "a note" }] }, morph: { "B.1.1": [{ w: "word", m: "N" }] } },
    units: [{ k: "B.1.1", t: "line" }],
  });
  ok(layered.units[0].layers.notes.items[0].t === "a note" && !layered.units[0].layers.morph, "layer overlay keeps notes and hides a layer turned off");

  const shard = await app(k, {}, LT, { probe: "shard", term: "wisdom", text: "wisdom and more" });
  ok(/^[0-9a-f]{2}$/.test(shard.id) && shard.terms.includes("wisdom"), "a search term names one shard");
  const found = await app(k, {}, LT, {
    probe: "search",
    q: "wisdom",
    works: [
      { key: "a/one", title: "One", shards: { [shard.id]: { terms: { wisdom: ["K1"] } } } },
      { key: "b/two", title: "Two", shards: { [shard.id]: { terms: { wisdom: ["K2"] } } } },
    ],
    layers: [
      { work: "a/one", key: "K1", t: "a wisdom note", weight: 2, title: "One" },
      { work: "b/two", key: "K9", t: "a wisdom note", weight: 0, title: "Two" },
    ],
  });
  ok(found.hits.filter((h) => h.kind === "entry").map((h) => h.k).sort().join(",") === "K1,K2", "search hits entries in two works");
  ok(found.hits.some((h) => h.kind === "layer" && h.k === "K1") && !found.hits.some((h) => h.k === "K9"), "search keeps a trusted note and drops a stranger");
  const readerPub = "ab".repeat(32);
  const claim = await app(k, {}, LT, { probe: "claim", pub: readerPub, work: ["hub", "engine", "knowledge", "w"], key: "K1", kind: "edit", text: "better", at: 5 });
  ok(claim.path.join("/") === "hub/engine/knowledge/w/.overlays/" + readerPub, "a suggestion is signed under the reader");
  ok(claim.body.scope === "community" && claim.body.entries.K1[0].kind === "edit" && claim.body.entries.K1[0].t === "better", "the edit names the entry key");
  const feed = await app(k, {}, LT, {
    probe: "feed", me: "aa", trust: { bb: 2 },
    layers: [
      { pub: "aa", at: 1, key: "K1", t: "mine", work: "w" },
      { pub: "bb", at: 3, key: "K2", t: "friend", work: "w" },
      { pub: "cc", at: 9, key: "K3", t: "stranger", work: "w" },
    ],
  });
  ok(feed.length === 2 && feed[0].pub === "bb" && feed.every((r) => r.pub !== "cc"), "recent changes are people I trust, newest first");
  ok(libSrc.includes("Add a note") && libSrc.includes("Suggest an edit") && libSrc.includes("Recent changes"), "entry actions and the changes feed are in the reader");

  const Q = [...w, "q"];
  const Z = [...w, "z"];
  const qToc = { format: "eus.library/3", v: "q", nodes: [{ id: "Q42", t: "Douglas Adams", c: "c1" }], alias: {} };
  await k.db.writeJSON([...Q, ".pkg", "toc"], qToc, dataMeta);
  await k.db.writeJSON([...Z, ".pkg", "toc"], qToc, dataMeta);
  await k.db.writeJSON([...Q, ".pkg", "c", "c1"], { pages: [{ id: "Q42", u: [{ k: "Q42#0.1", t: "English" }] }] }, dataMeta);
  await k.db.writeJSON([...Z, ".pkg", "c", "c1"], { pages: [{ id: "Q42", u: [{ k: "Q42#0.1", t: "中文" }] }] }, dataMeta);
  const wikiAligned = await app(k, {}, LT, {
    probe: "align",
    pid: "Q42",
    vers: [
      { id: "simple", path: Q, meta: { abbrev: "simple" } },
      { id: "zh", path: Z, meta: { abbrev: "zh" } },
    ],
  });
  ok(wikiAligned.rows[0].k === "Q42#0.1" && wikiAligned.rows[0].cells[0][0].t === "English" && wikiAligned.rows[0].cells[1][0].t === "中文", "same Wikidata key lines up across languages");

  const fileCaption = parseWiki("[[File:Bust of Socrates.JPG|thumb|Bust of [[Socrates]]. Roman copy of an [[wikt:original|original]] thought to be carved by Lysippos.]]\n'''Philosophy''' is the study of wisdom.\n<gallery>\nFile:A.jpg|caption\n</gallery>\n[[File:David - The Death of Socrates.jpg|thumb|350px|[[蘇格拉底]]之死，由[[雅克·路易·大卫]]所繪（1787年）]]\n");
  const fileText = fileCaption.sections.flatMap((s) => s.paras.map((p) => p.text)).join("\n");
  ok(fileText.includes("Philosophy is the study of wisdom") && !/\]\]|\{\{|\|thumb|px\|/.test(fileText) && !fileText.includes("Lysippos") && !fileText.includes("1787"), "nested file captions and galleries are stripped");
  const parsed = parseWiki("{{Infobox person\n|name=Ada\n|birth_date=1815\n}}\nAda wrote.\n== Life ==\nShe met [[Charles Babbage|Babbage]].");
  const mapQ = new Map([["Charles Babbage", "Q46633"]]);
  const units = articleUnits("Q7259", parsed, mapQ);
  ok(units.some((u) => u.k === "Q7259#0.1") && units.some((u) => u.k === "Q7259#life") && units.some((u) => u.links && u.links[0].k === "Q46633"), "article keys are the QID plus a section anchor");
  ok(parsed.facts.some((f) => f.k === "birth_date" && f.v.includes("1815")), "infobox facts survive template stripping");

  const fullPath = join(root, "packs/knowledge-full/manifest.json");
  ok(existsSync(fullPath), "full pack manifest");
  const full = JSON.parse(readFileSync(fullPath, "utf8"));
  ok(full.format === "eus.library/3", "full pack format v3");
  const fullIds = Object.entries(full.files).filter(([, e]) => e.meta && e.meta.kind === "edition").map(([k]) => k.split("/").pop());
  for (const id of ["en-kjv", "en-asv", "en-web", "en-ylt", "en-darby", "en-bbe", "en-bsb", "zh-cuv", "zh-cuvs", "zh-cuvl", "he-wlc", "el-sblgnt", "el-byz", "el-lxx", "el-tr1550", "simple", "zh"]) {
    ok(fullIds.includes(id), "full includes " + id);
  }
  for (const id of ["en-esv", "en-niv", "en-nasb", "en-nlt", "en-nkjv", "zh-rcuv", "zh-ncv", "zh-tcv", "zh-tcv2019", "zh-sigao", "zh-chisb", "zh-lzz", "ko-krv", "he-bhs-fhl", "el-fhlwh", "el-lxx-fhl"]) {
    ok(fullIds.includes(id), "full includes " + id);
  }
  const cat = JSON.parse(readFileSync(join(root, "packs/knowledge-full/catalog.json"), "utf8"));
  ok(!cat.excluded, "catalog lists editions only");
  const esv = Object.entries(full.files).find(([k, e]) => e.meta && e.meta.kind === "edition" && k.endsWith("/en-esv"));
  if (esv) {
    const body = JSON.parse(readFileSync(join(root, "packs/knowledge-full", esv[1].file || esv[0]), "utf8"));
    const src = (body.chunks || []).map((c) => c.source).filter(Boolean);
    if (src.length) ok(src.every((s) => /^ipfs:\/\/bafy/.test(s)) && !body.chunks.some((c) => c.cid), "chunk source is only ipfs");
  }
  const fullChunkBytes = Object.entries(full.files).filter(([k]) => k.includes("/.pkg/c/")).reduce((n, [, e]) => n + (e.size || 0), 0);
  ok(chunkFiles.length === 0 && fullChunkBytes > 100 * 1048576, "full pack is larger than the starter");
  const wikiChunkDir = join(root, "packs/knowledge-full/reference/encyclopedias/wiki/simple/.pkg/c");
  if (existsSync(wikiChunkDir)) {
    const names = readdirSync(wikiChunkDir).filter((n) => n !== "About-about").sort();
    const residue = /\]\]|\{\{|\|thumb|px\|/;
    const seen = new Set();
    let dirty = 0, checked = 0;
    for (let i = 0; checked < 20 && i < names.length * 2; i++) {
      const name = names[Math.floor((i * 9973) % names.length)];
      if (seen.has(name)) continue;
      seen.add(name);
      checked++;
      const chunk = JSON.parse(readFileSync(join(wikiChunkDir, name), "utf8"));
      const text = (chunk.pages || []).flatMap((p) => (p.u || []).map((u) => u.t || "")).join("\n");
      if (residue.test(text)) dirty++;
    }
    ok(checked === 20 && dirty === 0, "20 wiki chunks have no markup residue");
  }
  const hist = JSON.parse(readFileSync(join(root, "packs/knowledge/religion/christianity/bible/.orders/history/.body"), "utf8"));
  const patriarchs = (hist.bands || []).find((b) => b.id === "patriarchs");
  ok(patriarchs && patriarchs.span && patriarchs.unit === "chapters" && /BC/.test(patriarchs.span), "timeline band carries a span and a unit");
  const relShelf = JSON.parse(readFileSync(join(root, "packs/knowledge/religion/.body"), "utf8"));
  ok(relShelf.icon && relShelf.icon !== "R", "shelf metadata carries an icon");
  const greek = JSON.parse(readFileSync(join(root, "packs/knowledge/religion/christianity/bible/el-sblgnt/.body"), "utf8"));
  ok(greek.langName === "Ancient Greek" && greek.lang === "grc", "edition metadata names its language");

  const packDir = mkdtempSync(join(tmpdir(), "libpack-"));
  const dataDir = mkdtempSync(join(tmpdir(), "libdata-"));
  const shelfBytes = Buffer.from(JSON.stringify({ name: { en: "Shelf" } }));
  const shelfHash = U.hex(await U.sha256(shelfBytes));
  const tiny = {
    format: "eus.library/3", prefix: ["hub", "engine", "knowledge"],
    files: { shelf: { file: "shelf.body", sha256: shelfHash, size: shelfBytes.length, seed: true, meta: { kind: "shelf", opener, name: "Shelf" } } },
  };
  writeFileSync(join(packDir, "manifest.json"), JSON.stringify(tiny));
  writeFileSync(join(packDir, "shelf.body"), shelfBytes);
  const published = await new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, "tools/publish-library.mjs"), "--pack=" + packDir, "--data=" + dataDir, "--all"], { cwd: root });
    let buf = "";
    child.stdout.on("data", (d) => { buf += d; });
    child.stderr.on("data", (d) => { buf += d; });
    child.on("close", (code) => resolve({ code, buf }));
  });
  const line = published.buf.trim().split("\n").filter((s) => s.startsWith("{")).pop();
  const pub = line ? JSON.parse(line) : null;
  ok(published.code === 0 && pub && pub.ok && pub.signed === 1 && pub.sig && pub.sig.length >= 64, "publish tool signs the pack into a temp node");
  const note = JSON.parse(readFileSync(join(dataDir, "library.json"), "utf8"));
  ok(note.dir === packDir && note.format === "eus.library/3", "publish writes the host pointer");
  const require = createRequire(import.meta.url);
  const { attachServices } = require(join(root, "foundation/host/svc.js"));
  const prevData = process.env.EUS_DATA;
  process.env.EUS_DATA = dataDir;
  const host = attachServices({ invoke() { return Promise.resolve({}); }, on() { return () => {}; }, shutdown() {} }, { dataDir });
  const hostHit = await host.invoke("bundle.read", { path: join(packDir, "shelf.body") });
  const hostMiss = await host.invoke("bundle.read", { path: join(packDir, "..", "shelf.body") });
  process.env.EUS_DATA = prevData;
  ok(hostHit && hostHit.found && Buffer.from(hostHit.b64, "base64").equals(shelfBytes), "host bundle.read returns a pack file");
  ok(hostMiss && hostMiss.found === false, "host bundle.read rejects a parent path");
  rmSync(packDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
