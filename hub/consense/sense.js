// hub/consense/sense — who stands behind a matter, seen from me. A head count can be made up;
// what my own trust reaches cannot, so both numbers are always side by side. On a card it is one
// bar and one chain. Opened, trust is a stream: from me, through my circles or the people who
// introduced someone, to each answer; press any stream and it opens into the next, down to faces.
// Numbers come from core/sense.js on this device. They state; what to do with them is mine.
LT.registerApp("consense/sense", function (kernel, LT, target) {
  function make(ctx) {
    const { esc, zh, kit, sheet, fail, tx } = ctx, { face, big, ago, hue } = kit;
    const T = {
      hop: { 0: zh("Me", "我", "我"), 1: zh("My people", "我的人", "我的人"), 2: zh("Introduced", "經介紹", "经介绍"), 3: zh("Further", "更遠", "更远"), "-1": zh("No link", "無連繫", "无联系") },
      trust: zh("Trust", "信任", "信任"), people: zh("people", "人", "人"), look: zh("Look closer", "細看", "细看"), circle: zh("My circles", "我的圈子", "我的圈子"), via: zh("Introduced by", "介紹人", "介绍人"),
      tabs: { from: zh("Where from", "來源", "来源"), gain: zh("Interests", "利益", "利益"), like: zh("Like me", "像我", "像我"), past: zh("Before", "過往", "过往") },
      near: zh("Linked to who asks", "與提出者互相認識", "与提出者互相认识"), fresh: zh("New within 40 days", "40 天內新出現", "40 天内新出现"), one: zh("Through one person", "經同一人而來", "经同一人而来"), heads: zh("People", "人數", "人数"), all: zh("All", "全部", "全部"),
      hit: zh("Matched my own answer", "與我親手答的相符", "与我亲手答的相符"), used: zh("From my answers", "取自我的答覆", "取自我的答复"), why: zh("What it went by", "依據", "依据"), none: zh("No voices yet", "未有人表態", "未有人表态"), few: zh("Fewer than 8 answers of mine", "我的同類答覆少於 8 次", "我的同类答复少于 8 次"),
      known: zh("My circles on the same", "我的圈子對同類事", "我的圈子对同类事"), asked: zh("Asked before", "曾提出", "曾提出"), forget: zh("Forget these", "清除這類紀錄", "清除这类纪录"), who: zh("Asks", "提出者", "提出者"), chain: zh("Reached through", "連繫", "联系"), empty: "—",
    };
    const RING = { 0: "#0b6f66", 1: "#0fa597", 2: "#6cc3ba", 3: "#b5dcd8", "-1": "transparent" }, ring = (h) => (h < 0 ? -1 : Math.min(3, h)), TONE = ["#0fa597", "#e07b2a", "#5b7fd4", "#b25fa8", "#8a9a3b"], tone = (i) => TONE[i % 5];
    const pct = (v) => (v > 0 && v < 1 ? "<1" : v > 99 && v < 100 ? ">99" : Math.round(v || 0)) + "%";
    const CSS = `<style>
      .se-ch{display:flex;align-items:center;gap:5px;min-width:0;font-size:14px;color:var(--lt-muted);overflow:hidden;white-space:nowrap}.se-ch b{color:var(--lt-text);font-weight:600}.se-ch i{font-style:normal;opacity:.6}
      .se-st{display:block;width:100%;margin:0 0 12px;padding:9px 0;border:0;border-top:1px solid var(--lt-border);border-bottom:1px solid var(--lt-border);background:none;text-align:left}
      .se-bar{display:flex;gap:2px;height:14px;border-radius:7px;overflow:hidden;background:var(--lt-border)}.se-bar i{min-width:3px}
      .se-lg{display:flex;flex-wrap:wrap;gap:3px 14px;margin-top:7px;font-size:13.5px;color:var(--lt-muted)}.se-lg span{display:flex;align-items:center;gap:5px}.se-lg b{color:var(--lt-text);font-weight:650}.se-lg i,.se-k{width:10px;height:10px;border-radius:3px;flex:none;display:inline-block}.se-no{border:1.500px dashed var(--lt-muted)}
      .se-hd{display:flex;align-items:center;gap:12px;margin-bottom:12px}.se-hd>span:last-child{min-width:0;flex:1}
      .se-tabs{position:sticky;top:-8px;z-index:3;background:var(--lt-surface);padding:6px 0;margin-bottom:8px}
      .se-sk{position:relative;margin:6px 0 14px}.se-sk svg{position:absolute;inset:0;width:100%;height:100%;animation:se-in .55s ease-out}@keyframes se-in{from{clip-path:inset(0 100% 0 0);opacity:.3}to{clip-path:inset(0);opacity:1}}@media (prefers-reduced-motion:reduce){.se-sk svg{animation:none}}:root[data-lt-motion=reduce] .se-sk svg{animation:none}.se-sk button,.se-sk .r{position:absolute;display:flex;flex-direction:column;justify-content:center;min-width:0;padding:0 4px 0 14px;border:0;background:none;text-align:left;line-height:1.25;border-radius:8px;overflow:hidden}.se-sk .r{align-items:flex-end;padding:0 14px 0 4px;text-align:right}
      .se-sk b,.se-sk small{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 0 3px var(--lt-surface),0 0 3px var(--lt-surface),0 0 5px var(--lt-surface)}.se-sk b{font-size:14.5px;font-weight:650}.se-sk small{font-size:12.5px}
      .se-tb{width:100%;border-collapse:collapse;font-size:14.5px;margin:4px 0 16px}.se-tb th,.se-tb td{padding:9px 6px;border-bottom:1px solid var(--lt-border);text-align:right;font-weight:600;vertical-align:bottom}.se-tb th:first-child{text-align:left;font-weight:500;color:var(--lt-muted)}.se-tb thead th{font-size:13.5px}.se-tb small{display:block;font-weight:500;color:var(--lt-muted);font-size:12.5px}.se-tb u{display:block;height:4px;margin:4px 0 0 auto;border-radius:2px;text-decoration:none}
      .se-r{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:2px 10px;align-items:center;min-height:58px;padding:6px 0;border-bottom:1px solid var(--lt-border)}.se-r b,.se-r small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.se-r small{color:var(--lt-muted)}.se-r>span:last-child{text-align:right}
      .se-p{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;margin:10px 0}.se-p u{grid-column:1/3;display:block;height:10px;border-radius:5px;background:var(--lt-border);overflow:hidden}.se-p u i{display:block;height:100%}.se-h{font-size:14px;color:var(--lt-muted);font-weight:600;margin:18px 0 4px}
    </style>`;
    const cache = new Map();
    /** What weighs is read one by one; only light, alike things are read as a pile. */
    const selOf = (p) => (p.key && p.n > 1 && (p.weight || 0) < 2 ? { pile: p.key, face: (p.one || p).path } : { path: (p.one || p).path });
    /** Read once per matter; a card and its opened view share the same numbers. */
    function read(p) {
      const k = JSON.stringify(selOf(p)), hit = cache.get(k); if (hit && Date.now() - hit.t < 15000) return hit.r;
      const r = kernel.call("sense.read", selOf(p)).catch(() => null); cache.set(k, { t: Date.now(), r }); if (cache.size > 200) cache.delete(cache.keys().next().value); return r;
    }
    const name = (x) => tx(x.name) || x.tid || String(x.pub || "").slice(0, 8);
    /** Me › Kofi › Elif: how this person is reached, or that nobody I know leads there. */
    function chain(a) {
      if (!a || !(a.hop >= 0)) return `<span class="se-ch"><i class="se-k se-no"></i>${esc(T.hop[-1])}</span>`;
      const mid = (a.path || []).slice(0, -1), cut = mid.length > 2 ? [mid[0], { name: "…" }] : mid;
      return `<span class="se-ch"><i class="se-k" style="background:${RING[ring(a.hop)]};opacity:1"></i>${[{ name: T.hop[0] }, ...cut].map((x) => esc(name(x))).join(" <i>›</i> ")} <i>›</i> <b>${esc(name(a))}</b></span>`;
    }
    const rings = (s) => { const m = new Map(); for (const r of s.rings || []) { const h = ring(r.hop), x = m.get(h) || { hop: h, n: 0, share: 0 }; x.n += r.n; x.share += r.share || 0; m.set(h, x); } return [...m.values()].sort((a, b) => (a.hop < 0 ? 9 : a.hop) - (b.hop < 0 ? 9 : b.hop)); };
    const bar = (rs) => `<span class="se-bar">${rs.filter((r) => r.hop >= 0 && r.share > 0).map((r) => `<i style="width:${r.share}%;background:${RING[r.hop]}"></i>`).join("")}</span><span class="se-lg num">${rs.map((r) => `<span><i class="${r.hop < 0 ? "se-no" : ""}" style="background:${RING[r.hop]}"></i>${esc(T.hop[r.hop])} <b>${r.hop < 0 ? big(r.n) + " " + esc(T.people) : pct(r.share)}</b></span>`).join("")}</span>`;
    /** On the card: only when there is something to show. */
    function strip(s) { return s && s.of ? `<button type="button" class="se-st" data-f="sense" aria-label="${esc(T.look)}">${bar(rings(s))}</button>` : ""; }
    const actOf = (s, id) => (s && s.of && (s.acts || []).find((a) => a.id === id)) || null;
    const note = (s, id) => { const a = actOf(s, id); return a ? `<small class="num">${esc(T.trust)} ${pct(a.share)} · ${big(a.n)} ${esc(T.people)}</small>` : ""; };

    /** The stream: left where trust comes from, right what it says. Heights are shares of trust. */
    function stream(host, nodes, acts, onPick) {
      const W = Math.max(280, host.clientWidth || 340), rest = nodes.filter((n) => !(n.share > 0)), left = nodes.filter((n) => n.share > 0).slice(0, 8), LH = 42, sum = left.reduce((s, n) => s + n.share, 0) || 1;
      if (!left.length && !rest.length) { host.innerHTML = `<p class="cs-note" style="padding:12px 0">${esc(T.none)}</p>`; host.style.height = ""; return; }
      const H0 = Math.max(200, left.length * LH + 40), room = H0 - left.length * LH, hs = left.map((n) => LH - 6 + room * n.share / sum), y1 = []; let y = 0; for (const h of hs) { y1.push(y); y += h + 6; }
      const top = Math.max(y - 6, 60), tot = acts.map((a) => left.reduce((s, n) => s + ((n.acts || {})[a.id] || 0), 0)), all = tot.reduce((a, b) => a + b, 0) || 1, AH = 44, gap = 10, spare = Math.max(0, top - acts.length * (AH + gap)), rh = tot.map((v) => AH + spare * v / all), y2 = []; let z = 0; for (const h of rh) { y2.push(z); z += h + gap; }
      const H = Math.max(top, z - gap) + (rest.length ? 60 : 0), used = acts.map(() => 0), xm = W / 2; let svg = "";
      left.forEach((n, i) => { let o = 0; const own = acts.reduce((s, a) => s + ((n.acts || {})[a.id] || 0), 0) || 1; acts.forEach((a, j) => { const v = (n.acts || {})[a.id] || 0; if (!v) return; const h1 = hs[i] * v / own, h2 = rh[j] * v / (tot[j] || 1), a1 = y1[i] + o, a2 = y2[j] + used[j]; o += h1; used[j] += h2; svg += `<path d="M8 ${a1}C${xm} ${a1} ${xm} ${a2} ${W - 8} ${a2}V${a2 + h2}C${xm} ${a2 + h2} ${xm} ${a1 + h1} 8 ${a1 + h1}Z" fill="${tone(j)}" opacity=".26"/>`; }); svg += `<rect x="0" y="${y1[i]}" width="8" height="${hs[i]}" rx="3" fill="${n.hop >= 0 ? RING[ring(n.hop)] : "#889"}"/>`; });
      acts.forEach((a, j) => { svg += `<rect x="${W - 8}" y="${y2[j]}" width="8" height="${rh[j]}" rx="3" fill="${tone(j)}"/>`; });
      const loose = rest.reduce((s, n) => s + n.n, 0), ly = H - 46; if (rest.length) svg += `<rect x="1" y="${ly}" width="${W - 2}" height="44" rx="10" fill="none" stroke="var(--lt-muted)" stroke-width="1.500" stroke-dasharray="5 5"/>`;
      host.style.height = H + "px";
      host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>${left.map((n, i) => `<button type="button" data-n="${i}" style="left:0;top:${y1[i]}px;height:${hs[i]}px;width:${W * 0.52}px"><b>${esc(tx(n.label))}</b><small class="num">${pct(n.share)} · ${big(n.n)} ${esc(T.people)}</small></button>`).join("")}${acts.map((a, j) => `<span class="r" style="right:0;top:${y2[j]}px;height:${rh[j]}px;width:${W * 0.44}px"><b>${esc(tx(a.label))}</b><small class="num">${pct(tot[j] / all * 100)}</small></span>`).join("")}${rest.length ? `<button type="button" data-n="rest" style="left:0;top:${ly}px;height:44px;width:100%"><b>${esc(T.hop[-1])}</b><small class="num">${big(loose)} ${esc(T.people)} · ${pct(0)}</small></button>` : ""}`;
      for (const b of host.querySelectorAll("[data-n]")) b.onclick = () => onPick(b.dataset.n === "rest" ? rest[0] : left[+b.dataset.n]);
    }

    async function lens(host, p) {
      const m = p.one || p, s = await read(p); if (!host.isConnected) return;
      if (!s) { host.innerHTML = `<p class="cs-note">${esc(T.none)}</p>`; return; }
      const acts = m.acts || [], lab = (id) => tx((acts.find((a) => a.id === id) || {}).label) || id, ask = s.asker || Object.assign({ hop: -1 }, m.from);
      let tab = s.of ? "from" : s.like ? "like" : "past", lensOf = "circle", crumbs = [], g = 0;
      host.innerHTML = `<div class="se-hd">${face({ pub: ask.pub, name: name(ask), bond: ask.bond }, 52)}<span><b style="font-size:17px">${esc(name(ask))}</b>${chain(ask)}</span></div>
        <div class="se-tabs cs-chips">${["from", "gain", "like", "past"].map((k) => `<button type="button" class="cs-chip" data-t="${k}">${esc(T.tabs[k])}</button>`).join("")}</div><div data-b></div>`;
      const b = host.querySelector("[data-b]"), view = { from, gain, like, past };
      const paint = () => { for (const x of host.querySelectorAll("[data-t]")) { x.setAttribute("aria-pressed", String(x.dataset.t === tab)); x.onclick = () => { tab = x.dataset.t; paint(); }; } g++; Promise.resolve(view[tab]()).catch(fail); };
      const row = (id, i, v, right) => `<div class="se-p"><b>${esc(lab(id))}</b><span class="num">${right}</span><u><i style="width:${Math.max(0, Math.min(100, v))}%;background:${tone(i)}"></i></u></div>`;

      async function from() {
        if (!s.of) { b.innerHTML = `<p class="cs-note" style="padding:12px 0">${esc(T.none)}</p>`; return; }
        const n = g;
        b.innerHTML = `${bar(rings(s))}<div class="cs-chips" style="margin:14px 0 4px">${["circle", "via"].map((k) => `<button type="button" class="cs-chip" data-l="${k}" aria-pressed="${lensOf === k}">${esc(T[k])}</button>`).join("")}</div><div class="cs-crumb" data-c></div><div class="se-sk" data-s></div><div data-list></div>`;
        for (const x of b.querySelectorAll("[data-l]")) x.onclick = () => { lensOf = x.dataset.l; crumbs = []; paint(); };
        const r = await kernel.call("sense.walk", Object.assign({ at: crumbs.map((c) => c.id), lens: lensOf, limit: 40 }, selOf(p))); if (n !== g || !b.isConnected) return;
        const c = b.querySelector("[data-c]"); c.innerHTML = [{ label: T.all }, ...crumbs].map((x, i) => `${i ? "<i>›</i>" : ""}<button type="button" data-i="${i}">${esc(tx(x.label))}</button>`).join("") + `<span class="num" style="margin-left:auto;padding:0 4px;white-space:nowrap;font-weight:650">${pct(r.share)} · ${big(r.total)} ${esc(T.people)}</span>`;
        for (const x of c.querySelectorAll("button")) x.onclick = () => { crumbs = crumbs.slice(0, +x.dataset.i); paint(); };
        const groups = r.nodes.filter((x) => x.kind !== "person"), folk = r.nodes.filter((x) => x.kind === "person"), sk = b.querySelector("[data-s]"), list = b.querySelector("[data-list]");
        if (groups.length) stream(sk, groups, acts, (x) => { crumbs = [...crumbs, x]; paint(); }); else sk.remove();
        const add = (l) => { for (const x of l) { const i = acts.findIndex((a) => a.id === x.act), d = document.createElement("button"); d.type = "button"; d.className = "se-r"; d.style.cssText = "width:100%;border-width:0 0 1px;background:none;text-align:left"; d.innerHTML = `${face({ pub: x.pub, name: tx(x.label) }, 40)}<span style="min-width:0"><b>${esc(tx(x.label))}</b>${chain(Object.assign({ name: x.label }, x))}</span><span class="num"><b style="color:${tone(Math.max(0, i))}">${esc(lab(x.act))}</b><small>${pct(x.share)}</small></span>`; d.onclick = () => ctx.go("map", { pick: x.pub }); list.appendChild(d); } };
        add(folk); let next = r.next;
        if (next) { const m2 = document.createElement("button"); m2.type = "button"; m2.className = "cs-b"; m2.style.cssText = "width:100%;margin-top:10px"; m2.textContent = "+"; m2.onclick = async () => { const q = await kernel.call("sense.walk", Object.assign({ at: crumbs.map((x) => x.id), lens: lensOf, limit: 40, after: next }, selOf(p))); if (n !== g) return; add(q.nodes.filter((x) => x.kind === "person")); next = q.next; list.appendChild(m2); if (!next) m2.remove(); }; list.appendChild(m2); }
      }
      function gain() {
        if (!s.of) { b.innerHTML = `<p class="cs-note" style="padding:12px 0">${esc(T.none)}</p>`; return; }
        const cell = (v, sub, i, of) => `<td class="num">${v}${sub ? `<small>${sub}</small>` : ""}<u style="width:${Math.max(2, Math.min(100, of))}%;background:${tone(i)}"></u></td>`, use = acts.filter((a) => actOf(s, a.id));
        const line = (l, fn) => `<tr><th scope="row">${esc(l)}</th>${use.map((a) => fn(actOf(s, a.id), acts.indexOf(a), a.id)).join("")}</tr>`, part = (k) => (a, i, id) => { const x = (s[k] || []).find((y) => y.act === id) || { n: 0, of: a.n }, v = x.of ? x.n / x.of * 100 : 0; return cell(pct(v), big(x.n) + " / " + big(x.of), i, v); };
        b.innerHTML = `<table class="se-tb"><thead><tr><th></th>${use.map((a) => `<th scope="col">${esc(tx(a.label))}</th>`).join("")}</tr></thead><tbody>${line(T.trust, (a, i) => cell(pct(a.share), "", i, a.share))}${line(T.heads, (a, i) => cell(pct(a.n / s.of * 100), big(a.n), i, a.n / s.of * 100))}${line(T.hop[1], (a, i) => { const v = (a.rings || []).filter((r) => r.hop === 0 || r.hop === 1).reduce((q, r) => q + r.n, 0); return cell(big(v), "", i, v / Math.max(1, a.n) * 100); })}${line(T.near, part("near"))}${line(T.fresh, part("fresh"))}</tbody></table>
          ${s.one ? `<h4 class="se-h">${esc(T.one)}</h4><div class="se-r">${face({ pub: s.one.pub, name: name(s.one) }, 40)}<span><b>${esc(name(s.one))}</b><small class="num">${big(s.one.n)} ${esc(T.people)}</small></span><span class="num"><b>${pct(s.one.share)}</b></span></div>` : ""}`;
      }
      function like() {
        const said = (w) => { const f = (m.facts || []).find((x) => tx(x.k) === tx(w.k)); return f && f.t === "tp" ? kit.fmt(f.v) + " TP" : f && f.t === "time" ? ago(f.v) : w.v === "none" ? zh("None", "沒有", "没有") : typeof w.v === "string" ? ctx.tag(w.v) : tx(w.v); };
        const l = s.like; if (!l) { b.innerHTML = `<p class="cs-note" style="padding:12px 0">${esc(T.few)}</p>`; return; }
        b.innerHTML = `${l.acts.map((a) => row(a.id, Math.max(0, acts.findIndex((x) => x.id === a.id)), a.p * 100, `<b>${pct(a.p * 100)}</b>`)).join("")}
          <table class="se-tb"><tbody><tr><th>${esc(T.used)}</th><td class="num">${big(l.n)}</td></tr><tr><th>${esc(T.hit)}</th><td class="num">${big(l.hit.ok)} / ${big(l.hit.of)}</td></tr></tbody></table>
          <h4 class="se-h">${esc(T.why)}</h4>${(l.why || []).map((w) => { const i = Math.max(0, acts.findIndex((x) => x.id === w.act)); return `<div class="se-r" style="grid-template-columns:minmax(0,1fr) auto"><span><b>${esc(tx(w.k))}</b><small>${esc(said(w))}</small></span><span class="num"><b style="color:${tone(i)}">${esc(lab(w.act))}</b><small>${w.w > 0 ? "+" : ""}${Number(w.w).toFixed(1)}</small></span></div>`; }).join("")}
          <button type="button" class="cs-b" data-fg style="margin-top:16px">${esc(T.forget)}</button>`;
        b.querySelector("[data-fg]").onclick = () => kernel.call("sense.forget", { kind: m.kind }).then(() => { cache.clear(); s.like = null; paint(); }).catch(fail);
      }
      function past() {
        const q = s.past || { n: 0, acts: {}, last: [] }, k = s.known, sum = (o) => Object.values(o || {}).reduce((a, x) => a + x, 0) || 1, split = (o) => acts.filter((a) => (o || {})[a.id]).map((a) => row(a.id, acts.indexOf(a), o[a.id] / sum(o) * 100, `<b>${big(o[a.id])}</b>`)).join("");
        b.innerHTML = `<h4 class="se-h">${esc(T.hop[0])} · ${big(q.n)}</h4>${split(q.acts) || T.empty}${k && k.acts ? `<h4 class="se-h">${esc(T.known)} · ${big(k.n || sum(k.acts))}</h4>${split(k.acts)}` : ""}${ask.asked != null ? `<h4 class="se-h">${esc(name(ask))} · ${esc(T.asked)} ${big(ask.asked)}</h4>${split(ask.answered)}` : ""}
          ${(q.last || []).map((x) => `<div class="se-r" style="grid-template-columns:minmax(0,1fr) auto"><span><b>${esc(tx(x.text))}</b><small>${esc(ago(x.ts))}</small></span><span><b>${esc(lab(x.act))}</b></span></div>`).join("")}`;
      }
      paint();
    }
    function open(p) { const m = p.one || p, s = sheet(tx(m.text), `<div data-x style="min-height:46vh"></div>`); lens(s.el.querySelector("[data-x]"), p).catch(fail); return s; }
    return { CSS, read, strip, note, chain, lens, open, stream, pct, T, RING, ring };
  }
  return { title: "Sense", make };
});
