/* EUS/hub/map/i18n.mjs — All 15 EUS languages via LT.Lang.
 * Few words on screen; icons and position speak. */

const STRINGS = {
  map:       { en: 'Map', 'zh-tw': '地圖', 'zh-cn': '地图', ja: '地図', ko: '지도', es: 'Mapa', fr: 'Carte', de: 'Karte', pt: 'Mapa', ar: 'خريطة', hi: 'नक्शा', ru: 'Карта', id: 'Peta', vi: 'Bản đồ', tr: 'Harita' },
  search:    { en: 'Search places', 'zh-tw': '搜尋地方', 'zh-cn': '搜索地方', ja: '場所を検索', ko: '장소 검색', es: 'Buscar lugares', fr: 'Rechercher', de: 'Orte suchen', pt: 'Buscar lugares', ar: 'ابحث عن مكان', hi: 'स्थान खोजें', ru: 'Поиск мест', id: 'Cari tempat', vi: 'Tìm địa điểm', tr: 'Yer ara' },
  today:     { en: 'Today', 'zh-tw': '今日', 'zh-cn': '今日', ja: '現在', ko: '오늘', es: 'Hoy', fr: "Aujourd'hui", de: 'Heute', pt: 'Hoje', ar: 'اليوم', hi: 'आज', ru: 'Сегодня', id: 'Hari ini', vi: 'Hôm nay', tr: 'Bugün' },
  name:      { en: 'Place name', 'zh-tw': '地名', 'zh-cn': '地名', ja: '地名', ko: '지명', es: 'Nombre', fr: 'Nom', de: 'Ortsname', pt: 'Nome', ar: 'اسم المكان', hi: 'स्थान का नाम', ru: 'Название', id: 'Nama tempat', vi: 'Tên địa điểm', tr: 'Yer adı' },
  add:       { en: 'Name this place', 'zh-tw': '為這裡命名', 'zh-cn': '为这里命名', ja: '名前を付ける', ko: '이름 짓기', es: 'Nombrar', fr: 'Nommer', de: 'Benennen', pt: 'Nomear', ar: 'سمِّ هذا المكان', hi: 'नाम दें', ru: 'Назвать', id: 'Beri nama', vi: 'Đặt tên', tr: 'Adlandır' },
  save:      { en: 'Sign', 'zh-tw': '簽署', 'zh-cn': '签署', ja: '署名', ko: '서명', es: 'Firmar', fr: 'Signer', de: 'Signieren', pt: 'Assinar', ar: 'توقيع', hi: 'हस्ताक्षर', ru: 'Подписать', id: 'Tanda tangani', vi: 'Ký tên', tr: 'İmzala' },
  discuss:   { en: 'Discuss', 'zh-tw': '討論', 'zh-cn': '讨论', ja: '議論', ko: '토론', es: 'Debatir', fr: 'Discuter', de: 'Diskutieren', pt: 'Discutir', ar: 'ناقش', hi: 'चर्चा', ru: 'Обсудить', id: 'Diskusi', vi: 'Thảo luận', tr: 'Tartış' },
  other:     { en: 'Other names', 'zh-tw': '其他名稱', 'zh-cn': '其他名称', ja: '他の名前', ko: '다른 이름', es: 'Otros nombres', fr: 'Autres noms', de: 'Andere Namen', pt: 'Outros nomes', ar: 'أسماء أخرى', hi: 'अन्य नाम', ru: 'Другие имена', id: 'Nama lain', vi: 'Tên khác', tr: 'Diğer adlar' },
  signedBy:  { en: 'Signed by', 'zh-tw': '簽署者', 'zh-cn': '签署者', ja: '署名者', ko: '서명자', es: 'Firmado por', fr: 'Signé par', de: 'Signiert von', pt: 'Assinado por', ar: 'موقّع من', hi: 'हस्ताक्षरकर्ता', ru: 'Подписано', id: 'Ditandatangani', vi: 'Ký bởi', tr: 'İmzalayan' },
  seed:      { en: 'Base map', 'zh-tw': '預設底圖', 'zh-cn': '默认底图', ja: '基準地図', ko: '기본 지도', es: 'Mapa base', fr: 'Carte de base', de: 'Grundkarte', pt: 'Mapa base', ar: 'خريطة أساسية', hi: 'मूल मानचित्र', ru: 'Базовая карта', id: 'Peta dasar', vi: 'Bản đồ gốc', tr: 'Temel harita' },
  ocean:     { en: 'Ocean', 'zh-tw': '海洋', 'zh-cn': '海洋', ja: '海', ko: '바다', es: 'Océano', fr: 'Océan', de: 'Ozean', pt: 'Oceano', ar: 'محيط', hi: 'महासागर', ru: 'Океан', id: 'Samudra', vi: 'Đại dương', tr: 'Okyanus' },
  sea:       { en: 'Sea', 'zh-tw': '海域', 'zh-cn': '海域', ja: '海', ko: '바다', es: 'Mar', fr: 'Mer', de: 'Meer', pt: 'Mar', ar: 'بحر', hi: 'सागर', ru: 'Море', id: 'Laut', vi: 'Biển', tr: 'Deniz' },
  country:   { en: 'Country', 'zh-tw': '國家', 'zh-cn': '国家', ja: '国', ko: '국가', es: 'País', fr: 'Pays', de: 'Land', pt: 'País', ar: 'دولة', hi: 'देश', ru: 'Страна', id: 'Negara', vi: 'Quốc gia', tr: 'Ülke' },
  continent: { en: 'Continent', 'zh-tw': '洲', 'zh-cn': '洲', ja: '大陸', ko: '대륙', es: 'Continente', fr: 'Continent', de: 'Kontinent', pt: 'Continente', ar: 'قارة', hi: 'महाद्वीप', ru: 'Континент', id: 'Benua', vi: 'Châu lục', tr: 'Kıta' },
  layer:     { en: 'Layer', 'zh-tw': '圖層', 'zh-cn': '图层', ja: 'レイヤー', ko: '레이어', es: 'Capa', fr: 'Couche', de: 'Ebene', pt: 'Camada', ar: 'طبقة', hi: 'परत', ru: 'Слой', id: 'Lapisan', vi: 'Lớp', tr: 'Katman' },
  done:      { en: 'Saved', 'zh-tw': '已簽署', 'zh-cn': '已签署', ja: '保存済み', ko: '저장됨', es: 'Guardado', fr: 'Enregistré', de: 'Gespeichert', pt: 'Salvo', ar: 'تم الحفظ', hi: 'सहेजा गया', ru: 'Сохранено', id: 'Tersimpan', vi: 'Đã ký', tr: 'Kaydedildi' },
  city:      { en: 'City', 'zh-tw': '城市', 'zh-cn': '城市', ja: '都市', ko: '도시', es: 'Ciudad', fr: 'Ville', de: 'Stadt', pt: 'Cidade', ar: 'مدينة', hi: 'शहर', ru: 'Город', id: 'Kota', vi: 'Thành phố', tr: 'Şehir' },
  town:      { en: 'Town', 'zh-tw': '城鎮', 'zh-cn': '城镇', ja: '町', ko: '마을', es: 'Pueblo', fr: 'Bourg', de: 'Ort', pt: 'Vila', ar: 'بلدة', hi: 'कस्बा', ru: 'Городок', id: 'Kota kecil', vi: 'Thị trấn', tr: 'Kasaba' },
  landmark:  { en: 'Landmark', 'zh-tw': '地標', 'zh-cn': '地标', ja: '名所', ko: '명소', es: 'Lugar', fr: 'Repère', de: 'Wahrzeichen', pt: 'Marco', ar: 'معلم', hi: 'स्थल', ru: 'Ориентир', id: 'Tengara', vi: 'Địa danh', tr: 'Simge' },
  nature:    { en: 'Nature', 'zh-tw': '自然', 'zh-cn': '自然', ja: '自然', ko: '자연', es: 'Naturaleza', fr: 'Nature', de: 'Natur', pt: 'Natureza', ar: 'طبيعة', hi: 'प्रकृति', ru: 'Природа', id: 'Alam', vi: 'Thiên nhiên', tr: 'Doğa' },
  place:     { en: 'Place', 'zh-tw': '地點', 'zh-cn': '地点', ja: '場所', ko: '장소', es: 'Sitio', fr: 'Lieu', de: 'Platz', pt: 'Local', ar: 'مكان', hi: 'जगह', ru: 'Место', id: 'Tempat', vi: 'Địa điểm', tr: 'Yer' },
  road:      { en: 'Road', 'zh-tw': '道路', 'zh-cn': '道路', ja: '道路', ko: '도로', es: 'Camino', fr: 'Route', de: 'Straße', pt: 'Estrada', ar: 'طريق', hi: 'सड़क', ru: 'Дорога', id: 'Jalan', vi: 'Đường', tr: 'Yol' },
  water:     { en: 'Water', 'zh-tw': '水域', 'zh-cn': '水域', ja: '水域', ko: '수역', es: 'Agua', fr: 'Eau', de: 'Gewässer', pt: 'Água', ar: 'مياه', hi: 'जल', ru: 'Водоём', id: 'Perairan', vi: 'Mặt nước', tr: 'Su' },
};

export const SUPPORTED_LANGS = ['en', 'zh-tw', 'zh-cn', 'es', 'pt', 'fr', 'de', 'ru', 'ar', 'hi', 'id', 'ja', 'ko', 'vi', 'tr'];

export function normalizeLangCode(raw) {
  const l = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!l) return 'en';
  if (l.startsWith('zh-hant') || l === 'zh-tw' || l === 'zh-hk' || l === 'zh-mo') return 'zh-tw';
  if (l.startsWith('zh')) return 'zh-cn';
  const base = l.split('-')[0];
  return SUPPORTED_LANGS.includes(base) ? base : 'en';
}

let _overrideLang = '';
export function setActiveLang(code) { _overrideLang = code ? normalizeLangCode(code) : ''; }

export function currentLang(LT) {
  if (_overrideLang) return _overrideLang;
  let raw = '';
  try {
    if (LT && LT.Lang && typeof LT.Lang.code === 'function') raw = String(LT.Lang.code() || '');
    else if (LT && LT.Lang && typeof LT.Lang.current === 'function') raw = String(LT.Lang.current() || '');
    else if (LT && LT.Lang && typeof LT.Lang.lang === 'string') raw = LT.Lang.lang;
  } catch {}
  if (!raw) {
    try { raw = (typeof localStorage !== 'undefined' && localStorage.getItem('eus-lang')) || ''; } catch {}
  }
  if (!raw && typeof navigator !== 'undefined') raw = String((navigator.languages && navigator.languages[0]) || navigator.language || 'en');
  return normalizeLangCode(raw);
}

export function t(key, LT) {
  const row = STRINGS[key];
  if (!row) return key;
  const lang = currentLang(LT);
  if (row[lang]) return row[lang];
  if (LT && LT.Lang && typeof LT.Lang.t === 'function') return LT.Lang.t(row.en, row['zh-tw'], row['zh-cn']);
  return row.en;
}

/** Pick best display name from a multilingual `{ en, 'zh-tw', ... }` map for the reader's language. */
export function pickName(nameMap, lang) {
  if (!nameMap) return '';
  if (typeof nameMap === 'string') return nameMap;
  const l = normalizeLangCode(lang || 'en');
  if (nameMap[l]) return String(nameMap[l]);
  const base = l.split('-')[0];
  if (nameMap[base]) return String(nameMap[base]);
  if (l === 'zh-tw' && nameMap['zh-cn']) return String(nameMap['zh-cn']);
  if (l === 'zh-cn' && nameMap['zh-tw']) return String(nameMap['zh-tw']);
  if (nameMap.en) return String(nameMap.en);
  for (const v of Object.values(nameMap)) if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
}
