// Signs a library pack into a headless node and points EUS_DATA/library.json at the pack
// directory. The foundation host reads that file, then serves chunks through bundle.read.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from "fs";
import { createHash } from "crypto";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { importer } from "ipfs-unixfs-importer";
import { MemoryBlockstore } from "blockstore-core/memory";
import { CarWriter } from "@ipld/car";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function argsOf(argv) {
  const o = {};
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) o[m[1]] = m[2] == null ? "1" : m[2];
  }
  return o;
}

function stop(k) {
  try { k.port.stop(); } catch {}
  try { k.p2p.signal.close(); } catch {}
  if (k._gcTimer) clearInterval(k._gcTimer);
}

function bootWindow(packDir) {
  globalThis.window = globalThis;
  globalThis.localStorage = {
    _d: new Map(),
    getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
    setItem(k, v) { this._d.set(k, String(v)); },
    removeItem(k) { this._d.delete(k); },
  };
  const files = [
    "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
    "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "vendor/qr-scanner.umd.min.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/media.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/layer.js", "core/relation.js", "core/relate.js", "core/action.js", "core/sense.js", "core/about.js", "core/like.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
  ];
  for (const f of files) {
    (0, eval)(readFileSync(join(root, f), "utf8"));
    if (f === "sys/seed.js") globalThis.LT.BUNDLED_SOURCES = [];
  }
  globalThis.LT.BUNDLED_SOURCES = [{ prefix: ["hub", "engine", "knowledge"], dir: packDir, read: () => null }];
}

export async function publishPack(opts) {
  const pack = resolve(opts.pack);
  const data = resolve(opts.data);
  const chunks = !!opts.chunks;
  bootWindow(pack);
  const { LT } = globalThis;
  const id = await LT.deriveIdentity(["library", "publish", opts.password || "library-publish"], "library@publish");
  const k = await LT.Kernel.boot(id);
  try {
    const man = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
    const prefix = Array.isArray(man.prefix) ? man.prefix : ["hub", "engine", "knowledge"];
    let signed = 0, skipped = 0;
    let sample = null;
    for (const [rel, ent] of Object.entries(man.files || {})) {
      if (!chunks && ent.seed === false) { skipped++; continue; }
      const bytes = readFileSync(join(pack, ent.file || rel));
      const hash = LT.U.hex(await LT.U.sha256(bytes));
      if (ent.sha256 && hash !== ent.sha256) throw new Error("sha256 mismatch " + rel);
      const claim = await k.db.write([...prefix, ...rel.split("/").filter(Boolean)], bytes, ent.meta || { kind: "data", mime: "application/json" });
      if (!claim || !claim.sig || claim.hash !== hash) throw new Error("unsigned " + rel);
      signed++;
      if (!sample) sample = { path: claim.path, hash: claim.hash, sig: claim.sig, pub: claim.pub };
    }
    mkdirSync(data, { recursive: true });
    const note = {
      dir: pack,
      prefix,
      format: man.format || "",
      signed,
      skipped,
      pub: id.pubHex,
      at: new Date().toISOString(),
      sample,
    };
    writeFileSync(join(data, "library.json"), JSON.stringify(note, null, 1));
    return note;
  } finally {
    stop(k);
  }
}

function loadEnv(file) {
  const o = {};
  if (!existsSync(file)) return o;
  for (const line of readFileSync(file, "utf8").split(/\n/)) {
    const m = /^([A-Za-z0-9_]+)=(.*)$/.exec(line);
    if (m) o[m[1]] = m[2];
  }
  return o;
}

function writeBucket(file, name) {
  const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = raw.length ? raw.split(/\n/) : [];
  let hit = false;
  const next = lines.map((line) => {
    if (/^IPFS_S3_BUCKET=/.test(line)) { hit = true; return "IPFS_S3_BUCKET=" + name; }
    return line;
  });
  if (!hit) next.push("IPFS_S3_BUCKET=" + name);
  const text = next.join("\n");
  writeFileSync(file, text.endsWith("\n") || !text ? text : text + "\n");
}

function bootCarry() {
  globalThis.window = globalThis;
  globalThis.localStorage = {
    _d: new Map(),
    getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
    setItem(k, v) { this._d.set(k, String(v)); },
    removeItem(k) { this._d.delete(k); },
  };
  for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/carry.js"])
    (0, eval)(readFileSync(join(root, f), "utf8"));
  return globalThis.LT;
}

function logp(s) {
  const line = new Date().toISOString() + " " + s;
  console.log(line);
  try { writeFileSync("/tmp/library-bench/progress.log", readFileSync("/tmp/library-bench/progress.log", "utf8") + line + "\n"); } catch { /* progress log is optional */ }
}

function chunkRels(man) {
  return Object.entries(man.files || {}).filter(([rel, ent]) => ent && ent.sha256 && rel.includes("/.pkg/c/"));
}

function savePins(file, doc) {
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(doc));
  renameSync(tmp, file);
}

function stampCid(packDir, pins, cidOf) {
  const manPath = join(packDir, "manifest.json");
  if (!existsSync(manPath)) return 0;
  const man = JSON.parse(readFileSync(manPath, "utf8"));
  let n = 0;
  for (const [rel, ent] of Object.entries(man.files || {})) {
    if (!ent.meta || (ent.meta.kind !== "edition" && ent.meta.kind !== "layer")) continue;
    const file = join(packDir, ent.file || rel);
    if (!existsSync(file)) continue;
    const body = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(body.chunks)) continue;
    let changed = false;
    for (const c of body.chunks) {
      const cid = pins[c.sha256];
      if (!cid) continue;
      const uri = String(cid).includes("/") ? "ipfs://" + cid : "";
      if (cid === cidOf(c.sha256)) {
        if (c.cid) { delete c.cid; changed = true; }
        if (c.source) { delete c.source; changed = true; }
        continue;
      }
      if (uri && c.source !== uri) { c.source = uri; changed = true; n++; }
      if (uri && c.cid) { delete c.cid; changed = true; }
    }
    if (!changed) continue;
    const buf = Buffer.from(JSON.stringify(body));
    writeFileSync(file, buf);
    ent.sha256 = createHash("sha256").update(buf).digest("hex");
    ent.size = buf.length;
  }
  writeFileSync(manPath, JSON.stringify(man));
  return n;
}

export async function pinPack(opts) {
  const pack = resolve(opts.pack);
  const envFile = resolve(opts.env);
  const env = loadEnv(envFile);
  const endpoint = env.IPFS_S3_ENDPOINT || "";
  const region = env.IPFS_S3_REGION || "us-east-1";
  const accessKey = env.IPFS_S3_ACCESS_KEY || "";
  const secretKey = env.IPFS_S3_SECRET_KEY || "";
  if (!endpoint || !accessKey || !secretKey) throw new Error("IPFS S3 credentials are missing");
  const LT = bootCarry();
  let bucket = (env.IPFS_S3_BUCKET || "").trim();
  const provider = { endpoint, region, accessKey, secretKey, bucket };
  if (!bucket) {
    const made = await LT.Carry.s3ipfsEnsureBucket(provider, "eus-library");
    if (!made.ok) throw new Error("CreateBucket failed " + (made.status || "") + " " + (made.code || ""));
    bucket = made.bucket;
    writeBucket(envFile, bucket);
    logp("bucket " + bucket + (made.created ? " created" : " exists"));
  } else logp("bucket " + bucket);
  provider.bucket = bucket;
  const man = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
  const chunks = chunkRels(man);
  const pinsFile = join(pack, "pins.json");
  const prev = existsSync(pinsFile) ? JSON.parse(readFileSync(pinsFile, "utf8")) : {};
  const pins = Object.assign({}, prev.pins || {});
  let bytes = 0;
  for (const [, ent] of chunks) if (pins[ent.sha256]) bytes += ent.size || 0;
  const doc = {
    format: man.format || "eus.library/3",
    via: "s3ipfs",
    bucket,
    case: prev.case || "",
    probed: prev.probed || null,
    pins,
    count: Object.keys(pins).length,
    bytes,
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let coolUntil = 0;
  async function putBytes(hash, body) {
    let wait = 1000;
    for (let a = 0; a < 8; a++) {
      const pause = coolUntil - Date.now();
      if (pause > 0) await sleep(pause);
      const put = await LT.Carry.s3ipfsRequest(provider, {
        method: "PUT", key: hash, body, contentType: "application/octet-stream",
      });
      if (put.ok && put.cid) return put;
      if (put.ok && !put.cid) {
        const head = await LT.Carry.s3ipfsRequest(provider, { method: "HEAD", key: hash });
        if (head.cid) return { ok: true, cid: head.cid, status: put.status };
      }
      if (put.status === 401) throw new Error("pin auth " + put.status);
      if (put.status === 403 || put.status === 429) coolUntil = Date.now() + wait;
      if (a === 7) throw new Error("pin failed " + (put.status || put.code || "endpoint"));
      await sleep(wait);
      wait = Math.min(30000, wait * 2);
    }
    return null;
  }
  if (!doc.probed) {
    let probe = null;
    let best = Infinity;
    for (const [rel, ent] of chunks) {
      const d = Math.abs((ent.size || 0) - 65536);
      if (d < best) { best = d; probe = [rel, ent]; }
    }
    if (!probe) throw new Error("no chunks to probe");
    const [rel, ent] = probe;
    const body = readFileSync(join(pack, ent.file || rel));
    const hash = createHash("sha256").update(body).digest("hex");
    if (hash !== ent.sha256) throw new Error("probe sha256 mismatch");
    const derived = LT.Carry.cidOf(hash);
    const put = await putBytes(hash, body);
    const match = put.cid === derived;
    doc.case = match ? "raw-cid" : "unixfs-cid";
    doc.probed = { sha256: hash, size: body.length, cid: put.cid, derived, match };
    pins[hash] = put.cid;
    doc.pins = pins;
    doc.count = Object.keys(pins).length;
    doc.bytes += body.length;
    savePins(pinsFile, doc);
    logp("CID case " + doc.case + " size " + body.length + " match " + match);
  } else logp("CID case " + (doc.case || "unknown") + " resumed " + doc.count);
  const todo = chunks.filter(([, ent]) => !pins[ent.sha256]);
  logp("pin " + todo.length + " left of " + chunks.length);
  let done = 0;
  let cursor = 0;
  const conc = Math.max(1, Number(opts.concurrency) || 4);
  async function worker() {
    while (cursor < todo.length) {
      const [rel, ent] = todo[cursor++];
      await sleep(200);
      const body = readFileSync(join(pack, ent.file || rel));
      const hash = createHash("sha256").update(body).digest("hex");
      if (hash !== ent.sha256) throw new Error("sha256 mismatch " + rel);
      const put = await putBytes(hash, body);
      pins[hash] = put.cid;
      doc.bytes += body.length;
      doc.count = Object.keys(pins).length;
      done++;
      if (done % 25 === 0) {
        savePins(pinsFile, doc);
        logp("pinned " + doc.count + "/" + chunks.length + " " + (doc.bytes / 1048576).toFixed(1) + " MB");
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(conc, todo.length || 1) }, () => worker()));
  } finally {
    savePins(pinsFile, doc);
  }
  savePins(pinsFile, doc);
  if (doc.case === "unixfs-cid") {
    const n = stampCid(pack, pins, (h) => LT.Carry.cidOf(h));
    const starter = join(root, "packs", "knowledge");
    const n2 = stampCid(starter, pins, (h) => LT.Carry.cidOf(h));
    logp("stamped unixfs cid onto " + n + " full chunks and " + n2 + " starter chunks");
  }
  logp("pin done " + doc.count + " " + doc.case + " " + (doc.bytes / 1048576).toFixed(1) + " MB");
  return { case: doc.case, count: doc.count, bytes: doc.bytes, probed: doc.probed, bucket };
}

const GATEWAYS = ["https://ipfs.filebase.io", "https://gateway.pinata.cloud", "https://ipfs.4everland.io"];

async function unixfsCar(files) {
  const blockstore = new MemoryBlockstore();
  let root = null;
  for await (const entry of importer(files, blockstore, { cidVersion: 1, rawLeaves: true, wrapWithDirectory: true })) root = entry.cid;
  if (!root) throw new Error("empty car");
  const { writer, out } = await CarWriter.create([root]);
  const parts = [];
  const pump = (async () => { for await (const b of out) parts.push(Buffer.from(b)); })();
  for await (const block of blockstore.getAll()) {
    const cid = block.cid || block.key;
    let bytes = block.bytes || block.value;
    if (bytes && typeof bytes[Symbol.asyncIterator] === "function" && !bytes.byteLength) {
      const chunks = [];
      for await (const part of bytes) chunks.push(Buffer.from(part));
      bytes = Buffer.concat(chunks);
    } else bytes = Buffer.from(bytes);
    await writer.put({ cid, bytes });
  }
  await writer.close();
  await pump;
  return { cid: root.toString(), bytes: Buffer.concat(parts) };
}

function editionCars(pack) {
  const man = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
  const eds = Object.entries(man.files || {}).filter(([, e]) => e.meta && e.meta.kind === "edition");
  return eds.map(([rel, ent]) => {
    const body = JSON.parse(readFileSync(join(pack, ent.file || rel), "utf8"));
    const files = [];
    const tocRel = rel + "/.pkg/toc";
    const tocEnt = man.files[tocRel];
    if (tocEnt) files.push({ path: "toc", content: readFileSync(join(pack, tocEnt.file || tocRel)) });
    const listed = [];
    for (const c of body.chunks || []) {
      const crel = rel + "/.pkg/c/" + c.id;
      const cent = man.files[crel];
      if (!cent) continue;
      const content = readFileSync(join(pack, cent.file || crel));
      const path = "c/" + c.id;
      files.push({ path, content });
      listed.push({ id: c.id, sha256: c.sha256, size: content.length, path });
    }
    for (const [crel, cent] of Object.entries(man.files)) {
      const m = crel.startsWith(rel + "/") ? /^\.layers\/([^/]+)\/\.pkg\/c\/(.+)$/.exec(crel.slice(rel.length + 1)) : null;
      if (!m) continue;
      const content = readFileSync(join(pack, cent.file || crel));
      const path = "layers/" + m[1] + "/c/" + m[2];
      files.push({ path, content });
      listed.push({ id: m[2], sha256: cent.sha256, size: content.length, path });
    }
    return { rel, files, listed };
  }).filter((e) => e.files.length);
}

function quotaText(put) {
  return ((put && put.code) || "") + " " + ((put && put.message) || "");
}

function isQuota(put) {
  return !!(put && (put.status === 403 || put.code === "AccountProblem") && /quota|limit|object|maximum|count|exceed/i.test(quotaText(put)));
}

async function deleteObjects(LT, provider, keys) {
  const xml = "<Delete><Quiet>true</Quiet>" + keys.map((k) => "<Object><Key>" + k.replace(/[&<>]/g, "") + "</Key></Object>").join("") + "</Delete>";
  const body = Buffer.from(xml);
  const contentMd5 = createHash("md5").update(body).digest("base64");
  return LT.Carry.s3ipfsRequest(provider, {
    method: "POST", key: "", query: "delete=", body, contentType: "application/xml", contentMd5,
  });
}

export async function checkPins(opts) {
  const pack = resolve(opts.pack);
  const doc = JSON.parse(readFileSync(join(pack, "pins.json"), "utf8"));
  const man = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
  const byHash = new Map();
  for (const [rel, ent] of Object.entries(man.files || {})) if (ent.sha256 && doc.pins[ent.sha256]) byHash.set(ent.sha256, { rel, ent });
  const hashes = [...byHash.keys()];
  const n = Math.max(1, Number(opts.check) || 5);
  const picked = [];
  for (let i = 0; i < hashes.length && picked.length < n; i++) {
    const h = hashes[Math.floor((i * 9973 + hashes.length) % hashes.length)];
    if (!picked.includes(h)) picked.push(h);
  }
  const LT = bootCarry();
  const out = [];
  for (const hash of picked.slice(0, n)) {
    const cid = doc.pins[hash];
    const raw = /^bafkrei/.test(cid) && !String(cid).includes("/");
    const row = { hash, cid, gateway: "", ok: false };
    const ipfsPath = String(cid).split("/").filter(Boolean).map(encodeURIComponent).join("/");
    for (const gw of GATEWAYS) {
      const url = gw + "/ipfs/" + ipfsPath + (raw ? "?format=raw" : "");
      try {
        const r = await fetch(url, { headers: raw ? { Accept: "application/vnd.ipld.raw" } : {}, redirect: "follow", signal: AbortSignal.timeout(12000) });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        const got = createHash("sha256").update(buf).digest("hex");
        if (got === hash) { row.ok = true; row.gateway = gw; row.bytes = buf.length; break; }
      } catch { /* try the next public gateway */ }
    }
    out.push(row);
    logp("gateway " + (row.ok ? row.gateway.replace("https://", "") : "MISS") + " " + cid.slice(0, 16));
  }
  return { case: doc.case, results: out, cidOf: LT.Carry.cidOf(picked[0] || "") };
}

export async function pinCars(opts) {
  const pack = resolve(opts.pack);
  const env = loadEnv(resolve(opts.env));
  const endpoint = env.IPFS_S3_ENDPOINT || "";
  const region = env.IPFS_S3_REGION || "us-east-1";
  const accessKey = env.IPFS_S3_ACCESS_KEY || "";
  const secretKey = env.IPFS_S3_SECRET_KEY || "";
  if (!endpoint || !accessKey || !secretKey) throw new Error("IPFS S3 credentials are missing");
  const bucket = (env.IPFS_S3_BUCKET || "").trim();
  if (!bucket) throw new Error("IPFS_S3_BUCKET is empty");
  const provider = { endpoint, region, accessKey, secretKey, bucket };
  const LT = bootCarry();
  const pinsFile = join(pack, "pins.json");
  const prev = existsSync(pinsFile) ? JSON.parse(readFileSync(pinsFile, "utf8")) : {};
  const legacy = Array.isArray(prev.legacyObjects)
    ? prev.legacyObjects.slice()
    : Object.entries(prev.pins || {}).filter(([, c]) => c && !String(c).includes("/")).map(([h]) => h);
  const roots = Object.assign({}, prev.roots || {});
  const pins = {};
  for (const [h, c] of Object.entries(prev.pins || {})) if (String(c).includes("/")) pins[h] = c;
  const doc = {
    format: "eus.library/3", prefix: prev.prefix || ["hub", "engine", "knowledge"], via: "s3ipfs-car", bucket, case: "unixfs-car",
    roots, pins, legacyObjects: legacy, count: Object.keys(roots).length,
    bytes: Object.values(roots).reduce((n, r) => n + (r.bytes || 0), 0),
  };
  savePins(pinsFile, doc);
  const editions = editionCars(pack).filter((e) => !(roots[e.rel] && roots[e.rel].cid));
  editions.sort((a, b) => a.files.reduce((n, f) => n + f.content.length, 0) - b.files.reduce((n, f) => n + f.content.length, 0));
  logp("car editions " + editions.length + " legacy objects " + legacy.length);
  let deleted = false;
  async function putCar(ed) {
    const car = await unixfsCar(ed.files);
    const key = "car/" + ed.rel.split("/").filter(Boolean).pop() + ".car";
    const spec = { method: "PUT", key, body: car.bytes, contentType: "application/vnd.ipld.car", meta: { import: "car" } };
    let put = await LT.Carry.s3ipfsRequest(provider, spec);
    for (let attempt = 1; attempt < 4 && !put.ok && (put.status === 502 || put.status === 503 || put.status === 0 || !put.status); attempt++) {
      logp("car retry " + attempt + " " + (put.status || 0));
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      put = await LT.Carry.s3ipfsRequest(provider, spec);
    }
    if (!put.ok && put.code === "AccountProblem" && !deleted && legacy.length && (isQuota(put) || !put.message)) {
      logp("car account " + (put.status || 0) + " " + (put.code || "") + " " + (put.message || ""));
      deleted = true;
      for (let i = 0; i < legacy.length; i += 500) {
        const del = await deleteObjects(LT, provider, legacy.slice(i, i + 500));
        logp("delete objects " + (del.status || 0) + " " + (del.code || "") + " " + (del.message || ""));
        if (del.code === "AccountProblem") break;
      }
      put = await LT.Carry.s3ipfsRequest(provider, spec);
    }
    if (!put.ok || !put.cid) {
      const err = new Error("car refused " + (put.status || 0) + " " + (put.code || "") + " " + (put.message || ""));
      err.account = { status: put.status || 0, code: put.code || "", message: put.message || "" };
      throw err;
    }
    roots[ed.rel] = { cid: put.cid, bytes: car.bytes.length, files: ed.files.length };
    for (const c of ed.listed) pins[c.sha256] = put.cid + "/" + c.path;
    doc.roots = roots;
    doc.pins = pins;
    doc.count = Object.keys(roots).length;
    doc.bytes = Object.values(roots).reduce((n, r) => n + (r.bytes || 0), 0);
    savePins(pinsFile, doc);
    logp("car root " + ed.rel.split("/").pop() + " " + put.cid.slice(0, 12) + " " + car.bytes.length);
    return put.cid;
  }
  for (const ed of editions) await putCar(ed);
  const n = stampCid(pack, pins, (h) => LT.Carry.cidOf(h));
  const n2 = stampCid(join(root, "packs", "knowledge"), pins, (h) => LT.Carry.cidOf(h));
  logp("stamped car paths " + n + " full " + n2 + " starter");
  return { case: doc.case, count: doc.count, bytes: doc.bytes, roots, bucket };
}

async function main() {
  const a = argsOf(process.argv.slice(2));
  if (a.probe === "1") {
    const env = loadEnv(resolve(a.env || join(root, "private", "secrets.env")));
    const LT = bootCarry();
    const provider = {
      endpoint: env.IPFS_S3_ENDPOINT || "",
      region: env.IPFS_S3_REGION || "us-east-1",
      accessKey: env.IPFS_S3_ACCESS_KEY || "",
      secretKey: env.IPFS_S3_SECRET_KEY || "",
      bucket: (env.IPFS_S3_BUCKET || "").trim(),
    };
    const put = await LT.Carry.s3ipfsRequest(provider, {
      method: "PUT", key: "eus-library-probe", body: new Uint8Array(64), contentType: "application/octet-stream",
    });
    console.log(JSON.stringify({ ok: !!put.ok, status: put.status || 0, code: put.code || "", cid: put.cid ? put.cid.slice(0, 8) : "" }));
    process.exit(put.ok ? 0 : 1);
  }
  if (a.stamp === "1") {
    if (!a.pack) { console.error("usage: node tools/publish-library.mjs --stamp --pack=packs/knowledge-full"); process.exit(2); }
    const LT = bootCarry();
    const doc = JSON.parse(readFileSync(join(resolve(a.pack), "pins.json"), "utf8"));
    const n = stampCid(resolve(a.pack), doc.pins, (h) => LT.Carry.cidOf(h));
    const n2 = stampCid(join(root, "packs", "knowledge"), doc.pins, (h) => LT.Carry.cidOf(h));
    console.log(JSON.stringify({ ok: true, case: doc.case, stampedFull: n, stampedStarter: n2, pins: doc.count }));
    process.exit(0);
  }
  if (a.car === "1") {
    if (!a.pack) { console.error("usage: node tools/publish-library.mjs --car --pack=packs/knowledge-full"); process.exit(2); }
    const note = await pinCars({ pack: a.pack, env: a.env || join(root, "private", "secrets.env") });
    const roots = Object.entries(note.roots || {}).map(([rel, r]) => ({ id: rel.split("/").pop(), cid: r.cid, bytes: r.bytes, files: r.files }));
    console.log(JSON.stringify({ ok: true, case: note.case, objects: note.count, bytes: note.bytes, bucket: note.bucket, roots }));
    process.exit(0);
  }
  if (a.pin === "1") {
    if (!a.pack) { console.error("usage: node tools/publish-library.mjs --pin --pack=packs/knowledge-full [--env=private/secrets.env]"); process.exit(2); }
    const note = await pinPack({ pack: a.pack, env: a.env || join(root, "private", "secrets.env"), concurrency: Number(a.concurrency) || 4 });
    const pub = { ok: true, case: note.case, count: note.count, bytes: note.bytes, bucket: note.bucket, match: note.probed && note.probed.match };
    console.log(JSON.stringify(pub));
    process.exit(0);
  }
  if (a.check) {
    if (!a.pack) { console.error("usage: node tools/publish-library.mjs --check=5 --pack=packs/knowledge-full"); process.exit(2); }
    const note = await checkPins({ pack: a.pack, check: a.check === "1" ? 5 : Number(a.check) || 5 });
    console.log(JSON.stringify({ ok: note.results.every((r) => r.ok), case: note.case, results: note.results.map((r) => ({ ok: r.ok, gateway: r.gateway, bytes: r.bytes, cid: r.cid.slice(0, 20) })) }));
    process.exit(note.results.every((r) => r.ok) ? 0 : 1);
  }
  if (!a.pack || !a.data) {
    console.error("usage: node tools/publish-library.mjs --pack=packs/knowledge-full --data=$EUS_DATA [--all]");
    process.exit(2);
  }
  const note = await publishPack({ pack: a.pack, data: a.data, password: a.pass || "", chunks: a.all === "1" });
  console.log(JSON.stringify({ ok: true, signed: note.signed, skipped: note.skipped, pub: note.pub, format: note.format, dir: note.dir, sig: note.sample && note.sample.sig }));
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
