// IP key for a KYC ban. IPv4 stays as written. IPv6 is the /64.
// The procedure runner owns the session. This file does not run a second check.
(function __lt_foundation_kyc_engine() {
  function ipKey(ip) {
    let s = String(ip || "").trim();
    if (!s) return "";
    if (s.toLowerCase().startsWith("::ffff:")) s = s.slice(7);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return s;
    if (s.indexOf(":") < 0) return "";
    const zone = s.indexOf("%");
    if (zone >= 0) s = s.slice(0, zone);
    s = s.toLowerCase();
    const halves = s.split("::");
    if (halves.length > 2) return "";
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return "";
    const parts = halves.length === 2 ? head.concat(Array(missing).fill("0"), tail) : head;
    if (parts.length !== 8) return "";
    const norm = [];
    for (const p of parts) {
      const h = String(p).replace(/[^0-9a-f]/g, "");
      if (!h || h.length > 4) return "";
      norm.push(h.padStart(4, "0"));
    }
    return norm.slice(0, 4).join(":");
  }

  const api = { ipKey };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  const host = typeof window !== "undefined" ? window : globalThis;
  host.LT = host.LT || {};
  host.LT.KycEngine = api;
  if (host.LT.registerSource) host.LT.registerSource("foundation/kyc/engine.js", __lt_foundation_kyc_engine);
})();
