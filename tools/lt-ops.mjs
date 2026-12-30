#!/usr/bin/env node
// tools/lt-ops.mjs — CLI → ops-bridge (:3794) → hub/ops in the browser entity
import { argv, exit } from "node:process";

const BRIDGE = process.env.OPS_BRIDGE || "http://127.0.0.1:3794";

async function rpc(method, params, agent) {
  const r = await fetch(BRIDGE + "/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params, agent }),
  });
  const j = await r.json();
  if (!r.ok || j.ok === false) throw new Error(j.error || r.statusText);
  return j;
}

function usage() {
  console.log(`lt-ops → ops-bridge :3794 (not EUSS :3793)
Copy:
  node tools/lt-ops.mjs agents
  node tools/lt-ops.mjs whoami
  node tools/lt-ops.mjs help
In-page ops: type whoami · menus never block the box
  node tools/lt-ops.mjs myProfile
  node tools/lt-ops.mjs need "{\\"path\\":[\\"contact\\",\\"a.bin\\"]}"
  node tools/lt-ops.mjs ops.status
In-page: lt.call("ops.status") · lt.svc()`);
}

const args = argv.slice(2);
if (!args.length || args[0] === "-h") { usage(); exit(0); }

let agent;
const cleaned = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--agent") { agent = args[++i]; continue; }
  cleaned.push(args[i]);
}

const method = cleaned[0];
if (method === "agents" || method === "health") {
  const path = method === "agents" ? "/agents" : "/health";
  console.log(JSON.stringify(await (await fetch(BRIDGE + path)).json(), null, 2));
  exit(0);
}

let params = {};
if (cleaned[1]) {
  try { params = JSON.parse(cleaned[1]); }
  catch {
    if (method === "need" || method === "clearNeed" || method === "benchPull") params = cleaned[1];
    else if (method === "putRand") params = { path: cleaned[1], bytes: +(cleaned[2] || 262144) };
    else if (method === "denyDirect" || method === "allowDirect") params = cleaned.slice(1);
    else params = cleaned.slice(1);
  }
}

try {
  const out = await rpc(method, params, agent);
  console.log(JSON.stringify(out.result !== undefined ? out.result : out, null, 2));
} catch (e) {
  console.error(String(e.message || e));
  exit(1);
}
