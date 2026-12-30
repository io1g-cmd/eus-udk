// core/audit.js — subtractive claim audit (same consensus as path-law: intersect + strictest).
// Pipe baseline: sender ships only self-signed; receiver accepts counterpart-signed.
// audit O = accept what the peer sends on the path, including others' signatures (explore).
// audit R = self + peer + tag roster (everyone → co-trust).
// Either side R → signer must pass that side; both R → intersection. Hooks may only veto.
// DO NOT conflate audit letters with trust.best()/requireOwnIfSolo — those are read-model.
// Reading contact/profile content is by author ({ pub }), not by community best().
(function __lt_core_audit(){
  const AUDITS = new Set(["O", "R"]);
  const DEFAULT_AUDIT = "O";

  function auditRank(a) {
    if (a === "R") return 2;
    if (a === "O") return 1;
    return 0;
  }
  function strictestAudit(a, b) {
    const aa = String(a || "").toUpperCase();
    const bb = String(b || "").toUpperCase();
    const ha = AUDITS.has(aa), hb = AUDITS.has(bb);
    if (!ha && !hb) return null;
    if (!ha) return bb;
    if (!hb) return aa;
    return auditRank(aa) >= auditRank(bb) ? aa : bb;
  }

  const hooks = new Map(); // name → (claim, ctx) => false vetoes; true/void passes

  /** Register a veto hook (anti-virus, child-safe, …). Must not add claims. */
  function register(name, fn) {
    const n = String(name || "").trim();
    if (!n || typeof fn !== "function") throw new Error("audit.register(name, fn)");
    hooks.set(n, fn);
  }
  function unregister(name) { hooks.delete(String(name || "").trim()); }

  /**
   * ctx: { trust, peerPub, dir, scope, audit, job, myAudit, theirAudit, peerRoster }
   * scope from accessAt: { ok, at, tag, mode, audit }
   */
  async function coTrustAllows(trust, peerPub, pub) {
    if (!trust || !peerPub || !pub) return false;
    const peerTags = (await trust.tagsOf(peerPub)).filter((t) => !(window.LT.isEveryone && LT.isEveryone(t)));
    if (!peerTags.length) return false;
    const pubTags = new Set(await trust.tagsOf(pub));
    for (const t of peerTags) {
      if (pubTags.has(t)) return true;
      const members = await trust.tagMembers(t);
      if (members && members.has(pub)) return true;
    }
    return false;
  }

  async function localRosterAllows(claim, ctx) {
    const trust = ctx.trust;
    const peerPub = ctx.peerPub;
    const pub = claim && claim.pub;
    if (!trust || !pub) return { ok: false, reason: "bad-claim" };
    if (pub === trust.id.pubHex) return { ok: true, reason: "self" };
    if (peerPub && pub === peerPub) return { ok: true, reason: "peer" };
    const tag = (ctx.scope && ctx.scope.tag) || (ctx.job && ctx.job.myTag);
    if (!tag) return { ok: false, reason: "no-tag" };
    if (window.LT.isEveryone && LT.isEveryone(tag)) {
      if (await coTrustAllows(trust, peerPub, pub)) return { ok: true, reason: "co-trust" };
      return { ok: false, reason: "roster-stranger" };
    }
    if (await trust.peerInTag(tag, pub)) return { ok: true, reason: "roster", tag };
    return { ok: false, reason: "roster-stranger", tag };
  }

  /** R∩R: both rosters; R∩O: only the R side constrains. Pipe endpoints always both-sides. */
  async function rosterAllows(claim, ctx) {
    const pub = claim && claim.pub;
    const trust = ctx.trust;
    const peerPub = ctx.peerPub;
    const myAudit = String(ctx.myAudit || ctx.audit || "").toUpperCase();
    const theirAudit = String(ctx.theirAudit || "").toUpperCase();
    const myNeeds = myAudit === "R";
    const theirNeeds = theirAudit === "R";
    if (myNeeds) {
      const local = await localRosterAllows(claim, ctx);
      if (!local.ok) return local;
    }
    if (theirNeeds) {
      if (pub === (trust && trust.id.pubHex) || (peerPub && pub === peerPub)) {
        /* pipe endpoints are on both sides */
      } else if (!ctx.peerRoster) {
        return { ok: false, reason: "no-peer-roster" };
      } else if (!ctx.peerRoster.has(pub)) {
        return { ok: false, reason: "peer-roster-stranger" };
      }
    }
    if (!myNeeds && !theirNeeds) return { ok: true, reason: "open" };
    return { ok: true, reason: myNeeds && theirNeeds ? "intersect" : (myNeeds ? "roster" : "peer-roster") };
  }

  async function defaultAllow(claim, ctx) {
    const myAudit = String(ctx.myAudit || "").toUpperCase();
    const theirAudit = String(ctx.theirAudit || "").toUpperCase();
    const audit = String(ctx.audit || (ctx.scope && ctx.scope.audit) || "").toUpperCase();
    if (myAudit === "R" || theirAudit === "R" || audit === "R") return rosterAllows(claim, ctx);
    if (audit === "O") return { ok: true, reason: "open" };
    return { ok: false, reason: "no-audit" };
  }

  /** Subtractive pipeline: default → hooks (any false = drop). */
  async function filterClaim(claim, ctx) {
    if (!ctx || !ctx.scope || !ctx.scope.ok) {
      return { ok: false, reason: (ctx && ctx.scope && ctx.scope.reason) || "scope" };
    }
    const base = await defaultAllow(claim, ctx);
    if (!base.ok) return base;
    for (const [name, fn] of hooks) {
      try {
        const r = await fn(claim, ctx);
        if (r === false || (r && r.ok === false)) {
          return Object.assign({ ok: false, hook: name }, typeof r === "object" ? r : { reason: "hook" });
        }
      } catch (e) {
        return { ok: false, reason: "hook-error", hook: name, detail: String(e.message || e) };
      }
    }
    return { ok: true, reason: base.reason || "ok" };
  }

  window.LT = Object.assign(window.LT || {}, {
    Audit: { AUDITS, DEFAULT_AUDIT, auditRank, strictestAudit, register, unregister, filterClaim, rosterAllows, coTrustAllows },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/audit.js", __lt_core_audit);
})();
