/* EUS/hub/map/weather.mjs — Plain Earth ordinary weather for a place, season and hour.
 * Computed from real monthly climate normals (tempM, precipM, elev, biome) + solar diurnal cycle.
 * Pure ordinary Earth: zero game, historical-war, or hazard terms. */

const D = Math.PI / 180;

/**
 * Compute ordinary local weather at `{ lng, lat, alt?, atMs? }` using an `earth-data` `env` instance.
 * Pure and deterministic for the same inputs; works even if `env` is null (latitude fallback).
 */
export function plainWeatherAt(env, { lng = 0, lat = 0, alt = null, atMs = Date.now() } = {}) {
  const lon = Number(lng) || 0;
  const la = Math.max(-89.9, Math.min(89.9, Number(lat) || 0));
  const d = new Date(Number.isFinite(Number(atMs)) ? Number(atMs) : Date.now());
  const month = d.getUTCMonth(); // 0..11
  const dayFrac = (d.getUTCDate() - 1) / 31;
  const nextMonth = (month + 1) % 12;
  const utcHour = d.getUTCHours() + d.getUTCMinutes() / 60;
  const localHour = ((utcHour + lon / 15) % 24 + 24) % 24;

  const cell = env && typeof env.at === 'function' ? env.at(lon, la) : null;
  const elev = alt != null && Number.isFinite(Number(alt)) ? Number(alt) : (cell ? Number(cell.elev) || 0 : 0);
  const isLand = cell ? !!cell.isLand : elev > 0;
  const biome = cell ? String(cell.biome || 'unknown') : 'unknown';

  // Interpolate real monthly normal temperature & precipitation
  let tBase, pMonth;
  if (cell && cell.tempM && cell.tempM.length === 12) {
    tBase = cell.tempM[month] * (1 - dayFrac) + cell.tempM[nextMonth] * dayFrac;
    pMonth = (cell.precipM && cell.precipM.length === 12)
      ? (cell.precipM[month] * (1 - dayFrac) + cell.precipM[nextMonth] * dayFrac)
      : 60;
  } else {
    const season = Math.cos(((month + dayFrac - 6.5) / 12) * Math.PI * 2) * (la >= 0 ? 1 : -1);
    tBase = 27 - Math.abs(la) * 0.58 + season * Math.min(14, Math.abs(la) * 0.25) - Math.max(0, elev) * 0.0065;
    pMonth = 65;
  }

  // Diurnal curve: coolest ~05:00 local, warmest ~15:00 local (smaller over ocean)
  const diurnalAmp = isLand ? (biome.includes('desert') ? 7.5 : 4.2) : 1.1;
  const diurnal = Math.sin(((localHour - 9) / 24) * Math.PI * 2) * diurnalAmp;
  const tempC = +(tBase + diurnal).toFixed(1);

  // Solar elevation (simple declination approximation) for daylight flag
  const dayOfYear = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
  const decl = 23.44 * Math.sin(((284 + dayOfYear) / 365) * Math.PI * 2) * D;
  const hourAng = (localHour - 12) * 15 * D;
  const sinSun = Math.sin(la * D) * Math.sin(decl) + Math.cos(la * D) * Math.cos(decl) * Math.cos(hourAng);
  const daylight = sinSun > -0.02;

  // Deterministic synoptic ripple from place + 6-hour bucket
  const bucket = Math.floor(d.getTime() / (6 * 3600000));
  const h = Math.sin(lon * 0.17 + la * 0.23 + bucket * 0.61) * 0.5 + 0.5;
  const wet = Math.min(1, Math.max(0, pMonth / 220));
  const raining = h < wet * 0.45;
  const precipMmHr = raining ? +(Math.max(0.2, (wet * 4.5 * (1 - h)))).toFixed(1) : 0;

  // Humidity & prevailing wind band (trades / westerlies / polar easterlies)
  const humidity = Math.round(Math.max(15, Math.min(98, (isLand ? 42 : 76) + wet * 36 + (raining ? 14 : 0) - diurnal * 1.4)));
  const absLat = Math.abs(la);
  const windDirDeg = Math.round((absLat < 30 ? (la >= 0 ? 60 : 120) : absLat < 60 ? 255 : 80) + (h - 0.5) * 35 + 360) % 360;
  const windKmh = Math.round((isLand ? 9 : 18) + (absLat > 40 ? 8 : 0) + h * 14 + (raining ? 6 : 0));

  let condition = daylight ? 'clear' : 'clear_night';
  if (precipMmHr > 0) condition = tempC <= 0.5 ? 'snow' : (precipMmHr >= 2.5 ? 'rain' : 'light_rain');
  else if (humidity >= 80 || h < wet * 0.72) condition = 'cloudy';
  else if (humidity >= 64) condition = 'partly_cloudy';

  return { tempC, precipMmHr, humidity, windKmh, windDirDeg, condition, daylight, localHour: +localHour.toFixed(2) };
}
