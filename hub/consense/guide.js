// hub/consense/guide — the words. What a bond is and what everyone can expect, in plain
// language, signed and versioned apart from the logic (hub/sys/core/bond.js) so people who write
// and people who build can each settle their own best version. No behaviour lives here.
LT.registerApp("consense/guide", function (kernel, LT, target) {
  const WORDS = {
    en: [
      ["Bond", "Two people who greet each other open a bond. Its first page is signed by both and is kept for good."],
      ["Day", "Each day both of you are around, you sign once together and the bond grows. The first 40 days ripen it; after that it keeps growing gently, for a lifetime of 120 years."],
      ["Flow", "What you have built with others can move, friend to friend to friend. You see every step and what it keeps before you let go."],
      ["Room", "Your room with someone is only what the two of you built. Whatever happens elsewhere, that is the most you can lose with them."],
      ["Apps", "Hiding or removing someone in one app changes that app only. The bond and every other app stay as they were."],
      ["Echo", "If someone signs two different things for the same moment, the two lines side by side are the proof. Anyone can check them, and each device that has checked lets that bond fade and passes the proof on. A lost connection, a restart or a late answer is never a proof."],
      ["Round table", "Everything that needs a choice rather than arithmetic is talked over slowly, and each person chooses for their own side."],
      ["Key", "A proof follows the key, not the person. A new key can carry on from an old one: each person who confirms moves only their own bond."],
    ],
    tw: [
      ["羈絆", "兩個人互相握手，就開啟一條羈絆。第一頁由雙方簽署，永久保留。"],
      ["一天", "雙方都在的每一天，一起簽一次，羈絆就成長。前 40 天是成熟期；之後以 120 年的一生為尺度，持續溫和成長。"],
      ["流", "你和別人累積的可以流動：朋友、朋友的朋友、再下一位。放手之前，每一步和它留下多少都看得見。"],
      ["空間", "你和某人之間的空間，只來自你們兩人的累積。無論別處發生什麼，你在他身上最多只會失去這些。"],
      ["應用", "在某個應用裡隱藏或移除一個人，只影響那個應用。羈絆和其他應用維持原樣。"],
      ["回響", "若有人在同一刻簽下兩個不同的內容，兩行並排就是證明。任何人都能驗算；驗過的裝置會讓那條羈絆褪色，再把證明傳下去。斷線、重啟、遲到，永遠不算證明。"],
      ["圓桌", "需要判斷而非計算的事，慢慢談，各人為自己這一邊作選擇。"],
      ["鑰匙", "證明跟著鑰匙走，不是跟著人走。新鑰匙可以接續舊鑰匙：每個確認的人，只移動自己那條羈絆。"],
    ],
    cn: [
      ["羁绊", "两个人互相握手，就开启一条羁绊。第一页由双方签署，永久保留。"],
      ["一天", "双方都在的每一天，一起签一次，羁绊就成长。前 40 天是成熟期；之后以 120 年的一生为尺度，持续温和成长。"],
      ["流", "你和别人累积的可以流动：朋友、朋友的朋友、再下一位。放手之前，每一步和它留下多少都看得见。"],
      ["空间", "你和某人之间的空间，只来自你们两人的累积。无论别处发生什么，你在他身上最多只会失去这些。"],
      ["应用", "在某个应用里隐藏或移除一个人，只影响那个应用。羁绊和其他应用维持原样。"],
      ["回响", "若有人在同一刻签下两个不同的内容，两行并排就是证明。任何人都能验算；验过的设备会让那条羁绊褪色，再把证明传下去。断线、重启、迟到，永远不算证明。"],
      ["圆桌", "需要判断而非计算的事，慢慢谈，各人为自己这一边作选择。"],
      ["钥匙", "证明跟着钥匙走，不是跟着人走。新钥匙可以接续旧钥匙：每个确认的人，只移动自己那条羁绊。"],
    ],
  };
  return {
    title: "Guide",
    render(host, ctx) {
      const { esc, zh } = ctx;
      host.innerHTML = `<dl style="margin:0 0 20px;display:grid;grid-template-columns:minmax(64px,auto) 1fr;gap:12px 18px">${WORDS.en.map((w, i) => w.map((x, j) => zh(x, WORDS.tw[i][j], WORDS.cn[i][j]))).map(([k, v]) => `<dt style="font-weight:650">${esc(k)}</dt><dd style="margin:0;max-width:62ch">${esc(v)}</dd>`).join("")}</dl>`;
    },
  };
});
