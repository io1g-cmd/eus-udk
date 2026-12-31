// node test/github.mjs — hostile-input-first tests + fake kernel + real kernel + optional live check
// for core/github.js. Uses three local HTTP servers standing in for api.github.com,
// raw.githubusercontent.com, and cdn.jsdelivr.net.
import { readFileSync } from "fs";
import { createServer } from "http";
import { gzipSync } from "zlib";
import { createHash } from "crypto";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

// Load minimal stack first to test core/github.js with a fake kernel, then load full kernel later.
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/carry.js", "core/github.js"]) {
  (0, eval)(readFileSync(join(root, f), "utf8"));
}

const { LT } = globalThis;
const U = LT.U;
const GH = LT.GitHub;

let pass = 0, fail = 0, skipped = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log("ok", name); }
  else { fail++; console.error("FAIL:", name); }
};
const skip = (name) => { skipped++; console.log("skip", name); };

async function throwsCode(fn, codeOrRe, label) {
  try {
    await fn();
    ok(false, label + " (did not throw)");
  } catch (e) {
    const hit = typeof codeOrRe === "string"
      ? (e && (e.code === codeOrRe || e.name === codeOrRe))
      : (codeOrRe instanceof RegExp && (codeOrRe.test(String(e && e.code || "")) || codeOrRe.test(String(e && e.message || e))));
    ok(hit, label + (hit ? "" : ` [got code=${e && e.code} name=${e && e.name} msg=${e && e.message}]`));
  }
}

const sha256Hex = (data) => createHash("sha256").update(typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data)).digest("hex");
const mkCommit = (tag) => createHash("sha1").update(String(tag)).digest("hex");

// ---- Minimal in-memory Fake Kernel (matches BlobStore + Local + PathDB + Ledger surface) ---
function makeFakeKernel(name = "fake") {
  const pubHex = sha256Hex("pub:" + name);
  const traceid = name + "@test";
  const blobsMap = new Map();
  const partialsMap = new Map(); // hash -> { total, parts: Map<seq, Uint8Array> }
  const localMap = new Map();
  const claimsMap = new Map(); // pathKey -> { hash, meta }
  const installedList = [];
  const events = [];
  const svcMap = new Map();
  const docsMap = new Map();

  const blobs = {
    async has(h) { return blobsMap.has(h); },
    async get(h) {
      const b = blobsMap.get(h);
      if (!b) return undefined;
      if (sha256Hex(b) !== h) { blobsMap.delete(h); return undefined; }
      return b;
    },
    async put(bytes) {
      const u = U.toU8(bytes).slice();
      const h = sha256Hex(u);
      blobsMap.set(h, u);
      partialsMap.delete(h);
      return h;
    },
    async del(h) { blobsMap.delete(h); partialsMap.delete(h); },
    async putJSON(o) { return blobs.put(U.utf8(U.canon(o))); },
    async getJSON(h) { const b = await blobs.get(h); return b ? JSON.parse(U.text(b)) : undefined; },
    async putPart(h, seq, total, bytes) {
      let p = partialsMap.get(h);
      if (!p) { p = { total, parts: new Map() }; partialsMap.set(h, p); }
      p.total = total;
      p.parts.set(seq, U.toU8(bytes).slice());
      return blobs.progress(h);
    },
    async progress(h) {
      if (blobsMap.has(h)) return { hash: h, total: 1, have: [0], done: true, pct: 100 };
      const p = partialsMap.get(h);
      if (!p) return { hash: h, total: 0, have: [], done: false, pct: 0 };
      const have = [...p.parts.keys()].sort((a, b) => a - b);
      return { hash: h, total: p.total, have, done: have.length === p.total, pct: Math.floor((100 * have.length) / p.total) };
    },
    async assemble(h) {
      const p = partialsMap.get(h);
      if (!p || p.parts.size !== p.total) return null;
      const parts = [];
      for (let i = 0; i < p.total; i++) parts.push(p.parts.get(i));
      const all = U.concat(...parts);
      if (sha256Hex(all) !== h) { partialsMap.delete(h); return null; }
      blobsMap.set(h, all);
      partialsMap.delete(h);
      return h;
    },
    async clearPartial(h) { partialsMap.delete(h); },
    _map: blobsMap,
    _partials: partialsMap,
  };

  const local = {
    async get(key) { const k = Array.isArray(key) ? key.join("\n") : String(key); return localMap.has(k) ? structuredClone(localMap.get(k)) : undefined; },
    async set(key, v) { const k = Array.isArray(key) ? key.join("\n") : String(key); localMap.set(k, structuredClone(v)); },
    async del(key) { const k = Array.isArray(key) ? key.join("\n") : String(key); localMap.delete(k); },
    async keys(prefix) {
      const pre = Array.isArray(prefix) ? prefix.join("\n") : String(prefix || "");
      return [...localMap.keys()].filter((k) => !pre || k === pre || k.startsWith(pre + "\n"));
    },
    _map: localMap,
  };

  const ledger = {
    async claim(_id, segs, hash, meta = "") {
      const key = (Array.isArray(segs) ? segs : String(segs).split("\n")).join("\n");
      if (hash) claimsMap.set(key, { path: key, pub: pubHex, hash, meta });
      else claimsMap.set(key, { path: key, pub: pubHex, hash: "", meta: "" });
      return claimsMap.get(key);
    },
    async referencedHashes() {
      const s = new Set();
      for (const c of claimsMap.values()) { if (c.hash) s.add(c.hash); if (c.meta) s.add(c.meta); }
      return s;
    },
    async at(segs) {
      const key = (Array.isArray(segs) ? segs : String(segs).split("\n")).join("\n");
      const c = claimsMap.get(key);
      return c ? [c] : [];
    },
    _map: claimsMap,
  };

  const db = {
    async write(segs, bytes, meta) {
      const hash = await blobs.put(bytes);
      const mh = meta ? await blobs.putJSON(Object.assign({}, meta, { size: U.toU8(bytes).length })) : "";
      return ledger.claim(null, segs, hash, mh);
    },
    async remove(segs, opts) {
      const key = (Array.isArray(segs) ? segs : String(segs).split("\n")).join("\n");
      await ledger.claim(null, segs, "");
      if (opts && opts.tree) {
        for (const ck of [...claimsMap.keys()]) {
          if (ck.startsWith(key + "\n")) await ledger.claim(null, ck.split("\n"), "");
        }
      }
    },
    async resolve(segs) {
      const key = (Array.isArray(segs) ? segs : String(segs).split("\n")).join("\n");
      const c = claimsMap.get(key);
      return c && c.hash ? blobs.get(c.hash) : undefined;
    },
    async meta(segs) {
      const key = (Array.isArray(segs) ? segs : String(segs).split("\n")).join("\n");
      const c = claimsMap.get(key);
      return c && c.meta ? blobs.getJSON(c.meta) : undefined;
    },
  };

  const k = {
    id: { pubHex, traceid },
    blobs, local, ledger, db,
    trust: {
      activityHome: () => ["activity", traceid, pubHex],
      profileHome: () => ["profile", traceid, pubHex],
    },
    async install(row) {
      const key = row.path.join("\n");
      const idx = installedList.findIndex((x) => x.path.join("\n") === key);
      if (idx >= 0) installedList[idx] = row; else installedList.push(row);
    },
    async uninstall(path) {
      const key = (Array.isArray(path) ? path : String(path).split("\n")).join("\n");
      const idx = installedList.findIndex((x) => x.path.join("\n") === key);
      if (idx >= 0) installedList.splice(idx, 1);
    },
    async listInstall() { return installedList.slice(); },
    emit(ev, data) { events.push({ ev, data }); },
    svc(ns, api, docs) { svcMap.set(ns, api); docsMap.set(ns, docs || {}); },
    call(ref, params) {
      const [ns, m] = String(ref).split(".");
      const fn = svcMap.get(ns) && svcMap.get(ns)[m];
      if (!fn) throw new Error("missing svc " + ref);
      return fn(params);
    },
    _events: events,
    _docs: docsMap,
  };
  GH.mount(k);
  return k;
}

// ---- Three Local Mock HTTP Servers (api, raw, jsdelivr) -----------------------------------
function makeMockGitHub() {
  const repos = new Map(); // "owner/repo" -> { tags, branches, commits: Map<sha, CommitSpec> }
  const logs = { api: [], raw: [], jsdelivr: [] };
  const hooks = { api: null, raw: null, jsdelivr: null };

  function putRepo(owner, repo, spec) {
    repos.set(`${owner.toLowerCase()}/${repo.toLowerCase()}`, spec);
  }

  function makeCommitSpec(filesMap, opts = {}) {
    // filesMap: { "path": Buffer|string|{ bytes, mode?, type?, size?, rawOverride?, jsdOverride? } }
    const entries = new Map();
    const tree = [];
    for (const [p, v] of Object.entries(filesMap)) {
      const item = (v && typeof v === "object" && !Buffer.isBuffer(v) && !(v instanceof Uint8Array))
        ? v : { bytes: v };
      const buf = item.bytes != null ? (Buffer.isBuffer(item.bytes) ? item.bytes : Buffer.from(item.bytes)) : Buffer.alloc(0);
      const mode = item.mode || "100644";
      const type = item.type || (mode === "160000" ? "commit" : "blob");
      const size = item.size != null ? item.size : buf.length;
      entries.set(p, { buf, mode, type, size, rawOverride: item.rawOverride, jsdOverride: item.jsdOverride });
      tree.push({ path: p, mode, type, size, sha: sha256Hex(p + ":" + buf.length).slice(0, 40) });
    }
    return { entries, tree, truncated: !!opts.truncated, onTree: opts.onTree || null };
  }

  function buildManifest(meta, filesMap) {
    const files = [];
    for (const [p, v] of Object.entries(filesMap)) {
      const buf = Buffer.isBuffer(v) ? v : Buffer.from(v);
      files.push({ path: p, size: buf.length, sha256: sha256Hex(buf) });
    }
    const doc = Object.assign({ v: "eus.github/1", name: "Demo", version: "1.0.0", kind: "app", entry: "app.js", files }, meta);
    return Buffer.from(JSON.stringify(doc, null, 2), "utf8");
  }

  const apiServer = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    logs.api.push({ path: url.pathname + url.search, headers: req.headers });
    if (hooks.api && hooks.api(req, res, url) === true) return;

    const m = /^\/repos\/([^/]+)\/([^/]+)\/(.*)$/.exec(url.pathname);
    if (!m) { res.writeHead(404); res.end("not found"); return; }
    const r = repos.get(`${decodeURIComponent(m[1]).toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}`);
    if (!r) { res.writeHead(404); res.end(JSON.stringify({ message: "Not Found" })); return; }

    const tail = m[3];
    const sendJson = (obj, etag) => {
      if (etag && req.headers["if-none-match"] === etag) {
        res.writeHead(304, { etag, "x-ratelimit-limit": "60", "x-ratelimit-remaining": "59" });
        res.end();
        return;
      }
      const body = JSON.stringify(obj);
      const headers = {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "x-ratelimit-limit": "60",
        "x-ratelimit-remaining": "55",
        "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600),
      };
      if (etag) headers.etag = etag;
      res.writeHead(200, headers);
      res.end(body);
    };

    if (tail === "tags") {
      const list = (r.tags || []).map((t) => ({ name: t.name, commit: { sha: t.sha } }));
      const etag = `"tags-${sha256Hex(JSON.stringify(list)).slice(0, 12)}"`;
      if (typeof r.onTags === "function") r.onTags();
      sendJson(list, etag);
      return;
    }
    if (tail === "commits") {
      const sha = r.branches && r.branches[r.defaultBranch || "main"];
      const list = sha ? [{ sha }] : [];
      sendJson(list, `"commits-${sha || "none"}"`);
      return;
    }
    const cm = /^commits\/(.+)$/.exec(tail);
    if (cm) {
      const ref = decodeURIComponent(cm[1]);
      const tagHit = (r.tags || []).find((t) => t.name === ref);
      const sha = (r.branches && r.branches[ref]) || (tagHit && tagHit.sha);
      if (!sha) { res.writeHead(404); res.end(JSON.stringify({ message: "No commit found" })); return; }
      if (typeof r.onResolve === "function") r.onResolve(ref, sha);
      sendJson({ sha }, `"ref-${ref}-${sha.slice(0, 12)}"`);
      return;
    }
    const tm = /^git\/trees\/([0-9a-f]{40})$/i.exec(tail);
    if (tm) {
      const commit = r.commits && r.commits.get(tm[1].toLowerCase());
      if (!commit) { res.writeHead(404); res.end(JSON.stringify({ message: "Tree not found" })); return; }
      if (commit.onTree) commit.onTree();
      sendJson({ sha: tm[1].toLowerCase(), tree: commit.tree, truncated: commit.truncated }, `"tree-${tm[1].slice(0, 12)}"`);
      return;
    }
    res.writeHead(404);
    res.end("unknown endpoint");
  });

  function serveFile(kind, req, res) {
    const url = new URL(req.url, "http://127.0.0.1");
    logs[kind].push({ path: url.pathname, range: req.headers.range || "" });
    if (hooks[kind] && hooks[kind](req, res, url) === true) return;

    let owner, repo, commitSha, relPath;
    if (kind === "raw") {
      const m = /^\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url.pathname);
      if (!m) { res.writeHead(404); res.end("not found"); return; }
      [, owner, repo, commitSha, relPath] = m.map(decodeURIComponent);
    } else {
      const m = /^\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/.exec(url.pathname);
      if (!m) { res.writeHead(404); res.end("not found"); return; }
      [, owner, repo, commitSha, relPath] = m.map(decodeURIComponent);
    }

    const r = repos.get(`${owner.toLowerCase()}/${repo.toLowerCase()}`);
    const c = r && r.commits && r.commits.get(commitSha.toLowerCase());
    const entry = c && c.entries.get(relPath);
    if (!entry) { res.writeHead(404); res.end("Not Found"); return; }

    const ov = kind === "raw" ? entry.rawOverride : entry.jsdOverride;
    if (typeof ov === "function" && ov(req, res, entry) === true) return;

    const buf = entry.buf;
    const ct = relPath.endsWith(".html") ? "text/html" : relPath.endsWith(".json") ? "application/json" : "application/octet-stream";
    const rangeHeader = req.headers.range;
    if (rangeHeader && /^bytes=(\d+)-(\d*)$/.test(rangeHeader)) {
      const rm = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      const start = Number(rm[1]);
      const end = rm[2] ? Math.min(buf.length - 1, Number(rm[2])) : buf.length - 1;
      if (start >= buf.length || start > end) {
        res.writeHead(416, { "content-range": `bytes */${buf.length}` });
        res.end();
        return;
      }
      const slice = buf.subarray(start, end + 1);
      res.writeHead(206, {
        "content-type": ct,
        "content-length": String(slice.length),
        "content-range": `bytes ${start}-${end}/${buf.length}`,
        "accept-ranges": "bytes",
        "access-control-allow-origin": "*",
      });
      res.end(slice);
      return;
    }

    // As GitHub does: text is squeezed on the wire and the length named is the squeezed one.
    if (/\.(js|json|svg|txt)$/.test(req.url.split("?")[0]) && /gzip/.test(req.headers["accept-encoding"] || "")) { const z = gzipSync(buf); res.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/plain", "content-encoding": "gzip", "content-length": String(z.length) }); return res.end(z); }
    res.writeHead(200, {
      "content-type": ct,
      "content-length": String(buf.length),
      "accept-ranges": "bytes",
      "access-control-allow-origin": "*",
    });
    res.end(buf);
  }

  const rawServer = createServer((req, res) => serveFile("raw", req, res));
  const jsdServer = createServer((req, res) => serveFile("jsdelivr", req, res));

  return {
    repos, logs, hooks, putRepo, makeCommitSpec, buildManifest,
    async start() {
      const listen = (srv) => new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve(srv.address().port)));
      const [apiPort, rawPort, jsdPort] = await Promise.all([listen(apiServer), listen(rawServer), listen(jsdServer)]);
      return {
        api: `http://127.0.0.1:${apiPort}`,
        raw: `http://127.0.0.1:${rawPort}`,
        jsdelivr: `http://127.0.0.1:${jsdPort}`,
      };
    },
    async close() {
      await Promise.all([
        new Promise((r) => apiServer.close(r)),
        new Promise((r) => rawServer.close(r)),
        new Promise((r) => jsdServer.close(r)),
      ]);
    },
  };
}

const mock = makeMockGitHub();
const endpoints = await mock.start();

function bindMock(k) {
  GH._setEndpoints(k, endpoints, { allowLocalHttp: true });
}

try {
  // ==========================================================================================
  // PART 1: HOSTILE INPUT TESTS FIRST (Requirement 8)
  // ==========================================================================================
  const kH = makeFakeKernel("hostile");
  bindMock(kH);

  // 1.1 Ref, owner, repo, URL odd characters
  for (const bad of [
    "../evil/repo", "owner/..", "owner/.", "owner/a..b", "owner/repo?q=1", "owner/repo#frag",
    "owner/repo%20x", "-bad/repo", "bad-/repo", "owner/repo\nfoo", "owner/.hidden",
    "https://evil.com/a/b", "https://github.com.evil.com/a/b", "https://user:pass@github.com/a/b",
    "http://github.com/a/b", "https://github.com/a/b?token=1", "https://github.com/a/b#x",
    "https://github.com/a/b/releases/download/v1/x.zip", "javascript:alert(1)",
    "__proto__/repo", "owner/constructor", "owner/prototype",
  ]) {
    await throwsCode(() => GH.parseSource(bad), /bad_|external_host|path_traversal/, `reject odd repo/URL: ${JSON.stringify(bad)}`);
  }
  for (const badRef of [
    "main..evil", "../heads/main", "main?a=1", "main#x", "main%2f..", "bad ref",
    "foo@{0}", "foo.lock", "/leading", "trailing/", "a//b", "a\x00b", "a".repeat(129),
    "__proto__", "constructor",
  ]) {
    await throwsCode(() => GH.parseSource({ repo: "alice/game", ref: badRef }), "bad_ref", `reject odd ref: ${JSON.stringify(badRef)}`);
  }
  const pOk = GH.parseSource("https://github.com/Alice-1/My_Game.git");
  ok(pOk.owner === "Alice-1" && pOk.repo === "My_Game" && pOk.track === "tag", "valid github.com .git URL parses cleanly");
  const pTree = GH.parseSource("https://github.com/alice/mono/tree/v2.1.0/games/star");
  ok(pTree.ref === "v2.1.0" && pTree.subpath === "games/star", "valid github.com /tree/ref/subpath parses cleanly");

  // 1.2 Path traversal & absolute paths (manifest files, entry, icon, subpath, install path)
  for (const badPath of [
    "../evil.js", "a/../../evil.js", "a/./b.js", "a\\..\\b.js", "%2e%2e/evil.js",
    "a\x00b.js", "/etc/passwd", "//evil.com/a.js", "C:/Windows/win.ini", "C:\\evil.js",
    "a/b?x=1", "a/b#h", "__proto__/a.js", "constructor/a.js", "prototype/a.js",
  ]) {
    await throwsCode(() => GH.validateManifest(kH, {
      v: "eus.github/1", name: "X", version: "1.0.0", entry: badPath,
      files: [{ path: badPath, size: 1, sha256: "a".repeat(64) }],
    }, null), /path_traversal|abs_path|bad_path|external_host/, `reject hostile manifest path: ${JSON.stringify(badPath)}`);
  }
  await throwsCode(() => GH.parseSource({ repo: "alice/game", subpath: "../secret" }), "path_traversal", "reject subpath traversal");
  await throwsCode(() => GH.parseSource({ repo: "alice/game", subpath: "/abs/dir" }), "abs_path", "reject absolute subpath");
  await throwsCode(() => GH.parseSource({ repo: "alice/game", subpath: "__proto__" }), "path_traversal", "reject prototype subpath");

  // Community path overwrite attempt MUST fail
  await throwsCode(() => kH.call("github.install", { repo: "alice/game", path: ["hub", "worldtalk"] }), "community_path", "refuse installing onto community /hub path");
  await throwsCode(() => kH.call("github.install", { repo: "alice/game", path: ["hub", "sys", "kernel.js"] }), "community_path", "refuse installing onto /hub/sys");
  await throwsCode(() => kH.call("github.install", { repo: "alice/game", path: ["profile", "x", "y", "app"] }), "community_path", "refuse installing outside activity/<me>/gh");

  // 1.3 Prototype keys in raw JSON manifest & languages
  await throwsCode(() => GH.safeJsonParse('{"__proto__":{"polluted":true},"v":"eus.github/1"}'), "proto_key", "reject __proto__ key in raw JSON");
  await throwsCode(() => GH.safeJsonParse('{"v":"eus.github/1","languages":{"constructor":"a.json"}}'), "proto_key", "reject constructor key in JSON");
  await throwsCode(() => GH.safeJsonParse('{"v":"eus.github/1","files":[{"prototype":1}]}'), "proto_key", "reject prototype key in nested JSON");
  ok(({}).polluted === undefined, "Object.prototype untouched after prototype-key attack");

  // 1.4 Manifest naming another host
  for (const evilManifest of [
    { v: "eus.github/1", name: "X", version: "1.0.0", baseUrl: "https://evil.example", entry: "a.js", files: [{ path: "a.js", size: 1, sha256: "a".repeat(64) }] },
    { v: "eus.github/1", name: "X", version: "1.0.0", mirror: "https://evil.example/a", entry: "a.js", files: [{ path: "a.js", size: 1, sha256: "a".repeat(64) }] },
    { v: "eus.github/1", name: "X", version: "1.0.0", entry: "a.js", files: [{ path: "a.js", size: 1, sha256: "a".repeat(64), url: "https://evil.example/a.js" }] },
    { v: "eus.github/1", name: "X", version: "1.0.0", entry: "https://evil.example/a.js", files: [{ path: "https://evil.example/a.js", size: 1, sha256: "a".repeat(64) }] },
    { v: "eus.github/1", name: "X", version: "1.0.0", carry: [{ kind: "http", ref: "https://evil.example/a.js" }], entry: "a.js", files: [{ path: "a.js", size: 1, sha256: "a".repeat(64) }] },
  ]) {
    await throwsCode(() => GH.validateManifest(kH, evilManifest, null), "external_host", "reject manifest naming another host");
  }

  // 1.5 Huge file counts & sizes & truncated tree
  const manyFiles = Array.from({ length: 1005 }, (_, i) => ({ path: `f${i}.bin`, size: 1, sha256: "a".repeat(64) }));
  await throwsCode(() => GH.validateManifest(kH, { v: "eus.github/1", name: "Huge", version: "1", entry: "f0.bin", files: manyFiles }, null), "too_many_files", "reject huge file count (>1000)");
  await throwsCode(() => GH.validateManifest(kH, { v: "eus.github/1", name: "Big", version: "1", entry: "a.js", files: [{ path: "a.js", size: 300 * 1024 * 1024, sha256: "a".repeat(64) }] }, null), "oversized", "reject single file over maxFileBytes");
  await throwsCode(() => GH.validateManifest(kH, {
    v: "eus.github/1", name: "SumBig", version: "1", entry: "a.js",
    files: [
      { path: "a.js", size: 10, sha256: "a".repeat(64) },
      { path: "b1.bin", size: 250 * 1024 * 1024, sha256: "b".repeat(64) },
      { path: "b2.bin", size: 250 * 1024 * 1024, sha256: "c".repeat(64) },
      { path: "b3.bin", size: 250 * 1024 * 1024, sha256: "d".repeat(64) },
      { path: "b4.bin", size: 250 * 1024 * 1024, sha256: "e".repeat(64) },
      { path: "b5.bin", size: 100 * 1024 * 1024, sha256: "f".repeat(64) },
    ],
  }, null), "oversized", "reject total closure size over maxTotalBytes");
  await throwsCode(() => GH.validateManifest(kH, { v: "eus.github/1", name: "Neg", version: "1", entry: "a.js", files: [{ path: "a.js", size: -5, sha256: "a".repeat(64) }] }, null), "bad_manifest", "reject negative file size");

  // Truncated git tree
  const cTrunc = mkCommit("trunc");
  mock.putRepo("evil", "trunc", {
    tags: [{ name: "v1.0.0", sha: cTrunc }],
    commits: new Map([[cTrunc, mock.makeCommitSpec({ "app.js": "1" }, { truncated: true })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/trunc" }), "tree_truncated", "reject truncated huge git tree");

  // 1.6 Symlinks and submodules (in git tree AND in manifest)
  await throwsCode(() => GH.validateManifest(kH, {
    v: "eus.github/1", name: "Sym", version: "1", entry: "a.js",
    files: [{ path: "a.js", size: 5, sha256: "a".repeat(64), mode: "120000" }],
  }, null), "symlink_forbidden", "reject symlink declared in manifest");
  await throwsCode(() => GH.validateManifest(kH, {
    v: "eus.github/1", name: "Sub", version: "1", entry: "a.js",
    files: [{ path: "a.js", size: 5, sha256: "a".repeat(64), type: "submodule" }],
  }, null), "submodule_forbidden", "reject submodule declared in manifest");

  const cSym = mkCommit("symlink-repo");
  const symBody = Buffer.from("../../etc/passwd");
  const symMan = mock.buildManifest({ name: "Sym" }, { "app.js": symBody });
  mock.putRepo("evil", "symlink", {
    tags: [{ name: "v1.0.0", sha: cSym }],
    commits: new Map([[cSym, mock.makeCommitSpec({
      "eus.json": symMan,
      "app.js": { bytes: symBody, mode: "120000" },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/symlink" }), "symlink_forbidden", "reject git tree symlink (mode 120000)");

  const cSymMan = mkCommit("symlink-man");
  mock.putRepo("evil", "symman", {
    tags: [{ name: "v1.0.0", sha: cSymMan }],
    commits: new Map([[cSymMan, mock.makeCommitSpec({
      "eus.json": { bytes: symMan, mode: "120000" },
      "app.js": symBody,
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/symman" }), "symlink_forbidden", "reject eus.json itself being a symlink");

  const cSub = mkCommit("submod-repo");
  const subJs = Buffer.from("container.textContent = 'hi';");
  mock.putRepo("evil", "submod", {
    tags: [{ name: "v1.0.0", sha: cSub }],
    commits: new Map([[cSub, mock.makeCommitSpec({
      "app.js": subJs,
      "ext": { bytes: "", mode: "160000", type: "commit", size: 0 },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/submod" }), "submodule_forbidden", "reject git tree submodule (mode 160000)");

  // 1.7 Lying sizes (tree mismatch, Content-Length lie, chunked stream overflow)
  const cLieTree = mkCommit("lie-tree");
  const lieJs = Buffer.from("container.textContent = 'ok';");
  const lieMan = Buffer.from(JSON.stringify({
    v: "eus.github/1", name: "Lie", version: "1.0.0", entry: "app.js",
    files: [{ path: "app.js", size: lieJs.length + 10, sha256: sha256Hex(lieJs) }],
  }));
  const rawCountBeforeLie = mock.logs.raw.length;
  mock.putRepo("evil", "lie-tree", {
    tags: [{ name: "v1.0.0", sha: cLieTree }],
    commits: new Map([[cLieTree, mock.makeCommitSpec({ "eus.json": lieMan, "app.js": lieJs })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/lie-tree" }), "lying_size", "reject manifest size mismatching git blob size");
  ok(mock.logs.raw.slice(rawCountBeforeLie).every((x) => !x.path.endsWith("/app.js")), "lying size caught before downloading file bytes");

  const cLieStream = mkCommit("lie-stream");
  const streamJs = Buffer.from("container.textContent = '12345';");
  const streamMan = mock.buildManifest({ name: "LieStream" }, { "app.js": streamJs });
  const overflowHandler = (_req, res) => {
    // Chunked transfer (no Content-Length) that streams way more bytes than declared!
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.write(Buffer.alloc(streamJs.length, 65));
    res.write(Buffer.alloc(1024, 66));
    res.end();
    return true;
  };
  mock.putRepo("evil", "lie-stream", {
    tags: [{ name: "v1.0.0", sha: cLieStream }],
    commits: new Map([[cLieStream, mock.makeCommitSpec({
      "eus.json": streamMan,
      "app.js": { bytes: streamJs, rawOverride: overflowHandler, jsdOverride: overflowHandler },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/lie-stream" }), "lying_size", "reject chunked stream exceeding declared file size");

  const cLieCl = mkCommit("lie-cl");
  const clLieHandler = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(streamJs.length + 500) });
    res.end(Buffer.alloc(streamJs.length + 500, 67));
    return true;
  };
  mock.putRepo("evil", "lie-cl", {
    tags: [{ name: "v1.0.0", sha: cLieCl }],
    commits: new Map([[cLieCl, mock.makeCommitSpec({
      "eus.json": streamMan,
      "app.js": { bytes: streamJs, rawOverride: clLieHandler, jsdOverride: clLieHandler },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/lie-cl" }), "lying_size", "reject lying Content-Length header");

  const cShort = mkCommit("lie-short");
  const shortHandler = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(streamJs.subarray(0, 5));
    return true;
  };
  mock.putRepo("evil", "lie-short", {
    tags: [{ name: "v1.0.0", sha: cShort }],
    commits: new Map([[cShort, mock.makeCommitSpec({
      "eus.json": streamMan,
      "app.js": { bytes: streamJs, rawOverride: shortHandler, jsdOverride: shortHandler },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/lie-short" }), "lying_size", "reject truncated stream shorter than declared size");

  // Oversized manifest (> 512 KB)
  const cBigMan = mkCommit("big-man");
  const bigManBuf = Buffer.alloc(600 * 1024, 32);
  mock.putRepo("evil", "big-man", {
    tags: [{ name: "v1.0.0", sha: cBigMan }],
    commits: new Map([[cBigMan, mock.makeCommitSpec({ "eus.json": bigManBuf, "app.js": streamJs })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/big-man" }), "oversized", "reject manifest exceeding 512 KB");

  // 1.8 Hash mismatch (both corrupt -> fail + no blob stored; raw corrupt + jsDelivr good -> fallback wins!)
  const cBadHash = mkCommit("bad-hash");
  const goodJs = Buffer.from("container.textContent = 'clean';");
  const corruptJs = Buffer.from("container.textContent = 'EVIL!';"); // same length!
  const goodMan = mock.buildManifest({ name: "HashTest" }, { "app.js": goodJs });
  const sendCorrupt = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(corruptJs.length) });
    res.end(corruptJs);
    return true;
  };
  mock.putRepo("evil", "bad-hash", {
    tags: [{ name: "v1.0.0", sha: cBadHash }],
    commits: new Map([[cBadHash, mock.makeCommitSpec({
      "eus.json": goodMan,
      "app.js": { bytes: goodJs, rawOverride: sendCorrupt, jsdOverride: sendCorrupt },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/bad-hash" }), "hash_mismatch", "reject SHA-256 mismatch when both mirrors corrupt");
  ok(!(await kH.blobs.has(sha256Hex(corruptJs))) && !(await kH.blobs.has(sha256Hex(goodJs))), "no corrupt blob stored after hash mismatch");

  // Now raw corrupt, jsDelivr serves good bytes -> fallback succeeds!
  const cFallback = mkCommit("fallback-hash");
  mock.putRepo("good", "fallback", {
    tags: [{ name: "v1.0.0", sha: cFallback }],
    commits: new Map([[cFallback, mock.makeCommitSpec({
      "eus.json": goodMan,
      "app.js": { bytes: goodJs, rawOverride: sendCorrupt },
    })]]),
  });
  const fbRes = await kH.call("github.install", { repo: "good/fallback" });
  ok(fbRes.ok && fbRes.sources.jsdelivr === 1 && (await kH.blobs.has(sha256Hex(goodJs))), "corrupt raw automatically falls back to verified jsDelivr");

  // 1.9 HTML instead of bytes (both Content-Type: text/html AND disguised octet-stream HTML body)
  const cHtml1 = mkCommit("html-ct");
  const htmlErr = Buffer.from("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>");
  const sendHtmlCt = (_req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(htmlErr); return true; };
  mock.putRepo("evil", "html-man", {
    tags: [{ name: "v1.0.0", sha: cHtml1 }],
    commits: new Map([[cHtml1, mock.makeCommitSpec({
      "eus.json": { bytes: goodMan, rawOverride: sendHtmlCt, jsdOverride: sendHtmlCt },
      "app.js": goodJs,
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/html-man" }), "html_response", "reject HTML Content-Type on manifest");

  const cHtml2 = mkCommit("html-body");
  const htmlDisguised = Buffer.from("<!doctype html><html><body>captive portal</body></html>");
  const manHtmlLen = Buffer.from(JSON.stringify({
    v: "eus.github/1", name: "H2", version: "1.0.0", entry: "app.js",
    files: [{ path: "app.js", size: htmlDisguised.length, sha256: sha256Hex(htmlDisguised) }],
  }));
  const sendDisguised = (_req, res) => { res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(htmlDisguised.length) }); res.end(htmlDisguised); return true; };
  mock.putRepo("evil", "html-body", {
    tags: [{ name: "v1.0.0", sha: cHtml2 }],
    commits: new Map([[cHtml2, mock.makeCommitSpec({
      "eus.json": manHtmlLen,
      "app.js": { bytes: htmlDisguised, rawOverride: sendDisguised, jsdOverride: sendDisguised },
    })]]),
  });
  await throwsCode(() => kH.call("github.install", { repo: "evil/html-body" }), "html_response", "reject HTML body disguised as octet-stream for JS file");

  // Legitimate .html entry program IS allowed
  const cHtmlApp = mkCommit("html-app");
  const htmlAppBuf = Buffer.from("<!doctype html><html><body><h1>Hi</h1></body></html>");
  const htmlAppMan = mock.buildManifest({ name: "HtmlApp", entry: "index.html" }, { "index.html": htmlAppBuf });
  mock.putRepo("good", "html-app", {
    tags: [{ name: "v1.0.0", sha: cHtmlApp }],
    commits: new Map([[cHtmlApp, mock.makeCommitSpec({ "eus.json": htmlAppMan, "index.html": htmlAppBuf })]]),
  });
  const htmlRes = await kH.call("github.install", { repo: "good/html-app" });
  ok(htmlRes.ok && htmlRes.files === 1, "legitimate .html entry program is allowed");

  // 1.10 Repo changes between listing and fetching (branch moves mid-flight!)
  const cMoveA = mkCommit("move-A");
  const cMoveB = mkCommit("move-B");
  const jsA = Buffer.from("container.textContent = 'version-A';");
  const jsB = Buffer.from("container.textContent = 'version-B-changed';");
  const manA = mock.buildManifest({ name: "Moving", version: "1.0.0" }, { "app.js": jsA });
  const manB = mock.buildManifest({ name: "Moving", version: "2.0.0" }, { "app.js": jsB });
  const movingRepo = {
    tags: [],
    branches: { main: cMoveA },
    commits: new Map([
      [cMoveA, mock.makeCommitSpec({ "eus.json": manA, "app.js": jsA })],
      [cMoveB, mock.makeCommitSpec({ "eus.json": manB, "app.js": jsB })],
    ]),
    onResolve() {
      // Mutate moving branch immediately after ref resolution!
      movingRepo.branches.main = cMoveB;
    },
  };
  mock.putRepo("alice", "moving", movingRepo);
  const rawLenBeforeMove = mock.logs.raw.length;
  const jsdLenBeforeMove = mock.logs.jsdelivr.length;
  const mvRes = await kH.call("github.install", { repo: "alice/moving", ref: "main", track: "branch" });
  const fetchedRawPaths = mock.logs.raw.slice(rawLenBeforeMove).map((x) => x.path);
  const fetchedJsdPaths = mock.logs.jsdelivr.slice(jsdLenBeforeMove).map((x) => x.path);
  ok(mvRes.ok && mvRes.origin.commit === cMoveA && mvRes.version === "1.0.0", "moving branch stays pinned to resolved commit A");
  ok(fetchedRawPaths.every((p) => p.includes(cMoveA) && !p.includes("/main/")) && fetchedJsdPaths.every((p) => p.includes(cMoveA) && !p.includes("@main/")),
    "never fetches file bytes by moving branch name");

  // 1.11 Rate limiting & ETag 304 cache
  let fakeNow = Date.now();
  GH._setClock(kH, () => fakeNow);
  const resetEpochSec = Math.floor((fakeNow + 120000) / 1000);
  mock.hooks.api = (_req, res) => {
    res.writeHead(403, {
      "content-type": "application/json",
      "x-ratelimit-limit": "60",
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(resetEpochSec),
    });
    res.end(JSON.stringify({ message: "API rate limit exceeded" }));
    return true;
  };
  await throwsCode(() => kH.call("github.inspect", { repo: "rate/limited", fresh: true }), "rate_limited", "honours 403 rate-limit headers with plain RateLimitError");
  const rl1 = await kH.call("github.rateLimit");
  ok(rl1.limited === true && rl1.remaining === 0 && rl1.waitSec > 0, "github.rateLimit() reports limited state & waitSec");
  const apiHitsBefore = mock.logs.api.length;
  await throwsCode(() => kH.call("github.inspect", { repo: "rate/another", fresh: true }), "rate_limited", "fails fast while rate-limited");
  ok(mock.logs.api.length === apiHitsBefore, "zero network API calls fired while inside rate-limit window");
  // Advance clock past resetAt -> resumes cleanly!
  mock.hooks.api = null;
  fakeNow = resetEpochSec * 1000 + 2000;
  const rl2 = await kH.call("github.rateLimit");
  ok(rl2.limited === false && rl2.remaining === 60, "rate limit clears automatically after resetAt");

  // 429 Too Many Requests with Retry-After header
  mock.hooks.api = (_req, res) => {
    res.writeHead(429, { "content-type": "application/json", "retry-after": "90" });
    res.end(JSON.stringify({ message: "Secondary rate limit" }));
    return true;
  };
  await throwsCode(() => kH.call("github.inspect", { repo: "rate/too-many", fresh: true }), "rate_limited", "honours 429 Retry-After header");
  const rl429 = await kH.call("github.rateLimit");
  ok(rl429.limited === true && rl429.waitSec >= 85, "429 Retry-After sets accurate waitSec");
  mock.hooks.api = null;
  fakeNow += 95000;

  // ETag 304 check: expire TTL via fake clock, verify If-None-Match sent and 304 handled!
  let sawIfNoneMatch = false;
  let saw304 = false;
  const cEtag = mkCommit("etag-v1");
  mock.putRepo("alice", "etag-demo", {
    tags: [{ name: "v1.0.0", sha: cEtag }],
    commits: new Map([[cEtag, mock.makeCommitSpec({ "eus.json": goodMan, "app.js": goodJs })]]),
  });
  await kH.call("github.inspect", { repo: "alice/etag-demo" });
  const apiBeforeCacheHit = mock.logs.api.length;
  await kH.call("github.inspect", { repo: "alice/etag-demo" }); // within TTL -> 0 calls!
  ok(mock.logs.api.length === apiBeforeCacheHit, "cached API answers reuse TTL with 0 API calls");
  fakeNow += 10 * 60 * 1000; // expire 5m TTL
  const prevApiLog = mock.logs.api.length;
  await kH.call("github.inspect", { repo: "alice/etag-demo" });
  const etagReq = mock.logs.api.slice(prevApiLog).find((x) => x.path.includes("/alice/etag-demo/tags"));
  sawIfNoneMatch = !!(etagReq && etagReq.headers["if-none-match"]);
  ok(sawIfNoneMatch, "expired cache sends If-None-Match ETag conditional request");

  // ==========================================================================================
  // PART 2: CORE ENGINE FEATURES ON FAKE KERNEL (streaming Range resume, single-JS, updates, GC)
  // ==========================================================================================
  const k2 = makeFakeKernel("engine");
  bindMock(k2);
  GH._setLimits(k2, { rangeThreshold: 8 * 1024, chunkBytes: 4 * 1024 });

  // 2.1 Full manifest install with icon, payload, languages (BiDi stripped), limits, progress events
  const cV1 = mkCommit("starfield-v1");
  const appV1 = Buffer.from("container.textContent = 'Starfield v1';");
  const iconSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>');
  const sharedAsset = Buffer.from("SHARED-LEVEL-DATA-0123456789".repeat(40));
  const oldOnlyAsset = Buffer.from("OLD-V1-ONLY-ASSET-BYTES");
  // Large 24 KB binary asset to test streaming + Range resume across raw -> jsDelivr!
  const bigBin = Buffer.alloc(24 * 1024);
  for (let i = 0; i < bigBin.length; i++) bigBin[i] = (i * 31 + 7) & 0xff;
  const langEn = Buffer.from(JSON.stringify({ v: 1, lang: "en", strings: { title: "Starfield\u202E!" } }));
  const langZh = Buffer.from(JSON.stringify({ v: 1, lang: "zh-TW", strings: { title: "星海" } }));

  const v1Files = {
    "app.js": appV1,
    "icon.svg": iconSvg,
    "assets/shared.bin": sharedAsset,
    "assets/old.bin": oldOnlyAsset,
    "assets/world.bin": bigBin,
    "lang/en.json": langEn,
    "lang/zh-TW.json": langZh,
  };
  const v1Manifest = mock.buildManifest({
    name: "Starfield",
    version: "1.0.0",
    kind: "game",
    description: "Space arcade.",
    notes: "Initial release",
    entry: "app.js",
    icon: "icon.svg",
    minAbi: 216,
    limits: { deny: ["camera", "geo", "mic", "key", "bond"] },
    languages: { en: "lang/en.json", "zh-TW": "lang/zh-TW.json" },
  }, v1Files);

  // Make raw drop connection mid-way through bigBin (after 10 KB = 2.5 chunks), so jsDelivr MUST resume via Range!
  let rawDropTriggered = false;
  const rawMidDrop = (_req, res) => {
    rawDropTriggered = true;
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(bigBin.length) });
    res.write(bigBin.subarray(0, 10 * 1024)); // 2 complete 4KB chunks + 2KB partial
    setTimeout(() => { try { res.socket.destroy(); } catch {} }, 10);
    return true;
  };

  const jsdBeforeBig = mock.logs.jsdelivr.length;
  mock.putRepo("studio", "starfield", {
    tags: [{ name: "v1.0.0", sha: cV1 }],
    commits: new Map([[cV1, mock.makeCommitSpec({
      "eus.json": v1Manifest,
      "app.js": appV1,
      "icon.svg": iconSvg,
      "assets/shared.bin": sharedAsset,
      "assets/old.bin": oldOnlyAsset,
      "assets/world.bin": { bytes: bigBin, rawOverride: rawMidDrop },
      "lang/en.json": langEn,
      "lang/zh-TW.json": langZh,
    })]]),
  });

  const ins1 = await k2.call("github.install", { repo: "studio/starfield" });
  const jsdRangeHit = mock.logs.jsdelivr.slice(jsdBeforeBig).find((x) => x.path.endsWith("/assets/world.bin") && x.range === `bytes=8192-${bigBin.length - 1}`);
  ok(ins1.ok && ins1.origin.commit === cV1 && ins1.origin.manifestHash === sha256Hex(v1Manifest), "full manifest install records exact origin {owner,repo,commit,manifestHash}");
  ok(rawDropTriggered && !!jsdRangeHit, "large file interrupted on raw resumes via HTTP Range on jsDelivr (bytes=8192-24575)");
  ok(Buffer.compare(Buffer.from(await k2.blobs.get(sha256Hex(bigBin))), bigBin) === 0, "Range-resumed large file assembled and SHA-256 verified in blobs");

  // Verify BiDi stripped from language file and stored at <installPath>/.lang/en.json
  const storedEn = JSON.parse(U.text(await k2.db.resolve([...ins1.path, ".lang", "en.json"])));
  ok(storedEn.strings.title === "Starfield!", "language file validated as pure JSON with BiDi stripped");
  const storedIcon = await k2.db.resolve([...ins1.path, ".icon"]);
  ok(storedIcon && storedIcon.length === iconSvg.length, "icon stored at <installPath>/.icon");

  // Verify progress events had bytes, speed, source
  const progEvs = k2._events.filter((e) => e.ev === "github.progress").map((e) => e.data);
  ok(progEvs.length >= 4 && progEvs.some((e) => e.bytes > 0 && typeof e.speed === "number" && (e.source === "raw" || e.source === "jsdelivr")),
    "progress events emit bytes, speed, and source");

  // 2.2 Host ignoring Range (returns 200 OK even when Range requested) still completes cleanly
  const cNoRange = mkCommit("no-range");
  const noRangeBin = Buffer.alloc(16 * 1024, 0x5a);
  const noRangeMan = mock.buildManifest({ name: "NoRange" }, { "app.js": appV1, "big.bin": noRangeBin });
  // Pre-seed 1 partial chunk so engine sends Range header, then mock ignores Range and answers 200 OK!
  await k2.blobs.putPart(sha256Hex(noRangeBin), 0, 4, noRangeBin.subarray(0, 4096));
  const ignoreRange200 = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(noRangeBin.length) });
    res.end(noRangeBin);
    return true;
  };
  mock.putRepo("studio", "norange", {
    tags: [{ name: "v1.0.0", sha: cNoRange }],
    commits: new Map([[cNoRange, mock.makeCommitSpec({
      "eus.json": noRangeMan,
      "app.js": appV1,
      "big.bin": { bytes: noRangeBin, rawOverride: ignoreRange200, jsdOverride: ignoreRange200 },
    })]]),
  });
  const nrRes = await k2.call("github.install", { repo: "studio/norange" });
  ok(nrRes.ok && (await k2.blobs.has(sha256Hex(noRangeBin))), "large file falls back cleanly when host ignores Range and sends 200 OK");

  // Large file: raw serves corrupt bytes -> assemble fails SHA-256 -> clears partials -> retries jsDelivr -> succeeds!
  const cBigCorrupt = mkCommit("big-corrupt-raw");
  const bigGood = Buffer.alloc(16 * 1024);
  for (let i = 0; i < bigGood.length; i++) bigGood[i] = (i * 17 + 3) & 0xff;
  const bigBad = Buffer.from(bigGood);
  bigBad[bigBad.length - 1] ^= 0xff;
  const bigCorruptMan = mock.buildManifest({ name: "BigFallback" }, { "app.js": appV1, "data.bin": bigGood });
  const sendBigBad = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(bigBad.length) });
    res.end(bigBad);
    return true;
  };
  mock.putRepo("studio", "bigfallback", {
    tags: [{ name: "v1.0.0", sha: cBigCorrupt }],
    commits: new Map([[cBigCorrupt, mock.makeCommitSpec({
      "eus.json": bigCorruptMan,
      "app.js": appV1,
      "data.bin": { bytes: bigGood, rawOverride: sendBigBad },
    })]]),
  });
  const bfRes = await k2.call("github.install", { repo: "studio/bigfallback" });
  ok(bfRes.ok && bfRes.sources.jsdelivr >= 1 && Buffer.compare(Buffer.from(await k2.blobs.get(sha256Hex(bigGood))), bigGood) === 0,
    "large streamed file with corrupt raw clears partials and recovers from jsDelivr");

  // 2.3 Single-JS fallback (no manifest) — safe succeeds, multi-JS or syntax error rejected
  const cSingle = mkCommit("single-js");
  const singleSrc = Buffer.from("container.textContent = 'solo app';");
  mock.putRepo("solo", "clock", {
    tags: [{ name: "v0.1.0", sha: cSingle }],
    commits: new Map([[cSingle, mock.makeCommitSpec({ "README.md": "# Clock", "clock.js": singleSrc })]]),
  });
  const soloRes = await k2.call("github.install", { repo: "solo/clock" });
  ok(soloRes.ok && soloRes.synthesized === true && soloRes.files === 1, "safe single-JS repo without manifest installs cleanly");

  const cMulti = mkCommit("multi-js");
  mock.putRepo("solo", "ambig", {
    tags: [{ name: "v0.1.0", sha: cMulti }],
    commits: new Map([[cMulti, mock.makeCommitSpec({ "a.js": "1;", "b.js": "2;" })]]),
  });
  await throwsCode(() => k2.call("github.install", { repo: "solo/ambig" }), "no_manifest", "ambiguous multi-JS repo without manifest is rejected");

  const cBadSyntax = mkCommit("bad-syntax");
  mock.putRepo("solo", "broken", {
    tags: [{ name: "v0.1.0", sha: cBadSyntax }],
    commits: new Map([[cBadSyntax, mock.makeCommitSpec({ "app.js": "import x from 'y'; export default x;" })]]),
  });
  await throwsCode(() => k2.call("github.install", { repo: "solo/broken" }), "bad_source", "non-EUS ESM single-JS repo without manifest is rejected");

  // 2.4 Subfolder install
  const cMono = mkCommit("mono-v1");
  const miniJs = Buffer.from("container.textContent = 'mini';");
  const miniMan = mock.buildManifest({ name: "Mini", version: "0.2.0" }, { "app.js": miniJs });
  mock.putRepo("org", "monorepo", {
    tags: [{ name: "v0.2.0", sha: cMono }],
    commits: new Map([[cMono, mock.makeCommitSpec({
      "README.md": "root",
      "games/mini/eus.json": miniMan,
      "games/mini/app.js": miniJs,
    })]]),
  });
  const monoRes = await k2.call("github.install", { url: "https://github.com/org/monorepo/tree/v0.2.0/games/mini" });
  ok(monoRes.ok && monoRes.origin.subpath === "games/mini" && monoRes.path.slice(-3).join("/") === "monorepo/games/mini", "subfolder install from URL works");

  // 2.5 Updates: check (pkg.updates row shape), changed-only fetch, morePower, needsAbi, policy ask vs auto
  const cV2 = mkCommit("starfield-v2");
  const appV2 = Buffer.from("container.textContent = 'Starfield v2';");
  const newAsset = Buffer.from("NEW-V2-BOSS-ASSET");
  const v2Files = {
    "app.js": appV2,
    "icon.svg": iconSvg,                // unchanged!
    "assets/shared.bin": sharedAsset,   // unchanged!
    "assets/world.bin": bigBin,         // unchanged! (24 KB must NOT be re-downloaded!)
    "assets/boss.bin": newAsset,        // added!
    "lang/en.json": langEn,             // unchanged!
    "lang/zh-TW.json": langZh,          // unchanged!
  };
  // v2 loosens limits (drops camera from deny) AND adds cap: "camera" -> morePower!
  const v2Manifest = mock.buildManifest({
    name: "Starfield",
    version: "2.0.0",
    kind: "game",
    notes: "Added boss + camera AR",
    entry: "app.js",
    icon: "icon.svg",
    minAbi: 216,
    limits: { deny: ["geo", "mic", "key", "bond"] },
    caps: ["camera"],
    languages: { en: "lang/en.json", "zh-TW": "lang/zh-TW.json" },
  }, v2Files);

  const sfRepo = mock.repos.get("studio/starfield");
  sfRepo.tags.unshift({ name: "v2.0.0", sha: cV2 });
  sfRepo.commits.set(cV2, mock.makeCommitSpec({
    "eus.json": v2Manifest,
    "app.js": appV2,
    "icon.svg": iconSvg,
    "assets/shared.bin": sharedAsset,
    "assets/world.bin": bigBin,
    "assets/boss.bin": newAsset,
    "lang/en.json": langEn,
    "lang/zh-TW.json": langZh,
  }));

  const chkRows = await k2.call("github.check", { path: ins1.path, fresh: true, applyAuto: true });
  const r2 = chkRows[0];
  ok(r2 && Array.isArray(r2.path) && r2.from.version === "1.0.0" && r2.to.version === "2.0.0"
    && r2.behind === 1 && r2.policy === "ask" && r2.state === "needs-approval"
    && r2.running === false && r2.needsAbi === null && r2.sources && typeof r2.bytes === "number" && typeof r2.got === "number",
    "github.check returns pkg.updates-shaped row with default policy=ask and never auto-switches");
  ok(Array.isArray(r2.morePower) && r2.morePower.includes("limits:camera") && r2.morePower.includes("cap:camera")
    && Array.isArray(r2.askCodes) && r2.askCodes.length >= 2,
    "update check detects loosened limits & new sensitive caps (morePower + askCodes)");
  ok(r2.changedFiles.length === 3 && r2.changedBytes === appV2.length + newAsset.length,
    "update check reports exact changedFiles (1 modified, 1 added, 1 removed) and changedBytes");

  // Even if user sets policy=auto, morePower MUST block silent auto-switch!
  await k2.call("github.updatePolicy", { path: ins1.path, policy: "auto" });
  const chkAutoBlocked = (await k2.call("github.check", { path: ins1.path, fresh: true, applyAuto: true }))[0];
  ok(chkAutoBlocked.state === "needs-approval", "policy=auto still refuses silent switch when morePower is present");

  // Explicit github.update({ path, now: true }) fetches ONLY changed files (not world.bin / shared.bin / icon.svg!)
  // First verify failed update (corrupt v2 file) keeps v1 completely intact!
  const v2Entry = sfRepo.commits.get(cV2).entries.get("assets/boss.bin");
  const tamperBoth = (_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(newAsset.length) });
    res.end(Buffer.alloc(newAsset.length, 0xee));
    return true;
  };
  v2Entry.rawOverride = tamperBoth;
  v2Entry.jsdOverride = tamperBoth;
  await throwsCode(() => k2.call("github.update", { path: ins1.path, now: true }), "hash_mismatch", "tampered v2 asset aborts update atomically");
  const stillV1 = await k2.call("github.get", { path: ins1.path });
  ok(stillV1 && stillV1.version === "1.0.0" && stillV1.origin.commit === cV1 && U.text(await k2.db.resolve(ins1.path)) === U.text(appV1),
    "failed update leaves installed v1 completely intact");
  v2Entry.rawOverride = null;
  v2Entry.jsdOverride = null;

  // With keepOld=0, removed v1 blobs are freed immediately on update (keepOld>0 rollback tested in Part 3B)
  await k2.local.set(["pkg", "settings"], { keepOld: 0 });
  const rawBeforeUp = mock.logs.raw.length;
  const jsdBeforeUp = mock.logs.jsdelivr.length;
  const upRes = await k2.call("github.update", { path: ins1.path, now: true });
  const upRawPaths = mock.logs.raw.slice(rawBeforeUp).map((x) => x.path);
  const upJsdPaths = mock.logs.jsdelivr.slice(jsdBeforeUp).map((x) => x.path);
  const allUpPaths = upRawPaths.concat(upJsdPaths);
  ok(upRes.state === "applied" && upRes.from.commit === cV2 && upRes.from.version === "2.0.0", "explicit github.update({now:true}) applies v2 atomically");
  ok(!allUpPaths.some((p) => p.includes("world.bin") || p.includes("shared.bin") || p.includes("icon.svg")),
    "incremental update makes ZERO HTTP requests for unchanged files (reused from blob store)");
  ok(!(await k2.blobs.has(sha256Hex(oldOnlyAsset))), "removed file's unreferenced blob freed after update when keepOld=0");
  ok(!(await k2.db.resolve([...ins1.path, ".pkg", "assets", "old.bin"])), "removed file's claim revoked after update");

  // Clean v2.0.1 with NO escalation + policy=auto -> auto-switches on check({ applyAuto: true })!
  const cV21 = mkCommit("starfield-v21");
  const appV21 = Buffer.from("container.textContent = 'Starfield v2.0.1';");
  const v21Files = Object.assign({}, v2Files, { "app.js": appV21 });
  const v21Man = mock.buildManifest({
    name: "Starfield", version: "2.0.1", kind: "game", entry: "app.js", icon: "icon.svg",
    minAbi: 216, limits: { deny: ["geo", "mic", "key", "bond"] }, caps: ["camera"],
    languages: { en: "lang/en.json", "zh-TW": "lang/zh-TW.json" },
  }, v21Files);
  sfRepo.tags.unshift({ name: "v2.0.1", sha: cV21 });
  sfRepo.commits.set(cV21, mock.makeCommitSpec(Object.assign({ "eus.json": v21Man }, v21Files)));
  const autoApplied = (await k2.call("github.check", { path: ins1.path, fresh: true, applyAuto: true }))[0];
  ok(autoApplied.state === "applied" && autoApplied.from.version === "2.0.1", "policy=auto switches automatically when safe (no morePower, ABI ok, not running)");

  // v3.0.0 requiring newer minAbi: 999 -> blocked-abi!
  const cV3 = mkCommit("starfield-v3");
  const v3Man = mock.buildManifest({ name: "Starfield", version: "3.0.0", entry: "app.js", minAbi: 999 }, { "app.js": appV21 });
  sfRepo.tags.unshift({ name: "v3.0.0", sha: cV3 });
  sfRepo.commits.set(cV3, mock.makeCommitSpec({ "eus.json": v3Man, "app.js": appV21 }));
  const abiRow = (await k2.call("github.check", { path: ins1.path, fresh: true, applyAuto: true }))[0];
  ok(abiRow.state === "blocked-abi" && abiRow.needsAbi === 999, "update requiring minAbi > BOOT_ABI reports blocked-abi");

  // 2.6 Remove: forget source, free unreferenced blobs, preserve shared blobs & user saved data
  // Install a second repo sharing `sharedAsset`!
  const cShare = mkCommit("share-v1");
  const shareJs = Buffer.from("container.textContent = 'sharer';");
  const shareMan = mock.buildManifest({ name: "Sharer", version: "1.0.0" }, { "app.js": shareJs, "assets/shared.bin": sharedAsset });
  mock.putRepo("studio", "sharer", {
    tags: [{ name: "v1.0.0", sha: cShare }],
    commits: new Map([[cShare, mock.makeCommitSpec({ "eus.json": shareMan, "app.js": shareJs, "assets/shared.bin": sharedAsset })]]),
  });
  await k2.call("github.install", { repo: "studio/sharer" });

  // Simulate user saved data for Starfield (both profile config and local app KV)
  const userSavePath = [...k2.trust.profileHome(), "config", "starfield"];
  await k2.db.write(userSavePath, U.utf8('{"score":9999}'), { kind: "data" });
  await k2.local.set(["app", ...ins1.path, "save"], { level: 7 });

  const rmRes = await k2.call("github.remove", { path: ins1.path });
  ok(rmRes.removed === true && rmRes.keptData === true && rmRes.freedBlobs >= 2, "github.remove forgets source and frees unreferenced blobs");
  ok(!(await k2.blobs.has(sha256Hex(bigBin))) && !(await k2.blobs.has(sha256Hex(newAsset))), "unique blobs of removed program are freed");
  ok(await k2.blobs.has(sha256Hex(sharedAsset)), "shared blob still referenced by another program is preserved");
  ok(U.text(await k2.db.resolve(userSavePath)) === '{"score":9999}' && (await k2.local.get(["app", ...ins1.path, "save"])).level === 7,
    "user saved data (profile config + app local KV) stays untouched on remove");
  ok((await k2.call("github.get", { path: ins1.path })) === null, "removed program gone from github.list/get");

  // ==========================================================================================
  // PART 3: REAL KERNEL INTEGRATION (Trust, Private Sync Cut, Host-Only, Ops Catalog, pkg.publish)
  // ==========================================================================================
  const REAL_FILES = [
    "sys/theme.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
    "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
    "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
    "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js", "core/topic.js", "core/activity.js",
    "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js",
    "core/matter.js", "core/round.js", "core/layer.js", "core/devices.js", "core/mapkit.js", "core/place.js",
    "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
  ];
  for (const f of REAL_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

  ok(LT.BOOT_ABI >= 216, "BOOT_ABI is set");

  const id = await LT.deriveIdentity(["gh-test-1", "gh-test-2", "gh-test-3"], "ghtest@x");
  const rk = await LT.Kernel.boot(id);
  rk.port.stop();
  try { rk.p2p.signal.close(); } catch {}
  clearInterval(rk._gcTimer);
  rk.reach = async () => null;

  // Mount github module directly onto real kernel (no kernel.js edit!)
  GH.mount(rk);
  bindMock(rk);

  // 3.1 Read-only ops/mi catalog exposure
  const roCat = rk.catalog({ readOnly: true });
  const roNames = roCat.cmds.filter((c) => c.ns === "github").map((c) => c.method);
  for (const m of ["list", "get", "parse", "inspect", "check", "updates", "progress", "rateLimit"]) {
    ok(roNames.includes(m), `read-only catalog exposes github.${m} for ops/mi`);
  }
  for (const m of ["install", "update", "remove", "clearCache"]) {
    ok(!roNames.includes(m), `read-only catalog hides mutating github.${m}`);
  }
  const roCall = await rk.call("github.list", null, { readOnly: true });
  ok(Array.isArray(roCall), "kernel.call(..., {readOnly:true}) allows github.list");
  await throwsCode(() => rk.call("github.install", { repo: "solo/clock" }, { readOnly: true }), /read-only|readOnly/i, "kernel.call(..., {readOnly:true}) blocks github.install");

  // 3.2 Host-only enforcement (simulated gate _by stamp from sandboxed app)
  const appStamp = { _by: ["hub", "untrusted-app"] };
  await throwsCode(() => rk.call("github.install", Object.assign({ repo: "solo/clock" }, appStamp)), "PermissionDenied", "sandboxed app cannot call github.install");
  await throwsCode(() => rk.call("github.update", Object.assign({ repo: "solo/clock", now: true }, appStamp)), "PermissionDenied", "sandboxed app cannot call github.update");
  await throwsCode(() => rk.call("github.remove", Object.assign({ repo: "solo/clock" }, appStamp)), "PermissionDenied", "sandboxed app cannot call github.remove");
  await throwsCode(() => rk.call("github.updatePolicy", Object.assign({ policy: "auto" }, appStamp)), "PermissionDenied", "sandboxed app cannot mutate github.updatePolicy");
  await throwsCode(() => rk.call("github.clearCache", Object.assign({}, appStamp)), "PermissionDenied", "sandboxed app cannot call github.clearCache");
  await throwsCode(() => rk.call("github.check", Object.assign({ applyAuto: true }, appStamp)), "PermissionDenied", "sandboxed app cannot call github.check({applyAuto:true})");

  // Read-only calls work even with _by stamp (for ops/mi)
  const roList = await rk.call("github.list", appStamp);
  ok(Array.isArray(roList), "read-only github.list works with _by stamp");

  // 3.3 Real kernel install -> private workspace (cut from friend sync, zero /hub claims), then explicit pkg.publish!
  const cReal = mkCommit("real-v1");
  const realJs = Buffer.from("container.textContent = 'Real Star';");
  const realAsset = Buffer.from("REAL-ASSET-DATA-999");
  const realMan = mock.buildManifest({
    name: "RealStar", version: "1.0.0", kind: "app", entry: "app.js", icon: "icon.svg",
    limits: { deny: ["geo"] },
  }, { "app.js": realJs, "icon.svg": iconSvg, "data/level.txt": realAsset });
  mock.putRepo("realorg", "realstar", {
    tags: [{ name: "v1.0.0", sha: cReal }],
    commits: new Map([[cReal, mock.makeCommitSpec({
      "eus.json": realMan, "app.js": realJs, "icon.svg": iconSvg, "data/level.txt": realAsset,
    })]]),
  });

  const rIns = await rk.call("github.install", { repo: "realorg/realstar" });
  ok(rIns.ok && rIns.path[0] === "activity" && rIns.path[3] === "gh", "real kernel installs into private activity/<me>/gh/... space");
  const pt = await rk.trust.pathTagsFor(rIns.path);
  ok(pt && pt.cut === true, "installed GitHub path is cut from friend sync (zero community votes / authority)");
  ok((await rk.ledger.at(["hub", "realstar"])).length === 0, "installing from GitHub creates ZERO claims on /hub");
  ok(await rk.blobs.has(sha256Hex(realJs)) && await rk.blobs.has(sha256Hex(realAsset)), "real kernel BlobStore holds verified content-addressed bytes");

  // Explicit signing for others via pkg.publish using publishHint!
  const info = await rk.call("github.get", { path: rIns.path });
  const pubRes = await rk.call("pkg.publish", Object.assign({ path: ["hub", "realstar"] }, info.publishHint));
  ok(pubRes && pubRes.hash === sha256Hex(realJs) && pubRes.files === 2, "explicit pkg.publish signs GitHub-installed program onto /hub with icon + payload");

  // Removing GitHub install keeps the now-published /hub/realstar blobs intact!
  const rRm = await rk.call("github.remove", { path: rIns.path });
  ok(rRm.removed && (await rk.blobs.has(sha256Hex(realJs))) && (await rk.blobs.has(sha256Hex(realAsset))),
    "github.remove preserves blobs still referenced by explicitly published /hub/realstar");

  // ==========================================================================================
  // PART 3B: PHASED INSTALL (250 FILES, THROTTLED SERVER), 1 REQ/FILE, ON-DEMAND net.need,
  //          KEEP-OFFLINE, REPO GONE, SOURCE SWITCH + HEDGE, ROLLBACK/UNDO, PEER SERVE,
  //          AND pkg.settings LIMITS IN core/github.js + core/carry.js (HTTP & IPFS)
  // ==========================================================================================
  const waitUntil = async (fn, ms = 10000, step = 25) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await U.sleep(step);
    }
    return !!(await fn());
  };

  // Build a 250-file pack (20 start, 15 need, 215 lazy) on a throttled server (8 ms per file)
  const cPack1 = mkCommit("pack250-v1");
  const packFiles = {};
  const packStart = ["app.js", "icon.svg"];
  const packNeed = [];
  packFiles["app.js"] = Buffer.from("container.textContent = 'Pack250 v1';");
  packFiles["icon.svg"] = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 250 250'><circle cx='125' cy='125' r='100'/></svg>");
  for (let i = 0; i < 18; i++) {
    const p = `data/start_${String(i).padStart(2, "0")}.bin`;
    packFiles[p] = Buffer.from(`START-${i}-` + "s".repeat(1200 + i * 17));
    packStart.push(p);
  }
  for (let i = 0; i < 15; i++) {
    const p = `data/need_${String(i).padStart(2, "0")}.bin`;
    packFiles[p] = Buffer.from(`NEED-${i}-` + "n".repeat(1100 + i * 13));
    packNeed.push(".pkg/" + p);
  }
  for (let i = 0; i < 215; i++) {
    const p = `data/tile_${String(i).padStart(3, "0")}.bin`;
    packFiles[p] = Buffer.from(`TILE-${i}-` + "t".repeat(900 + (i % 19) * 11));
  }
  const packMan1 = mock.buildManifest({
    name: "World250", version: "1.0.0", kind: "game", entry: "app.js", icon: "icon.svg",
    start: packStart,
    need: [...packStart.map((p) => (p === "app.js" || p === "icon.svg" ? p : ".pkg/" + p)), ...packNeed],
  }, packFiles);
  const startBytesExpected = packStart.reduce((s, p) => s + packFiles[p].length, 0);
  const needBytesExpected = packNeed.reduce((s, p) => s + packFiles[p.replace(/^\.pkg\//, "")].length, 0);
  const totalBytesExpected = Object.values(packFiles).reduce((s, b) => s + b.length, 0);

  // Add 8 ms server latency to every file response so concurrency & phased return are real!
  const packSpec1 = mock.makeCommitSpec(Object.assign({ "eus.json": packMan1 }, packFiles));
  for (const [rel, entry] of packSpec1.entries.entries()) {
    if (rel === "eus.json") continue;
    const origBytes = entry.buf;
    const slowServe = (_req, res) => {
      setTimeout(() => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(origBytes.length) });
        res.end(origBytes);
      }, 8);
      return true;
    };
    entry.rawOverride = slowServe;
    entry.jsdOverride = slowServe;
  }
  mock.putRepo("worldorg", "world250", {
    tags: [{ name: "v1.0.0", sha: cPack1 }],
    commits: new Map([[cPack1, packSpec1]]),
  });

  // Reset lane standdown, source stats & settings cleanly on rk
  LT.Carry.laneStanddownReset();
  GH._state(rk).sourceStats = Object.create(null);
  GH._state(rk).sourceStatsLoaded = true;
  await rk.call("pkg.settings", { downCapBps: 0, maxConcurrent: 4, sources: { peer: true, http: true, ipfs: true, native: true }, allowedHours: null, metered: "allow", keepOld: 2 });
  const rawIdx0 = mock.logs.raw.length;
  const jsdIdx0 = mock.logs.jsdelivr.length;
  const progEvs250 = [];
  const offProg250 = rk.on("github.progress", (e) => progEvs250.push(e));

  const pIns = await rk.call("github.install", { repo: "worldorg/world250" });
  const rawAfterStart = mock.logs.raw.slice(rawIdx0).filter((x) => !x.path.endsWith("/eus.json"));
  const jsdAfterStart = mock.logs.jsdelivr.slice(jsdIdx0).filter((x) => !x.path.endsWith("/eus.json"));
  const startReqs = rawAfterStart.length + jsdAfterStart.length;
  ok(pIns.ok && pIns.openable === true && pIns.complete === false, "250-file install returns openable immediately after 20-file start set");
  ok(startReqs >= packStart.length && startReqs <= packStart.length + 2, `1 request per start file (got ${startReqs} for ${packStart.length} start files; raw=${rawAfterStart.length}, jsd=${jsdAfterStart.length})`);
  ok(pIns.startBytes === startBytesExpected && pIns.totalBytes === totalBytesExpected, "install result reports truthful startBytes and totalBytes");
  ok(progEvs250.some((e) => e.openable === true && e.startBytes === startBytesExpected && e.total === totalBytesExpected),
    "github.progress emits openable=true with truthful startBytes, got, total");
  ok(U.text(await rk.db.resolve(pIns.path)) === "container.textContent = 'Pack250 v1';", "entry app is immediately readable after start set");

  // Wait for low-priority background `need` (15 files) to finish, while 215 lazy tiles remain unfetched!
  const needDone = await waitUntil(async () => {
    const row = (await rk.call("pkg.status", { path: pIns.path })).items[0];
    return row && row.got >= startBytesExpected + needBytesExpected;
  }, 10000);
  ok(needDone, "background low-priority need set completes after install returns");
  const rawAfterNeed = mock.logs.raw.slice(rawIdx0).filter((x) => !x.path.endsWith("/eus.json"));
  const jsdAfterNeed = mock.logs.jsdelivr.slice(jsdIdx0).filter((x) => !x.path.endsWith("/eus.json"));
  const totalAfterNeedReqs = rawAfterNeed.length + jsdAfterNeed.length;
  ok(totalAfterNeedReqs === packStart.length + packNeed.length,
    `strictly 1 request per file across start+need (got ${totalAfterNeedReqs}, expected ${packStart.length + packNeed.length}, 0 for 215 lazy files)`);
  ok(!rawAfterNeed.concat(jsdAfterNeed).some((x) => x.path.includes("tile_")), "none of the 215 lazy files fetched before asked");

  // Truthful row & plan before keep-offline
  const rowAfterNeed = (await rk.call("pkg.status", { path: pIns.path })).items[0];
  ok(rowAfterNeed.openable === true && rowAfterNeed.startBytes === startBytesExpected && rowAfterNeed.got === startBytesExpected + needBytesExpected && rowAfterNeed.bytes === totalBytesExpected,
    `pkg.status row truthful: startBytes=${rowAfterNeed.startBytes}, got=${rowAfterNeed.got}, bytes=${rowAfterNeed.bytes}`);
  ok(rowAfterNeed.can.includes("keep-offline"), "pkg.status exposes keep-offline action when lazy files remain");
  const planOffline = await rk.call("pkg.plan", { path: pIns.path, action: "keep-offline" });
  ok(planOffline.allowed && planOffline.startBytes === startBytesExpected && planOffline.bytesSoFar === startBytesExpected + needBytesExpected && planOffline.totalBytes === totalBytesExpected && planOffline.bytesToFetch === totalBytesExpected - (startBytesExpected + needBytesExpected),
    "pkg.plan(keep-offline) reports exact startBytes, bytesSoFar, totalBytes, and remaining bytesToFetch");

  // On-demand fetch via net.need on <appPath>/.pkg/data/tile_007.bin (AD33 contract!)
  const tile7Path = [...pIns.path, ".pkg", "data", "tile_007.bin"];
  ok(!(await rk.db.resolve(tile7Path)), "lazy tile_007.bin is not local yet");
  const reqBeforeTile7 = mock.logs.raw.length + mock.logs.jsdelivr.length;
  await rk.call("net.need", [tile7Path]);
  const tile7Bytes = await rk.db.resolve(tile7Path);
  const reqAfterTile7 = mock.logs.raw.length + mock.logs.jsdelivr.length;
  ok(tile7Bytes && Buffer.compare(Buffer.from(tile7Bytes), packFiles["data/tile_007.bin"]) === 0, "net.need fetches missing lazy file under <appPath>/.pkg on demand");
  ok(reqAfterTile7 - reqBeforeTile7 === 1, `on-demand net.need made strictly 1 HTTP request (got ${reqAfterTile7 - reqBeforeTile7})`);

  // Watch integrity: tampering with local rec.files sha256 MUST still verify against the hash-pinned manifest blob!
  const instMapTamper = await rk.local.get(["github", "installed"]);
  const pKey = pIns.path.join("\n");
  const savedGoodFiles = structuredClone(instMapTamper[pKey].files);
  const t8Idx = instMapTamper[pKey].files.findIndex((f) => f.path === "data/tile_008.bin");
  instMapTamper[pKey].files[t8Idx].sha256 = "f".repeat(64); // corrupt local metadata!
  await rk.local.set(["github", "installed"], instMapTamper);
  // Make server return bad bytes for tile_008.bin -> MUST fail hash check against pinned manifest!
  const t8Entry = packSpec1.entries.get("data/tile_008.bin");
  const origT8Raw = t8Entry.rawOverride, origT8Jsd = t8Entry.jsdOverride;
  const badT8 = (_req, res) => { res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(packFiles["data/tile_008.bin"].length) }); res.end(Buffer.alloc(packFiles["data/tile_008.bin"].length, 0xaa)); return true; };
  t8Entry.rawOverride = badT8; t8Entry.jsdOverride = badT8;
  await throwsCode(() => rk.call("net.need", [[...pIns.path, ".pkg", "data", "tile_008.bin"]]), "hash_mismatch", "on-demand fetch verifies against hash-pinned manifest even if local rec.files was altered");
  t8Entry.rawOverride = origT8Raw; t8Entry.jsdOverride = origT8Jsd;
  // Now good bytes pass against pinned manifest (ignoring corrupted rec.files sha256!)
  await rk.call("net.need", [[...pIns.path, ".pkg", "data", "tile_008.bin"]]);
  ok(Buffer.compare(Buffer.from(await rk.db.resolve([...pIns.path, ".pkg", "data", "tile_008.bin"])), packFiles["data/tile_008.bin"]) === 0,
    "on-demand fetch accepts verified bytes matching hash-pinned manifest");
  instMapTamper[pKey].files = savedGoodFiles;
  await rk.local.set(["github", "installed"], instMapTamper);

  // Source switch + single-file hedge canceling loser + per-device memory:
  // Stall raw on tile_009.bin (never responds for 2s), while jsDelivr answers fast!
  GH._setLimits(rk, { hedgeDelayMs: 60 });
  const t9Entry = packSpec1.entries.get("data/tile_009.bin");
  let rawT9Aborted = false;
  t9Entry.rawOverride = (req, res) => {
    const timer = setTimeout(() => { if (!res.writableEnded) { res.writeHead(200); res.end(packFiles["data/tile_009.bin"]); } }, 3000);
    req.on("close", () => { rawT9Aborted = true; clearTimeout(timer); });
    return true;
  };
  await rk.call("net.need", [[...pIns.path, ".pkg", "data", "tile_009.bin"]]);
  await U.sleep(30);
  ok(Buffer.compare(Buffer.from(await rk.db.resolve([...pIns.path, ".pkg", "data", "tile_009.bin"])), packFiles["data/tile_009.bin"]) === 0 && rawT9Aborted,
    "stalled source triggers single-file hedge to jsDelivr and cancels the slow loser");
  // Next file (tile_010) must go straight to jsDelivr (remembering per-device which source worked & was faster!), 0 raw requests!
  const rawBefore10 = mock.logs.raw.length;
  const jsdBefore10 = mock.logs.jsdelivr.length;
  await rk.call("net.need", [[...pIns.path, ".pkg", "data", "tile_010.bin"]]);
  ok(mock.logs.raw.length === rawBefore10 && mock.logs.jsdelivr.length === jsdBefore10 + 1,
    "per-device source memory switches subsequent files to the fast working source (0 raw, 1 jsDelivr)");
  GH._setLimits(rk, { hedgeDelayMs: 2500 });

  // Repo gone: 404 on both raw & jsDelivr for tile_011.bin -> clear repo_gone error, never hangs!
  const t11Entry = packSpec1.entries.get("data/tile_011.bin");
  const gone404 = (_req, res) => { res.writeHead(404); res.end("Not Found"); return true; };
  t11Entry.rawOverride = gone404; t11Entry.jsdOverride = gone404;
  const tGone0 = Date.now();
  await throwsCode(() => rk.call("net.need", [[...pIns.path, ".pkg", "data", "tile_011.bin"]]), "repo_gone", "missing file whose repo went away gives clear repo_gone error");
  ok(Date.now() - tGone0 < 3000, "repo_gone fails immediately without hanging");
  t11Entry.rawOverride = origT8Raw; t11Entry.jsdOverride = origT8Jsd;
  t11Entry.rawOverride = null; t11Entry.jsdOverride = null;

  // keep-offline via pkg.act fetches all remaining lazy files with 1 request per file!
  const reqBeforeKeep = mock.logs.raw.length + mock.logs.jsdelivr.length;
  const keepRes = await rk.call("pkg.act", { path: pIns.path, action: "keep-offline" });
  const reqAfterKeep = mock.logs.raw.length + mock.logs.jsdelivr.length;
  const remainingLazy = 215 - 4; // 007, 008, 009, 010 already fetched
  ok(keepRes.ok && keepRes.complete === true, "pkg.act(keep-offline) downloads all remaining lazy files");
  ok(reqAfterKeep - reqBeforeKeep === remainingLazy, `keep-offline made strictly 1 request per remaining file (got ${reqAfterKeep - reqBeforeKeep}, expected ${remainingLazy})`);
  const rowFull = (await rk.call("pkg.status", { path: pIns.path })).items[0];
  ok(rowFull.got === totalBytesExpected && rowFull.bytes === totalBytesExpected && !rowFull.can.includes("keep-offline"),
    "after keep-offline, got === totalBytes and keep-offline leaves can");
  offProg250();

  // Phased update + rollback (keepOld) + undo after switch!
  const cPack2 = mkCommit("pack250-v2");
  const packFiles2 = Object.assign({}, packFiles, {
    "app.js": Buffer.from("container.textContent = 'Pack250 v2';"),
    "data/need_00.bin": Buffer.from("NEED-0-V2-" + "N".repeat(1200)),
  });
  const packMan2 = mock.buildManifest({
    name: "World250", version: "2.0.0", kind: "game", entry: "app.js", icon: "icon.svg",
    start: packStart,
    need: [...packStart.map((p) => (p === "app.js" || p === "icon.svg" ? p : ".pkg/" + p)), ...packNeed],
  }, packFiles2);
  const w250Repo = mock.repos.get("worldorg/world250");
  w250Repo.tags.unshift({ name: "v2.0.0", sha: cPack2 });
  w250Repo.commits.set(cPack2, mock.makeCommitSpec(Object.assign({ "eus.json": packMan2 }, packFiles2)));

  await rk.call("github.check", { path: pIns.path, fresh: true });
  const reqBeforeSw = mock.logs.raw.length + mock.logs.jsdelivr.length;
  const swAct = await rk.call("pkg.act", { path: pIns.path, action: "switch" });
  ok(swAct.ok && U.text(await rk.db.resolve(pIns.path)) === "container.textContent = 'Pack250 v2';", "phased update switches as soon as changed start file is verified");
  // Wait for changed need_00.bin to finish in background
  await waitUntil(async () => {
    const b = await rk.db.resolve([...pIns.path, ".pkg", "data", "need_00.bin"]);
    return b && U.text(b).startsWith("NEED-0-V2-");
  }, 6000);
  const reqAfterSw = mock.logs.raw.length + mock.logs.jsdelivr.length;
  // eus.json + app.js + need_00.bin = 3 requests total (all other 248 files reused!)
  ok(reqAfterSw - reqBeforeSw <= 4, `phased update fetched only changed files (${reqAfterSw - reqBeforeSw} HTTP requests for 250-file pack)`);

  // Rollback via pkg.act undo (using keepOld blobs, 0 network requests!)
  const rowV2 = (await rk.call("pkg.status", { path: pIns.path })).items[0];
  ok(rowV2.can.includes("rollback"), "pkg.status exposes rollback after GitHub switch when keepOld > 0");
  const actLog = await rk.call("pkg.activity", { path: pIns.path });
  const swLogRow = actLog.entries.find((x) => x.action === "switch" && x.undo && x.undo.action === "rollback");
  ok(!!swLogRow, "pkg.activity records switch with rollback undo ref");
  const reqBeforeUndo = mock.logs.raw.length + mock.logs.jsdelivr.length;
  const undoSw = await rk.call("pkg.act", { action: "undo", id: swLogRow.id });
  const reqAfterUndo = mock.logs.raw.length + mock.logs.jsdelivr.length;
  ok(undoSw.ok && U.text(await rk.db.resolve(pIns.path)) === "container.textContent = 'Pack250 v1';" && reqAfterUndo === reqBeforeUndo,
    "undo after GitHub switch rolls back cleanly to v1 offline using keepOld (0 HTTP requests)");
  // Clean up world250
  await rk.call("pkg.act", { path: pIns.path, action: "remove" });

  // ---- Limits: pkg.settings (downCapBps within 15%, maxConcurrent, sources, hours, metered)
  //      in BOTH core/github.js and core/carry.js (HTTP & IPFS) ----
  const capBytes = 256 * 1024;
  const capBps = 102400; // 100 KB/s -> ~2.56s for 256 KB
  const capBuf = Buffer.alloc(capBytes);
  for (let i = 0; i < capBuf.length; i++) capBuf[i] = (i * 29 + 7) & 0xff;
  const cCap = mkCommit("cap-v1");
  const capMan = mock.buildManifest({ name: "CapApp", version: "1.0.0" }, { "app.js": realJs, "big.bin": capBuf });
  mock.putRepo("caporg", "capapp", {
    tags: [{ name: "v1.0.0", sha: cCap }],
    commits: new Map([[cCap, mock.makeCommitSpec({ "eus.json": capMan, "app.js": realJs, "big.bin": capBuf })]]),
  });

  // 1) core/github.js HTTP downCapBps within 15%
  await rk.call("pkg.settings", { downCapBps: capBps, maxConcurrent: 2, sources: { peer: true, http: true, ipfs: true, native: true }, allowedHours: null, metered: "allow" });
  const tGhCap0 = Date.now();
  const capIns = await rk.call("github.install", { repo: "caporg/capapp" });
  const ghCapSec = (Date.now() - tGhCap0) / 1000;
  const ghMeasuredBps = Math.round((capBytes + realJs.length) / Math.max(0.01, ghCapSec));
  const ghDiff = Math.abs(ghMeasuredBps - capBps) / capBps;
  console.log(`github HTTP downCap=${capBps} measured=${ghMeasuredBps}B/s (${(ghDiff * 100).toFixed(1)}% diff, ${ghCapSec.toFixed(2)}s)`);
  ok(capIns.ok && ghDiff <= 0.15, `core/github.js HTTP downCapBps enforced within 15% (${ghMeasuredBps} vs ${capBps} B/s, ${(ghDiff * 100).toFixed(1)}%)`);
  await rk.call("github.remove", { path: capIns.path });

  // 2) core/carry.js HTTP & IPFS downCapBps within 15% + sources/hours/metered/maxConcurrent
  const capHash = sha256Hex(capBuf);
  const carrySrv = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(capBuf.length) });
    // Stream in 16 KB chunks so reader sees real incremental stream chunks
    let off = 0;
    const pump = () => {
      while (off < capBuf.length) {
        const end = Math.min(capBuf.length, off + 16384);
        const okW = res.write(capBuf.subarray(off, end));
        off = end;
        if (!okW) { res.once("drain", pump); return; }
      }
      res.end();
    };
    pump();
  });
  await new Promise((r) => carrySrv.listen(0, "127.0.0.1", r));
  const carryPort = carrySrv.address().port;
  try {
    const httpUrl = `http://127.0.0.1:${carryPort}/blob.bin`;
    const ipfsCid = LT.Carry.cidOf(capHash);
    // Test HTTP carry downCapBps within 15%
    const tCH0 = Date.now();
    const rCH = await LT.Carry.fetchEntry(
      { kind: "http", ref: httpUrl },
      { kind: "http", at: {} },
      { k: rk, allowLocalHttp: true, settings: { downCapBps: capBps, maxConcurrent: 2, sources: { http: true, ipfs: true }, allowedHours: null, metered: "allow" } }
    );
    const chSec = (Date.now() - tCH0) / 1000;
    const chBps = Math.round(capBytes / Math.max(0.01, chSec));
    const chDiff = Math.abs(chBps - capBps) / capBps;
    console.log(`carry HTTP downCap=${capBps} measured=${chBps}B/s (${(chDiff * 100).toFixed(1)}% diff, ${chSec.toFixed(2)}s)`);
    ok(rCH.ok && rCH.bytes.length === capBytes && chDiff <= 0.15, `core/carry.js HTTP downCapBps enforced within 15% (${chBps} vs ${capBps} B/s, ${(chDiff * 100).toFixed(1)}%)`);

    // Test IPFS carry downCapBps within 15%
    const tCI0 = Date.now();
    const rCI = await LT.Carry.fetchEntry(
      { kind: "ipfs", ref: ipfsCid },
      { kind: "ipfs", at: { gateway: `http://127.0.0.1:${carryPort}` } },
      { k: rk, allowLocalHttp: true, contentHash: capHash, settings: { downCapBps: capBps, maxConcurrent: 2, sources: { http: true, ipfs: true }, allowedHours: null, metered: "allow" } }
    );
    const ciSec = (Date.now() - tCI0) / 1000;
    const ciBps = Math.round(capBytes / Math.max(0.01, ciSec));
    const ciDiff = Math.abs(ciBps - capBps) / capBps;
    console.log(`carry IPFS downCap=${capBps} measured=${ciBps}B/s (${(ciDiff * 100).toFixed(1)}% diff, ${ciSec.toFixed(2)}s)`);
    ok(rCI.ok && rCI.bytes.length === capBytes && ciDiff <= 0.15, `core/carry.js IPFS downCapBps enforced within 15% (${ciBps} vs ${capBps} B/s, ${(ciDiff * 100).toFixed(1)}%)`);

    // Test sources, hours, metered enforcement in core/carry.js
    const rNoHttp = await LT.Carry.fetchEntry({ kind: "http", ref: httpUrl }, { kind: "http", at: {} }, { allowLocalHttp: true, settings: { sources: { http: false, ipfs: true } } });
    ok(!rNoHttp.ok && rNoHttp.reason === "source_disabled", "core/carry.js blocks HTTP when sources.http=false");
    const rNoIpfs = await LT.Carry.fetchEntry({ kind: "ipfs", ref: ipfsCid }, { kind: "ipfs", at: { gateway: `http://127.0.0.1:${carryPort}` } }, { allowLocalHttp: true, settings: { sources: { http: true, ipfs: false } } });
    ok(!rNoIpfs.ok && rNoIpfs.reason === "source_disabled", "core/carry.js blocks IPFS when sources.ipfs=false");
    const closedStart = (new Date().getHours() + 2) % 24;
    const closedEnd = (closedStart + 1) % 24;
    const rHours = await LT.Carry.fetchEntry({ kind: "http", ref: httpUrl }, { kind: "http", at: {} }, { allowLocalHttp: true, settings: { allowedHours: { start: closedStart, end: closedEnd } } });
    ok(!rHours.ok && rHours.reason === "hours", "core/carry.js blocks fetch outside allowedHours");
    const rMetered = await LT.Carry.fetchEntry({ kind: "http", ref: httpUrl }, { kind: "http", at: {} }, { allowLocalHttp: true, metered: true, settings: { metered: "pause" } });
    ok(!rMetered.ok && rMetered.reason === "metered", "core/carry.js blocks fetch when metered=pause on metered link");
  } finally {
    await new Promise((r) => carrySrv.close(r));
  }

  // Test sources.http=false and maxConcurrent + hours/metered in core/github.js
  await rk.call("pkg.settings", { downCapBps: 0, maxConcurrent: 2, sources: { peer: true, http: false, ipfs: true, native: true }, allowedHours: null, metered: "allow" });
  const cHttpOff = mkCommit("http-off-v1");
  const hoBuf = Buffer.from("HTTP-OFF-BYTES");
  const hoMan = mock.buildManifest({ name: "HttpOff", version: "1.0.0" }, { "app.js": realJs, "d.bin": hoBuf });
  mock.putRepo("caporg", "httpoff", { tags: [{ name: "v1.0.0", sha: cHttpOff }], commits: new Map([[cHttpOff, mock.makeCommitSpec({ "eus.json": hoMan, "app.js": realJs, "d.bin": hoBuf })]]) });
  await throwsCode(() => rk.call("github.install", { repo: "caporg/httpoff" }), "source_disabled", "core/github.js blocks HTTP downloads when sources.http=false");

  // Test maxConcurrent=2 caps in-flight requests in core/github.js
  await rk.call("pkg.settings", { downCapBps: 0, maxConcurrent: 2, sources: { peer: true, http: true, ipfs: true, native: true }, allowedHours: null, metered: "allow" });
  let curInFlight = 0, peakInFlight = 0;
  const concFiles = { "app.js": realJs };
  for (let i = 0; i < 8; i++) concFiles[`f${i}.bin`] = Buffer.from(`CONC-${i}-` + "c".repeat(600));
  const cConc = mkCommit("conc-v1");
  const concMan = mock.buildManifest({ name: "ConcTest", version: "1.0.0", start: Object.keys(concFiles) }, concFiles);
  const concSpec = mock.makeCommitSpec(Object.assign({ "eus.json": concMan }, concFiles));
  for (const [rel, entry] of concSpec.entries.entries()) {
    if (rel === "eus.json") continue;
    const orig = entry.buf;
    const fn = (_req, res) => {
      curInFlight++;
      if (curInFlight > peakInFlight) peakInFlight = curInFlight;
      setTimeout(() => {
        curInFlight--;
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(orig.length) });
        res.end(orig);
      }, 25);
      return true;
    };
    entry.rawOverride = fn; entry.jsdOverride = fn;
  }
  mock.putRepo("caporg", "conctest", { tags: [{ name: "v1.0.0", sha: cConc }], commits: new Map([[cConc, concSpec]]) });
  const concIns = await rk.call("github.install", { repo: "caporg/conctest" });
  ok(concIns.ok && peakInFlight <= 2 && peakInFlight >= 1, `core/github.js respects maxConcurrent=2 (peak in-flight=${peakInFlight})`);
  await rk.call("github.remove", { path: concIns.path });

  // Test hours pauses background `need` queue, arms ONE timer (no polling), auto-resumes when allowed, AND resumes after restart!
  const nowDate = new Date();
  const closedH0 = (nowDate.getHours() + 2) % 24;
  const closedH1 = (closedH0 + 1) % 24;
  await rk.call("pkg.settings", { downCapBps: 0, maxConcurrent: 3, sources: { peer: true, http: true, ipfs: true, native: true }, allowedHours: { start: closedH0, end: closedH1 }, metered: "allow" });
  const cHrs = mkCommit("hrs-v1");
  const hrsFiles = { "app.js": realJs, "bg.bin": Buffer.from("BG-HOURS-" + "h".repeat(800)) };
  const hrsMan = mock.buildManifest({ name: "HoursApp", version: "1.0.0", start: ["app.js"], need: [".pkg/bg.bin"] }, hrsFiles);
  mock.putRepo("caporg", "hoursapp", { tags: [{ name: "v1.0.0", sha: cHrs }], commits: new Map([[cHrs, mock.makeCommitSpec(Object.assign({ "eus.json": hrsMan }, hrsFiles))]]) });
  const hrsIns = await rk.call("github.install", { repo: "caporg/hoursapp" });
  await U.sleep(120);
  const hrsRow = (await rk.call("pkg.status", { path: hrsIns.path })).items[0];
  ok(hrsIns.ok && hrsIns.openable && hrsRow.got === realJs.length && !(await rk.blobs.has(sha256Hex(hrsFiles["bg.bin"]))),
    "core/github.js pauses background need fetch outside allowedHours");
  ok(!!GH._state(rk).resumeTimer && GH._state(rk).resumeAt > Date.now(),
    "paused background need arms ONE exact timer for next allowed hour (no polling)");

  // Set synthetic clock 120 ms before allowedHours.start so the ONE real timer fires and resumes bg.bin by itself!
  const baseBoundary = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), closedH0, 0, 0, 0).getTime();
  const boundaryMs = baseBoundary > Date.now() ? baseBoundary : baseBoundary + 86400000;
  const wallStart = Date.now();
  GH._setClock(rk, () => (boundaryMs - 120) + (Date.now() - wallStart));
  // Re-evaluate schedule once with clock at boundary - 120 ms -> arms 170ms one-shot timer!
  await rk.call("pkg.settings", { allowedHours: { start: closedH0, end: closedH1 } });
  const autoResumedByTimer = await waitUntil(() => rk.blobs.has(sha256Hex(hrsFiles["bg.bin"])), 2500);
  ok(autoResumedByTimer, "one-shot timer auto-resumes paused background need when allowedHours opens");
  GH._setClock(rk, () => Date.now());
  await rk.call("github.remove", { path: hrsIns.path });

  // Test metered pause + auto-resume across simulated restart!
  const origMetered = rk.port._meteredDown;
  rk.port._meteredDown = () => true;
  await rk.call("pkg.settings", { allowedHours: null, metered: "pause", downCapBps: 0, maxConcurrent: 3 });
  const cMet = mkCommit("metered-v1");
  const metFiles = { "app.js": realJs, "bg_met.bin": Buffer.from("BG-METERED-" + "m".repeat(800)) };
  const metMan = mock.buildManifest({ name: "MeteredApp", version: "1.0.0", start: ["app.js"], need: [".pkg/bg_met.bin"] }, metFiles);
  mock.putRepo("caporg", "meteredapp", { tags: [{ name: "v1.0.0", sha: cMet }], commits: new Map([[cMet, mock.makeCommitSpec(Object.assign({ "eus.json": metMan }, metFiles))]]) });
  const metIns = await rk.call("github.install", { repo: "caporg/meteredapp" });
  await U.sleep(120);
  ok(metIns.ok && !(await rk.blobs.has(sha256Hex(metFiles["bg_met.bin"]))), "background need pauses when metered=pause on metered link");
  // Simulate restart: clear in-memory state, switch back to unmetered Wi-Fi, re-mount GH on same persistent storage!
  rk.port._meteredDown = origMetered;
  if (GH._state(rk).resumeTimer) { clearTimeout(GH._state(rk).resumeTimer); GH._state(rk).resumeTimer = null; }
  GH.mount(rk);
  bindMock(rk);
  const resumedAfterRestart = await waitUntil(() => rk.blobs.has(sha256Hex(metFiles["bg_met.bin"])), 3000);
  ok(resumedAfterRestart, "paused background need resumes automatically after restart once allowed again");
  await rk.call("github.remove", { path: metIns.path });
  await rk.call("pkg.settings", { allowedHours: null, metered: "allow", downCapBps: 0, maxConcurrent: 3 });

  // ---- Peer serving by hash: Peer A holds a GitHub file blob, Peer B fetches it over Port even when HTTP is 404! ----
  const idPeerA = await LT.deriveIdentity(["gh-peer-a1", "gh-peer-a2", "gh-peer-a3"], "peera@x");
  const idPeerB = await LT.deriveIdentity(["gh-peer-b1", "gh-peer-b2", "gh-peer-b3"], "peerb@x");
  const kPeerA = await LT.Kernel.boot(idPeerA);
  const kPeerB = await LT.Kernel.boot(idPeerB);
  kPeerA.port.stop(); kPeerB.port.stop();
  try { kPeerA.p2p.signal.close(); kPeerB.p2p.signal.close(); } catch {}
  clearInterval(kPeerA._gcTimer); clearInterval(kPeerB._gcTimer);
  kPeerA.reach = async () => null; kPeerB.reach = async () => null;
  GH.mount(kPeerA); GH.mount(kPeerB);
  bindMock(kPeerA); bindMock(kPeerB);
  kPeerA.config.sharePublic = true;
  kPeerB.config.sharePublic = true;
  kPeerA.port.running = true;
  kPeerB.port.running = true;

  // Wire lightweight direct in-memory peer link between kPeerA and kPeerB
  const wirePeers = (a, b) => {
    const mkPeer = (from, to) => ({
      pub: to.id.pubHex, sid: to.id.pubHex.slice(0, 8), authed: true,
      send(h, bin) {
        const pay = bin ? U.toU8(bin).slice() : new Uint8Array(0);
        setTimeout(() => { to.port._onFrame(peerOf(to, from), h, pay); }, 1);
        return true;
      },
      sendAsync(h, bin) { return Promise.resolve(this.send(h, bin)); },
    });
    const pAB = mkPeer(a, b);
    const pBA = mkPeer(b, a);
    const peerOf = (owner, other) => (owner === a ? pAB : pBA);
    a.p2p.byPub.set(b.id.pubHex, pAB);
    b.p2p.byPub.set(a.id.pubHex, pBA);
  };
  wirePeers(kPeerA, kPeerB);

  const cPeer = mkCommit("peer-serve-v1");
  const peerLazyBytes = Buffer.from("SERVED-BY-PEER-HASH-" + "P".repeat(20000));
  const peerMan = mock.buildManifest({
    name: "PeerPack", version: "1.0.0", start: ["app.js"], need: [],
  }, { "app.js": realJs, "data/shared_tile.bin": peerLazyBytes });
  const peerSpec = mock.makeCommitSpec({ "eus.json": peerMan, "app.js": realJs, "data/shared_tile.bin": peerLazyBytes });
  mock.putRepo("peerorg", "peerpack", { tags: [{ name: "v1.0.0", sha: cPeer }], commits: new Map([[cPeer, peerSpec]]) });

  // Peer A installs and fetches shared_tile.bin from mock GitHub
  const pAIns = await kPeerA.call("github.install", { repo: "peerorg/peerpack" });
  await kPeerA.call("net.need", [[...pAIns.path, ".pkg", "data", "shared_tile.bin"]]);
  ok(await kPeerA.blobs.has(sha256Hex(peerLazyBytes)), "Peer A holds shared_tile.bin blob");

  // Peer B installs (only start), then repo's shared_tile.bin returns 404 on BOTH HTTP sources!
  const pBIns = await kPeerB.call("github.install", { repo: "peerorg/peerpack" });
  const tileEntry = peerSpec.entries.get("data/shared_tile.bin");
  tileEntry.rawOverride = gone404; tileEntry.jsdOverride = gone404;
  await kPeerB.call("net.need", [[...pBIns.path, ".pkg", "data", "shared_tile.bin"]]);
  const peerGot = await kPeerB.db.resolve([...pBIns.path, ".pkg", "data", "shared_tile.bin"]);
  ok(peerGot && Buffer.compare(Buffer.from(peerGot), peerLazyBytes) === 0, "Peer B receives missing GitHub file by hash from Peer A even when HTTP is 404");
  kPeerA.port.stop(); kPeerB.port.stop();

  // ==========================================================================================
  // PART 4: OPTIONAL LIVE CHECK AGAINST PUBLIC REPO io1g-cmd/eus-udk (skipped if offline)
  // ==========================================================================================
  const kLive = makeFakeKernel("live");
  GH._setLimits(kLive, { apiTimeoutMs: 6000 });
  try {
    const liveUrl = "https://github.com/io1g-cmd/eus-udk";
    const parsedLive = GH.parseSource(liveUrl);
    ok(parsedLive.owner === "io1g-cmd" && parsedLive.repo === "eus-udk", "live repo URL parsed");
    // Try resolving commit + reading one known file (package.json) from raw & jsDelivr via public HTTPS!
    const apiRes = await fetch("https://api.github.com/repos/io1g-cmd/eus-udk/tags?per_page=3", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(6000),
    });
    if (apiRes.status === 403 || apiRes.status === 429) {
      skip("live io1g-cmd/eus-udk check (GitHub API rate-limited)");
    } else if (!apiRes.ok) {
      skip(`live io1g-cmd/eus-udk check (HTTP ${apiRes.status})`);
    } else {
      // Inspect will resolve pinned commit and fail with no_manifest (eus-udk is multi-file with no eus.json) —
      // proving real API resolution + immutable commit pin + tree check + safe rejection!
      try {
        await kLive.call("github.inspect", { url: liveUrl });
        ok(true, "live io1g-cmd/eus-udk resolved and inspected");
      } catch (e) {
        if (e && (e.code === "no_manifest" || e.code === "tree_truncated")) {
          ok(true, `live io1g-cmd/eus-udk resolved pinned commit and safely rejected non-manifest multi-file repo (${e.code})`);
        } else if (e && (e.code === "rate_limited" || e.code === "network" || e.code === "timeout")) {
          skip(`live io1g-cmd/eus-udk check (${e.code})`);
        } else {
          ok(false, `live io1g-cmd/eus-udk unexpected error: ${e && e.code} ${e && e.message}`);
        }
      }
    }
  } catch (e) {
    skip("live io1g-cmd/eus-udk check (offline: " + ((e && e.message) || e) + ")");
  }

  console.log(`\n${pass} passed, ${fail} failed, ${skipped} skipped`);
} finally {
  await mock.close();
}

process.exit(fail ? 1 : 0);
