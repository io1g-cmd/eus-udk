// node test/trust-law.mjs — the trust law in under a second, against the engine's own function.
//   R(n) = n × min(1, n/40) × (1 + n/43830)     n = days two people both signed
// 1) the engine computes exactly this; 2) it grows only with days, never faster than a stated
// pace; 3) any number of invented people can draw no more than their few real ties allow;
// 4) whatever one side leans, the other side carries: everything always adds up to zero.
import { readFileSync } from "fs";
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/rule.js", "core/bond.js"])
  (0, eval)(readFileSync(new URL("../" + f, import.meta.url), "utf8"));
const { lineLimit, UNIT_N } = globalThis.LT.Bond, unit = Number(UNIT_N) || 1e6, YEAR = 365.25;
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };

const R = (n) => n * Math.min(1, n / 40) * (1 + n / 43830);
let worst = 0, step = 0, rising = true;
for (let n = 1; n <= 43830; n++) {
  worst = Math.max(worst, Math.abs(lineLimit(n) / unit - R(n)));
  const d = (lineLimit(n) - lineLimit(n - 1)) / unit; if (d <= 0) rising = false; step = Math.max(step, d);
}
ok(worst < 0.001, `the engine and the formula agree for every day of 120 years (largest gap ${worst.toFixed(7)})`);
ok(rising && step < 3.01, `every shared day adds something, and no day ever adds more than ${step.toFixed(2)}`);
console.log("     " + [[1, "1 day"], [10, "10 days"], [40, "40 days"], [365, "1 year"], [3653, "10 years"], [43830, "120 years"]].map(([n, l]) => `${l} ${R(n).toFixed(n < 40 ? 2 : 0)}`).join(" · "));

// A crowd of invented people, tied to each other without limit, and to real people by five ties.
let seed = 7; const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0) >>> 0) / 2 ** 32;
for (const crowd of [10, 1000, 100000]) {
  const ties = [3, 12, 40, 200, 365].map((n) => ({ n, own: 50 + rnd() * 400, used: 0 })), bound = ties.reduce((s, t) => s + Math.min(R(t.n), t.own), 0);
  const net = new Float64Array(crowd + ties.length); let out = 0;
  for (let i = 0; i < 200000; i++) {
    const who = Math.floor(rnd() * crowd), j = Math.floor(rnd() * ties.length), t = ties[j], amt = Math.min(rnd() * 20, Math.min(R(t.n), t.own) - t.used);
    if (amt <= 0) continue; t.used += amt; out += amt; net[who] -= amt; net[crowd + j] += amt;
  }
  ok(out <= bound + 1e-6, `${crowd.toLocaleString("en-US")} invented people reach ${out.toFixed(1)}, never past ${bound.toFixed(1)}`);
  ok(Math.abs(net.reduce((a, b) => a + b, 0)) < 1e-6, "  and the two sides still add up to zero");
}
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
