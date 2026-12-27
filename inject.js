// inject.js — bootrom local pack. Unsigned, not seeded. After seed, if cold files
// differ from this key's signed tree, ask once per pack (self-sign write). Never
// silent on an existing identity. New keys already get current seed; they skip this.
// Writes are this user's claims — they can reach friends via Port. That is Hub, not a backdoor.
(() => {
  const LT = (window.LT = window.LT || {});
  const STORE_A = "eus.inject.ok.";
  const STORE_S = "eus.inject.no.";

  function esc(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  }
  function suffix(id) {
    return String((id && id.pubHex) || "").slice(0, 16);
  }
  function digest(rows) {
    let h = 2166136261;
    for (const r of rows) {
      const t = r.rel + "\0" + (r.src || "");
      for (let i = 0; i < t.length; i++) {
        h ^= t.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
    }
    return (h >>> 0).toString(16);
  }
  function preferApply() {
    try {
      if (location.protocol === "file:") return true;
      if (window.EUSNative && typeof window.EUSNative.invoke === "function") return true;
    } catch {}
    return false;
  }
  function ensureStyle() {
    if (document.getElementById("inj-css")) return;
    const s = document.createElement("style");
    s.id = "inj-css";
    s.textContent = `
      #inj-mask{position:fixed;inset:0;z-index:80;background:rgba(28,31,36,.4);display:flex;align-items:flex-end;justify-content:center;padding:12px 12px max(16px,env(safe-area-inset-bottom,0px))}
      #inj-card{width:100%;max-width:400px;background:var(--lt-surface,#fff);color:var(--lt-text,#1c1f24);border-radius:14px;padding:16px 16px 14px;box-shadow:0 8px 28px rgba(28,31,36,.18);font:15px "Segoe UI",system-ui,sans-serif}
      #inj-card h3{margin:0 0 6px;font-size:17px;font-weight:650}
      #inj-card p{margin:0 0 10px;color:var(--lt-muted,#5c6570);font-size:13px;line-height:1.45}
      #inj-list{max-height:160px;overflow:auto;margin:0 0 12px;padding:8px 10px;border-radius:8px;background:var(--lt-surface-2,#f7f8fa);font:12px ui-monospace,Menlo,monospace;line-height:1.5}
      #inj-list div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #inj-acts{display:flex;gap:8px}
      #inj-acts button{flex:1;border:0;border-radius:10px;padding:12px;font-weight:600;cursor:pointer}
      #inj-go{background:#d93025;color:#fff}
      #inj-go:disabled{opacity:.45;cursor:default}
      #inj-card .warn{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:rgba(217,48,37,.1);color:#b3261e;font-size:13px;line-height:1.45}
      #inj-card .vers{display:flex;gap:8px;margin:0 0 10px}
      #inj-card .vers div{flex:1;padding:8px 10px;border-radius:10px;background:var(--lt-surface-2,#f7f8fa);font-size:12px;color:var(--lt-muted,#5c6570)}
      #inj-card .vers b{display:block;font-size:15px;color:var(--lt-text,#1c1f24)}
      #inj-card details{margin:0 0 10px;font-size:12px;color:var(--lt-muted,#5c6570)}
      #inj-card details #inj-list{margin:6px 0 0}
      #inj-card label.ack{display:flex;gap:8px;align-items:flex-start;margin:0 0 12px;font-size:13px;line-height:1.4;cursor:pointer}
      #inj-card label.ack input{margin-top:2px;width:auto;flex:none}
      #inj-skip{background:var(--lt-surface-2,#f7f8fa);color:var(--lt-text,#1c1f24);border:1px solid var(--lt-border,#dadce0)!important}
    `;
    document.head.appendChild(s);
  }

  async function collect(db) {
    const PATHS = LT.PATHS || {};
    const sys = PATHS.SYS_CODE || ["hub", "sys"];
    const hub = PATHS.HUB || ["hub"];
    const fetchLocal = LT.fetchLocal;
    if (!fetchLocal || !db) return [];
    const rows = [];
    const seen = new Set();
    const sysFiles = LT.SEED_SYS_FILES || [];
    for (const f of sysFiles) {
      const src = await fetchLocal(f);
      if (src == null) continue;
      const segs = [...sys, ...f.split("/")];
      const cur = await db.resolveText(segs).catch(() => undefined);
      if (cur === src) continue;
      rows.push({ rel: f, segs, src, meta: { kind: "sys-code" } });
      seen.add(f);
    }
    const apps = new Set(LT.SEED_APPS || []);
    for (const k of Object.keys(LT.SOURCES || {})) {
      if (/^hub\/[\w./-]+\.js$/.test(k)) apps.add(k.slice(4, -3));
    }
    for (const name of apps) {
      const rel = "hub/" + name + ".js";
      const src = await fetchLocal(rel);
      if (src == null) continue;
      const segs = [...hub, ...String(name).split("/").filter(Boolean)];
      const cur = await db.resolveText(segs).catch(() => undefined);
      if (cur === src) continue;
      const meta = (LT.appSeedMeta && LT.appSeedMeta(name)) || { kind: "app", name };
      rows.push({ rel, segs, src, meta });
    }
    return rows;
  }

  function source() {
    try {
      if (window.EUSNative && typeof window.EUSNative.invoke === "function") return "this app's built-in copy";
      if (location.protocol === "file:") return "files on this device";
      return location.host;
    } catch { return "this page"; }
  }

  function ask(rows, treeAbi) {
    ensureStyle();
    const pageAbi = Number(LT.BOOT_ABI) || 0;
    const sys = rows.filter((r) => r.meta && r.meta.kind === "sys-code").length;
    const apps = rows.length - sys;
    const older = treeAbi && pageAbi && pageAbi < treeAbi;
    return new Promise((resolve) => {
      const mask = document.createElement("div");
      mask.id = "inj-mask";
      mask.innerHTML = `<div id="inj-card" role="alertdialog" aria-labelledby="inj-h">
        <h3 id="inj-h">Replace your system with ${esc(source())}?</h3>
        <p>EUS runs the system code signed into your own tree — the version you and your community agreed on. This copy is different.</p>
        <div class="vers"><div>Yours now<b>${treeAbi ? "v" + treeAbi : "—"}</b></div><div>Offered<b>v${pageAbi || "?"}</b></div></div>
        <div class="warn">${older ? "<b>This copy is OLDER than yours.</b> Applying downgrades your system. " : ""}Applying signs ${sys} system file${sys === 1 ? "" : "s"} and ${apps} app${apps === 1 ? "" : "s"} with your identity. Every device on this identity runs them, and people who sync your hub may receive them. If this copy is broken or hostile, it runs with your identity. Only apply a source you trust.</div>
        <details><summary>${rows.length} changed file${rows.length === 1 ? "" : "s"}</summary><div id="inj-list">${rows.map((r) => `<div>${esc(r.rel)}</div>`).join("")}</div></details>
        <label class="ack"><input type="checkbox" id="inj-ack"> I understand this replaces the system my devices run.</label>
        <div id="inj-acts">
          <button type="button" id="inj-skip">Keep mine</button>
          <button type="button" id="inj-go" disabled>Replace</button>
        </div>
      </div>`;
      document.body.appendChild(mask);
      const go = mask.querySelector("#inj-go");
      const skip = mask.querySelector("#inj-skip");
      const ack = mask.querySelector("#inj-ack");
      ack.onchange = () => { go.disabled = !ack.checked; };
      skip.focus();
      const done = (v) => { mask.remove(); resolve(v); };
      go.onclick = () => { if (ack.checked) done(true); };
      skip.onclick = () => done(false);
    });
  }

  async function writeAll(db, rows) {
    const U = LT.U;
    for (const r of rows) {
      await db.write(r.segs, U.utf8(r.src), r.meta);
    }
  }

  async function maybeApply(db, identity) {
    const rows = await collect(db);
    if (!rows.length) return { applied: false, n: 0 };
    const sfx = suffix(identity);
    const d = digest(rows);
    try {
      if (sfx && localStorage.getItem(STORE_A + sfx) === d) return { applied: false, n: 0, same: true };
      if (sfx && !preferApply() && localStorage.getItem(STORE_S + sfx) === d) return { applied: false, n: 0, skipped: true };
    } catch {}
    if (typeof process !== "undefined" && process.env && process.env.EUS_IDENTITY) {
      return { applied: false, n: rows.length, skipped: true };
    }
    const sysCode = (LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    const treeAbi = Number(await db.resolveText([...sysCode, "boot.abi"]).catch(() => "0")) || 0;
    const ok = await ask(rows, treeAbi);
    try {
      if (sfx) {
        if (ok) {
          localStorage.setItem(STORE_A + sfx, d);
          localStorage.removeItem(STORE_S + sfx);
        } else if (!preferApply()) {
          localStorage.setItem(STORE_S + sfx, d);
        }
      }
    } catch {}
    if (!ok) return { applied: false, n: rows.length, skipped: true };
    await writeAll(db, rows);
    return { applied: true, n: rows.length };
  }

  LT.Inject = { maybeApply, collect };
})();
