// hub/consense/about — what people say about any one thing, on that thing's own path: how they rate
// it, the whole discussion, and a way to report it. Hub and ConSense mount this same part, so there
// is one conversation, not two. Two averages always stand side by side: everyone's, and that of the
// people my own trust reaches; made-up voices move only the first.
LT.registerApp("consense/about", function (kernel, LT, target) {
  /** env: { esc, zh, tag?(tag), onPerson?(pub) } */
  function make(env) {
    const { esc, zh } = env, me = kernel.id.pubHex, tagOf = env.tag || ((t) => t);
    const T = {
      mine: zh("People I reach", "我連繫到的人", "我联系到的人"), all: zh("Everyone", "所有人", "所有人"), rate: zh("My rating", "我的評分", "我的评分"), talk: zh("Discussion", "討論", "讨论"), report: zh("Report", "檢舉", "举报"), reported: zh("Reported by me", "我已檢舉", "我已举报"),
      say: zh("Say something about this", "談談這個", "谈谈这个"), reply: zh("Reply", "回覆", "回复"), send: zh("Send", "送出", "发送"), photo: zh("Picture", "圖片", "图片"), ask: zh("As a question", "作為提問", "作为提问"), poll: zh("Choices", "選項", "选项"), pollHint: zh("One per line", "每行一項", "每行一项"),
      sort: { smart: zh("Lively", "熱絡", "热络"), new: zh("Newest", "最新", "最新"), trust: zh("Trusted", "可信", "可信") }, scope: { all: zh("Everyone", "所有人", "所有人"), circle: zh("My people", "我的人", "我的人") }, none: zh("Nobody has said anything yet", "還沒有人說話", "还没有人说话"), more: zh("More", "更多", "更多"), back: zh("All of it", "全部討論", "全部讨论"), del: zh("Delete", "刪除", "删除"), covered: zh("From someone I have no link with: press to see", "來自無連繫的人，按下查看", "来自无联系的人，按下查看"), nolink: zh("No link", "無連繫", "无联系"), known: (n) => zh(n + " I trust know them", n + " 個我信任的人認識", n + " 个我信任的人认识"), answer: zh("Accepted answer", "已採納", "已采纳"), accept: zh("Accept", "採納", "采纳"), wait: zh("On its way…", "正在取得…", "正在获取…"), sent: zh("Reported. It is in ConSense, under Now.", "已檢舉，可在 ConSense 的「此刻」見到。", "已举报，可在 ConSense 的「此刻」见到。"), detail: zh("What happened", "發生了什麼", "发生了什么"), n: zh("people", "人", "人"), how: zh("How a new version is settled", "新版本怎樣算定", "新版本怎样算定"), votes: zh("Most backed", "最多人支持", "最多人支持"), pass: { half: zh("More than half", "過半", "过半"), "two-thirds": zh("Two thirds", "三分之二", "三分之二"), all: zh("Everyone", "全體", "全体") }, atl: zh("At least", "至少", "至少"), open: zh("Open for", "開放多久", "开放多久"), sign: zh("Sign", "簽署", "签署"), behind: zh("stand behind this", "人支持這個做法", "人支持这个做法"), drop: zh("Take back mine", "收回我的意見", "收回我的意见"), days: zh("days", "天", "天"), newT: zh("New topic", "開新話題", "开新话题"), posts: zh("posts", "則", "则"), you: zh("You", "你", "你"),
    };
    const WHY = [["Harms a child", "傷害兒童", "伤害儿童"], ["Calls for violence", "煽動暴力", "煽动暴力"], ["Deceives people", "欺騙他人", "欺骗他人"], ["Breaks a device or data", "破壞裝置或資料", "破坏设备或资料"], ["Shared without consent", "未經同意公開", "未经同意公开"], ["Is not what it says it is", "名不副實", "名不副实"], ["Something else", "其他", "其他"]];
    const CSS = `<style>
      .ab>div:empty{display:none}.ab{display:grid;gap:14px;min-width:0;font-size:15px;line-height:1.5}.ab button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;padding:0}.ab .b{min-height:40px;padding:0 14px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);font-weight:600}.ab .b[aria-pressed=true]{background:var(--lt-text);color:var(--lt-surface)}
      .ab-r{display:grid;grid-template-columns:1fr 1fr;gap:10px}.ab-r>div{padding:12px 14px;border-radius:16px;background:var(--lt-surface-2)}.ab-r small{display:block;color:var(--lt-muted);font-size:13px}.ab-r b{font-size:26px;font-weight:650;font-variant-numeric:tabular-nums}.ab-bar{display:block;height:5px;margin-top:6px;border-radius:3px;background:var(--lt-border);overflow:hidden}.ab-bar i{display:block;height:100%;background:#0fa597}.ab-r>div:last-child .ab-bar i{background:var(--lt-muted)}
      .ab-st{display:flex;align-items:center;gap:2px;flex-wrap:wrap}.ab-st span{color:var(--lt-muted);font-size:14px;margin-inline-end:8px}.ab-st button{width:42px;height:42px;font-size:25px;line-height:1;color:var(--lt-border)}.ab-st button.y{color:#e0a020}.ab-st .b{margin-inline-start:auto;width:auto;font-size:14px;color:var(--lt-muted)}
      .ab-c{display:grid;gap:8px;padding:12px;border:1px solid var(--lt-border);border-radius:16px;background:var(--lt-surface)}.ab-c textarea{width:100%;min-height:44px;max-height:40vh;resize:none;border:0;outline:0;background:none;color:inherit;font:inherit;font-size:16px;padding:4px;field-sizing:content}.ab-c>div{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.ab-c .go{margin-inline-start:auto;background:var(--lt-text);color:var(--lt-surface)}.ab-c img{height:72px;border-radius:10px}
      .ab-f{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.ab-f .b{flex:none;min-height:36px;border-radius:18px;font-size:14px}
      .ab-p{display:grid;grid-template-columns:38px minmax(0,1fr);gap:4px 10px;padding:14px 0;border-top:1px solid var(--lt-border)}.ab-p>i{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;color:#fff;font-style:normal;font-weight:650}.ab-p .h{display:flex;gap:8px;align-items:baseline;min-width:0;flex-wrap:wrap}.ab-p .h small{color:var(--lt-muted);font-size:13px}.ab-p .t{white-space:pre-wrap;overflow-wrap:anywhere}.ab-p .m{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.ab-p .m button{border-radius:12px;overflow:hidden;min-height:96px;min-width:128px;background:repeating-linear-gradient(135deg,var(--lt-surface-2) 0 10px,var(--lt-border) 10px 20px);font-size:13px;color:var(--lt-muted);padding:8px}.ab-p .m img{display:block;max-width:100%;max-height:340px;margin:-8px}
      .ab-a{display:flex;gap:4px;margin:4px 0 0 -10px;color:var(--lt-muted);font-size:14px}.ab-a button{min-height:38px;padding:0 10px;border-radius:10px;font-weight:600}.ab-a .y{color:#e0405e}.ab-v{display:grid;gap:6px;margin-top:8px}.ab-v button{position:relative;display:flex;justify-content:space-between;min-height:42px;align-items:center;padding:0 14px;border:1px solid var(--lt-border);border-radius:12px;overflow:hidden;text-align:start}.ab-v button i{position:absolute;inset:0 auto 0 0;background:#0fa59726}.ab-v button[aria-pressed=true]{border-color:#0fa597}.ab-v span{position:relative}
      .ab-k{margin-inline-start:14px;padding-inline-start:10px;border-inline-start:2px solid var(--lt-border)}.ab-w{display:grid;gap:8px}.ab-w .b{text-align:start;min-height:46px}.ab .q{color:var(--lt-muted)}</style>`;
    const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
    const ago = (ts) => { const m = Math.max(0, Date.now() - ts); return m < 6e4 ? zh("now", "剛剛", "刚刚") : m < 36e5 ? Math.round(m / 6e4) + "m" : m < 864e5 ? Math.round(m / 36e5) + "h" : Math.round(m / 864e5) + "d"; };
    const nameOf = (a) => (a.pub === me ? T.you : String(a.tid || a.pub.slice(0, 8)).split("@")[0]);
    const linked = (c) => { const i = c.imp || {}; return c.author.pub === me || (i.mine && i.mine.length) || i.vouch > 0; };
    const tie = (c) => { const i = c.imp || {}; return c.author.pub === me ? "" : (i.mine || []).length ? i.mine.map(tagOf).join(" · ") : i.vouch ? T.known(i.vouch) : T.nolink; };
    const fail = (e) => { const m = String((e && e.message) || e); if (m !== "cancelled" && LT.ui && LT.ui.alert) LT.ui.alert(m); };
    const call = (n, p) => kernel.call(n, p);
    const one = (v) => (v ? Number(v).toFixed(1) : "–");
    /** Short form for a list: ★ 4.6 · 12 | 💬 8 — trust first, heads beside it. */
    function brief(a) { return !a ? "" : (a.rate.n ? `<span title="${esc(T.mine)} / ${esc(T.all)}">★ ${a.rate.trust.n ? one(a.rate.trust.avg) : "–"} <span class="q" style="opacity:.6">/ ${one(a.rate.avg)}</span></span>` : "") + (a.talk.n ? `<span>${esc(T.talk)} ${a.talk.n}</span>` : "") + (a.reports.open ? `<span style="color:var(--lt-danger)">${esc(T.report)} ${a.reports.heads || a.reports.open}</span>` : ""); }

    /** o: { path, square } → { refresh, close }. The square is talk with no one thing under it: subjects, then posts. */
    function mount(host, o) {
      const path = [].concat(o.path), sq = !!o.square, talk = sq ? path : [...path, ".talk"]; let root = talk, trail = [], sort = "smart", scope = "all", next = null, gen = 0, alive = true, A = null, pics = [], asking = "note", t = 0;
      host.innerHTML = `${CSS}<div class="ab"><div class="ab-r" data-r></div><div class="ab-st" data-s></div><div data-why hidden></div><div data-how></div>
        <form class="ab-c" data-c><textarea rows="1" aria-label="${esc(T.say)}" placeholder="${esc(T.say)}" maxlength="5000"></textarea><textarea rows="2" data-po hidden aria-label="${esc(T.poll)}" placeholder="${esc(T.pollHint)}"></textarea><div data-pics hidden></div><div><button type="button" class="b" data-pic>${esc(T.photo)}</button><button type="button" class="b" data-k="question">${esc(T.ask)}</button><button type="button" class="b" data-k="poll">${esc(T.poll)}</button><button class="b go">${esc(T.send)}</button></div></form>
        <div class="ab-f" data-f></div><div data-l></div></div>`;
      const q = (s) => host.querySelector(s);
      function paintTop() {
        const r = A.rate, side = (l, v, n) => `<div><small>${esc(l)} · ${n} ${esc(T.n)}</small><b>${one(v)}</b><span class="ab-bar"><i style="width:${(v || 0) * 20}%"></i></span></div>`;
        q("[data-r]").innerHTML = side(T.mine, r.trust.avg, r.trust.n) + side(T.all, r.avg, r.n);
        q("[data-s]").innerHTML = `<span>${esc(T.rate)}</span>${[1, 2, 3, 4, 5].map((v) => `<button type="button" data-v="${v}" class="${r.mine >= v ? "y" : ""}" aria-label="${v}" aria-pressed="${r.mine === v}">★</button>`).join("")}<button type="button" class="b" data-rep>${esc(A.reports.reported || A.reports.mine ? T.reported : T.report)}${A.reports.heads || A.reports.open ? " · " + (A.reports.heads || A.reports.open) : ""}</button>`;
        for (const b of host.querySelectorAll("[data-v]")) b.onclick = () => call("about.rate", { path, v: r.mine === +b.dataset.v ? null : +b.dataset.v }).then(top).catch(fail);
        q("[data-rep]").onclick = why;
      }
      /** A report says one plain thing. Each person who meets it answers for himself. */
      function why() {
        const w = q("[data-why]"); if (!w.hidden) { w.hidden = true; return; }
        w.hidden = false; w.innerHTML = `<div class="ab-w">${WHY.map(([en, tw, cn], i) => `<button type="button" class="b" data-w="${i}">${esc(zh(en, tw, cn))}</button>`).join("")}</div>`;
        for (const b of w.querySelectorAll("[data-w]")) b.onclick = () => {
          const [en, tw, cn] = WHY[+b.dataset.w];
          w.innerHTML = `<form class="ab-c"><b>${esc(zh(en, tw, cn))}</b><textarea rows="2" maxlength="1000" aria-label="${esc(T.detail)}" placeholder="${esc(T.detail)}"></textarea><div><button class="b go">${esc(T.report)}</button></div></form>`;
          w.querySelector("form").onsubmit = (e) => { e.preventDefault(); call("about.report", { path, why: en, label: { en, "zh-tw": tw, "zh-cn": cn }, text: w.querySelector("textarea").value.trim() }).then(() => { w.innerHTML = `<p class="q" style="margin:0">${esc(T.sent)}</p>`; top(); }).catch(fail); };
        };
      }
      /** The way a version becomes the one everyone gets: said on the thing itself, by whoever cares for it. */
      const said = (r) => (r ? (T.pass[r.rule.pass] || (r.rule.pass.share >= 1 ? T.pass.all : Math.round(r.rule.pass.share * 100) + "%")) + " · " + T.atl + " " + Math.max(2, r.min) + " · " + r.days + " " + T.days : T.votes);
      async function how(edit) {
        const h = q("[data-how]"), r = await call("about.settle", { path }).catch(() => null); if (!alive || !r || !h) return;
        const c = r.mine || r.rule, line = `<button type="button" class="b" data-hw aria-expanded="${!!edit}" style="display:flex;width:100%;gap:10px;align-items:center;justify-content:space-between;text-align:start;height:auto;padding:10px 14px"><span><small class="q" style="display:block;font-weight:500">${esc(T.how)}</small>${esc(said(r.rule))}</span>${r.of ? `<small class="q">${r.by}/${r.of} ${esc(T.behind)}</small>` : ""}</button>`;
        const sel = (n, l, os, v) => `<label style="font-size:13px;color:var(--lt-muted)">${esc(l)}<select name="${n}" required style="display:block;width:100%;min-height:44px;margin-top:3px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);color:var(--lt-text);font-size:16px;padding:0 8px">${os.map(([k, t]) => `<option value="${k}"${String(k) === String(v) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
        h.innerHTML = line + (edit ? `<form class="ab-c" style="margin-top:8px"><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${sel("pass", T.how, [...(c ? [] : [["", "…"]]), ...Object.entries(T.pass)], c ? (typeof c.rule.pass === "object" ? "all" : c.rule.pass) : "")}${sel("min", T.atl, [2, 3, 5, 10, 50, 500].map((n) => [n, n + " " + T.n]), c ? Math.max(2, c.min) : 2)}${sel("days", T.open, [0, 1, 7, 40, 120].map((n) => [n, n + " " + T.days]), c ? c.days : 0)}</div><div>${r.mine ? `<button type="button" class="b" data-hd>${esc(T.drop)}</button>` : ""}<button class="b go">${esc(T.sign)}</button></div></form>` : "");
        h.querySelector("[data-hw]").onclick = () => how(!edit); const f = h.querySelector("form"); if (!f) return;
        const send = (rule) => call("about.settle", { path, rule }).then(() => how(false)).catch(fail); f.onsubmit = (e) => { e.preventDefault(); const v = f.elements; send({ pass: v.pass.value === "all" ? { share: 1 } : v.pass.value, min: +v.min.value, days: +v.days.value }); }; const d = f.querySelector("[data-hd]"); if (d) d.onclick = () => send(null);
      }
      async function top() { if (sq) return; const a = await call("about.get", { path }); if (!alive || !a) return; A = a; paintTop(); if (o.onAbout) o.onAbout(a); }
      /** A subject of the square: what it is, how much is said, who spoke last. */
      function subject(c) {
        const b = document.createElement("button"); b.type = "button"; b.className = "ab-p"; b.style.cssText = "width:100%;text-align:start;align-items:center"; const last = (c.top || [])[0];
        b.innerHTML = `<i style="background:hsl(${hue(c.seg)} 42% 46%)">${esc(([...String(c.title)][0] || "#").toUpperCase())}</i><div style="min-width:0"><div class="h"><b>${esc(c.title)}</b><small>${c.posts} ${esc(T.posts)} · ${esc(ago(c.last))}</small></div>${last ? `<div class="q" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(nameOf(last.author) + ": " + (last.text || ""))}</div>` : ""}</div>`;
        b.onclick = () => { trail.push({ path: c.path, label: c.title, top: true }); root = c.path; list(); }; return b;
      }
      function post(c, deep) {
        const el = document.createElement("article"), n = nameOf(c.author), mineP = c.author.pub === me, votes = (c.touch.votes || []).reduce((a, b) => a + (b || 0), 0); el.className = "ab-p"; el.dataset.seg = c.seg;
        el.innerHTML = `<i style="background:hsl(${hue(c.author.pub)} 42% 46%)">${esc(([...n][0] || "?").toUpperCase())}</i><div style="min-width:0"><div class="h"><b>${esc(n)}</b><small>${esc([tie(c), ago(c.ts)].filter(Boolean).join(" · "))}</small></div><div class="t">${c.pending ? `<span class="q">${esc(T.wait)}</span>` : esc(c.text)}</div>
          ${c.media.length ? `<div class="m">${c.media.map((m, i) => (/^image\//.test(m.mime) ? `<button type="button" data-m="${i}">${esc(linked(c) ? T.photo : T.covered)}</button>` : `<span class="q">${esc(m.name || m.mime)}</span>`)).join("")}</div>` : ""}
          ${c.poll ? `<div class="ab-v">${c.poll.options.map((x, i) => `<button type="button" data-vo="${i}" aria-pressed="${c.touch.mine.vote === i}"><i style="width:${votes ? (c.touch.votes[i] || 0) / votes * 100 : 0}%"></i><span>${esc(x)}</span><span>${c.touch.votes[i] || 0}</span></button>`).join("")}</div>` : ""}
          ${c.answer ? `<div class="ab-k" style="margin-top:8px"><small class="q">${esc(T.answer)}</small><div class="t">${esc(c.answer.text)}</div></div>` : ""}
          <div class="ab-a"><button type="button" data-h class="${c.hearted ? "y" : ""}" aria-pressed="${!!c.hearted}">♥ ${c.hearts || ""}</button><button type="button" data-re>${esc(T.reply)}${c.replies ? " · " + c.replies : ""}</button>${o.accept || (deep && deep.canAccept) ? `<button type="button" data-ac>${esc(T.accept)}</button>` : ""}${mineP ? `<button type="button" data-d>${esc(T.del)}</button>` : ""}</div></div>`;
        const show = async (b) => { const i = c.media[+b.dataset.m], by = await call("topic.media", { path: c.path, i: i.i }).catch(() => null); if (!by || !b.isConnected) { if (b.isConnected) b.textContent = T.wait; return; } const u = URL.createObjectURL(new Blob([by], { type: i.mime })), im = new Image(); im.alt = ""; im.onload = im.onerror = () => URL.revokeObjectURL(u); im.src = u; b.textContent = ""; b.appendChild(im); };
        for (const b of el.querySelectorAll("[data-m]")) { b.onclick = () => show(b); if (linked(c)) show(b).catch(() => {}); }
        for (const b of el.querySelectorAll("[data-vo]")) b.onclick = () => call("topic.touch", { path: c.path, vote: c.touch.mine.vote === +b.dataset.vo ? null : +b.dataset.vo }).then(() => again(c, el, deep)).catch(fail);
        el.querySelector("[data-h]").onclick = () => call("topic.heart", { path: c.path, on: !c.hearted }).then(() => again(c, el, deep)).catch(fail);
        el.querySelector("[data-re]").onclick = () => { trail.push({ path: c.path, label: n + ": " + c.text.slice(0, 24), q: c.kind === "question" && mineP }); root = c.path; list(); };
        const d = el.querySelector("[data-d]"); if (d) d.onclick = () => call("topic.remove", { path: c.path }).then(() => el.remove()).catch(fail);
        const a = el.querySelector("[data-ac]"); if (a) a.onclick = () => call("topic.touch", { path: root, accept: c.seg }).then(list).catch(fail);
        const hd = el.querySelector(".h b"); if (env.onPerson && !mineP) { hd.style.cursor = "pointer"; hd.onclick = () => env.onPerson(c.author.pub); }
        return el;
      }
      async function again(c, el, deep) { const x = await call("topic.get", { path: c.path }).catch(() => null); if (x && el.isConnected) el.replaceWith(post(x, deep)); }
      async function list(more) {
        const g = ++gen, at = trail[trail.length - 1], r = await call("topic.list", { path: root, sort, scope, limit: 20, after: more ? next : undefined }).catch((e) => { fail(e); return { items: [] }; }), self = !more && at && !at.top ? await call("topic.get", { path: at.path }).catch(() => null) : null; if (g !== gen || !alive) return;
        const l = q("[data-l]"), f = q("[data-f]"); if (!more) l.innerHTML = "";
        f.innerHTML = (at ? `<button type="button" class="b" data-up>‹ ${esc(trail.length > 1 ? trail[trail.length - 2].label : T.back)}</button>` : "") + Object.entries(T.sort).map(([k, v]) => `<button type="button" class="b" data-so="${k}" aria-pressed="${k === sort}">${esc(v)}</button>`).join("") + Object.entries(T.scope).map(([k, v]) => `<button type="button" class="b" data-sc="${k}" aria-pressed="${k === scope}">${esc(v)}</button>`).join("");
        for (const b of f.querySelectorAll("[data-so]")) b.onclick = () => { sort = b.dataset.so; list(); }; for (const b of f.querySelectorAll("[data-sc]")) b.onclick = () => { scope = b.dataset.sc; list(); };
        const up = f.querySelector("[data-up]"); if (up) up.onclick = () => { trail.pop(); root = trail.length ? trail[trail.length - 1].path : talk; list(); };
        q("[data-c] textarea").placeholder = at ? T.reply : sq ? T.newT : T.say;
        if (self) l.appendChild(post(self)); const box = self ? l.appendChild(Object.assign(document.createElement("div"), { className: "ab-k" })) : more ? l.querySelector(".ab-k") || l : l;
        for (const c of r.items) box.appendChild(c.kind === "subject" ? subject(c) : post(c, { canAccept: at && at.q })); next = r.next; const old = l.querySelector("[data-mo]"); if (old) old.remove();
        if (!r.items.length && !more && !self) l.innerHTML = `<p class="q" style="text-align:center;padding:20px 0;margin:0">${esc(T.none)}</p>`;
        if (next) { const b = document.createElement("button"); b.type = "button"; b.className = "b"; b.dataset.mo = 1; b.style.width = "100%"; b.textContent = T.more; b.onclick = () => list(true); l.appendChild(b); }
      }
      const c = q("[data-c]"), ta = c.querySelector("textarea"), po = c.querySelector("[data-po]");
      for (const b of c.querySelectorAll("[data-k]")) b.onclick = () => { asking = asking === b.dataset.k ? "note" : b.dataset.k; for (const x of c.querySelectorAll("[data-k]")) x.setAttribute("aria-pressed", String(x.dataset.k === asking)); po.hidden = asking !== "poll"; };
      function paintPics() { const h = c.querySelector("[data-pics]"); h.hidden = !pics.length; h.innerHTML = pics.map((p, i) => `<button type="button" data-i="${i}" aria-label="${esc(T.del)}"><img alt="" src="${esc(p.thumb)}"></button>`).join(""); for (const b of h.children) b.onclick = () => { pics.splice(+b.dataset.i, 1); paintPics(); }; }
      c.querySelector("[data-pic]").onclick = () => { const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.multiple = true; i.onchange = async () => { for (const f of [...i.files].slice(0, 6 - pics.length)) { try { const bmp = await createImageBitmap(f), s = Math.min(1, 200 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas"); cv.width = Math.max(1, bmp.width * s); cv.height = Math.max(1, bmp.height * s); cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height); pics.push({ mime: f.type || "image/jpeg", bytes: new Uint8Array(await f.arrayBuffer()), name: f.name, w: bmp.width, h: bmp.height, thumb: cv.toDataURL("image/jpeg", 0.6) }); } catch (e) { fail(e); } } paintPics(); }; i.click(); };
      c.onsubmit = async (e) => {
        e.preventDefault(); const text = ta.value.trim(), b = c.querySelector(".go"); if (!text && !pics.length) return; b.disabled = true;
        const p = Object.assign({ kind: pics.length && asking === "note" ? "photo" : asking, text, media: pics }, asking === "poll" ? { poll: { options: po.value.split("\n") } } : {}, trail.length ? { parent: root } : sq ? { subject: (text.split("\n")[0] || T.photo).slice(0, 80) } : { about: path });
        try { await call("topic.post", p); ta.value = po.value = ""; pics = []; asking = "note"; po.hidden = true; for (const x of c.querySelectorAll("[data-k]")) x.setAttribute("aria-pressed", "false"); paintPics(); sort = trail.length ? sort : "new"; await list(); top(); } catch (x) { fail(x); } b.disabled = false;
      };
      const pre = path.join("\n") + "\n", off = kernel.on ? kernel.on("topic", (ev) => { if (!((ev && ev.changes) || []).some((x) => ([].concat(x.path || []).join("\n") + "\n").startsWith(pre))) return; clearTimeout(t); t = setTimeout(() => { const a = document.activeElement; if (alive && !(a && host.contains(a) && /TEXTAREA/.test(a.tagName) && a.value)) { top(); if (!next) list(); } }, 600); }) : null;
      top().catch(fail); list(); if (path[0] === "hub" && path.length > 1 && !(path[1] === "sys")) how(false).catch(() => {});
      return { refresh: () => { top(); list(); }, close() { alive = false; clearTimeout(t); if (typeof off === "function") off(); } };
    }
    return { mount, brief, T };
  }
  let live = null;
  return {
    title: "About", make,
    async render(host, ctx) {
      const path = [].concat(ctx.state.pick || []).flatMap((x) => String(x).split(/[\n/]/)).filter(Boolean), leaf = path[path.length - 1] || "", m = make({ esc: ctx.esc, zh: ctx.zh, tag: ctx.tag, onPerson: (pub) => ctx.go("map", { pick: pub }) });
      const square = path.length === 1 && path[0] === "topic", name = square ? ctx.zh("The square", "廣場", "广场") : leaf;
      host.innerHTML = `<div style="max-width:760px;margin:0 auto;padding:12px 14px 40px"><div style="display:flex;align-items:center;gap:8px;margin-bottom:12px"><button type="button" class="cs-ib" data-b aria-label="${ctx.esc(ctx.zh("Back", "返回", "返回"))}">${ctx.ic("back")}</button><span style="min-width:0;flex:1"><b data-n style="display:block;font-size:21px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${ctx.esc(name)}</b><button type="button" data-real title="/${ctx.esc(path.join("/"))}" style="display:block;max-width:100%;border:0;background:none;color:var(--lt-muted);font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:start">${path.map((_, i) => ctx.lab(path.slice(0, i + 1), "")).join(" › ")}</button></span><button type="button" class="cs-b" data-t>${ctx.esc(ctx.zh("Round table", "圓桌", "圆桌"))}</button></div><div data-x></div></div>`;
      host.querySelector("[data-real]").onclick = () => ctx.facts(path); host.querySelector("[data-b]").onclick = () => ctx.go(ctx.state.from || "home");
      host.querySelector("[data-t]").onclick = () => { ctx.state.about = path; ctx.go("table"); };
      live = m.mount(host.querySelector("[data-x]"), { path, square, onAbout: (a) => { const n = host.querySelector("[data-n]"); if (n && a.title) n.textContent = ctx.tx(a.title); } });
    },
    unmount() { if (live) live.close(); live = null; },
  };
});
