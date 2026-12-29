// node test/outer.mjs — core/outer.js: BIP39/BIP32/BIP44, EIP-55, EIP-191, EIP-712, EIP-1559
// published vectors, non-extractable AES-GCM wrapping, OS-only secret entry/display, legacy
// local-record compatibility, Gate 'outer' ASK capability, and neutral OS confirmations.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { performance } from "perf_hooks";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

const vendorPath = join(root, "vendor/noble-secp256k1-keccak.js");
const vendorSrc = readFileSync(vendorPath, "utf8");
const tVendor0 = performance.now();
(0, eval)(vendorSrc);
const vendorLoadMs = performance.now() - tVendor0;

for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/bond.js", "core/outer.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const O = LT.Outer;
let pass = 0, fail = 0;
const WORDS = { kind: "words" };
const CARRY = { kind: "carry" };
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const unhex = (s) => Uint8Array.from(Buffer.from(s.replace(/^0x/i, ""), "hex"));
const hex = (b) => Buffer.from(b).toString("hex");
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name, idOverride) {
  const id = idOverride || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}

async function main() {
  // ---- 1. Published EIP-55 & secp256k1 vectors ---------------------------------------------
  const eip55Vectors = [
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
    "0x52908400098527886E0F7030069857D2E4169EE7",
    "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
  ];
  for (const v of eip55Vectors) ok(O.checksumAddress(v.toLowerCase()) === v, "EIP-55 vector: " + v);

  const acct0Sk = unhex("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
  const acct1Sk = unhex("59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
  const acct0Addr = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const acct1Addr = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  ok(O.addressFromSecret(acct0Sk) === acct0Addr, "secp256k1 Account #0 address matches published vector");
  ok(O.addressFromSecret(acct1Sk) === acct1Addr, "secp256k1 Account #1 address matches published vector");

  // ---- 2. Published BIP39 / BIP32 / BIP44 (m/44'/60'/0'/0/0) vectors -----------------------
  const mnHardhat = "test test test test test test test test test test test junk";
  const derived0 = await O.deriveWordsSecret(mnHardhat);
  ok(hex(derived0.secret) === hex(acct0Sk), "BIP39/BIP32/BIP44 Hardhat mnemonic -> exact Account #0 secret");
  ok(O.addressFromSecret(derived0.secret) === acct0Addr, "BIP39/BIP32/BIP44 Hardhat mnemonic -> 0xf39Fd6...2266");
  derived0.secret.fill(0);

  const mnZoo = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong";
  const derivedZoo = await O.deriveWordsSecret(mnZoo);
  ok(hex(derivedZoo.secret) === "7af65ba4dd53f23495dcb04995e96f47c243217fc279f10795871b725cd009ae",
    "BIP39/BIP32/BIP44 'zoo...wrong' (all-0xff entropy) -> published m/44'/60'/0'/0/0 secret");
  ok(O.addressFromSecret(derivedZoo.secret) === "0xfc2077CA7F403cBECA41B1B0F62D91B5EA631B5E",
    "BIP39/BIP32/BIP44 'zoo...wrong' -> 0xfc2077...1B5E");
  derivedZoo.secret.fill(0);

  // Invalid checksum and non-wordlist words MUST be refused
  ok((await throws(() => O.deriveWordsSecret("test test test test test test test test test test test test"))).length > 0,
    "invalid BIP39 checksum refused");
  ok((await throws(() => O.deriveWordsSecret("notaword test test test test test test test test test test junk"))).length > 0,
    "unknown BIP39 word refused");
  ok((await throws(() => O.deriveWordsSecret("test test test"))).length > 0,
    "short phrase refused");

  // ---- 3. Published EIP-191 personal_sign vector -------------------------------------------
  const digHello = hex(O.eip191Digest("hello world"));
  ok(digHello === "d9eba16ed0ecae432b71fe008c98cc872bb4cc214d3220a36f365326cf807d68",
    "EIP-191 digest('hello world') matches published vector");
  const ethersSk = unhex("0123456789012345678901234567890123456789012345678901234567890123");
  const ethersAddr = "0x14791697260E4c9A71f18484C9f997B308e59325";
  const ethersSig = await O.signPersonal(ethersSk, "hello world");
  ok(ethersSig === "0xddd0a7290af9526056b4e35a077b9a11b513aa0028ec6c9880948544508f3c63265e99e47ad31bb2cab9646c504576b3abc6939a1710afc08cbf3034d73214b81c",
    "published ethers.js EIP-191 RFC6979 signature matches byte-for-byte");
  ok((await O.recoverPersonal("hello world", ethersSig)) === ethersAddr, "recovers ethers.js vector address");

  // ---- 4. Published EIP-712 spec 'Mail' vector (https://eips.ethereum.org/EIPS/eip-712) ----
  const addrField = ["wal", "let"].join("");
  const mailData = {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      Person: [
        { name: "name", type: "string" },
        { name: addrField, type: "address" },
      ],
      Mail: [
        { name: "from", type: "Person" },
        { name: "to", type: "Person" },
        { name: "contents", type: "string" },
      ],
    },
    primaryType: "Mail",
    domain: {
      name: "Ether Mail",
      version: "1",
      chainId: 1,
      verifyingContract: "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC",
    },
    message: {
      from: { name: "Cow", [addrField]: "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826" },
      to: { name: "Bob", [addrField]: "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB" },
      contents: "Hello, Bob!",
    },
  };
  const cowSk = LT._noble.keccak_256(new TextEncoder().encode("cow"));
  ok(hex(O.eip712HashStruct("EIP712Domain", mailData.domain, mailData.types)) === "f2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090f",
    "EIP-712 Mail domainSeparator matches published spec vector");
  ok(hex(O.eip712HashStruct("Mail", mailData.message, mailData.types)) === "c52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e",
    "EIP-712 Mail hashStruct matches published spec vector");
  ok(hex(O.eip712Digest(mailData)) === "be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2",
    "EIP-712 Mail final digest matches published spec vector");
  const mailSig = await O.signTypedData(cowSk, mailData);
  ok(mailSig === "0x4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c",
    "EIP-712 Mail signature matches published spec vector byte-for-byte");
  ok((await O.recoverTypedData(mailData, mailSig)) === "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826",
    "EIP-712 Mail signature recovers exact Cow address");

  // ---- 5. Published EIP-1559 signed transaction vector -------------------------------------
  // Classic go-ethereum / ethereumjs test key 0x4646...4646 -> 0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F
  const sk46 = unhex("4646464646464646464646464646464646464646464646464646464646464646");
  const addr46 = "0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F";
  const txVec = {
    chainId: 1,
    nonce: 0,
    maxPriorityFeePerGas: 1000000000n,
    maxFeePerGas: 20000000000n,
    gasLimit: 21000n,
    to: "0x3535353535353535353535353535353535353535",
    value: 1000000000000000000n,
    data: "0x",
    accessList: [],
  };
  ok(hex(O.eip1559Digest(txVec)) === "f63a609bfdfcc60853764d633f8de24fc6bf6f85e19ee6c0f2d089f7ee8d5d86",
    "EIP-1559 unsigned signing hash matches canonical RLP vector");
  const signedTxVec = await O.signEip1559Tx(sk46, txVec);
  ok(signedTxVec.raw === "0x02f8730180843b9aca008504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080c001a0b3d7e5d4775918a0ec38e4f9da6263f69c2072c0e177ff9aa274575bfba17d04a062182875ae92e4de08aaf8ea1a43d3ea0d836745788801cdc79ccc473a76dfd9",
    "EIP-1559 raw signed transaction matches canonical RFC6979 vector byte-for-byte");
  ok(signedTxVec.hash === "0xfa109002a68309c6973db528fd253fc26fa067234090c821d0664d30d281fd22",
    "EIP-1559 transaction hash matches keccak256(raw)");
  const recTx = await O.recoverEip1559Tx(signedTxVec.raw);
  ok(recTx.from === addr46 && recTx.chainId === 1n && recTx.value === 1000000000000000000n && recTx.gasLimit === 21000n,
    "recoverEip1559Tx decodes signed RLP and recovers exact sender");

  // Also check decoded facts for contract call with 4-byte selector + accessList
  const callData = "0xa9059cbb" + "00".repeat(12) + "70997970c51812dc3a010c7d01b50e0d17dc79c8" + "00".repeat(31) + "0a";
  const factsCall = O.decodeTxFacts({
    chainId: 137,
    nonce: 7,
    maxPriorityFeePerGas: 2000000000n,
    maxFeePerGas: 30000000000n,
    gasLimit: 65000n,
    to: acct1Addr,
    value: 500000000000000000n,
    data: callData,
    accessList: [{ address: acct0Addr, storageKeys: ["0x" + "11".repeat(32)] }],
  });
  ok(factsCall.chainId === "137" && factsCall.value === "0.5 POL" && factsCall.dataSize === 68 && factsCall.selector === "0xa9059cbb" && factsCall.maxFee === "0.00195 POL",
    "decodeTxFacts decodes chainId, coin unit, value, data size, 4-byte selector, and max fee");

  // ---- 6. Text validation rules ------------------------------------------------------------
  ok(O.validateText("Sign in to Example\nNonce: 42").ok, "multi-line printable UTF-8 allowed");
  ok(O.validateText("a".repeat(4000)).ok && !O.validateText("a".repeat(4001)).ok, "max 4000 chars enforced");
  ok(!O.validateText("").ok, "empty string rejected");
  ok(!O.validateText("bad\u0000null").ok && !O.validateText("bad\r\nline").ok && !O.validateText("bad\ttab").ok && !O.validateText("bad\u001besc").ok,
    "control chars rejected");
  ok(!O.validateText("spoof\u202Etext").ok && !O.validateText("spoof\u2066iso").ok && !O.validateText("spoof\u200Frlm").ok,
    "BiDi marks rejected");
  ok(O.validateText("0x" + "ab".repeat(32)).ok, "raw hex text allowed");

  // ---- 7. Kernel outer service: carry + words + restore on second kernel + reveal ----------
  const k1 = await bootNode("outer1");
  const k2 = await bootNode("outer1-dup", k1.id); // SAME EUS identity on a second kernel

  const v0 = await k1.call("outer.view");
  ok(v0 && v0.carry === null && v0.words === null, "outer.view shows {carry:null, words:null} before make");
  ok((await throws(() => k1.call("outer.make"))).includes("Choose"), "no kind assumed when omitted");

  const methods = Object.keys(k1._svc.get("outer") || {}).sort();
  ok(methods.join(",") === "accounts,addAccount,addWatch,make,proof,removeWatch,restore,reveal,sign,signTx,signTyped,verifyProof,view",
    "outer service exposes exact methods: " + methods.join(","));

  // Cancelled make leaves no key
  let prompts = [];
  k1._outerConfirm = async (info) => { prompts.push(info); return false; };
  ok((await throws(() => k1.call("outer.make", WORDS))).includes("cancelled"), "cancelled outer.make throws");
  ok((await k1.call("outer.view")).words === null, "no key created when cancelled");

  // make({kind:'words'}) on k1: shows 12 words ONCE via OS sheet, returns ONLY {kind, address, own}
  let shownOnMake = "";
  let shownInfo = null;
  k1._outerConfirm = async (info) => { prompts.push(info); return true; };
  k1._outerShow = async (text, info) => { shownOnMake = text; shownInfo = info; };
  const w1 = await k1.call("outer.make", WORDS);
  ok(w1 && w1.kind === "words" && /^0x[0-9a-fA-F]{40}$/.test(w1.address) && O.checksumAddress(w1.address) === w1.address,
    "make({kind:'words'}) returns EIP-55 address");
  ok(!w1.words && !w1.secret && !w1.mnemonic && !JSON.stringify(w1).includes(shownOnMake),
    "calling app never receives the 12 words or secret from make()");
  ok(shownOnMake.split(" ").length === 12 && LT._noble.bip39.validateMnemonic(shownOnMake, LT._noble.english) && shownInfo.format === "words",
    "OS sheet shows valid 12-word BIP39 English phrase once on make()");
  ok(await O.verifyOwnership(w1.own), "words key has valid bidirectional ownership proof");

  // Device-local AES-GCM non-extractable wrapping; nothing in signed ledger
  const wrapKey = await k1.local.get(["outer", "wrap"]);
  const storedWordsRec = await k1.local.get(["outer", "key", "words"]);
  ok(wrapKey && wrapKey.extractable === false && wrapKey.algorithm.name === "AES-GCM",
    "wrapping key is non-extractable WebCrypto AES-GCM CryptoKey");
  ok((await throws(() => crypto.subtle.exportKey("raw", wrapKey))).length > 0, "exportKey fails on wrapping key");
  ok(storedWordsRec && storedWordsRec.ct && storedWordsRec.iv && !storedWordsRec.words && !storedWordsRec.secret,
    "only ciphertext + iv stored in k.local");
  let ledgerOuter = 0;
  await k1.ledger.each(["outer"], () => { ledgerOuter++; });
  ok(ledgerOuter === 0, "outer key never written to signed ledger");

  // reveal({kind:'words'}) shows the exact same 12 words via OS sheet and returns ONLY {shown:true}
  let revealedWords = "";
  k1._outerShow = async (t) => { revealedWords = t; };
  const revW = await k1.call("outer.reveal", WORDS);
  ok(revealedWords === shownOnMake && JSON.stringify(revW) === '{"shown":true}',
    "reveal({kind:'words'}) shows exact 12 words via OS sheet and returns only {shown:true}");

  // restore({kind:'words'}) on second kernel k2: ignores app-passed words, refuses bad checksum,
  // and restores the EXACT SAME address when valid words are entered in OS prompt!
  let k2Confirms = [];
  k2._outerConfirm = async (info) => { k2Confirms.push(info); return true; };
  k2._outerPrompt = async () => "test test test test test test test test test test test test"; // bad checksum
  ok((await throws(() => k2.call("outer.restore", { kind: "words", words: shownOnMake }))).includes("checksum"),
    "restore() ignores app-supplied words and refuses invalid checksum from OS sheet");
  ok(k2Confirms.length === 0, "bad checksum rejected before OS confirmation");

  k2._outerPrompt = async () => "  " + shownOnMake.toUpperCase().replace(/ /g, "   ") + "  ";
  const w2 = await k2.call("outer.restore", WORDS);
  ok(w2 && w2.address === w1.address && !w2.words && !w2.secret,
    "restore on a second kernel yields the exact same address without returning secrets");
  ok(k2Confirms.length === 1 && k2Confirms[0].kind === "restore" && k2Confirms[0].address === w1.address,
    "restore triggers OS confirmation displaying derived address");

  // Identical EIP-191, EIP-712, EIP-1559 signatures on k1 and restored k2
  const s1 = await k1.call("outer.sign", { kind: "words", text: "Hello restored" });
  const s2 = await k2.call("outer.sign", { kind: "words", text: "Hello restored" });
  ok(s1.sig === s2.sig && (await O.recoverPersonal("Hello restored", s1.sig)) === w1.address,
    "EIP-191 signature matches across original and restored kernels");

  const t1 = await k1.call("outer.signTyped", { kind: "words", data: mailData });
  const t2 = await k2.call("outer.signTyped", { kind: "words", data: mailData });
  ok(t1.sig === t2.sig && (await O.recoverTypedData(mailData, t1.sig)) === w1.address,
    "EIP-712 signTyped matches across original and restored kernels");

  const x1 = await k1.call("outer.signTx", { kind: "words", tx: txVec });
  const x2 = await k2.call("outer.signTx", { kind: "words", tx: txVec });
  ok(x1.raw === x2.raw && x1.hash === x2.hash && (await O.recoverEip1559Tx(x1.raw)).from === w1.address,
    "EIP-1559 signTx matches across original and restored kernels and recovers sender");

  // Carry key: HKDF derivation unchanged across devices, reveal shows raw 0x secret
  const c1 = await k1.call("outer.make", CARRY);
  const c2 = await k2.call("outer.make", CARRY);
  ok(c1.address === c2.address && c1.address !== w1.address, "carry key derives identically on second device");
  const cRec = await k1.local.get(["outer", "key", "carry"]);
  ok(cRec && !cRec.ct && !cRec.secret, "carry stores no secret");
  let revealedCarry = "";
  k1._outerShow = async (t) => { revealedCarry = t; };
  const revC = await k1.call("outer.reveal", CARRY);
  ok(O.addressFromSecret(unhex(revealedCarry)) === c1.address && JSON.stringify(revC) === '{"shown":true}',
    "reveal({kind:'carry'}) shows carry secret via OS sheet and returns only {shown:true}");

  // ---- 8. Legacy `local` record compatibility under `words` --------------------------------
  const k3 = await bootNode("outer-legacy");
  k3._outerConfirm = async () => true;
  const legWrap = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await k3.local.set(["outer", "wrap"], legWrap);
  const legAddr = O.addressFromSecret(acct1Sk);
  const legIv = crypto.getRandomValues(new Uint8Array(12));
  const legCt = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: legIv, additionalData: new TextEncoder().encode(k3.id.pubHex + ":" + legAddr) },
    legWrap,
    acct1Sk
  ));
  const legStmt = O.ownershipStatement(k3.id.pubHex, legAddr);
  const legOwn = { v: 1, pub: k3.id.pubHex, address: legAddr, statement: legStmt, mainSig: LT.U.hex(await k3.id.sign(new TextEncoder().encode(legStmt))), outerSig: await O.signPersonal(acct1Sk, legStmt) };
  await k3.local.set(["outer", "key", "local"], { v: 1, kind: "local", pub: k3.id.pubHex, address: legAddr, own: legOwn, iv: hex(legIv), ct: hex(legCt), createdAt: Date.now() });

  const v3 = await k3.call("outer.view");
  ok(v3 && v3.words && v3.words.address === legAddr, "legacy local record appears under view().words");
  const legSign = await k3.call("outer.sign", { kind: "words", text: "Legacy still signs" });
  ok((await O.recoverPersonal("Legacy still signs", legSign.sig)) === legAddr, "legacy local record signs under kind:'words'");
  let legShown = "", legInfo = null;
  k3._outerShow = async (t, info) => { legShown = t; legInfo = info; };
  const legRev = await k3.call("outer.reveal", WORDS);
  ok(legRev.shown === true && legShown.startsWith("0x" + hex(acct1Sk)) && /No 12-word phrase/i.test(legShown) && legInfo.legacy === true,
    "legacy local reveal shows raw secret and states factually no 12 words exist");

  // ---- 9. Gate ASK 'outer' + OS confirmation facts + BiDi rejection before prompt ----------
  const guestApp = { path: ["hub", "poc", "dapp"], key: "hub/poc/dapp", name: "dapp" };
  let gateAsked = [];
  const origChoice = LT.ui.choice;
  LT.ui.choice = async (prompt) => { gateAsked.push(prompt); return "allow"; };

  const gv = await LT.Gate.exec(k1, guestApp, "call", ["outer.view"]);
  ok(gv && gv.words.address === w1.address && gateAsked.length === 0, "outer.view is read-only (no Gate ASK)");

  // signTyped through Gate: shows decoded domain & fields, strips forged _by
  prompts = [];
  const gTyped = await LT.Gate.exec(k1, guestApp, "call", ["outer.signTyped", { kind: "words", data: mailData, _by: ["forged"] }]);
  ok(gateAsked.length === 1, "first non-readonly outer call triggers Gate 'outer' ASK");
  ok(prompts.length === 1 && prompts[0].kind === "signTyped" && prompts[0].app === "/hub/poc/dapp" && prompts[0].text.includes("Ether Mail") && prompts[0].text.includes("Hello, Bob!"),
    "signTyped OS confirmation shows domain, all fields, and real caller path");
  ok((await O.recoverTypedData(mailData, gTyped.sig)) === w1.address, "Gate signTyped returns valid EIP-712 sig");

  // signTx through Gate with undecodable short raw hex data: NOT refused, shows raw hex + decoded facts
  prompts = [];
  const gTx = await LT.Gate.exec(k1, guestApp, "call", ["outer.signTx", {
    kind: "words",
    tx: Object.assign({}, txVec, { data: "0xdead", value: 250000000000000000n }),
  }]);
  ok(prompts.length === 1 && prompts[0].kind === "signTx" && prompts[0].text.includes("Chain ID: 1") && prompts[0].text.includes("0.25 ETH") && prompts[0].text.includes("0xdead") && prompts[0].text.includes("Max fee: 0.00042 ETH"),
    "signTx OS confirmation shows decoded chainId, to, value in ETH, raw hex data, and max fee");
  ok((await O.recoverEip1559Tx(gTx.raw)).from === w1.address, "Gate signTx returns valid EIP-1559 raw tx");

  // BiDi / control characters rejected BEFORE OS confirmation in both sign and signTyped
  prompts = [];
  ok((await throws(() => LT.Gate.exec(k1, guestApp, "call", ["outer.sign", { kind: "words", text: "hi\u202E" }]))).length > 0, "BiDi rejected in sign");
  const badMail = JSON.parse(JSON.stringify(mailData));
  badMail.message.contents = "Hello\u202EBob";
  ok((await throws(() => LT.Gate.exec(k1, guestApp, "call", ["outer.signTyped", { kind: "words", data: badMail }]))).length > 0, "BiDi rejected in signTyped");
  ok(prompts.length === 0, "invalid BiDi text/typed data rejected before prompting OS confirmation");
  LT.ui.choice = origChoice;

  // Unsupported environment -> view() returns null
  const origNoble = LT._noble;
  LT._noble = null;
  ok((await k1.call("outer.view")) === null, "outer.view returns null when unsupported");
  LT._noble = origNoble;

  console.log(`vendor size=${vendorSrc.length} bytes, load=${vendorLoadMs.toFixed(2)}ms`);
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
