// node test/consense.mjs — ConSense launcher: extensionless child nodes load from the signed tree,
// tabs switch, Setting shows builtin/mainstream/rising, a child hash change reloads only that screen.
import { readFileSync, mkdirSync } from "fs";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const bodyOf = (rel) => {
  const s = readFileSync(new URL("../" + rel, import.meta.url), "utf8");
  return s.slice(s.indexOf("{", s.indexOf("function")) + 1, s.lastIndexOf("}"));
};
const launcher = bodyOf("hub/poc/consense.js");
const home = bodyOf("hub/poc/consense/home.js");
const setting = bodyOf("hub/poc/consense/setting.js");
const shot = "/tmp/linetree-consense-shots";
mkdirSync(shot, { recursive: true });
let fail = 0;
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent("<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id=app></div>");
  await page.evaluate(({ launcher, home, setting }) => {
    const S = { src: { home, setting }, hash: { home: "h1", setting: "s1" }, watchers: [], calls: [] };
    window.__S = S;
    const key = (p) => p.join("/");
    const kernel = {
      id: { pubHex: "ab".repeat(32) },
      call: async (name, params) => {
        S.calls.push([name, params]);
        if (name === "pkg.rising") return { rows: [{ name: "Atlas", version: "2", hash: "r1", recent: 3, votes: 4, path: ["hub", "poc", "atlas"] }] };
        if (name === "pkg.track") return null;
        if (name === "pkg.versions") return {
          main: { hash: "m1", version: "1.1", votes: 2 },
          localOnly: [],
          versions: [
            { hash: "m1aaaaaaaaaaaa", version: "1.1", votes: 2, recent: 0, main: true, pubs: [] },
            { hash: "b1bbbbbbbbbbbb", version: "1.0", votes: 0, builtin: 200, builtinCount: 1, runsHere: true, pubs: [] },
            { hash: "r2cccccccccccc", version: "1.2", votes: 1, recent: 1, isRising: true, pubs: [] },
          ],
        };
        return null;
      },
      db: {
        verdict: async (p) => ({ hash: S.hash[p[p.length - 1]] || "" }),
        resolveText: async (p) => S.src[p[p.length - 1]] ?? null,
        watch: (_p, fn) => { S.watchers.push(fn); return () => {}; },
        endorse: async () => {},
        remove: async () => {},
      },
    };
    const LT = { ui: { lang: "en" } };
    new Function("kernel", "container", "LT", "target", launcher)(kernel, document.querySelector("#app"), LT, null);
  }, { launcher, home, setting });

  await page.getByText("ConSense · Home").waitFor({ timeout: 5000 });
  ok(await page.getByText("Atlas", { exact: true }).isVisible(), "Home renders rising rows from pkg.rising");
  ok((await page.locator(".cs-mod-badge").textContent()).includes("#h1"), "badge shows the Home child hash");

  await page.locator("button[data-tab=setting]").click();
  await page.getByText("ConSense · Setting").waitFor({ timeout: 5000 });
  const txt = await page.locator(".cs-slot").textContent();
  ok(txt.includes("mainstream") && txt.includes("built-in ABI 200") && txt.includes("rising +1"), "Setting tags mainstream, builtin, rising");
  ok(txt.includes("Mainstream: v1.1"), "mainstream header ignores the builtin copy");
  await page.screenshot({ path: shot + "/setting.png" });

  await page.evaluate(() => {
    const S = window.__S;
    S.src.setting = S.src.setting.replace("ConSense · Setting", "ConSense · Setting v2");
    S.hash.setting = "s2";
    for (const w of S.watchers) w();
  });
  await page.getByText("ConSense · Setting v2").waitFor({ timeout: 5000 });
  ok((await page.locator(".cs-mod-badge").textContent()).includes("#s2"), "child hash change reloads only that screen");

  await page.locator("button[data-tab=home]").click();
  await page.getByText("ConSense · Home").waitFor({ timeout: 5000 });
  ok((await page.locator(".cs-mod-badge").textContent()).includes("#h1"), "Home keeps its cached module");
  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
} finally {
  await browser.close();
}
console.log(JSON.stringify({ ok: fail === 0, failed: fail, shot }));
process.exit(fail ? 1 : 0);
