// node test/filer-browser.mjs — Filer omnibox, reader, bookmarks. No live EUS server.
import { readFileSync, mkdirSync } from "fs";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const src = readFileSync(new URL("../hub/engine/filer.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}"));
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const HTML = "<!doctype html><title>Omni</title><h1>Hello web</h1><p>See <a href=\"eus:/hub\">hub</a> and <a href=\"/next\">next</a>.</p><img src=\"/pic.png\" alt=\"pic\"><script>window.__ran=1</script>";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, locale: "en-US" });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.route("http://filer.test/**", (route) => route.fulfill({
    status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><html><body></body></html>",
  }));
  await page.route("https://example.com/**", (route) => route.fulfill({
    status: 200, contentType: "text/html; charset=utf-8", body: HTML,
  }));
  await page.route("https://blocked.example/**", (route) => route.abort());
  await page.goto("http://filer.test/");
  await page.addStyleTag({ content: ":root{--lt-bg:#f6f3ee;--lt-text:#1c1915;--lt-muted:#6b645c;--lt-surface:#fff;--lt-surface-2:#f3eee7;--lt-border:#e4ddd3;--lt-accent:#8b5a2b;--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-mono:ui-monospace,monospace}" });
  await page.evaluate((srcBody) => {
    const pub = "ab".repeat(32);
    const tid = "me@test";
    const store = { calls: [], marks: [], local: {}, installed: null, clip: "", opened: "", alert: "", writes: [], openedPath: null };
    window.__store = store;
    window.LineTree = { toPath: (s) => Array.isArray(s) ? s.join("\n") : String(s || "") };
    const LT = {
      USER_ROOTS: [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]],
      ui: { alert: async (m) => { store.alert = String(m); }, confirm: async () => true, choice: async () => "ipfs" },
      Carry: { suggestVia: () => "ipfs" },
      PathDB: { stem: (n) => String(n).replace(/\.[^.]+$/, "") },
    };
    const kernel = {
      id: { pubHex: pub, traceid: tid },
      config: { carry: { route: { prefer: "ipfs" } } },
      app: null,
      call: async (ref, params) => {
        store.calls.push([ref, params]);
        if (ref === "marks.list") return store.marks.map((m) => Object.assign({}, m));
        if (ref === "marks.add") {
          const refv = params && params.path ? "/" + params.path.join("/") : (params && params.ref) || String(params || "");
          const i = store.marks.findIndex((m) => m.ref === refv);
          if (i >= 0) store.marks.splice(i, 1);
          const row = { ref: refv, title: (params && params.title) || "", at: Date.now() };
          store.marks.unshift(row);
          return row;
        }
        if (ref === "marks.remove") {
          const refv = typeof params === "string" ? params : params.ref;
          const n = store.marks.length;
          store.marks = store.marks.filter((m) => m.ref !== refv);
          return store.marks.length !== n;
        }
        if (ref === "marks.has") {
          const refv = typeof params === "string" ? params : params.ref;
          return store.marks.some((m) => m.ref === refv);
        }
        if (ref === "carry.import") return { path: (params && params.path) || ["profile", tid, pub, "web", "page"], hash: "hh", size: 32, mime: "text/html" };
        if (ref === "carry.refresh") return { changed: false, hash: "hh" };
        if (ref === "carry.publish") return { links: ["https://lane.example/x"] };
        if (ref === "carry.sources") return [{ kind: "ipfs", ref: "Qmabc", link: "https://ipfs.io/ipfs/Qmabc", here: undefined }];
        if (ref === "device.copy") { store.clip = String(params || ""); return true; }
        if (ref === "device.openUrl") { store.opened = String(params || ""); return true; }
        if (ref === "shell.pick") return ["profile", tid, pub, "inbox"];
        if (ref === "app.install") { store.installed = params; return params; }
        return null;
      },
      local: {
        get: async (k) => (Object.prototype.hasOwnProperty.call(store.local, JSON.stringify(k)) ? store.local[JSON.stringify(k)] : null),
        set: async (k, v) => { store.local[JSON.stringify(k)] = v; },
      },
      db: {
        watch: () => () => {},
        inspect: async () => ({ best: { hash: "abc", votes: 1 }, own: { hash: "abc" }, signer: [], stranger: [], n: 1, claims: [] }),
        meta: async (segs) => (segs && segs[segs.length - 1] === "app.js"
          ? { mime: "text/javascript", source: "https://example.com/app.js", size: 20 }
          : { mime: "text/plain", size: 4 }),
        resolve: async () => new TextEncoder().encode("<!doctype html><title>Cached</title><p>From cache</p>"),
        writeText: async (segs, text, meta) => { store.writes.push({ kind: "text", segs: segs.slice(), text, meta: meta || null }); },
        mkdir: async (segs) => { store.writes.push({ kind: "dir", segs: segs.slice() }); },
        write: async (segs, bytes, meta) => { store.writes.push({ kind: "bytes", segs: segs.slice(), meta: meta || null, n: bytes && bytes.length }); },
      },
      blobs: { has: async () => true, progress: async () => null, get: async () => null },
      ledger: { childrenOf: async () => [] },
      trust: {
        home: () => ["contact", tid, pub],
        profileHome: () => ["profile", tid, pub],
        activityHome: () => ["activity", tid, pub],
        pathTagsFor: async () => null,
        peerInfo: async () => null,
        setPathTags: async () => {},
        clearPathTags: async () => {},
      },
      listStandard: async (cwd) => {
        const key = (cwd || []).join("/");
        if (!key) return [{ name: "notes", isDir: true, hasChildren: true }, { name: "hello.md", isDir: false }, { name: "abc.jpg", isDir: false, hasNavChildren: true }, { name: "abc.txt", isDir: false, hasNavChildren: true }];
        if (key === "notes") return [{ name: "hello.md", isDir: false }, { name: "app.js", isDir: false }];
        if (key === "hub") return [{ name: "app.js", isDir: false }];
        if (key === "abc") return [{ name: "shot.txt", isDir: false }];
        return [];
      },
      looksLikeHubProgram: (p) => Array.isArray(p) && p[0] === "hub" && p.length >= 2,
      stemPath: () => null,
      install: async (e) => { store.installed = e; },
      uninstall: async () => {},
      listInstall: async () => [],
      on: () => () => {},
      openTab: async (segs) => { store.openedPath = (segs || []).slice(); },
    };
    localStorage.setItem("filer-bm:" + pub.slice(0, 16), JSON.stringify([["hub", "old"]]));
    const root = document.createElement("div");
    root.id = "desk";
    root.style.cssText = "height:700px";
    document.body.appendChild(root);
    const fn = new Function("kernel", "container", "LT", "target", srcBody);
    fn(kernel, root, LT, null);
    window.__fn = fn;
    window.__LT = LT;
    window.__make = () => kernel;
  }, body);

  const q = (sel) => page.locator("#desk " + sel);
  await q(".fx-row[data-n='hello.md']").waitFor({ timeout: 8000 });
  await q("#fx-bbar button").filter({ hasText: "old" }).waitFor({ timeout: 8000 });
  ok(true, "migrated localStorage bookmark shows on the bar");

  await q(".fx-row[data-n='hello.md']").click();
  ok(await q(".fx-row.sel").count() === 1, "a click selects the file");
  await q("#fx-addr").click();
  await q("#fx-addr").fill("https://example.com/pasted");
  ok(await q(".fx-row.sel").count() === 1, "typing a URL leaves the selection");
  await q("#fx-addr").press("Escape");
  ok((await q("#fx-addr").inputValue()) === "/" && await q(".fx-row.sel").count() === 1, "Escape restores the folder");

  await q("#fx-addr").fill("/hub");
  await q("#fx-addr").press("Enter");
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hub");
  ok(await q(".fx-row[data-n='app.js']").count() === 1, "omnibox opens an EUS path");
  await q("#fx-back").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q("#fx-fwd").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hub");
  ok(true, "back and forward share one stack");
  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  ok(true, "home returns to the EUS root");

  await q("#fx-addr").fill("eus:/hub");
  await q("#fx-addr").press("Enter");
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hub");
  ok(true, "eus: links open the tree");

  await q("#fx-addr").fill("example.com/bare");
  await q("#fx-addr").press("Enter");
  await q(".fx-read").waitFor({ timeout: 8000 });
  const read = await q(".fx-read").innerText();
  ok(/Hello web/.test(read) && !/__ran/.test(read) && await page.evaluate(() => !window.__ran), "reader shows text and does not run scripts");
  ok(await q(".fx-read img").getAttribute("src") === "https://example.com/pic.png", "images resolve to absolute https");
  ok(await q("#fx-getapp").isHidden(), "Install as app is only for .js and .html");
  await q(".fx-read a").filter({ hasText: "hub" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hub");
  ok(true, "eus: link inside a page returns to the tree");
  await q("#fx-addr").fill("https://example.com/bare");
  await q("#fx-addr").press("Enter");
  await q(".fx-read a").filter({ hasText: "next" }).waitFor({ timeout: 8000 });
  await q(".fx-read a").filter({ hasText: "next" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "https://example.com/next");
  ok(true, "https links stay in the reader");

  await q("#fx-addr").fill("https://example.com/app.js");
  await q("#fx-addr").press("Enter");
  await q("#fx-getapp").waitFor({ timeout: 8000 });
  ok(!(await q("#fx-getapp").isHidden()), "a .js URL offers Install as app");
  await q("#fx-getapp").click();
  await page.waitForFunction(() => window.__store.installed && window.__store.installed.path && window.__store.installed.path[0] === "hub");
  const installed = await page.evaluate(() => window.__store.installed);
  ok(installed.path.join("/") === "hub/app.js" && installed.name === "app", "install imports onto /hub and pins it");
  await q("#fx-save").click();
  await page.waitForFunction(() => window.__store.calls.some((c) => c[0] === "carry.import" && c[1] && c[1].path && c[1].path.join("/").endsWith("inbox/app.js")));
  ok(true, "Save to EUS uses the picked folder");
  await q("#fx-out").click();
  ok((await page.evaluate(() => window.__store.opened)) === "https://example.com/app.js", "Open outside hands the URL to the device");
  await q("#fx-copyl").click();
  ok((await page.evaluate(() => window.__store.clip)) === "https://example.com/app.js", "Copy link copies the URL");

  await q("#fx-addr").fill("https://blocked.example/nope");
  await q("#fx-addr").press("Enter");
  await page.waitForFunction(() => /From cache/.test((document.querySelector("#desk .fx-read") || {}).innerText || ""));
  ok(true, "a failed frame fetch falls back to carry.import");

  await q("#fx-addr").fill("/hub");
  await q("#fx-addr").press("Enter");
  await q(".fx-row[data-n='app.js']").waitFor({ timeout: 8000 });
  await q(".fx-row[data-n='app.js']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Properties" }).click();
  await q(".fx-props").waitFor({ timeout: 5000 });
  const props = await q(".fx-props").innerText();
  ok(/https:\/\/example.com\/app\.js/.test(props), "properties show Source");
  ok(/needs a carrier this device doesn't have/.test(props), "sources this device cannot fetch are marked");
  await q(".fx-props button").filter({ hasText: "Check for update" }).click();
  await page.waitForFunction(() => /Up to date/.test(window.__store.alert));
  ok(true, "Check for update reports an unchanged source");
  await q(".fx-props [data-x]").click();
  await q(".fx-row[data-n='app.js']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Copy EUS link" }).click();
  ok((await page.evaluate(() => window.__store.clip)) === "eus:/hub/app.js", "Copy EUS link");
  await q(".fx-row[data-n='app.js']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Distribute via" }).click();
  await q(".fx-imp").waitFor({ timeout: 5000 });
  ok(/https:\/\/lane\.example\/x/.test(await q(".fx-imp").innerText()), "Distribute via shows the links");
  await q(".fx-imp button").filter({ hasText: "Close" }).click();

  const shot = "/tmp/linetree-filer-shots";
  mkdirSync(shot, { recursive: true });
  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q(".fx-row[data-n='abc.jpg'] .fx-in").waitFor({ timeout: 8000 });
  ok((await q(".fx-row[data-n='abc.jpg'] .fx-in").innerText()) === "has items inside" && (await q(".fx-row[data-n='abc.txt'] .fx-in").innerText()) === "has items inside", "both files show has items inside when the stem has children");
  ok((await q(".fx-row[data-n='hello.md'] .fx-in").count()) === 0, "a file whose stem is empty stays unmarked");
  await page.screenshot({ path: shot + "/1-file-with-children.png" });
  await q(".fx-row[data-n='abc.jpg']").dblclick();
  await page.waitForFunction(() => window.__store.openedPath && window.__store.openedPath.join("/") === "abc.jpg");
  ok((await q("#fx-addr").inputValue()) === "/", "opening a file still uses its opener");

  await q(".fx-row[data-n='abc.jpg']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).waitFor({ timeout: 5000 });
  await page.screenshot({ path: shot + "/2-open-inside-menu.png" });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/abc");
  await q(".fx-row[data-n='shot.txt']").waitFor({ timeout: 8000 });
  ok((await q("#fx-trail button").nth(1).innerText()) === "abc", "breadcrumb shows the stem");
  await page.screenshot({ path: shot + "/3-inside-stem.png" });
  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q(".fx-row[data-n='abc.txt']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/abc");
  await q(".fx-row[data-n='shot.txt']").waitFor({ timeout: 8000 });
  ok(true, "abc.txt enters the same /abc/ folder");
  await q("#fx-trail button").first().click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");

  await q(".fx-row[data-n='notes']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/notes");
  ok(await q(".fx-row[data-n='hello.md']").count() === 1, "a name without an extension enters itself");
  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");

  await q(".fx-row[data-n='hello.md']").click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hello");
  await q(".fx-empty-acts [data-e=file]").waitFor({ timeout: 5000 });
  ok((await q(".fx-empty-acts [data-e=paste]").isDisabled()), "paste stays off until something is copied");
  await page.screenshot({ path: shot + "/4-empty-stem.png" });
  await q(".fx-empty-acts [data-e=file]").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "text" && w.segs.join("/") === "hello/untitled.txt"));
  ok(true, "new file is created under the stem");
  await q(".fx-empty-acts [data-e=dir]").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "dir" && w.segs.join("/") === "hello/New folder"));
  ok(true, "new folder is created under the stem");

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 8000 }),
    q(".fx-empty-acts [data-e=up]").click(),
  ]);
  await chooser.setFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await q(".fx-imp").waitFor({ timeout: 8000 });
  ok(/Distribute via/.test(await q(".fx-imp").innerText()), "upload still asks how to distribute");
  await q(".fx-imp button").filter({ hasText: /^Import / }).click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "bytes" && w.segs.join("/") === "hello/note.txt"));
  await page.waitForFunction(() => window.__store.calls.some((c) => c[0] === "carry.publish" && c[1] && c[1].path && c[1].path.join("/") === "hello/note.txt"));
  ok(true, "upload writes the child under the stem and distributes it");
  await q(".fx-imp button").filter({ hasText: "Close" }).click();

  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q(".fx-row[data-n='hello.md']").click({ button: "right" });
  await q(".fx-menu button").filter({ has: page.locator("kbd", { hasText: "⌘C" }) }).click();
  await q(".fx-row[data-n='hello.md']").click();
  await q("#fx-list").press("Shift+Enter");
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/hello");
  ok(!(await q(".fx-empty-acts [data-e=paste]").isDisabled()), "keyboard Open inside lands in the stem");
  await q(".fx-empty-acts [data-e=paste]").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "bytes" && w.segs.join("/") === "hello/hello.md"));
  ok(true, "paste creates a child under the stem");

  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await page.evaluate(() => {
    const el = document.querySelector("#desk .fx-row[data-n='abc.txt']");
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: r.x + 8, clientY: r.y + 8, pointerId: 1 }));
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.x + 8, clientY: r.y + 8 }));
  });
  await q(".fx-menu button").filter({ hasText: "Open inside" }).waitFor({ timeout: 5000 });
  ok(true, "contextmenu opens the menu with Open inside");
  await q(".fx-menu button").filter({ hasText: "Open inside" }).click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/abc");

  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q("#fx-star").click();
  await page.waitForFunction(() => window.__store.marks.some((m) => m.ref === "/"));
  ok(true, "star bookmarks the current location");
  await q("#fx-star").click();
  await page.waitForFunction(() => !window.__store.marks.some((m) => m.ref === "/"));
  ok(true, "star again removes it");
  await q("#fx-bbar button").filter({ hasText: "old" }).click({ button: "right" });
  await q(".fx-menu button").filter({ hasText: "Remove" }).click();
  await page.waitForFunction(() => !window.__store.marks.some((m) => m.ref === "/hub/old"));
  ok(true, "right-click removes a bookmark");

  const hist = await page.evaluate(() => window.__store.local[JSON.stringify(["filer", "history"])]);
  ok(Array.isArray(hist) && hist.some((h) => h.ref === "/hub") && hist.some((h) => /^https:/.test(h.ref)), "history keeps EUS paths and URLs");

  await q("#fx-q").fill("");
  await q("#fx-addr").fill("/empty");
  await q("#fx-addr").press("Enter");
  await q(".fx-empty").waitFor({ timeout: 8000 });
  await page.evaluate(() => {
    window.__store.local[JSON.stringify(["filer", "new"])] = { type: "md", via: "ipfs", sign: "now", folders: ["notes", "hello"], templates: ["note"] };
  });
  const types = [["text", "Text"], ["md", "Markdown"], ["json", "JSON"], ["dir", "Folder"], ["link", "Link"], ["upload", "Upload file(s)"], ["template", "From template"]];
  for (const [w, h, tag] of [[390, 844, "390x844"], [1280, 800, "1280x800"]]) {
    await page.setViewportSize({ width: w, height: h });
    await q("#fx-new").click();
    await q(".fx-sheet").waitFor({ timeout: 8000 });
    await q(".fx-sheet [data-folders] button[title='/notes']").waitFor({ timeout: 5000 });
    const folderRow = await q(".fx-sheet [data-folders]").evaluate((e) => e.innerText + " " + [...e.querySelectorAll("button")].map((b) => b.title).join(" ")); // names are shown, the whole address is under each
    const tplRow = await q(".fx-sheet [data-templates]").innerText();
    ok(/Recent folders/.test(folderRow) && /\/notes/.test(folderRow) && /\/hello/.test(folderRow), "recent folders " + tag);
    ok(/Templates/.test(tplRow) && /Note/.test(tplRow), "template chips " + tag);
    ok(await q('#fx-new-via input[data-via-k="ipfs"]').isChecked(), "last distribution stays in the field " + tag);
    await page.screenshot({ path: shot + "/new-chips-" + tag + ".png" });
    for (const [id] of types) {
      await q(`.fx-sheet [data-type="${id}"]`).click();
      await page.screenshot({ path: shot + "/new-" + id + "-" + tag + ".png" });
    }
    await q(".fx-sheet [data-x]").first().click();
    await q(".fx-empty").click({ button: "right" });
    await q(".fx-menu button").filter({ hasText: "New…" }).waitFor({ timeout: 5000 });
    const bg = await q(".fx-menu").innerText();
    ok(/Paste/.test(bg) && /Upload/.test(bg) && /Refresh/.test(bg) && /Properties of folder/.test(bg) && !/Select text/.test(bg), "background menu " + tag);
    await page.screenshot({ path: shot + "/bg-menu-" + tag + ".png" });
    await q(".fx-menu button").filter({ hasText: "Refresh" }).click();
  }
  await page.evaluate(() => {
    const el = document.querySelector("#desk .fx-empty");
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.x + 8, clientY: r.y + 8 }));
  });
  await q(".fx-menu button").filter({ hasText: "New…" }).waitFor({ timeout: 5000 });
  ok(true, "contextmenu on empty folder opens New");
  await q(".fx-menu button").filter({ hasText: "Refresh" }).click();

  await q("#fx-new").click();
  await q(".fx-sheet [data-type=text]").click();
  await q("#fx-new-name").fill("bad/name");
  await page.waitForFunction(() => /cannot contain/.test((document.querySelector("#desk #fx-new-warn") || {}).textContent || ""));
  ok(await q("#fx-new-go").isDisabled(), "invalid characters block create");
  await q("#fx-new-name").fill("");
  await q(".fx-sheet [data-type=json]").click();
  await q("#fx-new-body").fill("{");
  await page.waitForFunction(() => /JSON/.test((document.querySelector("#desk #fx-new-json") || {}).textContent || ""));
  ok(await q("#fx-new-go").isDisabled(), "invalid JSON blocks create");
  await q("#fx-new-body").fill('{"a":1}');
  await page.waitForFunction(() => (document.querySelector("#desk #fx-new-json") || {}).textContent === "");
  ok(/Children of this file live in \/empty\/untitled\//.test(await q("#fx-new-stem").innerText()), "stem folder is shown beside the file");
  await q('.fx-sheet [data-sign-v="draft"]').click();
  await page.waitForFunction(() => /\/activity\//.test((document.querySelector("#desk #fx-new-path") || {}).textContent || "") && /filer\/drafts\//.test((document.querySelector("#desk #fx-new-path") || {}).textContent || ""));
  ok(!(await q("#fx-new-go").isDisabled()), "a valid draft can be saved");
  await q("#fx-new-go").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "text" && /\/filer\/drafts\/untitled\.json$/.test(w.segs.join("/"))));
  ok(true, "draft stays under activity");
  ok(!(await page.evaluate(() => window.__store.calls.some((c) => c[0] === "carry.publish" && c[1] && c[1].path && c[1].path.join("/").includes("drafts")))), "a draft is not distributed");

  await q("#fx-new").click();
  await q(".fx-sheet [data-type=text]").click();
  await q("#fx-new-name").fill("hello");
  await q("#fx-new-desc").fill("A note");
  await q('.fx-sheet [data-sign-v="now"]').click();
  if (!(await q('#fx-new-via input[data-via-k="peers"]').isChecked())) await q('#fx-new-via input[data-via-k="peers"]').check();
  if (await q('#fx-new-via input[data-via-k="ipfs"]').isChecked()) await q('#fx-new-via input[data-via-k="ipfs"]').uncheck();
  await q("#fx-new-go").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "text" && w.segs.join("/") === "empty/hello.txt" && w.meta && w.meta.mime === "text/plain" && w.meta.description === "A note"));
  await page.waitForFunction(() => window.__store.calls.some((c) => c[0] === "carry.publish" && c[1] && (Array.isArray(c[1].via) ? c[1].via.includes("peers") : c[1].via === "peers") && c[1].path && c[1].path.join("/") === "empty/hello.txt"));
  ok(true, "sign now writes the file and distributes it");
  await q(".fx-imp button").filter({ hasText: "Close" }).click();
  const prefs = await page.evaluate(() => window.__store.local[JSON.stringify(["filer", "new"])]);
  ok(prefs && prefs.type === "text" && (Array.isArray(prefs.via) ? prefs.via.includes("peers") : prefs.via === "peers") && prefs.folders && prefs.folders[0] === "empty", "recent type, folder and distribution are remembered");

  await q("#fx-new").click();
  await q(".fx-sheet [data-type=link]").click();
  await q("#fx-new-url").fill("https://example.com/paper.html");
  await q("#fx-new-name").fill("paper.html");
  await q('.fx-sheet [data-sign-v="now"]').click();
  await q("#fx-new-go").click();
  await page.waitForFunction(() => window.__store.calls.some((c) => c[0] === "carry.import" && c[1] && c[1].url === "https://example.com/paper.html" && c[1].path && c[1].path.join("/") === "empty/paper.html"));
  ok(true, "a link is carried in with carry.import");
  await q(".fx-imp button").filter({ hasText: "Close" }).click();

  await q("#fx-new").click();
  await q(".fx-sheet [data-type=dir]").click();
  await q("#fx-new-name").fill("Box");
  await q('.fx-sheet [data-sign-v="now"]').click();
  await q("#fx-new-go").click();
  await page.waitForFunction(() => window.__store.writes.some((w) => w.kind === "dir" && w.segs.join("/") === "empty/Box"));
  ok(true, "a folder is created on the destination path");

  await q("#fx-home").click();
  await page.waitForFunction(() => document.querySelector("#desk #fx-addr").value === "/");
  await q("#fx-q").fill("");
  await q("#fx-addr").fill("hello");
  await q("#fx-addr").press("Enter");
  await page.waitForFunction(() => document.querySelector("#desk #fx-q").value === "hello");
  ok(await q(".fx-row").count() === 1 && await q(".fx-row[data-n='hello.md']").count() === 1, "other words filter the current folder");

  await page.evaluate(() => {
    document.getElementById("desk").remove();
    const root = document.createElement("div");
    root.id = "pick";
    root.style.cssText = "height:700px";
    document.body.appendChild(root);
    const pub = "cd".repeat(32);
    const kernel = window.__make();
    kernel.id = { pubHex: pub, traceid: "me@test" };
    window.__fn(kernel, root, window.__LT, { pick: { mode: "file", resolve() {} } });
  });
  const p = (sel) => page.locator("#pick " + sel);
  await p(".fx-row[data-n='hello.md']").waitFor({ timeout: 8000 });
  await p(".fx-row[data-n='hello.md']").click();
  await p("#fx-addr").fill("https://example.com/nope");
  await p("#fx-addr").press("Enter");
  await page.waitForTimeout(250);
  ok(await p(".fx-read").count() === 0 && (await p("#fx-addr").inputValue()) === "/", "pick mode stays on EUS paths");
  ok(await p(".fx-row.sel").count() === 1, "a pasted URL does not clear the pick selection");
  await p("#fx-addr").fill("/hub");
  await p("#fx-addr").press("Enter");
  await page.waitForFunction(() => document.querySelector("#pick #fx-addr").value === "/hub");
  ok(true, "pick mode still opens EUS paths");
} catch (e) {
  fail++;
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
for (const e of errors) console.error("pageerror:", e);
ok(!errors.length, "no page errors");
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
