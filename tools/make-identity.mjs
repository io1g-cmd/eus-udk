// node tools/make-identity.mjs — write an unencrypted eus.identity/1 file (same seed format as the app).
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { webcrypto } from "crypto";

if (!globalThis.crypto || !globalThis.crypto.subtle) globalThis.crypto = webcrypto;
globalThis.window = globalThis;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));

const tid = process.argv[2] || "foundation@myeus";
const out = process.argv[3] || join(root, "private", "foundation.eus-identity.json");
const force = process.argv.includes("--force");

if (existsSync(out) && !force) {
  const prev = JSON.parse(readFileSync(out, "utf8"));
  console.log(JSON.stringify({ tid: prev.traceid, pub: prev.pub, path: out, kept: true }));
  process.exit(0);
}

const seed = crypto.getRandomValues(new Uint8Array(32));
const kp = await window.LT.ed25519.keypairFromSeed(seed);
const id = new window.LT.Identity(kp.seed, kp.pub, tid);
const doc = await window.LT.Identity.pack(id);
window.LT.Identity.wipe(id);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
console.log(JSON.stringify({ tid: doc.traceid, pub: doc.pub, path: out }));
