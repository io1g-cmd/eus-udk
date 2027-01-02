/* hub/map/words.mjs — the words of the map's own tools: [English, 繁體, 简体]; other languages in words-more.mjs. */
import { currentLang } from './i18n.mjs';
import { MORE } from './words-more.mjs';
export const WORDS = {
  search: ["Search the map","搜尋地圖","搜索地图"],
  layers: ["Layers","圖層","图层"],
  here: ["My location","我的位置","我的位置"],
  north: ["North up","轉正北方","转正北方"],
  close: ["Close","關閉","关闭"],
  ground: ["Ground","地面","地面"],
  earth: ["Earth","地球","地球"],
  street: ["Streets","街道","街道"],
  satellite: ["Satellite","衛星","卫星"],
  shown: ["On the map","地圖上顯示","地图上显示"],
  names: ["Place names","地名","地名"],
  sun: ["Real day and night","真實晝夜","真实昼夜"],
  sees: ["This service can see: ","此服務會看到：","此服务会看到："],
  seesWhat: ["what you search, and where you look","你搜尋的內容和查看的位置","你搜索的内容和查看的位置"],
  none: ["Nothing found","找不到","找不到"],
  failed: ["Cannot reach the service now","現時無法連接此服務","暂时无法连接此服务"],
  usual: ["usually {0} this month","本月平均 {0}","本月平均 {0}"],
  copy: ["Copy","複製","复制"],
  copied: ["Copied","已複製","已复制"],
  noHere: ["Location is not available. Showing your region.","未能取得位置，改為顯示你的地區。","无法取得位置，改为显示你的地区。"],
  edit: ["Name or correct this place","命名或更正此地","命名或更正此地"],
  consensus: ["Consensus", "共識", "共识"],
  addSource: ["Put on the Earth, for everyone to keep", "放上地球，由大家維護", "放上地球，由大家维护"],
  things: ["Things", "物件", "物件"],
  open: ["Open", "開啟", "打开"],
  market: ["Needs and offers","供需","供需"],
  topics: ["Topics","話題","话题"],
  round: ["Round table","圓桌","圆桌"],
  offer: ["Offer or ask here","在此供需","在此供需"],
  hub: ["More from Hub, or make one","從 Hub 取得，或自己做","从 Hub 获取，或自己做"],
  adopt: ["Not signed by anyone yet","還沒有人簽署","还没有人签署"],
  fromMe: ["From me","從我這裡","从我这里"],
};
export function w(key, LT, ...a) {
  const l = currentLang(LT), row = WORDS[key], m = MORE[l] && MORE[l][key];
  const s = l === 'zh-tw' ? row[1] : l === 'zh-cn' ? row[2] : m || row[0];
  return a.length ? s.replace(/\{(\d)\}/g, (_, i) => a[i] ?? '') : s;
}
