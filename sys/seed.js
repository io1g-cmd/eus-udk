// sys/seed.js — runtime source registry (no maintained bootpack file).
// Local <script src> modules call registerSource / registerApp as they execute. That in-memory
// map is the file:// cold-start stand-in for fetch(). Unlock always prefers signed-tree copies.
(() => {
  const LT = (window.LT = window.LT || {});
  LT.SOURCES = LT.SOURCES || {};

  /** Persist exact text, or a named/anonymous function → IIFE source string. */
  LT.registerSource = (rel, fnOrText) => {
    if (typeof fnOrText === "string") LT.SOURCES[rel] = fnOrText;
    else if (typeof fnOrText === "function") LT.SOURCES[rel] = "(" + fnOrText.toString() + ")();";
  };

  /**
   * Apps are plain functions (kernel, container, LT, target). Only the body text is kept: first
   * boot signs it into the tree, and every later run resolves the signed copy — one cold path.
   */
  LT.registerApp = (name, fn) => {
    if (typeof fn !== "function") throw new TypeError("registerApp needs a function");
    const s = fn.toString();
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a < 0 || b < 0) throw new Error("registerApp: cannot extract function body for " + name);
    LT.SOURCES["hub/" + name + ".js"] = s.slice(a + 1, b);
  };
})();
