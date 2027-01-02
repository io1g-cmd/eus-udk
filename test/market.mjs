// node test/market.mjs — Market: matching by meaning/place/route/time/price, many-party plans,
// orders on menus, hidden menus, deals across nodes, reputation, focus shards, junk bounds.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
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
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function node(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}
/** Hand-carry every claim under a prefix from one node to another, as Port would. */
async function carry(from, to, prefix) {
  const list = [];
  await from.ledger.each(prefix, (c) => { list.push(c); });
  for (const c of list) {
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) await to.blobs.put(b);
    }
    await to.ledger.merge(c);
  }
  await sleep(30);
}
const M = (k, m, p) => k.call("market." + m, p);
const HK = {
  central: { lat: 22.2819, lng: 114.1582, label: "Central" },
  admiralty: { lat: 22.2795, lng: 114.1650, label: "Admiralty" },
  wanchai: { lat: 22.2770, lng: 114.1720, label: "Wan Chai" },
  tsimshatsui: { lat: 22.2988, lng: 114.1722, label: "Tsim Sha Tsui" },
  tungchung: { lat: 22.2890, lng: 113.9410, label: "Tung Chung" },
  airport: { lat: 22.3080, lng: 113.9185, label: "Airport" },
  taipei: { lat: 25.0330, lng: 121.5654, label: "Taipei" },
};

async function main() {
  // ---- words -------------------------------------------------------------------------------
  const w = LT.Market.tokens("我需要有人消滅外星人 Delivering pizzas");
  ok(w.includes("外星") && w.includes("星人") && w.includes("外星人"), "CJK bigrams + short phrase");
  ok(w.includes("deliver") && w.includes("pizza"), "latin words stem");
  ok(!w.includes("需要") && !w.includes("我需") && w.includes("消滅"), "fillers cut the run, content stays");

  const S = await node("shop"), E = await node("eater"), R = await node("rider"), D = await node("driver"), P = await node("passenger"), X = await node("spam");
  ok(!!(S.svcList().market || []).includes("match"), "market service mounted");
  const doc = await S.trust.readPolicyDoc();
  ok(Array.isArray(doc.market) && doc.market[0] === LT.Market.DEFAULT_LAW, "market law ensured");

  // ---- the meter ---------------------------------------------------------------------------
  const okm = await M(S, "meter", { ask: { price: { amt: 100, flex: 0.1 } }, offer: { price: { amt: 105, flex: 0.1 } } });
  ok(okm.status === "ok" && okm.deal >= 94.5 && okm.deal <= 110, "overlap meets inside both bands");
  const near = await M(S, "meter", { ask: { price: { amt: 100, flex: 0 } }, offer: { price: { amt: 120, flex: 0 } } });
  ok(near.status === "near" && near.gap > 0 && near.fit > 0, "a small gap is near");
  const far = await M(S, "meter", { ask: { price: { amt: 100, flex: 0 } }, offer: { price: { amt: 200, flex: 0 } } });
  ok(far.status === "far" && far.fit === 0, "a wide gap never meets");
  const perKm = await M(S, "meter", { ask: { price: { amt: 100 }, route: { a: HK.central, b: HK.airport } }, offer: { price: { amt: 4, per: "km" } } });
  ok(perKm.offer > 80 && perKm.offer < 200, "per-km meter runs on the trip length");

  // ---- placeless, any language ---------------------------------------------------------------
  const alien = await M(D, "post", { side: "offer", title: "外星人驅逐 alien extermination", text: "專業處理外星人入侵，遠程或到場", price: { amt: 5000 } });
  ok(alien.path[1] === "~" && alien.remote, "placeless offer files in ~");
  const alienShards = alien.path && (await D.call("market.get", { key: alien.key })).path;
  ok(!!alienShards, "get by key");
  await carry(D, P, "market");
  const want = await M(P, "post", { side: "ask", title: "求消滅外星人", text: "後院有外星人", price: { amt: 4800, flex: 0.1 } });
  const hits = await M(P, "match", { key: want.key });
  ok(hits.length && hits[0].card.key === alien.key, "an alien bounty finds the exterminator");
  ok(hits[0].fit.price.status === "ok", "price bands overlap");
  const draft = await M(P, "match", { draft: { side: "ask", text: "alien problem" } });
  ok(draft.some((h) => h.card.key === alien.key), "a draft matches while typing");

  // ---- menus, hidden menus ------------------------------------------------------------------
  await M(S, "shopPut", { id: "noodles", title: "Noodles", cur: "HKD", items: [
    { id: "beef", name: "Beef brisket noodles 牛腩麵", price: 58, groups: [
      { id: "size", label: "Size", min: 1, max: 1, opts: [{ id: "reg", label: "Regular" }, { id: "big", label: "Large", delta: 10 }] },
      { id: "add", label: "Add", min: 0, max: 2, opts: [{ id: "egg", label: "Egg", delta: 6 }, { id: "chili", label: "Chili oil", delta: 0, groups: [
        { id: "heat", label: "Heat", min: 1, max: 1, opts: [{ id: "mild", label: "Mild" }, { id: "hot", label: "Hot", delta: 2 }] },
      ] }] },
    ] },
    { id: "wonton", name: "Wonton noodles 雲吞麵", price: 48 },
  ] });
  await M(S, "shopPut", { id: "vip", title: "Chef's table", gate: "vip", items: [{ id: "abalone", name: "Abalone noodles", price: 388 }] });
  const fence = await S.trust.pathTagsFor(["profile", S.id.traceid, S.id.pubHex, "shop", "vip"]);
  ok(fence && fence.tags.length === 1 && fence.tags[0].tag === "vip", "a gated section is fenced to its tag");
  const shop = await M(S, "shop", {});
  ok(shop.length === 2, "owner sees every section");
  const q = await M(S, "price", { sections: shop, cart: [{ section: "noodles", item: "beef", qty: 2, picks: ["size:big", "add:chili", "add:chili>heat:hot"] }] });
  ok(q.total === 140 && !q.errors.length, "nested options price up (58+10+2)×2");
  const bad = await M(S, "price", { sections: shop, cart: [{ section: "noodles", item: "beef", picks: ["add:egg"] }] });
  ok(bad.errors.length > 0, "a required choice left out is caught");

  const shopOffer = await M(S, "post", { side: "offer", title: "Noodle shop 麵家", text: "Hong Kong noodles, brisket, wonton", at: HK.central, r: 6, menu: true, needs: ["carry"] });
  ok(shopOffer.menu && shopOffer.menu.length === 1 && shopOffer.menu[0].id === "noodles", "offer carries the public menu, not the hidden one");
  ok(shopOffer.path[1] === "g" + LT.Market.geohash(HK.central.lat, HK.central.lng, 4), "located offer files in its cell");

  const riderOffer = await M(R, "post", { side: "offer", role: "carry", title: "Rider 外賣 delivery motorbike", text: "food delivery deliver", at: HK.admiralty, r: 10, price: { amt: 6, per: "km", flex: 0.3 } });

  // ---- many hands -----------------------------------------------------------------------------
  for (const [a, b] of [[S, E], [R, E], [S, R], [R, S]]) await carry(a, b, "market");
  const dinner = await M(E, "post", { side: "ask", title: "Dinner noodles", text: "brisket noodles", at: HK.wanchai, price: { amt: 90, flex: 0.2 },
    roles: [{ role: "make", need: "brisket noodles", share: 0.75 }, { role: "carry", need: "deliver food", from: "prev", to: "me", share: 0.25 }] });
  const plan = await M(E, "plan", { key: dinner.key });
  ok(plan.bundles.length > 0, "a plan exists");
  const b0 = plan.bundles[0];
  ok(b0 && b0.legs.length === 2 && b0.legs[0].card.author.pub === S.id.pubHex && b0.legs[1].card.author.pub === R.id.pubHex, "shop then rider");

  // ---- an order on a menu, a delivery leg, a deal across nodes --------------------------------
  const order = await M(E, "bid", { re: shopOffer.key, cart: [{ section: "noodles", item: "beef", qty: 1, picks: ["size:reg"] }], fee: 20,
    at: { lat: 22.27712, lng: 114.17223 }, note: "Flat 12B, ring twice" });
  ok(order.price && order.price.amt === 78, "order price = cart + fee");
  ok(order.at.lat === 22.277, "public order place is blurred");
  await carry(E, S, "market");
  const view = await M(S, "get", { key: shopOffer.key });
  ok(view.answers.length === 1 && view.answers[0].cart, "shop sees the order");
  const acc = await M(S, "accept", { re: shopOffer.key, bid: order.id });
  ok(acc.deal && acc.deal.step === "accepted", "shop accepts");
  ok(acc.legs.length === 1 && acc.legs[0].role === "carry" && acc.legs[0].route, "a delivery leg is posted for the rider");
  ok((await S.trust.tagsOf(E.id.pubHex)).includes("deal"), "shop links the eater under deal");
  await carry(S, E, "market");
  await sleep(50);
  ok((await E.trust.tagsOf(S.id.pubHex)).includes("deal"), "eater links back on seeing the accept");
  for (let i = 0; i < 100 && !(await M(E, "deals")).some((v) => v.drop); i++) await sleep(20);
  await carry(E, S, "profile");
  const sDeals = await M(S, "deals");
  ok(sDeals.length === 1 && sDeals[0].drop && sDeals[0].drop.lat === 22.27712 && sDeals[0].note.includes("12B"), "exact drop reaches the shop privately");
  ok((await E.trust.readPolicyDoc())[["profile", E.id.traceid, E.id.pubHex, "to", S.id.traceid, S.id.pubHex, "deal"].join("\n")], "deal lane law");

  await carry(S, R, "market");
  const legHits = await M(R, "match", { key: riderOffer.key });
  ok(legHits.some((h) => h.card.key === acc.legs[0].key), "the rider sees the leg");
  const riderBid = await M(R, "bid", { re: acc.legs[0].key, text: "10 min", price: { amt: 20 } });
  await carry(R, S, "market");
  await M(S, "accept", { re: acc.legs[0].key, bid: riderBid.id });
  await carry(S, R, "market");
  await carry(S, R, "profile");
  await sleep(50);
  const rDeals = await M(R, "deals");
  ok(rDeals.length === 1 && rDeals[0].drop && rDeals[0].drop.lat === 22.27712, "the drop is handed on to the rider");

  await M(E, "say", { key: shopOffer.key, text: "on my way down" });
  await carry(E, S, "profile");
  const msgs = await M(S, "talk", { key: shopOffer.key });
  ok(msgs.length === 1 && !msgs[0].me && msgs[0].text === "on my way down", "deal chat");

  await M(S, "step", { key: shopOffer.key, step: "underway" });
  await carry(S, E, "profile");
  ok((await M(E, "deals"))[0].step === "underway", "steps meet");
  await M(E, "rate", { key: shopOffer.key, rate: 5, text: "hot and fast" });
  await carry(E, P, "market");
  await carry(S, P, "market");
  const rep = await M(P, "reputation", { pub: S.id.pubHex });
  ok(rep.n === 1 && rep.avg === 5, "a third node sees a verifiable rating");
  ok((await M(S, "status")).learned > 0, "accepted deals teach this device");

  // ---- rides --------------------------------------------------------------------------------
  const drive = await M(D, "post", { side: "offer", role: "ride", title: "順風車 Central → Airport", text: "seat car ride", route: { a: HK.central, b: HK.airport, detour: 4 },
    when: { from: Date.now(), to: Date.now() + 3 * 3.6e6 }, price: { amt: 60, per: "seat" }, cap: 3 });
  ok(drive.path.length === 3 && drive.path[1].startsWith("g"), "a route files in a cell");
  await carry(D, P, "market");
  const ride = await M(P, "post", { side: "ask", role: "ride", title: "ride to Tung Chung", text: "car seat", route: { a: HK.admiralty, b: HK.tungchung },
    when: { from: Date.now() + 3600000, to: Date.now() + 7200000 }, price: { amt: 80 } });
  ok((await M(P, "match", { key: ride.key })).some((h) => h.card.key === drive.key), "a passenger along the way meets the driver");
  const back = await M(P, "post", { side: "ask", role: "ride", title: "ride to Central", text: "car seat", route: { a: HK.tungchung, b: HK.admiralty }, price: { amt: 80 } });
  ok(!(await M(P, "match", { key: back.key })).some((h) => h.card.key === drive.key), "the wrong direction does not");
  const taipei = await M(P, "post", { side: "ask", title: "brisket noodles", at: HK.taipei });
  await carry(S, P, "market");
  ok(!(await M(P, "match", { key: taipei.key })).some((h) => h.card.author.pub === S.id.pubHex), "a shop in another city is out of reach");

  // ---- feed ---------------------------------------------------------------------------------
  const board = await M(E, "feed", { near: HK.wanchai, km: 10 });
  ok(board.items.some((c) => c.key === shopOffer.key) && board.items.every((c) => c.dist == null || c.dist <= 25), "nearby board");
  const offersOnly = await M(E, "feed", { side: "offer", q: "noodles" });
  ok(offersOnly.items.length && offersOnly.items.every((c) => c.side === "offer"), "board by side and words");

  // ---- place scope --------------------------------------------------------------------------
  const mars = await M(S, "post", { side: "offer", title: "noodle cart", text: "noodles", at: { lat: 22.3, lng: 114.2, label: "火星東城", city: "Hong Kong" } });
  await carry(S, E, "market");
  const byName = await M(E, "feed", { place: "火星東城", remote: false });
  ok(byName.items.some((c) => c.key === mars.key) && byName.items.every((c) => LT.Place.named(c, "火星東城")), "a community name scopes the board by that name");
  const wide = await M(E, "feed", { near: HK.taipei, km: 1000 });
  ok(wide.items.some((c) => c.key === shopOffer.key), "a 1000 km reach takes in the next city");
  const pl = await M(E, "places", { at: HK.wanchai, km: 300 });
  ok(pl.some((p) => p.name === "火星東城" && p.km < 5) && pl.some((p) => p.kind === "city" && p.name === "Hong Kong") && !pl.some((p) => LT.Place.generic(p.name)), "places: community names and cities, near first, no generic pins");
  { const at = { lat: 4.5, lng: 137.4, space: "mars" }, m = await M(E, "post", { side: "offer", kind: "goods", title: "Rover wheel", at, price: { amt: 3, cur: "TP" } }), f = async (near, km) => (await M(E, "feed", { near, km, remote: false, limit: 50 })).items.some((x) => x.title === "Rover wheel"); ok(/~at-mars/.test(JSON.stringify(m)) && await f({ lat: 4.5, lng: 137.5, space: "mars" }, 20) && !(await f({ lat: 4.5, lng: 137.4 }, 20)), "a market on Mars is near on Mars, and not at the same numbers on Earth"); }
  const sc = LT.Place.scope({ name: "火星東城", at: { lat: 22.3, lng: 114.2 }, km: 2 });
  ok(LT.Place.match(sc, { at: { lat: 22.301, lng: 114.201 } }) && LT.Place.match(sc, { at: { lat: 40, lng: 0, label: "火星東城北門" } }) && !LT.Place.match(sc, { at: HK.taipei }), "a named scope takes its region or its name");
  ok(LT.Place.match(LT.Place.scope({}), {}) && !LT.Place.match(LT.Place.scope({ me: true, km: 3, at: HK.central }), {}), "anywhere takes all; a reach drops placeless");
  ok(LT.Place.query(LT.Place.scope({ me: true, km: 30, at: HK.central }), HK.wanchai).near.lat === HK.wanchai.lat, "near me follows where the device is");

  // ---- junk ---------------------------------------------------------------------------------
  for (let i = 0; i < 50; i++) await M(X, "post", { side: "offer", title: "cheap cheap cheap " + i, text: "buy now" });
  await carry(X, E, "market");
  const xs = (await M(E, "feed", { q: "cheap", limit: 100 })).items.filter((c) => c.author.pub === X.id.pubHex);
  ok(xs.length > 0 && xs.length <= 40, "one author cannot flood another device");
  const old = await M(X, "post", { side: "ask", title: "expired wish", exp: Date.now() - 3 * 86400000 });
  await carry(X, E, "market");
  ok(!(await M(E, "feed", { q: "expired wish" })).items.some((c) => c.key === old.key), "expired intents do not show");

  // ---- focus --------------------------------------------------------------------------------
  const st = await M(E, "focus", { on: true, near: HK.wanchai, words: ["noodles"] });
  const pol = await E.trust.readPolicyDoc();
  ok(Array.isArray(pol.market) && pol.market.length === 0, "focus cuts the whole square");
  ok(pol["market\n" + "g" + LT.Market.geohash(HK.wanchai.lat, HK.wanchai.lng, 4)], "focus opens my cell");
  ok(pol["market\n~noodle"], "focus opens watched words");
  ok(st.focus && st.focus.shards > 3, "focus status");
  await M(E, "focus", { on: false });
  const pol2 = await E.trust.readPolicyDoc();
  ok(pol2.market[0] === LT.Market.DEFAULT_LAW && !Object.keys(pol2).some((x) => x.startsWith("market\n")), "focus off restores the square");

  // ---- a shift ------------------------------------------------------------------------------
  const C = await node("courier");
  const shift = await M(C, "duty", { on: true, roles: ["carry"], title: "Bike courier", area: Object.assign({ r: 8 }, HK.admiralty),
    rate: { amt: 6, per: "km", base: 15, min: 25, cur: "HKD", flex: 0.2 }, cap: 2 });
  ok(shift.on && shift.offers.carry, "going on duty posts a standing offer");
  const standing = (await M(C, "mine")).find((c) => c.key === shift.offers.carry);
  ok(standing && standing.price.base === 15 && standing.price.min === 25 && standing.at.lat === HK.admiralty.lat, "the offer carries the area and rate card");
  ok(!(await M(C, "status")).focus && (await M(C, "status")).duty, "status shows the shift");
  const parcel = await M(E, "post", { side: "ask", role: "carry", title: "Deliver a parcel", text: "small box", route: { a: HK.wanchai, b: HK.tsimshatsui }, price: { amt: 60 } });
  await carry(E, C, "market");
  const j = await M(C, "jobs", { at: HK.admiralty });
  const pj = j.find((h) => h.card.key === parcel.key);
  ok(pj && pj.job.pickupKm > 0.3 && pj.job.pickupKm < 2 && pj.job.tripKm > 1 && pj.job.fare > 0 && pj.job.minutes > 5, "a job is priced from where I stand");
  await M(C, "skip", { key: parcel.key });
  ok(!(await M(C, "jobs", { at: HK.admiralty })).some((h) => h.card.key === parcel.key), "a skipped job leaves my list");
  await M(C, "duty", { auto: { on: true, minFare: 10, maxPickupKm: 5 } });
  const box = await M(E, "post", { side: "ask", role: "carry", title: "Deliver documents", text: "envelope delivery", route: { a: HK.admiralty, b: HK.wanchai }, price: { amt: 50 } });
  await carry(E, C, "market");
  await sleep(200);
  const auto = (await M(C, "get", { key: box.key })).answers.find((a) => a.author.pub === C.id.pubHex);
  ok(auto && auto.price && auto.price.amt > 0, "auto-take answers a fitting job at the meter");
  await carry(C, E, "market");
  await M(E, "accept", { re: box.key, bid: auto.id });
  const eDeal = (await M(E, "deals")).find((v) => v.intentKey === box.key);
  ok(eDeal && /^\d{4}$/.test(eDeal.code), "the client holds a hand-off code");
  await carry(E, C, "market");
  await carry(E, C, "profile");
  await sleep(50);
  const run = await M(C, "stops", { at: HK.central });
  ok(run.length === 2 && run[0].kind === "pickup" && run[1].kind === "drop" && run[0].deal.intentKey === box.key, "the run: pickup before drop");
  ok((await M(C, "today")).active === 1, "today counts the live job");
  await M(C, "step", { key: box.key, step: "underway" });
  let refused = "";
  try { await M(C, "step", { key: box.key, step: "delivered", code: "0000" === eDeal.code ? "1111" : "0000" }); } catch (e) { refused = e.message; }
  ok(/wrong code/.test(refused), "a wrong code does not deliver");
  await M(C, "step", { key: box.key, step: "delivered", code: eDeal.code });
  ok((await M(C, "deals")).find((v) => v.intentKey === box.key).step === "delivered", "the right code delivers");
  ok(!(await M(C, "stops", { at: HK.central })).length, "a delivered job leaves the run");

  const second = await M(P, "bid", { re: shopOffer.key, cart: [{ section: "noodles", item: "wonton", qty: 1 }], at: HK.admiralty, fee: 15 });
  await carry(P, S, "market");
  const inb = await M(S, "inbox");
  ok(inb.some((x) => x.answer.id === second.id && x.intent.key === shopOffer.key), "a shop sees incoming orders");
  const third = await M(R, "bid", { re: shopOffer.key, cart: [{ section: "noodles", item: "wonton", qty: 2 }], at: HK.admiralty });
  await carry(R, S, "market");
  await M(S, "accept", { re: shopOffer.key, bid: third.id });
  const sAll = (await M(S, "deals")).filter((v) => v.intentKey === shopOffer.key);
  ok(sAll.length === 2 && sAll.some((v) => v.bid === order.id) && sAll.some((v) => v.bid === third.id), "a shop holds many orders at once");
  ok((await M(S, "get", { key: shopOffer.key })).deals.length === 2, "the offer lists its deals");
  await M(S, "decline", { re: shopOffer.key, bid: second.id });
  ok(!(await M(S, "inbox")).some((x) => x.answer.id === second.id), "a declined order leaves the queue");
  ok((await M(S, "get", { key: shopOffer.key })).answers.find((a) => a.id === second.id).declined, "and is marked declined");

  await M(C, "duty", { on: false });
  ok(!(await M(C, "mine")).some((c) => c.key === shift.offers.carry), "going off duty withdraws the offer");

  await M(P, "close", { key: want.key });
  ok(!(await M(P, "mine")).some((c) => c.key === want.key), "close withdraws");

  // ---- goods: SKUs, tiers, stock, offers, RFQ, a company and its staff ------------------------
  const Co = await node("dept-store"), Cl = await node("store-clerk"), Bu = await node("buyer"), Us = await node("second-hand"), Br = await node("brand");
  const skuOf = (secs, id) => secs[0].items[0].skus.find((x) => x.id === id);
  await M(Co, "shopPut", { id: "tees", title: "T-shirts", items: [{ id: "tee", name: "Cotton tee", price: 100, moq: 2,
    axes: [{ name: "Color", values: ["Red", "Blue"] }, { name: "Size", values: ["M", "L"] }],
    skus: [{ opts: { Color: "Red", Size: "M" }, stock: 5 }, { opts: { Color: "Red", Size: "L" }, price: 110, stock: 1 },
      { opts: { Color: "Blue", Size: "M" }, stock: 0 }, { opts: { Color: "Blue", Size: "L" }, code: "BL-L" }, { opts: { Color: "Green", Size: "M" } }],
    tiers: [{ min: 50, price: 70 }, { min: 10, price: 80 }],
    groups: [{ id: "print", label: "Print", min: 0, max: 1, opts: [{ id: "logo", label: "Logo", delta: 15 }] }] }] });
  const tees = await M(Co, "shop", {});
  const tee = tees[0].items[0];
  ok(tee.skus.length === 4 && tee.skus[0].id === "Red / M" && tee.skus[3].stock == null && tee.tiers[0].min === 10, "SKUs are named by axis values; strays drop, tiers sort");
  const pq = await M(Co, "price", { sections: tees, cart: [{ section: "tees", item: "tee", sku: "Red / L", qty: 1, picks: ["print:logo"] }, { section: "tees", item: "tee", sku: "Blue / L", qty: 11 }] });
  ok(pq.total === 985 && !pq.errors.length && pq.lines[0].sku === "Red / L", "tier on the item's whole quantity, keeping the SKU's own difference and option deltas");
  ok((await M(Co, "price", { sections: tees, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 1 }] })).errors.some((x) => /minimum order 2/.test(x)), "minimum order");
  const shortQ = await M(Co, "price", { sections: tees, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 6 }] });
  ok(shortQ.short.length === 1 && shortQ.short[0].left === 5 && shortQ.errors.some((x) => /only 5 left/.test(x)), "a stock shortfall is reported");
  ok((await M(Co, "price", { sections: tees, cart: [{ section: "tees", item: "tee", qty: 2 }] })).errors.some((x) => /choose Color · Size/.test(x)), "an item with axes needs its SKU");

  const store = await M(Co, "post", { side: "offer", title: "Department store tees", text: "cotton t-shirts", menu: true, cat: "Fashion" });
  ok(store.kind === "goods" && store.from === 100 && store.upto === 110 && store.left === 6, "a store offer is goods, priced from, with units left");
  const bike = await M(Us, "post", { side: "offer", title: "Used city bike", text: "city bike, one owner", price: { amt: 500 }, cond: "used", stock: 1, cat: "Bikes" });
  ok(bike.kind === "goods" && bike.cond === "used" && bike.left === 1 && bike.sections[0].items[0].stock === 1, "a quick second-hand listing is its own one item");
  const repair = await M(Us, "post", { side: "offer", title: "Bike repair", text: "I fix bikes" });
  ok(repair.kind === "work", "a plain offer is work");
  for (const x of [Co, Us]) await carry(x, Bu, "market");
  const goods = (await M(Bu, "feed", { kind: "goods" })).items;
  ok(goods.some((c) => c.key === store.key) && goods.some((c) => c.key === bike.key) && !goods.some((c) => c.key === repair.key), "feed by kind");
  ok((await M(Bu, "feed", { kind: "goods", cond: "used" })).items.every((c) => c.cond === "used"), "feed by condition");
  ok(!(await M(Bu, "feed", { kind: "goods", max: 200 })).items.some((c) => c.key === bike.key), "feed by price range");
  const byPrice = (await M(Bu, "feed", { kind: "goods", sort: "price" })).items;
  ok(byPrice[0].key === store.key && (await M(Bu, "feed", { kind: "goods", sort: "-price" })).items[0].key === bike.key, "sort by price both ways");
  ok((await M(Bu, "feed", { by: Us.id.pubHex })).items.every((c) => c.author.pub === Us.id.pubHex), "a seller's own listings");

  const o1 = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 4 }] });
  ok(o1.price.amt === 400, "an order is priced from its SKU");
  refused = "";
  try { await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Blue / M", qty: 2 }] }); } catch (e) { refused = e.message; }
  ok(/out of stock/.test(refused), "an order past the stock is refused at once");
  const o2 = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 3 }] });
  await carry(Bu, Co, "market");
  await M(Co, "accept", { re: store.key, bid: o1.id });
  ok(skuOf(await M(Co, "shop", {}), "Red / M").stock === 1, "accept takes the stock from the SKU");
  ok((await M(Co, "get", { key: store.key })).left === 2, "the live store offer follows the shop");
  refused = "";
  try { await M(Co, "accept", { re: store.key, bid: o2.id }); } catch (e) { refused = e.message; }
  ok(/only 1 left/.test(refused), "accept refuses past the stock");
  ok(!(await M(Co, "get", { key: store.key })).deals.some((v) => v.bid === o2.id), "and the refused order is not taken");
  await M(Co, "step", { key: o1.key, step: "cancelled" });
  ok(skuOf(await M(Co, "shop", {}), "Red / M").stock === 5, "cancel gives the stock back");
  await M(Co, "accept", { re: store.key, bid: o2.id });
  ok(skuOf(await M(Co, "shop", {}), "Red / M").stock === 2, "the order refused before is taken now");
  await carry(Co, Bu, "market");
  await carry(Co, Bu, "profile");
  await sleep(50);
  await M(Bu, "step", { key: o2.key, step: "cancelled" });
  await carry(Bu, Co, "profile");
  await M(Co, "deals");
  ok(skuOf(await M(Co, "shop", {}), "Red / M").stock === 5, "a cancel from the buyer gives it back too");
  const o3 = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 2 }] });
  await carry(Bu, Co, "market");
  await M(Co, "accept", { re: store.key, bid: o3.id });
  ok(skuOf(await M(Co, "shop", {}), "Red / M").stock === 3, "order, cancel, reorder");
  await M(Co, "shopPut", Object.assign({}, (await M(Co, "shop", {}))[0], { title: "Tees" }));
  ok((await M(Co, "get", { key: store.key })).menu[0].title === "Tees", "editing the shop updates the live offer");

  const bikeOrder = await M(Bu, "bid", { re: bike.key, cart: [{ section: "item", item: "item", qty: 1 }] });
  ok(bikeOrder.price.amt === 500, "buy a listing at its price");
  await carry(Bu, Us, "market");
  await M(Us, "accept", { re: bike.key, bid: bikeOrder.id });
  ok((await M(Us, "get", { key: bike.key })).left === 0, "a listing counts its own stock down");
  await carry(Us, Bu, "market");
  ok(!(await M(Bu, "feed", { kind: "goods", stock: true })).items.some((c) => c.key === bike.key), "sold out leaves the in-stock feed");
  const edited = await M(Us, "edit", { key: bike.key, title: "Used city bike, new tyres", text: "city bike", price: { amt: 450 }, cond: "used", stock: 1, cat: "Bikes" });
  ok(edited.key === bike.key && edited.price.amt === 450 && edited.left === 1 && (await M(Us, "get", { key: bike.key })).deals.length === 1, "edit keeps the id and its deals");

  await M(Bu, "chat", { key: bike.key, text: "Still available?" });
  await carry(Bu, Us, "profile");
  const threads = await M(Us, "chats", { key: bike.key });
  ok(threads.length === 1 && threads[0].peer.pub === Bu.id.pubHex && threads[0].msgs[0].text === "Still available?", "the seller sees a question before any deal");
  await M(Us, "chat", { key: bike.key, to: threads[0].peer, text: "Yes" });
  await carry(Us, Bu, "profile");
  ok((await M(Bu, "chats", { key: bike.key }))[0].msgs.map((m) => m.text).join("|") === "Still available?|Yes", "and answers it");

  const bulk = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Blue / L", qty: 20 }], price: { amt: 1400, cur: "HKD", flex: 0 } });
  ok(bulk.price.amt === 1400, "a price beside a cart is an offer on it");
  await carry(Bu, Co, "market");
  await M(Co, "counter", { re: store.key, bid: bulk.id, price: 1500 });
  ok((await M(Co, "get", { key: store.key })).answers.find((a) => a.id === bulk.id).counter === 1500, "the store counters");
  await carry(Co, Bu, "market");
  ok((await M(Bu, "sent")).some((x) => x.answer.id === bulk.id && x.state === "countered" && x.counter === 1500), "the buyer sees the counter");
  const took = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Blue / L", qty: 20 }], price: { amt: 1500, cur: "HKD", flex: 0 } });
  await carry(Bu, Co, "market");
  const waiting = (await M(Co, "inbox", {})).filter((x) => x.intent.key === store.key).map((x) => x.answer.id);
  ok(waiting.includes(took.id) && !waiting.includes(bulk.id), "the buyer's answer to a counter replaces the countered offer");

  const rq = await M(Bu, "post", { side: "ask", kind: "goods", title: "RFQ: 500 navy tees with logo", text: "500 cotton tees, navy, our logo", qty: 500, price: { amt: 30000 }, re: store.path });
  await carry(Bu, Co, "market");
  ok((await M(Co, "rfq")).some((c) => c.key === rq.key && !c.quoted), "the store sees a request for quote naming it");
  const quote = await M(Co, "bid", { re: rq.key, price: { amt: 32000 }, text: "navy, logo print", lead: 14 });
  ok(quote.lead === 14 && (await M(Co, "rfq")).find((c) => c.key === rq.key).quoted, "a quote carries its lead time");
  await carry(Co, Bu, "market");
  await M(Bu, "accept", { re: rq.key, bid: quote.id, price: 32000 });
  ok((await M(Bu, "deals")).some((v) => v.bid === quote.id && v.price === 32000 && v.role === "client"), "the buyer takes the quote");

  const orders = ["profile", Co.id.traceid, Co.id.pubHex, "orders"];
  const entry = await Co.db.resolveJSON([...orders, o3.id]);
  ok(entry && entry.step === "accepted" && entry.lines[0].sku === "Red / M" && (await Co.db.resolveJSON([...orders, o1.id])).step === "cancelled", "the order book keeps every order and its step");
  await Co.call("key.grant", { to: Cl.id.pubHex, tid: Cl.id.traceid, role: "staff", on: [orders.slice(0, 3).concat("shop").join("/"), orders.join("/")], can: ["write"], ttl: 86400000 });
  await sleep(700);
  ok((await Co.trust.tagsOf(Cl.id.pubHex)).includes("staff"), "a staff key makes the clerk staff on the store's node");
  ok((await Co.trust.accessAt([...orders, o3.id], Cl.id.pubHex, { jobRoot: "profile" })).ok, "staff sync the order book");
  ok(!(await Co.trust.accessAt([...orders, o3.id], Bu.id.pubHex, { jobRoot: "profile" })).ok, "a buyer does not");
  await carry(Co, Cl, "key");
  ok((await Cl.call("key.held")).some((g) => g.role === "staff" && g.iss === Co.id.pubHex && g.ok), "the clerk holds the store's staff key");
  await Br.call("key.grant", { to: Co.id.pubHex, tid: Co.id.traceid, role: "dealer", on: ["market"], note: "Authorised dealer" });
  await carry(Br, Bu, "key");
  ok(!(await Bu.call("key.check", { pub: Co.id.pubHex, need: { role: ["dealer", "brand", "member"] } })).ok, "a brand's word means nothing to a buyer who does not trust it");
  await Bu.call("key.anchor", { pub: Br.id.pubHex, tid: Br.id.traceid });
  ok((await Bu.call("key.check", { pub: Co.id.pubHex, need: { role: ["dealer", "brand", "member"] } })).ok, "one who trusts the brand sees the store verified");

  // ---- staff act on the store; every viewer judges their key ---------------------------------
  const of = { pub: Co.id.pubHex, tid: Co.id.traceid };
  const shopP = ["profile", Co.id.traceid, Co.id.pubHex, "shop"];
  const teesAt = async (k) => (await M(k, "shop", of)).find((x) => x.id === "tees");
  const redOf = async (k) => { const s = await teesAt(k); return Object.assign({ by: s.by ? s.by.pub : "" }, skuOf([s], "Red / M")); };
  const withRed = (sec, f) => { const s = JSON.parse(JSON.stringify(sec)); delete s.by; f(s.items[0].skus.find((x) => x.id === "Red / M")); return s; };
  const ship = async (from, ...to) => { for (const t of to) { await carry(from, t, "profile"); await carry(from, t, "key"); } await sleep(80); };
  const regrant = (ttl) => Co.call("key.grant", { to: Cl.id.pubHex, tid: Cl.id.traceid, role: "staff", on: [shopP.join("/"), orders.join("/")], can: ["write"], ttl });
  const force = (k, sec, key) => k.db.writeJSON([...shopP, sec.id], sec, { key });
  await ship(Co, Cl, Bu);
  const own = await redOf(Bu);
  ok(own.stock === 3 && !own.by, "everyone reads the store as its owner wrote it");
  const put1 = await M(Cl, "shopPut", Object.assign(withRed(await teesAt(Cl), (x) => { x.stock = 9; }), { of }));
  ok(put1.by && put1.by.pub === Cl.id.pubHex, "the clerk writes the store's stock under their own key");
  await ship(Cl, Co, Bu);
  let red = await redOf(Bu);
  ok(red.stock === 9 && red.by === Cl.id.pubHex, "a buyer sees the staff version, marked as the clerk's");
  ok((await redOf(Co)).stock === 9, "so does the owner's own device");
  await sleep(500);
  const pubSku = skuOf((await Co.db.resolveJSON(store.path)).menu, "Red / M");
  ok(pubSku && pubSku.stock === 9, "and the owner's device republishes the store offer");
  ok(skuOf((await M(Bu, "get", { key: store.key })).menu, "Red / M").stock === 9, "the buyer's store page reads it live");

  await Co.call("key.revoke", { to: Cl.id.pubHex, role: "staff" });
  await ship(Co, Bu);
  red = await redOf(Bu);
  ok(red.stock === 3 && !red.by, "revoked: the buyer falls back to the owner's version");
  ok((await redOf(Co)).stock === 3, "and so does the owner");

  await regrant(1500);
  await ship(Co, Cl, Bu);
  await M(Cl, "shopPut", Object.assign(withRed(await teesAt(Cl), (x) => { x.stock = 6; }), { of }));
  await ship(Cl, Bu);
  ok((await redOf(Bu)).stock === 6, "a short key counts while it lasts");
  await sleep(1700);
  red = await redOf(Bu);
  ok(red.stock === 3 && !red.by, "expired: the staff version is ignored");

  await regrant(86400000);
  await ship(Co, Cl, Bu);
  const o4 = await M(Bu, "bid", { re: store.key, cart: [{ section: "tees", item: "tee", sku: "Red / M", qty: 2 }] });
  await carry(Bu, Co, "market");
  await carry(Bu, Cl, "market");
  await carry(Co, Cl, "market");
  let desk = await M(Cl, "work", of);
  ok(desk.ok && desk.can.includes("write") && desk.waiting.some((x) => x.answer.id === o4.id), "the clerk sees the new order waiting");
  const asked = await M(Cl, "act", Object.assign({ id: o4.id, act: "accept" }, of));
  ok(asked.act === "accept" && (await M(Cl, "work", of)).waiting.find((x) => x.answer.id === o4.id).pending === "accept", "the clerk's accept waits on the owner's device");
  await carry(Cl, Co, "profile");
  await sleep(400);
  const ackP = [...orders, o4.id, "act", Co.id.pubHex];
  let ack = await Co.db.resolveJSON(ackP);
  ok(ack && ack.ok && ack.by === Cl.id.pubHex && (await M(Co, "get", { key: store.key })).deals.some((v) => v.bid === o4.id), "the owner's device accepts while the key holds");
  ok((await redOf(Co)).stock === 1, "the stock moves once");
  const actP = [...orders, o4.id, "act", Cl.id.pubHex];
  await Co.ledger.dropLocal(actP, Cl.id.pubHex);
  await carry(Cl, Co, "profile");
  await sleep(400);
  ack = await Co.db.resolveJSON(ackP);
  ok(ack.ok && (await redOf(Co)).stock === 1, "the same request again does nothing");
  await ship(Co, Cl);
  desk = await M(Cl, "work", of);
  const row = desk.orders.find((x) => x.id === o4.id);
  ok(row && row.step === "accepted" && !row.pending && !row.err, "the clerk sees it accepted");

  await ship(Co, Bu);
  const before = await redOf(Co);
  const clTok = (await Cl.call("key.check", { pub: Cl.id.pubHex, need: { on: [shopP.join("/")] }, anchors: [Co.id.pubHex] })).token;
  const junk = (x) => { x.stock = 99; x.price = 1; };
  await force(Bu, withRed(await teesAt(Bu), junk), clTok.slice(0, -6) + (clTok.slice(-6) === "AAAAAA" ? "BBBBBB" : "AAAAAA"));
  await carry(Bu, Co, "profile");
  ok(JSON.stringify(await redOf(Co)) === JSON.stringify(before), "a forged token is ignored");
  await force(Bu, withRed(await teesAt(Bu), junk), clTok);
  await carry(Bu, Co, "profile");
  ok(JSON.stringify(await redOf(Co)) === JSON.stringify(before), "a token for someone else is ignored");
  await Us.call("key.grant", { to: Bu.id.pubHex, tid: Bu.id.traceid, role: "staff", on: [shopP.join("/")], can: ["write"], ttl: 86400000 });
  await carry(Us, Bu, "key");
  await carry(Us, Co, "key");
  const usTok = (await Bu.call("key.check", { pub: Bu.id.pubHex, need: { on: [shopP.join("/")] }, anchors: [Us.id.pubHex] })).token;
  ok(!!usTok, "a stranger can hand out keys to someone else's store");
  await force(Bu, withRed(await teesAt(Bu), junk), usTok);
  await carry(Bu, Co, "profile");
  ok(JSON.stringify(await redOf(Co)) === JSON.stringify(before) && JSON.stringify(await redOf(Bu)) === JSON.stringify(before), "but a key the owner did not start is ignored");

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
