// node test/camera-guided.mjs — guided capture beats and expiry, with a fake camera.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
(0, eval)(readFileSync(join(root, "core/camera.js"), "utf8"));

const { runGuided, guidedPlan, plugins } = globalThis.LT.Camera;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

ok(plugins().includes("guided"), "guided plugin is registered");

const script = {
  expires: Date.now() + 60000,
  steps: [
    { k: "face_center", say: "Look", holdMs: 100 },
    { k: "smile", say: "Smile", holdMs: 100 },
  ],
  beats: [{ step: 0, at: 10 }, { step: 0, at: 40 }, { step: 1, at: 20 }],
};
const grabbed = [];
const ran = await runGuided(script, {
  now: () => Date.now(),
  sleep: async () => {},
  grab: async (b) => { grabbed.push(b.k); return new Uint8Array([b.step]); },
});
ok(ran.frames.length === 3 && grabbed.join(",") === "face_center,face_center,smile", "beats become that many frames");
ok(ran.frames.every((f) => f.blob && f.ts > 0 && f.step), "each frame names its step");

const oneEach = guidedPlan({
  expires: Date.now() + 1000,
  steps: [{ k: "doc_front", holdMs: 50 }, { k: "doc_back", holdMs: 50 }],
}, Date.now());
ok(!oneEach.expired && oneEach.beats.length === 2, "no beats means one frame per step");

let grabs = 0;
let code = "";
try {
  await runGuided({
    expires: Date.now() - 5,
    steps: [{ k: "face_center", holdMs: 10 }],
    beats: [{ step: 0, at: 0 }, { step: 0, at: 1 }],
  }, {
    sleep: async () => {},
    grab: async () => { grabs++; return new Uint8Array([1]); },
  });
} catch (e) { code = e.name; }
ok(code === "ExpiredError" && grabs === 0, "expired capture takes no frames");
ok(guidedPlan({ expires: 1, steps: [{ k: "blink", holdMs: 10 }], beats: [0, 1] }, 10).beats.length === 0, "plan is empty after expiry");
const indexed = guidedPlan({
  expires: Date.now() + 1000,
  steps: [{ k: "face_center", holdMs: 2400 }, { k: "smile", holdMs: 2400 }],
  beats: [1, 0],
}, Date.now());
ok(indexed.beats.length === 2 && new Set(indexed.beats.map((b) => b.step)).size === 2, "step indexes stay one frame per step");

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
