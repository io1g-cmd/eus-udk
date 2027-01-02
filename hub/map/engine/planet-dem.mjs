/* parts/earth-view/planet-dem.mjs — Unified global DEM + optional local high-res DEM backed by env-plain.mjs.
 *
 * Eliminates duplicate dem.bin downloads and large worldtex.json downloads (planet-look.mjs
 * synthesizes the entire planet appearance directly from the shared env-plain.mjs base).
 */
import { loadEnv, getEnv } from './env-plain.mjs';
import { waterSource } from './water-source.mjs';
import { TerrainSynth } from './terrain-synth.mjs';

export const LOCAL_BBOX = [113.58, 22.98, 113.70, 23.06];
export const LOCAL_LNG0 = (LOCAL_BBOX[0] + LOCAL_BBOX[2]) / 2; // 113.64
export const LOCAL_LAT0 = (LOCAL_BBOX[1] + LOCAL_BBOX[3]) / 2; // 23.02

export class PlanetDEM {
  constructor() {
    this.dem = null;
    this.w = 0;
    this.h = 0;
    this.deg = 0.25;
    this.scale = 1;
    this.offset = 0;
    this.localHF = null;
    this.localMeta = null;
    this.cities = [];
    this.synth = null;
  }

  async loadGlobal(baseUrl = '', opts = {}) {
    const fastStart = !!opts.fastStart;
    const skipBiota = !!opts.skipBiota;
    const eraMaskUrl = opts.eraMaskUrl;
    const [env, coast] = await Promise.all([
      loadEnv({ baseUrl, fastStart, skipBiota }),
      waterSource(baseUrl, { fastStart, skipBiota, eraMaskUrl }).coast,
    ]);
    const s = env._s;
    this.w = s.elevW;
    this.h = s.elevH;
    this.deg = 360 / s.elevW;
    this.scale = s.elevScale ?? 1;
    this.offset = s.elevOffset ?? 0;
    this.dem = s.elev;
    if (coast) this.synth = new TerrainSynth({ data: s.elev, w: s.elevW, h: s.elevH, scale: this.scale, offset: this.offset }, coast);
    return this;
  }

  refreshGlobal(env) {
    const e = env || getEnv();
    if (!e || !e._s) return this;
    const s = e._s;
    this.w = s.elevW;
    this.h = s.elevH;
    this.deg = 360 / s.elevW;
    this.scale = s.elevScale ?? 1;
    this.offset = s.elevOffset ?? 0;
    this.dem = s.elev;
    if (this.synth) {
      this.synth.g = { data: s.elev, w: s.elevW, h: s.elevH, scale: this.scale, offset: this.offset };
    }
    return this;
  }

  async loadCities(baseUrl = '') {
    const isWeb = typeof window !== 'undefined' && typeof fetch === 'function';
    try {
      let json;
      if (isWeb) {
        json = await fetch(baseUrl + 'data/cities.json').then(r => r.json());
      } else {
        const { readFile } = await import('node:fs/promises');
        let raw = null;
        for (const u of [new URL('../../../../data/cities.json', import.meta.url), new URL('../pkg/cities.json', import.meta.url)]) {
          try { raw = await readFile(u, 'utf8'); break; } catch {}
        }
        json = raw ? JSON.parse(raw) : { cities: [] };
      }
      this.cities = json.cities || [];
    } catch {
      this.cities = [];
    }
    return this.cities;
  }

  attachLocalHeightField(hf, meta = null) {
    this.localHF = hf;
    const lat0 = meta?.lat0 ?? LOCAL_LAT0;
    const lng0 = meta?.lng0 ?? LOCAL_LNG0;
    const latR = (lat0 * Math.PI) / 180;
    this.localMeta = {
      lng0,
      lat0,
      mppLat: meta?.mppLat ?? (111132.92 - 559.82 * Math.cos(2 * latR)),
      mppLng: meta?.mppLng ?? (111412.84 * Math.cos(latR)),
      bbox: meta?.bbox ?? LOCAL_BBOX,
    };
  }

  /* The coarse survey itself, bilinear, in metres. elevationAt() is the ground. */
  sampleGlobal(lng, lat) {
    if (!this.dem) {
      const e = getEnv();
      if (e) {
        this.dem = e._s.elev; this.w = e._s.elevW; this.h = e._s.elevH;
        this.scale = e._s.elevScale ?? 1; this.offset = e._s.elevOffset ?? 0;
      } else return 0;
    }
    const lon = ((lng + 180) % 360 + 360) % 360;
    const clampedLat = Math.max(-89.999, Math.min(89.999, lat));
    const fx = (lon / 360) * this.w - 0.5;
    const fy = ((90 - clampedLat) / 180) * this.h - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const w = this.w, h = this.h;
    const cx0 = ((x0 % w) + w) % w, cx1 = (cx0 + 1) % w;
    const cy0 = Math.max(0, Math.min(h - 1, y0)), cy1 = Math.max(0, Math.min(h - 1, y0 + 1));
    const d = this.dem;
    const v00 = d[cy0 * w + cx0], v10 = d[cy0 * w + cx1];
    const v01 = d[cy1 * w + cx0], v11 = d[cy1 * w + cx1];
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    const v = a + (b - a) * ty;
    return this.scale === 1 && this.offset === 0 ? v : v * this.scale + this.offset;
  }

  _microRelief(lng, lat, gElev) {
    if (gElev <= -2) return 0;
    const landW = Math.min(1, Math.max(0, (gElev + 2) / 12));
    const r = Math.PI / 180;
    const x = lng * r * 6371000 * Math.cos(lat * r);
    const z = lat * r * 6371000;
    const h1 = Math.sin(x * 0.0021 + z * 0.0017) * Math.cos(z * 0.0023 - x * 0.0013) * 4.5;
    const h2 = Math.sin(x * 0.011 - z * 0.008) * Math.sin(z * 0.013 + x * 0.007) * 1.1;
    return (h1 + h2) * landW;
  }

  elevationAt(lng, lat, raw = false) {
    let e = this.synth ? this.synth.height(lng, lat) : this.sampleGlobal(lng, lat);
    if (this.localHF && this.localMeta) {
      const [w, s, ee, n] = this.localMeta.bbox;
      if (lng >= w && lng <= ee && lat >= s && lat <= n) {
        const lx = (lng - this.localMeta.lng0) * this.localMeta.mppLng;
        const lz = -(lat - this.localMeta.lat0) * this.localMeta.mppLat;
        const le = this.localHF.sample(lx, lz);
        const fx = Math.min(lng - w, ee - lng) / ((ee - w) * 0.15);
        const fy = Math.min(lat - s, n - lat) / ((n - s) * 0.15);
        const t = Math.max(0, Math.min(1, Math.min(fx, fy)));
        const blend = t * t * (3 - 2 * t);
        e = e + (le - e) * blend;
        return raw ? e : Math.max(0, e);
      }
    }
    if (!this.synth) e += this._microRelief(lng, lat, e);
    return raw ? e : Math.max(0, e);
  }
}

/* Lightweight stub replacing the 36 MB data/worldtex.json download!
 * Neither planet.html nor world.html samples uDayTex/uNightTex — planet-look.mjs reads tools/env.mjs directly.
 * Keeps the exported signature and window.__worldTex contract intact with ~0 ms load time. */
export async function loadWorldTextures(THREE, baseUrl = '') {
  await loadEnv({ baseUrl });
  const mk = (rgba) => {
    const tex = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  };
  return {
    day: mk([80, 110, 70, 0]),
    night: mk([20, 20, 20, 255]),
    cloud: null,
    w: 1,
    h: 1,
    fromEnv: true,
  };
}
