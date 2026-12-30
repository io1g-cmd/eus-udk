// core/wire.js — the device tier: what this machine can do, kept in localStorage and never
// signed. The other tier is shared policy in signed config parts (net → contact/<me>/config/*,
// desk → profile/<me>/config/*). No key belongs to both; see WIRE_KEYS in sys/paths.js.
(function __lt_core_wire(){
  const PREFIX = "lt-device:";

  // A preset is the base of the device tier, so it must name every tunable this machine
  // owns — a key it omits has no other floor to fall back to. Clocks, station offer and
  // trust laws are deliberately absent: those are shared policy, not hardware.
  // NW.js is a real workstation: same preset path as a fat desktop, no special station API.
  const NAT_CLASSES = ["nat1", "nat2", "nat3", "relay", "unknown"];
  const DEVICE_PRESETS = {
    light: { portThreads: 1, portSendThreads: 1, needParallel: 3, stationStreamMs: 16, gcKeepUnclaimedMs: 3600000,
      prefetchMb: 128, natClass: "unknown", uplinkKbpsEst: 0, sharePublic: false },
    desktop: { portThreads: 2, portSendThreads: "auto", needParallel: 3, stationStreamMs: 16, gcKeepUnclaimedMs: 0,
      prefetchMb: 1024, natClass: "unknown", uplinkKbpsEst: 0, sharePublic: true },
    workstation: { portThreads: 6, portSendThreads: "auto", needParallel: 3, stationStreamMs: 16, gcKeepUnclaimedMs: 0,
      prefetchMb: 8192, natClass: "unknown", uplinkKbpsEst: 0, sharePublic: true },
    // Always on, always plugged in: carries /hub for others as far as its disk allows.
    station: { portThreads: 8, portSendThreads: "auto", needParallel: 6, stationStreamMs: 16, gcKeepUnclaimedMs: 0,
      prefetchMb: 1048576, natClass: "unknown", uplinkKbpsEst: 0, sharePublic: true },
  };

  function isNw() {
    try {
      if (typeof nw !== "undefined" && nw && nw.App) return true;
      const p = typeof process !== "undefined" ? process : null;
      return !!(p && p.versions && (p.versions.nw || p.versions["node-webkit"]));
    } catch { return false; }
  }

  // Per-machine overrides on top of the preset. Kinds are the whole validation: this tier
  // never leaves the device, so there is no signature to lean on if a value is junk.
  const TUNE = {
    portThreads: "int", portSendThreads: "intAuto", needParallel: "int",
    stationStreamMs: "int", gcKeepUnclaimedMs: "int", prefetchMb: "int",
    natClass: "natClass", uplinkKbpsEst: "int", sharePublic: "bool",
  };

  const DEVICES = () => Object.keys(DEVICE_PRESETS);

  function coerce(key, kind, v) {
    if (kind === "bool") return !!v;
    if (kind === "natClass") {
      const d = String(v || "unknown").trim();
      if (!NAT_CLASSES.includes(d)) throw new Error(key + " must be one of " + NAT_CLASSES.join("|"));
      return d;
    }
    if (kind === "intAuto" && (v === "auto" || v == null)) return "auto";
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 0) throw new Error(key + " must be a whole number ≥ 0");
    return n;
  }

  const _mem = new Map();
  function lsGet(k) {
    try {
      if (typeof localStorage !== "undefined") return localStorage.getItem(k);
    } catch {}
    return _mem.has(k) ? _mem.get(k) : null;
  }
  function lsSet(k, v) {
    const s = String(v);
    _mem.set(k, s);
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(k, s);
    } catch {}
  }

  class Wire {
    static key(pubHex) { return PREFIX + String(pubHex || "").slice(0, 32); }

    static has(pubHex) { return lsGet(Wire.key(pubHex)) != null; }

    static assertDevice(device) {
      const d = String(device || "").trim();
      if (!DEVICES().includes(d)) throw new Error("unknown device: " + d);
      return d;
    }

    /** Preset name plus any per-machine overrides. Unknown keys are dropped, not migrated. */
    static load(pubHex) {
      const raw = lsGet(Wire.key(pubHex));
      let o = {};
      if (raw) { try { o = JSON.parse(raw) || {}; } catch { o = {}; } }
      if (!o || typeof o !== "object" || Array.isArray(o)) o = {};
      const out = { device: Wire.assertDevice(o.device || (isNw() ? "workstation" : ((window.LT.DEFAULTS && LT.DEFAULTS.device) || "desktop"))) };
      for (const [k, kind] of Object.entries(TUNE)) {
        if (o[k] === undefined) continue;
        try { out[k] = coerce(k, kind, o[k]); } catch { /* a junk local value falls back to the preset */ }
      }
      return out;
    }

    /**
     * Merge a patch of WIRE_KEYS. Throws on a bad value rather than storing it.
     * Naming a different preset declares what this machine now is, so it drops the old
     * overrides — otherwise a workstation's thread count would quietly outlive the move
     * to a phone, which is the whole thing this tier exists to prevent. Tune keys in the
     * same patch still win, so { device, portThreads } means "light, but two threads".
     */
    static save(pubHex, patch) {
      const p = patch;
      if (!p || typeof p !== "object") throw new Error("Wire.save needs an object");
      let cur = Wire.load(pubHex);
      if (p.device !== undefined) {
        const next = Wire.assertDevice(p.device);
        if (next !== cur.device) cur = { device: next };
      }
      for (const [k, kind] of Object.entries(TUNE)) {
        if (p[k] !== undefined) cur[k] = coerce(k, kind, p[k]);
      }
      lsSet(Wire.key(pubHex), JSON.stringify(cur));
      return cur;
    }
  }

  window.LT = Object.assign(window.LT || {}, { Wire, DEVICE_PRESETS, DEVICE_TUNE: TUNE, NAT_CLASSES, isNw });
  if (window.LT && LT.registerSource) LT.registerSource("core/wire.js", __lt_core_wire);
})();
