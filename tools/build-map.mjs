/* EUS/hub/map/build.mjs — Self-contained EUS Map Engine Builder (single source of truth in EUS/hub/map).
 *
 * Bundles EUS/hub/map/{engine/*, tiles.mjs, names.mjs, weather.mjs, i18n.mjs, globe.mjs, ui.mjs}
 * into EUS/hub/map/pkg/engine.js and emits the lazy EUS/hub/map.js entry (~13 KB, zero boot cost).
 * Exposes `modules` on the lazy engine so installed map@1.1 consumers (e.g. games & 3D apps)
 * take Three.js and the full Earth engine directly from /hub/map without carrying a duplicate copy.
 *
 * Usage: node EUS/hub/map/build.mjs */

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, posix, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const TOOLS_DIR = resolve(dirname(fileURLToPath(import.meta.url)));
const HUB_DIR = resolve(TOOLS_DIR, '..', 'hub');
const MAP_DIR = join(HUB_DIR, 'map');
const PKG_DIR = join(MAP_DIR, 'pkg');

const IMPORT_MAP = {
  'three': 'engine/three.module.min.js',
};

function resolveModuleId(fromId, spec) {
  const clean = spec.split('?')[0].split('#')[0];
  if (clean.startsWith('node:')) return null;
  if (IMPORT_MAP[clean]) return IMPORT_MAP[clean];
  if (clean.startsWith('./') || clean.startsWith('../')) {
    const baseDir = fromId.includes('/') ? posix.dirname(fromId) : '.';
    return posix.normalize(posix.join(baseDir, clean));
  }
  if (clean.startsWith('/')) return clean.slice(1);
  return clean;
}

const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$';
const isIdPart = (c) => isIdStart(c) || (c >= '0' && c <= '9');
const REGEX_PREV_KW = new Set(['return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'else', 'do', 'yield', 'await']);

function skipWS(src, i) {
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') { i += 2; while (i < n && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    break;
  }
  return i;
}
function scanString(src, i) { const q = src[i++]; while (i < src.length) { if (src[i] === '\\') { i += 2; continue; } if (src[i] === q) return i + 1; i++; } return src.length; }
function scanTemplate(src, i) {
  i++;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === '`') return i + 1;
    if (src[i] === '$' && src[i + 1] === '{') {
      i += 2; let d = 1;
      while (i < src.length && d > 0) {
        const c = src[i];
        if (c === '\'' || c === '"') { i = scanString(src, i); continue; }
        if (c === '`') { i = scanTemplate(src, i); continue; }
        if (c === '/' && src[i + 1] === '/') { i += 2; while (i < src.length && src[i] !== '\n') i++; continue; }
        if (c === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
        if (c === '{') d++; else if (c === '}') d--;
        i++;
      }
      continue;
    }
    i++;
  }
  return src.length;
}
function canStartRegex(prevChar, prevWord) {
  if (!prevChar) return true;
  if ('([{:;,=!?&|+-*%^~<>'.includes(prevChar)) return true;
  return !!(prevWord && REGEX_PREV_KW.has(prevWord));
}
function scanRegex(src, i) {
  i++; let inC = false;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '[') { inC = true; i++; continue; }
    if (c === ']') { inC = false; i++; continue; }
    if (c === '/' && !inC) { i++; while (i < src.length && /[a-z]/i.test(src[i])) i++; return i; }
    if (c === '\n') return i;
    i++;
  }
  return src.length;
}
function parseSpecList(inner) {
  const out = [];
  for (const raw of inner.split(',')) {
    const s = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '').trim();
    if (!s) continue;
    const m = /^([^\s]+)\s+as\s+([^\s]+)$/.exec(s);
    out.push(m ? { left: m[1], right: m[2] } : { left: s, right: s });
  }
  return out;
}
function extractDeclaredNames(src, startIdx) {
  const names = []; let i = skipWS(src, startIdx); const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '{' || ch === '[') {
      let depth = 1; const open = ch, close = ch === '{' ? '}' : ']'; i++;
      while (i < n && depth > 0) {
        i = skipWS(src, i); if (i >= n) break;
        const c = src[i];
        if (c === '\'' || c === '"') { i = scanString(src, i); continue; }
        if (c === '`') { i = scanTemplate(src, i); continue; }
        if (c === open || c === '{' || c === '[') { depth++; i++; continue; }
        if (c === close || c === '}' || c === ']') { depth--; i++; continue; }
        if (isIdStart(c)) {
          let j = i + 1; while (j < n && isIdPart(src[j])) j++;
          const id = src.slice(i, j); const k = skipWS(src, j);
          if (src[k] === ':') { i = k + 1; continue; }
          names.push(id); i = j;
          const k2 = skipWS(src, i);
          if (src[k2] === '=') {
            i = k2 + 1; let pd = 0;
            while (i < n) {
              const cc = src[i];
              if (cc === '\'' || cc === '"') { i = scanString(src, i); continue; }
              if (cc === '`') { i = scanTemplate(src, i); continue; }
              if (cc === '(' || cc === '[' || cc === '{') { pd++; i++; continue; }
              if (cc === ')' || cc === ']' || cc === '}') { if (pd === 0) break; pd--; i++; continue; }
              if (cc === ',' && pd === 0) break;
              i++;
            }
          }
          continue;
        }
        i++;
      }
    } else if (isIdStart(ch)) {
      let j = i + 1; while (j < n && isIdPart(src[j])) j++;
      names.push(src.slice(i, j)); i = j;
    } else break;
    let pd = 0, bd = 0, cd = 0, sawComma = false, prevC = '', prevW = '';
    while (i < n) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { i += 2; while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
      if (c === '\'' || c === '"') { i = scanString(src, i); prevC = '"'; prevW = ''; continue; }
      if (c === '`') { i = scanTemplate(src, i); prevC = '`'; prevW = ''; continue; }
      if (c === '/' && canStartRegex(prevC, prevW)) { i = scanRegex(src, i); prevC = '/'; prevW = ''; continue; }
      if (c === '(') { pd++; prevC = c; prevW = ''; i++; continue; }
      if (c === ')') { pd--; prevC = c; prevW = ''; i++; continue; }
      if (c === '[') { bd++; prevC = c; prevW = ''; i++; continue; }
      if (c === ']') { bd--; prevC = c; prevW = ''; i++; continue; }
      if (c === '{') { cd++; prevC = c; prevW = ''; i++; continue; }
      if (c === '}') { cd--; prevC = c; prevW = ''; i++; continue; }
      if (pd === 0 && bd === 0 && cd === 0) {
        if (c === ',') { sawComma = true; i = skipWS(src, i + 1); break; }
        if (c === ';') return names;
      }
      if (isIdStart(c)) { let j = i + 1; while (j < n && isIdPart(src[j])) j++; prevW = src.slice(i, j); prevC = prevW[prevW.length - 1]; i = j; continue; }
      if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') { prevC = c; prevW = ''; }
      i++;
    }
    if (!sawComma || i >= n) break;
  }
  return names;
}

function transformESM(src, moduleId) {
  const deps = new Set(); const exportBindings = []; const out = [];
  const n = src.length; let i = 0, depth = 0, prevChar = '', prevWord = '', tmpSeq = 0;
  const pushDep = (rawSpec) => { const id = resolveModuleId(moduleId, rawSpec); if (id) deps.add(id); return id; };
  while (i < n) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') { const s = i; i += 2; while (i < n && src[i] !== '\n') i++; out.push(src.slice(s, i)); continue; }
    if (ch === '/' && src[i + 1] === '*') { const s = i; i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; out.push(src.slice(s, i)); continue; }
    if (ch === '\'' || ch === '"') { const e = scanString(src, i); out.push(src.slice(i, e)); i = e; prevChar = '"'; prevWord = ''; continue; }
    if (ch === '`') { const e = scanTemplate(src, i); out.push(src.slice(i, e)); i = e; prevChar = '`'; prevWord = ''; continue; }
    if (ch === '/' && canStartRegex(prevChar, prevWord)) { const e = scanRegex(src, i); out.push(src.slice(i, e)); i = e; prevChar = '/'; prevWord = ''; continue; }
    if (ch === '{') { depth++; out.push(ch); i++; prevChar = ch; prevWord = ''; continue; }
    if (ch === '}') { depth--; out.push(ch); i++; prevChar = ch; prevWord = ''; continue; }
    if (isIdStart(ch)) {
      let j = i + 1; while (j < n && isIdPart(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'import' && src.slice(j, j + 9) === '.meta.url') { out.push(JSON.stringify('https://map.eus.local/' + moduleId)); i = j + 9; prevChar = '"'; prevWord = ''; continue; }
      if (word === 'import' && src[skipWS(src, j)] === '(') {
        const p0 = skipWS(src, j), a0 = skipWS(src, p0 + 1);
        if (src[a0] === '\'' || src[a0] === '"') {
          const a1 = scanString(src, a0), lit = src.slice(a0 + 1, a1 - 1);
          if (lit.startsWith('node:')) { const p1 = skipWS(src, a1); if (src[p1] === ')') { out.push('Promise.reject(new Error("node-only"))'); i = p1 + 1; prevChar = ')'; prevWord = ''; continue; } }
        }
      }
      if (depth === 0 && word === 'import' && prevChar !== '.') {
        const k0 = skipWS(src, j);
        if (src[k0] !== '(' && src[k0] !== '.') {
          if (src[k0] === '\'' || src[k0] === '"') {
            const eStr = scanString(src, k0), id = pushDep(src.slice(k0 + 1, eStr - 1));
            let end = skipWS(src, eStr); if (src[end] === ';') end++;
            out.push(id ? `__req(${JSON.stringify(id)});` : ''); i = end; prevChar = ';'; prevWord = ''; continue;
          }
          let k = k0, clause = '', inBrace = false;
          while (k < n) {
            if (src[k] === '{') inBrace = true; else if (src[k] === '}') inBrace = false;
            else if (!inBrace && src.startsWith('from', k) && !isIdPart(src[k - 1] || ' ') && !isIdPart(src[k + 4] || ' ')) break;
            clause += src[k++];
          }
          const qStart = skipWS(src, k + 4), qEnd = scanString(src, qStart), id = pushDep(src.slice(qStart + 1, qEnd - 1));
          let end = skipWS(src, qEnd); if (src[end] === ';') end++;
          clause = clause.trim(); const mVar = `__i${tmpSeq++}`, lines = [`const ${mVar}=__req(${JSON.stringify(id)});`];
          const starM = /^\*\s+as\s+([^\s]+)$/.exec(clause);
          if (starM) lines.push(`const ${starM[1]}=${mVar};`);
          else {
            const bi = clause.indexOf('{');
            if (bi === -1) lines.push(`const ${clause}=${mVar}.default;`);
            else {
              const dp = clause.slice(0, bi).replace(/,\s*$/, '').trim();
              if (dp) lines.push(`const ${dp}=${mVar}.default;`);
              for (const sp of parseSpecList(clause.slice(bi + 1, clause.lastIndexOf('}')))) lines.push(`const ${sp.right}=${mVar}.${sp.left};`);
            }
          }
          out.push(lines.join('')); i = end; prevChar = ';'; prevWord = ''; continue;
        }
      }
      if (depth === 0 && word === 'export' && prevChar !== '.') {
        const k0 = skipWS(src, j);
        if (src[k0] === '*') {
          let k = skipWS(src, k0 + 1), nsName = null;
          if (src.startsWith('as', k) && !isIdPart(src[k + 2] || ' ')) { k = skipWS(src, k + 2); let ke = k; while (ke < n && isIdPart(src[ke])) ke++; nsName = src.slice(k, ke); k = skipWS(src, ke); }
          const qStart = skipWS(src, k + 4), qEnd = scanString(src, qStart), id = pushDep(src.slice(qStart + 1, qEnd - 1));
          let end = skipWS(src, qEnd); if (src[end] === ';') end++;
          out.push(nsName ? `__exp.${nsName}=__req(${JSON.stringify(id)});` : `Object.assign(__exp,__req(${JSON.stringify(id)}));`);
          i = end; prevChar = ';'; prevWord = ''; continue;
        }
        if (src[k0] === '{') {
          const cb = src.indexOf('}', k0 + 1), specs = parseSpecList(src.slice(k0 + 1, cb)), ab = skipWS(src, cb + 1);
          if (src.startsWith('from', ab) && !isIdPart(src[ab + 4] || ' ')) {
            const qStart = skipWS(src, ab + 4), qEnd = scanString(src, qStart), id = pushDep(src.slice(qStart + 1, qEnd - 1));
            let end = skipWS(src, qEnd); if (src[end] === ';') end++;
            const mVar = `__re${tmpSeq++}`, stmts = [`const ${mVar}=__req(${JSON.stringify(id)});`];
            for (const sp of specs) stmts.push(`Object.defineProperty(__exp,${JSON.stringify(sp.right)},{enumerable:true,get:()=>${mVar}.${sp.left}});`);
            out.push(stmts.join('')); i = end; prevChar = ';'; prevWord = ''; continue;
          } else {
            let end = ab; if (src[end] === ';') end++;
            for (const sp of specs) exportBindings.push({ exported: sp.right, local: sp.left });
            i = end; prevChar = ';'; prevWord = ''; continue;
          }
        }
        let kwEnd = k0; while (kwEnd < n && isIdPart(src[kwEnd])) kwEnd++;
        const kw = src.slice(k0, kwEnd);
        if (kw === 'default') {
          const dStart = skipWS(src, kwEnd); let dKwEnd = dStart; while (dKwEnd < n && isIdPart(src[dKwEnd])) dKwEnd++;
          const dKw = src.slice(dStart, dKwEnd);
          if (dKw === 'function' || dKw === 'class') {
            const nStart = skipWS(src, dKwEnd);
            if (isIdStart(src[nStart])) { let nEnd = nStart + 1; while (nEnd < n && isIdPart(src[nEnd])) nEnd++; exportBindings.push({ exported: 'default', local: src.slice(nStart, nEnd) }); i = dStart; prevChar = ';'; prevWord = ''; continue; }
          }
          out.push('__exp.default='); i = dStart; prevChar = '='; prevWord = ''; continue;
        }
        if (kw === 'async') { const fnStart = skipWS(src, kwEnd), nStart = skipWS(src, fnStart + 8); let nEnd = nStart; while (nEnd < n && isIdPart(src[nEnd])) nEnd++; exportBindings.push({ exported: src.slice(nStart, nEnd), local: src.slice(nStart, nEnd), hoisted: true }); i = k0; prevChar = ';'; prevWord = ''; continue; }
        if (kw === 'function' || kw === 'class') { let nStart = skipWS(src, kwEnd); if (src[nStart] === '*') nStart = skipWS(src, nStart + 1); let nEnd = nStart; while (nEnd < n && isIdPart(src[nEnd])) nEnd++; exportBindings.push({ exported: src.slice(nStart, nEnd), local: src.slice(nStart, nEnd), hoisted: kw === 'function' }); i = k0; prevChar = ';'; prevWord = ''; continue; }
        if (kw === 'const' || kw === 'let' || kw === 'var') { for (const nm of extractDeclaredNames(src, kwEnd)) exportBindings.push({ exported: nm, local: nm }); i = k0; prevChar = ';'; prevWord = ''; continue; }
      }
      out.push(word); i = j; prevChar = word[word.length - 1]; prevWord = word; continue;
    }
    out.push(ch);
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') { prevChar = ch; prevWord = ''; }
    i++;
  }
  let headStr = '';
  if (exportBindings.length) {
    const seen = new Set(), head = [], tail = ['\n'];
    for (const b of exportBindings) {
      if (seen.has(b.exported)) continue; seen.add(b.exported);
      const stmt = `Object.defineProperty(__exp,${JSON.stringify(b.exported)},{enumerable:true,configurable:true,get:()=>${b.local}});`;
      if (b.hoisted) head.push(stmt); else tail.push(stmt);
    }
    if (head.length) headStr = head.join('') + '\n';
    if (tail.length > 1) out.push(tail.join(''));
  }
  return { code: headStr + out.join(''), deps: [...deps] };
}

/* ── 1. Bundle single-source-of-truth modules inside EUS/hub/map -> pkg/engine.js ─────────── */

const SHARED_ENGINE_KEYS = [
  ['three', 'engine/three.module.min.js'],
  ['fixedmath', 'engine/fixedmath.mjs'],
  ['climate-fallback', 'engine/climate-fallback.mjs'],
  ['env-plain', 'engine/env-plain.mjs'],
  ['rig', 'engine/rig.mjs'],
  ['hands', 'engine/hands.mjs'],
  ['geo', 'engine/geo.mjs'],
  ['planet-math', 'engine/planet-math.mjs'],
  ['planet-noise', 'engine/planet-noise.mjs'],
  ['coast-field', 'engine/coast-field.mjs'],
  ['globe-water', 'engine/globe-water.mjs'],
  ['water-source', 'engine/water-source.mjs'],
  ['terrain-synth', 'engine/terrain-synth.mjs'],
  ['parcels', 'engine/parcels.mjs'],
  ['earth-pbr', 'engine/earth-pbr.mjs'],
  ['planet-dem', 'engine/planet-dem.mjs'],
  ['planet-look', 'engine/planet-look.mjs'],
  ['planet-look-glsl', 'engine/planet-look-glsl.mjs'],
  ['planet-material', 'engine/planet-material.mjs'],
  ['planet-lod', 'engine/planet-lod.mjs'],
  ['earth-engine', 'engine/earth-engine.mjs'],
];

const ENTRY_MODULES = [
  ...SHARED_ENGINE_KEYS.map(([, id]) => id),
  'tiles.mjs',
  'names.mjs',
  'weather.mjs',
  'i18n.mjs',
  'globe.mjs',
  'ui.mjs',
];

const modules = new Map();
const queue = [...ENTRY_MODULES];
while (queue.length) {
  const id = queue.shift();
  if (!id || modules.has(id)) continue;
  const full = join(MAP_DIR, id);
  if (!existsSync(full)) throw new Error('Missing map module: ' + id);
  const src = readFileSync(full, 'utf8');
  const tr = transformESM(src, id);
  modules.set(id, tr);
  for (const d of tr.deps) queue.push(d);
}

const modEntries = [];
for (const [id, m] of modules) {
  modEntries.push(`${JSON.stringify(id)}:function(__exp,__req){\n${m.code}\n}`);
}

const contractDoc = JSON.parse(readFileSync(join(MAP_DIR, 'contract.v1.json'), 'utf8'));

const sharedExportsLines = SHARED_ENGINE_KEYS
  .map(([k, id]) => `  get ${JSON.stringify(k)}() { return __req(${JSON.stringify(id)}); }`)
  .join(',\n');

const engineSrc = `/* EUS/hub/map/.pkg/engine.js — Lazy-loaded plain Earth map engine (built by EUS/hub/map/build.mjs). */
const __MODS = {\n${modEntries.join(',\n')}\n};
const __CACHE = Object.create(null);
function __req(id) {
  if (__CACHE[id]) return __CACHE[id];
  const fn = __MODS[id];
  if (!fn) throw new Error("Missing map engine module: " + id);
  const exp = Object.create(null);
  __CACHE[id] = exp;
  fn(exp, __req);
  return exp;
}

// Off-main-thread Blob Worker shim for globe-water.mjs (works in opaque-origin EUS sandboxes with 0 ms main-thread stall)
if (typeof window !== "undefined" && !window.__eusMapWaterWorkerWired) {
  window.__eusMapWaterWorkerWired = true;
  const __OrigWorker = typeof window.Worker === "function" ? window.Worker : null;
  let __waterBlobUrl = null;
  function getWaterBlobUrl() {
    if (__waterBlobUrl) return __waterBlobUrl;
    const cfSrc = __MODS["engine/coast-field.mjs"].toString();
    const gwSrc = __MODS["engine/globe-water.mjs"].toString();
    const code = [
      "const __M = {",
      "  'engine/coast-field.mjs': " + cfSrc + ",",
      "  'engine/globe-water.mjs': " + gwSrc,
      "};",
      "const __C = Object.create(null);",
      "function __r(id){ if(__C[id]) return __C[id]; const e=Object.create(null); __C[id]=e; __M[id](e,__r); return e; }",
      "const cf = __r('engine/coast-field.mjs');",
      "const gw = __r('engine/globe-water.mjs');",
      "async function unzip(u8){ const ds = new DecompressionStream('gzip'); return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer()); }",
      "self.onmessage = async ({ data }) => {",
      "  try {",
      "    const only = !!data.only;",
      "    const coast = gw.decodeLines(await unzip(data.coastBuf));",
      "    const lakes = gw.decodeLines(await unzip(data.lakesBuf));",
      "    const rivers = only ? [] : gw.decodeLines(await unzip(data.riversBuf));",
      "    const eraMask = data.eraMask || null;",
      "    if (only) { const s = gw.coastSets(coast, lakes, eraMask); const c = cf.buildCoastField([coast, s.lakes], s.west); self.postMessage({ coast: c }, [c.index.buffer, c.segs.buffer]); return; }",
      "    const w = gw.buildGlobeWater({ rivers, coast, lakes, eraMask }); self.postMessage(w, [w.shore.buffer, w.index.buffer, w.segs.buffer]);",
      "  } catch (err) { self.postMessage({ error: String(err) }); }",
      "};",
    ].join("\\n");
    __waterBlobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    return __waterBlobUrl;
  }
  window.Worker = function(spec, opts) {
    const u = typeof spec === "string" ? spec : (spec && spec.href ? spec.href : String(spec || ""));
    if (u.includes("globe-water.mjs")) {
      const fake = { onmessage: null, onerror: null, _w: null, terminate() { if (this._w) { try { this._w.terminate(); } catch {} this._w = null; } } };
      fake.postMessage = (data) => {
        (async () => {
          try {
            const base = (data && data.base) || "https://map.eus.local/data/env/";
            const only = !!(data && data.only);
            const eraMaskUrl = data && data.eraMaskUrl ? data.eraMaskUrl : null;
            const fetchBuf = async (f) => {
              const r = await window.fetch(base + f + ".bin.gz");
              if (!r.ok) throw new Error("missing " + f);
              return new Uint8Array(await r.arrayBuffer());
            };
            const [riversBuf, coastBuf, lakesBuf, eraMask] = await Promise.all([
              only ? null : fetchBuf("rivers"),
              fetchBuf("coast"),
              fetchBuf("lakes"),
              eraMaskUrl ? window.fetch(eraMaskUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
            ]);
            if (__OrigWorker && typeof URL !== "undefined" && typeof Blob !== "undefined") {
              try {
                const bw = new __OrigWorker(getWaterBlobUrl());
                fake._w = bw;
                bw.onmessage = (ev) => { if (fake.onmessage) fake.onmessage(ev); };
                bw.onerror = (ev) => { if (fake.onerror) fake.onerror(ev); };
                const transfers = [coastBuf.buffer, lakesBuf.buffer];
                if (riversBuf) transfers.push(riversBuf.buffer);
                bw.postMessage({ only, riversBuf, coastBuf, lakesBuf, eraMask }, transfers);
                return;
              } catch {}
            }
            const gw = __req("engine/globe-water.mjs");
            const cf = __req("engine/coast-field.mjs");
            const unzip = async (u8) => {
              const ds = new DecompressionStream("gzip");
              return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer());
            };
            const coast = gw.decodeLines(await unzip(coastBuf));
            const lakes = gw.decodeLines(await unzip(lakesBuf));
            const rivers = only ? [] : gw.decodeLines(await unzip(riversBuf));
            if (only) {
              const s = gw.coastSets(coast, lakes, eraMask);
              const c = cf.buildCoastField([coast, s.lakes], s.west);
              if (fake.onmessage) fake.onmessage({ data: { coast: c } });
            } else {
              const w = gw.buildGlobeWater({ rivers, coast, lakes, eraMask });
              if (fake.onmessage) fake.onmessage({ data: w });
            }
          } catch (err) {
            if (fake.onmessage) fake.onmessage({ data: { error: String(err) } });
          }
        })();
      };
      return fake;
    }
    if (__OrigWorker) return new __OrigWorker(spec, opts);
    throw new Error("Worker unavailable: " + u);
  };
}

const THREE = __req("engine/three.module.min.js");
const rigMod = __req("engine/rig.mjs");
const handsMod = __req("engine/hands.mjs");
const geoMod = __req("engine/geo.mjs");
const earthEngineMod = __req("engine/earth-engine.mjs");
const envMod = __req("engine/env-plain.mjs");
const tilesMod = __req("tiles.mjs");
const namesMod = __req("names.mjs");
const weatherMod = __req("weather.mjs");
const i18nMod = __req("i18n.mjs");
const globeMod = __req("globe.mjs");
const uiMod = __req("ui.mjs");

const SHARED_MODULES = {
${sharedExportsLines}
};

const CONTRACT = ${JSON.stringify(contractDoc)};

return {
  version: "1.1.0",
  contract: CONTRACT,
  THREE,
  modules: SHARED_MODULES,
  MapRig: rigMod.MapRig,
  dirOf: rigMod.dirOf,
  placeOf: rigMod.placeOf,
  mapHands: handsMod.mapHands,
  geo: geoMod,
  createEarthEngine: earthEngineMod.createEarthEngine,
  DrawOrigin: earthEngineMod.DrawOrigin,
  predictFlyECEF: earthEngineMod.predictFlyECEF,
  earthData: { loadEnv: (o) => envMod.loadEnv(Object.assign({ skipBiota: true }, o, { fastStart: true })), getEnv: envMod.getEnv },
  weather: { at: (env, p) => weatherMod.plainWeatherAt(env, p) },
  tiles: tilesMod,
  names: namesMod,
  i18n: i18nMod,
  createGlobe: (opts) => globeMod.createGlobe(THREE, opts),
  createMapService: uiMod.createMapService,
  mountMapUI: (opts) => uiMod.mountMapUI(Object.assign({ THREE, MapRig: rigMod.MapRig, mapHands: handsMod.mapHands }, opts)),
};
`;

new Function(engineSrc);

async function minifyEngine(src) {
  const req = createRequire(pathToFileURL(join(TOOLS_DIR, '..', '..', 'package.json')));
  let minify;
  try { ({ minify } = await import(pathToFileURL(req.resolve('terser')).href)); }
  catch { throw new Error('terser missing (parent node_modules)'); }
  const res = await minify(src, {
    ecma: 2022,
    parse: { bare_returns: true },
    compress: { defaults: true, drop_debugger: true, unsafe: false, passes: 2 },
    mangle: { toplevel: true },
    format: { comments: false, ascii_only: true, semicolons: true },
    sourceMap: false,
  });
  if (!res || typeof res.code !== 'string' || !res.code.length) throw new Error('terser returned empty output');
  if (!/gl_FragColor|gl_Position|precision highp|void main/.test(res.code)) throw new Error('GLSL template strings lost in minify');
  new Function(res.code);
  return res.code;
}

const packedEngine = await minifyEngine(engineSrc);
mkdirSync(PKG_DIR, { recursive: true });
writeFileSync(join(PKG_DIR, 'engine.js'), packedEngine, 'utf8');

/* ── 2. Emit tiny EUS/hub/map.js entry (triple-mode: App + Service + View + Shared Module) ── */

const mapAppEntry = `/* EUS/hub/map.js — Plain Earth Map (standalone app, map@1.1 service, embedded view, & shared module).
 * Zero boot cost: engine.js and Earth data load ONLY on first open or first kernel.use/view/module('map'). */
const MAP_PATH = ["hub", "map"];
const MAP_PKG = ["hub", "map", ".pkg"];
const CONTRACT = ${JSON.stringify(contractDoc)};

async function readPkgBytes(rel) {
  const clean = String(rel || "").replace(/^\\.\\//, "").replace(/^\\/+/, "");
  const segs = MAP_PKG.concat(clean.split("/").filter(Boolean));
  if (typeof kernel === "object" && kernel && kernel.db && typeof kernel.db.resolve === "function") {
    const bytes = await kernel.db.resolve(segs).catch(() => undefined);
    if (bytes !== undefined) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  if (typeof fetch === "function") {
    const r = await fetch("hub/map/pkg/" + clean).catch(() => null);
    if (r && r.ok) return new Uint8Array(await r.arrayBuffer());
  }
  if (typeof kernel === "object" && kernel && kernel.db && typeof kernel.db.resolve === "function" && typeof kernel.call === "function") {
    await Promise.race([
      kernel.call("net.need", [segs, { bundledMs: 0 }]).catch(() => null),
      new Promise((res) => setTimeout(res, 1500)),
    ]);
    const bytes = await kernel.db.resolve(segs).catch(() => undefined);
    if (bytes !== undefined) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  if (typeof window !== "undefined" && window.LT && typeof window.LT.fetchLocal === "function") {
    const txt = await window.LT.fetchLocal("hub/map/pkg/" + clean).catch(() => null);
    if (txt != null) return new TextEncoder().encode(txt);
  }
  return undefined;
}

async function readPkgText(rel) {
  const b = await readPkgBytes(rel);
  return b ? new TextDecoder().decode(b) : null;
}

// Wire window.fetch for relative data/* requests inside this frame -> lazy .pkg resolver.
// If a host app already owns window.fetch (e.g. a world app with its own .pkg overlay), fall through to origFetch!
if (typeof window !== "undefined" && !window.__eusMapFetchWired && !window.__eusHostOwnsFetch) {
  window.__eusMapFetchWired = true;
  const origFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url ? String(input.url) : "");
    if (url && (url.startsWith("https://map.eus.local/") || (!/^(https?:|data:|blob:)/i.test(url) && (url.startsWith("data/") || url.startsWith("./data/"))))) {
      const rel = url.startsWith("https://map.eus.local/") ? url.slice("https://map.eus.local/".length) : url.replace(/^\\.\\//, "");
      const bytes = await readPkgBytes(rel);
      if (bytes) {
        const mime = rel.endsWith(".json") ? "application/json; charset=utf-8" : "application/octet-stream";
        return new Response(bytes, { status: 200, headers: { "content-type": mime } });
      }
      if (origFetch && !url.startsWith("https://map.eus.local/")) return origFetch(input, init);
      return new Response("Not found: " + rel, { status: 404 });
    }
    if (origFetch) return origFetch(input, init);
    return Promise.reject(new Error("fetch unavailable: " + url));
  };
}

let __enginePromise = null;
async function loadEngine() {
  if (__enginePromise) return __enginePromise;
  __enginePromise = (async () => {
    const src = await readPkgText("engine.js");
    if (!src) throw new Error("map engine missing: /hub/map/.pkg/engine.js");
    return (new Function(src))();
  })();
  __enginePromise.catch(() => { __enginePromise = null; });
  return __enginePromise;
}

async function loadLangPack(eng, namesStore, langCode) {
  const code = eng.i18n.normalizeLangCode(langCode || eng.i18n.currentLang(typeof LT !== "undefined" ? LT : null));
  if (!code || code === "en") return 0;
  try {
    const txt = await readPkgText("lang/" + code + ".json");
    if (txt) return namesStore.applySeedLanguage(code, JSON.parse(txt));
  } catch {}
  return 0;
}

// Shared module mode: kernel.module("map", { v: 1 })
if (typeof module === "object" && module && typeof exports === "object" && module.exports === exports) {
  async function openSharedMap(opts) {
    const eng = await loadEngine();
    const o = opts && typeof opts === "object" ? opts : {};
    const namesStore = new eng.names.NamesStore(o.kernel || (typeof kernel === "object" ? kernel : null), { root: o.root });
    try {
      const citiesTxt = await readPkgText("cities.json");
      if (citiesTxt) namesStore.loadSeed(JSON.parse(citiesTxt));
    } catch {}
    await loadLangPack(eng, namesStore, o.lang);
    await namesStore.syncRoot().catch(() => {});
    namesStore.watch();
    let envP = null;
    const getEnvAsync = () => envP || (envP = eng.earthData.loadEnv({ fastStart: true }).catch(() => null));
    const svc = eng.createMapService({ kernel: o.kernel || (typeof kernel === "object" ? kernel : null), namesStore, getEnvAsync, LT: typeof LT !== "undefined" ? LT : null });
    return {
      version: eng.version,
      contract: eng.contract,
      THREE: eng.THREE,
      modules: eng.modules,
      MapRig: eng.MapRig,
      dirOf: eng.dirOf,
      placeOf: eng.placeOf,
      mapHands: eng.mapHands,
      geo: eng.geo,
      createEarthEngine: eng.createEarthEngine,
      DrawOrigin: eng.DrawOrigin,
      predictFlyECEF: eng.predictFlyECEF,
      earthData: eng.earthData,
      weather: eng.weather,
      tiles: eng.tiles,
      names: namesStore,
      service: svc,
      ensureLang: (lc) => loadLangPack(eng, namesStore, lc),
      createGlobe: (gOpts) => eng.createGlobe(gOpts),
      mountUI: (el, uiOpts) => eng.mountMapUI(Object.assign({ kernel: o.kernel || (typeof kernel === "object" ? kernel : null), container: el, LT: typeof LT !== "undefined" ? LT : null, namesStore, service: svc, getEnvAsync, ensureLang: (lc) => loadLangPack(eng, namesStore, lc) }, uiOpts)),
    };
  }
  const modApi = {
    version: "1.1.0",
    contract: CONTRACT,
    ready: loadEngine,
    open: openSharedMap,
    distance: async (p) => (await openSharedMap()).service.distance(p),
    bounds: async (p) => (await openSharedMap()).service.bounds(p),
    info: async (p) => (await openSharedMap()).service.info(p),
    geocode: async (p) => (await openSharedMap()).service.geocode(p),
    reverse: async (p) => (await openSharedMap()).service.reverse(p),
    names: async (p) => (await openSharedMap()).service.names(p),
    name: async (p) => (await openSharedMap()).service.name(p),
    suggest: async (p) => (await openSharedMap()).service.suggest(p),
    route: async (p) => (await openSharedMap()).service.route(p),
    elevation: async (p) => (await openSharedMap()).service.elevation(p),
    show: async (p) => (await openSharedMap()).service.show(p),
  };
  Object.assign(exports, modApi);
  return exports;
}

// App / Service / Embedded View mode
let __readyP = null;
function initMapRuntime() {
  if (__readyP) return __readyP;
  __readyP = (async () => {
    const eng = await loadEngine();
    const namesStore = new eng.names.NamesStore(kernel);
    try {
      const citiesTxt = await readPkgText("cities.json");
      if (citiesTxt) namesStore.loadSeed(JSON.parse(citiesTxt));
    } catch {}
    const ensureLang = async (lc) => {
      let want = lc;
      if (!want && kernel && typeof kernel.call === "function") {
        want = await kernel.call("lang.get").catch(() => "");
      }
      if (want) eng.i18n.setActiveLang(want);
      return loadLangPack(eng, namesStore, want);
    };
    await ensureLang();
    await namesStore.syncRoot().catch(() => {});
    namesStore.watch();
    let envP = null;
    const getEnvAsync = () => envP || (envP = eng.earthData.loadEnv({ fastStart: true }).catch(() => null));
    const service = eng.createMapService({ kernel, namesStore, getEnvAsync, LT });
    return { eng, namesStore, service, getEnvAsync, ensureLang };
  })();
  return __readyP;
}

const __svcName = (kernel && kernel.app && kernel.app.name) ? String(kernel.app.name) : "map";
if (kernel && typeof kernel.svc === "function") {
  const wrap = (m) => async (p) => { const rt = await initMapRuntime(); if (p && p.lang) await rt.ensureLang(p.lang); return rt.service[m](p); };
  const svc = {};
  const docs = { _hint: "map@1.1 plain Earth map engine, geodetic helpers, and community-signed place names" };
  for (const m of CONTRACT.methods) {
    svc[m] = wrap(m);
    docs[m] = { hint: "map." + m, readOnly: m !== "suggest" && m !== "show" };
  }
  try { kernel.svc(__svcName, svc, docs); } catch {}
}

if (target && target.service) return { app: __svcName, role: "map", v: 1, minor: 1, service: true };

if (typeof container === "object" && container) {
  initMapRuntime().then((rt) => {
    if (!container.isConnected) return;
    rt.eng.mountMapUI({
      kernel, container, LT, target,
      namesStore: rt.namesStore, service: rt.service, getEnvAsync: rt.getEnvAsync, ensureLang: rt.ensureLang,
    });
  }).catch((err) => {
    container.innerHTML = '<div style="padding:16px;color:#ff9d92;font:600 13px system-ui">Map failed to start: ' + String((err && err.message) || err) + '</div>';
  });
}

return { app: __svcName, role: "map", v: 1, minor: 1, view: true };
`;

new Function('kernel', 'container', 'LT', 'target', mapAppEntry);
new Function('exports', 'module', 'require', 'LT', 'kernel', mapAppEntry);
writeFileSync(join(HUB_DIR, 'map.js'), mapAppEntry, 'utf8');

// Purity scan across ALL text files under EUS/hub/map and EUS/hub/map.js
const FORBIDDEN_RE = /fallout|nuclear|radiation|contam|ad33|blast/i;
function scanPurity(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) { scanPurity(p); continue; }
    if (!/\.(m?js|json|css|html|svg|txt)$/i.test(ent.name)) continue;
    const txt = readFileSync(p, 'utf8');
    const m = FORBIDDEN_RE.exec(txt);
    if (m) {
      console.error(`PURITY CHECK FAILED in ${relative(HUB_DIR, p)}: found "${m[0]}"`);
      process.exit(1);
    }
  }
}
const m0 = FORBIDDEN_RE.exec(mapAppEntry);
if (m0) { console.error(`PURITY CHECK FAILED in map.js: found "${m0[0]}"`); process.exit(1); }
scanPurity(MAP_DIR);

const entrySize = statSync(join(HUB_DIR, 'map.js')).size;
const engSize = statSync(join(PKG_DIR, 'engine.js')).size;
console.log('Built EUS/hub/map from single source of truth');
console.log(`  Entry (hub/map.js):           ${(entrySize / 1024).toFixed(1)} KB`);
console.log(`  Lazy engine (.pkg/engine.js): ${(engSize / 1024).toFixed(1)} KB (${modules.size} modules)`);
console.log('  Purity check:                 PASS');
