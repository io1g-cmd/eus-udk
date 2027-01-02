/* parts/earth-data/env-plain.mjs — Pure Plain Earth Environmental Base.
 *
 * All living, built, climate, agriculture, settlement, flora, fauna, policy, weather and
 * planet-look modules query this single source of truth.
 *
 * Data pipeline:
 *   1. Probes data/env/manifest.json (layers:{name:{file|tiles,w,h,type,scale,offset,nodata}}, enums),
 *      equirectangular, row 0 north, cell centres, .bin.gz via DecompressionStream, plus biota.json
 *      and lazy 10-degree detail tiles. Supports both temp_01..temp_12 / prec_01..prec_12 and
 *      single-file 12-band climate layers, with climElev reference altitude.
 *   2. Seamlessly falls back per missing layer to existing data/* files behind the exact same API.
 *
 * Determinism & speed:
 *   - All internal fields and calculations use quantised integers and integer LUTs (no Math.sin/
 *     cos/exp/log/pow/sqrt in truth queries), guaranteeing bit-identical hashes across Node and
 *     Chromium on any CPU.
 *   - O(1) per env.at(lng, lat[, out]), zero allocations when `out` is supplied, < 1 us/call.
 *   - Optional domain overlays register via registerEnvExtension(name, ext).
 */

import { CLIMATE_W as PL_CW, CLIMATE_H as PL_CH, CLIMATE_B64 as PL_CB64 } from './climate-fallback.mjs';
import { fpPow, fpLog10, fpLog1p, fpExp, fpExpm1 } from './fixedmath.mjs';

/* ── Enums (shared canonical IDs) ────────────────────────────────────────────────────────── */
export const REALMS = [
  'ocean', 'palearctic', 'indomalayan', 'afrotropical',
  'nearctic', 'neotropical', 'australasian', 'oceania', 'antarctic',
];
export const BIOMES = [
  'ocean', 'ice', 'tundra', 'taiga', 'steppe', 'cold_desert', 'desert', 'hot_desert',
  'semi_arid', 'grassland', 'mediterranean', 'woodland', 'temperate_forest',
  'temperate_rainforest', 'savanna', 'tropical_seasonal', 'tropical_rainforest', 'floodplain',
];
export const SOILS = [
  'ocean', 'alluvial', 'gelisol', 'aridisol', 'lithosol', 'oxisol',
  'podzol', 'chernozem', 'loess', 'alfisol',
];
export const SUBSISTENCE_NAMES = ['farm', 'herd', 'forage', 'sea'];

const SOIL_FERT_Q = new Int16Array([
  0,    // 0 ocean
  960,  // 1 alluvial (river floodplains: Nile, Mesopotamia, Indus, Yellow, Yangtze, Ganges)
  70,   // 2 gelisol (permafrost)
  150,  // 3 aridisol (desert)
  220,  // 4 lithosol (mountain rock)
  240,  // 5 oxisol (leached tropical laterite — prevents rainforest from topping agri)
  250,  // 6 podzol (acidic boreal)
  870,  // 7 chernozem (black steppe earth)
  850,  // 8 loess (fertile silt loam)
  740,  // 9 alfisol (temperate/mediterranean brown earth)
]);

/* ── Pure-Integer LUTs (built from exact integer polynomials, zero Math.sin/exp) ─────────── */
const COS_DEG_Q10 = new Int16Array(91);
for (let d = 0; d <= 90; d++) {
  const x = Math.imul(d, 286); // Q14 radians
  const x2 = (Math.imul(x, x) + 8192) >> 14;
  const x4 = (Math.imul(x2, x2) + 8192) >> 14;
  const x6 = (Math.imul(x4, x2) + 8192) >> 14;
  const c14 = 16384 - (x2 >> 1) + ((x4 * 683) >> 14) - ((x6 * 23) >> 14);
  const v = (c14 + 8) >> 4;
  COS_DEG_Q10[d] = d === 90 ? 0 : (v < 0 ? 0 : v > 1024 ? 1024 : v);
}

// Precomputed solar UV factor cos(lat)^1.5 in Q10 (replaces per-call isqrt!)
const SOLAR_UV_Q10 = new Int16Array(91);
for (let d = 0; d <= 90; d++) {
  const c = COS_DEG_Q10[d];
  SOLAR_UV_Q10[d] = (c * isqrt(c * 1024)) >> 10;
}

const MONTH_COS_Q10 = new Int16Array([
  -980, -840, -470, 40, 520, 870, 1000, 910, 560, 40, -500, -870,
]);

const PRECIP_REGIME_Q10 = [
  new Int16Array([85, 85, 86, 86, 85, 85, 85, 85, 86, 86, 85, 85]),       // 0 uniform
  new Int16Array([22, 24, 38, 62, 108, 168, 198, 178, 118, 56, 30, 22]),  // 1 summer monsoon
  new Int16Array([146, 128, 108, 78, 48, 22, 12, 16, 44, 104, 152, 166]), // 2 mediterranean winter-wet
  new Int16Array([42, 40, 56, 78, 112, 148, 164, 142, 96, 62, 44, 40]),   // 3 continental summer
];

// Integer exp(-x) LUT for x in [0, 8] in steps of 1/64 (513 entries, Q10: 1024 = 1.0)
// Safe exact integer recurrence (Float64 exact up to 2^53, zero signed 32-bit overflow!)
const EXP_NEG_Q10 = new Int16Array(513);
{
  let v = 65536; // Q16
  for (let i = 0; i <= 512; i++) {
    EXP_NEG_Q10[i] = (v + 32) >> 6;
    v = Math.floor((v * 64520 + 32768) / 65536);
  }
}
export function expNegQ10(xQ6) {
  if (xQ6 <= 0) return 1024;
  if (xQ6 >= 512) return 0;
  return EXP_NEG_Q10[xQ6];
}

function isqrt(n) {
  if (n <= 0) return 0;
  let x = n, y = (x + 1) >> 1;
  while (y < x) { x = y; y = (x + ((n / x) | 0)) >> 1; }
  return x;
}

// Integer atan(slope) LUT: index = slope * 256 (0..4.0) -> 0.1 deg (0..900)
const ATAN_TENTH_DEG = new Int16Array(1025);
for (let i = 0; i <= 1024; i++) {
  if (i <= 256) {
    const x2 = (i * i) >> 8;
    const denom = 256 + ((Math.imul(x2, 72) + 128) >> 8);
    const radQ12 = ((i << 12) / denom) | 0;
    ATAN_TENTH_DEG[i] = ((Math.imul(radQ12, 573) + 2048) >> 12);
  } else {
    const invQ8 = ((256 << 8) / i) | 0;
    const x2 = (invQ8 * invQ8) >> 8;
    const denom = 256 + ((Math.imul(x2, 72) + 128) >> 8);
    const radQ12 = ((invQ8 << 12) / denom) | 0;
    ATAN_TENTH_DEG[i] = 900 - ((Math.imul(radQ12, 573) + 2048) >> 12);
  }
}

export function clampI(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function smoothQ10(e0, e1, x) {
  if (e0 === e1) return x >= e1 ? 1024 : 0;
  let t;
  if (e1 > e0) {
    if (x <= e0) return 0;
    if (x >= e1) return 1024;
    t = (((x - e0) << 10) / (e1 - e0)) | 0;
  } else {
    if (x >= e0) return 0;
    if (x <= e1) return 1024;
    t = (((e0 - x) << 10) / (e0 - e1)) | 0;
  }
  const t2 = (t * t) >> 10;
  return (t2 * (3072 - 2 * t)) >> 10;
}

/* ── Realm Biota Catalog (overridden/merged by data/env/biota.json if present) ───────────── */
export const DEFAULT_BIOTA = {
  palearctic: {
    crops: ['wheat', 'barley', 'millet', 'oats', 'rye', 'olive', 'grape', 'flax', 'hemp', 'soybean', 'rice_north', 'date_palm'],
    domestic: ['horse', 'cattle', 'sheep', 'goat', 'pig', 'donkey', 'camel', 'dog', 'chicken'],
    herbivores: [
      { id: 'red_deer', name: 'Red Deer', massKg: 160, diet: 'browser', biomes: ['temperate_forest', 'woodland', 'mediterranean', 'taiga'], herd: [4, 18], coat: 'russet', migrate: 0.25 },
      { id: 'wild_boar', name: 'Wild Boar', massKg: 95, diet: 'omnivore', biomes: ['temperate_forest', 'woodland', 'mediterranean', 'floodplain', 'grassland'], herd: [3, 14], coat: 'bristle_dark', migrate: 0.05 },
      { id: 'aurochs', name: 'Aurochs', massKg: 700, diet: 'grazer', biomes: ['woodland', 'temperate_forest', 'grassland', 'floodplain'], herd: [5, 22], coat: 'dark_brown', migrate: 0.15 },
      { id: 'wild_horse', name: 'Steppe Wild Horse', massKg: 320, diet: 'grazer', biomes: ['steppe', 'grassland', 'semi_arid', 'cold_desert'], herd: [6, 30], coat: 'dun', migrate: 0.60 },
      { id: 'saiga', name: 'Saiga Antelope', massKg: 38, diet: 'grazer', biomes: ['steppe', 'cold_desert', 'semi_arid'], herd: [12, 60], coat: 'sandy', migrate: 0.85 },
      { id: 'gazelle', name: 'Dorcas Gazelle', massKg: 24, diet: 'browser', biomes: ['desert', 'hot_desert', 'semi_arid', 'floodplain'], herd: [4, 16], coat: 'fawn', migrate: 0.35 },
      { id: 'ibex', name: 'Alpine Ibex', massKg: 75, diet: 'browser', biomes: ['steppe', 'woodland', 'tundra', 'cold_desert'], herd: [5, 16], coat: 'grey_brown', migrate: 0.20 },
      { id: 'reindeer', name: 'Reindeer', massKg: 130, diet: 'grazer', biomes: ['tundra', 'taiga'], herd: [15, 80], coat: 'pale_grey', migrate: 0.90 },
      { id: 'moose', name: 'Eurasian Elk', massKg: 480, diet: 'browser', biomes: ['taiga', 'temperate_forest'], herd: [1, 4], coat: 'dark_brown', migrate: 0.30 },
      { id: 'hare', name: 'Eurasian Hare', massKg: 4.5, diet: 'grazer', biomes: ['grassland', 'steppe', 'woodland', 'mediterranean', 'tundra', 'taiga', 'floodplain', 'semi_arid'], herd: [1, 3], coat: 'mottled', migrate: 0 },
    ],
    predators: [
      { id: 'gray_wolf', name: 'Gray Wolf', massKg: 42, diet: 'pursuit_predator', biomes: ['temperate_forest', 'woodland', 'taiga', 'tundra', 'steppe', 'grassland', 'cold_desert', 'mediterranean'], herd: [3, 9], coat: 'grey', migrate: 0.20 },
      { id: 'brown_bear', name: 'Brown Bear', massKg: 220, diet: 'omnivore', biomes: ['taiga', 'temperate_forest', 'woodland', 'tundra'], herd: [1, 2], coat: 'brown', migrate: 0.10 },
      { id: 'eurasian_lynx', name: 'Eurasian Lynx', massKg: 22, diet: 'ambush_predator', biomes: ['taiga', 'temperate_forest', 'woodland', 'steppe'], herd: [1, 1], coat: 'spotted_tawny', migrate: 0.05 },
      { id: 'red_fox', name: 'Red Fox', massKg: 6.5, diet: 'omnivore', biomes: ['temperate_forest', 'woodland', 'grassland', 'steppe', 'mediterranean', 'semi_arid', 'desert', 'floodplain', 'tundra'], herd: [1, 2], coat: 'red', migrate: 0 },
      { id: 'asiatic_lion', name: 'Asiatic Lion', massKg: 165, diet: 'ambush_predator', biomes: ['semi_arid', 'mediterranean', 'floodplain', 'desert'], herd: [2, 8], coat: 'tawny', migrate: 0.10 },
      { id: 'snow_leopard', name: 'Snow Leopard', massKg: 45, diet: 'ambush_predator', biomes: ['cold_desert', 'steppe', 'tundra'], herd: [1, 1], coat: 'pale_spotted', migrate: 0.15 },
    ],
    aquatic: ['carp', 'trout', 'sturgeon', 'nile_perch', 'eel', 'mullet'],
    materials: ['timber', 'stone', 'mudbrick', 'clay_tile', 'felt', 'reed'],
    agriAdoptionQ: 1000,
  },
  indomalayan: {
    crops: ['rice', 'millet', 'wheat', 'cotton', 'sugarcane', 'sesame', 'taro', 'banana', 'tea'],
    domestic: ['water_buffalo', 'zebu_cattle', 'chicken', 'pig', 'goat', 'horse', 'elephant_tame', 'dog'],
    herbivores: [
      { id: 'sambar', name: 'Sambar Deer', massKg: 210, diet: 'browser', biomes: ['tropical_seasonal', 'tropical_rainforest', 'woodland', 'floodplain', 'temperate_forest'], herd: [2, 8], coat: 'dark_brown', migrate: 0.10 },
      { id: 'chital', name: 'Axis Deer', massKg: 65, diet: 'grazer', biomes: ['savanna', 'tropical_seasonal', 'grassland', 'floodplain', 'woodland'], herd: [8, 35], coat: 'spotted_rufous', migrate: 0.15 },
      { id: 'wild_water_buffalo', name: 'Wild Water Buffalo', massKg: 850, diet: 'grazer', biomes: ['floodplain', 'tropical_seasonal', 'savanna', 'tropical_rainforest'], herd: [6, 20], coat: 'slate', migrate: 0.15 },
      { id: 'asian_elephant', name: 'Asian Elephant', massKg: 3600, diet: 'browser', biomes: ['tropical_seasonal', 'tropical_rainforest', 'savanna', 'floodplain'], herd: [5, 16], coat: 'grey', migrate: 0.35 },
      { id: 'nilgai', name: 'Nilgai Antelope', massKg: 190, diet: 'browser', biomes: ['semi_arid', 'savanna', 'grassland', 'floodplain'], herd: [4, 14], coat: 'blue_grey', migrate: 0.15 },
      { id: 'muntjac', name: 'Barking Deer', massKg: 22, diet: 'browser', biomes: ['tropical_rainforest', 'tropical_seasonal', 'woodland', 'temperate_forest'], herd: [1, 2], coat: 'chestnut', migrate: 0 },
    ],
    predators: [
      { id: 'bengal_tiger', name: 'Tiger', massKg: 190, diet: 'ambush_predator', biomes: ['tropical_seasonal', 'tropical_rainforest', 'floodplain', 'savanna', 'woodland', 'temperate_forest'], herd: [1, 1], coat: 'striped_ochre', migrate: 0.10 },
      { id: 'indian_leopard', name: 'Leopard', massKg: 58, diet: 'ambush_predator', biomes: ['tropical_seasonal', 'tropical_rainforest', 'savanna', 'semi_arid', 'woodland', 'grassland', 'temperate_forest'], herd: [1, 1], coat: 'rosette_gold', migrate: 0.05 },
      { id: 'dhole', name: 'Asiatic Wild Dog', massKg: 16, diet: 'pursuit_predator', biomes: ['tropical_seasonal', 'tropical_rainforest', 'savanna', 'woodland'], herd: [5, 14], coat: 'rust_red', migrate: 0.15 },
      { id: 'golden_jackal', name: 'Golden Jackal', massKg: 10, diet: 'scavenger', biomes: ['semi_arid', 'savanna', 'floodplain', 'grassland', 'desert'], herd: [2, 5], coat: 'golden', migrate: 0.05 },
    ],
    aquatic: ['rohu_carp', 'catfish', 'mahseer', 'snakehead', 'gharial'],
    materials: ['bamboo', 'timber', 'fired_brick', 'mudbrick', 'stone', 'thatch'],
    agriAdoptionQ: 1020,
  },
  afrotropical: {
    crops: ['sorghum', 'pearl_millet', 'teff', 'yam', 'cowpea', 'oil_palm'],
    domestic: ['cattle', 'goat', 'sheep', 'donkey', 'camel', 'dog', 'guineafowl'],
    herbivores: [
      { id: 'wildebeest', name: 'Blue Wildebeest', massKg: 210, diet: 'grazer', biomes: ['savanna', 'grassland', 'semi_arid'], herd: [20, 120], coat: 'slate_brindle', migrate: 0.85 },
      { id: 'plains_zebra', name: 'Plains Zebra', massKg: 290, diet: 'grazer', biomes: ['savanna', 'grassland', 'semi_arid'], herd: [8, 40], coat: 'striped', migrate: 0.65 },
      { id: 'african_elephant', name: 'African Elephant', massKg: 4800, diet: 'browser', biomes: ['savanna', 'tropical_seasonal', 'tropical_rainforest', 'floodplain'], herd: [6, 22], coat: 'grey', migrate: 0.40 },
      { id: 'impala', name: 'Impala', massKg: 55, diet: 'browser', biomes: ['savanna', 'woodland', 'semi_arid', 'floodplain'], herd: [10, 45], coat: 'rufous', migrate: 0.20 },
      { id: 'oryx', name: 'Scimitar Oryx', massKg: 170, diet: 'grazer', biomes: ['desert', 'hot_desert', 'semi_arid'], herd: [6, 24], coat: 'cream', migrate: 0.55 },
      { id: 'duiker', name: 'Forest Duiker', massKg: 18, diet: 'browser', biomes: ['tropical_rainforest', 'tropical_seasonal'], herd: [1, 2], coat: 'bay', migrate: 0 },
      { id: 'hippo', name: 'Hippopotamus', massKg: 1600, diet: 'grazer', biomes: ['floodplain', 'savanna', 'tropical_seasonal'], herd: [6, 20], coat: 'slate_pink', migrate: 0.05 },
    ],
    predators: [
      { id: 'african_lion', name: 'African Lion', massKg: 180, diet: 'ambush_predator', biomes: ['savanna', 'grassland', 'semi_arid', 'floodplain'], herd: [3, 12], coat: 'tawny', migrate: 0.15 },
      { id: 'spotted_hyena', name: 'Spotted Hyena', massKg: 62, diet: 'scavenger', biomes: ['savanna', 'semi_arid', 'grassland', 'desert'], herd: [4, 16], coat: 'spotted_ochre', migrate: 0.15 },
      { id: 'african_leopard', name: 'African Leopard', massKg: 56, diet: 'ambush_predator', biomes: ['tropical_rainforest', 'tropical_seasonal', 'savanna', 'woodland', 'floodplain'], herd: [1, 1], coat: 'rosette_gold', migrate: 0.05 },
      { id: 'painted_dog', name: 'African Wild Dog', massKg: 25, diet: 'pursuit_predator', biomes: ['savanna', 'semi_arid', 'woodland'], herd: [6, 18], coat: 'mottled', migrate: 0.30 },
    ],
    aquatic: ['tilapia', 'nile_perch', 'catfish', 'nile_crocodile'],
    materials: ['mudbrick', 'thatch', 'timber', 'stone', 'reed'],
    agriAdoptionQ: 720,
  },
  nearctic: {
    crops: ['maize', 'squash', 'beans', 'sunflower', 'chenopod'],
    domestic: ['dog', 'turkey'],
    herbivores: [
      { id: 'american_bison', name: 'American Bison', massKg: 780, diet: 'grazer', biomes: ['grassland', 'steppe', 'semi_arid', 'woodland'], herd: [15, 90], coat: 'dark_shaggy', migrate: 0.70 },
      { id: 'pronghorn', name: 'Pronghorn', massKg: 52, diet: 'browser', biomes: ['steppe', 'cold_desert', 'semi_arid', 'desert', 'grassland'], herd: [8, 35], coat: 'tan_white', migrate: 0.55 },
      { id: 'white_tailed_deer', name: 'White-tailed Deer', massKg: 75, diet: 'browser', biomes: ['temperate_forest', 'woodland', 'grassland', 'floodplain', 'mediterranean'], herd: [3, 12], coat: 'tawny', migrate: 0.20 },
      { id: 'wapiti', name: 'Wapiti Elk', massKg: 310, diet: 'grazer', biomes: ['temperate_forest', 'taiga', 'woodland', 'grassland', 'steppe'], herd: [8, 30], coat: 'buff_brown', migrate: 0.45 },
      { id: 'caribou', name: 'Caribou', massKg: 145, diet: 'grazer', biomes: ['tundra', 'taiga'], herd: [20, 100], coat: 'pale_grey', migrate: 0.90 },
      { id: 'bighorn', name: 'Bighorn Sheep', massKg: 85, diet: 'grazer', biomes: ['cold_desert', 'desert', 'steppe', 'semi_arid'], herd: [5, 18], coat: 'grey_brown', migrate: 0.20 },
      { id: 'wild_turkey', name: 'Wild Turkey', massKg: 7.5, diet: 'omnivore', biomes: ['temperate_forest', 'woodland', 'grassland', 'floodplain'], herd: [6, 20], coat: 'bronze_plumage', migrate: 0.10 },
    ],
    predators: [
      { id: 'timber_wolf', name: 'Timber Wolf', massKg: 44, diet: 'pursuit_predator', biomes: ['taiga', 'tundra', 'temperate_forest', 'woodland', 'grassland', 'steppe', 'cold_desert'], herd: [4, 10], coat: 'grey', migrate: 0.25 },
      { id: 'grizzly_bear', name: 'Grizzly Bear', massKg: 260, diet: 'omnivore', biomes: ['taiga', 'temperate_forest', 'temperate_rainforest', 'tundra', 'steppe'], herd: [1, 2], coat: 'grizzled_brown', migrate: 0.15 },
      { id: 'cougar', name: 'Cougar', massKg: 64, diet: 'ambush_predator', biomes: ['temperate_forest', 'woodland', 'steppe', 'cold_desert', 'desert', 'semi_arid', 'mediterranean'], herd: [1, 1], coat: 'tawny', migrate: 0.10 },
      { id: 'coyote', name: 'Coyote', massKg: 15, diet: 'omnivore', biomes: ['steppe', 'cold_desert', 'desert', 'semi_arid', 'grassland', 'woodland'], herd: [1, 4], coat: 'buff_grey', migrate: 0.05 },
    ],
    aquatic: ['salmon', 'trout', 'catfish', 'sturgeon', 'pike'],
    materials: ['timber', 'bark', 'adobe', 'stone', 'hide', 'thatch'],
    agriAdoptionQ: 520,
  },
  neotropical: {
    crops: ['maize', 'potato', 'quinoa', 'cassava', 'squash', 'beans', 'cacao', 'amaranth', 'chili'],
    domestic: ['llama', 'alpaca', 'guinea_pig', 'turkey', 'muscovy_duck', 'dog'],
    herbivores: [
      { id: 'guanaco', name: 'Guanaco', massKg: 110, diet: 'grazer', biomes: ['steppe', 'cold_desert', 'grassland', 'semi_arid', 'desert'], herd: [6, 25], coat: 'cinnamon', migrate: 0.40 },
      { id: 'vicuna', name: 'Vicuna', massKg: 48, diet: 'grazer', biomes: ['steppe', 'cold_desert', 'tundra'], herd: [5, 18], coat: 'golden_fleece', migrate: 0.25 },
      { id: 'tapir', name: 'Lowland Tapir', massKg: 230, diet: 'browser', biomes: ['tropical_rainforest', 'tropical_seasonal', 'floodplain'], herd: [1, 2], coat: 'dark_brown', migrate: 0.05 },
      { id: 'capybara', name: 'Capybara', massKg: 52, diet: 'grazer', biomes: ['floodplain', 'tropical_rainforest', 'tropical_seasonal', 'savanna'], herd: [6, 24], coat: 'coarse_brown', migrate: 0.05 },
      { id: 'brocket_deer', name: 'Brocket Deer', massKg: 28, diet: 'browser', biomes: ['tropical_rainforest', 'tropical_seasonal', 'woodland', 'temperate_forest'], herd: [1, 2], coat: 'red_brown', migrate: 0 },
      { id: 'peccary', name: 'Collared Peccary', massKg: 24, diet: 'omnivore', biomes: ['tropical_seasonal', 'tropical_rainforest', 'savanna', 'semi_arid', 'woodland'], herd: [6, 22], coat: 'grizzled_black', migrate: 0.10 },
      { id: 'white_tailed_meso', name: 'Mesoamerican Deer', massKg: 55, diet: 'browser', biomes: ['woodland', 'grassland', 'tropical_seasonal', 'semi_arid'], herd: [3, 10], coat: 'fawn', migrate: 0.10 },
    ],
    predators: [
      { id: 'jaguar', name: 'Jaguar', massKg: 92, diet: 'ambush_predator', biomes: ['tropical_rainforest', 'tropical_seasonal', 'floodplain', 'savanna', 'woodland'], herd: [1, 1], coat: 'rosette_gold', migrate: 0.05 },
      { id: 'puma', name: 'Puma', massKg: 60, diet: 'ambush_predator', biomes: ['steppe', 'cold_desert', 'grassland', 'woodland', 'temperate_forest', 'semi_arid', 'tropical_seasonal'], herd: [1, 1], coat: 'tawny', migrate: 0.10 },
      { id: 'spectacled_bear', name: 'Andean Bear', massKg: 130, diet: 'omnivore', biomes: ['woodland', 'temperate_forest', 'grassland', 'tropical_seasonal'], herd: [1, 1], coat: 'black_ringed', migrate: 0.10 },
      { id: 'culpeo', name: 'Andean Fox', massKg: 9, diet: 'omnivore', biomes: ['steppe', 'cold_desert', 'desert', 'grassland'], herd: [1, 2], coat: 'rufous_grey', migrate: 0.05 },
    ],
    aquatic: ['arapaima', 'catfish', 'piranha', 'caiman', 'titi_killifish'],
    materials: ['stone', 'adobe', 'timber', 'thatch', 'palm', 'reed'],
    agriAdoptionQ: 720,
  },
  australasian: {
    crops: ['taro', 'yam', 'banana', 'wild_millet'],
    domestic: ['dingo'],
    herbivores: [
      { id: 'red_kangaroo', name: 'Red Kangaroo', massKg: 66, diet: 'grazer', biomes: ['desert', 'hot_desert', 'semi_arid', 'savanna', 'grassland'], herd: [4, 24], coat: 'red_ochre', migrate: 0.35 },
      { id: 'grey_kangaroo', name: 'Eastern Grey Kangaroo', massKg: 54, diet: 'grazer', biomes: ['woodland', 'grassland', 'temperate_forest', 'mediterranean'], herd: [5, 20], coat: 'silver_grey', migrate: 0.15 },
      { id: 'wallaby', name: 'Brush Wallaby', massKg: 16, diet: 'browser', biomes: ['temperate_forest', 'woodland', 'tropical_seasonal', 'tropical_rainforest'], herd: [2, 8], coat: 'grey_brown', migrate: 0.05 },
      { id: 'wombat', name: 'Common Wombat', massKg: 28, diet: 'grazer', biomes: ['temperate_forest', 'woodland', 'grassland'], herd: [1, 2], coat: 'coarse_brown', migrate: 0 },
      { id: 'emu', name: 'Emu', massKg: 38, diet: 'omnivore', biomes: ['semi_arid', 'savanna', 'grassland', 'woodland', 'desert'], herd: [2, 12], coat: 'shaggy_brown', migrate: 0.40 },
    ],
    predators: [
      { id: 'dingo', name: 'Dingo', massKg: 16, diet: 'pursuit_predator', biomes: ['desert', 'hot_desert', 'semi_arid', 'savanna', 'grassland', 'woodland', 'temperate_forest'], herd: [2, 7], coat: 'ginger', migrate: 0.15 },
      { id: 'thylacine', name: 'Thylacine', massKg: 24, diet: 'ambush_predator', biomes: ['temperate_forest', 'woodland', 'grassland', 'temperate_rainforest'], herd: [1, 2], coat: 'striped_tan', migrate: 0.05 },
      { id: 'wedge_eagle', name: 'Wedge-tailed Eagle', massKg: 4.2, diet: 'scavenger', biomes: ['desert', 'semi_arid', 'savanna', 'grassland', 'woodland'], herd: [1, 2], coat: 'dark_brown', migrate: 0.10 },
    ],
    aquatic: ['murray_cod', 'barramundi', 'eel', 'saltwater_croc'],
    materials: ['bark', 'timber', 'stone', 'thatch'],
    agriAdoptionQ: 200,
  },
  oceania: {
    crops: ['taro', 'yam', 'breadfruit', 'coconut', 'banana'],
    domestic: ['pig', 'chicken', 'dog'],
    herbivores: [
      { id: 'fruit_bat', name: 'Flying Fox', massKg: 0.9, diet: 'browser', biomes: ['tropical_rainforest', 'tropical_seasonal', 'woodland'], herd: [10, 60], coat: 'dark_brown', migrate: 0.15 },
      { id: 'junglefowl', name: 'Island Fowl', massKg: 1.4, diet: 'omnivore', biomes: ['tropical_rainforest', 'tropical_seasonal', 'savanna'], herd: [3, 12], coat: 'rufous', migrate: 0 },
    ],
    predators: [
      { id: 'sea_eagle', name: 'Pacific Sea Eagle', massKg: 3.5, diet: 'fisher', biomes: ['tropical_rainforest', 'tropical_seasonal', 'savanna', 'woodland'], herd: [1, 2], coat: 'white_grey', migrate: 0.10 },
    ],
    aquatic: ['tuna', 'parrotfish', 'mullet', 'reef_shark'],
    materials: ['palm', 'timber', 'bamboo', 'coral_stone', 'thatch'],
    agriAdoptionQ: 600,
  },
  antarctic: {
    crops: [], domestic: [], herbivores: [], predators: [], aquatic: ['krill', 'toothfish'],
    materials: ['ice', 'stone'], agriAdoptionQ: 0,
  },
};

/* ── IO Helpers (Node + Browser, .bin.gz via DecompressionStream) ────────────────────────── */
const isBrowser = () => typeof window !== 'undefined' && typeof fetch === 'function';

async function fetchBytes(relPath, baseUrl = '') {
  if (isBrowser()) {
    // A layer that is not there is simply absent; it must never take the whole Earth down with it.
    const r = await fetch(baseUrl + relPath).catch(() => null);
    if (!r || !r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  }
  const { readFile } = await import('node:fs/promises');
  const candidates = [
    new URL('../../../../' + relPath, import.meta.url),
    new URL('../pkg/' + relPath, import.meta.url),
  ];
  for (const u of candidates) {
    try {
      const b = await readFile(u);
      return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    } catch {}
  }
  return null;
}

export async function fetchJSON(relPath, baseUrl = '') {
  const bytes = await fetchBytes(relPath, baseUrl);
  if (!bytes) return null;
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function gunzipBytes(gzBytes) {
  if (typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(gzBytes);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    return out;
  }
  const { gunzipSync } = await import('node:zlib');
  const b = gunzipSync(gzBytes);
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

function typedFromBytes(bytes, type) {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  switch ((type || 'int16').toLowerCase()) {
    case 'int8': case 'i8': return new Int8Array(ab);
    case 'uint8': case 'u8': return new Uint8Array(ab);
    case 'int16': case 'i16': return new Int16Array(ab);
    case 'uint16': case 'u16': return new Uint16Array(ab);
    case 'int32': case 'i32': return new Int32Array(ab);
    case 'uint32': case 'u32': return new Uint32Array(ab);
    case 'float32': case 'f32': return new Float32Array(ab);
    default: return new Int16Array(ab);
  }
}

function paethPred(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function undoPred(src, w, h, kind) {
  const n = w * h, bits16 = src.BYTES_PER_ELEMENT === 2, signed = src instanceof Int16Array;
  const out = signed ? new Int16Array(n) : bits16 ? new Uint16Array(n) : new Uint8Array(n);
  const mask = bits16 ? 0xffff : 0xff;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const left = x ? out[i - 1] : 0, up = y ? out[i - w] : 0, ul = x && y ? out[i - w - 1] : 0;
      let pred = 0;
      if (kind === 'left') pred = left;
      else if (kind === 'up') pred = up;
      else if (kind === 'avg') pred = (left + up) >> 1;
      else if (kind === 'paeth') pred = paethPred(left, up, ul);
      else if (kind === 'grad') pred = left + up - ul;
      const v = (src[i] + pred) & mask;
      out[i] = signed ? (v << 16) >> 16 : v;
    }
  }
  return out;
}

/* spec.pack: planes | left|up|avg|paeth|grad | *-planes | delta | delta-* */
export function unpackLayer(bytes, spec, prev = null) {
  const pack = spec && spec.pack;
  if (!pack) return typedFromBytes(bytes, spec && spec.type);
  const w = spec.w, h = spec.h, n = w * h;
  let kind = pack, delta = false;
  if (kind === 'delta' || kind.startsWith('delta-')) { delta = true; kind = kind === 'delta' ? '' : kind.slice(6); }
  let raw = bytes;
  if (kind === 'planes' || kind.endsWith('-planes')) {
    const joined = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { joined[i * 2] = bytes[i]; joined[i * 2 + 1] = bytes[n + i]; }
    raw = joined;
    kind = kind === 'planes' ? '' : kind.slice(0, -7);
  }
  let arr = typedFromBytes(raw, spec.type);
  if (kind) arr = undoPred(arr, w, h, kind);
  if (delta) {
    if (!prev) throw new Error('delta pack missing previous month');
    const out = arr instanceof Int16Array ? new Int16Array(n) : arr instanceof Uint16Array ? new Uint16Array(n) : new Uint8Array(n);
    if (out instanceof Uint8Array) for (let i = 0; i < n; i++) out[i] = (arr[i] + prev[i]) & 255;
    else for (let i = 0; i < n; i++) out[i] = arr[i] + prev[i];
    arr = out;
  }
  return arr;
}

export async function loadTypedLayer(relPath, type, baseUrl = '', spec = null, prev = null) {
  const raw = await fetchBytes(relPath, baseUrl);
  if (!raw) return null;
  const bytes = relPath.endsWith('.gz') ? await gunzipBytes(raw) : raw;
  if (spec && spec.pack) return unpackLayer(bytes, spec, prev);
  return typedFromBytes(bytes, type);
}

function decodeBase64(b64) {
  if (typeof Buffer !== 'undefined') {
    const b = Buffer.from(b64, 'base64');
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  }
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

/* ── Decode v1 (scaled i16) OR v2 (left_up_avg predictor + variable-step levels table) elevation ── */
function decodeElevBuffer(rawBytes, w, h, spec) {
  const n = w * h;
  if (spec && spec.pack) {
    const unpacked = unpackLayer(rawBytes, spec);
    rawBytes = new Uint8Array(unpacked.buffer, unpacked.byteOffset, unpacked.byteLength);
  }
  const ab = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);
  let codes = new Int16Array(ab, 0, Math.min(n, (ab.byteLength / 2) | 0));
  if (spec && spec.predictor === 'left_up_avg') {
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
  const out = new Int16Array(n);
  const metres = spec && spec.levels && (spec.levels.metres || (Array.isArray(spec.levels) ? spec.levels : null));
  if (metres && metres.length) {
    const hi = metres.length - 1;
    for (let i = 0; i < n; i++) {
      const c = codes[i];
      out[i] = c <= 0 ? metres[0] : c >= hi ? metres[hi] : metres[c];
    }
  } else {
    const sc = (spec && spec.scale != null) ? spec.scale : 1;
    const off = (spec && spec.offset != null) ? spec.offset : 0;
    if (sc === 1 && off === 0) {
      out.set(codes);
    } else {
      for (let i = 0; i < n; i++) out[i] = Math.round(codes[i] * sc + off);
    }
  }
  return out;
}

/* ── Decode EV1 river/lake/coast vector polylines (rivers.bin.gz) ────────────────────────── */
function decodeEV1Polylines(bytes) {
  if (!bytes || bytes.length < 8) return [];
  if (bytes[0] !== 0x45 || bytes[1] !== 0x56 || bytes[2] !== 0x31) return []; // 'EV1'
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nLines = dv.getUint32(4, true);
  const lines = [];
  let p = 8;
  for (let li = 0; li < nLines && p + 4 <= bytes.length; li++) {
    const kind = bytes[p];
    const cls = bytes[p + 1];
    const nPts = dv.getUint16(p + 2, true);
    p += 4;
    if (p + nPts * 4 > bytes.length) break;
    const pts = new Float32Array(nPts * 2);
    let minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
    for (let k = 0; k < nPts; k++) {
      const lng = dv.getInt16(p, true) * 0.01;
      const lat = dv.getInt16(p + 2, true) * 0.01;
      p += 4;
      pts[k * 2] = lng; pts[k * 2 + 1] = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
    lines.push({ kind, cls, nPts, pts, minLng, maxLng, minLat, maxLat });
  }
  return lines;
}

/* ── Prebake Mountain-Front Piedmont Runoff (720x360, ~6 ms): feeds coastal/basin arid oases
 * (Peruvian desert coast / Lima, Iranian plateau qanats, Samarkand, Tarim) from adjacent wet mountains! */
function bakePiedmontRunoff(climElevQ, pYearQ, w, h) {
  const out = new Uint16Array(w * h); // mm/yr equivalent mountain-front irrigation water
  for (let y = 2; y < h - 2; y++) {
    const ro = y * w;
    for (let x = 0; x < w; x++) {
      const i = ro + x;
      const p0 = pYearQ[i];
      if (p0 >= 320) continue; // only dry piedmonts need mountain runoff
      const e0 = climElevQ[i];
      if (e0 > 1200) continue; // piedmont alluvial fans sit below 1200 m (coastal cells may have negative mean climElev)
      const baseE = e0 > 0 ? e0 : 0;
      let bestMm = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = y + dy;
        const nro = ny * w;
        for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 > 5) continue;
          const nx = (x + dx + w) % w;
          const ni = nro + nx;
          const de = climElevQ[ni] - baseE;
          const np = pYearQ[ni];
          if (de >= 600 && np >= 480) {
            const distDec = d2 <= 1 ? 1024 : d2 <= 2 ? 780 : 540;
            const mm = (((Math.min(1400, np) * Math.min(1600, de)) / 2400 | 0) * distDec) >> 10;
            if (mm > bestMm) bestMm = mm;
          }
        }
      }
      if (bestMm > 0) out[i] = Math.min(680, bestMm);
    }
  }
  return out;
}

/* ── Biogeographic Realm Classifier ──────────────────────────────────────────────────────── */
export function classifyRealmId(lng, lat) {
  if (lat < -60) return 8; // antarctic
  if (lng < -30) {
    if (lat >= 22 || (lat >= 19 && lng < -102)) return 4; // nearctic
    return 5; // neotropical (Mesoamerica + South America)
  }
  if ((lng > 165 && lat > -26 && lat < 26) || (lng < -125 && lat > -30 && lat < 26)) return 7; // oceania
  if (lng >= 112 && lng <= 180 && lat <= 1 && (lat < -9 || lng >= 127)) return 6; // australasian
  if (lng >= 65 && lng <= 128 && lat > -10) {
    const northBound = lng < 76 ? 31 : lng < 97 ? 29 : lng < 105 ? 26 : 24;
    if (lat < northBound) return 2; // indomalayan
  }
  if (lng >= -20 && lng <= 54 && lat < 19) {
    const redSeaLng = 34 + (19 - lat) * 1.4;
    if (lng < redSeaLng || lat < 12) return 3; // afrotropical
  }
  return 1; // palearctic
}

/* ── Integer Bilinear Sampler (cell centres, equirectangular, row 0 north) ───────────────── */
function sampleBilinearQ10(arr, w, h, lngUdeg, latUdeg) {
  let lon = (lngUdeg + 180000000) % 360000000;
  if (lon < 0) lon += 360000000;
  let latD = 90000000 - latUdeg;
  if (latD < 0) latD = 0; else if (latD > 180000000) latD = 180000000;

  const fxQ10 = Math.floor((lon * w * 1024) / 360000000) - 512;
  const fyQ10 = Math.floor((latD * h * 1024) / 180000000) - 512;

  const x0 = fxQ10 >> 10;
  const y0 = fyQ10 >> 10;
  const tx = fxQ10 & 1023;
  const ty = fyQ10 & 1023;

  let cx0 = x0 % w; if (cx0 < 0) cx0 += w;
  const cx1 = cx0 + 1 < w ? cx0 + 1 : 0;
  const cy0 = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0;
  const cy1 = y0 + 1 < 0 ? 0 : y0 + 1 >= h ? h - 1 : y0 + 1;

  const r0 = cy0 * w, r1 = cy1 * w;
  const v00 = arr[r0 + cx0], v10 = arr[r0 + cx1];
  const v01 = arr[r1 + cx0], v11 = arr[r1 + cx1];
  const a = v00 + (((v10 - v00) * tx + 512) >> 10);
  const b = v01 + (((v11 - v01) * tx + 512) >> 10);
  return a + (((b - a) * ty + 512) >> 10);
}

function sampleNearest(arr, w, h, lngUdeg, latUdeg) {
  let lon = (lngUdeg + 180000000) % 360000000;
  if (lon < 0) lon += 360000000;
  let latD = 90000000 - latUdeg;
  if (latD < 0) latD = 0; else if (latD > 179999999) latD = 179999999;
  const x = Math.floor((lon * w) / 360000000) % w;
  const y = Math.floor((latD * h) / 180000000);
  return arr[(y >= h ? h - 1 : y) * w + x];
}

/* ── Fast O(W*H) Integral-Image Monsoon Prebake ──────────────────────────────────────────── */
function bakeMonsoonGrid(land, W, H) {
  const out = new Uint16Array(W * H);
  const PW = W * 2 + 1, PH = H + 1;
  const pref = new Int32Array(PW * PH);
  for (let r = 0; r < H; r++) {
    let rowSum = 0;
    const ro = (r + 1) * PW, rp = r * PW;
    for (let c = 0; c < W * 2; c++) {
      rowSum += land[r * W + (c % W)];
      pref[ro + c + 1] = pref[rp + c + 1] + rowSum;
    }
  }
  const rectSum = (r0, r1, c0, c1) => {
    const a = clampI(r0, 0, H), b = clampI(r1 + 1, 0, H);
    if (b <= a || c1 < c0) return { sum: 0, area: 0 };
    const cc0 = c0 + W, cc1 = c1 + W + 1;
    const sum = pref[b * PW + cc1] - pref[a * PW + cc1] - pref[b * PW + cc0] + pref[a * PW + cc0];
    return { sum, area: (b - a) * (cc1 - cc0) };
  };
  const R = 26;
  for (let r = 0; r < H; r++) {
    const lat = 90 - (r + 0.5);
    const dl = Math.round(Math.abs(lat) - 22);
    const latGateQ = expNegQ10(((dl * dl * 64) / 242) | 0);
    if (latGateQ < 40) continue;
    const drWind = lat >= 0 ? 1 : -1;
    const rF0 = drWind > 0 ? r + 3 : r - R, rF1 = drWind > 0 ? r + R : r - 3;
    const rB0 = drWind > 0 ? r - R : r + 3, rB1 = drWind > 0 ? r - 3 : r + R;
    for (let c = 0; c < W; c++) {
      const fW = rectSum(rF0, rF1, c - 13, c + R);
      const fB = rectSum(rB0, rB1, c - R, c + 13);
      const oceanQ = fW.area > 0 ? (((fW.area - fW.sum) << 10) / fW.area) | 0 : 0;
      const landQ = fB.area > 0 ? ((fB.sum << 10) / fB.area) | 0 : 0;
      const m = ((((oceanQ * landQ) >> 10) * 2150) >> 10);
      const g = (m * latGateQ) >> 10;
      out[r * W + c] = g > 1024 ? 1024 : g;
    }
  }
  return out;
}

/* ── Connected River Component Size (pure graph physics: long river = big discharge) ──────── */
function bakeRiverFallback(riverDist360, accum, demW, demH) {
  const RW = 360, RH = 180;
  const compSize = new Uint16Array(RW * RH);
  const visited = new Uint8Array(RW * RH);
  const queue = new Int32Array(RW * RH);
  for (let i = 0; i < RW * RH; i++) {
    if (visited[i] || riverDist360[i] !== 0) continue;
    let h = 0, t = 0;
    queue[t++] = i; visited[i] = 1;
    while (h < t) {
      const cur = queue[h++], cx = cur % RW, cy = (cur / RW) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy; if (ny < 0 || ny >= RH) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = (cx + dx + RW) % RW, ni = ny * RW + nx;
          if (!visited[ni] && riverDist360[ni] === 0) { visited[ni] = 1; queue[t++] = ni; }
        }
      }
    }
    const sz = t > 65535 ? 65535 : t;
    for (let k = 0; k < t; k++) compSize[queue[k]] = sz;
  }
  const nearComp = new Uint16Array(compSize);
  for (let pass = 0; pass < 3; pass++) {
    const src = nearComp.slice();
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      const i = y * RW + x;
      let best = src[i];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy; if (ny < 0 || ny >= RH) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const v = src[ny * RW + ((x + dx + RW) % RW)];
          if (v > best) best = v;
        }
      }
      nearComp[i] = best;
    }
  }

  const W = 720, H = 360;
  const distKm = new Uint16Array(W * H);
  const sizeQ = new Uint16Array(W * H);
  const accScaleX = demW / W, accScaleY = demH / H;
  for (let y = 0; y < H; y++) {
    const ry = y >> 1;
    const latDeg = clampI(Math.abs(90 - (((y + 0.5) * 180) / H)) | 0, 0, 90);
    const cosQ = COS_DEG_Q10[latDeg];
    const cellKm = ((111 * (512 + (cosQ >> 1))) >> 10) || 40;
    for (let x = 0; x < W; x++) {
      const rx = x >> 1;
      const ri = ry * RW + rx;
      const rd = riverDist360[ri];
      let maxAcc = 1;
      if (accum) {
        const ax0 = (x * accScaleX) | 0, ay0 = (y * accScaleY) | 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const a = accum[Math.min(demH - 1, ay0 + dy) * demW + ((ax0 + dx) % demW)];
          if (a > maxAcc) maxAcc = a;
        }
      }
      const dKm = rd === 255 ? 2500 : rd === 0 ? (maxAcc >= 12 ? 3 : 10) : rd * cellKm;
      const dKmFinal = maxAcc >= 30 && dKm > 10 ? 10 : maxAcc >= 12 && dKm > 24 ? 24 : dKm;
      distKm[y * W + x] = dKmFinal > 65535 ? 65535 : dKmFinal;

      const cLen = nearComp[ri];
      const neSize = cLen <= 0 ? 0 : clampI(300 + isqrt(cLen) * 62, 0, 980);
      const accSize = maxAcc <= 2 ? 0 : clampI(isqrt(Math.round(maxAcc) * 16) * 12, 0, 920);
      const prox = rd === 0 ? 1024 : rd === 1 ? 600 : rd === 2 ? 260 : 0;
      const neEff = (neSize * prox) >> 10;
      sizeQ[y * W + x] = neEff > accSize ? neEff : accSize;
    }
  }
  return { w: W, h: H, distKm, sizeQ };
}

/* ── Prebake Cache-Hot Monthly Climate + Summary from data/env CHELSA layers ─────────────── */
function packMonthlyClimate(tempBands, precBands, climElevRaw, dem, demW, demH, w, h, tScale, tOff, pScale, pOff, ceScale, ceOff) {
  const N = w * h;
  const tempMCell = new Int16Array(N * 12);   // 0.1 C, interleaved by cell
  const precMCell = new Uint16Array(N * 12);  // mm, interleaved by cell
  const climElevQ = new Int16Array(N);        // metres
  // Summary per cell (avoids 12-month scan for yearly stats, while tempM/precM stay 1 cache line!)
  const tMeanQ = new Int16Array(N);
  const tColdQ = new Int16Array(N);
  const tWarmQ = new Int16Array(N);
  const pYearQ = new Uint16Array(N);
  const pSeasQ = new Uint16Array(N);
  const dryMon = new Uint8Array(N);
  const growMon = new Uint8Array(N);
  const gddQ = new Uint16Array(N);
  const drySummerFlag = new Uint8Array(N);

  // Derive climElev by box-averaging DEM onto climate grid if climElev layer isn't provided yet
  const sx = demW / w, sy = demH / h;
  for (let y = 0; y < h; y++) {
    const isNorth = y < (h >> 1);
    const dy0 = Math.floor(y * sy), dy1 = Math.max(dy0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (climElevRaw) {
        climElevQ[idx] = Math.round(climElevRaw[idx] * ceScale + ceOff);
      } else {
        const dx0 = Math.floor(x * sx), dx1 = Math.max(dx0 + 1, Math.floor((x + 1) * sx));
        let es = 0, ec = 0;
        for (let yy = dy0; yy < dy1 && yy < demH; yy++) {
          const ro = yy * demW;
          for (let xx = dx0; xx < dx1 && xx < demW; xx++) {
            const ev = dem[ro + xx];
            es += ev > 0 ? ev : 0; ec++;
          }
        }
        climElevQ[idx] = ec ? ((es / ec) | 0) : 0;
      }

      const off = idx * 12;
      let tSum = 0, tMin = 9999, tMax = -9999;
      let pSum = 0, dM = 0, gM = 0, gdd = 0, sumR = 0, winR = 0;
      for (let m = 0; m < 12; m++) {
        const rawT = tempBands[m][idx];
        const t10 = tScale === 0.1 && tOff === 0 ? rawT : Math.round((rawT * tScale + tOff) * 10);
        const rawP = precBands[m][idx];
        const pMm = pScale === 1 && pOff === 0 ? rawP : clampI(Math.round(rawP * pScale + pOff), 0, 4000);
        tempMCell[off + m] = t10;
        precMCell[off + m] = pMm;
        tSum += t10;
        if (t10 < tMin) tMin = t10;
        if (t10 > tMax) tMax = t10;
        pSum += pMm;
        if (pMm < 40) dM++;
        if (t10 >= 50) { gM++; gdd += (t10 - 50) * 3; }
        const isSum = isNorth ? (m >= 4 && m <= 8) : (m <= 2 || m >= 10);
        if (isSum) sumR += pMm; else winR += pMm;
      }
      tMeanQ[idx] = (tSum / 12) | 0;
      tColdQ[idx] = tMin;
      tWarmQ[idx] = tMax;
      pYearQ[idx] = pSum > 65535 ? 65535 : pSum;
      pSeasQ[idx] = pSum > 0 ? clampI(((Math.abs(sumR - winR) * 1000) / pSum) | 0, 0, 1000) : 0;
      dryMon[idx] = dM;
      growMon[idx] = gM;
      gddQ[idx] = gdd > 65535 ? 65535 : gdd;
      drySummerFlag[idx] = (winR * 10 > sumR * 14 && pSum >= 260 && pSum <= 1150) ? 1 : 0;
    }
  }
  return {
    w, h, tempMCell, precMCell, climElevQ,
    tMeanQ, tColdQ, tWarmQ, pYearQ, pSeasQ, dryMon, growMon, gddQ, drySummerFlag,
  };
}

/* ── Prebake Fallback Climate Grid (720x360, 0.5 deg) with ZERO double-lapse ─────────────── */
function bakeClimateFallback(dem, demW, demH, land, distSea, monsoonQ, realPts, truthPts) {
  const W = 720, H = 360;
  const tSeaQ = new Int16Array(W * H);
  const tAmpQ = new Uint16Array(W * H);
  const precipQ = new Uint16Array(W * H);
  const regime = new Uint8Array(W * H);

  const plClim = decodeBase64(PL_CB64);
  for (let y = 0; y < H; y++) {
    const lat = 90 - (y + 0.5) * 0.5;
    const alat = Math.abs(lat);
    const fyQ = clampI(Math.floor(((y + 0.5) * PL_CH * 1024) / H) - 512, 0, (PL_CH - 1) * 1024);
    const y0 = fyQ >> 10, ty = fyQ & 1023;
    const y1 = y0 + 1 < PL_CH ? y0 + 1 : PL_CH - 1;
    for (let x = 0; x < W; x++) {
      const fxQ = Math.floor(((x + 0.5) * PL_CW * 1024) / W) - 512;
      const x0 = fxQ >> 10, tx = fxQ & 1023;
      const cx0 = ((x0 % PL_CW) + PL_CW) % PL_CW, cx1 = (cx0 + 1) % PL_CW;
      const a0 = (y0 * PL_CW + cx0) * 2, b0 = (y0 * PL_CW + cx1) * 2;
      const a1 = (y1 * PL_CW + cx0) * 2, b1 = (y1 * PL_CW + cx1) * 2;
      const bT = (plClim[a0] * (1024 - tx) + plClim[b0] * tx) >> 10;
      const bT2 = (plClim[a1] * (1024 - tx) + plClim[b1] * tx) >> 10;
      const tByteQ = (bT * (1024 - ty) + bT2 * ty) >> 10;
      tSeaQ[y * W + x] = ((tByteQ * 5) >> 1) - 300;

      const bP = (plClim[a0 + 1] * (1024 - tx) + plClim[b0 + 1] * tx) >> 10;
      const bP2 = (plClim[a1 + 1] * (1024 - tx) + plClim[b1 + 1] * tx) >> 10;
      const pByte = (bP * (1024 - ty) + bP2 * ty) >> 10;
      precipQ[y * W + x] = clampI((pByte * pByte) >> 4, 15, 5000);

      const lr = y >> 1, lc = x >> 1;
      const contQ = Math.min(1024, ((distSea[lr * 360 + lc] << 10) / 20) | 0);
      tAmpQ[y * W + x] = clampI(25 + ((contQ * 135) >> 10) + Math.round(alat * 2.2), 10, 290);

      const monQ = monsoonQ[lr * 360 + lc];
      const lng = (x + 0.5) * 0.5 - 180;
      const isMed = (alat >= 30 && alat <= 44) && (
        (lng >= -10 && lng <= 38) ||
        (lng >= -125 && lng <= -114 && lat > 0) ||
        (lng >= -75 && lng <= -68 && lat < 0) ||
        (lng >= 15 && lng <= 24 && lat < 0) ||
        (lng >= 113 && lng <= 122 && lat < 0)
      );
      if (isMed) regime[y * W + x] = 2;
      else if (monQ > 220 || (alat >= 8 && alat <= 28 && precipQ[y * W + x] > 450)) regime[y * W + x] = 1;
      else if (alat > 36 && contQ > 250) regime[y * W + x] = 3;
      else regime[y * W + x] = 0;
    }
  }

  const stations = [];
  const LAPSE_Q = 58;
  if (Array.isArray(realPts)) {
    for (const q of realPts) {
      const e = Math.max(0, sampleBilinearQ10(dem, demW, demH, Math.round(q.lng * 1e6), Math.round(q.lat * 1e6)));
      const tSea = Math.round(q.tempYr * 10 + (e * LAPSE_Q) / 1000);
      const amp = (q.warmest != null && q.coldest != null) ? Math.round((q.warmest - q.coldest) * 5) : null;
      stations.push({ lng: q.lng, lat: q.lat, tSea, p: Math.round(q.precipYr), amp, rDeg: 6, wMax: 760 });
    }
  }
  if (Array.isArray(truthPts)) {
    for (const q of truthPts) {
      const e = Math.max(0, q.elev || 0);
      const tSea = Math.round(q.meanT * 10 + (e * LAPSE_Q) / 1000);
      stations.push({ lng: q.lng, lat: q.lat, tSea, p: Math.round(q.annualP), amp: null, rDeg: 9, wMax: 920 });
    }
  }

  const sumW = new Int32Array(W * H), sumT = new Int32Array(W * H), sumP = new Int32Array(W * H);
  const sumWA = new Int32Array(W * H), sumA = new Int32Array(W * H), maxW = new Int16Array(W * H);
  for (const st of stations) {
    const cx = Math.floor((st.lng + 180) * 2), cy = Math.floor((90 - st.lat) * 2);
    const rad = st.rDeg * 2, r2Max = rad * rad;
    const y0 = Math.max(0, cy - rad), y1 = Math.min(H - 1, cy + rad);
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy, dy2 = dy * dy, ro = y * W;
      for (let dx = -rad; dx <= rad; dx++) {
        const d2 = dx * dx + dy2;
        if (d2 > r2Max) continue;
        const x = (cx + dx + W) % W;
        const w = (st.wMax * expNegQ10(((d2 * 160) / r2Max) | 0)) >> 10;
        if (w <= 4) continue;
        const idx = ro + x;
        sumW[idx] += w; sumT[idx] += w * st.tSea; sumP[idx] += w * st.p;
        if (w > maxW[idx]) maxW[idx] = w;
        if (st.amp != null) { sumWA[idx] += w; sumA[idx] += w * st.amp; }
      }
    }
  }
  for (let i = 0; i < W * H; i++) {
    const sw = sumW[i];
    if (sw > 0) {
      const blend = maxW[i] > 920 ? 920 : maxW[i];
      tSeaQ[i] = tSeaQ[i] + ((((sumT[i] / sw) | 0) - tSeaQ[i]) * blend >> 10);
      precipQ[i] = clampI(precipQ[i] + ((((sumP[i] / sw) | 0) - precipQ[i]) * blend >> 10), 15, 5000);
    }
    if (sumWA[i] > 0) {
      const blendA = Math.min(820, maxW[i]);
      tAmpQ[i] = clampI(tAmpQ[i] + ((((sumA[i] / sumWA[i]) | 0) - tAmpQ[i]) * blendA >> 10), 10, 300);
    }
  }

  // Pack into exact same interleaved monthly layout so env.at() has one fast codepath!
  const tempBands = Array.from({ length: 12 }, () => new Int16Array(W * H));
  const precBands = Array.from({ length: 12 }, () => new Uint16Array(W * H));
  const climElevZero = new Int16Array(W * H); // sea-level reduced -> climElev = 0
  for (let y = 0; y < H; y++) {
    const isNorth = y < (H >> 1);
    const ro = y * W;
    for (let x = 0; x < W; x++) {
      const i = ro + x;
      const tMean = tSeaQ[i], tAmp = tAmpQ[i], pYr = precipQ[i];
      const regW = PRECIP_REGIME_Q10[regime[i]] || PRECIP_REGIME_Q10[0];
      for (let m = 0; m < 12; m++) {
        const ms = isNorth ? m : (m + 6) % 12;
        tempBands[m][i] = tMean + ((tAmp * MONTH_COS_Q10[ms]) >> 10);
        precBands[m][i] = (pYr * regW[ms]) >> 10;
      }
    }
  }
  return packMonthlyClimate(tempBands, precBands, climElevZero, dem, demW, demH, W, H, 0.1, 0, 1, 0, 1, 0);
}

/* ── Prebake Relief & Slope (computes at max 1440x720 so 2880x1440 DEM loads in < 25ms!) ─── */
function bakeReliefSlope(dem, w, h, hasEnvRelief) {
  const step = w > 1440 ? 2 : 1;
  const sw = (w / step) | 0, sh = (h / step) | 0;
  const relief = hasEnvRelief ? null : new Uint16Array(sw * sh);
  const slopeQ = new Uint16Array(sw * sh);
  const dyM = Math.round((180 / sh) * 111195);
  const dy2M = dyM * 2;
  for (let y = 0; y < sh; y++) {
    const sy = y * step;
    const syU = sy >= step ? sy - step : 0, syD = sy + step < h ? sy + step : h - 1;
    const latDeg = clampI(Math.abs(90 - (((y + 0.5) * 180) / sh)) | 0, 0, 88);
    const cosQ = Math.max(128, COS_DEG_Q10[latDeg]);
    const dx2M = (dy2M * cosQ) >> 10;
    const ro = sy * w, ru = syU * w, rd = syD * w, doff = y * sw;
    for (let x = 0; x < sw; x++) {
      const sx = x * step;
      const sxL = sx >= step ? sx - step : w - step, sxR = sx + step < w ? sx + step : 0;
      const e = dem[ro + sx];
      const eL = dem[ro + sxL], eR = dem[ro + sxR], eU = dem[ru + sx], eD = dem[rd + sx];
      if (relief) {
        const rel = (Math.abs(eL - e) + Math.abs(eR - e) + Math.abs(eU - e) + Math.abs(eD - e)) >> 2;
        relief[doff + x] = rel > 65535 ? 65535 : rel;
      }
      // Clamp submerged ocean bathymetry to sea level (0 m) so offshore trenches do not create fake coastal cliffs!
      const lL = eL > 0 ? eL : 0, lR = eR > 0 ? eR : 0, lU = eU > 0 ? eU : 0, lD = eD > 0 ? eD : 0;
      const gx = (((lR - lL) << 8) / dx2M) | 0;
      const gy = (((lD - lU) << 8) / dy2M) | 0;
      const gMag = isqrt(gx * gx + gy * gy);
      slopeQ[doff + x] = ATAN_TENTH_DEG[gMag > 1024 ? 1024 : gMag];
    }
  }
  return { relief, slopeQ, sw, sh };
}

/* ── Normalize data/env/biota.json into canonical per-realm biota structure ──────────────── */
const AQUATIC_ONLY_HAB = new Set(['river', 'lake', 'reef', 'ocean', 'sea_ice']);
const HAB_TO_BIOMES = {
  tropical_forest: ['tropical_rainforest', 'tropical_seasonal'],
  cloud_forest: ['tropical_rainforest', 'tropical_seasonal'],
  subtropical_forest: ['tropical_seasonal', 'temperate_forest', 'woodland'],
  dry_forest: ['tropical_seasonal', 'savanna', 'woodland'],
  mangrove: ['tropical_seasonal', 'floodplain'],
  temperate_forest: ['temperate_forest', 'temperate_rainforest', 'woodland'],
  boreal: ['taiga'],
  boreal_edge: ['taiga', 'temperate_forest'],
  tundra: ['tundra', 'ice'],
  grassland: ['grassland', 'steppe'],
  montane: ['grassland', 'steppe', 'woodland', 'tundra'],
  savanna: ['savanna', 'semi_arid', 'grassland'],
  savanna_forest: ['savanna', 'woodland', 'tropical_seasonal'],
  bush: ['semi_arid', 'savanna', 'woodland', 'desert'],
  desert: ['desert', 'hot_desert', 'cold_desert'],
  desert_edge: ['semi_arid', 'desert', 'hot_desert', 'cold_desert', 'steppe'],
  wetland: ['floodplain', 'tropical_seasonal', 'temperate_forest'],
  riverine: ['floodplain', 'woodland', 'savanna', 'tropical_seasonal'],
  mediterranean: ['mediterranean', 'woodland', 'semi_arid'],
  coast: ['mediterranean', 'temperate_forest', 'woodland', 'tropical_seasonal', 'floodplain'],
};

function normalizeEnvBiota(rawBiota) {
  if (!rawBiota || !rawBiota.realms) return DEFAULT_BIOTA;
  const keyMap = (k) => {
    const s = String(k).toLowerCase();
    if (s.includes('palearct')) return 'palearctic';
    if (s.includes('indomal')) return 'indomalayan';
    if (s.includes('afrotrop')) return 'afrotropical';
    if (s.includes('nearct')) return 'nearctic';
    if (s.includes('neotrop')) return 'neotropical';
    if (s.includes('austral')) return 'australasian';
    if (s.includes('oceania')) return 'oceania';
    if (s.includes('antarct')) return 'antarctic';
    return s;
  };
  const out = {};
  for (const [k, def] of Object.entries(DEFAULT_BIOTA)) out[k] = { ...def };
  for (const [rawK, rObj] of Object.entries(rawBiota.realms)) {
    const rk = keyMap(rawK);
    const isAmericas = rk === 'nearctic' || rk === 'neotropical';
    const base = out[rk] || { crops: [], domestic: [], herbivores: [], predators: [], aquatic: [], materials: [], agriAdoptionQ: 700 };
    const herbs = [], preds = [], aquas = [];
    if (Array.isArray(rObj.wild)) {
      for (const w of rObj.wild) {
        const rawDiet = String(w.diet || 'grazer').toLowerCase();
        const habs = Array.isArray(w.habitat) ? w.habitat : [];
        const isAquaticOnly = w.id === 'manatee' || rawDiet === 'piscivore' || rawDiet === 'filter' ||
          (habs.length > 0 && habs.every(h => AQUATIC_ONLY_HAB.has(h)));
        if (isAquaticOnly) {
          aquas.push(w.id);
          continue; // Never spawn fish/marine animals as walking land quadrupeds!
        }
        const mappedBiomes = new Set();
        for (const h of habs) {
          const list = HAB_TO_BIOMES[h];
          if (list) for (const b of list) mappedBiomes.add(b);
        }
        const isPred = rawDiet.includes('pred') || rawDiet.includes('carn') || rawDiet === 'scavenger';
        const diet = rawDiet === 'carnivore'
          ? (Array.isArray(w.group) && w.group[1] >= 4 ? 'pursuit_predator' : 'ambush_predator')
          : rawDiet === 'browser_grazer' ? 'grazer' : rawDiet;
        const item = {
          id: w.id, name: w.name || w.id, massKg: w.massKg || 20, diet,
          biomes: mappedBiomes.size ? [...mappedBiomes] : null,
          tempC: w.tempC || null,
          herd: Array.isArray(w.group) ? w.group : [1, 4],
          densityKm2: w.densityKm2 || null,
          active: w.active || 'diurnal',
          coat: w.coat || null,
          migrate: w.migrate ?? (Array.isArray(w.group) && w.group[1] >= 20 ? 0.45 : 0.10),
        };
        if (isPred) preds.push(item);
        else herbs.push(item);
      }
    }
    const cleanCrops = Array.isArray(rObj.crops)
      ? rObj.crops.filter(c => {
        const s = String(c).toLowerCase();
        if (s.includes('_absent') || s.startsWith('no_')) return false;
        if (!isAmericas && (s.includes('maize') || s.includes('potato'))) return false;
        if (isAmericas && (s === 'wheat' || s === 'barley' || s === 'rice')) return false;
        return true;
      })
      : [];
    const cleanDom = Array.isArray(rObj.domestic)
      ? rObj.domestic.map(d => (typeof d === 'string' ? d : d.id)).filter(d => {
        const s = String(d).toLowerCase();
        if (!isAmericas && s.includes('turkey')) return false;
        if (isAmericas && (s === 'horse' || s === 'cattle' || s === 'sheep')) return false;
        return true;
      })
      : [];
    out[rk] = {
      ...base,
      crops: cleanCrops.length ? cleanCrops : base.crops,
      domestic: cleanDom.length ? cleanDom : base.domestic,
      domesticInfo: Array.isArray(rObj.domestic) ? rObj.domestic : [],
      herbivores: herbs.length ? herbs : base.herbivores,
      predators: preds.length ? preds : base.predators,
      aquatic: aquas.length ? [...new Set([...aquas, ...(base.aquatic || [])])] : base.aquatic,
      materials: Array.isArray(rObj.building) && rObj.building.length ? rObj.building : base.materials,
      agriAdoptionQ: base.agriAdoptionQ,
    };
  }
  return out;
}

/* ── Map manifest enum values dynamically into canonical IDs ─────────────────────────────── */
function buildRealmRemap(enumObj) {
  const lut = new Uint8Array(256);
  if (!enumObj) return lut;
  for (const [k, v] of Object.entries(enumObj)) {
    const id = parseInt(k, 10);
    if (!(id >= 0 && id < 256)) continue;
    const s = String(v).toLowerCase();
    if (s.includes('palearct')) lut[id] = 1;
    else if (s.includes('indomal')) lut[id] = 2;
    else if (s.includes('afrotrop')) lut[id] = 3;
    else if (s.includes('nearct')) lut[id] = 4;
    else if (s.includes('neotrop')) lut[id] = 5;
    else if (s.includes('austral')) lut[id] = 6;
    else if (s.includes('oceania')) lut[id] = 7;
    else if (s.includes('antarct')) lut[id] = 8;
    else lut[id] = 0;
  }
  return lut;
}

/* Map RESOLVE 1..14 biome ID + physical climate/floodplain into canonical BIOMES ID (0..17). */
function resolveBiomeId(rawBiome, tempQ, tempColdQ, tempWarmQ, precipSum, rainMoistureQ, floodPlainQ, dryMonths, drySummer, landElevM) {
  if (tempWarmQ < 20) return 1; // ice (Greenland, Antarctica, high glacier peaks)
  if (rawBiome > 0) {
    switch (rawBiome) {
      case 1: // Tropical & Subtropical Moist Broadleaf Forests
        return (tempColdQ >= 178 && precipSum >= 1800 && dryMonths <= 2) ? 16 : 15;
      case 2: // Tropical & Subtropical Dry Broadleaf Forests
        return 15; // tropical_seasonal
      case 3: // Tropical & Subtropical Coniferous Forests (e.g. Valley of Mexico / Teotihuacan!)
        return 11; // woodland
      case 4: // Temperate Broadleaf & Mixed Forests
        return rainMoistureQ < 680 ? 11 : 12; // woodland / temperate_forest
      case 5: // Temperate Conifer Forests
        return (precipSum >= 1700 && landElevM < 1800) ? 13 : (tempQ < 35 ? 3 : 12);
      case 6: // Boreal Forests/Taiga
        return 3; // taiga
      case 7: // Tropical & Subtropical Grasslands, Savannas & Shrublands
        return 14; // savanna
      case 8: // Temperate Grasslands, Savannas & Shrublands
        return (precipSum < 480 || tempQ < 105) ? 4 : 9; // steppe / grassland
      case 9: // Flooded Grasslands & Savannas (Nile Delta, Tigris-Euphrates, Pantanal, Everglades!)
        return 17; // floodplain
      case 10: // Montane Grasslands & Shrublands (Cusco, Altiplano, Tibet, Ethiopian Highlands)
        return (tempQ < 35 && tempWarmQ < 85) ? 2 : (precipSum < 500 ? 4 : 9);
      case 11: // Tundra
        return 2; // tundra
      case 12: // Mediterranean Forests, Woodlands & Scrub (Rome, Athens, Jerusalem, Cape, California)
        return 10; // mediterranean
      case 13: // Deserts & Xeric Shrublands
        if (floodPlainQ > 280) return 17; // river oasis / floodplain (Nile Valley, Mesopotamia, Indus, Meroe!)
        if (tempQ < 125) return precipSum >= 200 ? 4 : 5; // cold steppe / cold_desert (Mongolia, Great Basin vs Taklamakan!)
        if (precipSum >= 260 || rainMoistureQ >= 260) return 8; // semi_arid
        return tempQ >= 235 ? 7 : 6; // hot_desert / desert
      case 14: // Mangroves
        return 15; // tropical_seasonal (coastal mangrove)
      default:
        break;
    }
  }
  // Physical Köppen/Whittaker fallback when rawBiome === 0 (unmapped coastal/polar)
  if (tempWarmQ < 102) return 2; // tundra
  if (floodPlainQ > 300 && rainMoistureQ < 380) return 17; // floodplain
  if (tempQ < 55 && (precipSum < 360 || rainMoistureQ < 560)) return 4; // cold steppe
  if (tempQ < 42) return 3; // taiga
  if (rainMoistureQ < 185 || (precipSum < 180 && tempQ >= 180)) return tempQ >= 235 ? 7 : 6;
  if (rainMoistureQ < 330 && tempQ < 175) return tempQ < 105 ? 4 : 5;
  if (rainMoistureQ < 400) return 8; // semi_arid
  if (landElevM > 3200 && tempQ < 120) return rainMoistureQ < 750 ? 4 : 9;
  if (tempQ < 195 || tempColdQ < 150) {
    if (tempQ >= 115 && drySummer && rainMoistureQ >= 340 && rainMoistureQ < 1180) return 10; // mediterranean (winter-wet, dry-summer)
    if (rainMoistureQ < 600) return tempQ < 95 ? 4 : 9;
    if (rainMoistureQ < 1180) return 11;
    if (precipSum < 1900 || rainMoistureQ < 1850) return 12;
    return 13;
  }
  if (rainMoistureQ < 720) return 14;
  if (tempColdQ >= 180 && precipSum >= 1800 && dryMonths <= 2) return 16;
  return 15;
}

/* ── Main Env Class ──────────────────────────────────────────────────────────────────────── */
export class EnvBase {
  constructor(state) {
    this._s = state;
    this.meta = state.meta;
    this.enums = state.enums;
    this.biota = state.biota;
    this._detailTiles = new Map();
    this._detailLoading = new Map();
    this._riversVec = null;
    this._riversVecPromise = null;
  }

  /* Lazy-load EV1 river vector polylines (data/env/rivers.bin.gz, ~106 KB) for 3D river carving. */
  async loadRiversVec() {
    if (this._riversVec) return this._riversVec;
    if (this._riversVecPromise) return this._riversVecPromise;
    const spec = this._s.riversVecSpec;
    const file = spec && spec.file ? 'data/env/' + spec.file : 'data/env/rivers.bin.gz';
    this._riversVecPromise = (async () => {
      const raw = await fetchBytes(file, this._s.baseUrl);
      if (!raw) { this._riversVec = []; return this._riversVec; }
      const bytes = file.endsWith('.gz') ? await gunzipBytes(raw) : raw;
      this._riversVec = decodeEV1Polylines(bytes);
      return this._riversVec;
    })();
    return this._riversVecPromise;
  }

  /* Query river vector polylines intersecting [lng - r, lng + r] x [lat - r, lat + r]. */
  riversNear(lng, lat, radiusDeg = 0.25) {
    const all = this._riversVec;
    if (!all || !all.length) return [];
    const x0 = lng - radiusDeg, x1 = lng + radiusDeg, y0 = lat - radiusDeg, y1 = lat + radiusDeg;
    const out = [];
    for (let i = 0; i < all.length; i++) {
      const r = all[i];
      if (r.maxLng < x0 || r.minLng > x1 || r.maxLat < y0 || r.minLat > y1) continue;
      // Channel width scales physically with Natural Earth river class (1..10): ~24m up to ~240m
      const widthM = 18 + r.cls * r.cls * 2.2;
      out.push({ cls: r.cls, widthM, nPts: r.nPts, pts: r.pts });
    }
    return out;
  }

  /* Lazy-load 10-degree detail tile (supports v1: 600x600 i16 elev + u8 water AND v2: levels/predictor + river channels). */
  async loadDetailTile(lng, lat) {
    const tSpec = this._s.detailSpec;
    if (!tSpec) return null;
    const deg = tSpec.tileDeg || tSpec.deg || 10;
    const tx = clampI(Math.floor((lng + 180) / deg), 0, Math.round(360 / deg) - 1);
    const ty = clampI(Math.floor((90 - lat) / deg), 0, Math.round(180 / deg) - 1);
    const txS = String(tx).padStart(2, '0'), tyS = String(ty).padStart(2, '0');
    const key = `${txS}_${tyS}`;
    if (this._detailTiles.has(key)) return this._detailTiles.get(key);
    if (this._detailLoading.has(key)) return this._detailLoading.get(key);
    if (Array.isArray(tSpec.tileIndex) && !tSpec.tileIndex.includes(key)) {
      this._detailTiles.set(key, null);
      return null;
    }
    const p = (async () => {
      const tpl = typeof tSpec.tiles === 'string' ? tSpec.tiles : 'detail/{tx}_{ty}.bin.gz';
      const rel = tpl.replace('{tx}', txS).replace('{ty}', tyS).replace('{lat}', String(Math.floor(lat / deg) * deg)).replace('{lng}', String(Math.floor(lng / deg) * deg));
      const raw = await fetchBytes('data/env/' + rel, this._s.baseUrl);
      if (!raw) { this._detailTiles.set(key, null); this._detailLoading.delete(key); return null; }
      const bytes = rel.endsWith('.gz') ? await gunzipBytes(raw) : raw;
      const w = tSpec.w || 600, h = tSpec.h || 600, n = w * h;
      const elev = decodeElevBuffer(bytes.subarray(0, n * 2), w, h, tSpec);
      let water = null, waterDir = null, waterLevel = null;
      const hydroOff = n * 2;
      if (tSpec.predictor === 'left_up_avg' && bytes.length >= hydroOff + 4) {
        // v2 sparse hydro: u32 count, then count * (u16 x, u16 y, u8 class, u8 dir, i16 wsurf)
        const dv = new DataView(bytes.buffer, bytes.byteOffset + hydroOff, bytes.byteLength - hydroOff);
        const cnt = dv.getUint32(0, true);
        if (cnt > 0 && 4 + cnt * 8 <= dv.byteLength) {
          water = new Uint8Array(n);
          waterDir = new Uint8Array(n);
          waterLevel = new Int16Array(n);
          for (let s = 0; s < cnt; s++) {
            const o = 4 + s * 8;
            const sx = dv.getUint16(o, true), sy = dv.getUint16(o + 2, true);
            if (sx < w && sy < h) {
              const idx = sy * w + sx;
              water[idx] = dv.getUint8(o + 4);
              waterDir[idx] = dv.getUint8(o + 5);
              waterLevel[idx] = dv.getInt16(o + 6, true);
            }
          }
        }
      } else if (bytes.length >= n * 3) {
        // v1 dense hydro: w*h u8 water
        water = new Uint8Array(bytes.buffer.slice(bytes.byteOffset + n * 2, bytes.byteOffset + n * 3));
      }
      const tile = { elev, water, waterDir, waterLevel, w, h, tx, ty, lng0: -180 + tx * deg, lat1: 90 - ty * deg, deg };
      this._detailTiles.set(key, tile);
      this._detailLoading.delete(key);
      return tile;
    })();
    this._detailLoading.set(key, p);
    return p;
  }

  /* Extract connected river polylines directly from loaded v2 detail tile sparse hydro cells. */
  detailRiversNear(lng, lat, radiusDeg = 0.22) {
    const tSpec = this._s.detailSpec;
    if (!tSpec || this._detailTiles.size === 0) return [];
    const deg = tSpec.tileDeg || tSpec.deg || 10;
    const tx = clampI(Math.floor((lng + 180) / deg), 0, Math.round(360 / deg) - 1);
    const ty = clampI(Math.floor((90 - lat) / deg), 0, Math.round(180 / deg) - 1);
    const tile = this._detailTiles.get(`${String(tx).padStart(2, '0')}_${String(ty).padStart(2, '0')}`);
    if (!tile || !tile.water || !tile.waterDir) return [];
    const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const { w, h, water, waterDir, waterLevel, lng0, lat1 } = tile;
    const x0 = clampI(Math.floor(((lng - radiusDeg - lng0) / deg) * w), 0, w - 1);
    const x1 = clampI(Math.ceil(((lng + radiusDeg - lng0) / deg) * w), 0, w - 1);
    const y0 = clampI(Math.floor(((lat1 - (lat + radiusDeg)) / deg) * h), 0, h - 1);
    const y1 = clampI(Math.ceil(((lat1 - (lat - radiusDeg)) / deg) * h), 0, h - 1);
    const out = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * w + x;
        const wv = water[idx];
        if (wv < 4) continue; // 4..13 = river class (wv - 3)
        const cls = Math.min(10, Math.max(1, wv - 3));
        const d = waterDir[idx];
        const cx = lng0 + ((x + 0.5) / w) * deg;
        const cy = lat1 - ((y + 0.5) / h) * deg;
        if (d >= 1 && d <= 8) {
          const [dx, dy] = DIRS[d - 1];
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            const txLng = lng0 + ((nx + 0.5) / w) * deg;
            const tyLat = lat1 - ((ny + 0.5) / h) * deg;
            out.push({
              cls,
              widthM: 18 + cls * cls * 2.2,
              wsurf: waterLevel ? waterLevel[idx] : null,
              nPts: 2,
              pts: new Float32Array([cx, cy, txLng, tyLat]),
            });
          }
        }
      }
    }
    return out;
  }

  /* Sample loaded detail tile at (lng, lat) if cached; returns { elev, water, waterLevel } or null. */
  sampleDetail(lng, lat) {
    const tSpec = this._s.detailSpec;
    if (!tSpec || this._detailTiles.size === 0) return null;
    const deg = tSpec.tileDeg || tSpec.deg || 10;
    const tx = clampI(Math.floor((lng + 180) / deg), 0, Math.round(360 / deg) - 1);
    const ty = clampI(Math.floor((90 - lat) / deg), 0, Math.round(180 / deg) - 1);
    const tile = this._detailTiles.get(`${String(tx).padStart(2, '0')}_${String(ty).padStart(2, '0')}`);
    if (!tile) return null;
    const fx = clampI(((lng - tile.lng0) / deg) * tile.w - 0.5, 0, tile.w - 1.001);
    const fy = clampI(((tile.lat1 - lat) / deg) * tile.h - 0.5, 0, tile.h - 1.001);
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(tile.w - 1, x0 + 1), y1 = Math.min(tile.h - 1, y0 + 1);
    const ux = fx - x0, uy = fy - y0;
    const e00 = tile.elev[y0 * tile.w + x0], e10 = tile.elev[y0 * tile.w + x1];
    const e01 = tile.elev[y1 * tile.w + x0], e11 = tile.elev[y1 * tile.w + x1];
    const elev = (e00 * (1 - ux) + e10 * ux) * (1 - uy) + (e01 * (1 - ux) + e11 * ux) * uy;
    const ni = Math.round(fy) * tile.w + Math.round(fx);
    return {
      elev,
      water: tile.water ? tile.water[ni] : 0,
      waterLevel: tile.waterLevel ? tile.waterLevel[ni] : null,
    };
  }

  /* Pure O(1) pre-war environmental query. Zero allocations when `out` is passed. */
  at(lng, lat, out) {
    const o = out || { tempM: new Float32Array(12), precipM: new Float32Array(12) };
    if (!o.tempM || o.tempM.length !== 12) o.tempM = new Float32Array(12);
    if (!o.precipM || o.precipM.length !== 12) o.precipM = new Float32Array(12);

    const s = this._s;
    const lngU = Math.round((((lng + 180) % 360 + 360) % 360 - 180) * 1e6);
    const latU = clampI(Math.round(lat * 1e6), -89999000, 89999000);
    const alatDeg = clampI((Math.abs(latU) / 1e6) | 0, 0, 90);

    // Precompute normalised equirectangular coordinates ONCE for all layers (exact integer domain)
    let lon = (lngU + 180000000) % 360000000;
    if (lon < 0) lon += 360000000;
    let latD = 90000000 - latU;
    if (latD < 0) latD = 0; else if (latD > 180000000) latD = 180000000;
    const latDN = latD > 179999999 ? 179999999 : latD;

    // 1. Elevation, relief, slope
    let elevM = sampleBilinearQ10(s.elev, s.elevW, s.elevH, lngU, latU);
    if (s.elevScale !== 1 || s.elevOffset !== 0) {
      elevM = Math.round(elevM * s.elevScale + s.elevOffset);
    }
    const exN = Math.floor((lon * s.elevW) / 360000000) % s.elevW;
    const eyN = Math.floor((latDN * s.elevH) / 180000000);
    const eyC = eyN >= s.elevH ? s.elevH - 1 : eyN;
    const nearestElev = s.elev[eyC * s.elevW + exN];
    // Coastal peninsula / small-island check: if cell straddles a harbour/shoreline, check immediate 4-neighbors
    let coastLandNb = false;
    if (nearestElev <= 0 && nearestElev >= -600 && elevM <= 0) {
      const eW = s.elevW, eH = s.elevH;
      const lN = eyC > 0 ? s.elev[(eyC - 1) * eW + exN] : -999;
      const lS = eyC + 1 < eH ? s.elev[(eyC + 1) * eW + exN] : -999;
      const lL = s.elev[eyC * eW + (exN > 0 ? exN - 1 : eW - 1)];
      const lR = s.elev[eyC * eW + (exN + 1 < eW ? exN + 1 : 0)];
      if (lN > 0 || lS > 0 || lL > 0 || lR > 0) coastLandNb = true;
    }

    // Fast shared 1440x720 corner lookup (zero closures, zero allocations!)
    const fx14 = Math.floor((lon * 1440 * 1024) / 360000000) - 512;
    const fy14 = Math.floor((latD * 720 * 1024) / 180000000) - 512;
    const x14_0 = ((fx14 >> 10) % 1440 + 1440) % 1440, x14_1 = x14_0 + 1 < 1440 ? x14_0 + 1 : 0;
    const y14_0 = clampI(fy14 >> 10, 0, 719), y14_1 = clampI((fy14 >> 10) + 1, 0, 719);
    const tx14 = fx14 & 1023, ty14 = fy14 & 1023;
    const r14_0 = y14_0 * 1440, r14_1 = y14_1 * 1440;
    const k14_00 = r14_0 + x14_0, k14_10 = r14_0 + x14_1, k14_01 = r14_1 + x14_0, k14_11 = r14_1 + x14_1;
    const n14 = Math.min(719, Math.floor((latDN * 720) / 180000000)) * 1440 + (Math.floor((lon * 1440) / 360000000) % 1440);

    let reliefRaw;
    if (s.relW === 1440 && s.relH === 720) {
      const ra = s.relief[k14_00] + (((s.relief[k14_10] - s.relief[k14_00]) * tx14 + 512) >> 10);
      const rb = s.relief[k14_01] + (((s.relief[k14_11] - s.relief[k14_01]) * tx14 + 512) >> 10);
      reliefRaw = ra + (((rb - ra) * ty14 + 512) >> 10);
    } else reliefRaw = sampleBilinearQ10(s.relief, s.relW, s.relH, lngU, latU);
    const reliefM = s.relScale === 1 ? reliefRaw : Math.round(reliefRaw * s.relScale);

    let slopeTenth;
    if (s.slopeW === 1440 && s.slopeH === 720) {
      const sa = s.slopeQ[k14_00] + (((s.slopeQ[k14_10] - s.slopeQ[k14_00]) * tx14 + 512) >> 10);
      const sb = s.slopeQ[k14_01] + (((s.slopeQ[k14_11] - s.slopeQ[k14_01]) * tx14 + 512) >> 10);
      slopeTenth = sa + (((sb - sa) * ty14 + 512) >> 10);
    } else slopeTenth = sampleBilinearQ10(s.slopeQ, s.slopeW, s.slopeH, lngU, latU);

    if (this._detailTiles.size > 0 && s.detailSpec) {
      const det = this.sampleDetail(lngU / 1e6, latU / 1e6);
      if (det) elevM = Math.round(det.elev);
    }

    // 2. Landmask, distance to sea, continentality, monsoon (shared 360x180 + RESOLVE realm check for small islands/coasts!)
    const n360 = Math.min(179, Math.floor((latDN * 180) / 180000000)) * 360 + (Math.floor((lon * 360) / 360000000) % 360);
    const lm = s.land ? s.land[n360] : (elevM > 0 ? 1 : 0);
    const distSeaCell = s.distSea ? s.distSea[n360] : (elevM > 0 ? 2 : 0);
    const nearRivDist = s.riverDistKm ? ((s.rivW === 1440 && s.rivH === 720) ? s.riverDistKm[n14] : sampleNearest(s.riverDistKm, s.rivW, s.rivH, lngU, latU)) : 999;
    const rawRealmCheck = s.realmQ ? ((s.realmW === 1440 && s.realmH === 720) ? s.realmQ[n14] : sampleNearest(s.realmQ, s.realmW, s.realmH, lngU, latU)) : 0;
    const isLand = elevM > 0 || nearestElev > 0 || (rawRealmCheck > 0 && nearestElev >= -500) || (coastLandNb && nearestElev >= -500) || (lm === 1 && (distSeaCell >= 2 || nearestElev >= -15)) || (nearestElev >= -8 && distSeaCell <= 1 && nearRivDist < 120);
    const landElevM = isLand ? (elevM > 0 ? elevM : (nearestElev > 0 ? nearestElev : 2)) : elevM;
    const distSeaKm = isLand ? distSeaCell * 111 : 0;
    const contQ = isLand ? Math.min(1000, distSeaCell * 50) : 0;
    const coastalQ = isLand ? expNegQ10(((distSeaCell * 64) / 6) | 0) : 0;
    const monsoonQ = s.monsoonQ ? s.monsoonQ[n360] : 0;

    // 3. Climate (single fast corner lookup on cache-hot 720x360 monthly grid + single lapse against climElev!)
    const cw = s.climW, ch = s.climH;
    const fxQ = Math.floor((lon * cw * 1024) / 360000000) - 512;
    const fyQ = Math.floor((latD * ch * 1024) / 180000000) - 512;
    const cx0 = ((fxQ >> 10) % cw + cw) % cw, cx1 = cx0 + 1 < cw ? cx0 + 1 : 0;
    const cy0 = clampI(fyQ >> 10, 0, ch - 1), cy1 = clampI((fyQ >> 10) + 1, 0, ch - 1);
    const tx = fxQ & 1023, ty = fyQ & 1023;
    const i00 = cy0 * cw + cx0, i10 = cy0 * cw + cx1, i01 = cy1 * cw + cx0, i11 = cy1 * cw + cx1;
    const w00 = ((1024 - tx) * (1024 - ty)) >> 10;
    const w10 = (tx * (1024 - ty)) >> 10;
    const w01 = ((1024 - tx) * ty) >> 10;
    const w11 = 1024 - w00 - w10 - w01;

    const cElevRaw = (s.climElevQ[i00] * w00 + s.climElevQ[i10] * w10 + s.climElevQ[i01] * w01 + s.climElevQ[i11] * w11 + 512) >> 10;
    // Air temperature over ocean is at sea level (0 m), never at negative seafloor bathymetry!
    const cElev = cElevRaw > 0 ? cElevRaw : 0;
    const lapseQ = isLand ? -(((landElevM - cElev) * 58) / 1000 | 0) : 0;

    // Interpolate 12 cache-hot months (multiply by 0.1 avoids 12 divisions!)
    const tmc = s.tempMCell, pmc = s.precMCell;
    const b00 = i00 * 12, b10 = i10 * 12, b01 = i01 * 12, b11 = i11 * 12;
    const oTM = o.tempM, oPM = o.precipM;
    for (let m = 0; m < 12; m++) {
      oTM[m] = (((tmc[b00 + m] * w00 + tmc[b10 + m] * w10 + tmc[b01 + m] * w01 + tmc[b11 + m] * w11 + 512) >> 10) + lapseQ) * 0.1;
      oPM[m] = (pmc[b00 + m] * w00 + pmc[b10 + m] * w10 + pmc[b01 + m] * w01 + pmc[b11 + m] * w11 + 512) >> 10;
    }

    const tempQ = ((s.tMeanQ[i00] * w00 + s.tMeanQ[i10] * w10 + s.tMeanQ[i01] * w01 + s.tMeanQ[i11] * w11 + 512) >> 10) + lapseQ;
    const tempColdQ = ((s.tColdQ[i00] * w00 + s.tColdQ[i10] * w10 + s.tColdQ[i01] * w01 + s.tColdQ[i11] * w11 + 512) >> 10) + lapseQ;
    const tempWarmQ = ((s.tWarmQ[i00] * w00 + s.tWarmQ[i10] * w10 + s.tWarmQ[i01] * w01 + s.tWarmQ[i11] * w11 + 512) >> 10) + lapseQ;
    const tempRangeQ = tempWarmQ - tempColdQ;
    const precipSum = (s.pYearQ[i00] * w00 + s.pYearQ[i10] * w10 + s.pYearQ[i01] * w01 + s.pYearQ[i11] * w11 + 512) >> 10;
    const pSeasQ = (s.pSeasQ[i00] * w00 + s.pSeasQ[i10] * w10 + s.pSeasQ[i01] * w01 + s.pSeasQ[i11] * w11 + 512) >> 10;
    const nearI = w00 >= w10 && w00 >= w01 && w00 >= w11 ? i00 : w10 >= w01 && w10 >= w11 ? i10 : w01 >= w11 ? i01 : i11;
    const dryMonths = s.dryMon[nearI];
    const growMonths = s.growMon[nearI];
    let gdd = (s.gddQ[i00] * w00 + s.gddQ[i10] * w10 + s.gddQ[i01] * w01 + s.gddQ[i11] * w11 + 512) >> 10;
    if (lapseQ !== 0) gdd = Math.max(0, gdd + ((lapseQ * growMonths * 3) | 0));
    const drySummer = s.drySummerFlag[nearI] === 1;
    const tSeasQ = clampI(((tempRangeQ * 1000) / 450) | 0, 0, 1000);
    const seasonalityQ = (pSeasQ + tSeasQ) >> 1;

    // 4. Rivers, lakes, floodplains (reuses shared 1440x720 corners, zero closures!)
    let riverDistKm = 0, riverSizeQ = 0;
    if (isLand) {
      if (s.rivW === 1440 && s.rivH === 720) {
        const da = s.riverDistKm[k14_00] + (((s.riverDistKm[k14_10] - s.riverDistKm[k14_00]) * tx14 + 512) >> 10);
        const db = s.riverDistKm[k14_01] + (((s.riverDistKm[k14_11] - s.riverDistKm[k14_01]) * tx14 + 512) >> 10);
        riverDistKm = da + (((db - da) * ty14 + 512) >> 10);
        const qa = s.riverSizeQ[k14_00] + (((s.riverSizeQ[k14_10] - s.riverSizeQ[k14_00]) * tx14 + 512) >> 10);
        const qb = s.riverSizeQ[k14_01] + (((s.riverSizeQ[k14_11] - s.riverSizeQ[k14_01]) * tx14 + 512) >> 10);
        riverSizeQ = qa + (((qb - qa) * ty14 + 512) >> 10);
      } else {
        riverDistKm = sampleBilinearQ10(s.riverDistKm, s.rivW, s.rivH, lngU, latU);
        riverSizeQ = sampleBilinearQ10(s.riverSizeQ, s.rivW, s.rivH, lngU, latU);
      }
    }
    const lakeRaw = s.lakeQ ? ((s.lakeW === s.elevW && s.lakeH === s.elevH) ? s.lakeQ[(eyN >= s.elevH ? s.elevH - 1 : eyN) * s.elevW + exN] : sampleNearest(s.lakeQ, s.lakeW, s.lakeH, lngU, latU)) : 0;
    const lakeQ = lakeRaw === 1 ? 255 : lakeRaw;
    const rProxQ = expNegQ10(((riverDistKm * 64) / 38) | 0);
    const flatFloodQ = smoothQ10(85, 15, slopeTenth);
    const lowFloodQ = smoothQ10(1100, 180, landElevM);
    const floodPlainQ = isLand ? ((((((riverSizeQ * rProxQ) >> 10) * flatFloodQ) >> 10) * lowFloodQ) >> 10) : 0;

    // 5. Soil moisture = rain + river/flood + mountain-front piedmont runoff - slope runoff - evaporation
    const posTempQ = tempQ > 0 ? tempQ : 0;
    const posWarmQ = tempWarmQ > 0 ? tempWarmQ : 0;
    const pet = 240 + (((posTempQ * 34) / 10) | 0) + (((posWarmQ * 19) / 10) | 0);
    const runoffLossQ = Math.min(350, ((slopeTenth * 12) / 10) | 0);
    const effRain = ((precipSum * (1000 - runoffLossQ)) / 1000) | 0;
    const piedmontMm = (isLand && s.piedmontWaterQ) ? s.piedmontWaterQ[nearI] : 0;
    const riverWaterMm = ((floodPlainQ * 960) >> 10) + ((((riverSizeQ * rProxQ) >> 10) * 340) >> 10) + ((lakeQ * 600) >> 8) + piedmontMm;
    const moistureQ = isLand ? clampI((((effRain + riverWaterMm) * 1000) / (pet || 240)) | 0, 20, 2600) : 2600;
    const rainMoistureQ = isLand ? clampI(((effRain * 1000) / (pet || 240)) | 0, 20, 2600) : 2600;
    const soilMoistureQ = isLand ? clampI(((moistureQ * 1000) / 1400) | 0, 0, 1000) : 1000;
    const waterQ = isLand ? clampI(((soilMoistureQ * 420) >> 10) + ((rProxQ * riverSizeQ) >> 11) + ((floodPlainQ * 380) >> 10) + (lakeQ << 2) + (piedmontMm >> 1), 0, 1000) : 1000;

    // 6. Realm, Ecoregion & Soil (reuses shared 1440x720 and 720x360 indices!)
    let realmId = 0;
    if (isLand) {
      if (s.realmQ) {
        const rawR = (s.realmW === 1440 && s.realmH === 720) ? s.realmQ[n14] : sampleNearest(s.realmQ, s.realmW, s.realmH, lngU, latU);
        realmId = s.realmRemap[rawR] || classifyRealmId(lngU / 1e6, latU / 1e6);
      } else {
        realmId = classifyRealmId(lngU / 1e6, latU / 1e6);
      }
    }
    const ecoregionId = isLand && s.ecoregionQ ? ((s.ecoW === 1440 && s.ecoH === 720) ? s.ecoregionQ[n14] : sampleNearest(s.ecoregionQ, s.ecoW, s.ecoH, lngU, latU)) : 0;

    let soilId = 0, soilFertQ = 0, soilTexId = 0;
    if (isLand) {
      const isEquatorialWet = tempColdQ >= 175 && precipSum >= 1750 && dryMonths <= 3 && reliefM < 180;
      if (s.soilQ) {
        soilId = sampleNearest(s.soilQ, s.soilW, s.soilH, lngU, latU);
      } else {
        if (isEquatorialWet && floodPlainQ < 420) soilId = 5;
        else if (floodPlainQ > 260 && !isEquatorialWet) soilId = 1;
        else if (tempWarmQ < 90 || tempQ < -45) soilId = 2;
        else if (moistureQ < 240) soilId = 3;
        else if (slopeTenth > 180 || (landElevM > 4100 && tempQ < 45)) soilId = 4; // tropical highland basins (e.g. Cusco 3750m, 8.4C) keep fertile highland soils!
        else if (tempQ < 45 && rainMoistureQ >= 520) soilId = 6;
        else if (tempQ >= 20 && tempQ <= 145 && rainMoistureQ >= 340 && rainMoistureQ <= 950 && slopeTenth < 85) soilId = 7;
        else if (tempQ >= 65 && tempQ <= 185 && rainMoistureQ >= 340 && rainMoistureQ <= 1300 && landElevM >= 40 && landElevM <= 1700 && slopeTenth < 100) soilId = 8;
        else soilId = 9;
      }
      soilFertQ = SOIL_FERT_Q[soilId] || 500;
      if (s.soilFertQ) {
        const sf = (s.soilFertW === cw && s.soilFertH === ch) ? s.soilFertQ[nearI] : sampleNearest(s.soilFertQ, s.soilFertW, s.soilFertH, lngU, latU);
        if (sf > 0) {
          const sgFert = clampI(120 + sf * 86, 150, 980);
          soilFertQ = soilId === 1 ? Math.max(soilFertQ, sgFert) : soilId === 5 ? Math.min(soilFertQ + 80, (soilFertQ + sgFert) >> 1) : ((soilFertQ * 6 + sgFert * 4) / 10) | 0;
        }
      }
      if (s.soilTexQ) {
        soilTexId = (s.soilTexW === cw && s.soilTexH === ch) ? s.soilTexQ[nearI] : sampleNearest(s.soilTexQ, s.soilTexW, s.soilTexH, lngU, latU);
      }
    }

    // 7. Biome (reuses shared 1440x720 index!)
    let biomeId = 0;
    if (isLand) {
      const rawB = s.biomeQ ? ((s.biomeW === 1440 && s.biomeH === 720) ? s.biomeQ[n14] : sampleNearest(s.biomeQ, s.biomeW, s.biomeH, lngU, latU)) : 0;
      biomeId = resolveBiomeId(rawB, tempQ, tempColdQ, tempWarmQ, precipSum, rainMoistureQ, floodPlainQ, dryMonths, drySummer, landElevM);
    }

    // 8. Ecology cause-to-effect: water & climate -> plant biomass -> herbivores -> predators (1-2%)
    let plantBiomass = 0, herbBiomass = 0, predBiomass = 0, maxHerbKg = 0;
    let woodQ = 0, stoneQ = 0, clayQ = 0, fodderQ = 0, fishQ = 0, gameQ = 0;
    let farmingQ = 0, rainfedQ = 0, irrigatedQ = 0, irrigationQ = 0;
    let farmW = 0, herdW = 0, forageW = 0, seaW = 0, subId = 2;
    let popCapTenth = 0;

    if (isLand) {
      const nppHeat = smoothQ10(-40, 230, tempQ);
      const nppWater = smoothQ10(60, 1300, moistureQ);
      const nppSoil = 350 + (((soilFertQ * 650) / 1000) | 0);
      const nppSlope = 1024 - (((smoothQ10(150, 500, slopeTenth) * 600) >> 10));
      const nppQ = (((((nppHeat * nppWater) >> 10) * nppSoil) >> 10) * nppSlope) >> 10;

      const treeSuitQ = (smoothQ10(420, 1250, moistureQ) * smoothQ10(-15, 110, tempQ) * smoothQ10(95, 135, tempWarmQ)) >> 20;
      plantBiomass = Math.round((nppQ * (40 + ((treeSuitQ * 310) >> 10))) / 1024);

      const openQ = 1024 - ((treeSuitQ * 680) >> 10);
      const herbBase = (((nppQ * (320 + openQ)) >> 10) * 11500) >> 10;
      const soilHerbMod = 700 + (((soilFertQ * 380) / 1000) | 0);
      herbBiomass = ((herbBase * soilHerbMod) / 1000) | 0;
      maxHerbKg = biomeId === 1 ? 0 : clampI(Math.round(35 + (((herbBiomass * openQ) >> 10) * 45) / 100), 15, 5000);
      predBiomass = Math.max(0, ((herbBiomass * 15) / 1000) | 0); // 1.5% of prey mass

      woodQ = clampI((((treeSuitQ * (400 + (((soilFertQ * 600) / 1000) | 0))) >> 10) * (1024 - smoothQ10(250, 520, slopeTenth))) >> 10, 0, 1000);
      stoneQ = clampI(((smoothQ10(40, 260, slopeTenth) * 700) >> 10) + ((smoothQ10(180, 1400, landElevM) * 450) >> 10) + (soilId === 4 ? 250 : 0), 0, 1000);
      clayQ = clampI(((((1024 - smoothQ10(80, 320, slopeTenth)) * soilFertQ) >> 10) * (350 + (((waterQ * 650) / 1000) | 0)) / 1000) | 0, 0, 1000);
      if (soilTexId === 6 || soilTexId === 7) clayQ = Math.min(1000, clayQ + 220); // SoilGrids clay_loam / clay
      else if (soilTexId === 5 || soilTexId === 8) clayQ = Math.min(1000, clayQ + 140); // silt_loam / silt
      else if (soilTexId === 1) clayQ = (clayQ * 500) >> 10; // pure sand
      if (floodPlainQ > 200) clayQ = Math.min(1000, clayQ + (floodPlainQ >> 1));

      fodderQ = clampI(((((1024 - woodQ) * smoothQ10(160, 560, moistureQ)) >> 10) * (1024 - smoothQ10(1150, 1950, moistureQ))) >> 10, 0, 1000);
      gameQ = clampI(((herbBiomass * 1000) / 6000) | 0, 0, 1000);
      const trueCoastQ = distSeaCell <= 1 ? (1024 - smoothQ10(30, 180, landElevM)) : 0;
      // River fisheries require lowland/valley rivers (high-altitude mountain creeks are not maritime fisheries)
      const rivFishQ = (((((rProxQ * riverSizeQ) >> 10) * lowFloodQ) >> 10) * 580) >> 10;
      fishQ = clampI(((trueCoastQ * 820) >> 10) + rivFishQ + (lakeQ << 2), 0, 1000);

      // 9. Farming potential (rainfed + river-floodplain & mountain-front piedmont irrigation + latitude-aware highland ceiling!)
      // Barley/potato/quinoa/wheat reach full maturity by ~1550 GDD; tropical highland plateaus farm up to ~4400 m.
      const gddHeatQ = smoothQ10(450, 1650, gdd);
      const coldGateQ = smoothQ10(-10, 45, tempQ);
      const heatQ = (gddHeatQ * coldGateQ) >> 10;
      const rWetUp = smoothQ10(220, 680, rainMoistureQ);
      const rWetDn = 1024 - ((smoothQ10(1700, 2700, rainMoistureQ) * 420) >> 10);
      const rainWaterQ = (rWetUp * rWetDn) >> 10;
      const flatQ = Math.max((piedmontMm > 0 || (landElevM > 1400 && alatDeg < 26)) ? 540 : 0, smoothQ10(220, 20, slopeTenth));
      const elevCeil = 2800 + ((COS_DEG_Q10[alatDeg] * 1850) >> 10);
      const elevFarmQ = smoothQ10(elevCeil, 600, landElevM);
      const tillQ = (flatQ * (460 + ((elevFarmQ * 564) >> 10))) >> 10;

      rainfedQ = clampI((((((heatQ * rainWaterQ) >> 10) * soilFertQ) / 1000 | 0) * tillQ) >> 10, 0, 1000);

      // Piedmont mountain-front runoff irrigates desert-coast & basin valleys (e.g. coastal Peru/Lima, Iran, Tarim!)
      const piedmontIrrQ = piedmontMm > 0 ? clampI(((piedmontMm * 1024) / 520) | 0, 0, 820) : 0;
      const bankIrrQ = ((((((rProxQ * riverSizeQ) >> 10) * flatQ) >> 10) * lowFloodQ) >> 10) >> 1;
      irrigationQ = clampI(Math.max(floodPlainQ + bankIrrQ, piedmontIrrQ), 0, 1000);
      const irrigSoilQ = biomeId === 16 ? 320 : Math.max(soilFertQ, 860);
      irrigatedQ = clampI((((((heatQ * irrigationQ) >> 10) * irrigSoilQ) / 1000 | 0) * Math.max(flatQ, piedmontIrrQ > 200 ? 640 : 0)) >> 10, 0, 1000);

      const fMax = rainfedQ > irrigatedQ ? rainfedQ : irrigatedQ;
      const fMin = rainfedQ > irrigatedQ ? irrigatedQ : rainfedQ;
      farmingQ = clampI(fMax + (fMin >> 3), 0, 1000);

      if (biomeId === 1 || biomeId === 2) { farmingQ = (farmingQ * 50) >> 10; irrigatedQ = 0; }
      else if (biomeId === 3) { farmingQ = (farmingQ * 180) >> 10; irrigatedQ = (irrigatedQ * 200) >> 10; }
      else if (biomeId === 16) { farmingQ = (farmingQ * 280) >> 10; irrigatedQ = (irrigatedQ * 200) >> 10; }
      else if (biomeId === 15 && floodPlainQ < 220 && soilId === 5) farmingQ = (farmingQ * 450) >> 10;
      else if ((biomeId === 6 || biomeId === 7) && irrigationQ < 200) farmingQ = (farmingQ * 100) >> 10;

      // 10. Subsistence & AD 33 population capacity (global total 200-300M!)
      const realmData = this.biota[REALMS[realmId]] || DEFAULT_BIOTA.palearctic;
      const adoptQ = realmData.agriAdoptionQ ?? 800;
      const hasPastoral = realmId === 1 || realmId === 2 || realmId === 3;
      const andeanLlama = realmId === 5 && landElevM > 2200 && latU < 5000000;

      const effFarm = (farmingQ * adoptQ) >> 10;
      const sFarm = ((effFarm * 1500) / 1000) | 0;
      const canHerd = (hasPastoral || andeanLlama) && biomeId !== 3 && biomeId !== 2 && biomeId !== 1 && soilId !== 2;
      const sHerd = canHerd
        ? ((fodderQ * (hasPastoral ? 920 : 620)) >> 10) + (biomeId === 4 || biomeId === 8 || biomeId === 5 ? 280 : 0) - (woodQ >> 2) - (effFarm >> 1)
        : 0;
      const sForage = ((gameQ * 420) >> 10) + ((woodQ * 260) >> 10) + (tempQ < 30 ? 280 : 0) - ((effFarm * 800) >> 10);
      const sSea = (trueCoastQ > 0 || tempQ >= 40) ? (((fishQ * 560) >> 10) + ((trueCoastQ * 300) >> 10) - ((effFarm * 950) >> 10)) : 0;

      const pF = sFarm > 0 ? sFarm : 0;
      const pH = sHerd > 0 ? sHerd : 0;
      const pG = sForage > 40 ? sForage : 40;
      const pS = sSea > 0 ? sSea : 0;
      const pSum = pF + pH + pG + pS || 1;
      farmW = ((pF * 1000) / pSum) | 0;
      herdW = ((pH * 1000) / pSum) | 0;
      forageW = ((pG * 1000) / pSum) | 0;
      seaW = 1000 - farmW - herdW - forageW;
      subId = 0;
      let bestW = farmW;
      if (herdW > bestW) { bestW = herdW; subId = 1; }
      if (forageW > bestW) { bestW = forageW; subId = 2; }
      if (seaW > bestW) { bestW = seaW; subId = 3; }

      // Calibrated AD 33 density (tenths of people/km²): uses real HYDE popDens.bin.gz when present!
      const f2 = (effFarm * effFarm) / 1000 | 0;
      const f3 = (f2 * effFarm) / 1000 | 0;
      const farmPop = ((f3 * 138) / 1000) | 0;
      const irrigEff = (irrigatedQ * adoptQ) >> 10;
      const irrigPop = ((((irrigEff * irrigEff) / 1000 | 0) * 175) / 1000) | 0;
      const herdPop = ((pH * 7) / 1000) | 0;
      const seaPop = ((fishQ * 5) / 1000) | 0;
      const foragePop = ((gameQ * 2) / 1000) | 0;
      const modelPopTenth = biomeId === 1 ? 0 : Math.min(680, farmPop + irrigPop + herdPop + seaPop + foragePop);
      popCapTenth = s.popDensQ ? s.popDensQ[nearI] : modelPopTenth;
    }

    const solarQ = SOLAR_UV_Q10[alatDeg];
    const cloudMod = 1024 - Math.min(360, ((moistureQ * 220) / 1000) | 0);
    const elevMod = 1024 + Math.min(360, ((Math.max(0, landElevM) * 60) / 1000) | 0);
    const uvTenth = clampI((((((solarQ * cloudMod) >> 10) * elevMod) >> 10) * 115) >> 10, 3, 120);

    o.lng = lngU / 1e6;
    o.lat = latU / 1e6;
    o.isLand = isLand;
    o.elev = landElevM;
    o.rawElev = elevM;
    o.relief = reliefM;
    o.slope = slopeTenth / 10;
    o.distSeaKm = distSeaKm;
    o.distSeaCells = distSeaCell;
    o.coastal = ((coastalQ * 1000) >> 10) / 1000;
    o.continentality = contQ / 1000;
    o.monsoon = ((monsoonQ * 1000) >> 10) / 1000;

    o.temp = tempQ / 10;
    o.tempApril = o.tempM[3];
    o.tempCold = tempColdQ / 10;
    o.tempWarm = tempWarmQ / 10;
    o.tempRange = tempRangeQ / 10;
    o.precip = precipSum;
    o.precipApril = o.precipM[3];
    o.seasonality = seasonalityQ / 1000;
    o.precipSeasonality = pSeasQ / 1000;
    o.dryMonths = dryMonths;
    o.growMonths = growMonths;
    o.gdd = gdd;
    o.pet = pet;

    o.riverDistKm = riverDistKm;
    o.riverSize = riverSizeQ / 1000;
    o.riverDischarge = isLand && riverSizeQ > 100 ? Math.round((riverSizeQ * riverSizeQ) * 0.04) : 0;
    o.lake = lakeQ / 255;
    o.floodPlain = floodPlainQ / 1000;

    o.soilMoisture = soilMoistureQ / 1000;
    o.moisture = moistureQ / 1000;
    o.water = waterQ / 1000;

    o.soilId = soilId;
    o.soil = SOILS[soilId] || 'alfisol';
    o.soilFertility = soilFertQ / 1000;
    o.soilTexId = soilTexId;
    o.ecoregionId = ecoregionId;

    o.realmId = realmId;
    o.realm = REALMS[realmId] || 'palearctic';

    o.biomeId = biomeId;
    o.biome = BIOMES[biomeId] || 'grassland';

    o.farming = farmingQ / 1000;
    o.rainfedFarming = rainfedQ / 1000;
    o.irrigatedFarming = irrigatedQ / 1000;
    o.irrigation = irrigationQ / 1000;

    o.wood = woodQ / 1000;
    o.stone = stoneQ / 1000;
    o.clay = clayQ / 1000;
    o.fodder = fodderQ / 1000;
    o.fish = fishQ / 1000;
    o.game = gameQ / 1000;

    o.plantBiomass = plantBiomass;
    o.herbivoreBiomass = herbBiomass;
    o.predatorBiomass = predBiomass;
    o.maxHerbivoreKg = maxHerbKg;

    o.subsistenceId = subId;
    o.subsistence = SUBSISTENCE_NAMES[subId];
    o.farmW = farmW / 1000;
    o.herdW = herdW / 1000;
    o.forageW = forageW / 1000;
    o.seaW = seaW / 1000;

    o.popCap = popCapTenth / 10;
    o.popDens = popCapTenth / 10;
    o.uv = uvTenth / 10;

    // Lightweight AD 33 settlement tier (strictly 'none' where popDens === 0!)
    if (!isLand || popCapTenth <= 0) {
      o.settlementTier = 'none';
    } else if (popCapTenth < 7) {
      o.settlementTier = 'camp';
    } else if (popCapTenth < 25) {
      o.settlementTier = 'hamlet';
    } else if (popCapTenth < 100) {
      o.settlementTier = 'village';
    } else if (popCapTenth < 300) {
      o.settlementTier = 'town';
    } else {
      o.settlementTier = 'city';
    }

    o._qHash = (
      (landElevM & 0xffff) ^
      ((tempQ & 0xfff) << 16) ^
      ((precipSum & 0xfff) << 4) ^
      (biomeId << 24) ^
      (realmId << 20) ^
      (soilId << 12) ^
      (farmingQ) ^
      (popCapTenth << 10)
    ) | 0;

    return o;
  }

  grid({ w = 360, h = 180, bbox = [-180, -90, 180, 90], fields = ['elev', 'temp', 'precip', 'soilMoisture', 'farming', 'biomeId', 'realmId', 'popCap'] } = {}) {
    const [wLng, sLat, eLng, nLat] = bbox;
    const N = w * h;
    const out = { w, h, bbox };
    for (const f of fields) {
      if (f === 'elev' || f === 'rawElev') out[f] = new Int16Array(N);
      else if (f === 'biomeId' || f === 'realmId' || f === 'soilId' || f === 'subsistenceId' || f === 'isLand') out[f] = new Uint8Array(N);
      else out[f] = new Float32Array(N);
    }
    const buf = { tempM: new Float32Array(12), precipM: new Float32Array(12) };
    const dLng = (eLng - wLng) / w, dLat = (nLat - sLat) / h;
    for (let r = 0; r < h; r++) {
      const lat = nLat - (r + 0.5) * dLat;
      const ro = r * w;
      for (let c = 0; c < w; c++) {
        const lng = wLng + (c + 0.5) * dLng;
        this.at(lng, lat, buf);
        const idx = ro + c;
        for (let k = 0; k < fields.length; k++) {
          const f = fields[k];
          out[f][idx] = f === 'isLand' ? (buf.isLand ? 1 : 0) : buf[f];
        }
      }
    }
    return out;
  }

  after(hours = 0) {
    const ext = _envExtensions.get("after");
    if (ext && typeof ext.view === "function") return ext.view(this, this._s, hours);
    const base = this;
    const h = Math.max(0, Number(hours) || 0);
    return { hours: h, at(lng, lat, out) { return base.at(lng, lat, out); } };
  }

  hash(cols = 72, rows = 36) {
    let h = 0x811c9dc5;
    const buf = { tempM: new Float32Array(12), precipM: new Float32Array(12) };
    for (let r = 0; r < rows; r++) {
      const lat = 90 - ((r + 0.5) * 180) / rows;
      for (let c = 0; c < cols; c++) {
        const lng = -180 + ((c + 0.5) * 360) / cols;
        this.at(lng, lat, buf);
        h = Math.imul(h ^ buf._qHash, 0x01000193);
      }
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  async hydrateDeferred() {
    const d = this._deferred;
    if (!d || d.hydrated) return this;
    if (d.promise) return d.promise;
    d.promise = _hydrateEnvDeferred(this, d).finally(() => { d.promise = null; });
    return d.promise;
  }
}

function packRiverLayers(envRDist, envRDis, rDistEntry, rDisEntry) {
  const srcW = rDistEntry.spec.w, srcH = rDistEntry.spec.h;
  const isCells = String(rDistEntry.spec.unit || '').toLowerCase().includes('cell');
  const cellDegKm = Math.round((360 / srcW) * 111.2);
  const sc = rDistEntry.spec.scale ?? 1, off = rDistEntry.spec.offset ?? 0;
  const nodata = rDistEntry.spec.nodata ?? 255;
  const step = srcW > 1440 ? 2 : 1;
  const rivW = (srcW / step) | 0, rivH = (srcH / step) | 0;
  const riverDistKm = new Uint16Array(rivW * rivH);
  const rawCls = new Uint8Array(rivW * rivH);
  const isClass10 = rDisEntry && rDisEntry.name === 'riverClass';
  for (let y = 0; y < rivH; y++) {
    const sy = y * step;
    const latDeg = clampI(Math.abs(90 - (((y + 0.5) * 180) / rivH)) | 0, 0, 90);
    const kmPerCell = isCells ? Math.max(4, (cellDegKm * (512 + (COS_DEG_Q10[latDeg] >> 1))) >> 10) : 1;
    for (let x = 0; x < rivW; x++) {
      const sx = x * step;
      let minD = 65535, maxC = 0;
      for (let dy = 0; dy < step; dy++) {
        const ro = (sy + dy) * srcW;
        for (let dx = 0; dx < step; dx++) {
          const ii = ro + sx + dx;
          const dv = envRDist[ii];
          if (dv !== nodata && dv < minD) minD = dv;
          if (envRDis && envRDis[ii] > maxC) maxC = envRDis[ii];
        }
      }
      const di = y * rivW + x;
      riverDistKm[di] = minD === 65535 ? 2500 : clampI(Math.round((minD * sc + off) * kmPerCell), 0, 65535);
      rawCls[di] = maxC;
    }
  }
  const riverSizeQ = new Uint16Array(rivW * rivH);
  for (let i = 0; i < rivW * rivH; i++) {
    if (rawCls[i] > 0) {
      riverSizeQ[i] = isClass10 ? clampI(220 + rawCls[i] * 78, 0, 1000) : clampI(isqrt(rawCls[i] * 25) * 2, 0, 1000);
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const prev = riverSizeQ.slice();
    for (let y = 1; y < rivH - 1; y++) {
      const ro = y * rivW;
      for (let x = 0; x < rivW; x++) {
        let best = prev[ro + x];
        const xl = x > 0 ? x - 1 : rivW - 1, xr = x + 1 < rivW ? x + 1 : 0;
        const nb = Math.max(prev[ro + xl], prev[ro + xr], prev[ro - rivW + x], prev[ro + rivW + x]);
        const dec = (nb * 820) >> 10;
        if (dec > best) best = dec;
        riverSizeQ[ro + x] = best;
      }
    }
  }
  return { rivW, rivH, riverDistKm, riverSizeQ, srcW, srcH };
}

function interpolateSeasonalBands(anchorBands) {
  const out = new Array(12);
  for (let m = 0; m < 12; m++) {
    if (anchorBands[m]) { out[m] = anchorBands[m]; continue; }
    const a0 = Math.floor(m / 3) * 3;
    const a1 = (a0 + 3) % 12;
    const b0 = anchorBands[a0], b1 = anchorBands[a1];
    if (!b0 || !b1) { out[m] = b0 || b1 || null; continue; }
    const f = (m - a0) / 3;
    const Ctor = b0.constructor;
    const arr = new Ctor(b0.length);
    for (let i = 0; i < b0.length; i++) arr[i] = Math.round(b0[i] + (b1[i] - b0[i]) * f);
    out[m] = arr;
  }
  return out;
}

/* ── Loader (singleton + automatic data/env/** discovery with data/* fallback) ───────────── */

/* ── Generic Neutral Extension Registry (extra layers + sample/time-view modifiers) ──────── */
const _envExtensions = new Map();
export function registerEnvExtension(name, ext) {
  if (!name || !ext || typeof ext !== "object") return;
  _envExtensions.set(String(name), ext);
}

let _envInstance = null;
let _envPromise = null;

export function envReady() { return !!_envInstance; }
export function getEnv() { return _envInstance; }

export async function loadEnv(opts = {}) {
  const { baseUrl = "", reload = false, fastStart = false } = opts || {};
  if (_envInstance && !reload) return _envInstance;
  if (_envPromise && !reload) return _envPromise;
  _envPromise = _loadEnvImpl(baseUrl, Object.assign({}, opts, { fastStart })).then((e) => { _envInstance = e; return e; });
  return _envPromise;
}

const ANCHOR_MONTHS = new Set([0, 3, 6, 9]);

export async function runBatched(tasks, batchSize = 4) {
  const results = new Array(tasks.length);
  for (let i = 0; i < tasks.length; i += batchSize) {
    const slice = tasks.slice(i, i + batchSize);
    const out = await Promise.all(slice.map((fn) => fn()));
    for (let j = 0; j < out.length; j++) results[i + j] = out[j];
    if (i + batchSize < tasks.length && typeof setTimeout === 'function') {
      await new Promise((r) => setTimeout(r, 8));
    }
  }
  return results;
}

async function _hydrateEnvDeferred(envInst, d) {
  const {
    baseUrl, layers, opts: extOpts, elevEntry, relEntry, rDistEntry, rDisEntry, envClimElev,
    has12Temp, has12Prec, precPrefix, temp12Spec, prec12Spec, anchorTempBands, anchorPrecBands,
  } = d;

  // Stream deferred layers in small gentle batches so interactive walking, rendering & EUS writes never stall
  const [envElevBytes, envRelief, envRDist, envRDis] = await runBatched([
    () => elevEntry?.spec.file ? (async () => { const r = await fetchBytes('data/env/' + elevEntry.spec.file, baseUrl); return r ? (elevEntry.spec.file.endsWith('.gz') ? gunzipBytes(r) : r) : null; })() : Promise.resolve(null),
    () => relEntry?.spec.file ? loadTypedLayer('data/env/' + relEntry.spec.file, relEntry.spec.type, baseUrl, relEntry.spec) : Promise.resolve(null),
    () => rDistEntry?.spec.file ? loadTypedLayer('data/env/' + rDistEntry.spec.file, rDistEntry.spec.type, baseUrl, rDistEntry.spec) : Promise.resolve(null),
    () => rDisEntry?.spec.file ? loadTypedLayer('data/env/' + rDisEntry.spec.file, rDisEntry.spec.type, baseUrl, rDisEntry.spec) : Promise.resolve(null),
  ], 2);

  const fullTempBands = anchorTempBands.slice();
  const fullPrecBands = anchorPrecBands.slice();
  for (let m = 0; m < 12; m++) {
    if (has12Temp && !fullTempBands[m]) {
      const sp = layers['temp_' + String(m + 1).padStart(2, '0')];
      fullTempBands[m] = await loadTypedLayer('data/env/' + sp.file, sp.type, baseUrl, sp, m ? fullTempBands[m - 1] : null);
    }
    if (has12Prec && !fullPrecBands[m]) {
      const sp = layers[precPrefix + String(m + 1).padStart(2, '0')];
      fullPrecBands[m] = await loadTypedLayer('data/env/' + sp.file, sp.type, baseUrl, sp, m ? fullPrecBands[m - 1] : null);
    }
  }


  const s = envInst._s;
  if (envElevBytes && elevEntry) {
    s.elevW = elevEntry.spec.w;
    s.elevH = elevEntry.spec.h;
    s.elev = decodeElevBuffer(envElevBytes, s.elevW, s.elevH, elevEntry.spec);
    s.elevScale = 1;
    s.elevOffset = 0;
  }
  const rs = bakeReliefSlope(s.elev, s.elevW, s.elevH, !!envRelief);
  s.relief = envRelief || rs.relief;
  s.relW = envRelief && relEntry ? relEntry.spec.w : rs.sw;
  s.relH = envRelief && relEntry ? relEntry.spec.h : rs.sh;
  s.relScale = envRelief && relEntry ? (relEntry.spec.scale ?? 1) : 1;
  s.slopeQ = rs.slopeQ; s.slopeW = rs.sw; s.slopeH = rs.sh;

  if (has12Temp && has12Prec && fullTempBands.every(Boolean) && fullPrecBands.every(Boolean)) {
    const climPacked = packMonthlyClimate(
      fullTempBands, fullPrecBands, envClimElev,
      s.elev, s.elevW, s.elevH,
      temp12Spec.w, temp12Spec.h,
      temp12Spec.scale ?? 0.1, temp12Spec.offset ?? 0,
      prec12Spec.scale ?? 1, prec12Spec.offset ?? 0,
      1, 0
    );
    s.climW = climPacked.w; s.climH = climPacked.h;
    s.tempMCell = climPacked.tempMCell; s.precMCell = climPacked.precMCell; s.climElevQ = climPacked.climElevQ;
    s.tMeanQ = climPacked.tMeanQ; s.tColdQ = climPacked.tColdQ; s.tWarmQ = climPacked.tWarmQ;
    s.pYearQ = climPacked.pYearQ; s.pSeasQ = climPacked.pSeasQ;
    s.dryMon = climPacked.dryMon; s.growMon = climPacked.growMon; s.gddQ = climPacked.gddQ;
    s.drySummerFlag = climPacked.drySummerFlag;
    s.piedmontWaterQ = bakePiedmontRunoff(climPacked.climElevQ, climPacked.pYearQ, climPacked.w, climPacked.h);
  }

  if (envRDist && rDistEntry) {
    const r = packRiverLayers(envRDist, envRDis, rDistEntry, rDisEntry);
    s.rivW = r.rivW; s.rivH = r.rivH; s.riverDistKm = r.riverDistKm; s.riverSizeQ = r.riverSizeQ;
  }

  for (const ext of _envExtensions.values()) {
    if (typeof ext.hydrate === "function") await ext.hydrate(baseUrl, extOpts || {}, s);
  }

  s.meta.elevW = s.elevW;
  s.meta.elevH = s.elevH;
  s.meta.fastStart = false;
  d.hydrated = true;
  return envInst;
}

async function _loadEnvImpl(baseUrl, opts = {}) {
  const fastStart = !!opts.fastStart;
  const skipBiota = !!opts.skipBiota;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const sources = [];

  const [manifest, envBiota] = await Promise.all([
    fetchJSON('data/env/manifest.json', baseUrl),
    skipBiota ? Promise.resolve(null) : fetchJSON('data/env/biota.json', baseUrl),
  ]);

  const layers = (manifest && manifest.layers) || {};
  const pickLayer = (...names) => {
    for (const n of names) if (layers[n]) return { name: n, spec: layers[n] };
    return null;
  };

  const elevEntry = pickLayer('elev', 'elevation', 'dem');
  const relEntry = pickLayer('relief');
  const climElevEntry = pickLayer('climElev', 'clim_elev');
  const soilEntry = pickLayer('soil');
  const soilFertEntry = pickLayer('soilFert', 'soil_fert');
  const soilTexEntry = pickLayer('soilTex', 'soil_tex');
  const realmEntry = pickLayer('realm');
  const biomeEntry = pickLayer('biome');
  const ecoEntry = pickLayer('ecoregion');
  const rDistEntry = pickLayer('riverDist', 'river_dist', 'riverdist');
  const rDisEntry = pickLayer('riverClass', 'riverDischarge', 'discharge', 'river_discharge');
  const lakeEntry = pickLayer('lakes', 'lake');
  const popEntry = pickLayer('popDens', 'pop', 'population', 'pop_dens');
  const detailEntry = pickLayer('detail', 'elev_detail', 'tiles');
  const riversVecEntry = pickLayer('riversVec', 'rivers');

  // Detect 12 separate monthly climate files (temp_01..12 + prec_01..12 or precip_01..12)
  const has12Temp = !!(layers.temp_01 && layers.temp_12);
  const precPrefix = layers.prec_01 ? 'prec_' : layers.precip_01 ? 'precip_' : null;
  const has12Prec = !!(precPrefix && layers[precPrefix + '12']);
  const temp12Spec = has12Temp ? layers.temp_01 : null;
  const prec12Spec = has12Prec ? layers[precPrefix + '01'] : null;

  const deferHeavy = !!(fastStart && climElevEntry?.spec.file && has12Temp && has12Prec);

  const loadMonths = async (prefix) => {
    const specs = Array.from({ length: 12 }, (_, m) => layers[prefix + String(m + 1).padStart(2, '0')]);
    const seq = specs.some((s) => s && String(s.pack || '').startsWith('delta'));
    const bands = new Array(12);
    if (!seq) {
      return Promise.all(specs.map((sp, m) => {
        if (deferHeavy && !ANCHOR_MONTHS.has(m)) return null;
        return loadTypedLayer('data/env/' + sp.file, sp.type, baseUrl, sp);
      }));
    }
    for (let m = 0; m < 12; m++) {
      if (deferHeavy && !ANCHOR_MONTHS.has(m)) { bands[m] = null; continue; }
      const sp = specs[m];
      bands[m] = await loadTypedLayer('data/env/' + sp.file, sp.type, baseUrl, sp, m ? bands[m - 1] : null);
    }
    return bands;
  };
  const tempBandPromises = has12Temp ? loadMonths('temp_') : [];
  const precBandPromises = has12Prec ? loadMonths(precPrefix) : [];

  const [
    envElevBytes, envRelief, envClimElevBytes, envSoil, envSoilFert, envSoilTex, envRealm, envBiome, envEco, envRDist, envRDis, envLakes, envPopRaw,
    fbDemMeta, fbDemRaw, fbAccumRaw, fbLandJson, fbRiverDist, fbRealClim, fbTruthClim,
    loadedTempBandsRaw, loadedPrecBandsRaw,
  ] = await Promise.all([
    (!deferHeavy && elevEntry?.spec.file) ? (async () => { const r = await fetchBytes('data/env/' + elevEntry.spec.file, baseUrl); return r ? (elevEntry.spec.file.endsWith('.gz') ? gunzipBytes(r) : r) : null; })() : null,
    (!deferHeavy && relEntry?.spec.file) ? loadTypedLayer('data/env/' + relEntry.spec.file, relEntry.spec.type, baseUrl, relEntry.spec) : null,
    climElevEntry?.spec.file ? (async () => { const r = await fetchBytes('data/env/' + climElevEntry.spec.file, baseUrl); return r ? (climElevEntry.spec.file.endsWith('.gz') ? gunzipBytes(r) : r) : null; })() : null,
    soilEntry?.spec.file ? loadTypedLayer('data/env/' + soilEntry.spec.file, soilEntry.spec.type, baseUrl, soilEntry.spec) : null,
    soilFertEntry?.spec.file ? loadTypedLayer('data/env/' + soilFertEntry.spec.file, soilFertEntry.spec.type, baseUrl, soilFertEntry.spec) : null,
    soilTexEntry?.spec.file ? loadTypedLayer('data/env/' + soilTexEntry.spec.file, soilTexEntry.spec.type, baseUrl, soilTexEntry.spec) : null,
    realmEntry?.spec.file ? loadTypedLayer('data/env/' + realmEntry.spec.file, realmEntry.spec.type, baseUrl, realmEntry.spec) : null,
    biomeEntry?.spec.file ? loadTypedLayer('data/env/' + biomeEntry.spec.file, biomeEntry.spec.type, baseUrl, biomeEntry.spec) : null,
    ecoEntry?.spec.file ? loadTypedLayer('data/env/' + ecoEntry.spec.file, ecoEntry.spec.type, baseUrl, ecoEntry.spec) : null,
    (!deferHeavy && rDistEntry?.spec.file) ? loadTypedLayer('data/env/' + rDistEntry.spec.file, rDistEntry.spec.type, baseUrl, rDistEntry.spec) : null,
    (!deferHeavy && rDisEntry?.spec.file) ? loadTypedLayer('data/env/' + rDisEntry.spec.file, rDisEntry.spec.type, baseUrl, rDisEntry.spec) : null,
    lakeEntry?.spec.file ? loadTypedLayer('data/env/' + lakeEntry.spec.file, lakeEntry.spec.type, baseUrl, lakeEntry.spec) : null,
    popEntry?.spec.file ? loadTypedLayer('data/env/' + popEntry.spec.file, popEntry.spec.type, baseUrl, popEntry.spec) : null,
    elevEntry ? null : fetchJSON('data/dem.json', baseUrl),
    elevEntry ? null : loadTypedLayer('data/dem.bin', 'int16', baseUrl),
    (rDistEntry && rDisEntry) ? null : loadTypedLayer('data/accum.bin', 'float32', baseUrl),
    fetchJSON('data/landmask.json', baseUrl),
    rDistEntry ? null : loadTypedLayer('data/riverdist.bin', 'uint8', baseUrl),
    (has12Temp && has12Prec) ? null : fetchJSON('data/climate-real.json', baseUrl),
    (has12Temp && has12Prec) ? null : fetchJSON('data/climate-truth.json', baseUrl),
    tempBandPromises,
    precBandPromises,
  ]);

  const loadedTempBands = deferHeavy ? interpolateSeasonalBands(loadedTempBandsRaw) : loadedTempBandsRaw;
  const loadedPrecBands = deferHeavy ? interpolateSeasonalBands(loadedPrecBandsRaw) : loadedPrecBandsRaw;

  const envClimElev = (envClimElevBytes && climElevEntry)
    ? decodeElevBuffer(envClimElevBytes, climElevEntry.spec.w, climElevEntry.spec.h, climElevEntry.spec)
    : null;

  let elev, elevW, elevH, elevScale = 1, elevOffset = 0;
  if (envElevBytes && elevEntry) {
    elevW = elevEntry.spec.w; elevH = elevEntry.spec.h;
    // Decode BOTH v1 (scale: 4 raw i16) and v2 (left_up_avg predictor + levels table) into direct Int16 metres!
    elev = decodeElevBuffer(envElevBytes, elevW, elevH, elevEntry.spec);
    elevScale = 1; elevOffset = 0;
    sources.push(elevEntry.spec.levels ? 'env:elev(v2)' : 'env:elev');
  } else if (deferHeavy && envClimElev && climElevEntry) {
    elevW = climElevEntry.spec.w; elevH = climElevEntry.spec.h;
    elev = envClimElev;
    elevScale = 1; elevOffset = 0;
    sources.push('env:climElev(coarse-start)');
  } else if (fbDemRaw && fbDemMeta) {
    elev = fbDemRaw; elevW = fbDemMeta.w; elevH = fbDemMeta.h;
    sources.push('data:dem.bin');
  } else {
    elevW = 360; elevH = 180; elev = new Int16Array(elevW * elevH);
  }
  const rs = bakeReliefSlope(elev, elevW, elevH, !!envRelief);
  const relief = envRelief || rs.relief;
  const relW = envRelief && relEntry ? relEntry.spec.w : rs.sw;
  const relH = envRelief && relEntry ? relEntry.spec.h : rs.sh;
  const relScale = envRelief && relEntry ? (relEntry.spec.scale ?? 1) : 1;
  if (envRelief) sources.push('env:relief');
  const slopeQ = rs.slopeQ, slopeW = rs.sw, slopeH = rs.sh;

  const landW = 360, landH = 180;
  let land = new Uint8Array(landW * landH);
  let distSea = new Uint8Array(landW * landH);
  if (fbLandJson) {
    const bits = decodeBase64(fbLandJson.landBits);
    for (let i = 0; i < landW * landH; i++) land[i] = (bits[i >> 3] >> (i & 7)) & 1;
    distSea = decodeBase64(fbLandJson.distB64);
    sources.push('data:landmask.json');
  } else {
    for (let y = 0; y < landH; y++) for (let x = 0; x < landW; x++) {
      const sy = Math.floor(((y + 0.5) * elevH) / landH), sx = Math.floor(((x + 0.5) * elevW) / landW);
      land[y * landW + x] = elev[sy * elevW + sx] > 0 ? 1 : 0;
    }
  }
  const monsoonQ = bakeMonsoonGrid(land, landW, landH);

  // Pack monthly climate (preferring data/env CHELSA temp_01..12 + prec_01..12!)
  let climPacked;
  const all12Loaded = has12Temp && has12Prec && loadedTempBands.every(Boolean) && loadedPrecBands.every(Boolean);
  if (all12Loaded) {
    climPacked = packMonthlyClimate(
      loadedTempBands, loadedPrecBands, envClimElev,
      elev, elevW, elevH,
      temp12Spec.w, temp12Spec.h,
      temp12Spec.scale ?? 0.1, temp12Spec.offset ?? 0,
      prec12Spec.scale ?? 1, prec12Spec.offset ?? 0,
      1, 0
    );
    sources.push(envClimElev ? 'env:chelsa+climElev' : 'env:chelsa(dem-climElev)');
  } else {
    climPacked = bakeClimateFallback(elev, elevW, elevH, land, distSea, monsoonQ, fbRealClim, fbTruthClim);
    sources.push('fallback:climate');
  }
  const piedmontWaterQ = bakePiedmontRunoff(climPacked.climElevQ, climPacked.pYearQ, climPacked.w, climPacked.h);

  // Population density (tenths of people/km², 720x360)
  let popDensQ = null;
  if (envPopRaw && popEntry) {
    const psc = popEntry.spec.scale ?? 0.1, poff = popEntry.spec.offset ?? 0;
    popDensQ = new Uint16Array(envPopRaw.length);
    if (psc === 0.1 && poff === 0) {
      popDensQ.set(envPopRaw);
    } else {
      for (let i = 0; i < envPopRaw.length; i++) popDensQ[i] = clampI(Math.round((envPopRaw[i] * psc + poff) * 10), 0, 65535);
    }
    sources.push('env:popDens');
  }

  let rivW, rivH, riverDistKm, riverSizeQ;
  if (envRDist && rDistEntry) {
    const r = packRiverLayers(envRDist, envRDis, rDistEntry, rDisEntry);
    rivW = r.rivW; rivH = r.rivH; riverDistKm = r.riverDistKm; riverSizeQ = r.riverSizeQ;
    sources.push('env:rivers(' + r.srcW + 'x' + r.srcH + ')');
  } else if (fbRiverDist) {
    const rf = bakeRiverFallback(fbRiverDist, fbAccumRaw, elevW, elevH);
    rivW = rf.w; rivH = rf.h; riverDistKm = rf.distKm; riverSizeQ = rf.sizeQ;
    sources.push('data:riverdist+accum');
  } else {
    rivW = 360; rivH = 180; riverDistKm = new Uint16Array(rivW * rivH).fill(200); riverSizeQ = new Uint16Array(rivW * rivH);
  }

  const realmRemap = buildRealmRemap(manifest?.enums?.realm);
  if (envRealm) sources.push('env:realm');
  if (envBiome) sources.push('env:biome');
  if (envSoilFert) sources.push('env:soilFert');
  if (envSoilTex) sources.push('env:soilTex');
  if (envLakes) sources.push('env:lake');


  const biota = envBiota ? normalizeEnvBiota(envBiota) : DEFAULT_BIOTA;
  if (envBiota) sources.push('env:biota.json');

  const loadMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  const state = {
    baseUrl,
    elev, elevW, elevH, elevScale, elevOffset, relief, relW, relH, relScale, slopeQ, slopeW, slopeH,
    land, distSea, landW, landH, monsoonQ,
    climW: climPacked.w, climH: climPacked.h,
    tempMCell: climPacked.tempMCell, precMCell: climPacked.precMCell, climElevQ: climPacked.climElevQ,
    tMeanQ: climPacked.tMeanQ, tColdQ: climPacked.tColdQ, tWarmQ: climPacked.tWarmQ,
    pYearQ: climPacked.pYearQ, pSeasQ: climPacked.pSeasQ,
    dryMon: climPacked.dryMon, growMon: climPacked.growMon, gddQ: climPacked.gddQ,
    drySummerFlag: climPacked.drySummerFlag,
    piedmontWaterQ,
    popDensQ,
    rivW, rivH, riverDistKm, riverSizeQ,
    lakeQ: envLakes || null, lakeW: lakeEntry?.spec.w || 0, lakeH: lakeEntry?.spec.h || 0,
    soilQ: envSoil || null, soilW: soilEntry?.spec.w || 0, soilH: soilEntry?.spec.h || 0,
    soilFertQ: envSoilFert || null, soilFertW: soilFertEntry?.spec.w || 0, soilFertH: soilFertEntry?.spec.h || 0,
    soilTexQ: envSoilTex || null, soilTexW: soilTexEntry?.spec.w || 0, soilTexH: soilTexEntry?.spec.h || 0,
    realmQ: envRealm || null, realmW: realmEntry?.spec.w || 0, realmH: realmEntry?.spec.h || 0, realmRemap,
    biomeQ: envBiome || null, biomeW: biomeEntry?.spec.w || 0, biomeH: biomeEntry?.spec.h || 0,
    ecoregionQ: envEco || null, ecoW: ecoEntry?.spec.w || 0, ecoH: ecoEntry?.spec.h || 0,
    detailSpec: detailEntry?.spec || null,
    riversVecSpec: riversVecEntry?.spec || null,
    enums: (manifest && manifest.enums) || { realm: REALMS, biome: BIOMES, soil: SOILS },
    biota,
    meta: { sources, loadMs, hasEnvManifest: !!manifest, elevW, elevH, climW: climPacked.w, climH: climPacked.h, fastStart: deferHeavy },
  };
  for (const ext of _envExtensions.values()) {
    if (typeof ext.load === "function") await ext.load(baseUrl, Object.assign({}, opts, { deferHeavy }), state, sources);
  }
  const inst = new EnvBase(state);
  if (deferHeavy) {
    inst._deferred = {
      baseUrl, layers, opts, elevEntry, relEntry, rDistEntry, rDisEntry, envClimElev,
      has12Temp, has12Prec, precPrefix, temp12Spec, prec12Spec,
      anchorTempBands: loadedTempBandsRaw, anchorPrecBands: loadedPrecBandsRaw,
      hydrated: false, promise: null,
    };
  }
  return inst;
}

export function envAtBase(lng, lat, out) {
  if (!_envInstance) throw new Error('loadEnv() must be awaited before calling envAtBase()');
  return _envInstance.at(lng, lat, out);
}


