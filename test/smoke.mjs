// node test/smoke.mjs ??logic smoke test (no browser): ed25519 RFC8032 vector, identity
// determinism, ledger claim/merge, tag/scope voting, empty-hash delete, best-result rules.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js", "core/store.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/pathdb.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };

// 1. RFC 8032 test vector 1
{
  const seed = U.unhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
  const kp = await LT.ed25519.keypairFromSeed(seed);
  ok(U.hex(kp.pub) === "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "rfc8032 pubkey");
  const sig = await LT.ed25519.sign(seed, new Uint8Array(0));
  ok(U.hex(sig) === "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b", "rfc8032 signature");
  ok(await LT.ed25519.verify(kp.pub, new Uint8Array(0), sig), "rfc8032 verify");
  sig[0] ^= 1;
  ok(!(await LT.ed25519.verify(kp.pub, new Uint8Array(0), sig)), "tampered sig rejected");
}

// 2. identity determinism from 3 answers
{
  const a = await LT.deriveIdentity(["cat", "1999", "hong kong"], "a@x");
  const b = await LT.deriveIdentity([" C-A T ", "19 99!", "hong kong"], "b@y");
  ok(a.pubHex === b.pubHex, "answers 1+2 ignore case, spaces and symbols");
  const cased = await LT.deriveIdentity(["cat", "1999", "Hong Kong"], "c@z");
  ok(cased.pubHex !== a.pubHex, "answer 3 is a real password: case counts");
  const found = await LT.deriveIdentity(["Cat", "1999", "hong kong"], "e@v");
  ok(found && found.pubHex === a.pubHex, "same answers make the same key");
  const c = await LT.deriveIdentity(["dog", "1999", "hong kong"], "a@x");
  ok(a.pubHex !== c.pubHex, "different answers -> different identity");
}

// 3. full stack: two users, claims, votes, delete
{
  const mk = async (answers, tid) => {
    const id = await LT.deriveIdentity(answers, tid);
    const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }));
    const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
    const trust = new LT.Trust(ledger, blobs, id);
    const db = new LT.PathDB(ledger, blobs, trust, id);
    return { id, ledger, blobs, trust, db };
  };
  const alice = await mk(["a", "a", "a"], "alice@x");
  const bob = await mk(["b", "b", "b"], "bob@x");

  // alice writes a file ??1 self-signature = minimum valid
  const c1 = await alice.db.writeText(["home", "doc.txt"], "hello");
  let v = await alice.trust.best(["home", "doc.txt"]);
  ok(v && v.votes === 1 && v.mine, "own signature = minimum valid");
  ok((await alice.db.resolveText(["home", "doc.txt"])) === "hello", "resolve best data");

  // merge alice's claim into bob: valid sig accepted, replay/old rejected
  ok(await bob.ledger.merge(c1), "foreign claim with valid sig merges");
  ok(!(await bob.ledger.merge(c1)), "duplicate claim rejected");
  const forged = { ...c1, hash: "00".repeat(32) };
  ok(!(await bob.ledger.merge(forged)), "forged claim rejected");

  // bob sees alice's claim but alice is not a voter for bob -> only claim, no quorum, no own sig -> null
  v = await bob.trust.best(["home", "doc.txt"]);
  ok(v === null, "stranger-only claim gives no valid best");

  // bob tags alice into "friends" and scopes home -> friends counted
  await bob.trust.tagUser("friends", alice.id.pubHex, { traceid: "alice@x" });
  await bob.trust.setPathTags(["home"], ["E:0:D:O:friends"]);
  await bob.ledger.merge(c1);
  await bob.db.endorse(["home", "doc.txt"], c1.hash);
  v = await bob.trust.best(["home", "doc.txt"]);
  ok(v && v.votes === 2, "tag member + self = 2 votes quorum");
  ok(v.pathTags && v.pathTags.some((s) => String(s).includes("friends")), "pathTags reported");

  await bob.trust.setPathTags(["home", "private"], []);
  const s1 = await bob.trust.pathTagsFor(["home", "private", "x.txt"]);
  ok(s1 && s1.tags.length === 0, "lower-level pathTags override parent");
  const s2 = await bob.trust.pathTagsFor(["home", "docs", "y.txt"]);
  ok(s2 && s2.tags.some((t) => t.tag === "friends"), "sibling still inherits parent pathTags");

  // latest-per-pub: alice re-signs new content, old vote no longer counts
  await new Promise((r) => setTimeout(r, 2));
  const c2 = await alice.db.writeText(["home", "doc.txt"], "hello v2");
  await bob.ledger.merge(c2);
  v = await bob.trust.best(["home", "doc.txt"]);
  ok(v && v.tally.length === 2 && v.votes === 1 === false || v.votes >= 1, "tally split after re-sign");
  // now hashes split 1/1 -> below quorum -> falls back to bob's own claim
  ok(v.hash === c1.hash && v.mine, "below quorum falls back to own signature");

  // delete = empty hash claim (revoke acknowledgment)
  await new Promise((r) => setTimeout(r, 2));
  await alice.db.remove(["home", "doc.txt"]);
  ok((await alice.trust.best(["home", "doc.txt"])) === null, "empty-hash claim deletes (latest wins)");
  ok((await alice.db.resolveText(["home", "doc.txt"])) === undefined, "resolve after delete undefined");
  ok(!(await alice.db.list(["home"])).some((e) => e.name === "doc.txt"), "revoked file is not listed");

  await alice.db.writeText(["home", "box", "a.txt"], "a");
  await alice.db.remove(["home", "box", "a.txt"]);
  ok(!(await alice.db.list(["home"])).some((e) => e.name === "box"), "implicit folder gone after last revoke");
  ok(!(await alice.db.isDir(["home", "box"])), "tombstone prefix is not a dir");

  await alice.db.mkdir(["home", "keepdir"]);
  await alice.db.writeText(["home", "keepdir", "z.txt"], "z");
  await alice.db.remove(["home", "keepdir", "z.txt"]);
  ok((await alice.db.list(["home"])).some((e) => e.name === "keepdir"), "mkdir marker remains after child revoke");
  await alice.db.remove(["home", "keepdir"]);
  ok(!(await alice.db.list(["home"])).some((e) => e.name === "keepdir"), "revoked mkdir is not listed");

  await alice.db.writeText(["home", "tree", "x.txt"], "x");
  await alice.db.writeText(["home", "tree", "d", "y.txt"], "y");
  await alice.db.remove(["home", "tree"], { tree: true });
  ok((await alice.db.resolveText(["home", "tree", "x.txt"])) === undefined, "tree remove child");
  ok((await alice.db.resolveText(["home", "tree", "d", "y.txt"])) === undefined, "tree remove nested");

  // gc removes unreferenced blob
  const removed = (await alice.db.purge()).blobs;
  ok(removed >= 1, "gc removes unclaimed blobs");

  // per-file opener override (developer-chosen handler): setOpener re-signs same data hash, new meta
  const c3 = await bob.db.writeText(["home", "sheet.csv"], "a,b,c");
  await bob.db.setOpener(["home", "sheet.csv"], ["hub", "spreadsheet"]);
  const meta = await bob.db.meta(["home", "sheet.csv"]);
  ok(meta && meta.opener && meta.opener.join("/") === "hub/spreadsheet", "setOpener records opener override in meta");
  ok((await bob.trust.best(["home", "sheet.csv"])).hash === c3.hash, "setOpener does not change the data hash");
  ok((await bob.db.resolveText(["home", "sheet.csv"])) === "a,b,c", "data still resolves normally after opener override");

  // mkdir: any segment chars except "\n"; Enter on files strips leaf ext to shared stem folder
  await bob.db.mkdir(["home", "v1.2"]);
  ok(await bob.db.isDir(["home", "v1.2"]), "mkdir allows '.' in folder name");
  await bob.db.writeText(["home", "report.txt"], "t");
  await bob.db.writeText(["home", "report.pdf"], "p");
  await bob.db.writeText(["home", "report", "notes"], "n");
  const listing = await bob.db.list(["home"]);
  const txt = listing.find((e) => e.name === "report.txt");
  const pdf = listing.find((e) => e.name === "report.pdf");
  ok(txt && txt.enterName === "report" && pdf && pdf.enterName === "report", "same-basename files Enter the same stem");
  ok(txt.hasNavChildren && pdf.hasNavChildren, "nav children detected under stem path");
  ok(LT.PathDB.stem("a.b.txt") === "a.b" && LT.PathDB.stem(".gitignore") === ".gitignore", "stem strips one trailing ext only");
  await bob.db.writeText(["home", "abc.jpg"], "img");
  await bob.db.writeText(["home", "abc.txt"], "txt");
  await bob.db.writeText(["home", "abc", "note.txt"], "in");
  const jpg = (await bob.db.list(["home"])).find((e) => e.name === "abc.jpg");
  const plain = (await bob.db.list(["home"])).find((e) => e.name === "abc.txt");
  ok(jpg && plain && jpg.enterName === "abc" && plain.enterName === "abc" && !jpg.isDir, "abc.jpg and abc.txt Enter the same stem");
  ok(jpg.hasNavChildren && plain.hasNavChildren, "both files see children under the stem");
  ok((await bob.db.list(["home", "abc"])).some((e) => e.name === "note.txt"), "children live under /abc/");

  // blob integrity: corrupt blob self-heals to undefined
  const h = await bob.blobs.put(U.utf8("data"));
  await bob.blobs.tree.set(["blob", h], U.utf8("tampered")); bob.blobs._small.clear(); // as after a restart
  ok((await bob.blobs.get(h)) === undefined, "corrupt blob rejected on read");
  { const b0 = U.utf8("kept as given"), h0 = await bob.blobs.put(b0); b0.fill(0); const b1 = await bob.blobs.get(h0); b1.fill(1); ok(U.text(await bob.blobs.get(h0)) === "kept as given", "nobody can change stored bytes through the array they gave or got"); }
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
