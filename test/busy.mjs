// How much slower this machine is right now than it can be: short bursts of the same work, the slow ones against the best.
// Speed limits in tests are multiplied by it (never below 1, never above 4), so a busy machine is not taken for slow code
// and slow code is still caught. Not a suite.
export function busy() {
  const t = [];
  for (let i = 0; i < 60; i++) { const a = performance.now(); let o = {}; for (let j = 0; j < 900; j++) o["k" + (j % 97)] = JSON.stringify({ j, s: "x".repeat(j % 40) }).length + (o["k" + (j % 89)] || 0); t.push(performance.now() - a); }
  t.splice(0, 15); t.sort((a, b) => a - b); return Math.min(4, Math.max(1, t[Math.floor(t.length * 0.9)] / Math.max(1e-6, t[1])));
}
