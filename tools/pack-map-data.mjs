/* EUS/tools/pack-map-data.mjs — lossless re-pack of hub/map/pkg/data rasters. */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { unpackLayer } from '../hub/map/engine/env-plain.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = join(ROOT, 'hub/map/pkg');
const ENV = join(PKG, 'data/env');
const ANCHOR = new Set([1, 4, 7, 10]);
const KINDS = ['left', 'up', 'avg', 'paeth', 'grad'];

function paethPred(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function predict(src, w, h, kind) {
  const n = w * h, bits16 = src.BYTES_PER_ELEMENT === 2, signed = src instanceof Int16Array;
  const out = signed ? new Int16Array(n) : bits16 ? new Uint16Array(n) : new Uint8Array(n);
  const mask = bits16 ? 0xffff : 0xff;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const left = x ? src[i - 1] : 0, up = y ? src[i - w] : 0, ul = x && y ? src[i - w - 1] : 0;
    let pred = 0;
    if (kind === 'left') pred = left;
    else if (kind === 'up') pred = up;
    else if (kind === 'avg') pred = (left + up) >> 1;
    else if (kind === 'paeth') pred = paethPred(left, up, ul);
    else if (kind === 'grad') pred = left + up - ul;
    const v = (src[i] - pred) & mask;
    out[i] = signed ? (v << 16) >> 16 : v;
  }
  return out;
}
function planes16(arr) {
  const n = arr.length, u = arr instanceof Uint16Array ? arr : new Uint16Array(arr.buffer, arr.byteOffset, n);
  const out = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) { out[i] = u[i] & 255; out[n + i] = u[i] >> 8; }
  return out;
}
function asBytes(a) { return Buffer.from(a.buffer, a.byteOffset, a.byteLength); }
function gz9(buf) { return gzipSync(buf, { level: 9 }); }

function typedRaw(buf, type) {
  const t = (type || 'u8').toLowerCase();
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  if (t === 'i16' || t === 'int16') return new Int16Array(ab);
  if (t === 'u16' || t === 'uint16') return new Uint16Array(ab);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function decodeElevLegacy(raw, w, h, spec) {
  const n = w * h;
  let codes = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), 0, Math.min(n, (raw.byteLength / 2) | 0));
  if (spec.predictor === 'left_up_avg') {
    const dec = new Int16Array(n);
    for (let y = 0; y < h; y++) {
      const ro = y * w, ru = (y - 1) * w;
      for (let x = 0; x < w; x++) {
        const i = ro + x;
        const left = x > 0 ? dec[ro + x - 1] : (y > 0 ? dec[ru + x] : 0);
        const up = y > 0 ? dec[ru + x] : left;
        const pred = (y === 0 && x === 0) ? 0 : ((left + up) >> 1);
        dec[i] = codes[i] + pred;
      }
    }
    codes = dec;
  }
  return codes;
}

function encodeLeftUpAvg(codes, w, h) {
  const n = w * h, out = new Int16Array(n);
  for (let y = 0; y < h; y++) {
    const ro = y * w, ru = (y - 1) * w;
    for (let x = 0; x < w; x++) {
      const i = ro + x;
      const left = x > 0 ? codes[ro + x - 1] : (y > 0 ? codes[ru + x] : 0);
      const up = y > 0 ? codes[ru + x] : left;
      const pred = (y === 0 && x === 0) ? 0 : ((left + up) >> 1);
      out[i] = codes[i] - pred;
    }
  }
  return out;
}

function decodeStored(name, spec, raw, prev) {
  if (spec.pack) {
    const arr = unpackLayer(raw, spec, prev);
    if (name === 'elev' && spec.predictor === 'left_up_avg') return decodeElevLegacy(asBytes(arr), spec.w, spec.h, spec);
    return arr;
  }
  if (name === 'elev' || name === 'climElev') return decodeElevLegacy(raw, spec.w, spec.h, spec);
  return typedRaw(raw, spec.type);
}

function candidates(arr, w, h, allowDelta, prev) {
  const bits16 = arr.BYTES_PER_ELEMENT === 2;
  const out = [{ pack: '', bytes: asBytes(arr) }];
  if (bits16) out.push({ pack: 'planes', bytes: planes16(arr) });
  for (const k of KINDS) {
    const p = predict(arr, w, h, k);
    out.push({ pack: k, bytes: asBytes(p) });
    if (bits16) out.push({ pack: k + '-planes', bytes: planes16(p) });
  }
  if (allowDelta && prev) {
    const d = new Uint8Array(arr.length);
    for (let i = 0; i < arr.length; i++) d[i] = (arr[i] - prev[i]) & 255;
    out.push({ pack: 'delta', bytes: d });
    for (const k of KINDS) out.push({ pack: 'delta-' + k, bytes: asBytes(predict(d, w, h, k)) });
  }
  return out;
}

function bestPack(arr, w, h, allowDelta, prev, keepBytes) {
  let best = { pack: null, gz: keepBytes, bytes: null };
  for (const c of candidates(arr, w, h, allowDelta, prev)) {
    const z = gz9(c.bytes);
    if (z.length < best.gz.length) best = { pack: c.pack, gz: z, bytes: c.bytes };
  }
  return best;
}

function minifyJsonFile(path) {
  const raw = readFileSync(path, 'utf8');
  const min = JSON.stringify(JSON.parse(raw));
  if (min.length < raw.length) writeFileSync(path, min);
  return { before: raw.length, after: Math.min(raw.length, min.length) };
}

const manPath = join(ENV, 'manifest.json');
const man = JSON.parse(readFileSync(manPath, 'utf8'));
const decoded = {};
const monthPrev = {};

for (const [name, spec] of Object.entries(man.layers)) {
  if (!spec.file || !spec.w) continue;
  const gz = readFileSync(join(ENV, spec.file));
  const raw = gunzipSync(gz);
  let prev = null;
  if (spec.pack && String(spec.pack).startsWith('delta')) {
    const m = +name.slice(-2);
    prev = decoded[name.slice(0, -2) + String(m - 1).padStart(2, '0')];
  }
  decoded[name] = decodeStored(name, spec, raw, prev);
}

const report = [];
for (const [name, spec] of Object.entries(man.layers)) {
  if (!spec.file || !spec.w) continue;
  const path = join(ENV, spec.file);
  const before = statSync(path).size;
  const arr = decoded[name];
  let chosen;
  if (name === 'elev') {
    const pred = encodeLeftUpAvg(arr, spec.w, spec.h);
    const plain = gz9(asBytes(pred));
    const pl = gz9(planes16(pred));
    if (pl.length < plain.length && pl.length < before) {
      chosen = { pack: 'planes', gz: pl };
      spec.predictor = 'left_up_avg';
    } else if (plain.length < before) chosen = { pack: '', gz: plain };
    else chosen = { pack: spec.pack || '', gz: readFileSync(path), keep: true };
  } else {
    const month = /^(temp|prec)_(\d\d)$/.exec(name);
    const m = month ? +month[2] : 0;
    const allowDelta = !!(month && m > 1 && !ANCHOR.has(m));
    const prev = allowDelta ? decoded[name.slice(0, -2) + String(m - 1).padStart(2, '0')] : null;
    const b = bestPack(arr, spec.w, spec.h, allowDelta, prev, readFileSync(path));
    chosen = b.pack == null ? { pack: spec.pack || '', gz: readFileSync(path), keep: true } : b;
  }
  if (!chosen.keep) {
    writeFileSync(path, chosen.gz);
    if (chosen.pack) spec.pack = chosen.pack; else delete spec.pack;
  }
  report.push({ name, before, after: statSync(path).size, pack: spec.pack || '' });
}

for (const [name, spec] of Object.entries(man.layers)) {
  if (!spec || typeof spec !== 'object') continue;
  delete spec.source; delete spec.url; delete spec.licence; delete spec.month;
}
delete man.climate;

writeFileSync(manPath, JSON.stringify(man));
minifyJsonFile(join(PKG, 'data/landmask.json'));
for (const f of readdirSync(join(PKG, 'lang'))) if (f.endsWith('.json')) minifyJsonFile(join(PKG, 'lang', f));
minifyJsonFile(join(PKG, 'cities.json'));

for (const r of report) console.log(r.name.padEnd(12), String(r.before).padStart(8), '->', String(r.after).padStart(8), r.pack);
console.log('packed', report.length, 'layers');
