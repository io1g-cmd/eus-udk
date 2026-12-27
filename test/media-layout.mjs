// node test/media-layout.mjs — pure layout: modes, canvas, virtualization, quality, low-cost, relay tree.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
(0, eval)(readFileSync(join(root, "core/media.js"), "utf8"));

const L = globalThis.LT.Media.Layout;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const box = { w: 1280, h: 720 };
const person = (id, o) => Object.assign({ id, cam: true, talking: false, pinned: false, share: false, me: false }, o);
const area = (t) => t.w * t.h;
const overlap = (a, b) => a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1 && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
const byId = (lay) => new Map(lay.tiles.map((t) => [t.id, t]));

ok(L && L.TREE_AT === 8 && L.TREE_DEGREE === 3, "tree threshold is 8, degree 3");

{
  const lay = L.place({ people: [person("me", { me: true })], box, mode: "auto" });
  ok(lay.mode === "solo" && lay.tiles.length === 1 && lay.tiles[0].w === box.w && lay.tiles[0].h === box.h, "alone fills the stage");
}

{
  const lay = L.place({ people: [person("a"), person("me", { me: true })], box, mode: "auto", vMax: 4 });
  const m = byId(lay);
  ok(lay.mode === "pip", "1:1 is them full and me in the corner");
  ok(m.get("a").w === box.w && m.get("a").h === box.h && m.get("a").q === 2, "the other person is full quality");
  ok(m.get("me").pip && m.get("me").w < 200 && m.get("me").z > m.get("a").z, "me is a small tile above them");
}

{
  const people = ["a", "b", "c"].map((id) => person(id)).concat([person("me", { me: true })]);
  const lay = L.place({ people, box, mode: "auto", vMax: 4, dpr: 2 });
  ok(lay.mode === "grid" && lay.tiles.length === 4 && lay.omitted === 0, "up to four people share an equal grid");
  const areas = lay.tiles.map(area);
  ok(Math.max(...areas) - Math.min(...areas) < Math.min(...areas) * 0.05, "grid tiles are the same size");
  ok(!lay.tiles.some((t, i) => lay.tiles.some((u, j) => j > i && overlap(t, u))), "grid tiles do not overlap");
  ok(lay.tiles.every((t) => t.q === 2), "large grid tiles are full quality inside the quota");
}

{
  const people = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => person(id)).concat([person("me", { me: true })]);
  const phone = { w: 390, h: 700 };
  const lay = L.place({ people, box: phone, mode: "auto", vMax: 4 });
  const focus = lay.tiles.find((t) => t.focus);
  const rest = lay.tiles.filter((t) => t !== focus && t.id !== "+");
  ok(lay.mode === "speaker" && focus && focus.w > rest[0].w * 1.4, "more than four uses a large focus and a strip");
  ok(lay.more && lay.more.n > 0 && lay.omitted > 0, "the rest collapse into +N");
  ok(focus.q === 2 && rest.filter((t) => t.q > 0).length <= 4, "quota keeps full video on the focus");
}

{
  const people = [person("a"), person("b", { pinned: true }), person("me", { me: true })];
  const lay = L.place({ people, box, mode: "auto", vMax: 4 });
  ok(lay.mode === "speaker" && lay.focus === "b" && lay.tiles.find((t) => t.id === "b").focus, "a pin takes the focus even in a small call");
}

{
  const people = [person("a", { share: true }), person("me", { me: true })];
  const lay = L.place({ people, box, mode: "auto", vMax: 2 });
  ok(lay.mode === "speaker" && lay.focus === "a" && byId(lay).get("a").q === 2, "a share takes the focus at full quality");
}

{
  const people = ["a", "b", "c", "d", "e"].map((id) => person(id)).concat([person("me", { me: true })]);
  const grid = L.place({ people, box, mode: "grid", vMax: 8 });
  const speaker = L.place({ people, box, mode: "speaker", vMax: 8 });
  ok(grid.mode === "grid" && grid.tiles.length === 6, "grid mode shows everyone when they fit");
  ok(speaker.mode === "speaker" && speaker.tiles.some((t) => t.focus), "speaker mode keeps a focus");
}

{
  const custom = { tiles: { a: { x: 0.1, y: 0.2, w: 0.4, h: 0.5, z: 4 }, me: { x: 0.6, y: 0.1, w: 0.3, h: 0.4, z: 1 } } };
  const lay = L.place({ people: [person("a"), person("me", { me: true })], box, mode: "canvas", custom, vMax: 2 });
  const a = byId(lay).get("a"), me = byId(lay).get("me");
  ok(lay.mode === "canvas" && Math.abs(a.x - 128) < 2 && Math.abs(a.y - 144) < 2 && a.z === 4 && me.z === 1, "canvas uses saved rectangles and stacking order");
  const back = L.norm(lay.tiles, box);
  const again = L.place({ people: [person("a"), person("me", { me: true })], box, mode: "canvas", custom: back, vMax: 2 });
  const a2 = byId(again).get("a");
  ok(Math.abs(a2.x - a.x) <= 2 && Math.abs(a2.w - a.w) <= 2, "a saved layout round-trips through normalized presets");
}

{
  const snapped = L.snap({ id: "a", x: 5, y: 40, w: 200, h: 120 }, [], box, 8);
  ok(snapped.x === 0 && snapped.guides.length === 1, "snap pulls a tile to the stage edge and reports a guide");
  const beside = L.snap({ id: "b", x: 204, y: 40, w: 200, h: 120 }, [{ id: "a", x: 0, y: 40, w: 200, h: 120 }], box, 8);
  ok(beside.x === 200, "snap aligns a tile to its neighbour");
}

{
  const people = [];
  for (let i = 0; i < 50; i++) people.push(person("p" + i, { talking: i === 3, pinned: i === 7 }));
  people.push(person("me", { me: true }));
  const top = L.place({ people, box: { w: 800, h: 600 }, mode: "grid", vMax: 6, scroll: 0 });
  ok(top.virtual && top.tiles.length < 30 && top.omitted > 20, "a long grid renders only the visible rows");
  const ids = new Set(top.tiles.map((t) => t.id));
  const bottom = L.place({ people, box: { w: 800, h: 600 }, mode: "grid", vMax: 6, scroll: top.contentH });
  ok(bottom.tiles.some((t) => !ids.has(t.id)), "scrolling the grid brings the later people on screen");
  ok(top.tiles.every((t) => t.y < 600 + 200), "visible tiles sit in the first viewport plus one row");
}

{
  const people = ["a", "b", "c", "d"].map((id) => person(id, { talking: id === "b" })).concat([person("me", { me: true })]);
  const lay = L.place({ people, box, mode: "grid", low: true, vMax: 8, dpr: 2 });
  const q = byId(lay);
  ok(lay.tiles.every((t) => t.q <= 1), "low-cost never asks for full video");
  ok(q.get("b").q === 1 && q.get("a").q === 0 && q.get("c").q === 0, "low-cost keeps a thumbnail on the speaker and avatars on the rest");
  ok(q.get("me").q === 1, "my own picture stays a thumbnail while saving data");
}

{
  const people = ["a", "b", "c", "d", "e", "f"].map((id) => person(id)).concat([person("me", { me: true })]);
  const lay = L.place({ people, box, mode: "speaker", vMax: 1 });
  const remote = lay.tiles.filter((t) => !t.me && t.q > 0);
  ok(remote.length === 1 && remote[0].focus && remote[0].q === 2, "with one video slot the focus still gets full quality");
}

{
  const lay = L.place({ people: [person("a", { cam: false }), person("me", { me: true, cam: false })], box, mode: "auto", vMax: 4 });
  ok(lay.tiles.every((t) => t.q === 0), "cameras off means no video decode");
}

{
  const lay = L.place({ people: [person("a", { talking: true }), person("me", { me: true })], box, mode: "auto", mini: true, vMax: 4 });
  ok(lay.mode === "mini" && lay.tiles.length === 1 && lay.tiles[0].q <= 1, "the minimized call is one thumbnail");
}

{
  const ids = Array.from({ length: 50 }, (_, i) => "n" + String(i).padStart(2, "0"));
  const t = L.tree(ids, 3);
  ok(t.root === ids[0] && t.parent[ids[0]] == null, "the first id is the relay root");
  let maxKids = 0, seen = 0;
  const walk = (id) => { seen++; maxKids = Math.max(maxKids, t.kids[id].length); for (const k of t.kids[id]) walk(k); };
  walk(t.root);
  ok(seen === 50 && maxKids <= 3, "every person is in the tree and nobody has more than 3 children");
  ok(ids.slice(1).every((id) => t.parent[id] && t.kids[t.parent[id]].includes(id)), "each person has exactly one parent");
  const links = new Set();
  for (const id of ids) {
    if (t.parent[id]) links.add([t.parent[id], id].sort().join());
    ok((t.parent[id] ? 1 : 0) + t.kids[id].length <= 4, "structural degree stays within parent + 3 children for " + id);
  }
  ok(links.size === 49, "the relay is a tree, not a mesh");
}

{
  ok(JSON.stringify(L.stageOrder(["a", "b", "c"], ["c", "nope", "a"])) === JSON.stringify(["c", "a", "b"]), "a viewer's stage order keeps known people and appends the rest");
  ok(JSON.stringify(L.stageOrder(["a", "b"], null)) === JSON.stringify(["a", "b"]), "no saved order leaves the stage as it arrived");
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
