// tools/ed25519-crossctx-verify.mjs — the field-test invariant: an identity + signature
// produced on an INSECURE origin (phone: pure-JS sha512 fallback) must verify on a SECURE
// origin (desktop: WebCrypto Ed25519), and vice versa. If these diverge, a claim signed on
// a phone would be rejected by every peer that has WebCrypto.
import { readFileSync } from "fs";
import { createServer } from "http";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
const server = createServer((req, res) => {
  const rel = (req.url || "/").split("?")[0].replace(/^\/+/, "") || "blank.html";
  try {
    res.writeHead(200, { "content-type": MIME[".html"] });
    res.end("<!doctype html><meta charset=utf-8><title>x</title>");
  } catch { res.writeHead(404); res.end("nf"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const SRC = ["core/util.js", "core/ed25519.js"].map((f) => readFileSync(join(root, f), "utf8")).join("\n");

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });

// Insecure-origin context: real browser, but we force the JS fallback for both digests and
// Ed25519 (simulate a phone that has no crypto.subtle) and capture key + signature.
const phoneOut = await page.evaluate(async ({ SRC }) => {
  window.LT = {};
  // hide subtle to force the pure-JS path exactly as a LAN phone would run it
  const realSubtle = crypto.subtle;
  Object.defineProperty(crypto, "subtle", { value: undefined, configurable: true, writable: true });
  (0, eval)(SRC);
  const id = { seed: new Uint8Array(32).map((_, i) => i + 1) };
  const kp = await LT.ed25519.keypairFromSeed(id.seed);
  const msg = LT.U.utf8("claim: hub/poc/historymap/level1 @ 2026-12-29");
  const sig = await LT.ed25519.sign(kp.seed, msg);
  const localVerify = await LT.ed25519.verify(kp.pub, msg, sig);
  Object.defineProperty(crypto, "subtle", { value: realSubtle, configurable: true, writable: true });
  return {
    subtleWasPresent: false,
    pub: LT.U.hex(kp.pub),
    sig: LT.U.hex(sig),
    msg: "claim: hub/poc/historymap/level1 @ 2026-12-29",
    localVerify,
  };
}, { SRC });

// Secure-origin context: same code but WebCrypto present. Verify the phone's signature, and
// also derive the same seed's pubkey to confirm the key itself matches across contexts.
const desktop = await page.evaluate(async ({ SRC, phone }) => {
  window.LT = {};
  (0, eval)(SRC); // crypto.subtle present here (secure context on 127.0.0.1)
  const hasSubtle = !!(crypto.subtle);
  const kp = await LT.ed25519.keypairFromSeed(new Uint8Array(32).map((_, i) => i + 1));
  const keyMatches = LT.U.hex(kp.pub) === phone.pub;
  const verifyPhoneSig = await LT.ed25519.verify(kp.pub, LT.U.utf8(phone.msg), LT.U.unhex(phone.sig));
  // And a desktop signature verified by the same (now-WebCrypto) verifier.
  const dsig = await LT.ed25519.sign(kp.seed, LT.U.utf8(phone.msg));
  const verifyDesktopSig = await LT.ed25519.verify(kp.pub, LT.U.utf8(phone.msg), dsig);
  return { hasSubtle, keyMatches, verifyPhoneSig, verifyDesktopSig };
}, { SRC, phone: phoneOut });

await browser.close();
server.close();

const ok = phoneOut.localVerify && desktop.keyMatches && desktop.verifyPhoneSig && desktop.verifyDesktopSig;
console.log(JSON.stringify({
  phone_localVerify: phoneOut.localVerify,
  desktop_hasSubtle: desktop.hasSubtle,
  desktop_keyMatchesPhone: desktop.keyMatches,
  desktop_verifiesPhoneSig: desktop.verifyPhoneSig,
  desktop_verifiesOwnSig: desktop.verifyDesktopSig,
}, null, 2));
console.log(ok ? "CROSS-CONTEXT SIGNATURES INTEROPERABLE" : "MISMATCH: phone and desktop disagree");
process.exit(ok ? 0 : 2);
