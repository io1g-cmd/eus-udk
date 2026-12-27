// node test/push-service.mjs — Foundation push service and the client wake path.
import { readFileSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createRequire } from "module";
import { execFileSync } from "child_process";
import http2 from "http2";
import crypto from "crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { createPushService, sha256hex } = createRequire(join(root, "foundation", "package.json"))("./push-svc.js");
const { attachServices } = createRequire(join(root, "foundation", "host", "package.json"))("./svc.js");

globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/media.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const KEYS = {
  APNS_KEY_ID: "TESTKEY123",
  APNS_TEAM_ID: "TEAMID1234",
  APNS_KEY_PEM: pem,
  DEVICECHECK_KEY_ID: "DCKEY12345",
  DEVICECHECK_KEY_PEM: pem,
};

function pubOf(name) {
  return crypto.createHash("sha256").update(name).digest("hex");
}

async function harness(opts) {
  const calls = [];
  let clock = opts.now || 1_700_000_000_000;
  let file = opts.file || "";
  let replies = 0;
  const flag = opts.flag == null ? true : opts.flag;
  const request = opts.request || (async (q) => {
    calls.push(q);
    if (String(q.url).includes("devicecheck")) return { status: opts.dcStatus == null ? 200 : opts.dcStatus, body: "{}", reason: "" };
    return { status: opts.apnsStatus == null ? 200 : opts.apnsStatus, body: opts.apnsBody || "{}", reason: opts.apnsReason || "" };
  });
  const svc = createPushService({
    now: () => clock,
    read: async () => file,
    write: async (t) => { file = t; },
    env: opts.env || (async () => KEYS),
    allowSandboxWithoutDeviceCheck: async () => (typeof flag === "function" ? flag() : flag),
    request,
    send() { replies++; },
  });
  await svc.ready;
  return {
    svc, calls, replies,
    file: () => file,
    setNow(t) { clock = t; },
    now: () => clock,
  };
}

async function reg(h, pub, extra) {
  const frame = Object.assign({
    t: "push.reg", token: "ab".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat",
    salt: "saltsaltsalt", allow: [],
  }, extra || {});
  await h.svc.onFrame(pub, "user@x", frame);
  return frame;
}

async function serviceTests() {
  const src = readFileSync(join(root, "hub", "engine", "port", "foundation", "push.js"), "utf8");
  ok(src.includes('svc.peer.on", "push"') || src.includes("svc.peer.on\", \"push\""), "push program subscribes to the push namespace");
  ok(!src.includes("svc.peer.send"), "push program never sends a reply frame");

  {
    const h = await harness({ flag: false });
    await reg(h, pubOf("prod"), { env: "production", dc: "" });
    ok(h.svc.stats().registrations === 0 && h.calls.length === 0, "production without DeviceCheck is ignored");
    await reg(h, pubOf("prod"), { env: "production", dc: "dG9r" });
    ok(h.calls.some((c) => c.url.startsWith("https://api.devicecheck.apple.com/v1/validate_device_token")), "production validates on the production DeviceCheck host");
    ok(h.svc.stats().registrations === 1, "production with a valid DeviceCheck is stored");
    const jwt = h.calls[0].headers.authorization.replace(/^bearer /, "");
    const [hdr, payload, sig] = jwt.split(".");
    const header = JSON.parse(Buffer.from(hdr, "base64url").toString());
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    ok(header.alg === "ES256" && header.kid === KEYS.DEVICECHECK_KEY_ID && claims.iss === KEYS.APNS_TEAM_ID, "DeviceCheck JWT is ES256");
    ok(crypto.verify("sha256", Buffer.from(hdr + "." + payload), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")), "DeviceCheck JWT signature verifies");
  }
  {
    const h = await harness({ flag: false, dcStatus: 400 });
    await reg(h, pubOf("bad"), { env: "production", dc: "dG9r" });
    ok(h.svc.stats().registrations === 0, "a failed DeviceCheck drops the registration");
  }
  {
    const h = await harness({ flag: true });
    await reg(h, pubOf("sand"), { env: "sandbox" });
    ok(h.svc.stats().registrations === 1 && h.calls.length === 0, "sandbox may skip DeviceCheck when the flag is on");
    ok(h.replies === 0, "a registration sends no reply");
  }
  {
    const h = await harness({ flag: false });
    await reg(h, pubOf("sand2"), { env: "sandbox" });
    ok(h.svc.stats().registrations === 0, "sandbox without DeviceCheck is ignored when the flag is off");
    await reg(h, pubOf("sand2"), { env: "sandbox", dc: "dG9r" });
    ok(h.calls.some((c) => c.url.startsWith("https://api.development.devicecheck.apple.com/")), "sandbox DeviceCheck uses the development host");
    ok(h.svc.stats().registrations === 1, "sandbox with DeviceCheck is stored");
  }
  {
    const h = await harness({ flag: true });
    const token = "cd".repeat(32);
    const a = pubOf("bind-a");
    const b = pubOf("bind-b");
    await reg(h, a, { token });
    await reg(h, b, { token, salt: "othersalt!!" });
    ok(h.svc.stats().registrations === 1, "one token is bound to one pub");
    ok(!h.svc._regs.has(a) && h.svc._regs.has(b), "a new pub replaces the old binding");
    for (let i = 0; i < 6; i++) await reg(h, b, { token: (i + 1).toString(16).padStart(64, "0"), salt: "saltsaltsalt" });
    ok(h.svc._regs.get(b).length === 5, "a pub keeps at most 5 tokens");
  }
  {
    const h = await harness({ flag: true });
    const to = pubOf("to");
    const friend = pubOf("friend");
    const stranger = pubOf("stranger");
    const salt = "saltsaltsalt";
    const allow = [await sha256hex(salt + friend)];
    await reg(h, to, { salt, allow });
    await h.svc.onFrame(stranger, "nope@x", { t: "push.wake", to, kind: "chat" });
    ok(h.calls.length === 0 && h.svc.stats().ignored === 1, "a sender outside the allow list is ignored");
    await h.svc.onFrame(friend, "ada@x", { t: "push.wake", to, kind: "chat" });
    ok(h.calls.length === 1, "an allowed sender is delivered");
    const hit = h.calls[0];
    ok(hit.url === "https://api.sandbox.push.apple.com/3/device/" + "ab".repeat(32), "sandbox token uses the sandbox APNs host");
    ok(hit.headers["apns-topic"] === "pw.worldtalk.chitchat" && hit.headers["apns-push-type"] === "alert" && hit.headers["apns-priority"] === "10", "APNs headers");
    ok(hit.headers["apns-collapse-id"] === friend, "collapse id is the sender");
    const body = JSON.parse(hit.body);
    ok(body.aps.alert.title === "ada@x" && body.aps.alert.body === "New message" && body.aps.category === "wake", "alert names the sender and no message text");
    ok(body.aps["thread-id"] === friend.slice(0, 16) && body.open.cmd === "chat" && body.open.arg === friend && body.open.path.join("/") === "hub/poc/worldtalk", "open routes to the chat");
    ok(String(hit.headers.authorization).startsWith("bearer "), "provider token is attached");
    const again = hit.headers.authorization;
    await h.svc.onFrame(friend, "ada@x", { t: "push.wake", to, kind: "call" });
    ok(h.calls[1].headers.authorization === again, "provider JWT is cached");
    ok(JSON.parse(h.calls[1].body).aps.alert.body === "Incoming call" && JSON.parse(h.calls[1].body).open.cmd === "call", "a call wake says incoming call");
    ok(h.replies === 0, "a wake sends no reply");
  }
  {
    const h = await harness({ flag: true });
    const to = pubOf("cap");
    const from = pubOf("spammer");
    const salt = "saltsaltsalt";
    await reg(h, to, { salt, allow: [await sha256hex(salt + from)] });
    for (let i = 0; i < 9; i++) await h.svc.onFrame(from, "spam@x", { t: "push.wake", to, kind: "chat" });
    ok(h.calls.length === 8 && h.svc.stats().ignored >= 1, "the 9th wake inside 40s is ignored");
    ok(h.svc.stats().bans === 0, "one hot window does not ban");
  }
  {
    const h = await harness({ flag: true });
    const to = pubOf("recip");
    const salt = "saltsaltsalt";
    const senders = [];
    const allow = [];
    for (let i = 0; i < 9; i++) {
      const s = pubOf("r" + i);
      senders.push(s);
      allow.push(await sha256hex(salt + s));
    }
    await reg(h, to, { salt, allow });
    for (const s of senders) await h.svc.onFrame(s, "p@x", { t: "push.wake", to, kind: "chat" });
    ok(h.calls.length === 8, "a recipient accepts at most 8 wakes per 40s");
  }
  {
    const mem = { text: "" };
    let clock = 1_700_000_000_000;
    const calls = [];
    const build = () => createPushService({
      now: () => clock,
      read: async () => mem.text,
      write: async (t) => { mem.text = t; },
      env: async () => KEYS,
      allowSandboxWithoutDeviceCheck: async () => true,
      request: async (q) => { calls.push(q.url); return { status: 200, body: "{}", reason: "" }; },
      send() { throw new Error("reply"); },
    });
    const to = pubOf("ban-to");
    const from = pubOf("ban-from");
    const salt = "saltsaltsalt";
    let svc = build();
    await svc.ready;
    await svc.onFrame(to, "t@x", { t: "push.reg", token: "ee".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat", salt, allow: [await sha256hex(salt + from)] });
    for (let w = 0; w < 3; w++) {
      clock = 1_700_000_000_000 + w * 40000;
      for (let i = 0; i < 9; i++) await svc.onFrame(from, "bad@x", { t: "push.wake", to, kind: "chat" });
    }
    ok(svc.stats().bans === 1, "three hot windows inside 10 min ban the sender");
    ok(svc._bans.get(from) - clock === 7 * 24 * 60 * 60 * 1000, "the silent ban lasts 7 days");
    const sent = calls.length;
    clock += 1000;
    await svc.onFrame(from, "bad@x", { t: "push.wake", to, kind: "chat" });
    ok(calls.length === sent, "a banned sender is ignored");
    svc = build();
    await svc.ready;
    ok(svc.stats().bans === 1, "the ban is still there after a restart");
    await svc.onFrame(from, "bad@x", { t: "push.wake", to, kind: "chat" });
    ok(calls.length === sent, "a restarted service still ignores the banned sender");
  }
  {
    const h = await harness({ flag: true, apnsStatus: 410, apnsReason: "Unregistered" });
    const to = pubOf("gone");
    const from = pubOf("pal");
    const salt = "saltsaltsalt";
    await reg(h, to, { salt, allow: [await sha256hex(salt + from)] });
    await h.svc.onFrame(from, "pal@x", { t: "push.wake", to, kind: "chat" });
    ok(h.svc.stats().registrations === 0, "410 Unregistered drops the token");
    const n = h.calls.length;
    await h.svc.onFrame(from, "pal@x", { t: "push.wake", to, kind: "chat" });
    ok(h.calls.length === n, "a dropped token is not dialed again");
    ok(h.replies === 0, "a drop sends no reply");
  }
  {
    const h = await harness({ flag: true, apnsStatus: 400, apnsReason: "BadDeviceToken" });
    const to = pubOf("badt");
    const from = pubOf("pal2");
    const salt = "saltsaltsalt";
    await reg(h, to, { salt, allow: [await sha256hex(salt + from)] });
    await h.svc.onFrame(from, "pal@x", { t: "push.wake", to, kind: "chat" });
    ok(h.svc.stats().registrations === 0, "BadDeviceToken drops the token");
  }
  {
    const quiet = createPushService({
      now: () => 1_700_000_000_000,
      read: async () => "",
      write: async () => {},
      env: async () => ({}),
      allowSandboxWithoutDeviceCheck: async () => true,
      request: async () => { throw new Error("apns called"); },
    });
    await quiet.ready;
    const to = pubOf("noapns");
    const from = pubOf("noapns-from");
    const salt = "saltsaltsalt";
    await quiet.onFrame(to, "t@x", { t: "push.reg", token: "ff".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat", salt, allow: [await sha256hex(salt + from)] });
    await quiet.onFrame(from, "p@x", { t: "push.wake", to, kind: "chat" });
    ok(quiet.stats().registrations === 1 && quiet.stats().sent === 0, "missing APNS env stores the reg and does not send");
  }
  {
    const h = await harness({ flag: true });
    const to = pubOf("bye");
    await reg(h, to, {});
    await h.svc.onFrame(to, "bye@x", { t: "push.unreg" });
    ok(h.svc.stats().registrations === 0 && h.replies === 0, "push.unreg drops the pub and stays silent");
  }
  await fcmTests();
  await pooledFlood();
}

async function fcmTests() {
  const { privateKey: rsaKey, publicKey: rsaPub } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = {
    type: "service_account",
    project_id: "demo-project",
    private_key_id: "sa-key-1",
    private_key: rsaKey.export({ type: "pkcs8", format: "pem" }),
    client_email: "push@demo-project.iam.gserviceaccount.com",
  };
  const fcmToken = "dK3x:APA91b" + "A".repeat(80);
  const env = async () => Object.assign({}, KEYS, { FCM_PROJECT_ID: "demo-project", FCM_SA_JSON: JSON.stringify(sa) });
  let mode = "ok";
  let oauthN = 0;
  let allowIos = false;
  const h = await harness({
    flag: () => allowIos,
    env,
    request: async (q) => {
      h.calls.push(q);
      if (q.url === "https://oauth2.googleapis.com/token") {
        oauthN++;
        return { status: 200, body: JSON.stringify({ access_token: "ya29.test", expires_in: 3600, token_type: "Bearer" }), reason: "" };
      }
      if (String(q.url).startsWith("https://fcm.googleapis.com/")) {
        if (mode === "unreg") {
          return { status: 404, body: JSON.stringify({ error: { code: 404, message: "Requested entity was not found.", status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), reason: "" };
        }
        if (mode === "bad-token") {
          return { status: 400, body: JSON.stringify({ error: { code: 400, message: "The registration token is not a valid FCM registration token", status: "INVALID_ARGUMENT", details: [{ errorCode: "INVALID_ARGUMENT" }] } }), reason: "" };
        }
        if (mode === "bad-arg") {
          return { status: 400, body: JSON.stringify({ error: { code: 400, message: "Request contains an invalid argument.", status: "INVALID_ARGUMENT", details: [{ errorCode: "INVALID_ARGUMENT" }] } }), reason: "" };
        }
        return { status: 200, body: JSON.stringify({ name: "projects/demo-project/messages/1" }), reason: "" };
      }
      return { status: 200, body: "{}", reason: "" };
    },
  });
  const to = pubOf("fcm-to");
  const from = pubOf("fcm-from");
  const salt = "saltsaltsalt";
  const allow = [await sha256hex(salt + from)];
  await reg(h, to, { platform: "android", token: fcmToken, env: "", topic: "pw.worldtalk.chitchat", salt, allow, dc: "" });
  ok(h.svc.stats().registrations === 1 && h.calls.length === 0, "android registration skips DeviceCheck");
  ok(h.svc._regs.get(to)[0].token === fcmToken && h.svc._regs.get(to)[0].platform === "android", "an FCM token keeps its case and platform");
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  const oauth = h.calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
  const send = h.calls.find((c) => String(c.url).includes("fcm.googleapis.com"));
  ok(!!oauth && !!send, "a wake to an android token uses OAuth then FCM");
  const params = new URLSearchParams(oauth.body);
  const assertion = params.get("assertion");
  const [hdr, payload, sig] = assertion.split(".");
  const header = JSON.parse(Buffer.from(hdr, "base64url").toString());
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  ok(header.alg === "RS256" && header.kid === "sa-key-1", "FCM OAuth JWT is RS256");
  ok(claims.iss === sa.client_email && claims.aud === "https://oauth2.googleapis.com/token" && claims.scope === "https://www.googleapis.com/auth/firebase.messaging", "FCM OAuth claims name the service account");
  ok(crypto.verify("sha256", Buffer.from(hdr + "." + payload), rsaPub, Buffer.from(sig, "base64url")), "FCM OAuth JWT signature verifies");
  ok(send.url === "https://fcm.googleapis.com/v1/projects/demo-project/messages:send", "FCM send URL uses the project id");
  ok(send.headers.authorization === "Bearer ya29.test", "FCM send uses the access token");
  const body = JSON.parse(send.body);
  ok(body.message.token === fcmToken && body.message.notification.title === "ada@x" && body.message.notification.body === "New message", "FCM notification mirrors the APNs alert");
  const open = JSON.parse(body.message.data.open);
  ok(body.message.data.category === "wake" && body.message.data["thread-id"] === from.slice(0, 16) && open.cmd === "chat" && open.arg === from && open.path.join("/") === "hub/poc/worldtalk", "FCM data mirrors the APNs open payload");
  ok(body.message.android.collapse_key === from && body.message.android.notification.channel_id === "wake", "FCM android block carries collapse and channel");
  const before = oauthN;
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "call" });
  ok(oauthN === before, "the FCM access token is cached");
  ok(JSON.parse(h.calls[h.calls.length - 1].body).message.notification.body === "Incoming call", "an android call wake says incoming call");
  const kept = h.svc.stats().registrations;
  mode = "bad-arg";
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.svc.stats().registrations === kept, "INVALID_ARGUMENT that is not a token error keeps the token");
  mode = "unreg";
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.svc.stats().registrations === 0, "UNREGISTERED drops the android token");
  mode = "bad-token";
  await reg(h, to, { platform: "android", token: fcmToken, salt, allow });
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.svc.stats().registrations === 0, "INVALID_ARGUMENT that names the token drops it");
  mode = "ok";
  const n = h.calls.length;
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.calls.length === n, "a dropped FCM token is not dialed again");
  allowIos = true;
  const iosToken = "ab".repeat(32);
  await reg(h, to, { token: iosToken, salt, allow });
  await reg(h, to, { platform: "android", token: fcmToken, salt, allow });
  ok(h.svc._regs.get(to).length === 2, "ios and android tokens are both kept");
  for (let i = 0; i < 6; i++) await reg(h, to, { platform: "android", token: "and" + i + ":" + "B".repeat(40), salt, allow });
  const capped = h.svc._regs.get(to);
  ok(capped.filter((r) => r.platform === "android").length === 5 && capped.some((r) => r.token === iosToken), "the token cap is per platform");
  mode = "unreg";
  const victim = capped.find((r) => r.platform === "android");
  h.svc._regs.set(to, [victim, capped.find((r) => r.token === iosToken)]);
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.svc._regs.get(to).some((r) => r.token === iosToken) && !h.svc._regs.get(to).some((r) => r.token === victim.token), "UNREGISTERED drops only the android token");
  const appleAt = h.calls.length;
  mode = "ok";
  await h.svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(h.calls.slice(appleAt).some((c) => String(c.url).includes("push.apple.com")), "the remaining ios token still uses APNs");

  const quiet = createPushService({
    now: () => 1_700_000_000_000,
    read: async () => "",
    write: async () => {},
    env: async () => ({}),
    allowSandboxWithoutDeviceCheck: async () => true,
    request: async () => { throw new Error("fcm called"); },
  });
  await quiet.ready;
  await quiet.onFrame(to, "t@x", { t: "push.reg", token: fcmToken, platform: "android", topic: "pw.worldtalk.chitchat", salt, allow });
  await quiet.onFrame(from, "p@x", { t: "push.wake", to, kind: "chat" });
  ok(quiet.stats().registrations === 1 && quiet.stats().sent === 0, "missing FCM env stores the reg and does not send");

  const dir = mkdtempSync(join(tmpdir(), "eus-fcm-"));
  const saPath = join(dir, "sa.json");
  writeFileSync(saPath, JSON.stringify({ client_email: "a@b.c", private_key: "peek" }));
  const host = attachServices({
    invoke() { return Promise.resolve({}); },
    on() { return () => {}; },
    shutdown() {},
  }, { dataDir: dir, env: { FCM_PROJECT_ID: "demo-project", FCM_SA_PATH: saPath, PATH: "/bin" } });
  const got = await host.invoke("svc.env", { keys: ["FCM_PROJECT_ID", "FCM_SA_JSON", "PATH"] });
  ok(got.FCM_PROJECT_ID === "demo-project" && got.FCM_SA_JSON === readFileSync(saPath, "utf8") && !("PATH" in got), "svc.env reads FCM_SA_JSON from FCM_SA_PATH and hides PATH");
  host.shutdown();
}

async function pooledFlood() {
  const dir = mkdtempSync(join(tmpdir(), "eus-flood-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", key, "-out", cert, "-days", "1", "-nodes", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  let sessions = 0;
  let hits = 0;
  const statuses = [];
  const server = http2.createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) });
  server.on("session", () => { sessions++; });
  server.on("stream", (stream) => {
    hits++;
    statuses.push(200);
    stream.respond({ ":status": 200 });
    stream.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const host = attachServices({
    invoke() { return Promise.resolve({}); },
    on() { return () => {}; },
    shutdown() {},
  }, { dataDir: dir });
  const svc = createPushService({
    now: () => 1_700_000_000_000,
    read: async () => "",
    write: async () => {},
    env: async () => KEYS,
    allowSandboxWithoutDeviceCheck: async () => true,
    request: async (q) => {
      const u = new URL(q.url);
      u.protocol = "https:";
      u.host = "127.0.0.1:" + port;
      const r = await host.invoke("svc.http2.request", {
        url: u.toString(), method: q.method || "POST", headers: q.headers || {},
        body: Buffer.from(String(q.body || "")).toString("base64"),
      });
      return { status: Number(r && r.status) || 0, body: "", reason: "" };
    },
  });
  await svc.ready;
  const to = pubOf("flood-to");
  const from = pubOf("flood-from");
  const salt = "saltsaltsalt";
  await svc.onFrame(to, "t@x", { t: "push.reg", token: "ee".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat", salt, allow: [await sha256hex(salt + from)] });
  for (let i = 0; i < 20; i++) await svc.onFrame(from, "ada@x", { t: "push.wake", to, kind: "chat" });
  ok(hits === 8 && hits <= 8 && statuses.every((s) => s === 200), "20 wakes in one window send at most 8 APNs requests, all 200");
  ok(sessions === 1, "those requests share one pooled HTTP/2 session");
  ok(svc.stats().ignored >= 12 && svc.stats().sent === 8, "the rest are ignored with no error");
  host.shutdown();
  await new Promise((r) => server.close(r));
  if (prev == null) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
}

async function boot() {
  const id = await LT.deriveIdentity(["push-client", "push-client", "push-client"], "push-client@x");
  const k = await LT.Kernel.boot(id);
  try { k.port.stop(); } catch {}
  try { k.p2p.signal.close(); } catch {}
  try { clearInterval(k._gcTimer); } catch {}
  k._pushAckMs = 40;
  k._pushRosterMs = 60000;
  return k;
}

async function clientTests() {
  const k = await boot();
  const tags = (await k.trust.tagsOf(LT.FOUNDATION.pub)).filter((t) => !LT.isThreadTag(t)).sort();
  ok(tags.join() === "chat,hub", "foundation is seeded as chat and hub provider");
  const chat = k.trust.chatPath(LT.FOUNDATION.tid, LT.FOUNDATION.pub);
  const doc = await k.trust.readPolicyDoc();
  const chatLaw = "E:15:D:O:" + LT.threadTag(LT.FOUNDATION.pub);
  ok((doc[chat.join("\n")] || []).includes(chatLaw), "foundation has the ordinary chat law");
  const theirs = ["profile", LT.FOUNDATION.tid, LT.FOUNDATION.pub, "to", k.id.traceid, k.id.pubHex].join("\n");
  ok((doc[theirs] || []).includes(chatLaw), "foundation has the matching inbound chat law");
  ok(!(doc.hub || []).includes("E:86400:L:O:foundation"), "no foundation hub law");
  ok((doc.hub || []).includes("E:3600:D:O:hub"), "hub provider law on /hub");
  ok(!(LT.TAG_PRESETS || []).some((p) => p.tag === "catalog"), "no catalog tag preset");
  ok(!(LT.TAG_PRESETS || []).some((p) => p.tag === "foundation"), "no foundation tag preset");
  const saved = LT.FOUNDATION;
  const me = await LT.deriveIdentity(["push-self", "push-self", "push-self"], "push-self@x");
  LT.FOUNDATION = { tid: me.traceid, pub: me.pubHex };
  const ks = await LT.Kernel.boot(me);
  try { ks.port.stop(); } catch {}
  try { ks.p2p.signal.close(); } catch {}
  try { clearInterval(ks._gcTimer); } catch {}
  ok((await ks.trust.tagsOf(me.pubHex)).length === 0, "the foundation identity does not seed itself");
  LT.FOUNDATION = saved;

  const friend = pubOf("friend-c");
  const blocked = pubOf("blocked-c");
  const follow = pubOf("follow-c");
  await k.trust.linkPeer("friend@x", friend, "friend");
  await k.trust.linkPeer("blocked@x", blocked, "friend");
  await k.trust.linkPeer("follow@x", follow, "follow");
  k.pushBlock([blocked]);
  const frames = [];
  const foundationPeer = { authed: true, pub: LT.FOUNDATION.pub, send(h) { frames.push(h); return true; } };
  let friendPeer = { authed: true, pub: friend, send() { return true; } };
  k.reach = async (pub) => {
    const p = String(pub || "").toLowerCase();
    if (p === LT.FOUNDATION.pub) return foundationPeer;
    if (p === friend) return friendPeer;
    return null;
  };
  const token = "11".repeat(32);
  window.EUSNative = {
    invoke(method) {
      if (method === "info") return Promise.resolve({ capabilities: ["push.token", "devicecheck"] });
      if (method === "push.token") return Promise.resolve({ token, env: "sandbox", topic: "pw.worldtalk.chitchat" });
      if (method === "devicecheck.token") return Promise.resolve({ supported: false });
      return Promise.resolve({});
    },
    on() { return () => {}; },
  };
  await k._pushReg({ force: true });
  const regFrame = frames.find((f) => f.t === "push.reg");
  ok(!!regFrame && !regFrame.dc && regFrame.token === token && regFrame.platform === "ios", "registration carries the token and omits DeviceCheck when unsupported");
  ok(k.config.caps.pushVia && k.config.caps.pushVia.pub === LT.FOUNDATION.pub && k.config.caps.pushVia.tid === LT.FOUNDATION.tid, "a host that declares no provider advertises the built-in one");
  ok(regFrame.allow.includes(await sha256hex(regFrame.salt + friend)), "allow list hashes a chat contact");
  ok(!regFrame.allow.includes(await sha256hex(regFrame.salt + blocked)), "allow list excludes a blocked contact");
  ok(!regFrame.allow.includes(await sha256hex(regFrame.salt + follow)), "allow list excludes a follow-only contact");
  ok(regFrame.allow.includes(await sha256hex(regFrame.salt + LT.FOUNDATION.pub)), "allow list includes the foundation chat contact");
  await k.trust.setPeer(LT.FOUNDATION.tid, LT.FOUNDATION.pub, []);
  await k._seedFoundation();
  ok((await k.trust.tagsOf(LT.FOUNDATION.pub)).length === 0, "removing the contact is remembered");

  const seat = (peer) => { if (peer && peer.pub) k.p2p.byPub.set(String(peer.pub).toLowerCase(), peer); };
  frames.length = 0;
  seat(friendPeer);
  await k.post(["topic", "no-ack"], "hello there", { pub: friend, tid: "friend@x" });
  await sleep(80);
  ok(frames.some((f) => f.t === "push.wake" && f.to === friend && f.kind === "chat"), "no post.ack within the wait wakes the foundation");
  ok(!frames.some((f) => JSON.stringify(f).includes("hello there")), "the wake has no message text");
  frames.length = 0;
  friendPeer = {
    authed: true, pub: friend,
    send(h) { if (h && h.t === "post.msg") setTimeout(() => k._noteAck(friendPeer, h.claim.hash), 5); return true; },
  };
  seat(friendPeer);
  await k.post(["topic", "acked"], "acked", { pub: friend, tid: "friend@x" });
  await sleep(80);
  ok(!frames.some((f) => f.t === "push.wake"), "a post.ack cancels the wake");
  frames.length = 0;
  const closed = { authed: true, pub: friend, dc: { readyState: "closed" }, send() { return true; } };
  const reachLive = k.reach;
  k.reach = async (pub) => {
    const p = String(pub || "").toLowerCase();
    if (p === LT.FOUNDATION.pub) return foundationPeer;
    if (p === friend) return closed;
    return null;
  };
  k.p2p.byPub.delete(friend);
  seat(closed);
  await k.post(["topic", "down"], "down", { pub: friend, tid: "friend@x" });
  const waiting = k._ackWait && [...k._ackWait.keys()].some((key) => key.startsWith(friend));
  await sleep(40);
  ok(!waiting && frames.some((f) => f.t === "push.wake" && f.to === friend), "a closed session wakes immediately");
  k.reach = reachLive;
  const stranger = pubOf("stranger-c");
  await k.post(["topic", "str"], "nope", { pub: stranger });
  await sleep(20);
  ok(!frames.some((f) => f.t === "push.wake" && f.to === stranger), "a non-contact is not woken");
  await k.post(["topic", "me"], "note", { pub: k.id.pubHex });
  await sleep(20);
  ok(!frames.some((f) => f.t === "push.wake" && f.to === k.id.pubHex), "I never wake myself");
  frames.length = 0;
  k.p2p.byPub.delete(friend);
  const dial = k.reach;
  k.reach = async (pub) => {
    const p = String(pub || "").toLowerCase();
    if (p === LT.FOUNDATION.pub) return foundationPeer;
    if (p === friend) return new Promise(() => {});
    return null;
  };
  const t0 = Date.now();
  const fast = await k.post(["topic", "fast"], "fast", { pub: friend, tid: "friend@x" });
  ok(!!fast.msgId && fast.delivered === false && Date.now() - t0 < 250, "post returns before a dial finishes");
  await sleep(50);
  ok(frames.some((f) => f.t === "push.wake" && f.to === friend), "no live session wakes without waiting for the dial");
  k.reach = dial;

  const other = pubOf("other-c");
  await k.trust.linkPeer("other@x", other, "friend");
  let otherAcked = false;
  k.reach = async (pub) => {
    const p = String(pub || "").toLowerCase();
    if (p === LT.FOUNDATION.pub) return foundationPeer;
    if (p === friend) return { authed: true, pub: friend, send(h) { if (h && h.t === "post.msg") setTimeout(() => k._noteAck({ pub: friend }, h.claim.hash), 5); return true; } };
    if (p === other) return { authed: true, pub: other, send() { otherAcked = true; return true; } };
    return null;
  };
  frames.length = 0;
  const friendLive = { authed: true, pub: friend, send(h) { if (h && h.t === "post.msg") setTimeout(() => k._noteAck({ pub: friend }, h.claim.hash), 5); return true; } };
  const otherLive = { authed: true, pub: other, send() { otherAcked = true; return true; } };
  seat(friendLive);
  seat(otherLive);
  const posted = await k.post(["topic", "group"], "group", { pub: friend, tid: "friend@x" });
  await k.pushClaim(["topic", "group", posted.msgId], { pub: other, tid: "other@x" });
  await sleep(80);
  ok(otherAcked && frames.some((f) => f.t === "push.wake" && f.to === other) && !frames.some((f) => f.t === "push.wake" && f.to === friend), "a group wakes only the member who did not ack");

  frames.length = 0;
  k._pushRosterMs = 30;
  k.pushBlock([blocked, friend]);
  let again = [];
  for (let i = 0; i < 20 && !again.length; i++) {
    await sleep(20);
    again = frames.filter((f) => f.t === "push.reg");
  }
  ok(again.length >= 1 && !again[again.length - 1].allow.includes(await sha256hex(again[again.length - 1].salt + friend)), "a roster change resends without the newly blocked contact");
  frames.length = 0;
  await k.halt();
  ok(frames.some((f) => f.t === "push.unreg"), "sign-out sends push.unreg");
  ok(readFileSync(join(root, "core", "media.js"), "utf8").includes('k.wake(w.pub, { kind: "call" })'), "a ring wakes kind call after the wait");
  const wt = readFileSync(join(root, "hub", "poc", "worldtalk.js"), "utf8");
  ok(!wt.includes("foundation@myeus") && wt.includes("wt-official") && !wt.includes("paintServiceContact"), "foundation is a normal contact with an Official badge");
  const proto = readFileSync(join(root, "foundation", "euss-protocol.js"), "utf8");
  ok(!/push_reg|push_block|type === "wake"/.test(proto), "EUSS has no push message types");
}

async function providerTests() {
  const via = { tid: "acme@x", pub: "ab".repeat(32) };
  const shaped = LT.normCaps({ pushVia: via, push: { topic: "chat" }, signal: ["wss://a.example"] });
  ok(shaped.pushVia.tid === via.tid && shaped.pushVia.pub === via.pub && shaped.push.topic === "chat", "caps advertise pushVia");
  ok(!LT.normCaps({ pushVia: { tid: "x", pub: "zz" } }).pushVia, "a bad pushVia is dropped");
  ok(U.canon(shaped).length <= 512, "pushVia fits in the caps snapshot");

  const id = await LT.deriveIdentity(["push-host", "push-host", "push-host"], "push-host@x");
  const k = await LT.Kernel.boot(id);
  try { k.port.stop(); } catch {}
  try { k.p2p.signal.close(); } catch {}
  try { clearInterval(k._gcTimer); } catch {}
  const hostPub = pubOf("host-push");
  const cfgPub = pubOf("cfg-push");
  const bob = pubOf("bob-push");
  await k.trust.linkPeer("bob@x", bob, "friend");
  await k.setConfig({ pushProvider: { tid: "cfg@x", pub: cfgPub } });
  const sent = [];
  k.reach = async (pub, tid) => ({ authed: true, pub, send(h) { sent.push({ pub, tid, h }); return true; } });
  const fcmToken = "dK3x:APA91b" + "C".repeat(80);
  let info = {
    capabilities: ["push.token", "devicecheck"],
    platform: "android",
    appId: "pw.worldtalk.chitchat",
    pushProvider: { tid: "host@x", pub: hostPub },
  };
  let dcHits = 0;
  window.EUSNative = {
    invoke(method) {
      if (method === "info") return Promise.resolve(info);
      if (method === "push.token") return Promise.resolve({ token: fcmToken, platform: "android" });
      if (method === "devicecheck.token") { dcHits++; return Promise.resolve({ token: "nope" }); }
      return Promise.resolve({});
    },
    on() { return () => {}; },
  };
  await k._pushReg({ force: true });
  const hostReg = sent.filter((s) => s.h.t === "push.reg");
  ok(hostReg.length === 1 && hostReg[0].pub === hostPub && hostReg[0].h.platform === "android" && hostReg[0].h.token === fcmToken && hostReg[0].h.topic === "pw.worldtalk.chitchat", "the host provider wins and the registration carries platform");
  ok(!sent.some((s) => s.h.t === "push.reg" && (s.pub === cfgPub || s.pub === LT.FOUNDATION.pub)), "host provider is not the config or the built-in marker");
  ok(dcHits === 0, "android registration does not ask for DeviceCheck");
  ok(k.config.caps.pushVia.pub === hostPub && k.config.caps.pushVia.tid === "host@x", "the node advertises the provider it registered with");

  info = { capabilities: ["push.token"], platform: "ios" };
  window.EUSNative.invoke = (method) => {
    if (method === "info") return Promise.resolve(info);
    if (method === "push.token") return Promise.resolve({ token: "33".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat" });
    return Promise.resolve({});
  };
  sent.length = 0;
  await k._pushReg({ force: true });
  ok(sent.some((s) => s.h.t === "push.unreg" && s.pub === hostPub), "leaving a provider sends push.unreg there");
  ok(sent.some((s) => s.h.t === "push.reg" && s.pub === cfgPub && s.h.platform === "ios"), "with no host provider, config.pushProvider is used");
  ok(!sent.some((s) => s.h.t === "push.reg" && s.pub === LT.FOUNDATION.pub), "config provider beats the built-in marker");

  await k.setConfig({ pushProvider: null });
  sent.length = 0;
  window.EUSNative.invoke = (method) => {
    if (method === "info") return Promise.resolve({ capabilities: ["push.token"] });
    if (method === "push.token") return Promise.resolve({ token: "44".repeat(32), env: "sandbox", topic: "pw.worldtalk.chitchat" });
    return Promise.resolve({});
  };
  await k._pushReg({ force: true });
  ok(sent.some((s) => s.h.t === "push.reg" && s.pub === LT.FOUNDATION.pub), "with no host and no config, registration uses the built-in marker");
  ok(k.config.caps.pushVia.pub === LT.FOUNDATION.pub, "that registration is what caps advertise");

  const acme = pubOf("acme-push");
  k.port.readCaps = async () => ({ pushVia: { tid: "acme@x", pub: acme } });
  sent.length = 0;
  await k._wakePush(bob, "chat");
  ok(sent.some((s) => s.h.t === "push.wake" && s.h.to === bob && s.pub === acme), "a wake goes to the recipient's pushVia");
  ok(!sent.some((s) => s.h.t === "push.wake" && s.pub === LT.FOUNDATION.pub), "a recipient who advertised a provider is not woken through the built-in marker");
  k.port.readCaps = async () => ({ push: { topic: "x" } });
  k.port.policyOf = () => ({ pipe: { caps: { pushVia: { tid: "pipe@x", pub: acme } } } });
  sent.length = 0;
  await k._wakePush(bob, "chat");
  ok(sent.some((s) => s.h.t === "push.wake" && s.pub === acme), "a wake reads pushVia from the peer stance when signed caps omit it");
  k.port.readCaps = async () => null;
  k.port.policyOf = () => null;
  sent.length = 0;
  await k._wakePush(bob, "chat");
  ok(sent.some((s) => s.h.t === "push.wake" && s.h.to === bob && s.pub === LT.FOUNDATION.pub), "a recipient who advertised nothing is woken through the built-in marker");
  await k.halt();
}

try {
  await serviceTests();
  await clientTests();
  await providerTests();
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.stack || e);
}
console.log((fail ? "FAIL" : "ok") + " push-service " + pass + "/" + (pass + fail));
process.exit(fail ? 1 : 0);
