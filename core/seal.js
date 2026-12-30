// core/seal.js — WebCrypto AES-GCM-256 content sealing for mirror ciphertext (keys stay P2P-only).
(function __lt_core_seal(){
  const { U } = window.LT;

  /** P2P-only key blob path: same parent tag-law as content; never auto-mirrored (.keys segment). */
  function keyPath(contentPath, contentHash) {
    const segs = (Array.isArray(contentPath) ? contentPath : String(contentPath || "").split("\n")).filter(Boolean);
    return [...segs.slice(0, -1), ".keys", String(contentHash || "").toLowerCase()];
  }

  async function sealBytes(bytes) {
    const u8 = U.toU8(bytes);
    const keyRaw = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey("raw", keyRaw, "AES-GCM", false, ["encrypt"]);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, u8));
    return { cipher, keyRaw, iv };
  }

  async function openBytes(cipher, keyRaw, iv) {
    const key = await crypto.subtle.importKey("raw", U.toU8(keyRaw), "AES-GCM", false, ["decrypt"]);
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: U.toU8(iv) }, key, U.toU8(cipher)));
  }

  window.LT = Object.assign(window.LT, { Seal: { sealBytes, openBytes, keyPath } });
  if (window.LT && LT.registerSource) LT.registerSource("core/seal.js", __lt_core_seal);
})();
