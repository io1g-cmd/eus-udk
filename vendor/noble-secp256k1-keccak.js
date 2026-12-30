// vendor/noble-secp256k1-keccak.js — vendored audited Paul Miller noble/scure libraries (plain browser IIFE).
// Do not edit curve, hash, or derivation logic by hand; regenerate verbatim from pinned upstream npm tarballs.
//
// Upstream 1: @noble/secp256k1@3.3.0
//   Origin:  https://registry.npmjs.org/@noble/secp256k1/-/secp256k1-3.3.0.tgz
//   Tarball SHA-256: 4a49d42521c2382d07785066a35bbfc773bd0aca791423c6a0afc158723191b4
//   index.js SHA-256: 3c634f12acf108c6b11b9501083bb9dbd0eeafdd9855c9a1106d48e37eba3372
//
// Upstream 2: @noble/hashes@2.5.1
//   Origin:  https://registry.npmjs.org/@noble/hashes/-/hashes-2.5.1.tgz
//   Tarball SHA-256: 18479df876992847d34781934b9a516afe86288718e34b7b320fbb02a01254ce
//   _u64.js SHA-256: 7d77cd3ac53dff972d8b1287c179a704c073f1699c9b9ecb701bec6d37d29c04
//   utils.js SHA-256: 5b3845842f4fb7c85cf33eb1071ed1d8db73a7405a72e17223c1d74b6e78f212
//   _md.js SHA-256: 42e514786ef8c7f68c07c9c421a3163541106fd1bec17b97ca3237335cce1807
//   sha2.js SHA-256: 795faf0867cf58ba80587d2b0e717228c75522b45fed04859745e0e5dec69ee6
//   sha3.js SHA-256: 1a00a27c63a7776e1c533838970dc2c205b5293b3cd9b2846e626c6fdd3800b2
//   hmac.js SHA-256: 45426a78e9df007643354b42d3b5be317751816e08123c096f90d91f703013b4
//   pbkdf2.js SHA-256: 75009c89c6f89455293de3dcf6ba057a25e2ab406156f8d64193fe8896771502
//   webcrypto.js SHA-256: 4117e9bddfaf4bdba29147cd702b4a1626963461b40f4c193a8514fffb57265b
//   legacy.js SHA-256: ceeca9363df571a78b8b41d338ee13624be8ee0f19c2955677642b45bdf293d9
//
// Upstream 3: @scure/base@2.5.1
//   Origin:  https://registry.npmjs.org/@scure/base/-/base-2.5.1.tgz
//   Tarball SHA-256: ff986aba579c1677f5554c3dd22d2b95fbbb55aafac5b9d11de928ee3da450b7
//   index.js SHA-256: 3a131ec72a66fa7b1598df0344d33e64d1ffcbb43370b4559c82ab814a02c369
//
// Upstream 4: @scure/bip39@2.5.0
//   Origin:  https://registry.npmjs.org/@scure/bip39/-/bip39-2.5.0.tgz
//   Tarball SHA-256: 7ccc25bbfecdc5507ba0e3340130aa77174e5d5793b9f035eef2076a3fdc7acc
//   wordlists/english.js SHA-256: d87a52ebb094d166717691e624aea3a1bcd45dd04e6c7748e8edb7ae10f3c458
//   index.js SHA-256: c4c8b3e2a23cb8cc30babf2518518b6d7f6f1622b69e2ee6434b327896bdd4f8
//
// Upstream 5: @scure/bip32@2.5.0
//   Origin:  https://registry.npmjs.org/@scure/bip32/-/bip32-2.5.0.tgz
//   Tarball SHA-256: 77f1abf09057607b33984779d1ec6447308b9eff746cf1eb8a900226ec428870
//   index.js SHA-256: 2d8d9edde69fd62ea5d7aaefa80b0dbf2e93042afd38b9dcae2b029cf58fac44
//
// The MIT License (MIT)
// Copyright (c) 2019 Paul Miller (https://paulmillr.com) — @noble/secp256k1
// Copyright (c) 2022 Paul Miller (https://paulmillr.com) — @noble/hashes
// Copyright (c) 2022 Paul Miller (https://paulmillr.com) — @scure/base
// Copyright (c) 2022 Patricio Palladino, Paul Miller (https://paulmillr.com) — @scure/bip39, @scure/bip32
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
(function __lt_vendor_noble_secp256k1_keccak() {
  // --- noble-hashes-2.5.1/_u64.js ---
  const _u64 = (function () {
/**
 * Internal helpers for u64.
 * BigUint64Array is too slow as per 2026, so we implement it using
 * Uint32Array.
 * @privateRemarks TODO: re-check {@link https://issues.chromium.org/issues/42212588}
 * @module
 */
const U32_MASK64 = /* @__PURE__ */ (() => BigInt(2 ** 32 - 1))();
const _32n = /* @__PURE__ */ BigInt(32);
// Split bigint into two 32-bit halves. With `le=true`, returned fields become `{ h: low, l: high
// }` to match little-endian word order rather than the property names.
function fromBig(n, le = false) {
    if (le)
        return { h: Number(n & U32_MASK64), l: Number((n >> _32n) & U32_MASK64) };
    return { h: Number((n >> _32n) & U32_MASK64) | 0, l: Number(n & U32_MASK64) | 0 };
}
// Split bigint list into `[highWords, lowWords]` when `le=false`; with `le=true`, the first array
// holds the low halves because `fromBig(...)` swaps the semantic meaning of `h` and `l`.
function split(lst, le = false) {
    const len = lst.length;
    let Ah = new Uint32Array(len);
    let Al = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
        const { h, l } = fromBig(lst[i], le);
        [Ah[i], Al[i]] = [h, l];
    }
    return [Ah, Al];
}
// Combine explicit `(high, low)` 32-bit halves into a bigint; `>>> 0` normalizes signed JS
// bitwise results back to uint32 first, and little-endian callers must swap.
const toBig = (h, l) => (BigInt(h >>> 0) << _32n) | BigInt(l >>> 0);
// Split a JS number into u32 halves without a BigInt allocation. Exact only for integers
// `0 <= n < 2**53`; callers use it on byte / bit counters, which JS length math caps far below
// that (an ArrayBuffer cannot exceed 2**53 - 1 bytes).
const fromNumH = (n) => (n / 2 ** 32) | 0;
const fromNumL = (n) => n >>> 0;
// Drop-in replacement for `view.setBigUint64(byteOffset, BigInt(n), isLE)` without the per-call
// BigInt allocation. Same `n < 2**53` precondition as `fromNumH`/`fromNumL`.
function setU64FromNum(view, byteOffset, n, isLE) {
    const h = fromNumH(n);
    const l = fromNumL(n);
    view.setUint32(byteOffset, isLE ? l : h, isLE);
    view.setUint32(byteOffset + 4, isLE ? h : l, isLE);
}
// High 32-bit half of a 64-bit logical right shift for `s` in `0..31`.
const shrSH = (h, _l, s) => h >>> s;
// Low 32-bit half of a 64-bit logical right shift, valid for `s` in `1..31`.
const shrSL = (h, l, s) => (h << (32 - s)) | (l >>> s);
// High 32-bit half of a 64-bit right rotate, valid for `s` in `1..31`.
const rotrSH = (h, l, s) => (h >>> s) | (l << (32 - s));
// Low 32-bit half of a 64-bit right rotate, valid for `s` in `1..31`.
const rotrSL = (h, l, s) => (h << (32 - s)) | (l >>> s);
// High 32-bit half of a 64-bit right rotate, valid for `s` in `33..63`; `32` uses `rotr32*`.
const rotrBH = (h, l, s) => (h << (64 - s)) | (l >>> (s - 32));
// Low 32-bit half of a 64-bit right rotate, valid for `s` in `33..63`; `32` uses `rotr32*`.
const rotrBL = (h, l, s) => (h >>> (s - 32)) | (l << (64 - s));
// High 32-bit half of a 64-bit right rotate for `s === 32`; this is just the swapped low half.
const rotr32H = (_h, l) => l;
// Low 32-bit half of a 64-bit right rotate for `s === 32`; this is just the swapped high half.
const rotr32L = (h, _l) => h;
// 64-bit left rotates (rotl*) are not defined here: sha3.ts, their only consumer, keeps
// local copies so V8 inlines them into keccakP.
// Add two split 64-bit words and return the split `{ h, l }` sum.
// JS uses 32-bit signed integers for bitwise operations, so we cannot simply shift the carry out
// of the low sum and instead use division.
function add(Ah, Al, Bh, Bl) {
    const l = (Al >>> 0) + (Bl >>> 0);
    return { h: (Ah + Bh + ((l / 2 ** 32) | 0)) | 0, l: l | 0 };
}
// Addition with more than 2 elements
// Unmasked low-word accumulator for 3-way addition; pass the raw result into `add3H(...)`.
const add3L = (Al, Bl, Cl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0);
// High-word finalize step for 3-way addition; `low` must be the untruncated output of `add3L(...)`.
const add3H = (low, Ah, Bh, Ch) => (Ah + Bh + Ch + ((low / 2 ** 32) | 0)) | 0;
// Unmasked low-word accumulator for 4-way addition; pass the raw result into `add4H(...)`.
const add4L = (Al, Bl, Cl, Dl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0);
// High-word finalize step for 4-way addition; `low` must be the untruncated output of `add4L(...)`.
const add4H = (low, Ah, Bh, Ch, Dh) => (Ah + Bh + Ch + Dh + ((low / 2 ** 32) | 0)) | 0;
// Unmasked low-word accumulator for 5-way addition; pass the raw result into `add5H(...)`.
const add5L = (Al, Bl, Cl, Dl, El) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0) + (El >>> 0);
// High-word finalize step for 5-way addition; `low` must be the untruncated output of `add5L(...)`.
const add5H = (low, Ah, Bh, Ch, Dh, Eh) => (Ah + Bh + Ch + Dh + Eh + ((low / 2 ** 32) | 0)) | 0;
// prettier-ignore


return { add, add3H, add3L, add4H, add4L, add5H, add5L, fromBig, fromNumH, fromNumL, rotr32H, rotr32L, rotrBH, rotrBL, rotrSH, rotrSL, setU64FromNum, shrSH, shrSL, split, toBig };
  })();
  // --- noble-hashes-2.5.1/utils.js ---
  const _utils = (function () {
/**
 * Checks if something is Uint8Array. Be careful: nodejs Buffer will return true.
 * @param a - value to test
 * @returns `true` when the value is a Uint8Array-compatible view.
 * @example
 * Check whether a value is a Uint8Array-compatible view.
 * ```ts
 * isBytes(new Uint8Array([1, 2, 3]));
 * ```
 */
function isBytes(a) {
    // Plain `instanceof Uint8Array` is too strict for some Buffer / proxy / cross-realm cases.
    // The fallback still requires a real ArrayBuffer view, so plain
    // JSON-deserialized `{ constructor: ... }` spoofing is rejected, and
    // `BYTES_PER_ELEMENT === 1` keeps the fallback on byte-oriented views.
    return (a instanceof Uint8Array ||
        (ArrayBuffer.isView(a) &&
            a.constructor.name === 'Uint8Array' &&
            'BYTES_PER_ELEMENT' in a &&
            a.BYTES_PER_ELEMENT === 1));
}
// Shared error-message prefix builder. Only called on throw paths, so assert
// success paths never pay for the string concatenation.
const atitle = (title) => (title ? `"${title}" ` : '');
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/**
 * Asserts something is a non-negative integer.
 * @param n - number to validate
 * @param title - label included in thrown errors
 * @returns The validated number.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Validate a non-negative integer option.
 * ```ts
 * anumber(32, 'length');
 * ```
 */
function anumber(n, title = '') {
    if (typeof n !== 'number')
        throw new TypeError(atitle(title) + 'expected number, got ' + typeof n);
    if (!Number.isSafeInteger(n) || n < 0)
        throw new RangeError(atitle(title) + 'expected integer >= 0, got ' + n);
    return n;
}
/**
 * Validates an output length for APIs that allocate their own output.
 * @param length - Requested number of bytes.
 * @param title - Argument name used in errors.
 * @returns The validated length.
 * @throws If the length is not a number. {@link TypeError}
 * @throws If the length is invalid or reaches 512 MiB. {@link RangeError}
 * @example
 * ```ts
 * import { _checkOutputLength } from '@noble/hashes/utils.js';
 * const out = new Uint8Array(_checkOutputLength(32));
 * ```
 * @internal
 */
function _checkOutputLength(length, title = 'outputLen') {
    anumber(length, title);
    if (length >= 2 ** 29)
        throw new RangeError(atitle(title) + 'expected fewer than 2^29 bytes');
    return length;
}
/**
 * Asserts something is a boolean.
 * @param value - value to validate
 * @param title - label included in thrown errors
 * @returns The validated boolean.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Validate a boolean option.
 * ```ts
 * abool(true, 'enableXOF');
 * ```
 */
function abool(value, title = '') {
    if (typeof value !== 'boolean')
        throw new TypeError(atitle(title) + 'expected boolean, got type=' + typeof value);
    return value;
}
/**
 * Asserts something is Uint8Array.
 * @param value - value to validate
 * @param length - optional exact length constraint
 * @param title - label included in thrown errors
 * @returns The validated byte array.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Validate that a value is a byte array.
 * ```ts
 * abytes(new Uint8Array([1, 2, 3]));
 * ```
 */
function abytes(value, length, title = '') {
    // Success path first: this runs at the start of every update() / digestInto(), and the
    // common `abytes(data)` form must not pay for length handling it does not use.
    if (isBytes(value) && (length === undefined || value.length === length))
        return value;
    // Error path: recompute freely to build the exact message.
    if (length !== undefined)
        anumber(length, 'length');
    const bytes = isBytes(value);
    const ofLen = length !== undefined ? ` of length ${length}` : '';
    const got = bytes ? `length=${value.length}` : `type=${typeof value}`;
    const message = atitle(title) + 'expected Uint8Array' + ofLen + ', got ' + got;
    if (!bytes)
        throw new TypeError(message);
    throw new RangeError(message);
}
/**
 * Copies bytes into a fresh Uint8Array.
 * Buffer-style slices can alias the same backing store, so callers that need ownership should copy.
 * @param bytes - source bytes to clone
 * @returns Freshly allocated copy of `bytes`.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Clone a byte array before mutating it.
 * ```ts
 * const copy = copyBytes(new Uint8Array([1, 2, 3]));
 * ```
 */
function copyBytes(bytes) {
    // `Uint8Array.from(...)` would also accept arrays / other typed arrays. Keep this helper strict
    // because callers use it at byte-validation boundaries before mutating the detached copy.
    return Uint8Array.from(abytes(bytes));
}
/**
 * Asserts something is a wrapped hash constructor.
 * @param h - hash constructor to validate
 * @throws On wrong argument types or invalid hash wrapper shape. {@link TypeError}
 * @throws On invalid hash metadata ranges or values. {@link RangeError}
 * @throws If the hash metadata allows empty outputs or block sizes. {@link Error}
 * @example
 * Validate a callable hash wrapper.
 * ```ts
 * import { ahash } from '@noble/hashes/utils.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * ahash(sha256);
 * ```
 */
function ahash(h) {
    if (typeof h !== 'function' || typeof h.create !== 'function')
        throw new TypeError('expected hash wrapped by utils.createHasher');
    if (Object.prototype.hasOwnProperty.call(h, 'tupleMode') && h.tupleMode)
        throw new TypeError('expected a byte-stream hash');
    anumber(h.outputLen);
    anumber(h.blockLen);
    // HMAC and KDF callers treat these as real byte lengths; allowing zero lets fake wrappers pass
    // validation and can produce empty outputs instead of failing fast.
    if (h.outputLen < 1 || h.blockLen < 1)
        throw new Error('hash blockLen / outputLen must be >= 1');
}
// Brand check via the built-in tag: plain, null-prototype, class-instance, cross-realm and Proxy
// objects all report "[object Object]"; exotic built-ins (Date, Map, RegExp, Error, Promise, boxed
// primitives, ArrayBuffer, typed arrays, arguments...) report their own tag and are rejected
// instead of being silently treated as an empty options object.
const aobject = (value, label) => {
    if (value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.prototype.toString.call(value) !== '[object Object]')
        throw new TypeError(atitle(label === 'object' ? '' : label) + 'expected object, got type=' + typeof value);
};
const aopts = (value, label) => {
    aobject(value, label);
    // Prototype does not matter (class instances, null-prototype and cross-realm objects are
    // fine); known keys are checked one by one in checkOpts() instead.
    if (ArrayBuffer.isView(value))
        throw new TypeError(`"${label}" expected object, got ArrayBuffer view`);
    // Object.assign() treats an own "__proto__" source key as a write to the target's legacy
    // prototype setter. Reject it before merging so inherited option values cannot be injected.
    if (hasOwn(value, '__proto__'))
        throw new TypeError(`"${label}.__proto__" is not allowed`);
};
/**
 * Asserts a hash instance has not been destroyed or finished.
 * @param instance - hash instance to validate
 * @param checkFinished - whether to reject finalized instances
 * @throws If `checkFinished` is not a boolean. {@link TypeError}
 * @throws If the hash instance has already been destroyed or finalized. {@link Error}
 * @example
 * Validate that a hash instance is still usable.
 * ```ts
 * import { aexists } from '@noble/hashes/utils.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const hash = sha256.create();
 * aexists(hash);
 * ```
 */
function aexists(instance, checkFinished = true) {
    // Runs on every update()/digestInto(); the flags are library-owned booleans, so only their
    // truthiness is checked - re-validating their type per call was pure hot-path overhead.
    // `checkFinished` is caller-provided, so it must still be a real boolean.
    if (checkFinished !== true && checkFinished !== false)
        throw new TypeError('"checkFinished" expected boolean, got type=' + typeof checkFinished);
    if (instance.destroyed)
        throw new Error('hash was destroyed');
    if (checkFinished && instance.finished)
        throw new Error('digest() was already called');
}
/**
 * Asserts output is a sufficiently-sized byte array.
 * @param out - destination buffer
 * @param instance - hash instance providing output length
 * Oversized buffers are allowed; downstream code only promises to fill the first `outputLen` bytes.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Validate a caller-provided digest buffer.
 * ```ts
 * import { aoutput } from '@noble/hashes/utils.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const hash = sha256.create();
 * aoutput(new Uint8Array(hash.outputLen), hash);
 * ```
 */
function aoutput(out, instance) {
    abytes(out, undefined, 'output');
    // `outputLen` is a library-owned readonly number; the negated comparison keeps failing fast
    // when it is missing/NaN (comparisons with undefined/NaN are false) without an anumber() call.
    const min = instance.outputLen;
    if (!(out.length >= min)) {
        throw new RangeError('"output" expected length >= ' + min);
    }
}
/**
 * Casts a typed array view to Uint8Array.
 * @param arr - source typed array
 * @returns Uint8Array view over the same buffer.
 * @example
 * Reinterpret a typed array as bytes.
 * ```ts
 * u8(new Uint32Array([1, 2]));
 * ```
 */
function u8(arr) {
    return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
}
/**
 * Casts a typed array view to Uint32Array.
 * `arr.byteOffset` must already be 4-byte aligned or the platform
 * Uint32Array constructor will throw.
 * @param arr - source typed array
 * @returns Uint32Array view over the same buffer.
 * @example
 * Reinterpret a byte array as 32-bit words.
 * ```ts
 * u32(new Uint8Array(8));
 * ```
 */
function u32(arr) {
    return new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
}
/**
 * Signed word view for SHA-3 and scrypt. Keep byte lengths full-width for large inputs.
 * @param arr - source view with a four-byte-aligned offset
 * @returns Signed view over the complete words in the source.
 * @internal
 */
function _i32(arr) {
    return new Int32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
}
/**
 * Zeroizes typed arrays in place. Warning: JS provides no guarantees.
 * @param arrays - arrays to overwrite with zeros
 * @example
 * Zeroize sensitive buffers in place.
 * ```ts
 * clean(new Uint8Array([1, 2, 3]));
 * ```
 */
function clean(...arrays) {
    for (let i = 0; i < arrays.length; i++) {
        arrays[i].fill(0);
    }
}
/**
 * Creates a DataView for byte-level manipulation.
 * @param arr - source typed array
 * @returns DataView over the same buffer region.
 * @example
 * Create a DataView over an existing buffer.
 * ```ts
 * createView(new Uint8Array(4));
 * ```
 */
function createView(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
}
/**
 * Rotate-right operation for uint32 values.
 * @param word - source word
 * @param shift - shift amount in bits
 * @returns Rotated word.
 * @example
 * Rotate a 32-bit word to the right.
 * ```ts
 * rotr(0x12345678, 8);
 * ```
 */
function rotr(word, shift) {
    return (word << (32 - shift)) | (word >>> shift);
}
/**
 * Rotate-left operation for uint32 values.
 * @param word - source word
 * @param shift - shift amount in bits
 * @returns Rotated word.
 * @example
 * Rotate a 32-bit word to the left.
 * ```ts
 * rotl(0x12345678, 8);
 * ```
 */
function rotl(word, shift) {
    return (word << shift) | ((word >>> (32 - shift)) >>> 0);
}
/** Whether the current platform is little-endian. */
const isLE = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([0x11223344]).buffer)[0] === 0x44)();
/**
 * Byte-swap operation for uint32 values.
 * @param word - source word
 * @returns Word with reversed byte order.
 * @example
 * Reverse the byte order of a 32-bit word.
 * ```ts
 * byteSwap(0x11223344);
 * ```
 */
function byteSwap(word) {
    return (((word << 24) & 0xff000000) |
        ((word << 8) & 0xff0000) |
        ((word >>> 8) & 0xff00) |
        ((word >>> 24) & 0xff));
}
/**
 * Conditionally byte-swaps one 32-bit word on big-endian platforms.
 * @param n - source word
 * @returns Original or byte-swapped word depending on platform endianness.
 * @example
 * Normalize a 32-bit word for host endianness.
 * ```ts
 * swap8IfBE(0x11223344);
 * ```
 */
const swap8IfBE = isLE
    ? (n) => n
    : (n) => byteSwap(n) >>> 0;
/**
 * Byte-swaps every word of a Uint32Array in place.
 * @param arr - array to mutate
 * @returns The same array after mutation; callers pass live state arrays here.
 * @example
 * Reverse the byte order of every word in place.
 * ```ts
 * byteSwap32(new Uint32Array([0x11223344]));
 * ```
 */
function byteSwap32(arr) {
    for (let i = 0; i < arr.length; i++) {
        arr[i] = byteSwap(arr[i]);
    }
    return arr;
}
/**
 * Conditionally byte-swaps a Uint32Array on big-endian platforms.
 * @param u - array to normalize for host endianness
 * @returns Original or byte-swapped array depending on platform endianness.
 *   On big-endian runtimes this mutates `u` in place via `byteSwap32(...)`.
 * @example
 * Normalize a word array for host endianness.
 * ```ts
 * swap32IfBE(new Uint32Array([0x11223344]));
 * ```
 */
const swap32IfBE = isLE
    ? (u) => u
    : byteSwap32;
// Built-in hex conversion https://caniuse.com/mdn-javascript_builtins_uint8array_fromhex
const hasHexBuiltin = /* @__PURE__ */ (() => 
// @ts-ignore
typeof Uint8Array.from([]).toHex === 'function' && typeof Uint8Array.fromHex === 'function')();
// Array where index 0xf0 (240) is mapped to string 'f0'
const hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
/**
 * Convert byte array to hex string.
 * Uses the built-in function when available and assumes it matches the tested
 * fallback semantics.
 * @param bytes - bytes to encode
 * @returns Lowercase hexadecimal string.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Convert bytes to lowercase hexadecimal.
 * ```ts
 * bytesToHex(Uint8Array.from([0xca, 0xfe, 0x01, 0x23])); // 'cafe0123'
 * ```
 */
function bytesToHex(bytes) {
    abytes(bytes);
    // @ts-ignore
    if (hasHexBuiltin)
        return bytes.toHex();
    // `hex += hexes[byte]` per byte would keep millions of tiny string pieces alive for large
    // inputs. Joining 4096 bytes at a time adds one flat string per batch instead.
    // for-of (not an index loop) throws TypeError on detached buffers instead of returning ''.
    const batch = [];
    let hex = '';
    for (const byte of bytes) {
        batch.push(hexes[byte]);
        if (batch.length === 4096) {
            hex += batch.join('');
            batch.length = 0;
        }
    }
    return hex + batch.join('');
}
// Strict ASCII nibble parser: non-ASCII hex lookalikes are rejected as undefined.
// ASCII codes: '0'..'9' = 48..57, 'A'..'F' = 65..70, 'a'..'f' = 97..102.
// prettier-ignore
function asciiToBase16(ch) {
    return ch >= 48 && ch <= 57 ? ch - 48 // '2' => 50-48
        : ch >= 65 && ch <= 70 ? ch - (65 - 10) // 'B' => 66-(65-10)
            : ch >= 97 && ch <= 102 ? ch - (97 - 10) // 'b' => 98-(97-10)
                : undefined;
}
/**
 * Convert hex string to byte array. Uses built-in function, when available.
 * @param hex - hexadecimal string to decode
 * @returns Decoded bytes.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Decode lowercase hexadecimal into bytes.
 * ```ts
 * hexToBytes('cafe0123'); // Uint8Array.from([0xca, 0xfe, 0x01, 0x23])
 * ```
 */
function hexToBytes(hex) {
    if (typeof hex !== 'string')
        throw new TypeError('hex string expected, got ' + typeof hex);
    if (hasHexBuiltin) {
        try {
            return Uint8Array.fromHex(hex);
        }
        catch (error) {
            if (error instanceof SyntaxError)
                throw new RangeError(error.message);
            throw error;
        }
    }
    const hl = hex.length;
    const al = hl / 2;
    if (hl % 2)
        throw new RangeError('hex string expected, got unpadded hex of length ' + hl);
    const array = new Uint8Array(al);
    for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
        const n1 = asciiToBase16(hex.charCodeAt(hi)); // parse first char, multiply it by 16
        const n2 = asciiToBase16(hex.charCodeAt(hi + 1)); // parse second char
        if (n1 === undefined || n2 === undefined) {
            const char = hex[hi] + hex[hi + 1];
            throw new RangeError('hex string expected, got non-hex character "' + char + '" at index ' + hi);
        }
        array[ai] = n1 * 16 + n2; // example: 'A9' => 10*16 + 9
    }
    return array;
}
/**
 * Yields to the host task scheduler so timers, I/O, and rendering can make progress.
 * Uses the Web Scheduling API when available or `setTimeout` as a cross-platform fallback.
 * Host-task yields are much slower than microtasks (roughly 1ms with the timer fallback), so
 * async loops should use `asyncTick >= 10` to amortize scheduling overhead to about 10% while
 * still allowing other event-loop work to proceed.
 * @param onReject - optional cleanup invoked only if the host yield fails
 * @example
 * Yield to the next scheduler tick.
 * ```ts
 * await nextTick();
 * ```
 */
function nextTick(onReject) {
    const host = globalThis;
    if (typeof host.scheduler?.yield === 'function') {
        const promise = host.scheduler.yield();
        // Keep the original scheduler rejection; this handler exists only for cleanup.
        if (onReject)
            promise.catch(onReject);
        return promise;
    }
    return new Promise((resolve) => host.setTimeout(resolve, 0));
}
/**
 * Returns control to the host event loop every `tick` milliseconds to avoid blocking long loops.
 * @param iters - number of loop iterations to run
 * @param tick - maximum time slice in milliseconds
 * @param cb - callback executed on each iteration
 * @param onReject - optional cleanup invoked only if a host yield fails
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Run a loop that periodically yields back to the event loop.
 * ```ts
 * await asyncLoop(2, 0, () => {});
 * ```
 */
async function asyncLoop(iters, tick, cb, onReject) {
    anumber(iters, 'iters');
    anumber(tick, 'tick');
    if (typeof cb !== 'function')
        throw new TypeError('callback must be a function');
    // Callback is synchronous by contract; asyncLoop only yields between sync work windows.
    let ts = Date.now();
    for (let i = 0; i < iters; i++) {
        cb(i);
        // Date.now() is not monotonic, so in case if clock goes backwards we return return control too
        const diff = Date.now() - ts;
        if (diff >= 0 && diff < tick)
            continue;
        await nextTick(onReject);
        // Track only synchronous work time; scheduler delay after yielding is outside our budget.
        ts = Date.now();
    }
}
/**
 * Converts string to bytes using UTF8 encoding.
 * Built-in doesn't validate input to be string: we do the check.
 * Non-ASCII details are delegated to the platform `TextEncoder`.
 * @param str - string to encode
 * @returns UTF-8 encoded bytes.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Encode a string as UTF-8 bytes.
 * ```ts
 * utf8ToBytes('abc'); // Uint8Array.from([97, 98, 99])
 * ```
 */
function utf8ToBytes(str) {
    if (typeof str !== 'string')
        throw new TypeError('string expected');
    const encoded = new TextEncoder().encode(str);
    try {
        // Copy into the current realm for Firefox extension contexts. Callers that own the returned
        // buffer can then wipe it independently of TextEncoder's temporary result.
        return new Uint8Array(encoded); // https://bugzil.la/1681809
    }
    finally {
        clean(encoded);
    }
}
/**
 * Helper for KDFs: consumes Uint8Array or string.
 * String inputs are UTF-8 encoded; byte-array inputs stay aliased to the caller buffer.
 * @param data - user-provided KDF input
 * @param errorTitle - label included in thrown errors
 * @returns Byte representation of the input.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Normalize KDF input to bytes.
 * ```ts
 * kdfInputToBytes('password');
 * ```
 */
function kdfInputToBytes(data, errorTitle = '') {
    if (typeof data === 'string')
        return utf8ToBytes(data);
    return abytes(data, undefined, errorTitle);
}
/**
 * Copies several Uint8Arrays into one.
 * @param arrays - arrays to concatenate
 * @returns Concatenated byte array.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Concatenate multiple byte arrays.
 * ```ts
 * concatBytes(new Uint8Array([1]), new Uint8Array([2]));
 * ```
 */
function concatBytes(...arrays) {
    let sum = 0;
    for (let i = 0; i < arrays.length; i++) {
        const a = arrays[i];
        abytes(a);
        sum += a.length;
    }
    const res = new Uint8Array(sum);
    for (let i = 0, pad = 0; i < arrays.length; i++) {
        const a = arrays[i];
        res.set(a, pad);
        pad += a.length;
    }
    return res;
}
/**
 * Validates declared required and optional field types on a plain object.
 * This walks field schemas and formats detailed errors, so avoid it on hot paths; use direct
 * one-line guards such as `abytes()`, `abool()`, or `anumber()` instead.
 * @param object - object to validate
 * @param fields - map of required field names to expected types
 * @param optFields - map of optional field names to expected types
 * @param title - label included in thrown errors
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Validate required and optional option fields.
 * ```ts
 * validateObject({ N: 1024, dkLen: 32 }, { N: 'number' }, { dkLen: 'number' });
 * ```
 */
const validateObject = (object, fields = {}, optFields = {}, title = 'object') => {
    aobject(object, title);
    aobject(fields, 'fields');
    aobject(optFields, 'optFields');
    function checkField(fieldName, expectedType, isOpt) {
        const label = title === 'object' ? `param "${String(fieldName)}"` : `"${title}.${String(fieldName)}"`;
        // Config fields must be explicit own properties. Optional inherited values are rejected too
        // because callers keep reading the same options object after validation.
        const val = object[fieldName];
        // Runtime objects such as Field instances intentionally satisfy required method slots
        // via their shared prototype.
        if (!hasOwn(object, fieldName) && (isOpt ? val !== undefined : expectedType !== 'function')) {
            throw new TypeError(`${label} is invalid: expected own property`);
        }
        if (isOpt && val === undefined)
            return;
        const current = typeof val;
        if (current !== expectedType || val === null)
            throw new TypeError(`${label} is invalid: expected ${expectedType}, got ${current}`);
    }
    const iter = (f, isOpt) => Object.entries(f).forEach(([k, v]) => checkField(k, v, isOpt));
    iter(fields, false);
    iter(optFields, true);
};
/**
 * Merges default options and passed options.
 * @param defaults - base option object
 * @param opts - user overrides
 * @param title - label included in thrown override errors
 * @param keys - extra option keys the caller reads (besides `defaults` keys). Each must be an own
 *   property of `opts` if present; values inherited from `Object.prototype` are ignored and other
 *   inherited values throw.
 * @returns Fresh merged option object with a null prototype.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Merge user overrides onto default options.
 * ```ts
 * checkOpts({ dkLen: 32 }, { asyncTick: 10 });
 * ```
 */
function checkOpts(defaults, opts, title = 'opts', keys = []) {
    aopts(defaults, 'defaults');
    if (opts !== undefined)
        aopts(opts, title);
    // Callers read optional fields directly, so omitted values must not fall through to ambient
    // Object.prototype pollution (for example a forged `dkLen` changing SHAKE's default output).
    const merged = Object.assign(Object.create(null), defaults, opts);
    if (opts === undefined)
        return merged;
    // Fast path: a plain / null-prototype object can only inherit from Object.prototype, whose
    // values Object.assign() already skipped (pollution ignored). Only own non-enumerable keys remain.
    const proto = Object.getPrototypeOf(opts);
    if ((proto === Object.prototype || proto === null) &&
        Object.getOwnPropertyNames(opts).length === Object.keys(opts).length)
        return merged;
    for (const k of keys.concat(Object.keys(defaults))) {
        // Object.assign() only copies own enumerable keys: pick up own non-enumerable ones too.
        if (hasOwn(opts, k)) {
            if (!Object.prototype.propertyIsEnumerable.call(opts, k))
                merged[k] = opts[k];
        }
        else if (k in opts) {
            // Reject inherited option keys unless they come from polluted Object.prototype.
            for (let p = proto; p !== null; p = Object.getPrototypeOf(p)) {
                if (!hasOwn(p, k))
                    continue;
                if (p === Object.prototype)
                    break; // pollution: ignore
                throw new TypeError(`"${k}" option must be an own property`);
            }
        }
    }
    return merged;
}
/**
 * Absorbs a message and digests it, destroying the owned instance if either step throws.
 * @param hash - Owned hash instance.
 * @param message - Message to absorb.
 * @returns Digest bytes.
 * @example
 * ```ts
 * import { sha256 } from '@noble/hashes/sha2.js';
 * import { _hashOnce } from '@noble/hashes/utils.js';
 * const digest = _hashOnce(sha256.create(), Uint8Array.of(1));
 * ```
 * @internal
 */
function _hashOnce(hash, message) {
    try {
        // Fail on an unusable output length (e.g. a huge XOF dkLen) before absorbing a possibly
        // large message, instead of hashing it all and only then rejecting the allocation.
        _checkOutputLength(hash.outputLen);
        return hash.update(message).digest();
    }
    catch (error) {
        hash.destroy();
        throw error;
    }
}
/**
 * Allocates and fills an owned digest buffer, wiping it and the hash on failure.
 * @param hash - Hash instance to finalize.
 * @returns Digest bytes.
 * @throws If the digest size has the wrong type. {@link TypeError}
 * @throws If the digest size is out of range. {@link RangeError}
 * @example
 * ```ts
 * import { shake128 } from '@noble/hashes/sha3.js';
 * import { _digestOutput } from '@noble/hashes/utils.js';
 * const digest = _digestOutput(shake128.create().update(Uint8Array.of(1)));
 * ```
 * @internal
 */
function _digestOutput(hash) {
    let out;
    try {
        out = new Uint8Array(_checkOutputLength(hash.outputLen));
        hash.digestInto(out);
        return out;
    }
    catch (error) {
        if (out)
            clean(out);
        hash.destroy();
        throw error;
    }
}
/**
 * Wraps a stateful hash with a bounded direct path for ordinary byte arrays.
 * Algorithm-specific padding, scratch leasing, reentry, and cleanup remain inside `direct`.
 * @param stateful - Existing createHasher-compatible fallback.
 * @param maxLen - Largest input length accepted by the direct path, inclusive.
 * @param direct - Closed short-input implementation.
 * @param onlyDefaultOpts - Whether any supplied options object must use the stateful path.
 * @returns Frozen callable hash with the stateful wrapper's public metadata.
 * @example
 * Wrap a one-block implementation whose padding accepts at most 55 input bytes.
 * ```ts
 * const hash = _wrapShortHash(stateful, 55, direct);
 * ```
 */
function _wrapShortHash(stateful, maxLen, direct, onlyDefaultOpts = false) {
    const U8_PROTOTYPE = Uint8Array.prototype;
    const GET_PROTOTYPE = Object.getPrototypeOf;
    const IS_VIEW = ArrayBuffer.isView;
    const HAS_OWN = Object.prototype.hasOwnProperty;
    const GET_TAG = Object.getOwnPropertyDescriptor(GET_PROTOTYPE(U8_PROTOTYPE), Symbol.toStringTag).get;
    const oneShot = (msg, opts) => 
    // These intrinsic checks cannot invoke input-controlled code: Proxies fail isView before
    // getPrototypeOf, while subclasses, Buffer, cross-realm views, and forged metadata stay on the
    // stateful path. Passing all checks guarantees a plain Uint8Array, so abytes(msg) is skipped.
    (onlyDefaultOpts && opts !== undefined) ||
        !IS_VIEW(msg) ||
        GET_PROTOTYPE(msg) !== U8_PROTOTYPE ||
        GET_TAG.call(msg) !== 'Uint8Array' ||
        HAS_OWN.call(msg, 'length') ||
        HAS_OWN.call(msg, 'buffer') ||
        HAS_OWN.call(msg, 'byteOffset') ||
        HAS_OWN.call(msg, 'byteLength') ||
        msg.length > maxLen
        ? stateful(msg, opts)
        : direct(msg, msg.length);
    return Object.freeze(Object.assign(oneShot, stateful));
}
function _initHasher(hashC, hashCons, info) {
    const tmp = hashCons(undefined);
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.canXOF = tmp.canXOF;
    hashC.create = (opts) => hashCons(opts);
    if (info)
        Object.assign(hashC, info);
    return Object.freeze(hashC);
}
/**
 * Internal factory for library-owned fixed-output hashes with static metadata and `outputLen`.
 * Avoids pulling `checkOpts` and `_checkOutputLength` into tree-shaken bundles.
 * @param hashCons - hash constructor or factory
 * @param info - library-owned metadata such as DER OID
 * @returns Frozen callable hash wrapper with `.create()`.
 * @example
 * ```ts
 * import { _createHasher } from '@noble/hashes/utils.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const wrapped = _createHasher(sha256.create);
 * wrapped(new Uint8Array([1]));
 * ```
 * @internal
 */
function _createHasher(hashCons, info) {
    const hashC = (msg, opts) => {
        const h = hashCons(opts);
        try {
            return h.update(msg).digest();
        }
        catch (error) {
            h.destroy();
            throw error;
        }
    };
    return _initHasher(hashC, hashCons, info);
}
/**
 * Internal factory for library-owned XOF / variable-output hashes. Validates `outputLen` before
 * absorbing input via `_hashOnce`, without pulling public `createHasher`'s `info` checks.
 * @param hashCons - hash constructor or factory
 * @param info - library-owned metadata such as DER OID
 * @returns Frozen callable hash wrapper with `.create()`.
 * @example
 * ```ts
 * import { _createXOFHasher } from '@noble/hashes/utils.js';
 * import { shake128 } from '@noble/hashes/sha3.js';
 * const wrapped = _createXOFHasher(shake128.create);
 * wrapped(new Uint8Array([1]));
 * ```
 * @internal
 */
function _createXOFHasher(hashCons, info) {
    const hashC = (msg, opts) => _hashOnce(hashCons(opts), msg);
    return _initHasher(hashC, hashCons, info);
}
/**
 * Creates a callable hash function from a stateful class constructor.
 * @param hashCons - hash constructor or factory
 * @param info - optional metadata such as DER OID
 * @returns Frozen callable hash wrapper with `.create()`.
 *   Wrapper construction eagerly calls `hashCons(undefined)` once to read
 *   `outputLen` / `blockLen`, so constructor side effects happen at module
 *   init time.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Wrap a stateful hash constructor into a callable helper.
 * ```ts
 * import { createHasher } from '@noble/hashes/utils.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const wrapped = createHasher(sha256.create, { oid: sha256.oid });
 * wrapped(new Uint8Array([1]));
 * ```
 */
function createHasher(hashCons, info = {}) {
    if (typeof hashCons !== 'function')
        throw new TypeError('"hashCons" expected function, got type=' + typeof hashCons);
    info = checkOpts({}, info, 'info', ['oid']);
    return _createXOFHasher(hashCons, info);
}
/**
 * Cryptographically secure PRNG backed by `crypto.getRandomValues`.
 * @param bytesLength - number of random bytes to generate
 * @returns Random bytes.
 * The platform `getRandomValues()` implementation still defines any
 * single-call length cap, and this helper rejects oversize requests
 * with a stable library `RangeError` instead of host-specific errors.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @throws If the current runtime does not provide `crypto.getRandomValues`. {@link Error}
 * @example
 * Generate a fresh random key or nonce.
 * ```ts
 * const key = randomBytes(16);
 * ```
 */
function randomBytes(bytesLength = 32) {
    // Match the repo's other length-taking helpers instead of relying on Uint8Array coercion.
    anumber(bytesLength, 'bytesLength');
    const cr = typeof globalThis === 'object' ? globalThis.crypto : null;
    if (typeof cr?.getRandomValues !== 'function')
        throw new Error('crypto.getRandomValues must be defined');
    // Web Cryptography API Level 2 §10.1.1:
    // if `byteLength > 65536`, throw `QuotaExceededError`.
    // Keep the guard explicit so callers can see the quota in code
    // instead of discovering it by reading the spec or host errors.
    // This wrapper surfaces the same quota as a stable library RangeError.
    if (bytesLength > 65536)
        throw new RangeError(`"bytesLength" expected <= 65536, got ${bytesLength}`);
    return cr.getRandomValues(new Uint8Array(bytesLength));
}
/**
 * Creates OID metadata for NIST hashes with prefix `06 09 60 86 48 01 65 03 04 02`.
 * @param suffix - final OID byte for the selected hash.
 *   The helper accepts any byte even though only the documented NIST hash
 *   suffixes are meaningful downstream.
 * @returns Object containing the DER-encoded OID.
 * @example
 * Build OID metadata for a NIST hash.
 * ```ts
 * oidNist(0x01);
 * ```
 */
const oidNist = (suffix) => ({
    // Current NIST hashAlgs suffixes used here fit in one DER subidentifier octet.
    // Larger suffix values would need base-128 OID encoding and a different length byte.
    oid: Uint8Array.from([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, suffix]),
});

return { isBytes, anumber, _checkOutputLength, abool, abytes, copyBytes, ahash, aexists, aoutput, u8, u32, _i32, clean, createView, rotr, rotl, isLE, byteSwap, swap8IfBE, byteSwap32, swap32IfBE, bytesToHex, hexToBytes, nextTick, asyncLoop, utf8ToBytes, kdfInputToBytes, concatBytes, validateObject, checkOpts, _hashOnce, _digestOutput, _wrapShortHash, _createHasher, _createXOFHasher, createHasher, randomBytes, oidNist };
  })();
  // --- noble-hashes-2.5.1/_md.js ---
  const _md = (function () {
/**
 * Internal Merkle-Damgard hash utils.
 * @module
 */
const { setU64FromNum } = _u64;
const { abool, abytes, aexists, anumber, aoutput, createView } = _utils;
/**
 * Shared 32-bit conditional boolean primitive reused by SHA-256, SHA-1, and MD5 `F`.
 * Returns bits from `b` when `a` is set, otherwise from `c`.
 * The XOR form is equivalent to MD5's `F(X,Y,Z) = XY v not(X)Z` because the masked terms never
 * set the same bit.
 * @param a - selector word
 * @param b - word chosen when selector bit is set
 * @param c - word chosen when selector bit is clear
 * @returns Mixed 32-bit word.
 * @example
 * Combine three words with the shared 32-bit choice primitive.
 * ```ts
 * Chi(0xffffffff, 0x12345678, 0x87654321);
 * ```
 */
function Chi(a, b, c) {
    return (a & b) ^ (~a & c);
}
/**
 * Shared 32-bit majority primitive reused by SHA-256 and SHA-1.
 * Returns bits shared by at least two inputs.
 * @param a - first input word
 * @param b - second input word
 * @param c - third input word
 * @returns Mixed 32-bit word.
 * @example
 * Combine three words with the shared 32-bit majority primitive.
 * ```ts
 * Maj(0xffffffff, 0x12345678, 0x87654321);
 * ```
 */
function Maj(a, b, c) {
    return (a & b) ^ (a & c) ^ (b & c);
}
/**
 * Merkle-Damgard hash construction base class.
 * Could be used to create MD5, RIPEMD, SHA1, SHA2.
 * Accepts only byte-aligned `Uint8Array` input, even when the underlying spec describes bit
 * strings with partial-byte tails.
 * @param blockLen - internal block size in bytes
 * @param outputLen - digest size in bytes
 * @param padOffset - trailing length field size in bytes
 * @param isLE - whether length and state words are encoded in little-endian
 * @example
 * Use a concrete subclass to get the shared Merkle-Damgard update/digest flow.
 * ```ts
 * import { _SHA1 } from '@noble/hashes/legacy.js';
 * const hash = new _SHA1();
 * hash.update(new Uint8Array([97, 98, 99]));
 * hash.digest();
 * ```
 */
class HashMD {
    blockLen;
    outputLen;
    canXOF = false;
    padOffset;
    isLE;
    // For partial updates less than block size
    buffer;
    view;
    finished = false;
    length = 0;
    pos = 0;
    destroyed = false;
    constructor(blockLen, outputLen, padOffset, isLE) {
        anumber(blockLen, 'blockLen');
        anumber(outputLen, 'outputLen');
        anumber(padOffset, 'padOffset');
        abool(isLE, 'isLE');
        this.blockLen = blockLen;
        this.outputLen = outputLen;
        this.padOffset = padOffset;
        this.isLE = isLE;
        this.buffer = new Uint8Array(blockLen);
        this.view = createView(this.buffer);
    }
    update(data) {
        aexists(this);
        abytes(data);
        const { view, buffer, blockLen } = this;
        const len = data.length;
        let processed = false;
        for (let pos = 0; pos < len;) {
            const take = Math.min(blockLen - this.pos, len - pos);
            // Fast path only when there is no buffered partial block: `take === blockLen` implies
            // `this.pos === 0`, so we can process full blocks directly from the input view.
            if (take === blockLen) {
                // A lone full block (e.g. HMAC's key pad) is cheaper to copy through the internal buffer
                // than to wrap in a fresh DataView. Wipe the copy: it may be key material. The byteLength
                // check keeps the DataView RangeError for inputs whose `length` overstates their bytes.
                if (len - pos < 2 * blockLen && data.byteLength - pos >= blockLen) {
                    buffer.set(len === blockLen ? data : data.subarray(pos, pos + blockLen));
                    this.process(view, 0);
                    buffer.fill(0);
                    pos += blockLen;
                    processed = true;
                    continue;
                }
                const dataView = createView(data);
                for (; blockLen <= len - pos; pos += blockLen)
                    this.process(dataView, pos);
                processed = true;
                continue;
            }
            // When the whole input is buffered in one go (common for short messages), passing `data`
            // directly avoids allocating a subarray view.
            buffer.set(pos === 0 && take === len ? data : data.subarray(pos, pos + take), this.pos);
            this.pos += take;
            pos += take;
            if (this.pos === blockLen) {
                this.process(view, 0);
                this.pos = 0;
                processed = true;
            }
        }
        this.length += data.length;
        // Shared schedule buffers only pick up input-derived words inside process(); if everything
        // was buffered without processing, there is nothing to zero.
        if (processed)
            this.roundClean();
        return this;
    }
    digestInto(out) {
        aexists(this);
        aoutput(out, this);
        this.finished = true;
        // Padding
        // We can avoid allocation of buffer for padding completely if it
        // was previously not allocated here. But it won't change performance.
        const { buffer, view, blockLen, isLE } = this;
        let { pos } = this;
        // append the bit '1' to the message, then zero-pad the rest of the block
        buffer[pos++] = 0b10000000;
        buffer.fill(0, pos);
        // we have less than padOffset left in buffer, so we cannot put length in
        // current block, need process it and pad again
        if (this.padOffset > blockLen - pos) {
            this.process(view, 0);
            buffer.fill(0);
        }
        // `padOffset` reserves the whole length field. For SHA-384/512 the high 64 bits stay zero from
        // the padding fill above, and JS will overflow before user input can make that half non-zero.
        // So we only need to write the low 64 bits here (`length * 8` only scales the exponent of an
        // integer below 2**53, so the split inside the helper stays exact).
        setU64FromNum(view, blockLen - 8, this.length * 8, isLE);
        this.process(view, 0);
        // The final block above is processed outside update(), so the shared message-schedule
        // buffers (e.g. SHA256_W) would otherwise retain input-derived words after digest().
        this.roundClean();
        const len = this.outputLen;
        // NOTE: we do division by 4 later, which must be fused in single op with modulo by JIT
        const outLen = len / 4;
        const state = this.get();
        // Subclass-misconfiguration invariant: outputLen must be 32-bit aligned and fit the state.
        if (len % 4 || outLen > state.length)
            throw new Error('invalid outputLen');
        // Plain byte stores: a DataView over `out` would be a fresh allocation on every digest.
        for (let i = 0, p = 0; i < outLen; i++, p += 4) {
            const w = state[i];
            if (isLE) {
                out[p] = w;
                out[p + 1] = w >>> 8;
                out[p + 2] = w >>> 16;
                out[p + 3] = w >>> 24;
            }
            else {
                out[p] = w >>> 24;
                out[p + 1] = w >>> 16;
                out[p + 2] = w >>> 8;
                out[p + 3] = w;
            }
        }
    }
    digest() {
        const { buffer, outputLen } = this;
        this.digestInto(buffer);
        // Copy before destroy(): subclasses wipe `buffer` during cleanup, but `digest()` must return
        // fresh bytes to the caller.
        const res = buffer.slice(0, outputLen);
        this.destroy();
        return res;
    }
    _cloneIntoMeta(to) {
        const { buffer, length, finished, destroyed, pos } = this;
        to.destroyed = destroyed;
        to.finished = finished;
        to.length = length;
        to.pos = pos;
        // Only partial-block bytes need copying: when `length % blockLen === 0`, `pos === 0` and
        // later `update()` / `digestInto()` overwrite `to.buffer` from the start before reading it.
        if (pos)
            to.buffer.set(buffer); // Avoid a hot modulo guard.
        return to;
    }
    clone() {
        return this._cloneInto();
    }
}
/**
 * Initial SHA-2 state: fractional parts of square roots of first 16 primes 2..53.
 * Check out `test/misc/sha2-gen-iv.js` for recomputation guide.
 */
/**
 * Derives the first 32 fractional bits of `fn(p)` for the first `out.length` primes `p`, verified
 * against a 32-bit rolling checksum (`31 * h + w`) so a broken root implementation fails fast.
 * @param out - destination typed array to fill
 * @param fn - root function (`Math.sqrt` or `Math.cbrt`)
 * @param check - expected 32-bit signed polynomial checksum over the derived words
 * @returns The filled `out` array.
 * @throws If the derived words fail the integrity checksum. {@link Error}
 * @example
 * ```ts
 * import { _primeRoots } from '@noble/hashes/_md.js';
 * const iv = _primeRoots(new Uint32Array(8), Math.sqrt, -1516613119);
 * ```
 * @internal
 */
function _primeRoots(out, fn, check) {
    let h = 0;
    for (let p = 2, i = 0; i < out.length; p++) {
        let d = 2;
        while (p % d)
            d++;
        if (d === p) {
            const w = ((fn(p) % 1) * 2 ** 32) | 0;
            out[i++] = w;
            h = ((h << 5) - h + w) | 0;
        }
    }
    if (h !== check)
        throw new Error('invalid SHA2 constants');
    return out;
}
/** Initial SHA256 state from RFC 6234 §6.1: the first 32 bits of the fractional parts of the
 * square roots of the first eight prime numbers. Exported as a shared table; callers must treat
 * it as read-only because constructors copy words from it by index. */
const SHA256_IV = /* @__PURE__ */ _primeRoots(
/* @__PURE__ */ new Uint32Array(8), Math.sqrt, -1516613119);
/** Initial SHA224 state `H(0)` from RFC 6234 §6.1. Exported as a shared table; callers must
 * treat it as read-only because constructors copy words from it by index. */
const SHA224_IV = /* @__PURE__ */ Uint32Array.from([
    0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4,
]);
/** Initial SHA384 state from RFC 6234 §6.3: eight RFC 64-bit `H(0)` words stored as sixteen
 * big-endian 32-bit halves. Derived from the fractional parts of the square roots of the ninth
 * through sixteenth prime numbers. Exported as a shared table; callers must treat it as read-only
 * because constructors copy halves from it by index. */
const SHA384_IV = /* @__PURE__ */ Uint32Array.from([
    0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17, 0x152fecd8, 0xf70e5939,
    0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511, 0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4,
]);
/** Initial SHA512 state from RFC 6234 §6.3: eight RFC 64-bit `H(0)` words stored as sixteen
 * big-endian 32-bit halves. Derived from the fractional parts of the square roots of the first
 * eight prime numbers. Exported as a shared table; callers must treat it as read-only because
 * constructors copy halves from it by index. */
const SHA512_IV = /* @__PURE__ */ Uint32Array.from([
    0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1,
    0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179,
]);

return { Chi, Maj, HashMD, _primeRoots, SHA256_IV, SHA224_IV, SHA384_IV, SHA512_IV };
  })();
  // --- noble-hashes-2.5.1/sha2.js ---
  const _sha2 = (function () {
/**
 * SHA2 hash function. A.k.a. sha256, sha384, sha512, sha512_224, sha512_256.
 * SHA256 is the fastest hash implementable in JS, even faster than Blake3.
 * Check out {@link https://www.rfc-editor.org/rfc/rfc4634 | RFC 4634} and
 * {@link https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.180-4.pdf | FIPS 180-4}.
 * @module
 */
const { _primeRoots, HashMD, SHA224_IV, SHA256_IV, SHA384_IV, SHA512_IV } = _md;
const { _createHasher, _wrapShortHash, clean, oidNist } = _utils;
/**
 * SHA-224 / SHA-256 round constants from RFC 6234 §5.1: the first 32 bits
 * of the cube roots of the first 64 primes (2..311).
 * Derived at import time with a 32-bit integrity checksum (~6,483-ULP margin to nearest boundary).
 */
const SHA256_K = /* @__PURE__ */ _primeRoots(
/* @__PURE__ */ new Int32Array(64), Math.cbrt, -366505483);
/**
 * Reusable 16-word rolling SHA-224 / SHA-256 message schedule (off-heap Int32Array avoids
 * V8 on-heap pointer arithmetic and JSC bit-31 deopts). Shared with the short one-shot path.
 */
const SHA256_W = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(64));
// Reuse the rolling schedule and chaining state for short one-shot calls. Reentrant calls get
// private scratch; both are wiped after every call, including exceptional exits.
let sha256OneShotBusy = false;
function setBig32(out, pos, word) {
    out[pos] = word >>> 24;
    out[pos + 1] = word >>> 16;
    out[pos + 2] = word >>> 8;
    out[pos + 3] = word;
}
/** Reusable SHA-224 / SHA-256 chaining state for short one-shot calls. */
const SHA256_S = /* @__PURE__ */ new Int32Array(8);
// Shared two-round ring compressor used by both SHA2_32B.process() and the short one-shot path.
// S is the chaining value (updated in place); W is the loaded block and is clobbered. S and W are
// Int32Arrays: JSC deoptimizes Uint32Array loads with bit 31 set.
// This stays outside the lease's try/finally: wrapping the hot loop in a finally region prevents
// V8 from optimizing it.
// BEGIN generated SHA-256 compression
// Generated by test/misc/unrolled-sha2.js from FIPS 180-4. Do not edit by hand.
// prettier-ignore
function sha256Compress(S, W) {
    let A = S[0], B = S[1], C = S[2], D = S[3], E = S[4], F = S[5], G = S[6], H = S[7];
    let T1 = 0, T2 = 0;
    for (let i = 0; i < 64; i += 2) {
        const j = i & 15;
        let w0 = W[j];
        if (i >= 16) {
            const W15 = W[(j + 1) & 15], W2 = W[(j + 14) & 15];
            w0 = (((w0 + (((W15 >>> 7) | (W15 << 25)) ^ ((W15 >>> 18) | (W15 << 14)) ^ (W15 >>> 3))) | 0) + ((W[(j + 9) & 15] + (((W2 >>> 17) | (W2 << 15)) ^ ((W2 >>> 19) | (W2 << 13)) ^ (W2 >>> 10))) | 0)) | 0;
            W[j] = w0;
        }
        T1 = (((((H + SHA256_K[i]) | 0) + w0) | 0) + (G ^ (E & (F ^ G)))) | 0;
        T1 = (T1 + (((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7)))) | 0;
        T2 = ((((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10))) + ((A & B) ^ (C & (A ^ B)))) | 0;
        H = G;
        G = F;
        F = E;
        E = (D + T1) | 0;
        D = C;
        C = B;
        B = A;
        A = (T1 + T2) | 0;
        const j1 = (i + 1) & 15;
        let w1 = W[j1];
        if (i >= 16) {
            const W15 = W[(j1 + 1) & 15], W2 = W[(j1 + 14) & 15];
            w1 = (((w1 + (((W15 >>> 7) | (W15 << 25)) ^ ((W15 >>> 18) | (W15 << 14)) ^ (W15 >>> 3))) | 0) + ((W[(j1 + 9) & 15] + (((W2 >>> 17) | (W2 << 15)) ^ ((W2 >>> 19) | (W2 << 13)) ^ (W2 >>> 10))) | 0)) | 0;
            W[j1] = w1;
        }
        T1 = (((((H + SHA256_K[i + 1]) | 0) + w1) | 0) + (G ^ (E & (F ^ G)))) | 0;
        T1 = (T1 + (((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7)))) | 0;
        T2 = ((((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10))) + ((A & B) ^ (C & (A ^ B)))) | 0;
        H = G;
        G = F;
        F = E;
        E = (D + T1) | 0;
        D = C;
        C = B;
        B = A;
        A = (T1 + T2) | 0;
    }
    S[0] = (A + S[0]) | 0;
    S[1] = (B + S[1]) | 0;
    S[2] = (C + S[2]) | 0;
    S[3] = (D + S[3]) | 0;
    S[4] = (E + S[4]) | 0;
    S[5] = (F + S[5]) | 0;
    S[6] = (G + S[6]) | 0;
    S[7] = (H + S[7]) | 0;
}
// END generated SHA-256 compression
// Messages of 0..55 bytes pad to one block and 56..119 bytes to exactly two. Both geometries go
// through one loop and one compressor: separately spelled-out one- and two-block cores would
// each carry another textual copy of the round function into every sha256 bundle.
// The caller owns and wipes W and S.
function sha256OneShotCore(input, len, IV, outputLen, W, S) {
    // The exported IV tables are mutable for backwards compatibility; read them on every call.
    // Native conversion avoids JSC int32-overflow OSR exits on bit-31 IV words.
    S.set(IV);
    for (let start = 0;; start += 64) {
        // Message bytes inside this block: 0 when the second block holds only padding.
        const blockLen = Math.min(64, Math.max(0, len - start));
        let pos = 0;
        for (; pos + 4 <= blockLen; pos += 4) {
            const offset = start + pos;
            W[pos >>> 2] =
                (input[offset] << 24) |
                    (input[offset + 1] << 16) |
                    (input[offset + 2] << 8) |
                    input[offset + 3];
        }
        // Initialize every remaining padding word, even if a stateful call used W earlier.
        for (let i = pos >>> 2; i < 16; i++)
            W[i] = 0;
        let word = 0;
        let shift = 24;
        for (; pos < blockLen; pos++, shift -= 8)
            word |= input[start + pos] << shift;
        // The 0x80 terminator follows the last message byte: it lands in the block where the message
        // ends, which is the second one only if the message fills the first block completely.
        if (len >= start && blockLen < 64)
            W[pos >>> 2] = word | (0x80 << shift);
        // The 64-bit length needs 8 bytes after the terminator; len <= 119 keeps the high word zero.
        const last = len - start < 56;
        if (last)
            W[15] = len * 8;
        sha256Compress(S, W);
        if (last)
            break;
    }
    const out = new Uint8Array(outputLen);
    for (let pos = 0; pos < outputLen; pos += 4)
        setBig32(out, pos, S[pos >>> 2]);
    return out;
}
function sha256HashOneShot(input, len, IV, outputLen) {
    const shared = !sha256OneShotBusy;
    const W = shared ? SHA256_W : new Int32Array(16);
    const S = shared ? SHA256_S : new Int32Array(8);
    if (shared)
        sha256OneShotBusy = true;
    try {
        return sha256OneShotCore(input, len, IV, outputLen, W, S);
    }
    finally {
        for (let i = 0; i < 16; i++)
            W[i] = 0;
        for (let i = 0; i < 8; i++)
            S[i] = 0;
        if (shared)
            sha256OneShotBusy = false;
    }
}
function sha256Wrap(stateful, IV) {
    const outputLen = stateful.outputLen;
    return _wrapShortHash(stateful, 119, (input, len) => sha256HashOneShot(input, len, IV, outputLen));
}
/** Internal SHA-224 / SHA-256 compression engine from RFC 6234 §6.2. */
class SHA2_32B extends HashMD {
    // Chaining value in one Int32Array(8), updated in place by the shared sha256Compress().
    S;
    constructor(outputLen, IV) {
        super(64, outputLen, 8, false);
        const S = new Int32Array(8);
        S.set(IV);
        this.S = S;
    }
    get() {
        // Live view, not a copy: `digestInto()` only reads `outputLen / 4` words from it, and a copy
        // would leave an unwipeable duplicate of the state behind.
        return this.S;
    }
    _cloneInto(to) {
        (to ||= new this.constructor()).S.set(this.S);
        return this._cloneIntoMeta(to);
    }
    process(view, offset) {
        for (let i = 0; i < 16; i++, offset += 4)
            SHA256_W[i] = view.getInt32(offset, false);
        sha256Compress(this.S, SHA256_W);
    }
    roundClean() {
        for (let i = 0; i < 16; i++)
            SHA256_W[i] = 0;
    }
    destroy() {
        // HashMD callers route post-destroy usability through `destroyed`; zeroizing alone still leaves
        // update()/digest() callable on reused instances.
        this.destroyed = true;
        this.buffer.fill(0);
        for (let i = 0; i < 8; i++)
            this.S[i] = 0;
    }
}
/** Internal SHA-256 hash class grounded in RFC 6234 §6.2. */
class _SHA256 extends SHA2_32B {
    constructor() {
        super(32, SHA256_IV);
    }
}
/** Internal SHA-224 hash class grounded in RFC 6234 §6.2 and §8.5. */
class _SHA224 extends SHA2_32B {
    constructor() {
        super(28, SHA224_IV);
    }
}
// SHA2-512 is slower than sha256 in js because u64 operations are slow.
// SHA-384 / SHA-512 round constants (FIPS 180-4 §4.2.3): the first 64 fractional bits of the cube
// roots of the first 80 primes, as interleaved u32 halves (`K[2 * t]` high, `K[2 * t + 1]` low).
// Derived at import instead of shipping the 160-word table: ~0.2 ms once, ~0.9 KB less gzip.
// `test/misc/sha2-constants.js --check` compares this block against the FIPS table.
// BEGIN derived SHA-512 constants
const SHA512_K = /* @__PURE__ */ (() => {
    const K = new Uint32Array(160);
    const big = BigInt;
    const _2n = big(2);
    const _3n = big(3);
    const _2_32n = big(2 ** 32);
    for (let p = 2, i = 0; i < 160; p++) {
        // Trial division: `d` stops at the smallest divisor > 1, which is `p` itself for primes.
        let d = 2;
        while (p % d)
            d++;
        if (d < p)
            continue;
        // floor(cbrt(p) * 2**64) is the integer cube root of n = p * 2**192. Integer Newton iteration:
        // from any x > 0 one step lands at or above the root, then steps decrease strictly until the
        // root is reached. The float estimate only saves iterations; exactness does not depend on it.
        const n = big(p) << big(192);
        let y = big(Math.ceil(Math.cbrt(p) * 2 ** 40)) << big(24);
        let x;
        do {
            x = y;
            y = (_2n * x + n / (x * x)) / _3n;
        } while (y < x);
        // The Uint32Array store wraps mod 2**32, dropping the root's integer part (bits 64 and up).
        K[i++] = Number(x / _2_32n);
        K[i++] = Number(x % _2_32n);
    }
    return K;
})();
// END derived SHA-512 constants
// Reusable 16-word rolling high/low-half schedule for the RFC 6234 §6.4 64-bit `W_t` words.
const SHA512_W_H = /* @__PURE__ */ new Uint32Array(16);
const SHA512_W_L = /* @__PURE__ */ new Uint32Array(16);
// Reusable chaining state (eight 64-bit words as big-endian high/low halves) for short one-shot
// calls; wiped together with the schedule. Int32Array, not Uint32Array: JSC's compressor was ~10%
// slower when state loads could exceed int32.
const SHA512_S = /* @__PURE__ */ new Int32Array(16);
// Reentrant one-shot calls get private scratch, like SHA-256's lease.
let sha512OneShotBusy = false;
/**
 * Shared SHA-384 / SHA-512 / SHA-512/t compression (RFC 6234 §6.4) over split u32 halves:
 * `S += compress(S, W)`. `Wh`/`Wl` hold the 16 message words and are overwritten as a rolling
 * schedule. Every SHA-512-family caller (class and one-shot) uses this single copy.
 *
 * Shape notes, measured on V8/JSC: spelling the split rotates inline lets disjoint-bit halves be
 * XORed rather than ORed (fewer instructions where shifts fuse into XOR); `T1` sums its
 * state-independent `H + K + W` terms first so only `Ch` and `Sigma1` remain on the dependency
 * chain; and `T1`'s carry is deferred by feeding its exact low-half sum (< 5 * 2**32) into the
 * `E` and `A` sums (< 7 * 2**32, still exact in a double).
 */
function sha512Compress(S, Wh, Wl) {
    let Ah = S[0] | 0;
    let Al = S[1] | 0;
    let Bh = S[2] | 0;
    let Bl = S[3] | 0;
    let Ch = S[4] | 0;
    let Cl = S[5] | 0;
    let Dh = S[6] | 0;
    let Dl = S[7] | 0;
    let Eh = S[8] | 0;
    let El = S[9] | 0;
    let Fh = S[10] | 0;
    let Fl = S[11] | 0;
    let Gh = S[12] | 0;
    let Gl = S[13] | 0;
    let Hh = S[14] | 0;
    let Hl = S[15] | 0;
    for (let i = 0; i < 80; i++) {
        const j = i & 15;
        if (i >= 16) {
            // W[j] += sigma0(W[j + 1]) + W[j + 9] + sigma1(W[j + 14]), indices mod 16.
            const xh = Wh[(j + 1) & 15];
            const xl = Wl[(j + 1) & 15];
            const yh = Wh[(j + 14) & 15];
            const yl = Wl[(j + 14) & 15];
            // sigma0 = rotr 1 ^ rotr 8 ^ shr 7
            const s0h = (xh >>> 1) ^ (xl << 31) ^ (xh >>> 8) ^ (xl << 24) ^ (xh >>> 7);
            const s0l = (xh << 31) ^ (xl >>> 1) ^ (xh << 24) ^ (xl >>> 8) ^ (xh << 25) ^ (xl >>> 7);
            // sigma1 = rotr 19 ^ rotr 61 ^ shr 6
            const s1h = (yh >>> 19) ^ (yl << 13) ^ (yh << 3) ^ (yl >>> 29) ^ (yh >>> 6);
            const s1l = (yh << 13) ^ (yl >>> 19) ^ (yh >>> 29) ^ (yl << 3) ^ (yh << 26) ^ (yl >>> 6);
            const lo = Wl[(j + 9) & 15] + Wl[j] + (s0l >>> 0) + (s1l >>> 0);
            Wh[j] = Wh[(j + 9) & 15] + Wh[j] + s0h + s1h + ((lo / 2 ** 32) | 0);
            Wl[j] = lo;
        }
        // Sigma1 = rotr 14 ^ rotr 18 ^ rotr 41
        const S1h = (Eh >>> 14) ^ (El << 18) ^ (Eh >>> 18) ^ (El << 14) ^ (Eh << 23) ^ (El >>> 9);
        const S1l = (Eh << 18) ^ (El >>> 14) ^ (Eh << 14) ^ (El >>> 18) ^ (Eh >>> 9) ^ (El << 23);
        // T1 = H + K + W + Ch(E, F, G) + Sigma1(E); t1l is the untruncated low-half sum.
        const t1l = (Hl >>> 0) + SHA512_K[2 * i + 1] + Wl[j] + ((Gl ^ (El & (Fl ^ Gl))) >>> 0) + (S1l >>> 0);
        const T1h = Hh + SHA512_K[2 * i] + Wh[j] + (Gh ^ (Eh & (Fh ^ Gh))) + S1h;
        // Sigma0 = rotr 28 ^ rotr 34 ^ rotr 39
        const S0h = (Ah >>> 28) ^ (Al << 4) ^ (Ah << 30) ^ (Al >>> 2) ^ (Ah << 25) ^ (Al >>> 7);
        const S0l = (Ah << 4) ^ (Al >>> 28) ^ (Ah >>> 2) ^ (Al << 30) ^ (Ah >>> 7) ^ (Al << 25);
        const MAJh = (Ah & Bh) ^ (Ch & (Ah ^ Bh));
        const MAJl = (Al & Bl) ^ (Cl & (Al ^ Bl));
        Hh = Gh;
        Hl = Gl;
        Gh = Fh;
        Gl = Fl;
        Fh = Eh;
        Fl = El;
        // E = D + T1
        const el = (Dl >>> 0) + t1l;
        Eh = (Dh + T1h + ((el / 2 ** 32) | 0)) | 0;
        El = el | 0;
        Dh = Ch;
        Dl = Cl;
        Ch = Bh;
        Cl = Bl;
        Bh = Ah;
        Bl = Al;
        // A = T1 + Sigma0(A) + Maj(A, B, C)
        const al = t1l + (S0l >>> 0) + (MAJl >>> 0);
        Ah = (T1h + S0h + MAJh + ((al / 2 ** 32) | 0)) | 0;
        Al = al | 0;
    }
    // Add the compressed chunk to the current hash value.
    let l = (S[1] >>> 0) + (Al >>> 0);
    S[0] += Ah + ((l / 2 ** 32) | 0);
    S[1] = l;
    l = (S[3] >>> 0) + (Bl >>> 0);
    S[2] += Bh + ((l / 2 ** 32) | 0);
    S[3] = l;
    l = (S[5] >>> 0) + (Cl >>> 0);
    S[4] += Ch + ((l / 2 ** 32) | 0);
    S[5] = l;
    l = (S[7] >>> 0) + (Dl >>> 0);
    S[6] += Dh + ((l / 2 ** 32) | 0);
    S[7] = l;
    l = (S[9] >>> 0) + (El >>> 0);
    S[8] += Eh + ((l / 2 ** 32) | 0);
    S[9] = l;
    l = (S[11] >>> 0) + (Fl >>> 0);
    S[10] += Fh + ((l / 2 ** 32) | 0);
    S[11] = l;
    l = (S[13] >>> 0) + (Gl >>> 0);
    S[12] += Gh + ((l / 2 ** 32) | 0);
    S[13] = l;
    l = (S[15] >>> 0) + (Hl >>> 0);
    S[14] += Hh + ((l / 2 ** 32) | 0);
    S[15] = l;
}
// Big-endian word at byte `pos` of the padded message: input bytes, then 0x80, then zeros. The
// length field is written by the caller. Branches depend only on the public length.
function sha512PaddedWord(input, len, pos) {
    if (pos + 4 <= len)
        return (input[pos] << 24) | (input[pos + 1] << 16) | (input[pos + 2] << 8) | input[pos + 3];
    let word = 0;
    for (let k = 0; k < 4 && pos + k <= len; k++)
        word |= (pos + k < len ? input[pos + k] : 0x80) << (24 - 8 * k);
    return word;
}
// Short one-shot SHA-384 / SHA-512 / SHA-512/t over one or two padded blocks (<= 239 bytes). This
// reuses the shared compressor, so it adds only padding/serialization code. The caller owns and
// wipes the scratch arrays.
function sha512OneShotCore(input, len, IV, outputLen, S, Wh, Wl) {
    // The exported IV tables are mutable for backwards compatibility; mirror the stateful
    // constructors by reading their current values for every call.
    // Native conversion: a JIT-compiled Uint32Array -> Int32Array copy takes repeated int32-overflow
    // OSR exits on JSC (IV words have bit 31 set) and can leave this function stuck in Baseline.
    S.set(IV);
    const end = len < 112 ? 128 : 256;
    for (let block = 0; block < end; block += 128) {
        for (let i = 0; i < 16; i++) {
            Wh[i] = sha512PaddedWord(input, len, block + i * 8);
            Wl[i] = sha512PaddedWord(input, len, block + i * 8 + 4);
        }
        // 128-bit bit length: everything but the low word is zero for len <= 239.
        if (block + 128 === end)
            Wl[15] = len * 8;
        sha512Compress(S, Wh, Wl);
    }
    const out = new Uint8Array(outputLen);
    for (let pos = 0; pos < outputLen; pos += 4)
        setBig32(out, pos, S[pos >>> 2]);
    return out;
}
function sha512HashOneShot(input, len, IV, outputLen) {
    const shared = !sha512OneShotBusy;
    const S = shared ? SHA512_S : new Int32Array(16);
    const Wh = shared ? SHA512_W_H : new Uint32Array(16);
    const Wl = shared ? SHA512_W_L : new Uint32Array(16);
    if (shared)
        sha512OneShotBusy = true;
    try {
        return sha512OneShotCore(input, len, IV, outputLen, S, Wh, Wl);
    }
    finally {
        clean(S, Wh, Wl);
        if (shared)
            sha512OneShotBusy = false;
    }
}
function sha512Wrap(stateful, IV) {
    const outputLen = stateful.outputLen;
    return _wrapShortHash(stateful, 239, (input, len) => sha512HashOneShot(input, len, IV, outputLen));
}
/** Internal SHA-384 / SHA-512 compression engine from RFC 6234 §6.4. */
class SHA2_64B extends HashMD {
    // Chaining value as sixteen high/low u32 halves: Ah, Al, Bh, Bl, ..., Hh, Hl. The shared
    // compressor updates it in place, so `process()` copies no state in or out. Int32Array matches
    // the compressor's other callers (one element type at every call site).
    S;
    constructor(outputLen, IV) {
        super(128, outputLen, 16, false);
        this.S = new Int32Array(IV);
    }
    get() {
        // Live view, not a copy: `digestInto()` only reads `outputLen / 4` words from it, and a copy
        // would leave an unwipeable duplicate of the state behind.
        return this.S;
    }
    _cloneInto(to) {
        (to ||= new this.constructor()).S.set(this.S);
        return this._cloneIntoMeta(to);
    }
    process(view, offset) {
        for (let i = 0; i < 16; i++, offset += 8) {
            SHA512_W_H[i] = view.getUint32(offset);
            SHA512_W_L[i] = view.getUint32(offset + 4);
        }
        sha512Compress(this.S, SHA512_W_H, SHA512_W_L);
    }
    roundClean() {
        clean(SHA512_W_H, SHA512_W_L);
    }
    destroy() {
        // HashMD callers route post-destroy usability through `destroyed`; zeroizing alone still leaves
        // update()/digest() callable on reused instances.
        this.destroyed = true;
        clean(this.buffer, this.S);
    }
}
/** Internal SHA-512 hash class grounded in RFC 6234 §6.3 and §6.4. */
class _SHA512 extends SHA2_64B {
    constructor() {
        super(64, SHA512_IV);
    }
}
/** Internal SHA-384 hash class grounded in RFC 6234 §6.3 and §6.4. */
class _SHA384 extends SHA2_64B {
    constructor() {
        super(48, SHA384_IV);
    }
}
/**
 * Truncated SHA512/256 and SHA512/224.
 * SHA512_IV is XORed with 0xa5a5a5a5a5a5a5a5, then used as "intermediary" IV of SHA512/t.
 * Then t hashes string to produce result IV.
 * See the repo-side derivation recipe in `test/misc/sha2-gen-iv.js`.
 * These IV literals are checked against that script rather than a dedicated
 * local RFC section.
 */
/** SHA-512/224 IV derived by the SHA-512/t recipe in `test/misc/sha2-gen-iv.js` and
 * stored as sixteen big-endian 32-bit halves. */
const T224_IV = /* @__PURE__ */ Uint32Array.from([
    0x8c3d37c8, 0x19544da2, 0x73e19966, 0x89dcd4d6, 0x1dfab7ae, 0x32ff9c82, 0x679dd514, 0x582f9fcf,
    0x0f6d2b69, 0x7bd44da8, 0x77e36f73, 0x04c48942, 0x3f9d85a8, 0x6a1d36c8, 0x1112e6ad, 0x91d692a1,
]);
/** SHA-512/256 IV derived by the SHA-512/t recipe in `test/misc/sha2-gen-iv.js` and
 * stored as sixteen big-endian 32-bit halves. */
const T256_IV = /* @__PURE__ */ Uint32Array.from([
    0x22312194, 0xfc2bf72c, 0x9f555fa3, 0xc84c64c2, 0x2393b86b, 0x6f53b151, 0x96387719, 0x5940eabd,
    0x96283ee2, 0xa88effe3, 0xbe5e1e25, 0x53863992, 0x2b0199fc, 0x2c85b8aa, 0x0eb72ddc, 0x81c52ca2,
]);
/** Internal SHA-512/224 hash class using the derived `T224_IV` and the shared
 * RFC 6234 §6.4 compression engine. */
class _SHA512_224 extends SHA2_64B {
    constructor() {
        super(28, T224_IV);
    }
}
/** Internal SHA-512/256 hash class using the derived `T256_IV` and the shared
 * RFC 6234 §6.4 compression engine. */
class _SHA512_256 extends SHA2_64B {
    constructor() {
        super(32, T256_IV);
    }
}
/**
 * SHA2-256 hash function from RFC 4634. In JS it's the fastest: even faster than Blake3. Some info:
 *
 * - Trying 2^128 hashes would get 50% chance of collision, using birthday attack.
 * - BTC network is doing 2^70 hashes/sec (2^95 hashes/year) as per 2025.
 * - Each sha256 hash is executing 2^18 bit operations.
 * - Good 2024 ASICs can do 200Th/sec with 3500 watts of power, corresponding to 2^36 hashes/joule.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-256.
 * ```ts
 * sha256(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha256 = /* @__PURE__ */ sha256Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA256(), /* @__PURE__ */ oidNist(0x01)), SHA256_IV);
/**
 * SHA2-224 hash function from RFC 4634.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-224.
 * ```ts
 * sha224(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha224 = /* @__PURE__ */ sha256Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA224(), /* @__PURE__ */ oidNist(0x04)), SHA224_IV);
/**
 * SHA2-512 hash function from RFC 4634.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-512.
 * ```ts
 * sha512(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha512 = /* @__PURE__ */ sha512Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA512(), /* @__PURE__ */ oidNist(0x03)), SHA512_IV);
/**
 * SHA2-384 hash function from RFC 4634.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-384.
 * ```ts
 * sha384(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha384 = /* @__PURE__ */ sha512Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA384(), /* @__PURE__ */ oidNist(0x02)), SHA384_IV);
/**
 * SHA2-512/256 "truncated" hash function, with improved resistance to length extension attacks.
 * See the paper on {@link https://eprint.iacr.org/2010/548.pdf | truncated SHA512}.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-512/256.
 * ```ts
 * sha512_256(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha512_256 = /* @__PURE__ */ sha512Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA512_256(), /* @__PURE__ */ oidNist(0x06)), T256_IV);
/**
 * SHA2-512/224 "truncated" hash function, with improved resistance to length extension attacks.
 * See the paper on {@link https://eprint.iacr.org/2010/548.pdf | truncated SHA512}.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA2-512/224.
 * ```ts
 * sha512_224(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha512_224 = /* @__PURE__ */ sha512Wrap(
/* @__PURE__ */ _createHasher(() => new _SHA512_224(), /* @__PURE__ */ oidNist(0x05)), T224_IV);

return { _SHA256, _SHA224, _SHA512, _SHA384, _SHA512_224, _SHA512_256, sha256, sha224, sha512, sha384, sha512_256, sha512_224 };
  })();
  // --- noble-hashes-2.5.1/sha3.js ---
  const _sha3 = (function () {
/**
 * SHA3 (keccak) hash function, based on a new "Sponge function" design.
 * Different from older hashes, the internal state is bigger than output size.
 *
 * Check out
 * {@link https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.202.pdf | FIPS-202},
 * {@link https://keccak.team/keccak.html | Website}, and
 * {@link https://crypto.stackexchange.com/q/15727 | the differences between
 * SHA-3 and Keccak}.
 *
 * Check out `sha3-addons` module for cSHAKE, k12, and others.
 * @module
 */
// prettier-ignore
const { _createHasher, _createXOFHasher, _wrapShortHash, abool, abytes, aexists, anumber, aoutput, checkOpts, _checkOutputLength, _digestOutput, _i32, isLE, oidNist, swap32IfBE } = _utils;
// BEGIN generated SHA3 permutation
// Generated by test/misc/unrolled-sha3.js. Do not edit by hand.
// Every typed array read here is an Int32Array: JSC can speculate that Uint32Array loads fit
// in int32 and then keep deoptimizing on words with bit 31 set. XOR results are identical.
// FIPS 202 Algorithm 5 rc() directly in bit-interleaved form: bit 2^j - 1 is bit 0 of the
// even word for j = 0, and bit 2^(j-1) - 1 of the odd word for j = 1..6.
const SHA3_IOTA = /* @__PURE__ */ (() => {
    const t = new Int32Array(48);
    for (let round = 0, R = 1; round < 24; round++) {
        for (let j = 0; j < 7; j++) {
            R = ((R << 1) ^ ((R >> 7) * 0x71)) & 0xff;
            if (R & 2) {
                if (j === 0)
                    t[round] ^= 1;
                else
                    t[round + 24] ^= 1 << ((1 << (j - 1)) - 1);
            }
        }
    }
    return t;
})();
// Bit-interleaved, lane-complemented (lanes 1, 7, 8, 14, 17, 22) Keccak-p[1600].
// Caller converts state to/from bit-interleaved form, flips the 6 complemented lanes,
// and owns/wipes scratch `t`.
const rotl = (x, s) => (x << s) | (x >>> (32 - s));
/**
 * Bit-interleaved, lane-complemented Keccak-p[1600] permutation with caller-owned scratch.
 * Lanes 1, 7, 8, 14, 17, and 22 are stored complemented (bitmask 0x424182).
 * @param s - 50-int bit-interleaved, lane-complemented state (mutated in place)
 * @param t - 50-int caller-owned scratch buffer (overwritten; caller must wipe)
 * @param rounds - number of rounds to execute (1..24, default 24)
 * @internal
 */
// prettier-ignore
function _keccakP1600BI(s, t, rounds = 24) {
    let v;
    let c0, c1, c2, c3, c4;
    let c5, c6, c7, c8, c9;
    let d0, d1, d2, d3, d4;
    let d5, d6, d7, d8, d9;
    let e0, e1, e2, e3, e4;
    c0 = s[0] ^ s[10] ^ s[20] ^ s[30] ^ s[40];
    c1 = s[1] ^ s[11] ^ s[21] ^ s[31] ^ s[41];
    c2 = s[2] ^ s[12] ^ s[22] ^ s[32] ^ s[42];
    c3 = s[3] ^ s[13] ^ s[23] ^ s[33] ^ s[43];
    c4 = s[4] ^ s[14] ^ s[24] ^ s[34] ^ s[44];
    c5 = s[5] ^ s[15] ^ s[25] ^ s[35] ^ s[45];
    c6 = s[6] ^ s[16] ^ s[26] ^ s[36] ^ s[46];
    c7 = s[7] ^ s[17] ^ s[27] ^ s[37] ^ s[47];
    c8 = s[8] ^ s[18] ^ s[28] ^ s[38] ^ s[48];
    c9 = s[9] ^ s[19] ^ s[29] ^ s[39] ^ s[49];
    // Rounds run in pairs s -> t -> s; an odd count replaces the first half with a copy.
    // Both halves read `a` and write `b`: identical text, so gzip stores the second half as a
    // back-reference. The aliases are block-scoped constants and cost nothing at run time.
    const start = 24 - rounds;
    for (let round = start & ~1; round < 24; round++) {
        if (round < start)
            t.set(s);
        else {
            const a = s, b = t;
            // Theta θ column effects in bit-interleaved form (odd half needs no shift)
            d0 = rotl(c3, 1) ^ c8;
            d1 = c2 ^ c9;
            d2 = rotl(c5, 1) ^ c0;
            d3 = c4 ^ c1;
            d4 = rotl(c7, 1) ^ c2;
            d5 = c6 ^ c3;
            d6 = rotl(c9, 1) ^ c4;
            d7 = c8 ^ c5;
            d8 = rotl(c1, 1) ^ c6;
            d9 = c0 ^ c7;
            // Even-bit half of all 5 planes: Rho ρ, Pi π, Chi χ
            e0 = a[0] ^ d0;
            e1 = rotl(a[12] ^ d2, 22);
            e2 = rotl(a[25] ^ d5, 22);
            e3 = rotl(a[37] ^ d7, 11);
            e4 = rotl(a[48] ^ d8, 7);
            v = e0 ^ (e1 & e2) ^ SHA3_IOTA[round];
            b[0] = v;
            c0 = v;
            v = e1 ^ (~e2 & e3);
            b[2] = v;
            c2 = v;
            v = ~e2 ^ (e3 | e4);
            b[4] = v;
            c4 = v;
            v = e3 ^ (e4 & e0);
            b[6] = v;
            c6 = v;
            v = e4 ^ (e0 | e1);
            b[8] = v;
            c8 = v;
            e0 = rotl(a[6] ^ d6, 14);
            e1 = rotl(a[18] ^ d8, 10);
            e2 = rotl(a[21] ^ d1, 2);
            e3 = rotl(a[33] ^ d3, 23);
            e4 = rotl(a[45] ^ d5, 31);
            v = e0 ^ (e1 & e2);
            b[10] = v;
            c0 ^= v;
            v = e1 ^ (e2 | e3);
            b[12] = v;
            c2 ^= v;
            v = e2 ^ (~e3 | e4);
            b[14] = v;
            c4 ^= v;
            v = e3 ^ (e4 & e0);
            b[16] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[18] = v;
            c8 ^= v;
            e0 = rotl(a[3] ^ d3, 1);
            e1 = rotl(a[14] ^ d4, 3);
            e2 = rotl(a[27] ^ d7, 13);
            e3 = rotl(a[38] ^ d8, 4);
            e4 = rotl(a[40] ^ d0, 9);
            v = e0 ^ (e1 & e2);
            b[20] = v;
            c0 ^= v;
            v = e1 ^ (e2 | e3);
            b[22] = v;
            c2 ^= v;
            v = e2 ^ (e3 & e4);
            b[24] = v;
            c4 ^= v;
            v = e3 ^ (e4 | ~e0);
            b[26] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[28] = v;
            c8 ^= v;
            e0 = rotl(a[9] ^ d9, 14);
            e1 = rotl(a[10] ^ d0, 18);
            e2 = rotl(a[22] ^ d2, 5);
            e3 = rotl(a[35] ^ d5, 8);
            e4 = rotl(a[46] ^ d6, 28);
            v = e0 ^ (e1 | e2);
            b[30] = v;
            c0 ^= v;
            v = e1 ^ (e2 & ~e3);
            b[32] = v;
            c2 ^= v;
            v = e2 ^ (e3 & e4);
            b[34] = v;
            c4 ^= v;
            v = e3 ^ (e4 | e0);
            b[36] = v;
            c6 ^= v;
            v = e4 ^ (e0 & e1);
            b[38] = v;
            c8 ^= v;
            e0 = rotl(a[4] ^ d4, 31);
            e1 = rotl(a[17] ^ d7, 28);
            e2 = rotl(a[29] ^ d9, 20);
            e3 = rotl(a[31] ^ d1, 21);
            e4 = rotl(a[42] ^ d2, 1);
            v = e0 ^ (e1 & e2);
            b[40] = v;
            c0 ^= v;
            v = e1 ^ (e2 | ~e3);
            b[42] = v;
            c2 ^= v;
            v = e2 ^ (e3 | e4);
            b[44] = v;
            c4 ^= v;
            v = e3 ^ (e4 & e0);
            b[46] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[48] = v;
            c8 ^= v;
            // Odd-bit half of all 5 planes: Rho ρ, Pi π, Chi χ
            e0 = a[1] ^ d1;
            e1 = rotl(a[13] ^ d3, 22);
            e2 = rotl(a[24] ^ d4, 21);
            e3 = rotl(a[36] ^ d6, 10);
            e4 = rotl(a[49] ^ d9, 7);
            v = e0 ^ (e1 & e2) ^ SHA3_IOTA[round + 24];
            b[1] = v;
            c1 = v;
            v = e1 ^ (~e2 & e3);
            b[3] = v;
            c3 = v;
            v = ~e2 ^ (e3 | e4);
            b[5] = v;
            c5 = v;
            v = e3 ^ (e4 & e0);
            b[7] = v;
            c7 = v;
            v = e4 ^ (e0 | e1);
            b[9] = v;
            c9 = v;
            e0 = rotl(a[7] ^ d7, 14);
            e1 = rotl(a[19] ^ d9, 10);
            e2 = rotl(a[20] ^ d0, 1);
            e3 = rotl(a[32] ^ d2, 22);
            e4 = rotl(a[44] ^ d4, 30);
            v = e0 ^ (e1 & e2);
            b[11] = v;
            c1 ^= v;
            v = e1 ^ (e2 | e3);
            b[13] = v;
            c3 ^= v;
            v = e2 ^ (~e3 | e4);
            b[15] = v;
            c5 ^= v;
            v = e3 ^ (e4 & e0);
            b[17] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[19] = v;
            c9 ^= v;
            e0 = a[2] ^ d2;
            e1 = rotl(a[15] ^ d5, 3);
            e2 = rotl(a[26] ^ d6, 12);
            e3 = rotl(a[39] ^ d9, 4);
            e4 = rotl(a[41] ^ d1, 9);
            v = e0 ^ (e1 & e2);
            b[21] = v;
            c1 ^= v;
            v = e1 ^ (e2 | e3);
            b[23] = v;
            c3 ^= v;
            v = e2 ^ (e3 & e4);
            b[25] = v;
            c5 ^= v;
            v = e3 ^ (e4 | ~e0);
            b[27] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[29] = v;
            c9 ^= v;
            e0 = rotl(a[8] ^ d8, 13);
            e1 = rotl(a[11] ^ d1, 18);
            e2 = rotl(a[23] ^ d3, 5);
            e3 = rotl(a[34] ^ d4, 7);
            e4 = rotl(a[47] ^ d7, 28);
            v = e0 ^ (e1 | e2);
            b[31] = v;
            c1 ^= v;
            v = e1 ^ (e2 & ~e3);
            b[33] = v;
            c3 ^= v;
            v = e2 ^ (e3 & e4);
            b[35] = v;
            c5 ^= v;
            v = e3 ^ (e4 | e0);
            b[37] = v;
            c7 ^= v;
            v = e4 ^ (e0 & e1);
            b[39] = v;
            c9 ^= v;
            e0 = rotl(a[5] ^ d5, 31);
            e1 = rotl(a[16] ^ d6, 27);
            e2 = rotl(a[28] ^ d8, 19);
            e3 = rotl(a[30] ^ d0, 20);
            e4 = rotl(a[43] ^ d3, 1);
            v = e0 ^ (e1 & e2);
            b[41] = v;
            c1 ^= v;
            v = e1 ^ (e2 | ~e3);
            b[43] = v;
            c3 ^= v;
            v = e2 ^ (e3 | e4);
            b[45] = v;
            c5 ^= v;
            v = e3 ^ (e4 & e0);
            b[47] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[49] = v;
            c9 ^= v;
        }
        round++;
        {
            const a = t, b = s;
            // Theta θ column effects in bit-interleaved form (odd half needs no shift)
            d0 = rotl(c3, 1) ^ c8;
            d1 = c2 ^ c9;
            d2 = rotl(c5, 1) ^ c0;
            d3 = c4 ^ c1;
            d4 = rotl(c7, 1) ^ c2;
            d5 = c6 ^ c3;
            d6 = rotl(c9, 1) ^ c4;
            d7 = c8 ^ c5;
            d8 = rotl(c1, 1) ^ c6;
            d9 = c0 ^ c7;
            // Even-bit half of all 5 planes: Rho ρ, Pi π, Chi χ
            e0 = a[0] ^ d0;
            e1 = rotl(a[12] ^ d2, 22);
            e2 = rotl(a[25] ^ d5, 22);
            e3 = rotl(a[37] ^ d7, 11);
            e4 = rotl(a[48] ^ d8, 7);
            v = e0 ^ (e1 & e2) ^ SHA3_IOTA[round];
            b[0] = v;
            c0 = v;
            v = e1 ^ (~e2 & e3);
            b[2] = v;
            c2 = v;
            v = ~e2 ^ (e3 | e4);
            b[4] = v;
            c4 = v;
            v = e3 ^ (e4 & e0);
            b[6] = v;
            c6 = v;
            v = e4 ^ (e0 | e1);
            b[8] = v;
            c8 = v;
            e0 = rotl(a[6] ^ d6, 14);
            e1 = rotl(a[18] ^ d8, 10);
            e2 = rotl(a[21] ^ d1, 2);
            e3 = rotl(a[33] ^ d3, 23);
            e4 = rotl(a[45] ^ d5, 31);
            v = e0 ^ (e1 & e2);
            b[10] = v;
            c0 ^= v;
            v = e1 ^ (e2 | e3);
            b[12] = v;
            c2 ^= v;
            v = e2 ^ (~e3 | e4);
            b[14] = v;
            c4 ^= v;
            v = e3 ^ (e4 & e0);
            b[16] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[18] = v;
            c8 ^= v;
            e0 = rotl(a[3] ^ d3, 1);
            e1 = rotl(a[14] ^ d4, 3);
            e2 = rotl(a[27] ^ d7, 13);
            e3 = rotl(a[38] ^ d8, 4);
            e4 = rotl(a[40] ^ d0, 9);
            v = e0 ^ (e1 & e2);
            b[20] = v;
            c0 ^= v;
            v = e1 ^ (e2 | e3);
            b[22] = v;
            c2 ^= v;
            v = e2 ^ (e3 & e4);
            b[24] = v;
            c4 ^= v;
            v = e3 ^ (e4 | ~e0);
            b[26] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[28] = v;
            c8 ^= v;
            e0 = rotl(a[9] ^ d9, 14);
            e1 = rotl(a[10] ^ d0, 18);
            e2 = rotl(a[22] ^ d2, 5);
            e3 = rotl(a[35] ^ d5, 8);
            e4 = rotl(a[46] ^ d6, 28);
            v = e0 ^ (e1 | e2);
            b[30] = v;
            c0 ^= v;
            v = e1 ^ (e2 & ~e3);
            b[32] = v;
            c2 ^= v;
            v = e2 ^ (e3 & e4);
            b[34] = v;
            c4 ^= v;
            v = e3 ^ (e4 | e0);
            b[36] = v;
            c6 ^= v;
            v = e4 ^ (e0 & e1);
            b[38] = v;
            c8 ^= v;
            e0 = rotl(a[4] ^ d4, 31);
            e1 = rotl(a[17] ^ d7, 28);
            e2 = rotl(a[29] ^ d9, 20);
            e3 = rotl(a[31] ^ d1, 21);
            e4 = rotl(a[42] ^ d2, 1);
            v = e0 ^ (e1 & e2);
            b[40] = v;
            c0 ^= v;
            v = e1 ^ (e2 | ~e3);
            b[42] = v;
            c2 ^= v;
            v = e2 ^ (e3 | e4);
            b[44] = v;
            c4 ^= v;
            v = e3 ^ (e4 & e0);
            b[46] = v;
            c6 ^= v;
            v = e4 ^ (e0 | e1);
            b[48] = v;
            c8 ^= v;
            // Odd-bit half of all 5 planes: Rho ρ, Pi π, Chi χ
            e0 = a[1] ^ d1;
            e1 = rotl(a[13] ^ d3, 22);
            e2 = rotl(a[24] ^ d4, 21);
            e3 = rotl(a[36] ^ d6, 10);
            e4 = rotl(a[49] ^ d9, 7);
            v = e0 ^ (e1 & e2) ^ SHA3_IOTA[round + 24];
            b[1] = v;
            c1 = v;
            v = e1 ^ (~e2 & e3);
            b[3] = v;
            c3 = v;
            v = ~e2 ^ (e3 | e4);
            b[5] = v;
            c5 = v;
            v = e3 ^ (e4 & e0);
            b[7] = v;
            c7 = v;
            v = e4 ^ (e0 | e1);
            b[9] = v;
            c9 = v;
            e0 = rotl(a[7] ^ d7, 14);
            e1 = rotl(a[19] ^ d9, 10);
            e2 = rotl(a[20] ^ d0, 1);
            e3 = rotl(a[32] ^ d2, 22);
            e4 = rotl(a[44] ^ d4, 30);
            v = e0 ^ (e1 & e2);
            b[11] = v;
            c1 ^= v;
            v = e1 ^ (e2 | e3);
            b[13] = v;
            c3 ^= v;
            v = e2 ^ (~e3 | e4);
            b[15] = v;
            c5 ^= v;
            v = e3 ^ (e4 & e0);
            b[17] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[19] = v;
            c9 ^= v;
            e0 = a[2] ^ d2;
            e1 = rotl(a[15] ^ d5, 3);
            e2 = rotl(a[26] ^ d6, 12);
            e3 = rotl(a[39] ^ d9, 4);
            e4 = rotl(a[41] ^ d1, 9);
            v = e0 ^ (e1 & e2);
            b[21] = v;
            c1 ^= v;
            v = e1 ^ (e2 | e3);
            b[23] = v;
            c3 ^= v;
            v = e2 ^ (e3 & e4);
            b[25] = v;
            c5 ^= v;
            v = e3 ^ (e4 | ~e0);
            b[27] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[29] = v;
            c9 ^= v;
            e0 = rotl(a[8] ^ d8, 13);
            e1 = rotl(a[11] ^ d1, 18);
            e2 = rotl(a[23] ^ d3, 5);
            e3 = rotl(a[34] ^ d4, 7);
            e4 = rotl(a[47] ^ d7, 28);
            v = e0 ^ (e1 | e2);
            b[31] = v;
            c1 ^= v;
            v = e1 ^ (e2 & ~e3);
            b[33] = v;
            c3 ^= v;
            v = e2 ^ (e3 & e4);
            b[35] = v;
            c5 ^= v;
            v = e3 ^ (e4 | e0);
            b[37] = v;
            c7 ^= v;
            v = e4 ^ (e0 & e1);
            b[39] = v;
            c9 ^= v;
            e0 = rotl(a[5] ^ d5, 31);
            e1 = rotl(a[16] ^ d6, 27);
            e2 = rotl(a[28] ^ d8, 19);
            e3 = rotl(a[30] ^ d0, 20);
            e4 = rotl(a[43] ^ d3, 1);
            v = e0 ^ (e1 & e2);
            b[41] = v;
            c1 ^= v;
            v = e1 ^ (e2 | ~e3);
            b[43] = v;
            c3 ^= v;
            v = e2 ^ (e3 | e4);
            b[45] = v;
            c5 ^= v;
            v = e3 ^ (e4 & e0);
            b[47] = v;
            c7 ^= v;
            v = e4 ^ (e0 | e1);
            b[49] = v;
            c9 ^= v;
        }
    }
}
// END generated SHA3 permutation
// Constant-time SWAR conversion between standard split-32 (lo, hi) and bit-interleaved (even, odd)
// lane words. Converts `words` (even, 2 per lane) in place.
function unshuffle32(x) {
    let t = (x ^ (x >>> 1)) & 0x22222222;
    x ^= t ^ (t << 1);
    t = (x ^ (x >>> 2)) & 0x0c0c0c0c;
    x ^= t ^ (t << 2);
    t = (x ^ (x >>> 4)) & 0x00f000f0;
    x ^= t ^ (t << 4);
    t = (x ^ (x >>> 8)) & 0x0000ff00;
    return x ^ t ^ (t << 8);
}
function shuffle32(x) {
    let t = (x ^ (x >>> 8)) & 0x0000ff00;
    x ^= t ^ (t << 8);
    t = (x ^ (x >>> 4)) & 0x00f000f0;
    x ^= t ^ (t << 4);
    t = (x ^ (x >>> 2)) & 0x0c0c0c0c;
    x ^= t ^ (t << 2);
    t = (x ^ (x >>> 1)) & 0x22222222;
    return x ^ t ^ (t << 1);
}
function toBI(s, words) {
    for (let i = 0; i < words; i += 2) {
        const lo = unshuffle32(s[i]);
        const hi = unshuffle32(s[i + 1]);
        s[i] = (lo & 0xffff) | (hi << 16);
        s[i + 1] = (lo >>> 16) | (hi & 0xffff0000);
    }
}
function fromBI(s, words) {
    for (let i = 0; i < words; i += 2) {
        const ev = s[i];
        const od = s[i + 1];
        s[i] = shuffle32((ev & 0xffff) | (od << 16));
        s[i + 1] = shuffle32((ev >>> 16) | (od & 0xffff0000));
    }
}
// Toggle the 6 lane-complemented lanes (1, 7, 8, 14, 17, 22) around _keccakP1600BI.
function flipLC(s) {
    s[2] = ~s[2];
    s[3] = ~s[3];
    s[14] = ~s[14];
    s[15] = ~s[15];
    s[16] = ~s[16];
    s[17] = ~s[17];
    s[28] = ~s[28];
    s[29] = ~s[29];
    s[34] = ~s[34];
    s[35] = ~s[35];
    s[44] = ~s[44];
    s[45] = ~s[45];
}
// Rounds alternate between the caller state and this buffer. The permutation never runs
// caller code, so sharing it is reentrancy-safe; callers zero it before returning.
const SHA3_SCRATCH = /* @__PURE__ */ new Int32Array(50);
function wipeScratch() {
    for (let i = 0; i < 50; i++)
        SHA3_SCRATCH[i] = 0;
}
function keccakP1600(s, rounds) {
    toBI(s, 50);
    flipLC(s);
    _keccakP1600BI(s, SHA3_SCRATCH, rounds);
    flipLC(s);
    fromBI(s, 50);
    wipeScratch();
}
// Keep multi-block absorbs in bit-interleaved, lane-complemented form across blocks so the full
// 25-lane state converts only once per update() call and only rate lanes convert per block.
// XOR commutes with bitwise NOT, so lane complementation stays intact across XOR absorbs.
function absorbBlocksBI(s, data, offset, blocks, rateWords, rounds) {
    toBI(s, 50);
    flipLC(s);
    for (let b = 0; b < blocks; b++, offset += rateWords) {
        for (let i = 0; i < rateWords; i += 2) {
            const lo = unshuffle32(data[offset + i]);
            const hi = unshuffle32(data[offset + i + 1]);
            s[i] ^= (lo & 0xffff) | (hi << 16);
            s[i + 1] ^= (lo >>> 16) | (hi & 0xffff0000);
        }
        _keccakP1600BI(s, SHA3_SCRATCH, rounds);
    }
    flipLC(s);
    fromBI(s, 50);
    wipeScratch();
}
// Never pass a view of the sponge state to a destination-defined set method.
const setBytes = Uint8Array.prototype.set;
const checkRounds = (rounds) => {
    anumber(rounds, 'rounds');
    if (rounds < 1 || rounds > 24)
        throw new Error('"rounds" expected integer 1..24');
};
/**
 * `keccakf1600` internal permutation, additionally allows adjusting the round count.
 * @param s - 5x5 Keccak state encoded as 25 lanes split into 50 uint32 words
 *   in this file's local little-endian lane-word order
 * @param rounds - number of rounds to execute
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @throws If `rounds` is outside the supported `1..24` range. {@link Error}
 * @example
 * Permute a Keccak state with the default 24 rounds.
 * ```ts
 * keccakP(new Uint32Array(50));
 * ```
 */
function keccakP(s, rounds = 24) {
    if (!(s instanceof Uint32Array))
        throw new TypeError('"s" expected Uint32Array(50), got type=' + typeof s);
    if (s.length !== 50)
        throw new RangeError('"s" expected Uint32Array(50), got length=' + s.length);
    checkRounds(rounds);
    keccakP1600(_i32(s), rounds);
}
/**
 * Keccak sponge function.
 * @param blockLen - absorb/squeeze rate in bytes
 * @param suffix - domain separation suffix byte
 * @param outputLen - default digest length in bytes. This base sponge only
 *   requires a non-negative integer; wrappers that need positive output
 *   lengths must enforce that themselves.
 * @param enableXOF - whether XOF output is allowed
 * @param rounds - number of Keccak-f rounds
 * @example
 * Build a sponge state, absorb bytes, then finalize a digest.
 * ```ts
 * const hash = new Keccak(136, 0x06, 32);
 * hash.update(new Uint8Array([1, 2, 3]));
 * hash.digest();
 * ```
 */
class Keccak {
    state;
    pos = 0;
    posOut = 0;
    finished = false;
    state32;
    // Int32Array view of `stateI32Src` (normally `state32`) that the permutation runs on.
    stateI32;
    stateI32Src;
    destroyed = false;
    blockLen;
    suffix;
    outputLen;
    canXOF;
    enableXOF = false;
    rounds;
    // NOTE: we accept arguments in bytes instead of bits here.
    constructor(blockLen, suffix, outputLen, enableXOF = false, rounds = 24) {
        anumber(blockLen, 'blockLen');
        anumber(suffix, 'suffix');
        anumber(rounds, 'rounds');
        abool(enableXOF, 'enableXOF');
        this.blockLen = blockLen;
        this.suffix = suffix;
        this.outputLen = outputLen;
        this.enableXOF = enableXOF;
        this.canXOF = enableXOF;
        this.rounds = rounds;
        // Can be passed from user as dkLen
        anumber(outputLen, 'outputLen');
        // Only keccak-f1600 is supported: 1600 bits (5x5 matrix of 64bit) === 200 bytes of state.
        if (!(0 < blockLen && blockLen < 200))
            throw new Error('"blockLen" must be 1..199');
        // One buffer with three views is cheaper than deriving views from a Uint8Array.
        const buffer = new ArrayBuffer(200);
        this.state = new Uint8Array(buffer);
        this.state32 = this.stateI32Src = new Uint32Array(buffer);
        this.stateI32 = new Int32Array(buffer);
    }
    clone() {
        return this._cloneInto();
    }
    keccak() {
        const { state32, rounds } = this;
        // Subclasses can replace `state` / `state32` (as `_KMAC` clone does); follow them.
        if (this.stateI32Src !== state32) {
            this.stateI32 = _i32(state32);
            this.stateI32Src = state32;
        }
        checkRounds(rounds);
        swap32IfBE(state32);
        keccakP1600(this.stateI32, rounds);
        swap32IfBE(state32);
        this.posOut = 0;
        this.pos = 0;
    }
    update(data) {
        aexists(this);
        abytes(data);
        const { blockLen, state, state32 } = this;
        const len = data.length;
        // Absorb full blocks with Int32Array views when both sides are 4-byte aligned.
        // XOR of same-position words equals XOR of same-position bytes, so this is endianness-safe.
        const canUseI32 = blockLen % 4 === 0 && data.byteOffset % 4 === 0;
        const blockLen32 = blockLen >>> 2;
        const dataI32 = canUseI32 && len >= blockLen ? _i32(data) : undefined;
        const canBatchBI = isLE && blockLen % 8 === 0 && this.keccak === Keccak.prototype.keccak;
        for (let pos = 0; pos < len;) {
            if (dataI32 !== undefined && this.pos === 0 && pos % 4 === 0 && len - pos >= blockLen) {
                if (this.stateI32Src !== state32) {
                    this.stateI32 = _i32(state32);
                    this.stateI32Src = state32;
                }
                const stateI32 = this.stateI32;
                const blocks = Math.floor((len - pos) / blockLen);
                if (canBatchBI && blocks >= 2) {
                    checkRounds(this.rounds);
                    absorbBlocksBI(stateI32, dataI32, pos / 4, blocks, blockLen32, this.rounds);
                    pos += blocks * blockLen;
                    this.posOut = 0;
                    continue;
                }
                for (let i = 0, o = pos / 4; i < blockLen32; i++)
                    stateI32[i] ^= dataI32[o + i];
                pos += blockLen;
                // Subclasses (_KeccakPRG) read `this.pos` inside their `keccak()` override,
                // so it must reflect the fully-absorbed block before the permutation fires.
                this.pos = blockLen;
                this.keccak();
                continue;
            }
            const take = Math.min(blockLen - this.pos, len - pos);
            for (let i = 0; i < take; i++)
                state[this.pos++] ^= data[pos++];
            if (this.pos === blockLen)
                this.keccak();
        }
        return this;
    }
    finish() {
        if (this.finished)
            return;
        this.finished = true;
        const { state, suffix, pos, blockLen } = this;
        // FIPS 202 appends the SHA3/SHAKE domain-separation suffix before pad10*1.
        // These byte values already include the first padding bit, while the
        // final `0x80` below supplies the closing `1` bit in the last rate byte.
        state[pos] ^= suffix;
        // If that combined suffix lands in the last rate byte and already sets
        // bit 7, absorb it first so the final pad10*1 bit can be xored into a
        // fresh block.
        if ((suffix & 0x80) !== 0 && pos === blockLen - 1)
            this.keccak();
        state[blockLen - 1] ^= 0x80;
        this.keccak();
    }
    writeInto(out, length) {
        aexists(this, false);
        abytes(out);
        this.finish();
        const bufferOut = this.state;
        const { blockLen } = this;
        for (let pos = 0, len = length ?? out.length; pos < len;) {
            if (this.posOut >= blockLen)
                this.keccak();
            const take = Math.min(blockLen - this.posOut, len - pos);
            setBytes.call(out, bufferOut.subarray(this.posOut, this.posOut + take), pos);
            this.posOut += take;
            pos += take;
        }
        return out;
    }
    xofInto(out) {
        // Plain SHA3/Keccak usage with XOF is probably a mistake, but this base
        // class is also reused by SHAKE/cSHAKE/KMAC/TupleHash/ParallelHash/
        // TurboSHAKE/KangarooTwelve wrappers that intentionally enable XOF.
        if (!this.enableXOF)
            throw new Error('XOF is not enabled');
        return this.writeInto(out);
    }
    xof(bytes) {
        return this.xofInto(new Uint8Array(_checkOutputLength(bytes, 'bytes')));
    }
    digestInto(out) {
        aoutput(out, this);
        if (this.finished)
            throw new Error('digest() was already called');
        // `aoutput(...)` allows oversized buffers; digestInto() must fill only the advertised digest.
        this.writeInto(out, this.outputLen);
        this.destroy();
    }
    digest() {
        aexists(this);
        return _digestOutput(this);
    }
    destroy() {
        this.destroyed = true;
        this.state.fill(0);
    }
    _cloneInto(to) {
        const { blockLen, suffix, outputLen, rounds, enableXOF } = this;
        to ||= new Keccak(blockLen, suffix, outputLen, enableXOF, rounds);
        // Reused destinations can come from a different rate/capacity variant, so clone must rewrite
        // the sponge geometry as well as the state words.
        to.blockLen = blockLen;
        to.state32.set(this.state32);
        // Sponge padding and XOF output are positional, so both offsets are part of the clone state.
        to.pos = this.pos;
        to.posOut = this.posOut;
        to.finished = this.finished;
        to.rounds = rounds;
        // Suffix can change in cSHAKE
        to.suffix = suffix;
        to.outputLen = outputLen;
        to.enableXOF = enableXOF;
        // Clones must preserve the public capability bit too; `_KMAC` reuses this path and deep clone
        // tests compare instance fields directly, so leaving `canXOF` behind makes the clone lie.
        to.canXOF = this.canXOF;
        to.destroyed = this.destroyed;
        return to;
    }
}
function keccakOneShotCore(input, len, suffix, blockLen, outputLen, state, state32, stateI32) {
    for (let i = 0; i < len; i++)
        state[i] = input[i];
    state[len] ^= suffix;
    // Only lanes covering 0..len (plus the closing 0x80 at bit 63 of the last rate lane) are
    // non-zero. Bit 63 maps to bit 31 of the odd BI word, so when len < blockLen - 8 we inject
    // it directly in BI space without converting the last rate lane.
    const inWords = ((len >>> 3) + 1) << 1;
    const lastInTail = len >= blockLen - 8;
    if (lastInTail)
        state[blockLen - 1] ^= 0x80;
    swap32IfBE(state32);
    toBI(stateI32, inWords);
    if (!lastInTail)
        stateI32[(blockLen >>> 2) - 1] = -0x80000000;
    flipLC(stateI32);
    _keccakP1600BI(stateI32, SHA3_SCRATCH, 24);
    flipLC(stateI32);
    fromBI(stateI32, ((outputLen + 7) >>> 3) << 1);
    swap32IfBE(state32);
    wipeScratch();
    const out = new Uint8Array(outputLen);
    for (let i = 0; i < outputLen; i++)
        out[i] = state[i];
    return out;
}
// Fixed-output 24-round sponge for built-in SHA3 / Keccak hashes. Keeps XOF, custom round counts,
// and public constructor validation on `Keccak` so tree-shaken SHA3 bundles skip them.
class KeccakFixed {
    state;
    pos = 0;
    posOut = 0;
    finished = false;
    state32;
    stateI32;
    destroyed = false;
    blockLen;
    suffix;
    outputLen;
    canXOF = false;
    constructor(blockLen, suffix, outputLen) {
        this.blockLen = blockLen;
        this.suffix = suffix;
        this.outputLen = outputLen;
        const buffer = new ArrayBuffer(200);
        this.state = new Uint8Array(buffer);
        this.state32 = new Uint32Array(buffer);
        this.stateI32 = new Int32Array(buffer);
    }
    clone() {
        return this._cloneInto();
    }
    keccak() {
        const { state32 } = this;
        swap32IfBE(state32);
        keccakP1600(this.stateI32, 24);
        swap32IfBE(state32);
        this.posOut = 0;
        this.pos = 0;
    }
    update(data) {
        aexists(this);
        abytes(data);
        const { blockLen, state, stateI32 } = this;
        const len = data.length;
        const blockLen32 = blockLen >>> 2;
        const dataI32 = data.byteOffset % 4 === 0 && len >= blockLen ? _i32(data) : undefined;
        for (let pos = 0; pos < len;) {
            if (dataI32 !== undefined && this.pos === 0 && pos % 4 === 0 && len - pos >= blockLen) {
                const blocks = Math.floor((len - pos) / blockLen);
                if (isLE && blocks >= 2) {
                    absorbBlocksBI(stateI32, dataI32, pos / 4, blocks, blockLen32, 24);
                    pos += blocks * blockLen;
                    this.posOut = 0;
                    continue;
                }
                for (let i = 0, o = pos / 4; i < blockLen32; i++)
                    stateI32[i] ^= dataI32[o + i];
                pos += blockLen;
                this.keccak();
                continue;
            }
            const take = Math.min(blockLen - this.pos, len - pos);
            for (let i = 0; i < take; i++)
                state[this.pos++] ^= data[pos++];
            if (this.pos === blockLen)
                this.keccak();
        }
        return this;
    }
    digestInto(out) {
        aexists(this);
        aoutput(out, this);
        this.finished = true;
        const { state, suffix, pos, blockLen, outputLen } = this;
        state[pos] ^= suffix;
        state[blockLen - 1] ^= 0x80;
        this.keccak();
        for (let i = 0; i < outputLen; i++)
            out[i] = state[i];
        this.destroy();
    }
    digest() {
        aexists(this);
        const out = new Uint8Array(this.outputLen);
        this.digestInto(out);
        return out;
    }
    destroy() {
        this.destroyed = true;
        this.state.fill(0);
    }
    _cloneInto(to) {
        const { blockLen, suffix, outputLen } = this;
        to ||= new KeccakFixed(blockLen, suffix, outputLen);
        to.blockLen = blockLen;
        to.state32.set(this.state32);
        to.pos = this.pos;
        to.posOut = this.posOut;
        to.finished = this.finished;
        to.suffix = suffix;
        to.outputLen = outputLen;
        to.destroyed = this.destroyed;
        return to;
    }
}
const genKeccak = (suffix, blockLen, outputLen, info) => {
    const stateful = _createHasher(() => new KeccakFixed(blockLen, suffix, outputLen), info);
    // Fixed-output calls that fit in one rate block skip stateful sponge setup. Keep all scratch
    // inside this factory so SHAKE-only and raw-permutation bundles do not retain the path.
    const buf = new ArrayBuffer(200);
    const sharedState = new Uint8Array(buf);
    const sharedState32 = new Uint32Array(buf);
    const sharedStateI32 = new Int32Array(buf);
    let busy = false;
    const hashOneShot = (input, len) => {
        const shared = !busy;
        const b = shared ? buf : new ArrayBuffer(200);
        const state = shared ? sharedState : new Uint8Array(b);
        const state32 = shared ? sharedState32 : new Uint32Array(b);
        const stateI32 = shared ? sharedStateI32 : new Int32Array(b);
        if (shared)
            busy = true;
        try {
            return keccakOneShotCore(input, len, suffix, blockLen, outputLen, state, state32, stateI32);
        }
        finally {
            for (let i = 0; i < 50; i++)
                stateI32[i] = 0;
            if (shared)
                busy = false;
        }
    };
    return _wrapShortHash(stateful, blockLen - 1, hashOneShot);
};
/**
 * SHA3-224 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA3-224.
 * ```ts
 * sha3_224(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha3_224 = /* @__PURE__ */ genKeccak(0x06, 144, 28, 
/* @__PURE__ */ oidNist(0x07));
/**
 * SHA3-256 hash function. Different from keccak-256.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA3-256.
 * ```ts
 * sha3_256(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha3_256 = /* @__PURE__ */ genKeccak(0x06, 136, 32, 
/* @__PURE__ */ oidNist(0x08));
/**
 * SHA3-384 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA3-384.
 * ```ts
 * sha3_384(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha3_384 = /* @__PURE__ */ genKeccak(0x06, 104, 48, 
/* @__PURE__ */ oidNist(0x09));
/**
 * SHA3-512 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA3-512.
 * ```ts
 * sha3_512(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha3_512 = /* @__PURE__ */ genKeccak(0x06, 72, 64, 
/* @__PURE__ */ oidNist(0x0a));
/**
 * Keccak-224 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with Keccak-224.
 * ```ts
 * keccak_224(new Uint8Array([97, 98, 99]));
 * ```
 */
const keccak_224 = /* @__PURE__ */ genKeccak(0x01, 144, 28);
/**
 * Keccak-256 hash function. Different from SHA3-256.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with Keccak-256.
 * ```ts
 * keccak_256(new Uint8Array([97, 98, 99]));
 * ```
 */
const keccak_256 = /* @__PURE__ */ genKeccak(0x01, 136, 32);
/**
 * Keccak-384 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with Keccak-384.
 * ```ts
 * keccak_384(new Uint8Array([97, 98, 99]));
 * ```
 */
const keccak_384 = /* @__PURE__ */ genKeccak(0x01, 104, 48);
/**
 * Keccak-512 hash function.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with Keccak-512.
 * ```ts
 * keccak_512(new Uint8Array([97, 98, 99]));
 * ```
 */
const keccak_512 = /* @__PURE__ */ genKeccak(0x01, 72, 64);
const genShake = (suffix, blockLen, outputLen, info = {}) => _createXOFHasher((opts = {}) => {
    opts = checkOpts({}, opts, 'opts', ['dkLen']);
    return new Keccak(blockLen, suffix, opts.dkLen === undefined ? outputLen : opts.dkLen, true);
}, info);
/**
 * SHAKE128 XOF with 128-bit security and a 16-byte default output.
 * @param msg - message bytes to hash
 * @param opts - Optional output-length override. See {@link ShakeOpts}.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHAKE128.
 * ```ts
 * shake128(new Uint8Array([97, 98, 99]), { dkLen: 32 });
 * ```
 */
const shake128 = 
/* @__PURE__ */
genShake(0x1f, 168, 16, /* @__PURE__ */ oidNist(0x0b));
/**
 * SHAKE256 XOF with 256-bit security and a 32-byte default output.
 * @param msg - message bytes to hash
 * @param opts - Optional output-length override. See {@link ShakeOpts}.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHAKE256.
 * ```ts
 * shake256(new Uint8Array([97, 98, 99]), { dkLen: 64 });
 * ```
 */
const shake256 = 
/* @__PURE__ */
genShake(0x1f, 136, 32, /* @__PURE__ */ oidNist(0x0c));
/**
 * SHAKE128 XOF with 256-bit output (NIST version).
 * @param msg - message bytes to hash
 * @param opts - Optional output-length override. See {@link ShakeOpts}.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHAKE128 using a 32-byte default output.
 * ```ts
 * shake128_32(new Uint8Array([97, 98, 99]), { dkLen: 32 });
 * ```
 */
const shake128_32 = 
/* @__PURE__ */
genShake(0x1f, 168, 32, /* @__PURE__ */ oidNist(0x0b));
/**
 * SHAKE256 XOF with 512-bit output (NIST version).
 * @param msg - message bytes to hash
 * @param opts - Optional output-length override. See {@link ShakeOpts}.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHAKE256 using a 64-byte default output.
 * ```ts
 * shake256_64(new Uint8Array([97, 98, 99]), { dkLen: 64 });
 * ```
 */
const shake256_64 = 
/* @__PURE__ */
genShake(0x1f, 136, 64, /* @__PURE__ */ oidNist(0x0c));

return { _keccakP1600BI, keccakP, Keccak, sha3_224, sha3_256, sha3_384, sha3_512, keccak_224, keccak_256, keccak_384, keccak_512, shake128, shake256, shake128_32, shake256_64 };
  })();
  // --- noble-hashes-2.5.1/hmac.js ---
  const _hmac = (function () {
/**
 * HMAC: RFC2104 message authentication code.
 * @module
 */
const { abytes, aexists, ahash, aoutput, _checkOutputLength, clean, _digestOutput, _hashOnce } = _utils;
/**
 * Internal class for HMAC.
 * Accepts any byte key, although RFC 2104 §3 recommends keys at least
 * `HashLen` bytes long.
 */
class _HMAC {
    oHash;
    iHash;
    blockLen;
    outputLen;
    canXOF = false;
    finished = false;
    destroyed = false;
    constructor(hash, key) {
        ahash(hash);
        abytes(key, undefined, 'key');
        this.iHash = hash.create();
        if (typeof this.iHash.update !== 'function')
            throw new Error('expected Hash instance');
        this.blockLen = this.iHash.blockLen;
        this.outputLen = this.iHash.outputLen;
        const blockLen = this.blockLen;
        const pad = new Uint8Array(blockLen);
        let hashedKey;
        let oHash;
        try {
            if (key.length > blockLen) {
                const keyHash = hash.create();
                try {
                    // Use owned storage so cleanup can wipe the intermediate with custom hash adapters.
                    hashedKey = new Uint8Array(_checkOutputLength(keyHash.outputLen));
                    keyHash.update(key).digestInto(hashedKey);
                }
                finally {
                    keyHash.destroy();
                }
            }
            pad.set(hashedKey ?? key);
            for (let i = 0; i < pad.length; i++)
                pad[i] ^= 0x36;
            this.iHash.update(pad);
            // Absorb the first block now so clones inherit the keyed outer hash.
            this.oHash = oHash = hash.create();
            for (let i = 0; i < pad.length; i++)
                pad[i] ^= 0x36 ^ 0x5c;
            oHash.update(pad);
        }
        catch (error) {
            this.iHash.destroy();
            oHash?.destroy();
            throw error;
        }
        finally {
            clean(pad);
            if (hashedKey)
                clean(hashedKey);
        }
    }
    update(buf) {
        aexists(this);
        this.iHash.update(buf);
        return this;
    }
    digestInto(out) {
        aexists(this);
        aoutput(out, this);
        this.finished = true;
        const buf = out.subarray(0, this.outputLen);
        // Reuse the first outputLen bytes for the inner digest; the outer hash consumes them before
        // overwriting that same prefix with the final tag, leaving any oversized tail untouched.
        this.iHash.digestInto(buf);
        this.oHash.update(buf);
        this.oHash.digestInto(buf);
        this.destroy();
    }
    digest() {
        aexists(this);
        return _digestOutput(this);
    }
    _cloneInto(to) {
        // Create new instance without calling constructor since the key
        // is already in state and we don't know it.
        const existing = to;
        to ||= Object.create(Object.getPrototypeOf(this), {});
        const { oHash, iHash, finished, destroyed, blockLen, outputLen, canXOF } = this;
        to = to;
        to.finished = finished;
        to.destroyed = destroyed;
        to.blockLen = blockLen;
        to.outputLen = outputLen;
        to.canXOF = canXOF;
        // Only an existing destination has inner hash states to reuse; a fresh clone must not read
        // `oHash` / `iHash` (a polluted Object.prototype value would reach the inner _cloneInto()).
        to.oHash = oHash._cloneInto(existing?.oHash);
        to.iHash = iHash._cloneInto(existing?.iHash);
        return to;
    }
    clone() {
        return this._cloneInto();
    }
    destroy() {
        this.destroyed = true;
        this.oHash.destroy();
        this.iHash.destroy();
    }
}
const hmac = /* @__PURE__ */ (() => {
    const hmac_ = ((hash, key, message) => _hashOnce(new _HMAC(hash, key), message));
    hmac_.create = (hash, key) => new _HMAC(hash, key);
    return hmac_;
})();

return { _HMAC, hmac };
  })();
  // --- noble-hashes-2.5.1/pbkdf2.js ---
  const _pbkdf2 = (function () {
/**
 * PBKDF (RFC 2898). Can be used to create a key from password and salt.
 * @module
 */
const { hmac } = _hmac;
// prettier-ignore
const { ahash, anumber, asyncLoop, checkOpts, _checkOutputLength, clean, createView, kdfInputToBytes } = _utils;
// Common validation and per-call state setup for sync/async functions.
function pbkdf2Init(hash, _password, _salt, _opts) {
    ahash(hash);
    const opts = checkOpts({ dkLen: 32, asyncTick: 10 }, _opts, 'opts', ['c']);
    const { c, dkLen, asyncTick } = opts;
    anumber(c, 'c');
    anumber(dkLen, 'dkLen');
    anumber(asyncTick, 'asyncTick');
    if (c < 1)
        throw new Error('"c" (iterations) must be >= 1');
    // RFC 8018 §5.2 defines `dkLen` as "a positive integer".
    if (dkLen < 1)
        throw new RangeError('"dkLen" must be >= 1');
    // RFC 8018 §5.2 step 1 requires rejecting oversize `dkLen`
    // before allocating the destination buffer.
    if (dkLen > (2 ** 32 - 1) * hash.outputLen)
        throw new RangeError('derived key too long');
    _checkOutputLength(dkLen, 'dkLen');
    const p = kdfInputToBytes(_password, 'password');
    try {
        const s = kdfInputToBytes(_salt, 'salt');
        try {
            // DK = PBKDF2(PRF, Password, Salt, c, dkLen);
            const DK = new Uint8Array(dkLen);
            const { iHash, oHash, outputLen } = hmac.create(hash, p);
            // Drive keyed hashes directly; the wrapper is only needed to initialize their HMAC midstates.
            const u = new Uint8Array(outputLen);
            const eng = pbkdf2Engine(iHash, oHash, s, u);
            return { c, dkLen, asyncTick, DK, outputLen, eng };
        }
        finally {
            // Uint8Array inputs belong to the caller; only wipe our UTF-8 conversion.
            if (typeof _salt === 'string')
                clean(s);
        }
    }
    finally {
        if (typeof _password === 'string')
            clean(p);
    }
}
// Per-call PRF driver writes U1 into both `u` and `Ti`, then later digests into `u`;
// shared by the sync and async variants.
function pbkdf2Engine(iHash, oHash, salt, u) {
    const counter = new Uint8Array(4);
    const view = createView(counter);
    // Full clones retain tree/config state; absorb salt before async yields without cloning input.
    const salted = iHash._cloneInto().update(salt);
    // u1() overwrites the worker before reading it. Seed from the outer midstate so a long salt
    // cannot pre-populate a tree stack that the first reset would abandon without wiping.
    const work = oHash._cloneInto();
    const iClone = iHash._cloneInto; // Capture before mixed feedback can materialize state tuples.
    const oClone = oHash._cloneInto;
    return {
        u1: (ti, Ti) => {
            view.setInt32(0, ti, false);
            salted._cloneInto(work).update(counter).digestInto(u);
            oHash._cloneInto(work).update(u).digestInto(u);
            Ti.set(u.subarray(0, Ti.length));
        },
        // Whole `F` inner loop for the sync variant: one optimized function owns the hot loop.
        rounds: (c, Ti) => {
            for (let ui = 1; ui < c; ui++) {
                iClone.call(iHash, work).update(u).digestInto(u);
                oClone.call(oHash, work).update(u).digestInto(u);
                for (let i = 0; i < Ti.length; i++)
                    Ti[i] ^= u[i];
            }
        },
        output: (DK) => {
            // Keyed templates and derived worker states are secret material.
            iHash.destroy();
            oHash.destroy();
            salted.destroy();
            work.destroy();
            // Shared sync/async cleanup point: wipe transient PRF state
            // while preserving the derived key buffer.
            clean(u);
            return DK;
        },
    };
}
/**
 * PBKDF2-HMAC: RFC 8018 key derivation function.
 * @param hash - hash function that would be used e.g. sha256
 * @param password - password from which a derived key is generated;
 *   JS string inputs are UTF-8 encoded first
 * @param salt - cryptographic salt; JS string inputs are UTF-8 encoded first
 * @param opts - PBKDF2 work factor and output settings. `dkLen`, if provided,
 *   must be `>= 1` per RFC 8018 §5.2. See {@link Pbkdf2Opt}.
 * @returns Derived key bytes.
 * @throws If the PBKDF2 iteration count or derived-key settings are invalid. {@link Error}
 * @example
 * PBKDF2-HMAC: RFC 2898 key derivation function.
 * ```ts
 * import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const key = pbkdf2(sha256, 'password', 'salt', { dkLen: 32, c: Math.pow(2, 18) });
 * ```
 */
function pbkdf2(hash, password, salt, opts) {
    const { c, dkLen, DK, outputLen, eng } = pbkdf2Init(hash, password, salt, opts);
    // DK = T1 + T2 + ⋯ + Tdklen/hlen
    for (let ti = 1, pos = 0; pos < dkLen; ti++, pos += outputLen) {
        // Ti = F(Password, Salt, c, i)
        // The last Ti view can be shorter than hLen, which applies
        // RFC 8018 §5.2 step 4's T_l<0..r-1> truncation without extra copies.
        const Ti = DK.subarray(pos, pos + outputLen);
        // F(Password, Salt, c, i) = U1 ^ U2 ^ ⋯ ^ Uc
        // U1 = PRF(Password, Salt + INT_32_BE(i))
        eng.u1(ti, Ti);
        // Uc = PRF(Password, Uc−1); Ti ^= Uc
        eng.rounds(c, Ti);
    }
    return eng.output(DK);
}
/**
 * PBKDF2-HMAC: RFC 8018 key derivation function. Async version.
 * @param hash - hash function that would be used e.g. sha256
 * @param password - password from which a derived key is generated;
 *   JS string inputs are UTF-8 encoded first
 * @param salt - cryptographic salt; JS string inputs are UTF-8 encoded first
 * @param opts - PBKDF2 work factor and output settings. `dkLen`, if provided,
 *   must be `>= 1` per RFC 8018 §5.2. `asyncTick` is only a local
 *   scheduler-yield knob for this JS wrapper, not part of RFC 8018.
 *   See {@link Pbkdf2Opt}.
 * @returns Promise resolving to derived key bytes.
 * @throws If the PBKDF2 iteration count or derived-key settings are invalid. {@link Error}
 * @example
 * PBKDF2-HMAC: RFC 2898 key derivation function.
 * ```ts
 * import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const key = await pbkdf2Async(sha256, 'password', 'salt', { dkLen: 32, c: 500_000 });
 * ```
 * @example
 * Tune the async PBKDF2 scheduler for short UI tasks.
 * ```ts
 * import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const key = await pbkdf2Async(sha256, 'password', 'salt', {
 *   dkLen: 32,
 *   c: 32,
 *   asyncTick: 1,
 * });
 * ```
 */
async function pbkdf2Async(hash, password, salt, opts) {
    const { c, dkLen, asyncTick, DK, outputLen, eng } = pbkdf2Init(hash, password, salt, opts);
    // Reuse normal state destruction, then wipe the incomplete output if a host yield aborts.
    const abort = () => {
        eng.output(DK);
        clean(DK);
    };
    // DK = T1 + T2 + ⋯ + Tdklen/hlen
    for (let ti = 1, pos = 0; pos < dkLen; ti++, pos += outputLen) {
        // Ti = F(Password, Salt, c, i)
        // The last Ti view can be shorter than hLen, which applies
        // RFC 8018 §5.2 step 4's T_l<0..r-1> truncation without extra copies.
        const Ti = DK.subarray(pos, pos + outputLen);
        // F(Password, Salt, c, i) = U1 ^ U2 ^ ⋯ ^ Uc
        // U1 = PRF(Password, Salt + INT_32_BE(i))
        eng.u1(ti, Ti);
        await asyncLoop(c - 1, asyncTick, () => {
            // Uc = PRF(Password, Uc−1)
            eng.rounds(2, Ti); // c=2 runs exactly one PRF iteration per callback.
        }, abort);
    }
    return eng.output(DK);
}

return { pbkdf2, pbkdf2Async };
  })();
  // --- noble-hashes-2.5.1/webcrypto.js ---
  const _webcrypto = (function () {

const { abytes, ahash, anumber, checkOpts, clean, copyBytes, kdfInputToBytes } = _utils;
function _subtle() {
    const cr = typeof globalThis === 'object' ? globalThis.crypto : null;
    const sb = cr?.subtle;
    if (typeof sb === 'object' && sb != null)
        return sb;
    throw new Error('crypto.subtle must be defined');
}
function createWebHash(name, blockLen, outputLen) {
    const hashC = async (msg) => {
        abytes(msg);
        const crypto = _subtle();
        return new Uint8Array(await crypto.digest(name, msg));
    };
    hashC.webCryptoName = name; // make sure it won't interfere with function name
    hashC.outputLen = outputLen;
    hashC.blockLen = blockLen;
    hashC.create = () => {
        // Present only so this async wrapper satisfies the shared
        // hash-wrapper shape checked by `ahashWeb()`.
        throw new Error('not implemented');
    };
    // Later WebCrypto HMAC/HKDF/PBKDF2 calls read descriptor metadata directly, so freezing prevents
    // callers from retargeting a `sha256` wrapper into a different backend digest by mutation.
    return Object.freeze(hashC);
}
function ahashWeb(hash) {
    ahash(hash);
    const name = Object.prototype.hasOwnProperty.call(hash, 'webCryptoName') && hash.webCryptoName;
    if (typeof name !== 'string')
        throw new Error('non-web hash');
    return name;
}
/** WebCrypto SHA1 (RFC 3174) legacy hash function. It was cryptographically broken. */
// export const sha1: WebHash = createHash('SHA-1', 64, 20);
/**
 * WebCrypto SHA2-256 hash function from RFC 6234.
 * @param msg - message bytes to hash
 * @returns Promise resolving to digest bytes.
 * @example
 * Hash a message with WebCrypto SHA2-256.
 * ```ts
 * await sha256(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha256 = /* @__PURE__ */ createWebHash('SHA-256', 64, 32);
/**
 * WebCrypto SHA2-384 hash function from RFC 6234.
 * @param msg - message bytes to hash
 * @returns Promise resolving to digest bytes.
 * @example
 * Hash a message with WebCrypto SHA2-384.
 * ```ts
 * await sha384(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha384 = /* @__PURE__ */ createWebHash('SHA-384', 128, 48);
/**
 * WebCrypto SHA2-512 hash function from RFC 6234.
 * @param msg - message bytes to hash
 * @returns Promise resolving to digest bytes.
 * @example
 * Hash a message with WebCrypto SHA2-512.
 * ```ts
 * await sha512(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha512 = /* @__PURE__ */ createWebHash('SHA-512', 128, 64);
/**
 * WebCrypto HMAC: RFC2104 message authentication code.
 * @param hash - function that would be used e.g. sha256. Webcrypto version.
 * @param key - authentication key bytes
 * @param message - message bytes to authenticate
 * @returns Promise resolving to authentication tag bytes.
 * `.create()` exists only to mirror the synchronous API surface
 * and always throws `not implemented`.
 * @example
 * Compute an RFC 2104 HMAC with WebCrypto.
 * ```ts
 * import { hmac, sha256 } from '@noble/hashes/webcrypto.js';
 * const key = new Uint8Array([1, 2, 3]);
 * const message = new Uint8Array([4, 5, 6]);
 * const mac = await hmac(sha256, key, message);
 * ```
 */
const hmac = /* @__PURE__ */ (() => {
    const hmac_ = async (hash, key, message) => {
        const crypto = _subtle();
        abytes(key, undefined, 'key');
        abytes(message, undefined, 'message');
        const hashName = ahashWeb(hash);
        // importKey() snapshots key synchronously, but message is not passed to sign() until after
        // importKey() resolves. Keep the wrapper's inputs stable across that await.
        const _message = copyBytes(message);
        try {
            // WebCrypto keys can't be zeroized.
            // Explicit length: some runtimes read `length` from an inherited Object.prototype
            // property even when it is an own `undefined`. Empty keys are rejected either way.
            // prettier-ignore
            const wkey = await crypto.importKey('raw', key, { name: 'HMAC', hash: hashName, length: key.length * 8 }, false, ['sign']);
            return new Uint8Array(await crypto.sign('HMAC', wkey, _message));
        }
        finally {
            clean(_message);
        }
    };
    hmac_.create = (_hash, _key) => {
        throw new Error('not implemented');
    };
    return hmac_;
})();
/**
 * WebCrypto HKDF (RFC 5869): derive keys from an initial input.
 * Combines hkdf_extract + hkdf_expand in one step
 * @param hash - hash function that would be used (e.g. sha256). Webcrypto version.
 * @param ikm - input keying material, the initial key
 * @param salt - optional salt value (a non-secret random value)
 * @param info - optional context and application specific information bytes
 * @param length - length of output keying material in bytes.
 *   RFC 5869 §2.3 allows `0..255*HashLen`, so `0` requests an empty OKM.
 * @returns Promise resolving to derived key bytes.
 * The RFC `L <= 255 * HashLen` bound is enforced before calling WebCrypto.
 * @throws If the current runtime does not provide `crypto.subtle`. {@link Error}
 * @example
 * WebCrypto HKDF (RFC 5869): derive keys from an initial input.
 * ```ts
 * import { hkdf, sha256 } from '@noble/hashes/webcrypto.js';
 * import { randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
 * const inputKey = randomBytes(32);
 * const salt = randomBytes(32);
 * const info = utf8ToBytes('application-key');
 * const okm = await hkdf(sha256, inputKey, salt, info, 32);
 * ```
 */
async function hkdf(hash, ikm, salt, info, length) {
    const crypto = _subtle();
    const hashName = ahashWeb(hash);
    const hashOutputLen = hash.outputLen;
    abytes(ikm, undefined, 'ikm');
    anumber(length, 'length');
    if (length > 255 * hashOutputLen)
        throw new Error('Length must be <= 255*HashLen');
    if (salt !== undefined)
        abytes(salt, undefined, 'salt');
    if (info !== undefined)
        abytes(info, undefined, 'info');
    // salt and info reach deriveBits() only after importKey() resolves, so snapshot them now.
    const _salt = salt === undefined ? new Uint8Array(0) : copyBytes(salt);
    const _info = info === undefined ? new Uint8Array(0) : copyBytes(info);
    try {
        const wkey = await crypto.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
        const opts = { name: 'HKDF', hash: hashName, salt: _salt, info: _info };
        const out = new Uint8Array(await crypto.deriveBits(opts, wkey, 8 * length));
        if (out.length !== length) {
            clean(out);
            throw new Error('WebCrypto returned an invalid derived key length');
        }
        return out;
    }
    finally {
        clean(_salt, _info);
    }
}
/**
 * WebCrypto PBKDF2-HMAC: RFC 8018 key derivation function.
 * @param hash - hash function that would be used e.g. sha256. Webcrypto version.
 * @param password - password from which a derived key is generated; string
 *   inputs are normalized through `kdfInputToBytes()`, i.e. UTF-8
 * @param salt - cryptographic salt; string inputs are normalized through
 *   `kdfInputToBytes()`, i.e. UTF-8
 * @param opts - PBKDF2 work factor and output settings. `dkLen`, if provided,
 *   must be `>= 1` per RFC 8018 §5.2. See {@link Pbkdf2Opt}.
 * @returns Promise resolving to derived key bytes.
 * Positive-iteration enforcement is currently delegated to backend
 * `deriveBits()` rejection (for example `c = 0`), not a dedicated
 * library-side guard. Values above the signed 32-bit backend range are rejected locally.
 * @throws If the current runtime does not provide `crypto.subtle`. {@link Error}
 * @example
 * WebCrypto PBKDF2-HMAC: RFC 2898 key derivation function.
 * ```ts
 * import { pbkdf2, sha256 } from '@noble/hashes/webcrypto.js';
 * const key = await pbkdf2(sha256, 'password', 'salt', { dkLen: 32, c: Math.pow(2, 18) });
 * ```
 */
async function pbkdf2(hash, password, salt, opts) {
    const crypto = _subtle();
    const hashName = ahashWeb(hash);
    const _opts = checkOpts({ dkLen: 32 }, opts, 'opts', ['c']);
    const { c, dkLen } = _opts;
    anumber(c, 'c');
    anumber(dkLen, 'dkLen');
    // Node's native WebCrypto PBKDF2 binding accepts only a signed 32-bit iteration count and aborts
    // the process on larger values instead of returning a rejected promise.
    if (c > 0x7fffffff)
        throw new Error('"c" exceeds WebCrypto backend limit');
    // RFC 8018 §5.2 defines dkLen as a positive integer.
    if (dkLen < 1)
        throw new RangeError('"dkLen" must be >= 1');
    // SubtleCrypto.deriveBits() accepts an unsigned-long bit count. Byte lengths at or above
    // 2^29 would wrap after multiplication by eight instead of requesting the intended length.
    if (dkLen >= 2 ** 29)
        throw new RangeError('derived key too long');
    const _password = kdfInputToBytes(password, 'password');
    try {
        const saltBytes = kdfInputToBytes(salt, 'salt');
        // String conversion already returns an owned array. Caller-owned byte salts need a snapshot
        // because deriveBits() does not receive them until after importKey() resolves.
        const _salt = typeof salt === 'string' ? saltBytes : copyBytes(saltBytes);
        try {
            const key = await crypto.importKey('raw', _password, 'PBKDF2', false, [
                'deriveBits',
            ]);
            const deriveOpts = { name: 'PBKDF2', salt: _salt, iterations: c, hash: hashName };
            const out = new Uint8Array(await crypto.deriveBits(deriveOpts, key, 8 * dkLen));
            if (out.length !== dkLen) {
                clean(out);
                throw new Error('WebCrypto returned an invalid derived key length');
            }
            return out;
        }
        finally {
            clean(_salt);
        }
    }
    finally {
        if (typeof password === 'string')
            clean(_password);
    }
}

return { sha256, sha384, sha512, hmac, hkdf, pbkdf2 };
  })();
  // --- noble-hashes-2.5.1/legacy.js ---
  const _legacy = (function () {
/**

SHA1 (RFC 3174), MD5 (RFC 1321), and RIPEMD160 legacy, weak hash functions.
RFC 2286 only covers HMAC-RIPEMD160 wrapper material and test vectors,
not the base RIPEMD-160 compression spec.
Don't use them in a new protocol. What "weak" means:

- Collisions can be made with 2^18 effort in MD5, 2^60 in SHA1, 2^80 in RIPEMD160.
- No practical pre-image attacks (only theoretical, 2^123.4)
- HMAC seems kinda ok: https://www.rfc-editor.org/rfc/rfc6151
 * @module
 */
const { HashMD } = _md;
const { _createHasher, _wrapShortHash } = _utils;
/** Initial SHA-1 state from RFC 3174 §6.1. */
const SHA1_IV = /* @__PURE__ */ Uint32Array.from([
    0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0,
]);
// Reusable 16-word rolling SHA-1 message schedule buffer. Off-heap Int32Array avoids both JSC
// uint32 bit-31 deopts and V8 <=64 B on-heap TypedArray base+external pointer loads.
const SHA1_W = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(64));
/** Internal SHA1 legacy hash class. */
class _SHA1 extends HashMD {
    A = SHA1_IV[0] | 0;
    B = SHA1_IV[1] | 0;
    C = SHA1_IV[2] | 0;
    D = SHA1_IV[3] | 0;
    E = SHA1_IV[4] | 0;
    constructor() {
        super(64, 20, 8, false);
    }
    get() {
        const { A, B, C, D, E } = this;
        return [A, B, C, D, E];
    }
    set(A, B, C, D, E) {
        this.A = A | 0;
        this.B = B | 0;
        this.C = C | 0;
        this.D = D | 0;
        this.E = E | 0;
    }
    _cloneInto(to) {
        (to ||= new this.constructor()).set(...this.get());
        return this._cloneIntoMeta(to);
    }
    // BEGIN generated SHA-1 compression
    // Generated by test/misc/unrolled-legacy.js from RFC 3174. Do not edit by hand.
    // prettier-ignore
    process(view, offset) {
        for (let i = 0; i < 16; i++, offset += 4)
            SHA1_W[i] = view.getInt32(offset, false);
        let { A, B, C, D, E } = this;
        let x, W;
        for (let i = 0; i < 15; i += 5) {
            E = (((((((E + 0x5a827999) | 0) + SHA1_W[i]) | 0) + (D ^ (B & (C ^ D)))) | 0) + ((A << 5) | (A >>> 27))) | 0;
            B = (B << 30) | (B >>> 2);
            D = (((((((D + 0x5a827999) | 0) + SHA1_W[i + 1]) | 0) + (C ^ (A & (B ^ C)))) | 0) + ((E << 5) | (E >>> 27))) | 0;
            A = (A << 30) | (A >>> 2);
            C = (((((((C + 0x5a827999) | 0) + SHA1_W[i + 2]) | 0) + (B ^ (E & (A ^ B)))) | 0) + ((D << 5) | (D >>> 27))) | 0;
            E = (E << 30) | (E >>> 2);
            B = (((((((B + 0x5a827999) | 0) + SHA1_W[i + 3]) | 0) + (A ^ (D & (E ^ A)))) | 0) + ((C << 5) | (C >>> 27))) | 0;
            D = (D << 30) | (D >>> 2);
            A = (((((((A + 0x5a827999) | 0) + SHA1_W[i + 4]) | 0) + (E ^ (C & (D ^ E)))) | 0) + ((B << 5) | (B >>> 27))) | 0;
            C = (C << 30) | (C >>> 2);
        }
        E = (((((((E + 0x5a827999) | 0) + SHA1_W[15]) | 0) + (D ^ (B & (C ^ D)))) | 0) + ((A << 5) | (A >>> 27))) | 0;
        B = (B << 30) | (B >>> 2);
        x = SHA1_W[13] ^ SHA1_W[8] ^ SHA1_W[2] ^ SHA1_W[0];
        W = SHA1_W[0] = (x << 1) | (x >>> 31);
        D = (((((((D + 0x5a827999) | 0) + W) | 0) + (C ^ (A & (B ^ C)))) | 0) + ((E << 5) | (E >>> 27))) | 0;
        A = (A << 30) | (A >>> 2);
        x = SHA1_W[14] ^ SHA1_W[9] ^ SHA1_W[3] ^ SHA1_W[1];
        W = SHA1_W[1] = (x << 1) | (x >>> 31);
        C = (((((((C + 0x5a827999) | 0) + W) | 0) + (B ^ (E & (A ^ B)))) | 0) + ((D << 5) | (D >>> 27))) | 0;
        E = (E << 30) | (E >>> 2);
        x = SHA1_W[15] ^ SHA1_W[10] ^ SHA1_W[4] ^ SHA1_W[2];
        W = SHA1_W[2] = (x << 1) | (x >>> 31);
        B = (((((((B + 0x5a827999) | 0) + W) | 0) + (A ^ (D & (E ^ A)))) | 0) + ((C << 5) | (C >>> 27))) | 0;
        D = (D << 30) | (D >>> 2);
        x = SHA1_W[0] ^ SHA1_W[11] ^ SHA1_W[5] ^ SHA1_W[3];
        W = SHA1_W[3] = (x << 1) | (x >>> 31);
        A = (((((((A + 0x5a827999) | 0) + W) | 0) + (E ^ (C & (D ^ E)))) | 0) + ((B << 5) | (B >>> 27))) | 0;
        C = (C << 30) | (C >>> 2);
        for (let i = 20; i < 40; i += 5) {
            x = SHA1_W[(i + 13) & 15] ^ SHA1_W[(i + 8) & 15] ^ SHA1_W[(i + 2) & 15] ^ SHA1_W[(i) & 15];
            W = SHA1_W[(i) & 15] = (x << 1) | (x >>> 31);
            E = (((((((E + 0x6ed9eba1) | 0) + W) | 0) + (B ^ (C ^ D))) | 0) + ((A << 5) | (A >>> 27))) | 0;
            B = (B << 30) | (B >>> 2);
            x = SHA1_W[(i + 14) & 15] ^ SHA1_W[(i + 9) & 15] ^ SHA1_W[(i + 3) & 15] ^ SHA1_W[(i + 1) & 15];
            W = SHA1_W[(i + 1) & 15] = (x << 1) | (x >>> 31);
            D = (((((((D + 0x6ed9eba1) | 0) + W) | 0) + (A ^ (B ^ C))) | 0) + ((E << 5) | (E >>> 27))) | 0;
            A = (A << 30) | (A >>> 2);
            x = SHA1_W[(i + 15) & 15] ^ SHA1_W[(i + 10) & 15] ^ SHA1_W[(i + 4) & 15] ^ SHA1_W[(i + 2) & 15];
            W = SHA1_W[(i + 2) & 15] = (x << 1) | (x >>> 31);
            C = (((((((C + 0x6ed9eba1) | 0) + W) | 0) + (E ^ (A ^ B))) | 0) + ((D << 5) | (D >>> 27))) | 0;
            E = (E << 30) | (E >>> 2);
            x = SHA1_W[(i) & 15] ^ SHA1_W[(i + 11) & 15] ^ SHA1_W[(i + 5) & 15] ^ SHA1_W[(i + 3) & 15];
            W = SHA1_W[(i + 3) & 15] = (x << 1) | (x >>> 31);
            B = (((((((B + 0x6ed9eba1) | 0) + W) | 0) + (D ^ (E ^ A))) | 0) + ((C << 5) | (C >>> 27))) | 0;
            D = (D << 30) | (D >>> 2);
            x = SHA1_W[(i + 1) & 15] ^ SHA1_W[(i + 12) & 15] ^ SHA1_W[(i + 6) & 15] ^ SHA1_W[(i + 4) & 15];
            W = SHA1_W[(i + 4) & 15] = (x << 1) | (x >>> 31);
            A = (((((((A + 0x6ed9eba1) | 0) + W) | 0) + (C ^ (D ^ E))) | 0) + ((B << 5) | (B >>> 27))) | 0;
            C = (C << 30) | (C >>> 2);
        }
        for (let i = 40; i < 60; i += 5) {
            x = SHA1_W[(i + 13) & 15] ^ SHA1_W[(i + 8) & 15] ^ SHA1_W[(i + 2) & 15] ^ SHA1_W[(i) & 15];
            W = SHA1_W[(i) & 15] = (x << 1) | (x >>> 31);
            E = (((((((E + (0x8f1bbcdc | 0)) | 0) + W) | 0) + ((B & C) | (D & (B | C)))) | 0) + ((A << 5) | (A >>> 27))) | 0;
            B = (B << 30) | (B >>> 2);
            x = SHA1_W[(i + 14) & 15] ^ SHA1_W[(i + 9) & 15] ^ SHA1_W[(i + 3) & 15] ^ SHA1_W[(i + 1) & 15];
            W = SHA1_W[(i + 1) & 15] = (x << 1) | (x >>> 31);
            D = (((((((D + (0x8f1bbcdc | 0)) | 0) + W) | 0) + ((A & B) | (C & (A | B)))) | 0) + ((E << 5) | (E >>> 27))) | 0;
            A = (A << 30) | (A >>> 2);
            x = SHA1_W[(i + 15) & 15] ^ SHA1_W[(i + 10) & 15] ^ SHA1_W[(i + 4) & 15] ^ SHA1_W[(i + 2) & 15];
            W = SHA1_W[(i + 2) & 15] = (x << 1) | (x >>> 31);
            C = (((((((C + (0x8f1bbcdc | 0)) | 0) + W) | 0) + ((E & A) | (B & (E | A)))) | 0) + ((D << 5) | (D >>> 27))) | 0;
            E = (E << 30) | (E >>> 2);
            x = SHA1_W[(i) & 15] ^ SHA1_W[(i + 11) & 15] ^ SHA1_W[(i + 5) & 15] ^ SHA1_W[(i + 3) & 15];
            W = SHA1_W[(i + 3) & 15] = (x << 1) | (x >>> 31);
            B = (((((((B + (0x8f1bbcdc | 0)) | 0) + W) | 0) + ((D & E) | (A & (D | E)))) | 0) + ((C << 5) | (C >>> 27))) | 0;
            D = (D << 30) | (D >>> 2);
            x = SHA1_W[(i + 1) & 15] ^ SHA1_W[(i + 12) & 15] ^ SHA1_W[(i + 6) & 15] ^ SHA1_W[(i + 4) & 15];
            W = SHA1_W[(i + 4) & 15] = (x << 1) | (x >>> 31);
            A = (((((((A + (0x8f1bbcdc | 0)) | 0) + W) | 0) + ((C & D) | (E & (C | D)))) | 0) + ((B << 5) | (B >>> 27))) | 0;
            C = (C << 30) | (C >>> 2);
        }
        for (let i = 60; i < 80; i += 5) {
            x = SHA1_W[(i + 13) & 15] ^ SHA1_W[(i + 8) & 15] ^ SHA1_W[(i + 2) & 15] ^ SHA1_W[(i) & 15];
            W = SHA1_W[(i) & 15] = (x << 1) | (x >>> 31);
            E = (((((((E + (0xca62c1d6 | 0)) | 0) + W) | 0) + (B ^ (C ^ D))) | 0) + ((A << 5) | (A >>> 27))) | 0;
            B = (B << 30) | (B >>> 2);
            x = SHA1_W[(i + 14) & 15] ^ SHA1_W[(i + 9) & 15] ^ SHA1_W[(i + 3) & 15] ^ SHA1_W[(i + 1) & 15];
            W = SHA1_W[(i + 1) & 15] = (x << 1) | (x >>> 31);
            D = (((((((D + (0xca62c1d6 | 0)) | 0) + W) | 0) + (A ^ (B ^ C))) | 0) + ((E << 5) | (E >>> 27))) | 0;
            A = (A << 30) | (A >>> 2);
            x = SHA1_W[(i + 15) & 15] ^ SHA1_W[(i + 10) & 15] ^ SHA1_W[(i + 4) & 15] ^ SHA1_W[(i + 2) & 15];
            W = SHA1_W[(i + 2) & 15] = (x << 1) | (x >>> 31);
            C = (((((((C + (0xca62c1d6 | 0)) | 0) + W) | 0) + (E ^ (A ^ B))) | 0) + ((D << 5) | (D >>> 27))) | 0;
            E = (E << 30) | (E >>> 2);
            x = SHA1_W[(i) & 15] ^ SHA1_W[(i + 11) & 15] ^ SHA1_W[(i + 5) & 15] ^ SHA1_W[(i + 3) & 15];
            W = SHA1_W[(i + 3) & 15] = (x << 1) | (x >>> 31);
            B = (((((((B + (0xca62c1d6 | 0)) | 0) + W) | 0) + (D ^ (E ^ A))) | 0) + ((C << 5) | (C >>> 27))) | 0;
            D = (D << 30) | (D >>> 2);
            x = SHA1_W[(i + 1) & 15] ^ SHA1_W[(i + 12) & 15] ^ SHA1_W[(i + 6) & 15] ^ SHA1_W[(i + 4) & 15];
            W = SHA1_W[(i + 4) & 15] = (x << 1) | (x >>> 31);
            A = (((((((A + (0xca62c1d6 | 0)) | 0) + W) | 0) + (C ^ (D ^ E))) | 0) + ((B << 5) | (B >>> 27))) | 0;
            C = (C << 30) | (C >>> 2);
        }
        this.set((A + this.A) | 0, (B + this.B) | 0, (C + this.C) | 0, (D + this.D) | 0, (E + this.E) | 0);
    }
    // END generated SHA-1 compression
    roundClean() {
        for (let i = 0; i < 16; i++)
            SHA1_W[i] = 0;
    }
    destroy() {
        // HashMD callers route post-destroy usability through `destroyed`; zeroizing alone still leaves
        // update()/digest() callable on reused instances.
        this.destroyed = true;
        this.set(0, 0, 0, 0, 0);
        this.buffer.fill(0);
    }
}
/**
 * SHA1 (RFC 3174) legacy hash function. It was cryptographically broken.
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with SHA1.
 * ```ts
 * sha1(new Uint8Array([97, 98, 99]));
 * ```
 */
const sha1 = /* @__PURE__ */ _createHasher(() => new _SHA1());
/** RFC 1321 Appendix A round constants, stored as signed 32-bit words. */
// prettier-ignore
const K = /* @__PURE__ */ new Int32Array([
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);
// BEGIN generated MD5 steps
// Generated by test/misc/unrolled-legacy.js from RFC 1321. Do not edit by hand.
// One RFC 1321 step per round function: a = b + rotl(a + f(b, c, d) + T[i] + X[k], s).
// Binary `| 0` additions keep JSC in int32 and compute `a + x` off the critical path from `b`.
// prettier-ignore
const md5F = (a, b, c, d, x, s) => {
    const F = (((a + x) | 0) + (d ^ (b & (c ^ d)))) | 0;
    return (b + ((F << s) | (F >>> (32 - s)))) | 0;
};
const md5G = (a, b, c, d, x, s) => {
    const F = (((a + x) | 0) + ((b & d) ^ (c & ~d))) | 0;
    return (b + ((F << s) | (F >>> (32 - s)))) | 0;
};
const md5H = (a, b, c, d, x, s) => {
    const F = (((a + x) | 0) + (b ^ (c ^ d))) | 0;
    return (b + ((F << s) | (F >>> (32 - s)))) | 0;
};
const md5I = (a, b, c, d, x, s) => {
    const F = (((a + x) | 0) + (c ^ (b | ~d))) | 0;
    return (b + ((F << s) | (F >>> (32 - s)))) | 0;
};
// END generated MD5 steps
/** MD5 initial state from RFC 1321, stored as 4 u32 words. */
const MD5_IV = /* @__PURE__ */ SHA1_IV.slice(0, 4);
// Reusable 16-word MD5 message block buffer. Off-heap Int32Array avoids both JSC uint32 bit-31
// deopts and V8 <=64 B on-heap TypedArray base+external pointer loads.
const MD5_W = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(64));
/** Internal MD5 legacy hash class. */
class _MD5 extends HashMD {
    A = MD5_IV[0] | 0;
    B = MD5_IV[1] | 0;
    C = MD5_IV[2] | 0;
    D = MD5_IV[3] | 0;
    constructor() {
        super(64, 16, 8, true);
    }
    get() {
        const { A, B, C, D } = this;
        return [A, B, C, D];
    }
    set(A, B, C, D) {
        this.A = A | 0;
        this.B = B | 0;
        this.C = C | 0;
        this.D = D | 0;
    }
    _cloneInto(to) {
        (to ||= new this.constructor()).set(...this.get());
        return this._cloneIntoMeta(to);
    }
    // BEGIN generated MD5 compression
    // Generated by test/misc/unrolled-legacy.js from RFC 1321. Do not edit by hand.
    // prettier-ignore
    process(view, offset) {
        for (let i = 0; i < 16; i++, offset += 4)
            MD5_W[i] = view.getInt32(offset, true);
        let { A, B, C, D } = this;
        for (let i = 0; i < 16; i += 4) {
            A = md5F(A, B, C, D, (K[i] + MD5_W[i]) | 0, 7);
            D = md5F(D, A, B, C, (K[i + 1] + MD5_W[i + 1]) | 0, 12);
            C = md5F(C, D, A, B, (K[i + 2] + MD5_W[i + 2]) | 0, 17);
            B = md5F(B, C, D, A, (K[i + 3] + MD5_W[i + 3]) | 0, 22);
        }
        for (let i = 16; i < 32; i += 4) {
            A = md5G(A, B, C, D, (K[i] + MD5_W[(5 * (i) + 1) & 15]) | 0, 5);
            D = md5G(D, A, B, C, (K[i + 1] + MD5_W[(5 * (i + 1) + 1) & 15]) | 0, 9);
            C = md5G(C, D, A, B, (K[i + 2] + MD5_W[(5 * (i + 2) + 1) & 15]) | 0, 14);
            B = md5G(B, C, D, A, (K[i + 3] + MD5_W[(5 * (i + 3) + 1) & 15]) | 0, 20);
        }
        for (let i = 32; i < 48; i += 4) {
            A = md5H(A, B, C, D, (K[i] + MD5_W[(3 * (i) + 5) & 15]) | 0, 4);
            D = md5H(D, A, B, C, (K[i + 1] + MD5_W[(3 * (i + 1) + 5) & 15]) | 0, 11);
            C = md5H(C, D, A, B, (K[i + 2] + MD5_W[(3 * (i + 2) + 5) & 15]) | 0, 16);
            B = md5H(B, C, D, A, (K[i + 3] + MD5_W[(3 * (i + 3) + 5) & 15]) | 0, 23);
        }
        for (let i = 48; i < 64; i += 4) {
            A = md5I(A, B, C, D, (K[i] + MD5_W[(7 * (i)) & 15]) | 0, 6);
            D = md5I(D, A, B, C, (K[i + 1] + MD5_W[(7 * (i + 1)) & 15]) | 0, 10);
            C = md5I(C, D, A, B, (K[i + 2] + MD5_W[(7 * (i + 2)) & 15]) | 0, 15);
            B = md5I(B, C, D, A, (K[i + 3] + MD5_W[(7 * (i + 3)) & 15]) | 0, 21);
        }
        this.set((A + this.A) | 0, (B + this.B) | 0, (C + this.C) | 0, (D + this.D) | 0);
    }
    // END generated MD5 compression
    roundClean() {
        for (let i = 0; i < 16; i++)
            MD5_W[i] = 0;
    }
    destroy() {
        // HashMD callers route post-destroy usability through `destroyed`; zeroizing alone still leaves
        // update()/digest() callable on reused instances.
        this.destroyed = true;
        this.set(0, 0, 0, 0);
        this.buffer.fill(0);
    }
}
/**
 * MD5 (RFC 1321) legacy hash function. It was cryptographically broken.
 * MD5 architecture is similar to SHA1, with some differences:
 * - Reduced output length: 16 bytes (128 bit) instead of 20
 * - 64 rounds, instead of 80
 * - Little-endian: could be faster, but will require more code
 * - Non-linear index selection: huge speed-up for unroll
 * - Per round constants: more memory accesses, additional speed-up for unroll
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with MD5.
 * ```ts
 * md5(new Uint8Array([97, 98, 99]));
 * ```
 */
const md5 = /* @__PURE__ */ _createHasher(() => new _MD5());
// RIPEMD-160
// Reusable 16-word RIPEMD-160 message block buffer. Off-heap Int32Array avoids both JSC uint32
// bit-31 deopts and V8 <=64 B on-heap TypedArray base+external pointer loads.
const BUF_160 = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(64));
// Short ordinary one-shot calls use disjoint scratch (two padded blocks plus chaining state) so
// reentry through the exported stateful class cannot overwrite either live schedule. Exotic
// inputs stay on the stateful path.
const RIPEMD160_W1 = /* @__PURE__ */ new Int32Array(32);
const RIPEMD160_S1 = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(20));
// Initial RIPEMD-160 chaining value h0..h4.
const RIPEMD160_IV = /* @__PURE__ */ Int32Array.from([
    0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0,
]);
function setLittle32(out, pos, word) {
    out[pos] = word;
    out[pos + 1] = word >>> 8;
    out[pos + 2] = word >>> 16;
    out[pos + 3] = word >>> 24;
}
// BEGIN generated RIPEMD-160 compression
// Generated by test/misc/unrolled-legacy.js from the RIPEMD-160 specification. Do not edit by hand.
// Shared by the class and the one-shot path. Left and right lanes are interleaved 1:1 with
// constant shifts, constant W indices, binary `| 0` additions, and uniform SSA-rotated locals.
// prettier-ignore
function ripemd160Compress(S, W) {
    let al = S[0], ar = al, bl = S[1], br = bl, cl = S[2], cr = cl, dl = S[3], dr = dl, el = S[4], er = el, x, t;
    x = (((al + W[0]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[5]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[1]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[14]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[2]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[7]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[3]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[0]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[4]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[9]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[5]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[2]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[6]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[11]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[7]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[4]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[8]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[13]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[9]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[6]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[10]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[15]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[11]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[8]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[12]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[1]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[13]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[10]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[14]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[3]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((al + W[15]) | 0) + (bl ^ (cl ^ dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x50a28be6) | 0) + W[12]) | 0) + (br ^ (cr | ~dr))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[7]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[6]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[4]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[11]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[13]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[3]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[1]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[7]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[10]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[0]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[6]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[13]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[15]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[5]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[3]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[10]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[12]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[14]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[0]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[15]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[9]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[8]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[5]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[12]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[2]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[4]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[14]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[9]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[11]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[1]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x5a827999) | 0) + W[8]) | 0) + (dl ^ (bl & (cl ^ dl)))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x5c4dd124) | 0) + W[2]) | 0) + ((br & dr) | (cr & ~dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[3]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[15]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[10]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[5]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[14]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[1]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[4]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[3]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[9]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[7]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[15]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[14]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[8]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[6]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[1]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[9]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[2]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[11]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[7]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[8]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[0]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[12]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[6]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[2]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[13]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[10]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[11]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[0]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[5]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 7) | (x >>> 25)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[4]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 7) | (x >>> 25)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + 0x6ed9eba1) | 0) + W[12]) | 0) + ((bl | ~cl) ^ dl)) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x6d703ef3) | 0) + W[13]) | 0) + ((br | ~cr) ^ dr)) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[1]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[8]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[9]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[6]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[11]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[4]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[10]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[1]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[0]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[3]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[8]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[11]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[12]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[15]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[4]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[0]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[13]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[5]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[3]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[12]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[7]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[2]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[15]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[13]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[14]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[9]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[5]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[7]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[6]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[10]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0x8f1bbcdc | 0)) | 0) + W[2]) | 0) + ((bl & dl) | (cl & ~dl))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((((ar + 0x7a6d76e9) | 0) + W[14]) | 0) + (dr ^ (br & (cr ^ dr)))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[4]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 9) | (x >>> 23)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[12]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[0]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 15) | (x >>> 17)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[15]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[5]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[10]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[9]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[4]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 9) | (x >>> 23)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[7]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[1]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 12) | (x >>> 20)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[12]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[5]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[2]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[8]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 14) | (x >>> 18)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[10]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[7]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[14]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[6]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 8) | (x >>> 24)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[1]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 12) | (x >>> 20)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[2]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[3]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 13) | (x >>> 19)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[13]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 6) | (x >>> 26)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[8]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 14) | (x >>> 18)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[14]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 5) | (x >>> 27)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[11]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 11) | (x >>> 21)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[0]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 15) | (x >>> 17)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[6]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 8) | (x >>> 24)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[3]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 13) | (x >>> 19)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[15]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 5) | (x >>> 27)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[9]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    x = (((((al + (0xa953fd4e | 0)) | 0) + W[13]) | 0) + (bl ^ (cl | ~dl))) | 0;
    t = (((x << 6) | (x >>> 26)) + el) | 0;
    al = el;
    el = dl;
    dl = (cl << 10) | (cl >>> 22);
    cl = bl;
    bl = t;
    x = (((ar + W[11]) | 0) + (br ^ (cr ^ dr))) | 0;
    t = (((x << 11) | (x >>> 21)) + er) | 0;
    ar = er;
    er = dr;
    dr = (cr << 10) | (cr >>> 22);
    cr = br;
    br = t;
    t = (((S[1] + cl) | 0) + dr) | 0;
    S[1] = (((S[2] + dl) | 0) + er) | 0;
    S[2] = (((S[3] + el) | 0) + ar) | 0;
    S[3] = (((S[4] + al) | 0) + br) | 0;
    S[4] = (((S[0] + bl) | 0) + cr) | 0;
    S[0] = t;
}
// END generated RIPEMD-160 compression
// One or two padded blocks (at most 119 bytes) through the same compressor as the class.
// `W` starts zeroed (guaranteed by module init and the caller's `finally` wipe).
// prettier-ignore
function ripemd160OneShotCore(input, len, W, S) {
    let pos = 0;
    for (; pos + 4 <= len; pos += 4)
        W[pos >>> 2] = input[pos] | (input[pos + 1] << 8) | (input[pos + 2] << 16) | (input[pos + 3] << 24);
    let word = 0, shift = 0;
    for (; pos < len; pos++, shift += 8)
        word |= input[pos] << shift;
    W[pos >>> 2] = word | (0x80 << shift);
    const two = len > 55;
    W[two ? 30 : 14] = len * 8;
    S.set(RIPEMD160_IV);
    ripemd160Compress(S, W);
    if (two) {
        for (let i = 0; i < 16; i++)
            W[i] = W[i + 16];
        ripemd160Compress(S, W);
    }
    const out = new Uint8Array(20);
    for (let i = 0; i < 5; i++)
        setLittle32(out, 4 * i, S[i]);
    return out;
}
function ripemd160HashOneShot(input, len) {
    try {
        return ripemd160OneShotCore(input, len, RIPEMD160_W1, RIPEMD160_S1);
    }
    finally {
        // Avoid a dynamically dispatched fill() while scratch is leased: indexed writes on this
        // private typed array cannot invoke user code or reenter hashing.
        const used = len > 55 ? 32 : 16;
        for (let i = 0; i < used; i++)
            RIPEMD160_W1[i] = 0;
        for (let i = 0; i < 5; i++)
            RIPEMD160_S1[i] = 0;
    }
}
/**
 * Internal RIPEMD-160 legacy hash class.
 * RFC 2286 only adds HMAC-RIPEMD160 material, not the core hash specification.
 */
class _RIPEMD160 extends HashMD {
    S = RIPEMD160_IV.slice();
    constructor() {
        super(64, 20, 8, true);
    }
    get() {
        // Live view, not a copy: `digestInto()` only reads `outputLen / 4` words from it, and a copy
        // would leave an unwipeable duplicate of the state behind.
        return this.S;
    }
    _cloneInto(to) {
        (to ||= new this.constructor()).S.set(this.S);
        return this._cloneIntoMeta(to);
    }
    process(view, offset) {
        for (let i = 0; i < 16; i++, offset += 4)
            BUF_160[i] = view.getInt32(offset, true);
        ripemd160Compress(this.S, BUF_160);
    }
    roundClean() {
        for (let i = 0; i < 16; i++)
            BUF_160[i] = 0;
    }
    destroy() {
        this.destroyed = true;
        this.buffer.fill(0);
        for (let i = 0; i < 5; i++)
            this.S[i] = 0;
    }
}
const ripemd160Stateful = /* @__PURE__ */ _createHasher(() => new _RIPEMD160());
function ripemd160Wrap(stateful) {
    // Two-block padding ends at 119 bytes; longer inputs stream through the class, which uses the
    // same fixed-group compressor.
    return _wrapShortHash(stateful, 119, ripemd160HashOneShot);
}
/**
 * RIPEMD-160 - a legacy hash function from 1990s.
 * RFC 2286 only covers HMAC-RIPEMD160 test material; the links below point
 * at the base RIPEMD-160 references.
 * * {@link https://homes.esat.kuleuven.be/~bosselae/ripemd160.html}
 * * {@link https://homes.esat.kuleuven.be/~bosselae/ripemd160/pdf/AB-9601/AB-9601.pdf}
 * @param msg - message bytes to hash
 * @param opts - Reserved hash options.
 * @returns Digest bytes.
 * @example
 * Hash a message with RIPEMD-160.
 * ```ts
 * ripemd160(new Uint8Array([97, 98, 99]));
 * ```
 */
const ripemd160 = /* @__PURE__ */ ripemd160Wrap(ripemd160Stateful);

return { _SHA1, sha1, _MD5, md5, _RIPEMD160, ripemd160 };
  })();
  // --- noble-secp256k1-3.3.0/index.js ---
  const _secp = (function () {
/*! noble-secp256k1 - MIT License (c) 2019 Paul Miller (paulmillr.com) */
/**
 * 5KB JS implementation of secp256k1 ECDSA / Schnorr signatures & ECDH.
 * Compliant with RFC6979 & BIP340.
 * @module
 */
/**
 * Curve params from SEC 2 v2 §2.4.1.
 * secp256k1 is a short Weierstrass / Koblitz curve with equation
 * `y² == x³ + ax + b`.
 * * P = `2n**256n - 2n**32n - 977n` // field over which calculations are done
 * * N = `2n**256n - 0x14551231950b75fc4402da1732fc9bebfn` // group order, amount of curve points
 * * h = `1n` // cofactor
 * * a = `0n` // equation param
 * * b = `7n` // equation param
 * * Gx, Gy are coordinates of Generator / base point
 */
const freeze = Object.freeze;
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const Gx = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const Gy = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;
// Mirror noble-curves: Point.CURVE() returns shared params, but those params must stay frozen so
// callers cannot mutate them out from under the arithmetic constants captured below.
const secp256k1_CURVE = freeze({
    p: P,
    n: N,
    h: 1n,
    a: 0n,
    b: 7n,
    Gx,
    Gy,
});
// 32-byte field / scalar width, and the SHA-256 / HMAC-DRBG output width used
// by the RFC6979 paths here.
const L = 32;
// Helpers and Precomputes sections are reused between libraries
// ## Helpers
// ----------
/** Checks if something is Uint8Array. Be careful: nodejs Buffer will return true. */
const isBytes = (a) => {
    // Plain `instanceof Uint8Array` is too strict for some Buffer / proxy / cross-realm cases.
    // The fallback still requires a real ArrayBuffer view, so plain
    // JSON-deserialized `{ constructor: ... }` spoofing is rejected, and
    // `BYTES_PER_ELEMENT === 1` keeps the fallback on byte-oriented views.
    return (a instanceof Uint8Array ||
        (ArrayBuffer.isView(a) &&
            a.constructor.name === 'Uint8Array' &&
            a.BYTES_PER_ELEMENT === 1));
};
/** Asserts something is Uint8Array. */
const abytes = (value, length, title = '') => {
    // Success path first: this runs at the start of every update() / digestInto(), and the
    // common `abytes(data)` form must not pay for length handling it does not use.
    if (isBytes(value) && (length === undefined || value.length === length))
        return value;
    // Error path: recompute freely to build the exact message.
    const bytes = isBytes(value);
    const ofLen = length !== undefined ? ` of length ${length}` : '';
    const got = bytes ? `length=${value.length}` : `type=${typeof value}`;
    const message = (title ? `"${title}" ` : '') + 'expected Uint8Array' + ofLen + ', got ' + got;
    if (!bytes)
        throw new TypeError(message);
    throw new RangeError(message);
};
/** Asserts something is a real boolean; no truthiness coercion. */
const abool = (value, title) => {
    if (typeof value !== 'boolean')
        throw new TypeError(`"${title}" expected boolean, got type=${typeof value}`);
    return value;
};
// Signing can retain the message across hash callbacks / awaits, and Schnorr hashes it more than
// once. Take one owned snapshot so caller mutation cannot change the signing transcript.
// cloneBytes expects an already-validated view; snapshotBytes validates, then copies.
const cloneBytes = (value) => Uint8Array.from(value);
const snapshotBytes = (value, title, length) => cloneBytes(abytes(value, length, title));
// Callers keep values non-negative and within the requested width; padStart() won't truncate over-wide inputs.
const padh = (n, pad) => n.toString(16).padStart(pad, '0');
// hexes[0xf0] === 'f0'
const hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => padh(i, 2));
/** Convert byte array to hex string. */
const bytesToHex = (bytes) => {
    // `hex += hexes[byte]` per byte would keep millions of tiny string pieces alive for large
    // inputs. Joining 4096 bytes at a time adds one flat string per batch instead.
    // for-of (not an index loop) throws TypeError on detached buffers instead of returning ''.
    const batch = [];
    let hex = '';
    for (const byte of abytes(bytes)) {
        batch.push(hexes[byte]);
        if (batch.length === 4096) {
            hex += batch.join('');
            batch.length = 0;
        }
    }
    return hex + batch.join('');
};
/** Convert hex string to byte array. */
const hexToBytes = (hex) => {
    const e = 'hex invalid'; // Strict ASCII hex only, with one generic error for parse failures.
    if (typeof hex !== 'string')
        throw new TypeError(e);
    if (hex.length % 2 || !/^[\da-f]*$/i.test(hex))
        throw new RangeError(e);
    const array = new Uint8Array(hex.length / 2);
    for (let ai = 0, hi = 0; ai < array.length; ai++, hi += 2) {
        const n1 = hex.charCodeAt(hi);
        const n2 = hex.charCodeAt(hi + 1);
        // Regex guarantees ASCII. For 0..9/A..F/a..f, this maps char codes to 0..15.
        array[ai] = ((n1 & 15) + (n1 >> 6) * 9) * 16 + (n2 & 15) + (n2 >> 6) * 9;
    }
    return array;
};
// WebCrypto is available in all modern environments
const subtle = () => {
    const s = globalThis?.crypto?.subtle;
    if (s)
        return s;
    throw new Error('crypto.subtle must be defined, consider polyfill');
};
/** Copies several Uint8Arrays into one. */
const concatBytes = (...arrays) => {
    let sum = 0;
    for (const a of arrays)
        sum += abytes(a).length;
    const res = new Uint8Array(sum);
    let pad = 0;
    for (const a of arrays) {
        res.set(a, pad);
        pad += a.length;
    }
    return res;
};
/**
 * WebCrypto OS-level CSPRNG (random number generator).
 * Will throw when not available; large-request ceilings are delegated to getRandomValues().
 */
const randomBytes = (len = L) => {
    if (typeof len !== 'number')
        throw new TypeError('"len" expected number, got ' + typeof len);
    if (!Number.isSafeInteger(len) || len < 0)
        throw new RangeError('"len" expected non-negative safe integer, got ' + len);
    const c = globalThis?.crypto;
    if (typeof c?.getRandomValues !== 'function')
        throw new Error('crypto.getRandomValues must be defined, consider polyfill');
    return c.getRandomValues(new Uint8Array(len));
};
const big = BigInt;
const arange = (n, min, max, msg = 'bad number: out of range') => {
    if (typeof n !== 'bigint')
        throw new TypeError('bad number: expected bigint, got ' + typeof n);
    if (min <= n && n < max)
        return n;
    throw new RangeError(msg);
};
/** Canonical modular reduction. Callers must provide a positive modulus. */
const M = (a, b = P) => ((a %= b) >= 0n ? a : b + a);
const modN = (a) => M(a, N);
/** Modular inversion using extended euclidean GCD. Variable-time (non-CT). */
const invert = (number, modulo) => {
    if (number === 0n)
        throw new Error('invert: expected non-zero number');
    // modulo = 1 is the zero ring: gcd(x, 1) = 1 makes the loop below "succeed" and return the
    // useless inverse 0. Reject it.
    if (modulo <= 1n)
        throw new Error('invert: expected modulus > 1, got ' + modulo);
    // This is variable-time: the loop count depends on `number`.
    let a = M(number, modulo);
    let b = modulo;
    // Only the Bézout coefficient of `number` (x/u chain) is tracked; the coefficient of `modulo`
    // never affects the output, so it is not computed.
    // prettier-ignore
    let x = 0n, u = 1n;
    while (a !== 0n) {
        const q = b / a;
        const r = b - a * q;
        const m = x - u * q;
        // prettier-ignore
        b = a, a = r, x = u, u = m;
    }
    const gcd = b;
    if (gcd !== 1n)
        throw new Error('invert: does not exist');
    return M(x, modulo);
};
const _hash = (name) => {
    // @ts-ignore
    const fn = hashes[name];
    if (typeof fn !== 'function')
        throw new Error('hashes.' + name + ' not set');
    return fn;
};
// All exported provider slots are caller-configurable and may be unset or return arbitrary values,
// so wrapper helpers must enforce the exact 32-byte digest contract instead of trusting providers.
const callHash = (name, a, b) => abytes(_hash(name)(a, b), L, 'digest');
const callHashAsync = async (name, a, b) => abytes(await _hash(name)(a, b), L, 'digest');
/**
 * SHA-256 helper used by the synchronous API.
 * @param msg - message bytes to hash
 * @returns 32-byte SHA-256 digest.
 * @example
 * Hash message bytes after wiring the synchronous SHA-256 implementation.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * const digest = secp.hash(new Uint8Array([1, 2, 3]));
 * ```
 */
// Public helper validates the message boundary explicitly; the configured provider is still looked
// up dynamically and its output is checked with `gh(...)`.
const hash = (msg) => callHash('sha256', abytes(msg, undefined, 'message'));
// also rejects structurally similar Point values from other realms / bundled copies
const apoint = (p) => {
    if (p instanceof Point)
        return p;
    throw new TypeError('Point expected');
};
// ## End of Helpers
// -----------------
const E_BADPOINT = 'bad point: not on curve';
/**
 * secp256k1 formula. Koblitz curves are subclass of weierstrass curves with a=0,
 * making it x³+b; callers validate x first.
 */
const koblitz = (x) => M(M(x * x) * x + 7n);
/** assert is element of field mod P (incl. 0 for projective infinity coordinates) */
const FpIsValid = (n) => arange(n, 0n, P);
/** assert is element of field mod P (excl. 0 where current callers need a non-zero coordinate) */
const FpIsValidNot0 = (n) => arange(n, 1n, P);
/** assert is element of field mod N (excl. 0), matching the shared BIP340 scalar-failure rule used here.
 * There is deliberately no FnIsValid: no caller accepts the scalar 0. */
const FnIsValidNot0 = (n) => arange(n, 1n, N);
// Shared parity primitive for BIP340 even-y checks and SEC 1 compressed prefixes.
const isEven = (y) => !(y & 1n);
/** SEC 1 compressed-prefix helper. Parity only: callers validate y before asking for the prefix byte. */
const getPrefix = (y) => Uint8Array.of(isEven(y) ? 0x02 : 0x03);
/** lift_x from BIP340 returns the unique point with x and an even square root of x³+7.
 * SEC 1 callers still negate it for the odd-prefix branch. */
const lift_x = (x) => {
    // Let c = x³ + 7 mod p. Fail if x ≥ p. (also fail if x < 1)
    const c = koblitz(FpIsValidNot0(x));
    // r = √c candidate
    // r = c^((p+1)/4) mod p
    // This formula works for fields p = 3 mod 4 -- a special, fast case.
    // Paper: "Square Roots from 1;24,51,10 to Dan Shanks".
    let r = 1n;
    for (let num = c, e = (P + 1n) / 4n; e > 0n; e >>= 1n) {
        // powMod: modular exponentiation.
        if (e & 1n)
            r = (r * num) % P; // Uses exponentiation by squaring.
        num = (num * num) % P; // Not constant-time.
    }
    if (M(r * r) !== c)
        throw new Error('sqrt invalid'); // check if result is valid
    return new Point(x, isEven(r) ? r : M(-r), 1n);
};
/**
 * Point in 3d xyz projective coordinates. 3d takes less inversions than 2d.
 * @param X - X coordinate.
 * @param Y - Y coordinate.
 * @param Z - projective Z coordinate.
 * @example
 * Do point arithmetic with the base point and encode the result as hex.
 * ```ts
 * import { Point } from '@noble/secp256k1';
 * const hex = Point.BASE.double().toHex();
 * ```
 */
class Point {
    static BASE;
    static ZERO;
    X;
    Y;
    Z;
    constructor(X, Y, Z) {
        this.X = FpIsValid(X);
        this.Y = FpIsValidNot0(Y); // Y can't be 0 in Projective
        this.Z = FpIsValid(Z);
        freeze(this);
    }
    /** Returns the shared curve metadata object by reference.
     * It is readonly only at type level, and mutating it won't retarget arithmetic,
     * which already uses module-load snapshots. */
    static CURVE() {
        return secp256k1_CURVE;
    }
    /** Create 3d xyz point from 2d xy. (0, 0) => (0, 1, 0), not (0, 0, 1) */
    static fromAffine(ap) {
        const { x, y } = ap;
        return x === 0n && y === 0n ? I : new Point(x, y, 1n);
    }
    /** Convert Uint8Array or hex string to Point. */
    static fromBytes(bytes) {
        abytes(bytes);
        const length = bytes.length;
        const head = bytes[0];
        const x = sliceBytesNumBE(bytes, 1, 33);
        // SEC 1 defines the rare infinity encoding 0x00, but SEC 1 public-key validation rejects
        // infinity. We keep 0x00 rejected here because this parser is reused by verify(), ECDH,
        // and public-key validation helpers, so strict handling applies to all callers by default.
        // Local secp256k1 crosstests show OpenSSL raw point codecs accept 0x00 too.
        // Parse and validate SEC 1 compressed/uncompressed encodings before returning.
        try {
            if (length === 33 && (head === 0x02 || head === 0x03)) {
                // Equation is y² == x³ + ax + b. We calculate y from x.
                // lift_x() returns the even point; SEC 1 0x03 still needs the odd point.
                const p = lift_x(x);
                return head === 0x03 ? p.negate() : p;
            }
            // Uncompressed 65-byte point, 0x04 prefix
            if (length === 65 && head === 0x04)
                return new Point(x, sliceBytesNumBE(bytes, 33, 65), 1n).assertValidity();
        }
        catch (error) {
            // Out-of-range coordinates and non-residue x report the same error as wrong
            // prefixes / off-curve points, instead of generic range-check messages.
            throw new Error(E_BADPOINT);
        }
        throw new Error(E_BADPOINT);
    }
    static fromHex(hex) {
        return Point.fromBytes(hexToBytes(hex));
    }
    get x() {
        return this.toAffine().x;
    }
    get y() {
        return this.toAffine().y;
    }
    /** Equality check: compare points P&Q. */
    equals(other) {
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = apoint(other); // checks class equality
        return M(X1 * Z2) === M(X2 * Z1) && M(Y1 * Z2) === M(Y2 * Z1);
    }
    is0() {
        return this.Z === 0n;
    }
    /** Flip point over y coordinate. */
    negate() {
        return new Point(this.X, M(-this.Y), this.Z);
    }
    /** Point doubling: P+P, complete formula. */
    double() {
        return this.add(this);
    }
    /**
     * Point addition: P+Q, complete, exception-free formula
     * (Renes-Costello-Batina, algo 1 of [2015/1060](https://eprint.iacr.org/2015/1060)).
     * Cost: `12M + 0S + 3*a + 3*b3 + 23add`.
     */
    // prettier-ignore
    add(other) {
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = apoint(other);
        const a = 0n;
        const b = 7n;
        let X3 = 0n, Y3 = 0n, Z3 = 0n;
        const b3 = M(b * 3n);
        let t0 = M(X1 * X2), t1 = M(Y1 * Y2), t2 = M(Z1 * Z2), t3 = M(X1 + Y1); // step 1
        let t4 = M(X2 + Y2); // step 5
        t3 = M(t3 * t4);
        t4 = M(t0 + t1);
        t3 = M(t3 - t4);
        t4 = M(X1 + Z1);
        let t5 = M(X2 + Z2); // step 10
        t4 = M(t4 * t5);
        t5 = M(t0 + t2);
        t4 = M(t4 - t5);
        t5 = M(Y1 + Z1);
        X3 = M(Y2 + Z2); // step 15
        t5 = M(t5 * X3);
        X3 = M(t1 + t2);
        t5 = M(t5 - X3);
        Z3 = M(a * t4);
        X3 = M(b3 * t2); // step 20
        Z3 = M(X3 + Z3);
        X3 = M(t1 - Z3);
        Z3 = M(t1 + Z3);
        Y3 = M(X3 * Z3);
        t1 = M(t0 + t0); // step 25
        t1 = M(t1 + t0);
        t2 = M(a * t2);
        t4 = M(b3 * t4);
        t1 = M(t1 + t2);
        t2 = M(t0 - t2); // step 30
        t2 = M(a * t2);
        t4 = M(t4 + t2);
        t0 = M(t1 * t4);
        Y3 = M(Y3 + t0);
        t0 = M(t5 * t4); // step 35
        X3 = M(t3 * X3);
        X3 = M(X3 - t0);
        t0 = M(t3 * t1);
        Z3 = M(t5 * Z3);
        Z3 = M(Z3 + t0); // step 40
        return new Point(X3, Y3, Z3);
    }
    subtract(other) {
        return this.add(apoint(other).negate());
    }
    /**
     * Point-by-scalar multiplication. Scalar must be in range 1 <= n < CURVE.n.
     * Uses {@link wNAF} for base point.
     * Uses fake point to mitigate leakage shape in JS, not as a hard constant-time guarantee.
     * @param n scalar by which point is multiplied
     * @param safe safe mode guards against timing attacks; unsafe mode is faster
     */
    multiply(n, safe = true) {
        abool(safe, 'safe');
        // Unsafe internal callers may legitimately need 0*P = O during double-scalar multiplication.
        if (!safe && n === 0n)
            return I;
        FnIsValidNot0(n);
        if (n === 1n)
            return this;
        if (this.equals(G))
            return wNAF(n).p;
        // Both accumulators stay in the subgroup generated by this point.
        let p = I;
        let f = I;
        let d = this;
        // Safe mode always runs 256 iterations so ladder length can't leak the scalar's
        // leading zero bits; unsafe mode stops at the top set bit for speed.
        for (let i = 0; safe ? i < 256 : n > 0n; i++) {
            // if bit is present, add to point
            // if not present, add to fake, for timing safety
            if (n & 1n)
                p = p.add(d);
            else if (safe)
                f = f.add(d);
            d = d.double();
            n >>= 1n;
        }
        return p;
    }
    multiplyUnsafe(scalar) {
        return this.multiply(scalar, false);
    }
    /** Convert point to 2d xy affine point. (X, Y, Z) ∋ (x=X/Z, y=Y/Z) */
    toAffine() {
        const { X: x, Y: y, Z: z } = this;
        // fast-paths for ZERO point OR Z=1
        if (z === 0n)
            return { x: 0n, y: 0n };
        if (z === 1n)
            return { x, y };
        const iz = invert(z, P);
        // (Z * Z^-1) must be 1, otherwise bad math
        if (M(z * iz) !== 1n)
            throw new Error('inverse invalid');
        // x = X*Z^-1; y = Y*Z^-1
        return { x: M(x * iz), y: M(y * iz) };
    }
    /** Checks if the point is valid and on-curve. */
    assertValidity() {
        if (this.is0())
            throw new RangeError('bad point: ZERO');
        const { x, y } = this.toAffine(); // convert to 2d xy affine point.
        FpIsValidNot0(x); // must be in range 1 <= x,y < P
        FpIsValidNot0(y);
        // y² == x³ + ax + b, equation sides must be equal
        if (M(y * y) !== koblitz(x))
            throw new RangeError(E_BADPOINT);
        return this;
    }
    /** Converts point to 33/65-byte Uint8Array. */
    toBytes(isCompressed = true) {
        // Same policy as fromBytes(): SEC 1 has the rare infinity encoding 0x00, but we keep ZERO
        // out of this byte surface because callers treat these encodings as public keys by default.
        abool(isCompressed, 'isCompressed');
        const { x, y } = this.assertValidity().toAffine();
        const x32b = numTo32b(x);
        if (isCompressed)
            return concatBytes(getPrefix(y), x32b);
        return concatBytes(Uint8Array.of(0x04), x32b, numTo32b(y));
    }
    toHex(isCompressed) {
        return bytesToHex(this.toBytes(isCompressed));
    }
}
/** Generator / base point */
const G = new Point(Gx, Gy, 1n);
/** Identity / zero point */
const I = new Point(0n, 1n, 0n);
// Static aliases
Point.BASE = G;
Point.ZERO = I;
/** `Q = u1⋅G + u2⋅R`. Verifies Q is not ZERO. Unsafe: non-CT. */
const doubleScalarMulUns = (R, u1, u2) => {
    return G.multiply(u1, false).add(R.multiply(u2, false)).assertValidity();
};
// Inherits byte validation from bytesToHex(); the || '0' fallback keeps empty input mapped to 0n.
const bytesToNumBE = (b) => big('0x' + (bytesToHex(b) || '0'));
// Callers provide monotone slice bounds; subarray() would otherwise clamp or reinterpret them silently.
const sliceBytesNumBE = (b, from, to) => bytesToNumBE(b.subarray(from, to));
/** Generic 32-byte big-endian encoder. Must be 0 <= num < 2²⁵⁶; call sites need not be field/scalar elements. */
const numTo32b = (num) => hexToBytes(padh(arange(num, 0n, 2n ** 256n), L * 2)); // L*2 = 64 hex chars for a zero-padded 32-byte value
/** Normalize private key to scalar (bigint). Verifies scalar is in range 1 <= d < N. */
const secretKeyToScalar = (secretKey) => {
    const num = bytesToNumBE(abytes(secretKey, L, 'secret key'));
    return arange(num, 1n, N, 'invalid secret key: outside of range');
};
/** For signature malleability, checks the strict upper-half predicate s > floor(N/2). */
const highS = (n) => n > N >> 1n;
// Recovery id of an affine nonce point: bit 0 is y parity, bit 1 is x = r + n.
const getRecoveryBit = (x, y, r) => (x === r ? 0 : 2) | Number(y & 1n);
/**
 * Creates a SEC 1 public key from a 32-byte private key.
 * @param privKey - 32-byte secret key.
 * @param isCompressed - return 33-byte compressed SEC 1 encoding when `true`, otherwise 65-byte uncompressed.
 * @returns serialized secp256k1 public key in SEC 1 encoding.
 * @example
 * Derive the serialized public key for a secp256k1 secret key.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * const secretKey = secp.utils.randomSecretKey();
 * const publicKey = secp.getPublicKey(secretKey);
 * ```
 */
const getPublicKey = (privKey, isCompressed = true) => {
    return G.multiply(secretKeyToScalar(privKey)).toBytes(isCompressed);
};
const isValidSecretKey = (secretKey) => {
    try {
        return !!secretKeyToScalar(secretKey);
    }
    catch (error) {
        return false;
    }
};
const isValidPublicKey = (publicKey, isCompressed) => {
    // Misuse throws; only well-typed keys failing validation return false.
    if (isCompressed !== undefined)
        abool(isCompressed, 'isCompressed');
    try {
        const l = publicKey.length;
        if (isCompressed === true && l !== 33)
            return false;
        if (isCompressed === false && l !== 65)
            return false;
        return !!Point.fromBytes(publicKey);
    }
    catch (error) {
        return false;
    }
};
const assertRecoveryBit = (recovery) => {
    if (recovery != null && [0, 1, 2, 3].includes(recovery))
        return recovery;
    throw new Error('invalid recovery id');
};
const assertSigFormat = (format) => {
    if (format === undefined)
        return;
    if (typeof format !== 'string')
        throw new TypeError('"format" expected string, got type=' + typeof format);
    if (format === 'der')
        throw new RangeError('Signature format "der" is not supported: switch to noble-curves');
    if (format !== SIG_COMPACT && format !== SIG_RECOVERED)
        throw new RangeError('Signature format must be one of: compact, recovered, der');
};
const assertSigLength = (sig, format = SIG_COMPACT) => {
    assertSigFormat(format);
    if (sig instanceof Signature)
        throw new TypeError('Signature must be in Uint8Array, use .toBytes()');
    return abytes(sig, 64 + Number(format === SIG_RECOVERED), 'signature');
};
/**
 * ECDSA Signature class. Supports only compact 64-byte representation, not DER.
 * @param r - signature `r` scalar.
 * @param s - signature `s` scalar.
 * @param recovery - optional recovery id.
 * @example
 * Build a recovered-format signature object and serialize it.
 * ```ts
 * import { Signature } from '@noble/secp256k1';
 * const bytes = new Signature(1n, 2n, 0).toBytes('recovered');
 * ```
 */
class Signature {
    r;
    s;
    recovery;
    constructor(r, s, recovery) {
        this.r = FnIsValidNot0(r); // 1 <= r < N
        this.s = FnIsValidNot0(s); // 1 <= s < N
        // Keep recovered Signature objects internally consistent across all construction paths.
        if (recovery != null)
            this.recovery = assertRecoveryBit(recovery);
        freeze(this);
    }
    static fromBytes(b, format = SIG_COMPACT) {
        b = assertSigLength(b, format);
        let rec;
        if (format === SIG_RECOVERED) {
            rec = b[0];
            b = b.subarray(1);
        }
        const r = sliceBytesNumBE(b, 0, L);
        const s = sliceBytesNumBE(b, L, 64);
        return new Signature(r, s, rec);
    }
    addRecoveryBit(bit) {
        return new Signature(this.r, this.s, bit);
    }
    hasHighS() {
        return highS(this.s);
    }
    toBytes(format = SIG_COMPACT) {
        // Standalone noble-secp256k1 does not implement DER; reject here so direct Signature users
        // don't silently get compact bytes for an unsupported format.
        assertSigFormat(format);
        const { r, s, recovery } = this;
        const res = concatBytes(numTo32b(r), numTo32b(s));
        if (format === SIG_RECOVERED) {
            return concatBytes(Uint8Array.of(assertRecoveryBit(recovery)), res);
        }
        return res;
    }
}
/**
 * RFC6979: ensure ECDSA msg is X bytes, convert to BigInt.
 * RFC 6979 §2.3.2 says bits2int keeps the leftmost qlen bits and discards the rest.
 * FIPS 186-4 4.6 gives the same leftmost-bit truncation rule. bits2int can produce res>N.
 */
// The 8 KiB cap is only a local DoS guard. Longer ordinary prehashes must still follow
// RFC 6979 §2.3.2 truncation instead of being rejected just because blen > qlen.
const MAX_PREHASHED_BYTES = 8192;
const E_MSGBIG = 'input is too large';
const oversizedMsg = (bytes, prehash) => !prehash && bytes.length > MAX_PREHASHED_BYTES;
const bits2int = (bytes) => {
    if (oversizedMsg(bytes))
        throw new Error(E_MSGBIG);
    const delta = bytes.length * 8 - 256;
    const num = bytesToNumBE(bytes);
    return delta > 0 ? num >> big(delta) : num;
};
/** int2octets can't be used; pads small msgs with 0: BAD for truncation as per RFC vectors */
const bits2int_modN = (bytes) => modN(bits2int(abytes(bytes)));
// Async entry points snapshot the message before their first await. An oversized prehash is
// rejected before the copy, so an attacker-controlled view is never cloned just to fail in
// bits2int().
const snapshotMsg = (message, prehash) => {
    const view = abytes(message, undefined, 'message');
    if (oversizedMsg(view, prehash))
        throw new Error(E_MSGBIG);
    return cloneBytes(view);
};
const SIG_COMPACT = 'compact';
const SIG_RECOVERED = 'recovered';
const _sha = 'SHA-256';
/**
 * Hash implementations used by the synchronous and async ECDSA / Schnorr helpers.
 * All slots are configurable API surface; wrapper helpers revalidate that SHA-256 and HMAC-SHA256
 * providers still return exact 32-byte Uint8Array digests. An async provider must keep its
 * output stable until its caller consumes it, including when calls overlap.
 * @example
 * Provide sync hash helpers before calling the synchronous signing API.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { hmac } from '@noble/hashes/hmac.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * secp.hashes.hmacSha256 = (key, msg) => hmac(sha256, key, msg);
 * const secretKey = secp.utils.randomSecretKey();
 * const sig = secp.sign(new Uint8Array([1, 2, 3]), secretKey);
 * ```
 */
const hashes = {
    hmacSha256Async: async (key, message) => {
        abytes(key, undefined, 'key');
        const s = subtle();
        const m = snapshotBytes(message, 'message');
        try {
            // WebCrypto consumes key bytes during importKey and reads the message later.
            // Explicit length: some runtimes read an inherited Object.prototype.length otherwise.
            const algo = { name: 'HMAC', hash: _sha, length: key.length * 8 };
            const k = await s.importKey('raw', key, algo, false, ['sign']);
            return new Uint8Array(await s.sign('HMAC', k, m));
        }
        finally {
            m.fill(0);
        }
    },
    hmacSha256: undefined,
    sha256Async: async (msg) => new Uint8Array(await subtle().digest(_sha, abytes(msg, undefined, 'message'))),
    sha256: undefined,
};
// prehash=false means the caller already supplies the digest bytes
// used by sign/verify/recover, and this helper returns the same reference unchanged.
const prepMsg = (msg, prehash, async_) => {
    const message = abytes(msg, undefined, 'message');
    if (!prehash)
        return message;
    return async_ ? callHashAsync('sha256Async', message) : callHash('sha256', message);
};
const NULL = /* @__PURE__ */ new Uint8Array(0);
const byte0 = /* @__PURE__ */ Uint8Array.of(0x00);
const byte1 = /* @__PURE__ */ Uint8Array.of(0x01);
const _drbgErr = 'drbg: tried max amount of iterations';
// HMAC-DRBG from NIST 800-90. Minimal, non-full-spec - used for RFC6979 signatures.
const hmacDrbg = (seed, pred) => {
    const v = new Uint8Array(L); // Steps B, C of RFC6979 3.2: set hashLen
    const k = new Uint8Array(L); // In our case, it's always equal to L
    let i = 0; // Iterations counter, will throw when over max
    const reset = () => {
        v.fill(1);
        k.fill(0);
    };
    // h = hmac(k || v || ...). The configured provider is still checked on every call because the
    // exported slot can be replaced or unset at runtime. K and V own their digest bytes.
    const h = (...b) => callHash('hmacSha256', k, concatBytes(v, ...b));
    const reseed = (seed = NULL) => {
        // HMAC-DRBG reseed() function. Steps D-G
        k.set(h(byte0, seed)); // k = hmac(k || v || 0x00 || seed)
        v.set(h()); // v = hmac(k || v)
        if (seed.length === 0)
            return;
        k.set(h(byte1, seed)); // k = hmac(k || v || 0x01 || seed)
        v.set(h()); // v = hmac(k || v)
    };
    // HMAC-DRBG generate() function
    const gen = () => {
        if (i++ >= 1000)
            throw new Error(_drbgErr);
        v.set(h()); // v = hmac(k || v)
        return v; // One block is enough here because secp256k1 qlen and SHA-256 hlen are both 32 bytes.
    };
    reset();
    try {
        reseed(seed); // Steps D-G
        let res = undefined; // Step H: grind until k is in [1..n-1]
        // The predicate returns independent bytes because reset() scrubs the live V buffer.
        while (!(res = pred(gen())))
            reseed();
        return res;
    }
    finally {
        reset();
    }
};
// Identical to hmacDrbg, but async: uses built-in WebCrypto
const hmacDrbgAsync = async (seed, pred) => {
    const v = new Uint8Array(L); // Steps B, C of RFC6979 3.2: set hashLen
    const k = new Uint8Array(L); // In our case, it's always equal to L
    let i = 0; // Iterations counter, will throw when over max
    const reset = () => {
        v.fill(1);
        k.fill(0);
    };
    const h = (...b) => callHashAsync('hmacSha256Async', k, concatBytes(v, ...b));
    const reseed = async (seed = NULL) => {
        // HMAC-DRBG reseed() function. Steps D-G
        k.set(await h(byte0, seed)); // k = hmac(k || v || 0x00 || seed)
        v.set(await h()); // v = hmac(k || v)
        if (seed.length === 0)
            return;
        k.set(await h(byte1, seed)); // k = hmac(k || v || 0x01 || seed)
        v.set(await h()); // v = hmac(k || v)
    };
    // HMAC-DRBG generate() function
    const gen = async () => {
        if (i++ >= 1000)
            throw new Error(_drbgErr);
        v.set(await h()); // v = hmac(k || v)
        return v; // Same one-block shortcut: secp256k1 qlen and SHA-256 hlen are both 32 bytes here.
    };
    reset();
    try {
        await reseed(seed); // Steps D-G
        let res = undefined; // Step H: grind until k is in [1..n-1]
        while (!(res = pred(await gen())))
            await reseed();
        return res;
    }
    finally {
        reset();
    }
};
// RFC6979 signature generation, preparation step.
// Follows [SEC1](https://secg.org/sec1-v2.pdf) 4.1.3 & RFC6979.
const _sign = (messageHash, secretKey, opts, drbg) => {
    const [lowS, , format, extraEntropy] = opts; // generates low-s sigs by default
    // RFC6979 3.2: we skip step A
    const h1i = bits2int_modN(messageHash); // msg bigint
    const d = secretKeyToScalar(secretKey); // validate private key, convert to bigint
    const seedArgs = [numTo32b(d), numTo32b(h1i)]; // Step D of RFC6979 3.2
    /** RFC6979 3.6: additional k' (optional). See {@link ECDSAExtraEntropy}. */
    if (extraEntropy !== undefined && extraEntropy !== false) {
        // K = HMAC_K(V || 0x00 || int2octets(x) || bits2octets(h1) || k')
        // gen random bytes OR pass as-is
        seedArgs.push(abytes(extraEntropy === true ? randomBytes(L) : extraEntropy, undefined, 'extraEntropy'));
    }
    // Converts signature params into point w r/s, checks result for validity.
    // To transform k => Signature:
    // q = k⋅G
    // r = q.x mod n
    // s = k^-1(m + rd) mod n
    // Can use scalar blinding b^-1(bm + bdr) where b ∈ [1,q−1] according to
    // https://tches.iacr.org/index.php/TCHES/article/view/7337/6509. We've decided against it:
    // a) dependency on CSPRNG b) 15% slowdown c) doesn't really help since bigints are not CT
    const k2sig = (kBytes) => {
        // RFC 6979 Section 3.2, step 3: k = bits2int(T)
        // Important: all mod() calls here must be done over N
        const k = bits2int(kBytes);
        if (!(1n <= k && k < N))
            return; // Valid scalars (including k) must be in 1..N-1
        const ik = invert(k, N); // k^-1 mod n
        const q = G.multiply(k).toAffine(); // q = k⋅G
        const r = modN(q.x); // r = q.x mod n
        // RFC 6979 §2.4 step 3 / §3.4 only spell out retry for r = 0.
        // FIPS 186-5 §6.4.1 step 11 says deterministic ECDSA should fail on r = 0 or s = 0, but
        // that restart-from-scratch note does not apply here: hmacDrbg() keeps advancing through one
        // RFC6979 stream until k2sig() accepts a candidate, instead of restarting from the same seed.
        if (r === 0n)
            return;
        const s = modN(ik * (h1i + r * d)); // s = k^-1(m + rd) mod n
        if (s === 0n)
            return;
        let recovery = getRecoveryBit(q.x, q.y, r); // recovery bit (2 or 3, when q.x > n)
        let normS = s; // normalized S
        if (lowS && highS(s)) {
            // if lowS was passed, ensure s is always
            normS = N - s; // in the bottom half of CURVE.n
            recovery ^= 1;
        }
        const sig = new Signature(r, normS, recovery); // use normS, not s
        return sig.toBytes(format);
    };
    return drbg(concatBytes(...seedArgs), k2sig);
};
// Follows [SEC1](https://secg.org/sec1-v2.pdf) 4.1.4.
const _verify = (sig, messageHash, publicKey, opts) => {
    const [lowS, , format] = opts;
    // Deliberately outside the try: wrong-length / wrongly-typed inputs are caller bugs which
    // throw loudly, while only well-formed signatures failing crypto checks return false.
    assertSigLength(sig, format);
    abytes(publicKey, undefined, 'publicKey');
    try {
        const { r, s, recovery } = Signature.fromBytes(sig, format);
        const h = bits2int_modN(messageHash); // Truncate hash
        const Q = Point.fromBytes(publicKey); // Validate public key. Q, not P: P is the field prime
        if (lowS && highS(s))
            return false; // lowS bans sig.s >= CURVE.n/2
        const is = invert(s, N); // s^-1
        // R = u1⋅G + u2⋅Q with u1 = hs^-1, u2 = rs^-1. Identity throws inside doubleScalarMulUns.
        const { x, y } = doubleScalarMulUns(Q, modN(h * is), modN(r * is)).toAffine();
        if (modN(x) !== r)
            return false; // Reduce R.x in N's field, not P's.
        // The recovery byte is part of the recovered signature and must describe this exact R.
        return format !== SIG_RECOVERED || recovery === getRecoveryBit(x, y, r);
    }
    catch (error) {
        return false;
    }
};
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Own properties are used; keys inherited from Object.prototype are pollution and are ignored;
// keys inherited from any other prototype throw instead of being silently consumed or dropped.
const getOption = (opts, key) => {
    if (hasOwn(opts, key))
        return opts[key];
    if (!(key in opts))
        return undefined;
    for (let p = Object.getPrototypeOf(opts); p !== null; p = Object.getPrototypeOf(p)) {
        if (!hasOwn(p, key))
            continue;
        if (p === Object.prototype)
            return undefined;
        throw new TypeError(`"${key}" option must be an own property`);
    }
    return undefined;
};
// Only a missing / undefined option means default; `null` or any non-boolean throws.
const boolOption = (opts, key) => {
    const value = getOption(opts, key);
    return value === undefined ? true : abool(value, key);
};
// Copy extra entropy for async signing. Other options are read once.
const setDefaults = (opts, own = false) => {
    // Any ordinary object; prototype / realm does not matter. Exotic built-ins (Date, Map, boxed
    // primitives...) report their own built-in tag and are rejected, not treated as empty options.
    if (typeof opts !== 'object' ||
        opts === null ||
        Array.isArray(opts) ||
        ArrayBuffer.isView(opts) ||
        Object.prototype.toString.call(opts) !== '[object Object]')
        throw new TypeError('expected valid options object');
    const e = getOption(opts, 'extraEntropy');
    const format = getOption(opts, 'format');
    assertSigFormat(format);
    return [
        boolOption(opts, 'lowS'),
        boolOption(opts, 'prehash'),
        format ?? SIG_COMPACT,
        own && e !== undefined && typeof e !== 'boolean' ? snapshotBytes(e, 'extraEntropy') : e,
    ];
};
/**
 * Sign a message using secp256k1. Sync: uses `hashes.sha256` and `hashes.hmacSha256`.
 * Prehashes message with sha256, disable using `prehash: false`.
 * @param message - message bytes to sign.
 * @param secretKey - 32-byte secret key.
 * @param opts - See {@link ECDSASignOpts} for details. Enabling {@link ECDSAExtraEntropy} improves security.
 * @returns ECDSA signature encoded according to `opts.format`.
 * @example
 * Sign a message using secp256k1.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { hmac } from '@noble/hashes/hmac.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * secp.hashes.hmacSha256 = (key, msg) => hmac(sha256, key, msg);
 * const secretKey = secp.utils.randomSecretKey();
 * const msg = new TextEncoder().encode('hello noble');
 * secp.sign(msg, secretKey);
 * secp.sign(msg, secretKey, { extraEntropy: true });
 * secp.sign(msg, secretKey, { format: 'recovered' });
 * ```
 */
const sign = (message, secretKey, opts = {}) => {
    const o = setDefaults(opts);
    assertSigFormat(o[2]);
    const msg = prepMsg(message, o[1], false);
    return _sign(msg, secretKey, o, hmacDrbg);
};
/**
 * Sign a message using secp256k1. Async: uses built-in WebCrypto hashes.
 * Prehashes message with sha256, disable using `prehash: false`.
 * @param message - message bytes to sign.
 * @param secretKey - 32-byte secret key.
 * @param opts - See {@link ECDSASignOpts} for details. Enabling {@link ECDSAExtraEntropy} improves security.
 * @returns ECDSA signature encoded according to `opts.format`.
 * @example
 * Sign a message using secp256k1 with the async WebCrypto path.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { keccak_256 } from '@noble/hashes/sha3.js';
 * const secretKey = secp.utils.randomSecretKey();
 * const msg = new TextEncoder().encode('hello noble');
 * await secp.signAsync(msg, secretKey);
 * await secp.signAsync(keccak_256(msg), secretKey, { prehash: false });
 * await secp.signAsync(msg, secretKey, { extraEntropy: true });
 * await secp.signAsync(msg, secretKey, { format: 'recovered' });
 * ```
 */
const signAsync = async (message, secretKey, opts = {}) => {
    const o = setDefaults(opts, true);
    assertSigFormat(o[2]);
    const msgBytes = snapshotMsg(message, o[1]);
    const secretBytes = snapshotBytes(secretKey, 'secret key', L);
    const msg = (await prepMsg(msgBytes, o[1], true));
    return _sign(msg, secretBytes, o, hmacDrbgAsync);
};
/**
 * Verify a signature using secp256k1. Sync: uses `hashes.sha256` and `hashes.hmacSha256`.
 * @param signature - default is 64-byte `compact` format; also see {@link ECDSASignatureFormat}.
 * @param message - message which was signed. Keep in mind `prehash` from opts.
 * @param publicKey - public key that should verify the signature.
 * @param opts - See {@link ECDSAVerifyOpts} for details.
 * @returns `true` when the signature is valid. Malformed inputs — wrong signature length for
 * the chosen format, non-Uint8Array arguments, unsupported format — throw instead of
 * returning `false`. This is intentional, so caller bugs fail loudly; only well-formed
 * signatures failing cryptographic checks return `false`.
 * @example
 * Verify a signature using secp256k1.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { hmac } from '@noble/hashes/hmac.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * import { keccak_256 } from '@noble/hashes/sha3.js';
 * secp.hashes.sha256 = sha256;
 * secp.hashes.hmacSha256 = (key, msg) => hmac(sha256, key, msg);
 * const secretKey = secp.utils.randomSecretKey();
 * const msg = new TextEncoder().encode('hello noble');
 * const publicKey = secp.getPublicKey(secretKey);
 * const sig = secp.sign(msg, secretKey);
 * const sigr = secp.sign(msg, secretKey, { format: 'recovered' });
 * secp.verify(sig, msg, publicKey);
 * secp.verify(sig, keccak_256(msg), publicKey, { prehash: false });
 * secp.verify(sig, msg, publicKey, { lowS: false });
 * secp.verify(sigr, msg, publicKey, { format: 'recovered' });
 * ```
 */
const verify = (signature, message, publicKey, opts = {}) => {
    const o = setDefaults(opts);
    const msg = prepMsg(message, o[1], false);
    return _verify(signature, msg, publicKey, o);
};
/**
 * Verify a signature using secp256k1. Async: uses built-in WebCrypto hashes.
 * @param sig - default is 64-byte `compact` format; also see {@link ECDSASignatureFormat}.
 * @param message - message which was signed. Keep in mind `prehash` from opts.
 * @param publicKey - public key that should verify the signature.
 * @param opts - See {@link ECDSAVerifyOpts} for details.
 * @returns `true` when the signature is valid. Malformed inputs — wrong signature length for
 * the chosen format, non-Uint8Array arguments, unsupported format — reject instead of
 * resolving `false`. This is intentional, so caller bugs fail loudly; only well-formed
 * signatures failing cryptographic checks resolve to `false`.
 * @example
 * Verify a signature using secp256k1 with the async WebCrypto path.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { keccak_256 } from '@noble/hashes/sha3.js';
 * const secretKey = secp.utils.randomSecretKey();
 * const msg = new TextEncoder().encode('hello noble');
 * const publicKey = secp.getPublicKey(secretKey);
 * const sig = await secp.signAsync(msg, secretKey);
 * const sigr = await secp.signAsync(msg, secretKey, { format: 'recovered' });
 * await secp.verifyAsync(sig, msg, publicKey);
 * await secp.verifyAsync(sigr, msg, publicKey, { format: 'recovered' });
 * await secp.verifyAsync(sig, keccak_256(msg), publicKey, { prehash: false });
 * ```
 */
const verifyAsync = async (sig, message, publicKey, opts = {}) => {
    const o = setDefaults(opts);
    const sigView = assertSigLength(sig, o[2]);
    const msgView = abytes(message, undefined, 'message');
    const publicKeyView = abytes(publicKey, undefined, 'publicKey');
    // Reject bounded malformed inputs before copying attacker-controlled views. This also avoids
    // copying a prehashed message that bits2int() would reject immediately.
    if (oversizedMsg(msgView, o[1]) || (publicKeyView.length !== 33 && publicKeyView.length !== 65))
        return false;
    const sigBytes = cloneBytes(sigView);
    const msgBytes = cloneBytes(msgView);
    const publicKeyBytes = cloneBytes(publicKeyView);
    const msg = (await prepMsg(msgBytes, o[1], true));
    return _verify(sigBytes, msg, publicKeyBytes, o);
};
const _recover = (signature, messageHash, isCompressed) => {
    const { r, s, recovery: rec } = Signature.fromBytes(signature, 'recovered');
    // 0 or 1 recovery id determines sign of "y" coordinate.
    // 2 or 3 means q.x was >N.
    const recovery = assertRecoveryBit(rec);
    // SEC 1 recovery derives e through the same truncation path as verification, so prehash:false
    // must accept long digests here too instead of hard-requiring 32-byte SHA-256 input.
    const h = bits2int_modN(messageHash); // Truncate hash; prepMsg() already validated it.
    const radj = recovery > 1 ? r + N : r;
    FpIsValidNot0(radj); // ensure q.x is still a field element
    const ir = invert(radj, N); // r^-1
    // Recovery bit and R.y share parity: even bit => 0x02, odd => 0x03.
    const R = Point.fromBytes(concatBytes(getPrefix(big(recovery)), numTo32b(radj)));
    // (sr^-1)R-(hr^-1)G = -(hr^-1)G + (sr^-1)R
    return doubleScalarMulUns(R, modN(-h * ir), modN(s * ir)).toBytes(isCompressed);
};
/**
 * ECDSA public key recovery. Requires msg hash and recovery id.
 * Follows {@link https://secg.org/sec1-v2.pdf | SEC1} 4.1.6.
 * @param signature - recovered-format signature from `sign(..., { format: 'recovered' })`.
 * @param message - signed message bytes.
 * @param opts - See {@link ECDSARecoverOpts} for details.
 * @returns recovered public key bytes, compressed by default.
 * @example
 * Recover a secp256k1 public key from a recovered-format signature.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { hmac } from '@noble/hashes/hmac.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * secp.hashes.hmacSha256 = (key, msg) => hmac(sha256, key, msg);
 * const secretKey = secp.utils.randomSecretKey();
 * const message = new Uint8Array([1, 2, 3]);
 * const sig = secp.sign(message, secretKey, { format: 'recovered' });
 * secp.recoverPublicKey(sig, message);
 * ```
 */
const recoverPublicKey = (signature, message, opts = {}) => {
    const prehash = setDefaults(opts)[1];
    const isCompressed = boolOption(opts, 'isCompressed');
    const msg = prepMsg(message, prehash, false);
    return _recover(signature, msg, isCompressed);
};
/**
 * Async ECDSA public key recovery. Requires msg hash and recovery id.
 * @param signature - recovered-format signature from `signAsync(..., { format: 'recovered' })`.
 * @param message - signed message bytes.
 * @param opts - See {@link ECDSARecoverOpts} for details.
 * @returns recovered public key bytes, compressed by default.
 * @example
 * Recover a secp256k1 public key from a recovered-format signature with the async API.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * const secretKey = secp.utils.randomSecretKey();
 * const message = new Uint8Array([1, 2, 3]);
 * const sig = await secp.signAsync(message, secretKey, { format: 'recovered' });
 * await secp.recoverPublicKeyAsync(sig, message);
 * ```
 */
const recoverPublicKeyAsync = async (signature, message, opts = {}) => {
    const prehash = setDefaults(opts)[1];
    const isCompressed = boolOption(opts, 'isCompressed');
    const sigBytes = cloneBytes(assertSigLength(signature, SIG_RECOVERED));
    const msgBytes = snapshotMsg(message, prehash);
    const msg = (await prepMsg(msgBytes, prehash, true));
    return _recover(sigBytes, msg, isCompressed);
};
/**
 * Elliptic Curve Diffie-Hellman (ECDH) on secp256k1.
 * Result is **NOT hashed** and returns the serialized shared point (compressed by default),
 * not the SEC 1 x-only primitive `z = x_P`.
 * secp256k1 has cofactor `h = 1`, so there is no separate cofactor-ECDH distinction here.
 * @param secretKeyA - local 32-byte secret key.
 * @param publicKeyB - peer public key.
 * @param isCompressed - return 33-byte compressed output when `true`.
 * @returns shared secret point bytes.
 * @example
 * Derive a shared secp256k1 secret with ECDH.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * const alice = secp.utils.randomSecretKey();
 * const bob = secp.utils.randomSecretKey();
 * const shared = secp.getSharedSecret(alice, secp.getPublicKey(bob));
 * ```
 */
const getSharedSecret = (secretKeyA, publicKeyB, isCompressed = true) => {
    return Point.fromBytes(publicKeyB).multiply(secretKeyToScalar(secretKeyA)).toBytes(isCompressed);
};
// FIPS 186-5 Appendix A.4.1 style key generation reduces a wide random integer mod (n - 1) and adds 1.
// The 48-byte minimum keeps the secp256k1 bias bound below the appendix's epsilon <= 2^-64 target.
const randomSecretKey = (seed) => {
    seed = seed === undefined ? randomBytes(48) : seed;
    abytes(seed);
    // Keep the public range text aligned with the enforced 48-byte FIPS floor.
    if (seed.length < 48 || seed.length > 1024)
        throw new RangeError('expected 48-1024b');
    const num = M(bytesToNumBE(seed), N - 1n);
    return numTo32b(num + 1n);
};
const createKeygen = (getPublicKey) => (seed) => {
    const secretKey = randomSecretKey(seed);
    return { secretKey, publicKey: getPublicKey(secretKey) };
};
/**
 * Generates a secp256k1 keypair.
 * @param seed - optional entropy seed.
 * @returns keypair with `secretKey` and `publicKey`.
 * @example
 * Generate a secp256k1 keypair for sync signing.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { hmac } from '@noble/hashes/hmac.js';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * secp.hashes.hmacSha256 = (key, msg) => hmac(sha256, key, msg);
 * const { secretKey, publicKey } = secp.keygen();
 * ```
 */
const keygen = /* @__PURE__ */ createKeygen(getPublicKey);
/**
 * Math, hex, byte helpers. Not in `utils` because utils share API with noble-curves.
 * @example
 * Convert bytes to a hex string with the low-level helper namespace.
 * ```ts
 * import { etc } from '@noble/secp256k1';
 * const hex = etc.bytesToHex(new Uint8Array([1, 2, 3]));
 * ```
 */
const etc = /* @__PURE__ */ freeze({
    hexToBytes,
    bytesToHex,
    concatBytes,
    bytesToNumberBE: bytesToNumBE,
    numberToBytesBE: numTo32b,
    mod: M,
    invert,
    randomBytes,
    secretKeyToScalar,
    abytes,
});
/**
 * Curve-specific key utilities.
 * @example
 * Generate a fresh secret key and derive its public key.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * const secretKey = secp.utils.randomSecretKey();
 * const publicKey = secp.getPublicKey(secretKey);
 * ```
 */
const utils = /* @__PURE__ */ freeze({
    isValidSecretKey,
    isValidPublicKey,
    randomSecretKey,
});
// Schnorr signatures are superior to ECDSA from above. Below is Schnorr-specific BIP0340 code.
// https://github.com/bitcoin/bips/blob/master/bip-0340.mediawiki
// Internal BIP340 tag names are ASCII-only here, so charCodeAt() is enough; this is not a general UTF-8 encoder.
const getTag = (tag) => Uint8Array.from('BIP0340/' + tag, (c) => c.charCodeAt(0));
// Both SHA-256 provider slots are configurable, so tag hashing still goes through the checked
// wrappers even though the built-in defaults are deterministic and the tag bytes are ASCII-only.
const taggedHash = (tag, ...messages) => {
    const tagH = callHash('sha256', getTag(tag));
    return callHash('sha256', concatBytes(tagH, tagH, ...messages));
};
// Async twin of taggedHash with the same checked provider boundary.
const taggedHashAsync = (tag, ...messages) => callHashAsync('sha256Async', getTag(tag)).then((tagH) => callHashAsync('sha256Async', concatBytes(tagH, tagH, ...messages)));
// BIP340 PubKey(sk) = bytes(d'⋅G), where bytes(P) is bytes(x(P)); signing also normalizes
// d to the equivalent scalar whose point has even y so the x-only public key stays canonical.
const extpubSchnorr = (priv) => {
    const d_ = secretKeyToScalar(priv);
    const p = G.multiply(d_); // P = d'⋅G; 0 < d' < n check is done inside
    const { x, y } = p.assertValidity().toAffine(); // validate Point is not at infinity
    const d = isEven(y) ? d_ : modN(-d_);
    const px = numTo32b(x);
    return { d, px };
};
const bytesModN = (bytes) => modN(bytesToNumBE(bytes));
const challenge = (...args) => bytesModN(taggedHash('challenge', ...args));
const challengeAsync = async (...args) => bytesModN(await taggedHashAsync('challenge', ...args));
/** Schnorr public key is just `x` coordinate of Point as per BIP340. */
const pubSchnorr = (secretKey) => {
    return extpubSchnorr(secretKey).px; // d'=int(sk). Fail if d'=0 or d'≥n. Ret bytes(d'⋅G)
};
const keygenSchnorr = /* @__PURE__ */ createKeygen(pubSchnorr);
// Common preparation fn for both sync and async signing
const prepSigSchnorr = (message, secretKey, auxRand) => {
    const m = snapshotBytes(message, 'message');
    const { px, d } = extpubSchnorr(secretKey);
    return { m, px, d, a: snapshotBytes(auxRand, 'auxRand', L) };
};
const extractK = (rand) => {
    const k_ = bytesModN(rand); // Let k' = int(rand) mod n
    if (k_ === 0n)
        throw new Error('sign failed: k is zero'); // Fail if k' = 0.
    const { px, d } = extpubSchnorr(numTo32b(k_)); // Let R = k'⋅G.
    return { rx: px, k: d };
};
// Common signature creation helper
const createSigSchnorr = (k, px, e, d) => {
    return concatBytes(px, numTo32b(modN(k + e * d)));
};
const E_INVSIG = 'invalid signature produced';
/**
 * Creates Schnorr signature as per BIP340. Verifies itself before returning anything.
 * auxRand is optional and defaults to fresh 32-byte randomness; it is not the sole source of
 * k generation, so bad CSPRNG won't be the only entropy source.
 */
const signSchnorr = (message, secretKey, auxRand = randomBytes(L)) => {
    const { m, px, d, a } = prepSigSchnorr(message, secretKey, auxRand);
    // Let t be the byte-wise xor of bytes(d) and hash/aux(a)
    const t = numTo32b(d ^ bytesToNumBE(taggedHash('aux', a)));
    // Let rand = hash/nonce(t || bytes(P) || m)
    const { rx, k } = extractK(taggedHash('nonce', t, px, m));
    // Let e = int(hash/challenge(bytes(R) || bytes(P) || m)) mod n.
    const sig = createSigSchnorr(k, rx, challenge(rx, px, m), d);
    // If Verify(bytes(P), m, sig) (see below) returns failure, abort
    if (!verifySchnorr(sig, m, px))
        throw new Error(E_INVSIG);
    return sig;
};
const signSchnorrAsync = async (message, secretKey, auxRand = randomBytes(L)) => {
    const { m, px, d, a } = prepSigSchnorr(message, secretKey, auxRand);
    // Let t be the byte-wise xor of bytes(d) and hash/aux(a)
    const t = numTo32b(d ^ bytesToNumBE(await taggedHashAsync('aux', a)));
    // Let rand = hash/nonce(t || bytes(P) || m)
    const { rx, k } = extractK(await taggedHashAsync('nonce', t, px, m));
    // Let e = int(hash/challenge(bytes(R) || bytes(P) || m)) mod n.
    const sig = createSigSchnorr(k, rx, await challengeAsync(rx, px, m), d);
    // If Verify(bytes(P), m, sig) (see below) returns failure, abort
    if (!(await verifySchnorrAsync(sig, m, px)))
        throw new Error(E_INVSIG);
    return sig;
};
const callSyncAsyncFn = (res, later) => {
    return res instanceof Promise ? res.then(later) : later(res);
};
const _verifSchnorr = (signature, message, publicKey, challengeFn) => {
    const sig = abytes(signature, 64, 'signature');
    const msg = abytes(message, undefined, 'message');
    const pub = abytes(publicKey, L, 'publicKey');
    let P_;
    let r;
    let s;
    let chalInput; // challenge preimage bytes(r) || bytes(P) || m
    try {
        // lift_x from BIP340. Convert 32-byte x coordinate to elliptic curve point.
        // Fail if x ≥ p. Let c = x³ + 7 mod p.
        const x = bytesToNumBE(pub);
        P_ = lift_x(x); // lift_x returns the validated even-y point required by BIP340.
        // P = lift_x(int(pk)); fail if that fails
        r = FpIsValidNot0(sliceBytesNumBE(sig, 0, L)); // Let r = int(sig[0:32]); fail if r ≥ p.
        // Let s = int(sig[32:64]); fail if s ≥ n.
        // Stricter than BIP-340/libsecp256k1, which only reject s >= n. Honest signing reaches
        // s = 0 only with negligible probability (k + e*d ≡ 0 mod n), so treat zero-s inputs as
        // crafted edge cases and fail closed instead of carrying that extra verification surface.
        s = FnIsValidNot0(sliceBytesNumBE(sig, L, 64));
        // lift_x validated x < P, so the 32-byte input encoding equals bytes(P.x) exactly.
        chalInput = concatBytes(numTo32b(r), pub, msg);
    }
    catch (error) {
        return false;
    }
    // Hash-provider errors (unset hashes.sha256, missing crypto.subtle, bad provider digests)
    // stay outside the catch above: backend misconfiguration is not an "invalid signature"
    // result, so it throws / rejects instead of becoming false.
    // int(challenge(bytes(r)||bytes(P)||m))%n
    return callSyncAsyncFn(challengeFn(chalInput), (e) => {
        try {
            const { x, y } = doubleScalarMulUns(P_, s, modN(-e)).toAffine(); // R = s⋅G - e⋅P
            if (!isEven(y) || x !== r)
                return false; // -eP == (n-e)P
            return true; // Fail if is_infinite(R) / not has_even_y(R) / x(R) ≠ r.
        }
        catch (error) {
            return false; // is_infinite(R) throws inside doubleScalarMulUns
        }
    });
};
/** Verifies Schnorr signature. Invalid points, scalars and failed curve checks return false;
 * hash-backend misconfiguration (e.g. unset hashes.sha256) throws instead, since it is a
 * runtime/backend error, not an "invalid signature" result. */
const verifySchnorr = (s, m, p) => _verifSchnorr(s, m, p, challenge);
/** Async Schnorr verification. Curve/encoding failures after the initial byte checks still
 * become false, but async backend failures reject the promise. Missing crypto.subtle is a
 * runtime/backend error, not an "invalid signature" result, so we surface it instead of
 * turning it into false. */
const verifySchnorrAsync = async (s, m, p) => _verifSchnorr(s, m, p, challengeAsync);
/**
 * BIP340 Schnorr helpers over secp256k1.
 * @example
 * Sign and verify a BIP340 Schnorr signature.
 * ```ts
 * import * as secp from '@noble/secp256k1';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * secp.hashes.sha256 = sha256;
 * const secretKey = secp.utils.randomSecretKey();
 * const message = new Uint8Array([1, 2, 3]);
 * const sig = secp.schnorr.sign(message, secretKey);
 * const publicKey = secp.schnorr.getPublicKey(secretKey);
 * const isValid = secp.schnorr.verify(sig, message, publicKey);
 * ```
 */
const schnorr = /* @__PURE__ */ freeze({
    keygen: keygenSchnorr,
    getPublicKey: pubSchnorr,
    sign: signSchnorr,
    verify: verifySchnorr,
    signAsync: signSchnorrAsync,
    verifyAsync: verifySchnorrAsync,
});
// ## Precomputes
// --------------
const precompute = () => {
    const points = [];
    let p = G;
    let b = p;
    for (let w = 0; w < 33; w++) {
        b = p;
        points.push(b);
        for (let i = 1; i < 128; i++) {
            b = b.add(p);
            points.push(b);
        } // i=1, bc we skip 0
        p = b.double();
    }
    return points;
};
let Gpows = undefined; // precomputes for base point G
// Branch-shaped negate helper for wNAF; not a hard constant-time primitive in JavaScript.
const ctneg = (cnd, p) => {
    const n = p.negate();
    return cnd ? n : p;
};
/**
 * Precomputes give 12x faster getPublicKey(), 10x sign(), 2x verify() by
 * caching multiples of G (base point). Cache is stored in 32MB of RAM.
 * Any time `G.multiply` is done, precomputes are used.
 * Not used for getSharedSecret, which instead multiplies random pubkey `P.multiply`.
 *
 * w-ary non-adjacent form (wNAF) precomputation method is 10% slower than windowed method,
 * but takes 2x less RAM. RAM reduction is possible by utilizing `.subtract`.
 *
 * !! Precomputes can be disabled by commenting-out call of the wNAF() inside Point#multiply().
 */
const wNAF = (n) => {
    const comp = Gpows || (Gpows = precompute());
    let p = I;
    let f = G; // f must be G, or could become I in the end
    for (let w = 0; w < 33; w++) {
        let wbits = Number(n & 255n); // extract W=8 bits.
        n >>= 8n; // shift number by W=8 bits.
        // We use negative indexes to reduce size of precomputed table by 2x.
        // Instead of needing precomputes 0..256, we only calculate them for 0..128.
        // If an index > 128 is found, we do (256-index) - where 256 is next window.
        // Naive: index +127 => 127, +224 => 224
        // Optimized: index +127 => 127, +224 => 256-32
        if (wbits > 128) {
            wbits -= 256;
            n += 1n;
        }
        const off = w * 128;
        const offP = off + Math.abs(wbits) - 1;
        const isOddW = w % 2 !== 0; // conditions, evaluate both; alternates fake-add sign per window
        const isNeg = wbits < 0;
        if (wbits === 0) {
            // off == I: can't add it. Add the first point in this window to the fake accumulator.
            f = f.add(ctneg(isOddW, comp[off])); // bits are 0: add garbage to fake point
        }
        else {
            p = p.add(ctneg(isNeg, comp[offP])); // bits are 1: add to result point
        }
    }
    if (n !== 0n)
        throw new Error('invalid wnaf');
    return { p, f }; // return both real and fake points for JIT/leakage-shape symmetry
};
/** Test-only surface for shared noble test suites. Not part of the public API. */
const __TEST = /* @__PURE__ */ freeze({
    // Shared tests expect the BIP340 helper to expose the canonical even-y point, not just the root.
    lift_x: lift_x,
    extractK: extractK,
});
// !! Remove the export below to easily use in REPL / browser console


return { etc, getPublicKey, getSharedSecret, hash, hashes, keygen, Point, recoverPublicKey, recoverPublicKeyAsync, schnorr, sign, signAsync, Signature, utils, verify, verifyAsync, __TEST };
  })();
  // Wire @noble/hashes into @noble/secp256k1 and adapt Point.Fn for @scure/bip32.
  _secp.hashes.hmacSha256 = (key, ...msgs) => _hmac.hmac(_sha2.sha256, key, _utils.concatBytes(...msgs));
  _secp.hashes.sha256 = (...msgs) => _sha2.sha256(_utils.concatBytes(...msgs));
  const _secpCurve = (function () {
    const N = _secp.Point.CURVE().n;
    const modN = (a) => { const r = a % N; return r >= 0n ? r : r + N; };
    const fromBytes = (b, skip) => {
      _utils.abytes(b, 32);
      let n = 0n;
      for (let i = 0; i < b.length; i++) n = (n << 8n) | BigInt(b[i]);
      if (!skip && (n < 0n || n >= N)) throw new Error("scalar out of range");
      return n;
    };
    const toBytes = (n) => {
      const s = modN(n).toString(16).padStart(64, "0");
      const out = new Uint8Array(32);
      for (let i = 0; i < 32; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
      return out;
    };
    const Fn = Object.freeze({
      ORDER: N,
      create: modN,
      isValid: (n) => typeof n === "bigint" && n >= 0n && n < N,
      isValidNot0: (n) => typeof n === "bigint" && n > 0n && n < N,
      fromBytes,
      toBytes,
    });
    const Point = Object.create(_secp.Point);
    Object.defineProperty(Point, "Fn", { value: Fn, enumerable: true });
    return { secp256k1: Object.assign({}, _secp, { Point }) };
  })();
  // --- scure-base-2.5.1/index.js ---
  const _base = (function () {
/*! scure-base - MIT License (c) 2022 Paul Miller (paulmillr.com) */
// Freeze the result of a thunk. `/* @__PURE__ */ freeze(() => expr)` keeps the whole
// initializer tree-shakable: the annotated call's only argument is a function literal,
// so bundlers drop everything (inner chain()/alphabet() calls included) when unused.
const freeze = (fn) => Object.freeze(fn());
function isBytes(a) {
    // Plain `instanceof Uint8Array` is too strict for some Buffer / proxy / cross-realm cases. The
    // fallback still requires a real ArrayBuffer view, so plain JSON-deserialized
    // `{ constructor: ... }` spoofing is rejected. `BYTES_PER_ELEMENT === 1` keeps the
    // fallback on byte-oriented views.
    return (a instanceof Uint8Array ||
        (ArrayBuffer.isView(a) &&
            a.constructor.name === 'Uint8Array' &&
            'BYTES_PER_ELEMENT' in a &&
            a.BYTES_PER_ELEMENT === 1));
}
/** Asserts something is Uint8Array. */
function abytes(b) {
    if (!isBytes(b))
        throw new TypeError('Uint8Array expected');
}
function isArrayOf(isString, arr) {
    if (!Array.isArray(arr))
        return false;
    if (arr.length === 0)
        return true;
    if (isString) {
        return arr.every((item) => typeof item === 'string');
    }
    else {
        return arr.every((item) => Number.isSafeInteger(item));
    }
}
function afn(input) {
    if (typeof input !== 'function')
        throw new TypeError('function expected');
    return true;
}
function astr(label, input) {
    if (typeof input !== 'string')
        throw new TypeError(`${label}: string expected`);
    return true;
}
function anumber(n, title = 'number') {
    if (typeof n !== 'number')
        throw new TypeError(`${title}: expected number, got ${typeof n}`);
    if (!Number.isSafeInteger(n))
        throw new RangeError(`${title}: expected safe integer, got ${n}`);
}
function anumArr(label, input) {
    if (!isArrayOf(false, input))
        throw new TypeError(`${label}: array of numbers expected`);
}
function chain(...args) {
    const id = (a) => a;
    // Wrap call in closure so JIT can inline calls
    const wrap = (a, b) => (c) => a(b(c));
    // Construct chain of args[-1].encode(args[-2].encode([...]))
    const encode = args.map((x) => x.encode).reduceRight(wrap, id);
    // Construct chain of args[0].decode(args[1].decode(...))
    const decode = args.map((x) => x.decode).reduce(wrap, id);
    return { encode, decode };
}
// Every byte chain starts with an allocating link (radix2 / radixBaseN / checksum), so decode
// returns fresh ArrayBuffer-backed bytes even though Coder<F, T> can't express broad-in / narrow-out.
function bytesChain(...args) {
    // The constraint above checks the bytes -> string shape; widening here only adds the
    // fresh-output guarantee for decode() that the single-parameter Coder<F, T> can't carry.
    const res = chain(...args);
    return res;
}
function normalize(fn) {
    afn(fn);
    return { encode: (from) => from, decode: (to) => fn(to) };
}
const powers = /* @__PURE__ */ (() => {
    let res = [];
    for (let i = 0; i < 40; i++)
        res.push(2 ** i);
    return res;
})();
// Indexed copy loops instead of Array.from / Uint8Array.from: those go through the
// iterator protocol on typed arrays, which is ~10x slower and would swamp the fast
// links' gains on the conversion boundaries.
function u8ToNumArr(u8, len = u8.length) {
    const res = new Array(len);
    for (let i = 0; i < len; i++)
        res[i] = u8[i];
    return res;
}
// UTF-8 TextDecoder builds a string from ASCII codes 2x faster than `TextDecoder('latin1')`
// (4x on freshly allocated, our exact case).
// All codes here are < 128 (range is validated elsewhere): UTF-8 agrees with ASCII byte-for-byte.
// UTF-8 needs no ICU, so the probe only guards runtimes without TextDecoder at all (Hermes).
const asciiDecoder = /* @__PURE__ */ (() => {
    try {
        const decoder = new TextDecoder();
        // Self-check on the domain we use (codes < 128): reject broken polyfills at
        // probe time instead of producing corrupted codec output later.
        return decoder.decode(Uint8Array.of(0x41, 0x30, 0x2b, 0x7f)) === 'A0+\x7f'
            ? decoder
            : undefined;
    }
    catch (e) {
        return undefined;
    }
})();
const B2S_CHUNK = 8192; // char codes per String.fromCharCode call, avoids arg-count limits
function charcodesToString(codes) {
    const len = codes.length;
    // Measured crossover: the TextDecoder's per-call setup dominates below ~12 chars,
    // where String.fromCharCode wins (bech32 checksums, base58xmr blocks).
    if (asciiDecoder !== undefined && len >= 12)
        return asciiDecoder.decode(codes);
    if (len <= B2S_CHUNK)
        return String.fromCharCode.apply(null, codes);
    let res = '';
    for (let i = 0; i < len; i += B2S_CHUNK)
        res += String.fromCharCode.apply(null, codes.subarray(i, i + B2S_CHUNK));
    return res;
}
/**
 * Linear 8 <-> bits regrouping (radix2Slow semantics), with Uint8Array digits and
 * preallocated output.
 */
function radix2(bits) {
    anumber(bits);
    if (bits <= 0 || bits > 8)
        throw new RangeError('radix2: bits should be in (0..8]');
    const mask = powers[bits] - 1;
    return {
        encode: (bytes) => {
            abytes(bytes);
            const len = bytes.length;
            // 8->bits with zero-bit padding of the last digit, like convertRadix2(padding=true)
            const res = new Uint8Array(Math.ceil((len * 8) / bits));
            let carry = 0;
            let pos = 0;
            let j = 0;
            for (let i = 0; i < len;) {
                // At most 7 residual bits plus 24 new bits fit in the signed 32-bit carry.
                if (i + 2 < len) {
                    carry = (carry << 24) | (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
                    pos += 24;
                    i += 3;
                }
                else {
                    // Constant mask instead of convertRadix2's exact powers[pos]-1 cleanup: with
                    // bits <= 8 the residual is pos <= 7 bits, so carry needs at most pos + 8 <= 15
                    // meaningful bits. Stale bits in [pos, 16) shift to >= bits on extraction and
                    // are removed by `& mask` there and in the tail below.
                    carry = ((carry << 8) | bytes[i]) & 0xffff;
                    pos += 8;
                    i++;
                }
                // Each input adds at least `bits`, so the first extraction is unconditional.
                for (;;) {
                    pos -= bits;
                    res[j++] = (carry >> pos) & mask;
                    if (pos < bits)
                        break;
                }
            }
            if (pos > 0)
                res[j] = (carry << (bits - pos)) & mask;
            return res;
        },
        decode: (digits) => {
            // bits->8, strict canonical form, like convertRadix2(padding=false):
            // rejects leftover whole input words and non-zero pad bits.
            const len = digits.length;
            const res = new Uint8Array(Math.floor((len * bits) / 8));
            let carry = 0;
            let pos = 0;
            let j = 0;
            for (let i = 0; i < len; i++) {
                // Same constant-mask carry bound as encode: pos <= 7 residual plus bits <= 8
                // incoming keeps meaningful carry within 15 bits; stale bits above pos are
                // masked out on extraction and in the tail check below.
                carry = ((carry << bits) | digits[i]) & 0xffff;
                pos += bits;
                for (; pos >= 8; pos -= 8)
                    res[j++] = (carry >> (pos - 8)) & 0xff;
            }
            carry = (carry << (8 - pos)) & 0xff;
            if (pos >= bits)
                throw new Error('Excess padding');
            if (carry > 0)
                throw new Error(`Non-zero padding: ${carry}`);
            return res;
        },
    };
}
/**
 * Digit <-> letter mapping fused with string join (chain(alphabetSlow(letters), join(''))
 * semantics), via char-code lookup tables.
 */
function alphabet(letters, aliases) {
    const len = letters.length;
    // Larger indexes would wrap in the Int8Array reverse table and decode to wrong digits.
    if (len > 128)
        throw new Error('alphabet: max 128 letters');
    const encTable = new Uint8Array(len);
    const decTable = new Int8Array(128).fill(-1);
    for (let i = 0; i < len; i++) {
        const code = letters.charCodeAt(i);
        if (letters.codePointAt(i) !== code || code > 127)
            throw new Error('alphabet: single-char ASCII letters only');
        encTable[i] = code;
        decTable[code] = i;
    }
    // Aliases decode like their canonical letter (e.g. hex case-folding), without a
    // separate normalization pass over the input string.
    if (aliases !== undefined) {
        for (const alias of Object.keys(aliases)) {
            const code = alias.charCodeAt(0);
            const target = decTable[aliases[alias].charCodeAt(0)];
            if (alias.length !== 1 || code > 127 || target === undefined || target === -1)
                throw new Error(`alphabet: invalid alias ${alias}`);
            decTable[code] = target;
        }
    }
    return {
        encode: (digits) => {
            const codes = new Uint8Array(digits.length);
            for (let i = 0; i < digits.length; i++) {
                const d = digits[i];
                const code = encTable[d];
                // Reuse the table lookup's bounds result for the required per-digit range check.
                // Chained radix2 always emits digits < 2**bits === len; check anyway so a
                // mismatched chain throws (like alphabetSlow) instead of silently emitting letter 0.
                if (code === undefined)
                    throw new Error(`alphabet.encode: invalid digit ${d}`);
                codes[i] = code;
            }
            return charcodesToString(codes);
        },
        decode: (input) => {
            // Uniform label: this is the decode entry link for nopad codecs, padding for padded
            // ones. Keeps "decode: string expected" identical across all built-in codecs
            // (released 2.x said "join.decode: string expected").
            astr('decode', input);
            const slen = input.length;
            const digits = new Uint8Array(slen);
            for (let i = 0; i < slen; i++) {
                const code = input.charCodeAt(i);
                const digit = code < 128 ? decTable[code] : -1;
                if (digit === -1)
                    throw new Error(`Unknown letter "${input[i]}". Allowed: ${letters}`);
                digits[i] = digit;
            }
            return digits;
        },
    };
}
/**
 * Pad / unpad (paddingSlow semantics), on the joined string.
 */
function padding(bits, chr = '=') {
    anumber(bits);
    astr('padding', chr);
    return {
        encode(data) {
            while ((data.length * bits) % 8)
                data += chr;
            return data;
        },
        decode(input) {
            // Uniform label, see alphabet.decode above.
            astr('decode', input);
            let end = input.length;
            if ((end * bits) % 8)
                throw new Error('padding: invalid length');
            for (; end > 0 && input[end - 1] === chr; end--) {
                const byte = (end - 1) * bits;
                if (byte % 8 === 0)
                    throw new Error('padding: excess padding');
            }
            return input.slice(0, end);
        },
    };
}
function unsafeWrapper(fn) {
    afn(fn);
    return function (...args) {
        // Only for *Unsafe APIs that intentionally collapse validation failures to `undefined`.
        // Do not wrap code that needs to preserve exception details.
        try {
            return fn.apply(null, args);
        }
        catch (e) { }
    };
}
function checksum(len, fn) {
    anumber(len);
    // Reject degenerate zero-byte checksums up front so callers don't accidentally
    // build a no-op checksum stage.
    if (len <= 0)
        throw new RangeError(`checksum length must be positive: ${len}`);
    afn(fn);
    const _fn = fn;
    // Uses the first `len` bytes of fn(data) in both directions.
    // Current call sites rely on `len > 0` and checksum functions that return at least that many bytes.
    return {
        encode(data) {
            abytes(data);
            const sum = _fn(data).slice(0, len);
            const res = new Uint8Array(data.length + len);
            res.set(data);
            res.set(sum, data.length);
            return res;
        },
        decode(data) {
            abytes(data);
            const payload = data.slice(0, -len);
            const oldChecksum = data.slice(-len);
            const newChecksum = _fn(payload).slice(0, len);
            for (let i = 0; i < len; i++)
                if (newChecksum[i] !== oldChecksum[i])
                    throw new Error('Invalid checksum');
            return payload;
        },
    };
}
// RFC 4648 aka RFC 3548
// ---------------------
/**
 * base16 encoding from RFC 4648.
 * This codec uses RFC 4648 Table 5's uppercase alphabet directly.
 * RFC 4648 §8 calls base16 "case-insensitive hex encoding", but we intentionally do not case-fold decode input here.
 * Use `hex` for case-insensitive hex decoding.
 * @example
 * ```js
 * base16.encode(Uint8Array.from([0x12, 0xab]));
 * // => '12AB'
 * ```
 */
const base16 = /* @__PURE__ */ freeze(() => bytesChain(radix2(4), alphabet('0123456789ABCDEF')));
/**
 * base32 encoding from RFC 4648. Has padding.
 * RFC 4648 §6 Table 3 uses uppercase letters, and RFC 4648 §3.4 allows applications to choose
 * upper- or lowercase alphabets. We keep the published uppercase table and do not case-fold decode input.
 * Use `base32nopad` for unpadded version.
 * Also check out `base32hex`, `base32hexnopad`, `base32crockford`.
 * @example
 * ```js
 * base32.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'CKVQ===='
 * base32.decode('CKVQ====');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base32 = /* @__PURE__ */ freeze(() => bytesChain(radix2(5), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'), padding(5)));
/**
 * base32 encoding from RFC 4648. No padding.
 * This variant inherits RFC 4648 base32's uppercase table and intentionally does not case-fold decode input.
 * Use `base32` for padded version.
 * Also check out `base32hex`, `base32hexnopad`, `base32crockford`.
 * @example
 * ```js
 * base32nopad.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'CKVQ'
 * base32nopad.decode('CKVQ');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base32nopad = /* @__PURE__ */ freeze(() => bytesChain(radix2(5), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')));
/**
 * base32 encoding from RFC 4648. Padded. Compared to ordinary `base32`, slightly different alphabet.
 * RFC 4648 §7 Table 4 uses uppercase letters, and we intentionally keep that table without case-folding decode input.
 * Use `base32hexnopad` for unpadded version.
 * @example
 * ```js
 * base32hex.encode(Uint8Array.from([0x12, 0xab]));
 * // => '2ALG===='
 * base32hex.decode('2ALG====');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base32hex = /* @__PURE__ */ freeze(() => bytesChain(radix2(5), alphabet('0123456789ABCDEFGHIJKLMNOPQRSTUV'), padding(5)));
/**
 * base32 encoding from RFC 4648. No padding. Compared to ordinary `base32`, slightly different alphabet.
 * This variant inherits RFC 4648 base32hex's uppercase table and intentionally does not case-fold decode input.
 * Use `base32hex` for padded version.
 * @example
 * ```js
 * base32hexnopad.encode(Uint8Array.from([0x12, 0xab]));
 * // => '2ALG'
 * base32hexnopad.decode('2ALG');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base32hexnopad = /* @__PURE__ */ freeze(() => bytesChain(radix2(5), alphabet('0123456789ABCDEFGHIJKLMNOPQRSTUV')));
const BASE32_CROCKFORD_ASCII = /^[\x00-\x7f]*$/;
/**
 * base32 encoding from RFC 4648. Doug Crockford's version.
 * See {@link https://www.crockford.com/base32.html | Douglas Crockford's Base32}.
 * @example
 * ```js
 * base32crockford.encode(Uint8Array.from([0x12, 0xab]));
 * // => '2ANG'
 * base32crockford.decode('2ANG');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base32crockford = /* @__PURE__ */ freeze(() => bytesChain(radix2(5), alphabet('0123456789ABCDEFGHJKMNPQRSTVWXYZ'), normalize((s) => {
    astr('base32crockford.decode', s);
    const upper = s.toUpperCase();
    if (s !== upper && !BASE32_CROCKFORD_ASCII.test(s))
        throw new Error('base32crockford.decode: ASCII expected');
    return upper.replace(/O/g, '0').replace(/[IL]/g, '1');
})));
// Built-in base64 conversion https://caniuse.com/mdn-javascript_builtins_uint8array_frombase64
// Require both directions before taking the native fast path, so base64/base64url don't mix native and JS behavior.
// prettier-ignore
const hasBase64Builtin = /* @__PURE__ */ (() => typeof Uint8Array.from([]).toBase64 === 'function' &&
    typeof Uint8Array.fromBase64 === 'function')();
// Native `Uint8Array.fromBase64()` accepts these ASCII whitespace chars.
// Reject them first so the native base64 path still follows RFC 4648 §3.3.
// ASCII whitespace is U+0009 TAB, U+000A LF, U+000C FF, U+000D CR, or U+0020 SPACE
const ASCII_WHITESPACE = /[\t\n\f\r ]/;
const decodeBase64Builtin = (s, isUrl) => {
    astr('base64', s);
    const alphabet = isUrl ? 'base64url' : 'base64';
    // Per spec, .fromBase64 already throws on any other non-alphabet symbols except ASCII whitespace
    // And checking just for whitespace makes decoding about 3x faster than a full range check.
    // lastChunkHandling: 'strict' rejects loose tails and non-zero pad bits so native decoding stays canonical.
    if (s.length > 0 && ASCII_WHITESPACE.test(s))
        throw new Error('invalid base64');
    return Uint8Array.fromBase64(s, { alphabet, lastChunkHandling: 'strict' });
};
/** base64 from RFC 4648. Padded. Pure JS version */
const base64Fallback = /* @__PURE__ */ freeze(() => bytesChain(radix2(6), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'), padding(6)));
/** base64url from RFC 4648. Padded. Pure JS version */
const base64urlFallback = /* @__PURE__ */ freeze(() => bytesChain(radix2(6), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'), padding(6)));
/**
 * base64 from RFC 4648. Padded.
 * Alternative variants: `base64nopad`, `base64url`, `base64urlnopad`.
 * Utilizes native `Uint8Array.fromBase64` builtin, otherwise falls back to `base64fallback` when it's unavailable.
 * @example
 * ```js
 * base64.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'Eqs='
 * base64.decode('Eqs=');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
// prettier-ignore
const base64 = /* @__PURE__ */ freeze(() => hasBase64Builtin ? {
    encode(b) { abytes(b); return b.toBase64(); },
    decode(s) { return decodeBase64Builtin(s, false); },
} : base64Fallback);
/**
 * base64 from RFC 4648. No padding.
 * Use `base64` for padded version.
 * @example
 * ```js
 * base64nopad.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'Eqs'
 * base64nopad.decode('Eqs');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base64nopad = /* @__PURE__ */ freeze(() => bytesChain(radix2(6), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/')));
/**
 * base64 from RFC 4648, using URL-safe alphabet. Padded.
 * Use `base64urlnopad` for unpadded version.
 * Falls back to built-in function, when available.
 * @example
 * ```js
 * base64url.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'Eqs='
 * base64url.decode('Eqs=');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
// prettier-ignore
const base64url = /* @__PURE__ */ freeze(() => hasBase64Builtin ? {
    encode(b) { abytes(b); return b.toBase64({ alphabet: 'base64url' }); },
    decode(s) { return decodeBase64Builtin(s, true); },
} : base64urlFallback);
/**
 * base64 from RFC 4648, using URL-safe alphabet. No padding.
 * Use `base64url` for padded version.
 * @example
 * ```js
 * base64urlnopad.encode(Uint8Array.from([0x12, 0xab]));
 * // => 'Eqs'
 * base64urlnopad.decode('Eqs');
 * // => Uint8Array.from([0x12, 0xab])
 * ```
 */
const base64urlnopad = /* @__PURE__ */ freeze(() => bytesChain(radix2(6), alphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_')));
// baseN radix code (base58, base36)
// ---------------------------------
// Base conversion 256 <-> BASE done on 16-bit limbs, five baseN digits (one divmod by
// BASE**5) per pass, ~10x fewer inner-loop iterations than digit-at-a-time conversion.
// Exactness: every intermediate is a non-negative integer below 2**53, so float64
// arithmetic (including Math.floor of the quotients) is exact for any GROUP = BASE**5 < 2**30:
// - encode: carry * 2**16 + limb < BASE**5 * 2**16 < 2**46
// - decode: limb * BASE**5 + carry < 2**16 * BASE**5 + 2**30 < 2**46
// Still O(n^2) overall like any positional-base conversion — see the base58 DoS note.
// GROUP literals (not `BASE ** 5`) so bundlers can drop unused coders as dead code.
const B58_GROUP = 656356768; // 58**5 < 2**30
const B36_GROUP = 60466176; // 36**5 < 2**26
const RADIX_BASE_N_MAX_LENGTH = 65536;
const BASE_N_MAX_BYTES = 2048;
const BASE_N_MAX_CHARS = 4096;
const radixBaseN = (BASE, GROUP) => ({
    encode: (bytes) => {
        abytes(bytes);
        const blen = bytes.length;
        if (blen === 0)
            return new Uint8Array(0);
        if (blen >= RADIX_BASE_N_MAX_LENGTH)
            throw new Error('invalid length');
        // Leading zero bytes map 1:1 to leading zero digits (at most blen-1 explicit zeros;
        // an all-zero value still contributes one digit below).
        let zeros = 0;
        while (zeros < blen - 1 && bytes[zeros] === 0)
            zeros++;
        // Pack big-endian 16-bit limbs; odd length makes the top limb a single byte.
        const nlimbs = Math.ceil(blen / 2);
        const limbs = new Uint16Array(nlimbs);
        const odd = blen & 1;
        if (odd)
            limbs[0] = bytes[0];
        for (let i = odd, j = odd; i < blen; i += 2, j++)
            limbs[j] = (bytes[i] << 8) | bytes[i + 1];
        // Repeated divmod by BASE**5; each pass emits one 5-digit group, least significant
        // first. No carry-overflow guard like convertRadix had: that one faced arbitrary
        // caller-chosen bases, while these bounds are static and proven exact above.
        const groups = [];
        let pos = 0; // limbs before pos are known zero
        while (pos < nlimbs) {
            let carry = 0;
            for (let i = pos; i < nlimbs; i++) {
                const cur = carry * 0x10000 + limbs[i];
                const q = Math.floor(cur / GROUP);
                carry = cur - q * GROUP;
                limbs[i] = q;
                if (q === 0 && i === pos)
                    pos++;
            }
            groups.push(carry);
        }
        // The top group is nonzero unless the whole value is zero, so total significant
        // digit count is 5 per full group plus the top group's own width. (Writing 5 digits
        // per group and trimming via subarray is smaller code, but the offset view slows
        // encode ~25% and base58xmr 2x — measured.)
        const top = groups.length - 1;
        let sig = top * 5;
        for (let v = groups[top];; v = Math.floor(v / BASE)) {
            sig++;
            if (v < BASE)
                break;
        }
        const res = new Uint8Array(zeros + sig); // leading zero digits are already 0
        let j = res.length - 1;
        for (let g = 0; g < top; g++) {
            let v = groups[g];
            for (let k = 0; k < 5; k++) {
                res[j--] = v % BASE;
                v = Math.floor(v / BASE);
            }
        }
        for (let v = groups[top]; j >= zeros; v = Math.floor(v / BASE))
            res[j--] = v % BASE;
        return res;
    },
    decode: (digits) => {
        abytes(digits);
        const dlen = digits.length;
        if (dlen === 0)
            return new Uint8Array(0);
        if (dlen >= RADIX_BASE_N_MAX_LENGTH)
            throw new Error('invalid length');
        let zeros = 0;
        while (zeros < dlen - 1 && digits[zeros] === 0)
            zeros++;
        // Multiply-accumulate 16-bit limbs (little-endian, `used` live) group by group,
        // most significant group first; the first group may be shorter than 5 digits, and
        // its BASE**group factor falls out of the digit fold.
        const limbs = new Uint16Array(Math.ceil((dlen * 6) / 16) + 1);
        let used = 0;
        let i = 0;
        let group = dlen % 5 || 5;
        while (i < dlen) {
            let gval = 0;
            let factor = 1;
            for (const end = i + group; i < end; i++) {
                const d = digits[i];
                // Unreachable through the public chain (alphabet emits digits < BASE); guards
                // internal misuse from silently corrupting output.
                if (d >= BASE)
                    throw new Error(`invalid integer: ${d}`);
                gval = gval * BASE + d;
                factor *= BASE;
            }
            group = 5;
            let carry = gval;
            for (let k = 0; k < used; k++) {
                const cur = limbs[k] * factor + carry;
                carry = Math.floor(cur / 0x10000);
                limbs[k] = cur - carry * 0x10000;
            }
            for (; carry > 0; carry = Math.floor(carry / 0x10000))
                limbs[used++] = carry % 0x10000;
        }
        // used === 0 means the value is zero: it still contributes one byte, like a lone
        // zero digit does.
        const valueBytes = used === 0 ? 1 : used * 2 - (limbs[used - 1] < 256 ? 1 : 0);
        const res = new Uint8Array(zeros + valueBytes); // leading zero bytes are already 0
        let j = res.length - 1;
        for (let k = 0; k < used; k++) {
            const limb = limbs[k];
            res[j--] = limb & 0xff;
            if (j >= zeros)
                res[j--] = limb >> 8;
        }
        return res;
    },
});
const genBaseN = (radix, abc) => {
    const letters = alphabet(abc);
    return {
        encode(bytes) {
            abytes(bytes);
            if (bytes.length > BASE_N_MAX_BYTES)
                throw new Error('invalid length');
            return letters.encode(radix.encode(bytes));
        },
        decode(str) {
            astr('baseN.decode', str);
            if (str.length > BASE_N_MAX_CHARS)
                throw new Error('invalid length');
            return radix.decode(letters.decode(str));
        },
    };
};
const radix58 = /* @__PURE__ */ radixBaseN(58, B58_GROUP);
/**
 * base36: lowercase alphanumeric, big-endian positional (multibase `k` payload,
 * used by e.g. IPNS/CID addresses). Leading zero bytes map to leading `0` digits.
 * Quadratic (O(n^2)) - so, can't be used on large inputs.
 * @example
 * ```js
 * const text = base36.encode(Uint8Array.from([0, 1, 2]));
 * base36.decode(text);
 * // => Uint8Array.from([0, 1, 2])
 * ```
 */
const base36 = /* @__PURE__ */ freeze(() => genBaseN(radixBaseN(36, B36_GROUP), '0123456789abcdefghijklmnopqrstuvwxyz'));
const genBase58 = (abc) => genBaseN(radix58, abc);
/**
 * base58: base64 without ambigous characters +, /, 0, O, I, l.
 * Quadratic (O(n^2)) - so, can't be used on large inputs.
 * @example
 * ```js
 * const text = base58.encode(Uint8Array.from([0, 1, 2]));
 * base58.decode(text);
 * // => Uint8Array.from([0, 1, 2])
 * ```
 */
const base58 = /* @__PURE__ */ freeze(() => genBase58('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'));
/**
 * base58: flickr version. Check out `base58`.
 * @example
 * Round-trip bytes with the Flickr alphabet.
 * ```ts
 * const text = base58flickr.encode(Uint8Array.from([0, 1, 2]));
 * base58flickr.decode(text);
 * ```
 */
const base58flickr = /* @__PURE__ */ freeze(() => genBase58('123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'));
/**
 * base58: XRP version. Check out `base58`.
 * @example
 * Round-trip bytes with the XRP alphabet.
 * ```ts
 * const text = base58xrp.encode(Uint8Array.from([0, 1, 2]));
 * base58xrp.decode(text);
 * ```
 */
const base58xrp = /* @__PURE__ */ freeze(() => genBase58('rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz'));
// Data len (index) -> encoded block len.
// Monero pads each 1..8-byte block to this fixed base58 width so decode can recover the tail length.
const XMR_BLOCK_LEN = [0, 2, 3, 5, 6, 7, 9, 10, 11];
/**
 * base58: XMR version. Check out `base58`.
 * Done in 8-byte blocks (which equals 11 chars in decoding). Last (non-full) block padded with '1' to size in XMR_BLOCK_LEN.
 * Block encoding significantly reduces quadratic complexity of base58.
 * @example
 * Round-trip bytes with the Monero block codec.
 * ```ts
 * const text = base58xmr.encode(Uint8Array.from([0, 1, 2]));
 * base58xmr.decode(text);
 * ```
 */
const base58xmr = /* @__PURE__ */ freeze(() => ({
    encode(data) {
        abytes(data);
        let res = '';
        for (let i = 0; i < data.length; i += 8) {
            const block = data.subarray(i, i + 8);
            res += base58.encode(block).padStart(XMR_BLOCK_LEN[block.length], '1');
        }
        return res;
    },
    decode(str) {
        astr('base58xmr.decode', str);
        const strLen = str.length;
        // Only the last block may be short, and only to one of the XMR_BLOCK_LEN widths —
        // so the output length is known up front and blocks write into place. Growing a
        // number[] via concat per block was quadratic; this keeps decode linear like the
        // block encoding always intended.
        const tailChars = strLen % 11;
        const tailBytes = tailChars === 0 ? 0 : XMR_BLOCK_LEN.indexOf(tailChars);
        if (tailBytes === -1)
            throw new Error(`base58xmr: invalid block length ${tailChars}`);
        const res = new Uint8Array(Math.floor(strLen / 11) * 8 + tailBytes);
        let w = 0;
        for (let i = 0; i < strLen; i += 11) {
            const slice = str.slice(i, i + 11);
            const blockLen = slice.length === 11 ? 8 : tailBytes;
            const block = base58.decode(slice);
            for (let j = 0; j < block.length - blockLen; j++) {
                if (block[j] !== 0)
                    throw new Error('base58xmr: wrong padding');
            }
            for (let j = block.length - blockLen; j < block.length; j++)
                res[w++] = block[j];
        }
        return res;
    },
}));
/**
 * Method, which creates base58check encoder.
 * Requires function, calculating sha256.
 * Callers must include any version bytes in `data`; this helper only applies the
 * 4-byte double-SHA256 checksum used by Bitcoin Base58Check.
 * @param sha256 - Function used to calculate the checksum hash.
 * @returns base58check codec using 4 checksum bytes.
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Create a base58check codec from a SHA-256 implementation.
 * ```ts
 * import { createBase58check } from '@scure/base';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const coder = createBase58check(sha256);
 * coder.encode(Uint8Array.from([1, 2, 3]));
 * ```
 */
const createBase58check = (sha256) => {
    // Validate the hash function at construction time so wrong inputs fail before returning a coder.
    afn(sha256);
    const _sha256 = sha256;
    return bytesChain(checksum(4, (data) => _sha256(_sha256(data))), base58);
};
/**
 * Use `createBase58check` instead.
 * @deprecated Use {@link createBase58check} instead.
 * Callers must include any version bytes in `data`; this alias keeps the same
 * 4-byte double-SHA256 checksum behavior as `createBase58check`.
 * @param sha256 - Function used to calculate the checksum hash.
 * @returns base58check codec using 4 checksum bytes.
 * @example
 * Create a base58check codec with the deprecated alias.
 * ```ts
 * import { base58check } from '@scure/base';
 * import { sha256 } from '@noble/hashes/sha2.js';
 * const coder = base58check(sha256);
 * coder.encode(Uint8Array.from([1, 2, 3]));
 * ```
 */
const base58check = createBase58check;
// BIP 173 character table.
// Callers adapt the public number[] words API to Uint8Array at the edges (wordsToU8 below):
// feeding number[] into alphabet.encode would work at runtime, but it turns the shared
// hot loop polymorphic and measurably slows the RFC 4648 codecs using the same literal.
const BECH_ALPHABET = /* @__PURE__ */ alphabet('qpzry9x8gf2tvdw0s3jn54khce6mua7l');
const BECH_UPPERCASE_PRINTABLE = /^[\x21-\x60\x7b-\x7e]+$/;
function assertBech32Printable(label, value) {
    for (let i = 0; i < value.length; i++) {
        const c = value.charCodeAt(i);
        if (c < 33 || c > 126)
            throw new Error(`${label}: printable ASCII expected`);
    }
}
// Range-checks while packing: a plain copy would silently wrap out-of-range words
// (256 -> 0 would encode to a valid letter). Same message the old slow alphabet threw.
function wordsToU8(words) {
    const len = words.length;
    const res = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        const w = words[i];
        if (w < 0 || w >= 32)
            throw new Error(`alphabet.encode: invalid digit ${w}`);
        res[i] = w;
    }
    return res;
}
// BIP 173 `bech32_polymod` GEN coefficients.
const POLYMOD_GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
// BIP 173 step split: this applies the polymod state transition before callers xor in the next 5-bit value.
function bech32Polymod(pre) {
    const b = pre >> 25;
    let chk = (pre & 0x1ffffff) << 5;
    for (let i = 0; i < POLYMOD_GENERATORS.length; i++) {
        if (((b >> i) & 1) === 1)
            chk ^= POLYMOD_GENERATORS[i];
    }
    return chk;
}
function bechChecksum(prefix, words, encodingConst = 1) {
    const len = prefix.length;
    let chk = 1;
    for (let i = 0; i < len; i++) {
        const c = prefix.charCodeAt(i);
        if (c < 33 || c > 126)
            throw new Error(`Invalid prefix (${prefix})`);
        chk = bech32Polymod(chk) ^ (c >> 5);
    }
    chk = bech32Polymod(chk);
    for (let i = 0; i < len; i++)
        chk = bech32Polymod(chk) ^ (prefix.charCodeAt(i) & 0x1f);
    for (let v of words)
        chk = bech32Polymod(chk) ^ v;
    for (let i = 0; i < 6; i++)
        chk = bech32Polymod(chk);
    // BIP 173/BIP 350: xor the final checksum constant, then emit the 30-bit state as six 5-bit symbols.
    chk ^= encodingConst;
    const sum = new Uint8Array(6);
    for (let i = 0; i < 6; i++)
        sum[i] = (chk >>> (5 * (5 - i))) & 31;
    return BECH_ALPHABET.encode(sum);
}
function genBech32(encoding) {
    // BIP 173 uses final xor constant 1; BIP 350 swaps in 0x2bc830a3 for Bech32m.
    const ENCODING_CONST = encoding === 'bech32' ? 1 : 0x2bc830a3;
    // Public API words are number[], so adapt the fast radix2's Uint8Array protocol at the edge.
    const _words = radix2(5);
    const toWords = (from) => {
        abytes(from);
        // Dedicated 8->5 regrouping (radix2(5).encode semantics) writing the public number[]
        // directly; encode-into-Uint8Array plus a copy loop measurably regressed this hot path.
        const len = from.length;
        const res = new Array(Math.ceil((len * 8) / 5));
        let carry = 0;
        let pos = 0;
        let j = 0;
        for (let i = 0; i < len; i++) {
            // No carry cleanup needed: stale bits sit above pos and every extraction (including
            // the tail below) masks with `& 31`, so they never reach the output. Masking carry
            // here measurably slowed the loop.
            carry = (carry << 8) | from[i];
            pos += 8;
            for (; pos >= 5; pos -= 5)
                res[j++] = (carry >> (pos - 5)) & 31;
        }
        if (pos > 0)
            res[j] = (carry << (5 - pos)) & 31;
        return res;
    };
    const fromWords = (to) => {
        anumArr('radix2.decode', to);
        // Range-check while packing into the byte buffer: a plain copy would silently
        // truncate out-of-range words. Rejecting negatives is a deliberate fix — the old
        // convertRadix2 path silently corrupted output for them.
        const len = to.length;
        const digits = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            const w = to[i];
            if (w < 0 || w >= 32)
                throw new Error(`convertRadix2: invalid word=${w}`);
            digits[i] = w;
        }
        return _words.decode(digits);
    };
    const fromWordsUnsafe = unsafeWrapper(fromWords);
    function encode(prefix, words, limit = 90) {
        astr('bech32.encode prefix', prefix);
        if (limit !== false)
            anumber(limit, 'limit');
        if (isBytes(words))
            words = u8ToNumArr(words);
        anumArr('bech32.encode', words);
        const plen = prefix.length;
        if (plen === 0)
            throw new TypeError(`Invalid prefix length ${plen}`);
        // Total output is hrp + `1` separator + payload words + 6 checksum chars.
        const actualLength = plen + 7 + words.length;
        if (limit !== false && actualLength > limit)
            throw new TypeError(`Length ${actualLength} exceeds limit ${limit}`);
        assertBech32Printable('bech32.encode prefix', prefix);
        const lowered = prefix.toLowerCase();
        const sum = bechChecksum(lowered, words, ENCODING_CONST);
        return `${lowered}1${BECH_ALPHABET.encode(wordsToU8(words))}${sum}`;
    }
    function decode(str, limit = 90) {
        astr('bech32.decode input', str);
        if (limit !== false)
            anumber(limit, 'limit');
        const slen = str.length;
        // Minimum length is 1-char hrp + `1` separator + 6-char checksum.
        if (slen < 8 || (limit !== false && slen > limit))
            throw new TypeError(`invalid string length ${slen}, expected (8..${limit})`);
        // don't allow mixed case
        const lowered = str.toLowerCase();
        if (str !== lowered) {
            // Case folding is the only way a non-ASCII input can become valid: unchanged
            // characters are rejected by the prefix and alphabet checks below.
            if (!BECH_UPPERCASE_PRINTABLE.test(str)) {
                assertBech32Printable('bech32.decode input', str);
                throw new Error(`mixed-case string not allowed`);
            }
        }
        const sepIndex = lowered.lastIndexOf('1');
        if (sepIndex === 0 || sepIndex === -1)
            throw new Error(`invalid separator "1"`);
        const prefix = lowered.slice(0, sepIndex);
        const data = lowered.slice(sepIndex + 1);
        if (data.length < 6)
            throw new Error('invalid data length');
        const digits = BECH_ALPHABET.decode(data);
        const words = u8ToNumArr(digits, digits.length - 6);
        const sum = bechChecksum(prefix, words, ENCODING_CONST);
        if (!data.endsWith(sum))
            throw new Error(`Invalid checksum in ${str}`);
        return { prefix, words };
    }
    const decodeUnsafe = unsafeWrapper(decode);
    function decodeToBytes(str, limit = 90) {
        const { prefix, words } = decode(str, limit);
        return {
            prefix,
            words,
            bytes: fromWords(words),
        };
    }
    function encodeFromBytes(prefix, bytes) {
        // Keep the convenience wrapper on encode()'s default 90-char cap; custom limits should call encode(prefix, toWords(bytes), limit).
        return encode(prefix, toWords(bytes));
    }
    return {
        encode,
        decode,
        encodeFromBytes,
        decodeToBytes,
        decodeUnsafe,
        fromWords,
        fromWordsUnsafe,
        toWords,
    };
}
/**
 * bech32 from BIP 173. Operates on words.
 * For high-level helpers, check out {@link https://github.com/paulmillr/scure-btc-signer | scure-btc-signer}.
 * @example
 * Convert bytes to words, encode them, then decode back.
 * ```ts
 * const words = bech32.toWords(Uint8Array.from([1, 2, 3]));
 * const text = bech32.encode('bc', words);
 * bech32.decode(text);
 * ```
 */
const bech32 = /* @__PURE__ */ freeze(() => genBech32('bech32'));
/**
 * bech32m from BIP 350. Operates on words.
 * It was to mitigate `bech32` weaknesses.
 * For high-level helpers, check out {@link https://github.com/paulmillr/scure-btc-signer | scure-btc-signer}.
 * @example
 * Convert bytes to words, encode them with bech32m, then decode back.
 * ```ts
 * const words = bech32m.toWords(Uint8Array.from([1, 2, 3]));
 * const text = bech32m.encode('bc', words);
 * bech32m.decode(text);
 * ```
 */
const bech32m = /* @__PURE__ */ freeze(() => genBech32('bech32m'));
/**
 * ASCII-to-byte decoder. Rejects non-ASCII text and bytes instead of doing UTF-8 replacement.
 * Method names follow `BytesCoder`, so `encode(bytes)` returns a string and `decode(string)` returns bytes.
 * @example
 * ```js
 * const b = ascii.decode("ABC"); // => new Uint8Array([ 65, 66, 67 ])
 * const str = ascii.encode(b); // "ABC"
 * ```
 */
const ascii = /* @__PURE__ */ freeze(() => ({
    encode(data) {
        abytes(data);
        for (let i = 0; i < data.length; i++) {
            const byte = data[i];
            // ASCII is 7-bit; reject bytes outside 0x00..0x7f instead of silently widening to
            // Latin-1/UTF-8. Validating up front keeps the error position exact while the
            // string itself is built in bulk (~3x faster at 1KB than per-char concat).
            if (byte > 127)
                throw new RangeError(`non-ASCII byte ${byte} at ${i}`);
        }
        return charcodesToString(data);
    },
    decode(str) {
        if (typeof str !== 'string')
            throw new TypeError('ascii string expected, got ' + typeof str);
        const res = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i++) {
            // Indexed access is much faster than Uint8Array.from(str, mapFn) here and keeps
            // exact error positions.
            const charCode = str.charCodeAt(i);
            if (charCode > 127)
                throw new RangeError(`non-ASCII char "${str[i]}" (${charCode}) at ${i}`);
            res[i] = charCode;
        }
        return res;
    },
}));
const _isWellFormedShim = (str) => {
    // encodeURI rejects malformed UTF-16, giving a compact fallback that matches native
    // isWellFormed on our tests/fuzz corpus.
    try {
        return encodeURI(str) !== null;
    }
    catch {
        return false;
    }
};
const _isWellFormed = /* @__PURE__ */ (() => 
// Pick the native check once so utf8.decode doesn't re-probe String.prototype on every call.
typeof ''.isWellFormed === 'function'
    ? (str) => str.isWellFormed()
    : _isWellFormedShim)();
// This fallback stays small because strict UTF-8 only needs fatal decoding plus well-formed
// UTF-16 checks, not the replacement, streaming, or legacy-encoding behavior of full platform
// text codecs.
const utf8err = (i) => new TypeError(`invalid utf8 at byte ${i}`);
const utf8Fallback = /* @__PURE__ */ freeze(() => ({
    encode(data) {
        abytes(data);
        let res = '';
        for (let i = 0; i < data.length;) {
            const a = data[i++];
            if (a < 0b1000_0000) {
                res += String.fromCharCode(a);
                continue;
            }
            if (a < 0b1100_0010 || i >= data.length)
                throw utf8err(i - 1);
            const b = data[i++];
            if ((b & 0b1100_0000) !== 0b1000_0000)
                throw utf8err(i - 1);
            let cp = ((a & 0b0001_1111) << 6) | (b & 0b0011_1111);
            if (a >= 0b1110_0000) {
                if (i >= data.length)
                    throw utf8err(i - 1);
                const c = data[i++];
                if ((c & 0b1100_0000) !== 0b1000_0000 ||
                    (a === 0b1110_0000 && b < 0b1010_0000) ||
                    (a === 0xed && b >= 0b1010_0000))
                    throw utf8err(i - 1);
                cp = ((a & 0b0000_1111) << 12) | ((b & 0b0011_1111) << 6) | (c & 0b0011_1111);
                if (a >= 0b1111_0000) {
                    if (i >= data.length)
                        throw utf8err(i - 1);
                    const d = data[i++];
                    if (a > 0b1111_0100 ||
                        (d & 0b1100_0000) !== 0b1000_0000 ||
                        (a === 0b1111_0000 && b < 0b1001_0000) ||
                        (a === 0b1111_0100 && b >= 0b1001_0000))
                        throw utf8err(i - 1);
                    cp =
                        ((a & 7) << 18) |
                            ((b & 0b0011_1111) << 12) |
                            ((c & 0b0011_1111) << 6) |
                            (d & 0b0011_1111);
                }
            }
            if (cp < 0x10000)
                res += String.fromCharCode(cp);
            else {
                cp -= 0x10000;
                res += String.fromCharCode((cp >> 10) + 0xd800, (cp & 0x3ff) + 0xdc00);
            }
        }
        return res;
    },
    decode(str) {
        astr('utf8', str);
        if (!_isWellFormed(str))
            throw new TypeError('utf8 expected well-formed string');
        // Direct Uint8Array writes are much faster than number[] + Uint8Array.from on Hermes and
        // large Node inputs.
        const res = new Uint8Array(str.length * 3);
        let pos = 0;
        for (let i = 0; i < str.length; i++) {
            let c = str.charCodeAt(i);
            if (c < 0b1000_0000) {
                res[pos++] = c;
                continue;
            }
            if (c >= 0xd800 && c <= 0xdfff) {
                const d = str.charCodeAt(++i);
                c = 0x10000 + ((c - 0xd800) << 10) + d - 0xdc00;
            }
            if (c >= 0x10000) {
                res[pos++] = (c >> 18) | 0b1111_0000;
                res[pos++] = ((c >> 12) & 0b0011_1111) | 0b1000_0000;
            }
            else if (c >= 0x800)
                res[pos++] = (c >> 12) | 0b1110_0000;
            else
                res[pos++] = (c >> 6) | 0b1100_0000;
            if (c >= 0x800)
                res[pos++] = ((c >> 6) & 0b0011_1111) | 0b1000_0000;
            res[pos++] = (c & 0b0011_1111) | 0b1000_0000;
        }
        return res.subarray(0, pos);
    },
}));
/**
 * Strict UTF-8-to-byte decoder. Uses built-in TextDecoder / TextEncoder when available.
 * Method names follow `BytesCoder`, so `encode(bytes)` returns a string and
 * `decode(string)` returns bytes.
 * `encode(bytes)` requires Uint8Array input, preserves an explicit leading BOM, and
 *   throws on invalid UTF-8 bytes.
 * `decode(string)` requires a primitive string and throws on malformed UTF-16 strings with
 *   lone surrogates.
 * @example
 * ```js
 * const b = utf8.decode("hey"); // => new Uint8Array([ 104, 101, 121 ])
 * const str = utf8.encode(b); // "hey"
 * ```
 */
const utf8 = /* @__PURE__ */ freeze(() => {
    let _utf8Encoder;
    let _utf8Decoder;
    const utf8Builtin = {
        // ignoreBOM preserves an explicit leading U+FEFF;
        // fatal rejects invalid UTF-8 bytes instead of replacing them.
        encode(data) {
            abytes(data);
            return (_utf8Decoder || (_utf8Decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }))).decode(data);
        },
        decode(str) {
            astr('utf8', str);
            if (!_isWellFormed(str))
                throw new TypeError('utf8 expected well-formed string');
            return (_utf8Encoder || (_utf8Encoder = new TextEncoder())).encode(str);
        },
    };
    return {
        // Select each direction once at module init, since
        // TextEncoder and TextDecoder can exist independently.
        encode: typeof TextDecoder === 'function' ? utf8Builtin.encode : utf8Fallback.encode,
        decode: typeof TextEncoder === 'function' ? utf8Builtin.decode : utf8Fallback.decode,
    };
});
/** Lowercase hex with case-insensitive decoding. Pure JS version. */
const hexFallback = /* @__PURE__ */ freeze(() => bytesChain(radix2(4), 
// Case-insensitive decode via table aliases instead of a toLowerCase pass.
alphabet('0123456789abcdef', { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e', F: 'f' }), normalize((s) => {
    // astr first: same non-string message as the native path, and no `s.length`
    // access on null / undefined while building the error.
    astr('hex', s);
    if (s.length % 2 !== 0)
        throw new TypeError(`hex.decode: odd-length string (${s.length})`);
    return s;
})));
// Keep internal parity probes behind a test-only export.
const __TESTS = /* @__PURE__ */ freeze(() => ({
    alphabet: alphabet,
    base64Fallback: base64Fallback,
    base64urlFallback: base64urlFallback,
    hexFallback: hexFallback,
    radix2: radix2,
    radix58: radix58,
    checksum: checksum,
    utf8Fallback: utf8Fallback,
    _isWellFormedShim: _isWellFormedShim,
}));
// Built-in hex conversion https://caniuse.com/mdn-javascript_builtins_uint8array_fromhex
// prettier-ignore
const hasHexBuiltin = /* @__PURE__ */ (() => 
// Require both directions before enabling the native hex path so encode/decode stay symmetric.
typeof Uint8Array.from([]).toHex === 'function' &&
    typeof Uint8Array.fromHex === 'function')();
// prettier-ignore
const hexBuiltin = {
    // Keep local type guards so the native path preserves library-level input errors.
    // Native toHex emits lowercase hex, matching the fallback alphabet and Node's hex strings.
    encode(data) { abytes(data); return data.toHex(); },
    // Native fromHex accepts either hex case and rejects odd-length / non-hex syntax.
    decode(s) { astr('hex', s); return Uint8Array.fromHex(s); },
};
/**
 * hex string decoder. Uses built-in function, when available.
 * Lowercase codec; unlike `base16`, this variant accepts either hex case and emits lowercase.
 * @example
 * ```js
 * const b = hex.decode("0102ff"); // => new Uint8Array([ 1, 2, 255 ])
 * const str = hex.encode(b); // "0102ff"
 * ```
 */
const hex = /* @__PURE__ */ freeze(() => hasHexBuiltin ? hexBuiltin : hexFallback);

return { base16, base32, base32nopad, base32hex, base32hexnopad, base32crockford, base64, base64nopad, base64url, base64urlnopad, base36, base58, base58flickr, base58xrp, base58xmr, createBase58check, base58check, bech32, bech32m, ascii, utf8, __TESTS, hex };
  })();
  // --- scure-bip39-2.5.0/wordlists/english.js ---
  const _english = (function () {
/** English BIP39 wordlist. */
const wordlist = /* @__PURE__ */ Object.freeze(`abandon
ability
able
about
above
absent
absorb
abstract
absurd
abuse
access
accident
account
accuse
achieve
acid
acoustic
acquire
across
act
action
actor
actress
actual
adapt
add
addict
address
adjust
admit
adult
advance
advice
aerobic
affair
afford
afraid
again
age
agent
agree
ahead
aim
air
airport
aisle
alarm
album
alcohol
alert
alien
all
alley
allow
almost
alone
alpha
already
also
alter
always
amateur
amazing
among
amount
amused
analyst
anchor
ancient
anger
angle
angry
animal
ankle
announce
annual
another
answer
antenna
antique
anxiety
any
apart
apology
appear
apple
approve
april
arch
arctic
area
arena
argue
arm
armed
armor
army
around
arrange
arrest
arrive
arrow
art
artefact
artist
artwork
ask
aspect
assault
asset
assist
assume
asthma
athlete
atom
attack
attend
attitude
attract
auction
audit
august
aunt
author
auto
autumn
average
avocado
avoid
awake
aware
away
awesome
awful
awkward
axis
baby
bachelor
bacon
badge
bag
balance
balcony
ball
bamboo
banana
banner
bar
barely
bargain
barrel
base
basic
basket
battle
beach
bean
beauty
because
become
beef
before
begin
behave
behind
believe
below
belt
bench
benefit
best
betray
better
between
beyond
bicycle
bid
bike
bind
biology
bird
birth
bitter
black
blade
blame
blanket
blast
bleak
bless
blind
blood
blossom
blouse
blue
blur
blush
board
boat
body
boil
bomb
bone
bonus
book
boost
border
boring
borrow
boss
bottom
bounce
box
boy
bracket
brain
brand
brass
brave
bread
breeze
brick
bridge
brief
bright
bring
brisk
broccoli
broken
bronze
broom
brother
brown
brush
bubble
buddy
budget
buffalo
build
bulb
bulk
bullet
bundle
bunker
burden
burger
burst
bus
business
busy
butter
buyer
buzz
cabbage
cabin
cable
cactus
cage
cake
call
calm
camera
camp
can
canal
cancel
candy
cannon
canoe
canvas
canyon
capable
capital
captain
car
carbon
card
cargo
carpet
carry
cart
case
cash
casino
castle
casual
cat
catalog
catch
category
cattle
caught
cause
caution
cave
ceiling
celery
cement
census
century
cereal
certain
chair
chalk
champion
change
chaos
chapter
charge
chase
chat
cheap
check
cheese
chef
cherry
chest
chicken
chief
child
chimney
choice
choose
chronic
chuckle
chunk
churn
cigar
cinnamon
circle
citizen
city
civil
claim
clap
clarify
claw
clay
clean
clerk
clever
click
client
cliff
climb
clinic
clip
clock
clog
close
cloth
cloud
clown
club
clump
cluster
clutch
coach
coast
coconut
code
coffee
coil
coin
collect
color
column
combine
come
comfort
comic
common
company
concert
conduct
confirm
congress
connect
consider
control
convince
cook
cool
copper
copy
coral
core
corn
correct
cost
cotton
couch
country
couple
course
cousin
cover
coyote
crack
cradle
craft
cram
crane
crash
crater
crawl
crazy
cream
credit
creek
crew
cricket
crime
crisp
critic
crop
cross
crouch
crowd
crucial
cruel
cruise
crumble
crunch
crush
cry
crystal
cube
culture
cup
cupboard
curious
current
curtain
curve
cushion
custom
cute
cycle
dad
damage
damp
dance
danger
daring
dash
daughter
dawn
day
deal
debate
debris
decade
december
decide
decline
decorate
decrease
deer
defense
define
defy
degree
delay
deliver
demand
demise
denial
dentist
deny
depart
depend
deposit
depth
deputy
derive
describe
desert
design
desk
despair
destroy
detail
detect
develop
device
devote
diagram
dial
diamond
diary
dice
diesel
diet
differ
digital
dignity
dilemma
dinner
dinosaur
direct
dirt
disagree
discover
disease
dish
dismiss
disorder
display
distance
divert
divide
divorce
dizzy
doctor
document
dog
doll
dolphin
domain
donate
donkey
donor
door
dose
double
dove
draft
dragon
drama
drastic
draw
dream
dress
drift
drill
drink
drip
drive
drop
drum
dry
duck
dumb
dune
during
dust
dutch
duty
dwarf
dynamic
eager
eagle
early
earn
earth
easily
east
easy
echo
ecology
economy
edge
edit
educate
effort
egg
eight
either
elbow
elder
electric
elegant
element
elephant
elevator
elite
else
embark
embody
embrace
emerge
emotion
employ
empower
empty
enable
enact
end
endless
endorse
enemy
energy
enforce
engage
engine
enhance
enjoy
enlist
enough
enrich
enroll
ensure
enter
entire
entry
envelope
episode
equal
equip
era
erase
erode
erosion
error
erupt
escape
essay
essence
estate
eternal
ethics
evidence
evil
evoke
evolve
exact
example
excess
exchange
excite
exclude
excuse
execute
exercise
exhaust
exhibit
exile
exist
exit
exotic
expand
expect
expire
explain
expose
express
extend
extra
eye
eyebrow
fabric
face
faculty
fade
faint
faith
fall
false
fame
family
famous
fan
fancy
fantasy
farm
fashion
fat
fatal
father
fatigue
fault
favorite
feature
february
federal
fee
feed
feel
female
fence
festival
fetch
fever
few
fiber
fiction
field
figure
file
film
filter
final
find
fine
finger
finish
fire
firm
first
fiscal
fish
fit
fitness
fix
flag
flame
flash
flat
flavor
flee
flight
flip
float
flock
floor
flower
fluid
flush
fly
foam
focus
fog
foil
fold
follow
food
foot
force
forest
forget
fork
fortune
forum
forward
fossil
foster
found
fox
fragile
frame
frequent
fresh
friend
fringe
frog
front
frost
frown
frozen
fruit
fuel
fun
funny
furnace
fury
future
gadget
gain
galaxy
gallery
game
gap
garage
garbage
garden
garlic
garment
gas
gasp
gate
gather
gauge
gaze
general
genius
genre
gentle
genuine
gesture
ghost
giant
gift
giggle
ginger
giraffe
girl
give
glad
glance
glare
glass
glide
glimpse
globe
gloom
glory
glove
glow
glue
goat
goddess
gold
good
goose
gorilla
gospel
gossip
govern
gown
grab
grace
grain
grant
grape
grass
gravity
great
green
grid
grief
grit
grocery
group
grow
grunt
guard
guess
guide
guilt
guitar
gun
gym
habit
hair
half
hammer
hamster
hand
happy
harbor
hard
harsh
harvest
hat
have
hawk
hazard
head
health
heart
heavy
hedgehog
height
hello
helmet
help
hen
hero
hidden
high
hill
hint
hip
hire
history
hobby
hockey
hold
hole
holiday
hollow
home
honey
hood
hope
horn
horror
horse
hospital
host
hotel
hour
hover
hub
huge
human
humble
humor
hundred
hungry
hunt
hurdle
hurry
hurt
husband
hybrid
ice
icon
idea
identify
idle
ignore
ill
illegal
illness
image
imitate
immense
immune
impact
impose
improve
impulse
inch
include
income
increase
index
indicate
indoor
industry
infant
inflict
inform
inhale
inherit
initial
inject
injury
inmate
inner
innocent
input
inquiry
insane
insect
inside
inspire
install
intact
interest
into
invest
invite
involve
iron
island
isolate
issue
item
ivory
jacket
jaguar
jar
jazz
jealous
jeans
jelly
jewel
job
join
joke
journey
joy
judge
juice
jump
jungle
junior
junk
just
kangaroo
keen
keep
ketchup
key
kick
kid
kidney
kind
kingdom
kiss
kit
kitchen
kite
kitten
kiwi
knee
knife
knock
know
lab
label
labor
ladder
lady
lake
lamp
language
laptop
large
later
latin
laugh
laundry
lava
law
lawn
lawsuit
layer
lazy
leader
leaf
learn
leave
lecture
left
leg
legal
legend
leisure
lemon
lend
length
lens
leopard
lesson
letter
level
liar
liberty
library
license
life
lift
light
like
limb
limit
link
lion
liquid
list
little
live
lizard
load
loan
lobster
local
lock
logic
lonely
long
loop
lottery
loud
lounge
love
loyal
lucky
luggage
lumber
lunar
lunch
luxury
lyrics
machine
mad
magic
magnet
maid
mail
main
major
make
mammal
man
manage
mandate
mango
mansion
manual
maple
marble
march
margin
marine
market
marriage
mask
mass
master
match
material
math
matrix
matter
maximum
maze
meadow
mean
measure
meat
mechanic
medal
media
melody
melt
member
memory
mention
menu
mercy
merge
merit
merry
mesh
message
metal
method
middle
midnight
milk
million
mimic
mind
minimum
minor
minute
miracle
mirror
misery
miss
mistake
mix
mixed
mixture
mobile
model
modify
mom
moment
monitor
monkey
monster
month
moon
moral
more
morning
mosquito
mother
motion
motor
mountain
mouse
move
movie
much
muffin
mule
multiply
muscle
museum
mushroom
music
must
mutual
myself
mystery
myth
naive
name
napkin
narrow
nasty
nation
nature
near
neck
need
negative
neglect
neither
nephew
nerve
nest
net
network
neutral
never
news
next
nice
night
noble
noise
nominee
noodle
normal
north
nose
notable
note
nothing
notice
novel
now
nuclear
number
nurse
nut
oak
obey
object
oblige
obscure
observe
obtain
obvious
occur
ocean
october
odor
off
offer
office
often
oil
okay
old
olive
olympic
omit
once
one
onion
online
only
open
opera
opinion
oppose
option
orange
orbit
orchard
order
ordinary
organ
orient
original
orphan
ostrich
other
outdoor
outer
output
outside
oval
oven
over
own
owner
oxygen
oyster
ozone
pact
paddle
page
pair
palace
palm
panda
panel
panic
panther
paper
parade
parent
park
parrot
party
pass
patch
path
patient
patrol
pattern
pause
pave
payment
peace
peanut
pear
peasant
pelican
pen
penalty
pencil
people
pepper
perfect
permit
person
pet
phone
photo
phrase
physical
piano
picnic
picture
piece
pig
pigeon
pill
pilot
pink
pioneer
pipe
pistol
pitch
pizza
place
planet
plastic
plate
play
please
pledge
pluck
plug
plunge
poem
poet
point
polar
pole
police
pond
pony
pool
popular
portion
position
possible
post
potato
pottery
poverty
powder
power
practice
praise
predict
prefer
prepare
present
pretty
prevent
price
pride
primary
print
priority
prison
private
prize
problem
process
produce
profit
program
project
promote
proof
property
prosper
protect
proud
provide
public
pudding
pull
pulp
pulse
pumpkin
punch
pupil
puppy
purchase
purity
purpose
purse
push
put
puzzle
pyramid
quality
quantum
quarter
question
quick
quit
quiz
quote
rabbit
raccoon
race
rack
radar
radio
rail
rain
raise
rally
ramp
ranch
random
range
rapid
rare
rate
rather
raven
raw
razor
ready
real
reason
rebel
rebuild
recall
receive
recipe
record
recycle
reduce
reflect
reform
refuse
region
regret
regular
reject
relax
release
relief
rely
remain
remember
remind
remove
render
renew
rent
reopen
repair
repeat
replace
report
require
rescue
resemble
resist
resource
response
result
retire
retreat
return
reunion
reveal
review
reward
rhythm
rib
ribbon
rice
rich
ride
ridge
rifle
right
rigid
ring
riot
ripple
risk
ritual
rival
river
road
roast
robot
robust
rocket
romance
roof
rookie
room
rose
rotate
rough
round
route
royal
rubber
rude
rug
rule
run
runway
rural
sad
saddle
sadness
safe
sail
salad
salmon
salon
salt
salute
same
sample
sand
satisfy
satoshi
sauce
sausage
save
say
scale
scan
scare
scatter
scene
scheme
school
science
scissors
scorpion
scout
scrap
screen
script
scrub
sea
search
season
seat
second
secret
section
security
seed
seek
segment
select
sell
seminar
senior
sense
sentence
series
service
session
settle
setup
seven
shadow
shaft
shallow
share
shed
shell
sheriff
shield
shift
shine
ship
shiver
shock
shoe
shoot
shop
short
shoulder
shove
shrimp
shrug
shuffle
shy
sibling
sick
side
siege
sight
sign
silent
silk
silly
silver
similar
simple
since
sing
siren
sister
situate
six
size
skate
sketch
ski
skill
skin
skirt
skull
slab
slam
sleep
slender
slice
slide
slight
slim
slogan
slot
slow
slush
small
smart
smile
smoke
smooth
snack
snake
snap
sniff
snow
soap
soccer
social
sock
soda
soft
solar
soldier
solid
solution
solve
someone
song
soon
sorry
sort
soul
sound
soup
source
south
space
spare
spatial
spawn
speak
special
speed
spell
spend
sphere
spice
spider
spike
spin
spirit
split
spoil
sponsor
spoon
sport
spot
spray
spread
spring
spy
square
squeeze
squirrel
stable
stadium
staff
stage
stairs
stamp
stand
start
state
stay
steak
steel
stem
step
stereo
stick
still
sting
stock
stomach
stone
stool
story
stove
strategy
street
strike
strong
struggle
student
stuff
stumble
style
subject
submit
subway
success
such
sudden
suffer
sugar
suggest
suit
summer
sun
sunny
sunset
super
supply
supreme
sure
surface
surge
surprise
surround
survey
suspect
sustain
swallow
swamp
swap
swarm
swear
sweet
swift
swim
swing
switch
sword
symbol
symptom
syrup
system
table
tackle
tag
tail
talent
talk
tank
tape
target
task
taste
tattoo
taxi
teach
team
tell
ten
tenant
tennis
tent
term
test
text
thank
that
theme
then
theory
there
they
thing
this
thought
three
thrive
throw
thumb
thunder
ticket
tide
tiger
tilt
timber
time
tiny
tip
tired
tissue
title
toast
tobacco
today
toddler
toe
together
toilet
token
tomato
tomorrow
tone
tongue
tonight
tool
tooth
top
topic
topple
torch
tornado
tortoise
toss
total
tourist
toward
tower
town
toy
track
trade
traffic
tragic
train
transfer
trap
trash
travel
tray
treat
tree
trend
trial
tribe
trick
trigger
trim
trip
trophy
trouble
truck
true
truly
trumpet
trust
truth
try
tube
tuition
tumble
tuna
tunnel
turkey
turn
turtle
twelve
twenty
twice
twin
twist
two
type
typical
ugly
umbrella
unable
unaware
uncle
uncover
under
undo
unfair
unfold
unhappy
uniform
unique
unit
universe
unknown
unlock
until
unusual
unveil
update
upgrade
uphold
upon
upper
upset
urban
urge
usage
use
used
useful
useless
usual
utility
vacant
vacuum
vague
valid
valley
valve
van
vanish
vapor
various
vast
vault
vehicle
velvet
vendor
venture
venue
verb
verify
version
very
vessel
veteran
viable
vibrant
vicious
victory
video
view
village
vintage
violin
virtual
virus
visa
visit
visual
vital
vivid
vocal
voice
void
volcano
volume
vote
voyage
wage
wagon
wait
walk
wall
walnut
want
warfare
warm
warrior
wash
wasp
waste
water
wave
way
wealth
weapon
wear
weasel
weather
web
wedding
weekend
weird
welcome
west
wet
whale
what
wheat
wheel
when
where
whip
whisper
wide
width
wife
wild
will
win
window
wine
wing
wink
winner
winter
wire
wisdom
wise
wish
witness
wolf
woman
wonder
wood
wool
word
work
world
worry
worth
wrap
wreck
wrestle
wrist
write
wrong
yard
year
yellow
you
young
youth
zebra
zero
zone
zoo`.split('\n'));

return { wordlist };
  })();
  // --- scure-bip39-2.5.0/index.js ---
  const _bip39 = (function () {
/*! scure-bip39 - MIT License (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com) */
const { pbkdf2, pbkdf2Async } = _pbkdf2;
const { sha256, sha512 } = _sha2;
const { abytes, anumber, randomBytes } = _utils;
const { pbkdf2: pbkdf2web, sha512: sha512web } = _webcrypto;
// Japanese wordlist
// The canonical BIP-39 Japanese wordlist starts with あいこくしん.
// Use that sentinel so generated phrases use U+3000 ideographic spaces.
const isJapanese = (wordlist) => wordlist[0] === '\u3042\u3044\u3053\u304f\u3057\u3093';
// JavaScript strings can contain unpaired UTF-16 surrogates, which cannot be encoded as UTF-8.
function isWellFormedUnicode(value) {
    for (let i = 0; i < value.length; i++) {
        const current = value.charCodeAt(i);
        if (current >= 0xd800 && current <= 0xdbff) {
            if (i + 1 >= value.length)
                return false;
            const next = value.charCodeAt(++i);
            if (next < 0xdc00 || next > 0xdfff)
                return false;
        }
        else if (current >= 0xdc00 && current <= 0xdfff) {
            return false;
        }
    }
    return true;
}
// Normalization replaces equivalent sequences of characters
// so that any two texts that are equivalent will be reduced
// to the same sequence of code points, called the normal form of the original text.
// https://tonsky.me/blog/unicode/#why-is-a----
// BIP-39 requires UTF-8 NFKD for localized wordlists and mnemonic sentences.
// It also applies NFKD to the "mnemonic" + passphrase salt.
function nfkd(str) {
    if (typeof str !== 'string')
        throw new TypeError('invalid mnemonic type: ' + typeof str);
    if (!isWellFormedUnicode(str))
        throw new TypeError('expected well-formed Unicode string');
    return str.normalize('NFKD');
}
// BIP-39 mnemonics are consumed in NFKD form.
// They must contain 12, 15, 18, 21, or 24 words before checksum validation.
function normalize(str) {
    const norm = nfkd(str);
    const words = norm.split(' ');
    if (![12, 15, 18, 21, 24].includes(words.length))
        throw new Error('Invalid mnemonic');
    return { nfkd: norm, words };
}
// BIP-39 entropy payloads are 128-256 bits in 32-bit increments, i.e. 16/20/24/28/32 bytes.
function aentropy(ent) {
    abytes(ent);
    if (![16, 20, 24, 28, 32].includes(ent.length))
        throw new RangeError('invalid entropy length');
}
/**
 * Generate x random words. Uses Cryptographically-Secure Random Number Generator.
 * @param wordlist - Imported wordlist for a specific language.
 * @param strength - Mnemonic strength, from 128 to 256 bits.
 * @returns 12-24 word mnemonic phrase.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Generate a new English mnemonic.
 * ```ts
 * import { generateMnemonic } from '@scure/bip39';
 * import { wordlist } from '@scure/bip39/wordlists/english.js';
 * const mnemonic = generateMnemonic(wordlist, 128);
 * // 'legal winner thank year wave sausage worth useful legal winner thank yellow'
 * ```
 */
function generateMnemonic(wordlist, strength = 128) {
    anumber(strength);
    if (strength % 32 !== 0 || strength > 256)
        throw new RangeError('Invalid entropy');
    return entropyToMnemonic(randomBytes(strength / 8), wordlist);
}
// BIP-39 checksum is the first ENT/32 bits of SHA-256(entropy).
// Returned as a byte with checksum bits on the left and zeroes on the right.
const calcChecksum = (entropy) => {
    // Checksum is ent.length/4 bits long
    const bitsLeft = 8 - entropy.length / 4;
    // Zero rightmost "bitsLeft" bits in byte
    // For example: bitsLeft=4 val=10111101 -> 10110000
    return (sha256(entropy)[0] >> bitsLeft) << bitsLeft;
};
function awordlist(wordlist) {
    if (!Array.isArray(wordlist) || wordlist.length !== 2048 || typeof wordlist[0] !== 'string')
        throw new TypeError('Wordlist: expected array of 2048 strings');
    wordlist.forEach((i) => {
        if (typeof i !== 'string')
            throw new TypeError('wordlist: non-string element: ' + i);
        // Wordlists become mnemonic output, so apply the same lossless UTF-8 boundary as input phrases.
        if (!isWellFormedUnicode(i))
            throw new TypeError('wordlist: expected well-formed Unicode string');
    });
}
// BIP-39 appends checksum bits to entropy,
// then splits the bitstream into 11-bit indexes for a 2048-word list.
function encodeWords(entropy, wordlist) {
    awordlist(wordlist);
    const bytes = new Uint8Array(entropy.length + 1); // entropy || checksum byte
    bytes.set(entropy);
    bytes[entropy.length] = calcChecksum(entropy);
    const words = [];
    let carry = 0; // bit accumulator, holds < 19 bits
    let bits = 0;
    for (const byte of bytes) {
        carry = (carry << 8) | byte;
        bits += 8;
        if (bits >= 11) {
            bits -= 11;
            words.push(wordlist[(carry >>> bits) & 0x7ff]);
            carry &= (1 << bits) - 1;
        }
    }
    // Bits still in carry are the zero right bits of the checksum byte; drop them.
    return words;
}
// Reverse of encodeWords: repacks 11-bit indexes into bytes and verifies checksum.
function decodeWords(words, wordlist) {
    awordlist(wordlist);
    const entLen = (words.length / 3) * 4; // every 3 words hold 32 entropy bits + 1 checksum bit
    const bytes = new Uint8Array(entLen + 1); // entropy || checksum byte
    let carry = 0; // bit accumulator, holds < 19 bits
    let bits = 0;
    let pos = 0;
    for (const word of words) {
        const index = wordlist.indexOf(word);
        if (index === -1)
            throw new Error('Unknown word: ' + word);
        carry = (carry << 11) | index;
        bits += 11;
        while (bits >= 8) {
            bits -= 8;
            bytes[pos++] = (carry >>> bits) & 0xff;
        }
        carry &= (1 << bits) - 1;
    }
    // Left-align leftover checksum bits, matching calcChecksum output.
    if (bits > 0)
        bytes[pos] = carry << (8 - bits);
    const entropy = bytes.subarray(0, entLen);
    if (bytes[entLen] !== calcChecksum(entropy))
        throw new Error('Invalid checksum');
    return Uint8Array.from(entropy);
}
/**
 * Reversible: Converts mnemonic string to raw entropy in form of byte array.
 * @param mnemonic - 12-24 words.
 * @param wordlist - Imported wordlist for a specific language.
 * @returns Raw entropy bytes.
 * @throws If the mnemonic shape or checksum is invalid. {@link Error}
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Decode a mnemonic back into its original entropy bytes.
 * ```ts
 * import { mnemonicToEntropy } from '@scure/bip39';
 * import { wordlist } from '@scure/bip39/wordlists/english.js';
 * const mnem = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
 * const entropy = mnemonicToEntropy(mnem, wordlist);
 * // Produces the original 16-byte entropy payload.
 * new Uint8Array([
 *   0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f,
 *   0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f
 * ])
 * ```
 */
function mnemonicToEntropy(mnemonic, wordlist) {
    const { words } = normalize(mnemonic);
    const entropy = decodeWords(words, wordlist);
    aentropy(entropy);
    return entropy;
}
/**
 * Reversible: Converts raw entropy in form of byte array to mnemonic string.
 * @param entropy - Byte array.
 * @param wordlist - Imported wordlist for a specific language.
 * @returns 12-24 words.
 * @throws On wrong argument types. {@link TypeError}
 * @throws On wrong argument ranges or values. {@link RangeError}
 * @example
 * Convert raw entropy into an English mnemonic.
 * ```ts
 * import { entropyToMnemonic } from '@scure/bip39';
 * import { wordlist } from '@scure/bip39/wordlists/english.js';
 * const ent = new Uint8Array([
 *   0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f,
 *   0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f
 * ]);
 * const mnemonic = entropyToMnemonic(ent, wordlist);
 * // 'legal winner thank year wave sausage worth useful legal winner thank yellow'
 * ```
 */
function entropyToMnemonic(entropy, wordlist) {
    aentropy(entropy);
    const words = encodeWords(entropy, wordlist);
    return words.join(isJapanese(wordlist) ? '\u3000' : ' ');
}
/**
 * Validates mnemonic for being 12-24 words contained in `wordlist`.
 * @param mnemonic - 12-24 words.
 * @param wordlist - Imported wordlist for a specific language.
 * @returns `true` when mnemonic checksum and words are valid.
 * @example
 * Validate one English mnemonic.
 * ```ts
 * import { validateMnemonic } from '@scure/bip39';
 * import { wordlist } from '@scure/bip39/wordlists/english.js';
 * const ok = validateMnemonic(
 *   'legal winner thank year wave sausage worth useful legal winner thank yellow',
 *   wordlist
 * );
 * // => true
 * ```
 */
function validateMnemonic(mnemonic, wordlist) {
    try {
        mnemonicToEntropy(mnemonic, wordlist);
    }
    catch (e) {
        return false;
    }
    return true;
}
// BIP-39 salts PBKDF2 with the UTF-8 NFKD string "mnemonic" + passphrase.
const psalt = (passphrase) => {
    if (typeof passphrase !== 'string')
        throw new TypeError('invalid passphrase type: ' + typeof passphrase);
    return nfkd('mnemonic' + passphrase);
};
/**
 * Irreversible: Uses KDF to derive 64 bytes of key data from mnemonic + optional password.
 * @param mnemonic - 12-24 words.
 * @param passphrase - String that will additionally protect the key.
 * @returns 64 bytes of key data.
 * @throws If the mnemonic shape is invalid. {@link Error}
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Derive a seed from a mnemonic with the async PBKDF2 helper.
 * ```ts
 * const mnem = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
 * const seed = await mnemonicToSeed(mnem, 'password');
 * // => new Uint8Array([...64 bytes])
 * ```
 */
// BIP-39 seed derivation is independent from mnemonic generation.
// These helpers normalize the phrase but do not verify checksum or wordlist membership.
function mnemonicToSeed(mnemonic, passphrase = '') {
    return pbkdf2Async(sha512, normalize(mnemonic).nfkd, psalt(passphrase), {
        c: 2048,
        dkLen: 64,
    });
}
/**
 * Irreversible: Uses KDF to derive 64 bytes of key data from mnemonic + optional password.
 * @param mnemonic - 12-24 words.
 * @param passphrase - String that will additionally protect the key.
 * @returns 64 bytes of key data.
 * @throws If the mnemonic shape is invalid. {@link Error}
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Derive a seed from a mnemonic with the sync PBKDF2 helper.
 * ```ts
 * const mnem = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
 * const seed = mnemonicToSeedSync(mnem, 'password');
 * // => new Uint8Array([...64 bytes])
 * ```
 */
function mnemonicToSeedSync(mnemonic, passphrase = '') {
    return pbkdf2(sha512, normalize(mnemonic).nfkd, psalt(passphrase), {
        c: 2048,
        dkLen: 64,
    });
}
/**
 * Uses native, built-in functionality, provided by globalThis.crypto.
 * Irreversible: Uses KDF to derive 64 bytes of key data from mnemonic + optional password.
 * @param mnemonic - 12-24 words.
 * @param passphrase - String that will additionally protect the key.
 * @returns 64 bytes of key data.
 * @throws If the mnemonic shape is invalid. {@link Error}
 * @throws On wrong argument types. {@link TypeError}
 * @example
 * Derive a seed with the native WebCrypto PBKDF2 helper.
 * ```ts
 * const mnem = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
 * const seed = await mnemonicToSeedWebcrypto(mnem, 'password');
 * // => new Uint8Array([...64 bytes])
 * ```
 */
function mnemonicToSeedWebcrypto(mnemonic, passphrase = '') {
    return pbkdf2web(sha512web, normalize(mnemonic).nfkd, psalt(passphrase), {
        c: 2048,
        dkLen: 64,
    });
}

return { generateMnemonic, mnemonicToEntropy, entropyToMnemonic, validateMnemonic, mnemonicToSeed, mnemonicToSeedSync, mnemonicToSeedWebcrypto };
  })();
  // --- scure-bip32-2.5.0/index.js ---
  const _bip32 = (function () {
/**
 * BIP32 hierarchical deterministic (HD) wallets over secp256k1.
 * @module
 * @example
 * ```js
 * import { HDKey } from "@scure/bip32";
 * import { sha256 } from '@noble/hashes/sha2.js';
 * import { randomBytes } from '@noble/hashes/utils.js';
 * const seed = randomBytes(32);
 * const root = HDKey.fromMasterSeed(seed);
 * const base58key = root.privateExtendedKey;
 * const restored = HDKey.fromExtendedKey(base58key);
 * const fromJson = HDKey.fromJSON({ xpriv: base58key });
 * const child = fromJson.derive("m/0/2147483647'/1");
 * const msgHash = sha256(new TextEncoder().encode('hello scure-bip32'));
 *
 * // props
 * [root.depth, root.index, root.chainCode];
 * [restored.privateKey, restored.publicKey];
 * const sig = child.sign(msgHash);
 * child.verify(msgHash, sig);
 * ```
 */
/*! scure-bip32 - MIT License (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com) */
const { secp256k1: secp } = _secpCurve;
const { hmac } = _hmac;
const { ripemd160 } = _legacy;
const { sha256, sha512 } = _sha2;
const { abytes, concatBytes, createView } = _utils;
const { createBase58check } = _base;
const Point = /* @__PURE__ */ (() => secp.Point)();
const Fn = /* @__PURE__ */ (() => Point.Fn)();
const base58check = /* @__PURE__ */ createBase58check(sha256);
const MASTER_SECRET = /* @__PURE__ */ (() => {
    return Uint8Array.from('Bitcoin seed'.split(''), (char) => char.charCodeAt(0));
})();
const BITCOIN_VERSIONS = { private: 0x0488ade4, public: 0x0488b21e };
/** Hardened child index offset from BIP32. */
const HARDENED_OFFSET = 0x80000000;
const MAX_DEPTH = 0xff;
const hash160 = (data) => ripemd160(sha256(data));
const fromU32 = (data) => createView(data).getUint32(0, false);
const toU32 = (n, title = 'number') => {
    if (typeof n !== 'number')
        throw new TypeError(`"${title}" expected number, got type=${typeof n}`);
    if (!Number.isSafeInteger(n) || n < 0 || n > 2 ** 32 - 1)
        throw new RangeError(`"${title}" expected integer in range 0..2**32-1, got ${n}`);
    const buf = new Uint8Array(4);
    createView(buf).setUint32(0, n, false);
    return buf;
};
const validateVersions = (versions, title = 'versions') => {
    if (!(typeof versions === 'object' && versions !== null))
        throw new Error('versions must be an object');
    toU32(versions.private, `${title}.private`);
    toU32(versions.public, `${title}.public`);
    return versions;
};
/**
 * HDKey from BIP32
 * @param opt - Node fields used to construct one HDKey instance.
 * @example
 * ```js
 * import { HDKey } from '@scure/bip32';
 * import { randomBytes } from '@noble/hashes/utils.js';
 *
 * const seed = randomBytes(32);
 * const root = HDKey.fromMasterSeed(seed);
 * const account0 = root.derive("m/0/1'");
 * account0.publicKey;
 * ```
 */
class HDKey {
    get fingerprint() {
        if (!this._pubHash) {
            throw new Error('No publicKey set!');
        }
        return fromU32(this._pubHash);
    }
    get identifier() {
        return this._pubHash ? Uint8Array.from(this._pubHash) : undefined;
    }
    get pubKeyHash() {
        return this._pubHash ? Uint8Array.from(this._pubHash) : undefined;
    }
    get privateKey() {
        return this._privateKey ? Uint8Array.from(this._privateKey) : null;
    }
    get publicKey() {
        return this._publicKey ? Uint8Array.from(this._publicKey) : null;
    }
    get chainCode() {
        return this._chainCode ? Uint8Array.from(this._chainCode) : null;
    }
    get privateExtendedKey() {
        const priv = this._privateKey;
        if (!priv) {
            throw new Error('No private key');
        }
        return base58check.encode(this.serialize(this.versions.private, concatBytes(Uint8Array.of(0), priv)));
    }
    get publicExtendedKey() {
        if (!this._publicKey) {
            throw new Error('No public key');
        }
        return base58check.encode(this.serialize(this.versions.public, this._publicKey));
    }
    static fromMasterSeed(seed, versions = BITCOIN_VERSIONS) {
        abytes(seed);
        versions = validateVersions(versions);
        if (8 * seed.length < 128 || 8 * seed.length > 512) {
            throw new RangeError('HDKey: seed length must be between 128 and 512 bits; 256 bits is advised, got ' +
                seed.length);
        }
        const I = hmac(sha512, MASTER_SECRET, seed);
        const privateKey = I.slice(0, 32);
        const chainCode = I.slice(32);
        return new HDKey({ versions, chainCode, privateKey });
    }
    static fromExtendedKey(base58key, versions = BITCOIN_VERSIONS) {
        versions = validateVersions(versions);
        // => version(4) || depth(1) || fingerprint(4) || index(4) || chain(32) || key(33)
        const keyBuffer = base58check.decode(base58key);
        if (keyBuffer.length !== 78) {
            throw new Error(`HDKey: invalid extended key length: expected 78 bytes, got ${keyBuffer.length}`);
        }
        const keyView = createView(keyBuffer);
        const version = keyView.getUint32(0, false);
        const opt = {
            versions,
            depth: keyBuffer[4],
            parentFingerprint: keyView.getUint32(5, false),
            index: keyView.getUint32(9, false),
            chainCode: keyBuffer.slice(13, 45),
        };
        const key = keyBuffer.slice(45);
        const isPriv = key[0] === 0;
        if (version !== versions[isPriv ? 'private' : 'public']) {
            throw new Error('Version mismatch');
        }
        if (isPriv) {
            return new HDKey({ ...opt, privateKey: key.slice(1) });
        }
        else {
            return new HDKey({ ...opt, publicKey: key });
        }
    }
    static fromJSON(json) {
        return HDKey.fromExtendedKey('xpriv' in json ? json.xpriv : json.xpub);
    }
    versions;
    depth = 0;
    index = 0;
    parentFingerprint = 0;
    _chainCode = null;
    _privateKey;
    _publicKey;
    _pubHash;
    constructor(opt) {
        if (!opt || typeof opt !== 'object') {
            throw new Error('HDKey.constructor must not be called directly');
        }
        const depth = opt.depth ?? 0;
        const index = opt.index ?? 0;
        const parentFingerprint = opt.parentFingerprint ?? 0;
        if (!Number.isSafeInteger(depth) || depth < 0 || depth > MAX_DEPTH) {
            throw new RangeError('HDKey: depth must be an integer in range 0..255');
        }
        toU32(index, 'index');
        toU32(parentFingerprint, 'parentFingerprint');
        if (depth === 0 && (index !== 0 || parentFingerprint !== 0)) {
            throw new Error('HDKey: zero depth with non-zero index/parent fingerprint');
        }
        this.versions = opt.versions ? validateVersions(opt.versions) : BITCOIN_VERSIONS;
        this.depth = depth;
        if (opt.chainCode)
            abytes(opt.chainCode, 32);
        this._chainCode = opt.chainCode ? Uint8Array.from(opt.chainCode) : null;
        this.index = index;
        this.parentFingerprint = parentFingerprint;
        if (opt.publicKey && opt.privateKey) {
            throw new Error('HDKey: publicKey and privateKey at same time.');
        }
        if (opt.privateKey) {
            if (!secp.utils.isValidSecretKey(opt.privateKey))
                throw new Error('Invalid private key');
            // Don't alias caller-owned secret buffers.
            this._privateKey = Uint8Array.from(opt.privateKey);
            this._publicKey = secp.getPublicKey(this._privateKey, true);
        }
        else if (opt.publicKey) {
            this._publicKey = Point.fromBytes(opt.publicKey).toBytes(true); // force compressed point
        }
        else {
            throw new Error('HDKey: no public or private key provided');
        }
        this._pubHash = hash160(this._publicKey);
    }
    derive(path) {
        if (!/^[mM]'?/.test(path)) {
            throw new Error('Path must start with "m" or "M"');
        }
        if (/^[mM]'?$/.test(path)) {
            return this;
        }
        const parts = path.replace(/^[mM]'?\//, '').split('/');
        if (parts.length > MAX_DEPTH - this.depth) {
            throw new Error('HDKey: path exceeds the serializable depth 255');
        }
        // tslint:disable-next-line
        let child = this;
        for (const c of parts) {
            const m = /^(\d+)('?)$/.exec(c);
            const m1 = m && m[1];
            if (!m || m.length !== 3 || typeof m1 !== 'string')
                throw new Error('invalid child index: ' + c);
            let idx = +m1;
            if (!Number.isSafeInteger(idx) || idx >= HARDENED_OFFSET) {
                throw new Error('Invalid index');
            }
            // hardened key
            if (m[2] === "'") {
                idx += HARDENED_OFFSET;
            }
            child = child.deriveChild(idx);
        }
        return child;
    }
    deriveChild(index) {
        return this._deriveChild(index);
    }
    /** Test-only implementation seam. Production callers must use deriveChild(). */
    _deriveChild(index, _I) {
        if (!this._publicKey || !this._chainCode) {
            throw new Error('No publicKey or chainCode set');
        }
        let data = toU32(index, 'index');
        if (index >= HARDENED_OFFSET) {
            // Hardened
            const priv = this._privateKey;
            if (!priv) {
                throw new Error('Could not derive hardened child key');
            }
            // Hardened child: 0x00 || ser256(kpar) || ser32(index)
            data = concatBytes(Uint8Array.of(0), priv, data);
        }
        else {
            // Normal child: serP(point(kpar)) || ser32(index)
            data = concatBytes(this._publicKey, data);
        }
        const out = _I || hmac(sha512, this._chainCode, data);
        abytes(out, 64);
        const childTweak = out.slice(0, 32);
        const chainCode = out.slice(32);
        const opt = {
            versions: this.versions,
            chainCode,
            depth: this.depth + 1,
            parentFingerprint: this.fingerprint,
            index,
        };
        // Fail early instead of re-trying different index
        if (opt.depth > MAX_DEPTH) {
            throw new Error('HDKey: depth exceeds the serializable value 255');
        }
        const retry = () => {
            // Public derivation cannot cross into the hardened index range.
            const maxIndex = this._privateKey ? 2 ** 32 - 1 : HARDENED_OFFSET - 1;
            if (index >= maxIndex) {
                throw new Error(`HDKey: cannot retry child derivation at index ${index}`);
            }
            return this.deriveChild(index + 1);
        };
        // Decode without reducing: BIP-32 requires a retry when parse256(I_L) >= n.
        const ctweak = Fn.fromBytes(childTweak, true);
        if (!Fn.isValid(ctweak))
            return retry();
        // I_L = 0 is valid unless it produces an invalid child below.
        if (this._privateKey) {
            const added = Fn.create(Fn.fromBytes(this._privateKey) + ctweak);
            if (!Fn.isValidNot0(added))
                return retry();
            opt.privateKey = Fn.toBytes(added);
        }
        else {
            const point = Point.fromBytes(this._publicKey);
            const added = ctweak === 0n ? point : point.add(Point.BASE.multiply(ctweak));
            // Cryptographically impossible: HMAC-SHA512 would need to produce the scalar -P.
            if (added.equals(Point.ZERO))
                return retry();
            opt.publicKey = added.toBytes(true);
        }
        return new HDKey(opt);
    }
    sign(hash) {
        if (!this._privateKey) {
            throw new Error('No privateKey set!');
        }
        abytes(hash, 32);
        return secp.sign(hash, this._privateKey, { prehash: false });
    }
    verify(hash, signature) {
        abytes(hash, 32);
        abytes(signature, 64);
        if (!this._publicKey) {
            throw new Error('No publicKey set!');
        }
        return secp.verify(signature, hash, this._publicKey, { prehash: false });
    }
    wipePrivateData() {
        if (this._privateKey) {
            this._privateKey.fill(0);
            this._privateKey = undefined;
        }
        return this;
    }
    // TODO(v3): Make automatic JSON serialization public-only so JSON.stringify cannot expose xpriv.
    toJSON() {
        return this.toPrivateJSON();
    }
    /**
     * Explicitly exports private key material. Treat the returned value as a secret.
     */
    toPrivateJSON() {
        return {
            xpriv: this.privateExtendedKey,
            xpub: this.publicExtendedKey,
        };
    }
    serialize(version, key) {
        if (!this._chainCode) {
            throw new Error('No chainCode set');
        }
        abytes(key, 33);
        // version(4) || depth(1) || fingerprint(4) || index(4) || chain(32) || key(33)
        return concatBytes(toU32(version, 'version'), new Uint8Array([this.depth]), toU32(this.parentFingerprint, 'parentFingerprint'), toU32(this.index, 'index'), this._chainCode, key);
    }
}

return { HARDENED_OFFSET, HDKey };
  })();

  window.LT = Object.assign(window.LT || {}, {
    _noble: Object.freeze({
      secp256k1: _secp,
      keccak_256: _sha3.keccak_256,
      bip39: _bip39,
      bip32: _bip32,
      english: _english.wordlist,
    }),
  });
  if (window.LT && LT.registerSource) LT.registerSource("vendor/noble-secp256k1-keccak.js", __lt_vendor_noble_secp256k1_keccak);
})();
