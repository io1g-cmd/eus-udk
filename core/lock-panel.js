// core/lock-panel.js — the system's own panel for my lock: the security password that proves me when I change it.
// Any program may ask for it to be opened; what is typed here never leaves this page.
//   lock.open() -> { changed }
// Once unlocked, the key is already in hand: current answers are never asked here.
(function __lt_core_lock_panel() {
  const L = () => window.LT, t = (en, a, b) => (L().Lang ? (L().Lang.sysT || L().Lang.t)(en, a, b) : en);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const DAY = 864e5, put = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

  /** 0–4, from length and variety. The engine still has the last word. */
  function strength(pw, near) {
    pw = String(pw || "").normalize("NFKC"); if (!pw) return 0; const low = pw.toLowerCase(), uniq = new Set(pw).size, kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(pw)).length;
    if (pw.length < 10 || uniq < 5 || (near || []).some((a) => a && a.trim().length > 2 && low.includes(a.trim().toLowerCase()))) return 1;
    return Math.min(4, 1 + (pw.length >= 12 || kinds > 1 ? 1 : 0) + (pw.length >= 15 && uniq > 8 ? 1 : 0) + (pw.length >= 20 && uniq > 10 ? 1 : 0));
  }

  function open(k, p) {
    const o = p && typeof p === "object" ? p : {}, T = {
      title: t("My lock", "我的鎖", "我的锁"), pw: t("Security password", "安全密碼", "安全密码"), when: t("Typed only when changing the lock. Never to sign in.", "只在換鎖時輸入，登入不需要。", "只在换锁时输入，登录不需要。"),
      why: t("With it, a new key is me at once and nobody has to confirm. Whoever learns only the three answers cannot change the lock.", "有了它，換鎖即時生效，不用任何人確認。別人就算知道你的三問，也換不了鎖。", "有了它，换锁即时生效，不用任何人确认。别人就算知道你的三问，也换不了锁。"),
      off: t("Not set", "未設定", "未设定"), on: t("Set", "已設定", "已设定"), set: t("Set it", "設定", "设定"), change: t("Change it", "更改", "更改"), drop: t("Take it away", "停用", "停用"), save: t("Sign", "簽署", "签署"),
      left: t("Works by itself in {n} days", "{n} 天後自動生效", "{n} 天后自动生效"), full: t("In force", "已生效", "已生效"), got: t("{a} of {b} old friends hold it", "{b} 位老朋友中 {a} 位已收到", "{b} 位老朋友中 {a} 位已收到"),
      cur: t("Security password now", "現在的安全密碼", "现在的安全密码"), neu: t("New security password", "新的安全密碼", "新的安全密码"), again: t("Once more", "再輸入一次", "再输入一次"), show: t("Show", "顯示", "显示"),
      word: t("A password", "密碼", "密码"), file: t("A file", "檔案", "文件"), pick: t("Choose the file", "選擇檔案", "选择文件"), keep: t("The file is the key. Keep a copy away from this device.", "這個檔案就是鑰匙，另存一份在別處。", "这个文件就是钥匙，另存一份在别处。"),
      diff: t("The two are not the same.", "兩次輸入不一樣。", "两次输入不一样。"), weak: t("Longer, or more mixed.", "再長一點，或混合多些字。", "再长一点，或混合多些字。"), wrong: t("That is not the security password.", "安全密碼不對。", "安全密码不对。"), busy: t("Working…", "處理中…", "处理中…"),
      lost: t("Forgotten? Daily use goes on. Only asking old friends can reset it.", "忘記了也照常使用；重設要由老朋友確認。", "忘记了也照常使用；重设要由老朋友确认。"), reset: t("Ask old friends to reset it", "找老朋友重設", "找老朋友重设"), asked: t("Asked", "已送出", "已送出"),
      move: t("Change the lock", "換鎖", "换锁"), mwhy: t("New answers, same me: my things and people come along.", "換新答案，仍是同一個我，資料和朋友都跟過去。", "换新答案，仍是同一个我，资料和朋友都跟过去。"), auto: t("At once. Nobody has to confirm.", "即時生效，不用任何人確認。", "即时生效，不用任何人确认。"), soon: t("The security password is too new ({n} more days). Friends confirm the balances one by one.", "安全密碼還差 {n} 天才生效，帳目要由朋友逐一確認。", "安全密码还差 {n} 天才生效，账目要由朋友逐一确认。"), nopw: t("No security password. Friends confirm the balances one by one.", "沒有安全密碼，帳目要由朋友逐一確認。", "没有安全密码，账目要由朋友逐一确认。"),
      line: t("To change the lock, {n} is enough: this key counts 2, the security password 2, {who}.", "換鎖要夠 {n} 份：這把鑰匙算 2，安全密碼算 2，{who}。", "换锁要够 {n} 份：这把钥匙算 2，安全密码算 2，{who}。"), fr0: t("some friends, 1 each", "幾位朋友，各算 1", "几位朋友，各算 1"), fr: t("{who} 1 each", "{who} 各算 1", "{who} 各算 1"), fwhy: t("If the password is forgotten, two of them are enough.", "忘記密碼時，其中兩位簽就可以。", "忘记密码时，其中两位签就可以。"), and: t(", ", "、", "、"),
      forgot: t("I forgot it", "忘記了", "忘记了"), ask2: t("Your friends are asked to sign. It is done once {n} of them have.", "會請朋友簽署，有 {n} 位簽了就完成。", "会请朋友签署，有 {n} 位签了就完成。"), sent2: t("Waiting for friends", "等朋友簽署", "等朋友签署"), setfr: t("Friends who can confirm me", "可以確認我的朋友", "可以确认我的朋友"), nofr: t("No friends were chosen beforehand, so nobody can confirm it.", "之前沒有選定朋友，沒有人可以確認。", "之前没有选定朋友，没有人可以确认。"),
      devs: t("Which devices come along", "哪些裝置一起過去", "哪些设备一起过去"), out: t("Those not ticked are signed out.", "沒勾選的會登出。", "没勾选的会登出。"), here: t("This one", "這部", "这部"), code: t("Open this page on that device. Same code?", "在那部裝置打開這一頁，碼一樣嗎？", "在那部设备打开这一页，码一样吗？"), same: t("Same", "一樣", "一样"), swapped: t("Its key has changed. Tick it only if the code is the same.", "它的鑰匙換過，碼一樣才可勾選。", "它的钥匙换过，码一样才可勾选。"), never: t("Never seen here. It has to come online once.", "未曾見過，要先上線一次。", "未曾见过，要先上线一次。"), next: t("Next", "下一步", "下一步"), newq: t("The new three answers", "新的三個答案", "新的三个答案"), same3: t("The new answers are the old ones.", "新答案和舊的一樣。", "新答案和旧的一样。"), moved: t("The lock is changed", "已換鎖", "已换锁"), use: t("Sign in with the new answers from now on.", "以後用新答案登入。", "以后用新答案登录。"), stop: t("Stop", "停止", "停止"), left2: t("A change was left half way.", "上次換鎖未完成。", "上次换锁未完成。"),
    };
    return new Promise((done) => {
      const P = L().Relate.panel(k, T.title, Array.isArray(o._by) && o._by.length ? "/" + o._by.join("/") : ""), bd = P.bd, ft = P.ft; let changed = false, dead = false, view = "home", seq = 0, keep = [];
      const wipe = () => { for (const i of P.el.querySelectorAll("input")) i.value = ""; }, end = () => { if (dead) return; dead = true; wipe(); P.off(); done({ changed }); };
      const foot = (h) => { ft.hidden = !h; ft.innerHTML = h || ""; }, main = (l, a) => `<span role="alert" data-err style="color:var(--lt-danger,#c5221f)"></span><button type="button" class="rl-b" data-${a} style="background:var(--lt-text);color:var(--lt-surface)">${esc(l)}</button>`;
      const say = (m) => { const e = ft.querySelector("[data-err]"); if (e) e.textContent = m || ""; }, engine = (e) => { const m = String((e && (e.code || e.message)) || e); return /weak/.test(m) ? T.weak : /wrong_l2|bad_l2|bad_password|wrong_password/.test(m) ? T.wrong : String((e && e.message) || e).slice(0, 160); };
      P.hd.textContent = T.title; P.x.onclick = end; P.back.onclick = () => { wipe(); home(); }; P.el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); if (view === "home") end(); else { wipe(); home(); } } });
      const field = (n, l, ac) => `<label style="display:block;margin-top:12px;font-size:14px;color:var(--lt-muted)">${esc(l)}<input class="rl-find" type="password" name="${n}" autocomplete="${ac || "off"}" autocapitalize="off" spellcheck="false" style="margin-top:5px"></label>`;
      const row = (a, b, act) => `<${act ? `button type="button" data-${act}` : "div"} class="rl-r"><span><b>${esc(a)}</b>${b ? `<small>${esc(b)}</small>` : ""}</span></${act ? "button" : "div"}>`;

      async function home() {
        view = "home"; const my = ++seq; P.back.hidden = true; P.hd.textContent = T.title; const s = await k.call("lock.view", {}).catch(() => null); if (my !== seq || dead || !s) return;
        const state = !s.hasL2 ? T.off : T.full;
        bd.innerHTML = `<div class="rl-set">${row(T.pw, state)}</div><p style="margin:12px 4px 0;font-size:15px"><b>${esc(T.when)}</b></p><p style="margin:6px 4px 0;color:var(--lt-muted);font-size:14px">${esc(T.why)}</p>${s.hasL2 ? `<div class="rl-set" style="margin-top:18px">${row(T.change, "", "ch")}${row(T.drop, "", "rm")}</div>` : ""}`;
        bd.insertAdjacentHTML("beforeend", `<div class="rl-set" style="margin-top:18px">${row(T.move, T.mwhy, "mv")}</div>`); const pals = (s.who || []).filter((x) => x.kind === "friend"); if (s.hasL2) { bd.insertAdjacentHTML("afterbegin", `<p class="rl-set rl-say">${esc(put(T.line, { n: s.n, who: "\u0001" })).replace("\u0001", `<button type="button" data-fr>${esc(pals.length ? put(T.fr, { who: pals.map((x) => x.name || String(x.pub).slice(0, 8)).join(T.and) }) : T.fr0)}</button>`)}</p><p style="margin:8px 4px 16px;color:var(--lt-muted);font-size:14px">${esc(T.fwhy)}</p>`); P.el.querySelector("[data-fr]").onclick = async () => { const l = await k.call("relation.pick", { title: T.setfr, many: true }); if (l && l.length && !dead) form("friends", l.map((x) => ({ kind: "friend", pub: x.pub, name: x.name, w: 1 }))); }; } keep = pals; foot(s.hasL2 ? "" : main(T.set, "set")); P.el.querySelector("[data-mv]").onclick = () => plan(); const b = (a) => P.el.querySelector("[data-" + a + "]"); if (b("set")) b("set").onclick = () => form("set"); if (b("ch")) b("ch").onclick = () => form("change"); if (b("rm")) b("rm").onclick = () => form("remove");
      }
      const q = (s) => P.el.querySelector(s), picked = new Set();
      async function plan() {
        view = "plan"; const my = ++seq; P.back.hidden = false; P.hd.textContent = T.move; foot(""); bd.innerHTML = '<p class="rl-n">…</p>'; const run = await k.call("lock.move.status", {}).catch(() => null);
        if (run && run.active && run.cancelable) { bd.innerHTML = `<p class="rl-n">${esc(T.left2)}</p>`; foot(main(T.stop, "cx")); q("[data-cx]").onclick = async () => { await k.call("lock.move.cancel", {}).catch(() => {}); plan(); }; return; }
        const v = await k.call("lock.move.plan", {}).catch((e) => ({ err: engine(e) })); if (my !== seq || dead) return; if (v.err) { bd.innerHTML = `<p class="rl-n" role="alert">${esc(v.err)}</p>`; return; }
        const all = v.devices || [], mine = all.filter((d) => d.here).pop(), devs = (mine ? [mine] : []).concat(all.filter((d) => !d.here));
        const line = (d, i) => { const can = d.here || d.canCarry || picked.has(d.id); return `<div class="rl-r" style="flex-wrap:wrap"><label style="display:flex;align-items:center;gap:12px;flex:1;min-width:0;min-height:44px"><input type="checkbox" data-d="${i}" style="width:22px;height:22px" ${d.here ? "checked disabled" : can ? (picked.has(d.id) ? "checked" : "") : "disabled"}><span style="min-width:0"><b>${esc(d.name || String(d.id).slice(0, 8))}</b><small>${esc(d.here ? T.here : d.reason === "no_pinned_key" ? T.never : d.keyChanged ? T.swapped : "")}</small></span></label>${!d.here && !can && d.needsCodeConfirm && d.confirmCode ? `<div style="width:100%;display:flex;align-items:center;gap:12px;padding:4px 0 8px"><span style="flex:1"><small>${esc(T.code)}</small><b class="rl-num" style="font-size:24px;letter-spacing:.06em">${esc(typeof d.confirmCode === "string" ? d.confirmCode : d.confirmCode.code)}</b></span><button type="button" class="rl-b" data-same="${i}">${esc(T.same)}</button></div>` : ""}</div>`; };
        bd.innerHTML = `<p style="margin:4px 4px 0;font-size:16px"><b>${esc(v.canAutoCarry ? T.auto : T.nopw)}</b></p><div class="rl-h"><span>${esc(T.devs)}</span></div><div class="rl-set">${devs.map(line).join("")}</div><p style="margin:8px 4px 0;color:var(--lt-muted);font-size:14px">${esc(T.out)}</p>`;
        for (const c of bd.querySelectorAll("[data-d]")) c.onchange = () => { const d = devs[+c.dataset.d]; if (c.checked) picked.add(d.id); else picked.delete(d.id); };
        for (const b of bd.querySelectorAll("[data-same]")) b.onclick = async () => { const d = devs[+b.dataset.same]; b.disabled = true; try { await k.call("lock.confirmDevice", { deviceId: d.id, devPub: d.devPub, code: typeof d.confirmCode === "string" ? d.confirmCode : d.confirmCode.code }); picked.add(d.id); plan(); } catch (e) { b.disabled = false; L().ui.alert(engine(e)); } };
        foot(main(T.next, "nx")); q("[data-nx]").onclick = () => answersFor(v);
      }
      function answersFor(v, lost) {
        view = "answers"; seq++; P.back.hidden = false; let oldFile = null; const two = 2;
        bd.innerHTML = `<form autocomplete="off">${lost ? `<p style="margin:4px;font-size:16px"><b>${esc(put(T.ask2, { n: two }))}</b></p>${field("n1", T.neu, "new-password")}${field("n2", T.again, "new-password")}` : v.hasL2 ? field("old", T.pw) + `<button type="button" class="rl-chip" data-of style="margin-top:10px">${esc(T.pick)}</button><button type="button" class="rl-chip" data-lost style="margin:10px 0 0 8px">${esc(T.forgot)}</button>` : ""}<div class="rl-h" style="margin-top:${v.hasL2 ? 26 : 4}px"><span>${esc(T.newq)}</span></div>${L().ui.threeAnswersHtml({ attr: "name", names: ["b0", "b1", "b2"], confirmName: "b3" })}</form>`;
        const f = bd.querySelector("form"), g = (n) => (f.elements[n] ? f.elements[n].value : ""); foot(main(T.move, "go")); const go = ft.querySelector("[data-go]"); L().ui.wireThreeAnswers(f, () => go.click()); f.oninput = () => say(""); f.onsubmit = (e) => { e.preventDefault(); go.click(); }; (f.elements.old || f.elements.n1 || f.elements.b0).focus({ preventScroll: true }); const lb = f.querySelector("[data-lost]"); if (lb) lb.onclick = () => (keep.length >= two ? answersFor(v, true) : say(T.nofr));
        const ofb = f.querySelector("[data-of]"); if (ofb) ofb.onclick = () => { const i = document.createElement("input"); i.type = "file"; i.onchange = async () => { try { oldFile = JSON.parse(await i.files[0].text()); ofb.textContent = "✓ " + T.file; } catch {} }; i.click(); };
        go.onclick = async () => {
          if (lost) { if (strength(g("n1"), []) < 2) return say(T.weak); if (g("n1") !== g("n2")) return say(T.diff); }
          const b = [g("b0"), g("b1"), g("b2")]; if (b.some((x) => !x.trim())) return say(T.newq); if (g("b2") !== g("b3")) return say(T.diff); go.disabled = true; say(T.busy);
          const nu = await L().deriveFor(b, k.id.traceid, (id) => id.pubHex === k.id.pubHex).catch(() => null); if (nu) { L().Identity.wipe(nu); go.disabled = false; return say(T.same3); }
          const newFactor = lost ? { kind: "password", password: g("n1") } : undefined, factor = lost ? undefined : v.hasL2 ? (oldFile ? { kind: "file", secretFile: oldFile } : { kind: "password", password: g("old") }) : undefined, carry = [...picked]; wipe(); working(); let live = true;
          const tick = async () => { while (live && !dead) { const s = await k.call("lock.move.status", {}).catch(() => null), bar = q("[data-bar]"); if (bar && s) bar.style.width = Math.max(8, s.pct || 0) + "%"; await new Promise((r) => setTimeout(r, 300)); } }; tick();
          try { await k.call("lock.move.start", { newAnswers: b, factor, newFactor, carryDevices: carry }); live = false; changed = true; view = "home"; P.back.hidden = true; bd.innerHTML = `<div class="rl-n" style="color:var(--lt-text)"><p style="font-size:22px;margin:20px 0 6px"><b>${lost ? "" : "✓ "}${esc(lost ? T.sent2 : T.moved)}</b></p>${lost ? `<p>${esc(put(T.ask2, { n: two }))}</p>` : ""}<p>${esc(T.use)}</p></div>`; foot(""); }
          catch (e) { live = false; answersFor(v, lost); say(engine(e)); }
        };
      }
      function working() { view = "working"; P.back.hidden = true; P.x.disabled = true; setTimeout(() => { P.x.disabled = false; }, 4000); foot(""); bd.innerHTML = `<p class="rl-n">${esc(T.busy)}</p><div style="height:8px;border-radius:4px;background:var(--lt-border);overflow:hidden;margin:0 4px"><i data-bar style="display:block;height:100%;width:8%;background:#0fa597;transition:width .3s"></i></div>`; }
      function form(what, pals) {
        view = what; seq++; P.back.hidden = false; P.hd.textContent = what === "set" ? T.pw : what === "change" ? T.change : what === "friends" ? T.setfr : T.drop; let kind = "password", made = null, oldFile = null;
        const fresh = what === "set" || what === "change", need = what !== "set";
        bd.innerHTML = `<form autocomplete="off">${pals ? `<div class="rl-set">${pals.map((x) => row(x.name || x.pub.slice(0, 8), "1")).join("")}</div>` : ""}${need ? `<div class="rl-h" style="margin-top:4px"><span>${esc(T.cur)}</span></div>${field("old", T.cur)}<button type="button" class="rl-chip" data-of style="margin-top:10px">${esc(T.pick)}</button>` : ""}${fresh ? `<div class="rl-h"${need ? "" : ' style="margin-top:4px"'}><span>${esc(T.neu)}</span></div><div class="rl-seg" role="group"><button type="button" class="rl-chip" data-k="password" aria-pressed="true">${esc(T.word)}</button><button type="button" class="rl-chip" data-k="file" aria-pressed="false">${esc(T.file)}</button></div><div data-new></div>` : ""}<label style="display:flex;align-items:center;gap:10px;min-height:44px;margin-top:8px"><input type="checkbox" data-eye style="width:20px;height:20px"> ${esc(T.show)}</label></form>`;
        const f = bd.querySelector("form"), v = (n) => (f.elements[n] ? f.elements[n].value : ""); foot(main(what === "remove" ? T.drop : T.save, "go")); const go = ft.querySelector("[data-go]");
        const nu = () => { const at = f.querySelector("[data-new]"); if (!at) return; at.innerHTML = kind === "file" ? `<p style="margin:4px 4px 0;color:var(--lt-muted);font-size:14px">${esc(T.keep)}</p>` : field("n1", T.neu, "new-password") + '<div aria-hidden="true" style="display:flex;gap:4px;margin:8px 4px 0">' + '<i data-m style="flex:1;height:5px;border-radius:3px;background:var(--lt-border)"></i>'.repeat(4) + "</div>" + field("n2", T.again, "new-password"); eye(); meter(); };
        const meter = () => { const s = strength(v("n1"), []), c = ["", "#d9363e", "#e6a23c", "#0fa597", "#0fa597"][s]; f.querySelectorAll("[data-m]").forEach((m, i) => { m.style.background = i < s ? c : "var(--lt-border)"; }); }, eye = () => { const on = f.querySelector("[data-eye]").checked; for (const i of f.querySelectorAll("input.rl-find")) i.type = on ? "text" : "password"; };
        const file = () => new Promise((r) => { const i = document.createElement("input"); i.type = "file"; i.onchange = async () => { try { r(JSON.parse(await i.files[0].text())); } catch { r(null); } }; i.click(); });
        f.oninput = () => { say(""); meter(); }; f.querySelector("[data-eye]").onchange = eye; for (const b of f.querySelectorAll("[data-k]")) b.onclick = () => { kind = b.dataset.k; for (const x of f.querySelectorAll("[data-k]")) x.setAttribute("aria-pressed", x === b); nu(); };
        const ofb = f.querySelector("[data-of]"); if (ofb) ofb.onclick = async () => { oldFile = await file(); if (oldFile) ofb.textContent = "✓ " + T.file; }; f.onsubmit = (e) => { e.preventDefault(); go.click(); }; nu(); (f.elements.old || f.elements.n1).focus({ preventScroll: true });
        go.onclick = async () => {
          say(""); if (fresh && kind === "password") { if (strength(v("n1"), []) < 2) return say(T.weak); if (v("n1") !== v("n2")) return say(T.diff); }
          go.disabled = true; const was = go.textContent; go.textContent = T.busy;
          try {
            const current = need ? (oldFile ? { kind: "file", secretFile: oldFile } : { kind: "password", password: v("old") }) : null; let next = null;
            if (fresh) { if (kind === "file") { made = made || (await k.call("lock.makeKeyFile", {})).file; const u = URL.createObjectURL(new Blob([JSON.stringify(made)], { type: "application/json" })), l = document.createElement("a"); l.href = u; l.download = "eus-lock-" + k.id.traceid.split("@")[0] + ".json"; l.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); next = { kind: "file", secretFile: made }; } else next = { kind: "password", password: v("n1") }; }
            await k.call("lock.write", what === "set" ? { factor: next } : what === "change" ? { currentFactor: current, factor: next, friends: keep } : what === "friends" ? { currentFactor: current, who: [{ kind: "key", w: 2 }, { kind: (await k.call("lock.view", {})).l2Kind, w: 2 }, ...pals], n: 4 } : { currentFactor: current, remove: true }); changed = true; wipe(); home();
          } catch (e) { say(engine(e)); } finally { go.disabled = false; go.textContent = was; }
        };
      }
      home();
    });
  }
  window.LT = Object.assign(window.LT || {}, { LockPanel: { open, strength } });
  if (window.LT && LT.registerSource) LT.registerSource("core/lock-panel.js", __lt_core_lock_panel);
})();
