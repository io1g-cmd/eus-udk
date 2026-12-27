#!/usr/bin/env node
/** Run a command with wall-clock watchdog (kill tree on timeout). */
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const [, , label, timeoutSec, ...cmd] = process.argv;
const ms = Math.min(300, +(timeoutSec || 300)) * 1000;
const t0 = Date.now();
const child = spawn(cmd[0], cmd.slice(1), {
  cwd: join(dirname(fileURLToPath(import.meta.url)), ".."),
  shell: true,
  stdio: "inherit",
  env: { ...process.env, FORCE_COLOR: "0" },
});
let killed = false;
const timer = setTimeout(() => {
  killed = true;
  if (process.platform === "win32") spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
  else { child.kill("SIGKILL"); }
}, ms);
child.on("exit", (code, sig) => {
  clearTimeout(timer);
  const wall = ((Date.now() - t0) / 1000).toFixed(1);
  const out = { label, ok: !killed && code === 0, exit: killed ? "TIMEOUT" : code, wallSec: +wall };
  console.log("WATCHDOG", JSON.stringify(out));
  process.exit(killed ? 124 : (code ?? 1));
});
