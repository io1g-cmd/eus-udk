#!/usr/bin/env node
// Packages lightweight 3-platform thin launchers into dist/launchers/ for GitHub Releases.
import { spawnSync } from "child_process";
import { chmodSync, copyFileSync, mkdirSync, rmSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "launcher");
const out = join(root, "dist", "launchers");
const tmp = join(out, ".stage");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

function pack(name, files, mode) {
  const dir = join(tmp, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const dest = join(dir, f);
    copyFileSync(join(src, f), dest);
    if (f.endsWith(".sh") || f.endsWith(".command") || f.endsWith(".mjs")) {
      try { chmodSync(dest, 0o755); } catch {}
    }
  }
  if (mode === "tgz") {
    const r = spawnSync("tar", ["-czf", name + ".tar.gz", "-C", ".stage", name], { cwd: out, stdio: "inherit" });
    if (r.status !== 0) throw new Error("tar failed for " + name);
  } else {
    const archive = join(out, name + ".zip");
    if (process.platform === "win32") {
      const r = spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${dir}' -DestinationPath '${archive}' -Force`], { stdio: "inherit" });
      if (r.status !== 0) throw new Error("zip failed for " + name);
    } else {
      const r = spawnSync("zip", ["-rq", archive, name], { cwd: tmp, stdio: "inherit" });
      if (r.status !== 0) throw new Error("zip failed for " + name);
    }
  }
}

pack("eus-launcher-windows", ["Start-EUS.cmd", "eus-launcher.mjs"], "zip");
pack("eus-launcher-macos", ["Start-EUS.command", "eus-launcher.mjs"], "zip");
pack("eus-launcher-linux", ["start-eus.sh", "eus-launcher.mjs"], "tgz");
rmSync(tmp, { recursive: true, force: true });
console.log("Built 3-platform thin launchers in", out);
