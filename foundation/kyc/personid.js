// KYC person index. The store receives HMAC tokens only — never raw names or document numbers.
// DOB century: 2000+YY when that UTC date is not after `now`, else 1900+YY.
// Expiry century: 2000+YY unless that UTC date is more than 20 years after `now`, then 1900+YY.
// Auto-same without a document hit needs exact DOB, sex, and nationality, all present, plus at least two exact name tokens.
// Phonetic-only hits, a missing sex or nationality, or a short-name single hit stay 'possible' and are never merged.
// Phonetic keys are Double Metaphone primary and alternate, truncated to 4. CJK and Arabic need opts.transliterate.
// Revoke and ban keep the person indexed. A ban lifts to active once `until` has passed; revoke does not expire.
// Cyrillic and Greek use the built-in table. HMAC message is label + NUL + value (domain separation).
"use strict";

(function (factory) {
  const api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  const targets = [];
  if (typeof window !== "undefined") targets.push(window);
  if (typeof globalThis !== "undefined" && targets.indexOf(globalThis) < 0) targets.push(globalThis);
  for (let i = 0; i < targets.length; i++) {
    const host = targets[i];
    host.LT = host.LT || {};
    host.LT.KycId = api;
  }
})(function () {
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const SPECIAL = {
    "ß": "SS", "ẞ": "SS",
    "Æ": "AE", "æ": "AE",
    "Œ": "OE", "œ": "OE",
    "Å": "AA", "å": "AA",
    "Ä": "AE", "ä": "AE",
    "Ö": "OE", "ö": "OE",
    "Ü": "UE", "ü": "UE",
    "Ø": "OE", "ø": "OE",
    "Þ": "TH", "þ": "TH",
    "Ð": "D", "ð": "D",
    "Đ": "D", "đ": "D",
    "Ł": "L", "ł": "L",
  };

  // Basic passport-style Cyrillic (hard signs dropped) and modern Greek. Not a full ISO 9 / ISO 843.
  const CY_UP = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";
  const CY_LO = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
  const CY_LAT = ["A", "B", "V", "G", "D", "E", "E", "ZH", "Z", "I", "I", "K", "L", "M", "N", "O", "P", "R", "S", "T", "U", "F", "KH", "TS", "CH", "SH", "SHCH", "", "Y", "", "E", "YU", "YA"];
  const GR_UP = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";
  const GR_LO = "αβγδεζηθικλμνξοπρστυφχψω";
  const GR_LAT = ["A", "V", "G", "D", "E", "Z", "I", "TH", "I", "K", "L", "M", "N", "X", "O", "P", "R", "S", "T", "Y", "F", "CH", "PS", "O"];
  if (CY_UP.length !== 33 || CY_LO.length !== 33 || CY_LAT.length !== 33) throw new Error("cyrillic table");
  if (GR_UP.length !== 24 || GR_LO.length !== 24 || GR_LAT.length !== 24) throw new Error("greek table");

  const SCRIPT = Object.create(null);
  function loadScript(up, lo, lat) {
    for (let i = 0; i < up.length; i++) {
      SCRIPT[up[i]] = lat[i];
      SCRIPT[lo[i]] = lat[i];
    }
  }
  loadScript(CY_UP, CY_LO, CY_LAT);
  loadScript(GR_UP, GR_LO, GR_LAT);
  SCRIPT["ς"] = "S";

  function utf8(s) {
    return new TextEncoder().encode(String(s));
  }

  function concatBytes(a, b) {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256(bytes) {
    const len = bytes.length;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = new ArrayBuffer(total);
    const padded = new Uint8Array(buf);
    padded.set(bytes);
    padded[len] = 0x80;
    const view = new DataView(buf);
    const bitLen = len * 8;
    view.setUint32(total - 8, Math.floor(bitLen / 0x100000000));
    view.setUint32(total - 4, bitLen >>> 0);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getUint32(off + t * 4);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K256[t] + w[t]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const dv = new DataView(out.buffer);
    const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 8; i++) dv.setUint32(i * 4, hs[i]);
    return out;
  }

  function hex(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
    return s;
  }

  function keyBytes(secret) {
    if (secret instanceof Uint8Array) return secret;
    return utf8(secret);
  }

  function hmacSha256(secret, msg) {
    let key = keyBytes(secret);
    if (key.length > 64) key = sha256(key);
    const k = new Uint8Array(64);
    k.set(key);
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      ipad[i] = k[i] ^ 0x36;
      opad[i] = k[i] ^ 0x5c;
    }
    const inner = sha256(concatBytes(ipad, typeof msg === "string" ? utf8(msg) : msg));
    return sha256(concatBytes(opad, inner));
  }

  function hmacHex(secret, msg) {
    return hex(hmacSha256(secret, msg));
  }

  function mac(secret, label, value) {
    return hmacHex(secret, label + "\0" + value);
  }

  function randomBytes(n) {
    const b = new Uint8Array(n);
    const c = typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.getRandomValues;
    if (!c) throw new Error("crypto.getRandomValues required");
    globalThis.crypto.getRandomValues(b);
    return b;
  }

  function base32(bytes) {
    let out = "";
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < bytes.length; i++) {
      buffer = buffer * 256 + bytes[i];
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        const div = 2 ** bits;
        out += B32[Math.floor(buffer / div) % 32];
        buffer %= div;
      }
    }
    if (bits > 0) out += B32[(buffer << (5 - bits)) & 31];
    return out;
  }

  function checkDigit(data) {
    const w = [7, 3, 1];
    const s = String(data);
    let sum = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      let v;
      if (c >= 48 && c <= 57) v = c - 48;
      else if (c >= 65 && c <= 90) v = c - 55;
      else if (c === 60) v = 0;
      else return -1;
      sum += v * w[i % 3];
    }
    return sum % 10;
  }

  function expectCheck(field, data, digit) {
    if (digit === "<") {
      if (/^<*$/.test(data)) return;
      throw new Error("bad check digit: " + field);
    }
    if (!/^[0-9]$/.test(digit) || checkDigit(data) !== +digit) throw new Error("bad check digit: " + field);
  }

  function trimFill(s) {
    return String(s || "").replace(/</g, "");
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function validYmd(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  function todayUtc(now) {
    const d = now == null ? new Date() : (now instanceof Date ? now : new Date(now));
    if (Number.isNaN(d.getTime())) throw new Error("bad date");
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  function inferDate(yymmdd, kind, now) {
    if (!yymmdd || /^<*$/.test(yymmdd)) return "";
    if (yymmdd.indexOf("<") !== -1) return "";
    if (!/^\d{6}$/.test(yymmdd)) throw new Error("bad date");
    const yy = +yymmdd.slice(0, 2);
    const mo = +yymmdd.slice(2, 4);
    const dd = +yymmdd.slice(4, 6);
    const y20 = 2000 + yy;
    const y19 = 1900 + yy;
    if (!validYmd(y20, mo, dd) && !validYmd(y19, mo, dd)) throw new Error("bad date");
    const today = todayUtc(now);
    const d20 = Date.UTC(y20, mo - 1, dd);
    let year;
    if (kind === "expiry") {
      const t = new Date(today);
      const limit = Date.UTC(t.getUTCFullYear() + 20, t.getUTCMonth(), t.getUTCDate());
      year = d20 <= limit ? y20 : y19;
    } else {
      year = d20 <= today ? y20 : y19;
    }
    if (!validYmd(year, mo, dd)) throw new Error("bad date");
    return year + "-" + pad2(mo) + "-" + pad2(dd);
  }

  function normIsoDate(v) {
    if (v == null || v === "") return "";
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) {
      const c = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
      if (!c) throw new Error("bad date");
      m = [c[0], c[1], c[2], c[3]];
    }
    const y = +m[1], mo = +m[2], d = +m[3];
    if (!validYmd(y, mo, d)) throw new Error("bad date");
    return m[1] + "-" + m[2] + "-" + m[3];
  }

  function normSex(v) {
    const s = String(v == null ? "" : v).trim().toUpperCase();
    if (s === "M" || s === "MALE") return "M";
    if (s === "F" || s === "FEMALE") return "F";
    if (s === "X") return "X";
    return "";
  }

  function mrzSex(c) {
    if (c === "<") return "";
    if (c === "M" || c === "F" || c === "X") return c;
    throw new Error("bad mrz");
  }

  function normCode(v) {
    return String(v || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  }

  function normDocNum(v) {
    return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
  }

  function normDocType(v) {
    const c = String(v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!c) return "";
    if (c === "P" || c === "PASSPORT" || c === "TD3") return "P";
    if (c === "I" || c === "ID" || c === "IDCARD" || c === "TD1" || c === "TD2") return "I";
    if (c === "A" || c === "C") return c;
    if (/^[A-Z][A-Z0-9]?$/.test(c)) return c;
    return "";
  }

  function docTypeFromCode(two) {
    const a = two[0] || "";
    const b = two[1] || "<";
    if (!/^[A-Z]$/.test(a)) throw new Error("bad mrz");
    if (b !== "<" && /^[A-Z0-9]$/.test(b)) return a + b;
    return a;
  }

  function foldChar(ch, hook) {
    if (SPECIAL[ch]) return SPECIAL[ch];
    if (ch === "<" || ch === "-" || ch === "/" || ch === "‐" || ch === "–" || ch === "—") return " ";
    if (ch === "'" || ch === "’" || ch === "ʻ" || ch === "ʼ") return "";
    if (/\s/u.test(ch)) return " ";
    const stripped = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    let out = "";
    for (const b of stripped) {
      if (/[A-Za-z0-9]/.test(b)) out += b;
      else if (b in SCRIPT) out += SCRIPT[b];
      else if (hook) out += String(hook(b) || "");
    }
    return out;
  }

  function normalizeName(input, opts) {
    const hook = opts && opts.transliterate;
    const src = String(input == null ? "" : input).normalize("NFC");
    let folded = "";
    for (const ch of src) folded += foldChar(ch, hook);
    const tokens = folded.toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t && t.length <= 48);
    return tokens.slice(0, 12);
  }

  function cleanLine(s) {
    return String(s || "").toUpperCase().replace(/[^A-Z0-9<]/g, "");
  }

  function mrzLines(input) {
    const src = Array.isArray(input) ? input : String(input == null ? "" : input).replace(/^\uFEFF/, "").split(/\r?\n/);
    const lines = [];
    for (let i = 0; i < src.length; i++) {
      const line = cleanLine(src[i]);
      if (line) lines.push(line);
    }
    if (lines.length === 1) {
      const flat = lines[0];
      if (flat.length === 90) return [flat.slice(0, 30), flat.slice(30, 60), flat.slice(60, 90)];
      if (flat.length === 88) return [flat.slice(0, 44), flat.slice(44, 88)];
      if (flat.length === 72) return [flat.slice(0, 36), flat.slice(36, 72)];
    }
    return lines;
  }

  function mustLen(s, n) {
    if (s.length !== n) throw new Error("bad mrz");
    return s;
  }

  function parseNameField(field) {
    const cut = String(field || "").replace(/<+$/g, "");
    const sep = cut.indexOf("<<");
    const primary = sep < 0 ? cut : cut.slice(0, sep);
    const secondary = sep < 0 ? "" : cut.slice(sep + 2);
    return {
      surname: primary.split("<").filter(Boolean).join(" "),
      given: secondary.split("<").filter(Boolean),
    };
  }

  function resolveDoc(field9, check, optional) {
    if (check !== "<") {
      expectCheck("docNumber", field9, check);
      return trimFill(field9);
    }
    for (let n = 1; n < optional.length; n++) {
      const rawExtra = optional.slice(0, n);
      if (rawExtra.indexOf("<") !== -1) break;
      const digit = optional[n];
      if (digit < "0" || digit > "9") continue;
      const tailOk = n + 1 === optional.length || optional[n + 1] === "<";
      if (tailOk && checkDigit(field9 + rawExtra) === +digit) return trimFill(field9 + rawExtra);
    }
    throw new Error("bad check digit: docNumber");
  }

  function pack(fields, opts) {
    const surnameTokens = normalizeName(fields.surname, opts);
    const given = [];
    for (let i = 0; i < fields.given.length; i++) given.push.apply(given, normalizeName(fields.given[i], opts));
    const seen = Object.create(null);
    const nameTokens = [];
    const all = surnameTokens.concat(given);
    for (let i = 0; i < all.length; i++) {
      const t = all[i];
      if (!t || seen[t]) continue;
      seen[t] = 1;
      nameTokens.push(t);
    }
    return {
      format: fields.format,
      docType: fields.docType,
      issuer: fields.issuer,
      nationality: fields.nationality,
      docNumber: fields.docNumber,
      dob: fields.dob,
      sex: fields.sex,
      expiry: fields.expiry,
      surname: surnameTokens.join(" "),
      given: given,
      nameTokens: nameTokens,
    };
  }

  function parseTd3(l1, l2, opts) {
    const names = parseNameField(l1.slice(5));
    const optional = l2.slice(28, 42);
    expectCheck("docNumber", l2.slice(0, 9), l2[9]);
    expectCheck("dob", l2.slice(13, 19), l2[19]);
    expectCheck("expiry", l2.slice(21, 27), l2[27]);
    expectCheck("optional", optional, l2[42]);
    expectCheck("composite", l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43), l2[43]);
    return pack({
      format: "TD3",
      docType: docTypeFromCode(l1.slice(0, 2)),
      issuer: trimFill(l1.slice(2, 5)),
      nationality: trimFill(l2.slice(10, 13)),
      docNumber: trimFill(l2.slice(0, 9)),
      dob: inferDate(l2.slice(13, 19), "dob", opts && opts.now),
      sex: mrzSex(l2[20]),
      expiry: inferDate(l2.slice(21, 27), "expiry", opts && opts.now),
      surname: names.surname,
      given: names.given,
    }, opts);
  }

  function parseTd2(l1, l2, opts) {
    const names = parseNameField(l1.slice(5));
    const docNumber = resolveDoc(l2.slice(0, 9), l2[9], l2.slice(28, 35));
    expectCheck("dob", l2.slice(13, 19), l2[19]);
    expectCheck("expiry", l2.slice(21, 27), l2[27]);
    expectCheck("composite", l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 35), l2[35]);
    return pack({
      format: "TD2",
      docType: docTypeFromCode(l1.slice(0, 2)),
      issuer: trimFill(l1.slice(2, 5)),
      nationality: trimFill(l2.slice(10, 13)),
      docNumber: docNumber,
      dob: inferDate(l2.slice(13, 19), "dob", opts && opts.now),
      sex: mrzSex(l2[20]),
      expiry: inferDate(l2.slice(21, 27), "expiry", opts && opts.now),
      surname: names.surname,
      given: names.given,
    }, opts);
  }

  function parseTd1(l1, l2, l3, opts) {
    const names = parseNameField(l3);
    const docNumber = resolveDoc(l1.slice(5, 14), l1[14], l1.slice(15, 30));
    expectCheck("dob", l2.slice(0, 6), l2[6]);
    expectCheck("expiry", l2.slice(8, 14), l2[14]);
    expectCheck("composite", l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29), l2[29]);
    return pack({
      format: "TD1",
      docType: docTypeFromCode(l1.slice(0, 2)),
      issuer: trimFill(l1.slice(2, 5)),
      nationality: trimFill(l2.slice(15, 18)),
      docNumber: docNumber,
      dob: inferDate(l2.slice(0, 6), "dob", opts && opts.now),
      sex: mrzSex(l2[7]),
      expiry: inferDate(l2.slice(8, 14), "expiry", opts && opts.now),
      surname: names.surname,
      given: names.given,
    }, opts);
  }

  function parseMrz(input, opts) {
    const lines = mrzLines(input);
    if (lines.length === 3) return parseTd1(mustLen(lines[0], 30), mustLen(lines[1], 30), mustLen(lines[2], 30), opts);
    if (lines.length === 2) {
      const n = Math.max(lines[0].length, lines[1].length);
      if (n > 36) return parseTd3(mustLen(lines[0], 44), mustLen(lines[1], 44), opts);
      return parseTd2(mustLen(lines[0], 36), mustLen(lines[1], 36), opts);
    }
    throw new Error("bad mrz");
  }

  function dedupe(list) {
    const seen = Object.create(null);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t || seen[t]) continue;
      seen[t] = 1;
      out.push(t);
    }
    return out;
  }

  function normalize(input, opts) {
    if (input == null || input === "") throw new Error("record required");
    if (typeof input === "string" || Array.isArray(input)) return parseMrz(input, opts);
    if (input.mrz != null) return parseMrz(input.mrz, opts);
    if (input.lines != null) return parseMrz(input.lines, opts);
    const surnameTokens = normalizeName(input.surname || "", opts);
    const givenSrc = Array.isArray(input.given) ? input.given : (input.given ? [input.given] : []);
    const givenTokens = [];
    for (let i = 0; i < givenSrc.length; i++) givenTokens.push.apply(givenTokens, normalizeName(givenSrc[i], opts));
    const fullTokens = normalizeName(input.fullName || input.name || "", opts);
    const nameTokens = dedupe(surnameTokens.concat(givenTokens, fullTokens)).slice(0, 12);
    const given = givenTokens.length ? givenTokens : (surnameTokens.length ? [] : fullTokens.slice());
    return {
      format: input.format || "",
      docType: normDocType(input.docType || ""),
      issuer: normCode(input.issuer),
      nationality: normCode(input.nationality),
      docNumber: normDocNum(input.docNumber),
      dob: normIsoDate(input.dob),
      sex: normSex(input.sex),
      expiry: input.expiry ? normIsoDate(input.expiry) : "",
      surname: surnameTokens.join(" "),
      given: given,
      nameTokens: nameTokens,
    };
  }

  function doubleMetaphone(token) {
    const word = String(token || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (!word) return ["", ""];
    const padded = word + "      ";
    const length = word.length;
    const last = length - 1;
    const slavo = word.indexOf("W") >= 0 || word.indexOf("K") >= 0 || word.indexOf("CZ") >= 0 || word.indexOf("WITZ") >= 0;
    let primary = "";
    let secondary = "";
    let current = 0;
    function isVowel(i) {
      if (i < 0 || i >= padded.length) return false;
      return "AEIOUY".indexOf(padded[i]) >= 0;
    }
    function stringAt(start, len, list) {
      if (start < 0) return false;
      const slice = padded.substr(start, len);
      for (let i = 0; i < list.length; i++) if (list[i] === slice) return true;
      return false;
    }
    function add(main, alt) {
      if (main) primary += main;
      if (alt !== undefined) { if (alt) secondary += alt; }
      else if (main) secondary += main;
    }
    if (stringAt(0, 2, ["GN", "KN", "PN", "WR", "PS"])) current++;
    if (padded[0] === "X") { add("S"); current++; }
    while ((primary.length < 4 || secondary.length < 4) && current < length) {
      switch (padded[current]) {
        case "A": case "E": case "I": case "O": case "U": case "Y":
          if (current === 0) add("A");
          current++;
          break;
        case "B":
          add("P");
          current += padded[current + 1] === "B" ? 2 : 1;
          break;
        case "C":
          if (current > 1 && !isVowel(current - 2) && stringAt(current - 1, 3, ["ACH"]) && padded[current + 2] !== "I" && (padded[current + 2] !== "E" || stringAt(current - 2, 6, ["BACHER", "MACHER"]))) {
            add("K"); current += 2; break;
          }
          if (current === 0 && stringAt(0, 6, ["CAESAR"])) { add("S"); current += 2; break; }
          if (stringAt(current, 2, ["CH"])) {
            if (current > 0 && stringAt(current, 4, ["CHAE"])) { add("K", "X"); current += 2; break; }
            if (current === 0 && (stringAt(current + 1, 5, ["HARAC", "HARIS"]) || stringAt(current + 1, 3, ["HOR", "HYM", "HIA", "HEM"])) && !stringAt(0, 5, ["CHORE"])) {
              add("K"); current += 2; break;
            }
            if (stringAt(0, 4, ["VAN ", "VON "]) || stringAt(0, 3, ["SCH"]) || stringAt(current - 2, 6, ["ORCHES", "ARCHIT", "ORCHID"]) || stringAt(current + 2, 1, ["T", "S"]) || ((stringAt(current - 1, 1, ["A", "O", "U", "E"]) || current === 0) && stringAt(current + 2, 1, ["L", "R", "N", "M", "B", "H", "F", "V", "W", " "]))) add("K");
            else if (current > 0) add(stringAt(0, 2, ["MC"]) ? "K" : "X", stringAt(0, 2, ["MC"]) ? undefined : "K");
            else add("X");
            current += 2; break;
          }
          if (stringAt(current, 2, ["CZ"]) && !stringAt(current - 2, 4, ["WICZ"])) { add("S", "X"); current += 2; break; }
          if (stringAt(current + 1, 3, ["CIA"])) { add("X"); current += 3; break; }
          if (stringAt(current, 2, ["CC"]) && !(current === 1 && padded[0] === "M")) {
            if (stringAt(current + 2, 1, ["I", "E", "H"]) && !stringAt(current + 2, 2, ["HU"])) {
              if ((current === 1 && padded[0] === "A") || stringAt(current - 1, 5, ["UCCEE", "UCCES"])) add("KS");
              else add("X");
              current += 3; break;
            }
            add("K"); current += 2; break;
          }
          if (stringAt(current, 2, ["CK", "CG", "CQ"])) { add("K"); current += 2; break; }
          if (stringAt(current, 2, ["CI", "CE", "CY"])) {
            if (stringAt(current, 3, ["CIO", "CIE", "CIA"])) add("S", "X");
            else add("S");
            current += 2; break;
          }
          add("K");
          if (stringAt(current + 1, 2, [" C", " Q", " G"])) current += 3;
          else if (stringAt(current + 1, 1, ["C", "K", "Q"]) && !stringAt(current + 1, 2, ["CE", "CI"])) current += 2;
          else current++;
          break;
        case "D":
          if (stringAt(current, 2, ["DG"])) {
            if (stringAt(current + 2, 1, ["I", "E", "Y"])) { add("J"); current += 3; }
            else { add("TK"); current += 2; }
          } else if (stringAt(current, 2, ["DT", "DD"])) { add("T"); current += 2; }
          else { add("T"); current++; }
          break;
        case "F":
          add("F");
          current += padded[current + 1] === "F" ? 2 : 1;
          break;
        case "G":
          if (padded[current + 1] === "H") {
            if (current > 0 && !isVowel(current - 1)) { add("K"); current += 2; break; }
            if (current === 0) {
              add(padded[current + 2] === "I" ? "J" : "K");
              current += 2; break;
            }
            if ((current > 1 && stringAt(current - 2, 1, ["B", "H", "D"])) || (current > 2 && stringAt(current - 3, 1, ["B", "H", "D"])) || (current > 3 && stringAt(current - 4, 1, ["B", "H"]))) {
              current += 2; break;
            }
            if (current > 2 && padded[current - 1] === "U" && stringAt(current - 3, 1, ["C", "G", "L", "R", "T"])) add("F");
            else if (current > 0 && padded[current - 1] !== "I") add("K");
            current += 2; break;
          }
          if (padded[current + 1] === "N") {
            if (current === 1 && isVowel(0) && !slavo) add("KN", "N");
            else if (!stringAt(current + 2, 2, ["EY"]) && padded[current + 1] !== "Y" && !slavo) add("N", "KN");
            else add("KN");
            current += 2; break;
          }
          if (stringAt(current + 1, 2, ["LI"]) && !slavo) { add("KL", "L"); current += 2; break; }
          if (current === 0 && (padded[current + 1] === "Y" || stringAt(current + 1, 2, ["ES", "EP", "EB", "EL", "EY", "IB", "IL", "IN", "IE", "EI", "ER"]))) {
            add("K", "J"); current += 2; break;
          }
          if ((stringAt(current + 1, 2, ["ER"]) || padded[current + 1] === "Y") && !stringAt(0, 6, ["DANGER", "RANGER", "MANGER"]) && !stringAt(current - 1, 1, ["E", "I"]) && !stringAt(current - 1, 3, ["RGY", "OGY"])) {
            add("K", "J"); current += 2; break;
          }
          if (stringAt(current + 1, 1, ["E", "I", "Y"]) || stringAt(current - 1, 4, ["AGGI", "OGGI"])) {
            if (stringAt(0, 4, ["VAN ", "VON "]) || stringAt(0, 3, ["SCH"]) || stringAt(current + 1, 2, ["ET"])) add("K");
            else if (stringAt(current + 1, 4, ["IER "])) add("J");
            else add("J", "K");
            current += 2; break;
          }
          add("K");
          current += padded[current + 1] === "G" ? 2 : 1;
          break;
        case "H":
          if ((current === 0 || isVowel(current - 1)) && isVowel(current + 1)) { add("H"); current += 2; }
          else current++;
          break;
        case "J":
          if (stringAt(current, 4, ["JOSE"]) || stringAt(0, 4, ["SAN "])) {
            if ((current === 0 && padded[current + 4] === " ") || stringAt(0, 4, ["SAN "])) add("H");
            else add("J", "H");
            current++; break;
          }
          if (current === 0) add("J", "A");
          else if (isVowel(current - 1) && !slavo && (padded[current + 1] === "A" || padded[current + 1] === "O")) add("J", "H");
          else if (current === last) add("J", "");
          else if (!stringAt(current + 1, 1, ["L", "T", "K", "S", "N", "M", "B", "Z"]) && !stringAt(current - 1, 1, ["S", "K", "L"])) add("J");
          current += padded[current + 1] === "J" ? 2 : 1;
          break;
        case "K":
          add("K");
          current += padded[current + 1] === "K" ? 2 : 1;
          break;
        case "L":
          if (padded[current + 1] === "L") {
            if ((current === length - 3 && stringAt(current - 1, 4, ["ILLO", "ILLA", "ALLE"])) || ((stringAt(last - 1, 2, ["AS", "OS"]) || stringAt(last, 1, ["A", "O"])) && stringAt(current - 1, 4, ["ALLE"]))) {
              add("L", ""); current += 2; break;
            }
            current += 2;
          } else current++;
          add("L");
          break;
        case "M":
          add("M");
          if (stringAt(current - 1, 3, ["UMB"]) && (current + 1 === last || stringAt(current + 2, 2, ["ER"]))) current += 2;
          else current += padded[current + 1] === "M" ? 2 : 1;
          break;
        case "N":
          add("N");
          current += padded[current + 1] === "N" ? 2 : 1;
          break;
        case "P":
          if (padded[current + 1] === "H") { add("F"); current += 2; break; }
          add("P");
          current += stringAt(current + 1, 1, ["P", "B"]) ? 2 : 1;
          break;
        case "Q":
          add("K");
          current += padded[current + 1] === "Q" ? 2 : 1;
          break;
        case "R":
          if (current === last && !slavo && stringAt(current - 2, 2, ["IE"]) && !stringAt(current - 4, 2, ["ME", "MA"])) add("", "R");
          else add("R");
          current += padded[current + 1] === "R" ? 2 : 1;
          break;
        case "S":
          if (stringAt(current - 1, 3, ["ISL", "YSL"])) { current++; break; }
          if (current === 0 && stringAt(0, 5, ["SUGAR"])) { add("X", "S"); current++; break; }
          if (stringAt(current, 2, ["SH"])) {
            if (stringAt(current + 1, 4, ["HEIM", "HOEK", "HOLM", "HOLZ"])) add("S");
            else add("X");
            current += 2; break;
          }
          if (stringAt(current, 3, ["SIO", "SIA"]) || stringAt(current, 4, ["SIAN"])) { add("S", "X"); current += 3; break; }
          if ((current === 0 && stringAt(current + 1, 1, ["M", "N", "L", "W"])) || stringAt(current + 1, 1, ["Z"])) {
            add("S", "X");
            current += stringAt(current + 1, 1, ["Z"]) ? 2 : 1;
            break;
          }
          if (stringAt(current, 2, ["SC"])) {
            if (padded[current + 2] === "H") {
              if (stringAt(current + 3, 2, ["OO", "ER", "EN", "UY", "ED", "EM"])) {
                if (stringAt(current + 3, 2, ["ER", "EN"])) add("X", "SK");
                else add("SK");
              } else if (current === 0 && !isVowel(3) && padded[3] !== "W") add("X", "S");
              else add("X");
            } else if (stringAt(current + 2, 1, ["I", "E", "Y"])) add("S");
            else add("SK");
            current += 3; break;
          }
          if (current === last && stringAt(current - 2, 2, ["AI", "OI"])) add("", "S");
          else add("S");
          current += stringAt(current + 1, 1, ["S", "Z"]) ? 2 : 1;
          break;
        case "T":
          if (stringAt(current, 4, ["TION"])) { add("X"); current += 3; break; }
          if (stringAt(current, 3, ["TIA", "TCH"])) { add("X"); current += 3; break; }
          if (stringAt(current, 2, ["TH"]) || stringAt(current, 3, ["TTH"])) {
            if (stringAt(current + 2, 2, ["OM", "AM"]) || stringAt(0, 4, ["VAN ", "VON "]) || stringAt(0, 3, ["SCH"])) add("T");
            else add("0", "T");
            current += 2; break;
          }
          add("T");
          current += stringAt(current + 1, 1, ["T", "D"]) ? 2 : 1;
          break;
        case "V":
          add("F");
          current += padded[current + 1] === "V" ? 2 : 1;
          break;
        case "W":
          if (stringAt(current, 2, ["WR"])) { add("R"); current += 2; break; }
          if (current === 0 && (isVowel(1) || stringAt(0, 2, ["WH"]))) add(isVowel(1) ? "A" : "A", isVowel(1) ? "F" : undefined);
          if ((current === last && isVowel(current - 1)) || stringAt(current - 1, 5, ["EWSKI", "EWSKY", "OWSKI", "OWSKY"]) || stringAt(0, 3, ["SCH"])) {
            add("", "F"); current++; break;
          }
          if (stringAt(current, 4, ["WICZ", "WITZ"])) { add("TS", "FX"); current += 4; break; }
          current++;
          break;
        case "X":
          if (!(current === last && (stringAt(current - 3, 3, ["IAU", "EAU"]) || stringAt(current - 2, 2, ["AU", "OU"])))) add("KS");
          current += padded[current + 1] === "X" ? 2 : 1;
          break;
        case "Z":
          if (stringAt(current + 1, 2, ["ZO", "ZI", "ZA"]) || (slavo && current > 0 && padded[current - 1] !== "T")) add("S", "TS");
          else add("S");
          current += padded[current + 1] === "Z" ? 2 : 1;
          break;
        default:
          current++;
      }
    }
    primary = primary.slice(0, 4);
    secondary = secondary.slice(0, 4);
    if (secondary === primary) secondary = "";
    return [primary, secondary];
  }

  function phonetic(token) {
    return doubleMetaphone(token)[0];
  }

  function secretOf(opts) {
    if (typeof opts === "string" || opts instanceof Uint8Array) return opts;
    if (opts && (typeof opts.secret === "string" || opts.secret instanceof Uint8Array) && opts.secret.length) return opts.secret;
    throw new Error("secret required");
  }

  function tokens(record, opts) {
    const secret = secretOf(opts);
    const rec = record && record.nameTokens ? record : normalize(record, opts);
    const names = dedupe(rec.nameTokens || []).sort();
    const name = [];
    const phon = [];
    const phonAlt = [];
    for (let i = 0; i < names.length; i++) {
      const keys = doubleMetaphone(names[i]);
      name.push(mac(secret, "name", names[i]));
      phon.push(keys[0] ? mac(secret, "phon", keys[0]) : "");
      phonAlt.push(keys[1] ? mac(secret, "phon", keys[1]) : "");
    }
    const letters = names.map((t) => t[0]).sort().join("");
    const doc = rec.docType && rec.docNumber
      ? mac(secret, "doc", rec.docType + "\0" + (rec.issuer || "") + "\0" + rec.docNumber)
      : "";
    return {
      name: name,
      phon: phon,
      phonAlt: phonAlt,
      nameset: names.length ? mac(secret, "nameset", names.join("\0")) : "",
      initials: letters ? mac(secret, "initials", letters) : "",
      dob: rec.dob ? mac(secret, "dob", rec.dob) : "",
      dobym: rec.dob ? mac(secret, "dobym", rec.dob.slice(0, 7)) : "",
      nat: rec.nationality ? mac(secret, "nat", rec.nationality) : "",
      sex: rec.sex ? mac(secret, "sex", rec.sex) : "",
      doc: doc,
    };
  }

  function maxBipartite(nLeft, nRight, edge) {
    const matchR = new Array(nRight).fill(-1);
    function dfs(u, seen) {
      for (let v = 0; v < nRight; v++) {
        if (!edge(u, v) || seen[v]) continue;
        seen[v] = true;
        if (matchR[v] === -1 || dfs(matchR[v], seen)) {
          matchR[v] = u;
          return true;
        }
      }
      return false;
    }
    let count = 0;
    for (let u = 0; u < nLeft; u++) {
      if (dfs(u, new Array(nRight).fill(false))) count++;
    }
    return count;
  }

  function initialHit(q, c) {
    if (!q) return false;
    if (typeof c === "string") return c === q;
    if (Array.isArray(c)) return c.indexOf(q) !== -1;
    return false;
  }

  function phonEqual(q, c, i, j) {
    const qs = [q.phon && q.phon[i], q.phonAlt && q.phonAlt[i]];
    const cs = [c.phon && c.phon[j], c.phonAlt && c.phonAlt[j]];
    for (let a = 0; a < qs.length; a++) {
      if (!qs[a]) continue;
      for (let b = 0; b < cs.length; b++) if (cs[b] && qs[a] === cs[b]) return true;
    }
    return false;
  }

  function nameScore(q, c) {
    const qName = q.name || [];
    const cName = c.name || [];
    const exactHits = maxBipartite(qName.length, cName.length, (i, j) => qName[i] === cName[j]);
    const hits = maxBipartite(qName.length, cName.length, (i, j) => {
      if (qName[i] && qName[i] === cName[j]) return true;
      return phonEqual(q, c, i, j);
    });
    const initialsHit = initialHit(q.initials, c.initials);
    const short = qName.length <= 2 && cName.length <= 2;
    const weak = hits >= 2 || (hits === 1 && initialsHit && short);
    return { hits: hits, exactHits: exactHits, initialsHit: initialsHit, weak: weak };
  }

  function scoreOne(q, c) {
    const id = c.personId || null;
    const docs = Array.isArray(c.docs) ? c.docs : (c.doc ? [c.doc] : []);
    if (q.doc && docs.indexOf(q.doc) !== -1) {
      return { match: "same", personId: id, score: 100, reasons: ["doc"] };
    }
    if (!q.dob || !c.dob || q.dob !== c.dob) {
      return { match: "none", personId: null, score: 0, reasons: ["dob-mismatch"] };
    }
    const qSex = q.sex || "";
    const cSex = c.sex || "";
    if (qSex && cSex && qSex !== cSex) {
      return { match: "none", personId: null, score: 0, reasons: ["sex-conflict"] };
    }
    const ns = nameScore(q, c);
    if (!ns.weak) return { match: "none", personId: null, score: 0, reasons: ["name-weak"] };
    const reasons = ["dob"];
    reasons.push(qSex && cSex ? "sex" : "sex-missing");
    reasons.push("name");
    if (ns.hits > ns.exactHits) reasons.push("phon");
    if (ns.initialsHit && ns.exactHits < 2) reasons.push("initials");
    const natEqual = !!(q.nat && c.nat && q.nat === c.nat);
    const natDiffer = !!(q.nat && c.nat && q.nat !== c.nat);
    reasons.push(natEqual ? "nat" : (natDiffer ? "nat-differ" : "nat-missing"));
    const strict = ns.exactHits >= 2 && qSex && cSex && qSex === cSex && natEqual;
    if (strict) {
      return { match: "same", personId: id, score: Math.min(99, 70 + ns.exactHits * 5), reasons: reasons };
    }
    return { match: "possible", personId: id, score: Math.min(69, 40 + ns.hits * 5), reasons: reasons };
  }

  function match(queryTokens, candidates) {
    let best = { match: "none", personId: null, score: 0, reasons: [] };
    const list = candidates || [];
    for (let i = 0; i < list.length; i++) {
      const r = scoreOne(queryTokens, list[i]);
      if (r.match === "none") continue;
      const better = r.match === "same" && best.match !== "same" || r.match === best.match && r.score > best.score;
      if (best.match === "none" || better) best = r;
    }
    return { match: best.match, personId: best.personId, score: best.score, reasons: best.reasons.slice() };
  }

  function memoryStore() {
    return { persons: Object.create(null), index: Object.create(null), pubs: Object.create(null), review: [] };
  }

  function needStore(opts) {
    const store = opts && opts.store;
    if (!store || !store.persons || !store.index || !store.pubs || !store.review) throw new Error("bad store");
    return store;
  }

  function addIndex(store, hmac, personId) {
    if (!hmac) return;
    let list = store.index[hmac];
    if (!list) store.index[hmac] = list = [];
    if (list.indexOf(personId) < 0) list.push(personId);
  }

  function indexBits(store, personId, tok) {
    const alt = tok.phonAlt || [];
    for (let i = 0; i < tok.name.length; i++) addIndex(store, tok.name[i], personId);
    for (let i = 0; i < tok.phon.length; i++) addIndex(store, tok.phon[i], personId);
    for (let i = 0; i < alt.length; i++) addIndex(store, alt[i], personId);
    addIndex(store, tok.dob, personId);
    addIndex(store, tok.doc, personId);
  }

  function clock(opts) {
    if (opts && opts.now != null) {
      const n = opts.now instanceof Date ? opts.now.getTime() : Number(opts.now);
      if (Number.isNaN(n)) throw new Error("bad time");
      return n;
    }
    return Date.now();
  }

  function timeOf(v) {
    if (v == null || v === "") return null;
    if (v instanceof Date) return v.getTime();
    const n = Number(v);
    if (Number.isNaN(n)) throw new Error("bad time");
    return n;
  }

  function settleStatus(person) {
    if (!person.status) person.status = "active";
    return person.status;
  }

  function resolveId(store, idOrPub) {
    const id = store.persons[idOrPub] ? idOrPub : store.pubs[idOrPub];
    if (!id || !store.persons[id]) throw new Error("unknown person");
    return id;
  }

  function mintId(store) {
    for (let i = 0; i < 5; i++) {
      const id = "EUSP-" + base32(randomBytes(16));
      if (!store.persons[id]) return id;
    }
    throw new Error("personId collision");
  }

  function freshPerson(personId, tok) {
    return {
      personId: personId,
      name: tok.name.slice(),
      phon: tok.phon.slice(),
      phonAlt: (tok.phonAlt || []).slice(),
      namesets: tok.nameset ? [tok.nameset] : [],
      initials: tok.initials ? [tok.initials] : [],
      dob: tok.dob || "",
      dobym: tok.dobym || "",
      nat: tok.nat || "",
      sex: tok.sex || "",
      docs: tok.doc ? [tok.doc] : [],
      account: null,
      status: "active",
      reason: null,
      ts: null,
      until: null,
    };
  }

  function absorbDoc(store, person, tok) {
    if (tok.doc && person.docs.indexOf(tok.doc) < 0) {
      person.docs.push(tok.doc);
      addIndex(store, tok.doc, person.personId);
    }
  }

  function absorbDemo(store, person, tok) {
    const id = person.personId;
    if (!person.phonAlt) person.phonAlt = [];
    for (let i = 0; i < tok.name.length; i++) {
      if (person.name.indexOf(tok.name[i]) !== -1) continue;
      person.name.push(tok.name[i]);
      person.phon.push(tok.phon[i] || "");
      person.phonAlt.push((tok.phonAlt && tok.phonAlt[i]) || "");
      addIndex(store, tok.name[i], id);
      addIndex(store, tok.phon[i], id);
      addIndex(store, tok.phonAlt && tok.phonAlt[i], id);
    }
    if (tok.nameset && person.namesets.indexOf(tok.nameset) < 0) person.namesets.push(tok.nameset);
    if (tok.initials && person.initials.indexOf(tok.initials) < 0) person.initials.push(tok.initials);
    if (tok.dob && !person.dob) {
      person.dob = tok.dob;
      person.dobym = tok.dobym || "";
      addIndex(store, tok.dob, id);
    }
    if (tok.nat && !person.nat) person.nat = tok.nat;
    if (tok.sex && !person.sex) person.sex = tok.sex;
    absorbDoc(store, person, tok);
  }

  function enroll(record, opts) {
    const secret = secretOf(opts);
    const store = needStore(opts);
    const normOpts = opts || {};
    const rec = normalize(record, normOpts);
    const tok = tokens(rec, secret);
    const result = match(tok, candidatesFor(store, tok));
    if (result.match === "same" && result.personId && store.persons[result.personId]) {
      const person = store.persons[result.personId];
      const st = settleStatus(person, clock(normOpts));
      if (result.reasons[0] === "doc" && !nameScore(tok, person).weak) absorbDoc(store, person, tok);
      else absorbDemo(store, person, tok);
      return {
        personId: person.personId,
        isNew: false,
        linkedDoc: tok.doc || null,
        match: "same",
        status: st,
        score: result.score,
        reasons: result.reasons.slice(),
      };
    }
    const personId = mintId(store);
    const person = freshPerson(personId, tok);
    store.persons[personId] = person;
    indexBits(store, personId, tok);
    if (result.match === "possible" && result.personId) {
      store.review.push({
        personId: personId,
        otherId: result.personId,
        score: result.score,
        reasons: result.reasons.slice(),
      });
    }
    return {
      personId: personId,
      isNew: true,
      linkedDoc: tok.doc || null,
      match: result.match,
      status: "active",
      score: result.score,
      reasons: result.reasons.slice(),
    };
  }

  function candidatesFor(store, tok) {
    const ids = Object.create(null);
    const keys = tok.name.concat(tok.phon, tok.phonAlt || []);
    if (tok.dob) keys.push(tok.dob);
    if (tok.doc) keys.push(tok.doc);
    for (let i = 0; i < keys.length; i++) {
      const list = store.index[keys[i]];
      if (!list) continue;
      for (let j = 0; j < list.length; j++) ids[list[j]] = 1;
    }
    const out = [];
    for (const id in ids) {
      const p = store.persons[id];
      if (p) out.push(p);
    }
    return out;
  }

  function bindAccount(personId, pub, opts) {
    const store = needStore(opts);
    if (!personId || pub == null || pub === "") throw new Error("bind required");
    const person = store.persons[personId];
    if (!person) throw new Error("unknown person");
    const st = settleStatus(person, clock(opts));
    if (st !== "active") throw new Error(st);
    const owner = store.pubs[pub];
    if (owner && owner !== personId) throw new Error("account bound");
    const prev = person.account || null;
    if (prev === pub) return { replaced: null };
    if (prev) delete store.pubs[prev];
    person.account = pub;
    store.pubs[pub] = personId;
    return { replaced: prev };
  }

  function lookupByPub(pub, opts) {
    const store = needStore(opts);
    const id = store.pubs[pub];
    if (!id) return null;
    const person = store.persons[id];
    if (!person || person.account !== pub) return null;
    if (settleStatus(person, clock(opts)) !== "active") return null;
    return id;
  }

  function unbind(idOrPub, opts) {
    const store = needStore(opts);
    const id = resolveId(store, idOrPub);
    const person = store.persons[id];
    const prev = person.account || null;
    if (prev) delete store.pubs[prev];
    person.account = null;
    return { personId: id, unbound: prev, status: settleStatus(person, clock(opts)) };
  }

  function revoke(idOrPub, opts) {
    const store = needStore(opts);
    const id = resolveId(store, idOrPub);
    const person = store.persons[id];
    if (person.account) delete store.pubs[person.account];
    person.account = null;
    person.status = "revoked";
    person.reason = String((opts && opts.reason) || "").slice(0, 80);
    person.ts = clock(opts);
    person.until = opts && opts.until != null ? timeOf(opts.until) : null;
    return { personId: id, status: "revoked" };
  }

  function status(personId, opts) {
    const store = needStore(opts);
    const person = store.persons[personId];
    if (!person) throw new Error("unknown person");
    const st = settleStatus(person, clock(opts));
    return { status: st, reason: person.reason || null, ts: person.ts || null, until: person.until == null ? null : person.until };
  }

  return {
    parseMrz: parseMrz,
    normalizeName: normalizeName,
    normalize: normalize,
    tokens: tokens,
    match: match,
    enroll: enroll,
    bindAccount: bindAccount,
    unbind: unbind,
    lookupByPub: lookupByPub,
    revoke: revoke,
    status: status,
    memoryStore: memoryStore,
    checkDigit: checkDigit,
    phonetic: phonetic,
    hmacHex: hmacHex,
  };
});
