// hub/consense/people — everyone I know. Phone: a list (or the sky), then one person: what we
// built first, the talk one step behind it. Desk: list, talk and person side by side. Circles are tags; holding a
// row selects many, so a shop, a team or a public figure can sort and write to hundreds at once.
// Hiding someone in one app is that app's switch only; the bond stays.
LT.registerApp("consense/people", function (kernel, LT, target) {
  let offs = [];
  return {
    title: "People",
    async render(host, ctx) {
      const { esc, zh, ic, kit, link, fail, load, sheet, state, deep } = ctx, { fmt, ago, face, tug, IN, OUT } = kit;
      const T = {
        find: zh("Find", "搜尋", "搜索"), all: zh("All", "全部", "全部"), unread: zh("Unread", "未讀", "未读"), sky: zh("Field", "星野", "星野"), list: zh("List", "名單", "名单"),
        say: zh("Message", "訊息", "消息"), send: zh("Send", "送出", "发送"), more: zh("Add", "加入", "加入"), back: zh("Back", "返回", "返回"), call: zh("Call", "通話", "通话"),
        talk: zh("Talk", "對話", "对话"), bond: zh("Bond", "羈絆", "羁绊"), about: zh("About", "簡介", "简介"), flow: zh("Pay", "支付", "支付"), photo: zh("Photo", "相片", "照片"), file: zh("File", "檔案", "文件"), voice: zh("Voice", "語音", "语音"), place: zh("Place", "位置", "位置"),
        circles: zh("Circles", "圈子", "圈子"), apps: zh("In each app", "在各應用中", "在各应用中"), appsNote: zh("Turning one off changes that app only. Your bond stays.", "關掉一個，只影響那個應用，羈絆不變。", "关掉一个，只影响那个应用，羁绊不变。"),
        vouch: zh("Known by people I trust", "我信任的人也認識", "我信任的人也认识"), pin: zh("Keep on top", "置頂", "置顶"), mute: zh("Quiet", "靜音", "静音"), none: zh("Nobody here yet", "這裡還沒有人", "这里还没有人"), pick: zh("Choose someone", "選擇一個人", "选择一个人"),
        chosen: (n) => zh(n + " chosen", "已選 " + n + " 人", "已选 " + n + " 人"), square: zh("The square", "廣場", "广场"), manage: zh("People and circles", "人與圈子", "人与圈子"), meet: zh("Meet someone", "認識新的人", "认识新的人"), noc: zh("In no circle", "不在任何圈子", "不在任何圈子"), group: zh("Make a group", "建立群組", "建立群组"), each: zh("Write to each", "逐一發訊", "逐一发讯"), members: zh("Members", "成員", "成员"), reply: zh("Reply", "回覆", "回复"), forward: zh("Pass on", "轉發", "转发"), copy: zh("Copy", "複製", "复制"), hide: zh("Hide on my side", "在我這邊隱藏", "在我这边隐藏"), msg: zh("Message", "訊息", "消息"), alias: zh("My name for them", "我對這個人的稱呼", "我对这个人的称呼"), gname: zh("Group name", "群組名稱", "群组名称"), addm: zh("Add people", "加入成員", "加入成员"), outm: zh("Remove", "移出", "移出"), leave: zh("Hold to leave", "按住離開群組", "按住离开群组"),
        nobond: zh("Your bond opens once you have both added each other.", "雙方都加了對方後，羈絆就會開啟。", "双方都加了对方后，羁绊就会开启。"),
        deeper: LT.Lang && LT.Lang.t ? LT.Lang.t("More device settings") : "More device settings",
        machineCut: LT.Lang && LT.Lang.t ? LT.Lang.t("Cut off on this whole device") : "Cut off on this whole device",
        machineCutNote: LT.Lang && LT.Lang.t ? LT.Lang.t("Stops every app and service on this device from connecting directly with this person. Your trade bond stays.") : "Stops every app and service on this device from connecting directly with this person. Your trade bond stays.",
      };
      host.innerHTML = `<style>
        .pp{display:grid;height:100%;grid-template:minmax(0,1fr)/minmax(0,1fr);overflow:hidden}
        .pp-l{display:flex;flex-direction:column;min-height:0;min-width:0}.pp-bar{display:flex;gap:6px;align-items:center;padding:10px 12px 6px}
        .pp-find{flex:1;min-width:0;display:flex;align-items:center;gap:8px;height:46px;padding:0 14px;border-radius:23px;background:var(--lt-surface);border:1px solid var(--lt-border);color:var(--lt-muted)}.pp-find input{flex:1;min-width:0;border:0;outline:0!important;background:none}
        .pp-l .cs-chips{flex:none;padding:4px 12px 8px}.pp-rows{flex:1;min-height:0;overflow:auto;position:relative}
        .pp-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0 12px;align-items:center;width:100%;min-height:72px;padding:8px 16px;border:0;background:none;text-align:left;touch-action:pan-y;user-select:none;-webkit-user-select:none}
        .pp-row[aria-current=true],.pp-row[aria-selected=true]{background:var(--lt-accent-soft)}
        .pp-row .m{min-width:0}.pp-row .m b,.pp-row .m>span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pp-row .m b{font-weight:600}.pp-row .m>span:nth-child(2){color:var(--lt-muted);font-size:14.5px}.pp-row .m .cs-tug{width:64px;margin-top:5px;opacity:.85}
        .pp-row .r{display:grid;justify-items:end;gap:5px;font-size:12.5px;color:var(--lt-muted)}.pp-row .r i{min-width:21px;height:21px;padding:0 6px;border-radius:11px;background:var(--lt-danger);color:#fff;font:650 12px/21px var(--lt-font,sans-serif);text-align:center}.pp-row .r i.q{background:var(--lt-muted)}
        .pp-many{display:flex;gap:6px;align-items:center;padding:8px 10px;border-top:1px solid var(--lt-border);background:var(--lt-surface)}.pp-many[hidden]{display:none}.pp-many b{flex:1;font-size:14px}
        .pp-t,.pp-i{display:none;flex-direction:column;min-height:0;min-width:0}.pp-on .pp-l{display:none}.pp-on .pp-t{display:flex}.pp-on.pp-info .pp-t{display:none}.pp-on.pp-info .pp-i{display:flex}
        .pp-hd{display:flex;align-items:center;gap:4px;min-height:60px;padding:4px 6px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border)}.pp-who{flex:1;min-width:0;display:flex;align-items:center;gap:10px;min-height:48px;padding:0;border:0;background:none;text-align:left}.pp-who span:last-child{min-width:0}.pp-who b,.pp-who small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pp-who small{color:var(--lt-muted);font-size:12.5px}
        .pp-msgs{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:3px;overscroll-behavior:contain}.pp-msgs>:first-child{margin-top:auto}
        .pp-m{max-width:min(78%,560px);align-self:flex-start;padding:9px 13px;border-radius:18px;background:var(--lt-surface);overflow-wrap:anywhere;white-space:pre-wrap}.pp-m.out{align-self:flex-end;background:var(--lt-text);color:var(--lt-surface)}.pp-m small{display:block;font-size:12px;opacity:.65}.pp-m img{display:block;max-width:100%;max-height:300px;border-radius:12px}.pp-m button{border:0;background:none;padding:0;text-decoration:underline;text-align:left}
        .pp-m[data-m]{cursor:default;-webkit-touch-callout:none}.pp-m .q{border-left:3px solid;padding-left:8px;margin-bottom:5px;opacity:.7;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.pp-re{display:flex;align-items:center;gap:8px;padding:4px 6px 4px 18px;background:var(--lt-surface);border-top:1px solid var(--lt-border);font-size:14px}.pp-re[hidden]{display:none}.pp-re span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pp-leave{position:relative;width:100%;overflow:hidden;color:var(--lt-danger)!important;touch-action:none}.pp-leave i{position:absolute;inset:0;background:var(--lt-danger);opacity:.25;transform:scaleX(0);transform-origin:left}.pp-leave.hold i{transform:none;transition:transform .65s linear}
        .pp-day{align-self:center;margin:10px 0 6px;font-size:12.5px;color:var(--lt-muted)}.pp-flow{align-self:center;display:flex;align-items:center;gap:6px;margin:6px 0;padding:7px 16px 7px 10px;border-radius:20px;border:1.500px solid;font-weight:650}
        .pp-say{display:flex;align-items:flex-end;gap:4px;padding:8px 8px calc(8px + var(--lt-sab,0px));background:var(--lt-surface);border-top:1px solid var(--lt-border)}.pp-say textarea{flex:1;min-width:0;height:44px;max-height:130px;padding:10px 14px;border:1px solid var(--lt-border);border-radius:22px;background:var(--lt-surface-2);resize:none;line-height:1.4}
        .pp-tray{display:none;grid-template-columns:repeat(5,1fr);gap:4px;padding:10px 8px 4px;background:var(--lt-surface)}.pp-tray.on{display:grid}.pp-tray button{display:grid;justify-items:center;gap:4px;min-height:64px;padding:8px 2px;border:0;border-radius:14px;background:var(--lt-surface-2);font-size:12.5px}
        .pp-ibd{flex:1;min-height:0;overflow:auto;padding:12px 16px 28px}.pp-ibd h3{margin:24px 0 8px;font-size:15px}.pp-ibd h3:first-child{margin-top:4px}.pp-sw{display:flex;align-items:center;justify-content:space-between;min-height:50px;border-bottom:1px solid var(--lt-border)}.pp-sw input{width:46px;height:26px;margin:0;appearance:none;border-radius:13px;background:var(--lt-border);position:relative;cursor:pointer}.pp-sw input::after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:left .15s}.pp-sw input:checked{background:${IN}}.pp-sw input:checked::after{left:23px}
        .pp-bar2{display:flex;align-items:center;gap:6px;padding:8px 10px calc(8px + var(--lt-sab,0px));border-top:1px solid var(--lt-border);background:var(--lt-surface)}.pp-last{flex:1;min-width:0;height:48px;padding:0 16px;border:1px solid var(--lt-border);border-radius:24px;background:var(--lt-surface-2);display:flex;align-items:center;gap:10px;text-align:left}.pp-last span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--lt-muted)}
        .pp-wrap{display:flex;flex-wrap:wrap;gap:6px}
        @media (min-width:900px){.pp,.pp-on.pp-info{grid-template-columns:340px minmax(0,1fr) 340px}.pp-l,.pp-on .pp-l{display:flex;border-right:1px solid var(--lt-border);background:var(--lt-surface)}.pp-t,.pp-on.pp-info .pp-t{display:flex}.pp-i{display:flex;border-left:1px solid var(--lt-border);background:var(--lt-surface)}.pp-on .pp-i,.pp-on.pp-info .pp-i{order:2;border:0;background:none}.pp-on .pp-t,.pp-on.pp-info .pp-t{order:3;border-left:1px solid var(--lt-border)}.pp.pp-on,.pp-on.pp-info{grid-template-columns:320px minmax(0,1fr) 380px}.pp-ibd>*{max-width:620px;margin-left:auto;margin-right:auto}.pp-sm{display:none!important}.pp-mid{position:relative;flex:1}}
        @media (min-width:900px) and (max-width:1160px){.pp,.pp.pp-on,.pp-on.pp-info{grid-template-columns:270px minmax(0,1fr) 300px}}
      </style><div class="pp"><section class="pp-l"><div class="pp-bar"><label class="pp-find">${ic("find", 20)}<input data-e="find" type="search" aria-label="${esc(T.find)}" autocomplete="off" spellcheck="false"></label><button type="button" class="cs-ib" data-e="mode"></button><button type="button" class="cs-ib" data-e="plus" aria-label="${esc(T.more)}" style="background:var(--lt-text);color:var(--lt-surface);border-radius:22px">${ic("plus")}</button></div><div class="cs-chips" data-e="chips"></div><div class="pp-rows" data-e="rows"></div><div class="pp-many" data-e="many" hidden></div></section><section class="pp-t" data-e="talk"></section><section class="pp-i" data-e="info"></section></div>`;
      const $ = (n) => host.querySelector(`[data-e=${n}]`), box = host.querySelector(".pp"), F = (await load("field")).mod, Tie = (await load("tie")).mod;
      let people = [], view = { bonds: [], flows: [], echoes: [], series: [], free: 0, now: Date.now() }, tags = [], chip = "", key = "", asSky = false, sky = null, tie = null, alive = true, tgen = 0, lastSig = "", re = null, back = "list";
      const sel = new Set(), cur = () => people.find((p) => p.key === key) || null;
      const dropSky = () => { if (sky) { sky.close(); sky = null; } }, dropTie = () => { if (tie) { tie.close(); tie = null; } };
      offs.push(() => { alive = false; saveDraft(); dropSky(); dropTie(); });

      // ---- list ----
      function shown() {
        const q = $("find").value.trim().toLowerCase();
        return people.filter((p) => (q || !p.blocked) && (!q || (p.name + " " + p.tid + " " + p.pub).toLowerCase().includes(q)) && (!chip || (chip === "\u0001" ? p.unread > 0 : (p.tags || []).includes(chip))));
      }
      const rowHtml = (p) => `<button type="button" class="pp-row" data-k="${esc(p.key)}" aria-current="${p.key === key}" aria-selected="${sel.has(p.key)}">${face(p, 52)}<span class="m"><b>${esc(p.name)}</b><span>${esc(p.draft ? "✎ " + p.draft : p.last ? p.last.text : p.tid)}</span>${p.bond && p.bond.state !== "faded" ? tug(p.bond) : ""}</span><span class="r"><span>${p.last ? esc(ago(p.last.ts)) : ""}</span>${p.unread ? `<i class="${p.muted ? "q" : ""}">${p.unread > 99 ? "99+" : p.unread}</i>` : ""}</span></button>`;
      const q0 = () => $("find").value.trim();
      /** Circles and what they may exchange are changed in the system's own panel, never here. */
      const relate = async (o) => { const r = await kernel.call("relation.open", o); if (r && r.changed) { await link.settle([].concat(o.who || []).map((x) => x.pub)); await refresh(); if (key) info(); } return r; };
      const whoOf = (p) => ({ pub: p.pub, tid: p.tid || "" });
      let limit = 80;
      function paintList() {
        $("mode").innerHTML = ic(asSky ? "list" : "field"); $("mode").setAttribute("aria-label", asSky ? T.list : T.sky);
        // Someone hidden from talk is still here, found by name.
        const open2 = people.filter((p) => !p.blocked), un = open2.filter((p) => p.unread).length, cs = [["", T.all, open2.length], ["\u0001", T.unread, un]].concat(tags.map((t) => [t.tag, ctx.tx(t.label), t.n]));
        $("chips").innerHTML = `<button type="button" class="cs-chip" data-sq>${esc(T.square)}</button>` + cs.map(([v, l, n]) => `<button type="button" class="cs-chip" data-c="${esc(v)}" aria-pressed="${chip === v}">${esc(l)}<small>${n}</small></button>`).join("") + `<button type="button" class="cs-chip" data-mg aria-label="${esc(T.manage)}">${ic("table", 18)}</button>`;
        $("chips").querySelector("[data-sq]").onclick = () => { state.from = "people"; ctx.go("about", { pick: ["topic"] }); };
        $("chips").querySelector("[data-mg]").onclick = () => relate({}).catch(fail);
        for (const b of $("chips").querySelectorAll("[data-c]")) b.onclick = () => { chip = b.dataset.c; limit = 80; paintList(); $("rows").scrollTop = 0; };
        const list = shown();
        if (asSky && !ctx.wide()) {
          if (!sky) { $("rows").innerHTML = ""; sky = F.sky($("rows"), { kit, name: (b) => (people.find((p) => p.pub === b.pub) || b).name || b.tid, onPick: (pub) => pub && open(pub) }); }
          const ok = new Set(list.map((p) => p.pub)); sky.set(Object.assign({}, view, { bonds: view.bonds.filter((b) => ok.has(b.pub)) }));
        } else {
          if (sky && !ctx.wide()) dropSky();
          const y = $("rows").scrollTop;
          $("rows").innerHTML = list.slice(0, limit).map(rowHtml).join("") || `<div class="cs-note" style="text-align:center">${esc(T.none)}${q0() || chip ? "" : `<br><button type="button" class="cs-b" data-meet style="margin-top:14px">${esc(T.meet)}</button>`}</div>`;
          $("rows").scrollTop = y; const mt = $("rows").querySelector("[data-meet]"); if (mt) mt.onclick = () => ctx.meet();
          for (const b of $("rows").querySelectorAll("[data-k]")) press(b);
        }
        $("rows").onscroll = () => { const r = $("rows"); if (list.length > limit && r.scrollTop + r.clientHeight > r.scrollHeight - 400) { limit += 80; paintList(); } };
        paintMany();
      }
      function press(b) {
        let t = 0, x = 0, y = 0, held = false; const k = b.dataset.k, end = () => clearTimeout(t);
        b.onpointerdown = (e) => { held = false; x = e.clientX; y = e.clientY; t = setTimeout(() => { held = true; flip(k); }, 450); };
        b.onpointermove = (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 8) end(); }; b.onpointerup = b.onpointercancel = b.onpointerleave = end;
        b.oncontextmenu = (e) => { e.preventDefault(); if (!held) { held = true; end(); flip(k); } };
        b.onclick = () => { if (held) { held = false; return; } if (sel.size) flip(k); else open(k); };
      }
      function flip(k) { if (sel.has(k)) sel.delete(k); else sel.add(k); for (const r of $("rows").querySelectorAll("[data-k]")) r.setAttribute("aria-selected", String(sel.has(r.dataset.k))); paintMany(); }
      function paintMany() {
        const m = $("many"); m.hidden = !sel.size; if (!sel.size) return;
        m.innerHTML = `<b>${esc(T.chosen(sel.size))}</b><button type="button" class="cs-ib" data-m="each" aria-label="${esc(T.each)}">${ic("send")}</button><button type="button" class="cs-ib" data-m="tag" aria-label="${esc(T.circles)}">${ic("table")}</button><button type="button" class="cs-ib" data-m="group" aria-label="${esc(T.group)}">${ic("people")}</button><button type="button" class="cs-ib" data-m="x" aria-label="${esc(T.back)}">${ic("close")}</button>`;
        const picked = () => people.filter((p) => sel.has(p.key)), done = () => { sel.clear(); refresh().catch(fail); };
        m.querySelector("[data-m=x]").onclick = () => { sel.clear(); paintList(); };
        const ask = (title, label, fn) => { const s = sheet(title, `<form style="display:grid;gap:12px"><textarea class="cs-in" rows="3" required aria-label="${esc(label)}"></textarea><button class="cs-b p">${esc(T.send)} · ${sel.size}</button></form>`); s.el.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = s.el.querySelector("textarea").value.trim(), b = s.el.querySelector("button"); if (!v || b.disabled) return; b.disabled = true; try { await fn(v); s.close(); done(); } catch (x) { b.disabled = false; fail(x); } }; s.el.querySelector("textarea").focus(); };
        m.querySelector("[data-m=each]").onclick = () => ask(T.each, T.say, async (v) => { for (const p of picked()) await link.send(p.key, { text: v }); });
        m.querySelector("[data-m=group]").onclick = () => ask(T.group, T.group, async (v) => { const k = await link.group(v, picked().filter((p) => p.kind === "dm").map((p) => p.pub)); if (k) setTimeout(() => open(k), 0); });
        m.querySelector("[data-m=tag]").onclick = () => relate({ who: picked().filter((p) => p.kind === "dm").map(whoOf) }).then((r) => { if (r && r.changed) done(); }).catch(fail);
      }
      /** The corner: everything that begins something with people. */
      function plus() {
        const s = sheet(T.more, `<div style="display:grid;gap:8px">${[["meet", "scan", T.meet], ["group", "people", T.group], ["circles", "table", T.manage]].map(([a, i, l]) => `<button type="button" class="cs-b" data-d="${a}" style="display:flex;align-items:center;gap:14px;min-height:56px;text-align:start">${ic(i)}<span>${esc(l)}</span></button>`).join("")}</div>`), on = (a, f) => { s.el.querySelector(`[data-d=${a}]`).onclick = () => { s.close(); Promise.resolve(f()).catch(fail); }; };
        on("meet", () => ctx.meet()); on("circles", () => relate({}));
        on("group", async () => { const l = await kernel.call("relation.pick", { title: T.group, many: true }); if (!l || !l.length) return; const n = sheet(T.group, `<form style="display:grid;gap:12px"><input class="cs-in" required maxlength="80" aria-label="${esc(T.gname)}" placeholder="${esc(T.gname)}" value="${esc(l.slice(0, 3).map((x) => x.name).join(", "))}"><button class="cs-b">${esc(T.group)} · ${l.length}</button></form>`), i = n.el.querySelector("input"); i.select(); n.el.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const b = n.el.querySelector("button"); b.disabled = true; try { const k = await link.group(i.value.trim(), l.map((x) => x.pub)); n.close(); await refresh(); if (k) open(k); } catch (x) { b.disabled = false; fail(x); } }; });
      }

      // ---- talk ----
      function saveDraft() { const i = $("say"); if (i && key && i.dataset.k === key) link.draft(key, i.value).catch(() => {}); }
      function open(k, talk) { saveDraft(); const p0 = people.find((p) => p.key === k), first = talk || (p0 && (p0.unread || !p0.bond)); key = k; re = null; state.pick = k; lastSig = ""; dropTie(); back = "list"; box.classList.add("pp-on"); box.classList.toggle("pp-info", !first); deep(true); for (const r of $("rows").querySelectorAll("[data-k]")) r.setAttribute("aria-current", String(r.dataset.k === k)); frame(); info(); }
      function shut() { saveDraft(); key = ""; state.pick = null; dropTie(); box.classList.remove("pp-on", "pp-info"); deep(false); frame(); info(); refresh().catch(() => {}); }
      function frame() {
        const p = cur(), el = $("talk");
        if (!p) {
          if (!ctx.wide()) { el.innerHTML = ""; return; }
          dropSky(); el.innerHTML = `<div class="pp-mid"></div>`;
          sky = F.sky(el.firstChild, { kit, name: (b) => (people.find((x) => x.pub === b.pub) || b).name || b.tid, onPick: (pub) => pub && open(pub) }); sky.set(view); return;
        }
        if (ctx.wide()) dropSky();
        el.innerHTML = `<header class="pp-hd"><button type="button" class="cs-ib pp-sm" data-a="back" aria-label="${esc(T.back)}">${ic("back")}</button><button type="button" class="pp-who" data-a="info">${face(p, 42)}<span><b>${esc(p.name)}</b><small data-e="sub"></small></span></button>${p.kind === "me" ? "" : `<button type="button" class="cs-ib" data-a="call" aria-label="${esc(T.call)}">${ic("call")}</button>`}</header>
          <div class="pp-msgs" data-e="msgs" role="log" aria-live="polite"></div><div class="pp-tray" data-e="tray">${[["flow", "out", T.flow], ["photo", "photo", T.photo], ["file", "file", T.file], ["voice", "mic", T.voice], ["place", "pin", T.place]].filter((x) => x[0] !== "flow" || p.kind === "dm").map(([a, i, l]) => `<button type="button" data-y="${a}">${ic(i)}<span>${esc(l)}</span></button>`).join("")}</div>
          <div class="pp-re" data-e="re" hidden></div><form class="pp-say"><button type="button" class="cs-ib" data-a="tray" aria-label="${esc(T.more)}" aria-expanded="false">${ic("plus")}</button><textarea data-e="say" rows="1" aria-label="${esc(T.say)}" placeholder="${esc(T.say)}" enterkeyhint="send">${esc(p.draft || "")}</textarea><button class="cs-ib" aria-label="${esc(T.send)}">${ic("send")}</button></form>`;
        const say = $("say"), a = (n) => el.querySelector(`[data-a=${n}]`), k = key; say.dataset.k = k;
        const size = () => { say.style.height = "44px"; say.style.height = Math.min(130, say.scrollHeight + 2) + "px"; };
        a("back").onclick = shut; a("info").onclick = () => { back = "talk"; box.classList.add("pp-info"); info(); };
        if (a("call")) a("call").onclick = () => link.call(k, false).catch(fail);
        a("tray").onclick = () => { const on = $("tray").classList.toggle("on"); a("tray").setAttribute("aria-expanded", String(on)); };
        say.oninput = () => { size(); link.typing(k); };
        say.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); el.querySelector("form").requestSubmit(); } };
        el.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const v = say.value.trim(); if (!v) return; const q = re; quote(null); say.value = ""; size(); try { await link.send(k, q ? { text: v, re: q } : { text: v }); link.draft(k, "").catch(() => {}); await msgs(true); } catch (x) { if (!say.value && key === k) { say.value = v; quote(q); } fail(x); } };
        // Programs that offer something here stand after the built-in ones, by their own names.
        if (p.kind === "dm" || p.kind === "group") link.actions(k).then((l) => { const t = $("tray"); if (!t || key !== k || !l.length) return; for (const x of l) { const b = document.createElement("button"); b.type = "button"; b.dataset.app = x.id; b.innerHTML = `<i style="font-style:normal;font-size:20px;line-height:22px">${esc(x.icon || "✦")}</i><span style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.label)}</span>`; b.onclick = () => { t.classList.remove("on"); a("tray").setAttribute("aria-expanded", "false"); link.act(k, x.id).catch(fail); }; t.appendChild(b); } }).catch(() => {});
        for (const b of $("tray").children) b.onclick = async () => { $("tray").classList.remove("on"); a("tray").setAttribute("aria-expanded", "false"); if (b.dataset.y === "flow") { a("tray").focus({ preventScroll: true }); return flow(k); } try { await link.attach(k, b.dataset.y); await msgs(true); } catch (e) { fail(e); } };
        size(); msgs(true).catch(fail);
      }
      function quote(q) {
        re = q; const el = $("re"); if (!el) return; el.hidden = !q; if (!q) { el.innerHTML = ""; return; }
        el.innerHTML = `<span>${esc(q.text)}</span><button type="button" class="cs-ib" aria-label="${esc(T.back)}">${ic("close", 18)}</button>`; el.querySelector("button").onclick = () => quote(null); $("say").focus();
      }
      /** What can be done with one message. Hiding is mine alone; the other side keeps theirs. */
      function act(m) {
        const k = key, s = sheet(T.msg, `<p style="margin:0 0 12px;color:var(--lt-muted);overflow-wrap:anywhere;max-height:90px;overflow:auto">${esc(m.text || m.name || "")}</p><div style="display:grid;gap:8px">${[["reply", T.reply], ["forward", T.forward], ["copy", T.copy], ["hide", T.hide]].map(([a, l]) => `<button type="button" class="cs-b" data-d="${a}">${esc(l)}</button>`).join("")}</div>`), on = (a, f) => { s.el.querySelector(`[data-d=${a}]`).onclick = async () => { s.close(); try { await f(); } catch (e) { fail(e); } }; };
        on("reply", () => quote({ id: m.id, text: String(m.text || m.name || "").slice(0, 80) })); on("copy", () => kernel.call("device.copy", m.text || "")); on("hide", async () => { await link.hide(k, m.id); await msgs(true); });
        on("forward", () => choose(T.forward, people.filter((p) => p.key !== k && !p.blocked), (p) => link.forward(k, m.id, p.key)));
      }
      function choose(title, list, fn) {
        const s = sheet(title, `<input class="cs-in" type="search" aria-label="${esc(T.find)}" placeholder="${esc(T.find)}"><div data-h></div>`), box2 = s.el.querySelector("[data-h]"), i = s.el.querySelector("input");
        const draw = () => { const q = i.value.trim().toLowerCase(), hit = list.filter((p) => !q || (p.name + " " + p.tid).toLowerCase().includes(q)).slice(0, 40); box2.innerHTML = hit.map((p, n) => `<button type="button" class="pp-row" style="padding:8px 0" data-h2="${n}">${face(p, 44)}<span class="m"><b>${esc(p.name)}</b></span><span></span></button>`).join(""); for (const b of box2.children) b.onclick = async () => { s.close(); try { await fn(hit[+b.dataset.h2]); } catch (e) { fail(e); } }; };
        i.oninput = draw; draw();
      }
      function flow(pub) { const s = sheet((cur() || {}).name || "", "<div></div>", () => c.close()), c = Tie.card(s.el.firstChild, { ctx, pub, view, flow: true, onSent: () => { refresh().catch(() => {}); setTimeout(s.close, 700); } }); }
      async function msgs(down) {
        const p = cur(), g = ++tgen; if (!p) return;
        const th = await link.thread(key), el = $("msgs"); if (g !== tgen || !el || !alive) return;
        const b = p.bond; $("sub").textContent = th.typing ? "…" : p.kind === "group" ? T.members + " " + (p.members || []).length : b && b.state !== "faded" ? "↗ " + fmt(b.rooms.out) + "  ↙ " + fmt(b.rooms.in) : p.tid || "";
        const all = th.msgs.map((m) => Object.assign({ is: "m" }, m)).concat(p.kind === "dm" ? view.flows.filter((f) => f.pub === p.pub && f.state !== "undone").map((f) => Object.assign({ is: "f" }, f)) : []).sort((x, y) => x.ts - y.ts);
        const sig = all.length + ":" + (all.length ? all[all.length - 1].id + all[all.length - 1].ts : "") + th.readTs + all.filter((m) => m.url).length; if (sig === lastSig && !down) return; lastSig = sig;
        const near = down || el.scrollHeight - el.scrollTop - el.clientHeight < 90; let day = "", seen = [...th.msgs].reverse().find((m) => m.dir === "out" && m.ts <= th.readTs);
        el.innerHTML = all.map((m) => {
          const d = new Date(m.ts).toDateString(), hd = d !== day ? `<div class="pp-day">${esc(new Date(m.ts).toLocaleDateString((LT.ui && LT.ui.lang) || undefined, { month: "short", day: "numeric" }))}</div>` : ""; day = d;
          if (m.is === "f") { const c = m.dir === "in" ? IN : OUT; return hd + `<div class="pp-flow num" style="color:${c};border-color:${c}">${ic(m.dir, 18)}${fmt(m.amt)}</div>`; }
          if (m.kind === "note") return hd + `<div class="pp-day">${esc(m.text)}</div>`;
          const body = m.kind === "image" && m.url ? `<img src="${esc(m.url)}" alt="${esc(m.name || T.photo)}" loading="lazy">` : m.kind === "text" ? esc(m.text) : `<button type="button" data-x="${esc(m.id)}">${esc(m.text || m.name || m.kind)}</button>`;
          return hd + `<div class="pp-m ${m.dir}" data-m="${esc(m.id)}" tabindex="0">${m.re ? `<div class="q">${esc(m.re.text)}</div>` : ""}${p.kind === "group" && m.dir === "in" ? `<small>${esc(m.who.name)}</small>` : ""}${body}${seen && seen.id === m.id ? "<small>✓✓</small>" : ""}</div>`;
        }).join("");
        for (const x of el.querySelectorAll("[data-x]")) x.onclick = () => link.openItem(key, x.dataset.x).catch(fail);
        for (const x of el.querySelectorAll("[data-m]")) {
          const m = th.msgs.find((y) => y.id === x.dataset.m); let h = 0; const end = () => clearTimeout(h);
          x.oncontextmenu = (e) => { e.preventDefault(); end(); act(m); }; x.onkeydown = (e) => { if (e.key === "Enter" && e.target === x) act(m); };
          x.onpointerdown = (e) => { if (e.pointerType !== "mouse") h = setTimeout(() => { if (x.isConnected) act(m); }, 450); }; x.onpointerup = x.onpointermove = x.onpointercancel = x.onpointerleave = end;
        }
        if (near) el.scrollTop = el.scrollHeight;
        if (document.visibilityState === "visible" && p.unread && (ctx.wide() || !box.classList.contains("pp-info"))) link.read(key).catch(() => {});
      }

      // ---- person ----
      const facts = (s) => { const l = ctx.profile.filter(([k]) => k !== "name" && k !== "about" && s && s[k]); return l.length ? `<h3>${esc(T.about)}</h3>${l.map(([k, lab]) => `<div class="pp-sw" style="gap:12px"><small style="color:var(--lt-muted)">${esc(lab)}</small><span style="text-align:end;overflow-wrap:anywhere;min-width:0">${esc(s[k])}</span></div>`).join("")}` : ""; };
      async function info() {
        const p = cur(), el = $("info"), k = key; dropTie();
        if (!p) { el.innerHTML = ctx.wide() ? `<p class="cs-note" style="margin:auto">${esc(T.pick)}</p>` : ""; return; }
        el.innerHTML = `<header class="pp-hd pp-sm"><button type="button" class="cs-ib" aria-label="${esc(T.back)}">${ic("back")}</button><b>${esc(p.name)}</b></header><div class="pp-ibd"><div style="display:grid;justify-items:center;gap:6px;padding:8px 0 4px">${face(p, 84)}<b style="font-size:20px;text-align:center;overflow-wrap:anywhere">${esc(p.name)}</b><span style="color:var(--lt-muted);font-size:14px;text-align:center;overflow-wrap:anywhere">${esc(p.about || p.tid || "")}</span></div><div data-e="rel"></div></div><footer class="pp-bar2 pp-sm"><button type="button" class="pp-last">${ic("talk")}<span>${esc(p.last ? p.last.text : T.talk)}</span></button>${p.kind === "me" ? "" : `<button type="button" class="cs-ib" data-call aria-label="${esc(T.call)}">${ic("call")}</button>`}</footer>`;
        el.querySelector("header button").onclick = () => { if (back === "talk") box.classList.remove("pp-info"); else shut(); };
        el.querySelector(".pp-last").onclick = () => { back = "list"; box.classList.remove("pp-info"); msgs(true).catch(fail); };
        if (el.querySelector("[data-call]")) el.querySelector("[data-call]").onclick = () => link.call(k, false).catch(fail);
        const rel = $("rel"), sw = (id, l, on) => `<label class="pp-sw"><span>${esc(l)}</span><input type="checkbox" role="switch" data-s="${esc(id)}"${on ? " checked" : ""}></label>`;
        const line = (l, v) => `<form data-n style="display:flex;gap:8px;margin-top:16px"><input class="cs-in" maxlength="80" aria-label="${esc(l)}" placeholder="${esc(l)}" value="${esc(v)}"><button class="cs-ib" aria-label="${esc(l)}">${ic("send")}</button></form>`;
        const flags = p.kind === "me" ? "" : `<div style="margin-top:20px">${sw("pin", T.pin, p.pinned)}${sw("mute", T.mute, p.muted)}</div>`;
        if (p.kind !== "dm") rel.innerHTML = (p.members ? (p.mine ? line(T.gname, p.name) : "") + `<h3>${esc(T.members)}</h3>` + p.members.map((m) => `<div class="pp-sw"><span style="display:flex;align-items:center;gap:10px">${face(m, 40)}${esc(m.name)}</span>${p.mine && !m.me ? `<button type="button" class="cs-ib" data-rm="${esc(m.pub)}" aria-label="${esc(T.outm + " " + m.name)}">${ic("close", 18)}</button>` : ""}</div>`).join("") + (p.mine ? `<button type="button" class="cs-b" data-add style="width:100%;margin-top:12px">${esc(T.addm)}</button>` : "") : "") + flags + (p.members ? `<button type="button" class="cs-b pp-leave" style="margin-top:16px"><i></i>${esc(T.leave)}</button>` : "");
        else {
          const r = await link.relation(p.pub).catch(() => ({ apps: [], machineCut: false, vouchers: [], of: 0 })); if (key !== k || !alive || !rel.isConnected) return;
          rel.innerHTML = `<div data-e="tie" style="margin-top:14px">${p.bond ? "" : `<p style="color:var(--lt-muted);margin:0">${esc(T.nobond)}</p>`}</div><h3>${esc(T.circles)}</h3><button type="button" class="cs-b" data-rel style="display:flex;align-items:center;gap:10px;width:100%;height:auto;padding:12px 16px;text-align:start"><span style="flex:1;min-width:0">${esc((p.tags || []).filter((t) => !/^g-/.test(t)).map((t) => ctx.tx((tags.find((x) => x.tag === t) || {}).label || ctx.tag(t))).join(" · ") || T.noc)}</span>${ic("next", 18)}</button>${facts(await link.social(p.pub, p.tid))}
            ${r.of ? `<h3>${esc(T.vouch)} · ${r.vouchers.length}/${r.of}</h3><div class="pp-wrap">${r.vouchers.slice(0, 12).map((v) => `<span title="${esc(v.name)}">${face(v, 38)}</span>`).join("")}</div>` : ""}<h3>${esc(T.apps)}</h3>${r.apps.map((a) => sw("app:" + a.id, a.label, a.on)).join("")}<p style="font-size:14px;color:var(--lt-muted)">${esc(T.appsNote)}</p>${flags}${line(T.alias, p.alias || "")}<details style="margin-top:20px"><summary style="cursor:pointer;color:var(--lt-muted);font-size:14px;padding:6px 0">${esc(T.deeper)}</summary>${sw("machine:cut", T.machineCut, !!r.machineCut)}<p style="font-size:13.5px;color:var(--lt-muted);margin:8px 0 0">${esc(T.machineCutNote)}</p></details>`;
          if (p.bond) tie = Tie.card($("tie"), { ctx, F, pub: p.pub, view, onSent: () => refresh().catch(() => {}) });
          rel.querySelector("[data-rel]").onclick = () => relate({ who: whoOf(p) }).catch(fail);
        }
        const nf = rel.querySelector("[data-n]"), after = async () => { await refresh(); if (key === k) { frame(); info(); } };
        if (nf) nf.onsubmit = (e) => { e.preventDefault(); const v = nf.querySelector("input").value.trim(); (p.kind === "dm" ? link.alias(p.pub, v) : v ? link.edit(k, { name: v }) : Promise.resolve()).then(after).catch(fail); };
        for (const b of rel.querySelectorAll("[data-rm]")) b.onclick = () => link.edit(k, { remove: [b.dataset.rm] }).then(after).catch(fail);
        if (rel.querySelector("[data-add]")) rel.querySelector("[data-add]").onclick = () => choose(T.addm, people.filter((x) => x.kind === "dm" && !x.blocked && !p.members.some((m) => m.pub === x.pub)), (x) => link.edit(k, { add: [x.pub] }).then(after));
        if (rel.querySelector(".pp-leave")) ctx.hold(rel.querySelector(".pp-leave"), () => link.leaveGroup(k).then(shut).catch(fail));
        for (const i of rel.querySelectorAll("[data-s]")) i.onchange = () => { const s = i.dataset.s; (s === "machine:cut" ? link.setMachineCut(p.pub, i.checked) : s.startsWith("app:") ? link.setApp(p.pub, s.slice(4), i.checked) : link.flag(k, s, i.checked)).catch((e) => { i.checked = !i.checked; fail(e); }); };
      }

      async function refresh() {
        const [v, ppl, tg] = await Promise.all([kernel.call("bond.view"), link.people({ includeBlocked: true }), link.tags()]); if (!alive) return;
        view = v; tags = tg; people = ppl.map((p) => Object.assign({}, p, { bond: v.bonds.find((b) => b.pub === p.pub) || null }));
        paintList(); if (tie) tie.set(v); if (sky && ctx.wide()) sky.set(v); if (key) await msgs(false);
      }
      let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(() => refresh().catch(() => {}), 200); };
      offs.push(() => clearTimeout(t), link.on(soon), kernel.on("bond", (e) => { if (sky && e && e.t === "flow") for (const f of [].concat(e.flow || [])) sky.spark(f); soon(); }));
      let ft = 0; $("find").oninput = () => { clearTimeout(ft); ft = setTimeout(() => { limit = 80; paintList(); }, 80); }; offs.push(() => clearTimeout(ft));
      $("mode").onclick = () => { if (ctx.wide()) return shut(); asSky = !asSky; dropSky(); paintList(); };
      $("plus").onclick = plus;
      const want = state.pick; if (want === "field") asSky = true;
      await refresh(); if (!alive) return;
      if (want && want !== "field" && cur() === null && people.some((p) => p.key === want)) open(want, state.talk || (state.target && state.target.cmd));
      else { frame(); info(); if (want && want !== "field" && /^[0-9a-f]{64}$/i.test(want)) flow(want); }
    },
    unmount() { for (const f of offs) { try { f(); } catch {} } offs = []; },
  };
});
