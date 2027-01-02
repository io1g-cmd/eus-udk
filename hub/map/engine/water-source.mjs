/* EUS/hub/map/engine/water-source.mjs — one run of globe-water.mjs in workers, shared by terrain (JS) and surface shader.
 * coast: exact shore field, by itself because the ground is built from it; all: the maps for the shader. No three.js. */
import { loadEnv } from './env-plain.mjs';
import { decodeLines, coastSets } from './globe-water.mjs';
import { buildCoastField, roughenCoast } from './coast-field.mjs';

const inBrowser = typeof window !== 'undefined' && typeof Worker === 'function';
let run = null;
let defaultEraMaskUrl = null;

export function configureWaterSource({ eraMaskUrl = null } = {}) {
  if (!run) defaultEraMaskUrl = eraMaskUrl;
}

export const reliefOf = env => {
  const s = env._s, k = s.relScale ?? 1;
  return (lng, lat) => s.relief[Math.min(s.relH - 1, Math.max(0, Math.floor((90 - lat) / 180 * s.relH))) * s.relW + ((Math.floor((lng + 180) / 360 * s.relW) % s.relW) + s.relW) % s.relW] * k;
};

export function waterSource(baseUrl = '', opts = {}) {
  if (run) return run;
  const eraMaskUrl = opts.eraMaskUrl !== undefined ? opts.eraMaskUrl : defaultEraMaskUrl;
  const fastStart = !!opts.fastStart;
  let coast, all;
  if (inBrowser) {
    const inEusMap = String(import.meta.url || '').startsWith('https://map.eus.local/');
    const loc = typeof location !== 'undefined' ? location.href : '';
    const hasHttpLoc = !inEusMap && /^https?:/i.test(loc);
    const envBase = inEusMap
      ? 'https://map.eus.local/' + (baseUrl ? baseUrl.replace(/^\/+/, '') : '') + 'data/env/'
      : (baseUrl
        ? new URL(baseUrl + 'data/env/', hasHttpLoc ? loc : 'https://map.eus.local/').href
        : (hasHttpLoc ? new URL('data/env/', loc).href : 'https://map.eus.local/data/env/'));
    const maskHref = eraMaskUrl
      ? (/^(https?:|\/)/i.test(eraMaskUrl) ? eraMaskUrl : new URL(eraMaskUrl, hasHttpLoc ? loc : 'https://map.eus.local/').href)
      : null;
    const ask = only => new Promise(done => {
      const w = new Worker(new URL('./globe-water.mjs', import.meta.url), { type: 'module' });
      w.onerror = () => done(null);
      w.onmessage = ({ data }) => { w.terminate(); done(!data || data.error ? null : data); };
      w.postMessage({ base: envBase, only, eraMaskUrl: maskHref });
    });
    coast = ask(true).then(d => d && d.coast);
    all = ask(false); // side by side: the ground needs only the first
  } else {
    coast = (async () => {
      const [{ readFile }, { gunzipSync }] = await Promise.all([import('node:fs/promises'), import('node:zlib')]);
      const dirs = [
        new URL('../../../../data/env/', import.meta.url),
        new URL('../pkg/data/env/', import.meta.url),
      ];
      const readFromDirs = async (rel) => {
        for (const d of dirs) {
          try { return await readFile(new URL(rel, d)); } catch {}
        }
        throw new Error('missing ' + rel);
      };
      const lines = async f => decodeLines(new Uint8Array(gunzipSync(await readFromDirs(f + '.bin.gz'))));
      const maskP = eraMaskUrl
        ? readFromDirs(eraMaskUrl.replace(/^data\/env\//, '')).then(b => JSON.parse(b.toString('utf8'))).catch(() => null)
        : Promise.resolve(null);
      const [c, l, eraMask] = await Promise.all([lines('coast'), lines('lakes'), maskP]);
      const s = coastSets(c, l, eraMask);
      return buildCoastField([c, s.lakes], s.west);
    })();
    all = Promise.resolve(null);
  }
  coast = Promise.all([coast, loadEnv({ baseUrl, fastStart, skipBiota: !!opts.skipBiota })]).then(([f, env]) => {
    if (f && env) roughenCoast(f, reliefOf(env));
    return f;
  });
  return run = { coast, all };
}
