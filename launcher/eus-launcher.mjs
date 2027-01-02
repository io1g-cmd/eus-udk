#!/usr/bin/env node
// EUS Thin Launcher — pulls latest EUS from GitHub as seed ABI, auto-updates, and starts EUS.
// Zero dependencies (Node.js 18+ built-ins only). Works on Windows, macOS, and Linux.
import { spawn, spawnSync } from "child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "fs";
import https from "https";
import { homedir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const REPO = process.env.EUS_REPO || "io1g-cmd/eus-udk";
const BRANCH = process.env.EUS_BRANCH || "main";
const CHECK_ONLY = process.argv.includes("--check");
const DESKTOP = process.argv.includes("--desktop");
const NO_OPEN = process.argv.includes("--no-open");

const BASE_DIR = process.env.EUS_HOME || (
  process.platform === "win32"
    ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "EUS")
    : join(homedir(), ".eus")
);
const APP_DIR = join(BASE_DIR, "app");
const STAGE_DIR = join(BASE_DIR, "app.next");
const TMP_TGZ = join(BASE_DIR, "release.tar.gz");
const META_PATH = join(BASE_DIR, "meta.json");

mkdirSync(BASE_DIR, { recursive: true });

function readMeta() {
  try { return JSON.parse(readFileSync(META_PATH, "utf8")) || {}; } catch { return {}; }
}
function writeMeta(m) {
  try { writeFileSync(META_PATH, JSON.stringify(m, null, 2)); } catch {}
}
function readAbi(dir) {
  try {
    const src = readFileSync(join(dir, "sys", "paths.js"), "utf8");
    const m = /BOOT_ABI\s*=\s*(\d+)/.exec(src);
    return m ? Number(m[1]) : 0;
  } catch { return 0; }
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "User-Agent": "eus-launcher/1", Accept: "application/vnd.github+json" },
      timeout: 12000,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return getJson(res.headers.location).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { buf += c; });
      res.on("end", () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "User-Agent": "eus-launcher/1" },
      timeout: 60000,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return downloadFile(res.headers.location, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      const out = createWriteStream(dest);
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve()));
      out.on("error", reject);
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

async function syncFromGitHub() {
  const meta = readMeta();
  const hasApp = existsSync(join(APP_DIR, "index.html"));
  let remoteSha = "";
  try {
    const commit = await getJson(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`);
    remoteSha = String(commit && commit.sha || "");
  } catch (e) {
    if (hasApp) {
      console.log(`[EUS] Offline or GitHub unreachable (${e.message}); starting local ABI ${meta.abi || readAbi(APP_DIR)}.`);
      return { updated: false, abi: meta.abi || readAbi(APP_DIR), offline: true };
    }
    throw new Error("Could not reach GitHub on first run: " + e.message);
  }

  if (hasApp && remoteSha && remoteSha === meta.sha) {
    return { updated: false, abi: meta.abi || readAbi(APP_DIR), sha: remoteSha };
  }

  console.log(`[EUS] Downloading latest EUS (${REPO}@${remoteSha.slice(0, 8) || BRANCH})...`);
  rmSync(STAGE_DIR, { recursive: true, force: true });
  rmSync(TMP_TGZ, { force: true });
  mkdirSync(STAGE_DIR, { recursive: true });

  const tarUrl = `https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}`;
  await downloadFile(tarUrl, TMP_TGZ);

  const tarRes = spawnSync("tar", ["-xzf", "release.tar.gz", "-C", "app.next", "--strip-components=1"], { cwd: BASE_DIR, stdio: "inherit" });
  rmSync(TMP_TGZ, { force: true });
  if (tarRes.status !== 0 || !existsSync(join(STAGE_DIR, "index.html"))) {
    rmSync(STAGE_DIR, { recursive: true, force: true });
    if (hasApp) {
      console.log("[EUS] Extract failed; keeping existing local copy.");
      return { updated: false, abi: meta.abi || readAbi(APP_DIR) };
    }
    throw new Error("Failed to extract EUS archive");
  }

  const newAbi = readAbi(STAGE_DIR);
  const prevDir = join(BASE_DIR, "app.prev");
  rmSync(prevDir, { recursive: true, force: true });
  if (existsSync(APP_DIR)) renameSync(APP_DIR, prevDir);
  renameSync(STAGE_DIR, APP_DIR);
  rmSync(prevDir, { recursive: true, force: true });

  writeMeta({ repo: REPO, branch: BRANCH, sha: remoteSha, abi: newAbi, updatedAt: new Date().toISOString() });
  console.log(`[EUS] Ready: ABI ${newAbi} (${remoteSha.slice(0, 8)}).`);
  return { updated: true, abi: newAbi, sha: remoteSha };
}

async function main() {
  const res = await syncFromGitHub();
  if (CHECK_ONLY) {
    console.log(JSON.stringify(res));
    return;
  }

  // Background auto-update check every 6 hours while running; next reload picks up new ABI.
  const timer = setInterval(() => {
    syncFromGitHub().catch(() => {});
  }, 6 * 3600 * 1000);
  if (timer.unref) timer.unref();

  const script = DESKTOP && existsSync(join(APP_DIR, "scripts", "desktop.mjs"))
    ? join(APP_DIR, "scripts", "desktop.mjs")
    : join(APP_DIR, "scripts", "launch.mjs");

  const args = [script];
  if (NO_OPEN && script.endsWith("launch.mjs")) args.push("--no-open");

  console.log(`[EUS] Starting ${DESKTOP ? "Desktop" : "Local"} runtime (ABI ${res.abi})...`);
  const child = spawn(process.execPath, args, {
    cwd: APP_DIR,
    stdio: "inherit",
    env: Object.assign({}, process.env, { EUS_DATA: join(BASE_DIR, "data") }),
  });
  child.on("exit", (code) => process.exit(code || 0));
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
}

main().catch((err) => {
  console.error("[EUS] Launch failed:", err && err.message ? err.message : err);
  process.exit(1);
});
