// tools/digest-fallback-verify.mjs — the pure-JS sha256/sha512 fallback must equal WebCrypto
// exactly, or a claim signed on an insecure phone would not verify on a secure desktop.
import { readFileSync } from "fs";
import { createHash } from "crypto";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
const realSubtle = globalThis.crypto.subtle;
(0, eval)(readFileSync(join(root, "core/util.js"), "utf8"));
const U = globalThis.LT.U;

// Pull the internal JS fallbacks out by temporarily hiding subtle.
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

function jsSha(alg, bytes) {
  Object.defineProperty(globalThis.crypto, "subtle", { value: undefined, configurable: true, writable: true });
  const p = (alg === "sha256" ? U.sha256(bytes) : U.sha512(bytes)).then((r) => {
    Object.defineProperty(globalThis.crypto, "subtle", { value: realSubtle, configurable: true, writable: true });
    return r;
  });
  return p;
}
function nodeSha(alg, bytes) {
  return new Uint8Array(createHash(alg).update(Buffer.from(bytes)).digest());
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

const cases = [
  "", "abc", "a", "hello world",
  "x".repeat(111), "x".repeat(112), "x".repeat(119), "x".repeat(120), "x".repeat(128),
  "x".repeat(127), "x".repeat(129), "x".repeat(255), "x".repeat(1000), "identity requires 3 answers",
];
for (const s of cases) {
  const b = new TextEncoder().encode(s);
  for (const alg of ["sha256", "sha512"]) {
    const [j, n] = [hex(await jsSha(alg, b)), hex(nodeSha(alg, b))];
    ok(j === n, `${alg}(${s.length}B) JS == node: ${j.slice(0, 16)} vs ${n.slice(0, 16)}`);
  }
}
// random fuzz across boundary lengths
for (let i = 0; i < 300; i++) {
  const len = (Math.random() * 300) | 0;
  const b = new Uint8Array(len);
  for (let k = 0; k < len; k++) b[k] = (Math.random() * 256) | 0;
  for (const alg of ["sha256", "sha512"]) {
    if (hex(await jsSha(alg, b)) !== hex(nodeSha(alg, b))) { ok(false, `${alg} fuzz len=${len}`); }
    else pass++;
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
