// core/place.js — one place scope for every feed scoped by location (Market, Agents, Topic, LIVE).
// A scope is an anchor (my spot, or a point picked on the map) with a reach from it, or a named
// place — a city or a community's own name ("火星東城") read from what people post on the square,
// never from a geocoder. Each app keeps its own scope on this device.
//   const s = await LT.Place.picker(kernel, anchorEl, { key: "market", tiers: LT.Place.WIDE })
//   LT.Place.match(s, item, { here }) · query(s, here) · text(s) · load(kernel, key, def) · resolve(kernel, s)
(function __lt_core_place(){
  const TIERS = [0.5, 1, 3, 10, 30, 100, 300, 1000];
  const WIDE = TIERS.concat([3000, 10000]);
  const START = { lat: 22.2819, lng: 114.1582 };
  // Words people leave on a pin when they did not name it; never a place of their own.
  const GENERIC = new Set(["here", "my location", "current location", "on the map", "near me", "nearby", "pinned", "a", "b",
    "這裡", "这里", "我的位置", "目前位置", "地圖上", "地图上", "附近", "我的範圍", "我的范围"]);
  const STYLE_ID = "lt-place-style";

  // Space is the ground everything lies in, and it has no edge. A place is a position in a frame; a frame lies in
  // another, or in space. Earth stands at the centre only because we start there. Kilometres, mean distances: enough
  // to tell near from far. A game or a station names its own frame; one that lies nowhere known is no distance at all.
  const FRAMES = {
    space: { in: "", at: [0, 0, 0] },
    earth: { in: "space", at: [0, 0, 0], r: 6371 }, moon: { in: "space", at: [384400, 0, 0], r: 1737.4 },
    sun: { in: "space", at: [149.6e6, 0, 0], r: 695700 }, mars: { in: "space", at: [225e6, 0, 0], r: 3389.5 },
    iss: { in: "earth", at: { lat: 0, lng: 0, alt: 420000 } },
  };
  /** Read a frame, or name one: frame("hab", { in: "mars", at: {lat,lng,alt} | [x,y,z] km, r? km }). */
  function frame(id0, def) {
    const id = String(id0 || "earth").slice(0, 32);
    if (!def) return FRAMES[id] || null;
    if (!/^[a-z][\w.:/-]{0,31}$/i.test(id) || (FRAMES[id] && !FRAMES[id].own)) throw new Error("frame name taken or not allowed: " + id);
    const up = def.in ? String(def.in) : "";
    for (let p = up, n = 0; p; p = (FRAMES[p] || {}).in) if (p === id || ++n > 16) throw new Error("a frame cannot lie in itself");
    const at = Array.isArray(def.at) ? def.at.slice(0, 3).map(Number) : geo(def.at) || [0, 0, 0];
    if (Array.isArray(at) && (at.length < 3 || !at.every(Number.isFinite))) throw new Error("frame needs at: [x, y, z] km or {lat, lng, alt}");
    FRAMES[id] = { in: up, at, own: true };
    if (Number(def.r) > 0) FRAMES[id].r = Number(def.r);
    return FRAMES[id];
  }
  /** A place as [x, y, z] km from the frame that holds all its frames, with that frame's name. */
  function inSpace(p) {
    let id = p.space || "earth", v = p, out = [0, 0, 0];
    for (let n = 0; n < 16; n++) {
      const f = FRAMES[id];
      if (!f) return { root: id, at: null };
      if (Array.isArray(v)) out = [out[0] + v[0], out[1] + v[1], out[2] + v[2]];
      else if (v.x != null) out = [out[0] + v.x, out[1] + v.y, out[2] + v.z];
      else { const k = Math.PI / 180, r = (f.r || 0) + (Number(v.alt) || 0) / 1000, c = Math.cos(v.lat * k) * r; out = [out[0] + c * Math.cos(v.lng * k), out[1] + Math.sin(v.lat * k) * r, out[2] - c * Math.sin(v.lng * k)]; }
      if (!f.in) return { root: id, at: out };
      v = f.at; id = f.in;
    }
    return { root: id, at: null };
  }

  // Where a path lies, when the path itself says so. One line for each kind of address that holds a place; a program whose
  // addresses do not (a fridge, a lamp, a room) says it with net.pace { things: [{ path, at }] }.
  const WHERE = [];
  const addressed = (fn) => { WHERE.push(fn); };
  function ofPath(path) {
    const s = Array.isArray(path) ? path : String(path || "").split("\n");
    for (const f of WHERE) { const at = f(s); if (at) return at; }
    return null;
  }
  addressed((s) => { // market/g<geohash>/… — about 40 km
    if (s[0] !== "market" || !/^g[0-9b-hjkmnp-z]{2,8}$/.test(s[1] || "")) return null;
    const la = [-90, 90], ln = [-180, 180]; let even = true;
    for (const c of s[1].slice(1)) for (let v = "0123456789bcdefghjkmnpqrstuvwxyz".indexOf(c), b = 16; b; b >>= 1) { const r = even ? ln : la; r[v & b ? 0 : 1] = (r[0] + r[1]) / 2; even = !even; }
    return { lat: (la[0] + la[1]) / 2, lng: (ln[0] + ln[1]) / 2, space: "earth", accKm: (la[1] - la[0]) * 111 / 2 };
  });
  addressed((s) => { // market/~at-<frame>/… — somewhere off the Earth
    const m = s[0] === "market" && /^~at-(.+)$/.exec(s[1] || ""); return m && FRAMES[m[1]] ? { x: 0, y: 0, z: 0, space: m[1], accKm: FRAMES[m[1]].r || 1 } : null;
  });
  addressed((s) => { // …/r<rank>_<x>_<y>/<id> — a signed place name
    const m = s[0] === "hub" && /^r([0-4])_(\d+)_(\d+)$/.exec(s[s.length - 2] || ""); if (!m) return null; const d = [90,30,10,2,0.5][+m[1]]; // hub/map/tiles.mjs
    return d > 6 ? null : { lat: Math.min(90, (+m[3] + .5) * d - 90), lng: (+m[2] + .5) * d - 180, space: "earth", accKm: d * 55 };
  });

  /**
   * The one index of where things are. Any program signs a node with { at } in its meta; which version counts is the
   * system's own verdict. From then on, without another word from it: the engine gives it the attention its distance
   * earns (net/pace.js), the Earth shows it, and it can be rated, talked about and settled like any path.
   */
  const WHERE_MAX = 20000, HIDDEN = new Set(["contact", "key", "activity"]);
  const open2all = (s) => !HIDDEN.has(s[0]) && !(s[0] === "profile" && s[3] === "to") && !s.some((x) => x[0] === ".");
  async function mount(k) {
    const all = new Map(), W = { get size() { return all.size; }, at(path) { let p = String(path || ""); for (let n = 0; p && n < 24; n++) { const x = all.get(p); if (x) return x.at; const i = p.lastIndexOf("\n"); p = i < 0 ? "" : p.slice(0, i); } return null; } };
    const moved = () => { const P = k.port && k.port.pace; if (P) P._moved(); };
    const drop = (key) => { if (all.delete(key)) { if (k.local) k.local.del(["where", key]).catch(() => {}); moved(); } };
    async function learn(key, tries) {
      const v = await k.trust.best(key.split("\n")).catch(() => null); if (!v || !v.meta) return drop(key);
      const m = await k.blobs.getJSON(v.meta).catch(() => undefined);
      if (m === undefined) { if (tries < 4) { const t = setTimeout(() => learn(key, tries + 1).catch(() => {}), 1500 * 4 ** tries); if (t && t.unref) t.unref(); } return; } // its meta is still on the way
      const at = m && m.at ? geo(m.at) : null; if (!at) return drop(key);
      const x = { at, meta: v.meta, kind: String(m.kind || "").slice(0, 32), label: String(m.name || m.title || at.label || key.split("\n").pop()).slice(0, 100) };
      all.delete(key); all.set(key, x); while (all.size > WHERE_MAX) drop(all.keys().next().value);
      if (k.local) k.local.set(["where", key], x).catch(() => {}); moved();
      if (k.emit) k.emit("place", { path: key.split("\n") });
    }
    if (k.local && k.local.keys) for (const q of (await k.local.keys(["where"]).catch(() => [])) || []) { const key = (Array.isArray(q) ? q : String(q).split("\0")).slice(-1)[0], x = await k.local.get(["where", key]).catch(() => null); if (x && x.at) all.set(key, x); }
    if (k.db && k.db.watch) k.db.watch("", (path, pub, rec) => { const key = String(path || ""); if (key && ((rec && rec.meta) || all.has(key))) learn(key, 0).catch(() => {}); });
    k._where = W;
    k.svc("place", {
      /** Public things around a point, nearest first. */
      near(p) {
        const o = p && typeof p === "object" ? p : {}, at = geo(o.at), lim = Math.max(1, Math.min(200, Number(o.limit) || 60)), reach = Number(o.km) > 0 ? Number(o.km) : 50, out = [];
        if (!at) return [];
        for (const [key, x] of all) { const s = key.split("\n"); if (!open2all(s)) continue; const d = distKm(at, x.at); if (d != null && d <= reach) out.push({ path: s, at: x.at, label: x.label, kind: x.kind, km: +d.toFixed(3) }); }
        return out.sort((a, b) => a.km - b.km).slice(0, lim);
      },
      /** Where one path lies: as signed, by what it is in, or by its address. */
      of(p) { const s = Array.isArray(p) ? p : p && p.path ? [].concat(p.path) : String(p || "").split(/[\n/]/).filter(Boolean); return open2all(s) ? W.at(s.join("\n")) || ofPath(s) : null; },
    }, {
      _hint: "where things are: sign any node with meta { at: {lat,lng,alt?,space?} | {x,y,z,space} } and it has a place for the engine, the Earth and everyone",
      near: { hint: "public things around {at, km?, limit?} → [{path, at, label, kind, km}]", sig: "<json>", readOnly: true },
      of: { hint: "where a path lies {path} → place | null", sig: "<json>", readOnly: true },
    });
  }

  // Where I am, without asking: the clock's zone names a city, and language settles it when the clock names none.
  // (IANA tz database, public domain: zone, country, whole degrees.)
  const ZONES = "Europe/AndorraAD43,2 TiraneAL41,20 ViennaAT48,16 MariehamnAX60,20 SarajevoBA44,18 BrusselsBE51,4 SofiaBG43,23 MinskBY54,28 ZurichCH47,9 PragueCZ50,14 BerlinDE53,13 BusingenDE48,9 CopenhagenDK56,13 TallinnEE59,25 MadridES40,-4 HelsinkiFI60,25 ParisFR49,2 LondonGB52,0 GuernseyGG49,-3 GibraltarGI36,-5 AthensGR38,24 ZagrebHR46,16 BudapestHU48,19 DublinIE53,-6 Isle_of_ManIM54,-4 RomeIT42,12 JerseyJE49,-2 VaduzLI47,10 VilniusLT55,25 LuxembourgLU50,6 RigaLV57,24 MonacoMC44,7 ChisinauMD47,29 PodgoricaME42,19 SkopjeMK42,21 MaltaMT36,15 AmsterdamNL52,5 OsloNO60,11 WarsawPL52,21 LisbonPT39,-9 BucharestRO44,26 BelgradeRS45,21 KaliningradRU55,21 MoscowRU56,38 SimferopolUA45,34 KirovRU59,50 VolgogradRU49,44 AstrakhanRU46,48 SaratovRU52,46 UlyanovskRU54,48 SamaraRU53,50 StockholmSE59,18 LjubljanaSI46,15 BratislavaSK48,17 San_MarinoSM44,12 IstanbulTR41,29 KyivUA50,31 VaticanVA42,12|Asia/DubaiAE25,55 KabulAF35,69 YerevanAM40,45 BakuAZ40,50 DhakaBD24,90 BahrainBH26,51 BruneiBN5,115 ThimphuBT27,90 ShanghaiCN31,121 UrumqiCN44,88 NicosiaCY35,33 FamagustaCY35,34 TbilisiGE42,45 Hong_KongHK22,114 JakartaID-6,107 PontianakID0,109 MakassarID-5,119 JayapuraID-3,141 JerusalemIL32,35 KolkataIN23,88 BaghdadIQ33,44 TehranIR36,51 AmmanJO32,36 TokyoJP36,140 BishkekKG43,75 Phnom_PenhKH12,105 PyongyangKP39,126 SeoulKR38,127 KuwaitKW29,48 AlmatyKZ43,77 QyzylordaKZ45,65 QostanayKZ53,64 AqtobeKZ50,57 AqtauKZ45,50 AtyrauKZ47,52 OralKZ51,51 VientianeLA18,103 BeirutLB34,36 ColomboLK7,80 YangonMM17,96 UlaanbaatarMN48,107 HovdMN48,92 MacauMO22,114 Kuala_LumpurMY3,102 KuchingMY2,110 KathmanduNP28,85 MuscatOM24,59 ManilaPH15,121 KarachiPK25,67 GazaPS32,34 HebronPS32,35 QatarQA25,52 YekaterinburgRU57,61 OmskRU55,73 NovosibirskRU55,83 BarnaulRU53,84 TomskRU57,85 NovokuznetskRU54,87 KrasnoyarskRU56,93 IrkutskRU52,104 ChitaRU52,113 YakutskRU62,130 KhandygaRU63,136 VladivostokRU43,132 Ust-NeraRU65,143 MagadanRU60,151 SakhalinRU47,143 SrednekolymskRU67,154 KamchatkaRU53,159 AnadyrRU65,177 RiyadhSA25,47 SingaporeSG1,104 DamascusSY34,36 BangkokTH14,101 DushanbeTJ39,69 DiliTL-9,126 AshgabatTM38,58 TaipeiTW25,122 SamarkandUZ40,67 TashkentUZ41,69 Ho_Chi_MinhVN11,107 AdenYE13,45|America/AntiguaAG17,-62 AnguillaAI18,-63 Argentina/Buenos_AiresAR-35,-58 Argentina/CordobaAR-31,-64 Argentina/SaltaAR-25,-65 Argentina/JujuyAR-24,-65 Argentina/TucumanAR-27,-65 Argentina/CatamarcaAR-28,-66 Argentina/La_RiojaAR-29,-67 Argentina/San_JuanAR-32,-69 Argentina/MendozaAR-33,-69 Argentina/San_LuisAR-33,-66 Argentina/Rio_GallegosAR-52,-69 Argentina/UshuaiaAR-55,-68 ArubaAW13,-70 BarbadosBB13,-60 St_BarthelemyBL18,-63 La_PazBO-16,-68 KralendijkBQ12,-68 NoronhaBR-4,-32 BelemBR-1,-48 FortalezaBR-4,-38 RecifeBR-8,-35 AraguainaBR-7,-48 MaceioBR-10,-36 BahiaBR-13,-39 Sao_PauloBR-24,-47 Campo_GrandeBR-20,-55 CuiabaBR-16,-56 SantaremBR-2,-55 Porto_VelhoBR-9,-64 Boa_VistaBR3,-61 ManausBR-3,-60 EirunepeBR-7,-70 Rio_BrancoBR-10,-68 NassauBS25,-77 BelizeBZ18,-88 St_JohnsCA48,-53 HalifaxCA45,-64 Glace_BayCA46,-60 MonctonCA46,-65 Goose_BayCA53,-60 Blanc-SablonCA51,-57 TorontoCA44,-79 IqaluitCA64,-68 AtikokanCA49,-92 WinnipegCA50,-97 ResoluteCA75,-95 Rankin_InletCA63,-92 ReginaCA50,-105 Swift_CurrentCA50,-108 EdmontonCA54,-113 Cambridge_BayCA69,-105 InuvikCA68,-134 VancouverCA49,-123 CrestonCA49,-117 Dawson_CreekCA56,-120 Fort_NelsonCA59,-123 WhitehorseCA61,-135 DawsonCA64,-139 SantiagoCL-33,-71 CoyhaiqueCL-46,-72 Punta_ArenasCL-53,-71 BogotaCO5,-74 Costa_RicaCR10,-84 HavanaCU23,-82 CuracaoCW12,-69 DominicaDM15,-61 Santo_DomingoDO18,-70 GuayaquilEC-2,-80 GrenadaGD12,-62 CayenneGF5,-52 NuukGL64,-52 DanmarkshavnGL77,-19 ScoresbysundGL70,-22 ThuleGL77,-69 GuadeloupeGP16,-62 GuatemalaGT15,-91 GuyanaGY7,-58 TegucigalpaHN14,-87 Port-au-PrinceHT19,-72 JamaicaJM18,-77 St_KittsKN17,-63 CaymanKY19,-81 St_LuciaLC14,-61 MarigotMF18,-63 MartiniqueMQ15,-61 MontserratMS17,-62 Mexico_CityMX19,-99 CancunMX21,-87 MeridaMX21,-90 MonterreyMX26,-100 MatamorosMX26,-97 ChihuahuaMX29,-106 Ciudad_JuarezMX32,-106 OjinagaMX30,-104 MazatlanMX23,-106 Bahia_BanderasMX21,-105 HermosilloMX29,-111 TijuanaMX33,-117 ManaguaNI12,-86 PanamaPA9,-80 LimaPE-12,-77 MiquelonPM47,-56 Puerto_RicoPR18,-66 AsuncionPY-25,-58 ParamariboSR6,-55 El_SalvadorSV14,-89 Lower_PrincesSX18,-63 Grand_TurkTC21,-71 Port_of_SpainTT11,-62 New_YorkUS41,-74 DetroitUS42,-83 Kentucky/LouisvilleUS38,-86 Kentucky/MonticelloUS37,-85 Indiana/IndianapolisUS40,-86 Indiana/VincennesUS39,-88 Indiana/WinamacUS41,-87 Indiana/MarengoUS38,-86 Indiana/PetersburgUS38,-87 Indiana/VevayUS39,-85 ChicagoUS42,-88 Indiana/Tell_CityUS38,-87 Indiana/KnoxUS41,-87 MenomineeUS45,-88 North_Dakota/CenterUS47,-101 North_Dakota/New_SalemUS47,-101 North_Dakota/BeulahUS47,-102 DenverUS40,-105 BoiseUS44,-116 PhoenixUS33,-112 Los_AngelesUS34,-118 AnchorageUS61,-150 JuneauUS58,-134 SitkaUS57,-135 MetlakatlaUS55,-132 YakutatUS60,-140 NomeUS65,-165 AdakUS52,-177 MontevideoUY-35,-56 St_VincentVC13,-61 CaracasVE11,-67 TortolaVG18,-65 St_ThomasVI18,-65|Africa/LuandaAO-9,13 OuagadougouBF12,-2 BujumburaBI-3,29 Porto-NovoBJ6,3 GaboroneBW-25,26 KinshasaCD-4,15 LubumbashiCD-12,27 BanguiCF4,19 BrazzavilleCG-4,15 AbidjanCI5,-4 DoualaCM4,10 DjiboutiDJ12,43 AlgiersDZ37,3 CairoEG30,31 El_AaiunEH27,-13 AsmaraER15,39 CeutaES36,-5 Addis_AbabaET9,39 LibrevilleGA0,9 AccraGH6,0 BanjulGM13,-17 ConakryGN10,-14 MalaboGQ4,9 BissauGW12,-16 NairobiKE-1,37 MonroviaLR6,-11 MaseruLS-29,28 TripoliLY33,13 CasablancaMA34,-8 BamakoML13,-8 NouakchottMR18,-16 BlantyreMW-16,35 MaputoMZ-26,33 WindhoekNA-23,17 NiameyNE14,2 LagosNG6,3 KigaliRW-2,30 KhartoumSD16,33 FreetownSL9,-13 DakarSN15,-17 MogadishuSO2,45 JubaSS5,32 Sao_TomeST0,7 MbabaneSZ-26,31 NdjamenaTD12,15 LomeTG6,1 TunisTN37,10 Dar_es_SalaamTZ-7,39 KampalaUG0,32 JohannesburgZA-26,28 LusakaZM-15,28 HarareZW-18,31|Antarctica/McMurdoAQ-78,167 CaseyAQ-66,111 DavisAQ-69,78 DumontDUrvilleAQ-67,140 MawsonAQ-68,63 PalmerAQ-65,-64 RotheraAQ-68,-68 SyowaAQ-69,40 TrollAQ-72,3 VostokAQ-78,107 MacquarieAU-54,159|Pacific/Pago_PagoAS-14,-171 RarotongaCK-21,-160 EasterCL-27,-109 GalapagosEC-1,-90 FijiFJ-18,178 ChuukFM7,152 PohnpeiFM7,158 KosraeFM5,163 GuamGU13,145 TarawaKI1,173 KantonKI-3,-172 KiritimatiKI2,-157 MajuroMH7,171 KwajaleinMH9,167 SaipanMP15,146 NoumeaNC-22,166 NorfolkNF-29,168 NauruNR-1,167 NiueNU-19,-170 AucklandNZ-37,175 ChathamNZ-44,-177 TahitiPF-18,-150 MarquesasPF-9,-139 GambierPF-23,-135 Port_MoresbyPG-9,147 BougainvillePG-6,156 PitcairnPN-25,-130 PalauPW7,134 GuadalcanalSB-10,160 FakaofoTK-9,-171 TongatapuTO-21,-175 FunafutiTV-9,179 MidwayUM28,-177 WakeUM19,167 HonoluluUS21,-158 EfateVU-18,168 WallisWF-13,-176 ApiaWS-14,-172|Australia/Lord_HoweAU-32,159 HobartAU-43,147 MelbourneAU-38,145 SydneyAU-34,151 Broken_HillAU-32,141 BrisbaneAU-27,153 LindemanAU-20,149 AdelaideAU-35,139 DarwinAU-12,131 PerthAU-32,116 EuclaAU-32,129|Atlantic/BermudaBM32,-65 Cape_VerdeCV15,-24 CanaryES28,-15 StanleyFK-52,-58 FaroeFO62,-7 South_GeorgiaGS-54,-37 ReykjavikIS64,-22 MadeiraPT33,-17 AzoresPT38,-26 St_HelenaSH-16,-6|Indian/CocosCC-12,97 ChristmasCX-10,106 ChagosIO-7,72 ComoroKM-12,43 AntananarivoMG-19,48 MauritiusMU-20,58 MaldivesMV4,74 ReunionRE-21,55 MaheSC-5,55 KerguelenTF-49,70 MayotteYT-13,45|Arctic/LongyearbyenSJ78,16";
  const ZONE_OLD = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Rangoon": "Asia/Yangon", "Europe/Kiev": "Europe/Kyiv", "America/Buenos_Aires": "America/Argentina/Buenos_Aires", "Atlantic/Faeroe": "Atlantic/Faroe", "Africa/Asmera": "Africa/Asmara", "America/Godthab": "America/Nuuk" };
  const GUESS_KM = 600;
  let zoneMap = null;
  function zones() {
    if (zoneMap) return zoneMap;
    zoneMap = new Map();
    for (const part of ZONES.split("|")) {
      const i = part.indexOf("/"), area = part.slice(0, i + 1);
      for (const z of part.slice(i + 1).split(" ")) { const m = /^(.+?)([A-Z]{2})(-?\d+),(-?\d+)$/.exec(z); if (m) zoneMap.set(area + m[1], { cc: m[2], lat: +m[3], lng: +m[4], label: m[1].split("/").pop().replace(/_/g, " ") }); }
    }
    return zoneMap;
  }
  function guess(o) {
    const q = o || {}, nav = typeof navigator !== "undefined" ? navigator : {};
    let tz = q.tz; if (tz == null) try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
    const off = q.offset != null ? q.offset : -new Date().getTimezoneOffset(), Z = zones();
    let z = Z.get(ZONE_OLD[tz] || tz);
    if (!z) {
      const langs = q.langs || nav.languages || [nav.language || ""], want = langs.map((l) => (/[-_]([A-Z]{2})\b/i.exec(String(l)) || [])[1]).filter(Boolean).map((c) => c.toUpperCase());
      for (const cc of want) { let best = 1e9; for (const x of Z.values()) if (x.cc === cc) { const d = Math.abs(x.lng * 4 - off); if (d < best) { best = d; z = x; } } if (z && best <= 120) break; z = null; }
      if (!z) z = { lat: 20, lng: Math.max(-180, Math.min(180, Math.round(off / 4))), label: "" };
    }
    return { lat: z.lat, lng: z.lng, label: z.label, space: "earth", accKm: GUESS_KM };
  }
  /** My region on this device: { lat, lng, label, accKm, set, share, off }. A guess until I choose; never a request for location. */
  async function home(kernel, patch) {
    const v = kernel && kernel.local ? await kernel.local.get(["place", "home"]).catch(() => null) : null;
    let o = v && typeof v === "object" ? v : {};
    if (patch) {
      o = Object.assign({}, o, patch);
      await kernel.local.set(["place", "home"], o).catch(() => {});
      const P = kernel.port && kernel.port.pace; if (P) await P.settle();
      if (kernel.greet && kernel.greet.pushTerms) kernel.greet.pushTerms();
    }
    const at = geo(o.at);
    return Object.assign(at ? Object.assign({ accKm: 30, set: true }, at) : guess(), { share: o.share !== false, off: !!o.off });
  }
  /** What others may hear of it: a cell of five degrees, hundreds of km wide. */
  const rough = (p) => ({ lat: Math.max(-90, Math.min(90, Math.round(p.lat / 5) * 5)), lng: Math.round(p.lng / 5) * 5, accKm: GUESS_KM, space: p.space || "earth" });

  function L(en, hant, hans) {
    if (window.LT && LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const l = String((nav.languages && nav.languages[0]) || nav.language || "en").toLowerCase();
    if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
    return l.startsWith("zh") ? (hans || hant) : en;
  }
  const t = () => ({
    where: L("Where", "地點", "地点"), anywhere: L("Anywhere", "不限地點", "不限地点"), nearby: L("Nearby", "附近", "附近"),
    pinned: L("Pinned spot", "地圖選點", "地图选点"), me: L("My location", "我的位置", "我的位置"), pin: L("Pick on map", "地圖選點", "地图选点"),
    reach: L("How far", "範圍", "范围"), names: L("Places nearby", "附近地方", "附近地方"),
    namesSub: L("cities and names people here use", "城市及社群自訂地名", "城市及社群自订地名"),
    none: L("No named places around yet — type one below.", "附近未有命名地方 — 可在下面輸入。", "附近未有命名地方 — 可在下面输入。"),
    type: L("Any place name", "任何地名", "任何地名"), use: L("Use", "使用", "使用"), city: L("city", "城市", "城市"),
    cancel: L("Cancel", "取消", "取消"), show: L("Show", "顯示", "显示"), drag: L("Drag the map to move the pin", "拖動地圖移動圖釘", "拖动地图移动图钉"),
    noGeo: L("Location unavailable — pick on the map", "無法取得位置 — 請在地圖選點", "无法取得位置 — 请在地图选点"),
  });

  function km(a, b) {
    const R = 6371, r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  const kmText = (d) => (d < 1 ? Math.round(d * 1000) + " m" : (d < 10 ? +d.toFixed(1) : Math.round(d)).toLocaleString("en") + " km");
  function geo(v) {
    if (v && typeof v === "object" && v.x != null && v.space) {
      const p = [v.x, v.y, v.z].map(Number);
      if (!p.every(Number.isFinite)) return null;
      const g = { x: p[0], y: p[1], z: p[2], space: String(v.space).slice(0, 32) };
      if (v.label) g.label = String(v.label).slice(0, 80);
      return g;
    }
    if (!v || typeof v !== "object" || v.lat == null || v.lng == null) return null;
    const lat = Number(v.lat), lng = Number(v.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const g = { lat: +lat.toFixed(5), lng: +lng.toFixed(5) };
    if (v.label) g.label = String(v.label).slice(0, 80);
    if (v.alt != null && v.alt !== "" && Number.isFinite(Number(v.alt))) g.alt = +Number(v.alt).toFixed(1);
    if (v.space) g.space = String(v.space).slice(0, 32);
    return g;
  }
  /** Height counts, and so does space: along the ground on one body, straight between two. Nothing in common = null. */
  function distKm(a, b) {
    if (!a || !b) return null;
    if ((a.space || "earth") !== (b.space || "earth") || a.x != null || b.x != null) {
      if (a.x != null && b.x != null && a.space === b.space) return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      const p = inSpace(a), q = inSpace(b);
      return p.at && q.at && p.root === q.root ? Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1], p.at[2] - q.at[2]) : null;
    }
    return Math.hypot(km(a, b), ((Number(a.alt) || 0) - (Number(b.alt) || 0)) / 1000);
  }
  /** One spelling per name: width, case, spaces and punctuation do not make two places. */
  const key = (s) => String(s == null ? "" : s).normalize("NFKC").toLowerCase().replace(/[\s.,·・、，。()（）"'`_\-]+/g, " ").trim();
  const generic = (s) => { const k = key(s); return !k || GENERIC.has(k) || /^[\d\s.,°nsew+-]+$/i.test(k); };

  /** {me, at, km, name}: km null and no name = anywhere; a name scopes by that name or its region (at + km). */
  function scope(v) {
    const o = v && typeof v === "object" ? v : {};
    const name = String(o.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const k = Number(o.km);
    return { me: !name && !!o.me, at: geo(o.at), km: k > 0 ? Math.min(20000, k) : null, name };
  }
  const isAny = (s) => !s.name && s.km == null;
  const anchor = (s, here) => (s.me ? geo(here) || s.at : s.at);

  function pointsOf(x) {
    if (!x || typeof x !== "object") return [];
    const out = [];
    for (const g of [x.at, x.place, x.event && x.event.geo, x.route && x.route.a, x.route && x.route.b, x.area]) { const p = geo(g); if (p) out.push(p); }
    return out;
  }
  function labelsOf(x) {
    if (!x || typeof x !== "object") return [];
    const o = (v) => (v && typeof v === "object" ? v : {});
    return [o(x.at).label, o(x.at).city, o(x.place).label, o(x.place).city, o(x.event).place, o(o(x.route).a).label, o(o(x.route).b).label, o(x.area).label, x.city]
      .filter((l) => typeof l === "string" && l);
  }
  /** Does the item carry this name (or a longer name holding it: "火星東城北門" is in "火星東城")? */
  function named(x, name) {
    const n = key(name);
    return !!n && labelsOf(x).some((l) => { const k = key(l); return k === n || (n.length >= 2 && k.includes(n)); });
  }
  function distance(s0, x, here) {
    const s = scope(s0);
    const at = s.name ? s.at : anchor(s, here);
    if (!at) return null;
    let d = null;
    for (const g of pointsOf(x)) { const v = distKm(at, g); if (v != null && (d == null || v < d)) d = v; }
    return d;
  }
  /** In scope? Placeless items are out unless {placeless: true}. */
  function match(s0, x, o) {
    const s = scope(s0);
    if (isAny(s)) return true;
    if (s.name && named(x, s.name)) return true;
    if (!pointsOf(x).length) return !!(o && o.placeless);
    const d = distance(s, x, o && o.here);
    return d != null && s.km != null && d <= s.km + (Number(x.r) || 0);
  }
  /** market.feed fields for a scope. */
  function query(s0, here) {
    const s = scope(s0);
    if (isAny(s)) return {};
    const at = s.name ? s.at : anchor(s, here);
    return { near: at || undefined, km: at && s.km ? s.km : undefined, place: s.name || undefined, remote: false };
  }
  function text(s0) {
    const s = scope(s0);
    const T = t();
    if (s.name) return s.name;
    if (s.km == null) return T.anywhere;
    return (s.me ? T.nearby : (s.at && s.at.label) || T.pinned) + " · " + kmText(s.km);
  }

  async function load(kernel, k, def) {
    const v = kernel && kernel.local ? await kernel.local.get(["place", k || "scope"]).catch(() => null) : null;
    return scope(v && typeof v === "object" ? v : def);
  }
  function save(kernel, k, s) {
    return kernel && kernel.local ? kernel.local.set(["place", k || "scope"], scope(s)).catch(() => {}) : Promise.resolve();
  }
  /** A "near me" scope takes where the device is now; the last spot stands in when it cannot tell. */
  async function resolve(kernel, s0) {
    const s = scope(s0);
    if (!s.me) return s;
    try { const p = await kernel.call("geo.once"); s.at = geo(p) || s.at; } catch {}
    return s;
  }

  /**
   * Named places around a point, most used and closest first: what the square's posts and duty
   * areas call places (market.places), whatever the app adds from its own feed (opts.extra: list
   * or function → [{name, lat, lng, n, r, kind}]), and the device's own city when the bridge gives one.
   */
  async function mapPartPlaces(kernel, a, kmLim) {
    if (!kernel || typeof kernel.use !== "function" || typeof kernel.call !== "function") return [];
    const res = await kernel.call("parts.resolve", { role: "map", v: 1 }).catch(() => null);
    if (!res || res.fallback || !res.path) return [];
    const h = await kernel.use("map", { v: 1 }).catch(() => null);
    if (!h) return [];
    try {
      const lat = a ? a.lat : 0, lng = a ? a.lng : 0;
      const dLat = Math.min(85, (kmLim || 500) / 111.32);
      const dLng = Math.min(180, dLat / Math.max(0.15, Math.cos(lat * Math.PI / 180)));
      const b = a ? { south: Math.max(-85, lat - dLat), north: Math.min(85, lat + dLat), west: lng - dLng, east: lng + dLng } : { south: -85, north: 85, west: -180, east: 180 };
      const r = await h.call("names", { bounds: b, zoom: kmLim <= 30 ? 10 : kmLim <= 200 ? 7 : 4, layer: "today", limit: 32 }).catch(() => null);
      return ((r && r.items) || []).map((it) => ({
        name: it.label || (it.name && (it.name.en || Object.values(it.name)[0])) || "",
        lat: it.lat, lng: it.lng, n: Math.max(1, Math.round((it.standing || 0) + 1)), r: it.kind === "city" ? 12 : 3, kind: it.kind || "place",
      })).filter((x) => x.name);
    } finally { if (h.release) h.release(); }
  }

  async function places(kernel, at, o) {
    const opt = o || {};
    const a = geo(at);
    const lists = await Promise.all([
      kernel.call("market.places", { at: a || undefined, km: opt.km || 1000, limit: 40 }).catch(() => []),
      mapPartPlaces(kernel, a, opt.km || 1000).catch(() => []),
      Promise.resolve().then(() => (typeof opt.extra === "function" ? opt.extra() : opt.extra)).catch(() => []),
    ]);
    const all = [].concat(...lists.map((l) => (Array.isArray(l) ? l : [])));
    if (opt.city && a) all.unshift({ name: opt.city, lat: a.lat, lng: a.lng, n: 1, r: 10, kind: "city" });
    const by = new Map();
    for (const p of all) {
      const g = geo(p);
      if (!g || !p || generic(p.name)) continue;
      const k = key(p.name), n = Math.max(1, Number(p.n) || 1);
      const x = by.get(k);
      if (!x) { by.set(k, { name: String(p.name).trim().slice(0, 80), lat: g.lat, lng: g.lng, n, r: Number(p.r) || 0, city: p.kind === "city" }); continue; }
      x.lat = +((x.lat * x.n + g.lat * n) / (x.n + n)).toFixed(5);
      x.lng = +((x.lng * x.n + g.lng * n) / (x.n + n)).toFixed(5);
      x.n += n;
      x.r = Math.max(x.r, Number(p.r) || 0);
      x.city = x.city || p.kind === "city";
    }
    const rank = (x) => Math.log2(2 + x.n) * (x.city ? 1.5 : 1) / (1 + (x.km == null ? 50 : x.km) / 20);
    return [...by.values()].map((x) => Object.assign(x, { km: a ? +km(a, x).toFixed(1) : null }))
      .filter((x) => x.km == null || x.km <= (opt.km || 1000))
      .sort((p, q) => rank(q) - rank(p)).slice(0, opt.limit || 24);
  }
  /** How far a name reaches: its spread on the map, a city never smaller than a district. */
  const regionKm = (p) => +Math.max(p.city ? 8 : 1, Math.min(300, (Number(p.r) || 0) * 1.3 + 0.5)).toFixed(1);

  const CSS = `
    .lt-place{position:fixed;inset:0;z-index:3000;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.32);font:14px var(--lt-font,system-ui);color:var(--lt-text,#1c1f24)}
    .lt-place *{box-sizing:border-box}
    .lt-place.pop{background:transparent}
    .lt-place-in{width:100%;max-width:520px;max-height:92%;display:flex;flex-direction:column;background:var(--lt-surface,#fff);border-radius:18px 18px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.2);padding-bottom:var(--lt-sab,0px);overflow:hidden}
    .lt-place.pop .lt-place-in{position:absolute;width:400px;border-radius:16px;box-shadow:0 10px 40px rgba(0,0,0,.25);padding-bottom:0}
    .lt-place-hd{display:flex;align-items:center;gap:8px;padding:12px 14px 6px}
    .lt-place-hd b{flex:1;font-size:16px}
    .lt-place-x{flex:none;width:32px;height:32px;border:0;border-radius:50%;background:var(--lt-surface-2,#f2f4f6);color:inherit;font:18px/1 system-ui;cursor:pointer}
    .lt-place-bd{flex:1;min-height:0;overflow:auto;padding:0 14px 10px;overscroll-behavior:contain}
    .lt-place-seg{display:flex;gap:4px;padding:3px;border-radius:11px;background:var(--lt-surface-2,#f2f4f6)}
    .lt-place-seg button{flex:1;min-width:0;border:0;background:transparent;border-radius:8px;padding:7px 6px;font:inherit;font-weight:600;color:var(--lt-muted,#5f6368);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lt-place-seg button.on{background:var(--lt-surface,#fff);color:var(--lt-text,#1c1f24);box-shadow:0 1px 3px rgba(0,0,0,.12)}
    .lt-place-map{height:190px;margin:10px 0 2px;border-radius:14px}
    .lt-place-map.any .leaflet-overlay-pane svg,.lt-place-map.any .lt-knob,.lt-place-map.any .lt-knob-l{display:none}
    .lt-place-sum{font-size:12px;color:var(--lt-muted,#5f6368);min-height:16px;margin:2px 2px 0}
    .lt-place-h{margin:12px 0 6px;font-size:12px;font-weight:700;color:var(--lt-muted,#5f6368)}
    .lt-place-h small{font-weight:500;margin-left:4px}
    .lt-place-chips{display:flex;flex-wrap:wrap;gap:6px}
    .lt-place-chips button{border:1px solid var(--lt-border,#dadce0);background:var(--lt-surface,#fff);color:inherit;border-radius:999px;padding:6px 11px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;display:inline-flex;gap:5px;align-items:baseline;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lt-place-chips button.on{background:var(--lt-accent,#1a73e8);border-color:var(--lt-accent,#1a73e8);color:#fff}
    .lt-place-chips small{font-weight:500;opacity:.72;font-size:11px}
    .lt-place-empty{font-size:13px;color:var(--lt-muted,#5f6368)}
    .lt-place-name{display:flex;gap:6px;margin-top:8px}
    .lt-place-name input{flex:1;min-width:0;border:1px solid var(--lt-border,#dadce0);border-radius:10px;padding:8px 10px;background:var(--lt-surface-2,#f7f8fa);color:inherit;font:inherit;font-size:15px}
    .lt-place-name button{flex:none;border:1px solid var(--lt-border,#dadce0);border-radius:10px;padding:0 14px;background:var(--lt-surface-2,#f7f8fa);color:inherit;font:inherit;font-weight:700;cursor:pointer}
    .lt-place-ft{display:flex;gap:8px;padding:10px 14px 12px;border-top:1px solid var(--lt-border,#e3e5e8)}
    .lt-place-ft button{flex:1;min-height:42px;border-radius:12px;border:1px solid var(--lt-border,#dadce0);background:var(--lt-surface-2,#f7f8fa);color:inherit;font:inherit;font-weight:700;cursor:pointer}
    .lt-place-ft .pri{background:var(--lt-accent,#1a73e8);border-color:var(--lt-accent,#1a73e8);color:#fff}
  `;
  function css(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    const s = doc.createElement("style");
    s.id = STYLE_ID;
    s.textContent = CSS;
    doc.head.appendChild(s);
  }
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

  /**
   * Open the picker under anchorEl; resolves the chosen scope (saved under opts.key) or null.
   * opts: key, value, def, here, tiers, tier (reach a pin starts with), anywhere:false, places (extra names), title, ok.
   */
  function picker(kernel, anchorEl, o) {
    return new Promise((done) => { open(kernel, anchorEl, o || {}, done).catch((e) => { console.error("place", e); done(null); }); });
  }
  async function open(kernel, anchorEl, opt, done) {
    const doc = (anchorEl && anchorEl.ownerDocument) || document;
    const win = doc.defaultView || window;
    css(doc);
    const T = t();
    const s0 = opt.value ? scope(opt.value) : await load(kernel, opt.key, opt.def);
    const tiers = (opt.tiers || TIERS).slice();
    let here = geo(opt.here);
    // Reach and name are kept apart so leaving a name returns to the reach you had.
    const st = {
      me: s0.name ? !s0.at : s0.me || !s0.at, at: s0.name ? null : s0.at || here, km: s0.name ? 10 : s0.km,
      name: s0.name, nat: s0.name ? s0.at : null, nr: s0.name ? s0.km : null, list: [], city: "",
    };
    if (!st.at) st.at = here;
    if (opt.anywhere === false && st.km == null) st.km = opt.tier || 10;
    const el = doc.createElement("div");
    el.className = "lt-place";
    el.innerHTML = `<div class="lt-place-in" role="dialog" aria-label="${esc(T.where)}">
      <div class="lt-place-hd"><b>${esc(opt.title || T.where)}</b><button type="button" class="lt-place-x" data-x aria-label="${esc(T.cancel)}">×</button></div>
      <div class="lt-place-bd">
        <div class="lt-place-seg"><button type="button" data-from="me">◎ ${esc(T.me)}</button><button type="button" data-from="pin">⌖ ${esc(T.pin)}</button></div>
        <div class="lt-place-map"></div><div class="lt-place-sum" data-sum></div>
        <div class="lt-place-h">${esc(T.reach)}</div>
        <div class="lt-place-chips" data-tiers>${tiers.map((n) => `<button type="button" data-km="${n}">${esc(kmText(n))}</button>`).join("")}${opt.anywhere === false ? "" : `<button type="button" data-km="">${esc(T.anywhere)}</button>`}</div>
        <div class="lt-place-h">${esc(T.names)}<small>${esc(T.namesSub)}</small></div>
        <div class="lt-place-chips" data-names><span class="lt-place-empty">…</span></div>
        <div class="lt-place-name"><input type="text" maxlength="80" enterkeyhint="done" placeholder="${esc(T.type)}" value="${esc(st.name)}"><button type="button" data-typed>${esc(T.use)}</button></div>
      </div>
      <div class="lt-place-ft"><button type="button" data-x>${esc(T.cancel)}</button><button type="button" class="pri" data-ok>${esc(opt.ok || T.show)}</button></div></div>`;
    (doc.body || doc.documentElement).appendChild(el);
    const box = el.querySelector(".lt-place-in");
    const r = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null;
    if (r && win.innerWidth >= 700) {
      el.classList.add("pop");
      box.style.left = Math.max(8, Math.min(win.innerWidth - 408, r.left)) + "px";
      box.style.top = Math.min(r.bottom + 6, Math.max(8, win.innerHeight - 560)) + "px";
      box.style.maxHeight = (win.innerHeight - Math.min(r.bottom + 6, Math.max(8, win.innerHeight - 560)) - 8) + "px";
    }
    const $ = (s) => el.querySelector(s);
    const mapEl = $(".lt-place-map");
    let v = null, gone = false, note = "";
    const result = () => (st.name ? scope({ name: st.name, at: st.nat, km: st.nr }) : scope({ me: st.me, at: st.at, km: st.km }));
    function paint() {
      for (const b of el.querySelectorAll("[data-from]")) b.classList.toggle("on", !st.name && (b.dataset.from === "me") === st.me);
      for (const b of el.querySelectorAll("[data-km]")) b.classList.toggle("on", !st.name && (b.dataset.km === "" ? st.km == null : Number(b.dataset.km) === st.km));
      for (const b of el.querySelectorAll("[data-nm]")) b.classList.toggle("on", key(st.list[+b.dataset.nm].name) === key(st.name));
      mapEl.classList.toggle("any", isAny(result()) || (!!st.name && !st.nat));
      $("[data-sum]").textContent = note || text(result());
      const reach = st.name ? st.nr : st.km;
      if (v && reach) v.setRadius(reach);
    }
    function frame() {
      if (!v) return;
      const c = st.name ? st.nat : st.at;
      const reach = st.name ? st.nr : st.km;
      if (c) v.setCenter(c);
      if (c && reach) v.zoomFor(reach);
    }
    let namesT = 0, namesSeq = 0;
    async function loadNames() {
      const seq = ++namesSeq;
      const c = st.at || here || st.nat;
      const list = await places(kernel, c, { extra: opt.places, city: st.city, km: Math.max(300, (st.km || 0) * 3) }).catch(() => []);
      if (gone || seq !== namesSeq) return;
      st.list = list;
      $("[data-names]").innerHTML = list.length ? list.map((p, i) => `<button type="button" data-nm="${i}" title="${esc(p.name)}">${p.city ? "◉" : "⌖"} ${esc(p.name)}<small>${p.city ? esc(T.city) + " · " : ""}${p.km != null ? esc(kmText(p.km)) : p.n}</small></button>`).join("")
        : `<span class="lt-place-empty">${esc(T.none)}</span>`;
      for (const b of el.querySelectorAll("[data-nm]")) b.onclick = () => pickName(st.list[+b.dataset.nm]);
      paint();
    }
    const namesSoon = () => { clearTimeout(namesT); namesT = setTimeout(loadNames, 350); };
    function pickName(p) {
      if (!p) return;
      st.name = p.name;
      st.nat = { lat: p.lat, lng: p.lng, label: p.name };
      st.nr = regionKm(p);
      note = "";
      $(".lt-place-name input").value = p.name;
      paint();
      frame();
    }
    async function fromMe(auto) {
      note = "";
      try {
        const p = await kernel.call("geo.once");
        if (gone) return;
        here = geo(p);
        if (p && typeof p.city === "string") st.city = p.city.slice(0, 80);
        if (auto && st.name) { namesSoon(); return; }
        st.me = true; st.at = here; st.name = "";
        if (v) v.me(here);
        if (st.km == null && !auto) st.km = opt.tier || 10;
        frame();
        namesSoon();
      } catch {
        if (gone) return;
        note = T.noGeo;
        st.me = false;
      }
      paint();
    }
    const close = (res) => {
      if (gone) return;
      gone = true;
      clearTimeout(namesT);
      doc.removeEventListener("keydown", onKey, true);
      try { if (v) v.destroy(); } catch {}
      el.remove();
      if (res && opt.key) save(kernel, opt.key, res);
      done(res || null);
    };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(null); } };
    doc.addEventListener("keydown", onKey, true);
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) close(null); });
    $("[data-ok]").onclick = () => close(result());
    for (const b of el.querySelectorAll("[data-from]")) b.onclick = () => {
      if (b.dataset.from === "me") return fromMe(false);
      st.me = false; st.name = ""; note = T.drag;
      if (!st.at && v) st.at = v.center();
      if (st.km == null) st.km = opt.tier || 10;
      paint();
    };
    for (const b of el.querySelectorAll("[data-km]")) b.onclick = () => {
      st.km = b.dataset.km === "" ? null : Number(b.dataset.km);
      if (st.name) { st.me = false; st.at = st.nat || st.at; st.name = ""; $(".lt-place-name input").value = ""; }
      note = "";
      paint();
      frame();
      namesSoon();
    };
    const typed = () => {
      const n = $(".lt-place-name input").value.replace(/\s+/g, " ").trim();
      if (!n) { st.name = ""; return paint(); }
      const hit = st.list.find((p) => key(p.name) === key(n));
      if (hit) return pickName(hit);
      st.name = n; st.nat = null; st.nr = null; note = "";
      paint();
    };
    $("[data-typed]").onclick = typed;
    $(".lt-place-name input").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); typed(); } };
    paint();
    loadNames();
    if (st.me && !here) fromMe(true);
    if (!(win.LT && win.LT.MapKit)) return;
    const reach = (st.name ? st.nr : st.km) || opt.tier || 10;
    v = await win.LT.MapKit.view(kernel, mapEl, {
      center: (st.name && st.nat) || st.at || here || opt.center || START, pick: true, pinColor: "#1a73e8", me: here, locate: true,
      radius: { km: reach, onChange: (k) => { if (st.name) { st.nr = k; } else st.km = k; paint(); } },
      onLocate: (g) => { here = geo(g); st.me = true; st.at = here; st.name = ""; if (st.km == null) st.km = opt.tier || 10; note = ""; paint(); namesSoon(); },
      onError: () => { note = T.noGeo; paint(); },
    }).catch(() => null);
    if (gone) { if (v) v.destroy(); return; }
    if (!v) { mapEl.hidden = true; return; }
    v.map.on("dragend", () => {
      const c = v.center();
      if (st.name && st.nat) { st.nat = Object.assign({}, c, { label: st.name }); }
      else { st.me = false; st.at = c; if (st.km == null) st.km = opt.tier || 10; }
      note = "";
      paint();
      namesSoon();
    });
    paint();
    frame();
  }

  window.LT = Object.assign(window.LT || {}, {
    Place: { mount, ofPath, addressed, frame, inSpace, guess, home, rough, TIERS, WIDE, geo, km, distKm, scope, match, named, distance, query, text, kmText, key, generic, load, save, resolve, places, picker },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/place.js", __lt_core_place);
})();
