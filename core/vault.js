// core/vault.js — one PIN wrap per pub suffix (AES-GCM + PBKDF2). Prove = decrypt must match live seed.
(function __lt_core_vault(){
  const { U } = window.LT;
  const DB = "lt-vault", STORE = "v";
  const PIN_MIN = 4;
  const ACTIVE = "active";
  const slot = (sfx) => "v:" + sfx;

  function idb() {
    return new Promise((res, rej) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async function get(db, k) {
    return new Promise((res, rej) => {
      const r = db.transaction(STORE, "readonly").objectStore(STORE).get(k);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function put(db, k, v) {
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }
  async function del(db, k) {
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).delete(k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }
  async function allKeys(db) {
    return new Promise((res, rej) => {
      const r = db.transaction(STORE, "readonly").objectStore(STORE).getAllKeys();
      r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error);
    });
  }

  function assertPin(pin) {
    const s = String(pin == null ? "" : pin);
    if (s.length < PIN_MIN) throw new Error("PIN min " + PIN_MIN);
    return s;
  }
  function asU8(v) {
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    throw new Error("vault corrupt");
  }

  function gateCheck(st) {
    if (!st) return;
    if (U.now() < (Number(st.until) || 0)) throw new Error("try later");
  }
  function gateFail(st) {
    if (!st) return;
    const n = (Number(st.fails) || 0) + 1;
    st.fails = n;
    if (n >= 5) st.until = U.now() + Math.min(300000, 15000 * (n - 4));
  }
  function gateOk(st) {
    if (!st) return;
    st.fails = 0;
    st.until = 0;
  }

  function sameBytes(a, b) {
    a = asU8(a); b = asU8(b);
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }

  async function deriveKey(pin, salt) {
    const base = await crypto.subtle.importKey("raw", U.utf8(pin), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: asU8(salt), iterations: 200000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  }

  async function wrap(identity, pin) {
    pin = assertPin(pin);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(pin, salt);
    const plain = U.utf8(JSON.stringify({ seed: U.hex(identity.seed), traceid: identity.traceid, pub: identity.pubHex }));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
    return { salt, iv, ct, pub: identity.pubHex, tid: identity.traceid, seen: U.now() };
  }

  async function unwrap(rec, pin) {
    pin = assertPin(pin);
    if (!rec || rec.ct == null || rec.salt == null || rec.iv == null) throw new Error("no vault");
    gateCheck(rec);
    const salt = asU8(rec.salt), iv = asU8(rec.iv), ct = asU8(rec.ct);
    if (salt.length !== 16 || iv.length !== 12 || ct.length < 16) throw new Error("vault corrupt");
    let id;
    try {
      const key = await deriveKey(pin, salt);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
      const j = JSON.parse(U.text(new Uint8Array(plain)));
      if (!j || !j.seed) throw new Error("wrong PIN");
      const kp = await window.LT.ed25519.keypairFromSeed(U.unhex(j.seed));
      id = new window.LT.Identity(kp.seed, kp.pub, rec.tid || j.traceid);
      if (j.pub && j.pub !== id.pubHex) throw new Error("wrong PIN");
    } catch (e) {
      if (id) window.LT.Identity.wipe(id);
      if (String(e.message || e) === "vault corrupt" || String(e.message || e) === "try later") throw e;
      gateFail(rec);
      throw new Error("wrong PIN");
    }
    gateOk(rec);
    return id;
  }

  const devKey = (sfx) => "eus-auto-k:" + sfx;
  const devSecret = (sfx) => { try { return localStorage.getItem(devKey(sfx)) || ""; } catch { return ""; } };
  async function write(identity, pin, device) {
    const rec = await wrap(identity, pin);
    if (device) rec.dev = true;
    const sfx = Vault.suffix(identity);
    const db = await idb();
    await put(db, slot(sfx), rec);
    await put(db, ACTIVE, sfx);
  }

  class Vault {
    static PIN_MIN = PIN_MIN;
    static assertPin = assertPin;
    static wrap = wrap;
    static unwrap = unwrap;
    static bytes = asU8;
    static kek(pin, salt) { return deriveKey(assertPin(pin), salt); }
    static async wrapBytes(pin, data) {
      pin = assertPin(pin);
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const kek = await deriveKey(pin, salt);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, kek, asU8(data)));
      return { salt, iv, ct };
    }
    static async openBytes(wrap, pin) {
      pin = assertPin(pin);
      if (!wrap) throw new Error("wrong PIN");
      gateCheck(wrap);
      try {
        const kek = await deriveKey(pin, asU8(wrap.salt));
        const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: asU8(wrap.iv) }, kek, asU8(wrap.ct)));
        gateOk(wrap);
        return raw;
      } catch (e) {
        if (String(e.message || e) === "try later" || String(e.message || e) === "vault corrupt") throw e;
        gateFail(wrap);
        throw new Error("wrong PIN");
      }
    }
    static suffix(identity) {
      return String((identity && identity.pubHex) || "").slice(0, 16);
    }
    static async has(suffix) {
      const db = await idb();
      if (suffix) return (await get(db, slot(suffix))) !== undefined;
      const keys = await allKeys(db);
      return keys.some((k) => String(k).startsWith("v:"));
    }
    /** A PIN somebody chose. A lock this device made to stay signed in is not one, and never asks for one. */
    static async hasPin(suffix) {
      const rec = suffix ? await get(await idb(), slot(suffix)) : null;
      return !!rec && !rec.dev && !devSecret(suffix);
    }
    static async lock(identity, pin) {
      const sfx = Vault.suffix(identity);
      if (await Vault.hasPin(sfx)) throw new Error("use rekey");
      await write(identity, pin);
      try { localStorage.removeItem(devKey(sfx)); } catch {}
    }
    /** Stay signed in without a PIN: a random secret kept on this device. Returns the secret. */
    static async lockDevice(identity) {
      const sfx = Vault.suffix(identity), secret = U.hex(crypto.getRandomValues(new Uint8Array(24)));
      if (await Vault.hasPin(sfx)) throw new Error("use rekey");
      await write(identity, secret, true);
      try { localStorage.setItem(devKey(sfx), secret); } catch {}
      return secret;
    }
    /** Locks made before they remembered what they are: told apart while the device secret is still here. */
    static async settle() {
      const db = await idb();
      for (const k of await allKeys(db)) {
        if (!String(k).startsWith("v:")) continue;
        const rec = await get(db, k);
        if (rec && !rec.dev && devSecret(String(k).slice(2))) { rec.dev = true; await put(db, k, rec); }
      }
    }
    static async stamp(identity, pin) {
      await Vault.prove(pin, identity);
      await write(identity, pin);
    }
    static async unlock(pin, suffix) {
      const db = await idb();
      const sfx = suffix || (await get(db, ACTIVE));
      const rec = sfx ? await get(db, slot(sfx)) : null;
      if (!rec) throw new Error("no vault");
      if (sfx && rec.pub && Vault.suffix({ pubHex: rec.pub }) !== sfx) throw new Error("vault slot mismatch");
      try {
        const id = await unwrap(rec, pin);
        const got = Vault.suffix(id);
        if (sfx && got !== sfx) {
          window.LT.Identity.wipe(id);
          throw new Error("PIN is for another identity");
        }
        rec.seen = U.now();
        rec.tid = id.traceid;
        rec.pub = id.pubHex;
        await put(db, slot(got), rec);
        await put(db, ACTIVE, got);
        return id;
      } catch (e) {
        if (sfx) await put(db, slot(sfx), rec).catch(() => {});
        throw e;
      }
    }
    static async prove(pin, identity) {
      if (!identity || !identity.pubHex) throw new Error("need identity");
      const sfx = Vault.suffix(identity);
      const db = await idb();
      const rec = await get(db, slot(sfx));
      try {
        const id = await unwrap(rec, pin);
        if (id.pubHex !== identity.pubHex) throw new Error("wrong PIN");
        if (!sameBytes(id.seed, identity.seed)) throw new Error("wrong PIN");
        await put(db, slot(sfx), rec);
        return id;
      } catch (e) {
        if (rec) await put(db, slot(sfx), rec).catch(() => {});
        throw e;
      }
    }
    static async markSeen(suffix) {
      const sfx = String(suffix || "");
      if (!sfx) return false;
      const db = await idb();
      const rec = await get(db, slot(sfx));
      if (!rec) return false;
      rec.seen = U.now();
      await put(db, slot(sfx), rec);
      await put(db, ACTIVE, sfx);
      return true;
    }
    static async rekey(identity, oldPin, newPin) {
      oldPin = assertPin(oldPin);
      newPin = assertPin(newPin);
      if (oldPin === newPin) throw new Error("PIN unchanged");
      await Vault.prove(oldPin, identity);
      await write(identity, newPin);
    }
    static async askPin(msg) {
      const ui = window.LT.ui;
      while (true) {
        const pin = await ui.password(msg || ("PIN (" + PIN_MIN + "+)"));
        if (pin == null) return null;
        if (String(pin).length >= PIN_MIN) return String(pin);
        await ui.ask({ type: "alert", message: "PIN min " + PIN_MIN });
      }
    }
    static async askNewPin() {
      const ui = window.LT.ui;
      const pair = await ui.ask({ type: "pinset", message: "New PIN" });
      if (!pair || !pair.neu) return null;
      return String(pair.neu);
    }
    static async askUnlock(msg, opts) {
      opts = opts || {};
      return window.LT.ui.ask({
        type: "unlock",
        message: msg || (opts.mode === "key" ? "Key" : "PIN"),
        mode: opts.mode || "both",
        tid: opts.tid || "",
        needTid: !!opts.needTid,
      });
    }
    static async proveAnswers(identity, answers) {
      const id = await window.LT.deriveFor(answers, identity.traceid, (x) => x.pubHex === identity.pubHex && sameBytes(x.seed, identity.seed));
      window.LT.Identity.wipe(id);
      if (!id) throw new Error("answers are a different identity");
    }
    static async openInteractive(suffix, opts) {
      opts = opts || {};
      const has = await Vault.hasPin(suffix);
      let v = null;
      if (opts.answers && opts.answers.some((s) => String(s || "").trim())) {
        v = { answers: opts.answers, tid: opts.tid };
      } else {
        v = await Vault.askUnlock(opts.pinMsg || (has ? "PIN" : "Key"), {
          mode: has ? "both" : "key",
          tid: opts.tid || "",
          needTid: !opts.tid,
        });
        if (v == null) return null;
      }
      if (v.pin) return Vault.unlock(v.pin, suffix);
      const answers = v.answers;
      if (!answers || answers.some((s) => !String(s || "").trim())) throw new Error("need answers");
      const tid = String(v.tid || opts.tid || "").trim();
      if (!tid) throw new Error("need traceid");
      const id = await window.LT.deriveFor(answers, tid, (x) => Vault.suffix(x) === suffix, opts.onStep);
      if (!id) {
        throw new Error("answers are a different identity");
      }
      return id;
    }
    static async proveInteractive(identity) {
      const sfx = Vault.suffix(identity);
      if (!(await Vault.hasPin(sfx))) return { pin: null };
      const v = await Vault.askUnlock("PIN", { mode: "both", tid: identity.traceid });
      if (v == null) return null;
      if (v.pin) {
        await Vault.prove(v.pin, identity);
        return { pin: v.pin };
      }
      if (!v.answers) return null;
      await Vault.proveAnswers(identity, v.answers);
      return { pin: null };
    }
    static async rekeyInteractive(identity) {
      const ui = window.LT.ui;
      if (!(await Vault.hasPin(Vault.suffix(identity)))) {
        const pin = await Vault.askNewPin();
        if (!pin) return false;
        await Vault.lock(identity, pin);
        return true;
      }
      const pair = await ui.ask({ type: "pinchange", message: "Change PIN" });
      if (!pair || !pair.neu) return false;
      if (pair.answers) {
        await Vault.proveAnswers(identity, pair.answers);
        await write(identity, pair.neu);
        return true;
      }
      if (!pair.old) return false;
      await Vault.rekey(identity, pair.old, pair.neu);
      return true;
    }
    static async clear(suffix) {
      const db = await idb();
      if (suffix) {
        await del(db, slot(suffix));
        const act = await get(db, ACTIVE);
        if (act === suffix) await del(db, ACTIVE);
        return;
      }
      for (const k of await allKeys(db)) await del(db, k);
    }
    static async list() {
      const db = await idb();
      const out = [];
      const keys = await allKeys(db);
      const act = await get(db, ACTIVE);
      for (const k of keys) {
        if (!String(k).startsWith("v:")) continue;
        const rec = await get(db, k);
        if (!rec) continue;
        const sfx = String(k).slice(2);
        out.push({ suffix: sfx, pub: rec.pub || "", tid: rec.tid || "", seen: rec.seen || 0, active: act === sfx, vault: !rec.dev && !devSecret(sfx), device: !!rec.dev });
      }
      return out;
    }
  }

  window.LT = Object.assign(window.LT, { Vault });
  if (window.LT && LT.registerSource) LT.registerSource("core/vault.js", __lt_core_vault);
})();
