// npm run desktop — EUS in its own window with real sockets, on Windows, macOS and Linux.
// A web page alone reaches others only through what a browser allows. This window hands the page
// `EUSNative` (foundation/native-host.js): direct TCP and UDP between devices, the same contract the
// iOS app fills. Everything above that — identity, bonds, sync — is the same signed code.
//   --headless      no window (a node that only carries)      --port <n>   devtools on 127.0.0.1:<n>
import { spawn, spawnSync } from "child_process";
import { existsSync, mkdirSync, readdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), host = join(root, "foundation", "host"), win = process.platform === "win32", args = process.argv.slice(2);
const bin = () => { const d = join(host, "node_modules", "nw"), l = existsSync(d) ? readdirSync(d).filter((x) => /^nwjs/.test(x) && !/\.(zip|gz)$/.test(x)) : []; for (const x of l) for (const f of ["nw.exe", "nwjs.app/Contents/MacOS/nwjs", "nw"]) if (existsSync(join(d, x, f))) return join(d, x, f); return null; };
if (!bin()) {
  console.log("Getting the window (NW.js, about 150 MB, once)…");
  const r = spawnSync(win ? "npm.cmd" : "npm", ["install", "--no-fund", "--no-audit"], { cwd: host, stdio: "inherit", shell: win });
  if (!bin()) { const p = join(host, "node_modules", "nw", "src", "postinstall.js"); if (existsSync(p)) spawnSync(process.execPath, [p], { cwd: join(host, "node_modules", "nw"), stdio: "inherit" }); }
  if (r.status || !bin()) { console.error("NW.js could not be installed in " + host); process.exit(1); }
}
const data = process.env.EUS_DATA || join(root, "foundation", "data", "desktop"); mkdirSync(data, { recursive: true });
const at = args.indexOf("--port"), flags = ["--user-data-dir=" + data]; if (args.includes("--headless")) flags.push("--headless=new", "--disable-gpu"); if (at >= 0) flags.push("--remote-debugging-port=" + args[at + 1], "--remote-debugging-address=127.0.0.1", "--remote-allow-origins=*");
const p = spawn(bin(), [host, ...flags], { cwd: host, stdio: "inherit", env: Object.assign({}, process.env, { EUS_HOST_DIR: host, EUS_DATA: data }) });
p.on("exit", (c) => process.exit(c || 0)); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => p.kill());
