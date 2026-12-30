// node test/kyc-personid.mjs — MRZ specimens, HMAC person index, one-account rule.
import { createRequire } from "module";
import { createHmac } from "crypto";

globalThis.window = globalThis;
globalThis.LT = { Keep: true };
const require = createRequire(import.meta.url);
const Kyc = require("../foundation/kyc/personid.js");

const SECRET = "kyc-test-secret";
const NOW = new Date(Date.UTC(2026, 9, 10));
const TD3 = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
];
const TD1 = [
  "I<UTOD231458907<<<<<<<<<<<<<<<",
  "7408122F1204159UTO<<<<<<<<<<<6",
  "ERIKSSON<<ANNA<MARIA<<<<<<<<<<",
];

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const throws = (fn) => { try { fn(); return ""; } catch (e) { return String(e && e.message || e); } };
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function enroll(record, store, extra) {
  return Kyc.enroll(record, Object.assign({ secret: SECRET, store: store, now: NOW }, extra || {}));
}
function personOf(fullName, extra) {
  return Object.assign({ fullName: fullName, dob: "1974-08-12", nationality: "UTO", sex: "F" }, extra || {});
}

function main() {
  ok(window.LT.Keep === true && window.LT.KycId === Kyc, "window.LT.KycId preserves LT");
  ok(typeof Kyc.parseMrz === "function" && typeof Kyc.enroll === "function", "api surface");

  const nodeHmac = createHmac("sha256", "key").update("The quick brown fox jumps over the lazy dog").digest("hex");
  ok(nodeHmac === "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8", "node hmac vector");
  ok(Kyc.hmacHex("key", "The quick brown fox jumps over the lazy dog") === nodeHmac, "hmac-sha256 matches node");
  const binKey = Buffer.alloc(20, 0x0b);
  const nodeHi = createHmac("sha256", binKey).update("Hi There").digest("hex");
  ok(Kyc.hmacHex(new Uint8Array(binKey), "Hi There") === nodeHi, "hmac rfc4231 case 1");

  ok(TD3[0].length === 44 && TD3[1].length === 44, "td3 specimen length");
  ok(TD1[0].length === 30 && TD1[1].length === 30 && TD1[2].length === 30, "td1 specimen length");
  ok(Kyc.checkDigit(TD3[1].slice(0, 9)) === +TD3[1][9], "td3 doc check");
  ok(Kyc.checkDigit(TD3[1].slice(13, 19)) === +TD3[1][19], "td3 dob check");
  ok(Kyc.checkDigit(TD3[1].slice(21, 27)) === +TD3[1][27], "td3 expiry check");
  ok(Kyc.checkDigit(TD3[1].slice(28, 42)) === +TD3[1][42], "td3 optional check");
  ok(Kyc.checkDigit(TD3[1].slice(0, 10) + TD3[1].slice(13, 20) + TD3[1].slice(21, 43)) === +TD3[1][43], "td3 composite");
  ok(Kyc.checkDigit(TD1[0].slice(5, 14)) === +TD1[0][14], "td1 doc check");
  ok(Kyc.checkDigit(TD1[1].slice(0, 6)) === +TD1[1][6], "td1 dob check");
  ok(Kyc.checkDigit(TD1[1].slice(8, 14)) === +TD1[1][14], "td1 expiry check");
  const td1Comp = TD1[0].slice(5, 30) + TD1[1].slice(0, 7) + TD1[1].slice(8, 15) + TD1[1].slice(18, 29);
  ok(Kyc.checkDigit(td1Comp) === +TD1[1][29], "td1 composite");

  const p3 = Kyc.parseMrz(TD3.join("\n"), { now: NOW });
  ok(p3.format === "TD3" && p3.docType === "P" && p3.issuer === "UTO" && p3.nationality === "UTO", "td3 codes");
  ok(p3.docNumber === "L898902C3" && p3.dob === "1974-08-12" && p3.sex === "F" && p3.expiry === "2012-04-15", "td3 fields");
  ok(p3.surname === "ERIKSSON" && eq(p3.given, ["ANNA", "MARIA"]), "td3 name");
  const p1 = Kyc.parseMrz(TD1, { now: NOW });
  ok(p1.format === "TD1" && p1.docType === "I" && p1.docNumber === "D23145890", "td1 fields");
  ok(p1.dob === "1974-08-12" && p1.expiry === "2012-04-15" && p1.sex === "F" && p1.nationality === "UTO", "td1 dates");
  ok(p1.surname === "ERIKSSON" && eq(p1.given, ["ANNA", "MARIA"]) && p1.issuer === "UTO", "td1 name");
  ok(Kyc.parseMrz(TD3[0] + TD3[1], { now: NOW }).docNumber === "L898902C3", "td3 flat string");

  const badComp = TD3[1].slice(0, 43) + (TD3[1][43] === "0" ? "1" : "0");
  ok(throws(() => Kyc.parseMrz([TD3[0], badComp], { now: NOW })).indexOf("bad check digit: composite") === 0, "tampered composite");
  const badDoc = TD3[1].slice(0, 9) + (TD3[1][9] === "6" ? "7" : "6") + TD3[1].slice(10);
  ok(throws(() => Kyc.parseMrz([TD3[0], badDoc], { now: NOW })).indexOf("bad check digit: docNumber") === 0, "tampered doc digit");

  const l1 = "I<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<";
  const doc = "X12345678";
  const dob = "740812";
  const exp = "120415";
  const opt = "<<<<<<<";
  const pre = doc + Kyc.checkDigit(doc) + "UTO" + dob + Kyc.checkDigit(dob) + "F" + exp + Kyc.checkDigit(exp) + opt;
  ok(l1.length === 36 && pre.length === 35, "td2 lengths");
  const l2 = pre + Kyc.checkDigit(pre.slice(0, 10) + pre.slice(13, 20) + pre.slice(21, 35));
  const p2 = Kyc.parseMrz([l1, l2], { now: NOW });
  ok(p2.format === "TD2" && p2.docType === "I" && p2.docNumber === "X12345678" && p2.surname === "ERIKSSON", "td2 parse");
  ok(eq(p2.given, ["ANNA", "MARIA"]) && p2.dob === "1974-08-12", "td2 name and dob");

  const extDoc = "AB1234567890";
  const extOpt = "890" + Kyc.checkDigit(extDoc) + "<";
  const el1raw = "I<UTO" + "AB1234567" + "<" + extOpt;
  const el1 = el1raw + "<".repeat(30 - el1raw.length);
  const el3 = "ERIKSSON<<ANNA<MARIA<<<<<<<<<<";
  const el2pre = dob + Kyc.checkDigit(dob) + "F" + exp + Kyc.checkDigit(exp) + "UTO" + "<<<<<<<<<<<";
  ok(el1.length === 30 && el2pre.length === 29 && el3.length === 30, "extended td1 lengths");
  const el2 = el2pre + Kyc.checkDigit(el1.slice(5, 30) + el2pre.slice(0, 7) + el2pre.slice(8, 15) + el2pre.slice(18, 29));
  const px = Kyc.parseMrz([el1, el2, el3], { now: NOW });
  ok(px.docNumber === "AB1234567890" && px.format === "TD1", "td1 extended doc number");

  function buildTd3(dob6, exp6) {
    const name = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<";
    const optional = "ZE184226B<<<<<";
    const body = "L898902C3" + Kyc.checkDigit("L898902C3") + "UTO" + dob6 + Kyc.checkDigit(dob6) + "F" + exp6 + Kyc.checkDigit(exp6) + optional + Kyc.checkDigit(optional);
    const line = body + Kyc.checkDigit(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43));
    return Kyc.parseMrz([name, line], { now: NOW });
  }
  ok(buildTd3("261010", "120415").dob === "2026-10-10", "dob on today stays 20xx");
  ok(buildTd3("261011", "120415").dob === "1926-10-11", "dob after today rolls to 19xx");
  ok(buildTd3("740812", "461010").expiry === "2046-10-10", "expiry exactly +20y stays 20xx");
  ok(buildTd3("740812", "461011").expiry === "1946-10-11", "expiry beyond +20y rolls to 19xx");

  ok(eq(Kyc.normalizeName("ERIKSSON<<ANNA<MARIA<<<<"), ["ERIKSSON", "ANNA", "MARIA"]), "drop mrz filler");
  ok(eq(Kyc.normalizeName("José María Müller"), ["JOSE", "MARIA", "MUELLER"]), "diacritics");
  ok(eq(Kyc.normalizeName("Straße"), ["STRASSE"]), "eszett");
  ok(eq(Kyc.normalizeName("Ægir Ørsted"), ["AEGIR", "OERSTED"]), "ae and o-stroke");
  ok(eq(Kyc.normalizeName("Ångström"), ["AANGSTROEM"]), "a-ring and o-umlaut");
  ok(eq(Kyc.normalizeName("O'Brien"), ["OBRIEN"]), "apostrophe joins");
  ok(eq(Kyc.normalizeName("Anne-Marie"), ["ANNE", "MARIE"]), "hyphen splits");
  ok(eq(Kyc.normalizeName("Анна Иванова"), ["ANNA", "IVANOVA"]), "cyrillic");
  ok(eq(Kyc.normalizeName("Άννα"), ["ANNA"]), "greek");
  ok(eq(Kyc.normalizeName("محمد"), []), "arabic dropped without hook");
  ok(eq(Kyc.normalizeName("李 ERIKSSON"), ["ERIKSSON"]), "cjk left to mrz latin");
  ok(eq(Kyc.normalizeName("李 ERIKSSON", { transliterate: (ch) => (ch === "李" ? "li" : "") }), ["LI", "ERIKSSON"]), "transliterate hook");

  const ta = Kyc.tokens(personOf("MARIA ANNA ERIKSSON"), SECRET);
  const tb = Kyc.tokens(personOf("ERIKSSON ANNA MARIA"), SECRET);
  ok(ta.nameset === tb.nameset && ta.name.join() === tb.name.join() && ta.initials === tb.initials, "order-insensitive bits");
  const tc = Kyc.tokens(personOf("ANNA ERIKSSON"), SECRET);
  ok(ta.nameset !== tc.nameset && ta.dob === tc.dob && ta.dob !== ta.dobym, "middle name changes nameset only");
  const phonA = Kyc.tokens({ fullName: "ERIKSSON", dob: "1974-08-12" }, SECRET);
  const phonB = Kyc.tokens({ fullName: "ERICSON", dob: "1974-08-12" }, SECRET);
  ok(phonA.phon[0] === phonB.phon[0] && phonA.name[0] !== phonB.name[0], "metaphone hmac collides, exact does not");
  ok(Kyc.phonetic("ERIKSSON") === "ARKS" && Kyc.phonetic("ERICSON") === "ARKS", "eriksson/ericson primary");
  ok(Kyc.phonetic("ANNA") === "AN" && Kyc.phonetic("ANNE") === "AN", "anna/anne primary");
  ok(Kyc.phonetic("SMITH") === "SM0" && Kyc.phonetic("SMYTH") === "SM0" && Kyc.phonetic("SCHMIDT") === "XMT", "smith/schmidt primary");
  const smith = Kyc.tokens({ fullName: "SMITH", dob: "1974-08-12" }, SECRET);
  const schmidt = Kyc.tokens({ fullName: "SCHMIDT", dob: "1974-08-12" }, SECRET);
  ok(smith.phonAlt[0] && smith.phonAlt[0] === schmidt.phon[0] && smith.phon[0] !== schmidt.phon[0], "smith alternate is schmidt primary");
  ok(JSON.stringify(ta).indexOf("ERIKSSON") < 0 && JSON.stringify(ta).indexOf("1974-08-12") < 0, "token bundle has no raw values");

  const store = Kyc.memoryStore();
  const passport = enroll(TD3, store);
  ok(/^EUSP-[A-Z2-7]{26}$/.test(passport.personId), "personId shape");
  ok(passport.isNew === true && passport.match === "none" && /^[0-9a-f]{64}$/.test(passport.linkedDoc), "first enrol");
  const idCard = enroll(TD1, store);
  ok(idCard.personId === passport.personId && idCard.isNew === false && idCard.match === "same", "passport then id card");
  ok(idCard.reasons.indexOf("dob") >= 0 && idCard.reasons.indexOf("name") >= 0, "demographic reasons");
  ok(store.persons[passport.personId].docs.length === 2, "two linked docs");
  const again = enroll(TD3, store);
  ok(again.personId === passport.personId && again.match === "same" && again.reasons[0] === "doc", "rescan passport is doc match");
  ok(store.persons[passport.personId].docs.length === 2, "rescan does not duplicate doc");

  const swapped = enroll(personOf("Maria Anna Eriksson"), store);
  ok(swapped.personId === passport.personId && swapped.match === "same", "swapped given/surname");
  const missingMiddle = enroll(personOf("Anna Eriksson"), store);
  ok(missingMiddle.personId === passport.personId && missingMiddle.match === "same", "missing middle name");
  const accented = enroll(personOf("Anna María Eriksson"), store);
  ok(accented.personId === passport.personId, "accented maria");

  const otherDob = enroll(personOf("Anna Maria Eriksson", { dob: "1990-01-02" }), store);
  ok(otherDob.personId !== passport.personId && otherDob.isNew === true && otherDob.match === "none", "same name different dob");

  const otherNat = enroll(personOf("Anna Maria Eriksson", { nationality: "SWE" }), store);
  ok(otherNat.personId !== passport.personId && otherNat.match === "possible", "different nationality is possible");
  ok(store.review.length === 1 && store.review[0].otherId === passport.personId && store.review[0].personId === otherNat.personId, "review list");
  ok(store.review[0].reasons.indexOf("nat-differ") >= 0, "nat-differ reason");

  const noNat = Kyc.memoryStore();
  const n1 = enroll(personOf("Anna Maria Eriksson", { nationality: "" }), noNat);
  const n2 = enroll(personOf("Eriksson Anna Maria", { nationality: "UTO" }), noNat);
  ok(n2.personId !== n1.personId && n2.match === "possible" && n2.reasons.indexOf("nat-missing") >= 0, "missing nationality is possible");
  ok(noNat.review.length === 1 && noNat.review[0].otherId === n1.personId, "missing nationality goes to review");

  const sexStore = Kyc.memoryStore();
  const f = enroll(personOf("Anna Maria Eriksson"), sexStore);
  const m = enroll(personOf("Anna Maria Eriksson", { sex: "M" }), sexStore);
  ok(m.personId !== f.personId && m.match === "none", "sex conflict is not a merge");

  const phonStore = Kyc.memoryStore();
  const sp = enroll(personOf("Anna Eriksson"), phonStore);
  const sp2 = enroll(personOf("Anne Ericson"), phonStore);
  ok(sp2.personId !== sp.personId && sp2.match === "possible" && sp2.reasons.indexOf("phon") >= 0, "phonetic-only is possible");
  ok(phonStore.review.length === 1, "phonetic match waits for review");

  const weak = Kyc.memoryStore();
  const w1 = enroll(personOf("Anna Smith"), weak);
  const w2 = enroll(personOf("Anna Jones"), weak);
  ok(w2.personId !== w1.personId && w2.match === "none", "one shared token is not enough");

  const short = Kyc.memoryStore();
  const s1 = enroll({ fullName: "Anna", dob: "1974-08-12", nationality: "UTO", sex: "F" }, short);
  const s2 = enroll({ fullName: "Anne", dob: "1974-08-12", nationality: "UTO", sex: "F" }, short);
  ok(s2.personId !== s1.personId && s2.match === "possible" && s2.reasons.indexOf("initials") >= 0, "short name 1-hit stays possible");

  const common = Kyc.memoryStore();
  const c1 = enroll({ fullName: "John Smith", dob: "1990-05-05", nationality: "USA", sex: "M" }, common);
  const c2 = enroll({ fullName: "John Smith", dob: "1990-05-05", nationality: "GBR", sex: "M" }, common);
  ok(c2.personId !== c1.personId && c2.match === "possible" && c2.reasons.indexOf("nat-differ") >= 0, "common name same dob different nationality");
  const c3 = enroll({ fullName: "John Smith", dob: "1990-05-05", nationality: "USA" }, common);
  ok(c3.personId !== c1.personId && c3.match === "possible" && c3.reasons.indexOf("sex-missing") >= 0, "common name sex missing is possible");

  const longVsShort = Kyc.memoryStore();
  const ls1 = enroll(personOf("Anna Maria Eriksson"), longVsShort);
  const ls2 = enroll({ fullName: "Anna", dob: "1974-08-12", nationality: "UTO", sex: "F" }, longVsShort);
  ok(ls2.personId !== ls1.personId && ls2.match === "none", "single given name does not swallow a full name");

  const namesBefore = store.persons[passport.personId].name.length;
  const garbled = enroll({
    fullName: "ZZQQQQ", dob: "1999-09-09", sex: "M", nationality: "ZZZ",
    docType: "passport", issuer: "UTO", docNumber: "l898902c3",
  }, store);
  ok(garbled.personId === passport.personId && garbled.reasons[0] === "doc", "known doc number is strong");
  ok(store.persons[passport.personId].name.length === namesBefore, "conflicting name is not imported");

  const ocr = enroll({
    fullName: "ERIKSSON ANNA MARIA", dob: "1974-08-12", sex: "F", nationality: "UTO",
    docType: "ID", issuer: "UTO", docNumber: "D23145890",
  }, store);
  ok(ocr.personId === passport.personId && ocr.reasons[0] === "doc", "visual-zone doc token matches id card");

  const bind1 = Kyc.bindAccount(passport.personId, "pub-A", { store: store });
  ok(bind1.replaced === null, "first account");
  const bind2 = Kyc.bindAccount(passport.personId, "pub-B", { store: store });
  ok(bind2.replaced === "pub-A", "new pub replaces the active account");
  ok(Kyc.lookupByPub("pub-A", { store: store }) === null, "old pub unbound");
  ok(Kyc.lookupByPub("pub-B", { store: store }) === passport.personId, "lookup new pub");
  ok(Kyc.bindAccount(passport.personId, "pub-B", { store: store }).replaced === null, "rebinding same pub");
  const otherPerson = otherDob.personId;
  ok(throws(() => Kyc.bindAccount(otherPerson, "pub-B", { store: store })) === "account bound", "pub cannot bind two persons");
  const held = Kyc.revoke("pub-B", { store: store, reason: "hold", now: NOW });
  ok(held.personId === passport.personId && held.status === "revoked", "revoke by pub keeps the id");
  ok(Kyc.lookupByPub("pub-B", { store: store }) === null, "revoked pub misses");
  const heldStatus = Kyc.status(passport.personId, { store: store, now: NOW });
  ok(heldStatus.status === "revoked" && heldStatus.reason === "hold" && heldStatus.ts === NOW.getTime(), "revoked status keeps reason and ts");
  let stillIndexed = false;
  for (const k in store.index) if (store.index[k].indexOf(passport.personId) >= 0) stillIndexed = true;
  ok(stillIndexed, "revoked person stays in the index");
  ok(throws(() => Kyc.bindAccount(passport.personId, "pub-C", { store: store, now: NOW })) === "revoked", "revoked person cannot bind");
  const reborn = enroll(TD3, store);
  ok(reborn.isNew === false && reborn.personId === passport.personId && reborn.status === "revoked", "revoked passport re-enrols the same id");
  const switched = enroll({
    fullName: "Anna Maria Eriksson", dob: "1974-08-12", sex: "F", nationality: "UTO",
    docType: "I", issuer: "SWE", docNumber: "ZZ998877",
  }, store);
  ok(switched.personId === passport.personId && switched.isNew === false && switched.status === "revoked" && switched.match === "same", "other doc type after revoke stays revoked");
  ok(Kyc.revoke(otherPerson, { store: store, now: NOW }).status === "revoked", "revoke by personId");
  ok(Kyc.lookupByPub("missing", { store: store }) === null, "unknown pub");

  const loose = Kyc.memoryStore();
  const lp = enroll(personOf("Mina Berg"), loose);
  ok(Kyc.bindAccount(lp.personId, "pub-Z", { store: loose }).replaced === null, "bind before unbind");
  const unbound = Kyc.unbind(lp.personId, { store: loose, now: NOW });
  ok(unbound.unbound === "pub-Z" && unbound.status === "active", "unbind keeps the person active");
  ok(Kyc.lookupByPub("pub-Z", { store: loose }) === null, "unbound pub misses");
  ok(Kyc.status(lp.personId, { store: loose, now: NOW }).status === "active", "unbind does not revoke");
  ok(Kyc.bindAccount(lp.personId, "pub-Y", { store: loose, now: NOW }).replaced === null, "active person can bind again");
  ok(Kyc.lookupByPub("pub-Y", { store: loose, now: NOW }) === lp.personId, "rebound pub resolves");

  ok(typeof Kyc.ban !== "function", "person bans are not part of the index");

  const isolated = Kyc.memoryStore();
  const ia = Kyc.enroll(TD3, { secret: "secret-a", store: isolated, now: NOW });
  const tokB = Kyc.tokens(TD3, { secret: "secret-b", now: NOW });
  ok(Kyc.match(tokB, [isolated.persons[ia.personId]]).match === "none", "different secret does not match");
  const tokA = Kyc.tokens(TD3, { secret: "secret-a", now: NOW });
  ok(Kyc.match(tokA, [isolated.persons[ia.personId]]).match === "same", "same secret doc match");

  const RAW = ["ERIKSSON", "ERICSON", "ANNA", "ANNE", "MARIA", "L898902C3", "D23145890", "1974-08-12", "2012-04-15", "ZE184226B", "MUELLER", "IVANOVA", "kyc-test-secret", "UTO", "ZZQQQQ", "AB1234567890", "ZZ998877", "ARKS", "SM0"];
  const blob = JSON.stringify(store).replace(/EUSP-[A-Z2-7]+/g, "");
  const leaked = RAW.filter((s) => blob.indexOf(s) !== -1);
  ok(leaked.length === 0, "no raw values in store: " + leaked.join(","));
  ok(blob.indexOf("pub-A") < 0 && blob.indexOf("pub-B") < 0, "revoked account pubs are gone");

  const empty = Kyc.memoryStore();
  ok(throws(() => Kyc.enroll(TD3, { secret: SECRET, store: empty, now: NOW })) === "", "valid mrz enrols");
  const before = JSON.stringify(empty);
  ok(throws(() => enroll([TD3[0], badComp], empty)).indexOf("bad check digit") === 0, "bad mrz rejected");
  ok(JSON.stringify(empty) === before, "failed enrol does not write");
}

async function run() {
  const imported = await import("../foundation/kyc/personid.js");
  ok(imported.default === Kyc, "require and import share the API");
  main();
  console.log(pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
}

run().catch((e) => {
  console.error("THROW:", e && e.stack || e);
  process.exit(1);
});
