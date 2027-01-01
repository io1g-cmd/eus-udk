// node test/camera-guided-browser.mjs — fake camera produces JPEG frames; desk cards render.
import { mkdirSync, readFileSync } from "fs";
import { createServer } from "http";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = new URL("..", import.meta.url);
const camSrc = readFileSync(new URL("../core/camera.js", import.meta.url), "utf8");
const wtSrc = readFileSync(new URL("../hub/worldtalk.js", import.meta.url), "utf8");
const actSrc = readFileSync(new URL("../core/action.js", import.meta.url), "utf8");
const socSrc = readFileSync(new URL("../core/social.js", import.meta.url), "utf8");
const shotDir = "/tmp/linetree-desk-shots";
mkdirSync(shotDir, { recursive: true });

const F = "b5439349483f843de300d714fca422e6310e929881e4fb7a777a5fcef97c647e";
const ME = "c".repeat(64);
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><head><title>desk</title></head><body></body></html>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port + "/";
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
async function shot(name) {
  const snap = async (w, h) => {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(({ w, h }) => {
      const a = document.getElementById("app");
      if (a) { a.style.width = w + "px"; a.style.height = h + "px"; }
    }, { w, h });
    await page.screenshot({ path: shotDir + "/" + name + "-" + w + ".png" });
  };
  await snap(390, 844);
  await snap(320, 568);
  await snap(390, 844);
}
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
try {
  await page.context().grantPermissions(["camera"], { origin });
  await page.goto(origin);
  await page.addScriptTag({ content: camSrc });

  await page.evaluate(() => {
    window.__guidedInfo = null;
    window.__guidedErr = "";
    LT.Camera.open({
      plugin: "guided",
      title: "Verify your identity",
      facing: "user",
      script: {
        fast: true,
        auto: true,
        expires: Date.now() + 60000,
        nonce: "48291",
        steps: [
          { k: "face_center", say: "Look at the camera", holdMs: 8000 },
          { k: "hold_doc_by_face", say: "Hold the document beside your face", holdMs: 800 },
        ],
        beats: [{ step: 0, at: 5000 }, { step: 1, at: 200 }],
      },
    }).then(async (r) => {
      const frames = (r.value && r.value.frames) || [];
      const sizes = [];
      const magic = [];
      for (const f of frames) {
        const buf = new Uint8Array(await f.blob.arrayBuffer());
        sizes.push(buf.byteLength);
        magic.push(buf[0] === 0xff && buf[1] === 0xd8);
      }
      window.__guidedInfo = {
        n: frames.length,
        steps: frames.map((f) => f.step),
        types: frames.map((f) => f.blob && f.blob.type),
        sizes, magic,
        cam: r.value && r.value.device && r.value.device.cam,
      };
    }).catch((e) => { window.__guidedErr = String((e && e.message) || e); window.__guidedInfo = { err: window.__guidedErr }; });
  });
  const camShown = await page.waitForSelector(".lt-cam", { timeout: 8000 }).then(() => true).catch(() => false);
  if (!camShown) {
    const dbg = await page.evaluate(() => ({ err: window.__guidedErr || "", info: window.__guidedInfo || null, html: document.body.innerHTML.slice(0, 800), plugs: (window.LT && LT.Camera && LT.Camera.plugins && LT.Camera.plugins()) || null }));
    console.error("camera did not open", JSON.stringify(dbg));
  }
  await page.waitForFunction(() => {
    const o = document.querySelector(".lt-cam-oval");
    if (!o) return false;
    const r = o.getBoundingClientRect();
    return r.width > 40 && r.height > 40;
  }, null, { timeout: 12000 });
  const guidedLook = await page.evaluate(() => {
    const big = document.querySelector(".lt-cam-big");
    const ctl = document.querySelector(".lt-cam-ctl");
    const cs = big ? getComputedStyle(big) : null;
    return {
      color: cs && cs.color,
      size: cs && parseFloat(cs.fontSize),
      ctl: ctl ? getComputedStyle(ctl).display : "",
      dots: document.querySelectorAll(".lt-cam-dots i").length,
      ring: !!document.querySelector(".lt-cam-count .prog"),
      text: big ? big.textContent : "",
    };
  });
  ok(guidedLook.color === "rgb(255, 255, 255)" && guidedLook.size >= 24, "guided instruction is large white " + JSON.stringify(guidedLook));
  ok(guidedLook.ctl === "none" && guidedLook.dots >= 2 && guidedLook.ring, "guided hides flip/torch/zoom and shows dots and ring " + JSON.stringify(guidedLook));
  await page.screenshot({ path: shotDir + "/guided-390.png" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.screenshot({ path: shotDir + "/guided-320.png" });
  const smallFit = await page.evaluate(() => {
    const o = document.querySelector(".lt-cam-oval");
    const s = document.querySelector(".lt-cam-say");
    if (!o || !s) return null;
    const a = o.getBoundingClientRect();
    const b = s.getBoundingClientRect();
    return { overlap: a.bottom > b.top + 1, gap: Math.round(b.top - a.bottom), ow: Math.round(a.width) };
  });
  ok(smallFit && !smallFit.overlap && smallFit.ow > 40, "oval stays above the instruction panel at 320 — " + JSON.stringify(smallFit));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.__guidedInfo, null, { timeout: 15000 });
  const info = await page.evaluate(() => window.__guidedInfo);
  ok(info.n === 2 && info.steps[0] === "face_center" && info.steps[1] === "hold_doc_by_face", "guided capture returns one frame per beat");
  ok(info.types.every((t) => t === "image/jpeg") && info.magic.every(Boolean) && info.sizes.every((n) => n > 100), "frames are jpeg blobs");
  ok(typeof info.cam === "string" && info.cam.length > 0, "device camera name");

  await page.evaluate(() => {
    window.__steps = null;
    window.__stepsErr = "";
    LT.Camera.open({
      plugin: "guided",
      title: "Steps",
      facing: "user",
      script: {
        fast: true,
        expires: Date.now() + 60000,
        steps: [
          { k: "face_center", say: "Look at the camera", holdMs: 200 },
          { k: "smile", say: "Smile", holdMs: 200 },
        ],
        beats: [1, 0],
      },
      ui: { start: "Start", next: "Next", retake: "Retake this step" },
    }).then((r) => {
      const frames = (r.value && r.value.frames) || [];
      window.__steps = { n: frames.length, steps: frames.map((f) => f.step) };
    }).catch((e) => { window.__stepsErr = String((e && e.message) || e); window.__steps = { err: window.__stepsErr }; });
  });
  await page.waitForSelector(".lt-cam-start", { timeout: 8000 });
  await page.locator(".lt-cam-start").click();
  await page.waitForSelector(".lt-cam-next", { timeout: 8000 });
  ok(!(await page.evaluate(() => window.__steps)), "Next has not finished the capture");
  await page.locator(".lt-cam-next").click();
  await page.waitForSelector(".lt-cam-retake", { timeout: 8000 });
  await page.locator(".lt-cam-retake").click();
  await page.waitForSelector(".lt-cam-next", { timeout: 8000 });
  await page.locator(".lt-cam-next").click();
  await page.waitForFunction(() => window.__steps, null, { timeout: 8000 });
  const steps = await page.evaluate(() => window.__steps);
  ok(steps.n === 2 && steps.steps[0] === "face_center" && steps.steps[1] === "smile", "Start, Next, retake, finish keeps every step — " + JSON.stringify(steps));

  await page.goto(origin);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.body.innerHTML = '<div id="app" style="width:390px;height:844px"></div>'; });
  await page.addScriptTag({ content: camSrc });
  const booted = await page.evaluate(async ({ wtSrc, actSrc, socSrc, F, ME }) => {
    const posts = [];
    const blobs = new Map();
    const feeds = new Map();
    const put = (path, row) => {
      const k = path.join("\n");
      const list = feeds.get(k) || [];
      list.push(row);
      feeds.set(k, list);
    };
    const their = ["profile", "foundation@myeus", F, "to", "me@x", ME];
    const mine = ["profile", "me@x", ME, "chat", F];
    const self = ["profile", "me@x", ME, "chat", ME];
    let n = 0;
    const add = (path, text, ts) => put(path, { id: "m" + (++n), ts, text });
    add(self, "User started using WorldTalk.", 1);
    const soon = Date.now() + 120000;
    add(their, JSON.stringify({ wt: "kyc.result", id: "c0", ok: true, personIdShort: "AB12" }), 10);
    add(their, JSON.stringify({ wt: "intake.progress", id: "i1", stage: "sign", pct: 40, text: "Signing your submission", keepOnline: true }), 20);
    add(their, JSON.stringify({
      wt: "form", v: 3, id: "holiday-1", title: "Holiday question",
      intro: "A short question from the Foundation.",
      fields: [{ k: "city", type: "text", label: "City", required: true, hint: "Where you live" }],
      consent: { text: "Only the sender receives this.", required: true },
      submitLabel: "Submit",
    }), 30);
    add(their, JSON.stringify({
      wt: "form", v: 3, id: "kyc-c1", title: "Verify your identity",
      intro: "A short photo check.",
      fields: [{
        k: "capture", type: "guided", label: "Photos", required: true, hint: "Follow the oval",
        steps: [{ k: "face_center", say: "Look at the camera", holdMs: 400 }],
        beats: [{ step: 0, at: 80 }], nonce: "48291",
      }],
      consent: { text: "We keep this for 90 days. An AI reads it. A person may review it. How to withdraw: ask the Foundation.", required: true },
      submitLabel: "Submit", expires: soon,
    }), 31);
    add(their, JSON.stringify({
      wt: "form", v: 3, id: "intake-1", title: "Submit a program",
      intro: "Tell us about the program.",
      fields: [
        { k: "path", type: "text", label: "Program path", required: true },
        { k: "law", type: "check", label: "It follows Apple App Store rules.", required: true },
      ],
      consent: { text: "You can withdraw before or after we endorse it.", required: true },
      submitLabel: "Submit",
    }), 32);
    add(their, JSON.stringify({
      wt: "menu",
      items: [{ label: "Help", send: "Help" }, { label: "Verify", send: "Verify my identity" }, { label: "Submit a program", send: "Submit a program" }],
    }), 40);
    window.LT = window.LT || {};
    LT.PATHS = { PROFILE: ["profile"] };
    LT.USER_ROOTS = [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]];
    LT.FOUNDATION = { tid: "foundation@myeus", pub: F };
    LT.TO_SEG = "to";
    LT.FOLLOW_TAGS = ["follow", "hub"];
    LT.isThreadTag = () => false;
    LT.Place = {
      scope: () => ({}),
      save() {},
      label: () => "",
      text: () => "",
      key: () => "",
      match: () => false,
      load: async () => ({}),
      resolve: async () => ({}),
      picker: async () => null,
    };
    LT.registerApp = (name, fn) => { window.__app = fn; };
    (0, eval)(wtSrc);
    const kernel = {
      id: { pubHex: ME, traceid: "me@x" },
      env: {},
      appStatePath: () => ["profile", "me@x", ME, "config", "worldtalk"],
      svc() {},
      pushClaim() { return Promise.resolve(); },
      on() { return () => {}; },
      peer: { on() { return () => {}; }, send() { return Promise.resolve(); } },
      cameraOpen: (opts) => LT.Camera.open(opts),
      post: async (path, text) => {
        const row = { id: "out" + (++n), ts: Date.now(), text };
        posts.push({ path, text });
        put(path, row);
        return { msgId: row.id, delivered: true };
      },
      feed: async (path) => (feeds.get(path.join("\n")) || []).slice(),
      call: async (ref) => {
        if (ref === "shell.fullscreen") return { kiosk: false };
        if (ref === "people.directory") return { people: [{ pub: F, traceid: "foundation@myeus", tid: "foundation@myeus", tags: ["chat", "friend"] }] };
        if (ref === "people.tagsOf") return ["chat", "friend"];
        if (ref === "people.incoming") return [];
        if (ref === "people.impressions") return {};
        if (ref === "topic.scan") {
          const c = document.createElement("canvas");
          c.width = 480; c.height = 360;
          const g = c.getContext("2d");
          g.fillStyle = "#245"; g.fillRect(0, 0, 480, 360);
          g.fillStyle = "#fc6"; g.fillRect(40, 40, 160, 120);
          const thumb = c.toDataURL("image/jpeg", 0.7);
          const bin = atob(thumb.split(",")[1]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          window.__topicBytes = bytes;
          const media = [0, 1].map((i) => ({ i, mime: "image/jpeg", size: bytes.length, thumb, w: 64, h: 48 }));
          return { items: [{
            path: ["topic", "holiday", "p1"], seg: "p1", kind: "photo",
            author: { pub: ME, tid: "me@x" }, ts: Date.now(), text: "Two photos",
            media, hearts: 0, replies: 0,
            kids: { n: 0, dots: [] },
            touch: { emoji: {}, mine: { emoji: [] }, rsvp: {}, votes: {} },
          }] };
        }
        if (ref === "topic.media") return window.__topicBytes || new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        return null;
      },
      db: {
        resolveJSON: async () => null,
        writeJSON: async () => {},
        resolve: async (path) => blobs.get((Array.isArray(path) ? path : []).join("\n")) || null,
        write: async (path, bytes) => {
          blobs.set((Array.isArray(path) ? path : []).join("\n"), bytes);
          posts.push({ write: path, n: bytes && bytes.byteLength });
        },
        meta: async (segs) => (segs && segs[1] === "demo" ? { kind: "app", name: "Demo App", description: "A small tool" } : null),
        inspect: async (segs) => (segs && segs[1] === "demo" ? { own: { hash: "abc", pub: ME }, claims: [] } : { own: null, claims: [] }),
      },
      trust: {
        pathTagsFor: async () => null,
        setPathTags: async () => {},
        chatRoot: async (pub) => ["profile", "me@x", ME, "chat", pub],
        peerInfo: async () => null,
      },
      ledger: { childrenOf: async (path) => (path.length === 1 ? ["demo"] : []) },
      canRun: async () => true,
    };
    window.__posts = posts;
    const box = document.getElementById("app");
    const svcs = {}, svc0 = kernel.svc; kernel.svc = (ns, api, d) => { if (ns === "action" || ns === "social") svcs[ns] = api; else if (svc0) svc0.call(kernel, ns, api, d); }; if (!kernel.listMenu) kernel.listMenu = async () => []; (0, eval)(actSrc); (0, eval)(socSrc); LT.Social.mount(kernel);  LT.Action.mount(kernel); const call0 = kernel.call; kernel.call = async (ref, arg) => { const [ns, fn] = String(ref).split("."); return svcs[ns] && svcs[ns][fn] ? svcs[ns][fn](...(Array.isArray(arg) ? arg : [arg])) : call0(ref, arg); };
    window.__app(kernel, box, LT);
    return true;
  }, { wtSrc, actSrc, socSrc, F, ME });
  ok(booted, "worldtalk booted");
  await page.waitForSelector(".wt-row", { timeout: 8000 });
  await shot("chat-list");
  const preview = await page.locator(".wt-preview").first().innerText();
  ok(preview.includes("[Menu]"), "chat list preview is the latest menu — saw " + preview);
  ok((await page.locator(".wt-row .wt-av-eus").first().innerText()).trim() === "EUS", "chat list official avatar");
  await page.locator(".wt-row").first().click();
  await page.waitForSelector("[data-desk='menu']", { timeout: 8000 });
  await shot("thread");
  ok(await page.locator(".wt-msg-row .wt-av-eus").count() > 0, "thread official avatar");
  ok(await page.locator("[data-desk='kyc.result'] .wt-desk-ok").count() === 1, "success badge");
  ok((await page.locator(".wt-desk-banner").innerText()).includes("Keep WorldTalk open and online"), "keep online banner");
  const infoMark = await page.evaluate(() => {
    const svg = document.querySelector(".wt-desk-banner svg.wt-info");
    const ban = document.querySelector(".wt-desk-banner");
    const before = ban ? getComputedStyle(ban, "::before").content : "";
    return { svg: !!svg, letter: (ban && ban.textContent || "").includes("Keep"), before };
  });
  ok(infoMark.svg && infoMark.letter && (infoMark.before === "none" || infoMark.before === "normal" || infoMark.before === ""), "info icon is a mark, not the letter i — " + JSON.stringify(infoMark));
  await page.locator("#wt-plus").click();
  const tiles = await page.evaluate(() => [...document.querySelectorAll("#wt-attach [data-att]")].map((b) => b.getAttribute("data-att")));
  ok(tiles.includes("form") && tiles.includes("media") && tiles.includes("share") && tiles.includes("help") && !tiles.includes("meeting"), "form, share, and remote help stay flat in the attach panel — " + tiles.join(","));
  await page.locator("[data-att='form']").click();
  await page.waitForSelector("[data-form-sheet] [data-title]", { timeout: 4000 });
  await page.locator("[data-form-sheet] [data-cancel]").click();
  await page.locator("[data-tab='topic']").click();
  await page.waitForSelector(".tp-ph img", { timeout: 8000 });
  await page.locator(".tp-ph img").first().click();
  await page.waitForSelector(".wt-lightbox.open img", { timeout: 8000 });
  await page.evaluate(() => {
    const stage = document.getElementById("wt-lb-stage");
    for (let i = 0; i < 6; i++) stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
  });
  const zoomed = await page.evaluate(() => {
    const img = document.querySelector(".wt-lightbox.open img");
    return img ? img.style.transform : "";
  });
  ok(/scale\((1\.[2-9]|[2-9])/.test(zoomed), "wheel zoom scales the photo — " + zoomed);
  await shot("topic-lightbox");
  await page.locator("#wt-lb-x").click();
  await page.locator("[data-tab='chats']").click();
  await page.locator(".wt-row").first().click();
  await page.waitForSelector("[data-form-id='holiday-1'] button", { timeout: 8000 });
  await page.locator("[data-form-id='holiday-1'] button").click();
  await page.waitForSelector("[data-form-sheet]", { timeout: 4000 });
  const formLook = await page.evaluate(() => {
    const sheet = document.querySelector("[data-form-sheet]");
    const submit = sheet && sheet.querySelector("[data-submit]");
    return {
      who: !!(sheet && /Who receives this/.test(sheet.textContent || "")),
      req: !!(sheet && sheet.querySelector(".wt-req")),
      official: !!(sheet && sheet.querySelector(".wt-official")),
      tid: !!(sheet && /TraceID/.test(sheet.textContent || "")),
      disabled: !!(submit && submit.disabled),
    };
  });
  ok(formLook.who && formLook.req && formLook.official && formLook.tid && formLook.disabled, "form sheet shows identity and waits — " + JSON.stringify(formLook));
  await shot("form-sheet");
  ok(!(await page.evaluate(() => (window.__posts || []).some((p) => String(p.text || "").includes("form.reply")))), "a form never submits by itself");
  await page.locator("[data-form-sheet] [data-cancel]").click();
  await page.locator("[data-form-id='intake-1'] button").click();
  await page.waitForSelector("[data-form-sheet]", { timeout: 4000 });
  ok(await page.getByText("Apple App Store").count() > 0, "intake oath");
  await page.locator("[data-form-sheet] [data-cancel]").click();
  await page.locator("[data-form-id='kyc-c1'] button").click();
  await page.waitForSelector("[data-form-sheet]", { timeout: 4000 });
  await page.getByRole("button", { name: "Take photos" }).click();
  await page.waitForSelector(".lt-cam-start", { timeout: 8000 });
  await page.locator(".lt-cam-start").click();
  await page.waitForFunction(() => {
    const t = document.querySelector(".lt-cam-big");
    return !!(t && /Look at the camera/.test(t.textContent || ""));
  }, null, { timeout: 12000 });
  await page.screenshot({ path: shotDir + "/kyc-guided-390.png" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const kycFit = await page.evaluate(() => {
    const o = document.querySelector(".lt-cam-oval");
    const s = document.querySelector(".lt-cam-say");
    const big = document.querySelector(".lt-cam-big");
    const ring = document.querySelector(".lt-cam-count svg");
    if (!o || !s) return null;
    const a = o.getBoundingClientRect();
    const b = s.getBoundingClientRect();
    const cs = big ? getComputedStyle(big) : null;
    const rr = ring ? ring.getBoundingClientRect() : { width: 0, height: 0 };
    return { overlap: a.bottom > b.top + 1, gap: Math.round(b.top - a.bottom), color: cs && cs.color, opacity: cs && cs.opacity, rw: Math.round(rr.width), rh: Math.round(rr.height) };
  });
  ok(kycFit && !kycFit.overlap && kycFit.color === "rgb(255, 255, 255)" && kycFit.opacity === "1" && kycFit.rw > 0 && kycFit.rw <= 56 && kycFit.rh <= 56, "kyc oval stays clear, words are white, ring is small — " + JSON.stringify(kycFit));
  await page.screenshot({ path: shotDir + "/kyc-guided-320.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector(".lt-cam-next", { timeout: 15000 });
  await page.locator(".lt-cam-next").click();
  await page.locator("[data-consent]").check();
  await page.locator("[data-form-sheet] [data-submit]").click();
  await page.waitForFunction(() => (window.__posts || []).some((p) => p.text && String(p.text).includes("form.reply")), null, { timeout: 8000 });
  const sent = await page.evaluate(() => window.__posts.map((p) => p.text).filter(Boolean));
  const submit = sent.map((t) => { try { return JSON.parse(t); } catch { return null; } }).find((j) => j && j.wt === "form.reply");
  const files = sent.map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter((j) => j && j.wt === "file");
  ok(files.length === 0, "photos are not posted as chat messages");
  ok(submit && submit.v === 3 && submit.id === "kyc-c1" && Array.isArray(submit.files) && submit.files.length === 1 && submit.files[0].mime === "image/jpeg" && /^[0-9a-f]{64}$/.test(submit.files[0].sha256) && submit.files[0].path.join("/").includes("/forms/kyc-c1/capture-1") && Array.isArray(submit.values.capture) && submit.values.capture[0].step === "face_center" && !submit.values.capture[0].path && typeof submit.values.cam === "string" && Number.isFinite(submit.consentAt), "one form.reply names the private file — " + JSON.stringify(submit && submit.files));
  await page.waitForSelector("[data-desk='form.reply']", { timeout: 8000 });
  await page.setViewportSize({ width: 390, height: 844 });
  const cardText = await page.locator("[data-desk='form.reply']").innerText();
  ok(/Submitted · Verify your identity/.test(cardText) && /Today \d{2}:\d{2}/.test(cardText) && !/\d{4}/.test(cardText), "submitted card names the form and a short time — " + cardText);
  await page.screenshot({ path: shotDir + "/chat-form-submitted-390.png" });
  await page.locator("[data-desk='form.reply'] button").click();
  await page.waitForSelector("[data-submitted] img", { timeout: 8000 });
  const viewText = await page.locator("[data-submitted]").innerText();
  ok(viewText.includes("Photos") && viewText.includes("Look at the camera") && /Agreed · Today \d{2}:\d{2}/.test(viewText) && !viewText.includes("capture") && !viewText.includes("face_center"), "submitted view uses labels — " + viewText);
  await page.screenshot({ path: shotDir + "/submitted-view-390.png" });
  ok(!errors.length, "no page errors: " + errors.join(" | "));
} catch (e) {
  const dbg = await page.evaluate(() => ({
    err: window.__guidedErr || "",
    info: window.__guidedInfo || null,
    cam: !!document.querySelector(".lt-cam"),
    big: (document.querySelector(".lt-cam-big") || {}).textContent || "",
    oval: !!document.querySelector(".lt-cam-oval"),
  })).catch(() => null);
  console.error("debug", JSON.stringify(dbg));
  await page.screenshot({ path: shotDir + "/fail.png" }).catch(() => {});
  console.error(e);
  fail++;
  console.error("FAIL: browser flow");
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, shots: shotDir }));
process.exit(fail ? 1 : 0);
